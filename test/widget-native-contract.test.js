'use strict';
/* The web -> binary contract for the home-screen snapshot (T98, 6 Dec 2026 TestFlight 49.1).
 *
 *   node test/widget-native-contract.test.js        (no browser, no network)
 *
 * 49.1 shipped a binary that refuses every ok or quiet snapshot that comes without an owner tag
 * (WidgetStore.writeApp), while no web code ever made or sent one: every real family write was refused, so a
 * signed-in parent saw a bare widget and a blank long-press menu. The fixtures that proved the binary
 * (DebugFixtures, DEBUG only) passed an owner by hand, so nothing ever ran the two halves together.
 *
 * This test builds REAL snapshots through the web path (app/since-rules.js + app/widget-snapshot.js), sends them
 * through the REAL app/native-bridge.js setSnapshot into a fake CubbyWidget plugin, and runs the exact payload
 * through the binary's acceptance rules. The rules are READ FROM THE SWIFT SOURCES when native-ios/Shared is in the
 * tree (NATIVE_ROOT=<dir> points at another checkout), so a drift on either side goes red:
 *   owner tag     WidgetStore.isOwnerTag     length, prefix, hex alphabet
 *   versions      WSnapshot.versions         against CubbySince.SNAPSHOT_VERSIONS
 *   required keys SnapshotHead.parse         v, state, shortcuts
 *   plugin args   CubbyWidgetPlugin.setSnapshot  every call.getString / getInt has a web producer
 * On a tree without those Swift files (main, until the iOS wrapper lands) the same rules run from a PINNED copy
 * below, and the moment the Swift is there the pinned copy is compared with it too.
 * Each half is mutated red in tools/mut_select.js's style by hand before this was trusted (see the PR).
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const NATIVE = process.env.NATIVE_ROOT || ROOT;
let failed = 0;
function ok(name, cond, detail) {
  if (cond) console.log('ok   ' + name);
  else { failed++; console.log('FAIL ' + name + (detail ? '\n       ' + detail : '')); }
}
const read = (p) => fs.readFileSync(p, 'utf8');
const exists = (p) => fs.existsSync(p);

/* ---- the binary's rules: from Swift when present, else pinned ---- */
const PINNED = { ownerLen: 19, ownerPrefix: 'o1.', hexLo: [48, 57], hexUp: [97, 102], versions: [1], required: ['v', 'state', 'shortcuts'], args: ['v', 'json', 'owner'], ownerStates: ['ok', 'quiet'] };
const swiftPaths = {
  store: path.join(NATIVE, 'native-ios/Shared/WidgetStore.swift'),
  head: path.join(NATIVE, 'native-ios/Shared/SnapshotHead.swift'),
  gen: path.join(NATIVE, 'native-ios/CubbyWidget/Generated.swift'),
  plugin: path.join(NATIVE, 'native-ios/App/CubbyWidgetPlugin.swift'),
};
const haveSwift = ['store', 'head', 'gen', 'plugin'].every((k) => exists(swiftPaths[k]));
let RULES = PINNED;
if (haveSwift) {
  const store = read(swiftPaths.store), head = read(swiftPaths.head), gen = read(swiftPaths.gen), plug = read(swiftPaths.plugin);
  const isTag = store.slice(store.indexOf('static func isOwnerTag'), store.indexOf('static func isOwnerTag') + 600);
  const lenM = /u\.count\s*==\s*(\d+)/.exec(isTag), preM = /hasPrefix\("([^"]+)"\)/.exec(isTag);
  const ranges = [...isTag.matchAll(/\$0\s*>=\s*(\d+)\s*&&\s*\$0\s*<=\s*(\d+)/g)].map((m) => [+m[1], +m[2]]);
  const verM = /enum WSnapshot\s*\{[^}]*static let versions\s*=\s*\[([^\]]*)\]/.exec(gen);
  const required = [...new Set([...head.slice(head.indexOf('static func parse'), head.indexOf('static func state')).matchAll(/obj\["(\w+)"\]/g)].map((m) => m[1]))];
  const setFn = plug.slice(plug.indexOf('@objc func setSnapshot'), plug.indexOf('@objc func clear'));
  const args = [...new Set([...setFn.matchAll(/call\.get(?:String|Int|Bool|Double)\("(\w+)"\)/g)].map((m) => m[1]))];
  const wa = store.lastIndexOf('func writeApp(');
  const ownerStates = [...store.slice(wa, store.indexOf('func glass()', wa)).matchAll(/head\.state == "(\w+)"/g)].map((m) => m[1]);
  RULES = {
    ownerLen: lenM && +lenM[1], ownerPrefix: preM && preM[1], hexLo: ranges[0], hexUp: ranges[1],
    versions: verM ? verM[1].split(',').map((x) => +x.trim()).filter((x) => !isNaN(x)) : null,
    required, args, ownerStates,
  };
  ok('rules read from Swift: owner length, prefix, two hex ranges, versions, required keys, plugin args, owner states',
    RULES.ownerLen && RULES.ownerPrefix && RULES.hexLo && RULES.hexUp && RULES.versions && RULES.required.length && RULES.args.length && RULES.ownerStates.length,
    JSON.stringify(RULES));
  ok('the pinned copy equals the Swift (update PINNED here if the binary changes on purpose)',
    JSON.stringify(RULES) === JSON.stringify(PINNED), 'swift ' + JSON.stringify(RULES) + '\n       pinned ' + JSON.stringify(PINNED));
} else {
  console.log('note: native-ios/Shared is not in this tree; running the pinned rules (compared with the Swift the moment it is here)');
}

const isOwnerTag = (s) => typeof s === 'string' && s.length === RULES.ownerLen && s.startsWith(RULES.ownerPrefix) &&
  [...s.slice(RULES.ownerPrefix.length)].every((ch) => { const c = ch.charCodeAt(0); return (c >= RULES.hexLo[0] && c <= RULES.hexLo[1]) || (c >= RULES.hexUp[0] && c <= RULES.hexUp[1]); });

/* The binary's writeApp, as Swift states it: version known, an object with integer v == v, string state, a
   string-array shortcuts, and an owner tag for ok and quiet. Returns true when the write would be accepted. */
function nativeAccepts(arg) {
  if (!arg || typeof arg.v !== 'number' || typeof arg.json !== 'string') return false;
  if (RULES.versions.indexOf(arg.v) < 0) return false;
  let o; try { o = JSON.parse(arg.json); } catch (e) { return false; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  for (const k of RULES.required) if (!(k in o)) return false;
  if (!Number.isInteger(o.v) || o.v !== arg.v || typeof o.state !== 'string') return false;
  if (!Array.isArray(o.shortcuts) || o.shortcuts.some((x) => typeof x !== 'string')) return false;
  if (RULES.ownerStates.indexOf(o.state) >= 0 && !isOwnerTag(arg.owner)) return false;
  return true;
}

/* ---- the web half, run for real ---- */
function makeWindow(plugin) {
  const win = { console };
  win.window = win; win.globalThis = win; win.self = win;
  win.document = { documentElement: { setAttribute() {} }, addEventListener() {}, readyState: 'loading', createElement: () => ({}), querySelector: () => null, getElementById: () => null, head: { appendChild() {} } };
  win.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { CubbyWidget: plugin } };
  win.setTimeout = (f) => { return 0; }; win.clearTimeout = () => {}; win.addEventListener = () => {};
  win.performance = { now: () => 0 }; win.navigator = { userAgent: 'x' }; win.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  win.location = { search: '', href: 'https://little-cubby.com/app/' }; win.requestAnimationFrame = () => 0;
  return win;
}
const sent = [];
const plugin = { setSnapshot: (arg) => { sent.push(arg); return Promise.resolve({ ok: true }); } };
const win = makeWindow(plugin);
const ctx = vm.createContext(win);
function load(rel) { vm.runInContext(read(path.join(ROOT, rel)), ctx, { filename: rel }); }
load('app/since-rules.js');
load('app/widget-snapshot.js');
let bridgeErr = null;
try { load('app/native-bridge.js'); } catch (e) { bridgeErr = e; }
ok('app/native-bridge.js loads in a native window and defines window.cubbyWidget.setSnapshot',
  !bridgeErr && win.cubbyWidget && typeof win.cubbyWidget.setSnapshot === 'function', bridgeErr && String(bridgeErr.stack || bridgeErr));

const S = win.CubbySince, WS = win.CubbyWidgetSnapshot;
const NOW = Date.UTC(2026, 10, 17, 3, 14);
const robin = { id: 'b1', name: 'Robin', born: '2026-08-17' };
function ctxFor(over) {
  return Object.assign({
    now: NOW, userLoaded: true, live: true, liveAt: NOW, viewerUid: 'uid-A1b2C3', memberInfo: {}, formerMemberInfo: {}, lossHolding: false,
    lockHide: false, stage: 'baby',
    quickActions: [{ k: 'feed', widget: { places: ['shortcut'] } }, { k: 'sleep', widget: { places: ['shortcut'] } }, { k: 'diaper', widget: { places: ['shortcut'] } }],
    binary: { snapshot: RULES.versions.slice(), shortcuts: ['feed', 'sleep', 'diaper'], inPlace: [] }, naps: {},
    state: { babies: [robin], activeBabyId: 'b1', events: [{ id: 'e1', type: 'feed', babyId: 'b1', ts: NOW - 3600000 }], illnesses: [] },
  }, over || {});
}

(async () => {
  const cases = [
    ['a baby household (state ok)', ctxFor(), 'ok'],
    ['a household with no baby yet (state quiet)', ctxFor({ stage: 'pregnancy', state: { babies: [], events: [], illnesses: [] } }), 'quiet'],
  ];
  for (const [name, c, want] of cases) {
    const snap = WS.buildWidgetSnapshot(c);
    ok(name + ': the web builds a snapshot, state ' + want, !!snap && snap.state === want, JSON.stringify(snap));
    sent.length = 0;
    await win.cubbyWidget.setSnapshot(JSON.stringify(snap), c.viewerUid);
    ok(name + ': one setSnapshot reaches the plugin', sent.length === 1, 'sent ' + sent.length);
    const arg = sent[0] || {};
    ok(name + ': the exact payload is ACCEPTED by the binary rules (version, shape, owner tag)', nativeAccepts(arg), JSON.stringify(arg).slice(0, 300));
    ok(name + ': the payload carries an owner tag that is not the raw uid', isOwnerTag(arg.owner) && String(arg.owner).indexOf(c.viewerUid) < 0, String(arg.owner));
    const keys = Object.keys(arg).sort().join(',');
    ok(name + ': every key sent is one the plugin reads, and every key it reads is sent',
      keys === RULES.args.slice().sort().join(','), 'sent {' + keys + '} plugin reads {' + RULES.args.slice().sort().join(',') + '}');
  }

  // The same family write without a uid sends nothing at all (the binary would refuse it anyway).
  sent.length = 0;
  const fam = WS.buildWidgetSnapshot(ctxFor());
  await win.cubbyWidget.setSnapshot(JSON.stringify(fam), null);
  ok('a family write with no uid sends nothing', sent.length === 0, JSON.stringify(sent));

  // A signed-out snapshot carries no owner and is accepted without one.
  sent.length = 0;
  const so = WS.buildSignedOutSnapshot(RULES.versions[0], NOW);
  await win.cubbyWidget.setSnapshot(JSON.stringify(so));
  ok('the signed-out snapshot is sent with no owner and the binary accepts it',
    sent.length === 1 && !('owner' in sent[0]) && nativeAccepts(sent[0]), JSON.stringify(sent));

  // The web and the binary share a snapshot version.
  ok('CubbySince.SNAPSHOT_VERSIONS shares a version with the binary (WSnapshot.versions)',
    S.SNAPSHOT_VERSIONS.some((v) => RULES.versions.indexOf(v) >= 0), JSON.stringify(S.SNAPSHOT_VERSIONS) + ' vs ' + JSON.stringify(RULES.versions));

  // The tag itself: stable per account, different per account, never the uid, well-formed for odd uids.
  const t1 = WS.widgetOwnerTag('uid-A1b2C3');
  ok('widgetOwnerTag is stable for one account', t1 === WS.widgetOwnerTag('uid-A1b2C3'));
  ok('widgetOwnerTag differs between two accounts', t1 !== WS.widgetOwnerTag('uid-A1b2C4'));
  ok('widgetOwnerTag is well formed for odd uids (unicode, long, short)',
    ['héllo😀', 'x', 'u'.repeat(300)].every((u) => isOwnerTag(WS.widgetOwnerTag(u))));
  ok('widgetOwnerTag is null for no uid', WS.widgetOwnerTag('') === null && WS.widgetOwnerTag(null) === null && WS.widgetOwnerTag(undefined) === null);

  // The page passes the uid: the family call site in app/index.html hands setSnapshot the viewer's uid, and the
  // signed-out call site hands none (the bridge makes the tag; a call site that forgets the uid sends nothing).
  const html = read(path.join(ROOT, 'app/index.html'));
  const calls = [...html.matchAll(/\bsetSnapshot\(JSON\.stringify\(([^;]*?)\)(?:,\s*([^)]*?))?\)\s*\)?/g)];
  const famCall = html.match(/setSnapshot\(JSON\.stringify\(snap\),\s*[^;]*viewerUid/);
  ok('app/index.html: the family write passes the viewer uid to setSnapshot', !!famCall, calls.map((m) => m[0]).join(' | '));
  const soCall = html.match(/setSnapshot\(JSON\.stringify\(WS\.buildSignedOutSnapshot\([^)]*\)\)\)/);
  ok('app/index.html: the signed-out write sends no uid', !!soCall);

  console.log(failed ? '\nWIDGET-NATIVE-CONTRACT: FAIL (' + failed + ')' : '\nWIDGET-NATIVE-CONTRACT: PASS');
  process.exit(failed ? 1 : 0);
})();
