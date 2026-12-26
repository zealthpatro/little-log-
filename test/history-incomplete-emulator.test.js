/* While older entries have not been read, nothing says a food was never tried (07, Dec 2026).
 *
 * The REAL app against the Firestore + Auth emulators and the real rules. Cubby boots on the last 120 days of
 * entries and reads the rest behind the first paint. When that full read failed, the app used to treat history as
 * complete: the food sheet and the visit summary (on screen, copied, and on the printed doctor report) listed a
 * peanut given 180 days ago under "Not recorded in Cubby". A read the phone's own cache answered did the same.
 *
 * Wren's mother logs egg yesterday and peanut 180 days ago on her first phone. Then she signs in on a second phone,
 * where the full read is held (the test decides when, and how, it answers):
 *   D  while it is out: egg is shown, peanut is not, nothing is listed as not recorded, no first date is given, and
 *      every surface says some older entries have not loaded yet (the sheet, the copied summary, the printed report)
 *   F  it fails: still exactly that, however long she looks
 *   R  she comes back online and the read is tried again and answers: peanut appears with its own date, once, the
 *      food sheet she has open redraws itself, and only foods truly not in the logs are listed as not recorded
 *   C  on a third phone only the cache answers the read: the same as D
 *   W  two tabs of one browser: the second one's full read is answered by the server too, whether the first has long
 *      finished its own or both are reading at once (a second tab can be left with cached answers for good:
 *      docs/postmortems/2026-12-23-second-tab-health-never-loads.md). How often a read that never completes is tried
 *      again is counted in history-failsafe, on a clock.
 * (A read that lands after a family change is next-account-cache-emu's H2 and H3.)
 *
 * --self-test serves MUTANTS (below), each one guard out of the served app; the rows named must go red.
 *
 *   node test/history-incomplete-emulator.test.js [--self-test]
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
const FS_PORT = Number(process.env.FS_PORT) || 8827;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9827;
const WEB_PORT = Number(process.env.WEB_PORT) || 8828;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-histincomplete';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-histincomplete';
const DAY = 86400000;
const SELF_TEST = process.argv.includes('--self-test');

let pass = 0, fail = 0;
const failed = [];
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; failed.push(n); console.log('  FAIL ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 600) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});

const MUTANTS = [
  { id: 'M1', what: 'a failed full read counts as all of history', sections: ['F'], file: 'store', red: ['F peanut is never listed as not recorded'],
    edits: [["histOut = false; historyIncomplete(histRef);", "histOut = false; historyState('complete');"]] },
  { id: 'M2', what: 'a read the cache answered counts as all of history', sections: ['C'], file: 'store', red: ['C peanut is never listed as not recorded'],
    edits: [["        if (snap.metadata && snap.metadata.fromCache) { historyIncomplete(histRef); if (booted) rerender(); return; }\n", '']] },
  { id: 'M3', what: 'nothing tries the read again', sections: ['F'], file: 'store', red: ['R peanut appears, with its own date, once'],
    edits: [["      histTry++;\n      hydrateFullHistory(true);\n", "      histTry++;\n"]] },
  { id: 'M5', what: 'the full read never leaves this phone', sections: ['W'], file: 'store', red: ['W her second tab has all of history', 'W and both tabs do when they read at once'],
    edits: [["      histRef.get().then(function (snap) {", "      histRef.get({ source: 'cache' }).then(function (snap) {"]] },
  { id: 'M4', what: 'the visit summary prints first dates while history is incomplete', sections: ['F'], file: 'index', red: ['F the copied summary gives no first date'],
    edits: [["      L.push(`Allergens in your logs so far: ${_introduced.join(', ')}`);", "      L.push(_line(_introduced));"]] }
];

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.HIST_INCOMPLETE_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-histinc-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { HIST_INCOMPLETE_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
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


/* Staged fault on the full-history read only (a get of the whole events collection), installed before any script
   runs. __histMode: 'hold' queues each such read until the test releases it; 'cache' has the phone's cache answer it;
   otherwise it goes to the server. __histRelease(how): 'fail' refuses the held reads as unavailable, 'server' sends
   them on. Nothing else the app does is touched. */
const FAULTS = `(() => {
  let done = false;
  const tick = setInterval(() => {
    const F = window.firebase && window.firebase.firestore;
    if (done || !F || !F.Query) return;
    done = true; clearInterval(tick);
    const isFull = (q) => q instanceof F.CollectionReference && /\\/events$/.test(String(q.path || ''));
    const get0 = F.Query.prototype.get;
    F.Query.prototype.get = function (o) {
      if (!isFull(this)) return get0.apply(this, arguments);
      window.__fullReads = (window.__fullReads || 0) + 1;
      const self = this;
      if (window.__histMode === 'cache') return get0.call(this, { source: 'cache' });
      if (window.__histMode === 'hold') return new Promise((res, rej) => { (window.__heldReads = window.__heldReads || []).push({ go: () => get0.call(self, o).then(res, rej), fail: () => rej(Object.assign(new Error('staged: unavailable'), { code: 'unavailable' })) }); });
      return get0.apply(this, arguments);
    };
    window.__histRelease = (how) => { (window.__heldReads || []).splice(0).forEach((h) => (how === 'fail' ? h.fail() : h.go())); };
    window.__faultsReady = true;
  }, 5);
})();`;

(async () => {
  console.log('\nwhile older entries have not been read, nothing says a food was never tried; real client, real rules\n');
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
    const openPhone = async (pre, sameBrowser) => {
      const ctx = sameBrowser || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const page = await ctx.newPage();
      await page.setBypassServiceWorker(true);
      if (served.store || served.index) {
        await page.setRequestInterception(true);
        page.on('request', (rq) => {
          const u = rq.url();
          if (served.store && /\/app\/store-firebase\.js(\?|$)/.test(u)) rq.respond({ status: 200, contentType: 'application/javascript', body: served.store });
          else if (served.index && rq.isNavigationRequest() && /^\/app\/(index\.html)?$/.test(new URL(u).pathname)) rq.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: served.index });
          else rq.continue();
        });
      }
      await page.evaluateOnNewDocument(FAULTS);
      if (pre) await page.evaluateOnNewDocument((o) => { Object.assign(window, o); }, pre);
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
      await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword && window.__faultsReady), { timeout: 20000 });
      return page;
    };
    const booted = async (page) => {
      try { await page.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 40000 }); return true; }
      catch (e) { return false; }
    };
    const tag = served.tag || 'base';
    const email = `wren.${tag}@histinc.test`;
    const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
      { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
    if (!made.localId) throw new Error('could not make the emulator account');
    const signIn = (page) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);

    // Her first phone: a baby on solids, egg yesterday, peanut 180 days ago.
    const A = await openPhone();
    await signIn(A);
    ok('(her family boots on her first phone)', await booted(A));
    const hid = await A.evaluate(() => window.LL.householdId);
    const PEANUT_AT = await A.evaluate((D) => {
      try { closeSheet(); } catch (e) {}
      const b = { id: 'b-wren', name: 'Wren', birth: Date.now() - 300 * D, sex: 'F', routines: [], allergies: [], solidsStarted: true };
      state.babies = [b]; state.activeBabyId = b.id; persist();
      const at = Date.now() - 180 * D;
      commitEvent({ type: 'feed', method: 'solids', notes: 'Peanut butter', foods: [{ n: 'Peanut butter', a: 'peanut' }], time: at });
      commitEvent({ type: 'feed', method: 'solids', notes: 'Scrambled egg', foods: [{ n: 'Scrambled egg', a: 'egg' }], time: Date.now() - 1 * D });
      persist();
      return at;
    }, DAY);
    ok('(both entries and the baby reached the server)', !!(await until(async () => (await adminIds('households/' + hid + '/events')).length >= 2 && JSON.stringify(await adminGet('households/' + hid)).indexOf('b-wren') >= 0, 15000)));
    await A.browserContext().close();

    /* What every surface says, on the phone given. */
    const read = (P) => P.evaluate(() => {
      const out = {};
      try { openFoodPrefs(); out.sheet = ((document.getElementById('sheet') || {}).textContent || '').replace(/\s+/g, ' '); } catch (e) { out.sheet = 'threw: ' + e.message; }
      out.rows = Array.from(document.querySelectorAll('#firstTastes .ft-row')).map((r) => r.querySelector('.ft-name').textContent.trim() + '=' + r.querySelector('.ft-when').textContent.trim());
      try { closeSheet(); openVisitSummary(); out.copied = window.__visitSummaryText || ''; } catch (e) { out.copied = 'threw: ' + e.message; }
      try { closeSheet(); localStorage.setItem('cubby-pro-dev', '1'); window.__printed = ''; openPrintable = function (h) { window.__printed = h; }; openDoctorReport(); out.printed = window.__printed || ''; } catch (e) { out.printed = 'threw: ' + e.message; }
      try { closeSheet(); } catch (e) {}
      out.peanuts = (state.events || []).filter((e) => e.type === 'feed' && (e.notes || '') === 'Peanut butter').length;
      out.state = window.cubbyHistoryState; out.pending = window.cubbyHistoryPending;
      return out;
    });
    const incomplete = (label, r) => {
      ok(label + ' egg is shown', r.rows.indexOf('Egg=Tried') >= 0 && /Allergens in your logs so far: Egg/.test(r.copied), { rows: r.rows, copied: (r.copied.match(/.*Allergen.*/g) || []) });
      ok(label + ' peanut is never listed as not recorded', !/Peanut=Not yet/.test(r.rows.join()) && !/Not recorded in Cubby[^\n]*Peanut/.test(r.copied) && !/Not recorded in Cubby[^<]*Peanut/.test(r.printed), { rows: r.rows, copied: (r.copied.match(/.*recorded.*/g) || []), printed: (r.printed.match(/.{0,30}Not recorded.{0,80}/g) || []) });
      ok(label + ' nothing at all is listed as not recorded', !/Not yet/.test(r.rows.join()) && !/Not recorded/.test(r.copied) && !/Not recorded/.test(r.printed));
      ok(label + ' the copied summary gives no first date', !/Egg \(/.test(r.copied) && !/First tried/.test(r.sheet));
      ok(label + ' and each surface says some older entries have not loaded yet', /Some older entries haven’t loaded yet/.test(r.sheet) && /Some older entries haven’t loaded yet/.test(r.copied) && /Some older entries haven’t loaded yet/.test(r.printed));
    };

    if (want('D') || want('F')) {
      console.log('\nD  her second phone, the full read still out');
      const B = await openPhone({ __histMode: 'hold' });
      await signIn(B);
      ok('(her family boots on her second phone)', await booted(B));
      ok('(the full read is out)', !!(await until(() => B.evaluate(() => (window.__heldReads || []).length >= 1), 15000)));
      ok('(the recent entry is in, the old one is not)', !!(await until(() => B.evaluate(() => (state.events || []).some((e) => e.notes === 'Scrambled egg') && !(state.events || []).some((e) => e.notes === 'Peanut butter')), 15000)));
      if (want('D')) incomplete('D', await read(B));
      console.log('\nF  the full read fails');
      await B.evaluate(() => window.__histRelease('fail'));
      await sleep(1500);
      incomplete('F', await read(B));
      await sleep(2500);
      incomplete('F (later)', await read(B));
      console.log('\nR  back online: the read is tried again and answers');
      /* The app's own retry comes 4 s after the failure, so it may be out already, held like the first: let it go too. */
      await B.evaluate(() => { window.__histMode = ''; openFoodPrefs(); window.__histRelease('server'); window.dispatchEvent(new Event('online')); });
      ok('R the read was tried again', !!(await until(() => B.evaluate(() => (window.__fullReads || 0) >= 2), 20000)));
      ok('R the food sheet she had open redraws itself with peanut', !!(await until(() => B.evaluate(() => Array.from(document.querySelectorAll('#firstTastes .ft-row')).some((r) => /Peanut/.test(r.textContent) && /First tried/.test(r.textContent))), 20000)));
      const r = await read(B);
      const date = await B.evaluate((t) => firstTasteDate(t, true), PEANUT_AT);
      ok('R peanut appears, with its own date, once', r.peanuts === 1 && (r.copied.match(/Peanut \(/g) || []).length === 1 && r.copied.indexOf('Peanut (' + date + ')') >= 0, { peanuts: r.peanuts, copied: (r.copied.match(/.*Allergen.*/g) || []), date });
      ok('R only foods truly not in the logs are listed as not recorded', /Not recorded in Cubby: Dairy, Tree nuts, Soy, Gluten, Fish, Shellfish, Sesame/.test(r.copied), (r.copied.match(/.*recorded.*/g) || []));
      ok('R and the printed report agrees', r.printed.indexOf('Peanut (' + date + ')') >= 0 && !/Some older entries haven’t loaded yet/.test(r.printed));
      await B.browserContext().close();
    }

    if (want('C')) {
      console.log('\nC  a third phone, where only the cache answers the full read');
      const C = await openPhone({ __histMode: 'cache' });
      await signIn(C);
      ok('(her family boots on a third phone)', await booted(C));
      ok('(the cache answered the full read)', !!(await until(() => C.evaluate(() => (window.__fullReads || 0) >= 1), 15000)));
      await sleep(1500);
      incomplete('C', await read(C));
      await C.browserContext().close();
    }

    if (want('W')) {
      console.log('\nW  two tabs of one browser');
      const whole = (P) => P.evaluate(() => window.cubbyHistoryState === 'complete' && (state.events || []).filter((e) => e.notes === 'Peanut butter').length === 1);
      const T1 = await openPhone();
      await signIn(T1);
      ok('(her family boots in the first tab)', await booted(T1));
      await until(() => whole(T1), 20000);
      await sleep(3000); // the first tab's own read is long over
      const T2 = await openPhone(null, T1.browserContext());
      ok('(and in the second)', await booted(T2));
      ok('W her second tab has all of history', !!(await until(() => whole(T2), 30000)), await T2.evaluate(() => ({ st: window.cubbyHistoryState, reads: window.__fullReads })));
      await T2.close();
      // Both held at their full read, then let go together: two tabs asking the same question at the same moment.
      const T3 = await openPhone({ __histMode: 'hold' }, T1.browserContext()), T4 = await openPhone({ __histMode: 'hold' }, T1.browserContext());
      ok('(two more tabs, both about to read)', (await booted(T3)) && (await booted(T4)) && !!(await until(async () => (await T3.evaluate(() => (window.__heldReads || []).length)) && (await T4.evaluate(() => (window.__heldReads || []).length)), 20000)));
      await Promise.all([T3, T4].map((P) => P.evaluate(() => { window.__histMode = ''; window.__histRelease('server'); })));
      ok('W and both tabs do when they read at once', !!(await until(async () => (await whole(T3)) && (await whole(T4)), 45000)), await Promise.all([T3, T4].map((P) => P.evaluate(() => ({ st: window.cubbyHistoryState, reads: window.__fullReads })))));
      await T1.browserContext().close();
    }
  };

  let code = 0;
  await run((process.env.HIST_ONLY || 'D,F,C,W').split(','), { tag: 'base' });
  console.log(`\n${pass} passed, ${fail} failed`);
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
  console.log(code ? '\nHISTORY-INCOMPLETE: FAIL' : '\nHISTORY-INCOMPLETE: PASS');
  process.exit(code);
})().catch((e) => { console.error(e); process.exit(1); });
