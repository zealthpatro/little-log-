#!/usr/bin/env node
/* Inside the iPhone app the site shows no Pro and no prices (Apple 3.1.1); outside it, it does.
 *
 *   node tools/inapp_pro_check.js <base-url>             judge the tree served at <base-url>
 *   node tools/inapp_pro_check.js <base-url> --self-test also serve broken copies of the hider, one per
 *                                                        promise, and expect that promise's check to go red
 *
 * WHY. The iPhone app opens articles in an in-app Safari sheet (app/native-bridge.js). Every page's nav
 * links /pricing/ ($9/month, "Register for Pro"), and the app cannot reach into that sheet. So the bridge
 * marks the address ?in=app and /acq.js (in <head> on every marketing page, inlined in the app) hides
 * Pricing, Pro and prices there. The review of PR #39 (5 Dec 2026) found five ways the first version
 * leaked, and each is a check here: the app's own landing and Pro sheet drawn after load, a 1.5 s timer
 * that revealed untidied copy on a slow link, the mark left in the address (so Share and Open in Safari
 * carried it to the web), storage that throws making it fail open, and /terms/ showing prices.
 *
 * Real Chrome, real pages from the tree server, shown AS https://little-cubby.com with the real CSP.
 * Every request is answered from the tree server or refused. Each visitor is a fresh browser context.
 * The slow-link check loads <base-url> directly, because throttling does not apply to answered requests.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const puppeteer = require('puppeteer-core');
const dl = require('./gate_downloads');

const ROOT = path.join(__dirname, '..');
const BASE = (process.argv[2] || 'http://localhost:8080').replace(/\/$/, '');
const SELF_TEST = process.argv.includes('--self-test');
const SITE = 'https://little-cubby.com';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CSP = (fs.readFileSync(path.join(ROOT, '_headers'), 'utf8').match(/^\s+Content-Security-Policy:\s*(.+)$/m) || [])[1];

/* Pages that show Pro or prices to a web visitor today. Each is checked both ways. */
const PAGES = ['/articles/aap-safe-sleep-guidelines/', '/', '/how-it-works/', '/faq/', '/pricing/',
  '/articles/cubby-vs-huckleberry/', '/articles/best-baby-tracker-app/'];
/* What a page inside the app must not show. "$" is safe to ban on these pages: none quotes other money.
   "Pricing" is banned as a label (a nav or footer link, a heading); a compare page may still say where it
   read a rival's prices ("Huckleberry's pricing page"), which sells nothing. */
const BANNED = [['a Pricing label', /^\s*Pricing\b/im], ['a price', /\$\s?\d/], ['Register for Pro', /register for pro/i], ['Pro', /\bPro\b/]];

let passes = 0, fails = 0, quiet = false;
const ck = (ok, what, detail) => {
  if (ok) passes++; else fails++;
  if (!quiet) console.log((ok ? '  ok   ' : '  FAIL ') + what + (!ok && detail !== undefined ? '\n         ' + String(detail).slice(0, 300) : ''));
};

function get(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, { agent: false }, (r) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => res({ status: r.statusCode, type: r.headers['content-type'] || 'application/octet-stream', body: Buffer.concat(chunks) }));
    });
    req.on('error', rej);
    req.setTimeout(20000, () => req.destroy(new Error('timeout ' + url)));
  });
}

/* Broken copies of the hider for --self-test. Each names the files it rewrites and how. */
const swap = (from, to) => (s) => { if (!s.includes(from)) throw new Error('self-test anchor gone: ' + from); return s.split(from).join(to); };
const HIDER = ['/acq.js', '/app/', '/app/index.html'];
const MUTANTS = {
  blind: { checks: 'all', files: { ...Object.fromEntries(HIDER.map((f) => [f, swap('in=app', 'in=never')])) } },
  'mark-stays-in-address': { checks: ['address'], files: Object.fromEntries(HIDER.map((f) => [f, swap('history.replaceState(', '(function () {})(')])) },
  'storage-decides-alone': { checks: ['storage'], files: Object.fromEntries(HIDER.map((f) => [f, swap('if (!mark && !kept) return;', 'if (!kept) return;')])) },
  'tidy-only-at-load': {
    checks: ['slow', 'app'],
    files: {
      ...Object.fromEntries(HIDER.map((f) => [f, swap('mo.observe(d, { childList: true, subtree: true, characterData: true });',
        "document.addEventListener('DOMContentLoaded', function () { el(d); });")])),
      // with the parse-time observer gone, the app's own predicate is the other half: break it too
      '/app/landing.js': swap('noPro = native || inAppSheet()', 'noPro = native'),
    },
    also: { '/app/': swap('return isIOSApp() || inAppSheet();', 'return isIOSApp();'), '/app/index.html': swap('return isIOSApp() || inAppSheet();', 'return isIOSApp();') },
  },
  'terms-left-whole': { checks: ['terms'], files: Object.fromEntries(HIDER.map((f) => [f, (s) => swap('whole = /^\\/privacy(\\/|$)/', 'whole = /^\\/(privacy|terms)(\\/|$)/')(swap('terms = /^\\/terms(\\/|$)/', 'terms = /^\\/never(\\/|$)/')(s))])) },
};
function rewrite(mutant, pathname, body) {
  if (!mutant) return body;
  let s = null;
  for (const table of [mutant.files, mutant.also || {}]) {
    const f = table[pathname];
    if (f) s = f(s === null ? body.toString() : s);
  }
  return s === null ? body : Buffer.from(s);
}

/* A visitor whose requests are answered from the tree server, through `mutant` if given. */
async function visitor(browser, mutant, opts) {
  const o = opts || {};
  const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844 });
  if (o.storageThrows) {
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(window, 'sessionStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });
    });
  }
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    try {
      const u = new URL(req.url());
      if (u.origin !== SITE || req.method() !== 'GET') return await req.respond({ status: 404, body: '' });
      const r = await get(BASE + u.pathname + u.search);
      const headers = {};
      if (r.type.startsWith('text/html') && CSP) headers['content-security-policy'] = CSP;
      await req.respond({ status: r.status, contentType: r.type, headers, body: rewrite(mutant, u.pathname, r.body) });
    } catch (e) { try { await req.abort(); } catch (_) {} }
  });
  return { ctx, page };
}

const read = (page) => page.evaluate(() => ({
  text: document.body ? document.body.innerText : '',
  search: location.search,
  links: [...document.querySelectorAll('a[href]')].filter((a) => {
    const u = new URL(a.href);
    return u.hostname.endsWith('little-cubby.com') && /^\/pricing(\/|$)/.test(u.pathname) && a.getClientRects().length;
  }).length,
}));
async function seen(page, url) {
  await page.goto(SITE + url, { waitUntil: 'load', timeout: 30000 });
  await new Promise((r) => setTimeout(r, 150));
  return read(page);
}
const shown = (s) => BANNED.filter(([, re]) => re.test(s.text)).map(([n]) => n).concat(s.links ? [s.links + ' Pricing link(s)'] : []);

/* Each check is one promise. `m` is a mutant (or null for the real tree). */
const CHECKS = {
  async pages(browser, m) {
    for (const p of PAGES) {
      const { ctx, page } = await visitor(browser, m);
      try { const bad = shown(await seen(page, p + '?in=app')); ck(!bad.length, p + ' with the mark shows none', 'shows: ' + bad.join(', ')); }
      catch (e) { ck(false, p + ' with the mark loaded', e.message); } finally { await ctx.close(); }
    }
  },
  async next(browser, m) {
    const { ctx, page } = await visitor(browser, m);
    try {
      await seen(page, '/articles/aap-safe-sleep-guidelines/?in=app');
      const bad = shown(await seen(page, '/faq/'));
      ck(!bad.length, '/faq/ opened next in the same sheet, without the mark, shows none', 'shows: ' + bad.join(', '));
    } catch (e) { ck(false, 'second page loaded', e.message); } finally { await ctx.close(); }
  },
  async note(browser, m) {
    const { ctx, page } = await visitor(browser, m);
    try { const s = await seen(page, '/pricing/?in=app'); ck(/open this on the web/i.test(s.text), '/pricing/ in the sheet is the "Open this on the web" note', s.text.slice(0, 160)); }
    catch (e) { ck(false, '/pricing/ loaded', e.message); } finally { await ctx.close(); }
  },
  async address(browser, m) {
    const { ctx, page } = await visitor(browser, m);
    try {
      const s = await seen(page, '/articles/aap-safe-sleep-guidelines/?in=app&cta=x.y');
      ck(!/in=app/.test(s.search) && /cta=x\.y/.test(s.search), 'the mark leaves the address at once (Share and Open in Safari get a clean link), other params stay', 'search: ' + s.search);
    } catch (e) { ck(false, 'address check loaded', e.message); } finally { await ctx.close(); }
  },
  async storage(browser, m) {
    for (const p of ['/', '/pricing/']) {
      const { ctx, page } = await visitor(browser, m, { storageThrows: true });
      try {
        const s = await seen(page, p + '?in=app'), bad = shown(s);
        ck(!bad.length && (p !== '/pricing/' || /open this on the web/i.test(s.text)), p + ' with the mark still hides Pro when sessionStorage throws', 'shows: ' + bad.join(', '));
      } catch (e) { ck(false, p + ' storage-throws loaded', e.message); } finally { await ctx.close(); }
    }
  },
  async terms(browser, m) {
    const { ctx, page } = await visitor(browser, m);
    try {
      const s = await seen(page, '/terms/?in=app');
      ck(!/\$\s?\d|free trial|Lemon Squeezy/i.test(s.text) && /Paid plans are described on our website/.test(s.text) && /Limitation|liabilit/i.test(s.text),
        '/terms/ in the sheet: no prices, trial or payment provider, says "Paid plans are described on our website", legal text kept',
        (s.text.match(/.{0,60}(\$\s?\d|free trial|Lemon Squeezy).{0,40}/i) || ['no "Paid plans are described" line'])[0]);
    } catch (e) { ck(false, '/terms/ loaded', e.message); } finally { await ctx.close(); }
  },
  async app(browser, m) {
    const { ctx, page } = await visitor(browser, m);
    try {
      await seen(page, '/articles/aap-safe-sleep-guidelines/?in=app');
      await page.goto(SITE + '/app/?cta=article-nav.nav-start-free', { waitUntil: 'load', timeout: 30000 });
      await page.waitForFunction(() => document.querySelector('.lp, .lp-native'), { timeout: 15000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, 1500));
      const landed = await read(page);
      ck(!shown(landed).length && /sign/i.test(landed.text), '"Start free" in the sheet: the /app/ landing draws no Pro, price or Pricing', 'shows: ' + shown(landed).join(', '));
      await page.evaluate(() => { try { window.openPro && window.openPro(undefined, undefined, 'settings'); } catch (e) {} });
      await new Promise((r) => setTimeout(r, 800));
      const sheet = await read(page);
      ck(!shown(sheet).length, '...and openPro() in the sheet draws no Pro sheet', 'shows: ' + shown(sheet).join(', '));
    } catch (e) { ck(false, '/app/ in the sheet loaded', e.message); } finally { await ctx.close(); }
  },
  async slow(browser, m) { return slowVia(browser, m); },
};

/* A slow link: a local server streams each page's HTML 1 KB every 40 ms (other files at once), and the page
   samples what is on screen every 30 ms from its first byte. Nothing banned may be on screen at any moment.
   It is a server of its own because answered (intercepted) requests cannot be throttled. */
function slowServer(m) {
  return new Promise((res) => {
    const srv = http.createServer(async (req, out) => {
      try {
        const u = new URL(req.url, 'http://x');
        const r = await get(BASE + u.pathname + u.search);
        const body = rewrite(m, u.pathname, r.body);
        const headers = { 'content-type': r.type, 'cache-control': 'no-store' };
        if (r.type.startsWith('text/html') && CSP) headers['content-security-policy'] = CSP;
        out.writeHead(r.status, headers);
        if (!r.type.startsWith('text/html')) return out.end(body);
        let at = 0;
        const t = setInterval(() => {
          out.write(body.subarray(at, at + 1024)); at += 1024;
          if (at >= body.length) { clearInterval(t); out.end(); }
        }, 40);
      } catch (e) { out.writeHead(500); out.end(); }
    });
    srv.listen(0, '127.0.0.1', () => res(srv));
  });
}
async function slowVia(browser, m) {
  const srv = await slowServer(m);
  const origin = 'http://127.0.0.1:' + srv.address().port;
  try {
    for (const p of ['/how-it-works/', '/']) {
      const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const page = await ctx.newPage();
      try {
        await page.setViewport({ width: 390, height: 844 });
        await page.evaluateOnNewDocument(() => {
          window.__bad = []; window.__n = 0;
          const re = /\bPro\b|\$\s?\d|register for pro/i;
          const t = setInterval(() => {
            try {
              window.__n++;
              const s = document.body ? document.body.innerText : '', x = re.exec(s);
              if (x) window.__bad.push(Math.round(performance.now()) + 'ms "' + s.slice(Math.max(0, x.index - 30), x.index + 30).replace(/\s+/g, ' ') + '"');
            } catch (e) {}
          }, 30);
          addEventListener('load', () => setTimeout(() => clearInterval(t), 300));
        });
        await page.goto(origin + p + '?in=app', { waitUntil: 'load', timeout: 90000 });
        await new Promise((r) => setTimeout(r, 400));
        const { bad, n } = await page.evaluate(() => ({ bad: window.__bad, n: window.__n }));
        ck(!bad.length && n > 20, p + ' on a slow link (' + n + ' samples) never has Pro or a price on screen', bad.length ? bad.slice(0, 2).join(' | ') : 'too few samples: ' + n);
      } catch (e) { ck(false, p + ' slow load ran', e.message); } finally { await ctx.close(); }
    }
  } finally { srv.close(); }
}

async function control(browser) {
  console.log('\n0. control: on the web, without the mark, the same pages DO show Pricing or Pro (else the checks prove nothing)\n');
  for (const p of PAGES.concat(['/terms/'])) {
    const { ctx, page } = await visitor(browser, null);
    try { const s = await seen(page, p); ck(shown(s).length > 0 && (p !== '/terms/' || /\$\s?\d/.test(s.text)), p + ' without the mark shows Pricing or Pro', s.text.slice(0, 120)); }
    catch (e) { ck(false, p + ' without the mark loaded', e.message); } finally { await ctx.close(); }
  }
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'],
  });
  try {
    await control(browser);
    const titles = { pages: '1. inside the app (?in=app): no Pricing link, no Pro, no price', next: '2. the mark lasts for the sheet',
      note: '3. /pricing/ is a neutral note', address: '4. the mark never reaches the web', storage: '5. blocked storage still hides',
      terms: '6. /terms/ keeps its law, not its prices', app: '7. "Start free" into the app, and its Pro sheet', slow: '8. a slow link shows nothing first' };
    for (const k of Object.keys(CHECKS)) { console.log('\n' + titles[k] + '\n'); await CHECKS[k](browser, null); }
    if (SELF_TEST) {
      console.log('\nSELF-TEST: broken copies of the hider. Each promise\'s check must go red on its own break.\n');
      for (const [name, mu] of Object.entries(MUTANTS)) {
        const keys = mu.checks === 'all' ? Object.keys(CHECKS).filter((k) => k !== 'slow') : mu.checks;
        for (const k of keys) {
          const before = fails; quiet = true;
          const p0 = passes;
          await CHECKS[k](browser, mu);
          const red = fails - before;
          passes = p0; fails = before; quiet = false;
          ck(red > 0, 'self-test ' + name + ': check "' + k + '" goes red', 'it stayed green');
        }
      }
    }
  } finally { await browser.close(); }
  console.log('\n' + (fails ? 'FAIL: ' + fails + ' failed, ' + passes + ' passed' : 'PASS: ' + passes + ' checks'));
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
