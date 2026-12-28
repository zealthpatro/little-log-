/* Today's rhythm: pure functions, logs in, words out. Spec: ~/cubby-reports/growth/spec-todays-rhythm-2026-12-24.md.
   Nothing here reads state, the DOM, the clock or the network: every caller passes the events and `now`, so
   tools/rhythm_check.js runs the very same file in node on made-up logs, and the card works offline because
   there is nothing here that could leave the phone.

   THE HAND-OVER NOTE IS AN ALLOWLIST. A parent forwards it to a nanny or a grandparent in any messaging app,
   outside the circle and outside every privacy rule Cubby has. So it is built only from the three kinds of
   entry it names (feed, sleep, nappy) and only from the fields it prints, never by filtering out what should
   not go. A medicine, a temperature, a note, a pregnancy or a mood entry cannot reach it, because nothing here
   ever asks for one. The gate plants each of those and fails if any of their words come out. */
(function (root) {
  'use strict';

  var NOTE_TYPES = { feed: 1, sleep: 1, diaper: 1 };
  var OWN_LINE_MAX = 280;
  var NOTE_DAYS = 7;          // older than this, a "last" entry says nothing useful about now
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // The same clock the home "Last feed" card prints (fmtClock in index.html), so the two never disagree.
  function clock(ts) {
    var d = new Date(ts), h = d.getHours(), m = d.getMinutes();
    var ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
    return h + ':' + String(m).padStart(2, '0') + ' ' + ap;
  }
  function sameDay(a, b) {
    var x = new Date(a), y = new Date(b);
    return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
  }
  // "7:50 AM" today, "yesterday 9:10 PM", "Tuesday 9:10 PM" within the week. By calendar day, not by 24 hours,
  // so a clock change or a feed at 11:58 PM never reads as the wrong day.
  function when(ts, now) {
    if (sameDay(ts, now)) return clock(ts);
    var y = new Date(now); y.setDate(y.getDate() - 1);
    if (sameDay(ts, y.getTime())) return 'yesterday ' + clock(ts);
    return DAYS[new Date(ts).getDay()] + ' ' + clock(ts);
  }
  // Only the entries the note may speak about, live ones, of one baby, newest first.
  function noteEvents(events, babyId) {
    return (events || []).filter(function (e) {
      return e && NOTE_TYPES[e.type] === 1 && !e.deleted && (babyId == null || e.babyId === babyId) && isFinite(+e.time);
    }).sort(function (a, b) { return b.time - a.time; });
  }
  // When a feed is "last": its end when it has a duration, as the home card counts it (sinceAnchor).
  function feedAt(e) { return (+e.dur > 0) ? (+e.time + +e.dur) : +e.time; }
  var FEED_WORD = { breast: 'nursed', bottle: 'bottle', solids: 'solids', water: 'water' };
  var NAPPY_WORD = { wet: 'wet', dirty: 'dirty', both: 'wet and dirty', dry: 'dry' };

  /* One baby's three lines. `asleepSince` is a running sleep timer's start, or null. Each line is the plain
     fact and the kind, nothing else: no amount, no side, no duration, no one's name. A family that has never
     logged one says "nothing logged yet": "none this week" read as a reproach a minute after signing up.
     `pending` is true while the phone is still fetching older entries (historyPending): "yet" is then a fact about
     the download, not the family, so a family of six months is never told it. */
  function lastLines(events, babyId, now, asleepSince, pending) {
    var evs = noteEvents(events, babyId), cutoff = now - NOTE_DAYS * 86400000, out = [];
    var feed = null, sleep = null, nappy = null;
    for (var i = 0; i < evs.length; i++) {
      var e = evs[i];
      if (!feed && e.type === 'feed') feed = e;
      else if (!sleep && e.type === 'sleep' && e.end) sleep = e;
      else if (!nappy && e.type === 'diaper') nappy = e;
    }
    if (feed && feedAt(feed) >= cutoff) {
      var fw = FEED_WORD[feed.method];
      out.push('Last feed: ' + when(feedAt(feed), now) + (fw ? ', ' + fw : ''));
    } else out.push((feed || pending) ? 'Last feed: none logged this week' : 'Last feed: nothing logged yet');
    if (asleepSince && isFinite(+asleepSince)) out.push('Sleep: asleep since ' + when(+asleepSince, now));
    else if (sleep && +sleep.end >= cutoff) out.push('Last sleep: woke ' + when(+sleep.end, now));
    else out.push((sleep || pending) ? 'Last sleep: none logged this week' : 'Last sleep: nothing logged yet');
    if (nappy && +nappy.time >= cutoff) {
      var nw = NAPPY_WORD[nappy.kind];
      out.push('Last nappy: ' + when(+nappy.time, now) + (nw ? ', ' + nw : ''));
    } else out.push((nappy || pending) ? 'Last nappy: none logged this week' : 'Last nappy: nothing logged yet');
    return out;
  }
  // Her own line, as one line, trimmed and capped. Nothing she did not type.
  function ownLine(s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, OWN_LINE_MAX);
  }
  function names(list) {
    if (list.length <= 1) return list[0] || '';
    return list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
  }

  /* The note. input = { babies: [{ id, name, asleepSince, usual: [lines] }], events, now, own }.
     `usual` is the Pro part (what usually happens), filled in by the caller only when there is one to say;
     an empty or missing list prints nothing of it. */
  function note(input) {
    var now = +input.now, babies = (input.babies || []).filter(Boolean), events = input.events || [];
    if (!babies.length) return '';
    var L = [];
    var head = names(babies.map(function (b) { return String(b.name || 'Baby'); }));
    L.push(head + ', ' + DAYS[new Date(now).getDay()] + ' ' + clock(now));
    var anyUsual = false;
    babies.forEach(function (b) {
      L.push('');
      if (babies.length > 1) L.push(String(b.name || 'Baby'));
      lastLines(events, b.id, now, b.asleepSince, !!input.historyPending).forEach(function (x) { L.push(x); });
      var u = (b.usual || []).filter(function (x) { return typeof x === 'string' && x; });
      if (u.length) {
        anyUsual = true;
        L.push('');
        L.push('What usually happens');
        u.forEach(function (x) { L.push(x); });
      }
    });
    if (anyUsual) {
      L.push('');
      L.push(babies.length > 1
        ? 'From each baby\'s last 14 days in Cubby. Just what happened, not a plan.'
        : 'From ' + String(babies[0].name || 'Baby') + '\'s last 14 days in Cubby. Just what happened, not a plan.');
    }
    var own = ownLine(input.own);
    if (own) { L.push(''); L.push(own); }
    L.push('');
    L.push('Shared from Cubby');
    return L.join('\n');
  }

  /* ================= What usually happens (Pro, while there is only a waitlist: open to everyone) =================
     A range from this baby's own fortnight, never a clock time, a countdown, "due" or "should". The same rules as
     the free wake-window line (wakeWindow() in index.html, left exactly as it is): 14 days, at least 5 gaps, gaps
     from 20 minutes to 6 hours, daytime 6am to 8pm, the middle half (25th to 75th percentile), and silent when the
     range is wider than 2 hours, because a range that wide is noise dressed as insight. */
  var DAY = 86400000, MIN = 60000, HOUR = 3600000;
  var WINDOW_DAYS = 14, MIN_GAPS = 5, MAX_WIDTH = 2 * HOUR;
  var NAP_MIN = 20 * MIN, NAP_MAX = 6 * HOUR, NIGHT_MIN = 4 * HOUR;   // an evening sleep this long is bedtime, not a catnap
  var FEED_MIN = 30 * MIN, FEED_MAX = 6 * HOUR, SAME_FEED = 10 * MIN;
  var DAY_FROM = 6, DAY_TO = 20;          // daytime, as the free line has it
  var NIGHT_FROM = 18, NIGHT_TO = 6;      // a sleep that starts in here is a night sleep (a 7pm bedtime included)
  var MIN_NIGHTS = 3;                     // fewer logged nights than this and "longest" means nothing

  function hourOf(ts) { return new Date(ts).getHours(); }
  function isDaytime(ts) { var h = hourOf(ts); return h >= DAY_FROM && h < DAY_TO; }
  function isNightStart(ts) { var h = hourOf(ts); return h >= NIGHT_FROM || h < NIGHT_TO; }
  function q(sorted, p) { return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)))]; }
  function range(gaps, extra) {
    var out = { n: gaps.length, need: MIN_GAPS, days: WINDOW_DAYS };
    if (extra) Object.keys(extra).forEach(function (k) { out[k] = extra[k]; });
    if (gaps.length < MIN_GAPS) { out.enough = false; return out; }
    var g = gaps.slice().sort(function (a, b) { return a - b; });
    out.lo = q(g, 0.25); out.hi = q(g, 0.75);
    out.enough = true;
    out.tight = (out.hi - out.lo) <= MAX_WIDTH;   // wider than this, the card says nothing about it
    return out;
  }
  function mine(events, babyId, type, since, until) {
    return (events || []).filter(function (e) {
      return e && e.type === type && !e.deleted && e.babyId === babyId && isFinite(+e.time)
        && +e.time >= since && (until == null || +e.time < until);
    }).sort(function (a, b) { return a.time - b.time; });
  }
  /* Sleeps, with two people's logs of the same sleep made one: any sleep that starts before the one before it has
     ended is the same sleep, so they merge into one stretch. A sleep with no end is kept, with end null: the gap
     BEFORE it is real (she was awake until it began), the gap after it is unknown and never counted. Leaving it
     out instead would join the gap before it to the gap after it and count one long false wake. */
  function sleeps(events, babyId, since, until) {
    var out = [];
    mine(events, babyId, 'sleep', since, until).forEach(function (e) {
      var w = e.wakings, woke = !!(w && ((+w.mins > 0) || (+w.n > 0) || (+w.count > 0)));
      var s = { start: +e.time, end: (e.end && +e.end > +e.time) ? +e.end : null, woke: woke };
      var last = out[out.length - 1];
      if (last && last.end != null && s.start < last.end) { if (s.end != null && s.end > last.end) last.end = s.end; last.woke = last.woke || woke; return; }
      if (last && last.end == null && s.start - last.start < SAME_FEED) { if (s.end != null) last.end = s.end; return; }
      out.push(s);
    });
    return out;
  }
  /* Awake gaps by day. The first nap's gap runs from the morning wake to the next daytime sleep: a morning wake is
     the end, before noon, of a sleep that began in the night (6pm to 6am, so a 7pm bedtime counts and a 6:30pm
     catnap ending at 7:10pm does not). Every other daytime gap is "between naps". */
  function napGaps(events, babyId, now, days) {
    var since = now - (days || WINDOW_DAYS) * DAY, list = sleeps(events, babyId, since - DAY, now + 1);
    var first = [], later = [];
    for (var i = 1; i < list.length; i++) {
      var prev = list[i - 1], cur = list[i];
      if (prev.end == null || prev.end < since) continue;
      var g = cur.start - prev.end;
      if (g < NAP_MIN || g > NAP_MAX) continue;
      if (!isDaytime(prev.end) || !isDaytime(cur.start)) continue;   // a night waking is not the question
      // The wake before bedtime is not a gap between naps: a sleep that starts in the evening and runs on (or is still
      // running) is the night. DAY_TO is 8pm, so without this a 7:30pm bedtime made every evening a "later nap" gap.
      if (isNightStart(cur.start) && (cur.end == null || cur.end - cur.start >= NIGHT_MIN)) continue;
      if (isNightStart(prev.start) && hourOf(prev.end) < 12) first.push(g);
      else later.push(g);
    }
    return { first: first, later: later };
  }
  /* Daytime milk feeds, start to start. A feed logged by two people (a different person, within 10 minutes) is one
     feed here; both entries stay in the log untouched. Water and solids are not milk feeds, so they are not gaps. */
  function feedGapsOf(events, babyId, now, days) {
    var since = now - (days || WINDOW_DAYS) * DAY, feeds = [];
    mine(events, babyId, 'feed', since, now + 1).forEach(function (e) {
      if (e.method === 'water' || e.method === 'solids') return;
      var last = feeds[feeds.length - 1];
      if (last && +e.time - last.time <= SAME_FEED && e.authorId && last.authorId && e.authorId !== last.authorId) return;
      feeds.push({ time: +e.time, authorId: e.authorId || null });
    });
    var gaps = [];
    for (var i = 1; i < feeds.length; i++) {
      var a = feeds[i - 1].time, b = feeds[i].time, g = b - a;
      if (g < FEED_MIN || g > FEED_MAX) continue;
      if (!isDaytime(a) || !isDaytime(b)) continue;
      gaps.push(g);
    }
    return { gaps: gaps, feeds: feeds.filter(function (f) { return isDaytime(f.time); }).length };
  }
  // The longest unbroken night sleep in a window, or null with too few nights to mean anything. A sleep with
  // wakings logged inside it is a night, but not a stretch: where in it the longest unbroken piece fell is not
  // known, and a guess would be a number Cubby made up.
  function longestNight(events, babyId, from, to) {
    var best = 0, nights = 0;
    sleeps(events, babyId, from, to).forEach(function (s) {
      if (s.end == null || !isNightStart(s.start)) return;
      nights++;
      if (!s.woke && s.end - s.start > best) best = s.end - s.start;
    });
    return (nights >= MIN_NIGHTS && best > 0) ? best : null;
  }

  /* Everything the card can say about one baby, as numbers. The words are in usualLines() and in index.html. */
  function rhythm(events, babyId, now) {
    var naps = napGaps(events, babyId, now), fd = feedGapsOf(events, babyId, now);
    var recent = longestNight(events, babyId, now - WINDOW_DAYS * DAY, now + 1);
    var before = recent == null ? null : longestNight(events, babyId, now - 2 * WINDOW_DAYS * DAY, now - WINDOW_DAYS * DAY);
    return {
      firstNap: range(naps.first),
      laterNaps: range(naps.later),
      allNaps: naps.first.length + naps.later.length,
      feeds: range(fd.gaps, { count: fd.feeds }),
      night: recent == null ? null : { recent: recent, before: before }
    };
  }
  function dur(ms) {
    var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    if (h > 0) return m ? h + 'h ' + m + 'm' : h + 'h';
    return m + 'm';
  }
  function said(r) { return !!(r && r.enough && r.tight); }
  /* A range in words. Rounded outward to 5 minutes (the low end down, the high end up), so "2h 13m" never reads like
     a stopwatch and the words never claim a tighter range than the logs show. One value when both ends meet. */
  function span(r) {
    var F = 5 * MIN, lo = Math.floor(r.lo / F) * F, hi = Math.ceil(r.hi / F) * F;
    return lo === hi ? 'about ' + dur(lo) : dur(lo) + ' to ' + dur(hi);
  }
  // The short lines the hand-over note carries, only for what the card would say.
  function usualLines(r) {
    var out = [];
    if (said(r.firstNap)) out.push('Awake ' + span(r.firstNap) + ' before the first nap.');
    if (said(r.laterNaps)) out.push('Awake ' + span(r.laterNaps) + ' before later naps.');
    if (said(r.feeds)) out.push('Daytime feeds ' + span(r.feeds) + ' apart.');
    return out;
  }

  var api = { note: note, lastLines: lastLines, ownLine: ownLine, clock: clock, when: when, NOTE_TYPES: NOTE_TYPES, OWN_LINE_MAX: OWN_LINE_MAX,
    rhythm: rhythm, usualLines: usualLines, said: said, dur: dur, span: span, sleeps: sleeps, isDaytime: isDaytime, napGaps: napGaps, feedGapsOf: feedGapsOf,
    range: range, longestNight: longestNight, isNightStart: isNightStart, NAP_MIN: NAP_MIN, NIGHT_MIN: NIGHT_MIN,
    MIN_GAPS: MIN_GAPS, WINDOW_DAYS: WINDOW_DAYS, MAX_WIDTH: MAX_WIDTH };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CubbyRhythm = api;
})(typeof window !== 'undefined' ? window : this);
