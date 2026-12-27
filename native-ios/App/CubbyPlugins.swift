// Cubby's own Capacitor plugins, registered by the root view controller's capacitorDidLoad() (one call:
// registerCubbyPlugins()). Kept apart from CubbyBridgeViewController so that class has one home.
import Capacitor

extension CubbyBridgeViewController {
    func registerCubbyPlugins() {
        bridge?.registerPluginInstance(CubbyWidgetPlugin())
        // A small widget's button (CubbyOpenIntent) opens its sheet in this web view. Read at tap time, never kept.
        OpenRouter.buttonHost = { [weak self] in CubbyWebRunner(webView: self?.webView) }
    }
}
