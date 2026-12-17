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

    /// The menu goes back to the base items FIRST, then every key, then reload. Never refused; with no store it still
    /// takes the baby items off.
    func clear() -> [String: Any] {
        sink.set(WidgetShortcuts.baseItems)
        store?.clearAll()
        reload()
        return ["ok": true, "glass": WidgetBridge.glassJSON((false, nil))]
    }

    /// At plugin load, every launch: the menu is set from what is held now, without touching any key. A family held: the
    /// items its stored snapshot gives. Nothing held (keys gone, signed out, no store, no App Group) or unreadable: the
    /// base items. So a fresh install has them, and a kill between a clear's two halves cannot leave a baby's items.
    func reconcile() {
        var items = WidgetShortcuts.baseItems
        if let store = store, store.glass().held, let json = store.appJSON(), let head = SnapshotHead.parse(json) {
            items = WidgetShortcuts.items(for: head.shortcuts, state: head.state)
        }
        sink.set(items)
    }

    static func glassJSON(_ g: (held: Bool, owner: String?)) -> [String: Any] {
        ["held": g.held, "owner": g.owner.map { $0 as Any } ?? NSNull()]
    }
}
