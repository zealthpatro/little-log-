/* A removed mother erases her own pregnancy records, from the note that tells her she was removed and
 * from account deletion. November 2026 review, D2. The rules half is test/removed-records.test.js;
 * this is the app half, with the REAL rules and the real Auth SDK (the circle-manage harness).
 *
 *   A. Mia has a journey, private health (mood included) and pregnancy photos in Olive's family.
 *      Olive removes her while her Cubby is open. On "You're no longer in this family" a quieter
 *      second button appears under "Back to sign in": "Delete my pregnancy records from that family".
 *      It is a full touch target, readable in Light and in Night, and fits 320px. One real tap opens
 *      the app's own confirm ON TOP of the note, with the agreed words; Keep keeps everything; Delete
 *      erases her journey, every health category and every photo, says so in a toast drawn above the
 *      note, and touches nobody else's records.
 *   B. Rae is removed with no records there: the button never appears. (A is the companion that
 *      stages records and makes the same matcher find it.) When her session ends some other way than
 *      the note's own button, the note still goes with it.
 *   C. Mona is removed while her Cubby is closed. She opens it, reads the note, taps "Back to sign
 *      in" and signs in again in the same page: the note goes, she lands in a new Cubby of her own, and
 *      when she later deletes her account her records in Olive's family go first, not only her own
 *      users document, and her new Cubby is closed behind her like anyone's last one out.
 *   D. Kim deletes her account straight from the note's session (the family this phone still has
 *      open is the one she lost): it finishes, and her records there go.
 *   E. Lia is removed, then let back in while the note is still up, and deletes her account from that
 *      session: the server, not the note, decides she is in the family, so she leaves it like anyone
 *      and is not left behind as a member with no account.
 *
 *   node test/removed-records-ui.test.js
 *   RULES_FILE=/abs/old.rules RULES_ARE_OLD=1 node test/removed-records-ui.test.js
 *       the deploy window: this client under rules that refuse an ex-member. The button must not
 *       appear (nothing is offered that cannot be done), account deletion must still finish, and her
 *       records simply stay where they were, as they always have.
 *   RULES_FILE=/abs/other.rules node test/removed-records-ui.test.js   grade other rules, new expectations
 *   SHOT_DIR=/abs/dir ...   also save screenshots
 *
 * Ports: FS_PORT, AUTH_PORT, WEB_PORT, HUB_PORT, LOG_PORT, WS_PORT.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { reportCrash } = require('./helpers/crash-report.js');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8747;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9747;
const WEB_PORT = Number(process.env.WEB_PORT) || 8748;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-removed';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const OLD = process.env.RULES_ARE_OLD === '1';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-removed';
const BTN = 'Delete my pregnancy records from that family';

let pass = 0, fail = 0;
/* Every check is awaited: a FAIL prints its diagnostics (diagnose, below) on the three lines right after it,
   before anything else runs. tools/gates.js prints a failed gate's head, tail and each FAIL with the 3 lines
   after it, so those three lines are what reaches CI's own log. */
let diagnose = async () => {};
const ok = async (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); return true; }
  fail++; console.log('  FAIL ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : ''));
  try { await diagnose(); } catch (e) { console.log('         (diagnostics failed: ' + (e && e.message) + ')'); }
  return false;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.REMOVED_RECORDS_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-removed-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  // The emulator writes firestore-debug.log into the CLI's working directory, this scratch dir; the inner run
  // prints its tail on a FAIL, since the dir is gone when the run ends.
  const env = Object.assign({}, process.env, { REMOVED_RECORDS_INNER: '1', REMOVED_RECORDS_SCRATCH: scratch, PATH: javaBin + ':' + process.env.PATH });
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

/* ---------- emulator admin access (bypasses the rules; seeds and reads back) ---------- */
const FS_DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  const fields = {}; Object.keys(v).forEach((k) => { fields[k] = toValue(v[k]); });
  return { mapValue: { fields } };
}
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
async function adminSet(p, data) {
  const r = await fetch(FS_DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: toValue(data).mapValue.fields }) });
  if (r.status !== 200) throw new Error('seed ' + p + ' ' + r.status + ' ' + (await r.text()).slice(0, 200));
}
async function adminGet(p) {
  const r = await fetch(FS_DOCS + p, { headers: ADMIN });
  if (r.status === 404) return null;
  const j = await r.json();
  return fromValue({ mapValue: { fields: j.fields || {} } });
}
async function adminList(p) {
  const r = await fetch(FS_DOCS + p + '?pageSize=300', { headers: ADMIN });
  if (r.status !== 200) return [];
  const j = await r.json();
  return (j.documents || []).map((d) => d.name.split('/').pop());
}
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  while (Date.now() < stop) { v = await fn(); if (v) return v; await sleep(250); }
  return v;
}

/* ---------- diagnostics: what a FAIL prints, so a red on CI can be read from CI's own log ----------
   Once in 300 CI runs Kim's page never showed the note and then LL.deleteAccount never settled, and all the
   log said was a 180 s protocol timeout. Now each person's console is kept, each awaited app call has a 30 s
   limit that names itself, any other call to a page gives up in 60 s and names whose page it was, and every
   FAIL prints, on its next three lines: that person's page state (read with a short-bounded evaluate), her
   console since the last diagnostics, and the emulator's own log. */
const T0 = Date.now();
const since = () => '+' + ((Date.now() - T0) / 1000).toFixed(1) + 's';
const EMU_LOG = path.join(process.env.REMOVED_RECORDS_SCRATCH || process.cwd(), 'firestore-debug.log');
const CALL_MS = 30000, PROTOCOL_MS = 60000, STATE_MS = 3000, TAIL = 25, CLIP = 300;
const errs = [];
const people = new Map();   // who -> { who, page, log: [], shown: 0, stalled: null }
const whoOf = new WeakMap();
let current = null;          // whose page the checks are about now: the page opened last, null once it is closed
const clip = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, CLIP);
// A promise's outcome, or { late: true } after ms. A late rejection is still handled, so it never crashes the run.
const bounded = (p, ms) => new Promise((res) => {
  const t = setTimeout(() => res({ late: true }), ms);
  Promise.resolve(p).then((value) => { clearTimeout(t); res({ value }); }, (error) => { clearTimeout(t); res({ error }); });
});
let logShown = 0;            // bytes of firestore-debug.log already printed
/* The emulator logs at FINE: about 30 lines a second of one connection notice, plus Java stack frames. Each
   timestamp line is joined to the message under it, and notices, frames and repeats are left out (and counted),
   so the tail is the requests that failed, the streams that closed and why. */
const EMU_NOISE = /Detected non-HTTP\/2 connection|Multiple projectIds are not recommended|^\s+at |^\s*\.\.\. \d+ more/;
const EMU_STAMP = /^[A-Z][a-z]{2} \d{1,2}, \d{4} (\d{1,2}:\d{2}:\d{2} [AP]M) (?:\S*\.)?(\S+ \S+)$/;
function emuRecords(lines) {
  const out = []; let dropped = 0;
  for (let i = 0; i < lines.length; i++) {
    let rec = lines[i];
    const st = EMU_STAMP.exec(rec);
    if (st && i + 1 < lines.length && !EMU_STAMP.test(lines[i + 1])) { rec = st[1] + ' ' + st[2] + ': ' + lines[i + 1]; i++; }
    if (EMU_NOISE.test(rec)) { dropped++; continue; }
    rec = clip(rec);
    /* A failed request is logged as a WARNING, then the same words again under the exception's class name:
       keep the first. A record already among the last three kept is a repeat. */
    const ex = /^(?:[a-z]\w*\.)+[A-Z]\w*(?:Exception|Error):(.*)$/.exec(rec);
    if ((ex && (!ex[1].trim() || (out.length && out[out.length - 1].includes(ex[1].trim().slice(0, 80))))) || out.slice(-3).includes(rec)) dropped++;
    else out.push(rec);
  }
  return { out, dropped };
}
function emuLogSinceLast() {
  let fd;
  try {
    fd = fs.openSync(EMU_LOG, 'r');
    const size = fs.fstatSync(fd).size, from = Math.max(logShown, size - 256 * 1024);
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    let lines = buf.toString('utf8').split('\n');
    if (from > logShown) lines = lines.slice(1);   // started mid-line
    logShown = size;
    return { lines: lines.filter((l) => l.trim()), size };
  } catch (e) { return { error: e.code || e.message }; }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch (e) {} }
}
async function pageState(P) {
  if (P.page.isClosed()) return { page: 'closed' };
  const r = await bounded(P.page.evaluate(async () => {
    const txt = (id) => { const el = document.getElementById(id); return el ? el.innerText.replace(/\s+/g, ' ').trim().slice(0, 200) : null; };
    const L = window.LL || {}, u = L.auth && L.auth.currentUser;
    /* Is her Firestore client still answering at all? A cache read never touches the network: it settles
       while the client's queue runs, throws if the queue has failed, and hangs if it is stuck. */
    let firestoreCacheRead = 'not asked (no LL.db or nobody signed in)';
    if (L.db && u) {
      try {
        firestoreCacheRead = await Promise.race([
          L.db.collection('users').doc(u.uid).get({ source: 'cache' }).then(() => 'answered', (e) => 'answered with ' + ((e && (e.code || e.message)) || e)),
          new Promise((res) => setTimeout(() => res('no answer in 2 s'), 2000))]);
      } catch (e) { firestoreCacheRead = 'threw: ' + (e && e.message); }
    }
    // The page's own clock and zone: CI's emulator legs run in UTC, not the tree job's Asia/Dubai.
    return { clock: new Date().toString(), url: location.pathname + location.search, visibility: document.visibilityState, onLine: navigator.onLine,
      uid: u ? u.uid : null, householdId: L.householdId || null, accessLost: txt('ll-access-lost'), authOverlay: txt('llAuthOv'),
      toasts: (window.__toasts || []).slice(-3), firestoreCacheRead };
  }), STATE_MS);
  return r.late ? { page: 'did not answer in ' + STATE_MS / 1000 + ' s (main thread blocked, or the page is gone)' }
    : r.error ? { page: 'evaluate failed: ' + clip(r.error.message) } : r.value;
}
diagnose = async () => {
  const P = current && people.get(current), pad = '         ';
  if (!P) console.log(pad + 'state: no one\'s page is under test here; page errors: ' + JSON.stringify(errs.slice(-6).map(clip)));
  else {
    const st = Object.assign({ at: since() }, await pageState(P), { stalled: P.stalled, pageErrors: errs.filter((e) => e.startsWith(P.who + ':')).slice(-5).map(clip) });
    console.log(pad + P.who + ' state: ' + JSON.stringify(st));
    const fresh = P.log.slice(P.shown), first = P.shown === 0;
    P.shown = P.log.length;
    const keyWarn = P.log.filter((l) => /household listen|access check/.test(l)).slice(-8);
    console.log(pad + P.who + ' console, ' + (fresh.length ? 'last ' + Math.min(TAIL, fresh.length) + ' of ' + fresh.length + ' since ' + (first ? 'the page opened' : 'the diagnostics above') : 'nothing new since the diagnostics above') +
      ': ' + JSON.stringify(fresh.slice(-TAIL)) + (keyWarn.length ? ' ; household listen / access check: ' + JSON.stringify(keyWarn) : ' ; no household listen or access check warning on her page'));
  }
  const L = emuLogSinceLast(), R = L.error ? null : emuRecords(L.lines);
  console.log(pad + 'firestore-debug.log (' + EMU_LOG + '): ' + (L.error ? 'not readable (' + L.error + ')'
    : (R.out.length ? 'last ' + Math.min(TAIL, R.out.length) + ' of ' + R.out.length + ' new entries' : 'nothing new') + ' (' + R.dropped + ' connection notices, stack frames and repeats left out)' +
      (R.out.length ? ': ' + JSON.stringify(R.out.slice(-TAIL)) : '')));
};
/* Every awaited app call (sign-in, Firestore writes, sign-out, account deletion) settles inside CALL_MS or fails
   by name: which call, whose page, how long. A call that never settles used to wait out puppeteer's 180 s
   protocol timeout, which threw and skipped every later section; now the run carries on. */
async function llCall(page, call, fn, ...args) {
  const who = whoOf.get(page) || '?', t0 = Date.now();
  const r = await bounded(page.evaluate(fn, ...args), CALL_MS);
  if (!r.late) { if (r.error) throw r.error; return r.value; }
  const msg = call + ' on ' + who + '\'s page did not settle in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s';
  const P = people.get(who); if (P) P.stalled = msg;
  await ok(call + ' settles for ' + who + ' within ' + CALL_MS / 1000 + ' s', false, msg);
  return 'stalled: ' + msg;
}

/* ---------- inner phase ---------- */
(async () => {
  console.log('\na removed mother\'s own records (' + (process.env.RULES_FILE ? 'rules: ' + RULES_FILE : 'firestore.rules') + (OLD ? ', graded as the OLD rules' : '') + ')\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')],
    { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  // Never leave it behind: an orphan keeps the port and serves its tree to the next run.
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  const servedStore = await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`).then((r) => r.text()).catch(() => '');
  await ok('the static server serves THIS checkout\'s store-firebase.js, byte for byte', servedStore === fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'));

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  /* Every other call to a page (reads, taps, waits) gives up after PROTOCOL_MS, not puppeteer's 180 s default:
     a page that stops answering ends the run 60 s into the next such call, naming whose page it was, with her
     diagnostics. It sits above the longest wait this test sets itself (45 s), so it never cuts one short. */
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: PROTOCOL_MS,
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const offHostAnswered = [];
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const makeAccount = async (email, uid) => {
    const r = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
      { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true, localId: uid }) });
    const j = await r.json().catch(() => ({}));
    if (!j.localId) throw new Error('could not make the emulator account for ' + email + ': ' + JSON.stringify(j).slice(0, 200));
    return j.localId;
  };
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  const TOASTS = () => {
    window.__toasts = [];
    document.addEventListener('DOMContentLoaded', () => {
      try { const t = window.toast; if (typeof t === 'function' && !t.__w) { const w = function (m) { window.__toasts.push(String(m)); return t.apply(this, arguments); }; w.__w = 1; window.toast = w; } } catch (e) {}
    });
  };
  /* A console argument as text: an Error (the 'household listen' warning passes one) by its description, which
     puppeteer's msg.text() would print as JSHandle@error. */
  const argText = (a) => { const ro = a.remoteObject(); return ro.objectId ? (ro.description || ro.className || ro.type) : String(ro.value !== undefined ? ro.value : (ro.unserializableValue || ro.type)); };
  const wire = (page, who) => {
    const P = { who, page, log: [], shown: 0, stalled: null };
    people.set(who, P); whoOf.set(page, who); current = who;
    page.on('console', (m) => { let t; try { t = m.args().length ? m.args().map(argText).join(' ') : m.text(); } catch (e) { t = m.text(); } P.log.push(since() + ' ' + m.type() + ': ' + clip(t)); });
    page.on('pageerror', (e) => { errs.push(who + ': ' + e.message); P.log.push(since() + ' pageerror: ' + clip(e.message)); });
    page.on('response', (rs) => { try { const h = new URL(rs.url()).hostname; if (h && h !== 'localhost' && h !== '127.0.0.1') offHostAnswered.push(h); } catch (e) {} });
  };
  const open = async (ctx, who) => {
    const page = await ctx.newPage();
    wire(page, who);
    await reportCrash(page, who);
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    // Light unless a check says otherwise: the Mac running this may be in dark mode, and "system" follows it.
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.evaluateOnNewDocument(TOASTS);
    await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
    return page;
  };
  const signIn = (page, email) => llCall(page, 'LL.auth.signInWithEmailAndPassword', (e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
  const deleteAccount = (page) => llCall(page, 'LL.deleteAccount()', () => window.LL.deleteAccount().then(() => 'ok', (e) => (e && (e.code || e.message)) || String(e)));
  const person = async (email, uid) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await open(ctx, email);
    await makeAccount(email, uid);
    await signIn(page, email);
    return page;
  };
  /* A context that will not close (a page stuck in a call) must not hold up the sections after it. Once it is
     closed no one's page is under test, so a hang before the next page is wired never blames this one. */
  const shut = async (ctx) => { const r = await bounded(ctx.close(), 10000); current = null; return r; };
  const booted = async (page, ms) => {
    try {
      await page.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: ms || 40000 });
      return true;
    } catch (e) { return false; }
  };
  const hid = (page) => page.evaluate(() => (window.LL && window.LL.householdId) || null);
  const noteUp = (page, ms) => until(() => page.evaluate(() => { const o = document.getElementById('ll-access-lost'); return !!(o && /no longer in this family/.test(o.innerText)); }), ms || 15000);
  /* The matcher, one for both answers: is the second button DRAWN? Read from the layout, never from
     the hidden attribute: an inline display beats [hidden], and a matcher that trusted the attribute
     once passed "never shown" over a button sitting on screen. */
  const recBtn = (page) => page.evaluate(() => {
    const b = document.getElementById('ll-al-rec');
    if (!b) return { present: false, shown: false };
    const r = b.getBoundingClientRect(), cs = getComputedStyle(b);
    const hit = r.height > 0 ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
    return { present: true, shown: r.height > 0 && r.width > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' && !!hit && (hit === b || b.contains(hit)),
      text: b.textContent.trim(), h: r.height, w: r.width, left: r.left, right: r.right, top: r.top };
  });
  const centre = (page, sel, text) => page.evaluate((sel, text) => {
    const el = [...document.querySelectorAll(sel)].find((x) => text === undefined || x.textContent.trim() === text);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, onTop: !!hit && (hit === el || el.contains(hit)), hit: hit ? (hit.tagName + '#' + hit.id) : null };
  }, sel, text);
  const realTap = async (page, sel, text) => {
    const c = await centre(page, sel, text);
    if (!c) return { found: false };
    await sleep(150);
    const c2 = await centre(page, sel, text);
    await page.mouse.click(c2.x, c2.y);
    return Object.assign({ found: true }, c2);
  };
  const sheetText = (page) => page.evaluate(() => { const s = document.getElementById('sheet'); return s && s.classList.contains('show') ? s.innerText : ''; });
  const waitSheet = async (page, re, ms) => {
    try { await page.waitForFunction((src) => { const s = document.getElementById('sheet'); return !!(s && s.classList.contains('show') && new RegExp(src).test(s.innerText)); }, { timeout: ms || 8000 }, re); return true; }
    catch (e) { return false; }
  };
  // The second button's text against the note's own background, as drawn.
  const recContrast = (page) => page.evaluate(() => {
    const b = document.getElementById('ll-al-rec'), ov = document.getElementById('ll-access-lost');
    if (!b || !ov) return null;
    const rgb = (s) => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    const lum = (c) => { const v = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const fg = getComputedStyle(b).color, bg = getComputedStyle(ov).backgroundColor;
    const a = lum(rgb(fg)), c = lum(rgb(bg));
    return { ratio: Math.round(((Math.max(a, c) + 0.05) / (Math.min(a, c) + 0.05)) * 100) / 100, fg, bg, theme: document.documentElement.getAttribute('data-theme') };
  });
  const shot = async (page, name) => { if (process.env.SHOT_DIR) { await sleep(450); await page.screenshot({ path: path.join(process.env.SHOT_DIR, name + '.png') }); } };

  /* ---- Olive's family. Everyone is seeded in directly: how they joined is not what is under test. ---- */
  const H = 'HREMOVED';
  const crew = { olive: 'u-olive', mia: 'u-mia', rae: 'u-rae', mona: 'u-mona', kim: 'u-kim', lia: 'u-lia', pat: 'u-pat' };
  const members = {}, memberInfo = {};
  Object.keys(crew).forEach((k) => { members[crew[k]] = k === 'olive' ? 'owner' : 'caregiver'; memberInfo[crew[k]] = { name: k[0].toUpperCase() + k.slice(1), role: members[crew[k]], relationship: k === 'pat' ? 'Papa Bear' : 'Mama Bear', setupDone: true }; });
  const hhDoc = () => ({ ownerId: crew.olive, members: Object.assign({}, members), memberInfo: Object.assign({}, memberInfo),
    app: { babies: [{ id: 'b1', name: 'Pip', birth: Date.now() - 40 * 86400000, sex: 'M', routines: [], doctors: [], allergies: [] }] } });
  await adminSet('households/' + H, hhDoc());
  for (const k of Object.keys(crew)) await adminSet('users/' + crew[k], { householdId: H });
  // Pat's own records, which nobody's deletion may touch.
  await adminSet('households/' + H + '/mhealth/' + crew.pat + '/cat/health', { ownerUid: crew.pat, category: 'health', data: {}, sharedWith: [] });
  await adminSet('households/' + H + '/pregnancy/' + crew.pat, { ownerUid: crew.pat, data: { stage: 'expecting' }, sharedWith: [] });
  await adminSet('households/' + H + '/pregnancy/' + crew.pat + '/photos/pp1', { data: 'PAT-BYTES', authorId: crew.pat });

  const remove = async (uid) => {
    const d = hhDoc();
    Object.keys(crew).forEach((k) => { if (removed.has(crew[k]) || crew[k] === uid) { delete d.members[crew[k]]; delete d.memberInfo[crew[k]]; } });
    removed.add(uid);
    await adminSet('households/' + H, d);
  };
  const removed = new Set();
  // Olive lets someone back in: everyone else removed so far stays out.
  const readd = async (uid) => {
    removed.delete(uid);
    const d = hhDoc();
    Object.keys(crew).forEach((k) => { if (removed.has(crew[k])) { delete d.members[crew[k]]; delete d.memberInfo[crew[k]]; } });
    await adminSet('households/' + H, d);
  };
  // Her records, written by her own app while she is a member, in the shapes it sends them.
  const PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';
  const writeRecords = (page) => llCall(page, 'her Firestore writes (journey, health, photos)', (H, PX) => {
    const uid = window.LL.auth.currentUser.uid, db = window.LL.db, ts = firebase.firestore.FieldValue.serverTimestamp();
    const hh = db.collection('households').doc(H);
    return Promise.all([
      hh.collection('mhealth').doc(uid).collection('cat').doc('health').set({ ownerUid: uid, category: 'health', data: { weights: [{ at: 1, kg: 70 }] }, sharedWith: ['u-pat'], updatedAt: ts }),
      hh.collection('mhealth').doc(uid).collection('cat').doc('mood').set({ ownerUid: uid, category: 'mood', data: { moodLog: [{ at: 1, note: 'low' }] }, sharedWith: [], updatedAt: ts }),
      hh.collection('mhealth').doc(uid).collection('cat').doc('careteam').set({ ownerUid: uid, category: 'careteam', data: { careTeam: [] }, sharedWith: [], updatedAt: ts }),
      hh.collection('pregnancy').doc(uid).set({ ownerUid: uid, data: { stage: 'expecting', precon: [] }, sharedWith: ['u-pat'], updatedAt: ts }),
      hh.collection('pregnancy').doc(uid).collection('photos').doc('bump1').set({ data: PX, authorId: uid }),
      hh.collection('pregnancy').doc(uid).collection('photos').doc('scan2').set({ data: PX, authorId: uid }),
    ]).then(() => 'ok', (e) => e && e.code);
  }, H, PX);
  const recordsLeft = async (uid) => {
    const cats = await adminList('households/' + H + '/mhealth/' + uid + '/cat');
    const photos = await adminList('households/' + H + '/pregnancy/' + uid + '/photos');
    const journey = !!(await adminGet('households/' + H + '/pregnancy/' + uid));
    return { cats: cats.length, photos: photos.length, journey };
  };
  const none = (r) => r.cats === 0 && r.photos === 0 && !r.journey;
  /* Everything she wrote is still there. At least three categories: her own app may add the fourth
     (conditions) by itself while she is still a member, when its listener folds hers back in. */
  const all = (r) => r.cats >= 3 && r.photos === 2 && r.journey;
  const patIntact = async () => {
    const r = await recordsLeft(crew.pat);
    return r.cats === 1 && r.photos === 1 && r.journey;
  };

  /* ================================================================================================ */
  console.log('A. Mia is removed with her Cubby open, and erases her own records from the note');
  const M = await person('mia@removed.test', crew.mia);
  await ok('Mia boots into Olive\'s family', (await booted(M)) && (await hid(M)) === H);
  await ok('her app saves her journey, health and photos there, as a member', (await writeRecords(M)) === 'ok');
  await ok('(they are on the server)', all(await recordsLeft(crew.mia)), await recordsLeft(crew.mia));
  await remove(crew.mia);
  await ok('Olive removes her, and she is told she is no longer in this family', !!(await noteUp(M)));
  const ptrA = await until(async () => { const u = await adminGet('users/' + crew.mia); return u && u.householdId === null ? u : null; }, 8000);
  await ok('her pointer is cleared, and the family she lost is remembered on her own users doc', !!ptrA && (ptrA.formerHouseholdIds || []).includes(H), ptrA);
  if (OLD) {
    await sleep(5000);
    const b = await recBtn(M);
    await ok('OLD RULES: the second button never appears, so nothing is offered that cannot be done', !b.shown, b);
    await ok('OLD RULES: and her records are where they were', all(await recordsLeft(crew.mia)), await recordsLeft(crew.mia));
  } else {
    const b = await until(async () => { const r = await recBtn(M); return r.shown ? r : null; }, 10000);
    await ok('a second button appears: "' + BTN + '"', !!b && b.text === BTN, b || (await recBtn(M)));
  }
  if (!OLD && !(await recBtn(M)).shown) await ok('(the rest of A taps that button, so it cannot run without it)', false);
  else if (!OLD) {
    const geo = await M.evaluate(() => {
      const a = document.getElementById('ll-al-btn').getBoundingClientRect(), b = document.getElementById('ll-al-rec').getBoundingClientRect();
      const ca = getComputedStyle(document.getElementById('ll-al-btn')), cb = getComputedStyle(document.getElementById('ll-al-rec'));
      return { below: b.top >= a.bottom, aBg: ca.backgroundColor, bBg: cb.backgroundColor, aW: ca.fontWeight, bW: cb.fontWeight, h: b.height };
    });
    await ok('under "Back to sign in"', geo.below, geo);
    await ok('and quieter than it: no fill of its own, lighter weight', /rgba\(0, 0, 0, 0\)|transparent/.test(geo.bBg) && Number(geo.bW) < Number(geo.aW), geo);
    await ok('a full 44px touch target', geo.h >= 44, geo);
    const cl = await recContrast(M);
    await ok('its words read at 4.5:1 or better in Light', !!cl && cl.theme === 'light' && cl.ratio >= 4.5, cl);
    await shot(M, 'removed-note-light-390');
    await M.evaluate(() => document.documentElement.setAttribute('data-theme', 'night'));
    await sleep(200);
    const cn = await recContrast(M);
    await ok('and in Night', !!cn && cn.theme === 'night' && cn.ratio >= 4.5, cn);
    await shot(M, 'removed-note-night-390');
    for (const w of [320, 390]) {
      await M.setViewport({ width: w, height: w === 320 ? 568 : 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await sleep(250);
      const f = await M.evaluate(() => ({ side: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        r: document.getElementById('ll-al-rec').getBoundingClientRect().right, vw: innerWidth, onTop: (() => { const b = document.getElementById('ll-al-rec'), r = b.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!h && (h === b || b.contains(h)); })() }));
      await ok('at ' + w + 'px in Night it fits, nothing scrolls sideways, and it is tappable', f.side <= 0 && f.r <= f.vw && f.onTop, f);
      await shot(M, 'removed-note-night-' + w);
    }
    await M.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    await M.setViewport({ width: 320, height: 568, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const cl320 = await recContrast(M);
    await ok('back in Light at 320px it still reads at 4.5:1', !!cl320 && cl320.theme === 'light' && cl320.ratio >= 4.5, cl320);
    await shot(M, 'removed-note-light-320');
    await M.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });

    const t1 = await realTap(M, '#ll-al-rec');
    await ok('she taps it (a real tap, on top)', t1.found && t1.onTop, t1);
    await ok('the confirm opens', await waitSheet(M, 'Delete your pregnancy records\\?'));
    await sleep(500);
    const st = await sheetText(M);
    await ok('titled "Delete your pregnancy records?"', /^Delete your pregnancy records\?/m.test(st), st);
    await ok('saying what goes, and that it cannot be undone', st.includes('This removes your journey, health notes and pregnancy photos from that family’s Cubby. It can’t be undone.'), st);
    const del = await centre(M, '#sheet button', 'Delete'), keep = await centre(M, '#sheet button', 'Keep');
    await ok('"Delete" and "Keep" are drawn ON TOP of the note, where her finger is', !!del && del.onTop && !!keep && keep.onTop, { del, keep });
    await ok('"Delete" is the danger colour', await M.evaluate(() => { const b = [...document.querySelectorAll('#sheet button')].find((x) => x.textContent.trim() === 'Delete'); return !!b && /var\(--danger-ink\)/.test(b.getAttribute('style') || ''); }));
    await shot(M, 'removed-confirm-390');
    await realTap(M, '#sheet button', 'Keep');
    await sleep(700);
    await ok('Keep closes it and keeps everything', !(await sheetText(M)) && all(await recordsLeft(crew.mia)), await recordsLeft(crew.mia));
    await ok('and the button is still there for later', (await recBtn(M)).shown);
    await ok('and the sheet goes back to its own stacking', await M.evaluate(() => document.getElementById('sheet').style.zIndex === '' && document.getElementById('scrim').style.zIndex === ''));

    await realTap(M, '#ll-al-rec');
    await ok('she taps it again', await waitSheet(M, 'Delete your pregnancy records\\?'));
    await sleep(500);
    if (process.env.SHOT_DIR) {   // the confirm over the note, in Night at 320px, for a person to look at
      await M.evaluate(() => document.documentElement.setAttribute('data-theme', 'night'));
      await M.setViewport({ width: 320, height: 568, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await shot(M, 'removed-confirm-night-320');
      await M.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
      await M.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await sleep(300);
    }
    await realTap(M, '#sheet button', 'Delete');
    const tt = await until(async () => (await M.evaluate(() => window.__toasts || [])).find((x) => x === 'Your pregnancy records are deleted.'), 10000);
    await ok('a toast says "Your pregnancy records are deleted."', !!tt, await M.evaluate(() => window.__toasts));
    const tz = await M.evaluate(() => { const t = document.getElementById('toast'); return { show: t.classList.contains('show'), z: Number(getComputedStyle(t).zIndex), text: t.textContent }; });
    await ok('drawn above the note, not behind it', tz.show && tz.z > 3000, tz);
    await shot(M, 'removed-deleted-toast-390');
    if (process.env.SHOT_DIR) {
      await M.evaluate(() => document.documentElement.setAttribute('data-theme', 'night'));
      await M.setViewport({ width: 320, height: 568, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await shot(M, 'removed-deleted-toast-night-320');
      await M.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
      await M.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    }
    const left = await until(async () => { const r = await recordsLeft(crew.mia); return none(r) ? r : null; }, 8000);
    await ok('her journey, every health category (mood too) and every photo are gone', !!left, await recordsLeft(crew.mia));
    await ok('Pat\'s records are untouched', await patIntact());
    await ok('the button goes, since there is nothing left to delete', !(await recBtn(M)).shown);
    const ptrA2 = await until(async () => { const u = await adminGet('users/' + crew.mia); return u && !(u.formerHouseholdIds || []).includes(H) ? u : null; }, 8000);
    await ok('and her users doc no longer points account deletion at that family', !!ptrA2, await adminGet('users/' + crew.mia));
  }
  await shut(M.browserContext());

  /* ================================================================================================ */
  console.log('\nB. Rae is removed with no records there');
  const Rp = await person('rae@removed.test', crew.rae);
  await ok('Rae boots into Olive\'s family', (await booted(Rp)) && (await hid(Rp)) === H);
  await remove(crew.rae);
  await ok('she is told she is no longer in this family', !!(await noteUp(Rp)));
  await sleep(5000);
  const rb = await recBtn(Rp);
  await ok('the second button is on the page but never shown: she has nothing there', rb.present && !rb.shown, rb);
  // Her session ends without the note's button (it expired, or was signed out elsewhere): the note goes too.
  await llCall(Rp, 'LL.auth.signOut()', () => window.LL.auth.signOut());
  await ok('signed out any other way, the note goes with the session', (await until(() => Rp.evaluate(() => !document.getElementById('ll-access-lost')), 8000)) === true,
    await Rp.evaluate(() => ({ note: !!document.getElementById('ll-access-lost'), user: !!window.LL.auth.currentUser })));
  await shut(Rp.browserContext());

  /* ================================================================================================ */
  console.log('\nC. Mona is removed while her Cubby is closed, starts again, and deletes her account');
  const ctxC = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
  let C = await open(ctxC, 'mona@removed.test');
  await makeAccount('mona@removed.test', crew.mona);
  await signIn(C, 'mona@removed.test');
  await ok('Mona boots into Olive\'s family', (await booted(C)) && (await hid(C)) === H);
  await ok('her app saves her records there', (await writeRecords(C)) === 'ok');
  await C.close();
  current = null;
  await remove(crew.mona);
  C = await open(ctxC, 'mona@removed.test (next launch)');
  await ok('next launch, she is told she is no longer in this family', !!(await noteUp(C, 25000)));
  const ptrC = await until(async () => { const u = await adminGet('users/' + crew.mona); return u && u.householdId === null && (u.formerHouseholdIds || []).includes(H) ? u : null; }, 8000);
  await ok('and the family she lost is remembered', !!ptrC, await adminGet('users/' + crew.mona));
  await C.evaluate(() => { window.__samePage = 'yes'; document.getElementById('ll-al-btn').click(); });
  await ok('"Back to sign in" signs her out', !!(await until(() => C.evaluate(() => !(window.LL.auth.currentUser)), 8000)));
  await sleep(800);
  // In the same page, as she would: "Back to sign in" does not reload.
  await signIn(C, 'mona@removed.test').catch(() => {});
  const reBooted = await booted(C, 45000);
  /* Polled, not read once. The session she just left started its boot failsafe (startSync's 3.5s
     timer) a moment before the note, and when it fires during this sign-in it marks the app booted
     about 40ms before her new Cubby's first snapshot names it: in that gap window.LL.householdId still
     says H. Measured: 4 runs in 33 read H there and then the new id 40ms later, with her pointer
     already on the new one. Landing in H for real would leave it on H, and fail here. */
  const newHid = await until(async () => { const h = await hid(C); return h && h !== H ? h : null; }, 10000);
  const ptrNew = await until(async () => { const u = await adminGet('users/' + crew.mona); return u && u.householdId && u.householdId !== H ? u.householdId : null; }, 8000);
  await ok('she signs in again and lands in a new Cubby of her own', reBooted && !!newHid && newHid === ptrNew,
    await C.evaluate(() => ({ hid: window.LL.householdId, uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid,
      overlay: ((document.getElementById('llAuthOv') || {}).innerText || '').slice(0, 160), note: !!document.getElementById('ll-access-lost') })));
  const monaHid = newHid;
  const cover = await C.evaluate(() => {
    const o = document.getElementById('ll-access-lost');
    const hit = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return { samePage: window.__samePage === 'yes', note: !!o, covering: !!o && !!hit && o.contains(hit) };
  });
  await ok('in the same page, and the note is gone: her new Cubby is not hidden under it', cover.samePage && !cover.note, cover);
  await ok('(her records are still in Olive\'s family at this point)', all(await recordsLeft(crew.mona)), await recordsLeft(crew.mona));
  const cd = await deleteAccount(C);
  await ok('she deletes her account, and it finishes', cd === 'ok', cd);
  const monaHh = await adminGet('households/' + monaHid);
  await ok('her new Cubby, where she was the only one, is closed behind her (not mistaken for the family she lost)',
    !!monaHh && Object.keys(monaHh.members || {}).length === 0 && monaHh.deletionRequestedBy === crew.mona, monaHh && { members: monaHh.members, by: monaHh.deletionRequestedBy });
  if (OLD) await ok('OLD RULES: her records in Olive\'s family stay where they were, as they always have', all(await recordsLeft(crew.mona)), await recordsLeft(crew.mona));
  else await ok('her journey, health and photos in Olive\'s family went with it', none(await recordsLeft(crew.mona)), await recordsLeft(crew.mona));
  await ok('her users doc is gone', (await adminGet('users/' + crew.mona)) === null);
  await ok('Pat\'s records are untouched', await patIntact());
  await shut(ctxC);

  /* ================================================================================================ */
  console.log('\nD. Kim deletes her account from the session that shows the note');
  const K = await person('kim@removed.test', crew.kim);
  await ok('Kim boots into Olive\'s family', (await booted(K)) && (await hid(K)) === H);
  await ok('her app saves her records there', (await writeRecords(K)) === 'ok');
  await remove(crew.kim);
  await ok('she is told she is no longer in this family', !!(await noteUp(K)));
  const kd = await deleteAccount(K);
  await ok('her account deletion finishes (there is no family to leave)', kd === 'ok', kd);
  if (OLD) await ok('OLD RULES: her records stay where they were', all(await recordsLeft(crew.kim)), await recordsLeft(crew.kim));
  else await ok('and her records in that family went first', none(await recordsLeft(crew.kim)), await recordsLeft(crew.kim));
  await ok('Olive\'s family is not flagged or changed by it', await (async () => { const h = await adminGet('households/' + H); return !!h && !h.deleteAfter && h.ownerId === crew.olive && !!(h.members || {})[crew.olive]; })());
  await shut(K.browserContext());

  /* ================================================================================================ */
  console.log('\nE. Lia is removed, let back in while the note is up, and deletes her account from that session');
  const L = await person('lia@removed.test', crew.lia);
  await ok('Lia boots into Olive\'s family', (await booted(L)) && (await hid(L)) === H);
  await ok('her app saves her records there', (await writeRecords(L)) === 'ok');
  await remove(crew.lia);
  await ok('she is told she is no longer in this family', !!(await noteUp(L)));
  await readd(crew.lia);
  await ok('(Olive lets her back in; the note is still up on her phone)', !!(((await adminGet('households/' + H)) || {}).members || {})[crew.lia] && !!(await L.evaluate(() => !!document.getElementById('ll-access-lost'))));
  const ld = await deleteAccount(L);
  await ok('her account deletion finishes', ld === 'ok', ld);
  const hl = await adminGet('households/' + H);
  await ok('she really was in the family, so she left it like anyone: no member left behind with no account',
    !!hl && !(hl.members || {})[crew.lia] && !(hl.memberInfo || {})[crew.lia] && !!(hl.formerMemberInfo || {})[crew.lia],
    hl && { members: Object.keys(hl.members || {}), former: Object.keys(hl.formerMemberInfo || {}) });
  await ok('and her records there went first', none(await recordsLeft(crew.lia)), await recordsLeft(crew.lia));
  await ok('Pat\'s records are untouched', await patIntact());
  await shut(L.browserContext());

  // shut() left current null: the checks below are about the whole run, not one person's page.
  await ok('no page errors', errs.length === 0, errs.slice(0, 4));
  await ok('nothing off localhost was ever answered', offHostAnswered.length === 0, [...new Set(offHostAnswered)]);
  await bounded(browser.close(), 10000);
  serveProc.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('REMOVED-RECORDS-UI: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})().catch(async (e) => {
  /* Whatever threw, say when, whose page was under test and what it was doing, and which page errors the run had
     collected. When no FAIL came before it, the first line is the one tools/gates.js puts on the gate's summary row. */
  console.error('threw at ' + since() + (current ? ', ' + current + '\'s page under test' : ', no page open') + ':', e);
  console.log('  page errors so far: ' + JSON.stringify(errs.slice(-8).map(clip)));
  await bounded(diagnose(), 10000);
  process.exit(1);
});
