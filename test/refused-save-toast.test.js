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
const NAMES = ['stableStringify', 'sharedSettings', 'appBlobFromState', 'stripMeta', 'authorToWrite', 'hhSig', 'holdPendingBlobEdits', 'pushNow', 'saveFailed',
  'evCanon', 'noteEvWrite', 'settleEvWrite', 'outboxKey', 'buildOutbox', 'holder', 'saveOutbox', 'dropOutbox', 'errText', 'timerMoves'];
const parts = NAMES.map((n) => [n, lift(STORE, n)]);
const missing = parts.filter((p) => !p[1]).map((p) => p[0]);
ok('app/store-firebase.js has the functions this judges', !missing.length, missing);
if (missing.length) { console.log('\nREFUSED-SAVE-TOAST: FAIL'); process.exit(1); }
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };

function phone() {
  const writes = [], toasts = [];
  const pending = (rec) => new Promise((res, rej) => { rec.land = res; rec.refuse = rej; writes.push(rec); });
  const ctx = {
    state: { events: [{ id: 'eA', type: 'diaper', kind: 'wet', time: 5000, authorId: 'olive' }], meds: [], babies: [], settings: {} },
    knownEvents: {}, serverAuthor: {}, unackedEv: {}, blobOut: 0, outboxSaved: false, replayEv: null, replayHold: null, blobBase: null,
    replayLater: null, blobHeld: 0, askTurn: 0, asking: false, askFails: 0, askTimer: null, leavingNow: false, outboxAt: '', outboxFrom: 'me', placeGone: false, hhAppSer: null, askFamily() {}, deletingHere: () => false,
    pushTimer: null, pushWhenHydrated: false, hhHydrated: true, lastHhSig: null, pregOwner: null,
    auth: { currentUser: { uid: 'olive' } }, signedInAs: 'olive',
    window: { LL: { role: 'caregiver', members: { olive: 'caregiver' }, memberInfo: {}, serverTimestamp: () => 'TS' }, toast: (m) => toasts.push(m) },
    navigator: { onLine: true },
    hhRef: { id: 'h1', update: (upd) => pending({ kind: 'blob', upd }) },
    eventsRef: { doc: (id) => ({ set: (d) => pending({ kind: 'set', id, d }), delete: () => pending({ kind: 'delete', id }) }) },
    docKey: (id) => String(id),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    isConnErr: () => false,   // the connection branch of errText is not what this judges
    ensureMaternalListeners() {}, syncPregJourney: () => Promise.resolve(), syncMaternal: () => Promise.resolve(), syncPregArchive: () => Promise.resolve(),
    setTimeout: () => 99, clearTimeout() {}, console: { warn() {}, log() {} }, Promise, JSON, Object, Date, Math, String,
  };
  vm.createContext(ctx);
  vm.runInContext(parts.map((p) => p[1]).join('\n'), ctx);
  return { ctx, writes, toasts };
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
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nREFUSED-SAVE-TOAST: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
