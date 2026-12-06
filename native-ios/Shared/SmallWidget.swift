// The small home-screen widget (cubby.small) as words: what one stored snapshot says at one moment. Pure Foundation,
// so the hostless tests hold every case; the extension's SwiftUI view only draws what this returns. Every word comes
// from WCopy (Generated.swift); nothing here is a user-facing literal.
import Foundation

/// The parts of the app snapshot (app/widget-snapshot.js buildWidgetSnapshot, roadmap 2.5) the small widget reads.
/// Unknown fields are ignored; a missing or mistyped field fails the decode, and the widget draws the wordmark.
struct SmallSnapshot: Decodable, Equatable {
    let v: Int
    let state: String
    let at: Double
    let activeBabyId: String?
    let babies: [Baby]

    struct Baby: Decodable, Equatable {
        let id: String
        let name: String
        let last: Last

        struct Last: Decodable, Equatable {
            let feed: Double?
        }
    }

    /// nil for no JSON, malformed JSON, a wrong type, or a v this binary does not read.
    static func decode(_ json: String?) -> SmallSnapshot? {
        guard let json = json, let data = json.data(using: .utf8),
              let s = try? JSONDecoder().decode(SmallSnapshot.self, from: data),
              WSnapshot.versions.contains(s.v) else { return nil }
        return s
    }
}

/// What the small widget draws. `wordmark` is everything that is not one baby's last feed.
struct SmallWidgetModel: Equatable {
    enum Mode: Equatable { case wordmark, feed }

    var mode: Mode
    /// The body link: always one WidgetLink built, never a URL read from the snapshot.
    var url: URL
    var wordmark: String = WCopy.wordCubby
    /// The baby's name: the one part of the label line that may truncate (tail).
    var name: String = ""
    /// sep.dot + small.lastFeed: drawn whole after the name.
    var labelTail: String = ""
    /// "2:10" and "AM", or nil when no feed is logged yet.
    var clock: String?
    var meridiem: String?
    /// status.notYet, when no feed is logged yet.
    var notYet: String?
    /// "1 hr, 5 min ago", "Just now", or a day label ("Yesterday", "Sat", "14 Oct") for an older feed.
    var ago: String?
    /// header.updated (or its yesterday/day forms) with the snapshot's time, only once the snapshot is stale.
    var updated: String?
    /// What VoiceOver reads for the whole widget.
    var a11y: String = WCopy.wordCubby
}

enum SmallWidget {
    static let entryStepSeconds: TimeInterval = 5 * 60
    static let entrySpanSeconds: TimeInterval = 6 * 60 * 60

    /// The timeline: now, then every 5 minutes for 6 hours (73 entries); the policy is .atEnd.
    static func entryDates(from now: Date) -> [Date] {
        let n = Int(entrySpanSeconds / entryStepSeconds)
        return (0...n).map { now.addingTimeInterval(Double($0) * entryStepSeconds) }
    }

    static func wordmark() -> SmallWidgetModel {
        SmallWidgetModel(mode: .wordmark, url: WidgetLink.home)
    }

    static func model(json: String?, now: Date, calendar: Calendar = WidgetClock.calendar()) -> SmallWidgetModel {
        model(SmallSnapshot.decode(json), now: now, calendar: calendar)
    }

    /// "ok" with at least one baby: the active baby (else the first). Anything else: the wordmark.
    static func model(_ snap: SmallSnapshot?, now: Date, calendar: Calendar = WidgetClock.calendar()) -> SmallWidgetModel {
        guard let s = snap, s.state == "ok", let first = s.babies.first else { return wordmark() }
        let baby = s.babies.first { $0.id == s.activeBabyId } ?? first
        let nowMs = now.timeIntervalSince1970 * 1000
        var m = SmallWidgetModel(mode: .feed, url: WidgetLink.url(baby: baby.id) ?? WidgetLink.home)
        m.name = baby.name
        m.labelTail = WCopy.sepDot + WCopy.smallLastFeed
        if let feed = baby.last.feed, feed.isFinite {
            let p = WidgetClock.parts(feed, calendar)
            m.clock = p.clock
            m.meridiem = p.meridiem
            let day = WidgetClock.dayLabel(feed, nowMs: nowMs, calendar)
            m.ago = day?.text ?? WidgetClock.ago(fromMs: feed, nowMs: nowMs)
            let said = (day.map { $0.text + " " } ?? "") + p.clock + " " + p.meridiem
            m.a11y = WCopy.fill(WCopy.a11yLastFeed, ["name": baby.name, "time": said])
        } else {
            m.notYet = WCopy.statusNotYet
            m.a11y = WCopy.fill(WCopy.a11yLastFeed, ["name": baby.name, "time": WCopy.statusNotYet])
        }
        if nowMs - s.at > Double(WRules.staleMs) {
            let p = WidgetClock.parts(s.at, calendar)
            let time = p.clock + " " + p.meridiem
            switch WidgetClock.dayLabel(s.at, nowMs: nowMs, calendar) {
            case nil: m.updated = WCopy.fill(WCopy.headerUpdated, ["time": time])
            case let d? where d.yesterday: m.updated = WCopy.fill(WCopy.headerUpdatedYesterday, ["time": time])
            case let d?: m.updated = WCopy.fill(WCopy.headerUpdatedDay, ["day": d.text, "time": time])
            }
            m.a11y += WCopy.sepDot + (m.updated ?? "")
        }
        return m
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

    enum Incoming: Equatable {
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
        if babies.isEmpty { return .open(baby: nil) }
        guard babies.count == 1, let b = babies[0].value, isBabyId(b) else { return .drop }
        return .open(baby: b)
    }
}
