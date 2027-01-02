#!/usr/bin/env node
/* Today's rhythm, the maths and the words, on made-up logs (spec ~/cubby-reports/growth/spec-todays-rhythm-2026-12-24.md).
 *
 * The hand-over note leaves Cubby: a parent forwards it to a nanny or a grandparent in any messaging app, past
 * every privacy rule the app keeps. So the first thing held here is what it may NOT say. A medicine, a
 * temperature, a symptom, a note, a mood entry and a pregnancy record are planted beside the feeds, along with
 * the private details a feed itself carries (an amount, a side, a solids note, who logged it), and the note
 * must carry none of their words. Then the facts it does say: the right last entry, by calendar day across
 * midnight and a clock change, deleted entries and the other twin's entries left out, her own line as one line.
 *
 * Pure node, no browser: app/rhythm.js takes its clock as an argument, so every case pins the DAY and the hour.
 * The time zone is pinned too (Europe/London, so 29 March 2026 is a real clock change).
 *
 *   node tools/rhythm_check.js               the suite
 *   node tools/rhythm_check.js --self-test   the suite, then broken copies of app/rhythm.js that must each fail
 */
process.env.TZ = 'Europe/London';
const fs = require('fs');
const path = require('path');
const os = require('os');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'app', 'rhythm.js');

const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi || 0, 0, 0).getTime();
const MIN = 60000, HOUR = 3600000;

function suite(R, quiet) {
  let pass = 0, fail = 0; const failed = [];
  const ok = (n, c, x) => {
    if (c) { pass++; if (!quiet) console.log('  ok   ' + n); }
    else { fail++; failed.push(n); if (!quiet) console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); }
  };
  const log = (x) => { if (!quiet) console.log(x); };
  const has = (t, s) => t.split('\n').indexOf(s) >= 0;   // whole lines, never a substring ("7:5" is in "7:50")

  // Thursday 24 December 2026, 08:40. Bo and her twin Robin.
  const NOW = at(2026, 12, 24, 8, 40);
  const BO = { id: 'b1', name: 'Bo' }, ROBIN = { id: 'b2', name: 'Robin' };
  const ev = (o) => Object.assign({ id: Math.random().toString(36).slice(2), babyId: 'b1', authorId: 'u_sam' }, o);
  const base = [
    ev({ type: 'feed', method: 'bottle', amount: 120, unit: 'ml', content: 'formula', time: at(2026, 12, 24, 7, 50) }),
    ev({ type: 'sleep', time: at(2026, 12, 23, 19, 40), end: at(2026, 12, 24, 7, 30) }),
    ev({ type: 'diaper', kind: 'wet', time: at(2026, 12, 24, 8, 15) }),
    // planted: none of these may reach the note
    ev({ type: 'medicine', medName: 'Calpolzine', dose: '2.5 ml', time: at(2026, 12, 24, 8, 30) }),
    ev({ type: 'temperature', temp: 38.9, time: at(2026, 12, 24, 8, 31) }),
    ev({ type: 'symptom', symptom: 'Rashwhisper', time: at(2026, 12, 24, 8, 32) }),
    ev({ type: 'note', title: 'Quietmarrow', text: 'Quietmarrow', time: at(2026, 12, 24, 8, 33) }),
    ev({ type: 'mood', text: 'I feel lowmoss', time: at(2026, 12, 24, 8, 34) }),
    ev({ type: 'pregnancy', stage: 'expecting', dueDate: at(2027, 6, 1, 9), time: at(2026, 12, 24, 8, 35) }),
    // the other twin's nappy, later than Bo's: must not be Bo's last
    ev({ babyId: 'b2', type: 'diaper', kind: 'dirty', time: at(2026, 12, 24, 8, 38) }),
    // a deleted feed, later than the real one
    ev({ type: 'feed', method: 'breast', side: 'left', time: at(2026, 12, 24, 8, 20), deleted: true }),
  ];

  log('\n1. the note says only what it names (an allowlist, not a filter)');
  const n1 = R.note({ babies: [BO], events: base, now: NOW, own: '' });
  ['Calpolzine', '2.5', '38.9', 'Rashwhisper', 'Quietmarrow', 'lowmoss', 'expecting', 'pregnan', '120', 'formula', 'left', 'u_sam', 'mood']
    .forEach((w) => ok('the note carries no "' + w + '"', n1.toLowerCase().indexOf(w.toLowerCase()) < 0, n1));
  const solids = base.concat([ev({ type: 'feed', method: 'solids', notes: 'Peanutglade trial', amount: 2, unit: 'tbsp', time: at(2026, 12, 24, 8, 36) })]);
  const n1b = R.note({ babies: [BO], events: solids, now: NOW, own: '' });
  ok('a solids note and its amount stay out', n1b.indexOf('Peanutglade') < 0 && n1b.indexOf('tbsp') < 0 && has(n1b, 'Last feed: 8:36 AM, solids'), n1b);

  log('\n2. the three facts, as the home card counts them');
  ok('header names the baby, the weekday and the time', n1.split('\n')[0] === 'Bo, Thursday 8:40 AM', n1.split('\n')[0]);
  ok('last feed is the live bottle, not the deleted one', has(n1, 'Last feed: 7:50 AM, bottle'), n1);
  ok('last sleep says when she woke', has(n1, 'Last sleep: woke 7:30 AM'), n1);
  ok('last nappy is Bo\'s, not her twin\'s', has(n1, 'Last nappy: 8:15 AM, wet'), n1);
  ok('it signs off, and nothing else is added', n1.split('\n').slice(-1)[0] === 'Shared from Cubby' && n1.indexOf('usually') < 0, n1);
  const nurse = [ev({ type: 'feed', method: 'breast', side: 'right', time: at(2026, 12, 24, 7, 10), dur: 25 * MIN })];
  ok('a feed with a duration is "last" at its end, as the home card counts it', has(R.note({ babies: [BO], events: nurse, now: NOW }), 'Last feed: 7:35 AM, nursed'));
  ok('both kinds of nappy, in words', has(R.note({ babies: [BO], events: [ev({ type: 'diaper', kind: 'both', time: at(2026, 12, 24, 6, 5) })], now: NOW }), 'Last nappy: 6:05 AM, wet and dirty'));
  ok('asleep now says since when', has(R.note({ babies: [Object.assign({ asleepSince: at(2026, 12, 24, 8, 20) }, BO)], events: base, now: NOW }), 'Sleep: asleep since 8:20 AM'));

  log('\n3. by calendar day: midnight, the week, a clock change');
  const late = [ev({ type: 'feed', method: 'bottle', time: at(2026, 12, 23, 23, 58) })];
  ok('11:58 PM last night reads "yesterday", not as this morning', has(R.note({ babies: [BO], events: late, now: at(2026, 12, 24, 0, 20) }), 'Last feed: yesterday 11:58 PM, bottle'));
  const early = [ev({ type: 'feed', method: 'bottle', time: at(2026, 12, 24, 0, 5) })];
  ok('12:05 AM today is today, 8 hours on', has(R.note({ babies: [BO], events: early, now: NOW }), 'Last feed: 12:05 AM, bottle'));
  const tue = [ev({ type: 'diaper', kind: 'wet', time: at(2026, 12, 22, 21, 10) })];
  ok('two days back names the day', has(R.note({ babies: [BO], events: tue, now: NOW }), 'Last nappy: Tuesday 9:10 PM, wet'));
  const old = [ev({ type: 'feed', method: 'bottle', time: at(2026, 12, 16, 9, 0) })];
  ok('older than a week says so rather than a stale time', has(R.note({ babies: [BO], events: old, now: NOW }), 'Last feed: none logged this week'));
  const fresh = R.note({ babies: [BO], events: [ev({ type: 'feed', method: 'bottle', time: at(2026, 12, 24, 8, 30) })], now: NOW });
  ok('a family that has never logged a sleep or nappy is not told "none this week"', has(fresh, 'Last sleep: nothing logged yet') && has(fresh, 'Last nappy: nothing logged yet') && fresh.indexOf('none logged this week') < 0, fresh);
  ok('an old nappy is still "none this week", not "nothing yet"', has(R.note({ babies: [BO], events: [ev({ type: 'diaper', kind: 'wet', time: at(2026, 12, 10, 9, 0) })], now: NOW }), 'Last nappy: none logged this week'));
  const loading = R.note({ babies: [BO], events: [ev({ type: 'feed', method: 'bottle', time: at(2026, 12, 24, 8, 30) })], now: NOW, historyPending: true });
  ok('while older entries are still arriving, nobody is told "nothing logged yet"', loading.indexOf('nothing logged yet') < 0 && has(loading, 'Last nappy: none logged this week'), loading);
  // Sunday 29 March 2026: clocks go forward at 01:00 GMT. 00:30 GMT and 02:30 BST are one hour apart, same day.
  const dst = [ev({ type: 'feed', method: 'bottle', time: at(2026, 3, 29, 0, 30) })];
  ok('across the clock change, the same day and the wall-clock time', has(R.note({ babies: [BO], events: dst, now: at(2026, 3, 29, 2, 30) }), 'Last feed: 12:30 AM, bottle'));
  ok('the night before the clock change is still "yesterday"', has(R.note({ babies: [BO], events: [ev({ type: 'feed', method: 'bottle', time: at(2026, 3, 28, 23, 30) })], now: at(2026, 3, 29, 9, 0) }), 'Last feed: yesterday 11:30 PM, bottle'));

  log('\n4. twins, and her own line');
  const tw = R.note({ babies: [BO, ROBIN], events: base, now: NOW, own: '' });
  ok('one note for both, both named in the header', tw.split('\n')[0] === 'Bo and Robin, Thursday 8:40 AM', tw.split('\n')[0]);
  const robinAt = tw.split('\n').indexOf('Robin');
  ok('each twin has her own block, Robin\'s nappy under Robin', robinAt > 0 && tw.split('\n').slice(robinAt).indexOf('Last nappy: 8:38 AM, dirty') > 0, tw);
  ok('Robin has no feed of Bo\'s', tw.split('\n').slice(robinAt).indexOf('Last feed: nothing logged yet') > 0, tw);
  const own = R.note({ babies: [BO], events: base, now: NOW, own: '  Bottles are\n in the fridge.  ' });
  ok('her line is one line, trimmed, just above the sign-off', own.split('\n').slice(-3)[0] === 'Bottles are in the fridge.', own);
  ok('her line is capped', R.ownLine('x'.repeat(900)).length === R.OWN_LINE_MAX);
  ok('an empty line adds nothing', R.note({ babies: [BO], events: base, now: NOW, own: '   ' }) === n1);
  ok('no baby, no note', R.note({ babies: [], events: base, now: NOW }) === '');

  /* ---------------- the ranges ---------------- */
  // The spec's percentile, restated rather than imported: the middle half, rounded to the nearest sample.
  const pct = (xs, p) => { const g = xs.slice().sort((a, b) => a - b); return g[Math.min(g.length - 1, Math.max(0, Math.round((g.length - 1) * p)))]; };
  const M = (n) => n * MIN;
  // Fourteen ordinary days for one baby ending the morning of 24 Dec: bed 7:30pm, up 6:30am, a first nap after
  // FIRST[i] minutes awake, a second nap 2h 30m after the first ends, milk feeds three hours apart from 7am.
  const FIRST = [110, 115, 120, 125, 130, 135, 140, 110, 120, 130, 140, 115, 125, 135];
  function fortnight(babyId, opts) {
    opts = opts || {};
    const out = [];
    for (let i = 0; i < 14; i++) {
      const d = 23 - (13 - i);                                   // 10 .. 23 December
      const wake = at(2026, 12, d, 6, 30);
      out.push(ev({ babyId, type: 'sleep', time: at(2026, 12, d - 1, 19, 30), end: wake }));
      const n1 = wake + M(FIRST[i]), n1e = n1 + HOUR;
      out.push(ev({ babyId, type: 'sleep', time: n1, end: n1e }));
      out.push(ev({ babyId, type: 'sleep', time: n1e + M(150), end: n1e + M(150) + M(45) }));
      [7, 10, 13, 16, 19].forEach((h, k) => out.push(ev({ babyId, type: 'feed', method: 'bottle', time: at(2026, 12, d, h, k * 5) })));
    }
    // this morning: up at 6:30 after a 7:30pm bedtime
    out.push(ev({ babyId, type: 'sleep', time: at(2026, 12, 23, 19, 30), end: at(2026, 12, 24, 6, 30) }));
    return out;
  }
  const NOW2 = at(2026, 12, 24, 8, 40);

  log('\n6. the first nap and later naps, from her own fortnight');
  const fx = fortnight('b1');
  const r6 = R.rhythm(fx, 'b1', NOW2);
  // 10 December's morning wake (6:30am) is before the window opens (8:40am that day), so 13 count, not 14.
  const IN = FIRST.slice(1);
  ok('thirteen first-nap gaps: the day that left the window is out', r6.firstNap.n === 13, r6.firstNap);
  ok('first-nap range is the middle half of them', r6.firstNap.lo === M(pct(IN, 0.25)) && r6.firstNap.hi === M(pct(IN, 0.75)), [r6.firstNap.lo / MIN, r6.firstNap.hi / MIN]);
  ok('between later naps: 2h 30m every day (10 December\'s is after the window opens)', r6.laterNaps.n === 14 && r6.laterNaps.lo === M(150) && r6.laterNaps.hi === M(150), r6.laterNaps);
  ok('the 7:30pm bedtime is not a nap: no gap runs into it', R.napGaps(fx, 'b1', NOW2).later.every((g) => g === M(150)), R.napGaps(fx, 'b1', NOW2).later.map((g) => g / MIN));
  const lines6 = R.usualLines(r6);
  ok('the note\'s lines are ranges in words', lines6[0] === 'Awake ' + R.dur(M(pct(IN, 0.25))) + ' to ' + R.dur(M(pct(IN, 0.75))) + ' before the first nap.', lines6);
  // The note says what the card says (CEO, 25 Dec): "before later naps", as the card's "Before later naps".
  ok('one value when both ends meet, "before later naps" as on the card', lines6[1] === 'Awake about 2h 30m before later naps.', lines6);
  ok('rounded outward to 5 minutes, never tighter than the logs', R.span({ lo: M(133), hi: M(167) }) === '2h 10m to 2h 50m', R.span({ lo: M(133), hi: M(167) }));
  ok('no clock time, no countdown, no "should", "due" or "will"', lines6.every((l) => !/\b(AM|PM|should|due|will|next|in \d)/i.test(l)), lines6);

  log('\n7. the floor and the ceiling');
  // Naps logged only on 10 to 13 December: three of those mornings are inside the window.
  const four = fx.filter((e) => !(e.type === 'sleep' && +e.end - +e.time <= HOUR && new Date(+e.time).getDate() > 13));
  const r7 = R.rhythm(four, 'b1', NOW2);
  ok('fewer than 5 first-nap gaps: not enough, and says how many', !r7.firstNap.enough && r7.firstNap.n === 3 && r7.firstNap.need === 5, r7.firstNap);
  ok('not enough is never said', !R.said(r7.firstNap) && R.usualLines(r7).every((l) => l.indexOf('first nap') < 0));
  const WIDE = [40, 60, 300, 320, 330, 340, 60, 50, 310, 45, 335, 55, 300, 50];
  // rebuild with wide first-nap gaps
  const wideFx = []; { const keep = FIRST.slice(); FIRST.splice(0, 14, ...WIDE); fortnight('b1').forEach((e) => wideFx.push(e)); FIRST.splice(0, 14, ...keep); }
  const r7b = R.rhythm(wideFx, 'b1', NOW2);
  ok('a range wider than 2 hours is enough but never said', r7b.firstNap.enough && !r7b.firstNap.tight && !R.said(r7b.firstNap), [r7b.firstNap.lo / MIN, r7b.firstNap.hi / MIN]);
  const exact = []; { const keep = FIRST.slice(); FIRST.splice(0, 14, 60, 60, 60, 60, 180, 180, 180, 180, 180, 60, 60, 120, 120, 120); fortnight('b1').forEach((e) => exact.push(e)); FIRST.splice(0, 14, ...keep); }
  const r7c = R.rhythm(exact, 'b1', NOW2);
  const over = []; { const keep = FIRST.slice(); FIRST.splice(0, 14, 60, 60, 60, 60, 210, 210, 210, 210, 210, 60, 60, 120, 120, 120); fortnight('b1').forEach((e) => over.push(e)); FIRST.splice(0, 14, ...keep); }
  const r7d = R.rhythm(over, 'b1', NOW2);
  ok('2 hours 30 wide is not said', r7d.firstNap.enough && r7d.firstNap.hi - r7d.firstNap.lo === M(150) && !R.said(r7d.firstNap), [r7d.firstNap.lo / MIN, r7d.firstNap.hi / MIN]);
  ok('exactly 2 hours wide is still said', r7c.firstNap.hi - r7c.firstNap.lo === 2 * HOUR && R.said(r7c.firstNap), [r7c.firstNap.lo / MIN, r7c.firstNap.hi / MIN]);
  const stale = fx.map((e) => Object.assign({}, e, { time: +e.time - 20 * 86400000, end: e.end ? +e.end - 20 * 86400000 : e.end }));
  ok('a fortnight that ended weeks ago says nothing', !R.rhythm(stale, "b1", NOW2).firstNap.enough);

  log('\n8. a nap without an end, and a sleep logged twice');
  const day = (h, m) => at(2026, 12, 20, h, m);
  const gapFx = [
    ev({ type: 'sleep', time: at(2026, 12, 19, 19, 30), end: day(6, 30) }),
    ev({ type: 'sleep', time: day(9, 0), end: day(10, 0) }),
    ev({ type: 'sleep', time: day(12, 0) }),                       // no end: the timer was never stopped
    ev({ type: 'sleep', time: day(15, 0), end: day(15, 45) }),
  ];
  const g8 = R.napGaps(gapFx, 'b1', NOW2);
  ok('the gap before it counts (10am to noon)', g8.later.indexOf(2 * HOUR) >= 0, g8.later.map((g) => g / MIN));
  ok('no false 5-hour wake from 10am to 3pm', g8.later.indexOf(5 * HOUR) < 0 && g8.later.length === 1, g8.later.map((g) => g / MIN));
  // Alex logged the same nap and stopped his timer ten minutes early: it is one nap, and it ended at 10:00.
  const dup = gapFx.concat([ev({ authorId: 'u_alex', type: 'sleep', time: day(9, 4), end: day(9, 50) })]);
  const g8b = R.napGaps(dup, 'b1', NOW2);
  ok('two people logging one nap is one nap, ending when the later log ends', g8b.first.length === 1 && g8b.first[0] === M(150) && g8b.later.length === 1 && g8b.later[0] === M(120), [g8b.first.map((g) => g / MIN), g8b.later.map((g) => g / MIN)]);
  const gone = gapFx.concat([ev({ type: 'sleep', time: day(11, 0), end: day(11, 20), deleted: true })]);
  ok('a deleted nap is not a nap', JSON.stringify(R.napGaps(gone, 'b1', NOW2)) === JSON.stringify(g8), R.napGaps(gone, 'b1', NOW2));
  const cat = [ev({ type: 'sleep', time: at(2026, 12, 20, 18, 30), end: at(2026, 12, 20, 19, 10) }), ev({ type: 'sleep', time: at(2026, 12, 20, 19, 40), end: at(2026, 12, 21, 6, 30) })];
  ok('a 6:30pm catnap is not a night, so the half hour before bed is not a "first nap" gap', R.napGaps(cat, 'b1', NOW2).first.length === 0, R.napGaps(cat, 'b1', NOW2));
  // Bedtime is skipped now, so the line above cannot tell a catnap from a night on its own: a second short evening
  // sleep after the catnap can. The half hour between them is a later gap, never a first-nap one.
  const cat2 = [cat[0], ev({ type: 'sleep', time: at(2026, 12, 20, 19, 40), end: at(2026, 12, 20, 20, 10) })];
  ok('after a catnap, the next short sleep starts a later gap, not a "first nap" one', R.napGaps(cat2, 'b1', NOW2).first.length === 0 && R.napGaps(cat2, 'b1', NOW2).later.length === 1, R.napGaps(cat2, 'b1', NOW2));
  // A last nap that ends at 1:45pm leaves 5h 45m to a 7:30pm bedtime: under the 6-hour cap, so only the bedtime rule keeps it out.
  const bed = [ev({ type: 'sleep', time: at(2026, 12, 19, 19, 30), end: day(7, 0) }), ev({ type: 'sleep', time: day(9, 0), end: day(10, 0) }),
    ev({ type: 'sleep', time: day(12, 30), end: day(13, 45) }), ev({ type: 'sleep', time: day(19, 30), end: at(2026, 12, 21, 6, 30) })];
  ok('a bedtime is not a nap, even after a late last nap: the 5h 45m before it is no "later nap" gap', JSON.stringify(R.napGaps(bed, 'b1', NOW2).later) === JSON.stringify([M(150)]), R.napGaps(bed, 'b1', NOW2).later.map((g) => g / MIN));
  const bedNow = bed.slice(0, 3).concat([ev({ type: 'sleep', time: day(19, 30) })]);   // she is asleep now, timer running
  ok('nor while the bedtime timer is still running', JSON.stringify(R.napGaps(bedNow, 'b1', NOW2).later) === JSON.stringify([M(150)]), R.napGaps(bedNow, 'b1', NOW2).later.map((g) => g / MIN));
  // The companion: an evening catnap is still a nap, so the gap that runs into it still counts.
  const catNap = [ev({ type: 'sleep', time: day(15, 0), end: day(15, 45) })].concat(cat);
  ok('and a 6:30pm catnap is still a nap: the 2h 45m before it counts', R.napGaps(catNap, 'b1', NOW2).later.indexOf(M(165)) >= 0, R.napGaps(catNap, 'b1', NOW2).later.map((g) => g / MIN));

  log('\n9. feeds: two people, one feed; water and solids are not feeds');
  const feedDay = (h, m, o) => ev(Object.assign({ type: 'feed', method: 'bottle', time: at(2026, 12, 20, h, m) }, o || {}));
  const ff = [feedDay(7, 0), feedDay(7, 4, { authorId: 'u_alex' }), feedDay(10, 0), feedDay(10, 30, { method: 'water' }), feedDay(11, 0, { method: 'solids' }), feedDay(13, 0), feedDay(16, 0), feedDay(19, 0), feedDay(22, 0)];
  const before = JSON.stringify(ff);
  const f9 = R.feedGapsOf(ff, 'b1', NOW2);
  ok('the 7:00 and 7:04 by two people count once, from 7:00', f9.gaps.length === 4 && f9.gaps.every((g) => g === 3 * HOUR), f9.gaps.map((g) => g / MIN));
  ok('both entries stay in the log, untouched', JSON.stringify(ff) === before && ff.length === 9);
  ok('the same person logging twice is not merged away', R.feedGapsOf([feedDay(7, 0), feedDay(7, 40), feedDay(10, 40)], 'b1', NOW2).gaps.length === 2);
  ok('daytime feeds are counted once each, water and solids not at all', f9.feeds === 5, f9.feeds);
  const r9 = R.rhythm(fx, 'b1', NOW2);
  ok('a fortnight of 3-hourly feeds: about 3 hours apart', R.said(r9.feeds) && Math.abs(r9.feeds.lo - 3 * HOUR) <= 5 * MIN && Math.abs(r9.feeds.hi - 3 * HOUR) <= 5 * MIN, [r9.feeds.lo / MIN, r9.feeds.hi / MIN]);

  log('\n10. the longest night stretch, the clock change and twins');
  ok('eleven hours every night, this fortnight; nothing before it', r6.night && r6.night.recent === 11 * HOUR && r6.night.before === null, r6.night);
  const woke = fx.map((e) => (e.type === 'sleep' && +e.end - +e.time === 11 * HOUR && new Date(+e.time).getDate() === 21) ? Object.assign({}, e, { time: +e.time - HOUR, wakings: { n: 2, mins: 20 } }) : e);
  ok('a night with wakings logged inside it is not the longest stretch', R.rhythm(woke, 'b1', NOW2).night.recent === 11 * HOUR);
  const two = [ev({ type: 'sleep', time: at(2026, 12, 20, 19, 0), end: at(2026, 12, 21, 6, 0) }), ev({ type: 'sleep', time: at(2026, 12, 21, 19, 0), end: at(2026, 12, 22, 6, 0) })];
  ok('fewer than 3 nights: nothing to say', R.rhythm(two, 'b1', NOW2).night === null);
  // 28 to 29 March 2026: clocks go forward an hour at 1am. 7:30pm to 6:30am on the wall is 10 hours of sleep.
  const spring = [26, 27, 28].map((d) => ev({ type: 'sleep', time: at(2026, 3, d, 19, 30), end: at(2026, 3, d + 1, 6, 30) }));
  const rs = R.rhythm(spring, 'b1', at(2026, 3, 29, 9, 0));
  ok('across the clock change the night is 10 hours, not 11', rs.night && rs.night.recent === 11 * HOUR && R.sleeps(spring, 'b1', 0, Infinity)[2].end - R.sleeps(spring, 'b1', 0, Infinity)[2].start === 10 * HOUR, rs.night);
  const twins = fx.concat(fortnight('b2').map((e) => (e.type === 'sleep' && +e.end - +e.time === HOUR) ? Object.assign({}, e, { time: +e.time + M(40), end: +e.end + M(40) }) : e));
  const rb = R.rhythm(twins, 'b2', NOW2), ra = R.rhythm(twins, 'b1', NOW2);
  ok('each twin from her own logs', ra.firstNap.lo === r6.firstNap.lo && rb.firstNap.lo === r6.firstNap.lo + M(40), [ra.firstNap.lo / MIN, rb.firstNap.lo / MIN]);

  return { pass, fail, failed };
}

/* Broken copies. Each one is a plausible later edit, and each must turn the suite red. */
const MUTANTS = [
  ['"nothing logged yet" is said while history is still loading', "(nappy || pending) ? 'Last nappy: none logged this week'", "nappy ? 'Last nappy: none logged this week'"],
  ['a brand-new family is told "none this week" again', "(nappy || pending) ? 'Last nappy: none logged this week' : 'Last nappy: nothing logged yet'", "'Last nappy: none logged this week'"],
  ['an old feed reads as never logged', "(feed || pending) ? 'Last feed: none logged this week' : 'Last feed: nothing logged yet'", "'Last feed: nothing logged yet'"],
  ['deleted entries come back to the note', "return e && NOTE_TYPES[e.type] === 1 && !e.deleted &&", "return e && NOTE_TYPES[e.type] === 1 &&"],
  ['deleted entries come back to the ranges', "return e && e.type === type && !e.deleted &&", "return e && e.type === type &&"],
  ['the other twin\'s entries come in', "(babyId == null || e.babyId === babyId)", 'true'],
  ['a solids note rides along', "out.push('Last feed: ' + when(feedAt(feed), now) + (fw ? ', ' + fw : ''));",
    "out.push('Last feed: ' + when(feedAt(feed), now) + (fw ? ', ' + fw : '') + (feed.notes ? ' (' + feed.notes + ')' : ''));"],
  ['a bottle amount rides along', "var FEED_WORD = { breast: 'nursed', bottle: 'bottle',", "var FEED_WORD = { breast: 'nursed', bottle: '120 ml bottle',"],
  ['"yesterday" by 24 hours, not by calendar day', "if (sameDay(ts, now)) return clock(ts);", "if (now - ts < 86400000) return clock(ts);"],
  ['a feed is last at its start', "return (+e.dur > 0) ? (+e.time + +e.dur) : +e.time;", "return +e.time;"],
  ['her line keeps its line breaks', ".replace(/\\s+/g, ' ')", ".replace(/ +/g, ' ')"],
  ['3 gaps are enough', 'MIN_GAPS = 5,', 'MIN_GAPS = 3,'],
  ['a 3-hour range is said', 'MAX_WIDTH = 2 * HOUR;', 'MAX_WIDTH = 3 * HOUR;'],
  ['the edges, not the middle half', 'out.lo = q(g, 0.25); out.hi = q(g, 0.75);', 'out.lo = q(g, 0.1); out.hi = q(g, 0.9);'],
  ['two people\'s feed counts twice', "if (last && +e.time - last.time <= SAME_FEED && e.authorId && last.authorId && e.authorId !== last.authorId) return;", ''],
  ['a nap without an end is dropped', "      var w = e.wakings,", "      if (!e.end) return;\n      var w = e.wakings,"],
  ['two logs of one nap stay two', "if (last && last.end != null && s.start < last.end) {", "if (false) {"],
  ['the evening counts as daytime', 'var DAY_FROM = 6, DAY_TO = 20;', 'var DAY_FROM = 6, DAY_TO = 24;'],
  ['the wake before bedtime is a nap gap', "if (isNightStart(cur.start) && (cur.end == null || cur.end - cur.start >= NIGHT_MIN)) continue;", ''],
  ['every evening sleep is bedtime, catnaps too', "(cur.end == null || cur.end - cur.start >= NIGHT_MIN)", 'true'],
  ['any wake is a morning wake', "if (isNightStart(prev.start) && hourOf(prev.end) < 12) first.push(g);", "if (isNightStart(prev.start)) first.push(g);"],
  ['wakings ignored', "if (!s.woke && s.end - s.start > best)", "if (s.end - s.start > best)"],
  ['water is a feed', "if (e.method === 'water' || e.method === 'solids') return;", ''],
  ['a clock time in the note', "out.push('Awake ' + span(r.firstNap) + ' before the first nap.');", "out.push('Awake ' + span(r.firstNap) + ' before the first nap, so about ' + clock(r.firstNap.hi) + '.');"],
  ['a medicine is read as a feed', [["NOTE_TYPES[e.type] === 1 && ", ''], ["if (!feed && e.type === 'feed')", "if (!feed && (e.type === 'feed' || e.type === 'medicine'))"]]],
];

function loadFrom(src) {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rhythm-')), 'rhythm.js');
  fs.writeFileSync(f, src);
  return require(f);
}

/* The page's own code for the sheet (and, from commit 2, the card), run in node: everything from the wake-window
   constants to renderHero(), with the few app functions it calls stubbed. What runs is index.html's text. */
const vm = require('vm');
function homeBox(html, o) {
  o = o || {};
  const a = html.indexOf('const WW_DAYS=14'), b = html.indexOf('function renderHero(){');
  if (a < 0 || b < a) throw new Error('the home block is not where it was');
  const clock = { t: o.now };
  const els = {}, out = { sheet: '', shared: null, copied: null, toasts: [], counted: [] };
  const store = {};
  const ctx = {
    console, Math, Date, JSON, Object, Array, String, Number, isFinite, setTimeout,
    state: o.state, now: () => clock.t, myLossHolding: () => !!o.loss, todayOn: () => !!o.newHome, quickUid: () => 'u_sam', render: () => {}, view: 'home', go: (v) => { ctx.view = v; out.went = v; },
    toast: (t) => out.toasts.push(t), escapeHtml: (x) => (x ? String(x) : '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    fmtDur: (ms) => { const s2 = Math.floor(ms / 1000), h = Math.floor(s2 / 3600), m = Math.floor((s2 % 3600) / 60), sec = s2 % 60; return h > 0 ? (m ? h + 'h ' + m + 'm' : h + 'h') : (m > 0 ? m + 'm' : sec + 's'); },
    fmtClock: null, dayKey: (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); },
    stageOf: () => 'baby', historyPending: () => !!o.pending, I: { upload: '<svg></svg>' }, _firstLineOnScreen: false,
    activeBaby: () => o.state.babies.find((x) => x.id === o.state.activeBabyId),
    babyEvents: () => o.state.events.filter((e) => e.babyId === o.state.activeBabyId && !e.deleted).sort((x, y) => y.time - x.time),
    timersFor: (id) => { if (!o.state.timers[id]) o.state.timers[id] = {}; return o.state.timers[id]; },
    openSheet: (h) => { out.sheet = h; const m = /<pre class="visit-sum" id="hoNote">([\s\S]*?)<\/pre>/.exec(h);
      els.hoNote = { textContent: m ? m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&') : '' };
      els.hoOwn = { value: '' }; },
    document: { getElementById: (id) => els[id] || null, querySelector: () => null, documentElement: { classList: { contains: () => false } } },
    navigator: { clipboard: { writeText: (t) => { out.copied = t; return Promise.resolve(); } } },
    shareTextOut: (title, t) => { out.shared = t; },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    proHidden: () => !!o.iphone, openPro: (...a) => { out.pro = a; }, openImport: () => {},
    babyAvatarBox: (bb, cls) => '<div class="' + cls + '" data-av="' + bb.id + '"></div>',
  };
  ctx.window = ctx;
  ctx.cubbyTrack = (n, p) => out.counted.push(n + ':' + p.outcome);
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(SRC, 'utf8'), ctx);
  ctx.fmtClock = ctx.CubbyRhythm.clock;
  vm.runInContext(html.slice(a, b), ctx);
  return { ctx, out, els, clock, store };
}
function sheetChecks(html, quiet) {
  let fail = 0; const failed = [];
  const ok = (n, c, x) => { if (!quiet) console.log((c ? '  ok   ' : '  FAIL ') + n + (!c && x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); if (!c) { fail++; failed.push(n); } };
  const NOW = at(2026, 12, 24, 8, 40);
  const mk = (babies) => ({ activeBabyId: 'b1', timers: {}, babies,
    events: [
      { id: 'f1', babyId: 'b1', type: 'feed', method: 'bottle', time: at(2026, 12, 24, 7, 50) },
      { id: 's1', babyId: 'b1', type: 'sleep', time: at(2026, 12, 23, 19, 40), end: at(2026, 12, 24, 7, 30) },
      { id: 'd1', babyId: 'b1', type: 'diaper', kind: 'wet', time: at(2026, 12, 24, 8, 15) },
    ] });
  let box;
  try { box = homeBox(html, { now: NOW, state: mk([{ id: 'b1', name: 'Bo' }]) }); } catch (e) { ok('the sheet\'s code runs: ' + e.message, false); return { fail, failed }; }
  const { ctx, out, els, clock } = box;
  ctx.openHandover();
  const read = els.hoNote && els.hoNote.textContent;
  ok('the sheet shows the note', !!read && read.split('\n')[0] === 'Bo, Thursday 8:40 AM', read);
  // Someone logs a feed while she reads, and the minute turns over.
  ctx.state.events.push({ id: 'f2', babyId: 'b1', type: 'feed', method: 'bottle', time: at(2026, 12, 24, 8, 44) });
  clock.t = at(2026, 12, 24, 8, 45);
  ctx.shareHandover();
  ok('Share sends exactly the text she read, not a fresh one', out.shared === read, out.shared);
  els.hoOwn.value = 'Bottles are in the fridge.';
  ctx.refreshHandover();
  const after = els.hoNote.textContent;
  ok('her own line changes the note, and nothing else does', after.indexOf('Bottles are in the fridge.') > 0 && after.split('\n')[0] === 'Bo, Thursday 8:40 AM' && after.indexOf('8:44') < 0, after);
  els.hoOwn.value = 'Bottles are in the fridge. Nap at noon.';   // typed, but the screen has not caught up yet
  ctx.copyHandover();
  ok('Copy sends the text on the screen, even a keystroke ahead of it', out.copied === after, out.copied);
  ok('each tap is counted as which button, nothing else', out.counted.join() === 'rhythm.card:note_shared,rhythm.card:note_copied', out.counted);
  // A new family's sheet says "nothing logged yet"; the same sheet while older entries are still arriving does not.
  const bare = (pending) => { const s = mk([{ id: 'b1', name: 'Bo' }]); s.events = s.events.slice(0, 1); const bx = homeBox(html, { now: NOW, state: s, pending }); bx.ctx.openHandover(); return bx.els.hoNote.textContent; };
  ok('the sheet tells the note when history is still loading', bare(false).indexOf('Last nappy: nothing logged yet') > 0 && bare(true).indexOf('nothing logged yet') < 0, [bare(false), bare(true)]);
  const three = homeBox(html, { now: NOW, state: mk([{ id: 'b1', name: 'Bo' }, { id: 'b2', name: 'Robin' }, { id: 'b3', name: 'Wren' }]) });
  three.ctx.openHandover();
  ok('three babies: "the babies", never "both"', /whoever is with the babies\./.test(three.out.sheet) && /whoever is with the babies\./.test(three.ctx.handoverRow()) && !/both/i.test(three.out.sheet + three.ctx.handoverRow()), three.ctx.handoverRow());
  ok('three babies: one note names all three', (three.els.hoNote.textContent.split('\n')[0] || '') === 'Bo, Robin and Wren, Thursday 8:40 AM', three.els.hoNote.textContent.split('\n')[0]);
  return { fail, failed };
}
const SHEET_MUTANTS = [
  ['the sheet forgets that history is still loading', "own: own, historyPending: historyPending(),", "own: own,"],
  ['Share builds a fresh note', "function shareHandover(){ const t=hoShown();", "function shareHandover(){ const t=CubbyRhythm.note(handoverInput(''));"],
  ['Copy builds a fresh note', "  const t=hoShown(); if(!t) return; rhythmCount('note_copied');", "  const t=handoverText(); if(!t) return; rhythmCount('note_copied');"],
  ['the note is not fixed when the sheet opens', "_hoBase=handoverInput(''); _hoBase.events=state.events.slice();", "_hoBase=handoverInput('');"],
  ['three babies are "both"', "  const who=bs.length>1?'the babies':escapeHtml(bs[0].name||'your baby');\n  return `<button class=\"ho-row\"", "  const who=bs.length>1?'both babies':escapeHtml(bs[0].name||'your baby');\n  return `<button class=\"ho-row\""],
];
/* The card's own block in index.html, comments taken out, so its words can be read on their own. */
function cardBlock(html) {
  const a = html.indexOf("/* ---- Today's rhythm: the card"), b = html.indexOf('function handoverText(){', a);
  if (a < 0 || b < 0) return '';
  return html.slice(a, b).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}
function cardChecks(html, quiet) {
  let fail = 0; const failed = [];
  const ok = (n, c) => { if (!quiet) console.log((c ? '  ok   ' : '  FAIL ') + n); if (!c) { fail++; failed.push(n); } };
  const blk = cardBlock(html);
  const words = (blk.match(/`[^`]*`|'[^'\n]*'|"[^"\n]*"/g) || []).join(' ').replace("This will be part of Cubby Pro. It's free until Pro opens.", '');
  ok('the card\'s block is found', blk.length > 1000);
  ok('no "should", "due", "soon", "will" or countdown in the card\'s words', !/\b(should|due|soon|will|countdown|in \d+ ?m)\b/i.test(words));
  ok('no em dash in the card\'s words', words.indexOf('\u2014') < 0);
  ok('one function decides, and it says yes today', /function rhythmOpen\(\)\{ return true; \}/.test(html) && (html.match(/rhythmOpen\(\)/g) || []).length === 4);
  ok('the Pro line never shows in the iPhone app, nor once she has joined', /function cardProLine\(card\)\{ if\(proHidden\(\) \|\| proWaitlistJoined\(\)\) return '';/.test(html) && /const proLine=cardProLine\('rhythm'\);/.test(blk) && /: `<button class="rh-pro" type="button" onclick="rhythmPro\(\)">\$\{words\}<\/button>`; \}/.test(html));
  ok('the Pro line opens the sheet that exists, counted as the rhythm entry', /function rhythmPro\(\)\{ rhythmCount\('pro_tapped'\); openPro\(null,false,'rhythm'\); \}/.test(blk));
  ok('silent after a loss, and when she hid it', /if\(myLossHolding\(\) \|\| rhythmHidden\(\)/.test(blk));
  // The final board (Enough-afternoon): "Before later naps", the same word as the first nap's line.
  ok('later naps read "Before later naps", as the board says', /`Before later naps, \$\{nm\} has usually been awake/.test(blk) && !/Between later naps/.test(blk));
  return { fail, failed };
}
const CARD_MUTANTS = [
  ['the Pro line shows in the iPhone app', 'function cardProLine(card){ if(proHidden() || proWaitlistJoined()) return', 'function cardProLine(card){ if(proWaitlistJoined()) return'],
  ['a "should" in the card', 'has usually been awake ${CubbyRhythm.span(r.firstNap)}.`', 'should be awake ${CubbyRhythm.span(r.firstNap)}.`'],
  ['the card speaks after a loss', 'if(myLossHolding() || rhythmHidden()', 'if(rhythmHidden()'],
  ['later naps back to "Between"', 'out.main=`Before later naps, ${nm}', 'out.main=`Between later naps, ${nm}'],
  ['a second gate appears', "function rhythmOpen(){ return true; }", "function rhythmOpen(){ return true; }\nfunction rhythmGate(){ return rhythmOpen() && rhythmOpen(); }"],
];

/* The card on home, run as index.html's own code: the free line it replaces may never get worse, the bar counts
   the range that is furthest along, the × has a way back, and a hidden card adds nothing to the note. */
function cardFlowChecks(html, quiet) {
  let fail = 0; const failed = [];
  const ok = (n, c, x) => { if (!quiet) console.log((c ? '  ok   ' : '  FAIL ') + n + (!c && x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); if (!c) { fail++; failed.push(n); } };
  const st = (events, babies) => ({ activeBabyId: 'b1', timers: {}, babies: babies || [{ id: 'b1', name: 'Bo' }], events });
  let n = 0; const sl = (a, b, o) => Object.assign({ id: 'e' + (n++), babyId: 'b1', authorId: 'u_sam', type: 'sleep', time: a, end: b }, o || {});
  // The CEO's family: four days, night sleep to 7, naps 8:30 to 9:30 and 11:30 to 12:30. 4 first-nap gaps, 4 later.
  const fam = [];
  for (let d = 19; d <= 22; d++) { fam.push(sl(at(2026, 12, d - 1, 19, 0), at(2026, 12, d, 7, 0)), sl(at(2026, 12, d, 8, 30), at(2026, 12, d, 9, 30)), sl(at(2026, 12, d, 11, 30), at(2026, 12, d, 12, 30))); }
  fam.push(sl(at(2026, 12, 22, 19, 0), at(2026, 12, 23, 7, 0)));
  let box;
  try { box = homeBox(html, { now: at(2026, 12, 23, 7, 10), state: st(fam.slice()) }); } catch (e) { ok('the card\'s code runs: ' + e.message, false); return { fail, failed }; }
  const early = box.ctx.rhythmCard();
  ok('4 first-nap gaps and 4 later ones are "4 of 5", never "5 of 5"', /taking shape/.test(early) && />4 of 5</.test(early) && !/5 of 5/.test(early), (early.match(/\d of \d/g) || []).join());
  ok('the too-few-days card carries no Pro line (board Few)', !/Cubby Pro/.test(early) && /Bring your logs in/.test(early), early.slice(-500));
  const b2 = homeBox(html, { now: at(2026, 12, 23, 8, 0), state: st(fam.slice()) });
  const free = b2.ctx.wakeWindowLine(), card = b2.ctx.rhythmCard();
  const said = (/has usually slept again between [^.]+ after waking\./.exec(free) || [''])[0];
  ok('where the free line has a range, the card says that same sentence, not "taking shape"', !!said && card.indexOf(said) > 0 && !/taking shape/.test(card), [said, card.slice(0, 400)]);
  // The new Today says how long the baby has been awake in its first line, so there the card is headed by whose it is.
  const heading = (c) => (/class="rh-h">([^<]*)</.exec(c) || ['', c.slice(0, 300)])[1], fresh = homeBox(html, { now: at(2026, 12, 23, 8, 0), state: st(fam.slice()), newHome: true }).ctx.rhythmCard();
  ok('the card is headed by the time awake, and on the new Today by whose rhythm it is', /awake/i.test(heading(card)) && heading(fresh) === "Bo's rhythm", [heading(card), heading(fresh)]);
  ok('and counts it by the gaps it came from', /From 8 nap gaps/.test(card), (/From [^.]+\./.exec(card) || [''])[0]);
  ok('the ready card does carry the Pro line, the same matcher finding it', /class="rh-pro"/.test(card) && /Cubby Pro/.test(card), card.slice(-300));
  // A seeded sweep of made-up families: whatever today's line says, the card says or still stands beside it.
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let checked = 0, lost = [];
  for (let f = 0; f < 300; f++) {
    n = 0; const evs = [], days = 2 + Math.floor(rnd() * 13), naps = 1 + Math.floor(rnd() * 3);
    const wake = 5 + rnd() * 3, nap1 = 0.6 + rnd() * 2.5, len = 0.4 + rnd() * 1.5, gap = 1 + rnd() * 2.5;
    for (let i = days; i >= 1; i--) {
      if (rnd() < 0.15) continue;                    // a day nothing was logged
      const d0 = at(2026, 12, 24 - i, 0, 0), j = () => (rnd() - 0.5) * 40 * MIN;
      evs.push(sl(d0 - 5 * HOUR + j(), d0 + wake * HOUR + j()));
      let t = d0 + (wake + nap1) * HOUR + j();
      for (let k = 0; k < naps; k++) { const e = t + len * HOUR + j(); evs.push(sl(t, e)); t = e + gap * HOUR + j(); }
    }
    const d0 = at(2026, 12, 24, 0, 0);
    evs.push(sl(d0 - 5 * HOUR, d0 + wake * HOUR));
    if (rnd() < 0.5) evs.push(sl(d0 + (wake + nap1) * HOUR, d0 + (wake + nap1 + len) * HOUR));
    const nowT = d0 + (6 + rnd() * 14) * HOUR;
    const live = evs.filter((e) => e.time < nowT && e.end <= nowT);
    const a1 = homeBox(html, { now: nowT, state: st(live.slice()) }), a2 = homeBox(html, { now: nowT, state: st(live.slice()) });
    const line = a1.ctx.wakeWindowLine(), c = a2.ctx.rhythmCard();
    const s1 = (/has usually slept again between [^.]+ after waking\./.exec(line) || [''])[0];
    if (!s1) continue;
    checked++;
    if (c && c.indexOf(s1) < 0 && !/has usually been awake/.test(c)) lost.push(f);
  }
  ok('300 made-up families: wherever today\'s line gives a range, the card gives one too (' + checked + ' had one)', checked >= 30 && lost.length === 0, { checked, lost: lost.slice(0, 5) });
  // The × hides it; What you log brings it back; a hidden card adds nothing to the note.
  const fx = [];   // ten days of the same family, so the note does have usual lines to leave out
  for (let d = 13; d <= 22; d++) { fx.push(sl(at(2026, 12, d - 1, 19, 0), at(2026, 12, d, 7, 0)), sl(at(2026, 12, d, 8, 30), at(2026, 12, d, 9, 30)), sl(at(2026, 12, d, 11, 30), at(2026, 12, d, 12, 30))); }
  fx.push(sl(at(2026, 12, 22, 19, 0), at(2026, 12, 23, 7, 0)));
  const b3 = homeBox(html, { now: at(2026, 12, 23, 8, 0), state: st(fx) });
  b3.ctx.openHandover(); const shown = b3.els.hoNote.textContent;
  b3.ctx.hideRhythm();
  ok('the × hides the card and says where to bring it back', b3.ctx.rhythmCard() === '' && /What you log/.test(b3.out.toasts.join()), b3.out.toasts);
  b3.ctx.openHandover(); const hidden = b3.els.hoNote.textContent;
  ok('with the card hidden, the note has no "What usually happens"', /What usually happens/.test(shown) && !/What usually happens/.test(hidden), [shown, hidden]);
  b3.ctx.toggleRhythmHome();
  ok('the switch in What you log brings the card back', b3.ctx.rhythmCard() !== '' && !b3.ctx.rhythmHidden());
  ok('What you log carries the switch', /aria-label="Show Today's rhythm on home" onclick="toggleRhythmHome\(\)"/.test(html.slice(html.indexOf('function openQuickSettings'), html.indexOf('function openQuickSettings') + 12000)));
  const trio = fx.concat(fx.map((e) => Object.assign({}, e, { id: e.id + 'r', babyId: 'b2' })), fx.map((e) => Object.assign({}, e, { id: e.id + 'w', babyId: 'b3' })));
  const b5 = homeBox(html, { now: at(2026, 12, 23, 8, 0), state: st(trio, [{ id: 'b1', name: 'Bo' }, { id: 'b2', name: 'Robin' }, { id: 'b3', name: 'Wren' }]) });
  const c5 = b5.ctx.rhythmCard();
  ok('three babies on the card: "The babies" and "Hand over, the babies", never "both"', /The babies/.test(c5) && /Hand over, the babies/.test(c5) && !/both/i.test(c5), c5.slice(0, 300));
  ok('each baby has their own picture before their name (board Twins)', ['b1', 'b2', 'b3'].every((id) => new RegExp('<div class="rh-baby"><div class="rh-av" data-av="' + id + '">').test(c5)), c5.slice(0, 600));
  // A family that closed the old wake-window line with × starts with the card hidden, the free row in its place.
  const b6 = homeBox(html, { now: at(2026, 12, 23, 8, 0), state: st(fx.slice()) });
  b6.store['cubby-ww-hidden-u_sam'] = '1';
  ok('whoever hid the old line starts with the card hidden, and the Hand over row instead', b6.ctx.rhythmCard() === '' && /ho-row/.test(b6.ctx.handoverRow()) && b6.ctx.wakeWindowLine() === '');
  b6.ctx.openHandover();
  ok('and the note adds no "What usually happens" for them', !/What usually happens/.test(b6.els.hoNote.textContent));
  b6.ctx.toggleRhythmHome();
  ok('the switch in What you log turns it on, and it stays on', b6.ctx.rhythmCard() !== '' && b6.store['cubby-rhythm-hidden-u_sam'] === '0' && !b6.ctx.rhythmHidden());
  b6.ctx.toggleRhythmHome();
  ok('and off again is her own choice too', b6.ctx.rhythmCard() === '' && b6.store['cubby-rhythm-hidden-u_sam'] === '1');
  b6.ctx.showRhythm();
  ok('Undo after the × brings it back for her as well', b6.ctx.rhythmCard() !== '');
  // Seen: once a day for each outcome, each with its own key.
  const b4 = homeBox(html, { now: at(2026, 12, 23, 7, 10), state: st(fam.slice()) });
  b4.ctx.rhythmCard(); b4.clock.t = at(2026, 12, 23, 8, 0); b4.ctx.rhythmCard(); b4.clock.t = at(2026, 12, 23, 7, 12); b4.ctx.rhythmCard(); b4.clock.t = at(2026, 12, 23, 8, 2); b4.ctx.rhythmCard();
  ok('switching between ready and not ready counts each once a day', b4.out.counted.join() === 'rhythm.card:not_ready,rhythm.card:ready', b4.out.counted);
  const css = (/\.rh-x\{[^}]*\}/.exec(html) || [''])[0];
  ok('the × is 44 to touch', /width:44px/.test(css) && /height:44px/.test(css), css);
  const pcss = (/\.rh-pro\{[^}]*\}/.exec(html) || [''])[0];
  ok('the Pro line is quiet small text under a divider, not a link (board)', /border-top:1\.5px solid var\(--line\)/.test(pcss) && !/underline/.test(pcss) && /text-align:left/.test(pcss) && /var\(--fs-small\)/.test(pcss), pcss);
  ok('it still opens the sheet, so it stays 44 to touch', /min-height:44px/.test(pcss), pcss);
  // Board sizes (CEO + Design Guy, 25 Dec): the title about 21px, the twins' names about 17.5px.
  const hcss = (/\.rh-h\{[^}]*\}/.exec(html) || [''])[0], bcss = (/\.rh-baby\{[^}]*\}/.exec(html) || [''])[0];
  const wcss = (/\.rh-baby>span\{[^}]*\}/.exec(html) || [''])[0];
  ok('the title is --fs-head and the twins\' names --fs-title, as the board measures, and a long name wraps', /font-size:var\(--fs-head\)/.test(hcss) && /font-size:var\(--fs-title\)/.test(bcss) && /overflow-wrap:anywhere/.test(hcss) && /min-width:0/.test(wcss) && /overflow-wrap:anywhere/.test(wcss), [hcss, bcss, wcss]);
  // The board's cub: rituals_cub, cropped in to fill its circle, on the warm ground (a darker tile at Night, never cream).
  const acss = (/\.rh-art\{[^}]*\}/.exec(html) || [''])[0];
  ok('the ready card shows the board\'s curled cub, filling its circle on a warm ground', /head\('rituals_cub'/.test(html) && !/caughtup_cub/.test(cardBlock(html)) && /background:var\(--spot-paper\)/.test(acss) && /overflow:hidden/.test(acss) && /\[data-theme="night"\] \.rh-art\{background:var\(--surface-4\);\}/.test(html), acss);
  return { fail, failed };
}
const FLOW_MUTANTS = [
  ['the bar adds the two ranges', 'have=Math.min(Math.max(rs[0].firstNap.n, rs[0].laterNaps.n), need)', 'have=Math.min(rs[0].firstNap.n+rs[0].laterNaps.n, need)'],
  ['the free line is dropped by the card', "  if(!out.main){ const fl=rhythmFreeLine(b); if(fl){ out.main=fl.main; out.gaps=fl.n; } }\n", ''],
  ['"taking shape" while the free line has a range', ' && !rhythmFreeLine(bs[0])){', '){'],
  ['the new Today says the time awake twice', "  if(todayOn()) return '';\n  const t=timersFor(b.id).sleep; if(t&&t.start) return 'asleep since '", "  const t=timersFor(b.id).sleep; if(t&&t.start) return 'asleep since '"],
  ['a hidden card still speaks in the note', '(rhythmOpen() && !rhythmHidden()) ?', 'rhythmOpen() ?'],
  ['the switch does nothing', "  try{ localStorage.setItem(rhythmHiddenKey(), was?'0':'1'); }catch(e){}\n", ''],
  ['Undo hands her back to the old line\'s ×', "function showRhythm(){ try{ localStorage.setItem(rhythmHiddenKey(),'0'); }", "function showRhythm(){ try{ localStorage.removeItem(rhythmHiddenKey()); }"],
  ['the old line\'s × is forgotten', "return v==null ? wwHidden() : v==='1';", "return v==='1';"],
  ['turning it on does not stick for a family that hid the old line', "localStorage.setItem(rhythmHiddenKey(), was?'0':'1');", "if(was) localStorage.removeItem(rhythmHiddenKey()); else localStorage.setItem(rhythmHiddenKey(),'1');"],
  ['one seen key for every outcome', "const k='cubby-rhythm-seen-'+outcome+'-'+quickUid(), v=dayKey(now());", "const k='cubby-rhythm-seen-'+quickUid(), v=dayKey(now())+'|'+outcome;"],
  ['three babies are "both" on the card', "${many?'Hand over, the babies':twins?", "${many?'Hand over, both babies':twins?"],
  ['the × back to 32', '.rh-x{position:absolute;top:2px;right:2px;width:44px;height:44px;', '.rh-x{position:absolute;top:8px;right:8px;width:32px;height:32px;'],
  ['the Pro line back on the too-few-days card', 'Bring your logs in</button></div>`;', 'Bring your logs in</button>${proLine}</div>`;'],
  ['the twins lose their pictures', "<div class=\"rh-baby\">${babyAvatarBox(b,'rh-av')}<span>", '<div class="rh-baby"><span>'],
  ['the Pro line too small to touch', 'min-height:44px;margin:16px 0 0;', 'margin:16px 0 0;'],
  ['a long twin name runs off the card', '.rh-baby>span{min-width:0;overflow-wrap:anywhere;}', ''],
  ['the title back to 15px', '.rh-h{font-family:var(--font-display);font-size:var(--fs-head);', '.rh-h{font-family:var(--font-display);font-size:var(--fs-lead);'],
  ['the cream tile back at Night', '[data-theme="night"] .rh-art{background:var(--surface-4);}', '[data-theme="night"] .rh-art{background:var(--spot-paper);}'],
  ['the Pro line underlined again', 'line-height:1.5;color:var(--ink-soft);text-align:left;cursor:pointer;}', 'line-height:1.5;color:var(--ink-soft);text-align:left;text-decoration:underline;cursor:pointer;}'],
];

/* The page and the service worker load it the way the card needs: before the first render, and offline. */
function wiring() {
  let fail = 0;
  const ok = (n, c) => { console.log((c ? '  ok   ' : '  FAIL ') + n); if (!c) fail++; };
  const html = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'app', 'sw.js'), 'utf8');
  const tag = html.indexOf('<script src="rhythm.js"></script>'), app = html.indexOf('LITTLE LOG: baby activity tracker');
  ok('index.html loads rhythm.js without defer, ahead of the app script that renders home', tag > 0 && app > tag);
  ok('the service worker precaches it, so the card works offline', /'\/app\/rhythm\.js'/.test(sw.slice(sw.indexOf('const ASSETS'), sw.indexOf('];', sw.indexOf('const ASSETS')))));
  const count = (html.match(/function rhythmCount\(outcome\)\{[^\n]*\n/) || [''])[0];
  ok('counting sends which button, never the note', /cubbyTrack\('rhythm\.card',\{outcome:outcome\}\)/.test(count) && !/note|text|name/i.test(count.replace(/rhythmCount|outcome/g, '')));
  return fail;
}

const real = require(SRC);
console.log('Today\'s rhythm: app/rhythm.js on made-up logs');
console.log('\n0. wiring');
let bad = wiring();
console.log('\n12. the sheet sends what she read (index.html\'s own code, in node)');
bad += sheetChecks(fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8'), false).fail;
console.log('\n11. the card\'s words and its one gate (index.html)');
const HTML = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
bad += cardChecks(HTML, false).fail;
console.log('\n13. the card on home: never worse than the free line (index.html\'s own code, in node)');
bad += cardFlowChecks(HTML, false).fail;
const r = suite(real, false);
bad += r.fail;
if (process.argv.includes('--self-test')) {
  console.log('\n5. broken copies of app/rhythm.js must each fail');
  const src = fs.readFileSync(SRC, 'utf8');
  MUTANTS.forEach(([name, from, to]) => {
    const pairs = Array.isArray(from) ? from : [[from, to]];
    let mut = src, lost = false;
    pairs.forEach(([a, b]) => { if (mut.split(a).length !== 2) lost = true; else mut = mut.replace(a, b); });
    if (lost) { bad++; console.log('  FAIL mutant "' + name + '" no longer matches the source exactly once'); return; }
    let m; try { m = suite(loadFrom(mut), true); } catch (e) { m = { fail: 1, failed: ['threw ' + e.message] }; }
    if (m.fail > 0) console.log('  ok   red: ' + name + ' (' + m.fail + ': ' + m.failed[0] + ')');
    else { bad++; console.log('  FAIL survived: ' + name); }
  });
  const PAGE = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
  SHEET_MUTANTS.forEach(([name, from, to]) => {
    if (PAGE.split(from).length !== 2) { bad++; console.log('  FAIL mutant "' + name + '" no longer matches index.html exactly once'); return; }
    const m = sheetChecks(PAGE.replace(from, to), true);
    if (m.fail > 0) console.log('  ok   red: ' + name + ' (' + m.failed[0] + ')');
    else { bad++; console.log('  FAIL survived: ' + name); }
  });
  FLOW_MUTANTS.forEach(([name, from, to]) => {
    if (HTML.split(from).length !== 2) { bad++; console.log('  FAIL mutant "' + name + '" no longer matches index.html exactly once'); return; }
    let m; try { m = cardFlowChecks(HTML.replace(from, to), true); } catch (e) { m = { fail: 1, failed: ['threw ' + e.message] }; }
    if (m.fail > 0) console.log('  ok   red: ' + name + ' (' + m.failed[0] + ')');
    else { bad++; console.log('  FAIL survived: ' + name); }
  });
  CARD_MUTANTS.forEach(([name, from, to]) => {
    if (HTML.split(from).length !== 2) { bad++; console.log('  FAIL mutant "' + name + '" no longer matches index.html exactly once'); return; }
    const m = cardChecks(HTML.replace(from, to), true);
    if (m.fail > 0) console.log('  ok   red: ' + name + ' (' + m.failed[0] + ')');
    else { bad++; console.log('  FAIL survived: ' + name); }
  });
}
console.log('\n' + (bad ? 'RHYTHM: FAIL (' + bad + ')' : 'RHYTHM: PASS (' + r.pass + ' checks)'));
process.exit(bad ? 1 : 0);
