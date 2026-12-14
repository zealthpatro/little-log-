/* A join and her pointer to the family are one write, on the fallback path too (T92).
 *
 * Both joins (the invite link and the email invite) write her users/{uid} pointer inside the join's batch, so an
 * app closed between two writes can never leave her in a family with nothing pointing at it. Each join keeps a
 * fallback for a refusal the first batch meets under rules older than it (a deploy window). Under today's rules
 * the fallback is refused on the emulator by design (a join must spend its invite in the same write), so it is
 * judged here on the real functions, lifted from app/store-firebase.js by name, with Firestore stubbed: the
 * first commit is refused with permission-denied and every write is recorded.
 *
 * Checks, for each join: the first batch carries the pointer; the fallback batch carries the pointer and the
 * household update; nothing writes users/ outside a batch; the pending marker is up while the batch is out and
 * gone once the server has answered.
 *
 *   node test/join-pointer-batch.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
// STORE_FILE: judge another copy (a red-first run against an older tree).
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
const NAMES = ['claimInviteLink', 'claimInviteJoin', 'joinByEmailInvite', 'joinByEmailBatch',
  'pendingKey', 'readPending', 'setPending', 'clearPending', 'familyInviteRef', 'isLinkRowId', 'takeRecordFor'];
const SRC = NAMES.map((n) => lift(STORE, n)).filter(Boolean).join('\n');
ok('app/store-firebase.js has both joins', /function claimInviteLink/.test(SRC) && /function joinByEmailInvite/.test(SRC));

function phone(refuseFirst) {
  const log = { batches: [], loose: [], markerAtCommit: [] }, store = new Map();
  const ref = (p) => ({ path: p, id: p.split('/').pop(),
    collection: (c) => ({ doc: (id) => ref(p + '/' + c + '/' + id) }),
    set: (d) => { log.loose.push(['set', p, d]); return Promise.resolve(); },
    update: (d) => { log.loose.push(['update', p, d]); return Promise.resolve(); } });
  let commits = 0;
  const ctx = {
    console: { warn() {}, log() {} }, Object, JSON, Promise, String,
    window: { LL: {} },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    firebase: { firestore: { FieldPath: function (a, b) { this.parts = [a, b]; }, FieldValue: { delete: () => '<delete>' } } },
    RECORD_OWNER: 'cubby-record-owner',   // T101: a join takes this phone's record before its write
    memberUpdate: (u, role) => ({ ['members.' + u.uid]: role }),
    writeOwnMemberEmail() {},
    db: {
      collection: (c) => ({ doc: (id) => ref(c + '/' + id) }),
      batch: () => {
        const ops = [];
        const b = { update: (r) => { ops.push(['update', r.path]); return b; }, set: (r, d) => { ops.push(['set', r.path, d]); return b; },
          delete: (r) => { ops.push(['delete', r.path]); return b; },
          commit: () => {
            log.batches.push(ops); log.markerAtCommit.push(store.get('cubby-pending:u1') || null);
            commits++;
            return (refuseFirst && commits === 1) ? Promise.reject({ code: 'permission-denied' }) : Promise.resolve();
          } };
        return b;
      } },
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { ctx, log, store };
}
const USER = { uid: 'u1', email: 'mona@example.test', displayName: 'Mona' };
const pointerIn = (ops, hid) => ops.some((o) => o[0] === 'set' && o[1] === 'users/u1' && o[2] && o[2].householdId === hid);
const hhIn = (ops, hid) => ops.some((o) => o[0] === 'update' && o[1] === 'households/' + hid);
const looseUsers = (log) => log.loose.filter((w) => /^users\//.test(w[1]));

(async () => {
  for (const [name, run] of [
    ['link join', (P) => P.ctx.claimInviteLink({ token: 'tok1', householdId: 'H1', role: 'caregiver', rowId: 'r_AAAAAAAAAAAAAAAA' }, USER)],
    ['email join', (P) => P.ctx.joinByEmailInvite(USER, { householdId: 'H1', role: 'caregiver', hasFamily: true }, { name: 'Mona', email: USER.email })],
  ]) {
    console.log(name + ', the first batch accepted');
    {
      const P = phone(false);
      const r = await run(P);
      ok(name + ': one batch, with her pointer in it', P.log.batches.length === 1 && pointerIn(P.log.batches[0], 'H1') && hhIn(P.log.batches[0], 'H1'), P.log.batches);
      ok(name + ': nothing writes users/ outside a batch', looseUsers(P.log).length === 0, looseUsers(P.log));
      ok(name + ': the pending marker was up while the batch was out', /"kind":"join"/.test(P.log.markerAtCommit[0] || '') && /"hid":"H1"/.test(P.log.markerAtCommit[0] || ''), P.log.markerAtCommit);
      ok(name + ': and is gone once it landed', !P.store.has('cubby-pending:u1'), [...P.store.keys()]);
      if (name === 'link join') ok(name + ': reports the join', r === true, r);
    }
    console.log(name + ', the first batch refused (rules older than it): the fallback');
    {
      const P = phone(true);
      const r = await run(P);
      const fb = P.log.batches[1] || [];
      ok(name + ': the fallback is one batch, with the household update', P.log.batches.length === 2 && hhIn(fb, 'H1'), P.log.batches);
      ok(name + ': and her pointer in that same batch', pointerIn(fb, 'H1'), fb);
      ok(name + ': nothing writes users/ outside a batch', looseUsers(P.log).length === 0, looseUsers(P.log));
      ok(name + ': the marker is still up for the fallback', /"kind":"join"/.test(P.log.markerAtCommit[1] || ''), P.log.markerAtCommit);
      ok(name + ': and gone once it landed', !P.store.has('cubby-pending:u1'), [...P.store.keys()]);
      if (name === 'link join') ok(name + ': reports the join', r === true, r);
    }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('JOIN-POINTER-BATCH: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
