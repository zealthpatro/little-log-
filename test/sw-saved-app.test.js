/* A link into Cubby opens the saved app when there is no signal, or when our server is failing.
 *
 *   node test/sw-saved-app.test.js               the rows, on this tree's worker
 *   node test/sw-saved-app.test.js --self-test   the same rows on broken copies of it: each turns its own rows red
 *   node test/sw-saved-app.test.js --live        one row on the live site (CUBBY_LIVE_URL): a fresh profile, then the
 *                                                connection cut, then a shortcut's link. Reads pages only
 *   --rows=a,b   only these rows      --worker=<file>   another worker than app/sw.js, such as a released one
 *
 * 24 Dec 2026: an address with a query (a home-screen shortcut's ?go=, an invite's ?join=, a sign-in link) is not in
 * the worker's cache unless this version has opened that exact address, so it asks the network. With no signal the
 * worker fell back on the saved '/app/index.html'. Production answers that address with a 307 to /app/, so the saved
 * copy is marked redirected, and a browser refuses a redirected response for a page open: she got the browser's own
 * error page, with the whole app saved on her phone. Every local server answered 200 and hid it, as it had for the
 * site's own worker in August (e9791cca).
 * The same links when our server fails: a 502 or 522 was handed to her as it was, a bare error page.
 * SO THE SERVER HERE REDIRECTS AS PRODUCTION DOES, and row "redirects" checks that it does and that the mark is there.
 * A real Chrome, a server and a profile of its own for each copy, side by side. Every host but localhost is cut off in
 * Chrome itself, so no row can reach the real sign-in service.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const puppeteer = require(path.join(__dirname, '..', 'tools', 'node_modules', 'puppeteer-core'));
const dl = require('../tools/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.join(__dirname, '..');
const arg = (k) => { const a = process.argv.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : ''; };
const SELF = process.argv.includes('--self-test'), LIVE = process.argv.includes('--live');
const LIVE_URL = (process.env.CUBBY_LIVE_URL || 'https://little-cubby.com').replace(/\/$/, '') + '/app/';
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const SHORTCUTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/manifest.webmanifest'), 'utf8')).shortcuts.map((s) => ({ name: s.name, query: new URL(s.url, 'https://x').search }));
const sheetRow = (s) => 'no-signal-' + s.name.toLowerCase();
const token = (n) => 'T135invite000000000' + n;
const CODE = 'T135-one-time-code', LINK = '?apiKey=k&mode=signIn&lang=en&oobCode=' + CODE;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const NO_SIGNAL = ['no-signal-invite', ...SHORTCUTS.map(sheetRow)];
const FAILING = ['502-invite', '522-shortcut', '500', '502-sign-in-link'];
const ALL = ['redirects', ...NO_SIGNAL].concat(FAILING, ['404', 'never-saved', 'server-back', 'script', 'nothing-saved']);
const WANT = arg('rows') ? arg('rows').split(',') : ALL;
/* Broken copies of the worker: what is changed, and the rows that must turn red, these and no others. */
const BROKEN = [
  { name: 'a failing server is let through', cut: /\n[^\n]*res\.status >= 500[^\n]*/, to: '', red: FAILING },
  { name: "a failing server falls back on '/app/index.html'", cut: "return caches.match('/app/').then", to: "return caches.match('/app/index.html').then", red: FAILING },
  { name: 'every answer becomes the saved app', cut: 'res.status >= 500 && ', to: '', red: ['404', 'server-back'] },
  { name: 'a 404 counts as failing too', cut: 'res.status >= 500', to: 'res.status >= 400', red: ['404'] },
  { name: 'only above 500', cut: 'res.status >= 500', to: 'res.status > 500', red: ['500'] },
  { name: 'the error page is saved', cut: 'res.status === 200 &&', to: "(res.status === 200 || (res.status >= 500 && req.mode === 'navigate')) &&", red: ['never-saved', 'server-back'] },
  { name: 'a script asking for HTML gets the app too', cut: "res.status >= 500 && req.mode === 'navigate'", to: 'res.status >= 500 && isHTML', red: ['script'] },
  { name: 'nothing saved, nothing shown', cut: '(app) => app || res', to: '(app) => app', red: ['nothing-saved'] },
  { name: "no signal falls back on '/app/index.html' (v524)", cut: "isHTML ? caches.match('/app/')", to: "isHTML ? caches.match('/app/index.html')", red: NO_SIGNAL }
];
function breakIt(src, b) {
  const n = b.cut instanceof RegExp ? (src.match(new RegExp(b.cut.source, 'g')) || []).length : src.split(b.cut).length - 1;
  if (n !== 1) throw new Error('"' + b.name + '" must match app/sw.js exactly once, it matches ' + n + ' times');
  return src.replace(b.cut, () => b.to);
}

/* A port from the range the suites use (20000-32000), kept through down() and up(). */
function listen(server) {
  return new Promise((resolve, reject) => {
    let tries = 0;
    const go = () => {
      const port = 20000 + Math.floor(Math.random() * 12000);
      server.once('error', (e) => (e.code === 'EADDRINUSE' && ++tries < 20 ? go() : reject(e)));
      server.listen(port, '127.0.0.1', () => { server.removeAllListeners('error'); resolve(port); });
    };
    go();
  });
}
async function site(worker) {
  const s = { stamp: 'first', status: 0 };   // status: every request answers it, as when the whole server fails
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0], head = { 'cache-control': 'public, max-age=0, must-revalidate' };
    if (s.status) { res.writeHead(s.status, { 'content-type': 'text/html', 'cache-control': 'no-store' }); return res.end('<title>server error ' + s.status + '</title>'); }
    if (p === '/app/index.html') { res.writeHead(307, { location: '/app/' }); return res.end(); }
    if (p === '/app/sw.js') { res.writeHead(200, { ...head, 'content-type': TYPE['.js'] }); return res.end(worker); }
    const f = path.join(ROOT, p.endsWith('/') ? p + 'index.html' : p);
    fs.readFile(f, (e, body) => {
      if (e) { res.writeHead(404, { ...head, 'content-type': 'text/html' }); return res.end('<title>server error 404</title>'); }
      if (p === '/app/') body = String(body).replace('<head>', '<head><meta name="stamp" content="' + s.stamp + '">');
      res.writeHead(200, { ...head, 'content-type': TYPE[path.extname(f)] || 'application/octet-stream' });
      res.end(body);
    });
  });
  const port = await listen(server);
  s.url = 'http://localhost:' + port + '/app/';
  s.down = () => new Promise((r) => { server.close(r); server.closeAllConnections(); });
  s.up = () => new Promise((r) => server.listen(port, '127.0.0.1', r));
  return s;
}

/* The first open, until this page's worker is in charge. */
async function install(pg, url) {
  await pg.goto(url, { waitUntil: 'load', timeout: 60000 });
  await pg.waitForFunction(() => !!navigator.serviceWorker.controller, { timeout: 60000, polling: 100 });
}
/* What one open showed. A tab of its own each time, so nothing a tab remembers carries over. */
async function openIt(cx, url, look) {
  const pg = await cx.newPage();
  await pg.setViewport({ width: 390, height: 844 });
  pg.on('dialog', (d) => d.dismiss().catch(() => {}));
  const sent = [];
  pg.on('request', (r) => { if (r.method() === 'POST' && r.url().includes(':signInWithEmailLink')) sent.push(r.postData() || ''); });
  const got = { error: null, status: null };
  try { const r = await pg.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }); got.status = r && r.status(); }
  catch (e) { got.error = e.message.split(' at ')[0]; }
  Object.assign(got, await pg.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0], stamp = document.querySelector('meta[name=stamp]');
    const kept = (k) => { try { return sessionStorage.getItem(k); } catch (e) { return null; } };
    return { cubby: typeof stashDeepLink === 'function', stamp: stamp && stamp.content, title: document.title,
      openedWith: nav && /^http/.test(nav.name) ? new URL(nav.name).search : null, join: kept('cubby-join'), dl: kept('cubby-dl') };
  }).catch((e) => ({ cubby: false, unreadable: e.message })));
  if (look) got.look = got.cubby ? await look(pg, sent) : null;
  await pg.close();
  return got;
}
/* The screen someone signed out sees, up and no longer behind the splash; and an open sheet's title. */
const firstScreen = (pg) => pg.waitForFunction(() => {
  const o = document.getElementById('llAuthOv');
  return o && !o.classList.contains('ll-booting') && o.innerText.trim().length > 20 && o.innerText.trim().replace(/\s+/g, ' ').slice(0, 60);
}, { timeout: 20000, polling: 100 }).then((h) => h.jsonValue(), () => null);
const sheetTitle = (pg) => pg.waitForFunction(() => {
  const s = document.getElementById('sheet'), h = s && s.classList.contains('show') && s.querySelector('h2');
  return h && h.textContent.replace(/\s+/g, ' ').trim();
}, { timeout: 20000, polling: 100 }).then((h) => h.jsonValue(), () => null);
/* What is saved: the status and the redirected mark of the app page's entries, and of anything that is not a 200. */
const savedPages = (pg) => pg.evaluate(async () => {
  const out = {};
  for (const k of await caches.keys()) { const c = await caches.open(k); for (const r of await c.keys()) {
    const u = new URL(r.url), a = await c.match(r);
    if (u.pathname === '/app/' || u.pathname === '/app/index.html' || a.status !== 200) out[u.pathname + u.search] = { status: a.status, redirected: a.redirected };
  } }
  return out;
});
/* A family with a baby, for the local page (?e2e=1) the sheets are opened on: no account, no network. */
const FAMILY = () => ({ babies: [{ id: 'b1', name: 'Robin', birth: Date.now() - 60 * 86400000, sex: 'F', routines: [], doctors: [], allergies: [] }], activeBabyId: 'b1', events: [], illnesses: [],
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, welcome: 1, log: 1 } }, timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, notes: [], pregnancy: null });

async function rows(cx, s, tell) {
  const row = async (id, text, how) => { if (WANT.includes(id)) { const [good, got] = await how(); tell({ id, text, good, got }); } };
  const pg = await cx.newPage();
  await install(pg, s.url);
  await row('redirects', 'this server redirects /app/index.html as production does: its saved copy is marked redirected, /app/ is not', async () => {
    const x = await savedPages(pg), a = x['/app/index.html'], b = x['/app/'];
    return [!!a && a.redirected === true && !!b && b.redirected === false && b.status === 200, x];
  });

  // No signal: the server is gone. Every address here is opened for the first time, so none is in the cache.
  await s.down();
  await row('no-signal-invite', 'no signal, on an invite link: Cubby opens on its first screen and has the invite', async () => {
    const g = await openIt(cx, s.url + '?join=' + token(1), firstScreen);
    return [g.cubby && g.openedWith === '?join=' + token(1) && g.join === token(1) && !!g.look, g];
  });
  await pg.evaluate((x) => { localStorage.setItem('little-log-v1', JSON.stringify(x)); localStorage.setItem('cubby-quick-uid', 'local'); }, FAMILY());
  for (const c of SHORTCUTS) await row(sheetRow(c), 'no signal, on the ' + c.name + ' shortcut: its sheet opens', async () => {
    const g = await openIt(cx, s.url + c.query + '&e2e=1', sheetTitle);
    return [g.cubby && new RegExp(c.name, 'i').test(g.look || ''), g];
  });
  await pg.evaluate(() => { localStorage.removeItem('little-log-v1'); localStorage.removeItem('cubby-quick-uid'); });
  await s.up();

  // Our server failing: everything it is asked answers the same error.
  await row('502-invite', 'a 502 on an invite link: Cubby opens, on the address she tapped, and has the invite', async () => {
    s.status = 502;
    const g = await openIt(cx, s.url + '?join=' + token(2), firstScreen);
    return [g.cubby && g.openedWith === '?join=' + token(2) && g.join === token(2) && !!g.look, g];
  });
  await row('522-shortcut', 'a 522 on a shortcut: Cubby opens and still knows it is about a feed', async () => {
    s.status = 522;
    const g = await openIt(cx, s.url + '?go=feed&from=shortcut');
    return [g.cubby && /"go":"feed"/.test(g.dl || ''), g];
  });
  await row('500', 'a plain 500 counts too', async () => {
    s.status = 500;
    const g = await openIt(cx, s.url + '?tab=care');
    return [g.cubby && /"tab":"care"/.test(g.dl || ''), g];
  });
  await row('502-sign-in-link', 'a 502 on a sign-in link: Cubby opens, tries the code, and keeps it in the address when that gets no answer', async () => {
    s.status = 502;
    await pg.evaluate(() => localStorage.setItem('cubby-email-signin', 'parent@example.com'));
    const g = await openIt(cx, s.url + LINK, async (p, sent) => {
      for (let i = 0; i < 100 && !sent.length; i++) await sleep(100);   // the app hands the code to the sign-in service itself, cut off here
      await sleep(1500);
      return { sent, left: await p.evaluate(() => location.search).catch((e) => e.message) };
    });
    await pg.evaluate(() => localStorage.removeItem('cubby-email-signin'));
    return [g.cubby && g.look.sent.length > 0 && g.look.sent[0].includes(CODE) && g.look.left === LINK, g];
  });
  await row('404', "a 404 stays the server's own 404", async () => {
    s.status = 404;
    const g = await openIt(cx, s.url + '?tab=care&gone=1');
    return [!g.cubby && g.status === 404 && g.title === 'server error 404', g];
  });
  await row('never-saved', 'no error answer has been saved', async () => {
    const bad = Object.entries(await savedPages(pg)).filter(([, a]) => a.status !== 200);
    return [bad.length === 0, bad];
  });
  await row('server-back', "the server is back: the same invite link gets the network's page again", async () => {
    s.status = 0; s.stamp = 'second';
    const g = await openIt(cx, s.url + '?join=' + token(2));
    return [g.cubby && g.stamp === 'second' && g.join === token(2), g];
  });
  await row('script', 'a script asking for the same kind of address is told the truth: 502', async () => {
    s.status = 502;
    const a = await pg.evaluate((u) => fetch(u, { headers: { accept: 'text/html' } }).then((r) => r.status, (e) => e.message), s.url + '?script=1');
    return [a === 502, a];
  });
  await row('nothing-saved', "nothing saved: she gets the server's own page", async () => {   // last: it takes the saved page away
    await pg.evaluate(async () => { for (const k of await caches.keys()) { const c = await caches.open(k); await c.delete('/app/'); await c.delete('/app/index.html'); } });
    s.status = 502;
    const g = await openIt(cx, s.url + '?tab=log');
    return [!g.cubby && g.status === 502 && g.title === 'server error 502', g];
  });
}

/* --live: Chrome reaches the site through this proxy, and only the site. cut() is the signal going: every connection
   dropped and none accepted, for the page and its worker alike (DevTools' offline switch covers one of the two). */
async function signal(host) {
  const open = new Set(), to = (h) => { const i = h.lastIndexOf(':'); return { host: h.slice(0, i), port: +h.slice(i + 1) }; };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url);
    if (u.host !== host) { res.writeHead(403); return res.end(); }
    req.pipe(http.request(u, { method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }).on('error', () => res.destroy()));
  });
  server.on('connect', (req, sock) => {
    if (req.url !== host + ':443') return sock.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    const up = net.connect(to(req.url), () => { sock.write('HTTP/1.1 200 OK\r\n\r\n'); up.pipe(sock); sock.pipe(up); });
    open.add(up); up.on('close', () => { open.delete(up); sock.destroy(); }); up.on('error', () => sock.destroy()); sock.on('error', () => up.destroy()); sock.on('close', () => up.destroy());
  });
  server.on('connection', (c) => { open.add(c); c.on('close', () => open.delete(c)); });
  const port = await listen(server);
  return { port, cut: () => new Promise((r) => { server.close(r); open.forEach((c) => c.destroy()); }) };
}
/* ?internal=1 marks this throwaway profile as ours, so its opens are not counted (app/index.html). */
async function liveRow(b, url) {
  const line = await signal(new URL(url).host);
  const cx = await b.createBrowserContext({ downloadBehavior: dl.downloadBehavior(), proxyServer: 'http://localhost:' + line.port, proxyBypassList: ['<-loopback>'] });
  let cut = false;
  try {
    const pg = await cx.newPage();
    await install(pg, url + '?internal=1');
    const version = (await pg.evaluate(() => caches.keys())).filter((k) => /^little-log-/.test(k)).join(', ');
    await line.cut(); cut = true;
    const gone = await pg.evaluate((u) => fetch(u, { method: 'POST' }).then((r) => 'answered ' + r.status, () => 'gone'), url);
    const g = await openIt(cx, url + SHORTCUTS[0].query, firstScreen);
    return { good: gone === 'gone' && g.cubby && /"go":"/.test(g.dl || '') && !!g.look, got: { version, signal: gone, ...g } };
  } catch (e) { return { good: false, got: 'stopped: ' + e.message }; }
  finally { if (!cut) await line.cut(); await cx.close(); }
}

(async () => {
  const src = fs.readFileSync(arg('worker') || path.join(ROOT, 'app/sw.js'), 'utf8');
  const wrong = WANT.filter((id) => !ALL.includes(id));
  if (wrong.length) throw new Error('no such row: ' + wrong.join(', ') + ' (there are ' + ALL.join(', ') + ')');
  const copies = LIVE ? [] : SELF ? BROKEN.map((b) => ({ ...b, src: breakIt(src, b) })) : [{ name: 'this tree', src }];
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'] });
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
  if (LIVE) {
    const r = await liveRow(b, LIVE_URL);
    ok('live, no signal, the ' + SHORTCUTS[0].name + ' shortcut on a fresh profile: the first screen appears (' + (r.got.version || 'no worker') + ')', r.good, r.got);
  }
  async function run(c) {
    const out = [], s = await site(c.src), cx = await b.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    try { await rows(cx, s, (r) => out.push(r)); } catch (e) { out.push({ id: 'stopped', text: 'the run stopped: ' + e.message, good: false }); }
    await cx.close(); await s.down().catch(() => {});
    return { c, out };
  }
  const results = [], queue = copies.slice();   // three at a time: each copy opens the whole app many times
  await Promise.all([0, 1, 2].map(async () => { while (queue.length) results.push(await run(queue.shift())); }));
  for (const { c, out } of copies.map((c) => results.find((r) => r.c === c))) {
    const ran = WANT.every((id) => out.some((r) => r.id === id));
    if (!SELF) { out.forEach((r) => ok(r.id + ': ' + r.text, r.good, r.got)); ok('every row ran', ran, out.map((r) => r.id)); continue; }
    const red = out.filter((r) => !r.good).map((r) => r.id).sort();
    ok('broken copy, ' + c.name + ': red on ' + c.red.join(', ') + ', nothing else', ran && red.join() === c.red.slice().sort().join(),
      { red, unexpected: out.filter((r) => !r.good && !c.red.includes(r.id)) });
  }
  if (SELF) {   // the live row, on servers of our own: red on the worker that was live, green on this one
    for (const [name, text, want] of [['v524', breakIt(src, BROKEN[BROKEN.length - 1]), false], ['this tree', src, true]]) {
      const s = await site(text), r = await liveRow(b, s.url);
      ok('the live row is ' + (want ? 'green on this tree\'s worker' : 'red on ' + name + '\'s'), r.good === want && !!r.got.version && r.got.signal === 'gone', r.got);
      await s.down().catch(() => {});
    }
  }
  await b.close();
  console.log('\nSW-SAVED-APP' + (LIVE ? ' live' : SELF ? ' self-test' : '') + ': ' + (fail ? 'FAIL' : 'PASS') + ' (' + pass + ' ok, ' + fail + ' failed)');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('SW-SAVED-APP: FAIL ' + e.message); process.exit(1); });
