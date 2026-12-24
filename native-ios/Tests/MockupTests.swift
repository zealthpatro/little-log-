import XCTest
import SwiftUI
import WidgetKit

// Contact sheets of every widget size, drawn from the REAL views (SmallWidgetView, BoardWidgetView, the Lock views) with
// the real models, so what a person looks at is what the extension draws. Set TEST_RUNNER_CUBBY_MOCKUP_OUT=<dir> to keep
// the sheets; without it they are drawn into the temporary directory, so a change to the widget's pieces cannot leave this
// file unbuildable or blank. Tinted, vibrant and StandBy tiles are simulations: ImageRenderer does not apply the system's
// recolouring. The founder's option A for the large widget is parked and not drawn.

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

    // ---- the real medium, large and lock widgets -------------------------------------------------------------------

    private func snapJSON(name: String = "Robin", feed: Double? = 1_794_881_400_000, sleep: Double? = 1_794_878_400_000,
                          nappy: Double? = 1_794_879_600_000, nap: Double? = nil, ill: Bool = false, state: String = "ok",
                          hide: Bool = false, babies: Bool = true, staleBy: Double = 0) -> String {
        func v(_ x: Double?) -> Any { x.map { $0 as Any } ?? NSNull() }
        let b: [String: Any] = ["id": "b1", "name": name, "age": ["unit": "month", "n": 2], "healthOpen": ill,
                                "last": ["feed": v(feed), "sleep": v(sleep), "nappy": v(nappy)],
                                "by": ["feed": (feed == nil ? NSNull() as Any : "Dad" as Any), "sleep": NSNull(), "nappy": NSNull()],
                                "nap": nap.map { ["start": $0, "ack": false] as [String: Any] as Any } ?? NSNull()]
        let o: [String: Any] = ["v": 1, "state": state, "at": now.timeIntervalSince1970 * 1000 - staleBy, "activeBabyId": "b1",
                                "lockScreen": ["hide": hide], "babies": babies ? [b] : [], "shortcuts": ["feed", "sleep", "diaper"],
                                "buttons": ["feed", "sleep", "diaper", "pump", "activity", "health"]]
        return String(data: try! JSONSerialization.data(withJSONObject: o), encoding: .utf8)!
    }

    private func board(_ json: String, picked: String = WDefaults.medium4) -> BoardModel {
        BoardWidget.model(json: json, picked: picked, now: now, calendar: utc)
    }

    private func mediumSheet() throws {
        var t: [Tile] = []
        let floor = CGSize(width: 320, height: 148), big = CGSize(width: 338, height: 158)
        let stale = Double(WRules.staleMs) + 60_000
        func add(_ title: String, _ ref: String, _ m: BoardModel, _ size: CGSize = CGSize(width: 320, height: 148), dark: Bool = false,
                 type: DynamicTypeSize = .large, background: Bool = true) {
            t.append(Tile(title: title, ref: ref, view: card(BoardWidgetView(model: m, background: background), size, dark: dark, type: type), size: size))
        }
        add("320x148 floor, day", "Spec 6.1 medium. Buttons 44pt tall, margins 12.", board(snapJSON()), floor)
        add("320x148 floor, night", "Spec 6.1 night outlines.", board(snapJSON()), floor, dark: true)
        add("338x158, day", "6.1 medium.", board(snapJSON()), big)
        add("Asleep, night", "6.1: label reads Sleep, 'Asleep now', since 2:40 AM.", board(snapJSON(nap: 1_794_883_200_000)), floor, dark: true)
        add("Illness: fourth is Health", "6.3. The word Health only; nothing about the illness.", board(snapJSON(ill: true)), floor)
        add("Pump picked", "6.2, Edit Widget: Your button.", board(snapJSON(), picked: "pump"), floor)
        add("Nothing logged yet", "F15 amended: No feed, sleep, nappy yet.", board(snapJSON(feed: nil, sleep: nil, nappy: nil)), floor)
        add("An old feed wears its day", "6.1: a day instead of the ago line.", board(snapJSON(feed: 1_794_881_400_000 - 30 * 3_600_000)), floor)
        add("Long name", "6.1: the age goes first, then the name.", board(snapJSON(name: "Alexandria Catherine")), floor)
        add("xxLarge, 320x148", "6.1: ago lines drop first, then the text steps down.", board(snapJSON()), floor, type: .xxLarge)
        add("xxLarge, asleep, night", "Fullest face: the since line cannot drop.", board(snapJSON(name: "Alexandria Catherine", nap: 1_794_883_200_000)), floor, dark: true, type: .xxLarge)
        add("xxLarge, 338x158", "Room for one step more.", board(snapJSON()), big, type: .xxLarge)
        add("Catch up (stale)", "6.9: no statuses, no buttons.", board(snapJSON(staleBy: stale)), floor)
        add("Signed out", "No buttons.", board(snapJSON(state: "signedOut", babies: false)), floor, dark: true)
        add("Quiet or loss", "F14: the small cub and Cubby. No buttons.", board(snapJSON(state: "quiet", babies: false)), floor)
        add("StandBy (background removed)", "F11: no buttons. SIMULATION.", board(snapJSON()), floor, dark: true, background: false)
        t.append(Tile(title: "SIMULATION. Tinted", ref: "Accented mode, imitated tint.",
                      view: tinted(BoardWidgetView(model: board(snapJSON()), background: true), floor), size: floor))
        try sheet("3-medium", "MEDIUM, the real BoardWidgetView. Feed, Sleep, Nappy fixed + one pick (6.2).", columns: 3, t)
    }

    private func largeSheet() throws {
        let floor = CGSize(width: 320, height: 324), big = CGSize(width: 338, height: 354)
        let stale = Double(WRules.staleMs) + 60_000
        var t: [Tile] = []
        func add(_ title: String, _ ref: String, _ m: BoardModel, _ size: CGSize, dark: Bool = false, type: DynamicTypeSize = .large,
                 background: Bool = true) {
            t.append(Tile(title: title, ref: ref, view: card(BoardWidgetView(model: m, large: true, background: background), size, dark: dark, type: type), size: size))
        }
        add("B, three big facts, day", "Founder's pick (14 Dec). No new data.", board(snapJSON()), floor)
        add("B, night", "Dots wear each category's hue.", board(snapJSON()), floor, dark: true)
        add("B, 338x354", "", board(snapJSON()), big)
        add("Asleep", "'Asleep now', since 2:40 AM beside it.", board(snapJSON(nap: 1_794_883_200_000)), floor)
        add("Illness: fourth is Health", "6.3.", board(snapJSON(ill: true)), floor, dark: true)
        add("Nothing logged yet", "F15 amended.", board(snapJSON(feed: nil, sleep: nil, nappy: nil)), big)
        add("An old feed wears its day", "A day, never an old time passed off as today's.", board(snapJSON(feed: 1_794_881_400_000 - 30 * 3_600_000)), floor)
        add("xxLarge", "The times stay at 30pt.", board(snapJSON()), floor, type: .xxLarge)
        add("xxLarge, long name, night", "6.1: the age goes first, then the name.", board(snapJSON(name: "Alexandria Catherine")), floor, dark: true, type: .xxLarge)
        add("Catch up (stale)", "6.9.", board(snapJSON(staleBy: stale)), floor)
        add("StandBy (background removed)", "No buttons. SIMULATION.", board(snapJSON()), floor, dark: true, background: false)
        t.append(Tile(title: "SIMULATION. Tinted", ref: "Accented mode, imitated tint.",
                      view: tinted(BoardWidgetView(model: board(snapJSON()), large: true, background: true), floor), size: floor))
        try sheet("4-large", "LARGE, the real BoardWidgetView, option B (three big facts). Option A is parked.", columns: 3, t)
    }

    private func lockSheet() throws {
        let lockGround = LinearGradient(colors: [Color(red: 0.16, green: 0.20, blue: 0.30), Color(red: 0.34, green: 0.24, blue: 0.30)], startPoint: .top, endPoint: .bottom)
        // SIMULATION of the system's vibrant white: the views set no colour of their own.
        func on<V: View>(_ v: V, _ size: CGSize) -> AnyView {
            AnyView(v.foregroundStyle(Color.white).frame(width: size.width, height: size.height).background(lockGround).environment(\.colorScheme, .dark))
        }
        let rect = CGSize(width: 160, height: 72), circ = CGSize(width: 76, height: 76), line = CGSize(width: 260, height: 34)
        func lock(_ json: String) -> LockModel { LockWidget.model(json: json, now: now, calendar: utc) }
        let old = snapJSON(feed: 1_794_881_400_000 - 30 * 3_600_000)
        let napping = snapJSON(nap: 1_794_883_200_000)
        let stale = snapJSON(staleBy: Double(WRules.staleMs) + 60_000)
        var t: [Tile] = []
        func r(_ title: String, _ ref: String, _ json: String, type: DynamicTypeSize = .large) {
            t.append(Tile(title: title, ref: ref, view: AnyView(on(LockRectView(model: lock(json)), rect).environment(\.dynamicTypeSize, type)), size: rect))
        }
        func c(_ title: String, _ ref: String, _ json: String) {
            t.append(Tile(title: title, ref: ref, view: on(LockCircleView(model: lock(json)), circ), size: circ))
        }
        func i(_ title: String, _ ref: String, _ json: String) {
            t.append(Tile(title: title, ref: ref, view: on(LockInlineView(model: lock(json)).font(.system(size: 16, weight: .semibold)), line), size: line))
        }
        r("Rectangular, awake", "6.1 lock. The system's own colour (simulated white).", snapJSON())
        r("Rectangular, asleep", "6.1 lock.", napping)
        r("Rectangular, long name", "6.1: the name truncates, never the tail.", snapJSON(name: "Alexandria Catherine"))
        r("Rectangular, xLarge text", "The three lines still fit.", snapJSON(), type: .xLarge)
        r("Rectangular, xxLarge text", "Capped at xLarge: same as above.", snapJSON(), type: .xxLarge)
        r("Rectangular, old feed", "A day, no ago line.", old)
        r("Rectangular, no feed yet", "F15.", snapJSON(feed: nil, sleep: nil))
        r("Rectangular, details hidden", "6.1: Cubby alone, even when stale.", snapJSON(hide: true))
        r("Rectangular, catch up", "6.9.", stale)
        r("Rectangular, illness open", "Same as no illness: nothing about it here.", snapJSON(ill: true))
        c("Circular, time", "Founder, 14 Dec: the time of the last feed.", snapJSON())
        c("Circular, old feed", "The day over the time.", old)
        c("Circular, no feed yet", "Cubby.", snapJSON(feed: nil))
        c("Circular, hidden", "Cubby.", snapJSON(hide: true))
        c("Circular, catch up", "Cubby.", stale)
        i("Inline", "6.1 inline: above the lock clock, the system's own font.", snapJSON())
        i("Inline, no feed yet", "F15.", snapJSON(feed: nil))
        i("Inline, hidden", "Cubby alone.", snapJSON(hide: true))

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
        try sheet("5-lock-standby", "LOCK SCREEN, the real views (rectangular, circular, inline), and STANDBY (the small widget, no buttons). No medicine, illness or pregnancy.", columns: 4, t)
    }
}
