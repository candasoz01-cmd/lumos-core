import XCTest
import Foundation

final class EntitlementsTests: XCTestCase {
    func testMicrophoneEntitlementForHardenedRuntime() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("Lumos.entitlements"))
        let plist = try XCTUnwrap(PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any])
        XCTAssertEqual(plist["com.apple.security.device.audio-input"] as? Bool, true)
    }
}
