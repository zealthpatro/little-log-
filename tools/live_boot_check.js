#!/usr/bin/env node
/* Does the app OPEN on production, in the engines families actually use?
 *
 * Push to main is deploy. Every other check here judges the tree before it ships; nothing opened the
 * shipped app afterwards in the engine an iPhone uses, so a release that throws at boot would be found
 * by a parent, not by us (the 2026.46.1 beta crashed at launch on every iPhone while every check was green).
 *
 * One pass asks production:
 *   - /app/ opened in headless Chromium AND WebKit (Playwright's WebKit is the engine inside iPhone
 *     Safari and the native app's WKWebView), at 390px and 320px wide, must reach its sign-in screen
 *     with ZERO uncaught errors or unhandled rejections;
 *   - the SIGNED-IN shell too, where most families boot: production's own files, served through a local
 *     mirror at 127.0.0.1 so the app's localhost-only ?e2e=1 boot (app/store-firebase.js) draws the shell
 *     from a seeded family with no credentials and no Firebase. The mirror forwards GETs only; every /api/
 *     call and every non-GET is answered locally, so nothing is written to production;
 *   - the served /app/sw.js CACHE must equal this checkout's, and EVERY url in its precache list (ASSETS)
 *     must answer 2xx: one 404 there and `addAll` rejects, the new worker never installs, and every
 *     installed app stays on the old build. In Chromium the worker must also really install: active, with
 *     the served CACHE in caches.keys();
 *   - /api/health and both apple-app-site-association paths must answer 200.
 * /api/usage (answered {"mode":"off"}), /api/step and /api/err (the app's own crash reports, app/crash.js) are
 * answered inside the browser, so a check never writes a usage row, a funnel step or a crash count in production.
 * A browser that cannot START is the runner's problem, not production's: it is reported as infra, and
 * --report writes no prod-down body for it.
 *
 *   node tools/live_boot_check.js [base]            one pass (default https://little-cubby.com)
 *   node tools/live_boot_check.js [base] --retry-minutes=5   retry every 30 s until green or time is up
 *                                                   (Cloudflare can take minutes to serve a new build)
 *   --engines=chromium,webkit   which engines (default both)
 *   --report=<file>             also write the failures as Markdown (the workflow's issue body)
 *   --self-test                 no browser: the judge, the HTTP half against a staged server, the wiring
 *   --self-test-browser         the browser half against THIS tree, with staged boot crashes (needs Playwright)
 *     --proven=<file>           also write the engines whose every case passed; the workflow judges
 *                               production only in those, so an engine that never proved it can go red (or
 *                               that falsely reds this tree) cannot open a prod-down issue
 *
 * Playwright comes from tools/node_modules (npm install --no-save --prefix tools playwright@1.62.1, then
 * node tools/node_modules/playwright/cli.js install chromium webkit). CUBBY_PLAYWRIGHT=<module dir> points elsewhere.
 * tools/live_nav_check.js runs one pass of this, so `node tools/gates.js --live` and the nightly do too;
 * .github/workflows/live-boot.yml runs it after every push to main and opens a 'prod-down' issue on red.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const CACHE_RE = /CACHE *= *'(little-log-v\d+)'/;
const WIDTHS = [390, 320];
const ENGINES = ['chromium', 'webkit'];
const AASA = ['/.well-known/apple-app-site-association', '/apple-app-site-association'];
/* The signed-out first screen draws these buttons (app/landing.js, app/store-firebase.js); a signed-in
   parent gets the shell's #scroll. The static crawlable block in index.html has no <button> at all, so
   a page whose scripts never ran cannot pass for booted. */
const SIGNIN_TEXT = /Continue with (Google|Apple)|sign-in code/i;
const BOOT_WAIT_MS = 25000;
const SETTLE_MS = 2500;
const SW_WAIT_MS = 20000;
/* The family the signed-in boot draws (the same shape tools/uitest.js seeds). */
const SEED_NAME = 'Cubby Boot Check';
const SEED = {
  babies: [{ id: 'b1', name: SEED_NAME, birth: 0, sex: 'F', routines: [] }],
  activeBabyId: 'b1', events: [],
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', theme: 'light', seen: { home: 1, log: 1, growth: 1, album: 1, health: 1 } },
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, illnesses: [], pregnancy: null, notes: [],
};
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1 cubby-live-boot';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36 cubby-live-boot';

const repoCache = (root = ROOT) => { const m = CACHE_RE.exec(fs.readFileSync(path.join(root, 'app', 'sw.js'), 'utf8')); return m ? m[1] : null; };

/* ---------- the judge: every rule in one place, so the self-test can hold each one red ---------- */
const ok2xx = (s) => s >= 200 && s < 300;
function judge(r) {
  const why = [];
  for (const h of r.http || []) {
    if (h.status !== 200) why.push(h.path + ' answered ' + (h.status || h.error || 'nothing') + ', not 200');
  }
  if (!r.repoCache) why.push('this checkout has no CACHE in app/sw.js');
  else if (r.servedCache !== r.repoCache) why.push('served /app/sw.js CACHE is ' + (r.servedCache || 'missing') + ', this checkout is ' + r.repoCache);
  if (r.servedCache && !(r.precache || []).length) why.push('served /app/sw.js has no precache list (ASSETS) that could be read');
  for (const a of r.precache || []) {
    if (!ok2xx(a.status)) why.push('precache ' + a.path + ' answered ' + (a.status || a.error || 'nothing') + ': the new service worker cannot install (addAll rejects), so every installed app stays on the old build');
  }
  for (const b of r.boots || []) {
    const at = b.engine + ' ' + b.width + 'px' + (b.mode === 'signed-in' ? ' signed-in' : '');
    if (b.launchError) { why.push(at + ': could not start the browser: ' + b.launchError); continue; }
    if (!b.reached) why.push(at + ': never reached ' + (b.mode === 'signed-in' ? 'the signed-in app shell' : 'the sign-in screen or the app shell') + ' in ' + (BOOT_WAIT_MS / 1000) + ' s' + (b.navError ? ' (' + b.navError + ')' : ''));
    for (const e of b.errors || []) why.push(at + ': uncaught ' + e);
    if (b.sw && !(b.sw.active && r.servedCache && (b.sw.caches || []).includes(r.servedCache))) {
      why.push(at + ': the service worker never installed in ' + (SW_WAIT_MS / 1000) + ' s (active: ' + !!b.sw.active + ', caches: ' + ((b.sw.caches || []).join(', ') || 'none') + (b.sw.error ? ', ' + b.sw.error : '') + ')');
    }
  }
  if (!(r.boots || []).length) why.push('no browser opened the app');
  return why;
}
/* A browser that could not start says nothing about production: the runner's install or network failed. */
const isInfra = (w) => /: could not start the browser: /.test(w) || w === 'no browser opened the app';
const classify = (why) => ({ prod: why.filter((w) => !isInfra(w)), infra: why.filter(isInfra) });

/* ---------- the HTTP half: node:http(s), no browser ---------- */
function get(url, timeout = 15000) {
  const mod = url.startsWith('https:') ? require('https') : http;
  return new Promise((resolve) => {
    const req = mod.get(url, { headers: { 'user-agent': 'cubby-live-boot', 'cache-control': 'no-cache' }, timeout }, (res) => {
      let body = ''; res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('timeout', () => req.destroy(new Error('timed out after ' + timeout / 1000 + ' s')));
    req.on('error', (e) => resolve({ status: 0, error: e.message, body: '' }));
  });
}

/* The status a browser's fetch would end on: redirects followed (up to 5), as Cache.addAll does. */
async function finalStatus(url, hops = 5) {
  const mod = url.startsWith('https:') ? require('https') : http;
  const r = await new Promise((resolve) => {
    const req = mod.get(url, { headers: { 'user-agent': 'cubby-live-boot', 'cache-control': 'no-cache' }, timeout: 15000 }, (res) => {
      res.resume(); res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location }));
    });
    req.on('timeout', () => req.destroy(new Error('timed out after 15 s')));
    req.on('error', (e) => resolve({ status: 0, error: e.message }));
  });
  if (r.status >= 300 && r.status < 400 && r.location && hops > 0) return finalStatus(new URL(r.location, url).href, hops - 1);
  return r;
}
/* The precache list of a served sw.js: the string literals inside `const ASSETS = [ ... ];`. */
function assetsOf(sw) {
  const m = /const ASSETS = \[([\s\S]*?)\];/.exec(sw || '');
  if (!m) return [];
  const body = m[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return [...body.matchAll(/'([^']+)'|"([^"]+)"/g)].map((x) => x[1] || x[2]);
}

async function httpHalf(base) {
  const out = [];
  for (const p of ['/api/health', ...AASA]) {
    const r = await get(base + p);
    out.push({ path: p, status: r.status, error: r.error });
  }
  const sw = await get(base + '/app/sw.js?live-boot=' + Date.now());
  const m = CACHE_RE.exec(sw.body || '');
  const servedCache = m ? m[1] : null;
  const precache = [];
  const list = servedCache ? assetsOf(sw.body) : [];
  for (let i = 0; i < list.length; i += 6) {
    await Promise.all(list.slice(i, i + 6).map(async (p) => {
      const r = await finalStatus(new URL(p, base + '/app/sw.js').href);
      precache.push({ path: p, status: r.status, error: r.error });
    }));
  }
  return { http: out, servedCache, precache };
}

/* A local mirror of production for the signed-in boot: GETs are forwarded byte for byte (status and type
   kept); /api/ and every non-GET are answered here and never reach production. 127.0.0.1 is the one host
   the app's ?e2e=1 boot accepts, which is what lets production's own code draw the signed-in shell. */
function mirror(base) {
  const srv = http.createServer((req, res) => {
    const u = req.url || '/';
    if (req.method !== 'GET' || u.startsWith('/api/')) {
      const usage = u.startsWith('/api/usage');
      res.writeHead(usage ? 200 : 204, usage ? { 'content-type': 'application/json' } : {}); res.end(usage ? '{"mode":"off"}' : ''); return;
    }
    const target = base + u, mod = target.startsWith('https:') ? require('https') : http;
    const up = mod.get(target, { headers: { 'user-agent': 'cubby-live-boot', 'cache-control': 'no-cache' }, timeout: 20000 }, (r) => {
      const h = { 'cache-control': 'no-store' };
      if (r.headers['content-type']) h['content-type'] = r.headers['content-type'];
      if (r.headers.location) h.location = String(r.headers.location).replace(base, '');
      res.writeHead(r.statusCode, h); r.pipe(res);
    });
    up.on('timeout', () => up.destroy(new Error('timeout')));
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, base: 'http://127.0.0.1:' + srv.address().port })));
}

/* ---------- the browser half ---------- */
function loadPlaywright() {
  const tries = [process.env.CUBBY_PLAYWRIGHT, path.join(__dirname, 'node_modules', 'playwright'), 'playwright'].filter(Boolean);
  for (const t of tries) { try { return require(t); } catch (_) { /* next */ } }
  return null;
}
const INSTALL = 'Playwright is not installed: npm install --no-save --prefix tools playwright@1.62.1 && node tools/node_modules/playwright/cli.js install chromium webkit';

/* Errors are caught by the page's own listeners, installed before any app script, so every engine reports
   the same thing: an uncaught throw and an unhandled rejection. Console noise (a CSP refusal of the
   beacon Cloudflare injects, a failed image) is not a crash and is not counted. */
const LISTEN = `(() => {
  window.__bootErrors = [];
  const push = (s) => { try { window.__bootErrors.push(String(s).slice(0, 300)); } catch (_) {} };
  addEventListener('error', (e) => { if (e && e.target && e.target !== window) return; push((e.error && e.error.stack) ? (e.message + ' at ' + String(e.error.stack).split('\\n')[1]) : (e.message || 'error') + (e.filename ? ' (' + e.filename + ':' + e.lineno + ')' : '')); }, true);
  /* Name and message first, then where: Chromium's stack starts with "Error: message", but WebKit's and Firefox's
     stack is frames only ("global code@...landing.js:553:25"), so a stack alone loses the message in WebKit. */
  addEventListener('unhandledrejection', (e) => { const r = e.reason;
    if (!r || typeof r !== 'object') { push('unhandled rejection: ' + String(r)); return; }
    const head = String(r.name || 'Error') + ': ' + String(r.message == null ? '' : r.message);
    const at = String(r.stack || '').split('\\n').map((l) => l.trim()).find((l) => l && l.indexOf(head) !== 0) || '';
    push('unhandled rejection: ' + head + (at ? ' at ' + at : '')); });
})();`;

/* One boot. mode 'signed-out': base + '/app/' as a stranger opens it. mode 'signed-in': base through a local
   mirror, ?e2e=1, with a seeded family, which must reach the shell (#scroll, the seeded baby's name drawn, no
   sign-in button). swCheck: also wait for the service worker to install (active, the served CACHE in caches). */
async function bootOne(pw, engine, base, width, stage, { mode = 'signed-out', swCache = null } = {}) {
  const res = { engine, width, mode, reached: null, errors: [] };
  let browser, mir;
  try { browser = await pw[engine].launch({ headless: true }); } catch (e) { res.launchError = String(e.message || e).split('\n')[0]; return res; }
  try {
    const ctx = await browser.newContext({
      viewport: { width, height: width === 320 ? 568 : 844 }, isMobile: engine !== 'firefox', hasTouch: true,
      userAgent: engine === 'webkit' ? IPHONE_UA : ANDROID_UA,
      serviceWorkers: mode === 'signed-in' ? 'block' : 'allow',
    });
    await ctx.addInitScript(LISTEN);
    await ctx.route('**/api/usage**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"mode":"off"}' }));
    await ctx.route('**/api/step**', (r) => r.fulfill({ status: 204, body: '' }));
    await ctx.route('**/api/err**', (r) => r.fulfill({ status: 204, body: '' }));
    let url = base + '/app/';
    if (mode === 'signed-in') {
      mir = await mirror(base);
      url = mir.base + '/app/?e2e=1';
      await ctx.addInitScript(({ seed }) => {
        try { if (!localStorage.getItem('little-log-v1')) { localStorage.setItem('little-log-v1', seed); localStorage.setItem('cubby-quick-uid', 'local'); } } catch (_) {}
      }, { seed: JSON.stringify({ ...SEED, babies: SEED.babies.map((b) => ({ ...b, birth: Date.now() - 120 * 86400000 })) }) });
    }
    if (stage) await stage(ctx);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => { res._pe = (res._pe || []).concat(String(e.message || e).slice(0, 300)); });
    try { await page.goto(url, { waitUntil: 'load', timeout: 60000 }); } catch (e) { res.navError = String(e.message || e).split('\n')[0]; }
    const deadline = Date.now() + BOOT_WAIT_MS;
    while (!res.reached && Date.now() < deadline) {
      res.reached = await page.evaluate(({ src, signedIn, name }) => {
        const re = new RegExp(src, 'i');
        const seen = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
        const signInButton = [...document.querySelectorAll('button')].some((b) => seen(b) && re.test(b.textContent || ''));
        const s = document.getElementById('scroll');
        if (signedIn) return (s && seen(s) && !signInButton && (document.body.innerText || '').includes(name)) ? 'shell' : null;
        if (signInButton) return 'sign-in';
        if (s && seen(s)) return 'app';
        return null;
      }, { src: SIGNIN_TEXT.source, signedIn: mode === 'signed-in', name: SEED_NAME }).catch(() => null);
      if (!res.reached) await page.waitForTimeout(500);
    }
    await page.waitForTimeout(SETTLE_MS); // a crash right after first paint still counts
    if (swCache !== null && res.reached) {
      const until = Date.now() + SW_WAIT_MS;
      do {
        res.sw = await page.evaluate(async () => {
          try {
            const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
            return { active: !!(reg && reg.active && reg.active.state === 'activated'), caches: await caches.keys() };
          } catch (e) { return { active: false, caches: [], error: String(e && e.message || e).slice(0, 120) }; }
        }).catch((e) => ({ active: false, caches: [], error: String(e.message || e).split('\n')[0] }));
        if (res.sw.active && res.sw.caches.includes(swCache)) break;
        await page.waitForTimeout(1000);
      } while (Date.now() < until);
    }
    const own = await page.evaluate(() => window.__bootErrors || []).catch(() => []);
    /* The listeners see what the page sees; pageerror catches anything thrown before they could run. */
    res.errors = [...new Set([...own, ...(res._pe || []).filter((m) => !own.some((o) => o.includes(m.split('\n')[0])))])];
    delete res._pe;
  } finally { await browser.close().catch(() => {}); if (mir) mir.srv.close(); }
  return res;
}

/* Every engine, both widths, signed out and signed in. The worker install is watched once per engine where
   Playwright drives service workers (Chromium), at 390 signed out. */
const MODES = ['signed-out', 'signed-in'];
async function browserHalf(base, engines, stage, servedCache, { modes = MODES, widths = WIDTHS } = {}) {
  const pw = loadPlaywright();
  if (!pw) return engines.flatMap((engine) => modes.flatMap((mode) => widths.map((width) => ({ engine, width, mode, launchError: INSTALL }))));
  const boots = [];
  for (const engine of engines) for (const mode of modes) for (const width of widths) {
    const swCache = engine === 'chromium' && mode === 'signed-out' && width === WIDTHS[0] ? (servedCache || '') : null;
    boots.push(await bootOne(pw, engine, base, width, stage, { mode, swCache }));
  }
  return boots;
}

async function checkOnce(base, { engines = ENGINES, root = ROOT, stage, modes, widths } = {}) {
  const h = await httpHalf(base);
  const boots = await browserHalf(base, engines, stage, h.servedCache, { modes, widths });
  const r = { ...h, repoCache: repoCache(root), boots };
  return { result: r, why: judge(r) };
}

function print(base, r, why) {
  console.log('\napp boot, against ' + base);
  for (const h of r.http) console.log('  ' + (h.status === 200 ? 'ok  ' : 'FAIL') + ' ' + h.path + ' ' + (h.status || h.error));
  console.log('  ' + (r.servedCache === r.repoCache ? 'ok  ' : 'FAIL') + ' sw CACHE served ' + r.servedCache + ', checkout ' + r.repoCache);
  const badPre = (r.precache || []).filter((a) => !ok2xx(a.status));
  console.log('  ' + ((r.precache || []).length && !badPre.length ? 'ok  ' : 'FAIL') + ' precache: ' + (r.precache || []).length + ' url(s), ' + badPre.length + ' not 2xx');
  for (const b of r.boots) console.log('  ' + (!b.launchError && b.reached && !b.errors.length ? 'ok  ' : 'FAIL') + ' ' + b.engine + ' ' + b.width + 'px ' + (b.mode || 'signed-out') + ': '
    + (b.launchError ? b.launchError : (b.reached ? 'reached ' + b.reached : 'did not reach the first screen') + ', ' + b.errors.length + ' uncaught'
    + (b.sw ? ', service worker ' + (b.sw.active ? 'active' : 'NOT active') + ' [' + (b.sw.caches || []).join(', ') + ']' : '')));
  for (const w of why) console.log('    - ' + w);
}

async function live(base, { retryMinutes = 0, engines = ENGINES, report } = {}) {
  const until = Date.now() + retryMinutes * 60000;
  let attempt = 0, last;
  for (;;) {
    attempt++;
    last = await checkOnce(base, { engines });
    print(base, last.result, last.why);
    if (!last.why.length || Date.now() + 30000 > until) break;
    console.log('  attempt ' + attempt + ' red; Cloudflare may still be serving the last build. Again in 30 s.');
    await new Promise((r) => setTimeout(r, 30000));
  }
  const ok = !last.why.length;
  const { prod, infra } = classify(last.why);
  /* Only a PRODUCTION finding writes the report the workflow files as a prod-down issue. A runner that could
     not start a browser fails the job (somebody must look) but never claims production is down. */
  console.log('\nLIVE-BOOT: ' + (ok ? 'PASS' : prod.length ? 'FAIL' : 'INFRA (no browser started; production was not judged)') + ' after ' + attempt + ' attempt(s)');
  if (report && prod.length) {
    fs.writeFileSync(report, ['The live app did not open cleanly after ' + attempt + ' attempt(s) against ' + base + '.', '',
      ...prod.map((w) => '- ' + w), ...infra.map((w) => '- (runner, not production) ' + w), '',
      'Runbook: OPERATIONS.md, "If the app crashes after a release".'].join('\n') + '\n');
  }
  return ok ? 0 : 1;
}

/* ---------- a staged production: this tree's files, plus a Worker stand-in whose answers each case sets ---------- */
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
function stagedServer(over = {}) {
  const srv = http.createServer((req, res) => {
    const p = decodeURIComponent((req.url || '/').split('?')[0]);
    if (over[p]) { const o = over[p]; res.writeHead(o.status, { 'content-type': o.type || 'application/json' }); res.end(o.body || ''); return; }
    if (p === '/api/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); return; }
    if (AASA.includes(p)) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"applinks":{}}'); return; }
    let fp = path.join(ROOT, p);
    if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    try { if (fs.statSync(fp).isDirectory()) fp = path.join(fp, 'index.html'); } catch (_) {}
    fs.readFile(fp, (err, data) => {
      if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('404'); return; }
      res.writeHead(200, { 'content-type': TYPES[path.extname(fp)] || 'application/octet-stream' }); res.end(data);
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, base: 'http://127.0.0.1:' + srv.address().port })));
}

function tally() {
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 300) : '')); } };
  return { ok, fails: () => fail, done: (label) => { console.log('\n  ' + pass + ' passed, ' + fail + ' failed\n' + label + ': ' + (fail ? 'FAIL' : 'PASS')); return fail; } };
}

async function selfTest() {
  const t = tally(), ok = t.ok;
  console.log('\nlive-boot self-test (no browser): each rule held red, then green\n');
  const green = { http: ['/api/health', ...AASA].map((p) => ({ path: p, status: 200 })), servedCache: 'little-log-v9', repoCache: 'little-log-v9',
    precache: ['/app/', '/app/landing.js'].map((p) => ({ path: p, status: 200 })),
    boots: ENGINES.flatMap((engine) => MODES.flatMap((mode) => WIDTHS.map((width) => ({ engine, width, mode, reached: mode === 'signed-in' ? 'shell' : 'sign-in', errors: [],
      ...(engine === 'chromium' && mode === 'signed-out' && width === 390 ? { sw: { active: true, caches: ['little-log-v9'] } } : {}) })))) };
  const clone = () => JSON.parse(JSON.stringify(green));
  const boot = (r, engine, width, mode = 'signed-out') => r.boots.find((b) => b.engine === engine && b.width === width && b.mode === mode);
  ok('a clean boot everywhere passes', judge(green).length === 0, judge(green));
  let r = clone(); boot(r, 'webkit', 320).errors = ['TypeError: x is undefined'];
  ok('one uncaught error in WebKit at 320px fails, and says where', judge(r).some((w) => /^webkit 320px: uncaught TypeError/.test(w)), judge(r));
  r = clone(); boot(r, 'chromium', 390).reached = null;
  ok('a page that never reaches the first screen fails', judge(r).some((w) => /chromium 390px: never reached/.test(w)), judge(r));
  r = clone(); boot(r, 'webkit', 390, 'signed-in').errors = ['TypeError: cannot read renderHome'];
  ok('an uncaught error in the SIGNED-IN shell fails, named signed-in', judge(r).some((w) => /^webkit 390px signed-in: uncaught TypeError/.test(w)), judge(r));
  r = clone(); boot(r, 'chromium', 320, 'signed-in').reached = null;
  ok('a signed-in shell that never draws fails', judge(r).some((w) => /chromium 320px signed-in: never reached the signed-in app shell/.test(w)), judge(r));
  r = clone(); boot(r, 'webkit', 390).launchError = INSTALL;
  ok('an engine that cannot start fails (a missing WebKit is never a pass)', judge(r).some((w) => /could not start/.test(w)), judge(r));
  r = clone(); r.boots = [];
  ok('no browser at all fails', judge(r).length > 0);
  r = clone(); r.servedCache = 'little-log-v8'; boot(r, 'chromium', 390).sw.caches = ['little-log-v8'];
  ok('a served CACHE behind the checkout fails', judge(r).some((w) => /CACHE is little-log-v8/.test(w)), judge(r));
  r = clone(); r.servedCache = null;
  ok('no CACHE in the served sw.js fails', judge(r).some((w) => /CACHE is missing/.test(w)));
  for (const p of ['/api/health', ...AASA]) {
    r = clone(); r.http.find((h) => h.path === p).status = 404;
    ok(p + ' answering 404 fails', judge(r).some((w) => w.startsWith(p + ' answered 404')), judge(r));
  }
  r = clone(); r.precache[1].status = 404;
  ok('a precached url answering 404 fails, named (the new worker could never install)', judge(r).some((w) => /^precache \/app\/landing\.js answered 404: the new service worker cannot install/.test(w)), judge(r));
  r = clone(); r.precache = [];
  ok('a served sw.js with no readable precache list fails', judge(r).some((w) => /no precache list/.test(w)), judge(r));
  r = clone(); boot(r, 'chromium', 390).sw = { active: false, caches: [] };
  ok('a service worker that never installs in the browser fails', judge(r).some((w) => /chromium 390px: the service worker never installed/.test(w)), judge(r));
  r = clone(); boot(r, 'chromium', 390).sw = { active: true, caches: ['little-log-v8'] };
  ok('an active worker still holding the OLD cache fails', judge(r).some((w) => /never installed.*little-log-v8/.test(w)), judge(r));
  r = clone(); boot(r, 'webkit', 390).launchError = INSTALL; boot(r, 'webkit', 320).launchError = INSTALL;
  let c = classify(judge(r));
  ok('a browser that cannot start is infra, not production', c.prod.length === 0 && c.infra.length === 2, c);
  r.http[0].status = 500; c = classify(judge(r));
  ok('and a real production finding beside it is still production', c.prod.length === 1 && /api\/health answered 500/.test(c.prod[0]) && c.infra.length === 2, c);

  console.log('\nthe HTTP half against a staged production (this tree\'s files)\n');
  const cache = repoCache();
  const listed = assetsOf(fs.readFileSync(path.join(ROOT, 'app', 'sw.js'), 'utf8'));
  ok('this tree\'s precache list is read (' + listed.length + ' urls, /app/ and the offline illustration among them)', listed.length > 10 && listed.includes('/app/') && listed.includes('/app/spot-art/offline_balloon.webp'), listed);
  let s = await stagedServer();
  let h = await httpHalf(s.base); s.srv.close();
  ok('this tree served as-is: health and both AASA 200, CACHE ' + cache + ' read back', h.http.every((x) => x.status === 200) && h.servedCache === cache, h.http);
  ok('and every precached url answers 2xx (' + h.precache.length + ' of ' + listed.length + ')', h.precache.length === listed.length && h.precache.every((a) => ok2xx(a.status)), h.precache.filter((a) => !ok2xx(a.status)));
  s = await stagedServer({ '/app/spot-art/offline_balloon.webp': { status: 404, type: 'text/plain', body: '404' } });
  h = await httpHalf(s.base); s.srv.close();
  ok('a precache-only asset 404ing in production is RED, named (rsk-probe2 was green here)', judge({ ...green, ...h, repoCache: cache, servedCache: h.servedCache, boots: green.boots.map((b) => (b.sw ? { ...b, sw: { active: true, caches: [cache] } } : b)) })
    .some((w) => /^precache \/app\/spot-art\/offline_balloon\.webp answered 404/.test(w)), h.precache.filter((a) => !ok2xx(a.status)));
  s = await stagedServer({ '/app/index.html': { status: 302, type: 'text/plain', body: '' } });
  h = await httpHalf(s.base); s.srv.close();
  ok('a redirect with nowhere to go is not 2xx either', h.precache.some((a) => a.path === '/app/index.html' && !ok2xx(a.status)), h.precache.find((a) => a.path === '/app/index.html'));
  s = await stagedServer({ '/api/health': { status: 500, body: '{"ok":false}' } });
  h = await httpHalf(s.base); s.srv.close();
  ok('a health check answering 500 is read as 500', h.http[0].status === 500, h);
  s = await stagedServer({ '/.well-known/apple-app-site-association': { status: 404, type: 'text/html', body: '<h1>That page moved or never existed</h1>' } });
  h = await httpHalf(s.base); s.srv.close();
  ok('a missing AASA is read as 404', h.http[1].status === 404, h);
  s = await stagedServer({ '/app/sw.js': { status: 200, type: 'text/javascript', body: "const CACHE = 'little-log-v1';" } });
  h = await httpHalf(s.base); s.srv.close();
  ok('an old sw.js is read as its own CACHE', h.servedCache === 'little-log-v1', h);
  h = await httpHalf('http://127.0.0.1:9'); // nothing listens on the discard port
  ok('a host that does not answer is a failure, not a pass', judge({ ...green, ...h }).length >= 4, judge({ ...green, ...h }));

  console.log('\nthe report: production findings only\n');
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cubby-live-boot-'));
  const rep = path.join(tmp, 'report.md');
  const quiet = async (fn) => { const o = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = o; } };
  s = await stagedServer();
  let code = await quiet(() => live(s.base, { engines: ['no-such-engine'], report: rep })); s.srv.close();
  ok('a run where no browser could start fails the job but writes NO prod-down report (runner, not production)', code === 1 && !fs.existsSync(rep));
  s = await stagedServer({ '/api/health': { status: 500, body: '{"ok":false}' } });
  code = await quiet(() => live(s.base, { engines: ['no-such-engine'], report: rep })); s.srv.close();
  const body = fs.existsSync(rep) ? fs.readFileSync(rep, 'utf8') : '';
  ok('a production finding beside it does write the report, with the runner lines marked', code === 1 && /- \/api\/health answered 500/.test(body) && /\(runner, not production\) /.test(body), body);
  fs.rmSync(tmp, { recursive: true, force: true });

  console.log('\nwiring\n');
  /* The page's rejection listener, run here on reasons shaped as each engine makes them. WebKit's Error.stack is
     frames only, so a line built from the stack alone lost the message there (PR #38's first CI run: the
     staged rejection was reported as "global code@.../landing.js:553:25" and the named check went red). */
  {
    const fired = [];
    const on = {};
    const sandbox = { window: {}, addEventListener: (t, f) => { on[t] = f; } };
    new Function('window', 'addEventListener', LISTEN)(sandbox.window, sandbox.addEventListener);
    const named = (w) => /unhandled rejection.*cubby-staged-rejection/.test(w);
    on.unhandledrejection({ reason: { name: 'Error', message: 'cubby-staged-rejection', stack: 'global code@http://127.0.0.1/app/landing.js:553:25' } });
    on.unhandledrejection({ reason: { name: 'Error', message: 'cubby-staged-rejection', stack: 'Error: cubby-staged-rejection\n    at http://127.0.0.1/app/landing.js:553:25' } });
    on.unhandledrejection({ reason: { name: 'Error', message: '', stack: 'global code@http://127.0.0.1/app/landing.js:553:25' } });
    fired.push(...sandbox.window.__bootErrors);
    ok('a WebKit-shaped rejection (stack of frames only) is reported with its name and message, and where', named(fired[0]) && /landing\.js:553/.test(fired[0]), fired[0]);
    ok('a Chromium-shaped rejection likewise, the message not doubled', named(fired[1]) && fired[1].split('cubby-staged-rejection').length === 2 && /landing\.js:553/.test(fired[1]), fired[1]);
    ok('(companion) a rejection with no message does not pass for the named one', !named(fired[2]) && /^unhandled rejection: Error: /.test(fired[2]), fired[2]);
  }
  /* A check that opens production must not count as a family: the two first-party write beacons a page can
     send without a tap (usage batches, funnel steps, crash reports) are answered inside the browser and never reach the Worker. */
  const me = fs.readFileSync(__filename, 'utf8');
  const bootSrc = me.slice(me.indexOf('async function bootOne('), me.indexOf('const MODES = '));
  for (const ep of ['/api/usage', '/api/step', '/api/err']) {
    ok('the boot answers ' + ep + ' itself, so a check never writes a row in production', new RegExp("ctx\\.route\\('\\*\\*" + ep.replace(/\//g, '\\/') + "\\*\\*'[^\\n]*fulfill\\(").test(bootSrc));
  }
  const mirSrc = me.slice(me.indexOf('function mirror('), me.indexOf('/* ---------- the browser half'));
  const guard = mirSrc.slice(mirSrc.indexOf("if (req.method !== 'GET' || u.startsWith('/api/'))"), mirSrc.indexOf('const target'));
  ok('the signed-in mirror forwards GETs only and answers every /api/ call itself (it returns before the one forward)', guard.length > 40 && /res\.end\(/.test(guard) && /return;/.test(guard)
    && !/mod\.get\(/.test(guard) && (mirSrc.match(/mod\.get\(/g) || []).length === 1, guard || mirSrc.slice(0, 300));
  const nav = fs.readFileSync(path.join(__dirname, 'live_nav_check.js'), 'utf8');
  const navLive = nav.slice(nav.indexOf('async function live()'), nav.indexOf('function selfTest()'));
  ok('tools/live_nav_check.js runs a pass of this in its live half (gates.js --live and the nightly)', /require\('\.\/live_boot_check'\)/.test(navLive) && /\.checkOnce\(BASE/.test(navLive));
  const wfPath = path.join(ROOT, '.github', 'workflows', 'live-boot.yml');
  const wf = fs.existsSync(wfPath) ? fs.readFileSync(wfPath, 'utf8') : '';
  /* Steps by name, with shell line continuations joined, so each assertion reads ONE step. */
  const steps = wf.split(/\n      - /).slice(1).map((x) => x.replace(/[ \t]*\\\n\s*/g, ' '));
  const step = (re) => steps.find((x) => re.test(x.split('\n')[0])) || '';
  const install = step(/Playwright with Chromium and WebKit/), selfS = step(/can go red/), liveS = step(/Production opens clean/), issue = step(/Open a prod-down issue/);
  ok('the post-deploy workflow exists', !!wf);
  ok('it runs on push to main and by hand', /push:\s*\n\s*branches:\s*\[main\]/.test(wf) && /workflow_dispatch/.test(wf), wf.slice(0, 200));
  ok('it also runs on PRs that touch the app or this check, so WebKit and Chromium are proven BEFORE a merge', /pull_request:\s*\n\s*paths:[\s\S]*?'app\/\*\*'[\s\S]*?'tools\/live_boot_check\.js'[\s\S]*?'\.github\/workflows\/live-boot\.yml'/.test(wf));
  ok('a PR run never judges production or files an issue', /github\.event_name != 'pull_request'/.test(liveS.split('run:')[0]) && /github\.event_name != 'pull_request'/.test(issue.split('run:')[0]), liveS.split('run:')[0]);
  ok('runs of different refs never cancel each other (a PR cannot cancel main\'s check)', /group: live-boot-\$\{\{ github\.ref \}\}/.test(wf));
  ok('it installs both engines, in a step the later steps can name', /id: install/.test(install) && /playwright(\/cli\.js)? install[^\n]*(chromium[^\n]*webkit|webkit[^\n]*chromium)/.test(install));
  ok('it proves its own red first (--self-test-browser), writing the engines that proved it', /--self-test-browser --proven=proven-engines\.txt/.test(selfS) && wf.indexOf('--self-test-browser') < wf.indexOf('--retry-minutes=5'));
  ok('production is judged only in the engines that proved themselves', /ENGINES=\$\(cat proven-engines\.txt/.test(liveS) && /--engines="\$ENGINES"/.test(liveS) && /\[ -n "\$ENGINES" \] \|\| \{[^}]*exit 1; \}/.test(liveS), liveS);
  ok('production is judged only when the browsers installed (a failed install is the runner, not prod-down)', /if: [^\n]*steps\.install\.outcome == 'success'/.test(liveS), liveS.split('\n')[1]);
  ok('it retries for propagation, up to 5 minutes', /--retry-minutes=5\b/.test(liveS) && /--report=live-boot-report\.md/.test(liveS));
  ok('a red opens a prod-down issue: after a failed live step, only from a written report', /if: failure\(\) && steps\.live\.outcome == 'failure'/.test(issue)
    && /\[ -f live-boot-report\.md \] \|\| \{[^}]*exit 0; \}/.test(issue) && issue.indexOf('[ -f live-boot-report.md ]') < issue.indexOf('gh '), issue.slice(0, 300));
  ok('labelled prod-down and assigned to the owner (the mail is the alarm)', /gh issue create --title "prod-down: [^"]*" --label prod-down --assignee "\$OWNER" --body-file live-boot-report\.md/.test(issue), issue);
  ok('an open prod-down issue gets a comment instead of a second issue', /gh issue list --label prod-down --state open/.test(issue) && /gh issue comment "\$OPEN" --body-file live-boot-report\.md/.test(issue));
  ok('it never edits gates.yml\'s jobs (separate file)', path.basename(wfPath) !== 'gates.yml');
  return t.done('LIVE-BOOT SELF-TEST');
}

/* The browser half, held red on THIS tree: each stage breaks the boot one way, in each engine Playwright has.
   An engine is PROVEN only when every one of its cases passed: this tree boots clean (no false red), and each
   staged break goes red. --proven=<file> writes those engines; the workflow judges production only in them. */
async function selfTestBrowser({ proven } = {}) {
  const t = tally(), ok = t.ok;
  const pw = loadPlaywright();
  console.log('\nlive-boot browser self-test: this tree in a staged production, then staged boot crashes\n');
  if (proven) fs.writeFileSync(proven, '');
  if (!pw) { ok('Playwright is installed', false, INSTALL); return t.done('LIVE-BOOT BROWSER SELF-TEST'); }
  const engines = (process.env.CUBBY_BOOT_ENGINES || ENGINES.join(',')).split(',');
  const s = await stagedServer();
  /* The precache-only illustration 404s here: the page boots, but `addAll` rejects (rsk-probe2). */
  const s404 = await stagedServer({ '/app/spot-art/offline_balloon.webp': { status: 404, type: 'text/plain', body: '404' } });
  const appendTo = (file, js) => async (ctx) => ctx.route('**/app/' + file, async (route) => {
    const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()) + '\n' + js });
  });
  const editIndex = (from, to) => async (ctx) => ctx.route((u) => u.pathname === '/app/' || u.pathname === '/app/index.html', async (route) => {
    const res = await route.fetch(); route.fulfill({ response: res, body: (await res.text()).replace(from, to) });
  });
  const one = { widths: [WIDTHS[0]] };
  const ANCHOR = 'function renderHome(){';
  ok('the shell-crash stage has its anchor in app/index.html (' + ANCHOR + ')', fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8').includes(ANCHOR));
  const good = [];
  try {
    for (const engine of engines) {
      const before = t.fails();
      let r = await checkOnce(s.base, { engines: [engine] });
      ok(engine + ': this tree boots clean, signed out and signed in, at 390 and 320' + (engine === 'chromium' ? ', and its service worker installs' : ''), r.why.length === 0, r.why);
      r = await checkOnce(s.base, { engines: [engine], modes: ['signed-out'], ...one, stage: appendTo('landing.js', "throw new Error('cubby-staged-boot-crash');") });
      ok(engine + ': a throw at boot fails, named', r.why.some((w) => /uncaught .*cubby-staged-boot-crash/.test(w)), r.why);
      r = await checkOnce(s.base, { engines: [engine], modes: ['signed-out'], ...one, stage: appendTo('landing.js', "Promise.reject(new Error('cubby-staged-rejection'));") });
      ok(engine + ': an unhandled rejection at boot fails, named', r.why.some((w) => /unhandled rejection.*cubby-staged-rejection/.test(w)), r.why);
      /* The page with no script in it: only the static crawlable block, which must never pass for booted. */
      r = await checkOnce(s.base, { engines: [engine], ...one, stage: async (ctx) => ctx.route((u) => u.pathname === '/app/', async (route) => {
        const res = await route.fetch(); route.fulfill({ response: res, body: (await res.text()).replace(/<script\b[\s\S]*?<\/script>/gi, '') });
      }) });
      ok(engine + ': a first screen that never draws (no script ran) fails, signed out and signed in', r.why.some((w) => /^\S+ 390px: never reached/.test(w)) && r.why.some((w) => /390px signed-in: never reached/.test(w)), r.why);
      /* A throw in the signed-in shell's own render code, which the signed-out first screen never runs. */
      r = await checkOnce(s.base, { engines: [engine], modes: ['signed-in'], ...one, stage: editIndex(ANCHOR, ANCHOR + " throw new Error('cubby-staged-shell-crash');") });
      ok(engine + ': a throw in the signed-in shell\'s render code fails, named signed-in', r.why.some((w) => /390px signed-in: (uncaught .*cubby-staged-shell-crash|never reached the signed-in app shell)/.test(w)), r.why);
      if (engine === 'chromium') {
        r = await checkOnce(s404.base, { engines: [engine], modes: ['signed-out'], ...one });
        ok(engine + ': a precache-only asset 404 fails twice: the HTTP precache line, and the worker that never installs', r.why.some((w) => /^precache \/app\/spot-art\/offline_balloon\.webp answered 404/.test(w))
          && r.why.some((w) => /chromium 390px: the service worker never installed/.test(w)), r.why);
      }
      if (t.fails() === before) good.push(engine);
    }
  } finally { s.srv.close(); s404.srv.close(); }
  if (proven) fs.writeFileSync(proven, good.join(','));
  console.log('\n  proven engines: ' + (good.join(', ') || 'none'));
  return t.done('LIVE-BOOT BROWSER SELF-TEST');
}

if (require.main === module) {
  const a = process.argv.slice(2);
  const flag = (n) => (a.find((x) => x.startsWith('--' + n + '=')) || '').split('=')[1];
  const base = (a.find((x) => !x.startsWith('--')) || process.env.CUBBY_LIVE_URL || 'https://little-cubby.com').replace(/\/$/, '');
  (async () => {
    let code;
    if (a.includes('--self-test')) code = await selfTest();
    else if (a.includes('--self-test-browser')) code = await selfTestBrowser({ proven: flag('proven') });
    else code = await live(base, { retryMinutes: Number(flag('retry-minutes') || 0), engines: (flag('engines') || ENGINES.join(',')).split(','), report: flag('report') });
    process.exit(code ? 1 : 0);
  })();
}
module.exports = { checkOnce, judge, classify, print, repoCache, assetsOf, ENGINES, loadPlaywright, LISTEN, SIGNIN_TEXT, IPHONE_UA, ANDROID_UA, TYPES, INSTALL, SEED, SEED_NAME };
