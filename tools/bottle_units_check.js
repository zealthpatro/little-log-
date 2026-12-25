/* Bottle totals are the same milk whatever unit each bottle was logged in, and in whatever order (01, Dec 2026).
 *
 * 120 ml at nine and 4 oz at eleven used to add as "124 oz" on the day recap, and the other way round as "124 ml":
 * the raw numbers were summed and labelled with the first bottle's unit. The unit buttons on the bottle sheet
 * relabelled the box instead of converting it, so the 120 ml default could be saved as 120 oz. The same sum fed
 * the copied seven-day summary and the fourteen-day printable report a doctor reads.
 *
 * Drives the REAL app in a browser, the clock pinned to a fixed day and hour (Wed 16 Dec 2026, 13:00 local), and
 * checks every place a bottle total is written, against one physical amount: 120 ml + 4 US fl oz = 238.29 ml =
 * 8.06 oz. One shared conversion (29.5735 ml per US fl oz), summed in ml, converted once, shown in the household's
 * own unit: oz to one decimal, ml whole.
 *
 *   1  day recap: 8.1 oz or 238 ml, whichever unit the household reads in, and the same with the bottles reversed;
 *      120 ml + 120 ml is 240 ml; a second child's bottles are not counted in the first one's day
 *   2  the copied seven-day summary and the printable 14-day report: one daily average, the same volume in ml and
 *      in oz, the same with the order reversed
 *   3  an entry from before units were saved reads in the household's unit; one with a unit that is neither is left
 *      out of the total, and the line says so
 *   4  the real bottle sheet: the 120 ml default toggled to oz shows 4.1 oz and saves 4.1 oz, never 120 oz; toggling
 *      back and forth five times lands on 120 ml again; water keeps a unit of its own
 *   5  pumping is still its own reading (same conversion) and is never added to the bottles
 *
 *   PORT=8123 node tools/serve.js &
 *   node tools/bottle_units_check.js http://localhost:8123
 */
'use strict';
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const dl = require(__dirname + '/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400000, HOUR = 3600000;
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

const CLOCK = new Date(2026, 11, 16, 13, 0, 0, 0).getTime();   // a fixed day AND hour, local time
const OFFSET = CLOCK - Date.now();
const ML_PER_OZ = 29.5735;

const baby = (id, name) => ({ id, name, birth: CLOCK - 60 * DAY, sex: 'F', routines: [], allergies: [] });
const bottle = (id, babyId, amount, unit, at) => Object.assign({ id, type: 'feed', method: 'bottle', babyId, amount, time: at }, unit === undefined ? {} : { unit });
const seed = (events, unit) => ({ babies: [baby('b1', 'Wren'), baby('b2', 'Ivy')], activeBabyId: 'b1', events: events.slice().sort((a, b) => b.time - a.time),
  meds: [], milestones: [], photos: [], vaccines: {}, illnesses: [], notes: [], timers: {}, settings: { unit, wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', theme: 'light', seen: {} } });
const T9 = CLOCK - 4 * HOUR, T11 = CLOCK - 2 * HOUR;

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.evaluateOnNewDocument((shift) => {
    const R = Date;
    function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
    D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
    window.Date = D;
  }, OFFSET);
  await page.setViewport({ width: 390, height: 900 });
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
  await page.evaluate(() => { localStorage.setItem('cubby-quick-uid', 'local'); localStorage.setItem('cubby-pro-dev', '1'); });
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof dayRecapText === 'function', { timeout: 20000 });
  await sleep(800);
  ok('(the page clock is the pinned day and hour)', await page.evaluate((c) => Math.abs(Date.now() - c) < 60000, CLOCK));

  const load = (s) => page.evaluate((x) => { try { closeSheet(); } catch (e) {} Object.assign(state, JSON.parse(JSON.stringify(x))); }, s);
  const recap = async (s) => { await load(s); return page.evaluate(() => dayRecapText()); };
  const bottleLine = (t) => { const m = String(t).match(/bottle \d+[^),]*(?:, \d+ bottles? (?:has|have) no unit, so (?:it isn’t|they aren’t) counted)?/); return m ? m[0] : null; };
  const vol = (t, re) => { const m = String(t).match(re); return m ? parseFloat(m[1]) : null; };

  console.log('\n1. the day recap');
  {
    const mixed = [bottle('a', 'b1', 120, 'ml', T9), bottle('b', 'b1', 4, 'oz', T11)];
    const reversed = [bottle('a', 'b1', 4, 'oz', T9), bottle('b', 'b1', 120, 'ml', T11)];
    const oz = bottleLine(await recap(seed(mixed, 'oz')));
    const ml = bottleLine(await recap(seed(mixed, 'ml')));
    ok('120 ml then 4 oz, read in oz: 8.1 oz', /~8\.1 oz\b/.test(oz), oz);
    ok('read in ml: 238 ml', /~238 ml\b/.test(ml), ml);
    ok('never the raw sum, 124', !/124/.test(oz + ml), [oz, ml]);
    const roz = bottleLine(await recap(seed(reversed, 'oz')));
    const rml = bottleLine(await recap(seed(reversed, 'ml')));
    ok('the other way round, the same milk in oz', roz === oz, [roz, oz]);
    ok('and in ml', rml === ml, [rml, ml]);
    const same = bottleLine(await recap(seed([bottle('a', 'b1', 120, 'ml', T9), bottle('b', 'b1', 120, 'ml', T11)], 'ml')));
    ok('120 ml + 120 ml is 240 ml', /~240 ml\b/.test(same), same);
    const two = bottleLine(await recap(seed([bottle('a', 'b1', 120, 'ml', T9), bottle('c', 'b2', 4, 'oz', T11)], 'ml')));
    ok('a second child\'s bottle is not in the first child\'s day', /bottle 1 ~120 ml\b/.test(two), two);
    const imported = bottleLine(await recap(seed([Object.assign(bottle('a', 'b1', 120, 'ml', T9), { imported: true }), Object.assign(bottle('b', 'b1', 4, 'oz', T11), { imported: true })], 'oz')));
    ok('brought-in rows add up the same way', imported === oz, [imported, oz]);
  }

  console.log('\n2. the copied seven-day summary and the printable 14-day report');
  {
    // Three days, each one bottle in ml and one in oz, in alternating order.
    const evs = [];
    for (let d = 0; d < 3; d++) {
      const flip = d % 2;
      evs.push(bottle('m' + d, 'b1', 120, 'ml', CLOCK - d * DAY - (flip ? 2 : 4) * HOUR));
      evs.push(bottle('o' + d, 'b1', 4, 'oz', CLOCK - d * DAY - (flip ? 4 : 2) * HOUR));
    }
    const swapped = evs.map((e) => Object.assign({}, e, e.unit === 'ml' ? { amount: 4, unit: 'oz' } : { amount: 120, unit: 'ml' }));
    const week = async (s) => { await load(s); await page.evaluate(() => openVisitSummary()); return page.evaluate(() => window.__visitSummaryText || ''); };
    const wMl = await week(seed(evs, 'ml')), wOz = await week(seed(evs, 'oz'));
    const aMl = vol(wMl, /Bottles: 6 \(~([\d.]+) ml\/day\)/), aOz = vol(wOz, /Bottles: 6 \(~([\d.]+) oz\/day\)/);
    ok('the copied summary gives one daily volume in ml', aMl !== null, (wMl.match(/.*Bottles.*/) || [wMl.slice(0, 300)])[0]);
    ok('and in oz', aOz !== null, (wOz.match(/.*Bottles.*/) || [wOz.slice(0, 300)])[0]);
    ok('the same milk either way (ml / 29.5735 = oz, to the rounding shown)', aMl !== null && aOz !== null && Math.abs(aMl / ML_PER_OZ - aOz) <= 0.06, { aMl, aOz });
    ok('and the order the bottles were logged in changes nothing', (await week(seed(swapped, 'ml'))) === wMl);
    const printed = async (s) => {
      await load(s);
      return page.evaluate(() => { window.__printed = ''; openPrintable = function (h) { window.__printed = h; }; openDoctorReport(); return window.__printed; });
    };
    const pMl = await printed(seed(evs, 'ml')), pOz = await printed(seed(evs, 'oz'));
    const rMl = vol(pMl, /Bottles: 6 \(~([\d.]+) ml\/day\)/), rOz = vol(pOz, /Bottles: 6 \(~([\d.]+) oz\/day\)/);
    ok('the printable report carries the same daily volume', rMl !== null && rOz !== null && Math.abs(rMl / ML_PER_OZ - rOz) <= 0.06, { rMl, rOz, sample: (pMl.match(/.{0,40}Bottles.{0,40}/) || [pMl.slice(0, 200)])[0] });
    ok('and its order changes nothing', (await printed(seed(swapped, 'ml'))) === pMl);
    // Under a day there is no average: a total, worked the same way.
    await load(seed([bottle('a', 'b1', 120, 'ml', T9), bottle('b', 'b1', 4, 'oz', T11)], 'oz'));
    const short = await page.evaluate(() => { state.babies[0].birth = Date.now() - 5 * 3600000; return visitSummary(7); });
    ok('a total, when there is too little time to average: 8.1 oz', /Bottles: 2 \(8\.1 oz total\)/.test(short), (short.match(/.*Bottles.*/) || [short.slice(0, 300)])[0]);
  }

  console.log('\n3. entries with no unit, or a unit that is neither');
  {
    const legacy = bottleLine(await recap(seed([bottle('a', 'b1', 4, undefined, T9), bottle('b', 'b1', 4, 'oz', T11)], 'oz')));
    ok('an entry from before units were saved reads in the household\'s unit', /~8 oz\b/.test(legacy), legacy);
    const odd = bottleLine(await recap(seed([bottle('a', 'b1', 120, 'ml', T9), bottle('b', 'b1', 2, 'cups', T11)], 'ml')));
    ok('a unit that is neither is left out of the total, and the line says so', /~120 ml, 1 bottle has no unit, so it isn’t counted/.test(odd), odd);
    const odd2 = bottleLine(await recap(seed([bottle('a', 'b1', 120, 'ml', T9), bottle('b', 'b1', 2, 'cups', T11), bottle('c', 'b1', 3, 'cups', T11 + 60000)], 'ml')));
    ok('two of them are named as two', /~120 ml, 2 bottles have no unit, so they aren’t counted/.test(odd2), odd2);
  }

  console.log('\n4. the bottle sheet\'s unit buttons');
  {
    await load(seed([], 'ml'));
    const sheet = () => page.evaluate(() => ({ amount: (document.querySelector('#sheet .stepper input') || {}).value, on: ((document.querySelector('#sheet .unit-toggle button.on[onclick*="Unit"], #sheet .unit-toggle button.on[onclick*="unit"]') || {}).textContent || '').trim() }));
    const tap = (label) => page.evaluate((l) => { const b = Array.from(document.querySelectorAll('#sheet .field')).filter((f) => /Unit/.test((f.querySelector('label') || {}).textContent || ''))
      .map((f) => Array.from(f.querySelectorAll('button')).find((x) => x.textContent.trim() === l)).find(Boolean); if (!b) return false; b.click(); return true; }, label);
    await page.evaluate(() => { openFeed(); setFeedMethod('bottle'); });
    ok('(the sheet opens on 120 ml)', JSON.stringify(await sheet()) === JSON.stringify({ amount: '120', on: 'ml' }), await sheet());
    ok('(tapped oz)', await tap('oz'));
    ok('the box now reads 4.1 oz, the same milk', JSON.stringify(await sheet()) === JSON.stringify({ amount: '4.1', on: 'oz' }), await sheet());
    for (let i = 0; i < 5; i++) { await tap('ml'); await tap('oz'); }
    await tap('ml');
    ok('five times back and forth, and it is 120 ml again, not drifted', JSON.stringify(await sheet()) === JSON.stringify({ amount: '120', on: 'ml' }), await sheet());
    await tap('oz');
    await page.evaluate(() => { const b = document.querySelector('#sheet button[onclick="saveBottle()"]'); if (b) b.click(); });
    const saved = await page.evaluate(() => { const e = state.events.find((x) => x.method === 'bottle'); return e ? { amount: e.amount, unit: e.unit } : null; });
    ok('it saves 4.1 oz, never 120 oz', !!saved && saved.amount === 4.1 && saved.unit === 'oz', saved);
    // Water keeps a unit of its own: the bottle toggled to oz leaves the water draft as it was, and back.
    await load(seed([], 'ml'));
    await page.evaluate(() => { openFeed(); setFeedMethod('bottle'); });
    await tap('oz');
    await page.evaluate(() => setFeedMethod('water'));
    const w = await sheet();
    ok('the bottle in oz leaves the water at 30 ml', JSON.stringify(w) === JSON.stringify({ amount: '30', on: 'ml' }), w);
    await tap('oz');
    await page.evaluate(() => setFeedMethod('bottle'));
    const b2 = await sheet();
    ok('and the water in oz leaves the bottle as it was (4.1 oz)', JSON.stringify(b2) === JSON.stringify({ amount: '4.1', on: 'oz' }), b2);
    await page.evaluate(() => { setFeedMethod('water'); const b = document.querySelector('#sheet button[onclick="saveWater()"]'); if (b) b.click(); });
    const wsaved = await page.evaluate(() => { const e = state.events.find((x) => x.method === 'water'); return e ? { amount: e.amount, unit: e.unit } : null; });
    ok('water saves in its own unit (1 oz, from 30 ml)', !!wsaved && wsaved.amount === 1 && wsaved.unit === 'oz', wsaved);
  }

  console.log('\n5. pumping stays its own reading');
  {
    const evs = [bottle('a', 'b1', 120, 'ml', T9), { id: 'p1', type: 'pump', babyId: 'b1', amount: 120, unit: 'ml', time: T9 }, { id: 'p2', type: 'pump', babyId: 'b1', amount: 4, unit: 'oz', time: T11 }];
    await load(seed(evs, 'ml'));
    const p = await page.evaluate(() => pumpSummary(babyEvents()));
    ok('two sessions, 120 ml + 4 oz, read in the latest session\'s unit: 8.1 oz', p && p.sessions === 2 && p.amount === '8.1 oz', p);
    const line = bottleLine(await page.evaluate(() => dayRecapText()));
    ok('and none of it is added to the bottles', /bottle 1 ~120 ml\b/.test(line), line);
  }

  ok('no page errors throughout', errs.length === 0, errs);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'BOTTLE-UNITS: FAIL' : 'BOTTLE-UNITS: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
