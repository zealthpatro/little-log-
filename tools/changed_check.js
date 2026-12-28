#!/usr/bin/env node
/* How Bo has changed: the numbers (app/changed.js) and the card (index.html's own code, run in node), on made-up logs.
 *
 * The rules the card lives by, each a row here (Design Guy's boards and the CEO, 25 Dec 2026):
 *   then and now only, never better or worse, no arrows, no advice; nothing under loss holding; no card in a week
 *   that cannot be compared; a clash with the month card moves it once, by a day, then it waits a week; no health
 *   word, medicine or dose; only circle names the viewer may see, nobody who has left.
 *
 * Pure node, no browser. The time zone and every clock are pinned, the DAY as well as the hour.
 *
 *   node tools/changed_check.js               the suite
 *   node tools/changed_check.js --self-test   the suite, then broken copies that must each fail
 */
process.env.TZ = 'Europe/London';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'app', 'changed.js');
const RHY = path.join(ROOT, 'app', 'rhythm.js');
const DAY = 86400000, HOUR = 3600000, MIN = 60000;
const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi || 0, 0, 0).getTime();

function load(changedSrc) {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'app', 'since-rules.js'), 'utf8'), ctx);   // monthsOld, as the app counts months
  vm.runInContext(fs.readFileSync(RHY, 'utf8'), ctx);
  vm.runInContext(changedSrc, ctx);
  return Object.assign({}, ctx.CubbyChanged, { CubbyChanged: ctx.CubbyChanged, CubbyRhythm: ctx.CubbyRhythm });
}

/* Bo, first logged on Friday 23 October 2026, by you, Nana and Gran (Gran has since left the circle). Four naps a
   day at first, three from day 40, two from day 100; first naps drift later as she grows. Seeded, so every run is
   the same family. */
function family(nowT, o) {
  o = o || {};
  let seed = 5; const r = () => (seed = seed * 16807 % 2147483647) / 2147483647, j = (m) => (r() - 0.5) * 2 * m * MIN;
  const start = at(2026, 10, 23, 0), ev = []; let n = 0;
  const who = o.who || ['me', 'u_nana', 'u_gran'];
  const add = (x) => ev.push(Object.assign({ id: 'e' + n++, babyId: 'b1', authorId: who[n % who.length] }, x));
  for (let T = start; T < nowT; T = at(new Date(T).getFullYear(), new Date(T).getMonth() + 1, new Date(T).getDate() + 1, 0)) {
    const age = Math.round((T - start) / DAY);
    if (o.onlyNappies) { add({ type: 'diaper', kind: 'wet', time: T + 9 * HOUR }); continue; }
    const naps = age < 40 ? 4 : age < 100 ? 3 : 2, w1 = (70 + age * 0.8) * MIN, gap = (80 + age * 0.6) * MIN;
    const wake = T + 7 * HOUR + j(15);
    add({ type: 'sleep', time: T - 4.5 * HOUR, end: T + (age < 40 ? 1.5 : age < 100 ? 3 : 4.5) * HOUR + j(10) });
    add({ type: 'sleep', time: T + (age < 40 ? 1.7 : 3.2) * HOUR, end: wake });
    let s = wake + w1 + j(10);
    for (let k = 0; k < naps; k++) { const e = s + 50 * MIN + j(10); add({ type: 'sleep', time: s, end: e }); s = e + gap + j(10); }
    let f = wake + 15 * MIN; const fg = age < 40 ? 2.2 : 3;
    while (f < T + 19.5 * HOUR) { add({ type: 'feed', method: 'bottle', time: f }); f += fg * HOUR + j(10); }
    add({ type: 'diaper', kind: 'wet', time: T + 9 * HOUR });
  }
  add({ type: 'feed', method: 'solids', time: at(2027, 2, 2, 12) });
  return ev.filter(e => e.time < nowT && (!e.end || e.end < nowT));
}
const NAMES = { u_nana: 'Nana' };             // Gran has left: she is not in the names the viewer may see
const TOOTH = [{ key: 'tooth', babyId: 'b1', achievedAt: at(2027, 4, 9, 10) }];
const BO = { id: 'b1', name: 'Bo', birth: at(2026, 10, 9, 6) };
// Her first log is Thursday 22 October 2026, 7:30pm (the night before day one).
const T2M = at(2026, 12, 27, 8, 40), T6M = at(2027, 4, 25, 8, 40), TFIRST = at(2026, 11, 3, 8, 40), T5D = at(2026, 10, 27, 8, 40);
const TYEAR = at(2027, 10, 28, 8, 40);   // a Thursday, her day
const sum = (C, now, extra) => C.summary(Object.assign({ events: family(now), milestones: TOOTH, baby: BO, now, me: 'me', names: NAMES }, extra || {}));

function logic(C, quiet) {
  let pass = 0, fail = 0; const failed = [];
  const ok = (n, c, x) => { if (c) { pass++; if (!quiet) console.log('  ok   ' + n); } else { fail++; failed.push(n); if (!quiet) console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
  const R = C.CubbyRhythm;
  if (!quiet) console.log('\n1. when there is something to keep side by side');
  ok('under a week of logs there is no card', sum(C, T5D) === null, sum(C, T5D));
  ok('under four weeks of logs there is no card (Today\'s rhythm keeps the slot)', sum(C, TFIRST) === null && sum(C, at(2026, 11, 18, 8, 40)) === null);
  const nap = family(T2M, { onlyNappies: true });
  ok('a family that logs only nappies has nothing to compare, so no card', C.summary({ events: nap, milestones: [], baby: BO, now: T2M, me: 'me', names: NAMES }) === null);

  if (!quiet) console.log('\n1b. weeks, from day 28 until two whole months (board Changed-4-weeks)');
  const d27 = sum(C, at(2026, 11, 18, 8, 40)), d28 = sum(C, at(2026, 11, 19, 8, 40));
  ok('day 27 after her first log\'s day: no card', d27 === null, d27 && C.title(d27, 'Bo'));
  ok('day 28: "Four weeks of Bo\'s days", her first week against the 7 whole days just finished', d28 && d28.kind === 'weeks' && C.title(d28, 'Bo') === 'Four weeks of Bo\'s days' && d28.thenLabel === 'the week of 22 October' && d28.columns.length === 4, d28 && [C.title(d28, 'Bo'), d28.thenLabel, d28.columns.length]);
  ok('four naps every week so far: "usually 4 since the week of 22 October"', d28 && C.napsLine(d28.columns, d28.thenLabel, true) === 'usually 4 since the week of 22 October', d28 && C.napsLine(d28.columns, d28.thenLabel, true));
  ok('a change after her first week reads as the board: "usually 5 in the week of 24 October, 4 since"', C.napsLine([{ k: 0, first: true, naps: 5, from: 0 }, { k: 1, naps: 4, from: 0 }, { k: 2, naps: 4, from: 0 }, { k: 3, naps: 4, from: 0 }], 'the week of 24 October', true) === 'usually 5 in the week of 24 October, 4 since');
  const w7 = sum(C, at(2026, 12, 10, 8, 40));
  ok('seven weeks: four columns, her first week then the last three, with weeks left out between', w7 && C.title(w7, 'Bo') === 'Seven weeks of Bo\'s days' && w7.columns.map(c => c.k).join() === '0,4,5,6', w7 && w7.columns.map(c => c.k));
  ok('with weeks left out, the naps line says only the two ends: "usually 4 in the week of 22 October, 3 this week"', w7 && C.napsLine(w7.columns, w7.thenLabel, true) === 'usually 4 in the week of 22 October, 3 this week', w7 && C.napsLine(w7.columns, w7.thenLabel, true));
  const eve = sum(C, at(2026, 12, 21, 8, 40)), two = sum(C, at(2026, 12, 22, 8, 40));
  ok('the day before two whole months is still weeks', eve && eve.kind === 'weeks' && C.title(eve, 'Bo') === 'Eight weeks of Bo\'s days', eve && C.title(eve, 'Bo'));
  ok('two months exactly is months: "Two months of Bo\'s days" is the first months title', two && two.kind === 'months' && C.title(two, 'Bo') === 'Two months of Bo\'s days', two && C.title(two, 'Bo'));
  const late = at(2026, 12, 2, 8, 40), lt = C.summary({ events: family(late).filter(e => e.time >= at(2026, 10, 31, 0)), milestones: [], baby: BO, now: late, me: 'me', names: NAMES });
  ok('a first log on 31 Oct and a look on 2 Dec is weeks, never "One month"', lt && lt.kind === 'weeks' && C.title(lt, 'Bo') === 'Four weeks of Bo\'s days', lt && C.title(lt, 'Bo'));
  if (!quiet) console.log('\n2. two months: then and now');
  const a = sum(C, T2M);
  ok('two months in, it is "Two months of Bo\'s days"', a && a.kind === 'months' && C.title(a, 'Bo') === 'Two months of Bo\'s days', a && C.title(a, 'Bo'));
  ok('"then" is her first fortnight, named "late October"', a && a.thenLabel === 'late October', a && a.thenLabel);
  ok('under three months, "now" is this week', a && a.now === 'week');
  ok('the wake range is first nap against first nap, from her own logs', a && a.wake && a.wake.then.kind === 'first' && a.wake.now.kind === 'first' && R.span(a.wake.then) === '1h 10m to 1h 20m' && R.span(a.wake.now) === '1h 55m to 2h 5m', a && a.wake && [R.span(a.wake.then), R.span(a.wake.now)]);
  ok('naps a day, month by month: "usually 4 in late October and November, 3 in December"', a && C.napsLine(a.columns, a.thenLabel) === 'usually 4 in late October and November, 3 in December', a && C.napsLine(a.columns, a.thenLabel));
  ok('a first dated after today is not on the card (the tooth is logged for April)', a && a.firsts.length === 0, a && a.firsts);
  const fut = C.summary({ events: family(T2M).concat([{ id: 'sx', type: 'feed', method: 'solids', babyId: 'b1', authorId: 'me', time: T2M + 3 * DAY }]), milestones: [], baby: BO, now: T2M, me: 'me', names: NAMES });
  ok('nor a solids feed dated after today', fut && fut.firsts.length === 0, fut && fut.firsts);

  if (!quiet) console.log('\n3. six months');
  const b = sum(C, T6M);
  ok('after three months, "now" is this month', b && b.now === 'month' && C.title(b, 'Bo') === 'Six months of Bo\'s days');
  ok('runs of months join, the last one "since": "... 3 in December and January, 2 since February"', b && C.napsLine(b.columns, b.thenLabel) === 'usually 4 in late October and November, 3 in December and January, 2 since February', b && C.napsLine(b.columns, b.thenLabel));
  ok('firsts come from her logs, in order: first solids 2 Feb, first tooth 9 Apr', b && b.firsts.map(x => x.what + ' ' + C.shortDate(x.at)).join(', ') === 'first solids 2 Feb, first tooth 9 Apr', b && b.firsts);
  ok('the longest night is a number from her logs, then and now', b && b.night && R.dur(b.night.then) === '6h 8m' && R.dur(b.night.now) === '11h 43m', b && b.night && [R.dur(b.night.then), R.dur(b.night.now)]);

  if (!quiet) console.log('\n3b. past a year (board Changed-12-months)');
  const y = sum(C, TYEAR);
  ok('"then" names its year: "October 2026"', y && y.thenLabel === 'October 2026' && y.otherYear === true, y && y.thenLabel);
  ok('seven columns: her first month, then the last six; with months left out the naps line says only the two ends ("2 this month", never "2 since May")', y && y.columns.length === 7 && y.columns[0].k === 2026 * 12 + 9 && y.columns[1].k === 2027 * 12 + 4 && C.napsLine(y.columns, y.thenLabel) === 'usually 4 in October 2026, 2 this month', y && C.napsLine(y.columns, y.thenLabel));
  ok('six months stays "late October" (board Changed-6-months), only a year names the year', b && b.thenLabel === 'late October' && b.otherYear === false && C.shortDate(y.start, y.otherYear) === '22 Oct 2026');
  ok('no week left out but counts that differ after the first: only the two ends', C.napsLine([{ k: 0, first: true, naps: 5 }, { k: 1, naps: 4 }, { k: 2, naps: 4 }, { k: 3, naps: 3 }], 'the week of 24 October', true) === 'usually 5 in the week of 24 October, 3 this week');
  const ny = sum(C, at(2027, 10, 10, 8, 40)), nyt = ny && C.napsLine(ny.columns, ny.thenLabel);
  ok('11 months, 22 Oct 2026 seen on 10 Oct 2027: the last column is October again, so the year view (title, then, columns, since)', ny && ny.months === 11 && C.title(ny, 'Bo') === 'Eleven months of Bo\'s days' && ny.otherYear === true && ny.thenLabel === 'October 2026' && ny.columns[0].month === 9 && ny.columns[6].month === 9 && C.shortDate(ny.start, ny.otherYear) === '22 Oct 2026' && /^usually 4 in October 2026, /.test(nyt), ny && [ny.months, ny.otherYear, ny.thenLabel, nyt]);
  if (!quiet) console.log('\n4. what it may never say');
  const planted = family(T2M).concat([
    { id: 'm1', type: 'medicine', babyId: 'b1', authorId: 'u_doc', name: 'Calpol', dose: '2.5ml', time: at(2026, 12, 3, 9) },
    { id: 't1', type: 'temp', babyId: 'b1', authorId: 'u_doc', temp: 38.4, time: at(2026, 12, 3, 9) },
    { id: 'n1', type: 'note', babyId: 'b1', authorId: 'u_doc', text: 'rash on arm', time: at(2026, 12, 3, 9) }]);
  const p = C.summary({ events: planted, milestones: TOOTH, baby: BO, now: T2M, me: 'me', names: Object.assign({ u_doc: 'Dr Ade' }, NAMES) });
  ok('a medicine, a temperature and a note change nothing, and their author is not named', JSON.stringify(p) === JSON.stringify(a), p && p.by);
  ok('only names the viewer may see: Gran has left, so her logs count and her name does not', a && a.by.join(',') === 'you,Nana' && a.logs === family(T2M).length, a && [a.by, a.logs]);
  ok('four people read "you, Nana and 2 others"', C.byLine(['you', 'Nana', 'Sam', 'Ali']) === 'you, Nana and 2 others');
  const bad = family(T2M).concat([{ id: 'x1', type: 'sleep', babyId: 'b1', authorId: 'me', time: at(2016, 10, 22, 13), end: at(2016, 10, 22, 14) }, { id: 'x2', type: 'feed', method: 'bottle', babyId: 'b1', authorId: 'me', time: at(2030, 1, 3, 9) }]);
  const bd = C.summary({ events: bad, milestones: TOOTH, baby: BO, now: T2M, me: 'me', names: NAMES });
  ok('a mistyped year (a log dated before her birth, one after now) is never "then", nor counted', JSON.stringify(bd) === JSON.stringify(a), bd && [bd.start, bd.logs]);
  ok('the start is her first real log, the day the card turns on', C.startOf(bad, 'b1', BO.birth, T2M) === a.start && new Date(a.start).getDay() === 4);
  const tw = family(T2M).concat(family(T2M).map(e => Object.assign({}, e, { id: 'r' + e.id, babyId: 'b2', time: e.time - 40 * MIN, end: e.end && e.end - 40 * MIN })));
  const twn = C.summary({ events: tw, milestones: TOOTH.concat([{ key: 'tooth', babyId: 'b2', achievedAt: at(2026, 12, 1, 9) }]), baby: BO, now: T2M, me: 'me', names: NAMES });
  ok('twins: the other baby\'s logs and firsts never count', JSON.stringify(twn) === JSON.stringify(a), twn && [twn.logs, twn.firsts]);
  ok('a deleted entry is not counted', (() => { const e = family(T2M); e[0].deleted = true; const d = C.summary({ events: e, milestones: [], baby: BO, now: T2M, me: 'me', names: NAMES }); return d && d.logs === a.logs - 1; })());
  return { pass, fail, failed };
}

/* ---- the card, as index.html builds it ---- */
function fnSrc(html, name) {
  const i = html.indexOf('\nfunction ' + name + '(');
  if (i < 0) throw new Error('index.html has no function ' + name);
  const rest = html.slice(i + 1), m = rest.slice(1).search(/\n(function |\/\*|\/\/ |const |let )/);
  return m < 0 ? rest : rest.slice(0, m + 1);
}
const CARD_FNS = ['cardHead', 'cardProLine', 'changedKey', 'changedDue', 'hideChanged', 'changedNames', 'changedCard', 'changedPro', 'changedCount', 'changedSeen'];
function cardEnv(html, changedSrc) {
  const C = load(changedSrc || fs.readFileSync(SRC, 'utf8'));
  const store = {}, env = {
    clock: T2M, loss: false, mv: 0, proHidden: false, stage: 'baby', pending: false, counted: [], events: family(T2M), milestones: TOOTH,
    info: { me: { name: 'Sam Lee' }, u_nana: { relationship: 'Nana' } }, former: { u_gran: { relationship: 'Gran' } } };
  const day = (t) => { const d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
  const ctx = {
    console, CubbyChanged: C.CubbyChanged, CubbyRhythm: C.CubbyRhythm,
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    now: () => env.clock, dayKey: day, quickUid: () => 'me', myLossHolding: () => env.loss, rhythmOpen: () => true,
    monthiversary: () => env.mv, homeHidden: () => false, hasSeen: () => false,
    activeBaby: () => BO, stageOf: () => env.stage, proHidden: () => env.proHidden, proWaitlistJoined: () => false, historyPending: () => env.pending,
    escapeHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'), I: { moon: '<svg></svg>' }, render: () => {}, openImport: () => {}, openPro: () => {},
    get state() { return { events: env.events, milestones: env.milestones }; }
  };
  ctx.window = { CubbyChanged: C.CubbyChanged, CubbyRhythm: C.CubbyRhythm, cubbyTrack: (n, p) => env.counted.push(n + ':' + p.outcome + ':' + Object.keys(p).join(',')), get LL() { return { memberInfo: env.info, formerMemberInfo: env.former }; } };
  vm.createContext(ctx);
  vm.runInContext(CARD_FNS.map(n => fnSrc(html, n)).join('\n') + '\nthis.__card = changedCard; this.__hide = hideChanged;', ctx);
  return { env, store, card: () => ctx.__card(), hide: () => ctx.__hide() };
}
const text = (h) => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

function cardChecks(html, quiet, changedSrc) {
  let pass = 0, fail = 0; const failed = [];
  const ok = (n, c, x) => { if (c) { pass++; if (!quiet) console.log('  ok   ' + n); } else { fail++; failed.push(n); if (!quiet) console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
  // Her first log was a Thursday, so Thursday is her day.
  const SUN = at(2026, 12, 24, 8, 40), MON = at(2026, 12, 25, 8, 40), TUE = at(2026, 12, 26, 8, 40), SUN2 = at(2026, 12, 31, 8, 40), FIRST = at(2027, 1, 1, 8, 40), SUNDAY = at(2026, 12, 27, 8, 40);
  let k = cardEnv(html, changedSrc); k.env.clock = SUN; k.env.events = family(SUN);
  const c = k.card(), t = text(c);
  if (!quiet) console.log('\n5. when the card is on home');
  ok('on her day (the weekday of her first log) it shows, titled "Two months of Bo\'s days"', t.indexOf('Two months of Bo\'s days') >= 0, t.slice(0, 120));
  ok('seen, it is counted once as which kind, the outcome alone', k.env.counted.join() === 'changed.card:compared:outcome' && (k.card(), k.env.counted.length === 1), k.env.counted);
  k.env.clock = MON; ok('the next day it does not', k.card() === '');
  k.env.clock = SUNDAY; k.env.events = family(SUNDAY); ok('nor on a Sunday, which is not her day', k.card() === '');
  k.env.clock = FIRST; k.env.events = family(FIRST); ok('nor on the 1st of the month', k.card() === '');
  k = cardEnv(html, changedSrc); k.env.clock = SUN; k.env.events = family(SUN); k.env.pending = true; k.env.mv = 2;
  ok('while older entries are still loading: no card, and not even "moved" is written', k.card() === '' && Object.keys(k.store).length === 0, k.store);
  k.env.pending = false; k.env.mv = 0; ok('...and once they are in, the card', k.card() !== '');
  k = cardEnv(html, changedSrc); k.env.clock = SUN; k.env.events = family(SUN); k.env.loss = true;
  ok('under loss holding it says nothing', k.card() === '');
  k = cardEnv(html, changedSrc); k.env.clock = SUN; k.env.events = family(SUN); k.env.mv = 2;
  ok('a Sunday the month card is up: it gives way', k.card() === '');
  k.env.clock = MON; k.env.mv = 0; ok('...and comes the next day, once', k.card() !== '');
  k.env.clock = TUE; ok('...and not the day after that: it waits for the next Sunday', k.card() === '');
  k.env.clock = SUN2; k.env.events = family(SUN2); ok('...which it keeps', k.card() !== '');
  k = cardEnv(html, changedSrc); k.env.clock = SUN; k.env.events = family(SUN); k.hide();
  ok('its × puts it away for the day', k.card() === '');
  k.env.clock = SUN2; k.env.events = family(SUN2); ok('...only for the day', k.card() !== '');
  k = cardEnv(html, changedSrc); k.env.clock = SUN; k.env.events = family(SUN); k.env.stage = 'pregnancy';
  ok('it is a baby card: nothing in pregnancy', k.card() === '');

  ok('it takes the rhythm card\'s slot, one card, and the free wake line stays where it always is (CEO)', /const rhCard = chCard \? '' : rhythmCard\(\);/.test(html) && /const wwLine = rhCard \? '' : wakeWindowLine\(td && todayNoteHolds\(\)\);/.test(html));
  const allow = fs.readFileSync(path.join(ROOT, 'app', 'usage-allowlist.js'), 'utf8'), m = allow.match(/"changed\.card":\s*\{[\s\S]*?"enum":\s*\[([^\]]*)\]/);
  const sent = [...new Set((html.match(/changed(?:Seen|Count)\('([a-z_]+)'\)/g) || []).map(x => x.match(/'([a-z_]+)'/)[1]))].sort().join();
  const listed = m ? m[1].replace(/[\s"]/g, '').split(',').sort().join() : '';
  ok('every outcome the card sends is on the usage allowlist, so it arrives (and nothing else is)', sent && sent === listed, [sent, listed]);
  ok('one head for both cards, stacking the cub above the title when the column beside it is under 140px (board Head-stacked)', /\.rh-card\{container-type:inline-size;\}/.test(html) && /@container \(max-width:237px\)\{\s*\.rh-head\{flex-direction:column;/.test(html) && /const head=\(art,h\)=>cardHead\(/.test(html));
  k = cardEnv(html, changedSrc); k.env.clock = TYEAR; k.env.events = family(TYEAR);
  const yc = k.card();
  ok('past a year: "Oct 2026" under the first column, a dashed line for the months left out, "now" under the last', /Oct<small class="ch-sub">2026<\/small>/.test(yc) && /ch-col[^"]* cut"/.test(yc) && /<small class="ch-sub">now<\/small>/.test(yc) && /since 22 Oct 2026/.test(text(yc)), text(yc).slice(0, 300));
  k = cardEnv(html, changedSrc); k.env.clock = at(2026, 11, 19, 8, 40); k.env.events = family(k.env.clock);
  const wc = text(k.card());
  ok('four weeks on the card: week-start dates under the columns, "This week" last, then named "the week of 22 October"', /22 Oct 29 Oct 5 Nov This week/.test(wc) && /In the week of 22 October, Bo was usually awake [^.]+\. This week it's been/.test(wc), wc.slice(0, 260));
  k = cardEnv(html, changedSrc); k.env.clock = at(2027, 10, 14, 8, 40); k.env.events = family(k.env.clock);
  const oc = k.card(), oct = text(oc);
  ok('11 months on the card (Thursday 14 Oct 2027): "In October 2026", "Oct 2026" and "Oct now" under the columns, "since 22 Oct 2026"', /Eleven months of Bo's days/.test(oct) && /In October 2026, Bo was usually awake/.test(oct) && /Oct<small class="ch-sub">2026<\/small>/.test(oc) && /Oct<small class="ch-sub">now<\/small>/.test(oc) && /since 22 Oct 2026/.test(oct) && !/late October/.test(oct), oct.slice(0, 260));
  if (!quiet) console.log('\n6. what it says');
  ok('never better or worse, no advice, no countdown: none of those words', !/\b(better|worse|more than|less than|should|try|improv\w*|progress|behind|ahead|normal|well done|great|only)\b/i.test(t), (t.match(/\b(better|worse|more than|less than|should|try|improv\w*|progress|behind|ahead|normal|well done|great|only)\b/i) || [])[0]);
  ok('no arrows anywhere in the card', !/[→←↑↓⬆⬇➜▲▼]|&rarr;|&uarr;|&darr;/.test(c));
  ok('no em dash', c.indexOf('—') < 0);
  ok('then and now sit side by side in one sentence pair', /In late October, Bo was usually awake [^.]+\. This week it's been [^.]+\./.test(t), t.slice(0, 200));
  ok('who logged: "by you and Nana"; Gran has left, so she is not named', /by you and Nana\./.test(t) && t.indexOf('Gran') < 0, (t.match(/From .*/) || [])[0]);
  k = cardEnv(html, changedSrc); k.env.clock = SUN; k.env.events = family(SUN).concat([{ id: 'm1', type: 'medicine', babyId: 'b1', authorId: 'me', name: 'Calpol', dose: '2.5ml', time: SUN - DAY }]);
  const tm = text(k.card());
  ok('no medicine, no dose', tm.indexOf('Calpol') < 0 && tm.indexOf('2.5') < 0 && !/medicine|dose|fever|temperature/i.test(tm));
  k = cardEnv(html, changedSrc); k.env.clock = SUN; k.env.events = family(SUN); k.env.proHidden = true;
  ok('the Pro line is not in the iPhone app', text(k.card()).indexOf('Pro') < 0);
  k.env.proHidden = false; ok('...and is on the web', text(k.card()).indexOf('This will be part of Cubby Pro') >= 0);
  k = cardEnv(html, changedSrc); k.env.clock = at(2026, 11, 12, 8, 40); k.env.events = family(k.env.clock);
  ok('three weeks in, on her day: no card, so the rhythm card keeps the slot', k.card() === '' && /const rhCard = chCard \? '' : rhythmCard\(\);/.test(html));
  return { pass, fail, failed };
}

const LOGIC_MUTANTS = [
  ['a card under four weeks', "if (days < MIN_DAYS) return null;", "if (days < 7) return null;"],
  ['a card with nothing compared', "return (o.wake || o.night || o.feedsADay) ? o : null;", "return o;"],
  ['anybody in the logs is named', "return u === me || (names && names[u]);", 'return true;'],
  ['a tooth logged after today is shown', '+m.achievedAt >= from && +m.achievedAt <= now; })[0];', '+m.achievedAt >= from; })[0];'],
  ['a solids feed after today is shown', '+e.time >= from && +e.time <= now; })', '+e.time >= from; })'],
  ['the run that reaches this month loses "since"', "if (r.to === lastIdx && r.cols.length > 1) return r.naps + ' since ' + name(c0);", ''],
  ['a medicine counts as a log', 'var LOG_TYPES = { feed: 1, sleep: 1, diaper: 1 };', 'var LOG_TYPES = { feed: 1, sleep: 1, diaper: 1, medicine: 1, temp: 1, note: 1 };'],
  ['a log before her birth becomes "then"', "var from = birth ? day0(+birth) : -Infinity;", 'var from = -Infinity;'],
  ['a log after now counts', "isFinite(+e.time) && +e.time >= from && +e.time <= now;", "isFinite(+e.time) && +e.time >= from;"],
  ['months by the calendar page', "var months = monthsBetween(start, now), columns", "var months = monthKey(now) - monthKey(start), columns"],
  ['the chart grows a column a month for ever', "if (keys.length > 7) keys = [k0].concat(keys.slice(-6));", ''],
  ['"then" past a year loses its year', "if (withYear) return MONTHS[d.getMonth()] + ' ' + d.getFullYear();", ''],
  ['months left out read as a change', "if (columns.length > 1 && columns[1].k != null && columns[1].k !== columns[0].k + 1) {", "if (false) {"],
  ['two bare "Oct"s just before a year', "var yearView = months >= 12 || (kN > k0 && kN % 12 === k0 % 12);", "var yearView = months >= 12;"],
  ['weeks list every run again', "if (whole && one) return", "if (false) return"],
  ['six months names the year', "thenLabel: partOf(start, yearView), otherYear: yearView,", "thenLabel: partOf(start, true), otherYear: true,"],
  ['weeks run on past two months', "if (months < 2) {", "if (months < 3) {"],
  ['a part week counts as this week', "var W = Math.floor(days / 7),", "var W = Math.ceil((now - s0) / DAY / 7),"],
  ['weeks grow a column a week', "if (idx.length > 4) idx = [0].concat(idx.slice(-3));", ''],
  ['deleted entries count', "return e && LOG_TYPES[e.type] === 1 && !e.deleted && e.babyId === babyId", "return e && LOG_TYPES[e.type] === 1 && e.babyId === babyId"]
];
const CARD_MUTANTS = [
  ['it shows under loss holding', "if(myLossHolding() || !window.CubbyChanged", "if(!window.CubbyChanged"],
  ['a clash does not move it', "if(clash){ try{ const n=new Date(t); n.setDate(n.getDate()+1); localStorage.setItem(changedKey('moved'), dayKey(n.getTime())); }catch(e){} return false; }", 'if(clash){ return false; }'],
  ['a clash is ignored', 'if(clash){', 'if(false){'],
  ['the × hides it for good', "try{ if(localStorage.getItem(changedKey('hidden'))===today) return false; }catch(e){}", "try{ if(localStorage.getItem(changedKey('hidden'))) return false; }catch(e){}"],
  ['somebody who has left is named', 'const info=(window.LL&&window.LL.memberInfo)||{}, out={};', 'const info=Object.assign({},(window.LL&&window.LL.formerMemberInfo)||{},(window.LL&&window.LL.memberInfo)||{}), out={};'],
  ['an arrow between then and now', "${cap} it's been", "→ ${cap} it's been"],
  ['a verdict word', "${cap} it's been", "${cap} it's been better at"],
  ['it shows every day', "if(!due) return moved===today;", ''],
  ['it waits for no history', "|| !rhythmOpen() || historyPending()) return '';", "|| !rhythmOpen()) return '';"],
  ['back to Sunday', "const due=d.getDay()===new Date(startTs).getDay();", 'const due=d.getDay()===0;'],
  ['the 1st of the month again', "const due=d.getDay()===new Date(startTs).getDay();", 'const due=d.getDay()===new Date(startTs).getDay() || d.getDate()===1;'],
  ['an outcome the allowlist drops', "changedSeen('compared');", "changedSeen('months');"],
  ['the head never stacks', '@container (max-width:237px){\n  .rh-head{flex-direction:column;', '@container (max-width:1px){\n  .rh-head{flex-direction:column;'],
  ['no year under the first column', ": c.first&&s.otherYear ? `${M3(c.month)}<small", ": false ? `${M3(c.month)}<small"],
  ['weeks labelled as months', "const lab=(c,i)=>W ? (i===shown.length-1 ? 'This week' : D(c)) :", "const lab=(c,i)=>false ? 0 :"],
  ['both cards on one home', "const rhCard = chCard ? '' : rhythmCard();", 'const rhCard = rhythmCard();'],
  ['the free wake line gone on its days', "const wwLine = rhCard ? '' : wakeWindowLine(td && todayNoteHolds());", "const wwLine = (rhCard || chCard) ? '' : wakeWindowLine(td && todayNoteHolds());"],
  ['it shows in pregnancy', "if(!b || stageOf(b)!=='baby') return '';", "if(!b) return '';"]
];

const real = load(fs.readFileSync(SRC, 'utf8'));
const HTML = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
let bad = 0;
const r = logic(real, false); bad += r.fail;
const cc = cardChecks(HTML, false); bad += cc.fail;
if (process.argv.includes('--self-test')) {
  console.log('\n7. broken copies must each fail');
  const src = fs.readFileSync(SRC, 'utf8');
  LOGIC_MUTANTS.forEach(([name, a, b]) => {
    if (src.split(a).length !== 2) { bad++; console.log('  FAIL mutant "' + name + '" no longer matches app/changed.js exactly once'); return; }
    const mut = src.replace(a, b);
    let m; try { m = logic(load(mut), true); if (!m.fail) m = cardChecks(HTML, true, mut); } catch (e) { m = { fail: 1, failed: ['threw ' + e.message] }; }
    if (m.fail) console.log('  ok   red: ' + name + ' (' + m.failed[0] + ')'); else { bad++; console.log('  FAIL survived: ' + name); }
  });
  CARD_MUTANTS.forEach(([name, a, b]) => {
    if (HTML.split(a).length !== 2) { bad++; console.log('  FAIL mutant "' + name + '" no longer matches index.html exactly once'); return; }
    let m; try { m = cardChecks(HTML.replace(a, b), true); } catch (e) { m = { fail: 1, failed: ['threw ' + e.message] }; }
    if (m.fail) console.log('  ok   red: ' + name + ' (' + m.failed[0] + ')'); else { bad++; console.log('  FAIL survived: ' + name); }
  });
}
console.log('\n' + (bad ? 'CHANGED: FAIL (' + bad + ')' : 'CHANGED: PASS (' + (r.pass + cc.pass) + ' checks)'));
process.exit(bad ? 1 : 0);
