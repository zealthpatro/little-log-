// The medium, large and Lock Screen widgets (cubby.medium, cubby.lock) as words: what one stored snapshot says at one
// moment. Pure Foundation, like SmallWidget.swift, whose faces, clock, buttons and links these reuse; the extension's
// views only draw what this returns, and every word comes from WCopy (Generated.swift). They show the ACTIVE baby, or both
// twins at once (spec 6.4); there is no baby picker in this build.
import Foundation

// ---- medium and large ---------------------------------------------------------------------------------------------

/// One of the board's three statuses: feed, sleep or nappy.
struct BoardFact: Equatable {
    /// The button key whose colour the large widget's dot wears.
    let key: String
    /// "Last feed", or "Sleep" while a nap runs.
    var label: String
    /// Who logged it, when it was not this phone's own user.
    var by: String? = nil
    /// "2:10 AM" or "Asleep now"; nil when nothing is logged.
    var value: String? = nil
    /// "Asleep", for a column too narrow for "Asleep now".
    var short: String? = nil
    /// "No feed yet", "No sleep yet", "No nappy yet".
    var empty: String? = nil
    /// The ago line, the day of an old entry, or "since 2:40 AM".
    var sub: String? = nil
    /// An ago line is the first thing dropped where the rows do not fit; a day or a "since" never is.
    var subIsAgo = false
    var a11y: String
}

/// One twin's row on a two-baby board: its name, then "Last feed 2:10 AM" or "Asleep since 2:40 AM".
struct TwinRow: Equatable {
    var name: String
    var text: String
    var sub: String? = nil
    var subIsAgo = false
    var a11y: String
}

struct BoardModel: Equatable {
    /// Signed out, stale, no baby, quiet or loss, nothing stored: the small widget's own face. nil: the board is drawn.
    var plain: SmallWidgetModel? = nil
    /// The body link: always one WidgetLink built.
    var url: URL = WidgetLink.home
    var name = ""
    /// "2 months old", or nil when the birth date is unknown.
    var age: String? = nil
    /// A month day in the place of the age line (spec F10).
    var moment: WidgetMoment? = nil
    /// "Still asleep?" in the age line's place while a sleep has run too long.
    var ask: String? = nil
    /// "Updated 3:14 AM".
    var updated = ""
    /// Feed, sleep, nappy, in that order.
    var facts: [BoardFact] = []
    /// A row each for twins; then `facts`, `name` and `age` are empty.
    var rows: [TwinRow] = []
    /// Feed, Sleep, Nappy and the fourth; fewer when the household does not have one. Never on a `plain` face.
    var buttons: [SmallButton] = []
    var baby: String? = nil
    var isSample = false
}

enum BoardWidget {
    static let fixed = ["feed", "sleep", "diaper"]

    /// What the parent may pick as the fourth button: the generated table's medium4 actions.
    static var fourthChoices: [String] { WActions.all.filter { $0.places.contains("medium4") }.map(\.key) }

    /// Feed, Sleep, Nappy and the parent's pick, which is Health while an illness is open (spec 6.3). An unknown pick is
    /// the default. What the household does not have is left out, never swapped.
    static func keys(picked: String, allowed: Set<String>, healthOpen: Bool) -> [String] {
        let pick = fourthChoices.contains(picked) ? picked : WDefaults.medium4
        return (fixed + [healthOpen ? "health" : pick]).filter(allowed.contains)
    }

    static func model(json: String?, picked: String = WDefaults.medium4, now: Date, calendar: Calendar = WidgetClock.calendar(),
                      choice: String? = nil) -> BoardModel {
        model(SmallSnapshot.decode(json), picked: picked, now: now, calendar: calendar, choice: choice)
    }

    static func model(_ snap: SmallSnapshot?, picked: String = WDefaults.medium4, now: Date,
                      calendar: Calendar = WidgetClock.calendar(), choice: String? = nil) -> BoardModel {
        let face = SmallWidget.face(snap, now: now)
        if let plain = SmallWidget.plain(face) { return BoardModel(plain: plain, url: plain.url) }
        guard case let .baby(s, active) = face else { return BoardModel(plain: SmallWidget.mark()) }
        let nowMs = now.timeIntervalSince1970 * 1000
        switch SmallWidget.subject(s, active: active, choice: choice) {
        case nil: let words = SmallWidget.message(WCopy.fallbackPickBaby); return BoardModel(plain: words, url: words.url)
        case let .both(pair, opens)?: return twinsBoard(s, pair, opens: opens, picked: picked, nowMs: nowMs, calendar: calendar)
        case let .baby(b)?: return board(s, b, picked: picked, nowMs: nowMs, calendar: calendar)
        }
    }

    /// What the gallery and the placeholder show: made up in full, never a stored snapshot.
    static func sample(picked: String = WDefaults.medium4) -> BoardModel {
        let s = SmallSnapshot.sample
        var m = board(s, s.babies[0], picked: picked, nowMs: s.at, calendar: SmallSnapshot.sampleCalendar)
        m.isSample = true
        return m
    }

    static func snapshotModel(isPreview: Bool, stored: SmallSnapshot?, picked: String = WDefaults.medium4, now: Date,
                              calendar: Calendar = WidgetClock.calendar(), choice: String? = nil) -> BoardModel {
        isPreview ? sample(picked: picked) : model(stored, picked: picked, now: now, calendar: calendar, choice: choice)
    }

    static func ageText(_ age: SmallSnapshot.Baby.Age?) -> String? {
        guard let a = age, let form = WCopy.text("age." + a.unit + (a.n == 1 ? "" : "s")) else { return nil }
        return WCopy.fill(form, ["age": String(a.n)])
    }

    private static func board(_ s: SmallSnapshot, _ baby: SmallSnapshot.Baby, picked: String, nowMs: Double, calendar: Calendar) -> BoardModel {
        var m = BoardModel()
        m.url = WidgetLink.url(baby: baby.id) ?? WidgetLink.home
        m.baby = WidgetLink.isBabyId(baby.id) ? baby.id : nil
        m.name = baby.name
        m.age = ageText(baby.age)
        let at = WidgetClock.parts(s.at, calendar)
        m.updated = WCopy.fill(WCopy.headerUpdated, ["time": at.clock + " " + at.meridiem])
        m.moment = SmallWidget.moment([baby], nowMs: nowMs)

        func fact(_ key: String, _ label: String, _ ms: Double?, by: String?, empty: String, none: String, said: String) -> BoardFact {
            guard let t = WidgetAnchor(ms, nowMs: nowMs, calendar: calendar) else {
                return BoardFact(key: key, label: label, empty: empty, a11y: WCopy.fill(none, ["names": baby.name]))
            }
            return BoardFact(key: key, label: label, by: by, value: t.time, sub: t.day ?? t.ago, subIsAgo: t.day == nil,
                             a11y: WCopy.fill(said, ["name": baby.name, "time": t.said]))
        }
        let feed = fact("feed", WCopy.statusLastFeed, baby.last.feed, by: baby.by?.feed,
                        empty: WCopy.statusNoFeed, none: WCopy.a11yNoFeed, said: WCopy.a11yLastFeed)
        let sleep: BoardFact
        if let nap = baby.nap, nap.start.isFinite {
            // Never a running count (spec C2): the words and the time it began.
            let p = WidgetClock.parts(nap.start, calendar)
            let began = p.clock + " " + p.meridiem
            sleep = BoardFact(key: "sleep", label: WCopy.statusSleep, value: WCopy.statusAsleepNow, short: WCopy.statusAsleep,
                              sub: WCopy.fill(WCopy.statusSince, ["time": began]),
                              a11y: WCopy.fill(WCopy.a11yAsleepSince, ["name": baby.name, "time": began]))
        } else {
            sleep = fact("sleep", WCopy.statusLastSleep, baby.last.sleep, by: baby.by?.sleep,
                         empty: WCopy.statusNoSleep, none: WCopy.a11yNoSleep, said: WCopy.a11yLastSleep)
        }
        let nappy = fact("diaper", WCopy.statusLastNappy, baby.last.nappy, by: baby.by?.nappy,
                         empty: WCopy.statusNoNappy, none: WCopy.a11yNoNappy, said: WCopy.a11yLastNappy)
        m.facts = [feed, sleep, nappy]

        let allowed = SmallButtons.allowed(buttons: s.buttons, shortcuts: s.shortcuts ?? [])
        let napping = baby.nap.map { $0.start.isFinite } ?? false
        m.buttons = SmallButtons.faces(keys(picked: picked, allowed: allowed, healthOpen: baby.healthOpen ?? false), name: baby.name, napping: napping)
        // The medium button is wide enough for the whole action; the small one keeps "Sleep" (F9).
        for i in m.buttons.indices where napping && m.buttons[i].key == "sleep" { m.buttons[i].label = WCopy.buttonStopSleep }
        askIfLong(&m, [baby], nowMs: nowMs)
        return m
    }

    /// "Still asleep?" takes the place of the age, and of a month day (spec 6.7).
    fileprivate static func askIfLong(_ m: inout BoardModel, _ babies: [SmallSnapshot.Baby], nowMs: Double) {
        guard babies.contains(where: { SmallWidget.napIsLong($0, nowMs: nowMs) }) else { return }
        m.ask = WCopy.headerAsk
        m.age = nil
        m.moment = nil
        SmallWidget.askAboutLongSleep(&m.buttons, of: babies, nowMs: nowMs)
    }
}

extension BoardWidget {
    /// Twins (spec 6.4): the header names nobody, a row each says the feed or the nap, and the buttons open for Both.
    fileprivate static func twinsBoard(_ s: SmallSnapshot, _ pair: SmallWidget.Twins, opens: SmallSnapshot.Baby?, picked: String, nowMs: Double, calendar: Calendar) -> BoardModel {
        let both = [pair.0, pair.1]
        var m = BoardModel()
        let target = opens?.id ?? "both"
        m.url = WidgetLink.url(baby: target) ?? WidgetLink.home
        m.baby = WidgetLink.isBabyId(target) ? target : nil
        let at = WidgetClock.parts(s.at, calendar)
        m.updated = WCopy.fill(WCopy.headerUpdated, ["time": at.clock + " " + at.meridiem])
        m.moment = SmallWidget.moment(both, nowMs: nowMs)
        m.rows = both.map { b in
            if let start = SmallWidget.napStart(b) {
                let p = WidgetClock.parts(start, calendar)
                let began = p.clock + " " + p.meridiem
                return TwinRow(name: b.name, text: WCopy.fill(WCopy.lockAsleepSince, ["time": began]),
                               a11y: WCopy.fill(WCopy.a11yAsleepSince, ["name": b.name, "time": began]))
            }
            guard let t = WidgetAnchor(b.last.feed, nowMs: nowMs, calendar: calendar) else {
                return TwinRow(name: b.name, text: WCopy.statusNoFeed, a11y: WCopy.fill(WCopy.a11yNoFeed, ["names": b.name]))
            }
            return TwinRow(name: b.name, text: WCopy.fill(WCopy.lockLastFeed, ["time": t.time]), sub: t.day ?? t.ago, subIsAgo: t.day == nil,
                           a11y: WCopy.fill(WCopy.a11yLastFeed, ["name": b.name, "time": t.said]))
        }
        let allowed = SmallButtons.allowed(buttons: s.buttons, shortcuts: s.shortcuts ?? [])
        let unwell = both.contains { $0.healthOpen ?? false }
        let napping = (opens.map { [$0] } ?? both).contains { SmallWidget.napStart($0) != nil }
        m.buttons = SmallWidget.twinFaces(keys(picked: picked, allowed: allowed, healthOpen: unwell), pair, opens: opens)
        for i in m.buttons.indices where napping && m.buttons[i].key == "sleep" { m.buttons[i].label = WCopy.buttonStopSleep }
        askIfLong(&m, opens.map { [$0] } ?? both, nowMs: nowMs)
        return m
    }
}

// ---- Lock Screen --------------------------------------------------------------------------------------------------

/// One line of the rectangular widget: `name` may truncate, `text` is drawn whole.
struct LockLine: Equatable {
    var name: String? = nil
    var text: String
}

struct LockModel: Equatable {
    /// The round widget's three lines: "Fed" (or the day of an old feed), "2:10", "AM".
    struct Time: Equatable {
        let top: String
        let clock: String
        let meridiem: String
    }

    var url: URL = WidgetLink.home
    /// The rectangular widget, three lines at most.
    var lines: [LockLine] = [LockLine(text: WCopy.wordCubby)]
    /// The one line above the Lock Screen's clock.
    var inline = WCopy.wordCubby
    /// nil: the round widget says "Cubby".
    var circle: Time? = nil
    /// What VoiceOver reads for the round widget.
    var a11y = WCopy.wordCubby
    var isSample = false
}

/// Times only (spec 6.1): no button, no medicine, dose, illness or pregnancy, and nothing about them is read here.
/// "Hide details on the lock screen" leaves the word Cubby alone, whatever else is stored.
enum LockWidget {
    static func model(json: String?, now: Date, calendar: Calendar = WidgetClock.calendar()) -> LockModel {
        model(SmallSnapshot.decode(json), now: now, calendar: calendar)
    }

    static func model(_ snap: SmallSnapshot?, now: Date, calendar: Calendar = WidgetClock.calendar()) -> LockModel {
        if snap?.lockScreen?.hide == true { return LockModel() }
        switch SmallWidget.face(snap, now: now) {
        case .stale: return LockModel(lines: [LockLine(text: WCopy.fallbackStale)])
        case .mark, .signedOut, .noBaby: return LockModel()
        case let .baby(_, baby): return times(baby, nowMs: now.timeIntervalSince1970 * 1000, calendar: calendar)
        }
    }

    static func sample() -> LockModel {
        let s = SmallSnapshot.sample
        var m = times(s.babies[0], nowMs: s.at, calendar: SmallSnapshot.sampleCalendar)
        m.isSample = true
        return m
    }

    static func snapshotModel(isPreview: Bool, stored: SmallSnapshot?, now: Date, calendar: Calendar = WidgetClock.calendar()) -> LockModel {
        isPreview ? sample() : model(stored, now: now, calendar: calendar)
    }

    private static func times(_ baby: SmallSnapshot.Baby, nowMs: Double, calendar: Calendar) -> LockModel {
        var m = LockModel()
        m.url = WidgetLink.url(baby: baby.id) ?? WidgetLink.home
        let feed = WidgetAnchor(baby.last.feed, nowMs: nowMs, calendar: calendar)
        let first = feed.map { WCopy.fill(WCopy.lockLastFeed, ["time": $0.said]) } ?? WCopy.statusNoFeed
        m.inline = first
        m.lines = [LockLine(text: first)]
        if let f = feed, f.day == nil { m.lines.append(LockLine(text: f.ago)) }
        if let nap = baby.nap, nap.start.isFinite {
            let p = WidgetClock.parts(nap.start, calendar)
            m.lines.append(LockLine(text: WCopy.fill(WCopy.lockAsleepSince, ["time": p.clock + " " + p.meridiem])))  // no name: founder, 15 Dec
        } else if let slept = WidgetAnchor(baby.last.sleep, nowMs: nowMs, calendar: calendar) {
            m.lines.append(LockLine(name: baby.name, text: WCopy.sepDot + WCopy.fill(WCopy.lockWoke, ["time": slept.said])))
        }
        m.circle = feed.map { LockModel.Time(top: $0.day ?? WCopy.lockFed, clock: $0.clock, meridiem: $0.meridiem) }
        m.a11y = feed.map { WCopy.fill(WCopy.a11yLastFeed, ["name": baby.name, "time": $0.said]) }
            ?? WCopy.fill(WCopy.a11yNoFeed, ["names": baby.name])
        return m
    }
}
