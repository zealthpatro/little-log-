import XCTest
import UIKit

final class PluginTests: XCTestCase {
    private var keysOf: [String] { WidgetStore.Key.allCases.map(\.rawValue) }

    // ---- WidgetShortcuts ----------------------------------------------------------------------------------------

    func testBabyItemsAreTheLongTitlesInOrderThenAddANote() {
        let s = WidgetShortcuts.items(for: ["feed", "sleep", "diaper"], state: "ok")
        XCTAssertEqual(s.map(\.type), babyMenu)
        XCTAssertEqual(s.map(\.title), ["Log a feed", "Log sleep", "Log a nappy", "Add a note"])
        XCTAssertEqual(s.map(\.title), ["shortcut.feed", "shortcut.sleep", "shortcut.diaper", "shortcut.note"].map { WCopy.text($0)! })
        XCTAssertEqual(WidgetShortcuts.items(for: ["diaper", "feed"], state: "ok").map(\.type), ["go-diaper", "go-feed", "go-note"])
    }

    func testTheBaseItemsAreAddANoteAndAddAHealthLog() {
        let base = WidgetShortcuts.baseItems
        XCTAssertEqual(base.map(\.type), baseMenu)
        XCTAssertEqual(base.map(\.title), ["Add a note", "Add a health log"])
        // Nothing to ask for, or nothing the app may show: the base items, never an empty menu and never a baby item.
        for (state, keys) in [("signedOut", []), ("signedOut", ["feed"]), ("quiet", []), ("quiet", ["feed", "sleep"]), ("loss", ["feed"]),
                              ("ok", []), ("ok", ["kicks", "symptom", "measure"])] as [(String, [String])] {
            XCTAssertEqual(WidgetShortcuts.items(for: keys, state: state), base, state + " " + keys.joined(separator: ","))
        }
    }

    // Founder: every item carries an icon, one per key, each one that exists: SF Symbols, and the app's own nappy (14 Dec).
    func testEveryItemHasItsIcon() {
        let want: [String: ShortcutIcon] = ["feed": .symbol("drop.fill"), "sleep": .symbol("moon.zzz"), "diaper": .image("CubbyNappy"),
                                            "note": .symbol("square.and.pencil"), "health": .symbol("heart.text.square")]
        XCTAssertEqual(Set(WidgetShortcuts.eligibleKeys), Set(want.keys))
        for k in WidgetShortcuts.eligibleKeys {
            XCTAssertEqual(WMenu.icon(k), want[k], k)
            XCTAssertEqual(WidgetShortcuts.item(k)?.icon, want[k], k)
            switch WMenu.icon(k) {
            case .symbol(let name): XCTAssertNotNil(UIImage(systemName: name), "no SF Symbol named \(name)")
            case .image(let name):
                let image = UIImage(named: name, in: Bundle(for: PluginTests.self), compatibleWith: nil)
                XCTAssertEqual(image?.size, CGSize(width: 35, height: 35), "\(name) is in the catalog, at the quick action size")
                XCTAssertEqual(image?.renderingMode, .alwaysTemplate, "\(name) takes the menu's colour")
            case nil: XCTFail("no icon for \(k)")
            }
        }
        XCTAssertNil(WidgetShortcuts.item("pump"), "a key with no long title or symbol is never an item")
        // What the system is handed carries the icon.
        for item in WidgetShortcuts.items(for: ["feed", "sleep", "diaper"], state: "ok") + WidgetShortcuts.baseItems {
            let system = item.system
            XCTAssertEqual(system.type, item.type)
            XCTAssertEqual(system.localizedTitle, item.title)
            XCTAssertNotNil(system.icon, item.type)
        }
    }

    // Founder: never a bare "Measure". A key with no long title in the copy file never reaches the menu.
    func testAKeyWithNoLongTitleIsSkipped() {
        let s = WidgetShortcuts.items(for: ["feed", "sleep", "diaper", "measure", "activity"], state: "ok")
        XCTAssertEqual(s.map(\.type), babyMenu)
        for k in ["pump", "measure", "activity", "milestone"] {
            XCTAssertEqual(WidgetShortcuts.items(for: [k], state: "ok"), WidgetShortcuts.baseItems, k)
        }
        for item in s { XCTAssertFalse(WActions.all.map(\.label).contains(item.title), item.title) }
    }

    func testUnknownPregnancyHealthVoiceAndDuplicatesAreSkipped() {
        XCTAssertEqual(WidgetShortcuts.items(for: ["kicks", "voice", "health", "note", "nope", "feed", "feed"], state: "ok").map(\.type),
                       ["go-feed", "go-note"])
    }

    func testTheCapIsFourWithAddANoteLast() {
        XCTAssertEqual(WidgetShortcuts.menuMax, 4)
        XCTAssertEqual(WidgetShortcuts.cap, 4)
        XCTAssertEqual(WidgetShortcuts.items(for: ["nope", "feed", "feed", "sleep", "diaper"], state: "ok").map(\.type), babyMenu)
        // With more eligible keys than the cap (a later copy file), the menu still stops at four, the note among them.
        let five = ["a", "b", "c", "d", "e"]
        let item: (String) -> ShortcutItem? = { ShortcutItem(type: "go-" + $0, title: $0.uppercased(), icon: .symbol("x")) }
        let capped = WidgetShortcuts.items(for: five, state: "ok", eligible: five, cap: WidgetShortcuts.cap, item: item)
        XCTAssertEqual(capped.map(\.type), ["go-a", "go-b", "go-c", "go-note"])
        let skipFirst = WidgetShortcuts.items(for: ["x", "a", "a", "b", "c", "d"], state: "ok", eligible: five, cap: WidgetShortcuts.cap, item: item)
        XCTAssertEqual(skipFirst.map(\.type), ["go-a", "go-b", "go-c", "go-note"])
    }

    func testTheOnlyURLBuilder() {
        XCTAssertEqual(WidgetShortcuts.url(forKey: "feed")?.absoluteString, "https://little-cubby.com/app/?go=feed&from=shortcut")
        XCTAssertEqual(WidgetShortcuts.url(forKey: "diaper")?.absoluteString, "https://little-cubby.com/app/?go=diaper&from=shortcut")
        XCTAssertEqual(WidgetShortcuts.url(forKey: "note")?.absoluteString, "https://little-cubby.com/app/?go=note&from=shortcut")
        XCTAssertEqual(WidgetShortcuts.url(forKey: "health")?.absoluteString, "https://little-cubby.com/app/?go=health&from=shortcut")
        for bad in ["nope", "", "feed&mode=signIn", "measure", "pump", "kicks"] {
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
        XCTAssertEqual(sink.current(), babyMenu)
        XCTAssertEqual(reloads, 1)
        // A pregnancy (or loss) snapshot sends [] and the menu goes back to the base items.
        XCTAssertEqual(b.setSnapshot(v: 1, json: snap("ok", []), owner: ownerA)["ok"] as? Bool, true)
        XCTAssertEqual(sink.current(), baseMenu)
    }

    func testAQuietOrSignedOutSnapshotHasOnlyTheBaseItemsWhateverItsList() {
        for state in ["quiet", "signedOut"] {
            let sink = CountingSink(babyMenu)
            let b = WidgetBridge(store: WidgetStore(defaults: freshDefaults()), sink: sink, container: { nil }, reload: {})
            XCTAssertEqual(b.setSnapshot(v: 1, json: snap(state, ["feed"]), owner: ownerA)["ok"] as? Bool, true, state)
            XCTAssertEqual(sink.current(), baseMenu, state)
        }
    }

    func testARefusedWriteLeavesTheMenuAlone() {
        let sink = CountingSink(["go-feed"])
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

    // Every launch: the plugin's load() reconciles, so the base items are there before the app has ever signed in.
    func testEveryLaunchSetsTheBaseItems() {
        for (what, store) in [("a fresh install", WidgetStore(defaults: freshDefaults()) as GlassStore?), ("no store, no App Group", nil)] {
            let sink = CountingSink()
            WidgetBridge(store: store, sink: sink, container: { nil }, reload: {}).reconcile()
            XCTAssertEqual(sink.current(), baseMenu, what)
            XCTAssertEqual(sink.items.map(\.title), ["Add a note", "Add a health log"], what)
            XCTAssertFalse(sink.items.contains { $0.icon == .symbol("") || $0.icon == .image("") }, what)
        }
    }

    // Row 1: keys gone (a kill between a clear's halves, or wiped) but baby items left: load() puts the base items back.
    func testReconcilePutsBackTheBaseItemsWithNoFamilyBehindTheMenu() {
        let d = freshDefaults(), sink = CountingSink()
        let b = WidgetBridge(store: WidgetStore(defaults: d), sink: sink, container: { nil }, reload: {})
        _ = b.setSnapshot(v: 1, json: snap("ok", ["feed", "sleep"]), owner: ownerA)
        b.reconcile()
        XCTAssertEqual(sink.current(), ["go-feed", "go-sleep", "go-note"], "a held family keeps its menu")
        // An older build's three items (no note) are brought up to date from what is held.
        sink.items = CountingSink(["go-feed", "go-sleep", "go-diaper"]).items
        b.reconcile()
        XCTAssertEqual(sink.current(), ["go-feed", "go-sleep", "go-note"])
        WidgetStore(defaults: d).clearAll()
        b.reconcile()
        XCTAssertEqual(sink.current(), baseMenu)
        let signedOut = CountingSink(babyMenu)
        let d2 = freshDefaults(); d2.set(snap("signedOut"), forKey: "appSnapshot")
        WidgetBridge(store: WidgetStore(defaults: d2), sink: signedOut, container: { nil }, reload: {}).reconcile()
        XCTAssertEqual(signedOut.current(), baseMenu)
        let unreadable = CountingSink(babyMenu)
        let d3 = freshDefaults(); d3.set("{", forKey: "appSnapshot")
        WidgetBridge(store: WidgetStore(defaults: d3), sink: unreadable, container: { nil }, reload: {}).reconcile()
        XCTAssertEqual(unreadable.current(), baseMenu)
    }

    // Row 2: clear() drops the baby items BEFORE the store, and drops them even when the store does nothing.
    func testClearDropsTheBabyItemsFirst() {
        let d = freshDefaults(), store = WidgetStore(defaults: d), sink = CountingSink()
        var reloads = 0
        let b = WidgetBridge(store: store, sink: sink, container: { nil }, reload: { reloads += 1 })
        _ = b.setSnapshot(v: 1, json: snap("ok", ["feed"]), owner: ownerA)
        var heldWhenDropped: Bool?
        sink.onSet = { items in if items == WidgetShortcuts.baseItems { heldWhenDropped = store.glass().held } }
        let r = b.clear()
        XCTAssertEqual(heldWhenDropped, true, "the baby items were dropped while the snapshot was still stored")
        XCTAssertEqual(sink.current(), baseMenu)
        XCTAssertEqual(r["ok"] as? Bool, true)
        XCTAssertEqual((r["glass"] as? [String: Any])?["held"] as? Bool, false)
        XCTAssertTrue((r["glass"] as? [String: Any])?["owner"] is NSNull)
        for k in keysOf { XCTAssertNil(d.object(forKey: k), k) }
        XCTAssertEqual(reloads, 2)
        let stuckSink = CountingSink(babyMenu)
        _ = WidgetBridge(store: StuckStore(), sink: stuckSink, container: { nil }, reload: {}).clear()
        XCTAssertEqual(stuckSink.current(), baseMenu)
    }

    // Row 3: no store (no App Group in this process).
    func testNoStore() {
        let sink = CountingSink(babyMenu)
        let b = WidgetBridge(store: nil, sink: sink, container: { nil }, reload: {})
        XCTAssertEqual(b.glass()["held"] as? Bool, false)
        XCTAssertTrue(b.glass()["owner"] is NSNull)
        XCTAssertEqual(b.setSnapshot(v: 1, json: snap("ok", ["feed"]), owner: ownerA)["ok"] as? Bool, false)
        XCTAssertEqual(sink.sets, 0)
        XCTAssertEqual(b.clear()["ok"] as? Bool, true)
        XCTAssertEqual(sink.current(), baseMenu)
    }
}
