/* Her health and her journey open in a second Cubby tab, and never on a copy the server has moved past.
 *
 * One tab of a browser listens for all of them (synchronizeTabs, app/firebase-init.js). A tab opened after it can
 * get nothing but "from the cache" for what the first already listens to, and her health opens only on the
 * server's answer (matLoaded, pregAnsweredFor): it stayed on "Loading your health records…" until the first tab
 * was closed. The REAL store and page, real tabs of one profile, the Firestore + Auth emulators, the real rules.
 *
 *   1  Her first tab has loaded. Her second opens: her health opens there (1.1) with what she has saved (1.2).
 *   2  Another phone of hers then saves a weight: it reaches the second tab (2.1), and a weight she saves in that
 *      tab goes out beside it, nothing lost (2.2).
 *   3  No pregnancy yet: "We're expecting" opens in the second tab (3.1).
 *   4  The second tab holds an older copy than the server: her health stays shut (4.1), and once the newer copy
 *      reaches the tab it opens, holding it (4.2).
 *   5  The second tab has not received her journey yet and the server has one: starting another waits (5.1).
 *
 * MUTANTS (--self-test): M1 the second tab never asks about her health (1.1 red), M2 nor about her journey
 * (3.1 red), M3 it opens on whatever the server says, older copy or not (4.1 red), M4 the same for her journey
 * (5.1 red).
 *
 *   node test/second-tab-emulator.test.js [--self-test]     (tools/gates.js: second-tab-emu, second-tab-mut)
 *   STORE_FROM=/path/to/store-firebase.js grades another version. main at f8cf0a5b: red at 1.1 and 3.1.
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
const SELF_TEST = process.argv.includes('--self-test');
const FS_PORT = Number(process.env.FS_PORT) || 28717;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 28718;
const WEB_PORT = Number(process.env.WEB_PORT) || 28719;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-secondtab';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-secondtab';
const DAY = 86400000;

const MUTANTS = [
  { id: 'M1', what: 'the second tab never asks the server about her health', sections: [1], red: ['1.1'],
    edits: [['      askTheServer(waiting, ', '      if (0) askTheServer(waiting, ']] },
  { id: 'M2', what: 'nor about her journey', sections: [3], red: ['3.1'],
    edits: [['    askTheServer(function () { return ensurePregListeners._gen', '    if (0) askTheServer(function () { return ensurePregListeners._gen']] },
  { id: 'M3', what: 'her health opens on whatever the server says, older copy or not', sections: [4], red: ['4.1'],
    edits: [['return healthHeld[cat] === serverCopy(snaps[i]);', 'return true;']] },
  { id: 'M4', what: 'her journey counts as answered with the server\'s copy not here yet', sections: [5], red: ['5.1'],
    edits: [['return journeyHeld === serverCopy(snaps[0]);', 'return true;']] }
];

let pass = 0, fail = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => { http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 })); });

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.SECOND_TAB_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-secondtab-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { SECOND_TAB_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(firebaseBin, ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT, '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}${SELF_TEST ? ' --self-test' : ''}`], { cwd: scratch, env, stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return;
}

/* ---------- emulator admin access (bypasses the rules): her other phone ---------- */
const FS_DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
const fromValue = (v) => {
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fromValue(x)]));
  if ('integerValue' in v) return Number(v.integerValue);
  return Object.values(v)[0];
};
const toValue = (x) => {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'string') return { stringValue: x };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toValue) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(x).map(([k, y]) => [k, toValue(y)])) } };
};
const adminGet = async (p) => { const r = await fetch(FS_DOCS + p, { headers: ADMIN }); return r.status === 404 ? null : fromValue({ mapValue: { fields: (await r.json()).fields || {} } }); };
const adminSet = async (p, o) => { const r = await fetch(FS_DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: toValue(o).mapValue.fields }) }); if (!r.ok) throw new Error('admin set ' + r.status); };
const until = async (fn, ms) => { const stop = Date.now() + ms; let v; while (Date.now() < stop) { v = await fn(); if (v) return v; await sleep(150); } return v; };

/* When an answer reaches a tab, never what it says. window.__holdListens = 'health' lets her health listener's first
   answer through and queues the rest; 'journey' queues every answer about her journey. window.__holdAsk makes a
   transaction (how a tab asks the server directly) wait for window.__letAsk(). */
const FAULTS = `(() => {
  let done = false;
  const gate = new Promise((r) => { window.__letAsk = r; });
  const tick = setInterval(() => {
    const F = window.firebase && window.firebase.firestore;
    if (done || !F || !F.Query || !F.DocumentReference || !F.Firestore) return;
    done = true; clearInterval(tick);
    const q = (window.__queued = []); let healthSeen = 0; window.__asks = 0;
    window.__letListens = () => { window.__holdListens = ''; q.splice(0).forEach((f) => f()); };
    const wrap = (proto, isMine, holds) => {
      const real = proto.onSnapshot;
      proto.onSnapshot = function () {
        const args = Array.prototype.slice.call(arguments), i = args.findIndex((a) => typeof a === 'function');
        if (i >= 0 && isMine(String(this.path || ''))) { const cb = args[i]; args[i] = function (s) { if (holds()) q.push(() => cb(s)); else cb(s); }; }
        return real.apply(this, args);
      };
    };
    wrap(F.Query.prototype, (p) => /\\/mhealth\\/[^/]+\\/cat$/.test(p), () => window.__holdListens === 'health' && healthSeen++ > 0);
    wrap(F.DocumentReference.prototype, (p) => /^households\\/[^/]+\\/pregnancy\\/[^/]+$/.test(p), () => window.__holdListens === 'journey');
    const run = F.Firestore.prototype.runTransaction;
    F.Firestore.prototype.runTransaction = function () { const self = this, a = arguments; window.__asks++; return window.__holdAsk ? gate.then(() => run.apply(self, a)) : run.apply(self, a); };
    window.__faultsReady = true;
  }, 5);
})();`;

/* ---------- inner phase ---------- */
(async () => {
  console.log('\nher health opens in a second tab, never on a copy the server has moved past; real client, real rules\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  const REAL = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 120000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });

  let n = 0;
  const run = async (sections, store) => {
    const rows = [];
    const ok = (name, c, extra) => { rows.push({ name, ok: !!c }); console.log('  ' + (c ? 'ok   ' : 'FAIL ') + name + (c || extra === undefined ? '' : '  ' + JSON.stringify(extra).slice(0, 400))); return !!c; };
    const tab = async (ctx, pre) => {
      const page = await ctx.newPage();
      await page.setBypassServiceWorker(true);
      if (store) {
        await page.setRequestInterception(true);
        page.on('request', (rq) => (/\/app\/store-firebase\.js(\?|$)/.test(rq.url()) ? rq.respond({ status: 200, contentType: 'application/javascript', body: store }) : rq.continue()));
      }
      await page.evaluateOnNewDocument(FAULTS);
      if (pre) await page.evaluateOnNewDocument((o) => { Object.assign(window, o); }, pre);
      await page.setViewport({ width: 390, height: 844 });
      await page.goto(`http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForFunction(() => !!(window.__faultsReady && window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
      return page;
    };
    const booted = (p) => p.waitForFunction(() => !!(window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
    const ready = (p) => p.evaluate(() => window.LL.matReady());
    const weights = (p) => p.evaluate(() => ((state.pregnancy && state.pregnancy.weights) || []).map((w) => w.id));
    // Her first tab, signed in and loaded; expecting, with a weight the server holds, unless `bare`.
    const first = async (bare) => {
      const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const email = `tab${++n}@secondtab.test`;
      const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`,
        { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json());
      const A = await tab(ctx);
      await A.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
      ok('(her first tab boots)', await booted(A));
      ok('(and her health is open there)', !!(await until(() => ready(A), 30000)));
      const hid = await A.evaluate(() => window.LL.householdId), uid = made.localId;
      const health = `households/${hid}/mhealth/${uid}/cat/health`, journey = `households/${hid}/pregnancy/${uid}`;
      if (!bare) {
        await A.evaluate((D) => { try { closeSheet(); } catch (e) {}
          state.pregnancy = { id: 'j1', ownerUid: window.LL.auth.currentUser.uid, stage: 'expecting', dueDate: Date.now() + 120 * D, lmp: Date.now() - 160 * D, cycleLen: 28, appts: [], moments: [], precon: [], createdAt: Date.now() };
          persist(); }, DAY);
        ok('(her journey is on the server)', !!(await until(() => adminGet(journey), 15000)));
        await until(() => ready(A), 15000);
        await A.evaluate(() => { state.pregnancy.weights = [{ id: 'w-first', at: Date.now(), kg: 61 }]; persist(); });
        ok('(and her weight)', !!(await until(async () => { const h = await adminGet(health); return h && (h.data.weights || []).length; }, 15000)));
      }
      await sleep(3000); // her first tab settles: everything it listens to has been answered
      return { ctx, A, health, journey, uid };
    };
    const otherPhone = async (h, id) => { const doc = await adminGet(h); doc.data.weights = (doc.data.weights || []).concat([{ id, at: Date.now(), kg: 62 }]); await adminSet(h, doc); };

    if (sections.includes(1)) {
      console.log('\n1, 2  her second tab, expecting');
      const t = await first();
      const B = await tab(t.ctx);
      ok('(her second tab boots)', await booted(B));
      const open = ok('1.1 her health opens in her second tab', !!(await until(() => ready(B), 30000)));
      ok('1.2 with the weight she had saved', (await weights(B)).includes('w-first'), await weights(B));
      if (open) {
        await otherPhone(t.health, 'w-phone');
        ok('2.1 a weight her phone saves later reaches the second tab', !!(await until(async () => (await weights(B)).includes('w-phone'), 15000)), await weights(B));
        await B.evaluate(() => { state.pregnancy.weights.push({ id: 'w-second', at: Date.now(), kg: 63 }); persist(); });
        const all = async () => ((await adminGet(t.health)).data.weights || []).map((w) => w.id).sort();
        await until(async () => (await all()).includes('w-second'), 15000);
        ok('2.2 a weight she saves in the second tab goes out beside the rest', JSON.stringify(await all()) === '["w-first","w-phone","w-second"]', await all());
      }
      await t.ctx.close();
    }
    if (sections.includes(3)) {
      console.log('\n3  her second tab, no pregnancy yet');
      const t = await first(true);
      const B = await tab(t.ctx);
      ok('(her second tab boots)', await booted(B));
      await until(() => ready(B), 30000);
      ok('3.1 "We\'re expecting" opens in her second tab', await B.evaluate(() => { document.getElementById('sheet').innerHTML = ''; openStartPregnancy(); return !!document.getElementById('pgDate'); }));
      await t.ctx.close();
    }
    if (sections.includes(4)) {
      console.log('\n4  her second tab holds an older copy than the server');
      const t = await first();
      const B = await tab(t.ctx, { __holdListens: 'health', __holdAsk: true });
      ok('(her second tab boots)', await booted(B));
      ok('(it shows the older copy)', !!(await until(async () => (await weights(B)).includes('w-first'), 15000)));
      ok('(and is asking the server)', !!(await until(() => B.evaluate(() => window.__asks > 0), 20000)));
      await otherPhone(t.health, 'w-phone');
      await B.evaluate(() => window.__letAsk());
      await sleep(6000);
      ok('4.1 her health stays shut on the older copy', !(await ready(B)) && !(await weights(B)).includes('w-phone'), { ready: await ready(B), weights: await weights(B) });
      await B.evaluate(() => window.__letListens());
      ok('4.2 and opens with the newer weight once it reaches the tab', !!(await until(() => ready(B), 40000)) && (await weights(B)).includes('w-phone'), await weights(B));
      await t.ctx.close();
    }
    if (sections.includes(5)) {
      console.log('\n5  her second tab has not received her journey yet');
      const t = await first();
      const B = await tab(t.ctx, { __holdListens: 'journey' });
      ok('(her second tab boots)', await booted(B));
      ok('(it holds no pregnancy)', await B.evaluate(() => !state.pregnancy));
      await until(() => B.evaluate(() => window.__asks > 1), 20000); await sleep(4000);
      ok('5.1 starting another pregnancy waits', !(await ready(B)));
      await t.ctx.close();
    }
    return rows;
  };

  try {
    const from = process.env.STORE_FROM ? fs.readFileSync(process.env.STORE_FROM, 'utf8') : null;
    if (!SELF_TEST) (await run([1, 3, 4, 5], from)).forEach((r) => { r.ok ? pass++ : fail++; });
    else for (const m of MUTANTS) {
      console.log('\n--- mutant ' + m.id + ': ' + m.what);
      let src = REAL; const fits = m.edits.every(([a]) => src.split(a).length === 2);
      m.edits.forEach(([a, b]) => { src = src.replace(a, () => b); });
      const rows = fits ? await run(m.sections, src) : [];
      const caught = fits && m.red.every((r) => rows.some((x) => x.name.startsWith(r + ' ') && !x.ok)) && rows.filter((x) => x.name[0] === '(').every((x) => x.ok);
      caught ? pass++ : fail++;
      console.log((caught ? '  ok   ' : '  FAIL ') + 'mutant ' + m.id + (fits ? ' turns ' + m.red.join(', ') + ' red' : ' no longer matches the code'));
    }
  } catch (e) { fail++; console.log('  FAIL threw ' + (e && e.stack)); }
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed\nSECOND-TAB: ${fail ? 'FAIL' : 'PASS'}`);
  process.exit(fail ? 1 : 0);
})();
