#!/usr/bin/env node
/* The head of every sheet (sheetHead draws it; this holds what a parent sees and what the sheet then does).
 *
 * Until 6 Dec 2026 145 sheets (counted on the base tree, 60daca24: 145 hand-written `<h2>..</h2><div class="sub">`
 * pairs, and 150 openSheet calls that open on an <h2>) were drawn by hand,
 * and the places that read a title back disagreed on what words it was. openSheet compared the NEW sheet's
 * title (the html string, tags dropped, entities left as written) with the OPEN sheet's title (the DOM's text
 * nodes, entities already turned into characters). "O&#39;Neil's day" and "Due date &amp; schedule" read
 * differently to the two sides, so a same-sheet redraw pushed a phantom back step; and normLabel turned
 * &#39; into "&39", so a heading's info dot could vanish. sheetHead escapes every title, so both readers had
 * to read words first (htmlText in index.html, entityText in teach-ui.js). A static gate can prove a title is
 * drawn by the component; only the real page proves the words, the escaping, the back step and the dot.
 *
 *   1. Each of the 24 migrated sheets is opened the way a parent reaches it (a finger tap where there is a
 *      door, a call where there is none), and its heading and the line under it are read as WORDS (the h2's
 *      text nodes only, because the teaching layer adds an info dot inside the h2) against a table written
 *      here. A member's words (a baby named O'Neil & <b>Co</b>, a relationship label with quotes, a tag,
 *      U+2028 and a script probe) must arrive byte for byte, once escaped, never as markup, and window.__pwn
 *      must never fire. "No markup was found" can only report an absence, so the same matcher is first run
 *      on a staged heading that does hold markup and must find it.
 *   2. Same-title redraw: with an apostrophe or an ampersand in the title the sheet is redrawn in place (the
 *      back stack does not grow, no back button appears), a forward step shows a back button that returns to
 *      it, and re-opening the parent from the child pops to it. The same on a plain title is the companion.
 *   3. The info dot: the sheets whose title the teaching table knows carry .lg-i in the h2, the others carry
 *      none (Delete this entry? is the companion), and a heading written with an entity ("Baby&#39;s profile")
 *      finds the row its plain spelling finds.
 *   4. A log's photo sheet and that log's edit sheet share one title (eventTitle) and are two sheets. A sheet is
 *      known by its key when its caller gives one (photo:ID, edit:ID), else by its title. "Edit this log" must
 *      be a forward step with a back button that returns to the photo (twice over, so a back that forgets the
 *      key is caught), a redraw of either must not push a step, and opening the photo from the edit sheet pops.
 *      The identity rules, each with its companion, are stated as depths (4b): keyed and unkeyed never match,
 *      an ancestor is found by id, two logs with one title are two sheets, and two sheets with no heading and no key
 *      are two. Removing a photo from an edit sheet reached through that photo leaves no photo sheet behind it (4c).
 *   5. A relation label holding "$'", "$&" or a backquote (a member wrote it) must not draw the heading twice
 *      (the dot is built by a replacement; a replacement STRING reads those as patterns).
 * Expectations are tables and literals written here, never read back from the app's own strings. The clock is
 * pinned to a day and an hour. Fictional babies (Wren, Ash) and one hostile name.
 *
 *   node tools/sheethead_taps_check.js http://127.0.0.1:PORT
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
const NAME = 'O\'Neil & <b>Co</b>';                       // a baby's name
const SIDE = 'o\'neil & <b>co</b>';                        // a timer's side as an older build could have saved it
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function pin(t0) {
  const R = Date, shift = t0 - R.now();
  function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
  D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
  window.Date = D;
}
// Defined before boot so they survive every reload: where a finger would land on an element, and the one
// matcher that says whether member text became markup inside a heading or a line (staged and found below).
function helpers() {
  window.__aim = (el) => {
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
    return { x, y, onTop: r.width > 0 && r.height > 0 && !!hit && (hit === el || el.contains(hit)) };
  };
  // Markup the member's words made: any element in the h2 other than the info dot, any element in the .sub,
  // a <b> reading x or Co anywhere in the sheet, or an <img> carrying the probe's onerror.
  window.__markup = (root) => {
    const h2 = root.querySelector('h2'), sub = root.querySelector('h2 + .sub');
    const inH2 = h2 ? [...h2.children].filter((c) => !c.classList.contains('lg-i')).length : 0;
    const inSub = sub ? sub.children.length : 0;
    const bs = [...root.querySelectorAll('b')].filter((b) => /^(x|Co)$/.test(b.textContent)).length;
    const imgs = root.querySelectorAll('img[onerror]').length;
    return inH2 + inSub + bs + imgs;
  };
}
const settings = { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, log: 1, album: 1, health: 1, welcome: 1 } };
const baby = (id, name) => ({ id, name, birth: T0 - 40 * DAY, sex: 'F', routines: [], allergies: [], doctors: [] });
const seedOf = (o) => Object.assign({
  babies: [baby('b1', 'Wren'), baby('b2', 'Ash')], activeBabyId: 'b1', events: [], illnesses: [], settings,
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, notes: [], pregnancy: null,
}, o);
const hostileBabies = () => [baby('b1', NAME), baby('b2', 'Ash')];
const pump = (id, h) => ({ id, babyId: 'b1', type: 'pump', time: T0 - h * HOUR - 10 * MIN, amount: 80, unit: 'ml', side: 'left' });
const PREG = { id: 'p1', ownerUid: 'local', stage: 'expecting', dueDate: T0 + 100 * DAY, lmp: T0 - 180 * DAY, country: 'in' };

// ---------------------------------------------------------------------------------------------- the table
// One row per sheet reached. open: a call (or a door: a function that taps). h2 and sub are WORDS (sub null =
// no line under the heading). dot: whether the teaching table knows this heading (read from app/teach-data.js
// labels and aka by hand: Feed, Sleep, Nappy, Pump, More logs, Past feed, Finished nap, Already napping, Recently
// deleted, Nap timer and Nursing timer (label, aka), A feed is running, "when did this feed/nap end" (aka),
// "a photo with" (aka), Delete my account, Delete data; "Fix an entry" is the entry sheet's row, not its heading).
// "Due date & schedule" has NO dot: its row is spelled "Due date and schedule", and it was so before.
const SCENES = [
  { id: 1, fn: 'openMoreLogs', seed: () => seedOf({ babies: [Object.assign(baby('b1', 'Wren'), { birth: T0 - 600 * DAY })] }),
    door: { tap: '[onclick*="openMoreLogs"]', pre: 'go("home")' }, open: 'openMoreLogs()',
    h2: 'More logs', sub: 'The early-days logs, whenever you need them.', dot: true },
  { id: 2, fn: 'openTimerControl (sleep, twins)', seed: () => seedOf({ babies: hostileBabies(), timers: { b1: { sleep: { start: T0 - 2 * HOUR } } } }),
    open: 'openTimerControl("sleep","b1")', h2: 'Nap timer',
    sub: NAME + '’s timer, running 2h. You can move the start, stop it at the right time, or forget it.', dot: true, hostile: true },
  { id: 2, fn: 'openTimerControl (feed, twins)', seed: () => seedOf({ babies: hostileBabies(), timers: { b1: { feed: { start: T0 - 40 * MIN, side: 'left' } } } }),
    open: 'openTimerControl("feed","b1")', h2: 'Nursing timer',
    sub: NAME + '’s timer, running 40m. You can move the start, stop it at the right time, or forget it.', dot: true, hostile: true },
  { id: 3, fn: 'renderFeedSheet', seed: () => seedOf(), open: 'openFeed()', h2: 'Feed', sub: 'How are they feeding right now?', dot: true },
  { id: 4, fn: 'openFeedRunning', seed: () => seedOf({ babies: hostileBabies(), timers: { b1: { feed: { start: T0 - 30 * MIN, side: SIDE } } } }),
    open: 'openFeedRunning("b1")', h2: 'A feed is running', sub: 'O\'Neil & <B>Co</B> side, started 9:40 AM, 30m so far.', dot: true, hostile: true },
  { id: 4, fn: 'openFeedRunning (plain)', seed: () => seedOf({ timers: { b1: { feed: { start: T0 - 30 * MIN, side: 'right' } } } }),
    open: 'openFeedRunning("b1")', h2: 'A feed is running', sub: 'Right side, started 9:40 AM, 30m so far.', dot: true },
  { id: 5, fn: 'openFeedCorrect', seed: () => seedOf({ babies: hostileBabies(), timers: { b1: { feed: { start: T0 - 40 * MIN, side: 'left' } } } }),
    open: 'openFeedCorrect("b1",1)', h2: 'When did this feed end?', sub: NAME + '\'s timer started at 9:30 AM and has been running 40m. Tell us when ' + NAME + ' finished and we will log the feed up to then.', subs: 1, dot: true, hostile: true },
  { id: 6, fn: 'openPastFeed', seed: () => seedOf(), door: { open: 'openFeed()', tap: 'button[onclick="openPastFeed()"]' }, open: 'openPastFeed()',
    h2: 'Past feed', sub: 'When did it happen, and how long?', dot: true },
  { id: 7, fn: 'renderSleepSheet', seed: () => seedOf(), open: 'openSleep()', h2: 'Sleep', sub: 'Is the nap happening now, or did it already finish?', dot: true },
  { id: 8, fn: 'openSleepOngoing', seed: () => seedOf(), door: { open: 'openSleep()', tap: '.opt[onclick="openSleepOngoing()"]' }, open: 'openSleepOngoing()',
    h2: 'Already napping', sub: 'When did they fall asleep? We\'ll keep a live timer running until they wake.', dot: true },
  { id: 9, fn: 'openSleepCorrect', seed: () => seedOf({ babies: hostileBabies(), timers: { b1: { sleep: { start: T0 - 2 * HOUR } } } }),
    open: 'openSleepCorrect("b1",1)', h2: 'When did this nap end?', sub: 'The timer started at 8:10 AM and has been running 2h. Tell us when ' + NAME + ' woke and we will log the nap up to then.', subs: 1, dot: true, hostile: true },
  { id: 10, fn: 'openPastSleep', seed: () => seedOf(), door: { open: 'openSleep()', tap: 'button[onclick="openPastSleep(true)"]' }, open: 'openPastSleep(true)',
    h2: 'Finished nap', sub: 'When did they fall asleep and wake up?', dot: true },
  { id: 11, fn: 'renderDiaperSheet', seed: () => seedOf(), open: 'openDiaper()', h2: 'Nappy', sub: 'Tap to log. Change the time below if it wasn\'t just now.', dot: true },
  { id: 12, fn: 'renderPumpSheet', seed: () => seedOf(), open: 'openPump()', h2: 'Pump', sub: 'Log expressed milk.', dot: true },
  { id: 13, fn: 'openEdit (a note with a hostile title, a hostile logger)', seed: () => seedOf({ events: [{ id: 'n1', babyId: 'b1', type: 'note', title: HOSTILE, notes: 'hi', time: T0 - 70 * MIN, authorId: 'u2' }] }),
    pre: `window.LL=window.LL||{};window.LL.memberInfo={u2:{relationship:${JSON.stringify(HOSTILE)}}};window.LL.role='owner'`,
    open: 'openEdit("n1")', h2: HOSTILE, sub: 'Today at 9:00 AM · logged by ' + HOSTILE, dot: false, hostile: true },
  { id: 13, fn: 'openEdit (a pump)', seed: () => seedOf({ events: [pump('e1', 1)] }), open: 'openEdit("e1")', h2: 'Pumped', sub: 'Today at 9:00 AM', dot: false },
  { id: 14, fn: 'deleteEvent', seed: () => seedOf({ events: [pump('e1', 1)] }), door: { open: 'openEdit("e1")', tap: 'Delete entry' }, open: 'deleteEvent("e1")',
    h2: 'Delete this entry?', sub: 'It moves to recently deleted, where you can bring it back for 30 days. The original logger and time stay on the record.', dot: false },
  { id: 15, fn: 'openTrash', seed: () => seedOf(), open: 'openTrash()', h2: 'Recently deleted',
    sub: 'Anything here can be brought back with a tap. After 30 days, Cubby clears it for good.', dot: true },
  { id: 16, fn: 'openFirstLogStep', seed: () => seedOf({ babies: hostileBabies() }), open: 'openFirstLogStep()', h2: 'What just happened?',
    sub: 'Log the last thing ' + NAME + ' did. It takes two taps, and it starts the day everyone sees.', dot: false, hostile: true },
  { id: 17, fn: 'renderRelCapture', seed: () => seedOf(), open: `openRelCapture("nana",${JSON.stringify(HOSTILE)},null)`,
    h2: 'A photo with ' + HOSTILE, sub: 'A moment together, for the journey', dot: true, hostile: true },
  // A member-written label with a replacement pattern in it. Exactly one h2 and one dot, whatever the label reads.
  { id: 17, fn: "renderRelCapture (label with $' )", seed: () => seedOf(), open: `openRelCapture("nana",${JSON.stringify("Nana $' x")},null)`,
    h2: "A photo with Nana $' x", sub: 'A moment together, for the journey', dot: true, one: true },
  { id: 17, fn: 'renderRelCapture (label with $& )', seed: () => seedOf(), open: `openRelCapture("nana",${JSON.stringify('Nana $& x')},null)`,
    h2: 'A photo with Nana $& x', sub: 'A moment together, for the journey', dot: true, one: true },
  { id: 17, fn: 'renderRelCapture (label with $` )', seed: () => seedOf(), open: `openRelCapture("nana",${JSON.stringify('Nana $` x')},null)`,
    h2: 'A photo with Nana $` x', sub: 'A moment together, for the journey', dot: true, one: true },
  { id: 18, fn: 'openRelView', seed: () => seedOf({ journey: { rel: { b1: [{ id: 'r1', relation: 'nana', label: HOSTILE, photoId: 'pidA', at: T0 - DAY }] } } }),
    pre: `PhotoStore.map.pidA=${JSON.stringify(PNG)}`, open: 'openRelView("r1")', h2: 'With ' + HOSTILE, sub: 'Nov 17, 2026', dot: false, hostile: true },
  { id: 19, fn: 'openDeleteAccount', seed: () => seedOf(), door: { open: 'openDataSheet()', tap: '[data-act="openDeleteAccount"]' }, open: 'openDeleteAccount()',
    h2: 'Delete my account', sub: 'This is yours to do. Nobody else needs to agree.', dot: true },
  { id: 20, fn: 'confirmLogout', seed: () => seedOf(), door: { open: 'openSettings()', tap: '[data-act="confirmLogout"]' }, open: 'confirmLogout()',
    h2: 'Log out?', sub: 'Your data stays safely synced. Sign back in anytime, with the same method you used, to pick up right where you left off.', dot: false },
  { id: 21, fn: 'openDeleteRequest', seed: () => seedOf(), door: { open: 'openDataSheet()', tap: '[data-act="openDeleteRequest"]' }, open: 'openDeleteRequest()',
    h2: 'Delete data', sub: 'Pick exactly what should go. You are the only guardian, so this happens straight away and can\'t be undone.', dot: true },
  { id: 22, fn: 'openEditPregnancy', seed: () => seedOf({ pregnancy: PREG }), open: 'openEditPregnancy()', h2: 'Due date & schedule',
    sub: 'Update your dates or the antenatal schedule we suggest.', dot: false },
  { id: 23, fn: 'openKeepsakeNudge', seed: () => seedOf({ babies: hostileBabies() }), pre: `PhotoStore.map.pidA=${JSON.stringify(PNG)}`,
    open: 'openKeepsakeNudge("a caption","pidA","2026-11-01")', h2: 'Saved 🤍', sub: 'Tucked into ' + NAME + '’s scrapbook.', dot: false, hostile: true },
  { id: 24, fn: 'openRoutinesEdit (hostile name)', seed: () => seedOf({ babies: hostileBabies() }), open: 'openRoutinesEdit()', h2: NAME + '\'s day 🌿',
    sub: 'The feeds, naps, medicines and small moments you choose to keep. Nothing here is a must-do, and you can change any of it whenever you like.', dot: false, hostile: true },
  { id: 24, fn: 'openRoutinesEdit (plain name)', seed: () => seedOf(), open: 'openRoutinesEdit()', h2: 'Wren\'s day 🌿',
    sub: 'The feeds, naps, medicines and small moments you choose to keep. Nothing here is a must-do, and you can change any of it whenever you like.', dot: false },
];

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--lang=en-US'], downloadBehavior: downloadBehavior() });
  const errs = [];
  const p = await b.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.setViewport({ width: 320, height: 720, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await p.setExtraHTTPHeaders({ 'Accept-Language': 'en-US' });
  await p.evaluateOnNewDocument(pin, T0);
  await p.evaluateOnNewDocument(helpers);
  await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
  const boot = async (seed) => {
    await p.evaluate((s) => { localStorage.clear(); localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local'); }, seed);
    await p.reload({ waitUntil: 'networkidle2' });
    await p.waitForFunction(() => !document.getElementById('cubbySplash'), { timeout: 30000 });
    await sleep(500);
  };
  const val = (js) => p.evaluate((j) => { const v = eval(j); return v === undefined ? null : JSON.parse(JSON.stringify(v)); }, js);
  const run = (js) => p.evaluate((j) => { eval(j); }, js).then(() => sleep(350));
  // A finger on the element (a CSS selector inside the sheet or the page), or on the ghost/primary button with these words.
  const tapSel = async (sel) => {
    const pt = await p.evaluate((s) => {
      let el = null;
      if (/^[A-Z]/.test(s)) el = [...document.querySelectorAll('#sheet button.btn-primary,#sheet button.btn-ghost')].find((x) => x.textContent.trim() === s) || null;
      else el = document.querySelector(s);
      return el ? window.__aim(el) : null;
    }, sel);
    if (!pt) return false;
    await p.touchscreen.tap(pt.x, pt.y);
    await sleep(450);
    return pt.onTop ? true : 'covered';
  };
  // A finger on the first timeline row whose text matches (a pattern source), after scrolling it into view.
  const tapRow = async (src) => {
    const pt = await p.evaluate((re) => {
      const r = [...document.querySelectorAll('.tl-item')].find((x) => new RegExp(re).test(x.textContent));
      return r ? window.__aim(r) : null;
    }, src);
    if (!pt) return false;
    await p.touchscreen.tap(pt.x, pt.y);
    await sleep(500);
    return pt.onTop ? true : 'covered';
  };
  // What the sheet shows now, as words: the h2's text nodes only (the dot lives inside it), the line under it,
  // whether the back button is there, how deep the stack is, whether member text became markup, whether a dot is.
  const snap = () => p.evaluate(() => {
    const s = document.getElementById('sheet'), h2 = s.querySelector('h2'), sub = s.querySelector('h2 + .sub');
    return {
      open: s.classList.contains('show'),
      h2: h2 ? [...h2.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim() : null,
      sub: sub ? sub.textContent : null,
      subAfterH2: !!sub,
      subs: s.querySelectorAll('.sub').length,
      dot: !!(h2 && h2.querySelector('.lg-i')),
      h2s: s.querySelectorAll('h2').length,
      dots: s.querySelectorAll('.lg-i').length,
      btns: [...s.querySelectorAll('button')].map((x) => x.textContent.trim()),
      back: !!s.querySelector('.sheet-back'),
      previews: s.querySelectorAll('.food-preview').length,
      stack: _sheetStack.length,
      ids: _sheetStack.map((e) => e.id),
      key: typeof _sheetKey === 'undefined' ? null : _sheetKey,   // a tree without keys reads null, and fails, rather than crashing
      markup: window.__markup(s),
      pwn: window.__pwn === undefined ? null : window.__pwn,
    };
  });
  const closedNow = async () => !(await snap()).open;

  try {
    // ---------------------------------------------------------------- the matcher, staged
    console.log('\n0. The markup matcher finds markup (the companion to every "no markup" below)');
    {
      await boot(seedOf());
      const found = await p.evaluate(() => {
        const mk = (html) => { const d = document.createElement('div'); d.innerHTML = html; return window.__markup(d); };
        return { inH2: mk('<h2>Wren <i>q</i></h2>'), inSub: mk('<h2>A</h2><div class="sub">x <i>y</i></div>'), bold: mk('<h2>A</h2><p><b>x</b></p>'),
          img: mk('<h2>A</h2><img src="x" onerror="1">'), dot: mk('<h2>Feed<button class="lg-i">i</button></h2><div class="sub">ok</div>'), clean: mk('<h2>O&#39;Neil &amp; &lt;b&gt;Co&lt;/b&gt;</h2><div class="sub">fine</div>') };
      });
      ok('  markup in an h2, in a sub, a staged <b>x</b> and an img with onerror are each found', found.inH2 === 1 && found.inSub === 1 && found.bold === 1 && found.img === 1, found);
      ok('  the info dot inside an h2, and escaped text, are not markup', found.dot === 0 && found.clean === 0, found);
    }

    // ---------------------------------------------------------------- 1, 3: the words, the escaping, the dot
    console.log('\n1. Each sheet: heading and line, as words, with the dot where its row is known');
    const doorUsed = [];
    let sheetsOpened = 0;
    for (const sc of SCENES) {
      const tag = `${sc.id}. ${sc.fn}`;
      await boot(sc.seed());
      if (sc.pre) await run(sc.pre);
      let how = 'a call';
      if (sc.door) {
        if (sc.door.pre) await run(sc.door.pre);
        if (sc.door.open) await run(sc.door.open);
        const t = await tapSel(sc.door.tap);
        how = t === true ? 'a finger tap' : 'door: ' + t;
        if (t !== true) { ok(`${tag}: the door (${sc.door.tap}) is tapped`, false, t); continue; }
        doorUsed.push(sc.fn);
      } else await run(sc.open);
      const s = await snap();
      sheetsOpened += s.open ? 1 : 0;
      ok(`${tag} [${how}]: the heading is "${sc.h2.length > 40 ? sc.h2.slice(0, 40) + '...' : sc.h2}", word for word`, s.open && s.h2 === sc.h2, { open: s.open, h2: s.h2 });
      ok(`${tag}: ${sc.sub === null ? 'no line under the heading' : 'the line under it is the expected words'}`, sc.sub === null ? !s.subAfterH2 : s.sub === sc.sub, { sub: s.sub });
      ok(`${tag}: exactly ${sc.subs || 1} line${(sc.subs || 1) > 1 ? 's' : ''} of that kind in the sheet (no empty one drawn beside it)`, s.subs === (sc.subs || 1), { subs: s.subs });
      ok(`${tag}: ${sc.dot ? 'the heading carries the info dot' : 'no info dot'}`, s.dot === sc.dot, { dot: s.dot });
      if (sc.one) ok(`${tag}: exactly one heading and exactly one info dot in the sheet (the heading was not drawn twice)`, s.h2s === 1 && s.dots === 1, { h2s: s.h2s, dots: s.dots });
      ok(`${tag}: no markup was made from the words, and no script ran`, s.markup === 0 && s.pwn === null, { markup: s.markup, pwn: s.pwn });
    }
    ok(`  all ${SCENES.length} scenes opened a sheet`, sheetsOpened === SCENES.length, sheetsOpened);
    ok('  some were reached by a finger tap on a real door, the rest by a call', doorUsed.length >= 8, doorUsed);

    // ---------------------------------------------------------------- 3: an entity in a heading finds its row
    console.log('\n3. The info dot finds its row whether the heading was written with an entity or not');
    {
      // Baby's profile and We're trying are rows whose label has an apostrophe. Each is drawn through openSheet.
      const TABLE = [
        { html: '<h2>Baby\'s profile</h2><div class="sub">x</div>', dot: true, why: 'plain spelling' },
        { html: '<h2>Baby&#39;s profile</h2><div class="sub">x</div>', dot: true, why: 'numeric entity (what escapeHtml writes)' },
        { html: '<h2>Baby&#x27;s profile</h2><div class="sub">x</div>', dot: true, why: 'hex entity' },
        { html: '<h2>Baby&apos;s profile</h2><div class="sub">x</div>', dot: true, why: 'named entity' },
        { html: '<h2>Your family&#39;s name</h2><div class="sub">x</div>', dot: true, why: 'a second row with an apostrophe in its label' },
        { html: '<h2>Your family\'s name</h2><div class="sub">x</div>', dot: true, why: 'the same row, plain spelling' },
        { html: '<h2>Babys profile</h2><div class="sub">x</div>', dot: true, why: 'the apostrophe is dropped by the match, as it always was' },
        { html: '<h2>Baby&amp;#39;s profile</h2><div class="sub">x</div>', dot: false, why: 'decoded once: this is the text "&#39;", a different heading' },
        { html: '<h2>Delete this entry?</h2><div class="sub">x</div>', dot: false, why: 'a heading the table does not know (the companion)' },
        { html: '<h2>Not a known &amp; sheet</h2><div class="sub">x</div>', dot: false, why: 'an unknown heading with an ampersand' },
      ];
      await boot(seedOf());
      for (const t of TABLE) {
        await p.evaluate((h) => { closeSheet(); openSheet(h, 'note'); }, t.html);
        const s = await snap();
        ok(`  ${t.dot ? 'a dot' : 'no dot'}: ${t.why}`, s.open && s.dot === t.dot, { dot: s.dot, h2: s.h2 });
      }
    }

    // ---------------------------------------------------------------- 2: the same title redraws in place
    console.log('\n2. A same-title redraw replaces the sheet in place; a forward step and back returns to it');
    const REDRAW = [
      { name: 'Due date & schedule (an ampersand)', seed: () => seedOf({ pregnancy: PREG }), open: 'openEditPregnancy()', h2: 'Due date & schedule', tag: 'amp' },
      { name: `${NAME}'s day (an apostrophe, an ampersand and a tag)`, seed: () => seedOf({ babies: hostileBabies() }), open: 'openRoutinesEdit()', h2: NAME + '\'s day 🌿', tag: 'name' },
      { name: 'an apostrophe only: O\'Neil\'s day', seed: () => seedOf({ babies: [baby('b1', 'O\'Neil'), baby('b2', 'Ash')] }), open: 'openRoutinesEdit()', h2: 'O\'Neil\'s day 🌿', tag: 'apos' },
      { name: 'an entry whose title and logger hold words of a member', seed: () => seedOf({ events: [{ id: 'n1', babyId: 'b1', type: 'note', title: HOSTILE, notes: 'hi', time: T0 - 70 * MIN, authorId: 'u2' }] }),
        pre: `window.LL=window.LL||{};window.LL.memberInfo={u2:{relationship:${JSON.stringify(HOSTILE)}}};window.LL.role='owner'`, open: 'openEdit("n1")', h2: HOSTILE, tag: 'entry' },
      { name: 'a plain title (the companion): Wren\'s day', seed: () => seedOf(), open: 'openRoutinesEdit()', h2: 'Wren\'s day 🌿', tag: 'plain' },
      { name: 'a plain title, redrawn by the app\'s own "+" tap: Pump', seed: () => seedOf(), open: 'openPump()', h2: 'Pump', tag: 'pump', plus: true },
    ];
    for (const rc of REDRAW) {
      console.log(' ' + rc.name);
      await boot(rc.seed());
      if (rc.pre) await run(rc.pre);
      await run(rc.open);
      let s = await snap();
      ok('  the sheet opens with its heading, no back step', s.open && s.h2 === rc.h2 && s.stack === 0 && !s.back, { h2: s.h2, stack: s.stack, back: s.back });
      if (rc.plus) {
        ok('  the "+" is tapped (the app redraws the pump sheet itself)', (await tapSel('button[onclick*="pumpDraft.amount+="]')) === true);
      } else await run(rc.open);
      s = await snap();
      ok('  redrawn: the same heading, the stack did not grow, no back button', s.open && s.h2 === rc.h2 && s.stack === 0 && !s.back, { h2: s.h2, stack: s.stack, back: s.back });
      await run(rc.open);
      s = await snap();
      ok('  redrawn again: still in place', s.h2 === rc.h2 && s.stack === 0 && !s.back, { stack: s.stack, back: s.back });
      ok('  no markup and no script from the words', s.markup === 0 && s.pwn === null, { markup: s.markup, pwn: s.pwn });
      await run('openTrash()');
      s = await snap();
      ok('  a forward step to another sheet: one back step, and the button is there', s.h2 === 'Recently deleted' && s.stack === 1 && s.back, { h2: s.h2, stack: s.stack, back: s.back });
      ok('  the back button is tapped', (await tapSel('.sheet-back')) === true);
      s = await snap();
      ok('  back at the sheet, nothing left behind', s.h2 === rc.h2 && s.stack === 0 && !s.back, { h2: s.h2, stack: s.stack, back: s.back });
      await run('openTrash()');
      await run(rc.open);
      s = await snap();
      ok('  from the child, opening this sheet again pops to it (an ancestor found by its words)', s.h2 === rc.h2 && s.stack === 0 && !s.back, { h2: s.h2, stack: s.stack, back: s.back });
    }

    // ---------------------------------------------------------------- 4: a log's photo sheet and its edit sheet
    console.log('\n4. A log\'s photo sheet, then "Edit this log": two sheets with one title');
    {
      const LOGS = [{ id: 'a1', title: 'Grandma\'s visit' }, { id: 'a2', title: 'Tummy time' }];
      const ev = (l) => ({ id: l.id, babyId: 'b1', type: 'activity', activity: l.title, time: T0 - HOUR, photoId: 'pidA' });
      await boot(seedOf({ events: LOGS.map(ev) }));
      await run(`PhotoStore.map.pidA=${JSON.stringify(PNG)}`);
      for (const l of LOGS) {
        console.log(' ' + l.title);
        const at = (s, want) => s.open && s.h2 === l.title && s.stack === want.stack && s.back === want.back
          && s.btns.includes('Edit this log') === want.photo && s.btns.includes('Save changes') === !want.photo;
        const PHOTO = { stack: 0, back: false, photo: true }, EDIT = { stack: 1, back: true, photo: false };
        const view = (s) => ({ h2: s.h2, stack: s.stack, back: s.back, edit: s.btns.includes('Edit this log'), save: s.btns.includes('Save changes') });
        await run('closeSheet()');
        await run(`openActivityPhoto(${JSON.stringify(l.id)})`);
        let s = await snap();
        ok('  the photo sheet opens: its heading, "Edit this log", no back step', at(s, PHOTO), view(s));
        await run(`openActivityPhoto(${JSON.stringify(l.id)})`);
        s = await snap();
        ok('  the photo sheet drawn again stays in place', at(s, PHOTO), view(s));
        ok('  "Edit this log" is tapped by a finger', (await tapSel('Edit this log')) === true);
        s = await snap();
        ok('  the edit sheet (same heading, a Save changes button) with ONE back step and its button', at(s, EDIT), view(s));
        ok('  the back button is tapped', (await tapSel('.sheet-back')) === true);
        s = await snap();
        ok('  back on the photo sheet: heading, "Edit this log", no Save changes, stack 0', at(s, PHOTO), view(s));
        ok('  "Edit this log" is tapped AGAIN (a back that forgot the sheet\'s key fails here)', (await tapSel('Edit this log')) === true);
        s = await snap();
        ok('  the edit sheet again, still one back step with its button', at(s, EDIT), view(s));
        await run(`openEdit(${JSON.stringify(l.id)})`);
        s = await snap();
        ok('  the edit sheet redrawn in place: still one back step, no phantom one', at(s, EDIT), view(s));
        await run(`openActivityPhoto(${JSON.stringify(l.id)})`);
        s = await snap();
        ok('  opening the photo from the edit sheet pops to it: stack 0, no back button', at(s, PHOTO), view(s));
      }
    }


    // ---------------------------------------------------------------- 4b: the identity rules, as depths
    console.log('\n4b. Which sheet is "the same sheet": depths written here, each with its companion');
    {
      const e = (id, type, extra) => Object.assign({ id, babyId: 'b1', type, time: T0 - HOUR }, extra);
      await boot(seedOf({ events: [
        e('e1', 'pump', { amount: 80, unit: 'ml', side: 'left' }), e('e2', 'pump', { amount: 60, unit: 'ml', side: 'left', time: T0 - 2 * HOUR }),
        e('a1', 'activity', { activity: 'Tummy time', photoId: 'pidA' }), e('a2', 'activity', { activity: 'Tummy time', photoId: 'pidA', time: T0 - 2 * HOUR })] }));
      await run(`PhotoStore.map.pidA=${JSON.stringify(PNG)}`);
      const CASES = [
        ['C1 an unkeyed sheet titled Pumped, then openEdit(e1): a forward step (keyed and unkeyed never match)', 'openSheet("<h2>Pumped</h2>","note"); openEdit("e1")', 1],
        ['C2 an unkeyed sheet titled Tummy time, then openActivityPhoto(a1): a forward step', 'openSheet("<h2>Tummy time</h2>","note"); openActivityPhoto("a1")', 1],
        ['C3 the companion: the same unkeyed sheet drawn again stays in place', 'openSheet("<h2>Pumped</h2>","note"); openSheet("<h2>Pumped</h2>","note")', 0],
        ['C4 an unkeyed Pumped, then Recently deleted, then openEdit(e1): two steps (an ancestor is found by id, not title)', 'openSheet("<h2>Pumped</h2>","note"); openTrash(); openEdit("e1")', 2],
        ['C5 the companion: from there the unkeyed Pumped itself pops to it', 'openSheet("<h2>Pumped</h2>","note"); openTrash(); openSheet("<h2>Pumped</h2>","note")', 0],
        ['C6 two sheets with no heading and no key are two sheets', 'openSheet("<div>one</div>","note"); openSheet("<div>two</div>","note")', 1],
        ['C7 the edit sheet of e1, Recently deleted, the edit sheet of e2 (both titled Pumped): two steps (the key holds the id)', 'openEdit("e1"); openTrash(); openEdit("e2")', 2],
        ['C8 the photo sheet of a1, its edit sheet, the photo sheet of a2 (all titled Tummy time): two steps', 'openActivityPhoto("a1"); openEdit("a1"); openActivityPhoto("a2")', 2],
      ];
      for (const [name, js, want] of CASES) {
        await run('closeSheet()');
        await run(js);
        const s = await snap();
        ok(`  ${name}: stack ${want}, ${want ? 'with' : 'no'} back button`, s.open && s.stack === want && s.back === (want > 0), { open: s.open, h2: s.h2, stack: s.stack, back: s.back });
      }
    }

    // ---------------------------------------------------------------- 4c: removing the photo from the edit sheet
    console.log('\n4c. Removing the photo from an edit sheet reached through that photo');
    {
      const E = (id, title, pid, h) => ({ id, babyId: 'b1', type: 'activity', activity: title, time: T0 - h * HOUR, photoId: pid });
      const bootPhotos = async (events) => {
        await boot(seedOf({ events }));
        await run(`PhotoStore.map.pidA=${JSON.stringify(PNG)};PhotoStore.map.pidB=${JSON.stringify(PNG)}`);
      };
      const photoOf = (id) => val(`(state.events.find(function(x){return x.id==="${id}"})||{}).photoId`);
      // The x must be on top at 320px (aim says so) and be the real remove control, found by its selector.
      const RM = '#sheet .food-preview .rm';

      console.log(' from the photo sheet: photo, "Edit this log", the x');
      await bootPhotos([E('a1', 'Tummy time', 'pidA', 1)]);
      await run('openActivityPhoto("a1")');
      let s = await snap();
      ok('  the photo sheet is open, no back step', s.open && s.h2 === 'Tummy time' && s.stack === 0 && !s.back && s.btns.includes('Edit this log'), { h2: s.h2, stack: s.stack, back: s.back });
      ok('  "Edit this log" is tapped by a finger', (await tapSel('Edit this log')) === true);
      s = await snap();
      ok('  the edit sheet: Save changes, the photo preview, one back step with its button (the photo sheet is behind it)',
        s.h2 === 'Tummy time' && s.btns.includes('Save changes') && s.previews === 1 && s.stack === 1 && s.back, { h2: s.h2, previews: s.previews, stack: s.stack, back: s.back });
      ok('  the photo is on the log before the x', (await photoOf('a1')) === 'pidA');
      ok('  the x on the photo preview is on top at 320px, and is tapped by a finger', (await tapSel(RM)) === true);
      s = await snap();
      ok('  the edit sheet is still open with its heading and Save changes', s.open && s.h2 === 'Tummy time' && s.btns.includes('Save changes') && !s.btns.includes('Edit this log'), { open: s.open, h2: s.h2, btns: s.btns });
      ok('  the photo preview is gone from the sheet, and the photo from the log', s.previews === 0 && (await photoOf('a1')) === null, { previews: s.previews });
      ok('  no photo sheet is left behind it: stack 0, no back button', s.stack === 0 && !s.back, { stack: s.stack, back: s.back });

      console.log(' from a timeline row (no photo sheet behind it)');
      await bootPhotos([E('a1', 'Tummy time', 'pidA', 1)]);
      await run('go("log")');
      ok('  the row is tapped by a finger', (await tapRow('Tummy time')) === true);
      s = await snap();
      ok('  the edit sheet opens with the photo preview, no back step', s.open && s.h2 === 'Tummy time' && s.btns.includes('Save changes') && s.previews === 1 && s.stack === 0 && !s.back, { h2: s.h2, previews: s.previews, stack: s.stack, back: s.back });
      ok('  the x is on top at 320px, and is tapped by a finger', (await tapSel(RM)) === true);
      s = await snap();
      ok('  still the edit sheet, the preview gone, stack 0, no back button', s.open && s.h2 === 'Tummy time' && s.btns.includes('Save changes') && s.previews === 0 && s.stack === 0 && !s.back && (await photoOf('a1')) === null, { open: s.open, previews: s.previews, stack: s.stack, back: s.back });

      console.log(' the photo then the edit sheet, the photo kept (the companion: the back step stays)');
      await bootPhotos([E('a1', 'Tummy time', 'pidA', 1)]);
      await run('openActivityPhoto("a1")');
      ok('  "Edit this log" is tapped by a finger', (await tapSel('Edit this log')) === true);
      s = await snap();
      ok('  one back step with its button, and the photo still on the log', s.stack === 1 && s.back && s.previews === 1 && (await photoOf('a1')) === 'pidA', { stack: s.stack, back: s.back, previews: s.previews });
      ok('  the back button is tapped', (await tapSel('.sheet-back')) === true);
      s = await snap();
      ok('  back on the photo sheet, stack 0', s.h2 === 'Tummy time' && s.btns.includes('Edit this log') && s.stack === 0 && !s.back, { h2: s.h2, stack: s.stack, back: s.back });

      console.log(' only this log\'s photo sheet goes: a1 photo, a1 edit, a2 photo, a2 edit, the x');
      await bootPhotos([E('a1', 'Tummy time', 'pidA', 1), E('a2', 'Tummy time', 'pidB', 2)]);
      await run('openActivityPhoto("a1")');
      ok('  "Edit this log" is tapped by a finger (a1)', (await tapSel('Edit this log')) === true);
      await run('openActivityPhoto("a2")');
      ok('  "Edit this log" is tapped by a finger (a2)', (await tapSel('Edit this log')) === true);
      s = await snap();
      ok('  a2\'s edit sheet, three steps behind it', s.btns.includes('Save changes') && s.previews === 1 && s.stack === 3 && s.back, { stack: s.stack, previews: s.previews });
      ok('  the x is on top at 320px, and is tapped by a finger', (await tapSel(RM)) === true);
      s = await snap();
      ok('  a2\'s photo sheet is dropped and nothing else: stack 2, back button, a2 has no photo, a1 keeps its photo',
        s.open && s.btns.includes('Save changes') && s.previews === 0 && s.stack === 2 && s.back && (await photoOf('a2')) === null && (await photoOf('a1')) === 'pidA', { stack: s.stack, back: s.back, previews: s.previews });
      // Depth alone cannot tell WHICH sheet went: dropping a1's photo instead leaves depth 2 too, and back
      // then lands on a2's photo, the picture just removed. So name the way back, then walk it.
      ok('  the way back is exactly a1\'s photo, then a1\'s edit sheet', JSON.stringify(s.ids) === JSON.stringify(['k:photo:a1', 'k:edit:a1']), s.ids);
      ok('  the back button is tapped', (await tapSel('.sheet-back')) === true);
      s = await snap();
      ok('  back on a1\'s edit sheet, its photo still shown, one step behind it',
        s.key === 'edit:a1' && s.btns.includes('Save changes') && s.previews === 1 && s.stack === 1 && s.back, { key: s.key, previews: s.previews, stack: s.stack, back: s.back });
      ok('  the back button is tapped again', (await tapSel('.sheet-back')) === true);
      s = await snap();
      ok('  back on a1\'s photo sheet, stack 0', s.key === 'photo:a1' && s.btns.includes('Edit this log') && s.stack === 0 && !s.back, { key: s.key, stack: s.stack, back: s.back });
    }

    ok('no page error', errs.length === 0, errs);
  } finally { await b.close(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(fail ? 'SHEET-HEAD-TAPS: FAIL' : 'SHEET-HEAD-TAPS: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
