// The long-press menu on the app icon: which keys, in what order, with which title, and the only URL a tap can open.
// Titles come from the generated copy (WCopy.text("shortcut.<key>")), never from a literal here.
import Foundation

/// Where the menu goes. The app's sink sets the system's dynamic menu on the main thread; tests use fakes.
protocol ShortcutSink: AnyObject {
    func set(_ items: [(type: String, title: String)])
    /// The types currently in the menu.
    func current() -> [String]
}

enum WidgetShortcuts {
    static let base = "https://little-cubby.com/app/"
    static let typePrefix = "go-"
    /// Founder decision (4 Dec 2026): the menu holds three items at most, whatever WRules.shortcutsMax says.
    static let menuMax = 3
    static var cap: Int { min(WRules.shortcutsMax, menuMax) }

    /// A key may be a shortcut on this binary only if the generated table places it there AND the copy file gives it a
    /// long title, so a bare short label can never reach the menu. Today: feed, sleep, diaper.
    static var eligibleKeys: [String] {
        WActions.all.filter { $0.places.contains("shortcut") && title(forKey: $0.key) != nil }.map(\.key)
    }

    static func title(forKey key: String) -> String? {
        WCopy.text("shortcut." + key)
    }

    /// The snapshot's list, filtered: order kept, unknown or ineligible keys and duplicates skipped, then capped. A
    /// state other than "ok" gives no items whatever the list says (a quiet or signed-out menu is empty).
    static func items(for keys: [String], state: String) -> [(type: String, title: String)] {
        items(for: keys, state: state, eligible: eligibleKeys, cap: cap, title: title(forKey:))
    }

    static func items(for keys: [String], state: String, eligible: [String], cap: Int,
                      title: (String) -> String?) -> [(type: String, title: String)] {
        guard state == "ok" else { return [] }
        var out: [(type: String, title: String)] = []
        var seen = Set<String>()
        for k in keys {
            if out.count >= cap { break }
            guard eligible.contains(k), !seen.contains(k), let t = title(k) else { continue }
            seen.insert(k)
            out.append((typePrefix + k, t))
        }
        return out
    }

    /// The only URL builder: https://little-cubby.com/app/?go=<go>&from=shortcut for an eligible key, else nil.
    static func url(forKey key: String) -> URL? {
        guard eligibleKeys.contains(key), let a = WActions.all.first(where: { $0.key == key }) else { return nil }
        return URL(string: base + "?go=" + a.go + "&from=shortcut")
    }

    /// The key a menu item's type names ("go-feed" -> "feed"), or nil. Not validated here; OpenRouter validates.
    static func key(fromType type: String) -> String? {
        guard type.hasPrefix(typePrefix) else { return nil }
        return String(type.dropFirst(typePrefix.count))
    }
}
