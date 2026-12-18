/* The Paddle webhook's write, seen by the family: the REAL app on two phones against the REAL rules, Paddle plan PR2.
 *
 * workers/pro-billing/worker-paddle.js runs inside workerd (the repo's pinned Miniflare, offline) and writes to a REAL
 * Firestore (the emulator), as test/paddle-webhook-emulator.test.js has it, with Paddle's API the in-memory fake
 * (test/helpers/paddle-fake.js). The app is this tree's, served by its own tools/serve.js, and runs in Chrome on two
 * phones (one browser context each, 390 px): the owner, and a caregiver in her family, each signed in through the
 * Auth emulator and reading the household under this tree's firestore.rules. Nothing is called beyond loopback.
 *
 * The Worker's service account names a sandbox project (envCheck refuses any other), and the app's SDK names its own,
 * so the Worker's Firestore requests are handed to the emulator under the app's project id and its answers handed
 * back under the Worker's (one name swapped both ways; nothing else is touched).
 *
 * PRO_SELLING is false in code until the founder's go-live. It is switched on here only in the pages this test opens:
 * each phone's index.html request is answered with the served file with that one line changed, and A0 holds the
 * served file to the tree's bytes. Nothing in the tree changes. The Worker's checkout record is seeded as the pay
 * page will write it; the checkout itself is not driven here.
 *
 *   A0 the static server serves this tree's app byte for byte; the owner boots into a family of her own, and the
 *      caregiver into the same family on her own phone.
 *   A1 before any plan: neither phone is the iPhone app path, cubby-pro-dev is not set, selling is on in both pages,
 *      isPro() is false on both, and Album > Memories > "Then vs Now" reads exactly "Then vs Now Side by side · 1 free".
 *   L  one subscription's life. A2 the trial binds: Pro turns on on both phones with no reload. A3 the card's words,
 *      exactly "Then vs Now Side by side" on both. A4 the trial converts and A5 a cancel is scheduled for the period's
 *      end: Pro is kept, read only once both phones hold the Worker's latest write. A6 the normal end (the canceled
 *      update): Pro is off live on both and the card counts its free try again.
 *   R  a paid plan, then a full refund: A7 on again, A8 off live on both.
 *   G  the app's 3-day grace for a renewal whose update is late: A9 a plan whose period ends on a pinned day (the 15th,
 *      10:00 UTC, two months on) is on; then each phone is reloaded with its clock pinned (evaluateOnNewDocument, the
 *      day and the hour, never only the hour): A10 two and a half days late (the 17th, 22:00 UTC) Pro is still on and
 *      the card says so; A11 three and a half days late (the 18th, 22:00 UTC) it is off and the card counts again.
 *   A12 no page error on either phone. Z every delivery answered 200, nothing refused, no socket beyond loopback, and no
 *      checkout or portal route string in this file (the rule for every file PR2 adds), with its companion.
 *   Every "kept" row reads isPro() only after both phones hold the household's latest pro.updatedAt, so a check that
 *   reads the old state cannot pass (AM8 below is that staging).
 *
 *   node test/paddle-app-emulator.test.js              starts the Firestore and Auth emulators (FS_PORT, AUTH_PORT,
 *                                                      HUB_PORT, LOG_PORT, WS_PORT; WEB_PORT is workerd's and
 *                                                      STATIC_PORT the app's server), then runs
 *   node test/paddle-app-emulator.test.js --self-test  then each break below, in a temp copy of the Worker's modules
 *                                                      or of the app, must turn its named rows red
 *   PADDLE_APP_FROM=<dir>   grade <dir>/workers instead (a directory holding workers/pro-billing/...)
 *   PADDLE_APP_TREE=<dir>   serve <dir>/app with <dir>/tools/serve.js instead (a temp tree runs its own copy)
 *   PADDLE_APP_ONLY=L,G     only these sections (the self-test's children); PADDLE_APP_JOBS children at a time (3)
 *   PADDLE_APP_MUT=AM1,M6   --self-test runs only these breaks (a quick look; the gate runs them all)
 */
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const nodeCrypto = require('crypto');
const { execFileSync, spawn, spawnSync } = require('child_process');
const { pathToFileURL } = require('url');
const { createPaddleFake } = require('./helpers/paddle-fake.js');

const ROOT = path.join(__dirname, '..');
const SELF = process.argv.includes('--self-test');
const FROM = process.env.PADDLE_APP_FROM ? path.resolve(process.env.PADDLE_APP_FROM) : ROOT;
const TREE = process.env.PADDLE_APP_TREE ? path.resolve(process.env.PADDLE_APP_TREE) : ROOT;
const ONLY = (process.env.PADDLE_APP_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
const runs = (s) => !ONLY.length || ONLY.includes(s);
const JOBS = Math.max(1, Number(process.env.PADDLE_APP_JOBS) || 3);
const PROJECT = 'demo-cubby';            // the Worker's service account: a sandbox project, as envCheck requires
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const BASE = 'https://pay.little-cubby.com';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DAY = 86400000;
const cleanEnv = () => { const e = Object.assign({}, process.env); for (const k of Object.keys(e)) if (/^GIT_/.test(k)) delete e[k]; return e; };
/* n distinct free ports from the runner's own picker (EMU_PORT_RANGE holds here too). */
function freePorts(n) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'gates.js'), '--free-ports=' + n], { cwd: ROOT, env: cleanEnv(), encoding: 'utf8', timeout: 30000 });
  const got = String(r.stdout || '').trim().split(/\s+/).map(Number);
  if (r.status !== 0 || got.length !== n || !got.every((p) => p > 0)) throw new Error('no free ports from tools/gates.js: ' + (r.stdout || '') + (r.stderr || ''));
  return got;
}

/* ---------- with no emulator running, start Firestore and Auth and run inside them ---------- */
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const names = ['FS_PORT', 'AUTH_PORT', 'HUB_PORT', 'LOG_PORT', 'WS_PORT'];
  const ports = {};
  try {
    const need = names.filter((n) => !Number(process.env[n]));
    const got = need.length ? freePorts(need.length) : [];
    need.forEach((n, i) => { ports[n] = got[i]; });
  } catch (e) { console.log('  FAIL ' + e.message); console.log('PADDLE-APP-EMU: FAIL'); process.exit(1); }
  for (const n of names) if (!ports[n]) ports[n] = Number(process.env[n]);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-paddle-app-'));
  fs.copyFileSync(path.join(ROOT, 'firestore.rules'), path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: { firestore: { port: ports.FS_PORT, websocketPort: ports.WS_PORT }, auth: { port: ports.AUTH_PORT }, hub: { port: ports.HUB_PORT },
      logging: { port: ports.LOG_PORT }, ui: { enabled: false } },
  }));
  const firebaseBin = process.env.FIREBASE_BIN || path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign(cleanEnv(), { PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(firebaseBin, ['emulators:exec', '--only', 'firestore,auth', '--project', PROJECT, '--config', path.join(scratch, 'firebase.json'),
      'node ' + JSON.stringify(__filename) + (SELF ? ' --self-test' : '')], { cwd: scratch, env, stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  fs.rmSync(scratch, { recursive: true, force: true });
  return;
}

let pass = 0, fail = 0;
const ok = (n, what, c, x) => { if (c) { pass++; console.log('  ok   ' + n + ' ' + what); } else { fail++; console.log('  FAIL ' + n + ' ' + what + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 600) : '')); } return !!c; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STARTED = Date.now();
const FSE = process.env.FIRESTORE_EMULATOR_HOST, AUE = process.env.FIREBASE_AUTH_EMULATOR_HOST || '';
const FS_PORT = Number(FSE.split(':').pop()), AUTH_PORT = Number(AUE.split(':').pop());
const DOCS = 'http://' + FSE + '/v1/projects/' + PAGE_PROJECT + '/databases/(default)/documents';
const OWNER = { authorization: 'Bearer owner' };
/* The route matcher test/paddle-webhook-emulator.test.js runs on the files PR2 adds (Z6 there), run here on this one. */
const ROUTE = /\/(?:checkout|portal)(?![-\w])/;

/* ---------- Firestore, straight to the emulator under the app's project (the test's own reads and seeds) ---------- */
function dec(v) {
  if (!v || typeof v !== 'object') return undefined;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(dec);
  if ('mapValue' in v) return decF(v.mapValue.fields);
  return undefined;
}
const decF = (f) => { const o = {}; for (const [k, v] of Object.entries(f || {})) o[k] = dec(v); return o; };
function enc(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (typeof x === 'string') return { stringValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(enc) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(x).map(([k, v]) => [k, enc(v)])) } };
}
async function fsReq(method, rel, body) {
  const r = await fetch(DOCS + rel, { method, headers: Object.assign({ 'content-type': 'application/json' }, OWNER), body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch (e) { j = null; }
  return { status: r.status, j, text };
}
async function getDoc(rel) {
  const r = await fsReq('GET', '/' + rel);
  if (r.status === 404) return null;
  if (r.status !== 200) throw new Error('read ' + rel + ': ' + r.status + ' ' + r.text.slice(0, 200));
  return { f: decF(r.j.fields), updateTime: r.j.updateTime, createTime: r.j.createTime };
}
/* Top-level fields set as the server (a whole field each: read, merge, write). */
async function patch(rel, obj) {
  const mask = Object.keys(obj).map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
  const r = await fsReq('PATCH', '/' + rel + '?' + mask, { fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, enc(v)])) });
  return r.status === 200;
}
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  /* A page that opens again while it is read (the G reloads) destroys the read's context: that is "not yet". */
  const NAVIGATED = /Execution context was destroyed|Cannot find context with specified id|Inspected target navigated or closed/;
  while (Date.now() < stop) {
    try { v = await fn(); } catch (e) { if (!NAVIGATED.test(String(e && e.message))) throw e; v = null; }
    if (v) return v;
    await sleep(150);
  }
  return v;
}

/* The page clock, pinned before boot: the instant given, then running on from it. Day and hour both. */
function pinClock(at) {
  const R = Date, shift = at - R.now();
  function D(...a) { if (!new.target) return new R(R.now() + shift).toString(); return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
  D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
  window.Date = D;
}

/* Each break, in a temp copy: [id, what, { worker: [file under workers/, edits], app: [file under the tree, edits] }, sections, rows]. */
const STORE_LINE = 'window.LL.pro = d.pro || null;';
const GRACE_LINE = 'return !p.until || (+p.until + 3*86400000) > now();';
const ACTIVE_LINE = 'if(!p || !p.active) return false;';
const ENDING_BREAK = ['pro-billing/paddle-core.js', [['const active = entitled(best) && until > now;', 'const active = entitled(best) && until > now && best.ending !== true;']]];
const MUTANTS = [
  ['M6', 'store-firebase.js does not set LL.pro from the household', { app: ['app/store-firebase.js', [[STORE_LINE, 'window.LL.pro = null;']]] }, 'L', ['A2']],
  ['M6b', 'isPro reads a field the Worker never writes (.activeNow)', { app: ['app/index.html', [[ACTIVE_LINE, 'if(!p || !p.activeNow) return false;']]] }, 'L', ['A2']],
  ['AM3', 'a family on Pro sees the card\'s Pro badge (proTag swapped)', { app: ['app/index.html', [["function proTag(k){ return isPro()?'':", "function proTag(k){ return isPro()?' · Pro ✨':"]]] }, 'L', ['A3']],
  ['AM9', 'isPro ignores pro.active (only the date is read)', { app: ['app/index.html', [[ACTIVE_LINE, 'if(!p) return false;']]] }, 'L,R', ['A6', 'A8']],
  ['AW2', 'a converted trial is not entitled (the Worker)', { worker: ['pro-billing/paddle-core.js', [["return s.status === 'active' || (s.status === 'trialing' && s.trialOk === true)",
    "return (s.status === 'active' && s.trialOk !== true) || (s.status === 'trialing' && s.trialOk === true)"]]] }, 'L', ['A4']],
  ['AW1', 'a cancel scheduled for the period end ends Pro at once (the Worker)', { worker: ENDING_BREAK }, 'L', ['A5']],
  ['AM8', 'the phones take the Worker\'s write 2.5 s late and a scheduled cancel ends Pro at once (a check that reads the old state would pass)',
    { worker: ENDING_BREAK, app: ['app/store-firebase.js', [[STORE_LINE, 'setTimeout(function(){ window.LL.pro = d.pro || null; }, 2500);']]] }, 'L', ['A5']],
  ['AM1', 'the app gives no grace to a late renewal', { app: ['app/index.html', [[GRACE_LINE, 'return !p.until || (+p.until) > now();']]] }, 'G', ['A10']],
  ['AM2', 'the app\'s grace is seven days, not three', { app: ['app/index.html', [[GRACE_LINE, 'return !p.until || (+p.until + 7*86400000) > now();']]] }, 'G', ['A11']],
  ['M7', 'the 3-day grace check is removed from isPro', { app: ['app/index.html', [[GRACE_LINE, 'return true;']]] }, 'G', ['A11']],
];

(async () => {
  const helper = await import(pathToFileURL(path.join(ROOT, 'workers', 'pro-billing', 'dev', 'paddle-miniflare.mjs')).href);
  const sockets = helper.guardSockets();
  let WEB_PORT = Number(process.env.WEB_PORT), STATIC_PORT = Number(process.env.STATIC_PORT);
  if (!WEB_PORT || !STATIC_PORT) { const p = freePorts(2); WEB_PORT = WEB_PORT || p[0]; STATIC_PORT = STATIC_PORT || p[1]; }

  /* ---------- fakes, made now ---------- */
  const SECRET = nodeCrypto.randomBytes(24).toString('hex');
  const API_KEY = 'pdl_sdbx_apikey_' + 'fake' + nodeCrypto.randomBytes(6).toString('hex');
  const { privateKey } = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const SA = { type: 'service_account', project_id: PROJECT, private_key_id: 'fake', client_email: 'billing@demo-cubby.iam.gserviceaccount.com', private_key: privateKey };
  const fake = createPaddleFake({ key: API_KEY });
  const PRICE = { monthly: { trial: fake.id('pri'), noTrial: fake.id('pri') }, annual: { trial: fake.id('pri'), noTrial: fake.id('pri') } };
  const VARS = { PADDLE_ENV: 'sandbox', PADDLE_PRICES: JSON.stringify(PRICE), DISCOUNT_IDS: fake.id('dsc') };
  const RUN = nodeCrypto.randomBytes(3).toString('hex');
  const PW = 'pw-' + nodeCrypto.randomBytes(8).toString('hex');

  /* ---------- the Worker's outbound: the token fake, Paddle's fake, and Firestore under the app's project ---------- */
  const FROM_NS = 'projects/' + PROJECT + '/databases/', TO_NS = 'projects/' + PAGE_PROJECT + '/databases/';
  const issued = new Set();
  let badAuth = 0;
  const outbound = {
    'sandbox-api.paddle.com': fake.handler,
    'oauth2.googleapis.com': async (req) => {
      const body = await req.text();
      if (req.method !== 'POST' || new URL(req.url).pathname !== '/token' || !/assertion=[\w-]+\.[\w-]+\.[\w-]+/.test(body)) return new Response('{"error":"invalid_grant"}', { status: 400 });
      const t = 'fake-access-' + nodeCrypto.randomBytes(6).toString('hex');
      issued.add(t);
      return new Response(JSON.stringify({ access_token: t, expires_in: 3600, token_type: 'Bearer' }), { headers: { 'content-type': 'application/json' } });
    },
    'firestore.googleapis.com': async (req) => {
      const u = new URL(req.url);
      if (!issued.has(String(req.headers.get('authorization') || '').replace(/^Bearer /, ''))) badAuth++;
      const body = req.method === 'GET' ? undefined : (await req.text()).split(FROM_NS).join(TO_NS);
      const r = await fetch('http://' + FSE + u.pathname.split(FROM_NS).join(TO_NS) + u.search, { method: req.method, headers: Object.assign({ 'content-type': 'application/json' }, OWNER), body });
      return new Response((await r.text()).split(TO_NS).join(FROM_NS), { status: r.status, headers: { 'content-type': 'application/json' } });
    },
  };
  const SECRETS = { PADDLE_WEBHOOK_SECRET: SECRET, PADDLE_API_KEY: API_KEY, FIREBASE_SA_KEY: JSON.stringify(SA) };

  let w = null, svc = null, browser = null;
  const all = [], errs = [];
  try {
    w = await helper.startPayWorker({ from: FROM, vars: VARS, secrets: SECRETS, outbound, port: WEB_PORT });
    console.log('\npaddle-app-emu: ' + path.relative(ROOT, path.join(FROM, 'workers', 'pro-billing', 'worker-paddle.js')) + ' on Miniflare ' + w.miniflare
      + ', the app from ' + (TREE === ROOT ? 'this tree' : TREE) + ', Firestore ' + FSE + ' and Auth ' + AUE + (ONLY.length ? ', sections ' + ONLY.join(',') : ''));
    const signed = (type, data) => {
      const { body } = fake.event(type, data);
      return { method: 'POST', headers: { 'content-type': 'application/json', 'paddle-signature': fake.sign(SECRET, Math.floor(Date.now() / 1000), body) }, body };
    };
    async function deliver(row, type, data) { const r = await w.call(BASE + '/webhook', signed(type, data)); r.row = row; all.push(r); return r; }

    /* ---------- the app, served by its tree's own serve.js; selling on only in this test's pages ---------- */
    svc = spawn(process.execPath, [path.join(TREE, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign(cleanEnv(), { PORT: String(STATIC_PORT) }) });
    const ORIGIN = 'http://localhost:' + STATIC_PORT;
    const fetchText = (p) => fetch(ORIGIN + p).then((r) => (r.status === 200 ? r.text() : null)).catch(() => null);
    for (let i = 0; i < 60 && (await fetchText('/app/')) === null; i++) await sleep(250);
    const treeIndex = fs.readFileSync(path.join(TREE, 'app', 'index.html'), 'utf8');
    ok('A0', '(the static server on ' + STATIC_PORT + ' serves this tree\'s store-firebase.js and index.html, byte for byte)',
      (await fetchText('/app/store-firebase.js')) === fs.readFileSync(path.join(TREE, 'app', 'store-firebase.js'), 'utf8') && (await fetchText('/app/index.html')) === treeIndex);
    const OFF = 'const PRO_SELLING = false;', ON = 'const PRO_SELLING = true;';
    /* The served page with selling on: the one line changed, or the page as served when the tree already sells. */
    const selling = (t) => (t.split(OFF).length === 2 ? t.replace(OFF, ON) : t.split(ON).length === 2 ? t : null);
    const pages = [];   // every index.html this test's pages were given: { label, served, given }
    ok('A0', '(the tree\'s index.html names PRO_SELLING once, so the page\'s copy differs from it in that one line at most)', selling(treeIndex) !== null);

    const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
    const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
    /* LocalNetworkAccessChecks off, as test/mhealth-read-first-emulator.test.js has it: a document answered from
       interception (selling on, above) has no address of its own, so Chrome would refuse its requests to the
       emulators on localhost. Chrome still resolves no host but localhost. */
    browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
      args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
    const appUrl = () => ORIGIN + '/app/?fsemu=' + FS_PORT + '&authemu=' + AUTH_PORT;
    const openPhone = async (label) => {
      const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errs.push(label + ': ' + e.message));
      page.on('requestfailed', (rq) => { if (process.env.PADDLE_APP_DEBUG) console.log('  (debug) ' + label + ' request failed: ' + rq.method() + ' ' + rq.url().slice(0, 120) + ' ' + ((rq.failure() || {}).errorText || '')); });
      await page.setBypassServiceWorker(true);   // every load is the served page, never a cached one
      await page.setRequestInterception(true);
      page.on('request', (rq) => {
        const u = new URL(rq.url());
        if (rq.resourceType() === 'document' && u.origin === ORIGIN && (u.pathname === '/app/' || u.pathname === '/app/index.html')) {
          fetchText(u.pathname).then((t) => {
            const given = t === null ? null : selling(t);
            pages.push({ label, served: t, given });
            if (given === null) return rq.respond({ status: 500, contentType: 'text/plain', body: 'the served index.html could not be switched to selling' });
            return rq.respond({ status: 200, contentType: 'text/html', body: given });
          });
          return;
        }
        rq.continue();
      });
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
      await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
      return page;
    };
    const AUTH_PROJECT = process.env.GCLOUD_PROJECT || PROJECT;
    const makeAccount = async (email) => {
      const made = await fetch('http://' + AUE + '/identitytoolkit.googleapis.com/v1/projects/' + AUTH_PROJECT + '/accounts',
        { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, OWNER), body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
      if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
      return made.localId;
    };
    const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
    const hidOf = async (uid) => (F(await getDoc('users/' + uid)).householdId || null);   // the server's word, never the page's
    const F = (d) => (d ? d.f : {});
    const booted = async (page, uid, h, ms) => !!(await until(async () => {
      const on = await page.evaluate(() => ({ uid: window.LL && window.LL.auth && window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: (window.LL && window.LL.householdId) || null, door: !!document.getElementById('llAuthOv') }));
      return on.uid === uid && on.hid === h && !on.door;
    }, ms || 45000));

    /* ---------- the family ---------- */
    const ownerEmail = 'owner-' + RUN + '@paddleapp.test', careEmail = 'care-' + RUN + '@paddleapp.test';
    const ownerUid = await makeAccount(ownerEmail), careUid = await makeAccount(careEmail);
    const ownerPage = await openPhone('owner');
    await signIn(ownerPage, ownerEmail);
    const hid = await until(() => hidOf(ownerUid), 20000);
    ok('A0', 'the owner boots into a family of her own', !!hid && await booted(ownerPage, ownerUid, hid));
    /* a baby, so both phones boot to Home and Album (a family with none shows the stage picker) */
    await ownerPage.evaluate(() => {
      state.babies = [{ id: 'bpip', name: 'Pip', birth: Date.now() - 40 * 86400000, sex: 'M', routines: [], doctors: [], allergies: [] }];
      state.activeBabyId = 'bpip'; persist();
    });
    ok('A0', '(the baby reached the server)', !!(await until(async () => ((F(await getDoc('households/' + hid)).app || {}).babies || []).length === 1, 15000)));
    await ownerPage.evaluate(() => {
      const u = window.LL.auth.currentUser.uid;
      return window.LL.db.doc('households/' + window.LL.householdId).update({ ['memberInfo.' + u + '.setupDone']: true, ['memberInfo.' + u + '.name']: 'Olive' });
    });
    await sleep(3500);   // the bear claim (2 s after a snapshot) has written
    /* The caregiver put into the family as the server: members and memberInfo read, her key added to each as raw
       REST JSON (every other entry exactly as read), written under the updateTime read, again if the app wrote between. */
    const join = async () => {
      for (let i = 0; i < 5; i++) {
        const d = await fsReq('GET', '/households/' + hid);
        if (d.status !== 200) return false;
        const raw = (k) => ((d.j.fields[k] || {}).mapValue || {}).fields || {};
        const fields = { members: { mapValue: { fields: Object.assign({}, raw('members'), { [careUid]: enc('caregiver') }) } },
          memberInfo: { mapValue: { fields: Object.assign({}, raw('memberInfo'), { [careUid]: enc({ name: 'Cara Lind', relationship: 'Auntie', role: 'caregiver', setupDone: true }) }) } } };
        const c = await fsReq('POST', ':commit', { writes: [{ update: { name: d.j.name, fields }, updateMask: { fieldPaths: ['members', 'memberInfo'] }, currentDocument: { updateTime: d.j.updateTime } }] });
        if (c.status === 200) return true;
      }
      return false;
    };
    ok('A0', '(the caregiver is put into the family, as the server)', await join() && await patch('users/' + careUid, { householdId: hid }));
    const carePage = await openPhone('caregiver');
    await signIn(carePage, careEmail);
    ok('A0', 'the caregiver boots into the same family on her own phone', await booted(carePage, careUid, hid));
    const phones = [ownerPage, carePage];
    const uids = [ownerUid, careUid];

    const stateOf = (page) => page.evaluate(() => {
      let pro = null, hidden = null, dev = null, sells = null;
      try { pro = isPro(); } catch (e) { pro = 'threw ' + e.message; }
      try { hidden = proHidden(); } catch (e) { hidden = 'threw ' + e.message; }
      try { dev = localStorage.getItem('cubby-pro-dev'); } catch (e) {}
      try { sells = PRO_SELLING; } catch (e) { sells = 'threw ' + e.message; }
      const p = window.LL && window.LL.pro;
      return { pro, hidden, dev, sells, active: p ? p.active : null, until: p ? p.until : null, updatedAt: p ? p.updatedAt : null,
        sameDocument: window.__paddleAppDoc === true, clock: Date.now() };
    });
    /* Both phones hold the household's LATEST pro (its updatedAt, read from the server), so what isPro() says next is
       about that write and never the one before it. */
    const synced = async (ms) => {
      const want = (F(await getDoc('households/' + hid)).pro || {}).updatedAt;
      const s = await until(async () => { const x = await Promise.all(phones.map(stateOf)); return x.every((y) => y.updatedAt === want) ? x : null; }, ms || 15000);
      return { ok: typeof want === 'number' && want > 0 && !!s, want, s: s || await Promise.all(phones.map(stateOf)) };
    };
    const holds = async (id, what, want, reloaded) => {
      const y = await synced();
      ok(id, '(both phones hold the Worker\'s latest write before it is read)', y.ok, { want: y.want, got: y.s.map((x) => x.updatedAt) });
      ok(id, what, y.ok && y.s.every((x) => x.pro === want && (reloaded || x.sameDocument)), y.s);
    };
    /* The Then vs Now card in Album > Memories, as a person reads it: its words. */
    const surface = (page) => page.evaluate(() => {
      const c = Array.from(document.querySelectorAll('.mem-card')).find((x) => /Then vs Now/.test(x.innerText));
      if (c) return c.innerText.replace(/\s+/g, ' ').trim();
      const sc = document.getElementById('scroll');
      return '[no card] view=' + (typeof view === 'string' ? view : '?') + ' tab=' + (typeof albumTab === 'string' ? albumTab : '?') + ' text=' + ((sc && sc.innerText) || document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 200);
    });
    const CARD_FREE = 'Then vs Now Side by side · 1 free', CARD_PRO = 'Then vs Now Side by side';
    const cardReads = async (id, wantFree) => {
      const s = await Promise.all(phones.map(async (page) => { let t = null; const got = await until(async () => { t = await surface(page); return t === (wantFree ? CARD_FREE : CARD_PRO); }, 10000); return { ok: !!got, t }; }));
      ok(id, 'the card reads exactly "' + (wantFree ? CARD_FREE : CARD_PRO) + '" on both phones', s.every((x) => x.ok), s.map((x) => x.t));
    };
    const toMemories = (page) => page.evaluate(() => { albumTab = 'memories'; go('album'); });

    for (const p of phones) await p.evaluate(() => { window.__paddleAppDoc = true; });
    for (const p of phones) await toMemories(p);
    await sleep(4000);   // every listener has had its first answer and the avatar claim has written
    const a1 = await Promise.all(phones.map(stateOf));
    ok('A1', 'neither phone is the iPhone app path and cubby-pro-dev is not set (or isPro() would mean nothing)', a1.every((x) => x.hidden === false && x.dev === null), a1);
    ok('A1', 'selling is on in both pages, and each was given the served index.html with that one line changed at most',
      a1.every((x) => x.sells === true) && pages.length >= 2 && pages.every((x) => x.served === treeIndex && x.given === selling(treeIndex)), { sells: a1.map((x) => x.sells), pages: pages.length });
    ok('A1', 'before any plan isPro() is false on the owner\'s phone and on the caregiver\'s', a1.every((x) => x.pro === false), a1);
    await cardReads('A1', true);

    /* ---------- the Worker's checkout record, as the pay page writes it, and a subscription bound from it ---------- */
    const createTime = (await getDoc('households/' + hid)).createTime;
    async function bindNew(row, o) {
      const txn = fake.id('txn'), customer = fake.id('ctm'), at = Date.now();
      const price = o.trial ? PRICE.monthly.trial : PRICE.monthly.noTrial;
      await patch('billingCheckouts/' + txn, { hid, hidCreateTime: createTime, uid: ownerUid, plan: 'monthly', priceId: price, trial: o.trial, customerId: customer, at, pendingAt: at });
      const s = fake.sub({ status: o.trial ? 'trialing' : 'active', customer, price, txn });
      if (o.ends) { s.current_billing_period = { starts_at: fake.at(o.ends - 30 * DAY), ends_at: fake.at(o.ends) }; s.next_billed_at = fake.at(o.ends); }
      fake.put(s);
      const r = await deliver(row, 'subscription.created', fake.created(s.id));
      return { id: s.id, r };
    }
    const proNow = async () => F(await getDoc('households/' + hid)).pro || {};
    const okd = (r) => r.status === 200 && r.text === 'ok';

    /* ==================== L. one subscription's life ==================== */
    if (runs('L')) {
      console.log('\nL. a trial binds, converts, is cancelled for the period end, and ends');
      const b = await bindNew('A2', { trial: true });
      const p2 = await proNow();
      ok('A2', '(the trial binds: 200 ok, and the household holds pro active, trialing, this subscription)', okd(b.r) && p2.active === true && p2.status === 'trialing' && p2.subId === b.id, { status: b.r.status, text: b.r.text, p2 });
      await holds('A2', 'with no reload, isPro() turns true on the owner\'s phone and on the caregiver\'s (one plan covers the family)', true);
      await cardReads('A3', false);

      fake.change(b.id, { status: 'active', first_billed_at: fake.stamp() });
      const r4 = await deliver('A4', 'subscription.updated', fake.get(b.id));
      const p4 = await proNow();
      ok('A4', '(the trial converts: 200 ok, active, until moved on to the first paid period\'s end)', okd(r4) && p4.active === true && p4.status === 'active' && p4.until === Date.parse(fake.get(b.id).current_billing_period.ends_at) && p4.until > p2.until, { p4, was: p2.until });
      await holds('A4', 'after the conversion both phones are still Pro', true);

      const end5 = fake.get(b.id).current_billing_period.ends_at;
      fake.change(b.id, { scheduled_change: { action: 'cancel', effective_at: end5, resume_at: null } });
      const r5 = await deliver('A5', 'subscription.updated', fake.get(b.id));
      const p5 = await proNow();
      ok('A5', '(a cancel scheduled for the period end: 200 ok, ending, still active until then)', okd(r5) && p5.active === true && p5.ending === true && p5.until === Date.parse(end5), p5);
      await holds('A5', 'both phones are still Pro after she cancels for the period end', true);

      fake.change(b.id, { status: 'canceled', canceled_at: fake.stamp(), scheduled_change: null, next_billed_at: null, current_billing_period: null });
      const r6 = await deliver('A6', 'subscription.canceled', fake.get(b.id));
      const p6 = await proNow();
      ok('A6', '(the period ends and the canceled update arrives: 200 ok, pro.active false, status canceled)', okd(r6) && p6.active === false && p6.status === 'canceled' && p6.subId === b.id, p6);
      await holds('A6', 'live, with no reload, isPro() is false on both phones', false);
      await cardReads('A6', true);
    }

    /* ==================== R. a paid plan, then a full refund ==================== */
    if (runs('R')) {
      console.log('\nR. a paid plan, then a full refund');
      const b = await bindNew('A7', { trial: false });
      const p7 = await proNow();
      ok('A7', '(a paid plan binds: 200 ok, active)', okd(b.r) && p7.active === true && p7.status === 'active' && p7.subId === b.id, p7);
      await holds('A7', 'both phones are Pro again, with no reload', true);
      await cardReads('A7', false);
      const r8 = await deliver('A8', 'adjustment.created', fake.adjustment({ sub: b.id }));
      const p8 = await proNow();
      ok('A8', '(an approved full refund: 200 ok, pro.active false, the subscription cancelled at Paddle)', okd(r8) && p8.active === false && p8.subId === b.id && fake.get(b.id).status === 'canceled', { p8, paddle: fake.get(b.id).status });
      await holds('A8', 'live, with no reload, isPro() is false on both phones', false);
      await cardReads('A8', true);
    }

    /* ==================== G. the app's 3-day grace ==================== */
    if (runs('G')) {
      console.log('\nG. a renewal whose update is late: the app\'s 3-day grace, on a pinned clock');
      const t = new Date();
      const ENDS = Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 2, 15, 10, 0, 0);   // the 15th, 10:00 UTC, two months on
      const b = await bindNew('A9', { trial: false, ends: ENDS });
      const p9 = await proNow();
      ok('A9', '(a paid plan whose period ends on the 15th at 10:00 UTC: 200 ok, active, until that instant)', okd(b.r) && p9.active === true && p9.until === ENDS && new Date(ENDS).getUTCDate() === 15, { p9, ENDS });
      await holds('A9', 'both phones are Pro, with no reload', true);
      const late = async (id, at, day, hour, want) => {
        for (let i = 0; i < phones.length; i++) {
          const page = phones[i];
          if (page.__pin) await page.removeScriptToEvaluateOnNewDocument(page.__pin.identifier);
          page.__pin = await page.evaluateOnNewDocument(pinClock, at);
          await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
          await until(() => page.evaluate(() => !!(window.LL && window.LL.auth)), 20000);
          ok(id, '(' + ['the owner', 'the caregiver'][i] + ' opens Cubby again and boots into the family)', await booted(page, uids[i], hid));
          await toMemories(page);
        }
        const c = await Promise.all(phones.map((page) => page.evaluate(() => { const d = new Date(); return { day: d.getUTCDate(), hour: d.getUTCHours(), now: Date.now() }; })));
        ok(id, '(both page clocks read the ' + day + 'th, in the ' + hour + ':00 UTC hour, running on from the pinned instant)', c.every((x) => x.day === day && x.hour === hour && x.now >= at && x.now - at < 30 * 60000), c);
        await holds(id, (want ? 'both phones still have Pro, ' : 'neither phone has Pro, ') + (at - ENDS) / 3600000 + ' hours after the period ended', want, true);
        await cardReads(id, !want);
      };
      await late('A10', ENDS + 2.5 * DAY, 17, 22, true);
      await late('A11', ENDS + 3.5 * DAY, 18, 22, false);
    }

    /* ==================== the whole run ==================== */
    ok('A12', 'no page error on either phone', errs.length === 0, errs.slice(0, 3));
    ok('Z1', 'every delivery (' + all.length + ') answered 200 ok', all.length > 0 && all.every(okd), all.filter((r) => !okd(r)).map((r) => r.row + ' ' + r.status + ' ' + r.text.slice(0, 60)));
    ok('Z1', 'nothing refused by workerd\'s outbound, no unexpected Paddle call, every Firestore request under an issued token', w.refused.length === 0 && fake.unexpected.length === 0 && badAuth === 0 && issued.size > 0, { refused: w.refused, unexpected: fake.unexpected, badAuth });
    ok('Z1', 'no socket beyond loopback was tried', sockets.length === 0, sockets);
    const own = fs.readFileSync(__filename, 'utf8');
    ok('Z2', 'no checkout or portal route string in this file', !ROUTE.test(own));
    ok('Z2', 'companion: a planted one, built by concatenation, is flagged by the same matcher', ROUTE.test('const u = base + "' + '/' + 'checkout' + '";') && !ROUTE.test('billingCheckouts/x'));
  } catch (e) {
    ok('Z0', 'the run finished', false, (e && e.stack) || String(e));
  } finally {
    if (browser) { try { await browser.close(); } catch (e) {} }
    if (svc) { try { svc.kill(); } catch (e) {} }
    if (w) await w.stop();
  }

  /* ==================== --self-test: each break must turn its rows red ==================== */
  if (SELF && !fail && !process.env.PADDLE_APP_FROM && !process.env.PADDLE_APP_TREE) {
    const t0 = Date.now();
    const graph = helper.modulesOf(path.join(ROOT, 'workers'), helper.ENTRY);
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-paddle-app-mut-'));
    const edit = (text, edits) => {
      for (const [from, to] of edits) {
        const n = text.split(from).length - 1;
        if (n !== 1) return { missing: from, n };
        text = text.replace(from, () => to);
      }
      return { text };
    };
    /* The Worker's module graph and wrangler.toml, one file edited. */
    const copyWorkers = (dir, file, edits) => {
      for (const [name, m] of Object.entries(graph)) { fs.mkdirSync(path.dirname(path.join(dir, 'workers', name)), { recursive: true }); fs.writeFileSync(path.join(dir, 'workers', name), m.contents); }
      fs.copyFileSync(path.join(ROOT, 'workers', 'pro-billing/wrangler.toml'), path.join(dir, 'workers', 'pro-billing/wrangler.toml'));
      const e = edit(fs.readFileSync(path.join(dir, 'workers', file), 'utf8'), edits);
      if (e.text !== undefined) fs.writeFileSync(path.join(dir, 'workers', file), e.text);
      return e;
    };
    /* A tree: its own copy of serve.js, and app/ made of links to this tree's files but the one edited copy. */
    const copyTree = (dir, rel, edits) => {
      fs.mkdirSync(path.join(dir, 'tools'), { recursive: true });
      fs.copyFileSync(path.join(ROOT, 'tools', 'serve.js'), path.join(dir, 'tools', 'serve.js'));
      fs.mkdirSync(path.join(dir, 'app'));
      for (const f of fs.readdirSync(path.join(ROOT, 'app'))) fs.symlinkSync(path.join(ROOT, 'app', f), path.join(dir, 'app', f));
      const e = edit(fs.readFileSync(path.join(ROOT, rel), 'utf8'), edits);
      if (e.text !== undefined) { fs.unlinkSync(path.join(dir, rel)); fs.writeFileSync(path.join(dir, rel), e.text); }
      return e;
    };
    const pick = (process.env.PADDLE_APP_MUT || '').split(',').map((x) => x.trim()).filter(Boolean);
    /* The control: an inert edit (a comment) in each kind of copy, every section, so a red below is the break's. */
    const jobs = [['control', 'an inert comment in a copy of the Worker\'s modules and of index.html', {
      worker: ['pro-billing/billing-store.js', [["/* The webhook's entry: { outcome, id }. A StoreError is 'busy'. */", '/* an inert comment */']]],
      app: ['app/index.html', [[ACTIVE_LINE, ACTIVE_LINE + ' /* an inert comment */']]] }, '', []]].concat(MUTANTS.filter((m) => !pick.length || pick.includes(m[0])));
    console.log('\nself-test: a control and ' + (jobs.length - 1) + ' breaks, each in temp copies, ' + JOBS + ' at a time');
    const lanePorts = freePorts(2 * JOBS);
    const results = new Map();
    let next = 0;
    const runChild = (env) => new Promise((resolve) => {
      const child = spawn(process.execPath, [__filename], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
      const killGroup = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { try { child.kill('SIGKILL'); } catch (e2) {} } };
      const timer = setTimeout(() => { out += '\n  FAIL timeout after 300 s\n'; killGroup(); }, 300000);
      child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, fails: out.split('\n').filter((l) => /^\s+FAIL /.test(l)) }); });
    });
    async function lane(k) {
      while (next < jobs.length) {
        const [id, what, br, only, rows] = jobs[next++];
        const dir = path.join(scratch, id);
        fs.mkdirSync(dir);
        const env = Object.assign(cleanEnv(), { WEB_PORT: String(lanePorts[2 * k]), STATIC_PORT: String(lanePorts[2 * k + 1]) });
        for (const v of ['PADDLE_APP_ONLY', 'PADDLE_APP_FROM', 'PADDLE_APP_TREE', 'PADDLE_APP_MUT']) delete env[v];
        if (only) env.PADDLE_APP_ONLY = only;
        let bad = null;
        if (br.worker) { const e = copyWorkers(path.join(dir, 'w'), br.worker[0], br.worker[1]); if (e.missing) bad = { file: br.worker[0], from: e.missing.slice(0, 100), found: e.n }; env.PADDLE_APP_FROM = path.join(dir, 'w'); }
        if (br.app && !bad) { const e = copyTree(path.join(dir, 't'), br.app[0], br.app[1]); if (e.missing) bad = { file: br.app[0], from: e.missing.slice(0, 100), found: e.n }; env.PADDLE_APP_TREE = path.join(dir, 't'); }
        results.set(id, bad ? { bad } : await runChild(env));
        fs.rmSync(dir, { recursive: true, force: true });
        const r = results.get(id);
        if (r.bad) { ok(id, 'the break "' + what + '" applies once', false, r.bad); continue; }
        if (id === 'control') { ok('self-test', 'control: ' + what + ' passes every section', r.code === 0 && r.fails.length === 0, { exit: r.code, fails: r.fails.slice(0, 3), tail: r.out.slice(-400) }); continue; }
        const red = rows.filter((row) => r.fails.some((l) => new RegExp('^\\s+FAIL ' + row + ' ').test(l)));
        const seen = [...new Set(r.fails.map((l) => (/^\s+FAIL (\S+)/.exec(l) || [])[1]))].join(',');
        ok(id, what + ': red on ' + rows.join(', ') + ' (red here: ' + (seen || 'nothing') + ')', r.code === 1 && red.length === rows.length, { exit: r.code, red, fails: r.fails.map((l) => l.trim().slice(0, 110)).slice(0, 4) });
      }
    }
    await Promise.all(Array.from({ length: Math.min(JOBS, jobs.length) }, (x, k) => lane(k)));
    fs.rmSync(scratch, { recursive: true, force: true });
    console.log('  (self-test took ' + Math.round((Date.now() - t0) / 1000) + ' s)');
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed (' + Math.round((Date.now() - STARTED) / 1000) + ' s)');
  console.log(fail ? 'PADDLE-APP-EMU: FAIL' : 'PADDLE-APP-EMU: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('  FAIL Z0 threw ' + (e && e.stack)); console.log('PADDLE-APP-EMU: FAIL'); process.exit(1); });
