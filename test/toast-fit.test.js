/* Undo toasts fit and wait for a finger (T126, 24 Dec 2026).
 *
 * Before: a fixed pill at left:50% shrink-wraps to half the screen, so "Moved to recently deleted  Undo"
 * broke onto two lines at 390 and three at 320, and Undo was gone after 5 s, short for one hand.
 *   1. At 390 every Undo toast is one line, as tall as a plain one-line toast.
 *   2. At 320 none is cut: inside the screen with its 16px margins, and the text itself inside the pill's
 *      padding, Undo lines and a toast naming someone with a very long name (spaced, and one unbroken word).
 *   3. An Undo toast stays 8 s; a plain toast still 1.9 s.
 *   4. A finger held on Undo stops its clock: still up 10 s after it appeared, and lifting on Undo undoes.
 * Light and night for 1 and 2. Every touch is page.touchscreen at the element's place.
 *
 *   node test/toast-fit.test.js http://localhost:8123
 */
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
const { downloadBehavior } = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
const { placeOf } = require('./helpers/real-tap.js');
const BASE = (process.argv[2] || 'http://localhost:8123').replace(/\/$/, '');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 400) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 864e5;
const UNDO = ['Nappy logged', 'Moved to recently deleted', 'Hidden from home', 'Hidden from your timeline'];

(async () => {
  const now = Date.now();
  const seed = { babies: [{ id: 'b1', name: 'Bo', birth: now - 60 * DAY, routines: [], doctors: [], allergies: [] }], activeBabyId: 'b1',
    events: [], settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'us' }, timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, illnesses: [], notes: [], pregnancy: null };
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'], downloadBehavior: downloadBehavior() });
  const errs = [];
  const p = await browser.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  const cdp = await p.createCDPSession();
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  const boot = async (w, h, theme) => {
    await p.setViewport({ width: w, height: h, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    // the Mac may be in dark mode: light means light, not just a missing night attribute
    await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme === 'night' ? 'dark' : 'light' }]);
    await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
    await p.evaluate((s) => { localStorage.clear(); localStorage.setItem('cubby-quick-uid', 'local'); localStorage.setItem('little-log-v1', JSON.stringify(s)); }, seed);
    await p.reload({ waitUntil: 'networkidle2', timeout: 40000 }); await sleep(1000);
    await p.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
  };
  /* ink: the right edge of the text itself, which must stay inside the pill's padding (a long unbroken
     word runs past it while scrollWidth still looks fine). */
  const box = () => p.evaluate(() => { const t = document.getElementById('toast'), r = t.getBoundingClientRect();
    const rg = document.createRange(); rg.selectNodeContents(t); const ink = Math.max(...[...rg.getClientRects()].map((x) => x.right), r.left);
    const pad = parseFloat(getComputedStyle(t).paddingRight);
    return { l: r.left, r: r.right, h: Math.round(r.height), sw: t.scrollWidth, cw: t.clientWidth, ink: Math.round(ink), inkMax: Math.round(r.right - pad), show: t.classList.contains('show') }; });
  console.log('\nUndo toasts fit and wait for a finger (' + BASE + ')');

  for (const [w, h] of [[390, 844], [320, 640]]) for (const theme of ['light', 'night']) {
    await boot(w, h, theme);
    await p.evaluate(() => toast('Saved')); await sleep(450);
    const one = (await box()).h;
    await p.evaluate(() => hideToast()); await sleep(350);
    for (const msg of UNDO) {
      await p.evaluate((m) => toast(m, { action: { label: 'Undo', fn: function () {} } }), msg); await sleep(450);
      const b = await box();
      if (w === 390) ok(w + ' ' + theme + ' "' + msg + '  Undo" is one line', b.h === one, { h: b.h, oneLine: one });
      else ok(w + ' ' + theme + ' "' + msg + '  Undo" is not cut', b.l >= 15.5 && b.r <= w - 15.5 && b.sw <= b.cw + 1 && b.ink <= b.inkMax + 1, b);
      await p.evaluate(() => hideToast()); await sleep(350);
    }
    // one very long name, spaced and unbroken, in the toast that names a person
    for (const who of ['Maximiliana-Josephine Featherstonehaugh', 'Maximilianajosephinefeatherstonehaugh']) {
      await p.evaluate((n) => toast('Only ' + n + ' or an owner can undo this'), who); await sleep(450);
      const b = await box();
      ok(w + ' ' + theme + ' a toast naming "' + who.slice(0, 18) + '..." keeps every letter inside the pill', b.l >= 15.5 && b.r <= w - 15.5 && b.ink <= b.inkMax + 1, b);
      await p.evaluate(() => hideToast()); await sleep(350);
    }
  }

  console.log('\nhow long it stays');
  await boot(390, 844, 'light');
  await p.evaluate(() => toast('Saved')); await sleep(1500);
  ok('a plain toast is still up at 1.5 s', (await box()).show);
  await sleep(900);
  ok('and gone by 2.4 s', !(await box()).show);
  await p.evaluate(() => toast('Hidden from home', { action: { label: 'Undo', fn: function () {} } })); await sleep(7500);
  ok('an Undo toast is still up at 7.5 s', (await box()).show);
  await sleep(1100);
  ok('and gone by 8.6 s', !(await box()).show);

  console.log('\na finger held on Undo');
  await p.evaluate(() => { state.events.push({ id: 'u1', type: 'diaper', kind: 'wet', babyId: 'b1', time: now(), authorId: 'local' }); persist(); render(); loggedToast('Nappy logged', ['u1'], 'nappy'); });
  await sleep(400);
  const u = await placeOf(p, '#toast .toast-act');
  ok('(Undo is under the finger)', !!u && u.own, u);
  await p.touchscreen.touchStart(u.x, u.y);
  await sleep(9600);
  ok('still up 10 s after it appeared, while the finger stays', (await box()).show);
  await p.touchscreen.touchEnd();
  await sleep(400);
  ok('lifting on Undo undoes', await p.evaluate(() => !state.events.some((e) => e.id === 'u1')));

  ok('no page errors', errs.length === 0, errs.slice(0, 3));
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('TOAST-FIT: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
