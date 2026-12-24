import XCTest

/// The small widget's words (native-ios/Shared/SmallWidget.swift): snapshot in, view model out.
final class SmallWidgetTests: XCTestCase {
    // 2026-11-16 02:10 UTC, and "now" 1 hr 5 min later.
    let feedMs: Double = 1_794_881_400_000
    lazy var now = Date(timeIntervalSince1970: (feedMs + 65 * 60_000) / 1000)
    let utc = WidgetClock.calendar(TimeZone(identifier: "UTC")!)

    func json(_ obj: Any) -> String {
        String(data: try! JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]), encoding: .utf8)!
    }

    func baby(_ id: String, _ name: String, feed: Double?) -> [String: Any] {
        ["id": id, "name": name, "age": ["unit": "month", "n": 2],
         "last": ["feed": feed.map { $0 as Any } ?? NSNull(), "sleep": NSNull(), "nappy": NSNull()],
         "by": ["feed": "Dad", "sleep": NSNull(), "nappy": NSNull()], "nap": NSNull(), "healthOpen": false, "moments": []]
    }

    /// The snapshot app/widget-snapshot.js writes, keys in its order.
    func app(state: String = "ok", at: Double? = nil, active: Any? = "b1", babies: [[String: Any]]? = nil, v: Any = 1) -> String {
        var o: [String: Any] = ["v": v, "state": state, "at": at ?? (now.timeIntervalSince1970 * 1000), "twins": false,
                                "lockScreen": ["hide": false], "shortcuts": ["feed"], "pregnancy": NSNull(),
                                "babies": babies ?? [baby("b1", "Robin", feed: feedMs)]]
        if let a = active { o["activeBabyId"] = a } else { o["activeBabyId"] = NSNull() }
        return json(o)
    }

    func model(_ s: String?) -> SmallWidgetModel { SmallWidget.model(json: s, now: now, calendar: utc) }

    // ---- ok -----------------------------------------------------------------------------------------------------

    func testOkWithAFeed() {
        let m = model(app())
        XCTAssertEqual(m.mode, .feed)
        XCTAssertEqual(m.name, "Robin")
        XCTAssertEqual(m.labelTail, WCopy.sepDot + WCopy.smallLastFeed)
        XCTAssertEqual(m.clock, "2:10")
        XCTAssertEqual(m.meridiem, WCopy.timeAm)
        XCTAssertEqual(m.ago, "1 " + WCopy.agoHr + ", 5 " + WCopy.agoMin + " " + WCopy.statusAgo)
        XCTAssertNil(m.notYet)
        XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?baby=b1&from=widget")
        XCTAssertEqual(m.a11y, "Robin's last feed, 2:10 AM")
    }

    func testOkWithNoFeedYet() {
        let m = model(app(babies: [baby("b1", "Robin", feed: nil)]))
        XCTAssertEqual(m.mode, .feed)
        XCTAssertNil(m.clock)
        XCTAssertNil(m.ago)
        XCTAssertEqual(m.notYet, "No feed yet")
        XCTAssertEqual(m.notYet, WCopy.statusNoFeed)
        XCTAssertEqual(m.a11y, "No feed yet for Robin")
        XCTAssertEqual(m.name, "Robin")
    }

    // ---- the two buttons (founder, 14 Dec 2026; spec F9) -----------------------------------------------------------

    func buttons(_ picked: [String] = WDefaults.small, shortcuts: Any? = ["feed", "sleep", "diaper"], healthOpen: Any? = false,
                 state: String = "ok", named: Any? = ["feed", "sleep", "diaper", "pump", "activity", "health"]) -> SmallWidgetModel {
        var b = baby("b1", "Robin", feed: feedMs)
        b["healthOpen"] = healthOpen
        var o: [String: Any] = ["v": 1, "state": state, "at": now.timeIntervalSince1970 * 1000, "activeBabyId": "b1", "babies": [b]]
        o["shortcuts"] = shortcuts
        o["buttons"] = named
        return SmallWidget.model(json: json(o), picked: picked, now: now, calendar: utc)
    }

    func keys(_ m: SmallWidgetModel) -> [String] { m.buttons.map(\.key) }

    func testTheDefaultButtonsAreSleepThenFeedForTheBabyShown() {
        let m = buttons()
        XCTAssertEqual(keys(m), ["sleep", "feed"])
        XCTAssertEqual(m.buttons.map(\.label), ["Sleep", "Feed"])
        XCTAssertEqual(m.buttons.map(\.a11y), ["Sleep for Robin, opens Cubby", "Feed for Robin, opens Cubby"])
        XCTAssertEqual(m.baby, "b1")
        XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?baby=b1&from=widget", "the body tap is as before")
    }

    func testAnyTwoOfTheSixCanBePicked() {
        XCTAssertEqual(SmallButtons.choices, ["feed", "sleep", "diaper", "pump", "activity", "health"])
        XCTAssertEqual(keys(buttons(["diaper", "pump"])), ["diaper", "pump"])
        XCTAssertEqual(keys(buttons(["activity", "health"])), ["activity", "health"])
        XCTAssertEqual(buttons(["diaper", "pump"]).buttons.map(\.label), ["Nappy", "Pump"])
        // The same pick twice, or a key no button has: the defaults stand in, never two of one.
        XCTAssertEqual(keys(buttons(["sleep", "sleep"])), ["sleep", "feed"])
        XCTAssertEqual(keys(buttons(["feed", "feed"])), ["feed", "sleep"])
        XCTAssertEqual(keys(buttons(["voice", "measure"])), ["sleep", "feed"])
        XCTAssertEqual(keys(buttons([])), ["sleep", "feed"])
    }

    func testWhileAnIllnessIsOpenTheSecondButtonIsHealthUnlessAlreadyPicked() {
        XCTAssertEqual(keys(buttons(healthOpen: true)), ["sleep", "health"])
        XCTAssertEqual(keys(buttons(["diaper", "pump"], healthOpen: true)), ["diaper", "health"])
        XCTAssertEqual(keys(buttons(["health", "feed"], healthOpen: true)), ["health", "feed"])
        XCTAssertEqual(keys(buttons(["feed", "health"], healthOpen: true)), ["feed", "health"])
        // It goes back to the pick when the illness closes.
        XCTAssertEqual(keys(buttons(["diaper", "pump"], healthOpen: false)), ["diaper", "pump"])
        XCTAssertEqual(keys(buttons(healthOpen: nil)), ["sleep", "feed"], "an older snapshot with no flag")
    }

    func testAButtonTheSnapshotDoesNotNameIsNotDrawn() {
        XCTAssertEqual(keys(buttons(named: ["feed"])), ["feed"])
        XCTAssertEqual(keys(buttons(["diaper", "sleep"], named: ["feed"])), [], "never swapped for one she did not pick")
        // Three listed for the long-press menu says nothing about pump or activity.
        XCTAssertEqual(keys(buttons(["pump", "activity"], named: ["feed", "sleep", "diaper"])), [])
        XCTAssertEqual(keys(buttons(["pump", "activity"], named: ["pump"])), ["pump"])
        XCTAssertEqual(keys(buttons(healthOpen: true, named: ["feed", "sleep", "diaper"])), ["sleep"], "Health only when named")
        XCTAssertEqual(keys(buttons(named: [] as [String])), [], "an empty list is none, whatever shortcuts says")
    }

    func testASnapshotFromAnOlderAppOffersOnlyWhatItListed() {
        XCTAssertEqual(keys(buttons(named: nil)), ["sleep", "feed"])
        XCTAssertEqual(keys(buttons(shortcuts: ["feed"], named: nil)), ["feed"])
        XCTAssertEqual(keys(buttons(["pump", "activity"], named: nil)), [])
        for none in [[] as [String], nil, ["note"]] as [[String]?] {
            XCTAssertEqual(keys(buttons(shortcuts: none, named: nil)), [], "\(String(describing: none))")
        }
    }

    func testThereAreNoButtonsWhereThereIsNoBabyToLogFor() {
        for m in [buttons(state: "signedOut"), buttons(state: "quiet"), buttons(state: "something-new"),
                  model(app(babies: [])), model(app(at: now.timeIntervalSince1970 * 1000 - Double(WRules.staleMs) - 60_000)),
                  model(nil), SmallWidget.placeholderModel()] {
            if m.isSample { continue }   // the placeholder is the sample, redacted
            XCTAssertEqual(m.buttons, [], "\(m.mode)")
        }
    }

    func testTheGallerySampleShowsThePickedButtons() {
        let m = SmallWidget.snapshotModel(isPreview: true, stored: nil, picked: ["diaper", "pump"], now: now)
        XCTAssertEqual(keys(m), ["diaper", "pump"])
        XCTAssertNil(m.baby, "the made-up baby is nobody's link")
    }

    func testTheEditWidgetDefaultsAndChoicesAreTheSameRules() {
        XCTAssertEqual(SmallConfigIntent().picked, ["sleep", "feed"])
        XCTAssertEqual(SmallButtonChoice.allCases.map(\.rawValue), SmallButtons.choices)
    }

    func testStaleIsTheCatchUpMessageNotOldTimes() {
        let at = now.timeIntervalSince1970 * 1000 - Double(WRules.staleMs) - 60_000   // 6 h 1 min ago: 20:09 UTC
        let m = model(app(at: at))
        XCTAssertEqual(m.mode, .message)
        XCTAssertEqual(m.message, "Open Cubby to catch up.")
        XCTAssertEqual(m.message, WCopy.fallbackStale)
        XCTAssertNil(m.clock)   // statuses are hidden (spec 6.9), never old times with a small apology
        XCTAssertEqual(m.name, "")
        XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?from=widget")
        XCTAssertEqual(m.a11y, WCopy.fallbackStale)
        // Exactly at staleMs it is not stale yet.
        XCTAssertEqual(model(app(at: now.timeIntervalSince1970 * 1000 - Double(WRules.staleMs))).mode, .feed)
    }

    func testActiveBabyIsShownAndAMissingOneFallsBackToTheFirst() {
        let two = [baby("b1", "Robin", feed: feedMs), baby("b2", "Wren", feed: feedMs - 3_600_000)]
        let w = model(app(active: "b2", babies: two))
        XCTAssertEqual(w.name, "Wren")
        XCTAssertEqual(w.clock, "1:10")
        XCTAssertEqual(w.url.absoluteString, "https://little-cubby.com/app/?baby=b2&from=widget")
        for active in [nil, "gone"] as [String?] {
            let m = model(app(active: active, babies: two))
            XCTAssertEqual(m.name, "Robin", String(describing: active))
            XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?baby=b1&from=widget")
        }
        // No activeBabyId key at all.
        var o = try! JSONSerialization.jsonObject(with: app(babies: two).data(using: .utf8)!) as! [String: Any]
        o.removeValue(forKey: "activeBabyId")
        XCTAssertEqual(model(json(o)).name, "Robin")
    }

    func testLongAndNonLatinNamesAreKeptWholeForTheViewToTruncate() {
        for name in ["Alexandria Catherine", "نور الهدى", "Mia 🌸"] {
            let m = model(app(babies: [baby("b1", name, feed: feedMs)]))
            XCTAssertEqual(m.mode, .feed, name)
            XCTAssertEqual(m.name, name)
            XCTAssertEqual(m.labelTail, WCopy.sepDot + WCopy.smallLastFeed, name)
            XCTAssertEqual(m.clock, "2:10", name)
        }
        XCTAssertEqual("Alexandria Catherine".count, 20)
    }

    // ---- the words that say what to do, and the cub alone -------------------------------------------------------

    func testSignedOutAndNoBabyAreSentencesWithTheCub() {
        let out = model(app(state: "signedOut", active: nil, babies: []))
        XCTAssertEqual(out.mode, .message)
        XCTAssertEqual(out.message, "Open Cubby to sign in.")
        XCTAssertEqual(out.message, WCopy.fallbackSignedOut)
        let none = model(app(babies: []))
        XCTAssertEqual(none.mode, .message)
        XCTAssertEqual(none.message, "Open Cubby to pick a baby.")
        XCTAssertEqual(none.message, WCopy.fallbackPickBaby)
        for m in [out, none] {
            XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?from=widget")
            XCTAssertNil(m.clock)
            XCTAssertEqual(m.name, "")
            XCTAssertEqual(m.a11y, m.message)
        }
    }

    func testEverythingElseIsTheCubAlone() {
        var o = try! JSONSerialization.jsonObject(with: app().data(using: .utf8)!) as! [String: Any]
        o.removeValue(forKey: "babies")
        let cases: [(String, String?)] = [
            ("no snapshot", nil),
            ("empty", ""),
            ("malformed", "{\"v\":1,\"state\":\"ok\""),
            ("not an object", "[1]"),
            ("unknown v", app(v: 2)),
            ("v as a string", app(v: "1")),
            ("quiet", app(state: "quiet", babies: [])),
            ("quiet with a baby left over", app(state: "quiet")),
            ("ok with no babies key", json(o)),
            ("a feed that is a string", app(babies: [["id": "b1", "name": "Robin", "last": ["feed": "2:10"]]])),
        ]
        for (name, s) in cases {
            let m = model(s)
            XCTAssertEqual(m.mode, .mark, name)
            XCTAssertNil(m.message, name)
            XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?from=widget", name)
            XCTAssertNil(m.clock, name)
            XCTAssertEqual(m.name, "", name)
            XCTAssertEqual(m.a11y, WCopy.wordCubby, name)
        }
    }

    // ---- the gallery and the placeholder: a made-up sample, never the cub alone, never a real name ----------------

    func testThePreviewAndThePlaceholderAreTheSampleWhateverIsStored() {
        // A real baby, a real feed, fresh: the gallery still shows the sample.
        let stored = SmallSnapshot.decode(app(babies: [baby("b1", "Robin", feed: feedMs)]))
        XCTAssertNotNil(stored)
        let preview = SmallWidget.snapshotModel(isPreview: true, stored: stored, now: now, calendar: utc)
        let placeholder = SmallWidget.placeholderModel()
        for (what, m) in [("preview with a stored snapshot", preview),
                          ("preview with nothing stored", SmallWidget.snapshotModel(isPreview: true, stored: nil, now: now, calendar: utc)),
                          ("preview with a signed-out snapshot", SmallWidget.snapshotModel(isPreview: true, stored: SmallSnapshot.decode(app(state: "signedOut", babies: [])), now: now, calendar: utc)),
                          ("placeholder", placeholder)] {
            XCTAssertEqual(m.mode, .feed, what)          // never the cub alone, never a lone word
            XCTAssertTrue(m.isSample, what)
            XCTAssertEqual(m, SmallWidget.sample(), what)
            XCTAssertEqual(m.name, WCopy.smallSampleName, what)
            XCTAssertNotEqual(m.name, "Robin", what)      // never the stored baby's name
            XCTAssertEqual(m.clock, WCopy.smallSampleClock, what)
            XCTAssertEqual(m.meridiem, WCopy.timePm, what)
            XCTAssertEqual(m.ago, "1 " + WCopy.agoHr + ", 20 " + WCopy.agoMin + " " + WCopy.statusAgo, what)
            XCTAssertEqual(m.labelTail, WCopy.sepDot + WCopy.smallLastFeed, what)
            XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?from=widget", what)   // no baby id in the link
            XCTAssertFalse(m.a11y.contains("Robin"), what)
        }
        XCTAssertEqual(WCopy.smallSampleName, "Your baby")
        // A real snapshot request is not the sample.
        let real = SmallWidget.snapshotModel(isPreview: false, stored: stored, now: now, calendar: utc)
        XCTAssertFalse(real.isSample)
        XCTAssertEqual(real.name, "Robin")
        XCTAssertEqual(SmallWidget.snapshotModel(isPreview: false, stored: nil, now: now, calendar: utc).mode, .mark)
    }

    func testTheGalleryWordsAreTheSpecs() {
        XCTAssertEqual(WCopy.gallerySmallTitle, "Last feed")
        XCTAssertEqual(WCopy.gallerySmallDesc, "When your baby last fed, and a tap to log the next one.")
    }

    func testABadBabyIdStillDrawsButLinksHome() {
        let m = model(app(active: "b 1", babies: [baby("b 1", "Robin", feed: feedMs)]))
        XCTAssertEqual(m.mode, .feed)
        XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?from=widget")
    }

    // ---- the ago line -------------------------------------------------------------------------------------------

    func testAgoIsHoursAndMinutesNeverSeconds() {
        let base = feedMs
        func ago(_ secs: Double) -> String { WidgetClock.ago(fromMs: base, nowMs: base + secs * 1000) }
        XCTAssertEqual(ago(0), WCopy.agoNow)
        XCTAssertEqual(ago(59), WCopy.agoNow)
        XCTAssertEqual(ago(-120), WCopy.agoNow)   // a clock a little ahead
        XCTAssertEqual(ago(60), "1 " + WCopy.agoMin + " " + WCopy.statusAgo)
        XCTAssertEqual(ago(3600), "1 " + WCopy.agoHr + " " + WCopy.statusAgo)
        XCTAssertEqual(ago(3600 + 5 * 60 + 59), "1 " + WCopy.agoHr + ", 5 " + WCopy.agoMin + " " + WCopy.statusAgo)
        for secs in stride(from: 0.0, through: 30 * 3600, by: 37) {
            let a = ago(secs)
            XCTAssertFalse(a.contains("sec") || a.contains(":"), a)
            XCTAssertNil(a.range(of: #"\d+\s*s\b"#, options: .regularExpression), a)
            XCTAssertTrue(a == WCopy.agoNow || a.hasSuffix(" " + WCopy.statusAgo), a)
        }
    }

    func testAnOldFeedShowsItsDayInsteadOfAgo() {
        let day = 86_400_000.0
        // 2026-11-16 02:10 UTC is a Monday; a feed 2 days before (Sat 14) at 09:00.
        let sat = Double(1_794_646_800_000)
        XCTAssertEqual(SmallWidget.model(json: app(babies: [baby("b1", "Robin", feed: sat)]), now: now, calendar: utc).ago, WCopy.weekdaySat)
        let yesterday = feedMs - day
        XCTAssertEqual(SmallWidget.model(json: app(babies: [baby("b1", "Robin", feed: yesterday)]), now: now, calendar: utc).ago, WCopy.dayYesterday)
        // Yesterday but under dayRuleMs old: still an ago line.
        let lateLast = Double(1_794_870_000_000)   // 2026-11-15 23:00 UTC
        XCTAssertEqual(SmallWidget.model(json: app(babies: [baby("b1", "Robin", feed: lateLast)]), now: now, calendar: utc).ago,
                       "4 " + WCopy.agoHr + ", 15 " + WCopy.agoMin + " " + WCopy.statusAgo)
    }

    // ---- the clock ----------------------------------------------------------------------------------------------

    func testTwelveHourLatinClockInEveryLocale() {
        for loc in ["ar_AE", "de_DE", "en_GB", "hi_IN@numbers=deva", "ar_SA"] {
            var cal = WidgetClock.calendar(TimeZone(identifier: "UTC")!)
            cal.locale = Locale(identifier: loc)   // a phone set to that region: the clock must not follow it
            let p = WidgetClock.parts(feedMs, cal)
            XCTAssertEqual(p.clock, "2:10", loc)
            XCTAssertEqual(p.meridiem, WCopy.timeAm, loc)
            let pm = WidgetClock.parts(feedMs + 12 * 3_600_000 + 45 * 60_000, cal)
            XCTAssertEqual(pm.clock + " " + pm.meridiem, "2:55 " + WCopy.timePm, loc)
            XCTAssertTrue((p.clock + pm.clock).unicodeScalars.allSatisfy { ("0"..."9").contains($0) || $0 == ":" }, loc)
        }
        XCTAssertEqual(WidgetClock.parts(1_794_873_600_000, utc).clock, "12:00")   // midnight is 12, not 0
        XCTAssertEqual(WidgetClock.parts(1_794_873_600_000, utc).meridiem, WCopy.timeAm)
        XCTAssertEqual(WidgetClock.parts(1_794_873_600_000 + 12 * 3_600_000, utc).meridiem, WCopy.timePm)
    }

    func testTheClockFollowsThePhonesZone() {
        let dubai = WidgetClock.calendar(TimeZone(identifier: "Asia/Dubai")!)
        XCTAssertEqual(WidgetClock.parts(feedMs, dubai).clock, "6:10")
        let ny = WidgetClock.calendar(TimeZone(identifier: "America/New_York")!)
        let p = WidgetClock.parts(feedMs, ny)
        XCTAssertEqual(p.clock + " " + p.meridiem, "9:10 " + WCopy.timePm)
        XCTAssertEqual(WidgetClock.calendar().timeZone, TimeZone.current)
    }

    // ---- the timeline -------------------------------------------------------------------------------------------

    func testTimelineIsEveryFiveMinutesForSixHours() {
        let d = SmallWidget.entryDates(from: now)
        XCTAssertEqual(d.count, 73)
        XCTAssertEqual(d.first, now)
        XCTAssertEqual(d.last, now.addingTimeInterval(6 * 3600))
        for (a, b) in zip(d, d.dropFirst()) { XCTAssertEqual(b.timeIntervalSince(a), 300) }
        // Each entry is drawn for its own moment: the ago line moves on, and staleness arrives with no app open.
        let s = app()
        XCTAssertEqual(SmallWidget.model(json: s, now: d[1], calendar: utc).ago, "1 " + WCopy.agoHr + ", 10 " + WCopy.agoMin + " " + WCopy.statusAgo)
        XCTAssertEqual(SmallWidget.model(json: s, now: d[72], calendar: utc).mode, .feed)
        XCTAssertEqual(SmallWidget.model(json: s, now: d[72].addingTimeInterval(1), calendar: utc).message, WCopy.fallbackStale)
    }

    // ---- the link -----------------------------------------------------------------------------------------------

    func testTheWidgetURLBuilderRefusesABadId() {
        XCTAssertEqual(WidgetLink.url(baby: "b1")?.absoluteString, "https://little-cubby.com/app/?baby=b1&from=widget")
        XCTAssertEqual(WidgetLink.url(baby: "A-z_09")?.absoluteString, "https://little-cubby.com/app/?baby=A-z_09&from=widget")
        let a64 = String(repeating: "a", count: 64)
        XCTAssertEqual(WidgetLink.url(baby: a64)?.absoluteString, "https://little-cubby.com/app/?baby=" + a64 + "&from=widget")
        XCTAssertEqual(WidgetLink.url(baby: nil)?.absoluteString, "https://little-cubby.com/app/?from=widget")
        for bad in ["", "b 1", "b1&go=feed", "b1#x", "b1?x", "../b1", "b1/", "é", "b1%26", String(repeating: "a", count: 65), "b1\n", "نور"] {
            XCTAssertNil(WidgetLink.url(baby: bad), bad)
            XCTAssertFalse(WidgetLink.isBabyId(bad), bad)
        }
    }
}

// ---- the approved 16 November look: what the words and glyphs say ---------------------------------------------------
extension SmallWidgetTests {
    private func snap(nap: Double?, by: String?) -> String {
        var b = baby("b1", "Robin", feed: feedMs)
        b["by"] = ["feed": by.map { $0 as Any } ?? NSNull(), "sleep": NSNull(), "nappy": NSNull()]
        b["nap"] = nap.map { ["start": $0, "ack": NSNull()] as [String: Any] as Any } ?? NSNull()
        var o = try! JSONSerialization.jsonObject(with: Data(app(babies: [b]).utf8)) as! [String: Any]
        o["buttons"] = ["feed", "sleep", "diaper"]
        return json(o)
    }

    func testTheSmallWidgetNamesWhoLoggedTheFeed() {
        XCTAssertEqual(model(snap(nap: nil, by: "Dad")).by, "Dad")
        XCTAssertNil(model(snap(nap: nil, by: nil)).by, "your own feed carries no name")
    }

    func testANapShowsOnTheSmallWidget() {
        let m = model(snap(nap: feedMs + 30 * 60_000, by: nil))
        XCTAssertEqual(m.asleep, "Asleep since 2:40 AM")
        XCTAssertTrue(m.a11y.contains("Asleep since 2:40 AM"), m.a11y)
        let sleep = m.buttons.first { $0.key == "sleep" }
        XCTAssertEqual(sleep?.label, "Sleep", "F9: the small button keeps its short word")
        XCTAssertEqual(sleep?.glyph, .stop)
        XCTAssertEqual(sleep?.a11y, "Stop sleep for Robin, opens Cubby")
        XCTAssertNil(model(snap(nap: nil, by: nil)).asleep)
    }

    func testEveryButtonCarriesItsGlyph() {
        XCTAssertEqual(["feed", "sleep", "diaper", "pump", "activity", "health"].map { ButtonGlyph.of($0) },
                       [.bottle, .moon, .nappy, .pump, .star, .health])
    }
}

// ---- twins on the small widget (spec F12) ---------------------------------------------------------------------------
extension SmallWidgetTests {
    private func twins(feeds: (Double?, Double?), naps: (Double?, Double?) = (nil, nil)) -> SmallWidgetModel {
        var a = baby("b1", "Robin", feed: feeds.0), b = baby("b2", "Wren", feed: feeds.1)
        a["nap"] = naps.0.map { ["start": $0, "ack": NSNull()] as [String: Any] as Any } ?? NSNull()
        b["nap"] = naps.1.map { ["start": $0, "ack": NSNull()] as [String: Any] as Any } ?? NSNull()
        var o = try! JSONSerialization.jsonObject(with: Data(app(babies: [a, b]).utf8)) as! [String: Any]
        o["twins"] = true
        o["buttons"] = ["feed", "sleep", "diaper"]
        return model(json(o))
    }

    func testTwinsNameBothAndSayWhoseFeedIsNewest() {
        let m = twins(feeds: (feedMs, feedMs + 10 * 60_000))
        XCTAssertEqual(m.name, "Robin and Wren")
        XCTAssertEqual(m.labelTail, "")
        XCTAssertEqual(m.clock, "2:20")
        XCTAssertEqual(m.by, "Wren")
        XCTAssertTrue(m.whose, "the twin's name is never dropped for width")
        XCTAssertEqual(m.a11y, "Robin and Wren's last feed, 2:20 AM")
        XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?baby=both&from=widget")
        XCTAssertEqual(m.baby, "both")
        XCTAssertEqual(m.buttons.map(\.a11y), ["Sleep for Robin and Wren, opens Cubby", "Feed for Robin and Wren, opens Cubby"])
    }

    func testTwinsSayWhichOneIsAsleep() {
        XCTAssertEqual(twins(feeds: (feedMs, nil), naps: (nil, feedMs + 30 * 60_000)).asleep,
                       "Wren" + WCopy.sepDot + "Asleep since 2:40 AM")
        XCTAssertEqual(twins(feeds: (feedMs, nil), naps: (nil, feedMs + 30 * 60_000)).asleepShort, "Wren" + WCopy.sepDot + WCopy.statusAsleepNow)
        XCTAssertEqual(twins(feeds: (feedMs, nil), naps: (feedMs, feedMs)).asleep, WCopy.statusAsleepNow)
        XCTAssertNil(twins(feeds: (nil, nil)).asleep)
        XCTAssertEqual(twins(feeds: (nil, nil)).notYet, WCopy.statusNoFeed)
    }
}

// ---- Edit Widget: which baby (spec 6.2, 6.4) ------------------------------------------------------------------------
extension SmallWidgetTests {
    private func pick(_ choice: String?, twins: Bool = false, babies: [[String: Any]]? = nil) -> SmallWidgetModel {
        var o = try! JSONSerialization.jsonObject(with: Data(app(babies: babies ?? [baby("b1", "Robin", feed: feedMs), baby("b2", "Wren", feed: feedMs + 600_000)]).utf8)) as! [String: Any]
        o["twins"] = twins
        o["buttons"] = ["feed", "sleep", "diaper"]
        return SmallWidget.model(SmallSnapshot.decode(json(o)), now: now, calendar: utc, choice: choice)
    }

    func testAChosenBabyIsThatBabyEvenForTwins() {
        let m = pick("b2", twins: true)
        XCTAssertEqual(m.name, "Wren")
        XCTAssertEqual(m.clock, "2:20")
        XCTAssertFalse(m.whose)
        XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?baby=b2&from=widget")
        XCTAssertEqual(m.baby, "b2")
    }

    func testSiblingsSetToBothShowTwinsWordsButOpenTheActiveBaby() {
        let m = pick("both")
        XCTAssertEqual(m.name, "Robin and Wren")
        XCTAssertTrue(m.whose)
        XCTAssertEqual(m.url.absoluteString, "https://little-cubby.com/app/?baby=b1&from=widget")
        XCTAssertEqual(m.baby, "b1")
        XCTAssertEqual(m.buttons.map(\.a11y), ["Sleep for Robin, opens Cubby", "Feed for Robin, opens Cubby"])
    }

    func testNothingChosenKeepsTheDefaults() {
        XCTAssertEqual(pick(nil, twins: true).name, "Robin and Wren")
        XCTAssertEqual(pick(nil).name, "Robin")
    }

    func testThreeBabiesHaveNoBoth() {
        let three = [baby("b1", "Robin", feed: feedMs), baby("b2", "Wren", feed: feedMs), baby("b3", "Finch", feed: feedMs)]
        XCTAssertEqual(pick("both", babies: three).name, "Robin")
        XCTAssertEqual(pick("b3", babies: three).name, "Finch")
    }

    func testABabyGoneFromTheSnapshotAsksToPickOne() {
        let m = pick("b9")
        XCTAssertEqual(m.mode, .message)
        XCTAssertEqual(m.message, WCopy.fallbackPickBaby)
    }

    func testTheEditSheetOffersEachBabyThenBothForTwo() {
        func list(_ n: Int, twins: Bool) -> [String] {
            let bs = (1...n).map { ["id": "b\($0)", "name": "Baby\($0)"] as [String: Any] }
            var o = try! JSONSerialization.jsonObject(with: Data(app(babies: (1...n).map { baby("b\($0)", "Baby\($0)", feed: feedMs) }).utf8)) as! [String: Any]
            o["twins"] = twins
            _ = bs
            return WidgetChoices.list(SmallSnapshot.decode(json(o))).map { $0.id + "=" + $0.name }
        }
        XCTAssertEqual(list(2, twins: true), ["b1=Baby1", "b2=Baby2", "both=" + WCopy.configBoth])
        XCTAssertEqual(list(2, twins: false), ["b1=Baby1", "b2=Baby2", "both=" + WCopy.configBoth])
        XCTAssertEqual(list(3, twins: false), ["b1=Baby1", "b2=Baby2", "b3=Baby3"])
        XCTAssertEqual(list(1, twins: false), ["b1=Baby1"])
        XCTAssertEqual(WidgetChoices.list(nil).count, 0)
    }
}

// ---- month days (spec F10): "3 months today", on the day only ---------------------------------------------------------
extension SmallWidgetTests {
    private var dayStart: Double { 1_794_873_600_000 }

    private func moments(_ list: [[String: Any]]?) -> [String: Any] {
        var b = baby("b1", "Robin", feed: feedMs)
        if let l = list { b["moments"] = l }
        return b
    }
    private func day(_ unit: String, _ n: Int, at: Double? = nil) -> [String: Any] { ["at": at ?? dayStart, "unit": unit, "n": n] }

    private func withMoments(_ list: [[String: Any]]?, now at: Double? = nil) -> SmallWidgetModel {
        let when = at.map { Date(timeIntervalSince1970: $0 / 1000) } ?? now
        return SmallWidget.model(json: app(at: when.timeIntervalSince1970 * 1000, babies: [moments(list)]), now: when, calendar: utc)
    }

    func testAMonthDayRenamesTheLabelAndOpensTheMonthCard() {
        let m = withMoments([day("month", 3)]).moment
        XCTAssertEqual(m?.name, "Robin")
        XCTAssertEqual(m?.tail, WCopy.sepDot + "3 months today")
        XCTAssertEqual(m?.line, "3 months today")
        XCTAssertEqual(m?.a11y, "Robin is 3 months old today")
        XCTAssertEqual(m?.url.absoluteString, "https://little-cubby.com/app/?go=monthcard&baby=b1&m=3&from=widget")
        XCTAssertEqual(withMoments([day("month", 3)]).labelTail, WCopy.sepDot + WCopy.smallLastFeed, "the plain label stays for the screens that never celebrate")
    }

    func testOnlyTheExactDayCounts() {
        XCTAssertNotNil(withMoments([day("month", 3)], now: dayStart).moment, "midnight")
        XCTAssertNotNil(withMoments([day("month", 3)], now: dayStart + 86_400_000 - 1).moment, "the last millisecond")
        XCTAssertNil(withMoments([day("month", 3)], now: dayStart - 1).moment, "the day before")
        XCTAssertNil(withMoments([day("month", 3)], now: dayStart + 86_400_000).moment, "the day after")
        XCTAssertNil(withMoments([]).moment)
        XCTAssertNil(withMoments(nil).moment, "an older app")
        XCTAssertEqual(withMoments([day("month", 4, at: dayStart + 86_400_000 * 30), day("month", 3)]).moment?.line, "3 months today")
    }

    func testYearsAndTheFirstMonthSayThemselves() {
        XCTAssertEqual(withMoments([day("month", 1)]).moment?.line, "1 month today")
        XCTAssertEqual(withMoments([day("year", 1)]).moment?.line, "1 year today")
        XCTAssertEqual(withMoments([day("year", 1)]).moment?.url.absoluteString, "https://little-cubby.com/app/?go=monthcard&baby=b1&m=12&from=widget")
        XCTAssertEqual(withMoments([day("year", 2)]).moment?.line, "2 years today")
        XCTAssertEqual(withMoments([day("year", 2)]).moment?.url.absoluteString, "https://little-cubby.com/app/?go=monthcard&baby=b1&m=24&from=widget")
        XCTAssertEqual(withMoments([day("month", 1)]).moment?.a11y, "Robin is 1 month old today")
        XCTAssertEqual(withMoments([day("year", 2)]).moment?.a11y, "Robin is 2 years old today")
    }

    func testANameThatLooksLikeAPlaceholderIsNotFilled() {
        var b = moments([day("month", 3)]); b["name"] = "{age}"
        let m = SmallWidget.model(json: app(babies: [b]), now: now, calendar: utc)
        XCTAssertEqual(m.moment?.name, "{age}")
        XCTAssertEqual(m.moment?.tail, WCopy.sepDot + "3 months today")
    }

    private func twinsDay(_ a: [[String: Any]], _ b: [[String: Any]]) -> SmallWidgetModel {
        var x = baby("b1", "Robin", feed: feedMs), y = baby("b2", "Wren", feed: feedMs)
        x["moments"] = a; y["moments"] = b
        var o = try! JSONSerialization.jsonObject(with: Data(app(babies: [x, y]).utf8)) as! [String: Any]
        o["twins"] = true
        return model(json(o))
    }

    func testTwinsShareOneLineWhenBothHaveTheDay() {
        let m = twinsDay([day("month", 3)], [day("month", 3)]).moment
        XCTAssertEqual(m?.name, "Robin and Wren")
        XCTAssertEqual(m?.text, "3 months today")
        XCTAssertEqual(m?.shared, true)
        XCTAssertEqual(m?.line, "Robin and Wren" + WCopy.sepDot + "3 months today")
        XCTAssertEqual(m?.a11y, "Robin is 3 months old today and Wren is 3 months old today")
        XCTAssertEqual(m?.url.absoluteString, "https://little-cubby.com/app/?go=monthcard&baby=b1&m=3&from=widget")
    }

    func testOneTwinsDayIsThatTwinsAndDifferentDaysAreNone() {
        let one = twinsDay([], [day("month", 3)]).moment
        XCTAssertEqual(one?.name, "Wren")
        XCTAssertEqual(one?.shared, false, "one twin's day says which twin")
        XCTAssertEqual(one?.line, "Wren" + WCopy.sepDot + "3 months today")
        XCTAssertEqual(one?.url.absoluteString, "https://little-cubby.com/app/?go=monthcard&baby=b2&m=3&from=widget")
        XCTAssertNil(twinsDay([day("month", 3)], [day("month", 2)]).moment)
        XCTAssertNil(twinsDay([], []).moment)
    }
}

// ---- a long sleep on the small widget (spec 6.7) ----------------------------------------------------------------------
extension SmallWidgetTests {
    private func napping(_ hours: Double) -> SmallWidgetModel {
        var b = baby("b1", "Robin", feed: feedMs)
        let at = now.timeIntervalSince1970 * 1000
        b["nap"] = ["start": at - hours * 3_600_000, "ack": NSNull()]
        var o = try! JSONSerialization.jsonObject(with: Data(app(babies: [b]).utf8)) as! [String: Any]
        o["buttons"] = ["feed", "sleep", "diaper"]
        return model(json(o))
    }

    func testALongSleepKeepsTheStopButtonAndOpensTheCorrectionSheet() {
        let long = napping(13).buttons.first { $0.key == "sleep" }
        XCTAssertEqual(long?.action, "sleepfix")
        XCTAssertEqual(long?.label, "Sleep", "small keeps the word and the stop square")
        XCTAssertEqual(long?.glyph, .stop)
        XCTAssertNil(napping(2).buttons.first { $0.key == "sleep" }?.action)
    }
}
