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
const BO = { id: 'b1', name: 'Bo' };
// Sat 5 Dec 2026, Mon 12 Apr 2027, Tue 3 Nov 2026, Thu 29 Oct 2026
const T2M = at(2026, 12, 5, 8, 40), T6M = at(2027, 4, 12, 8, 40), TFIRST = at(2026, 11, 3, 8, 40), T5D = at(2026, 10, 27, 8, 40);
const sum = (C, now, extra) => C.summary(Object.assign({ events: family(now), milestones: TOOTH, baby: BO, now, me: 'me', names: NAMES }, extra || {}));

function logic(C, quiet) {
  let pass = 0, fail = 0; const failed = [];
  const ok = (n, c, x) => { if (c) { pass++; if (!quiet) console.log('  ok   ' + n); } else { fail++; failed.push(n); if (!quiet) console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
  const R = C.CubbyRhythm;
  if (!quiet) console.log('\n1. when there is something to keep side by side');
  ok('under a week of logs there is no card', sum(C, T5D) === null, sum(C, T5D));
  const f = sum(C, TFIRST);
  ok('in the first four weeks it is "Bo\'s first pages", this week of four', f && f.kind === 'first' && f.week === 2 && C.title(f, 'Bo') === 'Bo\'s first pages', f && [f.kind, f.week]);
  const nap = family(T2M, { onlyNappies: true });
  ok('a family that logs only nappies has nothing to compare, so no card', C.summary({ events: nap, milestones: [], baby: BO, now: T2M, me: 'me', names: NAMES }) === null);

  if (!quiet) console.log('\n2. two months: then and now');
  const a = sum(C, T2M);
  ok('two months in, it is "Two months of Bo\'s days"', a && a.kind === 'months' && C.title(a, 'Bo') === 'Two months of Bo\'s days', a && C.title(a, 'Bo'));
  ok('"then" is her first fortnight, named "late October"', a && a.thenLabel === 'late October', a && a.thenLabel);
  ok('under three months, "now" is this week', a && a.now === 'week');
  ok('the wake range is first nap against first nap, from her own logs', a && a.wake && a.wake.then.kind === 'first' && a.wake.now.kind === 'first' && R.span(a.wake.then) === '1h 10m to 1h 20m' && R.span(a.wake.now) === '1h 40m to 1h 50m', a && a.wake && [R.span(a.wake.then), R.span(a.wake.now)]);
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

  if (!quiet) console.log('\n4. what it may never say');
  const planted = family(T2M).concat([
    { id: 'm1', type: 'medicine', babyId: 'b1', authorId: 'u_doc', name: 'Calpol', dose: '2.5ml', time: at(2026, 12, 3, 9) },
    { id: 't1', type: 'temp', babyId: 'b1', authorId: 'u_doc', temp: 38.4, time: at(2026, 12, 3, 9) },
    { id: 'n1', type: 'note', babyId: 'b1', authorId: 'u_doc', text: 'rash on arm', time: at(2026, 12, 3, 9) }]);
  const p = C.summary({ events: planted, milestones: TOOTH, baby: BO, now: T2M, me: 'me', names: Object.assign({ u_doc: 'Dr Ade' }, NAMES) });
  ok('a medicine, a temperature and a note change nothing, and their author is not named', JSON.stringify(p) === JSON.stringify(a), p && p.by);
  ok('only names the viewer may see: Gran has left, so her logs count and her name does not', a && a.by.join(',') === 'you,Nana' && a.logs === family(T2M).length, a && [a.by, a.logs]);
  ok('four people read "you, Nana and 2 others"', C.byLine(['you', 'Nana', 'Sam', 'Ali']) === 'you, Nana and 2 others');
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
    clock: T2M, loss: false, mv: 0, proHidden: false, stage: 'baby', events: family(T2M), milestones: TOOTH,
    info: { me: { name: 'Sam Lee' }, u_nana: { relationship: 'Nana' } }, former: { u_gran: { relationship: 'Gran' } } };
  const day = (t) => { const d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
  const ctx = {
    console, CubbyChanged: C.CubbyChanged, CubbyRhythm: C.CubbyRhythm,
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    now: () => env.clock, dayKey: day, quickUid: () => 'me', myLossHolding: () => env.loss, rhythmOpen: () => true,
    monthiversary: () => env.mv, homeHidden: () => false, hasSeen: () => false,
    activeBaby: () => BO, stageOf: () => env.stage, proHidden: () => env.proHidden, proWaitlistJoined: () => false,
    escapeHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'), I: { moon: '<svg></svg>' }, render: () => {}, openImport: () => {}, openPro: () => {},
    get state() { return { events: env.events, milestones: env.milestones }; }
  };
  ctx.window = { CubbyChanged: C.CubbyChanged, CubbyRhythm: C.CubbyRhythm, get LL() { return { memberInfo: env.info, formerMemberInfo: env.former }; } };
  vm.createContext(ctx);
  vm.runInContext(CARD_FNS.map(n => fnSrc(html, n)).join('\n') + '\nthis.__card = changedCard; this.__hide = hideChanged;', ctx);
  return { env, store, card: () => ctx.__card(), hide: () => ctx.__hide() };
}
const text = (h) => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

function cardChecks(html, quiet, changedSrc) {
  let pass = 0, fail = 0; const failed = [];
  const ok = (n, c, x) => { if (c) { pass++; if (!quiet) console.log('  ok   ' + n); } else { fail++; failed.push(n); if (!quiet) console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
  const SUN = at(2026, 12, 6, 8, 40), MON = at(2026, 12, 7, 8, 40), TUE = at(2026, 12, 8, 8, 40), SUN2 = at(2026, 12, 13, 8, 40), FIRST = at(2027, 1, 1, 8, 40);
  let k = cardEnv(html, changedSrc); k.env.clock = SUN; k.env.events = family(SUN);
  const c = k.card(), t = text(c);
  if (!quiet) console.log('\n5. when the card is on home');
  ok('on a Sunday it shows, titled "Two months of Bo\'s days"', t.indexOf('Two months of Bo\'s days') >= 0, t.slice(0, 120));
  k.env.clock = MON; ok('on a Monday that is not the 1st it does not', k.card() === '');
  k.env.clock = FIRST; k.env.events = family(FIRST); ok('on the 1st of the month it shows', k.card() !== '');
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

  ok('it takes the rhythm card\'s slot: one card, and the free wake line steps aside too (board)', /const rhCard = chCard \? '' : rhythmCard\(\);/.test(html) && /const wwLine = \(rhCard \|\| chCard\) \? '' : wakeWindowLine\(\);/.test(html));
  k = cardEnv(html, changedSrc); k.env.clock = at(2027, 10, 24, 8, 40); k.env.events = family(k.env.clock);
  const yr = k.card();
  ok('a year in, the chart keeps seven columns (her first month, then the last six) and the naps line reads every month', (yr.match(/class="ch-col/g) || []).length === 7 && /ch-chart many/.test(yr), (yr.match(/class="ch-col/g) || []).length);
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
  k = cardEnv(html, changedSrc); k.env.clock = at(2026, 11, 8, 8, 40); k.env.events = family(k.env.clock);
  const tf = text(k.card());
  ok('the first weeks: "Bo\'s first pages", nothing to compare yet, the import link', tf.indexOf('Bo\'s first pages') >= 0 && tf.indexOf('nothing to compare yet') >= 0 && tf.indexOf('Bring your logs in') >= 0, tf.slice(0, 160));
  return { pass, fail, failed };
}

const LOGIC_MUTANTS = [
  ['a card with under a week of logs', 'if (age < 7 * DAY) return null;', 'if (age < 0) return null;'],
  ['a card with nothing compared', 'if (!compared) return null;', ''],
  ['anybody in the logs is named', "return u === me || (names && names[u]);", 'return true;'],
  ['a tooth logged after today is shown', '+m.achievedAt >= from && +m.achievedAt <= now; })[0];', '+m.achievedAt >= from; })[0];'],
  ['a solids feed after today is shown', '+e.time >= from && +e.time <= now; })', '+e.time >= from; })'],
  ['the run that reaches this month loses "since"', "if (r.to === lastIdx && r.cols.length > 1) return r.naps + ' since ' + name(c0);", ''],
  ['a medicine counts as a log', 'var LOG_TYPES = { feed: 1, sleep: 1, diaper: 1 };', 'var LOG_TYPES = { feed: 1, sleep: 1, diaper: 1, medicine: 1, temp: 1, note: 1 };'],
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
  ['both cards on one home', "const rhCard = chCard ? '' : rhythmCard();", 'const rhCard = rhythmCard();'],
  ['the free wake line stacked above it', "const wwLine = (rhCard || chCard) ? '' : wakeWindowLine();", "const wwLine = rhCard ? '' : wakeWindowLine();"],
  ['the chart grows a column a month for ever', "const shown=s.columns.length>7 ? [s.columns[0]].concat(s.columns.slice(-6)) : s.columns;", 'const shown=s.columns;'],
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
