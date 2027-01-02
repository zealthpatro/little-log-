/* The phone of someone she shares a pregnancy with asks for the pictures that pregnancy names, and for no others: the REAL
 * functions, lifted from app/store-firebase.js by name, with a stand-in for the address her pictures sit at. It writes down
 * every question the phone asks, and answers only what was asked.
 *
 * test/shared-pictures-emulator.test.js proves the same with two phones, the real client and the real rules. This is the fast
 * half, and the one for what he keeps himself: a keepsake that comes late, one he removes, one removed on another device.
 *
 *   node test/shared-pictures.test.js [store-firebase.js]     every row, then every broken copy, each of which must turn its own
 *                                                             row red. With another store named: the rows alone.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const OTHER = process.argv[2], STORE = fs.readFileSync(OTHER || path.join(__dirname, '..', 'app', 'store-firebase.js'), 'utf8');
const NAMES = ['ingestId', 'stableStringify', 'plainCopy', 'pregArchNow', 'pregArchCacheKey', 'pregArchList', 'pregArchFull', 'pregArchNot', 'pregArchDiff', 'pregArchPut', 'pregArchShown',
  'pregArchUnsent', 'savePregArchiveCache', 'applyPregArchive', 'handlePregPhotoSnap', 'ensureOtherPregPhotoListener', 'scheduledPush'];
const NEWER = ['pregPhotoNames', 'keptPregPhotosChanged', 'dropOtherPregPhoto'];   // a store from before them has none
function lift(src, name) {
  const m = new RegExp('\\n {2}(?:async )?function ' + name + '\\s*\\(').exec(src);
  if (!m) { if (NEWER.includes(name)) return ''; throw new Error('not in the store: ' + name); }
  for (let j = src.indexOf('{', src.indexOf(')', m.index)), d = 0; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) return src.slice(m.index, j + 1); }
  throw new Error('no end: ' + name);
}

function rows(src) {
  const code = NAMES.concat(NEWER).map((n) => lift(src, n)).join('\n'), red = [], all = [];
  const row = (n, got, want) => { all.push(n); if (got !== want) red.push(n + ': ' + got + '   should be ' + want); };
  /* Pat's phone. Mia's address holds a picture for every name in `there`. */
  const phone = (there) => {
    const P = { asked: [], up: {}, refuse: false }, waiting = [], store = {};
    const tell = (key, yes, no) => {
      const L = { on: true }; (P.up[key] = P.up[key] || []).push(L); P.asked.push(key);
      waiting.push(() => { if (!L.on) return; if (P.refuse) { L.on = false; no({ code: 'permission-denied' }); } else yes(); });
      return () => { L.on = false; };
    };
    const doc = (id) => ({ id, exists: there.includes(id), data: () => ({ data: 'data:' + id, authorId: 'mia' }) });
    const photos = (owner) => ({
      onSnapshot: (yes, no) => tell('ALL of ' + owner, () => yes({ docChanges: () => there.map((id) => ({ type: 'added', doc: doc(id) })) }), no),
      doc: (id) => ({ onSnapshot: (yes, no) => tell(id, () => yes(doc(id)), no) })
    });
    const c = { console, setTimeout: () => 1, clearTimeout() {}, Date, savePrefs() {}, saveOutbox() {}, pushNow() {}, rerender() {}, holder: () => 'pat', window: {}, rawDocId: {}, ing: () => ({ id: (v) => v, photo: (v) => v }),
      localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } }, state: { pregnancyArchive: [] }, PhotoStore: { map: {}, privIds: {} }, circlePhotoIds: {},
      hhRef: { collection: () => ({ doc: (owner) => ({ collection: () => photos(owner) }) }) } };
    vm.createContext(c);
    vm.runInContext(`var otherPregPhotoIds = {}, pregPhotoUnsubOther = ${src.includes('pregPhotoUnsubOther = {}') ? '{}' : 'null'}, pregPhotoOtherOwner = null, pregPhotoOtherDoc = null, booted = true, applyingRemote = false, placeGone = false, pushTimer = null,
      knownPregArchive = null, pregArchiveLoaded = false, pregArchiveStamp = 0, pregArchCacheSig = null, pregArchOn = [], pregArchSent = [], pregArchGone = [], pregArchCh = null, pregArchFor = null;\n` + code, c);
    const settle = () => { while (waiting.length) waiting.shift()(); };
    P.c = c;
    P.record = (list, gone) => { c.applyPregArchive('pat', { pregnancyArchive: list, pregnancyArchiveAt: 1, pregnancyArchiveGone: gone || [] }); settle(); };
    P.shares = (data) => { c.ensureOtherPregPhotoListener(data ? 'mia' : null, data ? { data } : undefined); settle(); };
    P.change = (fn) => { fn(c.state); c.scheduledPush(); settle(); };
    P.has = () => Object.keys(c.PhotoStore.map).sort().join(', ');
    P.listens = () => Object.keys(P.up).filter((k) => P.up[k].some((L) => L.on)).sort().join(', ');
    P.once = () => Object.keys(P.up).every((k) => P.up[k].filter((L) => L.on).length < 2);
    return P;
  };
  const pics = (...ids) => ids.map((id) => ({ id: 'm-' + id, photoId: id, week: 20, at: 1 }));
  const now = (...ids) => ({ moments: pics(...ids), journey: { saved: { card2: { photoId: 'nowCard', at: 1 } } } });
  const kept = (id, o, ...ids) => Object.assign({ id, endedAt: 1, moments: pics(...ids), journey: {} }, o);
  const ALL = ['lossScan', 'lossCard', 'bornScan', 'bornCard', 'nowScan', 'nowCard', 'nowLater', 'hers'], birth = (id) => kept(id || 'birth', { loss: false, bornBabyId: 'b1', ownerUid: 'mia', journey: { card1: { photoId: 'bornCard', at: 1 } } }, 'bornScan');
  let P;

  // The staged address answers a phone that asks for all of it, so a row that finds nothing old means nobody asked.
  P = phone(ALL); vm.runInContext("hhRef.collection('pregnancy').doc('mia').collection('photos').onSnapshot(function (s) { handlePregPhotoSnap(s, otherPregPhotoIds); });", P.c); P.shares(null);
  row('(a phone that asks for the whole address is given what she kept, too)', ALL.every((id) => P.c.PhotoStore.map[id]), true);

  P = phone(ALL); P.record([]); P.shares(now('nowScan'));
  row('A it asks for the picture and the card picture of the pregnancy she shares, and for nothing else', P.asked.slice().sort().join(', '), 'nowCard, nowScan');
  row('A and has those two', P.has(), 'nowCard, nowScan');
  P.shares(now('nowScan', 'nowLater')); row('B one she adds is asked for', P.has(), 'nowCard, nowLater, nowScan'); row('B and none is asked for twice', P.once() && P.asked.length, 3);
  P.shares(now('nowLater')); row('B one she takes out goes', P.has(), 'nowCard, nowLater'); row('B and is no longer listened to', P.listens(), 'nowCard, nowLater');
  P.c.circlePhotoIds.nowLater = 1; P.shares(now()); row('B one that is in the family album too stays there', P.has(), 'nowCard, nowLater');
  P.c.circlePhotoIds = {}; P.shares(now('nowScan')); P.c.PhotoStore.map = { nowScan: 1, nowCard: 1 }; P.shares(null); row('B she stops sharing: none, and nothing is listened to', P.has() + '|' + P.listens(), '|');
  P = phone(ALL); P.refuse = true; P.shares(now('nowScan')); row('B the server says no: none, and nothing is listened to', P.has() + '|' + P.listens(), '|');
  P = phone(ALL); P.shares({ moments: [{ photoId: '../x' }, { photoId: '..' }, { photoId: '__a__' }, {}, null], journey: {} }); row('B a name that cannot be a picture is not asked for', P.asked.join(), '');

  P = phone(ALL); P.record([birth()]); P.shares(now('nowScan'));
  row('C his keepsake of a birth has its pictures', P.has(), 'bornCard, bornScan, nowCard, nowScan');
  P = phone(ALL); P.record([kept('loss', { loss: true, ownerUid: 'mia' }, 'lossScan'), kept('old', {}, 'lossCard')]); P.shares(now('nowScan'));
  row('C an entry that is not a birth brings none', P.has(), 'nowCard, nowScan');
  P = phone(ALL); P.record([kept('else', { bornBabyId: 'b9', ownerUid: 'zoe' }, 'hers')]); P.shares(now('nowScan')); row('C nor does a keepsake of someone else\'s', P.has(), 'nowCard, nowScan');
  P = phone(ALL); P.record([kept('early', { bornBabyId: 'b1' }, 'bornScan')]); P.shares(now('nowScan')); row('C one that does not say whose it was does', P.has(), 'bornScan, nowCard, nowScan');

  P = phone(ALL); P.record([]); P.shares(now('nowScan')); P.record([birth()]); row('D a keepsake that comes after the page opened brings its pictures', P.has(), 'bornCard, bornScan, nowCard, nowScan');
  P.change((s) => { s.pregnancyArchive = []; }); row('D he removes it: they go, and hers stay', P.has(), 'nowCard, nowScan');
  P = phone(ALL); P.record([]); P.shares(now('nowScan')); P.change((s) => { s.pregnancyArchive.unshift(birth()); }); row('D one he keeps here brings them', P.has(), 'bornCard, bornScan, nowCard, nowScan');
  P.change((s) => { s.pregnancyArchive[0].moments = []; s.pregnancyArchive[0].journey = {}; }); row('D its photos and cards alone removed: the same', P.has(), 'nowCard, nowScan');
  for (const [how, gone] of [['the keepsake', 'birth'], ['its photos and cards', 'birth/memories']]) {
    P = phone(ALL); P.record([birth()]); P.shares(now('nowScan')); P.record([birth()], [gone]); row('D ' + how + ' removed on another device: they go here', P.has(), 'nowCard, nowScan');
  }
  P = phone(ALL); P.record([birth(), birth('second')]); P.shares(now('nowScan', 'bornScan')); P.record([birth()], ['second']); row('D two keepsakes name one picture, one goes: it stays', P.has(), 'bornCard, bornScan, nowCard, nowScan');
  P.record([], ['second', 'birth']); row('D and it stays while her pregnancy names it', P.has(), 'bornScan, nowCard, nowScan');
  P = phone(ALL); P.record([birth()]); row('D nothing is asked for while nobody shares', P.asked.join(), '');
  return { red, all };
}

let bad = 0; const say = (ok, n) => { if (!ok) bad++; console.log((ok ? '  ok   ' : '  FAIL ') + n); };
const { red, all } = rows(STORE); all.forEach((n) => say(!red.some((r) => r.startsWith(n + ': ')), n)); red.forEach((r) => console.log('       ' + r));
if (!OTHER) {
  console.log('\nbroken copies: each must turn its own row red');
  const COPIES = [
    ['it listens to the whole address', "    var at = hhRef.collection('pregnancy').doc(owner).collection('photos');\n", "    var at = hhRef.collection('pregnancy').doc(owner).collection('photos'); at.onSnapshot(function (s) { handlePregPhotoSnap(s, otherPregPhotoIds); }, function () {});\n", 'A it asks'],
    ['the cards are passed over', 'add(data.moments, data.journey && data.journey.saved);', 'add(data.moments);', 'A it asks'],
    ['it asks once and never again', 'pregPhotoOtherDoc = owner ? d : null;\n    if (!owner || !hhRef) return;', 'pregPhotoOtherDoc = owner ? d : null;\n    if (!owner || !hhRef || same) return;', 'B one she adds'],
    ['it asks again each time', '      if (pregPhotoUnsubOther[raw]) return;\n', '', 'B and none is asked for twice'],
    ['one no longer named is still listened to', 'if (same && names[raw]) return;', 'if (same) return;', 'B one she takes out'],
    ['what is let go stays in the app', '      dropOtherPregPhoto(ingestId(raw));\n', '', 'B she stops sharing'],
    ['the listener is not stopped', '      try { pregPhotoUnsubOther[raw](); } catch (e) {}\n', '', 'B and is no longer listened to'],
    ['the family album loses its own', 'delete otherPregPhotoIds[id]; delete PhotoStore.privIds[id];\n    if (!circlePhotoIds[id]) ', 'delete otherPregPhotoIds[id]; delete PhotoStore.privIds[id];\n    ', 'B one that is in the family album'],
    ['any name is asked for', "if (id && !/\\/|^\\.\\.?$|^__.*__$/.test(id)) ids[id] = 1;", 'if (id) ids[id] = 1;', 'B a name that cannot'],
    ['a keepsake is passed over', '&& (!a.ownerUid || a.ownerUid === owner)) add(a.moments, a.journey);', '&& false) add(a.moments, a.journey);', 'C his keepsake'],
    ['an entry need not be a birth', 'if (a && a.bornBabyId && (', 'if (a && (', 'C an entry that is not a birth'],
    ['a keepsake may be anyone\'s', '(!a.ownerUid || a.ownerUid === owner)', 'true', 'C nor does a keepsake'],
    ['one that does not say whose is passed over', '(!a.ownerUid || a.ownerUid === owner)', '(a.ownerUid === owner)', 'C one that does not say'],
    ['his record comes and nothing follows', '    savePregArchiveCache(uidNow);\n    keptPregPhotosChanged();\n', '    savePregArchiveCache(uidNow);\n', 'D a keepsake that comes after'],
    ['he changes it here and nothing follows', 'savePregArchiveCache(holder()); keptPregPhotosChanged();', 'savePregArchiveCache(holder());', 'D he removes it']
  ];
  for (const [n, a, b, want] of COPIES) {
    if (STORE.split(a).length !== 2) { say(false, 'broken copy, ' + n + ': its line is not found once'); continue; }
    let r; try { r = rows(STORE.replace(a, () => b)).red; } catch (e) { r = ['threw: ' + e.message]; }
    say(r.some((x) => x.startsWith(want)), 'broken copy, ' + n + ': "' + want + '" red' + (r.some((x) => x.startsWith(want)) ? '' : '  ' + JSON.stringify(r)));
  }
}
console.log('\n' + (bad ? 'SHARED-PICTURES: FAIL (' + bad + ')' : 'SHARED-PICTURES: PASS'));
process.exit(bad ? 1 : 0);
