// The App Group container the app writes and the widget (a later build) reads. Six keys, all removed by every clear.
import Foundation

/// What WidgetBridge needs from a store; WidgetStore is the real one, tests also use fakes.
protocol GlassStore {
    func writeApp(v: Int, json: String, owner: String?) -> Bool
    func glass() -> (held: Bool, owner: String?)
    /// The stored app snapshot, as written (nil when nothing is stored): what the menu is rebuilt from at launch.
    func appJSON() -> String?
    func clearAll()
}

struct WidgetStore: GlassStore {
    static let suite = "group.com.littlecubby.app"
    enum Key: String, CaseIterable { case appSnapshot, appOwner, napState, pullSnapshot, pokedAt, pullTriedAt }

    let defaults: UserDefaults
    init(defaults: UserDefaults) { self.defaults = defaults }

    /// nil when the App Group is not available to this process.
    static func shared() -> WidgetStore? {
        guard FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: suite) != nil,
              let d = UserDefaults(suiteName: suite) else { return nil }
        return WidgetStore(defaults: d)
    }

    static func containerURL() -> URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: suite)
    }

    /// An owner tag: "o1." then 16 lowercase hex digits (app/widget-snapshot.js widgetOwnerTag).
    static func isOwnerTag(_ s: String) -> Bool {
        let u = Array(s.utf8)
        guard u.count == 19, s.hasPrefix("o1.") else { return false }
        return u[3...].allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 97 && $0 <= 102) }
    }

    /// Writes appSnapshot (byte-exact) and appOwner together, or nothing. Refused unless v is a version this binary
    /// reads, json is an object whose v equals v with a string state and a string-array shortcuts, and, for "ok" and
    /// "quiet", owner is a well-formed tag (a family is never written unowned). Any other state stores no owner.
    func writeApp(v: Int, json: String, owner: String?) -> Bool {
        guard WSnapshot.versions.contains(v), let head = SnapshotHead.parse(json), head.v == v else { return false }
        var keep: String? = nil
        if head.state == "ok" || head.state == "quiet" {
            guard let o = owner, WidgetStore.isOwnerTag(o) else { return false }
            keep = o
        }
        defaults.set(json, forKey: Key.appSnapshot.rawValue)
        if let k = keep { defaults.set(k, forKey: Key.appOwner.rawValue) } else { defaults.removeObject(forKey: Key.appOwner.rawValue) }
        return true
    }

    /// held: a snapshot is stored and it is not a signed-out one (an unreadable snapshot counts as held).
    func glass() -> (held: Bool, owner: String?) {
        guard let snap = defaults.string(forKey: Key.appSnapshot.rawValue) else { return (false, nil) }
        let owner = defaults.string(forKey: Key.appOwner.rawValue)
        return (SnapshotHead.state(snap) != "signedOut", owner)
    }

    /// The stored app snapshot, as the app wrote it (the widget decodes it; nil when nothing is stored).
    func appJSON() -> String? {
        defaults.string(forKey: Key.appSnapshot.rawValue)
    }

    func clearAll() {
        for k in Key.allCases { defaults.removeObject(forKey: k.rawValue) }
    }
}
