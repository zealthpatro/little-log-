#!/usr/bin/env node
/* Two things a customer test found in a parent's first ten minutes (29 Dec 2026, simulated customers):
 *
 * 1. The feed sheet opens with a side already lit and never said why. It is the side she used LAST
 *    (openFeed carries it forward), and a mother who alternates read it as "this side next". The sheet
 *    now says "Last time: left side, 2h ago" under the buttons, and the home card carries the side
 *    beside the clock. It is a fact about the last feed, never advice about this one.
 * 2. A cycle length outside 21 to 40 was saved as 21 or 40 without a word, and her likely days moved.
 *    savePlanning now says so and changes nothing.
 *
 *   node tools/first_ten_minutes_check.js <base-url>
 * Red-then-green: run against a tree without the fix (rows 1a, 1b, 1d, 2a, 2b fail), then this one.
 */
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:9312';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HOUR = 3600000, DAY = 86400000;
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
// 15:00 on the 15th: no assertion can sit on a midnight or a month boundary.
const CLOCK = (() => { const d = new Date(); d.setDate(15); d.setHours(15, 0, 0, 0); return d.getTime(); })();
const OFFSET = CLOCK - Date.now(), now = CLOCK;

const SET = { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, welcome: 1 } };
const baby = { id: 'b1', name: 'Ivy', birth: now - 35 * DAY, feedType: 'breast' };
const withFeeds = (events) => ({ babies: [baby], activeBabyId: 'b1', events, settings: SET,
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, illnesses: [], notes: [], pregnancy: null });
const nursed = (side, hoursAgo) => ({ id: 'f' + side + hoursAgo, babyId: 'b1', type: 'feed', method: 'breast', side, time: now - hoursAgo * HOUR, dur: 10 * 60000 });
const trying = { babies: [], activeBabyId: null, events: [], settings: SET, timers: {}, milestones: [], meds: [], photos: [],
  vaccines: {}, illnesses: [], notes: [], pregnancy: { id: 'p1', ownerUid: 'local', stage: 'planning', dueDate: null, lmp: now - 16 * DAY,
    cycleLen: 29, periods: [now - 16 * DAY], tryingSince: null, country: 'gb', precon: [], careTeam: [], appts: [], symptoms: [], weights: [],
    bp: [], kicks: [], contractions: [], birthPlan: '', bag: [], moments: [], conditions: {}, glucose: [], urine: [], supplements: [],
    supplementLog: [], nausea: [], glucoseUnit: 'mmol', bornBabyId: null, observations: [], createdAt: now - 200 * DAY } };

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
  await page.setViewport({ width: 320, height: 700 });
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
  await page.evaluate(() => localStorage.setItem('cubby-quick-uid', 'local'));
  const load = async (s) => {
    await page.evaluate((x) => localStorage.setItem('little-log-v1', JSON.stringify(x)), s);
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(1400);
    await page.evaluate(() => { window.__toasts = []; window.toast = function (m) { window.__toasts.push(String(m)); }; });
  };
  const sideLine = () => page.evaluate(() => { const e = document.getElementById('feedLastSide'); return e ? e.textContent.trim() : null; });
  const feedCard = () => page.evaluate(() => {
    const c = Array.from(document.querySelectorAll('.since-card')).filter((e) => /Last feed/.test(e.textContent))[0];
    if (!c) return null; const w = c.querySelector('.w'), r = c.getBoundingClientRect();
    return { w: w ? w.textContent.trim() : '', fits: r.right <= innerWidth + 0.5 && c.scrollWidth <= c.clientWidth + 1 };
  });

  console.log('\n1. the feed sheet says which side was last, and home carries it');
  await load(withFeeds([nursed('left', 2), nursed('right', 6)]));
  const home = await feedCard();
  ok('1a home: the last feed names its side beside the clock', !!home && /·\s*left$/.test(home.w), home);
  ok('1a home: the card still fits a 320px phone', !!home && home.fits, home);
  const SHOTS = process.env.FIRST_TEN_SHOTS; // optional: a folder for pictures to look at, never asserted on
  if (SHOTS) await page.screenshot({ path: SHOTS + '/home-320.png' });
  await page.evaluate(() => openFeed()); await sleep(500);
  const l1 = await sideLine();
  ok('1b the sheet says "Last time: left side" with how long ago', /^Last time: left side, .*ago$/.test(l1 || ''), l1);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/feed-sheet-320.png' });
  ok('1c the side she used last is still the one lit (unchanged)', await page.evaluate(() => feedDraft.side === 'left'));
  await page.evaluate(() => { feedDraft.side = 'right'; renderFeedSheet(); }); await sleep(200);
  ok('1b choosing the other side keeps the line about the LAST feed', /^Last time: left side/.test((await sideLine()) || ''));
  await page.evaluate(() => openPastFeed()); await sleep(300);
  ok('1d the past-feed sheet says it too', /^Last time: left side/.test((await sideLine()) || ''));
  await load(withFeeds([{ id: 'x', babyId: 'b1', type: 'feed', method: 'bottle', amount: 90, unit: 'ml', time: now - HOUR }]));
  const bottle = await feedCard();
  await page.evaluate(() => { openFeed(); feedDraft.method = 'breast'; renderFeedSheet(); }); await sleep(400);
  ok('1e a family with no nursed feed gets no line, and a bottle no side on home', (await sideLine()) === null && !!bottle && bottle.w.indexOf('·') < 0, { bottle });

  console.log('\n2. a cycle length Cubby cannot use is refused out loud, never changed in silence');
  await load(trying);
  const tryLen = async (v) => {
    await page.evaluate(() => { window.__toasts = []; openPlanningSetup(); }); await sleep(400);
    return page.evaluate((v) => { document.getElementById('plCycle').value = v; savePlanning();
      return { len: state.pregnancy.cycleLen, toasts: window.__toasts.slice(), open: !!document.getElementById('plCycle') }; }, v);
  };
  const big = await tryLen('229');
  ok('2a 229 changes nothing: her 29 days stay', big.len === 29, big);
  ok('2b and she is told the range, with the sheet still open', big.toasts.some((t) => /21 to 40 days/.test(t)) && big.open, big);
  const small = await tryLen('12');
  ok('2a 12 changes nothing either', small.len === 29 && small.toasts.length === 1, small);
  const fine = await tryLen('31');
  ok('2c a length in range saves as typed, with no warning', fine.len === 31 && !fine.toasts.some((t) => /21 to 40/.test(t)), fine);
  const blank = await tryLen('');
  ok('2d an empty box is 28, as before', blank.len === 28, blank);

  ok('no page errors', errs.length === 0, errs);
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
