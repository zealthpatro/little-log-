import XCTest
import SwiftUI
import WidgetKit

/// The medium, large and Lock Screen widgets (native-ios/Shared/BoardWidget.swift): snapshot in, words out, and the few
/// things about their faces a picture cannot be trusted to show. MockupTests draws the faces themselves to PNGs.
@MainActor
final class BoardWidgetTests: XCTestCase {
    let feedMs: Double = 1_794_881_400_000          // Tue 17 Nov 2026, 2:10 AM UTC
    var nowMs: Double { feedMs + 65 * 60_000 }      // 3:15 AM
    var now: Date { Date(timeIntervalSince1970: nowMs / 1000) }
    let utc = WidgetClock.calendar(TimeZone(identifier: "UTC")!)
    let all = ["feed", "sleep", "diaper", "pump", "activity", "health"]
    let home = "https://little-cubby.com/app/?from=widget"

    func json(_ obj: Any) -> String {
        String(data: try! JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]), encoding: .utf8)!
    }

    func or(_ v: Any?) -> Any { v ?? NSNull() }

    func baby(_ id: String = "b1", _ name: String = "Robin", feed: Double? = 1_794_881_400_000, sleep: Double? = 1_794_878_400_000,
              nappy: Double? = 1_794_879_600_000, nap: Double? = nil, healthOpen: Bool = false, by: String? = "Dad") -> [String: Any] {
        ["id": id, "name": name, "age": ["unit": "month", "n": 2],
         "last": ["feed": or(feed), "sleep": or(sleep), "nappy": or(nappy)],
         "by": ["feed": or(by), "sleep": NSNull(), "nappy": NSNull()],
         "nap": nap.map { ["start": $0, "ack": NSNull()] as [String: Any] as Any } ?? NSNull(), "healthOpen": healthOpen, "moments": []]
    }

    /// The snapshot app/widget-snapshot.js writes. `buttons: nil` is an older app, which has no such field.
    func snap(_ babies: [[String: Any]]? = nil, state: String = "ok", at: Double? = nil, active: String = "b1", hide: Bool = false,
              buttons: [String]? = ["feed", "sleep", "diaper", "pump", "activity", "health"], shortcuts: [String] = ["feed", "sleep", "diaper"]) -> String {
        var o: [String: Any] = ["v": 1, "state": state, "at": at ?? nowMs, "activeBabyId": active, "shortcuts": shortcuts,
                                "lockScreen": ["hide": hide], "pregnancy": NSNull(), "babies": babies ?? [baby()]]
        if let b = buttons { o["buttons"] = b }
        return json(o)
    }

    func board(_ s: String?, picked: String = WDefaults.medium4) -> BoardModel {
        BoardWidget.model(json: s, picked: picked, now: now, calendar: utc)
    }

    func lock(_ s: String?) -> LockModel { LockWidget.model(json: s, now: now, calendar: utc) }
    func keys(_ m: BoardModel) -> [String] { m.buttons.map(\.key) }
    var ago65: String { "1 " + WCopy.agoHr + ", 5 " + WCopy.agoMin + " " + WCopy.statusAgo }

    // ---- medium and large: the three statuses -----------------------------------------------------------------------

    func testTheBoardSaysFeedSleepAndNappyForTheBabyShown() {
        let m = board(snap())
        XCTAssertNil(m.plain)
        XCTAssertEqual(m.name, "Robin")
        XCTAssertEqual(m.age, "2 months old")
        XCTAssertEqual(m.updated, "Updated 3:15 AM")
        XCTAssertEqual(m.facts.map(\.key), ["feed", "sleep", "diaper"])
        XCTAssertEqual(m.facts.map(\.label), ["Last feed", "Last sleep", "Last nappy"])
        XCTAssertEqual(m.facts.map(\.value), ["2:10 AM", "1:20 AM", "1:40 AM"])
        XCTAssertEqual(m.facts.map(\.by), ["Dad", nil, nil])
        XCTAssertEqual(m.facts[0].sub, ago65)
        XCTAssertTrue(m.facts.allSatisfy { $0.subIsAgo && $0.empty == nil })
        XCTAssertEqual(m.facts.map(\.a11y), ["Robin's last feed, 2:10 AM", "Robin's last sleep, 1:20 AM", "Robin's last nappy, 1:40 AM"])
        XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?baby=b1&from=widget")
        XCTAssertEqual(m.baby, "b1")
    }

    func testNothingLoggedYetSaysWhichThing() {
        let m = board(snap([baby(feed: nil, sleep: nil, nappy: nil, by: nil)]))
        XCTAssertEqual(m.facts.map(\.empty), ["No feed yet", "No sleep yet", "No nappy yet"])
        XCTAssertEqual(m.facts.map(\.value), [nil, nil, nil])
        XCTAssertEqual(m.facts.map(\.sub), [nil, nil, nil])
        XCTAssertEqual(m.facts.map(\.a11y), ["No feed yet for Robin", "No sleep yet for Robin", "No nappy yet for Robin"])
        XCTAssertEqual(keys(m), ["feed", "sleep", "diaper", "activity"], "the buttons are there on the first day")
    }

    func testARunningSleepSaysAsleepSinceAndNeverACount() {
        let m = board(snap([baby(nap: feedMs + 30 * 60_000)]))
        let sleep = m.facts[1]
        XCTAssertEqual(sleep.label, "Sleep")
        XCTAssertEqual(sleep.value, "Asleep now")
        XCTAssertEqual(sleep.short, "Asleep")
        XCTAssertEqual(sleep.sub, "since 2:40 AM")
        XCTAssertFalse(sleep.subIsAgo, "the start time is never dropped")
        XCTAssertEqual(sleep.a11y, "Robin, asleep since 2:40 AM")
    }

    func testAnOldEntryWearsItsDayInsteadOfAnAgoLine() {
        let old = feedMs - 30 * 3_600_000                  // Sun 15 Nov, 8:10 PM
        let fact = board(snap([baby(feed: old)])).facts[0]
        XCTAssertEqual(fact.value, "8:10 PM")
        XCTAssertEqual(fact.sub, "Sun")
        XCTAssertFalse(fact.subIsAgo, "a day is never dropped")
        XCTAssertEqual(fact.a11y, "Robin's last feed, Sun 8:10 PM")
    }

    func testTheBoardShowsTheActiveBabyOnly() {
        let two = [baby("b1", "Robin"), baby("b2", "Sam", feed: nil)]
        XCTAssertEqual(board(snap(two, active: "b2")).name, "Sam")
        XCTAssertEqual(board(snap(two, active: "b2")).baby, "b2")
        XCTAssertEqual(board(snap(two, active: "gone")).name, "Robin")
    }

    func testTheAgeSaysOneInTheSingularAndNothingWhenUnknown() {
        XCTAssertEqual(BoardWidget.ageText(.init(unit: "day", n: 1)), "1 day old")
        XCTAssertEqual(BoardWidget.ageText(.init(unit: "week", n: 6)), "6 weeks old")
        XCTAssertEqual(BoardWidget.ageText(.init(unit: "year", n: 1)), "1 year old")
        XCTAssertNil(BoardWidget.ageText(nil))
        XCTAssertNil(BoardWidget.ageText(.init(unit: "fortnight", n: 2)))
    }

    // ---- the four buttons -------------------------------------------------------------------------------------------

    func testTheFourthButtonIsTheParentsPickAndActivityByDefault() {
        XCTAssertEqual(WDefaults.medium4, "activity")
        XCTAssertEqual(BoardWidget.fourthChoices, ["pump", "activity", "health"])
        XCTAssertEqual(BoardButtonChoice.allCases.map(\.rawValue), BoardWidget.fourthChoices, "the Edit Widget sheet offers these")
        XCTAssertEqual(keys(board(snap())), ["feed", "sleep", "diaper", "activity"])
        XCTAssertEqual(keys(board(snap(), picked: "pump")), ["feed", "sleep", "diaper", "pump"])
        XCTAssertEqual(keys(board(snap(), picked: "health")), ["feed", "sleep", "diaper", "health"])
        XCTAssertEqual(keys(board(snap(), picked: "voice")), ["feed", "sleep", "diaper", "activity"])
        XCTAssertEqual(keys(board(snap(), picked: "feed")), ["feed", "sleep", "diaper", "activity"], "never Feed twice")
        let m = board(snap())
        XCTAssertEqual(m.buttons.map(\.label), ["Feed", "Sleep", "Nappy", "Activity"])
        XCTAssertEqual(m.buttons[3].a11y, "Activity for Robin, opens Cubby")
    }

    func testWhileAnIllnessIsOpenTheFourthButtonIsHealthAndThenThePickReturns() {
        for pick in ["activity", "pump", "health"] {
            XCTAssertEqual(keys(board(snap([baby(healthOpen: true)]), picked: pick)), ["feed", "sleep", "diaper", "health"], pick)
        }
        XCTAssertEqual(keys(board(snap([baby(healthOpen: false)]), picked: "pump")), ["feed", "sleep", "diaper", "pump"])
    }

    func testAButtonTheHouseholdDoesNotHaveIsLeftOutNotSwapped() {
        XCTAssertEqual(keys(board(snap(buttons: ["feed", "sleep", "diaper"]))), ["feed", "sleep", "diaper"])
        XCTAssertEqual(keys(board(snap(buttons: ["feed", "diaper", "pump"]), picked: "pump")), ["feed", "diaper", "pump"])
        XCTAssertEqual(keys(board(snap([baby(healthOpen: true)], buttons: ["feed", "sleep", "diaper", "pump"]), picked: "pump")),
                       ["feed", "sleep", "diaper"], "Health only when named, and the pick does not come back in its place")
        XCTAssertEqual(keys(board(snap(buttons: []))), [])
        // An older app: only what shortcuts listed.
        XCTAssertEqual(keys(board(snap(buttons: nil, shortcuts: ["feed", "sleep"]))), ["feed", "sleep"])
    }

    // ---- no board, no buttons ---------------------------------------------------------------------------------------

    func testSignedOutStaleQuietAndEmptyFacesHaveNoBoardAndNoButtons() {
        let stale = nowMs - Double(WRules.staleMs) - 60_000
        let faces: [(String, String?, SmallWidgetModel)] = [
            ("nothing stored", nil, SmallWidget.mark()),
            ("unreadable", "{", SmallWidget.mark()),
            ("quiet or loss", snap([], state: "quiet"), SmallWidget.mark()),
            ("quiet with a baby left in", snap(state: "quiet"), SmallWidget.mark()),
            ("signed out", snap([], state: "signedOut"), SmallWidget.message(WCopy.fallbackSignedOut)),
            ("no baby", snap([]), SmallWidget.message(WCopy.fallbackPickBaby)),
            ("stale", snap(at: stale), SmallWidget.message(WCopy.fallbackStale)),
        ]
        for (what, stored, plain) in faces {
            let m = board(stored)
            XCTAssertEqual(m.plain, plain, what)
            XCTAssertTrue(m.buttons.isEmpty, what)
            XCTAssertTrue(m.facts.isEmpty, what)
            XCTAssertNil(m.baby, what)
            XCTAssertEqual(m.name, "", what)
            XCTAssertEqual(m.url.absoluteString, home, what + ": a tap opens Home")
        }
    }

    func testTheGalleryAndThePlaceholderNeverShowStoredData() {
        let stored = SmallSnapshot.decode(snap())
        let preview = BoardWidget.snapshotModel(isPreview: true, stored: stored, now: now, calendar: utc)
        XCTAssertEqual(preview, BoardWidget.sample())
        XCTAssertTrue(preview.isSample)
        XCTAssertEqual(preview.name, WCopy.smallSampleName)
        XCTAssertNil(preview.baby)
        XCTAssertEqual(preview.url.absoluteString, home)
        XCTAssertEqual(preview.facts.map(\.value), ["2:40 PM", "1:50 PM", "2:10 PM"])
        XCTAssertEqual(preview.facts[0].sub, "1 " + WCopy.agoHr + ", 20 " + WCopy.agoMin + " " + WCopy.statusAgo)
        XCTAssertEqual(keys(preview), ["feed", "sleep", "diaper", "activity"])
        XCTAssertEqual(keys(BoardWidget.sample(picked: "pump")), ["feed", "sleep", "diaper", "pump"])
        XCTAssertEqual(BoardWidget.snapshotModel(isPreview: false, stored: stored, now: now, calendar: utc).name, "Robin")

        let lockPreview = LockWidget.snapshotModel(isPreview: true, stored: stored, now: now, calendar: utc)
        XCTAssertEqual(lockPreview, LockWidget.sample())
        XCTAssertTrue(lockPreview.isSample)
        XCTAssertEqual(lockPreview.inline, "Last feed 2:40 PM")
        XCTAssertEqual(lockPreview.url.absoluteString, home)
        XCTAssertFalse(lockPreview.a11y.contains("Robin"))
        XCTAssertFalse(LockWidget.snapshotModel(isPreview: false, stored: stored, now: now, calendar: utc).isSample)
    }

    // ---- the Lock Screen --------------------------------------------------------------------------------------------

    func testTheLockScreenSaysTheLastFeedAndWhenTheyWoke() {
        let m = lock(snap())
        XCTAssertEqual(m.lines, [LockLine(text: "Last feed 2:10 AM"), LockLine(text: ago65),
                                 LockLine(name: "Robin", text: WCopy.sepDot + "woke 1:20 AM")])
        XCTAssertEqual(m.inline, "Last feed 2:10 AM")
        XCTAssertEqual(m.circle, LockModel.Time(top: "Fed", clock: "2:10", meridiem: WCopy.timeAm))
        XCTAssertEqual(m.a11y, "Robin's last feed, 2:10 AM")
        XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?baby=b1&from=widget")
        XCTAssertEqual(lock(snap([baby(nap: feedMs + 30 * 60_000)])).lines.last,
                       LockLine(text: "Asleep since 2:40 AM"))
        XCTAssertEqual(lock(snap([baby(sleep: nil)])).lines.count, 2)
    }

    /// Founder, 15 Dec: asleep, the lock rectangle drops the name ("Asleep since 2:40 AM"), so a long name can never push
    /// the time off a 160pt tile. Awake keeps "Robin · woke 1:20 AM". This goes red if the name returns while asleep.
    func testTheAsleepLockLineCarriesNoName() {
        for name in ["Robin", "Alexandria Catherine"] {
            let line = lock(snap([baby("b1", name, nap: feedMs + 30 * 60_000)])).lines.last
            XCTAssertNil(line?.name, "asleep: no name on the lock line for \(name)")
            XCTAssertEqual(line?.text, "Asleep since 2:40 AM")
        }
    }

    func testTheLockScreenWithNoFeedOrAnOldOne() {
        let none = lock(snap([baby(feed: nil, sleep: nil)]))
        XCTAssertEqual(none.lines, [LockLine(text: "No feed yet")])
        XCTAssertEqual(none.inline, "No feed yet")
        XCTAssertNil(none.circle, "the round widget says Cubby")
        XCTAssertEqual(none.a11y, "No feed yet for Robin")

        let old = lock(snap([baby(feed: feedMs - 30 * 3_600_000, sleep: nil)]))
        XCTAssertEqual(old.lines, [LockLine(text: "Last feed Sun 8:10 PM")], "no ago line for an old feed")
        XCTAssertEqual(old.circle, LockModel.Time(top: "Sun", clock: "8:10", meridiem: WCopy.timePm), "never an old time passed off as today's")
    }

    func testHidingDetailsLeavesOnlyTheWordCubby() {
        for (what, s) in [("fresh", snap(hide: true)),
                          ("stale", snap(at: nowMs - Double(WRules.staleMs) - 60_000, hide: true)),
                          ("asleep", snap([baby(nap: feedMs)], hide: true))] {
            let m = lock(s)
            XCTAssertEqual(m, LockModel(), what)
            XCTAssertEqual(m.lines, [LockLine(text: "Cubby")], what)
            XCTAssertEqual(m.inline, "Cubby", what)
            XCTAssertNil(m.circle, what)
            XCTAssertEqual(m.a11y, "Cubby", what)
        }
    }

    func testTheLockScreenWithNoBabyToShow() {
        for (what, s) in [("nothing stored", nil), ("quiet or loss", snap(state: "quiet")), ("signed out", snap([], state: "signedOut")),
                          ("no baby", snap([]))] as [(String, String?)] {
            XCTAssertEqual(lock(s), LockModel(), what)
        }
        let stale = lock(snap(at: nowMs - Double(WRules.staleMs) - 60_000))
        XCTAssertEqual(stale.lines, [LockLine(text: WCopy.fallbackStale)])
        XCTAssertEqual(stale.inline, "Cubby")
        XCTAssertNil(stale.circle)
    }

    /// An open illness changes nothing on the Lock Screen: no word, no button, no different line.
    func testNothingAboutIllnessReachesTheLockScreen() {
        XCTAssertEqual(lock(snap([baby(healthOpen: true)])), lock(snap([baby(healthOpen: false)])))
    }

    // ---- the faces --------------------------------------------------------------------------------------------------

    /// The narrowest medium and large widgets (on the smallest phones), in points.
    static let medium = CGSize(width: 320, height: 148)
    static let large = CGSize(width: 320, height: 324)

    func render<V: View>(_ v: V, _ size: CGSize, dark: Bool = false, type: DynamicTypeSize = .large) -> UIImage? {
        let r = ImageRenderer(content: v.frame(width: size.width, height: size.height)
            .background(SmallWidgetGround())
            .environment(\.colorScheme, dark ? .dark : .light)
            .environment(\.dynamicTypeSize, type))
        r.scale = 3
        return r.uiImage
    }

    func pixels(_ img: UIImage) -> (w: Int, h: Int, px: [UInt8]) {
        let cg = img.cgImage!
        var px = [UInt8](repeating: 0, count: cg.width * cg.height * 4)
        let ctx = CGContext(data: &px, width: cg.width, height: cg.height, bitsPerComponent: 8, bytesPerRow: cg.width * 4,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: cg.width, height: cg.height))
        return (cg.width, cg.height, px)
    }

    /// The box, in points, of everything drawn in this colour; nil when the colour is not there.
    func box(_ img: UIImage, hex: UInt32) -> CGRect? {
        let (w, h, px) = pixels(img)
        let want = [Int(hex >> 16 & 255), Int(hex >> 8 & 255), Int(hex & 255)]
        var x0 = w, x1 = -1, y0 = h, y1 = -1
        for y in 0..<h {
            for x in 0..<w where (0..<3).allSatisfy({ abs(Int(px[(y * w + x) * 4 + $0]) - want[$0]) <= 2 }) {
                x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y)
            }
        }
        return x1 < 0 ? nil : CGRect(x: Double(x0) / 3, y: Double(y0) / 3, width: Double(x1 - x0 + 1) / 3, height: Double(y1 - y0 + 1) / 3)
    }

    /// Every button keeps a 44pt frame inside the margins at the floor, at the default and the largest text, on the
    /// fullest face (a running sleep, a logger, a long name). Sleep is the wide one.
    func testAllFourButtonsKeepA44PointFrameAtTheFloor() throws {
        let m = board(snap([baby("b1", "Maximiliana-Rose", nap: feedMs + 30 * 60_000)]))
        XCTAssertEqual(keys(m), ["feed", "sleep", "diaper", "activity"])
        for (size, large) in [(Self.medium, false), (Self.large, true)] {
            for type in [DynamicTypeSize.large, .xxLarge] {
                let img = try XCTUnwrap(render(BoardWidgetView(model: m, large: large, background: true), size, type: type))
                let fills = try ["feed", "sleep", "diaper", "activity"].map { key in
                    try XCTUnwrap(box(img, hex: SmallPalette.category(key, WPalette.day).soft), "\(key) button not drawn, large \(large) \(type)")
                }
                for (key, f) in zip(keys(m), fills) {
                    XCTAssertGreaterThanOrEqual(f.height, 43, "\(key) large \(large) \(type): \(f.height)pt")
                    XCTAssertGreaterThanOrEqual(f.width, 44, "\(key) large \(large) \(type): \(f.width)pt")
                    XCTAssertGreaterThanOrEqual(f.minX, SmallWidgetView.margin - 0.5, key)
                    XCTAssertLessThanOrEqual(f.maxX, size.width - SmallWidgetView.margin + 0.5, key)
                    XCTAssertLessThanOrEqual(f.maxY, size.height - SmallWidgetView.margin + 0.5, "\(key) large \(large) \(type)")
                }
                XCTAssertGreaterThan(fills[1].width, fills[0].width * 1.3, "Sleep is the wide button")
            }
        }
    }

    /// At the default text size the narrowest medium widget still has room for the ago line: it is only dropped, and the
    /// text only steps down, where the buttons would otherwise leave the widget.
    func testTheAgoLineIsDrawnAtTheFloorAtTheDefaultSize() throws {
        let with = board(snap())
        var without = with
        without.facts[0].sub = nil
        let a = try XCTUnwrap(render(BoardWidgetView(model: with, background: true), Self.medium))
        let b = try XCTUnwrap(render(BoardWidgetView(model: without, background: true), Self.medium))
        XCTAssertNotEqual(a.pngData(), b.pngData())
    }

    /// Every button label is drawn whole: each label fits its button at the largest text allowed.
    func testEveryButtonLabelFitsItsButtonAtTheFloor() {
        let unit = (Self.medium.width - 2 * SmallWidgetView.margin - 3 * SmallWidgetView.buttonGap) / 4.0
        for action in WActions.all where action.places.contains("small") {
            let r = ImageRenderer(content: Text(action.label).brandFont(.body, 12, weight: 800, scales: .footnote).lineLimit(1).fixedSize()
                .environment(\.dynamicTypeSize, .xxLarge))
            let w = r.uiImage?.size.width ?? .infinity
            XCTAssertLessThanOrEqual(w, unit * 0.9 - 6, "\(action.label) is \(w)pt in a \(unit * 0.9)pt button")
        }
    }

    func testNoButtonsAreDrawnWhereTheBackgroundIsRemoved() throws {
        for large in [false, true] {
            let size = large ? Self.large : Self.medium
            let feedSoft = WPalette.day.feedSoft
            let shown = try XCTUnwrap(render(BoardWidgetView(model: board(snap()), large: large, background: true), size))
            XCTAssertNotNil(box(shown, hex: feedSoft), "large \(large)")
            let standby = try XCTUnwrap(render(BoardWidgetView(model: board(snap()), large: large, background: false), size))
            XCTAssertNil(box(standby, hex: feedSoft), "large \(large): no button in StandBy")
        }
    }

    /// The quiet, signed-out and stale faces of the larger sizes are the small widget's own, with no button colour.
    func testThePlainFacesAreTheSmallWidgetsOwn() throws {
        let quiet = board(snap([], state: "quiet"))
        let img = try XCTUnwrap(render(BoardWidgetView(model: quiet, background: true), Self.medium))
        let same = try XCTUnwrap(render(SmallWidgetView(model: SmallWidget.mark(), background: true), Self.medium))
        XCTAssertEqual(img.pngData(), same.pngData())
        XCTAssertNil(box(img, hex: WPalette.day.feedSoft))
    }

    /// The round and rectangular faces draw something in every state, and the round one says Cubby where there is no time.
    func testTheLockFacesDraw() throws {
        let size = CGSize(width: 160, height: 72), round = CGSize(width: 72, height: 72)
        for (what, m) in [("fed", lock(snap())), ("hidden", lock(snap(hide: true))), ("old", lock(snap([baby(feed: feedMs - 30 * 3_600_000)])))] {
            for (view, s) in [(AnyView(LockRectView(model: m)), size), (AnyView(LockCircleView(model: m)), round)] {
                let img = try XCTUnwrap(render(view, s, dark: true), what)
                let blank = try XCTUnwrap(render(Color.clear, s, dark: true), what)
                XCTAssertNotEqual(img.pngData(), blank.pngData(), what)
            }
        }
        let hidden = try XCTUnwrap(render(LockCircleView(model: lock(snap(hide: true))), round, dark: true))
        let fed = try XCTUnwrap(render(LockCircleView(model: lock(snap())), round, dark: true))
        XCTAssertNotEqual(hidden.pngData(), fed.pngData())
    }
}

// ---- the approved 16 November look ----------------------------------------------------------------------------------
extension BoardWidgetTests {
    func testWhileANapRunsTheBoardButtonReadsStopSleep() {
        let asleep = BoardWidget.model(json: snap([baby(nap: feedMs + 30 * 60_000)]), now: now, calendar: utc)
        let stop = asleep.buttons.first { $0.key == "sleep" }
        XCTAssertEqual(stop?.label, "Stop sleep")
        XCTAssertEqual(stop?.glyph, .stop)
        XCTAssertEqual(stop?.a11y, "Stop sleep for Robin, opens Cubby")
        let awake = BoardWidget.model(json: snap([baby()]), now: now, calendar: utc).buttons.first { $0.key == "sleep" }
        XCTAssertEqual(awake?.label, "Sleep")
        XCTAssertEqual(awake?.glyph, .moon)
    }
}

// ---- twins (spec 6.4): a medium on a twins family shows a row each --------------------------------------------------
extension BoardWidgetTests {
    private func twins(_ a: [String: Any], _ b: [String: Any], are: Bool = true) -> BoardModel {
        var o = try! JSONSerialization.jsonObject(with: Data(snap([a, b]).utf8)) as! [String: Any]
        o["twins"] = are
        return board(json(o))
    }

    func testTwinsGetARowEachWithTheFeedOrTheNap() {
        let m = twins(baby(), baby("b2", "Wren", nap: feedMs + 30 * 60_000))
        XCTAssertEqual(m.rows.map(\.name), ["Robin", "Wren"])
        XCTAssertEqual(m.rows.map(\.text), ["Last feed 2:10 AM", "Asleep since 2:40 AM"])
        XCTAssertEqual(m.rows.map(\.sub), [ago65, nil])
        XCTAssertTrue(m.facts.isEmpty, "no single baby's columns")
        XCTAssertEqual(m.name, "", "the header names nobody")
        XCTAssertFalse(m.updated.isEmpty)
        XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?baby=both&from=widget")
        XCTAssertEqual(m.baby, "both")
        XCTAssertEqual(keys(m), ["feed", "sleep", "diaper", "activity"])
        XCTAssertEqual(m.buttons.first { $0.key == "feed" }?.a11y, "Feed for Robin and Wren, opens Cubby")
        let sleep = m.buttons.first { $0.key == "sleep" }
        XCTAssertEqual(sleep?.label, "Stop sleep")
        XCTAssertEqual(sleep?.a11y, "Stop sleep for Wren, opens Cubby")
    }

    func testATwinWithNoFeedSaysSoAndAnOldFeedKeepsItsDay() {
        let m = twins(baby(feed: nil), baby("b2", "Wren", feed: feedMs - 26 * 3_600_000))
        XCTAssertEqual(m.rows.first?.text, WCopy.statusNoFeed)
        XCTAssertNil(m.rows.first?.sub)
        XCTAssertNotNil(m.rows.last?.sub)
        XCTAssertEqual(m.rows.last?.subIsAgo, false, "a day label is never dropped")
    }

    func testSiblingsStayOnTheActiveBaby() {
        let m = twins(baby(), baby("b2", "Wren"), are: false)
        XCTAssertTrue(m.rows.isEmpty)
        XCTAssertEqual(m.name, "Robin")
        XCTAssertEqual(m.baby, "b1")
    }

    func testTwinsHealthGoesToTheUnwellTwin() {
        let one = twins(baby(), baby("b2", "Wren", healthOpen: true))
        XCTAssertEqual(one.buttons.map(\.key).last, "health")
        XCTAssertEqual(one.buttons.map(\.baby), [nil, nil, nil, "b2"])
        XCTAssertEqual(one.buttons.last?.a11y, "Health for Wren, opens Cubby")
        let both = twins(baby(healthOpen: true), baby("b2", "Wren", healthOpen: true))
        XCTAssertNil(both.buttons.last?.baby, "both unwell: Cubby asks which")
    }
}

// ---- Edit Widget: which baby on the board (spec 6.2, 6.4) ----------------------------------------------------------
extension BoardWidgetTests {
    private func pick(_ choice: String?, twins: Bool, _ babies: [[String: Any]]? = nil) -> BoardModel {
        var o = try! JSONSerialization.jsonObject(with: Data(snap(babies ?? [baby(), baby("b2", "Wren")]).utf8)) as! [String: Any]
        o["twins"] = twins
        return BoardWidget.model(SmallSnapshot.decode(json(o)), now: now, calendar: utc, choice: choice)
    }

    func testAChosenBabyGetsTheSingleBoardEvenForTwins() {
        let m = pick("b2", twins: true)
        XCTAssertTrue(m.rows.isEmpty)
        XCTAssertEqual(m.name, "Wren")
        XCTAssertEqual(m.baby, "b2")
        XCTAssertEqual(m.facts.count, 3)
    }

    func testSiblingsSetToBothGetRowsButOpenTheActiveBaby() {
        let m = pick("both", twins: false)
        XCTAssertEqual(m.rows.map(\.name), ["Robin", "Wren"])
        XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?baby=b1&from=widget")
        XCTAssertEqual(m.baby, "b1")
        XCTAssertEqual(m.buttons.first { $0.key == "feed" }?.a11y, "Feed for Robin, opens Cubby")
    }

    func testBoardDefaultsAndBabyGone() {
        XCTAssertEqual(pick(nil, twins: true).rows.count, 2)
        XCTAssertTrue(pick(nil, twins: false).rows.isEmpty)
        XCTAssertEqual(pick("b9", twins: true).plain?.message, WCopy.fallbackPickBaby)
        let three = [baby(), baby("b2", "Wren"), baby("b3", "Finch")]
        XCTAssertTrue(pick("both", twins: false, three).rows.isEmpty)
        XCTAssertEqual(pick("b3", twins: false, three).name, "Finch")
    }
}

// ---- month days on the board (spec F10) ------------------------------------------------------------------------------
extension BoardWidgetTests {
    private func withDay(_ ms: [[String: Any]]) -> BoardModel {
        var b = baby(); b["moments"] = ms
        return board(snap([b]))
    }

    func testTheAgeLineBecomesTheMonthDay() {
        let m = withDay([["at": 1_794_873_600_000.0, "unit": "month", "n": 3]]).moment
        XCTAssertEqual(m?.line, "3 months today")
        XCTAssertEqual(m?.a11y, "Robin is 3 months old today")
        XCTAssertEqual(m?.url.absoluteString, "https://little-cubby.com/app/?go=monthcard&baby=b1&m=3&from=widget")
        XCTAssertEqual(board(snap([baby()])).moment, nil)
        XCTAssertEqual(withDay([["at": 1_794_873_600_000.0 - 86_400_000, "unit": "month", "n": 2]]).moment?.line, nil)
    }

    func testTwinsOnTheBoardShareTheLine() {
        var a = baby(), b = baby("b2", "Wren")
        let d: [[String: Any]] = [["at": 1_794_873_600_000.0, "unit": "month", "n": 1]]
        a["moments"] = d; b["moments"] = d
        var o = try! JSONSerialization.jsonObject(with: Data(snap([a, b]).utf8)) as! [String: Any]
        o["twins"] = true
        let m = BoardWidget.model(json: json(o), now: now, calendar: utc)
        XCTAssertEqual(m.moment?.line, "Robin and Wren" + WCopy.sepDot + "1 month today")
        XCTAssertEqual(m.moment?.a11y, "Robin is 1 month old today and Wren is 1 month old today")
        XCTAssertEqual(m.rows.count, 2, "times and statuses never move")
    }
}

// ---- a long sleep asks "Still asleep?" (spec 6.7) -------------------------------------------------------------------
extension BoardWidgetTests {
    private var hour: Double { 3_600_000 }

    private func asleep(_ hours: Double, ackHoursAgo: Double? = nil, day: Bool = false) -> BoardModel {
        var b = baby(nap: nowMs - hours * hour)
        if let a = ackHoursAgo { b["nap"] = ["start": nowMs - hours * hour, "ack": nowMs - a * hour] }
        if day { b["moments"] = [["at": 1_794_873_600_000.0, "unit": "month", "n": 3]] }
        return board(snap([b]))
    }

    func testASleepOfTwelveHoursAsksAndSendsTheStopToTheCorrectionSheet() {
        let m = asleep(13)
        XCTAssertEqual(m.ask, WCopy.headerAsk)
        XCTAssertNil(m.age, "the age gives way to the question")
        let sleep = m.buttons.first { $0.key == "sleep" }
        XCTAssertEqual(sleep?.label, "Stop sleep")
        XCTAssertEqual(sleep?.action, "sleepfix")
        XCTAssertEqual(m.facts.first { $0.key == "sleep" }?.value, WCopy.statusAsleepNow, "the status stays as Home shows it")
    }

    func testAShorterSleepOrAFreshStillAsleepDoesNotAsk() {
        XCTAssertNil(asleep(11.9).ask)
        XCTAssertNil(asleep(11.9).buttons.first { $0.key == "sleep" }?.action)
        XCTAssertNil(asleep(13, ackHoursAgo: 5.9).ask, "the parent said still asleep")
        XCTAssertEqual(asleep(13, ackHoursAgo: 6).ask, WCopy.headerAsk, "that answer is six hours old")
        XCTAssertEqual(asleep(25, ackHoursAgo: 1).ask, WCopy.headerAsk, "over a day, always")
        XCTAssertNotNil(asleep(13, ackHoursAgo: 1).age)
    }

    func testTheQuestionTakesTheMonthDaysPlace() {
        XCTAssertNil(asleep(13, day: true).moment)
        XCTAssertNotNil(asleep(1, day: true).moment)
    }

    func testOneTwinAsleepTooLongAsksAndOpensThatTwinsSleep() {
        var o = try! JSONSerialization.jsonObject(with: Data(snap([baby(), baby("b2", "Wren", nap: nowMs - 13 * hour)]).utf8)) as! [String: Any]
        o["twins"] = true
        let m = BoardWidget.model(json: json(o), now: now, calendar: utc)
        XCTAssertEqual(m.ask, WCopy.headerAsk)
        let sleep = m.buttons.first { $0.key == "sleep" }
        XCTAssertEqual(sleep?.action, "sleepfix")
        XCTAssertEqual(sleep?.baby, "b2")
    }
}
