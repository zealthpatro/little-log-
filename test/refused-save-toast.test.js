/* When a save is refused, she is told, once, in Cubby's voice.
 *
 * The measurement for the app-opening work (Nov 2026) never saw the refused-save toast fire in any boot
 * run, so this proves it is reachable on the real code path and holds DESIGN.md §A7: warm, brief,
 * second person, no jargon, sentence case, no em-dash. pushNow and its helpers are lifted out of
 * app/store-firebase.js by name (as test/quick-close.test.js does) and a write is refused with
 * permission-denied, the code a removed member's phone gets. gh/main 747bfdfe said "Cubby wasn’t
 * allowed to save that", which speaks about Cubby in a rules engine's terms.
 *
 *   node test/refused-save-toast.test.js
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
const NAMES = ['stableStringify', 'sharedSettings', 'appBlobFromState', 'stripMeta', 'authorToWrite', 'hhSig', 'holdPendingBlobEdits', 'pushNow',
  'evCanon', 'noteEvWrite', 'settleEvWrite', 'outboxKey', 'buildOutbox', 'saveOutbox', 'dropOutbox', 'errText', 'markerAge', 'deletingHere'];
const parts = NAMES.map((n) => [n, lift(STORE, n)]);
const missing = parts.filter((p) => !p[1]).map((p) => p[0]);
ok('app/store-firebase.js has the functions this judges', !missing.length, missing);
if (missing.length) { console.log('\nREFUSED-SAVE-TOAST: FAIL'); process.exit(1); }
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };

function phone(srcParts, deleting, beatAgeMs) {
  const writes = [], toasts = [], rechecks = [];
  const pending = (rec) => new Promise((res, rej) => { rec.land = res; rec.refuse = rej; writes.push(rec); });
  const ctx = {
    state: { events: [{ id: 'eA', type: 'diaper', kind: 'wet', time: 5000, authorId: 'olive' }], meds: [], babies: [], settings: {} },
    knownEvents: {}, serverAuthor: {}, unackedEv: {}, blobOut: 0, outboxSaved: false, replayEv: null, replayHold: null, blobBase: null,
    pushTimer: null, pushWhenHydrated: false, hhHydrated: true, lastHhSig: null, pregOwner: null,
    auth: { currentUser: { uid: 'olive' } },
    window: { LL: { role: 'caregiver', members: { olive: 'caregiver' }, memberInfo: {}, serverTimestamp: () => 'TS' }, toast: (m) => toasts.push(m) },
    navigator: { onLine: true },
    deletingAccount: !!deleting,   // this tab is deleting the account: the same signal the re-check stands down for
    hhRef: { id: 'h1', update: (upd) => pending({ kind: 'blob', upd }) },
    eventsRef: { doc: (id) => ({ set: (d) => pending({ kind: 'set', id, d }), delete: () => pending({ kind: 'delete', id }) }) },
    docKey: (id) => String(id),
    DELETING: 'cubby-deleting:', BEAT_FOR: 15000,   // the heartbeat another tab of hers keeps while it deletes (T106)
    localStorage: { getItem: (k) => (beatAgeMs !== undefined && k === 'cubby-deleting:olive' ? String(Date.now() - beatAgeMs) : null), setItem() {}, removeItem() {} },
    recheckMembership: (force) => rechecks.push(force),   // r3.3: a refusal asks at once, forced past the 30 s throttle
    isConnErr: () => false,   // the connection branch of errText is not what this judges
    ensureMaternalListeners() {}, syncPregJourney: () => Promise.resolve(), syncMaternal: () => Promise.resolve(), syncPregArchive: () => Promise.resolve(),
    setTimeout: () => 99, clearTimeout() {}, console: { warn() {}, log() {} }, Promise, JSON, Object, Date, Math, String,
  };
  vm.createContext(ctx);
  vm.runInContext((srcParts || parts).map((p) => p[1]).join('\n'), ctx);
  return { ctx, writes, toasts, rechecks };
}
// §A7, as a reader would check it. Each rule is one a refused-save message has broken somewhere before.
function voice(t) {
  const bad = [];
  if (!t) return ['no message'];
  if (/[—–]/.test(t)) bad.push('em or en dash');
  if (t.length > 110) bad.push('longer than a toast can hold (' + t.length + ')');
  if (!/\byou(?:’|')?(?:ve|re|r)?\b|\byour\b/i.test(t)) bad.push('not spoken to her');
  if (/\b(?:allowed|permission|denied|error|failed|rules?|unauthori[sz]ed|forbidden)\b/i.test(t)) bad.push('jargon or blame');
  if (/!/.test(t)) bad.push('exclamation');
  const words = t.split(/\s+/).slice(1).filter((w) => /^[A-Z][a-z]/.test(w) && !/^(Cubby|I)\b/.test(w));
  const afterStop = t.split(/[.?]\s+/).slice(1).map((x) => x.split(/\s+/)[0]);
  if (words.some((w) => afterStop.indexOf(w) < 0)) bad.push('not sentence case: ' + words.join(' '));
  return bad;
}

(async () => {
  console.log('1. a refused save, on the real push');
  const p = phone();
  p.ctx.pushTimer = 7;
  const done = p.ctx.pushNow();
  await settle();
  const w = p.writes.find((x) => x.kind === 'set' && x.id === 'eA');
  ok('the entry write was issued', !!w, p.writes.map((x) => x.kind + ':' + (x.id || '')));
  if (w) w.refuse(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }));
  p.writes.filter((x) => x !== w).forEach((x) => x.land && x.land());
  try { await done; } catch (e) {}
  await settle();
  const said = p.toasts.filter((t) => !/sync/i.test(t));
  ok('she is told, once', said.length === 1, p.toasts);
  const t = said[0] || '';
  ok('in Cubby\'s voice (DESIGN.md §A7)', voice(t).length === 0, { text: t, broken: voice(t) });
  ok('it names the one thing that helps', /sign out and back in/i.test(t), t);
  ok('and it is not the offline or try-again message', !/offline|try again/i.test(t), t);
  console.log('2. the same refusal reaching a screen (errText)');
  const e = p.ctx.errText({ code: 'permission-denied' }, 'fallback');
  ok('in the same voice', voice(e).length === 0, { text: e, broken: voice(e) });
  console.log('3. the voice check can fail');
  ok('it refuses the old wording', voice('Cubby wasn’t allowed to save that. If you’ve been removed from this circle, sign out and back in.').length > 0);
  ok('and an em-dash', voice('That didn’t save — sign out and back in, you can').length > 0);
  console.log('4. a refused save asks whether she is still a member (deletion watchdog, r3.3)');
  /* One refusal, on the NEXT write this push makes (never an earlier one: section 1's write is already refused, and
     finding it again refuses nothing, so the second push would land and the row below could never fail). It says
     whether a refusal really happened: the push's fail count went up by one. */
  const refuse = async (ph, err) => {
    const from = ph.writes.length, f0 = ph.ctx.pushNow._fails || 0;
    ph.ctx.pushTimer = 7;
    const d = ph.ctx.pushNow();
    await settle();
    const wr = ph.writes.slice(from).find((x) => x.kind === 'set' && x.id === 'eA');
    if (wr) wr.refuse(err);
    ph.writes.slice(from).filter((x) => x !== wr).forEach((x) => x.land && x.land());
    try { await d; } catch (e2) {}
    await settle();
    return { issued: !!wr, fails: (ph.ctx.pushNow._fails || 0) - f0 };
  };
  const DENIED = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
  ok('the refusal in section 1 asked once, forced', p.rechecks.length === 1 && p.rechecks[0] === true, p.rechecks);
  const second = await refuse(p, DENIED);   // a second refusal on the same phone, inside the 2 minute gate
  ok('the second refusal really happened (a new write, refused, one more failure)', second.issued && second.fails === 1, second);
  ok('a second refusal inside 2 minutes does not ask again', p.rechecks.length === 1, p.rechecks);
  const off = phone();
  const offOut = await refuse(off, Object.assign(new Error('unavailable'), { code: 'unavailable' }));
  ok('the transient failure really happened (a new write, refused, one failure)', offOut.issued && offOut.fails === 1, offOut);
  ok('an offline or transient failure never asks', off.rechecks.length === 0 && off.toasts.length === 1, { r: off.rechecks, t: off.toasts });
  console.log('5. the same rows go red on a planted break (each break is a copy of pushNow with one change)');
  const CALL = 'if (denied) recheckMembership(true);', GATE_END = '      // Offline/transient errors back off gently';
  const push = parts.find((x) => x[0] === 'pushNow')[1];
  ok('the line to move or cut is in pushNow, once, and so is the line after the gate', push.split(CALL).length === 2 && push.split(GATE_END).length === 2);
  const broken = (fn) => parts.map((x) => (x[0] === 'pushNow' ? [x[0], fn(x[1])] : x));
  // The two refusals in a row, as row 4 judges them: how many asks each one left behind.
  const twoRefusals = async (srcParts) => {
    const ph = phone(srcParts);
    const a = await refuse(ph, DENIED), asksAfterFirst = ph.rechecks.length;
    const b = await refuse(ph, DENIED);
    return { really: a.issued && a.fails === 1 && b.issued && b.fails === 1, first: asksAfterFirst, total: ph.rechecks.length };
  };
  const real = await twoRefusals();
  ok('as built: the first refusal asks, the second (inside 2 minutes) does not', real.really && real.first === 1 && real.total === 1, real);
  // Break A: the call moved OUT of the 2 minute gate, so every refusal asks. Row 4 must see a second ask.
  const outside = await twoRefusals(broken((src) => src.replace('\n        ' + CALL, '').replace(GATE_END, '      ' + CALL + '\n' + GATE_END)));
  ok('planted break A (call outside the 2 minute gate): the second refusal asks again, so row 4 would FAIL', outside.really && outside.first === 1 && outside.total === 2, outside);
  // Break B: the call cut out. Row 1 (the section 1 refusal asked once) must see no ask.
  const cut = await twoRefusals(broken((src) => src.replace(CALL, '')));
  ok('planted break B (call cut out): a refusal asks nothing, so the section 1 row would FAIL', cut.really && cut.total === 0, cut);
  // Break C: the stand-down cut out, so a deleting tab says the removal line. Row 6 must see a toast.
  const GUARD = 'if (!deletingHere(auth.currentUser)) window.toast';
  ok('the stand-down is in pushNow, once', push.split(GUARD).length === 2);
  console.log('6. a tab that is deleting the account stays quiet about removal, and still asks');
  const oneRefusal = async (srcParts, deleting, beatAgeMs) => {
    const ph = phone(srcParts, deleting, beatAgeMs);
    const r = await refuse(ph, DENIED);
    return { really: r.issued && r.fails === 1, toasts: ph.toasts.length, asks: ph.rechecks.length };
  };
  const quiet = await oneRefusal(undefined, true);
  ok('deleting: the refusal happened, no removal toast, and the forced ask still went out', quiet.really && quiet.toasts === 0 && quiet.asks === 1, quiet);
  const loud = await oneRefusal(undefined, false);
  ok('companion, not deleting: the same refusal says the removal line', loud.really && loud.toasts === 1 && loud.asks === 1, loud);
  const noGuard = await oneRefusal(broken((src) => src.replace(GUARD, 'if (true) window.toast')), true);
  ok('planted break C (stand-down cut out): a deleting tab toasts, so the row above would FAIL', noGuard.really && noGuard.toasts === 1, noGuard);
  // Her deletion in ANOTHER tab of hers: this tab's own flag is false, a fresh beat is in the shared storage.
  const otherTab = await oneRefusal(undefined, false, 2000);
  ok('another tab is deleting (a 2 s old beat, own flag false): the refusal happened, no removal toast, the ask still went out', otherTab.really && otherTab.toasts === 0 && otherTab.asks === 1, otherTab);
  const stale = await oneRefusal(undefined, false, 20000);
  ok('companion, a beat 20 s old is not believed: the same refusal says the removal line', stale.really && stale.toasts === 1 && stale.asks === 1, stale);
  const bareFlag = await oneRefusal(broken((src) => src.replace(GUARD, 'if (!deletingAccount) window.toast')), false, 2000);
  ok('planted break D (bare deletingAccount, as before): the other tab\'s beat is ignored and it toasts, so the row above would FAIL', bareFlag.really && bareFlag.toasts === 1, bareFlag);
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nREFUSED-SAVE-TOAST: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
