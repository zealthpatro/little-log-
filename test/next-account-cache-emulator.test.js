/* What one person logged on a phone before signing in never reaches the next account that signs in there.
 *
 * The REAL app/store-firebase.js client against the Firestore + Auth emulators and the real rules.
 * While nobody is signed in (or before a household exists) persist() keeps the whole state in the
 * phone's own cache, little-log-v1 (with legacy photo bytes in little-log-photos-v1), and the first
 * sign-in that makes a brand-new household copies that cache into it (buildMigrationPayload). The
 * cache was never let go after that copy, so the next account with no household of its own to sign in
 * on the same phone ran the same migration and copied the first person's babies and entries into ITS
 * new household.
 *
 *   R  Ann logs signed out, signs in (her entries reach her family), signs out; the page reloads; Bea,
 *      a new account, signs in: Bea's family holds none of Ann's babies, entries or photos
 *   T  the same in one tab with no reload (Cleo, then Dana): nothing of Cleo's reaches Dana's family,
 *      including what Cleo logged signed in, and Dana's screen shows none of it
 *   U  the same tab again, and the next person (Gail) logs her own entry signed out before she signs in:
 *      Gail's entry reaches Gail's family, Hana's babies and entries do not
 *   V  Ivy is signed out from elsewhere (another tab, a revoked session) 350 ms after logging, before her push:
 *      her screen empties, Jo signs in in that tab and gets nothing of hers, and Ivy's unsent entry still
 *      reaches Ivy's own family when she signs back in
 *   O  the copy an OLDER build left (it migrated and kept the record): the next time its owner opens this
 *      build signed in, what her family holds leaves the record, an entry no family holds stays, the copy
 *      becomes hers (her family holds its baby), and the next account gets nothing of hers
 *   O2 the same copy, and the read that would let it go never answers (the Firestore client died, T101): the
 *      next account's family and screen get nothing of it, the copy stays on the phone, and it is let go only
 *      once its owner's own family has confirmed it holds it, when the copy becomes hers
 *   O4 the older build's copy after its owner signed out on that build: Liv, first to sign in on this build, gets none of
 *      it, because a record with no say on a phone a family was attached to is nobody's to take
 *   O6 but a sign-in alone is no such evidence: Uma signed in once on an older build and never made a family, and
 *      what she logged there still reaches her own new family
 *   O3 this build's own copy: Mo's new family is written but the answer for her entry never reaches the app, so it stays
 *      on the phone; the copy was hers before anything was written, Ned's new family gets nothing of it, and a
 *      signed-out save after it sets her copy aside instead of overwriting it
 *   O5 as O3, but Max is signed out from elsewhere with no reload: nothing of hers stays in memory, the next signed-out
 *      save writes none of it, and Nia, signing in in that tab, gets none of it
 *   J  Pia joins a family by email invite with no connection and signs out before it is answered: what she logged is
 *      hers before the join is written, and Nat, the next new account there, gets none of it
 *   J2 the same for a join through an invite link, its write never answered: Noa gets none of Pip's
 *   X  Ros logs signed out on a new phone and returns to the family she already has (no migration runs): what she
 *      logged there becomes hers, and Tom, the next new account there, gets none of it
 *   S  Sal is signed in and her new family has not answered: what she saves stays hers, and Ted gets none of it
 *   W  Yara signs in over Wren with no sign-out between: Yara's new family and memory get nothing of Wren's, her
 *      family's name and taste included
 *   F  Flo's phone is too full to mark the record hers as she signs in: she is told, no family is made without it,
 *      and with space again her family gets it
 *   DL Vic deletes her account: the copies of hers and an older build's copies of the family she owns go; a copy
 *      held for anyone else stays
 *
 * --self-test then runs each of MUTANTS (below): one guard out of the store the browser is served, only its
 * sections, and the rows written for it must go red.
 *   D Mia deletes her account with an entry still unsent: no outbox of hers is left on the phone (the V outbox
 *      is for a sign-out from elsewhere, never for a deletion)
 *   K  a parent's own pre-sign-in entries still reach her own new family (the migration still works)
 *   N  a migration the server refuses keeps every entry on the phone: nothing is let go before it lands
 *   H  Nora signs out while her family's full history read (hydrateFullHistory) is still out, and it lands
 *      after: none of her older entries comes back into memory, the next signed-out save writes none of them
 *      into the phone's record, and Pam, who signs in next in that tab, finishes her sign-in into a family of
 *      her own that holds her own entry and none of Nora's, with none of Nora's in memory
 *   H2 the same read FAILS after Rosa signed out and Sue's family is attached: Sue's family is still told its
 *      history is loading (window.cubbyHistoryPending), because that failure was about Rosa's family
 *   H3 Olive signs out with that read still out, Quinn (who has older entries of her own) signs in and her family
 *      attaches, and only THEN does Olive's read land: none of Olive's entries comes into memory under Quinn or
 *      into any family Quinn owns, Quinn's own history state is untouched (still loading, memory as it was), and
 *      Quinn's own read, landing after, still brings her older entries in. H lands its read while nobody is signed
 *      in, so a guard that only asks "is anyone signed in" or "is any family attached" passes H; H3 is the case
 *      that needs the read to be for the family attached now.
 *
 * H, H2 and H3 hold the read in the SDK, not in the app: the server answers it as usual and the test decides when
 * the answer reaches the app. None of them asserts that the next account's screen boots: after a sign-out with that
 * read still out it can stay on the loader, on v370 as well, which is its own lane (the post-mortem's residual
 * risk). What they assert is where the first family's data goes.
 *
 * R also signs Ann back in at the end: everything of hers is still in her family and on her screen.
 *
 * Every "none of X" assertion uses the same matcher that first finds X in X's owner's own family.
 *
 *   node test/next-account-cache-emulator.test.js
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
const FS_PORT = Number(process.env.FS_PORT) || 8787;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9787;
const WEB_PORT = Number(process.env.WEB_PORT) || 8788;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-nextaccount';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-nextaccount';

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
/* MUTANTS (--self-test, T101). Each takes one guard out of the store the browser is served (the checkout's own file
   stays as it is) and runs only the sections written for it; each row named in `red` must FAIL. A mutation that no
   longer applies fails too: it would prove nothing. The plain suite runs first, unmutated. */
const MUTANTS = [
  { id: 'M1', what: 'a new family is given any record, whoever it is', sections: ['O2', 'O4'], red: ['O2 no family Lex owns', 'O4 no family Liv owns'],
    edits: [["    if (!recordIsFor(uid)) return { app: app, events: events, photos: photos }; // another account's copy: nothing of it (T101)\n", '']] },
  { id: 'M2', what: 'her new family never takes what she logged signed out', sections: ['K'], red: ['K her baby, her entry and her photo'],
    edits: [["    if (!takeRecordFor(user.uid) && recordOwner() === '' && recordHasData()) { var full = new Error('phone full'); full.code = 'cubby/phone-full'; throw full; }\n", '']] },
  { id: 'M3', what: 'a signed-out save overwrites a copy held for someone', sections: ['O5'], red: ['O5 Max\'s copy is kept'],
    edits: [["    if (o === null || o === '' || o === who || !recordHasData()) return true;   // nobody's, or the saver's own", '    return true;']] },
  { id: 'M4', what: 'a sign-out with no family attached keeps her in memory', sections: ['O5'], red: ['O5 nothing of hers stays in memory', 'O5 no family Nia owns'],
    edits: [['    else if (signedInAs) { try { dropFamilyFromMemory(); } catch (e) {} }\n', '']] },
  { id: 'M5', what: 'an email join never takes the record', sections: ['J'], red: ['J what she logged here is hers', 'J no family Nat owns'],
    edits: [['    takeRecordFor(user.uid);   // T101: as claimInviteLink\n', '']] },
  { id: 'M6', what: 'a join through a link never takes the record', sections: ['J2'], red: ['J2 what she logged here is hers', 'J2 no family Noa owns'],
    edits: [["    takeRecordFor(user.uid);\n    setPending(user.uid, { kind: 'join', hid: link.householdId });", "    setPending(user.uid, { kind: 'join', hid: link.householdId });"]] },
  { id: 'M7', what: 'returning to her own family never takes the record', sections: ['X'], red: ['X what she logged here before signing in is hers', 'X no family Tom owns'],
    edits: [['      takeRecordFor(user.uid);   // T101: placed in a family, so what this phone logged signed out is hers (a join or her own family copies none of it)\n', '']] },
  { id: 'M8', what: 'a sign-in alone makes an older build\'s copy nobody\'s to take', sections: ['O6'], red: ['O6 a phone where someone only signed in', 'O6 her baby and entry are in her new family'],
    edits: [["(familyEverHere() ? '!' : '')", "(localStorage.getItem('cubby-member') === '1' ? '!' : '')"]] },
  { id: 'M9', what: 'no evidence of a family is ever found', sections: ['O4'], red: ['O4 this build gives that copy no owner', 'O4 no family Liv owns'],
    edits: [['  function familyEverHere() {\n    try {\n', '  function familyEverHere() {\n    return false;\n    try {\n']] },
  { id: 'M10', what: 'an older build\'s copy never becomes hers when her family holds it', sections: ['O', 'O2'], red: ['O the older build\'s copy becomes Kim\'s', 'O2 and the copy becomes Kit\'s'],
    edits: [["    if (syncUid) claimFamilyRecord(syncUid, held);   // T101: an older build's copy of her family is hers\n", '']] },
  { id: 'M11', what: 'deleting her account leaves an older build\'s copy of the family she owns', sections: ['DL'], red: ['DL the record that was an older build\'s copy', 'DL the older build\'s copy of her family set aside'],
    edits: [[" || (ro === '!' && ownFamily && recordOfFamily(readRecordPart(LOCAL_RECORD), ownFamily))", ''],
      ["        if (ownFamily) asideKeys('!').forEach(function (k) { if (recordOfFamily(readRecordPart(k), ownFamily)) removeAside(k); });\n", '']] },
  { id: 'M12', what: 'a save while she is signed in makes her copy nobody\'s', sections: ['S'], red: ['S a save while she is signed in keeps the record hers', 'S no family Ted owns'],
    edits: [['localStorage.setItem(RECORD_OWNER, who);', "localStorage.setItem(RECORD_OWNER, '');"]] },
  { id: 'M15', what: 'a phone too full to mark the record still makes her family, without it', sections: ['F'], red: ['F no family is made without what she logged'],
    edits: [["    if (!takeRecordFor(user.uid) && recordOwner() === '' && recordHasData()) {", "    if (!takeRecordFor(user.uid) && false) {"]] },
  { id: 'M13', what: 'another account over this one keeps the account before in memory', sections: ['W'], red: ['W and nothing of Wren\'s is in Yara\'s memory'],
    edits: [[' if (switched) { if (syncUid) releaseDevicePushNoWrite(); teardown(); }', '']] },
  { id: 'M14', what: 'as M13, and a new family not given a record takes memory\'s settings', sections: ['W'], red: ['W Yara\'s new family has neither'],
    edits: [[' if (switched) { if (syncUid) releaseDevicePushNoWrite(); teardown(); }', ''],
      ['settings: unitSettings(state.settings),', 'settings: sharedSettings(),']] },
];
function mutantStore(id) {
  const m = MUTANTS.find((x) => x.id === id);
  let src = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
  if (!m) return null;
  for (const [a, b] of m.edits) { if (src.split(a).length !== 2) return null; src = src.split(a).join(b); }
  return src;
}

if (!process.env.NEXT_ACCOUNT_INNER) {
  const runOnce = (extra, capture) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-nextaccount-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, extra, { NEXT_ACCOUNT_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  const r = spawnSync(firebaseBin, [
    'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
    '--config', path.join(scratch, 'firebase.json'),
    `node ${JSON.stringify(__filename)}`
  ], { cwd: scratch, env, stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return { code: r.error ? 1 : (r.status || 0), out: (r.stdout || '') + (r.stderr || '') };
  };
  let code = runOnce({}, false).code;
  if (process.argv.includes('--self-test')) {
    console.log('\nmutants: one guard out of the served store each; the rows written for it must go red\n');
    let bad = 0;
    for (const m of MUTANTS) {
      if (!mutantStore(m.id)) { bad++; console.log('  FAIL ' + m.id + ' no longer applies to this store-firebase.js: it would prove nothing'); continue; }
      const r = runOnce({ NEXT_ACCOUNT_MUTANT: m.id, NEXT_ACCOUNT_SECTIONS: m.sections.join(',') }, true);
      const served = r.out.indexOf('ok   (' + m.id + ' is what the browser is served)') >= 0;
      const missed = m.red.filter((row) => r.out.indexOf('FAIL ' + row) < 0);
      if (served && !missed.length) console.log('  ok   ' + m.id + ' with ' + m.what + ', ' + m.red.length + ' row(s) go red');
      else {
        bad++;
        console.log('  FAIL ' + m.id + ' with ' + m.what + ': ' + (served ? 'still green: ' + JSON.stringify(missed) : 'the mutant was not served'));
        console.log(r.out.split('\n').filter((l) => /^\s+(ok|FAIL) /.test(l)).map((l) => '     |' + l).join('\n'));
      }
    }
    console.log('\nNEXT-ACCOUNT-CACHE MUTANTS: ' + (bad ? bad + ' FAIL' : 'PASS (' + MUTANTS.length + ' red)'));
    if (bad) code = 1;
  }
  process.exitCode = code;
  return;
}
const MUTANT = process.env.NEXT_ACCOUNT_MUTANT || '';
const ONLY = (process.env.NEXT_ACCOUNT_SECTIONS || '').split(',').filter(Boolean);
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
async function adminGet(p) {
  const r = await fetch(FS_DOCS + p, { headers: ADMIN });
  if (r.status === 404) return null;
  const j = await r.json();
  return fromValue({ mapValue: { fields: j.fields || {} } });
}
/* Every document in a collection, as { id, data }. */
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
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  while (Date.now() < stop) { v = await fn(); if (v) return v; await sleep(100); }
  return v;
}

/* What of one person's a household holds: her babies (by id or name), her entries (by id or note) and
   her photos (by id). The SAME matcher is first pointed at her own family, where it must find all of
   it, so an empty answer for the next account's family means something. */
async function marksIn(hid, mk) {
  const hh = (await adminGet('households/' + hid)) || {};
  const babies = ((hh.app || {}).babies || []).filter((b) => mk.babyIds.includes(b.id) || mk.babyNames.includes(b.name));
  const events = (await adminList('households/' + hid + '/events')).filter((d) => mk.eventIds.includes(d.id) || mk.notes.includes(d.data.notes));
  const photos = (await adminList('households/' + hid + '/photos')).filter((d) => mk.photoIds.includes(d.id));
  return { babies: babies.map((b) => b.name), events: events.map((d) => d.data.notes || d.id), photos: photos.map((d) => d.id) };
}
const countOf = (m) => m.babies.length + m.events.length + m.photos.length;
/* The same question of EVERY household an account owns, the one her users doc names or not: a sign-in
   that failed half way leaves a household behind that nobody points at, and what it holds still left
   the phone. */
async function ownedBy(uid) { return (await adminList('households')).filter((d) => d.data.ownerId === uid).map((d) => d.id); }
async function marksInOwned(uid, mk) {
  const out = { households: [], babies: [], events: [], photos: [] };
  for (const hid of await ownedBy(uid)) {
    const m = await marksIn(hid, mk);
    out.households.push(hid); out.babies.push(...m.babies); out.events.push(...m.events); out.photos.push(...m.photos);
  }
  return out;
}
/* The same question of what a phone has in memory (what the next account sees on screen). */
const marksOnScreen = (page, mk) => page.evaluate((k) => ({
  babies: (state.babies || []).filter((b) => k.babyIds.includes(b.id) || k.babyNames.includes(b.name)).map((b) => b.name),
  events: (state.events || []).filter((e) => k.eventIds.includes(String(e.id)) || k.notes.includes(e.notes)).map((e) => e.notes || e.id),
  photos: []
}), mk);

/* ---------- inner phase ---------- */
(async () => {
  console.log('\nwhat one person logged before signing in never reaches the next account on that phone, real client, real rules (' + (process.env.RULES_FILE ? 'RULES_FILE=' + RULES_FILE : 'firestore.rules') + ')\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')],
    { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  const servedStore = await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`).then((r) => r.text()).catch(() => '');
  ok('the static server serves THIS checkout\'s store-firebase.js, byte for byte', servedStore === fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'));
  const servedIndex = await fetch(`http://localhost:${WEB_PORT}/app/index.html`).then((r) => r.text()).catch(() => '');
  ok('and THIS checkout\'s index.html', servedIndex === fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8'));

  const MUT_STORE = MUTANT ? mutantStore(MUTANT) : null;
  if (MUTANT) ok('the mutation ' + MUTANT + ' applies', !!MUT_STORE);
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const errs = [], offHostAnswered = [], consoleErrs = [];
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  const ready = (page) => page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
  /* One browser context per phone: its own localStorage and IndexedDB, like a separate device. Two
     people on ONE phone share that context, which is the whole point here. */
  const openPhone = async () => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    if (MUT_STORE) {
      // The app's service worker would serve the real store first: every request goes to the network here.
      await page.setBypassServiceWorker(true);
      await page.setRequestInterception(true);
      page.on('request', (rq) => {
        if (/\/app\/store-firebase\.js(\?|$)/.test(rq.url())) rq.respond({ status: 200, contentType: 'application/javascript', body: MUT_STORE });
        else rq.continue();
      });
    }
    page.on('pageerror', (e) => errs.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') consoleErrs.push(m.text().slice(0, 300)); });
    page.on('response', (rs) => { try { const h = new URL(rs.url()).hostname; if (h && h !== 'localhost' && h !== '127.0.0.1') offHostAnswered.push(h); } catch (e) {} });
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
    await ready(page);
    return page;
  };
  if (MUT_STORE) {
    const probe = await openPhone();
    const got = await probe.evaluate(() => fetch('/app/store-firebase.js', { cache: 'no-store' }).then((r) => r.text()));
    ok('(' + MUTANT + ' is what the browser is served)', got === MUT_STORE);
    await probe.browserContext().close();
  }
  /* Booted AS this account: signed in as her, the door gone, and the family on screen is the one her own
     users/{uid} doc names on the server. window.LL.householdId alone was not enough: sign-out used to leave the
     last account's id there, so a phone still on its way in read as booted into the previous family. Teardown
     clears it now (test/stale-family-memory-emulator.test.js); the server check stays, as the stronger proof. */
  const booted = async (page, uid, ms) => {
    const stop = Date.now() + (ms || 45000);
    while (Date.now() < stop) {
      const on = await page.evaluate(() => ({ uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: window.LL.householdId || null, door: !!document.getElementById('llAuthOv') }));
      if (on.uid === uid && on.hid && !on.door) {
        const u = await adminGet('users/' + uid);
        if (u && u.householdId === on.hid) return true;
      }
      await sleep(200);
    }
    const why = await page.evaluate(() => ({ uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: window.LL.householdId || null, door: ((document.getElementById('llAuthOv') || {}).innerText || '').slice(0, 200) }));
    console.log('    (not booted as ' + uid + ': ' + JSON.stringify(why) + ', server users doc: ' + JSON.stringify(await adminGet('users/' + uid)) + ')');
    return false;
  };
  const makeAccount = async (email) => {
    const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
      { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
    if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
    return made.localId;
  };
  const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
  /* Sign out the way the app's "Log out" does (doLogout -> window.LL.signOut), then wait for the door. */
  const signOut = async (page) => {
    await page.evaluate(() => window.LL.signOut());
    try {
      await page.waitForFunction(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv'), { timeout: 15000 });
      return true;
    } catch (e) { return false; }
  };
  const hidOf = async (uid) => ((await adminGet('users/' + uid)) || {}).householdId || null; // the server's word, never the page's
  const cacheOf = (page) => page.evaluate(() => {
    let s = null, p = null;
    try { s = JSON.parse(localStorage.getItem('little-log-v1') || 'null'); } catch (e) {}
    try { p = JSON.parse(localStorage.getItem('little-log-photos-v1') || 'null'); } catch (e) {}
    return { events: ((s && s.events) || []).map((e) => ({ id: String(e.id), notes: e.notes, authorId: e.authorId })), babies: ((s && s.babies) || []).map((b) => ({ id: b.id, name: b.name })), photos: Object.keys(p || {}) };
  });
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  /* She logs on the phone while nobody is signed in: a baby and an entry, the way the app writes them
     (addEvent -> persist -> little-log-v1). A legacy photo cache rides along where asked: the photo
     key is only ever written by a pre-Firebase build now, and the migration still reads it. */
  const logSignedOut = (page, tag, opts) => page.evaluate((t, png, o) => {
    const b = { id: 'b' + t.toLowerCase(), name: 'Baby-of-' + t, birth: Date.now() - 20 * 86400000, sex: 'F', routines: [], doctors: [], allergies: [] };
    if (!(o && o.keepBabies)) { state.babies = [b]; state.activeBabyId = b.id; } else { state.babies.push(b); state.activeBabyId = b.id; }
    const id = addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 3600000, notes: t + '-before-sign-in' });
    if (o && o.photo) localStorage.setItem('little-log-photos-v1', JSON.stringify({ ['p' + t.toLowerCase()]: png }));
    return { babyId: b.id, babyName: b.name, eventId: String(id), note: t + '-before-sign-in', photoId: (o && o.photo) ? 'p' + t.toLowerCase() : null };
  }, tag, PNG, opts || {});
  const marksFrom = (logged, extra) => ({
    babyIds: [logged.babyId], babyNames: [logged.babyName],
    eventIds: [logged.eventId].concat((extra && extra.eventIds) || []), notes: [logged.note].concat((extra && extra.notes) || []),
    photoIds: logged.photoId ? [logged.photoId] : []
  });
  /* A slow full-history read, staged in the SDK and not in the app, from the next document on: every one-shot read
     of a family's whole events collection (hydrateFullHistory's get) is answered by the server as usual, and its
     answer reaches the app only when the test says so: heldRead(page, n, 'land') hands the snapshot over, 'fail'
     an error. A read's state turns 'landed' or 'failed' a task AFTER the app's own handlers have run on it, so a
     wait on that state is a wait for the app to have taken the answer. */
  const holdHistoryReads = (page) => page.evaluateOnNewDocument(() => {
    window.__heldReads = [];
    window.__releaseRead = (n, how) => { const r = window.__heldReads[n]; if (!r || r.state !== 'held') return false; r.go(how); return true; };
    const t = setInterval(() => {
      const f = window.firebase && window.firebase.firestore;
      if (!f || !f.Query || !f.CollectionReference) return;
      clearInterval(t);
      const orig = f.Query.prototype.get;
      f.Query.prototype.get = function () {
        const p = orig.apply(this, arguments);
        if (!(this instanceof f.CollectionReference) || !/\/events$/.test(this.path || '')) return p;
        const rec = { path: this.path, state: 'held' };
        window.__heldReads.push(rec);
        return new Promise((res, rej) => {
          rec.go = (how) => p.then((v) => {
            if (how === 'fail') rej(Object.assign(new Error('the held history read failed (staged by the test)'), { code: 'unavailable' }));
            else res(v);
            setTimeout(() => { rec.state = how === 'fail' ? 'failed' : 'landed'; }, 0);
          }, (e) => { rej(e); setTimeout(() => { rec.state = 'failed'; }, 0); });
        });
      };
    }, 2);
  });
  /* From the next document on, while zz-hold-entry-acks is set: every write of a family entry goes to the server as
     usual, and its acknowledgement never reaches the app. */
  const holdEntryAcks = (page) => page.evaluateOnNewDocument(() => {
    const t = setInterval(() => {
      const f = window.firebase && window.firebase.firestore;
      if (!f || !f.DocumentReference) return;
      clearInterval(t);
      const orig = f.DocumentReference.prototype.set;
      f.DocumentReference.prototype.set = function () {
        const p = orig.apply(this, arguments);
        if (localStorage.getItem('zz-hold-entry-acks') && /^households\/[^/]+\/events\//.test(this.path || '')) { p.catch(() => {}); return new Promise(() => {}); }
        return p;
      };
    }, 2);
  });
  /* From the next document on, while zz-hold-joins is set: a batched write (a join, a new family) is never sent and
     never answered, as with no connection and the app closed before one came. window.__heldJoins counts them. */
  const holdJoins = (page) => page.evaluateOnNewDocument(() => {
    const t = setInterval(() => {
      const f = window.firebase && window.firebase.firestore;
      if (!f || !f.WriteBatch) return;
      clearInterval(t);
      const orig = f.WriteBatch.prototype.commit;
      f.WriteBatch.prototype.commit = function () {
        if (!localStorage.getItem('zz-hold-joins')) return orig.apply(this, arguments);
        window.__heldJoins = (window.__heldJoins || 0) + 1;
        return new Promise(() => {});
      };
    }, 2);
  });
  const ownerOf = (page) => page.evaluate(() => localStorage.getItem('cubby-record-owner'));
  const waitSheet = async (page, ms) => {
    try { await page.waitForFunction(() => { const s = document.getElementById('sheet'); return !!(s && s.classList.contains('show') && /invited/i.test(s.innerText)); }, { timeout: ms || 20000 }); return true; }
    catch (e) { return false; }
  };
  const tapSheet = (page, label) => page.evaluate((l) => {
    const b = [...document.querySelectorAll('#sheet button')].find((x) => x.textContent.trim() === l);
    if (!b) return false; b.click(); return true;
  }, label);
  const heldReads = (page) => page.evaluate(() => ({ reads: (window.__heldReads || []).map((r) => ({ path: r.path, state: r.state })), pending: window.cubbyHistoryPending }));
  const heldRead = async (page, n, how) => {
    const went = await page.evaluate((i, h) => window.__releaseRead(i, h), n, how);
    const want = how === 'fail' ? 'failed' : 'landed';
    return went && !!(await until(async () => ((await heldReads(page)).reads[n] || {}).state === want, 10000));
  };

  /* ================================================================================================ */
  if (want('R')) {
  console.log('R. Ann logs signed out, signs in, signs out; the page reloads; Bea signs in on the same phone');
    const P = await openPhone();
    const ann = await logSignedOut(P, 'Ann', { photo: true });
    await sleep(700);
    const c0 = await cacheOf(P);
    ok('(Ann\'s baby, entry and photo are in the phone\'s cache)', c0.events.some((e) => e.id === ann.eventId) && c0.babies.some((b) => b.id === ann.babyId) && c0.photos.includes(ann.photoId), c0);
    const annUid = await makeAccount('ann@nextaccount.test');
    /* What the record holds at the first moment her family is attached (the first household snapshot sets
       window.LL.householdId), before the full history read that could also let it go (letGoOfHeldHere). */
    await P.evaluate(() => {
      let v = window.LL.householdId;
      Object.defineProperty(window.LL, 'householdId', { configurable: true, get() { return v; },
        set(x) { if (x && !window.__recordAtAttach) window.__recordAtAttach = { record: localStorage.getItem('little-log-v1') || '', photos: localStorage.getItem('little-log-photos-v1') || '' }; v = x; } });
    });
    await signIn(P, 'ann@nextaccount.test');
    ok('Ann signs in and boots into a family of her own', await booted(P, annUid));
    const hidA = await hidOf(annUid);
    const mk = marksFrom(ann);
    const inA = await until(async () => { const m = await marksIn(hidA, mk); return countOf(m) === 3 ? m : null; }, 10000);
    ok('(the matcher finds Ann\'s baby, entry and photo in Ann\'s own family)', !!inA, await marksIn(hidA, mk));
    const atAttach = await P.evaluate(() => window.__recordAtAttach || null);
    ok('R the record let go of Ann\'s copy at the migration itself, before her family\'s first snapshot',
      !!atAttach && !atAttach.record.includes(ann.eventId) && !atAttach.record.includes(ann.babyId) && !atAttach.photos.includes(ann.photoId), atAttach);
    ok('Ann signs out', await signOut(P));
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const beaUid = await makeAccount('bea@nextaccount.test');
    await signIn(P, 'bea@nextaccount.test');
    ok('Bea, a new account with no family, signs in on Ann\'s phone and boots into a family of her own', await booted(P, beaUid));
    const hidB = await hidOf(beaUid);
    ok('(Bea\'s family is not Ann\'s)', hidB && hidB !== hidA, { hidA, hidB });
    await sleep(1500); // anything the boot would write has landed
    const inB = await marksInOwned(beaUid, mk);
    ok('R no family Bea owns holds any of Ann\'s babies', inB.babies.length === 0, inB);
    ok('R none of Ann\'s entries', inB.events.length === 0, inB);
    ok('R none of Ann\'s photos', inB.photos.length === 0, inB);
    const scrB = await marksOnScreen(P, mk);
    ok('R and Bea\'s screen shows none of Ann\'s', countOf(scrB) === 0, scrB);
    const c1 = await cacheOf(P);
    ok('R (Ann\'s pre-sign-in copy no longer waits in the phone\'s cache)', !c1.events.some((e) => e.id === ann.eventId) && !c1.babies.some((b) => b.id === ann.babyId) && !c1.photos.includes(ann.photoId), c1);
    ok('Bea signs out', await signOut(P));
    await signIn(P, 'ann@nextaccount.test');
    ok('Ann signs back in on her phone, into her own family', await booted(P, annUid) && (await hidOf(annUid)) === hidA);
    const back = await until(async () => { const m = await marksIn(hidA, mk); return countOf(m) === 3 ? m : null; }, 10000);
    ok('R everything of Ann\'s is still in her family: her baby, her entry, her photo', !!back, await marksIn(hidA, mk));
    const backScr = await until(async () => { const m = await marksOnScreen(P, mk); return (m.babies.length === 1 && m.events.length === 1) ? m : null; }, 10000);
    ok('R and on her screen', !!backScr, await marksOnScreen(P, mk));
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('T')) {
  console.log('\nT. the same in one tab: Cleo logs signed out, signs in, logs signed in, signs out; Dana signs in, no reload');
    const P = await openPhone();
    const cleo = await logSignedOut(P, 'Cleo');
    await sleep(700);
    const cleoUid = await makeAccount('cleo@nextaccount.test');
    await signIn(P, 'cleo@nextaccount.test');
    ok('Cleo signs in and boots into a family of her own', await booted(P, cleoUid));
    const hidC = await hidOf(cleoUid);
    const signedInId = String(await P.evaluate(() => addEvent({ type: 'feed', method: 'bottle', amount: 90, time: Date.now() - 600000, notes: 'Cleo-signed-in' })));
    const mk = marksFrom(cleo, { eventIds: [signedInId], notes: ['Cleo-signed-in'] });
    const inC = await until(async () => { const m = await marksIn(hidC, mk); return (m.babies.length === 1 && m.events.length === 2) ? m : null; }, 10000);
    ok('(the matcher finds Cleo\'s baby and both her entries in Cleo\'s own family)', !!inC, await marksIn(hidC, mk));
    ok('Cleo signs out', await signOut(P));
    const danaUid = await makeAccount('dana@nextaccount.test');
    await signIn(P, 'dana@nextaccount.test');
    ok('Dana signs in in the same tab and boots into a family of her own', await booted(P, danaUid));
    const hidD = await hidOf(danaUid);
    ok('(Dana\'s family is not Cleo\'s)', hidD && hidD !== hidC, { hidC, hidD });
    await sleep(1500);
    const inD = await marksInOwned(danaUid, mk);
    ok('T no family Dana owns holds any of Cleo\'s babies', inD.babies.length === 0, inD);
    ok('T none of Cleo\'s entries, signed out or signed in', inD.events.length === 0, inD);
    const scrD = await marksOnScreen(P, mk);
    ok('T and Dana\'s screen shows none of Cleo\'s', countOf(scrD) === 0, scrD);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('U')) {
  console.log('\nU. one tab: Hana signs in and out; Gail logs her own entry signed out, then signs in');
    const P = await openPhone();
    const hana = await logSignedOut(P, 'Hana');
    await sleep(700);
    const hanaUid = await makeAccount('hana@nextaccount.test');
    await signIn(P, 'hana@nextaccount.test');
    ok('Hana signs in and boots into a family of her own', await booted(P, hanaUid));
    const hidH = await hidOf(hanaUid);
    const signedInId = String(await P.evaluate(() => addEvent({ type: 'feed', method: 'bottle', amount: 70, time: Date.now() - 500000, notes: 'Hana-signed-in' })));
    const mkH = marksFrom(hana, { eventIds: [signedInId], notes: ['Hana-signed-in'] });
    ok('(the matcher finds Hana\'s baby and both her entries in Hana\'s own family)',
      !!(await until(async () => { const m = await marksIn(hidH, mkH); return (m.babies.length === 1 && m.events.length === 2) ? m : null; }, 10000)), await marksIn(hidH, mkH));
    ok('Hana signs out', await signOut(P));
    const gail = await logSignedOut(P, 'Gail', { keepBabies: true });
    await sleep(700);
    const gailUid = await makeAccount('gail@nextaccount.test');
    await signIn(P, 'gail@nextaccount.test');
    ok('Gail signs in and boots into a family of her own', await booted(P, gailUid));
    const hidG = await hidOf(gailUid);
    ok('(Gail\'s family is not Hana\'s)', hidG && hidG !== hidH, { hidH, hidG });
    await sleep(1500);
    const mkG = marksFrom(gail);
    const gailIn = await until(async () => { const m = await marksIn(hidG, mkG); return (m.babies.length === 1 && m.events.length === 1) ? m : null; }, 10000);
    ok('U Gail\'s own baby and entry, logged before she signed in, reach Gail\'s family', !!gailIn, await marksIn(hidG, mkG));
    const inG = await marksInOwned(gailUid, mkH);
    ok('U no family Gail owns holds any of Hana\'s babies', inG.babies.length === 0, inG);
    ok('U none of Hana\'s entries', inG.events.length === 0, inG);
    const scrG = await marksOnScreen(P, mkH);
    ok('U and Gail\'s screen shows none of Hana\'s', countOf(scrG) === 0, scrG);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('V')) {
  console.log('\nV. Ivy is signed out from elsewhere a moment after logging; Jo signs in in that tab; Ivy comes back');
    const P = await openPhone();
    const ivyUid = await makeAccount('ivy@nextaccount.test');
    await signIn(P, 'ivy@nextaccount.test');
    ok('Ivy signs in and boots into a family of her own', await booted(P, ivyUid));
    const hidI = await hidOf(ivyUid);
    const bIvy = { id: 'bivy', name: 'Baby-of-Ivy', birth: Date.now() - 30 * 86400000, sex: 'M', routines: [], doctors: [], allergies: [] };
    await P.evaluate((b) => { state.babies = [b]; state.activeBabyId = b.id; persist(); }, bIvy);
    ok('(her baby reached her family)', !!(await until(async () => ((((await adminGet('households/' + hidI)) || {}).app || {}).babies || []).some((b) => b.id === 'bivy'), 8000)));
    /* Logged, then signed out from elsewhere before the 350 ms push: auth.signOut() straight away, the way
       another tab's sign-out or a revoked session reaches this one (no LL.signOut, so no flush). */
    const ivyId = String(await P.evaluate(() => { const id = addEvent({ type: 'feed', method: 'bottle', amount: 50, time: Date.now() - 300000, notes: 'Ivy-unsent' }); window.LL.auth.signOut(); return id; }));
    ok('(signed out, the door is up)', !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv')), 10000)));
    await sleep(800);
    ok('(her entry had not reached her family when auth went)', !(await adminGet('households/' + hidI + '/events/' + ivyId)));
    const mkI = { babyIds: ['bivy'], babyNames: ['Baby-of-Ivy'], eventIds: [ivyId], notes: ['Ivy-unsent'], photoIds: [] };
    const scrI = await marksOnScreen(P, mkI);
    ok('V nothing of Ivy\'s is left in memory after the sign-out', countOf(scrI) === 0, scrI);
    const joUid = await makeAccount('jo@nextaccount.test');
    await signIn(P, 'jo@nextaccount.test');
    ok('Jo signs in in the same tab and boots into a family of her own', await booted(P, joUid));
    await P.evaluate(() => addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 60000, notes: 'Jo-own' })); // her own first entry: a push
    await sleep(2000);
    const inJ = await marksInOwned(joUid, mkI);
    ok('V no family Jo owns holds any of Ivy\'s babies or entries', inJ.babies.length + inJ.events.length === 0, inJ);
    const scrJ = await marksOnScreen(P, mkI);
    ok('V and Jo\'s screen shows none of Ivy\'s', countOf(scrJ) === 0, scrJ);
    ok('Jo signs out', await signOut(P));
    await signIn(P, 'ivy@nextaccount.test');
    ok('Ivy signs back in', await booted(P, ivyUid));
    const landed = await until(async () => adminGet('households/' + hidI + '/events/' + ivyId), 12000);
    ok('V the entry she logged before she was signed out reaches her own family', !!landed && landed.notes === 'Ivy-unsent', landed);
    ok('V authored by her', !!landed && landed.authorId === ivyUid, landed && landed.authorId);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('O')) {
  console.log('\nO. the copy an older build left: Kim opens this build signed in, then Lia signs in on her phone');
    const P = await openPhone();
    const kim = await logSignedOut(P, 'Kim');
    await sleep(700);
    const kimRecord = await P.evaluate(() => localStorage.getItem('little-log-v1'));
    const kimUid = await makeAccount('kim@nextaccount.test');
    await signIn(P, 'kim@nextaccount.test');
    ok('Kim signs in and boots into a family of her own', await booted(P, kimUid));
    const hidK = await hidOf(kimUid);
    const mkK = marksFrom(kim);
    ok('(the matcher finds Kim\'s baby and entry in Kim\'s own family)', !!(await until(async () => { const m = await marksIn(hidK, mkK); return (m.babies.length === 1 && m.events.length === 1) ? m : null; }, 10000)), await marksIn(hidK, mkK));
    /* What a build without this fix leaves on the phone: it copied the record and kept it, byte for byte.
       Staged by writing back exactly the record it read, plus one entry somebody logged signed out that no
       family holds yet (it must never be let go). */
    const strangerId = 'strangerk' + Date.now().toString(36);
    // An older build never writes cubby-record-owner, so its copy has no say (CEO review of #86: staged for real now).
    await P.evaluate((r, sid) => { const s = JSON.parse(r); s.events.push({ id: sid, type: 'diaper', kind: 'dirty', time: Date.now() - 900000, notes: 'Nobody-yet' }); localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.removeItem('cubby-record-owner'); }, kimRecord, strangerId);
    ok('(the older build\'s copy is on the phone again)', (await cacheOf(P)).events.some((e) => e.id === kim.eventId));
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    ok('Kim opens this build, still signed in', await booted(P, kimUid));
    const gone = await until(async () => { const c = await cacheOf(P); return (!c.events.some((e) => e.id === kim.eventId) && !c.babies.some((b) => b.id === kim.babyId)) ? c : null; }, 12000);
    ok('O what her family already holds leaves the phone\'s record', !!gone, await cacheOf(P));
    ok('O the entry no family holds yet stays on the phone', (await cacheOf(P)).events.some((e) => e.id === strangerId), await cacheOf(P));
    const sayK = await P.evaluate(() => localStorage.getItem('cubby-record-owner'));
    ok('O the older build\'s copy becomes Kim\'s once her family is read and holds its baby', sayK === kimUid, sayK);
    ok('Kim signs out', await signOut(P));
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const liaUid = await makeAccount('lia@nextaccount.test');
    await signIn(P, 'lia@nextaccount.test');
    ok('Lia signs in on Kim\'s phone and boots into a family of her own', await booted(P, liaUid));
    await sleep(1500);
    const inL = await marksInOwned(liaUid, mkK);
    ok('O no family Lia owns holds any of Kim\'s babies or entries', inL.babies.length + inL.events.length === 0, inL);
    const scrL = await marksOnScreen(P, mkK);
    ok('O and Lia\'s screen shows none of Kim\'s', countOf(scrL) === 0, scrL);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('O2')) {
  console.log('\nO2. the same older build\'s copy, and Kit\'s family\'s full history read never answers; Lex signs in on her phone');
    /* What O caught once in CI (14 Dec 2026, T101): the Firestore client asserted and died, so the read that lets
       Kim's copy go never answered, and Lia's new family was given Kim's baby and entry. Staged here every time:
       the read is held and never released while Kim is signed in. Kim's copy may only ever reach Kim's family. */
    const P = await openPhone();
    const kim = await logSignedOut(P, 'Kit');
    await sleep(700);
    const kimRecord = await P.evaluate(() => localStorage.getItem('little-log-v1'));
    const kimUid = await makeAccount('kit@nextaccount.test');
    await signIn(P, 'kit@nextaccount.test');
    ok('Kit signs in and boots into a family of her own', await booted(P, kimUid));
    const hidK = await hidOf(kimUid);
    const mkK = marksFrom(kim);
    ok('(the matcher finds Kit\'s baby and entry in Kit\'s own family)', !!(await until(async () => { const m = await marksIn(hidK, mkK); return (m.babies.length === 1 && m.events.length === 1) ? m : null; }, 10000)), await marksIn(hidK, mkK));
    const strangerId = 'strangero' + Date.now().toString(36);
    // An older build never writes cubby-record-owner, so a phone that only ran one has none.
    await P.evaluate((r, sid) => { const s = JSON.parse(r); s.events.push({ id: sid, type: 'diaper', kind: 'dirty', time: Date.now() - 900000, notes: 'Nobody-yet-2' }); localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.removeItem('cubby-record-owner'); }, kimRecord, strangerId);
    ok('(the older build\'s copy is on the phone again)', (await cacheOf(P)).events.some((e) => e.id === kim.eventId));
    await holdHistoryReads(P);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    ok('Kit opens this build, still signed in', await booted(P, kimUid));
    const out = await until(async () => { const h = await heldReads(P); return h.reads.length ? h : null; }, 10000);
    ok('(her family\'s full history read is out and never answers)', !!out && out.reads[0].state === 'held' && /\/events$/.test(out.reads[0].path), out);
    await sleep(1500);
    const still = await cacheOf(P);
    ok('(so her copy is still on the phone: nothing has confirmed her family holds it)', still.events.some((e) => e.id === kim.eventId) && still.babies.some((b) => b.id === kim.babyId), still);
    const say = await P.evaluate(() => localStorage.getItem('cubby-record-owner'));
    ok('O2 an older build\'s copy on a phone a family was attached to is nobody\'s to take, before any answer comes', say === '!', say);
    ok('Kit signs out', await signOut(P));
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const liaUid = await makeAccount('lex@nextaccount.test');
    await signIn(P, 'lex@nextaccount.test');
    ok('Lex signs in on Kit\'s phone and boots into a family of her own', await booted(P, liaUid));
    const hidL = await hidOf(liaUid);
    ok('(Lex\'s family is not Kit\'s)', !!hidL && hidL !== hidK, { hidL, hidK });
    await sleep(1500); // anything the sign-in would write has landed
    const inL = await marksInOwned(liaUid, mkK);
    ok('O2 no family Lex owns holds any of Kit\'s babies or entries', inL.babies.length + inL.events.length === 0, inL);
    const strangerInL = hidL ? await adminGet('households/' + hidL + '/events/' + strangerId) : null;
    ok('O2 nor the entry that sat in Kit\'s copy', !strangerInL, strangerInL);
    const scrL = await marksOnScreen(P, mkK);
    ok('O2 and Lex\'s screen shows none of Kit\'s', countOf(scrL) === 0, scrL);
    const kept = await cacheOf(P);
    ok('O2 Kit\'s copy is kept on the phone, not wiped: her baby, her entry, and the entry no family holds',
      kept.events.some((e) => e.id === kim.eventId) && kept.babies.some((b) => b.id === kim.babyId) && kept.events.some((e) => e.id === strangerId), kept);
    ok('Lex signs out', await signOut(P));
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    await signIn(P, 'kit@nextaccount.test');
    ok('Kit signs back in on her phone, into her own family', await booted(P, kimUid) && (await hidOf(kimUid)) === hidK);
    // This time her family's read answers: what it holds leaves the phone, and only that.
    const mine = await until(async () => { const h = await heldReads(P); const i = h.reads.findIndex((r) => r.state === 'held'); return i >= 0 ? i : null; }, 10000);
    ok('(her family\'s full history read lands this time)', mine !== null && await heldRead(P, mine, 'land'), await heldReads(P));
    const gone = await until(async () => { const c = await cacheOf(P); return (!c.events.some((e) => e.id === kim.eventId) && !c.babies.some((b) => b.id === kim.babyId)) ? c : null; }, 12000);
    ok('O2 then what her family holds leaves the phone\'s record', !!gone, await cacheOf(P));
    ok('O2 and the entry no family holds still stays on the phone', (await cacheOf(P)).events.some((e) => e.id === strangerId), await cacheOf(P));
    const sayKit = await P.evaluate(() => localStorage.getItem('cubby-record-owner'));
    ok('O2 and the copy becomes Kit\'s: her family holds its baby', sayKit === kimUid, sayKit);
    const back = await marksIn(hidK, mkK);
    ok('O2 everything of Kit\'s is still in her family', back.babies.length === 1 && back.events.length === 1, back);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('O4')) {
  console.log('\nO4. the older build\'s copy, and its owner signed out on that build; Liv is the first to sign in on this one');
    /* Nothing tells Jen's copy from what someone logged signed out, except that a family has been attached on this
       phone: then a record with no say is nobody's to take (the skeptic's finding 1 on the first T101 round). A
       sign-in alone is not that evidence (O6). */
    const P = await openPhone();
    const jen = await logSignedOut(P, 'Jen');
    await sleep(700);
    const jenRecord = await P.evaluate(() => localStorage.getItem('little-log-v1'));
    const jenUid = await makeAccount('jen@nextaccount.test');
    await signIn(P, 'jen@nextaccount.test');
    ok('Jen signs in and boots into a family of her own', await booted(P, jenUid));
    const hidJ = await hidOf(jenUid);
    const mkJ = marksFrom(jen);
    ok('(the matcher finds Jen\'s baby and entry in Jen\'s own family)', !!(await until(async () => { const m = await marksIn(hidJ, mkJ); return (m.babies.length === 1 && m.events.length === 1) ? m : null; }, 10000)), await marksIn(hidJ, mkJ));
    ok('Jen signs out', await signOut(P));
    // What an older build leaves after she signs out there: the record it copied and kept, and no say about it.
    await P.evaluate((r) => { localStorage.setItem('little-log-v1', r); localStorage.removeItem('cubby-record-owner'); }, jenRecord);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const say = await P.evaluate(() => localStorage.getItem('cubby-record-owner'));
    ok('O4 this build gives that copy no owner: it is nobody\'s to take', say === '!', say);
    const livUid = await makeAccount('liv@nextaccount.test');
    await signIn(P, 'liv@nextaccount.test');
    ok('Liv signs in on Jen\'s phone and boots into a family of her own', await booted(P, livUid));
    await sleep(1500);
    const inV = await marksInOwned(livUid, mkJ);
    ok('O4 no family Liv owns holds Jen\'s baby or entry', inV.babies.length + inV.events.length === 0, inV);
    ok('O4 Jen\'s copy is kept on the phone, not wiped', (await cacheOf(P)).events.some((e) => e.id === jen.eventId), await cacheOf(P));
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('O3')) {
  console.log('\nO3. Mo logs signed out and makes a new family, but the server never acknowledges her entry; Ned signs in on her phone');
    /* This build's own copy, the shape of the CI failure: her entry is written to her new family, and the answer
       that would let it go from the phone never reaches the app (held in the SDK). */
    const P = await openPhone();
    await holdEntryAcks(P);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const mo = await logSignedOut(P, 'Mo');
    await sleep(700);
    const say0 = await P.evaluate(() => localStorage.getItem('cubby-record-owner'));
    ok('O3 what she logs signed out is nobody\'s yet', say0 === '', say0);
    await P.evaluate(() => localStorage.setItem('zz-hold-entry-acks', '1'));
    const moUid = await makeAccount('mo@nextaccount.test');
    await signIn(P, 'mo@nextaccount.test');
    // Her sign-in waits on that answer too, so it never finishes here: the server's word says her family exists.
    const hidM = await until(() => hidOf(moUid), 20000);
    ok('Mo signs in and the server names a family of her own', !!hidM && (((await adminGet('households/' + hidM)) || {}).ownerId === moUid), hidM);
    const mkM = marksFrom(mo);
    ok('(her entry reaches her family on the server)', !!(await until(async () => adminGet('households/' + hidM + '/events/' + mo.eventId), 10000)));
    await sleep(1500);
    const held = await cacheOf(P);
    ok('(its answer never reached the app, so her entry is still on the phone)', held.events.some((e) => e.id === mo.eventId), held);
    const say1 = await P.evaluate(() => localStorage.getItem('cubby-record-owner'));
    ok('O3 the copy was made hers before her family was written', say1 === moUid, say1);
    ok('Mo signs out', await signOut(P));
    await P.evaluate(() => localStorage.removeItem('zz-hold-entry-acks'));
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const nedUid = await makeAccount('ned@nextaccount.test');
    await signIn(P, 'ned@nextaccount.test');
    ok('Ned signs in on Mo\'s phone and boots into a family of his own', await booted(P, nedUid));
    await sleep(1500);
    const inN = await marksInOwned(nedUid, mkM);
    ok('O3 no family Ned owns holds Mo\'s entry or baby', inN.babies.length + inN.events.length === 0, inN);
    const scrN = await marksOnScreen(P, mkM);
    ok('O3 and Ned\'s screen shows none of Mo\'s', countOf(scrN) === 0, scrN);
    ok('O3 her entry is kept on the phone, not wiped', (await cacheOf(P)).events.some((e) => e.id === mo.eventId), await cacheOf(P));
    // Ned deletes his account here: what this phone keeps for Mo is not his to take with him.
    const del = await P.evaluate(() => window.LL.deleteAccount().then(() => 'resolved', (e) => String((e && (e.code || e.message)) || e)));
    const nedOut = del === 'resolved' && !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser), 15000));
    await sleep(800);
    const afterDel = await cacheOf(P);
    ok('O3 Ned deleting his account leaves Mo\'s kept entry on the phone', nedOut && afterDel.events.some((e) => e.id === mo.eventId), { del, afterDel });
    // Then someone logs on the phone signed out: that save must not overwrite what is kept for Mo.
    const nedId = String(await P.evaluate(() => addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 60000, notes: 'Someone-signed-out' })));
    const kept = await until(async () => P.evaluate((mid) => Object.keys(localStorage).filter((k) => k.indexOf('little-log-held:') === 0).some((k) => (localStorage.getItem(k) || '').includes(mid)), mo.eventId), 8000);
    const rec = await cacheOf(P);
    ok('O3 a signed-out save after it sets Mo\'s copy aside, kept on the phone, and writes only its own', nedOut && !!kept && rec.events.some((e) => e.id === nedId) && !rec.events.some((e) => e.id === mo.eventId), { kept, rec });
    const say2 = await P.evaluate(() => localStorage.getItem('cubby-record-owner'));
    ok('O3 and that save is nobody\'s yet', say2 === '', say2);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('O5')) {
  console.log('\nO5. as O3, and Max is signed out from elsewhere with no reload; someone logs signed out; Nia signs in in that tab');
    /* Her new family's sign-in never finished, so no family was attached when she was signed out: memory still
       held what she logged, and the next signed-out save wrote it into the record as nobody's (second skeptic, 3). */
    const P = await openPhone();
    await holdEntryAcks(P);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const max = await logSignedOut(P, 'Max');
    await sleep(700);
    await P.evaluate(() => localStorage.setItem('zz-hold-entry-acks', '1'));
    const maxUid = await makeAccount('max@nextaccount.test');
    await signIn(P, 'max@nextaccount.test');
    const hidX = await until(() => hidOf(maxUid), 20000);
    ok('Max signs in and the server names a family of her own', !!hidX);
    await sleep(1500);
    await P.evaluate(() => window.LL.auth.signOut());
    ok('Max is signed out from elsewhere', !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser), 15000)));
    await P.evaluate(() => localStorage.removeItem('zz-hold-entry-acks'));
    const mkX = marksFrom(max);
    const scr0 = await marksOnScreen(P, mkX);
    ok('O5 nothing of hers stays in memory', countOf(scr0) === 0, scr0);
    const sid = String(await P.evaluate(() => addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 60000, notes: 'After-Max' })));
    const rec = await until(async () => { const c = await cacheOf(P); return c.events.some((e) => e.id === sid) ? c : null; }, 8000);
    ok('O5 the signed-out save after it writes none of hers into the record', !!rec && !rec.events.some((e) => e.id === max.eventId) && !rec.babies.some((b) => b.id === max.babyId), rec);
    const niaUid = await makeAccount('nia@nextaccount.test');
    await signIn(P, 'nia@nextaccount.test');
    ok('Nia signs in in that tab and boots into a family of her own', await booted(P, niaUid));
    await sleep(1500);
    const inN = await marksInOwned(niaUid, mkX);
    ok('O5 no family Nia owns holds Max\'s entry or baby', inN.babies.length + inN.events.length === 0, inN);
    const kept = await P.evaluate((mid) => Object.keys(localStorage).filter((k) => k.indexOf('little-log-held:') === 0).some((k) => (localStorage.getItem(k) || '').includes(mid)), max.eventId);
    ok('O5 Max\'s copy is kept on the phone, set aside', kept);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('J')) {
  console.log('\nJ. Pia logs signed out, signs in and joins Olga\'s family with no connection, then signs out; Nat signs in there');
    /* A join copies nothing of the record. Taken here before the join is written, or a join whose answer never
       comes leaves the record nobody's, and the next new account was given it (post-mortem 2026-11-19, action 6). */
    const A = await openPhone();
    const olgaUid = await makeAccount('olga@nextaccount.test');
    await signIn(A, 'olga@nextaccount.test');
    ok('Olga has a family of her own', await booted(A, olgaUid));
    const invited = await A.evaluate(() => {
      const u = window.LL.auth.currentUser, email = 'pia@nextaccount.test';
      return Promise.all([
        window.LL.db.collection('invites').doc(email).set({ householdId: window.LL.householdId, role: 'caregiver', relationship: 'Auntie', name: '',
          invitedBy: u.uid, fromEmail: u.email.toLowerCase(), invitedByName: 'Olga', status: 'pending', createdAt: firebase.firestore.FieldValue.serverTimestamp() }),
        window.LL.db.doc('households/' + window.LL.householdId).update(new firebase.firestore.FieldPath('pendingInvites', email), { name: '', relationship: 'Auntie', role: 'caregiver', at: Date.now() }),
      ]).then(() => 'ok', (e) => e && e.code);
    });
    ok('Olga invites Pia by email', invited === 'ok', invited);
    const P = await openPhone();
    const pia = await logSignedOut(P, 'Pia');
    await sleep(700);
    const piaUid = await makeAccount('pia@nextaccount.test');
    await signIn(P, 'pia@nextaccount.test');
    ok('Pia is asked to join Olga\'s family', await waitSheet(P));
    await P.setOfflineMode(true);
    ok('she taps Join the family with no connection', await tapSheet(P, 'Join the family'));
    await sleep(2500);
    const say = await P.evaluate(() => localStorage.getItem('cubby-record-owner'));
    ok('J what she logged here is hers before her join is written', say === piaUid, say);
    await P.evaluate(() => window.LL.auth.signOut());
    ok('Pia is signed out', !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser), 15000)));
    await P.setOfflineMode(false);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const natUid = await makeAccount('nat@nextaccount.test');
    await signIn(P, 'nat@nextaccount.test');
    ok('Nat signs in on Pia\'s phone and boots into a family of his own', await booted(P, natUid));
    await sleep(1500);
    const mkP = marksFrom(pia);
    const inT = await marksInOwned(natUid, mkP);
    ok('J no family Nat owns holds Pia\'s baby or entry', inT.babies.length + inT.events.length === 0, inT);
    ok('J her entry is kept on the phone, not wiped', (await cacheOf(P)).events.some((e) => e.id === pia.eventId), await cacheOf(P));
    await A.browserContext().close(); await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('X')) {
  console.log('\nX. Ros logs signed out on a new phone and returns to the family she already has; Tom signs in there');
    /* No migration runs for a family she already has, so nothing gave the record an owner and the next new
       account was given it (post-mortem 2026-11-19, action 9; a join, action 6, takes the same line). */
    const A = await openPhone();
    const rosUid = await makeAccount('ros@nextaccount.test');
    await signIn(A, 'ros@nextaccount.test');
    ok('Ros has a family of her own, made on another phone', await booted(A, rosUid));
    const hidR = await hidOf(rosUid);
    await A.browserContext().close();
    const P = await openPhone();
    const ros = await logSignedOut(P, 'Ros');
    await sleep(700);
    await signIn(P, 'ros@nextaccount.test');
    ok('Ros signs in on this phone, into the family she already has', await booted(P, rosUid) && (await hidOf(rosUid)) === hidR);
    const say = await P.evaluate(() => localStorage.getItem('cubby-record-owner'));
    ok('X what she logged here before signing in is hers once she is in her family', say === rosUid, say);
    ok('Ros signs out', await signOut(P));
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const tomUid = await makeAccount('tom@nextaccount.test');
    await signIn(P, 'tom@nextaccount.test');
    ok('Tom signs in on Ros\'s phone and boots into a family of his own', await booted(P, tomUid));
    await sleep(1500);
    const mkR = marksFrom(ros);
    const inT = await marksInOwned(tomUid, mkR);
    ok('X no family Tom owns holds Ros\'s baby or entry', inT.babies.length + inT.events.length === 0, inT);
    ok('X her entry is kept on the phone, not wiped', (await cacheOf(P)).events.some((e) => e.id === ros.eventId), await cacheOf(P));
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('O6')) {
  console.log('\nO6. Uma signed in once on an older build and never made a family; what she logged there still reaches her new family');
  {
    /* An older build marks only that someone signed in (cubby-member), never that a family was attached. Taken as
       evidence, her own copy was nobody's to take, her own new family included (CEO review of #86, cause 1). */
    const P = await openPhone();
    const uma = await logSignedOut(P, 'Uma');
    await sleep(700);
    await P.evaluate(() => { localStorage.removeItem('cubby-record-owner'); localStorage.setItem('cubby-member', '1'); });
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const say = await ownerOf(P);
    ok('O6 a phone where someone only signed in leaves that copy for the first new family', say === '', say);
    const umaUid = await makeAccount('uma@nextaccount.test');
    await signIn(P, 'uma@nextaccount.test');
    ok('Uma signs in and boots into a family of her own', await booted(P, umaUid));
    const hidU = await hidOf(umaUid), mkU = marksFrom(uma);
    const got = await until(async () => { const m = await marksIn(hidU, mkU); return (m.babies.length === 1 && m.events.length === 1) ? m : null; }, 10000);
    ok('O6 her baby and entry are in her new family', !!got, await marksIn(hidU, mkU));
    await P.browserContext().close();
  }
  }

  /* ================================================================================================ */
  if (want('S')) {
  console.log('\nS. Sal is signed in and her new family has not answered; she logs; she signs out; Ted signs in on her phone');
  {
    /* Signed in with no family attached, a save writes the record. It was marked nobody's whenever it first set a
       copy aside, with her still on the page, and the next new family was given it (CEO review of #86, cause 2). */
    const P = await openPhone();
    await holdEntryAcks(P);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const sal = await logSignedOut(P, 'Sal');
    await sleep(700);
    await P.evaluate(() => localStorage.setItem('zz-hold-entry-acks', '1'));
    const salUid = await makeAccount('sal@nextaccount.test');
    await signIn(P, 'sal@nextaccount.test');
    ok('Sal signs in and the server names a family of her own', !!(await until(() => hidOf(salUid), 20000)));
    await sleep(1500);
    const sid = String(await P.evaluate(() => addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 60000, notes: 'Sal-signed-in' })));
    const rec = await until(async () => { const c = await cacheOf(P); return c.events.some((e) => e.id === sid) ? c : null; }, 8000);
    ok('(her entry is saved on the phone: no family is attached yet)', !!rec, await cacheOf(P));
    const say = await ownerOf(P);
    ok('S a save while she is signed in keeps the record hers', say === salUid, say);
    ok('Sal signs out', await signOut(P));
    await P.evaluate(() => localStorage.removeItem('zz-hold-entry-acks'));
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const tedUid = await makeAccount('ted@nextaccount.test');
    await signIn(P, 'ted@nextaccount.test');
    ok('Ted signs in on Sal\'s phone and boots into a family of his own', await booted(P, tedUid));
    await sleep(1500);
    const mkS = marksFrom(sal, { eventIds: [sid], notes: ['Sal-signed-in'] });
    const inT = await marksInOwned(tedUid, mkS);
    ok('S no family Ted owns holds Sal\'s baby or entries', inT.babies.length + inT.events.length === 0, inT);
    const kept = await P.evaluate((ids) => {
      const all = Object.keys(localStorage).filter((k) => k === 'little-log-v1' || k.indexOf('little-log-held:') === 0).map((k) => localStorage.getItem(k) || '').join('');
      return ids.every((i) => all.includes(i));
    }, [sal.eventId, sid]);
    ok('S both her entries are kept on the phone', kept);
    await P.browserContext().close();
  }
  }

  /* ================================================================================================ */
  if (want('W')) {
  console.log('\nW. Wren is signed in to her family; Yara signs in over her on that page, with no sign-out between');
  {
    /* Another account over this one never passed through a sign-out, so nothing of Wren's left memory: Yara's new
       family was born with Wren's family name and taste, and Wren's entries sat in Yara's memory (CEO review of #86,
       cause 3; on main before T101 too). */
    const P = await openPhone();
    const wren = await logSignedOut(P, 'Wren');
    await sleep(700);
    const wrenUid = await makeAccount('wren@nextaccount.test');
    await signIn(P, 'wren@nextaccount.test');
    ok('Wren signs in and boots into a family of her own', await booted(P, wrenUid));
    const hidW = await hidOf(wrenUid), mkW = marksFrom(wren);
    await P.evaluate(() => { state.settings.householdName = 'Wren-den'; state.settings.proTaste = 'wren-taste'; persist(); });
    const named = await until(async () => { const h = await adminGet('households/' + hidW); return (h && h.app && h.app.settings && h.app.settings.householdName === 'Wren-den') ? h : null; }, 10000);
    ok('(her family\'s name and taste reach the server)', !!named);
    const onScr = await until(async () => { const m = await marksOnScreen(P, mkW); return (m.babies.length === 1 && m.events.length === 1) ? m : null; }, 10000);
    ok('(her baby and entry are in memory)', !!onScr, await marksOnScreen(P, mkW));
    const yaraUid = await makeAccount('yara@nextaccount.test');
    /* Unsent entries Yara owes that same family, from an earlier visit here: the switch drops only the leaving
       account's outbox, never the arriving one's (CEO round-2 review of #86, finding 1). */
    const yaraOutbox = 'cubby-outbox:' + yaraUid + ':' + hidW;
    await P.evaluate((k) => localStorage.setItem(k, JSON.stringify({ v: 1, at: Date.now(), events: { 'yara-unsent': { baseSer: null, evData: null } }, blob: {} })), yaraOutbox);
    await signIn(P, 'yara@nextaccount.test');
    ok('Yara signs in over her and boots into a family of her own', await booted(P, yaraUid));
    const hidY = await hidOf(yaraUid);
    ok('(Yara\'s family is not Wren\'s)', !!hidY && hidY !== hidW, { hidW, hidY });
    await sleep(1500);
    const st = ((((await adminGet('households/' + hidY)) || {}).app) || {}).settings || {};
    ok('W Yara\'s new family has neither Wren\'s family name nor her taste', st.householdName !== 'Wren-den' && st.proTaste !== 'wren-taste', st);
    const scr = await marksOnScreen(P, mkW);
    const mem = await P.evaluate(() => ({ name: (state.settings || {}).householdName || null, taste: (state.settings || {}).proTaste || null }));
    ok('W and nothing of Wren\'s is in Yara\'s memory', countOf(scr) === 0 && mem.name !== 'Wren-den' && mem.taste !== 'wren-taste', { scr, mem });
    const inY = await marksInOwned(yaraUid, mkW);
    ok('W no family Yara owns holds Wren\'s baby or entry', inY.babies.length + inY.events.length === 0, inY);
    const back = await marksIn(hidW, mkW);
    ok('W everything of Wren\'s is still in her family', back.babies.length === 1 && back.events.length === 1, back);
    ok('W Yara\'s own unsent entries for that family are still on the phone', !!(await P.evaluate((k) => localStorage.getItem(k), yaraOutbox)));
    await P.browserContext().close();
  }
  }

  /* ================================================================================================ */
  if (want('J2')) {
  console.log('\nJ2. Pip logs signed out and follows Oona\'s invite link; her join is never answered; she is signed out; Noa signs in there');
  {
    /* J's line for a join by link (claimInviteLink): taken before the join is written, or a join whose answer never
       comes leaves the record nobody's (CEO review of #86). */
    const A = await openPhone();
    const oonaUid = await makeAccount('oona@nextaccount.test');
    await signIn(A, 'oona@nextaccount.test');
    ok('Oona has a family of her own', await booted(A, oonaUid));
    const token = await A.evaluate(() => window.LL.createInviteLink({ relationship: 'Auntie' }).then((r) => (r && r.token) || null, (e) => 'threw: ' + e.message));
    ok('Oona makes an invite link', !!token && !/^threw/.test(token), token);
    const P = await openPhone();
    await holdJoins(P);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const pip = await logSignedOut(P, 'Pip');
    await sleep(700);
    await P.evaluate((t) => { sessionStorage.setItem('cubby-join', t); localStorage.setItem('zz-hold-joins', '1'); }, token);
    const pipUid = await makeAccount('pip@nextaccount.test');
    await signIn(P, 'pip@nextaccount.test');
    ok('(her join through the link is written and never answered)', !!(await until(() => P.evaluate(() => (window.__heldJoins || 0) > 0), 20000)));
    const say = await ownerOf(P);
    ok('J2 what she logged here is hers before her join through the link is written', say === pipUid, say);
    await P.evaluate(() => window.LL.auth.signOut());
    ok('Pip is signed out', !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser), 15000)));
    await P.evaluate(() => { localStorage.removeItem('zz-hold-joins'); sessionStorage.removeItem('cubby-join'); });
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const noaUid = await makeAccount('noa@nextaccount.test');
    await signIn(P, 'noa@nextaccount.test');
    ok('Noa signs in on Pip\'s phone and boots into a family of her own', await booted(P, noaUid));
    await sleep(1500);
    const mkP = marksFrom(pip);
    const inN = await marksInOwned(noaUid, mkP);
    ok('J2 no family Noa owns holds Pip\'s baby or entry', inN.babies.length + inN.events.length === 0, inN);
    ok('J2 her entry is kept on the phone, not wiped', (await cacheOf(P)).events.some((e) => e.id === pip.eventId), await cacheOf(P));
    await A.browserContext().close(); await P.browserContext().close();
  }
  }

  /* ================================================================================================ */
  if (want('DL')) {
  console.log('\nDL. Vic deletes her account: her own copies and an older build\'s copies of her family go; others\' stay');
  {
    /* An older build's copy ('!') was never taken by her deletion: a regression on main, which always removed the
       record (CEO review of #86, cause 1). Staged after her family's read has let her copy go, so nothing has yet
       made these copies hers: the deletion alone must tell her family's from anyone else's. */
    const P = await openPhone();
    const vic = await logSignedOut(P, 'Vic');
    await sleep(700);
    const vicRecord = await P.evaluate(() => localStorage.getItem('little-log-v1'));
    const vicUid = await makeAccount('vic@nextaccount.test');
    await signIn(P, 'vic@nextaccount.test');
    ok('Vic signs in and boots into a family of her own', await booted(P, vicUid));
    ok('(her family\'s full history is read, and her copy has left the record)', !!(await until(async () => {
      const c = await cacheOf(P); return (await P.evaluate(() => window.cubbyHistoryPending === false)) && !c.events.some((e) => e.id === vic.eventId);
    }, 15000)));
    const ZED = 'zedaccount0000000000000000', staged = await P.evaluate((r, vu, z) => {
      const other = JSON.parse(r); other.babies = [{ id: 'bzed', name: 'Baby-of-Zed' }]; other.events = [{ id: 'zedev', type: 'diaper', kind: 'wet', time: Date.now() - 7200000, notes: 'Zed-held' }];
      localStorage.setItem('little-log-v1', r); localStorage.setItem('cubby-record-owner', '!');
      localStorage.setItem('little-log-held:!', r);
      localStorage.setItem('little-log-held:' + vu, r);
      localStorage.setItem('little-log-held:' + z, JSON.stringify(other));
      localStorage.setItem('little-log-held:!:1700000000000', JSON.stringify(other));
      return Object.keys(localStorage).filter((k) => k === 'little-log-v1' || k.indexOf('little-log-held:') === 0).sort();
    }, vicRecord, vicUid, ZED);
    ok('(staged: an older build\'s copy of her family in the record and set aside, one set aside for her, one for Zed, one of another family)', staged.length === 5, staged);
    const res = await P.evaluate(() => window.LL.deleteAccount().then(() => 'resolved', (e) => String((e && (e.code || e.message)) || e)));
    ok('(her deletion finished)', res === 'resolved', res);
    ok('(and she is signed out)', !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser), 15000)));
    await sleep(800);
    const left = await P.evaluate(() => Object.keys(localStorage).filter((k) => k.indexOf('little-log-held:') === 0).sort());
    const rec = await cacheOf(P);
    ok('DL the record that was an older build\'s copy of her family is gone', !rec.events.some((e) => e.id === vic.eventId) && !rec.babies.some((b) => b.id === vic.babyId), rec);
    ok('DL the copy set aside for her is gone', !left.includes('little-log-held:' + vicUid), left);
    ok('DL the older build\'s copy of her family set aside is gone', !left.includes('little-log-held:!'), left);
    ok('DL a copy held for someone else stays', left.includes('little-log-held:' + ZED), left);
    ok('DL and an older build\'s copy of another family stays', left.includes('little-log-held:!:1700000000000'), left);
    await P.browserContext().close();
  }
  }

  /* ================================================================================================ */
  if (want('F')) {
  console.log('\nF. Flo\'s phone is full as she signs in: she is told, and no family is made without what she logged');
  {
    /* Her new family takes the record by writing her uid beside it. A phone too full to write it made her family
       with nothing of hers in it (CEO review of #86). Staged: that one write is refused while zz-full is set. */
    const P = await openPhone();
    await P.evaluateOnNewDocument(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (k === 'cubby-record-owner' && this.getItem('zz-full')) throw new DOMException('staged: the phone is full', 'QuotaExceededError');
        return set.call(this, k, v);
      };
    });
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    const flo = await logSignedOut(P, 'Flo');
    await sleep(700);
    ok('(what she logged is nobody\'s yet)', (await ownerOf(P)) === '', await ownerOf(P));
    await P.evaluate(() => localStorage.setItem('zz-full', '1'));
    const floUid = await makeAccount('flo@nextaccount.test');
    await signIn(P, 'flo@nextaccount.test');
    ok('F she is told her phone is out of space', !!(await until(() => P.evaluate(() => /out of space/i.test(document.body.innerText)), 20000)));
    await sleep(1500);
    const owned = await ownedBy(floUid);
    ok('F no family is made without what she logged', owned.length === 0, owned);
    ok('F what she logged is still on the phone', (await cacheOf(P)).events.some((e) => e.id === flo.eventId), await cacheOf(P));
    await P.evaluate(() => localStorage.removeItem('zz-full'));
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    ok('with space again, she opens Cubby and boots into a family of her own', await booted(P, floUid));
    const hidF = await hidOf(floUid), mkF = marksFrom(flo);
    const got = await until(async () => { const m = await marksIn(hidF, mkF); return (m.babies.length === 1 && m.events.length === 1) ? m : null; }, 10000);
    ok('F and her family has what she logged', !!got, await marksIn(hidF, mkF));
    await P.browserContext().close();
  }
  }

  /* ================================================================================================ */
  if (want('D')) {
  console.log('\nD. Mia deletes her account with an entry still unsent');
    const P = await openPhone();
    const miaUid = await makeAccount('mia@nextaccount.test');
    await signIn(P, 'mia@nextaccount.test');
    ok('Mia signs in and boots into a family of her own', await booted(P, miaUid));
    await sleep(1500);
    // An entry in memory that no push has sent: exactly what the outbox for a sign-out from elsewhere would carry.
    await P.evaluate(() => { state.events.push({ id: 'miaunsent' + Date.now().toString(36), type: 'diaper', kind: 'wet', time: Date.now() - 60000, notes: 'Mia-unsent' }); });
    const res = await P.evaluate(() => window.LL.deleteAccount().then(() => 'resolved', (e) => String((e && (e.code || e.message)) || e)));
    ok('(her deletion finished)', res === 'resolved', res);
    ok('(and she is signed out)', !!(await until(() => P.evaluate(() => !window.LL.auth.currentUser), 15000)));
    await sleep(800);
    const keys = await P.evaluate((u) => Object.keys(localStorage).filter((k) => k.indexOf(u) >= 0), miaUid);
    ok('D no outbox of the deleted account is left on the phone', !keys.some((k) => k.indexOf('cubby-outbox:') === 0), keys);
    if (keys.length) console.log('    (other keys naming her uid, for reading: ' + JSON.stringify(keys) + ')');
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('K')) {
  console.log('\nK. a parent\'s own pre-sign-in entries still reach her own new family');
    const P = await openPhone();
    const eve = await logSignedOut(P, 'Eve', { photo: true });
    await sleep(700);
    const eveUid = await makeAccount('eve@nextaccount.test');
    await signIn(P, 'eve@nextaccount.test');
    ok('Eve signs in and boots into a family of her own', await booted(P, eveUid));
    const hidE = await hidOf(eveUid);
    const inE = await until(async () => { const m = await marksIn(hidE, marksFrom(eve)); return countOf(m) === 3 ? m : null; }, 10000);
    ok('K her baby, her entry and her photo are in her family', !!inE, await marksIn(hidE, marksFrom(eve)));
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('N')) {
  console.log('\nN. one entry the server refuses: it stays on the phone, and only it');
    /* T92 round 3: a refusal is final for that write alone. Until then one refused entry failed her whole first
       boot and kept the entire record on the phone, though her household had landed (the next launch booted it
       and the record never let go). Now she boots into her family, each part the server took leaves the phone
       as it lands, and the refused entry stays: nothing refused is lost, nothing landed lingers. */
    const P = await openPhone();
    const fay = await logSignedOut(P, 'Fay');
    /* An entry whose authorId is somebody else's uid: the rules refuse its create (authorId must be the writer). */
    const foreignId = String(await P.evaluate(() => addEvent({ type: 'diaper', kind: 'dirty', time: Date.now() - 1800000, notes: 'Fay-foreign', authorId: 'someone-else-entirely' })));
    await sleep(700);
    const fayUid = await makeAccount('fay@nextaccount.test');
    await signIn(P, 'fay@nextaccount.test');
    ok('N she boots into a family of her own', await booted(P, fayUid));
    const hidF = await hidOf(fayUid);
    const inF = await until(async () => { const m = await marksIn(hidF, marksFrom(fay)); return (m.babies.length === 1 && m.events.length === 1) ? m : null; }, 10000);
    ok('N her baby and her own entry are in it', !!inF, await marksIn(hidF, marksFrom(fay)));
    ok('(the refused entry is not: the rules held)', !(await adminList('households/' + hidF + '/events')).some((d) => d.id === foreignId));
    const cN = await until(async () => { const c = await cacheOf(P); return !c.events.some((e) => e.id === fay.eventId) ? c : null; }, 10000) || await cacheOf(P);
    ok('N the entry that landed leaves the phone', !cN.events.some((e) => e.id === fay.eventId), cN);
    ok('N and so does her baby', !cN.babies.some((b) => b.id === fay.babyId), cN);
    ok('N the refused entry stays on the phone', cN.events.some((e) => e.id === foreignId), cN);
    ok('N no pending marker is left', (await P.evaluate((u) => localStorage.getItem('cubby-pending:' + u), fayUid)) === null);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('H')) {
  console.log('\nH. Nora signs out while her family\'s full history read is still out; it lands after; Pam signs in in that tab');
    const P = await openPhone();
    const noraUid = await makeAccount('nora@nextaccount.test');
    await signIn(P, 'nora@nextaccount.test');
    ok('Nora signs in and boots into a family of her own', await booted(P, noraUid));
    const hidN = await hidOf(noraUid);
    /* Two entries older than the four-month boot window: only the full history read brings them into memory. */
    const bN = { id: 'bnora', name: 'Baby-of-Nora', birth: Date.now() - 300 * 86400000, sex: 'F', routines: [], doctors: [], allergies: [] };
    const oldIds = (await P.evaluate((b) => {
      state.babies = [b]; state.activeBabyId = b.id;
      const ids = [addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 200 * 86400000, notes: 'Nora-old-1' }),
        addEvent({ type: 'feed', method: 'bottle', amount: 60, time: Date.now() - 210 * 86400000, notes: 'Nora-old-2' })];
      persist(); return ids;
    }, bN)).map(String);
    const mk = { babyIds: ['bnora'], babyNames: ['Baby-of-Nora'], eventIds: oldIds, notes: ['Nora-old-1', 'Nora-old-2'], photoIds: [] };
    ok('(the matcher finds her baby and both older entries in Nora\'s own family)',
      !!(await until(async () => { const m = await marksIn(hidN, mk); return (m.babies.length === 1 && m.events.length === 2) ? m : null; }, 10000)), await marksIn(hidN, mk));
    await holdHistoryReads(P);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    ok('Nora opens Cubby again, still signed in', await booted(P, noraUid));
    const out = await until(async () => { const h = await heldReads(P); return h.reads.length ? h : null; }, 10000);
    const scr0 = await marksOnScreen(P, mk);
    ok('(her family\'s full history read is out, held, when she signs out: her older entries are not in memory yet)',
      !!out && out.reads.length === 1 && out.reads[0].state === 'held' && /\/events$/.test(out.reads[0].path) && out.pending === true && scr0.events.length === 0 && scr0.babies.length === 1, { out, scr0 });
    ok('Nora taps Log out', await signOut(P));
    ok('(memory is empty right after Log out)', countOf(await marksOnScreen(P, mk)) === 0, await marksOnScreen(P, mk));
    ok('(the read lands after she signed out, and the app has taken its answer)', await heldRead(P, 0, 'land'), await heldReads(P));
    const late = await marksOnScreen(P, mk);
    ok('H none of Nora\'s entries comes back into memory when that read lands', countOf(late) === 0, late);
    // The next person logs before she signs in: a save with no family attached writes memory into the phone's record.
    const pamId = String(await P.evaluate(() => addEvent({ type: 'diaper', kind: 'dirty', time: Date.now() - 120000, notes: 'Pam-before-sign-in' })));
    const rec = await until(async () => { const c = await cacheOf(P); return c.events.some((e) => e.id === pamId) ? c : null; }, 8000);
    ok('H that save writes none of Nora\'s entries into the phone\'s record', !!rec && !rec.events.some((e) => oldIds.includes(e.id)), rec || await cacheOf(P));
    const pamUid = await makeAccount('pam@nextaccount.test');
    await signIn(P, 'pam@nextaccount.test');
    const hidP = await until(() => hidOf(pamUid), 20000);
    ok('H Pam\'s sign-in finishes: the server names a family of her own', !!hidP && hidP !== hidN && (((await adminGet('households/' + hidP)) || {}).ownerId === pamUid), { hidP, hidN, users: await adminGet('users/' + pamUid) });
    const pamIn = hidP ? await until(async () => (await adminGet('households/' + hidP + '/events/' + pamId)), 10000) : null;
    ok('H and her own entry, logged before she signed in, reaches it', !!pamIn && pamIn.notes === 'Pam-before-sign-in', pamIn);
    await sleep(1500); // anything the sign-in would write has landed
    const inP = await marksInOwned(pamUid, mk);
    ok('H no family Pam owns holds any of Nora\'s entries or her baby', inP.events.length + inP.babies.length === 0, inP);
    const scrP = await marksOnScreen(P, mk);
    ok('H and none of Nora\'s is in memory under Pam', countOf(scrP) === 0, scrP);
    const pamScreen = await P.evaluate(() => ({ householdId: window.LL.householdId || null, door: ((document.getElementById('llAuthOv') || {}).innerText || '').slice(0, 60) }));
    console.log('    (Pam\'s screen, for reading and not asserted: ' + JSON.stringify(pamScreen) + ')');
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('H2')) {
  console.log('\nH2. the same read fails after Rosa signed out and Sue\'s family is attached in that tab');
    const P = await openPhone();
    const rosaUid = await makeAccount('rosa@nextaccount.test');
    await signIn(P, 'rosa@nextaccount.test');
    ok('Rosa signs in and boots into a family of her own', await booted(P, rosaUid));
    ok('(once a family\'s whole history is read, the page says so: cubbyHistoryPending is false)',
      !!(await until(() => P.evaluate(() => window.cubbyHistoryPending === false), 10000)), await heldReads(P));
    await holdHistoryReads(P);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    ok('Rosa opens Cubby again, still signed in', await booted(P, rosaUid));
    const out = await until(async () => { const h = await heldReads(P); return h.reads.length ? h : null; }, 10000);
    ok('(her family\'s full history read is out, held, and the page says history is still loading)',
      !!out && out.reads.length === 1 && out.reads[0].state === 'held' && out.pending === true, out);
    ok('Rosa taps Log out', await signOut(P));
    const sueUid = await makeAccount('sue@nextaccount.test');
    await signIn(P, 'sue@nextaccount.test');
    const hidS = await until(async () => { const h = await hidOf(sueUid); return (h && await P.evaluate((x) => window.LL.householdId === x, h)) ? h : null; }, 20000);
    ok('(Sue\'s own family is attached in that tab)', !!hidS, { hidS, page: await P.evaluate(() => window.LL.householdId || null) });
    const before = await heldReads(P);
    ok('(the read Rosa left behind fails now, and the app has taken that failure)', await heldRead(P, 0, 'fail'), await heldReads(P));
    const after = await heldReads(P);
    ok('H2 Sue\'s family is still told its history is loading: that failure was about Rosa\'s family', after.pending === true, { before, after });
    // Let anything still held go, so nothing waits on this test after it.
    await P.evaluate(() => (window.__heldReads || []).forEach((r, i) => { if (r.state === 'held') window.__releaseRead(i, 'land'); }));
    await sleep(300);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (want('H3')) {
  console.log('\nH3. Olive signs out with her family\'s full history read still out; Quinn signs in and her family attaches; THEN that read lands');
    /* Quinn already has a family with two older entries of her own, logged on another phone: her own full
       history read then has something to bring, and her history state has something to be disturbed. */
    const quinnUid = await makeAccount('quinn@nextaccount.test');
    const Q = await openPhone();
    await signIn(Q, 'quinn@nextaccount.test');
    ok('Quinn signs in on her own phone and boots into a family of her own', await booted(Q, quinnUid));
    const hidQ = await hidOf(quinnUid);
    const bQ = { id: 'bquinn', name: 'Baby-of-Quinn', birth: Date.now() - 300 * 86400000, sex: 'M', routines: [], doctors: [], allergies: [] };
    const qOldIds = (await Q.evaluate((b) => {
      state.babies = [b]; state.activeBabyId = b.id;
      const ids = [addEvent({ type: 'diaper', kind: 'dirty', time: Date.now() - 190 * 86400000, notes: 'Quinn-old-1' }),
        addEvent({ type: 'feed', method: 'bottle', amount: 70, time: Date.now() - 220 * 86400000, notes: 'Quinn-old-2' })];
      persist(); return ids;
    }, bQ)).map(String);
    const mkQ = { babyIds: ['bquinn'], babyNames: ['Baby-of-Quinn'], eventIds: qOldIds, notes: ['Quinn-old-1', 'Quinn-old-2'], photoIds: [] };
    ok('(the matcher finds her baby and both older entries in Quinn\'s own family)',
      !!(await until(async () => { const m = await marksIn(hidQ, mkQ); return (m.babies.length === 1 && m.events.length === 2) ? m : null; }, 10000)), await marksIn(hidQ, mkQ));
    await Q.browserContext().close();

    const P = await openPhone();
    const oliveUid = await makeAccount('olive@nextaccount.test');
    await signIn(P, 'olive@nextaccount.test');
    ok('Olive signs in and boots into a family of her own', await booted(P, oliveUid));
    const hidO = await hidOf(oliveUid);
    const bO = { id: 'bolive', name: 'Baby-of-Olive', birth: Date.now() - 300 * 86400000, sex: 'F', routines: [], doctors: [], allergies: [] };
    const oOldIds = (await P.evaluate((b) => {
      state.babies = [b]; state.activeBabyId = b.id;
      const ids = [addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 200 * 86400000, notes: 'Olive-old-1' }),
        addEvent({ type: 'feed', method: 'bottle', amount: 60, time: Date.now() - 210 * 86400000, notes: 'Olive-old-2' })];
      persist(); return ids;
    }, bO)).map(String);
    const mkO = { babyIds: ['bolive'], babyNames: ['Baby-of-Olive'], eventIds: oOldIds, notes: ['Olive-old-1', 'Olive-old-2'], photoIds: [] };
    ok('(the matcher finds her baby and both older entries in Olive\'s own family)',
      !!(await until(async () => { const m = await marksIn(hidO, mkO); return (m.babies.length === 1 && m.events.length === 2) ? m : null; }, 10000)), await marksIn(hidO, mkO));
    await holdHistoryReads(P);
    await P.reload({ waitUntil: 'networkidle2', timeout: 45000 }); await ready(P);
    ok('Olive opens Cubby again, still signed in', await booted(P, oliveUid));
    const readOf = (h, hid) => h.reads.findIndex((r) => r.path === 'households/' + hid + '/events');
    const out = await until(async () => { const h = await heldReads(P); return readOf(h, hidO) >= 0 ? h : null; }, 10000);
    const scr0 = await marksOnScreen(P, mkO);
    ok('(her family\'s full history read is out, held, when she signs out: her older entries are not in memory yet)',
      !!out && out.reads.length === 1 && out.reads[0].state === 'held' && out.pending === true && scr0.events.length === 0 && scr0.babies.length === 1, { out, scr0 });
    ok('Olive taps Log out', await signOut(P));
    await signIn(P, 'quinn@nextaccount.test');
    /* Quinn's family is attached when ITS full history read is out: startSync made eventsRef for her events
       and her first events snapshot asked for the rest. Hers is held too, so her history state can be read
       before and after Olive's read lands. */
    const both = await until(async () => { const h = await heldReads(P); return readOf(h, hidQ) >= 0 ? h : null; }, 20000);
    const nQ = both ? readOf(both, hidQ) : -1, nO = both ? readOf(both, hidO) : -1;
    ok('(Quinn\'s family is attached in that tab: her own full history read is out, held, and Olive\'s is still held)',
      !!both && nQ >= 0 && both.reads[nQ].state === 'held' && both.reads[nO].state === 'held' && (await P.evaluate((x) => window.LL.householdId === x, hidQ)), both);
    const quinnBefore = await P.evaluate(() => ({ pending: window.cubbyHistoryPending, ids: (state.events || []).map((e) => String(e.id)).sort() }));
    const qScr0 = await marksOnScreen(P, mkQ);
    ok('(Quinn\'s history is still loading: her older entries are not in memory yet)', quinnBefore.pending === true && qScr0.events.length === 0, { quinnBefore, qScr0 });
    ok('(the read Olive left behind lands now, with Quinn\'s family attached, and the app has taken its answer)', await heldRead(P, nO, 'land'), await heldReads(P));
    const late = await marksOnScreen(P, mkO);
    ok('H3 none of Olive\'s entries comes into memory under Quinn when that read lands', countOf(late) === 0, late);
    const quinnAfter = await P.evaluate(() => ({ pending: window.cubbyHistoryPending, ids: (state.events || []).map((e) => String(e.id)).sort() }));
    ok('H3 Quinn\'s own history state is undisturbed: still loading, and memory holds exactly what it held',
      quinnAfter.pending === true && JSON.stringify(quinnAfter.ids) === JSON.stringify(quinnBefore.ids), { quinnBefore, quinnAfter });
    // Quinn logs, so a push runs with whatever memory now holds.
    const qNewId = String(await P.evaluate(() => addEvent({ type: 'diaper', kind: 'wet', time: Date.now() - 60000, notes: 'Quinn-after-the-late-read' })));
    const qNew = await until(async () => (await adminGet('households/' + hidQ + '/events/' + qNewId)), 10000);
    ok('(Quinn\'s new entry reaches her family)', !!qNew && qNew.notes === 'Quinn-after-the-late-read', qNew);
    await sleep(1500); // anything that push would carry has landed
    const inQ = await marksInOwned(quinnUid, mkO);
    ok('H3 no family Quinn owns holds any of Olive\'s entries or her baby', inQ.events.length + inQ.babies.length === 0, inQ);
    ok('(Quinn\'s own history read lands now)', await heldRead(P, nQ, 'land'), await heldReads(P));
    const qDone = await until(async () => { const m = await marksOnScreen(P, mkQ); return m.events.length === 2 ? m : null; }, 8000);
    const pendingDone = await P.evaluate(() => window.cubbyHistoryPending);
    ok('H3 and it still does its work: Quinn\'s two older entries come into memory and her family is told its history is in',
      !!qDone && pendingDone === false, { qDone: qDone || await marksOnScreen(P, mkQ), pendingDone });
    const end = await marksOnScreen(P, mkO);
    ok('H3 and still none of Olive\'s is in memory under Quinn', countOf(end) === 0, end);
    await P.evaluate(() => (window.__heldReads || []).forEach((r, i) => { if (r.state === 'held') window.__releaseRead(i, 'land'); }));
    await sleep(300);
    await P.browserContext().close();
  }

  /* ================================================================================================ */
  if (consoleErrs.length) console.log('\n  (console errors seen, for reading: ' + JSON.stringify([...new Set(consoleErrs)].slice(0, 8)) + ')');
  ok('no page errors', errs.length === 0, errs.slice(0, 4));
  ok('nothing off localhost was ever answered', offHostAnswered.length === 0, [...new Set(offHostAnswered)]);

  await browser.close();
  serveProc.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('NEXT-ACCOUNT-CACHE: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
