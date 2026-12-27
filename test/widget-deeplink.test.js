/* Home-screen widgets, plan 1 Task 7: widget links open the right sheet for the right baby.
 *
 *   node test/widget-deeplink.test.js <base-url>     (tools/gates.js passes THIS tree's URL)
 *
 * Section A (Node, vm): the real app/native-bridge.js in a stubbed Capacitor, the way test/native-deeplink.test.js
 *   boots it. baby, from and m ride appUrlOpen into 'cubby-dl' through index.html's own dlBaby, dlFrom and dlM (one
 *   copy of each rule, preflight F8, lifted from app/index.html into the vm as the browser has them as globals); a
 *   launch URL routes once per webview through lane L's 'cubby-link-routed' mark (F1: no key of Task 7's own, never
 *   a raw URL); window.cubbyWidget answers null or false off the native app and passes through to the plugin on it;
 *   __cubbyHasWidgets is the plugin's whole answer; an appStateChange repaints only when an answer changed; and
 *   window.cubbyOpenLink(url) (the native app's warm entry, CEO addition A) routes exactly as appUrlOpen does.
 * Section B (browser, ?e2e=1, a fake native Capacitor): every target any shipped table emits lands where it says,
 *   for the right baby, through the native appUrlOpen path, never on the Pro sheet; health, sleepfix, voice, the
 *   widget body and the month-day link follow their rules; widget.opened carries from and a coarse target only.
 *
 * The runner cannot pass by ending early: a run that hangs, or exits before printing its summary, is a failure.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const BASE = process.argv[2];
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const APP = 'https://little-cubby.com/app/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0, finished = false;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
process.on('beforeExit', () => { if (!finished) { console.log('  FAIL the run ended before its summary (something awaited never settled)'); console.log('WIDGET-DEEPLINK: FAIL'); process.exit(1); } });
process.on('exit', () => { if (!finished) { console.log('  FAIL the run exited before its summary'); process.exitCode = 1; } });
setTimeout(() => { if (!finished) { console.log('  FAIL the run did not finish in 280 s'); console.log('WIDGET-DEEPLINK: FAIL'); process.exit(1); } }, 280000).unref();

const BRIDGE = fs.readFileSync(path.join(ROOT, 'app', 'native-bridge.js'), 'utf8');
const INDEX = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
// The whole `function name(...) {...}` declaration, by brace matching (the lift test/widget-logger.test.js uses).
function lift(src, name) {
  const m = new RegExp('\\n\\s*function ' + name + '\\s*\\(').exec(src);
  if (!m) return null;
  let depth = 0;
  for (let j = src.indexOf('{', m.index); j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(m.index, j + 1);
  }
  return null;
}
const fetchText = (url) => new Promise((res, rej) => {
  http.get(url, (r) => { let b = ''; r.setEncoding('utf8'); r.on('data', (c) => { b += c; }); r.on('end', () => res(b)); }).on('error', rej);
});

/* ---------------------------------------------------------------- Section A (Node) */
const RULES = ['dlBaby', 'dlFrom', 'dlM'].map((n) => lift(INDEX, n)).filter(Boolean).join('\n');
function mapStore(m) {
  return { setItem: (k, v) => { m.set(k, String(v)); }, getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => { m.delete(k); } };
}
const proc = (lastUrl) => ({ lastUrl: lastUrl || null, session: new Map(), local: new Map(), clock: 1.8e12 });
/* One page load inside a process. opts.web: not the native app. opts.plugin: the binary's CubbyWidget (absent when
   undefined). opts.rules === false: a page without index.html's dl* rules. */
async function load(p, opts) {
  opts = opts || {};
  const listeners = {};
  const out = { replaced: [], dlRuns: 0, tracked: 0, renders: 0, exports: 0 };
  const plugins = {
    App: {
      addListener: (name, cb) => { listeners[name] = cb; return { remove() {} }; },
      getLaunchUrl: () => Promise.resolve(p.lastUrl ? { url: p.lastUrl } : {}),
    },
  };
  if (opts.plugin) plugins.CubbyWidget = opts.plugin;
  const win = {
    Capacitor: { isNativePlatform: () => !opts.web, getPlatform: () => (opts.web ? 'web' : 'ios'), Plugins: plugins },
    cubbyTrackLinkOpened: () => { out.tracked++; },
    renderSoon: () => { out.renders++; },
    exportWidgetSnapshot: () => { out.exports++; },
    LL: { auth: { currentUser: null } },
  };
  const ctx = {
    window: win,
    document: { readyState: 'complete', documentElement: { setAttribute() {}, getAttribute: () => 'day' }, addEventListener() {}, getElementById: () => null },
    sessionStorage: mapStore(p.session),
    localStorage: mapStore(p.local),
    location: { href: APP, origin: 'https://little-cubby.com', pathname: '/app/', search: '', hash: '', replace: (x) => out.replaced.push(x) },
    navigator: { userAgent: 'iPhone' },
    maybeRunDeepLink: () => { out.dlRuns++; },
    URL, URLSearchParams, setTimeout, clearTimeout, console, Promise, Math, JSON,
    Date: { now: () => p.clock },
  };
  win.document = ctx.document;
  vm.createContext(ctx);
  if (opts.rules !== false && RULES) vm.runInContext(RULES, ctx, { filename: 'index.html (dl rules)' });
  vm.runInContext(BRIDGE, ctx, { filename: 'native-bridge.js' });
  await sleep(30);
  out.win = win;
  out.listeners = listeners;
  out.tap = async (url) => { p.lastUrl = url; if (listeners.appUrlOpen) listeners.appUrlOpen({ url }); await sleep(10); };
  out.state = async (s) => { if (listeners.appStateChange) listeners.appStateChange(s); await sleep(30); };
  out.dl = () => { const v = p.session.get('cubby-dl'); return v ? JSON.parse(v) : null; };
  out.ctx = ctx;
  return out;
}
const fakePlugin = (answer) => {
  const calls = [];
  const P = {
    calls,
    answer: answer || { value: true, kinds: { medium: 1, small: 0, lock: 2 } },
    binary: { snapshot: [1], shortcuts: 1, inPlace: false },
    versions: () => { calls.push(['versions']); return Promise.resolve(P.binary); },
    hasWidgets: () => { calls.push(['hasWidgets']); return Promise.resolve(P.answer); },
    setSnapshot: (a) => { calls.push(['setSnapshot', a]); return Promise.resolve({ written: true }); },
    clear: () => { calls.push(['clear']); return Promise.resolve({ cleared: true }); },
  };
  return P;
};

async function sectionA() {
  console.log('\nA. the bridge: baby, from and m ride the native path; once per launch; cubbyWidget; cubbyOpenLink');
  ok('app/index.html defines dlBaby, dlFrom and dlM (the one copy of each link rule, F8)', ['dlBaby', 'dlFrom', 'dlM'].every((n) => !!lift(INDEX, n)));

  let p = proc(), pg = await load(p);
  await pg.tap(APP + '?go=feed&baby=b2&from=widget');
  let d = pg.dl();
  ok('A1 baby and from survive appUrlOpen into cubby-dl', !!d && d.go === 'feed' && d.baby === 'b2' && d.from === 'widget', d);
  p = proc(); pg = await load(p);
  await pg.tap(APP + '?baby=b2&from=widget');
  d = pg.dl();
  ok('A2 the widget body ?baby=b2&from=widget (no go) is stashed too', !!d && d.go === null && d.baby === 'b2' && d.from === 'widget', d);
  p = proc(); pg = await load(p);
  await pg.tap(APP + '?go=feed&baby=../users/x&from=email');
  d = pg.dl();
  ok('A3 baby=../users/x and from=email are dropped, the go kept', !!d && d.go === 'feed' && d.baby === null && d.from === null, d);

  const mOf = async (m) => { const q = proc(), g = await load(q); await g.tap(APP + '?go=monthcard&baby=b2&m=' + m + '&from=widget'); return g.dl(); };
  d = await mOf('3');
  ok('A4 m=3 is stashed as the number 3 (F10)', !!d && d.m === 3 && typeof d.m === 'number' && d.go === 'monthcard' && d.baby === 'b2', d);
  d = await mOf('600');
  ok('A4 m=600 is stashed as 600', !!d && d.m === 600, d);
  const badM = [];
  for (const m of ['0', '601', '3.5', '-1', 'abc']) { const x = await mOf(m); badM.push([m, x && x.m]); }
  ok('A4 m=0, 601, 3.5, -1 and abc stash m: null', badM.every((r) => r[1] === null), badM);

  /* F8: one table through the bridge, and the same table through index.html's own functions. */
  const ctx = {}; vm.createContext(ctx); if (RULES) vm.runInContext(RULES, ctx);
  const T = [
    ['baby', 'b2', 'b2'], ['baby', 'both', 'both'], ['baby', '../users/x', null], ['baby', 'a'.repeat(64), 'a'.repeat(64)],
    ['baby', 'a'.repeat(65), null], ['from', 'email', null], ['from', 'shortcut', 'shortcut'], ['from', 'widget', 'widget'],
    ['m', '0', null], ['m', '1', 1], ['m', '600', 600], ['m', '601', null], ['m', '3.5', null], ['m', '-1', null], ['m', 'abc', null],
  ];
  const fnFor = { baby: 'dlBaby', from: 'dlFrom', m: 'dlM' };
  const rows = [];
  for (const [k, v, want] of T) {
    const q = proc(), g = await load(q);
    await g.tap(APP + '?go=feed&' + k + '=' + encodeURIComponent(v));
    const viaBridge = (g.dl() || {})[k];
    let viaIndex; try { viaIndex = vm.runInContext(fnFor[k] + '(' + JSON.stringify(v) + ')', ctx); } catch (e) { viaIndex = 'threw'; }
    rows.push({ k, v: v.length > 12 ? v.length + ' chars' : v, want, viaBridge, viaIndex });
  }
  ok('A5 the bridge and index.html give the same answer for every value in one table, and it is the rule\'s answer (F8)',
    rows.every((r) => r.viaBridge === r.want && r.viaIndex === r.want), rows.filter((r) => r.viaBridge !== r.want || r.viaIndex !== r.want));

  const L = APP + '?go=pump&baby=b2&from=widget';
  p = proc(L); pg = await load(p);
  d = pg.dl();
  ok('A6 a cold launch URL routes on the first boot', !!d && d.go === 'pump' && d.baby === 'b2', d);
  p.session.delete('cubby-dl');
  pg = await load(p);
  ok('A6 a second boot with the same launch URL and the same sessionStorage stashes nothing', pg.dl() === null, pg.dl());
  await pg.tap(L);
  d = pg.dl();
  ok('A6 appUrlOpen with that URL still stashes (a real tap)', !!d && d.go === 'pump' && d.baby === 'b2', d);
  const keys = Array.from(p.session.keys()).sort();
  ok('A6 the once rule is lane L\'s mark: no key of Task 7\'s own, no raw URL anywhere in storage (F1)',
    same(keys, ['cubby-dl', 'cubby-link-routed']) && Array.from(p.session.values()).concat(Array.from(p.local.values())).every((v) => v.indexOf('baby=') < 0 && v.indexOf('little-cubby.com') < 0), keys);

  p = proc(); pg = await load(p, { rules: false });
  await pg.tap(APP + '?go=feed&baby=b2&from=widget&m=3');
  d = pg.dl();
  ok('A7 a page without index.html\'s rules drops baby, from and m and still routes the go (never throws)', !!d && d.go === 'feed' && d.baby === null && d.from === null && d.m === null, d);

  /* cubbyWidget */
  const allOf = async (cw) => [await cw.versions(), await cw.hasWidgets(), await cw.setSnapshot('{"v":1}'), await cw.clear()];
  p = proc(); pg = await load(p, { web: true, plugin: fakePlugin() });
  let cw = pg.win.cubbyWidget;
  ok('A8 window.cubbyWidget exists on the web', !!cw && ['versions', 'hasWidgets', 'setSnapshot', 'clear'].every((k) => typeof cw[k] === 'function'));
  // Task 9 and P3 read the cache directly (window.__cubbyHasWidgets.value === true), and on the web nothing ever calls hasWidgets.
  ok('A8 on the web, before any call, __cubbyHasWidgets is already false and __cubbyWidgetBinary null', pg.win.__cubbyHasWidgets === false && pg.win.__cubbyWidgetBinary === null, [pg.win.__cubbyHasWidgets, pg.win.__cubbyWidgetBinary]);
  let r = cw ? await allOf(cw) : null;
  ok('A8 on the web it resolves null, false, null, false and never reaches a plugin', same(r, [null, false, null, false]), r);
  ok('A8 on the web __cubbyHasWidgets is false', pg.win.__cubbyHasWidgets === false, pg.win.__cubbyHasWidgets);
  p = proc(); pg = await load(p);
  cw = pg.win.cubbyWidget; r = cw ? await allOf(cw) : null;
  ok('A8 native with no CubbyWidget plugin: null, false, null, false; __cubbyHasWidgets false', same(r, [null, false, null, false]) && pg.win.__cubbyHasWidgets === false, [r, pg.win.__cubbyHasWidgets]);
  const noHas = fakePlugin(); delete noHas.hasWidgets;
  p = proc(); pg = await load(p, { plugin: noHas });
  cw = pg.win.cubbyWidget; r = cw ? await cw.hasWidgets() : 'missing';
  ok('A8 a plugin with no hasWidgets method: false, and __cubbyHasWidgets false', r === false && pg.win.__cubbyHasWidgets === false, [r, pg.win.__cubbyHasWidgets]);
  const throws = fakePlugin(); throws.hasWidgets = () => { throw new Error('boom'); }; throws.versions = () => Promise.reject(new Error('no'));
  p = proc(); pg = await load(p, { plugin: throws });
  cw = pg.win.cubbyWidget; r = cw ? [await cw.versions(), await cw.hasWidgets()] : 'missing';
  ok('A8 a thrown or refused call resolves null / false', same(r, [null, false]) && pg.win.__cubbyHasWidgets === false, r);

  const P = fakePlugin();
  p = proc(); pg = await load(p, { plugin: P });
  cw = pg.win.cubbyWidget;
  ok('A9 native boot asks hasWidgets and versions once each', P.calls.filter((c) => c[0] === 'hasWidgets').length === 1 && P.calls.filter((c) => c[0] === 'versions').length === 1, P.calls);
  ok('A9 __cubbyHasWidgets deep-equals the plugin\'s whole answer (not true)', same(pg.win.__cubbyHasWidgets, { value: true, kinds: { medium: 1, small: 0, lock: 2 } }), pg.win.__cubbyHasWidgets);
  ok('A9 __cubbyWidgetBinary is the binary\'s versions answer', same(pg.win.__cubbyWidgetBinary, { snapshot: [1], shortcuts: 1, inPlace: false }), pg.win.__cubbyWidgetBinary);
  r = cw ? [await cw.setSnapshot('{"v":1,"babies":[]}'), await cw.clear()] : 'missing';
  const set = P.calls.find((c) => c[0] === 'setSnapshot');
  ok('A9 with the plugin, setSnapshot passes { v, json } and both calls pass the plugin\'s answer through',
    same(r, [{ written: true }, { cleared: true }]) && !!set && same(set[1], { v: 1, json: '{"v":1,"babies":[]}' }), [r, set]);
  await pg.state({ isActive: true });
  ok('A9 an appStateChange to active whose answers did not change repaints nothing', pg.renders === 0 && pg.exports === 0, [pg.renders, pg.exports]);
  ok('A9 and it asked again', P.calls.filter((c) => c[0] === 'hasWidgets').length === 2, P.calls.map((c) => c[0]));
  P.answer = { value: true, kinds: { medium: 2, small: 0, lock: 2 } };
  await pg.state({ isActive: true });
  ok('A9 one whose answer changed calls renderSoon once and exportWidgetSnapshot once', pg.renders === 1 && pg.exports === 1, [pg.renders, pg.exports]);
  await pg.state({ isActive: false });
  ok('A9 going to the background asks nothing', P.calls.filter((c) => c[0] === 'hasWidgets').length === 3, P.calls.map((c) => c[0]));

  /* cubbyOpenLink: the native app's warm entry (CEO addition A) */
  p = proc(); pg = await load(p);
  const open = pg.win.cubbyOpenLink;
  ok('A10 window.cubbyOpenLink is a function on the native app', typeof open === 'function');
  if (typeof open === 'function') {
    open(APP + '?go=feed&from=shortcut'); await sleep(10);
    d = pg.dl();
    ok('A10 a shortcut URL routes once: one stash, one router call, one link visit', !!d && d.go === 'feed' && d.from === 'shortcut' && pg.dlRuns === 1 && pg.tracked === 1, [d, pg.dlRuns, pg.tracked]);
    p.session.delete('cubby-dl');
    const before = [pg.dlRuns, pg.tracked];
    for (const junk of [undefined, null, 42, '', 'not a url', {}, ['x']]) { try { open(junk); } catch (e) { before.push('threw'); } }
    await sleep(10);
    ok('A10 junk is dropped: nothing stashed, nothing routed, nothing counted, nothing thrown', pg.dl() === null && pg.dlRuns === before[0] && pg.tracked === before[1] && before.length === 2, [pg.dl(), pg.dlRuns, pg.tracked, before]);
    open(APP + '?go=feed&baby=../x&from=email'); await sleep(10);
    d = pg.dl();
    ok('A10 junk keys inside a real link are dropped as appUrlOpen drops them', !!d && d.go === 'feed' && d.baby === null && d.from === null, d);
    /* Widgets and shortcuts only ever send https://little-cubby.com/app/?... links; a sign-in link comes through appUrlOpen. */
    p.session.delete('cubby-dl');
    const offBefore = [pg.dlRuns, pg.tracked, pg.replaced.length];
    for (const off of ['https://evil.example/app/?go=feed', 'http://little-cubby.com/app/?go=feed', 'https://little-cubby.com/blog/?go=feed',
      'little-cubby://app/?go=feed', APP + '?mode=signIn&oobCode=oob-1', 'https://little-cubby.com/__/auth/action?apiKey=AIzaFAKE&mode=signIn&oobCode=oob-1&lang=en']) open(off);
    await sleep(10);
    ok('A10 another host, scheme or path, and every sign-in link, are dropped: nothing stashed, routed, counted or loaded',
      pg.dl() === null && pg.dlRuns === offBefore[0] && pg.tracked === offBefore[1] && pg.replaced.length === offBefore[2], [pg.dl(), pg.dlRuns, pg.tracked, pg.replaced]);
  }
  /* Two calls with one URL behave as two appUrlOpens of that URL: the same effects, call by call. */
  const trace = async (useOpen, url) => {
    const q = proc(), g = await load(q), steps = [];
    for (let i = 0; i < 2; i++) {
      q.session.delete('cubby-dl');
      if (useOpen) { if (typeof g.win.cubbyOpenLink === 'function') g.win.cubbyOpenLink(url); await sleep(10); } else await g.tap(url);
      steps.push({ dl: g.dl(), dlRuns: g.dlRuns, tracked: g.tracked, replaced: g.replaced.slice(), mark: q.session.get('cubby-link-routed') || null });
    }
    return steps;
  };
  const U = APP + '?go=sleep&baby=b1&from=widget';
  const viaOpen = await trace(true, U), viaTap = await trace(false, U);
  const effects = (steps) => steps.map((s) => ({ dl: s.dl, dlRuns: s.dlRuns, tracked: s.tracked, replaced: s.replaced }));
  ok('A10 two cubbyOpenLink calls with one URL do what two appUrlOpens of it do (both route)', same(effects(viaOpen), effects(viaTap)) && viaOpen[1].dlRuns === 2, { viaOpen, viaTap });
  ok('A10 cubbyOpenLink leaves lane L\'s launch mark alone (an appUrlOpen writes it, with lastURL)', viaOpen.every((s) => s.mark === null) && viaTap.every((s) => typeof s.mark === 'string'), { viaOpen: viaOpen.map((s) => s.mark), viaTap: viaTap.map((s) => s.mark) });

  /* A11 (spec 6.5, "a later reload never replays a tap"): Capacitor's lastURL is still the launch link after a warm
     cubbyOpenLink, so a reload (sign-out, family switch, invite) must find that link already routed. */
  const replay = async (launch) => {
    const q = proc(launch); let g = await load(q);
    const first = { dl: g.dl(), replaced: g.replaced.length };
    q.session.delete('cubby-dl');
    if (typeof g.win.cubbyOpenLink === 'function') g.win.cubbyOpenLink(APP + '?go=feed&baby=b1&from=shortcut');
    await sleep(10);
    const warm = g.dl();
    q.session.delete('cubby-dl');
    g = await load(q);
    return { first, warm, after: { dl: g.dl(), replaced: g.replaced.slice() } };
  };
  const ra = await replay(APP + '?go=pump&baby=b2&from=widget');
  ok('A11 launch A, cubbyOpenLink B, then a reload with lastURL A: nothing stashed, nothing loaded',
    !!ra.first.dl && ra.first.dl.go === 'pump' && !!ra.warm && ra.warm.go === 'feed' && ra.after.dl === null && ra.after.replaced.length === 0, ra);
  const rs = await replay(APP + '?mode=signIn&oobCode=oob-1');
  ok('A11 a sign-in launch, cubbyOpenLink B, then a reload: the spent sign-in link is not loaded again',
    rs.first.replaced === 1 && !!rs.warm && rs.warm.go === 'feed' && rs.after.dl === null && rs.after.replaced.length === 0, rs);
  p = proc(); pg = await load(p, { web: true });
  ok('A10 the web has no cubbyOpenLink (inert off the native app)', typeof pg.win.cubbyOpenLink === 'undefined');
}

/* ---------------------------------------------------------------- Section B (browser) */
function everyGoValues() {
  const gos = new Set();
  for (const f of ['native-ios/CubbyWidget/Generated.swift', 'native-android/app/src/main/java/com/littlecubby/app/widget/Generated.kt']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of src.matchAll(/WAction\((?:key: )?"[a-z]+", (?:go: )?"([a-z]+)"/g)) gos.add(m[1]);
  }
  const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'widgets', 'widget-fixtures.json'), 'utf8'));
  const body = new Set();
  for (const f of fx.fixtures) {
    const e = f.expect || {};
    if (typeof e.url === 'string') body.add(e.url);
    for (const b of e.buttons || []) { const m = /[?&]go=([a-z]+)/.exec(b.url || ''); if (m) gos.add(m[1]); }
  }
  const qa = /\/\* WIDGET-QUICK-ACTIONS-BEGIN \*\/([\s\S]*?)\/\* WIDGET-QUICK-ACTIONS-END \*\//.exec(INDEX);
  if (qa) for (const m of qa[1].matchAll(/widget:\{go:'([a-z]+)'[^}]*places:\[([^\]]*)\]/g)) if (/shortcut/.test(m[2])) gos.add(m[1]);
  return { gos: Array.from(gos).sort(), body: Array.from(body).sort() };
}
/* Where each target lands for a well baby, active b1, with a voice taste left. A sheet title (its own text nodes) or a view. */
const LANDS = {
  feed: { sheet: 'Feed' }, sleep: { sheet: 'Sleep' }, diaper: { sheet: 'Nappy' }, pump: { sheet: 'Pump' }, measure: { sheet: 'Measurement' },
  activity: { sheet: 'Add to the day' }, milestone: { sheet: 'New moment' }, voice: { sheet: '🎙️ Say it' }, health: { view: 'health' }, sleepfix: { sheet: 'Sleep' },
};

/* A month link lands on that month's finished card (board E1): the title is the month, the words name whose card it is. */
const MONTH_NAME = { 1: '1 month', 3: '3 months', 12: '1 year', 24: '2 years' };
const CHILD = { b1: 'Robin', b2: 'Wren' };
const isMonthCard = (r, m, baby) => r.sheet === MONTH_NAME[m] && r.month === m && r.text.indexOf(CHILD[baby] + "'s monthly card") >= 0
  && !new RegExp('\\b' + CHILD[baby === 'b1' ? 'b2' : 'b1'] + '\\b').test(r.text);

async function sectionB() {
  console.log('\nB. the browser: every target, the right baby, never Pro');
  const src = await fetchText(BASE + '/app/index.html');
  ok('the served app is the real file, not a 404 page', src.length > 200000, src.length);
  ok('the served app/index.html has the widget router (applyDeepLinkBaby, dlM, the monthcard target)', src.indexOf('function applyDeepLinkBaby(') >= 0 && src.indexOf('function dlM(') >= 0 && src.indexOf("dl.go==='monthcard'") >= 0);
  const br = await fetchText(BASE + '/app/native-bridge.js');
  ok('the served app/native-bridge.js has cubbyWidget and cubbyOpenLink', br.indexOf('window.cubbyWidget') >= 0 && br.indexOf('window.cubbyOpenLink') >= 0);

  const { gos, body } = everyGoValues();
  ok('the shipped tables name at least the ten targets (WActions, fixture buttons, shortcuts)', ['feed', 'sleep', 'diaper', 'pump', 'measure', 'activity', 'milestone', 'voice', 'health', 'sleepfix'].every((g) => gos.indexOf(g) >= 0), gos);
  ok('the fixtures carry body links, monthcard ones included', body.length >= 5 && body.some((u) => /go=monthcard/.test(u)), body);

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dlb = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dlb.downloadBehavior(), args: ['--no-sandbox', '--disable-gpu'] });
  try {
    const bctx = await browser.createBrowserContext({ downloadBehavior: dlb.downloadBehavior() });
    const page = await bctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.emulateTimezone('UTC');
    const PIN = Date.UTC(2026, 5, 15, 13, 0, 0); // 15 Jun 2026, 13:00 UTC, a Monday
    await page.evaluateOnNewDocument((pin) => {
      const R = Date, shift = pin - R.now();
      function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
      D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
      window.Date = D;
      /* The native wrapper, as Capacitor presents it: appUrlOpen captured, the launch URL set by the test. */
      const Z = window.__zz = { L: {}, widget: [], proCalls: 0, tracked: [] };
      let launch = null; try { launch = localStorage.getItem('zz-launch-url'); } catch (e) {}
      window.Capacitor = {
        /* iOS unless a check sets zz-platform: the iPhone app gives every extra free (proHidden), Android still counts tastes. */
        isNativePlatform: () => true, getPlatform: () => { try { return localStorage.getItem('zz-platform') || 'ios'; } catch (e) { return 'ios'; } },
        Plugins: {
          App: { addListener: (n, cb) => { Z.L[n] = cb; return Promise.resolve({ remove() {} }); }, getLaunchUrl: () => Promise.resolve(launch ? { url: launch } : {}) },
          CubbyWidget: {
            versions: () => { Z.widget.push('versions'); return Promise.resolve({ snapshot: [1], shortcuts: 1, inPlace: false }); },
            hasWidgets: () => { Z.widget.push('hasWidgets'); return Promise.resolve({ value: true, kinds: { medium: 1, small: 0, lock: 0 } }); },
            setSnapshot: () => { Z.widget.push('setSnapshot'); return Promise.resolve(); },
            clear: () => { Z.widget.push('clear'); return Promise.resolve(); },
          },
        },
      };
    }, PIN);
    await page.setViewport({ width: 390, height: 844 });
    const boot = async () => {
      await page.waitForFunction(() => typeof runDeepLink === 'function' && typeof state !== 'undefined' && window.__zz && window.__zz.L.appUrlOpen && typeof window.cubbyTrack === 'function' && !document.getElementById('llAuthOv'), { timeout: 25000 });
      await page.evaluate(() => {
        const Z = window.__zz;
        const op = window.openPro; window.openPro = function () { Z.proCalls++; return op.apply(this, arguments); };
        window.cubbyTrack = function (n, p) { Z.tracked.push({ n, p: JSON.parse(JSON.stringify(p || {})) }); };
      });
    };
    await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
    await boot();

    const seed = (o) => page.evaluate((o) => {
      const t0 = Date.now(), DAY = 86400000;
      state.babies = (o.babies || []).map(([id, name]) => ({ id, name, birth: t0 - 40 * DAY, sex: 'F', routines: [], doctors: [], allergies: [], feedType: 'combo' }));
      state.activeBabyId = o.active || (state.babies[0] ? state.babies[0].id : null);
      state.events = []; state.timers = o.timers || {}; state.illnesses = o.illnesses || []; state.pregnancy = o.pregnancy || null; state.lossHolding = o.lossHolding || null;
      state.settings.proTaste = { voice: o.voiceUsed || 0 };
      viewingPreg = false; healthTab = null; cardDraft = null;
      if (typeof closeSheet === 'function') closeSheet();
      go('home');
    }, o);
    const read = () => page.evaluate(() => {
      const s = document.getElementById('sheet'), shown = !!(s && s.classList.contains('show'));
      const h2 = shown ? s.querySelector('h2') : null;
      let own = h2 ? Array.from(h2.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim() : null;
      if (h2 && !own) own = (h2.textContent || '').replace(/\s+/g, ' ').trim();
      return {
        view, sheet: shown ? (own || '') : null, active: state.activeBabyId, targets: logTargets ? logTargets.slice() : null,
        buttons: shown ? Array.from(s.querySelectorAll('button')).filter((b) => !b.classList.contains('sheet-x') && !b.classList.contains('sheet-back') && !b.classList.contains('lg-i')).map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()) : [],
        tab: healthTab, month: (typeof cardDraft !== 'undefined' && cardDraft) ? cardDraft.month : null,
        text: shown ? s.innerText : '', proPill: shown && !!s.querySelector('.pro-pill'),
        bothOn: shown && Array.from(s.querySelectorAll('.tgt.on')).some((b) => /^(Both|All)$/.test((b.textContent || '').trim())),
      };
    });
    const closeHome = () => page.evaluate(() => { if (typeof closeSheet === 'function') closeSheet(); go('home'); });
    const open = async (q, keep) => {
      await page.evaluate(() => { cardDraft = null; });
      await page.evaluate((u) => window.__zz.L.appUrlOpen({ url: u }), APP + q);
      await page.waitForFunction(() => !sessionStorage.getItem('cubby-dl'), { timeout: 8000 }).catch(() => {});
      // The card is drawn after its art loads: wait for the picture, not for a number of milliseconds.
      if (q.indexOf('go=monthcard') >= 0) await page.waitForFunction(() => !cardDraft || !!document.querySelector('#sheet.show img.card-prev'), { timeout: 8000 }).catch(() => {});
      await sleep(600);
      const r = await read();
      if (!keep) await closeHome();
      return r;
    };
    const tracked = (n) => page.evaluate((n) => window.__zz.tracked.filter((t) => t.n === n).map((t) => t.p), n);
    const proCalls = () => page.evaluate(() => window.__zz.proCalls);
    const TWINS = { babies: [['b1', 'Robin'], ['b2', 'Wren']], active: 'b1' };

    /* every target, a voice taste left (F5) */
    const seen = {}; let proText = [];
    for (const g of gos) {
      await seed(TWINS);
      const r = await open('?go=' + g + '&baby=b1&from=widget');
      seen[g] = r;
      const want = LANDS[g];
      const landed = !!want && (want.view ? r.view === want.view : r.sheet === want.sheet) && r.active === 'b1';
      ok(g + ' lands on its sheet or view, not Home', landed, { sheet: r.sheet, view: r.view, active: r.active });
      if (/\bPro\b/.test(r.text) || r.proPill) proText.push(g);
    }
    for (const url of body) {
      await seed(TWINS);
      const u = new URL(url), q = u.searchParams, baby = q.get('baby');
      const r = await open(u.search);
      let good;
      if (q.get('go') === 'sleep') good = r.sheet === 'Sleep' && (baby === 'both' ? same(r.targets, ['b1', 'b2']) : r.active === baby && same(r.targets, [baby]));
      else if (q.get('go') === 'monthcard') good = r.active === baby && isMonthCard(r, Number(q.get('m')), baby);
      else good = r.view === 'home' && r.sheet === null && r.active === (baby || 'b1');
      ok(url.replace(APP, '/app/') + ' lands as M12 means it', good, { sheet: r.sheet, view: r.view, active: r.active, targets: r.targets, month: r.month });
      if (/\bPro\b/.test(r.text) || r.proPill) proText.push(url);
    }

    await seed(TWINS);
    const r1 = await open('?go=pump&baby=b2&from=widget');
    ok('B1 baby=b2 opens Pump for Wren', r1.sheet === 'Pump' && r1.active === 'b2' && same(r1.targets, ['b2']), r1);
    await seed(TWINS);
    const r2 = await open('?go=feed&baby=both&from=widget');
    ok('B2 baby=both survives initTargets: Feed with Both on', r2.sheet === 'Feed' && same(r2.targets, ['b1', 'b2']) && r2.bothOn, r2);
    await seed(TWINS);
    const m = await open('?go=measure&baby=b1&from=shortcut'), n = await open('?go=milestone&from=shortcut');
    ok('B3 measure and milestone land on Measurement and New moment', m.sheet === 'Measurement' && n.sheet === 'New moment', [m.sheet, n.sheet]);

    /* sleepfix (spec 6.5): the long nap's "Stop sleep" is openSleepCorrect for the first target with a running nap,
       Save wired to that baby. Wren's nap runs, Robin is active and has none. */
    const napFor = (id) => ({ [id]: { sleep: { start: Date.UTC(2026, 5, 15, 12, 20, 0) } } });
    const saveWiring = () => page.evaluate(() => {
      const s = document.getElementById('sheet'); if (!s || !s.classList.contains('show')) return null;
      const b = Array.from(s.querySelectorAll('button')).find((x) => /Save this nap/.test(x.textContent || ''));
      return b ? b.getAttribute('onclick') : null;
    });
    const sfx = [];
    for (const q of ['?go=sleepfix&baby=b2&from=widget', '?go=sleepfix&baby=both&from=widget']) {
      await seed(Object.assign({}, TWINS, { timers: napFor('b2') }));
      const r = await open(q, true);
      sfx.push({ q, sheet: r.sheet, save: await saveWiring(), active: r.active });
      await closeHome();
    }
    ok('B12 sleepfix, Wren\'s nap running: "When did this nap end?" with Save wired to Wren, for baby=b2 and baby=both',
      sfx.every((x) => x.sheet === 'When did this nap end?' && /saveSleepCorrect\(\s*'b2'\s*\)/.test(x.save || '')), sfx);
    await seed(TWINS);
    const sfn = await open('?go=sleepfix&baby=b2&from=widget');
    ok('B12 sleepfix with no nap running: the Sleep sheet for the link\'s baby', sfn.sheet === 'Sleep' && sfn.active === 'b2' && same(sfn.targets, ['b2']), sfn);

    const ill = (id, days) => ({ id: 'i-' + id, babyId: id, name: 'Cold', startedAt: Date.UTC(2026, 5, 15) - days * 86400000, endedAt: null, notes: '', by: 'local' });
    await seed(Object.assign({}, TWINS, { illnesses: [ill('b2', 2)] }));
    const h1 = await open('?go=health&baby=both&from=widget');
    const h2 = await open('?go=health&baby=b1&from=widget');
    await page.evaluate((i) => { state.illnesses.push(i); }, ill('b1', 1));
    const h3 = await open('?go=health&baby=both&from=widget', true);
    ok('B4 health, one ill twin: her illness tab', h1.view === 'health' && h1.active === 'b2' && h1.tab === 'illness', h1);
    ok('B4 health, one target not ill: his health view', h2.view === 'health' && h2.active === 'b1' && h2.tab === null, h2);
    ok('B4 health, both ill: Who is this for?, one button per baby', h3.sheet === 'Who is this for?' && same(h3.buttons, ['Robin', 'Wren']), h3);
    ok('B4 Who is this for? is the title and the babies only: no dose or medicine wording (addition D)', !/\b(dose|doses|dosage|dosing|medicine|medicines|medication|medications|meds)\b/i.test(h3.text), h3.text);
    await page.evaluate(() => { const s = document.getElementById('sheet'); if (!s || !s.classList.contains('show')) return; const b = Array.from(s.querySelectorAll('button')).find((x) => (x.textContent || '').trim() === 'Wren'); if (b) b.click(); });
    await sleep(500);
    const h4 = await read(); await closeHome();
    ok('B4 tapping Wren in Who is this for? opens her illness tab', h4.view === 'health' && h4.active === 'b2' && h4.tab === 'illness' && h4.sheet === null, h4);
    await seed(TWINS);
    const h5 = await open('?go=health&baby=both&from=widget', true);
    ok('B4 health, two targets none ill: Who is this for?', h5.sheet === 'Who is this for?' && same(h5.buttons, ['Robin', 'Wren']), h5);
    await closeHome();

    await seed(TWINS);
    const u = await open('?go=feed&baby=gone1&from=widget'), j = await open('?go=feed&baby=../users/x&from=widget');
    await seed({ babies: [['b1', 'Robin']], active: 'b1' });
    const o = await open('?go=feed&baby=both&from=widget');
    await seed({ babies: [['b1', 'Robin'], ['b2', 'Wren'], ['b3', 'Ash']], active: 'b1' });
    const t = await open('?go=feed&baby=both&from=widget');
    ok('B5 unknown baby, junk, both with one baby, both with three: Feed for the active baby, no error (Review Focus 4)',
      [u, j, o, t].every((r) => r.sheet === 'Feed' && r.active === 'b1' && same(r.targets, ['b1'])) && errors.length === 0, [u, j, o, t].map((r) => [r.sheet, r.active, r.targets]).concat([errors.slice(0, 2)]));

    /* B6 on Android, where Pro still counts tastes: no tastes left goes Home, never to Pro. */
    await page.evaluate(() => localStorage.setItem('zz-platform', 'android'));
    await seed(Object.assign({}, TWINS, { voiceUsed: 5 }));
    const v6 = await open('?go=voice&baby=b1&from=widget');
    const pc = await proCalls();
    ok('B6 Android: voice with no tastes left goes Home; no target ever calls openPro or shows "Pro"', v6.view === 'home' && v6.sheet === null && pc === 0 && proText.length === 0, { v6: [v6.view, v6.sheet], pc, proText });
    /* B6 on the iPhone app, where every extra is free (proHidden, main 4 Dec): the same link opens Say it, and still no Pro. */
    await page.evaluate(() => localStorage.removeItem('zz-platform'));
    await seed(Object.assign({}, TWINS, { voiceUsed: 5 }));
    const v6i = await open('?go=voice&baby=b1&from=widget');
    const pci = await proCalls();
    ok('B6 iPhone app: every extra is free there, so the same link opens Say it; nothing calls openPro or shows "Pro"', v6i.view === 'home' && /Say it/.test(v6i.sheet || '') && pci === 0 && proText.length === 0, { v6i: [v6i.view, v6i.sheet], pci, proText });

    /* F5: an owner's pregnancy, the viewer a caregiver; then the owner herself */
    const PREG = { babies: [], pregnancy: { id: 'p1', stage: 'expecting', dueDate: Date.UTC(2026, 7, 24), appts: [], bp: [], weights: [], periods: [] } };
    const asCaregiver = (on) => page.evaluate((on) => {
      window.LL = window.LL || {};
      if (on) { window.__zzOwn = [window.LL.pregIsOwner, window.LL.matIsOwner]; window.LL.pregIsOwner = () => false; window.LL.matIsOwner = () => false; }
      else if (window.__zzOwn) { window.LL.pregIsOwner = window.__zzOwn[0]; window.LL.matIsOwner = window.__zzOwn[1]; }
    }, on);
    const pregGo = ['kicks', 'contractions', 'symptom'];
    await seed(PREG); await asCaregiver(true);
    const cg = [];
    for (const g of pregGo) cg.push([g, (await open('?go=' + g + '&from=shortcut')).sheet]);
    await asCaregiver(false);
    const ow = [];
    for (const g of pregGo) ow.push([g, (await open('?go=' + g + '&from=shortcut')).sheet]);
    ok('B7 a caregiver tapping kicks, contractions or symptom gets nothing', cg.every((x) => x[1] === null), cg);
    ok('B7 the owner tapping the same links gets each sheet (the companion)', ow.every((x) => typeof x[1] === 'string' && x[1].length > 0), ow);

    /* B8: the launch URL routes once. Seeded and saved, so the reload boots the same family. */
    await seed(TWINS);
    await page.evaluate(() => Store.save(state));
    await page.evaluate((u) => localStorage.setItem('zz-launch-url', u), APP + '?go=pump&baby=b2&from=widget');
    await page.reload({ waitUntil: 'networkidle2', timeout: 40000 }); await boot();
    await page.waitForFunction(() => { const s = document.getElementById('sheet'); return s && s.classList.contains('show'); }, { timeout: 8000 }).catch(() => {});
    await sleep(400);
    const l1 = await read(); await closeHome();
    await page.reload({ waitUntil: 'networkidle2', timeout: 40000 }); await boot();
    await sleep(2500);
    const l2 = await read();
    await page.evaluate(() => localStorage.removeItem('zz-launch-url'));
    ok('B8 the launch URL routes once: a reload with the same launch URL opens nothing', l1.sheet === 'Pump' && l1.active === 'b2' && l2.sheet === null && l2.view === 'home', [l1.sheet, l1.active, l2.sheet, l2.view]);
    ok('B8 native boot asked the widget plugin (hasWidgets and versions)', await page.evaluate(() => window.__zz.widget.indexOf('hasWidgets') >= 0 && window.__zz.widget.indexOf('versions') >= 0 && !!window.__cubbyHasWidgets && window.__cubbyHasWidgets.value === true));

    await seed(TWINS);
    await page.evaluate(() => { window.__zz.tracked = []; });
    await open('?go=pump&baby=b2&from=widget');
    await open('?go=health&baby=both&from=widget');
    await open('?baby=b2&from=widget');
    await open('?go=feed&from=shortcut');
    await open('?go=monthcard&baby=b2&m=3&from=widget');
    const wo = await tracked('widget.opened');
    ok('B9 widget.opened carries from and the coarse target only', same(wo, [
      { from: 'widget', target: 'other' }, { from: 'widget', target: 'none' }, { from: 'widget', target: 'none' },
      { from: 'shortcut', target: 'feed' }, { from: 'widget', target: 'moment' }]), wo);
    await page.evaluate(() => { window.__zz.tracked = []; });
    await open('?go=feed&baby=b1');
    ok('B9 a link without from records no widget.opened', (await tracked('widget.opened')).length === 0);

    await seed(TWINS);
    const w = await open('?baby=b2&from=widget'), x = await open('?from=widget');
    await open('?baby=both&from=widget');
    const handFeedTargets = await page.evaluate(() => { openFeed(); const t = logTargets.slice(); closeSheet(); return t; });
    ok('B10 the widget body ?baby=b2&from=widget lands on Wren\'s Home, no sheet', w.view === 'home' && w.sheet === null && w.active === 'b2', w);
    ok('B10 ?from=widget alone: Home, the active baby unchanged', x.view === 'home' && x.sheet === null && x.active === 'b2', x);
    ok('B10 a body link arms nothing: Feed opened by hand afterwards is for the active baby only', same(handFeedTargets, ['b2']), handFeedTargets);
    /* An open that throws after the link armed its babies (T7 carry-over b): the one-shot list is disarmed all the same,
       so Feed opened by hand afterwards is for the active baby only, not for both. */
    await seed(TWINS);
    await page.evaluate(() => { window.__zzPump = window.openPump; window.openPump = function () { throw new Error('zz-staged-open-throws'); }; });
    await open('?go=pump&baby=both&from=widget');
    const thrownTargets = await page.evaluate(() => { window.openPump = window.__zzPump; openFeed(); const t = logTargets.slice(); const a = state.activeBabyId; closeSheet(); return { t, a }; });
    ok('B10 an open that throws leaves nothing armed: Feed by hand afterwards is for the active baby only', same(thrownTargets.t, [thrownTargets.a]), thrownTargets);

    /* F10. 40 days old, so their own month is 1: a month of 3 or 12 can only come from m. */
    await seed(TWINS);
    await page.evaluate(() => { window.__zz.proCalls = 0; });
    const mc = await open('?go=monthcard&baby=b2&m=3&from=widget');
    const my = await open('?go=monthcard&baby=b1&m=12&from=widget');
    await page.evaluate(() => { state.activeBabyId = 'b1'; });
    const mx = await open('?go=monthcard&baby=b2&m=601&from=widget');
    const mn = await open('?go=monthcard&baby=b2&from=widget');
    const mu = await open('?go=monthcard&baby=zz9&m=3&from=widget');
    const mb = await open('?go=monthcard&baby=both&m=3&from=widget');
    const pc11 = await proCalls();
    // The card is drawn for the baby that is active when it opens (its name, its numbers, memCandPhoto's photo), so the
    // baby must be applied BEFORE it opens: the sheet's own words name her.
    ok('B11 monthcard opens Wren\'s month 3 card, as Home\'s "See it" does', mc.active === 'b2' && isMonthCard(mc, 3, 'b2'), mc);
    ok('B11 m=12 opens the 1-year card, the month kept as a number', my.active === 'b1' && isMonthCard(my, 12, 'b1'), my);
    ok('B11 the month card shows no Pro mark and never calls openPro', !/\bPro\b/.test(mc.text) && !mc.proPill && !/\bPro\b/.test(my.text) && !my.proPill && pc11 === 0, { proPill: mc.proPill, pc11, text: mc.text.slice(0, 200) });
    ok('B11 m outside 1..600: Home, nothing opened, the active baby unchanged', mx.sheet === null && mx.view === 'home' && mx.active === 'b1', mx);
    ok('B11 no m: Home, nothing opened, the active baby unchanged', mn.sheet === null && mn.view === 'home' && mn.active === 'b1', mn);
    /* A month day is one baby's: with an unknown baby or 'both' the active baby's card must not open with a month that
       came from another baby's link (T7 carry-over a). */
    ok('B11 a baby this family does not have: Home, nothing opened, the active baby unchanged', mu.sheet === null && mu.view === 'home' && mu.active === 'b1', mu);
    ok('B11 baby=both: Home, nothing opened, the active baby unchanged', mb.sheet === null && mb.view === 'home' && mb.active === 'b1', mb);
    await seed({ babies: [['b1', 'Robin']], active: 'b1', lossHolding: { local: { at: Date.UTC(2026, 5, 10) } } });
    await page.evaluate(() => { window.__zz.tracked = []; });
    const held = await page.evaluate(() => !!myLossHolding());
    const ml = await open('?go=monthcard&baby=b1&m=3&from=widget');
    const lf = await open('?go=feed&baby=b1&from=widget');
    const lt = await tracked('widget.opened');
    ok('B11 during loss holding, even with a living child: monthcard opens nothing and returns before widget.opened; a feed link still routes',
      held && ml.sheet === null && lf.sheet === 'Feed' && !lt.some((e) => e.target === 'moment') && lt.some((e) => e.target === 'feed'), { held, ml: ml.sheet, lf: lf.sheet, lt });

    ok('no page errors', errors.length === 0, errors.slice(0, 3));
    // The companion of every no-error line: the collector does see a page error when there is one.
    await page.evaluate(() => { setTimeout(() => { throw new Error('zz-staged-pageerror'); }, 0); });
    await sleep(300);
    ok('the page-error collector sees a staged page error (companion of "no page errors" and B5)', errors.some((e) => /zz-staged-pageerror/.test(e)), errors.slice(-2));
  } finally { await browser.close(); }
}

(async () => {
  if (!BASE) { console.error('usage: node test/widget-deeplink.test.js <base-url>  (tools/gates.js gives THIS tree\'s URL)'); finished = true; process.exit(2); }
  try { await sectionA(); } catch (e) { fail++; console.log('  FAIL section A threw: ' + (e && e.stack)); }
  try { await sectionB(); } catch (e) { fail++; console.log('  FAIL section B threw: ' + (e && e.stack)); }
  finished = true;
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('WIDGET-DEEPLINK: ' + (fail ? 'FAIL' : 'PASS') + ' (' + pass + ' ok, ' + fail + ' failed)');
  process.exit(fail ? 1 : 0);
})();
