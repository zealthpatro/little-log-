#!/usr/bin/env node
/* The ask card, tapped for real (tools/ask_card_check.js holds its markup; this holds what a tap does).
 *
 * The coach marks' Got it and the install card's two buttons were inline onclick strings until 6 Dec 2026,
 * when they became named actions on askCard. A static gate can prove the markup names the right action;
 * only a tap in the real page proves the action lands. The skeptic asked for this half (6 Dec 2026): no
 * browser gate tapped these cards before.
 *
 *   A. The Health coach mark shows on the first open of Health. "Got it" remembers health in her seen
 *      marks and the card goes, and it is still gone after a reload.
 *   B. The install card shows on Home (canShowInstall is made true: headless Chrome cannot install).
 *      "Not now" remembers tip_install and the card goes. On a fresh page, "Add to home screen" opens the
 *      guided install.
 * Each half first sees the card on screen, so "gone" is the tap's doing and not a card that never drew.
 * The clock is pinned to a fixed day and hour. Fictional baby (Wren).
 *
 *   node tools/ask_card_taps_check.js http://127.0.0.1:PORT
 */
'use strict';
const puppeteer = require('puppeteer-core');
const { downloadBehavior } = require('./gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:8080';
const DAY = 86400000, H = 3600000;
const T0 = new Date(2026, 10, 18, 10, 10, 0).getTime();   // a Wednesday mid-month, mid-morning: no edge to trip on
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pin(t0) {
  const R = Date, shift = t0 - R.now();
  function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
  D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
  window.Date = D;
}
const seed = {
  babies: [{ id: 'b1', name: 'Wren', birth: T0 - 20 * DAY, sex: 'F', routines: [], allergies: [], doctors: [] }],
  activeBabyId: 'b1',
  events: [],   // no log yet: a first log calls up the invite prompt, which outranks every card here
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C' },
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, illnesses: [], notes: [], pregnancy: null,
};
// Everything else that speaks first is already answered, so the card under test is the one that shows.
const ANSWERED = { tip_getstarted: 1, tip_logguide: 1, welcome: 1, home: 1, log: 1, album: 1, health: 1, tip_install: 1 };

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], downloadBehavior: downloadBehavior() });
  const errs = [];
  const open = async (unseen) => {
    const p = await b.newPage(); p.on('pageerror', (e) => errs.push(e.message));
    await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await p.evaluateOnNewDocument(pin, T0);
    await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
    /* Before boot, as tests/home-one-card.test.js does it: every teach cue answered and the session's one ask
       unspent, because the first render decides the session's mark once and an earned cue always outranks it. */
    await p.evaluate((s, seen) => {
      localStorage.clear(); sessionStorage.clear();
      localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local');
      localStorage.setItem('cubby-seen-local', JSON.stringify(seen));
      const ids = Object.keys((window.CubbyTeachData && window.CubbyTeachData.rows) || {});
      if (!ids.length) throw new Error('the teach registry did not load, nothing to mark answered');
      localStorage.setItem('cubby-teach:local', JSON.stringify({ seen: Object.fromEntries(ids.map((id) => [id, 1])) }));
    }, seed, Object.fromEntries(Object.entries(ANSWERED).filter(([k]) => k !== unseen)));
    await p.reload({ waitUntil: 'networkidle2' }); await sleep(900);
    const st = await p.evaluate(() => ({ eligible: window.CubbyTeach ? window.CubbyTeach.eligible().length : null }));
    if (st.eligible !== 0) throw new Error('staging did not hold: ' + JSON.stringify(st));
    return p;
  };
  const seen = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('cubby-seen-local') || '{}'));
  const card = (p, title) => p.evaluate((t) => {
    const c = [...document.querySelectorAll('.coach')].find((n) => (n.querySelector('.cm-t') || {}).textContent === t);
    return c ? { x: (c.querySelector('.cm-x') || {}).textContent, btn: (c.querySelector('.btn-primary') || {}).textContent || null } : null;
  }, title);
  const tap = (p, title, sel) => p.evaluate((t, s) => {
    const c = [...document.querySelectorAll('.coach')].find((n) => (n.querySelector('.cm-t') || {}).textContent === t);
    const el = c && c.querySelector(s); if (!el) return false; el.click(); return true;
  }, title, sel);
  try {
    console.log('\nA. the Health coach mark: Got it remembers it');
    {
      const p = await open('health');
      await p.evaluate(() => { go('health'); }); await sleep(500);
      const before = await card(p, 'This is Health');
      ok('the coach mark is on Health before the tap (the companion)', before && before.x === 'Got it' && before.btn === null, before);
      ok('and health is not yet in her seen marks', !(await seen(p)).health);
      ok('"Got it" is tapped', await tap(p, 'This is Health', '.cm-x'));
      await sleep(400);
      ok('health is in her seen marks', (await seen(p)).health === 1 || (await seen(p)).health === true, await seen(p));
      ok('and the card is gone', (await card(p, 'This is Health')) === null);
      await p.reload({ waitUntil: 'networkidle2' }); await sleep(700);
      await p.evaluate(() => { go('health'); }); await sleep(500);
      ok('and still gone after a reload', (await card(p, 'This is Health')) === null);
      await p.close();
    }
    console.log('\nB. the install card: Not now remembers it, Add to home screen opens the guide');
    {
      const p = await open('tip_install');
      await p.evaluate(() => { window.canShowInstall = () => true; go('home'); render(); }); await sleep(500);
      const before = await card(p, 'Use Cubby like an app');
      ok('the install card is on Home before the tap (the companion)', before && before.x === 'Not now' && before.btn === 'Add to home screen', before);
      ok('"Not now" is tapped', await tap(p, 'Use Cubby like an app', '.cm-x'));
      await sleep(400);
      ok('tip_install is in her seen marks', !!(await seen(p)).tip_install, await seen(p));
      ok('and the card is gone', (await card(p, 'Use Cubby like an app')) === null);
      await p.close();
      const q = await open('tip_install');
      await q.evaluate(() => { window.canShowInstall = () => true; go('home'); render(); }); await sleep(500);
      const shown = await card(q, 'Use Cubby like an app');
      // The guide is its own overlay (openInstall appends #cbInstallOv), not the sheet.
      const guide = () => q.evaluate(() => { const o = document.getElementById('cbInstallOv'); return o ? (o.querySelector('.cbi-h') || o).textContent.trim() : null; });
      const guideBefore = await guide();
      ok('on a fresh page the card is back, and no install guide is open yet', !!shown && guideBefore === null, { shown, guideBefore });
      /* Headless Chrome fires beforeinstallprompt, and then openInstall shows the browser's own prompt instead of
         the guide. Without it (iPhone, desktop Safari) the guide draws, so that is the path taken here, and
         every call to openInstall is counted so the tap is seen to land whichever path runs. */
      await q.evaluate(() => { window._bip = null; window.__ins = 0; const o = window.openInstall; window.openInstall = function () { window.__ins++; return o.apply(this, arguments); }; });
      ok('"Add to home screen" is tapped', await tap(q, 'Use Cubby like an app', '.btn-primary'));
      await sleep(600);
      ok('the tap reaches openInstall once', (await q.evaluate(() => window.__ins)) === 1, await q.evaluate(() => window.__ins));
      const g = await guide();
      ok('the guided install opens, with its heading (its words depend on the device)', typeof g === 'string' && g.length > 3, g);
      await q.close();
    }
    ok('no page error', errs.length === 0, errs);
  } finally { await b.close(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(fail ? 'ASK-CARD-TAPS: FAIL' : 'ASK-CARD-TAPS: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
