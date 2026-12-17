'use strict';
// Cross-account emulator test for firestore.rules. Run via `npm run test:rules` (see README.md).
// Verifies the tightened household update rule: the memberInfo lock + the app-blob maternal-data
// guard block tampering, without breaking a normal app save or a legacy-blob household.
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, setDoc, updateDoc, getDoc, deleteDoc, writeBatch, collection, getDocs } = require('firebase/firestore');

const RULES = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');

// Mirrors appBlobFromState() in app/store-firebase.js — the only keys a real client ever writes.
function cleanApp(extra) {
  return Object.assign({
    babies: [], settings: {}, milestones: [], meds: [], vaccines: {}, illnesses: [],
    photos: [], handoff: null, den: null, consents: [], guardians: null, timers: {}
  }, extra || {});
}

const results = { pass: 0, fail: 0 };
async function check(name, p) {
  try { await p; results.pass++; console.log('  ✓ ' + name); }
  catch (e) { results.fail++; console.log('  ✗ ' + name + '   (' + ((e && e.message) || e) + ')'); }
}

(async () => {
  const env = await initializeTestEnvironment({ projectId: 'demo-cubby', firestore: { rules: RULES } });
  await env.clearFirestore();

  // Seed (rules disabled): H = clean blob; HL = a household whose stored blob still holds a legacy
  // pregnancy key (pre Item 7), to prove that does not block unrelated edits.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'households/H'), {
      ownerId: 'O', members: { O: 'owner', C: 'caregiver' },
      memberInfo: {
        O: { name: 'Mom', relationship: 'Mama Bear', email: 'o@x.com' },
        C: { name: 'Dad', relationship: 'Papa Bear', email: 'c@x.com' }
      },
      app: cleanApp()
    });
    await setDoc(doc(db, 'households/HL'), {
      ownerId: 'O', members: { O: 'owner', C: 'caregiver' },
      memberInfo: { O: { name: 'Mom' }, C: { name: 'Dad' } },
      app: cleanApp({ pregnancy: { weeks: 20 } })
    });
    await setDoc(doc(db, 'invites/inv@x.com'), { householdId: 'H' }); // pending invite for the join test
    await setDoc(doc(db, 'invites/att@x.com'), { householdId: 'HA' }); // attacker's own-household invite (redirect test)
    await setDoc(doc(db, 'households/HA'), { ownerId: 'ATT', members: { ATT: 'owner' }, memberInfo: { ATT: { name: 'Attacker' } }, app: cleanApp() });
    // Subcollection docs for the authorship / immutability tests.
    await setDoc(doc(db, 'households/H/events/e-own'), { type: 'feed', time: 1, authorId: 'C' });
    await setDoc(doc(db, 'households/H/events/e-mom'), { type: 'feed', time: 2, authorId: 'O' });
    await setDoc(doc(db, 'households/H/photos/p-own'), { data: 'x', authorId: 'C' });
    await setDoc(doc(db, 'households/H/photos/p-mom'), { data: 'x', authorId: 'O' });
    await setDoc(doc(db, 'households/H/notes/n-priv'), { text: 'secret', audience: 'O', createdBy: 'C', pinned: false });
    await setDoc(doc(db, 'invites/co@x.com'), { householdId: 'H', role: 'owner' }); // a legit owner-set co-owner invite (SEC-3 positive)
    await setDoc(doc(db, 'households/H/events/e-legacy'), { type: 'feed', time: 5 }); // pre-authorId legacy event (SEC-4 tolerance)
    await setDoc(doc(db, 'households/H/photos/p-keep'), { data: 'x', authorId: 'C' });  // for the keep-authorId update test
  });

  const C = env.authenticatedContext('C', { email: 'c@x.com', email_verified: true }).firestore(); // caregiver
  const O = env.authenticatedContext('O', { email: 'o@x.com', email_verified: true }).firestore(); // owner
  const S = env.authenticatedContext('S', { email: 's@x.com', email_verified: true }).firestore(); // stranger
  const INV = env.authenticatedContext('INV', { email: 'inv@x.com', email_verified: true }).firestore(); // invited, not yet a member

  console.log('\nLegit writes (must SUCCEED):');
  await check('caregiver writes app blob (normal persist)', assertSucceeds(updateDoc(doc(C, 'households/H'), { app: cleanApp() })));
  await check('caregiver edits OWN memberInfo', assertSucceeds(updateDoc(doc(C, 'households/H'), { 'memberInfo.C.relationship': 'Driver' })));
  await check('owner writes app blob', assertSucceeds(updateDoc(doc(O, 'households/H'), { app: cleanApp() })));
  await check('owner edits another member memberInfo (remove/rename flow)', assertSucceeds(updateDoc(doc(O, 'households/H'), { 'memberInfo.C.relationship': 'Caregiver' })));
  await check('caregiver edits OWN memberInfo on a LEGACY-pregnancy-blob household', assertSucceeds(updateDoc(doc(C, 'households/HL'), { 'memberInfo.C.relationship': 'Cook' })));
  await check('caregiver writes a CLEAN app on the legacy household (drops pregnancy)', assertSucceeds(updateDoc(doc(C, 'households/HL'), { app: cleanApp() })));

  console.log('\nAttacks (must FAIL):');
  await check('caregiver edits ANOTHER member memberInfo', assertFails(updateDoc(doc(C, 'households/H'), { 'memberInfo.O.name': 'hacked' })));
  await check('caregiver injects pregnancy into the app blob', assertFails(updateDoc(doc(C, 'households/H'), { app: cleanApp({ pregnancy: { weeks: 20 } }) })));
  await check('caregiver injects mhealth into the app blob', assertFails(updateDoc(doc(C, 'households/H'), { app: cleanApp({ mhealth: { mood: 'low' } }) })));
  await check('owner injects pregnancy into the app blob (blocked for everyone)', assertFails(updateDoc(doc(O, 'households/H'), { app: cleanApp({ pregnancy: { weeks: 20 } }) })));
  await check('caregiver promotes self to owner (members change)', assertFails(updateDoc(doc(C, 'households/H'), { members: { O: 'owner', C: 'owner' } })));
  await check('caregiver changes ownerId', assertFails(updateDoc(doc(C, 'households/H'), { ownerId: 'C' })));
  await check('caregiver sets pro entitlement', assertFails(updateDoc(doc(C, 'households/H'), { pro: { plan: 'lifetime' } })));
  await check('stranger reads the household', assertFails(getDoc(doc(S, 'households/H'))));
  await check('stranger writes the household', assertFails(updateDoc(doc(S, 'households/H'), { app: cleanApp() })));
  await check('invitee adds ANOTHER member (privilege grab)', assertFails(updateDoc(doc(INV, 'households/H'), { 'members.X': 'owner' })));
  await check('invitee edits another member memberInfo', assertFails(updateDoc(doc(INV, 'households/H'), { 'memberInfo.O.name': 'hacked' })));
  // PRIV-4: an invited-but-not-joined user must NOT read the full household doc (blob + emails).
  await check('member reads the household (PRIV-4 baseline, succeeds)', assertSucceeds(getDoc(doc(C, 'households/H'))));
  await check('invitee reads the FULL household doc pre-join (PRIV-4, fails)', assertFails(getDoc(doc(INV, 'households/H'))));
  // SEC-3: an invitee may only join with the role the OWNER set on the invite — no self-promotion.
  await check('invitee joins as OWNER — self-promote (SEC-3, fails)', assertFails(updateDoc(doc(INV, 'households/H'), { 'members.INV': 'owner', 'memberInfo.INV': { name: 'Invitee', role: 'owner' } })));

  const ATT = env.authenticatedContext('ATT', { email: 'att@x.com', email_verified: true }).firestore(); // owner of HA, attacker

  console.log('\nInvite redirect / hijack (must FAIL):');
  await check('attacker re-points OWN invite at victim household', assertFails(updateDoc(doc(ATT, 'invites/att@x.com'), { householdId: 'H' })));
  await check('attacker (an owner elsewhere) hijacks ANOTHER invite to their household', assertFails(updateDoc(doc(ATT, 'invites/inv@x.com'), { householdId: 'HA' })));
  await check('invitee updates their own invite doc', assertFails(updateDoc(doc(INV, 'invites/inv@x.com'), { householdId: 'HA' })));

  console.log('\nInvite owner maintenance (must SUCCEED):');
  await check('owner re-saves an invite for the SAME household', assertSucceeds(updateDoc(doc(O, 'invites/inv@x.com'), { householdId: 'H', role: 'caregiver' })));

  console.log('\nEvents authorship:');
  await check('caregiver creates event as SELF (succeeds)', assertSucceeds(setDoc(doc(C, 'households/H/events/e-new'), { type: 'feed', time: 3, authorId: 'C' })));
  await check('caregiver creates event forged as OWNER (fails)', assertFails(setDoc(doc(C, 'households/H/events/e-forged'), { type: 'feed', time: 4, authorId: 'O' })));
  await check('caregiver edits OWN event (succeeds)', assertSucceeds(setDoc(doc(C, 'households/H/events/e-own'), { type: 'feed', time: 9, authorId: 'C' })));
  await check('caregiver edits OWNER event (fails)', assertFails(setDoc(doc(C, 'households/H/events/e-mom'), { type: 'feed', time: 9, authorId: 'O' })));
  await check('owner edits caregiver event (succeeds)', assertSucceeds(setDoc(doc(O, 'households/H/events/e-own'), { type: 'feed', time: 10, authorId: 'C' })));
  // SEC-4: authorId is immutable on update — neither the author nor the owner may re-attribute.
  await check('caregiver re-attributes OWN event (SEC-4, fails)', assertFails(setDoc(doc(C, 'households/H/events/e-own'), { type: 'feed', time: 11, authorId: 'O' })));
  await check('owner re-attributes an event (SEC-4, fails)', assertFails(setDoc(doc(O, 'households/H/events/e-own'), { type: 'feed', time: 12, authorId: 'O' })));
  await check('owner backfills authorId on a LEGACY event (tolerant, succeeds)', assertSucceeds(setDoc(doc(O, 'households/H/events/e-legacy'), { type: 'feed', time: 13, authorId: 'O' })));

  console.log('\nPhotos authorship:');
  await check('caregiver adds photo as SELF (succeeds)', assertSucceeds(setDoc(doc(C, 'households/H/photos/p-new'), { data: 'x', authorId: 'C' })));
  await check('caregiver adds photo forged as OWNER (fails)', assertFails(setDoc(doc(C, 'households/H/photos/p-forged'), { data: 'x', authorId: 'O' })));
  await check('caregiver deletes OWN photo (succeeds)', assertSucceeds(deleteDoc(doc(C, 'households/H/photos/p-own'))));
  await check('caregiver deletes OWNER photo (fails)', assertFails(deleteDoc(doc(C, 'households/H/photos/p-mom'))));
  await check('caregiver overwrites OWNER photo (fails)', assertFails(setDoc(doc(C, 'households/H/photos/p-mom'), { data: 'evil', authorId: 'C' })));
  await check('owner deletes caregiver photo (succeeds)', assertSucceeds(deleteDoc(doc(O, 'households/H/photos/p-new'))));
  await check('caregiver overwrites OWN photo keeping authorId (succeeds)', assertSucceeds(setDoc(doc(C, 'households/H/photos/p-keep'), { data: 'y', authorId: 'C' })));
  await check('owner re-attributes a photo (SEC-4, fails)', assertFails(setDoc(doc(O, 'households/H/photos/p-keep'), { data: 'z', authorId: 'O' })));

  console.log('\nNotes immutability:');
  await check('author pins own note (succeeds)', assertSucceeds(updateDoc(doc(C, 'households/H/notes/n-priv'), { pinned: true })));
  await check('author flips private note to circle (fails)', assertFails(updateDoc(doc(C, 'households/H/notes/n-priv'), { audience: 'circle' })));
  await check('author re-attributes note (fails)', assertFails(updateDoc(doc(C, 'households/H/notes/n-priv'), { createdBy: 'O' })));

  console.log('\nInvitee join (must SUCCEED — adds only themselves):');
  // The join deletes the invite in the same batch (the rule requires it, so a grant is spent once
  // used). See test/household-guard.test.js for the full join matrix.
  const joinBatch = (db, uid, email, data) => {
    const b = writeBatch(db);
    b.update(doc(db, 'households/H'), data);
    b.delete(doc(db, 'invites/' + email));
    return b.commit();
  };
  await check('invitee joins by adding only themselves', assertSucceeds(joinBatch(INV, 'INV', 'inv@x.com', { 'members.INV': 'caregiver', 'memberInfo.INV': { name: 'Invitee', email: 'inv@x.com', role: 'caregiver', relationship: 'Auntie Bear' } })));
  // SEC-3 positive: a co-owner invite (owner set role='owner') must still let the invitee join as owner.
  const CO = env.authenticatedContext('CO', { email: 'co@x.com', email_verified: true }).firestore();
  await check('co-owner invitee joins as OWNER (invite role=owner, succeeds)', assertSucceeds(joinBatch(CO, 'CO', 'co@x.com', { 'members.CO': 'owner', 'memberInfo.CO': { name: 'CoOwner', email: 'co@x.com', role: 'owner', relationship: 'Papa Bear' } })));

  // ==========================================================================
  // PART 2 — the marketed privacy promises + entitlement + lifecycle.
  // Added 2026-07-12 (design/RULES-REVIEW.md): the suite previously never tested
  // mhealth (mood NEVER shareable), the pregnancy journey, pro, create/delete,
  // or the top-level collections. These are the claims on the marketing site.
  // ==========================================================================
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'households/H/mhealth/O/cat/health'),     { ownerUid: 'O', sharedWith: ['C'], entries: [] });
    await setDoc(doc(db, 'households/H/mhealth/O/cat/conditions'), { ownerUid: 'O', sharedWith: [], entries: [] });
    await setDoc(doc(db, 'households/H/mhealth/O/cat/mood'),       { ownerUid: 'O', entries: [{ epds: 4 }] });
    await setDoc(doc(db, 'households/H/pregnancy/O'), { ownerUid: 'O', stage: 'expecting', edd: 20270101, sharedWith: [] });
    await setDoc(doc(db, 'households/H/notes/n-mom-priv'), { text: 'owner private', audience: 'O', createdBy: 'O' });
    await setDoc(doc(db, 'households/H/notes/n-circle'),   { text: 'handoff', audience: 'circle', createdBy: 'O' });
    await setDoc(doc(db, 'households/HP'), { ownerId: 'O', members: { O: 'owner' }, memberInfo: { O: { name: 'Mom' } }, app: cleanApp(), pro: { active: true, plan: 'annual', status: 'active' } });
  });

  console.log('\nMaternal health — mood NEVER shareable (the core promise):');
  await check('owner reads her own health category', assertSucceeds(getDoc(doc(O, 'households/H/mhealth/O/cat/health'))));
  await check('member on sharedWith reads that category', assertSucceeds(getDoc(doc(C, 'households/H/mhealth/O/cat/health'))));
  await check('member NOT on sharedWith reads a category (fails)', assertFails(getDoc(doc(C, 'households/H/mhealth/O/cat/conditions'))));
  await check('MOOD: any other member reads it (fails, always)', assertFails(getDoc(doc(C, 'households/H/mhealth/O/cat/mood'))));
  await check('MOOD: owner writes mood WITH a sharedWith list (fails)', assertFails(setDoc(doc(O, 'households/H/mhealth/O/cat/mood'), { ownerUid: 'O', sharedWith: ['C'], entries: [] })));
  await check('MOOD: owner writes mood with no sharedWith (succeeds)', assertSucceeds(setDoc(doc(O, 'households/H/mhealth/O/cat/mood'), { ownerUid: 'O', entries: [{ epds: 5 }] })));
  await check('another member writes her health data (fails)', assertFails(setDoc(doc(C, 'households/H/mhealth/O/cat/health'), { ownerUid: 'O', sharedWith: ['C'], entries: ['tampered'] })));
  await check('owner mislabels ownerUid on her own doc (fails)', assertFails(setDoc(doc(O, 'households/H/mhealth/O/cat/health'), { ownerUid: 'C', sharedWith: [], entries: [] })));
  await check('stranger reads mhealth (fails)', assertFails(getDoc(doc(S, 'households/H/mhealth/O/cat/health'))));
  // Hostile seed: even if a mood doc somehow CONTAINS a sharedWith list, reads must still deny.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'households/H/mhealth/O/cat/mood'), { ownerUid: 'O', sharedWith: ['C'], entries: [] });
  });
  await check('MOOD: hostile sharedWith present — member read still fails', assertFails(getDoc(doc(C, 'households/H/mhealth/O/cat/mood'))));

  console.log('\nPregnancy journey — owner-owned, consent-shared:');
  await check('owner reads her journey', assertSucceeds(getDoc(doc(O, 'households/H/pregnancy/O'))));
  await check('unshared member cannot even see the pregnancy exists (fails)', assertFails(getDoc(doc(C, 'households/H/pregnancy/O'))));
  await check('owner shares journey (writes sharedWith)', assertSucceeds(setDoc(doc(O, 'households/H/pregnancy/O'), { ownerUid: 'O', stage: 'expecting', edd: 20270101, sharedWith: ['C'] })));
  await check('shared member CAN read after consent', assertSucceeds(getDoc(doc(C, 'households/H/pregnancy/O'))));
  await check('shared member still cannot WRITE the journey (fails)', assertFails(setDoc(doc(C, 'households/H/pregnancy/O'), { ownerUid: 'O', stage: 'expecting', sharedWith: ['C'], tampered: true })));
  await check('stranger reads the journey (fails)', assertFails(getDoc(doc(S, 'households/H/pregnancy/O'))));

  /* THE SHARED PREPARATION CHECKLIST. Folic acid, a dentist check, easing off alcohol: no health
     data, and already visible to the people she chose to tell. It was not writable by them, so the
     stage meant to be done by two people contained nothing two people could do. It must NOT move to
     the circle-shared app blob to fix that (a nanny and a grandmother would learn someone is trying
     to conceive), so instead a member in sharedWith may write the single field data.precon on this
     document. These checks exist to prove that is the ONLY thing that widened.
     Own household so the seeds above are untouched: PC owns the journey, PP is told, PN is not. */
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'households/HPC'), {
      ownerId: 'PC', members: { PC: 'owner', PP: 'caregiver', PN: 'caregiver' },
      memberInfo: { PC: { name: 'Mom' }, PP: { name: 'Dad' }, PN: { name: 'Nana' } }, app: cleanApp()
    });
    await setDoc(doc(db, 'households/HPC/pregnancy/PC'), {
      ownerUid: 'PC', sharedWith: ['PP'],
      data: { stage: 'planning', lmp: 1, precon: [{ id: 'p1', text: 'Folic acid', done: false }] }
    });
  });
  const PC = env.authenticatedContext('PC').firestore();
  const PP = env.authenticatedContext('PP').firestore();
  const PN = env.authenticatedContext('PN').firestore();
  console.log('\nShared preparation checklist (the one field a partner writes):');
  await check('the partner she told can tick an item',
    assertSucceeds(updateDoc(doc(PP, 'households/HPC/pregnancy/PC'), { 'data.precon': [{ id: 'p1', text: 'Folic acid', done: true, by: 'PP' }] })));
  await check('and can add one of his own',
    assertSucceeds(updateDoc(doc(PP, 'households/HPC/pregnancy/PC'), { 'data.precon': [{ id: 'p1', done: true }, { id: 'p2', text: 'Book the dentist', addedBy: 'PP' }] })));
  await check('a member she never told cannot tick it (fails)',
    assertFails(updateDoc(doc(PN, 'households/HPC/pregnancy/PC'), { 'data.precon': [] })));
  await check('a member she never told cannot even read it (fails)',
    assertFails(getDoc(doc(PN, 'households/HPC/pregnancy/PC'))));
  await check('the partner cannot change her stage while ticking (fails)',
    assertFails(updateDoc(doc(PP, 'households/HPC/pregnancy/PC'), { 'data.precon': [], 'data.stage': 'expecting' })));
  await check('the partner cannot move her last period (fails)',
    assertFails(updateDoc(doc(PP, 'households/HPC/pregnancy/PC'), { 'data.lmp': 999 })));
  await check('the partner cannot re-share the journey with anyone else (fails)',
    assertFails(updateDoc(doc(PP, 'households/HPC/pregnancy/PC'), { 'data.precon': [], sharedWith: ['PP', 'PN'] })));
  await check('the partner cannot claim the journey as his (fails)',
    assertFails(updateDoc(doc(PP, 'households/HPC/pregnancy/PC'), { 'data.precon': [], ownerUid: 'PP' })));
  await check('the partner cannot replace the whole journey doc (fails)',
    assertFails(setDoc(doc(PP, 'households/HPC/pregnancy/PC'), { ownerUid: 'PC', sharedWith: ['PP'], data: { precon: [] } })));
  await check('the partner cannot delete the journey (fails)',
    assertFails(deleteDoc(doc(PP, 'households/HPC/pregnancy/PC'))));
  await check('a stranger cannot tick it (fails)',
    assertFails(updateDoc(doc(S, 'households/HPC/pregnancy/PC'), { 'data.precon': [] })));
  await check('she can still write her whole journey', assertSucceeds(updateDoc(doc(PC, 'households/HPC/pregnancy/PC'), { 'data.stage': 'expecting', 'data.precon': [] })));
  await check('and she can still change who is told', assertSucceeds(updateDoc(doc(PC, 'households/HPC/pregnancy/PC'), { sharedWith: ['PP', 'PN'] })));

  console.log('\nNotes read scope:');
  await check('member reads a circle note', assertSucceeds(getDoc(doc(C, 'households/H/notes/n-circle'))));
  await check('non-audience member reads a private note (fails)', assertFails(getDoc(doc(C, 'households/H/notes/n-mom-priv'))));
  await check('stranger reads a circle note (fails)', assertFails(getDoc(doc(S, 'households/H/notes/n-circle'))));
  await check('member creates a note forged as someone else (fails)', assertFails(setDoc(doc(C, 'households/H/notes/n-forge'), { text: 'x', audience: 'circle', createdBy: 'O' })));

  console.log('\nPro entitlement — server-only:');
  await check('owner grants themselves Pro (fails)', assertFails(updateDoc(doc(O, 'households/H'), { pro: { active: true, plan: 'annual' } })));
  await check('owner extends an EXISTING Pro entitlement (fails)', assertFails(updateDoc(doc(O, 'households/HP'), { pro: { active: true, plan: 'annual', status: 'active', until: 9999999999999 } })));
  await check('owner saves blob on a Pro household, pro untouched (succeeds)', assertSucceeds(updateDoc(doc(O, 'households/HP'), { app: cleanApp() })));
  await check('household created WITH pro pre-set (fails)', assertFails(setDoc(doc(S, 'households/HS-pro'), { ownerId: 'S', members: { S: 'owner' }, memberInfo: {}, app: cleanApp(), pro: { active: true } })));

  console.log('\nHousehold lifecycle:');
  await check('user creates their own new household (succeeds)', assertSucceeds(setDoc(doc(S, 'households/HS'), { ownerId: 'S', members: { S: 'owner' }, memberInfo: { S: { name: 'Solo' } }, app: cleanApp() })));
  await check('user creates a household claiming another ownerId (fails)', assertFails(setDoc(doc(S, 'households/HS2'), { ownerId: 'O', members: { S: 'owner' }, memberInfo: {}, app: cleanApp() })));
  await check('create household with maternal data in the app blob (fails)', assertFails(setDoc(doc(S, 'households/HS3'), { ownerId: 'S', members: { S: 'owner' }, memberInfo: {}, app: cleanApp({ pregnancy: { weeks: 10 } }) })));
  await check('caregiver deletes the household (fails)', assertFails(deleteDoc(doc(C, 'households/H'))));
  await check('uninvited user writes self into members (fails)', assertFails(updateDoc(doc(S, 'households/H'), { 'members.S': 'caregiver' })));
  await check('stranger reads events subcollection (fails)', assertFails(getDoc(doc(S, 'households/H/events/e-mom'))));

  console.log('\nInvite create (owner-only + role hygiene):');
  await check('owner creates an invite, role caregiver (succeeds)', assertSucceeds(setDoc(doc(O, 'invites/newc@x.com'), { householdId: 'H', role: 'caregiver' })));
  await check('owner creates a co-owner invite, role owner (succeeds)', assertSucceeds(setDoc(doc(O, 'invites/newo@x.com'), { householdId: 'H', role: 'owner' })));
  await check('owner creates an invite with a BOGUS role (fails)', assertFails(setDoc(doc(O, 'invites/newx@x.com'), { householdId: 'H', role: 'superadmin' })));
  await check('caregiver creates an invite (fails, owner-only)', assertFails(setDoc(doc(C, 'invites/newy@x.com'), { householdId: 'H', role: 'caregiver' })));

  console.log('\nTop-level collections:');
  await check('users: own doc write (succeeds)', assertSucceeds(setDoc(doc(O, 'users/O'), { householdId: 'H' })));
  await check('users: another user\'s doc read (fails)', assertFails(getDoc(doc(C, 'users/O'))));
  await check('newsletter: signed-in read (fails)', assertFails(getDoc(doc(O, 'newsletter/x'))));
  await check('newsletter: signed-in write (fails)', assertFails(setDoc(doc(O, 'newsletter/x'), { email: 'a@b.c' })));
  await check('waitlist: own signup (succeeds)', assertSucceeds(setDoc(doc(C, 'waitlist/C'), { email: 'c@x.com' })));
  await check('waitlist: someone else\'s signup read (fails)', assertFails(getDoc(doc(C, 'waitlist/O'))));
  await check('feedback: create in her own name (succeeds)', assertSucceeds(setDoc(doc(C, 'feedback/f1'), { text: 'love it', uid: 'C' })));
  await check('feedback: create in someone else\'s name (fails)', assertFails(setDoc(doc(C, 'feedback/f2'), { text: 'love it', uid: 'O' })));
  await check('feedback: create with no name on it (fails)', assertFails(setDoc(doc(C, 'feedback/f3'), { text: 'love it' })));
  await check('feedback: read back (fails)', assertFails(getDoc(doc(C, 'feedback/f1'))));

  console.log('\nInvite create — owner-only + role hygiene (2026-07-12 hardening):');
  await check('owner creates a caregiver invite (succeeds)', assertSucceeds(setDoc(doc(O, 'invites/new-cg@x.com'), { householdId: 'H', role: 'caregiver' })));
  await check('owner creates a co-owner invite (succeeds)', assertSucceeds(setDoc(doc(O, 'invites/new-co@x.com'), { householdId: 'H', role: 'owner' })));
  await check('owner creates an invite with NO role — defaults caregiver (succeeds)', assertSucceeds(setDoc(doc(O, 'invites/new-def@x.com'), { householdId: 'H' })));
  await check('owner creates an invite with a BOGUS role (fails)', assertFails(setDoc(doc(O, 'invites/new-bad@x.com'), { householdId: 'H', role: 'superadmin' })));
  await check('caregiver creates an invite (non-owner, fails)', assertFails(setDoc(doc(C, 'invites/new-x@x.com'), { householdId: 'H', role: 'caregiver' })));

  console.log('\nHousehold create — maternal-blob guard at CREATE (2026-07-12 hardening):');
  await check('create a household with a CLEAN app blob (succeeds)', assertSucceeds(setDoc(doc(S, 'households/HS-clean'), { ownerId: 'S', members: { S: 'owner' }, memberInfo: { S: { name: 'Solo' } }, app: cleanApp() })));
  await check('create a household with pregnancy pre-seeded in the blob (fails)', assertFails(setDoc(doc(S, 'households/HS-preg'), { ownerId: 'S', members: { S: 'owner' }, memberInfo: {}, app: cleanApp({ pregnancy: { weeks: 8 } }) })));
  await check('create a household with mhealth pre-seeded in the blob (fails)', assertFails(setDoc(doc(S, 'households/HS-mh'), { ownerId: 'S', members: { S: 'owner' }, memberInfo: {}, app: cleanApp({ mhealth: { mood: 'x' } }) })));

  // Account deletion (A6, App Store 5.1.1(v)). The departingSelf() branch has to let a CAREGIVER
  // walk out unaided — the isMember() branch freezes the members map, so without it a caregiver
  // could not delete their own account without an owner's help. It must not become a back door.
  console.log('\nAccount deletion — self-departure (A6):');
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    // HD: owner O2 + caregivers C2 and C3, so a departure still leaves the circle populated.
    await setDoc(doc(db, 'households/HD'), {
      ownerId: 'O2', members: { O2: 'owner', C2: 'caregiver', C3: 'caregiver' },
      memberInfo: { O2: { name: 'Mom' }, C2: { name: 'Dad' }, C3: { name: 'Nana' } }, app: cleanApp()
    });
    await setDoc(doc(db, 'invites/c2@x.com'), { householdId: 'HD', role: 'caregiver' });
  });
  const C2 = env.authenticatedContext('C2', { email: 'c2@x.com', email_verified: true }).firestore();
  const C3 = env.authenticatedContext('C3', { email: 'c3@x.com', email_verified: true }).firestore();
  const O2 = env.authenticatedContext('O2', { email: 'o2@x.com', email_verified: true }).firestore();
  const gone = require('firebase/firestore').deleteField;

  await check('caregiver removes ONLY themselves + own tombstone (succeeds)', assertSucceeds(updateDoc(doc(C2, 'households/HD'), {
    'members.C2': gone(), 'memberInfo.C2': gone(), 'formerMemberInfo.C2': { name: '', relationship: 'Papa Bear', avatar: null }
  })));
  await check('caregiver deletes the invite addressed to their OWN email (succeeds)', assertSucceeds(deleteDoc(doc(C2, 'invites/c2@x.com'))));
  // The same branch must not become a way to attack anyone else.
  await check('caregiver removes ANOTHER member while leaving (fails)', assertFails(updateDoc(doc(C3, 'households/HD'), {
    'members.C3': gone(), 'members.O2': gone(), 'memberInfo.C3': gone()
  })));
  await check('caregiver leaves but promotes themselves owner (fails)', assertFails(updateDoc(doc(C3, 'households/HD'), {
    'members.C3': 'owner', 'memberInfo.C3': gone()
  })));
  await check('caregiver leaves and re-points ownerId at themselves (fails)', assertFails(updateDoc(doc(C3, 'households/HD'), {
    'members.C3': gone(), 'memberInfo.C3': gone(), ownerId: 'C3'
  })));
  await check('caregiver leaves and writes SOMEONE ELSE\'s tombstone (fails)', assertFails(updateDoc(doc(C3, 'households/HD'), {
    'members.C3': gone(), 'memberInfo.C3': gone(), 'formerMemberInfo.O2': { name: 'x' }
  })));
  await check('caregiver leaves and smuggles a deleteAfter onto the household (fails)', assertFails(updateDoc(doc(C3, 'households/HD'), {
    'members.C3': gone(), 'memberInfo.C3': gone(), deleteAfter: 1
  })));
  await check('caregiver leaves and edits the shared app blob in the same write (fails)', assertFails(updateDoc(doc(C3, 'households/HD'), {
    'members.C3': gone(), 'memberInfo.C3': gone(), app: cleanApp({ babies: [{ name: 'x' }] })
  })));
  await check('caregiver leaves and grants themselves Pro (fails)', assertFails(updateDoc(doc(C3, 'households/HD'), {
    'members.C3': gone(), 'memberInfo.C3': gone(), pro: { plan: 'yearly' }
  })));
  await check('stranger tries the departure shape on a household they are not in (fails)', assertFails(updateDoc(doc(S, 'households/HD'), {
    'members.S': gone(), 'memberInfo.S': gone()
  })));
  await check('caregiver deletes an invite for SOMEONE ELSE\'s email (fails)', assertFails(deleteDoc(doc(C3, 'invites/inv@x.com'))));
  // A departing owner needs the fuller update (successor + ownerId), which isOwner() already covers
  // because it reads the pre-write state.
  await check('owner leaves, promoting a successor in the same write (succeeds)', assertSucceeds(updateDoc(doc(O2, 'households/HD'), {
    'members.O2': gone(), 'memberInfo.O2': gone(), 'members.C3': 'owner', ownerId: 'C3',
    'formerMemberInfo.O2': { name: '', relationship: 'Mama Bear', avatar: null }
  })));

  console.log('\nAccount deletion — sole owner flags the household (A6):');
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'households/HSOLO'), {
      ownerId: 'S2', members: { S2: 'owner' }, memberInfo: { S2: { name: 'Solo' } }, app: cleanApp()
    });
  });
  const S2 = env.authenticatedContext('S2', { email: 's2@x.com', email_verified: true }).firestore();
  await check('sole owner sets deleteAfter and removes themselves (succeeds)', assertSucceeds(updateDoc(doc(S2, 'households/HSOLO'), {
    // The real client value (deleteAccount): 30 days out. The rule refuses anything under 29.
    'members.S2': gone(), 'memberInfo.S2': gone(), deleteAfter: Date.now() + 30 * 24 * 60 * 60 * 1000, deletionRequestedBy: 'S2'
  })));
  await check('a stranger cannot flag someone else\'s household for deletion (fails)', assertFails(updateDoc(doc(S, 'households/H'), { deleteAfter: 1 })));

  // ==========================================================================
  // PART 3 — 2026-08-04: the two closed privacy-enforcement gaps.
  //  A) Pregnancy photo BYTES: metadata was owner-gated on pregnancy/{owner}, but the
  //     bytes sat in the circle-readable /photos collection. They now live under the
  //     journey doc at pregnancy/{owner}/photos/{photoId} with the SAME gate.
  //  B) Member emails (PRIV-2): moved out of the circle-shared memberInfo blob into
  //     /memberEmails/{uid}, readable only by that member + household owners.
  // ==========================================================================

  console.log('\nPregnancy photo BYTES — owner-gated like their metadata:');
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    // HPB: household owner HO; PO is a CAREGIVER who owns the pregnancy (the journey owner
    // need not be the household owner); CG is another caregiver. Nobody is shared yet.
    await setDoc(doc(db, 'households/HPB'), {
      ownerId: 'HO', members: { HO: 'owner', PO: 'caregiver', CG: 'caregiver' },
      memberInfo: { HO: { name: 'Dad' }, PO: { name: 'Mom' }, CG: { name: 'Nana' } }, app: cleanApp()
    });
    await setDoc(doc(db, 'households/HPB/pregnancy/PO'), { ownerUid: 'PO', stage: 'expecting', sharedWith: [] });
    await setDoc(doc(db, 'households/HPB/pregnancy/PO/photos/bump1'), { data: 'PRIVATE-BYTES', authorId: 'PO' });
    await setDoc(doc(db, 'households/HPB/photos/legacy-bump'), { data: 'PRIVATE-BYTES', authorId: 'PO' }); // pre-fix circle copy, for the migration shape
    await setDoc(doc(db, 'households/HPB/photos/baby1'), { data: 'CIRCLE-BYTES', authorId: 'HO' });        // an ordinary baby photo
  });
  const HO = env.authenticatedContext('HO', { email: 'ho@x.com', email_verified: true }).firestore();
  const PO = env.authenticatedContext('PO', { email: 'po@x.com', email_verified: true }).firestore();
  const CG = env.authenticatedContext('CG', { email: 'cg@x.com', email_verified: true }).firestore();

  await check('journey owner reads her own photo bytes', assertSucceeds(getDoc(doc(PO, 'households/HPB/pregnancy/PO/photos/bump1'))));
  await check('caregiver in the circle reads her bytes (fails)', assertFails(getDoc(doc(CG, 'households/HPB/pregnancy/PO/photos/bump1'))));
  await check('household OWNER, not shared, reads her bytes (fails)', assertFails(getDoc(doc(HO, 'households/HPB/pregnancy/PO/photos/bump1'))));
  await check('stranger reads her bytes (fails)', assertFails(getDoc(doc(S, 'households/HPB/pregnancy/PO/photos/bump1'))));
  await check('caregiver writes a byte doc into her journey (fails)', assertFails(setDoc(doc(CG, 'households/HPB/pregnancy/PO/photos/evil'), { data: 'x', authorId: 'CG' })));
  await check('journey owner adds a new byte doc (succeeds)', assertSucceeds(setDoc(doc(PO, 'households/HPB/pregnancy/PO/photos/bump2'), { data: 'PRIVATE-BYTES', authorId: 'PO' })));
  await check('caregiver deletes her byte doc (fails)', assertFails(deleteDoc(doc(CG, 'households/HPB/pregnancy/PO/photos/bump1'))));
  // Consent: she shares the journey -> the shared member can read the bytes (the after-birth
  // look-back path too: welcomeBaby keeps the journey doc, so sharedWith keeps working).
  await check('owner shares journey with CG (writes sharedWith)', assertSucceeds(setDoc(doc(PO, 'households/HPB/pregnancy/PO'), { ownerUid: 'PO', stage: 'expecting', sharedWith: ['CG'] })));
  await check('SHARED member reads her bytes after consent', assertSucceeds(getDoc(doc(CG, 'households/HPB/pregnancy/PO/photos/bump1'))));
  await check('household owner STILL not shared (fails)', assertFails(getDoc(doc(HO, 'households/HPB/pregnancy/PO/photos/bump1'))));
  await check('shared member still cannot WRITE her bytes (fails)', assertFails(setDoc(doc(CG, 'households/HPB/pregnancy/PO/photos/bump1'), { data: 'tampered', authorId: 'PO' })));
  // The lazy byte migration the app runs on her device: copy the circle doc into the gated
  // subcollection, then delete the circle copy (she authored it, so the photos rule allows it).
  await check('MIGRATION: owner copies a circle byte doc into her journey', assertSucceeds(setDoc(doc(PO, 'households/HPB/pregnancy/PO/photos/legacy-bump'), { data: 'PRIVATE-BYTES', authorId: 'PO' })));
  await check('MIGRATION: owner deletes her old circle copy', assertSucceeds(deleteDoc(doc(PO, 'households/HPB/photos/legacy-bump'))));
  await check('ordinary baby photo stays circle-readable (caregiver)', assertSucceeds(getDoc(doc(CG, 'households/HPB/photos/baby1'))));
  // Keepsake-kept after a loss: pregClear deletes the journey DOC, kept bytes remain. The
  // owner must still reach them (no parent get on her branch); nobody else can any more.
  await check('owner closes the journey (doc delete, keepsakes kept)', assertSucceeds(deleteDoc(doc(PO, 'households/HPB/pregnancy/PO'))));
  await check('KEPT: owner still reads kept bytes with the doc gone', assertSucceeds(getDoc(doc(PO, 'households/HPB/pregnancy/PO/photos/bump1'))));
  await check('KEPT: previously-shared member reads kept bytes (fails)', assertFails(getDoc(doc(CG, 'households/HPB/pregnancy/PO/photos/bump1'))));
  await check('KEPT: owner can still remove a kept byte doc', assertSucceeds(deleteDoc(doc(PO, 'households/HPB/pregnancy/PO/photos/bump2'))));
  await check('departed-member path: byte doc write by a NON-member owner uid (fails)', assertFails(setDoc(doc(S, 'households/HPB/pregnancy/S/photos/x'), { data: 'x' })));
  // The kept-memories ARCHIVE (the metadata those kept bytes belong to) persists in
  // users/{uid}.pregnancyArchive — self-only by the existing users rule, so it needed no rules
  // change. These pin that home: only she can write it, and nobody else can ever read it.
  await check('ARCHIVE: owner writes her kept memories into her own users doc', assertSucceeds(setDoc(doc(PO, 'users/PO'), { pregnancyArchive: [{ id: 'a1', endedAt: 1, weeks: 12, loss: true, moments: [{ week: 12, photoId: 'bump1' }] }] }, { merge: true })));
  await check('ARCHIVE: owner reads her own archive back', assertSucceeds(getDoc(doc(PO, 'users/PO'))));
  await check('ARCHIVE: circle member reads her users doc (fails)', assertFails(getDoc(doc(CG, 'users/PO'))));
  await check('ARCHIVE: household owner reads her users doc (fails)', assertFails(getDoc(doc(HO, 'users/PO'))));
  await check('ARCHIVE: circle member writes her archive (fails)', assertFails(setDoc(doc(CG, 'users/PO'), { pregnancyArchive: [] }, { merge: true })));
  await check('ARCHIVE: stranger writes her archive (fails)', assertFails(setDoc(doc(S, 'users/PO'), { pregnancyArchive: [] }, { merge: true })));
  await check('ARCHIVE: owner clears it (removeKeptMemories writes [])', assertSucceeds(setDoc(doc(PO, 'users/PO'), { pregnancyArchive: [] }, { merge: true })));

  console.log('\nMember emails (PRIV-2) — gated doc + migration off the shared blob:');
  // H still carries the legacy shape: memberInfo.{O,C}.email seeded at the top, and INV/CO
  // joined earlier in this run with email in their memberInfo entries (the old client shape —
  // which must STAY allowed for backwards compat; those joins already passed above).
  await check('owner writes his own gated email doc (token match)', assertSucceeds(setDoc(doc(O, 'households/H/memberEmails/O'), { email: 'o@x.com' })));
  await check('MIGRATION: owner writes another member\'s email doc', assertSucceeds(setDoc(doc(O, 'households/H/memberEmails/C'), { email: 'c@x.com' })));
  await check('MIGRATION: owner writes the remaining members\' docs', assertSucceeds(Promise.all([
    setDoc(doc(O, 'households/H/memberEmails/INV'), { email: 'inv@x.com' }),
    setDoc(doc(O, 'households/H/memberEmails/CO'), { email: 'co@x.com' })
  ])));
  await check('MIGRATION: owner strips every email out of memberInfo', assertSucceeds(updateDoc(doc(O, 'households/H'), {
    'memberInfo.O.email': gone(), 'memberInfo.C.email': gone(), 'memberInfo.INV.email': gone(), 'memberInfo.CO.email': gone()
  })));
  await check('post-migration blob carries NO emails (caregiver view)', (async () => {
    const snap = await getDoc(doc(C, 'households/H'));
    const mi = (snap.data() || {}).memberInfo || {};
    const leaked = Object.keys(mi).filter((u) => mi[u] && mi[u].email !== undefined);
    if (leaked.length) throw new Error('emails still in the shared blob: ' + leaked.join(','));
  })());
  await check('caregiver reads their OWN email doc', assertSucceeds(getDoc(doc(C, 'households/H/memberEmails/C'))));
  await check('caregiver reads ANOTHER member\'s email doc (fails)', assertFails(getDoc(doc(C, 'households/H/memberEmails/O'))));
  await check('owner reads a member\'s email doc', assertSucceeds(getDoc(doc(O, 'households/H/memberEmails/C'))));
  await check('caregiver re-writes their own doc with their real email', assertSucceeds(setDoc(doc(C, 'households/H/memberEmails/C'), { email: 'c@x.com' })));
  await check('caregiver plants a FORGED address in their own doc (fails)', assertFails(setDoc(doc(C, 'households/H/memberEmails/C'), { email: 'fake@x.com' })));
  await check('caregiver writes ANOTHER member\'s email doc (fails)', assertFails(setDoc(doc(C, 'households/H/memberEmails/O'), { email: 'o@x.com' })));
  await check('stranger reads an email doc (fails)', assertFails(getDoc(doc(S, 'households/H/memberEmails/O'))));
  await check('stranger writes an email doc (fails)', assertFails(setDoc(doc(S, 'households/H/memberEmails/S'), { email: 's@x.com' })));
  await check('caregiver deletes their OWN email doc (account deletion, A6)', assertSucceeds(deleteDoc(doc(C, 'households/H/memberEmails/C'))));
  await check('caregiver deletes ANOTHER member\'s email doc (fails)', assertFails(deleteDoc(doc(C, 'households/H/memberEmails/O'))));
  await check('owner deletes a member\'s email doc (removal cleanup)', assertSucceeds(deleteDoc(doc(O, 'households/H/memberEmails/INV'))));

  /* Push caps and campaigns: denied to EVERYONE, which is the entire enforcement mechanism.
     A cap kept in users/{uid} would not be a cap, because that document is blanket self-write, so
     the person being limited to two marketing messages a month could simply reset the counter.
     These two collections are the only reason the limit means anything, and the Worker reaches them
     with a service account, which bypasses rules entirely. If any of these ever start passing, the
     caps have quietly become advisory. */
  console.log('\npush caps + campaigns are unreachable from any client');
  await check('owner reads their own cap ledger (fails)', assertFails(getDoc(doc(O, 'pushLedger/O'))));
  await check('owner RESETS their own cap counter (fails, this is the whole point)',
    assertFails(setDoc(doc(O, 'pushLedger/O'), { caps: { ym: '2026-08', marketing: 0, feature: 0 } })));
  await check('caregiver writes someone else\'s ledger (fails)',
    assertFails(setDoc(doc(C, 'pushLedger/O'), { caps: { ym: '2026-08', marketing: 0 } })));
  await check('stranger reads a ledger (fails)', assertFails(getDoc(doc(S, 'pushLedger/O'))));
  await check('owner deletes their ledger to clear the count (fails)', assertFails(deleteDoc(doc(O, 'pushLedger/O'))));
  await check('owner reads a campaign (fails)', assertFails(getDoc(doc(O, 'campaigns/c1'))));
  await check('owner AUTHORS a campaign (fails: only an operator may, via the service account)',
    assertFails(setDoc(doc(O, 'campaigns/c1'), { cat: 'marketing', title: 'x', body: 'y', state: 'sending' })));
  await check('stranger authors a campaign (fails)',
    assertFails(setDoc(doc(S, 'campaigns/c2'), { cat: 'marketing', title: 'x', body: 'y', state: 'sending' })));

  /* Paddle billing: the billing Worker's own records, server-only (the Worker uses a service account,
     which bypasses rules). Each is seeded with rules off, naming household H and payer O, so a rule that
     let the payer or a member in would pass here and be caught. Every role is refused every way in:
     get, list, create, overwrite, update and delete. The companion proves the seeded docs are there,
     so a refused get is the rules, not an empty collection. */
  console.log('\nPaddle billing records are unreachable from any client');
  const BILLING = [['billingCheckouts', 'txn_01'], ['billingSubs', 'sub_01'], ['billingIntents', 'O'], ['billingAlarms', 'customer_mismatch'], ['billingLog', 'owner_lost_charged_sub_01'], ['billingSweep', 'state']];
  const billingDoc = { hid: 'H', uid: 'O', payerUid: 'O', members: ['O', 'C'], at: 1 };
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [c, id] of BILLING) await setDoc(doc(db, c + '/' + id), billingDoc);
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [c, id] of BILLING) {
      await check('companion: ' + c + '/' + id + ' is there (read with rules off)', getDoc(doc(db, c + '/' + id)).then((d) => { if (!d.exists()) throw new Error('not seeded'); }));
    }
  });
  const ANON = env.unauthenticatedContext().firestore();
  for (const [c, id] of BILLING) {
    for (const [who, db] of [['owner', O], ['caregiver', C], ['stranger', S], ['signed-out visitor', ANON]]) {
      await check(who + ' reads ' + c + '/' + id + ' (fails)', assertFails(getDoc(doc(db, c + '/' + id))));
      await check(who + ' lists ' + c + ' (fails)', assertFails(getDocs(collection(db, c))));
      await check(who + ' creates in ' + c + ' (fails)', assertFails(setDoc(doc(db, c + '/new_' + who.replace(/\W/g, '')), billingDoc)));
      await check(who + ' overwrites ' + c + '/' + id + ' (fails)', assertFails(setDoc(doc(db, c + '/' + id), billingDoc)));
      await check(who + ' updates ' + c + '/' + id + ' (fails)', assertFails(updateDoc(doc(db, c + '/' + id), { at: 2 })));
      await check(who + ' deletes ' + c + '/' + id + ' (fails)', assertFails(deleteDoc(doc(db, c + '/' + id))));
    }
  }

  await env.cleanup();
  console.log('\n' + results.pass + ' passed, ' + results.fail + ' failed');
  process.exit(results.fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
