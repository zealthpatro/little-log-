import XCTest

final class PluginTests: XCTestCase {
    private var keysOf: [String] { WidgetStore.Key.allCases.map(\.rawValue) }

    // ---- WidgetShortcuts ----------------------------------------------------------------------------------------

    func testShortcutsAreTheLongTitlesInOrderWithGoTypes() {
        let s = WidgetShortcuts.items(for: ["feed", "sleep", "diaper"], state: "ok")
        XCTAssertEqual(s.map(\.type), ["go-feed", "go-sleep", "go-diaper"])
        XCTAssertEqual(s.map(\.title), ["shortcut.feed", "shortcut.sleep", "shortcut.diaper"].map { WCopy.text($0)! })
        XCTAssertEqual(WidgetShortcuts.items(for: ["diaper", "feed"], state: "ok").map(\.type), ["go-diaper", "go-feed"])
    }

    // Founder: never a bare "Measure". A key with no long title in the copy file never reaches the menu.
    func testAKeyWithNoLongTitleIsSkipped() {
        let s = WidgetShortcuts.items(for: ["feed", "sleep", "diaper", "measure", "activity"], state: "ok")
        XCTAssertEqual(s.map(\.type), ["go-feed", "go-sleep", "go-diaper"])
        for k in ["pump", "measure", "activity", "milestone"] {
            XCTAssertTrue(WidgetShortcuts.items(for: [k], state: "ok").isEmpty, k)
        }
        for item in s { XCTAssertFalse(WActions.all.map(\.label).contains(item.title), item.title) }
    }

    func testUnknownPregnancyHealthVoiceAndDuplicatesAreSkipped() {
        XCTAssertEqual(WidgetShortcuts.items(for: ["kicks", "voice", "health", "nope", "feed", "feed"], state: "ok").map(\.type), ["go-feed"])
    }

    func testTheCapIsThreeAndCountsAfterTheSkip() {
        XCTAssertEqual(WidgetShortcuts.cap, 3)
        XCTAssertEqual(WidgetShortcuts.items(for: ["nope", "feed", "feed", "sleep", "diaper"], state: "ok").map(\.type),
                       ["go-feed", "go-sleep", "go-diaper"])
        // With more eligible keys than the cap (a later copy file), the menu still stops at three.
        let five = ["a", "b", "c", "d", "e"]
        let capped = WidgetShortcuts.items(for: five, state: "ok", eligible: five, cap: WidgetShortcuts.cap, title: { $0.uppercased() })
        XCTAssertEqual(capped.map(\.type), ["go-a", "go-b", "go-c"])
        let skipFirst = WidgetShortcuts.items(for: ["x", "a", "a", "b", "c", "d"], state: "ok", eligible: five, cap: WidgetShortcuts.cap, title: { $0 })
        XCTAssertEqual(skipFirst.map(\.type), ["go-a", "go-b", "go-c"])
    }

    func testOnlyAnOkStateGetsAMenu() {
        XCTAssertTrue(WidgetShortcuts.items(for: ["feed"], state: "quiet").isEmpty)
        XCTAssertTrue(WidgetShortcuts.items(for: ["feed"], state: "signedOut").isEmpty)
        XCTAssertTrue(WidgetShortcuts.items(for: ["feed"], state: "loss").isEmpty)
        XCTAssertEqual(WidgetShortcuts.items(for: ["feed"], state: "ok").count, 1)
    }

    func testTheOnlyURLBuilder() {
        XCTAssertEqual(WidgetShortcuts.url(forKey: "feed")?.absoluteString, "https://little-cubby.com/app/?go=feed&from=shortcut")
        XCTAssertEqual(WidgetShortcuts.url(forKey: "diaper")?.absoluteString, "https://little-cubby.com/app/?go=diaper&from=shortcut")
        for bad in ["nope", "", "feed&mode=signIn", "measure", "health", "kicks"] {
            XCTAssertNil(WidgetShortcuts.url(forKey: bad), bad)
        }
    }

    // ---- WidgetStore ----------------------------------------------------------------------------------------------

    func testWriteAppRefusesAndWritesNothing() {
        let cases: [(Int, String, String?, String)] = [
            (99, snap("ok", v: 99), ownerA, "a version this binary does not read"),
            (1, "{", ownerA, "bad JSON"),
            (1, "[1]", ownerA, "not an object"),
            (1, snap("ok", v: 2), ownerA, "v mismatch"),
            (1, "{\"v\":1,\"shortcuts\":[]}", ownerA, "no state"),
            (1, "{\"v\":1,\"state\":\"ok\"}", ownerA, "no shortcuts"),
            (1, "{\"v\":1,\"state\":\"ok\",\"shortcuts\":[1]}", ownerA, "a non-string shortcut"),
            (1, "{\"v\":true,\"state\":\"ok\",\"shortcuts\":[]}", ownerA, "v is a boolean"),
            (1, snap("ok"), nil, "ok with no owner"),
            (1, snap("quiet"), nil, "quiet with no owner"),
            (1, snap("ok"), "o1.0123456789ABCDEF", "an uppercase owner"),
            (1, snap("ok"), "o1.0123456789abcdeg", "a non-hex owner"),
            (1, snap("ok"), "o1.0123456789abcde", "a short owner"),
            (1, snap("ok"), "o2.0123456789abcdef", "a wrong prefix"),
            (1, snap("quiet"), "uid-of-a-parent", "a raw id"),
        ]
        for (v, json, owner, why) in cases {
            let d = freshDefaults()
            XCTAssertFalse(WidgetStore(defaults: d).writeApp(v: v, json: json, owner: owner), why)
            for k in keysOf { XCTAssertNil(d.object(forKey: k), why + ": " + k) }
        }
    }

    func testWriteAppStoresBytesAndOwner() {
        let d = freshDefaults(), s = WidgetStore(defaults: d)
        let json = "{\"v\":1, \"state\":\"ok\",\"shortcuts\":[\"feed\"],\"extra\":{}}"
        XCTAssertTrue(s.writeApp(v: 1, json: json, owner: ownerA))
        XCTAssertEqual(d.string(forKey: "appSnapshot"), json)
        XCTAssertEqual(d.string(forKey: "appOwner"), ownerA)
    }

    func testSignedOutStoresNoOwner() {
        let d = freshDefaults(), s = WidgetStore(defaults: d)
        XCTAssertTrue(s.writeApp(v: 1, json: snap("ok", ["feed"]), owner: ownerA))
        XCTAssertTrue(s.writeApp(v: 1, json: snap("signedOut"), owner: ownerA))
        XCTAssertNil(d.object(forKey: "appOwner"))
        XCTAssertNotNil(d.string(forKey: "appSnapshot"))
    }

    func testGlass() {
        let d = freshDefaults(), s = WidgetStore(defaults: d)
        XCTAssertFalse(s.glass().held); XCTAssertNil(s.glass().owner)
        XCTAssertTrue(s.writeApp(v: 1, json: snap("ok", ["feed"]), owner: ownerA))
        XCTAssertTrue(s.glass().held); XCTAssertEqual(s.glass().owner, ownerA)
        XCTAssertTrue(s.writeApp(v: 1, json: snap("signedOut"), owner: nil))
        XCTAssertFalse(s.glass().held); XCTAssertNil(s.glass().owner)
        d.set("{", forKey: "appSnapshot")
        XCTAssertTrue(s.glass().held, "an unreadable snapshot counts as held"); XCTAssertNil(s.glass().owner)
    }

    func testClearAllRemovesAllSix() {
        let d = freshDefaults(), s = WidgetStore(defaults: d)
        XCTAssertTrue(s.writeApp(v: 1, json: snap("ok", ["feed"]), owner: ownerA))
        d.set("{}", forKey: "napState"); d.set("{}", forKey: "pullSnapshot")
        d.set(1.0, forKey: "pokedAt"); d.set(2.0, forKey: "pullTriedAt")
        d.set("keep", forKey: "unrelated")
        XCTAssertEqual(keysOf.sorted(), ["appOwner", "appSnapshot", "napState", "pokedAt", "pullSnapshot", "pullTriedAt"])
        for k in keysOf { XCTAssertNotNil(d.object(forKey: k), k) }
        s.clearAll()
        for k in keysOf { XCTAssertNil(d.object(forKey: k), k) }
        XCTAssertEqual(d.string(forKey: "unrelated"), "keep")
    }

    func testBackupFenceMarksTheDirectory() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("fence-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try BackupFence.exclude(dir)
        XCTAssertEqual(try dir.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
    }

    // ---- WidgetBridge ---------------------------------------------------------------------------------------------

    func testSetSnapshotWritesSetsTheMenuAndReloads() {
        let d = freshDefaults(), sink = CountingSink()
        var reloads = 0
        let b = WidgetBridge(store: WidgetStore(defaults: d), sink: sink, container: { nil }, reload: { reloads += 1 })
        let r = b.setSnapshot(v: 1, json: snap("ok", ["nope", "feed", "measure", "sleep", "diaper", "pump"]), owner: ownerA)
        XCTAssertEqual(r["ok"] as? Bool, true)
        XCTAssertEqual((r["glass"] as? [String: Any])?["held"] as? Bool, true)
        XCTAssertEqual((r["glass"] as? [String: Any])?["owner"] as? String, ownerA)
        XCTAssertEqual(sink.current(), ["go-feed", "go-sleep", "go-diaper"])
        XCTAssertEqual(reloads, 1)
        // A pregnancy (or loss) snapshot sends [] and empties the menu.
        XCTAssertEqual(b.setSnapshot(v: 1, json: snap("ok", []), owner: ownerA)["ok"] as? Bool, true)
        XCTAssertEqual(sink.current(), [])
    }

    func testAQuietOrSignedOutSnapshotEmptiesTheMenuWhateverItsList() {
        for state in ["quiet", "signedOut"] {
            let sink = CountingSink([("go-feed", "x")])
            let b = WidgetBridge(store: WidgetStore(defaults: freshDefaults()), sink: sink, container: { nil }, reload: {})
            XCTAssertEqual(b.setSnapshot(v: 1, json: snap(state, ["feed"]), owner: ownerA)["ok"] as? Bool, true, state)
            XCTAssertEqual(sink.current(), [], state)
        }
    }

    func testARefusedWriteLeavesTheMenuAlone() {
        let sink = CountingSink([("go-feed", "x")])
        let b = WidgetBridge(store: WidgetStore(defaults: freshDefaults()), sink: sink, container: { nil }, reload: {})
        let r = b.setSnapshot(v: 1, json: snap("ok", []), owner: nil)
        XCTAssertEqual(r["ok"] as? Bool, false)
        XCTAssertEqual(sink.sets, 0)
        XCTAssertEqual(sink.current(), ["go-feed"])
    }

    func testSetSnapshotFencesTheContainer() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("group-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        XCTAssertNotEqual(try dir.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        let b = WidgetBridge(store: WidgetStore(defaults: freshDefaults()), sink: CountingSink(), container: { dir }, reload: {})
        XCTAssertEqual(b.setSnapshot(v: 1, json: snap("ok", ["feed"]), owner: ownerA)["ok"] as? Bool, true)
        XCTAssertEqual(try dir.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        let none = WidgetBridge(store: WidgetStore(defaults: freshDefaults()), sink: CountingSink(), container: { nil }, reload: {})
        XCTAssertEqual(none.setSnapshot(v: 1, json: snap("ok", ["feed"]), owner: ownerA)["ok"] as? Bool, true)
    }

    // Row 1: keys gone (a kill between a clear's halves, or wiped) but a menu left: load() empties it.
    func testReconcileEmptiesAMenuWithNoFamilyBehindIt() {
        let d = freshDefaults(), sink = CountingSink()
        let b = WidgetBridge(store: WidgetStore(defaults: d), sink: sink, container: { nil }, reload: {})
        _ = b.setSnapshot(v: 1, json: snap("ok", ["feed", "sleep"]), owner: ownerA)
        b.reconcile()
        XCTAssertEqual(sink.current(), ["go-feed", "go-sleep"], "a held family keeps its menu")
        WidgetStore(defaults: d).clearAll()
        b.reconcile()
        XCTAssertEqual(sink.current(), [])
        let signedOut = CountingSink([("go-feed", "x")])
        let d2 = freshDefaults(); d2.set(snap("signedOut"), forKey: "appSnapshot")
        WidgetBridge(store: WidgetStore(defaults: d2), sink: signedOut, container: { nil }, reload: {}).reconcile()
        XCTAssertEqual(signedOut.current(), [])
    }

    // Row 2: clear() empties the menu BEFORE the store, and empties it even when the store does nothing.
    func testClearEmptiesTheMenuFirst() {
        let d = freshDefaults(), store = WidgetStore(defaults: d), sink = CountingSink()
        var reloads = 0
        let b = WidgetBridge(store: store, sink: sink, container: { nil }, reload: { reloads += 1 })
        _ = b.setSnapshot(v: 1, json: snap("ok", ["feed"]), owner: ownerA)
        var heldWhenEmptied: Bool?
        sink.onSet = { items in if items.isEmpty { heldWhenEmptied = store.glass().held } }
        let r = b.clear()
        XCTAssertEqual(heldWhenEmptied, true, "the menu was emptied while the snapshot was still stored")
        XCTAssertEqual(sink.current(), [])
        XCTAssertEqual(r["ok"] as? Bool, true)
        XCTAssertEqual((r["glass"] as? [String: Any])?["held"] as? Bool, false)
        XCTAssertTrue((r["glass"] as? [String: Any])?["owner"] is NSNull)
        for k in keysOf { XCTAssertNil(d.object(forKey: k), k) }
        XCTAssertEqual(reloads, 2)
        let stuckSink = CountingSink([("go-feed", "x")])
        _ = WidgetBridge(store: StuckStore(), sink: stuckSink, container: { nil }, reload: {}).clear()
        XCTAssertEqual(stuckSink.current(), [])
    }

    // Row 3: no store (no App Group in this process).
    func testNoStore() {
        let sink = CountingSink([("go-feed", "x")])
        let b = WidgetBridge(store: nil, sink: sink, container: { nil }, reload: {})
        XCTAssertEqual(b.glass()["held"] as? Bool, false)
        XCTAssertTrue(b.glass()["owner"] is NSNull)
        XCTAssertEqual(b.setSnapshot(v: 1, json: snap("ok", ["feed"]), owner: ownerA)["ok"] as? Bool, false)
        XCTAssertEqual(sink.sets, 0)
        XCTAssertEqual(b.clear()["ok"] as? Bool, true)
        XCTAssertEqual(sink.current(), [])
    }
}
