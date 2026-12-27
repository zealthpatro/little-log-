#!/usr/bin/env node
/* Three wording slips a parent or a grandparent could read, all seen on real screens on 28 Nov 2026.
 *
 *   SIZES.   "about the size of a apple", "a avocado", "a aubergine", and the same in the calendar
 *            file that stays in her calendar for months. Every call site typed its own "a".
 *   NAPPIES. The monthly memory card, and the Stats tab, said "Diapers" in an app that says nappy.
 *   GUESSES. The family games page said "1 guesses".
 *   ONES.    Found while fixing those: the "At a glance" strips said "1 feeds" and "1 nappies", and
 *            the monthly stats poster painted "1 NAPPIES" (that style now counts photos, not nappies).
 *
 * Each is read off the real surface: the rendered screen, the calendar file's own bytes, the words
 * drawn onto the card's and the poster's canvas, and the games page answering a stubbed /api/hub.
 *
 *   PORT=9358 node tools/serve.js &
 *   node tools/wording_check.js http://localhost:9358
 */
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const dl = require('./gate_downloads');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:9358';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400000, WEEK = 7 * DAY;
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
const is = (n, got, want) => ok(n + ': "' + want + '"', got === want, got);

// A Wednesday in the middle of a month, so neither the day nor the month moves under the run.
const CLOCK = new Date(2026, 2, 18, 10, 30, 0, 0).getTime();
// One second into week n. The inverse of pregWeekStart(n), as in preg_weeks_cal_check.js.
const dueForWeek = (n) => CLOCK + (40 - n) * WEEK - 1000;

/* Written out by hand, week by week, and NOT worked out from a rule: a test that applies the same
   vowel rule as the app can only agree with it. A new or renamed size in pregnancy-data.js turns
   section 1 red until somebody has read the new phrase here. Chard is the one size with no article. */
const SIZE = {
  4: 'a poppy seed', 5: 'a sesame seed', 6: 'a lentil', 7: 'a blueberry', 8: 'a raspberry',
  9: 'a cherry', 10: 'a kumquat', 11: 'a fig', 12: 'a lime', 13: 'a pea pod', 14: 'a lemon',
  15: 'an apple', 16: 'an avocado', 17: 'a pomegranate', 18: 'a bell pepper', 19: 'a mango',
  20: 'a banana', 21: 'a carrot', 22: 'a papaya', 23: 'a grapefruit', 24: 'a corn cob',
  25: 'a cauliflower', 26: 'a lettuce', 27: 'a cabbage', 28: 'an aubergine',
  29: 'a butternut squash', 30: 'a large carrot', 31: 'a coconut', 32: 'a squash',
  33: 'a pineapple', 34: 'a cantaloupe', 35: 'a honeydew melon', 36: 'a romaine lettuce',
  37: 'chard', 38: 'a leek', 39: 'a small watermelon', 40: 'a pumpkin', 41: 'a pumpkin',
};
// An article typed straight in front of a value: `size of a ${x}` or 'size of a '+x.
const HAND_BUILT = /size of an? (?=['"`]|\$\{)/gi;

const preg = (over) => Object.assign({
  id: 'p1', ownerUid: 'local', stage: 'expecting',
  dueDate: dueForWeek(24), lmp: null, cycleLen: 28, periods: [], country: 'uk',
  precon: [], careTeam: [], appts: [], symptoms: [], weights: [], bp: [], kicks: [], contractions: [],
  birthPlan: '', bag: [], moments: [], conditions: {}, glucose: [], urine: [], supplements: [],
  supplementLog: [], nausea: [], moodLog: [], guesses: [], gentle: { afterLoss: false, noNumbers: false },
  glucoseUnit: 'mmol', bornBabyId: null, createdAt: CLOCK - 24 * WEEK,
}, over || {});
const settings = { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, welcome: 1 } };
const blank = () => ({
  babies: [], activeBabyId: null, events: [], illnesses: [], notes: [], milestones: [], meds: [],
  photos: [], vaccines: {}, timers: {}, settings: settings, pregnancy: null,
});
const expecting = (p) => Object.assign(blank(), { pregnancy: p });
/* Born 70 days ago. One nappy in the newborn month and two in month 1, so the card has to say both
   "Nappy" and "Nappies". Three feeds in each of those months proves the card's other tiles were read
   too: the card drops a tile that averages 0.0 a day, which one feed in a month does. */
const withBaby = () => {
  const birth = CLOCK - 70 * DAY;
  const ev = (id, type, day, more) => Object.assign({ id: id, babyId: 'b1', type: type, time: birth + day * DAY }, more || {});
  const feeds = [8, 9, 10, 38, 39, 40].map((day) => ev('f' + day, 'feed', day, { method: 'bottle', amount: 90 }));
  return Object.assign(blank(), {
    babies: [{ id: 'b1', name: 'Robin', birth: birth }], activeBabyId: 'b1',
    events: feeds.concat([
      ev('n0', 'diaper', 10, { kind: 'wet' }),
      ev('n1', 'diaper', 40, { kind: 'wet' }), ev('n2', 'diaper', 41, { kind: 'dirty' }),
      ev('n3', 'diaper', 69, { kind: 'wet' }),
    ]),
  });
};

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'], downloadBehavior: dl.downloadBehavior() });
  const section = async (name, fn) => { console.log('\n' + name); try { await fn(); } catch (e) { ok(name + ' ran to the end', false, String((e && e.message) || e)); } };
  const errs = [];

  const page = await browser.newPage();
  page.on('pageerror', (e) => errs.push(e.message));
  await page.evaluateOnNewDocument((shift) => {
    const R = Date;
    function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
    D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
    window.Date = D;
    // Every word the app paints onto a canvas, which is the only place a keepsake's words exist.
    window.__drawn = [];
    const paint = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (t, ...rest) { window.__drawn.push(String(t)); return paint.call(this, t, ...rest); };
  }, CLOCK - Date.now());
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });

  const load = async (s) => {
    await page.evaluate((x) => {
      localStorage.setItem('little-log-v1', JSON.stringify(x));
      localStorage.setItem('cubby-quick-uid', 'local');
    }, s);
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(1300);
  };
  const text = (sel) => page.evaluate((s) => { const el = document.querySelector(s); return el ? el.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);
  // One element's words out of an HTML string a render function returns.
  const textIn = (fn, sel) => page.evaluate((f, s) => {
    const d = document.createElement('div'); d.innerHTML = (0, eval)(f);
    return [].map.call(d.querySelectorAll(s), (el) => el.textContent.replace(/\s+/g, ' ').trim());
  }, fn, sel);

  await section('1. every size has a phrase somebody has read', async () => {
    await load(expecting(preg()));
    const book = await page.evaluate(() => Object.keys(PREG.weeks).map((w) => [Number(w), PREG.weeks[w].size]));
    ok('the book and this list cover the same weeks', book.map((b) => b[0]).sort((a, b) => a - b).join() === Object.keys(SIZE).join(), book.map((b) => b[0]));
    const drift = book.filter(([w, size]) => !SIZE[w] || SIZE[w].replace(/^an? /, '') !== size);
    ok('and name the same thing each week', book.length === 38 && drift.length === 0, drift);
  });

  await section('2. the calendar file, week 5 to 41, byte for byte', async () => {
    await load(expecting(preg({ dueDate: dueForWeek(4) })));
    const ics = await page.evaluate(() => pregWeeksIcsText(pregWeeksAhead(), 1));
    const got = (ics.replace(/\r\n[ \t]/g, '').match(/^SUMMARY:[^\r\n]*/gm) || []).map((l) => l.slice(8));
    const want = Object.keys(SIZE).map(Number).filter((w) => w > 4).map((w) => 'Week ' + w + ' · about the size of ' + SIZE[w]);
    ok('there is one title for each of the 37 weeks ahead', got.length === 37 && want.length === 37, got.length);
    const wrong = want.map((w, i) => (got[i] === w ? null : { want: w, got: got[i] })).filter(Boolean);
    ok('and every title reads as English', wrong.length === 0, wrong);
  });

  await section('3. pregnancy Home and the two week sheets', async () => {
    for (const w of [4, 15, 16, 24, 28, 37]) {
      await load(expecting(preg({ dueDate: dueForWeek(w) })));
      const hero = await text('.week-hero');
      ok('week ' + w + ' hero says "about the size of ' + SIZE[w] + '"', (hero || '').indexOf('about the size of ' + SIZE[w]) >= 0, hero);
      await page.evaluate(() => openWeekDetail('baby')); await sleep(250);
      is('week ' + w + ' baby sheet', await text('.sheet .preg-card .pc-t'), 'Week ' + w + ' · about the size of ' + SIZE[w]);
      await page.evaluate(() => openWeekDetail('size')); await sleep(250);
      is('week ' + w + ' size sheet title', await text('.sheet h2'), 'About the size of ' + SIZE[w]);
    }
  });

  await section('4. the preview before her weeks go into the calendar', async () => {
    for (const w of [15, 28, 37]) {
      await load(expecting(preg({ dueDate: dueForWeek(w - 1) })));
      await page.evaluate(() => openWeeksCalendar()); await sleep(250);
      is('first week ahead', await text('.sheet .preg-card .pc-t'), 'Week ' + w + ' · about the size of ' + SIZE[w]);
    }
  });

  await section('5. moment cards, the add-a-moment hint and kept memories', async () => {
    const moments = [15, 28, 37].map((w) => ({ id: 'm' + w, week: w, note: '', at: CLOCK - (41 - w) * DAY }));
    await load(expecting(preg({ dueDate: dueForWeek(38), moments: moments })));
    const cards = await textIn('renderPregMoments()', '.moment-card .mc-size');
    is('moment cards, newest week first', cards.join(' | '),
      [37, 28, 15].map((w) => 'about the size of ' + SIZE[w]).join(' | '));

    await page.evaluate(() => openAddMomentAt(15)); await sleep(250);
    is('the hint when the sheet opens', await text('#momSize'), 'About the size of an apple that week');
    for (const w of [28, 37, 24]) {
      await page.evaluate((v) => { const i = document.getElementById('momWeek'); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); }, String(w));
      is('the hint after typing week ' + w, await text('#momSize'), 'About the size of ' + SIZE[w] + ' that week');
    }

    await page.evaluate((m) => { state.pregnancyArchive = [{ id: 'a1', moments: m, journey: {}, archivedAt: Date.now() }]; openKeptMemories(); }, moments);
    await sleep(250);
    const kept = await page.evaluate(() => [].map.call(document.querySelectorAll('.sheet .moment-card .mc-size'), (el) => el.textContent.trim()).sort());
    is('kept memories', kept.join(' | '), [15, 28, 37].map((w) => 'about the size of ' + SIZE[w]).sort().join(' | '));
  });

  await section('6. no screen types the article for itself', async () => {
    const staged = ['`about the size of a ${d.size}`', "'About the size of a '+size", "'about the size of an '+size"];
    ok('the matcher finds all three ways of hand-building it', staged.every((s) => (s.match(HAND_BUILT) || []).length === 1), staged);
    ok('and leaves the plain sentence about "size of a..." comparisons alone', !'These "size of a..." comparisons'.match(HAND_BUILT));
    const src = await (await fetch(BASE + '/app/index.html')).text();
    const lines = src.split('\n').map((l, i) => (l.match(HAND_BUILT) ? i + 1 : null)).filter(Boolean);
    ok('app/index.html has no hand-built size sentence', src.length > 100000 && lines.length === 0, { lines: lines, bytes: src.length });
  });

  await section('7. the monthly card and Stats never say diaper', async () => {
    await load(withBaby());
    const card = async (month) => {
      await page.evaluate((m) => { window.__drawn = []; openMemoryCard(m); }, month);
      await sleep(900);
      return page.evaluate(() => window.__drawn.slice());
    };
    /* Board 5A (founder, 24 Dec 2026): the card no longer tallies feeds, sleep or nappies. It must still be
       painted, and must still never say diaper. */
    const two = await card(1);
    ok('the card was painted', two.some((t) => /^1 month\b/.test(t)), two);
    ok('it tallies no feeds or nappies', !two.some((t) => /feeds|napp(y|ies)|per day|avg/i.test(t)), two);
    ok('and nothing on the card says diaper', !two.some((t) => /diaper/i.test(t)), two.filter((t) => /diaper/i.test(t)));
    const one = await card(0);
    ok('the newborn card was painted', one.some((t) => /^Newborn\b/.test(t)), one);
    ok('and nothing on that card says diaper', !one.some((t) => /diaper/i.test(t)), one.filter((t) => /diaper/i.test(t)));

    const heads = await textIn('renderStats()', '.stat-card h3');
    const tiles = await textIn('renderStats()', '#avgTiles .l');
    ok('Stats has a "Nappies" chart', heads.includes('Nappies'), heads);
    ok('and an "Avg nappies / day" tile', tiles.includes('Avg nappies / day'), tiles);
    const all = (await textIn('"<div>"+renderStats()+"</div>"', ':scope > div')).join(' ');
    ok('and nothing on Stats says diaper', all.length > 50 && !/diaper/i.test(all), (all.match(/.{0,30}diaper.{0,30}/i) || [])[0]);
  });

  await section('8. the family games page counts guesses', async () => {
    const guest = await browser.newPage();
    guest.on('pageerror', (e) => errs.push(e.message));
    await guest.setViewport({ width: 320, height: 700 });
    let hub = null;
    await guest.setRequestInterception(true);
    guest.on('request', (r) => {
      const u = new URL(r.url());
      if (u.pathname.startsWith('/api/hub/')) return r.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(hub) });
      if (u.pathname.startsWith('/api/')) return r.respond({ status: 404, contentType: 'application/json', body: '{}' });
      return r.continue();
    });
    const game = (count, result) => {
      const g = { id: 'g1', type: 'duedate', prompt: 'When will baby arrive?', guesses: [], result: result || null };
      if (count !== undefined) g.count = count;
      return { title: 'Our baby', games: [g] };
    };
    const url = BASE + '/g/index.html';
    hub = game(0);
    await guest.goto(url, { waitUntil: 'networkidle2', timeout: 40000 });
    const small = async (fixture, mine) => {
      hub = fixture;
      // The page takes its game code from the path, so on this URL the code is "index.html".
      await guest.evaluate((m) => localStorage.setItem('cubby-h-index.html', JSON.stringify(m)), mine);
      await guest.reload({ waitUntil: 'networkidle2' });
      await guest.waitForSelector('.gcard .small', { timeout: 10000 });
      return guest.evaluate(() => document.querySelector('.gcard .small').textContent.trim());
    };
    const fresh = { nickname: 'Nana' };
    const guessed = { nickname: 'Nana', guesses: { g1: { date: '2026-05-02' } } };
    const born = JSON.stringify({ date: '2026-05-01' });
    for (const [count, word] of [[undefined, '0 guesses'], [0, '0 guesses'], [1, '1 guess'], [2, '2 guesses']]) {
      is('before her guess, count ' + count, await small(game(count), fresh), word + ' so far');
      is('waiting for the day, count ' + count, await small(game(count), guessed), word);
      is('after the reveal, count ' + count, await small(game(count, born), guessed), word);
    }
    ok('the reveal really was the reveal', await guest.evaluate(() => /Born May 1, 2026/.test((document.querySelector('.reveal') || {}).textContent || '')));
    await guest.close();
  });

  await section('9. one of a thing is said in the singular', async () => {
    // The strips: yesterday has one of each, the day before has two.
    const s = withBaby();
    const at = (id, type, daysAgo, more) => Object.assign({ id: id, babyId: 'b1', type: type, time: CLOCK - daysAgo * DAY }, more || {});
    const bottle = { method: 'bottle', amount: 90 };
    s.events = [
      at('a', 'feed', 1, bottle), at('b', 'diaper', 1, { kind: 'wet' }),
      at('c', 'feed', 2, bottle), at('d', 'feed', 2, bottle), at('e', 'diaper', 2, { kind: 'wet' }), at('f', 'diaper', 2, { kind: 'dirty' }),
    ];
    await load(s);
    const cells = await page.evaluate(() => {
      const d = document.createElement('div'); d.innerHTML = renderHeatmap();
      return [].map.call(d.querySelectorAll('.hm-cell'), (c) => c.getAttribute('title').split(' · ').pop()).filter((t) => t !== 'nothing logged').sort();
    });
    is('the "At a glance" strips', cells.join(' | '), '1 feed | 1 nappy | 2 feeds | 2 nappies');

    // The poster, through the real way into the editor, with its "This month" style. Board 5A: it counts
    // the month's photos and tallies nothing, so the singular to hold is the photo's.
    await load(withBaby());
    const poster = async (day, photos) => {
      await page.evaluate((when, n) => new Promise((done) => {
        const c = document.createElement('canvas'); c.width = 40; c.height = 40;
        state.photos = [];
        for (let i = 0; i < n; i++) { const d = document.createElement('canvas'); d.width = d.height = 40; const x = d.getContext('2d'); x.fillStyle = 'hsl(' + i * 90 + ',50%,60%)'; x.fillRect(0, 0, 40, 40);
          PhotoStore.map['w' + i] = d.toDataURL('image/png'); state.photos.push({ id: 'w' + i, babyId: 'b1', photoId: 'w' + i, caption: '', createdAt: when - i * 1000 }); }
        photoEditor = null;
        makeMomentFromPhoto(c.toDataURL('image/png'), 'Robin', when);
        const wait = () => (photoEditor ? done() : setTimeout(wait, 50));
        wait();
      }), CLOCK - 70 * DAY + day * DAY, photos);
      await sleep(300);
      return page.evaluate(() => {
        photoEditor.template = 'stats'; window.__drawn = [];
        composeShareCard(document.createElement('canvas'), 1080);
        return window.__drawn.slice();
      });
    };
    const first = await poster(10, 1);
    ok('one photo: the poster says "1 photo this month"', first.includes('1 photo this month'), first);
    const second = await poster(40, 2);
    ok('two photos: the poster says "2 photos this month"', second.includes('2 photos this month'), second);
  });

  ok('no page errors', errs.length === 0, errs);
  await browser.close();
  console.log('\n' + (fail ? 'WORDING: FAIL (' + fail + ' of ' + (pass + fail) + ')' : 'WORDING: PASS (' + pass + ')'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('WORDING: FAIL', e); process.exit(1); });
