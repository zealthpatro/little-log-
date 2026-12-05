// The plugin's decisions, kept out of the plugin so the hostless test target can reach them. The plugin is a thin
// adapter that runs every call on one serial queue, so a clear sent after a setSnapshot lands after it.
import Foundation

final class WidgetBridge {
    let store: GlassStore?
    let sink: ShortcutSink
    let container: () -> URL?
    let reload: () -> Void

    init(store: GlassStore?, sink: ShortcutSink, container: @escaping () -> URL?, reload: @escaping () -> Void) {
        self.store = store
        self.sink = sink
        self.container = container
        self.reload = reload
    }

    func versions() -> [String: Any] {
        let a = WidgetVersions.answer()
        return ["snapshot": a.snapshot, "shortcuts": a.shortcuts, "inPlace": a.inPlace]
    }

    func hasWidgets() -> [String: Any] {
        // Zeros until the widget UI build counts the installed configurations.
        ["value": false, "kinds": WidgetCount.kinds([])]
    }

    func glass() -> [String: Any] {
        WidgetBridge.glassJSON(store?.glass() ?? (false, nil))
    }

    /// Refused (ok false, nothing written, the menu untouched) unless a store exists and it accepts the write.
    /// Then: fence the container from backup, set the menu from the snapshot's own list, reload.
    func setSnapshot(v: Int, json: String, owner: String?) -> [String: Any] {
        guard let store = store else { return ["ok": false, "glass": glass()] }
        guard store.writeApp(v: v, json: json, owner: owner), let head = SnapshotHead.parse(json) else {
            return ["ok": false, "glass": glass()]
        }
        if let dir = container() { try? BackupFence.exclude(dir) }
        sink.set(WidgetShortcuts.items(for: head.shortcuts, state: head.state))
        reload()
        return ["ok": true, "glass": glass()]
    }

    /// The menu is emptied FIRST, then every key, then reload. Never refused; with no store it still empties the menu.
    func clear() -> [String: Any] {
        sink.set([])
        store?.clearAll()
        reload()
        return ["ok": true, "glass": WidgetBridge.glassJSON((false, nil))]
    }

    /// At plugin load: a menu with no family held behind it (keys gone, signed out, or no store) is emptied, as a
    /// clear would, without touching any key. So a kill between a clear's two halves cannot leave a menu.
    func reconcile() {
        let held = store?.glass().held ?? false
        if !held && !sink.current().isEmpty { sink.set([]) }
    }

    static func glassJSON(_ g: (held: Bool, owner: String?)) -> [String: Any] {
        ["held": g.held, "owner": g.owner.map { $0 as Any } ?? NSNull()]
    }
}
