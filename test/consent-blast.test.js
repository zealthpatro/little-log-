/* Guardian agreement and the shared household record, against the real rules (03, step 1, Dec 2026).
 *
 * This file used to be a probe: it printed PASS for each thing it found the rules allowed, printed FAIL otherwise,
 * and exited 0 either way. tools/gates.js runs it as the consent-blast gate and reads only the exit code, so the
 * gate was green whatever the rules did. Now every row says what the rules are expected to answer, any other
 * answer is a FAIL, and any FAIL exits 1.
 *
 * Three kinds of row:
 *   allow  something a member must be able to do (ordinary saves to the shared record)
 *   deny   a line the rules hold today and must keep holding
 *   open   a line the product means to hold that the rules do not hold yet; the guardian-agreement work (03)
 *          moves it into the rules. Each is graded by what the rules answer TODAY, so the day that work lands
 *          these rows go red here and are moved to `deny` in the same change. --intended grades them as `deny`
 *          now (red until then), for whoever does that work.
 *
 *   cd test && npx firebase emulators:exec --only firestore --project demo-cubby "node consent-blast.test.js"
 *   ... "node consent-blast.test.js --intended"
 *   ... "node consent-blast.test.js --self-test"   a planted wrong expectation must make this file exit nonzero
 */
'use strict';
const { initializeTestEnvironment } = require('@firebase/rules-unit-testing');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const INTENDED = process.argv.includes('--intended');
const PLANT = process.env.CONSENT_BLAST_PLANT === '1';

if (process.argv.includes('--self-test')) {
  /* The same file, run again with one row whose expectation is wrong on purpose. It must exit nonzero and name
     that row: a suite that cannot fail is the bug this change fixes. Then the plain run must exit 0. */
  const env = Object.assign({}, process.env, { CONSENT_BLAST_PLANT: '1' });
  const planted = spawnSync(process.execPath, [__filename], { env, encoding: 'utf8' });
  const named = /FAIL\s+planted:/.test(planted.stdout || '');
  console.log((planted.status !== 0 && named ? '  ok   ' : '  FAIL ') + 'a planted wrong expectation exits ' + planted.status + (named ? ' and is named' : ' (not named)'));
  const plain = spawnSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { CONSENT_BLAST_PLANT: '' }), encoding: 'utf8' });
  console.log((plain.status === 0 ? '  ok   ' : '  FAIL ') + 'the plain run exits ' + plain.status);
  const good = planted.status !== 0 && named && plain.status === 0;
  console.log('\nCONSENT-BLAST SELF-TEST: ' + (good ? 'PASS' : 'FAIL'));
  process.exit(good ? 0 : 1);
}

let pass = 0, fail = 0;
const failed = [];

(async () => {
  const env = await initializeTestEnvironment({
    projectId: 'demo-cubby',
    // Host and port come from FIRESTORE_EMULATOR_HOST, which emulators:exec sets. A hard-coded 8080
    // graded (and cleared) whichever emulator another session had running there.
    firestore: { rules: fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8') },
  });

  const HID = 'H1';
  const OWNER = 'uid_mama', CARE = 'uid_nanny';
  const seed = () => env.withSecurityRulesDisabled(async (c) => {
    await c.firestore().doc('households/' + HID).set({
      ownerId: OWNER,
      members: { [OWNER]: 'owner', [CARE]: 'caregiver' },
      memberInfo: { [OWNER]: { name: 'Meera', relationship: 'mother' }, [CARE]: { name: 'Ana', relationship: 'nanny' } },
      app: {
        babies: [{ id: 'b1', name: 'Ira', dob: '2026-06-01' }],
        meds: [{ id: 'm1', name: 'Amoxicillin' }],
        vaccines: { b1: { bcg: true } },
        illnesses: [{ id: 'i1', what: 'fever' }],
        milestones: [{ id: 's1', what: 'first smile' }],
        photos: [{ photoId: 'p1' }],
        consents: [],
        guardians: null,
      },
    });
  });
  const owner = env.authenticatedContext(OWNER, { email: 'mama@example.com' }).firestore();
  const care = env.authenticatedContext(CARE, { email: 'nanny@example.com' }).firestore();
  const hh = (db) => db.doc('households/' + HID);

  /* One row: fresh record, one write, the rules' answer against what is expected. */
  const row = async (kind, name, write) => {
    await env.clearFirestore();
    await seed();
    let allowed;
    try { await write(); allowed = true; }
    catch (e) {
      if (!/PERMISSION_DENIED|permission-denied|false for/i.test(String((e && e.code) || '') + ' ' + String((e && e.message) || e))) { fail++; failed.push(name); console.log('  FAIL ' + kind + ': ' + name + '  (not a rules answer: ' + String(e && e.message).split('\n')[0] + ')'); return; }
      allowed = false;
    }
    const want = kind === 'allow' ? true : kind === 'deny' ? false : kind === 'open' ? !INTENDED : kind === 'planted' ? false : null;
    if (allowed === want) { pass++; console.log('  ok   ' + kind + ': ' + name + (kind === 'open' ? '  (allowed today; 03 moves this into the rules)' : '')); }
    else { fail++; failed.push(name); console.log('  FAIL ' + kind + ': ' + name + '  (expected ' + (want ? 'allowed' : 'refused') + ', the rules ' + (allowed ? 'allowed it' : 'refused it') + ')'); }
  };

  console.log('\nordinary saves to the shared record');
  await row('allow', 'the owner saves the shared record', () => hh(owner).update({ 'app.milestones': [{ id: 's1', what: 'first smile' }, { id: 's2', what: 'rolled over' }] }));
  await row('allow', 'a caregiver adds a milestone to the shared record', () => hh(care).update({ 'app.milestones': [{ id: 's1', what: 'first smile' }, { id: 's2', what: 'sat up' }] }));

  console.log('\nlines the rules hold today');
  await row('deny', 'a caregiver cannot make herself an owner', () => hh(care).update({ ['members.' + CARE]: 'owner' }));
  await row('deny', 'a caregiver cannot put a pregnancy in the shared record', () => hh(care).update({ 'app.pregnancy': { weeks: 12 } }));

  console.log('\nguardian agreement: meant to be held by the rules, not yet (03)');
  await row('open', 'a caregiver alone empties the shared record', () => hh(care).update({ app: { babies: [], meds: [], vaccines: {}, illnesses: [], milestones: [], photos: [], consents: [], guardians: null } }));
  await row('open', 'a caregiver records a deletion agreement in another member\'s name', () => hh(care).update({
    'app.consents': [{ id: 'c1', type: 'delete', requestedBy: CARE, approvals: [OWNER, CARE], status: 'done', label: 'Delete: everything' }] }));
  await row('open', 'a caregiver changes her own relationship label to a guardian\'s', () => hh(care).update({ ['memberInfo.' + CARE]: { name: 'Ana', relationship: 'mother' } }));

  if (PLANT) {
    console.log('\nplanted (self-test only): an expectation that is wrong on purpose');
    await row('planted', 'planted: the owner saving the shared record is expected to be refused', () => hh(owner).update({ 'app.milestones': [] }));
  }

  await env.cleanup();
  console.log('\n' + pass + ' passed, ' + fail + ' failed' + (INTENDED ? ' (graded as intended: open rows must be refused)' : ''));
  console.log('CONSENT-BLAST: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
