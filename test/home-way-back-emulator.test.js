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
 * To read a row A that did not turn (none of these is a gate; they change what is watched, never what is asked):
 *   --again=N      only row A, N times, each on a new family and a new phone; red when one of them did not turn
 *   --settle=MS    her phone is left alone that long before the switch is turned
 *   --exists       config/app is there before she opens, so the switch is a change and not a first write
 *   --sdk-log      the database client's own debug lines are kept around the switch
 *   --bare         nothing of this file stands between her phone and the database: no request is held, nothing is wrapped
 *   --family       in place of the switch, an entry of the family's: a feed the other parent logs, looked for on her open phone
 *   --at=MS        with --family: the entry is written that long after her phone asked the database for the family's entries
 *   --notes[=DIR]  everything that was seen, one file per run (without DIR: results/way-back under RUNNER_TEMP or the temp folder)
 *   --as=NAME      the name of that file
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
const ARG = (k) => { const a = process.argv.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : ''; };
const AGAIN = Number(ARG('again')) || 0, SETTLE = Number(ARG('settle')) || 0, AS = ARG('as') || 'way-back';
const EXISTS = process.argv.includes('--exists'), SDK_LOG = process.argv.includes('--sdk-log'), BARE = process.argv.includes('--bare');
const FAMILY = process.argv.includes('--family'), AT = Number(ARG('at')) || 0;
const NOTES = process.argv.includes('--notes') ? path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'results', 'way-back') : ARG('notes');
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
      '--config', path.join(scratch, 'firebase.json'), `node ${JSON.stringify(__filename)}${process.argv.slice(2).map((a) => ' ' + JSON.stringify(a)).join('')}`],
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

/* The words between a phone and the database, in a few words each. A phone asks in the body of a request
   (reqN___data__=<json>: a listener added, with or without the place it had reached, or stopped). The database answers
   on one long answer, "<length>\n<json>" again and again: which listeners a piece of news is for, a document, a
   listener brought up to date (CURRENT), a listener started again (RESET) or taken away (REMOVE). */
const short = (n) => String(n || '').replace(/^projects\/[^/]+\/databases\/[^/]+\/documents\/?/, '') || '(all)';
const askSays = (m) => {
  if (m && m.addTarget) { const a = m.addTarget, of = a.documents ? (a.documents.documents || []).map(short).join(', ')
    : a.query ? (short(a.query.parent) === '(all)' ? '' : short(a.query.parent) + '/') + ((((a.query.structuredQuery || {}).from || [])[0] || {}).collectionId || '?') : '?';
    return 'listen ' + a.targetId + ' to ' + of + (a.resumeToken ? ', from where it was' : a.readTime ? ', from a time' : ''); }
  if (m && m.removeTarget !== undefined) return 'stop listening ' + m.removeTarget;
  return JSON.stringify(m === undefined ? null : m).slice(0, 90);
};
const downSays = (m) => {
  if (!m || typeof m !== 'object') return JSON.stringify(m === undefined ? null : m).slice(0, 60);
  if (m.targetChange) { const c = m.targetChange; return 'listeners ' + JSON.stringify(c.targetIds || []) + ' ' + (c.targetChangeType || 'NO_CHANGE') + (c.readTime ? ' as of ' + String(c.readTime).slice(11, 27) : '') + (c.cause ? ' because ' + JSON.stringify(c.cause).slice(0, 90) : ''); }
  if (m.documentChange) { const d = m.documentChange, doc = d.document || {}, to = ((((doc.fields || {}).rollout || {}).mapValue || {}).fields || {}).homeAnswer;
    return 'document ' + short(doc.name) + (to ? ' homeAnswer=' + to.stringValue : '') + (doc.updateTime ? ' written ' + String(doc.updateTime).slice(11, 27) : '') + ' for ' + JSON.stringify(d.targetIds || []) + (d.removedTargetIds && d.removedTargetIds.length ? ', out of ' + JSON.stringify(d.removedTargetIds) : ''); }
  if (m.documentDelete) return 'no document ' + short(m.documentDelete.document) + (m.documentDelete.readTime ? ' as of ' + String(m.documentDelete.readTime).slice(11, 27) : '') + ', out of ' + JSON.stringify(m.documentDelete.removedTargetIds || []);
  if (m.documentRemove) return 'document ' + short(m.documentRemove.document) + ' out of ' + JSON.stringify(m.documentRemove.removedTargetIds || []);
  if (m.filter) return 'a count for listener ' + m.filter.targetId + ': ' + (m.filter.count || 0);
  return JSON.stringify(m).slice(0, 90);
};
const upSays = (body) => { const out = []; let p; try { p = new URLSearchParams(String(body || '')); } catch (e) { return out; }
  for (const [k, v] of p) { if (!/^req\d+___data__$/.test(k)) continue; let m; try { m = JSON.parse(v); } catch (e) { out.push('(unread)'); continue; } out.push(askSays(m)); }
  return out; };
// Whole frames out of what has arrived so far; what is left over waits for its next piece. null: a frame that did not read.
const frames = (buf) => { const out = []; let rest = buf;
  for (;;) { const nl = rest.indexOf('\n'); if (nl < 0) break; const n = Number(rest.slice(0, nl));
    if (!(n > 0) || nl > 9) { out.push(null); rest = ''; break; }
    if (rest.length - nl - 1 < n) break;
    let j = null; try { j = JSON.parse(rest.slice(nl + 1, nl + 1 + n)); } catch (e) {} out.push(j); rest = rest.slice(nl + 1 + n); }
  return { out, rest }; };
const framesSay = (out) => { const says = [];
  out.forEach((arr) => { if (!Array.isArray(arr)) { says.push('(unread)'); return; }
    arr.forEach((one) => { const body = Array.isArray(one) && one.length === 2 ? one[1] : one; (Array.isArray(body) ? body : [body]).forEach((m) => says.push(typeof m === 'string' ? '(' + m + ')' : downSays(m))); }); });
  return says; };
/* What went between a phone and the database, and when (P.__net): each request; what the phone asked in it; each piece
   of an answer, with the words in it where the browser hands them over (a listener's news is one more piece of a long
   answer). Read from the browser's own record of the request and the answer: the page's copy is not touched. */
const overhear = async (P, port) => {
  P.__stream = {};
  const cdp = await P.createCDPSession(); await cdp.send('Network.enable');
  const q = (u, k) => (u.match(new RegExp('[?&]' + k + '=([^&]*)')) || [])[1];
  const kind = (u) => (/\/Listen\/channel/.test(u) ? 'listen' : /\/Write\/channel/.test(u) ? 'write' : 'other')
    + (q(u, 'RID') ? (q(u, 'RID') === 'rpc' ? ' down' : ' up') + (q(u, 'SID') ? ' #' + q(u, 'SID').slice(-4) : ' (opening)') + (q(u, 'CI') ? ' CI=' + q(u, 'CI') : '') : '');
  const note = (id, ev, more) => P.__net.push(Object.assign({ t: Date.now(), ev, id, what: P.__what[id] }, more));
  const heard = (id, b64, kept) => { const st = P.__stream[id], bytes = Buffer.from(b64, 'base64'), text = st.dec.decode(bytes, { stream: true });
    st.rest += text; const f = frames(st.rest); st.rest = f.rest; const says = framesSay(f.out).join('; ');
    note(id, 'piece', Object.assign({ bytes: bytes.length, says, raw: text.slice(0, 1500), cfg: /config\/app/.test(says) || /documents\/config\/app/.test(text) }, kept ? { kept: true } : {})); };
  cdp.on('Network.requestWillBeSent', (e) => {
    if (e.request.url.indexOf(':' + port + '/') < 0) return;
    P.__what[e.requestId] = kind(e.request.url); note(e.requestId, 'sent');
    if (!/^listen up/.test(P.__what[e.requestId])) return;
    const t = Date.now(), id = e.requestId, read = (body) => { const says = upSays(body); if (!says.length) return; P.__net.push({ t, ev: 'asked', id, what: P.__what[id], says: says.join('; ') });
      if (P.__onAsk) { try { P.__onAsk(says, t); } catch (err) {} } };
    // The body as the browser hands it over: as words, as pieces in base64, or on asking (then in base64 when it says so).
    const un = (b) => Buffer.from(String(b || ''), 'base64').toString('utf8'), parts = e.request.postDataEntries;
    if (typeof e.request.postData === 'string') read(e.request.postData);
    else if (Array.isArray(parts) && parts.length) read(parts.map((x) => un(x && x.bytes)).join(''));
    else if (e.request.hasPostData) cdp.send('Network.getRequestPostData', { requestId: id }).then((r) => read(r && (r.base64Encoded ? un(r.postData) : r.postData)), () => {});
  });
  cdp.on('Network.responseReceived', (e) => {
    const id = e.requestId; if (!P.__what[id]) return; note(id, 'answered', { status: e.response && e.response.status });
    if (!/^listen down/.test(P.__what[id])) return;
    // From here on each piece of this answer comes with its words; what had arrived before comes first, then what waited.
    const st = P.__stream[id] = { dec: new TextDecoder('utf-8'), rest: '', ready: false, wait: [] };
    cdp.send('Network.streamResourceContent', { requestId: id }).then((r) => { if (r && r.bufferedData) heard(id, r.bufferedData, true); st.ready = true; st.wait.splice(0).forEach((d) => heard(id, d)); },
      (err) => { st.off = true; note(id, 'unread', { why: String(err && err.message).slice(0, 100) }); });
  });
  cdp.on('Network.dataReceived', (e) => { const id = e.requestId, st = P.__stream[id]; if (!P.__what[id]) return;
    if (e.data && st && !st.off) { if (st.ready) heard(id, e.data); else st.wait.push(e.data); } else if (!st || st.off) note(id, 'piece', { bytes: e.dataLength }); });
  for (const [name, ev] of [['Network.loadingFinished', 'ended'], ['Network.loadingFailed', 'failed']]) cdp.on(name, (e) => { if (P.__what[e.requestId]) note(e.requestId, ev, e.errorText ? { why: e.errorText } : {}); });
};
/* What a row that did not turn has to say, printed last: a runner shows the last 25 lines of a red gate, and the
   emulators' own goodbye takes up to ten of them. One line for each such row (what freed it, and when), then what
   was seen nearest the write of the first of them. All of it is in the notes. */
const late = [], lateNear = [];
const seen = [];   // every turn of the switch that was read, for the notes
const tell = (row, tl, k) => { const c = (k || {}).came || {};
  late.push(`${row}: freed by ${c.by || '?'}, ${c.after} ms after the write${k && k.clientSaidOld ? '; its client said: ' + k.clientSaidOld : ''}; ${JSON.stringify(Object.assign({}, k, { came: undefined, clientSaidOld: undefined }))}`);
  if (!lateNear.length) lateNear.push(...tl.filter((l) => { const n = parseInt(l, 10); return n >= -60 && n <= 900; }).slice(0, 9).map((l) => '  ' + l)); };
// The notes: written after every turn of --again, so a run that is stopped for its time still leaves what it saw.
const NOTE_FILE = NOTES ? path.join(NOTES, `${AS}-${Date.now()}-${process.pid}.json`) : '';
const WITH = { tools: (() => { try { return require(path.join(__dirname, 'node_modules', 'firebase-tools', 'package.json')).version; } catch (e) { return null; } })(),
  jars: (() => { try { return fs.readdirSync(path.join(os.homedir(), '.cache', 'firebase', 'emulators')).filter((f) => /firestore/.test(f)); } catch (e) { return null; } })() };
const keep = () => { if (!NOTES) return ''; try { fs.mkdirSync(NOTES, { recursive: true }); fs.writeFileSync(NOTE_FILE, JSON.stringify({ as: AS, argv: process.argv.slice(2), with: WITH, seen })); return '(all that was seen: ' + NOTE_FILE + ')'; }
  catch (e) { return '(the notes were not written: ' + String(e && e.message).slice(0, 120) + ')'; } };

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
  WITH.browser = await browser.version().catch(() => null);

  const run = async (tag, copy, onlyA) => {
    // A phone. down: opened with the database out of reach from its first request, so nothing of it is ever connected.
    const page = async (ctx, down) => {
      ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const P = await ctx.newPage(); P.__down = !!down; P.__errs = []; P.__refused = 0; P.__net = []; P.__what = {}; P.__sdk = [];
      P.on('pageerror', (e) => P.__errs.push(String(e.message).slice(0, 200)));
      if (SDK_LOG) P.on('console', (m) => { const s = m.text(); if (s.indexOf('@firebase/firestore') < 0) return;
        P.__sdk.push({ t: Date.now(), s: s.replace(/^\[[^\]]*\]\s*@firebase\/firestore:\s*(Firestore \([^)]*\):\s*)?/, '').slice(0, 420) }); if (P.__sdk.length > 8000) P.__sdk.splice(0, 3000); });
      // What went between this phone and the database, and when: kept for the lines under rows A and B (overhear, above).
      if (!BARE) { await overhear(P, FS_PORT); await P.setRequestInterception(true); }
      await P.setBypassServiceWorker(true);   // a second open would be answered from the app's cache, not with the copy a row hands it
      if (!BARE) P.on('request', (rq) => {
        const u = rq.url();
        if (P.__down && u.indexOf(':' + FS_PORT + '/') >= 0) { P.__refused++; return rq.abort('internetdisconnected'); }
        if (copy && copy.page && /\/app\/(index\.html)?(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: copy.page });
        if (copy && copy.store && /\/app\/store-firebase\.js(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'application/javascript', body: copy.store });
        rq.continue();
      });
      /* __atParse: what the page answers when its own scripts have run and none of the deferred ones has (the database's
         SDK, app/firebase-init.js and app/store-firebase.js are all deferred). An answer there is the phone's own kept copy. */
      if (!BARE) await P.evaluateOnNewDocument((down, sdkLog, famLog) => { window.__netDown = down; const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
        Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return window.__netDown ? false : d.get.call(this); } });
        document.addEventListener('readystatechange', () => { if (document.readyState === 'interactive' && window.__atParse === undefined) window.__atParse = typeof rolloutOn === 'function' ? rolloutOn('homeAnswer') : 'none'; });
        /* __cfg: when this phone's own listener on config/app asked, what it was told and when, whether it was
           refused, and whether anything stopped it (and from where); beside it, each time her sign-in handed out a
           token and each time her page went offline, online or out of sight. __bar: when its bar changed. The
           listener is wrapped as the database's code arrives (a script's load event comes before the next deferred
           script runs), so the app's own code cannot listen first. */
        window.__cfg = []; window.__bar = []; window.__fam = []; window.__qn = 0;
        for (const n of ['online', 'offline', 'pagehide', 'pageshow', 'freeze', 'resume']) window.addEventListener(n, () => window.__cfg.push({ t: Date.now(), k: 'page', what: n }), true);
        document.addEventListener('visibilitychange', () => window.__cfg.push({ t: Date.now(), k: 'page', what: document.visibilityState }), true);
        document.addEventListener('load', (e) => {
          const el = e.target; if (!el || el.tagName !== 'SCRIPT' || !/firebase-firestore-compat/.test(el.src || '')) return;
          if (sdkLog) { try { firebase.firestore.setLogLevel('debug'); } catch (err) { window.__cfg.push({ t: Date.now(), k: 'no debug lines' }); } }
          const C = window.firebase && firebase.firestore && firebase.firestore.DocumentReference, real = C && C.prototype && C.prototype.onSnapshot;
          if (typeof real !== 'function') { window.__cfg.push({ t: Date.now(), k: 'not wrapped' }); return; }
          C.prototype.onSnapshot = function (...a) {
            if (this.path !== 'config/app') return real.apply(this, a);
            window.__cfg.push({ t: Date.now(), k: 'asked' });
            const wrap = (f, k) => typeof f !== 'function' ? f : function (x) {
              window.__cfg.push(k === 'told' ? { t: Date.now(), k, to: x.exists ? ((x.data().rollout || {}).homeAnswer || 'other') : null, own: !!(x.metadata && x.metadata.fromCache) } : { t: Date.now(), k, code: String(x && x.code) });
              return f.apply(this, arguments); };
            const stop = real.call(this, wrap(a[0], 'told'), wrap(a[1], 'refused'));
            return typeof stop !== 'function' ? stop : function () {
              window.__cfg.push({ t: Date.now(), k: 'stopped', by: String(new Error().stack || '').split('\n').slice(2, 5).map((l) => l.trim().slice(0, 80)).join(' < ') });
              return stop.apply(this, arguments); };
          };
          /* --family: each listener of hers on a collection or a query (the family's entries are one): when it asked,
             and each time it was told, of which collection, which documents came (a: added, m: changed, r: removed),
             and whether that was the phone's own copy. */
          const Q = firebase.firestore.Query, qreal = Q && Q.prototype && Q.prototype.onSnapshot;
          if (famLog && typeof qreal === 'function') Q.prototype.onSnapshot = function (...a) {
            const n = ++window.__qn, i = a.findIndex((f) => typeof f === 'function'); window.__fam.push({ t: Date.now(), k: 'asked', n });
            if (i >= 0) { const f = a[i]; a[i] = function (snap) {
              try { const ch = snap.docChanges(), d = snap.docs[0] || (ch[0] && ch[0].doc);
                window.__fam.push({ t: Date.now(), k: 'told', n, of: d ? d.ref.parent.path : '', ids: ch.slice(0, 12).map((c) => c.type[0] + ':' + c.doc.id), own: !!(snap.metadata && snap.metadata.fromCache) }); }
              catch (err) { window.__fam.push({ t: Date.now(), k: 'told', n, err: String(err && err.message).slice(0, 60) }); }
              return f.apply(this, arguments); }; }
            return qreal.apply(this, a);
          };
        }, true);
        let bar = null; setInterval(() => { const b = [...document.querySelectorAll('.nav-btn')].map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim()).join(' | '); if (b !== bar) { bar = b; window.__bar.push({ t: Date.now(), bar: b }); } }, 50);
      }, !!down, SDK_LOG, FAMILY);
      await P.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      // cfgcache=1: this boot reads the answer the phone kept, as every real boot does (a gate boot leaves it unread otherwise).
      await P.goto(`http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}&cfgcache=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await P.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
      // Each token her sign-in hands out: the database's client takes its connection down and up again at every one.
      if (!BARE) await P.evaluate(() => { try { window.LL.auth.onIdTokenChanged((u) => window.__cfg.push({ t: Date.now(), k: 'token', who: u ? 'signed in' : 'signed out' })); } catch (e) { window.__cfg.push({ t: Date.now(), k: 'token', who: 'not watched' }); } });
      return P;
    };
    const signIn = (P, mail) => P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), mail, PW);
    const booted = (P) => P.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
    const open = async (mail) => { const P = await page(); await signIn(P, mail); P.__ok = await booted(P); return P; };
    const looks = (P) => P.evaluate(() => ({ bar: [...document.querySelectorAll('.nav-btn')].map((e) => e.innerText.trim()).join(' | '), gear: !!document.querySelector('.topbar [aria-label="settings"]'),
      today: !!document.querySelector('.home-answer'), on: typeof rolloutOn === 'function' ? rolloutOn('homeAnswer') : null, kept: localStorage.getItem('cubby-config-v1'), same: window.__same || 0 }));
    const shows = (P, bar, ms) => until(async () => (await looks(P)).bar === bar, ms);
    /* Where the last turn of the switch was, and when, in ms after its write was sent: in the database, on the wire to
       this phone (the first piece on its listen channel after the write that names config/app; where the pieces could
       not be read, the first piece of any kind), at the phone's own listener, on its bar. "not yet" is a thing that
       has not happened. */
    const trail = async (P) => {
      const s = switched, x = await P.evaluate(() => ({ cfg: window.__cfg || [], bar: window.__bar || [] })).catch(() => ({ cfg: [], bar: [] }));
      const at = (e) => e ? (e.t >= s.t0 ? '+' : '') + (e.t - s.t0) + ' ms' : 'not yet';
      const after = P.__net.filter((e) => e.ev === 'piece' && /^listen down/.test(e.what || '') && e.t >= s.t0), read = P.__net.some((e) => e.ev === 'piece' && e.says !== undefined);
      const wire = read ? after.find((e) => e.cfg) : after[0], one = x.cfg.find((e) => e.k === 'told');
      const told = x.cfg.find((e) => e.k === 'told' && e.t >= s.t0 && e.to === s.to), bar = x.bar.find((e) => e.t >= s.t0);
      return { x, line: `(ms after the write was sent) the database had it +${s.t1 - s.t0}; on the wire to her phone ${at(wire)}${read ? '' : ' (a piece, unread)'}; at her phone's listener ${at(told)}; on her bar ${at(bar)}`
        + `. Her listener had asked ${at(x.cfg.find((e) => e.k === 'asked'))} and was first told ${at(one)}${one ? ' (' + JSON.stringify(one.to) + (one.own ? ", the phone's own copy" : ', from the database') + ')' : ''}` };
    };
    // Everything seen of this phone and the database between two moments around the write, in order, one line each.
    const timeline = async (P, from, to) => {
      const s = switched, cfg = await P.evaluate(() => window.__cfg || []).catch(() => []), ev = [];
      cfg.forEach((e) => ev.push({ t: e.t, s: e.k === 'token' ? 'her sign-in hands out a token (' + e.who + ')' : e.k === 'page' ? 'her page: ' + e.what
        : 'her listener: ' + e.k + (e.k === 'told' ? ' ' + JSON.stringify(e.to) + (e.own ? ", the phone's own copy" : '') : e.code ? ' ' + e.code : e.by ? ' by ' + e.by : '') }));
      P.__net.forEach((e) => { if (!/^listen/.test(e.what || '')) return;
        ev.push({ t: e.t, s: e.ev === 'asked' ? 'her phone asks (' + e.what + '): ' + e.says : e.ev === 'piece' ? 'the database says (' + e.what + (e.kept ? ', from before it was read' : '') + '): ' + (e.says === undefined ? e.bytes + ' bytes, unread' : e.says || '(no whole word yet)')
          : e.what + ': ' + e.ev + (e.why ? ' ' + e.why : '') }); });
      (await P.evaluate(() => window.__fam || []).catch(() => [])).forEach((e) => ev.push({ t: e.t, s: 'her listener #' + e.n + (e.k === 'asked' ? ': asked' : ': told' + (e.of ? ' of ' + e.of : '') + ' ' + JSON.stringify(e.ids || []) + (e.own ? ", the phone's own copy" : '') + (e.err ? ' (' + e.err + ')' : '')) }));
      (P.__sdk || []).forEach((e) => ev.push({ t: e.t, s: 'its client: ' + e.s }));
      return ev.filter((e) => e.t - s.t0 >= from && e.t - s.t0 <= to).sort((p, q) => p.t - q.t).map((e) => (e.t >= s.t0 ? '+' : '') + (e.t - s.t0) + ' ' + e.s);
    };
    /* An open phone that did not turn in its time: what gets the switch to it after all. In this order, each with
       whether it was on her phone then: 25 s more and nothing else; a write to ANOTHER document she listens to (the
       database's client holds a document's news until its stream reaches a point that is not older than the last one
       it kept: if the news was held, any later news frees it); the same answer written a second time; the database
       asked by her own sign-in, past its client (is the answer there for her?); the client asked for the server's
       copy; the client's connection taken down and put back. came: what freed it, and how long after the first
       write. A red row here is read, not run again. */
    const kicks = async (P, o) => {   // o.turned(ms): is it on her phone by then; o.other(), o.again(): the two writes; o.path: the document
      const k = {}, t0 = switched.t0, free = (by) => { if (!k.came) k.came = { by, after: Date.now() - t0 }; return true; };
      k.alone25s = (await o.turned(25000)) && free('itself');
      if (!k.came) { await Promise.resolve().then(o.other).catch(() => null); k.otherWrite = (await o.turned(6000)) && free('a write to another document of hers'); }
      if (!k.came) { await Promise.resolve().then(o.again).catch(() => null); k.secondWrite = (await o.turned(8000)) && free('a second write of the same'); }
      k.bySignIn = await P.evaluate((url) => window.LL.auth.currentUser.getIdToken().then((tok) => fetch(url, { headers: { authorization: 'Bearer ' + tok } }))
        .then((r) => r.json().then((j) => ({ status: r.status, there: !!j.fields, to: (((((j.fields || {}).rollout || {}).mapValue || {}).fields || {}).homeAnswer || {}).stringValue || null })), (e) => ({ failed: String(e && e.message).slice(0, 80) })), DOCS + o.path).catch((e) => ({ threw: String(e && e.message).slice(0, 80) }));
      if (!k.came) {
        k.byClient = await P.evaluate((path) => Promise.race([window.LL.db.doc(path).get({ source: 'server' })
          .then((d) => ({ there: d.exists, to: d.exists ? (((d.data() || {}).rollout || {}).homeAnswer || null) : null, own: !!(d.metadata && d.metadata.fromCache) }), (e) => ({ refused: String(e && e.code) })),
          new Promise((r) => setTimeout(() => r('no answer in 10 s'), 10000))]), o.path).catch((e) => ({ threw: String(e && e.message).slice(0, 80) }));
        k.afterClientRead = (await o.turned(3000)) && free("the client's own read of the server");
      }
      if (!k.came) { await P.evaluate(() => window.LL.db.disableNetwork().then(() => window.LL.db.enableNetwork())).catch(() => null); k.afterReconnect = (await o.turned(15000)) && free('its connection taken down and put back'); }
      if (!k.came) k.came = { by: 'never', after: Date.now() - t0 };
      k.page = await P.evaluate(() => ({ online: navigator.onLine, seen: document.visibilityState, kept: window.LL.fsPersist })).catch(() => null);
      return k;
    };
    const forSwitch = (P, bar) => ({ path: 'config/app', turned: async (ms) => !!(await shows(P, bar, ms)),
      other: () => write('households/' + HH + '/events/kick' + Date.now().toString(36), { type: 'diaper', babyId: 'b1', kind: 'wet', time: Date.now(), authorId: F.dan }),
      again: () => fetch(DOCS + 'config/app', { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: val({ rollout: { homeAnswer: switched.to || 'all' }, again: Date.now() }).mapValue.fields }) }) });
    // A row of the whole run that did not turn: its timeline before anything is tried, then what got it there.
    const stopped = async (P, row, bar) => { const tl = await timeline(P, -1500, 3000), k = await kicks(P, forSwitch(P, bar)); tell('row ' + row, tl, k); if (seen.length) Object.assign(seen[seen.length - 1], { timeline: tl, kicks: k }); };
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

    if (onlyA) {   // --again: row A alone, on a phone of its own; what came of one write, and all that was seen
      if (EXISTS) await write('config/app', { rollout: { homeAnswer: 'all' } });
      /* --family: the family has an entry from an hour ago (so her listener's first news names its collection), and
         the other parent logs a feed: the document his phone would write, written here as the switch is, by the
         operator's road. On her phone it is looked for where the app keeps the family's entries. */
      const eid = 'fam' + tag + Date.now().toString(36), feed = (id, t) => write('households/' + HH + '/events/' + id, { type: 'feed', babyId: 'b1', method: 'bottle', amount: 110, unit: 'ml', time: t, authorId: F.dan });
      if (FAMILY) await write('households/' + HH + '/events/seed' + tag, { type: 'diaper', babyId: 'b1', kind: 'wet', time: Date.now() - 3600000, authorId: F.mia });
      const logs = async () => { const t0 = Date.now(); await feed(eid, t0); switched = { to: 'entry ' + eid, entry: eid, t0, t1: Date.now() }; };
      const has = (P, ms) => until(() => P.evaluate((id) => typeof state !== 'undefined' && (state.events || []).some((e) => String(e.id) === id), eid), ms);
      let P, early = null;
      if (FAMILY && AT) {   // written AT ms after her phone asked the database for the family's entries, whatever her page is doing then
        P = await page();
        P.__onAsk = (says, t) => { if (early || !says.some((x) => x.indexOf('/events') >= 0)) return; P.__askedAt = t; early = sleep(Math.max(0, AT - (Date.now() - t))).then(logs).then(() => true, (e) => { P.__errs.push('the entry was not written: ' + String(e && e.message).slice(0, 80)); return false; }); };
        await signIn(P, F.miaMail); P.__ok = await booted(P);
      } else P = await open(F.miaMail);
      const up = P.__ok && !!(await shows(P, NEW, 20000));
      if (SETTLE) await sleep(SETTLE);
      if (!FAMILY) await turn('off'); else if (!(early && await early)) await logs();
      const came = FAMILY ? !!(await has(P, 20000)) : !!(await shows(P, OLD, 20000)), took = Date.now() - switched.t0, s = switched;
      let t;
      if (FAMILY) { const fam = await P.evaluate(() => window.__fam || []).catch(() => []), at = (e) => e ? (e.t >= s.t0 ? '+' : '') + (e.t - s.t0) + ' ms' : 'not yet';
        const wire = P.__net.find((e) => e.ev === 'piece' && e.t >= s.t0 && (e.says || '').indexOf('events/' + eid) >= 0), told = fam.find((e) => e.k === 'told' && (e.ids || []).some((i) => i.slice(2) === eid));
        const asked = P.__net.find((e) => e.ev === 'asked' && (e.says || '').indexOf('/events') >= 0), first = fam.find((e) => e.k === 'told' && /\/events$/.test(e.of || ''));
        t = { x: { cfg: fam, bar: [] }, line: `(ms after the entry's write was sent) the database had it +${s.t1 - s.t0}; on the wire to her phone ${at(wire)}; at her phone's listener ${at(told)}; among her entries ${came ? 'by +' + took + ' ms' : 'not yet'}`
          + `. Her phone had asked for the family's entries ${at(asked)} and that listener was first told ${at(first)}` + (AT ? (P.__askedAt ? '' : ' (the asking was not seen: written once she was up)') : '') }; }
      else t = await trail(P);
      const rec = { tag, up, came, took, switched: s, cfg: t.x.cfg, bar: t.x.bar, net: P.__net, errs: P.__errs,
        line: BARE ? 'nothing of this file in between: her bar ' + (came ? 'had turned ' + took + ' ms after the write was sent (looked at every 150 ms)' : 'did not turn in 20 s') : t.line };
      /* With its debug lines: the client says so itself when it takes a document's news for older than what it
         holds and drops it ("Ignoring outdated watch update"). The first such line after the write, if there is one. */
      if (SDK_LOG) { rec.sdk = P.__sdk.filter((e) => e.t > s.t0 - 4000 && e.t < s.t0 + 6000);
        rec.saidOld = (P.__sdk.find((e) => e.t >= s.t0 - 100 && /Ignoring outdated watch update/.test(e.s)) || {}).s || null; }
      if (!came) { rec.timeline = await timeline(P, -1500, 3000);
        rec.kicks = await kicks(P, FAMILY ? { path: 'households/' + HH + '/events/' + eid, turned: async (ms) => !!(await has(P, ms)), other: () => write('config/app', { rollout: { homeAnswer: 'all' } }), again: () => feed(eid + 'b', Date.now()) } : forSwitch(P, OLD));
        if (SDK_LOG) rec.kicks.clientSaidOld = rec.saidOld ? rec.saidOld.slice(0, 160) : 'no such line';
        rec.end = await P.evaluate(() => ({ cfg: window.__cfg || [], fam: window.__fam || [] })).catch(() => null); }
      await P.browserContext().close(); await turn(null);
      return rec;
    }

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
    if (!inCopy) { const t = await trail(P); console.log('       ' + t.line); seen.push({ row: 'A', came: a.bar === OLD, line: t.line, switched, cfg: t.x.cfg, bar: t.x.bar, net: P.__net.slice() }); if (a.bar !== OLD) await stopped(P, 'A', OLD); }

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
    if (!inCopy) { const t = await trail(P), came = (await looks(P)).bar === OLD; console.log('       ' + t.line); seen.push({ row: 'B', came, line: t.line, switched, cfg: t.x.cfg, bar: t.x.bar, net: P.__net.slice() }); if (!came) await stopped(P, 'B', OLD); }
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
    if (AGAIN) {
      console.log(`\nA  a phone that is open when ${FAMILY ? 'the other parent logs a feed' + (AT ? `, ${AT} ms after it asked for the family's entries` : '') : 'the switch is turned'}, ${AGAIN} times` + (SETTLE ? `, left alone ${SETTLE} ms first` : '') + (EXISTS ? ', config/app there before she opens' : '') + (SDK_LOG ? ", with the client's debug lines" : '') + (BARE ? ', nothing of this file in between' : ''));
      for (let i = 0; i < AGAIN; i++) {
        /* A turn that throws (a page that would not open, a write the emulator refused) is one red turn, said as
           that, and its phone is closed: the turns after it still run, each on a family and a phone of its own. */
        let r; try { r = await run('a' + i, null, true); }
        catch (e) { r = { tag: 'a' + i, up: false, came: false, threw: String(e && (e.stack || e.message) || e).slice(0, 500), line: 'the turn threw: ' + String(e && e.message || e).slice(0, 200) };
          for (const c of browser.browserContexts()) { if (c !== browser.defaultBrowserContext()) await c.close().catch(() => {}); } }
        seen.push(r); keep();
        ok(`A (${i + 1} of ${AGAIN}) ` + (FAMILY ? 'a feed the other parent logs: her open phone is up on Today and has the entry' : 'the switch is turned: her open phone is up on Today and draws the bar from before'), r.up && r.came, r.line);
        if (!r.came && r.timeline) tell(`A (${i + 1} of ${AGAIN})`, r.timeline, r.kicks);
      }
    } else await run('base');
    if (SELF_TEST && !AGAIN) {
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
  if (NOTES) console.log('\n  ' + keep());
  // Said last: a runner prints only the end of a red gate's output.
  if (late.length) { const heads = late.slice(0, 5); console.log('\nwhere it stopped (ms after the write was sent):'); heads.concat(lateNear.slice(0, 10 - heads.length)).forEach((l) => console.log('  ' + l.slice(0, 320))); }
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'HOME-WAY-BACK: FAIL' : 'HOME-WAY-BACK: PASS'));
  process.exit(fail ? 1 : 0);
})();
