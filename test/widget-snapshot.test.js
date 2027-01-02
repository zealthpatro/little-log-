process.env.TZ = 'UTC';
/* Home-screen widgets: the shared since-rules (plan 1 Task 3, Sections A1-A11) and the app's snapshot export
 * (plan 1 Task 8, Sections A12, B, C, D).
 *
 *   node test/widget-snapshot.test.js <base-url>     (tools/gates.js passes THIS tree's URL)
 *
 * A1-A11: every assertion runs against BOTH copies, workers/shared/since-rules.mjs (imported) and the generated
 * app/since-rules.js (run in a vm with a window), and the two are compared. The app's own sinceAnchor,
 * ageString and monthiversary are lifted out of app/index.html, so a drift in either side goes red.
 * Fixtures are UTC (roadmap 2.3); monthMoments works in local time and TZ is pinned above.
 * A12 (Node): app/widget-snapshot.js's widgetByLabel, widgetVersion and widgetShortcuts (Review Focus 3). Named A12
 *   because Task 3's own sections already use A2 and A11 (preflight F12).
 * B (browser, ?e2e=1, a fake native Capacitor whose CubbyWidget logs every set and clear; the clock pinned at
 *   N = 2026-11-17T03:14Z in UTC; Robin born 2026-08-17T09:00Z): what the app really writes after a paint.
 * C (Review Focus 1, 2): one write per real change, a re-stamp per restampMs while live, nothing after a wipe.
 * D: every wipe trigger that can run here records a clear; the closure exits in app/store-firebase.js are
 *   lifted and read in source order.
 * E (B2): the pre-bridge race on the real signed-out store (no ?e2e=1): auth answering nobody before
 *   app/native-bridge.js has defined window.cubbyWidget, with a family key on the phone, is wiped by the bridge.
 *   With no key the first answer still wipes once (E2, E3, E8: the OS can clear the webview's storage and keep the
 *   glass), and later answers on that page read the key (no loop).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 500) : '')); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sorted = (v) => Array.isArray(v) ? v.map(sorted) : (v && typeof v === 'object') ? Object.keys(v).sort().reduce((o, k) => { o[k] = sorted(v[k]); return o; }, {}) : v;
const deepEqual = (a, b) => same(sorted(a), sorted(b));

/* Lift one top-level function out of index.html (brace matching), as source text. */
function lift(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('index.html has no function ' + name);
  let j = src.indexOf('{', i), depth = 0;
  for (; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}' && --depth === 0) break; }
  return src.slice(i, j + 1);
}

const DAY = 86400000;
const NOW = Date.UTC(2026, 10, 17, 3, 14);
const U = Date.UTC;

/* ---------------------------------------------------------------- Task 8 */
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fetchText = (url) => new Promise((res) => {
  http.get(url, (r) => { let b = ''; r.setEncoding('utf8'); r.on('data', (c) => { b += c; }); r.on('end', () => res(r.statusCode === 200 ? b : '')); }).on('error', () => res(''));
});
/* A `const NAME=...;` block of index.html, by bracket matching from its first [ or {. */
function liftConst(src, name) {
  const i = src.indexOf('const ' + name + '=');
  if (i < 0) throw new Error('index.html has no const ' + name);
  let j = i + ('const ' + name + '=').length, depth = 0;
  const open = src[j], close = open === '[' ? ']' : '}';
  for (; j < src.length; j++) { if (src[j] === open) depth++; else if (src[j] === close && --depth === 0) break; }
  return src.slice(i, j + 1) + ';';
}
/* A closure function of app/store-firebase.js (or `window.LL.x = async function`), by brace matching. */
function liftStore(src, head) {
  const i = src.indexOf(head);
  if (i < 0) return null;
  let depth = 0;
  for (let j = src.indexOf('{', i); j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(i, j + 1);
  }
  return null;
}
/* What a binary built for iOS reads (no voice: spec 6.10, voice is Android only), and an Android one. */
const BIN_IOS = { snapshot: [1], shortcuts: ['feed', 'sleep', 'diaper', 'pump', 'activity', 'measure', 'milestone'] };
/* JSON.parse that never throws and never returns null: a missing write reads as {}. */
const parse = (j) => { try { const v = JSON.parse(j); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; } };
const BIN_ANDROID = { snapshot: [1], shortcuts: BIN_IOS.shortcuts.concat(['voice']) };

async function sectionA12(win, idx) {
  console.log('A12 widgetByLabel, widgetVersion and widgetShortcuts (app/widget-snapshot.js)');
  globalThis.CubbySince = win.CubbySince;   // the browser copy, as the page has it
  let W;
  try { W = require(path.join(ROOT, 'app', 'widget-snapshot.js')); } catch (e) { ok('A12 app/widget-snapshot.js loads in Node', false, e.message); return; }
  ok('A12 app/widget-snapshot.js exports the six functions', ['buildWidgetSnapshot', 'widgetShortcuts', 'widgetButtons', 'widgetByLabel', 'widgetVersion', 'buildSignedOutSnapshot'].every((k) => typeof W[k] === 'function'));
  const MI = { uMum: { relationship: 'Mum' }, uDad: { relationship: 'Dad' }, uGran: { name: 'Grandma Priya' }, uMail: { name: 'priya@example.com' }, uLong: { name: 'Abcdefghijklmnop' } };
  const FMI = { uEx: { name: 'Sam Lee' } };
  const L = (a) => W.widgetByLabel(a, 'uMum', MI, FMI);
  ok('A12 a member\'s relationship: Dad', L('uDad') === 'Dad', L('uDad'));
  ok('A12 null for the viewer, for local, for no author', L('uMum') === null && L('local') === null && L(undefined) === null && L('') === null, [L('uMum'), L('local'), L(undefined)]);
  ok('A12 no relationship: the name\'s first word, Grandma', L('uGran') === 'Grandma', L('uGran'));
  ok('A12 an email is never a label (Review Focus 3)', L('uMail') === null, L('uMail'));
  ok('A12 over 12 code points with no shorter first word: the first 12', L('uLong') === 'Abcdefghijkl', L('uLong'));
  ok('A12 a member who left is still named: Sam', L('uEx') === 'Sam', L('uEx'));
  ok('A12 a long relationship gives its first word when that fits', W.widgetByLabel('uA', 'uMum', { uA: { relationship: 'Grandmother Priya' } }, {}) === 'Grandmother');
  ok('A12 an emoji relationship is cut on whole code points', Array.from(W.widgetByLabel('uE', 'uMum', { uE: { relationship: '\u{1F43B}'.repeat(15) } }, {}) || '').length === 12);
  ok('A12 an unknown author: null', L('uNobody') === null, L('uNobody'));
  ok('A12 widgetVersion: the highest both read, else null',
    W.widgetVersion([1], [1, 2]) === 1 && W.widgetVersion([1, 2], [2, 3]) === 2 && W.widgetVersion([1, 2], [1, 2]) === 2 && W.widgetVersion([2, 1], [1, 2]) === 2 && W.widgetVersion([1], [2]) === null && W.widgetVersion([1], null) === null && W.widgetVersion(null, [1]) === null);

  const QA = vm.runInNewContext(liftConst(idx, 'QUICK_ACTIONS') + '\nQUICK_ACTIONS', { I: {}, window: {} });
  const QD = vm.runInNewContext('(' + liftConst(idx, 'QUICK_DEFAULTS').replace(/^const QUICK_DEFAULTS=/, '').replace(/;$/, '') + ')');
  const ROBIN = { id: 'b1', name: 'Robin', birth: NOW - 92 * DAY };
  const ctx = (o) => Object.assign({ state: { babies: [ROBIN] }, stage: 'baby', chosen: QD.baby, quickActions: QA, binary: BIN_IOS }, o);
  const S = (o) => W.widgetShortcuts(ctx(o));
  /* CEO decision 29 Nov (TestFlight 49.1): at most three, and only keys with an approved shortcut.<key> long label in
     docs/widgets/widget-copy.json (Log a feed, Log sleep, Log a nappy), feed, sleep, diaper, for baby and child alike.
     Her chosen fourth waits for the UXR study. */
  const COPY = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'widgets', 'widget-copy.json'), 'utf8'));
  const LABELLED = Object.keys(COPY.strings || {}).filter((k) => /^shortcut\./.test(k) && typeof COPY.strings[k].text === 'string' && COPY.strings[k].text.trim()).map((k) => k.slice('shortcut.'.length)).sort();
  // Add a note and Add a health log are labelled too, but the iPhone app sets them itself (copy.menu.base): the web list
  // below stays feed, sleep and diaper.
  const APP_OWN = COPY.menu.base.map((r) => r.key);
  ok('A12 the copy file approves exactly feed, sleep and diaper as long labels for the web list', same(LABELLED.filter((k) => APP_OWN.indexOf(k) < 0), ['diaper', 'feed', 'sleep']), LABELLED);
  ok('A12 the browser copy carries those approved keys (CubbySince.SHORTCUT_KEYS, generated)', same(win.CubbySince.SHORTCUT_KEYS, LABELLED), win.CubbySince.SHORTCUT_KEYS);
  const THREE = ['feed', 'sleep', 'diaper'];
  const ROWS = [
    ['default baby: feed, sleep, diaper, and no measure', {}, THREE],
    ['chosen starting with voice on an iOS binary: feed, sleep, diaper, no pump', { chosen: ['voice', 'pump', 'activity'] }, THREE],
    ['the same pick on an Android binary: voice never comes', { chosen: ['voice', 'pump'], binary: BIN_ANDROID }, THREE],
    ['a chosen key already in the three is not added twice, and milestone never comes', { chosen: ['sleep', 'feed', 'milestone'] }, THREE],
    ['child: feed, sleep, diaper, not her pick', { stage: 'child', chosen: QD.child }, THREE],
    ['child on an Android binary: the same three', { stage: 'child', chosen: QD.child, binary: BIN_ANDROID }, THREE],
    ['child on a binary without feed or diaper: only sleep, never measure or milestone', { stage: 'child', chosen: QD.child, binary: { snapshot: [1], shortcuts: ['sleep', 'measure', 'milestone', 'activity', 'voice'] } }, ['sleep']],
    ['a key the binary cannot draw is dropped, and nothing fills its place (an older binary without diaper)', { binary: { snapshot: [1], shortcuts: ['feed', 'sleep', 'measure'] } }, ['feed', 'sleep']],
    ['a key with no shortcut place never comes (health; a pregnancy key)', { chosen: ['health', 'kicks', 'pump'], binary: { snapshot: [1], shortcuts: BIN_IOS.shortcuts.concat(['health', 'kicks']) } }, THREE],
  ];
  const got = ROWS.map((r) => S(r[1]));
  ROWS.forEach((r, i) => ok('A12 ' + r[0], same(got[i], r[2]), got[i]));
  const unlabelled = (list) => (list || []).filter((k) => LABELLED.indexOf(k) < 0);
  ok('A12 no row returns a key without an approved shortcut.<key> label (voice, measure, milestone never)', got.every((g) => !unlabelled(g).length), JSON.stringify(got));
  ok('A12 the label matcher finds an unlabelled key when one is there', same(unlabelled(['feed', 'measure', 'voice']), ['measure', 'voice']));
  ok('A12 at most shortcutsMax, and shortcutsMax is 3', win.CubbySince.RULES.shortcutsMax === 3 && got.every((g) => g.length <= 3), win.CubbySince.RULES.shortcutsMax);
  ok('A12 pregnancy with no child (expecting or trying): []', same(S({ stage: 'pregnancy', chosen: QD.pregnancy, state: { babies: [] } }), []));
  ok('A12 viewing her pregnancy beside a living child keeps that child\'s three (the list keys on the baby, not the view)', same(S({ stage: 'pregnancy', chosen: QD.pregnancy }), THREE), S({ stage: 'pregnancy', chosen: QD.pregnancy }));
  ok('A12 no babies: []', same(S({ state: { babies: [] } }), []) && same(S({ state: {} }), []));
  ok('A12 no binary: []', same(S({ binary: null }), []));
  /* The small widget's buttons: the snapshot names every one this household has, so the widget offers no other. */
  const BTN = (o) => (typeof W.widgetButtons === 'function' ? W.widgetButtons(ctx(o)) : 'no widgetButtons');
  const SMALL = QA.filter((q) => q.widget && q.widget.places.indexOf('small') >= 0).map((q) => q.k);
  ok('A13 a baby: every small-widget key, pump, activity and health among them', same(BTN({}), SMALL) && ['feed', 'sleep', 'diaper', 'pump', 'activity', 'health'].every((k) => SMALL.indexOf(k) >= 0), BTN({}));
  ok('A13 the same while she views her pregnancy: the widget keys on the baby, not the view', same(BTN({ stage: 'pregnancy' }), SMALL), BTN({ stage: 'pregnancy' }));
  ok('A13 no babies: no button', same(BTN({ state: { babies: [] } }), []) && same(BTN({ state: {} }), []), BTN({ state: {} }));
}

/* ---------------------------------------------------------------- B, C, D (browser) */
const N = Date.UTC(2026, 10, 17, 3, 14);
const ROBIN_BIRTH = Date.UTC(2026, 7, 17, 9, 0);
const PREG = /dueDate|bornBabyId|planning|careTeam|kicks/;

/* A Firestore internal assertion, or any "Firestore (x.y.z)" error. The SDK reports one on the console as well as by
   throwing, so a page-error collector alone can miss it (28 Nov: four appeared in a run of a mutated tree, see
   ~/cubby-reports/findings/firestore-internal-assertion-removed-member.md). Every wipe page collects both. */
const FS_ASSERT = /INTERNAL ASSERTION FAILED|FIRESTORE \(/i;
const watchFs = (page, into) => {
  page.on('console', (m) => { if (m.type() === 'error' && FS_ASSERT.test(m.text())) into.push(m.text()); });
  page.on('pageerror', (e) => { if (FS_ASSERT.test(e.message)) into.push(e.message); });
};

async function sectionBCD(idx) {
  const BASE = (process.argv[2] || '').replace(/\/$/, '');
  console.log('\nB. what the app writes after a paint (browser)');
  if (!/^https?:\/\//.test(BASE)) { ok('B the gate gives this tree\'s base URL', false, BASE); return; }
  const src = await fetchText(BASE + '/app/index.html');
  ok('B the served app/index.html is this tree\'s, with the export, the wipe and the script tag',
    src === idx && src.indexOf('function exportWidgetSnapshot(') >= 0 && src.indexOf('function widgetWipe(') >= 0 && src.indexOf('<script defer src="widget-snapshot.js"></script>') >= 0);
  const ws = await fetchText(BASE + '/app/widget-snapshot.js');
  ok('B the served app/widget-snapshot.js is this tree\'s', fs.existsSync(path.join(ROOT, 'app', 'widget-snapshot.js')) && ws === read('app/widget-snapshot.js'));

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dlb = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dlb.downloadBehavior(), args: ['--no-sandbox', '--disable-gpu'] });
  try {
    const bctx = await browser.createBrowserContext({ downloadBehavior: dlb.downloadBehavior() });
    const page = await bctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const fsErrs = []; watchFs(page, fsErrs);
    await page.emulateTimezone('UTC');
    await page.evaluateOnNewDocument((pin, bin) => {
      const R = Date, shift = pin - R.now();
      function D(...a) { return a.length === 0 ? new R(R.now() + shift + (window.__zzAdd || 0)) : new R(...a); }
      D.prototype = R.prototype; D.now = () => R.now() + shift + (window.__zzAdd || 0); D.parse = R.parse; D.UTC = R.UTC;
      window.Date = D;
      /* The native wrapper as Capacitor presents it, with a CubbyWidget that logs what reaches it. */
      const Z = window.__zz = { L: {}, log: [] };
      window.Capacitor = {
        isNativePlatform: () => true, getPlatform: () => 'ios',
        Plugins: {
          App: { addListener: (n, cb) => { Z.L[n] = cb; return Promise.resolve({ remove() {} }); }, getLaunchUrl: () => Promise.resolve({}) },
          CubbyWidget: {
            versions: () => Promise.resolve(Object.assign({ inPlace: false }, bin)),
            hasWidgets: () => Promise.resolve({ value: true, kinds: { medium: 1, small: 0, lock: 0 } }),
            /* mark: the family key as it stood when the write reached the plugin (C4). */
            setSnapshot: (a) => { let mark; try { mark = localStorage.getItem('cubby-widget-family'); } catch (e) { mark = 'unreadable'; } Z.log.push({ op: 'set', v: a && a.v, json: a && a.json, mark }); return Promise.resolve({ ok: true }); },
            clear: () => { Z.log.push({ op: 'clear' }); return Promise.resolve({ ok: true }); },
          },
        },
      };
    }, N, BIN_IOS);
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
    await page.waitForFunction(() => typeof render === 'function' && typeof state !== 'undefined' && !!window.__cubbyWidgetBinary && !document.getElementById('llAuthOv'), { timeout: 25000 }).catch(() => {});

    /* Before any household boots (?e2e=1 never boots one, and never runs teardown), the count is 0, not undefined. */
    const hb0 = await page.evaluate(() => (window.LL ? window.LL.hhBooted : 'no LL'));
    ok('B1 LL.hhBooted is 0, not undefined, until a household boots', hb0 === 0, String(hb0));

    /* One household on this page, as the cloud would leave it. window.LL is assigned onto, never replaced. */
    const seed = (o) => page.evaluate((o, rb) => {
      const t0 = Date.now(), H = 3600000, DAY = 86400000;
      const kid = ([id, name, birth]) => ({ id, name, birth: birth === null ? undefined : (birth || rb), sex: 'F', routines: [], doctors: [], allergies: [], feedType: 'combo' });
      state.babies = (o.babies || []).map(kid);
      state.activeBabyId = state.babies[0] ? state.babies[0].id : null;
      state.events = (o.events || []).map((e, i) => Object.assign({ id: 'e' + i, babyId: 'b1' }, e, { time: t0 - e.ago }, e.endAgo !== undefined ? { end: t0 - e.endAgo } : {}));
      if (o.tag && state.babies.length) state.events.push({ id: 'tag' + o.tag, type: 'diaper', kind: 'wet', babyId: state.babies[0].id, time: t0 - o.tag * 60000 });
      state.illnesses = (o.illnesses || []).map((x) => Object.assign({}, x, { startedAt: t0 - x.ago }));
      state.timers = {}; (o.naps || []).forEach(([bid, startAgo, ackAgo]) => { state.timers[bid] = { sleep: Object.assign({ start: t0 - startAgo }, ackAgo != null ? { ack: t0 - ackAgo } : {}) }; });
      state.pregnancy = o.pregnancy ? Object.assign({ id: 'p1', appts: [], bp: [], weights: [], periods: [] }, o.pregnancy, o.pregnancy.due ? { dueDate: t0 + o.pregnancy.due * DAY } : {}) : null;
      if (state.pregnancy) delete state.pregnancy.due;
      state.lossHolding = o.loss ? { [o.viewer || 'uMum']: { at: t0 - H } } : null;
      const L = window.LL = window.LL || {};
      const uid = o.viewer || 'uMum';
      L.auth = { currentUser: { uid, getIdToken: () => Promise.resolve('test') } };
      L.role = uid === 'uMum' ? 'owner' : 'caregiver';
      L.members = { uMum: 'owner', uDad: 'caregiver' };
      L.memberInfo = { uMum: { relationship: 'Mum' }, uDad: { relationship: 'Dad' } };
      L.formerMemberInfo = {};
      L.hhBooted = o.hhBooted === undefined ? 1 : o.hhBooted;
      L.live = o.live === undefined ? true : o.live;
      L.liveAt = o.liveAt === undefined ? t0 : o.liveAt;
      viewingPreg = false;
      if (typeof closeSheet === 'function') closeSheet();
    }, o, ROBIN_BIRTH);
    const reset = () => page.evaluate(() => { window.__zz.log.length = 0; });
    const paint = async () => { await page.evaluate(() => render()); await sleep(750); };
    const log = () => page.evaluate(() => window.__zz.log.slice());
    const sets = async () => (await log()).filter((x) => x.op === 'set');
    const lastJson = async () => { const s = await sets(); return s.length ? s[s.length - 1].json : null; };
    /* Seed, paint, and read back what was written for it. */
    let tagN = 0;
    const written = async (o) => {
      await seed(Object.assign({ tag: ++tagN }, o)); await reset(); await paint();
      const j = await lastJson();
      return { j: j || '', s: parse(j) };
    };
    const ROBIN = ['b1', 'Robin'];
    const WREN = ['b2', 'Wren', null];

    /* B1, B2: nothing before a household boots, one write after */
    await seed({ babies: [ROBIN], hhBooted: 0 }); await reset(); await paint();
    ok('B1 the boot paint writes nothing (hhBooted 0)', (await sets()).length === 0, await log());
    await seed({ babies: [ROBIN], live: false, liveAt: 0 }); await reset(); await paint();
    ok('B1 never live this session (live false, liveAt 0): nothing is written, the glass keeps the last session', (await sets()).length === 0, await log());
    await seed({ babies: [ROBIN] }); await reset(); await paint();
    const s1 = await sets();
    const snap = parse(s1[0] && s1[0].json);
    ok('B2 one write after boot, v 1', s1.length === 1 && snap.v === 1 && s1[0].v === 1, s1);
    ok('B2 the contract\'s keys, in order', same(Object.keys(snap), ['v', 'state', 'at', 'twins', 'lockScreen', 'activeBabyId', 'shortcuts', 'buttons', 'pregnancy', 'babies']), Object.keys(snap));
    ok('B8 the written buttons include pump, activity and health for a baby', ['pump', 'activity', 'health'].every((k) => (snap.buttons || []).indexOf(k) >= 0), snap.buttons);
    ok('B2 lockScreen is { hide: false } until Task 9', same(snap.lockScreen, { hide: false }), snap.lockScreen);
    ok('B8 the written shortcuts are the default baby\'s three approved ones (CEO, 29 Nov), within the binary\'s list', same(snap.shortcuts, ['feed', 'sleep', 'diaper']), snap.shortcuts);

    const snapOf = {}, jsonOf = {};
    const PREGS = {
      owner: { pregnancy: { stage: 'expecting', due: 70, ownerUid: 'uMum' } },
      caregiver: { pregnancy: { stage: 'expecting', due: 70, ownerUid: 'uMum' }, viewer: 'uDad' },
      trying: { pregnancy: { stage: 'planning', lmp: N - 10 * DAY, ownerUid: 'uMum' } },
      born: { pregnancy: { stage: 'expecting', due: 70, ownerUid: 'uMum', bornBabyId: 'b1' } },
    };
    for (const who of Object.keys(PREGS)) { const w = await written(Object.assign({ babies: [ROBIN] }, PREGS[who])); snapOf[who] = w.s; jsonOf[who] = w.j; }
    for (const who of Object.keys(PREGS))
      ok('B2 pregnancy is null and no pregnancy field leaks: ' + who, snapOf[who].pregnancy === null && !!jsonOf[who] && !PREG.test(jsonOf[who]), jsonOf[who]);
    ok('B2 the matcher finds a pregnancy field when one is there', PREG.test(JSON.stringify({ pregnancy: { dueDate: 1 } })) && PREG.test('"kicks"'));

    /* B3: the anchors are Home's own */
    await seed({ babies: [ROBIN], events: [
      { id: 'f-del', type: 'feed', ago: 10 * 60000, deleted: true },
      { id: 'f-old', type: 'feed', ago: 3 * 3600000, dur: 600000 },
      { id: 's-open', type: 'sleep', ago: 20 * 60000 },
      { id: 's-ended', type: 'sleep', ago: 5 * 3600000, endAgo: 4 * 3600000 },
      { id: 'd1', type: 'diaper', kind: 'wet', ago: 2 * 3600000 },
    ] });
    await reset(); await paint();
    const homeAnchors = await page.evaluate(() => {
      const evs = babyEvents();
      return { feed: sinceAnchor('feed', evs.find((e) => e.type === 'feed')), sleep: sinceAnchor('sleep', evs.find((e) => e.type === 'sleep' && e.end)), nappy: sinceAnchor('diaper', evs.find((e) => e.type === 'diaper')) };
    });
    const b3 = parse(await lastJson());
    const hasPresent = await page.evaluate(() => state.events.some((e) => e.deleted) && state.events.some((e) => e.type === 'sleep' && !e.end));
    ok('B3 anchors equal Home: deleted feed and open sleep present', hasPresent && !!b3.babies && same(b3.babies[0].last, homeAnchors) && homeAnchors.feed !== null && homeAnchors.sleep !== null, { last: b3.babies && b3.babies[0].last, homeAnchors });

    /* B4: an illness says only healthOpen */
    const w4 = await written({ babies: [ROBIN],
      illnesses: [{ id: 'i1', babyId: 'b1', name: 'Bronchiolitis', ago: 2 * DAY, endedAt: null, notes: 'Calpol at 6' }],
      events: [{ type: 'temperature', temp: 39.2, unit: 'C', ago: 3600000, illnessId: 'i1' }, { type: 'medicine', medId: 'm1', medName: 'Calpol', dose: '2.5', unit: 'ml', ago: 1800000 }] });
    ok('B4 the illness shows as healthOpen', !!w4.s.babies && w4.s.babies[0].healthOpen === true, w4.j);
    ok('B4 illness gives only healthOpen: no illness name, temperature, medicine name or "pro" key in the JSON', !!w4.j && !/Bronchiolitis|39\.2|Calpol/.test(w4.j) && !/"pro/i.test(w4.j), w4.j);
    ok('B4 the matcher finds each when it is there', /Bronchiolitis|39\.2|Calpol/.test('{"x":"Calpol"}') && /"pro/i.test('{"proUntil":1}'));

    /* B5, B6: a loss, and the month days */
    const q = (await written({ babies: [], loss: true })).s;
    ok('B5 loss with no living child: state quiet, babies [], shortcuts []', q.state === 'quiet' && same(q.babies, []) && same(q.shortcuts, []) && same(q.buttons, []), q);
    const k = (await written({ babies: [ROBIN], loss: true })).s;
    ok('B5 loss with a living child: ok, and only that child', k.state === 'ok' && same((k.babies || []).map((b) => b.id), ['b1']) && k.pregnancy === null, k);
    ok('B5 loss with a living child keeps that child\'s shortcuts (F3)', same(k.shortcuts, ['feed', 'sleep', 'diaper']), k.shortcuts);
    const s6 = (await written({ babies: [ROBIN, WREN] })).s;
    ok('B6 moments: Robin\'s month 3 today, then month 4; Wren with no birth has none',
      !!s6.babies && same(s6.babies[0].moments, [{ at: Date.UTC(2026, 10, 17), unit: 'month', n: 3 }, { at: Date.UTC(2026, 11, 17), unit: 'month', n: 4 }])
      && same(s6.babies[1].moments, []), s6.babies);
    ok('B6 loss with a living child: no moments, even on her month day', !!k.babies && same(k.babies[0].moments, []), k.babies);
    ok('B6 moments are the last key of each baby, typed only', !!s6.babies && Object.keys(s6.babies[0]).pop() === 'moments'
      && s6.babies[0].moments.every((m) => Object.keys(m).join() === 'at,unit,n'));

    /* B7 (preflight F10b): nap is runningNap's { start, ack } */
    const s7 = (await written({ babies: [ROBIN, WREN], naps: [['b1', 30 * 60000, 10 * 60000]] })).s;
    const nowIn = await page.evaluate(() => Date.now());
    ok('B7 a running nap with an ack exports exactly that; no nap exports null', !!s7.babies && !!s7.babies[0].nap
      && Math.abs(s7.babies[0].nap.start - (nowIn - 30 * 60000)) < 5000 && Math.abs(s7.babies[0].nap.ack - (nowIn - 10 * 60000)) < 5000
      && Object.keys(s7.babies[0].nap).join() === 'start,ack' && s7.babies[1].nap === null, s7.babies);

    console.log('\nC. one write per real change (Review Focus 1, 2)');
    await written({ babies: [ROBIN] });
    await reset();
    for (let i = 0; i < 30; i++) { await page.evaluate(() => render()); await sleep(66); }
    await sleep(750);
    ok('C1 30 renders in 2 s with nothing changed: at most 1 write', (await sets()).length <= 1, (await sets()).length);
    await reset();
    await page.evaluate(() => { addEvent({ type: 'feed', method: 'bottle', amount: 90, time: Date.now() }); render(); });
    await sleep(750);
    ok('C1 a new feed: exactly one more write', (await sets()).length === 1, (await sets()).length);
    const atBefore = parse(await lastJson()).at || 0;
    await reset();
    await page.evaluate(() => { window.__zzAdd = 10 * 60000; render(); });
    await sleep(750);
    const c2 = await sets(); const c2s = parse(c2[0] && c2[0].json);
    ok('C2 the clock 10 min on while live: one re-stamp, with the new at', c2.length === 1 && c2s.at - atBefore >= 600000, { n: c2.length, at: c2s.at, atBefore });
    const T0 = N - 3600000;
    await reset();
    await page.evaluate((t0) => { window.LL.live = false; window.LL.liveAt = t0; addEvent({ type: 'diaper', kind: 'wet', time: Date.now() }); render(); }, T0);
    await sleep(750);
    const c2b = parse(await lastJson());
    ok('C2 not live: the write\'s at is liveAt (T0)', c2b.at === T0, c2b.at);
    /* The clock stays 10 min on: it never runs backward on this page. Firestore's IndexedDB owner lease was stamped
       with the later clock, and a rewind makes the SDK log "Detected an update time that is in the future" (an error
       the B-D Firestore collector rightly counts). Everything after this reads Date.now() afresh. */

    /* C3: a wipe beats a late export */
    await written({ babies: [ROBIN] });
    await reset();
    await page.evaluate(() => { addEvent({ type: 'diaper', kind: 'dirty', time: Date.now() }); render(); });
    await sleep(100);
    await page.evaluate(() => { if (typeof widgetWipe === 'function') widgetWipe('signout'); });
    await sleep(600);
    const c3 = await log();
    const lastC3 = c3[c3.length - 1] || {};
    const lastC3s = parse(lastC3.json);
    const ci = c3.map((x) => x.op).lastIndexOf('clear');
    ok('C3 the last call is set of a signedOut snapshot, after clear', lastC3.op === 'set' && lastC3s.state === 'signedOut' && same(lastC3s.babies, []) && ci >= 0 && ci < c3.length - 1, c3.map((x) => x.op + (x.json ? ':' + parse(x.json).state : '')));
    ok('C3 no write carries Robin', c3.length > 0 && !c3.some((x) => x.op === 'set' && /Robin/.test(x.json || '')), c3.map((x) => x.op));
    await reset(); await paint();
    ok('C3 another render writes nothing until LL.hhBooted rises', (await sets()).length === 0, await log());
    await reset(); await page.evaluate(() => { window.LL.hhBooted = (window.LL.hhBooted || 0) + 1; }); await paint();
    ok('C3 once LL.hhBooted rises, the next paint writes again', (await sets()).length === 1 && /Robin/.test((await lastJson()) || ''), await sets());
    /* Defence in depth: a block that lands while the export timer is armed, with no clearTimeout (the wipe's own
       barrier), still stops that write. The timer callback asks widgetBlocked() again. */
    await reset();
    await page.evaluate(() => { addEvent({ type: 'diaper', kind: 'wet', time: Date.now() }); render(); _wsBlocked = true; _wsBlockAt = (window.LL && window.LL.hhBooted) || 0; });
    await sleep(750);
    const c3t = await sets();
    await page.evaluate(() => { _wsBlocked = false; });
    ok('C3 a block that lands while the export timer is armed: the timer writes nothing', c3t.length === 0, c3t.map((x) => x.op));

    /* C4 (B2): the family key cannot be stored (storage full: the record, the photos and the outboxes share it). A
       family written anyway would sit on glass unmarked, and the auth-null wipe (the store's own guard, run here as
       it is written there) would read "no family on glass" and skip it. */
    const glassFamily = (L) => { let fam = false; L.forEach((x) => { if (x.op === 'clear') fam = false; else if (x.op === 'set') { const st = parse(x.json).state; fam = st === 'ok' || st === 'quiet'; } }); return fam; };
    ok('C4 the matcher sees a family on glass when one is written after the clear, and none after a clear',
      glassFamily([{ op: 'clear' }, { op: 'set', json: '{"state":"ok"}' }]) && !glassFamily([{ op: 'set', json: '{"state":"ok"}' }, { op: 'clear' }]));
    const authNullWipe = () => page.evaluate(() => { if (typeof window.widgetWipe === 'function' && (typeof window.widgetFamilyOnGlass !== 'function' || window.widgetFamilyOnGlass())) window.widgetWipe('signout'); });
    const refuseKey = (on) => page.evaluate((on) => {
      if (!window.__zzRealSet) window.__zzRealSet = Storage.prototype.setItem;
      const real = window.__zzRealSet;
      Storage.prototype.setItem = on ? function (k, v) { if (k === 'cubby-widget-family') throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); } : real;
    }, on);
    await written({ babies: [ROBIN] });
    await page.evaluate(() => { widgetWipe('switch'); window.LL.hhBooted = (window.LL.hhBooted || 0) + 1; });   // an empty, unmarked glass
    await reset(); await refuseKey(true);
    await page.evaluate(() => { addEvent({ type: 'feed', method: 'bottle', amount: 60, time: Date.now() }); render(); });
    await sleep(750);
    await authNullWipe();
    const c4 = await log();
    await refuseKey(false);
    ok('C4 the key refused, a paint, then the auth-null wipe: no family is left on glass', !glassFamily(c4), c4.map((x) => x.op + (x.json ? ':' + parse(x.json).state + ':' + x.mark : '')));
    await reset(); await page.evaluate(() => { window.LL.hhBooted = (window.LL.hhBooted || 0) + 1; addEvent({ type: 'diaper', kind: 'wet', time: Date.now() }); render(); });
    await sleep(750);
    const c4b = await sets();
    ok('C4 the key storable again: the next paint writes, marked with the account\'s uid', c4b.length === 1 && parse(c4b[0].json).state === 'ok' && c4b[0].mark === 'uMum', c4b.map((x) => x.mark));
    await reset(); await refuseKey(true);
    await page.evaluate(() => { addEvent({ type: 'feed', method: 'bottle', amount: 70, time: Date.now() }); render(); });
    await sleep(750);
    const c4c = await sets();
    await refuseKey(false);
    ok('C4 the key already this account\'s: a refused store still lets the write go (nothing new to keep)', c4c.length === 1 && c4c[0].mark === 'uMum', c4c.map((x) => x.mark));
    /* C5: the family is the booted household's (LL.hhUid). Her old household finishing its boot while the new
       account's resolves raises LL.hhBooted with HER family on the page: it is never written under his uid. */
    await reset();
    await page.evaluate(() => { window.LL.hhUid = 'uA'; window.LL.hhBooted = (window.LL.hhBooted || 0) + 1; addEvent({ type: 'diaper', kind: 'wet', time: Date.now() }); render(); });
    await sleep(750);
    const c5 = await sets();
    ok('C5 the page is uA\'s (her household, her entry) while uMum is signed in: no family is written', !c5.some((x) => /^(ok|quiet)$/.test(parse(x.json).state)), c5.map((x) => parse(x.json).state + ':' + x.mark));
    await reset();
    await page.evaluate(() => { window.LL.hhUid = 'uMum'; addEvent({ type: 'feed', method: 'bottle', amount: 80, time: Date.now() }); render(); });
    await sleep(750);
    const c5b = await sets();
    await page.evaluate(() => { delete window.LL.hhUid; });
    ok('C5 her own household booted: the next paint writes, marked with her uid', c5b.length === 1 && parse(c5b[0].json).state === 'ok' && c5b[0].mark === 'uMum', c5b.map((x) => parse(x.json).state + ':' + x.mark));

    console.log('\nD. every wipe trigger');
    await written({ babies: [], pregnancy: { stage: 'expecting', due: 70, ownerUid: 'uMum' } });
    await reset();
    await page.evaluate(() => endPregnancy(true));
    await sleep(600);
    ok('D endPregnancy(true) on her own pregnancy records clear', (await log()).some((x) => x.op === 'clear') && (await page.evaluate(() => !state.pregnancy)), await log());
    await page.evaluate(() => { if (typeof closeSheet === 'function') closeSheet(); });
    await written({ babies: [], pregnancy: { stage: 'expecting', due: 70, ownerUid: 'uMum' } });
    await reset();
    await page.evaluate(() => { state.lossHolding = { uMum: { at: Date.now() } }; state.pregnancy = null; render(); });
    await sleep(300);
    ok('D a lossHolding arriving for the viewer, then render(): clear', (await log()).filter((x) => x.op === 'clear').length === 1, await log());
    await written({ babies: [ROBIN] });
    await reset();
    await page.evaluate(() => window.LL.signOut());
    await sleep(300);
    const so = await log(); const so1 = parse((so.filter((x) => x.op === 'set').pop() || {}).json);
    ok('D LL.signOut() records clear, then a signedOut snapshot', so.length >= 2 && so[0].op === 'clear' && so1.state === 'signedOut', so.map((x) => x.op));
    ok('B, C, D: no page errors', errors.length === 0, errors.slice(0, 3));
    ok('B, C, D: no Firestore internal assertion on the console or thrown, across every wipe', fsErrs.length === 0, fsErrs.slice(0, 3));
    /* The companion: stage one on the console and the same collector must catch it, so the line above can go red. */
    await page.evaluate(() => console.error('FIRESTORE (10.12.2) INTERNAL ASSERTION FAILED: staged by the test'));
    await sleep(150);
    ok('D the Firestore-assertion collector catches a staged one (so the line above can go red)', fsErrs.some((t) => /staged by the test/.test(t)), fsErrs);
  } finally { await browser.close(); }

  /* The closure exits, which cannot run in ?e2e=1 without an account: read in source order. */
  const STORE = read('app/store-firebase.js');
  const after = (body, marker, call) => { if (!body) return false; const a = body.indexOf(marker), b = body.indexOf(call); return a >= 0 && b > a && !/\bawait\b/.test(body.slice(a, b)); };
  const del = liftStore(STORE, 'window.LL.deleteAccount = async function');
  ok('D deleteAccount calls widgetWipe(\'delete\') right after window.__cubbyDeleting = true;', after(del, 'window.__cubbyDeleting = true;', "widgetWipe('delete')"));
  const acc = liftStore(STORE, 'function showAccessLost(');
  ok('D showAccessLost calls widgetWipe(\'accessLost\') right after accessLostShown = true;', after(acc, 'accessLostShown = true;', "widgetWipe('accessLost')"));
  const jpi = liftStore(STORE, 'async function joinPendingInvite(');
  const reloads = jpi ? jpi.split('location.reload').slice(0, -1) : [];
  ok('D joinPendingInvite calls widgetWipe(\'switch\') before each location.reload', reloads.length === 2 && reloads.every((seg) => {
    const w = seg.lastIndexOf("widgetWipe('switch')"); return w >= 0 && seg.indexOf('setTimeout', w) > w; }), reloads.length);
  const so2 = liftStore(STORE, 'window.LL.signOut = async function');
  ok('D LL.signOut wipes first, before the flush', !!so2 && so2.indexOf("widgetWipe('signout')") > 0 && so2.indexOf("widgetWipe('signout')") < so2.indexOf('pushNow'));
  /* B4: a household listener that errored (refused, the family gone) is never read as live again on an OS 'online'
     event, which trusts hhFromCache. A real refusal on the emulator trips the Firestore SDK's own internal assertion
     (10.12.2, "Unexpected state"), so the error callback is read here rather than driven. */
  const meta = STORE.slice(STORE.indexOf('unsub.push(hhRef.onSnapshot({ includeMetadataChanges: true }'));
  const metaErr = (/\}, function \(\) \{([^}]*)\}\)\);/.exec(meta.slice(0, 900)) || [])[1] || '';
  ok('D the household metadata listener\'s error callback sets LL.live false and hhFromCache true', /window\.LL\.live = false;/.test(metaErr) && /hhFromCache = true;/.test(metaErr), metaErr.trim());
  const td = liftStore(STORE, 'function teardown(');
  ok('D teardown resets LL.hhBooted, LL.hhUid, LL.live and LL.liveAt', !!td && /LL\.hhBooted = 0/.test(td) && /LL\.hhUid = null/.test(td) && /LL\.live = false/.test(td) && /LL\.liveAt = 0/.test(td));
  const mb = liftStore(STORE, 'function maybeBoot(');
  ok('D maybeBoot sets LL.hhUid to its own account before LL.hhBooted rises', !!mb && mb.indexOf('window.LL.hhUid = user.uid;') > 0 && mb.indexOf('window.LL.hhUid = user.uid;') < mb.indexOf('window.LL.hhBooted = ++hhBootSeq'), (mb || '').slice(0, 80));
  /* A sign-out that never went through LL.signOut (a refused token, an account disabled elsewhere, another tab) lands
     in onAuthStateChanged with no user and runs teardown: the glass must forget the family there too, first. */
  const oas = liftStore(STORE, 'auth.onAuthStateChanged(async function (user) {');
  const noUser = oas ? (oas.split('\n').find((l) => /if \(!user\) \{/.test(l)) || '') : '';
  ok('D onAuthStateChanged with no user calls widgetWipe(\'signout\') before teardown()', noUser.indexOf("widgetWipe('signout')") >= 0 && noUser.indexOf("widgetWipe('signout')") < noUser.indexOf('teardown()'), noUser.trim());
}

/* E (B2, privacy): the pre-bridge race. Signed out, the real store's auth answer (no ?e2e=1, nobody signed in; every
   request off this tree's server is refused, so nothing reaches Firebase) can come before app/native-bridge.js
   defines window.cubbyWidget, when the wipe has nothing to clear with. The family key ('cubby-widget-family', set
   before a family is written) stays, and native-bridge wipes when it arrives. Holding native-bridge.js's response
   stages the race for certain: deferred scripts run in order, so store-firebase.js runs and auth answers first. */
async function sectionE() {
  const BASE = (process.argv[2] || '').replace(/\/$/, '');
  console.log('\nE. the pre-bridge race: signed out before the bridge (B2)');
  if (!/^https?:\/\//.test(BASE)) { ok('E the gate gives this tree\'s base URL', false, BASE); return; }
  const nb = await fetchText(BASE + '/app/native-bridge.js'), sf = await fetchText(BASE + '/app/store-firebase.js');
  ok('E the served native-bridge.js and store-firebase.js are this tree\'s', nb === read('app/native-bridge.js') && sf === read('app/store-firebase.js'));
  const host = new URL(BASE).host;
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dlb = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dlb.downloadBehavior(), args: ['--no-sandbox', '--disable-gpu'] });
  /* One cold launch in a fresh browser context: marked says the family key is on the phone already (true is '1',
     a string is the uid it names), hold keeps native-bridge.js back until auth has answered. user, a uid, is an
     account Firebase restores from this phone's storage with no network (its reload is refused, so the SDK keeps
     her): the first auth answer is that account, as on a fresh page after a sign-in link. boom stages a page error,
     so the collector the last E line reads is seen catching one. Returns what reached the plugin and what the page said. */
  const API_KEY = (/apiKey:\s*"([^"]+)"/.exec(read('app/firebase-init.js')) || [])[1] || '';
  const launch = async (marked, hold, user, boom) => {
    const bctx = await browser.createBrowserContext({ downloadBehavior: dlb.downloadBehavior() });
    try {
      const page = await bctx.newPage();
      const errors = []; page.on('pageerror', (e) => errors.push(e.message));
      watchFs(page, errors);   // a console-only Firestore assertion counts as a page error here too
      await page.setRequestInterception(true);
      let held = null, offHost = 0;
      page.on('request', (r) => {
        let u; try { u = new URL(r.url()); } catch (e) { r.abort(); return; }
        /* Firestore's channel is held, never answered: nothing reaches Firebase, and the SDK is not handed a failed
           connection. A refusal makes it log "Could not reach Cloud Firestore backend" at error level on every launch
           with an account, which the Firestore collector rightly counts; a held channel stays silent for its 10 s
           online-state timeout, and each launch closes in about 2 s. Auth's requests are still refused (see above). */
        if (u.host === 'firestore.googleapis.com') { offHost++; return; }
        if (u.protocol !== 'data:' && u.host !== host) { offHost++; r.abort(); return; }
        if (hold && /\/app\/native-bridge\.js$/.test(u.pathname) && !held) { held = r; return; }
        r.continue();
      });
      await page.evaluateOnNewDocument((marked, user, key, boom) => {
        try { if (marked) localStorage.setItem('cubby-widget-family', marked === true ? '1' : marked); } catch (e) {}
        try {
          if (user) localStorage.setItem('firebase:authUser:' + key + ':[DEFAULT]', JSON.stringify({ uid: user, email: user + '@example.test',
            emailVerified: true, isAnonymous: false, providerData: [], createdAt: '1700000000000', lastLoginAt: '1700000000000', apiKey: key, appName: '[DEFAULT]',
            stsTokenManager: { refreshToken: 'r-' + user, accessToken: 'a-' + user, expirationTime: Date.now() + 3600000 } }));
        } catch (e) {}
        if (boom) window.addEventListener('DOMContentLoaded', () => { setTimeout(() => { throw new Error('staged page error'); }, 0); });
        const Z = window.__zz = { L: {}, log: [] };
        window.Capacitor = {
          isNativePlatform: () => true, getPlatform: () => 'ios',
          Plugins: {
            App: { addListener: (n, cb) => { Z.L[n] = cb; return Promise.resolve({ remove() {} }); }, getLaunchUrl: () => Promise.resolve({}) },
            CubbyWidget: {
              versions: () => { Z.log.push({ op: 'versions' }); return Promise.resolve({ snapshot: [1], shortcuts: ['feed', 'sleep', 'diaper'], inPlace: false }); },
              hasWidgets: () => { Z.log.push({ op: 'hasWidgets' }); return Promise.resolve({ value: true, kinds: { medium: 1, small: 0, lock: 0 } }); },
              setSnapshot: (a) => { Z.log.push({ op: 'set', json: a && a.json }); return Promise.resolve({ ok: true }); },
              clear: () => { Z.log.push({ op: 'clear' }); return Promise.resolve({ ok: true }); },
            },
          },
        };
      }, marked, user || null, API_KEY, !!boom);
      // Not awaited first: with native-bridge.js held, DOMContentLoaded waits for it.
      const nav = page.goto(BASE + '/app/', { waitUntil: 'domcontentloaded', timeout: 40000 }).catch(() => {});
      let race = null;
      if (hold) {
        const t = Date.now();
        while (!held && Date.now() - t < 15000) await sleep(50);
        await page.waitForFunction((u) => !!(window.LL && (u ? window.LL.authNull === false : window.LL.authNull === true)), { timeout: 20000 }, user || null).catch(() => {});
        race = await page.evaluate(() => ({ authNull: !!(window.LL && window.LL.authNull === true), answered: !!(window.LL && typeof window.LL.authNull === 'boolean'),
          uid: (window.LL && window.LL.auth && window.LL.auth.currentUser && window.LL.auth.currentUser.uid) || null, bridge: typeof window.cubbyWidget, key: localStorage.getItem('cubby-widget-family') }));
        if (held) held.continue();
      }
      await nav;
      await page.waitForFunction((u) => !!(window.LL && (u ? window.LL.authNull === false : window.LL.authNull === true)) && !!window.cubbyWidget, { timeout: 20000 }, user || null).catch(() => {});
      await sleep(1500);
      const out = await page.evaluate(() => ({ log: window.__zz.log.slice(), key: localStorage.getItem('cubby-widget-family'), authNull: !!(window.LL && window.LL.authNull === true),
        uid: (window.LL && window.LL.auth && window.LL.auth.currentUser && window.LL.auth.currentUser.uid) || null }));
      /* A later answer on the same page (no loop): the store's auth-null guard run again as it is written there (as
         leaveFamily and a second sign-out run it), and the account guard's key half, read once the launch settled. */
      const again = await page.evaluate(async (u) => {
        const n = window.__zz.log.length;
        if (window.LL && window.LL.authNull === true && typeof window.widgetWipe === 'function' && (typeof window.widgetFamilyOnGlass !== 'function' || window.widgetFamilyOnGlass())) window.widgetWipe('signout');
        await new Promise((r) => setTimeout(r, 300));
        return { extra: window.__zz.log.slice(n).map((x) => x.op), notOf: u && typeof window.widgetFamilyNotOf === 'function' ? window.widgetFamilyNotOf(u) : null };
      }, user || null);
      return Object.assign(out, { race, held: !!held, errors, offHost, again });
    } finally { await bctx.close(); }
  };
  const ops = (r) => r.log.map((x) => x.op + (x.json ? ':' + parse(x.json).state : ''));
  const wrote = (r) => r.log.filter((x) => x.op === 'clear' || x.op === 'set');
  try {
    const e1 = await launch(true, true);
    ok('E1 (staged: auth answered nobody before window.cubbyWidget existed, with a family key on the phone)',
      e1.held && !!e1.race && e1.race.authNull && e1.race.bridge === 'undefined' && e1.race.key === '1', { held: e1.held, race: e1.race });
    const c1 = e1.log.findIndex((x) => x.op === 'clear');
    const s1 = e1.log.findIndex((x, i) => i > c1 && x.op === 'set' && parse(x.json).state === 'signedOut');
    ok('E1 the bridge wipes when it arrives: clear, then a signedOut snapshot', c1 >= 0 && s1 > c1, ops(e1));
    ok('E1 and nothing but the signed-out snapshot is written', e1.log.filter((x) => x.op === 'set').every((x) => parse(x.json).state === 'signedOut'), ops(e1));
    ok('E1 the family key is gone once the clear has gone', e1.key === null, e1.key);
    ok('E1 a later auth-null answer on that page sends nothing more', e1.again.extra.length === 0, e1.again);
    /* E2, E3: the OS cleared the webview's storage (the key with it) and kept the glass, which can still hold her
       family. Nobody is signed in: the first answer wipes once, and never again on that page. */
    /* One clear, first, and nothing written but signedOut (whether the signedOut write follows depends on the binary
       having said its versions by then, which is not this guard's to decide). */
    const once = (r) => { const w = wrote(r); return w.filter((x) => x.op === 'clear').length === 1 && w[0].op === 'clear' && w.slice(1).every((x) => x.op === 'set' && parse(x.json).state === 'signedOut'); };
    const e2 = await launch(false, false);
    ok('E2 a signed-out cold launch with no family key: one clear, and nothing written but signedOut', e2.authNull && once(e2), ops(e2));
    ok('E2 (the plugin was there to call: the bridge asked versions and hasWidgets)', e2.log.some((x) => x.op === 'versions') && e2.log.some((x) => x.op === 'hasWidgets'), ops(e2));
    ok('E2 a later auth-null answer on that page sends nothing more (no loop)', e2.again.extra.length === 0, e2.again);
    const e3 = await launch(false, true);
    ok('E3 (staged: auth answered nobody before window.cubbyWidget existed, with no family key)', e3.held && !!e3.race && e3.race.authNull && e3.race.bridge === 'undefined' && e3.race.key === null, { held: e3.held, race: e3.race });
    ok('E3 the bridge wipes once when it arrives: one clear, and nothing written but signedOut', once(e3), ops(e3));
    ok('E3 a later auth-null answer on that page sends nothing more (no loop)', e3.again.extra.length === 0, e3.again);
    /* E4-E6 (an account over another on a fresh page): a sign-in link for B opened while A is signed in reloads the
       page (native-bridge routeUrl), so syncUid starts empty and only the family key can say the glass holds A's. */
    const e4 = await launch('uA', false, 'uB');
    ok('E4 (staged: the first auth answer is uB, with uA\'s family key on the phone)', e4.uid === 'uB' && !e4.authNull, { uid: e4.uid, authNull: e4.authNull, ops: ops(e4) });
    ok('E4 uB over uA\'s family on a fresh page: the glass is cleared, and no family is written for want of uB\'s household', e4.log.some((x) => x.op === 'clear')
      && !e4.log.some((x) => x.op === 'set' && /^(ok|quiet)$/.test(parse(x.json).state)), ops(e4));
    ok('E4 the family key is gone once the clear has gone', e4.key === null, e4.key);
    const e5 = await launch('uB', false, 'uB');
    ok('E5 uB with her own family key: no clear and no write (the switch wipe reads whose, it is not blind)', e5.uid === 'uB' && wrote(e5).length === 0 && e5.key === 'uB', { uid: e5.uid, key: e5.key, ops: ops(e5) });
    const e6 = await launch('uA', true, 'uB');
    ok('E6 (staged: uB answered before window.cubbyWidget existed, uA\'s key still on the phone)', e6.held && !!e6.race && e6.race.uid === 'uB' && !e6.race.authNull && e6.race.bridge === 'undefined' && e6.race.key === 'uA', { held: e6.held, race: e6.race });
    ok('E6 the bridge replays the switch wipe when it arrives: clear, the key gone, no family written', e6.log.some((x) => x.op === 'clear') && e6.key === null
      && !e6.log.some((x) => x.op === 'set' && /^(ok|quiet)$/.test(parse(x.json).state)), { key: e6.key, ops: ops(e6) });
    ok('E5 and the account guard still reads her key on that page', e5.again.notOf === false, e5.again);
    /* E8: an account's first answer with no key (the webview's storage cleared, the glass kept, or a fresh install
       over an old glass): it may be another account's family, so the glass is cleared, once. */
    const e8 = await launch(false, false, 'uB');
    ok('E8 (staged: the first auth answer is uB, with no family key on the phone)', e8.uid === 'uB' && !e8.authNull, { uid: e8.uid, authNull: e8.authNull, ops: ops(e8) });
    ok('E8 uB with no key on a fresh page: the glass is cleared, and no family is written for want of uB\'s household', e8.log.some((x) => x.op === 'clear')
      && !e8.log.some((x) => x.op === 'set' && /^(ok|quiet)$/.test(parse(x.json).state)), ops(e8));
    ok('E8 a later answer for uB on that page reads the key (no loop)', e8.again.notOf === false, e8.again);
    const e9 = await launch(false, true, 'uB');
    ok('E9 (staged: uB answered before window.cubbyWidget existed, with no family key)', e9.held && !!e9.race && e9.race.uid === 'uB' && !e9.race.authNull && e9.race.bridge === 'undefined' && e9.race.key === null, { held: e9.held, race: e9.race });
    ok('E9 the bridge replays that switch wipe when it arrives: clear, no family written', e9.log.some((x) => x.op === 'clear')
      && !e9.log.some((x) => x.op === 'set' && /^(ok|quiet)$/.test(parse(x.json).state)), ops(e9));
    ok('E no page errors on the eight launches', [e1, e2, e3, e4, e5, e6, e8, e9].every((r) => r.errors.length === 0), [e1, e2, e3, e4, e5, e6, e8, e9].map((r) => r.errors.slice(0, 2)));
    const e7 = await launch(false, false, null, true);
    ok('E7 the page-error collector catches a staged one (so the line above can go red)', e7.errors.some((m) => /staged page error/.test(m)), e7.errors);
  } finally { await browser.close(); }
}

(async () => {
  const idx = read('app/index.html');
  const mjs = await import(pathToFileURL(path.join(ROOT, 'workers/shared/since-rules.mjs')).href);
  const win = {};
  vm.runInNewContext(read('app/since-rules.js'), { window: win });
  const copies = { mjs, js: win.CubbySince };
  const copy = JSON.parse(read('docs/widgets/widget-copy.json'));

  /* Run one check against both copies; both must hold. */
  const both = (name, fn) => {
    const res = Object.keys(copies).map((k) => { try { return [k, !!fn(copies[k])]; } catch (e) { return [k, false, e.message]; } });
    ok(name, res.every((r) => r[1]), res.filter((r) => !r[1]).map((r) => r[0] + (r[2] ? ': ' + r[2] : '')).join(', '));
  };

  console.log('copies');
  ok('the browser copy defines every function, the constants and the copy map',
     ['sinceAnchor', 'babyAnchors', 'healthOpen', 'isTwins', 'monthMark', 'monthsOld', 'ageOf', 'monthMoments', 'sleepEventId', 'snapshotBaby', 'RULES', 'DEFAULTS', 'SNAPSHOT_VERSIONS']
       .every((k) => k in win.CubbySince) && typeof win.CubbyWidgetCopy === 'object');

  // The app's own functions, lifted.
  const home = vm.runInNewContext('(' + lift(idx, 'sinceAnchor') + ')');
  const homeAge = vm.runInNewContext('const now=()=>' + NOW + ';(' + lift(idx, 'ageString') + ')', { window: win });
  const appMv = (birth, at) => {
    const R = Date;
    function D(...a) { return a.length === 0 ? new R(at) : new R(...a); }
    D.prototype = R.prototype; D.now = () => at; D.parse = R.parse; D.UTC = R.UTC;
    return vm.runInNewContext('(' + lift(idx, 'monthiversary') + ')', { activeBaby: () => ({ birth }), Date: D, window: win })();
  };

  console.log('A1 sinceAnchor');
  const evs1 = [{ time: 1000, end: 5000 }, { time: 1000 }, { time: 1000, dur: 600 }, { time: 1000, dur: 0 }, { time: 1000, dur: -3 }, { time: 7, end: 0 }];
  const cases = [];
  ['sleep', 'feed', 'diaper'].forEach((t) => { evs1.forEach((ev) => cases.push({ t, ev })); cases.push({ t, ev: null }); });
  both('A1 sinceAnchor equals Home (lifted index.html:5151)', (m) => cases.every((c) => m.sinceAnchor(c.t, c.ev) === home(c.t, c.ev)));
  ok('A1 the lift is real: Home anchors a sleep at its end, a feed at its end', home('sleep', { time: 1, end: 9 }) === 9 && home('feed', { time: 1, dur: 5 }) === 6);

  console.log('A2 babyAnchors');
  const e2 = [
    { id: 'f-new', type: 'feed', babyId: 'b1', time: NOW - 1000, deleted: true },
    { id: 'f-old', type: 'feed', babyId: 'b1', time: NOW - 5000 },
    { id: 'f-other', type: 'feed', babyId: 'b2', time: NOW - 10 },
    { id: 's-open', type: 'sleep', babyId: 'b1', time: NOW - 20 },
    { id: 's-ended', type: 'sleep', babyId: 'b1', time: NOW - 9000, end: NOW - 8000 },
    { id: 'd1', type: 'diaper', babyId: 'b1', time: NOW - 7000 },
  ];
  const e2b = [
    { id: 'feed-100', type: 'feed', babyId: 'b1', time: NOW - 150 * 60000, dur: 40 * 60000 },
    { id: 'bottle-130', type: 'feed', babyId: 'b1', time: NOW - 90 * 60000 },
  ];
  both('A2 a deleted newer feed is ignored', (m) => m.babyAnchors(e2, 'b1').feed.id === 'f-old');
  both('A2 an open sleep is ignored; the ended one counts', (m) => m.babyAnchors(e2, 'b1').sleep.id === 's-ended');
  both('A2 newest by time, as Home: bottle at 1:30 beats a feed from 1:00 lasting 40 min', (m) => m.babyAnchors(e2b, 'b1').feed.id === 'bottle-130');
  both('A2 nappy found, and a baby with nothing gets nulls', (m) => m.babyAnchors(e2, 'b1').nappy.id === 'd1' && same(m.babyAnchors(e2, 'b9'), { feed: null, sleep: null, nappy: null }));
  both('A2 does not reorder the caller\'s array', (m) => { const c = e2.slice(); m.babyAnchors(c, 'b1'); return same(c, e2); });

  console.log('A3 healthOpen');
  const ill = (d, x) => [{ id: 'i1', babyId: 'b1', startedAt: NOW - d * DAY, ...x }];
  const temp = (d, x) => ({ id: 't' + d, type: 'temperature', babyId: 'b1', time: NOW - d * DAY, ...x });
  const H = (m, ills, evs, bid = 'b1') => m.healthOpen(ills, evs, bid, NOW);
  both('A3 open, started 3 days ago', (m) => H(m, ill(3), []) === true);
  both('A3 open, started 20 days ago, no entries since: Health goes back (F5)', (m) => H(m, ill(20), []) === false);
  both('A3 the same with a temperature 2 days ago', (m) => H(m, ill(20), [temp(2)]) === true);
  both('A3 a symptom and a medicine count too', (m) => H(m, ill(20), [{ ...temp(2), type: 'symptom' }]) === true && H(m, ill(20), [{ ...temp(2), type: 'medicine' }]) === true && H(m, ill(20), [{ ...temp(2), type: 'feed' }]) === false);
  both('A3 a deleted temperature does not count', (m) => H(m, ill(20), [temp(2, { deleted: true })]) === false);
  both('A3 an ended illness: false', (m) => H(m, ill(3, { endedAt: NOW - DAY }), []) === false);
  both('A3 another baby: her illness is not his, her temperature does not reopen his',
       (m) => H(m, ill(3, { babyId: 'b2' }), []) === false && H(m, ill(20), [temp(2, { babyId: 'b2' })]) === false);
  both('A3 the 14-day edge: 1 ms inside is open, exactly 14 days is closed',
       (m) => H(m, ill(0, { startedAt: NOW - 1209600000 + 1 }), []) === true && H(m, ill(0, { startedAt: NOW - 1209600000 }), []) === false);

  console.log('A4 isTwins');
  const kid = (id, birth) => ({ id, name: id, birth });
  const T = (m, a, b) => m.isTwins([kid('b1', U(2026, 10, 16, Math.floor(a / 100), a % 100)), kid('b2', U(2026, 10, 17, Math.floor(b / 100), b % 100))]);
  const base = U(2026, 10, 16, 12, 0);
  both('A4 twins born 23:50 and 00:10', (m) => T(m, 2350, 10) === true);
  both('A4 exactly 24h apart: twins; 24h + 1ms: siblings', (m) => m.isTwins([kid('b1', base), kid('b2', base + DAY)]) === true && m.isTwins([kid('b1', base), kid('b2', base + DAY + 1)]) === false);
  both('A4 three babies born together: never twins', (m) => m.isTwins([kid('b1', NOW), kid('b2', NOW), kid('b3', NOW)]) === false);
  both('A4 a missing or non-finite birth: never twins', (m) => m.isTwins([kid('b1', NOW), kid('b2', null)]) === false
    && m.isTwins([kid('b1', NOW), kid('b2', undefined)]) === false && m.isTwins([kid('b1', NOW), kid('b2', NaN)]) === false);
  both('A4 one baby: never twins', (m) => m.isTwins([kid('b1', NOW)]) === false);

  console.log('A5 ageOf');
  const pl = (a) => a.n + ' ' + a.unit + (a.n === 1 ? '' : 's') + ' old';
  const words = [];
  [0, 1, 13, 14, 59, 60, 729, 730, 800, 1500].forEach((d) => {
    const b = NOW - d * DAY;
    words.push({ d, home: homeAge(b), ours: (m) => pl(m.ageOf(b, NOW)) });
  });
  both('A5 ageOf at days 0,1,13,14,59,60,729,730 reads as ageString does', (m) => words.every((w) => w.ours(m) === w.home));
  both('A5 no birth or a birth in the future: null', (m) => m.ageOf(null, NOW) === null && m.ageOf(undefined, NOW) === null && m.ageOf(NOW + 2 * DAY, NOW) === null);

  console.log('A12 calendar months: a month turns on the birth date, or on the month\'s last day');
  {
    const L = (y, m, d, h = 9, mi = 0) => new Date(y, m, d, h, mi).getTime();
    const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);
    const age = (m, b, at) => { const a = m.ageOf(b, at); return a && a.n + ' ' + a.unit; };
    const homeAt = (b, at) => vm.runInNewContext('const now=()=>' + at + ';(' + lift(idx, 'ageString') + ')', { window: win })(b);
    const row = (name, birth, at, want) => {
      const [n, unit] = want.split(' ');
      both('A12 ' + name + ': ' + want, (m) => age(m, birth(), at()) === want);
      let said; try { said = homeAt(birth(), at()); } catch (e) { said = e.message; }
      ok('A12 ' + name + ': Home says the same', said === n + ' ' + unit + (n === '1' ? '' : 's') + ' old', said);
    };
    const at = (...a) => () => L(...a);
    row('the 3-month day, 91 days in, early in the day', at(2026, 8, 21, 14, 36), at(2026, 11, 21, 0, 5), '3 month');
    row('the night before it', at(2026, 8, 21, 14, 36), at(2026, 11, 20, 23, 55), '2 month');
    row('31 Jan birth, 30 Mar', at(2027, 0, 31), at(2027, 2, 30), '8 week');
    row('31 Jan birth, 31 Mar (59 days)', at(2027, 0, 31), at(2027, 2, 31), '2 month');
    row('31 Jan birth, 29 Apr', at(2027, 0, 31), at(2027, 3, 29), '2 month');
    row('31 Jan birth, 30 Apr', at(2027, 0, 31), at(2027, 3, 30), '3 month');
    row('29 Feb birth, 27 Feb a year on', at(2028, 1, 29), at(2029, 1, 27), '11 month');
    row('29 Feb birth, 28 Feb a year on', at(2028, 1, 29), at(2029, 1, 28), '12 month');
    row('29 Feb birth, the day before two', at(2028, 1, 29), at(2030, 1, 27), '23 month');
    row('29 Feb birth, 28 Feb two years on', at(2028, 1, 29), at(2030, 1, 28), '2 year');
    both('A12 a 31 Jan birth in a leap year turns one month on 29 Feb', (m) => m.monthsOld(L(2028, 0, 31), L(2028, 1, 29, 0, 5)) === 1 && m.monthsOld(L(2028, 0, 31), L(2028, 1, 28, 23, 55)) === 0);
    both('A12 a 29 Feb birth is one year old, as a moment, on 28 Feb', (m) => same(m.monthMoments(L(2028, 1, 29), L(2029, 1, 28), 1), [{ at: L(2029, 1, 28, 0, 0), unit: 'year', n: 1 }]));

    process.env.TZ = 'Europe/London';
    try {
      ok('A12 the DST zone is really on (28 Mar 2027 is 23 hours long)', L(2027, 2, 29, 0, 0) - L(2027, 2, 28, 0, 0) === 23 * 3600000);
      row('spring forward, the night before', at(2026, 11, 28, 14, 0), at(2027, 2, 27, 23, 30), '2 month');
      row('spring forward, the month day', at(2026, 11, 28, 14, 0), at(2027, 2, 28, 0, 30), '3 month');
      row('fall back, the night before', at(2027, 6, 31, 14, 0), at(2027, 9, 30, 23, 30), '2 month');
      row('fall back, the month day', at(2027, 6, 31, 14, 0), at(2027, 9, 31, 0, 30), '3 month');
      both('A12 the moment on the DST day starts at local midnight', (m) => m.monthMoments(L(2026, 11, 28, 14, 0), L(2027, 2, 28, 12, 0), 1)[0].at === L(2027, 2, 28, 0, 0));
    } finally { process.env.TZ = 'UTC'; }

    const births = [L(2027, 0, 31), L(2028, 1, 29), L(2027, 7, 30), L(2026, 8, 21, 14, 36)];
    both('A12 every month day for two years, the header says the moment\'s number', (m) => births.every((b) => {
      let seen = 0;
      for (let i = 1; i <= 800; i++) {
        const d = new Date(b); const now = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, 12, 0).getTime();
        const x = m.monthMoments(b, now, 1)[0];
        if (!x || x.at !== midnight(now)) continue;
        seen++;
        const months = x.unit === 'year' ? x.n * 12 : x.n;
        if (months === 1) continue;                     // still counted in weeks
        if (age(m, b, now) !== (months < 24 ? months + ' month' : months / 12 + ' year')) return false;
      }
      return seen === 24;
    }));

    const BIRTH = L(2026, 8, 21, 14, 36);
    const fn = (name, extra) => vm.runInNewContext('(' + lift(idx, name) + ')', Object.assign({ window: win, activeBaby: () => ({ birth: BIRTH }) }, extra));
    const tried = (name, test) => { let r; try { r = !!test(); } catch (e) { r = false; } ok(name, r); };
    tried('A12 the 3-month card covers from the 3-month day to the 4-month day', () => same(fn('monthWindow', { now: () => L(2026, 11, 21) })(3), [L(2026, 11, 21, 0, 0), L(2027, 0, 21, 0, 0)]));
    tried('A12 the keepsake age says 3 months on the day, and 3 months 1w a week later', () => fn('preciseAge')(BIRTH, L(2026, 11, 21, 0, 5)).full === '3 months'
      && fn('preciseAge')(BIRTH, L(2026, 11, 28)).full === '3 months 1w');
    tried('A12 the poster nudge stops on the day monthiversary starts (31 Jan birth)', () => {
      const due = (now) => { const R = Date; function D(...a) { return a.length === 0 ? new R(now) : new R(...a); }
        return fn('posterOfferDue', { posterOfferable: () => ({ birth: L(2026, 0, 31) }), hasSeen: () => false, posterOfferKey: () => 'k', now: () => now, Date: D })(); };
      return !!due(L(2026, 1, 27, 23, 55)) && due(L(2026, 1, 28, 0, 5)) === null;
    });
    const tag = idx.indexOf('<script src="since-rules.js"></script>');
    ok('A12 since-rules.js loads before the app\'s own script, so the first render has it', tag > 0 && tag < idx.indexOf('function ageString('));
  }

  console.log('A6 snapshotBaby');
  const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  const sb = (m, baby, extra) => m.snapshotBaby({ baby, events: [], illnesses: [], nap: null, now: NOW, label: () => null, ...extra });
  both('A6 25 emoji become 20 whole code points (Review Focus 3)', (m) => { const n = sb(m, kid('b1', NOW), {}).name.length && sb(m, { id: 'b1', name: '\u{1F600}'.repeat(25), birth: NOW }, {}).name; return Array.from(n).length === 20 && !LONE_SURROGATE.test(n); });
  both('A6 an Arabic name is kept, and trimmed', (m) => sb(m, { id: 'b1', name: '  ريم ', birth: NOW }, {}).name === 'ريم');
  both('A6 key order is the contract\'s, moments last', (m) => same(Object.keys(sb(m, kid('b1', NOW), {})), ['id', 'name', 'age', 'last', 'by', 'nap', 'healthOpen', 'moments']));
  const evs6 = [
    { id: 'f', type: 'feed', babyId: 'b1', time: NOW - 3 * 3600000, dur: 600000, authorId: 'u1' },
    { id: 's', type: 'sleep', babyId: 'b1', time: NOW - 5 * 3600000, end: NOW - 4 * 3600000, authorId: 'u2' },
  ];
  both('A6 last is the anchor, by is the label of the author, null when absent', (m) => {
    const s = sb(m, kid('b1', NOW - 30 * DAY), { events: evs6, label: (id) => (id === 'u1' ? 'Dad' : null) });
    return s.last.feed === NOW - 3 * 3600000 + 600000 && s.last.sleep === NOW - 4 * 3600000 && s.last.nappy === null
      && s.by.feed === 'Dad' && s.by.sleep === null && s.by.nappy === null;
  });
  both('A6 nap is { start, ack } when start is finite, else null', (m) => same(sb(m, kid('b1', NOW), { nap: { start: 5, ack: 9 } }).nap, { start: 5, ack: 9 })
    && same(sb(m, kid('b1', NOW), { nap: { start: 5 } }).nap, { start: 5, ack: null }) && sb(m, kid('b1', NOW), { nap: { start: 'x' } }).nap === null);

  console.log('A7 sleepEventId');
  both('A7 sleepEventId', (m) => m.sleepEventId('b1', 1700000000000) === 'sleep-b1-1700000000000');

  console.log('A8 rules');
  both('A8 RULES equal widget-copy.json, pendingMs included', (m) => deepEqual(m.RULES, copy.rules) && m.RULES.pendingMs === 10000);
  both('A8 DEFAULTS and SNAPSHOT_VERSIONS equal widget-copy.json', (m) => deepEqual(m.DEFAULTS, copy.defaults) && deepEqual(m.SNAPSHOT_VERSIONS, copy.snapshot.versions));
  ok('A8 CubbyWidgetCopy holds exactly the strings that are on "app"', deepEqual(win.CubbyWidgetCopy,
     Object.keys(copy.strings).filter((k) => copy.strings[k].on.includes('app')).reduce((o, k) => { o[k] = copy.strings[k].text; return o; }, {})));

  console.log('A9 the module stays pure');
  const dirty = (t) => /lossHolding|fetch\(/.test(t);
  ok('A9 the matcher is not blind: it finds both planted tokens', dirty('x = lossHolding') && dirty('await fetch(u)') && !dirty('const a = 1'));
  const clean = ['workers/shared/since-rules.mjs', 'workers/shared/widget-rules.mjs', 'app/since-rules.js'].every((p) => !dirty(read(p)));
  ok('A9 since-rules.mjs and widget-rules.mjs never mention lossHolding or fetch(', clean);

  console.log('A10 monthMoments (F10)');
  const MM = (m, birth, now = NOW, count) => m.monthMoments(birth, now, count);
  const ROBIN = U(2026, 7, 17, 9, 0);
  const mo = (y, m, d, unit, n) => ({ at: U(y, m, d), unit, n });
  both('A10 the day itself: month 3 today (before the birth hour), then month 4',
       (m) => same(MM(m, ROBIN), [mo(2026, 10, 17, 'month', 3), mo(2026, 11, 17, 'month', 4)]));
  both('A10 the day before: tomorrow\'s month 3 comes first',
       (m) => same(MM(m, ROBIN, U(2026, 10, 16, 23, 59, 59, 999)), [mo(2026, 10, 17, 'month', 3), mo(2026, 11, 17, 'month', 4)]));
  both('A10 the day after: month 3 is gone, months 4 and 5',
       (m) => same(MM(m, ROBIN, U(2026, 10, 18, 0, 0)), [mo(2026, 11, 17, 'month', 4), mo(2027, 0, 17, 'month', 5)]));
  both('A10 a birth on 31 Jan: month 1 is 28 Feb (the month\'s last day), month 2 is 31 Mar',
       (m) => same(MM(m, U(2026, 0, 31, 9, 0), U(2026, 1, 1, 12, 0)), [mo(2026, 1, 28, 'month', 1), mo(2026, 2, 31, 'month', 2)]));
  ok('A10 a birth on 31 Jan matches the app: monthiversary() says 1 on 28 Feb and null on 27 Feb',
     appMv(U(2026, 0, 31, 9, 0), U(2026, 1, 28, 0, 5)) === 1 && appMv(U(2026, 0, 31, 9, 0), U(2026, 1, 27, 23, 55)) === null);
  both('A10 month 12 reads as 1 year, then month 13',
       (m) => same(MM(m, U(2025, 10, 17, 9, 0)), [mo(2026, 10, 17, 'year', 1), mo(2026, 11, 17, 'month', 13)]));
  both('A10 month 23, then month 24 as 2 years',
       (m) => same(MM(m, U(2024, 11, 17, 9, 0)), [mo(2026, 10, 17, 'month', 23), mo(2026, 11, 17, 'year', 2)]));
  both('A10 month 24 is 2 years; 25 to 35 are skipped, so 3 years comes next',
       (m) => same(MM(m, U(2024, 10, 17, 9, 0)), [mo(2026, 10, 17, 'year', 2), mo(2027, 10, 17, 'year', 3)]));
  both('A10 month 25 is skipped: nothing today, 3 and 4 years next',
       (m) => same(MM(m, U(2024, 9, 17, 9, 0)), [mo(2027, 9, 17, 'year', 3), mo(2028, 9, 17, 'year', 4)]));
  both('A10 born today: the birth day is never a moment; month 1 is 17 Dec',
       (m) => same(MM(m, U(2026, 10, 17, 1, 0)), [mo(2026, 11, 17, 'month', 1), mo(2027, 0, 17, 'month', 2)]));
  both('A10 no birth date: [] for null, undefined and NaN', (m) => [null, undefined, NaN].every((b) => same(MM(m, b), [])));
  both('A10 count: 1 gives one, the default gives two, 0 gives none', (m) => MM(m, ROBIN, NOW, 1).length === 1 && MM(m, ROBIN).length === 2 && MM(m, ROBIN, NOW, 0).length === 0);
  both('A10 snapshotBaby carries moments: monthMoments of its birth, [] with none',
       (m) => same(sb(m, kid('b1', ROBIN), {}).moments, MM(m, ROBIN)) && same(sb(m, kid('b2', null), {}).moments, []));

  console.log('A11 the two copies and the generator agree');
  const outs = (m) => ({
    a: cases.map((c) => m.sinceAnchor(c.t, c.ev)), b: m.babyAnchors(e2, 'b1'), h: [H(m, ill(3), []), H(m, ill(20), [temp(2)])],
    t: T(m, 2350, 10), age: [0, 13, 14, 60, 730].map((d) => m.ageOf(NOW - d * DAY, NOW)), mm: MM(m, ROBIN),
    s: sb(m, kid('b1', ROBIN), { events: evs6, label: (id) => id }), id: m.sleepEventId('b1', 5), R: m.RULES, D: m.DEFAULTS, V: m.SNAPSHOT_VERSIONS,
  });
  ok('A11 the .mjs and the generated .js return deepEqual results', deepEqual(outs(mjs), outs(win.CubbySince)));
  const gen = require('../tools/widget_gen.js').generate(ROOT);
  ok('A11 every generated file on disk is what the generator writes now',
     Object.keys(gen).every((p) => read(p) === gen[p]), Object.keys(gen).filter((p) => read(p) !== gen[p]).join(', '));
  ok('A11 index.html loads since-rules.js before native-bridge.js; the service worker precaches it',
     idx.indexOf('<script src="since-rules.js"></script>') > 0 && idx.indexOf('<script src="since-rules.js">') < idx.indexOf('<script defer src="native-bridge.js">')
     && read('app/sw.js').includes("'/app/since-rules.js',"));

  try { await sectionA12(win, idx); } catch (e) { ok('A12 ran to its end', false, e && e.stack); }
  try { await sectionBCD(idx); } catch (e) { ok('B, C and D ran to their end', false, e && e.stack); }
  try { await sectionE(); } catch (e) { ok('E ran to its end', false, e && e.stack); }

  console.log('\nWIDGET-SNAPSHOT: ' + (fail ? 'FAIL' : 'PASS') + ' (' + pass + ' ok, ' + fail + ' failed)');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('  FAIL ' + (e && e.stack || e)); console.log('\nWIDGET-SNAPSHOT: FAIL'); process.exit(1); });
