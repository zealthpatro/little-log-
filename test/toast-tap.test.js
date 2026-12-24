/* Undo in a toast, tapped by a finger (T124, 24 Dec 2026, P1).
 *
 * What was wrong. .toast is pointer-events:none so a passing pill can never swallow a tap, and its
 * Undo button inherited that: a real touch on Undo landed on the page underneath and nothing was
 * undone. Since 4afd4e7a (21 Aug 2026). Every test was green because it called a.click(), which fires
 * the handler whatever CSS says. Second fault in the same lines: a tapToDismiss toast (the medicine
 * reminder) kept pointer-events:auto after it had faded, an invisible pill near the bottom catching
 * taps until the next toast (since 7 Aug 2026).
 *
 * Every tap here is page.touchscreen at the element's own place on screen (test/helpers/real-tap.js),
 * never .click(). For each of the five Undo toasts (entry logged, entry deleted, and the three "Hidden
 * from ..."), at 390 and 320, light and night:
 *   1. Undo's touch area is at least 44 x 44, and that area adds no height to the toast.
 *   2. A real tap on Undo undoes it, and the undo is still there after a reload.
 *   3. Once the toast has gone, a tap on that same spot reaches the page.
 * And per viewport and theme: a reminder (tapToDismiss) ends with one tap and catches nothing after;
 * an Undo toast left alone goes by itself and leaves nothing that catches taps.
 * Reported only: how long Undo stays up.
 *
 *   node test/toast-tap.test.js http://localhost:8123
 */
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
const { downloadBehavior } = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
const { placeOf, tapEl, tapAt, hitAt } = require('./helpers/real-tap.js');
const BASE = (process.argv[2] || 'http://localhost:8123').replace(/\/$/, '');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 400) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400000;

const seed = () => {
  const now = Date.now();
  return { babies: [{ id: 'b1', name: 'Bo', birth: now - 60 * DAY, routines: [], doctors: [], allergies: [] }], activeBabyId: 'b1',
    events: [{ id: 'd1', type: 'diaper', kind: 'wet', babyId: 'b1', time: now - 3600000, authorId: 'local' }],
    settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'us' }, timers: {}, milestones: [], meds: [], photos: [],
    vaccines: {}, illnesses: [], notes: [], pregnancy: null };
};

/* Each raises its own Undo toast through the app's own function, then says (after a reload) whether
   the undo held. */
const CASES = [
  { name: 'entry logged', raise: () => { state.events.push({ id: 'u1', type: 'diaper', kind: 'dirty', babyId: 'b1', time: now(), authorId: 'local' }); persist(); render(); loggedToast('Nappy logged', ['u1'], 'nappy'); },
    held: () => !state.events.some((e) => e.id === 'u1') },
  { name: 'entry deleted', raise: () => { confirmDeleteEvent('d1'); },
    held: () => { const e = state.events.find((x) => x.id === 'd1'); return !!e && !e.deleted; } },
  { name: 'Hidden from home (wake window)', raise: () => { hideWakeWindow(); }, held: () => !wwHidden() },
  { name: 'Hidden from your timeline', raise: () => { hideWwLog(); }, held: () => !wwLogHidden() },
  { name: 'Hidden from home (not yet)', raise: () => { hideWwNotYet(); }, held: () => !wwNotYetLedger().off },
];

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'], downloadBehavior: downloadBehavior() });
  const errs = [];
  const page = await browser.newPage();
  page.on('pageerror', (e) => errs.push(e.message));
  const cdp = await page.createCDPSession();
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  const boot = async (w, h, theme, state) => {
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    // the Mac may be in dark mode: light means light, not just a missing night attribute
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme === 'night' ? 'dark' : 'light' }]);
    if (state) {
      await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
      await page.evaluate((s) => { localStorage.clear(); localStorage.setItem('cubby-quick-uid', 'local'); localStorage.setItem('little-log-v1', JSON.stringify(s)); }, state);
    }
    await page.reload({ waitUntil: 'networkidle2', timeout: 40000 });
    await sleep(1000);
    await page.evaluate((t) => { closeSheet && closeSheet(); document.documentElement.setAttribute('data-theme', t === 'night' ? 'night' : 'light'); }, theme);
    await sleep(200);
  };
  const shown = () => page.evaluate(() => document.getElementById('toast').classList.contains('show'));
  const ver = await (async () => { await page.goto(BASE + '/app/sw.js'); return page.evaluate(() => (document.body.innerText.match(/little-log-v\d+/) || ['?'])[0]); })();
  console.log('\nUndo in a toast, tapped by a finger (' + BASE + ', ' + ver + ')');

  let visibleMs = null;
  for (const [w, h] of [[390, 844], [320, 640]]) for (const theme of ['light', 'night']) {
    const at = w + ' ' + theme;
    console.log('\n' + at);
    for (const c of CASES) {
      await boot(w, h, theme, seed());
      await page.evaluate('(' + c.raise.toString() + ')()');
      await sleep(350);
      const geo = await page.evaluate(() => {
        const t = document.getElementById('toast'), a = t.querySelector('.toast-act');
        if (!a) return null;
        const r = a.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const hits = [[-21, -21], [21, -21], [-21, 21], [21, 21]].map(([dx, dy]) => { const e = document.elementFromPoint(cx + dx, cy + dy); return !!e && (e === a || a.contains(e)); });
        /* The touch area must not make the toast taller: measure it, then without the area, and compare. */
        const h = t.getBoundingClientRect().height;
        const off = document.createElement('style'); off.textContent = '#toast .toast-act{padding:0 2px !important;margin:0 !important;min-height:0 !important;min-width:0 !important;height:auto !important;line-height:inherit !important;}#toast .toast-act::after{display:none !important;}';
        document.head.appendChild(off); const hBare = t.getBoundingClientRect().height; off.remove();
        return { h, hBare, label: a.textContent, hits, cx, cy };
      });
      ok(at + ' ' + c.name + ': the toast offers Undo', !!geo && geo.label === 'Undo', geo);
      if (!geo) continue;
      ok(at + ' ' + c.name + ': Undo\'s touch area is at least 44 x 44', geo.hits.every(Boolean), geo.hits);
      ok(at + ' ' + c.name + ': and the touch area adds no height to the toast', geo.h <= geo.hBare + 0.5, { withArea: geo.h, bare: geo.hBare });
      const p = await tapEl(page, '#toast .toast-act');
      await sleep(400);
      ok(at + ' ' + c.name + ': a real tap reaches Undo', !!p && p.own, p);
      // the Undo pill goes (an "Undone" pill may take its place, with nothing to tap)
      ok(at + ' ' + c.name + ': and Undo is gone', await page.evaluate(() => { const t = document.getElementById('toast'); return !t.classList.contains('show') || !t.querySelector('.toast-act'); }));
      const now1 = await page.evaluate('(' + c.held.toString() + ')()');
      ok(at + ' ' + c.name + ': it is undone', now1 === true);
      const after = await hitAt(page, geo.cx, geo.cy, '#toast');
      ok(at + ' ' + c.name + ': a tap on that spot now reaches the page', !after.inside, after);
      await boot(w, h, theme, null);
      ok(at + ' ' + c.name + ': still undone after a reload', (await page.evaluate('(' + c.held.toString() + ')()')) === true);
    }

    // A reminder: one tap ends it, and nothing is left catching taps where it was.
    await boot(w, h, theme, seed());
    await page.evaluate(() => toast('Time for Bo\'s reminder', { tapToDismiss: true, silent: true, ms: 60000 }));
    await sleep(350);
    const r = await placeOf(page, '#toast');
    ok(at + ' reminder: a real tap reaches it', !!r && r.own, r);
    if (r) {
      await tapAt(page, r.x, r.y); await sleep(450);
      ok(at + ' reminder: one tap ends it', !(await shown()));
      ok(at + ' reminder: once gone it catches nothing', !(await hitAt(page, r.x, r.y, '#toast')).inside, await hitAt(page, r.x, r.y, '#toast'));
    }

    // An Undo toast left alone goes by itself, and leaves nothing that catches taps.
    await page.evaluate(() => { window.__t0 = performance.now(); loggedToast('Nappy logged', ['d1'], 'nappy');
      const t = document.getElementById('toast'); new MutationObserver(() => { if (!t.classList.contains('show') && !window.__t1) window.__t1 = performance.now(); }).observe(t, { attributes: true }); });
    await sleep(300);
    const u = await placeOf(page, '#toast .toast-act');
    await sleep(8600);   // an Undo toast stays 8 s (T126)
    const gone = await page.evaluate(() => ({ show: document.getElementById('toast').classList.contains('show'), ms: window.__t1 ? Math.round(window.__t1 - window.__t0) : null }));
    visibleMs = gone.ms;
    ok(at + ' Undo left alone goes by itself', !gone.show, gone);
    if (u) ok(at + ' and leaves nothing catching taps where Undo was', !(await hitAt(page, u.x, u.y, '#toast')).inside);
  }

  console.log('\nREPORT (not graded): Undo stays up ' + visibleMs + ' ms when left alone (the Undo default, 8 s).');
  ok('no page errors', errs.length === 0, errs.slice(0, 3));
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('TOAST-TAP: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
