/* The new Today, its bar, and logging that remembers (app/today.js), behind two switches. Today and its bar are on in the
 * code, logging that remembers is off in it, and config/app can turn either (rollout.homeAnswer, rollout.logRemembers).
 *
 *   off      switched off through config/app, the way back: nothing of today.js runs on any screen, the old bar and the gear are there.
 *            As the code has them: Today and its bar, and nothing of logging that remembers
 *   today    the answer, who logged, the hand-off line, Bo's day, and no medicine in any of them
 *   greet    the greeting, and no line under it: the count of feeds stays on today's Home only
 *   who      a newborn, twins, a toddler, a loss with a child at home, a pregnancy
 *   rhythm   the rhythm card and the wake-window line under the answer: how long the baby has been awake is said once
 *   kept     everything today's Home can draw is on the new Today, and what she taps leads to the same place
 *   changed  How Bo has changed: once a week in the rhythm's place, away until tomorrow with ×, never after a loss
 *   settings from the picture to Night and to Log out, by finger; the two pages left as they were keep their gear
 *   doors    Log is gone from the bar and whole behind Today; Bo's picture opens what the gear did
 *   words    six sentences that name the photos' place or the log's page say what the bar says: Moments and All days, or the Album and Log
 *   side     a feed opens on the other side and says why; water and solids wait before six months
 *   nap      one tap starts it, a real finger on Undo takes it back, the two corrections; links and twins still ask
 *   scene    a small painting beside the greeting, mornings and evenings only; never over a timer, a loss, or a gap where it did not load;
 *            none on a short page (under 720 high), by the height she arrived with
 *   hours    one pinned day, each of its four parts on purpose: what the top says, and every gap of every state on the contract
 *   arrive   the top is chosen when she arrives (the app opened, back from another tab, back after twenty minutes), never by a repaint;
 *            a page drawn while nobody was looking has waited from then
 *   note     one note at a time, in one place: the note about the picture and the wake-window line take turns under the quick logs, and no tile moves
 *   tiles    what is whole above the bar when she opens it, at night and in the morning, on a 390 x 844 phone and a 375 x 667 one
 *   preg     a pregnancy beside a child at home: begun or closed on another phone, another member's shared with her, and the door
 *            that starts one with his on her screen: hers comes up and nothing is started, or a line says to wait
 *   fit      320 and 390, light and Night, large text: nothing runs off the side, every new button is a finger wide
 *
 *   node test/new-home.test.js [<base url of this tree's server>] [--self-test]     ONLY=side,nap
 *   --self-test: each broken copy of the app turns its own rows red
 * Fictional family (Bo, Ada, Maya, Sam). The clock stands at 14:13, so no row depends on the hour it runs; hours and arrive
 * pin the day as well (Wednesday 16 December 2026) and take the hours that differ one by one.
 */
'use strict';
const fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const { downloadBehavior } = require('../tools/gate_downloads.js');
const { tapEl, tapAt } = require('./helpers/real-tap.js');
const { code: GAPS, offContract } = require('../tools/stack_contract.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv.slice(2).find((a) => /^http/.test(a)) || 'http://localhost:8080';
const SELF_TEST = process.argv.includes('--self-test'), ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const H = 3600000, D = 86400000, M = 60000, ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const at = (h, m, d) => { const x = new Date(); x.setHours(h, m || 0, 0, 0); return x.getTime() - (d || 0) * D; };
const NOW = at(14, 13), ON = { homeAnswer: 'all', logRemembers: 'all' }, OFF = { homeAnswer: 'off', logRemembers: 'off' };   // what config/app would say; { code: true } asks nothing of it

/* What today.js may still be asked while it is off: the switches themselves. */
const SWITCHES = ['todayOn', 'logRemembersOn'];
const TODAY_SRC = fs.readFileSync(path.join(ROOT, 'app/today.js'), 'utf8'), fnsOf = (src) => [...src.matchAll(/^function (\w+)\(/gm)].map((m) => m[1]);
const TODAY_FNS = fnsOf(TODAY_SRC).filter((f) => !SWITCHES.includes(f));
/* The part of today.js that is logging that remembers: its own switch, and off in the code. */
const REMEMBERS = fnsOf(TODAY_SRC.slice(TODAY_SRC.indexOf('/* ---- logging that remembers ---- */')));

let n = 0;
const ev = (type, time, x) => Object.assign({ id: 'e' + (n++), type, babyId: 'b1', time, authorId: 'local' }, x);
const bottle = (t, a, x) => ev('feed', t, Object.assign({ method: 'bottle', amount: a, unit: 'ml', content: 'breastmilk' }, x));
const nurse = (t, side, x) => ev('feed', t, Object.assign({ method: 'breast', side, dur: 15 * M }, x));
const nap = (a, b, x) => ev('sleep', a, Object.assign({ end: b }, x));
const nappy = (t, kind, x) => ev('diaper', t, Object.assign({ kind }, x));
const SAM = { authorId: 'uidSam' };
const day = () => [bottle(at(13, 5), 110, SAM), nappy(at(12, 40), 'wet', SAM), ev('medicine', at(12, 50), Object.assign({ medName: 'Vitamin D drops', dose: 1, unit: 'drop' }, SAM)),
  nap(at(11, 10), at(12, 35)), nurse(at(10, 40), 'left'), nappy(at(9, 50), 'both'), nap(at(8, 55), at(9, 45)), nurse(at(7, 20), 'right'), nappy(at(7, 5), 'wet'), nurse(at(3, 5), 'left'), nurse(at(20, 0, 1), 'right')];
const family = (x) => Object.assign({
  babies: [{ id: 'b1', name: 'Bo', birth: NOW - 96 * D, sex: 'M', routines: [], allergies: [], country: 'us', feedType: 'combo' }], activeBabyId: 'b1', events: day(),
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'us' }, meds: [], timers: {}, milestones: [], photos: [], vaccines: {}, illnesses: [], notes: [], pregnancy: null }, x);
const ada = { id: 'b2', name: 'Ada', birth: NOW - 96 * D, sex: 'F', routines: [], allergies: [], country: 'us', feedType: 'combo' };
const DUE = { id: 'm1', babyId: 'b1', name: 'Vitamin D drops', dose: '1', unit: 'drop', pattern: { type: 'daily', times: ['13:40'] }, remind: true, active: true, createdAt: NOW - 3 * D };
const expecting = () => family({ babies: [], activeBabyId: null, events: [], pregnancy: { createdAt: NOW - 100 * D, lmp: NOW - 168 * D, dueDate: NOW + 112 * D, stage: 'pregnant' } });

function runner(browser, broken) {
  const out = { pass: 0, fail: 0, red: [], lines: [] };
  const ok = (name, c, x) => { if (c) { out.pass++; out.lines.push('  ok   ' + name); } else { out.fail++; out.red.push(name); out.lines.push('  FAIL ' + name + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 400) : '')); } };
  const open = async (o) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: downloadBehavior() }), p = await ctx.newPage();
    p.on('pageerror', (e) => ok('no error on the page', false, e.message)); await p.setBypassServiceWorker(true);
    await p.setViewport({ width: o.width || 390, height: o.height || 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: o.night ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
    if (broken || o.block) { await p.setRequestInterception(true); p.on('request', (r) => { const u = new URL(r.url()).pathname, f = u === '/app/' ? 'app/index.html' : u.slice(1);
      if (o.block && u.includes(o.block)) r.abort(); else if (broken && f === broken.file) r.respond({ status: 200, contentType: f.endsWith('.js') ? 'text/javascript' : 'text/html', body: broken.body }); else r.continue(); }); }
    // hidden: the page is drawn while nobody is looking (a tab opened behind another); __look() is her first look at it
    if (o.hidden) await p.evaluateOnNewDocument(() => { let h = true; Object.defineProperty(document, 'hidden', { get: () => h, configurable: true });
      Object.defineProperty(document, 'visibilityState', { get: () => (h ? 'hidden' : 'visible'), configurable: true }); window.__look = () => { h = false; document.dispatchEvent(new Event('visibilitychange')); }; });
    // seeded before the app boots; the clock runs from 14:13
    await p.evaluateOnNewDocument((s, shift, seen, store) => {
      const R = Date; function F(...a) { return a.length ? new R(...a) : new R(R.now() + shift); } F.prototype = R.prototype; F.now = () => R.now() + shift; F.parse = R.parse; F.UTC = R.UTC; window.Date = F;
      if (sessionStorage.getItem('t-seeded')) return; sessionStorage.setItem('t-seeded', '1');
      localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local');
      localStorage.setItem('cubby-seen-local', JSON.stringify(Object.assign({ tip_getstarted: 1, tip_logguide: 1, home: 1, log: 1, album: 1 }, seen)));
      Object.keys(store).forEach((k) => localStorage.setItem(k, store[k]));
    }, o.state || family(), (o.at || NOW) - Date.now(), o.seen || {}, o.store || {});
    await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await p.waitForFunction(() => document.querySelector('.topbar') && typeof state !== 'undefined' && !document.querySelector('.boot'), { timeout: 20000 });
    await p.evaluate((cfg, away, one) => {
      window.LL = window.LL || {}; LL.members = one ? { local: 'owner' } : { local: 'owner', uidSam: 'caregiver' }; LL.memberInfo = { uidSam: { name: 'Sam' }, local: { name: 'Maya' } };
      if (cfg) cubbyApplyConfig({ rollout: cfg }, true); _awaySince = away; closeSheet(); render();
    }, o.code ? null : o.off ? OFF : (o.rollout || ON), (o.at || NOW) - 3 * H, !!o.one);
    await sleep(250); p.done = () => ctx.close(); return p;
  };
  const text = (p, sel) => p.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.innerText.replace(/\s+/g, ' ').trim()).join(' | '), sel);
  const run = (p, js) => p.evaluate((j) => { (0, eval)(j); }, js);
  const bar = (p) => text(p, '.nav-btn');
  /* She has answered the note about the picture. Until she has, it is up on every Today here that has no other line of its
     shape (section note is about the two): the rows that count such lines are for her who has. */
  const KNOWS = { tip_picturedoor: 1 };
  // The page's clock moved on by so many minutes, on top of where it stands. A repaint is asked for separately.
  const TICK = (mins) => { const R = Date, sh = mins * 60000; function F(...a) { return a.length ? new R(...a) : new R(R.now() + sh); } F.prototype = R.prototype; F.now = () => R.now() + sh; F.parse = R.parse; F.UTC = R.UTC; window.Date = F; };
  const D0 = new Date(2026, 11, 16).getTime(), clock = (h, m) => D0 + h * H + (m || 0) * M;   // Wednesday 16 December 2026
  const S = {
    async off() {
      const walk = async (p, doors) => { const r = await p.evaluate((fns, doors) => { // every function of today.js trips a wire
        const hit = new Set(); fns.forEach((f) => { const real = window[f]; window[f] = function () { hit.add(f); return real.apply(this, arguments); }; });
        doors.forEach((d) => { if (/^(go|preg|setLog)/.test(d)) closeSheet(); (0, eval)(d); render(); });
        return { hit: [...hit], td: document.querySelectorAll('[class^="td-"],[class*=" td-"],.home-answer').length };
      }, TODAY_FNS, doors); return r; };
      const DOORS = ["go('home')", "go('log')", "setLogTab('rituals')", "setLogTab('stats')", "go('album')", "go('health')", 'openBabySheet()', 'openFeed()', 'openSleep()', 'openQuickLog()', 'openPastSleep(true)', "go('home')"];
      for (const [k, st, doors, nav] of [['a full day', family({ timers: { b1: { sleep: { start: NOW - 3 * M } } } }), DOORS, 'Home | Log | Album | Health'], ['a loss', family({ lossHolding: { at: NOW - D, by: 'local' } }), DOORS, 'Home | Log | Album | Health'],
        ['a pregnancy', expecting(), ["pregGo('week')", "pregGo('moments')", "pregGo('care')"], 'Home | Moments | Care']]) {
        const p = await open({ off: true, state: st }), b = await bar(p), gear = await p.evaluate(() => !!document.querySelector('.topbar [aria-label="settings"]')), r = await walk(p, doors);
        ok(`off, ${k}: the bar is ${nav}, with the gear`, b === nav && gear, { b, gear }); ok(`off, ${k}: nothing of the new screens runs`, !r.hit.length && !r.td, r); await p.done();
      }
      const p = await open({}), r = await walk(p, DOORS); ok('(the same wires do trip when the switches are on)', r.hit.includes('todayHome') && r.hit.includes('rememberSide') && r.td > 0, r); await p.done();
      // As the code has the switches, with config/app saying nothing: Today and its bar for everyone, logging that remembers for nobody.
      ok('(logging that remembers is a part of today.js this can tell apart)', REMEMBERS.length >= 5 && REMEMBERS.includes('rememberSide') && REMEMBERS.includes('tapSleep') && !REMEMBERS.includes('todayHome'), REMEMBERS);
      const c = await open({ code: true, state: family({ timers: { b1: { sleep: { start: NOW - 3 * M } } } }) }), cb = await bar(c), gear = await c.evaluate(() => !!document.querySelector('.topbar [aria-label="settings"]')), cr = await walk(c, DOORS);
      ok('as the code has it: the new Today and the bar Today | Moments | Health, without the gear', cb === 'Today | Moments | Health' && !gear && cr.hit.includes('todayHome') && cr.td > 0, { cb, gear, hit: cr.hit });
      ok('as the code has it: nothing of logging that remembers runs', !cr.hit.some((f) => REMEMBERS.includes(f)), cr.hit.filter((f) => REMEMBERS.includes(f))); await c.done();
    },
    async today() {
      const p = await open({ state: family({ meds: [DUE] }) }), a = await text(p, '.td-answer');
      ok('the answer: awake since her last sleep ended', /^Bo has been awake since 12:35 PM\./.test(a), a);
      ok('under it the last feed and the last nappy, how long ago, when, and who', /Bottle, 110 ml 1h 8m ago 1:05 PM · Sam/.test(a) && /Nappy, wet 1h 33m ago 12:40 PM · Sam/.test(a), a);
      ok('and the side she last nursed on, when the last feed was a bottle, at the time she came off (10:40 and 15 minutes)', /Last nursed on the left, 10:55 AM/.test(a), a);
      // The same feed while it was the last one: its own row gave that time. And a day is counted from then, not from when she began.
      const own = await open({ state: family({ events: day().filter((e) => e.method !== 'bottle') }) }), qa = await text(own, '.td-answer'); await own.done();
      ok('the time that feed\'s own row gave while it was the last one, with no line under it', /Nursed, left, 15m 3h 18m ago 10:55 AM/.test(qa) && !/Last nursed/.test(qa), qa);
      const dayOn = async (min) => { const r = await open({ state: family({ events: [bottle(at(13, 5), 110), nurse(NOW - D - min * M, 'right')] }) }), t = await text(r, '.td-answer'); await r.done(); return t; };
      const within = await dayOn(13), past = await dayOn(20);
      ok('23h 58m after she came off (24h 13m after she began) the line is there', /Last nursed on the right, 2:15 PM/.test(within), within);
      ok('and 24h 5m after, it is gone', /Bottle, 110 ml/.test(past) && !/Last nursed/.test(past), past);
      ok('and the last sleep, how long it was', /Slept, 1h 25m 1h 38m ago 12:35 PM · you/.test(a), a);
      const h = await text(p, '.td-handoff'); ok('the hand-off line: what Sam logged, in words, and only feeds, sleeps and nappies', h === 'While you were away, Sam logged a feed and a nappy.', h);
      const home = await p.evaluate(() => { const c = document.querySelector('.home-answer').cloneNode(true); const due = [...c.querySelectorAll('.alert-pill,.pill,[class*="alert"]')].filter((e) => /due/.test(e.textContent)); due.forEach((e) => e.remove()); return { due: due.length, rest: c.textContent }; });
      ok('(a dose is due, and its card is still on Home)', home.due > 0, home.due); ok('apart from that card no medicine is named on Home', !/Vitamin|drops/i.test(home.rest), (home.rest.match(/[\s\S]{0,60}(Vitamin|drops)[\s\S]{0,30}/i) || [])[0]);
      const order = await p.evaluate(() => { const y = (s) => { const e = document.querySelector(s); return e ? e.getBoundingClientRect().top : -1; }; return [y('.td-handoff'), y('.td-answer'), y('.actions'), y('.tl-item'), y('.td-doors')]; });
      ok('in this order: hand-off, answer, quick logs, her day, the doors', order.every((v, i) => v > 0 && (!i || v > order[i - 1])), order);
      const tot = await text(p, '.td-day .day-sum'); ok('the totals of today stand beside her day', tot === '4 feeds · 2h 15m sleep · 3 nappies', tot);
      const rows = () => p.evaluate(() => document.querySelectorAll('.home-answer .tl-item').length); ok('her day opens on five entries', (await rows()) === 5, await rows());
      await tapEl(p, '.td-more').catch(() => 0); await run(p, 'todayMore()'); const all = await rows(); ok('and shows the whole day, without the medicine', all === 9, all); ok('and says where the rest is', /The rest of today is in All days\./.test(await text(p, '.td-none')), await text(p, '.td-none'));
      await p.done();
      const q = await open({ one: true }), w = await text(q, '.td-when'); ok('alone in her circle, no row says "you"', w.includes('ago') && !/you/.test(w), w); await q.done();
      const m = await open({ state: family({ events: [ev('medicine', at(12, 50), Object.assign({ medName: 'Vitamin D drops', dose: 1, unit: 'drop' }, SAM))] }) }), ml = await text(m, '.td-handoff'), ma = await text(m, '.td-answer');
      ok('Sam gave only a medicine: the line says that something was logged, never what, and the answer nothing', ml === 'While you were away, Sam logged something for Bo.' && /^Nothing logged yet\./.test(ma), { ml, ma }); await m.done();
      const o = await open({ state: family({ events: [nappy(at(13, 30), 'wet'), nappy(at(12, 40), 'wet', SAM)] }) }), ol = await text(o, '.td-handoff'); ok('her own entries are no news to her', ol === 'While you were away, Sam logged a nappy.', ol); await o.done();
      const d1 = await open({ state: family({ events: [ev('medicine', at(12, 50), { medName: 'Vitamin D drops', dose: 1, unit: 'drop' })] }) }); ok('a dose she gave herself is no news to her either', !(await d1.$('.td-handoff')), await text(d1, '.td-handoff')); await d1.done();
      const g = await open({ state: family({ events: [nappy(NOW - 2 * H, 'wet'), nap(NOW - 30 * H, NOW - 20 * H)] }) }), t = await text(g, '.td-answer h2'); ok('a sleep that ended yesterday is not counted on as awake', t === 'The last things logged for Bo.', t); await g.done();
    },
    async greet() {
      // Founder, 26 Dec: the new Today keeps the greeting and drops the small line under it; its numbers are in Bo's day and in the answer.
      // Nothing was logged since she last looked, because an away sentence would hide that line on both homes and the row would prove nothing.
      const look = async (o) => { const p = await open(o); await run(p, '_awaySince=now();render()'); await sleep(200);
        const r = await p.evaluate(() => { const t = (q) => { const e = document.querySelector(q); return e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; };
          return { greet: t('.td-greet') || t('.greeting'), sub: t('.greeting-sub'), away: t('.td-handoff') + t('.away-card'), home: t('#scroll') }; }); await p.done(); return r; };
      const off = await look({ off: true }), on = await look({}), LINE = /logged today|slept ~|A fresh day with|you've got this/;
      ok('(nobody logged since she last looked, so no away sentence stands in the line\'s place)', !off.away && !on.away, { off: off.away, on: on.away });
      ok('today\'s Home counts the feeds under the greeting', /^4 feeds logged today/.test(off.sub), off.sub);
      ok('the new Today says the same greeting', /^Good afternoon/.test(on.greet) && on.greet === off.greet, { on: on.greet, off: off.greet });
      ok('and no line under it: no count, no "slept recently", no "fresh day"', !on.sub && !LINE.test(on.home), on.sub || (on.home.match(/.{0,40}(logged today|slept ~|A fresh day with|you've got this).{0,20}/) || [])[0]);
    },
    async who() {
      const look = async (o) => { const p = await open(o), r = { a: await text(p, '.td-answer'), home: await text(p, '#scroll'), bar: await bar(p), h: await text(p, '.td-handoff') }; r.p = p; return r; };
      let r = await look({ state: family({ events: [] }) }); ok('a newborn before the first log: one line, and her quick logs under it', r.a === 'Nothing logged yet. Start with whatever just happened.' && /Quick log/.test(r.home) && !/not yet/i.test(r.home.replace('Nothing logged yet.', '')), r.a); await r.p.done();
      r = await look({ state: family({ babies: [family().babies[0], ada], events: day().concat(bottle(at(12, 50), 90, Object.assign({ babyId: 'b2' }, SAM))), timers: { b2: { sleep: { start: at(13, 20) } } } }) });
      ok('twins: the one on the screen in full, the other in a line', /^Bo has been awake/.test(r.a) && /Ada fed 12:50 PM, asleep since 1:20 PM/.test(r.a), r.a); ok('twins: the hand-off line says what was whose', r.h === 'While you were away, Sam logged a feed and a nappy for Bo, and a feed for Ada.', r.h);
      await run(r.p, `state.events.push({id:'x1',type:'diaper',kind:'wet',babyId:'b2',time:now()-3600000,authorId:'uidSam'});render()`); const even = await text(r.p, '.td-handoff'); ok('twins: the same for both is said once', even === 'While you were away, Sam logged a feed and a nappy each for Bo and Ada.', even);
      await tapEl(r.p, '.td-other'); await sleep(300); const t = await text(r.p, '.td-answer h2'); ok('twins: a tap turns to the other', t === 'Ada is asleep.', t); await r.p.done();
      r = await look({ state: family({ babies: [Object.assign({}, family().babies[0], { birth: NOW - 800 * D })], events: [nap(at(11), at(12, 35)), nurse(NOW - 60 * D, 'left'), nappy(NOW - 5 * D, 'wet')] }) });
      ok('a toddler: the last nap, and no feeds or nappies nobody logs any more', r.a === 'Bo has been awake since 12:35 PM. Slept, 1h 35m 1h 38m ago 12:35 PM · you' && !/not yet/i.test(r.home), r.a); await r.p.done();
      r = await look({ state: family({ lossHolding: { at: NOW - D, by: 'local' } }) }); ok('a loss: today\'s quiet home, none of the new answer', !r.a && !r.h && /Cubby is keeping things quiet for you/.test(r.home) && /Last feed/.test(r.home), { a: r.a, h: r.h });
      ok('a loss: with the new bar, and the way to every day', r.bar === 'Today | Moments | Health' && /All days/.test(r.home), r.bar);
      const lane = await r.p.evaluate(() => ({ empty: !!document.querySelector('#scroll .note-empty'), line: (document.querySelector('#scroll .note-empty .qod') || {}).innerText || '' }));
      ok('(a loss: the Notes card is empty, which is where the daily line would stand)', lane.empty, lane); ok('a loss: the daily line stays away from her quiet home', !lane.line, lane.line); await r.p.done();
      // The quiet state is kept for one parent at a time (lossHolding by uid): hers is the quiet home, the other parent's Today is whole.
      r = await look({ state: family({ lossHolding: { local: { at: NOW - D } } }) }); const gear = !!(await r.p.$('.topbar [aria-label="settings"]'));
      ok('a loss, kept quiet for her alone: the same quiet home, the new bar, the way to every day, and the gear', !r.a && !r.h && /Cubby is keeping things quiet for you/.test(r.home) && r.bar === 'Today | Moments | Health' && /All days/.test(r.home) && gear, { a: r.a, h: r.h, bar: r.bar, gear }); await r.p.done();
      r = await look({ state: family({ lossHolding: { uidSam: { at: NOW - D } } }) });
      ok('a loss kept quiet for the other parent: her own Today is the new one, whole', /^Bo has been awake since 12:35 PM\./.test(r.a) && !/keeping things quiet/.test(r.home) && r.bar === 'Today | Moments | Health', { a: r.a, bar: r.bar }); await r.p.done();
      r = await look({ state: expecting() }); ok('a pregnancy: its own home, unchanged, with Today, Moments, Care', r.bar === 'Today | Moments | Care' && /Week 24/.test(r.home) && !r.a, r.bar);
      await tapEl(r.p, '.preg-pill'); await sleep(300); const s = await text(r.p, '#sheet.show'); ok('a pregnancy: the picture opens circle and settings', /Your pregnancy/.test(s) && /Your circle/.test(s) && /Settings/.test(s), s); await r.p.done();
    },
    async rhythm() {
      const naps = (b, hi) => { const o = []; for (let d = 1; d < 13; d++) [8, 11, 15].forEach((h) => o.push(nap(at(h, 40 + d % (hi || 9), d), at(h + 1, 20, d), { babyId: b }))); return o; };
      const two = (x) => family(Object.assign({ babies: [family().babies[0], ada], events: day().concat(naps('b1'), naps('b2'), [nap(at(11, 30), at(12, 50), { babyId: 'b2' })]) }, x));
      const now1 = (s) => (s.replace(/usually been awake \d/g, '').match(/\bawake (since )?\d|\basleep since \d/gi) || []).length;
      const all = async (p) => ({ ans: await text(p, '.td-answer'), card: await text(p, '.rh-card'), ww: await text(p, '.ww-line:not([data-tip])'), row: await text(p, '.ho-row') });
      let p = await open({ seen: KNOWS, state: family({ events: day().concat(naps('b1')) }) }), r = await all(p);
      ok('the answer says since when Bo is awake', /^Bo has been awake since 12:35 PM\./.test(r.ans), r.ans);
      ok('the rhythm card is there, headed by whose it is, with what usually happens', /Bo's rhythm/.test(r.card) && /has usually been awake|has usually slept again/.test(r.card), r.card);
      ok('and says nothing of how long Bo is awake now', now1(r.card) === 0, r.card);
      const hands = () => p.evaluate(() => [...document.querySelectorAll('#scroll button')].filter((b) => /^Hand over/.test(b.innerText.trim()) && b.getClientRects().length).length);
      ok('one button to hand over on the whole page, and no second line about waking', (await hands()) === 1 && !r.ww, { hands: await hands(), ww: r.ww });
      await run(p, 'hideRhythm()'); r = await all(p); ok('the card hidden: its line and the row are back, still without the time awake', !r.card && /^During the day, Bo has usually slept again/.test(r.ww) && now1(r.ww) === 0 && /Hand over/.test(r.row) && (await hands()) === 1, r); await p.done();
      p = await open({ off: true, state: family({ events: day().concat(naps('b1')) }) }); r = await all(p); ok('(the old home: its card does say it, the same matcher finding it)', now1(r.card) === 1, r.card);
      await run(p, 'hideRhythm()'); r = await all(p); ok('(and so does its line)', /^Awake 1h 38m\. During the day/.test(r.ww) && now1(r.ww) === 1, r.ww); await p.done();
      p = await open({ state: two() }); r = await all(p); ok('two children: each is said once in the answer, and not again in the card', now1(r.ans) === 2 && /Bo/.test(r.card) && /Ada/.test(r.card) && now1(r.card) === 0, r); await p.done();
      p = await open({ off: true, state: two() }); r = await all(p); ok('(two children on the old home: the card says both)', now1(r.card) === 2, r.card); await p.done();
    },
    async changed() {
      // Four naps a day in the first weeks, three since; logged for thirteen weeks to the day, so today is the card's weekday.
      const long = (first) => { const o = []; for (let d = first; d >= 1; d--) { (d > 45 ? [9, 11, 13, 15] : [9, 12, 15]).forEach((h) => o.push(nap(at(h, d % 7, d), at(h + 1, 10, d)))); [7, 10, 13, 16, 19].forEach((h) => o.push(nurse(at(h, 5 + d % 9, d), d % 2 ? 'left' : 'right'))); o.push(nap(at(18, 30, d), at(d > 45 ? 0 : 3, 40, d - 1)), nap(at(4, 40, d), at(7, d % 9, d))); } return family({ events: day().concat(o) }); };
      const hands = (p) => p.evaluate(() => [...document.querySelectorAll('#scroll button')].filter((b) => /^Hand over/.test(b.innerText.trim())).length);
      const see = async (p) => ({ cards: await p.evaluate(() => [...document.querySelectorAll('#scroll .rh-card .rh-k')].map((e) => e.textContent.trim())), wake: await text(p, '.ww-line:not([data-tip])'), row: await text(p, '.ho-row'), hands: await hands(p) });
      const seenMonth = `markSeen('tip_bday3');render()`;
      let p = await open({ seen: KNOWS, state: long(91) }); await run(p, seenMonth); let r = await see(p);
      ok('on its weekday: How Bo has changed in the rhythm\'s place, and no second card', JSON.stringify(r.cards) === '["How Bo has changed"]', r.cards);
      ok('that day the wake-window line and the hand-over row are there, hand over once', /^During the day, Bo has usually slept again/.test(r.wake) && /Hand over/.test(r.row) && r.hands === 1, r);
      const y = await p.evaluate(() => ['.actions', '.rh-card', '.td-day'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().top))); ok('it stands between the quick logs and her day', y[0] < y[1] && y[1] < y[2], y);
      await p.evaluate(() => document.querySelector('.rh-card .rh-x').scrollIntoView({ block: 'center' })); await sleep(150); await tapEl(p, '.rh-card .rh-x'); await sleep(250); r = await see(p);
      ok('its × puts it away for the day, and the rhythm takes the place', JSON.stringify(r.cards) === '["Today\'s rhythm"]' && r.hands === 1 && !r.row, r);
      const later = async (d) => { await p.evaluate((d) => { const R = window.__realDate || (window.__realDate = Date), w = d * 864e5; function F(...a) { return a.length ? new R(...a) : new R(R.now() + w); } F.prototype = R.prototype; F.now = () => R.now() + w; F.parse = R.parse; F.UTC = R.UTC; window.Date = F;
        if (!window.__kept) window.__kept = state.events.slice(); const week = window.__kept.filter((e) => e.time > R.now() - 7 * 864e5 && e.time <= R.now()); state.events = window.__kept.concat(week.map((e) => Object.assign({}, e, { id: e.id + '-later', time: e.time + 7 * 864e5 }, e.end ? { end: e.end + 7 * 864e5 } : {}))).filter((e) => (e.end || e.time) <= F.now());
        ['tip_bday3', 'tip_bday4'].forEach((k) => markSeen(k)); render(); }, d); await sleep(250); return see(p); };
      const six = await later(6), seven = await later(7);
      ok('put away with ×, it is back on the next week\'s day, and not the day before', JSON.stringify([six.cards, seven.cards]) === '[["Today\'s rhythm"],["How Bo has changed"]]', { six: six.cards, seven: seven.cards }); await p.done();
      p = await open({ state: long(90) }); await run(p, seenMonth); r = await see(p); ok('any other day: Today\'s rhythm, not this card, no line and no row', JSON.stringify(r.cards) === '["Today\'s rhythm"]' && !r.wake && !r.row && r.hands === 1, r); await p.done();
      p = await open({ state: Object.assign(long(91), { lossHolding: { at: NOW - D, by: 'local' } }) }); r = await see(p); ok('after a loss: neither card', !r.cards.length, r.cards); await p.done();
      p = await open({ off: true, state: long(91) }); await run(p, seenMonth); r = await see(p); ok('(today\'s Home shows it the same day)', JSON.stringify(r.cards) === '["How Bo has changed"]', r.cards); await p.done();
    },
    async settings() {
      const row = async (p, name) => { const i = await p.evaluate((n) => { const a = [...document.querySelectorAll('#sheet .set-item')], k = a.findIndex((e) => e.querySelector('.si-body .a').innerText.trim().startsWith(n)); a.forEach((e, j) => e.toggleAttribute('data-t', j === k)); if (k >= 0) a[k].scrollIntoView({ block: 'center' }); return k; }, name); if (i < 0) return false; await sleep(150); await tapEl(p, '#sheet [data-t]'); await sleep(350); return true; };
      for (const width of [320, 390]) {
        const p = await open({ width }); ok(`${width}: Night stays at the top, one tap`, !!(await p.$('.topbar [aria-label*="ight"], .topbar [onclick*="heme"]')));
        await tapEl(p, '.baby-pill'); await sleep(350); const door = await p.evaluate(() => { const e = [...document.querySelectorAll('#sheet .set-item')].find((x) => /^Settings/.test(x.innerText.trim())); return e ? { t: e.innerText.replace(/\s+/g, ' ').trim(), wide: document.querySelector('#sheet').scrollWidth - document.querySelector('#sheet').clientWidth } : null; });
        ok(`${width}: the row names what is behind it, Night and log out too`, !!door && /Night/.test(door.t) && /log out/.test(door.t) && door.wide <= 0, door);
        ok(`${width}: it opens Settings`, (await row(p, 'Settings')) && /^Settings/.test(await text(p, '#sheet.show h2')), await text(p, '#sheet.show h2'));
        ok(`${width}: Appearance opens light, night and the phone's own`, (await row(p, 'Appearance')) && /Night/.test(await text(p, '#sheet.show')) && /Light/.test(await text(p, '#sheet.show')), (await text(p, '#sheet.show')).slice(0, 200));
        await run(p, 'closeSheet()'); await sleep(200); await tapEl(p, '.baby-pill'); await sleep(350); await row(p, 'Settings');
        ok(`${width}: Log out asks first`, (await row(p, 'Log out')) && /^Log out\?/.test(await text(p, '#sheet.show h2')), await text(p, '#sheet.show h2')); await p.done();
      }
      const p = await open({}); await run(p, 'window.openFamily=()=>openSheet("<h2>Your circle</h2>")'); const says = async () => (await text(p, '#sheet.show')).slice(0, 60), names = await p.evaluate(() => { openPictureDoor(); return [...document.querySelectorAll('#sheet .set-item .si-body .a')].map((e) => e.innerText.trim()); });
      for (const n of names) { await run(p, 'openPictureDoor()'); await sleep(200); const was = await says(); await row(p, n); const is = await says(); ok(`${n}: a tap opens it`, !!is && is !== was, { was, is }); }
      ok('(five rows were tapped)', names.length === 5, names); await p.done();
      for (const [k, st] of [['after a loss', family({ lossHolding: { at: NOW - D, by: 'local' } })], ['expecting', expecting()]]) {
        const p = await open({ state: st }), g = !!(await p.$('.topbar [aria-label="settings"]')); if (g) { await tapEl(p, '.topbar [aria-label="settings"]'); await sleep(350); }
        ok(`${k}: the gear is where it was`, g && /^Settings/.test(await text(p, '#sheet.show h2')), g); await p.done();
      }
    },
    async kept() {
      /* Everything today's Home can draw, one thing at a time, on both homes: what stands on the old one stands on the
         new one. The markers in the page name each widget (HOME_WIDGETS), so a card nobody listed here is caught too. */
      const ids = (p) => p.evaluate(() => { const w = document.createTreeWalker(document.querySelector('#scroll'), NodeFilter.SHOW_COMMENT), o = []; while (w.nextNode()) { const m = /^w:(.+)$/.exec(w.currentNode.data); if (m) o.push(m[1]); } return o; });
      const card = (k) => `()=>'<div class="t-${k}">${k} is here</div>'`;
      const quiet = 'homePromptCard=teachCue=renderNudge=tipsTicker=coachMark=renderGetStarted=askBoxRow=goodReadCard=serverCard=renderHero=()=>"";canShowInstall=()=>false;markSeen("tip_bday3");';
      const STAGE = {
        coach: `coachMark=${card('coach')}`, consent: `consentBanners=${card('consent')}`, hero: `renderHero=${card('hero')}`, tips: `state.events=[];tipsTicker=${card('tips')}`, 'get-started': `renderGetStarted=${card('get-started')}`,
        guide: `window.CubbyGuide.homeCard=${card('guide')}`, teach: `homePromptCard=${card('teach')}`, nudge: `renderNudge=${card('nudge')}`, server: `serverCard=${card('server')}`, terms: `termsNote=${card('terms')}`, ask: `askBoxRow=${card('ask')}`, 'good-read': `goodReadCard=${card('good-read')}`,
        dose: `state.meds=[${JSON.stringify(DUE)}]`, vaccine: `vaccineOverdue=()=>({name:'MMR',_due:now()-9*86400000})`, illness: `activeIllness=()=>({id:'i1',name:'Cold',startedAt:now()-86400000})`,
        fever: `lastFeverEvent=()=>({temp:38.6,unit:'C',time:now()-3600000})`, visit: `upcomingVisit=()=>({name:'Dr Rivera',t:now()+86400000})`, month: `state.babies[0].birth=new Date(new Date(now()).getFullYear(),new Date(now()).getMonth()-5,new Date(now()).getDate(),9).getTime()`,
        poster: `posterOfferDue=()=>({name:'Bo'})`, child: `state.babies[0].birth=now()-800*86400000;for(let i=20;i<30;i++)markSeen('tip_bday'+i)`, 'preg-weeks': `pregWeeksLeftAlert=()=>'<div>weeks</div>'`, install: `canShowInstall=()=>true;CubbyTeach.askMark=()=>true`, away: '0' };
      const listed = await (async () => { const p = await open({}); const r = await p.evaluate(() => Object.values(HOME_WIDGETS).flat().map((w) => w[0]).filter((k) => k !== 'alerts')); await p.done(); return r; })();
      ok('every widget Home knows is staged here', listed.every((k) => k in STAGE), listed.filter((k) => !(k in STAGE)));
      const seen = {}; for (const off of [true, false]) { const p = await open({ off }); await p.evaluate(() => { window.__clean = JSON.stringify(state); window.__fns = {}; ['homePromptCard', 'teachCue', 'renderNudge', 'tipsTicker', 'coachMark', 'renderGetStarted', 'askBoxRow', 'goodReadCard', 'serverCard', 'renderHero', 'consentBanners', 'termsNote', 'vaccineOverdue', 'activeIllness', 'lastFeverEvent', 'upcomingVisit', 'posterOfferDue', 'pregWeeksLeftAlert', 'canShowInstall'].forEach((f) => { __fns[f] = window[f]; }); __fns.homeCard = CubbyGuide.homeCard; });
        for (const k of Object.keys(STAGE)) { await run(p, `Object.keys(__fns).forEach((f)=>{ if(f!=='homeCard') window[f]=__fns[f]; }); CubbyGuide.homeCard=__fns.homeCard; { const c=JSON.parse(__clean); state.babies=c.babies; state.meds=c.meds; state.events=c.events; } ${quiet}${STAGE[k]};render()`); const on = await ids(p); (seen[k] = seen[k] || {})[off ? 'old' : 'neu'] = k === 'away' ? (off ? on.includes('away') : !!(await p.$('.td-handoff'))) : on.includes(k); }
        await p.done(); }
      for (const k of Object.keys(STAGE)) ok(`${k}: on today's Home, and on the new Today`, seen[k].old && seen[k].neu, seen[k]);
      /* And the ones a parent taps every day lead to the same place, by finger. */
      const TAPS = [['Add a photo', '.hero-invite'], ['Vaccine schedule', '[data-t]', 'Show me'], ['Ask a question', '.ask-entry .preg-card'], ['Leave a note', '.ds-add'], ['Full log', '.ds-more'], ['the day before, in Notes', '.ds-arrow'], ['While you were away', '.away-card,.td-handoff'], ['Choose', '.sec-title .sec-act']];
      for (const [name, sel, word] of TAPS) { const got = []; for (const off of [true, false]) { const p = await open({ off });
        const there = await p.evaluate((sel, word) => { const e = word ? [...document.querySelectorAll('#scroll button,#scroll [onclick],#scroll a')].filter((x) => x.innerText.trim().startsWith(word)).pop() : document.querySelector('#scroll ' + sel.split(',').join(',#scroll ')); if (!e) return false; e.setAttribute('data-hit', ''); e.scrollIntoView({ block: 'center' }); return true; }, sel, word);
        await sleep(200); const hit = there && await tapEl(p, '#scroll [data-hit]'); await sleep(450);
        got.push(there && hit && hit.own ? await p.evaluate(() => [view, view === 'log' ? logTab : view === 'health' ? healthTab : '', (document.querySelector('#sheet.show h2') || {}).innerText || '', (document.querySelector('.ds-day') || {}).innerText || '', (document.querySelector('.lg-body') || {}).innerText || ''].map((x) => x.slice(0, 80).replace(/\s+/g, ' ')).join('/')) : 'not there'); await p.done(); }
        ok(`${name}: the same place from both`, got[0] === got[1] && got[0] !== 'not there' && !/^home\/\/\/Today\/$/.test(got[0]), got); }
      for (const width of [390, 320]) { const p = await open({ width, state: family({ babies: [family().babies[0], ada], timers: { b2: { sleep: { start: at(13, 20) } } } }) });
        // the line is brought to the height of the + button, the worst place there is, and then she taps it
        const g = await p.evaluate(() => { const L = '[data-tip="picturedoor"]', q = (s) => document.querySelector(s).getBoundingClientRect(), plus = document.querySelector('.qadd'), sc = document.querySelector('#scroll'), f = plus.getBoundingClientRect();
          sc.scrollTop += q(L + ' button').top + q(L + ' button').height / 2 - (f.top + f.height / 2); const b = q(L + ' button'); return { level: Math.abs(b.top + b.height / 2 - f.top - f.height / 2) < 30, apart: Math.round(f.left - b.right), tall: Math.round(b.height), wide: Math.round(b.width) }; });
        await sleep(150); const hit = await tapEl(p, '[data-tip="picturedoor"] button'); await sleep(250);
        ok(`${width}: beside the + button, "Got it" is free of it, a finger tall, and closes the line`, g.level && g.apart > 8 && g.tall >= 44 && hit && hit.own && !(await p.$('[data-tip="picturedoor"]')), { g, hit }); await p.done(); }
      /* Where the line about Settings stands. On 25 Dec (0a087383) it went above the quick logs, so that she met it on arriving.
         There it cost her the tiles: with three rows in the answer, at night, the fifth went behind the bar on a 390 x 844 phone
         and more than half of Feed and Sleep on a 375 x 667 one (section tiles measures both). So since 29 Dec it stands under
         them, in the wake-window line's place: the tiles first at 3am, the note on her first scroll, until she answers it. */
      const p = await open({}); const o = await p.evaluate(() => { const sc = document.querySelector('#scroll'), y = (s, end) => { const e = sc.querySelector(s); return e ? Math.round(e.getBoundingClientRect()[end] + sc.scrollTop) : -1; };
        return { tiles: y('.actions', 'bottom'), line: y('[data-tip="picturedoor"]', 'top'), day: y('.td-day', 'top') }; });
      ok('the line about Settings stands under the quick logs and above the day', o.tiles > 0 && o.line >= o.tiles && o.day > o.line, o);
      await run(p, `state.photos=[{id:'p1',photoId:'x1',babyId:'b1',createdAt:now()}];photoSrc=()=>'/app/icons/icon-192.png';render()`); ok('with a photo, the slideshow', !!(await p.$('.home-answer .hero .hero-slide'))); await p.done();
    },
    async doors() {
      const p = await open({}); ok('the bar: Today, Moments, Health, and no gear', (await bar(p)) === 'Today | Moments | Health' && !(await p.$('.topbar [aria-label="settings"]')), await bar(p));
      const lit = () => text(p, '.nav-btn.active');
      for (const [i, name, has] of [[1, 'All days', /Vitamin D drops/], [2, 'Rituals', /Rituals/], [3, 'Stats', /Avg feeds/i]]) {
        await run(p, `go('home')`); await p.evaluate((i) => document.querySelector(`.td-doors button:nth-child(${i})`).scrollIntoView({ block: 'center' }), i); await sleep(150); await tapEl(p, `.td-doors button:nth-child(${i})`); await sleep(300);
        const s = await text(p, '#scroll'); ok(`${name}: the whole page, Today stays lit, and there is a way back`, has.test(s) && (await lit()) === 'Today' && /‹ Today/.test(s), { s: s.slice(0, 160), lit: await lit() });
      }
      await tapEl(p, '.td-back'); await sleep(300); ok('back is Today', !!(await p.$('.home-answer')));
      await run(p, `openDayLog(Date.now()-3*86400000)`); ok('an old way in to the Log page still opens it', !!(await p.$('.td-back')) && !!(await p.$('#tlList')));
      await run(p, `go('home')`); ok('one line says where the settings went', /open from Bo's picture/.test(await text(p, '.ww-line')), await text(p, '.ww-line'));
      await tapEl(p, '.baby-pill'); await sleep(300); const s = await text(p, '#sheet.show'); ok('Bo\'s picture: profile, circle, adding, what was deleted, settings', ['Bo\'s profile', 'Your circle', 'Add to Cubby', 'Recently deleted', 'Settings'].every((x) => s.includes(x)), s);
      await run(p, `closeSheet();go('home')`); ok('and the line does not come back', !/open from Bo's picture/.test(await text(p, '.home-answer')));
      await run(p, `go('album')`); await p.setViewport({ width: 320, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(300);
      const seg = await p.evaluate(() => [...document.querySelectorAll('#scroll .seg-full')[0].querySelectorAll('button')].map((b) => { const g = document.createRange(); g.selectNodeContents(b); return [b.textContent, new Set([...g.getClientRects()].map((c) => Math.round(c.top))).size]; }));
      ok('inside Moments: Photos, Moments, Keepsakes, each on one line at 320', JSON.stringify(seg) === '[["Photos",1],["Moments",1],["Keepsakes",1]]', seg); await p.done();
    },
    async words() {
      // Six sentences send her to the photos' place or name the log's page. Each says what the bar says: Moments and All days on
      // Today's bar, the Album and Log on the bar from before. The two first-visit hints are read as the page hands them over:
      // whether a hint is drawn today is the teaching ledger's own question (app/teach.js), not this one.
      const read = async (o) => { const p = await open(o);
        const sheet = async (js) => { await run(p, js); await sleep(250); const t = await text(p, '#sheet.show'); await run(p, 'closeSheet()'); await sleep(150); return t; };
        const r = { activity: await sheet('openActivity()'), picker: await sheet('openAvatarPicker()'), card: await sheet('openMemoryCardChooser()') };
        await run(p, "CubbyGuide.open();CubbyGuide.chapter('activity')"); await sleep(300); r.guide = await text(p, '.lg-get'); await run(p, 'CubbyGuide.close()'); await sleep(150);
        r.marks = await p.evaluate(() => { const real = window.coachMark, got = {}; window.coachMark = function (tab, title) { got[tab] = title; return ''; };
          try { go('album'); render(); go('log'); render(); } finally { window.coachMark = real; } go('home'); return got; });
        await p.done(); return r; };
      const A = /It lands in (Moments|the Album), ready to turn into a shareable card\./, P = /Add some in (Moments|the Album), then come back to pick a profile photo\./, C = /Upload one, or add photos in (Moments|the Album)\./, G = /^The photo lands in (Moments|your Album), ready to become something you keep\.$/;
      const said = (r) => [(r.activity.match(A) || [])[1], (r.picker.match(P) || [])[1], (r.card.match(C) || [])[1], (r.guide.match(G) || [])[1], r.marks.album, r.marks.log];
      const on = await read({}), off = await read({ off: true });
      ok('on Today\'s bar: the activity sheet, both photo pickers and the guide say Moments, and the hints are headed Moments and All days',
        JSON.stringify(said(on)) === JSON.stringify(['Moments', 'Moments', 'Moments', 'Moments', 'This is Moments', 'All days, Rituals & Stats']), said(on));
      ok('on the bar from before they say the Album and Log, as they did',
        JSON.stringify(said(off)) === JSON.stringify(['the Album', 'the Album', 'the Album', 'your Album', 'This is your Album', 'Log, Rituals & Stats']), said(off));
    },
    async side() {
      const sheet = async (o) => { const p = await open(o); await run(p, 'openFeed();setFeedMethod("breast")'); return { p, on: () => p.evaluate(() => feedDraft.side), why: () => text(p, '.td-why') }; };
      let q = await sheet({}); ok('left last time: it opens on the right, and says why', (await q.on()) === 'right' && (await q.why()) === 'Left last time, 10:55 AM', [await q.on(), await q.why()]);
      // One feed, one time on both screens: Today's line under the answer is still there behind the sheet.
      const today = await text(q.p, '.home-answer .td-side'), hhmm = (t) => (t.match(/\d+:\d\d [AP]M$/) || [''])[0];
      ok('and it gives that feed the time Today gives it, when she came off (begun 10:40, 15 minutes)', today === 'Last nursed on the left, 10:55 AM' && hhmm(await q.why()) === hhmm(today), { why: await q.why(), today });
      await run(q.p, `feedDraft.side='left';renderFeedSheet()`); ok('what she picks herself stays picked', (await q.on()) === 'left'); await q.p.done();
      q = await sheet({ state: family({ events: [nurse(at(22, 5, 1), 'both')] }) }); ok('both last time: both again, and it says it was yesterday', (await q.on()) === 'both' && (await q.why()) === 'Both sides last time, yesterday, 10:20 PM', await q.why()); await q.p.done();
      q = await sheet({ state: family({ events: [nurse(at(23, 50, 1), 'left')] }) }); ok('begun before midnight and ended after it: that was today, at the time she came off', (await q.why()) === 'Left last time, 12:05 AM', await q.why()); await q.p.done();
      q = await sheet({ state: family({ babies: [family().babies[0], ada], events: day().concat(nurse(at(12), 'right', { babyId: 'b2' })) }) }); await run(q.p, `targetSetOne('b2');renderFeedSheet()`);
      ok('turned to the twin: the twin\'s own other side', (await q.on()) === 'left' && (await q.why()) === 'Right last time, 12:15 PM', [await q.on(), await q.why()]); await run(q.p, `targetSetAll();renderFeedSheet()`); ok('for both babies it says nothing about a last side', (await q.why()) === '', await q.why()); await q.p.done();
      const p = await open({}); await run(p, 'openFeed()'); const opts = () => text(p, '.opt-grid .opt'); ok('before six months: breast and bottle', /Breast/.test(await opts()) && /Bottle/.test(await opts()) && !/Water|Solids/.test(await opts()), await opts());
      await run(p, `[...document.querySelectorAll('#sheet button')].find((b)=>b.textContent.trim()==='Something else').click()`); ok('something else: water and solids', /Water/.test(await opts()) && /Solids/.test(await opts()), await opts()); await p.done();
      const z = await open({ rollout: { homeAnswer: 'all' } }); await run(z, 'openFeed()'); ok('Today on, remembering off: the feed sheet as it is today', (await z.evaluate(() => feedDraft.side)) === 'left' && /Water/.test(await text(z, '.opt-grid .opt')) && !(await text(z, '.td-why'))); await z.done();
    },
    async nap() {
      const tile = async (p) => { await p.evaluate(() => { const b = [...document.querySelectorAll('.home-answer .action')].find((x) => /^Sleep/.test(x.innerText.trim())); b.id = 't-nap'; b.scrollIntoView({ block: 'center' }); }); await sleep(120); await tapEl(p, '#t-nap'); await sleep(350); };
      const st = (p) => p.evaluate(() => ({ run: (state.timers.b1 || {}).sleep || null, naps: state.events.filter((e) => e.type === 'sleep').length, toast: (document.querySelector('#toast.show') || { innerText: '' }).innerText.replace(/\s+/g, ' '), sheet: (document.querySelector('#sheet.show h2') || { innerText: '' }).innerText.trim() }));
      const p = await open({}); await tile(p); let s = await st(p); ok('one tap: Bo is asleep, and it says since when', !!s.run && !s.sheet && /^Bo is asleep since 2:13 PM/.test(s.toast), s);
      const u = await tapEl(p, '#toast .toast-act'); await sleep(300); s = await st(p); ok('a finger on Undo takes it back, with nothing written', !!u && u.own && !s.run && s.naps === 2, { u, s });
      await tile(p); await run(p, `timersFor('b1').sleep.start-=300000;undoNap('b1',now())`); s = await st(p); ok('an Undo for a nap that was changed since leaves it alone', !!s.run, s);
      await run(p, `timersFor('b1').sleep.start=now();render()`); ok('while it is new it offers the two answers the question used to ask for', (await text(p, '.td-nap')) === 'Fell asleep earlier Already finished', await text(p, '.td-nap'));
      await run(p, `napAlreadyOver('b1')`); await run(p, 'closeSheet()'); s = await st(p); ok('already finished, then closed: the nap still runs', !!s.run && s.naps === 2, s);
      await run(p, `napAlreadyOver('b1');savePastSleep()`); s = await st(p); ok('already finished, saved: one nap written, none running', !s.run && s.naps === 3, s);
      await sleep(1000); await run(p, `timersFor('b1').sleep={start:now()-120000};napAlreadyOver('b1');timersFor('b1').sleep={start:now()-5000};savePastSleep()`); s = await st(p); ok('somebody started the next nap while the sheet was open: that one runs on', !!s.run && s.naps === 4, s);
      await run(p, `timersFor('b1').sleep={start:now()-660000};render()`); ok('after ten minutes the two answers are gone', !(await text(p, '.td-nap'))); await sleep(1000); await run(p, `openPastSleep(true);savePastSleep()`); s = await st(p); ok('an ordinary finished nap leaves a running one alone', !!s.run && s.naps === 5, s); await p.done();
      const f = await open({ state: family({ events: [] }) }); await f.evaluate(() => { window.__after = 0; window.obAfterFirstLog = () => { window.__after++; }; (0, eval)('obAwaitFirstLog=true'); }); await sleep(800); const before = await f.evaluate(() => window.__after); await tile(f); await sleep(900);
      const ob = await f.evaluate(() => ({ after: window.__after, waits: (0, eval)('obAwaitFirstLog') })); ok('a first log by one tap: the first-run steps carry on, once', before === 0 && ob.after === 1 && !ob.waits, { before, ob }); await f.done();
      const l = await open({}); await run(l, 'openSleep()'); s = await st(l); ok('from a link or a guide the sheet still asks', !s.run && /^Sleep/.test(s.sheet), s); await l.done();
      const t = await open({ state: family({ babies: [family().babies[0], ada] }) }); await tile(t); s = await st(t); ok('twins: it asks, because she has to say who', !s.run && /^Sleep/.test(s.sheet), s); await t.done();
      const o = await open({ rollout: Object.assign({ oneTapNap: 'off' }, ON) }); await tile(o); s = await st(o); ok('the nap can be switched off alone', !s.run && /^Sleep/.test(s.sheet) && (await o.evaluate(() => logRemembersOn())), s); await o.done();
    },
    async scene() {
      const early = (x) => family(Object.assign({ events: [nurse(at(4, 10), 'left'), nap(at(1), at(4))] }, x)); // nothing later than the earliest hour looked at
      const see = async (o) => { const p = await open(Object.assign({ state: early() }, o)); await sleep(300); const r = await p.evaluate(() => { const i = document.querySelectorAll('.td-scene'), g = document.querySelector('.td-greet'), t = document.querySelector('.td-top');
        const b = (e) => { const x = e.getBoundingClientRect(); return { l: x.left, r: x.right, t: x.top, h: Math.round(x.height), w: x.width }; };
        return { n: i.length, pic: i[0] ? i[0].getAttribute('src').split('/').pop() : '', drawn: !!i[0] && i[0].complete && i[0].naturalWidth > 0, alt: i[0] ? i[0].getAttribute('alt') : null, dim: i[0] ? getComputedStyle(i[0]).filter : '',
          at: i[0] ? b(i[0]) : null, greet: g ? Object.assign(b(g), { size: parseFloat(getComputedStyle(g).fontSize) }) : null, top: t ? b(t).h : 0, wide: t ? t.scrollWidth - t.clientWidth : 0, any: document.querySelectorAll('img[src*="onboard-art"]').length }; }); await p.done(); return r; };
      const am = await see({ at: at(8, 20) }), pm = await see({ at: at(19, 20) });
      ok('scene: at 8:20 the window stands beside the greeting, drawn', am.n === 1 && am.pic === 'bg-morning.webp' && am.drawn && am.at.l >= am.greet.r, am);
      ok('scene: at 19:20 it is the moon', pm.n === 1 && pm.pic === 'bg-night.webp' && pm.drawn, pm);
      ok('scene: it is small, and a screen reader is told nothing about it', am.at.h <= 130 && am.at.w <= 180 && am.alt === '', am);
      const hours = {}; for (const [h, m] of [[4, 20], [4, 59], [5, 0], [9, 59], [10, 0], [14, 13], [17, 59], [18, 0], [22, 59], [23, 0]]) { const r = await see({ at: at(h, m) }); hours[h + ':' + m] = r.pic.replace(/^bg-|\.webp$/g, '') || '-'; if (h === 14) ok('scene: by day the greeting is the quiet line it was', r.n === 0 && r.greet.size < am.greet.size && r.top < 40, r); }
      const want = { '4:20': '-', '4:59': '-', '5:0': 'morning', '9:59': 'morning', '10:0': '-', '14:13': '-', '17:59': '-', '18:0': 'night', '22:59': 'night', '23:0': '-' };
      ok('scene: from 5 to 10 and from 18 to the night home, and no other hour', JSON.stringify(hours) === JSON.stringify(want), hours);
      let r = await see({ at: at(8, 20), state: early({ timers: { b1: { sleep: { start: at(8) } } } }) }); ok('scene: while a nap runs there is none, the timer is first', r.n === 0 && !!r.greet, r);
      r = await see({ at: at(8, 20), state: early({ lossHolding: { at: at(8, 20) - D, by: 'local' } }) }); ok('scene: none after a loss', r.any === 0, r);
      r = await see({ at: at(8, 20), state: expecting() }); ok('scene: none on the home of a pregnancy', r.any === 0, r);
      r = await see({ at: at(8, 20), off: true }); ok('scene: none with the switch off', r.any === 0, r);
      r = await see({ at: at(8, 20), block: '/onboard-art/' }); ok('scene: a picture that does not load leaves no gap', r.n === 0 && r.top < 40, r);
      r = await see({ at: at(19, 20), width: 320, night: true }); ok('scene: at 320 in Night it fits beside the greeting and is dimmed', r.n === 1 && r.at.r <= 320 && r.at.l >= r.greet.r && r.wide <= 0 && /brightness/.test(r.dim), r);
      /* A short page has none: there the picture would push the first row of quick logs behind the bar. By the page's
         height and not its width (the row above is 320 wide and 844 high, and has it), as high as it was when she arrived. */
      r = await see({ at: at(8, 20), width: 375, height: 667 }); ok('scene: none on a short page in the morning (375 by 667), and the greeting is the quiet line', r.n === 0 && r.any === 0 && !!r.greet && r.greet.size < am.greet.size && r.top < 40, r);
      r = await see({ at: at(19, 20), width: 320, height: 568 }); ok('scene: nor in the evening (320 by 568)', r.n === 0 && r.any === 0 && !!r.greet && r.top < 40, r);
      r = await see({ at: at(8, 20), width: 844, height: 390 }); ok('scene: nor on a phone held on its side (844 by 390)', r.n === 0 && r.any === 0 && !!r.greet, r);
      r = await see({ at: at(8, 20), width: 466, height: 678 }); const inner = await see({ at: at(8, 20), width: 626, height: 890 });
      ok('scene: a phone that folds has none on its outer screen (466 by 678) and has it on the inner one (626 by 890)', r.n === 0 && r.any === 0 && !!r.greet && inner.n === 1 && inner.drawn, { outer: r, inner });
      const low = await see({ at: at(8, 20), height: 719 }), high = await see({ at: at(8, 20), height: 720 });
      ok('scene: short ends at 720: none at 719 high, there at 720', low.n === 0 && !!low.greet && high.n === 1 && high.drawn, { low, high });
      // Chosen with the rest of the top when she arrives: a page whose height changes under her keeps what it had.
      for (const [was, then, had] of [[844, 600, 1], [600, 844, 0]]) {
        const p = await open({ at: at(8, 20), state: early(), height: was }); await sleep(300); const count = () => p.evaluate(() => document.querySelectorAll('#scroll .td-scene').length), first = await count();
        await p.setViewport({ width: 390, height: then, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(200); await run(p, 'render()'); await sleep(250); const held = await count(), tall = await p.evaluate(() => innerHeight);
        await run(p, "go('log')"); await run(p, "go('home')"); await sleep(300); const next = await count();
        ok(`scene: the page goes from ${was} to ${then} high under her: it keeps what she arrived to, and her next arrival reads the height again`, tall === then && first === had && held === had && next === 1 - had, { tall, first, held, next }); await p.done();
      }
    },
    /* One pinned day and each of its four parts on purpose (the night home, the morning with its window, the plain day,
       the evening with its moon), so none of them is only ever graded when a run happens to fall in it. In each: what the
       top says, and every gap of every state Today has there, read by the stack gate's own reader (tools/stack_contract.js). */
    async hours() {
      const fam = (T, o) => {
        const who = o.sam ? SAM : {};
        let evs = [bottle(T - 152 * M, 110, who), nappy(T - 137 * M, 'wet', who), nap(T - 302 * M, T - 162 * M), nurse(T - 26 * H, 'left'), nappy(T - 27 * H, 'both')];
        if (o.empty) evs = evs.map((e) => Object.assign({}, e, { time: e.time - D }, e.end ? { end: e.end - D } : {}));
        if (o.more) for (let i = 0; i < 5; i++) evs.push(nappy(T - (20 + i * 11) * M, 'wet'));
        if (o.rest) evs.push(ev('medicine', T - 30 * M, { medName: 'Vitamin D drops', dose: 1, unit: 'drop' }));
        const dk = (t) => { const d = new Date(t); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); };   // the app's dayKey
        return family({ babies: [Object.assign({}, family().babies[0], { birth: T - 96 * D })], events: evs, timers: o.timer ? { b1: { sleep: { start: T - (o.fresh ? 3 : 12) * M } } } : {},
          notes: o.unread ? [{ id: 'n1', text: 'Slight cold today, extra cuddles', createdBy: 'uidSam', createdByName: 'Sam', audience: 'circle', at: T - 30 * M, day: dk(T - 30 * M), pinned: false }] : [] });
      };
      const read = (p) => p.evaluate((gaps) => {
        const q = (s) => document.querySelector('#scroll ' + s), txt = (e) => (e ? e.innerText.replace(/\s+/g, ' ').trim() : ''), pic = q('.td-scene');
        return { greet: txt(q('.td-greet')), scene: pic ? pic.getAttribute('src').split('/').pop().replace(/^bg-|\.webp$/g, '') : '', note: !!q('.ww-line[data-tip="picturedoor"]'), hand: !!q('.td-handoff'), banner: !!q('.active-banner'), nap: !!q('.td-nap'),
          raised: !!q('.day-surface') && !!q('.actions') && q('.day-surface').getBoundingClientRect().top < q('.actions').getBoundingClientRect().top,
          none: [...document.querySelectorAll('#scroll .td-none')].map(txt).join(' | '), more: !!q('.td-more'), rows: document.querySelectorAll('#scroll .tl-item').length, gaps: (0, eval)(gaps) };
      }, GAPS);
      const STATES = [['nothing else to say', { seen: KNOWS }, (r) => !r.note && !r.hand && !r.banner], ['a hand-off and the note about the picture', { sam: 1 }, (r) => r.hand && r.note], ['a nap running', { timer: 1, seen: KNOWS }, (r) => r.banner && !r.scene && !r.nap],
        ['the note about the picture', {}, (r) => r.note && !r.hand], ['a hand-off', { sam: 1, seen: KNOWS }, (r) => r.hand && !r.note], ['a day with nothing in it yet', { empty: 1, seen: KNOWS }, (r) => /gather here/.test(r.none)],
        ['more than five entries', { more: 1, seen: KNOWS }, (r) => r.more], ['a medicine among the entries', { rest: 1, seen: KNOWS }, (r) => /rest of today/.test(r.none)],
        // two that stand for ten minutes or a day: the one-tap nap's corrections under its banner, and the day's note card raised by a note she has not read
        ['a nap begun three minutes ago, its two corrections under the banner', { timer: 1, fresh: 1, seen: KNOWS }, (r) => r.banner && r.nap],
        ['a note from Sam she has not read, its card raised above the quick logs', { unread: 1, seen: KNOWS }, (r) => r.raised]];
      for (const [part, h, m, greet, scene] of [['the night', 3, 12, 'Still up · the 3am club', ''], ['the morning', 8, 0, 'Good morning', 'morning'], ['the day', 14, 13, 'Good afternoon', ''], ['the evening', 20, 0, 'Good evening', 'night']]) {
        const T = clock(h, m), states = STATES.slice(0, scene ? 3 : STATES.length), off = [], undrawn = []; let top = null;   // the two with a picture differ from the others at the top only
        for (const [name, o, drawn] of states) {
          const p = await open({ at: T, state: fam(T, o), seen: o.seen }), r = await read(p);
          if (!drawn(r)) undrawn.push(name); if (!top) top = r;
          offContract(r.gaps).forEach((g) => off.push(`${name}: ${g.from} -> ${g.to} is ${g.gap}, a ${g.kind} gap is ${g.want}`));
          if (o.more) { await run(p, 'todayMore()'); await sleep(200); const all = await read(p); if (all.more || all.rows <= r.rows) undrawn.push('the whole day, after Show more');
            offContract(all.gaps).forEach((g) => off.push(`the whole day shown: ${g.from} -> ${g.to} is ${g.gap}, a ${g.kind} gap is ${g.want}`)); }
          await p.done();
        }
        ok(`hours, ${part}: the top says "${greet}", ${scene ? 'beside the ' + (scene === 'morning' ? 'window' : 'moon') : 'with no picture'}`, top.greet === greet && top.scene === scene, { greet: top.greet, scene: top.scene });
        ok(`hours, ${part}: each of its ${states.length} states is really on the page`, !undrawn.length, undrawn);
        ok(`hours, ${part}: every gap in every one of them is one of the contract's four`, !off.length, off);
      }
    },
    /* The top of Today is chosen when she arrives and stays as she found it: the greeting, the painted scene, and the
       window of the line about what came in. Seven minutes of the day would each change one of them. Arriving is the app
       opened, Today come back to from another tab, and the app come back to after twenty minutes. A repaint is none of
       these, and neither is a glance at a message. */
    async arrive() {
      const fam = (T) => family({ babies: [Object.assign({}, family().babies[0], { birth: T - 96 * D })], events: [bottle(T - 10 * M, 110, SAM), nappy(T - 20 * M, 'wet', SAM), nap(T - 150 * M, T - 60 * M)] });
      const see = (p) => p.evaluate(() => { const q = (s) => document.querySelector('#scroll ' + s), pic = q('.td-scene');
        return { greet: q('.td-greet').innerText.trim(), scene: pic ? pic.getAttribute('src').split('/').pop().replace(/^bg-|\.webp$/g, '') : '', hand: ((q('.td-handoff') || {}).innerText || '').replace(/\s+/g, ' ').trim(), feed: Math.round(q('.actions .action').getBoundingClientRect().top) }; });
      const same = (a, b) => a.greet === b.greet && a.scene === b.scene && a.hand === b.hand && Math.abs(a.feed - b.feed) <= 1, top = (r) => r.greet + '/' + (r.scene || 'no picture');
      const back = async (p, mins) => { await run(p, 'noteHidden()'); await p.evaluate(TICK, mins); await run(p, "document.dispatchEvent(new Event('visibilitychange'))"); await sleep(450); };
      const wrong = { first: [], repaint: [], glance: [], away: [], tab: [] }, N = 'Still up · the 3am club';
      for (const [h, was, then] of [[4, N + '/no picture', 'Good morning/morning'], [9, 'Good morning/morning', 'Good morning/no picture'], [11, 'Good morning/no picture', 'Good afternoon/no picture'], [16, 'Good afternoon/no picture', 'Good evening/no picture'],
        [17, 'Good evening/no picture', 'Good evening/night'], [22, 'Good evening/night', N + '/no picture'], [23, N + '/no picture', N + '/no picture']]) {
        const T = clock(h, 58), at = `${h}:58`; let p = await open({ at: T, state: fam(T), seen: KNOWS }); const a = await see(p);
        if (top(a) !== was || !/^While you were away, Sam logged/.test(a.hand)) wrong.first.push({ at, a });
        await p.evaluate(TICK, 4); await run(p, 'render()'); await sleep(250); let r = await see(p); if (!same(a, r)) wrong.repaint.push({ at, a, r });
        await back(p, 5); r = await see(p); if (!same(a, r)) wrong.glance.push({ at, a, r });
        await back(p, 25); r = await see(p); if (top(r) !== then) wrong.away.push({ at, r }); await p.done();
        p = await open({ at: T, state: fam(T), seen: KNOWS }); await p.evaluate(TICK, 4); await run(p, "go('log')"); await run(p, "go('home')"); await sleep(250); r = await see(p); if (top(r) !== then) wrong.tab.push({ at, r }); await p.done();
      }
      ok('(arrive: each of the seven tops was its own hour\'s to begin with, with the line about what Sam logged)', !wrong.first.length, wrong.first);
      ok('arrive: a repaint across each of the seven minutes leaves the top as she found it, and the Feed tile where it was', !wrong.repaint.length, wrong.repaint);
      ok('arrive: five minutes in another app is not arriving', !wrong.glance.length, wrong.glance);
      ok('arrive: twenty-five minutes away is, and the top is the new hour\'s', !wrong.away.length, wrong.away);
      ok('arrive: so is coming back to Today from another tab', !wrong.tab.length, wrong.tab);
      /* A page drawn while nobody was looking: a tab opened behind another, the app brought back in the background. It has
         waited since it was drawn, so the same twenty minutes decide whether her first look at it is arriving. */
      for (const [mins, want, what] of [[5, N + '/no picture', 'five minutes on, her first look is a glance like any other'], [25, 'Good morning/morning', 'twenty-five minutes on, her first look is arriving, and the top is the hour she looks in']]) {
        const T = clock(4, 58), p = await open({ at: T, state: fam(T), seen: KNOWS, hidden: true }), a = await see(p);
        await p.evaluate(TICK, mins); await run(p, '__look()'); await sleep(450); const r = await see(p); await p.done();
        ok(`arrive: a page drawn at 4:58 before anybody looked: ${what}`, top(a) === N + '/no picture' && top(r) === want, { a, r });
      }
      // Midnight, on a first look of the day (nothing kept of when she last looked): the line says "Today", and today is the day she arrived in.
      const T = clock(23, 58), p = await open({ at: T, state: fam(T), seen: KNOWS }); await run(p, '_awaySince=0;window.CubbyToday.land();render()'); await sleep(200); const a = await see(p);
      await p.evaluate(TICK, 4); await run(p, 'render()'); await sleep(250); const r = await see(p);
      ok('arrive: at midnight the line about today stays while she is looking, and the tiles with it', /^Today, Sam logged a feed and a nappy\.$/.test(a.hand) && same(a, r), { a, r });
      await run(p, "go('log')"); await run(p, "go('home')"); await sleep(250); const next = await see(p);
      ok('arrive: the new day begins when she arrives in it', !next.hand, next); await p.done();
    },
    /* One note on Today at a time, in one place. The note about the picture stands under the quick logs, where the wake-window
       line stands, and the two take turns: while that line is up the note is not drawn, and when it goes the note is back,
       until she answers it. Nothing is kept of whose turn it was, and no tile moves when the turn changes. */
    async note() {
      const naps = () => { const o = []; for (let d = 1; d < 13; d++) [8, 11, 15].forEach((h) => o.push(nap(at(h, 40 + d % 9, d), at(h + 1, 20, d)))); return o; };
      const AWAY = { 'cubby-rhythm-hidden-local': '1' };   // the rhythm card put away earlier: the wake-window line has its place
      const see = (p) => p.evaluate(() => { const tiles = document.querySelector('#scroll .actions').getBoundingClientRect().bottom, L = [...document.querySelectorAll('#scroll .ww-line')];
        return { lines: L.map((e) => e.dataset.tip || 'wake').join(), under: L.every((e) => e.getBoundingClientRect().top >= tiles), card: !!document.querySelector('#scroll .rh-card'),
          feed: Math.round(document.querySelector('#scroll .actions .action').getBoundingClientRect().top), answered: hasSeen('tip_picturedoor') }; });
      const again = async (p) => { await run(p, "go('log')"); await run(p, "go('home')"); await sleep(250); return see(p); };
      const still = (a, r) => Math.abs(r.feed - a.feed) <= 1, show = (p, sel) => p.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'center' }), sel).then(() => sleep(150));
      let p = await open({ state: family({ events: day().concat(naps()) }), store: AWAY }), a = await see(p), r;
      ok('note: where the wake-window line is up, the note about the picture stands aside: one line, not two, under the quick logs', a.lines === 'wake' && a.under && !a.answered, a);
      // She closes the line by finger, and a tired thumb taps the same place once more.
      await show(p, '#scroll .ww-line .ww-x'); a = await see(p); const x = await tapEl(p, '#scroll .ww-line .ww-x'); await sleep(250); r = await see(p);
      ok('note: the line closed, the note has the place: it stood aside, it was not lost', !!x && x.own && r.lines === 'picturedoor' && r.under && !r.answered, { x, r });
      ok('note: and no tile has moved', still(a, r), { a, r });
      if (x) await tapAt(p, x.x, x.y); await sleep(250); r = await see(p);
      ok('note: a second tap where the × was answers nothing: Got it stands at the other end', r.lines === 'picturedoor' && !r.answered, r);
      r = await again(p); ok('note: it is there the next time she arrives too', r.lines === 'picturedoor' && r.under && !r.answered, r);
      if (await p.$('#scroll .ww-line .sec-act')) { await show(p, '#scroll .ww-line .sec-act'); await tapEl(p, '#scroll .ww-line .sec-act'); await sleep(250); } r = await see(p); const later = await again(p);
      ok('note: Got it answers it, for good', r.lines === '' && r.answered && later.lines === '', { r, later }); await p.done();
      // The other way round: the note is up first (the rhythm card has the line's place), then she puts the card away.
      p = await open({ state: family({ events: day().concat(naps()) }) }); a = await see(p);
      ok('(note: with the rhythm card up, the note is the one line there, under the quick logs)', a.lines === 'picturedoor' && a.under && a.card, a);
      await run(p, 'hideRhythm()'); await sleep(200); r = await see(p);
      ok('note: the card put away, the wake-window line has the place and the note stands aside, not answered', r.lines === 'wake' && r.under && !r.card && !r.answered, r);
      ok('note: and the tiles are where they were', still(a, r), { a, r }); await p.done();
      // And by the clock alone: Bo woke ten minutes ago, which is too soon for the line. A quarter of an hour on it is due.
      p = await open({ state: family({ events: [nap(at(12, 45), at(14, 3))].concat(naps()) }), store: AWAY }); a = await see(p);
      ok('(note: ten minutes after waking there is no line yet, and the note is up)', a.lines === 'picturedoor' && a.under, a);
      await p.evaluate(TICK, 15); await run(p, 'render()'); await sleep(200); r = await see(p);
      ok('note: a line the clock brings takes the place as well, and nothing moves above it while she is looking', r.lines === 'wake' && r.under && !r.answered && still(a, r), { a, r }); await p.done();
    },
    /* What is whole above the bar when she opens Today, which at 3am is all she came for. Measured on GitHub on 29 Dec 2026
       (try run 5, in ~/cubby-reports/design/new-home/night-tiles-29dec): the bar begins 746 down a 390 x 844 phone and 569 down
       a 375 x 667 one; the tiles stand in rows of two, 100 high, the fifth alone and 76. With three rows in the answer the
       fifth ends 34 above the bar on the tall phone, and Feed and Sleep 54 above it on the short one. The note about the
       picture costs them nothing where it stands now; above them it was 111 (the fifth behind the bar, 43 of Feed's 100
       left). In the morning the painting takes the fifth on the tall phone, which is accepted (CEO, 29 Dec): four whole.
       The short one has no painting (SCENE_MIN_HIGH), so its morning is its night. */
    async tiles() {
      const PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';
      const fam = (T) => family({ babies: [Object.assign({}, family().babies[0], { birth: T - 96 * D })], photos: [0, 1, 2].map((i) => ({ id: 'ph' + i, babyId: 'b1', photoId: 'p' + i, at: T - i * D })),
        events: [bottle(T - 152 * M, 110), nappy(T - 137 * M, 'wet'), nap(T - 302 * M, T - 162 * M), nurse(T - 26 * H, 'left'), nappy(T - 27 * H, 'both')] });
      /* The page as it was measured: one parent, nothing switched by config/app, every first-days card answered, so that only
         the greeting and the answer stand above the quick logs. The note about the picture is NOT answered. */
      const QUIET = { one: true, code: true, seen: { health: 1, welcome: 1, install: 1, leftnote: 1, gs: 1 },
        store: { 'cubby-prompts:local': JSON.stringify({ first_log_invite: { done: 1, day: 'answered' } }), 'little-log-photos-v1': JSON.stringify({ p0: PX, p1: PX, p2: PX }) } };
      const read = (p) => p.evaluate(() => { const q = (s) => document.querySelector('#scroll ' + s), all = (s) => [...document.querySelectorAll('#scroll ' + s)], head = q('.actions') && q('.actions').previousElementSibling;
        return { bar: Math.round(document.querySelector('.nav').getBoundingClientRect().top), tiles: all('.actions .action').map((b) => [(b.querySelector('.label') || {}).textContent || '', Math.round(b.getBoundingClientRect().bottom)]),
          rows: all('.td-answer .td-row').length, plain: !!head && head.previousElementSibling === q('.td-answer'), lines: all('.ww-line').map((e) => e.dataset.tip || 'wake').join(), scene: !!q('.td-scene'), greet: q('.td-greet').innerText.trim() }; });
      for (const [name, width, height, h, m, want, scene] of [['390 x 844 at 03:12', 390, 844, 3, 12, 5, false], ['375 x 667 at 03:12', 375, 667, 3, 12, 2, false],
        ['390 x 844 at 08:00', 390, 844, 8, 0, 4, true], ['375 x 667 at 08:00', 375, 667, 8, 0, 2, false]]) {
        const T = clock(h, m), p = await open(Object.assign({ at: T, state: fam(T), width, height }, QUIET)), r = await read(p); await p.done();
        ok(`(tiles, ${name}: the page that was measured: three rows in the answer, nothing between it and the quick logs, the note about the picture up, ${scene ? 'the painting beside the greeting' : 'no painting'})`,
          r.rows === 3 && r.plain && r.lines === 'picturedoor' && r.scene === scene && r.tiles.length === 5, r);
        ok(`tiles, ${name}: ${want === 5 ? 'all five are' : want === 4 ? 'the first four are' : 'Feed and Sleep are'} whole above the bar`, r.tiles.length === 5 && r.tiles.slice(0, want).every((t) => t[1] <= r.bar), r);
      }
    },
    async preg() {
      /* A pregnancy beside a child at home. Today never draws it: it is a row behind the picture, and a page of its own.
         Its record comes and goes from other phones. And the door that starts one looks for hers first when another
         member's is on her screen (LL.pregMayStart, app/store-firebase.js): one of hers still going comes up and nothing
         is started, and while the server has not answered nothing is started and a line says to wait. The store is not
         in this suite, so what it answers and what it puts in the phone are stood in for;
         test/who-may-see-emulator.test.js has the real one. These rows are what Today does with each. */
      const HERS = { createdAt: NOW - 100 * D, lmp: NOW - 168 * D, dueDate: NOW + 112 * D, stage: 'expecting', ownerUid: 'local' };
      const HIS = { createdAt: NOW - 300 * D, lmp: NOW - 376 * D, dueDate: NOW - 96 * D, birthAt: NOW - 96 * D, bornBabyId: 'b1', stage: 'expecting', ownerUid: 'uidSam' };   // Sam's, which ended in Bo's birth
      const key = (g, by) => [g.createdAt, by || g.ownerUid, g.bornBabyId || ''].join(), BO = /^Bo has been awake since 12:35 PM\./;
      // own(): a heading's own words. The teaching layer puts an info dot inside a sheet's h2, and its letter is not the title (openSheet reads it the same way).
      const see = (p) => p.evaluate(() => { const t = (q) => { const e = document.querySelector(q); return e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; }, z = (id) => +getComputedStyle(document.getElementById(id)).zIndex, g = state.pregnancy,
        own = (e) => (e ? [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim() : '');
        return { a: t('.home-answer .td-answer'), week: /Week 24/.test(t('.topbar') + ' ' + t('#scroll')), bar: [...document.querySelectorAll('.nav-btn')].map((e) => e.innerText.trim()).join(' | '), tiles: document.querySelectorAll('#scroll .home-answer .actions .action').length,
          sheet: own(document.querySelector('#sheet.show h2')), setup: !!document.querySelector('#sheet.show button[onclick="savePregnancy()"]'), toast: t('#toast.show'), over: z('toast') > z('sheet'), p: g ? [g.createdAt, g.ownerUid, g.bornBabyId || ''].join() : '' }; });
      const here = (r) => BO.test(r.a) && r.bar === 'Today | Moments | Health' && r.tiles === 5, page = (r) => r.week && r.bar === 'Today | Moments | Care' && !r.a;   // Today for Bo, whole; the pregnancy's own page
      // the picture, by finger, and the rows of the family behind it: name / line under it / showing
      const door = async (p, pill) => { await tapEl(p, pill || '.baby-pill'); await sleep(350); return p.evaluate(() => [...document.querySelectorAll('#sheet.show .td-kid')].map((e) => [e.querySelector('.td-kt b').innerText.trim(), e.querySelector('.td-kt span').innerText.trim(), e.querySelector('.td-on') ? 'showing' : ''].join(' / '))); };
      const item = async (p, name) => { const k = await p.evaluate((n) => { const a = [...document.querySelectorAll('#sheet.show .set-item')], i = a.findIndex((e) => ((e.querySelector('.si-body .a') || {}).innerText || '').trim().startsWith(n)); a.forEach((e, j) => e.toggleAttribute('data-t', j === i)); if (i >= 0) a[i].scrollIntoView({ block: 'center' }); return i; }, name);
        if (k < 0) return false; await sleep(150); const t = await tapEl(p, '#sheet.show [data-t]'); await sleep(350); return !!t && t.own; };
      const card = async (p) => { const t = await tapEl(p, '#sheet.show .prof-card[onclick*="openStartPregnancy"]'); await sleep(250); return !!t && t.own; };   // "We're expecting", by finger

      // From another phone, while Today is up: the store puts her pregnancy in the phone, or takes it out, and asks for a repaint.
      let p = await open({ seen: KNOWS }), r = await see(p); ok('(preg: Today for Bo, and no pregnancy in the phone)', here(r) && !r.p, r);
      await p.evaluate((h) => { state.pregnancy = h; render(); }, HERS); await sleep(200); r = await see(p);
      ok('begun on her other phone: Today stays as it was', here(r) && !r.sheet && r.p === key(HERS), r);
      let d = await door(p); ok('begun on her other phone: it is behind the picture, week by week, and Bo is the one showing', d.length === 2 && d[0] === 'Your pregnancy / Week by week / ' && /^Bo \/ .+ \/ showing$/.test(d[1]), d);
      await tapEl(p, '#sheet.show .td-kid'); await sleep(350); r = await see(p); ok('a tap on its row opens her pregnancy, a page of its own with its own bar', page(r) && !r.sheet, r);
      d = await door(p, '.preg-pill'); ok('on that page the picture says the pregnancy is the one showing', d.length === 2 && d[0] === 'Your pregnancy / Week by week / showing' && /^Bo \/ /.test(d[1]) && !/showing$/.test(d[1]), d);
      await run(p, 'closeSheet()'); await sleep(200); await p.evaluate(() => { state.pregnancy = null; render(); }); await sleep(200); r = await see(p);
      ok('closed on her other phone while its page is up: Today takes its place, whole', here(r) && !r.sheet && !r.p, r);
      d = await door(p); ok('closed on her other phone: its row has left the picture', d.length === 1 && /^Bo \/ .+ \/ showing$/.test(d[0]), d); await p.done();

      // Another member's, shared with her: the same row, and the same page behind it.
      p = await open({ state: family({ pregnancy: Object.assign({}, HERS, { ownerUid: 'uidSam' }) }), seen: KNOWS }); r = await see(p);
      ok('his, shared with her: Today for Bo, whole', here(r) && r.p === key(HERS, 'uidSam'), r);
      d = await door(p); ok('his, shared with her: it is behind the picture, and Bo is the one showing', d.length === 2 && /^Your pregnancy \/ Week by week \/ $/.test(d[0]) && /showing$/.test(d[1]), d);
      await tapEl(p, '#sheet.show .td-kid'); await sleep(350); r = await see(p); ok('his, shared with her: a tap on its row opens its page', page(r) && !r.sheet, r); await p.done();

      /* She starts one from Today, by finger all the way: the picture, Add to Cubby, We're expecting. His is on her screen, and
         it ended in Bo's birth, so the card offers a new one. */
      const walk = async (answer) => { const q = await open({ state: family({ pregnancy: HIS }), seen: KNOWS }); await run(q, 'window.LL.pregMayStart=' + answer); const r0 = await see(q), d0 = await door(q), add = await item(q, 'Add to Cubby'), r1 = await see(q);
        ok('(preg: Today for Bo with his page in the phone, one to look back on behind the picture, and Add to Cubby opens from there)', here(r0) && r0.p === key(HIS) && d0.length === 2 && /Looking back/.test(d0[0]) && add && r1.sheet === 'Add to Cubby', { a: r0.a, p: r0.p, d0, add, sheet: r1.sheet }); return q; };
      p = await walk(`function(){ state.pregnancy=${JSON.stringify(HERS)}; return 'hers'; }`); let t = await card(p); await sleep(200); r = await see(p);
      ok('one of hers is still going: his page is let go and hers comes up, with its own bar', t && page(r) && !r.sheet, r);
      ok('one of hers is still going: nothing is started, the one in the phone is hers as it was and no start is asked', t && r.p === key(HERS) && !r.setup && !r.toast, r);
      d = await door(p, '.preg-pill'); ok('hers is the one showing behind the picture, week by week, and his is not there', d.length === 2 && d[0] === 'Your pregnancy / Week by week / showing' && /^Bo \/ /.test(d[1]), d);
      t = await tapEl(p, '#sheet.show .td-kid + .td-kid'); await sleep(400); r = await see(p); ok('from hers, Bo\'s row brings Today back, whole', !!t && here(r) && !r.sheet && r.p === key(HERS), r); await p.done();

      p = await walk('function(){ return false; }'); t = await card(p); r = await see(p);
      ok('the server has not answered: a line says so, over the sheet', t && r.toast === 'Loading your health records…' && r.over, r);
      ok('the server has not answered: nothing is started and nothing comes up, Today is still the page under the sheet', t && !r.setup && r.sheet === 'Add to Cubby' && here(r) && r.p === key(HIS), r);
      await p.evaluate(() => Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true })); t = await card(p); r = await see(p);
      ok('without a signal the line says when she can, and nothing is started', t && r.toast === 'You can do this once you’re back online.' && !r.setup && here(r) && r.p === key(HIS), r);
      await p.evaluate(() => Object.defineProperty(navigator, 'onLine', { get: () => true, configurable: true })); await run(p, 'window.LL.pregMayStart=function(){ return true; }'); t = await card(p); await sleep(200); r = await see(p);
      ok('(preg: once the answer is that she has none, the same tap opens the start)', t && r.setup, r); await p.done();
    },
    async fit() {
      const year = []; for (let d = 0; d < 365; d++) for (const h of [2, 6, 9, 11, 12, 13]) year.push(nappy(at(h, d % 50, d), 'wet'));
      for (const [k, o] of [['320', { width: 320 }], ['320 in Night, large text', { width: 320, night: true, big: true }], ['390, large text', { big: true }]]) {
        const p = await open(Object.assign({ state: family({ timers: { b1: { sleep: { start: NOW - 2 * M } } } }) }, o)); if (o.big) { // the app's sizes are in px, so a bigger root font changes nothing; this is the phone's own setting
          const tall = () => p.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.td-answer h2')); return r.getBoundingClientRect().height; }), h0 = await tall();
          await p.evaluate(() => { document.documentElement.style.setProperty('-webkit-text-size-adjust', '135%'); }); await sleep(150); const h1 = await tall(); ok(`(${k}: the text really is larger)`, h1 > h0 * 1.2, [h0, h1]); }
        const cut = await p.evaluate(() => { const bad = []; document.querySelectorAll('.home-answer .action .label').forEach((l) => { const t = l.firstChild; if (!t || t.nodeType !== 3) return; for (const w of t.data.matchAll(/\S+/g)) { const r = document.createRange(); r.setStart(t, w.index); r.setEnd(t, w.index + w[0].length); if (new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size > 1) bad.push(w[0]); } });
          const e = document.querySelector('.home-answer .tb-tap'), c = e.querySelector('.tb-edit'); return { bad, labels: document.querySelectorAll('.home-answer .action .label').length, says: c.textContent, shown: c.getBoundingClientRect().height > 10, dot: getComputedStyle(e).fontSize !== '0px' }; });
        ok(`${k}: no quick log's word is broken in two`, cut.labels > 3 && !cut.bad.length, cut); ok(`${k}: "change" is there, and no dot can start its line`, cut.says === 'change' && cut.shown && !cut.dot, cut);
        const rowsAt = await p.evaluate(() => { LL.memberInfo.uidSam = { name: 'Sam Okafor', relationship: 'Papa Bear' }; render(); return [...document.querySelectorAll('.td-row .td-when span')].map((e) => ({ t: e.innerText, lines: Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)) })); });
        const split = await p.evaluate(() => { const out = [], nap = state.timers.b1; state.timers.b1 = {}; render(); document.querySelectorAll('.td-row .td-what').forEach((l) => { const t = l.firstChild; for (const w of t.data.matchAll(/\d+h\s\d+m|\d+\sml/g)) { const r = document.createRange(); r.setStart(t, w.index); r.setEnd(t, w.index + w[0].length); out.push([w[0], new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size]); } }); state.timers.b1 = nap; render(); return out; });
        ok(`${k}: no amount or duration is split over two lines`, split.length > 1 && split.every((x) => x[1] === 1), split);
        ok(`${k}: "1:05 PM · Papa Bear" stands on one line`, rowsAt.some((r) => /Papa Bear/.test(r.t)) && rowsAt.every((r) => r.lines === 1), rowsAt);
        for (const [w, js] of [['Today', `go('home')`], ['the picture\'s door', 'openPictureDoor()'], ['All days', `closeSheet();openAllDays('log')`]]) {
          await run(p, js); await sleep(150); const r = await p.evaluate(() => { const W = innerWidth, sc = document.querySelector('#sheet.show') || document.getElementById('scroll'); const mine = [...document.querySelectorAll('.td-row,.td-other,.td-handoff,.td-doors button,.td-back,.td-nap button,.td-kid,.nav-btn')].filter((e) => e.offsetWidth);
            return { wide: sc.scrollWidth - sc.clientWidth, out: mine.filter((e) => { const b = e.getBoundingClientRect(); return b.left < -1 || b.right > W + 1 || e.scrollWidth > e.clientWidth + 1; }).map((e) => e.className + ' ' + e.innerText.slice(0, 20)), small: mine.filter((e) => e.offsetHeight < 44).map((e) => e.className), n: mine.length }; });
          ok(`${k}, ${w}: nothing runs off the side, every new button is 44 high`, r.wide <= 0 && !r.out.length && !r.small.length && r.n > 2, r);
        } await p.done();
      }
      const p = await open({ state: family({ events: year }) }), r = await p.evaluate(() => { const t = performance.now(); for (let i = 0; i < 10; i++) render(); return { ms: (performance.now() - t) / 10, rows: document.querySelectorAll('.home-answer .tl-item').length }; }); ok('a year of entries: five rows, and it draws at once', r.rows === 5 && r.ms < 120, r); await p.done();
    }
  };
  return { out, S };
}

/* [what is broken, file, from, to, the section that has to see it] */
const T = 'app/today.js', I = 'app/index.html';
/* Today's frame around the quick logs: the note about the picture under them, as it is, and above them, as it was from 25 Dec. */
const NOTE_UNDER = '    ${p.quick}\n    <!--a:alerts-->\n    ${p.alerts}\n    <!--/a:alerts-->\n    ${p.wake}${movedLine(p.firstLine || p.wake)}${p.changed}';
const NOTE_ABOVE = '    ${movedLine(p.firstLine || p.wake)}\n    ${p.quick}\n    <!--a:alerts-->\n    ${p.alerts}\n    <!--/a:alerts-->\n    ${p.wake}${p.changed}';
const COPIES = [
  ['the new Today is off in the code', I, "'homeAnswer': 'all'", "'homeAnswer': 'off'", 'off'],
  ['config/app can no longer switch it off', I, 'const stage = (key in CFG.rollout) ? CFG.rollout[key] : ROLLOUT[key];', 'const stage = ROLLOUT[key];', 'off'],
  ['the logging switch is on in the code', I, "'logRemembers': 'off'", "'logRemembers': 'all'", 'off'],
  ['the new bar comes without its switch', I, "${td?'':`<button class=\"nav-btn ${view==='log'", "${true?'':`<button class=\"nav-btn ${view==='log'", 'off'],
  ['a gap in the record is counted on as awake', T, 't-slept.end<=TODAY_AWAKE_MAX', 'true', 'today'],
  ['the hand-off line and the answer count every kind of entry', T, 'TODAY_TYPES[e.type] &&', '', 'today'],
  ['the hand-off line counts her own entries', T, 'todayEvents(b.id).filter(e=>e.time>=from && e.authorId && e.authorId!==me && ', 'todayEvents(b.id).filter(e=>e.time>=from && e.authorId && ', 'today'],
  ['her own dose is told to her as news', T, 'e.time<=t && e.authorId && e.authorId!==me && ', 'e.time<=t && e.authorId && ', 'today'],
  ['the wake-window line stands beside the rhythm card', I, "const wwLine = rhCard ? '' : wakeWindowLine();", 'const wwLine = wakeWindowLine();', 'rhythm'],
  ['a medicine stands in her day', T, 'const TODAY_NOT_HERE={medicine:1,vaccine:1};', 'const TODAY_NOT_HERE={};', 'today'],
  ['nobody is told where the rest of the day is', T, 'all.length>evs.length?', 'false?', 'today'],
  ['the totals forget the sleep', T, "p.sleepMs?fmtDur(p.sleepMs):'0m'", "'0m'", 'today'],
  ['the due dose leaves Home', I, "alerts:pills", "alerts:''", 'today'],
  ['the count line is back under the greeting', T, '${todayScene(p.timers)}</div>\n    ${p.timers}\n', '${todayScene(p.timers)}</div>\n    <div class="greeting-sub">${homeNudgeLine()}</div>\n    ${p.timers}\n', 'greet'],
  ['a loss gets the new answer', I, 'todayOn() && !myLossHolding();', 'todayOn();', 'who'],
  ['a loss has no way to every day', I, "(todayOn()&&myLossHolding()?todayDoors():'')", "''", 'who'],
  ['the daily line is back in her quiet home', I, "${myLossHolding()?'':/* the daily line stays away", "${false?'':/* the daily line stays away", 'who'],
  ['the twin\'s line is about the one on the screen', T, 'function todayOther(b){\n  const f=todayFacts(b)', 'function todayOther(b){\n  const f=todayFacts(activeBaby())', 'who'],
  ['a toddler is shown feeds nobody logs', T, "stageOf(b)!=='child' || ", "true || ", 'who'],
  ['the rhythm card says the time awake again', I, "  if(todayOn()) return '';\n  const t=timersFor(b.id).sleep; if(t&&t.start)", "  const t=timersFor(b.id).sleep; if(t&&t.start)", 'rhythm'],
  ['the wake-window line says the time awake again', I, "${todayOn()?'':`Awake ${fmtDur(awake)}. `}", "Awake ${fmtDur(awake)}. ", 'rhythm'],
  ['How Bo has changed is not drawn', T, '${p.changed}', '', 'changed'],
  ['put away once, How Bo has changed never comes back', I, "if(localStorage.getItem(changedKey('hidden'))===today) return false;", "if(localStorage.getItem(changedKey('hidden'))) return false;", 'changed'],
  ['both cards stand there on its day', I, "const rhCard = chCard ? '' : rhythmCard();", 'const rhCard = rhythmCard();', 'changed'],
  ['hand over stands there twice', I, "const hoRow = rhCard ? '' : handoverRow();", 'const hoRow = handoverRow();', 'rhythm'],
  ['the row does not name log out', T, 'Night, reminders, your data, log out', 'Appearance, reminders, your data', 'settings'],
  ['the picture has no way to Settings', T, "setItem({act:'openSettings'", "false&&setItem({act:'openSettings'", 'settings'],
  ['a row in the picture\'s menu does nothing', I, '  openAddEntry:()=>openAddEntry(),\n', '', 'settings'],
  ['Settings in the picture\'s menu does nothing', I, '  openSettings:()=>openSettings(),\n', '', 'settings'],
  ['the gear is gone after a loss', I, "td&&!myLossHolding()?'':", "td?'':", 'settings'],
  ['the line closes at the right again, under the + button', T, '<button class="sec-act" type="button" onclick="dismissTip(\'picturedoor\')">Got it</button>', '<button class="ww-x" type="button" onclick="dismissTip(\'picturedoor\')">×</button>', 'kept'],
  ['the cards under her day are dropped', T, "    ${p.feed}\n", '', 'kept'],
  ['the consent and the coach mark are dropped', T, "    ${p.top}\n", '', 'kept'],
  ['the alerts are dropped', T, "    ${p.alerts}\n", '', 'kept'],
  ['notes are only there while one is unread', T, "    ${p.surfaceUp?'':p.surfaceCard}\n", '', 'kept'],
  ['the line about Settings stands above the quick logs again', T, NOTE_UNDER, NOTE_ABOVE, 'kept'],
  ['what else was logged goes unsaid', T, "if(!other.length) return '';", "return '';", 'today'],
  ['Today is not lit on its own pages', I, "||(td&&view==='log')", '', 'doors'],
  ['there is no way back from All days', I, "${todayOn()?allDaysBack():''}", '', 'doors'],
  ['the picture opens only the children', I, 'if(todayOn()) return openPictureDoor();', '', 'doors'],
  ['a name inside Moments takes two lines', I, "['milestones','Moments']", "['milestones','Little moments']", 'doors'],
  ['the activity sheet sends her to the Album', I, 'It lands in ${albumPlace()}, ready', 'It lands in the Album, ready', 'words'],
  ['the profile picture sends her to the Album', I, 'Add some in ${albumPlace()}, then', 'Add some in the Album, then', 'words'],
  ['the card\'s photo picker sends her to the Album', I, "or add photos in '+albumPlace()+'.</div>'", "or add photos in the Album.</div>'", 'words'],
  ['the guide sends her to the Album', 'app/log-guide.js', "esc((CH[key].getToday && typeof window.todayOn === 'function' && window.todayOn()) ? CH[key].getToday : CH[key].get)", 'esc(CH[key].get)', 'words'],
  ['Moments introduces itself as the Album', I, "coachMark('album','This is Moments',", "coachMark('album','This is your Album',", 'words'],
  ['All days introduces itself as Log', I, "coachMark('log','All days, Rituals & Stats',", "coachMark('log','Log, Rituals & Stats',", 'words'],
  ['the bar from before is told about Moments', I, "function albumPlace(){ return todayOn() ? 'Moments' : 'the Album'; }", "function albumPlace(){ return 'Moments'; }", 'words'],
  ['the last-nursed line says when she began', T, "${fmtClock(nursedAt)}</div>", "${fmtClock(f.breast.time)}</div>", 'today'],
  ['a day is counted from when she began', T, "!(now()-nursedAt>86400000)", "now()-f.breast.time<86400000", 'today'],
  ['the feed opens on the same side again', T, "last.side==='left'?'right':last.side==='right'?'left':'both'", 'last.side', 'side'],
  ['the twin gets the other one\'s side', T, 'todayEvents(ids[0]).find', 'todayEvents(state.activeBabyId).find', 'side'],
  ['her own pick is turned back', T, "if(d.sideFor===key) return d.sideWhy||'';", '', 'side'],
  ['the feed sheet gives the time she began, and Today the time she came off', T, "const at=sinceAnchor('feed', last);", 'const at=last.time;', 'side'],
  ['the feed sheet\'s day word goes by when she began', T, "const day=dayKey(at)===dayKey(now())?'':', '+dayLabel(at).toLowerCase();", "const day=dayKey(last.time)===dayKey(now())?'':', '+dayLabel(last.time).toLowerCase();", 'side'],
  ['Undo leaves the nap running', T, "  delete tt.sleep; persist(); render(); toast('Undone'", "  persist(); render(); toast('Undone'", 'nap'],
  ['Undo takes back a nap that was changed since', T, '!tt.sleep || tt.sleep.start!==at', '!tt.sleep', 'nap'],
  ['closing "Already finished" loses the nap', T, 'openPastSleep(true); logTimes.over=t?', 'delete timersFor(bid).sleep; openPastSleep(true); logTimes.over=t?', 'nap'],
  ['saving "Already finished" leaves it running', T, 'logTimes.over=t?{baby:bid, start:t.start}:null;', '', 'nap'],
  ['saving "Already finished" ends whatever nap runs by then', T, 'tt.sleep && tt.sleep.start===o.start', 'tt.sleep', 'nap'],
  ['a one-tap nap swallows the first-run steps', T, 'timersFor(b.id).sleep={start:at};', 'obAwaitFirstLog=false; timersFor(b.id).sleep={start:at};', 'nap'],   // closeSheet() and render() each carry them on by themselves
  ['twins are not asked who sleeps', T, "state.babies.length!==1 || runningNap()", 'runningNap()', 'nap'],
  ['the nap cannot be switched off alone', T, "if(!rolloutOn('oneTapNap') || state.babies.length!==1 || runningNap())", 'if(state.babies.length!==1 || runningNap())', 'nap'],
  ['when and who are squeezed beside the rest again', I, '.td-when span{grid-column:2 / -1;', '.td-when span{', 'fit'],
  ['a duration splits over two lines', T, "fmtDur(ms).replace(/ /g,'\\u00a0')", 'fmtDur(ms)', 'fit'],
  ['a quick log\'s word breaks in two', I, '.home-answer .action{flex:1 1 calc(50% - 5px);min-width:min-content;grid-template-columns:36px minmax(min-content,1fr);}', '.home-answer .action{flex:1 1 calc(50% - 5px);min-width:0;}.home-answer .action .label{overflow-wrap:anywhere !important;font-size:var(--fs-input) !important;}', 'fit'],
  ['the dot starts a line of its own', I, '.home-answer .active-banner .tb-tap{font-size:0;}', '', 'fit'],
  ['the last sleep is not told', T, 'f.asleepSince?null:f.sleptRow', 'null', 'today'],
  ['the scene stands there all day', T, "(h>=SCENE_EVENING_FROM ? 'night' : '')", "'night'", 'scene'],
  ['the evening has the morning\'s window', T, "(h>=SCENE_EVENING_FROM ? 'night' : '')", "(h>=SCENE_EVENING_FROM ? 'morning' : '')", 'scene'],
  ['the scene is there on the night home', T, 'if(busy || isNightHome(todayAt()) || todayShort()) return', 'if(busy || todayShort()) return', 'scene'],
  ['the scene is there while a nap runs', T, 'if(busy || isNightHome(todayAt()) || todayShort()) return', 'if(isNightHome(todayAt()) || todayShort()) return', 'scene'],
  ['a short page gets the scene', T, 'if(busy || isNightHome(todayAt()) || todayShort()) return', 'if(busy || isNightHome(todayAt())) return', 'scene'],
  ['short is drawn at 700', T, 'const SCENE_MIN_HIGH=720;', 'const SCENE_MIN_HIGH=700;', 'scene'],
  ['the height is read again at every repaint', T, 'function todayShort(){ todayAt(); return _todayHigh>0 && _todayHigh<SCENE_MIN_HIGH; }', 'function todayShort(){ return window.innerHeight<SCENE_MIN_HIGH; }', 'scene'],
  ['a picture that did not load keeps its place', T, ' onerror="this.remove()"', '', 'scene'],
  ['the night home greets like any other hour', T, '${isNightHome(todayAt())?`${p.greet} · the 3am club`:p.greet}', '${p.greet}', 'hours'],
  ['the line about what came in stands 12 above the answer', I, 'background:var(--pump-soft);color:var(--ink);padding:12px 14px;margin:0 0 var(--stack);', 'background:var(--pump-soft);color:var(--ink);padding:12px 14px;margin:0 0 12px;', 'hours'],
  ['the timer\'s banner keeps the 18 it had', I, '.home-answer > .active-banner{margin-bottom:var(--stack);}', '', 'hours'],
  ['the nap\'s two corrections stand 10 under its banner', I, '.home-answer > .td-nap{margin-top:-4px;}', '', 'hours'],
  ['the raised note card keeps the 18 it had', I, '.home-answer > .day-surface{margin-bottom:var(--stack);}', '', 'hours'],
  ['the greeting stands 18 above what it introduces', I, '.td-top{display:flex;align-items:center;gap:16px;margin:0 0 12px;}', '.td-top{display:flex;align-items:center;gap:16px;margin:0 0 18px;}', 'hours'],
  ['the top is chosen again at every repaint', T, 'function todayAt(){ if(!_todayAt){ _todayAt=now(); _todayHigh=window.innerHeight||0; } return _todayAt; }', 'function todayAt(){ _todayHigh=window.innerHeight||0; return now(); }', 'arrive'],
  ['the greeting follows the clock under her eyes', I, 'const greet = meGreeting(td ? todayAt() : 0);', 'const greet = meGreeting(0);', 'arrive'],
  ['arriving again leaves the top she last had', T, 'land: function () { _todayAt = 0; }', 'land: function () {}', 'arrive'],
  ['coming back to the app is never arriving', I, 'const landed = noteVisible() && todayOn();', 'const landed = noteVisible() && false;', 'arrive'],
  ['a page drawn before anybody looked keeps the hour it was drawn in', I, 'var _unseenSince = document.hidden ? now() : 0;', 'var _unseenSince = 0;', 'arrive'],
  ['her first look at a page drawn unseen is always arriving', I, 'const late = !!_unseenSince && (now()-_unseenSince) >= AWAY_MIN_GAP;', 'const late = !!_unseenSince;', 'arrive'],
  ['the line about today empties at midnight under her eyes', T, 'from=seen?Math.max(seen,at-86400000):dayStartMs(at);', 'from=seen?Math.max(seen,at-86400000):dayStartMs(t);', 'arrive'],
  ['the note and the wake-window line speak at once', T, "if(busy || hasSeen('tip_picturedoor') || !babyEvents().length) return '';", "if(hasSeen('tip_picturedoor') || !babyEvents().length) return '';", 'note'],
  ['the note stays away once a line has stood in its place', T, 'function movedLine(busy){\n  if(busy || ', 'var _noteGone=0;\nfunction movedLine(busy){\n  if(busy) _noteGone=1;\n  if(_noteGone || ', 'note'],
  ['the note closes at the right, where the wake-window line\'s × was', T, '<button class="sec-act" type="button" onclick="dismissTip(\'picturedoor\')">Got it</button>', '<button class="ww-x" type="button" onclick="dismissTip(\'picturedoor\')">×</button>', 'note'],
  ['the note stands above the quick logs, so the tiles move when the line takes its turn', T, NOTE_UNDER, NOTE_ABOVE, 'note'],
  ['the note stands above the quick logs and costs the tiles', T, NOTE_UNDER, NOTE_ABOVE, 'tiles'],
  ['a short page has the painting, and half of Feed is behind the bar', T, 'if(busy || isNightHome(todayAt()) || todayShort()) return', 'if(busy || isNightHome(todayAt())) return', 'tiles'],
  ['the painting is a fifth taller', I, 'aspect-ratio:6/5;object-fit:cover', 'aspect-ratio:1/1;object-fit:cover', 'tiles'],
  ['the same for both is said twice', T, 'said.length>1 && said.every(s=>s===said[0])', 'false', 'who'],
  ['the door starts a new one though hers is still going', I, 'const may=!(window.LL&&window.LL.pregMayStart)||window.LL.pregMayStart();', 'const may=true;', 'preg'],
  ['hers is found, and does not come up', I, '{ viewingPreg=true; closeSheet(); render(); return false; }', '{ return false; }', 'preg'],
  ['the door does not wait for the answer', I, 'if(may&&pregHealthReady()) return true;', 'if(pregHealthReady()) return true;', 'preg'],
  ['the wait is not said', I, "  toast(navigator.onLine===false?'You can do this once you’re back online.':'Loading your health records…');\n  return false;\n}\nfunction pregHealthCanWrite(){", "  return false;\n}\nfunction pregHealthCanWrite(){", 'preg'],
  ['a pregnancy is not behind the picture', T, '    ${preg}${kids}\n', '    ${kids}\n', 'preg'],
  ['a pregnancy that is still going is one to look back on', T, "born?'Looking back':'Week by week'", "born?'Week by week':'Looking back'", 'preg'],
  ['with the pregnancy up, the picture says the child is showing', T, 'const inPreg=!!p && (viewingPreg || (!born && !state.babies.length));', 'const inPreg=!!p && !born && !state.babies.length;', 'preg'],
  ['a child\'s row leaves the pregnancy up', I, 'function switchBaby(id){ viewingPreg=false; state.activeBabyId=id;', 'function switchBaby(id){ state.activeBabyId=id;', 'preg'],
  ['a row runs off the side', I, '.td-what{min-width:0;', '.td-what{min-width:300px;', 'fit'],
];

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], downloadBehavior: downloadBehavior() });
  let bad = 0; const t0 = Date.now();
  try {
    const { out, S } = runner(browser), names = Object.keys(S).filter((k) => !ONLY.length || ONLY.includes(k));
    const pool = async (jobs, k) => { const q = jobs.slice(); await Promise.all(Array.from({ length: k }, async () => { while (q.length) await q.shift()(); })); };
    await pool(names.map((k) => async () => { try { await S[k](); } catch (e) { out.fail++; out.lines.push(`  FAIL ${k} stopped: ${e.message}`); } }), 3);
    out.lines.sort((a, b) => a.startsWith('  FAIL') - b.startsWith('  FAIL')).forEach((l) => console.log(l)); bad = out.fail;
    console.log(`NEW HOME: ${out.pass} passed, ${out.fail} failed (${Math.round((Date.now() - t0) / 1000)} s)`);
    if (SELF_TEST && !bad) {
      const lines = []; let missed = 0;
      await pool(COPIES.filter((c) => !ONLY.length || ONLY.includes(c[4])).map(([what, file, from, to, sec]) => async () => {
        const src = fs.readFileSync(path.join(ROOT, file), 'utf8'); if (src.split(from).length !== 2) { missed++; lines.push(`  NOT CAUGHT ${what}: its line is not there exactly once`); return; }
        const r = runner(browser, { file, body: src.replace(from, () => to) }); let stopped = ''; try { await r.S[sec](); } catch (e) { stopped = e.message; }
        if (!r.out.red.length) { missed++; lines.push(`  NOT CAUGHT ${what} (${sec})${stopped ? ': the section stopped, which proves nothing: ' + stopped : ''}`); } else lines.push(`  CAUGHT ${what} (${r.out.red.length} red: ${r.out.red[0]})`);
      }), 4);
      lines.sort().forEach((l) => console.log(l)); console.log(`NEW HOME: ${lines.length} broken copies, ${missed} not caught (${Math.round((Date.now() - t0) / 1000)} s)`); bad += missed;
    }
  } finally { await Promise.race([browser.close(), sleep(4000)]); }
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
