/* Undo toasts fit and wait for a finger (T126, 24 Dec 2026).
 *
 * Before: a fixed pill at left:50% shrink-wraps to half the screen, so "Moved to recently deleted  Undo"
 * broke onto two lines at 390 and three at 320, and Undo was gone after 5 s, short for one hand.
 *   1. At 390 every Undo toast is one line, as tall as a plain one-line toast.
 *   2. At 320 none is cut: inside the screen with its 16px margins, and the text itself inside the pill's
 *      padding, Undo lines and a toast naming someone with a very long name (spaced, and one unbroken word).
 *   3. An Undo toast stays 8 s; a plain toast still 1.9 s.
 *   4. A finger held on Undo stops its clock: still up 10 s after it appeared, and lifting on Undo undoes.
 *      Pressed on Undo and lifted somewhere else, the clock runs on and nothing is undone; the same for a
 *      mouse at 1280, which the button does not capture, and a mouse that comes back to Undo still undoes.
 *   5. The round + stays clear: at 390, 320 and the desktop frame, no Undo line, plain toast or reminder
 *      (its box, or Undo's 44 x 44 area) touches it, and a real tap on + with Undo up opens the add sheet
 *      and undoes nothing.
 *   6. In the desktop frame (1280) a long toast stays inside the 480px app frame.
 *   7. An open sheet: the Undo doors close their sheet before Undo shows, and a plain toast over a sheet
 *      lets a finger through to the sheet's own buttons.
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
  const boot = async (w, h, theme, touch = true) => {
    await p.setViewport({ width: w, height: h, deviceScaleFactor: 1, isMobile: touch, hasTouch: touch });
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

  console.log('\nthe round + stays clear');
  /* pill: the toast's box; area: Undo's 44 x 44 touch area (the ::after, centred on Undo). Either touching
     the + means a parent who logs twice in a row taps Undo instead of +. */
  const clash = () => p.evaluate(() => {
    const q = document.querySelector('.qadd'); if (!q) return { noPlus: true };
    const Q = q.getBoundingClientRect(), t = document.getElementById('toast'), T = t.getBoundingClientRect();
    const hit = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const out = { pill: hit(T, Q), area: false, gap: Math.round(Q.top - T.bottom), toast: [Math.round(T.top), Math.round(T.bottom)], plus: [Math.round(Q.top), Math.round(Q.bottom)] };
    const a = t.querySelector('.toast-act');
    if (a) { const r = a.getBoundingClientRect(), cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2, hw = Math.max(r.width + 16, 44) / 2;
      out.area = hit({ left: cx - hw, right: cx + hw, top: cy - 22, bottom: cy + 22 }, Q); }
    return out; });
  const RAISE = UNDO.concat(['Nappy logged · dirty · green · note saved']).map((m) => ['"' + m + '  Undo"', 'toast(' + JSON.stringify(m) + ", {action:{label:'Undo', fn:function(){}}})"])
    .concat([['a plain toast', "toast('Saved')"], ['a reminder', "toast('⏰ Time for vitamin D', {tapToDismiss:true, ms:6000})"]]);
  const sizes = [[390, 844, 'light'], [390, 844, 'night'], [320, 640, 'light'], [320, 640, 'night'], [1280, 900, 'light']];
  for (const [w, h, theme] of sizes) {
    await boot(w, h, theme);
    const tag = w + ' ' + theme;
    ok(tag + ' (the + is on home)', await p.evaluate(() => !!document.querySelector('.qadd')));
    for (const [label, js] of RAISE) {
      await p.evaluate(js); await sleep(450);
      const c = await clash();
      ok(tag + ' ' + label + ' lies clear of the +', !c.noPlus && !c.pill && !c.area, c);
      await p.evaluate(() => hideToast()); await sleep(350);
    }
    await p.evaluate(() => { state.events.push({ id: 'q1', type: 'diaper', kind: 'dirty', babyId: 'b1', time: now(), authorId: 'local' }); persist(); render();
      loggedToast('Nappy logged · dirty · green · note saved', ['q1'], 'nappy'); });
    await sleep(450);
    const q = await placeOf(p, '.qadd');
    await p.touchscreen.tap(q.x, q.y); await sleep(800);
    ok(tag + ' a tap on the middle of + while Undo is up opens the add sheet', await p.evaluate(() => { const s = document.getElementById('sheet'); return s.classList.contains('show') && /Quick log/.test(s.textContent); }));
    ok(tag + ' and undoes nothing', await p.evaluate(() => state.events.some((e) => e.id === 'q1' && !e.deleted)));
    await p.evaluate(() => { closeSheet(); hideToast(); }); await sleep(400);
  }

  console.log('\nthe desktop frame');
  await boot(1280, 900, 'light', false);
  await p.evaluate(() => toast('Only Maximiliana-Josephine Featherstonehaugh or an owner can undo this')); await sleep(450);
  const fr = await p.evaluate(() => { const T = document.getElementById('toast').getBoundingClientRect(), A = document.getElementById('app').getBoundingClientRect();
    return { toast: [Math.round(T.left), Math.round(T.right)], frame: [Math.round(A.left), Math.round(A.right)] }; });
  ok('1280 a toast naming a long spaced name stays inside the app frame', fr.toast[0] >= fr.frame[0] && fr.toast[1] <= fr.frame[1], fr);
  await p.evaluate(() => hideToast()); await sleep(350);

  console.log('\nan open sheet');
  /* Every Undo toast is raised after its sheet has closed (saveDiaper and confirmDeleteEvent call
     closeSheet first; the others come from home or a timer). Driven through the real doors here, so a
     change that leaves a sheet up under Undo shows. A plain toast over a sheet lets a finger through
     to the sheet's own buttons. */
  const sheetUp = () => p.evaluate(() => document.getElementById('sheet').classList.contains('show'));
  const undoOnSheetBtn = () => p.evaluate(() => {
    const a = document.querySelector('#toast .toast-act'); if (!a || !document.getElementById('sheet').classList.contains('show')) return false;
    const r = a.getBoundingClientRect(), cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2, hw = Math.max(r.width + 16, 44) / 2;
    return [...document.querySelectorAll('#sheet button')].some((b) => { const B = b.getBoundingClientRect(); return B.height && cx - hw < B.right && cx + hw > B.left && cy - 22 < B.bottom && cy + 22 > B.top; }); });
  for (const [w, h] of [[390, 844], [320, 640]]) {
    await boot(w, h, 'light');
    await p.evaluate(() => { openDiaper(); }); await sleep(600);
    await p.evaluate(() => saveDiaper('wet')); await sleep(600);
    ok(w + ' a nappy saved from its sheet: the sheet is down when Undo shows', !(await sheetUp()) && !(await undoOnSheetBtn()));
    await p.evaluate(() => hideToast());
    await p.evaluate(() => { state.events.push({ id: 'x1', type: 'diaper', kind: 'wet', babyId: 'b1', time: now() - 6e5, authorId: 'local' }); persist(); render(); openDiaper(); }); await sleep(600);
    await p.evaluate(() => confirmDeleteEvent('x1')); await sleep(600);
    ok(w + ' an entry deleted from a sheet: the sheet is down when Undo shows', !(await sheetUp()) && !(await undoOnSheetBtn()));
    await p.evaluate(() => hideToast());
    await p.evaluate(() => openFeed()); await sleep(700);
    await p.evaluate(() => toast('Saved')); await sleep(450);
    const under = await p.evaluate(() => { const T = document.getElementById('toast').getBoundingClientRect();
      const b = [...document.querySelectorAll('#sheet button')].find((e) => { const B = e.getBoundingClientRect(); const y = (B.top + B.bottom) / 2, x = (B.left + B.right) / 2; return B.height && y > T.top && y < T.bottom && x > T.left && x < T.right; });
      if (!b) return null; const B = b.getBoundingClientRect(); b.dataset.fitProbe = '1'; return { x: (B.left + B.right) / 2, y: (B.top + B.bottom) / 2, label: b.textContent.trim().slice(0, 20) }; });
    if (under) {
      const own = await p.evaluate((x, y) => { const e = document.elementFromPoint(x, y); return !!(e && e.closest('[data-fit-probe]')); }, under.x, under.y);
      ok(w + ' a plain toast over the feed sheet lets a finger through to "' + under.label + '"', own, under);
    } else console.log('  (' + w + ' no sheet button lies under the plain toast)');
    await p.evaluate(() => hideToast());
    await p.evaluate(() => toast('⏰ Time for vitamin D', {tapToDismiss:true, ms:6000})); await sleep(450);
    const remOn = await p.evaluate(() => { const T = document.getElementById('toast').getBoundingClientRect();
      return [...document.querySelectorAll('#sheet button')].filter((e) => { const B = e.getBoundingClientRect(); return B.height && T.left < B.right && T.right > B.left && T.top < B.bottom && T.bottom > B.top; }).map((e) => e.textContent.trim().slice(0, 20)); });
    console.log('  REPORT (not graded) ' + w + ': a medicine reminder over the open feed sheet covers ' + (remOn.length ? JSON.stringify(remOn) : 'no button'));
    await p.evaluate(() => { hideToast(); closeSheet(); }); await sleep(400);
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

  console.log('\na finger pressed on Undo and lifted somewhere else');
  await p.evaluate(() => { hideToast(); state.events.push({ id: 'u2', type: 'diaper', kind: 'wet', babyId: 'b1', time: now(), authorId: 'local' }); persist(); render(); loggedToast('Nappy logged', ['u2'], 'nappy'); });
  const t0 = Date.now();
  await sleep(400);
  const u2 = await placeOf(p, '#toast .toast-act');
  await p.touchscreen.touchStart(u2.x, u2.y); await sleep(600);
  await p.touchscreen.touchMove(u2.x, 120); await sleep(200);
  await p.touchscreen.touchEnd();
  await sleep(Math.max(0, t0 + 7500 - Date.now()));
  ok('still up at 7.5 s', (await box()).show);
  await sleep(Math.max(0, t0 + 10200 - Date.now()));
  ok('its clock ran on once the finger left: gone by 10.2 s', !(await box()).show);
  ok('and nothing was undone', await p.evaluate(() => state.events.some((e) => e.id === 'u2')));

  /* A finger is captured by the button it pressed, so its lift always reaches Undo. A mouse is not:
     pressed on Undo and let go elsewhere, Undo hears nothing unless it listens for the pointer leaving. */
  console.log('\na mouse at 1280');
  await boot(1280, 900, 'light', false);
  const raiseU = (id) => p.evaluate((i) => { hideToast(); state.events.push({ id: i, type: 'diaper', kind: 'wet', babyId: 'b1', time: now(), authorId: 'local' }); persist(); render(); loggedToast('Nappy logged', [i], 'nappy'); }, id);
  await raiseU('m1');
  const m0 = Date.now();
  await sleep(400);
  let m = await placeOf(p, '#toast .toast-act');
  ok('(Undo is under the mouse)', !!m && m.own, m);
  await p.mouse.move(m.x, m.y); await p.mouse.down(); await sleep(600);
  await p.mouse.move(m.x, 120, { steps: 6 }); await sleep(200);
  await p.mouse.up();
  await sleep(Math.max(0, m0 + 7500 - Date.now()));
  ok('mouse: still up at 7.5 s', (await box()).show);
  await sleep(Math.max(0, m0 + 10200 - Date.now()));
  ok('a mouse pressed on Undo and let go elsewhere: its clock ran on, gone by 10.2 s', !(await box()).show);
  ok('and nothing was undone', await p.evaluate(() => state.events.some((e) => e.id === 'm1')));
  await raiseU('m2');
  await sleep(400);
  m = await placeOf(p, '#toast .toast-act');
  await p.mouse.move(m.x, m.y); await p.mouse.down(); await sleep(400);
  await p.mouse.move(m.x, 120, { steps: 6 }); await sleep(300);
  await p.mouse.move(m.x, m.y, { steps: 6 }); await sleep(300);
  await p.mouse.up(); await sleep(400);
  ok('a mouse that leaves Undo and comes back while pressed still undoes when let go on Undo', await p.evaluate(() => !state.events.some((e) => e.id === 'm2')));

  ok('no page errors', errs.length === 0, errs.slice(0, 3));
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('TOAST-FIT: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
