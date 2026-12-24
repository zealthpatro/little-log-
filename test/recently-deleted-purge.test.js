/* Recently deleted, and every other way a photo is removed.
 *
 * A photo cleared for good takes its stored picture with it. A phone clears only what it may delete under
 * firestore.rules (the owner, or who added it); anything else waits in Recently deleted, where it can be restored.
 *
 * Runs the real functions out of app/index.html and app/store-firebase.js with stand-ins. The stand-in record
 * store refuses a delete exactly as the rules' photo line does.
 *
 *   node test/recently-deleted-purge.test.js
 */
const fs = require('fs');
const path = require('path');
const APP = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
const STORE = fs.readFileSync(path.join(__dirname, '..', 'app', 'store-firebase.js'), 'utf8');
const RULES = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 300) : '')); } };
const cut = (src, re, what) => { const m = src.match(re); if (!m) { fail++; console.log('  FAIL cannot find ' + what); return ''; } return m[0]; };

const purge = cut(APP, /const TRASH_KEEP_MS=30\*86400000;\nfunction purgeRecentlyDeleted\(\)\{[\s\S]*?\n\}/, 'purgeRecentlyDeleted');
const canEdit = cut(APP, /^function canEditEvent\(e\).*$/m, 'canEditEvent');
const inUse = cut(APP, /^function photoInUse\(pid\)[\s\S]*?\nasync function maybeDelPhoto\(pid,from\)\{[\s\S]*?\n\}/m, 'maybeDelPhoto');
const may = (STORE.match(/PhotoStore\.mayDelete = function \(id\) \{[\s\S]*?\n  \};/) || [''])[0];

const DAY = 86400000;
/* The clear and maybeDelPhoto of an older build, as a phone that has not updated runs them. */
const V524 = `const TRASH_KEEP_MS=30*86400000;
function purgeRecentlyDeleted(){
  const cutoff=now()-TRASH_KEEP_MS;
  let changed=false;
  const orphaned=[];
  // Legacy soft-deletes without a timestamp: start their 30 days now rather than guessing.
  (state.events||[]).concat(state.photos||[]).forEach(x=>{ if(x&&x.deleted&&!x.deletedAt){ x.deletedAt=now(); changed=true; } });
  const keptEvents=(state.events||[]).filter(e=>{
    if(e.deleted && (e.deletedAt||0)<cutoff && canEditEvent(e)){ changed=true; if(e.photoId) orphaned.push(e.photoId); return false; }
    return true;
  });
  if(keptEvents.length!==(state.events||[]).length) state.events=keptEvents;
  const keptPhotos=(state.photos||[]).filter(p=>{
    if(p.deleted && (p.deletedAt||0)<cutoff){ changed=true; orphaned.push(p.photoId); return false; }
    return true;
  });
  if(keptPhotos.length!==(state.photos||[]).length) state.photos=keptPhotos;
  const me=myUid();
  (state.notes||[]).slice().forEach(n=>{
    if(n && n.deleted && (n.deletedAt||0)<cutoff && n.createdBy===me && window.LL && window.LL.deleteNote) window.LL.deleteNote(n.id);
  });
  if(changed){ persist(); orphaned.forEach(pid=>{ try{ maybeDelPhoto(pid); }catch(e){} }); }
}
function photoInUse(pid){ if(!pid) return true; try{ return JSON.stringify(state).indexOf(JSON.stringify(String(pid)))>=0; }catch(e){ return true; } }
async function maybeDelPhoto(pid){
  if(!pid)return;
  if(!photoInUse(pid)) await PhotoStore.del(pid);
}`;
/* One phone's visit: who is holding it, what is in Recently deleted, and who added each photo's record. */
async function visit(uid, role, state, records, extra) {
  const x = Object.assign({ attached: true, ownJourney: {}, otherJourney: {} }, extra || {});
  const left = Object.assign({}, records);
  const window = { LL: { role, deleteNote() {} } };
  const PhotoStore = {
    async del(pid) { if (window.LL.role === 'owner' || records[pid] === uid) delete left[pid]; }   // firestore.rules: delete
  };
  new Function('PhotoStore', 'photosRef', 'otherPregPhotoIds', 'ownPregPhotoIds', 'circlePhotoAuthor', 'auth', 'window', may)(
    PhotoStore, x.attached ? {} : null, x.otherJourney, x.ownJourney, records, { currentUser: { uid } }, window);
  new Function('state', 'now', 'myUid', 'persist', 'window', 'PhotoStore', canEdit + '\n' + inUse + '\n' + purge + '\npurgeRecentlyDeleted();')(
    state, () => 100 * DAY, () => uid, () => {}, window, PhotoStore);
  await new Promise((r) => setTimeout(r, 0));
  return { listed: state.photos.map((p) => p.photoId).concat(state.events.filter((e) => e.photoId).map((e) => e.photoId)).sort(), records: Object.keys(left).sort() };
}
const gone = (photoId, over) => Object.assign({ id: 'e-' + photoId, photoId, deleted: true, deletedAt: 100 * DAY - 31 * DAY }, over || {});
const J = JSON.stringify;

(async () => {
  console.log('\nrecently-deleted-purge');
  ok('the rules still let only the owner or who added it delete a photo', /allow delete: if request\.auth != null && request\.auth\.uid in pm\(\)\s*\n\s*&& \( pm\(\)\[request\.auth\.uid\] == 'owner' \|\| resource\.data\.authorId == request\.auth\.uid \);/.test(RULES));

  let r = await visit('nani', 'caregiver', { events: [], photos: [gone('dads')], notes: [] }, { dads: 'dad' });
  ok('a caregiver\'s phone leaves someone else\'s deleted photo in the list', J(r.listed) === J(['dads']), r);
  ok('every stored picture there is still listed', r.records.every((p) => r.listed.includes(p)), r);
  r = await visit('nani', 'caregiver', { events: [], photos: [gone('hers')], notes: [] }, { hers: 'nani' });
  ok('it still clears the one that caregiver added', !r.listed.length && !r.records.length, r);
  r = await visit('dad', 'owner', { events: [], photos: [gone('hers'), gone('legacy')], notes: [] }, { hers: 'nani', legacy: undefined });
  ok('the owner\'s phone clears anyone\'s', !r.listed.length && !r.records.length, r);
  r = await visit('nani', 'caregiver', { events: [], photos: [gone('legacy'), gone('unknown')], notes: [] }, { legacy: undefined });
  ok('who added it not known: left for a phone that may', J(r.listed) === J(['legacy', 'unknown']), r);
  r = await visit('dad', 'owner', { events: [], photos: [gone('hers', { deletedAt: 100 * DAY - 29 * DAY })], notes: [] }, { hers: 'nani' });
  ok('nothing younger than 30 days goes', J(r.listed) === J(['hers']), r);

  r = await visit('nani', 'caregiver', { events: [gone('dads', { authorId: 'nani' })], photos: [], notes: [] }, { dads: 'dad' });
  ok('their own log entry with someone else\'s photo waits too, photo and all', J(r.listed) === J(['dads']) && J(r.records) === J(['dads']), r);
  r = await visit('nani', 'caregiver', { events: [gone('hers', { authorId: 'nani' }), gone(undefined, { id: 'e2', authorId: 'nani' })], photos: [], notes: [] }, { hers: 'nani' });
  ok('their own entry and photo, and an entry with none, are cleared', !r.listed.length && !r.records.length, r);

  r = await visit('mum', 'caregiver', { events: [], photos: [gone('j1')], notes: [] }, { j1: undefined }, { ownJourney: { j1: 1 } });
  ok('a photo from their own journey is theirs to clear', !r.listed.length, r);
  r = await visit('dad', 'owner', { events: [], photos: [gone('j1')], notes: [] }, { j1: undefined }, { otherJourney: { j1: 1 } });
  ok('one from someone else\'s journey is not, even for the owner', J(r.listed) === J(['j1']), r);
  r = await visit('dad', 'owner', { events: [], photos: [gone('hers')], notes: [] }, { hers: 'nani' }, { attached: false });
  ok('before the family is attached no photo is cleared', J(r.listed) === J(['hers']), r);

  console.log('\nremoving a photo any other way');
  const scoped = cut(APP, /^function executeScopedDelete\(scope\)\{[\s\S]*?\n\}/m, 'executeScopedDelete');
  const takeOff = cut(APP, /^async function removeEventPhoto\(id\)\{[\s\S]*?\n\}/m, 'removeEventPhoto');
  const restore = cut(APP, /^function restorePhoto\(id\)\{[\s\S]*?\n\}/m, 'restorePhoto');
  const others = (STORE.match(/PhotoStore\.someoneElses = function \(id\) \{[^\n]*\};/) || [''])[0];
  const listed = cut(APP, /^function babyDeletedPhotos\(\).*$/m, 'babyDeletedPhotos');
  /* A phone with the app's own maybeDelPhoto and "Delete data". circle: the records in the family's photo
     collection and who added each; anything else is private or not loaded. */
  const phone = (uid, role, state, circle, day, older) => {
    const left = Object.assign({}, circle), asked = [];
    let saves = 0, n = 0;
    const window = { LL: { role, deleteNote() {} } };
    const PhotoStore = { async del(pid) { asked.push(pid); if (role === 'owner' || circle[pid] === uid) delete left[pid]; } };
    window.PhotoStore = PhotoStore;
    new Function('PhotoStore', 'photosRef', 'otherPregPhotoIds', 'ownPregPhotoIds', 'circlePhotoAuthor', 'circlePhotoIds', 'auth', 'window', may + '\n' + others)(
      PhotoStore, {}, {}, {}, circle, Object.fromEntries(Object.keys(circle).map((k) => [k, 1])), { currentUser: { uid } }, window);
    const body = older ? canEdit + '\n' + V524 + '\n' + listed + '\nreturn { purge: purgeRecentlyDeleted, trash: babyDeletedPhotos };'
      : [canEdit, inUse, purge, scoped, listed, takeOff, restore].join('\n') + '\nreturn { remove: maybeDelPhoto, purge: purgeRecentlyDeleted, erase: executeScopedDelete, trash: babyDeletedPhotos, takeOff: removeEventPhoto, restore: restorePhoto };';
    const run = new Function('state', 'now', 'myUid', 'persist', 'window', 'PhotoStore', 'uid', 'closeHubIfAny', 'openEdit', 'render', 'toast', 'openTrash', body)(
      state, () => (day || 100) * DAY, () => uid, () => { saves++; }, window, PhotoStore, () => 'new' + (++n), () => {}, () => {}, () => {}, () => {}, () => {});
    return Object.assign(run, { asked, left, saves: () => saves });
  };
  const held = (state) => (state.photos || []).map((p) => p.photoId).sort();
  const shown = (state) => (state.photos || []).filter((p) => !p.deleted).length;

  /* A caregiver takes dad's photo off their own log entry (the same road as swapping a picture). */
  const swap = async () => {
    const state = { events: [{ id: 'e', babyId: 'b', time: 90 * DAY, authorId: 'nani', photoId: 'dads' }], photos: [], notes: [], babies: [], activeBabyId: 'b' };
    const p = phone('nani', 'caregiver', state, { dads: 'dad' });
    await p.takeOff('e');
    return { state, p };
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  let { state, p } = await swap();
  ok('it stays listed and no delete is tried', !p.asked.length && J(held(state)) === J(['dads']) && p.saves() > 0, [p.asked, state.photos]);
  ok('it is not in the album', shown(state) === 0, state.photos);
  let owner = phone('dad', 'owner', state, { dads: 'dad' });
  let row = owner.trash()[0] || {};
  ok('the owner sees it in Recently deleted, under that baby, with who took it off and when',
    owner.trash().length === 1 && row.photoId === 'dads' && row.babyId === 'b' && row.deletedBy === 'nani' && row.deletedAt === 100 * DAY && row.createdAt === 90 * DAY, row);
  owner.restore(row.id);
  ok('and brings it back whole: in the album, record and picture still there', shown(state) === 1 && !state.photos[0].deletedAt && !owner.asked.length && !!owner.left.dads, [state.photos, owner.left]);

  ({ state, p } = await swap());
  owner = phone('dad', 'owner', state, { dads: 'dad' }, 129); owner.purge(); await tick();
  ok('still there on day 29', J(held(state)) === J(['dads']) && !owner.asked.length, [state.photos, owner.asked]);
  let hers = phone('nani', 'caregiver', state, { dads: 'dad' }, 131); hers.purge(); await tick();
  ok('the caregiver\'s phone never clears it', J(held(state)) === J(['dads']) && !hers.asked.length, state.photos);
  owner = phone('dad', 'owner', state, { dads: 'dad' }, 131); owner.purge(); await tick();
  ok('gone on day 31 from the owner\'s phone, record and entry', !held(state).length && !Object.keys(owner.left).length, [state.photos, owner.left]);

  console.log('\na phone that has not updated yet');
  ({ state, p } = await swap());
  let v = phone('nani', 'caregiver', state, { dads: 'dad' }, 129, true); v.purge(); await tick();
  ok('before day 30 an older phone lists it too', J(held(state)) === J(['dads']) && v.trash().length === 1, state.photos);
  v = phone('nani', 'caregiver', state, { dads: 'dad' }, 131, true); v.purge(); await tick();
  ok('after day 30 a caregiver\'s older phone takes it off its own list', !held(state).length && J(Object.keys(v.left)) === J(['dads']), [state.photos, v.left]);
  ({ state, p } = await swap());
  v = phone('dad', 'owner', state, { dads: 'dad' }, 131, true); v.purge(); await tick();
  ok('an owner\'s older phone clears it, picture and all', !held(state).length && !Object.keys(v.left).length, [state.photos, v.left]);
  state = { events: [], notes: [], babies: [], activeBabyId: 'b', photos: [{ id: 'k', photoId: 'dads', deleted: true, unlisted: true, deletedAt: 1 }] };
  v = phone('nani', 'caregiver', state, { dads: 'dad' }, 100, true);
  ok('an entry kept for "Delete data" is not listed on an older phone either', v.trash().length === 0);
  v.purge(); await tick();
  ok('a caregiver\'s older phone takes it off its own list at once', !held(state).length && J(Object.keys(v.left)) === J(['dads']), [state.photos, v.left]);

  for (const [what, uid, role, circle] of [['their own photo', 'nani', 'caregiver', { x: 'nani' }], ['the owner, anyone\'s', 'dad', 'owner', { x: 'nani' }], ['a private or not-yet-loaded photo', 'mum', 'caregiver', {}]]) {
    state = { events: [], photos: [], notes: [], babies: [] };
    p = phone(uid, role, state, circle);
    await p.remove('x');
    ok(what + ': deleted as before, nothing added to the shared record', J(p.asked) === J(['x']) && !held(state).length, [p.asked, state.photos]);
  }
  state = { events: [{ id: 'e', photoId: 'dads' }], photos: [], notes: [], babies: [] };
  p = phone('nani', 'caregiver', state, { dads: 'dad' });
  await p.remove('dads');
  ok('a photo still used elsewhere is left alone', !p.asked.length && !held(state).length, state.photos);

  state = { events: [], notes: [], babies: [{ id: 'b', avatarPhotoId: 'dads' }], photos: [{ id: '1', babyId: 'b', photoId: 'dads' }, { id: '2', babyId: 'b', photoId: 'hers' }] };
  p = phone('nani', 'caregiver', state, { dads: 'dad', hers: 'nani' });
  p.erase({ photos: true });
  ok('"Delete data" run by a caregiver: that caregiver\'s own go at once', J(p.asked) === J(['hers']), p.asked);
  ok('the rest leave the album and wait for someone who may delete them', shown(state) === 0 && J(held(state)) === J(['dads']), state.photos);
  owner = phone('dad', 'owner', state, { dads: 'dad' });
  owner.purge(); await new Promise((r) => setTimeout(r, 0));
  ok('and the owner\'s next visit finishes it, without waiting 30 days', !held(state).length && !Object.keys(owner.left).length, state.photos);

  ok('the photo listener keeps who added each record', /circlePhotoAuthor\[pid\] = ch\.doc\.data\(\)\.authorId;/.test(STORE));
  ok('and another account signing in starts without them', /circlePhotoIds = \{\}; circlePhotoAuthor = \{\};/.test(STORE));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'RECENTLY-DELETED-PURGE: FAIL' : 'RECENTLY-DELETED-PURGE: PASS');
  process.exit(fail ? 1 : 0);
})();
