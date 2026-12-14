import Foundation

/// A menu that records every set; onSet sees the moment of the call (used to prove the menu drops its baby items
/// before the store is wiped).
final class CountingSink: ShortcutSink {
    var items: [ShortcutItem] = []
    var sets = 0
    var onSet: (([ShortcutItem]) -> Void)?
    init(_ start: [String] = []) { items = start.map { ShortcutItem(type: $0, title: "x", icon: .symbol("x")) } }
    func set(_ items: [ShortcutItem]) {
        sets += 1
        onSet?(items)
        self.items = items
    }
    func current() -> [String] { items.map(\.type) }
}

/// A store whose clearAll does nothing: the menu must still drop its baby items on clear().
final class StuckStore: GlassStore {
    func writeApp(v: Int, json: String, owner: String?) -> Bool { true }
    func glass() -> (held: Bool, owner: String?) { (true, "o1.0123456789abcdef") }
    func appJSON() -> String? { snap("ok", ["feed"]) }
    func clearAll() {}
}

/// The menu's two shapes, by type.
let baseMenu = ["go-note", "go-health"]
let babyMenu = ["go-feed", "go-sleep", "go-diaper", "go-note"]

final class FakeWeb: WebRunner {
    var ready = true
    var answer: Any?
    var runs: [String] = []
    var loads: [URL] = []
    init(answer: Any?, ready: Bool = true) { self.answer = answer; self.ready = ready }
    func run(_ js: String, _ done: @escaping (Any?) -> Void) { runs.append(js); done(answer) }
    func load(_ url: URL) { loads.append(url) }
}

func freshDefaults() -> UserDefaults {
    let name = "test-" + UUID().uuidString
    let d = UserDefaults(suiteName: name)!
    d.removePersistentDomain(forName: name)
    return d
}

func snap(_ state: String, _ shortcuts: [String] = [], v: Int = 1) -> String {
    let d = try! JSONSerialization.data(withJSONObject: ["v": v, "state": state, "shortcuts": shortcuts], options: [.sortedKeys])
    return String(data: d, encoding: .utf8)!
}

let ownerA = "o1.0123456789abcdef"
