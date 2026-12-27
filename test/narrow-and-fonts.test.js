/* Three findings from the font-mockup render harness (17 Dec 2026, origin/main v506).
 *
 *   A. At 320px the first-run chooser clipped its top: .ob-wrap centred its card with align-items while
 *      it scrolled, so a card taller than the screen overflowed upward, past scrollTop 0, and the
 *      "Cubby" wordmark could never be reached. The card's top must sit inside the wrap at scrollTop 0,
 *      and its bottom must be reachable by scrolling. On a screen tall enough it is still centred.
 *   B. At 320px the running-timer banner pushed Stop past its own right edge (34:03 already, worse at
 *      1:11:11). Stop, the clock and the "started ... · change" line must all sit inside the banner's
 *      padding and never overlap, for a short, a long and a capped sleep, a nursing timer, and two
 *      babies, on every tab the banner shows on, at 320, 360 and 390.
 *   C. fonts.css declared one URL per weight, and every one of those files was the same variable font,
 *      so a cold load fetched the same bytes several times. A cold home load must fetch no two font
 *      files with identical bytes, and at most one file per family and subset.
 *
 *   --self-test stages each failure on the fixed tree and requires the same matchers to find it:
 *      A' the old centring put back, B' a Stop button made too wide, C' two weights of one family
 *      pointed at two of the identical files.
 *
 *   node test/narrow-and-fonts.test.js <base url of this tree's server> [--self-test]
 * Fictional baby (Robin). Clock pinned to Wed 16 Dec 2026, 3:14 AM local (day and hour).
 */
'use strict';
const path = require('path');
const crypto = require('crypto');
const puppeteer = require(path.join(__dirname, '..', 'tools', 'node_modules', 'puppeteer-core'));
const { downloadBehavior } = require('../tools/gate_downloads.js');
// A grades the sheet first run, still the rollout-off path; the story at 320px is test/onboard-story.test.js
const { sheetsFirstRun, SHEETS } = require('./helpers/story-off.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = (process.argv[2] || '').replace(/\/$/, '');
const SELF = process.argv.includes('--self-test');
if (!/^https?:/.test(BASE)) { console.error('Pass the base URL of the server for THIS tree, e.g. node test/narrow-and-fonts.test.js http://localhost:7821'); process.exit(2); }

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CLOCK = new Date(2026, 11, 16, 3, 14, 0, 0).getTime();
const DAY = 86400000;
const ROBIN = { id: 'b1', name: 'Robin', birth: CLOCK - 68 * DAY, sex: 'F', routines: [], feedType: 'combo' };
const SEEN = { home: 1, log: 1, growth: 1, album: 1, health: 1, welcome: 1, tip_getstarted: 1 };
const seed = (o) => Object.assign({
  babies: [ROBIN], activeBabyId: 'b1', events: [{ id: 'f1', type: 'feed', method: 'bottle', amount: 110, unit: 'ml', babyId: 'b1', time: CLOCK - 64 * 60000 }],
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: SEEN }, timers: {},
  milestones: [], meds: [], photos: [], vaccines: {}, illnesses: [], pregnancy: null, notes: [],
}, o || {});
const ago = (ms) => CLOCK - ms;
const H = 3600000, M = 60000, S = 1000;
const TIMERS = {
  'sleep 34:03': { timers: { b1: { sleep: { start: ago(34 * M + 3 * S) } } } },
  'sleep 1:11:11': { timers: { b1: { sleep: { start: ago(H + 11 * M + 11 * S) } } } },
  'sleep 23:59:59': { timers: { b1: { sleep: { start: ago(23 * H + 59 * M + 59 * S), ack: CLOCK } } } },
  'sleep capped 24:00:00+': { timers: { b1: { sleep: { start: ago(30 * H), ack: CLOCK } } } },
  'nursing left 1:11:11': { timers: { b1: { feed: { start: ago(H + 11 * M + 11 * S), side: 'left' } } } },
  'two babies, both running': {
    babies: [ROBIN, Object.assign({}, ROBIN, { id: 'b2', name: 'Bartholomew' })],
    timers: { b1: { sleep: { start: ago(H + 11 * M + 11 * S) } }, b2: { feed: { start: ago(22 * M), side: 'right' } } },
  },
};

async function newPage(browser, w, h) {
  const ctx = await browser.createBrowserContext({ downloadBehavior: downloadBehavior() });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(String(e.message || e).slice(0, 160)));
  await p.evaluateOnNewDocument((shift) => {
    const R = Date;
    function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
    D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
    window.Date = D;
  }, CLOCK - Date.now());
  await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await p.setViewport({ width: w, height: h, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  return { ctx, p, errs };
}
async function boot(p, s) {
  /* Before boot, so the app reads the household on its first run (a reload's teardown would re-stamp it). */
  await p.evaluateOnNewDocument((s) => {
    if (location.pathname.indexOf('/app') !== 0) return;
    try {
      localStorage.clear();
      if (s) { localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local'); localStorage.setItem('cubby-seen-local', JSON.stringify(s.settings.seen)); }
    } catch (e) {}
  }, s || null);
  await sheetsFirstRun(p);   // after the clear above, so it survives it
  await p.goto(BASE + '/app/?e2e=1' + SHEETS, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.evaluate(() => (document.fonts ? document.fonts.ready.then(() => 1) : 1));
  await sleep(900);
}
const addCss = (p, css) => p.evaluate((css) => { const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); }, css);

/* ---------- A: the first-run chooser ---------- */
async function welcomeGeom(p) {
  return p.evaluate(() => {
    const wrap = document.querySelector('.ob-wrap'), card = wrap && wrap.querySelector('.ob-card'), logo = card && card.querySelector('.logo');
    if (!wrap || !card || !logo) return null;
    wrap.scrollTop = 0;
    const w0 = wrap.getBoundingClientRect(), c0 = card.getBoundingClientRect(), l0 = logo.getBoundingClientRect();
    wrap.scrollTop = wrap.scrollHeight;
    const w1 = wrap.getBoundingClientRect(), c1 = card.getBoundingClientRect();
    wrap.scrollTop = 0;
    return { logo: logo.textContent.trim(), wrapTop: w0.top, cardTop: c0.top, logoTop: l0.top, wrapBottom: w1.bottom, cardBottom: c1.bottom,
      gapTop: c0.top - w0.top, gapBottom: w0.bottom - c0.bottom, fits: card.offsetHeight <= wrap.clientHeight };
  });
}
const welcomeVerdict = (g) => !!g && g.cardTop >= g.wrapTop - 0.5 && g.logoTop >= g.wrapTop && g.cardBottom <= g.wrapBottom + 0.5;

/* ---------- B: the timer banner ---------- */
async function bannerGeom(p) {
  return p.evaluate(() => [...document.querySelectorAll('.active-banner')].filter((b) => b.offsetParent).map((b) => {
    const r = b.getBoundingClientRect(), cs = getComputedStyle(b);
    const inner = { left: r.left + parseFloat(cs.paddingLeft), right: r.right - parseFloat(cs.paddingRight) };
    const stop = b.querySelector('.stop-btn').getBoundingClientRect();
    const info = b.querySelector('.info');
    /* Every text box inside .info, measured by its own glyph boxes (a Range), so text that spills out of
       a shrunken .info counts even when .info itself reports a narrow box. */
    let textRight = -1e9;
    const w = document.createTreeWalker(info, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      if (!n.textContent.trim()) continue;
      const rg = document.createRange(); rg.selectNodeContents(n);
      for (const q of rg.getClientRects()) textRight = Math.max(textRight, q.right);
    }
    const time = b.querySelector('.time');
    return { time: time.textContent.trim(), label: b.querySelector('.lbl').textContent.trim(), sub: b.querySelector('.sub').textContent.trim(),
      inner, stopLeft: stop.left, stopRight: stop.right, stopW: stop.width, textRight, scrollW: b.scrollWidth, clientW: b.clientWidth };
  }));
}
function bannerProblems(g) {
  const out = [];
  if (g.stopRight > g.inner.right + 0.5) out.push('Stop runs ' + (g.stopRight - g.inner.right).toFixed(1) + 'px past the padding');
  if (g.textRight > g.stopLeft + 0.5) out.push('text runs ' + (g.textRight - g.stopLeft).toFixed(1) + 'px under Stop');
  if (g.scrollW > g.clientW + 0.5) out.push('banner scrolls sideways ' + (g.scrollW - g.clientW) + 'px');
  if (g.stopW < 44) out.push('Stop is ' + g.stopW.toFixed(1) + 'px wide, under the 44px target');
  return out;
}
const TABS = ['home', 'log', 'album', 'health'];

/* ---------- C: font requests on a cold load ---------- */
async function fontLoads(browser, prep) {
  const { ctx, p, errs } = await newPage(browser, 390, 844);
  const got = [];
  p.on('response', async (res) => {
    const u = res.url();
    if (!/\/app\/fonts\/[^/?]+\.woff2(\?|$)/.test(u)) return;
    try { const buf = await res.buffer(); got.push({ url: u.replace(BASE, ''), bytes: buf.length, md5: crypto.createHash('md5').update(buf).digest('hex') }); }
    catch (e) { got.push({ url: u.replace(BASE, ''), bytes: -1, md5: 'unread:' + u }); }
  });
  await p.setCacheEnabled(false);
  if (prep) await prep(p); else await boot(p, seed(TIMERS['sleep 34:03']));
  await sleep(600);
  await ctx.close();
  return { got, errs };
}
function fontProblems(got) {
  const out = [], byHash = {}, bySlot = {};
  for (const g of got) (byHash[g.md5] = byHash[g.md5] || new Set()).add(g.url);
  for (const h in byHash) if (byHash[h].size > 1) out.push('same bytes under ' + byHash[h].size + ' URLs: ' + [...byHash[h]].join(', '));
  for (const g of got) {
    const m = g.url.match(/\/([a-z]+)(?:-\d{3})?-(latin(?:-ext)?)\.woff2/);
    const slot = m ? m[1] + ' ' + m[2] : g.url;
    (bySlot[slot] = bySlot[slot] || new Set()).add(g.url);
  }
  for (const s in bySlot) if (bySlot[s].size > 1) out.push(s + ' fetched as ' + bySlot[s].size + ' files');
  return out;
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--hide-scrollbars'], downloadBehavior: downloadBehavior() });
  const allErrs = [];
  try {
    /* The tree under test, printed, so a verdict can never be about some other checkout. */
    const sw = await (await fetch(BASE + '/app/sw.js')).text();
    console.log('tree: ' + BASE + ' (' + ((sw.match(/little-log-v\d+/) || ['?'])[0]) + ')');

    console.log('A. first-run chooser');
    for (const [w, h] of [[320, 568], [320, 700], [360, 640], [390, 844]]) {
      const { ctx, p, errs } = await newPage(browser, w, h);
      await boot(p, null);
      const g = await welcomeGeom(p);
      ok(w + 'x' + h + ': the "Cubby" wordmark and the card top are on screen at scrollTop 0, the bottom is reachable', welcomeVerdict(g) && g.logo === 'Cubby', g);
      allErrs.push(...errs);
      await ctx.close();
    }
    {
      const { ctx, p, errs } = await newPage(browser, 390, 1400);
      await boot(p, null);
      const g = await welcomeGeom(p);
      ok('390x1400: a card that fits is still centred (top and bottom gaps within 2px)', !!g && g.fits && Math.abs(g.gapTop - g.gapBottom) <= 2, g);
      allErrs.push(...errs);
      await ctx.close();
    }

    console.log('B. running-timer banner');
    for (const w of [320, 360, 390]) {
      for (const [name, o] of Object.entries(TIMERS)) {
        const { ctx, p, errs } = await newPage(browser, w, 700);
        await boot(p, seed(o));
        for (const tab of TABS) {
          await p.evaluate((t) => { go(t); }, tab);
          await sleep(350);
          const gs = await bannerGeom(p);
          const probs = gs.map(bannerProblems).filter((x) => x.length);
          const want = name.indexOf('two') === 0 ? 2 : 1;
          ok(w + 'px ' + tab + ', ' + name + ': ' + gs.length + ' banner(s), Stop and every line inside, nothing under Stop',
            gs.length === want && !probs.length, { probs, gs: gs.map((g) => [g.label, g.time, g.sub, Math.round(g.stopRight), Math.round(g.inner.right)]) });
        }
        allErrs.push(...errs);
        await ctx.close();
      }
    }

    console.log('C. font requests on a cold home load');
    {
      const { got, errs } = await fontLoads(browser);
      const probs = fontProblems(got);
      console.log('    fetched: ' + got.map((g) => g.url.replace('/app/fonts/', '') + ' ' + g.bytes).join(', '));
      ok('fonts were fetched at all (the listener sees them)', got.length >= 2, got);
      ok('no two font files with the same bytes, one file per family and subset (' + got.length + ' font requests)', !probs.length, probs);
      allErrs.push(...errs);
    }

    if (SELF) {
      console.log('Self-test: each matcher must find its staged failure on this tree');
      {
        const { ctx, p } = await newPage(browser, 320, 568);
        await boot(p, null);
        await addCss(p, '.ob-wrap{align-items:center!important;justify-content:center!important}.ob-wrap>.ob-card{margin:0!important}');
        const g = await welcomeGeom(p);
        ok("A' the old centring put back clips the chooser's top, and the welcome check says so", !!g && !welcomeVerdict(g), g);
        await ctx.close();
      }
      {
        const { ctx, p } = await newPage(browser, 320, 700);
        await boot(p, seed(TIMERS['sleep 1:11:11']));
        await addCss(p, '.stop-btn{min-width:150px!important;flex-shrink:0!important}');
        const gs = await bannerGeom(p);
        const probs = gs.map(bannerProblems).filter((x) => x.length);
        ok("B' a Stop made too wide for a 320px banner is caught", gs.length === 1 && probs.length === 1, { probs });
        await ctx.close();
      }
      {
        const { got } = await fontLoads(browser, async (p) => {
          await p.goto(BASE + '/app/fonts/fonts.css', { waitUntil: 'load' });
          await p.setContent('<!doctype html><html><head><base href="' + BASE + '/app/"><style>' +
            "@font-face{font-family:'Dup';font-weight:400;src:url(fonts/fraunces-400-latin.woff2) format('woff2')}" +
            "@font-face{font-family:'Dup';font-weight:700;src:url(fonts/fraunces-700-latin.woff2) format('woff2')}" +
            "p{font-family:'Dup'}</style></head><body><p>Robin</p><p style=\"font-weight:700\">Robin</p></body></html>", { waitUntil: 'networkidle0' });
          await p.evaluate(() => document.fonts.ready.then(() => 1));
        });
        const probs = fontProblems(got);
        ok("C' two weights pointed at two of the identical Fraunces files are caught as duplicate bytes", probs.some((x) => /same bytes/.test(x)) && probs.some((x) => /fraunces latin fetched as 2/.test(x)), { got, probs });
      }
    }
    ok('no page errors', !allErrs.length, allErrs.slice(0, 5));
  } finally {
    await browser.close();
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
