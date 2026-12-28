/* The person she shares a pregnancy with is sent that pregnancy's pictures, and no others.
 *
 * Every picture of hers sits at one address, households/{hid}/pregnancy/{her uid}/photos, whichever pregnancy it is
 * from, and stays there when she keeps it after a loss or a birth. The rules open the whole address to a person she
 * shares the pregnancy she has now with, so their phone must ask only for the pictures that pregnancy names.
 *
 * The REAL app/store-firebase.js client against the Firestore + Auth emulators and the real rules, two phones.
 *
 *   A  Mia has a pregnancy that ended in a loss and one that ended in a birth, and kept pictures from both. She starts
 *      another, with a picture and a card picture, and shares it with Pat. A second phone of Pat's holds all of them,
 *      as an earlier Cubby left it.
 *   B  While it is open: she adds a picture, one arrives after the entry that names it, she removes one, her
 *      pregnancy stops naming one she still has, she stops sharing.
 *   C  She shares it again, and Pat opens Cubby again. Mia signs in on a new phone: everything she kept is there.
 *   D  One that ended in a birth, which Pat kept too: his keepsake's pictures, on both his phones, until he removes it.
 *
 * "On Pat's phone" is asked twice: what the app holds (PhotoStore.map), and what the database on the phone holds
 * (a read of the whole address from the cache, which no rule stands in front of). Both find the shared pictures first.
 *
 * test/shared-pictures.test.js is the fast half (no browser): what the phone asks for, order by order.
 *
 *   node test/shared-pictures-emulator.test.js [--self-test [--part=1/2]]
 *
 * --self-test then serves broken copies of the app, each of which must turn its own rows red (--part takes every second one).
 * SLOWER=6 slows Pat's phone that many times. TIMES=5 tells the story that often, and each broken copy too; COPY=<n> takes only
 * the n-th copy, from 0.
 * STORE_JS=<file> serves that store in place of this checkout's, for the rows on an app without the fix.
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
const FS_PORT = Number(process.env.FS_PORT) || 8817;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9817;
const WEB_PORT = Number(process.env.WEB_PORT) || 8818;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-sharedpics';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-sharedpics';

const SELF_TEST = process.argv.includes('--self-test');
const SLOWER = Number(process.env.SLOWER) || 1, TIMES = Number(process.env.TIMES) || 1, COPY = process.env.COPY;
const [PART, PARTS] = (process.argv.find((a) => a.startsWith('--part=')) || '--part=1/1').slice(7).split('/').map(Number);

let pass = 0, fail = 0, inCopy = false, red = [];
const ok = (n, c, extra) => {
  if (c) { pass++; if (!inCopy) console.log('  ok   ' + n); }
  else { fail++; red.push(n); console.log((inCopy ? '     |  FAIL ' : '  FAIL ') + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, inCopy ? 200 : 700) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.SHARED_PICS_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-sharedpics-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { SHARED_PICS_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(firebaseBin, [
      'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}${SELF_TEST ? ' --self-test --part=' + PART + '/' + PARTS : ''}`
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
  while (Date.now() < stop) { v = await fn(); if (v) return v; await sleep(100); }
  return v;
}

/* ---------- inner phase ---------- */
(async () => {
  console.log('\nthe person she shares a pregnancy with is sent that pregnancy\'s pictures and no others, real client, real rules (' + (process.env.RULES_FILE ? 'RULES_FILE=' + RULES_FILE : 'firestore.rules') + ')\n');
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
  const ready = (page) => page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
  const makeAccount = async (email) => {
    const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
      { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
    if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
    return made.localId;
  };
  const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
  const atDoor = (page) => page.waitForFunction(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv'), { timeout: 15000 }).then(() => true, () => false);
  const hidOf = async (uid) => ((await adminGet('users/' + uid)) || {}).householdId || null; // the server's word, never the page's
  /* Booted AS this account into the family its own users doc names (checked against the server). */
  const booted = async (page, uid, ms) => {
    const stop = Date.now() + (ms || 45000);
    while (Date.now() < stop) {
      const on = await page.evaluate(() => ({ uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: window.LL.householdId || null, door: !!document.getElementById('llAuthOv') }));
      if (on.uid === uid && on.hid && !on.door && on.hid === await hidOf(uid)) return true;
      await sleep(200);
    }
    console.log('    (not booted as ' + uid + ': ' + JSON.stringify(await page.evaluate(() => ({ uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: window.LL.householdId || null }))) + ')');
    return false;
  };


  /* The whole story once, on the app as it is or on a broken copy of it; `last` is the letter it ends with. */
  const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
  const run = async (tag, copy, last) => {
  const errs = [], tabs = [], MIA = `mia${tag}@sharedpics.test`, PAT = `pat${tag}@sharedpics.test`;
  const done = async () => { for (const t of tabs) await t.browserContext().close().catch(() => {}); };
  const newTab = async () => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage(); tabs.push(page);
    page.on('pageerror', (e) => errs.push(e.message));
    if (copy) {
      await page.setBypassServiceWorker(true);   // or a second open is answered from the app's own cache, and the copy never runs
      await page.setRequestInterception(true);
      page.on('request', (rq) => (/\/app\/store-firebase\.js(\?|$)/.test(rq.url()) ? rq.respond({ status: 200, contentType: 'application/javascript', body: 'window.__copy = 1;\n' + copy }) : rq.continue()));
    }
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
    await ready(page);
    if (copy) ok('(this page runs the copy)', await page.evaluate(() => window.__copy === 1));
    return page;
  };
  const quiet = async (page) => { await sleep(1500); await page.evaluate(() => { try { closeSheet(); } catch (e) {} window.LL.needsIdentity = false; const m = document.getElementById('llModalOv'); if (m) m.remove(); }); };
  const reopen = async (page) => { await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 }); await ready(page); };
  /* His phone opens on its own copy of his record and asks the server for the newer one. Here that answer waits, in hand, until the
     page has everything her pregnancy brings from the server: what comes after it is let go is his record's doing alone. */
  const reopenHeld = async (page, owner) => {
    const s = await page.evaluateOnNewDocument((me) => {
      window.__answers = [];
      const tick = setInterval(() => {
        const D = window.firebase && window.firebase.firestore && window.firebase.firestore.DocumentReference; if (!D) return;
        clearInterval(tick); const get0 = D.prototype.get;
        D.prototype.get = function (o) {
          const asked = get0.apply(this, arguments); if (this.path !== 'users/' + me || (o && o.source === 'cache')) return asked;
          return asked.then((d) => (window.__letGo ? d : new Promise((go) => window.__answers.push({ server: !d.metadata.fromCache, go: () => go(d) }))));
        };
      }, 5);
    }, pat);
    await reopen(page); await page.removeScriptToEvaluateOnNewDocument(s.identifier);
    const up = await booted(page, pat);
    const inHand = await until(() => page.evaluate(() => window.__answers.length > 0 && window.__answers.every((a) => a.server)), 20000);
    const hers = await page.evaluate((o) => firebase.firestore().collection('households').doc(window.LL.householdId).collection('pregnancy').doc(o).get({ source: 'server' }).then((d) => d.exists && !d.metadata.fromCache, () => false), owner);
    const pic = await until(async () => has(await onPhone(page, owner), 'nextScan'), 20000); await sleep(1500);
    return { up, inHand: !!inHand, hers, pic: !!pic };
  };
  const letGo = (page) => page.evaluate(() => { window.__letGo = true; window.__answers.splice(0).forEach((a) => a.go()); });
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const newPregnancy = (page, id) => page.evaluate((pid) => {
    const now = Date.now();
    state.pregnancy = { id: pid, ownerUid: window.LL.auth.currentUser.uid, stage: 'expecting', createdAt: now, country: 'GB', dueDate: now + 90 * 86400000,
      careTeam: [], appts: [], symptoms: [], weights: [], bp: [], kicks: [], contractions: [], glucose: [], urine: [], nausea: [], supplements: [], supplementLog: [], moodLog: [], moments: [] };
    persist(); render();
  }, id);
  /* A picture, saved the way saveMoment and the journey cards save one: the bytes, then the entry that names it. */
  const addPicture = (page, id, card) => page.evaluate(async (pid, png, k) => {
    await PhotoStore.set(pid, png, { preg: true });
    if (k) pregJSaved()[k] = { photoId: pid, note: 'a card', at: Date.now() };
    else state.pregnancy.moments.push({ id: 'm-' + pid, photoId: pid, week: 20, note: '', at: Date.now() });
    persist(); render();
  }, id, PNG, card || '');
  const share = (page, uids) => page.evaluate((u) => window.LL.pregSetShared(u), uids);
  const onPhone = (page, owner) => page.evaluate(async (o) => {
    const hid = window.LL.householdId;
    const c = await firebase.firestore().collection('households').doc(hid).collection('pregnancy').doc(o).collection('photos').get({ source: 'cache' }).then((s) => s.docs.map((d) => d.id), (e) => ['error ' + e.code]);
    return { app: Object.keys(PhotoStore.map).filter((k) => PhotoStore.map[k]).sort(), db: c.sort() };
  }, owner);
  const has = (h, id) => h.app.includes(id) && h.db.includes(id);
  const never = (h, id) => !h.app.includes(id) && !h.db.includes(id);
  const journeyNames = (id) => until(async () => JSON.stringify(await adminGet('households/' + hid + '/pregnancy/' + mia) || {}).includes(id), 15000);

  /* Her last save has come back to her own phone. Until it has, that late copy writes the pregnancy before
     over one she starts at once, its pictures too (applyPregJourney; the id is not on the server to tell them apart). */
  const cameBack = async (page) => { const r = await until(() => page.evaluate(async () => {
    const d = await firebase.firestore().collection('households').doc(window.LL.householdId).collection('pregnancy').doc(window.LL.auth.currentUser.uid).get({ source: 'cache' }).catch(() => null);
    return !!(d && d.exists && !d.metadata.hasPendingWrites && d.data().data.createdAt === state.pregnancy.createdAt && (d.data().data.moments || []).length === state.pregnancy.moments.length && (d.data().data.bornBabyId || null) === (state.pregnancy.bornBabyId || null));
  }), 15000); await sleep(700); return r; };

  /* ================================================================================================ */
  if (!inCopy) console.log('A. Mia keeps pictures from two earlier pregnancies, and shares a new one with Pat');
  const mia = await makeAccount(MIA), pat = await makeAccount(PAT);
  const M = await newTab();
  await signIn(M, MIA);
  ok('Mia boots into a family of her own', await booted(M, mia));
  const hid = await hidOf(mia);
  const hh = await adminGet('households/' + hid);
  await adminPatch('households/' + hid, { members: Object.assign({}, hh.members, { [pat]: 'caregiver' }), memberInfo: Object.assign({}, hh.memberInfo, { [pat]: { name: 'Pat', relationship: 'Papa', role: 'caregiver' } }) });
  await adminPatch('users/' + pat, { householdId: hid });
  await quiet(M);
  ok('(her health has been answered, so a pregnancy can change)', await until(() => M.evaluate(() => pregSwapReady()), 20000));

  await newPregnancy(M, 'pLoss');
  await addPicture(M, 'lossScan'); await addPicture(M, 'lossCard', 'card1');
  ok('(her first pregnancy is on the server)', await journeyNames('lossCard'));
  await until(() => M.evaluate(() => pregSwapReady()), 20000);
  await M.evaluate(() => { endPregnancy(true); }); await sleep(1500);
  ok('(it ended in a loss, and she kept what she had)', await M.evaluate(() => !state.pregnancy && (state.pregnancyArchive || []).some((a) => a.loss && a.moments.some((m) => m.photoId === 'lossScan') && a.journey.card1)));
  await M.evaluate(() => { state.lossHolding = null; try { closeSheet(); } catch (e) {} persist(); render(); });

  await newPregnancy(M, 'pBorn'); await addPicture(M, 'bornScan');
  ok('(her second is on the server)', await journeyNames('bornScan'));
  ok('(and back on her phone)', await cameBack(M));
  await M.evaluate(() => { const p = state.pregnancy; p.bornBabyId = 'b1'; p.birthAt = Date.now(); archiveBornPregnancy(p); });
  await newPregnancy(M, 'pNow'); await addPicture(M, 'nowScan'); await addPicture(M, 'nowCard', 'card2');
  ok('(the one she has now is on the server, and names none of the earlier pictures)', await journeyNames('nowCard') && !/lossScan|lossCard|bornScan/.test(JSON.stringify(await adminGet('households/' + hid + '/pregnancy/' + mia))));
  const atAddress = (await adminList('households/' + hid + '/pregnancy/' + mia + '/photos')).map((d) => d.id).sort();
  ok('(all five pictures sit at the one address)', atAddress.join() === 'bornScan,lossCard,lossScan,nowCard,nowScan', atAddress);

  const T = await newTab();
  if (SLOWER > 1) await T.emulateCPUThrottling(SLOWER);
  await signIn(T, PAT);
  ok('Pat boots into the same family', await booted(T, pat) && (await hidOf(pat)) === hid);
  await quiet(T);
  let h = await onPhone(T, mia);
  ok('A before she shares, Pat\'s phone holds none of them', atAddress.every((id) => never(h, id)), h);
  await share(M, [pat]);
  // A phone that was refused her journey does not ask again until Cubby opens again.
  await reopen(T); ok('Pat opens Cubby again', await booted(T, pat));
  const shown = await until(async () => { const x = await onPhone(T, mia); return has(x, 'nowScan') && has(x, 'nowCard') ? x : null; }, 20000);
  ok('A once she shares it, Pat has its picture and its card picture', !!shown, shown || await onPhone(T, mia));
  await sleep(2000); h = await onPhone(T, mia);
  ok('A and what she kept after the loss is not on Pat\'s phone', never(h, 'lossScan') && never(h, 'lossCard'), h);
  ok('A nor what she kept after the birth', never(h, 'bornScan'), h);

  /* A phone an earlier Cubby filled: it had asked for the whole address. Staged by asking once, as that one did. */
  const T0 = await newTab();
  await signIn(T0, PAT); ok('Pat signs in on another phone', await booted(T0, pat));
  await T0.evaluate((o) => firebase.firestore().collection('households').doc(window.LL.householdId).collection('pregnancy').doc(o).collection('photos').get({ source: 'server' }).then(() => true), mia);
  await reopen(T0); await booted(T0, pat);
  await until(async () => (await onPhone(T0, mia)).app.length > 1, 20000); await sleep(1500); h = await onPhone(T0, mia);
  ok('(the database on that phone still holds what she kept)', ['lossScan', 'lossCard', 'bornScan'].every((id) => h.db.includes(id)), h);
  ok('A and on a phone that already had them, the app shows the shared pregnancy\'s and lets go of the others', h.app.join() === 'nowCard,nowScan', h);
  if (last === 'A') return done();

  /* ================================================================================================ */
  if (!inCopy) console.log('B. While Pat has it open');
  await addPicture(M, 'nowLater');
  ok('B a picture she adds comes to Pat', !!(await until(async () => has(await onPhone(T, mia), 'nowLater'), 15000)), await onPhone(T, mia));
  await M.evaluate(() => { state.pregnancy.moments.push({ id: 'm-nowSlow', photoId: 'nowSlow', week: 21, note: '', at: Date.now() }); persist(); render(); });
  await journeyNames('nowSlow');
  ok('(the entry is on Pat\'s phone before its picture)', !!(await until(() => T.evaluate(() => state.pregnancy.moments.some((m) => m.photoId === 'nowSlow') && !PhotoStore.map.nowSlow), 15000)));
  await M.evaluate((png) => PhotoStore.set('nowSlow', png, { preg: true }), PNG);
  ok('B one that arrives after the entry that names it comes too', !!(await until(async () => has(await onPhone(T, mia), 'nowSlow'), 15000)), await onPhone(T, mia));
  await M.evaluate(() => { state.pregnancy.moments = state.pregnancy.moments.filter((m) => m.photoId !== 'nowLater'); PhotoStore.del('nowLater'); persist(); render(); });
  ok('B one she removes goes from Pat', !!(await until(async () => !(await onPhone(T, mia)).app.includes('nowLater'), 15000)), await onPhone(T, mia));
  h = await onPhone(T, mia);
  ok('B and the others stay', has(h, 'nowScan') && has(h, 'nowCard') && has(h, 'nowSlow'), h);
  await addPicture(M, 'nowLoose');
  await until(async () => has(await onPhone(T, mia), 'nowLoose'), 15000);
  await M.evaluate(() => { state.pregnancy.moments = state.pregnancy.moments.filter((m) => m.photoId !== 'nowLoose'); persist(); render(); });
  ok('B one her pregnancy stops naming goes from Pat too, though she still has it', !!(await until(async () => !(await onPhone(T, mia)).app.includes('nowLoose'), 15000)) && (await onPhone(M, mia)).app.includes('nowLoose'), await onPhone(T, mia));
  await share(M, []);
  ok('B when she stops sharing, the app on Pat\'s phone holds none of them', !!(await until(async () => !(await onPhone(T, mia)).app.length, 15000)), await onPhone(T, mia));
  if (last === 'B') return done();
  await sleep(500); await share(M, [pat]);

  /* ================================================================================================ */
  if (!inCopy) console.log('C. Opened again');
  await sleep(1500);
  await reopen(T);
  ok('Pat opens Cubby once more', await booted(T, pat));
  const back = await until(async () => { const x = await onPhone(T, mia); return ['nowScan', 'nowCard', 'nowSlow'].every((id) => has(x, id)) ? x : null; }, 30000);
  ok('C and has the pictures of the pregnancy she shares', !!back, back || await onPhone(T, mia));
  await sleep(1500); h = await onPhone(T, mia);
  ok('C and still none she kept', ['lossScan', 'lossCard', 'bornScan'].every((id) => never(h, id)), h);
  await T.evaluate(() => window.LL.signOut()); await atDoor(T); await sleep(500);
  ok('C signed out, the app holds no picture at all', await T.evaluate(() => Object.keys(PhotoStore.map).length === 0), await T.evaluate(() => Object.keys(PhotoStore.map)));

  const M2 = await newTab();
  await signIn(M2, MIA);
  ok('Mia signs in on a new phone', await booted(M2, mia));
  const all = await until(async () => { const x = await onPhone(M2, mia); return ['lossScan', 'lossCard', 'bornScan', 'nowScan', 'nowCard', 'nowSlow'].every((id) => has(x, id)) ? x : null; }, 20000);
  ok('C and everything is there, what she kept too', !!all, all || await onPhone(M2, mia));

  /* ================================================================================================ */
  if (!inCopy) console.log('D. A pregnancy that ended in a birth, which Pat kept too');
  const sheetPics = (page, uid) => page.evaluate((o) => {
    const a = (state.pregnancyArchive || []).find((x) => x.ownerUid === o && x.bornBabyId === 'b2'); if (!a) return -1;
    openKeptMemories(a.id); const n = document.querySelectorAll('#sheet .moment-card img').length; closeSheet(); return n;
  }, uid);
  const HIS = ['nowScan', 'nowCard', 'nowSlow'], NOT_HIS = ['lossScan', 'lossCard', 'bornScan'];
  await M.evaluate(() => { const p = state.pregnancy; p.bornBabyId = 'b2'; p.birthAt = Date.now(); persist(); render(); });
  ok('(the birth is on the server)', await until(async () => JSON.stringify(await adminGet('households/' + hid + '/pregnancy/' + mia) || {}).includes('"b2"'), 15000));
  await signIn(T, PAT);
  ok('Pat signs in again', await booted(T, pat)); await quiet(T);
  await until(async () => { const x = await onPhone(T, mia); return HIS.every((id) => has(x, id)) && T.evaluate(() => !!(state.pregnancy && state.pregnancy.bornBabyId === 'b2')); }, 20000);
  await T.evaluate(() => { archiveBornPregnancy(state.pregnancy); persist(); });
  const kept = await until(async () => { const u = await adminGet('users/' + pat); return ((u && u.pregnancyArchive) || []).find((a) => a.bornBabyId === 'b2'); }, 15000);
  ok('(his keepsake is his own, says it was a birth, and says whose pregnancy it was)', !!kept && kept.loss === false && kept.ownerUid === mia && kept.moments.length === 2 && !!kept.journey.card2, kept);
  await addPicture(M, 'bornLate');   // after he kept his copy: his does not name it
  ok('(a picture she adds after that comes while she shares it)', !!(await until(async () => has(await onPhone(T, mia), 'bornLate'), 15000)), await onPhone(T, mia));
  ok('(her last save is back on her phone)', await cameBack(M));
  await M.evaluate(() => { archiveBornPregnancy(state.pregnancy); });
  await newPregnancy(M, 'pNext'); await addPicture(M, 'nextScan'); await share(M, [pat]);
  ok('(her next one is on the server and names none of them)', await journeyNames('nextScan') && !/nowScan|nowCard|nowSlow|bornLate/.test(JSON.stringify(await adminGet('households/' + hid + '/pregnancy/' + mia))));
  await reopen(T); ok('Pat opens Cubby on her next one', await booted(T, pat));
  ok('D he has its picture', !!(await until(async () => has(await onPhone(T, mia), 'nextScan'), 20000)), await onPhone(T, mia));
  ok('D and the pictures in his own keepsake of the birth', !!(await until(async () => { const x = await onPhone(T, mia); return HIS.every((id) => has(x, id)); }, 15000)), await onPhone(T, mia));
  ok('D which are drawn when he opens it', (await sheetPics(T, mia)) === 3, await sheetPics(T, mia));
  h = await onPhone(T, mia);
  ok('D one from that birth that his keepsake does not name is not in the app', !h.app.includes('bornLate'), h);
  ok('D nor anything from the loss, or from a birth he did not keep', NOT_HIS.every((id) => never(h, id)), h);
  await addPicture(M, 'nextLater');
  await until(async () => has(await onPhone(T, mia), 'nextLater'), 15000); h = await onPhone(T, mia);
  ok('D when hers changes, his keepsake keeps its pictures', h.app.includes('nextLater') && HIS.every((id) => h.app.includes(id)), h);

  /* A new phone holds nothing yet, so what comes is only what it asked for. His archive also has four entries staged
     here: a loss that names a picture of hers, one kept in June 2026, before losses were marked as such, a birth from
     before keepsakes said whose they were (August 2026), and a birth that says it was someone else's pregnancy. */
  const u0 = await adminGet('users/' + pat), entry = (id, more, pic) => Object.assign({ id, endedAt: 1, weeks: 40, moments: [{ id: 'k-' + pic, photoId: pic, week: 20, at: 1 }], journey: {} }, more);
  await adminPatch('users/' + pat, { pregnancyArchive: u0.pregnancyArchive.concat([entry('kLoss', { loss: true, ownerUid: mia }, 'lossScan'), entry('kOld', { loss: false, bornBabyId: 'b1' }, 'bornScan'), entry('kOldLoss', {}, 'lossCard'), entry('kOther', { loss: false, bornBabyId: 'b9', ownerUid: 'someone-else' }, 'bornLate')]), pregnancyArchiveAt: Date.now() + 1000 });
  const T2 = await newTab();
  await signIn(T2, PAT);
  ok('Pat signs in on a new phone', await booted(T2, pat)); await quiet(T2);
  ok('D his keepsake has its pictures there too', !!(await until(async () => { const x = await onPhone(T2, mia); return HIS.concat('nextScan').every((id) => has(x, id)); }, 20000)), await onPhone(T2, mia));
  ok('D and so does a birth he kept before keepsakes said whose they were', !!(await until(async () => has(await onPhone(T2, mia), 'bornScan'), 8000)), await onPhone(T2, mia));
  await sleep(1500); h = await onPhone(T2, mia);
  ok('D a loss never brings its pictures, though an entry on his phone names one', never(h, 'lossScan'), h);
  ok('D nor does one kept before losses were marked', never(h, 'lossCard'), h);
  ok('D nor does a keepsake of someone else\'s pregnancy', never(h, 'bornLate'), h);
  ok('D nor one that nothing names any more, though she still has it', never(h, 'nowLoose'), h);
  // The phone he already had opens on its own copy of his record, and the newer one follows.
  let held = await reopenHeld(T, mia); h = await onPhone(T, mia);
  ok('(his newer record waits; her pregnancy has come with its picture, and the one only the newer record names is not here)', held.up && held.inHand && held.hers && held.pic && never(h, 'bornScan') && HIS.every((id) => h.app.includes(id)), { held, h });
  await letGo(T);
  ok('D on the phone he had, a keepsake that arrives after the page opened brings its pictures', !!(await until(async () => has(await onPhone(T, mia), 'bornScan'), 15000)), await onPhone(T, mia));
  await T2.evaluate(() => { state.pregnancyArchive = state.pregnancyArchive.filter((a) => a.bornBabyId !== 'b2'); persist(); });
  ok('D when he removes his keepsake, its pictures go from the app', !!(await until(async () => { const x = await onPhone(T2, mia); return HIS.every((id) => !x.app.includes(id)) && x.app.includes('nextScan'); }, 8000)), await onPhone(T2, mia));
  await until(async () => !((await adminGet('users/' + pat)).pregnancyArchive || []).some((a) => a.bornBabyId === 'b2'), 15000);
  held = await reopenHeld(T, mia); h = await onPhone(T, mia);
  ok('(his newer record waits, and until it comes his keepsake\'s pictures are still on that phone)', held.up && held.inHand && held.hers && held.pic && HIS.every((id) => h.app.includes(id)), { held, h });
  await letGo(T);
  ok('D and from his other phone, once Cubby opens there', !!(await until(async () => { const x = await onPhone(T, mia); return HIS.every((id) => !x.app.includes(id)) && x.app.includes('nextScan'); }, 15000)), await onPhone(T, mia));
  await share(M, []);
  ok('D when she stops sharing, the app holds none of hers', !!(await until(async () => !(await onPhone(T2, mia)).app.length, 15000)), await onPhone(T2, mia));

  ok('no page errors', errs.length === 0, errs.slice(0, 4));
  await done();
  };

  for (let t = 0; t < TIMES; t++) await run(t ? '-t' + t : '', process.env.STORE_JS ? fs.readFileSync(process.env.STORE_JS, 'utf8') : null);
  if (SELF_TEST) {
    console.log('\nbroken copies: each must turn its own rows red');
    const COPIES = [
      ['it listens to the whole address', "    var at = hhRef.collection('pregnancy').doc(owner).collection('photos');\n", "    var at = hhRef.collection('pregnancy').doc(owner).collection('photos'); at.onSnapshot(function (s) { handlePregPhotoSnap(s, otherPregPhotoIds); }, function () {});\n", 'A', ['A and what she kept after the loss', 'A nor what she kept after the birth', 'A and on a phone that already had them']],
      ['an entry need not be a birth', 'if (a && a.bornBabyId && (', 'if (a && (', 'D', ['D a loss never brings']],
      ['the cards are passed over', 'add(data.moments, data.journey && data.journey.saved);', 'add(data.moments);', 'A', ['A once she shares it']],
      ['his record comes and nothing follows', '    savePregArchiveCache(uidNow);\n    keptPregPhotosChanged();\n', '    savePregArchiveCache(uidNow);\n', 'D', ['D on the phone he had', 'D and from his other phone']],
      ['one no longer named is still listened to', 'if (same && names[raw]) return;', 'if (same) return;', 'B', ['B one her pregnancy stops naming']],
      ['he changes it here and nothing follows', 'savePregArchiveCache(holder()); keptPregPhotosChanged();', 'savePregArchiveCache(holder());', 'D', ['D when he removes his keepsake']],
      ['what is let go stays in the app', '      dropOtherPregPhoto(ingestId(raw));\n', '', 'B', ['B when she stops sharing']]
    ];
    for (let k = 0; k < COPIES.length * TIMES; k++) {
      const i = Math.floor(k / TIMES);
      if (COPY ? i !== Number(COPY) : i % PARTS !== PART - 1) continue;
      const [n, a, b, last, rows] = COPIES[i];
      if (STORE.split(a).length !== 2) { ok('broken copy, ' + n + ': its line is found once', false); continue; }
      const p0 = pass, f0 = fail; inCopy = true; red = []; let threw = '';
      try { await run('-c' + k, STORE.replace(a, () => b), last); } catch (e) { threw = String(e && e.message); }
      inCopy = false; pass = p0; fail = f0;
      const staged = red.filter((r) => r[0] === '(');
      ok('broken copy, ' + n + ': its own rows red', !threw && !staged.length && rows.every((r) => red.some((x) => x.startsWith(r))), { threw, red });
    }
  }
  await browser.close();
  try { serveProc.kill(); } catch (e) {}
  console.log('\n' + (fail ? 'FAIL' : 'PASS') + ' — ' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw', e); process.exit(1); });
