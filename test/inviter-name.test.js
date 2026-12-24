/* A link invite is signed with the sender's own first name, not the bear label (TestFlight, 2 Dec 2026).
 *
 * A father invited his partner by link and her landing page said "Papa Bear invited you". The link doc
 * took invitedByName from nameForUid, which leads with memberInfo.relationship, the label the circle uses
 * for each other inside the app. The email invite already used inviterName(), which leads with the name.
 * The worker's /api/invite-peek hands the stored string to app/landing.js as it is, so the fix belongs at
 * the one place the link doc is written.
 *
 * Static, no browser and no emulator: it lifts nameForUid, inviterName and the exact `invitedByName:`
 * expression out of createInviteLink in app/store-firebase.js and evaluates them in a vm against stubbed
 * auth and memberInfo, so what is graded is the expression that ships, not a copy of it. The Firestore
 * rules put no constraint on the value (they only fix it once written), so a string is all it must be.
 *
 *   node test/inviter-name.test.js
 *   node test/inviter-name.test.js --self-test   stage the old expression and require it to go red
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'app', 'store-firebase.js'), 'utf8');
const IDX = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
const SELF = process.argv.includes('--self-test');

function fnSource(src, name) {
  const head = 'function ' + name + '(';
  const i = src.indexOf(head);
  if (i < 0) throw new Error('cannot find ' + head);
  let depth = 0, k = src.indexOf('{', i);
  for (; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(i, k + 1);
}
// The expression assigned to invitedByName inside createInviteLink's linkDoc, up to the end of its line.
function linkExpr(src) {
  const a = src.indexOf('window.LL.createInviteLink = async function');
  if (a < 0) throw new Error('cannot find createInviteLink');
  const b = src.indexOf('var linkDoc = {', a);
  const c = src.indexOf('};', b);
  const doc = src.slice(b, c);
  const m = /\n\s*invitedByName:\s*(.+?),\s*\n/.exec(doc);
  if (!m) throw new Error('cannot find invitedByName in the link doc');
  return m[1];
}

function grade(src, label) {
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x) : '')); } };
  console.log(label);
  const code = fnSource(src, 'nameForUid') + '\n' + fnSource(src, 'inviterName') + '\n';
  const expr = linkExpr(src);
  const run = (user, info) => {
    const ctx = { window: { LL: { memberInfo: info } }, auth: { currentUser: user } };
    vm.createContext(ctx);
    vm.runInContext(code + 'var u = auth.currentUser; var __out = (' + expr + ');', ctx);
    return ctx.__out;
  };
  const greetCode = fnSource(IDX, 'myFirstName');
  const greet = (user, info) => { const ctx = { window: { LL: { memberInfo: info, auth: { currentUser: user } } } }; vm.createContext(ctx); vm.runInContext(greetCode + '; var __g = myFirstName();', ctx); return ctx.__g; };
  const U = { uid: 'u1', displayName: 'Sam Rivers' };
  ok('a father with a name and a bear label is signed with his first name',
    run(U, { u1: { name: 'Sam Rivers', relationship: 'Papa Bear' } }) === 'Sam', run(U, { u1: { name: 'Sam Rivers', relationship: 'Papa Bear' } }));
  ok('no name in the circle yet: the first word of the sign-in name',
    run(U, { u1: { relationship: 'Mama Bear' } }) === 'Sam', run(U, { u1: { relationship: 'Mama Bear' } }));
  ok('neither: the bear label, rather than an unsigned invite',
    run({ uid: 'u1', displayName: '' }, { u1: { relationship: 'Mama Bear' } }) === 'Mama Bear');
  ok('nothing at all: an empty string, never undefined',
    run({ uid: 'u1', displayName: '' }, {}) === '', run({ uid: 'u1', displayName: '' }, {}));
  const H = { uid: 'u1', email: 'sarah.j.smith1987@example.com', displayName: 'sarah.j.smith1987' };
  ok('an email handle is not a name: the bear label signs her invite',
    run(H, { u1: { name: 'sarah.j.smith1987', relationship: 'Mama Bear' } }) === 'Mama Bear', run(H, { u1: { name: 'sarah.j.smith1987', relationship: 'Mama Bear' } }));
  ok('(companion) a real name she typed still leads, whatever her address',
    run(H, { u1: { name: 'Sarah Jones', relationship: 'Mama Bear' } }) === 'Sarah', run(H, { u1: { name: 'Sarah Jones', relationship: 'Mama Bear' } }));
  ok('the greeting (myFirstName) skips the handle the same way', greet(H, { u1: { name: 'sarah.j.smith1987', relationship: 'Mama Bear' } }) === 'Mama Bear' && greet(H, { u1: { name: 'Sarah Jones' } }) === 'Sarah',
    [greet(H, { u1: { name: 'sarah.j.smith1987', relationship: 'Mama Bear' } }), greet(H, { u1: { name: 'Sarah Jones' } })]);
  ok('the link and the email invite say the same name (one rule, inviterName)', /^inviterName\(\)$/.test(expr.trim()), expr);
  console.log(`  ${pass} passed, ${fail} failed`);
  return fail;
}

let failed = 0;
if (SELF) {
  // The expression that shipped before this fix. It must go red, or this test proves nothing.
  const OLD = "invitedByName: nameForUid(u.uid) || (u.displayName || '').split(' ')[0] || '',";
  const staged = SRC.replace(/\n(\s*)invitedByName:\s*inviterName\(\),\s*\n/, (m, sp) => '\n' + sp + OLD + '\n');
  if (staged === SRC) { console.log('self-test: could not stage the old expression'); process.exit(1); }
  const redFails = grade(staged, 'self-test: the old nameForUid expression, staged');
  if (!redFails) { console.log('self-test FAILED: the staged old expression passed'); process.exit(1); }
  console.log('self-test: the old expression went red (' + redFails + ' failed), as it must\n');
}
failed += grade(SRC, 'app/store-firebase.js as it is');
process.exit(failed ? 1 : 0);
