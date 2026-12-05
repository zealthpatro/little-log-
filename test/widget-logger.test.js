/* Home-screen widgets, plan 1 Task 1-lite: every new log carries its author (founder decision F7, "Last feed · Dad").
 *
 *   node test/widget-logger.test.js <base-url>     (tools/gates.js passes THIS tree's URL)
 *
 * Section 1 (browser, ?e2e=1): each of the nine doors that writes an entry stamps the signed-in uid through
 *   stampAuthor; signed out an entry carries NO authorId key (never 'local'), routinePayload and importCommit
 *   included; an author an entry already has is kept; a stray 'local' is replaced. The clock is pinned to a
 *   day, an hour and the UTC zone.
 * Section 3 (browser, plan 1 Task 8): the snapshot's `by` is widgetByLabel's circle label, null for the viewer's own
 *   entries; lockScreen is exactly { hide }.
 * Section 2 (Node): the sync layer is NOT changed by this task. authorToWrite is lifted from
 *   app/store-firebase.js and TODAY'S rule is pinned, so a later change to it has to flip a row on purpose.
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0, finished = false;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
// A hang (a promise nothing settles) empties the event loop and exits 0 by default; a stuck browser holds it open.
// Both end here as a failure. The timer is unref'd so a clean run is not kept waiting for it.
process.on('beforeExit', () => { if (!finished) { console.log('  FAIL the run ended before its summary (something awaited never settled)'); console.log('WIDGET-LOGGER: FAIL'); process.exit(1); } });
// Any other early exit (an explicit process.exit(0) mid-run) is caught here: the exit code is forced to 1.
process.on('exit', () => { if (!finished) { console.log('  FAIL the run exited before its summary'); process.exitCode = 1; } });
setTimeout(() => { if (!finished) { console.log('  FAIL the run did not finish in 150 s'); console.log('WIDGET-LOGGER: FAIL'); process.exit(1); } }, 150000).unref();

const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
// The whole `function name(...) {...}` declaration, by brace matching (the same lift as test/blob-merge.test.js).
function lift(src, name) {
  const m = new RegExp('\\n\\s*(?:async\\s+)?function ' + name + '\\s*\\(').exec(src);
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

/* ---------------------------------------------------------------- Section 2 (Node) */
async function section2() {
  console.log('\n2. the sync layer is unchanged: today\'s author rule, pinned');
  const parts = ['noteServerAuthor', 'authorToWrite'].map((n) => [n, lift(STORE, n)]);
  parts.forEach(([n, src]) => ok('app/store-firebase.js has ' + n, !!src));
  if (parts.some((p) => !p[1])) return;
  const code = parts.map((p) => p[1]).join('\n');
  const mk = () => { const ctx = { serverAuthor: {} }; vm.createContext(ctx); vm.runInContext(code, ctx); return ctx; };
  const w = (ctx, id, ev, uid) => vm.runInContext('authorToWrite(' + JSON.stringify(id) + ',' + JSON.stringify(ev) + ',' + JSON.stringify(uid) + ')', ctx);
  const note = (ctx, id, data) => vm.runInContext('noteServerAuthor(' + JSON.stringify(id) + ',' + JSON.stringify(data) + ')', ctx);

  { const c = mk(); ok('(a) a create with no author writes the writer', w(c, 'e1', { id: 'e1' }, 'uMum') === 'uMum'); }
  { const c = mk(); ok('(b) a create stamped local writes the writer', w(c, 'e2', { id: 'e2', authorId: 'local' }, 'uMum') === 'uMum'); }
  { const c = mk(); note(c, 'e3', { id: 'e3', authorId: 'uDad' });
    ok('(c) an update of an entry the server holds WITH an author keeps that author', w(c, 'e3', { id: 'e3' }, 'uMum') === 'uDad');
    ok('(c2) and keeps it when the local copy names someone else', w(c, 'e3', { id: 'e3', authorId: 'uOther' }, 'uMum') === 'uDad'); }
  { const c = mk(); note(c, 'e4', { id: 'e4' });
    ok('(d) today\'s rule: editing an entry with no author names the editor', w(c, 'e4', { id: 'e4' }, 'uMum') === 'uMum', w(c, 'e4', { id: 'e4' }, 'uMum')); }
}

/* ---------------------------------------------------------------- Section 1 (browser) */
async function section1() {
  console.log('\n1. every door stamps the signed-in uid; signed out an entry has no author at all');
  const src = await fetchText(BASE + '/app/index.html');
  ok('the served app is the real file, not a 404 page', src.length > 200000, src.length);
  ok('the served app/index.html contains stampAuthor', src.indexOf('function stampAuthor(') >= 0);

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), args: ['--no-sandbox', '--disable-gpu'] });
  try {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.emulateTimezone('UTC');
    const PIN = Date.UTC(2026, 5, 15, 13, 0, 0); // 15 Jun 2026, 13:00 UTC
    await page.evaluateOnNewDocument((pin) => {
      const R = Date, shift = pin - R.now();
      function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
      D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
      window.Date = D;
    }, PIN);
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
    await page.waitForFunction(() => typeof addEvent === 'function' && typeof state !== 'undefined', { timeout: 20000 });

    // Two babies, a ritual, and fresh timers for each timer door. window.LL is assigned ONTO, never replaced.
    const seed = () => page.evaluate((pin) => {
      const t0 = Date.now();
      state.babies = [
        { id: 'b1', name: 'Robin', birth: t0 - 60 * 86400000, sex: 'F', routines: [{ id: 'rt1', title: 'Bottle', time: '07:00', evType: 'feed', done: {} }], doctors: [], allergies: [] },
        { id: 'b2', name: 'Wren', birth: t0 - 60 * 86400000, sex: 'M', routines: [], doctors: [], allergies: [] },
      ];
      state.activeBabyId = 'b1'; state.events = []; state.timers = {};
    }, PIN);
    const signIn = (uid) => page.evaluate((u) => { window.LL = window.LL || {}; window.LL.auth = u ? { currentUser: { uid: u } } : null; }, uid);
    const timers = () => page.evaluate(() => { state.timers = { b1: { sleep: { start: Date.now() - 40 * 60000 }, feed: { start: Date.now() - 40 * 60000, side: 'L' } } }; });
    const run = (fn, arg) => page.evaluate((f, a) => {
      const before = new Set(state.events.map((e) => e.id));
      new Function('a', f)(a);
      return state.events.filter((e) => !before.has(e.id)).map((e) => JSON.parse(JSON.stringify(e)));
    }, fn, arg);
    const noKey = (e) => !!e && !('authorId' in e);

    await seed(); await signIn('uMum');
    let r = await run("addEvent({ type: 'diaper', kind: 'wet', time: Date.now() })");
    ok('addEvent stamps the signed-in uid', r.length === 1 && r[0].authorId === 'uMum', r);
    r = await run("addEvent({ type: 'diaper', kind: 'wet', time: Date.now(), authorId: 'local' })");
    ok('an entry that arrives stamped local becomes the signed-in uid (stampAuthor treats local as absent)', r.length === 1 && r[0].authorId === 'uMum', r);
    r = await run("addEvent({ type: 'diaper', kind: 'wet', time: Date.now(), authorId: 'uDad' })");
    ok('an existing author is kept', r.length === 1 && r[0].authorId === 'uDad', r);
    r = await run("targetSetAll(); commitEvent({ type: 'feed', method: 'bottle', amount: 90, time: Date.now() })");
    ok('commitEvent stamps every target (Both)', r.length === 2 && r.every((e) => e.authorId === 'uMum') && new Set(r.map((e) => e.babyId)).size === 2, r);
    await timers();
    r = await run("stopSleep('b1')");
    ok('stopSleep stamps', r.length === 1 && r[0].type === 'sleep' && r[0].authorId === 'uMum', r);
    await timers();
    r = await run("logTimes = { when: Date.now(), end: Date.now() }; saveSleepCorrect('b1')");
    ok('saveSleepCorrect stamps', r.length === 1 && r[0].type === 'sleep' && r[0].authorId === 'uMum', r);
    await timers();
    r = await run("stopFeed('b1')");
    ok('stopFeed stamps', r.length === 1 && r[0].type === 'feed' && r[0].authorId === 'uMum', r);
    await timers();
    r = await run("logTimes = { when: Date.now(), end: Date.now() }; saveFeedCorrect('b1')");
    ok('saveFeedCorrect stamps', r.length === 1 && r[0].type === 'feed' && r[0].authorId === 'uMum', r);
    r = await run("toggleRoutine('rt1')");
    ok('toggleRoutine stamps (via routinePayload)', r.length === 1 && r[0].fromRoutine === true && r[0].authorId === 'uMum', r);
    r = await run("setBirthWeight(state.babies[0], { weight: 3.3, wUnit: 'kg' })");
    ok('setBirthWeight stamps the uid, not local', r.length === 1 && r[0].birthWeight === true && r[0].authorId === 'uMum', r);
    r = await run("importDraft = { total: 1, take: [{ type: 'feed', method: 'bottle', amount: 100, time: Date.now() - 3600000, authorId: 'someone-in-the-file' }], skip: {}, names: {}, cap: false }; importCommit()");
    ok('importCommit stamps the importer, not a name inside the file', r.length === 1 && r[0].imported === true && r[0].authorId === 'uMum', r);

    // Signed out: no authorId key at all, on every door that has no uid to give.
    await seed(); await signIn(null);
    r = await run("addEvent({ type: 'diaper', kind: 'wet', time: Date.now() })");
    ok('signed out: addEvent has no authorId key, never local', r.length === 1 && noKey(r[0]), r);
    // The production shape: Firebase has loaded and nobody is signed in, so auth exists with currentUser null.
    await page.evaluate(() => { window.LL.auth = { currentUser: null }; });
    r = await run("addEvent({ type: 'diaper', kind: 'wet', time: Date.now() })");
    const r2 = await run("setBirthWeight(state.babies[0], { weight: 3.2, wUnit: 'kg' })");
    ok('signed out with auth loaded (currentUser null): addEvent and setBirthWeight carry no authorId key', r.length === 1 && noKey(r[0]) && r2.length === 1 && noKey(r2[0]), { r, r2 });
    await signIn(null);
    r = await run("setBirthWeight(state.babies[1], { weight: 3.1, wUnit: 'kg' })");
    ok('signed out: setBirthWeight has no authorId key, never local', r.length === 1 && noKey(r[0]), r);
    r = await run("toggleRoutine('rt1')");
    ok('signed out: toggleRoutine (routinePayload) has no authorId key, never local', r.length === 1 && r[0].fromRoutine === true && noKey(r[0]), r);
    r = await run("importDraft = { total: 1, take: [{ type: 'feed', method: 'bottle', amount: 100, time: Date.now() - 3600000 }], skip: {}, names: {}, cap: false }; importCommit()");
    ok('signed out: importCommit has no authorId key, never local', r.length === 1 && r[0].imported === true && noKey(r[0]), r);
    r = await run("targetSetAll(); commitEvent({ type: 'feed', method: 'bottle', amount: 91, time: Date.now() })");
    ok('signed out: commitEvent (Both) has no authorId key', r.length === 2 && r.every(noKey), r);
    ok('stampAuthor never throws without LL or auth', await page.evaluate(() => { const real = window.LL; window.LL = undefined; try { const e = stampAuthor({ id: 'x' }); return !('authorId' in e); } catch (x) { return false; } finally { window.LL = real; } }));
    ok('stampAuthor never throws even when reading window.LL.auth throws, and leaves the entry untouched', await page.evaluate(() => {
      const real = window.LL;
      window.LL = { get auth() { throw new Error('x'); } };
      try { const ev = { id: 'y' }; const out = stampAuthor(ev); return out === ev && !('authorId' in ev); } catch (e) { return false; } finally { window.LL = real; }
    }));

    /* Section 3 (plan 1 Task 8): who logged it reaches the snapshot as a circle label, never the viewer's own name. */
    console.log('\n3. the snapshot names who logged the last entry, never the viewer');
    const s3 = await page.evaluate(() => {
      try {
        const t0 = Date.now();
        state.babies = [{ id: 'b1', name: 'Robin', birth: t0 - 60 * 86400000, sex: 'F', routines: [], doctors: [], allergies: [] }];
        state.activeBabyId = 'b1'; state.timers = {}; state.illnesses = []; state.lossHolding = null; state.pregnancy = null;
        state.events = [
          { id: 'f1', type: 'feed', method: 'bottle', amount: 90, babyId: 'b1', time: t0 - 3600000, authorId: 'uDad' },
          { id: 'd1', type: 'diaper', kind: 'wet', babyId: 'b1', time: t0 - 1800000, authorId: 'uMum' },
        ];
        window.LL.auth = { currentUser: { uid: 'uMum', getIdToken: () => Promise.resolve('test') } };
        window.LL.memberInfo = { uMum: { relationship: 'Mum' }, uDad: { relationship: 'Dad' } };
        window.LL.formerMemberInfo = {};
        window.LL.hhBooted = 1; window.LL.live = true; window.LL.liveAt = t0;
        const ctx = Object.assign(widgetSnapshotCtx(), { binary: { snapshot: [1], shortcuts: ['feed', 'sleep', 'diaper'] } });
        return { snap: window.CubbyWidgetSnapshot.buildWidgetSnapshot(ctx) };
      } catch (e) { return { err: String(e && e.message) }; }
    });
    const by = s3.snap && s3.snap.babies && s3.snap.babies[0] && s3.snap.babies[0].by;
    ok('3 viewer uMum: last feed by uDad reads Dad; her own nappy and the empty sleep read null', JSON.stringify(by) === JSON.stringify({ feed: 'Dad', sleep: null, nappy: null }), s3.err || by);
    ok('3 lockScreen is exactly { hide }', !!s3.snap && JSON.stringify(s3.snap.lockScreen) === JSON.stringify({ hide: false }), s3.err || (s3.snap && s3.snap.lockScreen));
    ok('no page errors', errs.length === 0, errs.slice(0, 3));
  } finally { await browser.close(); }
}

(async () => {
  if (!BASE) { console.error('usage: node test/widget-logger.test.js <base-url>  (tools/gates.js gives THIS tree\'s URL)'); finished = true; process.exit(2); }
  try { await section1(); } catch (e) { fail++; console.log('  FAIL section 1 threw: ' + (e && e.message)); }
  try { await section2(); } catch (e) { fail++; console.log('  FAIL section 2 threw: ' + (e && e.message)); }
  finished = true;
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('WIDGET-LOGGER: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
