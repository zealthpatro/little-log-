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
 * Round 2 found three more, each a check too: the /faq/ search box wiped the hider's inline style and
 * brought every Pro answer back (so the hider marks blocks with data-inapp-off and one stylesheet rule
 * hides them); with storage blocked only the first page was covered (now the mark leaves the address
 * only once storage reads it back, and window.name carries it through the sheet); and nothing tested the
 * other half, app/native-bridge.js writing the mark on iPhone (the "bridge" check, with a stub Capacitor).
 * Round 3 (Dec 2026): the site names Paddle, the merchant of record, on privacy, terms, refund, faq and
 * pricing. The hider knew only "Lemon Squeezy for payments" and a title-case "Merchant of Record", so the
 * new copy would have shown in the sheet. The "paddle" check loads those pages, plus staged lines that
 * name Paddle or a merchant of record in other cases, and none may show, while the lines around them
 * (other sub-processors, who data is shared with, the support address, terms section 7) still do.
 * --self-test first applies each mutant to the files it names: an anchor gone from the hider is red there,
 * rather than a failed request passing for a red check.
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
const { closeServer } = require('./close_server');   // close() + closeAllConnections(), bounded

const ROOT = path.join(__dirname, '..');
const BASE = (process.argv[2] || 'http://localhost:8080').replace(/\/$/, '');
const SELF_TEST = process.argv.includes('--self-test');
const SITE = 'https://little-cubby.com';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CSP = (fs.readFileSync(path.join(ROOT, '_headers'), 'utf8').match(/^\s+Content-Security-Policy:\s*(.+)$/m) || [])[1];

/* Pages that show Pro or prices to a web visitor today. Each is checked both ways. */
const PAGES = ['/articles/aap-safe-sleep-guidelines/', '/', '/how-it-works/', '/faq/', '/pricing/',
  '/articles/cubby-vs-huckleberry/', '/articles/best-baby-tracker-app/'];
/* Who takes the payment, in any case. Pages that name it, and lines staged in other cases on top of them
   (the privacy branch, the terms branch and the generic branch of the hider each get one). */
const PAYS = /\bpaddle\b|merchant of record/i;
/* What a page inside the app must not show. "$" is safe to ban on these pages: none quotes other money.
   "Pricing" is banned as a label (a nav or footer link, a heading); a compare page may still say where it
   read a rival's prices ("Huckleberry's pricing page"), which sells nothing. */
const BANNED = [['a Pricing label', /^\s*Pricing\b/im], ['a price', /\$\s?\d/], ['Register for Pro', /register for pro/i], ['Pro', /\bPro\b/],
  ['the payment provider', PAYS]];

const PAY_PAGES = ['/privacy/', '/terms/', '/refund/', '/faq/', '/pricing/'];
/* What each of those pages must still show in the sheet once the payment lines are hidden. */
const KEEP = {
  '/privacy/': [['its other sub-processors', /Google Firebase[\s\S]*Resend/], ['who it shares data with', /Your log is visible only to the people[\s\S]*required by law/]],
  '/refund/': [['the support address', /support@little-cubby\.com/]],
};
const TERMS_KEEP = [['"Paid plans are described on our website"', /Paid plans are described on our website/],
  ['section 7 (third-party services)', /Cubby relies on third parties[\s\S]{0,80}?Cloudflare/], ['section 9 (limitation of liability)', /Limitation of liability/]];
const STAGED = {
  '/privacy/': '<p>Your payment goes to our MERCHANT OF RECORD.</p><ul><li>PADDLE runs the checkout.</li></ul>',
  '/terms/': '<ul><li>Billed by our Merchant Of Record.</li></ul>',
  '/faq/': '<p>Payments are handled by our merchant of Record.</p><p>The checkout belongs to paddle.</p>',
};
const stage = (s, pathname) => (STAGED[pathname] && s.includes('</main>') ? s.replace('</main>', STAGED[pathname] + '</main>') : s);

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
const each = (fn) => Object.fromEntries(HIDER.map((f) => [f, fn]));
const MUTANTS = {
  blind: { checks: 'all', files: { ...each(swap('in=app', 'in=never')) } },
  'mark-stays-in-address': { checks: ['address'], files: each(swap('history.replaceState(', '(function () {})(')) },
  'storage-decides-alone': { checks: ['storage'], files: each(swap('if (!mark && !kept && !named) return;', 'if (!kept) return;')) },
  // round 2: the hider back on an inline style, which the /faq/ search box resets on every keystroke
  'inline-style-hide': { checks: ['search'], files: each(swap("el.setAttribute('data-inapp-off', '')", "el.style.setProperty('display', 'none', 'important')")) },
  // round 2: the mark taken out of the address before storage has kept it (a reload with storage and name gone)
  'strip-before-storage': { checks: ['storage'], files: each(swap('if (mark && kept) {', 'if (mark) {')) },
  // round 2: nothing carries the mark when storage is blocked (the next page in the sheet)
  'name-not-carried': { checks: ['storage'], files: each(swap("window.name = (window.name ? window.name + ' ' : '') + 'cubby-in-app';", '')) },
  // round 2: the writing half. The bridge stops marking the sheet it opens on iPhone.
  'bridge-unmarked': { checks: ['bridge'], files: { '/app/native-bridge.js': swap("if (platform === 'ios') u.searchParams.set('in', 'app');", '') } },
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
  // round 3: the hider no longer knows who takes the payment
  'paddle-unknown': { checks: ['paddle'], files: each(swap('var PAYS = /\\bPaddle\\b|merchant of record/i;', 'var PAYS = /(?!)/;')) },
  // round 3: back to the old title-case "Merchant of Record" only
  'merchant-case': { checks: ['paddle'], files: each(swap('merchant of record/i;', 'Merchant of Record/;')) },
  // round 3: /privacy/ left whole again, payment lines and all
  'privacy-whole-again': { checks: ['paddle'], files: each(swap("if (!p || p.closest('script,style,noscript,template')) return;", "if (!p || whole || p.closest('script,style,noscript,template')) return;")) },
  // round 3: /terms/ hides prices and the trial but keeps the payment provider's lines
  'terms-keep-paddle': { checks: ['paddle', 'terms'], files: each(swap('if (PAID.test(v) || PAYS.test(v)) hide', 'if (PAID.test(v)) hide')) },
  // round 3: /terms/ no longer lifts "Paddle for payments" out of section 7, so the whole paragraph goes
  'terms-third-parties-lost': { checks: ['terms'], files: each(swap("else if (/Paddle for payments,\\s*/.test(v)) v = t.nodeValue = v.replace(/Paddle for payments,\\s*/, '');", '')) },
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
const staged = (pathname, body, type) => (type.startsWith('text/html') && STAGED[pathname] ? Buffer.from(stage(body.toString(), pathname)) : body);

/* A visitor whose requests are answered from the tree server, through `mutant` if given. */
async function visitor(browser, mutant, opts) {
  const o = opts || {};
  const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844 });
  /* storageThrows: 'get' = reading sessionStorage throws (Safari "Block All Cookies"); 'set' = setItem throws
     (a full quota). nameLost: window.name keeps nothing between pages (a browser that clears it). Each runs
     before the page's own scripts on every load of this tab, reloads included. */
  if (o.storageThrows || o.nameLost) {
    await page.evaluateOnNewDocument((mode, nameLost) => {
      if (mode === 'set') Storage.prototype.setItem = function () { throw new DOMException('full', 'QuotaExceededError'); };
      else if (mode) Object.defineProperty(window, 'sessionStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });
      if (nameLost) Object.defineProperty(window, 'name', { configurable: true, get() { return ''; }, set() {} });
    }, o.storageThrows === true ? 'get' : (o.storageThrows || ''), !!o.nameLost);
  }
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    try {
      const u = new URL(req.url());
      if (u.origin !== SITE || req.method() !== 'GET') return await req.respond({ status: 404, body: '' });
      const r = await get(BASE + u.pathname + u.search);
      const headers = {};
      if (r.type.startsWith('text/html') && CSP) headers['content-security-policy'] = CSP;
      const body = rewrite(mutant, u.pathname, r.body);
      await req.respond({ status: r.status, contentType: r.type, headers, body: o.staged ? staged(u.pathname, body, r.type) : body });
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
    /* Round 2: blocked storage used to cover the first page only. The article links /how-it-works/ and
       /pricing/ directly, so the next page, a reload and Back must stay covered too. */
    const ART = '/articles/aap-safe-sleep-guidelines/';
    for (const mode of ['get', 'set']) {
      const why = mode === 'get' ? 'reading sessionStorage throws' : 'sessionStorage.setItem throws';
      const { ctx, page } = await visitor(browser, m, { storageThrows: mode });
      try {
        let bad = shown(await seen(page, ART + '?in=app'));
        ck(!bad.length, 'the article with the mark hides Pro when ' + why, 'shows: ' + bad.join(', '));
        await page.reload({ waitUntil: 'load', timeout: 30000 }); await new Promise((r) => setTimeout(r, 150));
        bad = shown(await read(page));
        ck(!bad.length, '...a reload of it still hides Pro when ' + why, 'shows: ' + bad.join(', '));
        bad = shown(await seen(page, '/how-it-works/'));
        ck(!bad.length, '...the next page in the sheet (/how-it-works/) still hides Pro when ' + why, 'shows: ' + bad.join(', '));
        const s = await seen(page, '/pricing/');
        ck(!shown(s).length && /open this on the web/i.test(s.text), '...and /pricing/ after that is still the note when ' + why, 'shows: ' + shown(s).join(', ') + ' | ' + s.text.slice(0, 80));
        await page.goBack({ waitUntil: 'load', timeout: 30000 }); await new Promise((r) => setTimeout(r, 150));
        bad = shown(await read(page));
        ck(!bad.length, '...and Back to /how-it-works/ still hides Pro when ' + why, 'shows: ' + bad.join(', '));
      } catch (e) { ck(false, 'storage-throws (' + mode + ') journey ran', e.message); } finally { await ctx.close(); }
    }
    /* Storage blocked AND window.name keeping nothing: only the address can carry the mark, so it must
       stay there and a reload must still hide Pro. */
    {
      const { ctx, page } = await visitor(browser, m, { storageThrows: 'get', nameLost: true });
      try {
        let bad = shown(await seen(page, ART + '?in=app'));
        ck(!bad.length, 'storage blocked and window.name lost: the article with the mark hides Pro', 'shows: ' + bad.join(', '));
        await page.reload({ waitUntil: 'load', timeout: 30000 }); await new Promise((r) => setTimeout(r, 150));
        const s = await read(page); bad = shown(s);
        ck(!bad.length && /in=app/.test(s.search), '...the mark stays in the address (nothing else kept it), so a reload still hides Pro', 'search: ' + s.search + ' shows: ' + bad.join(', '));
      } catch (e) { ck(false, 'storage-and-name-lost reload ran', e.message); } finally { await ctx.close(); }
    }
  },
  /* Round 2: the /faq/ search box sets style.display on every question as you type, which wiped an
     inline-style hide. Type a price digit, then a word, then clear it: no Pro answer may come back. */
  async search(browser, m) {
    const { ctx, page } = await visitor(browser, m);
    try {
      await seen(page, '/faq/?in=app');
      if (!(await page.$('#faqQ'))) { ck(false, '/faq/ has its search box (#faqQ)', 'no #faqQ on the page'); return; }
      for (const q of ['9', 'pro']) {
        await page.click('#faqQ', { clickCount: 3 }); await page.keyboard.press('Backspace');
        await page.type('#faqQ', q); await new Promise((r) => setTimeout(r, 120));
        let bad = shown(await read(page));
        ck(!bad.length, '/faq/ in the sheet: typing "' + q + '" in the search box brings no Pro back', 'shows: ' + bad.join(', '));
        await page.click('#faqQ', { clickCount: 3 }); await page.keyboard.press('Backspace'); await new Promise((r) => setTimeout(r, 120));
        bad = shown(await read(page));
        ck(!bad.length, '...and clearing it brings none back either', 'shows: ' + bad.join(', '));
      }
    } catch (e) { ck(false, '/faq/ search check ran', e.message); } finally { await ctx.close(); }
  },
  /* Round 2: the WRITING half. app/native-bridge.js, inside the app, opens a same-origin _blank link in the
     Browser sheet and must add in=app on iPhone (and only there: Android sells nothing differently). Loaded
     here with a stub Capacitor and a Browser.open spy, then a real click on an article link. */
  async bridge(browser, m) {
    for (const platform of ['ios', 'android']) {
      const { ctx, page } = await visitor(browser, m);
      try {
        await seen(page, '/privacy/');
        const opened = await page.evaluate(async (plat) => {
          window.__opened = [];
          window.Capacitor = { isNativePlatform: () => true, getPlatform: () => plat,
            Plugins: { Browser: { open: (o) => { window.__opened.push(o && o.url); return Promise.resolve(); } } } };
          await new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/app/native-bridge.js'; s.onload = res; s.onerror = () => rej(new Error('bridge did not load')); document.head.appendChild(s); });
          const a = document.createElement('a');
          a.href = '/articles/aap-safe-sleep-guidelines/?cta=x.y'; a.target = '_blank'; a.textContent = 'read';
          document.body.appendChild(a); a.click();
          return window.__opened;
        }, platform);
        const u = opened.length === 1 ? new URL(opened[0]) : null;
        if (platform === 'ios') {
          ck(!!u && u.searchParams.get('in') === 'app' && u.searchParams.get('cta') === 'x.y' && u.pathname === '/articles/aap-safe-sleep-guidelines/',
            'native-bridge.js on iPhone opens an article in the sheet with ?in=app (its other params kept)', 'opened: ' + JSON.stringify(opened));
        } else {
          ck(!!u && !u.searchParams.has('in') && u.searchParams.get('cta') === 'x.y', 'native-bridge.js on Android opens the sheet without the mark', 'opened: ' + JSON.stringify(opened));
        }
      } catch (e) { ck(false, 'bridge (' + platform + ') ran', e.message); } finally { await ctx.close(); }
    }
  },
  async terms(browser, m) {
    const { ctx, page } = await visitor(browser, m);
    try {
      const s = await seen(page, '/terms/?in=app');
      const bad = s.text.match(/.{0,60}(\$\s?\d|free trial|Lemon Squeezy|\bpaddle\b|merchant of record).{0,40}/i);
      /* Hiding the payment lines must not take the law around them: section 7 names Paddle beside Google,
         Apple, Cloudflare and Firebase, so the hider lifts out Paddle's words, never the paragraph. */
      const lost = TERMS_KEEP.filter(([, re]) => !re.test(s.text)).map(([what]) => what);
      ck(!bad && !lost.length,
        '/terms/ in the sheet: no prices, trial or payment provider; keeps ' + TERMS_KEEP.map(([what]) => what).join(', '),
        bad ? bad[0] : 'lost: ' + lost.join(', '));
    } catch (e) { ck(false, '/terms/ loaded', e.message); } finally { await ctx.close(); }
  },
  /* Round 3: who takes the payment shows nowhere in the sheet, on the pages that name it and on staged
     lines in other cases. Each page keeps the lines around it (KEEP): hiding a whole block to lose one
     name must not take the rest of the policy with it. */
  async paddle(browser, m) {
    for (const p of PAY_PAGES) {
      const { ctx, page } = await visitor(browser, m);
      try {
        const s = await seen(page, p + '?in=app'), x = s.text.match(PAYS);
        const lost = (KEEP[p] || []).filter(([, re]) => !re.test(s.text)).map(([what]) => what);
        ck(!x && !lost.length,
          p + ' in the sheet names no payment provider' + (KEEP[p] ? ', and keeps ' + KEEP[p].map(([what]) => what).join(', ') : ''),
          x ? s.text.slice(Math.max(0, x.index - 60), x.index + 40) : 'lost: ' + lost.join(', '));
      } catch (e) { ck(false, p + ' loaded', e.message); } finally { await ctx.close(); }
    }
    for (const p of Object.keys(STAGED)) {
      const { ctx, page } = await visitor(browser, m, { staged: true });
      try {
        const s = await seen(page, p + '?in=app'), x = s.text.match(PAYS);
        ck(!x, p + ' in the sheet hides staged lines naming Paddle or a merchant of record in other cases',
          x ? s.text.slice(Math.max(0, x.index - 60), x.index + 40) : '');
      } catch (e) { ck(false, p + ' staged loaded', e.message); } finally { await ctx.close(); }
    }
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
  } finally { await closeServer(srv); }
}

async function control(browser) {
  console.log('\n0. control: on the web, without the mark, the same pages DO show Pricing or Pro (else the checks prove nothing)\n');
  for (const p of PAGES.concat(['/terms/'])) {
    const { ctx, page } = await visitor(browser, null);
    try { const s = await seen(page, p); ck(shown(s).length > 0 && (p !== '/terms/' || /\$\s?\d/.test(s.text)), p + ' without the mark shows Pricing or Pro', s.text.slice(0, 120)); }
    catch (e) { ck(false, p + ' without the mark loaded', e.message); } finally { await ctx.close(); }
  }
  // the paddle step's matcher, on the web: each page and each staged line DOES name who takes the payment
  for (const [p, opts] of PAY_PAGES.map((x) => [x, null]).concat(Object.keys(STAGED).map((x) => [x, { staged: true }]))) {
    const { ctx, page } = await visitor(browser, null, opts || undefined);
    try {
      const s = await seen(page, p);
      const want = opts ? STAGED[p].replace(/<[^>]+>/g, ' ').match(/[^.]+\./g).map((l) => l.trim()) : [];
      ck(PAYS.test(s.text) && want.every((l) => s.text.includes(l)), p + (opts ? ' with staged lines' : '') + ' on the web names who takes the payment', s.text.slice(0, 120));
    } catch (e) { ck(false, p + ' on the web loaded', e.message); } finally { await ctx.close(); }
  }
  // the search step's matcher, on the web: typing "9" in /faq/ search DOES find a price there
  const { ctx, page } = await visitor(browser, null);
  try {
    await seen(page, '/faq/'); await page.type('#faqQ', '9'); await new Promise((r) => setTimeout(r, 120));
    const s = await read(page);
    ck(/\$\s?9\b/.test(s.text), '/faq/ on the web: typing "9" in the search box finds the price', s.text.slice(0, 120));
  } catch (e) { ck(false, '/faq/ web search ran', e.message); } finally { await ctx.close(); }
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'],
  });
  try {
    await control(browser);
    const titles = { pages: '1. inside the app (?in=app): no Pricing link, no Pro, no price', next: '2. the mark lasts for the sheet',
      note: '3. /pricing/ is a neutral note', address: '4. the mark never reaches the web', storage: '5. blocked storage still hides, page after page',
      search: '6. the /faq/ search box brings no Pro back', bridge: '7. the app marks the sheet it opens, on iPhone only',
      terms: '8. /terms/ keeps its law, not its prices', paddle: '8b. no page in the sheet names who takes the payment',
      app: '9. "Start free" into the app, and its Pro sheet', slow: '10. a slow link shows nothing first' };
    for (const k of Object.keys(CHECKS)) { console.log('\n' + titles[k] + '\n'); await CHECKS[k](browser, null); }
    if (SELF_TEST) {
      console.log('\nSELF-TEST: broken copies of the hider. Each promise\'s check must go red on its own break.\n');
      /* First, each mutant must actually change the files it names. A missing anchor would only make the
         request fail, and a page that failed to load reads as red for the wrong reason. */
      const stale = new Set();
      for (const [name, mu] of Object.entries(MUTANTS)) {
        const files = [...new Set(Object.keys(mu.files).concat(Object.keys(mu.also || {})))], errs = [];
        for (const f of files) {
          try {
            const r = await get(BASE + f), out = rewrite(mu, f, r.body);
            if (r.status !== 200) errs.push(f + ' answered ' + r.status); else if (out.equals(r.body)) errs.push('nothing in ' + f + ' changed');
          } catch (e) { errs.push(e.message); }
        }
        if (errs.length) stale.add(name);
        ck(!errs.length, 'self-test ' + name + ': rewrites ' + files.join(', '), errs.join('; '));
      }
      for (const [name, mu] of Object.entries(MUTANTS)) {
        if (stale.has(name)) continue;
        // "all" is every check of the READING half; the bridge (the writing half) has its own mutant
        const keys = mu.checks === 'all' ? Object.keys(CHECKS).filter((k) => k !== 'slow' && k !== 'bridge') : mu.checks;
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
