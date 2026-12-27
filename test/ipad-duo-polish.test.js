#!/usr/bin/env node
/* THREE LAYOUT DEFECTS FROM THE iPAD / DUO AUDIT OF BUILD 2026.49.1, measured in a real Chrome at the
 * ten sizes that audit used.
 *
 *   D-1  Pregnancy header: .preg-pill had no flex:1 (the baby's .baby-pill has it), so the moon and the
 *        gear floated mid-bar, ~120px short of the right edge. Held: the last button of the header sits
 *        at the column's inner right edge, and the pill never overlaps a button or overflows (320px).
 *   I-2  Toast: it was anchored to the WINDOW (bottom:96px). The framed den (min-width:900px) lifts the
 *        dock 28px, so on a 1376x1032 iPad the toast sat 21px INTO the dock, over Log and Album. Held:
 *        a visible toast's bottom is above the dock's top at every size, on both homes.
 *   I-3  The memory card's "Not now" x was drawn 15x22 with no hit area. Held: from its centre, walking
 *        out with elementFromPoint, the thumb still lands on it for 44px each way, and the middle of
 *        the card (its title) is still the card's, not the x's.
 *
 * EACH CHECK HAS A COMPANION that stages the bad case with the same matcher and must find it, because a
 * check that can only say "nothing wrong" is a check nobody has watched fail.
 *
 *   node test/ipad-duo-polish.test.js <base url of this tree's server>
 */
'use strict';
const path = require('path');
const puppeteer = require(path.join(__dirname, '..', 'tools', 'node_modules', 'puppeteer-core'));
const dl = require(path.join(__dirname, '..', 'tools', 'gate_downloads.js'));
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = (process.argv[2] || '').startsWith('http') ? process.argv[2].replace(/\/+$/, '') : 'http://localhost:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400000;
const SIZES = [[320, 640], [390, 844], [466, 678], [626, 890], [899, 1100], [900, 1100],
  [744, 1133], [1133, 744], [1032, 1376], [1376, 1032]];
const FRAMED = [900, 1100];   // a framed size for the companions
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + (typeof x === 'string' ? x : JSON.stringify(x)) : '')); } };

const now = Date.now();
const base = () => ({
  events: [], illnesses: [], settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: {} },
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, notes: [],
});
const babyState = Object.assign(base(), {
  babies: [{ id: 'b1', name: 'Bo', birth: now - 60 * DAY, sex: 'F', routines: [], doctors: [], allergies: [] }],
  activeBabyId: 'b1', pregnancy: null,
});
const pregState = Object.assign(base(), {
  babies: [], activeBabyId: null,
  pregnancy: { id: 'p1', ownerUid: 'local', stage: 'expecting', dueDate: now + 110 * DAY, lmp: now - 170 * DAY,
    cycleLen: 28, periods: [now - 170 * DAY], country: 'us', precon: [], careTeam: [], appts: [],
    symptoms: [], weights: [{ t: now - 20 * DAY, kg: 64 }], bp: [], kicks: [], contractions: [],
    birthPlan: '', bag: [], moments: [], conditions: {}, glucose: [], urine: [], supplements: [],
    supplementLog: [], nausea: [], glucoseUnit: 'mmol', bornBabyId: null, createdAt: now - 170 * DAY, journey: {} },
});

/* ---- measurements, run in the page ---- */
/* The last control of the header must end where the header's content box ends (padding-right 20px). */
const HEADER_GAP = () => {
  const bar = document.querySelector('.topbar');
  const btns = Array.from(bar.querySelectorAll('.icon-btn'));
  const last = btns[btns.length - 1];
  const cs = getComputedStyle(bar);
  const inner = bar.getBoundingClientRect().right - parseFloat(cs.paddingRight);
  const lastR = last.getBoundingClientRect().right;
  const pill = bar.querySelector('.preg-pill,.baby-pill');
  const pr = pill.getBoundingClientRect(), first = btns[0].getBoundingClientRect();
  return { gap: +(inner - lastR).toFixed(1), buttons: btns.length,
    pillClear: pr.right <= first.left + 0.5, pillInside: pr.left >= bar.getBoundingClientRect().left - 0.5,
    overflow: document.documentElement.scrollWidth > window.innerWidth };
};
/* Toast bottom vs the dock (.nav-inner) top. Positive = clear. */
const TOAST_CLEARANCE = () => {
  const t = document.getElementById('toast'), d = document.querySelector('.nav-inner');
  if (!t || !d) return null;
  return +(d.getBoundingClientRect().top - t.getBoundingClientRect().bottom).toFixed(1);
};
/* How far a thumb can wander from the x's centre and still land on it, plus what owns the card's title. */
const MEMX = () => {
  const x = document.querySelector('.mem-x');
  if (!x) return null;
  const r = x.getBoundingClientRect();
  const cx = Math.round((r.left + r.right) / 2), cy = Math.round((r.top + r.bottom) / 2);
  const owns = (px, py) => { const t = document.elementFromPoint(px, py); return !!(t && (t === x || x.contains(t))); };
  const walk = (dx, dy) => { let n = 0; while (n < 60 && owns(cx + dx * (n + 1), cy + dy * (n + 1))) n++; return n; };
  const hitW = walk(-1, 0) + walk(1, 0) + 1, hitH = walk(0, -1) + walk(0, 1) + 1;
  const card = x.closest('.mem-ready'), title = card.querySelector('.mr-t').getBoundingClientRect();
  const tt = document.elementFromPoint(Math.round((title.left + title.right) / 2), Math.round((title.top + title.bottom) / 2));
  const icon = card.querySelector('.mr-ic').getBoundingClientRect();
  const ti = document.elementFromPoint(Math.round((icon.left + icon.right) / 2), Math.round((icon.top + icon.bottom) / 2));
  return { boxW: +r.width.toFixed(1), boxH: +r.height.toFixed(1), hitW, hitH, centreOwned: owns(cx, cy),
    titleIsCards: !!(tt && card.contains(tt) && !x.contains(tt)), iconIsCards: !!(ti && card.contains(ti) && !x.contains(ti)) };
};

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'], downloadBehavior: dl.downloadBehavior() });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.setViewport({ width: 390, height: 844 });
  const boot = async (state) => {
    await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
    await page.evaluate(() => localStorage.setItem('cubby-quick-uid', 'local'));
    await page.evaluate((x) => localStorage.setItem('little-log-v1', JSON.stringify(x)), state);
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(1500);
  };
  const size = async (w, h) => { await page.setViewport({ width: w, height: h }); await sleep(250); };
  const plant = (css) => page.evaluate((c) => { const s = document.createElement('style'); s.id = 'plant'; s.textContent = c; document.head.appendChild(s); }, css)
    .then(() => sleep(200));
  const unplant = () => page.evaluate(() => { const s = document.getElementById('plant'); if (s) s.remove(); }).then(() => sleep(150));
  const showToast = async () => { await page.evaluate(() => toast('Saved', { ms: 60000, silent: true })); await sleep(450); };

  /* ---------- D-1 ---------- */
  console.log('\nD-1. pregnancy header: the icons sit at the right edge, like the baby header');
  await boot(pregState);
  const onPreg = await page.evaluate(() => !!document.querySelector('.topbar .preg-pill'));
  ok('the pregnancy header is what is on screen', onPreg);
  const pregBad = [];
  for (const [w, h] of SIZES) {
    await size(w, h);
    const m = await page.evaluate(HEADER_GAP);
    if (!(Math.abs(m.gap) <= 1 && m.pillClear && m.pillInside && !m.overflow)) pregBad.push(w + 'x' + h + ' ' + JSON.stringify(m));
  }
  ok('at all ten sizes the last button is within 1px of the inner right edge, nothing overlaps or overflows', pregBad.length === 0, pregBad);
  await size(...FRAMED);
  await plant('.preg-pill{flex:none!important}');
  const staged = await page.evaluate(HEADER_GAP);
  await unplant();
  ok('COMPANION: the same matcher finds the old floating header (flex:none) as far from the edge', Math.abs(staged.gap) > 40, staged);
  await boot(babyState);
  const babyBad = [];
  for (const [w, h] of SIZES) {
    await size(w, h);
    const m = await page.evaluate(HEADER_GAP);
    if (!(Math.abs(m.gap) <= 1 && m.pillClear && !m.overflow)) babyBad.push(w + 'x' + h + ' ' + JSON.stringify(m));
  }
  ok('the baby header still passes the same matcher at all ten sizes (the reference it is held to)', babyBad.length === 0, babyBad);

  /* ---------- I-2 ---------- */
  console.log('\nI-2. a toast sits above the dock, at every size, on both homes');
  const GAP_MIN = 4;
  for (const [label, st] of [['baby home', babyState], ['pregnancy home', pregState]]) {
    await boot(st);
    const bad = [];
    for (const [w, h] of SIZES) {
      await size(w, h);
      await showToast();
      const c = await page.evaluate(TOAST_CLEARANCE);
      if (c === null || c < GAP_MIN) bad.push(w + 'x' + h + ' clearance ' + c);
    }
    ok(label + ': toast bottom is at least ' + GAP_MIN + 'px above the dock top at all ten sizes', bad.length === 0, bad);
  }
  await size(...FRAMED);
  await showToast();
  await plant('.toast{bottom:96px!important}');
  const oldClear = await page.evaluate(TOAST_CLEARANCE);
  await unplant();
  ok('COMPANION: the same matcher finds the old window-anchored toast sitting inside the framed dock', oldClear !== null && oldClear < GAP_MIN, oldClear);

  /* ---------- I-3 ---------- */
  console.log('\nI-3. the memory card\'s "Not now" x has a 44px hit area and the card keeps its middle');
  await boot(babyState);
  const memBad = [];
  let seen = 0;
  for (const [w, h] of SIZES) {
    await size(w, h);
    await page.evaluate(() => { go('album'); setAlbumTab('memories'); });
    await sleep(700);
    const m = await page.evaluate(MEMX);
    if (!m) { memBad.push(w + 'x' + h + ' no .mem-x on screen'); continue; }
    seen++;
    if (!(m.hitW >= 44 && m.hitH >= 44 && m.centreOwned && m.titleIsCards && m.iconIsCards && m.boxW <= 22 && m.boxH <= 26)) memBad.push(w + 'x' + h + ' ' + JSON.stringify(m));
  }
  ok('at all ten sizes: hit area >= 44x44, still drawn small, and the title and icon still belong to the card', memBad.length === 0 && seen === SIZES.length, memBad);
  await size(390, 844);
  await page.evaluate(() => { go('album'); setAlbumTab('memories'); });
  await sleep(600);
  await plant('.mem-x::after{display:none!important}');
  const noPseudo = await page.evaluate(MEMX);
  await unplant();
  ok('COMPANION: the same matcher finds the unexpanded x (the old 15x22)', noPseudo && (noPseudo.hitW < 44 || noPseudo.hitH < 44), noPseudo);
  // Big enough to reach the title of the wide Keepsakes card, whose x sits far from it.
  await plant('.mem-x::after{width:700px!important;height:700px!important}');
  const greedy = await page.evaluate(MEMX);
  await unplant();
  ok('COMPANION: and an over-grown x that swallows the card\'s title is caught as stealing', greedy && !greedy.titleIsCards, greedy);
  /* Behaviour: a tap at the very edge of the grown area dismisses, and does not open the card. */
  const edge = await page.evaluate(() => {
    const x = document.querySelector('.mem-x'), r = x.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2 - 20), y: Math.round(r.top + r.height / 2 + 20), key: document.querySelectorAll('.mem-ready').length };
  });
  await page.mouse.click(edge.x, edge.y);
  await sleep(600);
  const after = await page.evaluate(() => ({ cards: document.querySelectorAll('.mem-ready').length, sheet: !!document.querySelector('.sheet.open,#sheet.open,.sheet.show') }));
  ok('a tap 20px off the x\'s centre dismisses one card and opens nothing', after.cards === edge.key - 1 && !after.sheet, { before: edge.key, after });

  ok('the page threw nothing while we drove it', errs.length === 0, errs.slice(0, 3));
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'IPAD-DUO-POLISH: FAIL' : 'IPAD-DUO-POLISH: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); console.log('\nIPAD-DUO-POLISH: FAIL'); process.exit(1); });
