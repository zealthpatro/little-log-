import Foundation

/// A menu that records every set; onSet sees the moment of the call (used to prove the menu empties before the store).
final class CountingSink: ShortcutSink {
    var items: [(type: String, title: String)] = []
    var sets = 0
    var onSet: (([(type: String, title: String)]) -> Void)?
    init(_ start: [(type: String, title: String)] = []) { items = start }
    func set(_ items: [(type: String, title: String)]) {
        sets += 1
        onSet?(items)
        self.items = items
    }
    func current() -> [String] { items.map(\.type) }
}

/// A store whose clearAll does nothing: the menu must still be emptied by clear().
final class StuckStore: GlassStore {
    func writeApp(v: Int, json: String, owner: String?) -> Bool { true }
    func glass() -> (held: Bool, owner: String?) { (true, "o1.0123456789abcdef") }
    func clearAll() {}
}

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
