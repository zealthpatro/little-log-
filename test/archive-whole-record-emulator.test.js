/* A pregnancy that ended in a birth is kept whole when the next one starts. Real client, real rules, real screens.
 *
 *   A  "We're expecting": what is kept holds every field her record had, but for the short list below. The record is
 *      compared with itself, field by field, so a field added to Cubby later is covered without a line here.
 *   T  the same through "We're trying, not pregnant yet".
 *   R  the kept page and "Your notes from trying" read as they did before more was kept.
 *   P  someone she shares with, starting one on their own phone, keeps the keepsakes only.
 *   L  "Keep my memories" after a loss keeps what it kept before: that sheet says her health logs are cleared. A note
 *      she never finished does not hold it back.
 *   S  kept pregnancies too large for one record: the older ones and the new start are safe, what stays out is named.
 *   O  no signal, and Cubby closed: all of it arrives, and it goes out ahead of the new, empty health records.
 *   F  the server refuses it: that is counted like any failed save, it stays on her phone, and goes up with a later one.
 *   D  deleting her account takes it along, on the server and on the phone.
 *   B  she uses Cubby on two devices: what each of them keeps is there, whichever saved last, with or without a signal.
 *   G  a copy an earlier Cubby left on this device goes on top of what the server has.
 *   I  an entry without an id stays; two with one id show once, the one that arrived last.
 *   M  an entry stands on the server a little differently from here: nothing of it goes missing, and it shows once.
 *   Q  removed on one device while the other had a change waiting for the same entries: it stays removed.
 *   W  kept with no signal, Cubby closed, then refused: still hers, and it goes up with a later save.
 *   H  someone else signs in on this device while a save of hers waits: each has her own.
 *
 *   node test/archive-whole-record-emulator.test.js [--self-test [--part=1/2]]     KEPT_ONLY=A,S for some rows
 *   --part=1/2: with --self-test, every second broken copy; the rows themselves run with the first part only.
 *   SLOWER=6 slows her phone that many times; TIMES=5 runs the rows, and each broken copy, that often.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8897, AUTH_PORT = Number(process.env.AUTH_PORT) || 9897, WEB_PORT = Number(process.env.WEB_PORT) || 8898;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-kept';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-kept';
const SELF_TEST = process.argv.includes('--self-test');
const PART = process.argv.find((a) => /^--part=\d+\/\d+$/.test(a)) || '--part=1/1', [part, parts] = PART.slice(7).split('/').map(Number);
const RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

if (!process.env.KEPT_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-kept-'));
  fs.writeFileSync(path.join(scratch, 'firestore.rules'), RULES);
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'), `node ${JSON.stringify(__filename)}${SELF_TEST ? ' --self-test ' + PART : ''}`],
    { cwd: scratch, env: Object.assign({}, process.env, { KEPT_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  return;
}

let pass = 0, fail = 0, inCopy = false, red = [];
const ok = (n, c, extra) => {
  const at = inCopy ? '     |  ' : '  ';
  if (c) { pass++; if (!inCopy) console.log(at + 'ok   ' + n); return; }
  fail++; red.push(n); console.log(at + (inCopy ? 'red  ' : 'FAIL ') + n + (extra === undefined ? '' : '\n' + at + '     got: ' + JSON.stringify(extra).slice(0, 700)));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const stop = Date.now() + ms; for (;;) { const v = await Promise.resolve(fn()).catch(() => null); if (v || Date.now() > stop) return v || null; await sleep(150); } };
const DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
const val = (v) => v === null ? { nullValue: null } : typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : typeof v === 'boolean' ? { booleanValue: v }
  : Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } };
const plain = (v) => 'nullValue' in v ? null : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? Number(v.doubleValue) : 'booleanValue' in v ? v.booleanValue
  : 'timestampValue' in v ? v.timestampValue : 'arrayValue' in v ? (v.arrayValue.values || []).map(plain) : fields((v.mapValue || {}).fields);
const fields = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, x]) => [k, plain(x)]));
// A record, null where there is none, or an error that must never read as "nothing there".
const read = async (p) => { const r = await fetch(DOCS + p, { headers: ADMIN }); if (r.status === 404) return null; if (r.status !== 200) throw new Error('admin read ' + r.status); return fields((await r.json()).fields); };
const write = async (p, o) => { const r = await fetch(DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: val(o).mapValue.fields }) }); return r.ok ? '' : (await r.text()).slice(0, 300); };
const setRules = async (content) => { const r = await fetch(`http://localhost:${FS_PORT}/emulator/v1/projects/${PAGE_PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) }); return r.status; };
// The size of a value by Firestore's own rule (firebase.google.com/docs/firestore/storage-size); a record may hold 1 MiB.
const size = (v) => v === null || typeof v === 'boolean' ? 1 : typeof v === 'number' ? 8 : typeof v === 'string' ? Buffer.byteLength(v) + 1
  : Array.isArray(v) ? v.reduce((a, x) => a + size(x), 0) : Object.entries(v).reduce((a, [k, x]) => a + Buffer.byteLength(k) + 1 + size(x), 0);
const same = (a, b) => { const sort = (v) => Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v; return JSON.stringify(sort(a)) === JSON.stringify(sort(b)); };

// The app's own rules, but for what is kept: that is refused.
const SHUT = (() => {
  const mine = "allow read, write: if request.auth != null && request.auth.uid == uid;", at = RULES.indexOf(mine, RULES.indexOf('match /users/{uid}'));
  return at < 0 ? RULES : RULES.slice(0, at) + "allow read: if request.auth != null && request.auth.uid == uid; allow write: if request.auth != null && request.auth.uid == uid && !('pregnancyArchive' in request.resource.data);" + RULES.slice(at + mine.length);
})();

/* What a kept pregnancy is not asked to hold, each for its reason. Written here by hand on purpose: the app's own list can
   not excuse a field by naming it. */
const NOT_KEPT = {
  id: 'what is kept has an id of its own',
  moodLog: 'hers across pregnancies: it goes on in the next one',
  gentle: 'how the screens speak to her, nothing she wrote',
  hubCode: 'the link of a game that is over', hubGames: 'the same link',
  kickOpen: 'a count still running', contractionOpen: 'a timer still running'
};
const KEEPSAKES = ['bornBabyId', 'endedAt', 'id', 'journey', 'loss', 'moments', 'ownerUid', 'weeks'];
const LOSS = ['endedAt', 'id', 'journey', 'loss', 'moments', 'moodLog', 'observations', 'periods', 'precon', 'tryingSince', 'weeks'];
// What a kept pregnancy held before all of it was kept: the pages that read it are held to this.
const BEFORE = KEEPSAKES.concat(['birthAt', 'dueDate', 'country', 'careTeam', 'appts', 'bloodGroup', 'rh', 'gbs', 'birthPlan', 'weights', 'bp', 'glucose', 'urine', 'tryingSince', 'periods', 'observations', 'precon']);
const ONLY = (process.env.KEPT_ONLY || '').split(',').filter(Boolean), SLOWER = Number(process.env.SLOWER) || 1, TIMES = Number(process.env.TIMES) || 1;

(async () => {
  console.log('\na pregnancy that ended in a birth is kept whole when the next one starts; real client, real rules\n');
  const serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serve.kill(); } catch (e) {} });
  const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), PAGE = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
  const served = (f) => fetch(`http://localhost:${WEB_PORT}/app/${f}`).then((r) => r.text()).catch(() => '');
  ok('(the static server serves THIS checkout)', !!(await until(async () => (await served('store-firebase.js')) === STORE && (await served('')) === PAGE, 10000)));
  // Every list her health records hold, read from the store itself.
  const cats = (STORE.match(/var MAT_CATS = \{([\s\S]*?)\n  \};/) || [])[1] || '';
  const HEALTH = [...cats.replace(/\/\/.*$/gm, '').matchAll(/\[([^\]]*)\]/g)].flatMap((m) => m[1].match(/[A-Za-z]+/g) || []);
  ok('(the store names her health lists)', HEALTH.length >= 12 && HEALTH.includes('nausea') && HEALTH.includes('moodLog'), HEALTH);
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 120000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });

  const run = async (tag, copy, only) => {
    const want = (R) => (!only || only.includes(R)) && (!ONLY.length || ONLY.includes(R));
    const page = async (ctx, pre) => {
      ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const P = await ctx.newPage(); P.__down = false; P.__stay = false; P.__stuck = []; P.__wire = []; P.__errs = []; P.__refused = 0;
      if (SLOWER > 1) await P.emulateCPUThrottling(SLOWER);
      P.on('console', (m) => { if (/pregnancy archive push/.test(m.text())) P.__refused++; }); // the server's no, as the page heard it
      P.on('pageerror', (e) => P.__errs.push(String(e.message).slice(0, 200)));
      await P.setRequestInterception(true);
      await P.setBypassServiceWorker(true); // or a second open is answered from the app's own cache, and a copy never runs
      P.on('request', (rq) => {
        const u = rq.url(), db = u.indexOf(':' + FS_PORT + '/') >= 0;
        if ((P.__down && (db || u.indexOf(':' + AUTH_PORT + '/') >= 0)) || (P.__held && db)) return rq.abort('internetdisconnected');
        if (db && rq.method() === 'POST' && /\/Write\/channel/.test(u)) {
          const b = decodeURIComponent((rq.postData() || '').replace(/\+/g, ' ').replace(/%(?![0-9A-Fa-f]{2})/g, '%25'));
          if (P.__stay) return void P.__stuck.push(b); // on its way, and it never gets there
          P.__wire.push(b);
        }
        if (copy && copy.page && /\/app\/(index\.html)?(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: copy.page });
        if (copy && copy.store && /\/app\/store-firebase\.js(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'application/javascript', body: copy.store });
        rq.continue();
      });
      await P.evaluateOnNewDocument(() => { const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine'); Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return window.__netDown ? false : d.get.call(this); } }); });
      if (pre) await P.evaluateOnNewDocument((k, v) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, pre[0], JSON.stringify(pre[1]));
      await P.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await P.goto(`http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await P.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
      return P;
    };
    const open = async (F, who, ctx, pre) => {
      const P = await page(ctx, pre);
      if (!ctx) await P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), F[who + 'Mail'], PW);
      P.__ok = await P.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
      if (copy) ok('(' + who + ': this page runs the copy)', await P.evaluate(() => window.__copy === 1));
      return P;
    };
    const ready = (P) => until(() => P.evaluate(() => pregHealthReady()), 30000);
    const family = async (R) => {
      const HH = 'hh-' + tag + R.toLowerCase(), F = { HH };
      for (const w of ['mia', 'dan']) {
        F[w + 'Mail'] = `${w}.${tag}${R.toLowerCase()}@kept.test`;
        const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`,
          { method: 'POST', headers: ADMIN, body: JSON.stringify({ email: F[w + 'Mail'], password: PW, emailVerified: true }) }).then((r) => r.json());
        F[w] = made.localId; await write('users/' + F[w], { householdId: HH });
      }
      await write('households/' + HH, { ownerId: F.mia, members: { [F.mia]: 'owner', [F.dan]: 'caregiver' }, memberInfo: { [F.mia]: { name: 'Mia', relationship: 'Mother', role: 'owner' }, [F.dan]: { name: 'Dan', relationship: 'Father', role: 'caregiver' } }, app: { babies: [] } });
      F.journey = async () => ((await read(`households/${HH}/pregnancy/${F.mia}`)) || {}).data || null;
      F.health = async () => ((await read(`households/${HH}/mhealth/${F.mia}/cat/health`)) || {}).data || null;
      // Newest first, as every screen shows them; on the server they stand in the order they arrived.
      F.kept = async (w) => (((await read('users/' + F[w || 'mia'])) || {}).pregnancyArchive || []).sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0));
      return F;
    };
    /* The two real screens, by their own buttons, then "Keep it just to me for now". Her record is read at the last moment
       before the tap: a half-finished reading (a value that is `undefined`) and what is still running are on it by then. */
    const start = async (P, how) => {
      const had = await P.evaluate((h) => {
        try { closeSheet(); } catch (e) {}
        if (h === 'trying') { openPlanningSetup(); document.getElementById('plLmp').value = new Date(Date.now() - 9 * 864e5).toISOString().slice(0, 10); }
        else { openExpectingSetup('weeks'); document.getElementById('pgWeeks').value = '20'; }
        const p = state.pregnancy; let was = null;
        if (p) {
          if (p.nausea && p.nausea[0]) p.nausea[0].water = undefined;
          if (p.bornBabyId) { p.hubCode = 'hub-first'; p.hubGames = { sex: 'game-first' }; p.kickOpen = { start: Date.now(), count: 1 }; p.contractionOpen = { start: Date.now() }; }
          was = JSON.parse(JSON.stringify(p));
        }
        document.querySelector('#sheet button[onclick="' + (h === 'trying' ? 'savePlanning()' : 'savePregnancy()') + '"]').click();
        return { was, now: state.pregnancy && String(state.pregnancy.createdAt), mood: (state.pregnancy && state.pregnancy.moodLog) || [] };
      }, how || 'expecting');
      await until(() => P.evaluate(() => { const b = document.querySelector('#sheet button[onclick="confirmPregnancyAuditNone()"]'); if (b) { b.click(); return true; } return false; }), 4000);
      return had;
    };
    // Something in every field of her record, `many` of what she logs each day.
    const fill = (P, many) => P.evaluate((lots) => {
      const p = state.pregnancy, at = Date.now() - 200 * 864e5, day = 864e5;
      ensurePregFields(p);
      const list = (k, one) => { p[k] = Array.from({ length: (lots && lots[k]) || 2 }, (_, i) => Object.assign({ id: k + '-' + i, at: at + i * 36e5 }, one)); };
      list('weights', { kg: 61.5, unit: 'kg' }); list('bp', { sys: 118, dia: 74 }); list('glucose', { val: 5.4, unit: 'mmol', context: 'fasting' }); list('urine', { result: 'negative' });
      list('nausea', { vomits: 1, keptFluids: true, water: 4 }); list('symptoms', { text: 'a headache that came and went' }); list('supplements', { name: 'Folic acid' }); list('supplementLog', { supplementId: 'supplements-0' });
      list('careTeam', { name: 'Ada', role: 'Midwife', phone: '0100' }); list('moodLog', { mood: 'ok', note: 'mine' }); list('moments', { title: 'a scan', note: 'hello' });
      list('visitQs', { text: 'May I fly?', done: false }); list('observations', { kind: 'note', text: 'noticed' }); list('precon', { text: 'Folic acid', done: true }); list('guesses', { name: 'Gran', guess: 'girl' });
      p.kicks = [{ id: 'kicks-0', start: at, end: at + 36e5, count: 10 }]; p.contractions = [{ id: 'contractions-0', start: at, end: at + 6e4 }];
      (p.appts || []).slice(0, 2).forEach((a) => { a.done = true; a.at = at; a.outcome = 'all well'; });
      p.conditions = { [PREG_CONDS[0].key]: true }; p.journey = { saved: { 'card-1': { text: 'what I wrote', at } } }; p.birthPlan = 'water, and music'; p.bag = [{ id: 'bag-0', text: 'Notes', done: true }];
      p.bloodGroup = 'O'; p.rh = 'neg'; p.gbs = 'negative'; p.knownSex = 'F'; p.dueResult = '2026-05-01'; p.cycleLen = 29; p.tryingSince = '2025-03'; p.periods = [at - 90 * day, at - 61 * day];
      p.aFieldCubbyDoesNotHaveYet = [{ id: 'later-0', at, note: 'kept too' }];
      persist();
    }, many || null);
    // "Welcome our baby", by its own screen.
    const welcome = (P) => P.evaluate(() => { openWelcomeBaby(); document.getElementById('wbName').value = 'Robin'; document.querySelector('#sheet button[onclick="welcomeBaby()"]').click(); return state.pregnancy.bornBabyId; });
    // A pregnancy with something everywhere, on the server, and then the birth.
    const born = async (R, F, P, many) => {
      const say = (n, c, x) => ok('(' + R + ': ' + n + ')', c, x);
      say('her phone opens, her health read', P.__ok && !!(await ready(P)));
      await start(P); await fill(P, many);
      F.baby = await welcome(P);
      const there = await until(async () => { const j = await F.journey(), h = await F.health(); return j && F.baby && j.bornBabyId === F.baby && h && (h.nausea || []).length && (h.supplementLog || []).length; }, 30000);
      say('the server holds it, health and all, and knows of the birth', !!there, { journey: Object.keys((await F.journey()) || {}), health: Object.keys((await F.health()) || {}) });
      const bare = await P.evaluate((health) => { const p = state.pregnancy, none = (v) => v == null || v === '' || (typeof v === 'object' && !Object.keys(v).length); return [...new Set(Object.keys(p).concat(health))].filter((k) => none(p[k])); }, HEALTH);
      say('no field of her record is empty, so none can be missed unseen', !bare.length, bare);
    };
    const missing = (was, entry) => Object.keys(was).filter((k) => !(k in NOT_KEPT) && !(entry && (k === 'journey' ? same(entry.journey, was.journey.saved) : same(entry[k], was[k]))));
    const whole = (F, was, ms) => until(async () => { const e = (await F.kept())[0]; return e && e.bornBabyId && !missing(was, e).length && e; }, ms || 15000);
    /* What went out over the wire, write by write, in order: `kept` her kept list; a part of her health by its name, and
       `emptied` before it where something she had logged there (`was`) is gone. An older save of hers, all still in it, can
       wait at the front of the queue. A part this list does not know reads as `unread`: then it is to be added here. */
    const PARTS = { health: ['weights', 'bp', 'glucose', 'glucoseUnit', 'urine', 'nausea', 'symptoms', 'supplements', 'supplementLog'], careteam: ['careTeam'], conditions: ['conditions'], mood: ['moodLog'] };
    const none = (v) => v == null || v === '' || (typeof v === 'object' && !Object.keys(v).length);
    const sent = (P, was) => P.__wire.flatMap((b) => b.split(/(?:^|&)req\d+___data__=/).slice(1)).flatMap((m) => { try { return JSON.parse(m).writes || []; } catch (e) { return [{ unread: m.slice(0, 200) }]; } }).map((w) => {
      const at = ((w.update || w.transform || {}).name || w.delete || '').split('/documents/').pop(), part = (/\/mhealth\/[^/]+\/cat\/([^/]+)$/.exec(at) || [])[1];
      if (w.unread) return 'unread ' + w.unread;
      if (/^users\//.test(at) && JSON.stringify(w).includes('pregnancyArchive')) return 'kept';
      if (!part) return /\/mhealth\//.test(at) ? 'unread ' + at : at.split('/')[0] + (at.includes('/pregnancy/') ? ', her journey' : '');
      if (!PARTS[part]) return 'unread ' + at;
      const data = w.delete ? {} : fields((w.update || {}).fields).data; // none, and nothing added either: only who may see it
      // An entry goes out as one added to its list, a changed field as that field: a save that names its fields empties only what it names.
      const adds = (w.updateTransforms || []).filter((t) => /^data\./.test(t.fieldPath)), mask = (w.updateMask || {}).fieldPaths, says = (k) => !mask || mask.includes('data') || mask.includes('data.' + k);
      return !data && !adds.length ? part + ', who sees it' : PARTS[part].some((k) => !none(was[k]) && says(k) && none((data || {})[k])) ? 'emptied ' + part : part + (JSON.stringify([data, adds]).includes('bp-last') ? ' with her last reading' : '');
    });
    const ahead = (P, was) => {
      const went = sent(P, was), k = went.indexOf('kept'), gone = went.filter((w) => /^emptied /.test(w));
      return { went, gone: [...new Set(gone)].sort().join(), ok: k >= 0 && !!gone.length && k < went.indexOf(gone[0]) && !went.some((w) => /^unread/.test(w)) };
    };

    for (const [R, how] of [['A', 'expecting'], ['T', 'trying']]) {
      if (!want(R) && !(R === 'A' && want('R'))) continue;
      console.log('\n' + R + '. ' + (how === 'trying' ? 'after a birth, "We\'re trying, not pregnant yet"' : 'after a birth, "We\'re expecting"'));
      const F = await family(R), P = await open(F, 'mia'); await born(R, F, P);
      P.__wire.length = 0;
      const had = await start(P, how);
      ok('(' + R + ': a new one is on her phone)', /^\d{13}$/.test(had.now) && had.now !== String(had.was.createdAt), had.now);
      await whole(F, had.was);
      const kept = await F.kept(), e = kept[0] || {};
      if (want(R)) {
        ok(R + ' one pregnancy is kept, as hers, with its baby', kept.length === 1 && !!F.baby && e.bornBabyId === F.baby && e.loss === false && e.ownerUid === F.mia, kept.map((x) => Object.keys(x)));
        ok(R + ' every field she had is in what is kept, as it was', !missing(had.was, e).length, { missing: missing(had.was, e) });
        ok(R + ' and what does not belong in it is not', !Object.keys(NOT_KEPT).filter((k) => k !== 'id' && k in e).length && e.id !== had.was.id, Object.keys(NOT_KEPT).filter((k) => k in e));
        ok(R + ' her notes on how she feels go on in the new one', had.mood.length === 2, had.mood);
        ok(R + ' the new one is on the server', !!(await until(async () => String(((await F.journey()) || {}).createdAt) === had.now, 15000)));
        const Q = await open(F, 'mia', P.browserContext()); await ready(Q);
        const again = await Q.evaluate(() => JSON.parse(JSON.stringify((state.pregnancyArchive || [])[0] || {})));
        ok(R + ' and it is all there when she opens Cubby again', !missing(had.was, again).length, { missing: missing(had.was, again) });
        await Q.close();
      }
      if (R === 'A' && want('R')) {
        // The same two pages from what is kept now and from what was kept before; and once with no cycle dates of her own.
        const [now, then] = await P.evaluate((keys) => {
          const real = state.pregnancyArchive, e0 = real[0], shots = (one) => {
            const out = []; [one, Object.assign({}, one, { periods: [] })].forEach((x) => {
              state.pregnancyArchive = [x]; openArchivedPregnancy(x.id); out.push(document.getElementById('sheet').innerText); openTtcDoctorReport(x.id); out.push(document.getElementById('reportOv').innerText); out.push(ttcVisitSummary(ttcReportRecord())); document.getElementById('reportOv').remove(); });
            return out; };
          const r = [shots(e0), shots(Object.fromEntries(keys.filter((k) => k in e0).map((k) => [k, e0[k]])))];
          state.pregnancyArchive = real; return r;
        }, BEFORE);
        ok('(R: both pages were read)', now.length === 6 && /Folic acid/.test(now[1]) && /118\/74/.test(now[0]), now.map((x) => x.slice(0, 80)));
        ok('R the kept page reads as before', now[0] === then[0] && now[3] === then[3], [now[0].slice(0, 300), then[0].slice(0, 300)]);
        ok('R "Your notes from trying" reads as before, on the page and when shared', now[1] === then[1] && now[2] === then[2], [now[2], then[2]]);
        ok('R and with no cycle dates of her own', now[4] === then[4] && now[5] === then[5], [now[5], then[5]]);
      }
      ok('(' + R + ': no error on her page)', !P.__errs.length, P.__errs);
      await P.browserContext().close();
    }

    if (want('P')) {
      console.log('\nP. someone she shares with starts one on their own phone');
      const F = await family('P'), P = await open(F, 'mia'); await born('P', F, P);
      await P.evaluate(async (u) => { await window.LL.pregSetShared([u]); for (const c of ['health', 'careteam', 'conditions']) await window.LL.matSetShared(c, [u]); }, F.dan);
      const Q = await open(F, 'dan');
      const holds = await until(() => Q.evaluate(() => { const p = state.pregnancy; return !!(p && p.bornBabyId && (p.nausea || []).length && (p.careTeam || []).length && Object.keys(p.conditions || {}).length); }), 20000);
      ok('(P: their phone shows her record, readings and all)', !!holds);
      await start(Q);
      const e = await until(async () => (await F.kept('dan'))[0], 15000);
      ok('P they keep the keepsakes, and nothing of her health', !!e && Object.keys(e).sort().join() === KEEPSAKES.join(), e && Object.keys(e).sort());
      await Q.browserContext().close(); await P.browserContext().close();
    }

    if (want('L')) {
      console.log('\nL. "Keep my memories" after a loss');
      const F = await family('L'), P = await open(F, 'mia');
      ok('(L: her phone opens, her health read)', P.__ok && !!(await ready(P)));
      await start(P); await fill(P); await until(async () => ((await F.health()) || {}).nausea, 15000);
      await P.evaluate(() => { state.pregnancy.observations[0].more = undefined; endPregnancy(true); });
      const e = await until(async () => (await F.kept())[0], 15000);
      ok('L it is on the server in the same visit, a note she never finished and all', !!e && e.observations.length === 2);
      ok('L it keeps what it kept before, and her health logs are not in it', !!e && e.loss === true && Object.keys(e).sort().join() === LOSS.join(), e && Object.keys(e).sort());
      await P.browserContext().close();
    }

    if (want('S')) {
      console.log('\nS. kept pregnancies too large for one record');
      const F = await family('S'), older = { id: 'older', ownerUid: F.mia, endedAt: 1700000000000, weeks: 39, loss: false, bornBabyId: 'baby-older', birthAt: 1700000000000, dueDate: 1700500000000, moments: [], journey: {},
        symptoms: Array.from({ length: 6000 }, (_, i) => ({ id: 'older-' + i, at: 1690000000000 + i, text: 'a longer note about how that day went, '.repeat(3).slice(0, 100) })) };
      await write('users/' + F.mia, { householdId: F.HH, pregnancyArchive: [older], pregnancyArchiveAt: 1700000000000 });
      const P = await open(F, 'mia'); await born('S', F, P, { nausea: 3600, supplementLog: 2400, bp: 500 });
      const had = await start(P), all = Object.assign({}, had.was, { journey: had.was.journey.saved });
      const tooBig = await write('users/too-big', { pregnancyArchive: [all, older] });
      ok('(S: the two whole are more than one record may hold, and the server says so)', size([all, older]) > 1048576 && /size|exceeds|large/i.test(tooBig), { bytes: size([all, older]), said: tooBig });
      const kept = await until(async () => { const k = await F.kept(); return k.length === 2 && k; }, 20000) || await F.kept(), e = kept[0] || {};
      ok('S the older one is as it was', same(kept[kept.length - 1], older), kept.map((x) => x.id));
      ok('S the one before this is kept beside it, with all that was kept before', kept.length === 2 && !BEFORE.filter((k) => k !== 'id' && k !== 'endedAt' && k !== 'weeks' && k !== 'loss' && missing({ [k]: had.was[k] }, e).length).length, Object.keys(e));
      const out = missing(had.was, e);
      ok('S what found no room is named in it, and the rest is there', out.length > 0 && out.length < 3 && same((e.leftOut || []).slice().sort(), out.slice().sort()), { out, named: e.leftOut });
      ok('S and the new one is on the server', !!(await until(async () => String(((await F.journey()) || {}).createdAt) === had.now, 15000)));
      await P.browserContext().close();
    }

    if (want('O')) {
      console.log('\nO. she starts it with no signal, and closes Cubby');
      const F = await family('O'), P = await open(F, 'mia'); await born('O', F, P);
      // Everything so far is with the server: what this phone holds back, then every write it has made.
      ok('(O: all she did before is saved)', await Promise.race([P.evaluate(() => window.LL.waitSaved().then(() => true)), sleep(60000).then(() => false)]));
      /* From here nothing gets through. A save of the family's record, then a reading she logs: both wait in the phone's own
         queue, in that order, ahead of all that follows. How much of it is on its way when the signal goes is up to the phone. */
      const HER = `households/${F.HH}/mhealth/${F.mia}/cat/`, queued = (path) => P.evaluate((p) => window.LL.db.doc(p).get({ source: 'cache' }).then((d) => JSON.parse(JSON.stringify((d.data() || {}).data || {})), () => ({})), path);
      P.__stay = true; await P.evaluate((h) => { window.LL.db.doc('households/' + h).update({ updatedAt: window.LL.serverTimestamp() }).catch(() => {}); }, F.HH);
      await P.evaluate(() => { state.pregnancy.bp.push({ id: 'bp-last', at: Date.now(), sys: 121, dia: 77 }); persist(); });
      ok('(O: a reading of hers waits when the signal goes, and something is on its way)', !!(await until(async () => P.__stuck.length && ((await queued(HER + 'health')).bp || []).some((b) => b.id === 'bp-last'), 30000)), P.__stuck.length);
      P.__down = true; await P.evaluate(() => { window.__netDown = true; window.dispatchEvent(new Event('offline')); }); await sleep(400);
      const had = await start(P);
      ok('(O: the start waits too, to its last record)', !!(await until(async () => none((await queued(HER + 'conditions')).conditions) && String((await queued(`households/${F.HH}/pregnancy/${F.mia}`)).createdAt) === had.now, 30000)));
      ok('(O: nothing has left her phone)', !(await F.kept()).length && String(((await F.journey()) || {}).createdAt) === String(had.was.createdAt) && ((await F.health()).nausea || []).length === 2);
      const ctx = P.browserContext(); await P.close();
      const Q = await open(F, 'mia', ctx), e = await whole(F, had.was, 25000);
      ok('O back online, every field she had is in what is kept', !!e, { missing: missing(had.was, (await F.kept())[0]) });
      ok('O the new one is there, its health records empty', !!(await until(async () => String(((await F.journey()) || {}).createdAt) === had.now && !((await F.health()) || {}).nausea.length, 15000)));
      await until(() => ahead(Q, had.was).gone.split(',').length >= 3, 10000);
      const out = ahead(Q, had.was);
      const hers = out.went.filter((w) => /^(kept|emptied .*|(health|careteam|conditions|mood)( .*)?)$/.test(w));
      ok('(O: of her own records that reading went out first, with all she had logged)', hers[0] === 'health with her last reading', out);
      ok('(O: and a save of the family stood in front of it)', out.went[0] === 'households', out);
      // Her notes on how she feels are hers across pregnancies: never emptied.
      ok('(O: her readings, her care team and her conditions were each emptied, and nothing else of hers)', out.gone === 'emptied careteam,emptied conditions,emptied health', out);
      ok('O and what is kept went out ahead of every one of them', out.ok, out);
      await ctx.close();
    }

    if (want('F')) {
      console.log('\nF. the server refuses what is kept');
      const F = await family('F'), P = await open(F, 'mia'); await born('F', F, P);
      ok('(F: the server will take anything of hers but that)', SHUT !== RULES && (await setRules(SHUT)) === 200);
      await P.evaluate(() => { const was = window.cubbyTrack; window.__said = []; window.cubbyTrack = function (n, p) { window.__said.push([n, p]); return was && was.apply(this, arguments); }; });
      const had = await start(P);
      ok('F the new one is on the server all the same', !!(await until(async () => String(((await F.journey()) || {}).createdAt) === had.now, 15000)));
      await sleep(800); ok('(F: and it did refuse)', !(await F.kept()).length);
      const before = P.__refused;
      await P.evaluate(() => { state.pregnancy.birthPlan = 'one more save'; persist(); });
      ok('F the next save on the same page sends it again', !!(await until(() => P.__refused > before, 5000)), [before, P.__refused]); await sleep(500);
      const said = await P.evaluate(() => window.__said.filter((x) => x[0] === 'save.failed').map((x) => x[1]));
      ok('F it is counted as a failed save, once, with no word about what it was', same(said, [{ error: 'permission_denied', retries: 0, offline: 'no' }]), said);
      const ctx = P.browserContext(); await P.close();
      const Q = await open(F, 'mia', ctx); await ready(Q);
      // Waited for: the server must have refused this one before it takes it again below.
      ok('F and opening Cubby again sends it again', !!(await until(() => Q.__refused === 1, 15000)), Q.__refused); await sleep(400);
      const here = await Q.evaluate(() => JSON.parse(JSON.stringify((state.pregnancyArchive || [])[0] || {})));
      ok('F it is whole on her phone when she opens Cubby again', !missing(had.was, here).length, { missing: missing(had.was, here) });
      ok('(F: still refused, then taken again)', !(await F.kept()).length && (await setRules(RULES)) === 200);
      await Q.evaluate(() => { state.pregnancy.birthPlan = 'a later save'; persist(); });
      ok('F and it goes up with a later save', !!(await whole(F, had.was, 15000)), { missing: missing(had.was, (await F.kept())[0]) });
      await setRules(RULES); await ctx.close();
    }

    if (want('D')) {
      console.log('\nD. she deletes her account');
      const F = await family('D'), P = await open(F, 'mia'); await born('D', F, P);
      await start(P); await until(async () => (await F.kept())[0], 15000);
      const key = 'cubby-pregarch-' + F.mia, holds = (k) => P.evaluate((x) => (localStorage.getItem(x) || '').includes('nausea-0') || (localStorage.getItem(x) || '').includes('weights-0'), k);
      ok('(D: it is on the server and on her phone)', (await F.kept()).length === 1 && await holds(key));
      const res = await P.evaluate(() => window.LL.deleteAccount().then(() => 'resolved', (e) => String((e && (e.code || e.message)) || e)));
      ok('(D: her deletion finished)', res === 'resolved', res);
      ok('D it is gone from the server', (await read('users/' + F.mia)) === null);
      ok('D and from her phone', (await P.evaluate((k) => localStorage.getItem(k), key)) === null);
      await P.browserContext().close();
    }

    /* The same list on more than one device. An entry is put on it the way every screen does it, then persist(); it is taken
       off by the button she has for it. */
    const entry = (id, o) => Object.assign({ id, endedAt: 1700000000000, weeks: 9, loss: true, moments: [{ id: 'm-' + id, week: 9, at: 1700000000000, note: id }], journey: {} }, o);
    const noted = (id, o) => entry(id, Object.assign({ moodLog: [{ id: 'n-' + id, at: 1700000000000, note: 'hers' }] }, o));   // more than keepsakes: it stays when they go
    const names = (l) => (l || []).map((a) => (a.id || 'no id') + (a.v || '') + ((a.moments || []).length ? '' : ' bare')).sort().join(', ');
    const shown = async (P) => names(await P.evaluate(() => JSON.parse(JSON.stringify(state.pregnancyArchive || []))));
    const onServer = async (F, want, who) => { let g = ''; await until(async () => (g = names(await F.kept(who))) === want, 30000); return g; };
    const seed = (F, list, who) => write('users/' + F[who || 'mia'], { householdId: F.HH, pregnancyArchive: list, pregnancyArchiveAt: 1700000000000 });
    const keep = (P, id) => P.evaluate((a) => { state.pregnancyArchive.unshift(Object.assign(a, { endedAt: Date.now() })); persist(); }, entry(id));
    const signal = async (P, on) => { P.__down = !on; await P.evaluate((up) => { window.__netDown = !up; window.dispatchEvent(new Event(up ? 'online' : 'offline')); }, on); await sleep(300); };
    const again = async (F, P, pre) => { const ctx = P.browserContext(); await P.close(); const Q = await open(F, 'mia', ctx, pre); await sleep(1500); return Q; };
    const remove = async (P) => { await P.evaluate(() => { removeKeptMemories(); [...document.querySelectorAll('#sheet button')].find((b) => /Remove them/.test(b.textContent)).click(); }); };

    if (want('B')) {
      console.log('\nB. two devices, open side by side');
      const F = await family('B'); await seed(F, [entry('first')]);
      let P = await open(F, 'mia'); const T = await open(F, 'mia');
      ok('(B: both show what is there)', (await shown(P)) === 'first' && (await shown(T)) === 'first', [await shown(P), await shown(T)]);
      await keep(P, 'second'); ok('(B: the first device\'s is on the server)', (await onServer(F, 'first, second')) === 'first, second');
      ok('(B: the second device has not heard of it)', (await shown(T)) === 'first');
      await keep(T, 'third'); let g = await onServer(F, 'first, second, third');
      ok('B the second device keeps one: all three are on the server', g === 'first, second, third', g);
      await signal(P, false); await keep(P, 'fourth'); await sleep(800);
      ok('(B: that one waits for a signal)', !/fourth/.test(names(await F.kept())));
      await keep(T, 'fifth'); await onServer(F, 'fifth, first, second, third'); await signal(P, true);
      g = await onServer(F, 'fifth, first, fourth, second, third'); ok('B and with no signal on one of them: all five', g === 'fifth, first, fourth, second, third', g);
      P = await again(F, P); const order = await P.evaluate(() => state.pregnancyArchive.map((a) => a.id).join());
      ok('B opened again, they show the newest first', order === 'fifth,fourth,third,second,first', order);
      await P.browserContext().close(); await T.browserContext().close();
    }

    if (want('G')) {
      console.log('\nG. a copy from an earlier Cubby on this device');
      const F = await family('G'); await seed(F, [entry('first')]);
      const P = await open(F, 'mia', null, ['cubby-pregarch-' + F.mia, { at: Date.now(), arr: [entry('old')] }]);
      const here = await shown(P), g = await onServer(F, 'first, old');
      ok('G both show', here === 'first, old', here);
      ok('G and both are on the server, with nothing tapped', g === 'first, old', g);
      await P.browserContext().close();
    }

    if (want('I')) {
      console.log('\nI. an entry without an id, and two with one id');
      const bare = entry('x'); delete bare.id;
      const F = await family('I'); await seed(F, [bare, entry('first', { v: 1 }), entry('other'), entry('first', { v: 2 })]);
      const P = await open(F, 'mia'), here = await shown(P);
      ok('I each shows once, of the two the one that arrived last', here === 'first2, no id, other', here);
      await keep(P, 'second'); const g = await onServer(F, 'first2, no id, other, second');
      ok('I and after the next save the server has the same', g === 'first2, no id, other, second', g);
      await P.browserContext().close();
    }

    if (want('M')) {
      console.log('\nM. it stands on the server a little differently from here');
      const F = await family('M'); await seed(F, [noted('first'), noted('other')]);
      let P = await open(F, 'mia'); ok('(M: both show)', (await shown(P)) === 'first, other', await shown(P));
      await seed(F, [noted('first', { v: 'b' }), noted('other')]);
      await P.evaluate(() => { state.pregnancyArchive.find((a) => a.id === 'first').moments = []; persist(); });
      let g = await onServer(F, 'first bare, firstb, other'); ok('(M: the two stand side by side)', g === 'first bare, firstb, other', g);
      P = await again(F, P); const here = await shown(P);
      ok('M it shows once, as she left it, and the other one is there', here === 'first bare, other', here);
      // The server's answer comes after this opening has sent what waited, so what is left over goes with the next save.
      g = names(await F.kept()); console.log('       on the server before the save: ' + g); ok('(M: until then the extra copy stands there)', g === 'first bare, firstb, other', g);
      await P.evaluate(() => persist()); g = await onServer(F, 'first bare, other'); console.log('       and after it: ' + g);
      ok('M and with the next save so it is on the server', g === 'first bare, other', g);
      await P.browserContext().close();
    }

    if (want('Q')) {
      console.log('\nQ. removed on one device, a change waiting on the other');
      const F = await family('Q'); await seed(F, [entry('first'), noted('other')]);
      let P = await open(F, 'mia'), T = await open(F, 'mia'); await signal(T, false);
      await T.evaluate(() => { state.pregnancyArchive.forEach((a) => { a.v = 'c'; }); persist(); }); await sleep(800);
      await remove(P); let g = await onServer(F, 'other bare'); ok('(Q: removed, on the server too)', g === 'other bare', g);
      await signal(T, true); g = await onServer(F, 'firstc, other bare, otherc'); ok('(Q: then the other device\'s change arrives)', /firstc/.test(g) && /otherc/.test(g), g);
      P = await again(F, P); T = await again(F, T); const a = await shown(P), b = await shown(T);
      ok('Q it stays removed on the one', a === 'otherc bare', a); ok('Q and on the other', b === 'otherc bare', b);
      g = names(await F.kept()); console.log('       on the server before the next opening: ' + g); ok('(Q: until then what arrived late stands there)', g === 'firstc, other bare, otherc', g);
      P = await again(F, P); g = await onServer(F, 'otherc bare'); console.log('       and after it: ' + g); // nothing tapped
      ok('Q and on the server, once she opens Cubby again', g === 'otherc bare', g);
      await P.browserContext().close(); await T.browserContext().close();
    }

    if (want('W')) {
      console.log('\nW. kept with no signal, Cubby closed, then refused');
      const F = await family('W'); await seed(F, [entry('first')]);
      let P = await open(F, 'mia'); await signal(P, false); await keep(P, 'second'); await sleep(1000);
      ok('(W: it has not left the device, and the server will refuse it)', names(await F.kept()) === 'first' && SHUT !== RULES && (await setRules(SHUT)) === 200);
      P = await again(F, P); let here = await shown(P); ok('W it shows when she opens Cubby again', here === 'first, second', here);
      await until(() => P.__refused > 0, 15000); await sleep(1500);
      ok('(W: refused)', names(await F.kept()) === 'first');
      P = await again(F, P); here = await shown(P); ok('W and the time after that', here === 'first, second', here);
      ok('(W: taken again)', (await setRules(RULES)) === 200); await P.evaluate(() => persist());
      const g = await onServer(F, 'first, second'); ok('W and it goes up with a later save', g === 'first, second', g);
      await setRules(RULES); await P.browserContext().close();
    }

    if (want('H')) {
      console.log('\nH. someone else signs in on this device while a save waits');
      const F = await family('H'); await seed(F, [entry('first')]); await seed(F, [entry('his')], 'dan');
      const P = await open(F, 'mia'); P.__held = true; await keep(P, 'second'); await sleep(1000);
      ok('(H: hers has not arrived)', names(await F.kept()) === 'first');
      const swap = async (who) => {
        await P.evaluate(() => window.LL.auth.signOut()); await sleep(800); P.__held = false;
        await P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), F[who + 'Mail'], PW);
        const there = await until(() => P.evaluate((u) => !!(window.LL && window.LL.householdId && window.LL.auth.currentUser && window.LL.auth.currentUser.uid === u && !document.getElementById('llAuthOv')), F[who]), 45000); await sleep(1500);
        ok('(H: ' + who + ' is in)', !!there);
      };
      await swap('dan'); let here = await shown(P); ok('H the next person sees their own, and nothing of hers', here === 'his', here);
      await keep(P, 'theirs'); let g = await onServer(F, 'his, theirs', 'dan'); ok('H and what they keep goes to their record alone', g === 'his, theirs' && !/his/.test(names(await F.kept())), [g, names(await F.kept())]);
      await swap('mia'); here = await shown(P); ok('H back again, she sees hers, the one that waited too', here === 'first, second', here);
      g = await onServer(F, 'first, second'); ok('H and it is on the server', g === 'first, second', g);
      g = names(await F.kept('dan')); ok('H and theirs is as they left it', g === 'his, theirs', g);
      await P.browserContext().close();
    }
  };

  try {
    if (part === 1) for (let t = 0; t < TIMES; t++) await run('base' + (t || ''));
    if (SELF_TEST) {
      console.log('\nbroken copies: each must turn its own row red');
      const cut = (src, a, b) => { if (src.split(a).length !== 2) throw new Error('without throwing: not found once: ' + a.slice(0, 60)); return src.replace(a, () => b); };
      const inPage = (a, b) => ({ page: cut(PAGE, a, b) }), inStore = (a, b) => ({ store: cut(STORE, a, b) });
      const ARCHIVE = "    syncPregArchive(uidNow); // kept memories and kept pregnancies -> her self-only users/{uid} doc\n", HEALTH_OUT = "    syncMaternal(uidNow); // owner-only; writes her private categories to the protected mhealth docs\n";
      const COPIES = [
        ['only the old list of fields is kept', inPage("  more.forEach(k=>{ entry[k]=prev[k]; });\n", ''), ['A', 'T']],
        ['one field more is left out, with a reason of the app\'s own', inPage("  moodLog:'hers across", "  kicks:'counted', moodLog:'hers across"), ['A', 'T']],
        ['her notes on how she feels are kept there too', inPage("  moodLog:'hers across pregnancies: it goes on in the next one',\n", ''), ['A', 'T']],
        ['a half-finished reading goes out as it is', inStore('var is = plainCopy(arr);', 'var is = arr;'), ['A', 'T', 'L']],
        ['a refusal is not counted', inStore('syncPregArchive._saidAt = at; saveFailed(e, n - 1);', 'syncPregArchive._saidAt = at;'), ['F']],
        ['a refusal is counted every time', inStore('if (!syncPregArchive._saidAt || at - syncPregArchive._saidAt > 120000)', 'if (n)'), ['F']],
        ['the trying screen keeps nothing', inPage('  archiveBornPregnancy(state.pregnancy); // the same archive the expecting door writes\n', ''), ['T']],
        ['"Your notes from trying" reads the whole record', inPage('const p=(rec&&rec!==state.pregnancy)?tryingRecord(rec):state.pregnancy;', 'const p=rec||state.pregnancy;'), ['R']],
        ['someone she shares with gets it too', inPage('const more=mine?Object.keys', 'const more=true?Object.keys'), ['P']],
        ['a loss keeps the whole record', inPage('      mine?tryingRecord(p):{},\n      (mine&&p.moodLog', '      mine?Object.assign({},p,{loss:true}):{},\n      (mine&&p.moodLog'), ['L']],
        ['no room is kept', inPage('if(before+len(entry)>KEPT_ROOM)', 'if(false)'), ['S']],
        ['what found no room is not named', inPage(' entry.leftOut=(entry.leftOut||[]).concat(k);', ''), ['S']],
        ['the older ones make room', inPage('  state.pregnancyArchive.unshift(entry);\n', '  state.pregnancyArchive=[entry];\n'), ['S']],
        ['what is kept goes out last', { store: cut(cut(STORE, ARCHIVE, ''), HEALTH_OUT, HEALTH_OUT + ARCHIVE) }, ['O']],
        ['nothing is kept on the phone', inStore('      localStorage.setItem(pregArchCacheKey(uidNow), JSON.stringify({ at: pregArchiveStamp, arr: arr, ch: pregArchUnsent(sig, arr) }));\n', ''), ['F']],
        ['once refused, it is not sent again', inStore('      pregArchSent = pregArchPut(pregArchSent, ch.add, ch.out); knownPregArchive = null; // it goes out again with the next save\n', ''), ['F']],
        ['the copy on her phone outlives her account', inStore('      try { localStorage.removeItem(pregArchCacheKey(uid)); } catch (e) {}\n', ''), ['D']],
        ['a device sends all it has', inStore('{ pregnancyArchive: F.arrayUnion.apply(F, ch.add), pregnancyArchiveAt: at1 }', '{ pregnancyArchive: is, pregnancyArchiveAt: at1 }'), ['B']],
        ['they show in the order they arrived', inStore('.sort(function (x, y) { return (y.a.endedAt || 0) - (x.a.endedAt || 0) || x.i - y.i; })', ''), ['B']],
        ['the copy on the device takes the place of the server\'s', inStore('pregArchShown(pregArchPut(list, pregArchList(ch.out), pregArchList(ch.add)), pregArchGone)', 'pregArchShown(cache && (cache.at || 0) > cloudAt ? cache.arr : list, pregArchGone)'), ['G']],
        ['an entry without an id is passed over', inStore('return !x.a.id || (last[x.a.id] === x.i && !no[x.a.id]);', 'return last[x.a.id] === x.i && !no[x.a.id];'), ['I']],
        ['two with one id both show', inStore('(last[x.a.id] === x.i && !no[x.a.id])', '!no[x.a.id]'), ['I', 'M']],
        ['what was removed is not remembered', inStore('    gone.forEach(function (g) { no[g] = 1; });', '    '), ['Q']],
        ['what is left over is never cleared', inStore('knownPregArchive = left.out.length || left.add.length ? null : pregArchCacheSig;', 'knownPregArchive = pregArchCacheSig;'), ['M', 'Q']],
        ['what was read counts as sent', inStore('plainCopy(pregArchPut(list, pregArchList(ch.add), pregArchList(ch.out)))', 'plainCopy(list)'), ['W']],
        ['one copy on the device, whoever is signed in', inStore("return 'cubby-pregarch-' + uidNow;", "return 'cubby-pregarch-';"), ['H']],
        ['her care team alone is emptied ahead of it', inStore(ARCHIVE, "    if ((state.pregnancyArchive || []).length && !((state.pregnancy || {}).careTeam || []).length) hhRef.collection('mhealth').doc(uidNow).collection('cat').doc('careteam').set({ ownerUid: uidNow, category: 'careteam', data: { careTeam: [] }, sharedWith: [], updatedAt: window.LL.serverTimestamp() });\n" + ARCHIVE), ['O']]
      ];
      const marked = (c) => Object.assign({}, c, c.store ? { store: 'window.__copy = 1;\n' + c.store } : {}, c.page ? { page: c.page.replace('<head>', '<head><script>window.__copy = 1;</script>') } : {});
      for (let i = 0; i < COPIES.length; i++) {
        const [n, copy, rows] = COPIES[i], p0 = pass, f0 = fail; if (i % parts !== part - 1 || (ONLY.length && !rows.some((r) => ONLY.includes(r)))) continue;
        for (let t = 0; t < TIMES; t++) {
          inCopy = true; red = []; await run('m' + i + (t ? 'x' + t : ''), marked(copy), rows); inCopy = false; pass = p0; fail = f0;
          const staged = red.filter((r) => r[0] === '('), hit = rows.filter((r) => red.some((x) => x.startsWith(r + ' ')));
          ok('broken copy, ' + n + ': ' + rows.join(' and ') + ' red', hit.length === rows.length && !staged.length, red);
        }
      }
    }
  } catch (e) { inCopy = false; ok('the run finished without throwing', false, String(e && e.stack).slice(0, 500)); }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'ARCHIVE-WHOLE-RECORD: FAIL' : 'ARCHIVE-WHOLE-RECORD: PASS'));
  process.exit(fail ? 1 : 0);
})();
