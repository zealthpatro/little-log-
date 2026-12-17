import XCTest
import SwiftUI
import CoreText
import WidgetKit

/// The small widget drawn for real (ImageRenderer, 158x158 pt at 3x, the size of a small widget on a 6.1" iPhone, clipped to
/// the widget's rounded corner): every state, day and night, written as PNGs for a person to look at, plus the fits and the
/// font checks a picture cannot be trusted to show. CUBBY_RENDER_OUT (TEST_RUNNER_CUBBY_RENDER_OUT through xcodebuild) is
/// where the PNGs go.
@MainActor
final class RenderTests: XCTestCase {
    static let side: CGFloat = 158
    static let corner: CGFloat = 24
    let utc = WidgetClock.calendar(TimeZone(identifier: "UTC")!)
    let feedMs: Double = 1_794_881_400_000   // 2:10 AM UTC

    func snapshot(name: String = "Robin", feed: Double?, at: Double, state: String = "ok", babies: Bool = true) -> String {
        let b: [String: Any] = ["id": "b1", "name": name, "last": ["feed": feed.map { $0 as Any } ?? NSNull()]]
        let o: [String: Any] = ["v": 1, "state": state, "at": at, "activeBabyId": "b1", "babies": babies ? [b] : [],
                                "shortcuts": ["feed", "sleep", "diaper"]]
        return String(data: try! JSONSerialization.data(withJSONObject: o), encoding: .utf8)!
    }

    var nowMs: Double { feedMs + 65 * 60_000 }

    func model(name: String = "Robin", feed: Double? = 1_794_881_400_000, staleBy: Double = 0, state: String = "ok", babies: Bool = true) -> SmallWidgetModel {
        SmallWidget.model(json: snapshot(name: name, feed: feed, at: nowMs - staleBy, state: state, babies: babies),
                          now: Date(timeIntervalSince1970: nowMs / 1000), calendar: utc)
    }

    func render(_ m: SmallWidgetModel, dark: Bool, size: DynamicTypeSize = .large, side: CGFloat = RenderTests.side, redacted: Bool = false) -> UIImage? {
        let view = Group {
            if redacted { SmallWidgetView(model: m).redacted(reason: .placeholder) } else { SmallWidgetView(model: m) }
        }
        .frame(width: side, height: side)
        .background(SmallWidgetGround())
        .clipShape(RoundedRectangle(cornerRadius: Self.corner * side / Self.side, style: .continuous))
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

    func pixel(_ img: UIImage, _ x: Int, _ y: Int) -> (Int, Int, Int) {
        guard let cg = img.cgImage, let data = cg.dataProvider?.data, let p = CFDataGetBytePtr(data) else { return (0, 0, 0) }
        let o = y * cg.bytesPerRow + x * (cg.bitsPerPixel / 8)
        return (Int(p[o]), Int(p[o + 1]), Int(p[o + 2]))
    }

    /// The fraction of pixels that are not the ground colour (something was drawn); the ground is read off the top edge,
    /// inside the rounded corner.
    func inked(_ img: UIImage) -> Double {
        guard let cg = img.cgImage, let data = cg.dataProvider?.data, let p = CFDataGetBytePtr(data) else { return 0 }
        let bpr = cg.bytesPerRow, bpp = cg.bitsPerPixel / 8
        let g = pixel(img, cg.width / 2, 6)
        var n = 0
        for y in Swift.stride(from: 0, to: cg.height, by: 2) {
            for x in Swift.stride(from: 0, to: cg.width, by: 2) {
                let o = y * bpr + x * bpp
                if abs(Int(p[o]) - g.0) > 24 || abs(Int(p[o + 1]) - g.1) > 24 || abs(Int(p[o + 2]) - g.2) > 24 { n += 1 }
            }
        }
        return Double(n) / Double((cg.width / 2) * (cg.height / 2))
    }

    /// Tinted and vibrant: the system recolours the widget, so what is drawn must be light. Rendered in the day scheme
    /// (the hard case: day ink is dark brown, which a tinted screen keeps as shape only and vibrant all but erases), with no
    /// ground, as the system takes it away. The raw-*.png layers are what the mockup composites; the system's own tint is
    /// NOT applied by ImageRenderer (only the cub's desaturation is).
    func testTintedAndVibrantDrawLightWordsWithNoGround() throws {
        let faces: [(String, SmallWidgetModel)] = [
            ("feed-fresh", model()), ("feed-notyet", model(feed: nil)),
            ("stale", model(staleBy: Double(WRules.staleMs) + 7 * 60_000)),
            ("signedout", model(state: "signedOut", babies: false)), ("nobaby", model(babies: false)),
            ("quiet", model(state: "quiet", babies: false)),
        ]
        for (name, m) in faces {
            for (mode, tag) in [(WidgetRenderingMode.accented, "accented"), (WidgetRenderingMode.vibrant, "vibrant")] {
                let view = SmallWidgetView(model: m)
                    .frame(width: Self.side, height: Self.side)
                    .environment(\.colorScheme, .light)
                    .environment(\.widgetRenderingMode, mode)
                let r = ImageRenderer(content: view)
                r.scale = 3
                let file = "raw-" + name + "-" + tag
                let img = try XCTUnwrap(r.uiImage, file)
                try write(img, file)
                if m.mode == .mark {
                    // ImageRenderer applies the cub's own tinted-mode rule: desaturated, its opacity follows its lightness,
                    // so the face survives a system that keeps only opacity. Without the rule every pixel is solid (a blob).
                    if mode == .accented { XCTAssertGreaterThan(softShare(img), 0.3, file + ": the cub would be one solid shape") }
                    continue
                }
                // The words: everything below the cub's place (the whole face when there is no cub).
                let top = m.mode == .message ? Int((SmallWidgetView.margin + SmallWidgetView.messageCubWidth) * 3) : 0
                let (dark, opaque) = darkShare(img, fromRow: top)
                XCTAssertGreaterThan(opaque, 200, file + ": words are drawn")
                XCTAssertLessThan(dark, 0.02, file + ": dark words would vanish")
            }
        }
    }

    /// The share of the drawn pixels that are part-transparent (neither empty nor solid).
    func softShare(_ img: UIImage) -> Double {
        guard let cg = img.cgImage else { return 0 }
        let w = cg.width, h = cg.height
        var px = [UInt8](repeating: 0, count: w * h * 4)
        let ctx = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        var drawn = 0, soft = 0
        for o in Swift.stride(from: 3, to: px.count, by: 4) where px[o] > 8 {
            drawn += 1
            if px[o] < 230 { soft += 1 }
        }
        return drawn == 0 ? 0 : Double(soft) / Double(drawn)
    }

    /// (the share of solid pixels below `fromRow` that are dark, how many solid pixels there are).
    func darkShare(_ img: UIImage, fromRow: Int) -> (Double, Int) {
        guard let cg = img.cgImage else { return (1, 0) }
        let w = cg.width, h = cg.height
        var px = [UInt8](repeating: 0, count: w * h * 4)
        let ctx = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        var solid = 0, dark = 0
        for y in Swift.stride(from: fromRow, to: h, by: 1) {
            for x in 0..<w {
                let o = (y * w + x) * 4
                guard px[o + 3] > 230 else { continue }
                solid += 1
                let lum = 0.2126 * Double(px[o]) + 0.7152 * Double(px[o + 1]) + 0.0722 * Double(px[o + 2])
                if lum < 102 { dark += 1 }
            }
        }
        return (solid == 0 ? 1 : Double(dark) / Double(solid), solid)
    }

    /// Every button has a 44pt tall hit frame at the 148pt floor (spec 6.1), read off the drawn soft fills: the column of
    /// pixels 8pt inside each button's left edge, clear of its label and of the arrow at the top right. A column that
    /// does not fit would squash or clip them.
    func testBothButtonsKeepA44PointFrameAtTheFloor() throws {
        XCTAssertEqual(SmallWidgetView.buttonHeight, 44)
        let side: CGFloat = 148
        for (size, name) in [(DynamicTypeSize.large, "large"), (.xxLarge, "xxlarge"), (.accessibility3, "a11y3")] {
            for who in ["Robin", "Maximiliana-Rose"] {
                let m = model(name: who)
                XCTAssertEqual(m.buttons.map(\.key), ["sleep", "feed"])
                let img = try XCTUnwrap(render(m, dark: false, size: size, side: side))
                let width = (side - 2 * SmallWidgetView.margin - SmallWidgetView.buttonGap) / 2
                XCTAssertGreaterThanOrEqual(width, 44)
                let second = SmallWidgetView.margin + width + SmallWidgetView.buttonGap
                for (x, soft) in [(SmallWidgetView.margin + 8, WPalette.day.sleepSoft), (second + 8, WPalette.day.feedSoft)] {
                    let rows = rowsOfColour(img, x: Int(x * 3), hex: soft)
                    let tall = Double(rows.count) / 3
                    // 44pt less the rounded corner's cut at this column (about 0.7pt at each end); a 42pt button reads 40.6.
                    XCTAssertGreaterThanOrEqual(tall, 41.5, "\(name) \(who): the button is \(tall)pt tall")
                    XCTAssertLessThanOrEqual(Double(rows.last ?? 0) / 3, Double(side - SmallWidgetView.margin) + 0.5, "\(name) \(who): inside the margin")
                }
            }
        }
    }

    /// The quiet (and loss) tile: a small cub with the name under it, not one big face (founder, 14 Dec 2026).
    func testTheQuietTileIsASmallCubAndTheName() throws {
        for dark in [false, true] {
            let img = try XCTUnwrap(render(model(state: "quiet", babies: false), dark: dark, side: 148))
            let blocks = drawnBlocks(img)
            XCTAssertEqual(blocks.count, 2, "a cub, then the name: \(blocks)")
            guard blocks.count == 2 else { continue }
            XCTAssertLessThanOrEqual(blocks[0].rows, 60, "the cub is small")
            XCTAssertLessThanOrEqual(blocks[0].columns, 60, "the cub is small")
            XCTAssertTrue((10...30).contains(blocks[1].rows), "one line of words, \(blocks[1].rows)pt")
        }
    }

    /// The runs of rows that hold something other than the ground, top to bottom, in points: height and widest width.
    func drawnBlocks(_ img: UIImage) -> [(rows: Int, columns: Int)] {
        guard let cg = img.cgImage else { return [] }
        let w = cg.width, h = cg.height
        var px = [UInt8](repeating: 0, count: w * h * 4)
        let ctx = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        let g = (w / 2 + 6 * w) * 4   // the ground, read off the top edge
        var out: [(rows: Int, columns: Int)] = []
        var run = 0, left = w, right = 0
        for y in 30..<(h - 30) {   // clear of the rounded corners
            let xs = (30..<(w - 30)).filter { x in
                let o = (y * w + x) * 4
                return (0..<3).contains { abs(Int(px[o + $0]) - Int(px[g + $0])) > 24 }
            }
            if let a = xs.first, let b = xs.last {
                run += 1
                left = min(left, a)
                right = max(right, b)
            } else if run > 0 {
                out.append((run / 3, (right - left + 1) / 3))
                run = 0; left = w; right = 0
            }
        }
        if run > 0 { out.append((run / 3, (right - left + 1) / 3)) }
        return out
    }

    /// The pixel rows of column x that are this colour.
    func rowsOfColour(_ img: UIImage, x: Int, hex: UInt32) -> [Int] {
        guard let cg = img.cgImage else { return [] }
        let w = cg.width, h = cg.height
        var px = [UInt8](repeating: 0, count: w * h * 4)
        let ctx = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        let want = [Int(hex >> 16 & 255), Int(hex >> 8 & 255), Int(hex & 255)]
        return (0..<h).filter { y in
            let o = (y * w + x) * 4
            return (0..<3).allSatisfy { abs(Int(px[o + $0]) - want[$0]) <= 3 }
        }
    }

    /// No buttons where the system takes the background away (StandBy, the Lock Screen), except a tinted Home Screen.
    func testNoButtonsWhereTheBackgroundIsRemoved() {
        XCTAssertTrue(SmallWidgetView.showsButtons(background: true, mode: .fullColor))
        XCTAssertTrue(SmallWidgetView.showsButtons(background: false, mode: .accented))
        XCTAssertFalse(SmallWidgetView.showsButtons(background: false, mode: .vibrant))
        XCTAssertFalse(SmallWidgetView.showsButtons(background: false, mode: .fullColor))
    }

    /// The long-press menu per state, drawn from the very items the app would hand the system (icon and title), with the
    /// icon on the left as iOS 27 draws it. A picture of the list, not of iOS's menu: the system's own items (Edit Home
    /// Screen, Remove App) sit under these.
    func testTheLongPressMenuListPerState() throws {
        let states: [(String, [ShortcutItem])] = [
            ("signedout", WidgetShortcuts.items(for: [], state: "signedOut")),
            ("pregnant", WidgetShortcuts.items(for: [], state: "quiet")),
            ("baby", WidgetShortcuts.items(for: ["feed", "sleep", "diaper"], state: "ok")),
            ("loss", WidgetShortcuts.items(for: [], state: "quiet")),
        ]
        for (name, items) in states {
            XCTAssertEqual(items.map(\.type), name == "baby" ? babyMenu : baseMenu, name)
            for dark in [false, true] {
                let ink: Color = dark ? .white : .black
                let view = VStack(spacing: 0) {
                    ForEach(Array(items.enumerated()), id: \.offset) { i, item in
                        if i > 0 { Rectangle().fill(ink.opacity(0.14)).frame(height: 0.5) }
                        HStack(spacing: 12) {
                            self.menuIcon(item.icon).frame(width: 26)
                            Text(item.title).font(.system(size: 17))
                            Spacer()
                        }
                        .foregroundStyle(ink)
                        .padding(.horizontal, 16)
                        .frame(height: 44)
                    }
                }
                .frame(width: 250)
                .background(dark ? Color(white: 0.17) : Color(white: 0.96))
                .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                .environment(\.colorScheme, dark ? .dark : .light)
                let r = ImageRenderer(content: view)
                r.scale = 3
                let file = "menu-" + name + (dark ? "-night" : "-day")
                try write(try XCTUnwrap(r.uiImage, file), file)
            }
        }
    }

    @ViewBuilder
    func menuIcon(_ icon: ShortcutIcon) -> some View {
        switch icon {
        case .symbol(let name): Image(systemName: name).font(.system(size: 17))
        case .image(let name):
            if let image = UIImage(named: name, in: Bundle(for: RenderTests.self), compatibleWith: nil) {
                Image(uiImage: image).renderingMode(.template)
            }
        }
    }

    /// Every state, day and night. The names are what widget-mockups/ and the contact sheet are built from.
    func testEveryStateRendersDayAndNight() throws {
        let faces: [(String, SmallWidgetModel, Bool)] = [
            ("gallery", SmallWidget.snapshotModel(isPreview: true, stored: nil, now: Date()), false),
            ("placeholder", SmallWidget.placeholderModel(), true),
            ("feed-fresh", model(), false),
            ("feed-notyet", model(feed: nil), false),
            ("stale", model(staleBy: Double(WRules.staleMs) + 7 * 60_000), false),
            ("signedout", model(state: "signedOut", babies: false), false),
            ("nobaby", model(babies: false), false),
            ("quiet", model(state: "quiet", babies: false), false),
        ]
        for (name, m, redacted) in faces {
            for dark in [false, true] {
                let file = "small-" + name + (dark ? "-night" : "-day")
                let img = try XCTUnwrap(render(m, dark: dark, redacted: redacted), file)
                XCTAssertEqual(img.size, CGSize(width: Self.side, height: Self.side), file)
                XCTAssertEqual(img.cgImage?.width, Int(Self.side * 3), file)
                let ink = inked(img)
                XCTAssertGreaterThan(ink, 0.005, file)   // something is drawn
                XCTAssertLessThan(ink, 0.7, file)        // and it is not a block of colour
                try write(img, file)
            }
        }
        // The ground is Cubby's --surface-2 in each theme, not the system's white or black.
        for (dark, tone) in [(false, WPalette.day), (true, WPalette.night)] {
            let img = try XCTUnwrap(render(model(), dark: dark))
            let g = pixel(img, Int(Self.side * 3) / 2, 6)
            let want = (Int(tone.ground >> 16 & 0xFF), Int(tone.ground >> 8 & 0xFF), Int(tone.ground & 0xFF))
            XCTAssertLessThanOrEqual(abs(g.0 - want.0) + abs(g.1 - want.1) + abs(g.2 - want.2), 6, "ground \(g) is not the palette's \(want)")
        }
    }

    func testTheFloorSizeAndXXLargeRender() throws {
        let long = ["feed-fresh": model(), "stale": model(staleBy: Double(WRules.staleMs) + 7 * 60_000), "signedout": model(state: "signedOut", babies: false),
                    "nobaby": model(babies: false), "feed-notyet": model(feed: nil)]
        for (name, m) in long {
            for dark in [false, true] {
                let img = try XCTUnwrap(render(m, dark: dark, size: .xxLarge), name)
                XCTAssertGreaterThan(inked(img), 0.005, name)
                try write(img, "small-" + name + (dark ? "-night" : "-day") + "-xxl")
            }
        }
        // The 148pt floor (the smallest iPhone widget), where the clock and the label must still fit.
        let floor = try XCTUnwrap(render(model(name: "Alexandria Catherine"), dark: false, size: .xxLarge, side: 148))
        try write(floor, "small-feed-fresh-day-floor148-xxl")
        try write(try XCTUnwrap(render(SmallWidget.sample(), dark: true, size: .large, side: 148)), "small-gallery-night-floor148")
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
        let tail = width(Text(WCopy.sepDot + WCopy.smallLastFeed).brandFont(.body, 12, weight: 800, scales: .footnote).lineLimit(1))
        XCTAssertLessThanOrEqual(tail + 24, inner, "the label tail leaves no room for a name")
        let ago = width(Text(WidgetClock.ago(fromMs: 0, nowMs: (5 * 3600 + 55 * 60) * 1000)).brandFont(.body, 12, weight: 700, scales: .footnote).lineLimit(1))
        XCTAssertLessThanOrEqual(ago + 13, inner)
    }

    /// The gallery's sample label, "Your baby · last feed", is drawn whole at the default text size (it is the first thing a
    /// person sees of the widget), at the 148pt floor's inner width.
    func testTheSampleLabelIsNotTruncatedAtTheDefaultSize() {
        let s = SmallWidget.sample()
        let r = ImageRenderer(content: Text(s.name + s.labelTail).brandFont(.body, 12, weight: 800, scales: .footnote).lineLimit(1).fixedSize()
            .environment(\.dynamicTypeSize, .large))
        let w = r.uiImage?.size.width ?? .infinity
        XCTAssertLessThanOrEqual(w, 148 - 2 * SmallWidgetView.margin, "the sample label is \(w) pt wide and would truncate")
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
            try write(try XCTUnwrap(render(model(name: name), dark: true, size: .xxLarge), name), file.replacingOccurrences(of: "-xxl", with: "-night-xxl"))
        }
    }

    // ---- Cubby's own faces and the cub: the picture proves they look right, these prove they are the ones in use ---------

    func testTheWidgetDrawsInCubbysFacesNotTheSystems() throws {
        let display = try XCTUnwrap(BrandFont.faceName(.display), "Fraunces is not in the bundle: the widget would draw in the system face")
        let body = try XCTUnwrap(BrandFont.faceName(.body), "Nunito Sans is not in the bundle: the widget would draw in the system face")
        XCTAssertTrue(display.hasPrefix("Fraunces"), display)
        XCTAssertTrue(body.hasPrefix("NunitoSans"), body)
        // The family names the generated palette file says the app uses.
        XCTAssertEqual(WFace.display, "Fraunces")
        XCTAssertEqual(WFace.body, "Nunito Sans")
        // The weight axis is really applied: the same word is wider at 800 than at 400 (a system fallback would not vary like this).
        func w(_ face: BrandFont.Face, _ weight: CGFloat) -> Double {
            let f = BrandFont.ctFont(face, size: 40, weight: weight)!
            let line = CTLineCreateWithAttributedString(NSAttributedString(string: "Cubby 2:10", attributes: [.font: f]))
            return CTLineGetTypographicBounds(line, nil, nil, nil)
        }
        XCTAssertGreaterThan(w(.display, 800), w(.display, 400) + 4)
        XCTAssertGreaterThan(w(.body, 800), w(.body, 400) + 4)
    }

    func testTheCubIsInTheBundle() throws {
        let cub = try XCTUnwrap(UIImage(named: "CubbyCub", in: BrandFont.bundle, compatibleWith: nil), "CubbyCub is not in the asset catalog")
        XCTAssertGreaterThan(cub.size.width, 100)
        XCTAssertGreaterThan(cub.size.height, 100)
    }
}
