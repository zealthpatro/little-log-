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
     fact and the kind, nothing else: no amount, no side, no duration, no one's name. */
  function lastLines(events, babyId, now, asleepSince) {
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
    } else out.push('Last feed: none logged this week');
    if (asleepSince && isFinite(+asleepSince)) out.push('Sleep: asleep since ' + when(+asleepSince, now));
    else if (sleep && +sleep.end >= cutoff) out.push('Last sleep: woke ' + when(+sleep.end, now));
    else out.push('Last sleep: none logged this week');
    if (nappy && +nappy.time >= cutoff) {
      var nw = NAPPY_WORD[nappy.kind];
      out.push('Last nappy: ' + when(+nappy.time, now) + (nw ? ', ' + nw : ''));
    } else out.push('Last nappy: none logged this week');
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
      lastLines(events, b.id, now, b.asleepSince).forEach(function (x) { L.push(x); });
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

  var api = { note: note, lastLines: lastLines, ownLine: ownLine, clock: clock, when: when, NOTE_TYPES: NOTE_TYPES, OWN_LINE_MAX: OWN_LINE_MAX };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CubbyRhythm = api;
})(typeof window !== 'undefined' ? window : this);
