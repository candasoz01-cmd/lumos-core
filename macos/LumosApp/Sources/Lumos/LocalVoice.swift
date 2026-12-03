import AppKit
import AVFoundation
import WebKit

/// The web page can request capture, but cannot supply a path or receive raw audio/transcript.
@MainActor
final class LocalVoice: NSObject, WKScriptMessageHandlerWithReply {
    private let panelURL: URL
    private var recorder: AVAudioRecorder?
    private var audioURL: URL?
    private var timer: Timer?
    private var busy = false
    private var generation = 0

    init(panelURL: URL) { self.panelURL = panelURL }

    private func trusted(_ message: WKScriptMessage) -> Bool {
        guard message.frameInfo.isMainFrame,
              let frame = message.frameInfo.request.url,
              let current = message.webView?.url else { return false }
        func allowed(_ url: URL) -> Bool {
            url.scheme == panelURL.scheme && url.host == panelURL.host &&
            url.port == panelURL.port && url.path == "/panel"
        }
        let origin = message.frameInfo.securityOrigin
        return allowed(frame) && allowed(current) &&
            origin.protocol == panelURL.scheme && origin.host == panelURL.host &&
            (origin.port == (panelURL.port ?? (panelURL.scheme == "https" ? 443 : 80)) ||
             (origin.port == 0 && panelURL.port == nil))
    }

    func cancel() {
        generation += 1
        timer?.invalidate(); timer = nil
        recorder?.stop(); recorder = nil
        if let url = audioURL { try? FileManager.default.removeItem(at: url) }
        audioURL = nil
    }

    func userContentController(_ controller: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        guard trusted(message), let action = message.body as? String,
              ["start", "stop", "cancel"].contains(action) else {
            replyHandler(nil, "local_voice_origin_denied"); return
        }
        if action == "cancel" { cancel(); replyHandler(["ok": true], nil); return }
        guard !busy else { replyHandler(nil, "local_voice_busy"); return }
        if action == "start" {
            guard audioURL == nil else { replyHandler(nil, "local_voice_busy"); return }
            busy = true
            let epoch = generation
            Task { @MainActor in
                defer { self.busy = false }
                #if DEBUG
                // Test-only capture seam. Release builds cannot accept a fixture path.
                if let fixture = ProcessInfo.processInfo.environment["LUMOS_TEST_AUDIO"] {
                    let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".wav")
                    do {
                        try FileManager.default.copyItem(at: URL(fileURLWithPath: fixture), to: url)
                        self.audioURL = url
                        replyHandler(["ok": true], nil)
                    } catch { replyHandler(nil, "local_voice_fixture_failed") }
                    return
                }
                #endif
                let permitted = await AVCaptureDevice.requestAccess(for: .audio)
                guard permitted, self.generation == epoch, self.trusted(message) else {
                    replyHandler(nil, "local_voice_permission_denied"); return
                }
                let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".wav")
                do {
                    let recorder = try AVAudioRecorder(url: url, settings: [
                        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16000,
                        AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16,
                        AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
                    ])
                    guard recorder.record(forDuration: 60) else { throw CocoaError(.fileWriteUnknown) }
                    self.audioURL = url; self.recorder = recorder
                    self.timer = Timer.scheduledTimer(withTimeInterval: 65, repeats: false) { [weak voice = self] _ in
                        Task { @MainActor in voice?.cancel() }
                    }
                    replyHandler(["ok": true], nil)
                } catch {
                    try? FileManager.default.removeItem(at: url)
                    replyHandler(nil, "local_voice_capture_failed")
                }
            }
            return
        }
        guard let url = audioURL else { replyHandler(nil, "local_voice_not_recording"); return }
        recorder?.stop(); recorder = nil; timer?.invalidate(); timer = nil
        busy = true
        let epoch = generation
        let python = ProcessInfo.processInfo.environment["LUMOS_STT_PYTHON"]
            ?? UserDefaults.standard.string(forKey: "LumosSTTPython") ?? "/usr/bin/python3"
        let model = ProcessInfo.processInfo.environment["LUMOS_STT_MODEL"]
            ?? UserDefaults.standard.string(forKey: "LumosSTTModel") ?? "small"
        let script = Bundle.module.url(forResource: "local_voice", withExtension: "py")!
        Task { @MainActor in
            let text = await Task.detached { Self.recognize(url, python: python, model: model, script: script) }.value
            defer { self.busy = false; self.audioURL = nil; try? FileManager.default.removeItem(at: url) }
            guard self.generation == epoch, self.trusted(message), let text else {
                replyHandler(nil, "local_voice_unavailable"); return
            }
            // Fail closed on ambiguous extraction: a human selects the exact span locally.
            let alert = NSAlert()
            alert.messageText = "Yalnız göndermek istediğiniz soruyu seçin"
            alert.informativeText = "Bu döküm Mac’te kaldı. Seçili soruyu kontrol edin; seçim yoksa yalnız soruyu işaretleyin. Seçiminiz panelde gönderilmeden önce görünecek."
            alert.addButton(withTitle: "Seçilen soruyu kullan")
            alert.addButton(withTitle: "Vazgeç")
            let scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: 560, height: 150))
            let view = NSTextView(frame: scroll.bounds)
            view.string = text["text"]!; view.isEditable = false; view.isSelectable = true
            view.font = .systemFont(ofSize: 16)
            scroll.documentView = view; scroll.hasVerticalScroller = true
            alert.accessoryView = scroll
            let transcript = text["text"]!
            let candidate = text["candidate"] ?? ""
            let candidateRange = (transcript as NSString).range(of: candidate)
            view.setSelectedRange(!candidate.isEmpty && candidateRange.location != NSNotFound
                                  ? candidateRange : NSRange(location: 0, length: 0))
            guard alert.runModal() == .alertFirstButtonReturn,
                  self.generation == epoch, self.trusted(message) else {
                replyHandler(nil, "local_voice_cancelled"); return
            }
            let range = view.selectedRange()
            guard range.length > 0, range.length <= 2000,
                  NSMaxRange(range) <= (transcript as NSString).length else {
                replyHandler(nil, "local_voice_select_question"); return
            }
            let question = (transcript as NSString).substring(with: range).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !question.isEmpty else { replyHandler(nil, "local_voice_select_question"); return }
            replyHandler(["ok": true, "question": question], nil)
        }
    }

    nonisolated private static func recognize(_ url: URL, python: String, model: String, script: URL) -> [String: String]? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: python)
        process.arguments = [script.path, url.path]
        var env = ProcessInfo.processInfo.environment
        env["HF_HUB_OFFLINE"] = "1"; env["TRANSFORMERS_OFFLINE"] = "1"
        env["LUMOS_STT_MODEL"] = model
        process.environment = env
        let output = Pipe()
        process.standardOutput = output; process.standardError = FileHandle.nullDevice
        do { try process.run() } catch { return nil }
        // Bounded worker lifetime; no cloud fallback, even on missing models.
        let watchdog = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + 120, execute: watchdog)
        let data = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit(); watchdog.cancel()
        guard process.terminationStatus == 0,
              let result = try? JSONSerialization.jsonObject(with: data) as? [String: String],
              let text = result["text"], !text.isEmpty else { return nil }
        return result
    }
}
