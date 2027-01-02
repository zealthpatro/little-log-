/* Who may see her pregnancy, and each part of her health, is what she tapped last, on any of her phones; and a pregnancy she
 * has closed stays closed. The real app, twice as her and once as him, against the Firestore and Auth emulators and the real
 * rules. What he may see is asked by his own signed-in app, of the server, for every part, for as long as the row lasts.
 *
 *   OFF   phone A has no signal and she logs something in every part; on phone B she takes him off; A comes back.
 *         He is given nothing, at no moment, and phone B does not bring him back. What she logged is all there.
 *   ON    the same, and on phone B she adds him: he stays on, and sees what she logged. Nobody ever sees her mood notes.
 *   END   the same, and on phone B she closes the pregnancy, kept or cleared: no part of it is on the server again. Every phone
 *         is opened once more, and she moves on from the quiet page: none of them shows it, his neither.
 *   DAY   an ordinary day on one phone: a start makes each record, he sees what she logs while he is on, and nothing after.
 *   A comes back in two ways: its signal is back; or Cubby was closed, and is opened again.
 *   What a phone hears and what it sends go over two lines, and either can be first. END stages both orders: the other line
 *   opens only once the first has done its part. From the first word that it is gone, phone A never has it again, on its
 *   screen or in its memory, whatever it still had to send.
 *   COLD  phone A is opened without a signal and she adds to her bag; on phone B she takes him off, or closes it: as OFF, and END.
 *   ADD   phone A has no signal and she adds Nan there; on phone B she takes him off: Nan is on every list, and he on none.
 *   TAP   she logs something and taps who may see it in the same moment, with a signal and without: both hold, there and here.
 *   NEW   a part the server has no record of: her first entry in it on phone A, while on phone B she adds him to it and logs
 *         something else: he stays on, and both are there. Nothing is written for a part with nothing in it.
 *   SAYS  her tap says which pregnancy it is for, of her journey and of each part, one without a record too; taking a person off
 *         says nothing, and is taken whenever it arrives.
 *   LESS  she takes him off on phone A without a signal, and on phone B the next one is started meanwhile: he is off, and nobody
 *         else comes onto a list of it.
 *   GONE  the same, and on phone B she closes the pregnancy: no part of it is on the server again, not the tapped one either.
 *   HELD  her own journey's listener is refused and listens again: "not there" from what the phone holds takes nothing off the
 *         screen, from the server it does.
 *   LINE  phone A comes back on two lines, and hears that the pregnancy is closed while its own save cannot go out yet: from then
 *         on it does not hold it or show it, not for a moment, nor when its listener is refused and listens again. Counted from
 *         what a listener of the test's own hears, whatever the app makes of it.
 *         LINE3 and LINE4: she starts the next one on phone B meanwhile, or while phone A is put away with an entry unsent: it is
 *         whole, everywhere.
 *   OLD   one from before Cubby noted when a pregnancy was started is there when she opens it without a signal.
 *   BACK  a closed one that another phone puts on the server again, whole, is on phone A's screen again.
 *   NEXT  the last one's end is heard while a new one is on the screen and has not gone out: the new one stays, and goes out.
 *   EARLY LATE   the same, with entries of the last one still waiting here, in three orders, and with a phone that is slow to take
 *         in its own save: every record of the new one is made, for nobody else to see, with only its own entries.
 *   ONCE CUT SHUT   she starts one, and logs again, or Cubby is closed, or she closes it, before the start was answered: each
 *         record is made once, and a closed one is gone everywhere.
 *   HALF  its journey is on the server and none of her health is: this phone has heard so, and what she logs next makes each part;
 *         or it still holds them, and makes none again.
 *   A save of this phone's on its way to a record that is gone makes the phone show one, with only that save in it: NEXT1, LATE3,
 *         LINE1, LINE2 and DOOR8 hold the wire so that it does, and it is never taken for her pregnancy, nor for part of the next.
 *   DOOR  another member's pregnancy is on her screen and she starts one, by the app's own buttons: with one of hers still going
 *         hers comes up and nothing is started; with one that was closed, or is over, the new one starts with nothing of it, and
 *         one that is over is kept, whole; and while the server cannot be heard nothing is started and nothing comes up.
 *   TAB   the same in a second tab, which only ever hears through the first.
 *   MOOD  her own notes go on into the next one, for nobody else to see.
 *   CLOCK the next one counts as the later one, whatever the clock of the phone she starts it on says.
 *   START she starts one without a signal and tells him; Cubby is closed and opened again before it went out: it stays, every
 *         record is made, and the list is the one she chose.
 *   MOVE  an old family's copy, with the journey on the server and one section still to be moved: the journey keeps its list, and
 *         what another phone wrote in that section meanwhile stays.
 *   AGAIN a start the server refused goes out whole with her next entry.
 *
 *   node test/who-may-see-emulator.test.js [--self-test]     SEEN_ONLY=OFF,DAY for some rows; SEEN_STORE=<file> serves that store
 *   SEEN_RULES=<file> puts those rules on the emulator; SEEN_OLD=<app dir>: in the LINE rows phone A runs that version.
 *   --self-test adds two broken copies, made where the app hands a write to Firestore, so they fit any version of the app:
 *   an entry carries the list this phone knows (OFF, ON), and an entry makes the record when it is not there (END). Then
 *   the app's own lines, broken one at a time: see OWN.   SEEN_COPIES=2,5 for some of those
 *   --part=1 to 5: the rows named in PARTS, or with --self-test the copies those rows are for. Neither: all of it.
 *   SEEN_TIMES=5 runs END with its signal back that many times, in both orders; SEEN_SLOW=6 on phones that much slower.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8867, AUTH_PORT = Number(process.env.AUTH_PORT) || 9867, WEB_PORT = Number(process.env.WEB_PORT) || 8868;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-seen';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-seen';
const SELF_TEST = process.argv.includes('--self-test');
const RULES = fs.readFileSync(process.env.SEEN_RULES || path.join(ROOT, 'firestore.rules'), 'utf8');

if (!process.env.SEEN_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-seen-'));
  fs.writeFileSync(path.join(scratch, 'firestore.rules'), RULES);
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'), `node ${[JSON.stringify(__filename)].concat(process.argv.slice(2)).join(' ')}`],
    { cwd: scratch, env: Object.assign({}, process.env, { SEEN_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  return;
}

let pass = 0, fail = 0, inCopy = false, red = [];
const ok = (n, c, extra) => {
  const at = inCopy ? '     |  ' : '  ';
  if (c) { pass++; if (!inCopy) console.log(at + 'ok   ' + n); return; }
  fail++; red.push(n); console.log(at + (inCopy ? 'red  ' : 'FAIL ') + n + (extra === undefined ? '' : '\n' + at + '     got: ' + JSON.stringify(extra).slice(0, 700)));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const stop = Date.now() + ms; for (;;) { const v = await Promise.resolve(fn()).catch(() => null); if (v || Date.now() > stop) return v || null; await sleep(150); } };
const DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
const val = (v) => v === null ? { nullValue: null } : typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : typeof v === 'boolean' ? { booleanValue: v }
  : Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } };
const plain = (v) => 'nullValue' in v ? null : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? Number(v.doubleValue) : 'booleanValue' in v ? v.booleanValue
  : 'timestampValue' in v ? v.timestampValue : 'arrayValue' in v ? (v.arrayValue.values || []).map(plain) : fields((v.mapValue || {}).fields);
const fields = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, x]) => [k, plain(x)]));
// A record, null where there is none, or an error that must never read as "nothing there".
const read = async (p) => { const r = await fetch(DOCS + p, { headers: ADMIN }); if (r.status === 404) return null; if (r.status !== 200) throw new Error('admin read ' + r.status); return fields((await r.json()).fields); };
const write = async (p, o) => { const r = await fetch(DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: val(o).mapValue.fields }) }); return r.ok ? '' : (await r.text()).slice(0, 300); };
// Several records in one step.
const together = async (all) => { const r = await fetch(DOCS.replace(/\/$/, '') + ':commit', { method: 'POST', headers: ADMIN, body: JSON.stringify({ writes: all.map(([p, o]) => ({ update: { name: DOCS.split('/v1/')[1] + p, fields: val(o).mapValue.fields } })) }) }); return r.ok ? '' : (await r.text()).slice(0, 300); };
const same = (a, b) => { const sort = (v) => Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v; return JSON.stringify(sort(a)) === JSON.stringify(sort(b)); };

const HERS = ['journey', 'health', 'careteam', 'conditions', 'mood'], SHOWN = HERS.slice(0, 4); // her mood notes are for nobody, ever
const ONLY = (process.env.SEEN_ONLY || '').split(',').filter(Boolean), OLD = process.env.SEEN_OLD, MINE = process.env.SEEN_STORE && fs.readFileSync(process.env.SEEN_STORE, 'utf8');

// The app's own lines, broken one at a time, and the rows each must turn red.
const PARTS = { 1: ['OFF', 'ON', 'END', 'DAY'], 2: ['COLD1', 'COLD2', 'ADD', 'TAP', 'SAYS', 'LESS1', 'LESS2', 'LINE1', 'LINE2', 'LINE3', 'LINE4', 'OLD', 'BACK'], 3: ['NEW', 'GONE', 'HELD', 'NEXT1', 'NEXT2', 'ONCE', 'CUT', 'SHUT1', 'SHUT2', 'START', 'MOVE', 'MOVE2', 'AGAIN'],
  4: ['EARLY1', 'EARLY2', 'EARLY3', 'LATE1', 'LATE2', 'LATE3', 'HALF1', 'HALF2', 'MOOD1', 'CLOCK'], 5: ['DOOR1', 'DOOR2', 'DOOR3', 'DOOR4', 'DOOR5', 'DOOR6', 'DOOR7', 'DOOR8', 'TAB1', 'TAB2', 'TAB3'] };
const PART = PARTS[(process.argv.find((a) => a.startsWith('--part=')) || '').slice(7)] || null;
const OWN = [
  ['every entry is taken for a start', ['OFF'], [['    return !!hers.owed[part] && hers.owed[part] !== 2;', '    return true;']]],
  // COLD1 alone: this copy sends a whole record, which this phone then shows as there, so it never hears the "gone" that COLD2 is about.
  ['a page that opens takes its first entry for a start', ['COLD1'], [['      else hers = { ref: hhRef, p: p, here: false, owed: {} };', '      else hers = { ref: null, p: null, here: false, owed: {} };']]],
  ['an entry still waiting keeps a closed one on the screen', ['COLD2'], [['(pregBack || closed) && ', 'pregBack && ']]],
  ['"not there" is believed before the server has said it', ['HELD'], [[' && !(doc.metadata && doc.metadata.fromCache);', ';']]],
  ['a save waiting for one that is gone counts as her journey', ['LINE1', 'LINE2', 'NEXT1', 'LATE3'], [['return d && d.ownerUid ? d : null;', 'return d || null;']]],
  ['the next one waits for this phone\'s last save', ['LINE3'], [['return d && d.ownerUid ? d : null;', 'return d && d.ownerUid && !doc.metadata.hasPendingWrites ? d : null;']]],
  ['an old one is taken for a closed one', ['OLD'], [['return d && d.ownerUid ? d : null;', 'return d && d.ownerUid && (!(doc.metadata.hasPendingWrites && doc.metadata.fromCache) || (d.data || {}).createdAt) ? d : null;']]],
  ['once it is closed, nothing more is heard', ['BACK'], [['            pregOwner = null; clearPregJourneyState();\n          }\n          pregBack = false;', '            pregOwner = null; clearPregJourneyState(); own.forEach(function (u) { u(); });\n          }\n          pregBack = false;']]],
  ['the last one\'s end closes the new one too', ['NEXT2'], [["(pregBack || closed) && !justBegun(state.pregnancy, 'journey')) {", '(pregBack || closed)) {']]],
  ['what is opened again is not known as hers', ['START'], [['      else hers = { ref: hhRef, p: p, here: false, owed: {} };', '      else { hers = { ref: null, p: null, here: false, owed: {} }; pregSharedFor = null; }']]],
  ['a move makes the journey again, for everybody', ['MOVE'], [['      if (journeyOwed) pregShared = ', '      if (true) pregShared = '], ['      if (journeyOwed) { pregSharedFor = p; hers', '      if (true) { pregSharedFor = p; hers']]],
  ['a refused entry is sent again as a whole record', ['END'], [['else if (had) writes.push(sendTo(base.doc(cat), out, by).catch(function (e) {', 'else if (had) writes.push(sendTo(base.doc(cat), out, by).catch(function () { return base.doc(cat).set({ ownerUid: uidNow, category: cat, data: data, sharedWith: shared }); }).catch(function (e) {']]],
  ['her tap sends the whole list this phone shows', ['ADD'], [['    if (on.length) put({ sharedWith: F.arrayUnion.apply(F, on), by: saysFor(p) });', '    if (on.length) { put({ sharedWith: next, by: saysFor(p) }); return 1; }']]],
  // Either alone keeps what she has just logged: it has gone out first, or it stays on top of what comes in.
  ['her tap goes before what she has just logged, and what comes in is taken as it is', ['TAP'], [['    syncPregJourney(u.uid); syncMaternal(u.uid); // what she has logged', '    // what she has logged'], ['    if (!start) syncPregJourney(u.uid);', '    if (false) syncPregJourney(u.uid);'], ['return was && changedHere(was, k, here) ? mergeBlobValue(', 'return false ? mergeBlobValue(']]],
  ['the first entry of a part is written whole', ['NEW'], [['.doc(cat), doc, { merge: true });', '.doc(cat), Object.assign({ data: {}, sharedWith: [] }, doc));']]],
  ['the first entry of a part does not ask for her journey', ['GONE'], [["    step.update(hhRef.collection('pregnancy').doc(uidNow), more.by ? { updatedAt: at, by: more.by } : { updatedAt: at });\n", '']]],
  ['a refused start is not owed again', ['AGAIN'], [['{ h.owed[part] = how; throw e; }', '{ throw e; }']]],
  ['a part counts as made once it is sent', ['LATE1', 'LATE2'], [['h.owed[part] = how === 1 ? 2 : 0;', 'h.owed[part] = 0;']]],
  ['what is heard of a part still to be made is taken in, until her health was read', ['EARLY1'], [['if (!its && justBegun(', 'if (!its && matLoaded && justBegun(']]],
  ['what is heard of a journey still to be made is taken in', ['LATE1'], [["    if (owner === me && one === 'other' && justBegun(state.pregnancy, 'journey')) return;", '']]],
  ['a part that was moved here is taken for a start', ['MOVE2'], [["hers.owed[c] = 'moved';", 'hers.owed[c] = 1;']]],
  ['a start writes to her own notes', ['EARLY2'], [["      if (cat === 'mood') return; // never shared; and", '      // and']]],
  ['her own notes stay behind', ['MOOD1'], [["first && doc.id === 'mood'", 'false']]],
  ['her own notes stay behind, in a second tab', ['TAB1'], [["cats[i] === 'mood'", 'false']]],
  ['notes go on from whatever is on the screen', ['DOOR1'], [['const keepMood=(prev&&pregHealthIsOwner()&&', 'const keepMood=(prev&&']]],
  ['the same, when they are trying', ['DOOR5'], [['const _priorMood=(state.pregnancy&&pregHealthIsOwner()&&', 'const _priorMood=(state.pregnancy&&']]],
  ['the door does not look for hers', ['DOOR2', 'TAB2'], [['const may=!(window.LL&&window.LL.pregMayStart)||window.LL.pregMayStart();', 'const may=true;']]],
  ['the door does not wait to hear', ['DOOR3'], [['if(may&&pregHealthReady()) return true;', 'if(pregHealthReady()) return true;']]],
  ['the door takes what the phone last held for an answer', ['DOOR3'], [[' || (it.live && it.doc.metadata.fromCache)', '']]],
  ['the same, on a phone that has heard nothing yet', ['DOOR6'], [['    if (pregAnsweredFor !== hhRef) return false;\n    if (!journeyIn(it.doc))', '    if (!journeyIn(it.doc))']]],
  ['a save waiting for hers, which is gone, counts as hers there', ['DOOR8'], [['if (!journeyIn(it.doc)) return true;', 'if (!it.doc.exists) return true;']]],
  ['the same, in a second tab', ['TAB3'], [['if (navigator.onLine === false || (it.live', 'if ((it.live']]],
  ['his page is not let go of first', ['DOOR2'], [['    clearPregJourneyState(); pregOwner = u.uid;', '    pregOwner = u.uid;']]],
  ['hers, brought up by the door, is not known as hers', ['DOOR2'], [['clearPregJourneyState(); pregOwner = u.uid;', 'clearPregJourneyState();']]],
  ['the door does not show hers', ['DOOR2'], [['{ viewingPreg=true; closeSheet(); render(); return false; }', 'return false;']]],
  ['the door shows hers when it is over', ['DOOR4'], [["may==='hers'&&!state.pregnancy.bornBabyId", "may==='hers'"]]],
  ['the next one is started by the phone\'s clock alone', ['CLOCK'], [['bornBabyId:null, createdAt:pregStartedAt(prev) };', 'bornBabyId:null, createdAt:now() };']]],
  ['the same, on the trying screen', ['CLOCK'], [['createdAt:pregStartedAt(state.pregnancy) };', 'createdAt:now() };']]],
  ['a care team that was never made cannot be added to', ['HALF1'], [['(state.pregnancy.careTeam=state.pregnancy.careTeam||[]).push(', 'state.pregnancy.careTeam.push(']]],
  ['health that is gone is made again from what this phone holds', ['HALF2'], [['        if (first) { matLoaded = true; ensureMaternalListeners._retryMs = 0; }', '        if (first) { matLoaded = true; ensureMaternalListeners._retryMs = 0; Object.keys(knownMat).forEach(function (c) { if (!(c in healthHeld)) delete knownMat[c]; }); }']]],
  ['her tap does not say which pregnancy it is for', ['SAYS'], [['F.arrayUnion.apply(F, on), by: saysFor(p) });', 'F.arrayUnion.apply(F, on) });']]],
  ['it says so where there is a record, and not for a first one', ['SAYS'], [['else sent.push(firstOfSection(u.uid, cat, change));', 'else sent.push(firstOfSection(u.uid, cat, { sharedWith: change.sharedWith }));']]],
  ['taking a person off says one too', ['SAYS'], [['F.arrayRemove.apply(F, off) });', 'F.arrayRemove.apply(F, off), by: saysFor(p) });']]],
  ['taking a person off sends the whole list this phone shows', ['LESS1', 'LESS2'], [['    if (off.length) put({ sharedWith: F.arrayRemove.apply(F, off) });', '    if (off.length) put({ sharedWith: next });']]]
];
const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), INDEX = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
const TIMES = Number(process.env.SEEN_TIMES) || 0, SLOW = Number(process.env.SEEN_SLOW) || 0;
let SERVED = MINE || '', PAGE = ''; // what the pages get in place of this checkout's store, and of its page, if anything

/* The broken copies. Every way the app can hand Firestore a write of one of her records, bent the one way the copy says. Runs
   in the page, before anything is signed in. */
const bend = (how) => {
  const FS = window.firebase.firestore, L = window.LL, part = (r) => { const m = /^households\/[^/]+\/(pregnancy\/[^/]+|mhealth\/[^/]+\/cat\/([^/]+))$/.exec(r.path || ''); return !m ? null : m[2] || 'journey'; };
  const list = (c) => c === 'mood' ? [] : c === 'journey' ? L.pregJourneyShared() : L.matShared(c);
  const isEntry = (d) => !!d && typeof d === 'object' && Object.keys(d).some((k) => k === 'data' || k.startsWith('data.'));
  // `data.bp` and the like, written out as what `set` with merge takes.
  const whole = (d) => { const o = {}; for (const k of Object.keys(d)) { const at = k.split('.'); let x = o; at.slice(0, -1).forEach((s) => { x = x[s] = x[s] || {}; }); x[at[at.length - 1]] = d[k]; } return o; };
  // The app says each change as path, value, path, value: put into the one form the rest here reads.
  const FP = FS.FieldPath, names = new WeakMap(); FS.FieldPath = function (...k) { const p = new FP(...k); names.set(p, k.join('.')); return p; };
  const one = (a, i) => { if (typeof a[i] !== 'string' && !names.has(a[i])) return; const d = {}; for (let k = i; k < a.length; k += 2) d[names.get(a[k]) || a[k]] = a[k + 1]; a.splice(i, a.length, d); };
  const more = (r, d) => { const c = part(r); if (!c || !isEntry(d) || 'sharedWith' in d) return d; window.__bent = (window.__bent || 0) + 1; return Object.assign({}, d, { sharedWith: list(c) }); };
  const make = (r, d) => { const c = part(r); window.__bent = (window.__bent || 0) + 1; return Object.assign(whole(d), { ownerUid: r.path.split('/')[3], sharedWith: list(c) }, c === 'journey' ? {} : { category: c }); };
  for (const [C, on] of [[FS.DocumentReference, false], [FS.WriteBatch, true], [FS.Transaction, true]]) { if (!C) continue; const P = C.prototype, set = P.set, update = P.update;
    if (how === 'list') {
      P.update = function (...a) { const i = on ? 1 : 0; one(a, i); a[i] = more(on ? a[0] : this, a[i]); return update.apply(this, a); };
      P.set = function (...a) { const i = on ? 1 : 0; a[i] = more(on ? a[0] : this, a[i]); return set.apply(this, a); };
    } else P.update = function (...a) { one(a, on ? 1 : 0); const r = on ? a[0] : this, d = a[on ? 1 : 0]; return part(r) && isEntry(d) ? set.apply(this, (on ? [r] : []).concat([make(r, d), { merge: true }])) : update.apply(this, a); }; }
};

(async () => {
  console.log('\nwho may see it is what she tapped last, and what she closed stays closed; real client, real rules\n');
  const serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serve.kill(); } catch (e) {} });
  const here = await until(async () => (await (await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`)).text()) === fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), 20000);
  ok('(the static server serves THIS checkout)', !!here);
  const dl = require('../tools/gate_downloads.js'), puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-features=LocalNetworkAccessChecks', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });

  const run = async (tag, how, rows, mark) => {
    const want = (r) => (rows || ONLY).length ? (rows || ONLY).includes(r) : true;
    const open = async (F, who, ctx) => {
      const fresh = !ctx; ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      if (fresh && F.old) { ctx.__old = F.old; F.old = ''; } // this phone keeps that version of the app
      const P = await ctx.newPage(); P.__down = !!(F.down || F.hush); P.__shut = F.shut || ''; if (F.down) await P.evaluateOnNewDocument(() => { window.__netDown = true; }); if (F.first) await P.evaluateOnNewDocument(F.first);
      await P.setRequestInterception(true); await P.setBypassServiceWorker(true);
      P.on('request', (rq) => { const u = rq.url();
        if (P.__shut && u.includes(P.__shut)) return rq.abort('internetdisconnected');
        if (P.__down && (u.includes(':' + FS_PORT + '/') || u.includes(':' + AUTH_PORT + '/'))) return rq.abort('internetdisconnected');
        const its = ctx.__old && /^http:\/\/[^/]+\/app\/([^?#]*)/.exec(u), at = its && path.join(ctx.__old, its[1] || 'index.html');
        if (at && fs.existsSync(at) && fs.statSync(at).isFile()) return rq.respond({ status: 200, contentType: /\.js$/.test(at) ? 'application/javascript' : /\.html$/.test(at) ? 'text/html; charset=utf-8' : /\.css$/.test(at) ? 'text/css' : /\.json$/.test(at) ? 'application/json' : 'application/octet-stream', body: fs.readFileSync(at) });
        if (PAGE && /\/app\/(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: PAGE });
        if (SERVED && /\/app\/store-firebase\.js(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'application/javascript', body: SERVED });
        rq.continue(); });
      await P.evaluateOnNewDocument(() => { const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine'); Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return window.__netDown ? false : d.get.call(this); } }); });
      // `__late`: what the server says from now on reaches the page, and is read only once this is 0 again. `__lateW`: the same for its answers to what the page sends.
      await P.evaluateOnNewDocument(() => { const f = window.fetch, g = ReadableStream.prototype.getReader, its = new WeakMap(); window.__late = 0; window.__lateW = 0; window.__lateHeld = 0;
        window.fetch = function (i, o) { const p = f.apply(this, arguments), at = /\/(Listen|Write)\/channel/.exec(String((i && i.url) || i)); if (at && ((o && o.method) || 'GET') === 'GET') p.then((r) => { if (r.body) its.set(r.body, at[1] === 'Write' ? '__lateW' : '__late'); }, () => {}); return p; };
        ReadableStream.prototype.getReader = function () { const r = g.apply(this, arguments); const k = its.get(this); if (k) { const read = r.read.bind(r); r.read = () => read().then(async (v) => { if (window[k] && (k === '__late' || (v.value && /writeResults/.test(new TextDecoder().decode(v.value))))) { if (k === '__late') window.__lateHeld++; while (window[k]) await new Promise((y) => setTimeout(y, 10)); } return v; }); } return r; }; });
      if (process.env.SEEN_TRACE && who === 'mia') { P.on('console', (m) => { if (m.text().startsWith('TRACE')) console.log('       ' + m.text()); });
        await P.evaluateOnNewDocument(() => { const t0 = Date.now(), say = (...a) => console.log('TRACE ' + (Date.now() - t0) + ' ' + a.join(' ')); let on = 0; const w = setInterval(() => { const FS = window.firebase && window.firebase.firestore; if (!FS || on) return; on = 1; clearInterval(w);
          const at = () => new Error().stack.split('\n').slice(3, 8).map((l) => (/at (?:async )?(?:Object\.)?([\w.$]+) .*?:(\d+):\d+\)?$/.exec(l.trim()) || [0, l.trim().slice(-30), '']).slice(1).join(':')).join(' < ');
          for (const [K, ms, of] of [[FS.DocumentReference, ['set', 'update', 'delete'], null], [FS.WriteBatch, ['set', 'update', 'delete'], 1], [FS.Transaction, ['set', 'update', 'delete'], 1]]) for (const m of ms) { const P = K.prototype, w = P[m]; P[m] = function (...a) { const r = of ? a[0] : this, d = of ? a[1] : a[0]; if (/\/(pregnancy|mhealth)\//.test(r.path) && !/photos/.test(r.path)) say('WRITE ' + m + ' ' + r.path.split('/').slice(-2).join('/').replace(/[A-Za-z0-9]{20,}/g, 'x') + ' day ' + String(((d || {}).data || {}).createdAt || '').slice(-5) + ' keys ' + Object.keys(d || {}).join(',') + ' list ' + JSON.stringify((d || {}).sharedWith || null).length + ' screen ' + String((state.pregnancy || {}).createdAt || '').slice(-5) + ' | ' + at()); const out = w.apply(this, a); if (!of && out && out.then) out.then(() => say('  answered ' + m + ' ' + r.path.split('/').slice(-1)[0].slice(0, 9)), (e) => say('  refused ' + m + ' ' + r.path.split('/').slice(-1)[0].slice(0, 9) + ' ' + e.code)); return out; }; }
          for (const C of [FS.DocumentReference, FS.Query, FS.CollectionReference]) { const P = C.prototype, o = Object.prototype.hasOwnProperty.call(P, 'onSnapshot') && P.onSnapshot; if (!o) continue; P.onSnapshot = function (...a) { const path = this.path || ''; if (!/\/(pregnancy|mhealth)\//.test(path)) return o.apply(this, a); const i = a.findIndex((x) => typeof x === 'function'), f = a[i], meta = i > 0; a[i] = function (d) { const one = (x) => (x.exists ? 'there ' + String((((x.data() || {}).data) || {}).createdAt || '').slice(-5) + ' list ' + ((x.data() || {}).sharedWith || []).length : 'gone') + (x.metadata.hasPendingWrites ? ' pending' : '');
              const was = (state.pregnancy || {}).id; const r = f.apply(this, arguments); say(path.split('/').slice(2).join('/').replace(/[A-Za-z0-9]{20,}/g, (u) => u === window.LL.auth.currentUser.uid ? 'her' : 'other') + (meta ? ' (meta)' : ''), d.metadata.fromCache ? 'phone' : 'SERVER', d.docs ? d.docs.map((x) => x.id + ' ' + one(x)).join(', ') || 'none' : one(d), '| screen', was, '->', (state.pregnancy || {}).id, String((state.pregnancy || {}).createdAt || '').slice(-5)); return r; }; return o.apply(this, a); }; } }, 1); }); }
      // Before the app's own store runs, so a phone that is opened again is bent from its first write on.
      if (how) await P.evaluateOnNewDocument((src, how) => { let v; Object.defineProperty(window, 'LL', { configurable: true, get() { return v; }, set(x) { v = x; } });
        const t = setInterval(() => { if (window.__bend || !(window.firebase && window.firebase.firestore && v && v.db)) return; window.__bend = how; clearInterval(t); (0, eval)('(' + src + ')')(how); }, 1); }, bend.toString(), how);
      if (SLOW) await P.emulateCPUThrottling(SLOW);
      await P.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await P.goto(`http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await P.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
      if (fresh) await P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), F[who + 'Mail'], PW);
      P.__ok = await P.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
      if (how) ok('(' + who + ': this page runs the copy)', await P.evaluate((h) => window.__bend === h, how));
      if (mark) ok('(' + who + ': this page runs the copy)', await P.evaluate((m) => window.__copy === m, mark));
      return P;
    };
    const ready = (P) => until(() => P.evaluate(() => pregHealthReady()), 30000);
    const saved = async (...X) => { for (const P of X) await P.evaluate(() => Promise.race([window.LL.waitSaved(), new Promise((y) => setTimeout(y, 15000))])); };
    const family = async (R) => {
      const HH = 'hh-' + tag + R.toLowerCase(), F = { HH };
      for (const w of ['mia', 'dan']) { F[w + 'Mail'] = `${w}.${tag}${R.toLowerCase()}@seen.test`;
        F[w] = (await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`, { method: 'POST', headers: ADMIN, body: JSON.stringify({ email: F[w + 'Mail'], password: PW, emailVerified: true }) }).then((r) => r.json())).localId;
        await write('users/' + F[w], { householdId: HH }); }
      await write('households/' + HH, { ownerId: F.mia, members: { [F.mia]: 'owner', [F.dan]: 'caregiver' }, memberInfo: { [F.mia]: { name: 'Mia', relationship: 'Mother', role: 'owner', setupDone: true }, [F.dan]: { name: 'Dan', relationship: 'Father', role: 'caregiver', setupDone: true } }, app: { babies: [] } });
      F.at = (c) => c === 'journey' ? `households/${HH}/pregnancy/${F.mia}` : `households/${HH}/mhealth/${F.mia}/cat/${c}`;
      return F;
    };
    // She starts one by its own screen, tells nobody yet, and has something in every part.
    const start = async (F, P) => {
      await P.evaluate(() => { try { closeSheet(); } catch (e) {} openExpectingSetup('weeks'); document.getElementById('pgWeeks').value = '20'; document.querySelector('#sheet button[onclick="savePregnancy()"]').click(); });
      await until(() => P.evaluate(() => { const b = document.querySelector('#sheet button[onclick="confirmPregnancyAuditNone()"]'); if (b) { b.click(); return true; } return false; }), 4000);
      await log(P, 'first'); return until(async () => (await has(F, 'first')).length === HERS.length, 20000);
    };
    // One thing in every part, by its name.
    const log = (P, id) => P.evaluate((id) => { const p = state.pregnancy, at = Date.now(); ensurePregFields(p);
      p.bag.push({ id, text: 'Slippers', done: false }); (p.bp = p.bp || []).push({ id, at, sys: 121, dia: 77 }); (p.careTeam = p.careTeam || []).push({ id, name: 'Ada', role: 'Midwife', phone: '0100' });
      const free = PREG_CONDS.map((c) => c.key).filter((k) => !(p.conditions || {})[k]); p.conditions = Object.assign({}, p.conditions, { [free[0]]: true }); window.__conds = Object.assign({}, window.__conds, { [id]: free[0] });
      p.moodLog = (p.moodLog || []).concat([{ id, at, mood: 'ok', note: 'mine' }]); persist(); return free[0]; }, id).then((k) => { conds[id] = k; });
    // The next one, by the same screen.
    const another = async (P) => { await P.evaluate(() => { try { closeSheet(); } catch (e) {} openExpectingSetup('weeks'); document.getElementById('pgWeeks').value = '8'; document.querySelector('#sheet button[onclick="savePregnancy()"]').click(); });
      await until(() => P.evaluate(() => { const b = document.querySelector('#sheet button[onclick="confirmPregnancyAuditNone()"]'); if (b) { b.click(); return true; } return false; }), 4000); };
    const conds = {};
    const holds = (c, d, id) => c === 'conditions' ? !!((d || {}).conditions || {})[conds[id]] : (((d || {})[{ journey: 'bag', health: 'bp', careteam: 'careTeam', mood: 'moodLog' }[c]]) || []).some((x) => x.id === id);
    const has = async (F, id) => { const o = []; for (const c of HERS) { const d = await read(F.at(c)); if (d && holds(c, d.data, id)) o.push(c); } return o; };
    const there = async (F) => { const o = []; for (const c of HERS) if (await read(F.at(c))) o.push(c); return o; };
    const listed = async (F) => { const o = []; for (const c of HERS) if ((((await read(F.at(c))) || {}).sharedWith || []).includes(F.dan)) o.push(c); return o; };
    // Her tap on who may see each part.
    const tap = (F, P, on) => P.evaluate(async (d, on, cats) => { const l = on ? [d] : []; const a = [await window.LL.pregSetShared(l)]; for (const c of cats) a.push(await window.LL.matSetShared(c, l)); return a.every(Boolean); }, F.dan, on, SHOWN.slice(1));
    // What his own app is given, asked of the server part by part; and what is on his screen.
    const his = (F, D) => D.evaluate(async (at) => { const given = []; for (const c of Object.keys(at)) await window.LL.db.doc(at[c]).get({ source: 'server' }).then((d) => { if (d.exists) given.push(c); }, (e) => { if (e.code !== 'permission-denied') given.push(c + '?' + e.code); });
      const p = state.pregnancy; return { given, screen: p ? 'her pregnancy, ' + (p.bp || []).length + ' readings' : 'none' }; }, Object.fromEntries(HERS.map((c) => [c, F.at(c)])));
    const three = async (R, F, on) => {
      const A = await open(F, 'mia'); ok('(' + R + ': her phone opens, and a start makes each record)', A.__ok && !!(await ready(A)) && !!(await start(F, A)), await there(F));
      if (on) ok('(' + R + ': he is told, of every part)', await tap(F, A, true)); await saved(A);
      const B = await open(F, 'mia'), D = await open(F, 'dan'); ok('(' + R + ': her other phone and his are open)', B.__ok && D.__ok && !!(await ready(B)));
      const g = await until(async () => { const h = await his(F, D); return same(h.given, on ? SHOWN : []) && (h.screen !== 'none') === !!on && h; }, 20000);
      ok('(' + R + ': he is given ' + (on ? 'every part she told him of, and not her mood' : 'nothing') + ')', !!g, await his(F, D)); return { A, B, D };
    };
    const WAYS = ['its signal is back', 'closed, and opened again'], HEARS = 'it hears before it sends', SENDS = 'it sends before it hears';
    // Phone A goes; what she does on it and on phone B; and A comes back, one of two ways.
    const away = async (F, A, way, there2, first) => {
      A.__down = true; await A.evaluate(() => { window.__netDown = true; window.dispatchEvent(new Event('offline')); }); await sleep(400); await log(A, 'late'); await sleep(1200);
      await there2(); await sleep(1200);
      if (way === WAYS[1]) { const ctx = A.browserContext(); await A.close(); return open(F, 'mia', ctx); }
      // What this phone has heard from the server since, and whether all it had to send has its answer, yes or no.
      if (first) await A.evaluate((at) => { window.__lines = {}; window.LL.db.doc(at).onSnapshot({ includeMetadataChanges: true }, (d) => { if (window.__netDown || d.metadata.fromCache) return; window.__lines.heard = 1; if (d.exists || window.__gone) return;
          // Looked at every few ms from here on: when each was first empty, and whether it ever came back.
          const g = window.__gone = { t: performance.now(), looks: 0 }, look = (k, has) => { if (!has && !(k in g)) g[k] = Math.round(performance.now() - g.t); if (has && k in g) g[k + 'Again'] = 1; };
          setInterval(() => { g.looks++; look('memory', !!state.pregnancy); look('screen', /Week \d+/i.test((document.querySelector('#scroll') || document.body).innerText)); }, 4); }, () => {}); window.LL.db.waitForPendingWrites().then(() => { window.__lines.sent = 1; }); }, F.at('journey'));
      A.__shut = !first ? '' : first === HEARS ? '/Write/channel' : '/Listen/channel';
      A.__down = false; await A.evaluate(() => { window.__netDown = false; window.dispatchEvent(new Event('online')); });
      if (first) { const [one, other] = first === HEARS ? ['heard', 'sent'] : ['sent', 'heard'], l = await until(() => A.evaluate((k) => window.__lines[k] && window.__lines, one), 20000); await sleep(2000);
        ok('(' + first + ')', !!l && !(await A.evaluate((k) => window.__lines[k], other)), l);
        A.__shut = ''; await A.evaluate(() => window.dispatchEvent(new Event('online'))); }
      return A;
    };
    const watch = async (F, D, ms, over) => { const seen = {}, stop = Date.now() + ms; let last; do { last = await his(F, D); last.given.concat(last.screen === 'none' ? [] : ['on his screen']).forEach((c) => { seen[c] = 1; }); await sleep(300); } while (Date.now() < stop && !(over && await over())); return { ever: Object.keys(seen), last }; };
    const reopen = async (F, X, who) => { const ctx = X.browserContext(); await X.close(); const Y = await open(F, who, ctx); await sleep(5000); return Y; };
    // What a phone shows: the quiet page, the week count, or neither; and whether it holds a pregnancy at all.
    const shows = (X) => X.evaluate(() => { const t = (document.querySelector('#scroll') || document.body).innerText; return { quiet: /Take all the time you need/.test(t), weeks: (/Week \d+/i.exec(t) || [''])[0], held: !!state.pregnancy }; });
    // "Move on from this screen", and "I'm ready", by their own buttons.
    const moveOn = async (X) => { const a = await X.evaluate(() => { const b = document.querySelector('button[onclick="endLossHolding()"]'); if (b) b.click(); return !!b; }); await sleep(700);
      const b = await X.evaluate(() => { const b = [...document.querySelectorAll('#sheet button')].find((x) => /I.m ready/.test(x.textContent)); if (b) b.click(); return !!b; }); await sleep(2000); return a && b; };
    // He closes Cubby and opens it again: what is on his screen then, once it has had time to show it.
    const anew = async (F, D, on) => { const ctx = D.browserContext(); await D.close(); const E = await open(F, 'dan', ctx); let h; await until(async () => { h = await his(F, E); return on && h.screen !== 'none'; }, on ? 15000 : 6000); return { E, h }; };
    const down = (X, off) => { X.__down = off; return X.evaluate((off) => { window.__netDown = off; window.dispatchEvent(new Event(off ? 'offline' : 'online')); }, off); };
    // What the server holds of her, and what he is given, for as long as this lasts.
    const follow = async (F, D, ms) => { const back = {}, given = {}, stop = Date.now() + ms; do { (await there(F)).forEach((c) => { back[c] = 1; }); (await watch(F, D, 1)).ever.forEach((c) => { given[c] = 1; }); } while (Date.now() < stop); return { back: Object.keys(back), given: Object.keys(given) }; };
    // A save of this phone's on its way to her journey, which is gone: the phone shows one with that save in it and nothing else.
    const husk = (F, X) => X.evaluate((at) => window.LL.db.doc(at).get({ source: 'cache' }).then((d) => d.exists && d.metadata.hasPendingWrites && !(d.data() || {}).ownerUid), F.at('journey'));
    const none = (X) => until(async () => !(await X.evaluate(() => !!state.pregnancy)), 10000);
    // A pregnancy with nothing in her health yet: the server has her journey and no record of any other part.
    const bare = async (F) => { const at = Date.now(), lmp = at - 140 * 864e5; return write(F.at('journey'), { ownerUid: F.mia, sharedWith: [], data: { stage: 'expecting', lmp, dueDate: lmp + 280 * 864e5, country: 'uk', createdAt: at - 864e5, appts: [], bag: [], kicks: [], contractions: [], moments: [], precon: [], birthPlan: '' } }); };
    // The next one, on her screen and not saved yet.
    const next = (Q) => Q.evaluate(() => { const at = Date.now(); state.pregnancy = { id: 'next', ownerUid: window.LL.auth.currentUser.uid, stage: 'expecting', lmp: at - 60 * 864e5, dueDate: at + 220 * 864e5, createdAt: at, appts: [], bag: [], kicks: [], contractions: [], moments: [], precon: [], birthPlan: '', careTeam: [], symptoms: [], weights: [], bp: [], conditions: {}, glucose: [], urine: [], supplements: [], supplementLog: [], nausea: [], moodLog: [], bornBabyId: null }; });
    const bye = async (...X) => { for (const P of X) await P.browserContext().close(); };

    let n = 0;
    if (want('OFF')) for (const way of WAYS) {
      const R = 'OFF' + (++n), say = 'OFF phone A: ' + way + '; she took him off on phone B: '; console.log('\n' + R + '. ' + say);
      const F = await family(R), { A, B, D } = await three(R, F, true);
      const Q = await away(F, A, way, async () => { ok('(' + R + ': she takes him off)', await tap(F, B, false)); ok('(' + R + ': he is given nothing any more)', !!(await until(async () => { const h = await his(F, D); return !h.given.length && h.screen === 'none'; }, 20000)), await his(F, D)); });
      const w = await watch(F, D, 25000, async () => (await has(F, 'late')).length === HERS.length), w2 = await watch(F, D, 5000);
      ok(say + 'he is given nothing, at no moment', !w.ever.length && !w2.ever.length, { given: [...new Set(w.ever.concat(w2.ever))], listed: await listed(F) });
      await log(B, 'next'); await saved(B); await sleep(1500);
      ok(say + 'nor after she logs something on phone B', !(await his(F, D)).given.length && !(await listed(F)).length, { his: await his(F, D), listed: await listed(F) });
      const { E, h } = await anew(F, D, false); ok(say + 'and when he opens Cubby again it is not on his screen', h.screen === 'none' && !h.given.length, h);
      ok('(' + R + ': what she logged on phone A arrived, in every part)', (await has(F, 'late')).length === HERS.length, await has(F, 'late')); await bye(Q, B, E);
    }
    if (want('ON')) for (const way of WAYS) {
      const R = 'ON' + (++n), say = 'ON phone A: ' + way + '; she added him on phone B: '; console.log('\n' + R + '. ' + say);
      const F = await family(R), { A, B, D } = await three(R, F, false);
      const Q = await away(F, A, way, async () => { ok('(' + R + ': she adds him)', await tap(F, B, true)); ok('(' + R + ': he is given every part but her mood)', !!(await until(async () => same((await his(F, D)).given, SHOWN), 20000)), await his(F, D)); });
      await until(async () => (await has(F, 'late')).length === HERS.length, 25000); const w = await watch(F, D, 5000);
      ok(say + 'he is still given every part', same(w.last.given, SHOWN), w);
      ok(say + 'and her mood notes at no moment', !w.ever.some((c) => /^mood/.test(c)), w.ever);
      const { E, h } = await anew(F, D, true); ok(say + 'and when he opens Cubby again it is on his screen', h.screen !== 'none' && same(h.given, SHOWN), h);
      ok('(' + R + ': what she logged on phone A arrived, in every part)', (await has(F, 'late')).length === HERS.length, await has(F, 'late')); await bye(Q, B, E);
    }
    if (want('END')) for (const [way, keep, first] of TIMES ? Array(TIMES).fill([[WAYS[0], true, HEARS], [WAYS[0], false, SENDS]]).flat() : [[WAYS[0], true, HEARS], [WAYS[0], true, SENDS], [WAYS[0], false, HEARS], [WAYS[1], true]]) {
      const R = 'END' + (++n), say = 'END phone A: ' + way + (first ? ', ' + first : '') + '; she closed it on phone B, ' + (keep ? 'kept' : 'cleared') + ': '; console.log('\n' + R + '. ' + say);
      const F = await family(R), { A, B, D } = await three(R, F, true);
      const Q = await away(F, A, way, async () => { await B.evaluate((k) => { endPregnancy(k); }, keep); ok('(' + R + ': it is closed: no part of it is on the server)', !!(await until(async () => !(await there(F)).length, 20000)), await there(F)); }, first);
      const back = {}; let w = { ever: [] }; const stop = Date.now() + 15000; while (Date.now() < stop) { (await there(F)).forEach((c) => { back[c] = 1; }); const x = await watch(F, D, 1); w.ever = [...new Set(w.ever.concat(x.ever))]; }
      ok(say + 'no part of it is there again, at no moment', !Object.keys(back).length, { back: Object.keys(back) }); ok(say + 'and he is given nothing', !w.ever.length, w.ever);
      ok(say + 'both her phones show none', !!(await until(async () => !(await Q.evaluate(() => !!state.pregnancy)) && !(await B.evaluate(() => !!state.pregnancy)), 10000)), { A: await Q.evaluate(() => !!state.pregnancy), B: await B.evaluate(() => !!state.pregnancy) });
      if (first) { const g = await Q.evaluate(() => window.__gone || null); ok(say + 'once it hears that it is gone, phone A never has it again', !!g && g.looks > 100 && g.memory < 1000 && g.screen < 1000 && !g.memoryAgain && !g.screenAgain, g); }
      const X = { A: await reopen(F, Q, 'mia'), B: await reopen(F, B, 'mia'), him: await reopen(F, D, 'dan') }, now = async () => ({ A: await shows(X.A), B: await shows(X.B), him: await shows(X.him) }), none = (v) => Object.values(v).every((x) => !x.weeks && !x.held);
      const v = await now(); ok(say + 'opened again, no phone shows it', none(v), v); ok(say + 'and hers show the quiet page', v.A.quiet && v.B.quiet, v);
      ok('(' + R + ': she moves on from the quiet page)', await moveOn(X.B)); const m = await now(); ok(say + 'she moves on: no phone shows it', none(m) && !m.B.quiet, m); await bye(X.A, X.B, X.him);
    }
    if (want('DAY')) {
      console.log('\nDAY. an ordinary day, with a signal'); const F = await family('DAY'), { A, B, D } = await three('DAY', F, true);
      await log(A, 'day'); await saved(A); ok('DAY what she logs is there, in every part', !!(await until(async () => (await has(F, 'day')).length === HERS.length, 15000)), await has(F, 'day'));
      ok('DAY and he sees it', !!(await until(() => D.evaluate(() => ((state.pregnancy || {}).bp || []).some((x) => x.id === 'day')), 10000))); ok('DAY he is still given every part but her mood', same((await his(F, D)).given, SHOWN), await his(F, D));
      ok('(DAY: she takes him off, on the same phone)', await tap(F, A, false)); await log(A, 'after'); await saved(A); await sleep(1500);
      ok('DAY then nothing, though she logs on', !!(await until(async () => (await has(F, 'after')).length === HERS.length, 15000)) && !(await his(F, D)).given.length, await his(F, D)); await bye(A, B, D);
    }
    for (const end of [false, true]) if (want(end ? 'COLD2' : 'COLD1')) {
      const R = 'COLD' + (end ? 2 : 1), say = R + ' phone A is opened without a signal; ' + (end ? 'she closed it on phone B: ' : 'she took him off on phone B: '); console.log('\n' + R + '. ' + say);
      const F = await family(R), { A, B, D } = await three(R, F, true), ctx = A.browserContext(); await down(A, true); await sleep(400); await A.evaluate(() => { state.pregnancy.bag.push({ id: 'wait', text: 'Socks', done: false }); persist(); }); await sleep(1500); await A.close(); F.down = true; const Q = await open(F, 'mia', ctx); F.down = false;
      ok('(' + R + ': it opens from what the phone holds)', Q.__ok && !!(await until(() => Q.evaluate(() => !!state.pregnancy), 15000)));
      await Q.evaluate(() => { ensurePregFields(state.pregnancy); state.pregnancy.bag.push({ id: 'cold', text: 'Slippers', done: false }); persist(); }); await sleep(1500);
      if (end) { await B.evaluate(() => { endPregnancy(true); }); ok('(' + R + ': it is closed: no part of it is on the server)', !!(await until(async () => !(await there(F)).length, 20000)), await there(F)); }
      else { ok('(' + R + ': she takes him off)', await tap(F, B, false)); ok('(' + R + ': he is given nothing any more)', !!(await until(async () => !(await his(F, D)).given.length, 20000)), await his(F, D)); }
      // What Firestore hands over for her journey, in order: is it there, is it from what the phone holds, does something wait.
      await Q.evaluate((at) => { window.__saw = []; window.LL.db.doc(at).onSnapshot((d) => { window.__saw.push([d.exists, d.metadata.fromCache, d.metadata.hasPendingWrites, !!state.pregnancy]); }); }, F.at('journey')); await sleep(500);
      if (end) Q.__shut = '/Write/channel'; await down(Q, false);
      if (end) { ok('(' + R + ': it hears that it is gone, before its own save is answered)', !!(await until(() => Q.evaluate(() => window.__saw.some((x) => !x[0] && !x[1])), 20000))); await sleep(1500); Q.__shut = ''; await Q.evaluate(() => window.dispatchEvent(new Event('online'))); }
      const w = await follow(F, D, 15000); console.log('     there, from the phone, waiting, on the screen: ' + JSON.stringify(await Q.evaluate(() => window.__saw)));
      ok(say + 'he is given nothing, at no moment', !w.given.length, w.given);
      if (end) { ok(say + 'no part of it is there again', !w.back.length, w.back); ok(say + 'and both her phones show none', !!(await none(Q)) && !!(await none(B)), { A: await shows(Q), B: await shows(B) }); }
      else ok('(' + R + ': what she added arrived)', ((((await read(F.at('journey'))) || {}).data || {}).bag || []).some((x) => x.id === 'cold'));
      await bye(Q, B, D);
    }
    if (want('ADD')) {
      const say = 'ADD phone A without a signal: she adds Nan; she took him off on phone B: '; console.log('\nADD. ' + say);
      const F = await family('ADD'), HH = 'households/' + F.HH, h = await read(HH), nan = 'nan-' + tag; h.members[nan] = 'caregiver'; h.memberInfo[nan] = { name: 'Nan', relationship: 'Grandmother', role: 'caregiver', setupDone: true }; await write(HH, h);
      const { A, B, D } = await three('ADD', F, true); await down(A, true); await sleep(400);
      await A.evaluate((nan, cats) => { togglePregVisibility(nan); cats.forEach((c) => { toggleMaternalShare(c, nan); }); }, nan, SHOWN.slice(1)); await sleep(1200);
      ok('(ADD: she takes him off)', await tap(F, B, false)); ok('(ADD: he is given nothing any more)', !!(await until(async () => !(await his(F, D)).given.length, 20000)), await his(F, D));
      await down(A, false); const lists = async () => { const o = {}; for (const c of HERS) o[c] = ((await read(F.at(c))) || {}).sharedWith || []; return o; };
      const on = await until(async () => { const l = await lists(); return SHOWN.every((c) => l[c].includes(nan)) && l; }, 20000), w = await follow(F, D, 6000);
      ok(say + 'Nan is on the list of every part but her mood', !!on && !(await lists()).mood.length, await lists());
      ok(say + 'and he is given nothing, at no moment', !w.given.length && !(await listed(F)).length, { given: w.given, lists: await lists() }); await bye(A, B, D);
    }
    if (want('TAP')) {
      console.log('\nTAP. she logs something and taps in the same moment'); const F = await family('TAP'), { A, B, D } = await three('TAP', F, false);
      const mine = (id) => A.evaluate((id) => { const p = state.pregnancy; return [p.bag, p.bp, p.careTeam, p.moodLog].every((l) => (l || []).some((x) => x.id === id)); }, id);
      for (const [id, off, on] of [['with', false, true], ['without', true, false]]) {
        const say = 'TAP ' + id + ' a signal: '; if (off) { await down(A, true); await sleep(400); }
        const t0 = Date.now(); await log(A, id); const t = tap(F, A, on), ms = Date.now() - t0; ok('(TAP ' + id + ': the tap came before the entry had gone out)', ms < 300, ms); await sleep(1500);
        if (off) await down(A, false); ok('(TAP ' + id + ': the tap is answered)', await t);
        ok(say + 'what she logged is there, in every part', !!(await until(async () => (await has(F, id)).length === HERS.length, 15000)), await has(F, id));
        ok(say + 'and on her own screen', await mine(id)); ok(say + (on ? 'he is on every list but her mood\'s' : 'he is on none'), same(await listed(F), on ? SHOWN : []), await listed(F));
      }
      await bye(A, B, D);
    }
    if (want('SAYS')) {
      const say = 'SAYS who may see it is said of this pregnancy: '; console.log('\nSAYS. ' + say); const F = await family('SAYS'); await bare(F); const A = await open(F, 'mia'); ok('(SAYS: her phone is open)', A.__ok && !!(await ready(A)) && !!(await until(() => A.evaluate(() => !!state.pregnancy), 10000)));
      await A.evaluate(() => { const p = state.pregnancy; ensurePregFields(p); (p.bp = p.bp || []).push({ id: 'only', at: Date.now(), sys: 120, dia: 78 }); persist(); }); ok('(SAYS: her journey and one part have a record)', !!(await until(async () => same(await there(F), ['journey', 'health']), 15000)), await there(F)); await saved(A); await sleep(1500);
      const said = async () => { const o = {}; for (const c of SHOWN) o[c] = ((await read(F.at(c))) || {}).by || {}; return o; }, its = await A.evaluate(() => state.pregnancy.createdAt), a = await said();
      const one = await A.evaluate((him) => window.LL.pregSetShared([him]), F.dan), b = await said(); ok(say + 'of her journey', one && b.journey.of === its && b.journey.n > 0 && b.journey.n !== a.journey.n, [its, a.journey, b.journey]);
      const two = await A.evaluate(async (him, cats) => { const r = []; for (const c of cats) r.push(await window.LL.matSetShared(c, [him])); return r.every(Boolean); }, F.dan, SHOWN.slice(1)), c = await said(); ok(say + 'of each part, with a record or without one', two && SHOWN.slice(1).every((k) => c[k].of === its && c[k].n > 0 && c[k].n !== a[k].n), [its, a, c]);
      ok(say + 'a part that had none is made with her journey, in one act', c.journey.n === c.conditions.n, [c.journey, c.conditions]); ok('(SAYS: he is on every list but her mood\'s)', same(await listed(F), SHOWN), await listed(F));
      const off = await tap(F, A, false), d = await said(); ok(say + 'taking him off says nothing more, so it is taken whenever it arrives', off && !(await listed(F)).length && SHOWN.every((k) => d[k].n === c[k].n && d[k].of === its), [c, d, await listed(F)]); await bye(A);
    }
    for (const named of [false, true]) if (want(named ? 'LESS2' : 'LESS1')) {
      const R = 'LESS' + (named ? 2 : 1), say = R + ' phone A without a signal: she takes him off, and Nan stays; on phone B she closed that one and started the next, for ' + (named ? 'him' : 'nobody') + ' to see; the signal is back: '; console.log('\n' + R + '. ' + say);
      const F = await family(R), { A, B, D } = await three(R, F, false), all = (l) => SHOWN.map(() => l), lists = async () => { const o = []; for (const c of SHOWN) o.push(((await read(F.at(c))) || {}).sharedWith || []); return o; };
      const shown = (P) => P.evaluate((cats) => [window.LL.pregJourneyShared()].concat(cats.map((c) => window.LL.matShared(c))), SHOWN.slice(1));
      await A.evaluate(async (l, cats) => { await window.LL.pregSetShared(l); for (const c of cats) await window.LL.matSetShared(c, l); }, ['nan', F.dan], SHOWN.slice(1)); await saved(A); ok('(' + R + ': he and Nan are on every list)', same(await lists(), all(['nan', F.dan])), await lists());
      await down(A, true); await sleep(400); await A.evaluate((him, cats) => { togglePregVisibility(him); cats.forEach((c) => { toggleMaternalShare(c, him); }); }, F.dan, SHOWN.slice(1)); await sleep(1200); ok('(' + R + ': on phone A he is off, and the server has not heard)', same(await shown(A), all(['nan'])) && same(await lists(), all(['nan', F.dan])), [await shown(A), await lists()]);
      await B.evaluate(() => { endPregnancy(false); }); ok('(' + R + ': it is closed: no part of it is on the server)', !!(await until(async () => !(await there(F)).length, 20000)), await there(F)); await another(B); await log(B, 'next'); await until(async () => (await has(F, 'next')).length === HERS.length, 20000); if (named) await tap(F, B, true); await saved(B); await sleep(1500);
      const its = (((await read(F.at('journey'))) || {}).data || {}).createdAt; ok('(' + R + ': the next one is there, with an entry in every part, for ' + (named ? 'him' : 'nobody') + ' to see)', same(await has(F, 'next'), HERS) && same(await lists(), all(named ? [F.dan] : [])), [await has(F, 'next'), await lists()]);
      await down(A, false); ok('(' + R + ': phone A has nothing more to send)', !!(await until(() => A.evaluate(() => Promise.race([window.LL.db.waitForPendingWrites().then(() => true), new Promise((y) => setTimeout(() => y(false), 2000))])), 30000))); await sleep(3000);
      ok(say + 'nobody is on a list of the next one' + (named ? ', and he is off it' : ''), same(await lists(), all([])), await lists()); const h = await his(F, D); ok(say + 'he is given nothing', !h.given.length && h.screen === 'none', h);
      ok(say + 'the next one is as it was', (((await read(F.at('journey'))) || {}).data || {}).createdAt === its && same(await has(F, 'next'), HERS), await has(F, 'next')); ok(say + 'and both her phones say so', !!(await until(async () => same(await shown(A), all([])) && same(await shown(B), all([])), 10000)), [await shown(A), await shown(B)]); await bye(A, B, D);
    }
    for (const end of [false, true]) if (want(end ? 'GONE' : 'NEW')) {
      const R = end ? 'GONE' : 'NEW', say = R + ' her first entries, on phone A without a signal; ' + (end ? 'she closed it on phone B: ' : 'on phone B she added him to her health, and logged her weight: '); console.log('\n' + R + '. ' + say);
      const F = await family(R); ok('(' + R + ': the server has her journey alone)', !(await bare(F)) && same(await there(F), ['journey']));
      const A = await open(F, 'mia'), B = await open(F, 'mia'), D = await open(F, 'dan'); ok('(' + R + ': all three are open)', A.__ok && B.__ok && D.__ok && !!(await ready(A)) && !!(await ready(B)) && !!(await until(() => A.evaluate(() => !!state.pregnancy), 10000)));
      for (const X of [A, B]) await X.evaluate(() => { const p = state.pregnancy; ensurePregFields(p); ['bp', 'weights', 'symptoms', 'careTeam'].forEach((k) => { p[k] = p[k] || []; }); persist(); }); await sleep(2500); ok(R + ' nothing is written for a part with nothing in it', same(await there(F), ['journey']), await there(F));
      await down(A, true); await sleep(400); await log(A, 'late'); if (end) A.evaluate((d) => { window.LL.matSetShared('careteam', [d]); }, F.dan); await sleep(1200);
      if (end) { await B.evaluate(() => { endPregnancy(false); }); ok('(GONE: it is closed: no part of it is on the server)', !!(await until(async () => !(await there(F)).length, 20000)), await there(F)); }
      else { ok('(NEW: she adds him)', await B.evaluate((d) => window.LL.matSetShared('health', [d]), F.dan)); await B.evaluate(() => { ensurePregFields(state.pregnancy); (state.pregnancy.weights = state.pregnancy.weights || []).push({ id: 'bee', at: Date.now(), kg: 61, unit: 'kg' }); persist(); }); await saved(B); await sleep(1000);
        ok('(NEW: he is given her health, and only that)', same((await his(F, D)).given, ['health']), await his(F, D)); }
      await down(A, false);
      if (end) { const w = await follow(F, D, 15000); ok(say + 'no part of it is there again', !w.back.length, w.back); ok(say + 'he is given nothing', !w.given.length, w.given); ok(say + 'and both her phones show none', !!(await none(A)) && !!(await none(B)), { A: await shows(A), B: await shows(B) }); }
      else { ok(say + 'every first entry is there', !!(await until(async () => (await has(F, 'late')).length === HERS.length, 20000)), await has(F, 'late')); await sleep(1500); const d = await read(F.at('health'));
        ok(say + 'her weight too', (((d || {}).data || {}).weights || []).some((x) => x.id === 'bee'), (d || {}).data); ok(say + 'he is on her health\'s list, and on no other', same(await listed(F), ['health']), await listed(F)); }
      await bye(A, B, D);
    }
    // Her own journey's listener, held by the test: what it hands over, and when it is refused.
    const HOLD = () => { const t = setInterval(() => { const FS = window.firebase && window.firebase.firestore; if (!FS || window.__hold) return; clearInterval(t); const P = FS.DocumentReference.prototype, on = P.onSnapshot; window.__hold = { own: [], held: false };
      P.onSnapshot = function (...a) { if (!/\/pregnancy\/[^/]+$/.test(this.path)) return on.apply(this, a); const fn = a.filter((x) => typeof x === 'function'), me = { next: fn[0], err: fn[1] }; window.__hold.own.push(me); if (window.__hold.held) return () => {}; return on.apply(this, a); }; }, 1); };
    if (want('HELD')) {
      console.log('\nHELD. her own listener is refused, and listens again'); const F = await family('HELD'); F.first = HOLD; const { A, B, D } = await three('HELD', F, false); F.first = null; await bye(D); await A.close(); const Q = B;
      ok('(HELD: the listener is in hand, and it is on the screen)', await Q.evaluate(() => !!(window.__hold && window.__hold.own.length >= 2 && state.pregnancy)));
      const n0 = await Q.evaluate(() => { window.__hold.held = true; const own = window.__hold.own.slice(); own.forEach((l) => l.err && l.err(Object.assign(new Error('refused'), { code: 'permission-denied' }))); return own.length; });
      ok('(HELD: it listens again)', !!(await until(() => Q.evaluate((n) => window.__hold.own.length > n, n0), 12000)));
      const gone = (cache) => Q.evaluate((n, cache) => { window.__hold.own.slice(n).forEach((l) => l.next({ exists: false, id: 'x', data: () => undefined, metadata: { fromCache: cache, hasPendingWrites: false } })); return !!state.pregnancy; }, n0, cache);
      const a = await gone(true); await sleep(300); ok('HELD "not there" from what the phone holds: it stays on the screen', a && await Q.evaluate(() => !!state.pregnancy));
      await gone(false); ok('HELD "not there" from the server: it goes', !(await Q.evaluate(() => !!state.pregnancy))); await bye(Q);
    }
    for (const again of [false, true]) if (want(again ? 'LINE2' : 'LINE1')) {
      const R = 'LINE' + (again ? 2 : 1), say = R + ' she closed it on phone B, and phone A hears that before its own save is answered' + (again ? '; its listener starts again: ' : ': '); console.log('\n' + R + '. ' + say);
      const F = await family(R); F.first = HOLD; const { A, B, D } = await three(R, F, true); F.first = null; await down(A, true); await sleep(400); await log(A, 'late'); await sleep(1200);
      await B.evaluate(() => { endPregnancy(true); }); ok('(' + R + ': it is closed: no part of it is on the server)', !!(await until(async () => !(await there(F)).length, 20000)), await there(F));
      await A.evaluate((at) => { window.__gone = 0; window.__held = 0; window.__drawn = []; window.__saw = []; const t0 = Date.now(); window.LL.db.doc(at).onSnapshot((d) => { if (!d.exists && !window.__gone) window.__gone = Date.now(); window.__saw.push([Date.now() - t0, d.exists, d.metadata.fromCache, d.metadata.hasPendingWrites, !!state.pregnancy]); });
        setInterval(() => { const on = !!state.pregnancy; if (!window.__gone) return; if (on) window.__held++; const w = /Week \d+/i.exec((document.querySelector('#scroll') || document.body).innerText); if (w && Date.now() - window.__gone > 100) window.__drawn.push([Date.now() - window.__gone, w[0]]); }, 2); }, F.at('journey'));
      A.__shut = '/Write/channel'; await down(A, false); ok('(' + R + ': it hears that it is gone)', !!(await until(() => A.evaluate(() => window.__gone), 20000)));
      if (again) { const n = await A.evaluate(() => { const own = window.__hold.own.slice(0); own.forEach((l) => l.err && l.err(Object.assign(new Error('refused'), { code: 'permission-denied' }))); return own.length; }); ok('(' + R + ': it listens again)', !!(await until(() => A.evaluate((n) => window.__hold.own.length > n, n), 12000))); }
      await sleep(4000); const saw = await A.evaluate(() => window.__saw); ok('(' + R + ': its own save showed it as there meanwhile)', saw.some((x, i) => x[1] && x[3] && saw.slice(0, i).some((y) => !y[1])), saw);
      A.__shut = ''; await A.evaluate(() => { window.dispatchEvent(new Event('online')); }); await sleep(6000);
      const w = await A.evaluate(() => ({ held: window.__held, drawn: window.__drawn.slice(0, 5), now: !!state.pregnancy })); console.log('     ms, there, from the phone, waiting, on the screen: ' + JSON.stringify(await A.evaluate(() => window.__saw)));
      ok(say + 'it is not held again, not for a moment', !w.held && !w.now, w); ok(say + 'and not on the screen', !w.drawn.length, w.drawn); ok(say + 'no part of it is on the server', !(await there(F)).length, await there(F)); await bye(A, B, D);
    }
    // The same, and she starts the next one there. LINE3: phone A's own save is still unanswered. LINE4: phone A was put away with it, and is opened again with a signal.
    for (const later of [false, true]) if (want(later ? 'LINE4' : 'LINE3')) {
      const R = 'LINE' + (later ? 4 : 3), say = R + (later ? ' phone A was put away with an entry unsent; she closed that one on phone B and started the next; now phone A is opened: ' : ' she closed it on phone B and starts the next one there, before phone A\'s own save is answered: '); console.log('\n' + R + '. ' + say);
      const F = await family(R); F.old = OLD; const { A, B, D } = await three(R, F, false), ctx = A.browserContext(), tells = (P, l) => P.evaluate(async (l, cats) => { await window.LL.pregSetShared(l); for (const c of cats) await window.LL.matSetShared(c, l); }, l, SHOWN.slice(1));
      // The last one is for Nan to see, the next one for him.
      await tells(A, ['nan']); await saved(A); await down(A, true); await sleep(400); await log(A, 'late'); await sleep(1500); if (later) await A.close(); await B.evaluate(() => { endPregnancy(false); });
      ok('(' + R + ': it is closed: no part of it is on the server)', !!(await until(async () => !(await there(F)).length, 20000)), await there(F)); if (!later) { A.__shut = '/Write/channel'; await down(A, false); ok('(LINE3: phone A hears that it is gone)', !!(await none(A))); }
      await another(B);
      await B.evaluate(() => { const p = state.pregnancy, at = Date.now(); p.appts = (p.appts || []).concat([{ id: 'next', week: 12, title: 'Scan', note: '', done: false, at: null }]); p.birthPlan = 'Water'; p.moments = (p.moments || []).concat([{ id: 'next', photoId: 'ph-next', week: 8, note: 'Hello', at }]); persist(); }); await log(B, 'next');
      conds.next = await B.evaluate(() => { const p = state.pregnancy, k = PREG_CONDS[PREG_CONDS.length - 1].key; p.conditions = { [k]: true }; persist(); return k; }); await saved(B); await tells(B, [F.dan]); await saved(B); // a condition the last one did not have
      const look = (d) => d && { start: d.createdAt, due: d.dueDate, visits: (d.appts || []).filter((x) => x.id === 'next').length, note: d.birthPlan || '', photos: (d.moments || []).map((x) => x.photoId) }, page = (P) => P.evaluate(() => { const p = state.pregnancy; return p && JSON.parse(JSON.stringify({ createdAt: p.createdAt, dueDate: p.dueDate, appts: p.appts, birthPlan: p.birthPlan, moments: p.moments })); }).then(look);
      const srv = async () => look(((await read(F.at('journey'))) || {}).data), its = await page(B); ok('(' + R + ': the next one is on the server, with a visit, a note and a photo, and an entry in every part)', !!(await until(async () => same(await srv(), its) && (await has(F, 'next')).length === HERS.length, 20000)) && its.visits === 1 && its.photos.length === 1, [await srv(), its, await has(F, 'next')]);
      let Q = A; if (later) Q = await open(F, 'mia', ctx);
      else { ok(say + 'phone A has the next one, whole, while it still waits', !!(await until(async () => same(await page(A), its), 10000)), [await page(A), its]); ok('(LINE3: and it did still wait)', await A.evaluate(() => Promise.race([window.LL.db.waitForPendingWrites().then(() => false), new Promise((y) => setTimeout(() => y(true), 500))]))); A.__shut = ''; await A.evaluate(() => { window.dispatchEvent(new Event('online')); }); }
      await saved(Q); await sleep(6000); const all = [await srv(), await page(Q), await page(B)];
      // Part by part: whose entries are in it, who is on its list, and what his own signed-in app reads there.
      const reads = await D.evaluate(async (at) => { const o = {}; for (const c of Object.keys(at)) o[c] = await window.LL.db.doc(at[c]).get({ source: 'server' }).then((d) => (d.data() || {}).data || {}, () => null); return o; }, Object.fromEntries(HERS.map((c) => [c, F.at(c)])));
      const of = (c, d) => d && { next: holds(c, d, 'next'), last: holds(c, d, 'first'), late: holds(c, d, 'late') }, now = {}; for (const c of HERS) { const d = (await read(F.at(c))) || {}; now[c] = { has: of(c, d.data || {}), list: (d.sharedWith || []).map((u) => u === F.dan ? 'him' : u), heReads: of(c, reads[c]) }; }
      console.log('     the journey now: ' + JSON.stringify(all[0])); for (const c of HERS) console.log('     ' + c + ': ' + JSON.stringify(now[c]));
      ok(say + 'the next one is everywhere, whole', all.every((x) => same(x, its)), [all, its]); ok(say + 'with its entry in every part', (await has(F, 'next')).length === HERS.length, await has(F, 'next')); ok(say + 'and nothing the last one had on the server', !(await has(F, 'first')).length, await has(F, 'first')); ok(say + 'for him to see, as she said, and nobody else', HERS.every((c) => same(now[c].list, c === 'mood' ? [] : ['him'])), now); ok(say + 'and he reads nothing the last one had on the server', HERS.every((c) => !(now[c].heReads || {}).last), now); await bye(Q, B, D);
    }
    if (want('OLD')) {
      const say = 'OLD hers is from before Cubby noted when one was started, and phone A is opened without a signal with an entry still waiting: '; console.log('\nOLD. ' + say); const F = await family('OLD'); await bare(F); const j = await read(F.at('journey')); delete j.data.createdAt; delete j.updatedAt; await write(F.at('journey'), j);
      const A = await open(F, 'mia'), ctx = A.browserContext(); ok('(OLD: her phone holds it, and it has no such note)', !!(await until(() => A.evaluate(() => !!state.pregnancy && !state.pregnancy.createdAt && pregHealthReady()), 20000)));
      await down(A, true); await sleep(400); await A.evaluate(() => { if (!state.pregnancy) return; state.pregnancy.bag.push({ id: 'wait', text: 'Socks', done: false }); persist(); }); await sleep(1500); await A.close(); F.down = true; const Q = await open(F, 'mia', ctx); F.down = false;
      const v = () => Q.evaluate(() => state.pregnancy && [!!state.pregnancy.dueDate, (state.pregnancy.bag || []).map((x) => x.id)]); ok(say + 'it is on her screen, with the entry', !!(await until(async () => same(await v(), [true, ['wait']]), 15000)), await v());
      await down(Q, false); ok(say + 'and the entry arrives', !!(await until(async () => ((((await read(F.at('journey'))) || {}).data || {}).bag || []).some((x) => x.id === 'wait'), 20000))); await bye(Q);
    }
    if (want('BACK')) {
      const say = 'BACK closed on phone B, then put back whole from another phone: '; console.log('\nBACK. ' + say); const F = await family('BACK'), { A, B, D } = await three('BACK', F, false), kept = {};
      for (const c of HERS) { kept[c] = await read(F.at(c)); delete kept[c].updatedAt; } const born = await A.evaluate(() => state.pregnancy.createdAt); await B.evaluate(() => { endPregnancy(true); });
      ok('(BACK: it is closed, and phone A shows none)', !!(await until(async () => !(await there(F)).length, 20000)) && !!(await none(A)), await there(F));
      const no = await together(HERS.map((c) => [F.at(c), kept[c]])); ok('(BACK: it is there again, all of it)', !no && (await there(F)).length === HERS.length, no); const held = !!(await until(() => A.evaluate((b) => (state.pregnancy || {}).createdAt === b, born), 15000)); ok(say + 'phone A holds it again', held); if (!held) return bye(A, B, D);
      await ready(A); await sleep(1500); await log(A, 'then'); ok(say + 'and what she logs there arrives, in every part', !!(await until(async () => (await has(F, 'then')).length === HERS.length, 15000)), { there: await has(F, 'then'), mood: ((await read(F.at('mood'))) || {}).data, here: await A.evaluate(() => state.pregnancy.moodLog) }); ok(say + 'and stays on her screen', await A.evaluate(() => (state.pregnancy.bag || []).some((x) => x.id === 'then'))); await bye(A, B, D);
    }
    for (const [n, waits] of [].concat(...Array(TIMES || 1).fill([true, false])).entries()) if (want(waits ? 'NEXT1' : 'NEXT2')) { // with an entry of the last one still waiting here, and with none
      const R = 'NEXT' + (waits ? 1 : 2), say = R + ' the last one was closed on phone B' + (waits ? ', an entry of it still waiting here: ' : ': '); console.log('\n' + R + '. ' + say); const F = await family(R + (n > 1 ? 'n' + n : '')), { A, B, D } = await three(R, F, true), ctx = A.browserContext();
      await down(A, true); await sleep(400); if (waits) await A.evaluate(() => { state.pregnancy.bag.push({ id: 'wait', text: 'Socks', done: false }); persist(); }); await sleep(1500); await A.close(); F.down = true; const Q = await open(F, 'mia', ctx); F.down = false;
      ok('(' + R + ': the last one is on her screen, from what the phone holds)', !!(await until(() => Q.evaluate(() => !!state.pregnancy), 15000)));
      await B.evaluate(() => { endPregnancy(false); }); ok('(' + R + ': it is closed)', !!(await until(async () => !(await there(F)).length, 20000)), await there(F));
      await next(Q); const stays = () => Q.evaluate(() => (state.pregnancy || {}).id === 'next' && !(state.pregnancy.bag || []).length);
      if (waits) { Q.__shut = '/Write/channel'; await down(Q, false); ok('(NEXT1: it hears that it is gone, and its own save still shows it as there)', !!(await until(() => husk(F, Q), 20000))); await sleep(2000); ok(say + 'the new one stays on the screen, with nothing of the last one', await stays()); Q.__shut = ''; await Q.evaluate(() => window.dispatchEvent(new Event('online'))); await Q.evaluate(() => Promise.race([window.LL.db.waitForPendingWrites(), new Promise((y) => setTimeout(y, 20000))])); await sleep(2000); }
      else { await down(Q, false); await sleep(6000); }
      ok(say + 'the new one stays on the screen', await stays());
      await Q.evaluate(() => { persist(); }); ok(say + 'and every record of it is made', !!(await until(async () => (await there(F)).length === HERS.length, 20000)), await there(F)); ok(say + 'for nobody else to see', !(await listed(F)).length && !(await his(F, D)).given.length, await listed(F)); ok(say + 'and nothing of the last one is in it', !(await has(F, 'first')).length, await has(F, 'first')); await bye(Q, B, D);
    }
    for (const [R, first] of [['EARLY1', SENDS], ['EARLY2', HEARS]]) if (want(R)) {
      const say = R + ' the next one is saved before the server has said anything of the last one, ' + first + ': '; console.log('\n' + R + '. ' + say); const F = await family(R), { A, B, D } = await three(R, F, true), ctx = A.browserContext();
      await down(A, true); await sleep(1500); await A.close(); F.down = true; const Q = await open(F, 'mia', ctx); F.down = false;
      ok('(' + R + ': the last one is on her screen, from what the phone holds)', !!(await until(() => Q.evaluate(() => !!state.pregnancy && (state.pregnancy.bp || []).length > 0), 15000)));
      await B.evaluate(() => { endPregnancy(false); }); ok('(' + R + ': it is closed)', !!(await until(async () => !(await there(F)).length, 20000)), await there(F));
      await next(Q); await Q.evaluate(() => { persist(); }); await sleep(1500);
      const holds2 = () => Q.evaluate((cats) => ({ lists: cats.map((c) => window.LL.matShared(c).length), old: ['bag', 'bp', 'careTeam', 'moodLog'].map((k) => (state.pregnancy[k] || []).length), answered: pregHealthReady() }), SHOWN.slice(1));
      console.log('     without a signal: ' + JSON.stringify(await holds2()));
      Q.__shut = first === HEARS ? '/Write/channel' : '/Listen/channel'; await Q.evaluate(() => { window.__sent = 0; window.LL.db.waitForPendingWrites().then(() => { window.__sent = 1; }); }); await down(Q, false);
      if (first === SENDS) ok('(' + R + ': all it had to send has its answer, and nothing was heard)', !!(await until(() => Q.evaluate(() => window.__sent), 20000)) && !(await Q.evaluate(() => pregHealthReady())));
      else ok('(' + R + ': it has heard, and nothing was sent)', !!(await until(() => Q.evaluate(() => pregHealthReady()), 20000)) && !(await Q.evaluate(() => window.__sent)));
      await sleep(1500); console.log('     then: ' + JSON.stringify(await holds2())); Q.__shut = ''; await Q.evaluate(() => window.dispatchEvent(new Event('online')));
      ok(say + 'every record of it is made', !!(await until(async () => (await there(F)).length === HERS.length, 25000)), await there(F)); await sleep(2500); console.log('     at last: ' + JSON.stringify(await holds2()));
      ok(say + 'for nobody else to see', !(await listed(F)).length && !(await his(F, D)).given.length, await listed(F)); ok(say + 'and nothing of the last one is in it', !(await has(F, 'first')).length, await has(F, 'first'));
      ok(say + 'nor on her screen', await Q.evaluate(() => state.pregnancy.id === 'next' && !['bag', 'bp', 'careTeam', 'moodLog'].some((k) => (state.pregnancy[k] || []).some((x) => x.id === 'first'))), await holds2()); await bye(Q, B, D);
    }
    if (want('EARLY3')) {
      const R = 'EARLY3', say = R + ' the next one is saved, and only then does the phone hear what the server had said of the last one: '; console.log('\n' + R + '. ' + say); const F = await family(R), { A, B, D } = await three(R, F, true), ctx = A.browserContext();
      await down(A, true); await sleep(1500); await A.close(); F.down = true; F.first = () => { window.__lost = 0; setInterval(() => { if (window.__next && (typeof state === 'undefined' || !state.pregnancy || state.pregnancy.createdAt !== window.__next)) window.__lost++; }, 5); }; const Q = await open(F, 'mia', ctx); F.down = false; F.first = null;
      ok('(' + R + ': the last one is on her screen, from what the phone holds)', !!(await until(() => Q.evaluate(() => !!state.pregnancy && (state.pregnancy.bp || []).length > 0), 15000)));
      await B.evaluate(() => { endPregnancy(false); }); ok('(' + R + ': it is closed)', !!(await until(async () => !(await there(F)).length, 20000)), await there(F));
      await next(Q); await Q.evaluate(() => { window.__next = state.pregnancy.createdAt; window.__late = 1; }); await down(Q, false);
      ok('(' + R + ': the server has spoken, and it waits)', !!(await until(() => Q.evaluate(() => window.__lateHeld), 20000))); await sleep(2500);
      await Q.evaluate(() => { persist(); }); ok('(' + R + ': its journey is made)', !!(await until(async () => (await there(F)).includes('journey'), 20000)), await there(F)); await sleep(1500); ok('(' + R + ': and nothing was heard yet)', !(await Q.evaluate(() => pregHealthReady())));
      await Q.evaluate(() => { window.__late = 0; });
      ok(say + 'every record of it is made', !!(await until(async () => (await there(F)).length === HERS.length, 25000)), await there(F)); await sleep(3000);
      ok(say + 'it never left her screen', await Q.evaluate(() => !!state.pregnancy && state.pregnancy.id === 'next' && window.__lost === 0), await Q.evaluate(() => ({ missing: window.__lost, now: state.pregnancy && [state.pregnancy.id, state.pregnancy.createdAt === window.__next] })));
      ok(say + 'for nobody else to see', !(await listed(F)).length && !(await his(F, D)).given.length, await listed(F)); ok(say + 'and nothing of the last one is in it', !(await has(F, 'first')).length, await has(F, 'first'));
      await B.browserContext().close(); const B2 = await open(F, 'mia'); ok('(' + R + ': she sees it on her other phone)', !!(await ready(B2)) && !!(await until(() => B2.evaluate(() => !!state.pregnancy), 15000)));
      await B2.evaluate(() => { endPregnancy(false); }); ok(say + 'closed on the other phone, it leaves this one', !!(await none(Q))); await bye(Q, B2, D);
    }
    if (want('CLOCK')) {
      const say = 'CLOCK the last one ended in a birth, and the clock of the phone she starts the next one on is a year behind: '; console.log('\nCLOCK. ' + say); const F = await family('CLOCK'), A = await open(F, 'mia'); ok('(CLOCK: her phone opens)', A.__ok && !!(await ready(A)) && !!(await start(F, A)));
      const when = async () => Number(((await read(F.at('journey'))) || { data: {} }).data.createdAt), born = async (at) => { await A.evaluate(() => { openWelcomeBaby(); document.getElementById('wbName').value = 'Bo'; document.querySelector('#sheet button[onclick="welcomeBaby()"]').click(); });
        ok('(CLOCK: her baby is born: it says so on the server)', !!(await until(async () => { const d = ((await read(F.at('journey'))) || {}).data || {}; return d.bornBabyId && Number(d.createdAt) === at; }, 20000))); };
      const one = await when(); await born(one); ok('(CLOCK: the clock is a year behind)', await A.evaluate((one) => { const real = Date.now; Date.now = () => real() - 365 * 864e5; return Date.now() < one - 300 * 864e5; }, one));
      const again = async (plan) => { await A.evaluate((plan) => { try { closeSheet(); } catch (e) {} if (plan) { openPlanningSetup(); document.getElementById('plLmp').value = new Date(Date.now() - 9 * 864e5).toISOString().slice(0, 10); } else { openExpectingSetup('weeks'); document.getElementById('pgWeeks').value = '8'; }
        document.querySelector('#sheet button[onclick="' + (plan ? 'savePlanning' : 'savePregnancy') + '()"]').click(); }, plan); await until(() => A.evaluate(() => { const b = document.querySelector('#sheet button[onclick="confirmPregnancyAuditNone()"]'); if (b) { b.click(); return true; } return false; }), 4000); return A.evaluate(() => Number(state.pregnancy.createdAt)); };
      const two = await again(false); ok(say + 'it still counts as the later one', two > one, [one, two]); ok(say + 'and is on the server', !!(await until(async () => (await when()) === two, 15000)), await when()); await born(two);
      const three3 = await again(true); ok(say + 'so does one she starts on the trying screen', three3 > two, [two, three3]); ok(say + 'and that is on the server', !!(await until(async () => (await when()) === three3, 15000)), await when()); await bye(A);
    }
    // A second tab whose listener on her own health only ever speaks from what the phone holds: the first tab hears for both.
    const CACHED = () => { window.__cached = 0; const t = setInterval(() => { const FS = window.firebase && window.firebase.firestore; if (!FS) return; clearInterval(t); const P = FS.Query.prototype, on = P.onSnapshot;
      P.onSnapshot = function (...a) { if (!/\/mhealth\/[^/]+\/cat$/.test(this.path || '')) return on.apply(this, a); const i = a.findIndex((x) => typeof x === 'function'), f = a[i];
        a[i] = (s) => { window.__cached++; f(new Proxy(s, { get: (o, k) => k === 'metadata' ? { fromCache: true, hasPendingWrites: o.metadata.hasPendingWrites } : typeof o[k] === 'function' ? o[k].bind(o) : o[k] })); }; return on.apply(this, a); }; }, 1); };
    // His page is the one on her screen: he has been carrying too, theirs is born, and he has told her. She starts one by the buttons.
    const DOORS = { DOOR1: 'her last one was closed on her other phone', DOOR2: 'one of hers is still going', DOOR3: 'hers was lost, and this phone has not heard', DOOR4: 'hers ended in a birth', MOOD1: 'hers was closed, and her own notes are still there' };
    for (const [R, K, more] of [...Object.keys(DOORS).map((k) => [k, k, '']), ['DOOR5', 'DOOR1', 'to say they are trying'], ['DOOR6', 'DOOR3', 'with nothing heard since it was opened'], ['DOOR7', 'DOOR1', 'without a signal'], ['DOOR8', 'DOOR1', 'with an entry of hers still waiting here'], ['TAB1', 'MOOD1', 'in a second tab'], ['TAB2', 'DOOR2', 'in a second tab'], ['TAB3', 'DOOR3', 'in a second tab']]) if (want(R)) {
      const plan = R === 'DOOR5', tab2 = R.startsWith('TAB'), hush = R === 'DOOR6', say = R + ' she starts one from his page, ' + (more && more + ', ') + DOORS[K] + ': '; console.log('\n' + R + '. ' + say); const F = await family(R), { A: A0, B, D } = await three(R, F, true), at = Date.now();
      if (K === 'DOOR4') { await B.evaluate(() => { const p = state.pregnancy; p.birthAt = Date.now() - 30 * 864e5; p.bornBabyId = 'hers'; persist(); }); ok('(' + R + ': hers is born)', !!(await until(async () => ((await read(F.at('journey'))).data || {}).bornBabyId === 'hers', 15000))); }
      const his = (plan) => write(`households/${F.HH}/pregnancy/${F.dan}`, { ownerUid: F.dan, sharedWith: [F.mia], data: { stage: 'expecting', lmp: at - 290 * 864e5, dueDate: at - 10 * 864e5, birthAt: at - 9 * 864e5, bornBabyId: 'b1', country: 'uk', createdAt: at - 200 * 864e5, appts: [], bag: [], kicks: [], contractions: [], moments: [], precon: [], birthPlan: plan } });
      const waits = R === 'DOOR8'; if (waits) { await down(A0, true); await sleep(400); await log(A0, 'wait'); await sleep(1500); F.shut = '/Write/channel'; await B.evaluate(() => { endPregnancy(false); }); ok('(DOOR8: hers is closed)', !!(await until(async () => !(await there(F)).length, 25000)), await there(F)); }
      await his(''); let A = await reopen(F, A0, 'mia'); F.shut = ''; const A1 = A; if (tab2) { if (R === 'TAB1') F.first = CACHED; A = await open(F, 'mia', A1.browserContext()); F.first = null; await sleep(5000); } await his('at home'); if (hush) { await sleep(3000); F.hush = true; A = await reopen(F, A, 'mia'); F.hush = false; } ok('(' + R + ': his page is on her screen)', !!(await until(() => A.evaluate((d, plan) => (state.pregnancy || {}).ownerUid === d && state.pregnancy.birthPlan === plan, F.dan, 'at home'), 15000)), await A.evaluate(() => [(state.pregnancy || {}).ownerUid, (state.pregnancy || {}).createdAt]));
      const close = async (kept) => { await B.evaluate((kept) => { endPregnancy(kept); }, kept); ok('(' + R + ': hers is closed)', !!(await until(async () => !(await there(F)).length, 25000)), await there(F)); };
      if (waits) ok('(DOOR8: its own save still shows hers as there)', !!(await until(() => husk(F, A), 15000))); else if (K === 'DOOR1' || K === 'MOOD1') { await close(false); await sleep(2000); } if (R === 'DOOR7') { await down(A, true); await sleep(400); }
      if (K === 'MOOD1') { await write(F.at('mood'), { ownerUid: F.mia, category: 'mood', sharedWith: [], data: { moodLog: [{ id: 'first', at, mood: 'ok', note: 'mine' }] } }); await sleep(1000); }
      if (K === 'DOOR3') { // the connection goes, and the browser doesn't say so
        await A.evaluate((me) => { window.__hers = 0; setInterval(() => { if ((state.pregnancy || {}).ownerUid === me) window.__hers++; }, 5); }, F.mia); if (tab2) { await down(A1, true); await down(A, true); } else { A.__down = true; await A.evaluate(() => window.dispatchEvent(new Event('offline'))); } await sleep(12000); await close(true); }
      const before = {}; for (const c of HERS) before[c] = await read(F.at(c));
      const press = (sel, ms) => until(() => A.evaluate((q) => { const b = document.querySelector(q); if (b) b.click(); return !!b; }, sel), ms || 5000), setup = () => A.evaluate((q) => !!document.querySelector(q), '#sheet.show button[onclick="' + (plan ? 'savePlanning' : 'savePregnancy') + '()"]'), ends = Date.now() + (K === 'DOOR3' ? 8000 : 15000);
      let opened = false, up = false, taps = 0, stays = null; // a tap that is told to wait is tapped again
      while (!opened && !up && Date.now() < ends) { taps++; await A.evaluate(() => { try { closeSheet(); } catch (e) {} openAddEntry(); }); if (!(await press('#sheet .prof-card[onclick*="openStartPregnancy"]', 500))) break; await sleep(800); if (stays === null) stays = await A.evaluate(() => !!document.querySelector('#sheet.show')); if (plan) { await A.evaluate(() => openPlanningSetup()); await sleep(400); } opened = await setup(); up = K !== 'DOOR4' && await A.evaluate((me) => (state.pregnancy || {}).ownerUid === me, F.mia); }
      console.log('     ' + taps + ' taps, ' + (opened ? 'the start opens' : up ? 'hers is up' : 'neither'));
      let mine = null; if (opened) { if (!plan) await A.evaluate(() => { openExpectingSetup('weeks'); document.getElementById('pgWeeks').value = '8'; }); ok('(' + R + ': she saves it, and tells nobody yet)', !!(await press('#sheet button[onclick="' + (plan ? 'savePlanning' : 'savePregnancy') + '()"]')) && !!(await press('#sheet button[onclick="confirmPregnancyAuditNone()"]')));
        mine = await A.evaluate(() => ({ at: state.pregnancy.createdAt, her: state.pregnancy.ownerUid })); ok('(' + R + ': it is hers)', mine.her === F.mia, mine); if (R === 'DOOR7') { await sleep(1500); ok('(DOOR7: nothing of it has gone out)', !(await there(F)).length, await there(F)); await down(A, false); } if (waits) { A.__shut = ''; await A.evaluate(() => window.dispatchEvent(new Event('online'))); } }
      if (K === 'DOOR2') { await sleep(6000); const now = {}; for (const c of HERS) now[c] = await read(F.at(c));
        ok(say + 'nothing is started, and hers is whole on the server', !opened && same(before, now), HERS.filter((c) => !same(before[c], now[c]))); ok(say + 'her own page is on the screen', await A.evaluate((b) => state.pregnancy.createdAt === b && viewingPreg === true && !document.querySelector('#sheet.show'), before.journey.data.createdAt), await A.evaluate(() => [(state.pregnancy || {}).createdAt, viewingPreg]));
        ok(say + 'with her readings, and nothing of his', !!(await until(() => A.evaluate(() => pregHealthReady() && (state.pregnancy.bp || []).some((x) => x.id === 'first') && !state.pregnancy.bornBabyId && !state.pregnancy.birthPlan), 10000)));
        await close(false); ok(say + 'closed on her other phone, it leaves this one', !!(await until(() => A.evaluate((me) => (state.pregnancy || {}).ownerUid !== me, F.mia), 10000)));
      } else if (K === 'DOOR3') { ok(say + 'nothing is started while it hears nothing', !opened && !(await there(F)).length, await there(F)); if (tab2) await down(A1, false); await down(A, false); await sleep(8000);
        ok(say + 'and hers never came up, before or after', (await A.evaluate(() => window.__hers)) === 0 && !(await there(F)).length, [await A.evaluate(() => window.__hers), await there(F)]);
      } else { ok(say + 'the start opens', opened); if (!opened) { await bye(A, B, D); continue; }
        ok(say + 'every record of it is made', !!(await until(async () => (await there(F)).length === HERS.length && ((await read(F.at('journey'))).data || {}).createdAt === mine.at, 25000)), await there(F)); await sleep(4000);
        ok(say + 'for nobody else to see', !(await listed(F)).length, await listed(F)); const old = waits ? (await has(F, 'first')).concat(await has(F, 'wait')).filter((c) => c !== 'mood') : await has(F, 'first'), on = K === 'DOOR1' ? [] : ['mood']; // with a note of hers still waiting here they go on, as in LATE ok(say + 'nothing of the last one is in it' + (on.length ? ' but her own notes, which go on' : ''), same(old, on), old);
        ok(say + 'nor on her screen', await A.evaluate((on, any) => !['bag', 'bp', 'careTeam'].some((k) => (state.pregnancy[k] || []).some((x) => x.id === 'first' || x.id === 'wait')) && (any || (state.pregnancy.moodLog || []).some((x) => x.id === 'first') === on), !!on.length, waits)); ok(say + 'it is on her screen', await A.evaluate((b) => (state.pregnancy || {}).createdAt === b, mine.at), await A.evaluate(() => state.pregnancy && [state.pregnancy.createdAt, state.pregnancy.ownerUid]));
        if (R === 'TAB1') ok('(TAB1: its own listener spoke, and only of what the phone holds)', (await A.evaluate(() => window.__cached)) > 0);
        if (K === 'DOOR4') { ok(say + 'the sheet stays where it is for her next tap', stays === true); const kept = () => read('users/' + F.mia).then((u) => (u.pregnancyArchive || []).filter((a) => a.bornBabyId === 'hers')); ok(say + 'hers is kept once, with her readings, her care team and her list', !!(await until(async () => { const k = await kept(); return k.length === 1 && ['bp', 'careTeam', 'bag'].every((f) => (k[0][f] || []).some((x) => x.id === 'first')) && Object.keys(k[0].conditions || {}).length > 0; }, 15000)), (await kept()).map((a) => Object.keys(a))); } }
      await bye(A, B, D);
    }
    // Its journey is there and none of her health is. HALF1: this phone has heard so. HALF2: it still holds them, as when she is just closing it on another phone.
    for (const [R, heard] of [['HALF1', true], ['HALF2', false]]) if (want(R)) {
      const say = R + ' its journey is there and none of her health is, on a phone that is opened again' + (heard ? ': ' : ', and still holds it: '); console.log('\n' + R + '. ' + say); const F = await family(R), A = await open(F, 'mia'), D = await open(F, 'dan'); ok('(' + R + ': her phone opens, and a start makes each record)', A.__ok && D.__ok && !!(await ready(A)) && await start(F, A));
      await log(A, 'last'); ok('(' + R + ': what she logs is there)', !!(await until(async () => (await has(F, 'last')).length === HERS.length, 15000)), await has(F, 'last'));
      const ctx = A.browserContext(), gone = async () => { for (const c of HERS.slice(1)) await fetch(DOCS + F.at(c), { method: 'DELETE', headers: ADMIN }); };
      const kept = () => A.evaluate(async (hid) => (await window.LL.db.collection('households/' + hid + '/mhealth/' + window.LL.auth.currentUser.uid + '/cat').get({ source: 'cache' })).size, F.HH);
      if (heard) { await gone(); ok('(' + R + ': this phone has heard it)', !!(await until(async () => (await kept()) === 0, 15000)), await kept()); await A.close(); } else { ok('(' + R + ': this phone holds it)', (await kept()) === 4, await kept()); await A.close(); await gone(); }
      ok('(' + R + ': only its journey is there)', same(await there(F), ['journey']), await there(F));
      const Q = await open(F, 'mia', ctx); ok('(' + R + ': it is on her screen)', !!(await ready(Q)) && !!(await until(() => Q.evaluate(() => !!state.pregnancy), 15000))); await sleep(2000);
      if (heard) { await Q.evaluate(() => { openAddCareTeam(); document.getElementById('ctName').value = 'Bea'; document.querySelector('#sheet button[onclick="addCareTeam()"]').click(); }); ok(say + 'she adds to her care team, by its own button', !!(await until(async () => ((((await read(F.at('careteam'))) || {}).data || {}).careTeam || []).some((x) => x.name === 'Bea'), 15000)), await read(F.at('careteam'))); }
      await log(Q, 'then'); if (heard) ok(say + 'each is made with what she logs', !!(await until(async () => (await has(F, 'then')).length === HERS.length, 20000)), await has(F, 'then'));
      else { await sleep(6000); ok(say + 'none of it is made again', same(await there(F), ['journey']), await there(F)); }
      ok(say + 'for nobody else to see', !(await listed(F)).length && !(await his(F, D)).given.length, await listed(F)); await bye(Q, D);
    }
    /* A slow phone: a save made here is some time on its way before the phone's own copy shows it. The test keeps it there until this
       phone has heard all there is about the last one: what waited has its answer, and the closing came through, in the order named. */
    for (const [R, part, which, first] of [['LATE1', 'its journey', '/pregnancy/', SENDS], ['LATE2', 'her health', '/mhealth/', HEARS], ['LATE3', 'its journey', '/pregnancy/', HEARS]]) if (want(R)) {
      const say = R + ' the last one was closed on phone B, entries of it still wait here, ' + part + ' of the new one is slow into the phone, and ' + first + ': '; console.log('\n' + R + '. ' + say); const F = await family(R), { A, B, D } = await three(R, F, true), ctx = A.browserContext();
      await down(A, true); await sleep(400); await log(A, 'wait'); await sleep(1500); await A.close(); F.down = true;
      const slow = (which) => { window.__slow = 0; window.__go = 0; window.__lost = 0; window.__old = 0; setInterval(() => { if (!window.__next) return; const p = state.pregnancy || {}; if (p.createdAt !== window.__next) window.__lost++; else if (['bag', 'bp', 'careTeam'].some((k) => (p[k] || []).some((x) => x.id === 'first' || x.id === 'wait'))) window.__old++; }, 5);
        const t = setInterval(() => { const FS = window.firebase && window.firebase.firestore; if (!FS) return; clearInterval(t); const P = FS.DocumentReference.prototype, set = P.set; P.set = function (...a) { if (!window.__next || window.__go || !this.path.includes(which)) return set.apply(this, a); window.__slow++; return new Promise((y) => { const t = setInterval(() => { if (window.__go) { clearInterval(t); y(); } }, 20); }).then(() => set.apply(this, a)); }; }, 1); };
      F.first = `(${slow})(${JSON.stringify(which)})`; const Q = await open(F, 'mia', ctx); F.down = false; F.first = null; ok('(' + R + ': the last one is on her screen, from what the phone holds)', !!(await until(() => Q.evaluate(() => !!state.pregnancy), 15000)));
      await B.evaluate(() => { endPregnancy(false); }); ok('(' + R + ': it is closed)', !!(await until(async () => !(await there(F)).length, 20000)), await there(F));
      // What the phone holds of it, each time that changes: how many records, from the phone alone, and with something waiting.
      await Q.evaluate((at, all) => { window.__saw = []; const r = window.LL.db.doc(at); (all ? r.parent : r).onSnapshot({ includeMetadataChanges: true }, (d) => { window.__saw.push([all ? d.size : +d.exists, d.metadata.fromCache, d.metadata.hasPendingWrites]); }); }, F.at(part === 'its journey' ? 'journey' : 'health'), part !== 'its journey');
      await next(Q); await Q.evaluate(() => { window.__next = state.pregnancy.createdAt; persist(); }); await sleep(600); const last = () => Q.evaluate(() => window.__saw[window.__saw.length - 1]), on = async (f) => !!(await until(async () => f(...await last()), 20000)), held = () => Q.evaluate(() => window.__slow > 0 && !window.__go);
      Q.__shut = first === HEARS ? '/Write/channel' : '/Listen/channel'; await down(Q, false);
      if (first === HEARS) ok('(' + R + ': it hears that it is gone, and what waits still shows it as there)', await on((n, phone, waits) => n > 0 && !phone && waits), await Q.evaluate(() => window.__saw));
      else ok('(' + R + ': what waited is turned down, and the phone shows the last one as it held it)', await on((n, phone, waits) => n > 0 && phone && !waits), await Q.evaluate(() => window.__saw));
      ok('(' + R + ': the new one is on its way into the phone)', !!(await until(held, 20000))); await sleep(500); Q.__shut = ''; await Q.evaluate(() => { window.dispatchEvent(new Event('online')); });
      ok('(' + R + ': it has heard all of it, and the new one is still on its way)', await on((n, phone, waits) => !n && !phone && !waits) && await held(), await Q.evaluate(() => window.__saw)); await sleep(500); await Q.evaluate(() => { window.__go = 1; });
      ok(say + 'every record of it is made', !!(await until(async () => (await there(F)).length === HERS.length, 30000)), await there(F)); await sleep(3000);
      ok(say + 'it never left her screen', await Q.evaluate(() => window.__lost === 0 && state.pregnancy.id === 'next'), await Q.evaluate(() => ({ missing: window.__lost, now: state.pregnancy && state.pregnancy.id })));
      ok(say + 'for nobody else to see', !(await listed(F)).length && !(await his(F, D)).given.length, await listed(F)); const old = (await has(F, 'first')).concat(await has(F, 'wait')).filter((c) => c !== 'mood'); ok(say + 'and nothing of the last one is in it', !old.length, old); ok(say + 'nor on her screen, at any moment', await Q.evaluate(() => window.__old === 0), await Q.evaluate(() => ({ moments: window.__old }))); await bye(Q, B, D);
    }
    // She starts one, and its first saves are on their way: without a signal, or on the server with no answer heard yet.
    for (const [R, what] of [['ONCE', 'and logs twice before it is answered'], ['CUT', 'and Cubby is closed before the answer is heard'], ['SHUT1', 'and closes it before anything is sent'], ['SHUT2', 'and closes it before the answer is heard']]) if (want(R)) {
      const say = R + ' she starts one, ' + what + ': '; console.log('\n' + R + '. ' + say); const F = await family(R);
      F.first = () => { window.__puts = []; const t = setInterval(() => { const FS = window.firebase && window.firebase.firestore; if (!FS) return; clearInterval(t); const P = FS.DocumentReference.prototype; for (const m of ['set', 'update']) { const w = P[m]; P[m] = function (...a) { if (/\/(pregnancy|mhealth)\//.test(this.path) && !/photos/.test(this.path)) window.__puts.push(m + ' ' + (this.path.includes('/pregnancy/') ? 'journey' : this.path.split('/').pop())); return w.apply(this, a); }; } }, 1); };
      const { A, B, D } = await three(R, F, true), ctx = A.browserContext(); F.first = null; await B.evaluate(() => { endPregnancy(false); }); ok('(' + R + ': the last one is closed)', !!(await until(async () => !(await there(F)).length, 25000)) && !!(await none(A)), await there(F)); await sleep(2000);
      const held = R === 'CUT' || R === 'SHUT2'; await down(A, true); await sleep(400);
      await A.evaluate(() => { window.__puts = []; try { closeSheet(); } catch (e) {} openExpectingSetup('weeks'); document.getElementById('pgWeeks').value = '8'; document.querySelector('#sheet button[onclick="savePregnancy()"]').click(); });
      ok('(' + R + ': she tells him, by its own buttons)', !!(await until(() => A.evaluate((d) => { if (!document.querySelector('#sheet button[onclick="confirmPregnancyAudit()"]')) return false; togglePregAudit(d); document.querySelector('#sheet button[onclick="confirmPregnancyAudit()"]').click(); return true; }, F.dan), 5000))); await sleep(2000);
      ok('(' + R + ': nothing of it has gone out)', !(await there(F)).length, await there(F));
      if (held) { await A.evaluate(() => { window.__heard = 0; window.LL.db.waitForPendingWrites().then(() => { window.__heard = 1; }); window.__lateW = 1; }); await down(A, false); ok('(' + R + ': it is all on the server, and she has not heard so)', !!(await until(async () => (await there(F)).length === HERS.length, 20000)) && !(await A.evaluate(() => window.__heard)), [await there(F), await A.evaluate(() => window.__heard)]); }
      if (R === 'ONCE') { await log(A, 'then'); await sleep(1200); await log(A, 'more'); await sleep(1200); await down(A, false); ok(say + 'both are there, in every part', !!(await until(async () => (await has(F, 'then')).length === HERS.length && (await has(F, 'more')).length === HERS.length, 25000)), [await has(F, 'then'), await has(F, 'more')]); await sleep(2000);
        const puts = await A.evaluate(() => window.__puts), sets = puts.filter((x) => x.startsWith('set ')); ok(say + 'each record is made once, what comes after is a change of it', same(sets.slice().sort(), HERS.map((c) => 'set ' + c).sort()) && HERS.every((c) => puts.includes('update ' + c)), puts); ok(say + 'he is on the list she chose, and on no other', same(await listed(F), ['journey']), await listed(F)); await bye(A, B, D); }
      if (R === 'CUT') { await A.close(); ok('(' + R + ': it is on her other phone)', !!(await until(() => B.evaluate(() => !!state.pregnancy && pregHealthReady()), 15000)));
        const Q = await open(F, 'mia', ctx); await ready(Q); await sleep(6000); ok(say + 'opened again, every record is there', same(await there(F), HERS), await there(F)); ok(say + 'and on her screen', !!(await until(() => Q.evaluate(() => !!state.pregnancy && pregHealthReady()), 10000)));
        ok(say + 'he is on the list she chose, and on no other', same(await listed(F), ['journey']), await listed(F)); await bye(Q, B, D); }
      if (R.startsWith('SHUT')) { await A.evaluate(() => { endPregnancy(false); }); await sleep(1500); if (held) await A.evaluate(() => { window.__lateW = 0; }); else await down(A, false);
        ok(say + 'nothing of it is on the server', !!(await until(async () => !(await there(F)).length, 20000)), await there(F)); await sleep(5000); ok(say + 'and it stays so, there and on her screens', !(await there(F)).length && !(await A.evaluate(() => !!state.pregnancy)) && !(await B.evaluate(() => !!state.pregnancy)), await there(F));
        await A.close(); const Q = await open(F, 'mia', ctx); await ready(Q); await sleep(4000); ok(say + 'nor when Cubby is opened again', !(await there(F)).length && !(await Q.evaluate(() => !!state.pregnancy)), await there(F)); await bye(Q, B, D); }
    }
    if (want('START')) for (const cold of [false, true]) {
      const R = 'START' + (cold ? 2 : 1), say = 'START without a signal, closed, and opened again ' + (cold ? 'without one, and then it is back: ' : 'with one: '); console.log('\n' + R + '. ' + say);
      const F = await family(R), A = await open(F, 'mia'), D = await open(F, 'dan'); ok('(' + R + ': her phone and his are open)', A.__ok && D.__ok && !!(await ready(A))); await down(A, true); await sleep(400);
      await A.evaluate(() => { try { closeSheet(); } catch (e) {} openExpectingSetup('weeks'); document.getElementById('pgWeeks').value = '20'; document.querySelector('#sheet button[onclick="savePregnancy()"]').click(); });
      ok('(' + R + ': she tells him, by its own buttons)', !!(await until(() => A.evaluate((d) => { if (!document.querySelector('#sheet button[onclick="confirmPregnancyAudit()"]')) return false; togglePregAudit(d); document.querySelector('#sheet button[onclick="confirmPregnancyAudit()"]').click(); return true; }, F.dan), 5000)));
      await sleep(1500); const born = await A.evaluate(() => state.pregnancy.createdAt); ok('(' + R + ': nothing of it has gone out)', !(await there(F)).length, await there(F));
      const ctx = A.browserContext(); await A.close(); F.down = cold; F.first = () => { window.__lost = 0; let was = false; setInterval(() => { const on = typeof state !== 'undefined' && !!state.pregnancy; if (was && !on) window.__lost++; was = on; }, 5); }; const Q = await open(F, 'mia', ctx); F.down = false; F.first = null;
      if (cold) { ok('(' + R + ': it is on her screen again)', !!(await until(() => Q.evaluate(() => !!state.pregnancy), 15000))); await down(Q, false); }
      ok(say + 'every record is made', !!(await until(async () => (await there(F)).length === HERS.length, 25000)), await there(F)); await sleep(3000);
      ok(say + 'it is on her screen, the same one, and never left it', await Q.evaluate((b) => (state.pregnancy || {}).createdAt === b && window.__lost === 0, born), await Q.evaluate(() => [window.__lost, !!state.pregnancy]));
      ok(say + 'he is on the list she chose, and on no other', same(await listed(F), ['journey']), await listed(F));
      await log(Q, 'then'); ok(say + 'what she logs next is there, in every part, and the lists stand', !!(await until(async () => (await has(F, 'then')).length === HERS.length, 15000)) && same(await listed(F), ['journey']), { has: await has(F, 'then'), listed: await listed(F) }); await bye(Q, D);
    }
    if (want('MOVE')) {
      const say = 'MOVE an old family\'s copy: '; console.log('\nMOVE. ' + say); const F = await family('MOVE'), HH = 'households/' + F.HH, h = await read(HH), nan = 'nan-' + tag; await bare(F); const j = await read(F.at('journey')); delete j.updatedAt; j.sharedWith = [F.dan]; await write(F.at('journey'), j);
      h.members[nan] = 'caregiver'; h.memberInfo[nan] = { name: 'Nan', relationship: 'Grandmother', role: 'caregiver', setupDone: true }; h.app = Object.assign({}, h.app, { pregnancy: Object.assign({}, j.data, { ownerUid: F.mia, careTeam: [{ id: 'ada', name: 'Ada', role: 'Midwife', phone: '0100' }] }) }); await write(HH, h);
      const A = await open(F, 'mia'); ok('(MOVE: her phone opens)', A.__ok); const left = async () => !('pregnancy' in (((await read(HH)) || {}).app || {}));
      ok(say + 'it is moved, and the old copy is gone', !!(await until(left, 25000)) && (((await read(F.at('careteam'))) || {}).data || {}).careTeam[0].id === 'ada', await there(F)); await sleep(1500);
      ok(say + 'the journey keeps its list', same(((await read(F.at('journey'))) || {}).sharedWith, [F.dan]), ((await read(F.at('journey'))) || {}).sharedWith); ok(say + 'and her care team is for nobody else', !(((await read(F.at('careteam'))) || {}).sharedWith || []).length); await bye(A);
    }
    if (want('MOVE2')) {
      const say = 'MOVE2 an old family\'s copy, one part refused at first, and her other phone adds to that part meanwhile: '; console.log('\nMOVE2. ' + say); const F = await family('MOVE2'), HH = 'households/' + F.HH, h = await read(HH); await bare(F); const j = await read(F.at('journey')); const at = Date.now();
      const rec = (l) => ({ ownerUid: F.mia, category: 'health', sharedWith: [F.dan], data: { weights: l } }), w = (id) => ({ id, at, kg: 70 }); await write(F.at('health'), rec([w('one')])); h.app = Object.assign({}, h.app, { pregnancy: Object.assign({}, j.data, { ownerUid: F.mia, bp: [{ id: 'old', at, sys: 121, dia: 77 }] }) }); await write(HH, h);
      F.first = () => { window.__refuse = true; window.__refused = 0; const t = setInterval(() => { const FS = window.firebase && window.firebase.firestore; if (!FS) return; clearInterval(t); const P = FS.DocumentReference.prototype, set = P.set; P.set = function (...a) { if (/\/cat\/health$/.test(this.path) && window.__refuse) { window.__refused++; return Promise.reject(Object.assign(new Error('refused'), { code: 'permission-denied' })); } return set.apply(this, a); }; }, 1); };
      const A = await open(F, 'mia'); F.first = null; ok('(MOVE2: her phone opens, and that part is refused)', A.__ok && !!(await until(() => A.evaluate(() => window.__refused), 20000))); await write(F.at('health'), rec([w('one'), w('two')])); await sleep(2000); await A.evaluate(() => { window.__refuse = false; });
      ok(say + 'it is moved, and the old copy is gone', !!(await until(async () => !('pregnancy' in (((await read(HH)) || {}).app || {})), 30000)), await there(F)); await sleep(1500);
      const r = (await read(F.at('health'))) || {}, d = r.data || {}; ok(say + 'both are in it, and its list stands', same((d.weights || []).map((x) => x.id), ['one', 'two']) && (d.bp || []).length === 1 && same(r.sharedWith, [F.dan]), { weights: d.weights, bp: d.bp, list: r.sharedWith }); await bye(A);
    }
    if (want('AGAIN')) {
      console.log('\nAGAIN. a start the server refused'); const F = await family('AGAIN'), A = await open(F, 'mia'); ok('(AGAIN: her phone opens)', A.__ok && !!(await ready(A)));
      await A.evaluate(() => { const P = window.firebase.firestore.DocumentReference.prototype, set = P.set, said = {}; window.__no = 1; window.__refused = () => Object.keys(said).length; P.set = function (...a) { if (window.__no && /\/(pregnancy|mhealth)\//.test(this.path)) { said[this.path] = 1; return Promise.reject(Object.assign(new Error('refused'), { code: 'permission-denied' })); } return set.apply(this, a); }; });
      await A.evaluate(() => { try { closeSheet(); } catch (e) {} openExpectingSetup('weeks'); document.getElementById('pgWeeks').value = '20'; document.querySelector('#sheet button[onclick="savePregnancy()"]').click(); });
      // However often the app sends it meanwhile, it is refused until every part has been.
      ok('(AGAIN: every part was refused, and none is there)', !!(await until(() => A.evaluate((n) => window.__refused() === n, HERS.length), 20000)) && !(await there(F)).length, { refused: await A.evaluate(() => window.__refused()), there: await there(F) }); await sleep(500); await A.evaluate(() => { window.__no = 0; });
      await log(A, 'next'); ok('AGAIN it goes out whole with her next entry', !!(await until(async () => (await has(F, 'next')).length === HERS.length, 15000)), await there(F)); ok('AGAIN and it is shared with nobody', !(await listed(F)).length, await listed(F)); await bye(A);
    }
  };

  try {
    if (process.argv.some((a) => a.startsWith('--part=')) && !PART) throw new Error('no such part');
    if (!SELF_TEST || !PART) await run('base', null, ONLY.length ? null : PART); // a part's own rows are its other gate's
    if (SELF_TEST && (!PART || PART === PARTS[1])) { console.log('\nbroken copies: each must turn its own rows red');
      for (const [say, how, rows] of [['an entry carries the list this phone knows', 'list', ['OFF', 'ON']], ['an entry makes the record when it is not there', 'make', ['END']]]) {
        const p0 = pass, f0 = fail; inCopy = true; red = []; await run(how, how, rows); inCopy = false; pass = p0; fail = f0;
        const staged = red.filter((r) => r[0] === '('); ok('broken copy, ' + say + ': ' + rows.join(' and ') + ' red', rows.every((r) => red.some((x) => x.startsWith(r + ' '))) && !staged.length, red); } }
    if (SELF_TEST) for (const [i, [say, rows, cuts]] of OWN.entries()) {
      if ((PART && !PART.includes(rows[0])) || (process.env.SEEN_COPIES && !process.env.SEEN_COPIES.split(',').includes(String(i + 1)))) continue;
      const inPage = (a) => STORE.split(a).length === 1, missing = cuts.filter(([a]) => (STORE + INDEX).split(a).length !== 2).map(([a]) => a.slice(0, 80)); if (missing.length) { ok('broken copy ' + (i + 1) + ', ' + say + ': its lines are found once', false, missing); continue; }
      const p0 = pass, f0 = fail, was = SERVED, name = 'own' + (i + 1); PAGE = cuts.filter(([a]) => inPage(a)).reduce((t, [a, b]) => t.replace(a, () => b), INDEX); SERVED = cuts.filter(([a]) => !inPage(a)).reduce((t, [a, b]) => t.replace(a, () => b), STORE) + '\n;window.__copy=' + JSON.stringify(name) + ';'; inCopy = true; red = []; try { await run(name, null, rows, name); } catch (e) { red.push('(it threw: ' + String(e && e.message).slice(0, 200)); } inCopy = false; pass = p0; fail = f0; SERVED = was; PAGE = '';
      const staged = red.filter((r) => r[0] === '('); ok('broken copy ' + (i + 1) + ', ' + say + ': ' + rows.join(' and ') + ' red', rows.every((r) => red.some((x) => x.startsWith(r + ' '))) && !staged.length, red); }
  } catch (e) { inCopy = false; ok('the run finished without throwing', false, String(e && e.stack).slice(0, 500)); }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'WHO-MAY-SEE: FAIL' : 'WHO-MAY-SEE: PASS'));
  process.exit(fail ? 1 : 0);
})();
