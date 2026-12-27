/* A pregnancy photo is saved privately or not at all (05, Dec 2026).
 *
 * The REAL app/store-firebase.js and app/index.html against the Firestore + Auth emulators and the real rules.
 * Her bump and scan photos live in households/{hid}/pregnancy/{her uid}/photos, which only she (and anyone she
 * shares her journey with) may read. That is the one place a pregnancy photo is written, and "Moment saved" is said
 * only once it is there or safely queued on this phone. Here a watcher lists the circle's photos every 50 ms for the whole run: a pregnancy
 * photo that appears there at ANY point is a failure, even if something later moves it away.
 *
 *   N  a normal save from the moment sheet: one private copy, nothing in the circle's photos, the moment linked; a
 *      caregiver in her family is refused the private copy and can read an ordinary circle photo (so the same read
 *      does find what it is allowed to)
 *   R  her private write is refused: nothing in the circle's photos, no moment linked, no "saved", the sheet and its
 *      photo still there; a second tap once it is allowed makes one private copy and one moment
 *   O  a photo too big to store: nowhere on the server, not linked, the draft kept
 *   T  no connection: the save is queued on the phone and says so; the page is closed and opened again online, and
 *      the queued photo arrives privately (the moment's own arrival after a quick close: pull request 118)
 *   S  she signs out while her save is still out and someone else signs in on that page: the late answer links
 *      nothing to anyone, and nothing reaches either family's circle photos
 *   M  a photo an older build left in the circle's photos: moved only once the server shows the private copy, byte
 *      for byte; one the family's shared record also uses stays where it is and is named for review
 *   B  an ordinary baby photo still goes to the circle's photos, as it should
 *   X  a phone holds someone else's moments in its archive (a born pregnancy copies them there, with her as owner):
 *      it does not move them, so she never loses them; its own still move. A loss's kept memories name no owner: the
 *      photos this person added move, a moment's and a card's; the ones someone else added stay
 *   P  another pregnancy is up by the time the save answers, on a phone that loaded it (no id is saved): nothing is
 *      linked into it, she is told, and the sheet keeps her words and photo. The same one, loaded again: it links
 *   W  while a save is out the sheet's button says so and nothing on it can be changed; a late answer closes only
 *      its own sheet; after a refused one, Back brings the sheet with a button that works
 *
 *   C  a scrapbook card that has a photo, and the new one is refused: the card, its old photo and its words stay, the
 *      sheet is still there and nothing says saved; the next tap saves the new one and only then does the old one go
 *   G  "New photo together" on a keepsake that has a photo, and the new one is refused: the same as C
 *   K  a photo for an entry is still out when she signs out and someone else signs in: nothing of it is written into
 *      that family (and every photo save in the app goes through one of the two helpers that stop there); the same
 *      for a monthly photo, a photo, a card and a poster on their way to the album: no sheet or editor of hers is up
 *      for the next person, before the save has answered or after
 *   E  the server refuses an entry's photo: the entry is logged and on the server, names no photo, and one line says so;
 *      a photo for the album refused or too big says it did not save, and nothing about this device
 *
 * --self-test then serves MUTANTS (below), each one guard out of the served app; the rows named must go red.
 * --part=1/3 takes every third of them; MUT=M9,M18 only those.
 *
 *   node test/preg-photo-private-emulator.test.js [--self-test]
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
const EXEC_PROJECT = 'demo-cubby-pregphoto';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-pregphoto';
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

/* MUTANTS (--self-test). Each takes one guard out of the app the browser is served (the checkout's files stay as
   they are) and runs only its sections; each row in `red` must FAIL. An edit that no longer applies fails too. */
const MUTANTS = [
  { id: 'M1', what: 'a refused private write falls back to the circle\'s photos', sections: ['R'], file: 'store', red: ['R nothing of hers ever reached the circle\'s photos'],
    edits: [["        if (stale()) return { status: 'stale' };\n        console.warn('preg photo set', e);",
      "        if (e && e.code === 'permission-denied') { try { await photosRef.doc(String(id)).set({ data: dataUrl, authorId: uidNow }); return { status: 'saved' }; } catch (e3) {} }\n        if (stale()) return { status: 'stale' };\n        console.warn('preg photo set', e);"]] },
  { id: 'M2', what: 'the moment is linked whatever the save said', sections: ['R'], file: 'index', red: ['R no moment was linked to a photo that did not save'],
    edits: [["  if(!pregPhotoSaved(r)){ toast(pregPhotoSaveToast(r)); return; }\n  state.pregnancy.moments.push(", "  state.pregnancy.moments.push("]] },
  { id: 'M3', what: 'the migration retires the circle copy without reading the private one back', sections: ['M'], file: 'store', red: ['M an unconfirmed private copy leaves the circle copy in place'],
    edits: [["          if (!back.exists || back.get('data') !== bytes) { console.warn('preg photo migrate: private copy not confirmed', id); continue; }\n", '']] },
  { id: 'M4', what: 'the migration moves a photo the shared record also uses', sections: ['M'], file: 'store', red: ['M a photo the shared record also uses stays in the circle\'s photos'],
    edits: [["          if (usedOutsidePregnancy(id)) { review[id] = 'used-outside-pregnancy'; continue; }\n", '']] },
  { id: 'M5', what: 'the moment is linked before the save has answered', sections: ['S'], file: 'index', red: ['S the late answer links nothing into her journey'],
    edits: [["  const r=await savePregPhotoDraft(d);\n  if(r.status==='stale'", "  state.pregnancy.moments.push({id:uid(), photoId:(d.photoId=d.photoId||uid()), week, note:'', at:now()}); persist();\n  const r=await savePregPhotoDraft(d);\n  if(r.status==='stale'"]] },
  { id: 'M7', what: 'the migration moves photos of entries that are someone else\'s', sections: ['X'], file: 'store', red: ['X her moments in his archive stay in the circle\'s photos'],
    edits: [["(a.ownerUid && a.ownerUid !== uidNow)", "false"]] },
  { id: 'M14', what: 'the move does not wait for older entries', sections: ['M'], file: 'store', red: ['M while older entries are still loading nothing moves'],
    edits: [["if (!booted || window.cubbyHistoryPending || hhFromCache) return;", "if (!booted || hhFromCache) return;"]] },
  { id: 'M15', what: 'a scrapbook card takes the new photo whatever the save said', sections: ['C'], file: 'index', red: ['C the card still names its old photo', 'C and the old photo is still on the server'],
    edits: [["    if(!pregPhotoSaved(photoSave)){", "    if(isPreg && !pregPhotoSaved(photoSave)){"]] },
  { id: 'M16', what: 'the move trusts the phone\'s own copy of the record', sections: ['M'], file: 'store', red: ['M while the record is only this phone\'s copy nothing moves'],
    edits: [["window.cubbyHistoryPending || hhFromCache) return;", "window.cubbyHistoryPending) return;"], ["circle !== photosRef || hhFromCache", "circle !== photosRef"]] },
  { id: 'M17', what: 'a refused one is tried again and again', sections: ['M'], file: 'store', red: ['M a refused one is tried once'],
    edits: [["if (e && e.code === 'permission-denied') review[id] = 'refused';", ""]] },
  { id: 'M20', what: 'a keepsake takes the new photo whatever the save said', sections: ['G'], file: 'index', red: ['G the keepsake still names its old photo', 'G and the old photo is still on the server'],
    edits: [["  // Not saved: the entry keeps the photo it has (\"New photo together\" replaces one), and the sheet is there for another try.\n  if(!pregPhotoSaved(r)){ toast(pregPhotoSaveToast(r)); return; }", ""]] },
  { id: 'M18', what: 'a photo save carries on into the next family', sections: ['K'], file: 'index', red: ['K nothing of Kit\'s is written into Lou\'s family'],
    edits: [["if(r.status==='stale'){ if(myUid()===me) toast(pregPhotoSaveToast({})); return; } // the entry stops here", ""]] },
  { id: 'M22', what: 'a monthly photo that did not save comes back whoever is up', sections: ['K'], file: 'index', red: ['K a monthly photo: nor after its save has answered'],
    edits: [["if(myUid()===me&&(state.babies||[]).some(b=>b.id===baby)) frameMonthly(", "frameMonthly("]] },
  { id: 'M23', what: 'the album\'s editor stays open for the next person', sections: ['K'], file: 'index', red: ['K a photo: nothing of hers is up once the next one is in'],
    edits: [["  photoEditor=null; prepState=null;", "  prepState=null;"]] },
  { id: 'M21', what: 'the photo store says something of its own', sections: ['E'], file: 'store', red: ['E one line says so, and nothing about this device'],
    edits: [["      console.warn('photo set', e);\n", "      console.warn('photo set', e); window.toast('That photo is on this device.');\n"]] },
  { id: 'M19', what: 'an old born record without an owner counts as a loss\'s', sections: ['X'], file: 'store', red: ['X a photo of an old record that names no owner stays'],
    edits: [["(a.loss && circlePhotoAuthor[m.photoId] === uidNow)", "circlePhotoAuthor[m.photoId] === uidNow"]] },
  { id: 'M8', what: 'a loss\'s photos move whoever added them', sections: ['X'], file: 'store', red: ['X a kept memory someone else added stays in the circle\'s photos'],
    edits: [["(a.ownerUid || (a.loss && circlePhotoAuthor[m.photoId] === uidNow))", "true"]] },
  { id: 'M9', what: 'pregnancies are told apart by an id that is not saved', sections: ['P'], file: 'index', red: ['P nothing is linked into the other pregnancy'],
    edits: [["return p?[p.ownerUid,p.createdAt].join():null;", "return p?String(p.id):null;"]] },
  { id: 'M10', what: 'another pregnancy is up and nothing is said', sections: ['P'], file: 'index', red: ['P she is told it did not save'],
    edits: [["{ if(myUid()===me) toast(pregPhotoSaveToast({})); return; } // another account or journey is up now", "return;"]] },
  { id: 'M11', what: 'no connection waits as long as a slow one', sections: ['T'], file: 'store', red: ['T it answers at once'],
    edits: [["if (navigator.onLine === false && window.LL.fsPersist) ref.get(", "if (false) ref.get("]] },
  { id: 'M12', what: 'a late answer closes whatever is on screen', sections: ['W'], file: 'index', red: ['W the sheet she opened since is still up'],
    edits: [["const up=momentDraft===d&&saveSheetIsUp('saveMoment()');", "const up=true;"]] },
  { id: 'M13', what: 'the sheet does not show a save is out', sections: ['W'], file: 'index', red: ['W while it is out the button says so', 'W and the photo cannot be changed'],
    edits: [["if(on===b.disabled) return;", "return;"]] },
  { id: 'M6', what: 'a photo too big to store is linked anyway', sections: ['O'], file: 'index', red: ['O nothing was linked'],
    edits: [["  if(!pregPhotoSaved(r)){ toast(pregPhotoSaveToast(r)); return; }\n  state.pregnancy.moments.push(", "  state.pregnancy.moments.push("]] }
];

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.PREG_PHOTO_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-pregphoto-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { PREG_PHOTO_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(firebaseBin, [
      'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}${process.argv.slice(2).map((a) => ' ' + a).join('')}`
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
/* A row that says something does NOT happen looks for it all the while, `ms` long. A broken copy that has to turn that
   very row red gets 15 s: on a slow machine the wrong thing comes later, and the row must not be over before it. */
let aimed = [];
const never = async (row, wrong, ms, extra) => ok(row, !(await until(wrong, aimed.indexOf(row) >= 0 ? 15000 : ms)), extra && await extra());
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  while (Date.now() < stop) {
    try { v = await fn(); } catch (e) { if (!/Execution context was destroyed|Cannot find context|navigated/.test(String(e && e.message))) throw e; v = null; }
    if (v) return v; await sleep(120);
  }
  return v;
}

/* Staged faults, installed before any script runs. They change only what one kind of write or read answers:
   __refusePriv refuses every write to a pregnancy photos path as the rules would (permission-denied); __holdPriv
   holds each one until the test releases it (__refuseHeld: refused then); __privReadBackMissing makes a read of one look empty. */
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
    const isPriv = (r) => /\\/pregnancy\\/[^/]+\\/photos\\/[^/]+$/.test(String((r && r.path) || ''));
    const isCircle = (r) => /^households\\/[^/]+\\/photos\\/[^/]+$/.test(String((r && r.path) || ''));
    const denied = () => Object.assign(new Error('staged: permission-denied'), { code: 'permission-denied' });
    const del0 = F.DocumentReference.prototype.delete;
    F.DocumentReference.prototype.delete = function () {
      if (isCircle(this) && window.__refuseCircleDel) { window.__circleDels = (window.__circleDels || 0) + 1; return Promise.reject(denied()); }
      return del0.apply(this, arguments);
    };
    // The household listeners that watch where a copy came from: __hhSay(true) tells them it is only the phone's own.
    const watchers = [], snap0 = F.DocumentReference.prototype.onSnapshot;
    F.DocumentReference.prototype.onSnapshot = function (o, next, err) {
      if (!/^households\\/[^/]+$/.test(this.path) || !o || !o.includeMetadataChanges) return snap0.apply(this, arguments);
      const w = { next, last: null }; watchers.push(w);
      return snap0.call(this, o, (s) => { w.last = s; w.say(); }, err, w.say = () => { const s = w.last; if (s) next(window.__hhCached ? new Proxy(s, { get: (t, k) => k === 'metadata' ? { fromCache: true, hasPendingWrites: false } : typeof t[k] === 'function' ? t[k].bind(t) : t[k] }) : s); });
    };
    window.__hhSay = (cached) => { window.__hhCached = cached; watchers.forEach((w) => w.say()); };
    const set0 = F.DocumentReference.prototype.set;
    F.DocumentReference.prototype.set = function () {
      const self = this, a = arguments;
      if (isPriv(this)) {
        window.__privWrites = (window.__privWrites || 0) + 1;
        if (window.__refusePriv) return Promise.reject(Object.assign(new Error('staged: permission-denied'), { code: 'permission-denied' }));
        if (window.__holdPriv) return new Promise((res, rej) => { (window.__heldPriv = window.__heldPriv || []).push(() => (window.__refuseHeld ? Promise.reject(Object.assign(new Error('staged: permission-denied'), { code: 'permission-denied' })) : set0.apply(self, a)).then(res, rej)); });
      }
      if (isCircle(this)) {
        if (window.__refuseCircle) return Promise.reject(denied());
        if (window.__holdCircle) return new Promise((res, rej) => { (window.__heldCircle = window.__heldCircle || []).push(() => set0.apply(self, a).then(res, rej)); });
      }
      return set0.apply(this, arguments);
    };
    const get0 = F.DocumentReference.prototype.get;
    F.DocumentReference.prototype.get = function () {
      if (isPriv(this) && window.__privReadBackMissing) return get0.apply(this, arguments).then(() => ({ exists: false, get: () => undefined, data: () => undefined }));
      return get0.apply(this, arguments);
    };
    window.__faultsReady = true;
  }, 5);
})();`;

/* A tiny real PNG, and one too big for a Firestore document. */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const HUGE = 'data:image/jpeg;base64,' + '/9j/'.padEnd(1000000, 'A');

/* ---------- inner phase ---------- */
(async () => {
  console.log('\na pregnancy photo is saved privately or not at all; real client, real rules\n');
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

  /* Every family's circle photos, listed every 50 ms for the whole run: whatever ever appears there is kept. */
  const watched = new Set(), seen = {};
  let watching = true;
  (async () => {
    while (watching) {
      for (const hid of Array.from(watched)) {
        for (const id of await adminIds('households/' + hid + '/photos')) seen[hid + '/' + id] = 1;
      }
      await sleep(50);
    }
  })();
  const everInCircle = (hid, id) => !!seen[hid + '/' + id];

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
      const email = `${who}${++n}.${tag}@pregphoto.test`;
      const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
        { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
      if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
      return { email, uid: made.localId };
    };
    const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
    const tokenOf = async (email) => (await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }) }).then((r) => r.json())).idToken;
    const readAs = async (email, p) => (await fetch(FS_DOCS + p, { headers: { authorization: 'Bearer ' + (await tokenOf(email)) } })).status;

    /* Entries have documents of their own, beside the family's record. */
    const entriesOf = async (hid) => JSON.stringify(await Promise.all((await adminIds('households/' + hid + '/events')).map((id) => adminGet('households/' + hid + '/events/' + id))));

    /* She signs in, her family boots, and she is expecting: a journey of her own the server has seen. */
    const mother = async (who) => {
      const acct = await makeAccount(who);
      const P = await openPhone();
      await signIn(P, acct.email);
      ok('(' + who + ' boots into a family of her own)', await booted(P));
      const hid = await P.evaluate(() => window.LL.householdId);
      watched.add(hid);
      await P.evaluate((u, D) => {
        try { closeSheet(); } catch (e) {}
        state.pregnancy = { id: 'j-' + u.slice(0, 6), ownerUid: u, stage: 'expecting', dueDate: Date.now() + 120 * D, lmp: Date.now() - 160 * D,
          cycleLen: 28, appts: [], moments: [], createdAt: Date.now() };
        persist();
      }, acct.uid, DAY);
      const jPath = 'households/' + hid + '/pregnancy/' + acct.uid;
      ok('(' + who + '\'s journey reached the server)', !!(await until(() => adminGet(jPath), 15000)));
      ok('(and this phone counts her as its owner)', !!(await until(() => P.evaluate(() => !!(window.LL.pregIsOwner && window.LL.pregIsOwner())), 15000)));
      return Object.assign(acct, { P, hid, jPath, privPath: jPath + '/photos' });
    };
    // She adds a moment the way the app has her do it: the sheet, a photo, Save. Resolves once the tap has settled.
    const addMoment = (P, data, note) => P.evaluate(async (d, nt) => {
      try { closeSheet(); } catch (e) {}
      momentDraft = { photoData: d, week: 12, note: nt };
      renderAddMoment();
      const b = document.querySelector('#sheet button[onclick="saveMoment()"]');
      if (!b) return 'no button';
      await saveMoment();
      return 'tapped';
    }, data, note);
    const view = (P) => P.evaluate(() => ({
      moments: ((state.pregnancy || {}).moments || []).map((m) => ({ photoId: m.photoId, note: m.note })),
      draft: !!(typeof momentDraft !== 'undefined' && momentDraft && momentDraft.photoData),
      draftId: (typeof momentDraft !== 'undefined' && momentDraft && momentDraft.photoId) || null,
      sheetUp: !!document.querySelector('#sheet button[onclick="saveMoment()"]'),
      toast: ((document.getElementById('toast') || {}).textContent || '').trim()
    }));
    /* The journey doc holds her pregnancy under `data` (syncPregJourney); read back as the server holds it. */
    const serverMoments = async (m) => {
      const d = ((await adminGet(m.jPath)) || {}).data;
      const o = typeof d === 'string' ? JSON.parse(d) : (d || {});
      return o.moments || [];
    };
    const quietToast = (P) => P.evaluate(() => { const t = document.getElementById('toast'); if (t) t.textContent = ''; });

    if (want('N') || want('B')) {
      console.log('\nN  a normal save, and who can read it');
      const ann = await mother('ann');
      await quietToast(ann.P);
      ok('N (the sheet saved)', (await addMoment(ann.P, PNG, 'twelve weeks')) === 'tapped');
      const v = await view(ann.P);
      const pid = (v.moments[0] || {}).photoId;
      ok('N the moment is linked to its photo', v.moments.length === 1 && !!pid, v);
      ok('N her private copy is on the server', !!(await until(async () => ((await adminGet(ann.privPath + '/' + pid)) || {}).data === PNG, 10000)));
      ok('N and the screen says it is saved', /Moment saved/.test(v.toast), v.toast);
      ok('N the server\'s journey holds the moment, linked to that photo', !!(await until(async () => { const m = await serverMoments(ann); return m.length === 1 && m[0].photoId === pid; }, 10000)));
      await sleep(1500);
      ok('N nothing of hers ever reached the circle\'s photos', !everInCircle(ann.hid, pid) && (await adminIds('households/' + ann.hid + '/photos')).length === 0);
      const cg = await makeAccount('cara');
      ok('(a caregiver joins her family)', await adminAddMember(ann.hid, cg.uid, 'caregiver'));
      ok('N the caregiver is refused her private copy', (await readAs(cg.email, ann.privPath + '/' + pid)) === 403);
      ok('N she reads her own', (await readAs(ann.email, ann.privPath + '/' + pid)) === 200);
      if (want('B')) {
        console.log('\nB  an ordinary baby photo still goes to the circle');
        const r = await ann.P.evaluate((d) => PhotoStore.set('baby-ph-1', d), PNG2);
        ok('B the save says saved', r && r.status === 'saved', r);
        ok('B it is in the circle\'s photos', !!(await adminGet('households/' + ann.hid + '/photos/baby-ph-1')));
        ok('B and the caregiver can read that one (the read that was refused above finds what it may)', (await readAs(cg.email, 'households/' + ann.hid + '/photos/baby-ph-1')) === 200);
      }
      await ann.P.browserContext().close();
    }

    if (want('R')) {
      console.log('\nR  her private write is refused');
      const bea = await mother('bea');
      await bea.P.evaluate(() => { window.__refusePriv = true; });
      await quietToast(bea.P);
      ok('R (the sheet saved)', (await addMoment(bea.P, PNG, 'scan')) === 'tapped');
      await sleep(2500); // a fallback, or a migration, would have run by now
      const v = await view(bea.P);
      ok('R (the private write was tried and refused)', await bea.P.evaluate(() => (window.__privWrites || 0) >= 1));
      ok('R nothing of hers ever reached the circle\'s photos', Object.keys(seen).filter((k) => k.indexOf(bea.hid + '/') === 0).length === 0, Object.keys(seen));
      ok('R no moment was linked to a photo that did not save', v.moments.length === 0 && (await serverMoments(bea)).length === 0, v);
      ok('R the screen does not say it saved', !/saved/i.test(v.toast), v.toast);
      ok('R the sheet and its photo are still there for another try', v.sheetUp && v.draft, v);
      await bea.P.evaluate(() => { window.__refusePriv = false; });
      await bea.P.evaluate(async () => { await saveMoment(); });
      await bea.P.evaluate(async () => { await saveMoment(); }); // a second tap after it saved is no second photo
      const v2 = await view(bea.P);
      const ids = await until(async () => { const x = await adminIds(bea.privPath); return x.length ? x : null; }, 10000) || [];
      ok('R the retry makes one private copy', ids.length === 1, ids);
      ok('R and one moment, linked to it', v2.moments.length === 1 && v2.moments[0].photoId === ids[0], v2);
      ok('R and the server\'s journey holds that one moment', !!(await until(async () => { const m = await serverMoments(bea); return m.length === 1 && m[0].photoId === ids[0]; }, 10000)));
      await sleep(800);
      ok('R and still nothing in the circle\'s photos', Object.keys(seen).filter((k) => k.indexOf(bea.hid + '/') === 0).length === 0, Object.keys(seen));
      await bea.P.browserContext().close();
    }

    if (want('O')) {
      console.log('\nO  a photo too big to store');
      const cleo = await mother('cleo');
      await quietToast(cleo.P);
      ok('O (the sheet saved)', (await addMoment(cleo.P, HUGE, 'too big')) === 'tapped');
      await sleep(1500);
      const v = await view(cleo.P);
      ok('O nothing was linked', v.moments.length === 0 && (await serverMoments(cleo)).length === 0, v);
      ok('O nothing reached the server, privately or in the circle', (await adminIds(cleo.privPath)).length === 0 && Object.keys(seen).filter((k) => k.indexOf(cleo.hid + '/') === 0).length === 0);
      ok('O the screen says why, and does not say it saved', /too big/i.test(v.toast) && !/saved|stays on this device/i.test(v.toast), v.toast);
      ok('O the draft is kept', v.sheetUp && v.draft, v);
      await cleo.P.browserContext().close();
    }

    if (want('T')) {
      console.log('\nT  no connection, then the page closed and opened again');
      const dee = await mother('dee');
      ok('(the phone keeps Firestore\'s queue across a reload)', await dee.P.evaluate(() => !!window.LL.fsPersist));
      dee.P.__net.offline = true;
      await dee.P.evaluate(() => { window.__netDown = true; window.dispatchEvent(new Event('offline')); });
      await quietToast(dee.P);
      const t0 = Date.now();
      ok('T (the sheet saved)', (await addMoment(dee.P, PNG, 'offline scan')) === 'tapped');
      const took = Date.now() - t0;
      ok('T it answers at once', took < 4000, took);
      const v = await view(dee.P);
      const pid = (v.moments[0] || {}).photoId;
      ok('T the moment is kept on the phone, linked', v.moments.length === 1 && !!pid, v);
      ok('T the screen says it will go when she is back', /pick this up when you/.test(v.toast), v.toast);
      // Close the page with the write still queued, and open it again online.
      const ctx = dee.P.browserContext();
      await dee.P.close();
      const P2 = await openPhone(ctx);
      ok('T (she is still signed in, and her family boots)', await booted(P2));
      ok('T the queued photo arrives, privately', !!(await until(async () => ((await adminGet(dee.privPath + '/' + pid)) || {}).data === PNG, 20000)));
      // Whether the moment itself arrives after so quick a close is not judged here: what she saves with no signal is
      // kept by a change of its own, with this row (pull request 118).
      await sleep(800);
      ok('T nothing of hers ever reached the circle\'s photos', Object.keys(seen).filter((k) => k.indexOf(dee.hid + '/') === 0).length === 0, Object.keys(seen));
      await ctx.close();
    }

    if (want('S')) {
      console.log('\nS  she signs out while her save is out; someone else signs in on that page');
      const eve = await mother('eve');
      const fay = await makeAccount('fay');
      await eve.P.evaluate(() => { window.__holdPriv = true; });
      const tapped = eve.P.evaluate(async (d) => { momentDraft = { photoData: d, week: 20, note: 'held' }; renderAddMoment(); await saveMoment(); return 'settled'; }, PNG);
      ok('(her private write is out)', !!(await until(() => eve.P.evaluate(() => (window.__heldPriv || []).length === 1), 8000)));
      await eve.P.evaluate(() => window.LL.signOut());
      ok('(she is signed out)', !!(await until(() => eve.P.evaluate(() => !window.LL.auth.currentUser), 15000)));
      await signIn(eve.P, fay.email);
      ok('(Fay\'s own family boots on that page)', await booted(eve.P, eve.hid));
      const fayHid = await eve.P.evaluate(() => window.LL.householdId);
      watched.add(fayHid);
      await eve.P.evaluate(() => { window.__holdPriv = false; (window.__heldPriv || []).splice(0).forEach((f) => f()); });
      await Promise.race([tapped, sleep(12000)]);
      await sleep(1500);
      const left = await eve.P.evaluate(() => ({
        preg: state.pregnancy ? ((state.pregnancy.moments || []).length) : null,
        bytes: Object.keys(PhotoStore.map || {}).filter((k) => PhotoStore.map[k] && PhotoStore.map[k].indexOf('iVBOR') >= 0).length
      }));
      ok('S nothing of Eve\'s reached Fay\'s screen', !left.preg && left.bytes === 0, left);
      ok('S nor is Fay told about a photo that is not hers', !/photo didn/.test((await view(eve.P)).toast), (await view(eve.P)).toast);
      ok('(her journey is still on the server, so the next row reads something)', !!(await adminGet(eve.jPath)));
      const em = await serverMoments(eve);
      const evePriv = await adminIds(eve.privPath);
      ok('S the late answer links nothing into her journey', em.every((m) => evePriv.indexOf(m.photoId) >= 0) && em.length === 0, { em, evePriv });
      ok('S nothing reached either family\'s circle photos', Object.keys(seen).filter((k) => k.indexOf(eve.hid + '/') === 0 || k.indexOf(fayHid + '/') === 0).length === 0, Object.keys(seen));
      await eve.P.browserContext().close();
    }

    if (want('M')) {
      console.log('\nM  photos an older build left in the circle');
      const gia = await mother('gia');
      const circle = 'households/' + gia.hid + '/photos/';
      // An unconfirmed private copy: the circle copy must stay.
      await gia.P.evaluate(() => { window.__privReadBackMissing = true; });
      ok('(an older build\'s copy, leg3)', await adminPut(circle + 'leg3', { data: PNG, authorId: gia.uid }));
      ok('(this phone sees it)', !!(await until(() => gia.P.evaluate(() => !!PhotoStore.map.leg3), 10000)));
      await gia.P.evaluate(() => { state.pregnancy.moments.push({ id: 'm3', photoId: 'leg3', week: 9, note: '', at: Date.now() }); persist(); });
      ok('(the migration tried leg3)', !!(await until(() => gia.P.evaluate(() => (window.__privWrites || 0) >= 1), 10000)));
      await never('M an unconfirmed private copy leaves the circle copy in place', async () => !(await adminGet(circle + 'leg3')), 2000);
      await gia.P.evaluate(() => { window.__privReadBackMissing = false; });
      // Two more: one hers alone, one the family's shared record also uses.
      ok('(leg1 and leg2 in the circle)', (await adminPut(circle + 'leg1', { data: PNG, authorId: gia.uid })) && (await adminPut(circle + 'leg2', { data: PNG2, authorId: gia.uid })));
      ok('(this phone sees them)', !!(await until(() => gia.P.evaluate(() => !!(PhotoStore.map.leg1 && PhotoStore.map.leg2)), 10000)));
      // While older entries are still on their way, a photo one of them uses would look unused: nothing moves yet.
      ok('(leg4, which an older entry uses too, in the circle)', await adminPut(circle + 'leg4', { data: PNG, authorId: gia.uid }));
      ok('(this phone sees it)', !!(await until(() => gia.P.evaluate(() => !!PhotoStore.map.leg4), 10000)));
      ok('(all of history is in)', !!(await until(() => gia.P.evaluate(() => window.cubbyHistoryState === 'complete'), 20000)));
      await gia.P.evaluate(() => {
        window.__privWrites = 0; window.cubbyHistoryPending = true;
        state.pregnancy.moments.push({ id: 'm4', photoId: 'leg4', week: 12, note: '', at: Date.now() }); persist();
      });
      ok('(her journey with it reached the server)', !!(await until(async () => (await serverMoments(gia)).some((m) => m.photoId === 'leg4'), 15000)));
      ok('(and another photo came in)', await adminPut(circle + 'nudge1', { data: PNG2, authorId: gia.uid }));
      await never('M while older entries are still loading nothing moves', async () => (await gia.P.evaluate(() => window.__privWrites)) > 0 || !(await adminGet(circle + 'leg4')), 2000);
      // They arrive, one of them with that photo, and Cubby says so the way it does.
      await gia.P.evaluate(() => {
        state.events.push({ id: 'old-1', type: 'feed', method: 'solids', babyId: 'b1', time: Date.now() - 200 * 864e5, photoId: 'leg4' });
        window.cubbyHistoryPending = false; window.dispatchEvent(new CustomEvent('cubby-history', { detail: { state: 'complete' } }));
      });
      ok('M then it runs by itself, sees the photo is used, and leaves it', !!(await until(() => gia.P.evaluate(() => (window.LL.pregPhotoReview || {}).leg4 === 'used-outside-pregnancy'), 5000)) && !!(await adminGet(circle + 'leg4')));
      // The family's record is only this phone's own copy for now: another phone may have put the photo to use.
      await gia.P.evaluate(() => { window.__privWrites = 0; window.__hhSay(true); });
      ok('(leg5 in the circle)', await adminPut(circle + 'leg5', { data: PNG, authorId: gia.uid }));
      ok('(this phone sees it)', !!(await until(() => gia.P.evaluate(() => !!PhotoStore.map.leg5), 10000)));
      await gia.P.evaluate(() => { state.pregnancy.moments.push({ id: 'm5', photoId: 'leg5', week: 13, note: '', at: Date.now() }); persist(); });
      ok('(her journey with it reached the server)', !!(await until(async () => (await serverMoments(gia)).some((m) => m.photoId === 'leg5'), 15000)));
      ok('(and another photo came in)', await adminPut(circle + 'nudge2', { data: PNG2, authorId: gia.uid }));
      await never('M while the record is only this phone\'s copy nothing moves', async () => (await gia.P.evaluate(() => window.__privWrites)) > 0 || !(await adminGet(circle + 'leg5')), 2000);
      // The server's copy comes; the circle's copy is not this person's to delete.
      await gia.P.evaluate(() => { window.__refuseCircleDel = true; window.__circleDels = 0; window.__hhSay(false); });
      ok('M then it runs by itself', !!(await until(async () => ((await adminGet(gia.privPath + '/leg5')) || {}).data === PNG, 10000)));
      for (const k of ['nudge3', 'nudge4', 'nudge5']) { await adminPut(circle + k, { data: PNG2, authorId: gia.uid }); await sleep(700); }
      ok('(it was tried)', !!(await until(async () => (await gia.P.evaluate(() => window.__circleDels)) >= 1, 10000)));
      await never('M a refused one is tried once', async () => (await gia.P.evaluate(() => window.__circleDels)) > 1 || !(await adminGet(circle + 'leg5')), 300, () => gia.P.evaluate(() => window.__circleDels));
      await gia.P.evaluate(() => { window.__refuseCircleDel = false; });
      await gia.P.evaluate(() => {
        state.photos = (state.photos || []).concat([{ id: 'g-shared', babyId: 'none', photoId: 'leg2', at: Date.now() }]);
        state.pregnancy.moments.push({ id: 'm1', photoId: 'leg1', week: 10, note: '', at: Date.now() }, { id: 'm2', photoId: 'leg2', week: 11, note: '', at: Date.now() });
        persist();
      });
      ok('M her own photo moves: the private copy, byte for byte', !!(await until(async () => ((await adminGet(gia.privPath + '/leg1')) || {}).data === PNG, 15000)));
      ok('M and then the circle copy goes', !!(await until(async () => !(await adminGet(circle + 'leg1')), 15000)));
      ok('M the unconfirmed one is tried again and moves too', !!(await until(async () => !(await adminGet(circle + 'leg3')) && ((await adminGet(gia.privPath + '/leg3')) || {}).data === PNG, 15000)));
      await never('M a photo the shared record also uses stays in the circle\'s photos', async () => !(await adminGet(circle + 'leg2')), 1500);
      ok('M and is named for review, without its bytes', !!(await until(() => gia.P.evaluate(() => {
        const r = window.LL.pregPhotoReview || {};
        return r.leg2 === 'used-outside-pregnancy' && JSON.stringify(r).indexOf('base64') < 0;
      }), 5000)));
      await gia.P.browserContext().close();
    }
    if (want('X')) {
      console.log('\nX  photos in his records that are not his');
      const hal = await mother('hal');
      const circle = 'households/' + hal.hid + '/photos/';
      const put = (id, data, by) => adminPut(circle + id, { data, authorId: by });
      ok('(her picture, his own, and a loss\'s kept photos, in the circle)', (await put('xo-hers', PNG, 'u-her')) && (await put('xo-loss', PNG2, 'u-her')) && (await put('xo-his', PNG, hal.uid))
        && (await put('xo-kept', PNG2, hal.uid)) && (await put('xo-card', PNG, hal.uid)) && (await put('xo-old', PNG2, hal.uid)));
      ok('(this phone sees them)', !!(await until(() => hal.P.evaluate(() => ['xo-hers', 'xo-loss', 'xo-his', 'xo-kept', 'xo-card', 'xo-old'].every((k) => PhotoStore.map[k])), 10000)));
      await hal.P.evaluate((me) => {
        state.pregnancyArchive = [
          { id: 'a-hers', ownerUid: 'u-her', bornBabyId: 'b1', endedAt: Date.now() - 86400000, dueDate: Date.now() - 2 * 86400000, moments: [{ id: 'hm1', photoId: 'xo-hers', week: 20, note: '', at: Date.now() - 9e7 }] },
          { id: 'a-old', bornBabyId: 'b0', endedAt: Date.now() - 4e10, moments: [{ id: 'om1', photoId: 'xo-old', week: 30, note: '', at: Date.now() - 4e10 }] },
          { id: 'a-loss', loss: true, endedAt: Date.now() - 86400000, moments: [{ id: 'lm1', photoId: 'xo-loss', week: 9, note: '', at: Date.now() - 9e7 }, { id: 'lm2', photoId: 'xo-kept', week: 10, note: '', at: Date.now() - 9e7 }],
            journey: { 'c-1': { photoId: 'xo-card', note: 'a card', at: Date.now() - 9e7 } } }
        ];
        state.pregnancy.moments.push({ id: 'mx', photoId: 'xo-his', week: 14, note: '', at: Date.now() });
        persist();
      }, hal.uid);
      ok('X his own moment\'s photo moves (the pass ran)', !!(await until(async () => !(await adminGet(circle + 'xo-his')) && ((await adminGet(hal.privPath + '/xo-his')) || {}).data === PNG, 15000)));
      const moved = (id) => async () => !(await adminGet(circle + id)) || !!(await adminGet(hal.privPath + '/' + id));
      await never('X her moments in his archive stay in the circle\'s photos', moved('xo-hers'), 1500);
      await never('X a kept memory someone else added stays in the circle\'s photos', moved('xo-loss'), 500);
      await never('X a photo of an old record that names no owner stays', moved('xo-old'), 500);
      const movedTo = (id, data) => until(async () => !(await adminGet(circle + id)) && ((await adminGet(hal.privPath + '/' + id)) || {}).data === data, 10000);
      ok('X the kept photos this person added move, byte for byte: a moment\'s and a card\'s', !!(await movedTo('xo-kept', PNG2)) && !!(await movedTo('xo-card', PNG)));
      ok('X and are still on the phone, still named by the kept memories', !!(await until(() => hal.P.evaluate(() => !!(PhotoStore.map['xo-kept'] && PhotoStore.map['xo-card']) && JSON.stringify(state.pregnancyArchive).indexOf('xo-kept') > 0), 5000)));
      await hal.P.browserContext().close();
    }

    if (want('C')) {
      console.log('\nC  a scrapbook card whose new photo is refused');
      const kay = await mother('kay');
      const circle = 'households/' + kay.hid + '/photos/';
      const card = () => kay.P.evaluate(() => { const r = ((state.journey.saved || {}).b1 || {})['c-old'] || {}; return { photoId: r.photoId, note: r.note, up: !!document.querySelector('#sheet.show [onclick="saveJourneyMoment()"]'), draft: !!(glDraft && glDraft.photoData), toast: ((document.getElementById('toast') || {}).textContent || '').trim() }; });
      const tap = async (d) => { await quietToast(kay.P); await kay.P.evaluate(async (data) => { if (data) { const j = journeyState(); glDraft = { cardId: 'c-old', card: { id: 'c-old', custom: true, cap: 'At the beach' }, title: 'At the beach', photoData: data, note: 'new words' }; renderMomentDetail(); } await saveJourneyMoment(); }, d); };
      await kay.P.evaluate(async (d) => {
        state.babies = [{ id: 'b1', name: 'Wren', birth: Date.now() - 200 * 864e5, sex: 'F', routines: [], allergies: [] }]; state.activeBabyId = 'b1';
        await PhotoStore.set('ph-old', d);
        const j = journeyState(); j.saved = j.saved || {}; j.saved.b1 = { 'c-old': { photoId: 'ph-old', note: 'old words', date: '2026-10-01', at: 1, custom: true, title: 'At the beach' } }; persist();
      }, PNG);
      ok('(the old photo is on the server)', !!(await adminGet(circle + 'ph-old')));
      await kay.P.evaluate(() => { window.__refuseCircle = true; });
      await tap(PNG2);
      let c = await card();
      ok('C the card still names its old photo', c.photoId === 'ph-old' && c.note === 'old words', c);
      await never('C and the old photo is still on the server', async () => !(await adminGet(circle + 'ph-old')), 1000);
      ok('C the sheet and the new photo are still there, and nothing says saved', c.up && c.draft && !/saved/i.test(c.toast) && /didn.t save|permission|allowed/i.test(c.toast), c);
      await kay.P.evaluate(() => { window.__refuseCircle = false; });
      await tap(null);
      c = await card();
      ok('C the next tap saves the new one', c.photoId && c.photoId !== 'ph-old' && ((await adminGet(circle + c.photoId)) || {}).data === PNG2, c);
      ok('C and only then does the old one go', !!(await until(async () => !(await adminGet(circle + 'ph-old')), 8000)));
      await kay.P.browserContext().close();
    }

    if (want('G')) {
      console.log('\nG  a new photo together, refused');
      const una = await mother('una');
      const circle = 'households/' + una.hid + '/photos/';
      const tile = () => una.P.evaluate(() => ({ photoId: (journeyRel('b1').find((r) => r.id === 'r-old') || {}).photoId, n: journeyRel('b1').length, up: !!document.querySelector('#sheet.show [onclick="saveRelMoment()"]'), draft: !!(relDraft && relDraft.photoData), toast: ((document.getElementById('toast') || {}).textContent || '').trim() }));
      await una.P.evaluate(async (d) => {
        state.babies = [{ id: 'b1', name: 'Wren', birth: Date.now() - 200 * 864e5, sex: 'F', routines: [], allergies: [] }]; state.activeBabyId = 'b1';
        await PhotoStore.set('rel-old', d);
        journeyRel('b1').push({ id: 'r-old', relation: 'nana', label: 'Nana', photoId: 'rel-old', at: 1 }); persist();
      }, PNG);
      ok('(the old photo is on the server)', !!(await adminGet(circle + 'rel-old')));
      // Her own taps: the tile, "New photo together", Save.
      await una.P.evaluate(() => { openRelView('r-old'); });
      await una.P.evaluate(() => { [...document.querySelectorAll('#sheet button')].find((b) => /New photo together/.test(b.textContent)).click(); });
      await una.P.evaluate((d) => { relDraft.photoData = d; renderRelCapture(); window.__refuseCircle = true; }, PNG2);
      const tap = async () => { await quietToast(una.P); await una.P.evaluate(() => { const real = saveRelMoment; saveRelMoment = () => { window.__saving = real(); return window.__saving; }; document.querySelector('#sheet [onclick="saveRelMoment()"]').click(); saveRelMoment = real; return window.__saving; }); };
      await tap();
      let t = await tile();
      ok('G the keepsake still names its old photo', t.photoId === 'rel-old', t);
      await never('G and the old photo is still on the server', async () => !(await adminGet(circle + 'rel-old')), 1000);
      ok('G the sheet and the new photo are still there, and nothing says saved', t.up && t.draft && !/saved/i.test(t.toast) && /didn.t save|permission|allowed/i.test(t.toast), t);
      await una.P.evaluate(() => { window.__refuseCircle = false; });
      if (t.up) await tap();
      t = await tile();
      ok('G the next tap saves the new one, in the same keepsake', t.n === 1 && !t.up && t.photoId !== 'rel-old' && ((await adminGet(circle + t.photoId)) || {}).data === PNG2, t);
      ok('G and only then does the old one go', !!(await until(async () => !(await adminGet(circle + 'rel-old')), 8000)));
      await una.P.browserContext().close();
    }

    if (want('K')) {
      console.log('\nK  an entry\'s photo still out when someone else signs in');
      ok('K every photo save in the app goes through one of two helpers', ((served.index || REAL_INDEX).match(/PhotoStore\.set\(/g) || []).length === 2);
      const kit = await mother('kit');
      const lou = await makeAccount('lou');
      await kit.P.evaluate((d) => {
        state.babies = [{ id: 'b1', name: 'Wren', birth: Date.now() - 200 * 864e5, sex: 'F', routines: [], allergies: [] }]; state.activeBabyId = 'b1';
        window.__holdCircle = true; activityDraft = { activity: 'Kit-Grandma', photoData: d }; window.__rel = saveActivity();
      }, PNG);
      ok('(her photo is out)', !!(await until(() => kit.P.evaluate(() => (window.__heldCircle || []).length === 1), 8000)));
      await kit.P.evaluate(() => window.LL.signOut());
      ok('(she is signed out)', !!(await until(() => kit.P.evaluate(() => !window.LL.auth.currentUser), 15000)));
      ok('K with no family up there is no child to save a photo for', await kit.P.evaluate(() => !window.LL.householdId && !activeBaby() && !(state.babies || []).length));
      await signIn(kit.P, lou.email);
      ok('(Lou\'s own family boots on that page)', await booted(kit.P, kit.hid));
      const louHid = await kit.P.evaluate(() => window.LL.householdId);
      await kit.P.evaluate(() => { window.__holdCircle = false; (window.__heldCircle || []).splice(0).forEach((f) => f()); });
      await kit.P.evaluate(() => Promise.race([window.__rel.catch(() => {}), new Promise((r) => setTimeout(r, 12000))]));
      await sleep(1500);
      ok('K nothing of Kit\'s is written into Lou\'s family', await kit.P.evaluate(() => JSON.stringify(state).indexOf('Kit-Grandma') < 0) && (JSON.stringify(await adminGet('households/' + louHid)) + await entriesOf(louHid)).indexOf('Kit-Grandma') < 0);
      await kit.P.browserContext().close();

      /* The four that go into the album, each out when she signs out and someone else signs in on that page. */
      const START = {
        'a monthly photo': () => { go('album'); pendingMonth = 3; const f = new File([Uint8Array.from(atob(window.__big.split(',')[1]), (c) => c.charCodeAt(0))], 'a.jpg', { type: 'image/jpeg' }); handleMonthly({ files: [f], value: '' }); },
        'a photo': () => { go('album'); makeMomentFromPhoto(window.__big, 'Ada-By-the-sea', Date.now()); },
        'a card': () => { const im = new Image(); im.src = window.__big; cardDraft = { month: 3, photoData: im }; window._lastCard = window.__big; openSheet('<h2>Ada-Card</h2><button onclick="saveCardImg()">Save</button>', 'star'); },
        'a poster': () => { window._lastCard = window.__big; openSheet('<h2>Ada-Poster</h2><button onclick="savePosterImg()">Save</button>', 'star'); },
      };
      const SAVE = { 'a monthly photo': () => prepConfirm(), 'a photo': () => { savePhoto(); }, 'a card': () => { saveCardImg(); }, 'a poster': () => { savePosterImg(); } };
      for (const what of Object.keys(START).filter((w) => !process.env.K_ONLY || process.env.K_ONLY === w)) {
        const ada = await mother('ada'), P = ada.P, next = await makeAccount('ben');
        await P.evaluate(() => {
          const c = document.createElement('canvas'); c.width = c.height = 600; const x = c.getContext('2d'); x.fillStyle = '#c96'; x.fillRect(0, 0, 600, 600); window.__big = c.toDataURL('image/jpeg', 0.7);
          state.babies = [{ id: 'b1', name: 'Wren', birth: Date.now() - 200 * 864e5, sex: 'F', routines: [], allergies: [], avatarPhotoId: 'av' }]; state.activeBabyId = 'b1'; window.__holdCircle = true;
        });
        await P.evaluate(START[what]); await sleep(900); await P.evaluate(SAVE[what]);
        ok(`(${what} is out)`, !!(await until(() => P.evaluate(() => (window.__heldCircle || []).length === 1), 8000)));
        await P.evaluate(() => window.LL.signOut());
        ok('(she is signed out)', !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser), 15000)));
        await signIn(P, next.email);
        ok('(the next one\'s own family boots on that page)', await booted(P, ada.hid));
        const up = () => P.evaluate(() => ({ sheet: (document.querySelector('#sheet.show h2') || {}).textContent || '', editor: !!photoEditor, framing: !!prepState, loader: !!document.getElementById('loaderOv'), kept: _sheetStack.some((e) => /Ada-|Make it just right/.test(e.html)), ada: JSON.stringify(state).indexOf('Ada-') >= 0 || (state.photos || []).length > 0 }));
        const before = await up();
        await P.evaluate(() => { window.__holdCircle = false; (window.__heldCircle || []).splice(0).forEach((f) => f()); });
        await sleep(2000);
        const after = await up(), clean = (v) => !/Ada-|Make it just right/.test(v.sheet) && !v.editor && !v.framing && !v.kept && !v.ada;
        ok(`K ${what}: nothing of hers is up once the next one is in`, clean(before), before);
        ok(`K ${what}: nor after its save has answered`, clean(after) && !after.loader, after);
        await P.browserContext().close();
      }
    }

    if (want('E')) {
      console.log('\nE  an entry\'s photo is refused by the server');
      const eve = await mother('eve');
      await eve.P.evaluate((d) => {
        state.babies = [{ id: 'b1', name: 'Wren', birth: Date.now() - 200 * 864e5, sex: 'F', routines: [], allergies: [] }]; state.activeBabyId = 'b1';
        window.__says = []; const real = window.toast; window.toast = function (m) { window.__says.push(String(m)); return real.apply(this, arguments); };
        window.__refuseCircle = true; openActivity(); activityDraft.activity = 'Eve-Swim'; activityDraft.photoData = d; renderActivitySheet();
      }, PNG);
      await eve.P.evaluate(() => saveActivity());
      const entry = () => eve.P.evaluate(() => state.events.filter((e) => e.activity === 'Eve-Swim').map((e) => e.photoId || null));
      ok('E the entry is logged, and names no photo', JSON.stringify(await entry()) === '[null]', await entry());
      const says = await eve.P.evaluate(() => window.__says);
      ok('E one line says so, and nothing about this device', says.length === 1 && says[0] === 'Logged. The photo didn’t save.', says);
      ok('E and the entry is on the server', !!(await until(async () => (await entriesOf(eve.hid)).indexOf('Eve-Swim') > 0, 10000)));
      ok('E a photo for the album is refused the same way: not saved, one line, nothing about this device', await eve.P.evaluate(async (d) => { window.__says = []; const r = await putPhoto('eve-1', d); return r === false && window.__says.length === 1 && !/device/i.test(window.__says[0]); }, PNG), await eve.P.evaluate(() => window.__says));
      ok('E and one that is too big', await eve.P.evaluate(async () => { window.__refuseCircle = false; window.__says = []; const r = await putPhoto('eve-2', 'data:image/jpeg;base64,' + 'A'.repeat(995000)); return r === false && window.__says.length === 1 && /too big/.test(window.__says[0]) && !/device/i.test(window.__says[0]); }), await eve.P.evaluate(() => window.__says));
      ok('E once it is allowed the photo is on the server', await eve.P.evaluate((d) => putPhoto('eve-3', d), PNG) && ((await adminGet('households/' + eve.hid + '/photos/eve-3')) || {}).data === PNG);
      await eve.P.browserContext().close();
    }

    /* A save held on its way out: tapped from the sheet, its write waiting for release() (or refused by it). */
    const hold = async (P, data, note) => {
      await P.evaluate(() => { window.__holdPriv = true; });
      const settled = addMoment(P, data, note);
      ok('(her private write is out)', !!(await until(() => P.evaluate(() => (window.__heldPriv || []).length === 1), 8000)));
      return async (refuse) => {
        await P.evaluate((no) => { window.__holdPriv = false; if (no) window.__refuseHeld = true; (window.__heldPriv || []).splice(0).forEach((f) => f()); }, !!refuse);
        await Promise.race([settled, sleep(12000)]);
        await sleep(300);
      };
    };
    const button = (P) => P.evaluate(() => {
      const b = document.querySelector('#sheet.show button[onclick="saveMoment()"]'), rm = document.querySelector('#sheet.show .rm');
      return b ? { text: b.textContent, off: b.disabled, rmOff: !!(rm && rm.disabled), title: (document.querySelector('#sheet h2') || {}).textContent } : { title: (document.querySelector('#sheet.show h2') || {}).textContent || '' };
    });

    if (want('P')) {
      console.log('\nP  another pregnancy is up when the save answers');
      const ivy = await mother('ivy');
      // As a phone that loaded it holds it: the saved record has no id.
      await ivy.P.evaluate(() => { delete state.pregnancy.id; });
      await quietToast(ivy.P);
      let release = await hold(ivy.P, PNG, 'the first one');
      /* A server answer that lands in the third of a second before the other one is sent puts the first one back
         on the screen (the app as it is, not this save): then it is started again, until the server has it. */
      const start = () => ivy.P.evaluate((D) => { window.__was = window.__was || state.pregnancy; state.pregnancy = Object.assign({}, window.__was, { createdAt: window.__at = window.__at || window.__was.createdAt + D, moments: [] }); persist(); }, DAY);
      await start();
      const other = () => ivy.P.evaluate(() => state.pregnancy.createdAt === window.__at);
      ok('(the other one is on the server too)', !!(await until(async () => { if (!(await other())) await start(); const d = ((await adminGet(ivy.jPath)) || {}).data; return (typeof d === 'string' ? JSON.parse(d) : d || {}).createdAt === (await ivy.P.evaluate(() => state.pregnancy.createdAt)) && other(); }, 10000)));
      await release();
      ok('(and was up when the save answered)', await other());
      let v = await view(ivy.P);
      ok('P nothing is linked into the other pregnancy', v.moments.length === 0, v);
      ok('P she is told it did not save', /didn.t save/.test(v.toast), v.toast);
      ok('P the sheet keeps her words and photo', v.sheetUp && v.draft && (await ivy.P.evaluate(() => (document.getElementById('momNote') || {}).value)) === 'the first one', v);
      // The same pregnancy, only loaded again meanwhile: it is hers, and it links.
      await ivy.P.evaluate(() => { state.pregnancy = window.__was; state.pregnancy.id = 'j-here'; persist(); });
      await sleep(1500);
      release = await hold(ivy.P, PNG2, 'the same one');
      await ivy.P.evaluate(() => { state.pregnancy = JSON.parse(JSON.stringify(state.pregnancy)); delete state.pregnancy.id; });
      await release();
      v = await view(ivy.P);
      ok('P the same pregnancy, loaded again meanwhile, gets its moment', v.moments.length === 1 && v.moments[0].note === 'the same one' && /Moment saved/.test(v.toast), v);
      await ivy.P.browserContext().close();
    }

    if (want('W')) {
      console.log('\nW  while the save is out');
      const jo = await mother('jo');
      let release = await hold(jo.P, PNG, 'slow');
      const b = await button(jo.P);
      ok('W while it is out the button says so', b.text === 'Saving…' && b.off === true, b);
      ok('W and the photo cannot be changed', b.rmOff === true, b);
      await jo.P.evaluate(() => { closeSheet(); openSheet('<h2>Something else</h2><div class="sub">open since</div>'); window.__viewWas = view; });
      await release();
      const v = await view(jo.P), b2 = await button(jo.P);
      ok('W the sheet she opened since is still up', b2.title === 'Something else', b2);
      ok('W the moment is linked, and she is told', v.moments.length === 1 && /Moment saved/.test(v.toast), v);
      ok('W and she has not been moved', await jo.P.evaluate(() => view === window.__viewWas));
      // Refused while another sheet lies on top of it: Back brings hers, ready for another try.
      await jo.P.evaluate(() => { closeSheet(); });
      release = await hold(jo.P, PNG2, 'again');
      await jo.P.evaluate(() => { openSheet('<h2>On top</h2>'); });
      await release(true);
      await jo.P.evaluate(() => { sheetBack(); });
      const b3 = await button(jo.P);
      ok('W after a refused one, Back brings the sheet with a button that works', b3.text === 'Save moment' && b3.off === false && b3.rmOff === false, b3);
      await jo.P.evaluate(async () => { window.__refuseHeld = false; await saveMoment(); });
      ok('W and the next tap saves it, once', (await view(jo.P)).moments.length === 2, await view(jo.P));
      await jo.P.browserContext().close();
    }
  };

  const ALL = process.env.PREG_PHOTO_ONLY ? process.env.PREG_PHOTO_ONLY.split(',') : ['N', 'B', 'R', 'O', 'T', 'S', 'M', 'X', 'P', 'W', 'C', 'G', 'K', 'E'];
  let code = 0;
  const [part, parts] = (process.argv.find((a) => a.startsWith('--part=')) || '--part=1/1').slice(7).split('/').map(Number);
  const some = (process.env.MUT || '').split(',').filter(Boolean), mine = MUTANTS.filter((m, i) => i % parts === part - 1 && (!some.length || some.includes(m.id)));
  await run(SELF_TEST ? ALL.filter((x) => mine.some((m) => m.sections.indexOf(x) >= 0)) : ALL, { tag: 'base' });
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) code = 1;
  if (SELF_TEST && !fail) {
    console.log('\nself-test: each mutant must turn its rows red');
    let caught = 0;
    for (const m of mine) {
      const base = m.file === 'store' ? REAL_STORE : REAL_INDEX;
      let src = base, applies = true;
      for (const [a, b] of m.edits) { if (src.indexOf(a) < 0) applies = false; src = src.replace(a, b); }
      if (!applies) { console.log(`  FAIL ${m.id} (${m.what}): its edit no longer applies`); code = 1; continue; }
      pass = 0; fail = 0; failed.length = 0; aimed = m.red;
      const save = console.log; console.log = () => {};
      try { await run(m.sections, Object.assign({ tag: m.id.toLowerCase() }, m.file === 'store' ? { store: src } : { index: src })); }
      catch (e) { failed.push('threw: ' + e.message); }
      console.log = save;
      const red = m.red.every((r) => failed.indexOf(r) >= 0);
      console.log(`  ${red ? 'ok  ' : 'FAIL'} ${m.id} ${m.what}${red ? '' : '  (red: ' + JSON.stringify(failed) + ')'}`);
      if (red) caught++; else code = 1;
    }
    console.log(`\nself-test: ${caught} of ${mine.length} mutants caught`);
  }
  watching = false;
  await browser.close();
  console.log(code ? '\nPREG-PHOTO-PRIVATE: FAIL' : '\nPREG-PHOTO-PRIVATE: PASS');
  process.exit(code);
})().catch((e) => { console.error(e); process.exit(1); });
