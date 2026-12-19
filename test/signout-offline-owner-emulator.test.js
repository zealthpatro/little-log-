/* An offline Log out keeps what she logged just before it: a pregnancy journey tick and a blood pressure reading.
 *
 * The REAL app (app/index.html + app/store-firebase.js) against the Firestore + Auth emulators and the real rules.
 * Her journey (households/{hid}/pregnancy/{uid}) and her health (households/{hid}/mhealth/{uid}/cat/health) are
 * her own documents, written by pushNow's syncPregJourney and syncMaternal. Those used to run only AFTER pushNow
 * had waited for the family's writes; offline that wait never ends, Log out's flush stops waiting after 3 s, and
 * teardown forgets the family, so neither write was ever queued (T95). Each section: she boots online, goes
 * offline, logs, logs out (still offline), comes back online, signs in, and both are on the server and her phone.
 *
 *   A  A tick and a reading, Log out inside the save's debounce.
 *   B  The same, with a family write in the same save (a nappy logged for her older child, the app's own addEvent),
 *      so pushNow is waiting on the network when her own syncs are due. The case T95 was found on.
 *   C  The same as B, Log out a few seconds after the save, once that push has gone out and is waiting.
 *
 *   node test/signout-offline-owner-emulator.test.js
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
const EXEC_PROJECT = 'demo-cubby-signoutowner';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-signoutowner';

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
if (!process.env.SIGNOUT_OWNER_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-signoutowner-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { SIGNOUT_OWNER_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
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
async function adminGet(p) {
  const r = await fetch(FS_DOCS + p, { headers: ADMIN });
  if (r.status === 404) return null;
  const j = await r.json();
  return fromValue({ mapValue: { fields: j.fields || {} } });
}
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  while (Date.now() < stop) { try { v = await fn(); } catch (e) { v = null; } if (v) return v; await sleep(150); }
  return v;
}
/* THE matchers, read off the server: is this appointment ticked in her journey doc, is this reading in her health doc. */
async function ticked(hid, uid, apptId) {
  const d = await adminGet('households/' + hid + '/pregnancy/' + uid);
  const a = ((d && d.data && d.data.appts) || []).find((x) => x && x.id === apptId);
  return !!(a && a.done && a.at);
}
async function hasReading(hid, uid, recId) {
  const d = await adminGet('households/' + hid + '/mhealth/' + uid + '/cat/health');
  return ((d && d.data && d.data.bp) || []).some((r) => r && r.id === recId);
}

/* ---------- inner phase ---------- */
(async () => {
  console.log('\nan offline Log out keeps her journey tick and her blood pressure reading, real client, real rules\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')],
    { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  for (const f of ['store-firebase.js', 'index.html']) {
    const served = await fetch(`http://localhost:${WEB_PORT}/app/${f}`).then((r) => r.text()).catch(() => '');
    ok('the static server serves THIS checkout\'s app/' + f + ', byte for byte', served === fs.readFileSync(path.join(ROOT, 'app', f), 'utf8'));
  }

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const errs = [];
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  const makeAccount = async (email) => {
    const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
      { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
    if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
    return made.localId;
  };
  const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
  const atDoor = (page, ms) => page.waitForFunction(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv'), { timeout: ms || 15000 }).then(() => true, () => false);
  const hidOf = async (uid) => ((await adminGet('users/' + uid)) || {}).householdId || null;
  const booted = async (page, uid, ms) => {
    const stop = Date.now() + (ms || 45000);
    while (Date.now() < stop) {
      const on = await page.evaluate(() => ({ uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: window.LL.householdId || null, door: !!document.getElementById('llAuthOv') })).catch(() => ({}));
      if (on.uid === uid && on.hid && !on.door && on.hid === await hidOf(uid)) return on.hid;
      await sleep(200);
    }
    return null;
  };
  // LL.signOut, timed, never waited on for more than 20 s (an unbounded wait offline is a failure, not a hang).
  const logOut = (page) => page.evaluate(() => {
    const t0 = Date.now();
    return Promise.race([window.LL.signOut().then(() => ({ ms: Date.now() - t0, done: true })),
      new Promise((r) => setTimeout(() => r({ ms: Date.now() - t0, done: false }), 20000))]);
  });

  const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
  const P = await ctx.newPage();
  P.on('pageerror', (e) => errs.push(e.message));
  await P.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await P.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
  await P.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });

  /* One section: `familyToo` adds a shared-blob edit to the same save; `waitMs` is how long after the save she logs out. */
  const section = async (tag, email, title, familyToo, waitMs) => {
    console.log('\n  ' + tag + '  ' + title);
    const uid = await makeAccount(email);
    await signIn(P, email);
    const hid = await booted(P, uid);
    ok('(' + tag + ': she boots into her own family)', !!hid);
    // Her pregnancy, started on this phone, with an appointment to tick; both her documents reach the server online.
    await P.evaluate((u) => {
      // Her older child, so a family entry (B, C) is a real one: an event for a baby of this family.
      state.babies = [{ id: 'kid-' + u.slice(0, 6), name: 'Juno', dob: '2024-03-01' }]; state.activeBabyId = state.babies[0].id;
      state.pregnancy = { id: 'preg-' + u.slice(0, 6), ownerUid: u, stage: 'pregnant', dueDate: null, createdAt: Date.now(),
        appts: [{ id: 'appt1', title: 'Booking appointment', done: false, at: null }], bp: [{ id: 'bp0', at: Date.now() - 86400000, sys: 112, dia: 72 }] };
      persist();
    }, uid);
    const online = await until(async () => (await adminGet('households/' + hid + '/pregnancy/' + uid)) && await hasReading(hid, uid, 'bp0'), 20000);
    ok('(' + tag + ': her journey and her health are on the server before she goes offline)', !!online);
    ok('(' + tag + ': her health records have been answered by the server on this phone)', !!(await until(() => P.evaluate(() => !window.LL.matReady || window.LL.matReady()), 15000)));
    await P.setOfflineMode(true);
    await sleep(300);
    // Offline: she ticks the appointment (the app's own toggleAppt) and logs a reading (the app's own BP sheet).
    const rec = await P.evaluate((fam) => {
      toggleAppt('appt1');
      openLogBP();
      const s = document.querySelector('#bpS'), d = document.querySelector('#bpD');
      if (!s || !d) return { err: 'no BP sheet' };
      s.value = '121'; d.value = '79';
      const evId = fam ? addEvent({ type: 'diaper', kind: 'wet', time: now() }) : null;
      saveBP();
      const bp = (state.pregnancy.bp || []);
      return { id: bp.length ? bp[bp.length - 1].id : null, n: bp.length, tick: !!(state.pregnancy.appts[0] || {}).done, evId };
    }, !!familyToo);
    ok('(' + tag + ': on her phone, the tick and the reading are saved)', !!(rec && rec.id && rec.id !== 'bp0' && rec.tick), rec);
    if (waitMs) await sleep(waitMs);
    const out = await logOut(P);
    ok('(' + tag + ': Log out offline finishes, bounded)', out.done && out.ms < 12000, out);
    ok('(' + tag + ': and reaches the door)', await atDoor(P, 8000));
    ok('(' + tag + ': offline, the server has neither yet)', !(await ticked(hid, uid, 'appt1')) && !(await hasReading(hid, uid, rec.id)));
    await P.setOfflineMode(false);
    await sleep(1000);
    await signIn(P, email);
    const t0 = Date.now();
    ok('(' + tag + ': she signs back in online)', !!(await booted(P, uid)));
    const tickBack = await until(() => ticked(hid, uid, 'appt1'), 15000);
    const bpBack = await until(() => hasReading(hid, uid, rec.id), 15000);
    ok(tag + ' her appointment tick reached her journey on the server', !!tickBack);
    ok(tag + ' her blood pressure reading reached her health record on the server', !!bpBack);
    if (familyToo) {
      // Everything she saved offline waits in her own Firestore queue on this phone and goes up only once she is
      // signed back in, while boot can finish from the cache. So the entry is waited for like the tick and the
      // reading, never read once straight after boot (that lost the race in CI, 14 Dec 2026). Matched by its own id.
      let seen = { n: 0, types: [] };
      const landed = await until(async () => {
        const evs = await fetch(FS_DOCS + 'households/' + hid + '/events', { headers: ADMIN }).then((r) => r.json()).catch(() => ({}));
        const all = (evs.documents || []).map((d) => fromValue({ mapValue: { fields: d.fields || {} } }));
        seen = { n: all.length, types: all.map((e) => e.type) };
        return all.some((e) => e.type === 'diaper' && e.id === rec.evId);
      }, 15000);
      if (landed) console.log('    (' + tag + ': the family entry landed ' + (Date.now() - t0) + ' ms after sign-in)');
      ok('(' + tag + ': the family entry staged with them lands too, so the save really carried a family write)', landed && !!rec.evId, { evId: rec.evId, events: seen });
    }
    const onPhone = await until(() => P.evaluate((id) => { const p = state.pregnancy || {};
      const t = !!((p.appts || []).find((a) => a.id === 'appt1') || {}).done, b = (p.bp || []).some((r) => r.id === id);
      return t && b ? { t, b } : null; }, rec.id), 15000);
    ok(tag + ' and both are on her phone again', !!onPhone, await P.evaluate(() => ({ appts: (state.pregnancy || {}).appts, bp: ((state.pregnancy || {}).bp || []).length })).catch(() => null));
    await logOut(P);
    ok('(' + tag + ': she logs out)', await atDoor(P));
  };

  await section('A', 'ana@signoutowner.test', 'a tick and a reading offline, Log out inside the save\'s debounce', false, 0);
  await section('B', 'bo@signoutowner.test', 'the same, with a family write in the same save', true, 0);
  await section('C', 'cy@signoutowner.test', 'the same as B, Log out 4 s after the save, its push waiting on the network', true, 4000);

  ok('the page threw nothing', errs.length === 0, errs);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('SIGNOUT-OFFLINE-OWNER: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('threw: ' + (e && e.stack || e)); console.log('SIGNOUT-OFFLINE-OWNER: FAIL'); process.exit(1); });
