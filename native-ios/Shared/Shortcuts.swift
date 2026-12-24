// The long-press menu on the app icon: which items, in what order, with which title and SF Symbol, and the only URL a tap
// can open. Two layers, both dynamic (there is never a static list in Info.plist, which nothing could take back):
//   BASE  Add a note, Add a health log. Set by native code at every launch, signed in or not, with or without the App
//         Group, and put back by every wipe. Safe at every stage; signed out, the app opens on sign-in.
//   BABY  when the stored snapshot is "ok" and its list holds a baby's buttons: Log a feed, Log sleep, Log a nappy, then
//         Add a note: four in all, the most iOS shows.
// Titles come from the generated copy (WCopy.text("shortcut.<key>")) and icons from WMenu, never from a literal here.
import Foundation
#if canImport(UIKit) && !CUBBY_WIDGET_EXT
import UIKit
#endif

/// What is drawn beside an item: an SF Symbol, or a template image in the app's asset catalog (the app's own glyph).
enum ShortcutIcon: Equatable {
    case symbol(String)
    case image(String)
}

/// One long-press item: the type a tap comes back with, its words and its icon.
struct ShortcutItem: Equatable {
    let type: String
    let title: String
    let icon: ShortcutIcon
}

#if canImport(UIKit) && !CUBBY_WIDGET_EXT
extension ShortcutItem {
    /// What the system's menu takes (the app only: an extension has no menu to set).
    var system: UIApplicationShortcutItem {
        UIApplicationShortcutItem(type: type, localizedTitle: title, localizedSubtitle: nil,
                                  icon: systemIcon, userInfo: nil)
    }

    private var systemIcon: UIApplicationShortcutIcon {
        switch icon {
        case .symbol(let name): return UIApplicationShortcutIcon(systemImageName: name)
        case .image(let name): return UIApplicationShortcutIcon(templateImageName: name)
        }
    }
}
#endif

/// Where the menu goes. The app's sink sets the system's dynamic menu on the main thread; tests use fakes.
protocol ShortcutSink: AnyObject {
    func set(_ items: [ShortcutItem])
    /// The types currently in the menu.
    func current() -> [String]
}

enum WidgetShortcuts {
    static let base = "https://little-cubby.com/app/"
    static let typePrefix = "go-"
    /// Founder decision (13 Dec 2026, lifting the 4 Dec cap of three): four items, the most iOS shows.
    static let menuMax = 4
    /// The snapshot's list holds at most shortcutsMax baby buttons; Add a note takes the place after them.
    static var cap: Int { min(WRules.shortcutsMax + 1, menuMax) }

    /// The always-there keys, in menu order (generated: WMenu.base).
    static var baseKeys: [String] { WMenu.base.map(\.key) }

    /// The keys a snapshot's list may ask for: the generated table places them in the menu AND the copy file gives them a
    /// long title, so a bare short label can never reach the menu. Today: feed, sleep, diaper.
    static var babyKeys: [String] {
        WActions.all.filter { $0.places.contains("shortcut") && !baseKeys.contains($0.key) && title(forKey: $0.key) != nil }.map(\.key)
    }

    /// Every key this binary can put in the menu, and so every key a tap may open.
    static var eligibleKeys: [String] {
        babyKeys + baseKeys.filter { title(forKey: $0) != nil }
    }

    static func title(forKey key: String) -> String? {
        WCopy.text("shortcut." + key)
    }

    /// nil for a key with no title or no icon: no item is ever drawn half.
    static func item(_ key: String) -> ShortcutItem? {
        guard let t = title(forKey: key), let i = WMenu.icon(key) else { return nil }
        return ShortcutItem(type: typePrefix + key, title: t, icon: i)
    }

    /// Add a note, Add a health log: what the menu holds whenever no baby's buttons belong in it.
    static var baseItems: [ShortcutItem] { baseKeys.compactMap(item) }

    /// The menu for one snapshot. state "ok" with at least one baby key: those (order kept, unknown keys and duplicates
    /// skipped, at most cap - 1) and then Add a note. Anything else (signed out, quiet, loss with no living child,
    /// pregnancy and no baby, which both send an empty list): the base items.
    static func items(for keys: [String], state: String) -> [ShortcutItem] {
        items(for: keys, state: state, eligible: babyKeys, cap: cap, item: item)
    }

    static func items(for keys: [String], state: String, eligible: [String], cap: Int,
                      item: (String) -> ShortcutItem?) -> [ShortcutItem] {
        guard state == "ok" else { return baseItems }
        var out: [ShortcutItem] = []
        var seen = Set<String>()
        for k in keys {
            if out.count >= cap - 1 { break }   // the last place is Add a note's
            guard eligible.contains(k), !seen.contains(k), let i = item(k) else { continue }
            seen.insert(k)
            out.append(i)
        }
        guard !out.isEmpty else { return baseItems }
        if let tail = self.item(WMenu.babyTail) { out.append(tail) }
        return out
    }

    /// The only URL builder: https://little-cubby.com/app/?go=<go>&from=shortcut for an eligible key, else nil.
    static func url(forKey key: String) -> URL? {
        guard eligibleKeys.contains(key),
              let go = WMenu.base.first(where: { $0.key == key })?.go ?? WActions.all.first(where: { $0.key == key })?.go else { return nil }
        return URL(string: base + "?go=" + go + "&from=shortcut")
    }

    /// The key a menu item's type names ("go-feed" -> "feed"), or nil. Not validated here; OpenRouter validates.
    static func key(fromType type: String) -> String? {
        guard type.hasPrefix(typePrefix) else { return nil }
        return String(type.dropFirst(typePrefix.count))
    }
}
