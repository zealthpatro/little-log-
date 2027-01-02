#!/usr/bin/env node
/* What a customer test found in a parent's first ten minutes (29 Dec 2026, simulated customers):
 *
 * The feed sheet opens with a side already lit and never said why. It is the side she used LAST
 *    (openFeed carries it forward), and a mother who alternates read it as "this side next". The sheet
 *    now says "Last time: left side, 2h ago" under the buttons, and the home card carries the side
 *    beside the clock. It is a fact about the last feed, never advice about this one.
 *    After a day the line is left out: by then it is no help with this feed.
 *
 * Both homes carry the side, each in its own place, so this runs twice in tools/gates.js (test/helpers/home-before.js):
 * on Today, where the last feed's own row says "Nursed, left, 10m", and with --home-before on the Home from before,
 * where the "Last feed" card says it beside the clock. The sheet is the same sheet on both.
 *
 *   node tools/first_ten_minutes_check.js <base-url> [--home-before]
 * Red-then-green: run against a tree without the fix (rows 1a, 1b and 1d fail), then this one.
 */
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const { homeAsAsked, homeIsAsAsked, ASKED, ASKED_NAME, BEFORE_ASKED } = require('../test/helpers/home-before.js');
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
/* A broken copy: put an old line back into the page's own function and run the same row against it.
   Throws if the line to replace is not there, so a later edit cannot leave the copy unbroken and still "red". */
const BRK = "(name, from, to) => { const s = window[name].toString(); if (s.split(from).length !== 2) throw new Error('broken copy: line not found once in ' + name); window[name] = (0, eval)('(' + s.replace(from, () => to) + ')'); }";
const nursed = (side, hoursAgo) => ({ id: 'f' + side + hoursAgo, babyId: 'b1', type: 'feed', method: 'breast', side, time: now - hoursAgo * HOUR, dur: 10 * 60000 });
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
  await homeAsAsked(page);
  await page.goto(BASE + '/app/?e2e=1' + ASKED, { waitUntil: 'networkidle2', timeout: 40000 });
  await page.evaluate(() => localStorage.setItem('cubby-quick-uid', 'local'));
  const load = async (s) => {
    await page.evaluate((x) => localStorage.setItem('little-log-v1', JSON.stringify(x)), s);
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(1400);
    await page.evaluate(() => { window.__toasts = []; window.toast = function (m) { window.__toasts.push(String(m)); }; });
  };
  const sideLine = () => page.evaluate(() => { const e = document.getElementById('feedLastSide'); return e ? e.textContent.trim() : null; });
  /* Where home says what the last feed was. The Home from before: the "Last feed" card, the side after the clock.
     Today: the last feed's own row in the answer (every family here has feeds only, so it is the one row), and the
     line under the rows that names the last nursing when the last feed was something else. */
  const feedCard = () => page.evaluate((before) => {
    const fits = (c) => { const r = c.getBoundingClientRect(); return r.right <= innerWidth + 0.5 && c.scrollWidth <= c.clientWidth + 1; };
    if (before) {
      const c = Array.from(document.querySelectorAll('.since-card')).filter((e) => /Last feed/.test(e.textContent))[0];
      if (!c) return null; const w = c.querySelector('.w');
      return { w: w ? w.textContent.trim() : '', fits: fits(c) };
    }
    const rows = Array.from(document.querySelectorAll('.td-answer .td-row')), c = rows[0], side = document.querySelector('.td-answer .td-side');
    if (!c) return null; const w = c.querySelector('.td-what');
    return { w: w ? w.textContent.trim() : '', rows: rows.length, side: side ? side.textContent.trim() : '', fits: fits(c) };
  }, BEFORE_ASKED);

  console.log('\n1. the feed sheet says which side was last, and home carries it');
  await load(withFeeds([nursed('left', 2), nursed('right', 6)]));
  ok('(the home it was sent to grade is up: ' + ASKED_NAME + ')', await homeIsAsAsked(page));
  const home = await feedCard();
  if (BEFORE_ASKED) ok('1a home: the last feed names its side beside the clock', !!home && /·\s*left$/.test(home.w), home);
  else ok('1a home: the last feed\'s own row names its side ("Nursed, left")', !!home && home.rows === 1 && /^Nursed, left\b/.test(home.w), home);
  ok('1a home: ' + (BEFORE_ASKED ? 'the card' : 'the row') + ' still fits a 320px phone', !!home && home.fits, home);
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
  await load(withFeeds([nursed('right', 30)]));
  await page.evaluate(() => openFeed()); await sleep(400);
  ok('1f a nursed feed more than a day ago: no line (no help with this feed), the side still lit', (await sideLine()) === null && await page.evaluate(() => feedDraft.side === 'right'));
  // An entry dated ahead has not happened: the line names the last nursing that is not after now.
  await load(withFeeds([nursed('right', -2), nursed('left', 3)]));
  await page.evaluate(() => openFeed()); await sleep(400);
  const ahead = await page.evaluate(() => { const f = babyEvents().filter((e) => e.type === 'feed').find((e) => e.method === 'breast' && e.side);
    return { oldPick: f && f.side, oldIsAhead: !!f && f.time > Date.now(), lit: feedDraft.side }; });
  const lg = await sideLine();
  ok('1g a nursing dated ahead is not "Last time": the line says left side, 3h ago', /^Last time: left side, .*ago$/.test(lg || ''), lg);
  ok('1g the pick this replaced (newest nursing, ahead or not) would have said right, so this row can go red', ahead.oldPick === 'right' && ahead.oldIsAhead, ahead);
  ok('1g which side is lit is unchanged (still the newest entry, right)', ahead.lit === 'right', ahead);
  // Broken copies of 1g and 1f: the old line back in the page's own function, the same row read again.
  await page.evaluate((B) => { (0, eval)(B)('openFeed', "&&!(e.time>now())", ''); openFeed(); }, BRK); await sleep(400);
  const lgOld = await sideLine();
  ok('1g broken copy (any nursing, ahead or not): the line says right side, so 1g goes red', /^Last time: right side/.test(lgOld || ''), lgOld);
  await load(withFeeds([nursed('right', 30)]));
  await page.evaluate((B) => { (0, eval)(B)('feedLastSideLine', " || now()-d.lastSideAt>86400000", ''); openFeed(); }, BRK); await sleep(400);
  const lfOld = await sideLine();
  ok('1f broken copy (no 24-hour limit): the line is back after 30 hours, so 1f goes red', /^Last time: right side/.test(lfOld || ''), lfOld);
  await load(withFeeds([{ id: 'x', babyId: 'b1', type: 'feed', method: 'bottle', amount: 90, unit: 'ml', time: now - HOUR }]));
  const bottle = await feedCard();
  await page.evaluate(() => { openFeed(); feedDraft.method = 'breast'; renderFeedSheet(); }); await sleep(400);
  ok('1e a family with no nursed feed gets no line, and a bottle no side on home', (await sideLine()) === null && !!bottle
    && (BEFORE_ASKED ? bottle.w.indexOf('·') < 0 : /^Bottle\b/.test(bottle.w) && !/\b(left|right|both)\b/.test(bottle.w) && bottle.side === ''), { bottle });

  ok('no page errors', errs.length === 0, errs);
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
