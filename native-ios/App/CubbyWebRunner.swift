// The web view a shortcut tap is routed into: the root bridge view controller's, for OpenRouter (native-ios/Shared).
import UIKit
import WebKit
import Capacitor

struct CubbyWebRunner: WebRunner {
    weak var webView: WKWebView?

    init(window: UIWindow?) {
        webView = (window?.rootViewController as? CAPBridgeViewController)?.webView
    }

    init(webView: WKWebView?) {
        self.webView = webView
    }

    var ready: Bool { webView != nil }

    func run(_ js: String, _ done: @escaping (Any?) -> Void) {
        guard let web = webView else { done(nil); return }
        web.evaluateJavaScript(js) { result, error in done(error == nil ? result : nil) }
    }

    func load(_ url: URL) {
        _ = webView?.load(URLRequest(url: url))
    }
}
