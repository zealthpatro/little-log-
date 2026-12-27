/* The opening screen on a signed-in open, on the real Auth and Firestore emulators (the e2e page never runs the
 * sign-in path, so nothing else sees what that path does to the splash).
 *
 * While the splash has been up since the page opened, the quote stays for the whole wait, although the boot says
 * "Setting things up…" as soon as sign-in has answered. That sentence shows when the splash comes BACK, as it
 * does right after signing in.
 *
 * Run: node test/splash-signed-in-emulator.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8747;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9747;
const WEB_PORT = Number(process.env.WEB_PORT) || 8748;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-splash';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-splash';
const STATUS = 'Setting things up…';

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.SPLASH_EMU_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-splash-emu-'));
  fs.copyFileSync(path.join(ROOT, 'firestore.rules'), path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { SPLASH_EMU_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), [
      'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'), `node ${JSON.stringify(__filename)}`
    ], { cwd: scratch, env, stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return;
}

/* ---------- inner phase ---------- */
let pass = 0, fail = 0;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => { http.get(url, (r) => { r.resume(); res(r.statusCode); }).on('error', () => res(0)); });

/* Everything the splash's line says, from the first frame it is on screen, and everything the boot asked it to
   say. Installed before the page's own scripts run. */
const WATCH = () => {
  const W = window.__W = { said: [], asked: [], bare: 0 };
  let api;
  Object.defineProperty(window, 'cubbyBootSplash', { configurable: true, get: () => api, set(v) {
    const show = v.show; v.show = function (m) { W.asked.push(m); return show.apply(this, arguments); }; api = v;
  } });
  // bare: a painted frame with the splash up and nothing under the strip.
  const look = (painted) => {
    const line = document.querySelector('#cubbySplash .sp-line');
    if (!line || (api && !api.isUp())) return;
    const c = line.querySelector('cite');
    const now = (c ? 'quote: ' : '') + line.textContent;
    if (!line.textContent) { if (painted === true) W.bare++; } else if (W.said[W.said.length - 1] !== now) W.said.push(now);
  };
  new MutationObserver(() => look()).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  const tick = () => { look(true); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
};

(async () => {
  console.log('\nthe opening screen on a signed-in open\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)) !== 200; i++) await sleep(250);
  const served = await fetch(`http://localhost:${WEB_PORT}/app/index.html`).then((r) => r.text()).catch(() => '');
  ok('the static server serves THIS checkout\'s index.html, byte for byte', served === fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8'));

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const url = `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  const booted = (page) => page.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 40000 }).then(() => true, () => false);
  try {
    const r = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`,
      { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer owner' }, body: JSON.stringify({ email: 'olive@splash.test', password: PW, emailVerified: true }) });
    if (!(await r.json()).localId) throw new Error('could not make the emulator account');
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const open = async (cold) => {
      const page = await ctx.newPage();
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]); // the Mac may be in dark mode
      await page.evaluateOnNewDocument(WATCH);
      if (cold) { await page.setCacheEnabled(false); const c = await page.createCDPSession(); await c.send('Network.enable'); await c.send('Network.setBypassServiceWorker', { bypass: true }); }
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      return page;
    };

    const first = await open(false);
    await first.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword && window.cubbyBootSplash && !window.cubbyBootSplash.isUp()), { timeout: 30000 });
    await first.evaluate((p) => { window.__W.said.length = 0; return window.LL.auth.signInWithEmailAndPassword('olive@splash.test', p).then(() => true); }, PW);
    ok('(signed in, and her family is there)', await booted(first));
    const after = await first.evaluate(() => window.__W);
    ok('just signed in: the splash comes back saying what it is doing', after.said.includes(STATUS), after.said);
    await sleep(1500);
    await first.close();

    for (const [name, cold] of [['a signed-in open, cold', true], ['a signed-in open, warm', false]]) {
      const page = await open(cold);
      if (cold && process.env.SHOT_DIR) {
        // For a person to look at: the household's answer is held back, and the splash pictured while she waits.
        await page.setRequestInterception(true);
        page.on('request', (q) => { if (q.url().includes(':' + FS_PORT + '/')) setTimeout(() => q.continue(), 4000); else q.continue(); });
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction((s) => window.__W.asked.includes(s), { timeout: 30000 }, STATUS);
        await sleep(1500);
        await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'signed-in-open-390.png') });
      }
      ok(name + ': (boots into her family)', await booted(page));
      const w = await page.evaluate(() => window.__W);
      ok(name + ': (staged) the boot did ask the splash to say "' + STATUS + '"', w.asked.includes(STATUS), w.asked);
      ok(name + ': the quote is there from the first frame to the last, and nothing else is said', w.said.length === 1 && /^quote: /.test(w.said[0]) && !w.bare, w);
      await sleep(800);
      await page.close();
    }
  } catch (e) { ok(false, 'the run finished', String(e && e.stack || e)); }
  await browser.close();
  serveProc.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nSPLASH-SIGNED-IN: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
