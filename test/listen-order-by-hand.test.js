/* What Google's Firestore client does with the order of a listen stream, held by hand.
 *
 * This describes the CLIENT (the firebase package test/ installs), not Cubby: nothing of the app is loaded. A stand-in
 * for the database speaks the listen protocol to the client and sends exactly the messages named below, in exactly
 * that order, so nothing here depends on timing or luck. It is a gate because tests of ours lean on these answers: it
 * goes red when a new version of the client gives one of them differently.
 *
 * The order in question: the database says "everything up to T is sent" and only then sends a document written
 * before T. Google's reference says a listen stream does not do that (TargetChange.read_time: a time for all
 * listeners is sent when the whole stream has reached a consistent snapshot, and those times only go up). The
 * Firestore emulator did it now and then in our runs (2 January 2027: 7 of 252 watched turns).
 *
 *   a        one document that is not there; "up to T" first, then the older write      her listener never hears it
 *   d        then: her listener taken off and put on again, the document sent again     still not
 *   e        then: a second write of the same, newer than T                             now it hears it
 *   a2       as a, told nothing about the missing document instead of "not there"       never hears it
 *   a'       the messages of a with the order put right (the write, then "up to T")     it hears it
 *   b        a list with an entry in it, the wrong order                                it hears it
 *   b2       a list with nothing in it yet, the wrong order                             it hears it
 *   c        one document that is there, the wrong order                                it hears it
 *   a-eager  as a, on a client that keeps no copy of what it has read                   it hears it
 *
 * Why a loses it: while a listener on ONE document is up to date and the document is not there, the client writes
 * down "not there as of T" itself at every "up to T" (createRemoteEvent: MutableDocument.newNoDocument(key,
 * snapshotVersion)), and a document that arrives afterwards with an older time is dropped ("Ignoring outdated watch
 * update", populateDocumentChangeBuffer). A list gets no such note, a document that is there has none, and a client
 * that keeps no copy throws the note away. Both places are also in the copy the app ships
 * (app/vendor/firebase/10.12.2/firebase-firestore-compat.js).
 *
 * What it does not show. The app's own build (10.12.2 for the browser, its copy kept in IndexedDB) is not what runs
 * here: node has no IndexedDB, so "keeps its copy" is the client's memory cache that throws nothing away
 * (memoryLruGarbageCollector). And it says what the client does with an order, not who sends it.
 *
 * What follows for tests: one that creates a single document while a phone is already listening for it can lose that
 * delivery on the emulator. Start from a document that is there (test/home-way-back-emulator.test.js does), or
 * listen to a list.
 *
 *   node test/listen-order-by-hand.test.js [--say] [--self-test]
 *   --say        every message, in the order it was sent
 *   --self-test  also: one answer is expected the wrong way round, and exactly that row must be reported
 * No browser, no emulator, nothing beyond 127.0.0.1.
 */
'use strict';
const fs = require('fs');
const grpc = require('@grpc/grpc-js'), protoLoader = require('@grpc/proto-loader');
const { initializeApp, deleteApp, SDK_VERSION } = require('firebase/app');
const F = require('firebase/firestore');
const SAY = process.argv.includes('--say'), SELF = process.argv.includes('--self-test');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = 350;   // after a hand of messages, before her listener is read: the order is what is held, not the pace

/* The client's own protocol definition, cut from its bundle: the stand-in speaks exactly what the client reads. */
const bundle = fs.readFileSync(require.resolve('@firebase/firestore'), 'utf8');
const cutA = bundle.indexOf('\nconst nested = {'), cutB = bundle.indexOf('\nvar protos = {', cutA);
if (cutA < 0 || cutB < 0) throw new Error('the client bundle no longer carries its protocol definition where this looks for it');
const nested = (0, eval)('(' + bundle.slice(cutA + '\nconst nested = '.length, cutB).trim().replace(/;\s*$/, '') + ')');
const service = grpc.loadPackageDefinition(protoLoader.fromJSON({ nested }, { longs: String, enums: String, defaults: false, oneofs: true })).google.firestore.v1.Firestore.service;

const PROJECT = 'demo-hand-order', DOCS = 'projects/' + PROJECT + '/databases/(default)/documents/';
let stream = null, PORT = 0;
const asks = [], sent = [];
const server = new grpc.Server();
server.addService(service, {
  Listen(call) {
    stream = call;
    call.on('data', (req) => asks.push(req));
    call.on('end', () => { try { call.end(); } catch (e) {} });
    call.on('error', () => {});
  },
});
const nextAsk = async (want, ms) => {
  for (const t = Date.now(); ;) {
    const i = asks.findIndex(want);
    if (i >= 0) return asks.splice(i, 1)[0];
    if (Date.now() - t > (ms || 5000)) throw new Error('the client did not ask in time');
    await sleep(15);
  }
};

/* The database's times: microseconds after BASE, said below as "5.400" (milliseconds). */
const BASE = Math.floor(Date.now() / 1000) - 60;
const ts = (us) => ({ seconds: String(BASE + Math.floor(us / 1e6)), nanos: (us % 1e6) * 1000 });
const at = (us) => (us / 1000).toFixed(3);
const str = (s) => ({ stringValue: s }), int = (n) => ({ integerValue: String(n) }), map = (o) => ({ mapValue: { fields: o } });
const SWITCH = (v, more) => Object.assign({ rollout: map({ homeAnswer: str(v) }) }, more || {});
const send = (words, msg) => { sent.push(words); stream.write(msg); };
const on = (id) => send('listener ' + id + ' is on', { targetChange: { targetChangeType: 'ADD', targetIds: [id] } });
const off = (id) => send('listener ' + id + ' is off', { targetChange: { targetChangeType: 'REMOVE', targetIds: [id] } });
const current = (id, t) => send('"listener ' + id + ' is up to date as of ' + at(t) + '"', { targetChange: { targetChangeType: 'CURRENT', targetIds: [id], readTime: ts(t), resumeToken: Buffer.from('r' + t) } });
const upTo = (t) => send('"everything up to ' + at(t) + ' is sent"', { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: [], readTime: ts(t), resumeToken: Buffer.from('r' + t) } });
const doc = (id, path, fields, t, made, what) => send(path + ' written at ' + at(t) + (what ? ' (' + what + ')' : ''), { documentChange: { document: { name: DOCS + path, fields, createTime: ts(made || t), updateTime: ts(t) }, targetIds: [id] } });
const notThere = (id, path, t) => send('"' + path + ' is not there as of ' + at(t) + '"', { documentDelete: { document: DOCS + path, removedTargetIds: [id], readTime: ts(t) } });

/* The client's own words, when it drops a document as older than what it holds. */
const dropped = [];
F.setLogLevel('debug');
const realLog = console.log;
console.log = (...a) => {
  const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  if (!/@firebase\/firestore/.test(s)) return realLog(...a);
  if (!/Ignoring outdated watch update/.test(s)) return undefined;
  const times = []; s.replace(/seconds["=:\s]+(\d+)[^0-9]+nanoseconds["=:\s]+(\d+)/g, (m, sec, ns) => { times.push(at((+sec - BASE) * 1e6 + Math.round(+ns / 1000))); return m; });
  dropped.push('"Ignoring outdated watch update": it holds the document as of ' + (times[0] || '?') + ', what arrived is of ' + (times[1] || '?'));
  return undefined;
};

let phones = 0;
const phone = async (kept) => {
  const app = initializeApp({ projectId: PROJECT, apiKey: 'none' }, 'phone-' + (++phones));
  const db = F.initializeFirestore(app, { localCache: F.memoryLocalCache({ garbageCollector: kept ? F.memoryLruGarbageCollector() : F.memoryEagerGarbageCollector() }) });
  F.connectFirestoreEmulator(db, '127.0.0.1', PORT);
  return { app, db };
};
const listenDoc = (db, path) => {
  const heard = [];
  const stop = F.onSnapshot(F.doc(db, path), (s) => heard.push(s.exists() ? JSON.stringify(s.data()) : 'not there'), (e) => heard.push('error ' + e.code));
  return { heard, stop };
};
const listenList = (db, path) => {
  const heard = [];
  const stop = F.onSnapshot(F.query(F.collection(db, path), F.where('time', '>=', 0)), (s) => heard.push(s.docs.map((d) => d.id).join(' + ') || 'nothing in it'), (e) => heard.push('error ' + e.code));
  return { heard, stop };
};
const target = async () => (await nextAsk((q) => q.addTarget)).addTarget.targetId;

let pass = 0, fail = 0;
const rows = [];
const row = (id, title, first, after, lost, expectLost, note) => {
  const as = lost === expectLost ? '' : '   <-- NOT what this file says the client does';
  if (lost === expectLost) pass++; else fail++;
  rows.push({ id, title, first, after, lost, as, note, sent: sent.slice(), dropped: dropped.slice() });
  sent.length = 0; dropped.length = 0;
};
const OFF = JSON.stringify({ rollout: { homeAnswer: 'off' } });
const hasOff = (heard) => heard.some((h) => h.indexOf('"homeAnswer":"off"') >= 0);

/* a, then d and e on the same phone: one document that is not there. told: the stand-in says "not there" in words
   (as the emulator did in run 9), or says nothing about it (an empty answer, which the client's own comment expects). */
async function absent(id, told, kept, wrong, expect, alone) {
  const { app, db } = await phone(kept);
  try {
    const l = listenDoc(db, 'config/app'), t = await target();
    on(t); if (told) notThere(t, 'config/app', 1000); current(t, 1000); upTo(1000);
    await sleep(W); const first = l.heard.slice();
    if (wrong) { upTo(5400); doc(t, 'config/app', SWITCH('off'), 5000); upTo(9000); }
    else { doc(t, 'config/app', SWITCH('off'), 5000); upTo(5400); upTo(9000); }
    await sleep(W); const after = l.heard.slice(first.length);
    row(id, 'one document that is not there' + (told ? '' : ' (told nothing about it)') + (kept ? '' : ', a phone that keeps no copy') + '; ' + (wrong ? '"up to T" first, then the older write' : 'the order put right: the write, then "up to T"'),
      first, after, !hasOff(after), expect !== undefined ? expect : (kept ? wrong : false));
    if (alone || !(wrong && kept && told)) return;
    /* d: her listener off and on again. The stand-in is kinder than a database would be: it sends the document whole. */
    l.stop(); const gone = await nextAsk((q) => q.removeTarget !== undefined);
    off(gone.removeTarget);   // the database answers a listener taken off; until it has, the client reads nothing for that number
    const l2 = listenDoc(db, 'config/app'), t2 = await target();
    on(t2); doc(t2, 'config/app', SWITCH('off'), 5000); current(t2, 12000); upTo(12000);
    await sleep(W);
    row('d', 'then her listener is taken off and put on again, and the document is sent again whole', [], l2.heard.slice(), !hasOff(l2.heard), true);
    /* e: a second write of the same, newer than what the client holds. */
    const n = l2.heard.length;
    doc(t2, 'config/app', SWITCH('off', { again: int(1) }), 15000, 5000, 'a second write of the same'); upTo(16000);
    await sleep(W);
    row('e', 'then a second write of the same', [], l2.heard.slice(n), !hasOff(l2.heard.slice(n)), false);
  } finally { await deleteApp(app).catch(() => {}); }
}
async function list(id, seeded) {
  const { app, db } = await phone(true);
  try {
    const l = listenList(db, 'households/h1/events'), t = await target();
    on(t); if (seeded) doc(t, 'households/h1/events/seed', { type: str('diaper'), time: int(1) }, 500); current(t, 1000); upTo(1000);
    await sleep(W); const first = l.heard.slice();
    upTo(5400); doc(t, 'households/h1/events/fam', { type: str('feed'), time: int(2) }, 5000); upTo(9000);
    await sleep(W); const after = l.heard.slice(first.length);
    row(id, 'a list with ' + (seeded ? 'an entry' : 'nothing') + ' in it; "up to T" first, then the older entry', first, after, !after.some((h) => /fam/.test(h)), false);
  } finally { await deleteApp(app).catch(() => {}); }
}
async function there() {
  const { app, db } = await phone(true);
  try {
    const l = listenDoc(db, 'config/app'), t = await target();
    on(t); doc(t, 'config/app', SWITCH('all'), 800); current(t, 1000); upTo(1000);
    await sleep(W); const first = l.heard.slice();
    upTo(5400); doc(t, 'config/app', SWITCH('off'), 5000, 800); upTo(9000);
    await sleep(W); const after = l.heard.slice(first.length);
    row('c', 'one document that is there; "up to T" first, then the older write', first, after, !hasOff(after), false);
  } finally { await deleteApp(app).catch(() => {}); }
}

(async () => {
  PORT = await new Promise((res, rej) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? rej(e) : res(p))));
  try { server.start(); } catch (e) {}
  await absent('a', true, true, true);
  await absent('a2', false, true, true);
  await absent("a'", true, true, false);
  await list('b', true);
  await list('b2', false);
  await there();
  await absent('a-eager', true, false, true);
  /* --self-test: the hand of a, expected to arrive. The one row this adds must be the one reported, and no other. */
  let caught = true;
  if (SELF) { const p0 = pass, f0 = fail; await absent('a', true, true, true, false, true); caught = fail === f0 + 1 && pass === p0; pass = p0; fail = f0; rows.pop(); }
  console.log = realLog;
  console.log('The order of a listen stream, held by hand. Client: firebase ' + SDK_VERSION + ' (node build). Times are the database\'s, in ms.\n');
  rows.forEach((r) => {
    console.log((r.id + '        ').slice(0, 8) + r.title);
    if (SAY) r.sent.forEach((s, i) => console.log('        ' + (i + 1) + '. ' + s));
    if (r.first.length) console.log('        her listener heard first: ' + r.first.join(' | '));
    console.log('        and after: ' + (r.after.length ? r.after.join(' | ') : 'nothing'));
    r.dropped.forEach((d) => console.log('        the client said ' + d));
    console.log('        => ' + (r.lost ? 'LOST' : 'ARRIVES') + r.as);
  });
  console.log('\n' + pass + ' as written above, ' + fail + ' not');
  if (SELF) console.log('self-test: an answer expected the wrong way round ' + (caught ? 'is reported, and only that one' : 'was NOT reported as the one wrong row'));
  const red = fail > 0 || !caught;
  console.log('LISTEN-ORDER-BY-HAND: ' + (red ? 'FAIL' : 'PASS'));
  server.forceShutdown();
  process.exit(red ? 1 : 0);
})().catch((e) => { console.log = realLog; console.error(e); try { server.forceShutdown(); } catch (x) {} process.exit(1); });
