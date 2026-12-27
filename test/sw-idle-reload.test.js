/* A new build reaches an app that stays open, and never over something the parent is doing.
 *
 *   node test/sw-idle-reload.test.js
 *
 * WHY. The service worker serves the app from its cache, so a phone that keeps Cubby open (or opens it once) runs
 * the old code. On 14 Dec 2026 that left TestFlight phones with an empty widget for code fixed hours before: the
 * first open after a deploy still ran the old page, the second the new one. Now the page asks for an update each
 * time it comes back to the front and reloads itself once the new worker has taken over, but only when nothing
 * would be lost: no sheet or overlay, no field in use or half-typed, nothing unsent, signed in and booted.
 *
 * Its own server on a port the OS picks: it serves THIS tree and swaps the CACHE name in app/sw.js to "deploy".
 * The runner cannot pass by ending early: a run that hangs, or exits before its summary, is a failure.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0, finished = false;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
process.on('exit', () => { if (!finished) { console.log('  FAIL the run ended before its summary'); console.log('SW-IDLE-RELOAD: FAIL'); process.exitCode = 1; } });
setTimeout(() => { if (!finished) { console.log('  FAIL the run did not finish in 270 s'); process.exit(1); } }, 270000).unref();

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', json: 'application/json', webmanifest: 'application/manifest+json', css: 'text/css', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml', woff2: 'font/woff2', jpg: 'image/jpeg' };
let deployed = 'a';
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(ROOT, path.normalize(p));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  let body = fs.readFileSync(file);
  if (p === '/app/sw.js') body = String(body).replace(/const CACHE = '[^']+'/, "const CACHE = 'little-log-test-" + deployed + "'");
  res.writeHead(200, { 'content-type': TYPES[file.split('.').pop()] || 'application/octet-stream', 'cache-control': 'no-cache' });
  res.end(body);
});

/* window.LL.unsaved from app/store-firebase.js, run over made-up values of the five things it reads. */
function unsavedRule() {
  const src = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
  const m = /window\.LL\.unsaved = function \(\) \{([^\n]*)\};/.exec(src);
  if (!m) return null;
  return new Function('pushTimer', 'pushWhenHydrated', 'blobHeld', 'blobOut', 'unackedEv', m[1]);
}

(async () => {
  const rule = unsavedRule();
  ok('the store says whether something is still unsent (window.LL.unsaved)', !!rule);
  if (rule) {
    ok('nothing pending reads as saved', rule(null, false, 0, 0, {}) === false);
    ok('a debounced write counts as unsent', rule(7, false, 0, 0, {}) === true);
    ok('a write held for the first snapshot counts as unsent', rule(null, true, 0, 0, {}) === true);
    ok('a family change that waits for the server\'s answer counts as unsent', rule(null, false, 1, 0, {}) === true);
    ok('a family write in flight counts as unsent', rule(null, false, 0, 1, {}) === true);
    ok('an entry the server has not acknowledged counts as unsent', rule(null, false, 0, 0, { e1: {} }) === true);
  }

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://localhost:' + server.address().port;
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dlb = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dlb.downloadBehavior(), args: ['--no-sandbox', '--disable-gpu'] });

  /* One phone: a fresh browser context, the app booted on a local family, a worker in control, marked so that a
     reload shows (the mark is gone). */
  const phone = async () => {
    deployed = 'a';
    const ctx = await browser.createBrowserContext({ downloadBehavior: dlb.downloadBehavior() });
    const page = await ctx.newPage();
    await page.setViewport({ width: 390, height: 844 });
    let loads = 0; page.on('load', () => { loads++; });
    await page.goto(base + '/app/?e2e=1', { waitUntil: 'load', timeout: 40000 });
    await page.waitForFunction(() => navigator.serviceWorker.controller && typeof render === 'function' && typeof state !== 'undefined', { timeout: 40000 });
    await sleep(1200);
    await page.evaluate(() => {
      state.babies = [{ id: 'b1', name: 'Robin', dob: Date.now() - 90 * 864e5, gender: 'girl' }]; state.activeBabyId = 'b1';
      window.LL.auth = { currentUser: { uid: 'u1' } }; window.LL.hhBooted = 1;
      render(); window.__mark = 1;
      navigator.serviceWorker.addEventListener('controllerchange', () => { window.__took = 1; });
    });
    return { ctx, page, loads: () => loads };
  };
  const front = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))).catch(() => {});
  const marked = async (page) => { try { return await page.evaluate(() => window.__mark === 1); } catch (e) { return false; } };
  /* Deploy, come back to the front, wait for the new worker to take over, then give a reload time to happen. */
  const deploy = async (page) => {
    deployed = 'b';
    await front(page);
    await page.waitForFunction(() => window.__took === 1 || window.__mark !== 1, { timeout: 40000 }).catch(() => {});
    await sleep(1500);
  };

  try {
    {
      const p = await phone();
      ok('a first install never reloads the page it was opened in', p.loads() === 1, p.loads());
      await deploy(p.page);
      ok('idle on return to the front: the new build is loaded, once', !(await marked(p.page)) && p.loads() === 2, { loads: p.loads() });
      await p.ctx.close();
    }
    const blockers = [
      ['a sheet is open', () => openSheet('<h3>Log a feed</h3>'), () => closeSheet()],
      ['another layer covers the screen', () => { const d = document.createElement('div'); d.id = 'zzOv'; d.style.cssText = 'position:fixed;inset:0;z-index:100002'; document.body.appendChild(d); }, () => document.getElementById('zzOv').remove()],
      ['a field is in use', () => { const i = document.createElement('input'); i.id = 'zzIn'; document.getElementById('scroll').appendChild(i); i.focus(); }, () => document.getElementById('zzIn').remove()],
      ['something is half typed', () => { const i = document.createElement('textarea'); i.id = 'zzTa'; i.value = 'slept at'; document.getElementById('scroll').appendChild(i); }, () => document.getElementById('zzTa').remove()],
      /* Photos and Memories open the camera from the page itself: coming back from it is a return to the front,
         and it lands before the picture does. */
      ['the page can open a photo picker', () => { const i = document.createElement('input'); i.type = 'file'; i.id = 'zzPick'; i.style.display = 'none'; document.getElementById('scroll').appendChild(i); }, () => document.getElementById('zzPick').remove()],
      ['a write is still unsent',() => { window.__unsaved = window.LL.unsaved; window.LL.unsaved = () => true; }, () => { window.LL.unsaved = window.__unsaved; }],
      ['nobody is signed in (a sign-in may be half done)', () => { window.LL.auth = { currentUser: null }; }, () => { window.LL.auth = { currentUser: { uid: 'u1' } }; }],
      ['the family has not loaded yet', () => { window.LL.hhBooted = 0; }, () => { window.LL.hhBooted = 1; }],
    ];
    for (const [name, block, clear] of blockers) {
      const p = await phone();
      await p.page.evaluate(block);
      await sleep(400);
      await deploy(p.page);
      ok('no reload while ' + name, (await marked(p.page)) && p.loads() === 1, { loads: p.loads() });
      await p.page.evaluate(clear).catch(() => {});
      await sleep(400);
      await front(p.page);
      await sleep(2500);
      ok('  and it loads at the next return once that is over', !(await marked(p.page)) && p.loads() === 2, { loads: p.loads() });
      await p.ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  finished = true;
  console.log('\n' + (fail ? 'FAIL' : 'PASS') + '  ' + pass + ' passed, ' + fail + ' failed');
  console.log('SW-IDLE-RELOAD: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('  FAIL threw: ' + (e && e.stack || e)); process.exit(1); });
