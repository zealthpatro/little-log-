/* What she keeps after a pregnancy, on more than one device: the REAL functions, lifted from app/store-firebase.js by name,
 * two devices and a stand-in for the server whose answers this test holds and gives by hand.
 *
 * test/archive-whole-record-emulator.test.js proves the same on the real client and the real server (rows B to H there).
 * This is the fast half, for the orders of events that cannot be staged there: an answer that comes while somebody else is
 * signed in, the first of two saves refused, a waiting save that was read back and then refused, and an older Cubby that
 * opens what this one saved.
 *
 *   node test/kept-list.test.js [store-firebase.js]     every row, then every broken copy, each of which must turn a row red
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const STORE = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'app', 'store-firebase.js'), 'utf8');
const NAMES = ['stableStringify', 'plainCopy', 'pregArchNow', 'pregArchCacheKey', 'pregArchList', 'pregArchFull', 'pregArchNot', 'pregArchDiff', 'pregArchPut', 'pregArchShown', 'pregArchUnsent',
  'savePregArchiveCache', 'applyPregArchive', 'syncPregArchive'];
const EARLIER = '\n' + fs.readFileSync(path.join(__dirname, 'helpers', 'kept-list-v553.js'), 'utf8');
const VARS = 'knownPregArchive = null; pregArchiveLoaded = false; pregArchiveStamp = 0; pregArchCacheSig = null; pregArchOn = []; pregArchSent = []; pregArchGone = []; pregArchCh = null; pregArchFor = null; deletingAccount = false;';
function lift(src, name) {
  const m = new RegExp('\\n {2}(?:async )?function ' + name + '\\s*\\(').exec(src);
  if (!m) throw new Error('not in the store: ' + name);
  for (let j = src.indexOf('{', src.indexOf(')', m.index)), d = 0; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) return src.slice(m.index, j + 1); }
  throw new Error('no end: ' + name);
}
const copy = (v) => JSON.parse(JSON.stringify(v));
const sorted = (v) => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const settle = () => new Promise((r) => setImmediate(() => setImmediate(r)));

async function rows(src) {
  const code = NAMES.map((n) => lift(src, n)).join('\n'), red = [], all = [];
  const earlier = code + '\n' + ['savePregArchiveCache', 'applyPregArchive', 'syncPregArchive'].map((n) => lift(EARLIER, n)).join('\n');   // the later one of a name counts
  const row = (n, got, want) => { all.push(n); if (got !== want) red.push(n + ': ' + got + '   should be ' + want); };
  let clock = 1000, server = {};
  // What Firestore does with a union, a removal and a plain value, in the order the steps stand in the write.
  const land = (on, steps) => steps.forEach(([uid, o]) => {
    const d = on[uid] = on[uid] || {};
    Object.keys(o).forEach((k) => {
      const v = o[k]; if (!v || !v.how) { d[k] = copy(v); return; }
      const was = d[k] || [];
      d[k] = v.how === 'out' ? was.filter((x) => !v.list.some((e) => same(e, x))) : was.concat(copy(v.list).filter((e) => !was.some((x) => same(x, e))));
    });
  });
  const device = (behind, older) => {
    const kept = older ? older.kept : {}, waiting = [], D = { waiting, kept, answers: 'at once' };
    const send = (steps) => {
      if (D.answers === 'at once') { land(server, steps); return Promise.resolve(); }
      if (D.answers === 'no') return Promise.reject(Object.assign(new Error('refused'), { code: 'permission-denied' }));
      return new Promise((yes, no) => waiting.push({ steps, take: () => { land(server, steps); yes(); }, refuse: () => no(Object.assign(new Error('refused'), { code: 'permission-denied' })) }));
    };
    const c = D.c = { console: { warn() {} }, navigator: { onLine: true }, window: {}, state: { pregnancyArchive: [] }, Date: { now: () => clock - (behind || 0) }, saveFailed() {}, keptPregPhotosChanged() {},
      localStorage: { getItem: (k) => (k in kept ? kept[k] : null), setItem: (k, v) => { kept[k] = String(v); } },
      firebase: { firestore: { FieldValue: { arrayUnion: (...list) => ({ how: 'in', list }), arrayRemove: (...list) => ({ how: 'out', list }) } } },
      db: { collection: () => ({ doc: (uid) => (older ? { set: (o) => send([[uid, o]]) } : uid) }), batch: () => { const steps = []; return { set: (uid, o) => steps.push([uid, o]), commit: () => send(steps) }; } } };
    vm.createContext(c); vm.runInContext('var ' + VARS.replace(/; (?=\w)/g, ', ') + '\n' + (older ? earlier : code), c);
    D.open = (uid, seen) => { D.uid = uid || 'mia'; c.state.pregnancyArchive = []; vm.runInContext(VARS, c); c.applyPregArchive(D.uid, copy((seen || server)[D.uid] || {})); };
    D.save = async () => { c.savePregArchiveCache(D.uid); c.syncPregArchive(D.uid); await settle(); };
    D.put = (id) => { clock += 1000; c.state.pregnancyArchive.unshift(entry(id, { endedAt: clock })); };
    D.keep = async (id) => { D.put(id); await D.save(); };
    D.change = async (fn) => { clock += 1000; c.state.pregnancyArchive = c.state.pregnancyArchive.filter((a) => fn(a) !== false); await D.save(); };
    D.shows = () => names(c.state.pregnancyArchive);
    return D;
  };
  const entry = (id, o) => Object.assign({ id, endedAt: 1, moments: [1], journey: {} }, o);
  const names = (l) => (l || []).map((a) => (a.id || 'no id') + (a.v || '') + (a.moments.length ? '' : ' bare')).sort().join(', ');
  const there = (uid) => names((server[uid || 'mia'] || {}).pregnancyArchive);
  const start = (list, n, behind) => { clock = 1000; server = { mia: { pregnancyArchive: list, pregnancyArchiveAt: 1 } }; return Array.from({ length: n }, (_, i) => { const D = device(i ? behind : 0); D.open(); return D; }); };
  let P, T;

  [P, T] = start([entry('first')], 2); await P.keep('second'); await T.keep('third');
  row('open on two devices, each keeps one', there(), 'first, second, third'); P.open(); row('and both show it', P.shows(), 'first, second, third');
  row('the newest first', P.c.state.pregnancyArchive.map((a) => a.id).join(), 'third,second,first');
  [P, T] = start([entry('first')], 2); P.answers = 'later'; await P.keep('second'); await T.keep('third'); P.waiting[0].take(); await settle();
  row('one of them with no signal', there(), 'first, second, third');
  [T, P] = start([], 2, 60000); await T.keep('first'); P.open(); P.put('second'); P.c.savePregArchiveCache('mia'); P.open();
  row('a device whose clock is behind, closed before it sent: shows', P.shows(), 'first, second'); await P.save(); row('and is sent', there(), 'first, second');
  [P] = start([entry('first')], 1); P.kept['cubby-pregarch-mia'] = JSON.stringify({ at: 9e9, arr: [entry('old')] }); P.open(); await P.save(); row('a copy from an earlier Cubby goes on top', there(), 'first, old');
  [P] = start([entry('first')], 1); P.kept['cubby-pregarch-mia'] = JSON.stringify({ at: 9e9, arr: [] }); P.open(); await P.save(); row('and takes nothing out', there(), 'first');

  const noId = entry('x'); delete noId.id;
  [P, T] = start([noId, entry('first')], 2); await P.keep('second'); await T.keep('third'); row('an entry without an id stays', there(), 'first, no id, second, third'); T.open(); row('and shows', T.shows(), 'first, no id, second, third');
  [P] = start([entry('first', { v: 1 }), entry('other'), entry('first', { v: 2 })], 1); row('two with one id: the one that arrived last', P.shows(), 'first2, other'); await P.keep('second'); row('and so on the server', there(), 'first2, other, second');
  [P] = start([entry('first'), entry('other')], 1); server.mia.pregnancyArchive = [entry('first', { v: 'b' }), entry('other')]; await P.change((a) => { if (a.id === 'first') a.moments = []; });
  row('it stood there differently: nothing is lost', there(), 'first bare, firstb, other'); P.open(); row('and it shows once', P.shows(), 'first bare, other'); await P.save(); row('and so on the server', there(), 'first bare, other');

  for (const [how, fn, want] of [['its memories', (a) => { a.moments = []; }, 'firstc bare'], ['all of it', () => false, '']]) {
    [P, T] = start([entry('first')], 2); T.answers = 'later'; await T.change((a) => { a.v = 'c'; }); await P.change(fn); T.waiting[0].take(); await settle(); T.answers = 'at once';
    P.open(); T.open(); row('removed here (' + how + '), changed there: stays removed here', P.shows(), want); row('and there (' + how + ')', T.shows(), want); await P.save(); row('and on the server (' + how + ')', there(), want);
  }

  [P] = start([], 1); P.answers = 'no'; await P.keep('first'); P.answers = 'at once'; await P.keep('second'); row('refused: goes out with the next save', there(), 'first, second');
  [P] = start([], 1); P.answers = 'later'; await P.keep('first'); await P.keep('second'); P.waiting[0].refuse(); await settle(); P.waiting[1].take(); await settle(); P.answers = 'at once'; await P.save(); row('the first of two refused: both arrive', there(), 'first, second');
  // Closed with a save waiting. The next opening reads her record with that save on it, and then the server refuses it.
  for (const [what, act, want] of [['kept', (D) => D.keep('third'), 'first, second, third'], ['removed', (D) => D.change((a) => a.id !== 'first'), 'second']]) {
    [P] = start([entry('first'), entry('second')], 1); P.answers = 'later'; await act(P); const seen = copy(server); land(seen, P.waiting[0].steps); P.answers = 'at once';
    P.open('mia', seen); row(what + ' with no signal, opened again', P.shows(), want); P.open(); row(what + ', then refused: still so', P.shows(), want); await P.save(); row(what + ', and goes out', there(), want);
  }

  // Somebody else signs in on the device while a save of hers waits, and its answer comes then.
  for (const answer of ['take', 'refuse']) {
    [P] = start([entry('first')], 1); server.dan = { pregnancyArchive: [entry('his')], pregnancyArchiveAt: 1 }; P.answers = 'later'; await P.keep('second'); P.answers = 'at once'; P.open('dan');
    P.waiting[0][answer](); await settle(); await P.keep('theirs'); row('the next person keeps one (' + answer + ')', there('dan'), 'his, theirs');
    P.open('dan'); row('sees theirs alone (' + answer + ')', P.shows(), 'his, theirs'); P.open(); await P.save(); row('and hers is hers (' + answer + ')', P.shows() + ' | ' + there(), 'first, second | first, second');
    row('nothing of one is kept for the other (' + answer + ')', ['mia', 'dan'].map((u) => names((JSON.parse(P.kept['cubby-pregarch-' + u] || '{}')).arr)).join(' | '), 'first, second | his, theirs');
  }
  // Back again before the first save is answered: the same page holds her list a second time.
  for (const [answer, want] of [['take', 'first, second, third'], ['refuse', 'first, second, third']]) {
    [P] = start([entry('first')], 1); server.dan = { pregnancyArchive: [entry('his')], pregnancyArchiveAt: 1 }; P.answers = 'later'; await P.keep('second'); P.answers = 'at once';
    P.open('dan'); P.open(); P.answers = 'later'; await P.save(); P.waiting[0][answer](); await settle(); P.waiting.slice(1).forEach((w) => w[answer]()); await settle(); P.answers = 'at once'; await P.keep('third');
    row('the next person and back, her save answered only then (' + answer + ')', P.shows() + ' | ' + there(), want + ' | ' + want); row('theirs is untouched (' + answer + ')', there('dan'), 'his');
    P.open(); row('and opened again (' + answer + ')', P.shows(), want);
  }
  // The way back: v553 on the same phone, with the record and the copy this one left there.
  const back = (D) => { const O = device(0, D); O.open(); return O; };
  let O; [P] = start([], 1); await P.keep('first'); await P.keep('second'); O = back(P); row('an older Cubby opens it', O.shows(), 'first, second'); await O.save(); await O.keep('third'); row('and keeps one more', there(), 'first, second, third'); P.open(); row('and this one after it', P.shows(), 'first, second, third');
  [P] = start([entry('first')], 1); P.answers = 'later'; await P.keep('second'); O = back(P); row('an older Cubby, with one not sent yet', O.shows(), 'first, second'); await O.save(); row('sends it', there(), 'first, second');
  [P] = start([entry('first'), entry('second')], 1); await P.change((a) => a.id !== 'first'); O = back(P); await O.save(); row('an older Cubby, one removed before', O.shows() + ' | ' + there(), 'second | second'); await O.change(() => false); P.open(); await P.save(); row('and one removed there', (P.shows() || 'none') + ' | ' + (there() || 'none'), 'none | none');
  for (const behind of [0, 60000]) {
    [P, T] = start([], 2, behind); await P.keep('first'); T.open(); await T.keep('second'); O = back(P); await O.save();
    row('a second device keeps one, ' + (behind ? 'its clock behind' : 'its clock right') + ', and an older Cubby opens on the first', O.shows() + ' | ' + there(), 'first, second | first, second');
  }
  // Her account is being deleted while a save is still to be answered.
  [P] = start([], 1); P.answers = 'later'; await P.keep('first'); P.c.deletingAccount = true; delete P.kept['cubby-pregarch-mia']; P.waiting[0].take(); await settle(); row('an answer during a deletion leaves nothing on the device', String(P.kept['cubby-pregarch-mia']), 'undefined');
  return { red, all };
}

(async () => {
  let bad = 0; const say = (ok, n) => { if (!ok) bad++; console.log((ok ? '  ok   ' : '  FAIL ') + n); };
  const { red, all } = await rows(STORE); all.forEach((n) => say(!red.some((r) => r.startsWith(n + ': ')), n)); red.forEach((r) => console.log('       ' + r));
  console.log('\nbroken copies: each must turn a row red');
  const COPIES = [
    ['a device sends all it has', '{ pregnancyArchive: F.arrayUnion.apply(F, ch.add), pregnancyArchiveAt: at1 }', '{ pregnancyArchive: is, pregnancyArchiveAt: at1 }'],
    ['the copy on the device takes the place of the server\'s', 'pregArchShown(pregArchPut(list, pregArchList(ch.out), pregArchList(ch.add)), pregArchGone)', 'pregArchShown(cache && (cache.at || 0) > cloudAt ? cache.arr : list, pregArchGone)'],
    ['an entry without an id is passed over', 'return !x.a.id || (last[x.a.id] === x.i && !no[x.a.id]);', 'return last[x.a.id] === x.i && !no[x.a.id];'],
    ['two with one id both show', '(last[x.a.id] === x.i && !no[x.a.id])', '!no[x.a.id]'],
    ['they show in the order they arrived', '.sort(function (x, y) { return (y.a.endedAt || 0) - (x.a.endedAt || 0) || x.i - y.i; })', ''],
    ['what was removed is not remembered', 'gone.forEach(function (g) { no[g] = 1; });', ''],
    ['what was removed is not told to the server', 'ch.gone.length ? { pregnancyArchiveGone: F.arrayUnion.apply(F, ch.gone) } : {}', '{}'],
    ['a refusal is taken for a yes', 'pregArchSent = pregArchPut(pregArchSent, ch.add, ch.out); knownPregArchive = null;', 'knownPregArchive = null;'],
    ['what was read counts as sent', 'plainCopy(pregArchPut(list, pregArchList(ch.add), pregArchList(ch.out)))', 'plainCopy(list)'],
    ['one copy on the device, whoever is signed in', "return 'cubby-pregarch-' + uidNow;", "return 'cubby-pregarch-mia';"],
    ['an answer counts for whoever is signed in', 'mine = function () { return pregArchFor === uidNow; }', 'mine = function () { return true; }'],
    ['what is still to be sent is worked out once', 'if (!pregArchCh || pregArchCh.sig !== sig || pregArchCh.on !== pregArchOn)', 'if (!pregArchCh)'],
    ['the time beside the list can go back', 'return Math.max(Date.now(), pregArchiveStamp + 1);', 'return Date.now();'],
    ['an answer during a deletion is kept', 'if (mine() && !deletingAccount)', 'if (mine())']
  ];
  for (const [n, a, b] of COPIES) {
    if (STORE.split(a).length !== 2) { say(false, 'broken copy, ' + n + ': its line is not found once'); continue; }
    const got = (await rows(STORE.replace(a, () => b))).red; say(got.length > 0, 'broken copy, ' + n + ': ' + got.length + ' red' + (got[0] ? ' (' + got[0].split(':')[0] + ')' : ''));
  }
  console.log('\n' + (bad ? 'KEPT-LIST: FAIL' : 'KEPT-LIST: PASS'));
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
