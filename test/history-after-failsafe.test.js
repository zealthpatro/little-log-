/* A boot that the 3.5 s failsafe let through still loads her whole history.
 *
 * Measured on gh/main 747bfdfe with the Firestore emulator: the first entries snapshot held 5 s, so the
 * failsafe booted the app at 4.05 s on the household alone. 12 s later window.cubbyHistoryPending was
 * still true, 240 of 600 entries were in memory, and the full-history read had never been issued:
 * subscribeEvents started it only inside `if (!booted)`. Every screen that answers "ever" (first tastes,
 * the allergen block on the visit summary) went on answering from four months, under a "Still catching
 * up on older entries" line that never went away.
 *
 * Judged on the real functions: subscribeEvents and hydrateFullHistory are lifted out of
 * app/store-firebase.js by name and run in a sandbox, with Firestore stubbed.
 *
 *   node test/history-after-failsafe.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

const STORE = fs.readFileSync(path.join(__dirname, '..', 'app', 'store-firebase.js'), 'utf8');
function lift(src, name) {
  const m = new RegExp('\\n\\s*(?:async\\s+)?function ' + name + '\\s*\\(').exec(src);
  if (!m) return null;
  let i = src.indexOf('{', m.index), depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(m.index, j + 1);
  }
  return null;
}
const parts = ['historyState', 'historyIncomplete', 'subscribeEvents', 'hydrateFullHistory'].map((n) => [n, lift(STORE, n)]);
const missing = parts.filter((p) => !p[1]).map((p) => p[0]);
ok('app/store-firebase.js has the functions this judges', !missing.length, missing);
if (missing.length) { console.log('\nHISTORY-AFTER-FAILSAFE: FAIL'); process.exit(1); }
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const DAY = 86400000, NOW = Date.UTC(2026, 10, 20, 9, 0, 0);
const ev = (id, daysAgo) => ({ id, type: 'feed', time: NOW - daysAgo * DAY, babyId: 'b1' });
const RECENT = [ev('r1', 3), ev('r2', 40)], OLD = [ev('o1', 200), ev('o2', 290)];
const docs = (list) => list.map((e) => ({ id: e.id, data: () => Object.assign({}, e) }));

function phone(answers) {
  const gets = [];
  /* answers (07): what each full read gets, in turn: 'fail' (the read is refused), 'cache' (only the phone's cache
     answered, with what the recent window left there), or 'server' (the default: everything, from the server). */
  answers = answers || [];
  const eventsRef = {
    get() {
      const a = answers[gets.length] || 'server'; gets.push(Date.now());
      if (a === 'fail') return Promise.reject(Object.assign(new Error('staged: unavailable'), { code: 'unavailable' }));
      if (a === 'cache') return Promise.resolve({ metadata: { fromCache: true }, forEach(fn) { docs(RECENT).forEach(fn); } });
      return Promise.resolve({ metadata: { fromCache: false }, forEach(fn) { docs(RECENT.concat(OLD)).forEach(fn); } });
    },
    where() { return query; }
  };
  const listeners = [];
  const query = { onSnapshot(cb, err) { listeners.push(cb); return () => {}; } };
  const ctx = {
    window: { cubbyHistoryPending: true }, console,
    state: { events: [] }, knownEvents: {}, serverAuthor: {}, applyingRemote: false,
    gotApp: true, gotEvents: false, booted: false, hydratedHistory: false, hid: 'H1', hhRef: { id: 'H1' },
    histRetryT: null, retryHistoryNow: null, histTry: 0, setTimeout, clearTimeout, CustomEvent: function () {},
    replayEv: null, replayLater: null, unsub: [], eventsRef, renders: 0, boots: 0,
    ing: () => ({ event: (d, id) => Object.assign({}, d, { id }) }), ingestId: (x) => x,
    stripMeta: (x) => x, noteServerAuthor() {}, letGoOfHeldHere() {}, scheduledPush() {}, outboxBack() {},
    replayOutboxEvents: () => 0,
    rerender() { ctx.renders++; },
  };
  // The real maybeBoot renders the home; here it only has to say whether it booted, by the same rule.
  ctx.maybeBoot = function (force) { if (ctx.booted || !ctx.gotApp || (!ctx.gotEvents && !force)) return; ctx.booted = true; ctx.boots++; };
  ctx.attached = ctx.hhRef;   // startSync's own family reference: the events listener stamps the widget's liveAt against it
  if (ctx.window && !ctx.window.LL) ctx.window.LL = {};   // where that stamp lands
  vm.createContext(ctx);
  vm.runInContext(parts.map((p) => p[1]).join('\n'), ctx);
  ctx.unsub.push(ctx.subscribeEvents(eventsRef.where('time', '>=', 0), false));
  const snap = (list) => ({ metadata: { hasPendingWrites: false, fromCache: false },
    docChanges: () => docs(list).map((d) => ({ type: 'added', doc: d })) });
  return { ctx, gets, fire: (list) => listeners[0](snap(list)) };
}

(async () => {
  console.log('1. the failsafe boots first, the entries arrive after');
  {
    const P = phone();
    P.ctx.maybeBoot(true);                       // the 3.5 s failsafe, the household alone
    ok('the failsafe booted the app', P.ctx.booted === true);
    P.fire(RECENT);                              // the first windowed snapshot, late
    await settle();
    ok('the full-history read is issued anyway', P.gets.length === 1, P.gets.length);
    ok('the older entries are in memory', P.ctx.state.events.length === 4, P.ctx.state.events.map((e) => e.id));
    ok('and "still catching up" is over', P.ctx.window.cubbyHistoryPending === false, P.ctx.window.cubbyHistoryPending);
    P.fire(RECENT); await settle();
    ok('a later snapshot does not read it all again', P.gets.length === 1, P.gets.length);
  }
  console.log('2. the ordinary boot, entries first');
  {
    const P = phone();
    P.fire(RECENT); await settle();
    ok('the first snapshot boots', P.ctx.boots === 1);
    ok('and reads the full history once', P.gets.length === 1, P.gets.length);
    ok('and the flag clears', P.ctx.window.cubbyHistoryPending === false);
    P.fire(RECENT); await settle();
    ok('the next snapshot re-renders and reads nothing more', P.ctx.renders >= 1 && P.gets.length === 1, { renders: P.ctx.renders, gets: P.gets.length });
  }
  /* 07: a full read that fails, or that only the phone's cache answers, does not certify all of history. "Still
     catching up" stays (the surfaces that would otherwise say "never" keep waiting), the read is tried again, and
     only the server's answer ends it, with no entry brought in twice. */
  for (const first of ['fail', 'cache']) {
    console.log('\n3' + (first === 'fail' ? 'a' : 'b') + '. the full read ' + (first === 'fail' ? 'fails' : 'is answered only by the cache') + ', then the server answers a retry');
    const P = phone([first, 'server']);
    P.ctx.setTimeout = (fn) => { P.retry = fn; return 1; };   // the retry runs when this test says
    P.fire(RECENT); await settle();
    ok('history is still incomplete', P.ctx.window.cubbyHistoryPending === true && P.ctx.window.cubbyHistoryState === 'partial', { pending: P.ctx.window.cubbyHistoryPending, st: P.ctx.window.cubbyHistoryState });
    ok('and a retry is waiting', typeof P.retry === 'function' && P.gets.length === 1, P.gets.length);
    if (P.retry) P.retry(); await settle();
    ok('the retry reads again, and the server\'s answer completes it', P.gets.length === 2 && P.ctx.window.cubbyHistoryPending === false && P.ctx.window.cubbyHistoryState === 'complete', { gets: P.gets.length, pending: P.ctx.window.cubbyHistoryPending });
    const ids = P.ctx.state.events.map((e) => e.id);
    ok('every entry is in memory once', ids.length === 4 && new Set(ids).size === 4, ids);
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nHISTORY-AFTER-FAILSAFE: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
