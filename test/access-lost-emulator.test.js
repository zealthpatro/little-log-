/* A caregiver removed from her family while her page listens reaches the note that says so, on the real SDK.
 *
 * The REAL app/store-firebase.js client and the SDK it ships (app/vendor/firebase) against the Firestore + Auth
 * emulators and the real rules, two browser contexts (two phones). Olga owns a family; Cara is a caregiver in it,
 * booted with the household listeners live. Olga removes her with the update removeMember sends (members.<uid> and
 * memberInfo.<uid> deleted, formerMemberInfo.<uid> written), under Olga's own sign-in. Cara's page must then show
 * #ll-access-lost (showAccessLost), the calm "You're no longer in this family" note, and the SDK must not throw.
 *
 * Reported 28 Nov 2026 by the widgets lane: on 10.12.2 the household listener's error callback never fired and the
 * page threw "INTERNAL ASSERTION FAILED: Unexpected state" four times. That run was on uncommitted code; R to R7
 * (R7 is its exact staging) and its own blob-sync section re-run on the committed trees never reproduced it.
 *
 *   M  nobody is removed: a member coming back to the page (Olga, online) sees no note; Cara coming back while the
 *      check's server read fails as offline, then as a token blip (staged in the SDK), sees none either and keeps
 *      her family pointer. The return-to-page check must never fire on a doubt.
 *   R  the removal while she is idle on Home
 *   R2 the same, a second removal right after she is re-added and has booted again (a page that has already been
 *      through one removal)
 *   R3 the removal made by an admin write (the server, bypassing the rules), as the widgets lane's setup did
 *   R4 the removal lands while Cara has her own writes in flight: an entry logged and a setting changed a moment
 *      before, so the server refuses writes the SDK has already sent or queued
 *   R5 Cara has Cubby open in two tabs of one browser (one IndexedDB, Firestore's multi-tab persistence:
 *      firebase-init.js enablePersistence synchronizeTabs) when she is removed: both tabs reach the note
 *   R6 the failure as reported: the household listener's error never reaches the app (dropped in the SDK on a fresh
 *      page of hers). No note while she stays on the page (so the listener's error is the only path, and it is
 *      gone); she switches away and back, and the note comes up from that return's own check with the server
 *   R7 the widgets lane's exact staging (Android team, 29 Nov: ~/cubby-reports/findings/
 *      firestore-internal-assertion-removed-member.md, "Exact staging"): Olga has just signed out through the SDK
 *      (auth.signOut, not LL.signOut); Cara's page went to about:blank and came back (a reload that boots from the
 *      persisted cache, resuming its listeners); an admin PATCH with updateMask members.`<uid>` and no fields
 *      removes only her members key; then an OS 'online' event. Recorded: whether the listener's own path put the
 *      note up, and every SDK assertion. Required: after she switches away and back, the note is up.
 *
 * SDK_DIR=<dir> serves the four compat bundles from <dir> in place of app/vendor/firebase/10.12.2 (to grade another
 * SDK build on the same test; the server is this checkout's own serve.js either way).
 *
 *   node test/access-lost-emulator.test.js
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
const FS_PORT = Number(process.env.FS_PORT) || 8807;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9807;
const WEB_PORT = Number(process.env.WEB_PORT) || 8808;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-accesslost';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-accesslost';

let pass = 0, fail = 0;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 700) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.ACCESS_LOST_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-accesslost-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { ACCESS_LOST_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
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
  const out = [];
  let tok = '';
  for (let i = 0; i < 20; i++) {
    const r = await fetch(FS_DOCS + p + '?pageSize=300' + (tok ? '&pageToken=' + encodeURIComponent(tok) : ''), { headers: ADMIN });
    if (!r.ok) break;
    const j = await r.json();
    (j.documents || []).forEach((d) => out.push({ id: d.name.split('/').pop(), data: fromValue({ mapValue: { fields: d.fields || {} } }) }));
    if (!j.nextPageToken) break;
    tok = j.nextPageToken;
  }
  return out;
}
/* Set top-level fields of a document as the server (the billing Worker writes pro this way). */
async function adminPatch(p, obj) {
  const mask = Object.keys(obj).map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
  const fields = {}; Object.keys(obj).forEach((k) => { fields[k] = toValue(obj[k]); });
  const r = await fetch(FS_DOCS + p + '?' + mask, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields }) });
  return r.ok;
}
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  /* A page that opens again while it is being read (a reload a section stages and waits for, R10b, R11) destroys the
     read's context: that is "not yet", read again. Any other error is still thrown. */
  const NAVIGATED = /Execution context was destroyed|Cannot find context with specified id|Inspected target navigated or closed/;
  while (Date.now() < stop) {
    try { v = await fn(); } catch (e) { if (!NAVIGATED.test(String(e && e.message))) throw e; v = null; }
    if (v) return v; await sleep(100);
  }
  return v;
}

/* ---------- inner phase ---------- */
(async () => {
  console.log('\na caregiver removed while her page listens reaches the note, real client, real rules' + (process.env.SDK_DIR ? ', SDK from ' + process.env.SDK_DIR : ', the SDK the app ships') + '\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')],
    { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  const servedStore = await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`).then((r) => r.text()).catch(() => '');
  ok('the static server serves THIS checkout\'s store-firebase.js, byte for byte', servedStore === fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'));

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  const SDK_DIR = process.env.SDK_DIR || '';
  const SDK_FILES = ['firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-firestore-compat.js', 'firebase-messaging-compat.js'];
  const sdkVersion = SDK_DIR ? ((fs.readFileSync(path.join(SDK_DIR, 'firebase-firestore-compat.js'), 'utf8').match(/FIRESTORE \(([0-9.]+)\)|"([0-9]+\.[0-9]+\.[0-9]+)"/) || [])[0] || SDK_DIR) : '10.12.2 (app/vendor)';
  const phones = [];
  const openPhone = async (label) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    const rec = { label, errs: [], asserts: [], warns: [], page };
    page.on('pageerror', (e) => { rec.errs.push(e.message); if (/INTERNAL ASSERTION FAILED/.test(e.message)) rec.asserts.push(e.message.slice(0, 200)); });
    page.on('console', (m) => {
      const t = m.text();
      if (/INTERNAL ASSERTION FAILED/.test(t)) rec.asserts.push(t.slice(0, 200));
      if (m.type() === 'warning' || m.type() === 'warn') rec.warns.push(t.slice(0, 200));
    });
    if (SDK_DIR) {
      await page.setRequestInterception(true);
      page.on('request', (rq) => {
        const u = new URL(rq.url()), f = u.pathname.split('/').pop();
        if (/\/app\/vendor\/firebase\//.test(u.pathname) && SDK_FILES.includes(f)) {
          return rq.respond({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join(SDK_DIR, f)) });
        }
        rq.continue();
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
  /* The native widget, stood in for on the web: each clear and write is kept in sessionStorage, so a reload keeps the
     record. Installed for every later document and into the one already open. */
  const WIDGET_STUB = () => {
    const BIN = { snapshot: [1], shortcuts: ['feed', 'sleep', 'diaper', 'pump', 'activity', 'measure', 'milestone'] };
    const log = (x) => { try { const a = JSON.parse(sessionStorage.getItem('__wz') || '[]'); a.push(x); sessionStorage.setItem('__wz', JSON.stringify(a)); } catch (e) {} };
    const W = { versions: () => Promise.resolve(BIN), hasWidgets: () => Promise.resolve(false),
      setSnapshot: (j) => { let st = ''; try { st = JSON.parse(j).state; } catch (e) {} log({ op: 'set', state: st }); return Promise.resolve(null); },
      clear: () => { log({ op: 'clear' }); return Promise.resolve(false); } };
    Object.defineProperty(window, '__cubbyWidgetBinary', { configurable: true, get: () => BIN, set: () => {} });
    Object.defineProperty(window, 'cubbyWidget', { configurable: true, get: () => W, set: () => {} });
  };
  const stubWidget = async (page) => { await page.evaluateOnNewDocument(WIDGET_STUB); await page.evaluate(WIDGET_STUB); };
  const widgetLog = (page) => page.evaluate(() => { try { return JSON.parse(sessionStorage.getItem('__wz') || '[]'); } catch (e) { return []; } });
  /* Covered means the family cannot be seen or touched: an overlay over the whole screen that is not see-through, and
     no sheet or modal of hers left open (under it, or over it). */
  const coveredUp = (page) => page.evaluate(() => {
    const o = document.getElementById('llAuthOv'); if (!o) return false;
    const cs = getComputedStyle(o), r = o.getBoundingClientRect();
    const opaque = cs.backgroundImage !== 'none' || !/^(transparent|rgba\(\d+, \d+, \d+, 0\))$/.test(cs.backgroundColor);
    const open = !!document.querySelector('#sheet.show') || !!document.getElementById('llModalOv');
    return opaque && !open && r.width >= innerWidth && r.height >= innerHeight;
  });
  // The accessLost wipe's mark on the glass: a clear and then the signed-out snapshot ('switch' sends no snapshot).
  const lostWipe = (log) => log.some((x, i) => x.op === 'clear' && log.slice(i + 1).some((y) => y.op === 'set' && y.state === 'signedOut'));
  const familyShown = (page) => page.evaluate(() => !document.getElementById('llAuthOv') && !!(window.LL && LL.hhBooted));
  /* Every load of a page's main frame after this call, with the reason Chrome gives (reload, script). A section
     asserts the loads it stages and fails on any other. */
  const navWatch = (page) => {
    const w = { loads: [] };
    page.on('framenavigated', (f) => { if (f === page.mainFrame()) w.loads.push(f.url().replace(/^https?:\/\/[^/]+/, '')); });
    return w;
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
    console.log('    (not booted as ' + uid + ' into ' + hid + ': ' + JSON.stringify(await page.evaluate(() => ({ uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: window.LL.householdId || null, door: ((document.getElementById('llAuthOv') || {}).innerText || '').slice(0, 120) }))) + ')');
    return false;
  };
  /* Put Cara into Olga's family as a caregiver, the shape a join leaves: her role and info on the household, and her
     own users doc naming it (what resolveHousehold reads at her sign-in). */
  const addCaregiver = async (hid, uid) => {
    const hh = (await adminGet('households/' + hid)) || {};
    const fm = Object.assign({}, hh.formerMemberInfo || {}); delete fm[uid];
    return (await adminPatch('households/' + hid, {
      members: Object.assign({}, hh.members || {}, { [uid]: 'caregiver' }),
      memberInfo: Object.assign({}, hh.memberInfo || {}, { [uid]: { name: 'Cara Lind', relationship: 'Auntie', role: 'caregiver', setupDone: true } }),
      formerMemberInfo: fm
    })) && (await adminPatch('users/' + uid, { householdId: hid }));
  };
  /* Olga removes her: the update removeMember sends, from Olga's own page, under the real rules. */
  const removeFrom = (owner, hid, uid) => owner.page.evaluate((h, u) => {
    const del = firebase.firestore.FieldValue.delete(), up = {};
    up['members.' + u] = del; up['memberInfo.' + u] = del; up['formerMemberInfo.' + u] = { name: 'Cara Lind', relationship: 'Auntie', avatar: null };
    return window.LL.db.collection('households').doc(h).update(up).then(() => 'removed', (e) => 'refused: ' + (e && e.code));
  }, hid, uid);
  const noteUp = (page) => page.evaluate(() => {
    const n = document.getElementById('ll-access-lost');
    return n ? (n.innerText || '').slice(0, 80) : null;
  });

  /* ================================================================================================ */
  console.log('R. Olga removes Cara while Cara\'s page listens (' + sdkVersion + ')');
  const olgaUid = await makeAccount('olga@accesslost.test');
  const caraUid = await makeAccount('cara@accesslost.test');
  const O = await openPhone('olga');
  await signIn(O.page, 'olga@accesslost.test');
  const hid = await until(() => hidOf(olgaUid), 20000);
  ok('Olga boots into a family of her own', !!hid && await booted(O.page, olgaUid, hid));
  ok('(Cara is put into it as a caregiver)', await addCaregiver(hid, caraUid));
  const C = await openPhone('cara');
  await signIn(C.page, 'cara@accesslost.test');
  ok('Cara boots into Olga\'s family', await booted(C.page, caraUid, hid));
  await sleep(1500); // every listener startSync attaches has had its first answer
  ok('(no note before the removal, and no SDK assertion so far)', !(await noteUp(C.page)) && C.asserts.length === 0, { note: await noteUp(C.page), asserts: C.asserts });

  console.log('M. Nobody is removed: coming back to the page, online and offline, puts up nothing');
  const flip = (page) => page.evaluate(() => {
    const set = (v) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => v === 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); };
    set('hidden'); set('visible');
  });
  const unflip = (page) => page.evaluate(() => { delete document.visibilityState; delete document.hidden; });
  await flip(O.page);
  await sleep(3000);
  ok('M Olga (the owner, online) comes back to the page: no note, and still in her family on the server', !(await noteUp(O.page)) && await hidOf(olgaUid) === hid, { note: await noteUp(O.page), hid: await hidOf(olgaUid) });
  await unflip(O.page);
  /* A doubt, not a refusal: the server read fails the way an offline phone or a token blip makes it fail. Staged in
     the SDK (its get rejects with that code), because the emulated offline mode does not cut Firestore's open
     connection: a server read made under it resolved in 1 ms. */
  const doubt = async (page, code) => {
    await page.evaluate((c) => {
      const f = window.firebase.firestore, orig = f.DocumentReference.prototype.get;
      window.__doubtGets = 0;
      f.DocumentReference.prototype.get = function () {
        if (/^households\/[^/]+$/.test(this.path || '')) { window.__doubtGets++; return Promise.reject(Object.assign(new Error('staged: ' + c), { code: c })); }
        return orig.apply(this, arguments);
      };
      /* r3.3: the re-check's proof is serverAsk, a transaction read that never commits, so it asks through
         Transaction.get(ref), not DocumentReference.get. The same staged error (a plain Error: the runner
         rejects at once, no retry, no commit), counted in the same __doubtGets. */
      const origTx = f.Transaction.prototype.get;
      f.Transaction.prototype.get = function (r) {
        if (/^households\/[^/]+$/.test((r && r.path) || '')) { window.__doubtGets++; return Promise.reject(Object.assign(new Error('staged: ' + c), { code: c })); }
        return origTx.apply(this, arguments);
      };
      window.__undoDoubt = () => { f.DocumentReference.prototype.get = orig; f.Transaction.prototype.get = origTx; };
    }, code);
    await flip(page);
    await sleep(1500);
    const r = { note: await noteUp(page), gets: await page.evaluate(() => window.__doubtGets) };
    await page.evaluate(() => window.__undoDoubt());
    await unflip(page);
    return r;
  };
  const dOff = await doubt(C.page, 'unavailable');
  ok('M Cara comes back to the page and the check is answered "offline": it asked, and put up no note', dOff.gets >= 1 && !dOff.note, dOff);
  await sleep(31000); // past the check's half-minute throttle
  const dTok = await doubt(C.page, 'unauthenticated');
  ok('M and answered "unauthenticated" (a token blip): no note either', dTok.gets >= 1 && !dTok.note, dTok);
  ok('M and her pointer still names the family', await hidOf(caraUid) === hid, await hidOf(caraUid));
  const warnsBefore = C.warns.length;
  const r1 = await removeFrom(O, hid, caraUid);
  ok('(Olga\'s removal is taken by the server)', r1 === 'removed', r1);
  const t0 = Date.now();
  const note = await until(() => noteUp(C.page), 15000);
  const tookMs = Date.now() - t0;
  console.log('    (Cara\'s page after the removal: note ' + (note ? 'up in ' + tookMs + ' ms' : 'NOT up after 15 s') + '; household listen warnings ' + JSON.stringify(C.warns.slice(warnsBefore).filter((w) => /household listen/.test(w)))
    + '; SDK assertions ' + C.asserts.length + ')');
  ok('R Cara\'s page shows "You\'re no longer in this family" within 15 s of the removal', !!note && /no longer in this family/.test(note), { note, tookMs, warns: C.warns.slice(warnsBefore) });
  ok('R and the SDK throws no INTERNAL ASSERTION on the way', C.asserts.length === 0, C.asserts.slice(0, 4));
  ok('R and her page throws nothing else', C.errs.filter((e) => !/INTERNAL ASSERTION/.test(e)).length === 0, C.errs.slice(0, 4));
  const ptr = await until(async () => { const u = await adminGet('users/' + caraUid); return u && u.householdId === null ? u : null; }, 8000);
  ok('R and her users doc lets go of the family (householdId cleared, the family remembered as former)', !!ptr && (ptr.formerHouseholdIds || []).includes(hid), await adminGet('users/' + caraUid));

  /* ================================================================================================ */
  console.log('R2. Cara is added back, signs in again on the same page, and is removed a second time');
  await C.page.evaluate(() => { const b = document.getElementById('ll-al-btn'); if (b) b.click(); else window.LL.signOut(); });
  await C.page.waitForFunction(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv'), { timeout: 15000 }).catch(() => {});
  ok('(Cara is back at the door, the note gone)', !(await noteUp(C.page)) && await C.page.evaluate(() => !window.LL.auth.currentUser));
  ok('(Cara is put back into the family)', await addCaregiver(hid, caraUid));
  const assertsBefore = C.asserts.length, errsBefore = C.errs.length;
  await signIn(C.page, 'cara@accesslost.test');
  ok('Cara boots into Olga\'s family again', await booted(C.page, caraUid, hid));
  await sleep(1500);
  const r2 = await removeFrom(O, hid, caraUid);
  ok('(the second removal is taken by the server)', r2 === 'removed', r2);
  const note2 = await until(() => noteUp(C.page), 15000);
  ok('R2 the note comes up again', !!note2 && /no longer in this family/.test(note2), { note2 });
  ok('R2 with no INTERNAL ASSERTION', C.asserts.length === assertsBefore, C.asserts.slice(assertsBefore, assertsBefore + 4));
  ok('R2 and nothing else thrown', C.errs.slice(errsBefore).filter((e) => !/INTERNAL ASSERTION/.test(e)).length === 0, C.errs.slice(errsBefore, errsBefore + 4));

  /* Cara out through the note's button, back into the family, and booted again; then `remove` takes her out. */
  const cycle = async (tag, remove, before) => {
    await C.page.evaluate(() => { const b = document.getElementById('ll-al-btn'); if (b) b.click(); else window.LL.signOut(); });
    await C.page.waitForFunction(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv'), { timeout: 15000 }).catch(() => {});
    ok('(' + tag + ': Cara is back at the door and put back into the family)', !(await noteUp(C.page)) && await addCaregiver(hid, caraUid));
    await signIn(C.page, 'cara@accesslost.test');
    ok(tag + ': Cara boots into Olga\'s family again', await booted(C.page, caraUid, hid));
    await sleep(1500);
    const a0 = C.asserts.length, e0 = C.errs.length, w0 = C.warns.length;
    if (before) await before();
    const how = await remove();
    ok('(' + tag + ': the removal is taken by the server)', how === 'removed', how);
    const t = Date.now();
    const n = await until(() => noteUp(C.page), 15000);
    await sleep(1500); // anything the refusals set off has landed
    console.log('    (' + tag + ': note ' + (n ? 'up in ' + (Date.now() - t - 1500) + ' ms' : 'NOT up after 15 s') + '; household listen warnings ' + JSON.stringify(C.warns.slice(w0).filter((w) => /household listen/.test(w)))
      + '; SDK assertions ' + (C.asserts.length - a0) + ')');
    ok(tag + ' the note comes up', !!n && /no longer in this family/.test(n), { n, warns: C.warns.slice(w0, w0 + 6) });
    ok(tag + ' with no INTERNAL ASSERTION', C.asserts.length === a0, C.asserts.slice(a0, a0 + 4));
    ok(tag + ' and nothing else thrown', C.errs.slice(e0).filter((e) => !/INTERNAL ASSERTION/.test(e)).length === 0, C.errs.slice(e0, e0 + 4));
  };
  /* The same fields, written as the server (the Admin SDK and the REST API bypass the rules). */
  const adminRemove = async () => {
    const hh = (await adminGet('households/' + hid)) || {};
    const members = Object.assign({}, hh.members || {}), info = Object.assign({}, hh.memberInfo || {});
    delete members[caraUid]; delete info[caraUid];
    return (await adminPatch('households/' + hid, { members, memberInfo: info, formerMemberInfo: Object.assign({}, hh.formerMemberInfo || {}, { [caraUid]: { name: 'Cara Lind', relationship: 'Auntie', avatar: null } }) })) ? 'removed' : 'admin write failed';
  };

  console.log('R3. An admin write removes her');
  await cycle('R3', adminRemove);

  console.log('R4. The removal lands while her own writes are in flight');
  await cycle('R4', () => removeFrom(O, hid, caraUid), async () => {
    await C.page.evaluate(() => {
      try { addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 60000, notes: 'cara-in-flight' }); } catch (e) {}
      try { state.settings.unit = state.settings.unit === 'oz' ? 'ml' : 'oz'; persist(); } catch (e) {}
    });
    await sleep(150);
  });

  console.log('R5. Two tabs of hers, one browser, when she is removed');
  {
    await C.page.evaluate(() => { const b = document.getElementById('ll-al-btn'); if (b) b.click(); else window.LL.signOut(); });
    await C.page.waitForFunction(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv'), { timeout: 15000 }).catch(() => {});
    ok('(R5: Cara is put back into the family)', await addCaregiver(hid, caraUid));
    await signIn(C.page, 'cara@accesslost.test');
    ok('R5: Cara boots into Olga\'s family in her first tab', await booted(C.page, caraUid, hid));
    /* Her second tab: the same browser context (one IndexedDB, one sign-in). */
    const T2 = { label: 'cara-tab2', errs: [], asserts: [], warns: [] };
    T2.page = await C.page.browserContext().newPage();
    T2.page.on('pageerror', (e) => { T2.errs.push(e.message); if (/INTERNAL ASSERTION FAILED/.test(e.message)) T2.asserts.push(e.message.slice(0, 200)); });
    T2.page.on('console', (m) => { const t = m.text(); if (/INTERNAL ASSERTION FAILED/.test(t)) T2.asserts.push(t.slice(0, 200)); if (m.type() === 'warning' || m.type() === 'warn') T2.warns.push(t.slice(0, 200)); });
    if (SDK_DIR) {
      await T2.page.setRequestInterception(true);
      T2.page.on('request', (rq) => { const u = new URL(rq.url()), f = u.pathname.split('/').pop();
        if (/\/app\/vendor\/firebase\//.test(u.pathname) && SDK_FILES.includes(f)) return rq.respond({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join(SDK_DIR, f)) });
        rq.continue(); });
    }
    /* Per-tab capture (15 Dec 2026, a red R5 on CI: the second tab loaded twice and showed no note): every console
       line, page error and main-frame load of both tabs, from here on, printed when R5 is red. */
    const t0 = Date.now(), tabLog = { tab1: [], tab2: [] };
    const capture = (page, key) => {
      const at = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';
      const onC = (m) => tabLog[key].push(at() + ' ' + m.type() + ' ' + m.text().slice(0, 220));
      const onE = (e) => tabLog[key].push(at() + ' pageerror ' + String(e.message).slice(0, 220));
      const onN = (f) => { if (f === page.mainFrame()) tabLog[key].push(at() + ' LOAD ' + f.url().replace(/\?.*$/, '')); };
      page.on('console', onC); page.on('pageerror', onE); page.on('framenavigated', onN);
      return () => { page.off('console', onC); page.off('pageerror', onE); page.off('framenavigated', onN); };
    };
    const uncap = [capture(C.page, 'tab1'), capture(T2.page, 'tab2')];
    await T2.page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await T2.page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
    ok('R5: and in her second tab, signed in already', await booted(T2.page, caraUid, hid));
    await sleep(1500);
    const a0 = C.asserts.length, e0 = C.errs.length;
    const how = await removeFrom(O, hid, caraUid);
    ok('(R5: the removal is taken by the server)', how === 'removed', how);
    const n1 = await until(() => noteUp(C.page), 15000), n2 = await until(() => noteUp(T2.page), 15000);
    await sleep(1500);
    console.log('    (R5: first tab note ' + (n1 ? 'up' : 'NOT up') + ', second tab note ' + (n2 ? 'up' : 'NOT up') + '; SDK assertions ' + (C.asserts.length - a0) + ' + ' + T2.asserts.length + ')');
    const removedAt = ((Date.now() - t0) / 1000).toFixed(1);
    if (!ok('R5 the note comes up in both tabs', !!n1 && !!n2, { n1, n2, warns1: C.warns.slice(-4), warns2: T2.warns.slice(-4) })) {
      console.log('    (R5 per-tab capture, seconds since the second tab opened; checked at ' + removedAt + 's)');
      ['tab1', 'tab2'].forEach((k) => tabLog[k].filter((l) => !/deprecated in the future/.test(l)).slice(-40).forEach((l) => console.log('      ' + k + ' ' + l)));
    }
    uncap.forEach((f) => f());
    ok('R5 with no INTERNAL ASSERTION in either', C.asserts.length === a0 && T2.asserts.length === 0, C.asserts.slice(a0).concat(T2.asserts).slice(0, 4));
    ok('R5 and nothing else thrown in either', C.errs.slice(e0).concat(T2.errs).filter((e) => !/INTERNAL ASSERTION/.test(e)).length === 0, C.errs.slice(e0).concat(T2.errs).slice(0, 4));
    try { await T2.page.close(); } catch (e) {}
  }

  console.log('R6. The household listener\'s error never reaches the app; she switches away and back');
  {
    await C.page.evaluate(() => { const b = document.getElementById('ll-al-btn'); if (b) b.click(); else window.LL.signOut(); });
    await C.page.waitForFunction(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv'), { timeout: 15000 }).catch(() => {});
    try { await C.page.browserContext().close(); } catch (e) {}
    ok('(R6: Cara is put back into the family)', await addCaregiver(hid, caraUid));
    const D = await openPhone('cara-r6');
    /* Every error a households/{id} listener attached from now on would get is swallowed: its success callback
       still runs, its error callback never does, as in the report. */
    const dropped = await D.page.evaluate(() => {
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
    ok('(R6: the household listener\'s errors are dropped in the SDK on her fresh page)', dropped);
    await signIn(D.page, 'cara@accesslost.test');
    ok('R6: Cara boots into Olga\'s family', await booted(D.page, caraUid, hid));
    await sleep(1500);
    const how = await removeFrom(O, hid, caraUid);
    ok('(R6: the removal is taken by the server)', how === 'removed', how);
    await until(async () => (await D.page.evaluate(() => window.__hhErrorsDropped)) >= 1, 15000);
    await sleep(2500); // past the 1.5 s re-check the listener's own path would have made
    const quiet = { note: await noteUp(D.page), dropped: await D.page.evaluate(() => window.__hhErrorsDropped) };
    ok('(R6: with that error gone, nothing on the page notices while she stays on it: no note, the error was swallowed)', !quiet.note && quiet.dropped >= 1, quiet);
    /* She switches to another app and back (the page goes hidden, then visible). */
    await D.page.evaluate(() => {
      const set = (v) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => v === 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); };
      set('hidden'); set('visible');
    });
    const back = await until(() => noteUp(D.page), 8000);
    ok('R6 coming back to the page brings the note up', !!back && /no longer in this family/.test(back), { back });
    ok('R6 with no INTERNAL ASSERTION and nothing thrown', D.asserts.length === 0 && D.errs.length === 0, D.errs.slice(0, 4));
  }

  console.log('R7. The widgets lane\'s staging: an SDK sign-out on Olga\'s phone, Cara\'s page reloaded, her members key removed');
  {
    ok('(R7: Cara is put back into the family)', await addCaregiver(hid, caraUid));
    const E = await openPhone('cara-r7');
    await signIn(E.page, 'cara@accesslost.test');
    ok('R7: Cara boots into Olga\'s family', await booted(E.page, caraUid, hid));
    await sleep(1500);
    const oOut = await O.page.evaluate(() => window.LL.auth.signOut().then(() => !window.LL.auth.currentUser));
    ok('(R7: Olga signs out through the SDK on her own phone)', oOut);
    await E.page.goto('about:blank');
    await E.page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
    ok('R7: Cara opens Cubby again and boots from her phone\'s cache', await booted(E.page, caraUid, hid));
    const a0 = E.asserts.length;
    const rm = await fetch(FS_DOCS + 'households/' + hid + '?updateMask.fieldPaths=' + encodeURIComponent('members.`' + caraUid + '`'), { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: {} }) });
    ok('(R7: only her members key is removed, by an admin write)', rm.status === 200 && !(((await adminGet('households/' + hid)) || {}).members || {})[caraUid], rm.status);
    const viaListener = await until(() => noteUp(E.page), 15000);
    const assertsAtRemoval = E.asserts.length - a0;
    await sleep(500);
    await E.page.evaluate(() => window.dispatchEvent(new Event('online')));
    await sleep(1500);
    const assertsAfterOnline = E.asserts.length - a0 - assertsAtRemoval;
    console.log('    (R7: the listener\'s own path ' + (viaListener ? 'put the note up' : 'put NOTHING up in 15 s') + '; SDK assertions after the removal ' + assertsAtRemoval + ', after the online event ' + assertsAfterOnline
      + '; household listen warnings ' + JSON.stringify(E.warns.filter((w) => /household listen/.test(w))) + ')');
    await E.page.evaluate(() => {
      const set = (v) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => v === 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); };
      set('hidden'); set('visible');
    });
    const n = viaListener || await until(() => noteUp(E.page), 8000);
    ok('R7 the note is up once she has come back to the page, whatever the SDK did', !!n && /no longer in this family/.test(n), { n, asserts: E.asserts.slice(a0, a0 + 4) });
    ok('R7 and her page throws nothing but the SDK\'s own assertions (recorded above)', E.errs.filter((e) => !/INTERNAL ASSERTION/.test(e)).length === 0, E.errs.slice(0, 4));
  }

  console.log('R8. She is really removed while a write to her own users doc is still on its way (T92)');
  /* The note clears her pointer, so it first proves she is out: a refusal while her own users doc has a write on
     its way can mean "not yet" (a join, a new family). It waits for that write to be answered and asks the server
     again. That wait must never hide a true removal: once her write lands, the note comes up. Her writes are held
     (the write stream waiting) while her reads are answered, as on a slow upload. */
  if (SDK_DIR) console.log('    (R8 skipped: it holds requests itself, and SDK_DIR already intercepts them)');
  else {
    ok('(R8: Cara is put back into the family)', await addCaregiver(hid, caraUid));
    const F = await openPhone('cara-r8');
    const h = { on: false, held: [] };
    await F.page.setRequestInterception(true);
    F.page.on('request', (r) => { if (h.on && /\/Write\/channel/.test(r.url())) h.held.push(r); else r.continue().catch(() => {}); });
    await stubWidget(F.page);
    await signIn(F.page, 'cara@accesslost.test');
    ok('R8: Cara boots into Olga\'s family', await booted(F.page, caraUid, hid));
    await sleep(1500);
    const w8 = (await widgetLog(F.page)).length;
    const sheet8 = await F.page.evaluate(() => { openSheet('<div class="sheet-title">Log a feed</div>'); return !!document.querySelector('#sheet.show'); });
    h.on = true;
    const pending = await F.page.evaluate((u) => {
      const ref = window.LL.db.collection('users').doc(u);
      ref.set({ r8: Date.now() }, { merge: true });
      return ref.get({ source: 'cache' }).then((d) => d.metadata.hasPendingWrites);
    }, caraUid);
    await sleep(800);
    ok('(R8: a write to her own users doc waits, unsent)', pending === true && h.held.length > 0, { pending, held: h.held.length });
    ok('(R8: the removal is taken by the server)', (await adminRemove()) === 'removed');
    await sleep(6000);
    ok('R8 while her own write is unanswered, the refusal says nothing yet', !(await noteUp(F.page)), await noteUp(F.page));
    ok('R8 and her pointer is untouched', (await hidOf(caraUid)) === hid, await hidOf(caraUid));
    ok('(R8: a sheet of hers was open when the refusal came)', sheet8);
    ok('R8 but the family that refused her is covered while it waits, her sheet closed (T94)', await coveredUp(F.page), await F.page.evaluate(() => { const o = document.getElementById('llAuthOv'); return { ov: o ? o.className + ' ' + getComputedStyle(o).backgroundImage.slice(0, 30) : null, sheet: !!document.querySelector('#sheet.show') }; }));
    ok('R8 and the widget has forgotten it (T94)', lostWipe((await widgetLog(F.page)).slice(w8)), (await widgetLog(F.page)).slice(w8));
    const card8 = await until(() => F.page.evaluate(() => { const c = document.querySelector('#llAuthOv .conn-card'); return c ? { text: c.innerText, retry: !!c.querySelector('.es-cta'), out: !!c.querySelector('.ll-conn-signout') } : null; }), 8000);
    ok('R8 a longer wait gets its own words: still checking, nothing to retry, a way out (T94)', !!card8 && /Still checking your Cubby/.test(card8.text) && !/offline|Try again/i.test(card8.text) && !card8.retry && card8.out, card8);
    ok('R8 and the cover still holds under that card', await coveredUp(F.page));
    h.on = false; h.held.splice(0).forEach((r) => r.continue().catch(() => {}));
    const n = await until(() => noteUp(F.page), 30000);
    ok('R8 once it is answered, the true removal still brings the note up', !!n && /no longer in this family/.test(n), { n });
    const ptr = await until(async () => { const u = await adminGet('users/' + caraUid); return u && !u.householdId ? u : null; }, 15000);
    ok('R8 and her users doc lets go of the family', !!ptr, await adminGet('users/' + caraUid));
    ok('R8 nothing thrown', F.errs.filter((e) => !/INTERNAL ASSERTION/.test(e)).length === 0, F.errs.slice(0, 4));
  }

  /* R9-R10 (T94). Dana starts a family and her writes never leave the phone; she opens the app again with them held.
     After BORN_WAIT_MS her family opens from the phone, and its listeners are refused (the server has no household
     yet, or one that is not hers). A family she made that has not landed is never a removal question: it stays
     shown, nothing is covered, wiped, said or written. Once her pointer is answered the page opens again, once. */
  const holdOn = (h) => async (page) => {
    await page.setRequestInterception(true);
    page.on('request', (r) => { if (h.on && /\/Write\/channel/.test(r.url())) h.held.push(r); else r.continue().catch(() => {}); });
  };
  const bornHeld = async (email, tag, stranger) => {
    const uid = await makeAccount(email);
    const D = await openPhone(tag);
    const h = { on: true, held: [] };
    await holdOn(h)(D.page);
    const navD = navWatch(D.page);
    await signIn(D.page, email);
    const made = await until(() => D.page.evaluate((u) => { try { const m = JSON.parse(localStorage.getItem('cubby-pending:' + u) || 'null'); return m && m.kind === 'born' && m.hid ? m : null; } catch (e) { return null; } }, uid).catch(() => null), 20000);
    /* The marker is set before the batch is queued. Close the page only once her pointer is in this phone's own copy
       and the write has gone out (held): closed sooner on a slow runner, the queue never reached IndexedDB and the
       relaunch, finding no pointer, started a second family (CI, 538a82c2). */
    const cachedPtr = () => D.page.evaluate((u) => window.LL && LL.db ? LL.db.collection('users').doc(u).get({ source: 'cache' }).then((d) => (d.exists && d.data().householdId) || null, () => null) : null, uid).catch(() => null);   // a navigation mid-read is not an answer
    const queued = await until(async () => h.held.length > 0 && (await cachedPtr()) === (made && made.hid), 20000);
    ok('(' + tag + ': her pointer is in this phone\'s copy and her write has gone out, before the app is closed)', !!queued, { made: made && made.hid, cached: await cachedPtr(), held: h.held.length });
    ok('(' + tag + ': the phone that made the family never opened again while it did)', navD.loads.length === 0, navD.loads);
    const ctx = D.page.browserContext();
    await D.page.close();
    const foreign = stranger ? await adminPatch('households/' + made.hid, { ownerId: 'someoneElse', members: { someoneElse: 'owner' } }) : true;
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.evaluateOnNewDocument(() => { setInterval(() => { if (document.getElementById('ll-access-lost')) window.__sawLost = true; }, 30); });
    await stubWidget(page); await holdOn(h)(page);
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const t0 = Date.now();
    await page.goto(appUrl(), { waitUntil: 'domcontentloaded', timeout: 45000 });
    const nav = navWatch(page);   // from here, every load is one this section stages, or a failure
    if (process.env.ACCESS_LOST_STAGE_STRAY_RELOAD) setTimeout(() => { page.evaluate(() => location.reload()).catch(() => {}); }, 9000);   // test-only: proves the row below can go red
    const opened = await until(() => page.evaluate((hh) => !!(window.LL && LL.hhBooted) && LL.householdId === hh && !document.getElementById('llAuthOv'), made.hid), 12000);
    const w0 = (await widgetLog(page)).length;
    return { uid, made, h, page, errs, opened, took: Date.now() - t0, w0, foreign, nav, sawLost: () => page.evaluate(() => !!window.__sawLost) };
  };
  const heldTenSeconds = async (tag, B) => {
    let shown = true;
    for (let i = 0; i < 20; i++) { if (!(await familyShown(B.page))) shown = false; await sleep(500); }
    const cache = await B.page.evaluate((u) => LL.db.collection('users').doc(u).get({ source: 'cache' }).then((d) => d.data() || {}), B.uid);
    ok(tag + ' her new family opens from the phone while its writes wait', !!B.opened, { took: B.took, made: B.made.hid, open: await B.page.evaluate(() => window.LL && LL.householdId) });
    ok(tag + ' and stays shown, never covered, while they wait (10 s)', shown);
    ok(tag + ' and never opens again while they wait: no reload anyone did not stage', B.nav.loads.length === 0, B.nav.loads);
    ok(tag + ' the widget never forgets it', !lostWipe((await widgetLog(B.page)).slice(B.w0)), (await widgetLog(B.page)).slice(B.w0));
    ok(tag + ' no note', !(await B.sawLost()));
    ok(tag + ' her pointer on this phone still names it, nothing moved to former', cache.householdId === B.made.hid && !cache.formerHouseholdIds, { made: B.made.hid, cache });
  };
  if (SDK_DIR) console.log('    (R9-R11 skipped: they hold requests themselves, and SDK_DIR already intercepts them)');
  else {
    console.log('R9. Her new family, refused before it lands: the server holds a household under that id that is not hers');
    const B9 = await bornHeld('dana@accesslost.test', 'dana-r9', true);
    ok('(R9: a household not hers is under that id on the server, her writes held)', !!B9.foreign && B9.h.held.length > 0, { held: B9.h.held.length });
    await heldTenSeconds('R9', B9);
    B9.h.on = false; B9.h.held.splice(0).forEach((r) => r.continue().catch(() => {}));
    const home = await until(async () => { const p = await hidOf(B9.uid); return p && p !== B9.made.hid ? p : null; }, 45000);
    await sleep(2500);
    ok('R9 her batch is refused: she opens again with no family, and starts her own', !!home && (await B9.page.evaluate(() => window.LL && LL.householdId)) === home, { home, hid: await B9.page.evaluate(() => window.LL && LL.householdId) });
    ok('R9 never told she is no longer in a family', !(await B9.sawLost()));
    const u9 = (await adminGet('users/' + B9.uid)) || {};
    ok('R9 and nothing names the family that never was hers as one she left', !JSON.stringify(u9.formerHouseholdIds || []).includes(B9.made.hid), u9);
    ok('R9 nothing thrown', B9.errs.filter((e) => !/INTERNAL ASSERTION/.test(e)).length === 0, B9.errs.slice(0, 4));

    console.log('R10. Her new family lands after it opened from the phone: its listeners come back');
    const B10 = await bornHeld('erin@accesslost.test', 'erin-r10', false);
    ok('(R10: her writes held, nothing on the server)', B10.h.held.length > 0 && !(await adminGet('households/' + B10.made.hid)), { held: B10.h.held.length });
    await heldTenSeconds('R10', B10);
    B10.h.on = false; B10.h.held.splice(0).forEach((r) => r.continue().catch(() => {}));
    const landed = await until(async () => (await hidOf(B10.uid)) === B10.made.hid, 30000);
    const live = await until(() => B10.page.evaluate((hh) => !!(window.LL && LL.live) && LL.householdId === hh, B10.made.hid), 30000);
    ok('R10 her pointer lands', !!landed);
    ok('R10 and her family is live again, not left on dead listeners', !!live, await B10.page.evaluate(() => window.LL && { hid: LL.householdId, live: LL.live }));
    ok('R10 never told she is no longer in it', !(await B10.sawLost()));
    ok('R10 nothing thrown', B10.errs.filter((e) => !/INTERNAL ASSERTION/.test(e)).length === 0, B10.errs.slice(0, 4));

    console.log('R10b. The same, while she is half-way through an entry: the reopening waits for her');
    const B = await bornHeld('fay@accesslost.test', 'fay-r10b', false);
    ok('(R10b: her new family opens from the phone, its writes held)', !!B.opened && B.h.held.length > 0, { took: B.took, held: B.h.held.length });
    await B.page.evaluate(() => { window.__r10b = 1; openSheet('<div class="sheet-title">A note</div><textarea id="r10bText"></textarea>'); });
    await B.page.focus('#r10bText'); await B.page.keyboard.type('Slept on her side');
    B.h.on = false; B.h.held.splice(0).forEach((r) => r.continue().catch(() => {}));
    const landedB = await until(async () => (await hidOf(B.uid)) === B.made.hid, 30000);
    await sleep(10000);
    const kept = await B.page.evaluate(() => ({ same: !!window.__r10b, text: (document.getElementById('r10bText') || {}).value || null }));
    ok('(R10b: her pointer lands while she types)', !!landedB);
    ok('R10b what she is typing survives: no reopening under her open sheet', kept.same && kept.text === 'Slept on her side', kept);
    await B.page.evaluate(() => closeSheet());
    const liveB = await until(() => B.page.evaluate((hh) => !window.__r10b && !!(window.LL && LL.live) && LL.householdId === hh, B.made.hid), 20000);
    ok('R10b once she closes it, her family opens again, live', !!liveB, await B.page.evaluate(() => window.LL && { live: LL.live, same: !!window.__r10b }));
    ok('R10b never told she is no longer in it', !(await B.sawLost()));

    console.log('R11. She is removed and put back inside the 1.5 s re-check: her listeners come back');
    ok('(R11: Cara is put back into the family)', await addCaregiver(hid, caraUid));
    const G = await openPhone('cara-r11');
    await signIn(G.page, 'cara@accesslost.test');
    ok('R11: Cara boots into Olga\'s family, live', await booted(G.page, caraUid, hid) && !!(await until(() => G.page.evaluate(() => !!LL.live), 15000)));
    await G.page.evaluate(() => { window.__r11 = 1; });
    ok('(R11: removed)', (await adminRemove()) === 'removed');
    await sleep(150);
    ok('(R11: and put back at once)', await addCaregiver(hid, caraUid));
    const back = await until(() => G.page.evaluate(() => !window.__r11 && !!(window.LL && LL.live) && !document.getElementById('llAuthOv')), 20000);
    ok('R11 her family opens again, live (not left on a dead listener)', !!back, await G.page.evaluate(() => ({ live: window.LL && LL.live, sameDoc: !!window.__r11 })));
    ok('R11 never told she is no longer in it', !(await noteUp(G.page)));
    const t11 = Date.now();
    await G.page.evaluate(() => { window.__r11b = 1; });
    await sleep(3000);
    ok('(R11: a second blip inside the minute: removed)', (await adminRemove()) === 'removed');
    await sleep(150);
    ok('(R11: and put back)', await addCaregiver(hid, caraUid));
    await sleep(8000);
    ok('R11 inside the minute it does not open again (never a loop)', await G.page.evaluate(() => !!window.__r11b));
    const again = await until(() => G.page.evaluate(() => !window.__r11b && !!(window.LL && LL.live) && !document.getElementById('llAuthOv')), 75000);
    ok('R11 but once the minute is up it does, and her family is live (a second blip is not left dead)', !!again, { after: Date.now() - t11, live: await G.page.evaluate(() => window.LL && LL.live) });
    ok('R11 never told she is no longer in it, either time', !(await noteUp(G.page)));

    console.log('R12. The refusal comes with Family & sharing open, and she signs out from the wait');
    /* Her own users doc has a write on its way, a save is waiting to be flushed, and her writes are held: the premise
       wait covers the family (closing the modal), and its card offers Sign out. Tapped twice, it signs her out once,
       says so, and does not hang on the flush. */
    ok('(R12: Cara is put back into the family)', await addCaregiver(hid, caraUid));
    const K = await openPhone('cara-r12');
    const hk = { on: false, held: [] };
    await holdOn(hk)(K.page);
    await signIn(K.page, 'cara@accesslost.test');
    ok('R12: Cara boots into Olga\'s family', await booted(K.page, caraUid, hid));
    await sleep(1500);
    const fam = await K.page.evaluate(() => { window.openFamily(); return !!document.getElementById('llModalOv'); });
    hk.on = true;
    await K.page.evaluate((u) => { window.LL.db.collection('users').doc(u).set({ r12: Date.now() }, { merge: true }); }, caraUid);
    await sleep(800);
    ok('(R12: Family & sharing is open, her own users write is held)', fam && hk.held.length > 0, { fam, held: hk.held.length });
    ok('(R12: the removal is taken by the server)', (await adminRemove()) === 'removed');
    const cov = await until(() => coveredUp(K.page), 15000);
    ok('R12 the family is covered, Family & sharing closed', !!cov, await K.page.evaluate(() => ({ modal: !!document.getElementById('llModalOv'), ov: !!document.getElementById('llAuthOv') })));
    const outBtn = await until(() => K.page.evaluate(() => !!document.querySelector('#llAuthOv .ll-conn-signout')), 15000);
    ok('(R12: the wait card offers Sign out)', !!outBtn);
    await K.page.evaluate(() => {
      const so = window.LL.signOut; window.__so = 0;
      window.LL.signOut = function () { window.__so++; return so.apply(this, arguments); };
      // A save is always waiting to be flushed until she is signed out, however long the sign-out's first step takes.
      window.__r12tick = setInterval(() => { try { if (!window.LL.auth.currentUser) return clearInterval(window.__r12tick); state.events.push({ id: 'r12' + Date.now(), type: 'feed', time: Date.now() }); persist(); } catch (e) {} }, 100);
    });
    await sleep(300);
    const t12 = Date.now();
    const tapped = await K.page.evaluate(() => { const b = document.querySelector('#llAuthOv .ll-conn-signout'); b.click(); b.click(); return { disabled: b.disabled, text: b.textContent }; });
    ok('R12 Sign out says so and cannot be tapped again', tapped.disabled === true && tapped.text === 'Signing you out…', tapped);
    const gone = await until(() => K.page.evaluate(() => !(window.LL.auth && window.LL.auth.currentUser)), 16000);   // push release 3 s, then at most three bounded flushes
    ok('R12 she is signed out promptly, a held flush does not hold her', !!gone, { took: Date.now() - t12 });
    ok('R12 and signed out once, not twice', (await K.page.evaluate(() => window.__so)) === 1, await K.page.evaluate(() => window.__so));
    hk.on = false; hk.held.splice(0).forEach((r) => r.continue().catch(() => {}));
  }

  /* ================================================================================================ */
  /* T106 (15 Dec 2026): her second tab, when her first tab's own note has written her pointer and that write is still
     on its way. The tabs share one Firestore cache, so the second tab sees a pending write to her users doc, took it
     for one of its own, waited, found her pointer cleared, and reloaded: no note, ever, in that tab. R5 met it by
     chance on CI; R5b stages it (the second tab's read of her users doc held 600 ms, 3 s on every request), and R5c
     is the other way her pointer can go with a second tab open: she deletes her account in the first. */
  const secondTab = async (P, label) => {
    const T = { label, errs: [], asserts: [], warns: [], log: [], loads: 0 };
    T.page = await P.page.browserContext().newPage();
    T.page.on('pageerror', (e) => { T.errs.push(e.message); T.log.push('pageerror ' + e.message.slice(0, 200)); });
    T.page.on('console', (m) => T.log.push(m.type() + ' ' + m.text().slice(0, 200)));
    T.page.on('framenavigated', (f) => { if (f === T.page.mainFrame() && /^http/.test(f.url())) T.loads++; });
    if (SDK_DIR) {
      await T.page.setRequestInterception(true);
      T.page.on('request', (rq) => { const u = new URL(rq.url()), f = u.pathname.split('/').pop();
        if (/\/app\/vendor\/firebase\//.test(u.pathname) && SDK_FILES.includes(f)) return rq.respond({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join(SDK_DIR, f)) });
        rq.continue(); });
    }
    await T.page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await T.page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
    return T;
  };
  /* Holds, for `ms`, every request to the emulator that carries a write whose body `is` matches: whichever tab leads
     the shared cache sends it, so both are watched. Until it goes, that write is pending in the cache both tabs read.
     Default SDK only (SDK_DIR has its own request handler). */
  const holdWrites = async (pages, is, ms, held) => {
    for (const pg of pages) {
      await pg.setRequestInterception(true);
      pg.on('request', (rq) => {
        let body = ''; try { body = decodeURIComponent(rq.postData() || ''); } catch (e) { body = rq.postData() || ''; }
        if (rq.method() === 'POST' && /\/Write\//.test(rq.url()) && is(body)) {
          held.push(Date.now()); return void setTimeout(() => rq.continue().catch(() => {}), ms);
        }
        rq.continue().catch(() => {});
      });
    }
  };

  console.log('R5b. Her first tab\'s note has written her pointer, and that write is still on its way when her second tab asks');
  if (SDK_DIR) console.log('  (R5b holds requests itself, so it runs on the SDK the app ships only)');
  else {
    const B = await openPhone('bree');
    const breeUid = await makeAccount('bree@accesslost.test');
    ok('(R5b: Bree is put into Olga\'s family)', await addCaregiver(hid, breeUid));
    await signIn(B.page, 'bree@accesslost.test');
    ok('R5b: Bree boots into Olga\'s family in her first tab', await booted(B.page, breeUid, hid));
    const T = await secondTab(B, 'bree-tab2');
    ok('R5b: and in her second tab', await booted(T.page, breeUid, hid));
    await sleep(1500);
    /* The second tab reads her users doc from the cache 1.5 s late (after her first tab's note has queued its pointer
       write, which is held 6 s), and says what it found. */
    await T.page.evaluate(() => {
      const P = window.firebase.firestore.DocumentReference.prototype, get = P.get;
      P.get = function (o) { const r = this;
        if (!(o && o.source === 'cache' && /^users\//.test(r.path))) return get.apply(this, arguments);
        return new Promise((res) => setTimeout(res, 1500)).then(() => get.call(r, o)).then((snap) => {
          console.log('R5b probe: pending ' + snap.metadata.hasPendingWrites + ', pointer ' + (snap.exists ? snap.data().householdId : 'none')); return snap; }); };
    });
    const held = [];
    await holdWrites([B.page, T.page], (b) => b.includes('documents/users/' + breeUid) && b.includes('householdId'), 6000, held);   // her pointer
    // An admin write, as R3 and R11 do: Olga's page signed out at R7.
    const hh = (await adminGet('households/' + hid)) || {};
    const members = Object.assign({}, hh.members || {}), info = Object.assign({}, hh.memberInfo || {});
    delete members[breeUid]; delete info[breeUid];
    ok('(R5b: the removal is taken by the server)', !!(await adminPatch('households/' + hid, { members, memberInfo: info })));
    const n1 = await until(() => noteUp(B.page), 25000), n2 = await until(() => noteUp(T.page), 25000);
    const probes = T.log.filter((l) => /R5b probe/.test(l));
    ok('(R5b: her first tab\'s pointer write was held, and her second tab asked while it was: the race is staged)', held.length > 0 && probes.some((l) => /pending true/.test(l)), { held: held.length, probes });
    ok('R5b the note comes up in her second tab too', !!n1 && !!n2, { n1, n2, probes, tail: T.log.filter((l) => !/deprecated in the future/.test(l)).slice(-12) });
    ok('R5b and her second tab never loads again', T.loads === 1, T.loads);
    ok('R5b with nothing thrown in either', B.errs.concat(T.errs).length === 0, B.errs.concat(T.errs).slice(0, 4));
    try { await B.page.browserContext().close(); } catch (e) {}
  }

  console.log('R5c. She deletes her own account in her first tab, her second tab open');
  if (SDK_DIR) console.log('  (R5c holds requests itself, so it runs on the SDK the app ships only)');
  else {
    const Q = await openPhone('cass');
    const cassUid = await makeAccount('cass@accesslost.test');
    ok('(R5c: Cass is put into Olga\'s family)', await addCaregiver(hid, cassUid));
    await signIn(Q.page, 'cass@accesslost.test');
    ok('R5c: Cass boots into Olga\'s family in her first tab', await booted(Q.page, cassUid, hid));
    const T = await secondTab(Q, 'cass-tab2');
    ok('R5c: and in her second tab', await booted(T.page, cassUid, hid));
    await sleep(1500);
    /* Her deletion is held 8 s once she is out of the family (its waitlist delete, step 3, after step 2 left the
       household): long enough for her second tab, refused, to ask its question. A quick deletion signs that tab out
       inside its 1.5 s re-check, and the row would pass without asking anything. */
    const held = [];
    await holdWrites([Q.page, T.page], (b) => b.includes('documents/waitlist/' + cassUid), 8000, held);
    let seen = null, done = null;
    Q.page.evaluate(() => window.LL.deleteAccount().then(() => 'resolved', (e) => String((e && (e.code || e.message)) || e))).then((r) => { done = r; }, (e) => { done = 'threw ' + e.message; });
    const t0 = Date.now();
    while (Date.now() - t0 < 40000) {
      const n = await T.page.evaluate(() => { const e = document.getElementById('ll-access-lost'); return e ? (e.innerText || '').slice(0, 80) : null; }).catch(() => null);
      if (n && !seen) seen = n;
      if (done && await T.page.evaluate(() => !(window.LL && window.LL.auth && window.LL.auth.currentUser)).catch(() => false)) break;
      await sleep(150);
    }
    ok('(R5c: her deletion finished)', done === 'resolved', done);
    ok('(R5c: and was held once she was out of the family: her second tab had time to ask)', held.length > 0 && T.log.some((l) => /household listen/.test(l)), { held: held.length });
    ok('R5c her second tab never tells her she was taken out of the family', !seen, { seen, tail: T.log.filter((l) => !/deprecated in the future/.test(l)).slice(-12) });
    ok('R5c and her second tab ends signed out', !!(await until(() => T.page.evaluate(() => !(window.LL && window.LL.auth && window.LL.auth.currentUser)).catch(() => false), 15000)));
    /* Her deletion's heartbeat stops with it: the marker is not written again, and is past its 15 s within 16 s. */
    const mark = () => T.page.evaluate((k) => localStorage.getItem(k), 'cubby-deleting:' + cassUid).catch(() => null);
    const m0 = await mark(); await sleep(6000); const m1 = await mark();
    ok('R5c after it, her deletion\'s marker is no longer written', m1 === m0, { m0, m1 });
    await sleep(Math.max(0, (Number(m1) || 0) + 15500 - Date.now()));
    const m2 = await mark();
    ok('R5c and is gone or past its 15 s soon after', !m2 || Date.now() - Number(m2) >= 15000, { m2, age: m2 && Date.now() - Number(m2) });
    try { await Q.page.browserContext().close(); } catch (e) {}
  }


  /* T106, the marker is a heartbeat (CEO review, 15 Dec): believed only while 0 to 15 s old, cleared by a deletion
     that stops, and anything that stood down for it asks again once it stops beating. */
  const removeByAdmin = async (uid) => {
    const hh = (await adminGet('households/' + hid)) || {};
    const members = Object.assign({}, hh.members || {}), info = Object.assign({}, hh.memberInfo || {});
    delete members[uid]; delete info[uid];
    return !!(await adminPatch('households/' + hid, { members, memberInfo: info }));
  };
  const joined = async (label, email) => {
    const P = await openPhone(label);
    const uid = await makeAccount(email);
    const inIt = await addCaregiver(hid, uid);
    await signIn(P.page, email);
    return { P, uid, ok: inIt && (await booted(P.page, uid, hid)) };
  };

  console.log('R5d. Her deletion stops before she leaves the family: its marker goes');
  {
    const { P, uid, ok: in5d } = await joined('dot', 'dot@accesslost.test');
    ok('(R5d: Dot boots into Olga\'s family)', in5d);
    await P.page.evaluate((k) => {
      window.__marks = [];
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, v) { if (key === k) window.__marks.push(v); return set.apply(this, arguments); };
      // The leave is refused, as a rules refusal would be.
      window.firebase.firestore.Firestore.prototype.runTransaction = function () { return Promise.reject(Object.assign(new Error('refused'), { code: 'permission-denied' })); };
    }, 'cubby-deleting:' + uid);
    const res = await P.page.evaluate(() => window.LL.deleteAccount().then(() => 'resolved', (e) => 'stopped ' + ((e && (e.code || e.message)) || e)));
    const after = await P.page.evaluate((k) => ({ marks: window.__marks.length, now: localStorage.getItem(k), member: !!window.LL.auth.currentUser }), 'cubby-deleting:' + uid);
    ok('(R5d: her deletion stopped, she is still signed in, and it had marked itself)', /^stopped/.test(res) && after.member && after.marks > 0, { res, after });
    ok('R5d its marker is gone', after.now === null, after);
    try { await P.page.browserContext().close(); } catch (e) {}
  }

  for (const [tag, label, email, off, what] of [
    ['R5e', 'eve', 'eve@accesslost.test', -20000, 'a marker 20 s old (a deletion that stopped beating)'],
    ['R5f', 'flo', 'flo@accesslost.test', 60000, 'a marker a minute in the future (the clock set back)'],
  ]) {
    console.log(tag + '. ' + what + ' on her phone, and Olga removes her: she is told');
    const { P, uid, ok: inIt } = await joined(label, email);
    ok('(' + tag + ': she boots into Olga\'s family)', inIt);
    await P.page.evaluate((k, at) => localStorage.setItem(k, String(at)), 'cubby-deleting:' + uid, Date.now() + off);
    ok('(' + tag + ': removed)', await removeByAdmin(uid));
    const n = await until(() => noteUp(P.page), 20000);
    ok(tag + ' the note comes up: ' + what + ' holds nothing back', !!n, n);
    try { await P.page.browserContext().close(); } catch (e) {}
  }

  console.log('R5g. She reloads mid-deletion, once she is out of the family: the deletion stops beating, and she is told');
  if (SDK_DIR) console.log('  (R5g holds requests itself, so it runs on the SDK the app ships only)');
  else {
    const { P, uid, ok: in5g } = await joined('gil', 'gil@accesslost.test');
    ok('(R5g: Gil boots into Olga\'s family)', in5g);
    const held = [];
    await holdWrites([P.page], (b) => b.includes('documents/waitlist/' + uid), 120000, held);   // her deletion stalls after the leave
    P.page.evaluate(() => { window.LL.deleteAccount().catch(() => {}); }).catch(() => {});
    const out = await until(async () => { const hh = (await adminGet('households/' + hid)) || {}; return held.length > 0 && !(hh.members || {})[uid]; }, 30000);
    ok('(R5g: her deletion took her out of the family and is held there)', !!out, { held: held.length });
    await P.page.reload({ waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});   // not networkidle: the held request never lets the network go quiet
    const age = await P.page.evaluate((k) => Date.now() - Number(localStorage.getItem(k) || 0), 'cubby-deleting:' + uid);
    ok('(R5g: the page she reloaded into finds her marker still fresh: it must wait it out, not drop it)', age >= 0 && age < 15000, age);
    const n = await until(() => noteUp(P.page), 35000);
    ok('R5g once the marker stops beating, the note comes up', !!n, { n, age });
    try { await P.page.browserContext().close(); } catch (e) {}
  }

  /* ================================================================================================ */
  ok('Olga\'s page threw nothing', O.errs.length === 0, O.errs.slice(0, 4));
  for (const p of phones) { try { await p.page.browserContext().close(); } catch (e) {} }
  await browser.close();
  serveProc.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('ACCESS-LOST: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
