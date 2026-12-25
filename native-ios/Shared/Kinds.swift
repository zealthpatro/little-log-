// The widget kinds and the plugin's versions() answer, shared by the app and the hostless test target.
import Foundation

enum CubbyWidgetKinds {
    static let medium = "cubby.medium", small = "cubby.small", lock = "cubby.lock"
    static let all = [medium, small, lock]
}

enum WidgetVersions {
    /// snapshot: the snapshot versions this binary reads. shortcuts: the keys this binary can put in the long-press
    /// menu (WidgetShortcuts.eligibleKeys). inPlace: false, Sleep in place is deferred.
    static func answer() -> (snapshot: [Int], shortcuts: [String], inPlace: Bool) {
        (WSnapshot.versions, WidgetShortcuts.eligibleKeys, false)
    }
}

enum WidgetCount {
    /// Installed widgets by kind, always all three keys. Zeros until the widget UI build.
    static func kinds(_ kinds: [String]) -> [String: Int] {
        var out = ["medium": 0, "small": 0, "lock": 0]
        for k in kinds {
            switch k {
            case CubbyWidgetKinds.medium: out["medium"]! += 1
            case CubbyWidgetKinds.small: out["small"]! += 1
            case CubbyWidgetKinds.lock: out["lock"]! += 1
            default: break
            }
        }
        return out
    }
}
