/* The Pro trial, end to end and offline: checkout -> the Lemon Squeezy webhooks -> every phone in the family.
 * (docs ADR-001 item 7: "the trial path tested end to end against the billing Worker in test mode". The hosted
 * Lemon Squeezy checkout page itself stays a manual step; everything either side of it is here.)
 *
 * The REAL Worker (workers/pro-billing/worker-lemonsqueezy.js, its real fetch handler, run in Node) writes to a
 * REAL Firestore (the emulator, real rules for the app), and the REAL app client (app/store-firebase.js and the
 * Firebase SDK it ships) runs on two phones, one browser context each, both at 390px. Lemon Squeezy is never
 * called: its API is recorded and answered with fixed fakes, and every key and secret is made at run time.
 *
 *   J  the join. The owner asks /checkout for the trial and the request the Worker sends Lemon Squeezy is read
 *      back: its custom.hid is the owner's household, and it asks for the variant the Worker is configured with.
 *      Every webhook below carries exactly that echoed value as meta.custom_data.hid (never an id typed here), and
 *      the write it causes lands on that household and on no other (a bystander household is seeded beside it).
 *      The app's trial button asks for the plan whose variant was checked.
 *   W  the Worker half, Lemon Squeezy:
 *      W2 refusals (twice: before any plan exists, and again with a plan on): no X-Signature, a signature made
 *         with another secret, a body changed after signing, an empty secret in the Worker's env. Each answers
 *         400 and leaves the household document exactly as it was (the whole pro map and updateTime).
 *      W1 a signed subscription_created, on_trial, seven days out: households/{hid}.pro reads back active, trialing,
 *         until = renews_at, the subscription and customer from the payload, and every other field of the
 *         household (members, memberInfo, a seeded ordinary field, all of it) is identical before and after.
 *         W1 is the companion that proves the write path works, so W2's "unchanged" can be trusted.
 *      W3 the trial converts (subscription_updated, active, a year out): still active, until moved. A payment
 *         event (an invoice, not a subscription) is acknowledged and changes nothing.
 *      W4 cancelled, ends_at in the future: Pro stays until ends_at.
 *      W5 expired, ends_at past the app's 3-day grace: Pro is off.
 *   G  the grace the app gives a failed renewal: a plan that comes back, then a payment that fails. Inside the grace
 *      the family keeps Pro; past it the Worker still says active (past_due is a plan to be fixed) and it is the
 *      app that turns Pro off.
 *   A  the app half, on both phones, with no reload: before W1 isPro() is false on the owner's phone and the
 *      caregiver's; refused webhooks change nothing; after W1 both are Pro within a bounded wait (one plan covers
 *      the family) and a surface a parent can read changes (Album > Memories > "Then vs Now" loses its "1 free"
 *      count); W3 and W4 keep it; W5 takes it away live and the count comes back; G keeps and then ends it.
 *      Neither phone is the iPhone app path (proHidden() is false) and cubby-pro-dev is not set, or isPro() would
 *      mean nothing.
 *
 *   node test/pro-trial-emulator.test.js [<workers dir>]     grade another tree's Workers (the red control: the
 *                                                            Worker before the cancel fix must go red at W4)
 *   node test/pro-trial-emulator.test.js --self-test          each mutant below, on a temp copy, must turn its named
 *                                                            assertion red; an unmutated control passes first
 *
 * Env: PRO_TRIAL_WORKERS (same as the argument), PRO_TRIAL_TREE (serve another tree's app), PRO_TRIAL_NO_BROWSER=1
 * (sections J, W and G only), RULES_FILE, CHROME_PATH. Ports: FS_PORT, AUTH_PORT, WEB_PORT, HUB_PORT, LOG_PORT,
 * WS_PORT; a port not given is picked free from 20000-32000.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const nodeCrypto = require('crypto');
const { spawn, spawnSync, execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const ARGV = process.argv.slice(2);
const SELF_TEST = ARGV.includes('--self-test');
const PICK = ARGV.find((a) => !a.startsWith('--')) || process.env.PRO_TRIAL_WORKERS;
const WORKERS_DIR = PICK ? path.resolve(PICK) : path.join(ROOT, 'workers', 'pro-billing');
const TREE = process.env.PRO_TRIAL_TREE ? path.resolve(process.env.PRO_TRIAL_TREE) : ROOT;
const NO_BROWSER = process.env.PRO_TRIAL_NO_BROWSER === '1';
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const EXEC_PROJECT = 'demo-cubby-protrial';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const PORT_NAMES = ['FS_PORT', 'AUTH_PORT', 'WEB_PORT', 'HUB_PORT', 'LOG_PORT', 'WS_PORT'];
const DECOY = 'hDecoyNeighbour'; // a bystander household: the write must never land on it

let pass = 0, fail = 0;
const ok = (id, n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + id + ' ' + n); }
  else { fail++; console.log('  FAIL ' + id + ' ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 700) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});
const finish = (label) => {
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? label + ': FAIL' : label + ': PASS');
  process.exit(fail ? 1 : 0);
};

/* ---------- ports: free ones from 20000-32000 when the runner did not hand them over ---------- */
const HOSTS = [undefined, '0.0.0.0', '127.0.0.1', '::1'];
const freeOn = (port, host) => new Promise((res) => {
  const s = net.createServer();
  s.once('error', (e) => res(e.code === 'EAFNOSUPPORT' || e.code === 'EADDRNOTAVAIL'));
  s.listen(host === undefined ? { port } : { port, host }, () => s.close(() => res(true)));
});
async function isFree(port) { for (const h of HOSTS) if (!(await freeOn(port, h))) return false; return true; }
async function ensurePorts() {
  const taken = [];
  for (const n of PORT_NAMES) {
    if (Number(process.env[n])) { taken.push(Number(process.env[n])); continue; }
    for (let i = 0; i < 400; i++) {
      const p = 20000 + Math.floor(Math.random() * 12000);
      if (!taken.includes(p) && await isFree(p)) { process.env[n] = String(p); taken.push(p); break; }
    }
    if (!process.env[n]) throw new Error('no free port for ' + n + ' in 20000-32000');
  }
}

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
async function outer() {
  await ensurePorts();
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-protrial-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: { firestore: { port: Number(process.env.FS_PORT), websocketPort: Number(process.env.WS_PORT) }, auth: { port: Number(process.env.AUTH_PORT) },
      hub: { port: Number(process.env.HUB_PORT) }, logging: { port: Number(process.env.LOG_PORT) }, ui: { enabled: false } }
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { PRO_TRIAL_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  if (PICK) env.PRO_TRIAL_WORKERS = WORKERS_DIR;
  try {
    execFileSync(firebaseBin, [
      'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}`
    ], { cwd: scratch, env, stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
}

/* ---------- self-test: every mutant on a temp copy ---------- */
const WK = 'worker-lemonsqueezy.js';
const MUTANTS = [
  { id: 'M1', what: 'the signature check always says yes (verifyLemonSig returns true)', worker: [[
    'async function verifyLemonSig(payload, header, secret) {', 'async function verifyLemonSig(payload, header, secret) {\n  return true;']], red: ['W2a', 'W2b', 'W2c', 'W2d'], browser: false },
  { id: 'M1b', what: 'an empty secret in the Worker\'s env is no longer refused', worker: [['if (!header || !secret) return false;', 'if (!header) return false;']], red: ['W2d'], browser: false },
  { id: 'M1c', what: 'the signature is computed but its comparison always passes', worker: [['return diff === 0;', 'return true;']], red: ['W2b', 'W2c'], browser: false },
  { id: 'M2', what: 'on_trial is mapped to canceled', worker: [["on_trial: 'trialing'", "on_trial: 'canceled'"]], red: ['W1b', 'W1c', 'A3'], browser: true },
  { id: 'M3', what: 'the updateMask is dropped (a whole-document write)', worker: [["+ '?updateMask.fieldPaths=pro'", "+ ''"]], red: ['W1g'], browser: false },
  { id: 'M4', what: 'the webhook takes the household from a constant, not from the echo', worker: [[
    'const hid = event.meta && event.meta.custom_data && event.meta.custom_data.hid;', "const hid = '" + DECOY + "';"]], red: ['J5', 'J6'], browser: false },
  { id: 'M4b', what: 'the checkout sends a constant household, not the owner\'s', worker: [['custom: { hid: who.hid }', "custom: { hid: '" + DECOY + "' }"]], red: ['J3'], browser: false },
  { id: 'M5', what: 'the cancel fix is reverted (a cancelled plan loses Pro at once)', worker: [
    ["const active = ['trialing', 'active', 'past_due'].includes(status) || endsAt > Date.now();", "const active = ['trialing', 'active', 'past_due'].includes(status);"],
    ['const endIso = cancelled ? (attrs.ends_at || attrs.renews_at) : (attrs.renews_at || attrs.ends_at || attrs.trial_ends_at);', 'const endIso = attrs.renews_at || attrs.ends_at || attrs.trial_ends_at || null;']], red: ['W4b', 'A5'], browser: true },
  { id: 'M6', what: 'store-firebase.js does not set LL.pro from the household', app: ['app/store-firebase.js', [['window.LL.pro = d.pro || null;', 'window.LL.pro = null;']]], red: ['A3'], browser: true },
  { id: 'M6b', what: 'the app reads a different field than the Worker writes (isPro reads .activeNow)', app: ['app/index.html', [['if(!p || !p.active) return false;', 'if(!p || !p.activeNow) return false;']]], red: ['A3'], browser: true },
  { id: 'M7', what: 'the 3-day grace check is removed from isPro', app: ['app/index.html', [['return !p.until || (+p.until + 3*86400000) > now();', 'return true;']]], red: ['A9'], browser: true },
];
function applyEdits(src, edits, label) {
  let out = src;
  for (const [find, repl] of edits) {
    if (!out.includes(find)) throw new Error(label + ': the mutation does not apply (text not found): ' + find.slice(0, 80));
    out = out.replace(find, () => repl);
  }
  if (out === src) throw new Error(label + ': the mutation changed nothing');
  return out;
}
function runChild(env, label) {
  const r = spawnSync(process.execPath, [__filename], { env, encoding: 'utf8', timeout: 420000, maxBuffer: 64 * 1024 * 1024 });
  const out = (r.stdout || '') + (r.stderr || '');
  const fails = [...out.matchAll(/^ {2}FAIL (\S+)/gm)].map((m) => m[1]);
  return { code: r.status, out, fails, pass: /PRO-TRIAL-EMU: PASS/.test(out) };
}
async function selfTest() {
  await ensurePorts();
  const baseEnv = () => {
    const e = Object.assign({}, process.env);
    delete e.PRO_TRIAL_INNER; delete e.PRO_TRIAL_WORKERS; delete e.PRO_TRIAL_TREE; delete e.PRO_TRIAL_NO_BROWSER;
    return e;
  };
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-protrial-self-'));
  const bad = [];
  console.log('self-test: an unmutated control, then ' + MUTANTS.length + ' mutants, each on a temp copy of the real files\n');
  const control = runChild(baseEnv(), 'control');
  const controlOk = control.code === 0 && control.pass && control.fails.length === 0;
  console.log((controlOk ? '  ok   ' : '  FAIL ') + 'control (nothing mutated) passes' + (controlOk ? '' : ': ' + control.fails.join(',') + '\n' + control.out.slice(-1500)));
  if (!controlOk) bad.push('control');
  for (const m of MUTANTS) {
    const dir = path.join(scratch, m.id);
    const env = baseEnv();
    try {
      if (m.worker) {
        const w = path.join(dir, 'workers');
        fs.mkdirSync(w, { recursive: true });
        for (const f of fs.readdirSync(path.join(ROOT, 'workers', 'pro-billing'))) {
          const from = path.join(ROOT, 'workers', 'pro-billing', f);
          if (fs.statSync(from).isFile() && /\.js$/.test(f)) fs.copyFileSync(from, path.join(w, f));
        }
        fs.writeFileSync(path.join(w, WK), applyEdits(fs.readFileSync(path.join(w, WK), 'utf8'), m.worker, m.id));
        env.PRO_TRIAL_WORKERS = w;
      } else {
        // a temp tree: serve.js, and app/ made of links to the real files except the one mutated copy
        const [rel, edits] = m.app;
        fs.mkdirSync(path.join(dir, 'tools'), { recursive: true });
        fs.copyFileSync(path.join(ROOT, 'tools', 'serve.js'), path.join(dir, 'tools', 'serve.js'));
        fs.mkdirSync(path.join(dir, 'app'));
        for (const f of fs.readdirSync(path.join(ROOT, 'app'))) fs.symlinkSync(path.join(ROOT, 'app', f), path.join(dir, 'app', f));
        fs.unlinkSync(path.join(dir, rel));
        fs.writeFileSync(path.join(dir, rel), applyEdits(fs.readFileSync(path.join(ROOT, rel), 'utf8'), edits, m.id));
        env.PRO_TRIAL_TREE = dir;
      }
    } catch (e) { console.log('  FAIL ' + m.id + ' ' + m.what + ': ' + e.message); bad.push(m.id); continue; }
    if (!m.browser) env.PRO_TRIAL_NO_BROWSER = '1';
    const r = runChild(env, m.id);
    const missing = m.red.filter((id) => !r.fails.includes(id));
    const good = r.code !== 0 && missing.length === 0;
    console.log((good ? '  ok   ' : '  FAIL ') + m.id + ' ' + m.what + ': red at ' + (r.fails.join(',') || 'nothing')
      + (good ? '' : ' (expected ' + m.red.join(',') + ' red; not red: ' + missing.join(',') + ')'));
    if (!good) { bad.push(m.id); console.log(r.out.slice(-1200)); }
  }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  console.log('\n' + (bad.length ? 'PRO-TRIAL-EMU SELF-TEST: FAIL (' + bad.join(', ') + ')' : 'PRO-TRIAL-EMU SELF-TEST: PASS (control green, ' + MUTANTS.length + ' mutants each red where named)'));
  process.exit(bad.length ? 1 : 0);
}

/* ---------- inner phase ---------- */
async function inner() {
  const FS_PORT = Number(process.env.FS_PORT), AUTH_PORT = Number(process.env.AUTH_PORT), WEB_PORT = Number(process.env.WEB_PORT);
  const FS_DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
  const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
  const realFetch = globalThis.fetch;
  const rnd = (n) => nodeCrypto.randomBytes(n).toString('hex');
  const PW = 'pw-' + rnd(8);
  const ORIGIN = 'https://little-cubby.com';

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
    if (typeof x === 'boolean') return { booleanValue: x };
    if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
    if (typeof x === 'string') return { stringValue: x };
    if (Array.isArray(x)) return { arrayValue: { values: x.map(toValue) } };
    const fields = {}; Object.keys(x).forEach((k) => { fields[k] = toValue(x[k]); }); return { mapValue: { fields } };
  }
  /* The document as the server holds it: raw fields and updateTime. null when there is none. */
  async function raw(p) {
    const r = await realFetch(FS_DOCS + p, { headers: ADMIN });
    if (r.status === 404) return null;
    const j = await r.json();
    return { fields: j.fields || {}, updateTime: j.updateTime };
  }
  const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v)) ? Object.fromEntries(Object.keys(v).sort().map((q) => [q, v[q]])) : v);
  const proRaw = (d) => canon(d && d.fields.pro || null);
  const proOf = (d) => (d && d.fields.pro) ? fromValue(d.fields.pro) : null;
  const restOf = (d) => { const f = Object.assign({}, d.fields); delete f.pro; return canon(f); };
  async function adminGet(p) { const d = await raw(p); return d ? fromValue({ mapValue: { fields: d.fields } }) : null; }
  async function adminPatch(p, obj) {
    const mask = Object.keys(obj).map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
    const fields = {}; Object.keys(obj).forEach((k) => { fields[k] = toValue(obj[k]); });
    const r = await realFetch(FS_DOCS + p + '?' + mask, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields }) });
    return r.ok;
  }
  async function until(fn, ms) {
    const stop = Date.now() + (ms || 10000);
    let v;
    while (Date.now() < stop) { v = await fn(); if (v) return v; await sleep(100); }
    return v;
  }
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const makeAccount = async (email) => {
    const made = await realFetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
      { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
    if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
    return made.localId;
  };

  console.log('\nthe Pro trial end to end: checkout, Lemon Squeezy webhooks, two phones; Workers from ' + WORKERS_DIR
    + (TREE !== ROOT ? ', app from ' + TREE : '') + (NO_BROWSER ? ', no browser' : '') + '\n');

  /* ---------- the Worker, with every outside call recorded; Google's keys are the test's own ---------- */
  const rsa = () => nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const SA = { project_id: PAGE_PROJECT, client_email: 'billing@' + PAGE_PROJECT + '.iam.gserviceaccount.com', private_key: rsa().privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const google = rsa();
  const JWK = Object.assign(google.publicKey.export({ format: 'jwk' }), { kid: 'test-kid', alg: 'RS256', use: 'sig' });
  const JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
  const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const NOWS = Math.floor(Date.now() / 1000);
  function idTokenFor(uid, email) {
    const head = b64u(JSON.stringify({ alg: 'RS256', kid: 'test-kid', typ: 'JWT' })) + '.' + b64u(JSON.stringify({
      iss: 'https://securetoken.google.com/' + PAGE_PROJECT, aud: PAGE_PROJECT, sub: uid, user_id: uid, iat: NOWS - 10, exp: NOWS + 3600, email, email_verified: true }));
    return head + '.' + b64u(nodeCrypto.sign('sha256', Buffer.from(head), google.privateKey));
  }
  const SECRET = 'ls_whsec_' + rnd(16);
  const ENV = { FIREBASE_SA_KEY: JSON.stringify(SA), ALLOWED_ORIGINS: ORIGIN, LEMONSQUEEZY_API_KEY: 'ls_' + rnd(8), LS_STORE_ID: '5150',
    LS_VARIANT_MONTHLY: '70001', LS_VARIANT_ANNUAL: '70002', LS_WEBHOOK_SECRET: SECRET };
  let vendor = [];
  globalThis.fetch = async (input, init) => {
    let url = String(input && input.url ? input.url : input);
    const body = init && init.body != null ? String(init.body) : '';
    const res = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' } });
    if (url === JWK_URL) return res({ keys: [JWK] });
    if (url.startsWith('https://oauth2.googleapis.com/token')) return res({ access_token: 't', expires_in: 3600 });
    if (url.startsWith('https://firestore.googleapis.com/v1/')) {
      url = url.replace('https://firestore.googleapis.com/v1/', 'http://localhost:' + FS_PORT + '/v1/');
      return realFetch(url, Object.assign({}, init, { headers: Object.assign({}, (init && init.headers) || {}, ADMIN) }));
    }
    if (url.startsWith('https://api.lemonsqueezy.com/v1/')) {
      const p = url.slice('https://api.lemonsqueezy.com/v1/'.length);
      vendor.push({ url: p, body });
      if (p === 'checkouts') return res({ data: { attributes: { url: 'https://cubby.lemonsqueezy.test/checkout/' + rnd(6) } } });
      return res({ errors: ['unexpected ' + p] }, 400);
    }
    throw new Error('unexpected fetch ' + url);
  };
  const worker = (await import(pathToFileURL(path.join(WORKERS_DIR, WK)).href)).default;
  async function call(route, body, headers, env) {
    vendor = [];
    const req = new Request('https://billing.test' + route, { method: 'POST', headers: Object.assign({ origin: ORIGIN, 'content-type': 'application/json' }, headers || {}),
      body: typeof body === 'string' ? body : JSON.stringify(body) });
    const origErr = console.error; console.error = () => {};
    let r; try { r = await worker.fetch(req, env || ENV); } finally { console.error = origErr; }
    let text = ''; try { text = await r.text(); } catch (e) {}
    return { status: r.status, text, vendor: vendor.slice() };
  }
  const sign = (payload, secret) => nodeCrypto.createHmac('sha256', secret).update(payload).digest('hex');
  const iso = (ms) => ms == null ? null : new Date(ms).toISOString().replace('Z', '000Z'); // Lemon Squeezy writes microseconds
  const DAY = 86400000;

  /* A subscription webhook as Lemon Squeezy sends it (test mode). `hid` is the value the checkout echoed. */
  const SUB = { id: String(100000 + Math.floor(Math.random() * 800000)), customer: 200000 + Math.floor(Math.random() * 700000) };
  let variantAsked = Number(ENV.LS_VARIANT_ANNUAL);
  function lsEvent(name, hid, a) {
    const t = Date.now();
    return JSON.stringify({
      meta: { test_mode: true, event_name: name, webhook_id: nodeCrypto.randomUUID(), custom_data: hid === undefined ? {} : { hid } },
      data: { type: a.type || 'subscriptions', id: a.type ? String(900000 + Math.floor(Math.random() * 90000)) : SUB.id, attributes: a.type ? { subscription_id: Number(SUB.id), status: 'paid', test_mode: true } : {
        store_id: Number(ENV.LS_STORE_ID), customer_id: SUB.customer, order_id: 300001, order_item_id: 300002, product_id: 60001, variant_id: variantAsked,
        product_name: 'Cubby Pro', variant_name: 'Annual, 7-day trial', user_name: 'Test Parent', user_email: 'owner@protrial.test',
        status: a.status, status_formatted: a.status, pause: null, cancelled: a.status === 'cancelled' || a.status === 'expired',
        trial_ends_at: iso(a.trial), billing_anchor: 12, urls: { update_payment_method: 'https://cubby.lemonsqueezy.test/subscription/' + SUB.id + '/payment-details?signature=' + rnd(8),
          customer_portal: 'https://cubby.lemonsqueezy.test/billing?signature=' + rnd(8) },
        renews_at: iso(a.renews), ends_at: iso(a.ends), created_at: iso(t), updated_at: iso(t), test_mode: true } },
    });
  }
  const postWebhook = (payload, sig, env) => call('/webhook', payload, sig === null ? {} : { 'x-signature': sig === undefined ? sign(payload, SECRET) : sig }, env);

  /* ======================================================================================================== */
  /* The family: an owner and a caregiver. With a browser the real app makes the household; without, it is seeded. */
  let svc = null, browser = null, ownerPage = null, carePage = null, dl = null;
  const errs = [];
  const ownerUid = await makeAccount('owner@protrial.test');
  const careUid = await makeAccount('care@protrial.test');
  const SEED = 'seeded before the trial ' + rnd(4);
  let hid = null;
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
  const hidOf = async (uid) => ((await adminGet('users/' + uid)) || {}).householdId || null; // the server's word, never the page's
  const booted = async (page, uid, h, ms) => {
    const stop = Date.now() + (ms || 45000);
    while (Date.now() < stop) {
      const on = await page.evaluate(() => ({ uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: window.LL.householdId || null, door: !!document.getElementById('llAuthOv') }));
      if (on.uid === uid && on.hid === h && !on.door) return true;
      await sleep(200);
    }
    return false;
  };
  const stateOf = (page) => page.evaluate(() => {
    let pro = null, hidden = null, dev = null;
    try { pro = isPro(); } catch (e) { pro = 'threw ' + e.message; }
    try { hidden = proHidden(); } catch (e) { hidden = 'threw ' + e.message; }
    try { dev = localStorage.getItem('cubby-pro-dev'); } catch (e) {}
    return { pro, hidden, dev, until: window.LL.pro ? window.LL.pro.until : null, active: window.LL.pro ? window.LL.pro.active : null, sameDocument: window.__protrialDoc === true };
  });
  /* The Then vs Now card in Album > Memories, as a person reads it: its words. "Side by side · 1 free" until Pro. */
  const surface = (page) => page.evaluate(() => {
    const c = Array.from(document.querySelectorAll('.mem-card')).find((x) => /Then vs Now/.test(x.innerText));
    if (c) return c.innerText.replace(/\s+/g, ' ').trim();
    const sc = document.getElementById('scroll');
    return null || ('[no card] view=' + (typeof view === 'string' ? view : '?') + ' tab=' + (typeof albumTab === 'string' ? albumTab : '?') + ' text=' + ((sc && sc.innerText) || document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 260));
  });
  const waitPro = async (want, ms) => {
    const stop = Date.now() + (ms || 10000);
    let s = [];
    while (Date.now() < stop) {
      s = [await stateOf(ownerPage), await stateOf(carePage)];
      if (s.every((x) => x.pro === want)) return { ok: true, s };
      await sleep(150);
    }
    return { ok: false, s };
  };
  const waitSurface = async (page, wantFree, ms) => {
    const stop = Date.now() + (ms || 8000);
    let t = null;
    while (Date.now() < stop) { t = await surface(page); if (t && /free/.test(t) === wantFree) return { ok: true, t }; await sleep(150); }
    return { ok: false, t };
  };

  if (!NO_BROWSER) {
    svc = spawn('node', [path.join(TREE, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
    process.on('exit', () => { try { svc.kill(); } catch (e) {} });
    for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
    const servedStore = await realFetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`).then((r) => r.text()).catch(() => '');
    const servedIndex = await realFetch(`http://localhost:${WEB_PORT}/app/index.html`).then((r) => r.text()).catch(() => '');
    ok('A0', 'the static server serves THIS tree\'s store-firebase.js and index.html, byte for byte',
      servedStore === fs.readFileSync(path.join(TREE, 'app', 'store-firebase.js'), 'utf8') && servedIndex === fs.readFileSync(path.join(TREE, 'app', 'index.html'), 'utf8'));
    const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
    dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
    browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
      args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
    const openPhone = async (label) => {
      const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errs.push(label + ': ' + e.message));
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
      await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
      return page;
    };
    ownerPage = await openPhone('owner');
    await signIn(ownerPage, 'owner@protrial.test');
    hid = await until(() => hidOf(ownerUid), 20000);
    ok('A0', 'the owner boots into a family of her own', !!hid && await booted(ownerPage, ownerUid, hid));
    // a baby, so both phones boot to Home and Album (a family with none shows the stage picker, or "You're in")
    await ownerPage.evaluate(() => {
      state.babies = [{ id: 'bpip', name: 'Pip', birth: Date.now() - 40 * 86400000, sex: 'M', routines: [], doctors: [], allergies: [] }];
      state.activeBabyId = 'bpip'; persist();
    });
    ok('A0', '(the baby reached the server)', !!(await until(async () => ((((await adminGet('households/' + hid)) || {}).app || {}).babies || []).length === 1, 10000)));
    await ownerPage.evaluate(() => {
      const u = window.LL.auth.currentUser.uid;
      return window.LL.db.doc('households/' + window.LL.householdId).update({ ['memberInfo.' + u + '.setupDone']: true, ['memberInfo.' + u + '.name']: 'Olive' });
    });
    await sleep(3500); // the bear claim (2 s after a snapshot) has written
    const hh = (await adminGet('households/' + hid)) || {};
    ok('A0', '(the caregiver is put into it, and an ordinary field is seeded on the household)', await adminPatch('households/' + hid, {
      members: Object.assign({}, hh.members || {}, { [careUid]: 'caregiver' }),
      memberInfo: Object.assign({}, hh.memberInfo || {}, { [careUid]: { name: 'Cara Lind', relationship: 'Auntie', role: 'caregiver', setupDone: true } }),
      trialGateSeed: SEED })
      && await adminPatch('users/' + careUid, { householdId: hid }));
    carePage = await openPhone('caregiver');
    await signIn(carePage, 'care@protrial.test');
    ok('A0', 'the caregiver boots into the same family on her own phone', await booted(carePage, careUid, hid));
  } else {
    hid = 'hTrial' + rnd(6);
    await adminPatch('households/' + hid, { ownerId: ownerUid, members: { [ownerUid]: 'owner', [careUid]: 'caregiver' },
      memberInfo: { [ownerUid]: { name: 'Olive Hart', role: 'owner' }, [careUid]: { name: 'Cara Lind', role: 'caregiver' } }, trialGateSeed: SEED });
    await adminPatch('users/' + ownerUid, { householdId: hid });
    await adminPatch('users/' + careUid, { householdId: hid });
  }
  // a bystander family next door: whatever the Worker writes must never land here
  await adminPatch('households/' + DECOY, { ownerId: 'decoyOwnerUid', members: { decoyOwnerUid: 'owner' }, trialGateSeed: 'a bystander' });
  const decoyBefore = await raw('households/' + DECOY);

  if (!NO_BROWSER) {
    await ownerPage.evaluate(() => { window.__protrialDoc = true; });
    await carePage.evaluate(() => { window.__protrialDoc = true; });
    // on Home first, then each phone sits on Album > Memories, where the surface lives, and stays there (no reload, ever)
    for (const p of [ownerPage, carePage]) await p.evaluate(() => { albumTab = 'memories'; go('album'); });
    await sleep(4500); // every listener has had its first answer and the avatar claim (2 s after a snapshot) has written
    const a = await Promise.all([stateOf(ownerPage), stateOf(carePage)]);
    ok('A1', 'neither phone is the iPhone app path and cubby-pro-dev is not set (or isPro() would mean nothing)', a.every((x) => x.hidden === false && x.dev === null), a);
    ok('A1', 'before any plan: isPro() is false on the owner\'s phone and on the caregiver\'s', a.every((x) => x.pro === false), a);
    const s0 = [await surface(ownerPage), await surface(carePage)];
    ok('A1', 'and the surface reads as free-tier on both: "Then vs Now" carries its "1 free" count', s0.every((t) => t && /1 free/.test(t)), s0);
  }

  /* ================================================================================================ */
  console.log('J. the join: the checkout names the household and the trial, and the webhooks come back with exactly that');
  const ownerToken = idTokenFor(ownerUid, 'owner@protrial.test');
  const ck = await call('/checkout', { hid, plan: 'annual', idToken: ownerToken });
  const ckBody = (() => { try { return JSON.parse((ck.vendor[0] || {}).body || '{}'); } catch (e) { return {}; } })();
  const ckAttrs = (ckBody.data && ckBody.data.attributes) || {};
  const echoed = ckAttrs.checkout_data && ckAttrs.checkout_data.custom && ckAttrs.checkout_data.custom.hid;
  const rel = (ckBody.data && ckBody.data.relationships) || {};
  ok('J1', 'the owner gets a checkout, and the recorder sees the one call to Lemon Squeezy (the companion)', ck.status === 200 && ck.vendor.length === 1 && ck.vendor[0].url === 'checkouts', { status: ck.status, vendor: ck.vendor.map((v) => v.url) });
  ok('J2', 'it asks for the trial variant the Worker is configured with, in the Worker\'s store',
    !!rel.variant && rel.variant.data.id === ENV.LS_VARIANT_ANNUAL && !!rel.store && rel.store.data.id === ENV.LS_STORE_ID, rel);
  ok('J3', 'the custom.hid it hands Lemon Squeezy to echo back is the owner\'s household (the server\'s own record of it)', typeof echoed === 'string' && echoed === hid && echoed === await hidOf(ownerUid), { echoed, hid });
  variantAsked = Number(rel.variant && rel.variant.data.id) || variantAsked;
  const html = fs.readFileSync(path.join(TREE, 'app', 'index.html'), 'utf8');
  const trialBtn = html.match(/onclick="startProCheckout\('(\w+)'\)">\$\{uiTxt\(L\.annual\|\|'Start 7-day free trial/);
  ok('J4', 'the app\'s "Start 7-day free trial" button asks for the plan whose variant J2 checked (annual)', !!trialBtn && trialBtn[1] === 'annual', trialBtn && trialBtn[1]);

  /* ================================================================================================ */
  console.log('W2. webhooks Lemon Squeezy did not sign change nothing (before any plan exists)');
  const refusals = async (tag, attrs, ids, label) => {
    const payload = lsEvent('subscription_updated', echoed, attrs);
    const changed = lsEvent('subscription_updated', echoed, Object.assign({}, attrs, { status: attrs.status === 'active' ? 'expired' : 'active' }));
    const before = await raw('households/' + hid);
    const cases = [
      [ids[0], 'no X-Signature', await call('/webhook', payload)],
      [ids[1], 'a signature made with another secret', await postWebhook(payload, sign(payload, 'another-secret-' + rnd(6)))],
      [ids[2], 'a body changed after signing', await postWebhook(changed, sign(payload, SECRET))],
      [ids[3], 'an empty secret in the Worker\'s env (even with the signature that secret would make)', await postWebhook(payload, sign(payload, ''), Object.assign({}, ENV, { LS_WEBHOOK_SECRET: '' }))],
    ];
    const after = await raw('households/' + hid);
    for (const [id, what, r] of cases) ok(id, what + ' -> 400' + label, r.status === 400, { status: r.status, text: r.text.slice(0, 80) });
    ok(ids[4], 'and the household document is exactly as it was: the whole pro map and updateTime' + label,
      proRaw(after) === proRaw(before) && after.updateTime === before.updateTime && restOf(after) === restOf(before), { before: proRaw(before), after: proRaw(after), t: [before.updateTime, after.updateTime] });
  };
  await refusals('before', { status: 'active', renews: Date.now() + 365 * DAY, trial: Date.now() - DAY }, ['W2a', 'W2b', 'W2c', 'W2d', 'W2u'], '');
  if (!NO_BROWSER) {
    await sleep(1500);
    const after = await waitPro(false, 1500);
    ok('A2', 'the refused webhooks gave no phone Pro (the plan they described was never written)', after.ok, after.s);
  }

  /* ================================================================================================ */
  console.log('W1. the trial starts: subscription_created, on_trial, seven days out');
  const trialEnd = Date.now() + 7 * DAY;
  const beforeW1 = await raw('households/' + hid);
  const p1 = lsEvent('subscription_created', echoed, { status: 'on_trial', trial: trialEnd, renews: trialEnd, ends: null });
  const w1 = await postWebhook(p1);
  const afterW1 = await raw('households/' + hid);
  const pro1 = proOf(afterW1) || {};
  ok('W1a', 'the signed webhook is accepted (200)', w1.status === 200, { status: w1.status, text: w1.text.slice(0, 120) });
  ok('W1b', 'households/{hid}.pro reads back active', pro1.active === true, pro1);
  ok('W1c', 'with status trialing', pro1.status === 'trialing', pro1);
  ok('W1d', 'and until = the payload\'s renews_at, seven days out', Math.abs(pro1.until - Date.parse(iso(trialEnd))) < 1 && Math.abs(pro1.until - (Date.now() + 7 * DAY)) < 60000, { until: pro1.until, trialEnd });
  ok('W1e', 'the subscription and the customer are the payload\'s', pro1.subId === SUB.id && pro1.customer === String(SUB.customer), pro1);
  ok('W1f', 'the plan is base and updatedAt is now', pro1.plan === 'base' && Math.abs(pro1.updatedAt - Date.now()) < 120000, pro1);
  const keep = ['members', 'memberInfo', 'trialGateSeed', 'ownerId'].filter((k) => beforeW1.fields[k]);
  ok('W1g', 'every other field of the household is identical before and after (the pro write did not clobber it)', restOf(afterW1) === restOf(beforeW1), { before: restOf(beforeW1).slice(0, 300), after: restOf(afterW1).slice(0, 300) });
  ok('W1h', '(the matcher sees what it guards: members, memberInfo and the seeded field are on the document, and unchanged)',
    keep.includes('members') && keep.includes('memberInfo') && keep.includes('trialGateSeed') && keep.every((k) => canon(beforeW1.fields[k]) === canon(afterW1.fields[k])), keep);
  const decoyAfter = await raw('households/' + DECOY);
  ok('J5', 'the webhook carrying the echoed id wrote THAT household: its pro is the one the payload describes', !!proOf(afterW1) && pro1.subId === SUB.id, pro1);
  ok('J6', 'and no other household: the bystander next door is exactly as it was', proRaw(decoyAfter) === proRaw(decoyBefore) && decoyAfter.updateTime === decoyBefore.updateTime, { before: proRaw(decoyBefore), after: proRaw(decoyAfter) });
  if (!NO_BROWSER) {
    const on = await waitPro(true, 10000);
    ok('A3', 'with no reload, isPro() turns true on the owner\'s phone and on the caregiver\'s within the wait (one plan covers the family)', on.ok && on.s.every((x) => x.sameDocument), on.s);
    const s = [await waitSurface(ownerPage, false), await waitSurface(carePage, false)];
    ok('A3', 'and a surface a parent can read changed on both: "Then vs Now" lost its "1 free" count', s.every((x) => x.ok), s.map((x) => x.t));
  }
  // unsigned attempts to change a plan that exists: nothing moves
  console.log('W2. (again, with a plan on) a webhook Lemon Squeezy did not sign cannot end it either');
  await refusals('after', { status: 'expired', renews: null, ends: Date.now() - 30 * DAY }, ['W2e', 'W2f', 'W2g', 'W2h', 'W2v'], ' (a plan is on)');
  if (!NO_BROWSER) { await sleep(1200); const still = await waitPro(true, 1500); ok('A3', 'and both phones are still Pro after them', still.ok, still.s); }

  /* ================================================================================================ */
  console.log('W3. the trial converts: subscription_updated, active, a year out');
  const yearOut = Date.now() + 365 * DAY;
  const w3 = await postWebhook(lsEvent('subscription_updated', echoed, { status: 'active', trial: Date.now() - 60000, renews: yearOut, ends: null }));
  const pro3 = proOf(await raw('households/' + hid)) || {};
  ok('W3a', 'accepted (200)', w3.status === 200, w3.status);
  ok('W3b', 'still active, now with status active', pro3.active === true && pro3.status === 'active', pro3);
  ok('W3c', 'until moved from the trial\'s end to the year\'s renewal', pro3.until === Date.parse(iso(yearOut)) && pro3.until > pro1.until + 300 * DAY, { until: pro3.until, was: pro1.until });
  ok('W3d', 'the same subscription and customer', pro3.subId === SUB.id && pro3.customer === String(SUB.customer), pro3);
  const invoice = lsEvent('subscription_payment_success', echoed, { type: 'subscription-invoices' });
  const inv0 = await raw('households/' + hid);
  const w3i = await postWebhook(invoice);
  const inv1 = await raw('households/' + hid);
  ok('W3e', 'a payment event (an invoice, not a subscription) is acknowledged (200) and changes nothing', w3i.status === 200 && proRaw(inv1) === proRaw(inv0) && inv1.updateTime === inv0.updateTime, { status: w3i.status });
  if (!NO_BROWSER) { const s = await waitPro(true, 4000); ok('A4', 'after the conversion both phones are still Pro', s.ok, s.s); }

  /* ================================================================================================ */
  console.log('W4. she cancels: Lemon Squeezy says cancelled, with the end of what she paid for ahead');
  const endsAt = Date.now() + 20 * DAY;
  const w4 = await postWebhook(lsEvent('subscription_cancelled', echoed, { status: 'cancelled', trial: Date.now() - 60000, renews: null, ends: endsAt }));
  const pro4 = proOf(await raw('households/' + hid)) || {};
  ok('W4a', 'accepted (200)', w4.status === 200, w4.status);
  ok('W4b', 'Pro stays on until ends_at: active is still true', pro4.active === true, pro4);
  ok('W4c', 'the status says what happened: canceled', pro4.status === 'canceled', pro4);
  ok('W4d', 'and until is ends_at, twenty days out', pro4.until === Date.parse(iso(endsAt)), { until: pro4.until, endsAt });
  if (!NO_BROWSER) { const s = await waitPro(true, 4000); ok('A5', 'both phones are still Pro after she cancels', s.ok, s.s); }

  /* ================================================================================================ */
  console.log('W5. the paid time runs out: subscription_expired, ends_at well past the app\'s 3-day grace');
  const gone = Date.now() - 10 * DAY;
  const w5 = await postWebhook(lsEvent('subscription_expired', echoed, { status: 'expired', trial: Date.now() - 40 * DAY, renews: null, ends: gone }));
  const pro5 = proOf(await raw('households/' + hid)) || {};
  ok('W5a', 'accepted (200)', w5.status === 200, w5.status);
  ok('W5b', 'active is false', pro5.active === false, pro5);
  ok('W5c', 'status canceled, until = ends_at (in the past)', pro5.status === 'canceled' && pro5.until === Date.parse(iso(gone)), pro5);
  if (!NO_BROWSER) {
    const off = await waitPro(false, 10000);
    ok('A6', 'live, with no reload, isPro() is false on both phones', off.ok && off.s.every((x) => x.sameDocument), off.s);
    const s = [await waitSurface(ownerPage, true), await waitSurface(carePage, true)];
    ok('A6', 'and the surface is back: "Then vs Now" shows its "1 free" count again', s.every((x) => x.ok && /1 free/.test(x.t)), s.map((x) => x.t));
  }

  /* ================================================================================================ */
  console.log('G. a family comes back, then a renewal fails: the app\'s 3-day grace');
  const g1 = await postWebhook(lsEvent('subscription_created', echoed, { status: 'active', trial: null, renews: Date.now() + 30 * DAY, ends: null }));
  const proG1 = proOf(await raw('households/' + hid)) || {};
  ok('G1', 'a plan that starts again is accepted and active', g1.status === 200 && proG1.active === true && proG1.status === 'active', proG1);
  if (!NO_BROWSER) { const s = await waitPro(true, 10000); ok('A7', 'both phones are Pro again', s.ok, s.s); }
  const g2 = await postWebhook(lsEvent('subscription_updated', echoed, { status: 'past_due', trial: null, renews: Date.now() - DAY, ends: null }));
  const proG2 = proOf(await raw('households/' + hid)) || {};
  ok('G2', 'a payment a day late: the Worker keeps it active (past_due is a plan to be fixed)', g2.status === 200 && proG2.active === true && proG2.status === 'past_due', proG2);
  if (!NO_BROWSER) { const s = await waitPro(true, 4000); ok('A8', 'inside the grace both phones keep Pro', s.ok, s.s); }
  const g3 = await postWebhook(lsEvent('subscription_updated', echoed, { status: 'past_due', trial: null, renews: Date.now() - 10 * DAY, ends: null }));
  const proG3 = proOf(await raw('households/' + hid)) || {};
  ok('G3', 'ten days late: the Worker still says active, so it is the app\'s grace that decides next', g3.status === 200 && proG3.active === true && proG3.until < Date.now() - 9 * DAY, proG3);
  if (!NO_BROWSER) {
    const s = await waitPro(false, 10000);
    ok('A9', 'past the grace the app turns Pro off on both phones, live', s.ok, s.s);
  }

  /* ================================================================================================ */
  if (!NO_BROWSER) {
    ok('A10', 'no page error on either phone', errs.length === 0, errs.slice(0, 3));
    try { await browser.close(); } catch (e) {}
  }
  finish('PRO-TRIAL-EMU');
}

/* ---------- which phase this is ---------- */
(async () => {
  if (SELF_TEST) return selfTest();
  if (!process.env.PRO_TRIAL_INNER) return outer();
  return inner();
})().catch((e) => { console.log('  FAIL threw: ' + (e && e.stack || e)); fail++; finish('PRO-TRIAL-EMU'); });
