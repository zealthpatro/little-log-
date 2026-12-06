import XCTest

final class BundleTests: XCTestCase {
    func testExactlyThreeKinds() {
        XCTAssertEqual(CubbyWidgetKinds.all, ["cubby.medium", "cubby.small", "cubby.lock"])
    }

    // Founder, 4 Dec 2026: exactly three shortcuts. A key is one only if WActions places it AND the copy gives it a
    // long title, so versions() never offers a key whose menu item would read as a bare short label.
    func testVersionsAnswer() {
        let a = WidgetVersions.answer()
        XCTAssertEqual(a.snapshot, WSnapshot.versions)
        XCTAssertEqual(a.shortcuts, ["feed", "sleep", "diaper"])
        XCTAssertFalse(a.inPlace)
        for k in a.shortcuts {
            XCTAssertNotNil(WCopy.text("shortcut." + k), k)
            XCTAssertTrue(WActions.all.first { $0.key == k }?.places.contains("shortcut") ?? false, k)
        }
    }

    func testVersionsJSONShape() {
        let b = WidgetBridge(store: nil, sink: CountingSink(), container: { nil }, reload: {})
        let v = b.versions()
        XCTAssertEqual(v["snapshot"] as? [Int], WSnapshot.versions)
        XCTAssertEqual(v["shortcuts"] as? [String], ["feed", "sleep", "diaper"])
        XCTAssertEqual(v["inPlace"] as? Bool, false)
        let h = b.hasWidgets()
        XCTAssertEqual(h["value"] as? Bool, false)
        XCTAssertEqual(h["kinds"] as? [String: Int], ["medium": 0, "small": 0, "lock": 0])
    }

    func testKindCounts() {
        XCTAssertEqual(WidgetCount.kinds(["cubby.medium", "cubby.medium", "cubby.lock", "other"]), ["medium": 2, "small": 0, "lock": 1])
    }
}
