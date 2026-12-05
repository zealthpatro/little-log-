// window.Capacitor.Plugins.CubbyWidget: versions, hasWidgets, glass, setSnapshot, clear. A thin adapter: every call
// hops to one serial queue and asks WidgetBridge (native-ios/Shared), so a clear sent after a setSnapshot lands after
// it. Nothing on the main thread ever waits on that queue, so the menu's main.sync cannot deadlock.
import UIKit
import WidgetKit
import Capacitor

@objc(CubbyWidgetPlugin)
public class CubbyWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "CubbyWidgetPlugin"
    public let jsName = "CubbyWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "versions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hasWidgets", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "glass", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSnapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
    ]

    static let queue = DispatchQueue(label: "com.littlecubby.app.widget")
    let widgets = WidgetBridge(store: WidgetStore.shared(), sink: AppShortcutSink(),
                               container: { WidgetStore.containerURL() },
                               // After every write and clear, on this plugin's serial queue: the widget redraws from
                               // the new snapshot (or the wordmark) now, not at its next timeline entry.
                               reload: { WidgetCenter.shared.reloadAllTimelines() })

    override public func load() {
        let widgets = self.widgets
        CubbyWidgetPlugin.queue.async {
            widgets.reconcile()
            #if DEBUG
            DebugFixtures.runIfAsked(widgets)
            #endif
        }
    }

    @objc func versions(_ call: CAPPluginCall) {
        run(call) { $0.versions() }
    }

    @objc func hasWidgets(_ call: CAPPluginCall) {
        run(call) { $0.hasWidgets() }
    }

    @objc func glass(_ call: CAPPluginCall) {
        run(call) { $0.glass() }
    }

    @objc func setSnapshot(_ call: CAPPluginCall) {
        let v = call.getInt("v")
        let json = call.getString("json")
        let owner = call.getString("owner")
        run(call) { w in
            guard let v = v, let json = json else { return ["ok": false, "glass": w.glass()] }
            return w.setSnapshot(v: v, json: json, owner: owner)
        }
    }

    @objc func clear(_ call: CAPPluginCall) {
        run(call) { $0.clear() }
    }

    private func run(_ call: CAPPluginCall, _ body: @escaping (WidgetBridge) -> [String: Any]) {
        let widgets = self.widgets
        CubbyWidgetPlugin.queue.async {
            call.resolve(body(widgets))
        }
    }
}

/// The system's dynamic long-press menu. Assigned every time (it is not rate-limited), always on the main thread.
final class AppShortcutSink: ShortcutSink {
    func set(_ items: [(type: String, title: String)]) {
        let built = items.map { UIApplicationShortcutItem(type: $0.type, localizedTitle: $0.title) }
        onMain { UIApplication.shared.shortcutItems = built }
    }

    func current() -> [String] {
        var types: [String] = []
        onMain { types = (UIApplication.shared.shortcutItems ?? []).map(\.type) }
        return types
    }

    private func onMain(_ work: () -> Void) {
        if Thread.isMainThread { work() } else { DispatchQueue.main.sync(execute: work) }
    }
}
