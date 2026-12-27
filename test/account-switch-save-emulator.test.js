/* What a page saves goes to the account whose page it is, also in the moment another one signs in (27 Dec 2026).
 *
 * Two people use one phone. Bea signs in over Ann, with no sign-out between. Firebase names Bea as the one signed in, keeps
 * that on the phone, and only then tells the page, which lets go of Ann's things (teardown). A save made in between is
 * Ann's: it belongs in her place on the phone, and nothing goes out in Bea's name.
 *
 * Real client, real rules, both emulators. The moment is held open by hand for 1.5 s (Firebase's own write of the new
 * sign-in is answered that much later), so a send that waits 350 ms falls into it every time.
 *
 *   E   both are in one family, and a save with nothing new in it: what Bea has not sent yet stays as it was, and arrives
 *   A   both are in one family, and nobody does anything: the server's answer to Ann's last save arrives in that moment
 *   C   both are in one family, and an area and an entry of Ann's are saved: they are in Ann's place, not in Bea's, nothing
 *       is sent in that moment, and at Ann's next start both arrive, the entry with her as its author
 *   H   as C, and Cubby goes to the background in that moment: the entry is in Ann's place at once, too
 *   K1  each has a family of her own, and Ann a list only she can read (in users/{uid}): it stays hers, on the page, in the records and on
 *       the phone, and is complete at her next start. K2: Bea has one of her own, which stays as it was, word for word
 *   T   the way it happens with two tabs: Ann's tab sleeps in the background while she logs out in another one and Bea signs
 *       in there. When it wakes it goes from Ann straight to Bea. What Bea's own open tab has not sent yet stays as it was
 *   F   a full phone: Firebase cannot keep the new sign-in, so the page is never told. Nothing goes out in Bea's name, what Ann's page
 *       saves is kept in her place, and the next start sends it
 *   P   Ann logs an entry with a photo in that moment: the photo is not sent in Bea's name, and the entry is kept as Ann's, without it
 *   Q   her photo was already on its way, and the server's answer to it arrives in that moment: the entry and its photo are hers, together
 *   P2  as P, after a minute in which the page saved nothing, a pregnancy photo beside it; then Bea logs one of her own, which is hers
 *   Q2  as Q, after such a minute
 *   S   as P2, but nobody signs in: Ann is signed out in another tab, that moment lasts as long as Firebase makes it, and the network
 *       is slow (200 ms): the entry is kept as hers, without its photo
 *   Q3  her photo is on the server, and the page hears of it only when it is Bea's: nothing of it is on Bea's page or under her name.
 *   Q4  the same with a family each. Known limit, not judged: the entry is lost then (it is written down only once its photo has answered)
 *   N   signed in with no family yet: that list is kept on the phone under her own name, as before
 *   R1  reminders are on, each in a family of her own: the reminder list is written only for the person whose page it is
 *   R2  the same in one family
 *   R3  so are this device's key, the reminder choices, and Off
 *   O   signed out in another tab: what she has just saved reaches the server under her name, once, and lies in nobody else's place, as before
 *   G   the server's answer about Ann's access to a family arrives when the page is Bea's: it is not used there. Bea's page, her record
 *       and what she keeps stay as they were, and Ann is told at her next start. G1: it arrives when Bea is signed in and no family is open yet. G2: in that moment, after a quiet minute.
 *       G4: a change to Ann's own record was still on its way when it was asked, so that Cubby would wait: nor is Bea's page covered then
 *   G3  the right person is told as ever: the note, her record lets go of the family, both buttons are there and do what they say.
 *       G3O: offline at first. G3C: the family was closed
 *   G5  Ann's note is up, and its second button is tapped in that moment: nothing is asked, nothing is deleted, the note goes.
 *       G6: the question was already open, and Delete is tapped in it. G7: Back to sign in is tapped in it: Bea stays signed in.
 *       G8: Ann tapped Delete, and its answer comes when the page is Bea's: nothing is said there, and what Bea keeps stays
 *
 *   node test/account-switch-save-emulator.test.js              (starts both emulators itself)
 *   node test/account-switch-save-emulator.test.js --self-test  (broken copies, each red on its own rows; in two halves for time: --part=access has the G rows, --part=saves the others)
 *   SWITCH_ONLY=C,H some rows. SWITCH_QUIET=1 nothing saved for 70 s before each switch. SWITCH_STORE=<file> grades another commit's store, and the log says so.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { reportCrash } = require('./helpers/crash-report.js');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8837, AUTH_PORT = Number(process.env.AUTH_PORT) || 9837, WEB_PORT = Number(process.env.WEB_PORT) || 8838;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-switch', PAGE_PROJECT = 'little-log-a9caa'; // the second is what app/firebase-init.js gives the SDK; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SELF_TEST = process.argv.includes('--self-test'), ONLY = (process.env.SWITCH_ONLY || '').split(',').filter(Boolean), PART = (process.argv.find((a) => /^--part=/.test(a)) || '').slice(7), PW = 'emulator-only-pw-switch';
if (PART && !['access', 'saves'].includes(PART)) { console.error('--part=access or --part=saves'); process.exit(2); }
const inPart = (R) => (!ONLY.length || ONLY.includes(R)) && (!PART || (R[0] === 'G') === (PART === 'access'));   // is this row, or a copy red on it, part of this run
/* Firebase closes the line a page's saves go out on after 60 s without one, and the next save opens a new one. So a page that has
   just saved and a page that has been quiet for a minute are two cases: C, R1 and R2 are always the second, and SWITCH_QUIET=1 makes it so for every row. */
const QUIET = !!process.env.SWITCH_QUIET, SETTLE = QUIET ? 70000 : 1500;
const settle = (R) => QUIET || (!inCopy && ['C', 'R1', 'R2'].includes(R)) ? 70000 : 1500;   // these three have the quiet minute in every run
// The moment is held open for 1.5 s, so that a save falls into it for certain. SWITCH_HOLD=0 leaves it as long as Firebase makes it: a measurement, not a grade.
const HOLD = process.env.SWITCH_HOLD === undefined ? 1500 : Number(process.env.SWITCH_HOLD);
const LAG = process.env.SWITCH_LAG === undefined ? null : Number(process.env.SWITCH_LAG);   // ms that every request of the page takes longer, from the quiet minute on: the emulator answers in about 1 ms, a phone's network does not

if (!process.env.SWITCH_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-switch-'));
  fs.copyFileSync(path.join(ROOT, 'firestore.rules'), path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({ firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {}) }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT, '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}${SELF_TEST ? ' --self-test' : ''}${PART ? ' --part=' + PART : ''}`], { cwd: scratch, env: Object.assign({}, process.env, { SWITCH_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; if (e.code) console.log('ACCOUNT-SWITCH-SAVE: FAIL, the emulators did not start: ' + e.code + ' ' + (e.path || '')); } // no status: nothing was run, nothing was graded
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return;
}

const TIMES = Number(process.env.SWITCH_TIMES) || 0, tries = [];   // R1, R2, O and the photo rows after a quiet minute, this often each: for measuring, with SWITCH_HOLD
let pass = 0, fail = 0, red = [], inCopy = false;
const ok = (n, c, x) => {
  if (c) { pass++; if (!inCopy) console.log('  ok   ' + n); return true; }
  fail++; red.push(n); console.log((inCopy ? '     |  red  ' : '  FAIL ') + n + (x === undefined ? '' : '\n     |       got: ' + JSON.stringify(x).slice(0, 900))); return false;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const stop = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v || Date.now() > stop) return v || null; await sleep(150); } };
const DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`, ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
const toValue = (x) => x === null || x === undefined ? { nullValue: null } : typeof x === 'string' ? { stringValue: x } : typeof x === 'boolean' ? { booleanValue: x }
  : typeof x === 'number' ? (Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x }) : Array.isArray(x) ? { arrayValue: { values: x.map(toValue) } }
    : { mapValue: { fields: Object.fromEntries(Object.entries(x).map(([k, y]) => [k, toValue(y)])) } };
const plainOf = (v) => 'arrayValue' in v ? (v.arrayValue.values || []).map(plainOf) : 'mapValue' in v ? plain(v.mapValue.fields) : 'integerValue' in v ? Number(v.integerValue) : 'nullValue' in v ? null : Object.values(v)[0];
const plain = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, plainOf(v)]));
const write = async (p, o) => { const r = await fetch(DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: toValue(o).mapValue.fields }) }); if (!r.ok) throw new Error('admin write ' + r.status + ' ' + p); };
const read = async (p) => { const r = await fetch(DOCS + p, { headers: ADMIN }); if (r.status === 404) return null; if (!r.ok) throw new Error('admin read ' + r.status); return plain((await r.json()).fields); };

const readAll = async (p) => ((await (await fetch(DOCS + p + '?pageSize=100', { headers: ADMIN })).json()).documents || []).map((d) => plain(d.fields)); // every record of a collection

(async () => {
  console.log('\nwhat a page saves goes to the account whose page it is, also while another one signs in; real client, real rules\n');
  const serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serve.kill(); } catch (e) {} });
  const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), OTHER = process.env.SWITCH_STORE || '', GRADED = OTHER ? fs.readFileSync(OTHER, 'utf8') : STORE;
  const blob = (s) => require('crypto').createHash('sha1').update('blob ' + Buffer.byteLength(s) + '\0').update(s).digest('hex').slice(0, 10), ran = new Set();
  console.log('  store under test: ' + blob(GRADED) + (OTHER ? '  ' + OTHER + ' (NOT this checkout\'s, which is ' + blob(STORE) + ')' : ''));
  ok('(the static server serves THIS checkout\'s store-firebase.js)', !!(await until(async () => (await (await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`)).text()) === STORE, 10000)));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core')).launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 120000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });
  let seq = 0;

  // Bea is in the family as well, and the page gives each person a bear once (cubbyClaimAvatar): hers, under her own name. Not a thing of Ann's.
  const ofAnn = (m, F) => m.sent.filter((x) => x !== 'update households/' + F.hid + ' memberInfo.' + F.bea + '.avatar');
  { const F = { hid: 'H', bea: 'b' }, bear = 'update households/H memberInfo.b.avatar'; ok('(the matcher lets Bea\'s own bear pass, and nothing beside it)', !ofAnn({ sent: [bear] }, F).length && [bear + ',app.settings', 'update households/H memberInfo.a.avatar', 'set households/H/events/x'].every((x) => ofAnn({ sent: [x] }, F).length === 1)); }

  const run = async (store, only, html) => {
    const want = (R) => (!only || only.includes(R)) && inPart(R);
    // Ann and Bea: in one family, or (apart) each in one of her own. `kept`: what each keeps for herself.
    const people = async (o) => {
      const k = ++seq, F = { baby: 'baby' + k, ann: 'ann-' + k, bea: 'bea-' + k, hid: 'SW' + k, beaHid: o.apart ? 'SWB' + k : 'SW' + k };
      const home = (owner, others) => ({ ownerId: owner, members: Object.fromEntries([[owner, 'owner']].concat(others.map((u) => [u, 'caregiver']))),
        memberInfo: Object.fromEntries([owner].concat(others).map((u) => [u, { name: u.slice(0, 3), relationship: 'Mama Bear', setupDone: true }])),
        app: { babies: [{ id: F.baby, name: 'Pip', birth: Date.now() - 20 * 864e5 }], settings: { householdName: 'as-it-was' } } });
      for (const u of [F.ann, F.bea]) {
        const r = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`,
          { method: 'POST', headers: ADMIN, body: JSON.stringify({ localId: u, email: u + '@switch.test', password: PW, emailVerified: true }) });
        if (!r.ok) throw new Error('no emulator account ' + r.status);
      }
      // One kept entry, in the shape endPregnancy (app/index.html) gives it.
      const mine = (text, at) => text ? { pregnancyArchive: [{ id: text + k, endedAt: at - 864e5, weeks: 11, loss: true, moments: [{ id: 'm-' + text, week: 11, note: text, at: at - 9 * 864e5 }], journey: {} }], pregnancyArchiveAt: at } : {};
      F.annKept = mine(o.annKeeps, Date.now() - 36e5); F.beaKept = mine(o.beaKeeps, Date.now() - 9 * 864e5);
      await write('users/' + F.ann, Object.assign(o.noFamily ? {} : { householdId: F.hid }, F.annKept));
      await write('users/' + F.bea, Object.assign({ householdId: F.beaHid }, F.beaKept));
      if (!o.noFamily) await write('households/' + F.hid, home(F.ann, o.apart ? [] : [F.bea]));
      if (o.apart) await write('households/' + F.beaHid, home(F.bea, []));
      F.event = (id) => read('households/' + F.hid + '/events/' + id); F.name = async () => ((((await read('households/' + F.hid)) || {}).app || {}).settings || {}).householdName;
      F.place = 'cubby-outbox:' + F.ann + ':' + F.hid; F.beaPlace = 'cubby-outbox:' + F.bea + ':' + F.hid;
      return F;
    };
    const open = async (ctx) => {
      ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const P = await ctx.newPage(); await reportCrash(P, 'phone'); await P.setBypassServiceWorker(true); await P.setRequestInterception(true);
      P.on('request', (rq) => { if (/\/app\/store-firebase\.js(\?|$)/.test(rq.url())) { const body = store || STORE; ran.add(blob(body)); rq.respond({ status: 200, contentType: 'application/javascript', body }); }
        else if (html && rq.isNavigationRequest() && /\/app\/\?/.test(rq.url())) rq.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
        else if (P.__held && /\/Write\/channel/.test(rq.url())) P.__held.push(rq); else rq.continue(); }); // held: her saves stay on the wire
      P.__errs = []; P.on('pageerror', (e) => P.__errs.push(String(e.message).slice(0, 200)));
      // Firebase's own write (or removal) of who is signed in is answered __slow ms later.
      await P.evaluateOnNewDocument(() => { ['put', 'delete'].forEach((op) => { const was = IDBObjectStore.prototype[op]; IDBObjectStore.prototype[op] = function () {
        if (window.__full && this.name === 'firebaseLocalStorage') throw new DOMException('staged: no room', 'QuotaExceededError');
        const r = was.apply(this, arguments); if (window.__slow && this.name === 'firebaseLocalStorage') { const add = r.addEventListener.bind(r), ms = window.__slow; r.addEventListener = (t, f) => add(t, t === 'success' ? () => setTimeout(f, ms) : f); } return r; }; }); });
      await P.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await P.goto(`http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await P.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
      return P;
    };
    const start = (P, u) => P.evaluate((e, p) => { window.__in = window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true, (x) => String(x && x.code)); }, u + '@switch.test', PW);
    const inAs = (P, u, hid) => until(() => P.evaluate((u, hid) => window.LL.hhUid === u && window.LL.householdId === hid && window.LL.live === true && window.cubbyHistoryPending === false && !document.getElementById('llAuthOv'), u, hid), 45000);
    /* A SECOND tab, while the first one is awake: never "live". One tab of a browser listens for all of them, and another may go on hearing "from
       the cache" as long as that one is open (askTheServer, store-firebase.js); seen with 11 pages at once on v551 and v552 alike.
       O and S only sign out there; T saves there, so it waits for all her entries (`all`). */
    const inSecond = (P, u, hid, all) => until(() => P.evaluate((u, hid, all) => window.LL.hhUid === u && window.LL.householdId === hid && (!all || window.cubbyHistoryPending === false) && !document.getElementById('llAuthOv'), u, hid, !!all), 45000);
    const flags = (P) => P.evaluate(() => ({ page: window.LL.hhUid, family: window.LL.householdId, live: window.LL.live, pending: window.cubbyHistoryPending, babies: (state.babies || []).length, door: !!document.getElementById('llAuthOv') }));
    const onPhone = (P, k) => P.evaluate((k) => localStorage.getItem(k), k);
    /* The moment: `next` is signed in ('' for nobody), and the page has not let go yet. `act` is done in it, then 700 ms pass in it. */
    const moment = (P, F, next, act) => P.evaluate(async (F, next, act) => {
      const D = firebase.firestore.DocumentReference.prototype, B = firebase.firestore.WriteBatch.prototype, sent = [], undo = [], ends = window.__ends = []; // how each send ended: taken, or the server's word
      const count = (o, m, what) => { const was = o[m]; o[m] = function () { const a = arguments[0]; sent.push(what + ' ' + (this.path || '') + (what === 'update' ? ' ' + (a && a.constructor === Object ? Object.keys(a).join() : [].filter.call(arguments, (x, i) => i % 2 === 0).map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join()) : '')); const p = was.apply(this, arguments), end = { what: what + ' ' + (this.path || ''), end: 'open' }; ends.push(end); if (p && p.then) p.then(() => { end.end = 'taken'; }, (e) => { end.end = String((e && e.code) || e); }); return p; }; undo.push(() => { o[m] = was; }); };
      const now = () => (window.LL.auth.currentUser || {}).uid || '', still = () => now() === next && window.LL.hhUid === F.ann, stop = Date.now() + 15000;
      while (!still() && Date.now() < stop) await new Promise((r) => setTimeout(r, 2));
      if (!still()) return { came: false, now: now(), hhUid: window.LL.hhUid };
      ['set', 'update', 'delete'].forEach((m) => count(D, m, m)); count(B, 'commit', 'batch');
      if (act === 'area' || act === 'hidden') {
        state.settings.householdName = 'changed-by-ann'; state.events.push({ id: 'late-ann', type: 'diaper', kind: 'wet', time: Date.now() - 1000, notes: 'late-ann', authorId: F.ann, babyId: state.activeBabyId });
      }
      if (act === 'nothing') window.cubbyClaimAvatar();   // the page gives Bea her bear in that very moment (it does so by itself 2 s after a family is on the page)
      if (act === 'photo') window.__tap('late-ann');
      if (act === 'photos') { window.__tap('late-ann'); window.__bump(); }
      if (act === 'remind') syncReminderIndex(); else if (act === 'push') { storePushToken('late-key-of-ann', true); pushSyncPrefs(); disablePush(); } else if (act !== 'answer' && !/^photo/.test(act)) persist();
      if (act === 'hidden') { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); }
      const t0 = performance.now(), logged = state.events.some((e) => e.activity === 'late-ann'); let ms = 0, inIt; while (performance.now() - t0 < 700) { await new Promise((r) => setTimeout(r, 2)); if (!ms && !still()) { ms = Math.round(performance.now() - t0); inIt = sent.length; } }   // after that the page is the next person's, and what it sends is hers
      const got = { came: true, still: still(), ms: ms || 'over 700', logged, sent: sent.slice(0, inIt), unsaved: window.LL.unsaved(), ann: localStorage.getItem(F.place), bea: localStorage.getItem(F.beaPlace) };
      if (act === 'hidden') { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); }
      undo.forEach((f) => f()); return got;
    }, { ann: F.ann, place: F.place, beaPlace: F.beaPlace }, next, act).then(async (m) => { console.log('     |  ' + F.hid + ', the moment lasted ' + m.ms + ' ms after the save, sent in it: ' + JSON.stringify(m.sent)); m.ended = () => P.evaluate(() => window.__ends).then((e) => console.log('     |  ' + F.hid + ', how each ended: ' + JSON.stringify(e))).catch(() => {}); setTimeout(m.ended, 4000); return m; });
    const where = (P) => P.evaluate(() => ({ now: (window.LL.auth.currentUser || {}).uid || '', hhUid: window.LL.hhUid, hid: window.LL.householdId || null, live: window.LL.live, history: window.cubbyHistoryPending, seen: document.visibilityState, door: (document.getElementById('llAuthOv') || {}).innerText || '', page: document.body.innerText.slice(0, 400) }));
    const hold = (P, ms) => P.evaluate((ms) => { window.__slow = ms; }, ms);

    const together = async (R, act) => {
      if (!want(R)) return;
      const F = await people({}), say = (n, c, x) => ok('(' + R + ': ' + n + ')', c, x), P = await open(); await start(P, F.ann); say('Ann\'s page is up', !!(await inAs(P, F.ann, F.hid)));
      // An entry Bea could not send on an earlier visit, as Cubby leaves it.
      const kept = await P.evaluate((k, u, b) => { const v = JSON.stringify({ v: 1, at: Date.now(), events: { 'unsent-bea': { baseSer: null, own: [], evData: { id: 'unsent-bea', type: 'diaper', kind: 'wet', time: Date.now() - 6e4, notes: 'unsent-bea', authorId: u, babyId: b } } }, blob: {} }); localStorage.setItem(k, v); return v; },
        F.beaPlace, F.bea, F.baby);
      await sleep(settle(R)); await hold(P, HOLD); await start(P, F.bea); const m = await moment(P, F, F.bea, act); await hold(P, 0);
      say('the save fell into that moment, and it lasted', m.came && (m.still || HOLD < 800), m);
      ok(R + ' what Bea has not sent yet is as it was', m.bea === kept, m.bea);
      ok(R + ' nothing of Ann\'s is sent in that moment', m.came && !ofAnn(m, F).length, m.sent);
      if (act === 'nothing') say('Bea\'s own bear went out in it, once, and nothing beside it', m.sent.join() === 'update households/' + F.hid + ' memberInfo.' + F.bea + '.avatar', m.sent);
      if (act !== 'nothing') ok(R + ' the area is in Ann\'s place', /changed-by-ann/.test(m.ann || ''), m.ann);
      if (act === 'hidden') ok(R + ' and the entry, at once', /late-ann/.test(m.ann || ''), m.ann);
      say('Bea\'s page is up', !!(await inAs(P, F.bea, F.hid)));
      const hers = await until(() => F.event('unsent-bea'), 15000); ok(R + ' Bea\'s own arrives, with her as its author', !!hers && hers.authorId === F.bea, hers);
      if (act !== 'nothing') {
        await sleep(1500); const early = await F.event('late-ann'); ok(R + ' Ann\'s waits for her', !early && (await F.name()) === 'as-it-was', { early, name: await F.name() });
        ok(R + ' and is not on Bea\'s screen', await P.evaluate(() => state.settings.householdName === 'as-it-was' && !state.events.some((e) => e.notes === 'late-ann')));
        await P.evaluate(() => window.LL.signOut()).catch(() => {}); await until(() => P.evaluate(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv')), 15000);
        await start(P, F.ann); say('Ann\'s page is up again', !!(await inAs(P, F.ann, F.hid)));
        const e = await until(() => F.event('late-ann'), 15000); ok(R + ' at her next start the entry arrives, with her as its author', !!e && e.authorId === F.ann, e);
        ok(R + ' and the area', !!(await until(async () => (await F.name()) === 'changed-by-ann', 15000)), await F.name());
      }
      say('no error on the page', !P.__errs.length, P.__errs); await P.browserContext().close();
    };
    const A = async () => {
      if (!want('A')) return;
      const F = await people({}), say = (n, c, x) => ok('(A: ' + n + ')', c, x), P = await open(); await start(P, F.ann); say('Ann\'s page is up', !!(await inAs(P, F.ann, F.hid)));
      const kept = await P.evaluate((k) => { const v = JSON.stringify({ v: 1, at: Date.now(), events: {}, blob: {}, mark: 'bea' }); localStorage.setItem(k, v); return v; }, F.beaPlace); await sleep(1500);
      P.__held = []; await P.evaluate(() => { state.settings.householdName = 'changed-by-ann'; persist(); }); say('Ann\'s save is on its way', !!(await until(() => P.__held.length, 10000)));
      say('and kept in her place until the server has it', /changed-by-ann/.test((await onPhone(P, F.place)) || ''));
      await hold(P, HOLD); await start(P, F.bea); const going = moment(P, F, F.bea, 'answer');
      await until(() => P.evaluate((a, b) => (window.LL.auth.currentUser || {}).uid === b && window.LL.hhUid === a, F.ann, F.bea), 15000); const wire = P.__held; P.__held = null; wire.forEach((r) => r.continue());
      const m = await going; await hold(P, 0); say('that moment lasted', m.came && (m.still || HOLD < 800), m); say('the server has Ann\'s save, and its answer came in that moment', (await F.name()) === 'changed-by-ann' && m.unsaved === false, { name: await F.name(), m });
      ok('A what Bea has not sent yet is as it was', m.bea === kept, m.bea); ok('A Ann\'s place is empty: the server has it', !m.ann, m.ann); say('no error on the page', !P.__errs.length, P.__errs);
      await P.browserContext().close();
    };
    // An entry with a photo, by the app's own sheet: `in` that moment, or `before` it with the answer to its photo coming in it.
    const photo = async (R, when, o) => {
      if (!want(R)) return;
      o = o || {}; const next = o.out ? '' : 'bea', ms = o.out ? 0 : HOLD, held = when === 'before' && HOLD, late = when === 'late', lag = LAG === null ? o.lag || 0 : LAG;
      const F = await people({ apart: o.apart }), say = (n, c, x) => ok('(' + R + ': ' + n + ')', c, x), P = await open(), ctx = P.browserContext(); await start(P, F.ann); say('Ann\'s page is up', !!(await inAs(P, F.ann, F.hid)));
      const O2 = o.out ? await open(ctx) : null; if (O2) say('and in a second tab', !!(await inSecond(O2, F.ann, F.hid)), await flags(O2));
      const goes = () => o.out ? O2.evaluate(() => { window.LL.auth.signOut(); }) : start(P, F.bea);
      if (lag) await P.emulateNetworkConditions({ download: -1, upload: -1, latency: lag });
      await sleep(o.quiet && !inCopy ? 70000 : SETTLE);
      await P.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 300; c.getContext('2d').fillRect(0, 0, 300, 300); const pic = c.toDataURL('image/jpeg', 0.7);
        // When a photo's save was answered, how, and whose page it was by then.
        window.__ans = []; const set = PhotoStore.set; PhotoStore.set = function () { const at = performance.now(); return set.apply(this, arguments).then((r) => { window.__ans.push({ after: Math.round(performance.now() - at), is: r ? r.status + (r.reason ? ' ' + r.reason : '') : 'no word', page: (window.LL.hhUid || 'nobody').slice(0, 3), who: ((window.LL.auth.currentUser || {}).uid || 'nobody').slice(0, 3) }); return r; }); };
        window.__tap = (words) => { openActivity(); activityDraft.activity = words; activityDraft.photoData = pic; renderActivitySheet(); saveActivity(); };
        // A pregnancy photo, asked for as the app's own sheets ask for it. It is judged by where it ends.
        window.__bump = () => { const was = state.pregnancy; state.pregnancy = { ownerUid: window.LL.hhUid, createdAt: 1 }; PhotoStore.set('late-bump', pic, { preg: true }).then((r) => { window.__bumped = r; }, (e) => { window.__bumped = String(e); }); state.pregnancy = was; }; });
      const photos = () => readAll('households/' + F.hid + '/photos'), entries = async () => (await readAll('households/' + F.hid + '/events')).filter((e) => e.activity === 'late-ann');
      let m;
      if (when === 'in') { await hold(P, ms); const going = moment(P, F, next && F.bea, o.quiet ? 'photos' : 'photo'); await goes(); m = await going; }
      else if (late) { // the server has her photo, and its answer reaches the page only once the page is Bea's
        await P.evaluate(() => { const D = firebase.firestore.DocumentReference.prototype, was = D.set; D.set = function () { const p = was.apply(this, arguments); if (!/\/photos\//.test(this.path)) return p; D.set = was; return p.then((v) => new Promise((r) => { window.__let = () => r(v); })); }; window.__tap('late-ann'); });
        say('her photo is on the server, and the page has not heard', !!(await until(async () => (await photos()).length === 1 && P.evaluate(() => !!window.__let && !window.__ans.length), 10000)));
        await hold(P, ms); const going = moment(P, F, F.bea, 'answer'); await goes(); m = await going;
      }
      else if (!held) { await P.evaluate(() => window.__tap('late-ann')); const going = moment(P, F, F.bea, 'answer'); await goes(); m = await going; }   // both on their way at once, as fast as they go
      else {
        P.__held = []; await P.evaluate(() => window.__tap('late-ann')); say('her photo is on its way', !!(await until(() => P.__held.length, 10000)) && !(await P.evaluate(() => state.events.length)));
        await hold(P, 1500); await start(P, F.bea); const going = moment(P, F, F.bea, 'answer');
        await until(() => P.evaluate((a, b) => (window.LL.auth.currentUser || {}).uid === b && window.LL.hhUid === a, F.ann, F.bea), 15000); const wire = P.__held; P.__held = null; wire.forEach((r) => r.continue()); m = await going;
      }
      await hold(P, 0); say('it fell into that moment' + (o.out ? '' : ', and the moment lasted'), m.came && (o.out || !HOLD || m.still), m);
      ok(R + ' nothing of Ann\'s is sent in that moment', m.came && !ofAnn(m, F).length, m.sent);
      if (o.out) { say('nobody is signed in, and the page has let go', !!(await until(() => P.evaluate(() => !window.LL.hhUid && !!document.getElementById('llAuthOv')), 15000))); await O2.close(); await sleep(1500); await start(P, F.bea); }
      say('Bea\'s page is up', !!(await inAs(P, F.bea, F.beaHid))); if (late) { say('and only now does the answer come', await P.evaluate(() => { const none = !window.__ans.length; window.__let(); return none; })); await sleep(3000); }
      await sleep(o.quiet ? 10000 : 1500); const ans = await P.evaluate(() => window.__ans.slice());   // longer than a photo waits for its answer
      if (o.quiet) console.log('     |  ' + F.hid + ' ' + R + ' READ OUT: photos by ' + JSON.stringify((await photos()).map((x) => x.authorId)) + ', the pregnancy photo was answered ' + JSON.stringify(await P.evaluate(() => window.__bumped || null)));
      if (o.quiet && when === 'in') ok(R + ' no pregnancy photo is stored, hers or Bea\'s', !(await readAll('households/' + F.hid + '/pregnancy/' + F.ann + '/photos')).length && !(await readAll('households/' + F.hid + '/pregnancy/' + F.bea + '/photos')).length);
      const early = { photos: (await photos()).map((x) => x.authorId), entries: await entries() };
      ok(R + (when === 'in' ? ' no photo is stored in Bea\'s name' : ' the photo is stored once, as Ann\'s'), early.photos.join() === (when === 'in' ? '' : F.ann), early.photos); ok(R + ' the entry waits for her', !early.entries.length, early.entries);
      ok(R + ' and is not on Bea\'s screen', await P.evaluate(() => !state.events.some((e) => e.activity === 'late-ann')));
      const under = (await readAll('households/' + F.beaHid + '/events')).filter((e) => e.activity === 'late-ann'); if (late) ok(R + ' nor in Bea\'s family, under her name', !under.length, under);
      if (R === 'P2') { // the page has been Bea's since a quiet minute: a photo of hers is hers
        await P.evaluate(() => window.__tap('of-bea')); const b = await until(async () => (await readAll('households/' + F.hid + '/events')).find((e) => e.activity === 'of-bea'), 15000), l = await photos();
        ok('P2 the photo Bea adds next is stored once, as hers, and her entry names it', !!b && b.authorId === F.bea && !!b.photoId && l.map((x) => x.authorId).join() === F.bea, { b, by: l.map((x) => x.authorId) });
      }
      await P.evaluate(() => window.LL.signOut()).catch(() => {}); await until(() => P.evaluate(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv')), 15000);
      await start(P, F.ann); say('Ann\'s page is up again', !!(await inAs(P, F.ann, F.hid))); await until(async () => (await entries()).length, 15000); await sleep(1500);
      const e = await entries(), ids = await P.evaluate(() => Object.keys(PhotoStore.map));
      // Printed, not judged: that entry is not kept yet. The change that logs an entry the moment Save is tapped has to turn these numbers.
      if (late) console.log('     |  ' + F.hid + ' ' + R + ' READ OUT (known limit): the entry kept as Ann\'s ' + e.filter((x) => x.authorId === F.ann).length + ' times, under Bea\'s name in Ann\'s family ' + e.filter((x) => x.authorId === F.bea).length + ', in Bea\'s family ' + under.length + '; photos stored ' + (await photos()).length);
      if (!late) ok(R + ' at her next start the entry arrives once, with her as its author', e.length === 1 && e[0].authorId === F.ann, e);
      if (!late) ok(R + (when === 'in' ? ' and names no photo' : ' and names its photo, which is there'), e.length === 1 && (when === 'in' ? !e[0].photoId : ids.includes(e[0].photoId)), { e, ids });
      if (TIMES) { const by = (await photos()).map((x) => String(x.authorId).slice(0, 3)).join() || 'none', bump = [F.ann, F.bea].map((u) => 'households/' + F.hid + '/pregnancy/' + u + '/photos'); tries.push({ R, came: m.came, ms: m.ms, before: m.logged, ans, entry: e.length, inBeas: under.length, by: e.map((x) => String(x.authorId).slice(0, 3)).join(), names: !!(e[0] && e[0].photoId), there: !!(e[0] && ids.includes(e[0].photoId)), photos: by, bump: [(await readAll(bump[0])).length, (await readAll(bump[1])).length].join() }); console.log('     |  TRY ' + JSON.stringify(tries[tries.length - 1])); }
      say('no error on the page', !P.__errs.length, P.__errs); await P.browserContext().close();
    };
    const T = async () => {
      if (!want('T')) return;
      const F = await people({}), say = (n, c, x) => ok('(T: ' + n + ')', c, x), P = await open(), ctx = P.browserContext(); await start(P, F.ann); say('Ann\'s page is up', !!(await inAs(P, F.ann, F.hid)));
      const Q = await open(ctx); say('and in a second tab', !!(await inSecond(Q, F.ann, F.hid, true)), await flags(Q)); await sleep(SETTLE); await hold(P, HOLD);
      await P.evaluate(() => { window.__who = []; window.LL.auth.onAuthStateChanged((u) => window.__who.push(u ? u.uid : '')); });
      /* The first tab sleeps, as a phone lets it. Chrome puts no tab to sleep that keeps another one from the phone's store; this
         command does, at once, also in the middle of a write. So the second tab tries every store, and if it has to wait, the first is woken
         and put to sleep again. SWITCH_MIDWRITE=1 stages a write that never ends: T has to end as "not staged". */
      if (process.env.SWITCH_MIDWRITE) await P.evaluate(async () => { const n = (await indexedDB.databases()).map((d) => d.name).find((x) => /^firestore\//.test(x)), db = await new Promise((r) => { const q = indexedDB.open(n); q.onsuccess = () => r(q.result); });
        const s = db.transaction(['owner'], 'readwrite').objectStore('owner'); await new Promise((r) => { const go = () => { s.count().onsuccess = () => { r(); go(); }; }; go(); }); });
      const free = () => Q.evaluate(async () => { let all = true; for (const d of await indexedDB.databases()) { const db = await new Promise((r) => { const q = indexedDB.open(d.name); q.onsuccess = () => r(q.result); q.onerror = q.onblocked = () => r(null); }); if (!db) { all = false; continue; }
        const names = [...db.objectStoreNames]; if (names.length) all = await new Promise((r) => { const x = db.transaction(names, 'readwrite'); x.objectStore(names[0]).count(); x.oncomplete = () => r(true); x.onabort = () => r(false); setTimeout(() => r(false), 2000); }) && all; db.close(); } return all; });
      const cdp = await P.createCDPSession(), life = (state) => cdp.send('Page.setWebLifecycleState', { state }); let asleep = false, naps = 0;
      while (!asleep && naps < 5) { naps++; await life('frozen'); asleep = await free(); if (!asleep) { await life('active'); await sleep(300); } }
      say('the first tab sleeps, with no write of its own under way', asleep, naps + ' times put to sleep'); if (!asleep) { console.log('     |  T NOT STAGED, nothing judged'); await ctx.close(); return; }
      await Q.evaluate(() => { window.LL.signOut(); }); say('Ann logged out in the second tab', !!(await until(() => Q.evaluate(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv')), 20000)));
      const t0 = Date.now(); await start(Q, F.bea); const there = !!(await inAs(Q, F.bea, F.hid)); say('and Bea signed in there', there, await where(Q)); console.log('     |  T: Bea\'s page took ' + (Date.now() - t0) + ' ms, the first tab was put to sleep ' + naps + ' time(s)');
      if (!there) { console.log('     |  T NOT STAGED, nothing judged'); await ctx.close(); return; }
      await sleep(1500);
      Q.__held = []; await Q.evaluate(() => { state.meds = (state.meds || []).concat({ id: 'med-bea', name: 'med-bea', dose: '1', unit: 'ml', babyId: state.activeBabyId }); persist(); });
      say('Bea\'s save is on its way, and kept', !!(await until(() => Q.__held.length, 10000)) && /med-bea/.test((await onPhone(Q, F.beaPlace)) || ''), await onPhone(Q, F.beaPlace));
      await life('active'); const m = await moment(P, F, F.bea, 'area'), who = await P.evaluate(() => window.__who); await hold(P, 0);
      say('the save fell into that moment, and it lasted', m.came && (m.still || HOLD < 800), m); say('the tab that slept went from Ann straight to Bea', who.join() === F.ann, who);
      ok('T what Bea\'s own tab has not sent yet is as it was', /med-bea/.test(m.bea || '') && !/changed-by-ann/.test(m.bea || ''), m.bea); ok('T nothing of Ann\'s is sent in that moment', m.came && !ofAnn(m, F).length, m.sent);
      ok('T the area is in Ann\'s place', /changed-by-ann/.test(m.ann || ''), m.ann);
      const wire = Q.__held; Q.__held = null; wire.forEach((r) => r.continue()); await P.bringToFront();   // Bea looks at it
      // LL.live is not asked for here: one tab listens for all of them, and another one may go on hearing "from the cache" (see A SECOND TAB in the
      // store). Whether it is Bea's page, and whether it hears and is heard, is judged below; LL.live is printed beside it.
      const up = !!(await until(() => P.evaluate((u, h) => window.LL.hhUid === u && window.LL.householdId === h && window.cubbyHistoryPending === false && !document.getElementById('llAuthOv'), F.bea, F.hid), 45000));
      say('Bea\'s page is up in the first tab too', up, await where(P));
      ok('T Bea\'s arrives', !!(await until(async () => ((((await read('households/' + F.hid)) || {}).app || {}).meds || []).some((x) => x.id === 'med-bea'), 15000)));
      await sleep(1500); ok('T and Ann\'s waits for her, on the phone', (await F.name()) === 'as-it-was' && !(await F.event('late-ann')) && /changed-by-ann/.test((await onPhone(P, F.place)) || ''), { name: await F.name(), place: await onPhone(P, F.place) });
      { // The tab that woke is Bea's now, and she goes on in it, with her other tab still open: it hears the family and the family hears it
        const meds = async () => ((((await read('households/' + F.hid)) || {}).app || {}).meds || []).map((x) => x.id).sort(), med = (id) => ({ id, name: id, dose: '1', unit: 'ml', babyId: F.baby }), out = {};
        const see = async (what) => console.log('     |  T, ' + what + ': ' + JSON.stringify(await P.evaluate(() => ({ live: window.LL.live, unsaved: window.LL.unsaved(), toast: [...document.querySelectorAll('[class*=toast]')].map((e) => e.innerText).join(' | ').slice(0, 160), meds: (state.meds || []).map((x) => x.id), other: state.events.some((e) => e.id === 'from-another-phone') }))));
        const took = async (fn) => { const t = Date.now(), v = await until(fn, 30000); return v ? Date.now() - t + 1 : 0; };
        await see('before'); await write('households/' + F.hid + '/events/from-another-phone', { id: 'from-another-phone', type: 'diaper', kind: 'wet', time: Date.now() - 2000, notes: 'from-another-phone', authorId: F.ann, babyId: F.baby });
        out.hears = await took(() => P.evaluate(() => state.events.some((e) => e.id === 'from-another-phone'))); await see('after an entry from another phone'); ok('T the tab that woke shows an entry made on another phone', !!out.hears);
        await P.evaluate((u) => { state.events.push({ id: 'woken', type: 'diaper', kind: 'wet', time: Date.now() - 1000, notes: 'woken', authorId: u, babyId: state.activeBabyId }); persist(); }, F.bea);
        out.entry = await took(async () => ((await F.event('woken')) || {}).authorId === F.bea); await see('after an entry of its own'); ok('T an entry made in it reaches the server', !!out.entry);
        await P.evaluate((m) => { state.meds = (state.meds || []).concat(m); persist(); }, med('med-woken'));
        out.area = await took(async () => (await meds()).includes('med-woken')); await see('after an area of its own'); ok('T so does an area', !!out.area, await meds());
        // Another phone changes that same area, and before this tab can have heard of it, so does she
        const r = await fetch(DOCS + 'households/' + F.hid + '?updateMask.fieldPaths=app.meds', { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: toValue({ app: { meds: [...((await read('households/' + F.hid)).app.meds || []), med('med-other')] } }).mapValue.fields }) }); if (!r.ok) throw new Error('admin patch ' + r.status);
        await P.evaluate((m) => { state.meds = (state.meds || []).concat(m); persist(); }, med('med-woken-2'));
        out.both = await took(async () => { const l = await meds(); return l.includes('med-woken-2') && l.includes('med-other'); }); await sleep(4000); const last = await meds(), all = ['med-bea', 'med-other', 'med-woken', 'med-woken-2'];
        await see('after both changed it'); ok('T both changed that area: nothing of either is lost on the server', all.every((x) => last.includes(x)), last);
        out.drawn = await took(() => P.evaluate((all) => all.every((x) => state.meds.some((y) => y.id === x)), all)); ok('T nor in the tab', !!out.drawn); console.log('     |  T, ms (0: not within 30 s): ' + JSON.stringify(out));
      }
      if (up) { // printed only: how long that moment lasts by itself when a tab wakes. The other way round, with nothing held
        await P.evaluate(() => { const c = new MessageChannel(), me = window.LL.hhUid; let t = 0; window.__gap = 0; window.__who = [];
          c.port1.onmessage = () => { const u = (window.LL.auth.currentUser || {}).uid || ''; if (!t && u !== me) t = performance.now(); if (t && window.LL.hhUid !== me) { window.__gap = performance.now() - t; return; } c.port2.postMessage(0); }; c.port2.postMessage(0); });
        await cdp.send('Page.setWebLifecycleState', { state: 'frozen' }); await Q.evaluate(() => { window.LL.signOut(); }); await until(() => Q.evaluate(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv')), 20000);
        await start(Q, F.ann); await inAs(Q, F.ann, F.hid); await cdp.send('Page.setWebLifecycleState', { state: 'active' }); const gap = await until(() => P.evaluate(() => window.__gap), 20000);
        console.log('     |  T: by itself, that moment lasts ' + (gap ? gap.toFixed(1) + ' ms' : 'unknown') + ' in a tab that wakes; it went by ' + JSON.stringify((await P.evaluate(() => window.__who)).map((u) => u.slice(0, 3))));
      }
      await ctx.close();
    };
    const Full = async () => {
      if (!want('F')) return;
      const F = await people({}), say = (n, c, x) => ok('(F: ' + n + ')', c, x), P = await open(); await start(P, F.ann); say('Ann\'s page is up', !!(await inAs(P, F.ann, F.hid))); await sleep(1500);
      await P.evaluate(() => { window.__full = true; }); await start(P, F.bea); const m = await moment(P, F, F.bea, 'area');
      say('the sign-in could not be kept: ' + (await P.evaluate(() => window.__in)), (await P.evaluate(() => window.__in)) !== true); await sleep(3000);
      say('and the page was never told', m.came && (await P.evaluate((a, b) => window.LL.hhUid === a && window.LL.auth.currentUser.uid === b, F.ann, F.bea)), m);
      ok('F nothing of Ann\'s is sent in Bea\'s name', !ofAnn(m, F).length && !(await F.event('late-ann')) && (await F.name()) === 'as-it-was', m.sent); ok('F the area is in Ann\'s place', /changed-by-ann/.test(m.ann || ''), m.ann); ok('F and nothing in Bea\'s', !m.bea, m.bea);
      await P.reload({ waitUntil: 'domcontentloaded', timeout: 45000 }); say('Cubby opened again: Ann\'s page', !!(await inAs(P, F.ann, F.hid)));
      const e = await until(() => F.event('late-ann'), 15000); ok('F the next start sends the entry, with her as its author', !!e && e.authorId === F.ann, e); ok('F and the area', !!(await until(async () => (await F.name()) === 'changed-by-ann', 15000)), await F.name());
      await P.browserContext().close();
    };
    const keeps = async (R, beaKeeps) => {
      if (!want(R)) return;
      const F = await people({ apart: true, annKeeps: 'kept-by-ann', beaKeeps }), say = (n, c, x) => ok('(' + R + ': ' + n + ')', c, x), P = await open(), key = 'cubby-pregarch-' + F.bea;
      const canon = (x) => Array.isArray(x) ? '[' + x.map(canon).join() + ']' : x && typeof x === 'object' ? '{' + Object.keys(x).sort().map((k) => JSON.stringify(k) + ':' + canon(x[k])).join() + '}' : JSON.stringify(x === undefined ? null : x);
      const annList = F.annKept.pregnancyArchive, beaList = F.beaKept.pregnancyArchive || [], same = (a, b) => canon(a || []) === canon(b);
      const list = () => P.evaluate(() => state.pregnancyArchive || []), record = async (u) => ((await read('users/' + u)) || {}).pregnancyArchive;
      const drawn = () => P.evaluate(() => { openKeptMemories(); const t = document.getElementById('sheet').innerText; closeSheet(); return t; });   // what the page shows of it, read off the page
      await start(P, F.ann); say('Ann\'s page is up, with her list', !!(await inAs(P, F.ann, F.hid)) && same(await list(), annList)); say('the page draws it', /kept-by-ann/.test(await drawn()), await drawn()); say('Bea has no place on this phone yet', !(await onPhone(P, key)));
      await sleep(SETTLE); await hold(P, HOLD); await start(P, F.bea); const m = await moment(P, F, F.bea, 'nothing'); await hold(P, 0); say('the save fell into that moment, and it lasted', m.came && (m.still || HOLD < 800), m);
      const place = await onPhone(P, key); ok(R + ' in that moment her own list is kept under the right account', !/kept-by-ann/.test(place || ''), place);
      say('Bea\'s page is up', !!(await inAs(P, F.bea, F.beaHid))); await sleep(3000);
      const shown = await list(), page = await drawn(), rec = await record(F.bea);
      ok(R + ' Bea\'s page shows only her own list', !/kept-by-ann/.test(page), page); if (beaKeeps) ok(R + ' and all of it', page.includes(beaKeeps), page);
      ok(R + ' her list is her own, word for word', same(shown, beaList), shown); ok(R + ' so is her record', same(rec, beaList), rec); ok(R + ' and so is her place on the phone', !/kept-by-ann/.test((await onPhone(P, key)) || ''));
      await P.evaluate(() => { window.LL.signOut(); }); await until(() => P.evaluate(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv')), 20000);
      await start(P, F.ann); say('Ann\'s page is up again', !!(await inAs(P, F.ann, F.hid))); const back = await list();
      ok(R + ' at her next start Ann\'s list is complete, word for word', same(back, annList), back); ok(R + ' and so is her record', same(await record(F.ann), annList), await record(F.ann));
      await P.browserContext().close();
    };
    const N = async () => {
      if (!want('N')) return;
      const F = await people({ noFamily: true, apart: true, annKeeps: 'kept-by-ann' }), say = (n, c, x) => ok('(N: ' + n + ')', c, x), P = await open(), key = 'cubby-pregarch-' + F.ann;
      await P.evaluate(() => sessionStorage.setItem('cubby-join', '1')); await start(P, F.ann); // by an invite link that names nobody's address: no family is opened
      say('she is signed in, her list is there, and no family', !!(await until(() => P.evaluate((u) => (window.LL.auth.currentUser || {}).uid === u && (state.pregnancyArchive || []).length === 1 && !window.LL.hhUid, F.ann), 20000)));
      await P.evaluate(() => { state.pregnancyArchive.push({ id: 'new-one', note: 'new-one', endedAt: Date.now() }); persist(); });
      ok('N her list is kept on the phone under her own name', /new-one/.test((await onPhone(P, key)) || ''), await onPhone(P, key));
      const keys = await P.evaluate(() => Object.keys(localStorage).filter((k) => /^cubby-(outbox|pregarch)/.test(k))); ok('N and nothing under any other', keys.join() === key, keys);
      await P.browserContext().close();
    };
    const O = async () => {
      if (!want('O')) return;
      const F = await people({}), say = (n, c, x) => ok('(O: ' + n + ')', c, x), P = await open(), ctx = P.browserContext(); await start(P, F.ann); say('Ann\'s page is up', !!(await inAs(P, F.ann, F.hid)));
      const Q = await open(ctx); say('and in a second tab', !!(await inSecond(Q, F.ann, F.hid)), await flags(Q)); await sleep(SETTLE);
      await hold(P, HOLD); const going = moment(P, F, '', 'area'); await Q.evaluate(() => { window.LL.auth.signOut(); }); const m = await going; await hold(P, 0);
      say('the save fell into that moment, and it lasted', m.came && (m.still || HOLD < 800), m);
      await until(() => P.evaluate(() => !window.LL.hhUid && !!document.getElementById('llAuthOv')), 15000); await Q.close();
      // The page's own line to the server is still hers in that moment (the rules let nobody else write here), so it goes out at once, under her name.
      const all = () => readAll('households/' + F.hid + '/events'), once = async () => { const l = (await all()).filter((e) => e.notes === 'late-ann'); return l.length === 1 && l[0].authorId === F.ann && (await F.name()) === 'changed-by-ann'; };
      ok('O what she has just saved is on the server, under her name, once', !!(await until(once, 10000)), { events: await all(), name: await F.name() });
      const keys = await P.evaluate(() => Object.keys(localStorage).filter((k) => /^cubby-(outbox|pregarch)/.test(k))); ok('O and nowhere else', keys.every((k) => k.includes(F.ann)), keys);
      await start(P, F.ann); say('Ann\'s page is up again', !!(await inAs(P, F.ann, F.hid)));
      const e = await until(() => F.event('late-ann'), 15000); await sleep(3000); console.log('     |  ' + F.hid + ' O READ OUT: after her next start the entry is ' + (e ? 'there' : 'LOST') + ', the area ' + ((await F.name()) === 'changed-by-ann' ? 'there' : 'LOST')); ok('O and after her next start still once, and still hers', !!e && (await once()), { events: await all(), name: await F.name() });
      await ctx.close();
    };
    // Reminders are on, and the page brings its reminder list up to date in that moment (as it does when a dose is logged). R1: each in a family of her own. R2: both in one.
    // Bea has reminders on as well, on a phone of her own: her list, her choices and that phone's key are to be word for word what they were.
    const canon = (x) => Array.isArray(x) ? '[' + x.map(canon).join() + ']' : x && typeof x === 'object' ? '{' + Object.keys(x).sort().map((k) => JSON.stringify(k) + ':' + canon(x[k])).join() + '}' : JSON.stringify(x === undefined ? null : x);
    const hersNow = () => { const at = Date.now() + 5 * 36e5; return { enabled: true, quietStart: 22, quietEnd: 6, allow: { critical: true, feed: true, feature: false, marketing: false }, quietAllow: { critical: true }, tokens: { 'key-of-bea': { at: 1 } }, nextAt: at, due: [{ at, due: at + 18e5, cat: 'critical', title: 'beas-medicine soon', body: 'beas-medicine', tag: 'med-bea', medId: 'med-bea', babyId: 'b-of-bea', medName: 'beas-medicine' }] }; };
    const reminds = async (R, apart) => {
      if (!want(R)) return;
      const F = await people({ apart }), say = (n, c, x) => ok('(' + R + ': ' + n + ')', c, x), hers = hersNow(); await write('users/' + F.bea, { householdId: apart ? F.beaHid : F.hid, push: hers }); const P = await open(); await start(P, F.ann); say('Ann\'s page is up', !!(await inAs(P, F.ann, F.hid)));
      const due = async (u) => ((((await read('users/' + u)) || {}).push || {}).due || []), named = (l) => l.filter((d) => /anns-medicine/.test(JSON.stringify(d))).length;
      await P.evaluate((baby) => { pushCfg().enabled = true; state.meds.push({ id: 'med-ann', name: 'anns-medicine', dose: '5', unit: 'ml', babyId: baby, remind: true, active: true, pattern: { type: 'times', times: Array.from({ length: 24 }, (x, i) => String(i).padStart(2, '0') + ':00') } }); syncReminderIndex(); }, F.baby);
      say('her reminder list reaches her own record', !!(await until(async () => named(await due(F.ann)) > 0, 10000)), await due(F.ann)); say('and Bea\'s is her own', canon(((await read('users/' + F.bea)) || {}).push) === canon(hers));
      const annHad = canon(await due(F.ann));
      if (LAG) await P.emulateNetworkConditions({ download: -1, upload: -1, latency: LAG });
      await sleep(settle(R)); await hold(P, HOLD); await start(P, F.bea); const m = await moment(P, F, F.bea, 'remind'); await hold(P, 0);
      say('the reminder list was asked for in that moment, and it lasted', m.came && (m.still || HOLD < 800), m);
      ok(R + ' nothing is written to Bea\'s record in that moment', !m.sent.some((x) => x.includes('users/' + F.bea)), m.sent);
      const at = Date.now(), came = await until(async () => named(await due(F.bea)) > 0, 6000);
      ok(R + ' the reminders in Bea\'s record are her own', !came, (await due(F.bea)).slice(0, 2));
      say('Bea\'s page is up', !!(await inAs(P, F.bea, apart ? F.beaHid : F.hid)));
      await sleep(3000); const now = ((await read('users/' + F.bea)) || {}).push || {}, odd = Object.keys(Object.assign({}, now, hers)).filter((k) => canon(now[k]) !== canon(hers[k]));
      console.log('     |  ' + F.hid + ' ' + R + ' READ OUT: the reminders in Bea\'s record are her own: ' + (came ? 'NO' : 'yes') + '; what differs in it afterwards: ' + (odd.join(', ') || 'nothing') + '; Ann\'s own list ' + (canon(await due(F.ann)) === annHad ? 'as it was' : 'CHANGED'));
      ok(R + ' Bea\'s list, choices and key are word for word as they were', !odd.length, odd.map((k) => k + ': ' + canon(now[k]).slice(0, 160)));
      ok(R + ' and so is Ann\'s list', canon(await due(F.ann)) === annHad);
      if (came) { const gone = await until(async () => !named(await due(F.bea)), 45000); console.log('     |  ' + R + ' MEASURED: ' + (gone ? 'her own again after ' + Math.round((Date.now() - at) / 1000) + ' s' : 'not yet her own after ' + Math.round((Date.now() - at) / 1000) + ' s')); }
      await P.browserContext().close();
    };
    // The other three things the page writes about reminders, in that moment: this device's key, the choices, and Off. Bea has reminders on, on a phone of her own.
    const R3 = async () => {
      if (!want('R3')) return;
      const F = await people({ apart: true }), say = (n, c, x) => ok('(R3: ' + n + ')', c, x), hers = hersNow();
      await write('users/' + F.bea, { householdId: F.beaHid, push: hers });
      const P = await open(); await start(P, F.ann); say('Ann\'s page is up', !!(await inAs(P, F.ann, F.hid))); const push = async (u) => ((await read('users/' + u)) || {}).push || {};
      await P.evaluate(() => { pushCfg().quietStart = 20; return storePushToken('key-of-ann', true); }); const own = await push(F.ann); say('her key and her choices reach her own record', !!(own.tokens || {})['key-of-ann'] && own.quietStart === 20, own);
      await sleep(SETTLE); await hold(P, HOLD); await start(P, F.bea); const m = await moment(P, F, F.bea, 'push'); await hold(P, 0);
      say('all three were asked for in that moment, and it lasted', m.came && (m.still || HOLD < 800), m);
      ok('R3 nothing is written to Bea\'s record in that moment', !m.sent.some((x) => x.includes('users/' + F.bea)), m.sent);
      say('Bea\'s page is up', !!(await inAs(P, F.bea, F.beaHid))); await sleep(3000); const now = await push(F.bea), ann = await push(F.ann);
      ok('R3 Bea\'s reminders are word for word as she left them', canon(now) === canon(hers), now);
      ok('R3 and Ann\'s are as they were', ann.enabled === true && Object.keys(ann.tokens || {}).join() === 'key-of-ann', ann);
      await P.browserContext().close();
    };
    /* An answer about one person's access. Ann is in Cy's family (F.hid) until `out`; Bea has one of her own. What is asked on the page
       about it is answered only when let go (`free`), so that the page can change hands meanwhile. */
    const access = async (R) => {
      const F = await people({ apart: true }), say = (n, c, x) => ok('(' + R + ': ' + n + ')', c, x), P = await open(), cy = 'cy-' + F.hid, fam = await read('households/' + F.hid), at = 'households/' + F.hid;
      const cys = (withAnn) => write(at, Object.assign({}, fam, { ownerId: cy, members: Object.assign({ [cy]: 'owner' }, withAnn ? { [F.ann]: 'caregiver' } : {}), memberInfo: Object.assign({ [cy]: { name: 'Cy', relationship: 'Papa Bear', setupDone: true } }, withAnn ? fam.memberInfo : {}) }));
      const keeps = (hid, u) => Promise.all(['health', 'mood'].map((c) => write('households/' + hid + '/mhealth/' + u + '/cat/' + c, { ownerUid: u, category: c, data: { note: c + '-of-' + u }, sharedWith: [] })));
      const kept = async (hid, u) => (await readAll('households/' + hid + '/mhealth/' + u + '/cat')).map((d) => (d.data || {}).note).sort().join();
      await cys(true); await keeps(F.hid, F.ann); await keeps(F.beaHid, F.bea); await start(P, F.ann); say('Ann\'s page is up, in Cy\'s family', !!(await inAs(P, F.ann, F.hid))); await sleep(1500);
      // 'phone': what confirmAccessLost asks the phone about her own record. 'server': the family's own second answer, a refusal.
      const holdAnswer = (which) => P.evaluate((which, u, at) => { const D = firebase.firestore.DocumentReference.prototype, was = D.get; window.__asked = [];
        // Whether the note came up at all, for however short a time: signed in as somebody else, it takes itself down again, but the page behind it is emptied by then.
        window.__noted = []; new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach((n) => { if (n.id === 'll-access-lost') window.__noted.push('the note'); }))).observe(document.body, { childList: true });
        const wipe = window.widgetWipe; if (wipe) window.widgetWipe = function (why) { if (why === 'accessLost') window.__noted.push('the widget emptied'); return wipe.apply(this, arguments); };
        window.__let = () => { const l = window.__asked.splice(0); l.forEach((f) => f()); return l.length; };
        D.get = function (o) { const r = was.apply(this, arguments);
          if (which === 'phone' && this.path === 'users/' + u && o && o.source === 'cache' && /confirmAccessLost/.test(new Error().stack)) return new Promise((yes, no) => window.__asked.push(() => r.then(yes, no)));
          if (which === 'server' && this.path === at && !o) return new Promise((yes, no) => r.then(yes, (e) => window.__asked.push(() => no(e))));
          return r; };
        const Q = firebase.firestore.Query.prototype, list = Q.get;   // 'list': the server's list of Ann's own records, asked for before they are deleted
        if (which === 'list') Q.get = function (o) { const r = list.apply(this, arguments);
          return this.path === at + '/mhealth/' + u + '/cat' && o && o.source === 'server' ? new Promise((yes, no) => window.__asked.push(() => r.then(yes, no))) : r; }; }, which, F.ann, at);
      const asked = () => until(() => P.evaluate(() => window.__asked.length), 30000);
      const points = async (u) => { const r = (await read('users/' + u)) || {}; return { householdId: r.householdId || null, former: r.formerHouseholdIds || [] }; };
      const note = () => P.evaluate(() => { const o = document.getElementById('ll-access-lost'), row = document.getElementById('ll-al-rec-row'); return o ? { says: o.innerText.slice(0, 60), second: !!row && !row.hidden } : null; });
      const sheet = () => P.evaluate(() => { const s = document.getElementById('sheet'); return s && s.classList.contains('show') ? s.innerText.slice(0, 80) : ''; });
      const tap = (what) => P.evaluate((what) => { const b = what === 'yes' ? document.querySelector('#sheet.show .btn-primary') : document.getElementById(what); if (b) b.click(); return !!b; }, what);
      // Done in the moment when Bea is the one signed in and the page is still Ann's.
      const inIt = (act) => P.evaluate(async (F, act) => { const now = () => (window.LL.auth.currentUser || {}).uid === F.bea && window.LL.hhUid === F.ann, stop = Date.now() + 15000; while (!now() && Date.now() < stop) await new Promise((r) => setTimeout(r, 2));
        if (!now()) return { came: false }; let done; if (act === 'let') done = window.__let(); else { const b = act === 'yes' ? document.querySelector('#sheet.show .btn-primary') : document.getElementById(act); done = !!b; if (b) b.click(); }
        const t0 = performance.now(), asks = () => { const s = document.getElementById('sheet'); return !!s && s.classList.contains('show') && /pregnancy records/.test(s.innerText); }; await new Promise((r) => setTimeout(r, 300));
        const got = { came: true, done, asks: asks(), note: !!document.getElementById('ll-access-lost'), still: now() }; while (now() && performance.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 5)); got.ms = Math.round(performance.now() - t0); return got; }, { ann: F.ann, bea: F.bea }, act);
      return { F, say, P, cy, at, cys, kept, holdAnswer, asked, points, note, sheet, tap, inIt };
    };
    const late = async (R) => { // G, G1, G2, G4
      if (!want(R)) return;
      const { F, say, P, cys, kept, holdAnswer, asked, points, note, tap, inIt } = await access(R), before = await points(F.bea), hers = await kept(F.beaHid, F.bea); say('Bea\'s record names her own family', before.householdId === F.beaHid && !before.former.length && !!hers, { before, hers });
      if (R === 'G4') { P.__held = []; await P.evaluate((u) => { window.LL.db.collection('users').doc(u).update({ staged: 'on-its-way' }).catch(() => {}); }, F.ann); say('a change to Ann\'s record is on its way', !!(await until(() => P.__held.length, 10000))); }
      await holdAnswer(R === 'G2' ? 'server' : 'phone'); await cys(false); say('Ann is no longer in that family, and it is asked about', !!(await asked()));
      if (R === 'G4') { const l = P.__held; P.__held = null; l.forEach((rq) => rq.continue()); say('that change arrives', !!(await until(async () => ((await read('users/' + F.ann)) || {}).staged, 15000))); }
      const up = () => until(() => P.evaluate((u) => window.LL.hhUid === u && !document.getElementById('llAuthOv'), F.bea), 20000);
      if (R === 'G2') { await sleep(inCopy ? 1500 : 70000); await hold(P, HOLD); await start(P, F.bea); const m = await inIt('let'); await hold(P, 0); say('the answer came in that moment, and it lasted', m.came && m.done === 1 && (m.still || HOLD < 800), m); await up(); }
      else if (R === 'G1') { await start(P, F.bea); const m = await P.evaluate(async (F) => { const now = () => (window.LL.auth.currentUser || {}).uid === F.bea && !window.LL.hhUid, stop = Date.now() + 15000; while (!now() && Date.now() < stop) await new Promise((r) => setTimeout(r, 1)); return { came: now(), hid: window.LL.householdId || null, done: window.__let() }; }, { bea: F.bea });
        say('the answer came with Bea signed in and no family open yet', m.came && !m.hid && m.done === 1, m); await up(); }
      else { await start(P, F.bea); say('Bea\'s page is up, in her own family', !!(await inAs(P, F.bea, F.beaHid))); await sleep(1500); say('and only now does the answer come', (await P.evaluate(() => window.__let())) === 1); }
      await sleep(4000); const n = await note(); ok(R + ' nothing about Ann\'s family is said on Bea\'s page', !n, n);
      const noted = await P.evaluate(() => window.__noted); ok(R + ' not even for a moment', !!noted && !noted.length, noted);
      ok(R + ' nor is it covered', await P.evaluate(() => !document.getElementById('llAuthOv')), await P.evaluate(() => (document.getElementById('llAuthOv') || {}).innerText));
      if (n && n.second) { await tap('ll-al-rec'); await sleep(600); await tap('yes'); await sleep(2500); }   // whatever that page offers her is tapped
      ok(R + ' what Bea keeps in her own family is all there', (await kept(F.beaHid, F.bea)) === hers, await kept(F.beaHid, F.bea));
      const after = await points(F.bea); ok(R + ' Bea\'s record is as it was', JSON.stringify(after) === JSON.stringify(before), after);
      await P.reload({ waitUntil: 'domcontentloaded', timeout: 45000 }); ok(R + ' at her next start her own family opens', !!(await inAs(P, F.bea, F.beaHid)), await where(P));
      if (inCopy || OTHER) return P.browserContext().close();
      await P.evaluate(() => { window.LL.signOut(); }); say('she logs out', !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv')), 25000)));
      await start(P, F.ann); ok(R + ' and Ann is told at hers', !!(await until(async () => /no longer in this family/.test(((await note()) || {}).says || ''), 30000)), await where(P));
      const own = await until(async () => { const r = await points(F.ann); return r.householdId === null && r.former.join() === F.hid ? r : null; }, 10000); ok(R + ' and her record lets go of that family', !!own, await points(F.ann));
      say('no error on the page', !P.__errs.length, P.__errs); await P.browserContext().close();
    };
    const told = async (R) => { // G3, G3O, G3C: nobody else signs in
      if (!want(R)) return;
      const { F, say, P, at, cys, kept, points, note, sheet, tap } = await access(R), gone = async () => { if (R === 'G3C') { const r = await fetch(DOCS + at, { method: 'DELETE', headers: ADMIN }); if (!r.ok) throw new Error('admin delete ' + r.status); } else await cys(false); };
      if (R === 'G3O') { await P.setOfflineMode(true); await sleep(1000); await gone(); await sleep(6000); say('nothing is said while she is offline', !(await note())); await P.setOfflineMode(false); } else await gone();
      ok(R + ' she is told', !!(await until(async () => /no longer in this family/.test(((await note()) || {}).says || ''), 90000)), await where(P));
      const own = await until(async () => { const r = await points(F.ann); return r.householdId === null && r.former.join() === F.hid ? r : null; }, 15000); ok(R + ' her record lets go of the family, and remembers it', !!own, await points(F.ann));
      if (!own) return P.browserContext().close();
      if (R === 'G3') { ok('G3 the second button is there', !!(await until(async () => ((await note()) || {}).second, 10000)), await note()); await tap('ll-al-rec'); ok('G3 it asks first', !!(await until(async () => /Delete your pregnancy records/.test(await sheet()), 5000)), await sheet());
        await tap('yes'); ok('G3 and then her own records there are gone', !!(await until(async () => (await kept(F.hid, F.ann)) === '', 10000)), await kept(F.hid, F.ann)); }
      await tap('ll-al-btn'); ok(R + ' Back to sign in signs her out, and the note goes', !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv') && !document.getElementById('ll-access-lost')), 25000)), await where(P));
      say('no error on the page', !P.__errs.length, P.__errs); await P.browserContext().close();
    };
    const taps = async (R) => { // G5, G6, G7, G8
      if (!want(R)) return;
      const { F, say, P, cys, kept, holdAnswer, asked, note, sheet, tap, inIt } = await access(R), hers = await kept(F.hid, F.ann), beas = await kept(F.beaHid, F.bea); await cys(false);
      say('Ann\'s own note is up, with both buttons', !!(await until(async () => ((await note()) || {}).second, 40000)), await note()); await sleep(1500);
      if (R === 'G6' || R === 'G8') { if (R === 'G8') await holdAnswer('list'); await tap('ll-al-rec'); say('and its question is open', !!(await until(async () => /Delete your pregnancy records/.test(await sheet()), 5000)), await sheet()); }
      if (R === 'G8') { await tap('yes'); say('Ann taps Delete, and its answer is on its way', !!(await asked())); await start(P, F.bea); ok('G8 Bea is signed in, and her page comes up', !!(await inAs(P, F.bea, F.beaHid)), await where(P)); await sleep(1500);
        const said = await P.evaluate(async () => { const seen = [], t = () => { const e = document.getElementById('toast'); return e && e.classList.contains('show') ? e.innerText.trim() : ''; }, was = t(), n = window.__let(), stop = Date.now() + 4000; while (Date.now() < stop) { const x = t(); if (x && x !== was && !seen.includes(x)) seen.push(x); await new Promise((r) => setTimeout(r, 20)); } return { n, was, seen }; });
        say('and only now does it come', said.n === 1, said); ok('G8 nothing is said about it on Bea\'s page', !said.seen.length, said); ok('G8 what Bea keeps in her own family is all there', !!beas && (await kept(F.beaHid, F.bea)) === beas, await kept(F.beaHid, F.bea));
        say('no error on the page', !P.__errs.length, P.__errs); return P.browserContext().close(); }
      await hold(P, HOLD); await start(P, F.bea); const m = await inIt({ G5: 'll-al-rec', G6: 'yes', G7: 'll-al-btn' }[R]); await hold(P, 0); say('the tap fell into that moment, and it lasted', m.came && m.done && (R === 'G7' || m.still || HOLD < 800), m);
      if (R === 'G5') ok('G5 nothing is asked', !m.asks, m); ok(R + ' the note goes', !m.note, m);
      ok(R + ' Bea is signed in, and her page comes up', !!(await inAs(P, F.bea, F.beaHid)), await where(P)); await sleep(2000);
      ok(R + ' nothing of Ann\'s is deleted', !!hers && (await kept(F.hid, F.ann)) === hers, await kept(F.hid, F.ann)); ok(R + ' and nothing is said on Bea\'s page', !(await note()) && !(await sheet()), { note: await note(), sheet: await sheet() });
      say('no error on the page', !P.__errs.length, P.__errs); await P.browserContext().close();
    };
    const lanes = [[() => late('G'), () => late('G1'), () => told('G3'), () => told('G3C')], [() => late('G2')], [() => late('G4'), () => taps('G5'), () => taps('G6')], [() => told('G3O'), () => taps('G7'), () => taps('G8')], [() => together('E', 'nothing'), () => together('C', 'area')], [() => together('H', 'hidden'), N, A, () => photo('P', 'in')], [() => keeps('K1'), () => keeps('K2', 'kept-by-bea'), Full], [O, T], [() => photo('Q', 'before')], [() => photo('P2', 'in', { quiet: true })], [() => photo('Q2', 'before', { quiet: true })], [() => photo('S', 'in', { quiet: true, out: true, lag: 200 })], [() => photo('Q3', 'late'), () => photo('Q4', 'late', { apart: true })], [() => reminds('R1', true)], [() => reminds('R2', false), R3]];
    if (TIMES) { // begun 4 s apart, so that no two switches fall together
      for (const f of [() => reminds('R1', true), () => reminds('R2', false), O, () => photo('P2', 'in', { quiet: true }), () => photo('Q2', 'before', { quiet: true }), () => photo('Q3', 'late'), () => photo('Q4', 'late', { apart: true }), () => photo('S', 'in', { quiet: true, out: true, lag: 200 })]) await Promise.all(Array.from({ length: TIMES }, async (x, i) => { await sleep(i * 4000); try { await f(); } catch (e) { ok('a row finished without throwing', false, String(e && e.stack).slice(0, 500)); } }));
      for (const R of ['P2', 'Q2', 'Q3', 'Q4', 'S']) { const l = tries.filter((x) => x.R === R), n = (g) => l.filter(g).length + ' of ' + l.length; if (l.length) console.log('  ' + R + ' MEASURED, lag ' + (LAG === null ? 'its own' : LAG) + ' ms: in the moment ' + n((x) => x.came) + '; entry kept once as Ann\'s ' + n((x) => x.entry === 1 && x.by === 'ann') + '; photo kept and named by it ' + n((x) => x.there) + '; an entry of hers in Bea\'s family ' + n((x) => x.inBeas > 0) + '; a photo in Bea\'s name ' + n((x) => /bea/.test(R === 'P2' ? x.photos.replace('bea', '') : x.photos)) + '; moment, ms: ' + l.map((x) => x.ms).join(' ')); }
      return;
    }
    await Promise.all(lanes.map(async (l) => { for (const f of l) { try { await f(); } catch (e) { ok('a row finished without throwing', false, String(e && e.stack).slice(0, 500)); } } }));
  };

  try {
    await run(OTHER ? GRADED : null);
    ok('(every page ran the store under test, ' + blob(GRADED) + ')', ran.size === 1 && ran.has(blob(GRADED)), [...ran]);
    if (SELF_TEST) {
      const INDEX = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
      const cut = (a, b, file) => { file = file || STORE; if (file.split(a).length !== 2) throw new Error('a broken copy no longer finds its line: ' + a.slice(0, 80)); return file.replace(a, () => b); };
      const all = (a, n) => { const p = STORE.split(a); if (p.length !== n + 1) throw new Error('a broken copy finds its line ' + (p.length - 1) + ' times: ' + a); return p.join(''); };
      const COPIES = [
        ['the place for what waits, without holder()', cut('    var uid = holder();\n', "    var uid = (auth.currentUser || {}).uid || '';\n"), ['E', 'C', 'A', 'T']],
        ['the place for her own list, without holder()', cut('savePregArchiveCache(holder());', "savePregArchiveCache((auth.currentUser || {}).uid || '');"), ['K1', 'K2']],
        ['pushNow, without its look at whose page it is', cut('    if (auth.currentUser && auth.currentUser.uid !== holder()) return;\n', ''), ['C', 'F']],
        ['a page going to the background, without that look', cut('if (pushTimer && auth.currentUser && auth.currentUser.uid !== holder()) noteOwed();', 'if (false) noteOwed();'), ['H']],
        ['a photo save, without that look', cut("    if (!auth.currentUser || auth.currentUser.uid !== uidNow) return { status: 'failed', reason: 'signed-in-over' };\n", ''), ['P']],
        ['a photo save, looking only for somebody else', cut('if (!auth.currentUser || auth.currentUser.uid !== uidNow) return', 'if (auth.currentUser && auth.currentUser.uid !== uidNow) return'), ['S']],
        ['a photo\'s answer, whosever page it is by then', all("      if (stale()) return { status: 'stale' };\n", 3), ['Q3', 'Q4']],
        ['a photo\'s answer, judged by who is signed in', cut('(holder() || null) !== uidNow; };', '((auth.currentUser || {}).uid || null) !== uidNow; };'), ['Q']],
        ['an entry\'s author, by who is signed in', null, ['P', 'Q'], cut('(L.hhUid||(L.auth', '((L.auth', INDEX)],
      ];
      COPIES.push(['the note, without its look at whose page it is', cut('    if (!theirPage(u, ref)) return;   // here, so that it holds for everyone who asks for the note\n', ''), ['G', 'G1', 'G2']],
        ['that look, by who is signed in alone', cut('ref === hhRef && sameAccount(u) && holder() === u.uid; }', 'ref === hhRef && sameAccount(u); }'), ['G2']],
        ['the wait for an answer, without that look', cut('        if (!theirPage(u, ref)) return;   // nor is anybody else\'s page covered while the answer is waited for\n', ''), ['G4']],
        ['the note, for nobody', cut('function theirPage(u, ref) { return ', 'function theirPage(u, ref) { return false && '), ['G3', 'G3O', 'G3C']],
        ['its second button, without that look', cut('        if (!theirPage(u, ref)) return away();   // the note was', '        // the note was'), ['G5']],
        ['the answer to its question, without that look', cut('            if (!theirPage(u, ref)) return away();   // and at the answer\n', ''), ['G6']],
        ['what is said after the deletion, without its look', cut('              if (!theirPage(u, ref)) return;   // the page is somebody else\'s by now: nothing is said there\n', '', cut('              if (!theirPage(u, ref)) return;   // nor that it did not work\n', '')), ['G8']],
        ['Back to sign in, without its look', cut('if (u && auth.currentUser && !sameAccount(u)) return endNote(null);', ''), ['G7']]);
      COPIES.push(['the page is not told whose it is', cut('  window.LL.holder = holder;', '  '), ['R1', 'R2', 'R3']],
        ['the reminder list, without pageTaken()', STORE, ['R1', 'R2'], cut("if(!(window.LL&&LL.db&&myUid())||pageTaken()) return;", "if(!(window.LL&&LL.db&&myUid())) return;", INDEX)],
        ['this device\'s key, without pageTaken()', STORE, ['R3'], cut("if(!tok||pageTaken()) return false;", "if(!tok) return false;", INDEX)],
        ['the choices, without pageTaken()', STORE, ['R3'], cut("  if(pageTaken()) return false;\n", "", INDEX)],
        ['Off, without pageTaken()', STORE, ['R3'], cut("if(window.LL&&LL.db&&uid&&!pageTaken()){", "if(window.LL&&LL.db&&uid){", INDEX)]);
      for (const [n, store, rows, html] of COPIES) {
        if (!rows.some(inPart)) continue;
        const p0 = pass, f0 = fail; inCopy = true; red = []; await run(store, rows, html); inCopy = false; pass = p0; fail = f0;
        ok('broken copy, ' + n + ': ' + rows.join(' and ') + ' red', rows.every((r) => red.some((x) => x.startsWith(r + ' '))) && !red.some((r) => r[0] === '(' || /without throwing/.test(r)), red);
      }
    }
  } catch (e) { ok('the run finished without throwing', false, String(e && e.stack).slice(0, 500)); }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'ACCOUNT-SWITCH-SAVE: FAIL' : 'ACCOUNT-SWITCH-SAVE: PASS'));
  process.exit(fail ? 1 : 0);
})();
