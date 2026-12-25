/* A moment's photo is saved with the moment, once, or the moment says it was not: the real photo store (08, Dec 2026).
 *
 * The REAL app/store-firebase.js and app/index.html against the Firestore + Auth emulators and the real rules.
 * The milestone editors wait for PhotoStore.set's answer (saved, pending after a bounded wait, failed) before they
 * save the moment. A stub can only say what the test tells it, so these rows go through the real store.
 *
 *   F  the photo write is refused: no moment, no "saved", the sheet and photo kept; the second tap stores one
 *      moment and one photo, on the server
 *   Q  a photo too big to store: nothing on the server, no moment, the screen says why
 *   O  no connection: Save is not dead; the moment is kept with its photo and the screen says it was saved; the page
 *      is closed and opened again online, and the photo and moment arrive on the server once
 *   L  the phone thinks it is online and nothing gets through: Save answers within its limit, the photo arrives later
 *
 * --self-test then serves MUTANTS (below), each one guard out of the served app; the rows named must go red.
 *
 *   node test/milestone-photo-emulator.test.js [--self-test]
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
const FS_PORT = Number(process.env.FS_PORT) || 8847;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9847;
const WEB_PORT = Number(process.env.WEB_PORT) || 8848;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-msphoto';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-msphoto';
const DAY = 86400000;
const SELF_TEST = process.argv.includes('--self-test');

let pass = 0, fail = 0;
const failed = [];
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; failed.push(n); console.log('  FAIL ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});

/* MUTANTS (--self-test). Each takes one guard out of the app the browser is served; each row in `red` must FAIL. */
const MUTANTS = [
  { id: 'M1', what: 'the moment is saved whatever the photo store said', sections: ['F'], file: 'index', red: ['F no moment was saved'],
    edits: [["  if(r.status!=='saved' && r.status!=='pending'){\n    const t='That photo didn’t save. Mind trying again?';", "  if(false){\n    const t='That photo didn’t save. Mind trying again?';"]] },
  { id: 'M2', what: 'the store waits for the server with no bound', sections: ['L'], file: 'store', red: ['L Save is not dead: the sheet closes and the moment is kept'],
    edits: [['  var PHOTO_WAIT_MS = 8000;', '  var PHOTO_WAIT_MS = 600000;']] },
  { id: 'M3', what: 'a photo too big to store is linked anyway', sections: ['Q'], file: 'index', red: ['Q no moment names a photo the server does not have'],
    edits: [["  if(r.status!=='saved' && r.status!=='pending'){\n    const t='That photo didn’t save. Mind trying again?';", "  if(r.status!=='saved' && r.status!=='pending' && r.reason!=='too-large'){\n    const t='That photo didn’t save. Mind trying again?';"]] }
];

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.MS_PHOTO_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-msphoto-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { MS_PHOTO_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(firebaseBin, [
      'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}${SELF_TEST ? ' --self-test' : ''}`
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
async function adminIds(p) {
  const r = await fetch(FS_DOCS + p + '?pageSize=300', { headers: ADMIN }).catch(() => null);
  if (!r || !r.ok) return [];
  const j = await r.json();
  return (j.documents || []).map((d) => d.name.split('/').pop());
}
async function adminPut(p, fields) {
  const f = {}; Object.keys(fields).forEach((k) => { f[k] = { stringValue: String(fields[k]) }; });
  const r = await fetch(FS_DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: f }) });
  return r.ok;
}
async function adminAddMember(hid, uid, role) {
  const r = await fetch(FS_DOCS + 'households/' + hid + '?updateMask.fieldPaths=' + encodeURIComponent('members.`' + uid + '`'), { method: 'PATCH', headers: ADMIN,
    body: JSON.stringify({ fields: { members: { mapValue: { fields: { [uid]: { stringValue: role } } } } } }) });
  return r.ok;
}
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  while (Date.now() < stop) {
    try { v = await fn(); } catch (e) { if (!/Execution context was destroyed|Cannot find context|navigated/.test(String(e && e.message))) throw e; v = null; }
    if (v) return v; await sleep(120);
  }
  return v;
}

/* Staged faults, installed before any script runs: __refuseCircle refuses every write to the family's photos as the
   rules would (permission-denied); __netDown makes the browser say it is offline. */
const FAULTS = `(() => {
  try {
    const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return window.__netDown ? false : d.get.call(this); } });
  } catch (e) {}
  let done = false;
  const tick = setInterval(() => {
    const F = window.firebase && window.firebase.firestore;
    if (done || !F || !F.DocumentReference) return;
    done = true; clearInterval(tick);
    const isCircle = (r) => /^households\\/[^/]+\\/photos\\/[^/]+$/.test(String((r && r.path) || ''));
    const set0 = F.DocumentReference.prototype.set;
    F.DocumentReference.prototype.set = function () {
      if (isCircle(this)) {
        window.__circleWrites = (window.__circleWrites || 0) + 1;
        if (window.__refuseCircle) return Promise.reject(Object.assign(new Error('staged: permission-denied'), { code: 'permission-denied' }));
      }
      return set0.apply(this, arguments);
    };
    window.__faultsReady = true;
  }, 5);
})();`;

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const HUGE = 'data:image/jpeg;base64,' + '/9j/'.padEnd(1000000, 'A');

(async () => {
  console.log('\na moment\'s photo is saved with the moment, once, or the moment says it was not; the real photo store\n');
  const t0 = Date.now();
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')],
    { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  const REAL_STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
  const REAL_INDEX = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
  ok('(the static server serves THIS checkout\'s store-firebase.js)', (await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`).then((r) => r.text()).catch(() => '')) === REAL_STORE);
  ok('(and THIS checkout\'s index.html)', (await fetch(`http://localhost:${WEB_PORT}/app/index.html`).then((r) => r.text()).catch(() => '')) === REAL_INDEX);

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;

  const run = async (sections, served) => {
    const want = (s) => sections.indexOf(s) >= 0;
    const openPhone = async (ctx) => {
      ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const page = await ctx.newPage();
      page.__net = { offline: false };
      await page.setBypassServiceWorker(true);
      await page.setRequestInterception(true);
      page.on('request', (rq) => {
        const u = rq.url();
        if (page.__net.offline && u.indexOf(':' + FS_PORT + '/') >= 0) { rq.abort('internetdisconnected'); return; }
        if (served.store && /\/app\/store-firebase\.js(\?|$)/.test(u)) rq.respond({ status: 200, contentType: 'application/javascript', body: served.store });
        else if (served.index && rq.isNavigationRequest() && /^\/app\/(index\.html)?$/.test(new URL(u).pathname)) rq.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: served.index });
        else rq.continue();
      });
      await page.evaluateOnNewDocument(FAULTS);
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
      await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword && window.__faultsReady), { timeout: 20000 });
      return page;
    };
    const booted = async (page, notHid) => {
      try {
        await page.waitForFunction((n) => !!(window.LL && window.LL.householdId && window.LL.householdId !== n && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 40000 }, notHid || null);
        return true;
      } catch (e) { return false; }
    };
    let n = 0;
    const tag = served.tag || 'p';
    const makeAccount = async (who) => {
      const email = `${who}${++n}.${tag}@msphoto.test`;
      const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
        { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
      if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
      return { email, uid: made.localId };
    };
    const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
    const tokenOf = async (email) => (await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }) }).then((r) => r.json())).idToken;
    const readAs = async (email, p) => (await fetch(FS_DOCS + p, { headers: { authorization: 'Bearer ' + (await tokenOf(email)) } })).status;

    /* A parent signs in and her family boots, with one child. */
    const parent = async (who) => {
      const acct = await makeAccount(who);
      const P = await openPhone();
      await signIn(P, acct.email);
      ok('(' + who + ' boots into a family of her own)', await booted(P));
      const hid = await P.evaluate(() => window.LL.householdId);
      await P.evaluate((D) => {
        try { closeSheet(); } catch (e) {}
        state.babies = [{ id: 'b1', name: 'Wren', birth: Date.now() - 200 * D, sex: 'F', routines: [], allergies: [] }]; state.activeBabyId = 'b1';
        state.milestones = []; persist();
      }, DAY);
      return Object.assign(acct, { P, hid, circle: 'households/' + hid + '/photos/' });
    };
    // A custom moment with a photo, saved the way the app has her do it. Resolves once the tap has settled.
    const saveCustom = (P, title, data) => P.evaluate(async (t, d) => {
      if (!(typeof msDraft !== 'undefined' && msDraft && msDraft.photoData && document.getElementById('cmTitle'))) {
        try { closeSheet(); } catch (e) {}
        openCustomMilestone(); msDraft.photoData = d;
      }
      document.getElementById('cmTitle').value = t;
      const b = document.querySelector('#sheet button[onclick="saveCustomMilestone()"]');
      if (!b) return 'no button';
      await saveCustomMilestone();
      return 'tapped';
    }, title, data);
    const view = (P) => P.evaluate(() => ({
      ms: state.milestones.map((m) => ({ title: m.title, photoId: m.photoId || null })),
      sheetUp: !!document.querySelector('#sheet.show button[onclick="saveCustomMilestone()"]') || !!(document.getElementById('sheet').classList.contains('show') && document.getElementById('cmTitle')),
      draft: !!(typeof msDraft !== 'undefined' && msDraft && msDraft.photoData),
      toast: ((document.getElementById('toast') || {}).textContent || '').trim()
    }));
    const serverMs = async (m) => { const d = (await adminGet('households/' + m.hid)) || {}; return ((d.app || {}).milestones || []).map((x) => ({ title: x.title, photoId: x.photoId || null })); };
    const quietToast = (P) => P.evaluate(() => { const t = document.getElementById('toast'); if (t) t.textContent = ''; });

    if (want('F')) {
      console.log('\nF  the photo write is refused');
      const fay = await parent('fay');
      await fay.P.evaluate(() => { window.__refuseCircle = true; });
      await quietToast(fay.P);
      ok('F (the sheet saved)', (await saveCustom(fay.P, 'First swim', PNG)) === 'tapped');
      const v = await view(fay.P);
      ok('F no moment was saved', v.ms.length === 0, v);
      ok('F the screen does not say saved, and says it did not', !/saved/i.test(v.toast) && /didn.t save|offline|connection/i.test(v.toast), v.toast);
      ok('F the sheet and its photo are still there', v.sheetUp && v.draft, v);
      await fay.P.evaluate(() => { window.__refuseCircle = false; });
      ok('F (the second tap)', (await saveCustom(fay.P, 'First swim', PNG)) === 'tapped');
      const w = await view(fay.P);
      const pid = (w.ms[0] || {}).photoId;
      ok('F the second tap stores one moment, with its photo', w.ms.length === 1 && !!pid, w);
      ok('F the photo is on the server, once', !!(await until(async () => ((await adminGet(fay.circle + pid)) || {}).data === PNG, 15000)) && (await adminIds('households/' + fay.hid + '/photos')).length === 1, await adminIds('households/' + fay.hid + '/photos'));
      ok('F and the moment, naming it', !!(await until(async () => { const s = await serverMs(fay); return s.length === 1 && s[0].photoId === pid; }, 15000)), await serverMs(fay));
      await fay.P.browserContext().close();
    }

    if (want('Q')) {
      console.log('\nQ  a photo too big to store');
      const quin = await parent('quin');
      await quietToast(quin.P);
      ok('Q (the sheet saved)', (await saveCustom(quin.P, 'First snow', HUGE)) === 'tapped');
      const v = await view(quin.P);
      ok('Q no moment names a photo the server does not have', v.ms.every((m) => !m.photoId), v);
      ok('Q the screen says why', /too big to save/.test(v.toast), v.toast);
      await sleep(1500);
      ok('Q nothing reached the server', (await adminIds('households/' + quin.hid + '/photos')).length === 0);
      await quin.P.browserContext().close();
    }

    if (want('O')) {
      console.log('\nO  no connection, then the page closed and opened again');
      const oli = await parent('oli');
      ok('(the phone keeps Firestore\'s queue across a reload)', await oli.P.evaluate(() => !!window.LL.fsPersist));
      oli.P.__net.offline = true;
      await oli.P.evaluate(() => { window.__netDown = true; window.dispatchEvent(new Event('offline')); });
      await quietToast(oli.P);
      const tapped = await Promise.race([saveCustom(oli.P, 'First tooth', PNG), sleep(20000).then(() => 'still waiting')]);
      const v = await view(oli.P);
      const pid = (v.ms[0] || {}).photoId;
      ok('O Save is not dead: the sheet closes and the moment is kept', tapped === 'tapped' && !v.sheetUp && v.ms.length === 1 && !!pid, { tapped, v });
      ok('O the screen says it was saved', /Moment saved/.test(v.toast), v.toast);
      const ctx = oli.P.browserContext();
      await oli.P.close();
      const P2 = await openPhone(ctx);
      ok('O (she is still signed in, and her family boots)', await booted(P2));
      ok('O the queued photo arrives on the server', !!pid && !!(await until(async () => ((await adminGet(oli.circle + pid)) || {}).data === PNG, 20000)));
      ok('O and the moment with it, once', !!(await until(async () => { const s = await serverMs(oli); return s.length === 1 && s[0].photoId === pid; }, 20000)), await serverMs(oli));
      await ctx.close();
    }

    if (want('L')) {
      console.log('\nL  the phone thinks it is online, and nothing gets through');
      const lee = await parent('lee');
      lee.P.__net.offline = true;
      const t1 = Date.now();
      const tapped = await Promise.race([saveCustom(lee.P, 'First tooth', PNG), sleep(20000).then(() => 'still waiting')]);
      const took = Date.now() - t1, v = await view(lee.P);
      ok('L Save is not dead: the sheet closes and the moment is kept', tapped === 'tapped' && !v.sheetUp && v.ms.length === 1 && !!v.ms[0].photoId, { tapped, took, v });
      lee.P.__net.offline = false;
      ok('L the photo arrives once the connection does', !!(await until(async () => ((await adminGet(lee.circle + v.ms[0].photoId)) || {}).data === PNG, 40000)));
      await lee.P.browserContext().close();
    }
  };

  const ALL = ['F', 'Q', 'O', 'L'];
  let code = 0;
  await run(ALL, { tag: 'base' });
  const realMs = Date.now() - t0;
  console.log(`\n${pass} passed, ${fail} failed  (the real run took ${Math.round(realMs / 1000)} s)`);
  if (fail) code = 1;
  if (SELF_TEST && !fail) {
    console.log('\nself-test: each mutant must turn its rows red');
    let caught = 0;
    for (const m of MUTANTS) {
      const base = m.file === 'store' ? REAL_STORE : REAL_INDEX;
      let src = base, applies = true;
      for (const [a, b] of m.edits) { if (src.indexOf(a) < 0) applies = false; src = src.replace(a, b); }
      if (!applies) { console.log(`  FAIL ${m.id} (${m.what}): its edit no longer applies`); code = 1; continue; }
      pass = 0; fail = 0; failed.length = 0;
      const save = console.log; console.log = () => {};
      try { await run(m.sections, Object.assign({ tag: m.id.toLowerCase() }, m.file === 'store' ? { store: src } : { index: src })); }
      catch (e) { failed.push('threw: ' + e.message); }
      console.log = save;
      const red = m.red.every((r) => failed.indexOf(r) >= 0);
      console.log(`  ${red ? 'ok  ' : 'FAIL'} ${m.id} ${m.what}${red ? '' : '  (red: ' + JSON.stringify(failed) + ')'}`);
      if (red) caught++; else code = 1;
    }
    console.log(`\nself-test: ${caught} of ${MUTANTS.length} mutants caught`);
  }
  await browser.close();
  console.log(code ? '\nMILESTONE-PHOTO-EMU: FAIL' : '\nMILESTONE-PHOTO-EMU: PASS');
  process.exit(code);
})().catch((e) => { console.error(e); process.exit(1); });
