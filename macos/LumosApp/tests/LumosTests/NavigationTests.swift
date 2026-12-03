import XCTest
import WebKit
@testable import Lumos

final class NavigationTests: XCTestCase {
    // Observe cancellation without opening a microphone or adding a production test API.
    @MainActor private func epoch(_ voice: LocalVoice) -> Int {
        Mirror(reflecting: voice).descendant("generation") as! Int
    }

    @MainActor private func navigate(_ url: String, main: Bool?, cancels: Bool, allows: Bool) {
        let voice = LocalVoice(panelURL: URL(string: "https://welockai.com/panel")!)
        let delegate = LumosNavigationDelegate()
        delegate.localVoice = voice
        var opened: [URL] = []
        delegate.openExternalURL = { opened.append($0) }
        let before = epoch(voice)
        let policy = delegate.navigationPolicy(for: URL(string: url)!, isMainFrame: main == true)
        XCTAssertEqual(policy, allows ? .allow : .cancel)
        XCTAssertEqual(epoch(voice), before + (cancels ? 1 : 0))
        XCTAssertEqual(opened.count, allows ? 0 : 1)
    }

    @MainActor func testExternalMainFramePreservesRecording() {
        navigate("https://example.invalid/help", main: true, cancels: false, allows: false)
    }
    @MainActor func testExternalNewWindowPreservesRecording() {
        navigate("https://example.invalid/help", main: nil, cancels: false, allows: false)
    }
    @MainActor func testAcceptedMainFrameCancelsRecording() {
        navigate("https://welockai.com/help", main: true, cancels: true, allows: true)
    }
    @MainActor func testAcceptedSubframePreservesRecording() {
        navigate("https://welockai.com/help", main: false, cancels: false, allows: true)
    }
    @MainActor func testLocalPanelNavigationCancelsRecording() {
        navigate("http://127.0.0.1:4433/panel", main: true, cancels: true, allows: true)
    }
}
