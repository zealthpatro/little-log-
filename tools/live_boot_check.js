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
 *     (or, signed in, the app shell) with ZERO uncaught errors or unhandled rejections;
 *   - the served /app/sw.js CACHE must equal this checkout's (otherwise phones keep the old build);
 *   - /api/health and both apple-app-site-association paths must answer 200.
 * /api/usage (answered {"mode":"off"}) and /api/step are answered inside the browser, so a check never
 * writes a usage row or a funnel step in production.
 *
 *   node tools/live_boot_check.js [base]            one pass (default https://little-cubby.com)
 *   node tools/live_boot_check.js [base] --retry-minutes=5   retry every 30 s until green or time is up
 *                                                   (Cloudflare can take minutes to serve a new build)
 *   --engines=chromium,webkit   which engines (default both)
 *   --report=<file>             also write the failures as Markdown (the workflow's issue body)
 *   --self-test                 no browser: the judge, the HTTP half against a staged server, the wiring
 *   --self-test-browser         the browser half against THIS tree, with staged boot crashes (needs Playwright)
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
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1 cubby-live-boot';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36 cubby-live-boot';

const repoCache = (root = ROOT) => { const m = CACHE_RE.exec(fs.readFileSync(path.join(root, 'app', 'sw.js'), 'utf8')); return m ? m[1] : null; };

/* ---------- the judge: every rule in one place, so the self-test can hold each one red ---------- */
function judge(r) {
  const why = [];
  for (const h of r.http || []) {
    if (h.status !== 200) why.push(h.path + ' answered ' + (h.status || h.error || 'nothing') + ', not 200');
  }
  if (!r.repoCache) why.push('this checkout has no CACHE in app/sw.js');
  else if (r.servedCache !== r.repoCache) why.push('served /app/sw.js CACHE is ' + (r.servedCache || 'missing') + ', this checkout is ' + r.repoCache);
  for (const b of r.boots || []) {
    const at = b.engine + ' ' + b.width + 'px';
    if (b.launchError) { why.push(at + ': could not start the browser: ' + b.launchError); continue; }
    if (!b.reached) why.push(at + ': never reached the sign-in screen or the app shell in ' + (BOOT_WAIT_MS / 1000) + ' s' + (b.navError ? ' (' + b.navError + ')' : ''));
    for (const e of b.errors || []) why.push(at + ': uncaught ' + e);
  }
  if (!(r.boots || []).length) why.push('no browser opened the app');
  return why;
}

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

async function httpHalf(base) {
  const out = [];
  for (const p of ['/api/health', ...AASA]) {
    const r = await get(base + p);
    out.push({ path: p, status: r.status, error: r.error });
  }
  const sw = await get(base + '/app/sw.js?live-boot=' + Date.now());
  const m = CACHE_RE.exec(sw.body || '');
  return { http: out, servedCache: m ? m[1] : null };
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
  addEventListener('unhandledrejection', (e) => { const r = e.reason; push('unhandled rejection: ' + ((r && (r.stack || r.message)) || r)); });
})();`;

async function bootOne(pw, engine, base, width, stage) {
  const res = { engine, width, reached: null, errors: [] };
  let browser;
  try { browser = await pw[engine].launch({ headless: true }); } catch (e) { res.launchError = String(e.message || e).split('\n')[0]; return res; }
  try {
    const ctx = await browser.newContext({
      viewport: { width, height: width === 320 ? 568 : 844 }, isMobile: engine !== 'firefox', hasTouch: true,
      userAgent: engine === 'webkit' ? IPHONE_UA : ANDROID_UA,
    });
    await ctx.addInitScript(LISTEN);
    await ctx.route('**/api/usage**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"mode":"off"}' }));
    await ctx.route('**/api/step**', (r) => r.fulfill({ status: 204, body: '' }));
    if (stage) await stage(ctx);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => { res._pe = (res._pe || []).concat(String(e.message || e).slice(0, 300)); });
    try { await page.goto(base + '/app/', { waitUntil: 'load', timeout: 60000 }); } catch (e) { res.navError = String(e.message || e).split('\n')[0]; }
    const deadline = Date.now() + BOOT_WAIT_MS;
    while (!res.reached && Date.now() < deadline) {
      res.reached = await page.evaluate((src) => {
        const re = new RegExp(src, 'i');
        const seen = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
        if ([...document.querySelectorAll('button')].some((b) => seen(b) && re.test(b.textContent || ''))) return 'sign-in';
        const s = document.getElementById('scroll'); if (s && seen(s)) return 'app';
        return null;
      }, SIGNIN_TEXT.source).catch(() => null);
      if (!res.reached) await page.waitForTimeout(500);
    }
    await page.waitForTimeout(SETTLE_MS); // a crash right after first paint still counts
    const own = await page.evaluate(() => window.__bootErrors || []).catch(() => []);
    /* The listeners see what the page sees; pageerror catches anything thrown before they could run. */
    res.errors = [...new Set([...own, ...(res._pe || []).filter((m) => !own.some((o) => o.includes(m.split('\n')[0])))])];
    delete res._pe;
  } finally { await browser.close().catch(() => {}); }
  return res;
}

async function browserHalf(base, engines, stage) {
  const pw = loadPlaywright();
  if (!pw) return engines.flatMap((engine) => WIDTHS.map((width) => ({ engine, width, launchError: INSTALL })));
  const boots = [];
  for (const engine of engines) for (const width of WIDTHS) boots.push(await bootOne(pw, engine, base, width, stage));
  return boots;
}

async function checkOnce(base, { engines = ENGINES, root = ROOT, stage } = {}) {
  const h = await httpHalf(base);
  const boots = await browserHalf(base, engines, stage);
  const r = { ...h, repoCache: repoCache(root), boots };
  return { result: r, why: judge(r) };
}

function print(base, r, why) {
  console.log('\napp boot, against ' + base);
  for (const h of r.http) console.log('  ' + (h.status === 200 ? 'ok  ' : 'FAIL') + ' ' + h.path + ' ' + (h.status || h.error));
  console.log('  ' + (r.servedCache === r.repoCache ? 'ok  ' : 'FAIL') + ' sw CACHE served ' + r.servedCache + ', checkout ' + r.repoCache);
  for (const b of r.boots) console.log('  ' + (!b.launchError && b.reached && !b.errors.length ? 'ok  ' : 'FAIL') + ' ' + b.engine + ' ' + b.width + 'px: '
    + (b.launchError ? b.launchError : (b.reached ? 'reached ' + b.reached : 'did not reach the first screen') + ', ' + b.errors.length + ' uncaught'));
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
  console.log('\nLIVE-BOOT: ' + (ok ? 'PASS' : 'FAIL') + ' after ' + attempt + ' attempt(s)');
  if (report && !ok) {
    fs.writeFileSync(report, ['The live app did not open cleanly after ' + attempt + ' attempt(s) against ' + base + '.', '',
      ...last.why.map((w) => '- ' + w), '', 'Runbook: OPERATIONS.md, "If the app crashes after a release".'].join('\n') + '\n');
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
  return { ok, done: (label) => { console.log('\n  ' + pass + ' passed, ' + fail + ' failed\n' + label + ': ' + (fail ? 'FAIL' : 'PASS')); return fail; } };
}

async function selfTest() {
  const t = tally(), ok = t.ok;
  console.log('\nlive-boot self-test (no browser): each rule held red, then green\n');
  const green = { http: ['/api/health', ...AASA].map((p) => ({ path: p, status: 200 })), servedCache: 'little-log-v9', repoCache: 'little-log-v9',
    boots: ENGINES.flatMap((engine) => WIDTHS.map((width) => ({ engine, width, reached: 'sign-in', errors: [] }))) };
  const clone = () => JSON.parse(JSON.stringify(green));
  ok('a clean boot everywhere passes', judge(green).length === 0, judge(green));
  let r = clone(); r.boots[3].errors = ['TypeError: x is undefined'];
  ok('one uncaught error in WebKit at 320px fails, and says where', judge(r).some((w) => /^webkit 320px: uncaught TypeError/.test(w)), judge(r));
  r = clone(); r.boots[0].reached = null;
  ok('a page that never reaches the first screen fails', judge(r).some((w) => /chromium 390px: never reached/.test(w)), judge(r));
  r = clone(); r.boots[2].launchError = INSTALL;
  ok('an engine that cannot start fails (a missing WebKit is never a pass)', judge(r).some((w) => /could not start/.test(w)), judge(r));
  r = clone(); r.boots = [];
  ok('no browser at all fails', judge(r).length > 0);
  r = clone(); r.servedCache = 'little-log-v8';
  ok('a served CACHE behind the checkout fails', judge(r).some((w) => /CACHE is little-log-v8/.test(w)), judge(r));
  r = clone(); r.servedCache = null;
  ok('no CACHE in the served sw.js fails', judge(r).some((w) => /CACHE is missing/.test(w)));
  for (const p of ['/api/health', ...AASA]) {
    r = clone(); r.http.find((h) => h.path === p).status = 404;
    ok(p + ' answering 404 fails', judge(r).some((w) => w.startsWith(p + ' answered 404')), judge(r));
  }

  console.log('\nthe HTTP half against a staged production (this tree\'s files)\n');
  const cache = repoCache();
  let s = await stagedServer();
  let h = await httpHalf(s.base); s.srv.close();
  ok('this tree served as-is: health and both AASA 200, CACHE ' + cache + ' read back', h.http.every((x) => x.status === 200) && h.servedCache === cache, h);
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

  console.log('\nwiring\n');
  /* A check that opens production must not count as a family: the two first-party write beacons a page can
     send without a tap (usage batches, funnel steps) are answered inside the browser and never reach the Worker. */
  const me = fs.readFileSync(__filename, 'utf8');
  const bootSrc = me.slice(me.indexOf('async function bootOne('), me.indexOf('async function browserHalf('));
  for (const ep of ['/api/usage', '/api/step']) {
    ok('the boot answers ' + ep + ' itself, so a check never writes a row in production', new RegExp("ctx\\.route\\('\\*\\*" + ep.replace(/\//g, '\\/') + "\\*\\*'[^\\n]*fulfill\\(").test(bootSrc));
  }
  const nav = fs.readFileSync(path.join(__dirname, 'live_nav_check.js'), 'utf8');
  const navLive = nav.slice(nav.indexOf('async function live()'), nav.indexOf('function selfTest()'));
  ok('tools/live_nav_check.js runs a pass of this in its live half (gates.js --live and the nightly)', /require\('\.\/live_boot_check'\)/.test(navLive) && /\.checkOnce\(BASE/.test(navLive));
  const wfPath = path.join(ROOT, '.github', 'workflows', 'live-boot.yml');
  const wf = fs.existsSync(wfPath) ? fs.readFileSync(wfPath, 'utf8') : '';
  ok('the post-deploy workflow exists', !!wf);
  ok('it runs on push to main and by hand', /push:\s*\n\s*branches:\s*\[main\]/.test(wf) && /workflow_dispatch/.test(wf), wf.slice(0, 200));
  ok('it installs both engines', /playwright(\/cli\.js)? install[^\n]*(chromium[^\n]*webkit|webkit[^\n]*chromium)/.test(wf));
  ok('it proves its own red first (--self-test-browser) before trusting a green', wf.indexOf('--self-test-browser') > -1 && wf.indexOf('--self-test-browser') < wf.indexOf('--retry-minutes=5'));
  ok('it retries for propagation, up to 5 minutes', /--retry-minutes=5\b/.test(wf));
  ok('a red opens a prod-down issue', /if: failure\(\)/.test(wf) && /gh issue create[^\n]*--label prod-down|--label prod-down[^\n]*gh issue create|gh issue create/.test(wf) && /prod-down/.test(wf));
  ok('it never edits gates.yml\'s jobs (separate file)', path.basename(wfPath) !== 'gates.yml');
  return t.done('LIVE-BOOT SELF-TEST');
}

/* The browser half, held red on THIS tree: each stage breaks the boot one way, in each engine Playwright has. */
async function selfTestBrowser() {
  const t = tally(), ok = t.ok;
  const pw = loadPlaywright();
  console.log('\nlive-boot browser self-test: this tree in a staged production, then staged boot crashes\n');
  if (!pw) { ok('Playwright is installed', false, INSTALL); return t.done('LIVE-BOOT BROWSER SELF-TEST'); }
  const engines = (process.env.CUBBY_BOOT_ENGINES || ENGINES.join(',')).split(',');
  const s = await stagedServer();
  const appendTo = (file, js) => async (ctx) => ctx.route('**/app/' + file, async (route) => {
    const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()) + '\n' + js });
  });
  try {
    for (const engine of engines) {
      let r = await checkOnce(s.base, { engines: [engine] });
      ok(engine + ': this tree boots to its first screen at 390 and 320 with no uncaught error', r.why.length === 0, r.why);
      r = await checkOnce(s.base, { engines: [engine], stage: appendTo('landing.js', "throw new Error('cubby-staged-boot-crash');") });
      ok(engine + ': a throw at boot fails, named', r.why.some((w) => /uncaught .*cubby-staged-boot-crash/.test(w)), r.why);
      r = await checkOnce(s.base, { engines: [engine], stage: appendTo('landing.js', "Promise.reject(new Error('cubby-staged-rejection'));") });
      ok(engine + ': an unhandled rejection at boot fails, named', r.why.some((w) => /unhandled rejection.*cubby-staged-rejection/.test(w)), r.why);
      /* The page with no script in it: only the static crawlable block, which must never pass for booted. */
      r = await checkOnce(s.base, { engines: [engine], stage: async (ctx) => ctx.route((u) => u.pathname === '/app/', async (route) => {
        const res = await route.fetch(); route.fulfill({ response: res, body: (await res.text()).replace(/<script\b[\s\S]*?<\/script>/gi, '') });
      }) });
      ok(engine + ': a first screen that never draws (no script ran) fails', r.why.some((w) => /never reached/.test(w)), r.why);
    }
  } finally { s.srv.close(); }
  return t.done('LIVE-BOOT BROWSER SELF-TEST');
}

if (require.main === module) {
  const a = process.argv.slice(2);
  const flag = (n) => (a.find((x) => x.startsWith('--' + n + '=')) || '').split('=')[1];
  const base = (a.find((x) => !x.startsWith('--')) || process.env.CUBBY_LIVE_URL || 'https://little-cubby.com').replace(/\/$/, '');
  (async () => {
    let code;
    if (a.includes('--self-test')) code = await selfTest();
    else if (a.includes('--self-test-browser')) code = await selfTestBrowser();
    else code = await live(base, { retryMinutes: Number(flag('retry-minutes') || 0), engines: (flag('engines') || ENGINES.join(',')).split(','), report: flag('report') });
    process.exit(code ? 1 : 0);
  })();
}
module.exports = { checkOnce, judge, print, repoCache, ENGINES };
