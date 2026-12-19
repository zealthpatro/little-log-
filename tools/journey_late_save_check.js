/* A scrapbook moment whose photo save answers late is still saved, to the card it was written for (05, Dec 2026).
 *
 * The moment sheet waits for the photo store's answer. If another sheet (or another child) was opened meanwhile,
 * the save used to stop there: the note and photo were lost and the stored photo was left with nothing naming it.
 * It now saves to the card and child it was written for, and closes only its own sheet.
 *
 * Drives the REAL app (local e2e page); the photo store is made slow at the one function the sheet calls.
 *   1  another sheet opens while the save is out: the moment is kept with its note and photo, the other sheet stays
 *   2  the other child is chosen while the save is out: the moment is kept on the first child, not the second
 *
 *   PORT=8123 node tools/serve.js &
 *   node tools/journey_late_save_check.js http://localhost:8123
 */
'use strict';
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const dl = require(__dirname + '/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.setViewport({ width: 390, height: 900 });
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
  await page.evaluate(() => localStorage.setItem('cubby-quick-uid', 'local'));
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof saveJourneyMoment === 'function', { timeout: 20000 });
  await sleep(600);

  /* Two children; the moment sheet for a custom card on the first, a photo and a note in it, and a slow store. */
  const begin = (note) => page.evaluate((png, note) => {
    try { closeSheet(); } catch (e) {}
    const now = Date.now();
    Object.assign(state, { babies: [{ id: 'b1', name: 'Wren', birth: now - 200 * 86400000, sex: 'F', routines: [], allergies: [] }, { id: 'b2', name: 'Ash', birth: now - 900 * 86400000, sex: 'M', routines: [], allergies: [] }], activeBabyId: 'b1', journey: { saved: {}, rel: {} } });
    persist();
    if (!window.__set0) window.__set0 = PhotoStore.set;
    PhotoStore.set = async function () { await new Promise((r) => setTimeout(r, 600)); return window.__set0.apply(PhotoStore, arguments); };
    openCreateMoment();
    glDraft.photoData = png;
    const n = document.getElementById('glNote'); if (n) n.value = note;
    const t = document.getElementById('glTitle'); if (t) t.value = 'At the beach';
    window.__p = saveJourneyMoment();
    return glDraft.cardId;
  }, PNG, note);
  const finish = () => page.evaluate(async () => { await window.__p; await new Promise((r) => setTimeout(r, 100)); PhotoStore.set = window.__set0; });
  const savedOn = (bid, id) => page.evaluate((bid, id) => { const r = ((state.journey.saved || {})[bid] || {})[id] || null; return r && { note: r.note, photoId: r.photoId, bytes: !!(r.photoId && PhotoStore.map[r.photoId]) }; }, bid, id);

  console.log('\n1. another sheet opens while the save is out');
  {
    const id = await begin('sandy toes');
    await page.evaluate(() => { glDraft = null; openSheet('<h2 id="otherSheet">Something else</h2>', 'feed'); });
    await finish();
    const r = await savedOn('b1', id);
    ok('the moment is kept, with its note and photo', !!r && r.note === 'sandy toes' && r.bytes, r);
    ok('the other sheet stays open', await page.evaluate(() => !!document.getElementById('otherSheet') && document.getElementById('sheet').classList.contains('show')));
  }

  console.log('\n2. the other child is chosen while the save is out');
  {
    const id = await begin('first swim');
    await page.evaluate(() => { state.activeBabyId = 'b2'; });
    await finish();
    ok('the moment is kept on the first child', !!(await savedOn('b1', id)), await savedOn('b1', id));
    ok('and not on the second', !(await savedOn('b2', id)), await savedOn('b2', id));
  }

  ok('no page errors throughout', errs.length === 0, errs);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'JOURNEY-LATE-SAVE: FAIL' : 'JOURNEY-LATE-SAVE: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
