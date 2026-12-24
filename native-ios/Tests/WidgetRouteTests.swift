import XCTest

/// A small widget's tap through OpenRouter's widget slot: recognised only as https://little-cubby.com/app/ with
/// from=widget, rebuilt from a validated baby id, opened warm by the page or by one load, never a caller's URL.
final class WidgetRouteTests: XCTestCase {
    private var lines: [String] = []

    override func setUp() {
        super.setUp()
        lines = []
        OpenRouter.pending = nil
        OpenRouter.pendingWidget = nil
        OpenRouter.buttonHost = nil
        OpenRouter.log = { [unowned self] in self.lines.append($0) }
    }

    override func tearDown() {
        OpenRouter.buttonHost = nil
        OpenRouter.pendingWidget = nil
        super.tearDown()
    }

    // ---- a button: CubbyOpenIntent, run in the app's process -------------------------------------------------------

    func testAButtonInARunningAppOpensItsSheetForThatBaby() async throws {
        for (key, baby) in [("sleep", "b1"), ("feed", "b2"), ("diaper", "b1"), ("pump", "b1"), ("activity", "b1"), ("health", "b1")] {
            let web = FakeWeb(answer: 1)
            OpenRouter.buttonHost = { web }
            _ = try await CubbyOpenIntent(action: key, baby: baby).perform()
            let link = "https://little-cubby.com/app/?go=" + key + "&baby=" + baby + "&from=widget"
            await MainActor.run {
                XCTAssertEqual(web.runs, [OpenRouter.jsCall(link)], key)
                XCTAssertEqual(web.loads, [], key)
                XCTAssertNil(OpenRouter.pendingWidget, key)
            }
        }
    }

    func testAColdButtonTapIsHeldUntilTheAppIsReady() {
        XCTAssertTrue(OpenRouter.button(key: "sleep", baby: "b1"), "no web view yet: the app is still starting")
        XCTAssertEqual(OpenRouter.pendingWidget, OpenRouter.WidgetTap(baby: "b1", go: "sleep"))
        let web = FakeWeb(answer: 1)
        OpenRouter.openPendingWidget(web: { web }, later: { _ in XCTFail("no retry") })   // sceneDidBecomeActive
        XCTAssertEqual(web.runs, [OpenRouter.jsCall("https://little-cubby.com/app/?go=sleep&baby=b1&from=widget")])
        XCTAssertNil(OpenRouter.pendingWidget)
    }

    func testAButtonThatIsNoButtonOpensNothing() {
        let web = FakeWeb(answer: 1)
        OpenRouter.buttonHost = { web }
        for (key, baby) in [("voice", "b1"), ("measure", "b1"), ("sleep&go=x", "b1"), ("sleep", "b 1"), ("sleep", "b1&go=x"), ("", nil)] as [(String, String?)] {
            XCTAssertFalse(OpenRouter.button(key: key, baby: baby), key)
        }
        XCTAssertTrue(web.runs.isEmpty && web.loads.isEmpty)
        XCTAssertNil(OpenRouter.pendingWidget)
        XCTAssertNil(WidgetLink.url(baby: "b1", go: "voice"))
        XCTAssertNil(WidgetLink.url(baby: "b 1", go: "feed"))
        XCTAssertEqual(WidgetLink.url(baby: nil, go: "feed")?.absoluteString, "https://little-cubby.com/app/?go=feed&from=widget")
    }

    func testTheLongSleepButtonOpensTheCorrectionSheet() {
        XCTAssertEqual(WidgetLink.url(baby: "b1", go: "sleepfix")?.absoluteString, "https://little-cubby.com/app/?go=sleepfix&baby=b1&from=widget")
        OpenRouter.pendingWidget = nil
        OpenRouter.buttonHost = nil
        XCTAssertTrue(OpenRouter.button(key: "sleepfix", baby: "b1"))
        XCTAssertEqual(OpenRouter.pendingWidget, OpenRouter.WidgetTap(baby: "b1", go: "sleepfix"))
        OpenRouter.pendingWidget = nil
    }

    private func u(_ s: String) -> URL { URL(string: s)! }

    func testIncomingIsRecognisedStrictly() {
        XCTAssertEqual(WidgetLink.incoming(u("https://little-cubby.com/app/?baby=b1&from=widget")), .open(baby: "b1"))
        XCTAssertEqual(WidgetLink.incoming(u("https://little-cubby.com/app/?from=widget")), .open(baby: nil))
        XCTAssertEqual(WidgetLink.incoming(u("https://little-cubby.com/app/?from=widget&baby=b1&go=feed")), .open(baby: "b1"))
        // The month card is the one body link that carries a target: one baby and a month, nothing else.
        XCTAssertEqual(WidgetLink.incoming(u("https://little-cubby.com/app/?go=monthcard&baby=b1&m=3&from=widget")), .monthCard(baby: "b1", months: 3))
        XCTAssertEqual(WidgetLink.incoming(u("https://little-cubby.com/app/?go=monthcard&baby=b1&m=24&from=widget")), .monthCard(baby: "b1", months: 24))
        for s in ["https://little-cubby.com/app/?go=monthcard&baby=both&m=3&from=widget", "https://little-cubby.com/app/?go=monthcard&baby=b1&from=widget",
                  "https://little-cubby.com/app/?go=monthcard&baby=b1&m=0&from=widget", "https://little-cubby.com/app/?go=monthcard&baby=b1&m=601&from=widget",
                  "https://little-cubby.com/app/?go=monthcard&baby=b1&m=x&from=widget", "https://little-cubby.com/app/?go=monthcard&m=3&from=widget"] {
            if case .monthCard = WidgetLink.incoming(u(s)) { XCTFail("a month card needs one real baby and a month 1 to 600: " + s) }
        }
        XCTAssertEqual(WidgetLink.monthCard(baby: "b1", months: 3)?.absoluteString, "https://little-cubby.com/app/?go=monthcard&baby=b1&m=3&from=widget")
        XCTAssertNil(WidgetLink.monthCard(baby: "b 1", months: 3))
        XCTAssertNil(WidgetLink.monthCard(baby: "b1", months: 0))
        // Not ours: Capacitor gets them exactly as before.
        for s in ["https://little-cubby.com/app/?go=feed&from=shortcut", "https://little-cubby.com/app/?baby=b1",
                  "https://evil.example/app/?baby=b1&from=widget", "http://little-cubby.com/app/?from=widget",
                  "https://little-cubby.com/?from=widget", "https://little-cubby.com/app/x?from=widget",
                  "https://little-cubby.com:8443/app/?from=widget", "com.googleusercontent.apps.x:/oauth?from=widget",
                  "https://little-cubby.com/app/?from=widgets", "https://little-cubby.com/app/?mode=signIn&oobCode=x"] {
            XCTAssertEqual(WidgetLink.incoming(u(s)), .notWidget, s)
        }
        // A widget tap with a bad baby: swallowed, never forwarded and never opened.
        for s in ["https://little-cubby.com/app/?baby=b%201&from=widget", "https://little-cubby.com/app/?baby=&from=widget",
                  "https://little-cubby.com/app/?baby=a&baby=b&from=widget", "https://little-cubby.com/app/?baby&from=widget",
                  "https://little-cubby.com/app/?from=widget&from=widget", "https://little-cubby.com/app/?baby=b1%26go%3Dfeed&from=widget"] {
            XCTAssertEqual(WidgetLink.incoming(u(s)), .drop, s)
        }
    }

    func testAWarmTapRoutedByThePageLoadsNothing() {
        let web = FakeWeb(answer: 1)
        XCTAssertTrue(OpenRouter.tapWidget(u("https://little-cubby.com/app/?baby=b1&from=widget"), web: { web }, later: { _ in XCTFail("no retry") }))
        XCTAssertEqual(web.runs, [OpenRouter.jsCall("https://little-cubby.com/app/?baby=b1&from=widget")])
        XCTAssertEqual(web.loads, [])
        XCTAssertNil(OpenRouter.pendingWidget)
        XCTAssertEqual(lines, ["CUBBY-ROUTE warm widget"])
    }

    func testAnyOtherAnswerLoadsTheRebuiltLinkOnce() {
        for a in [0, nil, true, "1", 2] as [Any?] {
            lines = []
            let web = FakeWeb(answer: a)
            XCTAssertTrue(OpenRouter.tapWidget(u("https://little-cubby.com/app/?from=widget"), web: { web }, later: { _ in }))
            XCTAssertEqual(web.loads.map(\.absoluteString), ["https://little-cubby.com/app/?from=widget"], "\(String(describing: a))")
            XCTAssertEqual(lines, ["CUBBY-ROUTE load widget"])
        }
    }

    // The caller's URL is never what runs or loads: extra keys (a sign-in code, a go) are left behind.
    func testNeverLoadsTheCallersURL() {
        let caller = "https://little-cubby.com/app/?oobCode=SECRET&go=feed&baby=b1&from=widget&x=%3Cscript%3E#frag"
        let web = FakeWeb(answer: 0)
        XCTAssertTrue(OpenRouter.tapWidget(u(caller), web: { web }, later: { _ in }))
        XCTAssertEqual(web.loads.map(\.absoluteString), ["https://little-cubby.com/app/?baby=b1&from=widget"])
        XCTAssertEqual(web.runs, [OpenRouter.jsCall("https://little-cubby.com/app/?baby=b1&from=widget")])
        for s in web.runs + web.loads.map(\.absoluteString) {
            XCTAssertFalse(s.contains("SECRET") || s.contains("go=") || s.contains("script") || s.contains("frag"), s)
        }
    }

    func testABadOrForeignLinkReachesNeitherRunNorLoad() {
        let bad = FakeWeb(answer: 0)
        XCTAssertTrue(OpenRouter.tapWidget(u("https://little-cubby.com/app/?baby=b%201&from=widget"), web: { bad }, later: { _ in }))
        XCTAssertTrue(bad.runs.isEmpty && bad.loads.isEmpty)
        XCTAssertNil(OpenRouter.pendingWidget)
        XCTAssertEqual(lines, ["CUBBY-ROUTE drop widget"])
        lines = []
        let other = FakeWeb(answer: 0)
        XCTAssertFalse(OpenRouter.tapWidget(u("https://little-cubby.com/app/?join=1"), web: { other }, later: { _ in }))
        XCTAssertTrue(other.runs.isEmpty && other.loads.isEmpty)
        XCTAssertEqual(lines, [])
        // openWidget itself refuses a bad id however it got there.
        XCTAssertFalse(OpenRouter.openWidget(OpenRouter.WidgetTap(baby: "b1&go=feed"), web: other))
        XCTAssertTrue(other.runs.isEmpty && other.loads.isEmpty)
    }

    // Cold: held at launch, opened once the scene is active; with no web view yet it waits, then loads once.
    func testColdHoldWaitsForTheWebViewThenLoadsOnce() {
        XCTAssertTrue(OpenRouter.holdWidget(u("https://little-cubby.com/app/?baby=b2&from=widget")))
        XCTAssertFalse(OpenRouter.holdWidget(u("https://little-cubby.com/app/?go=feed&from=shortcut")))
        XCTAssertEqual(OpenRouter.pendingWidget, OpenRouter.WidgetTap(baby: "b2"))
        XCTAssertNil(OpenRouter.pending)   // the shortcut slot is untouched
        let none = FakeWeb(answer: 0, ready: false), real = FakeWeb(answer: 0)
        var current = none
        var retries: [() -> Void] = []
        OpenRouter.openPendingWidget(web: { current }, later: { retries.append($0) })
        XCTAssertTrue(none.runs.isEmpty && none.loads.isEmpty)
        XCTAssertEqual(lines, ["CUBBY-ROUTE wait widget"])
        current = real
        retries.removeFirst()()
        XCTAssertEqual(real.loads.map(\.absoluteString), ["https://little-cubby.com/app/?baby=b2&from=widget"])
        XCTAssertNil(OpenRouter.pendingWidget)
        XCTAssertTrue(retries.isEmpty)
        XCTAssertEqual(lines, ["CUBBY-ROUTE wait widget", "CUBBY-ROUTE load widget"])
        // A later activation finds nothing: a tap is opened once.
        let again = FakeWeb(answer: 0)
        OpenRouter.openPendingWidget(web: { again }, later: { _ in XCTFail("nothing to retry") })
        XCTAssertTrue(again.runs.isEmpty && again.loads.isEmpty)
    }

    func testAColdTapWithNoWebViewIsDroppedAfterThreeTries() {
        OpenRouter.holdWidget(u("https://little-cubby.com/app/?from=widget"))
        let none = FakeWeb(answer: 0, ready: false)
        var retries: [() -> Void] = []
        OpenRouter.openPendingWidget(web: { none }, later: { retries.append($0) })
        while !retries.isEmpty { retries.removeFirst()() }
        XCTAssertNil(OpenRouter.pendingWidget)
        XCTAssertEqual(lines, ["CUBBY-ROUTE wait widget", "CUBBY-ROUTE wait widget", "CUBBY-ROUTE wait widget", "CUBBY-ROUTE drop widget"])
        XCTAssertTrue(none.loads.isEmpty)
    }
}
