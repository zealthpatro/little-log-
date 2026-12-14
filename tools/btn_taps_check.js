#!/usr/bin/env node
/* The primary and ghost buttons, tapped for real (uiButton draws them; this holds what a tap does).
 *
 * Until 6 Dec 2026 the way out of nearly every sheet was a hand-written button with an onclick string, and
 * the strings carried values a member of the circle wrote: a relationship label, a photo's caption, a
 * baby's id. Twenty-seven of them are uiButton now, and each tap reaches its handler through the one
 * listener on the document, the value arriving as data rather than as text parsed back into script. A
 * static gate can prove a button names an action; only a finger on the real page proves the right baby,
 * the right entry and the member's exact words arrive, and that the sheet then does what it did.
 *
 * Every button is tapped as a round trip: the state it is about to change is read first (so a tap that did
 * nothing cannot pass), then a finger on the button's centre (page.touchscreen, after checking the button
 * is what is on top there: el.click() skips hit-testing), then the state again, against what this file
 * says should have happened. Expectations are written here as tables and literals, never read back from
 * the code under test. Each sheet that stays on screen is held to one rule: it is the expected sheet, its
 * buttons are the expected labels in order, and each fits inside the sheet and the 320px phone.
 *
 * Twins: the timer scenes run with two babies, each with a timer of their own, and every tap is made for
 * the SECOND baby, so a babyId that reached the handler wrong (the active baby, the first) moves the wrong
 * timer and fails; the first baby's timer is checked untouched after every tap.
 *
 * Every handler a tap reaches runs for real except one: Restore on a note goes through window.LL
 * (restoreNote, which asks Firestore), so for that one scene LL.restoreNote is swapped for a recorder that
 * does what the real one does to the local note (deletes deleted and deletedAt) and records the id it was
 * called with; the real one is put back. "Forget this timer" and "Delete entry" end in confirm sheets that
 * are not under test; they are tapped through so the effect on the right baby is seen. A photo is staged
 * in PhotoStore.map (a 1px PNG) because the keepsake path loads it into the editor.
 *
 * The member's words: a relationship label and a caption carrying a quote, a double quote, a tag, an
 * ampersand, a backslash, U+2028 and a script-injection probe (window.__pwn). They must arrive byte-exact
 * (the editor's caption, the relation capture's label), nothing may be parsed as markup in the sheet, and
 * the probe must never fire.
 *
 *   A. Home: Set when they woke (twins, one forgotten nap), then its sheet: Save, No they are still asleep, Forget.
 *   B. The sleep timer sheet (twins): Stop now, Stop at a different time, Keep the timer running, Save this nap, Forget.
 *   C. The feed timer sheet (twins): the same.
 *   D. A feed is running: fresh (Stop the timer and log it) and stale (Stop the timer and say when it ended),
 *      Log something else instead; then the stale correction: Save this feed, Keep the timer running (closes), Forget.
 *   E. An entry: Save changes (the right one of two), Delete entry, Keep it, Delete entry (confirm).
 *   F. Recently deleted: Restore for an entry, a photo and a note, each the right one of two.
 *   G. A Together tile: Make a keepsake, New photo together, Remove (hostile label).
 *   H. The keepsake nudge: Make a keepsake of it (hostile caption, a date and none), Done for now.
 * The clock is pinned to a fixed day and hour. Fictional babies (Wren, Ash).
 *
 *   node tools/btn_taps_check.js http://127.0.0.1:PORT
 */
'use strict';
const puppeteer = require('puppeteer-core');
const { downloadBehavior } = require('./gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:8080';
const DAY = 86400000, HOUR = 3600000, MIN = 60000;
const T0 = new Date(2026, 10, 18, 10, 10, 0).getTime();   // a Wednesday mid-month, mid-morning
// A member's words: a quote, a double quote, a tag, an entity, a backslash, U+2028, and probes that set a flag if parsed as script.
const HOSTILE = 'Nan\'s "<b>x</b>" &amp; \\   end\');window.__pwn=1;//<img src=x onerror="window.__pwn=1">';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// "about now": the page's clock was pinned to T0 at load and has run on a little since.
const nowish = (v) => typeof v === 'number' && v >= T0 && v <= T0 + 10 * MIN;

function pin(t0) {
  const R = Date, shift = t0 - R.now();
  function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
  D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
  window.Date = D;
}
// A button by its words (and the row it sits in), and where a finger would land on it. Defined before boot
// so they survive every reload.
function finder() {
  window.__find = (scope, label, nth, row) => {
    const root = document.querySelector(scope); if (!root) return null;
    let bs = [...root.querySelectorAll('button.btn-primary,button.btn-ghost')].filter((b) => b.textContent.trim() === label);
    if (row) bs = bs.filter((b) => { const r = b.closest('.log-list-item'); return r && r.textContent.includes(row); });
    return bs[nth || 0] || null;
  };
  window.__aim = (el) => {
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
    return { x, y, onTop: r.width > 0 && r.height > 0 && !!hit && (hit === el || el.contains(hit)) };
  };
}
const settings = { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, log: 1, album: 1, health: 1, welcome: 1 } };
const baby = (id, name) => ({ id, name, birth: T0 - 40 * DAY, sex: 'F', routines: [], allergies: [], doctors: [] });
const seedOf = (o) => Object.assign({
  babies: [baby('b1', 'Wren'), baby('b2', 'Ash')], activeBabyId: 'b1', events: [], illnesses: [], settings,
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, notes: [], pregnancy: null,
}, o);

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], downloadBehavior: downloadBehavior() });
  const errs = [];
  const p = await b.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.setViewport({ width: 320, height: 720, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await p.evaluateOnNewDocument(pin, T0);
  await p.evaluateOnNewDocument(finder);
  await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
  const boot = async (seed) => {
    await p.evaluate((s) => { localStorage.clear(); localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local'); }, seed);
    await p.reload({ waitUntil: 'networkidle2' });
    await p.waitForFunction(() => !document.getElementById('cubbySplash'), { timeout: 30000 });
    await sleep(500);
  };
  // A page expression's value (undefined comes back as null), and a statement run in the page.
  const val = (js) => p.evaluate((j) => { const v = eval(j); return v === undefined ? null : JSON.parse(JSON.stringify(v)); }, js);
  const run = (js) => p.evaluate((j) => { eval(j); }, js).then(() => sleep(350));

  // A finger on the button with these words (the nth, in the row holding this text), after checking it is
  // what is on top at its centre. false if there is no such button, 'covered' if something else is on top.
  const tap = async (label, o) => {
    o = o || {};
    const pt = await p.evaluate((sc, l, n, r) => { const el = window.__find(sc, l, n, r); return el ? window.__aim(el) : null; }, o.scope || '#sheet', label, o.nth || 0, o.row || null);
    if (!pt) return false;
    await p.touchscreen.tap(pt.x, pt.y);
    await sleep(400);
    return pt.onTop ? true : 'covered';
  };
  // What the sheet shows now: open or not, its title, its words, how deep its back stack is, whether the
  // member's words became markup in it, and every button with whether it fits.
  const sheet = () => p.evaluate(() => {
    const s = document.getElementById('sheet'), open = s.classList.contains('show'), sr = s.getBoundingClientRect();
    const h2 = s.querySelector('h2');
    const bs = [...s.querySelectorAll('button.btn-primary,button.btn-ghost')].map((n) => { const r = n.getBoundingClientRect(); return { t: n.textContent.trim(), fits: r.width > 0 && r.left >= sr.left - 1 && r.right <= sr.right + 1 && r.left >= -1 && r.right <= innerWidth + 1 }; });
    return { open, h2: h2 ? [...h2.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim() : null, text: s.textContent, labels: bs.map((x) => x.t), out: bs.filter((x) => !x.fits).map((x) => x.t), stack: _sheetStack.length, markup: !!s.querySelector('h2 b,h2 img,.sub b,.lli-t b') };
  });
  // The rule, for a sheet left on screen: it is this sheet, its buttons are these labels in order, and they fit.
  const rule = async (title, labels, when) => {
    const s = await sheet();
    ok(`  the sheet is "${title}" with its buttons in order (${when})`, s.open && s.h2 === title && same(s.labels, labels), { open: s.open, h2: s.h2, labels: s.labels });
    ok(`  and every button is inside the sheet and the 320px phone (${when})`, s.out.length === 0, s.out);
    return s;
  };
  const closed = async () => !(await sheet()).open;
  const homeLine = () => p.evaluate(() => { const bs = [...document.querySelectorAll('#scroll .ww-line button')]; return { labels: bs.map((n) => n.textContent.trim()), out: bs.filter((n) => { const r = n.getBoundingClientRect(); return r.width < 1 || r.left < -1 || r.right > innerWidth + 1; }).length }; });
  const noPwn = async (when) => ok(`  no script ran from a member's words (${when})`, (await val('window.__pwn')) === null, await val('window.__pwn'));
  const TIM = () => val('state.timers');
  const EV = () => val('state.events.filter(e=>!e.deleted).map(e=>({type:e.type,babyId:e.babyId,time:e.time,end:e.end,dur:e.dur,method:e.method,side:e.side}))');
  const mineGone = async (kind) => !(((await TIM()).b2 || {})[kind]);
  // The first baby's timers after a tap made for the second: exactly as they were.
  const b1Same = async (was, when) => ok(`  the first baby's timers are untouched (${when})`, same((await TIM()).b1, was.b1), { was: was.b1, now: (await TIM()).b1 });
  // "Forget this timer" ends in a confirm sheet (not under test): see that it asks, with nothing gone, and tap it through.
  const confirmForget = async (was) => {
    const c = await sheet();
    ok('  it asks first ("Forget this timer?"), nothing gone yet', c.open && c.h2 === 'Forget this timer?' && same(c.labels, ['Forget it', 'Keep it']) && same(await TIM(), was) && same(await EV(), []), { h2: c.h2, labels: c.labels });
    ok('  "Forget it" (the confirm, not under test) is tapped', (await tap('Forget it')) === true);
  };

  // Make the next image the page loads take 1.5s, so what the tap itself did (closed the sheet) is read before the editor can open.
  const slowImages = () => p.evaluate(() => { const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    Object.defineProperty(HTMLImageElement.prototype, 'src', { configurable: true, get() { return d.get.call(this); }, set(v) { const me = this; setTimeout(() => d.set.call(me, v), 1500); } }); });

  const S1 = T0 - HOUR;                                          // the first baby's timers run an hour

  try {
    // ---------------------------------------------------------------- A
    console.log('\nA. Home: the forgotten nap');
    {
      const start2 = T0 - 13 * HOUR;
      const seed = () => seedOf({ timers: { b1: { sleep: { start: S1 } }, b2: { sleep: { start: start2 } } } });
      await boot(seed()); await run('go("home")');
      const h = await homeLine();
      ok('before: one line, for Ash only (Wren has run an hour)', same(h.labels, ['Set when they woke']) && h.out === 0, h);
      ok('  and it is Ash who has been running', await p.evaluate(() => { const l = document.querySelector('#scroll .ww-line'); return !!l && l.textContent.includes('Ash has been running'); }));
      let was = await TIM();
      ok('"Set when they woke" is tapped', (await tap('Set when they woke', { scope: '#scroll' })) === true);
      const s = await rule('When did this nap end?', ['Save this nap', 'No, they are still asleep', 'Forget this timer'], 'from the home line');
      ok('  it is the overrun sheet for Ash (not the voluntary one)', s.text.includes('Ash woke') && s.text.includes('That is longer than a nap usually goes') && !s.text.includes('we will log the nap up to then'), s.text.slice(0, 200));
      ok('  the strip is an hour after the start, in the gate\'s table', (await val('logTimes.end')) === start2 + HOUR, await val('logTimes.end'));
      ok('  nothing changed yet', same(await TIM(), was) && same(await EV(), []));

      ok('"No, they are still asleep" is tapped', (await tap('No, they are still asleep')) === true);
      let t = await TIM();
      ok('  the sheet is closed', await closed());
      ok('  Ash\'s timer runs on from the same start, answered just now', !!t.b2.sleep && t.b2.sleep.start === start2 && nowish(t.b2.sleep.ack), t.b2);
      await b1Same(was, 'still asleep');
      ok('  nothing was logged, and the home line has gone', same(await EV(), []) && same((await homeLine()).labels, []), await homeLine());

      await boot(seed()); await run('go("home")');
      was = await TIM();
      ok('"Set when they woke" is tapped (fresh start)', (await tap('Set when they woke', { scope: '#scroll' })) === true);
      const strip = await val('logTimes.end');
      ok('"Save this nap" is tapped', (await tap('Save this nap')) === true);
      ok('  the sheet is closed', await closed());
      ok('  one nap for Ash, from the timer\'s start to the strip\'s time (an hour after it)', same(await EV(), [{ type: 'sleep', babyId: 'b2', time: start2, end: strip }]) && strip === start2 + HOUR, { ev: await EV(), strip });
      ok('  Ash\'s timer is gone', await mineGone('sleep'));
      await b1Same(was, 'Save this nap');

      await boot(seed()); await run('go("home")');
      was = await TIM();
      ok('"Set when they woke", then "Forget this timer"', (await tap('Set when they woke', { scope: '#scroll' })) === true && (await tap('Forget this timer')) === true);
      await confirmForget(was);
      ok('  Ash\'s timer is gone and nothing was logged', (await mineGone('sleep')) && same(await EV(), []), await EV());
      await b1Same(was, 'Forget this timer');
    }

    // ---------------------------------------------------------------- B, C
    for (const K of [
      { kind: 'sleep', h2: 'Nap timer', who: 'B. The sleep timer sheet (twins)', corr: 'When did this nap end?', save: 'Save this nap', vol: 'Tell us when Ash woke and we will log the nap up to then.',
        timers: { b1: { sleep: { start: S1 } }, b2: { sleep: { start: T0 - 2 * HOUR } } }, st2: T0 - 2 * HOUR },
      { kind: 'feed', h2: 'Nursing timer', who: 'C. The feed timer sheet (twins)', corr: 'When did this feed end?', save: 'Save this feed', vol: 'Tell us when Ash finished and we will log the feed up to then.',
        timers: { b1: { feed: { start: T0 - 20 * MIN, side: 'left' } }, b2: { feed: { start: T0 - 40 * MIN, side: 'right' } } }, st2: T0 - 40 * MIN },
    ]) {
      console.log('\n' + K.who);
      const seed = () => seedOf({ timers: K.timers });
      const LAB = ['Stop now', 'Stop at a different time', 'Forget this timer'];
      const open = async () => { await boot(seed()); await run(`openTimerControl("${K.kind}","b2")`); };
      await open();
      let s = await rule(K.h2, LAB, 'as it opens');
      ok('  it names Ash, the baby it was opened for', s.text.includes('Ash’s timer, running'), s.text.slice(0, 120));
      let was = await TIM();

      ok('"Stop now" is tapped', (await tap('Stop now')) === true);
      ok('  the sheet is closed, and no back step is left behind', (await closed()) && (await val('_sheetStack.length')) === 0);
      let ev = await EV();
      const dur = ev[0] && (K.kind === 'sleep' ? ev[0].end - ev[0].time : ev[0].dur);
      ok(`  one ${K.kind} for Ash, from the timer's start${K.kind === 'feed' ? ', on the right side' : ''}`, ev.length === 1 && ev[0].type === K.kind && ev[0].babyId === 'b2' && ev[0].time === K.st2 && (K.kind === 'sleep' ? nowish(ev[0].end) : (ev[0].method === 'breast' && ev[0].side === 'right')), ev);
      ok('  and it ran to now (the second baby\'s length, not the first\'s)', K.kind === 'sleep' ? dur >= 2 * HOUR && dur <= 2 * HOUR + 10 * MIN : dur >= 40 * MIN && dur <= 50 * MIN, dur);
      ok('  Ash\'s timer is gone', await mineGone(K.kind));
      await b1Same(was, 'Stop now');

      await open(); was = await TIM();
      ok('"Stop at a different time" is tapped', (await tap('Stop at a different time')) === true);
      s = await rule(K.corr, [K.save, 'Keep the timer running', 'Forget this timer'], 'the voluntary sheet');
      ok('  the voluntary words, for Ash', s.text.includes(K.vol), s.text.slice(0, 240));
      ok('  the strip starts at about now (a choice, not a guess), and nothing changed', nowish(await val('logTimes.end')) && same(await TIM(), was) && same(await EV(), []), await val('logTimes.end'));

      ok('"Keep the timer running" is tapped (a voluntary visit goes back)', (await tap('Keep the timer running')) === true);
      s = await rule(K.h2, LAB, 'back at the timer');
      ok('  still Ash\'s timer, nothing changed', s.text.includes('Ash’s timer, running') && same(await TIM(), was) && same(await EV(), []));

      ok('"Stop at a different time" is tapped again', (await tap('Stop at a different time')) === true);
      const strip = await val('logTimes.end');
      ok(`"${K.save}" is tapped`, (await tap(K.save)) === true);
      ok('  the sheet is closed', await closed());
      ev = await EV();
      const endsAtStrip = K.kind === 'sleep' ? ev[0] && ev[0].end === strip : ev[0] && ev[0].dur === strip - K.st2;
      ok(`  one ${K.kind} for Ash ending at the strip's time`, ev.length === 1 && ev[0].babyId === 'b2' && ev[0].type === K.kind && ev[0].time === K.st2 && !!endsAtStrip && nowish(strip), { ev, strip });
      ok('  Ash\'s timer is gone', await mineGone(K.kind));
      await b1Same(was, K.save);

      await open(); was = await TIM();
      ok('"Forget this timer" is tapped', (await tap('Forget this timer')) === true);
      await confirmForget(was);
      ok('  Ash\'s timer is gone and nothing was logged', (await mineGone(K.kind)) && same(await EV(), []), await EV());
      await b1Same(was, 'Forget this timer');

      await open(); was = await TIM();
      ok('"Stop at a different time", then "Forget this timer" on that sheet', (await tap('Stop at a different time')) === true && (await tap('Forget this timer')) === true);
      await confirmForget(was);
      ok('  Ash\'s timer is gone and nothing was logged', (await mineGone(K.kind)) && same(await EV(), []), await EV());
      await b1Same(was, 'Forget this timer, voluntary');
    }

    // ---------------------------------------------------------------- D
    console.log('\nD. A feed is running');
    {
      const FEEDS = (ago) => ({ b1: { feed: { start: T0 - 10 * MIN, side: 'left' } }, b2: { feed: { start: T0 - ago, side: 'right' } } });
      const open = async (ago) => { await boot(seedOf({ timers: FEEDS(ago) })); await run('openFeedRunning("b2")'); };
      const FRESH = ['Stop the timer and log it', 'Log something else instead'], STALE = ['Stop the timer and say when it ended', 'Log something else instead'];
      await open(30 * MIN);
      let s = await rule('A feed is running', FRESH, 'fresh timer');
      ok('  it is Ash\'s timer (Right side, started)', s.text.includes('Right side, started'), s.text.slice(0, 160));
      let was = await TIM();
      ok('"Stop the timer and log it" is tapped', (await tap('Stop the timer and log it')) === true);
      ok('  the sheet is closed, no back step left', (await closed()) && (await val('_sheetStack.length')) === 0);
      let ev = await EV();
      ok('  one feed for Ash, from the timer\'s start, about thirty minutes, on the right', ev.length === 1 && ev[0].babyId === 'b2' && ev[0].type === 'feed' && ev[0].time === T0 - 30 * MIN && ev[0].side === 'right' && ev[0].dur >= 30 * MIN && ev[0].dur <= 40 * MIN, ev);
      ok('  Ash\'s timer is gone', await mineGone('feed'));
      await b1Same(was, 'fresh stop');

      await open(30 * MIN); was = await TIM();
      ok('"Log something else instead" is tapped', (await tap('Log something else instead')) === true);
      s = await sheet();
      ok('  the feed sheet opens, and the timers keep running with nothing logged', s.open && s.h2 === 'Feed' && same(await TIM(), was) && same(await EV(), []), { h2: s.h2 });

      await open(5 * HOUR);
      await rule('A feed is running', STALE, 'stale timer');
      was = await TIM();
      ok('"Stop the timer and say when it ended" is tapped', (await tap('Stop the timer and say when it ended')) === true);
      s = await rule('When did this feed end?', ['Save this feed', 'Keep the timer running', 'Forget this timer'], 'the overrun sheet');
      ok('  it is the overrun sheet for Ash, with no back step (the question was closed first)', s.text.includes('Ash\'s timer has been running') && s.text.includes('That is longer than a feed usually goes') && s.stack === 0, { stack: s.stack, text: s.text.slice(0, 160) });
      ok('  nothing changed yet', same(await TIM(), was) && same(await EV(), []));
      ok('  the strip is half an hour after the start, in the gate\'s table', (await val('logTimes.end')) === T0 - 5 * HOUR + 30 * MIN, await val('logTimes.end'));

      ok('"Save this feed" is tapped', (await tap('Save this feed')) === true);
      ev = await EV();
      ok('  the sheet is closed, one feed for Ash of thirty minutes', (await closed()) && ev.length === 1 && ev[0].babyId === 'b2' && ev[0].time === T0 - 5 * HOUR && ev[0].dur === 30 * MIN && ev[0].side === 'right', ev);
      ok('  Ash\'s timer is gone', await mineGone('feed'));
      await b1Same(was, 'Save this feed');

      await open(5 * HOUR); was = await TIM();
      ok('stale: "Stop the timer and say when it ended", then "Keep the timer running"', (await tap('Stop the timer and say when it ended')) === true && (await tap('Keep the timer running')) === true);
      ok('  the sheet is closed (not a trip back to a sheet that is gone), timers running, nothing logged', (await closed()) && same(await TIM(), was) && same(await EV(), []));

      await open(5 * HOUR); was = await TIM();
      ok('stale: "Stop the timer and say when it ended", then "Forget this timer"', (await tap('Stop the timer and say when it ended')) === true && (await tap('Forget this timer')) === true);
      await confirmForget(was);
      ok('  Ash\'s timer is gone and nothing was logged', (await mineGone('feed')) && same(await EV(), []));
      await b1Same(was, 'Forget this timer, stale');
    }

    // ---------------------------------------------------------------- E
    console.log('\nE. An entry: save, delete');
    {
      const pump = (id, amount, h) => ({ id, babyId: 'b1', type: 'pump', time: T0 - h * HOUR, amount, unit: 'ml', side: 'left' });
      const seed = () => seedOf({ events: [pump('e1', 80, 3), pump('e2', 100, 2)] });
      const E = () => val('state.events.map(e=>({id:e.id,amount:e.amount,time:e.time,deleted:!!e.deleted,hist:(e.history||[]).length}))');
      const PLAIN = [{ id: 'e1', amount: 80, time: T0 - 3 * HOUR, deleted: false, hist: 0 }, { id: 'e2', amount: 100, time: T0 - 2 * HOUR, deleted: false, hist: 0 }];
      await boot(seed()); await run('openEdit("e2")');
      // The title is written here, not read from the app's own eventTitle: a pump entry's sheet says Pumped.
      await rule('Pumped', ['Save changes', 'Delete entry'], 'the edit sheet');
      await p.evaluate(() => { document.getElementById('eAmt').value = '125'; });
      ok('before: the entries hold 80 and 100, nothing deleted', same(await E(), PLAIN), await E());
      ok('"Save changes" is tapped', (await tap('Save changes')) === true);
      ok('  the sheet is closed', await closed());
      ok('  the second entry holds 125 (what was typed), the first is untouched, the time did not move',
        same(await E(), [PLAIN[0], { id: 'e2', amount: 125, time: T0 - 2 * HOUR, deleted: false, hist: 1 }]), await E());

      await boot(seed()); await run('openEdit("e2")');
      ok('"Delete entry" (the edit sheet\'s) is tapped', (await tap('Delete entry')) === true);
      await rule('Delete this entry?', ['Delete entry', 'Keep it'], 'the confirm');
      ok('  nothing is deleted yet', same(await E(), PLAIN), await E());
      ok('"Keep it" is tapped', (await tap('Keep it')) === true);
      ok('  the sheet is closed and the entry is intact', (await closed()) && same(await E(), PLAIN), await E());

      await run('openEdit("e2")');
      ok('"Delete entry", then the confirm\'s "Delete entry"', (await tap('Delete entry')) === true && (await tap('Delete entry')) === true);
      ok('  the sheet is closed, the second entry is deleted and the first is not', (await closed()) && same((await E()).map((e) => e.deleted), [false, true]), await E());
      ok('  it is in recently deleted, by me', same(await val('babyDeletedEvents().map(e=>[e.id,e.deletedBy])'), [['e2', 'local']]), await val('babyDeletedEvents().map(e=>[e.id,e.deletedBy])'));
    }

    // ---------------------------------------------------------------- F
    console.log('\nF. Recently deleted: Restore');
    {
      const pump = (id, amount, h, dAt) => ({ id, babyId: 'b1', type: id === 'e1' ? 'pump' : 'diaper', kind: 'wet', time: T0 - h * HOUR, amount, unit: 'ml', side: 'left', deleted: true, deletedBy: 'local', deletedAt: dAt });
      const ph = (id, cap, dAt) => ({ id, babyId: 'b1', photoId: 'pid_' + id, caption: cap, createdAt: T0 - 2 * DAY, deleted: true, deletedBy: 'local', deletedAt: dAt });
      const nt = (id, text, dAt) => ({ id, text, createdBy: 'local', at: T0 - 2 * DAY, audience: 'all', deleted: true, deletedAt: dAt });
      await boot(seedOf({
        events: [pump('e1', 80, 3, T0 - 3 * HOUR), pump('e2', 100, 2, T0 - 2 * HOUR)],
        photos: [ph('p1', 'Older photo', T0 - 3 * HOUR), ph('p2', 'Newer photo', T0 - 2 * HOUR)],
        notes: [nt('n1', 'Older note', T0 - 3 * HOUR), nt('n2', 'Newer note', T0 - 2 * HOUR)],
      }));
      // The one stub: LL.restoreNote asks Firestore. A recorder that does what the real one does to the local note.
      await p.evaluate(() => { window.__realRestore = window.LL.restoreNote; window.__rec = [];
        window.LL.restoreNote = async (id) => { window.__rec.push(id); const n = state.notes.find((x) => String(x.id) === String(id)); if (!n) return false; delete n.deleted; delete n.deletedAt; return true; }; });
      await run('openTrash()');
      const R = () => val('[state.events.map(e=>!!e.deleted),state.photos.map(x=>!!x.deleted),state.notes.map(x=>!!x.deleted)]');
      await rule('Recently deleted', Array(6).fill('Restore'), 'six rows');
      ok('before: everything is deleted', same(await R(), [[true, true], [true, true], [true, true]]), await R());
      // The two entries are told apart by what their titles say (a pump and a nappy).
      const t1 = await val('eventTitle(state.events.find(e=>e.id==="e1"))'), t2 = await val('eventTitle(state.events.find(e=>e.id==="e2"))');
      ok('  the two entries read differently (a pump, a nappy)', t1 !== t2 && /pump/i.test(t1) && !/pump/i.test(t2), [t1, t2]);
      ok('"Restore" for the older entry is tapped', (await tap('Restore', { row: t1 })) === true);
      ok('  that entry is back, the other is still deleted, photos and notes untouched', same(await R(), [[false, true], [true, true], [true, true]]), await R());
      await rule('Recently deleted', Array(5).fill('Restore'), 'five rows, the sheet redrawn');
      ok('"Restore" for the older photo is tapped', (await tap('Restore', { row: 'Older photo' })) === true);
      ok('  that photo is back, the other is still deleted, the rest as they were', same(await R(), [[false, true], [false, true], [true, true]]), await R());
      await rule('Recently deleted', Array(4).fill('Restore'), 'four rows');
      ok('"Restore" for the older note is tapped', (await tap('Restore', { row: 'Older note' })) === true);
      ok('  LL.restoreNote was asked for that note and only that note, and the other is still deleted', same(await val('window.__rec'), ['n1']) && same(await R(), [[false, true], [false, true], [false, true]]), { rec: await val('window.__rec'), r: await R() });
      await rule('Recently deleted', Array(3).fill('Restore'), 'three rows');
      ok('"Restore" for the newer entry, photo and note are tapped', (await tap('Restore', { row: t2 })) === true && (await tap('Restore', { row: 'Newer photo' })) === true && (await tap('Restore', { row: 'Newer note' })) === true);
      ok('  everything is back, and the note call was for n2 this time', same(await R(), [[false, false], [false, false], [false, false]]) && same(await val('window.__rec'), ['n1', 'n2']), { r: await R(), rec: await val('window.__rec') });
      await rule('Recently deleted', [], 'nothing left');
      await p.evaluate(() => { window.LL.restoreNote = window.__realRestore; });

      /* Who may restore. An entry someone else logged comes back only for its logger or an owner (canEditEvent);
         a photo comes back for anyone in the circle. "No Restore on their row" is an absence, so the same finder
         must find Restore on my own row in the same sheet, and their row itself must be listed. Titles and row
         order are written here: the newest deletion first. */
      const mine = { id: 'e5', babyId: 'b1', type: 'pump', time: T0 - 3 * HOUR, amount: 60, unit: 'ml', side: 'left', authorId: 'local', deleted: true, deletedBy: 'local', deletedAt: T0 - 3 * HOUR };
      const theirs = { id: 'e6', babyId: 'b1', type: 'diaper', kind: 'dirty', time: T0 - 2 * HOUR, authorId: 'u2', deleted: true, deletedBy: 'u2', deletedAt: T0 - 2 * HOUR };
      const theirPhoto = { id: 'p6', babyId: 'b1', photoId: 'pid_p6', caption: 'Their photo', createdAt: T0 - 2 * DAY, deleted: true, deletedBy: 'u2', deletedAt: T0 - HOUR };
      const asRole = async (role) => { await boot(seedOf({ events: [mine, theirs], photos: [theirPhoto] })); await run(`window.LL=window.LL||{};window.LL.role=${JSON.stringify(role)};openTrash()`); };
      const where = () => p.evaluate(() => ({
        rows: [...document.querySelectorAll('#sheet .log-list-item .lli-t')].map((t) => t.textContent),
        mine: !!window.__find('#sheet', 'Restore', 0, 'Pumped'), theirs: !!window.__find('#sheet', 'Restore', 0, 'Nappy · dirty'), photo: !!window.__find('#sheet', 'Restore', 0, 'Their photo') }));
      const D = () => val('[state.events.map(e=>[e.id,!!e.deleted]),state.photos.map(x=>[x.id,!!x.deleted])]');
      await asRole('member');
      let w = await where();
      ok('a member: the entry someone else logged is listed, and has no Restore', same(w.rows, ['Nappy · dirty', 'Pumped', 'Their photo']) && w.theirs === false, w);
      ok('  and the same finder does find Restore on my own entry and on the photo they deleted', w.mine === true && w.photo === true, w);
      await rule('Recently deleted', ['Restore', 'Restore'], 'a member, one entry not theirs to restore');
      ok('"Restore" for the photo someone else deleted is tapped, as a member', (await tap('Restore', { row: 'Their photo' })) === true);
      ok('  the photo is back; both entries are still deleted', same(await D(), [[['e5', true], ['e6', true]], [['p6', false]]]), await D());
      ok('"Restore" for my own entry is tapped, as a member', (await tap('Restore', { row: 'Pumped' })) === true);
      ok('  mine is back, theirs is still deleted', same(await D(), [[['e5', false], ['e6', true]], [['p6', false]]]), await D());
      await asRole('owner');
      w = await where();
      ok('an owner: the same entry has a Restore', same(w.rows, ['Nappy · dirty', 'Pumped', 'Their photo']) && w.theirs === true && w.mine === true && w.photo === true, w);
      ok('"Restore" for the entry someone else logged is tapped, as an owner', (await tap('Restore', { row: 'Nappy · dirty' })) === true);
      ok('  theirs is back, mine and the photo are still deleted', same(await D(), [[['e5', true], ['e6', false]], [['p6', true]]]), await D());
      await run('window.LL.role=undefined');
    }

    // ---------------------------------------------------------------- G
    console.log('\nG. A Together tile');
    {
      const rel = (id, relation, label, pid, at) => ({ id, relation, label, photoId: pid, at });
      const seed = () => seedOf({ journey: { rel: { b1: [rel('r1', 'nana', HOSTILE, 'pidA', T0 - DAY), rel('r2', 'uid:abc', 'Auntie', 'pidB', T0 - 2 * DAY)] } } });
      const open = async (id) => { await boot(seed()); await run(`PhotoStore.map.pidA=${JSON.stringify(PNG)};PhotoStore.map.pidB=${JSON.stringify(PNG)};openRelView(${JSON.stringify(id)})`); };
      const LAB = ['✨ Make a keepsake', 'New photo together', 'Remove'];
      await open('r1');
      let s = await rule('With ' + HOSTILE, LAB, 'as it opens');
      ok('  the label is words in the heading, not markup', !s.markup && (await val('window.__pwn')) === null, s.markup);
      ok('before: no editor open, no capture started', (await val('photoEditor')) === null && (await val('relDraft')) === null);
      await slowImages();
      ok('"✨ Make a keepsake" is tapped', (await tap('✨ Make a keepsake')) === true);
      ok('  the sheet was closed by the tap itself, before the photo had loaded and the editor opened', (await closed()) && (await val('photoEditor')) === null && (await val('_sheetStack.length')) === 0);
      await p.waitForFunction(() => photoEditor !== null, { timeout: 8000 }).catch(() => {});
      ok('  the sheet is closed, no back step left', (await closed()) && (await val('_sheetStack.length')) === 0);
      ok('  the editor is open with the caption "With " and the label, byte for byte', (await val('photoEditor&&photoEditor.captionText')) === 'With ' + HOSTILE, await val('photoEditor&&photoEditor.captionText'));
      ok('  and its date is the moment\'s, not now', (await val('logTimes.when')) === T0 - DAY, await val('logTimes.when'));
      await noPwn('Make a keepsake');

      await open('r1');
      ok('"New photo together" is tapped', (await tap('New photo together')) === true);
      ok('  the capture holds the relation, the label byte for byte, and the pending id', same(await val('relDraft'), { relation: 'nana', label: HOSTILE, pendingId: 'r1', photoData: null }), await val('relDraft'));
      s = await rule('A photo with ' + HOSTILE, ['Choose a photo', 'Save'], 'the capture');
      ok('  the label is words in the heading, not markup', !s.markup);
      await noPwn('New photo together');

      await open('r2');
      ok('"New photo together" is tapped on the second tile', (await tap('New photo together')) === true);
      ok('  the capture is for the second one (a circle member, "Auntie", r2)', same(await val('relDraft'), { relation: 'uid:abc', label: 'Auntie', pendingId: 'r2', photoData: null }), await val('relDraft'));

      await open('r2');
      ok('"Remove" is tapped on the second tile', (await tap('Remove')) === true);
      ok('  the sheet is closed, and only that moment is gone', (await closed()) && same(await val('journeyRel("b1").map(r=>r.id)'), ['r1']), await val('journeyRel("b1").map(r=>r.id)'));
      await open('r1');
      ok('"Remove" is tapped on the first tile', (await tap('Remove')) === true);
      ok('  the sheet is closed, and that one is gone', (await closed()) && same(await val('journeyRel("b1").map(r=>r.id)'), ['r2']), await val('journeyRel("b1").map(r=>r.id)'));
      await noPwn('Remove');
    }

    // ---------------------------------------------------------------- H
    console.log('\nH. The keepsake nudge');
    {
      const open = async (cap, date) => { await boot(seedOf()); await run(`PhotoStore.map.pidA=${JSON.stringify(PNG)};openKeepsakeNudge(${JSON.stringify(cap)},"pidA",${JSON.stringify(date)})`); };
      const LAB = ['✨ Make a keepsake of it', 'Done for now'];
      await open(HOSTILE, '2026-11-01');
      await rule('Saved 🤍', LAB, 'as it opens');
      ok('before: no editor open', (await val('photoEditor')) === null);
      await slowImages();
      ok('"✨ Make a keepsake of it" is tapped', (await tap('✨ Make a keepsake of it')) === true);
      ok('  the sheet was closed by the tap itself, before the photo had loaded and the editor opened', (await closed()) && (await val('photoEditor')) === null && (await val('_sheetStack.length')) === 0);
      await p.waitForFunction(() => photoEditor !== null, { timeout: 8000 }).catch(() => {});
      ok('  the sheet is closed, no back step left', (await closed()) && (await val('_sheetStack.length')) === 0);
      ok('  the editor holds the caption byte for byte', (await val('photoEditor&&photoEditor.captionText')) === HOSTILE, await val('photoEditor&&photoEditor.captionText'));
      ok('  and the date she gave (1 Nov, 8am)', (await val('logTimes.when')) === new Date(2026, 10, 1, 8, 0, 0).getTime(), await val('logTimes.when'));
      await noPwn('keepsake of it');

      await open('A plain caption', '');
      ok('"✨ Make a keepsake of it" is tapped (no date)', (await tap('✨ Make a keepsake of it')) === true);
      await p.waitForFunction(() => photoEditor !== null, { timeout: 8000 }).catch(() => {});
      ok('  the editor holds the caption, and the date is now (none was given)', (await val('photoEditor&&photoEditor.captionText')) === 'A plain caption' && nowish(await val('logTimes.when')), { c: await val('photoEditor&&photoEditor.captionText'), w: await val('logTimes.when') });

      await open(HOSTILE, '2026-11-01');
      ok('"Done for now" is tapped', (await tap('Done for now')) === true);
      ok('  the sheet is closed and no editor opened', (await closed()) && (await val('photoEditor')) === null);
    }
    ok('no page error', errs.length === 0, errs);
  } finally { await b.close(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(fail ? 'BTN-TAPS: FAIL' : 'BTN-TAPS: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
