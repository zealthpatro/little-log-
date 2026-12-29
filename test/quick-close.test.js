/* A quick close keeps what she just logged, judged on the REAL functions (chaos CH-bd7f70).
 *
 * test/quick-close-emulator.test.js proves it end to end (a reload 40 ms after an entry, a phone that
 * ends the app 100 ms after she switches away), but the emulator tier is not run by the pre-push hook.
 * This is the tree-tier half. It lifts the functions out of app/store-firebase.js by name (no mirror that
 * can drift), runs them in a sandbox with Firestore stubbed, and checks:
 *   1  the wiring: pagehide (before Firestore's own handler) and visibilitychange send the waiting push
 *      and store the outbox; visible again leaves in it only an area still owed; the boot reads it back; sign-out clears it
 *   2  a page torn down inside the 350 ms debounce: the real pushNow issues the entry writes, asks the server before a
 *      changed area goes out, AND the outbox holds every entry write not yet acknowledged and every blob key not landed
 *   3  the next boot puts back only what has not moved: never a write Firestore kept, never a change
 *      made elsewhere since; an edit and a delete that never landed are put back
 *   4  a second write of one entry takes the acknowledged first as its base; visible again clears it
 *   4b a correction to an entry the server has not answered yet is put back over her own first save, which the
 *      phone kept, and never over anyone else's change (T120)
 *   5  the outbox empties as the writes land (2b), and nothing is stored when nothing is owed
 *
 *   node test/quick-close.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

const STORE = fs.readFileSync(path.join(__dirname, '..', 'app', 'store-firebase.js'), 'utf8');
// The whole `function name(...) {...}` declaration, by brace matching (the result is compiled, so a bad
// cut fails loudly).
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
const NAMES = ['stableStringify', 'sharedSettings', 'appBlobFromState', 'stripMeta', 'authorToWrite', 'hhSig', 'holdPendingBlobEdits', 'pushNow', 'saveFailed',
  'evCanon', 'noteEvWrite', 'settleEvWrite', 'outboxKey', 'buildOutbox', 'holder', 'saveOutbox', 'noteOwed', 'dropOutbox', 'outboxPlaces', 'parseOutbox', 'scheduledPush', 'claimOutbox', 'claimAgain', 'letGoPlace', 'takeOnce', 'lookAgain', 'watchOutbox', 'takeUpOutbox', 'mergeBlobValue', 'mergeIdList', 'idListOf', 'plainObj', 'ser3', 'reapplyPendingBlobEdits',
  'replayOutboxEvents', 'flushPendingPush', 'flushOnPageHide', 'timerMoves', 'timerPaths', 'timersLanded', 'plainCopy'];
const parts = NAMES.map((n) => [n, lift(STORE, n)]);
const missing = parts.filter((p) => !p[1]).map((p) => p[0]);
ok('app/store-firebase.js has every function this judges', !missing.length, missing);
if (missing.length) { console.log('\n' + pass + ' passed, ' + fail + ' failed\nQUICK-CLOSE: FAIL'); process.exit(1); }
const SRC = parts.map((p) => p[1]).join('\n');
const clone = (x) => JSON.parse(JSON.stringify(x));
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

/* A phone: the real functions, with the household doc, the entries collection, localStorage, the
   clock and the page events stubbed. Every write stays pending until the test lets it land. */
function phone(opts) {
  opts = opts || {};
  const writes = [], store = new Map(opts.storage || []), listeners = [];
  const pending = (rec) => new Promise((res, rej) => { rec.land = res; rec.refuse = rej; writes.push(rec); });
  const ctx = {
    state: clone(opts.state || { events: [], meds: [], babies: [], settings: {} }),
    knownEvents: clone(opts.knownEvents || {}), serverAuthor: {}, unackedEv: {}, blobOut: 0, outboxSaved: false, replayEv: null, replayHold: null, replayLater: null,
    // This tab has the first place; asking the server is stubbed: `asked` counts, and answer() is its answer with nothing new in it.
    blobHeld: 0, askTurn: 0, asking: false, askFails: 0, askTimer: null, leavingNow: false, outboxAt: '', letGoOutbox: null, outboxFrom: 'me', placeGone: false, takenFrom: {}, lastLooks: {}, outboxWatch: {}, asked: 0, askFamily() { ctx.asked++; }, deletingHere: () => false,
    savePrefs() {}, pregArchiveLoaded: false, applyingRemote: false, syncUid: 'olive', eventsIn: true, booted: true, rerender() {},
    blobBase: opts.blobBase === undefined ? null : clone(opts.blobBase),
    pushTimer: null, pushWhenHydrated: false, hhHydrated: opts.hydrated !== false, lastHhSig: null, pregOwner: null,
    auth: { currentUser: { uid: 'olive' } }, signedInAs: opts.first ? '' : 'olive',
    window: { LL: { role: 'owner', members: { olive: 'owner' }, memberInfo: {}, serverTimestamp: () => 'TS' }, toast() {} },
    navigator: { onLine: true },
    // update(object) as before, or update(name or path, value, ...): a path is kept as its parts, so a dot in one of them cannot hide.
    hhRef: { id: 'h1', update: (...a) => pending(a.length === 1 ? { kind: 'blob', upd: a[0] } : { kind: 'blob', upd: Object.fromEntries(a.map((x, i) => [x, a[i + 1]]).filter((x, i) => i % 2 === 0 && typeof x[0] === 'string')), paths: a.map((x, i) => [x, a[i + 1]]).filter((x, i) => i % 2 === 0 && typeof x[0] !== 'string').map((x) => [x[0].parts, x[1]]) }) },
    firebase: { firestore: { FieldPath: function (...parts) { this.parts = parts; }, FieldValue: { delete: () => 'DELETE' } } }, hhAppSer: opts.app ? JSON.stringify(opts.app) : null,
    eventsRef: { doc: (id) => ({ set: (d) => pending({ kind: 'set', id, d }), delete: () => pending({ kind: 'delete', id }) }) },
    docKey: (id) => String(id),
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { if (opts.full) throw new Error('QuotaExceededError'); store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); },
      key: (i) => [...store.keys()][i], get length() { return store.size; },
    },
    ensureMaternalListeners() {}, syncPregJourney: () => Promise.resolve(), syncMaternal: () => Promise.resolve(), syncPregArchive: () => Promise.resolve(),
    setTimeout: () => 99, clearTimeout() {}, console: { warn() {}, log() {} }, Promise, JSON, Object, Date, Math, String,
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  const win = { addEventListener: (t, fn, cap) => listeners.push({ on: 'window', t, fn, cap: cap === true || !!(cap && cap.capture) }) };
  const doc = { visibilityState: 'visible', addEventListener: (t, fn, cap) => listeners.push({ on: 'document', t, fn, cap: cap === true || !!(cap && cap.capture) }) };
  ctx.flushOnPageHide(win, doc);
  const fire = (on, t) => listeners.filter((l) => l.on === on && l.t === t).forEach((l) => l.fn({ type: t }));
  return {
    ctx, writes, store, listeners, doc,
    pagehide: () => fire('window', 'pagehide'),
    hide: () => { doc.visibilityState = 'hidden'; fire('document', 'visibilitychange'); },
    pageshow: (persisted) => listeners.filter((l) => l.on === 'window' && l.t === 'pageshow').forEach((l) => l.fn({ type: 'pageshow', persisted })),
    locks: (taken) => { ctx.navigator.locks = { request: (k, o, fn) => Promise.resolve().then(() => fn(taken[k] ? null : { name: k })) }; },
    show: () => { doc.visibilityState = 'visible'; fire('document', 'visibilitychange'); },
    answer: () => { const b = ctx.appBlobFromState(), go = {}; Object.keys(b).forEach((k) => { go[k] = ctx.stableStringify(b[k]); }); ctx.pushNow(go); },
    outbox: () => { const v = store.get('cubby-outbox:olive:h1'); return v ? JSON.parse(v) : null; },
  };
}
const S = (x) => JSON.stringify(x);
const MED = { id: 'mA', name: 'Calpol', dose: '2.5', unit: 'ml', babyId: 'bpip' };
const OLD = { id: 'e0', type: 'feed', time: 1000, amount: 60 };
const base = (p) => { const b = {}; const a = p.ctx.appBlobFromState(); Object.keys(a).forEach((k) => { b[k] = p.ctx.stableStringify(a[k]); }); return b; };

(async () => {
console.log('\n1. the wiring');
{
  const p = phone();
  const ph = p.listeners.filter((l) => l.on === 'window' && l.t === 'pagehide');
  let freed = 0; const frees = (x) => { freed = 0; x.ctx.letGoOutbox = () => { freed++; }; }; frees(p); p.ctx.pushTimer = 7; p.pagehide();
  ok('pagehide sends the waiting push, and keeps this tab\'s place while the page has yet to hear that it is hidden', ph.length === 1 && p.ctx.pushTimer === null && freed === 0, { n: ph.length, timer: p.ctx.pushTimer, freed });
  const saves = []; const was = p.ctx.localStorage.setItem, gone = p.ctx.localStorage.removeItem; p.ctx.localStorage.setItem = (k, v) => { saves.push(freed); was(k, v); }; p.ctx.localStorage.removeItem = (k) => { saves.push(freed); gone(k); };
  p.hide(); ok('then hidden: it saves once more, and only then is its place free', saves.length === 1 && saves[0] === 0 && freed === 1, { saves, freed });
  p.ctx.saveOutbox(); p.hide(); ok('and after that it writes nothing there', saves.length === 1 && freed === 1, { saves, freed });
  const h = phone(); frees(h); h.doc.visibilityState = 'hidden'; h.pagehide(); ok('a page that was hidden already hears only pagehide: its place is free at once', freed === 1, freed);
  const a = phone(); frees(a); a.hide(); a.show(); a.hide(); ok('one that is only hidden keeps it', freed === 0, freed);
  ok('in the capture phase, so it runs before Firestore\'s own pagehide handler queues its shutdown', ph.length === 1 && ph[0].cap, ph.map((l) => l.cap));
  ok('visibilitychange is listened to as well', p.listeners.some((l) => l.on === 'document' && l.t === 'visibilitychange'));
  ok('and the page is wired at load: flushOnPageHide(window, document)', /\n\s*flushOnPageHide\(window, document\);/.test(STORE));
  const ss = lift(STORE, 'startSync') || '';
  ok('the boot takes up the outbox for this person and household', /claimOutbox\(outboxKey\(user\.uid, hid\), function \(ob\) \{ outbox = ob; takeUpOutbox\(ob\);/.test(ss));
  ok('the first entries snapshot puts the entries back', /replayOutboxEvents\(/.test(ss));
  const hold = ss.indexOf('holdPendingBlobEdits()'), merged = ss.indexOf('replayHold', hold), apply = ss.indexOf('applyAppBlob(d.app)', hold);
  ok('the first household snapshot holds the blob edits BEFORE the server\'s copy is applied, like any pending edit', hold > 0 && merged > hold && merged < apply, { hold, merged, apply });
  const pn = lift(STORE, 'pushNow');
  ok('pushNow notes each entry write before issuing it and settles it when the server answers', /noteEvWrite\(id, knownEvents\[id\]\)[\s\S]*?settleEvWrite\(id, n, ser\)/.test(pn) && /noteEvWrite\(id, oldSer\)[\s\S]*?settleEvWrite\(id, n, undefined\)/.test(pn));
  /* T101: only the LEAVING account's outbox; on a switch currentUser is already the arriving one. */
  ok('sign-out clears it (teardown), the leaving account\'s only', /auth\.currentUser\.uid === leftUid\) dropOutbox\(leftUid, hhRef\.id, outboxAt\)/.test(lift(STORE, 'teardown') || ''));
}

{
  const ev = { id: 'eA', type: 'diaper', kind: 'wet', time: 5000, authorId: 'olive' }, st = { events: [ev], meds: [], babies: [], settings: {} };
  // The page has not been told of a sign-in yet, and there was nobody before her: whoever is signed in is whose page it is.
  const p = phone({ state: st, first: true }); p.ctx.pushTimer = 7; p.pagehide();
  ok('the first sign-in on a page: her entry goes out, and is kept under her own name', p.writes.some((w) => w.id === 'eA') && !!(p.outbox() || { events: {} }).events.eA, { writes: p.writes.length, keys: [...p.store.keys()] });
  const q = phone({ state: st }); q.ctx.pushTimer = 7; q.ctx.auth.currentUser = { uid: 'bea' }; q.pagehide();
  ok('another account over hers, the page not told yet: nothing goes out, and the entry is kept under her name only', !q.writes.length && q.ctx.pushTimer === 7 && !!(q.outbox() || { events: {} }).events.eA && [...q.store.keys()].every((k) => /olive/.test(k)), { writes: q.writes.length, keys: [...q.store.keys()] });
}

console.log('\n2. she logs an entry and adds a medicine, and the page is torn down before the push');
let saved;
{
  const p = phone({ state: { events: [clone(OLD)], meds: [], babies: [], settings: {} }, knownEvents: { e0: S(OLD) } });
  p.ctx.blobBase = base(p);
  const ev = { id: 'eA', type: 'diaper', kind: 'wet', time: 5000, authorId: 'olive' };
  p.ctx.state.events.push(ev); p.ctx.state.meds.push(clone(MED));
  p.ctx.pushTimer = 7; // persist() armed the 350 ms push
  const held = p.ctx.holdPendingBlobEdits(); // what a snapshot would hold right now
  p.pagehide();
  ok('the waiting push goes now: the entry write is issued', p.writes.some((w) => w.kind === 'set' && w.id === 'eA'), p.writes.map((w) => w.kind + ':' + (w.id || '')));
  ok('the medicine does not go out unasked: the server is asked first', !p.writes.some((w) => w.kind === 'blob') && p.ctx.asked > 0, { asked: p.ctx.asked, writes: p.writes.map((w) => w.kind) });
  ok('and the timer is spent', p.ctx.pushTimer === null);
  saved = p.outbox();
  ok('an outbox is stored, for this person and this household', !!saved && saved.v === 1, [...p.store.keys()]);
  ok('it holds the entry, as it was never on the server (base null)', !!saved && saved.events.eA && saved.events.eA.baseSer === null && saved.events.eA.evData.kind === 'wet', saved && saved.events);
  ok('and not the entry the server already holds', !!saved && !('e0' in saved.events), saved && Object.keys(saved.events));
  ok('it holds the medicine exactly as a snapshot would hold it (base, local, blobValue)', !!saved && !!held && S(saved.blob.meds) === S(clone(held.meds)), { saved: saved && saved.blob, held });
  ok('and no blob key nobody changed', !!saved && S(Object.keys(saved.blob)) === '["meds"]', saved && Object.keys(saved.blob));

  console.log('\n2b. it empties as the writes land');
  const land = (w) => { if (w) w.land(); };
  land(p.writes.find((w) => w.kind === 'set' && w.id === 'eA')); await settle();
  ok('the entry is acknowledged: it leaves the outbox, the medicine stays', !!p.outbox() && !p.outbox().events.eA && !!p.outbox().blob.meds, p.outbox());
  p.answer();
  ok('the answer is there: the medicine goes out in that same turn', p.writes.some((w) => w.kind === 'blob' && S((w.upd['app.meds'] || []).map((m) => m.id)) === '["mA"]'));
  ok('and stays in the outbox until it has landed', !!p.outbox() && !!p.outbox().blob.meds, p.outbox());
  land(p.writes.find((w) => w.kind === 'blob')); await settle();
  ok('the medicine lands too: nothing is stored any more', p.outbox() === null, p.outbox());
}

console.log('\n3. the next boot puts back only what has not moved');
{
  if (!saved || !saved.events || !saved.events.eA) saved = { events: { eA: { baseSer: null, evData: { id: 'eA', kind: 'wet' } } }, blob: {} }; // judged anyway, on what section 2 should have stored
  const boot = (knownEvents, events) => { const p = phone({ knownEvents, state: { events: clone(events || []), meds: [], babies: [], settings: {} } }); return p; };
  let p = boot({}, []);
  ok('the entry the server never got (and this phone\'s cache does not hold) is put back', p.ctx.replayOutboxEvents(clone(saved.events)) === 1 && p.ctx.state.events.some((e) => e.id === 'eA' && e.kind === 'wet'), p.ctx.state.events);
  const ours = saved.events.eA.evData;
  p = boot({ eA: S(ours) }, [ours]);
  ok('a write Firestore did keep (the cache shows it) is not put back a second time', p.ctx.replayOutboxEvents(clone(saved.events)) === 0 && p.ctx.state.events.length === 1);
  const theirs = Object.assign({}, ours, { kind: 'dirty', notes: 'Nina' });
  p = boot({ eA: S(theirs) }, [theirs]);
  ok('a version written elsewhere since is not overwritten', p.ctx.replayOutboxEvents(clone(saved.events)) === 0 && p.ctx.state.events[0].notes === 'Nina', p.ctx.state.events);
  // An edit (moved to recently deleted) and a hard delete, both torn down before the push.
  const q = phone({ state: { events: [clone(OLD), { id: 'e1', type: 'feed', time: 2000 }], meds: [], babies: [], settings: {} }, knownEvents: { e0: S(OLD), e1: S({ id: 'e1', type: 'feed', time: 2000 }) } });
  q.ctx.blobBase = base(q);
  q.ctx.state.events[0].deleted = true;
  q.ctx.state.events = q.ctx.state.events.filter((e) => e.id !== 'e1');
  q.ctx.pushTimer = 7; q.pagehide();
  const ob = q.outbox();
  ok('(the edit and the delete are both in the outbox, each with the server\'s version as its base)', !!ob && !!ob.events.e0 && ob.events.e0.evData.deleted === true && !!ob.events.e1 && ob.events.e1.evData === null && !!ob.events.e1.baseSer, ob && ob.events);
  const obX = (ob && ob.events && ob.events.e0 && ob.events.e1) ? ob : { events: { // judged anyway, on what should have been stored
    e0: { baseSer: q.ctx.stableStringify(OLD), evData: Object.assign(clone(OLD), { deleted: true }) }, e1: { baseSer: q.ctx.stableStringify({ id: 'e1', type: 'feed', time: 2000 }), evData: null } } };
  p = boot({ e0: S(OLD), e1: S({ id: 'e1', type: 'feed', time: 2000 }) }, [clone(OLD), { id: 'e1', type: 'feed', time: 2000 }]);
  ok('the edit whose copy here still equals its base is put back', p.ctx.replayOutboxEvents(clone(obX.events)) === 2 && p.ctx.state.events.find((e) => e.id === 'e0').deleted === true);
  ok('and the delete that never landed is put back', !p.ctx.state.events.some((e) => e.id === 'e1'), p.ctx.state.events);
  const edited = Object.assign({}, OLD, { amount: 90 });
  p = boot({ e0: S(edited) }, [edited]);
  ok('an entry another phone edited since is left as it is', p.ctx.replayOutboxEvents({ e0: obX.events.e0 }) === 0 && !p.ctx.state.events[0].deleted && p.ctx.state.events[0].amount === 90, p.ctx.state.events);
  ok('a stored outbox of another shape is ignored', phone({ storage: [['cubby-outbox:olive:h1', '{"v":9}']] }).ctx.parseOutbox('cubby-outbox:olive:h1') === null);
  // Read at boot, then hidden again before its first snapshot came: what was read is not lost.
  p = phone({ knownEvents: {} });
  p.ctx.blobBase = base(p);
  p.ctx.replayEv = clone(saved.events); p.ctx.replayHold = { meds: { base: '[]', local: [clone(MED)], blobValue: [clone(MED)] } };
  p.hide();
  const carried = p.outbox();
  ok('an outbox read at boot and not put back yet is carried over if she switches away again first', !!carried && !!carried.events.eA && !!carried.blob.meds, carried);
}

console.log('\n4. a second write of the same entry, and visible again');
{
  const p = phone({ state: { events: [clone(OLD)], meds: [], babies: [], settings: {} }, knownEvents: { e0: S(OLD) } });
  p.ctx.blobBase = base(p);
  p.ctx.state.events[0].amount = 70; p.ctx.pushTimer = 7; p.hide();
  ok('(she switches away: the waiting push goes now)', p.writes.filter((w) => w.kind === 'set').length === 1 && !!p.outbox());
  p.show();
  ok('visible again: the outbox goes, the page is the record', p.outbox() === null && p.ctx.outboxSaved === false);
  p.ctx.state.events[0].amount = 80; p.ctx.pushTimer = 7; p.pagehide();
  ok('(a second edit of it goes out while the first is still unacknowledged; its base is still the server\'s first version)', p.writes.filter((w) => w.kind === 'set').length === 2 && !!p.outbox() && p.outbox().events.e0.baseSer === p.ctx.stableStringify(OLD), p.outbox());
  const first = p.writes.filter((w) => w.kind === 'set')[0]; if (first) first.land(); await settle();
  const b = p.outbox() && p.outbox().events.e0 && p.outbox().events.e0.baseSer;
  ok('once the first is acknowledged, the server holds 70, and that is the second write\'s base', !!b && JSON.parse(b).amount === 70, b);
}

console.log('\n4b. she corrects an entry the server has not answered yet, and the page is torn down (T120)');
{
  // She saves each version in turn, none answered, and the page goes away: what the outbox then holds. `back` is the next boot, with `here` as the copy the phone kept.
  const leave = async (server, edits, before) => {
    const p = phone({ state: { events: server ? [clone(server)] : [], meds: [], babies: [], settings: {} }, knownEvents: server ? { eC: S(server) } : {} });
    p.ctx.blobBase = base(p);
    for (const v of edits) {
      p.ctx.state.events = v ? [clone(v)] : [];
      p.ctx.pushNow(); if (before) await before(p);
    }
    p.pagehide();
    return p.outbox();
  };
  const back = (ob, here) => { const p = phone({ knownEvents: here ? { eC: S(here) } : {}, state: { events: here ? [clone(here)] : [], meds: [], babies: [], settings: {} } });
    p.ctx.replayOutboxEvents(clone((ob && ob.events) || {})); return p.ctx.state.events.find((e) => e.id === 'eC') || null; };
  const V = (n, x) => Object.assign({ id: 'eC', type: 'feed', time: 5000, amount: n }, x || {});
  const amt = (e) => (e ? e.amount : null);

  const ob = await leave(null, [V(90), V(120)]);
  ok('the phone kept her first save (90): the correction (120) is put back over it', amt(back(ob, V(90))) === 120, back(ob, V(90)));
  ok('it kept neither: the correction is put back', amt(back(ob, null)) === 120, back(ob, null));
  ok('it kept both: nothing to put back', amt(back(ob, V(120))) === 120, back(ob, V(120)));
  ok('someone else\'s change has arrived (150): it stays', amt(back(ob, V(150, { notes: 'her partner' }))) === 150, back(ob, V(150, { notes: 'her partner' })));
  const three = await leave(V(60), [V(90), V(110), V(120)]);
  ok('three saves of an entry the server had as 60: put back over 60, 90 or 110, whichever the phone kept', [60, 90, 110].every((n) => amt(back(three, V(n))) === 120), [60, 90, 110].map((n) => amt(back(three, V(n)))));
  ok('and not over someone else\'s 150', amt(back(three, V(150))) === 150, back(three, V(150)));
  const gone = await leave(null, [V(90), null]);
  ok('logged, then removed for good: it does not come back', !!gone && !!gone.events.eC && back(gone, V(90)) === null, { gone: gone && gone.events, back: back(gone, V(90)) });
  // A refused save is sent again (pushNow forgets it had been sent). That is no version of hers for "not there" to match.
  const again = await leave(V(60), [V(90), V(120)], async (p) => { p.writes.filter((w) => w.kind === 'set').forEach((w) => w.refuse({ code: 'unavailable' })); await settle(); });
  ok('(a refused save, sent again: the outbox still holds it, on the server\'s 60)', !!again && !!again.events.eC && JSON.parse(again.events.eC.baseSer).amount === 60, again && again.events);
  ok('an entry someone else has removed meanwhile is not brought back by it', back(again, null) === null, back(again, null));
  // Many quick edits of one long note, none answered: the outbox lives in localStorage, and must not grow with each.
  const many = []; for (let i = 0; i < 60; i++) many.push(V(i, { notes: 'n'.repeat(2000) + i }));
  const long = await leave(null, many);
  ok('sixty unanswered edits of one long note keep the outbox small', !!long && S(long).length < 20000, long && S(long).length);
  ok('and the last is still put back over the one before it', amt(back(long, many[58])) === 59, amt(back(long, many[58])));
}

console.log('\n4c. a changed area is on the phone from the tap on, and until the server has it');
{
  const p = phone(); p.ctx.blobBase = base(p);
  p.ctx.state.meds.push(clone(MED)); p.ctx.scheduledPush();
  ok('from the tap on, before anything is sent', !!p.outbox() && !!p.outbox().blob.meds && !p.writes.length, p.outbox());
  p.ctx.pushNow(); p.hide(); p.show();
  ok('she switches away and back, and it is still owed: it stays', !!p.outbox() && !!p.outbox().blob.meds, p.outbox());
  p.ctx.state.meds.push(Object.assign(clone(MED), { id: 'mB' })); const n = p.ctx.asked, go = {}; // the answer covers what was asked, not a medicine added since
  go.meds = p.ctx.stableStringify([MED]); p.ctx.pushNow(go);
  ok('changed again while the server was asked: that answer sends nothing, and it is asked again', !p.writes.length && p.ctx.asked === n + 1 && p.outbox().blob.meds.local.length === 2, { writes: p.writes.length, asked: p.ctx.asked - n });
  p.ctx.pushNow(true);
  ok('a sign-out hands over everything at once', p.writes.length === 1 && p.writes[0].upd['app.meds'].length === 2 && p.ctx.blobHeld === 0);
  const f = phone({ full: true }); f.ctx.blobBase = base(f); f.ctx.state.meds.push(clone(MED)); f.ctx.scheduledPush(); f.ctx.pushNow();
  ok('a phone with no room for a copy hands over at once and does not wait', f.writes.length === 1 && !!f.writes[0].upd['app.meds'] && f.ctx.asked === 0, { writes: f.writes.length, asked: f.ctx.asked });
  const t = phone({ storage: [['cubby-outbox:olive:h1', '{"v":1}'], ['cubby-outbox:olive:h1:2', '{"v":1}'], ['cubby-outbox:olive:h10', '{"v":1}'], ['cubby-outbox:nina:h1', '{"v":1}']] });
  t.ctx.dropOutbox('olive', 'h1', '');
  ok('at sign-out this tab\'s place goes; another open tab\'s, another family\'s and another person\'s stay', S([...t.store.keys()]) === '["cubby-outbox:olive:h1:2","cubby-outbox:olive:h10","cubby-outbox:nina:h1"]', [...t.store.keys()]);
}

console.log('\n4e. a running nap or feed goes out at once, by its own path');
{
  const kid = (id) => ({ id, name: id }), APP = { babies: [kid('ada'), kid('r.b')], timers: {} };
  const fresh = (app, timers, online) => { const p = phone({ app, state: { events: [], meds: [], babies: clone(app.babies), settings: {}, timers: clone(app.timers) } }); p.ctx.blobBase = base(p); p.ctx.navigator.onLine = online !== false; Object.assign(p.ctx.state.timers, timers); return p; };
  const P = (w) => (w ? S(w.paths) : null), areas = (w) => Object.keys(w.upd).filter((k) => k !== 'updatedAt').join();
  let p = fresh(APP, { ada: { sleep: { start: 5 } } }); p.ctx.scheduledPush(); ok('it is on this phone from the tap on', !!p.outbox() && !!p.outbox().blob.timers); p.ctx.pushNow();
  ok('a nap: its own path and nothing else of the family\'s, unasked', p.writes.length === 1 && P(p.writes[0]) === S([[['app', 'timers', 'ada', 'sleep'], { start: 5 }]]) && !areas(p.writes[0]) && p.ctx.asked === 0 && p.ctx.blobOut === 1, p.writes[0]);
  ok('still on this phone while it is on its way', !!p.outbox() && !!p.outbox().blob.timers); p.writes[0].land(); await settle(); ok('and no longer once it has landed', !p.outbox() && p.ctx.blobOut === 0);
  delete p.ctx.state.timers.ada.sleep; p.ctx.pushNow(); ok('stopped: that path is deleted', p.writes.length === 2 && P(p.writes[1]) === S([[['app', 'timers', 'ada', 'sleep'], 'DELETE']]), p.writes[1]); p.writes[1].land(); await settle();
  p.ctx.state.timers.ada.feed = { start: 9, side: 'left' }; p.ctx.pushNow(); ok('and the next one goes by path again', p.writes.length === 3 && P(p.writes[2]) === S([[['app', 'timers', 'ada', 'feed'], { start: 9, side: 'left' }]]), p.writes[2]);
  p = fresh(APP, { 'r.b': { sleep: { start: 5 } } }); p.ctx.pushNow(); ok('a dot in a child\'s id stays inside the one part it belongs to', p.writes.length === 1 && P(p.writes[0]) === S([[['app', 'timers', 'r.b', 'sleep'], { start: 5 }]]), p.writes[0]);
  p = fresh(APP, { ada: {}, 'r.b': {} }); p.ctx.pushNow(); ok('the empty entries drawing the screen leaves are not sent and not asked about', !p.writes.length && p.ctx.asked === 0);
  // Two changes in the same area, and only one of them may go: the other is still owed, whatever becomes of the first.
  for (const [what, end] of [['lands', 'land'], ['is refused', 'refuse']]) {
    p = fresh(APP, { ada: { sleep: { start: 5 } }, neu: { sleep: { start: 6 } } }); p.ctx.state.babies.push(kid('neu')); p.ctx.scheduledPush(); p.ctx.pushNow();
    ok('a child added a moment ago: her nap waits with her, the other\'s goes', p.writes.length === 1 && P(p.writes[0]) === S([[['app', 'timers', 'ada', 'sleep'], { start: 5 }]]) && !areas(p.writes[0]) && p.ctx.asked === 1 && p.ctx.blobHeld > 0, p.writes[0]);
    p.writes[0][end](end === 'refuse' ? { code: 'permission-denied' } : undefined); await settle();
    ok('it ' + what + ': of the server\'s copy only that nap has moved, if it landed', p.ctx.blobBase.timers === (end === 'land' ? S({ ada: { sleep: { start: 5 } } }) : S({})), p.ctx.blobBase.timers); const left = p.outbox(); ok('and hers is still on this phone', !!left && left.blob.timers.local.neu.sleep.start === 6 && !!left.blob.babies, left);
    if (end === 'land') { p.answer(); ok('answered: the child and her nap leave together', p.writes.length === 2 && areas(p.writes[1]) === 'app.babies' && P(p.writes[1]) === S([[['app', 'timers', 'neu', 'sleep'], { start: 6 }]]), p.writes[1]); }
  }
  p = fresh(APP, { ada: { sleep: { start: 5 } } }, false); p.ctx.scheduledPush(); p.ctx.pushNow(); ok('known to be offline: it waits on this phone and is asked about', !p.writes.length && p.ctx.asked === 1 && !!p.outbox().blob.timers); p.answer(); ok('and leaves by its path once there is an answer', p.writes.length === 1 && P(p.writes[0]) === S([[['app', 'timers', 'ada', 'sleep'], { start: 5 }]]) && !areas(p.writes[0]), p.writes[0]);
  p = fresh(APP, { gone: { sleep: { start: 5 } } }); p.ctx.pushNow(); ok('a child nobody has any more gets no nap', !p.writes.length && p.ctx.asked === 0, p.writes);
  p = fresh(APP, { ada: { sleep: { start: 5 } } }); p.ctx.state.babies = [kid('r.b')]; p.ctx.blobBase.babies = S(p.ctx.state.babies); p.ctx.pushNow(); ok('nor one the last answer said is gone, while the listener has not said so yet', !p.writes.length && p.ctx.asked === 0, p.writes);
  p = fresh({ babies: APP.babies, timers: { ada: { sleep: { start: 5 } } } }, {}); p.ctx.state.babies = [kid('r.b')]; p.ctx.blobBase.babies = S(p.ctx.state.babies); delete p.ctx.state.timers.ada; p.ctx.pushNow(); ok('but a running one that went with its child is taken away', p.writes.length === 1 && P(p.writes[0]) === S([[['app', 'timers', 'ada', 'sleep'], 'DELETE']]), p.writes[0]);
  p = fresh({ babies: [kid('a b')], timers: {} }, { xhash: { sleep: { start: 5 } } }); p.ctx.state.babies = [kid('xhash')]; p.ctx.blobBase.babies = S(p.ctx.state.babies); p.ctx.pushNow(); ok('an id made safe on the way in: the server knows the child by another, so it is asked about', !p.writes.length && p.ctx.asked === 1); p.answer(); ok('and the whole area goes', p.writes.length === 1 && areas(p.writes[0]) === 'app.timers' && !p.writes[0].paths, p.writes[0]);
  p = fresh({ babies: [kid('ada')], timers: { sleep: { start: 1 } } }, { ada: { sleep: { start: 1 } } }); delete p.ctx.state.timers.sleep; p.ctx.pushNow(); ok('the older shape without a child: asked about, whole', !p.writes.length && p.ctx.asked === 1);
  p = fresh(APP, { ada: { sleep: { start: 5 } } }); p.ctx.pushNow(); p.ctx.blobBase.timers = S({ ada: { sleep: { start: 7 } } }); p.ctx.state.timers.ada.sleep = { start: 7 }; p.writes[0].land(); await settle(); ok('she has moved it since: landing does not put the older one back into the server\'s copy', p.ctx.blobBase.timers === S({ ada: { sleep: { start: 7 } } }), p.ctx.blobBase.timers);
}

console.log('\n4f. a family that holds nothing yet, asked about: what this phone has is not taken for the server\'s');
{
  const p = phone({ state: { events: [], meds: [], babies: [], settings: { unit: 'oz' }, timers: {} } }), ctx = p.ctx;
  Object.assign(ctx, { hhSeen: 1, askTimer: null, blobHeld: 1, hhOwnPending: false, hhFromCache: false, hhAppSer: 'null', legacyBlobPreg: null, legacyBlobPresent: [], LEGACY_BLOB_KEYS: [], ing: () => ({ blob: (a) => a }), normalizeLoadedState() {}, settleActiveBaby() {}, Error,
    db: { runTransaction: (fn) => Promise.resolve().then(() => fn({ get: () => Promise.resolve({ exists: true, data: () => ({ members: {} }) }) })) } });
  vm.runInContext(['askFamily', 'askLater', 'takeAnswer', 'snapshotBlobBase', 'applyAppBlob'].map((n) => lift(STORE, n)).join('\n'), ctx); ctx.blobBase = ctx.snapshotBlobBase();
  ctx.state.babies.push({ id: 'pip', name: 'Pip' }); ctx.askFamily(); await settle();
  ok('the child goes out', p.writes.length === 1 && !!p.writes[0].upd['app.babies'], p.writes[0]); ok('and she still measures in ounces', ctx.state.settings.unit === 'oz', ctx.state.settings);
}

console.log('\n4d. the page comes back: from a freeze, and from the browser\'s own keeping');
{
  const p = phone(); p.ctx.blobBase = base(p); p.ctx.state.meds.push(clone(MED)); p.ctx.scheduledPush(); p.hide();
  p.ctx.asking = true; const turn = p.ctx.askTurn, n = p.ctx.asked; p.show();
  ok('an ask from before she left is not waited for: that one no longer counts, and a new one goes', p.ctx.asking === false && p.ctx.askTurn === turn + 1 && p.ctx.asked === n + 1, { asking: p.ctx.asking, turn: p.ctx.askTurn - turn, asked: p.ctx.asked - n });
  // Kept by the browser: her place went to another tab at pagehide, which holds it now, and at the next free one a closed tab's medicine lies.
  p.pagehide(); const other = { v: 1, at: 1, events: {}, blob: { meds: { base: '[]', local: [Object.assign(clone(MED), { id: 'mC' })], blobValue: [Object.assign(clone(MED), { id: 'mC' })] } } };
  p.store.set('cubby-outbox:olive:h1', '{"v":1,"events":{},"blob":{}}'); p.store.set('cubby-outbox:olive:h1:2', JSON.stringify(other)); p.taken = { 'cubby-outbox:olive:h1': true };
  p.locks(p.taken); p.pageshow(false); await settle(); ok('(an ordinary pageshow claims nothing)', p.ctx.outboxAt === '', p.ctx.outboxAt);
  p.pageshow(true); await settle();
  ok('brought back, it claims the next free place, not the one it gave away', p.ctx.outboxAt === ':2', p.ctx.outboxAt);
  ok('and takes up what lies there, beside its own change', S(p.ctx.state.meds.map((m) => m.id).sort()) === '["mA","mC"]', p.ctx.state.meds.map((m) => m.id));
  ok('the other tab\'s place is left as it is', p.store.get('cubby-outbox:olive:h1') === '{"v":1,"events":{},"blob":{}}');
  const at2 = JSON.parse(p.store.get('cubby-outbox:olive:h1:2')); ok('its own now holds both', !!at2.blob.meds && at2.blob.meds.local.length === 2, at2.blob);
  ok('and is kept under a new name: this is another stay in a place', !!at2.from && at2.from !== 'me', at2.from);
  // It went, and lives on without being brought back; then a change.
  const q = phone(); q.ctx.blobBase = base(q); q.ctx.letGoOutbox = () => {}; q.pagehide(); q.hide(); q.store.set('cubby-outbox:olive:h1', '{"v":1,"at":2,"events":{},"blob":{}}'); q.locks({ 'cubby-outbox:olive:h1': true });
  q.ctx.state.meds.push(clone(MED)); q.ctx.scheduledPush(); await settle(); const own = q.store.get('cubby-outbox:olive:h1:2');
  ok('a page that went and lives on: a change takes a place of its own, and is kept there', q.ctx.outboxAt === ':2' && !!own && JSON.parse(own).blob.meds.local[0].id === 'mA', { at: q.ctx.outboxAt, own });
  ok('and what another tab keeps at the old one is left', q.store.get('cubby-outbox:olive:h1') === '{"v":1,"at":2,"events":{},"blob":{}}', q.store.get('cubby-outbox:olive:h1'));
}

console.log('\n5. nothing owed, nothing stored');
{
  const p = phone({ state: { events: [clone(OLD)], meds: [], babies: [], settings: {}, timers: {} }, knownEvents: { e0: S(OLD) } });
  p.ctx.blobBase = base(p);
  p.ctx.state.timers = { bpip: {} }; // render code adds an empty timer entry without a save
  p.store.set('cubby-outbox:olive:h1', '{"v":1,"events":{},"blob":{}}');
  p.hide();
  ok('with no push waiting or out, a key that merely differs is not an edit: no outbox', p.outbox() === null, p.outbox());
  ok('and nothing was written', p.writes.length === 0, p.writes.length);
  const u = phone({ hydrated: false });
  u.ctx.state.events.push({ id: 'eZ' }); u.ctx.pushTimer = 7; u.pagehide();
  ok('a phone that has not read its household yet stores nothing it could not judge', u.outbox() === null);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
console.log(fail ? 'QUICK-CLOSE: FAIL' : 'QUICK-CLOSE: PASS');
process.exit(fail ? 1 : 0);
})();
