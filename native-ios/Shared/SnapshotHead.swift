// The few top-level fields of the app snapshot this build reads. A minimal decode: the widget model's full
// decoder (widgets plan 3 Task 4) replaces it when the widget UI lands.
import Foundation

enum SnapshotHead {
    /// nil unless json is an object with an integer v, a string state and a shortcuts array of strings.
    static func parse(_ json: String) -> (v: Int, state: String, shortcuts: [String])? {
        guard let obj = object(json) else { return nil }
        guard let vNum = obj["v"] as? NSNumber, !isBool(vNum), let v = Int(exactly: vNum.doubleValue) else { return nil }
        guard let state = obj["state"] as? String else { return nil }
        guard let raw = obj["shortcuts"] as? [Any] else { return nil }
        var shortcuts: [String] = []
        for x in raw {
            guard let s = x as? String else { return nil }
            shortcuts.append(s)
        }
        return (v, state, shortcuts)
    }

    /// The top-level state, or nil when json is not an object or has no string state.
    static func state(_ json: String) -> String? {
        object(json)?["state"] as? String
    }

    static func object(_ json: String) -> [String: Any]? {
        guard let data = json.data(using: .utf8) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data, options: [])) as? [String: Any]
    }

    private static func isBool(_ n: NSNumber) -> Bool {
        CFGetTypeID(n) == CFBooleanGetTypeID()
    }
}
