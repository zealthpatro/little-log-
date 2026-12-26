/* A record written by hand in a test, held against one the app itself saved in the same run.
 *
 * A test that writes a record the app never makes grades nothing: it stays green while real records fail. So a
 * fixture is either made from a saved record (like) or compared with one (differences), and any field too many,
 * too few or of another kind is named. `saved` has to come from the app's own screen, read back from the emulator.
 *
 *   const { plain, like, differences } = require('./helpers/app-record');
 *   const saved = plain((await (await fetch(DOCS + path, { headers })).json()).fields);
 *   const mia = like(saved, { ownerUid: 'mia', data: { createdAt: 2 } });        // throws on a field the app didn't save
 *   ok('Mia\'s record is one the app writes', !differences(mia, saved).length, differences(mia, saved));
 *
 * A field the app adds later (a birth, say) is named by the caller: { adds: ['data.birthAt'] }. It is looked at one
 * level deep: the record's own fields and those of `data`. What stands inside a list is the caller's to get right.
 *
 *   node test/helpers/app-record.js --self-test     (tools/gates.js: app-record)
 */
'use strict';
const isMap = (x) => !!x && typeof x === 'object' && !Array.isArray(x) && !(x instanceof Date);
const kind = (x) => x === null || x === undefined ? 'nothing' : Array.isArray(x) ? 'list' : x instanceof Date ? 'time' : isMap(x) ? 'map' : typeof x;

/* The fields of an emulator's REST answer as plain values. */
const plain = (fields) => Object.fromEntries(Object.entries(fields || {}).map(([k, v]) => [k, value(v)]));
const value = (v) => 'nullValue' in v ? null : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? Number(v.doubleValue)
  : 'timestampValue' in v ? new Date(v.timestampValue) : 'arrayValue' in v ? (v.arrayValue.values || []).map(value) : 'mapValue' in v ? plain(v.mapValue.fields) : Object.values(v)[0];

/* Every field with its place: ownerUid, data, data.stage ... */
const fieldsOf = (r) => new Map(Object.entries(r).flatMap(([k, x]) => [[k, x], ...(k === 'data' && isMap(x) ? Object.entries(x).map(([j, y]) => ['data.' + j, y]) : [])]));
const needSaved = (saved) => { if (!isMap(saved) || !isMap(saved.data) || !Object.keys(saved.data).length) throw new Error('app-record: there is no saved record to compare with'); };

const differences = (made, saved, { adds = [] } = {}) => {
  needSaved(saved); if (!isMap(made)) throw new Error('app-record: no record to look at');
  const m = fieldsOf(made), s = fieldsOf(saved), out = [];
  for (const [k, x] of m) {
    if (!s.has(k)) { if (!adds.includes(k)) out.push(k + ': the app does not save this'); continue; }
    const a = kind(x), b = kind(s.get(k)); // null is what the app saves where nothing has been entered yet
    if (a !== b && a !== 'nothing' && b !== 'nothing') out.push(`${k}: ${a} here, ${b} in the app's own`);
  }
  for (const k of s.keys()) if (!m.has(k)) out.push(k + ': the app saves this, it is missing here');
  return out;
};

/* The saved record with some values changed. */
const like = (saved, changes = {}, { adds = [] } = {}) => {
  needSaved(saved);
  const { data = {}, ...rest } = changes, made = { ...structuredClone(saved), ...rest, data: { ...structuredClone(saved.data), ...data } };
  const wrong = differences(made, saved, { adds });
  if (wrong.length) throw new Error('app-record: not a record the app makes: ' + wrong.join('; '));
  return made;
};

module.exports = { plain, like, differences };

if (require.main === module) {
  let bad = 0;
  const ok = (n, c, x) => { if (!c) bad++; console.log((c ? '  ok   ' : '  FAIL ') + n + (c || x === undefined ? '' : '  ' + JSON.stringify(x))); };
  const throws = (fn) => { try { fn(); return ''; } catch (e) { return e.message; } };
  const saved = plain({ ownerUid: { stringValue: 'pat' }, sharedWith: { arrayValue: {} }, updatedAt: { timestampValue: '2026-12-25T00:00:00Z' },
    data: { mapValue: { fields: { stage: { stringValue: 'expecting' }, dueDate: { integerValue: '5' }, bornBabyId: { nullValue: null }, appts: { arrayValue: { values: [{ mapValue: { fields: { title: { stringValue: 'Scan' } } } }] } }, createdAt: { doubleValue: 1.5 } } } } });
  const but = (change) => { const r = structuredClone(saved); change(r); return r; }, one = (r, text, o) => { const d = differences(r, saved, o); return d.length === 1 && d[0] === text; };
  ok('an answer of the emulator is read as plain values', saved.data.dueDate === 5 && saved.data.createdAt === 1.5 && saved.data.bornBabyId === null && saved.data.appts[0].title === 'Scan' && saved.updatedAt instanceof Date && saved.sharedWith.length === 0, saved);
  ok('the same record: nothing to say', !differences(but(() => {}), saved).length);
  ok('other values in the same fields: nothing to say', !differences(but((r) => { r.data.dueDate = 9; r.data.bornBabyId = 'b1'; r.ownerUid = 'mia'; }), saved).length);
  ok('an id written by hand into data is named', one(but((r) => { r.data.id = 'p1'; }), 'data.id: the app does not save this'));
  ok('an ownerUid in data is named', one(but((r) => { r.data.ownerUid = 'pat'; }), 'data.ownerUid: the app does not save this'));
  ok('a field too many beside data is named', one(but((r) => { r.name = 'x'; }), 'name: the app does not save this'));
  ok('a field left out is named', one(but((r) => { delete r.data.createdAt; }), 'data.createdAt: the app saves this, it is missing here'));
  ok('a text where the app saves a number is named', one(but((r) => { r.data.dueDate = '5'; }), "data.dueDate: string here, number in the app's own"));
  ok('a field the caller names is let through, and only that one', !differences(but((r) => { r.data.birthAt = 3; }), saved, { adds: ['data.birthAt'] }).length && one(but((r) => { r.data.birthAt = 3; r.data.id = 'p1'; }), 'data.id: the app does not save this', { adds: ['data.birthAt'] }));
  ok('nothing saved to compare with is an error, never a pass', [null, {}, { data: {} }].every((none) => /no saved record/.test(throws(() => differences({ data: {} }, none))) && /no saved record/.test(throws(() => like(none)))));
  const mia = like(saved, { ownerUid: 'mia', data: { createdAt: 2 } });
  ok('like: the changes and all the rest, the saved one untouched', mia.ownerUid === 'mia' && mia.data.createdAt === 2 && mia.data.stage === 'expecting' && saved.ownerUid === 'pat' && saved.data.createdAt === 1.5 && mia.data.appts !== saved.data.appts, mia);
  ok('like: an id in data throws and says so', /data\.id: the app does not save this/.test(throws(() => like(saved, { data: { id: 'p1' } }))));
  console.log('APP-RECORD: ' + (bad ? 'FAIL' : 'PASS')); process.exit(bad ? 1 : 0);
}
