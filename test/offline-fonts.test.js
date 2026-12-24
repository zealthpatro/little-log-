/* Cubby keeps its own fonts for offline from the first open, and a bad font never holds up an update.
 *
 *   node test/offline-fonts.test.js
 *
 * 24 Dec 2026: an offline second open on the Android emulator showed Roboto and a system serif. The fonts were
 * not in app/sw.js at all, so they were kept only when a page the worker already controlled happened to load
 * them: never on the first visit, and never again after a release had deleted the old cache.
 *
 * A real Chrome on five servers of its own, side by side, each serving THIS tree with production's font headers
 * (woff2 immutable). "Offline" is the server gone, connections and all. Loaded means document.fonts says so AND
 * the file is in the current version's cache: the woff2 can also come from the browser's own cache, which a
 * phone may clear whenever it likes.
 *   1. open once, go offline, reopen: Nunito Sans and Fraunces load
 *   2. a release changes CACHE and fonts.css: the same, and the new fonts.css is the one kept
 *   3. a font answering 500: the new version still installs and takes over, and the 500 is not kept
 *   4. a font that never answers: the same, within a few seconds
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const puppeteer = require(path.join(__dirname, '..', 'tools', 'node_modules', 'puppeteer-core'));
const dl = require('../tools/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.join(__dirname, '..');
const KEPT = ['fonts.css', 'fraunces-400-latin.woff2', 'nunitosans-400-latin.woff2'];
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

async function site() {
  // bad: { file, how: '500' | 'hang', workerOnly }. cssCached: the browser holds fonts.css for an hour. fontsCached
  // false: it holds no woff2, as after a phone has cleared its cache (else the worker is handed the browser's copy).
  const s = { release: 'one', bad: null, cssCached: false, fontsCached: true };
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    const f = path.join(ROOT, p.endsWith('/') ? p + 'index.html' : p);
    if (s.bad && p.endsWith('/' + s.bad.file) && !(s.bad.workerOnly && req.headers['sec-fetch-dest'] !== 'empty')) {
      if (s.bad.how === 'hang') return;
      res.writeHead(500, { 'cache-control': 'no-store' }); return res.end('no');
    }
    fs.readFile(f, (e, body) => {
      if (e) { res.writeHead(404); return res.end(); }
      if (p === '/app/sw.js') body = String(body).replace(/const CACHE = '[^']+'/, "const CACHE = 'little-log-test-" + s.release + "'");
      if (p.endsWith('/fonts.css')) body = String(body) + '\n/* release ' + s.release + ' */\n';
      res.writeHead(200, { 'content-type': TYPE[path.extname(f)] || 'application/octet-stream',
        'cache-control': p.endsWith('.woff2') ? (s.fontsCached ? 'public, max-age=31536000, immutable' : 'no-store') : p.endsWith('/fonts.css') && s.cssCached ? 'public, max-age=3600' : 'public, max-age=0, must-revalidate' });
      res.end(body);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  s.url = 'http://localhost:' + port + '/app/';
  s.down = () => new Promise((r) => { server.close(r); server.closeAllConnections(); });
  s.up = () => new Promise((r) => server.listen(port, '127.0.0.1', r));
  return s;
}

const open = (pg, s) => pg.goto(s.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
/* The named release is active: its cache is the only one of ours, and nothing is installing or waiting. */
async function takesOver(pg, release, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const on = await pg.evaluate(async (want) => {
      const r = await navigator.serviceWorker.getRegistration('/app/');
      const keys = (await caches.keys()).filter((k) => k.indexOf('little-log-') === 0);
      return !!(r && r.active && r.active.state === 'activated' && !r.installing && !r.waiting && keys.length === 1 && keys[0] === want);
    }, 'little-log-test-' + release).catch(() => false);
    if (on) return Date.now() - t0;
    await sleep(100);
  }
  return null;
}
const keptFonts = (pg, release) => pg.evaluate(async (name) => {
  const c = await caches.open(name), out = [];
  for (const r of await c.keys()) if (/\/fonts\//.test(r.url)) out.push([new URL(r.url).pathname.split('/').pop(), (await c.match(r)).status]);
  return out.sort();
}, 'little-log-test-' + release);
async function offlineFonts(pg, s) {
  await s.down();
  await open(pg, s);
  let got = [];
  for (let i = 0; i < 40; i++) {
    got = await pg.evaluate(() => [...new Set([...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, '')))].sort());
    if (got.includes('Nunito Sans') && got.includes('Fraunces')) break;
    await sleep(100);
  }
  await s.up();
  return got;
}
const both = (got) => got.includes('Nunito Sans') && got.includes('Fraunces');
const names = (kept) => kept.map((k) => k[0]);
const all = (kept) => KEPT.every((f) => kept.some((k) => k[0] === f && k[1] === 200));

async function good(pg, s, say) {
  await open(pg, s);
  say('the first version installs', (await takesOver(pg, 'one', 20000)) !== null);
  let kept = await keptFonts(pg, 'one');
  say('1. opened once: fonts.css, Nunito Sans and Fraunces are kept', all(kept), kept);
  let got = await offlineFonts(pg, s);
  say('1. offline after one open: Nunito Sans and Fraunces really load', both(got), got);
  s.release = 'two';
  await open(pg, s);
  say('2. a release takes over', (await takesOver(pg, 'two', 20000)) !== null);
  kept = await keptFonts(pg, 'two');
  say('2. after a release: all three are kept again', all(kept), kept);
  got = await offlineFonts(pg, s);
  say('2. offline straight after a release: both really load', both(got), got);
}
/* A browser still holding the old fonts.css: a worker that trusts that copy would keep it for the whole release. */
async function stale(pg, s, say) {
  s.cssCached = true;
  await open(pg, s);
  await takesOver(pg, 'one', 20000);
  s.release = 'two';
  await open(pg, s);
  await takesOver(pg, 'two', 20000);
  const css = await pg.evaluate(async () => { const r = await (await caches.open('little-log-test-two')).match('/app/fonts/fonts.css'); return r ? (await r.text()).slice(-24) : null; });
  say("2. the fonts.css kept is the new release's own, not the browser's older copy", !!css && /release two/.test(css), css);
}
async function bad(pg, s, say, how, n) {
  s.fontsCached = false;
  await open(pg, s);
  await takesOver(pg, 'one', 20000);
  s.bad = { file: 'fraunces-400-latin.woff2', how };
  s.release = 'two';
  await open(pg, s);
  const took = await takesOver(pg, 'two', 15000);
  const what = how === '500' ? 'a font answering 500' : 'a font that never answers';
  say(n + '. ' + what + ': the new version still installs and takes over within 10 s', took !== null && took < 10000, took);
  const kept = took === null ? [] : await keptFonts(pg, 'two');
  say(n + '. ' + what + ': the other two are kept, the bad one is not', names(kept).includes('fonts.css') && names(kept).includes('nunitosans-400-latin.woff2') && !names(kept).includes(s.bad.file), kept);
}
/* The very first install. Only the worker's own request hangs: the page registers its worker when it has finished
   loading (app/index.html), so a font that hangs the page itself means no worker on that visit, fonts kept or not. */
async function firstHang(pg, s, say) {
  s.fontsCached = false;
  s.bad = { file: 'nunitosans-400-latin.woff2', how: 'hang', workerOnly: true };
  await open(pg, s);
  const took = await takesOver(pg, 'one', 15000);
  say('4. a font that never answers on a very first open: Cubby still installs within 10 s', took !== null && took < 10000, took);
}

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'], downloadBehavior: dl.downloadBehavior() });
  const lanes = [good, stale, (p, s, y) => bad(p, s, y, '500', 3), (p, s, y) => bad(p, s, y, 'hang', 4), firstHang];
  const lines = await Promise.all(lanes.map(async (lane) => {
    const out = [], say = (...a) => out.push(a);
    const s = await site();
    const cx = await b.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    try { await lane(await cx.newPage(), s, say); } catch (e) { say('a lane stopped: ' + e.message, false); }
    await cx.close();
    return out;
  }));
  lines.forEach((l) => l.forEach((a) => ok(...a)));
  await b.close();
  console.log('\nOFFLINE-FONTS: ' + (fail ? 'FAIL' : 'PASS') + ' (' + pass + ' ok, ' + fail + ' failed)');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('OFFLINE-FONTS: FAIL ' + e.message); process.exit(1); });
