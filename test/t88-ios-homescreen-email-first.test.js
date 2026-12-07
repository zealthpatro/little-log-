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
 * under "Other ways to sign in" with a line giving the route that works (little-cubby.com in Safari),
 * their handlers still attached. The install sheet names the address her code goes to.
 *
 * Sections:
 *   A. home-screen app at 390: the code box is open and first, the other two are folded and still wired.
 *   B. the same at 320: nothing runs past the screen.
 *   B2. a short screen, 320 by 568.
 *   C2, C3. COMPANIONS: the native wrapper and a Mac "Add to Dock" app are not the home-screen app.
 *   C. COMPANION, plain iPhone Safari (not installed): unchanged, Google leads and the code is a link.
 *      The "code box is first" matcher reads false here, so A's green is not the matcher being blind.
 *   D. the iPhone install sheet says she signs in once more with a code, and drops "no password".
 *   D2. signed in with an Apple relay address, the sheet names that exact address and says Apple
 *       forwards it; D2b, an address with markup in it shows as text; D3 is D2's companion, an
 *       everyday address with no Apple line.
 *   E. on the home-screen app an undeliverable address, then a Google popup that never comes back: each
 *      time the screen gives the route that works, little-cubby.com in Safari.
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
/* The route that works from the home-screen app, said in words she can act on. */
const ROUTE = /little-cubby\.com in Safari to sign in with (Google or Apple|them)/;
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function open(browser, width, standalone, opts) {
  opts = opts || {};
  const ctx = await browser.createBrowserContext({ downloadBehavior: downloadBehavior() });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.setUserAgent(opts.ua || IPHONE);
  await page.setViewport({ width, height: opts.height || 800, isMobile: !opts.desktop, hasTouch: !opts.desktop });
  if (opts.stage) {
    await page.evaluateOnNewDocument(() => {
      const st = window.setTimeout;
      window.setTimeout = function (fn, ms) { return st.call(window, fn, ms === 25000 ? 600 : ms === 8000 ? 300 : ms, ...[].slice.call(arguments, 2)); };
    });
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const u = new URL(req.url());
      const json = (o) => req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
      if (u.pathname === '/api/signin-code') return json(opts.stage === 'sent' ? { ok: true, hasCode: true, hasLink: true } : { ok: true, hasCode: true, hasLink: true, sendRef: 'T88REF' });
      if (u.pathname === '/api/signin-status') return json({ state: 'undeliverable' });
      return req.continue();
    });
  }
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
    ok('COMPANION: and says so to the new-account check', await page.evaluate(() => typeof window.cubbyIOSHomeScreenApp === 'function' && window.cubbyIOSHomeScreenApp() === true));
    ok('a lead line says how to sign in here', /code from your email/i.test(r.lead), r.lead);
    const hint = await page.evaluate(() => { const h = document.querySelector('.ll-email-hint'); return h && h.checkVisibility() ? h.textContent : ''; });
    ok('under it, a hint: the email her Cubby account uses, maybe a hidden Apple one', /Use the email your Cubby account uses\. If you signed up with Apple, it may be a hidden Apple address\./.test(hint), hint);
    ok('the email box is open without a tap', r.formOpen && !r.toggleShown, r);
    ok('the code box is the first way in, above any Google or Apple button', r.first, r);
    ok('Google and Apple are folded away, not on the screen', r.shownBtns.length === 0, r.shownBtns);
    ok('they sit under "Other ways to sign in"', !!r.fold && /Other ways to sign in/.test(r.fold.summary), r.fold);
    ok('the fold gives the route that works: little-cubby.com in Safari', !!r.fold && ROUTE.test(r.fold.note || ''), r.fold);
    ok('the fold does not claim Google or Apple signs her in there', !!r.fold && !/sign you in there/i.test(r.fold.note || ''), r.fold);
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
    ok('the native app is not the surface that asks a new account first', (await page.evaluate(() => typeof window.cubbyIOSHomeScreenApp === 'function' && window.cubbyIOSHomeScreenApp())) === false);
    await ctx.close();
  }

  console.log('\nC3. COMPANION: a Mac "Add to Dock" web app is not an iPhone');
  {
    const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
    const { ctx, page } = await open(browser, 1200, true, { ua: MAC, desktop: true });
    const r = await read(page);
    ok('a desktop standalone app gets no fold', !r.pwaClass && !r.fold, r);
    ok('nor is a desktop standalone app', (await page.evaluate(() => typeof window.cubbyIOSHomeScreenApp === 'function' && window.cubbyIOSHomeScreenApp())) === false);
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

  console.log('\nD. the iPhone install sheet, signed out: the generic line');
  {
    const { ctx, page } = await open(browser, 390, false);
    const txt = await page.evaluate(() => { try { openInstall(); } catch (e) { return 'threw ' + e.message; } const o = document.getElementById('cbInstallOv'); return o ? o.textContent.replace(/\s+/g, ' ') : ''; });
    ok('it says she signs in once more with a code', /sign in once more with a code/i.test(txt), txt.slice(0, 200));
    ok('it no longer promises "no password each time"', !/no password each time/i.test(txt), txt.slice(0, 200));
    await ctx.close();
  }

  /* The sheet runs signed in, so it names the address the code must go to: an Apple "Hide My Email"
     parent who types her everyday address there would get a second, empty account. */
  const sheetAs = async (email) => {
    const { ctx, page } = await open(browser, 390, false);
    const got = await page.evaluate((em) => {
      try { Object.defineProperty(window.LL.auth, 'currentUser', { get: () => ({ uid: 'T88SHEET', email: em }), configurable: true }); } catch (e) { return { err: 'stage ' + e.message }; }
      try { openInstall(); } catch (e) { return { err: 'threw ' + e.message }; }
      const o = document.getElementById('cbInstallOv'), p = o && o.querySelector('.cbi-p');
      return { txt: o ? o.textContent.replace(/\s+/g, ' ') : '', b: p ? [].map.call(p.querySelectorAll('b'), (x) => x.textContent) : [], injected: !!(p && p.querySelector('i')) };
    }, email);
    await ctx.close();
    return got;
  };
  console.log('\nD2. the install sheet, signed in with an Apple relay address');
  {
    /* The one relay fixture tools/address_check.js allows, made up for this test. */
    const RELAY = 'cubby-fixture@privaterelay.appleid.com';
    const g = await sheetAs(RELAY);
    ok('it names the exact address the code goes to', g.b.indexOf(RELAY) !== -1 && g.txt.indexOf('code sent to ' + RELAY) !== -1, g);
    ok('for a relay address it says Apple forwards it to her inbox', /Apple forwards it to your inbox/.test(g.txt), g.txt);
  }
  console.log('\nD2b. the address is shown as text, never as markup');
  {
    const ODD = 'bo.<i>x</i>7q@example.test';
    const g = await sheetAs(ODD);
    ok('it names the address exactly, markup and all', g.b.indexOf(ODD) !== -1, g);
    ok('and no element was made from it', !g.injected, g);
  }
  console.log('\nD3. COMPANION: signed in with an everyday address');
  {
    const g = await sheetAs('bo.parent@example.test');
    ok('it names that address', g.b.indexOf('bo.parent@example.test') !== -1, g);
    ok('COMPANION: no Apple line for an address Apple does not relay', !/Apple forwards/.test(g.txt), g.txt);
  }

  console.log('\nE. home-screen app: an undeliverable address, then a popup that never comes back');
  {
    const { ctx, page, errs } = await open(browser, 390, true, { stage: true });
    /* Undeliverable: the send is accepted with a sendRef, and the status ask answers undeliverable. */
    await page.evaluate(() => {
      const f = document.querySelector('.ll-email-form'); f.querySelector('input').value = 'gone@example.test';
      f.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    });
    const seen = (re) => page.evaluate((src) => {
      const re2 = new RegExp(src);
      const ov = document.getElementById('llAuthOv'); if (!ov) return { hit: false, txt: '' };
      const els = [].slice.call(ov.querySelectorAll('.ll-mail-status, .ll-other-note, .ll-note, p, div'))
        .filter((el) => el.checkVisibility() && re2.test(el.textContent) && ![].some.call(el.children, (c) => re2.test(c.textContent)));
      return { hit: els.length > 0, txt: ov.textContent.replace(/\s+/g, ' ').slice(0, 400) };
    }, re.source);
    let u = { hit: false };
    for (let i = 0; i < 40 && !u.hit; i++) { await sleep(500); u = await seen(/We couldn.t get that email/); }
    ok('the undeliverable note came up', u.hit, u.txt);
    const ur = await page.evaluate(() => { const st = document.querySelector('.ll-mail-status'); return st ? st.textContent : ''; });
    ok('undeliverable: the note itself gives little-cubby.com in Safari', ROUTE.test(ur), ur);
    const uv = await seen(ROUTE);
    ok('undeliverable: that route is on her screen, not folded away', uv.hit, uv.txt);
    /* Stuck: Google's popup never comes back, so the 25-second wait runs out (shortened here). */
    await page.evaluate(() => {
      window.LL.auth.signInWithPopup = () => new Promise(() => {});
      const d = document.querySelector('details.ll-other-ways'); if (d) d.open = true;
      const g = document.querySelector('#llAuthOv .ll-cta'); if (g) g.click();
    });
    /* The stuck message has its own element (.lp-msg), apart from the fold's note, which carries the
       route too: read that element alone, so the fold cannot pass this for it. */
    const stuckMsg = () => page.evaluate(() => { const m = document.querySelector('#llAuthOv .lp-msg'); return m && m.checkVisibility() ? m.textContent.replace(/\s+/g, ' ') : ''; });
    let k = '';
    for (let i = 0; i < 20 && !k; i++) { await sleep(300); k = await stuckMsg(); }
    ok('stuck popup: the wait ran out and its message is up (the staging worked)', /Google and Apple/.test(k), k);
    ok('stuck popup: that message gives little-cubby.com in Safari', ROUTE.test(k), k);
    ok('stuck popup: it does not claim the popup signed her in somewhere', !/sign you in there|signed you in/i.test(k), k);
    ok('the page threw nothing', errs.length === 0, errs);
    await ctx.close();
  }

  /* Round 3. A code is on its way and she is typing it; she tried Apple in the fold first, and its popup
     never came back. The 25-second stuck wait used to rebuild the whole sign-in, wiping the code box and
     her digits. On the home-screen app with a code sent, it now only gives the buttons back and puts the
     Safari line in place. */
  const stuckAfterCode = async (sendFirst, standalone) => {
    const { ctx, page, errs } = await open(browser, 390, standalone !== false, { stage: 'sent' });
    if (sendFirst === 'address') {
      /* Half an address typed into the email box, which still has focus; nothing sent. */
      await page.evaluate(() => { const t = document.querySelector('.ll-email-toggle'); if (t && t.checkVisibility()) t.click(); });
      await page.focus('.ll-email-form input');
      await page.keyboard.type('bo.par');
    } else if (sendFirst) {
      await page.evaluate(() => {
        const f = document.querySelector('.ll-email-form'); f.querySelector('input').value = 'bo.parent@example.test';
        f.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      });
      for (let i = 0; i < 30; i++) { if (await page.evaluate(() => { const c = document.querySelector('.ll-code-form'); return !!c && c.checkVisibility(); })) break; await sleep(200); }
      await page.type('.ll-code-form input', '314');
    }
    await page.evaluate(() => {
      document.querySelector('#llAuthOv').firstElementChild.dataset.probe = 'before';   // gone if the sign-in is rebuilt
      window.LL.auth.signInWithPopup = () => new Promise(() => {});
      const d = document.querySelector('details.ll-other-ways'); if (d) d.open = true;
      document.querySelector('#llAuthOv .ll-apple-cta').click();
    });
    await sleep(2000);   // the 25 s wait, shortened by the stage
    const v = await page.evaluate(() => {
      const ci = document.querySelector('.ll-code-form input'), col = document.querySelector('#llAuthOv').firstElementChild;
      const ei = document.querySelector('.ll-email-form input');
      const m = document.querySelector('#llAuthOv .lp-msg'), a = document.querySelector('#llAuthOv .ll-apple-cta');
      return {
        kept: !!col && col.dataset.probe === 'before',
        codeShown: !!ci && ci.checkVisibility(), typed: ci ? ci.value : null,
        address: ei ? ei.value : null, addressFocused: !!ei && document.activeElement === ei,
        msg: m && m.checkVisibility() ? m.textContent.replace(/\s+/g, ' ') : '',
        apple: a ? { disabled: a.disabled, text: a.textContent.trim(), events: a.style.pointerEvents } : null,
      };
    });
    await ctx.close();
    return { v, errs };
  };
  console.log('\nF. a code sent and half typed, an Apple tap, then the 25-second wait runs out');
  {
    const { v, errs } = await stuckAfterCode(true);
    ok('the sign-in is not rebuilt', v.kept, v);
    ok('the code box and her digits are still there', v.codeShown && v.typed === '314', v);
    ok('the Safari line is on the screen, in place', ROUTE.test(v.msg), v.msg);
    ok('Apple is a button again, with its own words', !!v.apple && !v.apple.disabled && v.apple.events !== 'none' && /Continue with Apple/.test(v.apple.text), v.apple);
    ok('the page threw nothing', errs.length === 0, errs);
  }
  /* Round 4: no code sent yet, half an address typed. The wait never rebuilds the home-screen sign-in. */
  console.log('\nF2. half an address typed, an Apple tap, then the 25-second wait runs out');
  {
    const { v, errs } = await stuckAfterCode('address');
    ok('the sign-in is not rebuilt', v.kept, v);
    ok('her half-typed address is still there, with focus', v.address === 'bo.par' && v.addressFocused, v);
    ok('the Safari line is on the screen, in place', ROUTE.test(v.msg), v.msg);
    ok('Apple is a button again, with its own words', !!v.apple && !v.apple.disabled && v.apple.events !== 'none' && /Continue with Apple/.test(v.apple.text), v.apple);
    ok('the page threw nothing', errs.length === 0, errs);
  }
  console.log('\nF3. COMPANION: plain iPhone Safari, outside this change, still redraws on the same wait');
  {
    const { v } = await stuckAfterCode('address', false);
    ok('COMPANION: the "not rebuilt" probe reads false when it is rebuilt', v.kept === false, v);
    ok('COMPANION: and the address is gone with it', v.address !== 'bo.par', v);
  }

  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('T88-IOS-HOMESCREEN-EMAIL-FIRST: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
