// Cubby's own Capacitor plugins, registered by the root view controller's capacitorDidLoad() (one call:
// registerCubbyPlugins()). Kept apart from CubbyBridgeViewController so that class has one home.
import Capacitor

extension CubbyBridgeViewController {
    func registerCubbyPlugins() {
        bridge?.registerPluginInstance(CubbyWidgetPlugin())
    }
}
