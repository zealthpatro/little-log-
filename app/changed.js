/* How Bo has changed: pure functions, logs in, numbers out. Then and now, side by side, from her own logs.
   Built on app/rhythm.js (the same ranges as Today's rhythm, at two dates), so the two cards can never disagree.

   THE RULES (Design Guy's final boards and the CEO, 25 Dec), each one a check in tools/changed_check.js:
   - Then and now only. Never better or worse, no arrows, no advice: this file returns numbers and dates, and the
     words in index.html only ever put two of them side by side.
   - Feeds, sleeps, nappies, solids and the tooth milestone, nothing else. No medicine, dose, temperature, illness,
     pregnancy or mood can reach it, because nothing here asks for one (the same allowlist as the note).
   - A week that cannot be compared has no card: summary() returns null rather than a half-empty card.
   - Names: only the ones the caller passes, which are the circle members the viewer may see today. Somebody who
     has left is not in that list, so their logs still count and their name is never printed.
   Nothing here reads state, the DOM, the clock or the network. */
(function (root) {
  'use strict';
  var R = root.CubbyRhythm || (typeof require === 'function' ? require('./rhythm.js') : null);
  var DAY = 86400000;
  var THEN_DAYS = 14;              // "late October": her first fortnight of logs
  var MIN_DAYS = 28;               // under four weeks of logs there is no card: Today's rhythm keeps the slot
  var LOG_TYPES = { feed: 1, sleep: 1, diaper: 1 };
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var WORDS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];

  function day0(ts) { var d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function addDays(ts, n) { var d = new Date(ts); d.setDate(d.getDate() + n); return d.getTime(); }
  function monthKey(ts) { var d = new Date(ts); return d.getFullYear() * 12 + d.getMonth(); }
  function median(list) {
    if (!list.length) return null;
    var s = list.slice().sort(function (a, b) { return a - b; });
    return s[Math.floor((s.length - 1) / 2)];
  }
  /* Her logs of this baby. One mistyped year must never become "then": an entry dated before the birth day or after
     now is not a log of these months, so it sets neither the start, nor the count, nor "since". */
  function logs(events, babyId, birth, now) {
    var from = birth ? day0(+birth) : -Infinity;
    return (events || []).filter(function (e) {
      return e && LOG_TYPES[e.type] === 1 && !e.deleted && e.babyId === babyId && isFinite(+e.time) && +e.time >= from && +e.time <= now;
    });
  }
  // When her logs of this baby begin: the day the card's week turns on. null with none.
  function startOf(events, babyId, birth, now) {
    var t = Infinity;
    logs(events, babyId, birth, now).forEach(function (e) { if (+e.time < t) t = +e.time; });
    return t === Infinity ? null : t;
  }
  // Whole calendar months, the way every "N months" in the app is counted (CubbySince.monthsOld).
  function monthsBetween(a, b) {
    var S = root.CubbySince;
    if (S && S.monthsOld) return S.monthsOld(a, b);
    var x = new Date(a), y = new Date(b), m = (y.getFullYear() - x.getFullYear()) * 12 + (y.getMonth() - x.getMonth());
    return new Date(x.getFullYear(), x.getMonth() + m, x.getDate()).getTime() <= b ? m : m - 1;
  }
  // "late October", "mid November", "early December": where in its month a day falls.
  // "late October"; "October 2026" once a year has gone by (board Changed-12-months; six months stays "late October").
  function partOf(ts, withYear) {
    var d = new Date(ts), n = d.getDate();
    if (withYear) return MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    return (n <= 10 ? 'early ' : n <= 20 ? 'mid ' : 'late ') + MONTHS[d.getMonth()];
  }

  // Naps on each day with at least one logged: daytime sleeps that are not the night. Days with none logged are
  // left out, so a day she did not log never reads as a day with no naps.
  function napsPerDay(events, babyId, from, to) {
    var by = {};
    R.sleeps(events, babyId, from, to).forEach(function (s) {
      if (!R.isDaytime(s.start)) return;
      if (R.isNightStart(s.start) && (s.end == null || s.end - s.start >= R.NIGHT_MIN)) return;   // bedtime
      if (s.end != null && s.end - s.start < R.NAP_MIN / 2) return;                               // a doze is not a nap
      var k = day0(s.start); by[k] = (by[k] || 0) + 1;
    });
    return Object.keys(by).map(function (k) { return by[k]; });
  }
  // Daytime milk feeds on each day with at least one logged.
  function feedsPerDay(events, babyId, from, to) {
    var by = {};
    (events || []).forEach(function (e) {
      if (!e || e.type !== 'feed' || e.deleted || e.babyId !== babyId || !isFinite(+e.time)) return;
      if (e.method === 'water' || e.method === 'solids') return;
      var t = +e.time; if (t < from || t >= to || !R.isDaytime(t)) return;
      var k = day0(t); by[k] = (by[k] || 0) + 1;
    });
    return Object.keys(by).map(function (k) { return by[k]; });
  }
  // The wake range before the first nap in a window, or between naps when the first nap has too few.
  function wake(events, babyId, from, to) {
    var days = Math.max(1, Math.round((to - from) / DAY));
    var g = R.napGaps(events, babyId, to, days);
    var first = R.range(g.first);
    if (R.said(first)) return { kind: 'first', lo: first.lo, hi: first.hi, n: first.n };
    var all = R.range(g.first.concat(g.later));
    if (R.said(all)) return { kind: 'between', lo: all.lo, hi: all.hi, n: all.n };
    return null;
  }
  // The longest night in a window and the night it began, or null.
  function nightOf(events, babyId, from, to) {
    var best = null;
    R.sleeps(events, babyId, from, to).forEach(function (s) {
      if (s.end == null || s.woke || !R.isNightStart(s.start)) return;
      if (!best || s.end - s.start > best.ms) best = { ms: s.end - s.start, start: s.start };
    });
    return R.longestNight(events, babyId, from, to) == null ? null : best;
  }
  // Firsts she logged herself: the first solids feed and the first tooth, inside the months shown.
  function firsts(events, milestones, babyId, from, now) {
    var out = [];
    var solids = (events || []).filter(function (e) { return e && e.type === 'feed' && e.method === 'solids' && !e.deleted && e.babyId === babyId && +e.time >= from && +e.time <= now; })
      .sort(function (a, b) { return a.time - b.time; })[0];
    if (solids) out.push({ what: 'first solids', at: +solids.time });
    var tooth = (milestones || []).filter(function (m) { return m && m.key === 'tooth' && m.babyId === babyId && +m.achievedAt >= from && +m.achievedAt <= now; })[0];
    if (tooth) out.push({ what: 'first tooth', at: +tooth.achievedAt });
    return out.sort(function (a, b) { return a.at - b.at; });
  }
  // Who logged: the names the caller may show, in order of how much each logged, "you" first.
  function authors(list, me, names) {
    var count = {};
    list.forEach(function (e) { if (e.authorId) count[e.authorId] = (count[e.authorId] || 0) + 1; });
    var ids = Object.keys(count).filter(function (u) { return u === me || (names && names[u]); });
    ids.sort(function (a, b) { return (a === me ? -1 : b === me ? 1 : count[b] - count[a]); });
    return ids.map(function (u) { return u === me ? 'you' : String(names[u]); });
  }

  /* Everything the card can say about one baby, or null when there is nothing to compare.
     input = { events, milestones, baby: { id, name }, now, me, names: { uid: display name the viewer may see } } */
  function summary(input) {
    var b = input.baby, now = +input.now, list = logs(input.events, b.id, b.birth, now);
    if (!list.length) return null;
    var start = Math.min.apply(null, list.map(function (e) { return +e.time; }));
    var ev = input.events, s0 = day0(start), days = Math.round((day0(now) - s0) / DAY);
    var base = { start: start, logs: list.length, by: authors(list, input.me, input.names || {}) };
    if (days < MIN_DAYS) return null;                     // under four weeks: Today's rhythm keeps the slot
    var months = monthsBetween(start, now), columns, out;

    if (months < 2) {
      /* Weeks (board Changed-4-weeks), from 28 days until two whole months. A week is 7 days from her first log's
         day, and the card comes on that weekday, so "this week" is the 7 whole days just finished, never a part
         week. "Then" is her first week. Four columns at most: her first week, then the last three. */
      var W = Math.floor(days / 7), wk = function (i) { return { from: addDays(s0, 7 * i), to: addDays(s0, 7 * (i + 1)) }; };
      var first = wk(0), last = wk(W - 1), idx = [];
      for (var w = 0; w < W; w++) idx.push(w);
      if (idx.length > 4) idx = [0].concat(idx.slice(-3));
      columns = idx.map(function (w) { var x = wk(w); return { k: w, from: x.from, first: w === 0, naps: median(napsPerDay(ev, b.id, x.from, x.to)) }; });
      out = compare(ev, b.id, first.from, first.to, last.from, last.to);
      if (!out) return null;                              // a week that cannot be compared has no card
      return Object.assign(base, out, { kind: 'weeks', weeks: W, now: 'week', thenLabel: 'the week of ' + new Date(s0).getDate() + ' ' + MONTHS[new Date(s0).getMonth()],
        otherYear: false, columns: columns, firsts: firsts(ev, input.milestones, b.id, start, now) });
    }

    var thenTo = Math.min(start + THEN_DAYS * DAY, now);
    var nowDays = months < 3 ? 7 : 0;                     // under three months, this week; after, this month
    var nowFrom = nowDays ? now - nowDays * DAY : new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime();
    if (now - nowFrom < 7 * DAY) nowFrom = now - 7 * DAY; // the first days of a month are still "this month", from its last week
    // Seven columns at most: her first month, then the last six. The naps line reads only these, so it never grows.
    var keys = [], k0 = monthKey(start), kN = monthKey(now);
    for (var k = k0; k <= kN; k++) keys.push(k);
    if (keys.length > 7) keys = [k0].concat(keys.slice(-6));
    columns = keys.map(function (k) {
      var y = Math.floor(k / 12), m = k % 12;
      var from = Math.max(new Date(y, m, 1).getTime(), start), to = Math.min(new Date(y, m + 1, 1).getTime(), now + 1);
      return { k: k, month: m, year: y, first: k === k0, naps: median(napsPerDay(ev, b.id, from, to)) };
    });
    out = compare(ev, b.id, start, thenTo, nowFrom, now + 1);
    if (!out) return null;                                // a week that cannot be compared has no card
    // The year view (names the year) once 12 months have gone by, or as soon as the last column is the same calendar
    // month as the first: 22 Oct 2026 seen on 10 Oct 2027 is 11 months, and two bare "Oct"s would read as one.
    var yearView = months >= 12 || (kN > k0 && kN % 12 === k0 % 12);
    return Object.assign(base, out, {
      kind: 'months', months: months, now: nowDays ? 'week' : 'month', thenLabel: partOf(start, yearView), otherYear: yearView,
      columns: columns, firsts: firsts(ev, input.milestones, b.id, start, now)
    });
  }
  /* Then against now, each line only where both sides have enough to say it; null when no line has. */
  function compare(ev, id, a0, a1, b0, b1) {
    var t = wake(ev, id, a0, a1), n = wake(ev, id, b0, b1);
    if (t && n && t.kind !== n.kind) {
      // Compare like with like: both "between naps" when only one side has enough first naps.
      var both = function (f, to) { var g = R.napGaps(ev, id, to, Math.max(1, Math.round((to - f) / DAY))), r = R.range(g.first.concat(g.later));
        return R.said(r) ? { kind: 'between', lo: r.lo, hi: r.hi, n: r.n } : null; };
      t = both(a0, a1); n = both(b0, b1);
    }
    var tn = nightOf(ev, id, a0, a1), nn = nightOf(ev, id, b0, b1);
    var tf = median(feedsPerDay(ev, id, a0, a1)), nf = median(feedsPerDay(ev, id, b0, b1));
    var o = { wake: t && n ? { then: t, now: n } : null, night: tn && nn ? { then: tn.ms, now: nn.ms } : null,
      feedsADay: tf != null && nf != null ? { then: tf, now: nf } : null };
    return (o.wake || o.night || o.feedsADay) ? o : null;
  }

  /* "usually 4 in late October and November, 3 in December, 2 since February": months with the same count run
     together; a run that reaches this month says "since", unless it is this month alone. */
  function napsLine(columns, thenLabel, weeks) {
    if (weeks) return weekNapsLine(columns, thenLabel);
    // Months left out between the columns (the year view): only the two ends, or "2 since May" would read as if it
    // changed in May. "usually 4 in October 2026, 2 this month".
    if (columns.length > 1 && columns[1].k != null && columns[1].k !== columns[0].k + 1) {
      var f = columns[0], l = columns[columns.length - 1];
      return (f.naps == null || l.naps == null) ? null : 'usually ' + f.naps + ' in ' + thenLabel + ', ' + l.naps + ' this month';
    }
    var runs = [];
    columns.forEach(function (c, i) {
      if (c.naps == null) return;
      var last = runs[runs.length - 1];
      if (last && last.naps === c.naps && last.to === i - 1 && (c.k == null || last.cols[last.cols.length - 1].k === c.k - 1)) { last.to = i; last.cols.push(c); }
      else runs.push({ naps: c.naps, from: i, to: i, cols: [c] });
    });
    if (!runs.length) return null;
    var lastIdx = columns.length - 1;
    var name = function (c) { return c.first ? thenLabel : MONTHS[c.month]; };
    var parts = runs.map(function (r) {
      var c0 = r.cols[0], cN = r.cols[r.cols.length - 1];
      if (r.to === lastIdx && r.cols.length > 1) return r.naps + ' since ' + name(c0);
      if (r.cols.length === 1) return r.naps + ' in ' + name(c0);
      if (r.cols.length === 2) return r.naps + ' in ' + name(c0) + ' and ' + name(cN);
      return r.naps + ' from ' + name(c0) + ' to ' + name(cN);
    });
    return 'usually ' + (parts.length === 1 ? parts[0] : parts.slice(0, -1).join(', ') + ', ' + parts[parts.length - 1]);
  }
  /* Weeks, kept short for a tired parent; the columns show the rest (CEO). With no week left out and one count for
     every week after the first: "usually 5 in the week of 24 October, 4 since", or all the same "usually 4 since the
     week of 22 October". Otherwise only the two ends: "usually 4 in the week of 22 October, 3 this week". */
  function weekNapsLine(columns, thenLabel) {
    var f = columns[0], l = columns[columns.length - 1];
    if (!f || f.naps == null || !l || l === f || l.naps == null) return null;
    var rest = columns.slice(1), whole = rest.every(function (c, i) { return c.k === columns[i].k + 1; });
    var one = rest.every(function (c) { return c.naps === l.naps; });
    if (whole && one) return l.naps === f.naps ? 'usually ' + f.naps + ' since ' + thenLabel : 'usually ' + f.naps + ' in ' + thenLabel + ', ' + l.naps + ' since';
    return 'usually ' + f.naps + ' in ' + thenLabel + ', ' + l.naps + ' this week';
  }
  function title(s, name) {
    if (s.kind === 'weeks') return WORDS[s.weeks] + ' weeks of ' + name + '\'s days';
    var n = s.months <= 12 ? WORDS[s.months] : String(s.months);
    return n + ' month' + (s.months === 1 ? '' : 's') + ' of ' + name + '\'s days';
  }
  function byLine(by) {
    if (!by.length) return '';
    if (by.length <= 3) return by.length === 1 ? by[0] : by.slice(0, -1).join(', ') + ' and ' + by[by.length - 1];
    return by.slice(0, 2).join(', ') + ' and ' + (by.length - 2) + ' others';
  }
  // "22 Oct", or "22 Oct 2026" in the year view.
  function shortDate(ts, withYear) { var d = new Date(ts); return d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3) + (withYear ? ' ' + d.getFullYear() : ''); }

  var api = { summary: summary, startOf: startOf, napsLine: napsLine, title: title, byLine: byLine, shortDate: shortDate, partOf: partOf,
    napsPerDay: napsPerDay, feedsPerDay: feedsPerDay, MONTHS: MONTHS, THEN_DAYS: THEN_DAYS, MIN_DAYS: MIN_DAYS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CubbyChanged = api;
})(typeof window !== 'undefined' ? window : this);
