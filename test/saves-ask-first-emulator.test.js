/* Two phones change the same part of the family's record: both changes stay, with and without signal, and a change is never less
 * safe on the phone than it was. Dan's phone is the one without signal; Mia's has it.
 *   P1 P2 P3  he writes a note on a dose, marks one of the other child, takes a mark back; she marks another dose meanwhile.
 *   E   the same as P1, and she marks hers BEFORE he writes, after he lost signal.
 *   O M MS  the children list, the medicines, the milestones: one change each.
 *   W   he has signal, but his phone has not heard from the server yet (just opened again).
 *   K   he has signal, marks a dose, and the page dies at once; KA before the server's answer; KS before the save gets out.
 *   TA  a second change while his phone is asking about the first. LA the answer is older than what his phone has heard meanwhile.
 *   HJ HK  she writes on in her pregnancy and logs a nappy while an answer comes in, or a refusal: they go by their own timer.
 *   ST  a tap in the very moment the answer is taken in. F his phone hears the server, but no ask comes back. S2 a closed tab's change.
 *  What must never get worse: K2 no signal and the page dies; B Cubby opened again without signal; V the phone is almost full; T1 an
 *  earlier change of his own is still on its way; RB what a closed page left a week ago is taken in; S two tabs; L log out without
 *  signal; Z nobody touches anything, and nothing is sent or asked.
 *   LO  two tabs, a change waits in the second, he logs out in the first and signs in again; LF the second was frozen and dies; LN Mia
 *   signs in instead. FR he comes back to a phone that was still asking. NF a brand-new family. H a nap, and the phone locked at once.
 *  Open, printed and never a pass: P4 the same dose changed by both; X both with signal at the same moment; VF the phone is full to
 *  the last letter.
 *
 *   node saves-ask-first-emulator.test.js     SAVES_ONLY=P1,E for some rows
 *   --self-test: the app with one half taken out at a time; the row for that half must turn red. SAVES_COPIES=1,4 for some.
 *   A copy whose row could not be staged is staged again, three times at most, each printed; the app's own rows are not.
 *   SAVES_SLOW=6: every page has a sixth of the machine.
 *   --part=1/5: every fifth row, or with --self-test every fifth copy.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8957, AUTH_PORT = Number(process.env.AUTH_PORT) || 9957, WEB_PORT = Number(process.env.WEB_PORT) || 8958;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-saves';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-list';
const SELF_TEST = process.argv.includes('--self-test');
const RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

if (!process.env.SAVES_INNER) {
  for (const a of process.argv.slice(2)) if (!/^--(self-test|part=(\d+\/\d+|closed))$/.test(a)) { console.error('not an argument of this test: ' + a); process.exit(2); }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-saves-'));
  fs.writeFileSync(path.join(scratch, 'firestore.rules'), RULES);
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'), `node ${JSON.stringify(__filename)}${process.argv.slice(2).filter((x) => /^--(self-test|part=(\d+\/\d+|closed))$/.test(x)).map((x) => ' ' + x).join('')}`],
    { cwd: scratch, env: Object.assign({}, process.env, { SAVES_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  return;
}

let pass = 0, fail = 0, inCopy = false, red = [], missed = ''; // missed: the first staging that did not come about, and what was found instead
const ok = (n, c, extra) => {
  const at = inCopy ? '     |  ' : '  ';
  if (c) { pass++; if (!inCopy) console.log(at + 'ok   ' + n); return; }
  fail++; red.push(n); if (n.startsWith('(')) missed = missed || n + (extra === undefined ? '' : ' ' + JSON.stringify(extra).slice(0, 500)); console.log(at + (inCopy ? 'red  ' : 'FAIL ') + n + (extra === undefined ? '' : '\n' + at + '     got: ' + JSON.stringify(extra).slice(0, 700)));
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
// Another phone's word about one part of the family's record, and nothing else.
const patch = async (p, part, v) => { const r = await fetch(DOCS + p + '?updateMask.fieldPaths=app.' + part, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: { app: { mapValue: { fields: { [part]: val(v) } } } } }) }); if (!r.ok) throw new Error('admin patch ' + r.status); };
const setRules = async (content) => { const r = await fetch(`http://localhost:${FS_PORT}/emulator/v1/projects/${PAGE_PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) }); return r.status; };
const write = async (p, o) => { const r = await fetch(DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: val(o).mapValue.fields }) }); return r.ok ? '' : (await r.text()).slice(0, 300); };

// SAVES_HERS: Mia's phone runs another build's store (an older version beside this one).
const HERS = process.env.SAVES_HERS ? fs.readFileSync(process.env.SAVES_HERS, 'utf8') : null;
const SLOW = Number(process.env.SAVES_SLOW) || 1;
const ONLY = (process.env.SAVES_ONLY || '').split(',').filter(Boolean);

(async () => {
  console.log('\ntwo phones change the same part; real client, real rules\n');
  const serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serve.kill(); } catch (e) {} });
  const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), PAGE = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8'), EXTRAS = fs.readFileSync(path.join(ROOT, 'app', 'cubby-extras.js'), 'utf8');
  const between = (src, a, b, c) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0 || src.indexOf(a, i + 1) >= 0) throw new Error('without throwing: not found once: ' + a); return src.slice(0, i) + c + src.slice(j); };
  const OLDER = EXTRAS;
  const served = (f) => fetch(`http://localhost:${WEB_PORT}/app/${f}`).then((r) => r.text()).catch(() => '');
  ok('(the static server serves THIS checkout)', !!(await until(async () => (await served('store-firebase.js')) === STORE && (await served('')) === PAGE, 10000)));
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 120000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });

  // For the rows about a change taken back: the listener says of each snapshot whether it took it in or passed over it. Nothing else changes.
  const { sheetsFirstRun, SHEETS } = require(path.join(ROOT, 'test', 'helpers', 'story-off.js'));   // NR and NF add a child by its sheet; what a new account sees first is row SF's
  let ECHO = false, MANY = false, OLDSHEETS = false, EARLY = null; const heard = (st) => { const a = /if \(booted && ([^;]*)\) return; \/\/ our own write echo/; if (!a.test(st)) throw new Error('the listener\'s line was not found'); return st.replace(a, (m, c) => `{ const own = !!doc.metadata.hasPendingWrites, over = booted && (${c}); (window.__echo = window.__echo || []).push([over ? 'passed over' : 'taken in', own ? 'own' : 'server', Date.now()]); if (over) return; } // our own write echo`); };
  const run = async (tag, copy, only) => {
    const want = (R) => (!only || only.includes(R)) && (!ONLY.length || ONLY.includes(R));
    const page = async (ctx, older, hold, down, hers) => {
      ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const P = await ctx.newPage(); P.__down = !!down; P.__deaf = false; P.__mute = false; P.__words = []; P.__hold = !!hold; P.on('error', () => {}); P.__held = []; P.__holdAsk = false; P.__oldAnswer = false; P.__noAsk = false; P.__asks = 0; P.__t = []; P.__commits = 0; P.__lag = 0; P.__said = []; P.__sdk = []; P.__wire = []; P.__errs = [];
      // What the app says in the console; Firestore's own lines about a lost connection are not the app's.
      P.on('console', (m) => { if (/^(warn|error)/.test(m.type())) (/@firebase|Failed to load resource|net::|WebChannel/.test(m.text()) ? P.__sdk : P.__said).push(m.text().slice(0, 260)); });
      P.on('pageerror', (e) => P.__errs.push(String(e.message).slice(0, 200)));
      if (SLOW > 1) await P.emulateCPUThrottling(SLOW);
      await P.setRequestInterception(true);
      await P.setBypassServiceWorker(true); // or a second open is answered from the app's own cache
      P.on('request', (rq) => {
        const u = rq.url(), db = u.indexOf(':' + FS_PORT + '/') >= 0;
        if (P.__down && (db || u.indexOf(':' + AUTH_PORT + '/') >= 0)) return rq.abort('internetdisconnected');
        if (P.__deaf && db && /\/Listen\/channel/.test(u)) return rq.abort('internetdisconnected');
        if (P.__mute && db && /\/Listen\/channel/.test(u)) { P.__words.push(rq); return; } // the listener's words wait, until speak()
        if (db && rq.method() === 'POST' && /\/Write\/channel/.test(u)) {
          const b = decodeURIComponent((rq.postData() || '').replace(/\+/g, ' ').replace(/%(?![0-9A-Fa-f]{2})/g, '%25')); P.__wire.push(b); P.__t.push(['write', Date.now()]);
          if (P.__hold && (P.__hold === true ? /app\.vaccines/ : P.__hold).test(b)) { P.__held.push(rq); return; }
        }
        if (db && rq.method() === 'POST' && /\/documents:commit/.test(u)) P.__commits++;
        // The family's own document asked for by itself. Held; or answered at once by the server and brought to the page only later; or never answered.
        if (db && rq.method() === 'POST' && /\/documents:batchGet/.test(u) && /\/households\/[^\/"]+"/.test(rq.postData() || '')) {
          P.__asks++; P.__t.push(['ask', Date.now()]);
          if (P.__noAsk) return rq.abort('internetdisconnected');
          if (P.__oldAnswer) { const h = Object.assign({ origin: `http://localhost:${WEB_PORT}` }, rq.headers()); P.__old = fetch(u, { method: 'POST', headers: h, body: rq.postData() }).then(async (r) => ({ rq, status: r.status, headers: Object.fromEntries([...r.headers].filter(([k]) => !/^content-(encoding|length)$|^transfer-encoding$/.test(k))), body: await r.text() })); P.__oldAnswer = false; return; }
          if (P.__holdAsk) { P.__held.push(rq); return; }
        }
        const extras = older ? OLDER : copy && copy.extras;
        if (extras && /\/app\/cubby-extras\.js(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'application/javascript', body: extras });
        if (copy && copy.page && /\/app\/(index\.html)?(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: copy.page });
        if (hers && /\/app\/store-firebase\.js(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'application/javascript', body: hers });
        if (ECHO && /\/app\/store-firebase\.js(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'application/javascript', body: heard((copy && copy.store) || STORE) });
        if (copy && copy.store && /\/app\/store-firebase\.js(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'application/javascript', body: copy.store });
        if (P.__lag && db) { setTimeout(() => rq.continue().catch(() => {}), P.__lag); return; } // the way there; the way back is Chrome's own latency (far)
        rq.continue();
      });
      await P.evaluateOnNewDocument(() => { const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine'); Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return window.__netDown ? false : d.get.call(this); } }); });
      if (OLDSHEETS) await sheetsFirstRun(P);
      if (EARLY) await P.evaluateOnNewDocument(...EARLY);
      if (down) await P.evaluateOnNewDocument(() => { window.__netDown = true; });
      // Firestore sends one request of a phone's saves at a time, and several at once only when the page came over HTTP/2 (or the server allows it). The emulator speaks HTTP/1.1: with MANY the page says HTTP/2.
      if (MANY) await P.evaluateOnNewDocument(() => { Object.defineProperty(PerformanceResourceTiming.prototype, 'nextHopProtocol', { configurable: true, get: () => 'h2' }); });
      await P.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await P.goto(`http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}${OLDSHEETS ? SHEETS : ''}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await P.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
      return P;
    };
    const soonAgain = (P) => P.evaluate(() => { const st = window.setTimeout; window.setTimeout = (f, ms, ...a) => st(f, ms === 300000 ? 3000 : ms, ...a); });   // after a refusal the phone tries again in five minutes; here after three seconds
    const notices = (P) => P.evaluate(() => { window.__toasts = []; const was = window.toast; if (was) window.toast = function (t) { window.__toasts.push(String(t)); return was.apply(this, arguments); }; });
    const open = async (F, who, older, hold) => {
      const ctx = null, P = await page(ctx, older, hold, false, who === 'mia' && HERS);
      if (!ctx) await P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), F[who + 'Mail'], PW);
      P.__ok = await P.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
      if (copy) ok('(' + who + ': this page runs the copy)', (older && copy.extras) || await P.evaluate(() => window.__copy === 1));
      await notices(P);
      return P;
    };
    const family = async (R, babies) => {
      const HH = 'hs-' + tag + R.toLowerCase(), F = { HH };
      for (const w of ['mia', 'dan']) {
        F[w + 'Mail'] = `${w}.${tag}${R.toLowerCase()}@saves.test`;
        const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`,
          { method: 'POST', headers: ADMIN, body: JSON.stringify({ email: F[w + 'Mail'], password: PW, emailVerified: true }) }).then((r) => r.json());
        F[w] = made.localId; await write('users/' + F[w], { householdId: HH });
      }
      await write('households/' + HH, ((h, bare) => { if (bare) delete h.app; return h; })({ ownerId: F.mia, members: { [F.mia]: 'owner', [F.dan]: 'caregiver' }, memberInfo: { [F.mia]: { name: 'Mia', relationship: 'Mother', role: 'owner' }, [F.dan]: { name: 'Dan', relationship: 'Father', role: 'caregiver' } }, app: { babies: babies || [] } }, babies === null));
      F.journey = async () => ((await read(`households/${HH}/pregnancy/${F.mia}`)) || {}).data || null;
      return F;
    };
    // Which parts of which record a phone sent, by name; and the moment it has nothing more to send of its own accord.
    const sent = (P) => P.__wire.flatMap((b) => [...b.matchAll(/"fieldPaths":\[([^\]]*)\]/g)].map((m) => m[1].replace(/"/g, '')));
    const quiet = async (P, ms) => { let n = -1, at = Date.now(); const stop = Date.now() + 30000; while (Date.now() < stop) { if (P.__wire.length + P.__asks !== n) { n = P.__wire.length + P.__asks; at = Date.now(); } else if (Date.now() - at >= ms) return true; await sleep(100); } return false; };
    const child = (id, name) => ({ id, name, color: '#8fb8a8', birth: Date.now() - 40 * 864e5, country: 'who' });
    const ada = child('ada00000001', 'Ada');

    const rob = child('rob00000001', 'Robin'), AREAS = ['babies', 'vaccines', 'meds', 'milestones'];
    // `knows`: the phone notices that it has no signal. Without it nothing gets through, and it still believes it does.
    const signal = async (P, on, knows) => { P.__down = !on; if (!knows) return; await P.setOfflineMode(!on); await P.evaluate((o) => { window.__netDown = !o; window.dispatchEvent(new Event(o ? 'online' : 'offline')); }, on).catch(() => {}); };
    const far = async (P, ms) => { P.__lag = ms; const c = await P.createCDPSession(); await c.send('Network.enable'); c.on('Network.requestWillBeSent', (e) => { if (e.type === 'Preflight') P.__t.push(['permission ' + e.request.url.replace(/^.*[/:]/, '').slice(0, 24), Date.now()]); }); c.on('Network.responseReceived', (e) => { if (/documents:batchGet/.test(e.response.url) && e.type !== 'Preflight') P.__t.push(['answer', Date.now()]); }); await c.send('Network.emulateNetworkConditions', { offline: false, latency: ms, downloadThroughput: -1, uploadThroughput: -1 }); };
    // As the phone tells the page: it is in front, or it is not.
    const seen = (P, v) => P.evaluate((x) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => x }); document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); }, v);
    const speak = async (P) => { P.__mute = false; for (const rq of P.__words.splice(0)) await rq.continue().catch(() => {}); };
    const letGo = async (P) => { P.__hold = P.__holdAsk = false; for (const rq of P.__held.splice(0)) await rq.continue().catch(() => {}); };
    const settle = async (P, Q) => { await quiet(Q, 3500); await quiet(P, 3500); await quiet(Q, 500); await sleep(300); };
    const there = async (F) => { const a = (await read('households/' + F.HH)).app; return Object.fromEntries(AREAS.map((k) => [k, a[k] || (k === 'vaccines' ? {} : [])])); };
    const here = (P) => P.evaluate((ks) => JSON.parse(JSON.stringify(Object.fromEntries(ks.map((k) => [k, state[k] || (k === 'vaccines' ? {} : [])])))), AREAS);
    const parts = (P) => sent(P).filter((m) => m.includes('app.'));
    const boxes = (P) => P.evaluate(() => Object.keys(localStorage).filter((k) => /^cubby-outbox:/.test(k)).map((k) => { const o = JSON.parse(localStorage.getItem(k)); return { at: k.split(':').slice(3).join(':'), areas: Object.keys(o.blob || {}), text: JSON.stringify(o) }; }));
    // Asked every 200 ms: a tab behind another draws no frames, and waiting for one would never end.
    const booted = (P) => P.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && (state.babies || []).length && !document.getElementById('llAuthOv')), { timeout: 45000, polling: 200 }).then(() => true, () => false);
    // Each by its own screen, as a parent does it.
    const on = (P, id, fn, ...a) => P.evaluate((i) => { try { closeSheet(); } catch (e) {} if (state.activeBabyId !== i) switchBaby(i); }, id).then(() => P.evaluate(fn, ...a));
    const vax = (id, n, what, text) => (P) => on(P, id, (k, w, t) => { const v = vaccinePlan()[k]; openVaccine(v.id); if (t) document.getElementById('vxNote').value = t; document.querySelector('#sheet button[onclick^="' + w + '("]').click(); }, n, what, text || '');
    const dose = (a, id, n) => { const v = (a.vaccines[id] || [])[n] || {}; return { given: !!v.given, note: v.note || '' }; };
    const correct = (id, name) => (P) => on(P, id, (n) => { openBirthDetails(); document.getElementById('dName').value = n; document.querySelector('#sheet button[onclick^="saveBabyDetails("]').click(); }, name);
    const med = (name) => (P) => on(P, ada.id, (n) => { openAddMed(); const put = (i, v) => { const el = document.getElementById(i); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }; put('mName', n); put('mDose', '2'); document.querySelector('#sheet button[onclick*="\'asNeeded\'"]').click(); put('mName', n); put('mDose', '2'); document.querySelector('#sheet button[onclick^="saveMed("]').click(); }, name);
    const step = (key) => (P) => on(P, ada.id, (k) => { openMilestone(k); document.querySelector('#sheet button[onclick^="saveMilestone("]').click(); }, key);
    const NOTE = [vax(ada.id, 0, 'saveVaccine', 'left leg'), (a) => dose(a, ada.id, 0).note === 'left leg'], SECOND = [vax(ada.id, 1, 'markVaccine'), (a) => dose(a, ada.id, 1).given], ROBIN = [vax(rob.id, 0, 'markVaccine'), (a) => dose(a, rob.id, 0).given];
    // Both phones open on the same family: two children with a plan, Ada's first dose given, nothing left to send.
    const ready = async (R, alone) => {
      const F = await family(R, [ada, rob]), P = await open(F, 'mia'); ok('(' + R + ': Mia has Cubby open)', P.__ok && await quiet(P, 3200));
      await on(P, rob.id, () => 1); await quiet(P, 2000); await on(P, ada.id, () => 1); await quiet(P, 2000); await vax(ada.id, 0, 'markVaccine')(P);
      ok('(' + R + ': both children have a plan on the server, and Ada\'s first dose is given)', !!(await until(async () => { const a = await there(F); return dose(a, ada.id, 0).given && (a.vaccines[rob.id] || []).length > 3; }, 12000)));
      if (alone) { await quiet(P, 2500); await P.browserContext().close(); }
      const Q = await open(F, 'dan'), h = Q.__ok && await quiet(Q, 3200) && await here(Q); ok('(' + R + ': Dan has the same, and nothing left to send)', h && dose(h, ada.id, 0).given && h.vaccines[rob.id].length > 3 && h.babies.length === 2);
      P.__wire.length = Q.__wire.length = 0; P.__asks = Q.__asks = 0; return { F, P, Q };
    };
    const verdict = async (R, F, P, Q, his, hers, judged) => {
      if (judged) await until(async () => [await there(F), await here(P), await here(Q)].every((a) => his(a) && hers(a)), 10000);   // each phone hears of the last save in its own time
      const at = { server: await there(F), mia: await here(P), dan: await here(Q) };
      for (const k of Object.keys(at)) { const got = { his: his(at[k]), hers: hers(at[k]) }; if (judged) ok(R + ' both changes are there: ' + k, got.his && got.hers, got); else console.log('     OPEN, not judged, ' + k + ': ' + JSON.stringify(got) + (got.his && got.hers ? '' : '  <- one of the two is gone')); }
      console.log('     Dan sent ' + JSON.stringify(sent(Q)) + ', asked ' + Q.__asks + '; Mia sent ' + JSON.stringify(sent(P)) + ', asked ' + P.__asks);
      ok('(' + R + ': no error on either page)', !P.__errs.length && !Q.__errs.length, P.__errs.concat(Q.__errs)); await Q.browserContext().close(); await P.browserContext().close();
    };
    for (const [R, what, his, hers, o = {}] of [
      ['P1', 'he writes a note on a dose, she marks another', NOTE, SECOND], ['P2', 'he marks a dose of the other child', ROBIN, SECOND],
      ['P3', 'he takes a mark back, she marks another dose', [vax(ada.id, 0, 'unmarkVaccine'), (a) => !dose(a, ada.id, 0).given], SECOND],
      ['P4', 'he takes back the mark of the dose she writes a note on', [vax(ada.id, 0, 'unmarkVaccine'), (a) => !dose(a, ada.id, 0).given], [vax(ada.id, 0, 'saveVaccine', 'right leg'), (a) => dose(a, ada.id, 0).note === 'right leg'], { shown: true }],
      ['E', 'she marks a dose first, then he writes a note', NOTE, SECOND, { early: true }],
      ['O', 'he corrects one child\'s name, she the other\'s', [correct(rob.id, 'Robin Lee'), (a) => a.babies.some((b) => b.fullName === 'Robin Lee')], [correct(ada.id, 'Ada Rose'), (a) => a.babies.some((b) => b.fullName === 'Ada Rose')]],
      ['M', 'he adds a medicine, she another', [med('Drops'), (a) => a.meds.some((m) => m.name === 'Drops')], [med('Vitamin D'), (a) => a.meds.some((m) => m.name === 'Vitamin D')]],
      ['MS', 'he marks a milestone, she another', [step('smile'), (a) => a.milestones.some((m) => m.key === 'smile')], [step('coo'), (a) => a.milestones.some((m) => m.key === 'coo')]]]) {
      if (!want(R)) continue;
      console.log('\n' + R + '. Dan has no signal: ' + what);
      const { F, P, Q } = await ready(R); await signal(Q, false, true);
      const one = async () => { await his[0](Q); ok('(' + R + ': his change is on his phone)', !!(await until(async () => his[1](await here(Q)), 3000))); await sleep(2500); };
      const two = async () => { await hers[0](P); ok('(' + R + ': hers is on the server)', !!(await until(async () => hers[1](await there(F)), 12000))); await sleep(1500); };
      if (o.early) { await two(); await one(); } else { await one(); await two(); }
      if (R === 'P1') ok('(P1: his phone knows that something is still owed)', await Q.evaluate(() => window.LL.unsaved()));
      ok('(' + R + ': his phone has not heard of hers)', !hers[1](await here(Q))); await signal(Q, true, true);
      ok('(' + R + ': his phone is back, and sent)', !!(await until(() => parts(Q).length, 90000)), sent(Q)); await settle(P, Q); await verdict(R, F, P, Q, his[1], hers[1], !o.shown);
    }
    if (want('W')) {
      console.log('\nW. Dan has signal, but his phone has not heard from the server yet');
      const { F, P, Q } = await ready('W'); Q.__deaf = true; await Q.setOfflineMode(true); await sleep(1200); await Q.setOfflineMode(false); await sleep(1500);
      await SECOND[0](P); ok('(W: hers is on the server)', !!(await until(async () => SECOND[1](await there(F)), 12000))); await sleep(2500); ok('(W: his phone has not heard of it)', !SECOND[1](await here(Q)));
      await NOTE[0](Q); ok('(W: his change reaches the server all the same)', !!(await until(async () => NOTE[1](await there(F)), 30000)), sent(Q)); await sleep(1500);
      Q.__deaf = false; await Q.setOfflineMode(true); await sleep(500); await Q.setOfflineMode(false); await until(async () => JSON.stringify((await here(Q)).vaccines) === JSON.stringify((await here(P)).vaccines), 45000); await settle(P, Q); await verdict('W', F, P, Q, NOTE[1], SECOND[1], true);
    }
    if (want('X')) {
      console.log('\nX. both have signal and save at the same moment');
      const { F, P, Q } = await ready('X'); Q.__hold = true; await NOTE[0](Q); ok('(X: his is on its way)', !!(await until(() => Q.__held.length, 8000))); await SECOND[0](P);
      ok('(X: hers is on the server)', !!(await until(async () => SECOND[1](await there(F)), 12000))); await letGo(Q); await settle(P, Q); await verdict('X', F, P, Q, NOTE[1], SECOND[1], false);
    }
    if (want('Z')) {
      console.log('\nZ. both phones open, nobody touches anything');
      const { P, Q } = await ready('Z'); await quiet(P, 3000); P.__wire.length = Q.__wire.length = 0; P.__asks = Q.__asks = 0; await sleep(10000);
      ok('Z ten quiet seconds: nothing is sent and nothing is asked', !parts(P).length && !parts(Q).length && !P.__asks && !Q.__asks, [sent(P), sent(Q), P.__asks, Q.__asks]); await Q.browserContext().close(); await P.browserContext().close();
    }
    // One phone from here on. `leave`: as a phone does it, or the page dies where it stands and says nothing.
    const leave = async (P, dies) => {
      if (dies) { const c = await P.createCDPSession(); c.send('Page.crash').catch(() => {}); await sleep(900); } else { await P.goto('about:blank').catch(() => {}); await sleep(600); }
      await Promise.race([P.close().catch(() => {}), sleep(3000)]);
    };
    const again = async (ctx, down) => { const P = await page(ctx, false, false, down); P.__ok = await booted(P); await sleep(2500); return P; };
    const kept = async (R, F, N, is) => {
      const h = await here(N); ok(R + ' the change is there when he opens Cubby again', is(h), { ada: dose(h, ada.id, 0), robin: dose(h, rob.id, 0) });
      ok(R + ' and it reaches the server', !!(await until(async () => is(await there(F)), 45000)), sent(N)); await quiet(N, 3000); ok(R + ' and stays there, on both', is(await there(F)) && !!(await until(async () => is(await here(N)), 8000)));
      ok('(' + R + ': no error on the page)', !N.__errs.length, N.__errs); await N.browserContext().close();
    };
    if (want('K')) {
      console.log('\nK. Dan has signal, marks a dose, and the page dies at once');
      const { F, Q } = await ready('K', true), ctx = Q.browserContext(), at = Date.now(); await ROBIN[0](Q); const ms = Date.now() - at; await leave(Q, true);
      console.log('     died ' + ms + ' ms after the tap at the latest; sent before that: ' + JSON.stringify(parts(Q))); ok('(K: before anything was sent)', !parts(Q).length, parts(Q)); await kept('K', F, await again(ctx), ROBIN[1]);
    }
    if (want('KA')) {
      console.log('\nKA. Dan has signal, marks a dose; his phone has asked the server, and the page dies before the answer');
      const { F, Q } = await ready('KA', true), ctx = Q.browserContext(); Q.__holdAsk = true; await ROBIN[0](Q); ok('(KA: his phone has asked)', !!(await until(() => Q.__held.length, 8000))); await leave(Q, true); ok('(KA: nothing of it was sent)', !parts(Q).length, parts(Q));
      await kept('KA', F, await again(ctx), ROBIN[1]);
    }
    if (want('KS')) {
      console.log('\nKS. the answer is there and the save is on its way, but never gets out, and the page dies');
      const { F, Q } = await ready('KS', true), ctx = Q.browserContext(); Q.__hold = true; await ROBIN[0](Q); ok('(KS: his save is on its way)', !!(await until(() => Q.__held.length, 8000))); await leave(Q, true); ok('(KS: the server has not got it)', !ROBIN[1](await there(F)));
      await kept('KS', F, await again(ctx), ROBIN[1]);
    }
    if (want('K2')) {
      console.log('\nK2. Dan has no signal, marks a dose, and a little later the page dies');
      const { F, Q } = await ready('K2', true), ctx = Q.browserContext(); await signal(Q, false, true); await ROBIN[0](Q); await sleep(2500); await leave(Q, true); await kept('K2', F, await again(ctx), ROBIN[1]);
    }
    if (want('B')) {
      console.log('\nB. no signal, he marks a dose and closes Cubby, opens it again without signal, and the page dies');
      const { F, Q } = await ready('B', true), ctx = Q.browserContext(); await signal(Q, false, true); await ROBIN[0](Q); await sleep(1500); await leave(Q, false);
      const N = await again(ctx, true); ok('(B: Cubby opens without signal)', N.__ok); ok('B the change is on his screen without signal', !!(await until(async () => ROBIN[1](await here(N)), 8000))); await sleep(1500); await leave(N, true); await kept('B', F, await again(ctx), ROBIN[1]);
    }
    // Fills the page's small storage to the last letter, then gives `room` letters back; says how much a next note may take.
    const fill = (P, room) => P.evaluate((r) => {
      const fits = (n) => { try { localStorage.setItem('zz-try', 'x'.repeat(n)); localStorage.removeItem('zz-try'); return true; } catch (e) { return false; } };
      let n = 0; for (const size of [1048576, 65536, 4096, 256, 16, 1]) for (;;) { try { localStorage.setItem('zz-full-' + n, 'x'.repeat(size)); n++; } catch (e) { break; } }
      // The last one grows letter by letter: a new one needs room for its name too, and would leave a few letters free.
      const last = 'zz-full-' + (n - 1); for (let v = localStorage.getItem(last); ;) { try { localStorage.setItem(last, v += 'x'); } catch (e) { break; } }
      if (r) { const k = Object.keys(localStorage).find((x) => /^zz-full-/.test(x) && localStorage.getItem(x).length === r); if (k) localStorage.removeItem(k); }
      return { filled: n, one: fits(1), some: fits(1500), copy: fits(JSON.stringify(state.vaccines).length) };
    }, room);
    // The library's own small notes about a save that is waiting, and whether it has given up.
    const waiting = (P) => P.evaluate(() => Object.keys(localStorage).filter((k) => /^firestore_mutations_/.test(k)).length);
    const died = (P) => P.__sdk.filter((t) => /INTERNAL UNHANDLED|INTERNAL ASSERTION/.test(t)).map((t) => t.slice(0, 200));
    if (want('V')) {
      console.log('\nV. the phone\'s storage has a little room left, but not for a copy of what he changed; no signal, he marks a dose and closes Cubby');
      const { F, Q } = await ready('V', true), ctx = Q.browserContext(); await signal(Q, false, true); await sleep(1500);
      const room = await fill(Q, 4096); ok('(V: small notes still fit, a copy of the vaccines does not)', room.some && !room.copy, room);
      await ROBIN[0](Q); await sleep(2500); ok('(V: his save waits in the library\'s queue)', await waiting(Q) > 0 && !died(Q).length, [await waiting(Q), died(Q)]); await leave(Q, false); await kept('V', F, await again(ctx), ROBIN[1]);
    }
    if (want('VF')) {
      console.log('\nVF. the same with no room at all, not for one letter');
      const { F, Q } = await ready('VF', true), ctx = Q.browserContext(); await signal(Q, false, true); await sleep(1500);
      const room = await fill(Q, 0); console.log('     filled: ' + JSON.stringify(room)); ok('(VF: nothing more fits)', room.filled > 0 && !room.one, room); await ROBIN[0](Q); await sleep(2500);
      console.log('     waiting in the library\'s queue: ' + await waiting(Q) + '; the library gave up: ' + JSON.stringify(died(Q)) + '; the app said: ' + JSON.stringify(Q.__said.slice(-3)) + '; he was told: ' + JSON.stringify(await Q.evaluate(() => window.__toasts)));
      await leave(Q, false); const N = await again(ctx), h = await here(N); await sleep(4000); console.log('     OPEN, not judged: on his phone ' + ROBIN[1](h) + ', on the server ' + ROBIN[1](await there(F))); await N.browserContext().close();
    }
    if (want('T1')) {
      console.log('\nT1. an earlier change of his own is still on its way when he makes the next');
      const { F, Q } = await ready('T1', true), is = (a) => NOTE[1](a) && ROBIN[1](a); Q.__hold = true; await NOTE[0](Q); ok('(T1: the first is on its way)', !!(await until(() => Q.__held.length, 8000)));
      await ROBIN[0](Q); await sleep(2500); ok('(T1: neither is on the server)', !NOTE[1](await there(F)) && !ROBIN[1](await there(F))); await letGo(Q);
      ok('T1 both of his changes reach the server', !!(await until(async () => is(await there(F)), 45000))); await quiet(Q, 3000); ok('T1 and stay there, on both', is(await there(F)) && !!(await until(async () => is(await here(Q)), 8000)), [dose(await there(F), ada.id, 0), dose(await there(F), rob.id, 0)]);
      ok('(T1: no error on the page)', !Q.__errs.length, Q.__errs); await Q.browserContext().close();
    }
    if (want('TA')) {
      console.log('\nTA. he marks another dose while his phone is still asking about the first');
      const { F, P, Q } = await ready('TA'); Q.__holdAsk = true; await ROBIN[0](Q); ok('(TA: his phone is asking)', !!(await until(() => Q.__held.length === 1, 8000))); await NOTE[0](Q); await sleep(1500);
      const box = await boxes(Q); ok('TA the second change is on his phone as well while it waits', box.length === 1 && /left leg/.test(box[0].text), box.map((b) => b.areas)); const n = Q.__asks; await Q.__held.shift().continue();
      ok('TA the second is asked for by itself', !!(await until(() => Q.__held.length === 1, 8000)) && Q.__asks === n + 1 && !NOTE[1](await there(F)), [n, Q.__asks]);
      await SECOND[0](P); ok('(TA: meanwhile she marks one too)', !!(await until(async () => SECOND[1](await there(F)), 12000))); await letGo(Q); ok('(TA: his are sent)', !!(await until(() => parts(Q).length, 15000)));
      await settle(P, Q); await verdict('TA', F, P, Q, (a) => NOTE[1](a) && ROBIN[1](a), SECOND[1], true);
    }
    for (const R of ['HJ', 'HK']) {
      if (!want(R)) continue;
      console.log('\n' + R + '. she writes on in her birth plan and logs a nappy, and ' + (R === 'HJ' ? 'the answer about a dose comes in' : 'the question about a dose is refused'));
      const { F, P, Q } = await ready(R), wet = async () => ((await fetch(DOCS + 'households/' + F.HH + '/events?pageSize=100', { headers: ADMIN }).then((r) => r.json())).documents || []).map((d) => fields(d.fields)).filter((e) => e.type === 'diaper').length;
      await P.evaluate(() => { try { closeSheet(); } catch (e) {} viewingPreg = true; openStartPregnancy(); document.getElementById('pgDate').value = new Date(Date.now() + 150 * 864e5).toISOString().slice(0, 10); savePregnancy(); });
      ok('(' + R + ': her pregnancy is on the server)', !!(await until(F.journey, 12000))); await sleep(1500); await P.evaluate(() => { closeSheet(); viewingPreg = false; render(); }); await quiet(P, 3000);
      // The page itself writes down what leaves when, by one clock. Her last letter falls into the moment the answer reaches the page; after it she writes nothing.
      await P.evaluate(() => {
        const X = XMLHttpRequest.prototype, open = X.open, send = X.send; window.__left = []; window.__last = 0; X.open = function (m, u) { this.__to = String(u); return open.apply(this, arguments); };
        X.send = function (b) {
          if (/\/documents:batchGet/.test(this.__to) && /\/households\/[^\/"]+"/.test(String(b))) { window.__left.push(['ask', performance.now()]); this.addEventListener('readystatechange', () => { if (this.readyState === 2 && window.__answered) window.__answered(); }); }
          return send.apply(this, arguments);
        };
        // Firestore asks by XMLHttpRequest and saves by fetch.
        const was = window.fetch; window.fetch = function (r, o) {
          const at = performance.now(), u = String((r && r.url) || r);
          if (/\/Write\/channel/.test(u)) (r && r.clone ? r.clone().text() : Promise.resolve(String((o && o.body) || ''))).then((b) => { const s = decodeURIComponent(b.replace(/\+/g, ' ').replace(/%(?![0-9A-Fa-f]{2})/g, '%25')); for (const [k, x] of [['dose', /app\.vaccines/], ['journey', /\/pregnancy\//], ['nappy', /\/events\//]]) if (x.test(s)) window.__left.push([k, at]); });
          return was.apply(this, arguments);
        };
      });
      P.__holdAsk = true; await NOTE[0](P); ok('(' + R + ': her phone is asking)', !!(await until(() => P.__held.length, 8000)));
      await P.evaluate(() => { let n = 0; const write = () => { state.pregnancy.birthPlan = 'Otter ' + 'x'.repeat(++n); persist(); }; openDiaper(); saveDiaper('wet'); write(); const on = setInterval(write, 100); window.__answered = () => { window.__answered = null; clearInterval(on); write(); window.__last = performance.now(); window.__text = state.pregnancy.birthPlan; }; });
      await sleep(1200); if (R === 'HJ') await letGo(P);
      else { // the server's own refusal: the same question, asked by nobody
        const rq = P.__held.splice(0)[0], h = Object.assign({ origin: `http://localhost:${WEB_PORT}` }, rq.headers()); delete h.authorization; P.__holdAsk = false; const no = await fetch(rq.url(), { method: 'POST', headers: h, body: rq.postData() }), body = await no.text();
        ok('(HK: the server refuses)', no.status === 403 && /PERMISSION_DENIED/.test(body), [no.status, body.slice(0, 120)]); await rq.respond({ status: no.status, headers: Object.fromEntries([...no.headers].filter(([k]) => !/^content-(encoding|length)$|^transfer-encoding$/.test(k))), body });
      }
      ok('(' + R + ': the answer has come, and her last letter with it)', !!(await until(() => P.evaluate(() => window.__last > 0), 10000)));
      const text = await P.evaluate(() => window.__text), left = () => P.evaluate(() => window.__left.map(([k, t]) => [k, Math.round(t - window.__last)])), at = async (k) => (await left()).filter((x) => x[0] === k).map((x) => x[1]);
      ok('(' + R + ': the dose leaves with that answer, and nothing is asked in between)', !!(await until(async () => { const d = (await at('dose')).find((x) => x >= 0 && x < 300); return d !== undefined && !(await at('ask')).some((x) => x >= 0 && x <= d); }, 8000)), await left());
      const all = !!(await until(async () => ((await F.journey()) || {}).birthPlan === text && (await wet()) === 1, 12000)); console.log('     what left, ms from her last letter: ' + JSON.stringify(await left()));
      ok('(' + R + ': the page wrote down that all three left)', copy || (await at('journey')).length && (await at('nappy')).length, await left());
      ok(R + ' what she writes goes by its own timer, not with the answer', !(await at('journey')).some((x) => x < 300), await left()); ok(R + ' and so does the nappy', !(await at('nappy')).some((x) => x < 300), await left());
      ok(R + ' and all of it is on the server', all, [((await F.journey()) || {}).birthPlan === text, await wet()]); await settle(P, Q); ok(R + ' and on her phone', await P.evaluate((x) => state.pregnancy.birthPlan === x, text)); await verdict(R, F, P, Q, NOTE[1], () => true, true);
    }
    if (want('LA')) {
      console.log('\nLA. the answer is older than what his phone has heard in the meantime');
      const { F, P, Q } = await ready('LA'); Q.__oldAnswer = true; await NOTE[0](Q); ok('(LA: the server has answered, his phone does not know yet)', !!(await until(() => Q.__old, 8000))); const old = await Q.__old; ok('(LA: and hers is not in that answer)', old.status === 200 && !/left leg/.test(old.body), old.status);
      await SECOND[0](P); ok('(LA: his phone hears of hers)', !!(await until(async () => SECOND[1](await here(Q)), 12000))); await old.rq.respond({ status: old.status, headers: old.headers, body: old.body });
      ok('(LA: his is sent)', !!(await until(() => parts(Q).length, 15000))); await settle(P, Q); await verdict('LA', F, P, Q, NOTE[1], SECOND[1], true);
    }
    if (want('ST')) {
      console.log('\nST. a tap falls into the very moment the answer is taken in');
      const { F, P, Q } = await ready('ST'); await signal(Q, false, true); await NOTE[0](Q); await sleep(2000); await SECOND[0](P); ok('(ST: hers is on the server)', !!(await until(async () => SECOND[1](await there(F)), 12000)));
      await on(Q, rob.id, () => { let v = state.vaccines, done = false; window.__tapped = 0; const k = vaccinePlan()[0].id; Object.defineProperty(state, 'vaccines', { configurable: true, enumerable: true, get() { return v; }, set(x) { v = x; if (!done && x && Object.values(x).some((l) => (l || []).filter((d) => d.given).length > 1)) { done = true; Promise.resolve().then(() => { window.__tapped = performance.now(); markVaccine(k); }); } } });
        // The page itself writes down when it asks, by the same clock as the tap.
        window.__asked = []; const X = XMLHttpRequest.prototype, open = X.open, send = X.send; X.open = function (m, u) { this.__to = String(u); return open.apply(this, arguments); }; X.send = function (b) { if (/\/documents:batchGet/.test(this.__to) && /\/households\/[^\/"]+"/.test(String(b))) window.__asked.push(performance.now()); return send.apply(this, arguments); }; });
      // The listener's words wait until his first save is out: a word in between makes the app ask once more, and the row would take that for the tap's own question.
      const asked = () => Q.evaluate(() => window.__asked.map((x) => Math.round(x - window.__tapped)));
      await sleep(1500); Q.__mute = true; await signal(Q, true, true); ok('(ST: the tap fell there)', !!(await until(() => Q.evaluate(() => window.__tapped > 0), 30000))); ok('(ST: into the answer to a question the page wrote down)', (await asked()).some((x) => x < 0), await asked());
      ok('(ST: a save is out, and no word from the listener yet)', !!(await until(() => parts(Q).length, 15000)) && Q.__words.length > 0, [parts(Q), Q.__words.length]); await sleep(1500); await speak(Q);
      ok('ST the tap is asked for by itself', !!(await until(async () => (await asked()).some((x) => x > 0), 15000)), await asked()); console.log('     his questions, ms from the tap: ' + (await asked()).join(', ')); await settle(P, Q); await verdict('ST', F, P, Q, (a) => NOTE[1](a) && ROBIN[1](a), SECOND[1], true);
    }
    if (want('F')) {
      console.log('\nF. his phone hears the server, but no ask ever comes back');
      const { F, P, Q } = await ready('F'); Q.__noAsk = true; const at = Date.now(); await NOTE[0](Q); await sleep(20000); ok('(F: it has asked and waits)', Q.__asks > 0 && !parts(Q).length, [Q.__asks, parts(Q)]);
      await SECOND[0](P); ok('(F: his phone hears of hers)', !!(await until(async () => SECOND[1](await here(Q)), 12000))); ok('F his change goes out all the same', !!(await until(async () => NOTE[1](await there(F)), 110000)), Q.__asks); console.log('     after ' + Math.round((Date.now() - at) / 1000) + ' s and ' + Q.__asks + ' asks');
      await settle(P, Q); await verdict('F', F, P, Q, NOTE[1], SECOND[1], true);
    }
    if (want('RB')) {
      console.log('\nRB. what a closed page left behind, in the form every build reads, is taken in; and she had marked a dose meanwhile');
      const { F, P, Q } = await ready('RB'), ctx = Q.browserContext(); await quiet(Q, 1000); const left = (await here(Q)).vaccines; await leave(Q, false);
      const sorted = (x) => Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x, base = JSON.stringify(sorted(left)), mine = JSON.parse(JSON.stringify(left)); Object.assign(mine[rob.id][0], { given: true, givenAt: Date.now() - 864e5 });
      const T = await ctx.newPage(); await T.goto(`http://localhost:${WEB_PORT}/app/sw.js`); await T.evaluate((k, v) => localStorage.setItem(k, v), 'cubby-outbox:' + F.dan + ':' + F.HH, JSON.stringify({ v: 1, at: Date.now() - 8 * 864e5, events: {}, blob: { vaccines: { base, local: mine, blobValue: mine } } })); await T.close();
      await SECOND[0](P); ok('(RB: hers is on the server)', !!(await until(async () => SECOND[1](await there(F)), 12000))); const N = await again(ctx); ok('(RB: Dan opens Cubby again)', N.__ok); await until(() => parts(N).length, 20000); await settle(P, N); await verdict('RB', F, P, N, ROBIN[1], SECOND[1], true);
    }
    if (want('S')) {
      console.log('\nS. two tabs of his, no signal, a change in each');
      const { F, P, Q } = await ready('S'), ctx = Q.browserContext(), T = await again(ctx); ok('(S: the second tab is open)', T.__ok && await quiet(T, 2000)); await signal(Q, false, true); await signal(T, false, true);
      await NOTE[0](Q); await sleep(1500); await ROBIN[0](T); await sleep(2500); console.log('     the second tab knew of the first one\'s change: ' + NOTE[1](await here(T))); await leave(Q, false); await leave(T, false);
      const N = await again(ctx); await until(() => parts(N).length, 20000); await settle(P, N); await verdict('S', F, P, N, NOTE[1], ROBIN[1], true);
    }
    /* What a closed tab left, taken up by one of the others. What one tab writes or clears away reaches another through the browser, in its own time; the locks do not wait for it.
       LATE stages that. A copy a tab finds gone, whenever that is, it still gets for 300 ms, as it was before; and one that was written over, for
       300 ms after it first looks: the app looks again a second later, and by then the browser has told it. The browser can hand out a late
       read by itself as well, and then nothing is left to stage: a tab was given the copy, in whatever version, after another had cleared it
       away (`given` after `cleared`), or it read the one from before his last change (`older`). Both clocks are the machine's, so the two tabs'
       times compare. `looks`: when each tab looked and what really lay there, for a red to be read. */
    const LATE = (had) => { const get = Storage.prototype.getItem, del = Storage.prototype.removeItem, first = {}, lost = {}, done = {}; window.__took = []; window.__gone = 0; window.__older = 0; window.__cleared = {}; window.__given = {}; window.__looks = []; const clock = () => performance.timeOrigin + performance.now();
      if (!had) { had = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (/^cubby-outbox:/.test(k)) had[k] = get.call(localStorage, k); } }
      Storage.prototype.removeItem = function (k) { if (had[k]) { window.__took.push(Date.now()); done[k] = 1; const r = del.call(this, k); window.__cleared[k] = clock(); return r; } return del.call(this, k); };
      Storage.prototype.getItem = function (k) { const r = get.call(this, k), t = clock(); if (!had[k] || done[k]) return r; window.__looks.push([t, r === null ? 'gone' : r === had[k] ? 'as before' : 'written over']);
        if (r === null) { lost[k] = lost[k] || t; if (t - lost[k] > 300) return r; window.__gone++; return had[k]; }
        first[k] = first[k] || t; window.__given[k] = t; if (r === had[k]) { window.__older++; return r; } if (t - first[k] > 300) return r; window.__older++; return had[k]; }; };
    // The browser would not clear a copy away for the tab that asks first, however often that one asks.
    const STUCK = () => { const del = Storage.prototype.removeItem, set = Storage.prototype.setItem, me = Math.random().toString(36).slice(2); window.__took = []; Storage.prototype.removeItem = function (k) { if (/^cubby-outbox:.*:2$/.test(k) && localStorage.getItem(k)) { window.__took.push(Date.now()); const who = localStorage.getItem('zz-stuck'); if (!who || who === me) { set.call(localStorage, 'zz-stuck', me); return undefined; } } return del.call(this, k); }; };
    // What the closing page does with its place, in its own order; kept beside, for nobody can ask it afterwards.
    const TELL = () => { if (!window.LockManager) return; const set = Storage.prototype.setItem, real = LockManager.prototype.request, say = (w) => set.call(localStorage, 'zz-closing', (localStorage.getItem('zz-closing') || '') + w + ' ');
      LockManager.prototype.request = function (name, ...a) { const f = a.pop(); return real.call(this, name, ...a, (l) => { const r = f(l); if (l && /^cubby-outbox:/.test(name) && r && r.then) r.then(() => say('place-free')); return r; }); };
      Storage.prototype.setItem = function (k, v) { const r = set.call(this, k, v); if (/^cubby-outbox:/.test(k)) say('saved'); return r; };
      window.addEventListener('pagehide', () => say('pagehide'), true); document.addEventListener('visibilitychange', () => say(document.visibilityState), true); };
    const NOLOCK = () => { if (!window.LockManager) return; const real = LockManager.prototype.request; LockManager.prototype.request = function (name, ...a) { return /^cubby-taken:/.test(name) ? new Promise(() => {}) : real.call(this, name, ...a); }; };
    const raw = (P) => P.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => /^cubby-outbox:/.test(k)).map((k) => [k, localStorage.getItem(k)])));
    for (const [R, what] of [['S2', ''], ['S2A', '; the others read a moment late'], ['S2V', '; he changes one thing more just before he closes it, and the others read a moment late'], ['S2B', '; it is the one in front'],
      ['S2L', '; the browser does not clear the copy away'], ['S2E', '; the one that took it up dies before it has sent it'], ['S2H', '; the browser never answers for the second lock']]) {
      if (!want(R)) continue;
      console.log('\n' + R + '. three tabs of his; one makes a change without signal and is closed, the others stay open' + what);
      if (R === 'S2H') EARLY = [NOLOCK]; const { F, P, Q } = await ready(R), ctx = Q.browserContext(); if (R === 'S2B') EARLY = [TELL]; const T = await again(ctx); if (R === 'S2B') EARLY = null; const U = await again(ctx); EARLY = null;
      ok('(' + R + ': all three are open)', T.__ok && U.__ok && await quiet(U, 2000)); await signal(T, false, true); await ROBIN[0](T); await sleep(2500);
      const box = await boxes(T); console.log('     kept at: ' + JSON.stringify(box.map((b) => [b.at, b.areas]))); ok('(' + R + ': the server does not have it)', !ROBIN[1](await there(F))); const n = [Q, U].map((x) => parts(x).length), w = [Q, U].map((x) => x.__wire.length), from = Date.now();
      if (R === 'S2A' || R === 'S2V') for (const x of [Q, U]) await x.evaluate(LATE);
      if (R === 'S2L') for (const x of [Q, U]) await x.evaluate(STUCK);
      if (R === 'S2E' || R === 'S2A') Q.__holdAsk = U.__holdAsk = true;
      if (R === 'S2B') await T.bringToFront();   // the one he looks at is the one he closes: only that page hears that it is hidden now
      if (R === 'S2V') { await NOTE[0](T); ok('(S2V: his last change is in the copy)', /left leg/.test(JSON.stringify(await raw(T)))); }
      await leave(T, false);
      let left = [Q, U];
      // The server takes its time: longer than the taker keeps the closed tab's place, so the other one has its turn before anything has landed.
      if (R === 'S2A') { await until(() => Q.__held.length && U.__held.length, 4000); const asked = [Q, U].filter((x) => x.__held.length).length; ok('S2A only one of the two asks, however long the answer takes', asked === 1, asked); await letGo(Q); await letGo(U); }
      if (R === 'S2E') { await until(() => Q.__held.length || U.__held.length, 8000); const [X, Y] = Q.__held.length ? [Q, U] : [U, Q]; ok('(S2E: one of them has it, and has asked)', X.__held.length === 1 && !Y.__held.length, [Q.__held.length, U.__held.length]); console.log('     when it dies, kept: ' + JSON.stringify(Object.keys(await raw(X)).map((k) => k.split(':').slice(3).join(':')))); await leave(X, true); left = [Y]; await letGo(Y); }
      ok(R + ' it goes out without anyone opening Cubby again', !!(await until(async () => ROBIN[1](await there(F)), 30000))); if (R === 'S2V') ok('S2V and his last change with it', !!(await until(async () => NOTE[1](await there(F)), 8000)), dose(await there(F), ada.id, 0));
      for (const x of left) await quiet(x, 3000);
      const sentBy = [Q, U].map((x, i) => parts(x).length - n[i]);
      // One tab carries what all of them send, but each asks for itself: two that asked are two that took it up. And what each send held, with a mark that is the same for the same contents.
      const tale = [Q, U].map((x, i) => { const at = x.__t.filter((e) => e[0] === 'write').slice(-x.__wire.length); return { asked: x.__t.filter((e) => e[0] === 'ask' && e[1] >= from).map((e) => e[1] - from), sent: x.__wire.map((b, j) => [j, b]).filter(([j, b]) => j >= w[i] && /"fieldPaths":\[[^\]]*app\./.test(b)).map(([j, b]) => { const held = b.slice(b.indexOf('"fields"'), b.indexOf('"updateMask"')); return [at[j][1] - from, (/"fieldPaths":\[([^\]]*)\]/.exec(b) || [])[1], (held.match(/"given":\{"booleanValue":true\}/g) || []).length + ' given', require('crypto').createHash('md5').update(held.split(/[{},\[\]]/).sort().join()).digest('hex').slice(0, 6)]; }) }; });
      console.log('     ms after he closed it, the first tab and the third: ' + JSON.stringify(tale)); if (R !== 'S2V') ok(R + ' once, by one of the two', sentBy[0] + sentBy[1] === 1, { sentBy, tale });
      if (R === 'S2A') { const g = await Promise.all(left.map((x) => x.evaluate(() => ({ gone: window.__gone, given: window.__given, cleared: window.__cleared, looks: window.__looks })))), late = (x, y) => Object.keys(x.given).some((k) => y.cleared[k] && x.given[k] > y.cleared[k]);
        ok('(S2A: one of the two read a copy that was gone)', g[0].gone + g[1].gone > 0 || late(g[0], g[1]) || late(g[1], g[0]), g); }
      if (R === 'S2V') { const g = await Promise.all(left.map((x) => x.evaluate(() => ({ took: window.__took.length, older: window.__older, looks: window.__looks })))); ok('(S2V: the one that took it read it without his last change)', g.some((x) => x.took && x.older), g); }
      if (R === 'S2B') { const c = (await Q.evaluate(() => localStorage.getItem('zz-closing') || '')).trim().split(' '), at = c.lastIndexOf('pagehide'), free = c.indexOf('place-free', at - 1); console.log('     the closing page: ' + c.slice(-8).join(', ')); ok('(S2B: it heard that it goes, and then that it is hidden)', at >= 0 && c.indexOf('hidden', at) > at, c); ok('S2B it saves nothing once its place is free', free >= 0 && !c.slice(free).includes('saved'), c.slice(-8)); }
      if (R === 'S2L') { const took = await Promise.all(left.map((x) => x.evaluate((t) => window.__took.map((y) => y - t), from))), X = took[0].length ? Q : U; left = took[0].length ? [U] : [Q]; const lie = Object.keys(await raw(X)).map((k) => k.split(':').slice(3).join(':')); ok('(S2L: one of them could not clear it away, and it lies there still)', !took[0].length !== !took[1].length && lie.includes('2'), { 'asked to clear it, ms after he closed it': took, 'lying there': lie }); await leave(X, false); await until(async () => !(await boxes(left[0])).length, 6000); }
      const lies = await boxes(left[0]); ok(R + ' and nothing is left lying about', !lies.length, lies.map((b) => [b.at, b.areas])); if (left.length > 1) await left.pop().close(); await verdict(R, F, P, left[0], ROBIN[1], R === 'S2V' ? NOTE[1] : () => true, true);
    }
    if (want('S2W')) {
      console.log('\nS2W. the copy a closed tab left shows up once more after it was taken, with a change nobody has read');
      const { F, P, Q } = await ready('S2W'), ctx = Q.browserContext(), T = await again(ctx); await signal(T, false, true); await ROBIN[0](T); await sleep(1500); await NOTE[0](T); await sleep(1500); const all = await raw(T), k = Object.keys(all).find((x) => /:2$/.test(x)); ok('(S2W: both changes are in his second tab\'s place)', !!k && /left leg/.test(all[k]));
      // The one before the last: without the note.
      const older = JSON.parse(all[k]); for (const b of [older.blob.vaccines.local, older.blob.vaccines.blobValue]) delete b[ada.id][0].note; await T.evaluate((x, v) => { const set = Storage.prototype.setItem; set.call(localStorage, x, v); Storage.prototype.setItem = function (a, b) { return /^cubby-outbox:/.test(a) ? undefined : set.call(this, a, b); }; }, k, JSON.stringify(older)); await leave(T, true);
      ok('(S2W: the first is on the server, without the other)', !!(await until(async () => ROBIN[1](await there(F)), 20000)) && !NOTE[1](await there(F))); await quiet(Q, 3000);
      const S = await ctx.newPage(); await S.goto(`http://localhost:${WEB_PORT}/robots.txt`).catch(() => {}); await S.evaluate((x, v) => localStorage.setItem(x, v), k, all[k]); ok('S2W the tab that took the first takes this one too', !!(await until(async () => NOTE[1](await there(F)), 15000)), dose(await there(F), ada.id, 0)); await S.close();
      ok('S2W and nothing is left lying about', !!(await until(async () => !(await boxes(Q)).length, 6000)), (await boxes(Q)).map((b) => [b.at, b.areas])); await settle(P, Q); await verdict('S2W', F, P, Q, NOTE[1], ROBIN[1], true);
    }
    if (want('S2P')) {
      console.log('\nS2P. a page hears that it goes, and lives on; he makes another change in it, and then it dies');
      const { F, P, Q } = await ready('S2P'), ctx = Q.browserContext(), T = await again(ctx); ok('(S2P: the second tab is open)', T.__ok && await quiet(T, 2000)); await signal(T, false, true); await ROBIN[0](T); await sleep(1500); const name = async (X) => JSON.parse(Object.values(await raw(X))[0] || '{}').from, first = await name(T);
      await T.evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })); }); await seen(T, 'hidden'); ok('(S2P: the other tab takes up the first change, and it is on the server)', !!(await until(async () => ROBIN[1](await there(F)), 20000))); await quiet(Q, 3000);
      await seen(T, 'visible'); Q.__holdAsk = true; await NOTE[0](T); await sleep(300); const now = Object.values(await raw(T)).filter((x) => /left leg/.test(x)).map((x) => JSON.parse(x).from); ok('S2P (how it is kept, not whether) the second has a name of its own; an app that gives no names is red here and loses nothing', now.length > 0 && now.every((x) => x && x !== first), { first, now });
      // He looks at something else, comes back, and changes one thing more.
      await seen(T, 'hidden'); await sleep(300); await seen(T, 'visible'); await SECOND[0](T); await sleep(300); const third = Object.values(await raw(T)).map((x) => JSON.parse(x)).filter((o) => o.blob.vaccines && ((o.blob.vaccines.local[ada.id] || [])[1] || {}).given).map((o) => o.from); ok('S2P (how it is kept, not whether) and so has a third, after he has looked away and come back', third.length > 0 && third.every((x) => x && x !== first && !now.includes(x)), { first, now, third });
      await leave(T, true); await letGo(Q); ok('S2P nothing is lost: both reach the server after the page has died', !!(await until(async () => { const a = await there(F); return NOTE[1](a) && SECOND[1](a); }, 20000))); { const a = await there(F); console.log('     on the server: ' + JSON.stringify([dose(a, ada.id, 0), dose(a, ada.id, 1), dose(a, rob.id, 0)])); } await sleep(1500); const lies = await boxes(Q); ok('S2P and nothing is left lying about', !lies.length, lies.map((b) => [b.at, b.areas])); await settle(P, Q); await verdict('S2P', F, P, Q, NOTE[1], (a) => ROBIN[1](a) && SECOND[1](a), true);
    }
    if (want('S2C')) {
      console.log('\nS2C. what a closed tab left has been sent, and Mia has taken that mark back; he opens a tab that reads the copy a moment late');
      const { F, P, Q } = await ready('S2C'), ctx = Q.browserContext(), T = await again(ctx); ok('(S2C: the second tab is open)', T.__ok && await quiet(T, 2000)); await signal(T, false, true); await ROBIN[0](T); await sleep(2500); const had = await raw(T); await leave(T, false);
      ok('(S2C: it is on the server, and on her phone)', !!(await until(async () => ROBIN[1](await there(F)) && ROBIN[1](await here(P)), 30000))); await quiet(Q, 3000); await vax(rob.id, 0, 'unmarkVaccine')(P); ok('(S2C: she has taken it back)', !!(await until(async () => !ROBIN[1](await there(F)) && !ROBIN[1](await here(Q)), 20000))); await quiet(P, 2500);
      EARLY = [LATE, had]; const N = await again(ctx); EARLY = null; await quiet(N, 4000); ok('(S2C: the new tab read a copy that was gone)', N.__ok && await N.evaluate(() => window.__gone > 0)); ok('S2C her change stands', !ROBIN[1](await there(F)), dose(await there(F), rob.id, 0)); await N.close(); await verdict('S2C', F, P, Q, (a) => !ROBIN[1](a), () => true, true);
    }
    if (want('H')) {
      console.log('\nH. Dan starts a nap and locks his phone 100 ms later, and the page lives half a second more; 300 ms to the server and 300 ms back');
      for (const warm of [false, true]) for (const life of process.env.SAVES_LONG ? [500, 1000, 3000] : [500]) for (const n of process.env.SAVES_LONG ? [1, 2] : [1]) {
        const F = await family('H' + (warm ? 'w' : 'c') + life / 1000 + n, [ada, rob]), Q = await open(F, 'dan'); await quiet(Q, 3500); await far(Q, 300);
        if (warm) { await Q.evaluate(() => { commitEvent({ type: 'feed', method: 'bottle', amount: 90, unit: 'ml', time: Date.now(), babyId: state.activeBabyId }); }); await quiet(Q, 3000); }
        const before = Q.__wire.length, asks = Q.__asks, nap = async () => { const t = ((await read('households/' + F.HH)).app.timers || {}); return Object.values(t).some((x) => x && x.sleep); }; let came = 0; const at = Date.now();
        const watch = (async () => { const stop = at + life + 5000; while (Date.now() < stop && !came) { if (await nap()) came = Date.now() - at; else await sleep(30); } })();
        await on(Q, rob.id, () => { startSleep(); }); await sleep(Math.max(0, 100 - (Date.now() - at))); await seen(Q, 'hidden'); const hid = Date.now() - at; await sleep(Math.max(0, hid + life - (Date.now() - at)));
        const c = await Q.createCDPSession(); c.send('Page.crash').catch(() => {}); await watch;
        ok('H the nap is on the server (' + (warm ? 'a save just before' : 'the first save') + ')', !!came); console.log('     MEASURED: ' + (warm ? 'a save just before' : 'the first save') + ' (' + before + ' requests on the save road before the tap), hidden after ' + hid + ' ms, the page lives ' + life / 1000 + ' s more: ' + (came ? 'on the server after ' + came + ' ms' : 'NOT on the server') + '; asked ' + (Q.__asks - asks) + '; left the page at ' + JSON.stringify(Q.__t.filter((x) => x[1] >= at).map((x) => [x[0], x[1] - at])));
        await Promise.race([Q.browserContext().close().catch(() => {}), sleep(3000)]);
      }
    }
    // A running nap or feed: by its own path, at once.
    const timers = async (F) => (await read('households/' + F.HH)).app.timers || {}, mineT = (P) => P.evaluate(() => JSON.parse(JSON.stringify(state.timers || {}))), runs = (t, id, kind) => !!(t[id] && t[id][kind || 'sleep']), NAP = /app\.timers/;
    const nap = (P, id) => on(P, id, () => { startSleep(); }), wake = (P, id) => on(P, id, (i) => { stopSleep(i); }, id), nurse = (P, id) => on(P, id, () => { startFeedTimer(); });
    const slept = async (F) => ((await fetch(DOCS + 'households/' + F.HH + '/events?pageSize=100', { headers: ADMIN }).then((r) => r.json())).documents || []).map((d) => fields(d.fields)).filter((e) => e.type === 'sleep');
    const lock = async (P, at, life) => { await sleep(Math.max(0, 100 - (Date.now() - at))); await seen(P, 'hidden'); await sleep(life); await leave(P, true); };
    const both = async (F, P, Q, f) => f(await timers(F)) && f(await mineT(P)) && f(await mineT(Q)), show = async (F, P, Q) => [await timers(F), await mineT(P), await mineT(Q)];
    const over = async (R, P, Q) => { ok('(' + R + ': no error on either page)', !P.__errs.length && !Q.__errs.length, P.__errs.concat(Q.__errs)); await Q.browserContext().close(); await P.browserContext().close(); };
    for (const [R, many] of [['N1', false], ['N1H', true]]) {
      if (!want(R)) continue;
      console.log('\n' + R + '. Dan stops the nap and locks his phone, and the page lives half a second more; his phone may have ' + (many ? 'several requests' : 'one request') + ' of its saves on the way');
      MANY = many; const { F, P, Q } = await ready(R); MANY = false; await nap(Q, ada.id); ok('(' + R + ': the nap runs, on both phones)', !!(await until(() => both(F, P, Q, (t) => runs(t, ada.id)), 12000))); await quiet(Q, 2500); await far(Q, 300);
      const n = sent(Q).length, w = Q.__wire.length, at = Date.now(); await wake(Q, ada.id); await lock(Q, at, 500); await sleep(1500); console.log('     requests on the save road, ms after the tap: ' + JSON.stringify(Q.__t.filter((x) => x[0] === 'write' && x[1] >= at).map((x) => x[1] - at)) + ', with ' + JSON.stringify(Q.__wire.slice(w).map((b) => [/\/events\//.test(b) ? 'the sleep' : '', /app\.timers/.test(b) ? 'the nap\'s end' : ''].filter(Boolean).join(' and '))));
      ok(R + ' the finished sleep is on the server', !!(await until(async () => (await slept(F)).length === 1, 8000))); const over1 = !!(await until(async () => !runs(await timers(F), ada.id), 5000)), hers1 = !!(await until(async () => !runs(await mineT(P), ada.id), 5000));
      if (many) { ok(R + ' and there the nap is over', over1, await timers(F)); ok(R + ' on her phone too', hers1, await mineT(P)); } else console.log('     OPEN, as today, not judged: there the nap is over: ' + over1 + ', on her phone too: ' + hers1 + ' (the second request waits for the answer to the first)');
      await Promise.race([Q.browserContext().close().catch(() => {}), sleep(3000)]); await P.browserContext().close();
    }
    for (const [R, what, mine, hers] of [['N2', 'Dan starts one child\'s nap, Mia the other\'s', nap, [rob.id, 'sleep', nap]], ['N3', 'Dan starts a nap, Mia a feed of the same child', nap, [ada.id, 'feed', nurse]]]) {
      if (!want(R)) continue;
      console.log('\n' + R + '. at the same moment: ' + what);
      const { F, P, Q } = await ready(R); Q.__hold = NAP; await mine(Q, ada.id); ok('(' + R + ': his is on its way)', !!(await until(() => Q.__held.length, 8000))); await hers[2](P, hers[0]); ok('(' + R + ': hers is on the server)', !!(await until(async () => runs(await timers(F), hers[0], hers[1]), 12000)));
      await letGo(Q); await settle(P, Q); ok(R + ' both run, on the server and on both phones', !!(await until(() => both(F, P, Q, (t) => runs(t, ada.id) && runs(t, hers[0], hers[1])), 6000)), await show(F, P, Q)); await over(R, P, Q);
    }
    if (want('N4')) {
      console.log('\nN4. a nap: started, its start moved, left running, forgotten');
      const { F, P, Q } = await ready('N4'), n = parts(Q).length; await nap(Q, ada.id); ok('N4 started: on the server, in the shape every version reads', !!(await until(async () => { const t = (await timers(F))[ada.id]; return t && Object.keys(t).join() === 'sleep' && Object.keys(t.sleep).join() === 'start'; }, 8000)), await timers(F)); await quiet(Q, 1500);
      const ms = Math.floor((Date.now() - 20 * 6e4) / 6e4) * 6e4; await on(Q, ada.id, (i, m) => { setTimerStart('sleep', i, m); }, ada.id, ms); ok('N4 its start moved', !!(await until(async () => ((await timers(F))[ada.id].sleep || {}).start === ms, 8000)), await timers(F)); await quiet(Q, 1500);
      await on(Q, ada.id, (i) => { keepSleepRunning(i); }, ada.id); ok('N4 left running', !!(await until(async () => ((await timers(F))[ada.id].sleep || {}).ack > 0, 8000)), await timers(F)); await quiet(Q, 1500);
      await on(Q, ada.id, (i) => { discardRunningNap(i); [...document.querySelectorAll('#sheet button')].find((b) => b.textContent.trim() === 'Forget it').click(); }, ada.id); ok('N4 forgotten: gone everywhere, and no sleep is logged', !!(await until(() => both(F, P, Q, (t) => !runs(t, ada.id)), 8000)) && !(await slept(F)).length, await show(F, P, Q));
      const went = sent(Q).join(' '); ok('N4 nothing else of the family\'s record was sent, and nothing asked', !/app\.(?!timers)/.test(went) && /app\.timers\.ada/.test(went) && !Q.__asks, [went, Q.__asks]); await over('N4', P, Q);
    }
    if (want('N5')) {
      console.log('\nN5. a child he added a moment ago falls asleep');
      const { F, P, Q } = await ready('N5'); Q.__holdAsk = true; await Q.evaluate(() => { try { closeSheet(); } catch (e) {} openAddBaby(); document.getElementById('bName').value = 'Pip'; document.getElementById('bDate').value = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10); document.querySelector('#sheet button[onclick="saveBaby()"]').click(); });
      const pip = await Q.evaluate(() => (state.babies.find((b) => b.name === 'Pip') || {}).id); ok('(N5: he has added a child)', !!pip); await nap(Q, pip); await sleep(2500); ok('N5 no nap goes out for a child the server does not have', !(pip in await timers(F)) && !(await there(F)).babies.some((b) => b.id === pip), await timers(F));
      await letGo(Q); ok('N5 the child and the nap are there', !!(await until(async () => (await there(F)).babies.some((b) => b.id === pip) && both(F, P, Q, (t) => runs(t, pip)), 15000)), await show(F, P, Q)); await settle(P, Q);
      ok('N5 with nothing left owed', !(await Q.evaluate(() => window.LL.unsaved()))); await over('N5', P, Q);
    }
    for (const [R, first] of [['N5A', 'the server\'s answer says so before the listener does'], ['N5L', 'the listener says so while the server is still being asked']]) {
      if (!want(R)) continue;
      console.log('\n' + R + '. Dan has no signal and starts Robin\'s nap; Mia has removed Robin; he has signal again, and ' + first);
      ECHO = true; const { F, P, Q } = await ready(R); ECHO = false; await signal(Q, false, true); await nap(Q, rob.id); await sleep(1200); const now = await there(F), t = await timers(F); delete t[rob.id]; await patch('households/' + F.HH, 'babies', now.babies.filter((b) => b.id !== rob.id)); await patch('households/' + F.HH, 'timers', t); await sleep(1500);
      // His phone writes down itself when Robin goes from it: on a broken copy the child is back within milliseconds.
      await Q.evaluate((id) => { let v = state.babies; window.__gone = null; Object.defineProperty(state, 'babies', { configurable: true, enumerable: true, get() { return v; }, set(x) { v = x; if (!window.__gone && !(x || []).some((b) => b.id === id)) window.__gone = { who: id, at: performance.now(), heard: (window.__echo || []).length }; } }); }, rob.id);
      const gone = () => Q.evaluate(() => window.__gone), heard = () => Q.evaluate(() => (window.__echo || []).length), from = await Q.evaluate(() => performance.now()); if (R === 'N5A') Q.__deaf = true; else Q.__holdAsk = true; const before = await heard(); await signal(Q, true, true);
      ok('(' + R + ': his phone knows that Robin is gone)', ((await until(gone, 60000)) || {}).who === rob.id, await gone()); const note = (await gone()) || { heard: -1 }, n = note.heard; console.log('     Robin went ' + Math.round(note.at - from) + ' ms after he had signal again; ' + (n - before) + ' words from the listener by then, ' + Q.__asks + ' asked, ' + Q.__held.length + ' of them still open'); ok('(' + R + ': and it knows it from ' + (R === 'N5A' ? 'the answer' : 'the listener') + ')', R === 'N5A' ? n === before && Q.__asks > 0 : n > before && Q.__held.length > 0, [before, n, Q.__asks, Q.__held.length]);
      await sleep(2500); if (R === 'N5A') { Q.__deaf = false; await Q.setOfflineMode(true); await sleep(500); await Q.setOfflineMode(false); } else await letGo(Q); await settle(P, Q); const after = await timers(F); console.log('     sent: ' + JSON.stringify(sent(Q)));
      ok(R + ' and brings back neither the child nor a nap of that child', !runs(after, rob.id) && !(await there(F)).babies.some((b) => b.id === rob.id), after); ok(R + ' with nothing left owed', !(await Q.evaluate(() => window.LL.unsaved()))); await over(R, P, Q);
    }
    if (want('N6')) {
      console.log('\nN6. Dan has no signal, starts a nap and stops it; meanwhile Mia has started one');
      const { F, P, Q } = await ready('N6'); await signal(Q, false, true); await nap(Q, ada.id); await sleep(1500); await wake(Q, ada.id); await sleep(1500); await nap(P, ada.id); ok('(N6: hers is on the server)', !!(await until(async () => runs(await timers(F), ada.id), 12000))); const start = (await timers(F))[ada.id].sleep.start; await sleep(1000);
      ok('(N6: his phone does not know)', !runs(await mineT(Q), ada.id)); await signal(Q, true, true); ok('(N6: his finished sleep is on the server)', !!(await until(async () => (await slept(F)).length === 1, 60000))); await settle(P, Q); ok('N6 her nap still runs, on the server and on both phones', !!(await until(() => both(F, P, Q, (t) => runs(t, ada.id) && t[ada.id].sleep.start === start), 15000)), await show(F, P, Q)); await over('N6', P, Q);
    }
    for (const R of ['N7', 'N7L']) {
      if (!want(R)) continue;
      console.log('\n' + R + '. Dan starts a nap; it reaches the server, but his page dies before it hears so. Mia stops the nap, and he opens Cubby again' + (R === 'N7L' ? '; what Cubby itself kept on his phone is taken away first, so only Firestore\'s own queue is left' : ''));
      const { F, P, Q } = await ready(R), ctx = Q.browserContext(); Q.__hold = NAP; await nap(Q, ada.id); ok('(' + R + ': it is on its way)', !!(await until(() => Q.__held.length, 8000))); const rq = Q.__held[0], u = rq.url(), body = rq.postData(), headers = Object.assign({ origin: `http://localhost:${WEB_PORT}` }, rq.headers()); await sleep(700); await leave(Q, true);
      const r = await fetch(u, { method: 'POST', headers, body }).then((x) => x.status, (e) => String(e)); ok('(' + R + ': the server has it, his page is gone)', !!(await until(async () => runs(await timers(F), ada.id), 6000)), r); ok('(' + R + ': her phone shows it)', !!(await until(async () => runs(await mineT(P), ada.id), 8000)));
      await wake(P, ada.id); ok('(' + R + ': she has stopped it)', !!(await until(async () => !runs(await timers(F), ada.id) && (await slept(F)).length === 1, 12000))); await quiet(P, 2000);
      if (R === 'N7L') { const X = await ctx.newPage(); await X.goto(`http://localhost:${WEB_PORT}/robots.txt`); const k = await X.evaluate(() => { const a = Object.keys(localStorage).filter((x) => /^cubby-outbox:/.test(x)); a.forEach((x) => localStorage.removeItem(x)); return [a.length, Object.keys(localStorage).filter((x) => /^cubby-outbox:/.test(x)).length]; }); ok('(N7L: Cubby\'s own copy was there and is gone)', k[0] === 1 && k[1] === 0, k); await X.close(); }
      const N = await again(ctx); await quiet(N, 4000); await settle(P, N);
      const end = await show(F, P, N); console.log('     server, hers, his: ' + JSON.stringify(end) + '; his phone sent ' + JSON.stringify(sent(N))); console.log('     OPEN, as today, not judged: the nap stays over: ' + end.every((t) => !runs(t, ada.id))); await over(R, P, N);
    }
    for (const [R, dies] of [['N8', false], ['ND', true]]) {
      if (!want(R)) continue;
      console.log('\n' + R + '. Dan marks a dose and at once starts a nap; the nap takes three seconds to get out' + (dies ? ', and the page dies meanwhile' : ''));
      const { F, P, Q } = await ready(R), ctx = Q.browserContext(); Q.__hold = NAP; await ROBIN[0](Q); await nap(Q, ada.id); ok('(' + R + ': the nap is on its way)', !!(await until(() => Q.__held.length, 3000))); await sleep(3000); ok(R + ' meanwhile the dose waits: not sent, not asked about', !Q.__asks && !parts(Q).some((x) => /vaccines/.test(x)), [Q.__asks, sent(Q)]);
      const box = await boxes(Q); ok(R + ' and it is on his phone', box.length === 1 && box[0].areas.includes('vaccines'), box.map((b) => b.areas)); let N = Q;
      if (dies) { await leave(Q, true); N = await again(ctx); ok('ND it is there when he opens Cubby again', !!(await until(async () => ROBIN[1](await here(N)), 8000))); } else await letGo(Q);
      ok(R + ' then both are on the server', !!(await until(async () => ROBIN[1](await there(F)) && runs(await timers(F), ada.id), 30000)), [await there(F).then(ROBIN[1]), await timers(F)]); await settle(P, N); ok(R + ' the dose went out once' + (dies ? '' : ', after one question'), parts(N).filter((x) => /vaccines/.test(x)).length === 1 && (dies || N.__asks === 1), [sent(N), N.__asks]);
      ok(R + ' and both are on both phones', !!(await until(async () => ROBIN[1](await here(P)) && ROBIN[1](await here(N)) && await both(F, P, N, (t) => runs(t, ada.id)), 10000)), await show(F, P, N)); await over(R, P, N);
    }
    if (want('N9')) {
      console.log('\nN9. Dan has marked a dose and his phone is asking; the server has answered, but he starts a nap before that answer is in, and Mia marks another dose');
      const { F, P, Q } = await ready('N9'); Q.__oldAnswer = true; await NOTE[0](Q); ok('(N9: the server has answered, his phone does not know yet)', !!(await until(() => Q.__old, 8000))); const old = await Q.__old; await nap(Q, ada.id); ok('N9 the nap does not wait for it', !!(await until(async () => runs(await timers(F), ada.id), 5000)) && !parts(Q).some((x) => /vaccines/.test(x)), sent(Q));
      Q.__deaf = true; await SECOND[0](P); ok('(N9: hers is on the server)', !!(await until(async () => SECOND[1](await there(F)), 12000))); Q.__deaf = false; await old.rq.respond({ status: old.status, headers: old.headers, body: old.body }); ok('N9 that answer is thrown away and the server asked again', !!(await until(() => Q.__asks === 2, 8000)), Q.__asks); await settle(P, Q); ok('N9 and the nap still runs', !!(await until(() => both(F, P, Q, (t) => runs(t, ada.id)), 10000)), await show(F, P, Q)); await verdict('N9', F, P, Q, NOTE[1], SECOND[1], true);
    }
    if (want('NA')) {
      console.log('\nNA. a child whose id has a dot in it');
      const dot = child('r.b00000001', 'Robin'), F = await family('NA', [ada, dot]), P = await open(F, 'mia'), Q = await open(F, 'dan'); ok('(NA: both have Cubby open)', P.__ok && Q.__ok && await quiet(P, 2500) && await quiet(Q, 2500)); await nap(Q, dot.id);
      ok('NA the nap is under that child, on the server and on both phones', !!(await until(() => both(F, P, Q, (t) => runs(t, dot.id)), 10000)) && !('r' in await timers(F)), await show(F, P, Q)); await quiet(Q, 1500); await wake(Q, dot.id); ok('NA and stopped', !!(await until(() => both(F, P, Q, (t) => !runs(t, dot.id)), 10000)) && !('r' in await timers(F)), await show(F, P, Q)); await over('NA', P, Q);
    }
    if (want('KD')) {
      console.log('\nKD. Dan marks a dose and locks his phone; the page lives half a second more, 300 ms to the server and 300 ms back');
      const { F, Q } = await ready('KD', true), ctx = Q.browserContext(); await far(Q, 300); const at = Date.now(); await ROBIN[0](Q); await lock(Q, at, 500); ok('(KD: the server has not got it)', !ROBIN[1](await there(F)));
      const N = await again(ctx); await until(() => parts(N).length, 30000); await quiet(N, 3000); ok('KD it goes out once', parts(N).length === 1, sent(N)); await kept('KD', F, N, ROBIN[1]);
    }
    // Changed, and changed back while the first write is still out; and in the very moment between that write and its echo.
    const FORGET = (id) => { discardRunningNap(id); [...document.querySelectorAll('#sheet button')].find((b) => b.textContent.trim() === 'Forget it').click(); }, UNDOSE = () => { openVaccine(vaccinePlan()[0].id); document.querySelector('#sheet button[onclick^="unmarkVaccine("]').click(); };
    const T0 = Math.floor((Date.now() - 20 * 6e4) / 6e4) * 6e4, noNap = async (F, P) => !runs(P ? await mineT(P) : await timers(F), ada.id), moved = async (F, P) => (((P ? await mineT(P) : await timers(F))[ada.id] || {}).sleep || {}).start === T0, noDose = async (F, P) => !ROBIN[1](P ? await here(P) : await there(F));
    for (const [R, what, first, back, holds, gap] of [
      ['N11', 'Dan starts a nap and stops it a second later, with the first save still out', (Q) => nap(Q, ada.id), [(i) => { stopSleep(i); }, ada.id], noNap],
      ['NU', 'Dan starts a nap and takes it back a second later, with the first save still out', (Q) => nap(Q, ada.id), [FORGET, ada.id], noNap],
      ['N12', 'Dan starts a nap and moves its start a second later, with the first save still out', (Q) => nap(Q, ada.id), [(i, m) => { setTimerStart('sleep', i, m); }, ada.id, T0], moved],
      ['N13', 'Dan marks a dose and takes the mark back a second later, with the first save still out', ROBIN[0], [UNDOSE], noDose],
      ['N14', 'Dan stops a nap in the very moment its start has gone out', (Q) => nap(Q, ada.id), [(i) => { stopSleep(i); }, ada.id], noNap, true],
      ['N15', 'Dan takes a mark back in the very moment it has gone out', ROBIN[0], [UNDOSE], noDose, true]]) {
      if (!want(R)) continue;
      console.log('\n' + R + '. ' + what);
      ECHO = true; const { F, P, Q } = await ready(R); ECHO = false; await far(Q, 1500); await Q.evaluate(`window.__echo = []; window.__second = () => { window.__back = Date.now(); (${back[0]})(...${JSON.stringify(back.slice(1))}); }; 0`);
      // The moment this phone's write to the family's record is handed to Firestore; with `gap`, the change back falls right behind it, before anything else can run.
      await Q.evaluate((g) => { const p = firebase.firestore.DocumentReference.prototype, was = p.update; window.__out = []; p.update = function () { const r = was.apply(this, arguments); if (/^households\/[^/]+$/.test(this.path)) { window.__out.push(Date.now()); r.then(() => window.__out.push(-Date.now()), () => {}); if (g && window.__out.length === 1) Promise.resolve().then(window.__second); } return r; }; }, !!gap);
      await first(Q); ok('(' + R + ': the first save is out)', !!(await until(() => Q.evaluate(() => window.__out.length), 20000))); if (!gap) { await sleep(1000); await Q.evaluate(() => { try { closeSheet(); } catch (e) {} window.__second(); }); }
      const t = await Q.evaluate(() => ({ out: window.__out.slice(), back: window.__back })); ok('(' + R + ': changed back ' + (t.back - t.out[0]) + ' ms after it went out, and it had not landed)', t.back >= t.out[0] && !t.out.some((x) => x < 0 && -x <= t.back), t); ok('(' + R + ': on his phone it is changed back)', gap || !!(await until(() => holds(F, Q), 1500)));
      await sleep(10000); await until(() => holds(F), 20000); await quiet(Q, 3500); await sleep(1500); const e = await Q.evaluate(() => ({ echo: window.__echo, out: window.__out, back: window.__back })), from = e.out[0];
      console.log('     the listener: ' + e.echo.map((x) => x[0] + ' (' + x[1] + ') ' + (x[2] - from)).join(', ') + ' ms after it went out; saves out at ' + e.out.filter((x) => x > 0).map((x) => x - from).join(', ') + ', landed at ' + e.out.filter((x) => x < 0).map((x) => -x - from).join(', ') + '; changed back at ' + (e.back - from) + '; finished sleeps on the server: ' + (await slept(F)).length);
      // What makes this work: the listener takes this phone's own echo in, so the server's copy it compares with holds the first change when the second comes. Today that rests on
      // something small: the listener's mark ends in the Pro part, pushNow's does not, so the two never match. Should they match one day, the change back goes nowhere, and this line says why.
      const own = e.echo.filter((x) => x[1] === 'own'); ok(R + ' his phone takes its own echo in, never passes over it', own.length > 0 && own.every((x) => x[0] === 'taken in'), own.map((x) => x[0]));
      const end3 = [await holds(F), await holds(F, Q), !!(await until(() => holds(F, P), 8000))];
      if (R === 'N14') console.log('     OPEN, as today, not judged: as he left it on the server, his phone, hers: ' + end3.join(', '));   // a tap within milliseconds of the save, before the echo is back
      else ok(R + ' without another tap it is as he left it: server, his phone, hers', end3.every(Boolean), [end3, await show(F, P, Q)]);
      ok(R + ' with nothing left owed', !(await Q.evaluate(() => window.LL.unsaved()))); await over(R, P, Q);
    }
    if (want('WS')) {
      console.log('\nWS. "is it saved?" waits for what the phone still holds, and for what is on its way');
      const { F, P, Q } = await ready('WS'); Q.__holdAsk = true; await NOTE[0](Q); ok('(WS: his phone is asking)', !!(await until(() => Q.__held.length, 8000))); await Q.evaluate(() => { window.__saved = 0; window.LL.waitSaved().then(() => { window.__saved = Date.now(); }); });
      const said = () => Q.evaluate(() => window.__saved); await sleep(2500); ok('WS not said while the server is still being asked', !(await said()) && !NOTE[1](await there(F)));
      Q.__holdAsk = false; Q.__hold = true; for (const rq of Q.__held.splice(0)) await rq.continue().catch(() => {}); ok('(WS: now the save itself is on its way)', !!(await until(() => Q.__held.length, 10000))); await sleep(2000); ok('WS nor while the save is on its way', !(await said()) && !NOTE[1](await there(F)));
      await letGo(Q); ok('WS then it is said, and it is true', !!(await until(said, 10000)) && NOTE[1](await there(F))); await over('WS', P, Q);
    }
    if (want('WR')) {
      console.log('\nWR. the same, and the server refuses the save');
      const { F, P, Q } = await ready('WR'); await soonAgain(Q);
      Q.__hold = true; await NOTE[0](Q); ok('(WR: his save is on its way)', !!(await until(() => Q.__held.length, 10000))); await Q.evaluate(() => { window.__saved = 0; window.LL.waitSaved().then(() => { window.__saved = Date.now(); }); });
      ok('(WR: the rules now refuse it)', (await setRules("rules_version = '2'; service cloud.firestore { match /databases/{d}/documents { match /{p=**} { allow read: if request.auth != null; } } }")) === 200); await letGo(Q);
      ok('(WR: and his phone knows it was refused)', !!(await until(() => Q.evaluate(() => window.__toasts.some((t) => /didn.t save/.test(t))), 15000)), await Q.evaluate(() => window.__toasts)); await sleep(9000);
      ok('WR it is never said to be saved, not after the next try either', !(await Q.evaluate(() => window.__saved)) && !NOTE[1](await there(F)), await Q.evaluate(() => window.__saved)); await setRules(RULES); await over('WR', P, Q);
    }
    for (const R of ['SF', 'SR']) {
      if (!want(R)) continue;
      const no = R === 'SR'; console.log('\n' + R + '. a brand-new account adds its first child in the welcome; the server ' + (no ? 'refuses it' : 'takes its time'));
      const mail = `nia.${tag}${R.toLowerCase()}@saves.test`; await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`, { method: 'POST', headers: ADMIN, body: JSON.stringify({ email: mail, password: PW, emailVerified: true }) });
      const P = await page(null); await P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), mail, PW); await notices(P); if (no) await soonAgain(P);
      const at = () => P.evaluate(() => { const p = document.querySelector('#obStory .obs-panel:not(.gone)'); return p ? { step: p.getAttribute('data-step'), done: /Saved for your family\s*Done/.test(p.innerText), text: p.innerText.slice(0, 300) } : null; }), on2 = (id) => until(async () => { const x = await at(); return x && x.step === id; }, 40000);
      const tap = async (sel) => { const hit = await P.evaluate((q) => { const e = document.querySelector('#obStory .obs-panel:not(.gone) ' + q); if (e) e.click(); return !!e; }, sel); if (!hit) throw new Error(R + ': nothing to tap: ' + sel); await sleep(450); }, type = (sel, t) => P.evaluate((q, x) => { const e = document.querySelector(q); e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, sel, t);
      ok('(' + R + ': the welcome is up)', !!(await on2('stage'))); await quiet(P, 2500); const hid = await P.evaluate(() => window.LL.householdId), kids = async () => (((await read('households/' + hid)) || {}).app || {}).babies || []; P.__holdAsk = true;
      await tap('[data-obs-act="stage:baby"]'); await type('#obsName0', 'Bo'); await tap('[data-obs-pick="born"][data-v="0"]'); await tap('[data-obs-act="primary"]'); await tap('[data-obs-pick="feed"][data-v="breast"]'); await tap('[data-obs-act="primary"]'); ok('(' + R + ': on to the first log)', !!(await on2('firstlog')));
      await tap('[data-obs-act="log:diaper"]'); await tap('[data-obs-pick="nappy"][data-v="wet"]'); ok('(' + R + ': on to who she is)', !!(await on2('you'))); await type('#obsMe', 'Nia'); await tap('[data-obs-pick="rel"][data-v="Mum"]'); await tap('[data-obs-act="primary"]'); ok('(' + R + ': the last screen is up)', !!(await on2('settingup')));
      await sleep(4000); ok('(' + R + ': the server is being asked and has no child yet)', P.__held.length > 0 && !(await kids()).length, [P.__held.length, (await kids()).length]); ok(R + ' "Saved for your family" is not ticked', (await at()).done === false, await at()); ok(R + ' after a while the screen says it is still saving', !!(await until(async () => /Still saving/.test((await at()).text), 9000)) && P.__held.length > 0, await at());
      P.__holdAsk = false; P.__hold = /app\.babies/; for (const rq of P.__held.splice(0)) await rq.continue().catch(() => {}); ok('(' + R + ': now the child is on its way)', !!(await until(() => P.__held.length, 15000))); await sleep(2000); ok(R + ' nor while the child is on its way', (await at()).done === false && !(await kids()).length, await at());
      if (no) {
        ok('(SR: the rules now refuse it)', (await setRules("rules_version = '2'; service cloud.firestore { match /databases/{d}/documents { match /{p=**} { allow read: if request.auth != null; } } }")) === 200); await letGo(P);
        ok('SR she is told that it didn\'t save', !!(await until(() => P.evaluate(() => window.__toasts.some((t) => /didn.t save/.test(t))), 15000)), await P.evaluate(() => window.__toasts)); await sleep(9000);
        ok('SR it is never ticked, and the screen says it is still saving', (await at()).done === false && /Still saving/.test((await at()).text) && !(await kids()).length, await at());
        await tap('[data-obs-act="primary"]'); ok('SR "Keep going" takes her on', !!(await until(async () => { const x = await at(); return !x || x.step !== 'settingup'; }, 5000)), await at());
        const stands = () => P.evaluate(() => { const p = document.querySelector('#obStory .obs-panel:not(.gone)'); return p ? 'the welcome, step ' + p.getAttribute('data-step') : 'Cubby, ' + view + ': ' + document.getElementById('scroll').innerText.replace(/\s+/g, ' ').slice(0, 80); });
        const way = [await stands()]; for (let i = 0; i < 2 && /welcome/.test(way[i]); i++) { await tap('[data-obs-act="sec:later"]'); await sleep(1500); way.push(await stands()); }
        console.log('     OPEN, as today, not judged: the child is on her phone: ' + (await P.evaluate(() => state.babies.some((b) => b.name === 'Bo'))) + '; where "Keep going" and "Maybe later" take her: ' + way.join(' > '));
        await setRules(RULES); await P.reload({ waitUntil: 'domcontentloaded', timeout: 60000 }); await until(() => P.evaluate(() => !!(window.LL && window.LL.hhBooted)), 30000); await sleep(4000);
        console.log('     OPEN, as today, not judged: she opens Cubby again, the server takes saves again: ' + (await stands())); await P.browserContext().close(); continue;
      }
      await letGo(P); ok(R + ' it is ticked once the child is on the server', !!(await until(async () => (await at()).done, 20000)) && (await kids()).some((b) => b.name === 'Bo'), [await at(), (await kids()).length]); ok('(' + R + ': no error on the page)', !P.__errs.length, P.__errs); await P.browserContext().close();
    }
    if (want('FR')) {
      console.log('\nFR. he locks his phone while it is asking, and that answer never comes; he opens it again');
      const { F, P, Q } = await ready('FR'); Q.__holdAsk = true; await NOTE[0](Q); ok('(FR: his phone is asking)', !!(await until(() => Q.__held.length === 1, 8000))); await seen(Q, 'hidden'); await sleep(1500); ok('(FR: and still waits for that answer)', Q.__asks === 1 && !parts(Q).length, Q.__asks);
      await seen(Q, 'visible'); ok('FR it asks again at once', !!(await until(() => Q.__held.length === 2, 2000)), Q.__asks); if (Q.__held.length === 2) await Q.__held[1].continue(); Q.__held.length = Math.min(Q.__held.length, 1); Q.__holdAsk = false;
      ok('FR and his change is on the server while the first is still out', !!(await until(async () => NOTE[1](await there(F)), 4000)), Q.__asks); await letGo(Q); await SECOND[0](P); await settle(P, Q); await verdict('FR', F, P, Q, NOTE[1], SECOND[1], true);
    }
    // NR as a family is made today: its own units and nothing else (newFamilyPayload). NF: a family without any record of its own.
    for (const R of ['NR', 'NF']) {
      if (!want(R)) continue; OLDSHEETS = true;
      const bare = R === 'NF', OZ = { unit: 'oz', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C' };
      console.log('\n' + R + '. a brand-new family ' + (bare ? 'without any record' : 'as it is made today') + ': Mia adds the first child, Dan has Cubby open');
      const F = await family(R, bare ? null : []); if (!bare) await write('households/' + F.HH, Object.assign({}, await read('households/' + F.HH), { app: { babies: [], settings: OZ, milestones: [], meds: [], vaccines: {}, illnesses: [], photos: [] } }));
      const born = await read('households/' + F.HH); ok('(' + R + ': the server holds ' + (bare ? 'no record' : 'only her units') + ')', bare ? !('app' in born) : born.app.settings.unit === 'oz' && !born.app.babies.length); const Q = await open(F, 'dan'), P = await page(null, false, false); OLDSHEETS = false;
      await P.evaluate(() => { state.settings = Object.assign({}, state.settings, { unit: 'oz' }); }); await P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), F.miaMail, PW);
      ok('(' + R + ': both are open)', Q.__ok && await P.waitForFunction(() => !!(window.LL && window.LL.householdId && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false)); await quiet(P, 3000); await quiet(Q, 1500);
      ok('(' + R + ': she measures in ounces)', await P.evaluate(() => state.settings.unit === 'oz') && (!bare || !((await read('households/' + F.HH)).app || {}).settings), (await read('households/' + F.HH)).app);
      await P.evaluate(() => { try { closeSheet(); } catch (e) {} openAddBaby(); document.getElementById('bName').value = 'Pip'; document.getElementById('bDate').value = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10); document.querySelector('#sheet button[onclick="saveBaby()"]').click(); });
      const pip = (a) => a.babies.length === 1 && a.babies[0].name === 'Pip'; ok('(' + R + ': the server was asked first)', !!(await until(() => P.__asks > 0, 8000))); ok(R + ' the child is on the server', !!(await until(async () => { const d = await read('households/' + F.HH); return d.app && pip({ babies: d.app.babies || [] }); }, 15000)));
      ok(R + ' and on his phone', !!(await until(async () => pip(await here(Q)), 12000)), (await here(Q)).babies); const oz = await P.evaluate(() => state.settings.unit === 'oz'); if (bare) { ok('NF and still on hers', pip(await here(P))); console.log('     OPEN, as today, not judged: she measures in ounces as before: ' + oz); } else ok('NR and still on hers, who measures in ounces as before', pip(await here(P)) && oz, await P.evaluate(() => state.settings)); ok('(' + R + ': no error on either page)', !P.__errs.length && !Q.__errs.length, P.__errs.concat(Q.__errs)); await Q.browserContext().close(); await P.browserContext().close();
    }
    for (const [R, what] of [['LO', 'and signs in again'], ['LF', 'the second tab is frozen, never hears of it, and dies; he signs in again'], ['LN', 'and Mia signs in on that phone']]) {
      if (!want(R)) continue;
      console.log('\n' + R + '. two tabs of his, no signal: a change waits in the second, he logs out in the first, ' + what);
      const { F, P, Q } = await ready(R), ctx = Q.browserContext(), T = await again(ctx); ok('(' + R + ': the second tab is open)', T.__ok); await signal(Q, false, true); await signal(T, false, true); await ROBIN[0](T); await sleep(1500);
      const box = await boxes(Q); ok('(' + R + ': it waits in the second tab\'s own place)', box.length === 1 && box[0].at === '2' && ROBIN[1](await here(T)) && !ROBIN[1](await here(Q)), box.map((b) => [b.at, b.areas]));
      if (R === 'LF') { const c = await T.createCDPSession(); await c.send('Page.setWebLifecycleState', { state: 'frozen' }); }
      await Q.evaluate(() => { doLogout(); }).catch(() => {}); ok('(' + R + ': the first tab is logged out)', !!(await until(() => Q.evaluate(() => !(window.LL.auth && window.LL.auth.currentUser)), 20000)));
      if (R === 'LF') { const c = await T.createCDPSession(); c.send('Page.crash').catch(() => {}); await sleep(900); } else ok('(' + R + ': and the second follows)', !!(await until(() => T.evaluate(() => !(window.LL.auth && window.LL.auth.currentUser)), 20000)));
      await sleep(1500); const left = await boxes(Q); ok(R + ' his change is still on this phone, under his name', left.length === 1 && left[0].areas.includes('vaccines'), left.map((b) => [b.at, b.areas])); ok('(' + R + ': the server does not have it)', !ROBIN[1](await there(F)));
      await signal(Q, true, true); if (R !== 'LF') await signal(T, true, true); await sleep(1500); await Q.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), R === 'LN' ? F.miaMail : F.danMail, PW); ok('(' + R + ': ' + (R === 'LN' ? 'Mia' : 'he') + ' is signed in)', await booted(Q));
      if (R === 'LN') { await sleep(6000); await quiet(Q, 3000); ok('LN nothing of his is on her screen', !ROBIN[1](await here(Q)) && !ROBIN[1](await here(T))); ok('LN and nothing of it was sent', !ROBIN[1](await there(F)), sent(Q)); const b = await boxes(Q); ok('LN it stays on the phone for him', b.length === 1 && b[0].areas.includes('vaccines'), b.map((x) => [x.at, x.areas])); await ctx.close(); await P.browserContext().close(); }
      else { ok(R + ' it reaches the server', !!(await until(async () => ROBIN[1](await there(F)), 30000)), sent(Q)); await settle(P, Q); await verdict(R, F, P, Q, ROBIN[1], () => true, true); }
    }
    if (want('L')) {
      console.log('\nL. no signal, he marks a dose and logs out; later he signs in again');
      const { F, P, Q } = await ready('L'); await signal(Q, false, true); await ROBIN[0](Q); await sleep(1500); await Q.evaluate(() => { doLogout(); }).catch(() => {});
      ok('(L: he is logged out)', !!(await until(() => Q.evaluate(() => !(window.LL.auth && window.LL.auth.currentUser)), 20000))); const left = await boxes(Q); ok('L nothing of his is left in the outbox', !left.length, left); await signal(Q, true, true); await sleep(1500);
      await Q.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), F.danMail, PW); ok('(L: and signed in again)', await booted(Q)); await sleep(3000); await settle(P, Q); await verdict('L', F, P, Q, ROBIN[1], () => true, true);
    }
  };

  /* The app with one of its halves taken out, and the row that must turn red for it. A row that could not be staged on a copy proves nothing. */
  const swap = (src, pairs) => pairs.reduce((s, [a, b]) => { if (s.split(a).length !== 2) throw new Error('not found once in the store: ' + a); return s.replace(a, () => b); }, src);
  const ASKED = "if (go === true || (owed.length && !kept)) dirty = owed;", GO = 'if (before[k] === asked[k]) go[k] = merged[k];', SEND = "    pushNow(go);\n    if (booted";
  const COPIES = [
    ['a changed area goes out unasked', ['P1', 'W'], [[ASKED, 'if (owed.length) dirty = owed;']]],
    ['what the phone last heard counts as the answer', ['W'], [["return tx.get(ref).then(function (got) { snap = got; throw new Error('read only'); });\n      }).catch(end);", "return tx.get(ref).then(function () { throw new Error('read only'); });\n      }).catch(function () { ref.get({ source: 'cache' }).then(function (got) { snap = got; end(null); }, end); });"]]],
    ['the answer is not merged', ['P1'], [['if (stableStringify(app || null) !== hhAppSer) {', 'if (false) {']]],
    ['it asks while a write of its own is on its way', ['T1'], [['if (blobOut || hhOwnPending || (navigator', 'if ((navigator'], ['if (seen !== hhSeen || blobOut || hhOwnPending) {', 'if (false) {']]],
    ['an answer older than what the phone has heard is used', ['LA'], [['if (seen !== hhSeen || blobOut', 'if (blobOut']]],
    ['a running ask covers what is changed after it began', ['TA'], [[GO, 'go[k] = merged[k];']]],
    ['time passes between the answer and the send, and nobody looks again', ['ST'], [[SEND, '    setTimeout(function () { pushNow(go); }, 300);\n    if (booted'], ['return go[p[0]] === p[1];', 'return p[0] in go;']]],
    ['nothing is kept at the tap', ['K'], [['    else saveOutbox();   // the changed areas are on this phone from the tap on', '    // the changed areas are on this phone from the tap on']]],
    ['a copy that did not fit counts as kept', ['V'], [['var kept = owed.length ? saveOutbox() : false;', 'saveOutbox(); var kept = owed.length > 0;']]],
    ['one place for every tab', ['S'], [["if (!navigator.locks || !navigator.locks.request) { alone(); return; }", "alone(); return;"]]],
    ['what a closed tab left stays where it is', ['S', 'S2'], [['  function watchOutbox(k) {\n', '  function watchOutbox(k) {\n    if (k) return;\n']]],
    ['what a closed tab left is not cleared when it is taken up', ['S2'], [['if (!more || here) { try', 'if (false) { try']]],
    ['no way out when no ask comes back', ['F'], [['if (askFails < 3 || ', 'if (askFails > 0 || ']]],
    ['a sign-out leaves the outbox', ['L'], [['auth.currentUser.uid === leftUid) dropOutbox(leftUid, hhRef.id, outboxAt);', 'auth.currentUser.uid === leftUid) outboxSaved = false;']]],
    ['a log-out clears the other tab\'s place too', ['LF'], [['auth.currentUser.uid === leftUid) dropOutbox(leftUid, hhRef.id, outboxAt);', 'auth.currentUser.uid === leftUid) outboxPlaces(outboxKey(leftUid, hhRef.id)).forEach(function (k) { localStorage.removeItem(k); });']]],
    ['an ask from before he left is waited for', ['FR'], [['        if (asking) { askTurn++; asking = false; }\n', '']]],
    ['a nap asks first like the rest', ['H'], [["if (k === 'timers' && (runs = timerMoves(appBlob.timers)))", 'if (false)']]],
    ['"is it saved?" looks only at what Firestore has', ['WS', 'SF'], [['if (pushTimer || pushWhenHydrated || blobHeld) { setTimeout(look, 200); return; }', '']]],
    ['"is it saved?" does not look again a moment later', ['WR', 'SR'], [['setTimeout(function () { look(true); }, 0);', 'look(true);']]],
    ['"is it saved?" forgets a refusal', ['WR', 'SR'], [['if (ref !== hhRef || pushNow._fails) return;', 'if (ref !== hhRef) return;']]],
    ['the phone passes over its own echo', ['N11', 'N13'], [['if (booted && sig === lastHhSig) return; // our own write echo', 'if (booted && (sig === lastHhSig || doc.metadata.hasPendingWrites)) return; // our own write echo']]],
    ['a nap takes the whole of its area along', ['N2', 'N3'], [['hhRef.update.apply(hhRef, timerPaths(upd, soon))', "hhRef.update(Object.assign(upd, { 'app.timers': appBlob.timers }))"]]],
    ['a nap of a child the last answer says is gone goes out', ['N5A'], [['is[kind] === undefined ? there : listed(state.babies || [], id)', 'there || listed(state.babies || [], id)']]],
    ['a phone that knows it is offline sends a nap at once', ['N6'], [['soon = navigator.onLine === false ? [] : runs.filter', 'soon = runs.filter']]],
    ['every child counts as one the server has', ['N5'], [['there = listed(kids, id);', 'there = true;']]],
    ['she is not told of a refusal', ['SR'], [['if (denied) window.toast && window.toast(', 'if (denied) window.toast && String(']]],
    ['her own documents go with the answer', ['HJ'], [['    if (!areasOnly) {\n      syncPregArchive(uidNow);', '    if (true) {\n      syncPregArchive(uidNow);']]],
    ['the entries go with the answer', ['HJ'], [['Object.keys(areasOnly ? {} : cur)', 'Object.keys(cur)'], ['Object.keys(areasOnly ? {} : knownEvents)', 'Object.keys(knownEvents)']]],
    ['the answer takes the timer of what she wrote', ['HJ'], [['if (pushTimer && !areasOnly)', 'if (pushTimer)']]],
    ['a refused question sends everything', ['HK'], [['function handOver() { pushNow(snapshotBlobBase()); }', 'function handOver() { pushNow(true); }']]],
    // What a closed tab left (--part=closed).
    ['one that was waiting takes up what another has taken', ['S2A'], [['        takeOnce(ob, k, function (yes) {', '        (function (a, b, f) { f(true); })(ob, k, function (yes) {']]],
    ['and so does a tab that opens', ['S2C'], [['takeOnce(parseOutbox(key + at), key + at, function (yes)', '(function (a, b, f) { f(true); })(0, 0, function (yes)']]],
    ['a copy is cleared away without a look at what it holds by then', ['S2V'], [['more = !!last && JSON.stringify(last) !== JSON.stringify(ob)', 'more = false']]],
    ['what another has is left for good', ['S2L'], [['      if (!lock && !settled) lookAgain(k, from);\n', '']]],
    ['the place is free at the first word', ['S2B'], [['function gone() { var had = !!letGoOutbox; letGoPlace(); placeGone = placeGone || had; }', 'function gone() { letGoPlace(); }'], ["if (doc.visibilityState === 'hidden') gone(); }, true);", 'gone(); }, true);']]],
    ['a page that went and lives on keeps nothing more', ['S2P'], [['    if (placeGone && hhRef && syncUid) claimAgain();', '    if (placeGone && hhRef && syncUid) { }']]],
    ['one name for as long as the tab lives', ['S2P'], [['outboxFrom = Math.random()', 'outboxFrom = outboxFrom || Math.random()']]],
    ['the tab that took one does not take again', ['S2W'], [['if (!from || takenFrom[from] || !navigator.locks', 'if (!from || !navigator.locks']]],
    ['an answer about the second lock is waited for for good', ['S2H'], [['    setTimeout(function () { end(true); }, 500);\n', '']]],
  ];
  // SAVES_STORE: another build's store, to see what the same rows say of it.
  const BASE = process.env.SAVES_STORE ? { store: fs.readFileSync(process.env.SAVES_STORE, 'utf8') + '\n;window.__copy = 1;\n' } : null;
  // --part=closed: the rows about what a closed tab left, and their copies. --part=1/5 to 5/5: the others. Neither: all of them.
  const CLOSED = ['S2A', 'S2V', 'S2B', 'S2L', 'S2E', 'S2H', 'S2W', 'S2P', 'S2C'], ask = (process.argv.find((a) => a.startsWith('--part=')) || '').slice(7), closed = ask === 'closed';
  const [part, parts] = (closed || !ask ? '1/1' : ask).split('/').map(Number); const mine = (i) => i % parts === part - 1;
  const MUT = (process.env.SAVES_COPIES || '').split(',').filter(Boolean).map(Number);
  if (SELF_TEST) {
    for (let i = 0; i < COPIES.length; i++) {
      if (!mine(i) || (MUT.length && !MUT.includes(i + 1)) || (ask && closed !== COPIES[i][1].every((R) => CLOSED.includes(R)))) continue;
      const [name, rows, pairs] = COPIES[i], before = [pass, fail]; console.log('\nCOPY ' + (i + 1) + '. ' + name + ' (' + rows.join(', ') + ' must turn red)');
      let whole = '', caught = []; inCopy = true; let store = ''; try { store = swap(STORE, pairs) + '\n;window.__copy = 1;\n'; } catch (e) { whole = String(e && e.message).slice(0, 200); }
      // A row that was not staged says nothing about the copy, red or green: it is staged again. Three misses stay red.
      for (const R of store ? rows : []) for (let go = 1; ; go++) {
        red = []; missed = ''; try { await run('c' + (i + 1) + (go > 1 ? 'x' + go : ''), { store }, [R]); } catch (e) { missed = missed || 'it threw: ' + String(e && e.message).slice(0, 200); }
        if (!missed) { if (red.length) caught.push(R); break; }
        console.log('     NOT STAGED, time ' + go + ' of 3: ' + missed); if (go === 3) { whole = whole || missed; break; }
      }
      inCopy = false; [pass, fail] = before; ok('caught: ' + name, caught.length === rows.length && !whole, { red: caught, not_staged: whole });
    }
    await browser.close(); console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'SAVES-ASK-FIRST SELF-TEST: FAIL' : 'SAVES-ASK-FIRST SELF-TEST: PASS')); process.exit(fail ? 1 : 0);
  }
  // Each row by itself: one that cannot be staged says so, and the others still speak.
  const ROWS = ['P1', 'P2', 'P3', 'P4', 'E', 'O', 'M', 'MS', 'W', 'X', 'Z', 'K', 'KA', 'KS', 'K2', 'B', 'V', 'VF', 'T1', 'TA', 'LA', 'ST', 'F', 'RB', 'S', 'S2', 'L', 'LO', 'LF', 'LN', 'FR', 'NR', 'NF', 'H', 'N1', 'N1H', 'N2', 'N3', 'N4', 'N5', 'N5A', 'N5L', 'N6', 'N7', 'N7L', 'N8', 'ND', 'N9', 'NA', 'KD', 'N11', 'NU', 'N12', 'N13', 'N14', 'N15', 'WS', 'WR', 'SF', 'SR', 'HJ', 'HK'];
  const LIST = closed ? CLOSED : ask ? ROWS : ROWS.concat(CLOSED);
  for (const R of ONLY) if (!LIST.includes(R)) ok('SAVES_ONLY names a row that exists: ' + R, false);
  console.log('the app under test: ' + (/little-log-v\d+/.exec(fs.readFileSync(path.join(__dirname, '..', 'app', 'sw.js'), 'utf8')) || [])[0]);
  const TIMES = Number(process.env.SAVES_TIMES) || 1;   // the same rows several times over, each with a family of its own
  for (let time = 1; time <= TIMES; time++) for (const [i, R] of LIST.entries()) if (mine(i) && (!ONLY.length || ONLY.includes(R))) {
    const at = Date.now(); try { await run('base' + (time > 1 ? time : ''), BASE, [R]); } catch (e) { inCopy = false; ok('(' + R + ': the row finished without throwing)', false, String(e && e.stack).slice(0, 500)); }
    console.log('     ' + R + ' took ' + Math.round((Date.now() - at) / 1000) + ' s');
  }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'SAVES-ASK-FIRST: FAIL' : 'SAVES-ASK-FIRST: PASS'));
  process.exit(fail ? 1 : 0);
})();
