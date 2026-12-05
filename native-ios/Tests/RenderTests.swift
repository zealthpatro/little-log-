import XCTest
import SwiftUI

/// The small widget drawn for real (ImageRenderer, 158x158 pt at 3x, the size of a small widget on a 6.1" iPhone):
/// day, night, stale and the wordmark, written as PNGs for a person to look at, plus the fits a picture cannot be
/// trusted to show. CUBBY_RENDER_OUT (TEST_RUNNER_CUBBY_RENDER_OUT through xcodebuild) is where the PNGs go.
@MainActor
final class RenderTests: XCTestCase {
    static let side: CGFloat = 158
    let utc = WidgetClock.calendar(TimeZone(identifier: "UTC")!)
    let feedMs: Double = 1_794_881_400_000   // 2:10 AM UTC

    func snapshot(name: String = "Robin", feed: Double?, at: Double) -> String {
        let b: [String: Any] = ["id": "b1", "name": name, "last": ["feed": feed.map { $0 as Any } ?? NSNull()]]
        let o: [String: Any] = ["v": 1, "state": "ok", "at": at, "activeBabyId": "b1", "babies": [b]]
        return String(data: try! JSONSerialization.data(withJSONObject: o), encoding: .utf8)!
    }

    func model(name: String = "Robin", feed: Double? = 1_794_881_400_000, staleBy: Double = 0) -> SmallWidgetModel {
        let nowMs = feedMs + 65 * 60_000
        return SmallWidget.model(json: snapshot(name: name, feed: feed, at: nowMs - staleBy), now: Date(timeIntervalSince1970: nowMs / 1000), calendar: utc)
    }

    func render(_ m: SmallWidgetModel, dark: Bool, size: DynamicTypeSize = .large) -> UIImage? {
        let view = SmallWidgetView(model: m)
            .frame(width: Self.side, height: Self.side)
            .background(SmallWidgetStyle.background)
            .environment(\.colorScheme, dark ? .dark : .light)
            .environment(\.dynamicTypeSize, size)
        let r = ImageRenderer(content: view)
        r.scale = 3
        return r.uiImage
    }

    func write(_ img: UIImage, _ name: String) throws {
        let env = ProcessInfo.processInfo.environment
        let dir = URL(fileURLWithPath: env["CUBBY_RENDER_OUT"] ?? NSTemporaryDirectory(), isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let data = try XCTUnwrap(img.pngData())
        try data.write(to: dir.appendingPathComponent(name + ".png"))
    }

    /// The fraction of pixels that are not the ground colour (something was drawn).
    func inked(_ img: UIImage) -> Double {
        guard let cg = img.cgImage, let data = cg.dataProvider?.data, let p = CFDataGetBytePtr(data) else { return 0 }
        let bpr = cg.bytesPerRow, bpp = cg.bitsPerPixel / 8
        let g = (p[0], p[1], p[2])
        var n = 0
        for y in Swift.stride(from: 0, to: cg.height, by: 2) {
            for x in Swift.stride(from: 0, to: cg.width, by: 2) {
                let o = y * bpr + x * bpp
                if abs(Int(p[o]) - Int(g.0)) > 24 || abs(Int(p[o + 1]) - Int(g.1)) > 24 || abs(Int(p[o + 2]) - Int(g.2)) > 24 { n += 1 }
            }
        }
        return Double(n) / Double((cg.width / 2) * (cg.height / 2))
    }

    func testTheFourFacesRender() throws {
        let faces: [(String, SmallWidgetModel, Bool)] = [
            ("small-ok-day", model(), false),
            ("small-ok-night", model(), true),
            ("small-stale-day", model(staleBy: Double(WRules.staleMs) + 7 * 60_000), false),
            ("small-wordmark-day", SmallWidget.model(json: nil, now: Date(), calendar: utc), false),
        ]
        for (name, m, dark) in faces {
            let img = try XCTUnwrap(render(m, dark: dark), name)
            XCTAssertEqual(img.size, CGSize(width: Self.side, height: Self.side), name)
            XCTAssertEqual(img.cgImage?.width, Int(Self.side * 3), name)
            let ink = inked(img)
            XCTAssertGreaterThan(ink, 0.005, name)   // something is drawn
            XCTAssertLessThan(ink, 0.5, name)        // and it is not a block of colour
            try write(img, name)
        }
        // Night is dark ground, day is light ground.
        let day = try XCTUnwrap(render(model(), dark: false)?.cgImage), night = try XCTUnwrap(render(model(), dark: true)?.cgImage)
        func ground(_ cg: CGImage) -> Int { Int(CFDataGetBytePtr(cg.dataProvider!.data!)![0]) }
        XCTAssertGreaterThan(ground(day), 200)
        XCTAssertLessThan(ground(night), 60)
    }

    // Each line's natural width at the largest Dynamic Type the widget allows must fit inside the margins, so a
    // picture that looks fine is not hiding a clock squeezed by the scale factor.
    func testTheClockAndLabelTailFitAtXXLarge() throws {
        let inner = Self.side - 2 * SmallWidgetView.margin
        for clock in ["12:59", "10:00", "8:08"] {
            for mer in [WCopy.timeAm, WCopy.timePm] {
                var m = model()
                m.clock = clock
                m.meridiem = mer
                let w = width(SmallClock(model: m))
                XCTAssertLessThanOrEqual(w, inner, clock + " " + mer + " is \(w) pt wide, the widget has \(inner)")
            }
        }
        let tail = width(Text(WCopy.sepDot + WCopy.smallLastFeed).font(.footnote.weight(.semibold)).lineLimit(1))
        XCTAssertLessThanOrEqual(tail + 24, inner, "the label tail leaves no room for a name")
        let ago = width(Text(WidgetClock.ago(fromMs: 0, nowMs: (5 * 3600 + 55 * 60) * 1000)).font(.footnote).lineLimit(1))
        XCTAssertLessThanOrEqual(ago, inner)
    }

    func width<V: View>(_ v: V) -> CGFloat {
        let r = ImageRenderer(content: v.fixedSize().environment(\.dynamicTypeSize, .xxLarge).dynamicTypeSize(...DynamicTypeSize.xxLarge))
        return r.uiImage?.size.width ?? .infinity
    }

    func testLongAndNonLatinNamesRenderAtXXLarge() throws {
        for (file, name) in [("small-longname-xxl", "Alexandria Catherine"), ("small-arabic-xxl", "نور الهدى")] {
            let img = try XCTUnwrap(render(model(name: name), dark: false, size: .xxLarge), name)
            XCTAssertGreaterThan(inked(img), 0.005, name)
            try write(img, file)
        }
        let notYet = try XCTUnwrap(render(model(feed: nil), dark: true, size: .xxLarge))
        try write(notYet, "small-notyet-night-xxl")
    }
}
