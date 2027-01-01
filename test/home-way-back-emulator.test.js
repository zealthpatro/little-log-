/* Today and its bar can be switched off again without a release: the way back.
 *
 * rollout.homeAnswer in config/app decides over what the code says (app/index.html rolloutOn; docs/config-app.md). This asks
 * the real client, the real rules and the Firestore and Auth emulators whether that road is open, end to end:
 *   R  the rules: a signed-in phone may read config/app; nobody signed out may; no phone may write it or list what else is there
 *   A  a phone that is open when the switch is turned draws the Home and the bar from before, without being opened again,
 *      and keeps the answer
 *   C  with no connection to the database it keeps what it had while the server changes; connected again, it follows
 *   B  opened again with the database out of reach, the page has the answer before any of the database's code has run,
 *      and draws the Home from before
 *   D  a phone that signs in after the switch was turned ends on the Home from before
 * A phone that has never read config/app has only the code's answer until the database's first: the first row of A says so.
 *
 *   node test/home-way-back-emulator.test.js              (starts both emulators itself)
 *   node test/home-way-back-emulator.test.js --self-test  (also: three broken copies, each turns its own rows red)
 * Fictional family: Bo; Mia and Dan.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8967, AUTH_PORT = Number(process.env.AUTH_PORT) || 9967, WEB_PORT = Number(process.env.WEB_PORT) || 8968;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-wayback';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-wayback';
const SELF_TEST = process.argv.includes('--self-test');
const RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
const DAY = 86400000;

if (!process.env.WAYBACK_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-wayback-'));
  fs.writeFileSync(path.join(scratch, 'firestore.rules'), RULES);
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'), `node ${JSON.stringify(__filename)}${SELF_TEST ? ' --self-test' : ''}`],
    { cwd: scratch, env: Object.assign({}, process.env, { WAYBACK_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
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
const write = async (p, o) => { const r = await fetch(DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: val(o).mapValue.fields }) }); if (!r.ok) throw new Error('admin write ' + r.status + ' ' + p); };
// What the operator's tool does to production, done here to the emulator: the whole document, or none.
let switched = null;   // the last turn of the switch: what it was turned to, when the write was sent (t0) and when the database had it (t1)
const turn = async (to) => { const t0 = Date.now(); const r = to ? await fetch(DOCS + 'config/app', { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: val({ rollout: { homeAnswer: to } }).mapValue.fields }) })
  : await fetch(DOCS + 'config/app', { method: 'DELETE', headers: ADMIN }); if (!r.ok) throw new Error('admin config ' + r.status); switched = { to: to || null, t0, t1: Date.now() }; };
const setRules = async (content) => { const r = await fetch(`http://localhost:${FS_PORT}/emulator/v1/projects/${PAGE_PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) }); if (!r.ok) throw new Error('rules ' + r.status); };
const NEW = 'Today | Moments | Health', OLD = 'Home | Log | Album | Health';

(async () => {
  console.log('\nToday and its bar, switched off again through config/app; real client, real rules\n');
  const serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serve.kill(); } catch (e) {} });
  const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), PAGE = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
  const served = (f) => fetch(`http://localhost:${WEB_PORT}/app/${f}`).then((r) => r.text()).catch(() => '');
  ok('(the static server serves THIS checkout)', !!(await until(async () => (await served('store-firebase.js')) === STORE && (await served('')) === PAGE, 10000)));
  ok('(the code has Today and its bar on: without that there is nothing to switch back from)', /'homeAnswer':\s*'all'/.test(PAGE));
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 120000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });

  const run = async (tag, copy) => {
    // A phone. down: opened with the database out of reach from its first request, so nothing of it is ever connected.
    const page = async (ctx, down) => {
      ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const P = await ctx.newPage(); P.__down = !!down; P.__errs = []; P.__refused = 0;
      P.on('pageerror', (e) => P.__errs.push(String(e.message).slice(0, 200)));
      /* What went between this phone and the database, and when: each request, and each piece of an answer as it
         arrives (a listener's news is one more piece of a long answer). Kept for the lines under rows A and B. */
      P.__net = []; P.__what = {};
      const cdp = await P.createCDPSession(); await cdp.send('Network.enable');
      const kind = (u) => { const q = (k) => (u.match(new RegExp('[?&]' + k + '=([^&]*)')) || [])[1];
        return (/\/Listen\/channel/.test(u) ? 'listen' : /\/Write\/channel/.test(u) ? 'write' : 'other') + (q('RID') ? (q('RID') === 'rpc' ? ' down' : ' up') + (q('CI') ? ' CI=' + q('CI') : '') : ''); };
      cdp.on('Network.requestWillBeSent', (e) => { if (e.request.url.indexOf(':' + FS_PORT + '/') < 0) return; P.__what[e.requestId] = kind(e.request.url); P.__net.push({ t: Date.now(), ev: 'sent', id: e.requestId, what: P.__what[e.requestId] }); });
      for (const [name, ev] of [['Network.responseReceived', 'answered'], ['Network.dataReceived', 'piece'], ['Network.loadingFinished', 'ended'], ['Network.loadingFailed', 'failed']])
        cdp.on(name, (e) => { if (P.__what[e.requestId]) P.__net.push({ t: Date.now(), ev, id: e.requestId, what: P.__what[e.requestId], why: e.errorText }); });
      await P.setRequestInterception(true);
      await P.setBypassServiceWorker(true);   // a second open would be answered from the app's cache, not with the copy a row hands it
      P.on('request', (rq) => {
        const u = rq.url();
        if (P.__down && u.indexOf(':' + FS_PORT + '/') >= 0) { P.__refused++; return rq.abort('internetdisconnected'); }
        if (copy && copy.page && /\/app\/(index\.html)?(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: copy.page });
        if (copy && copy.store && /\/app\/store-firebase\.js(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'application/javascript', body: copy.store });
        rq.continue();
      });
      /* __atParse: what the page answers when its own scripts have run and none of the deferred ones has (the database's
         SDK, app/firebase-init.js and app/store-firebase.js are all deferred). An answer there is the phone's own kept copy. */
      await P.evaluateOnNewDocument((down) => { window.__netDown = down; const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
        Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return window.__netDown ? false : d.get.call(this); } });
        document.addEventListener('readystatechange', () => { if (document.readyState === 'interactive' && window.__atParse === undefined) window.__atParse = typeof rolloutOn === 'function' ? rolloutOn('homeAnswer') : 'none'; });
        /* __cfg: when this phone's own listener on config/app asked, what it was told and when, and whether it was
           refused. __bar: when its bar changed. The listener is wrapped as the database's code arrives (a script's
           load event comes before the next deferred script runs), so the app's own code cannot listen first. */
        window.__cfg = []; window.__bar = [];
        document.addEventListener('load', (e) => {
          const el = e.target; if (!el || el.tagName !== 'SCRIPT' || !/firebase-firestore-compat/.test(el.src || '')) return;
          const C = window.firebase && firebase.firestore && firebase.firestore.DocumentReference, real = C && C.prototype && C.prototype.onSnapshot;
          if (typeof real !== 'function') { window.__cfg.push({ t: Date.now(), k: 'not wrapped' }); return; }
          C.prototype.onSnapshot = function (...a) {
            if (this.path !== 'config/app') return real.apply(this, a);
            window.__cfg.push({ t: Date.now(), k: 'asked' });
            const wrap = (f, k) => typeof f !== 'function' ? f : function (x) {
              window.__cfg.push(k === 'told' ? { t: Date.now(), k, to: x.exists ? ((x.data().rollout || {}).homeAnswer || 'other') : null, own: !!(x.metadata && x.metadata.fromCache) } : { t: Date.now(), k, code: String(x && x.code) });
              return f.apply(this, arguments); };
            return real.call(this, wrap(a[0], 'told'), wrap(a[1], 'refused'));
          };
        }, true);
        let bar = null; setInterval(() => { const b = [...document.querySelectorAll('.nav-btn')].map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim()).join(' | '); if (b !== bar) { bar = b; window.__bar.push({ t: Date.now(), bar: b }); } }, 50);
      }, !!down);
      await P.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      // cfgcache=1: this boot reads the answer the phone kept, as every real boot does (a gate boot leaves it unread otherwise).
      await P.goto(`http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}&cfgcache=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await P.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
      return P;
    };
    const signIn = (P, mail) => P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), mail, PW);
    const booted = (P) => P.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
    const open = async (mail) => { const P = await page(); await signIn(P, mail); P.__ok = await booted(P); return P; };
    const looks = (P) => P.evaluate(() => ({ bar: [...document.querySelectorAll('.nav-btn')].map((e) => e.innerText.trim()).join(' | '), gear: !!document.querySelector('.topbar [aria-label="settings"]'),
      today: !!document.querySelector('.home-answer'), on: typeof rolloutOn === 'function' ? rolloutOn('homeAnswer') : null, kept: localStorage.getItem('cubby-config-v1'), same: window.__same || 0 }));
    const shows = (P, bar, ms) => until(async () => (await looks(P)).bar === bar, ms);
    /* Where the last turn of the switch was, and when, in ms after its write was sent: in the database, on the wire to
       this phone (the first piece on its listen channel after the write), at the phone's own listener, on its bar.
       "not yet" is a thing that has not happened. */
    const trail = async (P) => {
      const s = switched, x = await P.evaluate(() => ({ cfg: window.__cfg || [], bar: window.__bar || [] })).catch(() => ({ cfg: [], bar: [] }));
      const at = (e) => e ? (e.t >= s.t0 ? '+' : '') + (e.t - s.t0) + ' ms' : 'not yet';
      const wire = P.__net.find((e) => e.ev === 'piece' && /^listen/.test(e.what) && e.t >= s.t0);
      const told = x.cfg.find((e) => e.k === 'told' && e.t >= s.t0 && e.to === s.to), bar = x.bar.find((e) => e.t >= s.t0);
      return { x, line: `(ms after the write was sent) the database had it +${s.t1 - s.t0}; on the wire to her phone ${at(wire)}; at her phone's listener ${at(told)}; on her bar ${at(bar)}`
        + `. Her listener had asked ${at(x.cfg.find((e) => e.k === 'asked'))} and was first told ${at(x.cfg.find((e) => e.k === 'told'))}` };
    };
    /* An open phone that did not turn in its time. Says where the switch stopped, asks the database again past the
       listener, then waits 70 s more to see whether it comes by itself, and when: a red row here is read, not run again. */
    const why = async (P, bar) => {
      const s = switched, rel = (t) => (t >= s.t0 ? '+' : '') + (t - s.t0), t = await trail(P);
      console.log('       where it stopped (ms after the write was sent):');
      console.log('         her listener on config/app: ' + (t.x.cfg.map((e) => rel(e.t) + ' ' + e.k + (e.k === 'told' ? ' ' + JSON.stringify(e.to) + (e.own ? ' from the phone\'s own copy' : '') : e.code ? ' ' + e.code : '')).join(', ') || 'never asked'));
      const reqs = {}; P.__net.filter((e) => /^listen/.test(e.what)).forEach((e) => { (reqs[e.id] || (reqs[e.id] = { what: e.what, ev: [] })).ev.push(e); });
      Object.values(reqs).slice(-8).forEach((r) => { const d = r.ev.filter((e) => e.ev === 'piece');
        console.log('         ' + r.what + ': ' + r.ev.filter((e) => e.ev !== 'piece').map((e) => e.ev + ' ' + rel(e.t) + (e.why ? ' ' + e.why : '')).join(', ') + '; ' + d.length + ' pieces' + (d.length ? ', the last ' + rel(d[d.length - 1].t) : '')); });
      // Asked of the database by her phone's sign-in, past the listener and past the database's client: is the answer there for her?
      const rest = await P.evaluate((url) => { const t0 = Date.now(); return window.LL.auth.currentUser.getIdToken().then((tok) => fetch(url, { headers: { authorization: 'Bearer ' + tok } }))
        .then((r) => r.json().then((j) => ({ status: r.status, to: (((((j.fields || {}).rollout || {}).mapValue || {}).fields || {}).homeAnswer || {}).stringValue || null, ms: Date.now() - t0 })), (e) => ({ failed: String(e && e.message).slice(0, 80), ms: Date.now() - t0 })); }, DOCS + 'config/app').catch((e) => ({ threw: String(e && e.message).slice(0, 120) }));
      const hers = await P.evaluate(() => ({ online: navigator.onLine, seen: document.visibilityState, kept: window.LL.fsPersist })).catch(() => null);
      console.log('         asked of the database by her own sign-in, past the listener: ' + JSON.stringify(rest) + '; her page: ' + JSON.stringify(hers));
      const late = await shows(P, bar, 70000), t2 = await trail(P);
      console.log('         70 s more: ' + (late ? 'it came by itself. ' : 'it did not come. ') + t2.line);
      if (!late) console.log('         and asked through the database\'s client: ' + JSON.stringify(await ask(P, 'read').catch((e) => String(e && e.message).slice(0, 80))));
    };
    // Asked of the database by the app's own client, so the answer is the rules'. A refusal comes back by its code.
    const ask = (P, what) => P.evaluate((what) => { const c = window.LL.db.collection('config');
      const p = what === 'read' ? c.doc('app').get({ source: 'server' }).then(() => 'read') : what === 'write' ? c.doc('app').set({ rollout: { homeAnswer: 'all' } }).then(() => 'written') : c.get({ source: 'server' }).then(() => 'listed');
      return Promise.race([p.catch((e) => 'refused:' + (e && e.code)), new Promise((r) => setTimeout(() => r('no answer'), 10000))]); }, what);

    const HH = 'hh-' + tag, F = {};
    for (const w of ['mia', 'dan']) {
      F[w + 'Mail'] = `${w}.${tag}@wayback.test`;
      const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`,
        { method: 'POST', headers: ADMIN, body: JSON.stringify({ email: F[w + 'Mail'], password: PW, emailVerified: true }) }).then((r) => r.json());
      F[w] = made.localId; await write('users/' + F[w], { householdId: HH });
    }
    await write('households/' + HH, { ownerId: F.mia, members: { [F.mia]: 'owner', [F.dan]: 'caregiver' }, memberInfo: { [F.mia]: { name: 'Mia', relationship: 'Mother', role: 'owner' }, [F.dan]: { name: 'Dan', relationship: 'Father', role: 'caregiver' } },
      app: { babies: [{ id: 'b1', name: 'Bo', birth: Date.now() - 96 * DAY, color: '#C9A27E', country: 'us', routines: [], allergies: [] }] } });
    await turn(null);

    console.log('\nR  the rules');
    const out = await page();
    const r0 = await ask(out, 'read');
    ok('R signed out, config/app is not read', r0 === 'refused:permission-denied', r0); await out.browserContext().close();
    const dan = await open(F.danMail);
    ok('(Dan is signed in, on his own phone)', dan.__ok);
    const r = { read: await ask(dan, 'read'), write: await ask(dan, 'write'), list: await ask(dan, 'list') };
    ok('R a signed-in phone may read config/app', r.read === 'read', r);
    ok('R no phone may write it, nor list what else is there', r.write === 'refused:permission-denied' && r.list === 'refused:permission-denied', r);
    await dan.browserContext().close();

    console.log('\nA  a phone that is open when the switch is turned');
    let P = await open(F.miaMail); const ctx = P.browserContext();
    const first = await looks(P), atParse = await P.evaluate(() => window.__atParse);
    ok('(A she is on Today with its bar, as the code has it; her phone had no answer of its own yet)', P.__ok && !!(await shows(P, NEW, 20000)) && (await looks(P)).today && atParse === true, { first, atParse });
    await P.evaluate(() => { window.__same = 1; });
    await turn('off');
    let a = (await shows(P, OLD, 20000)) && await looks(P) || await looks(P);
    ok('A the switch is turned: her open phone draws the bar from before, with the gear and without Today, and was not opened again', a.bar === OLD && a.gear && !a.today && a.same === 1, a);
    ok('A and it keeps the answer for its next open', /"homeAnswer":"off"/.test(a.kept || ''), a.kept);
    if (!inCopy) { console.log('       ' + (await trail(P)).line); if (a.bar !== OLD) await why(P, OLD); }

    console.log('\nC  no connection, then connected again');
    /* The database's own offline state, as it is in when the connection is lost: blocked requests alone would leave the
       channel that is already open, and the server's word would still arrive on it. */
    P.__down = true; await P.evaluate(() => { window.__netDown = true; window.dispatchEvent(new Event('offline')); return window.LL.db.disableNetwork(); });
    await turn(null); await sleep(4000);
    const c = await looks(P);
    ok('C with no connection it keeps what it had while the switch is turned back', c.bar === OLD && c.on === false && c.same === 1, c);
    P.__down = false; await P.evaluate(() => { window.__netDown = false; window.dispatchEvent(new Event('online')); return window.LL.db.enableNetwork(); });
    const c2 = (await shows(P, NEW, 60000)) && await looks(P) || await looks(P);
    ok('C connected again, it follows: Today and its bar, and nothing kept', c2.bar === NEW && c2.today && !c2.kept && c2.same === 1, c2);

    console.log('\nB  opened again with the database out of reach');
    await turn('off');
    ok('(B the switch is turned once more, and her phone has the answer)', !!(await shows(P, OLD, 20000)) && /"homeAnswer":"off"/.test((await looks(P)).kept || ''), await looks(P));
    if (!inCopy) { console.log('       ' + (await trail(P)).line); if ((await looks(P)).bar !== OLD) await why(P, OLD); }
    await sleep(1500); // what it kept is on the phone's disk
    await P.close();
    P = await page(ctx, true);
    const b0 = await P.evaluate(() => window.__atParse);
    ok('B opened again with the database out of reach: the page has the answer before any of the database\'s code has run', b0 === false, b0);
    if (!(await until(() => P.evaluate(() => !!window.LL.auth.currentUser), 5000))) await signIn(P, F.miaMail);
    const up = await booted(P), b = await looks(P);
    ok('B and it draws the Home from before, every request to the database refused', up && b.bar === OLD && b.gear && !b.today && P.__refused > 0, { up, b, refused: P.__refused });
    await ctx.close();

    console.log('\nD  a phone that signs in after the switch was turned');
    const D = await open(F.danMail);
    const d = (await shows(D, OLD, 30000)) && await looks(D) || await looks(D);
    ok('D it ends on the Home from before', D.__ok && d.bar === OLD && d.gear && !d.today, d);
    await D.browserContext().close();
    await turn(null);
  };

  try {
    await run('base');
    if (SELF_TEST) {
      console.log('\nbroken copies: each must turn its own rows red');
      const cut = (src, a, b) => { if (src.split(a).length !== 2) throw new Error('not found once: ' + a.slice(0, 70)); return src.replace(a, () => b); };
      const LISTEN = '      ensureConfigListener(); // runs beside the household read, never in front of it\n';
      const KEEP = "  if(!fromCache){ try{ if(raw) localStorage.setItem(CONFIG_KEY, JSON.stringify(raw)); else localStorage.removeItem(CONFIG_KEY); }catch(e){} }\n";
      const MAY = 'match /config/{doc} {\n      allow get: if request.auth != null;';
      const COPIES = [
        ['the phone never listens for the switch', { store: cut(STORE, LISTEN, '') }, null, ['A the switch is turned', 'D it ends on the Home from before']],
        ['the phone does not keep the answer', { page: cut(PAGE, KEEP, '') }, null, ['A and it keeps the answer', 'B opened again with the database out of reach: the page has the answer']],
        ['the rules refuse a signed-in phone', null, cut(RULES, MAY, 'match /config/{doc} {\n      allow get: if false;'), ['R a signed-in phone may read config/app', 'A the switch is turned']],
      ];
      for (let i = 0; i < COPIES.length; i++) {
        const [what, copy, rules, want] = COPIES[i], p0 = pass, f0 = fail;
        console.log('\ncopy: ' + what);
        if (rules) await setRules(rules);
        red = []; inCopy = true;
        try { await run('m' + i, copy); } catch (e) { console.log('     |  (threw: ' + String(e && e.message).slice(0, 200) + ')'); }
        inCopy = false; pass = p0; fail = f0;
        if (rules) await setRules(RULES);
        ok(`"${what}" turns its rows red`, want.every((w) => red.some((x) => x.startsWith(w))), { want, red });
      }
    }
  } catch (e) { ok('the run finished without throwing', false, String(e && e.stack).slice(0, 500)); }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'HOME-WAY-BACK: FAIL' : 'HOME-WAY-BACK: PASS'));
  process.exit(fail ? 1 : 0);
})();
