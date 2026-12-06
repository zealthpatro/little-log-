#!/usr/bin/env node
/* T88 (UX flow audit, 6 Dec 2026): the iPhone home-screen app leads with the way in that works.
 *
 * In an installed iPhone home-screen app (a PWA added from Safari), Google and Apple finish in
 * Safari's own storage, which the app cannot see, so a parent who taps either waits 25 seconds for
 * stuckSignInMsg. The email code is the one method that signs her in where she is
 * (test/ios-signin-code.test.js proves that end to end). The screen still led with Apple and Google
 * and offered the code as a small underlined link under them.
 *
 * Now, only in the home-screen app: a lead line, the email box open first, Google and Apple folded
 * under "Other ways to sign in" with a line saying they finish in Safari, their handlers still
 * attached. The install sheet says she will sign in once more with a code.
 *
 * Sections:
 *   A. home-screen app at 390: the code box is open and first, the other two are folded and still wired.
 *   B. the same at 320: nothing runs past the screen.
 *   B2. a short screen, 320 by 568.
 *   C2, C3. COMPANIONS: the native wrapper and a Mac "Add to Dock" app are not the home-screen app.
 *   C. COMPANION, plain iPhone Safari (not installed): unchanged, Google leads and the code is a link.
 *      The "code box is first" matcher reads false here, so A's green is not the matcher being blind.
 *   D. the iPhone install sheet says she signs in once more with a code, and drops "no password".
 *
 * SCOPE: signed out on a local server, no Firebase project reached; the buttons are not pressed. The
 * native wrapper is not covered here (it is not a home-screen app and keeps its own order).
 *
 *   PORT=9549 node tools/serve.js &
 *   node test/t88-ios-homescreen-email-first.test.js http://localhost:9549
 */
const puppeteer = require(__dirname + '/../tools/node_modules/puppeteer-core');
const { downloadBehavior } = require(__dirname + '/../tools/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:9549';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function open(browser, width, standalone, opts) {
  opts = opts || {};
  const ctx = await browser.createBrowserContext({ downloadBehavior: downloadBehavior() });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.setUserAgent(opts.ua || IPHONE);
  await page.setViewport({ width, height: opts.height || 800, isMobile: !opts.desktop, hasTouch: !opts.desktop });
  if (opts.native) await page.evaluateOnNewDocument(() => { window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: {} }; });
  if (standalone) {
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'standalone', { get: () => true, configurable: true });
      const mm = window.matchMedia.bind(window);
      window.matchMedia = (q) => (/display-mode:\s*standalone/.test(q)
        ? { matches: true, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, onchange: null }
        : mm(q));
    });
  }
  const cdp = await page.createCDPSession();
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await page.goto(BASE + '/app/', { waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.ll-email-row', { timeout: 30000 }).catch(() => {});
  await sleep(400);
  return { ctx, page, errs };
}

/* Where things are, read off the screen. "first" asks the question a parent's eye asks: is the code
   box the first way in on the screen, above every Google and Apple button that is visible? */
const read = (page) => page.evaluate(() => {
  /* checkVisibility, because a closed <details> hides its content with content-visibility and its
     children still report layout boxes; getClientRects alone calls them visible. */
  const vis = (el) => !!el && (typeof el.checkVisibility === 'function'
    ? el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true, opacityProperty: true })
    : (el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'));
  const top = (el) => el.getBoundingClientRect().top;
  const form = document.querySelector('.ll-email-form'), toggle = document.querySelector('.ll-email-toggle');
  const btns = [].slice.call(document.querySelectorAll('.ll-cta, .ll-apple-cta'));
  const shown = btns.filter(vis);
  const fold = document.querySelector('details.ll-other-ways');
  return {
    pwaClass: !!document.querySelector('.lp-iospwa'),
    formOpen: vis(form),
    toggleShown: vis(toggle),
    first: vis(form) && shown.every((b) => top(form) < top(b)),
    shownBtns: shown.map((b) => b.textContent.trim()),
    fold: fold ? { open: fold.open, summary: (fold.querySelector('summary') || {}).textContent, note: (fold.querySelector('.ll-other-note') || {}).textContent, btns: [].slice.call(fold.querySelectorAll('.ll-cta, .ll-apple-cta')).map((b) => ({ t: b.textContent.trim(), wired: typeof b.onclick === 'function' })) } : null,
    lead: (document.querySelector('.ll-email-lead') || {}).textContent || '',
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    rowRight: form ? form.getBoundingClientRect().right : 0,
    vw: document.documentElement.clientWidth,
  };
});

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });

  console.log('\nA. the iPhone home-screen app at 390');
  {
    const { ctx, page, errs } = await open(browser, 390, true);
    const r = await read(page);
    ok('the screen knows it is the home-screen app', r.pwaClass, r);
    ok('a lead line says how to sign in here', /code from your email/i.test(r.lead), r.lead);
    ok('the email box is open without a tap', r.formOpen && !r.toggleShown, r);
    ok('the code box is the first way in, above any Google or Apple button', r.first, r);
    ok('Google and Apple are folded away, not on the screen', r.shownBtns.length === 0, r.shownBtns);
    ok('they sit under "Other ways to sign in"', !!r.fold && /Other ways to sign in/.test(r.fold.summary), r.fold);
    ok('the fold says they finish in Safari', !!r.fold && /finish in Safari/.test(r.fold.note || ''), r.fold);
    ok('Google is in the fold and still wired', !!r.fold && r.fold.btns.some((b) => /Google/.test(b.t) && b.wired), r.fold && r.fold.btns);
    ok('Apple is in the fold and still wired', !!r.fold && r.fold.btns.some((b) => /Apple/.test(b.t) && b.wired), r.fold && r.fold.btns);
    const lab = await page.evaluate(() => { const i = document.querySelector('.ll-email-form input'); const id = i && i.getAttribute('aria-labelledby'); const l = id && document.getElementById(id); return l ? l.textContent : ''; });
    ok('the email box is labelled by the lead line, not just a placeholder', /code from your email/i.test(lab), lab);
    await page.evaluate(() => { const d = document.querySelector('details.ll-other-ways'); if (d) d.open = true; });
    await sleep(150);
    const r2 = await read(page);
    ok('opening the fold shows them', r2.shownBtns.length >= 1, r2.shownBtns);
    ok('the page threw nothing', errs.length === 0, errs);
    await ctx.close();
  }

  console.log('\nB. the same at 320');
  {
    const { ctx, page } = await open(browser, 320, true);
    const r = await read(page);
    ok('the email box is open and first at 320', r.formOpen && r.first, r);
    ok('nothing runs past the screen', r.overflow <= 0 && r.rowRight <= r.vw, { overflow: r.overflow, rowRight: r.rowRight, vw: r.vw });
    await ctx.close();
  }

  console.log('\nB2. a short iPhone screen, 320 by 568');
  {
    const { ctx, page } = await open(browser, 320, true, { height: 568 });
    const r = await read(page);
    ok('the email box is open and first on a short screen', r.formOpen && r.first, r);
    ok('nothing runs past the short screen', r.overflow <= 0 && r.rowRight <= r.vw, { overflow: r.overflow, rowRight: r.rowRight });
    await ctx.close();
  }

  console.log('\nC2. COMPANION: the native iPhone app (Capacitor) is not the home-screen app');
  {
    const { ctx, page } = await open(browser, 390, true, { native: true });
    const r = await read(page);
    ok('the native app gets no fold and is not marked', !r.pwaClass && !r.fold, r);
    await ctx.close();
  }

  console.log('\nC3. COMPANION: a Mac "Add to Dock" web app is not an iPhone');
  {
    const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
    const { ctx, page } = await open(browser, 1200, true, { ua: MAC, desktop: true });
    const r = await read(page);
    ok('a desktop standalone app gets no fold', !r.pwaClass && !r.fold, r);
    await ctx.close();
  }

  console.log('\nC. COMPANION: plain iPhone Safari, not installed, is unchanged');
  {
    const { ctx, page } = await open(browser, 390, false);
    const r = await read(page);
    ok('not marked as the home-screen app', !r.pwaClass, r);
    ok('Google is on the screen', r.shownBtns.some((t) => /Google/.test(t)), r.shownBtns);
    ok('the code is still a link, closed', r.toggleShown && !r.formOpen, r);
    ok('COMPANION: the "code box first" matcher reads false here', r.first === false, r);
    await ctx.close();
  }

  console.log('\nD. the iPhone install sheet');
  {
    const { ctx, page } = await open(browser, 390, false);
    const txt = await page.evaluate(() => { try { openInstall(); } catch (e) { return 'threw ' + e.message; } const o = document.getElementById('cbInstallOv'); return o ? o.textContent.replace(/\s+/g, ' ') : ''; });
    ok('it says she signs in once more with a code', /sign in once more with a code/i.test(txt), txt.slice(0, 200));
    ok('it no longer promises "no password each time"', !/no password each time/i.test(txt), txt.slice(0, 200));
    await ctx.close();
  }

  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('T88-IOS-HOMESCREEN-EMAIL-FIRST: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
