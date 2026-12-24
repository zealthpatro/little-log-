/* What she saved offline is still hers after the app closes fast (P1, Dec 2026).
 *
 * Her pregnancy journey, her private health records and a partner's edit to her shared checklist are written by
 * the debounced push alone. A save made offline, with Cubby closed within a moment of it, was gone when she opened
 * it again online: gone from the server and from her phone (docs/postmortems/2026-12-20-offline-moment-lost-on-close.md).
 * Entries and the family's record never had this gap: they are kept in a copy written at once (the outbox) and put
 * back at the next boot. These three now are too, merged item by item with what the server holds by then.
 *
 * Real client, real rules, real Firestore and Auth emulators; each close is the page's own close, under load.
 *   J  her journey: an appointment saved offline, Cubby closed at once, opened online: on the server and on her phone
 *   H  her health: a weight saved the same way: on the server and on her phone
 *   P  his edit to her shared checklist, saved the same way on his phone: on her journey
 *   C  two phones of hers: what the closed one owed is merged item by item with what the other saved meanwhile:
 *      her delete stays deleted, her new item is added, the other phone's new item stays, and the same item
 *      changed on both: the newer edit wins and the other is kept in the log
 *   A  another account on the same phone never receives what she owed
 *   D  once the server has her health record, no copy of it is left in this phone's storage
 *   K  her journey closed on her other phone while this one owed an edit to it: it is never written back
 *   K2 the same when her write reaches the server before the listener hears it: her write alone refuses, and the
 *      next save does not write it back either
 *   K3 a journey she starts right after that is new: written, and kept
 *   L  once her pregnancy is closed, none of its health is left owed on this phone or comes back to the server
 *   S  a memory-only cache, offline: her journey listened to afresh answers "none", then online: her other
 *      phone's newer edits stand (only the server can say it holds no journey)
 *   T  her other tab, still signed in, writes nothing of hers while she deletes her account in this one
 *   X  a write of hers already on its way when she deletes her account lands before the deletion reads what to
 *      remove, so none of her health is left behind
 *
 *   node test/personal-docs-outbox-emulator.test.js              (starts both emulators itself)
 *   node test/personal-docs-outbox-emulator.test.js --self-test  (and each guard taken out turns its rows red)
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8857;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9857;
const WEB_PORT = Number(process.env.WEB_PORT) || 8858;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-owed';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-owed';
const DAY = 86400000;
const SELF_TEST = process.argv.includes('--self-test');
const BUSY = Number(process.env.OWED_BUSY || 6); // busy loops held while the page closes and opens again

let pass = 0, fail = 0;
const failed = [];
/* Inside a mutant's run its rows are printed as "| red", never FAIL: a reader (and tools/gates.js, which summarises a
   failing gate by its first FAIL line) must never take a mutant's expected red for the real run's. */
let inMutant = false;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log((inMutant ? '     |  ' : '  ') + 'ok   ' + n); }
  else { fail++; failed.push(n); console.log((inMutant ? '     |  red  ' : '  FAIL ') + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 600) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});

/* MUTANTS (--self-test). Each takes one guard out of the store the browser is served (the checkout's files stay as
   they are) and runs only its sections; each row in `red` must FAIL. An edit that no longer applies fails too. */
const MUTANTS = [
  { id: 'M1', what: 'what she owed is never read back (no replay at boot)', sections: ['J', 'H', 'P', 'C'],
    red: ['J the appointment she saved offline reaches the server', 'H the weight she saved offline reaches the server', 'P his checklist item reaches her journey', 'C her new appointment is added'],
    edits: [['    var k = owedKey(uidNow); if (!k) return null;\n    var o = null;', '    return null;\n    var o = null;']] },
  { id: 'M2', what: 'the health she owed is not put back at boot', sections: ['H'],
    red: ['H the weight she saved offline reaches the server'],
    edits: [['var m = owedM[doc.id] ? owedMergeFor', 'var m = false ? owedMergeFor'], ['var m = owedMergeFor(uidNow, owedM[cat], {}, 0,', 'var m = false && owedMergeFor(uidNow, owedM[cat], {}, 0,']] },
  { id: 'M3', what: 'the checklist he owed is not put back at boot', sections: ['P'],
    red: ['P his checklist item reaches her journey'],
    edits: [['var mergedP = owedP && owedP.owner === m && owedP.pid === pregIdOf(mRaw) ?', 'var mergedP = false ?']] },
  { id: 'M4', what: 'her copy is written whole over the server\'s (a blind write, as before)', sections: ['C'],
    red: ['C the other phone\'s new appointment is kept', 'C the same appointment changed on both: the newer edit wins'],
    edits: [['    if (owedSame(server, base) || server === undefined) return owedClone(local);', '    return owedClone(local);']] },
  { id: 'M5', what: 'what she owed is read for whoever is signed in, in any pregnancy (account key and pregnancy tag both gone; either alone blocks it)', sections: ['A'],
    red: ['A and her health never holds the first account\'s weight'],
    edits: [["return (uidNow && h) ? 'cubby-owed:' + uidNow + ':' + h : null;", "return (uidNow && h) ? 'cubby-owed:shared' : null;"],
      ['o.v === 2 && o.uid === uidNow) ? o : null;', 'o.v === 2) ? o : null;'],
      ['if (pidNow !== null && owedAll[c] && owedAll[c].pid === pidNow) owedM[c] = owedAll[c];', 'if (owedAll[c]) owedM[c] = owedAll[c];'],
      ['var pc = prev.mat && prev.mat[cat] && prev.mat[cat].pid === pid ? prev.mat[cat] : null;', 'var pc = prev.mat && prev.mat[cat] ? prev.mat[cat] : null;']] },
  { id: 'M7', what: 'her owed health outlives the pregnancy it belonged to', sections: ['L'],
    red: ['L once her pregnancy is closed, none of its health is left in this phone\'s storage'],
    edits: [["owedDrop(u.uid, ['journey', 'mat']); pregBase = pregCacheBase = undefined;", 'pregBase = pregCacheBase = undefined;'],
      ["owedDrop(u.uid, ['mat']); matBase = {}; matCacheBase = {};", 'matBase = {}; matCacheBase = {};']] },
  { id: 'M8', what: 'her account deletion does not wait for a write of hers already on its way', sections: ['X'],
    red: ['X none of her health comes back once her account is deleted'],
    edits: [['      await owedSettled(); // P1: a write of hers already on its way lands before what follows reads what to remove\n', '']] },
  { id: 'M10', what: 'an empty cache is taken as the server saying it holds no journey', sections: ['S'],
    red: ['S her other phone\'s newer change stands'],
    edits: [['          if (!(doc.metadata && (doc.metadata.fromCache || doc.metadata.hasPendingWrites))) pregNoneSeen = true;', '          pregNoneSeen = true;']] },
  { id: 'M12', what: 'a journey the server no longer holds stays on her phone (neither the listener nor her refused write lets it go)', sections: ['K'],
    red: ['K this phone no longer shows it'],
    edits: [["          if (pregOwner === uidNow && pregBack) { pregOwner = null; clearPregJourneyState(); owedDrop(uidNow, ['journey', 'mat']); }\n", ''],
      ["          applyingRemote = true; try { clearPregJourneyState(); } finally { applyingRemote = false; }\n", '']] },
  { id: 'M13', what: 'neither the listener nor her write lets a journey closed elsewhere go', sections: ['K'],
    red: ['K her closed journey is not written back from this phone'],
    edits: [["          if (pregOwner === uidNow && pregBack) { pregOwner = null; clearPregJourneyState(); owedDrop(uidNow, ['journey', 'mat']); }\n", ''],
      ["          if (!sd && (part ? part.base : pregBase)) throw owedNever('her journey was closed on another phone'); // never brought back from here\n", '']] },
  { id: 'M14', what: 'her write brings back a journey closed elsewhere (the refusal alone taken out)', sections: ['K2'],
    red: ['K2 her closed journey is not written back by her write'],
    edits: [["          if (!sd && (part ? part.base : pregBase)) throw owedNever('her journey was closed on another phone'); // never brought back from here\n", '']] },
  { id: 'M15', what: 'her write finds her journey closed but the phone keeps it until its listener hears', sections: ['K2'],
    red: ['K2 her closed journey is not written back by her write'],
    edits: [["          applyingRemote = true; try { clearPregJourneyState(); } finally { applyingRemote = false; }\n", ''],
      ["          pregOwner = null; pregBack = false; pregBase = pregCacheBase = undefined; pregNoneSeen = true; knownPregJourney = null;\n", '']] },
  { id: 'M16', what: 'her refused write clears the journey but keeps believing the server holds the old one', sections: ['K3'],
    // Either order loses it: not owed at all (gone if she closes the app), or owed against the old one (refused).
    // Only the owed row reads both; whether it also lands depends on which the runner gives.
    red: ['K3 her new journey is owed as new (nothing the server held before)'],
    edits: [["          pregOwner = null; pregBack = false; pregBase = pregCacheBase = undefined; pregNoneSeen = true; knownPregJourney = null;\n", '']] },
  { id: 'M17', what: 'a write of hers in her other tab goes on while she deletes her account (only this tab is asked)', sections: ['T'],
    red: ['T her other tab writes nothing of hers while the deletion runs', 'T nothing of her health is there once her account is deleted'],
    edits: [["      if (deletingHere(auth.currentUser) || window.__cubbyDeleting) throw new Error(DELETING_SAYS);\n", "      if (deletingAccount || window.__cubbyDeleting) throw new Error(DELETING_SAYS);\n"],
      ["        if (deletingHere(auth.currentUser) || window.__cubbyDeleting) throw new Error(DELETING_SAYS); // and once more before it commits\n", '']] },
  { id: 'M11', what: 'her account deletion leaves what she owed, and her merge log, on the phone', sections: ['X'],
    red: ['X nothing of hers is left owed on this phone, in any family, nor her merge log'],
    edits: [[" || k.indexOf('cubby-owed:' + u.uid + ':') === 0 || k === owedLostKey(u.uid)", '']] },
  { id: 'M6', what: 'what she owed stays in storage after the server has it', sections: ['H', 'D'],
    red: ['D once the server has it, no copy of her weight is left in this phone\'s storage'],
    edits: [['    if (owedSame(local, base)) return null;\n', '']] }
];

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.OWED_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-owed-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { OWED_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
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
function toValue(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'string') return { stringValue: x };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toValue) } };
  const f = {}; Object.keys(x).forEach((k) => { f[k] = toValue(x[k]); }); return { mapValue: { fields: f } };
}
async function adminGet(p) {
  const r = await fetch(FS_DOCS + p, { headers: ADMIN });
  if (r.status === 404) return null;
  const j = await r.json();
  return fromValue({ mapValue: { fields: j.fields || {} } });
}
async function adminSet(p, obj) {
  const r = await fetch(FS_DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: toValue(obj).mapValue.fields }) });
  return r.ok;
}
async function adminDelete(p) {
  const r = await fetch(FS_DOCS + p, { method: 'DELETE', headers: ADMIN });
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
    try { v = await fn(); } catch (e) { if (!/Execution context was destroyed|Cannot find context|navigated|Target closed|Session closed/.test(String(e && e.message))) throw e; v = null; }
    if (v) return v; await sleep(150);
  }
  return v;
}
const jdata = (doc) => { const d = (doc || {}).data; return typeof d === 'string' ? JSON.parse(d) : (d || {}); };
const ids = (arr) => (arr || []).map((x) => x && x.id).filter(Boolean).sort();

/* The network the page sees: the test can take it away (Firestore's requests fail, navigator.onLine says so). */
const NET = `(() => {
  try {
    const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return window.__netDown ? false : d.get.call(this); } });
  } catch (e) {}
})();`;

/* ---------- inner phase ---------- */
(async () => {
  console.log('\nwhat she saved offline is still hers after the app closes fast; real client, real rules\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')],
    { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  const REAL_STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
  ok('(the static server serves THIS checkout\'s store-firebase.js)', (await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`).then((r) => r.text()).catch(() => '')) === REAL_STORE);

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 120000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  /* A phone whose Firestore cache lives in memory only (persistence unavailable, as in some private windows): this
     checkout's firebase-init.js with its one enablePersistence call taken out. */
  const INIT_SRC = fs.readFileSync(path.join(ROOT, 'app', 'firebase-init.js'), 'utf8');
  const INIT_MEMORY = INIT_SRC.replace('db.enablePersistence({ synchronizeTabs: true }).catch(function () {});', '');
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;

  /* Load while the page closes and opens again: the close the first report caught was on a busy machine. */
  let burners = [];
  const busy = (on) => {
    if (on && !burners.length) for (let i = 0; i < BUSY; i++) burners.push(spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore' }));
    if (!on) { burners.forEach((b) => { try { b.kill('SIGTERM'); } catch (e) {} }); burners = []; }
  };
  process.on('exit', () => busy(false));
  ['SIGTERM', 'SIGINT'].forEach((sig) => process.on(sig, () => { busy(false); process.exit(1); }));
  const within = (ms, what, p) => Promise.race([p, sleep(ms).then(() => { console.log('    (' + what + ' still waiting after ' + ms + ' ms)'); return null; })]);

  const run = async (sections, served) => {
    const want = (s) => sections.indexOf(s) >= 0;
    const openPhone = async (ctx, startOffline, opts) => {
      opts = opts || {};
      ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const page = await ctx.newPage();
      page.__net = { offline: !!startOffline };
      if (startOffline) await page.evaluateOnNewDocument(() => { window.__netDown = true; });
      await page.setBypassServiceWorker(true);
      await page.setRequestInterception(true);
      page.on('request', (rq) => {
        const u = rq.url();
        if (page.__net.offline && (u.indexOf(':' + FS_PORT + '/') >= 0 || u.indexOf(':' + AUTH_PORT + '/') >= 0)) { rq.abort('internetdisconnected'); return; }
        if (served.store && /\/app\/store-firebase\.js(\?|$)/.test(u)) rq.respond({ status: 200, contentType: 'application/javascript', body: served.store });
        else if (opts.memoryCache && /\/app\/firebase-init\.js(\?|$)/.test(u)) rq.respond({ status: 200, contentType: 'application/javascript', body: INIT_MEMORY });
        else rq.continue();
      });
      await page.evaluateOnNewDocument(NET);
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 60000 });
      await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
      return page;
    };
    const offline = async (P, on) => { P.__net.offline = on; await P.evaluate((v) => { window.__netDown = v; window.dispatchEvent(new Event(v ? 'offline' : 'online')); }, on); };
    const booted = async (page) => {
      try {
        await page.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 45000 });
        return true;
      } catch (e) { return false; }
    };
    let n = 0;
    const tag = served.tag || 'p';
    const makeAccount = async (who) => {
      const email = `${who}${++n}.${tag}@owed.test`;
      const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
        { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
      if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
      return { email, uid: made.localId };
    };
    const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
    /* She signs in, her family boots, and she is expecting: a journey of her own the server has seen. */
    const mother = async (who, P) => {
      const acct = await makeAccount(who);
      P = P || await openPhone();
      await signIn(P, acct.email);
      ok('(' + who + ' boots into a family of her own)', await booted(P));
      const hid = await P.evaluate(() => window.LL.householdId);
      await startJourney(P, acct.uid);
      const jPath = 'households/' + hid + '/pregnancy/' + acct.uid;
      ok('(' + who + '\'s journey reached the server)', !!(await until(() => adminGet(jPath), 20000)));
      ok('(and this phone counts her as its owner)', !!(await until(() => P.evaluate(() => !!(window.LL.pregIsOwner && window.LL.pregIsOwner())), 20000)));
      return Object.assign(acct, { P, hid, jPath, matPath: 'households/' + hid + '/mhealth/' + acct.uid + '/cat/health' });
    };
    const startJourney = (P, u) => P.evaluate((u, D) => {
      try { closeSheet(); } catch (e) {}
      state.pregnancy = { id: 'j-' + u.slice(0, 6), ownerUid: u, stage: 'expecting', dueDate: Date.now() + 120 * D, lmp: Date.now() - 160 * D,
        cycleLen: 28, appts: [], moments: [], precon: [], createdAt: Date.now() };
      persist();
    }, u, DAY);
    /* An edit made the way the app makes one (change state, persist()), then the page closed at once: inside the
       350 ms the push waits, with the machine busy. Then the same phone opens Cubby again. */
    const editThenClose = async (P, fn, arg, peek) => {
      await within(20000, 'the edit', P.evaluate(fn, arg));
      if (peek) await peek(P);
      if (process.env.OWED_DEBUG) console.log('    [debug] owed after the edit', JSON.stringify(await owedKeys(P)).slice(0, 900));
      busy(true);
      /* Closed the way a phone closes an app it has swiped away or reclaimed: the page's process ends now, with no
         time for anything still on its way to storage. (A polite close lets Firestore's own queue reach disk.) */
      const ctx = P.browserContext();
      const cdp = await P.target().createCDPSession();
      await within(5000, 'the crash', cdp.send('Page.crash').catch(() => {}));
      await within(5000, 'the close', P.close().catch(() => {}));
      return ctx;
    };
    const reopen = async (ctx, online) => {
      const P2 = await openPhone(ctx, !online); // offline from its first request: nothing reaches the server
      if (process.env.OWED_DEBUG) P2.on('console', (m) => { const t = m.text(); if (/owed|journey|precon|mhealth/i.test(t)) console.log('    [page] ' + t.slice(0, 300)); });
      const up = await booted(P2);
      busy(false);
      if (process.env.OWED_DEBUG) { await sleep(3000); console.log('    [debug] owed after reopen', JSON.stringify(await owedKeys(P2)).slice(0, 900)); }
      return { P2, up };
    };
    const pageJourney = (P) => P.evaluate(() => { const p = state.pregnancy || {}; return { appts: (p.appts || []).map((a) => ({ id: a.id, title: a.title, note: a.note })), moments: (p.moments || []).map((m) => m.id), precon: (p.precon || []).map((x) => x.id), weights: (p.weights || []).map((w) => w.id) }; });
    const owedKeys = (P) => P.evaluate(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i) || ''; if (/^cubby-owed/.test(k)) o[k] = localStorage.getItem(k); } return o; });

    if (want('J')) {
      console.log('\nJ  her journey: saved offline, closed at once, opened online');
      const amy = await mother('amy');
      await offline(amy.P, true);
      const ctx = await editThenClose(amy.P, () => { state.pregnancy.appts.push({ id: 'ap-off', week: 20, title: 'Anatomy scan', at: Date.now() + 9 * 86400000 }); persist(); });
      const { P2, up } = await reopen(ctx, true);
      ok('J (she is still signed in, and her family boots)', up);
      const srv = await until(async () => { const a = jdata(await adminGet(amy.jPath)).appts || []; return a.some((x) => x.id === 'ap-off') ? a : null; }, 30000);
      ok('J the appointment she saved offline reaches the server', !!srv, jdata(await adminGet(amy.jPath)).appts);
      ok('J and it is on her phone', (await pageJourney(P2)).appts.some((a) => a.id === 'ap-off'), await pageJourney(P2));
      await P2.browserContext().close();
    }

    if (want('K')) {
      /* Closed on her other phone while this one, offline, held its cached journey and owed an edit to it. Opened
         online, the journey stays closed: never written back from here, gone from this phone and from what it owes. */
      console.log('\nK  her journey closed on her other phone while this one owed an edit to it');
      const kim = await mother('kim');
      await offline(kim.P, true);
      const ctx = await editThenClose(kim.P, () => { state.pregnancy.appts.push({ id: 'ap-kim', week: 20, title: 'Anatomy scan', at: Date.now() + 9 * 86400000 }); persist(); });
      ok('(her journey is closed on her other phone)', (await adminDelete(kim.jPath)) && (await adminGet(kim.jPath)) === null);
      const { P2, up } = await reopen(ctx, true);
      ok('K (she is still signed in, and her family boots)', up);
      await sleep(8000);
      ok('K her closed journey is not written back from this phone', (await adminGet(kim.jPath)) === null, await adminGet(kim.jPath));
      ok('K this phone no longer shows it', !!(await until(() => P2.evaluate(() => !state.pregnancy), 15000)), await pageJourney(P2));
      ok('K nor owes anything of it', !Object.values(await owedKeys(P2)).some((v) => v.indexOf('ap-kim') >= 0), Object.keys(await owedKeys(P2)));
      await P2.browserContext().close();
    }

    /* Her journey closed on her other phone while this one, offline, owed an edit to it; this phone opens offline
       from its cache, her journey is listened to afresh with the server's answers held, then the signal returns and
       her write, reaching the server first, finds it closed. Returns once what she owed is dropped. */
    const closedBeforeListenerHears = async (who, tag, ap) => {
      const acct = await mother(who);
      await offline(acct.P, true);
      const ctx = await editThenClose(acct.P, (id) => { state.pregnancy.appts.push({ id, week: 20, title: 'Anatomy scan', at: Date.now() + 9 * 86400000 }); persist(); }, ap);
      ok('(her journey is closed on her other phone)', (await adminDelete(acct.jPath)) && (await adminGet(acct.jPath)) === null);
      const { P2, up } = await reopen(ctx, false);
      ok(tag + ' (she is still signed in, and her family boots offline)', up);
      ok('(she owes the edit)', Object.values(await owedKeys(P2)).some((v) => v.indexOf(ap) >= 0), Object.keys(await owedKeys(P2)));
      await P2.evaluate(() => {
        const D = firebase.firestore.DocumentReference.prototype, sub = D.onSnapshot;
        window.__jListens = 0; window.__jHeld = []; window.__holdJ = true;
        D.onSnapshot = function () {
          const args = Array.prototype.slice.call(arguments), p = String(this.path || ''), me = window.LL.auth.currentUser;
          const fi = args.findIndex((a) => typeof a === 'function');
          if (!(me && fi >= 0 && /^households\/[^/]+\/pregnancy\/[^/]+$/.test(p) && p.endsWith('/' + me.uid))) return sub.apply(this, args);
          if (!args.some((a) => a && typeof a === 'object' && a.includeMetadataChanges)) window.__jListens++;
          const cb = args[fi], live = { on: true };
          args[fi] = function (doc) {
            const self = this, a = arguments;
            if (window.__holdJ && !(doc.metadata && doc.metadata.fromCache)) { window.__jHeld.push(() => { if (live.on) cb.apply(self, a); }); return; }
            return cb.apply(this, arguments);
          };
          const un = sub.apply(this, args);
          return function () { live.on = false; return un(); };
        };
        firebase.firestore().collection('households').doc(window.LL.householdId).update({ ['members.u-k2-' + Date.now()]: 'caregiver' }).catch(() => {});
      });
      ok('(her journey is listened to afresh, its server answers held)', !!(await until(() => P2.evaluate(() => window.__jListens > 0), 20000)));
      ok('(precondition: her phone still shows the journey)', !!(await until(async () => (await pageJourney(P2)).appts.some((a) => a.id === ap), 20000)), await pageJourney(P2));
      await offline(P2, false);
      const refused = await until(async () => !Object.values(await owedKeys(P2)).some((v) => v.indexOf(ap) >= 0), 40000);
      ok('(her write found it closed: what she owed of it is dropped)', !!refused, Object.keys(await owedKeys(P2)));
      return { acct, P2 };
    };

    if (want('K2')) {
      /* The same, when her write's read reaches the server before the listener's answer does (the signal's return
         starts the write at once). Her write alone must refuse, and nothing after it may write the journey back. */
      console.log('\nK2 her journey closed elsewhere: her write reaches the server before the listener hears it');
      const { acct: kat, P2 } = await closedBeforeListenerHears('kat', 'K2', 'ap-kat');
      // Her family changes again: her journey is listened to afresh, and the cache (which has heard) answers "none".
      const l2 = await P2.evaluate(() => window.__jListens);
      await P2.evaluate(() => { firebase.firestore().collection('households').doc(window.LL.householdId).update({ ['members.u-k2b-' + Date.now()]: 'caregiver' }).catch(() => {}); });
      ok('(her journey is listened to afresh again)', !!(await until(() => P2.evaluate((n) => window.__jListens > n, l2), 20000)));
      /* She edits again before the listener hears the server (an edit, not a bare save: a save with nothing changed is
         skipped once the fresh listen's cache answer has stamped what this phone knows, so it would race that answer).
         A phone that kept the journey writes it back here; one that let it go has nothing to edit. */
      await P2.evaluate(() => { if (state.pregnancy) state.pregnancy.appts.push({ id: 'ap-kat2', week: 24, title: 'Glucose test', at: Date.now() + 30 * 86400000 }); persist(); });
      await sleep(5000);
      ok('(precondition: the listener has not heard the server yet)', await P2.evaluate(() => window.__jHeld.length > 0));
      ok('K2 her closed journey is not written back by her write', (await adminGet(kat.jPath)) === null, await adminGet(kat.jPath));
      ok('K2 nor is anything of it owed any more', !Object.values(await owedKeys(P2)).some((v) => v.indexOf('ap-kat') >= 0), Object.keys(await owedKeys(P2)));
      await P2.evaluate(() => { window.__holdJ = false; window.__jHeld.splice(0).forEach((f) => f()); });
      ok('K2 and once the listener hears the server, the phone no longer shows it', !!(await until(() => P2.evaluate(() => !state.pregnancy), 15000)), await pageJourney(P2));
      await P2.browserContext().close();
    }

    if (want('K3')) {
      /* After her write lets the closed journey go, this phone holds no idea of the old one as the server's: a journey
         she starts next, before the listener has heard, is new (owed whole, base "none") and is written. She starts it
         offline, so it is owed before any write judges it (the order a busy phone gives at random otherwise). */
      console.log('\nK3 a new journey started right after her write found the old one closed');
      const { acct: kit, P2 } = await closedBeforeListenerHears('kit', 'K3', 'ap-kit');
      ok('(the old journey is gone from her phone)', await P2.evaluate(() => !state.pregnancy), await pageJourney(P2));
      await offline(P2, true);
      const created = await P2.evaluate((D) => {
        const c = Date.now();
        state.pregnancy = { id: 'j-new', ownerUid: window.LL.auth.currentUser.uid, stage: 'expecting', dueDate: Date.now() + 200 * D, lmp: Date.now() - 80 * D,
          cycleLen: 28, appts: [], moments: [], precon: [], createdAt: c };
        persist();
        return c;
      }, DAY);
      const owedNew = await until(() => P2.evaluate((c) => {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i) || ''; if (!/^cubby-owed:/.test(k)) continue;
          const j = (JSON.parse(localStorage.getItem(k) || '{}') || {}).journey;
          if (j && String(j.pid) === String(c)) return { base: j.base === undefined ? 'undefined' : j.base };
        }
        return null;
      }, created), 15000);
      ok('K3 her new journey is owed as new (nothing the server held before)', !!owedNew && owedNew.base === null, owedNew);
      await offline(P2, false);
      const landed = await until(async () => { const d = await adminGet(kit.jPath); return d && d.data && String(d.data.createdAt) === String(created) ? d : null; }, 20000);
      ok('(precondition: the listener has still not heard the server)', await P2.evaluate(() => window.__jHeld.length > 0));
      ok('K3 her new journey reaches the server', !!landed, await adminGet(kit.jPath));
      ok('K3 and stays on her phone', await P2.evaluate((c) => !!state.pregnancy && String(state.pregnancy.createdAt) === String(c), created), await pageJourney(P2));
      await P2.evaluate(() => { window.__holdJ = false; window.__jHeld.splice(0).forEach((f) => f()); });
      await P2.browserContext().close();
    }

    if (want('H')) {
      console.log('\nH  her health: a weight saved offline, closed at once, opened online');
      const bea = await mother('bea');
      ok('(her health has been read from the server)', !!(await until(() => bea.P.evaluate(() => typeof pregHealthReady === 'function' && pregHealthReady()), 20000)));
      await offline(bea.P, true);
      let kept = null;
      const ctx = await editThenClose(bea.P, () => { const p = state.pregnancy; p.weights = (p.weights || []).concat([{ id: 'w-off', at: Date.now(), kg: 64.2, unit: 'kg' }]); persist(); }, null,
        async (P) => { kept = await owedKeys(P); });
      if (want('D')) ok('D while it is owed, this phone keeps a copy of it (the matcher below finds one)', Object.values(kept || {}).some((v) => v.indexOf('w-off') >= 0), Object.keys(kept || {}));
      const { P2, up } = await reopen(ctx, true);
      ok('H (she is still signed in, and her family boots)', up);
      const srv = await until(async () => { const w = jdata(await adminGet(bea.matPath)).weights || []; return w.some((x) => x.id === 'w-off') ? w : null; }, 30000);
      ok('H the weight she saved offline reaches the server', !!srv, jdata(await adminGet(bea.matPath)));
      ok('H and it is on her phone', (await pageJourney(P2)).weights.includes('w-off'), await pageJourney(P2));
      if (want('D')) {
        const left = await until(async () => { const o = await owedKeys(P2); return Object.values(o).every((v) => v.indexOf('w-off') < 0 && v.indexOf('64.2') < 0) ? o : null; }, 15000);
        ok('D once the server has it, no copy of her weight is left in this phone\'s storage', !!left, Object.keys(await owedKeys(P2)));
      }
      await P2.browserContext().close();
    }

    if (want('P')) {
      console.log('\nP  his edit to her shared checklist, saved offline on his phone, closed at once');
      const him = await makeAccount('cal'), her = await makeAccount('dot');
      const P = await openPhone();
      await signIn(P, him.email);
      ok('(he boots into a family of his own)', await booted(P));
      const hid = await P.evaluate(() => window.LL.householdId);
      const jp = 'households/' + hid + '/pregnancy/' + her.uid;
      const now = Date.now();
      ok('(she is in his family)', await adminAddMember(hid, her.uid, 'partner'));
      ok('(her journey, shared with him)', await adminSet(jp, { ownerUid: her.uid, sharedWith: [him.uid], updatedAt: now,
        data: { id: 'j-dot', stage: 'expecting', dueDate: now + 100 * DAY, lmp: now - 180 * DAY, cycleLen: 28, appts: [], moments: [], createdAt: now - 60 * DAY,
          precon: [{ id: 'pc-1', text: 'Pack the bag', done: false, addedBy: her.uid }] } }));
      await P.reload({ waitUntil: 'networkidle2', timeout: 60000 });
      ok('(his phone shows her checklist)', !!(await until(() => P.evaluate(() => !!(state.pregnancy && (state.pregnancy.precon || []).some((x) => x.id === 'pc-1'))), 30000)));
      await offline(P, true);
      const ctx = await editThenClose(P, (u) => { state.pregnancy.precon.push({ id: 'pc-off', text: 'Install the car seat', done: false, addedBy: u }); persist(); }, him.uid);
      const { P2, up } = await reopen(ctx, true);
      ok('P (he is still signed in, and his family boots)', up);
      const srv = await until(async () => { const pc = jdata(await adminGet(jp)).precon || []; return pc.some((x) => x.id === 'pc-off') ? pc : null; }, 30000);
      ok('P his checklist item reaches her journey', !!srv, jdata(await adminGet(jp)).precon);
      ok('P and her own item is still there', !!srv && srv.some((x) => x.id === 'pc-1'), srv);
      await P2.browserContext().close();
    }

    if (want('C')) {
      console.log('\nC  two phones of hers: the closed one\'s owed edits meet what the other saved meanwhile');
      const eve = await mother('eve');
      await eve.P.evaluate(() => {
        state.pregnancy.appts.push({ id: 'ap-a', week: 12, title: 'Dating scan', note: '' }, { id: 'ap-b', week: 16, title: 'Bloods', note: 'fasting' });
        persist();
      });
      ok('(both appointments reached the server)', !!(await until(async () => ids(jdata(await adminGet(eve.jPath)).appts).join() === 'ap-a,ap-b', 40000)));
      const B = await openPhone();
      await signIn(B, eve.email);
      ok('(her second phone boots into her family)', await booted(B));
      ok('(and shows both appointments)', !!(await until(() => B.evaluate(() => ((state.pregnancy || {}).appts || []).length === 2), 30000)));
      // Phone A, offline: deletes ap-a, changes ap-b, adds ap-new. Closed at once.
      await offline(eve.P, true);
      const ctx = await editThenClose(eve.P, () => {
        const p = state.pregnancy;
        p.appts = p.appts.filter((a) => a.id !== 'ap-a');
        p.appts.find((a) => a.id === 'ap-b').note = 'from phone A';
        p.appts.push({ id: 'ap-new', week: 22, title: 'Midwife', note: '' });
        persist();
      });
      busy(false);
      await sleep(1500);
      // Phone B, online, after A's edit: adds ap-b2, and changes ap-b too (the newer edit).
      await B.evaluate(() => {
        const p = state.pregnancy;
        p.appts.push({ id: 'ap-b2', week: 30, title: 'Growth scan', note: '' });
        p.appts.find((a) => a.id === 'ap-b').note = 'from phone B';
        persist();
      });
      ok('(phone B\'s edits reached the server)', !!(await until(async () => ids(jdata(await adminGet(eve.jPath)).appts).includes('ap-b2'), 20000)));
      busy(true);
      const { P2, up } = await reopen(ctx, true);
      ok('C (phone A opens online)', up);
      const settled = await until(async () => { const a = jdata(await adminGet(eve.jPath)).appts || []; return a.some((x) => x.id === 'ap-new') ? a : null; }, 30000);
      const srv = settled || jdata(await adminGet(eve.jPath)).appts || [];
      ok('C her new appointment is added', srv.some((a) => a.id === 'ap-new'), ids(srv));
      ok('C the other phone\'s new appointment is kept', srv.some((a) => a.id === 'ap-b2'), ids(srv));
      ok('C the appointment she deleted stays deleted', !srv.some((a) => a.id === 'ap-a'), ids(srv));
      const b = srv.find((a) => a.id === 'ap-b') || {};
      ok('C the same appointment changed on both: the newer edit wins', b.note === 'from phone B', b);
      const log = await P2.evaluate(() => { const o = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i) || ''; if (/^cubby-owed-lost/.test(k)) o.push(localStorage.getItem(k)); } return o.join('\n'); });
      ok('C and the other edit is kept in the log', /from phone A/.test(log), log.slice(0, 300));
      // Logged once (a retry's repeat merge is test/owed-log-once.test.js, mutant M9).
      const lost = log.split('\n').filter(Boolean).reduce((a, l) => a.concat(JSON.parse(l)), []).filter((e) => /from phone A/.test(JSON.stringify(e.lost)));
      ok('C and kept there once, however many times the merge ran', lost.length === 1, lost);
      await sleep(1500);
      const phoneA = await pageJourney(P2);
      ok('C her phone shows the merged list', ids(phoneA.appts).join() === 'ap-b,ap-b2,ap-new', phoneA.appts);
      await P2.browserContext().close(); await B.browserContext().close();
    }

    if (want('L')) {
      console.log('\nL  her pregnancy closed while a reading was still owed');
      const liv = await mother('liv');
      ok('(her health has been read from the server)', !!(await until(() => liv.P.evaluate(() => typeof pregHealthReady === 'function' && pregHealthReady()), 20000)));
      await offline(liv.P, true);
      await liv.P.evaluate(() => { const p = state.pregnancy; p.weights = (p.weights || []).concat([{ id: 'w-liv', at: Date.now(), kg: 66.6, unit: 'kg' }]); persist(); });
      ok('(the reading is owed)', Object.values(await owedKeys(liv.P)).some((v) => v.indexOf('w-liv') >= 0), Object.keys(await owedKeys(liv.P)));
      await liv.P.evaluate(() => { const done = window.LL.pregClear(); state.pregnancy = null; persist(); return Promise.race([done, new Promise((r) => setTimeout(r, 3000))]); });
      ok('L once her pregnancy is closed, none of its health is left in this phone\'s storage', !Object.values(await owedKeys(liv.P)).some((v) => v.indexOf('w-liv') >= 0), await owedKeys(liv.P));
      await offline(liv.P, false);
      await sleep(4000);
      const back = jdata(await adminGet(liv.matPath)).weights || [];
      ok('L and it never comes back to the server', !back.some((w) => w.id === 'w-liv'), back);
      await liv.P.browserContext().close();
    }

    if (want('S')) {
      /* Only the server can say it holds no journey of hers. A cache that answers "none" says nothing: a cache kept
         in memory only (persistence unavailable) drops her journey the moment its listener is replaced. Staged on the
         real engine: her phone, memory cache, offline, holds her journey; her other phone changes one appointment and
         deletes another; on her phone, still offline, her family changes, so her journey is listened to afresh and
         the cache answers "none". Her app saves; then the signal returns. The other phone's edits must stand. */
      console.log('\nS  memory-only cache, offline: her journey listened to afresh answers "none", then online');
      const SP = await openPhone(undefined, false, { memoryCache: true });
      ok('(her phone\'s Firestore cache is in memory only)', INIT_MEMORY !== INIT_SRC);
      await SP.evaluate(() => {
        const D = firebase.firestore.DocumentReference.prototype, sub = D.onSnapshot;
        window.__jListens = 0; window.__jSnaps = [];
        D.onSnapshot = function () {
          const args = Array.prototype.slice.call(arguments), p = String(this.path || ''), me = window.LL.auth.currentUser;
          const fi = args.findIndex((a) => typeof a === 'function');
          const meta = args.some((a) => a && typeof a === 'object' && a.includeMetadataChanges);
          if (me && fi >= 0 && !meta && /^households\/[^/]+\/pregnancy\/[^/]+$/.test(p) && p.endsWith('/' + me.uid)) {
            const n = ++window.__jListens, cb = args[fi];
            args[fi] = function (doc) { window.__jSnaps.push({ n, exists: doc.exists, cache: !!(doc.metadata && doc.metadata.fromCache) }); return cb.apply(this, arguments); };
          }
          return sub.apply(this, args);
        };
      });
      const sia = await mother('sia', SP);
      await SP.evaluate(() => { const p = state.pregnancy; p.appts.push({ id: 'ap-1', week: 12, title: 'Dating scan', note: '' }, { id: 'ap-2', week: 16, title: 'Bloods', note: '' }); persist(); });
      ok('(both appointments reached the server)', !!(await until(async () => ids(jdata(await adminGet(sia.jPath)).appts).join() === 'ap-1,ap-2', 40000)));
      await sleep(1500);
      await offline(SP, true);
      await sleep(5000);
      const doc = await adminGet(sia.jPath), d = jdata(doc);
      d.appts = (d.appts || []).filter((a) => a.id !== 'ap-2').map((a) => (a.id === 'ap-1' ? Object.assign({}, a, { note: 'from phone B' }) : a));
      ok('(her other phone\'s edit is on the server)', await adminSet(sia.jPath, Object.assign({}, doc, { data: d, updatedAt: Date.now() })));
      const listens = await SP.evaluate(() => window.__jListens);
      await SP.evaluate(() => { firebase.firestore().collection('households').doc(window.LL.householdId).update({ ['members.u-sis-' + Date.now()]: 'caregiver' }).catch(() => {}); });
      const again = await until(() => SP.evaluate((n) => window.__jSnaps.find((x) => x.n > n) || null, listens), 20000);
      ok('(precondition: offline, her journey is listened to afresh and the cache answers "none")', !!again && again.exists === false && again.cache === true, { again, snaps: await SP.evaluate(() => window.__jSnaps.slice(-4)) });
      ok('(precondition: her phone still shows its older copy)', (await pageJourney(SP)).appts.some((a) => a.id === 'ap-2'), await pageJourney(SP));
      await SP.evaluate(() => persist()); // the app saves now and then: nothing of hers has changed
      await sleep(1000);
      await offline(SP, false);
      await sleep(10000);
      const srv = jdata(await adminGet(sia.jPath)).appts || [];
      ok('S her other phone\'s newer change stands', (srv.find((a) => a.id === 'ap-1') || {}).note === 'from phone B', srv);
      ok('S and what it deleted stays deleted', !srv.some((a) => a.id === 'ap-2'), ids(srv));
      ok('S and this phone shows the server\'s copy', !!(await until(async () => { const j = await pageJourney(SP); return !j.appts.some((a) => a.id === 'ap-2') && (j.appts.find((a) => a.id === 'ap-1') || {}).note === 'from phone B'; }, 15000)), await pageJourney(SP));
      await SP.browserContext().close();
    }

    if (want('X')) {
      /* Her health is written by transactions, which never join the queue her deletion's deletes go through. Staged:
         the very first write of her mood notes, a part of her health this phone has never seen on the server, is on
         its way (its read held) when she deletes her account, and the deletion's list of what to remove is handed
         back only once that write has settled. A deletion that waits for it lists the new document and removes it;
         one that does not lists without it, and the write lands after, leaving her health behind with no account. */
      console.log('\nX  a write of hers on its way when she deletes her account');
      const XP = await openPhone();
      await XP.evaluate(() => {
        const F = firebase.firestore;
        window.__txs = []; window.__txHeld = 0;
        let rel; window.__txGate = new Promise((r) => { rel = r; }); window.__releaseTx = () => rel();
        const rt = F.Firestore.prototype.runTransaction;
        F.Firestore.prototype.runTransaction = function () { const p = rt.apply(this, arguments); window.__txs.push(p); return p; };
        const tget = F.Transaction.prototype.get;
        F.Transaction.prototype.get = function (ref) {
          if (window.__holdTx && String(ref && ref.path).endsWith('/cat/mood')) { window.__txHeld++; const self = this, a = arguments; return window.__txGate.then(() => tget.apply(self, a)); }
          return tget.apply(this, arguments);
        };
        const owner = F.CollectionReference.prototype.get ? F.CollectionReference.prototype : F.Query.prototype, lget = owner.get;
        owner.get = async function () {
          const snap = await lget.apply(this, arguments);
          if (window.__holdList && /\/mhealth\/[^/]+\/cat$/.test(String(this.path || ''))) {
            window.__listed = true; window.__releaseTx(); // her write goes on now: the list it would join is already taken
            await Promise.race([Promise.all(window.__txs.map((p) => p.catch(() => {}))), new Promise((r) => setTimeout(r, 15000))]);
          }
          return snap;
        };
        /* A deletion that waits for her write is waiting by the time it has read her users doc (its step before the
           wait): her write is let go 1.5 s after that read, so a deletion that does not wait has listed her records by then. */
        const dget = F.DocumentReference.prototype.get;
        F.DocumentReference.prototype.get = function () {
          const r = dget.apply(this, arguments);
          if (window.__holdList && /^users\/[^/]+$/.test(String(this.path || ''))) r.then(() => setTimeout(() => window.__releaseTx(), 1500), () => {});
          return r;
        };
        window.__holdTx = true;
      });
      const xia = await mother('xia', XP);
      ok('(her health has been read from the server)', !!(await until(() => xia.P.evaluate(() => typeof pregHealthReady === 'function' && pregHealthReady()), 20000)));
      const catBase = 'households/' + xia.hid + '/mhealth/' + xia.uid + '/cat/';
      ok('(precondition: the first write of her mood notes is on its way, its read held)', !!(await until(() => xia.P.evaluate(() => window.__txHeld > 0), 15000)));
      ok('(and they are not on the server yet)', (await adminGet(catBase + 'mood')) === null);
      // What she owes in another family of hers, and her log of merges, are on this phone too (staged): only the deletion clears them.
      const staged = await xia.P.evaluate((u) => {
        localStorage.setItem('cubby-owed:' + u + ':another-family', JSON.stringify({ v: 2, uid: u, mat: {}, journey: { base: null, local: { appts: [] }, ats: {}, pid: '1' } }));
        localStorage.setItem('cubby-owed-lost:' + u, JSON.stringify([{ at: 1, doc: 'journey', path: 'appts', what: 'staged' }]));
        return Object.keys(localStorage).filter((k) => k.indexOf(u) >= 0 && /^cubby-owed/.test(k));
      }, xia.uid);
      ok('(her owed record in another family and her merge log are on this phone)', staged.length >= 2, staged);
      await xia.P.evaluate(() => { window.__holdList = true; window.__del = window.LL.deleteAccount().then(() => 'ok', (e) => (e && (e.code || e.message)) || String(e)); setTimeout(() => window.__releaseTx(), 20000); });
      const del = await Promise.race([xia.P.evaluate(() => window.__del), sleep(90000).then(() => 'timed out')]).catch((e) => 'threw ' + e.message);
      ok('X her account deletion finishes', del === 'ok', del);
      const owedLeft = await xia.P.evaluate((u) => Object.keys(localStorage).filter((k) => k.indexOf(u) >= 0 && /^cubby-owed/.test(k)), xia.uid).catch((e) => ['(read failed: ' + e.message + ')']);
      ok('X nothing of hers is left owed on this phone, in any family, nor her merge log', owedLeft.length === 0, owedLeft);
      ok('(precondition: the deletion read what to remove)', await Promise.race([xia.P.evaluate(() => !!window.__listed), sleep(10000).then(() => false)]).catch(() => false));
      await sleep(3000);
      const left = []; for (const c of ['health', 'careteam', 'conditions', 'mood']) if (await adminGet(catBase + c)) left.push(c);
      ok('X none of her health comes back once her account is deleted', left.length === 0, left);
      await xia.P.browserContext().close();
    }

    if (want('T')) {
      /* Her other tab, still open on her pregnancy, saves her first midwife while she deletes her account in this one.
         The deletion is held once her health is gone and before her journey is: after that the other tab hears her
         journey go and lets go of everything itself. A part the server held something in is refused as cleared; one
         that was still empty (no care team yet) has nothing to say so, and only the guard on her writes stops it.
         Nothing of hers may be written there while the deletion runs, nor be there after it. */
      console.log('\nT  she saves her midwife in her other tab while she deletes her account in this one');
      const tia = await mother('tia');
      const carePath = tia.matPath.replace(/health$/, 'careteam');
      const care = (d) => (jdata(d).careTeam || []).map((c) => c.id);
      ok('(her health has been read from the server)', !!(await until(() => tia.P.evaluate(() => typeof pregHealthReady === 'function' && pregHealthReady()), 20000)));
      ok('(her care team is on the server, empty)', !!(await until(async () => { const d = await adminGet(carePath); return d && !care(d).length; }, 20000)), await adminGet(carePath));
      const B = await openPhone(tia.P.browserContext());
      ok('(her other tab opens signed in)', await booted(B));
      ok('(and has read her health)', !!(await until(() => B.evaluate(() => typeof pregHealthReady === 'function' && pregHealthReady()), 30000)));
      await tia.P.evaluate((jPath) => {
        const D = firebase.firestore.DocumentReference, del = D.prototype.delete;
        window.__delHeld = 0; let rel; const gate = new Promise((r) => { rel = r; }); window.__releaseDel = () => rel();
        D.prototype.delete = function () {
          if (String(this.path) === jPath) { window.__delHeld++; const self = this, a = arguments; return gate.then(() => del.apply(self, a)); }
          return del.apply(this, arguments);
        };
        window.__del = window.LL.deleteAccount().then(() => 'ok', (e) => (e && (e.code || e.message)) || String(e));
        setTimeout(() => window.__releaseDel(), 60000);
      }, tia.jPath);
      ok('(precondition: the deletion has removed her health and waits at her journey)', !!(await until(() => tia.P.evaluate(() => window.__delHeld > 0), 45000)));
      ok('(precondition: her care team is gone from the server)', (await adminGet(carePath)) === null, await adminGet(carePath));
      ok('(precondition: her other tab can see the deletion running, and still holds her pregnancy)', await B.evaluate((u) => { const at = Number(localStorage.getItem('cubby-deleting:' + u)) || 0; return at > 0 && Date.now() - at < 15000 && !!state.pregnancy; }, tia.uid));
      await B.evaluate(() => { const p = state.pregnancy; p.careTeam = (p.careTeam || []).concat([{ id: 'ct-tab', name: 'Asha', role: 'Midwife' }]); persist(); });
      ok('(precondition: her other tab owes her midwife)', !!(await until(async () => Object.values(await owedKeys(B)).some((v) => v.indexOf('ct-tab') >= 0), 5000)), Object.keys(await owedKeys(B)));
      const wrote = await until(async () => care(await adminGet(carePath)).includes('ct-tab'), 12000);
      ok('T her other tab writes nothing of hers while the deletion runs', !wrote, await adminGet(carePath));
      await tia.P.evaluate(() => window.__releaseDel());
      const del = await Promise.race([tia.P.evaluate(() => window.__del), sleep(90000).then(() => 'timed out')]).catch((e) => 'threw ' + e.message);
      ok('T her account deletion finishes', del === 'ok', del);
      await sleep(5000);
      ok('T nothing of her health is there once her account is deleted', (await adminGet(carePath)) === null, await adminGet(carePath));
      await tia.P.browserContext().close();
    }

    if (want('A')) {
      console.log('\nA  another account on the same phone never receives what she owed');
      const fay = await mother('fay');
      await offline(fay.P, true);
      ok('(her health has been read from the server)', !!(await until(() => fay.P.evaluate(() => typeof pregHealthReady === 'function' && pregHealthReady()), 20000)));
      const ctx = await editThenClose(fay.P, () => { const p = state.pregnancy; p.appts.push({ id: 'ap-fay', week: 18, title: 'Fay only', note: '' }); p.weights = (p.weights || []).concat([{ id: 'w-fay', at: Date.now(), kg: 70.1, unit: 'kg' }]); persist(); });
      // The phone opens again still offline, and she signs out there.
      const { P2 } = await reopen(ctx, false);
      ok('(her phone, opened offline, still owes her weight)', Object.values(await owedKeys(P2)).some((v) => v.indexOf('w-fay') >= 0), Object.keys(await owedKeys(P2)));
      await P2.evaluate(() => Promise.race([window.LL.signOut(), new Promise((r) => setTimeout(r, 15000))]));
      await P2.reload({ waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
      await offline(P2, false);
      // Another account signs in on this phone, online, and starts a journey of her own.
      const gus = await makeAccount('gus');
      await P2.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
      await signIn(P2, gus.email);
      ok('(the other account boots into a family of her own)', await booted(P2));
      const gHid = await P2.evaluate(() => window.LL.householdId);
      // She already has a journey of her own on the server, so this phone reads it, and then her health, as hers.
      const gPath = 'households/' + gHid + '/pregnancy/' + gus.uid, gNow = Date.now();
      ok('(her own journey, already on the server)', await adminSet(gPath, { ownerUid: gus.uid, sharedWith: [], updatedAt: gNow,
        data: { stage: 'expecting', dueDate: gNow + 90 * DAY, lmp: gNow - 190 * DAY, cycleLen: 28, appts: [], moments: [], precon: [], createdAt: gNow - 50 * DAY } }));
      ok('(this phone shows it as hers)', !!(await until(() => P2.evaluate((u) => !!(state.pregnancy && state.pregnancy.ownerUid === u), gus.uid), 30000)),
        await P2.evaluate(() => ({ hid: window.LL.householdId, preg: state.pregnancy ? { owner: state.pregnancy.ownerUid, created: state.pregnancy.createdAt } : null, uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, keys: Object.keys(localStorage).filter((k) => /owed|outbox/.test(k)) })));
      await sleep(4000);
      const gSrv = jdata(await adminGet(gPath)).appts || [];
      ok('A the other account\'s journey never holds what the first one owed', !gSrv.some((a) => a.id === 'ap-fay'), ids(gSrv));
      ok('A nor does her phone', !(await pageJourney(P2)).appts.some((a) => a.id === 'ap-fay') && !(await pageJourney(P2)).weights.includes('w-fay'), await pageJourney(P2));
      ok('(her health has been read from the server)', !!(await until(() => P2.evaluate(() => typeof pregHealthReady === 'function' && pregHealthReady()), 20000)));
      await P2.evaluate(() => { const p = state.pregnancy; p.weights = (p.weights || []).concat([{ id: 'w-gus', at: Date.now(), kg: 58, unit: 'kg' }]); persist(); });
      const gMat = await until(async () => { const w = jdata(await adminGet('households/' + gHid + '/mhealth/' + gus.uid + '/cat/health')).weights || []; return w.some((x) => x.id === 'w-gus') ? w : null; }, 20000);
      ok('A and her health never holds the first account\'s weight', !!gMat && !gMat.some((x) => x.id === 'w-fay'), gMat);
      await P2.browserContext().close();
    }
  };

  const ALL = process.env.OWED_ONLY ? process.env.OWED_ONLY.split(',') : ['J', 'K', 'K2', 'K3', 'T', 'H', 'D', 'P', 'C', 'A', 'L', 'S', 'X'];
  try {
    /* OWED_STORE_FILE: grade another store-firebase.js (an older commit's) with the same rows, to see a row red there. */
    if (!process.env.OWED_MUT) await run(ALL, { tag: 'base', store: process.env.OWED_STORE_FILE ? fs.readFileSync(process.env.OWED_STORE_FILE, 'utf8') : undefined });
    if (SELF_TEST || process.env.OWED_MUT) {
      console.log('\nmutants: each guard taken out turns its rows red');
      const base = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
      for (const m of MUTANTS.filter((x) => !process.env.OWED_MUT || process.env.OWED_MUT.split(',').includes(x.id))) {
        let src = base, applied = true;
        for (const [a, b] of m.edits) { if (src.indexOf(a) < 0) { applied = false; break; } src = src.replace(a, b); }
        if (!applied) { ok('mutant ' + m.id + ' (' + m.what + ') applies to this checkout', false); continue; }
        const before = failed.length, p0 = pass, f0 = fail;
        inMutant = true;
        try { await run(m.sections, { tag: m.id.toLowerCase(), store: src }); } catch (e) { console.log('     |  (mutant run threw: ' + String(e && e.message).slice(0, 160) + ')'); }
        inMutant = false;
        const got = failed.slice(before);
        failed.length = before; pass = p0; fail = f0;
        const missing = m.red.filter((r) => got.indexOf(r) < 0);
        ok('mutant ' + m.id + ' (' + m.what + ') turns its rows red', !missing.length, { missing, got });
      }
    }
  } catch (e) {
    ok('the run finished without throwing', false, String(e && e.stack).slice(0, 500));
  }
  busy(false);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'PERSONAL-DOCS-OUTBOX: FAIL' : 'PERSONAL-DOCS-OUTBOX: PASS');
  process.exit(fail ? 1 : 0);
})();
