/* A pregnancy she closes with no signal stays closed (P1, Dec 2026).
 *
 * Closing a pregnancy removes her private health and her journey from the family. The journey's delete used to be
 * sent only once the server had answered the health's. With no signal that answer never came, so if she closed Cubby
 * next, the journey's delete had never been made: when she opened Cubby again, her pregnancy was back
 * (docs/postmortems/2026-12-24-closed-pregnancy-comes-back.md).
 *
 * Real client, real rules, real Firestore and Auth emulators, through the app's own two ways to close one:
 *   A  the close sheet, "Keep my memories" (endPregnancy)
 *   B  "Delete data", with the pregnancy in it (executeScopedDelete)
 * Each: offline, closed, Cubby closed before any answer, opened again online. Gone from the server, from her phone and
 * from her second phone. Her second phone shows the pregnancy first, and so does this one when Cubby is closed and
 * opened with nothing ended, so "not there" is the close's doing.
 *
 *   node test/close-offline-emulator.test.js              (starts both emulators itself)
 *   node test/close-offline-emulator.test.js --self-test  (also: the old order turns the rows red)
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8877, AUTH_PORT = Number(process.env.AUTH_PORT) || 9877, WEB_PORT = Number(process.env.WEB_PORT) || 8878;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-close';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-close';
const DAY = 86400000;
const SELF_TEST = process.argv.includes('--self-test');

if (!process.env.CLOSE_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-close-'));
  fs.copyFileSync(path.join(ROOT, 'firestore.rules'), path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'), `node ${JSON.stringify(__filename)}${SELF_TEST ? ' --self-test' : ''}`],
    { cwd: scratch, env: Object.assign({}, process.env, { CLOSE_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return;
}

let pass = 0, fail = 0, inMutant = false, red = [];
const ok = (n, c, extra) => {
  const at = inMutant ? '     |  ' : '  ';
  if (c) { pass++; console.log(at + 'ok   ' + n); return; }
  fail++; red.push(n); console.log(at + (inMutant ? 'red  ' : 'FAIL ') + n + (extra === undefined ? '' : '\n' + at + '     got: ' + JSON.stringify(extra).slice(0, 500)));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const stop = Date.now() + ms; for (;;) { const v = await Promise.resolve(fn()).catch(() => null); if (v || Date.now() > stop) return v || null; await sleep(200); } };
const DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
// There, not there (404), or an error that must never read as "not there".
const there = async (p) => { const r = await fetch(DOCS + p, { headers: ADMIN }); if (r.status === 200) return true; if (r.status === 404) return false; throw new Error('admin read ' + r.status); };
const CATS = ['health', 'careteam', 'conditions', 'mood'];

(async () => {
  console.log('\na pregnancy she closes with no signal stays closed; real client, real rules\n');
  const serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serve.kill(); } catch (e) {} });
  const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
  const served = () => fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`).then((r) => r.text()).catch(() => '');
  ok('(the static server serves THIS checkout\'s store-firebase.js)', !!(await until(async () => (await served()) === STORE, 10000)));
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 120000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });

  const run = async (tag, store) => {
    const phone = async (ctx) => {
      ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const page = await ctx.newPage(); page.__down = false;
      await page.setBypassServiceWorker(true);
      await page.setRequestInterception(true);
      page.on('request', (rq) => {
        const u = rq.url();
        if (page.__down && (u.indexOf(':' + FS_PORT + '/') >= 0 || u.indexOf(':' + AUTH_PORT + '/') >= 0)) rq.abort('internetdisconnected');
        else if (store && /\/app\/store-firebase\.js(\?|$)/.test(u)) rq.respond({ status: 200, contentType: 'application/javascript', body: store });
        else rq.continue();
      });
      await page.evaluateOnNewDocument(() => {
        const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
        Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return window.__netDown ? false : d.get.call(this); } });
      });
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.goto(`http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`, { waitUntil: 'networkidle2', timeout: 60000 });
      await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
      return page;
    };
    const signIn = (P, email) => P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
    const booted = (P) => P.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
    const ready = (P) => until(() => P.evaluate(() => pregHealthReady()), 30000);
    const shows = (P) => P.evaluate(() => !!state.pregnancy);

    const row = async (R, what, close) => {
      console.log('\n' + R + '  ' + what);
      const email = `${tag}${R.toLowerCase()}@close.test`;
      const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`,
        { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json());
      const uid = made.localId;
      let P = await phone(); const ctx = P.browserContext();
      await signIn(P, email);
      ok('(she boots into a family of her own, her health read)', (await booted(P)) && !!(await ready(P)));
      const hid = await P.evaluate(() => window.LL.householdId);
      const journey = `households/${hid}/pregnancy/${uid}`, cat = `households/${hid}/mhealth/${uid}/cat/`;
      await P.evaluate((u, D) => {
        try { closeSheet(); } catch (e) {}
        state.pregnancy = { id: 'j-close', ownerUid: u, stage: 'expecting', dueDate: Date.now() + 120 * D, lmp: Date.now() - 160 * D, cycleLen: 28,
          appts: [], moments: [], precon: [], weights: [{ id: 'w-1', at: Date.now(), kg: 61, unit: 'kg' }], createdAt: Date.now() };
        persist();
      }, uid, DAY);
      ok('(her journey and her health are on the server)', !!(await until(async () => (await there(journey)) && (await there(cat + 'health')), 20000)));
      const other = await phone();
      await signIn(other, email);
      ok('(her second phone shows the pregnancy)', (await booted(other)) && !!(await until(() => shows(other), 20000)));
      await other.browserContext().close();
      // Nothing ended: Cubby closed and opened again shows it.
      await P.close(); P = await phone(ctx);
      ok('(and so does this one, closed and opened with nothing ended)', (await booted(P)) && !!(await until(() => shows(P), 20000)) && !!(await ready(P)));

      P.__down = true; await P.evaluate(() => { window.__netDown = true; window.dispatchEvent(new Event('offline')); });
      await sleep(500);
      await P.evaluate(close);
      ok('(offline, it leaves her screen at once)', !(await shows(P)));
      await sleep(1500); // what she did is on the phone's disk; no answer can have come
      ok('(the server still holds both: no answer has come)', (await there(journey)) && (await there(cat + 'health')));
      await P.close();

      P = await phone(ctx);
      ok('(Cubby opens again, online)', await booted(P));
      ok(R + ' her journey is gone from the server', !!(await until(async () => !(await there(journey)), 20000)));
      const left = async () => { const l = []; for (const c of CATS) if (await there(cat + c)) l.push(c); return l; };
      ok(R + ' and all of her health', !!(await until(async () => !(await left()).length, 20000)), await left());
      await sleep(3000);
      ok(R + ' the pregnancy is not on her phone', !(await shows(P)));
      const again = await phone();
      await signIn(again, email);
      ok('(her second phone opens)', (await booted(again)) && !!(await ready(again)));
      ok(R + ' nor on her second phone', !(await shows(again)));
      await again.browserContext().close();
      await ctx.close();
    };
    // Two families, side by side: neither row waits on the other.
    await Promise.all([
      row('A', 'the close sheet, her memories kept', () => { endPregnancy(true); }),
      row('B', 'Delete data, the pregnancy with it', () => { executeScopedDelete({ pregnancy: true }); persist(); }),
    ]);
  };

  try {
    await run('base', process.env.CLOSE_STORE_FILE ? fs.readFileSync(process.env.CLOSE_STORE_FILE, 'utf8') : null); // CLOSE_STORE_FILE: grade another commit's store
    if (SELF_TEST) {
      const NEW = "    var health = window.LL.matClear(), journey = hhRef.collection('pregnancy').doc(u.uid).delete().catch(function () {});\n    try { await health; } catch (e) {}\n    await journey;\n";
      const OLD = "    try { await window.LL.matClear(); } catch (e) {}\n    try { await hhRef.collection('pregnancy').doc(u.uid).delete(); } catch (e) {}\n";
      ok('the old order can be put back in this checkout', STORE.split(NEW).length === 2);
      console.log('\nmutant: the journey\'s delete waits for the health\'s to be answered');
      const p0 = pass, f0 = fail; red = []; inMutant = true;
      try { await run('mut', STORE.replace(NEW, OLD)); } catch (e) { console.log('     |  (threw: ' + String(e && e.message).slice(0, 200) + ')'); }
      inMutant = false; pass = p0; fail = f0;
      const want = ['A', 'B'].reduce((l, R) => l.concat([R + ' her journey is gone from the server', R + ' the pregnancy is not on her phone', R + ' nor on her second phone']), []);
      ok('the old order turns those rows red, for both ways to close', want.every((w) => red.includes(w)), { red });
    }
  } catch (e) { ok('the run finished without throwing', false, String(e && e.stack).slice(0, 500)); }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'CLOSE-OFFLINE: FAIL' : 'CLOSE-OFFLINE: PASS'));
  process.exit(fail ? 1 : 0);
})();
