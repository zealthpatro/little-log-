/* A caregiver removed from her family while Cubby stays open and visible reaches the note without a tab switch.
 *
 * The REAL app/store-firebase.js client and the SDK it ships against the Firestore + Auth emulators and the real
 * rules (deletion watchdog r3.3, section 3 and 5.2 of ~/cubby-reports/findings/deletion-watchdog-scope-2026-12-17.md).
 * Olga owns a family; Cara is a caregiver. The household listener's error is dropped in the SDK on Cara's page (the
 * report's staging, test/access-lost-emulator.test.js R6), so the listener's own path can never put the note up and
 * what is under test is the re-check: recheckMembership(force), asking the server by serverAsk (a transaction read
 * that never commits: one batchGet, no write), from a tick every 5 visible minutes, from a refused save, and from a
 * return to the page.
 *
 * A "check" is a documents:batchGet request whose body names households/<hid>. Every page has exactly ONE
 * page.on('request') handler: its first statement records a check, then exactly one branch answers (the mutant's
 * store, a Listen cut while page.__listenCut is set, else continue). Request interception is on for every page.
 *
 *   T1  tick: Cara, the tick shortened (a setInterval of exactly 300000 ms turned into 2000 ms before boot), no
 *       visibility change. The removal is made right after a check; the note within 15 s.
 *   T1c member: Olga, the same shim, on her booted page, with no invite links (so tidyOwnerLinks, which reads the same
 *       document, stays silent). Visible: at least 2 checks in 10 s and no note. Hidden (visibilityState defined
 *       'hidden', no event): no check in [t + 2.5 s, t + 12.5 s].
 *   T2  refused save: Cara on a fresh page with NO tick shim. A return to the page stamps the 30 s throttle; she is
 *       removed; she logs a feed; the refused save asks at once, forced; the note within 10 s of the log.
 *   T3  quiet listener: Cara, the tick shim; every /Listen/channel request is aborted and the open stream is cut, so
 *       the SDK never hears of the removal; the note within 20 s, from a check that sends a batchGet.
 *
 *   T1d busy: Olga, the same shim, every check's answer held for 6.5 s. The tick fires every 2 s, so with no in-flight
 *       guard 3 checks go out; with it, one.
 *
 * Mutants (--self-test): no-tick, tick-throttled, tick-when-hidden, no-busy-flag, tick-never-released, tick-sync-throw, no-refused-trigger,
 * refused-throttled, proof-via-get. no-refused-trigger and refused-throttled edit the refused-save line in
 * pushNow's catch, which is in the store now, so T2 and every mutant run: none is skipped.
 *
 *   node test/member-recheck-emulator.test.js [--self-test [--part=k/n]]
 *
 * --self-test alone runs the plain suite first, then every mutant. Any --part=k/n does not run the plain suite
 * (member-recheck-emu in the same gates run IS that suite), and runs the k-th of n slices of the mutants;
 * --part=1/1 is all of them.
 *
 * Ports: FS_PORT, AUTH_PORT, WEB_PORT, HUB_PORT, LOG_PORT, WS_PORT.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8817;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9817;
const WEB_PORT = Number(process.env.WEB_PORT) || 8818;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-memberrecheck';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-memberrecheck';
const STORE_FILE = path.join(ROOT, 'app', 'store-firebase.js');
const REFUSED_LINE = 'if (denied) recheckMembership(true);';

let pass = 0, fail = 0;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 900) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});

/* MUTANTS: one line out of the store the browser is served (the checkout's own file stays as it is). `red` names the
   rows that must FAIL; a mutation that no longer applies fails too, since it would prove nothing. */
const TICK_BODY = "  var memberTickBusy = false;   // a tick skips while its last ask is still out: a slow answer is not stacked under the next\n  setInterval(function () {\n    if (memberTickBusy) return;\n    if (document.visibilityState === 'visible' && navigator.onLine !== false) {\n      memberTickBusy = true;\n      Promise.resolve().then(function () { return recheckMembership(true); }).finally(function () { memberTickBusy = false; }).catch(function () {});\n    }\n  }, MEMBER_TICK_MS);\n";
const MUTANTS = [
  { id: 'no-tick', what: 'the 5 minute tick removed', sections: ['T1', 'T1c'],
    red: ['T1 tick: the note comes up within 15 s of the removal', 'T1c visible: at least 2 checks in 10 s and no note'],
    edits: [[TICK_BODY, '']] },
  { id: 'tick-throttled', what: 'the tick asks without force, so the 30 s throttle drops it', sections: ['T1', 'T1c'],
    red: ['T1 tick: the note comes up within 15 s of the removal', 'T1c visible: at least 2 checks in 10 s and no note'],
    edits: [['return recheckMembership(true); }).finally', 'return recheckMembership(); }).finally']] },
  { id: 'tick-when-hidden', what: 'the tick asks while the page is hidden', sections: ['T1c'],
    red: ['T1c hidden: no check in the window'],
    edits: [["if (document.visibilityState === 'visible' && navigator.onLine !== false) {\n      memberTickBusy = true;", "if (navigator.onLine !== false) {\n      memberTickBusy = true;"]] },
  { id: 'no-busy-flag', what: 'the tick has no in-flight guard, so a slow answer is stacked under the next tick', sections: ['T1d'],
    red: ['T1d busy: one ask out at a time while the answer is held (at most 1 check in 6.5 s)'],
    edits: [['    if (memberTickBusy) return;\n', '']] },
  { id: 'tick-never-released', what: 'the tick never clears its in-flight flag, so one ask is the last it ever sends', sections: ['T1d'],
    red: ['T1d release: after the held ask is answered, a later tick sends again'],
    edits: [['.finally(function () { memberTickBusy = false; }).catch(function () {});', '.catch(function () {});']] },
  { id: 'tick-sync-throw', what: 'the tick is the old shape (the call outside a promise), so one synchronous throw leaves the flag set for good', sections: ['T1d'],
    red: ['T1d sync throw: after one synchronous throw from the check, a later tick still sends'],
    edits: [['Promise.resolve().then(function () { return recheckMembership(true); }).finally(function () { memberTickBusy = false; }).catch(function () {});', 'Promise.resolve(recheckMembership(true)).finally(function () { memberTickBusy = false; });']] },
  { id: 'no-refused-trigger', what: 'a refused save does not ask', sections: ['T2'],
    red: ['T2 refused save: the note comes up within 10 s of the log'],
    edits: [[REFUSED_LINE, '']] },
  { id: 'refused-throttled', what: 'a refused save asks without force, so the throttle drops it', sections: ['T2'],
    red: ['T2 refused save: the note comes up within 10 s of the log'],
    edits: [[REFUSED_LINE, 'if (denied) recheckMembership();']] },
  { id: 'proof-via-get', what: 'the proof is a document get from the server, answered by the cached view', sections: ['T3'],
    red: ['T3 quiet listener: the note comes up within 20 s'],
    edits: [['serverAsk(ref).catch(function (err) {', "ref.get({ source: 'server' }).catch(function (err) {"]] },
];
function mutantStore(id) {
  const m = MUTANTS.find((x) => x.id === id);
  if (!m) return null;
  let src = fs.readFileSync(STORE_FILE, 'utf8');
  for (const [a, b] of m.edits.concat([STAGE])) { if (src.split(a).length !== 2) return null; src = src.split(a).join(b); }
  return src;
}
/* Served on EVERY run, the plain one too: one inert line (it does nothing until a row sets window.__recheckThrowOnce)
   so T1d can make the real check throw once, synchronously, from inside the tick. The only way to reach a function
   that lives inside the store's closure. */
const STAGE = ['  function recheckMembership(force) {\n', "  function recheckMembership(force) {\n    if (force && window.__recheckThrowOnce) { window.__recheckThrowOnce = false; window.__recheckThrown = true; throw new Error('staged sync throw'); }\n"];
function stagedStore(id) {
  if (id) return mutantStore(id);
  const src = fs.readFileSync(STORE_FILE, 'utf8');
  return src.split(STAGE[0]).length === 2 ? src.split(STAGE[0]).join(STAGE[1]) : null;
}

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.MEMBER_RECHECK_INNER) {
  const partArg = (process.argv.find((a) => a.startsWith('--part=')) || '').slice(7);
  const part = /^(\d+)\/(\d+)$/.exec(partArg);
  const runOnce = (extra, capture) => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-memberrecheck-'));
    fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
    fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
      firestore: { rules: 'firestore.rules' },
      emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
        HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
    }));
    const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
    const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
    const env = Object.assign({}, process.env, extra, { MEMBER_RECHECK_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
    const r = spawnSync(firebaseBin, [
      'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}`
    ], { cwd: scratch, env, stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
    return { code: r.error ? 1 : (r.status || 0), out: (r.stdout || '') + (r.stderr || '') };
  };
  // --self-test alone runs the plain suite first; any --part=k/n does not (member-recheck-emu in the same gates run is that suite).
  let code = !part ? runOnce({}, false).code : 0;
  if (process.argv.includes('--self-test')) {
    const k = part ? Number(part[1]) : 1, n = part ? Number(part[2]) : 1;
    const mine = MUTANTS.filter((m, i) => i % n === k - 1);
    console.log('\nmutants' + (part ? ' (part ' + k + '/' + n + ')' : '') + ': one line out of the served store each; the rows written for it must go red\n');
    let bad = 0;
    for (const m of mine) {
      if (!mutantStore(m.id)) { bad++; console.log('  FAIL ' + m.id + ' no longer applies to app/store-firebase.js: it would prove nothing'); continue; }
      const r = runOnce({ MEMBER_RECHECK_MUTANT: m.id, MEMBER_RECHECK_SECTIONS: m.sections.join(',') }, true);
      const served = r.out.indexOf('ok   (' + m.id + ' is what the browser is served)') >= 0;
      const missed = m.red.filter((row) => r.out.indexOf('FAIL ' + row) < 0);
      if (served && !missed.length) console.log('  ok   ' + m.id + ' with ' + m.what + ', ' + m.red.length + ' row(s) go red');
      else {
        bad++;
        console.log('  FAIL ' + m.id + ' with ' + m.what + ': ' + (served ? 'still green: ' + JSON.stringify(missed) : 'the mutant was not served'));
        console.log(r.out.split('\n').filter((l) => /^\s+(ok|FAIL) /.test(l)).map((l) => '     |' + l).join('\n'));
      }
    }
    console.log('\nMEMBER-RECHECK MUTANTS: ' + (bad ? bad + ' FAIL' : 'PASS (' + mine.length + ' red)'));
    if (bad) code = 1;
  }
  process.exitCode = code;
  return;
}
const MUTANT = process.env.MEMBER_RECHECK_MUTANT || '';
const ONLY = (process.env.MEMBER_RECHECK_SECTIONS || '').split(',').filter(Boolean);
const want = (id) => !ONLY.length || ONLY.includes(id);

/* ---------- emulator admin access (bypasses the rules; reads back) ---------- */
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
function toValue(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (typeof x === 'string') return { stringValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toValue) } };
  const fields = {}; Object.keys(x).forEach((k) => { fields[k] = toValue(x[k]); }); return { mapValue: { fields } };
}
async function adminGet(p) {
  const r = await fetch(FS_DOCS + p, { headers: ADMIN });
  if (r.status === 404) return null;
  const j = await r.json();
  return fromValue({ mapValue: { fields: j.fields || {} } });
}
async function adminList(p) {
  const r = await fetch(FS_DOCS + p + '?pageSize=300', { headers: ADMIN });
  if (!r.ok) return [];
  const j = await r.json();
  return (j.documents || []).map((d) => ({ id: d.name.split('/').pop(), data: fromValue({ mapValue: { fields: d.fields || {} } }) }));
}
async function adminPatch(p, obj) {
  const mask = Object.keys(obj).map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
  const fields = {}; Object.keys(obj).forEach((k) => { fields[k] = toValue(obj[k]); });
  const r = await fetch(FS_DOCS + p + '?' + mask, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields }) });
  return r.ok;
}
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  const NAVIGATED = /Execution context was destroyed|Cannot find context with specified id|Inspected target navigated or closed/;
  while (Date.now() < stop) {
    try { v = await fn(); } catch (e) { if (!NAVIGATED.test(String(e && e.message))) throw e; v = null; }
    if (v) return v; await sleep(100);
  }
  return v;
}

/* ---------- inner phase ---------- */
(async () => {
  console.log('\na removed caregiver reaches the note with no tab switch, real client, real rules (' + (MUTANT ? 'MUTANT ' + MUTANT : 'the tree as it is') + ')\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')],
    { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  const servedStore = await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`).then((r) => r.text()).catch(() => '');
  ok('the static server serves THIS checkout\'s store-firebase.js, byte for byte', servedStore === fs.readFileSync(STORE_FILE, 'utf8'));
  const servedIndex = await fetch(`http://localhost:${WEB_PORT}/app/index.html`).then((r) => r.text()).catch(() => '');
  ok('and THIS checkout\'s index.html', servedIndex === fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8'));
  const MUT_STORE = stagedStore(MUTANT);
  ok(MUTANT ? 'the mutation ' + MUTANT + ' applies' : '(the store is served with the one inert staging line, the staged-throw hook, and nothing else changed)', !!MUT_STORE);

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  const phones = [];
  let HID = '';   // the family under test; set once Olga has booted

  /* A check is a batchGet that names the household document itself, compared by exact name: a substring also
     counts a read of households/<id>/members/..., or of another household whose id starts the same. */
  /* Every check is stamped on Node's monotonic clock: a wall-clock step on a CI VM must not move a stamp across a window. */
  const mono = () => performance.now();
  const isCheck = (rq) => {
    if (!HID || rq.method() !== 'POST' || !/documents:batchGet/.test(rq.url())) return false;
    let docs = []; try { docs = JSON.parse(rq.postData() || '').documents || []; } catch (e) {}
    return docs.some((d) => typeof d === 'string' && d.endsWith('/documents/households/' + HID));
  };
  /* One browser context per phone. Exactly ONE request handler per page; its first statement only records a check. */
  const openPhone = async (label, o) => {
    o = o || {};
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    page.__checks = []; page.__listenCut = false; page.__hold = false; page.__held = []; page.__seenHeld = 0;
    const rec = { label, errs: [], page };
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on('request', (rq) => {
      const u = rq.url();
      if (isCheck(rq)) { page.__checks.push(mono()); if (page.__hold) page.__seenHeld++; }   // seen while held: counted here, never by a time window
      if (MUT_STORE && /\/app\/store-firebase\.js(\?|$)/.test(u)) rq.respond({ status: 200, contentType: 'application/javascript', body: MUT_STORE });
      else if (page.__listenCut && /\/Listen\/channel/.test(u)) rq.abort('internetdisconnected');
      else if (page.__hold && isCheck(rq)) page.__held.push(rq);   // T1d: only a check (a batchGet naming the household doc) waits; any other read goes through
      else rq.continue();
    });
    page.on('pageerror', (e) => { rec.errs.push(e.message); });
    if (o.tick) {
      // A setInterval of exactly 300000 ms (the re-check's tick, the only one in app/) becomes 2000 ms, before boot.
      await page.evaluateOnNewDocument(() => {
        const si = window.setInterval;
        window.setInterval = function (f, ms, ...a) { return si.call(window, f, ms === 300000 ? 2000 : ms, ...a); };
      });
    }
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
    phones.push(rec);
    return rec;
  };
  const makeAccount = async (email) => {
    const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
      { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
    if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
    return made.localId;
  };
  const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
  const hidOf = async (uid) => ((await adminGet('users/' + uid)) || {}).householdId || null;
  const booted = async (page, uid, hid, ms) => {
    const stop = Date.now() + (ms || 45000);
    while (Date.now() < stop) {
      const on = await page.evaluate(() => ({ uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: window.LL.householdId || null, door: !!document.getElementById('llAuthOv') }));
      if (on.uid === uid && on.hid === hid && !on.door) return true;
      await sleep(200);
    }
    return false;
  };
  const addCaregiver = async (hid, uid) => {
    const hh = (await adminGet('households/' + hid)) || {};
    const fm = Object.assign({}, hh.formerMemberInfo || {}); delete fm[uid];
    return (await adminPatch('households/' + hid, {
      members: Object.assign({}, hh.members || {}, { [uid]: 'caregiver' }),
      memberInfo: Object.assign({}, hh.memberInfo || {}, { [uid]: { name: 'Cara Lind', relationship: 'Auntie', role: 'caregiver', setupDone: true } }),
      formerMemberInfo: fm
    })) && (await adminPatch('users/' + uid, { householdId: hid }));
  };
  // The removal by an admin write (the server, bypassing the rules): her members key and info go.
  const adminRemove = async (hid, uid) => {
    const hh = (await adminGet('households/' + hid)) || {};
    const members = Object.assign({}, hh.members || {}), info = Object.assign({}, hh.memberInfo || {});
    delete members[uid]; delete info[uid];
    return (await adminPatch('households/' + hid, { members, memberInfo: info, formerMemberInfo: Object.assign({}, hh.formerMemberInfo || {}, { [uid]: { name: 'Cara Lind', relationship: 'Auntie', avatar: null } }) })) ? 'removed' : 'admin write failed';
  };
  const noteUp = (page) => page.evaluate(() => { const n = document.getElementById('ll-access-lost'); return n ? (n.innerText || '').slice(0, 80) : null; });
  // The household listener's errors are swallowed in the SDK on this page: its success callback still runs, its error callback never does.
  const dropListenerErrors = (page) => page.evaluate(() => {
    const f = window.firebase && window.firebase.firestore;
    if (!f || !f.DocumentReference) return false;
    window.__hhErrorsDropped = 0;
    const orig = f.DocumentReference.prototype.onSnapshot;
    f.DocumentReference.prototype.onSnapshot = function () {
      const args = Array.prototype.slice.call(arguments);
      if (/^households\/[^/]+$/.test(this.path || '')) {
        const fns = args.map((a, i) => (typeof a === 'function' ? i : -1)).filter((i) => i >= 0);
        if (fns.length >= 2) args[fns[1]] = function () { window.__hhErrorsDropped++; };
      }
      return orig.apply(this, args);
    };
    return true;
  });
  const flipVisible = (page) => page.evaluate(() => {
    const set = (v) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => v === 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); };
    set('hidden'); set('visible');
  });
  const caraOn = async (label, o) => {
    const caraUid = CARA;
    ok('(' + label + ': Cara is put into the family)', await addCaregiver(HID, caraUid));
    const P = await openPhone(label, o);
    ok('(' + label + ': the household listener\'s errors are dropped in the SDK on her page)', await dropListenerErrors(P.page));
    await signIn(P.page, 'cara@memberrecheck.test');
    ok('(' + label + ': Cara boots into Olga\'s family)', await booted(P.page, caraUid, HID));
    await sleep(1500);
    return P;
  };

  if (MUT_STORE) {
    const probe = await openPhone('probe');
    const got = await probe.page.evaluate(() => fetch('/app/store-firebase.js', { cache: 'no-store' }).then((r) => r.text()));
    ok('(' + MUTANT + ' is what the browser is served)', got === MUT_STORE);
    await probe.page.browserContext().close();
  }

  /* ================================================================================================ */
  const olgaUid = await makeAccount('olga@memberrecheck.test');
  const CARA = await makeAccount('cara@memberrecheck.test');
  const O = await openPhone('olga', { tick: true });
  await signIn(O.page, 'olga@memberrecheck.test');
  HID = await until(() => hidOf(olgaUid), 20000);
  ok('(Olga boots into a family of her own)', !!HID && await booted(O.page, olgaUid, HID));
  await sleep(1500);

  /* ---- T1: the tick ---- */
  if (want('T1')) {
    console.log('T1. The tick: she is removed and does nothing; the note comes up by itself');
    const P = await caraOn('T1', { tick: true });
    const n0 = P.page.__checks.length;
    await until(() => P.page.__checks.length > n0, 5000);   // the first check after boot, so the removal lands within 1 s of a stamped check
    const how = await adminRemove(HID, CARA);
    ok('(T1: the removal is taken by the server)', how === 'removed', how);
    const t0 = Date.now();
    const note = await until(() => noteUp(P.page), 15000);
    ok('T1 tick: the note comes up within 15 s of the removal', !!note && /no longer in this family/.test(note), { note, ms: Date.now() - t0, checks: P.page.__checks.length - n0 });
    console.log('    (T1: ' + (note ? 'note up in ' + (Date.now() - t0) + ' ms' : 'no note after 15 s') + ')');
    try { await P.page.browserContext().close(); } catch (e) {}
  }

  /* ---- T1c: a member the tick must not disturb, and the hidden half ---- */
  if (want('T1c')) {
    console.log('T1c. A member: the tick asks while she is visible and never while hidden');
    const hh = (await adminGet('households/' + HID)) || {};
    const links = await adminList('households/' + HID + '/ownerLinks');
    const noLinks = !Object.keys(hh.pendingLinks || {}).length && !links.length && await O.page.evaluate(() => Object.keys(window.LL.ownerLinks || {}).length === 0);
    ok('(T1c precondition: Olga has no invite links, so tidyOwnerLinks reads nothing)', noLinks, { pendingLinks: Object.keys(hh.pendingLinks || {}), ownerLinks: links.length });
    const stamps = () => O.page.__checks.slice();
    const a0 = mono();
    await sleep(10000);
    const inVisible = stamps().filter((t) => t >= a0 && t <= a0 + 10000);
    const noteO = await noteUp(O.page);
    ok('T1c visible: at least 2 checks in 10 s and no note', inVisible.length >= 2 && !noteO, { checks: inVisible.map((t) => t - a0), noteO, all: stamps().map((t) => t - a0) });
    await O.page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    });
    const t = mono();
    await sleep(12500);
    const inHidden = stamps().filter((x) => x >= t + 2500 && x <= t + 12500);
    ok('T1c hidden: no check in the window', inHidden.length === 0, { checks: inHidden.map((x) => x - t), all: stamps().map((x) => x - t) });
    await O.page.evaluate(() => { delete document.visibilityState; delete document.hidden; });
  }

  /* ---- T1d: a slow answer is not stacked under the next tick ---- */
  if (want('T1d')) {
    console.log('T1d. A member: while a check is still out, the tick does not send another');
    const pg = O.page;
    await sleep(2500);   // let any ask already out settle, so the window below starts clean
    /* sent is the checks the handler saw WHILE the hold was on, counted in the handler itself. A time window here once
       counted a check stamped in the same millisecond the window opened, seen just before the hold: CI on 21 Dec read
       {"sent":2,"held":1} on a store that held exactly one. */
    pg.__held = []; pg.__seenHeld = 0; pg.__hold = true;
    await sleep(6500);   // the shim ticks every 2 s: 3 ticks land in the window
    const sent = pg.__seenHeld;
    pg.__hold = false;
    const held = pg.__held.splice(0);
    for (const rq of held) { try { rq.continue(); } catch (e) {} }
    ok('(T1d: exactly one check was really sent and held, so the row below is not about silence)', sent === 1 && held.length === 1, { sent, held: held.length });
    ok('T1d busy: one ask out at a time while the answer is held (at most 1 check in 6.5 s)', sent <= 1, { sent });
    // The held ask is answered: the flag must be let go, so a later tick sends again.
    const r0 = mono();
    const again = await until(() => pg.__checks.some((t) => t > r0), 7000);
    ok('T1d release: after the held ask is answered, a later tick sends again', !!again, { checks: pg.__checks.filter((t) => t > r0).length });
    // One synchronous throw from the check itself (staged by the served store's inert hook): the flag must still clear.
    await pg.evaluate(() => { window.__recheckThrown = false; window.__recheckThrowOnce = true; });
    const threw = await until(() => pg.evaluate(() => window.__recheckThrown === true), 7000);
    ok('(T1d: a tick really reached the check and it threw once, synchronously)', !!threw, threw);
    const r1 = mono();
    const afterThrow = await until(() => pg.__checks.some((t) => t > r1), 7000);
    ok('T1d sync throw: after one synchronous throw from the check, a later tick still sends', !!afterThrow, { checks: pg.__checks.filter((t) => t > r1).length });
  }

  /* ---- T2: a refused save ---- */
  if (want('T2')) {
    console.log('T2. A refused save asks at once, forced past the 30 s throttle');
    const P = await caraOn('T2', {});
    const n0 = P.page.__checks.length;
    await flipVisible(P.page);   // a return to the page: a check, which stamps memberCheckAt and finds her a member
    await until(() => P.page.__checks.length > n0, 5000);
    const tv = P.page.__checks[P.page.__checks.length - 1] || mono();
    await sleep(1500);
    ok('(T2: the return to the page found her a member: no note)', !(await noteUp(P.page)));
    const how = await adminRemove(HID, CARA);
    ok('(T2: the removal is taken by the server)', how === 'removed', how);
    const toastBefore = await P.page.evaluate(() => { const t = document.getElementById('toast'); return t ? { show: t.classList.contains('show'), text: t.textContent } : null; });
    ok('(T2: no save toast before the log, so the 2 minute gate is open)', !toastBefore || !toastBefore.show, toastBefore);
    const tLog = mono();
    await P.page.evaluate(() => { try { addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 60000, notes: 'cara-refused' }); } catch (e) {} });
    const note = await until(() => noteUp(P.page), 10000);
    ok('T2 refused save: the note comes up within 10 s of the log', !!note && /no longer in this family/.test(note), { note, ms: mono() - tLog });
    ok('(T2 guard: the refusal landed within 25 s of the return to the page, so an unforced call would still be inside the 30 s throttle)', tLog - tv < 25000, tLog - tv);
    const perf = await P.page.evaluate(() => performance.now());
    ok('(T2 guard: under 280 s since load, so no production tick can have fired)', perf < 280000, perf);
    try { await P.page.browserContext().close(); } catch (e) {}
  }

  /* ---- T3: a quiet listener ---- */
  if (want('T3')) {
    console.log('T3. The listener is quiet (every Listen request cut): a check that sends a batchGet finds it');
    const P = await caraOn('T3', { tick: true });
    P.page.__listenCut = true;
    await P.page.evaluate(() => window.LL.db.disableNetwork().then(() => window.LL.db.enableNetwork()));
    const how = await adminRemove(HID, CARA);
    ok('(T3: the removal is taken by the server, and the SDK cannot hear of it)', how === 'removed', how);
    const t0 = Date.now();
    const note = await until(() => noteUp(P.page), 20000);
    ok('T3 quiet listener: the note comes up within 20 s', !!note && /no longer in this family/.test(note), { note, ms: Date.now() - t0 });
    console.log('    (T3: ' + (note ? 'note up in ' + (Date.now() - t0) + ' ms' : 'no note after 20 s') + ')');
    try { await P.page.browserContext().close(); } catch (e) {}
  }

  /* ================================================================================================ */
  ok('Olga\'s page threw nothing', O.errs.length === 0, O.errs.slice(0, 4));
  for (const p of phones) { try { await p.page.browserContext().close(); } catch (e) {} }
  await browser.close();
  serveProc.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('MEMBER-RECHECK: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
