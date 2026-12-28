/* While Cubby keeps things quiet for one parent, Home congratulates nobody and offers nothing; care still speaks.
 *
 *   quiet   each celebrating or offering card is staged: another parent's Home offers it, hers does not
 *           (the month card, "growing up", the day-one keepsake, a new milestone, add a photo, what babies are
 *           working on, the good read). Install, the coach mark and the cues are refused by app/teach.js (its own gate)
 *   line    the daily line under an empty Notes card stays away, today and on a day gone back to, and leaves no rule or gap behind
 *   care    a dose due, a vaccine to catch up, an illness, a fever and a visit all stand on her Home
 *   back    with the everyday view they return, and nobody else's Home ever changed
 *
 *   node test/quiet-home.test.js [<base url of this tree's server>] [--self-test]
 *   --self-test: each broken copy of app/index.html turns its own row red
 * Fictional family (Bo; Maya, Sam). The clock stands at 2 Dec 2026 14:13, day and hour.
 */
'use strict';
const fs = require('fs'), path = require('path');
const puppeteer = require('../tools/node_modules/puppeteer-core');
const { downloadBehavior } = require('../tools/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv.slice(2).find((a) => /^http/.test(a)) || 'http://localhost:8080';
const SELF_TEST = process.argv.includes('--self-test');
const H = 3600000, D = 24 * H, NOW = new Date(2026, 11, 2, 14, 13).getTime();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HELD = { lossHolding: { local: { at: NOW - 5 * D } } };

const day = (n) => { const d = new Date(NOW + n * D); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const family = (age, x, baby) => Object.assign({
  babies: [Object.assign({ id: 'b1', name: 'Bo', birth: NOW - age * D, routines: [], allergies: [], country: 'us' }, baby)], activeBabyId: 'b1',
  events: [{ id: 'e1', type: 'feed', method: 'bottle', amount: 90, unit: 'ml', babyId: 'b1', time: NOW - H, authorId: 'local' }, { id: 'e2', type: 'diaper', kind: 'wet', babyId: 'b1', time: NOW - 2 * H, authorId: 'local' }],
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'us' }, meds: [], timers: {}, milestones: [], photos: [], vaccines: {}, illnesses: [], notes: [], pregnancy: null }, x);
/* [what, id in the one-card queue, family, the words on the card] */
const CARDS = [
  ['the month card', 'month', family(63), 'Bo is 2 months'],
  ['"growing up"', 'child', family(815), 'Bo is growing up'],
  ['the keepsake from the day of birth', 'poster', family(10), 'A keepsake from the day Bo arrived'],
  ['a new milestone and its keepsake', 'nudge', family(80, { milestones: [{ id: 'm1', babyId: 'b1', title: 'First smile', achievedAt: NOW - D }] }), 'Bo just reached'],
  ['add a photo', 'nudge', family(80), 'Add a photo in Moments'],   // the bar says Moments now (app/today.js); her quiet Home would say so too
  ['what babies are working on', 'nudge', family(80, { photos: [{ id: 'p1', babyId: 'b1', photoId: 'x', createdAt: NOW - 3 * D }] }), 'lots of babies are working on'],
  ['the good read', 'good-read', family(80), 'A good read for you'],
];
const CARE = family(230, {
  meds: [{ id: 'd1', babyId: 'b1', name: 'Vitamin D drops', dose: '1', unit: 'drop', pattern: { type: 'daily', times: ['13:40'] }, remind: false, active: true, createdAt: NOW - 3 * D }],
  vaccines: { b1: [{ id: 'v1', name: 'DTaP', group: '2 months', dueMonths: 2, given: false, missed: true }] },
  illnesses: [{ id: 'i1', babyId: 'b1', name: 'Cold', startedAt: NOW - 2 * D }],
}, { doctors: [{ id: 'dr1', name: 'Dr Okafor', role: 'Paediatrician', nextVisit: day(2) }] });
CARE.events.unshift({ id: 'e3', type: 'temperature', temp: 38.6, unit: 'C', babyId: 'b1', time: NOW - 0.5 * H, authorId: 'local' });

function runner(browser, body) {
  const out = { pass: 0, red: [], lines: [] };
  const ok = (name, c, x) => { if (c) { out.pass++; out.lines.push('  ok   ' + name); } else { out.red.push(name); out.lines.push('  FAIL ' + name + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 500) : '')); } };
  const open = async (state) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: downloadBehavior() }), p = await ctx.newPage();
    p.on('pageerror', (e) => ok('no error on the page', false, e.message)); await p.setBypassServiceWorker(true);
    await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    if (body) { await p.setRequestInterception(true); p.on('request', (r) => (new URL(r.url()).pathname === '/app/' ? r.respond({ status: 200, contentType: 'text/html', body }) : r.continue())); }
    await p.evaluateOnNewDocument((s, shift) => {
      const R = Date; function F(...a) { return a.length ? new R(...a) : new R(R.now() + shift); } F.prototype = R.prototype; F.now = () => R.now() + shift; F.parse = R.parse; F.UTC = R.UTC; window.Date = F;
      localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local');
      localStorage.setItem('cubby-seen-local', JSON.stringify({ tip_getstarted: 1, tip_logguide: 1, tip_ticker: 1, home: 1 }));
    }, state, NOW - Date.now());
    await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await p.waitForFunction(() => document.querySelector('.home-today') && typeof state !== 'undefined' && !document.querySelector('.boot'), { timeout: 20000 });
    p.home = (js) => p.evaluate((js) => { if (js) (0, eval)(js); closeSheet(); render(); const h = document.querySelector('.home-today'), c = document.createNodeIterator(h, NodeFilter.SHOW_COMMENT), ids = []; let n; while ((n = c.nextNode())) { const m = /^w:(.+)$/.exec(n.data); if (m) ids.push(m[1]); }
      return { queue: window.__homeOneCard.offered, ids, text: h.innerText.replace(/\s+/g, ' ') }; }, js || '');
    p.done = () => ctx.close(); return p;
  };
  const S = {
    async quiet() {
      for (const [what, id, st, words] of CARDS) {
        const a = await open(st), her = await open(Object.assign({}, st, HELD)), x = await a.home(), y = await her.home();
        ok(`(another parent's Home offers ${what})`, x.queue.includes(id), x.queue);
        ok(`her quiet Home does not offer ${what}`, !y.queue.includes(id) && !y.text.includes(words) && /Cubby is keeping things quiet for you/.test(y.text), { queue: y.queue, at: y.text.slice(Math.max(0, y.text.indexOf(words)), y.text.indexOf(words) + 80) });
        if (id === 'month') ok('and no card steps into the place it left', !y.queue.length && !/🎉|🎀|keepsake/i.test(y.text), y.queue);
        await a.done(); await her.done();
      }
    },
    async line() {
      // Read on the whole page: on today (2 Dec), a day back, and on 28 Nov, whose line is "Today you grew a person a little more". Gone back to with the card's own arrow.
      const st = family(80), a = await open(st), her = await open(Object.assign({}, st, HELD));
      const read = (p, back) => p.evaluate(async (back) => { for (let i = 0; i < (back || 0); i++) { document.querySelector('#daySurface .ds-arrow').click(); await new Promise((r) => setTimeout(r, 300)); }
        const all = document.body.innerText.replace(/\s+/g, ' ').toLowerCase(), card = document.querySelector('#daySurface .note-empty'), last = card && card.lastElementChild, box = card && card.getBoundingClientRect();
        return { day: document.querySelector('#daySurface .ds-day').innerText, lines: DAY_QUOTES.filter((q) => all.includes(q.toLowerCase())), of: quoteOfDay(surfaceDay()), text: card ? card.innerText.replace(/\s+/g, ' ') : null, add: !!document.querySelector('#daySurface .ds-add'),
          rules: card ? [...card.querySelectorAll('*')].filter((e) => parseFloat(getComputedStyle(e).borderTopWidth) > 0).length : null, below: last ? Math.round(box.bottom - last.getBoundingClientRect().bottom - parseFloat(getComputedStyle(card).paddingBottom)) : null }; }, back);
      for (const back of [0, 1, 3]) {
        const x = await read(a, back), y = await read(her, back), on = 'on ' + y.day;
        ok(`(another parent reads that day's line ${on})`, x.lines.length === 1 && x.lines[0] === x.of && x.rules === 1 && x.day === y.day, x);
        ok(`hers has none of the daily lines ${on}`, !y.lines.length && !/Cubby ·/i.test(y.text || ''), y);
        ok(`and no rule or gap where it was ${on}`, y.rules === 0 && y.below === 0, y);
        ok(`the card still says so, and offers a note ${on}`, /Nothing (yet today|was left on this day)\./.test(y.text || '') && y.add, y);
      }
      ok('(the last of those days is the one meant)', (await read(a)).of === 'Today you grew a person a little more. Quietly. Beautifully.');
      await her.home('clearMyLossHolding()'); const e = await read(her); ok('with the everyday view the line is back', e.lines.length === 1, e); await a.done(); await her.done();
    },
    async care() {
      const pills = ['dose', 'vaccine', 'illness', 'fever', 'visit'], says = ['Vitamin D drops due', 'A vaccine to catch up', 'Cold · day', 'Fever logged', 'Appointment soon'];
      const a = await open(CARE), her = await open(Object.assign({}, CARE, HELD)), x = await a.home(), y = await her.home();
      ok('(another parent\'s Home shows all five care cards)', pills.every((i) => x.ids.includes(i)), x.ids);
      pills.forEach((i, k) => ok(`her quiet Home still shows ${says[k].replace(' · day', '')}`, y.ids.includes(i) && y.text.includes(says[k]), y.ids)); await a.done(); await her.done();
    },
    async back() {
      const p = await open(Object.assign({}, family(63), HELD)), q = await p.home(), e = await p.home('clearMyLossHolding()');
      ok('with the everyday view the month card is back', !q.queue.includes('month') && e.queue.includes('month') && !/keeping things quiet/.test(e.text), [q.queue, e.queue]); await p.done();
      const s = await open(Object.assign({}, family(63), { lossHolding: { uidMaya: { at: NOW - 5 * D } } })), t = await s.home(); ok('quiet is hers alone: Sam\'s Home still has the month card', t.queue.includes('month') && !/keeping things quiet/.test(t.text), t.queue); await s.done();
    },
  };
  return { out, S };
}

/* [what is broken, from, to, the section that has to see it] */
const COPIES = [
  ['the month card speaks again', 'if(mv && !quietLoss && ', 'if(mv && ', 'quiet'],
  ['"growing up" speaks again', 'if(_cab && !quietLoss && ', 'if(_cab && ', 'quiet'],
  ['the keepsake from the day of birth speaks again', 'function posterOfferable(){\n  if(myLossHolding()) return null;', 'function posterOfferable(){\n', 'quiet'],
  ['the nudges speak again', 'w.nudge = (quietLoss || ', 'w.nudge = (', 'quiet'],
  ['the good read speaks again', "w['good-read'] = (quietLoss || ", "w['good-read'] = (", 'quiet'],
  ['the daily line speaks again', "${myLossHolding()?'':/* the daily line", "${false?'':/* the daily line", 'line'],
  ['a gap stays where it was', '.note-empty .qod-hint:last-child{margin-bottom:0;}\n', '', 'line'],
  ['a dose waits too', '  alertMeds().forEach(x=>{', '  (myLossHolding()?[]:alertMeds()).forEach(x=>{', 'care'],
  ['a vaccine waits too', 'const odv=vaccineOverdue();', 'const odv=myLossHolding()?null:vaccineOverdue();', 'care'],
  ['an illness waits too', 'al.illness += alertPill(', 'if(!myLossHolding()) al.illness += alertPill(', 'care'],
  ['a fever waits too', 'const fev=lastFeverEvent();', 'const fev=myLossHolding()?null:lastFeverEvent();', 'care'],
  ['a visit waits too', 'const uv=upcomingVisit();', 'const uv=myLossHolding()?null:upcomingVisit();', 'care'],
  ['everybody\'s Home goes quiet', 'const quietLoss=!!myLossHolding();', 'const quietLoss=!!state.lossHolding;', 'back'],
];

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], downloadBehavior: downloadBehavior() });
  let bad = 0; const t0 = Date.now(), secs = () => Math.round((Date.now() - t0) / 1000);
  const pool = async (jobs, k) => { const q = jobs.slice(); await Promise.all(Array.from({ length: k }, async () => { while (q.length) await q.shift()(); })); };
  try {
    const { out, S } = runner(browser);
    await pool(Object.keys(S).map((k) => async () => { try { await S[k](); } catch (e) { out.red.push(k); out.lines.push(`  FAIL ${k} stopped: ${e.message}`); } }), 3);
    out.lines.forEach((l) => console.log(l)); bad = out.red.length; console.log(`QUIET HOME: ${out.pass} passed, ${bad} failed (${secs()} s)`);
    if (SELF_TEST && !bad) {
      const src = fs.readFileSync(path.join(__dirname, '../app/index.html'), 'utf8'); let missed = 0;
      await pool(COPIES.map(([what, from, to, sec]) => async () => {
        if (src.split(from).length !== 2) { missed++; console.log(`  NOT CAUGHT ${what}: its line is not there exactly once`); return; }
        const r = runner(browser, src.replace(from, () => to)); let stopped = ''; try { await r.S[sec](); } catch (e) { stopped = e.message; }
        if (r.out.red.length) console.log(`  CAUGHT ${what} (${r.out.red.length} red: ${r.out.red[0]})`); else { missed++; console.log(`  NOT CAUGHT ${what}${stopped ? ': the section stopped, which proves nothing: ' + stopped : ''}`); }
      }), 4);
      console.log(`QUIET HOME: ${COPIES.length} broken copies, ${missed} not caught (${secs()} s)`); bad += missed;
    }
  } finally { await Promise.race([browser.close(), sleep(4000)]); }
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
