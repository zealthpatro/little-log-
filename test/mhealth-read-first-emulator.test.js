/* A phone of hers writes none of her health before the server has answered her own read, and nothing of hers
 * can change on it until then.
 *
 * Each of her own health docs (households/{hid}/mhealth/{uid}/cat/{category}) is written whole, from what the
 * phone holds. A phone signing in holds nothing for it yet (or only the empty defaults the app fills in), and a
 * phone used before is handed its saved copy first, which can be older than the server. A write from either
 * replaces what the server holds. So the server's answer is folded in as the server's word, and until it lands
 * every health input waits behind a calm line: nothing she does is ever held to be merged later. The REAL
 * app/store-firebase.js and app/index.html on several phones, the Firestore + Auth emulators and the real
 * firestore.rules. Her WHOLE record is seeded (weights, BP, glucose and its unit, urine, nausea, symptoms,
 * supplements and their log, care team, conditions, mood notes) and every check compares all of it: the held
 * design this replaced emptied glucose, supplements, mood notes and conditions on a relaunch while its test
 * looked only at weights.
 *
 *   0  She starts her pregnancy on a phone and a "not there" for her journey lands on the echo of her first
 *      write, as the emulator sent in CI: her journey stays on the phone (0.1, 0.2). Once the server has shown
 *      it, the same "not there" takes it away (0.3).
 *   1  A FIRST SIGN-IN on her second phone, its cache let through and the server's answer held. She ticks the
 *      checklist and that push really goes out: her record on the server is exactly what it was (1.1).
 *      Changing who sees it is refused (1.2). Every health input waits, "Loading your health records…" in its
 *      place, and a weight she tries to save is refused (1.3).
 *   2  Then the server answers: her whole record is on that phone (2.1), every input opens (2.2), and a weight
 *      she saves through the app goes out beside the rest, which stays exactly as it was (2.3).
 *   3  CACHE THEN SERVER: her tablet, used before and signed out, so its cache holds an older copy. Her phone
 *      then saves a newer weight and a care team. The tablet's first sign-in shows its older copy with the
 *      server's answer held; she ticks the checklist and tries to log a weight, and the server still holds the
 *      newer weight (3.1) and the care team only it had (3.2). Once it answers, the tablet shows the server's
 *      record (3.3) and the server holds what it held (3.4).
 *   4  A RELAUNCH WITH NO CONNECTION: a phone used before opens offline. Every input waits with the "back
 *      online" line and a weight she tries to log is refused (4.1). It relaunches still offline, her read
 *      slower than the app, and she opens her trackers while it loads (the app's empty defaults go in first).
 *      Then the connection returns: every list on the server is as it was, glucose, supplements, mood notes
 *      and conditions included (4.2), and her phone shows the server's record (4.3).
 *   5  A REFUSED LISTEN: her own read is refused for its first few seconds. Meanwhile every input waits and her
 *      tick writes nothing of her health (5.0). The phone listens again on its own and her record arrives
 *      (5.1); a weight she saves then is written beside the rest, which stays as it was (5.2).
 *   6  A NEW PREGNANCY BEFORE THE ANSWER: her last pregnancy ended in a birth, and her phone relaunches with its
 *      cached copy shown and the server's answer held. Starting a new pregnancy waits behind the same calm line,
 *      and her pregnancy stays the one she had (6.1). Once it answers she starts it: neither her phone (6.2) nor
 *      the server (6.3) holds the last one's weights, readings, conditions or care team, her mood notes come
 *      with her, and the last one's record is kept with it (6.4). Her health is kept by her, not by the
 *      pregnancy, so a pregnancy started before the answer was handed all of it by that answer.
 *   7  A CLOSE BEFORE THE ANSWER: a first sign-in, her read slow, and she closes her pregnancy keeping her
 *      memories. It waits, and the server still holds her mood notes (7.1). Once her record is in, closing it
 *      keeps them, on her phone and on the server (7.2). Before the answer the close archived none of them,
 *      then deleted them.
 *   8  A NEW PHONE THAT HAS NOT HEARD YET: a family keeps nothing of hers on the phone, so a reinstall or a slow
 *      first read holds no pregnancy until her journey's answer comes. With it held, starting one waits (8.1).
 *      Once the server has answered, the one she starts is only that one on her phone (8.2) and on the server
 *      (8.3), and the one that ended in a birth is kept with its record (8.4). With no pregnancy on the server
 *      and her health left behind by a phone offline through a close, she can start one once the server has
 *      answered (8.5), and it takes none of what was left (8.6). Starting to try over it keeps the mood notes
 *      left there, on her phone and on the server (8.7), and only those (8.8): mood is hers across pregnancies.
 *   9  EACH DOOR AND EACH ACT ALONE, her read slow: the expecting, trying and close sheets wait (9.1 to 9.3), and
 *      so do Save, Start and Keep on a sheet already open (9.4 to 9.6).
 *  10  HER JOURNEY LISTEN REFUSED ONCE (a dropped connection, the rules while her membership settles), a new
 *      phone and no pregnancy: "We're expecting" waits (10.1), then opens on its own once the phone listens
 *      again (10.2). With the metadata listener hearing nothing, the journey's own listener's answer opens it
 *      (10.3).
 *   6.0 is the companion to 6.2 and 6.3, which can only report an absence: the same check finds the last
 *   pregnancy's whole health on her phone and on the server.
 *
 * MUTANTS, every run: M1 the sync guard taken out (1.1 red), M2 the sharing guard taken out (1.2 red), M3 the
 * read counted as answered on the cached copy (3.1 red), M4 the inputs never waiting (1.3 and 4.1 red), M5 no
 * listening again (5.1 red), M6 any "not there" taking her journey away, even on the echo of her own first
 * write (0.1 red), M7 starting or closing a pregnancy never waiting for her record (6.1 and 7.1 red; index.html).
 * M8 to M13 take out one door's or one act's wait at a time: the expecting, trying and close sheets, then Save,
 * Start and Keep (9.1 to 9.6 red; index.html). M14 a phone holding no pregnancy not waiting for her journey's
 * answer (8.1 red), M15 her health not listened to while no pregnancy is here (8.5 red), M16 that answer not
 * folded into the pregnancy that arrives after it (8.4 red). M17 her journey listen never listening again after
 * a refusal (10.2 red), M18 the journey listener's server snapshot not counted as the answer (10.3 red), M19 the
 * mood left behind not kept (8.7 red; index.html).
 * Each must go red, or this test could not see the bug it is for.
 *
 *   node test/mhealth-read-first-emulator.test.js           (tools/gates.js: `mhealth-read-first-emu`)
 *   STORE_FROM=/path/to/store-firebase.js node test/mhealth-read-first-emulator.test.js
 *     (grade another version; the mutants are skipped. main before the guard goes red at 1.1; the held design
 *     of f0f897dd at 1.3, 4.1 and 4.2, where its relaunch emptied her lists on the server; d3fd06dc, before a
 *     phone with no pregnancy waited, at 8.1, 8.2, 8.3, 8.4 and 8.6; 584538a1, before a refused journey listen
 *     listened again, at 8.7, 10.2 and 10.3)
 *   INDEX_FROM=/path/to/index.html node test/mhealth-read-first-emulator.test.js
 *     (the same for the page; ece134e2, before the start and the close waited, goes red at 6.1, 6.2, 6.3, 7.1
 *     and 7.2)
 *
 * Ports: FS_PORT, AUTH_PORT, WEB_PORT, HUB_PORT, LOG_PORT, WS_PORT.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8717;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9717;
const WEB_PORT = Number(process.env.WEB_PORT) || 8718;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-readfirst';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const STORE_FROM = process.env.STORE_FROM || '';
const INDEX_FROM = process.env.INDEX_FROM || '';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-readfirst';
const DAY = 86400000;
// The two lines her inputs wait behind (pregHealthWaitLine, app/index.html).
const LOADING = 'Loading your health records…';
const OFFLINE = 'You can add to your health records once you’re back online.';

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
// Key order is not data: Firestore hands maps back sorted, the phone keeps them as written.
const canon = (v) => JSON.stringify(v, (k, x) => ((x && typeof x === 'object' && !Array.isArray(x))
  ? Object.keys(x).sort().reduce((o, kk) => { o[kk] = x[kk]; return o; }, {}) : x));

/* A staged fault, installed in each phone before any script runs. It never changes what the app does, only
   WHEN an answer arrives. window.__holdMat = true queues every snapshot of her own mhealth collection until
   the test releases them (a slow read); 'server' lets the phone's cached copy through and queues the server's
   answer and everything after it (a phone used before, on a slow connection). Until window.__failListenUntil
   (a time), each listen to it is refused as permission-denied. window.__netDown makes navigator.onLine say
   offline, as a phone with no connection does. And the probes the checks use, through the app's own UI. */
const FAULTS = `(() => {
  try {
    const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return window.__netDown ? false : d.get.call(this); } });
  } catch (e) {}
  /* Every way she could change her health on this phone, through the app's own sheets: does each one open?
     Each sheet is emptied first, so a sheet that did not open cannot be read as one that did. */
  const said = () => ((document.getElementById('toast') || {}).textContent || '').trim();
  const fresh = () => { const s = document.getElementById('sheet'); if (s) s.innerHTML = ''; };
  const html = () => (document.getElementById('sheet') || {}).innerHTML || '';
  const lines = () => Array.prototype.map.call(document.querySelectorAll('#sheet .preg-disclaim, #sheet .csub'), (e) => e.textContent.trim());
  window.__inputs = () => {
    const r = { lines: [] };
    const step = (name, fn) => { try { fresh(); r[name] = !!fn(); r.lines = r.lines.concat(lines()); } catch (e) { r[name] = 'threw: ' + e.message; } };
    step('weight', () => { openLogWeight(); r.said = said(); return document.getElementById('wKg'); });
    step('glucose', () => { openGlucoseTracker(); return html().indexOf('openGlucoseLog()') >= 0; });
    step('bp', () => { openBPWatch(); return html().indexOf('openLogBP()') >= 0; });
    step('supplements', () => { openSupplements(); return document.getElementById('supNew'); });
    step('nausea', () => { openNausea(); return document.getElementById('nzV'); });
    step('mood', () => { openMoodNote(); return document.getElementById('moodNote'); });
    step('conditions', () => { openManageConditions(); return html().indexOf('setCondition(') >= 0; });
    step('careTeam', () => { openAddCareTeam(); return document.getElementById('ctName'); });
    try { r.careTab = String(renderPregCare()).indexOf('openAddCareTeam()') >= 0; } catch (e) { r.careTab = 'threw: ' + e.message; }
    try { closeSheet(); } catch (e) {}
    return r;
  };
  // She saves a weight the way the app has her do it: the sheet, the number, Save.
  window.__logWeight = (kg) => {
    fresh(); openLogWeight();
    const el = document.getElementById('wKg');
    if (!el) return 'refused: ' + said();
    el.value = String(kg);
    try { saveWeightPreg('kg'); return 'saved'; } catch (e) { return 'threw: ' + e.message; }
  };
  window.__addCare = (name) => {
    fresh(); openAddCareTeam();
    const el = document.getElementById('ctName');
    if (!el) return 'refused: ' + said();
    el.value = name;
    try { addCareTeam(); return 'saved'; } catch (e) { return 'threw: ' + e.message; }
  };
  /* She starts a new pregnancy the way the app has her do it: the expecting sheet, a due date, Save. What the
     new pregnancy began with is kept for the checks. */
  window.__startExpecting = (due) => {
    const was = state.pregnancy && state.pregnancy.id;
    fresh(); openStartPregnancy();
    const el = document.getElementById('pgDate');
    if (!el) return 'refused: ' + said();
    el.value = due;
    try { savePregnancy(); } catch (e) { return 'threw: ' + e.message; }
    if (!state.pregnancy || state.pregnancy.id === was) return 'refused: ' + said();
    window.__made = JSON.parse(JSON.stringify(state.pregnancy));
    return 'saved';
  };
  // The same, trying: the trying sheet, Start.
  window.__startTrying = () => {
    const was = state.pregnancy && state.pregnancy.id;
    fresh(); openPlanningSetup();
    const b = document.querySelector('#sheet button[onclick="savePlanning()"]');
    if (!b) return 'refused: ' + said();
    try { b.click(); } catch (e) { return 'threw: ' + e.message; }
    if (!state.pregnancy || state.pregnancy.id === was) return 'refused: ' + said();
    window.__made = JSON.parse(JSON.stringify(state.pregnancy));
    return 'saved';
  };
  // She closes her pregnancy the way the app has her do it, keeping her memories: the close sheet, Keep.
  window.__closeKeep = () => {
    if (!state.pregnancy) return 'none';
    fresh(); confirmEndPregnancy();
    const b = document.querySelector('#sheet button[onclick="endPregnancy(true)"]');
    if (!b) return 'refused: ' + said();
    b.click();
    return state.pregnancy ? 'refused: ' + said() : 'closed';
  };
  /* Each door that replaces or ends her pregnancy, and each act behind one, alone, so a guard taken out of any
     one of them shows. A door "waits" when its sheet did not open; an act, when her pregnancy is as it was. */
  const quiet = () => { const t = document.getElementById('toast'); if (t) t.textContent = ''; };
  const held = () => JSON.stringify(state.pregnancy ? [state.pregnancy.id, state.pregnancy.createdAt, state.pregnancy.stage] : null);
  window.__door = (which) => {
    fresh(); quiet();
    if (which === 'expecting') { openStartPregnancy(); return document.getElementById('pgDate') ? 'opened' : 'waits: ' + said(); }
    if (which === 'trying') { openPlanningSetup(); return html().indexOf('savePlanning()') >= 0 ? 'opened' : 'waits: ' + said(); }
    if (which === 'close') { confirmEndPregnancy(); return document.querySelector('#sheet button[onclick^="endPregnancy("]') ? 'opened' : 'waits: ' + said(); }
    return 'no such door';
  };
  window.__act = (which, due) => {
    const was = held();
    fresh(); quiet();
    try {
      if (which === 'expecting') { // as if the expecting sheet were already open, a date picked
        pregDraft = { mode: 'due', date: '', weeks: '', days: 0, country: detectCountry() };
        document.getElementById('sheet').innerHTML = '<input id="pgDate" value="' + due + '">';
        savePregnancy();
      } else if (which === 'trying') savePlanning();
      else if (which === 'close') endPregnancy(true);
      else return 'no such act';
    } catch (e) { return 'threw: ' + e.message; }
    return held() === was ? 'waits: ' + said() : 'went ahead';
  };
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
      /* window.__failJourneyListens = n: her next n listens to her own journey doc are refused, as a dropped
         connection or the rules while her membership settles would (section 10). */
      const me = window.LL && window.LL.auth && window.LL.auth.currentUser;
      if (isJourney(this) && me && String(this.path).endsWith('/' + me.uid) && (window.__failJourneyListens || 0) > 0) {
        window.__failJourneyListens--; window.__journeyListenFails = (window.__journeyListenFails || 0) + 1;
        const onErr = args.filter((a) => typeof a === 'function')[1];
        setTimeout(() => { if (onErr) onErr(Object.assign(new Error('staged: permission-denied'), { code: 'permission-denied' })); }, 50);
        return function () {};
      }
      if (isJourney(this) && i >= 0) { const cb = args[i];
        /* The store also listens to her journey doc for metadata alone, to know when the server has answered
           (pregAnsweredFor). Only the journey's own listener is staged and graded here: a "not there" handed
           to that one instead went nowhere, and section 0 passed without being run (caught by M6). That
           listener only waits, like the rest, while answers are held. */
        const metaOnly = args.some((a) => a && typeof a === 'object' && a.includeMetadataChanges);
        if (!metaOnly) cbs[this.path] = cb;
        const deliver = metaOnly ? function () { if (window.__muteAnswer) return; return cb.apply(this, arguments); } : function (doc) {
          const m = (doc && doc.metadata) || {};
          if (!m.fromCache) window.__journeyAnswered = true; // the server has answered her journey listen at least once
          if (doc && doc.exists && !m.hasPendingWrites) window.__journeyBack = true;
          const r = cb.apply(this, arguments);
          if (window.__goneOnEcho && doc && doc.exists && m.hasPendingWrites && !window.__journeyBack) {
            window.__goneOnEcho = false; cb(GONE); window.__goneAfter = !!state.pregnancy;
          }
          return r;
        };
        /* window.__holdJourney: the server's answer to a journey listen, and everything after it, waits until the
           test releases it (a slow first read on a new phone). What the phone's cache says first still comes. */
        args[i] = function (doc) {
          const q = (window.__heldJourney = window.__heldJourney || []), self = this, a = arguments;
          if (window.__holdJourney && (!(doc && doc.metadata && doc.metadata.fromCache) || q.length)) { q.push(() => deliver.apply(self, a)); return; }
          return deliver.apply(self, a);
        };
      }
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
          if (window.__holdMat === true || (window.__holdMat === 'server' && (fromServer || q.length))) { q.push(() => { if (fromServer) window.__matAnswered = true; cb(snap); }); return; }
          if (fromServer) window.__matAnswered = true; // the server's answer to her health read has reached the app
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
  console.log('\nher phone writes none of her health before the server answers, and nothing of hers changes until then; real client, real rules ('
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
  const REAL_INDEX = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
  const INDEX = INDEX_FROM ? fs.readFileSync(INDEX_FROM, 'utf8') : null;

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  /* LocalNetworkAccessChecks off: a page whose document is served from interception (`index` below) has no
     address of its own, so Chrome counts it as public and refuses its every call to the emulators on other
     localhost ports ("A network AuthError" at sign-in, 12 Dec 2026). The app's real pages are untouched by it. */
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const errs = [], offHostAnswered = [];
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  /* One browser context per phone. `store` serves another store-firebase.js to this phone alone (a mutant,
     or the version being graded), and `index` another app page. */
  const openPhone = async (opts) => {
    opts = opts || {};
    const ctx = opts.ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errs.push(e.message));
    /* The app's service worker caches the real store-firebase.js and serves it first, so a reload or a second
       page in this context would run it instead of `store`. Every request goes to the network here, where
       `store` is served. */
    await page.setBypassServiceWorker(true);
    page.on('response', (rs) => { try { const h = new URL(rs.url()).hostname; if (h && h !== 'localhost' && h !== '127.0.0.1') offHostAnswered.push(h); } catch (e) {} });
    /* `net`: while net.offline is true, every request to the Firestore emulator fails as a lost connection
       and navigator.onLine says so (the app itself still loads, as an installed app does). */
    const store = opts.store || STORE, index = opts.index || INDEX, net = opts.net;
    if (store || index || net) {
      await page.setRequestInterception(true);
      page.on('request', (rq) => {
        const u = rq.url();
        if (net && net.offline && u.indexOf(':' + FS_PORT + '/') >= 0) { net.aborted = (net.aborted || 0) + 1; rq.abort('internetdisconnected'); return; }
        if (store && /\/app\/store-firebase\.js(\?|$)/.test(u)) rq.respond({ status: 200, contentType: 'application/javascript', body: store });
        else if (index && rq.isNavigationRequest() && /^\/app\/(index\.html)?$/.test(new URL(u).pathname)) rq.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: index });
        else rq.continue();
      });
    }
    await page.evaluateOnNewDocument(FAULTS);
    if (net) await page.evaluateOnNewDocument(() => { window.__netDown = true; });
    if (opts.hold) await page.evaluateOnNewDocument((h) => { window.__holdMat = h; }, opts.hold);
    if (opts.holdJourney) await page.evaluateOnNewDocument(() => { window.__holdJourney = true; });
    if (opts.pre) await page.evaluateOnNewDocument((o) => { Object.assign(window, o); }, opts.pre);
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

  /* ================================================================================================
     Her whole record, every category and every list in it, saved from her first phone. */
  const T0 = Date.now();
  let seq = 0;
  const weightOf = (kg, daysAgo) => ({ id: 'w' + (++seq), at: T0 - daysAgo * DAY, kg });
  const SEED = {
    weights: [weightOf(61.2, 20), weightOf(62.0, 6)],
    bp: [{ id: 'b1', at: T0 - 5 * DAY, sys: 118, dia: 76 }],
    glucose: [{ id: 'g1', at: T0 - 4 * DAY, val: 92, unit: 'mgdl', context: 'fasting' }, { id: 'g2', at: T0 - 3 * DAY, val: 128, unit: 'mgdl', context: 'post1' }],
    glucoseUnit: 'mgdl',
    urine: [{ id: 'u1', at: T0 - 4 * DAY, result: 'Negative' }],
    nausea: [{ id: 'n1', at: T0 - 9 * DAY, vomits: 1, keptFluids: true, water: 6 }],
    symptoms: [{ id: 's1', at: T0 - 2 * DAY, kind: 'Tired', note: '' }],
    supplements: [{ id: 'sp1', name: 'Folic acid' }, { id: 'sp2', name: 'Vitamin D' }],
    supplementLog: [{ id: 'sl1', at: T0 - DAY, supplementId: 'sp1' }],
    careTeam: [{ id: 'c0', name: 'City Midwives', role: 'Midwife', phone: '' }],
    conditions: { gdm: true, supplements: true },
    moodLog: [{ id: 'm1', at: T0 - DAY, mood: 'Calm', note: 'a good day' }],
  };
  const KEYS = Object.keys(SEED);
  const CATS = ['health', 'careteam', 'conditions', 'mood'];
  const email = 'maya@readfirst.test';
  const herUid = await makeAccount(email);
  let hid = '';
  const catPath = (c) => 'households/' + hid + '/mhealth/' + herUid + '/cat/' + c;
  const journeyOf = () => adminGet('households/' + hid + '/pregnancy/' + herUid);
  // Her record as the server holds it: each category's data and who it is shared with.
  const recordOf = async () => {
    const r = {};
    for (const c of CATS) { const d = await adminGet(catPath(c)); r[c] = d ? { data: d.data || {}, sharedWith: d.sharedWith || [] } : null; }
    return r;
  };
  const flat = (rec) => { const o = {}; KEYS.forEach((k) => { o[k] = null; }); CATS.forEach((c) => Object.assign(o, ((rec || {})[c] || {}).data || {})); return o; };
  const onPhone = (P) => P.evaluate((keys) => { const p = state.pregnancy || {}, o = {}; keys.forEach((k) => { o[k] = p[k] === undefined ? null : p[k]; }); return o; }, KEYS);
  const kgs = (o) => ((o && o.weights) || []).map((w) => w && w.kg).sort((a, b) => a - b);
  const plus = (list, kg) => list.concat([kg]).sort((a, b) => a - b);
  // Every key but her weights exactly as it was (which keys differ, for the failure line).
  const othersDiffer = (a, b) => KEYS.filter((k) => k !== 'weights' && canon(a[k]) !== canon(b[k]));
  const shut = (r) => ['weight', 'glucose', 'bp', 'supplements', 'nausea', 'mood', 'conditions', 'careTeam', 'careTab'].filter((k) => r[k] !== false);
  const open = (r) => ['weight', 'glucose', 'bp', 'supplements', 'nausea', 'mood', 'conditions', 'careTeam', 'careTab'].filter((k) => r[k] !== true);

  console.log('\nher first phone saves her whole record');
  const P1 = await openPhone();
  await signIn(P1, email);
  ok('(she boots into a family of her own)', await booted(P1));
  hid = await P1.evaluate(() => window.LL.householdId);
  await P1.evaluate(() => { const u = window.LL.auth.currentUser.uid; return window.LL.db.doc('households/' + window.LL.householdId).update({ ['memberInfo.' + u + '.setupDone']: true, ['memberInfo.' + u + '.name']: 'Maya', ['memberInfo.' + u + '.relationship']: 'Mama Bear' }); });
  await P1.evaluate((seed) => {
    state.pregnancy = Object.assign({ id: 'jR', ownerUid: window.LL.auth.currentUser.uid, stage: 'planning', dueDate: null,
      precon: [{ id: 'p1', text: 'Folic acid', done: false }], createdAt: Date.now() }, seed);
    persist();
  }, SEED);
  ok('(her journey reached the server)', !!(await until(journeyOf, 12000)));
  ok('(and her whole record, every category)', !!(await until(async () => canon(flat(await recordOf())) === canon(SEED), 15000)), { want: SEED, got: flat(await recordOf()) });
  await P1.browserContext().close();

  // She ticks the checklist on phone P, and that push really reaches the server.
  const tickFrom = async (P) => {
    const tick = !(((((await journeyOf()) || {}).data || {}).precon || [])[0] || {}).done;
    await P.evaluate((t) => { try { render(); } catch (e) {} state.pregnancy.precon[0].done = t; persist(); }, tick);
    return !!(await until(async () => ((((await journeyOf()) || {}).data || {}).precon || [])[0] && (await journeyOf()).data.precon[0].done === tick, 10000));
  };
  const release = (P) => P.evaluate(() => { window.__holdMat = false; (window.__heldMat || []).splice(0).forEach((f) => f()); });
  const serverAnswerHeld = (P) => until(() => P.evaluate(() => (window.__heldMat || []).length > 0), 12000);
  // Everything a precondition depends on, printed when it fails.
  const phoneState = (P) => P.evaluate(() => {
    const u = window.LL.auth.currentUser, p = state.pregnancy;
    return { signedIn: !!u, pregnancy: !!p, hers: !!(p && u && p.ownerUid === u.uid), createdAt: (p && p.createdAt) || null,
      weights: ((p && p.weights) || []).length, matReady: window.LL.matReady ? window.LL.matReady() : null, held: (window.__heldMat || []).length };
  });

  /* ================================================================================================
     A first sign-in on her second phone, the server's answer to her own read held. */
  const firstSignIn = async (label, store, opts) => {
    opts = opts || {};
    console.log('\n' + label);
    const before = await recordOf();
    const P2 = await openPhone({ hold: 'server', store });
    await signIn(P2, email);
    ok('(her second phone boots)', await booted(P2));
    ok('(her journey is on it)', !!(await until(() => P2.evaluate(() => !!(state.pregnancy && state.pregnancy.stage === 'planning')), 15000)));
    ok('(precondition: the server\'s answer to her own read is held)', !!(await serverAnswerHeld(P2)));
    ok('(precondition: her tick really went out from this phone meanwhile)', await tickFrom(P2));
    await sleep(2500); // the push debounce, the write and its echo, several times over
    const after = await recordOf();
    ok('1.1 her whole record on the server is exactly what it was', canon(after) === canon(before), { before: flat(before), after: flat(after) });
    const shareSaid = await P2.evaluate(() => window.LL.matSetShared('health', []).then((r) => r, (e) => 'threw ' + (e && e.code)));
    await sleep(1500);
    const after2 = await recordOf();
    ok('1.2 changing who sees it meanwhile is refused, and the server still holds what it held', shareSaid === false && canon(after2) === canon(before), { said: shareSaid, after: flat(after2) });
    if (opts.firstHalfOnly) { await P2.browserContext().close(); return; }
    const waiting = await P2.evaluate(() => window.__inputs());
    const tried = await P2.evaluate((kg) => window.__logWeight(kg), 70.4);
    ok('1.3 every health input waits, "' + LOADING + '" in its place, and a weight she tries to save is refused',
      !shut(waiting).length && String(waiting.said).indexOf(LOADING) >= 0 && waiting.lines.indexOf(LOADING) >= 0 && /^refused/.test(tried),
      { open: shut(waiting), said: waiting.said, lines: waiting.lines.slice(0, 4), tried });

    await release(P2);
    const want = flat(before);
    const arrived = await until(async () => canon(await onPhone(P2)) === canon(want), 10000);
    ok('2.1 once the server answers, her whole record is on that phone', !!arrived, { want, got: await onPhone(P2) });
    const opened = await P2.evaluate(() => window.__inputs());
    ok('2.2 and every input opens', !open(opened).length, { shut: open(opened) });
    const kg = 60 + (++seq) / 10;
    const saved = await P2.evaluate((x) => window.__logWeight(x), kg);
    const sent = await until(async () => { const now = flat(await recordOf()); return canon(kgs(now)) === canon(plus(kgs(want), kg)) && !othersDiffer(now, want).length; }, 10000);
    const now = flat(await recordOf());
    ok('2.3 a weight she saves through the app goes out beside the rest, which stays exactly as it was', saved === 'saved' && !!sent,
      { saved, weights: kgs(now), changed: othersDiffer(now, want) });
    await P2.browserContext().close();
  };
  await firstSignIn('1-2. a first sign-in writes none of her health before the server answers, and opens her inputs only then');

  /* ================================================================================================
     Cache then server: a phone used before, signed out, so its cache holds an older copy of her record. */
  const returningPhone = async (label, store) => {
    console.log('\n' + label);
    const tablet = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const T1 = await openPhone({ ctx: tablet, store });
    await signIn(T1, email);
    ok('(her tablet boots)', await booted(T1));
    const was = flat(await recordOf());
    ok('(and holds her whole record, so its cache does)', !!(await until(async () => canon(await onPhone(T1)) === canon(was), 12000)), { was, got: await onPhone(T1) });
    await sleep(1500); // let the cache settle on disk
    await T1.evaluate(() => window.LL.signOut());
    ok('(she signs out of it)', !!(await until(() => T1.evaluate(() => !window.LL.auth.currentUser), 10000)));
    await T1.close();

    const P3 = await openPhone({ store });
    await signIn(P3, email);
    ok('(her phone boots)', await booted(P3));
    ok('(with her whole record)', !!(await until(async () => canon(await onPhone(P3)) === canon(was), 12000)));
    await until(() => P3.evaluate(() => !window.LL.matReady || window.LL.matReady()), 10000);
    const newer = 60 + (++seq) / 10, cname = 'Dr Okafor ' + seq;
    const s1 = await P3.evaluate((x) => window.__logWeight(x), newer);
    const s2 = await P3.evaluate((n) => window.__addCare(n), cname);
    ok('(her phone saved a newer weight and a care team)', s1 === 'saved' && s2 === 'saved' && !!(await until(async () => {
      const r = flat(await recordOf()); return canon(kgs(r)) === canon(plus(kgs(was), newer)) && (r.careTeam || []).some((c) => c.name === cname);
    }, 12000)), { s1, s2 });
    await P3.browserContext().close();
    const before = await recordOf();

    const T2 = await openPhone({ ctx: tablet, hold: 'server', store });
    await signIn(T2, email);
    ok('(her tablet\'s first sign-in)', await booted(T2));
    const stale = await until(async () => canon(kgs(await onPhone(T2))) === canon(kgs(was)), 12000);
    ok('(precondition: it shows its older copy from the cache, and the server\'s answer is held)', !!stale && !!(await serverAnswerHeld(T2)),
      { was: kgs(was), got: kgs(await onPhone(T2)) });
    ok('(precondition: her tick really went out from the tablet meanwhile)', await tickFrom(T2));
    /* She tries to log a weight on the tablet meanwhile. Her health doc is written whole, so this is the write
       that would carry the older copy over the server. */
    const tried = await T2.evaluate((x) => window.__logWeight(x), 60 + (++seq) / 10);
    await sleep(2500);
    const after = await recordOf();
    ok('3.1 the server still holds her newer weight: the older copy was never written over it', canon(after.health) === canon(before.health),
      { tried, before: kgs(flat(before)), after: kgs(flat(after)) });
    ok('3.2 and the care team only the server had', canon(after.careteam) === canon(before.careteam), { before: flat(before).careTeam, after: flat(after).careTeam });
    await release(T2);
    const caught = await until(async () => canon(await onPhone(T2)) === canon(flat(before)), 10000);
    ok('3.3 once the server answers, the tablet shows her record as the server holds it', !!caught, { want: flat(before), got: await onPhone(T2) });
    await sleep(1500);
    const kept = await recordOf();
    ok('3.4 and the server holds what it held', canon(kept) === canon(before), { before: flat(before), after: flat(kept) });
    await tablet.close();
  };
  await returningPhone('3. cache then server: her tablet\'s first sign-in writes none of its older copy over the server');

  /* ================================================================================================
     A relaunch with no connection: a phone used before opens offline, relaunches that way, then reconnects. */
  const offlinePhone = async (label, store) => {
    console.log('\n' + label);
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const O1 = await openPhone({ ctx, store });
    await signIn(O1, email);
    ok('(her phone boots)', await booted(O1));
    const before = await recordOf(), was = flat(before);
    ok('(and holds her whole record, so its cache does)', !!(await until(async () => canon(await onPhone(O1)) === canon(was), 12000)));
    await sleep(1500); // let the cache settle on disk
    await O1.close();
    const net = { offline: true };
    const O2 = await openPhone({ ctx, store, net });
    if (!(await O2.evaluate(() => !!window.LL.auth.currentUser))) await signIn(O2, email);
    ok('(it opens with the server unreachable)', await booted(O2));
    ok('(precondition: it shows its cached copy, and its requests to the server fail)',
      !!(await until(async () => canon(kgs(await onPhone(O2))) === canon(kgs(was)), 12000)) && net.aborted > 0, { aborted: net.aborted });
    const waiting = await O2.evaluate(() => window.__inputs());
    const tried = await O2.evaluate((x) => window.__logWeight(x), 60 + (++seq) / 10);
    ok('4.1 every input waits, "' + OFFLINE + '" in its place, and a weight she tries to log is refused',
      !shut(waiting).length && String(waiting.said).indexOf(OFFLINE) >= 0 && /^refused/.test(tried), { open: shut(waiting), said: waiting.said, tried });
    await sleep(1500);
    /* The relaunch. A family keeps none of her health in the copy saved on the phone, so it starts from her
       journey alone, and here her own read is slower than the app (a slow cache read): she opens her trackers
       while it loads, and the app's empty defaults are in before anything of her record is. That order is what
       the held design turned into deletions. */
    await O2.evaluateOnNewDocument(() => { window.__holdMat = true; });
    await O2.reload({ waitUntil: 'domcontentloaded', timeout: 45000 });
    await O2.waitForFunction(() => !!(window.LL && window.LL.auth && window.__faultsReady), { timeout: 20000 });
    ok('(it relaunches, the server still unreachable)', await booted(O2));
    await until(() => O2.evaluate(() => !!state.pregnancy), 12000);
    await O2.evaluate(() => window.__inputs());
    const defaults = await O2.evaluate(() => { const p = state.pregnancy || {};
      return ['glucose', 'supplements', 'moodLog'].every((k) => Array.isArray(p[k]) && !p[k].length) && !!p.conditions && !Object.keys(p.conditions).length; });
    ok('(precondition: she opened her trackers before her record came back, so only empty defaults are in)', defaults, await onPhone(O2));
    net.offline = false;
    await O2.evaluate(() => { window.__netDown = false; });
    // The connection is back. The SDK finds that on its own backoff (up to a minute); this asks it now.
    await O2.evaluate(() => window.LL.db.disableNetwork().then(() => window.LL.db.enableNetwork())).catch(() => {});
    await release(O2);
    await until(() => O2.evaluate(() => !!(window.LL && window.LL.live)), 15000);
    await sleep(4000); // the server's answer, and anything a phone would write on it, several times over
    const after = flat(await recordOf());
    ok('4.2 every list on the server is as it was: glucose, supplements, mood notes, conditions and the rest',
      !othersDiffer(after, was).length && kgs(was).every((k) => kgs(after).indexOf(k) >= 0), { emptiedOrChanged: othersDiffer(after, was), weights: kgs(after) });
    ok('4.3 and her phone shows the server\'s record', !!(await until(async () => canon(await onPhone(O2)) === canon(flat(await recordOf())), 10000)),
      { server: after, phone: await onPhone(O2) });
    await ctx.close();
  };
  await offlinePhone('4. a relaunch with no connection: nothing of hers changes offline, and nothing is emptied once it reconnects');

  /* ================================================================================================
     A refused listen: her own read is refused for its first few seconds. Nothing but the phone itself
     listening again can bring her record back here: she edits only her health, so no other listener of
     the app has a reason to fire. */
  const refusedListen = async (label, store) => {
    console.log('\n' + label);
    const before = await recordOf(), was = flat(before);
    const F = await openPhone({ store });
    await F.evaluate(() => { window.__failListenUntil = Date.now() + 6000; });
    await signIn(F, email);
    ok('(her phone boots)', await booted(F));
    // Her health is listened to from boot, before her pregnancy arrives: wait for both.
    ok('(precondition: its listen to her health was refused, and her pregnancy is on it)',
      !!(await until(() => F.evaluate(() => (window.__listenFails || 0) > 0 && !!state.pregnancy), 10000)), await phoneState(F));
    const waiting = await F.evaluate(() => window.__inputs());
    const tried = await F.evaluate((x) => window.__logWeight(x), 60 + (++seq) / 10);
    const ticked = await tickFrom(F);
    const mid = await recordOf();
    ok('5.0 meanwhile every input waits, and her tick writes nothing of her health', !shut(waiting).length && /^refused/.test(tried) && ticked && canon(mid) === canon(before),
      { open: shut(waiting), tried, ticked, changed: othersDiffer(flat(mid), was), weights: kgs(flat(mid)) });
    const back = await until(async () => canon(await onPhone(F)) === canon(was), 30000);
    ok('5.1 it listens again on its own, and her whole record arrives', !!back, { want: was, got: await onPhone(F) });
    await until(() => F.evaluate(() => !window.LL.matReady || window.LL.matReady()), 10000);
    const kg = 60 + (++seq) / 10;
    const saved = await F.evaluate((x) => window.__logWeight(x), kg);
    const sent = await until(async () => { const now = flat(await recordOf()); return canon(kgs(now)) === canon(plus(kgs(was), kg)) && !othersDiffer(now, was).length; }, 12000);
    const now = flat(await recordOf());
    ok('5.2 a weight she saves then is written beside the rest, which stays as it was', saved === 'saved' && !!sent, { saved, weights: kgs(now), changed: othersDiffer(now, was) });
    await F.browserContext().close();
  };
  await refusedListen('5. a refused listen: the phone listens again, and writes nothing of hers before her record is back');

  /* ================================================================================================
     Starting or closing a pregnancy before her own read is answered. Her health is kept by her, not by the
     pregnancy, and the server's answer is folded in whole: on ece134e2 a pregnancy started meanwhile was handed
     the last one's weights, readings, conditions and care team by that answer, with nothing ever written to
     clear them, and one closed meanwhile was archived without her mood notes, which the close then deleted.
     Each section is a family of its own, so a mutant can run it again from nothing. */
  const LISTS = ['weights', 'bp', 'glucose', 'urine', 'nausea', 'symptoms', 'supplements', 'supplementLog', 'careTeam'];
  // Which of the last pregnancy's lists, and its conditions, a record still holds.
  const carried = (o) => LISTS.filter((k) => ((o && o[k]) || []).length)
    .concat(Object.keys((o && o.conditions) || {}).some((c) => o.conditions[c]) ? ['conditions'] : []);
  const familyOf = async (who, index) => {
    const uid = await makeAccount(who);
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const A = await openPhone({ ctx, index });
    await signIn(A, who);
    ok('(she boots into a family of her own)', await booted(A));
    const h = await A.evaluate(() => window.LL.householdId);
    await A.evaluate(() => { const u = window.LL.auth.currentUser.uid; return window.LL.db.doc('households/' + window.LL.householdId).update({ ['memberInfo.' + u + '.setupDone']: true, ['memberInfo.' + u + '.name']: 'Maya', ['memberInfo.' + u + '.relationship']: 'Mama Bear' }); });
    const rec = async () => {
      const r = {};
      for (const c of CATS) { const d = await adminGet('households/' + h + '/mhealth/' + uid + '/cat/' + c); r[c] = d ? { data: d.data || {}, sharedWith: d.sharedWith || [] } : null; }
      return r;
    };
    return { uid, ctx, A, rec };
  };
  const startedAfter = (P) => until(() => P.evaluate(() => !window.LL.matReady || window.LL.matReady()), 10000);
  /* Which pregnancy a phone holds. Not its id: that is routing, kept off her journey doc (PREG_META_KEYS), so a
     phone that took her journey from the server holds it with none. When it began, and the birth it ended in,
     are on the doc. */
  const which = (P) => P.evaluate(() => state.pregnancy ? { createdAt: state.pregnancy.createdAt || null, bornBabyId: state.pregnancy.bornBabyId || null } : null);

  const newPregnancy = async (label, who, index) => {
    console.log('\n' + label);
    const { ctx, A, rec } = await familyOf(who, index);
    const born = T0 - 40 * DAY, began = born - 250 * DAY;
    await A.evaluate((seed, born, began, day) => {
      state.pregnancy = Object.assign({ id: 'jB', ownerUid: window.LL.auth.currentUser.uid, stage: 'expecting', dueDate: born + 2 * day,
        lmp: born - 278 * day, bornBabyId: 'bB', birthAt: born, createdAt: began }, seed);
      persist();
    }, SEED, born, began, DAY);
    ok('(her whole record reached the server, and her last pregnancy ended in a birth)', !!(await until(async () => canon(flat(await rec())) === canon(SEED), 15000)));
    await sleep(1500); // let the cache settle on disk
    /* Closed the way an app goes: its page is left first, so Firestore's pagehide hands back the tab lease. A page
       killed without it left the relaunch waiting on a dead tab, with nothing to show (3 of 5 runs under
       interception, 12 Dec 2026). */
    await A.goto('about:blank');
    await A.close();
    const B = await openPhone({ ctx, hold: 'server', index });
    // A relaunch: she is still signed in, once the phone has read that back. Signing in again is another boot.
    if (!(await until(() => B.evaluate(() => !!window.LL.auth.currentUser), 8000))) await signIn(B, who);
    ok('(her phone relaunches)', await booted(B));
    const shown = await until(async () => canon(kgs(await onPhone(B))) === canon(kgs(SEED)), 12000);
    const held = shown && await serverAnswerHeld(B);
    // Every check below reads this phone in this state: without it they would grade something else, so stop.
    if (!ok('(precondition: it shows its cached copy, and the server\'s answer is held)', !!shown && !!held,
      { got: kgs(await onPhone(B)), phone: await phoneState(B) })) { await ctx.close(); return; }
    // 6.2 and 6.3 can only report an absence: the same check, here, finds every list and her conditions.
    const phoneHad = carried(await B.evaluate(() => JSON.parse(JSON.stringify(state.pregnancy || {})))), serverHad = carried(flat(await rec()));
    ok('6.0 the check 6.2 and 6.3 use finds the last pregnancy\'s whole health, on her phone and on the server',
      phoneHad.length === LISTS.length + 1 && serverHad.length === LISTS.length + 1, { phoneHad, serverHad });
    const due = new Date(T0 + 200 * DAY).toISOString().slice(0, 10);
    const first = await B.evaluate((d) => window.__startExpecting(d), due);
    const still = await which(B);
    ok('6.1 starting a new pregnancy waits, "' + LOADING + '", and her pregnancy is the one she had',
      /^refused/.test(first) && first.indexOf(LOADING) >= 0 && !!still && still.createdAt === began && still.bornBabyId === 'bB', { first, still });
    await release(B);
    await startedAfter(B);
    const then = /^refused/.test(first) ? await B.evaluate((d) => window.__startExpecting(d), due) : first;
    const made = await B.evaluate(() => window.__made || null);
    ok('(precondition: once it answers, she starts her new pregnancy, and it begins with none of the last one\'s health)',
      then === 'saved' && !!made && made.createdAt !== began && !made.bornBabyId && !carried(made).length,
      { then, createdAt: made && made.createdAt, bornBabyId: made && made.bornBabyId, carried: made && carried(made) });
    await sleep(2500); // the server's answer, its fold, and anything the phone writes on it
    const phone = await B.evaluate(() => JSON.parse(JSON.stringify(state.pregnancy || {})));
    ok('6.2 her new pregnancy on her phone holds none of the last one\'s weights, readings, conditions or care team, and her mood notes come with her',
      !!made && phone.id === made.id && !carried(phone).length && canon(phone.moodLog) === canon(SEED.moodLog), { id: phone.id, carried: carried(phone), moodLog: phone.moodLog || null });
    const clean = await until(async () => { const f = flat(await rec()); return !carried(f).length && canon(f.moodLog) === canon(SEED.moodLog); }, 12000);
    const f = flat(await rec());
    ok('6.3 and neither does the server', !!clean, { carried: carried(f), moodLog: f.moodLog });
    const arch = await B.evaluate(() => JSON.parse(JSON.stringify((state.pregnancyArchive || [])[0] || null)));
    ok('6.4 the last one\'s record is kept with it: every weight, her glucose and her care team',
      !!arch && arch.bornBabyId === 'bB' && canon(kgs(arch)) === canon(kgs(SEED)) && canon(arch.glucose) === canon(SEED.glucose) && canon(arch.careTeam) === canon(SEED.careTeam),
      { arch: arch && { bornBabyId: arch.bornBabyId, weights: kgs(arch), glucose: (arch.glucose || []).length, careTeam: arch.careTeam } });
    await ctx.close();
  };
  await newPregnancy('6. a new pregnancy started before the server answers takes none of the last one\'s health', 'maya6@readfirst.test');

  const closeBeforeLoad = async (label, who, index) => {
    console.log('\n' + label);
    const { uid, ctx, A, rec } = await familyOf(who, index);
    const began = T0 - 150 * DAY;
    await A.evaluate((seed, t0, began, day) => {
      state.pregnancy = Object.assign({ id: 'jC', ownerUid: window.LL.auth.currentUser.uid, stage: 'expecting', dueDate: t0 + 120 * day,
        lmp: t0 - 160 * day, journey: { saved: { 'first-kick': { at: t0 - 2 * day } } }, createdAt: began }, seed);
      persist();
    }, SEED, T0, began, DAY);
    ok('(her whole record reached the server)', !!(await until(async () => canon(flat(await rec())) === canon(SEED), 15000)));
    await ctx.close();
    const C = await openPhone({ hold: true, index });
    await signIn(C, who);
    ok('(her second phone boots, her own read slow)', await booted(C));
    const arrived = await until(async () => { const w = await which(C); return !!w && w.createdAt === began; }, 15000);
    const moodBefore = await C.evaluate(() => ((state.pregnancy || {}).moodLog || []).length);
    if (!ok('(precondition: her pregnancy is on it, and none of her health yet)', !!arrived && !moodBefore,
      { which: await which(C), moodBefore, phone: await phoneState(C) })) { await C.browserContext().close(); return; }
    const first = await C.evaluate(() => window.__closeKeep());
    await sleep(2500); // the close, its deletes and their echo
    const mood = (((await rec()).mood || {}).data || {}).moodLog || null;
    const still = await which(C);
    ok('7.1 closing it waits, "' + LOADING + '", and her pregnancy and her mood notes on the server are as they were',
      /^refused/.test(first) && first.indexOf(LOADING) >= 0 && !!still && still.createdAt === began && canon(mood) === canon(SEED.moodLog), { first, still, mood });
    await release(C);
    await startedAfter(C);
    const then = /^refused/.test(first) ? await C.evaluate(() => window.__closeKeep()) : first;
    const kept = await C.evaluate(() => JSON.parse(JSON.stringify(((state.pregnancyArchive || [])[0] || {}).moodLog || null)));
    const onServer = await until(async () => { const d = await adminGet('users/' + uid); const a = ((d && d.pregnancyArchive) || [])[0]; return !!a && canon(a.moodLog) === canon(SEED.moodLog); }, 12000);
    ok('7.2 once her record is in, closing it keeps her mood notes, on her phone and on the server',
      then === 'closed' && canon(kept) === canon(SEED.moodLog) && !!onServer, { then, kept, onServer: !!onServer });
    await C.browserContext().close();
  };
  await closeBeforeLoad('7. a pregnancy closed before the server answers keeps her mood notes', 'maya7@readfirst.test');

  /* ================================================================================================
     No pregnancy on the phone yet. A family keeps nothing of hers on the phone, so a new phone (a reinstall,
     the iOS home-screen app's own storage, a slow first read) holds none until her journey's answer comes, and
     the app boots before it does. On d3fd06dc a pregnancy started then was written over the one she had, and
     her health's answer folded that one's weights, readings, conditions and care team into it. */
  const due8 = new Date(T0 + 200 * DAY).toISOString().slice(0, 10);
  const seedOn = async (A, preg) => {
    await A.evaluate((seed, p) => { state.pregnancy = Object.assign(p, { ownerUid: window.LL.auth.currentUser.uid }, seed); persist(); }, SEED, preg);
    const h = await A.evaluate(() => window.LL.householdId), u = await A.evaluate(() => window.LL.auth.currentUser.uid);
    const journey = () => adminGet(journey.path);
    journey.path = 'households/' + h + '/pregnancy/' + u;
    return journey;
  };
  const nullDoor = async (label, who, store) => {
    console.log('\n' + label);
    const { ctx, A, rec } = await familyOf(who);
    const born = T0 - 40 * DAY, began = born - 250 * DAY;
    const journey = await seedOn(A, { id: 'jN', stage: 'expecting', dueDate: born + 2 * DAY, lmp: born - 278 * DAY, bornBabyId: 'bN', birthAt: born, createdAt: began });
    ok('(her whole record, and her pregnancy that ended in a birth, reached the server)',
      !!(await until(async () => canon(flat(await rec())) === canon(SEED) && !!(await journey()), 15000)));
    await ctx.close();
    const D = await openPhone({ store, holdJourney: true });
    await signIn(D, who);
    ok('(her new phone boots, the answer to her journey slow)', await booted(D));
    const ready = await until(() => D.evaluate(() => (window.__heldJourney || []).length > 0), 15000);
    /* Her health's answer too, where this store reads it with no pregnancy here (d3fd06dc did not: there it never
       comes). Waited for, not required, so a store that would let her start on it alone is put to the test. */
    await until(() => D.evaluate(() => !!window.__matAnswered), 8000);
    if (!ok('(precondition: no pregnancy on it, her journey\'s answer held)', !!ready && !(await which(D)),
      { phone: await phoneState(D), matAnswered: await D.evaluate(() => !!window.__matAnswered), journeyHeld: await D.evaluate(() => (window.__heldJourney || []).length) })) {
      await D.browserContext().close(); return;
    }
    const first = await D.evaluate((d) => window.__startExpecting(d), due8);
    ok('8.1 starting a pregnancy waits, "' + LOADING + '", until the server has said whether she has one',
      /^refused/.test(first) && first.indexOf(LOADING) >= 0 && !(await which(D)), { first, phone: await phoneState(D) });
    await D.evaluate(() => { window.__holdJourney = false; (window.__heldJourney || []).splice(0).forEach((f) => f()); });
    await startedAfter(D);
    const then = /^refused/.test(first) ? await D.evaluate((d) => window.__startExpecting(d), due8) : first;
    const made = await D.evaluate(() => window.__made || null);
    ok('(precondition: once it has, she starts her new pregnancy, and it begins with none of the last one\'s health)',
      then === 'saved' && !!made && made.createdAt !== began && !made.bornBabyId && !carried(made).length, { then, carried: made && carried(made) });
    await sleep(2500); // the server's answer, its fold, and anything the phone writes on it
    const phone = await D.evaluate(() => JSON.parse(JSON.stringify(state.pregnancy || {})));
    ok('8.2 on her phone it is the pregnancy she started, with none of the last one\'s health or its birth, and her mood notes',
      !!made && phone.createdAt === made.createdAt && !phone.bornBabyId && !carried(phone).length && canon(phone.moodLog) === canon(SEED.moodLog),
      { createdAt: phone.createdAt, bornBabyId: phone.bornBabyId || null, carried: carried(phone), moodLog: phone.moodLog || null });
    const onServer = async () => { const f = flat(await rec()), j = ((await journey()) || {}).data || {}; return { carried: carried(f), moodLog: f.moodLog, createdAt: j.createdAt, bornBabyId: j.bornBabyId || null }; };
    const clean = await until(async () => { const s = await onServer(); return !s.carried.length && canon(s.moodLog) === canon(SEED.moodLog) && !!made && s.createdAt === made.createdAt && !s.bornBabyId; }, 12000);
    ok('8.3 and on the server too', !!clean, await onServer());
    const arch = await D.evaluate(() => JSON.parse(JSON.stringify((state.pregnancyArchive || [])[0] || null)));
    ok('8.4 the last one is kept, with its birth and its record: every weight, her glucose and her care team',
      !!arch && arch.bornBabyId === 'bN' && canon(kgs(arch)) === canon(kgs(SEED)) && canon(arch.glucose) === canon(SEED.glucose) && canon(arch.careTeam) === canon(SEED.careTeam),
      { arch: arch && { bornBabyId: arch.bornBabyId, weights: kgs(arch), glucose: (arch.glucose || []).length, careTeam: arch.careTeam } });
    await D.browserContext().close();
  };
  await nullDoor('8. a new phone that has not heard yet: starting a pregnancy waits, and takes none of the last one\'s health', 'maya8@readfirst.test');

  /* No pregnancy on the server, and her health left behind by a phone that was offline through a close and wrote
     it later. Once the server has said so she can start one, and it takes none of what was left: on d3fd06dc it
     took all of it. */
  const leftOver = async (label, who, store, how, index) => {
    console.log('\n' + label);
    const { ctx, A, rec } = await familyOf(who);
    const journey = await seedOn(A, { id: 'jL', stage: 'expecting', dueDate: T0 + 120 * DAY, lmp: T0 - 160 * DAY, createdAt: T0 - 150 * DAY });
    ok('(her record and her pregnancy reached the server)', !!(await until(async () => canon(flat(await rec())) === canon(SEED) && !!(await journey()), 15000)));
    await ctx.close();
    await adminPut(journey.path, null); // closed on another phone; this one's health stayed behind
    ok('(her pregnancy is gone from the server, and her health is still there)', !(await journey()) && canon(flat(await rec())) === canon(SEED));
    const E = await openPhone({ store, index });
    await signIn(E, who);
    ok('(her new phone boots)', await booted(E));
    const can = await until(() => E.evaluate(() => !state.pregnancy && window.LL.matReady()), 15000);
    if (how === 'trying') {
      /* Her mood notes are hers across pregnancies, and the ones left behind are kept when she starts again; only
         her mood: the rest was the last pregnancy's. */
      if (!ok('(precondition: once the server has answered, she can start trying here)', !!can, { phone: await phoneState(E) })) { await E.browserContext().close(); return; }
      const then = await E.evaluate(() => window.__startTrying());
      const made = await E.evaluate(() => window.__made || null);
      const want = canon(SEED.moodLog);
      const kept = await until(async () => canon(flat(await rec()).moodLog) === want, 12000);
      const phone = await E.evaluate(() => JSON.parse(JSON.stringify(state.pregnancy || {})));
      ok('8.7 she starts trying, and the mood notes left behind are kept, on her phone and on the server',
        then === 'saved' && !!made && made.stage === 'planning' && canon(made.moodLog) === want && canon(phone.moodLog) === want && !!kept,
        { then, made: made && made.moodLog, phone: phone.moodLog, server: flat(await rec()).moodLog });
      const clean = await until(async () => !carried(flat(await rec())).length, 12000);
      ok('8.8 and only her mood: nothing else that was left comes with her, on her phone or on the server',
        !carried(phone).length && !!clean, { phone: carried(phone), server: carried(flat(await rec())) });
      await E.browserContext().close();
      return;
    }
    ok('8.5 once the server has answered, she can start a pregnancy here', !!can, { phone: await phoneState(E) });
    const then = await E.evaluate((d) => window.__startExpecting(d), due8);
    const made = await E.evaluate(() => window.__made || null);
    await sleep(2500);
    const phone = await E.evaluate(() => JSON.parse(JSON.stringify(state.pregnancy || {})));
    const clean = await until(async () => !carried(flat(await rec())).length, 12000);
    ok('8.6 and it holds none of what was left, on her phone or on the server',
      then === 'saved' && !!made && !carried(phone).length && !!clean, { then, phone: carried(phone), server: carried(flat(await rec())) });
    await E.browserContext().close();
  };
  await leftOver('8b. health left behind with no pregnancy: a new one takes none of it', 'maya8b@readfirst.test');
  await leftOver('8c. and starting to try over it keeps her mood notes, and only those', 'maya8c@readfirst.test', undefined, 'trying');

  /* ================================================================================================
     Each door that replaces or ends her pregnancy, and each act behind one, waits on its own: a sheet left open
     when her record went slow must not go ahead because its door was guarded. One guard at a time is taken out
     by the mutants M8 to M13. */
  const eachDoor = async (label, who, index) => {
    console.log('\n' + label);
    const { ctx, A, rec } = await familyOf(who, index);
    const began = T0 - 150 * DAY;
    await seedOn(A, { id: 'jD', stage: 'expecting', dueDate: T0 + 120 * DAY, lmp: T0 - 160 * DAY, journey: { saved: { 'first-kick': { at: T0 - 2 * DAY } } }, createdAt: began });
    ok('(her whole record reached the server)', !!(await until(async () => canon(flat(await rec())) === canon(SEED), 15000)));
    await ctx.close();
    const C = await openPhone({ hold: true, index });
    await signIn(C, who);
    ok('(her second phone boots, her own read slow)', await booted(C));
    const arrived = await until(async () => { const w = await which(C); return !!w && w.createdAt === began; }, 15000);
    if (!ok('(precondition: her pregnancy is on it, its health not yet)', !!arrived && !(await C.evaluate(() => window.LL.matReady())), { phone: await phoneState(C) })) {
      await C.browserContext().close(); return;
    }
    const steps = [
      ['9.1 the expecting sheet waits', () => C.evaluate(() => window.__door('expecting'))],
      ['9.2 the trying sheet waits', () => C.evaluate(() => window.__door('trying'))],
      ['9.3 the close sheet waits', () => C.evaluate(() => window.__door('close'))],
      ['9.4 with the expecting sheet already open, Save waits', () => C.evaluate((d) => window.__act('expecting', d), due8)],
      ['9.5 with the trying sheet already open, Start waits', () => C.evaluate(() => window.__act('trying'))],
      ['9.6 with the close sheet already open, Keep waits', () => C.evaluate(() => window.__act('close'))],
    ];
    for (const [name, run] of steps) {
      const r = await run();
      ok(name + ', "' + LOADING + '"', /^waits/.test(r) && r.indexOf(LOADING) >= 0, { r, phone: await phoneState(C) });
    }
    await C.browserContext().close();
  };
  await eachDoor('9. each door and each act that replaces or ends her pregnancy waits on its own', 'maya10@readfirst.test');

  /* ================================================================================================
     Her journey listen refused, then heard: a new phone, no pregnancy anywhere. Her listens to her own journey
     doc are refused once (a dropped connection, or the rules while her membership settles): her doors wait,
     then open on their own once it listens again (10.1, 10.2). And with the listener that asks for metadata
     hearing nothing, the journey's own listener brings the server's answer (10.3). */
  const journeyRefused = async (label, who, store, index) => {
    console.log('\n' + label);
    const { ctx } = await familyOf(who, index);
    await ctx.close();
    const E = await openPhone({ store, index, pre: { __failJourneyListens: 2 } });
    await signIn(E, who);
    ok('(her new phone boots)', await booted(E));
    const refusedNow = await until(() => E.evaluate(() => (window.__journeyListenFails || 0) > 0), 10000);
    const first = await E.evaluate(() => window.__door('expecting'));
    if (!ok('(precondition: her journey listen was refused, and she has no pregnancy here)', !!refusedNow && !(await which(E)), { phone: await phoneState(E) })) { await E.browserContext().close(); return; }
    ok('10.1 meanwhile "We\'re expecting" waits, "' + LOADING + '"', /^waits/.test(first) && first.indexOf(LOADING) >= 0, { first, phone: await phoneState(E) });
    const ready = await until(() => E.evaluate(() => window.LL.matReady()), 25000);
    const then = ready ? await E.evaluate(() => window.__door('expecting')) : null;
    ok('10.2 then it listens again on its own, and the door opens', !!ready && then === 'opened', { then, fails: await E.evaluate(() => window.__journeyListenFails), phone: await phoneState(E) });
    await E.browserContext().close();
  };
  const answerMuted = async (label, who, store, index) => {
    console.log('\n' + label);
    const { ctx } = await familyOf(who, index);
    await ctx.close();
    const E = await openPhone({ store, index, pre: { __muteAnswer: true } });
    await signIn(E, who);
    ok('(her new phone boots)', await booted(E));
    const ready = await until(() => E.evaluate(() => window.LL.matReady()), 15000);
    const then = await E.evaluate(() => window.__door('expecting'));
    ok('10.3 the journey\'s own listener brings the server\'s answer too, and the door opens', !!ready && then === 'opened', { then, phone: await phoneState(E) });
    await E.browserContext().close();
  };
  await journeyRefused('10. her journey listen refused once: the door waits, then opens on its own', 'maya11@readfirst.test');
  await answerMuted('10b. the metadata listener hears nothing: the journey listener\'s answer opens the door', 'maya11b@readfirst.test');

  ok('no page errors', errs.length === 0, errs.slice(0, 4));
  ok('nothing off localhost was ever answered', offHostAnswered.length === 0, [...new Set(offHostAnswered)]);

  /* ================================================================================================
     MUTANTS. Each takes one protection out of the store this run serves; the checks written for it must go
     red. A mutation that no longer applies is a failure too: it would prove nothing. */
  if (!STORE_FROM && !INDEX_FROM) {
    console.log('\nmutants (each must go red; a pass here is the bug)');
    const mutate = (a, b) => (REAL_STORE.indexOf(a) < 0 ? null : REAL_STORE.split(a).join(b));
    const M = {
      noSyncGuard: mutate("    if (!matLoaded || matOwner !== uidNow) return; // her own read has not been answered by the server: see matLoaded\n", ''),
      noShareGuard: mutate("    if (!matLoaded || matOwner !== u.uid) { ensureMaternalListeners(u.uid); return false; }\n", ''),
      onCachedCopy: mutate("        var first = !matLoaded && !(snap.metadata && snap.metadata.fromCache);", "        var first = !matLoaded;"),
      noWait: mutate("    return matLoaded && matOwner === u.uid;\n  };", "    return true;\n  };"),
      noRetry: mutate("        if (matOwner !== uidNow || hhRef !== ref) return;\n        matOwner = null;", "        if (matOwner !== uidNow || hhRef !== ref) return;\n        return;"),
      goneOnEcho: mutate("if (pregOwner === uidNow && pregBack) { pregOwner = null; clearPregJourneyState(); }", "if (pregOwner === uidNow) { pregOwner = null; clearPregJourneyState(); }"),
      noNullWait: mutate("    if ((!p || !p.ownerUid) && pregAnsweredFor !== hhRef) return false; // none here yet: see pregAnsweredFor\n", ''),
      noBareListen: mutate("    if (!owner) owner = uidNow;                  // none here, or none owned yet: her own (see pregAnsweredFor)\n", ''),
      noBareFold: mutate("    if (matBare && !had && owner === matOwner) Object.keys(matBare).forEach(function (k) { p[k] = matBare[k]; });\n", ''),
      noJourneyRetry: mutate("          if (ensurePregListeners._gen === gen && hhRef === ownRef && auth.currentUser && auth.currentUser.uid === uidNow) listenOwn();\n", ''),
      noJourneyAnswer: mutate("        applyingRemote = false;\n        answered(doc);\n", "        applyingRemote = false;\n"),
    };
    // And one out of the page this run serves.
    const mutateIndex = (a, b) => (REAL_INDEX.indexOf(a) < 0 ? null : REAL_INDEX.split(a).join(b));
    const MI = {
      noSwapWait: mutateIndex("function pregSwapReady(){\n  if(pregHealthReady()) return true;", "function pregSwapReady(){\n  return true;"),
      // One guard at a time: each door, then each act behind it.
      noExpectingDoor: mutateIndex("function openExpectingSetup(mode){\n  if(!pregSwapReady()) return;\n", "function openExpectingSetup(mode){\n"),
      noTryingDoor: mutateIndex("  if(!ex&&!pregSwapReady()) return;\n", ''),
      noCloseDoor: mutateIndex("  if(!pregSwapReady()) return;\n  if(p.stage==='planning'){", "  if(p.stage==='planning'){"),
      noExpectingSave: mutateIndex("function savePregnancy(){\n  if(!pregSwapReady()) return;\n", "function savePregnancy(){\n"),
      noTryingStart: mutateIndex("  if(!pregSwapReady()) return;\n  const _priorMood=", "  const _priorMood="),
      noCloseKeep: mutateIndex("  if(!pregSwapReady()){ closeSheet(); return; }\n", ''),
      noLeftMood: mutateIndex("  return (window.LL&&typeof window.LL.leftMood==='function')?window.LL.leftMood():null;\n", "  return null;\n"),
    };
    ok('M0 every mutation still applies to this store-firebase.js and index.html', Object.keys(M).every((k) => !!M[k]) && Object.keys(MI).every((k) => !!MI[k]),
      Object.keys(M).filter((k) => !M[k]).concat(Object.keys(MI).filter((k) => !MI[k])));
    // Her health and journey as the real run left them: every mutant section starts from these.
    const kept = CATS.map(catPath).concat(['households/' + hid + '/pregnancy/' + herUid]);
    const startFrom = {};
    for (const p of kept) startFrom[p] = await adminRaw(p);
    // Runs a section on a mutant with its checks counted apart, and returns what it printed.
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
    ok('(precondition: the record each mutant starts from is her whole record)', CATS.every((c) => !!startFrom[catPath(c)]));
    const redOn = (lines, ids) => ids.some((id) => lines.some((l) => l.indexOf('FAIL ' + id + ' ') >= 0));
    if (M.noSyncGuard) ok('M1 with the sync guard taken out, 1.1 goes red', redOn(await quiet(() => firstSignIn('M1. no sync guard', M.noSyncGuard, { firstHalfOnly: true })), ['1.1']));
    if (M.noShareGuard) ok('M2 with the sharing guard taken out, 1.2 goes red', redOn(await quiet(() => firstSignIn('M2. no sharing guard', M.noShareGuard, { firstHalfOnly: true })), ['1.2']));
    if (M.onCachedCopy) ok('M3 with the read counted as answered on the cached copy, 3.1 goes red', redOn(await quiet(() => returningPhone('M3. answered on the cached copy', M.onCachedCopy)), ['3.1']));
    if (M.noWait) ok('M4 with the inputs never waiting, 1.3 goes red', redOn(await quiet(() => firstSignIn('M4. inputs never wait', M.noWait)), ['1.3']));
    if (M.noWait) ok('M4 the same, with no connection: 4.1 goes red', redOn(await quiet(() => offlinePhone('M4. inputs never wait, no connection', M.noWait)), ['4.1']));
    if (M.noRetry) ok('M5 without listening again, 5.1 goes red', redOn(await quiet(() => refusedListen('M5. no listening again', M.noRetry)), ['5.1']));
    if (M.goneOnEcho) ok('M6 with any "not there" taking her journey away, 0.1 goes red', redOn(await quiet(() => startsHere('M6. cleared on the echo', 'maya9@readfirst.test', M.goneOnEcho)), ['0.1']));
    if (MI.noSwapWait) ok('M7 with starting a pregnancy never waiting for her record, 6.1 goes red', redOn(await quiet(() => newPregnancy('M7. starting never waits', 'maya6m@readfirst.test', MI.noSwapWait)), ['6.1']));
    if (MI.noSwapWait) ok('M7 the same for closing it: 7.1 goes red', redOn(await quiet(() => closeBeforeLoad('M7. closing never waits', 'maya7m@readfirst.test', MI.noSwapWait)), ['7.1']));
    const doorMutants = [
      ['M8', 'noExpectingDoor', 'the expecting sheet', '9.1'], ['M9', 'noTryingDoor', 'the trying sheet', '9.2'], ['M10', 'noCloseDoor', 'the close sheet', '9.3'],
      ['M11', 'noExpectingSave', 'Save on an open expecting sheet', '9.4'], ['M12', 'noTryingStart', 'Start on an open trying sheet', '9.5'], ['M13', 'noCloseKeep', 'Keep on an open close sheet', '9.6'],
    ];
    for (const [m, key, what, id] of doorMutants) {
      if (MI[key]) ok(m + ' with only ' + what + ' never waiting, ' + id + ' goes red',
        redOn(await quiet(() => eachDoor(m + '. ' + what + ' never waits', key.toLowerCase() + '@readfirst.test', MI[key])), [id]));
    }
    if (M.noNullWait) ok('M14 with a phone holding no pregnancy not waiting for her journey\'s answer, 8.1 goes red', redOn(await quiet(() => nullDoor('M14. no wait with no pregnancy', 'maya8m@readfirst.test', M.noNullWait)), ['8.1']));
    if (M.noBareFold) ok('M16 with her health\'s answer not folded into the pregnancy that arrives after it, 8.4 goes red', redOn(await quiet(() => nullDoor('M16. the answer kept aside is dropped', 'maya8f@readfirst.test', M.noBareFold)), ['8.4']));
    if (M.noBareListen) ok('M15 with her health not listened to while no pregnancy is here, 8.5 goes red', redOn(await quiet(() => leftOver('M15. no listening without a pregnancy', 'maya8l@readfirst.test', M.noBareListen)), ['8.5']));
    if (M.noJourneyRetry) ok('M17 with her journey listen never listening again, 10.2 goes red', redOn(await quiet(() => journeyRefused('M17. no listening again for her journey', 'maya11r@readfirst.test', M.noJourneyRetry)), ['10.2']));
    if (M.noJourneyAnswer) ok('M18 with the journey listener\'s server snapshot not counted as the answer, 10.3 goes red', redOn(await quiet(() => answerMuted('M18. only the metadata listener answers', 'maya11a@readfirst.test', M.noJourneyAnswer)), ['10.3']));
    if (MI.noLeftMood) ok('M19 with the mood left behind not kept, 8.7 goes red', redOn(await quiet(() => leftOver('M19. the mood left behind is dropped', 'maya8n@readfirst.test', undefined, 'trying', MI.noLeftMood)), ['8.7']));
  }

  await browser.close();
  serveProc.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('MHEALTH-READ-FIRST: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
