// The small home-screen widget (cubby.small) as words: what one stored snapshot says at one moment. Pure Foundation,
// so the hostless tests hold every case; the extension's SwiftUI view only draws what this returns. Every word comes
// from WCopy (Generated.swift); nothing here is a user-facing literal. The snapshot, the face it gets, the clock, the
// buttons and the links are every widget's: BoardWidget.swift (medium, large, Lock Screen) reuses them.
import Foundation

/// The parts of the app snapshot (app/widget-snapshot.js buildWidgetSnapshot, roadmap 2.5) the widgets read.
/// Unknown fields are ignored; a missing or mistyped field fails the decode, and the widget draws the cub alone.
struct SmallSnapshot: Decodable, Equatable {
    let v: Int
    let state: String
    let at: Double
    let activeBabyId: String?
    let babies: [Baby]
    /// Exactly two babies born at most a day apart (CubbySince.isTwins). Absent from an older app.
    var twins: Bool? = nil
    /// The buttons the app says this viewer has for a baby (app/widget-snapshot.js widgetShortcuts). Empty or absent:
    /// the widget draws no button at all.
    let shortcuts: [String]?
    /// The buttons this household has (app/widget-snapshot.js widgetButtons). Absent from an older app.
    let buttons: [String]?
    /// "Hide details on the lock screen", this person's own choice.
    let lockScreen: LockScreen?

    struct LockScreen: Decodable, Equatable {
        let hide: Bool?
    }

    struct Baby: Decodable, Equatable {
        let id: String
        let name: String
        let last: Last
        /// An illness is open for this baby (a boolean and nothing else about it reaches the widget).
        let healthOpen: Bool?
        let age: Age?
        /// Who logged each entry, as a circle label; nil for this phone's own user.
        let by: By?
        /// The running sleep timer, if any.
        let nap: Nap?
        /// This baby's month days: the day they began (the app's own day start) and which month or year it is. Absent from
        /// an older app; the app clears it during a loss.
        var moments: [Moment]? = nil

        struct Moment: Decodable, Equatable {
            let at: Double
            let unit: String
            let n: Int
        }

        struct Last: Decodable, Equatable {
            let feed: Double?
            let sleep: Double?
            let nappy: Double?
        }
        struct Age: Decodable, Equatable {
            let unit: String
            let n: Int
        }
        struct By: Decodable, Equatable {
            let feed: String?
            let sleep: String?
            let nappy: String?
        }
        struct Nap: Decodable, Equatable {
            let start: Double
            /// When the parent last told the app "still asleep".
            var ack: Double? = nil
        }
    }

    /// The made-up household of every gallery preview and placeholder, at fixed made-up times on a UTC clock: fed
    /// 2:40 PM, woke 1:50 PM, nappy 2:10 PM, seen at 4:00 PM. Nothing stored reaches it.
    static let sampleCalendar = WidgetClock.calendar(TimeZone(identifier: "UTC") ?? .current)
    static var sample: SmallSnapshot {
        let midnight = 1_794_873_600_000.0, minute = 60_000.0
        let baby = Baby(id: "", name: WCopy.smallSampleName,
                        last: Baby.Last(feed: midnight + 880 * minute, sleep: midnight + 830 * minute, nappy: midnight + 850 * minute),
                        healthOpen: false, age: Baby.Age(unit: "month", n: 2), by: nil, nap: nil)
        return SmallSnapshot(v: 1, state: "ok", at: midnight + 960 * minute, activeBabyId: nil, babies: [baby],
                             shortcuts: [], buttons: SmallButtons.choices, lockScreen: nil)
    }

    /// nil for no JSON, malformed JSON, a wrong type, or a v this binary does not read.
    static func decode(_ json: String?) -> SmallSnapshot? {
        guard let json = json, let data = json.data(using: .utf8),
              let s = try? JSONDecoder().decode(SmallSnapshot.self, from: data),
              WSnapshot.versions.contains(s.v) else { return nil }
        return s
    }
}

/// Which face a widget draws for one stored snapshot at one moment, before any words of its own.
enum WidgetFace {
    /// Quiet or loss, no data, a version this binary does not read, an unreadable container.
    case mark
    case signedOut
    case noBaby
    /// Over WRules.staleMs since the app last saw it: statuses are hidden (spec 6.9).
    case stale
    /// The active baby (or the first), of a snapshot that is ok and fresh.
    case baby(SmallSnapshot, SmallSnapshot.Baby)
}

/// One logged time as the widgets say it: the clock time, and under it the live ago line or, for an old one, its day.
struct WidgetAnchor: Equatable {
    let clock: String
    let meridiem: String
    /// "Yesterday", "Sat", "14 Oct": over WRules.dayRuleMs old and not today.
    let day: String?
    let ago: String

    init?(_ ms: Double?, nowMs: Double, calendar: Calendar) {
        guard let t = ms, t.isFinite else { return nil }
        let p = WidgetClock.parts(t, calendar)
        clock = p.clock
        meridiem = p.meridiem
        day = WidgetClock.dayLabel(t, nowMs: nowMs, calendar)?.text
        ago = WidgetClock.ago(fromMs: t, nowMs: nowMs)
    }

    var time: String { clock + " " + meridiem }
    var said: String { (day.map { $0 + " " } ?? "") + time }
}

/// Which of the parent's two picks are drawn (spec 6.1 and F9; founder, 14 Dec 2026). Phase A: every button only OPENS
/// Cubby on that sheet for that baby.
enum SmallButtons {
    /// What the parent may pick: the generated table's small-widget actions, in its order.
    static var choices: [String] { WActions.all.filter { $0.places.contains("small") }.map(\.key) }

    /// What an app that writes no `buttons` list speaks for: the three in `shortcuts`.
    static let listed = ["feed", "sleep", "diaper"]

    /// What this household is offered: exactly what the snapshot names. `buttons` is the small widget's own list; a
    /// snapshot without it (an older web build) speaks only for feed, sleep and nappy, so pump, activity and health
    /// are not offered on a guess.
    static func allowed(buttons: [String]?, shortcuts: [String]) -> Set<String> {
        if let named = buttons { return Set(choices.filter(named.contains)) }
        return Set(listed.filter(shortcuts.contains))
    }

    /// The two picks as drawn: an unknown or repeated pick falls back to the default; while an illness is open the
    /// second becomes Health unless Health is already one of the two (F9); then what she may not do is left out,
    /// never swapped for something she did not pick.
    static func resolve(picked: [String], allowed: Set<String>, healthOpen: Bool) -> [String] {
        let defaults = WDefaults.small
        let all = choices
        var first = defaults[0], second = defaults[1]
        if picked.count > 0, all.contains(picked[0]) { first = picked[0] }
        if picked.count > 1, all.contains(picked[1]) { second = picked[1] }
        if second == first { second = defaults.first { $0 != first } ?? second }
        if healthOpen, first != "health", second != "health" { second = "health" }
        return [first, second].filter(allowed.contains)
    }

    /// The drawn buttons with their words: the action's own label, and the "opens Cubby" sentence a screen reader says.
    /// While a nap runs the sleep button wears the stop square and says so: tapping it opens Cubby to stop the sleep.
    static func faces(_ keys: [String], name: String, napping: Bool = false) -> [SmallButton] {
        keys.compactMap { key in
            guard let action = WActions.all.first(where: { $0.key == key }),
                  let said = WCopy.text("a11y." + (key == "diaper" ? "nappy" : key) + "For") else { return nil }
            var face = SmallButton(key: key, label: action.label, a11y: WCopy.fill(said, ["names": name]), glyph: ButtonGlyph.of(key))
            if napping && key == "sleep" {
                face.glyph = .stop
                face.a11y = WCopy.fill(WCopy.a11yStopSleepOpensFor, ["names": name])
            }
            return face
        }
    }
}

/// The line icon a button wears above its word, as the approved 16 November board draws them.
enum ButtonGlyph: Equatable {
    case bottle, moon, stop, nappy, pump, star, health

    static func of(_ key: String) -> ButtonGlyph {
        switch key {
        case "feed": return .bottle
        case "sleep": return .moon
        case "diaper": return .nappy
        case "pump": return .pump
        case "health": return .health
        default: return .star
        }
    }
}

struct SmallButton: Equatable {
    let key: String
    var label: String
    var a11y: String
    var glyph: ButtonGlyph = .star
    /// The one baby this button opens for where it is not the widget's: a twins widget's Health (spec 6.4).
    var baby: String? = nil
    /// What the tap asks the app for where it is not the key: a long sleep's "sleepfix".
    var action: String? = nil
}

/// A baby's month day: "3 months today" in the place of the age (medium) or "last feed" (small), and a tap on the widget
/// that opens that month's card.
struct WidgetMoment: Equatable {
    /// The small label's name: "Robin", "Wren", or "Robin and Wren".
    var name: String
    /// sep.dot + "3 months today".
    var tail: String
    /// "3 months today" alone, for where the names do not fit beside it.
    var text: String
    /// Two babies share the day. Only then may the names be left out: one twin's day must say which twin.
    var shared = false
    /// The whole line: "3 months today", or "Robin and Wren · 3 months today" where the name is not already drawn.
    var line: String
    var a11y: String
    var url: URL
}

/// What the small widget draws. Four faces, and none of them is ever just a word:
///   feed     a baby's last feed (also the gallery's sample, `isSample`)
///   message  the cub and one sentence that says what to do (WCopy fallback.*): signed out, stale, no baby
///   mark     the cub alone: quiet or loss, no data, a version this binary does not read, an unreadable container
struct SmallWidgetModel: Equatable {
    enum Mode: Equatable { case feed, message, mark }

    var mode: Mode
    /// The body link: always one WidgetLink built, never a URL read from the snapshot.
    var url: URL
    /// The sentence under the cub, for `message` only.
    var message: String?
    /// True for the gallery's preview and the placeholder: made-up times and a made-up name, never a stored snapshot.
    var isSample: Bool = false
    /// The baby's name: the one part of the label line that may truncate (tail).
    var name: String = ""
    /// sep.dot + small.lastFeed: drawn whole after the name.
    var labelTail: String = ""
    /// "2:10" and "AM", or nil when no feed is logged yet.
    var clock: String?
    var meridiem: String?
    /// status.noFeed ("No feed yet"), when no feed is logged yet.
    var notYet: String?
    /// "1 hr, 5 min ago", "Just now", or a day label ("Yesterday", "Sat", "14 Oct") for an older feed.
    var ago: String?
    /// Who logged that feed, when it was not this phone's own user.
    var by: String? = nil
    /// `by` names which twin that feed was, so it is never dropped for width.
    var whose = false
    /// A month day, on that day only (spec F10). The Home Screen draws it; every other place keeps the plain words.
    var moment: WidgetMoment? = nil
    /// "Asleep since 2:40 AM" while a nap runs.
    var asleep: String? = nil
    /// Where "Wren · Asleep since 2:40 AM" does not fit: "Wren · Asleep now". Twins only.
    var asleepShort: String? = nil
    /// What VoiceOver reads for the words on the widget (each button says its own sentence).
    var a11y: String = WCopy.wordCubby
    /// The baby a button opens Cubby for: the one shown, or nil (the sample, or an id a link cannot carry).
    var baby: String? = nil
    /// Two at most, only on a baby's face: never on a sentence face or the quiet tile.
    var buttons: [SmallButton] = []
}

enum SmallWidget {
    static let entryStepSeconds: TimeInterval = 5 * 60
    static let entrySpanSeconds: TimeInterval = 6 * 60 * 60

    /// The timeline: now, then every 5 minutes for 6 hours (73 entries); the policy is .atEnd.
    static func entryDates(from now: Date) -> [Date] {
        let n = Int(entrySpanSeconds / entryStepSeconds)
        return (0...n).map { now.addingTimeInterval(Double($0) * entryStepSeconds) }
    }

    /// The cub alone: quiet or loss, no data, an unknown version, an unreadable container.
    static func mark() -> SmallWidgetModel {
        SmallWidgetModel(mode: .mark, url: WidgetLink.home)
    }

    static func message(_ text: String) -> SmallWidgetModel {
        var m = SmallWidgetModel(mode: .message, url: WidgetLink.home)
        m.message = text
        m.a11y = text
        return m
    }

    /// What the gallery shows (and the placeholder): "Your baby · last feed", 2:40 PM, "1 hr, 20 min ago". Made up in full,
    /// so it never holds a real name or a stored time, whatever the App Group holds.
    static let sampleAgoMs: Double = 80 * 60_000
    static func sample(picked: [String] = WDefaults.small) -> SmallWidgetModel {
        var m = SmallWidgetModel(mode: .feed, url: WidgetLink.home)
        m.isSample = true
        m.name = WCopy.smallSampleName
        m.labelTail = WCopy.sepDot + WCopy.smallLastFeed
        m.clock = WCopy.smallSampleClock
        m.meridiem = WCopy.timePm
        m.ago = WidgetClock.ago(fromMs: 0, nowMs: sampleAgoMs)
        m.a11y = WCopy.fill(WCopy.a11yLastFeed, ["name": WCopy.smallSampleName, "time": WCopy.smallSampleClock + " " + WCopy.timePm])
        let keys = SmallButtons.resolve(picked: picked, allowed: Set(SmallButtons.choices), healthOpen: false)
        m.buttons = SmallButtons.faces(keys, name: WCopy.smallSampleName)
        return m
    }

    /// What WidgetKit's placeholder draws: the sample, which the system then redacts. Never the cub alone, never stored data.
    static func placeholderModel() -> SmallWidgetModel { sample() }

    /// What a snapshot request draws. The gallery asks with isPreview true and always gets the sample: it must never show a
    /// real baby's name, nor a blank when nothing is stored yet. A real snapshot request draws the stored one.
    static func snapshotModel(isPreview: Bool, stored: SmallSnapshot?, picked: [String] = WDefaults.small, now: Date,
                              calendar: Calendar = WidgetClock.calendar(), choice: String? = nil) -> SmallWidgetModel {
        isPreview ? sample(picked: picked) : model(stored, picked: picked, now: now, calendar: calendar, choice: choice)
    }

    static func model(json: String?, picked: [String] = WDefaults.small, now: Date, calendar: Calendar = WidgetClock.calendar(),
                      choice: String? = nil) -> SmallWidgetModel {
        model(SmallSnapshot.decode(json), picked: picked, now: now, calendar: calendar, choice: choice)
    }

    /// signedOut: "Open Cubby to sign in." ok with no baby: "Open Cubby to pick a baby." ok but stale (over WRules.staleMs
    /// since the app last saw it): "Open Cubby to catch up." (statuses are hidden, spec 6.9). ok with a baby: that baby.
    /// Anything else (no snapshot, unreadable, unknown version, quiet or loss): the cub alone.
    static func face(_ snap: SmallSnapshot?, now: Date) -> WidgetFace {
        guard let s = snap else { return .mark }
        if s.state == "signedOut" { return .signedOut }
        guard s.state == "ok" else { return .mark }
        guard let first = s.babies.first else { return .noBaby }
        if now.timeIntervalSince1970 * 1000 - s.at > Double(WRules.staleMs) { return .stale }
        return .baby(s, s.babies.first { $0.id == s.activeBabyId } ?? first)
    }

    /// The cub alone or a sentence, for every face that shows no baby; nil for a baby's face.
    static func plain(_ face: WidgetFace) -> SmallWidgetModel? {
        switch face {
        case .mark: return mark()
        case .signedOut: return message(WCopy.fallbackSignedOut)
        case .noBaby: return message(WCopy.fallbackPickBaby)
        case .stale: return message(WCopy.fallbackStale)
        case .baby: return nil
        }
    }

    static func model(_ snap: SmallSnapshot?, picked: [String] = WDefaults.small, now: Date,
                      calendar: Calendar = WidgetClock.calendar(), choice: String? = nil) -> SmallWidgetModel {
        let shown = face(snap, now: now)
        if let words = plain(shown) { return words }
        guard case let .baby(s, active) = shown else { return mark() }
        let nowMs = now.timeIntervalSince1970 * 1000
        let baby: SmallSnapshot.Baby
        switch subject(s, active: active, choice: choice) {
        case nil: return message(WCopy.fallbackPickBaby)
        case let .both(pair, opens)?: return twinsModel(s, pair, opens: opens, picked: picked, nowMs: nowMs, calendar: calendar)
        case let .baby(b)?: baby = b
        }
        var m = SmallWidgetModel(mode: .feed, url: WidgetLink.url(baby: baby.id) ?? WidgetLink.home)
        m.name = baby.name
        m.labelTail = WCopy.sepDot + WCopy.smallLastFeed
        m.baby = WidgetLink.isBabyId(baby.id) ? baby.id : nil
        let keys = SmallButtons.resolve(picked: picked, allowed: SmallButtons.allowed(buttons: s.buttons, shortcuts: s.shortcuts ?? []), healthOpen: baby.healthOpen ?? false)
        let nap = baby.nap.flatMap { $0.start.isFinite ? $0 : nil }
        m.buttons = SmallButtons.faces(keys, name: baby.name, napping: nap != nil)
        askAboutLongSleep(&m.buttons, of: [baby], nowMs: nowMs)
        if let feed = WidgetAnchor(baby.last.feed, nowMs: nowMs, calendar: calendar) {
            m.clock = feed.clock
            m.meridiem = feed.meridiem
            m.ago = feed.day ?? feed.ago
            m.a11y = WCopy.fill(WCopy.a11yLastFeed, ["name": baby.name, "time": feed.said])
            m.by = baby.by?.feed
        } else {
            m.notYet = WCopy.statusNoFeed
            m.a11y = WCopy.fill(WCopy.a11yNoFeed, ["names": baby.name])
        }
        if let nap = nap {
            let p = WidgetClock.parts(nap.start, calendar)
            let asleep = WCopy.fill(WCopy.lockAsleepSince, ["time": p.clock + " " + p.meridiem])
            m.asleep = asleep
            m.a11y += ". " + asleep
        }
        m.moment = moment([baby], nowMs: nowMs)
        return m
    }
}

// ---- twins (spec 6.4, F12) ----------------------------------------------------------------------------------------

extension SmallWidget {
    typealias Twins = (SmallSnapshot.Baby, SmallSnapshot.Baby)

    /// Twins are two babies born at most a day apart (the app says so in `twins`). Siblings, and three or more babies,
    /// stay on the active baby.
    static func twinPair(_ s: SmallSnapshot) -> Twins? {
        guard s.twins == true, s.babies.count == 2 else { return nil }
        return (s.babies[0], s.babies[1])
    }

    /// Who a widget is about: one baby, or both of two. `opens` is set where the buttons must open on one baby although
    /// both are shown (siblings set to Both: one tap never acts for two children of different ages, spec 6.4).
    enum Subject {
        case baby(SmallSnapshot.Baby)
        case both(Twins, opens: SmallSnapshot.Baby?)
    }

    /// What Edit Widget's "Baby" says, or the default: Both for twins, else the active baby. nil: the baby that was picked
    /// is gone from the snapshot ("Open Cubby to pick a baby", spec 6.2). Three or more babies have no Both.
    static func subject(_ s: SmallSnapshot, active: SmallSnapshot.Baby, choice: String?) -> Subject? {
        let two: Twins? = s.babies.count == 2 ? (s.babies[0], s.babies[1]) : nil
        switch choice {
        case nil:
            if let pair = twinPair(s) { return .both(pair, opens: nil) }
            return .baby(active)
        case WidgetChoices.both?:
            guard let pair = two else { return .baby(active) }
            return .both(pair, opens: s.twins == true ? nil : active)
        case let id?:
            return s.babies.first { $0.id == id }.map(Subject.baby)
        }
    }

    static func twinNames(_ babies: [SmallSnapshot.Baby]) -> String {
        babies.map(\.name).joined(separator: WCopy.namesAnd)
    }

    static func napStart(_ b: SmallSnapshot.Baby) -> Double? {
        b.nap.flatMap { $0.start.isFinite ? $0.start : nil }
    }

    /// A sleep running a day, or half a day with no fresh "still asleep" from the parent (spec 6.7): the widget asks, and
    /// Stop opens the app's correction sheet instead of the sleep sheet.
    static func napIsLong(_ b: SmallSnapshot.Baby, nowMs: Double) -> Bool {
        guard let start = napStart(b) else { return false }
        let ran = nowMs - start
        if ran >= Double(WRules.napMaxMs) { return true }
        if let ack = b.nap?.ack, nowMs - ack < Double(WRules.ackFreshMs) { return false }
        return ran >= Double(WRules.napAskMs)
    }

    /// Sends the Sleep button of a long sleep to the correction sheet, for the one baby it is about where there is one.
    static func askAboutLongSleep(_ buttons: inout [SmallButton], of babies: [SmallSnapshot.Baby], nowMs: Double) {
        let long = babies.filter { napIsLong($0, nowMs: nowMs) }
        guard !long.isEmpty, let i = buttons.firstIndex(where: { $0.key == "sleep" }) else { return }
        buttons[i].action = "sleepfix"
        if long.count == 1, babies.count > 1, WidgetLink.isBabyId(long[0].id) { buttons[i].baby = long[0].id }
    }

    /// The buttons for both twins: they say both names and open the sheet with Both. While a nap runs Sleep wears the stop
    /// square and names who sleeps. Health, with one twin unwell, opens for that twin; with both unwell Cubby asks which.
    static func twinFaces(_ keys: [String], _ pair: Twins, opens: SmallSnapshot.Baby? = nil) -> [SmallButton] {
        let both = [pair.0, pair.1]
        let sleepers = opens.map { napStart($0) != nil ? [$0] : [] } ?? both.filter { napStart($0) != nil }
        var faces = SmallButtons.faces(keys, name: opens?.name ?? twinNames(both), napping: !sleepers.isEmpty)
        if !sleepers.isEmpty, let i = faces.firstIndex(where: { $0.key == "sleep" }) {
            faces[i].a11y = WCopy.fill(WCopy.a11yStopSleepOpensFor, ["names": twinNames(sleepers)])
        }
        let unwell = both.filter { $0.healthOpen ?? false }
        if unwell.count == 1, let i = faces.firstIndex(where: { $0.key == "health" }) {
            faces[i].baby = WidgetLink.isBabyId(unwell[0].id) ? unwell[0].id : nil
            faces[i].a11y = WCopy.fill(WCopy.a11yHealthFor, ["names": unwell[0].name])
        }
        return faces
    }

    /// Small, both twins: "Robin and Wren", the newest feed of the two and whose it was, and who sleeps.
    static func twinsModel(_ s: SmallSnapshot, _ pair: Twins, opens: SmallSnapshot.Baby? = nil, picked: [String], nowMs: Double, calendar: Calendar) -> SmallWidgetModel {
        let both = [pair.0, pair.1]
        let names = twinNames(both)
        let target = opens?.id ?? "both"
        var m = SmallWidgetModel(mode: .feed, url: WidgetLink.url(baby: target) ?? WidgetLink.home)
        m.name = WCopy.fill(WCopy.smallTwinsLabel, ["names": names])
        m.baby = WidgetLink.isBabyId(target) ? target : nil
        let unwell = both.contains { $0.healthOpen ?? false }
        let keys = SmallButtons.resolve(picked: picked, allowed: SmallButtons.allowed(buttons: s.buttons, shortcuts: s.shortcuts ?? []), healthOpen: unwell)
        m.buttons = twinFaces(keys, pair, opens: opens)
        askAboutLongSleep(&m.buttons, of: opens.map { [$0] } ?? both, nowMs: nowMs)
        let fed = both.filter { ($0.last.feed ?? .nan).isFinite }
        if let newest = fed.max(by: { ($0.last.feed ?? 0) < ($1.last.feed ?? 0) }), let feed = WidgetAnchor(newest.last.feed, nowMs: nowMs, calendar: calendar) {
            m.clock = feed.clock
            m.meridiem = feed.meridiem
            m.ago = feed.day ?? feed.ago
            m.by = newest.name
            m.whose = true
            m.a11y = WCopy.fill(WCopy.a11yLastFeedBoth, ["names": names, "time": feed.said])
        } else {
            m.notYet = WCopy.statusNoFeed
            m.a11y = WCopy.fill(WCopy.a11yNoFeed, ["names": names])
        }
        let sleepers = both.compactMap { b in napStart(b).map { (b, $0) } }
        if let first = sleepers.first {
            let p = WidgetClock.parts(first.1, calendar)
            let since = WCopy.fill(WCopy.lockAsleepSince, ["time": p.clock + " " + p.meridiem])
            m.asleep = sleepers.count == 1 ? first.0.name + WCopy.sepDot + since : WCopy.statusAsleepNow
            if sleepers.count == 1 { m.asleepShort = first.0.name + WCopy.sepDot + WCopy.statusAsleepNow }
            m.a11y += ". " + (sleepers.count == 1 ? first.0.name + ": " + since : WCopy.statusAsleepNow)
        }
        m.moment = moment(both, nowMs: nowMs)
        return m
    }
}

// ---- month days (spec F10) ----------------------------------------------------------------------------------------

extension SmallWidget {
    static let dayMs: Double = 86_400_000

    /// The month day the app says this baby has today, if any: from the day's start to just before the next.
    private static func today(_ b: SmallSnapshot.Baby, nowMs: Double) -> (unit: String, n: Int)? {
        b.moments?.first { $0.at.isFinite && $0.at <= nowMs && nowMs < $0.at + dayMs && $0.n >= 1 && $0.n <= 600 && ($0.unit == "month" || $0.unit == "year") }
            .map { ($0.unit, $0.n) }
    }

    private static func words(_ unit: String, _ n: Int) -> String {
        if unit == "year" { return n == 1 ? WCopy.momentYear1 : WCopy.fill(WCopy.momentYears, ["age": String(n)]) }
        return n == 1 ? WCopy.momentMonth1 : WCopy.fill(WCopy.momentMonths, ["age": String(n)])
    }

    private static func said(_ name: String, _ unit: String, _ n: Int) -> String {
        let form = unit == "year" ? (n == 1 ? WCopy.a11yMomentYear1 : WCopy.a11yMomentYears)
                                  : (n == 1 ? WCopy.a11yMomentMonth1 : WCopy.a11yMomentMonths)
        return WCopy.fill(form, ["name": name, "age": String(n)])
    }

    /// The celebration for the babies a widget shows: one baby's day is that baby's; twins with the same day share one
    /// line; twins with different days get none. The tap opens the month card of the (first) baby whose day it is.
    static func moment(_ babies: [SmallSnapshot.Baby], nowMs: Double) -> WidgetMoment? {
        let hits = babies.compactMap { b in today(b, nowMs: nowMs).map { (baby: b, unit: $0.unit, n: $0.n) } }
        guard let first = hits.first, hits.allSatisfy({ $0.unit == first.unit && $0.n == first.n }),
              let url = WidgetLink.monthCard(baby: first.baby.id, months: first.unit == "year" ? first.n * 12 : first.n) else { return nil }
        let names = twinNames(hits.map { $0.baby })
        let text = words(first.unit, first.n)
        return WidgetMoment(name: names, tail: WCopy.sepDot + text, text: text, shared: hits.count > 1,
                            line: babies.count == 1 ? text : names + WCopy.sepDot + text,
                            a11y: hits.map { said($0.baby.name, $0.unit, $0.n) }.joined(separator: WCopy.namesAnd), url: url)
    }
}

/// Clock times as Home draws them (fmtClock): 12-hour "2:10 AM", Latin digits whatever the phone's locale or
/// numbering system, in the zone the phone is in now. Built from calendar fields, so no locale ever formats a digit.
enum WidgetClock {
    static func calendar(_ zone: TimeZone = .current) -> Calendar {
        var c = Calendar(identifier: .gregorian)
        c.locale = Locale(identifier: "en_US_POSIX")
        c.timeZone = zone
        return c
    }

    static func parts(_ ms: Double, _ cal: Calendar) -> (clock: String, meridiem: String) {
        let d = Date(timeIntervalSince1970: ms / 1000)
        let h = cal.component(.hour, from: d), min = cal.component(.minute, from: d)
        let h12 = h % 12 == 0 ? 12 : h % 12
        return (String(h12) + ":" + (min < 10 ? "0" : "") + String(min), h >= 12 ? WCopy.timePm : WCopy.timeAm)
    }

    /// Hours and minutes, never seconds: "Just now" under a minute, "5 min ago", "1 hr ago", "1 hr, 5 min ago".
    static func ago(fromMs: Double, nowMs: Double) -> String {
        let mins = max(0, Int((nowMs - fromMs) / 60_000))
        if mins == 0 { return WCopy.agoNow }
        let h = mins / 60, m = mins % 60
        var parts: [String] = []
        if h > 0 { parts.append(String(h) + " " + WCopy.agoHr) }
        if m > 0 { parts.append(String(m) + " " + WCopy.agoMin) }
        return parts.joined(separator: ", ") + " " + WCopy.statusAgo
    }

    /// tools/widget_model.js dayOf, on the phone's calendar: nil while the time is on today's date or under
    /// dayRuleMs old; else Yesterday, a weekday within six days, or "14 Oct".
    static func dayLabel(_ ms: Double, nowMs: Double, _ cal: Calendar) -> (yesterday: Bool, text: String)? {
        let t = Date(timeIntervalSince1970: ms / 1000), now = Date(timeIntervalSince1970: nowMs / 1000)
        guard let dd = cal.dateComponents([.day], from: cal.startOfDay(for: t), to: cal.startOfDay(for: now)).day,
              dd >= 1, nowMs - ms > Double(WRules.dayRuleMs) else { return nil }
        if dd == 1 { return (true, WCopy.dayYesterday) }
        if dd <= 6 {
            let keys = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]
            let i = cal.component(.weekday, from: t) - 1
            return (false, WCopy.text("weekday." + keys[max(0, min(6, i))]) ?? "")
        }
        let months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
        let mi = cal.component(.month, from: t) - 1
        let fmt = WCopy.text("date." + months[max(0, min(11, mi))]) ?? ""
        return (false, WCopy.fill(fmt, ["day": String(cal.component(.day, from: t))]))
    }
}

/// The only widget link builder, and the only reader of an incoming widget link. A tap is always REBUILT from a
/// validated baby id: no URL a caller hands in is ever loaded or evaluated.
enum WidgetLink {
    static let base = "https://little-cubby.com/app/"
    static let home = URL(string: base + "?from=widget")!

    /// [A-Za-z0-9_-]{1,64}
    static func isBabyId(_ s: String) -> Bool {
        let u = Array(s.utf8)
        guard (1...64).contains(u.count) else { return false }
        return u.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 65 && $0 <= 90) || ($0 >= 97 && $0 <= 122) || $0 == 45 || $0 == 95 }
    }

    /// ?baby=<id>&from=widget, or ?from=widget with no baby; nil for a baby id that is not one.
    static func url(baby: String?) -> URL? {
        guard let b = baby else { return home }
        guard isBabyId(b) else { return nil }
        return URL(string: base + "?baby=" + b + "&from=widget")
    }

    /// A small widget button's link: ?go=<go>&baby=<id>&from=widget. go must be one a button may open and the baby id
    /// a real one, else nil. A nil go is the body link above.
    static func url(baby: String?, go: String?) -> URL? {
        guard let go = go else { return url(baby: baby) }
        guard go == "sleepfix" || WActions.all.contains(where: { $0.places.contains("small") && $0.go == go }) else { return nil }
        guard let b = baby else { return URL(string: base + "?go=" + go + "&from=widget") }
        guard isBabyId(b) else { return nil }
        return URL(string: base + "?go=" + go + "&baby=" + b + "&from=widget")
    }

    /// ?go=monthcard&baby=<id>&m=<months>&from=widget: a month day's tap. One real baby and a month from 1 to 600.
    static func monthCard(baby: String, months: Int) -> URL? {
        guard isBabyId(baby), baby != WidgetChoices.both, (1...600).contains(months) else { return nil }
        return URL(string: base + "?go=monthcard&baby=" + baby + "&m=" + String(months) + "&from=widget")
    }

    enum Incoming: Equatable {
        /// A month day's tap: open that baby's month card.
        case monthCard(baby: String, months: Int)
        /// Not a widget tap: it goes to Capacitor exactly as before.
        case notWidget
        /// A widget tap that names no valid baby: swallowed and logged, never forwarded.
        case drop
        /// A widget tap: open the rebuilt link for this baby (nil: no baby).
        case open(baby: String?)
    }

    /// A widget tap is https://little-cubby.com/app/ with from=widget. Its baby, if any, must be one valid id.
    static func incoming(_ url: URL) -> Incoming {
        guard let c = URLComponents(url: url, resolvingAgainstBaseURL: false),
              c.scheme?.lowercased() == "https", c.host?.lowercased() == "little-cubby.com",
              c.port == nil, c.user == nil, c.password == nil, c.path == "/app/" else { return .notWidget }
        let items = c.queryItems ?? []
        let froms = items.filter { $0.name == "from" }
        guard froms.contains(where: { $0.value == "widget" }) else { return .notWidget }
        guard froms.count == 1 else { return .drop }
        let babies = items.filter { $0.name == "baby" }
        let gos = items.filter { $0.name == "go" }, ms = items.filter { $0.name == "m" }
        if gos.count == 1, gos[0].value == "monthcard", babies.count == 1, ms.count == 1, let b = babies[0].value,
           let m = ms[0].value.flatMap({ Int($0) }), monthCard(baby: b, months: m) != nil {
            return .monthCard(baby: b, months: m)
        }
        if babies.isEmpty { return .open(baby: nil) }
        guard babies.count == 1, let b = babies[0].value, isBabyId(b) else { return .drop }
        return .open(baby: b)
    }
}

/// What the Edit Widget sheet offers for "Baby".
enum WidgetChoices {
    /// The id of "Both" in a configuration.
    static let both = "both"

    /// Each baby by name, then Both for exactly two (spec 6.2, 6.4); nothing before the app has written a snapshot.
    static func list(_ snap: SmallSnapshot?) -> [(id: String, name: String)] {
        guard let s = snap, s.state == "ok" else { return [] }
        let each = s.babies.map { (id: $0.id, name: $0.name) }
        return s.babies.count == 2 ? each + [(id: both, name: WCopy.configBoth)] : each
    }
}
