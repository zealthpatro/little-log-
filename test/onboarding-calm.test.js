/* A calm first run (TestFlight feedback from a new father, 2 Dec 2026; founder: "let us not drop the ball").
 *
 *   1. "Pages are quite busy, overwhelms a bit." The last onboarding sheet (openOnboardInvite) stacked a
 *      long sub, a card repeating it, a proof line, then seven centred emoji buttons of equal weight. Each
 *      branch now has exactly one .btn-primary, "Maybe later" straight under it, at most three setItem rows,
 *      and everything else inside one closed "More you can set up". No emoji in a row or a button.
 *   2. "It came out of the blue." The first-log step now opens by closing the step before it: "Bo is all
 *      set up".
 *   3. "Privacy concerns at two stages: baby details, breastfeeding details." One lock line on the first-run
 *      baby sheet, and on the feed sheet while the family has fewer than five feeds.
 *   4. "You have my name. It would be familiar if you use it." The greeting uses his first name, not the
 *      bear label (the link invite half is test/inviter-name.test.js).
 *
 *   A. each branch: one primary, then Maybe later, at most 3 rows, the rest in the closed fold, no emoji,
 *      a short sub, every row acts through UI_ACTIONS
 *   B. the same three branches at 320px: nothing overflows
 *   C. the privacy line: first-run baby sheet; feed sheet at 0 and 4 feeds, gone at 5
 *   D. the greeting and the family name use the first name
 *   E. the first-log step title
 *   F. no page errors
 *
 *   node test/onboarding-calm.test.js <base url of this tree's server>
 * Fictional baby (Bo), fictional father (Sam Rivers, "Papa Bear").
 */
'use strict';
const puppeteer = require(require('path').join(__dirname, '..', 'tools', 'node_modules', 'puppeteer-core'));
const { downloadBehavior } = require('../tools/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2];
if (!BASE) { console.error('Pass the base URL of the server for THIS tree, e.g. node test/onboarding-calm.test.js http://localhost:7821'); process.exit(2); }
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400000, WEEK = 7 * DAY;
// Pinned to the 10th at 13:00 local, so no run walks across a day, a month or a quiet-hours boundary.
const CLOCK = (() => { const d = new Date(); d.setDate(10); d.setHours(13, 0, 0, 0); return d.getTime(); })();
const now = CLOCK;
const BO = { id: 'b1', name: 'Bo', birth: now - 3 * DAY, country: 'us', feedType: 'breast', routines: [], doctors: [], allergies: [] };
const SEEN = { home: 1, log: 1, album: 1, health: 1, welcome: 1, tip_getstarted: 1 };
const seed = (o) => Object.assign({ babies: [Object.assign({}, BO)], activeBabyId: 'b1', events: [], illnesses: [], notes: [], milestones: [], meds: [],
  photos: [], vaccines: {}, timers: {}, settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: SEEN }, pregnancy: null }, o || {});
const PREG = { id: 'p1', ownerUid: 'local', stage: 'expecting', dueDate: now + 28 * WEEK, lmp: null, cycleLen: 28, periods: [], country: 'uk',
  precon: [], careTeam: [], appts: [], symptoms: [], weights: [], bp: [], kicks: [], contractions: [], birthPlan: '', bag: [], moments: [],
  conditions: {}, glucose: [], urine: [], supplements: [], supplementLog: [], nausea: [], moodLog: [], guesses: [],
  gentle: { afterLoss: false, noNumbers: false }, glucoseUnit: 'mmol', bornBabyId: null, createdAt: now - 12 * WEEK };
const feed = (i) => ({ id: 'f' + i, type: 'feed', method: 'breast', side: 'left', dur: 600000, babyId: 'b1', time: now - (i + 1) * 3600000, authorId: 'local' });
const BRANCHES = {
  'not logged': seed(),
  'logged': seed({ events: [{ id: 'd1', type: 'diaper', kind: 'wet', babyId: 'b1', time: now - 600000, authorId: 'local' }] }),
  'pregnancy': seed({ babies: [], activeBabyId: null, pregnancy: PREG }),
};
// Pictographs, the variation selector that turns a character into one, and the full-width plus the old
// "＋ Add another little one" used. Text in a row or a button is words and I icons, nothing else.
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{FF0B}]/u;

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], downloadBehavior: downloadBehavior() });
  const p = await b.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.evaluateOnNewDocument((shift) => {
    const R = Date;
    function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
    D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
    window.Date = D;
  }, CLOCK - Date.now());
  await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  const view = (w) => p.setViewport({ width: w, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await view(390);
  await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
  const load = async (s) => {
    await p.evaluate((s) => { localStorage.clear(); localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local');
      localStorage.setItem('cubby-seen-local', JSON.stringify(s.settings.seen || {})); }, s);
    await p.reload({ waitUntil: 'networkidle2' });
    await sleep(1200);
  };
  // The appointments are built the way savePregnancy builds them, from the shipped schedule.
  const openLast = () => p.evaluate(() => {
    if (state.pregnancy && !(state.pregnancy.appts || []).length) {
      const cc = pregCountryKey(state.pregnancy.country);
      state.pregnancy.appts = ((window.PREG && PREG.antenatal[cc] && PREG.antenatal[cc].items) || [])
        .map((it, i) => ({ id: 'a-p1-' + i, week: it.week, title: it.title, note: it.note, done: false, at: null }));
    }
    closeSheet(); openOnboardInvite();
  });
  // Read the real sheet. "Visible" is laid out AND not inside a closed <details> (its summary aside).
  const read = () => p.evaluate((EMOJI_SRC) => {
    const EMOJI = new RegExp(EMOJI_SRC, 'u');
    const s = document.getElementById('sheet');
    const shut = (e) => !!e.closest('details:not([open])') && !e.matches('summary') && !e.closest('summary');
    const t = (e) => (e.textContent || '').replace(/\s+/g, ' ').trim();
    const primaries = [...s.querySelectorAll('.btn-primary')];
    const rows = [...s.querySelectorAll('.set-item')];
    const folds = [...s.querySelectorAll('details')];
    const after = primaries[0] ? primaries[0].nextElementSibling : null;
    const controls = [...s.querySelectorAll('button, .set-item, summary, [data-act]')];
    return {
      open: s.classList.contains('show'),
      h2: t(s.querySelector('h2') || {}),
      sub: t(s.querySelector('.sub') || {}),
      primaries: primaries.map(t),
      next: after ? { tag: after.tagName, text: t(after), primary: after.classList.contains('btn-primary') } : null,
      shown: rows.filter((r) => !shut(r)).map((r) => t(r.querySelector('.si-body .a') || r)),
      folded: rows.filter(shut).map((r) => t(r.querySelector('.si-body .a') || r)),
      foldCount: folds.length, foldOpen: folds.some((d) => d.open), foldLabel: folds.map((d) => t(d.querySelector('summary') || {})),
      emoji: controls.map(t).filter((x) => EMOJI.test(x)),
      badActs: [...s.querySelectorAll('[data-act]')].map((e) => e.getAttribute('data-act')).filter((a) => !Object.prototype.hasOwnProperty.call(UI_ACTIONS, a)),
      inlineRows: rows.filter((r) => r.hasAttribute('onclick') || r.querySelector('[onclick]')).length,
      repeatCard: /Nobody has to remember it for you/.test(s.textContent),
      firstLog: firstLogLabel(),
    };
  }, EMOJI.source);

  console.log('A. the last onboarding sheet, every branch');
  for (const [name, st] of Object.entries(BRANCHES)) {
    await load(st); await openLast(); await sleep(300);
    const r = await read();
    console.log('  -- ' + name);
    ok(name + ': the sheet is up', r.open && r.h2.length > 0, r.h2);
    ok(name + ': exactly one primary action', r.primaries.length === 1, r.primaries);
    const want = name === 'not logged' ? r.firstLog : 'Invite someone';
    ok(name + ': and it is ' + JSON.stringify(want), r.primaries[0] === want, r.primaries);
    ok(name + ': "Maybe later" sits straight under it', !!r.next && r.next.tag === 'BUTTON' && r.next.text === 'Maybe later' && !r.next.primary, r.next);
    ok(name + ': at most 3 rows before the fold', r.shown.length <= 3, r.shown);
    ok(name + ': and at least one, so the probe is live', r.shown.length >= 1, r.shown);
    ok(name + ': everything else is in ONE fold, "More you can set up"', r.foldCount === 1 && r.foldLabel[0] === 'More you can set up', r.foldLabel);
    ok(name + ': the fold starts closed and holds rows', !r.foldOpen && r.folded.length >= 1, { open: r.foldOpen, folded: r.folded });
    ok(name + ': no emoji in any button or row', r.emoji.length === 0, r.emoji);
    ok(name + ': no emoji in the title either', !EMOJI.test(r.h2), r.h2);
    const words = r.sub.split(/\s+/).filter(Boolean).length;
    ok(name + ': the sub is one short sentence, 25 words or fewer (' + words + ')', words > 0 && words <= 25 && (r.sub.match(/[.!?](\s|$)/g) || []).length === 1, r.sub);
    ok(name + ': every row acts through UI_ACTIONS', r.badActs.length === 0, r.badActs);
    ok(name + ': and no row carries an inline handler', r.inlineRows === 0, r.inlineRows);
    ok(name + ': the card that repeated the sub is gone', !r.repeatCard);
    if (name === 'not logged') {
      ok('not logged: the invite is the first row', r.shown[0] === 'Invite someone', r.shown);
      ok('not logged: the poster is a row before the fold, named for Bo', r.shown.includes("Bo's birth poster"), r.shown);
      ok('not logged: the vaccine plan row says what it counts', r.shown.includes('Vaccine plan'), r.shown);
    }
    if (name === 'logged') ok('logged: the poster is the first row, the second beat', r.shown[0] === "Bo's birth poster", r.shown);
    if (name === 'pregnancy') ok('pregnancy: the appointment plan is a row', r.shown.includes('Your appointment plan'), r.shown);
  }

  console.log('\nA2. the rows really act');
  {
    await load(BRANCHES['not logged']); await openLast(); await sleep(300);
    const r = await p.evaluate(() => {
      const row = [...document.querySelectorAll('#sheet .set-item')].find((x) => /birth poster/.test(x.textContent));
      if (!row) return { h2: '' };
      row.click();
      return { h2: ((document.querySelector('#sheet h2') || {}).textContent || '').trim() };
    });
    ok('the poster row opens the poster', /Birth poster/.test(r.h2), r);
    await openLast(); await sleep(300);
    const v = await p.evaluate(() => {
      const row = [...document.querySelectorAll('#sheet .set-item')].find((x) => /Vaccine plan/.test(x.textContent));
      if (!row) return null;
      const sub = (row.querySelector('.si-body .b') || {}).textContent || '';
      row.click();
      return { sub, open: document.getElementById('sheet').classList.contains('show'), health: typeof healthTab !== 'undefined' ? healthTab : null };
    });
    ok('the vaccine row carries the count in its sub', !!v && /^\d+ visits?, /.test(v.sub), v);
    ok('and takes her to the vaccines, sheet closed', !!v && v.open === false && v.health === 'vaccines', v);
  }

  console.log('\nB. 320px');
  await view(320);
  const overflow = () => p.evaluate(() => {
      document.querySelectorAll('#sheet details').forEach((d) => { d.open = true; });
      const sr = document.getElementById('sheet').getBoundingClientRect();
      return [...document.querySelectorAll('#sheet *')].filter((e) => e.getClientRects().length &&
        (e.getBoundingClientRect().right > sr.right + 0.5 || (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'auto' && e.clientWidth > 0)))
        .map((e) => (e.className && e.className.baseVal == null ? e.className : e.tagName) + ': ' + (e.textContent || '').trim().slice(0, 30));
    });
  for (const [name, st] of Object.entries(BRANCHES)) {
    await load(st); await openLast(); await sleep(300);
    const over = await overflow();
    ok(name + ': nothing overflows at 320px, fold open', over.length === 0, over.slice(0, 4));
  }
  // A long name is where a row title breaks first ("{name}'s birth poster").
  const longSt = JSON.parse(JSON.stringify(BRANCHES['not logged']));
  (longSt.babies || [])[0].name = 'Bartholomewmaximilianalexander';
  await load(longSt); await openLast(); await sleep(300);
  const overLong = await overflow();
  const sawLong = await p.evaluate(() => /Bartholomewmaximilianalexander's birth poster/.test(document.getElementById('sheet').textContent));
  ok('a very long baby name is on the poster row (the probe is live)', sawLong);
  ok('and still fits at 320px', overLong.length === 0, overLong.slice(0, 4));
  await view(390);

  console.log('\nC. it says it is private, where it matters, once');
  {
    await load(seed({ babies: [], activeBabyId: null }));
    const r = await p.evaluate(() => { closeSheet(); openAddBabyFirstRun();
      const n = [...document.querySelectorAll('#sheet .priv-note')];
      return { n: n.length, text: n.map((x) => x.textContent.trim()), lock: n.length ? !!n[0].querySelector('svg') : false,
        h2: ((document.querySelector('#sheet h2') || {}).textContent || '').trim() };
    });
    ok('the first-run baby sheet is up', /Who are we looking after/.test(r.h2), r.h2);
    ok('it says, once, that this is private to the family', r.n === 1 && /^Private to your family\. Only you and the people you invite can see this, and we never sell it\.$/.test(r.text[0]), r);
    ok('with the lock, drawn as an icon', r.lock === true, r);
    const feedNote = async (k) => {
      await load(seed({ events: Array.from({ length: k }, (_, i) => feed(i)) }));
      return p.evaluate(() => { closeSheet(); openFeed(); setFeedMethod('breast');
        const n = [...document.querySelectorAll('#sheet .priv-note')];
        return { n: n.length, text: n.map((x) => x.textContent.trim()), h2: ((document.querySelector('#sheet h2') || {}).textContent || '').trim(),
          feeds: state.events.filter((e) => e.type === 'feed').length };
      });
    };
    const f0 = await feedNote(0), f4 = await feedNote(4), f5 = await feedNote(5);
    ok('the feed sheet with no feeds yet says it', f0.n === 1 && f0.text[0] === 'Private to your family. Only the people in it see your feeds.', f0);
    ok('still there at 4 feeds', f4.n === 1 && f4.feeds === 4, f4);
    ok('gone at 5, so the sheet does not grow busy for a parent who uses it daily', f5.n === 0 && f5.feeds === 5 && /^Feed/.test(f5.h2), f5);
  }

  console.log('\nD. "You have my name"');
  {
    await load(seed());
    const r = await p.evaluate(() => {
      window.LL = Object.assign(window.LL || {}, { auth: { currentUser: { uid: 'local', displayName: 'Sam Rivers' } },
        memberInfo: { local: { name: 'Sam Rivers', relationship: 'Papa Bear' } } });
      const out = { greet: meGreeting(), preg: pregGreeting(), circle: myName() };
      const babies = state.babies; state.babies = [];
      out.family = defaultHouseholdName();
      window.LL.memberInfo.local = { relationship: 'Papa Bear' }; window.LL.auth.currentUser.displayName = '';
      out.labelOnly = meGreeting();
      state.babies = babies;
      closeSheet(); go('home'); render();
      window.LL.memberInfo.local = { name: 'Sam Rivers', relationship: 'Papa Bear' }; window.LL.auth.currentUser.displayName = 'Sam Rivers';
      render();
      // Both homes say it: Today as the code has it, and the Home from before, as config/app's switch draws it on an open phone.
      out.bar = [...document.querySelectorAll('.nav-btn')].map((e) => e.innerText.trim()).join(' | ');
      out.screen = ((document.querySelector('.td-greet') || {}).textContent || '').trim();
      cubbyApplyConfig({ rollout: { homeAnswer: 'off' } }, true); render();
      out.barBefore = [...document.querySelectorAll('.nav-btn')].map((e) => e.innerText.trim()).join(' | ');
      out.before = ((document.querySelector('.greeting') || {}).textContent || '').trim();
      cubbyApplyConfig(null, true); render();
      return out;
    });
    ok('the greeting uses his first name', /, Sam$/.test(r.greet), r.greet);
    ok('and not the bear label', !/Papa Bear/.test(r.greet), r.greet);
    ok('the pregnancy greeting too', /, Sam/.test(r.preg) && !/Papa Bear/.test(r.preg), r.preg);
    ok('the home screen really says it, on Today', r.bar === 'Today | Moments | Health' && /Sam/.test(r.screen) && !/Papa Bear/.test(r.screen), [r.bar, r.screen]);
    ok('and on the Home from before', r.barBefore === 'Home | Log | Album | Health' && /Sam/.test(r.before) && !/Papa Bear/.test(r.before), [r.barBefore, r.before]);
    ok('with no baby yet, the family is named for him', r.family === "Sam's family", r.family);
    ok('with no name at all, the label is still better than nothing', /, Papa Bear$/.test(r.labelOnly), r.labelOnly);
    ok('inside the circle the bear label stays (myName)', r.circle === 'Papa Bear', r.circle);
  }

  console.log('\nE. a bridge into the first log');
  {
    await load(seed());
    const r = await p.evaluate(() => { closeSheet(); openFirstLogStep();
      const s = document.getElementById('sheet');
      return { h2: ((s.querySelector('h2') || {}).textContent || '').trim(), sub: ((s.querySelector('.sub') || {}).textContent || '').trim(), tiles: s.querySelectorAll('.fl-tile').length };
    });
    ok('the title closes the step before it: "Bo is all set up"', r.h2 === 'Bo is all set up', r.h2);
    ok('the sub asks the question', r.sub === 'What did Bo do last? Log it in two taps, and today starts here.', r.sub);
    ok('the four tiles are still there', r.tiles === 4, r.tiles);
  }

  ok('no page errors', errs.length === 0, errs.slice(0, 3));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
