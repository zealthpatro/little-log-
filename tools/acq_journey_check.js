#!/usr/bin/env node
/* An outside campaign tag reaches the app unchanged, whichever page it lands on.
 *
 *   node tools/acq_journey_check.js <base-url>
 *
 * Real Chrome, real pages from the tree server at <base-url>, shown to the browser AS
 * https://little-cubby.com, because some buttons link there in full and localStorage is per origin.
 * Every request is answered from the tree server or refused, and Chrome is told it can resolve no
 * host but this machine, so nothing reaches production. Pages carry the real policy from _headers.
 * Each visitor is a new browser context: nothing stored before they arrive.
 * The static half, over every shipped page, is tools/acq_check.js.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const puppeteer = require('puppeteer-core');
const dl = require('./gate_downloads');

const ROOT = path.join(__dirname, '..');
const BASE = (process.argv[2] || 'http://localhost:8080').replace(/\/$/, '');
const SITE = 'https://little-cubby.com';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CSP = (fs.readFileSync(path.join(ROOT, '_headers'), 'utf8').match(/^\s+Content-Security-Policy:\s*(.+)$/m) || [])[1];

/* The outside link also carries what must NOT be kept: a search term, a query, a birth date, a click id. */
const TAGGED = '?utm_source=creator-test&utm_medium=paid&utm_campaign=lane-b-proof&utm_content=v1'
  + '&utm_term=baby+rash+at+night&q=baby+fever&dob=2026-01-05&gclid=Cj0abc';
const OUTSIDE = { source: 'creator-test', medium: 'paid', campaign: 'lane-b-proof', content: 'v1' };
const inside = (source, campaign) => ({ source, medium: 'internal', campaign, content: '' });

const NAMED = ['/articles/counting-kicks/', '/features/', '/pregnancy/', '/vaccination-schedule/uae/'];
const OTHERS = ['/', '/how-it-works/', '/why/', '/pricing/', '/faq/', '/about/', '/contact/', '/editorial/',
  '/privacy/', '/terms/', '/refund/', '/de/impfkalender/', '/404.html', '/articles/',
  '/articles/baby-growth-monitoring/', '/articles/cubby-article-library/', '/g/']
  .concat(fs.readdirSync(path.join(ROOT, 'vaccination-schedule')).sort()
    .map((c) => '/vaccination-schedule/' + c + '/').filter((p) => !NAMED.includes(p)));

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

/* Did this request come from the capture script? Walks async parents too. */
function fromCapture(req) {
  let stack = (req.initiator() || {}).stack;
  while (stack) {
    if ((stack.callFrames || []).some((f) => /\/acq\.js(\?|$)/.test(f.url))) return true;
    stack = stack.parent;
  }
  return false;
}

const seen = { capture: [], policy: [], errors: [] };

async function visitor(browser, opts) {
  const o = opts || {};
  const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844 });
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    try {
      const u = new URL(req.url());
      if (fromCapture(req)) seen.capture.push(u.href);
      if (u.protocol === 'data:' || u.protocol === 'blob:') return await req.continue();
      if (o.stage && o.stage[u.pathname]) return await req.respond(o.stage[u.pathname]);
      if (u.origin !== SITE) return await req.abort();
      if (req.method() !== 'GET') return await req.respond({ status: 404, body: '' });
      const r = await get(BASE + u.pathname + u.search);
      const headers = { 'cache-control': 'no-store' };
      if (r.type.startsWith('text/html') && CSP) headers['content-security-policy'] = CSP;
      await req.respond({ status: r.status, contentType: r.type, headers, body: r.body });
    } catch (e) { try { await req.abort(); } catch (e2) {} }
  });
  page.on('pageerror', (e) => seen.errors.push(page.url() + ' ' + String((e && e.stack) || e)));
  page.on('console', (m) => { if (m.text().startsWith('CSPV ')) seen.policy.push(page.url() + ' ' + m.text()); });
  await page.evaluateOnNewDocument(() => document.addEventListener('securitypolicyviolation',
    (e) => console.log('CSPV ' + e.violatedDirective + ' ' + e.blockedURI)));
  if (o.before) await page.evaluateOnNewDocument(o.before);
  return { ctx, page };
}

const go = (page, p) => page.goto(SITE + p, { waitUntil: 'domcontentloaded', timeout: 60000 });
const raw = (page) => page.evaluate(() => { try { return localStorage.getItem('cubby-acq'); } catch (e) { return 'UNREADABLE'; } });
const parse = (s) => { try { return JSON.parse(s); } catch (e) { return null; } };
/* Exactly these fields and a timestamp. An extra field (a term, a date) is a failure. */
function is(stored, want) {
  const r = parse(stored);
  return !!r && Object.keys(r).sort().join() === Object.keys(want).concat('ts').sort().join()
    && Object.keys(want).every((k) => r[k] === want[k]) && r.ts > 0;
}

/* A person's tap on a visible link to `to`, preferring one of our campaign buttons. */
async function tap(page, to) {
  const href = await page.evaluate((wanted) => {
    const links = [...document.querySelectorAll('a[href]')].filter((a) => {
      const u = new URL(a.href, location.href);
      return u.origin === location.origin && u.pathname === wanted && a.getClientRects().length;
    });
    const pick = links.find((a) => /[?&](cta|utm_source)=/.test(a.href)) || links[0];
    if (!pick) return null;
    window.__pick = pick;
    return pick.href;
  }, to);
  if (!href) return null;
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 60000 }), page.evaluate(() => window.__pick.click())]);
  return href.replace(SITE, '');
}

/* Land with the outside tag, tap into the app the way a person would, read what the app holds. */
async function journey(browser, p, show) {
  const { ctx, page } = await visitor(browser);
  try {
    await go(page, p + TAGGED);
    const landed = await raw(page);
    const hops = [];
    let hop = await tap(page, '/app/');
    if (!hop) { const home = await tap(page, '/'); if (home) { hops.push(home); hop = await tap(page, '/app/'); } }
    if (hop) hops.push(hop);
    const atApp = hop && new URL(page.url()).pathname === '/app/' ? await raw(page) : null;
    if (show) {
      console.log('       landed  ' + p + TAGGED.slice(0, 96) + '…');
      console.log('       tapped  ' + (hops.join('  then  ') || '(no link to the app)'));
      console.log('       in app  ' + atApp);
    }
    ck(is(landed, OUTSIDE), p + ' keeps the outside tag on arrival, and nothing else', landed);
    ck(!!hop && atApp !== null && atApp === landed && is(atApp, OUTSIDE), p + ' → app: the same record, unchanged',
      hop ? 'in app: ' + atApp + '  via ' + hops.join(' then ') : 'found no link to the app to tap');
  } catch (e) { ck(false, p + ' journey ran', e.message); } finally { await ctx.close(); }
}

/* One visitor walking several pages; `steps` returns what the check needs. */
async function scenario(browser, name, steps, opts) {
  const { ctx, page } = await visitor(browser, opts);
  try { const [ok, detail] = await steps(page); ck(ok, name, detail); } catch (e) { ck(false, name, e.message); } finally { await ctx.close(); }
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'],
  });
  try {
    console.log('\n1. the four landing pages in the brief: tagged arrival → tap → app\n');
    for (const p of NAMED) await journey(browser, p, true);

    console.log('\n2. the same, on the other marketing pages and every vaccine country\n');
    for (const p of OTHERS) await journey(browser, p, false);

    console.log('\n3. who wins\n');
    await scenario(browser, 'an untagged article visit stores nothing until a button is used, then the article, marked internal', async (page) => {
      await go(page, '/articles/counting-kicks/');
      const before = await raw(page);
      const hop = await tap(page, '/app/');
      const after = await raw(page);
      return [before === null && is(after, inside('article', 'counting-kicks')), 'before ' + before + ' | tapped ' + hop + ' | after ' + after];
    });
    await scenario(browser, 'an outside tag arriving LATER replaces our own internal record', async (page) => {
      await go(page, '/articles/counting-kicks/');
      await tap(page, '/app/');
      await go(page, '/pregnancy/' + TAGGED);
      const after = await raw(page);
      return [is(after, OUTSIDE), after];
    });
    await scenario(browser, 'the first outside tag wins over a second one, on a page and then in the app', async (page) => {
      await go(page, '/features/?utm_source=first&utm_medium=bio&utm_campaign=one');
      const first = await raw(page);
      await go(page, '/articles/counting-kicks/?utm_source=second&utm_campaign=two');
      await tap(page, '/app/');
      await go(page, '/app/?utm_source=third&utm_campaign=three');
      const after = await raw(page);
      return [first !== null && after === first && (parse(first) || {}).source === 'first', first + ' → ' + after];
    });
    await scenario(browser, 'our own button between two of our pages (game page → home) stays internal', async (page) => {
      await go(page, '/g/');
      const hop = await tap(page, '/');
      const after = await raw(page);
      return [is(after, inside('guest-game', 'share')) || is(after, inside('guest-game', 'footer')), 'tapped ' + hop + ' | ' + after];
    });

    console.log('\n4. straight into the app (its own inline copy)\n');
    await scenario(browser, 'an outside tag on /app/ is kept, without the term, query, date or click id', async (page) => {
      await go(page, '/app/' + TAGGED);
      const r = await raw(page);
      return [is(r, OUTSIDE), r];
    });
    await scenario(browser, 'cta= on /app/ is kept as internal', async (page) => {
      await go(page, '/app/?cta=article.counting-kicks&read=counting-kicks');
      const r = await raw(page);
      return [is(r, inside('article', 'counting-kicks')), r];
    });

    console.log('\n5. only plain campaign words are kept\n');
    await scenario(browser, 'an email address and a sentence are dropped; a plain value beside them is kept', async (page) => {
      await go(page, '/features/?utm_source=jane%40example.com&utm_campaign=my+baby+is+sick&utm_content=ok_1');
      const r = await raw(page);
      return [is(r, { source: '', medium: '', campaign: '', content: 'ok_1' }), r];
    });
    await scenario(browser, 'nothing usable (bad values, a medium alone, a malformed cta) stores nothing', async (page) => {
      const got = [];
      for (const q of ['?utm_source=jane%40example.com', '?utm_medium=paid', '?cta=Jane+Doe', '?cta=article', '?dob=2026-01-05&utm_term=x']) {
        await go(page, '/features/' + q);
        got.push(await raw(page));
      }
      return [got.every((r) => r === null), JSON.stringify(got)];
    });
    await scenario(browser, 'a very long value is cut to 64 characters', async (page) => {
      await go(page, '/why/?utm_campaign=' + 'a'.repeat(300));
      const r = parse(await raw(page));
      return [!!r && r.campaign === 'a'.repeat(64), r && r.campaign.length];
    });
    await scenario(browser, 'a damaged stored record does not block the next outside tag', async (page) => {
      await go(page, '/why/');
      await page.evaluate(() => localStorage.setItem('cubby-acq', '{not json'));
      await go(page, '/why/' + TAGGED);
      const r = await raw(page);
      return [is(r, OUTSIDE), r];
    });
    const at = seen.errors.length;
    await scenario(browser, 'when the browser refuses storage, the page and its button still work', async (page) => {
      await go(page, '/articles/counting-kicks/' + TAGGED);
      const hop = await tap(page, '/app/');
      const mine = seen.errors.slice(at).filter((e) => /acq|Quota|refused/i.test(e));
      return [!!hop && mine.length === 0, 'tapped ' + hop + ' | ' + mine.join(' ; ')];
    }, { before: () => { Storage.prototype.setItem = function () { throw new Error('refused'); }; } });

    console.log('\n6. quiet: no request of its own, nothing the policy refused\n');
    const served = await get(BASE + '/acq.js');
    let mine = null; try { mine = fs.readFileSync(path.join(ROOT, 'acq.js')); } catch (e) {}
    ck(!!mine && served.status === 200 && served.body.equals(mine), 'the server is serving THIS tree\'s acq.js', 'status ' + served.status);
    ck(!!CSP && /script-src[^;]*'self'/.test(CSP), 'the pages carried the policy from _headers', CSP);
    ck(seen.capture.length === 0, 'the capture script started no request in any journey above', seen.capture.slice(0, 4).join(' '));
    ck(seen.policy.length === 0, 'the policy refused nothing in any journey above', seen.policy.slice(0, 3).join(' | '));
    const bad = seen.errors.filter((e) => /acq/i.test(e));
    ck(bad.length === 0, 'no page error names the capture', bad.slice(0, 2).join(' | '));

    /* Both lines above can only report an ABSENCE. Stage each thing and make the same matchers find it. */
    const before = { capture: seen.capture.length, policy: seen.policy.length };
    const { ctx, page } = await visitor(browser, { stage: {
      '/__control/': { status: 200, contentType: 'text/html', headers: { 'content-security-policy': CSP || '' },
        body: '<!doctype html><title>c</title><script src="/__control/acq.js"></script><script src="https://third.example/pixel.js"></script>' },
      '/__control/acq.js': { status: 200, contentType: 'text/javascript', body: "fetch('/api/beacon').catch(function(){});" },
    } });
    await go(page, '/__control/');
    await new Promise((r) => setTimeout(r, 800));
    await ctx.close();
    ck(seen.capture.length > before.capture, 'control: a request from a script named acq.js IS seen');
    ck(seen.policy.length > before.policy, 'control: a third-party script IS refused by the policy, and seen');
  } finally { await browser.close(); }

  console.log('\n' + (fails ? 'FAIL: ' + fails + ' failed, ' + passes + ' passed' : 'PASS: ' + passes + ' passed') + '\n');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
