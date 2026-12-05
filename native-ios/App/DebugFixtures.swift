#if DEBUG
// DEBUG builds only (the simulator proofs, brief T4). Launch with `-cubbyWidgetFixture <name>`: the fixture goes
// through the same WidgetBridge the web uses, then one log line reads the glass back. Fixtures name keys and states
// only, never a title.
import Foundation

enum DebugFixtures {
    static let owner = "o1.0123456789abcdef"

    static func runIfAsked(_ widgets: WidgetBridge) {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-cubbyWidgetFixture"), i + 1 < args.count else { return }
        let name = args[i + 1]
        switch name {
        case "five": write(widgets, state: "ok", keys: ["feed", "sleep", "diaper", "measure", "activity"])
        case "pregnancy": write(widgets, state: "ok", keys: [])
        case "quiet-with-feed": write(widgets, state: "quiet", keys: ["feed"])
        case "signed-out": write(widgets, state: "signedOut", keys: [])
        case "baby": writeBaby(widgets)
        case "clear": _ = widgets.clear()
        case "wipe-keys-only": widgets.store?.clearAll()
        default:
            NSLog("CUBBY-FIXTURE unknown %@", name)
            return
        }
        NSLog("CUBBY-FIXTURE %@ glass=%@ menu=%@", name, json(widgets.glass()), widgets.sink.current().joined(separator: ","))
    }

    private static func write(_ widgets: WidgetBridge, state: String, keys: [String]) {
        let snap: [String: Any] = ["v": WSnapshot.versions[0], "state": state, "shortcuts": keys]
        let r = widgets.setSnapshot(v: WSnapshot.versions[0], json: json(snap), owner: owner)
        NSLog("CUBBY-FIXTURE write ok=%@", "\(r["ok"] ?? "nil")")
    }

    /// One baby, fed 65 minutes ago, written 10 minutes ago: what the small widget draws on the simulator proofs.
    private static func writeBaby(_ widgets: WidgetBridge) {
        let now = Date().timeIntervalSince1970 * 1000
        let baby: [String: Any] = ["id": "b1", "name": "Robin", "age": NSNull(), "healthOpen": false, "moments": [],
                                   "last": ["feed": now - 65 * 60000, "sleep": NSNull(), "nappy": NSNull()],
                                   "by": ["feed": NSNull(), "sleep": NSNull(), "nappy": NSNull()], "nap": NSNull()]
        let snap: [String: Any] = ["v": WSnapshot.versions[0], "state": "ok", "at": now - 10 * 60000, "twins": false,
                                   "lockScreen": ["hide": false], "activeBabyId": "b1", "pregnancy": NSNull(),
                                   "shortcuts": ["feed", "sleep", "diaper"], "babies": [baby]]
        let r = widgets.setSnapshot(v: WSnapshot.versions[0], json: json(snap), owner: owner)
        NSLog("CUBBY-FIXTURE write ok=%@", "\(r["ok"] ?? "nil")")
    }

    private static func json(_ obj: [String: Any]) -> String {
        guard let d = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]) else { return "?" }
        return String(data: d, encoding: .utf8) ?? "?"
    }
}
#endif
