import XCTest

final class RouterTests: XCTestCase {
    private var lines: [String] = []

    override func setUp() {
        super.setUp()
        lines = []
        OpenRouter.pending = nil
        OpenRouter.log = { [unowned self] in self.lines.append($0) }
    }

    func testJsCallEscapes() {
        let nasty = "a\"b\\c\u{2028}d\u{2029}e</script>f"
        let js = OpenRouter.jsCall(nasty)
        XCTAssertTrue(js.hasPrefix("(typeof window.cubbyOpenLink==='function')?(window.cubbyOpenLink(\""))
        XCTAssertTrue(js.hasSuffix("\"),1):0"))
        XCTAssertFalse(js.contains("\u{2028}")); XCTAssertFalse(js.contains("\u{2029}"))
        XCTAssertFalse(js.contains("</script>"))
        XCTAssertTrue(js.contains("a\\\"b\\\\c\\u2028d\\u2029e<\\/script>f"), js)
        // The literal decodes back to exactly the input.
        let lit = OpenRouter.jsonString(nasty)
        let back = try? JSONSerialization.jsonObject(with: ("[" + lit + "]").data(using: .utf8)!) as? [String]
        XCTAssertEqual(back, [nasty])
    }

    func testAWarmAnswerOfOneLoadsNothing() {
        let web = FakeWeb(answer: 1)
        XCTAssertTrue(OpenRouter.open(key: "feed", web: web))
        XCTAssertEqual(web.runs, [OpenRouter.jsCall("https://little-cubby.com/app/?go=feed&from=shortcut")])
        XCTAssertEqual(web.loads, [])
        XCTAssertEqual(lines, ["CUBBY-ROUTE warm feed"])
    }

    func testAnyOtherAnswerLoadsTheRebuiltURLOnce() {
        let answers: [Any?] = [0, nil, true, "1", 2]
        for a in answers {
            lines = []
            let web = FakeWeb(answer: a)
            XCTAssertTrue(OpenRouter.open(key: "feed", web: web))
            XCTAssertEqual(web.loads.map(\.absoluteString), ["https://little-cubby.com/app/?go=feed&from=shortcut"], "\(String(describing: a))")
            XCTAssertEqual(lines, ["CUBBY-ROUTE load feed"])
        }
    }

    func testAWarmTapByType() {
        let web = FakeWeb(answer: 0)
        var scheduled = 0
        XCTAssertTrue(OpenRouter.tap(type: "go-sleep", web: { web }, later: { _ in scheduled += 1 }))
        XCTAssertEqual(web.loads.map(\.absoluteString), ["https://little-cubby.com/app/?go=sleep&from=shortcut"])
        XCTAssertNil(OpenRouter.pending)
        XCTAssertEqual(scheduled, 0)
        for bad in ["sleep", "go-", "go-measure", "com.littlecubby.app.quick.feed", "go-feed&mode=signIn"] {
            let w = FakeWeb(answer: 0)
            XCTAssertFalse(OpenRouter.tap(type: bad, web: { w }, later: { _ in scheduled += 1 }), bad)
            XCTAssertTrue(w.runs.isEmpty && w.loads.isEmpty, bad)
            XCTAssertNil(OpenRouter.pending, bad)
        }
        XCTAssertEqual(scheduled, 0)
    }

    // A cold tap that finds no web view yet is not spent: the key goes back in the slot, and the retry with a web
    // view loads exactly once.
    func testNoWebViewYetKeepsTheKeyAndTheRetryLoadsOnce() {
        let none = FakeWeb(answer: 0, ready: false), real = FakeWeb(answer: 0)
        var current = none
        var retries: [() -> Void] = []
        OpenRouter.hold(type: "go-feed")
        OpenRouter.openPending(web: { current }, later: { retries.append($0) })
        XCTAssertTrue(none.runs.isEmpty && none.loads.isEmpty)
        XCTAssertEqual(OpenRouter.pending, "feed")
        XCTAssertEqual(lines, ["CUBBY-ROUTE wait feed"])
        XCTAssertEqual(retries.count, 1)
        current = real
        retries.removeFirst()()
        XCTAssertEqual(real.loads.map(\.absoluteString), ["https://little-cubby.com/app/?go=feed&from=shortcut"])
        XCTAssertNil(OpenRouter.pending)
        XCTAssertEqual(retries.count, 0)
        XCTAssertEqual(lines, ["CUBBY-ROUTE wait feed", "CUBBY-ROUTE load feed"])
    }

    func testAKeyWithNoWebViewIsDroppedAfterThreeTries() {
        let none = FakeWeb(answer: 0, ready: false)
        var retries: [() -> Void] = []
        OpenRouter.hold(type: "go-diaper")
        OpenRouter.openPending(web: { none }, later: { retries.append($0) })
        var ran = 0
        while !retries.isEmpty && ran < 10 { retries.removeFirst()(); ran += 1 }   // bounded: a retry that never stops fails, not hangs
        XCTAssertEqual(ran, OpenRouter.maxTries - 1)
        XCTAssertTrue(retries.isEmpty)
        XCTAssertNil(OpenRouter.pending)
        XCTAssertEqual(lines, ["CUBBY-ROUTE wait diaper", "CUBBY-ROUTE wait diaper", "CUBBY-ROUTE wait diaper", "CUBBY-ROUTE drop diaper"])
        XCTAssertTrue(none.loads.isEmpty)
        // A later activation with a page finds nothing to open: an old tap never fires late.
        let real = FakeWeb(answer: 0)
        OpenRouter.openPending(web: { real }, later: { _ in XCTFail("nothing to retry") })
        XCTAssertTrue(real.loads.isEmpty && real.runs.isEmpty)
    }

    // The two base items open the app the same way as the baby ones, signed in or not (the web app shows sign-in).
    func testTheBaseItemsOpenTheirOwnScreens() {
        for k in ["note", "health"] {
            let web = FakeWeb(answer: 0)
            XCTAssertTrue(OpenRouter.tap(type: "go-" + k, web: { web }, later: { _ in XCTFail("nothing to retry") }), k)
            XCTAssertEqual(web.loads.map(\.absoluteString), ["https://little-cubby.com/app/?go=" + k + "&from=shortcut"])
        }
    }

    func testTakeReturnsTheKeyOnce() {
        OpenRouter.hold(type: "go-feed")
        XCTAssertEqual(OpenRouter.take(), "feed")
        XCTAssertNil(OpenRouter.take())
        OpenRouter.hold(type: "not-a-shortcut")
        XCTAssertNil(OpenRouter.take())
    }

    func testBadKeysReachNeitherRunNorLoad() {
        for bad in ["nope", "", "feed&from=widget", "feed&mode=signIn", "feed?oobCode=x", "https://little-cubby.com/app/?go=feed",
                    "measure", "pump"] {
            lines = []
            let web = FakeWeb(answer: 0)
            XCTAssertFalse(OpenRouter.open(key: bad, web: web), bad)
            XCTAssertTrue(web.runs.isEmpty, bad)
            XCTAssertTrue(web.loads.isEmpty, bad)
            XCTAssertEqual(lines.count, 1, bad)
            XCTAssertTrue(lines.first?.hasPrefix("CUBBY-ROUTE drop ") ?? false, bad)
        }
    }

    // Every URL either path can hand the page is one the generated table builds: no sign-in link can be among them.
    func testEveryRoutedURLIsARebuiltOne() {
        for k in WidgetShortcuts.eligibleKeys {
            let web = FakeWeb(answer: 0)
            OpenRouter.open(key: k, web: web)
            let u = web.loads.first?.absoluteString ?? ""
            XCTAssertEqual(u, "https://little-cubby.com/app/?go=" + k + "&from=shortcut")
            XCTAssertFalse(u.contains("oobCode") || u.contains("mode=signIn"))
        }
    }
}
