// Cubby's launch, on the native side. Tracked source: tools/cap_ios_configure.rb copies this into
// ios/App/App and compiles it into the App target, and SceneDelegate calls CubbyLaunch.arm(_:).
//
// 1. A NATIVE timeout for the launch screen. capacitor.config.json has launchAutoHide false, so the
//    @capacitor/splash-screen plugin never hides its launch view by itself, and while that view is up the
//    plugin has turned touches off on the web view (isUserInteractionEnabled = false). Every hide used to
//    be JavaScript, so a page that never ran (a first launch offline, a captive portal, an outage) left
//    the app frozen on the bear with nothing to tap. Here the plugin is asked to hide at 8 s whatever the
//    web does, and a second later touches are given back to the web view even if that ask went nowhere.
//    An early hide from the page makes both no-ops.
// 2. The real geometry for the page's own splash. The web view sits inside the safe areas
//    (ios.contentInset "always") while the launch view fills the window, so the page cannot know where
//    the native face is without the window's size and its real safeAreaInsets. It used to guess the
//    split from the screen, which put the face 20 pt off on a Face ID iPad. They are handed over as
//    window.__cubbySafeArea: as a document-start script for the next load, and straight into the page
//    already loading (app/index.html, cubbyBootSplash.inset).
import UIKit
import WebKit
import Capacitor

@MainActor
enum CubbyLaunch {
    /// Seconds after the scene connects before the launch screen is hidden natively, whatever the web does.
    static let watchdogSeconds: Double = 8
    /// The page is told the geometry at these points: its splash script may not have parsed yet.
    static let tellAt: [Double] = [0, 0.15, 0.4, 0.8, 1.5, 3]

    static func arm(_ scene: UIWindowScene) {
        for delay in tellAt {
            after(delay) { [weak scene] in
                if let scene = scene { tellPage(scene) }
            }
        }
        after(watchdogSeconds) { [weak scene] in
            if let scene = scene { hideLaunchScreen(scene) }
        }
        after(watchdogSeconds + 1) { [weak scene] in
            if let scene = scene { giveTouchesBack(scene) }
        }
    }

    private static func after(_ seconds: Double, _ work: @escaping @MainActor () -> Void) {
        Task { @MainActor in
            if seconds > 0 { try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)) }
            work()
        }
    }

    private static func bridgeController(_ scene: UIWindowScene) -> CAPBridgeViewController? {
        for window in scene.windows {
            if let controller = window.rootViewController as? CAPBridgeViewController {
                return controller
            }
        }
        return nil
    }

    /// The plugin's own hide, through its public @objc method, so its fade and tear-down (which turns
    /// touches back on) run exactly as when the page asks.
    static func hideLaunchScreen(_ scene: UIWindowScene) {
        guard let controller = bridgeController(scene), controller.isViewLoaded,
              let plugin = controller.bridge?.plugin(withName: "SplashScreen") else {
            giveTouchesBack(scene)
            return
        }
        let selector = NSSelectorFromString("hide:")
        let made: CAPPluginCall? = CAPPluginCall(callbackId: "cubby-launch-watchdog", methodName: "hide",
                                                 options: ["fadeOutDuration": 250],
                                                 success: { _, _ in }, error: { _ in })
        guard plugin.responds(to: selector), let call = made else {
            giveTouchesBack(scene)
            return
        }
        _ = plugin.perform(selector, with: call)
    }

    /// Never leave the web view deaf to touches, whatever happened to the hide.
    static func giveTouchesBack(_ scene: UIWindowScene) {
        guard let controller = bridgeController(scene), controller.isViewLoaded else { return }
        controller.view.isUserInteractionEnabled = true
        controller.webView?.isUserInteractionEnabled = true
    }

    static func tellPage(_ scene: UIWindowScene) {
        // isViewLoaded first: touching .view here would load the bridge early and change the launch order.
        guard let controller = bridgeController(scene), controller.isViewLoaded,
              let webView = controller.webView, let window = controller.view.window else { return }
        let size = window.bounds.size, insets = window.safeAreaInsets
        guard size.width > 0, size.height > 0 else { return }
        let geometry = String(format: "window.__cubbySafeArea={w:%.2f,h:%.2f,top:%.2f,bottom:%.2f,left:%.2f,right:%.2f};",
                              Double(size.width), Double(size.height), Double(insets.top),
                              Double(insets.bottom), Double(insets.left), Double(insets.right))
        let scripts = webView.configuration.userContentController
        if !scripts.userScripts.contains(where: { $0.source.hasPrefix("window.__cubbySafeArea=") }) {
            scripts.addUserScript(WKUserScript(source: geometry, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        webView.evaluateJavaScript(geometry + "window.cubbyBootSplash&&window.cubbyBootSplash.inset&&window.cubbyBootSplash.inset(window.__cubbySafeArea);", completionHandler: nil)
    }
}
