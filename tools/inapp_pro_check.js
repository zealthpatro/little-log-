#!/usr/bin/env node
/* Inside the iPhone app the site shows no Pro and no prices (Apple 3.1.1); outside it, it does.
 *
 *   node tools/inapp_pro_check.js <base-url>             judge the tree served at <base-url>
 *   node tools/inapp_pro_check.js <base-url> --self-test also serve an acq.js that ignores the mark,
 *                                                        and expect every in-app check to go red
 *
 * WHY. The iPhone app opens articles in an in-app Safari sheet (app/native-bridge.js). Every page's nav
 * links /pricing/ ($9/month, "Register for Pro"), and the app cannot reach into that sheet to hide it.
 * So the bridge marks the address with ?in=app and /acq.js, which every marketing page loads in <head>,
 * keeps the mark for the sheet's session and hides Pricing links, Pro copy and price lines; /pricing/
 * itself becomes a neutral note.
 *
 * Real Chrome, real pages from the tree server, shown AS https://little-cubby.com with the real CSP.
 * Every request is answered from the tree server or refused. Each visitor is a fresh browser context.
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

let passes = 0, fails = 0;
const ck = (ok, what, detail) => {
  if (ok) { passes++; console.log('  ok   ' + what); } else { fails++; console.log('  FAIL ' + what + (detail !== undefined ? '\n         ' + String(detail).slice(0, 300) : '')); }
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

/* A visitor whose requests are answered from the tree server. `blind` serves an acq.js that never sees the mark. */
async function visitor(browser, blind) {
  const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
  const page = await ctx.newPage();
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    try {
      const u = new URL(req.url());
      if (u.origin !== SITE || req.method() !== 'GET') return await req.respond({ status: 404, body: '' });
      const r = await get(BASE + u.pathname + u.search);
      let body = r.body;
      if (blind && u.pathname === '/acq.js') body = Buffer.from(body.toString().replace(/in=app/g, 'in=never'));
      const headers = {};
      if (r.type.startsWith('text/html') && CSP) headers['content-security-policy'] = CSP;
      await req.respond({ status: r.status, contentType: r.type, headers, body });
    } catch (e) { try { await req.abort(); } catch (_) {} }
  });
  return { ctx, page };
}

/* What a reader can see: rendered text, plus any visible link to /pricing. */
async function seen(page, url) {
  await page.goto(SITE + url, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => !document.documentElement.classList.contains('in-app') ||
    document.documentElement.classList.contains('in-app-ready'), { timeout: 5000 });
  return page.evaluate(() => ({
    text: document.body.innerText,
    links: [...document.querySelectorAll('a[href]')].filter((a) => /\/pricing(\/|$|\?)/.test(new URL(a.href).pathname + '/')
      && new URL(a.href).hostname.endsWith('little-cubby.com') && a.getClientRects().length).length,
  }));
}
const shown = (s) => BANNED.filter(([, re]) => re.test(s.text)).map(([n]) => n).concat(s.links ? [s.links + ' Pricing link(s)'] : []);

async function run(browser, blind) {
  console.log('\n1. inside the app (?in=app): no Pricing link, no Pro, no price\n');
  for (const p of PAGES) {
    const { ctx, page } = await visitor(browser, blind);
    try { const s = await seen(page, p + '?in=app'); const bad = shown(s); ck(!bad.length, p + ' with the mark shows none', 'shows: ' + bad.join(', ')); }
    catch (e) { ck(false, p + ' with the mark loaded', e.message); } finally { await ctx.close(); }
  }
  console.log('\n2. the mark lasts for the sheet: a page opened next, without it, stays covered\n');
  {
    const { ctx, page } = await visitor(browser, blind);
    try {
      await seen(page, '/articles/aap-safe-sleep-guidelines/?in=app');
      const s = await seen(page, '/faq/');
      const bad = shown(s); ck(!bad.length, '/faq/ opened next in the same sheet shows none', 'shows: ' + bad.join(', '));
    } catch (e) { ck(false, 'second page loaded', e.message); } finally { await ctx.close(); }
  }
  console.log('\n3. /pricing/ in the app is a neutral note\n');
  {
    const { ctx, page } = await visitor(browser, blind);
    try { const s = await seen(page, '/pricing/?in=app'); ck(/open this on the web/i.test(s.text), '/pricing/ says "Open this on the web"', s.text.slice(0, 200)); }
    catch (e) { ck(false, '/pricing/ loaded', e.message); } finally { await ctx.close(); }
  }
}

async function control(browser) {
  console.log('\n0. control: on the web, without the mark, the same pages DO show Pricing (else the checks above prove nothing)\n');
  for (const p of PAGES) {
    const { ctx, page } = await visitor(browser, false);
    try { const s = await seen(page, p); ck(shown(s).length > 0, p + ' without the mark shows Pricing or Pro', s.text.slice(0, 120)); }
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
    await run(browser, false);
    if (SELF_TEST) {
      const before = { passes, fails };
      console.log('\nSELF-TEST: an acq.js that ignores the mark. Every in-app check above must now fail.\n');
      await run(browser, true);
      const redNow = fails - before.fails, greenNow = passes - before.passes;
      passes = before.passes; fails = before.fails;
      ck(greenNow === 0 && redNow === PAGES.length + 2, 'self-test: all ' + (PAGES.length + 2) + ' in-app checks went red without the hider',
        greenNow + ' stayed green');
    }
  } finally { await browser.close(); }
  console.log('\n' + (fails ? 'FAIL: ' + fails + ' failed, ' + passes + ' passed' : 'PASS: ' + passes + ' checks'));
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
