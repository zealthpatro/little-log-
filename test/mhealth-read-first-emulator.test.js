/* A phone of hers waits for the server's answer before it writes any of her health, and keeps what she did
 * in the meantime.
 *
 * Each of her own health docs (households/{hid}/mhealth/{uid}/cat/{category}) is written whole, from what
 * the phone holds. A phone signing in holds nothing for it yet (or only the empty defaults the app fills
 * in), and a phone used before is handed its saved copy first, which can be older than the server. A write
 * from either replaces what the server holds. The REAL app/store-firebase.js client on several phones, the
 * Firestore + Auth emulators and the real firestore.rules:
 *
 *   0  She starts her pregnancy on a phone and a "not there" for her journey lands on the echo of her first
 *      write, as the emulator sent in CI: her journey stays on the phone (0.1, 0.2). Once the server has shown
 *      it, the same "not there" takes it away (0.3).
 *   1  Maya saves her weights on her first phone. Her second phone signs in with her own mhealth read HELD
 *      (a staged slow answer) while she ticks the checklist, and that push really goes out. Her health on
 *      the server must be exactly what it was (1.1). Changing who sees it is refused meanwhile (1.2). A
 *      weight she logs meanwhile is not written yet (1.3).
 *   2  Then the server answers. Her saved weights AND the one she logged are on that phone (2.1) and on the
 *      server (2.2): nothing of either is lost. A weight she saves now goes straight out (2.3).
 *   3  A RETURNING phone: her tablet, used before, so it holds a saved copy. Her phone then saves a newer
 *      weight and a care team. The tablet opens with the server's answer held: it folds its older copy,
 *      she ticks the checklist, and the server must still hold the newer weight (3.1) and the care team
 *      only the server had (3.2). Once the server answers, the tablet shows both (3.3).
 *   4  NO CONNECTION: a phone used before opens with the server unreachable, she logs a weight (4.1), the
 *      page reloads still unreachable and the weight is still there (4.2), then the connection returns and
 *      it is written beside her saved weights (4.3, 4.4).
 *   5  A REFUSED LISTEN: her own read is refused for the first few seconds. The phone listens again on its
 *      own, her record arrives (5.1) and what she logs is written (5.2).
 *
 * MUTANTS, every run: M1 the sync guard taken out (1.1 red), M2 the sharing guard taken out (1.2 red), M3
 * the guard opening on the saved copy instead of the server's answer (section 3 red), M4 and M5 no keeping
 * what she did before the answer (sections 2 and 4 red), M6 no listening again (section 5 red), M7 her outbox
 * not carrying it (4.2 red), M8 her outbox still carrying it once written (4.5 red), M9 any "not there" taking
 * her journey away, even on the echo of her own first write (0.1 red). Each must go red, or this test could not see the bug it is for.
 *
 *   node test/mhealth-read-first-emulator.test.js           (tools/gates.js: `mhealth-read-first-emu`)
 *   STORE_FROM=/path/to/store-firebase.js node test/mhealth-read-first-emulator.test.js
 *     (grade another version, e.g. main before the guard; the mutants are skipped)
 *
 * Ports: FS_PORT, AUTH_PORT, WEB_PORT, HUB_PORT, LOG_PORT, WS_PORT.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8717;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9717;
const WEB_PORT = Number(process.env.WEB_PORT) || 8718;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-readfirst';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const STORE_FROM = process.env.STORE_FROM || '';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-readfirst';
const DAY = 86400000;

let pass = 0, fail = 0;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 600) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.READ_FIRST_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-readfirst-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { READ_FIRST_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(firebaseBin, [
      'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}`
    ], { cwd: scratch, env, stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return;
}

/* ---------- emulator admin access (bypasses the rules) ---------- */
const FS_DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
function fromValue(v) {
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return new Date(v.timestampValue).getTime();
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(fromValue);
  if ('mapValue' in v) { const o = {}; const f = (v.mapValue && v.mapValue.fields) || {}; Object.keys(f).forEach((k) => { o[k] = fromValue(f[k]); }); return o; }
  return v;
}
async function adminGet(p) {
  const r = await fetch(FS_DOCS + p, { headers: ADMIN });
  if (r.status === 404) return null;
  const j = await r.json();
  return fromValue({ mapValue: { fields: j.fields || {} } });
}
// A document as the emulator holds it (its raw fields), and back: each mutant starts from the record the real
// run left, because a mutant that writes over her health (M1 does) must not be the next mutant's start.
async function adminRaw(p) {
  const r = await fetch(FS_DOCS + p, { headers: ADMIN });
  return r.status === 404 ? null : ((await r.json()).fields || {});
}
async function adminPut(p, fields) {
  const r = fields ? await fetch(FS_DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields }) })
    : await fetch(FS_DOCS + p, { method: 'DELETE', headers: ADMIN });
  if (!r.ok) throw new Error('admin put ' + p + ': ' + r.status);
}
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  while (Date.now() < stop) { v = await fn(); if (v) return v; await sleep(150); }
  return v;
}

/* A staged fault, installed in each phone before any script runs. It never changes what the app does, only
   WHEN an answer arrives. window.__holdMat = true queues every snapshot of her own mhealth collection until
   the test releases them (a slow read); 'server' lets the phone's saved copy through and queues the
   server's answer and everything after it (a phone used before, on a slow connection). Until
   window.__failListenUntil (a time), each listen to it is refused as permission-denied. */
const FAULTS = `(() => {
  // How many outboxes on this phone carry her health, read before the app does (a reload's hide wrote them).
  window.__matOutboxes = () => Object.keys(localStorage).filter((k) => k.indexOf('cubby-outbox:') === 0)
    .filter((k) => { try { return !!JSON.parse(localStorage.getItem(k)).mat; } catch (e) { return false; } }).length;
  try { window.__bootMat = window.__matOutboxes(); } catch (e) { window.__bootMat = -1; }
  let done = false;
  const tick = setInterval(() => {
    const F = window.firebase && window.firebase.firestore;
    if (done || !F || !F.Query || !F.DocumentReference) return;
    done = true; clearInterval(tick);
    /* Section 0: her journey listener, as the app gave it. window.__goneOnEcho hands it a "not there" right
       after the echo of her own first write, before the server has shown that write back, as the Firestore
       emulator did in CI when another write's answer overtook hers; __goneAfter records whether her journey
       was still on the phone straight after. window.__journeyGone(path) hands it the same "not there" later. */
    const GONE = { exists: false, metadata: { hasPendingWrites: false, fromCache: false }, data: () => undefined, get: () => undefined };
    const isJourney = (r) => /^households\\/[^/]+\\/pregnancy\\/[^/]+$/.test(String(r.path || ''));
    const cbs = {};
    window.__journeyGone = (p) => { if (cbs[p]) cbs[p](GONE); return !state.pregnancy; };
    const dSnap = F.DocumentReference.prototype.onSnapshot;
    F.DocumentReference.prototype.onSnapshot = function () {
      const args = Array.prototype.slice.call(arguments), i = args.findIndex((a) => typeof a === 'function');
      if (isJourney(this) && i >= 0) { const cb = args[i]; cbs[this.path] = cb; args[i] = function (doc) {
        const m = (doc && doc.metadata) || {};
        if (!m.fromCache) window.__journeyAnswered = true; // the server has answered her journey listen at least once
        if (doc && doc.exists && !m.hasPendingWrites) window.__journeyBack = true;
        const r = cb.apply(this, arguments);
        if (window.__goneOnEcho && doc && doc.exists && m.hasPendingWrites && !window.__journeyBack) {
          window.__goneOnEcho = false; cb(GONE); window.__goneAfter = !!state.pregnancy;
        }
        return r;
      }; }
      return dSnap.apply(this, args);
    };
    const qSnap = F.Query.prototype.onSnapshot;
    F.Query.prototype.onSnapshot = function () {
      const args = Array.prototype.slice.call(arguments);
      if (/\\/mhealth\\/[^/]+\\/cat$/.test(String(this.path || '')) && Date.now() < (window.__failListenUntil || 0)) {
        window.__listenFails = (window.__listenFails || 0) + 1;
        const onErr = args.filter((a) => typeof a === 'function')[1];
        setTimeout(() => { if (onErr) onErr(Object.assign(new Error('staged: permission-denied'), { code: 'permission-denied' })); }, 50);
        return function () {};
      }
      if (/\\/mhealth\\/[^/]+\\/cat$/.test(String(this.path || ''))) {
        const i = args.findIndex((a) => typeof a === 'function');
        if (i >= 0) { const cb = args[i]; args[i] = function (snap) {
          const q = (window.__heldMat = window.__heldMat || []);
          const fromServer = !(snap && snap.metadata && snap.metadata.fromCache);
          if (window.__holdMat === true || (window.__holdMat === 'server' && (fromServer || q.length))) { q.push(() => cb(snap)); return; }
          cb(snap);
        }; }
      }
      return qSnap.apply(this, args);
    };
    window.__faultsReady = true;
  }, 5);
})();`;

/* ---------- inner phase ---------- */
(async () => {
  console.log('\na second phone of hers waits for her saved health before it writes; real client, real rules ('
    + (process.env.RULES_FILE ? 'RULES_FILE=' + RULES_FILE : 'firestore.rules') + (STORE_FROM ? ', STORE_FROM=' + STORE_FROM : '') + ')\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')],
    { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  const REAL_STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
  const servedStore = await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`).then((r) => r.text()).catch(() => '');
  ok('the static server serves THIS checkout\'s store-firebase.js, byte for byte', servedStore === REAL_STORE);
  const servedIndex = await fetch(`http://localhost:${WEB_PORT}/app/index.html`).then((r) => r.text()).catch(() => '');
  ok('and THIS checkout\'s index.html', servedIndex === fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8'));
  const STORE = STORE_FROM ? fs.readFileSync(STORE_FROM, 'utf8') : null;

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const errs = [], offHostAnswered = [];
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  /* One browser context per phone. `store` serves another store-firebase.js to this phone alone (a mutant,
     or the version being graded). */
  const openPhone = async (opts) => {
    opts = opts || {};
    const ctx = opts.ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errs.push(e.message));
    /* The app's service worker caches the real store-firebase.js and serves it first, so a reload or a second
       page in this context would run it instead of `store` (no mutant of sections 3 and 4 ever ran). Every
       request goes to the network here, where `store` is served. */
    await page.setBypassServiceWorker(true);
    page.on('response', (rs) => { try { const h = new URL(rs.url()).hostname; if (h && h !== 'localhost' && h !== '127.0.0.1') offHostAnswered.push(h); } catch (e) {} });
    /* `net`: while net.offline is true, every request to the Firestore emulator fails as a lost
       connection (the app itself still loads, as an installed app does). */
    const store = opts.store || STORE, net = opts.net;
    if (store || net) {
      await page.setRequestInterception(true);
      page.on('request', (rq) => {
        const u = rq.url();
        if (net && net.offline && u.indexOf(':' + FS_PORT + '/') >= 0) { net.aborted = (net.aborted || 0) + 1; rq.abort('internetdisconnected'); return; }
        if (store && /\/app\/store-firebase\.js(\?|$)/.test(u)) rq.respond({ status: 200, contentType: 'application/javascript', body: store });
        else rq.continue();
      });
    }
    await page.evaluateOnNewDocument(FAULTS);
    if (opts.hold) await page.evaluateOnNewDocument((h) => { window.__holdMat = h; }, opts.hold);
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword && window.__faultsReady), { timeout: 20000 });
    return page;
  };
  const booted = async (page, ms) => {
    try {
      await page.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: ms || 40000 });
      return true;
    } catch (e) { return false; }
  };
  const makeAccount = async (email) => {
    const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
      { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
    if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
    return made.localId;
  };
  const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);

  /* ================================================================================================
     She starts her pregnancy on a phone, and a "not there" for her journey lands on the echo of her own first
     write, before the server has shown that write back. The Firestore emulator sent exactly that in CI when
     another write's answer overtook hers, and her own listener cleared her journey from the phone
     (preg-tick-race and loss-archive, red on c38a1299 and c7d742bd; main does the same under 400 ms of
     latency, traced to the clear). Staged here, so it lands every run: her journey stays (0.1, 0.2). Once the
     server has shown her journey, the same "not there" does take it away (0.3), as a journey she ended on her
     other phone must. */
  const startsHere = async (label, who, store) => {
    console.log('\n' + label);
    await makeAccount(who);
    const P = await openPhone({ store });
    await signIn(P, who);
    ok('(she boots into a family of her own)', await booted(P));
    // The server has answered her journey listen (no journey yet), as on a phone in use: her write's echo is then live.
    ok('(the server has answered her journey listen)', !!(await until(() => P.evaluate(() => !!window.__journeyAnswered), 12000)));
    await P.evaluate(() => {
      window.__goneOnEcho = true;
      state.pregnancy = { id: 'jS', ownerUid: window.LL.auth.currentUser.uid, stage: 'planning', dueDate: null, createdAt: Date.now() };
      persist();
    });
    const where = await P.evaluate(() => 'households/' + window.LL.householdId + '/pregnancy/' + window.LL.auth.currentUser.uid);
    ok('(her journey reached the server)', !!(await until(() => adminGet(where), 12000)));
    ok('(the "not there" landed on the echo of her write)', !!(await until(() => P.evaluate(() => window.__goneAfter !== undefined), 12000)));
    ok('0.1 her journey is still on her phone straight after it', await P.evaluate(() => window.__goneAfter === true));
    ok('0.2 and still there once the server has shown it back', !!(await until(() => P.evaluate(() => !!window.__journeyBack && !!(state.pregnancy && state.pregnancy.id === 'jS')), 12000)));
    ok('0.3 then the same "not there" takes it away, as a journey ended on her other phone', await P.evaluate((w) => window.__journeyGone(w), where));
    await P.browserContext().close();
  };
  await startsHere('she starts her pregnancy on a phone', 'maya0@readfirst.test');

  const T0 = Date.now();
  let seq = 0;
  const weightOf = (kg, daysAgo) => ({ id: 'w' + (++seq), at: T0 - daysAgo * DAY, kg });
  const kgs = (d) => ((d && d.weights) || []).map((w) => w && w.kg).sort((a, b) => a - b);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const plus = (list, kg) => list.concat([kg]).sort((a, b) => a - b);

  /* ================================================================================================ */
  console.log('her first phone saves her weights');
  const email = 'maya@readfirst.test';
  const herUid = await makeAccount(email);
  const P1 = await openPhone();
  await signIn(P1, email);
  ok('(she boots into a family of her own)', await booted(P1));
  const hid = await P1.evaluate(() => window.LL.householdId);
  await P1.evaluate(() => { const u = window.LL.auth.currentUser.uid; return window.LL.db.doc('households/' + window.LL.householdId).update({ ['memberInfo.' + u + '.setupDone']: true, ['memberInfo.' + u + '.name']: 'Maya', ['memberInfo.' + u + '.relationship']: 'Mama Bear' }); });
  await P1.evaluate((w) => {
    state.pregnancy = { id: 'jR', ownerUid: window.LL.auth.currentUser.uid, stage: 'planning', dueDate: null,
      precon: [{ id: 'p1', text: 'Folic acid', done: false }], weights: w, createdAt: Date.now() };
    persist();
  }, [weightOf(61.2, 20), weightOf(62.0, 6)]);
  const journeyOf = () => adminGet('households/' + hid + '/pregnancy/' + herUid);
  const healthOf = () => adminGet('households/' + hid + '/mhealth/' + herUid + '/cat/health');
  const careOf = () => adminGet('households/' + hid + '/mhealth/' + herUid + '/cat/careteam');
  ok('(her journey reached the server)', !!(await until(journeyOf, 12000)));
  ok('(and her weights)', !!(await until(async () => same(kgs(((await healthOf()) || {}).data), [61.2, 62.0]), 12000)));
  await P1.browserContext().close();

  const phoneKgs = (P) => P.evaluate(() => ((state.pregnancy || {}).weights || []).map((w) => w && w.kg).sort((a, b) => a - b));
  // She ticks the checklist on phone P, and that push really reaches the server.
  const tickFrom = async (P) => {
    const tick = !(((((await journeyOf()) || {}).data || {}).precon || [])[0] || {}).done;
    await P.evaluate((t) => { try { render(); } catch (e) {} state.pregnancy.precon[0].done = t; persist(); }, tick);
    return !!(await until(async () => ((((await journeyOf()) || {}).data || {}).precon || [])[0] && (await journeyOf()).data.precon[0].done === tick, 10000));
  };
  const release = (P) => P.evaluate(() => { window.__holdMat = false; (window.__heldMat || []).splice(0).forEach((f) => f()); });
  // She logs a weight on phone P, as saveWeightPreg does (ensurePregFields does not make the list, so a
  // phone that holds none of her weights yet starts one).
  const logWeight = (P, w) => P.evaluate((x) => { const p = state.pregnancy; ensurePregFields(p); p.weights = p.weights || []; p.weights.push(x); persist(); }, w);

  /* ================================================================================================
     Her second phone, while the server's answer to her own read is held. */
  const secondPhone = async (label, store, opts) => {
    opts = opts || {};
    console.log('\n' + label);
    const before = await healthOf(), had = kgs((before || {}).data);
    const P2 = await openPhone({ hold: true, store });
    await signIn(P2, email);
    ok('(her second phone boots)', await booted(P2));
    ok('(her journey is on it)', !!(await until(() => P2.evaluate(() => !!(state.pregnancy && state.pregnancy.stage === 'planning')), 15000)));
    await sleep(800);
    const pre = await P2.evaluate(() => ({ weights: state.pregnancy && state.pregnancy.weights, hold: !!window.__holdMat }));
    ok('(precondition: the server\'s answer is held, so this phone holds none of her weights yet)', pre.hold && !(pre.weights || []).length, pre);
    ok('(precondition: her tick really went out from this phone meanwhile)', await tickFrom(P2));
    await sleep(2500); // the push debounce, the write and its echo, several times over
    const h1 = await healthOf();
    ok('1.1 her health record on the server is exactly what it was', same((h1 || {}).data, (before || {}).data), { before: before && before.data, after: h1 && h1.data });
    const shareSaid = await P2.evaluate(() => window.LL.matSetShared('health', []).then((r) => r, (e) => 'threw ' + (e && e.code)));
    await sleep(1500);
    const h2 = await healthOf();
    ok('1.2 changing who sees it meanwhile is refused, and the server still holds what it held', shareSaid === false && same((h2 || {}).data, (before || {}).data), { said: shareSaid, after: h2 && h2.data });
    if (opts.firstHalfOnly) { await P2.browserContext().close(); return; }
    const logged = weightOf(60 + seq / 10, 2);
    await logWeight(P2, logged);
    await sleep(2000);
    ok('1.3 a weight she logs meanwhile is not written yet', same(((await healthOf()) || {}).data, (before || {}).data), kgs(((await healthOf()) || {}).data));

    await release(P2);
    const want = plus(had, logged.kg);
    const onPhone = await until(async () => { const k = await phoneKgs(P2); return same(k, want) && k; }, 10000);
    ok('2.1 once the server answers, her saved weights AND the one she logged are on that phone', !!onPhone, { want, got: await phoneKgs(P2) });
    const onServer = await until(async () => same(kgs(((await healthOf()) || {}).data), want), 10000);
    ok('2.2 and on the server: nothing of either is lost', !!onServer, { want, got: kgs(((await healthOf()) || {}).data) });
    const next = weightOf(60 + seq / 10, 1);
    await logWeight(P2, next);
    const sent = await until(async () => same(kgs(((await healthOf()) || {}).data), plus(want, next.kg)), 10000);
    ok('2.3 a weight she saves now goes straight out', !!sent, kgs(((await healthOf()) || {}).data));
    await P2.browserContext().close();
  };
  await secondPhone('1-2. her second phone writes none of her health before the server answers, and keeps what she logged');

  /* ================================================================================================
     A phone used before: its saved copy is older than the server. */
  const returningPhone = async (label, store) => {
    console.log('\n' + label);
    const tablet = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const T1 = await openPhone({ ctx: tablet, store });
    await signIn(T1, email);
    ok('(her tablet boots)', await booted(T1));
    const was = kgs(((await healthOf()) || {}).data);
    ok('(and holds her weights, so it has a saved copy of them)', !!(await until(async () => same(await phoneKgs(T1), was), 12000)), { was, got: await phoneKgs(T1) });
    await sleep(1500); // let the saved copy settle on disk
    await T1.close();

    const P3 = await openPhone({ store });
    await signIn(P3, email);
    ok('(her phone boots)', await booted(P3));
    ok('(with her weights)', !!(await until(async () => same(await phoneKgs(P3), was), 12000)));
    const newer = weightOf(60 + seq / 10, 0.5), cid = 'c' + seq;
    await P3.evaluate((w, c) => { ensurePregFields(state.pregnancy); (state.pregnancy.weights = state.pregnancy.weights || []).push(w);
      state.pregnancy.careTeam = (state.pregnancy.careTeam || []).concat([{ id: c, name: 'Dr Okafor', role: 'Midwife', phone: '' }]); persist(); }, newer, cid);
    const now = plus(was, newer.kg);
    ok('(her phone saved a newer weight and a care team)', !!(await until(async () => same(kgs(((await healthOf()) || {}).data), now)
      && ((((await careOf()) || {}).data || {}).careTeam || []).some((c) => c.id === cid), 12000)));
    await P3.browserContext().close();
    const before = await healthOf(), careBefore = await careOf();

    const T2 = await openPhone({ ctx: tablet, hold: 'server', store });
    if (!(await T2.evaluate(() => !!(window.LL.auth.currentUser)))) await signIn(T2, email);
    ok('(her tablet opens again)', await booted(T2));
    const stale = await until(async () => { const k = await phoneKgs(T2); return same(k, was) && k; }, 12000);
    ok('(precondition: it folded its older saved copy, and the server\'s answer is held)', !!stale && (await T2.evaluate(() => window.__holdMat === 'server')), { was, got: await phoneKgs(T2) });
    ok('(precondition: her tick really went out from the tablet meanwhile)', await tickFrom(T2));
    /* She logs a weight on the tablet meanwhile. Her health doc is written whole, so this is the write that
       would carry the older copy over the server: without it nothing of her health changes here, and a
       tablet that wrote too early would have nothing to write. */
    const tab = weightOf(60 + seq / 10, 0.3);
    await logWeight(T2, tab);
    await sleep(2500);
    const h = await healthOf(), c = await careOf();
    ok('3.1 the server still holds her newer weight: the older copy was never written over it', same((h || {}).data, (before || {}).data), { before: kgs((before || {}).data), after: kgs((h || {}).data) });
    ok('3.2 and the care team only the server had', same((c || {}).data, (careBefore || {}).data), { before: careBefore && careBefore.data, after: c && c.data });
    await release(T2);
    const all = plus(now, tab.kg);
    const caught = await until(async () => same(await phoneKgs(T2), all)
      && (await T2.evaluate((id) => ((state.pregnancy || {}).careTeam || []).some((x) => x.id === id), cid)), 10000);
    ok('3.3 once the server answers, the tablet shows her newer weight, the care team, and the weight she logged on it', !!caught, { want: all, got: await phoneKgs(T2) });
    const kept = await until(async () => same(kgs(((await healthOf()) || {}).data), all), 10000);
    ok('3.4 and the server holds all of them', !!kept, { want: all, got: kgs(((await healthOf()) || {}).data) });
    await tablet.close();
  };
  await returningPhone('3. her tablet, used before, writes none of its older copy over the server');

  /* ================================================================================================
     No connection: a phone used before opens with the server unreachable, and reloads that way. */
  const offlinePhone = async (label, store) => {
    console.log('\n' + label);
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const O1 = await openPhone({ ctx, store });
    await signIn(O1, email);
    ok('(her phone boots)', await booted(O1));
    const was = kgs(((await healthOf()) || {}).data);
    ok('(and holds her weights, so it has a saved copy of them)', !!(await until(async () => same(await phoneKgs(O1), was), 12000)));
    await sleep(1500); // let the saved copy settle on disk
    await O1.close();
    const net = { offline: true };
    const O2 = await openPhone({ ctx, store, net });
    if (!(await O2.evaluate(() => !!window.LL.auth.currentUser))) await signIn(O2, email);
    ok('(it opens with the server unreachable)', await booted(O2));
    ok('(precondition: it shows its saved copy, and its requests to the server fail)',
      !!(await until(async () => same(await phoneKgs(O2), was), 12000)) && net.aborted > 0, { was, got: await phoneKgs(O2), aborted: net.aborted });
    const off = weightOf(60 + seq / 10, 0.2);
    await logWeight(O2, off);
    const want = plus(was, off.kg);
    await sleep(1500);
    ok('4.1 the weight she logs is on her phone', same(await phoneKgs(O2), want), await phoneKgs(O2));
    await O2.reload({ waitUntil: 'domcontentloaded', timeout: 45000 });
    await O2.waitForFunction(() => !!(window.LL && window.LL.auth && window.__faultsReady), { timeout: 20000 });
    ok('(it opens again, the server still unreachable)', await booted(O2));
    // The reload hid the page, and the hide put it in her outbox. The same matcher as 4.5, so 4.5 can see one.
    ok('(precondition: the reload\'s hide kept it in her outbox)', (await O2.evaluate(() => window.__bootMat)) === 1, await O2.evaluate(() => window.__bootMat));
    await sleep(3000); // its saved copy of her health has been folded in by now
    ok('4.2 after the reload it is still there: the saved copy did not fold over it', same(await phoneKgs(O2), want), { want, got: await phoneKgs(O2) });
    ok('(the server has not seen it yet)', same(kgs(((await healthOf()) || {}).data), was));
    net.offline = false;
    // The connection is back. The SDK finds that on its own backoff (up to a minute); this asks it now.
    await O2.evaluate(() => window.LL.db.disableNetwork().then(() => window.LL.db.enableNetwork())).catch(() => {});
    const sent = await until(async () => same(kgs(((await healthOf()) || {}).data), want), 20000);
    ok('4.3 once the server answers, it is written beside her saved weights', !!sent, { want, got: kgs(((await healthOf()) || {}).data) });
    ok('4.4 and her phone shows all of them', same(await phoneKgs(O2), want), await phoneKgs(O2));
    // She leaves the app now: the hide saves what is still owed, and her health is not.
    const hidden = await O2.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      return window.__matOutboxes();
    });
    ok('4.5 once it is written, a hide keeps none of her health on the phone', hidden === 0, hidden);
    await ctx.close();
  };
  await offlinePhone('4. no connection: what she logs survives a reload and is written when the server answers');

  /* ================================================================================================
     A refused listen: her own read is refused for its first few seconds. Nothing but the phone itself
     listening again can bring her record back here: she edits only her health, so no other listener of
     the app has a reason to fire. */
  const refusedListen = async (label, store) => {
    console.log('\n' + label);
    const F = await openPhone({ store });
    await F.evaluate(() => { window.__failListenUntil = Date.now() + 4000; });
    await signIn(F, email);
    ok('(her phone boots)', await booted(F));
    const was = kgs(((await healthOf()) || {}).data);
    ok('(precondition: its listen to her health was refused)', !!(await until(() => F.evaluate(() => (window.__listenFails || 0) > 0), 10000)));
    const back = await until(async () => same(await phoneKgs(F), was), 25000);
    ok('5.1 it listens again on its own, and her record arrives', !!back, { was, got: await phoneKgs(F) });
    const w = weightOf(60 + seq / 10, 0.1);
    await logWeight(F, w);
    const sent = await until(async () => same(kgs(((await healthOf()) || {}).data), plus(was, w.kg)), 12000);
    ok('5.2 and what she logs is written', !!sent, kgs(((await healthOf()) || {}).data));
    await F.browserContext().close();
  };
  await refusedListen('5. a refused listen: the phone listens again, so her health is never held back for good');

  ok('no page errors', errs.length === 0, errs.slice(0, 4));
  ok('nothing off localhost was ever answered', offHostAnswered.length === 0, [...new Set(offHostAnswered)]);

  /* ================================================================================================
     MUTANTS. Each takes one protection out of the store this run serves; the checks written for it must go
     red. A mutation that no longer applies is a failure too: it would prove nothing. */
  if (!STORE_FROM) {
    console.log('\nmutants (each must go red; a pass here is the bug)');
    const mutate = (a, b) => (REAL_STORE.indexOf(a) < 0 ? null : REAL_STORE.split(a).join(b));
    const M = {
      noSyncGuard: mutate("    if (!matLoaded || matOwner !== uidNow) return; // her own read has not landed: see matLoaded (and heldMat)\n", ''),
      noHeldSave: mutate("    var mat = heldMat(); //", "    var mat = null; //"),
      heldForever: mutate("    if (matLoaded || !uid || !p || p.ownerUid !== uid) return null;", "    if (!uid || !p || p.ownerUid !== uid) return null;"),
      noShareGuard: mutate("    if (owned && !matLoaded) return false;", ''),
      onSavedCopy: mutate("        var first = held && fromServer;", "        var first = held;"),
      noKeep: mutate("(held ? applyHeldMatDoc : applyMatDoc)(doc.id", "applyMatDoc(doc.id"),
      noRetry: mutate("        if (matOwner !== uidNow || hhRef !== ref) return;\n        matOwner = null;", "        if (matOwner !== uidNow || hhRef !== ref) return;\n        return;"),
      goneOnEcho: mutate("if (pregOwner === uidNow && pregBack) { pregOwner = null; clearPregJourneyState(); }", "if (pregOwner === uidNow) { pregOwner = null; clearPregJourneyState(); }"),
    };
    ok('M0 every mutation still applies to this store-firebase.js', Object.keys(M).every((k) => !!M[k]), Object.keys(M).filter((k) => !M[k]));
    // Runs a section on a mutant with its checks counted apart, and returns what it printed.
    // Her health and journey as the real run left them: every mutant section starts from these.
    const kept = ['mhealth/' + herUid + '/cat/health', 'mhealth/' + herUid + '/cat/careteam', 'mhealth/' + herUid + '/cat/conditions',
      'mhealth/' + herUid + '/cat/mood', 'pregnancy/' + herUid].map((p) => 'households/' + hid + '/' + p);
    const startFrom = {};
    for (const p of kept) startFrom[p] = await adminRaw(p);
    const quiet = async (fn) => {
      for (const p of kept) await adminPut(p, startFrom[p]);
      const p0 = pass, f0 = fail, log = console.log, lines = [];
      console.log = (...a) => { lines.push(a.join(' ')); log('     |' + a.join(' ')); };
      try { await fn(); } catch (e) { console.log('FAIL threw ' + e.message); } finally {
        console.log = log; pass = p0; fail = f0;
        // A section that threw leaves its phones open, still listening and writing: none outlives its section.
        for (const c of browser.browserContexts()) if (c !== browser.defaultBrowserContext()) await c.close().catch(() => {});
      }
      return lines;
    };
    ok('(precondition: the record each mutant starts from holds her weights)', kgs(fromValue({ mapValue: { fields: (startFrom[kept[0]] || {}) } }).data).length > 0);
    const redOn = (lines, ids) => ids.some((id) => lines.some((l) => l.indexOf('FAIL ' + id + ' ') >= 0));
    if (M.noSyncGuard) ok('M1 with the sync guard taken out, 1.1 goes red', redOn(await quiet(() => secondPhone('M1. no sync guard', M.noSyncGuard, { firstHalfOnly: true })), ['1.1']));
    if (M.noShareGuard) ok('M2 with the sharing guard taken out, 1.2 goes red', redOn(await quiet(() => secondPhone('M2. no sharing guard', M.noShareGuard, { firstHalfOnly: true })), ['1.2']));
    if (M.onSavedCopy) ok('M3 with the guard opening on the saved copy, section 3 goes red', redOn(await quiet(() => returningPhone('M3. guard opens on the saved copy', M.onSavedCopy)), ['3.1', '3.2']));
    if (M.noKeep) ok('M4 without keeping what she logged before the answer, 2.1 or 2.2 goes red', redOn(await quiet(() => secondPhone('M4. nothing kept', M.noKeep)), ['2.1', '2.2']));
    if (M.noKeep) ok('M5 the same, with no connection: 4.2 or 4.3 goes red', redOn(await quiet(() => offlinePhone('M5. nothing kept, no connection', M.noKeep)), ['4.2', '4.3']));
    if (M.noRetry) ok('M6 without listening again, 5.1 goes red', redOn(await quiet(() => refusedListen('M6. no listening again', M.noRetry)), ['5.1']));
    if (M.noHeldSave) ok('M7 without her outbox carrying it, a reload with no connection loses it: 4.2 goes red', redOn(await quiet(() => offlinePhone('M7. not in her outbox', M.noHeldSave)), ['4.2']));
    if (M.heldForever) ok('M8 with her outbox carrying it after it is written, 4.5 goes red', redOn(await quiet(() => offlinePhone('M8. carried after it is written', M.heldForever)), ['4.5']));
    if (M.goneOnEcho) ok('M9 with any "not there" taking her journey away, 0.1 goes red', redOn(await quiet(() => startsHere('M9. cleared on the echo', 'maya9@readfirst.test', M.goneOnEcho)), ['0.1']));
  }

  await browser.close();
  serveProc.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('MHEALTH-READ-FIRST: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
