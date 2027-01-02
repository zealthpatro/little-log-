#!/usr/bin/env node
/* Does the BUILT site open in the iPhone's engine, before a merge?
 *
 * What ships is .site-build/ (tools/build_site.js), so that copy is opened, with the Content-Security-Policy its own
 * _headers gives.
 *
 * It builds this tree and the version it replaces (HEAD^1 on a PR's merge commit, else origin/main), serves them
 * in turn on ONE address, and opens /app/ in WebKit at 390 px, as a stranger:
 *   fresh     the new build, first and second open in one browser profile
 *   update    the old build, then the new one on the same address, two opens; the second must BE the new one
 * Each open must draw the sign-in: its button on the page, no uncaught error, and a picture that is not one flat
 * colour. The page can hold a button that nobody can see, so the page alone is not asked.
 * Then the new build again, in Chromium and in WebKit, light and night, as a parent: the app's own localhost test shell
 * (?e2e=1, a family made up here, no account and no Firebase) must draw Home, with the baby's name, the quick log and the
 * bottom bar where a finger reaches them, in the right light, and with no file of the build missing.
 *
 *   node tools/built_boot_check.js                        both halves, then the same check held red on broken builds
 *   --engine=chromium    while writing it, for both parts (default webkit, and both engines for Home)
 *   --only=home          Home alone      --old=<ref>    the version to come from
 *   --shots=<dir>        keep each picture
 *   --self-test          no browser: the judge held red, and the wiring (gates.js runs this)
 * Playwright: see tools/live_boot_check.js. It is Playwright's WebKit, not the native app's web view: the launch
 * smoke on a simulator (tools/ios_launch_smoke.sh) stays the last word on that.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { loadPlaywright, LISTEN, SIGNIN_TEXT, IPHONE_UA, ANDROID_UA, TYPES, INSTALL, SEED, SEED_NAME, repoCache } = require('./live_boot_check');

const ROOT = path.join(__dirname, '..');
const WAIT_MS = 25000, SETTLE_MS = 2500, SW_MS = 20000;
const HOME_MS = 15000, HOME_SETTLE_MS = 1500, MIN_TILES = 3, MIN_TABS = 4;
const MIN_DRAWN = 3;   // per cent of the picture that is not its commonest colour; the sign-in draws far more
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));

/* ---------- the judge ---------- */
function judge(opens) {
  const why = [];
  if (!opens.length) why.push('nothing was opened');
  for (const o of opens) {
    if (o.launchError) { why.push(o.at + ': could not start the browser: ' + o.launchError); continue; }
    if (!o.reached) why.push(o.at + ': the sign-in was never on the page in ' + WAIT_MS / 1000 + ' s' + (o.navError ? ' (' + o.navError + ')' : ''));
    if (!(o.drawn >= MIN_DRAWN)) why.push(o.at + ': a blank screen, ' + o.drawn + '% of the picture is drawn');
    for (const e of o.errors || []) why.push(o.at + ': uncaught ' + e);
    if (o.want && o.which !== o.want) why.push(o.at + ': shows the ' + (o.which || 'unknown') + ' version, not the ' + o.want + ' one');
  }
  return why;
}

/* One Home: what was seen of it is in o.seen, and how light its commonest colour is (0 to 255) in o.light. */
function judgeHome(opens) {
  const why = [];
  if (!opens.length) why.push('no Home was opened');
  for (const o of opens) {
    if (o.launchError) { why.push(o.at + ': could not start the browser: ' + o.launchError); continue; }
    const s = o.seen || {};
    if (!s.name) why.push(o.at + ": the baby's name is not there" + (o.navError ? ' (' + o.navError + ')' : ''));
    if (!(s.tiles >= MIN_TILES)) why.push(o.at + ': the quick log is not there, ' + (s.tiles || 0) + ' buttons');
    if (!(s.tabs >= MIN_TABS)) why.push(o.at + ': the bottom bar is not there, ' + (s.tabs || 0) + ' buttons');
    if (!(o.drawn >= MIN_DRAWN)) why.push(o.at + ': a blank screen, ' + o.drawn + '% of the picture is drawn');
    if (!(o.night ? o.light < 90 : o.light > 170)) why.push(o.at + ': not the ' + (o.night ? 'night' : 'light') + ' look, its commonest colour is ' + o.light + ' of 255');
    for (const f of o.missing || []) why.push(o.at + ': asked for ' + f + ', which the build does not have');
    for (const e of o.errors || []) why.push(o.at + ': uncaught ' + e);
  }
  return why;
}

/* ---------- the two builds ---------- */
/* The commit as a repo of its own: build_site.js ships what git tracks, and a shallow CI checkout cannot be cloned. */
function buildOf(ref, tmp, name) {
  let src = ROOT;
  if (ref) {
    src = path.join(tmp, name + '-src'); fs.mkdirSync(src);
    const tar = path.join(tmp, name + '.tar');
    execFileSync('git', ['archive', '-o', tar, ref], { cwd: ROOT, env: ENV });
    execFileSync('tar', ['-xf', tar, '-C', src]);
    execFileSync('git', ['init', '-q'], { cwd: src, env: ENV });
    execFileSync('git', ['add', '-A', '-f'], { cwd: src, env: ENV });
  }
  const out = path.join(tmp, name);
  execFileSync(process.execPath, [path.join(src, 'tools', 'build_site.js'), '--out=' + out], { cwd: src, env: ENV, stdio: ['ignore', 'ignore', 'inherit'] });
  return out;
}
function oldRef() {
  const git = (...a) => { try { return execFileSync('git', a, { cwd: ROOT, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { return ''; } };
  if (process.env.GITHUB_EVENT_NAME === 'pull_request') return git('rev-parse', '--verify', 'HEAD^1');   // the merge commit's first parent: main
  return git('merge-base', 'HEAD', 'origin/main');
}
/* A PR that changes no app file has main's CACHE, and then there is no update to see: the old one gets a number of its own. */
function setCache(dir, name) {
  const f = path.join(dir, 'app', 'sw.js'); const s = fs.readFileSync(f, 'utf8');
  const t = s.replace(/little-log-v\d+/, name); if (t === s) throw new Error('no CACHE to change in ' + f);
  fs.writeFileSync(f, t);
}

/* The build's own policy, less upgrade-insecure-requests: production is https already, and here, on a plain local address,
   WebKit would ask for every script over https and get none. */
function policyOf(dir) {
  const csp = (/^\s+Content-Security-Policy:\s*(.+)$/m.exec(fs.readFileSync(path.join(dir, '_headers'), 'utf8')) || [])[1] || '';
  const kept = csp.split(';').map((x) => x.trim()).filter((x) => x && x !== 'upgrade-insecure-requests').join('; ');
  if (!/script-src/.test(kept)) throw new Error('no script-src in ' + dir + '/_headers');
  return kept;
}

/* ---------- one address, whichever build is up ---------- */
function site() {
  /* files: what is done to one file on its way out, by address: null leaves it out, a function changes its text. missing: what was asked for and is not there. */
  const up = { dir: null, name: null, edit: null, csp: '', files: {}, missing: [] };
  const srv = http.createServer((req, res) => {
    const p = decodeURIComponent((req.url || '/').split('?')[0]);
    if (p.startsWith('/api/')) { const usage = p.startsWith('/api/usage'); res.writeHead(usage ? 200 : 204, usage ? { 'content-type': 'application/json' } : {}); res.end(usage ? '{"mode":"off"}' : ''); return; }
    if (p === '/app/index.html') { res.writeHead(307, { location: '/app/' }); res.end(); return; }   // as production does
    let f = path.join(up.dir, p); if (p.endsWith('/')) f = path.join(f, 'index.html');
    if (!f.startsWith(up.dir + path.sep)) { res.writeHead(403); res.end(); return; }
    fs.readFile(f, (err, data) => {
      if (up.files[p] === null) err = new Error('left out'); else if (!err && up.files[p]) data = Buffer.from(up.files[p](data.toString('utf8')));
      if (err) { up.missing.push(p); res.writeHead(404, { 'content-type': 'text/plain' }); res.end('404'); return; }
      /* Which build a page is from, said after </html>, where it changes nothing the page does. */
      if (p === '/app/') { const s = data.toString('utf8'); data = Buffer.from((up.edit ? up.edit(s) : s) + '<!--boot:' + up.name + '-->'); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'public, max-age=0, must-revalidate', 'content-security-policy': up.csp }); res.end(data);
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ up, close: () => srv.close(), url: 'http://127.0.0.1:' + srv.address().port })));
}

/* ---------- the browser ---------- */
/* The share of a picture that is not its commonest colour, and how light that colour is, counted by a page of the same browser. */
async function picture(ctx, png) {
  const p = await ctx.newPage();
  try {
    return await p.evaluate(async (src) => {
      const i = new Image(); i.src = src; await i.decode();
      const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
      const g = c.getContext('2d'); g.drawImage(i, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data, n = {}; let all = 0;
      for (let k = 0; k < d.length; k += 4 * 7) { const key = (d[k] >> 4) + ',' + (d[k + 1] >> 4) + ',' + (d[k + 2] >> 4); n[key] = (n[key] || 0) + 1; all++; }
      const [key, most] = Object.entries(n).sort((x, y) => y[1] - x[1])[0];
      return { drawn: Math.round(1000 * (1 - most / all)) / 10, light: Math.round(key.split(',').reduce((t, v) => t + v * 16 + 8, 0) / 3) };
    }, 'data:image/png;base64,' + png.toString('base64'));
  } finally { await p.close(); }
}
async function open(ctx, url, at, { want, waitCache, shots } = {}) {
  const o = { at, want, reached: false, drawn: 0, errors: [], which: null };
  const page = await ctx.newPage(); const thrown = [];
  page.on('pageerror', (e) => thrown.push(String(e.message || e).slice(0, 300)));
  try { await page.goto(url + '/app/', { waitUntil: 'load', timeout: 60000 }); } catch (e) { o.navError = String(e.message || e).split('\n')[0]; }
  const until = Date.now() + WAIT_MS;
  while (!o.reached && Date.now() < until) {
    o.reached = await page.evaluate((src) => [...document.querySelectorAll('button')].some((b) => b.offsetWidth && new RegExp(src, 'i').test(b.textContent || '')), SIGNIN_TEXT.source).catch(() => false);
    if (!o.reached) await page.waitForTimeout(250);
  }
  await page.waitForTimeout(SETTLE_MS);
  const png = await page.screenshot();
  if (shots) { fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, at.replace(/[^a-z0-9]+/gi, '-') + '.png'), png); }
  o.drawn = (await picture(ctx, png)).drawn;
  o.which = await page.evaluate(() => { const c = [...document.childNodes].filter((n) => n.nodeType === 8 && /^boot:/.test(n.data)).pop(); return c ? c.data.slice(5) : null; }).catch(() => null);
  if (waitCache) {
    /* Playwright's WebKit may or may not run service workers. Said in the line, never guessed: without one the next
       open simply comes from the server, and must still be the right version. */
    const end = Date.now() + SW_MS; let s;
    do {
      s = await page.evaluate(async () => { try { const r = await navigator.serviceWorker.getRegistration(); return { on: !!(r && r.active), keys: await caches.keys() }; } catch (e) { return { on: false, keys: [] }; } }).catch(() => ({ on: false, keys: [] }));
      if (s.on && s.keys.includes(waitCache)) break;
      await page.waitForTimeout(500);
    } while (Date.now() < end);
    o.sw = s.on && s.keys.includes(waitCache) ? 'saved ' + waitCache : 'no saved copy of ' + waitCache;
  }
  const own = await page.evaluate(() => window.__bootErrors || []).catch(() => []);
  o.errors = [...new Set([...own, ...thrown.filter((m) => !own.some((x) => x.includes(m.split('\n')[0])))])];
  await page.close();
  return o;
}
async function run(pw, engine, s, b, { edit = null, csp = null, halves = ['fresh', 'update'], shots } = {}) {
  const opens = [];
  for (const half of halves) {
    let br; try { br = await pw[engine].launch({ headless: true }); } catch (e) { opens.push({ at: engine + ' ' + half, launchError: String(e.message || e).split('\n')[0] }); continue; }
    try {
      const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE_UA });
      await ctx.addInitScript(LISTEN);
      const at = (t) => engine + ' ' + half + ', ' + t;
      if (half === 'update') {
        Object.assign(s.up, { dir: b.old, name: 'old', edit: null, csp: policyOf(b.old) });
        opens.push(await open(ctx, s.url, at('the old version'), { want: 'old', waitCache: b.oldCache, shots }));
      }
      Object.assign(s.up, { dir: b.new, name: 'new', edit, csp: csp ? csp(policyOf(b.new)) : policyOf(b.new) });
      /* A saved old copy may answer the first open after an update: that is how the app starts without a wait. */
      opens.push(await open(ctx, s.url, at('first open'), { want: half === 'fresh' ? 'new' : undefined, waitCache: b.newCache, shots }));
      opens.push(await open(ctx, s.url, at('second open'), { want: 'new', shots }));
    } finally { await br.close().catch(() => {}); }
  }
  return opens;
}

/* ---------- Home, signed in ---------- */
/* In the page: a landmark counts when a finger on its middle would land on it, so one under a sheet, or off the screen, does not. */
const LOOK = (name) => {
  const hit = (el) => { const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; const top = r.width && r.height && document.elementFromPoint(x, y); return !!top && (el === top || el.contains(top)); };
  const all = (q) => [...document.querySelectorAll(q)], tiles = all('#scroll .actions button').filter((b) => b.offsetWidth && (b.textContent || '').trim());
  const row = tiles[0]; if (row && !hit(row)) row.scrollIntoView({ block: 'center' });
  return { name: all('.topbar h1').some((h) => h.textContent.trim() === name && hit(h)), tiles: row && hit(row) ? tiles.length : 0, tabs: all('.nav button').filter(hit).length };
};
const whole = (s) => s.name && s.tiles >= MIN_TILES && s.tabs >= MIN_TABS;
async function openHome(br, engine, night, b, { files = {}, edit = null, shots } = {}) {
  const o = { at: engine + ' Home, ' + (night ? 'night' : 'light'), night, seen: {}, drawn: 0, errors: [], missing: [] };
  const s = await site(); let ctx;
  Object.assign(s.up, { dir: b.new, name: 'new', edit, files, csp: policyOf(b.new) });
  try {
    ctx = await br.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: engine === 'webkit' ? IPHONE_UA : ANDROID_UA, serviceWorkers: 'block', colorScheme: night ? 'dark' : 'light' });
    await ctx.addInitScript(LISTEN);
    /* No look chosen: the app follows the phone's. */
    const settings = { ...SEED.settings }; delete settings.theme;
    const seed = JSON.stringify({ ...SEED, settings, babies: SEED.babies.map((x) => ({ ...x, birth: Date.now() - 120 * 86400000 })) });
    await ctx.addInitScript((v) => { try { if (!localStorage.getItem('little-log-v1')) { localStorage.setItem('little-log-v1', v); localStorage.setItem('cubby-quick-uid', 'local'); } } catch (_) {} }, seed);
    const page = await ctx.newPage(), thrown = [];
    page.on('pageerror', (e) => thrown.push(String(e.message || e).slice(0, 300)));
    try { await page.goto(s.url + '/app/?e2e=1', { waitUntil: 'load', timeout: 60000 }); } catch (e) { o.navError = String(e.message || e).split('\n')[0]; }
    const look = () => page.evaluate(LOOK, SEED_NAME).catch(() => ({})), until = Date.now() + HOME_MS;
    while (!whole(o.seen = await look()) && Date.now() < until) await page.waitForTimeout(250);
    await page.waitForTimeout(HOME_SETTLE_MS);
    o.seen = await look();   // what stays, not what flashed by
    const png = await page.screenshot();
    if (shots) { fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, o.at.replace(/[^a-z0-9]+/gi, '-') + '.png'), png); }
    Object.assign(o, await picture(ctx, png));
    const own = await page.evaluate(() => window.__bootErrors || []).catch(() => []);
    o.errors = [...new Set([...own, ...thrown.filter((m) => !own.some((x) => x.includes(m.split('\n')[0])))])];
    o.missing = [...new Set(s.up.missing)];
  } finally { if (ctx) await ctx.close().catch(() => {}); s.close(); }
  return o;
}
const homeLine = (o) => '  ' + (judgeHome([o]).length ? 'FAIL' : 'ok  ') + ' ' + o.at + ': ' + (o.launchError || (o.seen.name ? 'name' : 'NO name') + ', ' + (o.seen.tiles || 0) + ' quick log buttons, ' + (o.seen.tabs || 0) + ' in the bottom bar, ' + o.drawn + '% drawn on ' + o.light + ', ' + o.errors.length + ' uncaught, ' + o.missing.length + ' missing');

/* Builds broken on purpose, each red for its own reason. `night` says in which light it is opened. */
const cut = (s) => s.slice(0, Math.floor(s.length / 2));
const css = (rule) => (s) => s.replace('</head>', '<style>' + rule + '</style></head>');
const HOME_BROKEN = [
  ['the file that starts the app, left out', { files: { '/app/store-firebase.js': null } }, false, /name is not there/],
  ['a file Home can be drawn without, left out', { files: { '/app/vax-card.js': null } }, true, /asked for \/app\/vax-card\.js/],
  ['a file cut short', { files: { '/app/cubby-extras.js': cut } }, true, /uncaught /],
  ['the page cut short', { edit: cut }, false, /name is not there/],
  ['no quick log', { edit: css('#scroll .actions{display:none!important}') }, false, /quick log is not there/],
  ['a sheet over the bottom bar', { edit: css('body::after{content:"";position:fixed;left:0;right:0;bottom:0;height:140px;background:#fff;z-index:2147483647}') }, true, /bottom bar is not there/],
  ['a night that stays light', { edit: css('html::after{content:"";position:fixed;inset:0;background:#fbf5e9;opacity:.9;z-index:2147483647;pointer-events:none}') }, true, /not the night look/],
];
async function homes(pw, engines, b, shots) {
  let bad = 0;
  const per = await Promise.all(engines.map(async (engine) => {
    const out = []; let br; try { br = await pw[engine].launch({ headless: true }); } catch (e) { const o = { at: engine + ' Home', launchError: String(e.message || e).split('\n')[0] }; bad++; return ['  FAIL ' + o.at + ': ' + o.launchError]; }
    try {
      const opens = await Promise.all([false, true].map((night) => openHome(br, engine, night, b, { shots })));
      opens.forEach((o) => out.push(homeLine(o))); const why = judgeHome(opens); why.forEach((w) => out.push('    - ' + w)); bad += why.length;
      const src = (f) => fs.readFileSync(path.join(b.new, f), 'utf8');
      const todo = HOME_BROKEN.slice();
      const worker = async () => { for (let t; (t = todo.shift());) {
        const [name, how, night, re] = t, page = src('app/index.html');
        const applies = how.edit ? how.edit(page) !== page : Object.keys(how.files).every((f) => fs.existsSync(path.join(b.new, f)));
        if (!applies) { bad++; out.push('  FAIL ' + engine + ', ' + name + ': the plant does not apply'); continue; }
        const o = await openHome(br, engine, night, b, { ...how, shots: shots && path.join(shots, 'broken-' + name.replace(/[^a-z0-9]+/gi, '-')) }), w = judgeHome([o]), red = w.some((x) => re.test(x));
        if (!red) bad++;
        out.push('  ' + (red ? 'ok   ' : 'FAIL ') + engine + ', broken: ' + name + ' is red' + (red ? '' : ': NOT for its own reason ' + JSON.stringify(w).slice(0, 400)));
      } };
      await Promise.all([worker(), worker(), worker()]);
    } finally { await br.close().catch(() => {}); }
    return out;
  }));
  per.flat().forEach((l) => console.log(l));
  return bad;
}
const line = (o) => '  ' + (judge([o]).length ? 'FAIL' : 'ok  ') + ' ' + o.at + ': ' + (o.launchError || (o.reached ? 'sign-in' : 'NO sign-in') + ', ' + o.drawn + '% drawn, ' + o.errors.length + ' uncaught, the ' + o.which + ' version' + (o.sw ? ', ' + o.sw : ''));

/* Four broken builds. The first is what a page cut short looks like; in the second the
   sign-in is on the page and only the picture can tell; the third throws;
   the fourth has a policy that refuses the app's own inline scripts, which only a browser that is sent it can notice. */
const BROKEN = [
  ['an empty page', (s) => s.replace(/<body[\s\S]*$/, '<body></body></html>'), /never on the page/],
  ['a cream sheet over a page that is all there', (s) => s.replace('</head>', '<style>html::after{content:"";position:fixed;inset:0;background:#f7f2e6;z-index:2147483647;pointer-events:none}</style></head>'), /a blank screen/],
  ['a script that throws', (s) => s.replace('</head>', "<script>throw new Error('cubby-staged-build-crash')</script></head>"), /uncaught .*cubby-staged-build-crash/],
  ['a policy that refuses the app\'s inline scripts', null, /never on the page/, (p) => p.replace(" 'unsafe-inline'", '')],
];

async function main(a) {
  const flag = (n) => (a.find((x) => x.startsWith('--' + n + '=')) || '').split('=').slice(1).join('=');
  const engine = flag('engine') || 'webkit', shots = flag('shots') || null;
  const pw = loadPlaywright(); if (!pw) { console.log('BUILT-BOOT: FAIL (' + INSTALL + ')'); return 1; }
  const onlyHome = flag('only') === 'home', t0 = Date.now(), took = () => Math.round((Date.now() - t0) / 1000) + ' s';
  const ref = flag('old') || oldRef(); if (!ref) { console.log('BUILT-BOOT: FAIL (no older version to come from: fetch main, or fetch-depth: 2 on CI)'); return 1; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-built-boot-')); let s, bad = 0;
  try {
    const b = { new: buildOf(null, tmp, 'new'), old: buildOf(ref, tmp, 'old'), newCache: repoCache() };
    b.oldCache = repoCache(b.old);
    if (b.oldCache === b.newCache) { b.oldCache = 'little-log-v1'; setCache(b.old, b.oldCache); }
    console.log('\nbuilt boot: ' + b.oldCache + ' (' + ref.slice(0, 8) + ') to ' + b.newCache + ', in ' + engine + '\n');
    console.log('Home, signed in, from ' + b.newCache + '\n');
    bad += await homes(pw, flag('engine') ? [engine] : ['chromium', 'webkit'], b, shots);
    console.log('\n  (builds and Home: ' + took() + ')');
    if (onlyHome) return bad ? 1 : 0;
    console.log('\nthe sign-in, in ' + engine + '\n');
    s = await site();
    const opens = await run(pw, engine, s, b, { shots }); opens.forEach((o) => console.log(line(o)));
    const why = judge(opens); why.forEach((w) => console.log('    - ' + w)); bad += why.length;
    console.log('\nthe same check on builds broken on purpose\n');
    /* Side by side, each on an address of its own: most of their time is waiting for a sign-in that must not come. */
    await Promise.all(BROKEN.map(async ([name, edit, re, csp], i) => {
      const before = csp ? policyOf(b.new) : fs.readFileSync(path.join(b.new, 'app', 'index.html'), 'utf8');
      if ((csp || edit)(before) === before) { bad++; console.log('  FAIL ' + name + ': the plant does not apply'); return; }
      const own = await site(); let got;
      try { got = await run(pw, engine, own, b, { edit, csp, shots: shots && path.join(shots, 'broken-' + (i + 1)) }); } finally { own.close(); }
      const w = judge(got), last = ['fresh', 'update'].filter((h) => !w.some((x) => x.startsWith(engine + ' ' + h + ', second open') && re.test(x)));
      const clean = judge(got.filter((o) => /the old version/.test(o.at)));   // the companion: the page before it was well
      if (last.length || clean.length) bad++;
      console.log('  ' + (last.length || clean.length ? 'FAIL ' : 'ok   ') + name + ' is red, fresh and after an update' + (last.length ? ': NOT red in ' + last.join(', ') + ' ' + JSON.stringify(w).slice(0, 500) : '') + (clean.length ? ': the old version was red too ' + clean.join('; ') : ''));
    }));
  } finally { if (s) s.close(); fs.rmSync(tmp, { recursive: true, force: true }); if (onlyHome) console.log('\nBUILT-BOOT, Home only: ' + (bad ? 'FAIL' : 'PASS')); }
  console.log('\nBUILT-BOOT: ' + (bad ? 'FAIL' : 'PASS') + ' (' + took() + ')');
  return bad ? 1 : 0;
}

function selfTest() {
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 300) : '')); } };
  const good = { at: 'webkit fresh, second open', reached: true, drawn: 40, errors: [], want: 'new', which: 'new' };
  const red = (o, re) => judge([{ ...good, ...o }]).some((w) => re.test(w));
  console.log('\nbuilt-boot self-test (no browser)\n');
  ok('a page that opened well passes', judge([good]).length === 0, judge([good]));
  ok('nothing opened fails', judge([]).length === 1);
  ok('a browser that cannot start fails', red({ launchError: 'x' }, /could not start/));
  ok('no sign-in fails', red({ reached: false }, /never on the page/));
  ok('a flat picture fails, though the page has its button', red({ drawn: 0.4 }, /blank screen, 0\.4%/));
  ok('a picture that was never measured fails', red({ drawn: undefined }, /blank screen/));
  ok('an uncaught error fails', red({ errors: ['Error: x'] }, /uncaught Error: x/));
  ok('still the old version on the second open after an update fails', red({ which: 'old' }, /shows the old version/));
  const home = { at: 'webkit Home, night', night: true, seen: { name: true, tiles: 5, tabs: 4 }, drawn: 40, light: 24, errors: [], missing: [] };
  const redHome = (o, re) => judgeHome([{ ...home, ...o }]).some((w) => re.test(w));
  ok('a Home that is all there passes, night and light', !judgeHome([home, { ...home, night: false, light: 248 }]).length, judgeHome([home]));
  ok('no Home opened fails', judgeHome([]).length === 1);
  ok('a browser that cannot start fails for Home', redHome({ launchError: 'x' }, /could not start/));
  ok("no baby's name fails", redHome({ seen: { ...home.seen, name: false } }, /name is not there/));
  ok('no quick log fails', redHome({ seen: { ...home.seen, tiles: 0 } }, /quick log is not there/));
  ok('no bottom bar fails', redHome({ seen: { ...home.seen, tabs: 0 } }, /bottom bar is not there/));
  ok('a page that could not be looked at fails on all three', judgeHome([{ ...home, seen: {} }]).length === 3);
  ok('a blank Home fails', redHome({ drawn: 0.3 }, /blank screen/));
  ok('a light Home at night fails, and a dark one by day', redHome({ light: 248 }, /not the night look/) && redHome({ night: false }, /not the light look/));
  ok('a picture whose light was never measured fails', redHome({ light: undefined }, /not the night look/));
  ok('a file the build does not have fails', redHome({ missing: ['/app/x.js'] }, /asked for \/app\/x\.js/));
  ok('an uncaught error in Home fails', redHome({ errors: ['Error: x'] }, /uncaught Error: x/));
  ok('every file a broken Home leaves out or cuts is one the page loads', HOME_BROKEN.flatMap((h) => Object.keys(h[1].files || {})).every((f) => fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8').includes('src="' + f.slice(5) + '"')));
  const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'live-boot.yml'), 'utf8');
  const step = wf.split(/\n      - /).find((x) => /^name: The built site opens/.test(x)) || '';
  ok('live-boot.yml runs it on a PR, and only there', /if: [^\n]*github\.event_name == 'pull_request'/.test(step) && /run: node tools\/built_boot_check\.js/.test(step), step);
  ok('with the version it replaces in the checkout (fetch-depth: 2)', /fetch-depth: 2\b/.test(wf));
  const paths = (/pull_request:\s*\n\s*paths:([\s\S]*?)\n\s*workflow_dispatch/.exec(wf) || [])[1] || '';
  for (const p of ['app/**', 'tools/build_site.js', 'tools/vendor/acorn.js', '.assetsignore', 'tools/built_boot_check.js']) ok('a PR that touches ' + p + ' runs it', paths.includes("'" + p + "'"));
  console.log('\n  ' + pass + ' passed, ' + fail + ' failed\nBUILT-BOOT SELF-TEST: ' + (fail ? 'FAIL' : 'PASS'));
  return fail ? 1 : 0;
}

if (require.main === module) {
  const a = process.argv.slice(2);
  Promise.resolve(a.includes('--self-test') ? selfTest() : main(a)).then((c) => process.exit(c), (e) => { console.error(e); process.exit(1); });
}
module.exports = { judge, judgeHome };
