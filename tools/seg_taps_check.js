#!/usr/bin/env node
/* The segmented controls, tapped for real (tools/seg_check.js holds their markup; this holds what a tap does).
 *
 * Until 6 Dec 2026 the app drew 18 strips: 17 written by hand, 16 of those with onclick strings, and
 * setItem's own On and Off. Of the values inside those strings only one is written by the household, a
 * guardian's uid; a push category or a condition key is a literal in the file. All 18 are segRow now, and
 * each tap reaches its handler through the one listener on the document. A static gate can prove a button
 * names the right action; only a tap in the real page proves the value lands where the sheet saves it, and
 * that the strip then says so. A tap proves only the button it lands on, so every button of every strip
 * below is tapped, and where a strip has a way back the round trip is made.
 *
 * Each tap first reads the state it is about to change, so a tap that did nothing cannot pass, and then
 * reads it again. While the strip is still on screen after a tap, one rule holds: the strip shows its
 * options in order, marks as chosen exactly what the state says (read from the state, never from the call
 * site, which is the thing under test), and every button sits inside a 320px phone's width. A strip that a
 * tap takes away (the guess, the reveal, the feed mode, the night feed row, mine in Guardians once I am no
 * longer one) is checked for being gone instead, by a matcher first seen to find it while it was there.
 * Taps are a finger on the button's centre (page.touchscreen), after checking the button is what is on top
 * there: el.click() skips hit-testing, and a strip nobody can touch would pass.
 *
 * Every handler a tap reaches runs for real except one, enablePush, which is swapped for a recorder because
 * the real one asks the operating system for notification permission. The Off beside it runs the real
 * disablePush, and the guardian taps run the real setGuardian: with nobody signed in, both change only this
 * device's state, and the gate checks that nobody is signed in before trusting that (its companion stages a
 * user for one read and sees the same check find her). Set by the gate rather than by a tap, because no
 * strip does it: the browser's push readiness (so Gentle reminders draws), Gentle reminders being on as if
 * the phone had said yes, a second member of the circle, the cleared guesses between Girl and Boy, the
 * reveal undone between reveals (hideReveal), and the glucose reading's meal (J).
 *
 *   A. Log's tabs, on Today (All days, Rituals, Stats) and on the Home from before (Log, Rituals, Stats),
 *      B. Album's tabs: each tab tapped, the tab and the strip follow.
 *   C. The stage sheet: Child, Auto and Baby, each saved on the baby and shown chosen.
 *   D. The sex control, in birth details, Add a baby, and the first-run sheet (behind "More details",
 *      opened by a tap): every option sets the hidden field and moves the mark without redrawing the form
 *      (her other edits live in it); a value outside the three is refused, with a companion. The
 *      welcome-baby sheet is in G, where a reveal fills it in.
 *   E. Reminders: Medicine doses Off and On; the feed reminder On, both of its modes, and at the end Off
 *      (its mode strip and its night row go with it); dose alerts Off and On; New in Cubby and Offers, each
 *      On and Off; Gentle reminders On (recorded) and Off (real); quiet hours Off and On; and what may
 *      still reach her in them, medicine Off and On, feeds On and Off.
 *   F. Guardians: a two-member circle, the second uid with quotes, brackets and an ampersand. My Off while
 *      I am the only guardian is refused; my On; their On, Off and On; then my Off, after which I am no
 *      longer a guardian, and the sheet has no strips and says only a current guardian can change this.
 *   G. The guess game: Girl, then (guesses cleared) Boy; the owner's reveal, all five values, undone
 *      between; then the welcome-baby sheet, filled in from the reveal, every option tapped.
 *   H. Gentle mode: all four buttons, the other setting untouched each time.
 *   I. Conditions: every condition On then Off, no other condition moving.
 *   J. Glucose timing both ways, K. nausea's No and Yes (no redraw).
 * The clock is pinned to a fixed day and hour. Fictional baby (Wren).
 *
 *   node tools/seg_taps_check.js http://127.0.0.1:PORT
 */
'use strict';
const puppeteer = require('puppeteer-core');
const { downloadBehavior } = require('./gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:8080';
const DAY = 86400000;
const T0 = new Date(2026, 10, 18, 10, 10, 0).getTime();   // a Wednesday mid-month, mid-morning
const HOSTILE = 'u\'2"<x>&amp;';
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
// A strip on screen, found by the words a parent reads next to it: the row's title, the field's label,
// or a class. And where a finger would land on an element, and whether that element is what is on top
// there. Defined before boot so they survive every reload.
function finder() {
  window.__seg = (s) => {
    const scope = document.querySelector(s.scope || '#sheet'); if (!scope) return null;
    const txt = (n) => (n ? n.textContent.trim() : null);
    let pool;
    if (s.row) pool = [...scope.querySelectorAll('.set-item')].filter((r) => txt(r.querySelector('.a')) === s.row).map((r) => r.querySelector('.seg'));
    else if (s.field) pool = [...scope.querySelectorAll('.field')].filter((f) => txt(f.querySelector('label')) === s.field).map((f) => f.querySelector('.seg'));
    else pool = [...scope.querySelectorAll(s.css || '.seg')];
    return pool[s.nth || 0] || null;
  };
  window.__aim = (el) => {
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
    return { x, y, onTop: r.width > 0 && r.height > 0 && !!hit && (hit === el || el.contains(hit)) };
  };
}
const settings = { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, log: 1, album: 1, health: 1, welcome: 1 } };
const BABY = {
  babies: [{ id: 'b1', name: 'Wren', birth: T0 - 40 * DAY, sex: 'F', routines: [], allergies: [], doctors: [] }],
  activeBabyId: 'b1', events: [], illnesses: [], settings,
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, notes: [], pregnancy: null,
};
const PREG = {
  babies: [], activeBabyId: null, events: [], illnesses: [], settings,
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, notes: [],
  pregnancy: { stage: 'expecting', dueDate: T0 + 100 * DAY, ownerUid: 'local', appts: [], symptoms: [] },
};
const SEXES = ['Prefer not to say', 'Girl', 'Boy'];
const SEX_ON = (id) => `[{"":"Prefer not to say",F:"Girl",M:"Boy"}[document.getElementById(${JSON.stringify(id)}).value]]`;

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

  const val = (js) => p.evaluate((j) => { const v = eval(j); return v === undefined ? '(undefined)' : JSON.parse(JSON.stringify(v)); }, js);
  const fin = async (pt) => {
    if (!pt) return false;
    await p.touchscreen.tap(pt.x, pt.y);
    await sleep(300);
    return pt.onTop ? true : 'covered';
  };
  // A finger on the button with these words in that strip. 'covered' if something else is on top at its
  // centre (or it has no size), false if there is no such strip or button.
  const tap = (s, label) => p.evaluate((s, t) => {
    const el = window.__seg(s); if (!el) return null;
    const bt = [...el.children].find((n) => n.textContent.trim() === t); return bt ? window.__aim(bt) : null;
  }, s, label).then(fin);
  // A finger on the first element in the sheet matching this selector, the same way.
  const tapEl = (css) => p.evaluate((c) => { const el = document.querySelector('#sheet ' + c); return el ? window.__aim(el) : null; }, css).then(fin);
  const present = (s) => p.evaluate((s) => !!window.__seg(s), s);
  const segCount = () => p.evaluate(() => document.querySelectorAll('#sheet .seg').length);
  const sheetSays = (t) => p.evaluate((t) => { const s = document.getElementById('sheet'); return !!s && s.textContent.includes(t); }, t);
  // Nobody signed in, read the way disablePush and pushSyncPrefs read it; only then do the real disablePush
  // and setGuardian stay on this device. The companion puts a user on a copy of window.LL for one
  // synchronous read, puts the real one back, and the same check has to see her.
  const SIGNED_OUT = '!(window.LL&&LL.auth&&LL.auth.currentUser)';
  const nobody = async (why) => {
    ok(`nobody is signed in, so ${why}`, (await val(SIGNED_OUT)) === true, await val(SIGNED_OUT));
    const seen = await p.evaluate((x) => {
      const had = 'LL' in window, old = window.LL;
      window.LL = Object.assign({}, old, { auth: { currentUser: { uid: 'staged' } } });
      try { return eval(x); } finally { if (had) window.LL = old; else delete window.LL; }
    }, SIGNED_OUT);
    ok('  (the companion: with a user staged for one read, the same check sees her)', seen === false, seen);
  };
  // The rule: the strip shows `all` in order, marks exactly what `on` (a page expression over the state)
  // says, and every button is inside the phone's width.
  const agrees = async (s, all, onExpr, when) => {
    const got = await p.evaluate((s) => {
      const el = window.__seg(s); if (!el) return null;
      const bs = [...el.children];
      return { all: bs.map((n) => n.textContent.trim()), on: bs.filter((n) => n.classList.contains('on')).map((n) => n.textContent.trim()),
        out: bs.filter((n) => { const r = n.getBoundingClientRect(); return r.width < 1 || r.left < -1 || r.right > innerWidth + 1; }).map((n) => n.textContent.trim()) };
    }, s);
    const on = await val(onExpr);
    ok(`  the strip shows its options and marks what the state says (${when})`,
      !!got && same(got.all, all) && same(got.on, on), { got: got && { all: got.all, on: got.on }, want: { all, on } });
    ok(`  and every button is inside a 320px phone (${when})`, !!got && got.out.length === 0, got && got.out);
  };
  // Mark a strip's element, to tell afterwards whether the form was redrawn under her.
  const mark = (s) => p.evaluate((s) => { const el = window.__seg(s); if (el) el.__kept = 1; return !!el; }, s);
  const kept = (s) => p.evaluate((s) => { const el = window.__seg(s); return !!el && el.__kept === 1; }, s);
  // Swap a handler for a recorder, so a tap that would reach the OS is seen, not made.
  const record = (names) => p.evaluate((ns) => { window.__rec = []; ns.forEach((n) => { window[n] = function () { window.__rec.push([n, Array.from(arguments)]); }; }); }, names);
  // Every option of a sex control, in an order that leaves where it started, and nothing redrawn.
  const sexRound = async (id, steps, when) => {
    const S = { css: '#' + id + 'Seg' };
    await mark(S);
    for (const [v, l] of steps) {
      const before = await val(`document.getElementById(${JSON.stringify(id)}).value`);
      ok(`"${l}" is tapped (${when}), the field holding ${JSON.stringify(before)} before`, before !== v && (await tap(S, l)) === true, before);
      ok(`  the field holds ${JSON.stringify(v)}`, (await val(`document.getElementById(${JSON.stringify(id)}).value`)) === v, await val(`document.getElementById(${JSON.stringify(id)}).value`));
      await agrees(S, SEXES, SEX_ON(id), `${when}, ${l} tapped`);
    }
    ok(`the form was never redrawn under her (${when}: the same strip, her other edits kept)`, await kept(S));
  };

  try {
    await boot(BABY);
    /* Both homes draw these tabs, and the first one is named for the way in: "All days" from Today, "Log" on
       the Home from before. Each run starts from a fresh page, turns the switch there if it has to (a reload
       forgets the turn), and says which bar it is on before it reads a tab. */
    for (const H of [
      { home: 'Today', off: false, bar: 'Today | Moments | Health', first: 'All days' },
      { home: 'the Home from before', off: true, bar: 'Home | Log | Album | Health', first: 'Log' },
    ]) {
      console.log(`\nA. Log's tabs, on ${H.home}`);
      await boot(BABY);
      if (H.off) await p.evaluate(() => { cubbyApplyConfig({ rollout: { homeAnswer: 'off' } }, true); go('home'); });
      await p.evaluate(() => go('log')); await sleep(400);
      const bar = await p.evaluate(() => [...document.querySelectorAll('.nav .nav-btn')].map((n) => n.innerText.trim()).join(' | '));
      ok(`this run is on ${H.home}: the bar says ${H.bar}`, bar === H.bar, bar);
      const S = { scope: '#scroll', css: '.seg.seg-full' }, ALL = [H.first, 'Rituals', 'Stats'];
      const ON = `[{log:${JSON.stringify(H.first)},rituals:"Rituals",stats:"Stats"}[logTab]]`;
      await agrees(S, ALL, ON, 'as it opens');
      ok(`before: the ${H.first} tab`, (await val('logTab')) === 'log', await val('logTab'));
      for (const [t, l] of [['stats', 'Stats'], ['rituals', 'Rituals'], ['log', H.first]]) {
        ok(`"${l}" is tapped`, (await tap(S, l)) === true);
        ok(`  the tab is ${t}`, (await val('logTab')) === t, await val('logTab'));
        await agrees(S, ALL, ON, l + ' tapped');
      }
    }
    // The sections below are the same code on both homes, so they run once, on the app as the code has it.
    await boot(BABY);
    console.log('\nB. Album\'s tabs');
    {
      await p.evaluate(() => go('album')); await sleep(400);
      const S = { scope: '#scroll', css: '.seg.seg-full' }, ALL = ['Photos', 'Moments', 'Keepsakes'];
      const ON = '[{photos:"Photos",milestones:"Moments",memories:"Keepsakes"}[albumTab]]';
      await agrees(S, ALL, ON, 'as it opens');
      ok('before: Photos', (await val('albumTab')) === 'photos', await val('albumTab'));
      for (const [t, l] of [['milestones', 'Moments'], ['memories', 'Keepsakes'], ['photos', 'Photos']]) {
        ok(`"${l}" is tapped`, (await tap(S, l)) === true);
        ok(`  the tab is ${t}`, (await val('albumTab')) === t, await val('albumTab'));
        await agrees(S, ALL, ON, l + ' tapped');
      }
      await p.evaluate(() => go('home')); await sleep(300);
    }
    console.log('\nC. the stage sheet');
    {
      await p.evaluate(() => openStageSheet()); await sleep(300);
      const S = {}, ALL = ['Baby', 'Child', 'Auto'];
      const ON = '[activeBaby().stageOverride==="baby"?"Baby":activeBaby().stageOverride==="child"?"Child":"Auto"]';
      await agrees(S, ALL, ON, 'as it opens');
      ok('before: no stage set by hand', (await val('activeBaby().stageOverride')) === '(undefined)', await val('activeBaby().stageOverride'));
      for (const [v, l] of [['child', 'Child'], ['auto', undefined], ['baby', 'Baby']]) {
        const label = l || 'Auto';
        ok(`"${label}" is tapped`, (await tap(S, label)) === true);
        ok(`  the baby's stage is ${v === 'auto' ? 'by age again' : v}`, (await val('activeBaby().stageOverride')) === (v === 'auto' ? '(undefined)' : v), await val('activeBaby().stageOverride'));
        await agrees(S, ALL, ON, label + ' tapped');
      }
      await p.evaluate(() => closeSheet());
    }
    console.log('\nD. the sex control (birth details, Add a baby, the first-run sheet)');
    {
      await p.evaluate(() => openBirthDetails()); await sleep(300);
      const S = { css: '#dSexSeg' };
      await agrees(S, SEXES, SEX_ON('dSex'), 'birth details, as it opens');
      ok('before: the field holds her saved sex, F', (await val('document.getElementById("dSex").value')) === 'F');
      await sexRound('dSex', [['M', 'Boy'], ['', 'Prefer not to say'], ['F', 'Girl']], 'birth details');
      // A value outside the three, as an old or broken markup would send it, is refused. The button is staged
      // beside the strip, not in it: the strip holds exactly the three.
      const X = { css: '#stagedSeg' };
      const stage = (args) => p.evaluate((a) => { const old = document.getElementById('stagedSeg'); if (old) old.remove();
        const el = document.getElementById('dSexSeg'), w = document.createElement('div'), x = document.createElement('button');
        w.id = 'stagedSeg'; x.type = 'button'; x.textContent = 'Staged'; x.dataset.act = 'pickSex'; x.dataset.args = JSON.stringify(a);
        w.appendChild(x); el.after(w); }, args);
      await stage(['dSex', 'X']);
      ok('a staged button carrying "X" is tapped', (await tap(X, 'Staged')) === true);
      ok('  and "X" never reaches the field', (await val('document.getElementById("dSex").value')) === 'F', await val('document.getElementById("dSex").value'));
      await agrees(S, SEXES, SEX_ON('dSex'), '"X" refused');
      await stage(['dSex', 'M']);
      ok('(the companion: the same staged button carrying "M" does land)', (await tap(X, 'Staged')) === true && (await val('document.getElementById("dSex").value')) === 'M', await val('document.getElementById("dSex").value'));
      await agrees(S, SEXES, SEX_ON('dSex'), 'the staged "M" landed');
      await p.evaluate(() => closeSheet());

      await p.evaluate(() => openAddBaby()); await sleep(300);
      await agrees({ css: '#bSexSeg' }, SEXES, SEX_ON('bSex'), 'a new baby, as it opens');
      ok('before: nothing chosen for a new baby', (await val('document.getElementById("bSex").value')) === '');
      await sexRound('bSex', [['M', 'Boy'], ['F', 'Girl'], ['', 'Prefer not to say']], 'Add a baby');
      await p.evaluate(() => closeSheet());

      // The first-run sheet folds the control under "More details". Closed, it is not drawn and a finger
      // cannot reach it (so it is never tapped closed); opened by a tap on its summary, it can be.
      await p.evaluate(() => openAddBaby({ onboarding: true })); await sleep(300);
      // One probe, read closed and then open, so "not drawn, out of reach" is a matcher seen to say the opposite.
      const fold = () => p.evaluate(() => { const d = document.querySelector('#sheet details.ob-more'), s = document.getElementById('bSexSeg');
        const bt = s && [...s.children].find((n) => n.textContent.trim() === 'Boy');
        return { found: !!d && !!s && d.contains(s), open: !!d && d.open, drawn: !!s && s.checkVisibility(), reach: !!bt && window.__aim(bt).onTop }; });
      const shut = await fold();
      ok('the first run: the sex control sits in "More details", closed, not drawn, out of a finger\'s reach', shut.found && shut.open === false && shut.drawn === false && shut.reach === false, shut);
      ok('"More details, optional" is tapped', (await tapEl('details.ob-more > summary')) === true);
      const opened = await fold();
      ok('  and it opens: the same probe finds the control drawn and within a finger\'s reach', opened.found && opened.open === true && opened.drawn === true && opened.reach === true, opened);
      await agrees({ css: '#bSexSeg' }, SEXES, SEX_ON('bSex'), 'the first run, opened');
      ok('before: nothing chosen on the first run', (await val('document.getElementById("bSex").value')) === '');
      await sexRound('bSex', [['M', 'Boy'], ['F', 'Girl'], ['', 'Prefer not to say']], 'the first run');
      await p.evaluate(() => closeSheet());
    }
    console.log('\nE. reminders');
    {
      // Readiness is the browser's and Firebase's to decide; staged here so the Gentle reminders strip draws.
      await p.evaluate(() => { window.pushSupported = () => true; });
      await record(['enablePush']);
      await p.evaluate(() => openReminders()); await sleep(300);
      const OO = ['On', 'Off'];
      // An On/Off pair, both ways from where it stands: each tap reads `key` before, sets it, and changes
      // nothing in `also` (each a page expression read before and after).
      const pair = async (S, ON, key, steps, also, name) => {
        for (const [l, v] of steps) {
          const was = await val(key), kept0 = await val(also);
          ok(`"${name}: ${l}" is tapped, ${JSON.stringify(was)} before`, !same(was, v) && (await tap(S, l)) === true, was);
          const now = await val(key), kept1 = await val(also);
          ok(`  ${name} is ${JSON.stringify(v)}, and nothing else moved`, same(now, v) && same(kept0, kept1), { now, before: kept0, after: kept1 });
          await agrees(S, OO, ON, `${name} ${l}`);
        }
      };
      const DOSES = await val('REMIND_LABEL.critical'), FEED = await val('REMIND_LABEL.feed');
      const doses = { row: DOSES }, feed = { row: FEED }, mode = { css: '.seg.rm-mode' };
      const FON = '[pushCfg().allow.feed?"On":"Off"]';
      ok(`the medicine row is titled "${DOSES}", the feed row "${FEED}"`, DOSES === 'Medicine doses' && FEED === 'Feeds', [DOSES, FEED]);
      await agrees(doses, OO, '[pushCfg().allow.critical?"On":"Off"]', 'medicine doses, as they open');
      await pair(doses, '[pushCfg().allow.critical?"On":"Off"]', 'pushCfg().allow.critical', [['Off', false], ['On', true]],
        '[pushCfg().allow.feed,pushCfg().allow.feature,pushCfg().allow.marketing]', DOSES);

      await agrees(feed, OO, FON, 'the feed reminder, as it opens');
      ok('before: no feed reminder, no mode strip', (await val('pushCfg().allow.feed')) === false && !(await present(mode)));
      ok(`"${FEED}: On" is tapped (setItem's strip)`, (await tap(feed, 'On')) === true);
      ok('  feed reminders are on, medicine doses untouched', (await val('pushCfg().allow.feed')) === true && (await val('pushCfg().allow.critical')) === true, await val('pushCfg().allow'));
      await agrees(feed, OO, FON, 'feed reminder on');
      const MODES = ['After the last feed', 'At set times'];
      const MON = '[pushCfg().remind.feedMode==="times"?"At set times":"After the last feed"]';
      await agrees(mode, MODES, MON, 'its mode, as it appears');
      ok('  the mode strip is a named group', (await p.evaluate(() => { const el = window.__seg({ css: '.seg.rm-mode' }); return el && el.getAttribute('role') + '|' + el.getAttribute('aria-label'); })) === 'group|When to remind you');
      ok('before: after the last feed', (await val('pushCfg().remind.feedMode')) === 'after', await val('pushCfg().remind.feedMode'));
      for (const [l, m] of [['At set times', 'times'], ['After the last feed', 'after']]) {
        ok(`"${l}" is tapped`, (await val('pushCfg().remind.feedMode')) !== m && (await tap(mode, l)) === true);
        ok(`  the mode is ${m}`, (await val('pushCfg().remind.feedMode')) === m, await val('pushCfg().remind.feedMode'));
        await agrees(mode, MODES, MON, l + ' tapped');
      }

      const dose = { row: 'Dose alerts in the app' }, DON = '[medAlertsMuted()?"Off":"On"]';
      await agrees(dose, OO, DON, 'dose alerts, as they open');
      ok('before: dose alerts on', (await val('medAlertsMuted()')) === false);
      ok('"Dose alerts: Off" is tapped', (await tap(dose, 'Off')) === true);
      ok('  dose alerts are off on this device', (await val('medAlertsMuted()')) === true);
      await agrees(dose, OO, DON, 'dose alerts off');
      ok('"Dose alerts: On" is tapped', (await tap(dose, 'On')) === true);
      ok('  and on again', (await val('medAlertsMuted()')) === false);
      await agrees(dose, OO, DON, 'dose alerts on');

      // News and offers are separate consents: each tap moves its own and never the other.
      const news = { row: 'New in Cubby' }, NON = '[pushCfg().allow.feature?"On":"Off"]';
      await agrees(news, OO, NON, 'news, as it opens');
      ok('before: no news (absence is never consent)', (await val('pushCfg().allow.feature')) === false);
      await pair(news, NON, 'pushCfg().allow.feature', [['On', true], ['Off', false]], '[pushCfg().allow.marketing,pushCfg().allow.critical,pushCfg().allow.feed]', 'New in Cubby');
      const offers = { row: 'Offers' }, OFON = '[pushCfg().allow.marketing?"On":"Off"]';
      ok('the Offers row is here in a browser (only the iPhone app leaves it out)', (await val('proHidden()')) === false && (await present(offers)));
      await agrees(offers, OO, OFON, 'offers, as they open');
      ok('before: no offers', (await val('pushCfg().allow.marketing')) === false);
      await pair(offers, OFON, 'pushCfg().allow.marketing', [['On', true], ['Off', false]], '[pushCfg().allow.feature,pushCfg().allow.critical,pushCfg().allow.feed]', 'Offers');

      const gentle = { row: 'Gentle reminders' }, GON = '[pushCfg().enabled?"On":"Off"]';
      await agrees(gentle, OO, GON, 'Gentle reminders, as they open');
      ok('before: Gentle reminders off on this phone', (await val('pushCfg().enabled')) === false);
      ok('"Gentle reminders: On" is tapped', (await tap(gentle, 'On')) === true);
      ok('  it asks this phone to turn reminders on (recorded: the real one asks the OS for permission)', same(await val('window.__rec'), [['enablePush', []]]), await val('window.__rec'));
      await agrees(gentle, OO, GON, 'Gentle reminders On, recorded, so the phone has not said yes');
      // As if the phone said yes: enabling ends with the flag set and the sheet drawn again.
      await p.evaluate(() => { pushCfg().enabled = true; persist(); openReminders(); }); await sleep(300);
      await agrees(gentle, OO, GON, 'Gentle reminders, as if the phone said yes');
      await nobody('the real Off changes only this device');
      ok('"Gentle reminders: Off" is tapped (the real disablePush)', (await tap(gentle, 'Off')) === true);
      ok('  reminders are off on this phone, and On was not asked again', (await val('pushCfg().enabled')) === false && same(await val('window.__rec'), [['enablePush', []]]), { enabled: await val('pushCfg().enabled'), rec: await val('window.__rec') });
      await agrees(gentle, OO, GON, 'Gentle reminders off');

      const quiet = { row: 'Quiet hours' }, QON = '[pushCfg().quietStart!==pushCfg().quietEnd?"On":"Off"]';
      await agrees(quiet, OO, QON, 'quiet hours, as they open');
      ok('before: quiet from 21:00 to 07:00', (await val('[pushCfg().quietStart,pushCfg().quietEnd]')).join() === '21,7', await val('[pushCfg().quietStart,pushCfg().quietEnd]'));
      ok('"Quiet hours: Off" is tapped', (await tap(quiet, 'Off')) === true);
      ok('  quiet hours are off', (await val('pushCfg().quietStart===pushCfg().quietEnd')) === true, await val('[pushCfg().quietStart,pushCfg().quietEnd]'));
      await agrees(quiet, OO, QON, 'quiet hours off');
      ok('"Quiet hours: On" is tapped', (await tap(quiet, 'On')) === true);
      ok('  and back to 21:00 to 07:00', (await val('[pushCfg().quietStart,pushCfg().quietEnd]')).join() === '21,7', await val('[pushCfg().quietStart,pushCfg().quietEnd]'));
      await agrees(quiet, OO, QON, 'quiet hours on');

      const med = { row: 'Medicine reminders' }, MEON = '[pushCfg().quietAllow.critical?"On":"Off"]';
      await agrees(med, OO, MEON, 'medicine in quiet hours, as it opens');
      await pair(med, MEON, 'pushCfg().quietAllow.critical', [['Off', false], ['On', true]], '[pushCfg().quietAllow.feed,pushCfg().allow.critical]', 'Medicine reminders in quiet hours');
      // The feed row's title appears twice: once in what to remind about, once in what reaches her at night.
      const nightFeed = { row: FEED, nth: 1 }, NFON = '[pushCfg().quietAllow.feed?"On":"Off"]';
      await agrees(nightFeed, OO, NFON, 'feeds in quiet hours, as it opens');
      await pair(nightFeed, NFON, 'pushCfg().quietAllow.feed', [['On', true], ['Off', false]], '[pushCfg().allow.feed,pushCfg().quietAllow.critical]', FEED + ' at night');
      await agrees(feed, OO, FON, 'and the feed reminder still says On');

      // Last, the feed reminder Off. Its mode strip and its night row go with it; the same matchers find
      // both just before, so their absence after is a real one.
      ok('before: the feed reminder is on, its mode strip and its night row are here', (await val('pushCfg().allow.feed')) === true && (await present(mode)) && (await present(nightFeed)));
      ok(`"${FEED}: Off" is tapped`, (await tap(feed, 'Off')) === true);
      ok('  feed reminders are off, medicine doses untouched', (await val('pushCfg().allow.feed')) === false && (await val('pushCfg().allow.critical')) === true, await val('pushCfg().allow'));
      await agrees(feed, OO, FON, 'feed reminder off');
      ok('  the mode strip is gone', !(await present(mode)));
      ok('  and so is the night row for feeds', !(await present(nightFeed)));
      await p.evaluate(() => closeSheet());
    }
    console.log('\nF. guardians');
    {
      // A two-member circle, staged: the second member's uid has quotes, brackets and an ampersand.
      await p.evaluate((h) => { window.LL = window.LL || {}; window.LL.members = { local: 'owner', [h]: 'member' }; window.LL.memberInfo = {}; }, HOSTILE);
      await nobody('the real setGuardian changes only this device');
      await p.evaluate(() => openGuardians()); await sleep(300);
      const me = { css: '.seg', nth: 0 }, them = { css: '.seg', nth: 1 }, OF = ['Off', 'On'];
      const GON = (u) => `[householdGuardians().indexOf(${JSON.stringify(u)})>=0?"On":"Off"]`;
      const both = async (when) => { await agrees(me, OF, GON('local'), 'mine, ' + when); await agrees(them, OF, GON(HOSTILE), 'theirs, ' + when); };
      ok('two members, two strips', (await segCount()) === 2);
      await both('as it opens');
      ok('before: I am the only guardian', same(await val('householdGuardians()'), ['local']), await val('householdGuardians()'));
      const first = await val('state.guardians');
      ok('"Off" is tapped for me, the only guardian', (await tap(me, 'Off')) === true);
      ok('  refused (the family needs one): nothing written, I am still the guardian', same(await val('state.guardians'), first) && same(await val('householdGuardians()'), ['local']), { was: first, now: await val('state.guardians') });
      await both('my Off refused');
      ok('"On" is tapped for me', (await tap(me, 'On')) === true);
      ok('  the household list is me', same(await val('state.guardians'), ['local']), await val('state.guardians'));
      await both('my On');
      for (const [l, want] of [['On', ['local', HOSTILE]], ['Off', ['local']], ['On', ['local', HOSTILE]]]) {
        const was = await val('state.guardians');
        ok(`"${l}" is tapped for the second member`, !same(was, want) && (await tap(them, l)) === true, was);
        ok(`  the household list is ${JSON.stringify(want)}${want.length > 1 ? ', their uid exactly as written' : ''}`, same(await val('state.guardians'), want), await val('state.guardians'));
        await both(`their ${l}`);
      }
      ok('before: two strips, and no line saying I cannot change this', (await segCount()) === 2 && !(await sheetSays('Only a current guardian can change this')));
      ok('"Off" is tapped for me, with a second guardian', (await tap(me, 'Off')) === true);
      ok('  the household list is them alone, their uid exactly as written', same(await val('state.guardians'), [HOSTILE]), await val('state.guardians'));
      ok('  I am no longer a guardian, so no strips', (await segCount()) === 0 && (await val('isGuardian()')) === false, await segCount());
      ok('  and the sheet says only a current guardian can change this', await sheetSays('Only a current guardian can change this'));
      await p.evaluate(() => { closeSheet(); delete window.LL.members; delete window.LL.memberInfo; });
    }

    await boot(PREG);
    console.log('\nG. the guess game');
    {
      await p.evaluate(() => openGuessGame()); await sleep(300);
      const GB = ['🎀 Girl', '💙 Boy'], TW = ['One of each', 'Two girls', 'Two boys'];
      const guess = { field: 'Your guess' }, twins3 = { css: '.seg', nth: 2 };
      ok('three strips: a guess, a reveal, and twins', (await segCount()) === 3);
      await agrees(guess, GB, '[]', 'the guess, as it opens');
      await agrees(twins3, TW, '[]', 'twins, as it opens');
      for (const [g, l, said] of [['F', '🎀 Girl', 'You guessed a girl'], ['M', '💙 Boy', 'You guessed a boy']]) {
        const mine = await val('myGuess()');
        ok(`before: no guess of mine, the guess strip is here`, (mine === null || mine === '(undefined)') && (await present(guess)), mine);
        ok(`"${l}" is tapped`, (await tap(guess, l)) === true);
        ok(`  my guess is ${g}`, (await val('(myGuess()||{}).guess')) === g, await val('state.pregnancy.guesses'));
        ok(`  and the sheet says "${said}"`, await sheetSays(said));
        ok('  two strips now: the reveal, and twins', (await segCount()) === 2 && !(await present(guess)));
        // Cleared, so the next guess goes through the strip again (one guess each; Change is a link, not this strip).
        if (g === 'F') { await p.evaluate(() => { state.pregnancy.guesses = []; openGuessGame(); }); await sleep(300); }
      }
      // The owner's reveal: every value, undone between, the strips read fresh each time.
      const one = { css: '.seg', nth: 0 }, twins = { css: '.seg', nth: 1 };
      const REVEALS = [[one, GB, '💙 Boy', 'M'], [twins, TW, 'One of each', 'MF'], [twins, TW, 'Two girls', 'FF'], [twins, TW, 'Two boys', 'MM'], [one, GB, '🎀 Girl', 'F']];
      for (let i = 0; i < REVEALS.length; i++) {
        const [S, ALL, l, v] = REVEALS[i];
        ok(`before: nothing revealed, the reveal and twins strips are here`, (await val('state.pregnancy.knownSex||""')) === '' && (await segCount()) === 2, await val('state.pregnancy.knownSex'));
        await agrees(S, ALL, '[]', 'before ' + l);
        ok(`"${l}" is tapped in the reveal`, (await tap(S, l)) === true);
        ok(`  revealed: ${v}`, (await val('state.pregnancy.knownSex')) === v, await val('state.pregnancy.knownSex'));
        ok('  the sheet says so, and the reveal strips are gone', (await p.evaluate((v) => document.getElementById('sheet').textContent.includes(sexCelebration(v).head), v)) && (await segCount()) === 0);
        if (i < REVEALS.length - 1) { await p.evaluate(() => hideReveal()); await sleep(300); }
      }
      await p.evaluate(() => closeSheet());

      // Welcoming the baby: the sex control is filled in from the reveal, and every option still works.
      await p.evaluate(() => openWelcomeBaby()); await sleep(300);
      ok('the welcome sheet: the reveal said a girl, so the field holds F', (await val('document.getElementById("wbSex").value')) === 'F', await val('document.getElementById("wbSex").value'));
      await agrees({ css: '#wbSexSeg' }, SEXES, '["Girl"]', 'welcoming the baby, Girl marked as it opens');
      await sexRound('wbSex', [['M', 'Boy'], ['', 'Prefer not to say'], ['F', 'Girl']], 'welcoming the baby');
      await p.evaluate(() => closeSheet());
    }
    console.log('\nH. gentle mode');
    {
      await p.evaluate(() => openGentleMode()); await sleep(300);
      const OF = ['Off', 'On'], loss = { row: 'Pregnancy after loss' }, qm = { row: 'Quiet mode' };
      const LON = '[pregGentle().afterLoss?"On":"Off"]', QON = '[pregGentle().noNumbers?"On":"Off"]';
      const G = '[!!pregGentle().afterLoss,!!pregGentle().noNumbers]';
      await agrees(loss, OF, LON, 'after loss, as it opens'); await agrees(qm, OF, QON, 'quiet mode, as it opens');
      ok('before: both off', same(await val(G), [false, false]), await val(G));
      for (const [S, name, i, l, v] of [[loss, 'Pregnancy after loss', 0, 'On', true], [qm, 'Quiet mode', 1, 'On', true], [loss, 'Pregnancy after loss', 0, 'Off', false], [qm, 'Quiet mode', 1, 'Off', false]]) {
        const was = await val(G), want = was.slice(); want[i] = v;
        ok(`"${name}: ${l}" is tapped`, was[i] !== v && (await tap(S, l)) === true, was);
        ok(`  ${name} is ${l}, the other untouched`, same(await val(G), want), { was, now: await val(G) });
        await agrees(loss, OF, LON, `after loss, ${name} ${l}`); await agrees(qm, OF, QON, `quiet mode, ${name} ${l}`);
      }
      await p.evaluate(() => closeSheet());
    }
    console.log('\nI. conditions');
    {
      await p.evaluate(() => openManageConditions()); await sleep(300);
      const OF = ['Off', 'On'], CONDS = await val('PREG_CONDS.map(c=>[c.key,c.label])'), V = 'PREG_CONDS.map(c=>condOn(c.key))';
      ok('a strip for every condition', (await segCount()) === CONDS.length, CONDS.length);
      for (const [k, l] of CONDS) await agrees({ row: l }, OF, `[condOn(${JSON.stringify(k)})?"On":"Off"]`, l + ', as it opens');
      ok('before: every condition off', (await val(V)).every((x) => x === false), await val(V));
      for (let i = 0; i < CONDS.length; i++) {
        const [k, l] = CONDS[i];
        for (const [b2, v] of [['On', true], ['Off', false]]) {
          const was = await val(V), want = was.slice(); want[i] = v;
          ok(`"${l}: ${b2}" is tapped`, was[i] !== v && (await tap({ row: l }, b2)) === true, was);
          ok(`  ${k} is ${b2.toLowerCase()}, no other condition moved`, same(await val(V), want), { was, now: await val(V) });
          await agrees({ row: l }, OF, `[condOn(${JSON.stringify(k)})?"On":"Off"]`, `${l} ${b2}`);
        }
      }
      await p.evaluate(() => closeSheet());
    }
    console.log('\nJ. glucose timing');
    {
      await p.evaluate(() => { openGlucoseLog(); setGlucoseCtx('post1-breakfast'); }); await sleep(300);
      const S = { field: 'How long after eating?' }, ALL = ['1 hour', '2 hours'], ON = '[glucoseDraft.timing==="2"?"2 hours":"1 hour"]';
      await agrees(S, ALL, ON, 'after breakfast, as it opens');
      ok('before: one hour after breakfast', (await val('glucoseDraft.context')) === 'post1-breakfast');
      ok('"2 hours" is tapped', (await tap(S, '2 hours')) === true);
      ok('  two hours after breakfast', (await val('glucoseDraft.timing')) === '2' && (await val('glucoseDraft.context')) === 'post2-breakfast', await val('glucoseDraft'));
      await agrees(S, ALL, ON, '2 hours tapped');
      ok('"1 hour" is tapped', (await tap(S, '1 hour')) === true);
      ok('  one hour again', (await val('glucoseDraft.context')) === 'post1-breakfast', await val('glucoseDraft'));
      await agrees(S, ALL, ON, '1 hour tapped');
      await p.evaluate(() => closeSheet());
    }
    console.log('\nK. nausea');
    {
      await p.evaluate(() => openNausea()); await sleep(300);
      const S = { field: 'Could you keep fluids down?' }, ALL = ['Yes', 'No'], ON = '[nzFluids?"Yes":"No"]';
      await agrees(S, ALL, ON, 'as it opens');
      ok('before: yes', (await val('nzFluids')) === true);
      await mark(S);
      ok('"No" is tapped', (await tap(S, 'No')) === true);
      ok('  no', (await val('nzFluids')) === false);
      await agrees(S, ALL, ON, 'No tapped');
      ok('"Yes" is tapped', (await tap(S, 'Yes')) === true);
      ok('  yes', (await val('nzFluids')) === true);
      await agrees(S, ALL, ON, 'Yes tapped');
      ok('the form was never redrawn under her', await kept(S));
      await p.evaluate(() => closeSheet());
    }
    ok('no page error', errs.length === 0, errs);
  } finally { await b.close(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(fail ? 'SEG-TAPS: FAIL' : 'SEG-TAPS: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
