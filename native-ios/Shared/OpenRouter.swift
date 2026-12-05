// A long-press shortcut tap, routed without ever touching Capacitor's link state (no ApplicationDelegateProxy call,
// so lastURL and getLaunchUrl never see it and a reload cannot replay it). Warm: the running page's
// window.cubbyOpenLink answers 1. Otherwise: ONE load of the URL rebuilt from the key. No caller-supplied URL is
// ever loaded or evaluated.
import Foundation

protocol WebRunner {
    /// False when there is no web view yet (the root view controller not loaded): nothing can be run or loaded.
    var ready: Bool { get }
    /// Evaluates js in the page and calls done with its result, or nil on an error or no page.
    func run(_ js: String, _ done: @escaping (Any?) -> Void)
    func load(_ url: URL)
}

enum OpenRouter {
    /// A cold launch's key, held until the scene is active. Main thread only.
    static var pending: String?
    /// One line per tap (CUBBY-ROUTE warm|load|drop <key>); the app logs it in DEBUG builds only.
    static var log: (String) -> Void = { line in
        #if DEBUG
        NSLog("%@", line)
        #endif
    }

    /// Holds a cold launch's item until take(). The key is validated when it is opened.
    static func hold(type: String) {
        pending = WidgetShortcuts.key(fromType: type)
    }

    /// The held key, once: the slot is emptied before anything runs.
    static func take() -> String? {
        let k = pending
        pending = nil
        return k
    }

    /// `(typeof window.cubbyOpenLink==='function')?(window.cubbyOpenLink(<url as a JSON string>),1):0`
    static func jsCall(_ url: String) -> String {
        "(typeof window.cubbyOpenLink==='function')?(window.cubbyOpenLink(" + jsonString(url) + "),1):0"
    }

    /// A JSON string literal from the platform encoder (a one-element array, brackets stripped), with U+2028 and
    /// U+2029 escaped too, so it is safe inside any script.
    static func jsonString(_ s: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [s], options: []),
              var lit = String(data: data, encoding: .utf8), lit.count >= 2 else { return "\"\"" }
        lit.removeFirst()
        lit.removeLast()
        return lit.replacingOccurrences(of: "\u{2028}", with: "\\u2028")
            .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
            .replacingOccurrences(of: "</", with: "<\\/")
    }

    /// Tries a held key gets before it is dropped (one now, then one per `later`).
    static let maxTries = 3

    /// A warm tap: the item's key is held, then opened as a cold one is. False (and nothing held) when the type
    /// names no key this binary can open.
    @discardableResult
    static func tap(type: String, web: @escaping () -> WebRunner, later: @escaping (@escaping () -> Void) -> Void) -> Bool {
        let key = WidgetShortcuts.key(fromType: type) ?? ""
        guard WidgetShortcuts.eligibleKeys.contains(key) else {
            log("CUBBY-ROUTE drop " + (key.isEmpty ? "-" : String(key.prefix(40))))
            return false
        }
        pending = key
        openPending(web: web, later: later)
        return true
    }

    /// Opens the held key, if any. With no web view yet the key goes back in the slot and `later` retries, at most
    /// maxTries in all; then it is dropped, so a tap can never fire long after it was made.
    static func openPending(attempt: Int = 1, web: @escaping () -> WebRunner, later: @escaping (@escaping () -> Void) -> Void) {
        guard let key = take() else { return }
        open(key: key, web: web())
        guard pending == key else { return }
        if attempt < maxTries {
            later { openPending(attempt: attempt + 1, web: web, later: later) }
        } else {
            pending = nil
            log("CUBBY-ROUTE drop " + key)
        }
    }

    /// Validates the key, rebuilds the URL from the generated table, tries the running page, else loads it once.
    /// With no web view yet the key is held again (pending) and nothing runs.
    @discardableResult
    static func open(key: String, web: WebRunner) -> Bool {
        guard WidgetShortcuts.eligibleKeys.contains(key), let url = WidgetShortcuts.url(forKey: key) else {
            log("CUBBY-ROUTE drop " + (key.isEmpty ? "-" : String(key.prefix(40))))
            return false
        }
        guard web.ready else {
            pending = key   // put back: a tap is never spent on a page that is not there
            log("CUBBY-ROUTE wait " + key)
            return true
        }
        web.run(jsCall(url.absoluteString)) { answer in
            if isOne(answer) {
                log("CUBBY-ROUTE warm " + key)
            } else {
                log("CUBBY-ROUTE load " + key)
                web.load(url)
            }
        }
        return true
    }

    /// Routed iff the page answered the number 1 (not true, not "1").
    static func isOne(_ answer: Any?) -> Bool {
        guard let n = answer as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return false }
        return n.doubleValue == 1
    }
}
