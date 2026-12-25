/* An invite link that arrives while the app is already open on its signed-out welcome (T139).
 *
 * THE BUG (25 Dec 2026, Android emulator, live v531). With Cubby closed, an invite link opened on "You're
 * invited" and "Sign in with the email address they invited". With Cubby open and signed out, the same link
 * brought it forward with the ordinary welcome still up: app/native-bridge.js kept the invite in sessionStorage
 * and nothing told the sign-in screen. She was never told which address to use, and signing in with another one
 * is how an invitee ends up in an empty Cubby of her own.
 *
 * WHAT IS REAL. The app's own pages, signed out, and the bridge's own route: the link goes through the
 * appUrlOpen listener app/native-bridge.js registers. STOOD IN: the Capacitor object the wrapper injects, and
 * the Worker's /api/signin-code and /api/invite-peek. Nobody signs in; Google's button is stood in where it is pressed.
 *
 *   W   the welcome is up: the link turns it into "You're invited", on iOS and Android, once, and its buttons work
 *   W2  a token link names who invited her, as it does when the link opened the app
 *   B   the link arrives before the first screen: that screen is the invite
 *   S   someone is signed in: nothing on her screen changes
 *   T   she has typed an address, or is waiting with the code box: the screen and what she typed stay
 *   G   a Google sign-in is under way: it is not cut short; backing out of it then shows the invite
 *   L   a second link while the invite is up: the screen stays, the newest link is the one kept
 *   N   a link with no invite in it, or with a value that is not one, changes nothing
 *   C   the card is as tall as its words, at 390 and at 320, day and night
 *
 *   --self-test takes each guard out of the app, one at a time, and its own row must go red.
 *
 *   PORT=9549 node tools/serve.js &
 *   node test/invite-while-open.test.js http://localhost:9549      (SHOTS=<dir> also writes pictures)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require(__dirname + '/../tools/node_modules/puppeteer-core');
const { downloadBehavior } = require(__dirname + '/../tools/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:9549';
const SHOTS = process.env.SHOTS || '';
const LINK = 'https://little-cubby.com/app/?join=';
const TOK = 'Ab3xQ7mZ9pLk2RtVwY5nQz', TOK2 = 'Zz9yX8wV7uT6sR5qP4oN3m';   // the shape newInviteToken() mints
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0, finished = false, MUT = null, reds = [];
const ok = (n, c, x) => { if (MUT) { if (!c) reds.push(n); return; } if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
process.on('exit', () => { if (!finished) { console.log('  FAIL the run ended before its summary\nINVITE-WHILE-OPEN: FAIL'); process.exitCode = 1; } });

async function open(browser, o) {
  o = Object.assign({ platform: 'ios', width: 390, height: 844, query: '' }, o);
  const ctx = await browser.createBrowserContext({ downloadBehavior: downloadBehavior() });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.setViewport({ width: o.width, height: o.height, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: o.night ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.evaluateOnNewDocument((platform) => {
    window.__open = [];
    // Cubby's own worker would answer /api/invite-peek before the stand-in below is asked (tools/invite_arrival_check.js).
    if (navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {});
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => platform, Plugins: { App: {
      addListener: (n, cb) => { if (n === 'appUrlOpen') window.__open.push(cb); return { remove() {} }; },
      getLaunchUrl: () => Promise.resolve({}) } } };
  }, o.platform);
  await page.setBypassServiceWorker(true);   // the copies --self-test serves must be the ones that run
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = new URL(req.url());
    const json = (b) => req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
    if (MUT && u.pathname === '/app/' + MUT.file) return req.respond({ status: 200, contentType: 'text/javascript', body: MUT.src });
    if (u.pathname === '/api/signin-code') return json({ ok: true, hasCode: true, hasLink: true });
    if (u.pathname === '/api/invite-peek') return json(u.searchParams.get('t') === TOK ? { ok: true, state: 'live', by: 'Meera', family: 'the Patro family' } : { ok: false });
    return req.continue();
  });
  await page.goto(BASE + '/app/' + o.query, { waitUntil: o.early ? 'domcontentloaded' : 'networkidle2', timeout: 45000 });
  if (!o.early && !o.query) { await page.waitForSelector('#llAuthOv.landing .ll-email-row', { timeout: 30000 }).catch(() => {}); await sleep(400); }
  return { ctx, page, errs };
}
/* Tap a link: what Capacitor does when a link brings the running app forward. */
const tap = async (page, url) => { const n = await page.evaluate((u) => { window.__open.forEach((cb) => cb({ url: u })); return window.__open.length; }, url); await sleep(500); return n; };
const read = (page) => page.evaluate(() => {
  const ov = document.getElementById('llAuthOv'), q = (s) => ov && ov.querySelector(s), v = (s) => { const e = q(s); return e ? e.value : null; };
  const shown = (s) => { const e = q(s); return !!e && e.getClientRects().length > 0; };
  return { h1: ((q('h1') || {}).textContent || ''), sub: ((q('#lpInvSub') || {}).textContent || ''), rule: /Sign in with the email address they invited/.test(ov ? ov.innerText : ''),
    invites: ov ? ov.querySelectorAll('.lp-inv').length : 0, carousel: shown('.ac-wrap'), google: shown('.ll-cta') && typeof q('.ll-cta').onclick === 'function', toggle: shown('.ll-email-toggle'),
    email: v('.ll-email-form input'), code: v('.ll-code-form input'), codeShown: shown('.ll-code-form'), same: !!(ov && ov.firstElementChild && ov.firstElementChild.__mine), kept: sessionStorage.getItem('cubby-join'), overlay: !!ov };
});
const mark = (page) => page.evaluate(() => { document.getElementById('llAuthOv').firstElementChild.__mine = true; });
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };

async function suite(browser, only) {
  const on = (id, title) => { if (only && only !== id) return false; if (!MUT) console.log('\n' + id + '. ' + title); return true; };

  for (const platform of ['ios', 'android']) if (on('W', 'the welcome is up, ' + platform)) {
    const { ctx, page, errs } = await open(browser, { platform });
    const a = await read(page);
    ok('COMPANION: before the link it is the ordinary welcome', a.h1 === 'Cubby' && a.carousel && a.invites === 0 && a.google, a);
    ok('the bridge listens for links', await tap(page, LINK + 'TESTCODE') === 1);
    const b = await read(page);
    ok('the link turns it into "You\'re invited"', b.h1 === "You're invited" && !b.carousel && b.invites === 1, b);
    ok('and says which address to use', b.rule, b);
    ok('the invite is kept for the sign-in', b.kept === 'TESTCODE', b.kept);
    ok('Google and the email code are still there, and wired', b.google && b.toggle, b);
    await page.evaluate(() => document.querySelector('.ll-email-toggle').click());
    ok('the email box opens', await page.evaluate(() => document.querySelector('.ll-email-form').getClientRects().length > 0));
    ok('the page threw nothing', errs.length === 0, errs);
    await ctx.close();
  }

  if (on('W2', 'a token link names who invited her')) {
    const { ctx, page } = await open(browser);
    await tap(page, LINK + TOK); await sleep(500);
    const r = await read(page);
    ok('"Meera invited you", part of the Patro family', r.h1 === 'Meera invited you' && /part of the Patro family/.test(r.sub), r);
    await ctx.close();
  }

  if (on('B', 'the link arrives before the first screen')) {
    const { ctx, page, errs } = await open(browser, { early: true });
    const n = await tap(page, LINK + 'TESTCODE');
    await page.waitForSelector('#llAuthOv.landing .ll-email-row', { timeout: 30000 }).catch(() => {}); await sleep(400);
    const r = await read(page);
    ok('the first screen she gets is the invite', n === 1 && r.h1 === "You're invited" && r.invites === 1, r);
    ok('the page threw nothing', errs.length === 0, errs);
    await ctx.close();
  }

  if (on('S', 'someone is signed in')) {
    const { ctx, page, errs } = await open(browser);
    /* The one sign-in screen with someone signed in: "Could not load your data just now". */
    await page.evaluate(() => { Object.defineProperty(window.LL.auth, 'currentUser', { configurable: true, get: () => ({ uid: 'u1', email: 'sam@example.com' }) }); });
    await mark(page); await tap(page, LINK + 'TESTCODE');
    const r = await read(page);
    ok('a signed-in parent on this screen: it is left alone', r.same && r.h1 === 'Cubby', r);
    await page.evaluate(() => { delete window.LL.auth.currentUser; });
    await tap(page, LINK + 'TESTCODE');
    const c = await read(page);
    ok('COMPANION: signed out again, the same link does turn it', c.h1 === "You're invited", c);
    ok('the page threw nothing', errs.length === 0, errs);
    await ctx.close();
    const e = await open(browser, { query: '?e2e=1' });
    await sleep(1500);
    const before = await page_text(e.page); await tap(e.page, LINK + 'TESTCODE');
    ok('a parent in her own Cubby stays in it: no sign-in screen', before.length > 40 && (await page_text(e.page)) === before && !(await read(e.page)).overlay, before.slice(0, 80));
    ok('her page threw nothing', e.errs.length === 0, e.errs);
    await e.ctx.close();
  }

  if (on('T', 'she is part way through the email')) {
    const { ctx, page } = await open(browser);
    await page.evaluate(() => document.querySelector('.ll-email-toggle').click());
    await page.type('.ll-email-form input', 'sam@exam');
    await mark(page); await tap(page, LINK + 'TESTCODE');
    const r = await read(page);
    ok('half an address: the screen stays and so does what she typed', r.same && r.email === 'sam@exam', r);
    await page.type('.ll-email-form input', 'ple.com'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.ll-code-form').getClientRects().length > 0, { timeout: 8000 }).catch(() => {});
    await tap(page, LINK + 'TESTCODE');
    const s = await read(page);
    ok('waiting for the code, the box still empty: the box stays', s.same && s.codeShown && s.code === '', s);
    await page.type('.ll-code-form input', '123'); await tap(page, LINK + 'TESTCODE');
    const t = await read(page);
    ok('half a code: it stays', t.same && t.codeShown && t.code === '123', t);
    ok('the invite is kept all the same', t.kept === 'TESTCODE', t.kept);
    await ctx.close();
    const f = await open(browser);
    await f.page.evaluate(() => document.querySelector('.ll-email-toggle').click());
    await tap(f.page, LINK + 'TESTCODE');
    const u = await read(f.page);
    ok('COMPANION: an email box opened with nothing in it does not hold the invite back', u.h1 === "You're invited", u);
    await f.ctx.close();
  }

  if (on('G', 'a Google sign-in is under way')) {
    const { ctx, page } = await open(browser);
    await page.evaluate(() => { window.LL.auth.signInWithPopup = () => new Promise((_, no) => { window.__back = () => no(Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' })); }); document.querySelector('.ll-cta').click(); });
    await mark(page); await tap(page, LINK + 'TESTCODE');
    const r = await read(page), busy = await page.evaluate(() => /Signing in/.test(document.querySelector('.ll-cta').textContent));
    ok('the screen waits with her: still "Signing in…"', r.same && busy, { r, busy });
    await page.evaluate(() => window.__back()); await sleep(400);
    const s = await read(page);
    ok('she backs out: now it is the invite', s.h1 === "You're invited" && s.google, s);
    await ctx.close();
  }

  if (on('L', 'a second link while the invite is up')) {
    const { ctx, page } = await open(browser);
    await tap(page, LINK + TOK); await sleep(500); await mark(page); await tap(page, LINK + TOK2);
    const r = await read(page);
    ok('the invite screen is not drawn again', r.same && r.invites === 1, r);
    ok('the newest link is the one kept', r.kept === TOK2, r.kept);
    await ctx.close();
  }

  if (on('N', 'a link with no invite in it')) {
    const { ctx, page } = await open(browser);
    await mark(page); await tap(page, 'https://little-cubby.com/app/?tab=log');
    const r = await read(page);
    ok('the welcome stays as it is', r.same && r.h1 === 'Cubby' && !r.kept, r);
    await tap(page, LINK + 'x%20x');
    const j = await read(page);
    ok('an invite value that is not one is not kept, and draws nothing', j.same && j.h1 === 'Cubby' && !j.kept, j);
    await ctx.close();
  }

  if (on('C', 'the card is as tall as its words')) for (const [width, height] of [[390, 844], [320, 640], [320, 568]]) for (const night of [false, true]) {
    const { ctx, page } = await open(browser, { width, height, night });
    await tap(page, LINK + 'TESTCODE');
    const m = await page.evaluate(() => {
      const ov = document.getElementById('llAuthOv'), c = document.querySelector('.lp-inv'); if (!c) return null;
      const cs = getComputedStyle(c), b = c.getBoundingClientRect(), t = c.querySelector('.lp-inv-t').getBoundingClientRect(), s = c.querySelector('.lp-inv-s').getBoundingClientRect(), g = document.querySelector('.ll-cta').getBoundingClientRect(), sub = document.getElementById('lpInvSub').getBoundingClientRect();
      return { above: Math.round(t.top - b.top - parseFloat(cs.paddingTop)), below: Math.round(b.bottom - s.bottom - parseFloat(cs.paddingBottom)), gapTop: Math.round(b.top - sub.bottom), gapBottom: Math.round(g.top - b.bottom), wide: ov.scrollWidth - ov.clientWidth, h: Math.round(b.height) };
    });
    const at = width + ' by ' + height + (night ? ', night' : ', day');
    ok(at + ': no empty space inside the card', !!m && m.above <= 2 && m.below <= 2 && m.above >= 0 && m.below >= 0, m);
    ok(at + ': clear of what is above and below, nothing runs off the side', !!m && m.gapTop >= 8 && m.gapBottom >= 8 && m.wide <= 0, m);
    await shot(page, 'invited-' + width + 'x' + height + (night ? '-night' : '-day'));
    await ctx.close();
  }

}

/* --self-test: each guard taken out, one at a time, on a copy served to the page. Its own row must go red, or that
   row proves nothing: every "left alone" row is also green on an app that never listens. */
const MUTANTS = [
  { id: 'nobody tells the screen', file: 'native-bridge.js', cut: 'window.LL.inviteArrived();', put: 'void 0;', only: 'W', want: /turns it into/ },
  { id: 'signed in is not asked', file: 'store-firebase.js', cut: ' || auth.currentUser || !joinIntent()) return;', put: ' || !joinIntent()) return;', only: 'S', want: /signed-in parent on this screen/ },
  { id: 'what she typed is not asked', file: 'store-firebase.js', cut: " || ov.querySelector('.ll-email-form').querySelector('input').value) return;", put: ') return;', only: 'T', want: /half an address/ },
  { id: 'the code box is not asked', file: 'store-firebase.js', cut: "if (ov.querySelector('.ll-code-form').style.display !== 'none' || ov.querySelector('.ll-email-form').querySelector('input').value) return;", put: "if (ov.querySelector('.ll-email-form').querySelector('input').value && ov.querySelector('.ll-email-form').style.display !== 'none') return;", only: 'T', want: /waiting for the code/ },
  { id: 'a sign-in under way is not asked', file: 'store-firebase.js', cut: "if (_signInTimer || ov.querySelector('.lp-inv')) return;", put: "if (ov.querySelector('.lp-inv')) return;", only: 'G', want: /waits with her/ },
  { id: 'the invite is drawn twice', file: 'store-firebase.js', cut: "if (_signInTimer || ov.querySelector('.lp-inv')) return;", put: 'if (_signInTimer) return;', only: 'L', want: /not drawn again/ },
  { id: 'whether an invite was kept is not asked', file: 'store-firebase.js', cut: ' || auth.currentUser || !joinIntent()) return;', put: ' || auth.currentUser) return;', only: 'N', want: /draws nothing/ },
  { id: 'the card stretches', file: 'landing.js', cut: '.lp-inv{flex:0 0 auto;margin:auto 0;', put: '.lp-inv{flex:1 1 auto;margin:8px 0;', only: 'C', want: /390 by 844, day: no empty space/ },
];
(async () => {
  const browser = await puppeteer.launch({ downloadBehavior: downloadBehavior(), executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  let loose = 0;
  if (process.argv.includes('--self-test')) {
    console.log('\nself-test: each guard taken out must turn its own row red');
    const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'app', f), 'utf8');
    for (const m of MUTANTS) {
      const whole = src(m.file);
      if (whole.split(m.cut).length !== 2) { loose++; console.log('  FAIL ' + m.id + ': its edit no longer fits app/' + m.file); continue; }
      MUT = { file: m.file, src: whole.replace(m.cut, () => m.put) }; reds = [];
      await suite(browser, m.only);
      const hit = reds.some((n) => m.want.test(n));
      if (!hit) loose++;
      console.log((hit ? '  ok   ' : '  FAIL ') + m.id + (hit ? ' turns red: ' : ' left its row green; red were: ') + reds.join(' | ').slice(0, 200));
    }
    MUT = null;
  }
  await suite(browser);
  fail += loose;
  await browser.close(); finished = true;
  console.log('\n' + pass + ' ok, ' + fail + ' failed');
  console.log(fail ? 'INVITE-WHILE-OPEN: FAIL' : 'INVITE-WHILE-OPEN: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { finished = true; console.log('  FAIL stopped: ' + (e && e.message) + '\nINVITE-WHILE-OPEN: FAIL'); process.exit(1); });
function page_text(page) { return page.evaluate(() => (document.getElementById('scroll') || document.body).innerText.replace(/\d+\s?(s|m|min)\b/g, '')); }
