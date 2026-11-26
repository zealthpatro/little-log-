/* The one splash, judged frame by frame in a real browser.
 *
 * Opening the app is the most exposed moment Cubby has: TestFlight 2026.46.1 crashed at launch on every
 * iPhone, and the build before this one showed the iOS launch screen for 800 ms, then a blank cream
 * screen for up to 8 s on a cold start, then a separate loader card, then the first screen. This holds
 * the replacement to what it promises:
 *
 *   1  config: capacitor.config.json keeps the iOS launch screen up (launchAutoHide false) and something
 *      always takes it down: the splash hides it once its own face is painted, and native-bridge.js has
 *      a safety hide at about 8 s.
 *   2  in a real browser, every animation frame from the first one with a <body>:
 *        - never a visible loader (the old boot card, its spinner, the generic loader overlay)
 *        - never more than one splash, and the splash is shown once
 *        - never a blank frame: the splash or a real screen is always up
 *        - the splash is gone soon after the first real screen is painted
 *        - a boot that is over before 1.2 s shows only the art, no line; a slower one shows its lines
 *          one at a time
 *      for a cold signed-out boot on a slow connection, a warm one, and a signed-in boot (?e2e=1).
 *
 *   node tools/serve.js & node tools/splash_check.js http://localhost:8080
 */
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');
const dl = require('./gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = (process.argv[2] || 'http://localhost:8080').replace(/\/$/, '');
const ROOT = path.join(__dirname, '..');
const DAY = 86400000;
let pass = 0, fail = 0;
const ok = (c, what, got) => { if (c) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + (got !== undefined ? '\n         got: ' + JSON.stringify(got) : '')); } };

/* ---- 1. config ---- */
console.log('1. the launch screen waits for the page, and something always takes it down');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));
const ss = (cfg.plugins || {}).SplashScreen || {};
ok(ss.launchAutoHide === false, 'capacitor.config.json SplashScreen.launchAutoHide is false', ss.launchAutoHide);
const bridge = fs.readFileSync(path.join(ROOT, 'app', 'native-bridge.js'), 'utf8');
const safety = /setTimeout\(function \(\) \{\s*try \{ P\.SplashScreen && P\.SplashScreen\.hide && P\.SplashScreen\.hide\([^)]*\); \} catch \(e\) \{\}\s*\}, Math\.max\(0, (\d+) - /.exec(bridge);
ok(!!safety && +safety[1] >= 6000 && +safety[1] <= 10000, 'native-bridge.js hides it on a timer of about 8 s', safety && safety[1]);
ok(!/^\s*try \{ P\.SplashScreen && P\.SplashScreen\.hide && P\.SplashScreen\.hide\(\); \} catch/m.test(bridge), 'and no longer hides it the moment it runs, painted or not');
const html = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
const bodyAt = html.indexOf('\n<body>\n') + 1, splashAt = html.indexOf('<div id="cubbySplash"');
ok(splashAt > bodyAt && splashAt - bodyAt < 40, 'the splash is the first thing in <body>, so it paints from the first bytes', splashAt - bodyAt);
ok(/P\.hide\(\{fadeOutDuration:200\}\)/.test(html) && /function live\(\)\{[^]*hideNative\(\)/.test(html), 'the splash hides the launch screen once its face is painted');
// The web face must sit where the native one does, or the hand-over jumps. Both come from these numbers.
const gen = fs.readFileSync(path.join(ROOT, 'tools', 'gen_splash.py'), 'utf8');
const FRAC = +(/^FACE_FRAC = ([\d.]+)/m.exec(gen) || [])[1], CY = +(/^CENTRE_Y = ([\d.]+)/m.exec(gen) || [])[1];
const cssW = +(/#cubbySplash \.sp-face\{[^}]*width:calc\(([\d.]+) \* var\(--sp-S\)\)/.exec(html) || [])[1];
const cssY = +(/--sp-cy:calc\(50vh - ([\d.]+) \* var\(--sp-S\)\)/.exec(html) || [])[1];
const jsY = +(/\(sh\/2 - ([\d.]+)\*S - top\)/.exec(html) || [])[1];
ok(FRAC === cssW && Math.abs((0.5 - CY) - cssY) < 1e-9 && cssY === jsY, 'the web face has the native face\'s size and centre (gen_splash.py FACE_FRAC, CENTRE_Y)', { FRAC, CY, cssW, cssY, jsY });
const sw = fs.readFileSync(path.join(ROOT, 'app', 'sw.js'), 'utf8');
ok(/'\/app\/splash-face\.webp'/.test(sw), 'the face is in the service worker precache, so an offline launch has it');

/* ---- 2. frames ---- */
// Installed before the page's own scripts. One row per change of what is on screen, with the time.
const WATCH = () => {
  const LOADER = '.loader-ov,#loaderOv,.ll-boot,.ll-spin,#llAuthMsg,.loader-spin';
  const F = window.__F = { rows: [], lines: [], maxSplash: 0, firstBody: null };
  const opacity = (el) => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity); return o; };
  const vis = (el) => {
    if (!el || !el.isConnected) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || opacity(el) < 0.02) return false;
    const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0;
  };
  const screenUp = () => {
    const ov = document.getElementById('llAuthOv');
    if (ov) return !ov.classList.contains('ll-booting') && !!ov.firstElementChild && vis(ov);
    const app = document.getElementById('app');
    return !!(app && app.firstElementChild && !document.getElementById('seo-fallback'));
  };
  let last = '';
  const tick = () => {
    if (document.body) {
      if (F.firstBody === null) F.firstBody = Math.round(performance.now());
      const sps = document.querySelectorAll('#cubbySplash');
      F.maxSplash = Math.max(F.maxSplash, sps.length);
      const spVis = [...sps].filter(vis).length;
      const loaders = [...document.querySelectorAll(LOADER)].filter(vis).map((e) => e.id || e.className);
      const on = [...document.querySelectorAll('#cubbySplash .sp-line.on')].filter(vis);
      const txt = on.map((e) => e.textContent).join(' | ');
      if (txt && F.lines[F.lines.length - 1] !== txt) F.lines.push(txt);
      const row = [spVis, loaders.join(','), screenUp() ? 1 : 0, on.length];
      const sig = JSON.stringify(row);
      if (sig !== last) { last = sig; F.rows.push([Math.round(performance.now())].concat(row)); }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

const SEED = {
  babies: [{ id: 'b1', name: 'Aria', birth: Date.now() - 40 * DAY, sex: 'F', country: 'uk', routines: [] }],
  activeBabyId: 'b1', events: [{ id: 'e1', type: 'feed', time: Date.now() - 3600000, babyId: 'b1', side: 'L', dur: 12 }],
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', theme: 'light', seen: { install: 1, home: 1 } },
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, illnesses: [], pregnancy: null, notes: []
};

function judge(name, F, S, opts) {
  const rows = F.rows;
  ok(rows.length > 0 && rows[0][1] === 1, name + ': the first frame with a page in it shows the splash', rows.slice(0, 3));
  const loaders = rows.filter((r) => r[2]);
  ok(!loaders.length, name + ': never a visible loader', loaders.slice(0, 3));
  ok(F.maxSplash <= 1 && S && S.shows === 1, name + ': one splash, shown once', { max: F.maxSplash, shows: S && S.shows });
  const blank = rows.filter((r) => !r[1] && !r[3]);
  ok(!blank.length, name + ': never a blank frame (always the splash or a real screen)', blank.slice(0, 3));
  const up = rows.find((r) => r[3]);
  ok(!!up, name + ': a real screen came up', rows.slice(-4));
  const gone = rows.find((r) => up && r[0] >= up[0] && !r[1]);
  ok(!!gone && S && S.goneAt > 0 && gone[0] - up[0] <= 1500, name + ': the splash is gone within 1.5 s of the first screen', { up: up && up[0], gone: gone && gone[0], S });
  ok(!rows.some((r) => r[4] > 1), name + ': at most one line at a time');
  if (opts.fast) ok(up && up[0] < 1100 ? !F.lines.length : true, name + ': a boot over before 1.2 s shows only the art', { up: up && up[0], lines: F.lines });
  if (opts.slow) ok(F.lines.length >= 1 && up && up[0] > 1500, name + ': a slow boot shows its gentle lines', { up: up && up[0], lines: F.lines });
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const run = async (name, url, o) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    // Google's sign-in helper is not part of what is judged here, and the gate must not depend on it.
    await page.setRequestInterception(true);
    page.on('request', (r) => { const h = new URL(r.url()).hostname; if (/apis\.google\.com|gstatic|googleapis/.test(h)) r.abort(); else r.continue(); });
    if (o.seed) await page.evaluateOnNewDocument((s) => { if (!localStorage.getItem('little-log-v1')) { localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local'); } }, o.seed);
    if (o.warmFirst) { await page.goto(url, { waitUntil: 'load', timeout: 60000 }); await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, { timeout: 30000 }).catch(() => {}); }
    await page.evaluateOnNewDocument(WATCH);
    const cdp = await page.createCDPSession();
    if (o.slow) {
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 400 * 1024, uploadThroughput: 150 * 1024 });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    }
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 });
    try {
      await page.waitForFunction(() => window.__cubbySplash && window.__cubbySplash.goneAt > 0, { timeout: 60000 });
      await new Promise((r) => setTimeout(r, 300));
    } catch (e) {}
    const F = await page.evaluate(() => window.__F);
    const S = await page.evaluate(() => window.__cubbySplash || null);
    if (process.env.SPLASH_DEBUG) console.log(JSON.stringify({ name, F, S }));
    judge(name, F, S, o);
    await ctx.close();
  };
  console.log('2. every frame of the boot');
  try {
    await run('signed out, cold, slow connection', BASE + '/app/', { slow: true });
    await run('signed out, warm', BASE + '/app/', { warmFirst: true, fast: true });
    await run('signed in (?e2e=1)', BASE + '/app/?e2e=1&splashfade=1', { seed: SEED });
  } catch (e) { ok(false, 'the browser runs finished', String(e && e.stack || e)); }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nSPLASH: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
