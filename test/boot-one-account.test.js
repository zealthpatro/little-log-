/* A boot answers only the account it started for.
 *
 * The signed-in account can change while a boot is still reading (a sign-in link opened during
 * "Setting things up…"). Whatever the account before gets back after that is not used: not its user doc
 * (pregnancy archive, reminder choices), not its invite offers, not its household (startSync), and not its
 * errors (the door shown over the new account). The new account's own boot runs as usual.
 *
 * Judged on the real code lifted from app/store-firebase.js by name: sameAccount, resolveHousehold, and the
 * onAuthStateChanged handler. Firestore is stubbed and every read is held open until the test lets it go.
 *
 *   node test/boot-one-account.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
const STORE = fs.readFileSync(process.env.STORE_JS || path.join(__dirname, '..', 'app', 'store-firebase.js'), 'utf8');

function block(src, from) {
  let i = src.indexOf('{', from), depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(from, j + 1);
  }
  return null;
}
function lift(src, name) {
  const m = new RegExp('\\n\\s*(?:async\\s+)?function ' + name + '\\s*\\(').exec(src);
  return m ? block(src, m.index) : null;
}
const HANDLER_AT = STORE.indexOf('auth.onAuthStateChanged(async function (user)');
const HANDLER = HANDLER_AT >= 0 ? block(STORE, STORE.indexOf('async function', HANDLER_AT)) : null;
// readUserDoc and lookForOffers exist once the boot reads her users doc from this phone's copy (PR #35);
// they are lifted when present, so this judges main and that branch alike.
const SRC = ['sameAccount', 'readUserDoc', 'lookForOffers', 'resolveHousehold', 'phoneFullCard'].map((n) => lift(STORE, n)).filter(Boolean).join('\n');
ok('app/store-firebase.js has resolveHousehold and the auth handler', /function resolveHousehold/.test(SRC) && !!HANDLER);

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
// Every wait is bounded: a boot that goes on to its next read must FAIL here, never end the run silently.
const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r('(still waiting)'), ms))]);
const held = () => { let open; const p = new Promise((r) => { open = r; }); p.open = open; return p; };
const snap = (d) => ({ exists: !!d, data: () => Object.assign({}, d) });
const OLIVE = { uid: 'olive', email: 'olive@example.test' };

function phone() {
  const reads = { users: held(), invite: held(), offers: held(), link: held() };
  const calls = { preg: [], adopt: [], sync: [], signIn: [], conn: 0 };
  const ctx = {
    console: { warn() {}, log() {}, error() {} }, Object, JSON, Promise, Error,
    window: { LL: { householdId: null }, cubbyAdoptRemindPrefs(sp) { calls.adopt.push(sp && sp.tag); } },
    auth: { currentUser: OLIVE },
    document: { getElementById: () => null },
    localStorage: { setItem() {} }, sessionStorage: { getItem: () => null, removeItem() {} },
    db: { collection: (c) => ({ doc: () => ({ get: () => (c === 'users' ? reads.users : reads.invite), set: () => Promise.resolve() }) }) },
    readInviteOffers: () => reads.offers, readInviteLink: () => reads.link, joinToken: () => null,
    applyPregArchive(uid, d) { calls.preg.push(uid); },
    drainPending: () => Promise.resolve(null), settlePending() {},   // T92: nothing on its way here
    teardown() {}, showSignIn(m) { calls.signIn.push(m); }, showStatus() {}, bootStep() {}, ensureConfigListener() {}, signinTrack() {},
    startSync(hid, user) { calls.sync.push(hid + ':' + user.uid); },
    isConnErr: () => false, showConnTrouble() { calls.conn++; return true; }, errText: (e, d) => d,
    signInNote: '',
    syncUid: null,   // the store's own closure variable: whose family this memory holds (the widget switch wipe reads it)
    signedInAs: '', takeRecordFor() { return true; }, releaseDevicePushNoWrite() {},   // T101: who signed in on this page; the record's owner
  };
  vm.createContext(ctx);
  vm.runInContext(SRC + '\nvar onAuth = ' + HANDLER + ';', ctx);
  return { ctx, reads, calls, signInAs(u) { ctx.auth.currentUser = u; } };
}

(async () => {
  console.log('1. her user doc arrives after another account signed in');
  {
    const P = phone();
    const r = P.ctx.resolveHousehold(OLIVE);
    P.signInAs({ uid: 'bea' });
    P.reads.users.open(snap({ householdId: 'H1', push: { tag: 'olive' } }));
    const hid = await within(r, 300);
    ok('her pregnancy archive is not applied', P.calls.preg.length === 0, P.calls.preg);
    ok('nor her reminder choices', P.calls.adopt.length === 0, P.calls.adopt);
    ok('and no household is named for her', hid === null, hid);
    const Q = phone();
    const r2 = Q.ctx.resolveHousehold(OLIVE);
    Q.signInAs(null);
    Q.reads.users.open(snap({ householdId: 'H1', push: { tag: 'olive' } }));
    await within(r2, 300);
    ok('signed out meanwhile: the same', Q.calls.preg.length === 0 && Q.calls.adopt.length === 0, Q.calls);
  }
  console.log('2. her invite offers arrive after another account signed in');
  {
    const P = phone();
    const r = P.ctx.resolveHousehold(OLIVE);
    P.reads.users.open(snap({ householdId: 'H1' })); await settle();
    P.signInAs({ uid: 'bea' });
    P.reads.invite.open(snap(null)); P.reads.offers.open([{ householdId: 'H2' }]); P.reads.link.open({ householdId: 'H3' });
    await within(r, 300); await settle();
    ok('no offer of hers is left for the next account to be asked', !P.ctx.window.LL.pendingInvite, P.ctx.window.LL.pendingInvite);
  }
  {
    const P = phone();
    const r = P.ctx.resolveHousehold(OLIVE);
    P.reads.users.open(snap({ householdId: 'H1' })); await settle();
    P.reads.invite.open(snap(null)); P.reads.offers.open([]); await settle();
    P.signInAs({ uid: 'bea' });
    P.reads.link.open({ householdId: 'H3' });
    await within(r, 300); await settle();
    ok('nor the family her invite link names', !P.ctx.window.LL.pendingInvite, P.ctx.window.LL.pendingInvite);
  }
  console.log('3. the boot of the account before stops');
  {
    const P = phone();
    P.ctx.resolveHousehold = () => new Promise((res) => setTimeout(() => { P.signInAs({ uid: 'bea' }); res('H1'); }, 5));
    await within(P.ctx.onAuth(OLIVE), 300); await settle();
    ok('her household is not started under the next account', P.calls.sync.length === 0, P.calls.sync);
    const Q = phone();
    Q.ctx.resolveHousehold = () => new Promise((res, rej) => setTimeout(() => { Q.signInAs({ uid: 'bea' }); rej(Object.assign(new Error('refused'), { code: 'permission-denied' })); }, 5));
    await within(Q.ctx.onAuth(OLIVE), 300); await settle();
    ok('and its failure does not put the door up over the next account', Q.calls.signIn.length === 0 && Q.calls.conn === 0, Q.calls);
  }
  console.log('4. nothing changed: her boot runs as before');
  {
    const P = phone();
    P.ctx.resolveHousehold = () => Promise.resolve('H1');
    await P.ctx.onAuth(OLIVE); await settle();
    ok('her household starts', P.calls.sync.length === 1 && P.calls.sync[0] === 'H1:olive', P.calls.sync);
    const Q = phone();
    const r = Q.ctx.resolveHousehold(OLIVE);
    Q.reads.users.open(snap({ householdId: 'H1', push: { tag: 'olive' } })); await settle();
    Q.reads.invite.open(snap(null)); Q.reads.offers.open([{ householdId: 'H2' }]);
    const hid = await within(r, 300); await settle();
    ok('her doc, choices and offer are all used', hid === 'H1' && Q.calls.preg[0] === 'olive' && Q.calls.adopt[0] === 'olive'
      && Q.ctx.window.LL.pendingInvite && Q.ctx.window.LL.pendingInvite.householdId === 'H2', { hid, calls: Q.calls, inv: Q.ctx.window.LL.pendingInvite });
    const R = phone();
    R.ctx.resolveHousehold = () => Promise.reject(Object.assign(new Error('refused'), { code: 'permission-denied' }));
    await R.ctx.onAuth(OLIVE); await settle();
    ok('her own failure still shows her the door', R.calls.signIn.length === 1, R.calls);
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nBOOT-ONE-ACCOUNT: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
