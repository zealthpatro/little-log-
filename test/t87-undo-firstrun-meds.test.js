#!/usr/bin/env node
/* T87 (UX flow audit, 6 Dec 2026): four everyday slips the app did not forgive.
 *
 *   3. Closing the "Bo is all set up" first-log step with x ended the first-run wizard: no name, no
 *      relationship, no invite. Only a tile tap set obAwaitFirstLog, and obSheetClosed returned early.
 *   4. Bottle and past-feed saves confirmed with a plain toast, no Undo, while four other save paths
 *      used loggedToast.
 *   5. Deleting a log entry ended on "Moved to recently deleted" with no Undo.
 *   6. A new medicine started as every 6 hours, 4 times a day, reminders on, with "2.5" in the empty
 *      dose box, so a once-a-day vitamin saved untouched nagged four times a day.
 *
 * Everything is driven through the real UI where a parent would touch it: the sheet's own x button,
 * the toast's own Undo button, the medicine sheet's own fields and Add button.
 *
 * Companions (an assertion that can only report an absence needs one that stages the thing):
 *   3c. "Nothing yet" carries the wizard on: the reference the x is held to, green on main too.
 *   3d. choosing Feed, then closing the feed sheet, carries it on exactly once (no double ask).
 *   6c. a medicine saved with every field given IS saved, so the refusals in 6 are not a broken Save.
 *   6d. editing an existing medicine that never had a dose still saves (old records are not locked).
 *
 * SCOPE: local mode (?e2e=1, cubby-quick-uid=local). No Firestore, rules or push.
 * Clock pinned to 2 Dec 2026 10:00 local, day and hour (no month boundary).
 *
 *   PORT=9548 node tools/serve.js &
 *   node test/t87-undo-firstrun-meds.test.js http://localhost:9548
 */
const puppeteer = require(__dirname + '/../tools/node_modules/puppeteer-core');
const { tapEl } = require('./helpers/real-tap.js');   // Undo is tapped where a finger would (T124), never .click()
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:9548';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400000;
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

const CLOCK = new Date(2026, 11, 2, 10, 0, 0, 0).getTime();
const OFFSET = CLOCK - Date.now();
const now = CLOCK;
const SETTINGS = { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, log: 1, album: 1, health: 1, welcome: 1 } };
const seed = (over) => Object.assign({
  babies: [{ id: 'b1', name: 'Bo', birth: now - 60 * DAY, sex: 'M', routines: [], doctors: [], allergies: [] }],
  activeBabyId: 'b1', events: [], illnesses: [], notes: [], settings: SETTINGS,
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, pregnancy: null, pregnancyArchive: [],
}, over || {});

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.evaluateOnNewDocument((shift) => {
    const R = Date;
    function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
    D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
    window.Date = D;
  }, OFFSET);
  await page.setViewport({ width: 390, height: 844, hasTouch: true, isMobile: true });
  const cdp = await page.createCDPSession();
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
  const ver = await page.evaluate(() => fetch('sw.js').then((r) => r.text()).then((t) => (t.match(/little-log-v\d+/) || [''])[0]));
  console.log('  [checkout] ' + BASE + ' serves ' + ver);
  await page.evaluate(() => localStorage.setItem('cubby-quick-uid', 'local'));

  const load = async (s) => {
    await page.evaluate((x) => localStorage.setItem('little-log-v1', JSON.stringify(x)), s);
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(1200);
    /* Count every time the wizard carries on, without changing what it does. */
    await page.evaluate(() => {
      window.__after = 0;
      const real = window.obAfterFirstLog;
      window.obAfterFirstLog = function () { window.__after++; return real.apply(this, arguments); };
    });
  };
  const sheetH2 = () => page.evaluate(() => { const s = document.querySelector('#sheet.show'); return s ? ((s.querySelector('h2') || {}).textContent || '').trim() : ''; });
  const tapSheetX = () => page.evaluate(() => {
    const s = document.querySelector('#sheet.show'); if (!s) return false;
    const x = [].slice.call(s.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '×' || /close/i.test(b.getAttribute('aria-label') || ''));
    if (!x) return false; x.click(); return true;
  });
  const toastUndo = () => page.evaluate(() => {
    const t = document.querySelector('#toast');
    const a = t && t.querySelector('.toast-act');
    return { txt: t ? (t.textContent || '').trim() : '', undo: !!(a && /undo/i.test(a.textContent || '')) };
  });
  // a real touch at Undo's own place, once the pill has risen into it
  const tapUndo = async () => { await sleep(350); const p = await tapEl(page, '#toast .toast-act'); return !!p && p.own; };
  const liveEvents = () => page.evaluate(() => (state.events || []).filter((e) => !e.deleted).length);

  console.log('\n3. closing the first-log step carries the wizard on');
  {
    await load(seed());
    await page.evaluate(() => openFirstLogStep());
    await sleep(400);
    ok('the step is open ("Bo is all set up")', /Bo is all set up/.test(await sheetH2()), await sheetH2());
    ok('the step has a x to close it', await tapSheetX());
    await sleep(1300);
    const after = await page.evaluate(() => window.__after);
    ok('after x the wizard carries on once (name, then invite)', after === 1, after);
    ok('a sheet is open again after x (the next step, not Home)', !!(await sheetH2()), await sheetH2());
  }
  console.log('\n3c. COMPANION: "Nothing yet" carries it on (the reference)');
  {
    await load(seed());
    await page.evaluate(() => openFirstLogStep());
    await sleep(400);
    await page.evaluate(() => { const b = [].slice.call(document.querySelectorAll('#sheet.show .fl-tile')).find((x) => /Nothing yet/.test(x.textContent)); b.click(); });
    await sleep(1300);
    const after = await page.evaluate(() => window.__after);
    ok('"Nothing yet" carries the wizard on once', after === 1, after);
    ok('and a sheet is open', !!(await sheetH2()), await sheetH2());
  }
  console.log('\n3d. COMPANION: Feed, then close the feed sheet, carries it on exactly once');
  {
    await load(seed());
    await page.evaluate(() => openFirstLogStep());
    await sleep(400);
    await page.evaluate(() => { const b = [].slice.call(document.querySelectorAll('#sheet.show .fl-tile')).find((x) => /^Feed/.test(x.textContent.trim())); b.click(); });
    await sleep(600);
    const h = await sheetH2();
    await page.evaluate(() => closeSheet());
    await sleep(1300);
    const after = await page.evaluate(() => window.__after);
    ok('the Feed tile opened a feed sheet (' + h + ')', !!h && !/all set up/.test(h), h);
    ok('closing it carries the wizard on once, not twice', after === 1, after);
  }

  console.log('\n4. bottle and past-feed saves offer Undo');
  {
    await load(seed());
    await page.evaluate(() => { feedDraft = { method: 'bottle', side: 'left', amount: 90, unit: 'ml', content: 'formula', wAmount: 30 }; logTimes = { when: Date.now(), end: Date.now() }; saveBottle(); });
    await sleep(300);
    const t = await toastUndo();
    ok('the bottle toast offers Undo', t.undo, t);
    ok('one bottle is in the log', (await liveEvents()) === 1, await liveEvents());
    await tapUndo(); await sleep(300);
    ok('Undo takes the bottle back out', (await liveEvents()) === 0, await liveEvents());

    await page.evaluate(() => { feedDraft = { method: 'breast', side: 'left', pastMins: 15, amount: 90, unit: 'ml', content: 'breastmilk', wAmount: 30 }; logTimes = { when: Date.now() - 3600000, end: Date.now() }; savePastFeed(); });
    await sleep(300);
    const t2 = await toastUndo();
    ok('the past-feed toast offers Undo', t2.undo, t2);
    await tapUndo(); await sleep(300);
    ok('Undo takes the past feed back out', (await liveEvents()) === 0, await liveEvents());
  }

  console.log('\n5. deleting an entry offers Undo');
  {
    await load(seed({ events: [{ id: 'e1', type: 'diaper', kind: 'wet', time: now - 3600000, babyId: 'b1' }] }));
    await page.evaluate(() => confirmDeleteEvent('e1'));
    await sleep(300);
    const t = await toastUndo();
    ok('the delete toast offers Undo', t.undo, t);
    ok('the entry is deleted', (await liveEvents()) === 0, await liveEvents());
    await tapUndo(); await sleep(300);
    const e = await page.evaluate(() => state.events.find((x) => x.id === 'e1'));
    ok('Undo brings it back, with no deleted marks left on it', !!e && !e.deleted && !e.deletedBy && !e.deletedAt, e);
  }

  console.log('\n6. a new medicine has no schedule and no dose until she gives them');
  {
    await load(seed());
    await page.evaluate(() => openAddMed());
    await sleep(400);
    const s = await page.evaluate(() => {
      const sh = document.querySelector('#sheet.show');
      const dose = sh.querySelector('#mDose');
      return {
        onButtons: [].slice.call(sh.querySelectorAll('.unit-toggle button.on')).map((b) => b.textContent.trim()),
        dosePh: dose ? (dose.getAttribute('placeholder') || '') : 'missing',
        pattern: JSON.parse(JSON.stringify(medDraft.pattern)),
      };
    });
    ok('no schedule button is chosen for her', s.onButtons.length === 0, s.onButtons);
    ok('the dose box is empty, with no number in it as a hint', s.dosePh === '', s.dosePh);
    ok('the draft carries no schedule', !s.pattern.type && !s.pattern.hours, s.pattern);
    const add = () => page.evaluate(() => { const b = [].slice.call(document.querySelectorAll('#sheet.show .btn-primary')).find((x) => /Add medicine/.test(x.textContent)); if (b) b.click(); return !!b; });
    await page.type('#mName', 'Vitamin D drops');
    await add(); await sleep(300);
    ok('saving with a name only is refused', (await page.evaluate(() => state.meds.length)) === 0);
    if (await page.$('#mDose')) await page.type('#mDose', '1');
    await add(); await sleep(300);
    ok('saving with a name and dose but no schedule is refused', (await page.evaluate(() => state.meds.length)) === 0);
    await page.evaluate(() => { const b = [].slice.call(document.querySelectorAll('#sheet.show .unit-toggle button')).find((x) => x.textContent.trim() === 'Every few hours'); if (b) b.click(); });
    await sleep(200);
    /* From empty, minus must not pick "every hour" for her: it waits until she has picked. */
    await page.evaluate(() => { const b = [].slice.call(document.querySelectorAll('#sheet.show .stepper button'))[0]; if (b) b.click(); });
    await sleep(200);
    const afterMinus = await page.evaluate(() => medDraft && medDraft.pattern ? medDraft.pattern.hours : 'no draft');
    ok('the stepper minus picks nothing before she has picked', afterMinus == null, afterMinus);
    await add(); await sleep(300);
    ok('"Every few hours" without picking how often is refused', (await page.evaluate(() => state.meds.length)) === 0);
    ok('the sheet is still open, so nothing she typed is lost', /medicine/i.test(await sheetH2()), await sheetH2());

    console.log('\n6c. COMPANION: with everything given, it saves');
    await page.evaluate(() => { const b = [].slice.call(document.querySelectorAll('#sheet.show .unit-toggle button')).find((x) => x.textContent.trim() === 'Once'); if (b) b.click(); });
    await sleep(200);
    await add(); await sleep(400);
    const m = await page.evaluate(() => state.meds[0] || null);
    ok('the medicine is saved once a day, as she chose', !!m && m.pattern.type === 'everyX' && m.pattern.hours === 24 && m.dose === '1', m);
  }
  console.log('\n6d. COMPANION: an old medicine with no dose still edits');
  {
    await load(seed({ meds: [{ id: 'm9', babyId: 'b1', name: 'Saline drops', dose: '', unit: 'drops', pattern: { type: 'asNeeded' }, remind: false, active: true, createdAt: now - 9 * DAY }] }));
    await page.evaluate(() => openMedManage('m9'));
    await sleep(400);
    await page.evaluate(() => { document.querySelector('#mName').value = 'Saline nose drops'; const b = [].slice.call(document.querySelectorAll('#sheet.show .btn-primary')).find((x) => /Save changes/.test(x.textContent)); b.click(); });
    await sleep(400);
    const m = await page.evaluate(() => state.meds[0]);
    ok('the edit is saved', m.name === 'Saline nose drops', m);
  }

  ok('the page threw nothing while we drove it', errs.length === 0, errs);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('T87-UNDO-FIRSTRUN-MEDS: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
