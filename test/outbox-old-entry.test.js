/* What a quick close left unsent can never stop the boot, and an edit to an old entry is not dropped.
 *
 * At boot the stored outbox (a quick close's unacknowledged entry writes) is put back by the first
 * entries snapshot. Two ways that went wrong on gh/main 747bfdfe, both judged here on the real
 * functions (subscribeEvents, hydrateFullHistory, replayOutboxEvents, lifted from app/store-firebase.js):
 *   1  a replay that throws ran before maybeBoot in the same callback, so the snapshot that should have
 *      booted the app did not, and the boot waited on the 3.5 s failsafe.
 *   2  an edit to an entry older than the four-month boot window was compared against a base that was not
 *      loaded yet (knownEvents holds the window only), skipped, and then the outbox was dropped: the
 *      edit was gone. It is now kept until the full history is in, and put back then.
 *
 *   node test/outbox-old-entry.test.js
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
const NAMES = ['stableStringify', 'evCanon', 'replayOutboxEvents', 'historyState', 'historyAgain', 'historyIncomplete', 'subscribeEvents', 'hydrateFullHistory', 'buildOutbox'];
const parts = NAMES.map((n) => [n, lift(STORE, n)]);
const missing = parts.filter((p) => !p[1]).map((p) => p[0]);
ok('app/store-firebase.js has the functions this judges', !missing.length, missing);
if (missing.length) { console.log('\nOUTBOX-OLD-ENTRY: FAIL'); process.exit(1); }
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const DAY = 86400000, NOW = Date.UTC(2026, 10, 20, 9, 0, 0);
const R1 = { type: 'feed', time: NOW - 2 * DAY, babyId: 'b1', note: '' };
const O1 = { type: 'feed', time: NOW - 200 * DAY, babyId: 'b1', note: 'first' };   // older than the window
const docs = (m) => Object.keys(m).map((id) => ({ id, data: () => Object.assign({}, m[id]) }));

function phone(outbox, opts) {
  opts = opts || {};
  const listeners = [], gets = [];
  const eventsRef = {
    get() { gets.push(1); return Promise.resolve({ forEach(fn) { docs({ r1: R1, o1: O1 }).forEach(fn); } }); },
    where() { return { onSnapshot(cb) { listeners.push(cb); return () => {}; } }; }
  };
  const ctx = {
    window: { cubbyHistoryPending: true }, console: { warn() {}, log() {} }, JSON,
    state: { events: [] }, knownEvents: {}, serverAuthor: {}, applyingRemote: false,
    gotApp: true, gotEvents: false, booted: false, boots: 0, hydratedHistory: false, hid: 'H1', hhRef: { id: 'H1' },
    histRetryT: null, retryHistoryNow: null, histTry: 0, histAt: 0, histOut: false, navigator: { onLine: true }, setTimeout, clearTimeout, CustomEvent: function () {},
    replayEv: outbox, replayHold: null, replayLater: null, unsub: [], eventsRef, pushes: 0, dropped: false,
    unackedEv: {}, blobBase: null, pushTimer: null, pushWhenHydrated: false, blobOut: 0, blobHeld: 0, leavingNow: false, eventsIn: false, Date,
    ing: () => ({ event: (d, id) => Object.assign({}, d, { id }) }), ingestId: (x) => x,
    stripMeta: (x) => x, noteServerAuthor() {}, letGoOfHeldHere() {}, rerender() {},
    scheduledPush() { ctx.pushes++; },
  };
  ctx.maybeBoot = function (force) { if (ctx.booted || !ctx.gotApp || (!ctx.gotEvents && !force)) return; ctx.booted = true; ctx.boots++; };
  // startSync's own outboxBack: the stored copy goes once everything in it is back in memory.
  ctx.outboxBack = function () { if (!ctx.replayEv && !ctx.replayHold && !ctx.replayLater) ctx.dropped = true; };
  ctx.attached = ctx.hhRef;   // startSync's own family reference: the events listener stamps the widget's liveAt against it
  if (ctx.window && !ctx.window.LL) ctx.window.LL = {};   // where that stamp lands
  vm.createContext(ctx);
  vm.runInContext(parts.map((p) => p[1]).join('\n'), ctx);
  if (opts.throwing) ctx.replayOutboxEvents = function () { throw new TypeError('a stored outbox nobody expected'); };
  ctx.subscribeEvents(eventsRef.where(), false);
  const fire = () => { try { listeners[0]({ metadata: { hasPendingWrites: false }, docChanges: () => docs({ r1: R1 }).map((d) => ({ type: 'added', doc: d })) }); return null; } catch (e) { return e.message; } };
  return { ctx, fire, gets };
}

(async () => {
  console.log('1. a replay that throws cannot stop the boot');
  {
    const P = phone({ r1: { baseSer: null, evData: Object.assign({ id: 'r1' }, R1) } }, { throwing: true });
    const threw = P.fire(); await settle();
    ok('the first entries snapshot still boots the app', P.ctx.booted === true, { booted: P.ctx.booted, threw });
    ok('and still reads the full history', P.gets.length === 1, P.gets.length);
  }
  console.log('2. an edit to an entry older than four months survives the boot');
  {
    const P = phone(null);
    // The base the way noteEvWrite records it: the server's version, through the real evCanon.
    const baseSer = P.ctx.evCanon(JSON.stringify(Object.assign({}, O1, { id: 'o1' })));
    P.ctx.replayEv = { o1: { baseSer, evData: Object.assign({}, O1, { id: 'o1', note: 'second, saved just before she closed the app' }) } };
    P.fire();
    ok('the outbox is not dropped before the old entries are known', P.ctx.dropped === false, { dropped: P.ctx.dropped });
    await settle();
    const o1 = P.ctx.state.events.find((e) => e.id === 'o1');
    ok('once the full history is in, her edit is what the app holds', !!o1 && /^second/.test(o1.note), o1);
    ok('and it is sent again', P.ctx.pushes >= 1, P.ctx.pushes);
    ok('and only then is the stored copy let go', P.ctx.dropped === true, P.ctx.dropped);
    ok('nothing is left waiting', P.ctx.replayLater === null, P.ctx.replayLater);
  }
  console.log('2b. the page is hidden before the full history is in (review, 4 Dec)');
  {
    // visibilitychange -> saveOutbox -> buildOutbox rewrites the stored copy. Waiting for the old entries,
    // her edit lives only in replayLater; a stored copy built without it would lose it at the next close.
    const P = phone(null);
    const baseSer = P.ctx.evCanon(JSON.stringify(Object.assign({}, O1, { id: 'o1' })));
    P.ctx.replayEv = { o1: { baseSer, evData: Object.assign({}, O1, { id: 'o1', note: 'second' }) } };
    P.fire();                                                   // no settle: the full history has not come
    const ob = P.ctx.buildOutbox();
    ok('(staged) her edit is waiting for the full history', !!P.ctx.replayLater && !!P.ctx.replayLater.o1, P.ctx.replayLater);
    ok('the stored copy written now still carries it', !!ob && !!ob.events.o1 && /^second/.test(ob.events.o1.evData.note), ob);
  }
  console.log('3. a recent entry is put back by the first snapshot, as before');
  {
    const P = phone(null);
    P.ctx.knownEvents = {};
    P.ctx.replayEv = { n1: { baseSer: null, evData: { id: 'n1', type: 'nappy', time: NOW - 60000, babyId: 'b1' } } };
    P.fire(); await settle();
    ok('the new entry is in memory and sent', P.ctx.state.events.some((e) => e.id === 'n1') && P.ctx.pushes >= 1, { pushes: P.ctx.pushes });
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nOUTBOX-OLD-ENTRY: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
