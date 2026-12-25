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
  var FIRST_PAGES_DAYS = 28;       // under four weeks there is nothing to compare: "Bo's first pages"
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
  function logs(events, babyId) {
    return (events || []).filter(function (e) {
      return e && LOG_TYPES[e.type] === 1 && !e.deleted && e.babyId === babyId && isFinite(+e.time);
    });
  }
  // "late October", "mid November", "early December": where in its month a day falls.
  function partOf(ts) {
    var d = new Date(ts), n = d.getDate();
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
    var b = input.baby, now = +input.now, list = logs(input.events, b.id);
    if (!list.length) return null;
    var start = Math.min.apply(null, list.map(function (e) { return +e.time; }));
    var age = now - start, ev = input.events;
    var base = { start: start, logs: list.length, by: authors(list, input.me, input.names || {}) };
    if (age < 7 * DAY) return null;                       // not one whole week yet: nothing to keep side by side

    if (age < FIRST_PAGES_DAYS * DAY) {
      // Bo's first pages: this week, kept as it was. Weeks count from her first log.
      var week = Math.floor(age / (7 * DAY)) + 1, weekStart = start + (week - 1) * 7 * DAY;
      var w = wake(ev, b.id, weekStart, now), nt = nightOf(ev, b.id, weekStart, now), fd = median(feedsPerDay(ev, b.id, weekStart, now));
      if (!w && !nt && fd == null) return null;
      return Object.assign(base, { kind: 'first', week: week, wake: w, night: nt, feedsADay: fd });
    }

    var months = monthKey(now) - monthKey(start);
    if (months < 1) months = 1;
    var thenTo = Math.min(start + THEN_DAYS * DAY, now);
    var nowDays = months < 3 ? 7 : 0;                     // under three months, this week; after, this month
    var nowFrom = nowDays ? now - nowDays * DAY : new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime();
    if (now - nowFrom < 7 * DAY) nowFrom = now - 7 * DAY; // the first days of a month are still "this month", from its last week
    var thenWake = wake(ev, b.id, start, thenTo), nowWake = wake(ev, b.id, nowFrom, now);
    if (thenWake && nowWake && thenWake.kind !== nowWake.kind) {
      // Compare like with like: both "between naps" when only one side has enough first naps.
      var tg = R.napGaps(ev, b.id, thenTo, THEN_DAYS), ng = R.napGaps(ev, b.id, now, Math.round((now - nowFrom) / DAY));
      var ta = R.range(tg.first.concat(tg.later)), na = R.range(ng.first.concat(ng.later));
      thenWake = R.said(ta) ? { kind: 'between', lo: ta.lo, hi: ta.hi, n: ta.n } : null;
      nowWake = R.said(na) ? { kind: 'between', lo: na.lo, hi: na.hi, n: na.n } : null;
    }
    var columns = [];
    for (var k = monthKey(start); k <= monthKey(now); k++) {
      var y = Math.floor(k / 12), m = k % 12;
      var from = Math.max(new Date(y, m, 1).getTime(), start), to = Math.min(new Date(y, m + 1, 1).getTime(), now + 1);
      columns.push({ month: m, year: y, first: k === monthKey(start), naps: median(napsPerDay(ev, b.id, from, to)) });
    }
    var thenNight = nightOf(ev, b.id, start, thenTo), nowNight = nightOf(ev, b.id, nowFrom, now + 1);
    var thenFeeds = median(feedsPerDay(ev, b.id, start, thenTo)), nowFeeds = median(feedsPerDay(ev, b.id, nowFrom, now + 1));
    var compared = !!(thenWake && nowWake) || !!(thenNight && nowNight) || (thenFeeds != null && nowFeeds != null);
    if (!compared) return null;                           // a week that cannot be compared has no card
    return Object.assign(base, {
      kind: 'months', months: months, now: nowDays ? 'week' : 'month', thenLabel: partOf(start),
      wake: thenWake && nowWake ? { then: thenWake, now: nowWake } : null,
      columns: columns,
      night: thenNight && nowNight ? { then: thenNight.ms, now: nowNight.ms } : null,
      feedsADay: thenFeeds != null && nowFeeds != null ? { then: thenFeeds, now: nowFeeds } : null,
      firsts: firsts(ev, input.milestones, b.id, start, now)
    });
  }

  /* "usually 4 in late October and November, 3 in December, 2 since February": months with the same count run
     together; a run that reaches this month says "since", unless it is this month alone. */
  function napsLine(columns, thenLabel) {
    var runs = [];
    columns.forEach(function (c, i) {
      if (c.naps == null) return;
      var last = runs[runs.length - 1];
      if (last && last.naps === c.naps && last.to === i - 1) { last.to = i; last.cols.push(c); }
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
  function title(s, name) {
    if (s.kind === 'first') return name + '\'s first pages';
    var n = s.months <= 12 ? WORDS[s.months] : String(s.months);
    return n + ' month' + (s.months === 1 ? '' : 's') + ' of ' + name + '\'s days';
  }
  function byLine(by) {
    if (!by.length) return '';
    if (by.length <= 3) return by.length === 1 ? by[0] : by.slice(0, -1).join(', ') + ' and ' + by[by.length - 1];
    return by.slice(0, 2).join(', ') + ' and ' + (by.length - 2) + ' others';
  }
  function shortDate(ts) { var d = new Date(ts); return d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3); }

  var api = { summary: summary, napsLine: napsLine, title: title, byLine: byLine, shortDate: shortDate, partOf: partOf,
    napsPerDay: napsPerDay, feedsPerDay: feedsPerDay, MONTHS: MONTHS, THEN_DAYS: THEN_DAYS, FIRST_PAGES_DAYS: FIRST_PAGES_DAYS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CubbyChanged = api;
})(typeof window !== 'undefined' ? window : this);
