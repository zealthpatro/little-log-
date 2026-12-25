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

    // ---- the widget slot: a small widget's tap (its widgetURL), with the same hold, take and retry rules ----------
    // SceneDelegate hands every incoming URL context here first. A widget link (https://little-cubby.com/app/ with
    // from=widget) is never forwarded to Capacitor: it is rebuilt by WidgetLink from a validated baby id and opened
    // warm (window.cubbyOpenLink) or by ONE load. Anything else answers false and goes on exactly as before.

    /// go is nil for the widget's body; a button's tap carries the sheet to open.
    struct WidgetTap: Equatable {
        let baby: String?
        var go: String? = nil
        /// A month day's tap: that baby's month card.
        var months: Int? = nil
    }

    /// A cold launch's widget tap, held until the scene is active. Main thread only.
    static var pendingWidget: WidgetTap?

    /// Cold: true when url is a widget tap (held, or dropped and logged when its baby id is bad); false when it is not
    /// a widget link at all, so the caller forwards it as before.
    @discardableResult
    static func holdWidget(_ url: URL) -> Bool {
        switch WidgetLink.incoming(url) {
        case .notWidget:
            return false
        case .drop:
            log("CUBBY-ROUTE drop widget")
            return true
        case .open(let baby):
            pendingWidget = WidgetTap(baby: baby)
            return true
        case .monthCard(let baby, let months):
            pendingWidget = WidgetTap(baby: baby, months: months)
            return true
        }
    }

    /// The held widget tap, once: the slot is emptied before anything runs.
    static func takeWidget() -> WidgetTap? {
        let t = pendingWidget
        pendingWidget = nil
        return t
    }

    /// Warm: the app was running. Held, then opened as a cold one is. False (nothing held) for a non-widget URL.
    @discardableResult
    static func tapWidget(_ url: URL, web: @escaping () -> WebRunner, later: @escaping (@escaping () -> Void) -> Void) -> Bool {
        guard holdWidget(url) else { return false }
        openPendingWidget(web: web, later: later)
        return true
    }

    /// Opens the held widget tap, if any; with no web view yet it is held again and retried, maxTries in all.
    static func openPendingWidget(attempt: Int = 1, web: @escaping () -> WebRunner, later: @escaping (@escaping () -> Void) -> Void) {
        guard let t = takeWidget() else { return }
        openWidget(t, web: web())
        guard pendingWidget == t else { return }
        if attempt < maxTries {
            later { openPendingWidget(attempt: attempt + 1, web: web, later: later) }
        } else {
            pendingWidget = nil
            log("CUBBY-ROUTE drop widget")
        }
    }

    /// Rebuilds the link from the tap's baby id, tries the running page, else loads it once.
    @discardableResult
    static func openWidget(_ t: WidgetTap, web: WebRunner) -> Bool {
        let built = t.months.map { WidgetLink.monthCard(baby: t.baby ?? "", months: $0) } ?? WidgetLink.url(baby: t.baby, go: t.go)
        guard let url = built else {
            log("CUBBY-ROUTE drop widget")
            return false
        }
        guard web.ready else {
            pendingWidget = t   // put back: a tap is never spent on a page that is not there
            log("CUBBY-ROUTE wait widget")
            return true
        }
        web.run(jsCall(url.absoluteString)) { answer in
            if isOne(answer) {
                log("CUBBY-ROUTE warm widget")
            } else {
                log("CUBBY-ROUTE load widget")
                web.load(url)
            }
        }
        return true
    }

    // ---- a small widget's button: CubbyOpenIntent (GeneratedOpenIntent.swift), which iOS runs in the APP's process
    // because it opens the app. It opens a sheet and writes nothing.

    /// The app's web view, set once the bridge view controller has one (CubbyPlugins). nil before that: a cold tap is
    /// then held in the widget slot, and sceneDidBecomeActive opens it.
    static var buttonHost: (() -> WebRunner)?
    static var buttonLater: (@escaping () -> Void) -> Void = { DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: $0) }

    /// Main thread only. False, and nothing held, for a key no button has or a bad baby id.
    @discardableResult
    static func button(key: String, baby: String?) -> Bool {
        // "sleepfix" is not a button of its own: the Sleep button of a long sleep asks for the correction sheet.
        let go = key == "sleepfix" ? key : WActions.all.first(where: { $0.key == key && $0.places.contains("small") })?.go
        guard let target = go, baby.map(WidgetLink.isBabyId) ?? true else {
            log("CUBBY-ROUTE drop button")
            return false
        }
        pendingWidget = WidgetTap(baby: baby, go: target)
        if let host = buttonHost { openPendingWidget(web: host, later: buttonLater) }
        return true
    }

    /// Routed iff the page answered the number 1 (not true, not "1").
    static func isOne(_ answer: Any?) -> Bool {
        guard let n = answer as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return false }
        return n.doubleValue == 1
    }
}
