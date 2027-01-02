/* Her family starts loading before anything else is asked of the network.
 *
 * Measured on gh/main 747bfdfe (Fast 3G, emulators): resolveHousehold read users/{uid} from the
 * server, then invites/{email}, then invites/{email}/from, one after another and none with a timeout,
 * before the household was subscribed. 949 -> 3396 ms warm and cold, all of it before her Cubby could
 * paint, and a hung read meant a boot that never finished. Now the users doc comes from this phone's
 * copy when it names her family (the server's is read alongside), and the offers from other families,
 * which only stash something shown after boot, are looked up in the background.
 *
 * Judged on the real functions (lifted from app/store-firebase.js by name) with Firestore stubbed and
 * every network read held open.
 *
 *   node test/household-first.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
const STORE = fs.readFileSync(process.env.STORE_FILE || path.join(__dirname, '..', 'app', 'store-firebase.js'), 'utf8');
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
// resolveHousehold is the subject; the two helpers exist only once the change is in, so they are optional.
const SRC = ['sameAccount', 'resolveHousehold', 'readUserDoc', 'tellTerms', 'lookForOffers', 'stableStringify'].map((n) => lift(STORE, n)).filter(Boolean).join('\n');
ok('app/store-firebase.js has resolveHousehold', /function resolveHousehold/.test(SRC));
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const within = (p, ms) => Promise.race([p.then((v) => ({ v })), new Promise((r) => setTimeout(() => r(null), ms))]);
const held = () => { let open; const p = new Promise((r) => { open = r; }); p.open = open; return p; };
const snap = (d) => ({ exists: !!d, data: () => Object.assign({}, d) });

function phone(o) {
  const server = held(), invites = held(), offers = held(), link = held();
  const calls = { prompt: 0, reload: 0, preg: [], adopt: [] }, session = new Map(), shown = new Set();
  const ctx = {
    console: { warn() {}, log() {} }, Object, JSON, Promise,
    window: { LL: { householdId: null }, cubbyAdoptRemindPrefs(sp) { calls.adopt.push(sp && sp.tag); } },
    auth: { currentUser: { uid: 'olive' } },
    document: { getElementById: (id) => (shown.has(id) ? {} : null) },
    sessionStorage: { getItem: (k) => (session.has(k) ? session.get(k) : null), setItem: (k, v) => session.set(k, v) },
    location: { reload() { calls.reload++; } },
    db: { collection: (c) => ({ doc: (id) => ({
      get: (opts) => {
        if (c === 'users' && opts && opts.source === 'cache') return o.cached ? Promise.resolve(snap(o.cached)) : Promise.reject(new Error('not cached'));
        if (c === 'users') return server;
        return invites;
      } }) }) },
    readInviteOffers: () => offers, readInviteLink: () => link, joinToken: () => null,
    applyPregArchive(uid, d) { calls.preg.push(d && d.pregnancyArchiveAt); },
    maybePromptPendingInvite() { calls.prompt++; },
    // T92: the writes that name her family reach the server first (o.pending: what the marker said).
    drainPending() { calls.drained = (calls.drained || 0) + 1; return o.drain || Promise.resolve(o.pending || null); },
    settlePending(user, p, hid) { if (p) calls.settled = (calls.settled || []).concat([[p.kind, hid]]); },
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { ctx, server, invites, offers, link, calls, shown };
}
const USER = { uid: 'olive', email: 'olive@example.test' };

(async () => {
  console.log('1. her phone knows her family; the network says nothing');
  {
    const P = phone({ cached: { householdId: 'H1', pregnancyArchiveAt: 5 } });
    const r = await within(P.ctx.resolveHousehold(USER), 300);
    ok('her family is known at once, without a single network answer', !!r && r.v === 'H1', r);
    ok('the archive is applied from that same read, before the household starts', P.calls.preg[0] === 5, P.calls.preg);
    ok('with nothing pending, nothing is settled', !P.calls.settled, P.calls);
  }
  console.log('1b. a write that names her family is still on its way (T92)');
  {
    // The family is not read or watched until the queued writes have reached the server.
    const gate = held();
    const P = phone({ cached: { householdId: 'H1' }, drain: gate });
    let cacheReads = 0; const g0 = P.ctx.db.collection;
    P.ctx.db.collection = (c) => { const d = g0(c); return { doc: (id) => { const r = d.doc(id); return { get: (o) => { if (c === 'users') cacheReads++; return r.get(o); } }; } }; };
    const r = P.ctx.resolveHousehold(USER);
    await settle();
    ok('while they are on their way, her family is not even looked up', cacheReads === 0, cacheReads);
    gate.open({ kind: 'born', hid: 'H1', held: {} }); const v = await within(r, 300);
    ok('once they land, she boots into it', !!v && v.v === 'H1', v);
    ok('and a "Start a new Cubby" cut short is settled against the family she has', JSON.stringify(P.calls.settled) === '[["born","H1"]]', P.calls.settled);
    const J = phone({ cached: { householdId: 'H1' }, pending: { kind: 'join', hid: 'H1' } });
    await within(J.ctx.resolveHousehold(USER), 300);
    ok('a join that has landed is settled too', JSON.stringify(J.calls.settled) === '[["join","H1"]]', J.calls);
  }
  console.log('1c. what settling a marker does (T92 round 4)');
  {
    const SP = lift(STORE, 'settlePending');
    ok('app/store-firebase.js has settlePending', !!SP);
    const run = async (p, cur, landed) => {
      const c = { born: [], cleared: [], landed: [] };
      const cx = { console: { warn() {} }, heldOf: (o) => o,
        settleBorn(u, q, h) { c.born.push(h); }, clearPending(u, h) { c.cleared.push(h); },
        letGoOfLanded(h) { c.landed.push(h); return landed || Promise.resolve(); } };
      vm.createContext(cx); vm.runInContext(SP || '', cx);
      if (SP) cx.settlePending(USER, p, cur);
      await settle(); return c;
    };
    let c = await run({ kind: 'join', hid: 'H1' }, 'H1');
    ok('a marker boot stopped waiting for is left for when it lands', !c.cleared.length && !c.born.length && !c.landed.length, c);
    c = await run({ kind: 'join', hid: 'H1', drained: true }, 'H1');
    ok('a join that has been answered is cleared', JSON.stringify(c.cleared) === '["H1"]', c);
    c = await run({ kind: 'born', hid: 'H1', acked: true }, 'H1');
    ok('a new family that is hers is finished', JSON.stringify(c.born) === '["H1"]' && !c.cleared.length, c);
    c = await run({ kind: 'born', hid: 'H1', acked: true }, 'H2');
    ok('a new family that is not hers now: what reached it leaves the record, then the marker goes', JSON.stringify(c.landed) === '["H1"]' && JSON.stringify(c.cleared) === '["H1"]' && !c.born.length, c);
    c = await run({ kind: 'born', hid: 'H1', drained: true }, null);
    ok('and with no family at all, the same', JSON.stringify(c.landed) === '["H1"]' && JSON.stringify(c.cleared) === '["H1"]', c);
    c = await run({ kind: 'born', hid: 'H1', acked: true }, 'H2', Promise.reject({ code: 'unavailable' }));
    ok('offline, that read fails and the marker stays for next time', JSON.stringify(c.landed) === '["H1"]' && !c.cleared.length, c);
  }
  console.log('1d. boot waits for her pointer, never for the whole queue (T92 rounds 4, 5; T94)');
  {
    const DP = lift(STORE, 'drainPending');
    const run = (marker) => {
      const c = { card: 0, global: 0, done: 0, late: 0 }, ptr = held();
      const cx = { console: { warn() {} }, Object, Promise, setTimeout, clearTimeout, BORN_WAIT_MS: 60,
        readPending: () => marker, watchJoinWait() { c.card++; return () => { c.done++; }; }, pointerSettled: () => ptr,
        settleLate() { c.late++; }, db: { waitForPendingWrites() { c.global++; return new Promise(() => {}); } } };
      vm.createContext(cx); vm.runInContext(DP || '', cx);
      return { c, ptr, go: () => (DP ? cx.drainPending(USER) : Promise.resolve('missing')) };
    };
    let R = run({ kind: 'born', hid: 'H1', acked: true });
    let v = await within(R.go(), 30);
    ok('an acknowledged new family does not wait at all', !!v && v.v && v.v.hid === 'H1' && R.c.card === 0, { v, c: R.c });
    R = run({ kind: 'join', hid: 'H1' });
    const r = R.go();
    v = await within(r, 400);
    ok('a join on its way is waited for, with no time limit (nothing of that family is on the phone)', v === null && R.c.card === 1, { v, c: R.c });
    ok('the whole queue is never waited on', R.c.global === 0, R.c);
    R.ptr.open(); v = await within(r, 50);
    ok('once it is answered, boot goes on and the marker counts as settled', !!v && v.v && v.v.drained === true && R.c.done === 1, { v, c: R.c });
    R = run({ kind: 'born', hid: 'H1' });
    v = await within(R.go(), 300);
    ok('a new family on its way opens from the phone after BORN_WAIT_MS (it is all on this phone)', !!v && v.v && v.v.drained === false && R.c.done === 1, { v, c: R.c });
    R.ptr.open(); await settle();
    ok('and is settled once its pointer is answered', R.c.late === 1, R.c);
    R = run({ kind: 'born', hid: 'H1' });
    const r2 = R.go(); R.ptr.open(); v = await within(r2, 40);
    ok('a new family whose pointer is answered in time is settled by the boot itself', !!v && v.v && v.v.drained === true && R.c.late === 0, { v, c: R.c });
  }
  console.log('1e. the note that clears her pointer proves its premise first (T92 round 5; T94)');
  {
    const SAL = lift(STORE, 'confirmAccessLost'), LOOK = lift(STORE, 'theirPage') || '';
    const run = (o) => {
      const c = { now: 0, reload: 0, serverGets: 0, phoneGets: 0, wipes: [], covers: 0, card: [], done: 0, relisten: 0 }, ptr = held(), ref = { id: 'H1', get() { c.serverGets++; return o.server(); } };
      const userDoc = () => ({ exists: true, metadata: { hasPendingWrites: o.pending }, data: () => ({ householdId: o.cachePtr === undefined ? 'H1' : o.cachePtr }) });
      const cx = { console: { warn() {} }, Promise, accessLostShown: false, lostPremise: null, hhRef: ref, deletingAccount: !!o.deleting, premiseCover: false,
        auth: { currentUser: { uid: 'olive' } }, sameAccount: (u) => u.uid === cx.auth.currentUser.uid, holder: () => cx.page, page: 'olive', pointerSettled: () => ptr,
        // T106's cross-tab deletion marker: no other tab of hers is deleting here (access-lost-emu R5c-R5g drive it).
        deletingElsewhere: () => false, deletingHere: () => !!o.deleting, deferAccessCheck() { c.deferred = (c.deferred || 0) + 1; },
        bornHere: () => !!o.born, relistenWhenSettled() { c.relisten++; },
        showAccessLost(u, r) { c.now++; c.about = [u && u.uid, r && r.id].join(); }, location: { reload() { c.reload++; } },
        window: { widgetWipe(r) { c.wipes.push(r); } }, showPremiseCover() { c.covers++; cx.premiseCover = true; },
        watchJoinWait(k) { c.card.push(k); return () => { c.done++; }; },
        db: { collection: () => ({ doc: () => ({ get: () => (++c.phoneGets === 2 && o.second ? o.second.then(userDoc) : Promise.resolve(userDoc())) }) }) } };   // `second`: the phone's own answer after the wait, held
      vm.createContext(cx); vm.runInContext((SAL || '') + '\n' + LOOK, cx);
      if (SAL) cx.confirmAccessLost();
      if (o.then) o.then(cx);   // before the phone has answered
      return { c, ptr, cx };
    };
    let R = run({ pending: false });
    await settle();
    ok('with nothing of hers on its way, a refusal is a removal', R.c.now === 1 && !R.c.wipes.length, R.c);
    ok('and the note is asked for with who was refused, and by which family', R.c.about === 'olive,H1', R.c.about);
    for (const [who, then] of [['somebody else has signed in', (cx) => { cx.auth.currentUser = { uid: 'mia' }; cx.page = 'mia'; }], ['somebody else is signing in, and the page has not let go yet', (cx) => { cx.auth.currentUser = { uid: 'mia' }; }],
      ['another family is open', (cx) => { cx.hhRef = { id: 'H2' }; }]]) {
      R = run({ pending: true, then, server: () => Promise.reject({ code: 'permission-denied' }) }); await settle(); R.ptr.open(); await settle();
      ok('when ' + who + ' by the time the phone answers: no cover, no wipe, no note, no reload', !R.c.covers && !R.c.wipes.length && !R.c.now && !R.c.reload, R.c);
    }
    // The same page, changed hands later: while the phone is asked again, and while the server is. A reload would take what the next person is typing.
    const mia = (cx) => { cx.auth.currentUser = { uid: 'mia' }; cx.page = 'mia'; };
    for (const [what, o] of [['the phone no longer names that family', { cachePtr: null, second: 1 }], ['the server lets her in', { server: 1, ends: 'in' }], ['the server refuses her', { server: 1, ends: 'permission-denied' }], ['the server gives no answer', { server: 1, ends: 'unavailable' }]]) {
      for (const changed of [false, true]) {
        const wait = held(), answer = wait.then(() => (!o.ends || o.ends === 'in' ? {} : Promise.reject({ code: o.ends })));
        answer.catch(() => {});
        R = run({ pending: true, cachePtr: o.cachePtr, second: o.second ? answer : null, server: () => (o.server ? answer : Promise.resolve({})) }); R.ptr.open(); await settle();
        const asked = o.second ? R.c.phoneGets === 2 : R.c.serverGets === 1, before = R.c.reload + R.c.now; if (changed) mia(R.cx); wait.open(); await settle();
        ok((changed ? 'on somebody else\'s page by then, nothing opens again and nothing is said: ' : '(on her own page it is acted on: ') + what + (changed ? '' : ')'), asked && !before && R.c.reload + R.c.now === (changed ? 0 : 1), R.c);
      }
    }
    R = run({ pending: true, server: () => Promise.reject({ code: 'permission-denied' }) });
    await settle();
    ok('with her own write on its way, nothing is said and her pointer is not written yet', R.c.now === 0 && R.c.serverGets === 0, R.c);
    ok('but the family is covered at once, with the premise wait\'s own card if it takes long', R.c.covers === 1 && JSON.stringify(R.c.card) === '["premise"]', R.c);
    ok('and the widget forgets it at once', JSON.stringify(R.c.wipes) === '["accessLost"]', R.c.wipes);
    {
      // The real showPremiseCover, then the real hideOverlay (a boot finishing underneath), in one sandbox.
      const SPC = lift(STORE, 'showPremiseCover'), HO = lift(STORE, 'hideOverlay');
      const c = { sheet: 0, modal: 0, removed: 0 }, cls = new Set();
      const ov = { classList: { add: (k) => cls.add(k), remove: (k) => cls.delete(k) }, innerHTML: '', remove() { c.removed++; } };
      const cx = { premiseCover: false, _statusRot: null, clearInterval() {}, window: { closeSheet() { c.sheet++; } }, closeModal() { c.modal++; },
        overlay: () => ov, document: { getElementById: () => ov } };
      vm.createContext(cx); vm.runInContext((SPC || '') + '\n' + (HO || ''), cx);
      if (SPC && HO) { cx.showPremiseCover(); cx.hideOverlay(); }
      ok('the real cover closes her sheet and the modal, is opaque (ll-premise), and holds against hideOverlay', !!SPC && !!HO && c.sheet === 1 && c.modal === 1 && cls.has('ll-premise') && cls.has('ll-booting') && c.removed === 0 && /Checking your Cubby/.test(ov.innerHTML), { c, cls: [...cls] });
    }
    R.ptr.open(); await settle();
    ok('once it is answered and the server still refuses her, she is told', R.c.now === 1 && R.c.serverGets === 1 && R.c.done === 1, R.c);
    ok('and the cover is released first, so the note can show', R.cx.premiseCover === false, R.cx.premiseCover);
    {
      const HO = lift(STORE, 'hideOverlay');
      const hid = (cover) => { let removed = 0; const cx = { premiseCover: cover, _statusRot: null, clearInterval() {}, window: {},
        document: { getElementById: () => ({ remove() { removed++; } }) } }; vm.createContext(cx); vm.runInContext(HO || '', cx); if (HO) cx.hideOverlay(); return removed; };
      ok('hideOverlay leaves the cover while the premise waits, and takes it down otherwise', hid(true) === 0 && hid(false) === 1, { held: hid(true), free: hid(false) });
    }
    R = run({ pending: true, server: () => Promise.resolve({}) });
    R.ptr.open(); await settle();
    ok('if the server lets her in after all, the page opens again instead (and exports her family again)', R.c.now === 0 && R.c.reload === 1, R.c);
    R = run({ pending: true, server: () => Promise.reject({ code: 'unavailable' }) });
    R.ptr.open(); await settle();
    ok('and if the server gives no answer, the page opens again too, never left on a dead family', R.c.now === 0 && R.c.reload === 1, R.c);
    R = run({ pending: true, cachePtr: null, server: () => Promise.reject({ code: 'permission-denied' }) });
    R.ptr.open(); await settle();
    ok('her own write to it refused (her pointer no longer names it): no note, the page opens again', R.c.now === 0 && R.c.reload === 1 && R.c.serverGets === 0, R.c);
    R = run({ pending: true, deleting: true, server: () => Promise.resolve({}) });
    R.ptr.open(); await settle();
    ok('an account deletion owns the screen: no cover, no wipe here, no reload', R.c.reload === 0 && !R.c.covers && !R.c.wipes.length, R.c);
    R = run({ pending: true, born: true, server: () => Promise.reject({ code: 'permission-denied' }) });
    R.ptr.open(); await settle();
    ok('a family she made that is not on the server yet: never a removal: no cover, wipe, note or read, it waits to open again', R.c.now === 0 && !R.c.covers && !R.c.wipes.length && R.c.serverGets === 0 && R.c.relisten === 1, R.c);
  }
  console.log('1f. a family she made, refused before it lands, and listeners refused for a moment (T94 round 1)');
  {
    const BH = lift(STORE, 'bornHere');
    const bh = (marker, hid) => { const cx = { readPending: () => marker }; vm.createContext(cx); vm.runInContext(BH || '', cx); return BH ? cx.bornHere({ uid: 'u' }, { id: hid }) : 'missing'; };
    ok('bornHere: her own unacknowledged new family, by its id', bh({ kind: 'born', hid: 'H1' }, 'H1') === true);
    ok('bornHere: not once acknowledged, not a join, not another family', bh({ kind: 'born', hid: 'H1', acked: true }, 'H1') === false && bh({ kind: 'join', hid: 'H1' }, 'H1') === false && bh({ kind: 'born', hid: 'H2' }, 'H1') === false && bh(null, 'H1') === false);
    const RW = lift(STORE, 'relistenWhenSettled');
    const rw = () => { const c = { reload: 0 }, ptr = held(); const cx = { relistenArmed: false, deletingAccount: false, sameAccount: () => true, pointerSettled: () => ptr, reloadOnce() { c.reload++; } };
      vm.createContext(cx); vm.runInContext(RW || '', cx); if (RW) { cx.relistenWhenSettled({}); cx.relistenWhenSettled({}); } return { c, ptr }; };
    const W = rw(); await settle();
    ok('relistenWhenSettled waits for her pointer', W.c.reload === 0, W.c);
    W.ptr.open(); await settle();
    ok('then opens the page again, once however often it is asked', W.c.reload === 1, W.c);
    {
      const RLs = ['busyHere', 'cancelRelisten', 'relistenPremise', 'reloadOnce', 'tryRelisten'].map((n) => lift(STORE, n) || '').join('\n');
      const c = { reload: 0 }, ptr = held(), timers = [], env = { now: 1e9 };
      const cx = { relistenArmed: false, deletingAccount: true, sameAccount: () => true, pointerSettled: () => ptr,
        RELISTEN_KEY: 'cubby-relisten', relistenDue: false, relistenTimer: null, relistenFor: null, relistenHold: false, accessLostShown: false,
        hhRef: { id: 'H1' }, auth: { currentUser: { uid: 'u' } }, Date: { now: () => env.now },
        setTimeout: (f, ms) => { const t = { f, at: env.now + ms }; timers.push(t); return t; }, clearTimeout: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
        sessionStorage: { getItem: () => null, setItem() {} }, location: { reload() { c.reload++; } },
        document: { visibilityState: 'visible', querySelector: () => null, getElementById: () => null, activeElement: null } };
      const tick = (ms) => { const end = env.now + ms; for (;;) { timers.sort((a, b) => a.at - b.at); const t = timers[0]; if (!t || t.at > end) break; timers.shift(); env.now = t.at; t.f(); } env.now = end; };
      vm.createContext(cx); vm.runInContext(RW + '\n' + RLs, cx); cx.relistenWhenSettled({});
      ptr.open(); await settle(); tick(5000);
      ok('her pointer settling mid-deletion: nothing reloads while it runs', c.reload === 0, c);
      cx.deletingAccount = false; tick(5000);
      ok('and when the deletion stops partway, her family opens again, exactly once', c.reload === 1, c);
    }
    const liftAssign = (head) => { const i = STORE.indexOf(head); if (i < 0) return null; let d = 0;
      for (let j = STORE.indexOf('{', i); j < STORE.length; j++) { if (STORE[j] === '{') d++; else if (STORE[j] === '}' && --d === 0) return STORE.slice(i, j + 1) + ';'; } return null; };
    const RL = ['busyHere', 'cancelRelisten', 'relistenPremise', 'reloadOnce', 'tryRelisten'].map((n) => lift(STORE, n) || '').join('\n');
    // The page: a sheet (#sheet.show), the family modal (#llModalOv), a focused field; shown or put away.
    const page = (env) => ({ get visibilityState() { return env.hidden ? 'hidden' : 'visible'; },
      querySelector: (q) => ((q === '#sheet.show' && env.sheet) || (q === '#toast.show' && env.toast) ? {} : null), getElementById: (id) => (id === 'llModalOv' && env.modal ? {} : null),
      get activeElement() { return env.active || null; } });
    const rl = () => {
      const store = {}, c = { reload: 0 }, timers = [];
      const env = { now: 1e9 }, ref = { id: 'H1' };
      const cx = { RELISTEN_KEY: 'cubby-relisten', relistenDue: false, relistenTimer: null, relistenFor: null, relistenHold: false,
        deletingAccount: false, accessLostShown: false, hhRef: ref, auth: { currentUser: { uid: 'u' } },
        Date: { now: () => env.now }, setTimeout: (f, ms) => { const t = { f, at: env.now + ms }; timers.push(t); return t; }, clearTimeout: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
        sessionStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } }, location: { reload() { c.reload++; } }, document: page(env) };
      vm.createContext(cx); vm.runInContext(RL, cx);
      const tick = (ms) => { env.now += ms; timers.filter((t) => t.at <= env.now).forEach((t) => { cx.clearTimeout(t); t.f(); }); };
      return { cx, c, env, tick, store };
    };
    let Z = rl();
    Z.cx.reloadOnce();
    ok('reloadOnce opens the page again when she is not in the middle of anything', Z.c.reload === 1, Z.c);
    Z = rl(); Z.env.sheet = true; Z.cx.reloadOnce(); Z.tick(5000);
    ok('while a sheet of hers is open it waits (nothing she is typing is lost)', Z.c.reload === 0, Z.c);
    Z.env.sheet = false; Z.tick(2000);
    ok('and goes once it closes', Z.c.reload === 1, Z.c);
    Z = rl(); Z.env.modal = true; Z.cx.reloadOnce(); Z.tick(5000);
    ok('while Family & sharing alone is open it waits', Z.c.reload === 0, Z.c);
    Z.env.modal = false; Z.tick(2000);
    ok('and goes once that closes', Z.c.reload === 1, Z.c);
    Z = rl(); Z.env.sheet = true; Z.cx.reloadOnce(); Z.env.hidden = true; Z.tick(5000);
    ok('put away with a sheet open (auto-lock, the camera picker), it still waits: her draft is never taken', Z.c.reload === 0, Z.c);
    Z = rl(); Z.env.hidden = true; Z.cx.reloadOnce();
    ok('put away with nothing open, it goes', Z.c.reload === 1, Z.c);
    Z = rl(); Z.env.active = { tagName: 'TEXTAREA', closest: () => null }; Z.cx.reloadOnce(); Z.tick(3000);
    ok('while she is typing in a field it waits', Z.c.reload === 0, Z.c);
    Z.env.active = { tagName: 'TEXTAREA', closest: (q) => (q === '#sheet' ? {} : null) }; Z.tick(2000);
    ok('a field left focused in a sheet she has closed does not hold it', Z.c.reload === 1, Z.c);
    Z = rl(); Z.cx.reloadOnce(); Z.cx.reloadOnce(); Z.tick(1000);
    ok('never twice inside a minute (no loop)', Z.c.reload === 1, Z.c);
    Z.tick(60000);
    ok('but a second blip is not left dead: it goes once the minute is up', Z.c.reload === 2, Z.c);
    Z = rl(); Z.env.sheet = true; Z.cx.reloadOnce(); Z.cx.auth.currentUser = { uid: 'someoneElse' }; Z.env.sheet = false; Z.tick(3000);
    ok('another account signed in on this page by then: dropped, never reloads its page', Z.c.reload === 0 && !Z.cx.relistenDue, Z.c);
    Z = rl(); Z.env.sheet = true; Z.cx.reloadOnce(); Z.cx.hhRef = { id: 'H2' }; Z.env.sheet = false; Z.tick(3000);
    ok('another family open by then: dropped', Z.c.reload === 0 && !Z.cx.relistenDue, Z.c);
    Z = rl(); Z.env.sheet = true; Z.cx.reloadOnce(); Z.cx.accessLostShown = true; Z.env.sheet = false; Z.tick(3000);
    ok('the note up by then: dropped', Z.c.reload === 0, Z.c);
    Z = rl(); Z.cx.relistenHold = true; Z.cx.reloadOnce(); Z.tick(5000);
    ok('a sign-out or deletion in progress holds it: it waits', Z.c.reload === 0 && Z.cx.relistenDue, Z.c);
    Z.cx.relistenHold = false; Z.tick(2000);
    ok('and goes if she did not leave after all', Z.c.reload === 1, Z.c);
    Z = rl(); Z.cx.deletingAccount = true; Z.cx.reloadOnce(); Z.tick(5000);
    ok('a deletion running holds it too', Z.c.reload === 0 && Z.cx.relistenDue, Z.c);
    Z.cx.deletingAccount = false; Z.tick(2000);
    ok('and a deletion that stops partway (deletingAccount cleared) lets it go', Z.c.reload === 1, Z.c);
    Z = rl(); Z.env.toast = true; Z.cx.reloadOnce(); Z.tick(5000);
    ok('a toast she is being told (why a deletion stopped) holds it while it is up', Z.c.reload === 0 && Z.cx.relistenDue, Z.c);
    Z.env.toast = false; Z.tick(2000);
    ok('and it goes once the toast has gone', Z.c.reload === 1, Z.c);
    // Sign-out and deletion race the poll for real: real timers, a 2.5 s first step, the sheet closed by the tap.
    // armAt: 'before' arms under her open sheet and her tap closes it; a number arms that long after the call starts.
    const race = async (head, setup, armAt, o = {}) => {
      const c = { order: [] }, env = { sheet: armAt === 'before' }, t0 = Date.now(), at = (k) => c.order.push(k + '@' + Math.round((Date.now() - t0) / 100) / 10);
      const cx = { RELISTEN_KEY: 'cubby-relisten', relistenDue: false, relistenTimer: null, relistenFor: null, relistenHold: false,
        deletingAccount: false, accessLostShown: false, hhRef: { id: 'H1' }, Date, setTimeout, clearTimeout, Promise, Error,
        beatStart() {}, beatStop() {},   // T106's cross-tab deletion marker (access-lost-emu R5c-R5g drive it)
        sessionStorage: { getItem: () => null, setItem() {} }, localStorage: { removeItem() {} }, location: { reload() { at('reload'); } },
        document: page(env), console: { warn() {} }, pushTimer: null, blobHeld: 0, pushNow: () => Promise.resolve(),
        window: { LL: {}, widgetWipe() {}, cubbyReleaseDevicePush: () => new Promise((r) => setTimeout(r, 2500)) },
        teardown() { at('teardown'); cx.cancelRelisten(); cx.hhRef = null; },
        auth: { currentUser: { uid: 'u' }, signOut() { at('signOut'); cx.auth.currentUser = null; } },
        deletionStage: (e) => e, freshSignIn: () => new Promise((r, j) => setTimeout(() => { at('door'); if (o.pass) r(); else j(new Error('cancelled')); }, 2500)) };
      if (o.pass) {   // past the door: the server is unreachable, so the deletion stops at its first write (step 2's leave)
        const down = () => new Promise((r, j) => setTimeout(() => { at('stop'); j(Object.assign(new Error('unavailable'), { code: 'unavailable' })); }, 300));
        const any = new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : /^(get|runTransaction|delete|set|update|commit)$/.test(k) ? down : () => any), apply: () => any });
        Object.assign(cx, { db: any, firebase: any, refusedHere: async () => false, signOutAfterStop: async () => {}, uploadedPaths: () => [], rows: [] });
      }
      const body = liftAssign(head);
      vm.createContext(cx); vm.runInContext(RL + '\n' + (body || ''), cx);
      if (armAt === 'before') { cx.reloadOnce(); env.sheet = false; }   // armed under an open sheet; her tap closes it
      else setTimeout(() => cx.reloadOnce(), armAt);
      const run = body ? setup(cx) : Promise.resolve();
      let stopErr = null;
      await within(run.catch((e) => { stopErr = e; }), 6000); await new Promise((r) => setTimeout(r, 2500));
      const t = (k) => { const e = c.order.find((x) => x.startsWith(k + '@')); return e ? +e.split('@')[1] : null; };
      return { c, found: !!body, hold: cx.relistenHold, deleting: cx.deletingAccount, err: stopErr && (stopErr.code || String(stopErr.message || stopErr).slice(0, 80)),
        reload: t('reload'), signOut: t('signOut'), door: t('door'), stop: t('stop') };
    };
    const SO = 'window.LL.signOut = async function', DA = 'window.LL.deleteAccount = async function';
    let Q = await race(SO, (cx) => cx.window.LL.signOut(), 'before');
    ok('a re-listen waiting under her sheet never reloads her back in when she signs out (it signs her out)', Q.found && Q.reload === null && Q.signOut !== null, Q);
    ok('and a later re-listen is not held for good', Q.hold === false, Q);
    Q = await race(SO, (cx) => cx.window.LL.signOut(), 500);
    ok('a re-listen asked for while she is signing out waits, and her sign-out drops it', Q.found && Q.reload === null && Q.signOut !== null, Q);
    Q = await race(DA, (cx) => cx.window.LL.deleteAccount(), 'before');
    ok('a deletion is never cut short: no reload while it waits on her fresh sign-in', Q.found && (Q.reload === null || (Q.door !== null && Q.reload >= Q.door)), Q);
    ok('and refused at the door (nothing deleted), the re-listen still goes: her family is not left dead', Q.reload !== null && Q.door !== null && Q.reload >= Q.door, Q);
    Q = await race(DA, (cx) => cx.window.LL.deleteAccount(), 500);
    ok('a re-listen asked for mid-deletion waits for it, and goes once it is refused at the door', Q.found && Q.door !== null && Q.reload !== null && Q.reload >= Q.door, Q);
    for (const armAt of ['before', 500, 3000]) {
      Q = await race(DA, (cx) => cx.window.LL.deleteAccount(), armAt, { pass: true });
      ok('a deletion past the door that stops (server unreachable): the re-listen armed ' + (armAt === 'before' ? 'before it' : 'at ' + armAt + ' ms') + ' goes only once it has stopped',
        Q.found && Q.err === 'unavailable' && Q.door !== null && Q.stop !== null && Q.reload !== null && Q.reload >= Q.stop && Q.hold === false && Q.deleting === false, Q);
    }
    {
      const cx = { relistenHold: false, auth: { currentUser: null }, deletionStage: (e) => e, Error, Promise, window: { LL: {} } };
      const body = liftAssign(DA); vm.createContext(cx); vm.runInContext(body || '', cx);
      let threw = false; if (body) { try { await cx.window.LL.deleteAccount(); } catch (e) { threw = true; } }
      ok('a deletion refused with nobody signed in does not hold the re-listen for good', !!body && threw && cx.relistenHold === false, { threw, hold: cx.relistenHold });
    }
    {
      // LL.signOut with a flush that never answers (her writes held, or offline): each flush is bounded, so she is
      // signed out in seconds, not never (T94 round 2).
      const i = STORE.indexOf('window.LL.signOut = async function'); let j = STORE.indexOf('{', i), d = 0, body = null;
      for (; i >= 0 && j < STORE.length; j++) { if (STORE[j] === '{') d++; else if (STORE[j] === '}' && --d === 0) { body = STORE.slice(i, j + 1); break; } }
      const c = { out: 0, flush: 0 };
      const cx = { window: { LL: {} }, setTimeout, clearTimeout, Promise, localStorage: { removeItem() {} },
        auth: { currentUser: { uid: 'u' }, signOut() { c.out++; } }, teardown() {}, pushTimer: 1, blobHeld: 0, cancelRelisten() {}, relistenHold: false,
        pushNow() { c.flush++; cx.pushTimer = null; return new Promise(() => {}); } };
      vm.createContext(cx); vm.runInContext(body || '', cx);
      const t0 = Date.now();
      const v = body ? await within(cx.window.LL.signOut(), 5000) : null;
      ok('LL.signOut does not hang on a flush the server never answers (each bounded to 3 s)', !!v && c.out === 1 && c.flush === 1 && Date.now() - t0 < 4500, { v: !!v, c, took: Date.now() - t0 });
    }
    const BW = (STORE.match(/BORN_WAIT_MS = (\d+)/) || [])[1], JW = (STORE.match(/var JOIN_WAIT_MS = (\d+)/) || [])[1];
    ok('a new family opens before the connectivity card would show (BORN_WAIT_MS < JOIN_WAIT_MS)', !!BW && !!JW && +BW < +JW, { BW, JW });
    const SL = lift(STORE, 'settleLate');
    const sl = (same, ptrNow) => { const c = []; const cx = { console: { warn() {} }, Object, sameAccount: () => same,
      settlePending(u, p, hid) { c.push({ drained: p.drained, hid }); },
      db: { collection: () => ({ doc: () => ({ get: () => Promise.resolve({ exists: true, data: () => ({ householdId: ptrNow }) }) }) }) } };
      vm.createContext(cx); vm.runInContext(SL || '', cx); if (SL) cx.settleLate({ uid: 'u' }, { kind: 'born', hid: 'H1' }); return c; };
    let L = sl(true, 'H1'); await settle();
    ok('settleLate settles the marker with the pointer the phone holds (still hers)', L.length === 1 && L[0].drained === true && L[0].hid === 'H1', L);
    L = sl(true, 'H2'); await settle();
    ok('settleLate passes the phone\'s pointer, not the marker\'s family (moved on)', L.length === 1 && L[0].hid === 'H2', L);
    L = sl(true, null); await settle();
    ok('settleLate passes none when the phone holds none (her batch refused)', L.length === 1 && L[0].hid === null, L);
    L = sl(false, 'H1'); await settle();
    ok('and does nothing once another account is signed in', L.length === 0, L);
  }
  {
    // Every refusal goes through the premise check: the note itself is put up only from inside confirmAccessLost.
    const body = lift(STORE, 'confirmAccessLost') || '';
    const callsOf = (src, name) => (src.match(new RegExp('(?<!function )(?<![\\w.])' + name + '\\(', 'g')) || []).length;
    const calls = callsOf(STORE, 'showAccessLost'), inside = callsOf(body, 'showAccessLost'), checks = callsOf(STORE, 'confirmAccessLost');
    ok('no refusal puts up the note without the premise check (every other call goes through confirmAccessLost)', !!body && calls === inside && checks >= 2, { calls, inside, checks });
  }
  console.log('2. offers from another family land after the boot');
  {
    const P = phone({ cached: { householdId: 'H1' } });
    await within(P.ctx.resolveHousehold(USER), 300);
    P.ctx.window.LL.householdId = 'H1';                         // startSync has run, the app is up
    P.invites.open(snap(null)); P.offers.open([{ householdId: 'H2', invitedBy: 'u2' }]); await settle();
    ok('the offer is stashed', !!P.ctx.window.LL.pendingInvite && P.ctx.window.LL.pendingInvite.householdId === 'H2', P.ctx.window.LL.pendingInvite);
    ok('and put to her now, since the boot has already asked', P.calls.prompt === 1, P.calls.prompt);
  }
  console.log('3. the server names a different family');
  {
    const P = phone({ cached: { householdId: 'H1' } });
    await within(P.ctx.resolveHousehold(USER), 300);
    P.server.open(snap({ householdId: 'H9', pregnancyArchive: [{ id: 'kept' }], pregnancyArchiveAt: 9 })); await settle();
    ok('the app opens again on it', P.calls.reload === 1, P.calls.reload);
    ok('and the newer archive is applied', P.calls.preg.indexOf(9) >= 0, P.calls.preg);
    // What she kept is compared, never the clock beside it: another device's clock can be behind this one's.
    for (const [n, there, want] of [['one more kept, by a device whose clock is behind', { pregnancyArchive: [{ id: 'kept' }, { id: 'more' }], pregnancyArchiveAt: 4 }, true],
      ['one removed for good', { pregnancyArchive: [{ id: 'kept' }], pregnancyArchiveGone: ['more'], pregnancyArchiveAt: 4 }, true],
      ['the same list: not a second time', { pregnancyArchive: [{ id: 'kept' }], pregnancyArchiveAt: 4 }, false]]) {
      const K = phone({ cached: { householdId: 'H1', pregnancyArchive: [{ id: 'kept' }], pregnancyArchiveAt: 5 } });
      await within(K.ctx.resolveHousehold(USER), 300);
      K.server.open(snap(Object.assign({ householdId: 'H1' }, there))); await settle();
      ok('the server\'s answer differs or not, ' + n, (K.calls.preg.indexOf(4) >= 0) === want && K.calls.preg[0] === 5, K.calls.preg);
    }
    const Q = phone({ cached: { householdId: 'H1' } });
    Q.ctx.sessionStorage.setItem('cubby-hid-moved:olive', 'H9');
    await within(Q.ctx.resolveHousehold(USER), 300);
    Q.server.open(snap({ householdId: 'H9' })); await settle();
    ok('but only once a session, so a stale copy can never loop', Q.calls.reload === 0, Q.calls.reload);
  }
  console.log('3b. the server names no family at all (pointer cleared, or the doc is gone)');
  {
    // Seen red on 91eda505: only a DIFFERENT family was corrected, so these booted the stale one for good.
    for (const [name, doc] of [['householdId cleared', { householdId: null }], ['users doc gone', null]]) {
      const P = phone({ cached: { householdId: 'H1' } });
      await within(P.ctx.resolveHousehold(USER), 300);
      P.server.open(doc ? snap(doc) : snap(null)); await settle();
      ok(name + ': the app opens again on the server\'s answer', P.calls.reload === 1, P.calls.reload);
      const Q = phone({ cached: { householdId: 'H1' } });
      Q.ctx.sessionStorage.setItem('cubby-hid-moved:olive', 'none');
      await within(Q.ctx.resolveHousehold(USER), 300);
      Q.server.open(doc ? snap(doc) : snap(null)); await settle();
      ok(name + ': once a session', Q.calls.reload === 0, Q.calls.reload);
    }
    // Offline, get() hands back this phone's own copy: that is no news, and must not reload.
    const R = phone({ cached: { householdId: 'H1' } });
    await within(R.ctx.resolveHousehold(USER), 300);
    R.server.open(Object.assign(snap(null), { metadata: { fromCache: true } })); await settle();
    ok('an answer from this phone\'s own copy (offline) is not the server\'s', R.calls.reload === 0, R.calls.reload);
    const T = phone({ cached: { householdId: 'H1' } });
    await within(T.ctx.resolveHousehold(USER), 300);
    T.server.open(snap({ householdId: 'H1' })); await settle();
    ok('and the same family from the server changes nothing', T.calls.reload === 0, T.calls.reload);
  }
  console.log('3c. her reminder choices ride the same read (main\'s cubbyAdoptRemindPrefs, kept through the rebase)');
  {
    const P = phone({ cached: { householdId: 'H1', push: { tag: 'copy' } } });
    await within(P.ctx.resolveHousehold(USER), 300);
    ok('the copy\'s reminder answer is offered at once', P.calls.adopt[0] === 'copy', P.calls.adopt);
    P.server.open(snap({ householdId: 'H1', push: { tag: 'server' } })); await settle();
    ok('and the server\'s answer when it lands', P.calls.adopt.indexOf('server') >= 0, P.calls.adopt);
    const Q = phone({ cached: null });
    const pr = Q.ctx.resolveHousehold(USER);
    Q.server.open(snap({ householdId: 'H3', push: { tag: 'first' } })); await within(pr, 300);
    ok('nothing on this phone: the server\'s answer is offered', Q.calls.adopt[0] === 'first', Q.calls.adopt);
  }
  console.log('3d. her slow server read lands after someone else signed in on this phone (review, 4 Dec)');
  {
    const P = phone({ cached: { householdId: 'H1', pregnancyArchiveAt: 5, push: { tag: 'olive-copy' } } });
    await within(P.ctx.resolveHousehold(USER), 300);
    const before = { preg: P.calls.preg.length, adopt: P.calls.adopt.length };
    P.ctx.auth.currentUser = { uid: 'bea' };                     // Olive signed out, Bea signed in
    P.server.open(snap({ householdId: 'H9', pregnancyArchive: [{ id: 'kept' }], pregnancyArchiveAt: 9, push: { tag: 'olive-server' } })); await settle();
    ok('her newer archive is not applied to the next account', P.calls.preg.length === before.preg, P.calls.preg);
    ok('nor her reminder choices', P.calls.adopt.length === before.adopt, P.calls.adopt);
    ok('nor does it reload the next account\'s app', P.calls.reload === 0, P.calls.reload);
    const Q = phone({ cached: { householdId: 'H1' } });
    await within(Q.ctx.resolveHousehold(USER), 300);
    Q.ctx.auth.currentUser = null;                               // signed out, nobody in yet
    Q.server.open(snap({ householdId: 'H1', pregnancyArchive: [{ id: 'kept' }], pregnancyArchiveAt: 9, push: { tag: 'olive-server' } })); await settle();
    ok('signed out: nothing of it is used', Q.calls.preg.indexOf(9) < 0 && Q.calls.adopt.indexOf('olive-server') < 0, Q.calls);
    // Nothing on this phone yet: the boot waits for the server, and the account can change meanwhile.
    const N = phone({ cached: null });
    const nr = N.ctx.resolveHousehold(USER);
    N.ctx.auth.currentUser = { uid: 'bea' };
    N.server.open(snap({ householdId: 'H9', pregnancyArchive: [{ id: 'kept' }], pregnancyArchiveAt: 9, push: { tag: 'olive-server' } }));
    const nv = await within(nr, 300);
    ok('no copy here: her server answer is not used for the next account either', N.calls.preg.length === 0 && N.calls.adopt.length === 0 && !!nv && nv.v === null, { calls: N.calls, nv });
  }
  console.log('3e. she has just been told she was removed from the family');
  {
    const P = phone({ cached: { householdId: 'H1' } });
    await within(P.ctx.resolveHousehold(USER), 300);
    P.shown.add('ll-access-lost');
    P.server.open(snap({ householdId: null })); await settle();
    ok('the server\'s "no family" does not reload the note away', P.calls.reload === 0, P.calls.reload);
  }
  console.log('4. nothing on this phone yet: the server decides, as before');
  {
    const P = phone({ cached: null });
    const pr = P.ctx.resolveHousehold(USER);
    ok('it waits for the server', (await within(pr, 100)) === null);
    P.server.open(snap({ householdId: 'H3' }));
    const r = await within(pr, 300);
    ok('and returns the family the server names', !!r && r.v === 'H3', r);
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nHOUSEHOLD-FIRST: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
