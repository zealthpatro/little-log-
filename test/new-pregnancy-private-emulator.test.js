/* A new pregnancy starts shared with nobody. She says who may see it, for each one.
 *
 * Pat has a pregnancy that Sam and Nan may see. Graded: who is on the record on the SERVER, and what is on Sam's phone.
 *   born    the baby is born, "We're expecting" again: the sheet still open, closed without an answer, edited, opened again
 *   alone   the same, and "Keep it just to me";  one  the same, and only Sam is ticked
 *   trying  the same, by "We're trying", and then somebody added from Care
 *   tablet  the last one was closed on another device, the next is started here
 *   other   Mia's, shared with Pat, was on the screen when Pat started one
 *   test    trying, set up again, then "I got a positive test": it is the same one, and whoever could see it still can
 *   day     an ordinary day: edited, closed, opened, edited at once, the list changed on the tablet: whoever could see it still can
 *   slow    opened from the phone's own copy and edited before the server has said anything: 2 s away, and with no signal
 *   health  the sections of her health: the next pregnancy's start with nobody, and an ordinary day leaves them as they are
 *   both    Mia's is on Pat's screen, so Pat's own health is not read there, when Pat starts the next one. The server is 2 s away:
 *           with a near one the health is sometimes answered before the first save is sent, and that is another road
 *   shut    the same, and Cubby is closed before Pat's health is answered
 *   own     Mia's is on Pat's screen, and Pat's own last one is over and still there: the sheet opens on Pat's own, and Mia's changes
 *           while it is open. The new one has nothing of either, and the last one is kept once, whole
 *   old     a family from before the journey had a record of its own, and a record without the moment it was started
 *   ONLY=born,day  STORE_FROM=<file>  MUT=<words of one broken copy>  SLOWER=4 (the phones' processor)
 *   --self-test: each broken copy turns its own rows red. A row looks once what was sent has arrived, never after a pause alone.
 * The REAL page, store, library and rules on the Firestore + Auth emulators. The app's own screens make every record; the
 * two old shapes are one it saved in this run, with less in it. The cases share nothing, so three run at a time.
 */
'use strict';
const fs = require('fs'), os = require('os'), net = require('net'), path = require('path');
const { execFileSync, spawn } = require('child_process');
const { plain, differences } = require('./helpers/app-record');
const ROOT = path.join(__dirname, '..');
const P = (n, d) => Number(process.env[n]) || d;
const FS_PORT = P('FS_PORT', 27831), AUTH_PORT = P('AUTH_PORT', 27832), WEB_PORT = P('WEB_PORT', 27833), HUB_PORT = P('HUB_PORT', 27834), LOG_PORT = P('LOG_PORT', 27835), WS_PORT = P('WS_PORT', 27836), SLOW_PORT = P('SLOW_PORT', 27837);
const EXEC_PROJECT = 'demo-cubby-new', PAGE_PROJECT = 'little-log-a9caa'; // the page's own id; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-new', SELF_TEST = process.argv.includes('--self-test'), AT_ONCE = P('AT_ONCE', 3), SLOWER = P('SLOWER', 1);

const LIST = "  function pregListOf(p) { return samePreg(pregSharedFor, p) === 'same' ? pregShared : []; }";
const MUTANTS = [ // what is broken, the cases that have to see it, the rows that all have to turn red, the edits of the store
  ['the last list goes with every pregnancy', ['born', 'trying', 'tablet', 'other'], ['born: saved, the sheet still open: nobody', 'born: and Sam\'s phone has nothing of it',
    'born: closed without an answer, and edited: nobody', 'trying: nobody', 'tablet: the next one: nobody', 'other: her own: nobody'], [[LIST, '  function pregListOf(p) { return pregShared || []; }']]],
  ['it is saved with the last list, the sheet says nobody', ['born', 'own'], ['born: saved, the sheet still open: nobody', 'own: nobody sees it, and nothing of Mia\'s or of the last one is in it'], [["shared = pregListOf(p), start = owes(p, 'journey')", "shared = pregShared || [], start = owes(p, 'journey')"]]],
  ['her sheet starts from the last list', ['born'], ['born: and her own sheet says nobody, from the moment she saves'],
    [['return state.pregnancy ? pregListOf(state.pregnancy).slice() : [];', 'return (pregShared || []).slice();']]],
  ['the list that comes with the record is not known as its own', ['day', 'slow'], ['day: opened again, and edited at once: it stands; and so says her own sheet', 'slow: with no signal, her own sheet still says who sees it', 'day: Nan taken off on the tablet, edited here: it stands; and so says her own sheet'],
    [['    state.pregnancy = pregSharedFor = p;\n', '    state.pregnancy = p;\n']]],
  ['the list in the phone\'s own copy is not known as its own', ['slow'], ['slow: edited with no signal, sent the next time: Sam still sees her readings', 'slow: edited before a slow server had answered: Sam still sees her readings'],
    [['pregOwner = uidNow; applyPregJourney(uidNow, doc.data()); ensureMaternalListeners(uidNow);', 'pregOwner = uidNow; applyPregJourney(uidNow, doc.data()); if (doc.metadata.fromCache) pregSharedFor = null; ensureMaternalListeners(uidNow);']]],
  ['"keep it just to me" is taken for no answer', ['alone'], ['alone: kept to herself: nobody'], [['    pregShared = next; pregSharedFor = p;\n', '    if (next.length) pregShared = next; pregSharedFor = p;\n']]],
  ['whom she has just ticked is not known as this one\'s', ['test'], ['test: Sam ticked at once: Sam; and so says her own sheet', 'test: Nan ticked right after: both; and so says her own sheet', 'test: ticked at once, and then on the server: both'], [['    pregShared = next; pregSharedFor = p;\n', '    pregShared = next;\n']]],
  ['whom she ticks for the next one is not known as the next one\'s', ['health'], ['health: Sam ticked for the next one at once: Sam; and so says her own sheet', 'health: Sam ticked for the next one at once: Sam'], [['    pregShared = next; pregSharedFor = p;\n', '    pregShared = next; pregSharedFor = pregSharedFor || p;\n']]],
  ['her health goes on with the last lists', ['health'], ['health: the next one: nobody sees her readings', 'health: she ticks Sam for the pregnancy: her readings stay hers'],
    [['    matShared = {}; matStarted = p;\n    /* Her own health', '    matStarted = p;\n    /* Her own health']]],
  ['started while her health is not read here, the lists wait for the answer', ['shut'], ['shut: opened again: nobody sees her readings', 'shut: and after a reading: nobody', 'shut: Sam\'s phone is given none of them'],
    [["    if (!hhRef || !u || p.ownerUid !== u.uid || (matLoaded && matOwner === u.uid)) return;\n", '    return;\n']]],
  ['the same, and the last lists are taken in with the answer', ['both'], ['both: her own next one, started from Mia\'s: nobody sees her readings', 'both: and after a reading: nobody'],
    [["    if (!hhRef || !u || p.ownerUid !== u.uid || (matLoaded && matOwner === u.uid)) return;\n", '    return;\n'], ['if (!its && justBegun(', 'if (!its && matLoaded && justBegun(']]],
  ['the lists are only emptied once her health is answered', ['shut'], ['shut: opened again: nobody sees her readings', 'shut: and after a reading: nobody', 'shut: Sam\'s phone is given none of them'],
    [['    matListsFor(p);\n    if (!matLoaded || matOwner !== uidNow) return;', '    if (!matLoaded || matOwner !== uidNow) return;'], ['    var writes = [];\n    Object.keys(MAT_CATS)', '    var writes = []; matListsFor(p);\n    Object.keys(MAT_CATS)']]],
  ['with Mia\'s on the screen, her own is not looked for', ['own'], ['own: the sheet opens on Pat\'s own last one, with its readings', 'own: the last one is kept once, with its readings'],
    [['    if (pregAnsweredFor !== hhRef) return false;\n    if (!it.doc.exists) return true;\n', '    return true;\n']]],
  ['ticking who may see the pregnancy brings the last health lists back', ['health'], ['health: Sam ticked for the next one at once: her readings are hers; and so says her own sheet', 'health: Sam ticked for the next one at once: her readings are hers'], [['    matListsFor(p); // before the next line makes it known\n', ''], ['    matListsFor(p);\n    if (!matLoaded', '    if (!matLoaded']]],
  ['her health sheet starts from the last list', ['health'], ['health: and her own sheet says nobody, from the moment she saves'], [['return state.pregnancy ? matListOf(state.pregnancy, cat).slice() : [];', 'return (matShared[cat] || []).slice();'], ['    matListsFor(p);\n    if (!matLoaded', '    if (!matLoaded']]],
  ['what she has just shared of her health is taken back', ['health'], ['health: she shares her readings before she says who sees the pregnancy: Sam, after an edit too; and so says her own sheet'], [["return matStarted === p || samePreg(", "return samePreg("]]],
  ['an old family\'s record moves without its list', ['old'], ['old: moved to a record of its own: whoever could see it still can'], [['if (journeyOwed) { pregSharedFor = p; hers', 'if (journeyOwed) { hers']]],
  ['two without the moment they were started are never the same', ['old'], ['old: without the moment it was started, edited: it stands; and so says her own sheet'], [["if (!a.createdAt && !b.createdAt) return 'same';", "if (!a.createdAt && !b.createdAt) return 'unknown';"]]]
];

if (!process.env.NEW_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-new-'));
  fs.copyFileSync(path.join(ROOT, 'firestore.rules'), path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({ firestore: { rules: 'firestore.rules' },
    emulators: { firestore: { port: FS_PORT, websocketPort: WS_PORT }, auth: { port: AUTH_PORT }, hub: { port: HUB_PORT }, logging: { port: LOG_PORT }, ui: { enabled: false } } }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT, '--config', path.join(scratch, 'firebase.json'), `node ${[__filename, ...process.argv.slice(2)].map((a) => JSON.stringify(a)).join(' ')}`],
      { cwd: scratch, env: Object.assign({}, process.env, { NEW_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const stop = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v || Date.now() > stop) return v || null; await sleep(150); } };
const DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
const toValue = (x) => x === null || x === undefined ? { nullValue: null } : x instanceof Date ? { timestampValue: x.toISOString() } : typeof x === 'string' ? { stringValue: x } : typeof x === 'boolean' ? { booleanValue: x }
  : typeof x === 'number' ? (Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x }) : Array.isArray(x) ? { arrayValue: { values: x.map(toValue) } }
    : { mapValue: { fields: Object.fromEntries(Object.entries(x).map(([k, y]) => [k, toValue(y)])) } };
const write = async (p, o) => { const r = await fetch(DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: toValue(o).mapValue.fields }) }); if (!r.ok) throw new Error('admin write ' + r.status + ' ' + p); };
const gone = async (p) => { const r = await fetch(DOCS + p, { method: 'DELETE', headers: ADMIN }); if (!r.ok) throw new Error('admin delete ' + r.status + ' ' + p); };
const read = async (p) => { const r = await fetch(DOCS + p, { headers: ADMIN }); if (r.status === 404) return null; if (!r.ok) throw new Error('admin read ' + r.status); return plain((await r.json()).fields); };

/* A server 2 s away: what it says reaches the page that much later, in order. `said` counts what has arrived. */
const slow = { said: 0 }, proxy = net.createServer((page) => {
  const server = net.connect(FS_PORT, '127.0.0.1'), later = (f) => setTimeout(f, 2000);
  server.on('data', (bytes) => later(() => { if (!page.destroyed) { slow.said++; page.write(bytes); } })); server.on('end', () => later(() => page.end()));
  page.pipe(server); page.on('error', () => server.destroy()); server.on('error', () => page.destroy()); page.on('close', () => server.destroy());
});

(async () => {
  const version = (/little-log-v\d+/.exec(fs.readFileSync(path.join(ROOT, 'app', 'sw.js'), 'utf8')) || ['?'])[0], t0 = Date.now();
  console.log('\na new pregnancy starts shared with nobody (' + version + '); real client, real rules');
  const serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serve.kill(); } catch (e) {} });
  const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), GIVEN = process.env.STORE_FROM ? fs.readFileSync(process.env.STORE_FROM, 'utf8') : null;
  if (!(await until(async () => (await (await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`)).text()) === STORE, 10000))) { console.log('  FAIL the server does not serve THIS tree'); process.exit(1); }
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  await new Promise((f) => proxy.listen(SLOW_PORT, f));
  const browser = await require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core')).launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 120000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  let seq = 0;

  /* One family. `store` is the copy of the store its phones run, or null for the served one. */
  const house = async (store) => {
    const k = ++seq, H = 'households/NP' + k, F = { H, store, ctxs: [], rows: [] };
    const roles = {}, info = {};
    for (const n of ['pat', 'sam', 'nan', 'mia']) {
      F[n] = 'u-' + n + k; roles[F[n]] = n === 'pat' ? 'owner' : 'caregiver'; info[F[n]] = { name: n, role: roles[F[n]], relationship: n === 'sam' ? 'Papa Bear' : 'Mama Bear', setupDone: true };
      const r = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`, { method: 'POST', headers: ADMIN, body: JSON.stringify({ localId: F[n], email: F[n] + '@new.test', password: PW, emailVerified: true }) });
      if (!r.ok) throw new Error('no emulator account ' + r.status);
      await write('users/' + F[n], { householdId: 'NP' + k });
    }
    F.write = (app) => write(H, { ownerId: F.pat, members: roles, memberInfo: info, app: Object.assign({ babies: [] }, app) });
    await F.write(); F.at = H + '/pregnancy/' + F.pat;
    F.ok = (n, c, extra) => { F.rows.push([n, !!c, extra]); return !!c; };
    // An entry never says who may see it, so a list this phone holds wrongly shows on her own sheet, and nowhere else.
    F.sheet = async (n, page, wants, cat) => { const l = await page.evaluate((c) => c ? window.LL.matShared(c) : window.LL.pregJourneyShared(), cat || ''); return F.ok(n + '; and so says her own sheet', JSON.stringify(l.slice().sort()) === JSON.stringify(wants.map((w) => F[w]).sort()), { sheet: l }); };
    F.said = (n, l, wants) => F.ok(n + '; and so says her own sheet', JSON.stringify((l || []).slice().sort()) === JSON.stringify(wants.map((w) => F[w]).sort()), { sheet: l });
    F.list = async (n, wants, extra) => { const j = await read(F.at), l = (j && j.sharedWith) || null; return F.ok(n, l && JSON.stringify(l.slice().sort()) === JSON.stringify(wants.map((w) => F[w]).sort()), Object.assign({ list: l }, extra)); };
    return F;
  };
  const tab = async (F, ctx, line) => { // line: 'slow', or 'none' for no signal
    const page = await ctx.newPage(); await page.setBypassServiceWorker(true); if (SLOWER > 1) await page.emulateCPUThrottling(SLOWER); await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    if (line === 'none') await page.evaluateOnNewDocument(() => Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return false; } }));
    if (F.store || line === 'none') {
      await page.setRequestInterception(true);
      page.on('request', (rq) => { if (line === 'none' && new RegExp(':(' + FS_PORT + '|' + AUTH_PORT + ')/').test(rq.url())) rq.abort('internetdisconnected'); else if (F.store && /\/app\/store-firebase\.js(\?|$)/.test(rq.url())) rq.respond({ status: 200, contentType: 'application/javascript', body: F.store + '\n;window.__storeCopy = "given";' }); else rq.continue(); });
    }
    await page.goto(`http://localhost:${WEB_PORT}/app/?fsemu=${line === 'slow' ? SLOW_PORT : FS_PORT}&authemu=${AUTH_PORT}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (F.store) await page.waitForFunction(() => window.__storeCopy === 'given', { timeout: 20000 }); // or the row grades another store
    return page;
  };
  const booted = (page) => page.waitForFunction(() => { try { return !!(window.LL && window.LL.householdId && state && !document.getElementById('llAuthOv')); } catch (e) { return false; } }, { timeout: 40000 });
  const phone = async (F, who) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() }); F.ctxs.push(ctx);
    const page = await tab(F, ctx); await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
    await page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), F[who] + '@new.test', PW); await booted(page); page.ctx = ctx; return page;
  };
  // The moment the one on this screen was started; what is on this phone of the one started at `day`, in memory or a tap away.
  const day = (page) => page.evaluate(() => (state.pregnancy && state.pregnancy.createdAt) || null);
  const has = (page, d) => page.evaluate((x) => { const p = state.pregnancy, held = !!(p && p.createdAt === x); if (!held) return { held, drawn: false }; closeSheet(); viewingPreg = true; render(); return { held, drawn: !!document.querySelector('.week-hero') }; }, d);
  const sent = (page) => page.evaluate(() => firebase.firestore().waitForPendingWrites()); // everything this phone has written is on the server
  // What the server itself answers when this phone asks for a record: 200, or 403 where the rules say no.
  const asks = async (page, at) => { const t = await page.evaluate(() => window.LL.auth.currentUser.getIdToken()); return (await fetch(DOCS + at, { headers: { authorization: 'Bearer ' + t } })).status; };
  const saved = async (F, page, was) => { // the one on her screen, another than `was`, has reached the server, and whatever follows a save has had its time
    const d = await until(async () => { const x = await day(page), j = await read(F.at); return x && x !== was && j && j.data.createdAt === x && x; }, 12000);
    if (!d) throw new Error('the new one never reached the server'); await sent(page); await sleep(1500); return d;
  };
  const opens = async (page, fn, field) => { if (!(await until(() => page.evaluate((f, x) => { if (document.querySelector(x)) return true; viewingPreg = true; window[f](); return !!document.querySelector(x); }, fn, field), 15000))) throw new Error(fn + ' did not open'); };
  const expecting = async (page) => { await opens(page, 'openStartPregnancy', '#pgDate'); return page.evaluate(() => { document.querySelector('#pgDate').value = new Date(Date.now() + 150 * 86400000).toISOString().slice(0, 10); savePregnancy(); return window.LL.pregJourneyShared(); }); };
  const trying = async (page) => { await opens(page, 'openPlanningSetup', '#plLmp'); await page.evaluate(() => { document.querySelector('#plLmp').value = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10); savePlanning(); }); };
  const asked = async (page) => { if (!(await until(() => page.evaluate(() => { const s = document.getElementById('sheet'); return s.classList.contains('show') && /Who are you ready to tell/.test(s.innerText); }), 8000))) throw new Error('nobody asked who may know'); };
  const tells = async (page, us) => { await asked(page); await page.evaluate((xs) => { xs.forEach((x) => togglePregAudit(x)); return confirmPregnancyAudit(); }, us); await sleep(600); };
  const writes = (page, text) => page.evaluate((t) => { closeSheet(); state.pregnancy.birthPlan = t; persist(); }, text);
  const edit = async (F, page, text) => { // something she writes, and it is on the server
    await writes(page, text);
    if (!(await until(async () => ((await read(F.at)) || { data: {} }).data.birthPlan === text, 12000))) throw new Error('the edit never reached the server: ' + text); await sleep(800);
  };
  const born = async (page) => { await page.evaluate(() => { openWelcomeBaby(); document.querySelector('#wbName').value = 'Lark'; welcomeBaby(); }); await sleep(2000); };
  // Pat has had one that Sam and Nan may see, the baby is born, and Sam's phone is open.
  const after = async (F, watch) => {
    const page = await phone(F, 'pat'); await expecting(page); await saved(F, page, null); await tells(page, [F.sam, F.nan]); await born(page); const was = await day(page);
    const j = await read(F.at); if (!j || j.sharedWith.length !== 2 || !j.data.bornBabyId) throw new Error('the last one is not born and shared');
    const sam = watch ? await phone(F, 'sam') : null; if (sam && !(await until(async () => (await day(sam)) === was, 12000))) throw new Error('Sam never saw the last one');
    return { page, sam, was };
  };
  const again = async (F, page, line) => { const p = await tab(F, page.ctx, line); await page.close(); await booted(p); p.ctx = page.ctx; return p; };

  // Her readings: entered on her own screen, and who may see them on the server.
  const her = (F) => {
      const cat = F.H + '/mhealth/' + F.pat + '/cat/health', bp = async (page, sys) => { await page.waitForFunction(() => window.LL.matReady(), { timeout: 20000 }); await page.evaluate((x) => { closeSheet(); openLogBP(); document.getElementById('bpS').value = x; document.getElementById('bpD').value = 76; saveBP(); }, sys); };
      const has118 = (j, sys) => !!j && (j.data.bp || []).some((b) => b.sys === sys), reads = async (n, sys, wants) => {
        const j = await until(async () => { const x = await read(cat); return has118(x, sys) && x; }, 12000); await sleep(1200); const l = ((await read(cat)) || {}).sharedWith; return F.ok(n, j && JSON.stringify(l) === JSON.stringify(wants.map((w) => F[w])), { list: l, there: !!j }); };
      const shares = async (page) => { if (!(await until(() => page.evaluate((u) => window.LL.matSetShared('health', [u]), F.sam), 12000))) throw new Error('her health could not be shared'); await sleep(800); };
      return { cat, bp, reads, shares, answered: (page) => page.evaluate(() => window.LL.matReady()) };
  };

  // Pat's health is shared with Sam, and Mia's pregnancy, shared with Pat, is on Pat's screen. Of Pat's last one only the health records are left: with its
  // journey still there Pat's own would come up first, and nothing would be started from Mia's (who-may-see-emulator, DOOR).
  const onMias = async (F, kept) => { // `kept`: Pat's last one is still there, and is over. The server is 2 s away from here on
    const { bp, reads, shares } = her(F); let page = await phone(F, 'pat'); await expecting(page); await saved(F, page, null); await tells(page, [F.sam]); await bp(page, 118); await shares(page); await reads('(Pat\'s health is shared with Sam)', 118, ['sam']); await born(page);
    await sent(page); if (!kept) { await gone(F.at); if (!(await until(() => page.evaluate(() => !state.pregnancy), 12000))) throw new Error('Pat\'s last one is still there'); }
    const mia = await phone(F, 'mia'); await until(async () => !(await day(mia)), 5000); await expecting(mia); const hers = await until(() => day(mia), 5000); await tells(mia, [F.pat]); await sleep(800); page = await again(F, page, 'slow');
    if (!(await until(async () => (await day(page)) === hers, 30000))) throw new Error('Mia\'s never came to Pat\'s screen');
    return { page, hers, mia };
  };
  // Pat starts the next one, and in that same moment Mia's is on the screen. Then it is kept on the phone: both the pregnancy and the lists.
  const startsFromMias = async (F, page, hers) => {
    await opens(page, 'openStartPregnancy', '#pgDate');
    if (!(await until(() => page.evaluate((h) => { if (!state.pregnancy || state.pregnancy.createdAt !== h) return false; document.querySelector('#pgDate').value = new Date(Date.now() + 150 * 86400000).toISOString().slice(0, 10); savePregnancy(); return true; }, hers), 12000))) throw new Error('Mia\'s was not on the screen when Pat started');
    if (!(await until(() => page.evaluate((at) => firebase.firestore().doc(at).get({ source: 'cache' }).then((d) => d.data().data.createdAt === state.pregnancy.createdAt), F.at), 8000))) throw new Error('the new one was not kept on the phone');
  };

  const CASES = {
    born: async (F) => {
      const { page, sam, was } = await after(F, true); const own = await expecting(page), d = await saved(F, page, was);
      await F.list('born: saved, the sheet still open: nobody', []); const s = await has(sam, d); s.asks = await asks(sam, F.at); F.ok('born: and Sam\'s phone has nothing of it', !s.held && !s.drawn && s.asks === 403, s);
      F.ok('born: and her own sheet says nobody, from the moment she saves', !own.length, own);
      await edit(F, page, 'Otter plan'); await F.list('born: closed without an answer, and edited: nobody', []);
      const p = await again(F, page); await until(async () => (await day(p)) === d, 12000); await edit(F, p, 'Heron plan'); await F.list('born: opened again, and edited: nobody', []);
      const t = await has(sam, d); t.asks = await asks(sam, F.at); F.ok('born: and still nothing on Sam\'s phone', !t.held && !t.drawn && t.asks === 403, t);
    },
    alone: async (F) => {
      const { page, was } = await after(F); await expecting(page); await asked(page); await page.evaluate(() => confirmPregnancyAuditNone()); await saved(F, page, was); await F.list('alone: kept to herself: nobody', []);
      await edit(F, page, 'Otter plan'); await F.list('alone: and after an edit: nobody', []);
    },
    one: async (F) => {
      const { page, sam, was } = await after(F, true); await expecting(page); await tells(page, [F.sam]); const d = await saved(F, page, was); await F.list('one: Sam is ticked: Sam only', ['sam']);
      await edit(F, page, 'Otter plan'); await F.list('one: and after an edit: Sam only', ['sam']); await F.sheet('one: and after an edit: Sam only', page, ['sam']);
      F.ok('one: and it is on Sam\'s phone', !!(await until(async () => { const s = await has(sam, d); return s.held && s.drawn; }, 10000)), await has(sam, d));
    },
    trying: async (F) => {
      const { page, was } = await after(F); await trying(page); await saved(F, page, was); await F.list('trying: nobody', []);
      await page.evaluate((u) => { closeSheet(); return togglePregVisibility(u); }, F.nan); await F.sheet('trying: Nan added from Care: only Nan', page, ['nan']); await sleep(1500); await F.list('trying: Nan added from Care: only Nan', ['nan']);
      await edit(F, page, 'Otter plan'); await F.list('trying: and after an edit: only Nan', ['nan']); await F.sheet('trying: and after an edit: only Nan', page, ['nan']);
    },
    tablet: async (F) => {
      const page = await phone(F, 'pat'); await expecting(page); await saved(F, page, null); await tells(page, [F.sam, F.nan]); const was = await day(page);
      const tablet = await phone(F, 'pat'); if (!(await until(async () => (await day(tablet)) === was, 12000))) throw new Error('it never came to the tablet');
      if (!(await until(() => tablet.evaluate(() => { if (state.pregnancy) endPregnancy(false); return !state.pregnancy; }), 12000))) throw new Error('the tablet could not close it');
      if (!(await until(async () => !(await read(F.at)) && !(await day(page)), 12000))) throw new Error('it was not closed here');
      await expecting(page); await saved(F, page, was); await F.list('tablet: the next one: nobody', []);
      await edit(F, page, 'Otter plan'); await F.list('tablet: and after an edit: nobody', []);
    },
    other: async (F) => {
      const mia = await phone(F, 'mia'); await expecting(mia); const d = await until(() => day(mia), 5000); await tells(mia, [F.pat, F.sam]);
      const page = await phone(F, 'pat'); if (!(await until(async () => (await day(page)) === d, 12000))) throw new Error('Mia\'s never came');
      await expecting(page); await saved(F, page, d); await F.list('other: her own: nobody', []);
    },
    test: async (F) => {
      const page = await phone(F, 'pat'); await opens(page, 'openPlanningSetup', '#plLmp');
      // Ticked in the step she starts it in, and a second person right after: nothing has answered, and the first one stays on.
      const said = await page.evaluate((a, b) => { document.querySelector('#plLmp').value = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10); savePlanning(); const L = window.LL; L.pregSetShared([a]); const one = L.pregJourneyShared(); togglePregVisibility(b); return [one, L.pregJourneyShared()]; }, F.sam, F.nan);
      F.said('test: Sam ticked at once: Sam', said[0], ['sam']); F.said('test: Nan ticked right after: both', said[1], ['sam', 'nan']); const d = await saved(F, page, null); await F.list('test: ticked at once, and then on the server: both', ['sam', 'nan']);
      await page.evaluate((u) => { closeSheet(); togglePregVisibility(u); }, F.nan); await until(async () => (await read(F.at)).sharedWith.length === 1, 12000); await F.list('test: Nan taken off again: Sam only', ['sam']); const sam = await phone(F, 'sam');
      await page.evaluate(() => { closeSheet(); openPlanningSetup(); document.querySelector('#plCycle').value = '31'; savePlanning(); }); await until(async () => (await read(F.at)).data.cycleLen === 31, 10000); await sleep(800);
      F.ok('(the setup is saved)', (await read(F.at)).data.cycleLen === 31); await F.list('test: trying set up again: it stands', ['sam']); await F.sheet('test: trying set up again: it stands', page, ['sam']);
      await page.evaluate(() => { openPositiveTest(); confirmPositiveTest(); }); await until(async () => (await read(F.at)).data.stage === 'expecting', 10000); await sleep(1000);
      const j = await read(F.at); F.ok('test: a positive test: the same one, expecting', j.data.stage === 'expecting' && j.data.createdAt === d, { stage: j.data.stage }); await F.list('test: a positive test: it stands', ['sam']); await F.sheet('test: a positive test: it stands', page, ['sam']);
      F.ok('test: and Sam\'s phone shows her week', !!(await until(async () => { const s = await has(sam, d); return s.held && s.drawn; }, 10000)), await has(sam, d));
    },
    day: async (F) => {
      let page = await phone(F, 'pat'); await expecting(page); const d = await saved(F, page, null); await tells(page, [F.sam, F.nan]); const sam = await phone(F, 'sam');
      await page.evaluate(() => { closeSheet(); toggleAppt(state.pregnancy.appts[0].id); openLogBP(); document.getElementById('bpS').value = 118; document.getElementById('bpD').value = 76; saveBP(); });
      F.ok('(a visit and a reading are saved)', !!(await until(async () => (await read(F.at)).data.appts[0].done, 10000))); await sleep(800); await F.list('day: a visit ticked, a reading entered: it stands', ['sam', 'nan']);
      await edit(F, page, 'Otter plan'); await F.list('day: edited: it stands', ['sam', 'nan']);
      for (const n of [1, 2]) { page = await again(F, page); await page.waitForFunction(() => !!state.pregnancy, { timeout: 15000, polling: 20 }); await edit(F, page, 'Heron plan ' + n); const say = 'day: opened again, and edited at once: it stands' + (n > 1 ? ', the next time too' : ''); await F.list(say, ['sam', 'nan']); await F.sheet(say, page, ['sam', 'nan']); }
      const tablet = await phone(F, 'pat'); if (!(await until(async () => (await day(tablet)) === d, 12000))) throw new Error('it never came to the tablet');
      await tablet.evaluate((u) => togglePregVisibility(u), F.nan); await until(async () => (await read(F.at)).sharedWith.length === 1, 8000); await sleep(1500);
      await edit(F, page, 'Crane plan'); await F.list('day: Nan taken off on the tablet, edited here: it stands', ['sam']); await F.sheet('day: Nan taken off on the tablet, edited here: it stands', page, ['sam']);
      await edit(F, tablet, 'Wren plan'); await F.list('day: and edited on the tablet: it stands', ['sam']);
      const s = await until(async () => { const x = await has(sam, d); return x.held && x.drawn && x; }, 10000); F.ok('day: and it is on Sam\'s phone all along', !!s, await has(sam, d));
      await born(page); await F.list('day: the baby is born: it stands', ['sam']);
    },
    slow: async (F) => {
      let page = await phone(F, 'pat'); await expecting(page); await saved(F, page, null); await tells(page, [F.sam, F.nan]); await edit(F, page, 'Otter plan');
      const { cat, bp, reads, shares, answered } = her(F); await bp(page, 118); await shares(page); await reads('(her health is shared with Sam)', 118, ['sam']);
      const still = async (n) => { if (!(await until(() => answered(page), 20000))) throw new Error('her health was never answered'); await sent(page); await sleep(1200); const l = ((await read(cat)) || {}).sharedWith; F.ok(n, JSON.stringify(l) === JSON.stringify([F.sam]), l); };
      const there = () => page.waitForFunction(() => !!state.pregnancy, { timeout: 15000, polling: 20 }), arrives = async (text) => { const x = await until(async () => (await read(F.at)).data.birthPlan === text, 40000); await sleep(1500); return !!x; };
      page = await again(F, page, 'none'); await there(); await writes(page, 'Heron plan'); await sleep(2500);
      const own = await page.evaluate(() => window.LL.pregJourneyShared().length); F.ok('slow: with no signal, her own sheet still says who sees it', own === 2, own);
      F.ok('(it has not reached the server yet)', (await read(F.at)).data.birthPlan === 'Otter plan');
      page = await again(F, page); F.ok('(it is sent the next time)', await arrives('Heron plan')); await F.list('slow: edited with no signal, sent the next time: it stands', ['sam', 'nan']); await still('slow: edited with no signal, sent the next time: Sam still sees her readings');
      slow.said = 0; const p = await tab(F, page.ctx, 'slow'); await page.close(); page = Object.assign(p, { ctx: page.ctx }); await there(); await writes(page, 'Crane plan'); const said = slow.said;
      F.ok('(the server had said nothing when she wrote)', said === 0, said); F.ok('(it arrives)', await arrives('Crane plan')); await F.list('slow: edited before a slow server had answered: it stands', ['sam', 'nan']); await still('slow: edited before a slow server had answered: Sam still sees her readings');
    },
    health: async (F) => {
      const { cat, bp, reads, shares } = her(F);
      let page = await phone(F, 'pat'); await expecting(page); let was = await saved(F, page, null); await tells(page, [F.sam]); await bp(page, 118); await shares(page);
      await reads('health: shared with Sam', 118, ['sam']); page = await again(F, page); await until(async () => (await day(page)) === was, 12000); await until(() => page.evaluate(() => (state.pregnancy.bp || []).length > 0), 12000); await bp(page, 121);
      await reads('health: opened again, another reading: it stands', 121, ['sam']);
      await born(page); await expecting(page); const own = await page.evaluate(() => window.LL.matShared('health')); let d = await saved(F, page, was);
      let l = ((await read(cat)) || {}).sharedWith; F.ok('health: the next one: nobody sees her readings', !(l || []).length, l); F.ok('health: and her own sheet says nobody, from the moment she saves', !own.length, own);
      await tells(page, [F.sam]); await bp(page, 124); await reads('health: she ticks Sam for the pregnancy: her readings stay hers', 124, []); await F.sheet('health: she ticks Sam for the pregnancy: her readings stay hers', page, [], 'health');
      const tablet = await phone(F, 'pat'); if (!(await until(async () => (await day(tablet)) === d, 12000))) throw new Error('it never came to the tablet');
      await shares(tablet); await bp(page, 127); await reads('health: shared with Sam on the tablet, another reading here: Sam', 127, ['sam']); await tablet.close();
      // Another one, and this time her health is shared while nobody has been told of the pregnancy.
      await born(page); was = d; await expecting(page); d = await saved(F, page, was); await shares(page); await bp(page, 131);
      await reads('health: she shares her readings before she says who sees the pregnancy: Sam, after an edit too', 131, ['sam']); await F.sheet('health: she shares her readings before she says who sees the pregnancy: Sam, after an edit too', page, ['sam'], 'health'); await F.list('health: and the pregnancy itself: nobody', []);
      // And one more: she ticks Sam for it at once, before anything of it is on its way.
      await born(page); was = d; await opens(page, 'openStartPregnancy', '#pgDate');
      const atOnce = await page.evaluate((u) => { document.querySelector('#pgDate').value = new Date(Date.now() + 150 * 86400000).toISOString().slice(0, 10); savePregnancy(); window.LL.pregSetShared([u]); return [window.LL.pregJourneyShared(), window.LL.matShared('health')]; }, F.sam);
      F.said('health: Sam ticked for the next one at once: Sam', atOnce[0], ['sam']); F.said('health: Sam ticked for the next one at once: her readings are hers', atOnce[1], []); await saved(F, page, was); await F.list('health: Sam ticked for the next one at once: Sam', ['sam']);
      await bp(page, 133); await reads('health: Sam ticked for the next one at once: her readings are hers', 133, []);
    },
    both: async (F) => {
      const { cat, bp, reads, shares, answered } = her(F), { page, hers } = await onMias(F);
      await startsFromMias(F, page, hers); F.ok('(both: it is kept on the phone before her health is answered)', !(await answered(page))); await saved(F, page, hers); if (!(await until(() => answered(page), 12000))) throw new Error('her health was never answered'); await sent(page); await sleep(1200);
      const l = ((await read(cat)) || {}).sharedWith; F.ok('both: her own next one, started from Mia\'s: nobody sees her readings', l && !l.length, l);
      await bp(page, 124); await reads('both: and after a reading: nobody', 124, []); await shares(page); await bp(page, 127); await reads('both: then shared with Sam, and another reading: Sam', 127, ['sam']);
    },
    shut: async (F) => {
      const { cat, bp, reads, answered } = her(F), { page, hers, mia } = await onMias(F), ctx = page.ctx, sam = await phone(F, 'sam');
      const gets = (q) => q.evaluate((x) => firebase.firestore().doc(x).get({ source: 'server' }).then((d) => ((d.data() || { data: {} }).data.bp || []).length, (e) => e.code), cat); // how many of her readings this phone is given
      const before = await gets(sam); F.ok('(Sam\'s phone is given her reading before)', before === 1, before);
      await startsFromMias(F, page, hers); F.ok('(her health was not answered when she closed Cubby)', !(await answered(page))); await page.close();
      const p = await tab(F, ctx); await booted(p); p.ctx = ctx; await saved(F, p, hers); if (!(await until(() => answered(p), 12000))) throw new Error('her health was never answered'); await sent(p); await sleep(1200);
      const l = {}; for (const c of ['health', 'careteam', 'conditions', 'mood']) l[c] = ((await read(cat.replace(/health$/, c))) || {}).sharedWith;
      F.ok('shut: opened again: nobody sees her readings', Object.values(l).every((x) => x && !x.length), l); await bp(p, 124); await reads('shut: and after a reading: nobody', 124, []);
      const s = await gets(sam), m = await gets(mia); F.ok('shut: Sam\'s phone is given none of them', s === 'permission-denied', s); F.ok('shut: and Mia\'s phone neither', m === 'permission-denied', m);
    },
    own: async (F) => { // Pat's own last one is over and still there: it comes up first, and Mia's changes while the sheet is open
      const { cat, bp, reads, answered } = her(F), { page, hers, mia } = await onMias(F, true), was = (await read(F.at)).data.createdAt, mias = F.at.replace(F.pat, F.mia);
      await opens(page, 'openStartPregnancy', '#pgDate'); const up = await page.evaluate(() => ({ at: state.pregnancy.createdAt, born: !!state.pregnancy.bornBabyId, bp: (state.pregnancy.bp || []).map((b) => b.sys) }));
      F.ok('own: the sheet opens on Pat\'s own last one, with its readings', up.at === was && up.born && up.bp.join() === '118' && (await answered(page)), up);
      const due = await page.evaluate(() => (document.querySelector('#pgDate').value = new Date(Date.now() + 150 * 86400000).toISOString().slice(0, 10)));
      await writes(mia, 'Magpie plan'); if (!(await until(async () => (await read(mias)).data.birthPlan === 'Magpie plan', 12000))) throw new Error('Mia\'s change never reached the server'); await sleep(5000);
      const typed = await page.evaluate(() => (document.querySelector('#sheet.show #pgDate') || {}).value); F.ok('own: Mia\'s changes, and the sheet stays as it was filled in', typed === due, typed);
      const taps = await page.evaluate(async (old) => { for (let i = 1; i <= 15; i++) { savePregnancy(); if (state.pregnancy && !old.includes(state.pregnancy.createdAt)) return i; await new Promise((y) => setTimeout(y, 1000)); } return 0; }, [was, hers]);
      F.ok('own: it is saved, at the latest a few taps on', taps > 0, taps); if (!taps) return; await saved(F, page, was); if (!(await until(() => answered(page), 12000))) throw new Error('her health was never answered'); await sent(page); await sleep(1200);
      const j = await read(F.at), h = await read(cat); F.ok('own: nobody sees it, and nothing of Mia\'s or of the last one is in it', j.data.createdAt !== was && j.data.createdAt !== hers && !j.sharedWith.length && !j.data.birthPlan && !h.sharedWith.length && !(h.data.bp || []).length, { list: j.sharedWith, plan: j.data.birthPlan, health: h.sharedWith, bp: h.data.bp });
      const kept = ((await read('users/' + F.pat)).pregnancyArchive || []).filter((a) => a.bornBabyId); F.ok('own: the last one is kept once, with its readings', kept.length === 1 && (kept[0].bp || []).map((b) => b.sys).join() === '118', kept.map((a) => [a.birthPlan, (a.bp || []).length]));
      F.ok('own: and Mia\'s is as she left it', (await read(mias)).data.createdAt === hers && (await read(mias)).data.birthPlan === 'Magpie plan'); await bp(page, 124); await reads('own: and after a reading: nobody', 124, []);
    },
    old: async (F) => {
      let page = await phone(F, 'pat'); await expecting(page); await saved(F, page, null); await tells(page, [F.sam]); await page.close();
      const j = await read(F.at), less = structuredClone(j); delete less.data.createdAt; // what a record from before June looks like
      if (JSON.stringify(differences(less, j)) !== '["data.createdAt: the app saves this, it is missing here"]') throw new Error('not the shape it stands for');
      await write(F.at, less); page = await phone(F, 'pat'); await until(() => page.evaluate(() => !!state.pregnancy), 12000); await edit(F, page, 'Otter plan');
      F.ok('(the record still has no such moment)', !(await read(F.at)).data.createdAt); await F.list('old: without the moment it was started, edited: it stands', ['sam']); await F.sheet('old: without the moment it was started, edited: it stands', page, ['sam']); await page.close();
      // Before the journey had a record of its own it stood in the family's, where everybody in the family read it.
      const G = await house(F.store); F.ctxs = F.ctxs.concat(G.ctxs); G.rows = F.rows; G.ctxs = F.ctxs; await G.write({ pregnancy: Object.assign({ id: 'p-old', ownerUid: G.pat }, j.data) });
      page = await phone(G, 'pat'); await until(() => read(G.at), 20000); await sent(page); await sleep(1500); await G.list('old: moved to a record of its own: whoever could see it still can', ['sam', 'nan', 'mia']);
      await edit(G, page, 'Heron plan'); await G.list('old: and after an edit', ['sam', 'nan', 'mia']);
    }
  };

  const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : Object.keys(CASES), jobs = [];
  if (!SELF_TEST) ONLY.forEach((c) => jobs.push({ c, store: GIVEN }));
  let misfit = 0, copies = 0;
  if (SELF_TEST) for (const m of MUTANTS) {
    if (process.env.MUT && !m[0].includes(process.env.MUT)) continue;
    const broken = m[3].reduce((x, [a, b]) => x === null || x.split(a).length !== 2 ? null : x.replace(a, () => b), GIVEN || STORE);
    if (broken === null) { console.log('  FAIL the edit no longer fits: ' + m[0]); misfit++; continue; }
    copies++; m[1].forEach((c) => jobs.push({ c, store: broken, m }));
  }
  const queue = jobs.slice();
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let j; (j = queue.shift());) {
      const F = await house(j.store), from = Date.now(); j.rows = F.rows;
      try { await CASES[j.c](F); } catch (e) { j.threw = String(e && e.message || e).slice(0, 200); }
      for (const c of F.ctxs) await c.close().catch(() => {});
      if (!SELF_TEST) { console.log(`\n== ${j.c} (${Math.round((Date.now() - from) / 1000)} s)`); F.rows.forEach(([n, good, x]) => console.log((good ? '  ok   ' : '  FAIL ') + n + (good || x === undefined ? '' : '  ' + JSON.stringify(x).slice(0, 300)))); if (j.threw) console.log('  FAIL ' + j.c + ' ended early: ' + j.threw); }
    }
  }));
  await browser.close(); serve.kill(); proxy.close();
  if (!SELF_TEST) {
    const rows = jobs.flatMap((j) => j.rows), bad = rows.filter((r) => !r[1]).length + jobs.filter((j) => j.threw).length;
    console.log(`\nNEW PREGNANCY ${version}: ${rows.length - rows.filter((r) => !r[1]).length} passed, ${bad} failed (${Math.round((Date.now() - t0) / 1000)} s)`); process.exit(bad || !rows.length ? 1 : 0);
  }
  let missed = misfit;
  for (const m of MUTANTS) { // only a red ROW counts: a case that ended early has shown nothing
    const mine = jobs.filter((j) => j.m === m); if (!mine.length) continue;
    const red = mine.flatMap((j) => j.rows.filter((r) => !r[1]).map((r) => r[0])), green = m[2].filter((w) => !red.includes(w)), early = mine.filter((j) => j.threw).map((j) => j.c + ': ' + j.threw); if (green.length) missed++;
    console.log((green.length ? '  NOT CAUGHT ' : '  CAUGHT ') + m[0] + (green.length ? '; still green or never reached: ' + JSON.stringify(green) : ` (${red.length} red)`) + (early.length ? '  ended early: ' + JSON.stringify(early) : ''));
  }
  console.log(`\nNEW PREGNANCY ${version}: ${copies} broken copies, ${missed} not caught (${Math.round((Date.now() - t0) / 1000)} s)`); process.exit(missed || !copies ? 1 : 0);
})().catch((e) => { console.error('THREW', e); process.exit(2); });
