import XCTest
import SwiftUI
import WidgetKit

// MOCKUPS ONLY (founder review, 14 Dec 2026). Nothing here ships: no medium, large or lock widget exists. Every view in
// this file lives in the test target. The small tiles are the REAL SmallWidgetView; the other sizes are drawn from the
// same palette, fonts and button face. Set TEST_RUNNER_CUBBY_MOCKUP_OUT=<dir> to keep the sheets; without it they are
// drawn into the temporary directory, so a change to the widget's pieces cannot leave this file unbuildable or blank.
// Tinted, vibrant and StandBy tiles are simulations: ImageRenderer does not apply the system's recolouring.

/// The words no shipped string covers yet (mock copy, for the founder to read; nothing here is in widget-copy.json).
private enum MockWords {
    static let robin = "Robin", wren = "Wren", longName = "Alexandria Catherine", dad = "Dad", mum = "Mum", nanny = "Nanny"
    static let age = "2 months old", twinsNames = "Robin and Wren", updated = "Updated 3:14 AM"
    static let lastFeed = "Last feed", lastSleep = "Last sleep", lastNappy = "Last nappy", sleep = "Sleep"
    static let asleepNow = "Asleep now", sinceSleep = "since 2:40 AM", asleepRow = "Asleep since 2:40 AM"
    static let t240 = "2:40 AM", t210 = "2:10 AM", t150 = "1:50 AM", t140 = "1:40 AM", t120 = "1:20 AM", t1240 = "12:40 AM", t1150 = "11:50 PM"
    static let ago65 = "1 hr, 5 min ago", ago95 = "1 hr, 35 min ago", ago115 = "1 hr, 55 min ago", ago85 = "1 hr, 25 min ago"
    static let tonight = "Tonight", woke = "Woke", asleep = "Fell asleep", feed = "Feed", nappy = "Nappy"
    static let fed = "Fed", am = "AM", t = "2:10", dot = " · "
}

@MainActor
private struct Mock {
    let palette: SmallPalette
    init(_ dark: Bool, _ mode: WidgetRenderingMode = .fullColor) { palette = SmallPalette(dark ? .dark : .light, mode) }

    func text(_ s: String, _ size: CGFloat, _ weight: CGFloat = 600, display: Bool = false, soft: Bool = false) -> some View {
        Text(verbatim: s)
            .brandFont(display ? .display : .body, size, weight: weight, scales: .footnote)
            .foregroundStyle(soft ? palette.inkSoft : palette.ink)
            .lineLimit(1)
            .minimumScaleFactor(0.85)
    }
}

/// One column of the medium board: label, time, ago.
private struct StatusCell: View {
    let m: Mock
    let label: String, value: String
    var sub: String? = nil
    var quiet = false
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            m.text(label, 11, 700, soft: true)
            m.text(value, 15, 800, soft: quiet)
            if let sub = sub { m.text(sub, 11, soft: true) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The medium board's buttons: Sleep 1.3fr, the other three 0.9fr (spec 6.1), each the small widget's real face.
private struct BoardButtons: View {
    let width: CGFloat
    var fourth = "activity"
    var body: some View {
        let unit = (width - 3 * SmallWidgetView.buttonGap) / 4.0
        HStack(spacing: SmallWidgetView.buttonGap) {
            ForEach(SmallButtons.faces(["feed", "sleep", "diaper", fourth], name: MockWords.robin), id: \.key) { b in
                SmallButtonFace(button: b).frame(width: unit * (b.key == "sleep" ? 1.3 : 0.9))
            }
        }
    }
}

private struct Header: View {
    let m: Mock
    var name = MockWords.robin
    var age: String? = MockWords.age
    var body: some View {
        HStack(spacing: 6) {
            ViewThatFits(in: .horizontal) {
                m.text(age == nil ? name : name + MockWords.dot + age!, 15, 600, display: true).fixedSize()
                m.text(name, 15, 600, display: true)   // the age goes first, then the name truncates (spec 6.1)
            }
            Spacer(minLength: 4)
            m.text(MockWords.updated, 11, soft: true).fixedSize()
        }
    }
}

/// The twins header carries only the icon and the freshness line (spec 6.1); the one brand cub stands in for the icon.
private struct TwinsHeader: View {
    let m: Mock
    var body: some View {
        HStack {
            SmallCub(width: 20)
            Spacer()
            m.text(MockWords.updated, 11, soft: true).fixedSize()
        }
    }
}

private struct TwinRow: View {
    let m: Mock
    let name: String, what: String
    var ago: String? = nil
    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                m.text(name, 13, 800).frame(width: 56, alignment: .leading)
                m.text(what, 13).fixedSize()
                Spacer(minLength: 4)
                if let ago = ago { m.text(ago, 11, soft: true).fixedSize() }
            }
            HStack(spacing: 8) {
                m.text(name, 13, 800).frame(width: 56, alignment: .leading)
                m.text(what, 13)
                Spacer(minLength: 0)
            }
        }
    }
}

private struct MediumBoard: View {
    enum Kind { case normal, noFeed, asleep, longName, ill, twins }
    let kind: Kind
    let width: CGFloat
    let dark: Bool
    var mode: WidgetRenderingMode = .fullColor
    var body: some View {
        let m = Mock(dark, mode)
        let inner = width - 2 * SmallWidgetView.margin
        VStack(alignment: .leading, spacing: 0) {
            if kind == .twins {
                TwinsHeader(m: m)
                Spacer(minLength: 2)
                TwinRow(m: m, name: MockWords.wren, what: MockWords.asleepRow)
                Spacer(minLength: 2)
                TwinRow(m: m, name: MockWords.robin, what: MockWords.lastFeed + " " + MockWords.t210, ago: MockWords.ago65)
            } else {
                Header(m: m, name: kind == .longName ? MockWords.longName : MockWords.robin)
                Spacer(minLength: 2)
                ViewThatFits(in: .vertical) {
                    cells(m, ago: true)
                    cells(m, ago: false)
                }
            }
            Spacer(minLength: 4)
            BoardButtons(width: inner, fourth: kind == .ill ? "health" : "activity")
        }
        .padding(SmallWidgetView.margin)
    }

    private func cells(_ m: Mock, ago: Bool) -> some View {
        HStack(alignment: .top, spacing: 8) {
            if kind == .noFeed {
                StatusCell(m: m, label: MockWords.lastFeed, value: WCopy.statusNoFeed, quiet: true)
            } else {
                StatusCell(m: m, label: MockWords.lastFeed + MockWords.dot + MockWords.dad, value: MockWords.t210, sub: ago ? MockWords.ago65 : nil)
            }
            if kind == .asleep {
                StatusCell(m: m, label: MockWords.sleep, value: MockWords.asleepNow, sub: MockWords.sinceSleep)
            } else {
                StatusCell(m: m, label: MockWords.lastSleep, value: MockWords.t120, sub: ago ? MockWords.ago115 : nil)
            }
            StatusCell(m: m, label: MockWords.lastNappy, value: MockWords.t140, sub: ago ? MockWords.ago95 : nil)
        }
    }
}

/// Large, two readings of F8 ("the night's story is later"). A keeps the medium board and adds tonight's last entries,
/// which the snapshot does not carry today. B shows the same three facts larger and needs no new data.
private struct LargeBoard: View {
    let story: Bool
    let width: CGFloat
    let dark: Bool
    var mode: WidgetRenderingMode = .fullColor
    var noFeed = false
    var name = MockWords.robin
    var twins = false
    var body: some View {
        let m = Mock(dark, mode)
        let inner = width - 2 * SmallWidgetView.margin
        VStack(alignment: .leading, spacing: 0) {
            if twins { TwinsHeader(m: m) } else { Header(m: m, name: name) }
            Spacer(minLength: 6)
            if twins {
                if story {
                    TwinRow(m: m, name: MockWords.wren, what: MockWords.asleepRow)
                    Spacer(minLength: 4)
                    TwinRow(m: m, name: MockWords.robin, what: MockWords.lastFeed + " " + MockWords.t210, ago: MockWords.ago65)
                    Spacer(minLength: 6)
                    Rectangle().fill(m.palette.inkSoft.opacity(0.3)).frame(height: 1)
                    Spacer(minLength: 4)
                    m.text(MockWords.tonight, 13, 600, display: true)
                    line(m, MockWords.t240, MockWords.asleep, MockWords.wren, Color(hex: m.palette.tone.sleep))
                    line(m, MockWords.t210, MockWords.feed, MockWords.robin, m.palette.feed)
                    line(m, MockWords.t150, MockWords.feed, MockWords.wren, m.palette.feed)
                    line(m, MockWords.t140, MockWords.nappy, MockWords.robin, Color(hex: m.palette.tone.diaper))
                } else {
                    baby(m, MockWords.wren, MockWords.t150, MockWords.sleep, MockWords.asleepNow, MockWords.t1240)
                    Spacer(minLength: 8)
                    baby(m, MockWords.robin, MockWords.t210, MockWords.lastSleep, MockWords.t120, MockWords.t140)
                }
            } else if story {
                HStack(alignment: .top, spacing: 8) {
                    StatusCell(m: m, label: MockWords.lastFeed + MockWords.dot + MockWords.dad, value: MockWords.t210, sub: MockWords.ago65)
                    StatusCell(m: m, label: MockWords.lastSleep, value: MockWords.t120, sub: MockWords.ago115)
                    StatusCell(m: m, label: MockWords.lastNappy, value: MockWords.t140, sub: MockWords.ago95)
                }
                Spacer(minLength: 6)
                Rectangle().fill(m.palette.inkSoft.opacity(0.3)).frame(height: 1)
                Spacer(minLength: 4)
                m.text(MockWords.tonight, 13, 600, display: true)
                line(m, MockWords.t210, MockWords.feed, MockWords.dad, m.palette.feed)
                line(m, MockWords.t140, MockWords.nappy, MockWords.mum, Color(hex: m.palette.tone.diaper))
                line(m, MockWords.t120, MockWords.woke, nil, Color(hex: m.palette.tone.sleep))
                line(m, MockWords.t1240, MockWords.feed, MockWords.nanny, m.palette.feed)
                line(m, MockWords.t1150, MockWords.asleep, nil, Color(hex: m.palette.tone.sleep))
            } else {
                big(m, MockWords.lastFeed, noFeed ? nil : MockWords.t210, noFeed ? nil : MockWords.ago65 + MockWords.dot + MockWords.dad, m.palette.feed)
                Spacer(minLength: 4)
                big(m, MockWords.lastSleep, MockWords.t120, MockWords.ago115, Color(hex: m.palette.tone.sleep))
                Spacer(minLength: 4)
                big(m, MockWords.lastNappy, MockWords.t140, MockWords.ago95 + MockWords.dot + MockWords.mum, Color(hex: m.palette.tone.diaper))
            }
            Spacer(minLength: 8)
            BoardButtons(width: inner)
        }
        .padding(SmallWidgetView.margin)
    }

    private func baby(_ m: Mock, _ name: String, _ feed: String, _ sleepLabel: String, _ sleep: String, _ nappy: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            m.text(name, 17, 600, display: true)
            HStack(alignment: .top, spacing: 8) {
                StatusCell(m: m, label: MockWords.lastFeed, value: feed)
                StatusCell(m: m, label: sleepLabel, value: sleep)
                StatusCell(m: m, label: MockWords.lastNappy, value: nappy)
            }
        }
    }

    private func line(_ m: Mock, _ time: String, _ what: String, _ who: String?, _ dot: Color) -> some View {
        HStack(spacing: 8) {
            Circle().fill(dot).frame(width: 7, height: 7)
            m.text(time, 13, 800).frame(width: 66, alignment: .leading)
            m.text(what, 13)
            Spacer(minLength: 4)
            if let who = who { m.text(who, 11, soft: true) }
        }
        .frame(maxHeight: 26)
    }

    private func big(_ m: Mock, _ label: String, _ value: String?, _ sub: String?, _ dot: Color) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Circle().fill(dot).frame(width: 7, height: 7)
                m.text(label, 13, 800, soft: true)
            }
            if let value = value {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    m.text(value, 30, 600, display: true).fixedSize()
                    if let sub = sub { m.text(sub, 13, soft: true) }
                }
            } else {
                m.text(WCopy.statusNoFeed, 22, 600, display: true, soft: true)
            }
        }
    }
}

/// Lock screen accessories: the system draws them in its own single colour, so these are white on a photo-like ground.
private struct LockRect: View {
    let lines: [String]
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(lines.enumerated()), id: \.offset) { i, s in
                Text(verbatim: s)
                    .brandFont(.body, i == 0 ? 15 : 13, weight: i == 0 ? 800 : 600, scales: .footnote)
                    .foregroundStyle(Color.white.opacity(i == 0 ? 1 : 0.7))
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
            }
        }
        .frame(width: 160, height: 72, alignment: .leading)
    }
}

private struct LockCircle: View {
    let top: String, mid: String, bottom: String?
    var body: some View {
        ZStack {
            Circle().fill(Color.white.opacity(0.16))
            VStack(spacing: -2) {
                Text(verbatim: top).brandFont(.body, 11, weight: 800).foregroundStyle(Color.white.opacity(0.7))
                Text(verbatim: mid).brandFont(.display, 22, weight: 600).foregroundStyle(Color.white).minimumScaleFactor(0.7).lineLimit(1)
                if let b = bottom { Text(verbatim: b).brandFont(.body, 11, weight: 700).foregroundStyle(Color.white.opacity(0.7)) }
            }
            .padding(.horizontal, 6)
        }
        .frame(width: 72, height: 72)
    }
}

/// One tile of a contact sheet: the widget, what it is, which board or spec section it follows, and any deviation.
private struct Tile {
    let title: String
    let ref: String
    let view: AnyView
    var size: CGSize
}

@MainActor
final class MockupTests: XCTestCase {
    private var out = URL(fileURLWithPath: "/")
    let utc = WidgetClock.calendar(TimeZone(identifier: "UTC")!)
    let feedMs: Double = 1_794_881_400_000
    var now: Date { Date(timeIntervalSince1970: (feedMs + 65 * 60_000) / 1000) }

    // ---- the real small widget ----------------------------------------------------------------------------------

    private func model(name: String = "Robin", feed: Double? = 1_794_881_400_000, ill: Bool = false, state: String = "ok",
                       babies: Bool = true, picked: [String] = WDefaults.small) -> SmallWidgetModel {
        let b: [String: Any] = ["id": "b1", "name": name, "healthOpen": ill, "last": ["feed": feed.map { $0 as Any } ?? NSNull()]]
        let o: [String: Any] = ["v": 1, "state": state, "at": now.timeIntervalSince1970 * 1000, "activeBabyId": "b1",
                                "babies": babies ? [b] : [], "shortcuts": ["feed", "sleep", "diaper"]]
        let json = String(data: try! JSONSerialization.data(withJSONObject: o), encoding: .utf8)!
        return SmallWidget.model(json: json, picked: picked, now: now, calendar: utc)
    }

    private func card<V: View>(_ v: V, _ size: CGSize, dark: Bool, type: DynamicTypeSize = .large) -> AnyView {
        AnyView(v.frame(width: size.width, height: size.height)
            .background(SmallWidgetGround())
            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
            .environment(\.colorScheme, dark ? .dark : .light)
            .environment(\.dynamicTypeSize, type))
    }

    /// SIMULATION: the widget drawn as the system would take it (no ground), then only its opacity painted in one tint.
    private func tinted<V: View>(_ v: V, _ size: CGSize) -> AnyView {
        let layer = v.frame(width: size.width, height: size.height)
            .environment(\.colorScheme, .light).environment(\.widgetRenderingMode, .accented)
        let r = ImageRenderer(content: layer)
        r.scale = 3
        let img = r.uiImage!
        return AnyView(ZStack {
            Color(red: 0.10, green: 0.12, blue: 0.20)
            Image(uiImage: img).renderingMode(.template).resizable().foregroundStyle(Color(red: 0.72, green: 0.80, blue: 1.0))
        }
        .frame(width: size.width, height: size.height)
        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous)))
    }

    private func small(_ title: String, _ ref: String, _ m: SmallWidgetModel, side: CGFloat = 148, dark: Bool = false,
                       type: DynamicTypeSize = .large) -> Tile {
        let s = CGSize(width: side, height: side)
        return Tile(title: title, ref: ref, view: card(SmallWidgetView(model: m), s, dark: dark, type: type), size: s)
    }

    // ---- sheets -------------------------------------------------------------------------------------------------

    private func sheet(_ name: String, _ heading: String, columns: Int, _ tiles: [Tile]) throws {
        let cell = (tiles.map(\.size.width).max() ?? 148) + 16
        let rows = stride(from: 0, to: tiles.count, by: columns).map { Array(tiles[$0..<min($0 + columns, tiles.count)]) }
        let view = VStack(alignment: .leading, spacing: 18) {
            Text(verbatim: heading).font(.system(size: 15, weight: .bold))
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                HStack(alignment: .top, spacing: 12) {
                    ForEach(Array(row.enumerated()), id: \.offset) { _, t in
                        VStack(alignment: .leading, spacing: 4) {
                            t.view
                            Text(verbatim: t.title).font(.system(size: 10, weight: .bold))
                            Text(verbatim: t.ref).font(.system(size: 9)).opacity(0.75)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(width: cell, alignment: .topLeading)
                    }
                }
            }
        }
        .foregroundStyle(Color.black)
        .padding(20)
        .background(Color(white: 0.82))
        .environment(\.colorScheme, .light)
        let r = ImageRenderer(content: view)
        r.scale = 2
        let img = try XCTUnwrap(r.uiImage, name)
        try XCTUnwrap(img.pngData()).write(to: out.appendingPathComponent(name + ".png"))
    }

    func testContactSheets() throws {
        let dir = ProcessInfo.processInfo.environment["CUBBY_MOCKUP_OUT"] ?? NSTemporaryDirectory() + "cubby-mockups"
        out = URL(fileURLWithPath: dir, isDirectory: true)
        try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        try smallSheets()
        try mediumSheet()
        try largeSheet()
        try lockSheet()
        try menuSheet()
    }

    /// The long-press menu, from the very items the app hands the system: the icon on the LEFT, as iOS 27 draws it.
    private func menuSheet() throws {
        let states: [(String, String, [ShortcutItem])] = [
            ("A baby (signed in)", "6.10, F16. Four items.", WidgetShortcuts.items(for: ["feed", "sleep", "diaper"], state: "ok")),
            ("Signed out, pregnant, quiet or loss", "6.10 base items.", WidgetShortcuts.items(for: [], state: "quiet")),
        ]
        var t: [Tile] = []
        for dark in [false, true] {
            let ink: Color = dark ? .white : .black
            for (title, ref, items) in states {
                let size = CGSize(width: 250, height: CGFloat(items.count) * 44)
                let view = VStack(spacing: 0) {
                    ForEach(Array(items.enumerated()), id: \.offset) { i, item in
                        HStack(spacing: 12) {
                            self.icon(item.icon).frame(width: 26)
                            Text(verbatim: item.title).font(.system(size: 17))
                            Spacer()
                        }
                        .padding(.horizontal, 16)
                        .frame(height: 43.5)
                        if i < items.count - 1 { Rectangle().fill(ink.opacity(0.14)).frame(height: 0.5) }
                    }
                }
                .foregroundStyle(ink)
                .frame(width: size.width, height: size.height)
                .background(dark ? Color(white: 0.17) : Color(white: 0.97))
                .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                .environment(\.colorScheme, dark ? .dark : .light)
                t.append(Tile(title: title + (dark ? ", night" : ", day"), ref: ref + " Drawing, not iOS's own menu.", view: AnyView(view), size: size))
            }
        }
        try sheet("6-long-press-menu", "LONG-PRESS MENU on the app icon (built). Icons left of the title; the system's Edit Home Screen and Remove App sit under these.", columns: 2, t)
    }

    @ViewBuilder
    private func icon(_ icon: ShortcutIcon) -> some View {
        switch icon {
        case .symbol(let name): Image(systemName: name).font(.system(size: 17))
        case .image(let name):
            if let image = UIImage(named: name, in: Bundle(for: MockupTests.self), compatibleWith: nil) {
                Image(uiImage: image).renderingMode(.template)
            }
        }
    }

    private func smallSheets() throws {
        let real = "Real SmallWidgetView. "
        var a: [Tile] = []
        for dark in [false, true] {
            let n = dark ? "night" : "day"
            a.append(small("Default Sleep + Feed, 148 floor, " + n, real + "6.1 small, F9, F13. Buttons 59x44. No 'Updated' line (6.1 sketch has one).", model(), dark: dark))
            a.append(small("Default, 158, " + n, real + "6.1 small.", model(), side: 158, dark: dark))
            a.append(small("Illness open: second is Health, " + n, real + "F9, 6.3. Quiet (note) colours, never red.", model(ill: true), dark: dark))
            a.append(small("Picked Nappy + Pump, " + n, real + "F9, Edit Widget.", model(picked: ["diaper", "pump"]), dark: dark))
        }
        a.append(small("Picked Activity + Health, night", real + "F9.", model(picked: ["activity", "health"]), dark: true))
        a.append(small("No feed yet, day", real + "F15 (founder 14 Dec).", model(feed: nil)))
        a.append(small("No feed yet, night", real + "F15.", model(feed: nil), dark: true))
        a.append(small("xxLarge, 148", real + "6.1 type cap. Clock drops to 28pt to keep 44pt buttons.", model(), type: .xxLarge))
        a.append(small("Longest labels, xxLarge, 148", real + "6.1: labels shrink, buttons stay 59x44.", model(picked: ["activity", "health"]), type: .xxLarge))
        a.append(small("Nappy + Activity, xxLarge, 158, night", real + "6.1.", model(picked: ["diaper", "activity"]), side: 158, dark: true, type: .xxLarge))
        a.append(small("Long name, 148", real + "6.1: the name truncates, never '· last feed'.", model(name: "Alexandria Catherine")))
        a.append(small("Long name, xxLarge, night", real + "6.1.", model(name: "Alexandria Catherine"), dark: true, type: .xxLarge))
        var twins = model()
        twins.name = "Robin and Wren"
        twins.labelTail = ""
        twins.ago = (twins.ago ?? "") + " · Robin"
        a.append(small("Twins, Both, 148", real + "View only: F12 words. Both is NOT built (no baby picker), and Phase A would open Cubby.", twins))
        try sheet("1-small-buttons", "SMALL with two buttons (systemSmall). 148pt is the floor in spec 6.1. Body tap: unchanged (opens Home for that baby).", columns: 4, a)

        var noButtons = model()
        noButtons.buttons = []
        var noButtonsNone = model(feed: nil)
        noButtonsNone.buttons = []
        var b: [Tile] = []
        for dark in [false, true] {
            let n = dark ? "night" : "day"
            b.append(small("No buttons, tap opens Feed, " + n, real + "Alternative to F9: the whole tile is one tap to Feed. Body link today opens Home, not Feed.", noButtons, dark: dark))
            b.append(small("No buttons, no feed yet, " + n, real + "F15.", noButtonsNone, dark: dark))
            b.append(small("Quiet or loss, " + n, real + "F14: small cub and name. No buttons.", model(state: "quiet", babies: false), dark: dark))
            b.append(small("Signed out, " + n, real + "No buttons.", model(state: "signedOut", babies: false), dark: dark))
        }
        b.append(small("No baby yet, day", real + "No buttons.", model(babies: false)))
        for (title, m) in [("Tinted: buttons", model()), ("Tinted: illness", model(ill: true)), ("Tinted: quiet", model(state: "quiet", babies: false))] {
            let s = CGSize(width: 148, height: 148)
            b.append(Tile(title: "SIMULATION. " + title, ref: "Real view in accented mode; the system's tint is imitated.", view: tinted(SmallWidgetView(model: m), s), size: s))
        }
        try sheet("2-small-other", "SMALL: no-button variant, quiet, signed out, tinted (SIMULATION).", columns: 4, b)
    }

    private func mediumSheet() throws {
        var t: [Tile] = []
        let floor = CGSize(width: 320, height: 148), big = CGSize(width: 338, height: 158)
        func add(_ title: String, _ ref: String, _ kind: MediumBoard.Kind, _ size: CGSize = CGSize(width: 320, height: 148), dark: Bool = false, type: DynamicTypeSize = .large) {
            t.append(Tile(title: title, ref: ref, view: card(MediumBoard(kind: kind, width: size.width, dark: dark), size, dark: dark, type: type), size: size))
        }
        add("320x148 floor, day", "Board Suite-16, spec 6.1 medium. Buttons 62x44 and 90x44. Margins 12.", .normal, floor)
        add("320x148 floor, night", "Spec 6.1 night outlines.", .normal, floor, dark: true)
        add("338x158, day", "6.1 medium.", .normal, big)
        add("Asleep, night", "6.1: label reads Sleep. Phase A: the button only opens.", .asleep, floor, dark: true)
        add("Illness: fourth is Health", "D4, 6.3.", .ill, floor)
        add("No feed yet", "F15.", .noFeed, floor)
        add("Long name", "6.1: the age goes first, then the name.", .longName, floor)
        add("xxLarge, 320x148", "6.1: ago lines drop first where they do not fit.", .normal, floor, type: .xxLarge)
        add("xxLarge, long name, night", "6.1.", .longName, floor, dark: true, type: .xxLarge)
        add("Twins rows, day", "Board Suite-05, spec 6.1 twins. Wren asleep.", .twins, floor)
        add("Twins rows, night", "Spec 6.1 twins. Phase A: Sleep opens Cubby (6.1 'Start both' is Phase B).", .twins, floor, dark: true)
        t.append(Tile(title: "SIMULATION. Tinted", ref: "Accented mode, imitated tint.", view: tinted(MediumBoard(kind: .normal, width: 320, dark: false, mode: .accented), floor), size: floor))
        try sheet("3-medium", "MEDIUM (Phase A board; MOCKUP, not built). Feed, Sleep, Nappy fixed + one pick (D4).", columns: 3, t)
    }

    private func largeSheet() throws {
        let floor = CGSize(width: 320, height: 324), big = CGSize(width: 338, height: 354)
        var t: [Tile] = []
        func add(_ title: String, _ ref: String, story: Bool, _ size: CGSize, dark: Bool = false, type: DynamicTypeSize = .large,
                 noFeed: Bool = false, name: String = MockWords.robin, twins: Bool = false) {
            let board = LargeBoard(story: story, width: size.width, dark: dark, noFeed: noFeed, name: name, twins: twins)
            t.append(Tile(title: title, ref: ref, view: card(board, size, dark: dark, type: type), size: size))
        }
        add("A, tonight's list, day", "F8 ('later'), board Suite-11 recent list. Needs history the snapshot does not carry.", story: true, floor)
        add("A, night", "Same.", story: true, floor, dark: true)
        add("A, xxLarge", "6.1 type cap.", story: true, floor, type: .xxLarge)
        add("B, three facts large, day", "Spec 6.1 type, scaled up. No new data. No log-in-one-tap row (board Suite-02 has one; D6 allows only Sleep in place).", story: false, floor)
        add("B, night", "Same.", story: false, floor, dark: true)
        add("B, 338x354, no feed yet", "F15.", story: false, big, noFeed: true)
        add("A, long name, xxLarge", "6.1: the age goes first, then the name.", story: true, floor, type: .xxLarge, name: MockWords.longName)
        add("A, twins, night", "Board Suite-05 / Suite-11. Spec gives no large twins layout: proposal.", story: true, floor, dark: true, twins: true)
        add("B, twins, day", "Proposal, as above.", story: false, floor, twins: true)
        for (title, story) in [("SIMULATION. A tinted", true), ("SIMULATION. B tinted", false)] {
            t.append(Tile(title: title, ref: "Accented mode, imitated tint.", view: tinted(LargeBoard(story: story, width: 320, dark: false, mode: .accented), floor), size: floor))
        }
        try sheet("4-large", "LARGE (MOCKUP, not built). Two options for the founder: A tonight's story, B bigger facts.", columns: 3, t)
    }

    private func lockSheet() throws {
        let lockGround = LinearGradient(colors: [Color(red: 0.16, green: 0.20, blue: 0.30), Color(red: 0.34, green: 0.24, blue: 0.30)], startPoint: .top, endPoint: .bottom)
        func on<V: View>(_ v: V, _ size: CGSize) -> AnyView {
            AnyView(v.frame(width: size.width, height: size.height).background(lockGround).environment(\.colorScheme, .dark))
        }
        let rect = CGSize(width: 184, height: 92), circ = CGSize(width: 184, height: 92), line = CGSize(width: 260, height: 34)
        func lock(_ key: String, _ v: [String: String] = [:]) -> String { WCopy.fill(WCopy.text(key) ?? key, v) }
        let lf = lock("lock.lastFeed", ["time": "2:10 AM"])
        var t: [Tile] = []
        t.append(Tile(title: "Rectangular, awake", ref: "6.1 lock, board Suite-04. SIMULATION of vibrant.", view: on(LockRect(lines: [lf, "1 hr, 5 min ago", "Robin · " + lock("lock.woke", ["time": "1:20 AM"])]), rect), size: rect))
        t.append(Tile(title: "Rectangular, asleep", ref: "6.1 lock.", view: on(LockRect(lines: [lf, "1 hr, 5 min ago", "Robin · " + lock("lock.asleepSince", ["time": "2:40 AM"])]), rect), size: rect))
        t.append(Tile(title: "Rectangular, long name", ref: "6.1: tail truncates.", view: on(LockRect(lines: [lf, "1 hr, 5 min ago", "Alexandria Catherine · " + lock("lock.woke", ["time": "1:20 AM"])]), rect), size: rect))
        t.append(Tile(title: "Rectangular, twins", ref: "Board Suite-05. Spec 6.1 gives no twins lock layout: proposal.", view: on(LockRect(lines: [lock("lock.lastFeed", ["time": ""]).trimmingCharacters(in: .whitespaces), "Robin 2:10 AM", "Wren 1:50 AM"]), rect), size: rect))
        t.append(Tile(title: "Rectangular, no feed yet", ref: "F15.", view: on(LockRect(lines: [WCopy.statusNoFeed, "Robin · " + lock("lock.woke", ["time": "1:20 AM"])]), rect), size: rect))
        t.append(Tile(title: "Rectangular, details hidden", ref: "6.1: lockScreen.hide shows Cubby alone.", view: on(LockRect(lines: [WCopy.wordCubby]), rect), size: rect))
        t.append(Tile(title: "Circular, time", ref: "NOT in spec (6.1 lists rectangular and inline; no ring). Proposal, mock word 'Fed'.", view: on(LockCircle(top: "Fed", mid: "2:10", bottom: "AM"), circ), size: circ))
        t.append(Tile(title: "Circular, hidden or none", ref: "Proposal.", view: on(LockCircle(top: "", mid: WCopy.wordCubby, bottom: nil), circ), size: circ))
        t.append(Tile(title: "Inline", ref: "6.1 inline: above the lock clock, the system's own font.", view: on(Text(verbatim: lf).font(.system(size: 16, weight: .semibold)).foregroundStyle(Color.white), line), size: line))
        t.append(Tile(title: "Inline, no feed yet", ref: "F15.", view: on(Text(verbatim: WCopy.statusNoFeed).font(.system(size: 16, weight: .semibold)).foregroundStyle(Color.white), line), size: line))

        let s = CGSize(width: 158, height: 158)
        func standby(_ m: SmallWidgetModel, night: Bool) -> AnyView {
            let layer = SmallWidgetView(model: m, background: false).frame(width: s.width, height: s.height).environment(\.colorScheme, .dark)
            guard night else { return AnyView(layer.background(Color.black)) }
            let r = ImageRenderer(content: layer)
            r.scale = 3
            return AnyView(ZStack {
                Color.black
                Image(uiImage: r.uiImage!).renderingMode(.template).resizable().foregroundStyle(Color(red: 0.85, green: 0.12, blue: 0.08))
            }.frame(width: s.width, height: s.height))
        }
        t.append(Tile(title: "StandBy, lit room", ref: "F11: no buttons in StandBy. Real view, background removed. SIMULATION.", view: standby(model(), night: false), size: s))
        t.append(Tile(title: "StandBy, dark room (red)", ref: "Board Suite-21. SIMULATION of the system's red.", view: standby(model(), night: true), size: s))
        t.append(Tile(title: "StandBy, quiet", ref: "F14.", view: standby(model(state: "quiet", babies: false), night: false), size: s))
        try sheet("5-lock-standby", "LOCK SCREEN accessories (not built) and STANDBY (the small widget, which differs: no buttons). No medicine, illness or pregnancy.", columns: 4, t)
    }
}
