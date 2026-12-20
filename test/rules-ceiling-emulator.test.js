#!/usr/bin/env node
/* Rules ceiling: how much room every legitimate household write has under Firestore's limit of 1000
 * evaluated expressions per rules decision, measured on the real Firestore emulator with this tree's rules.
 *
 * WHY. A rules decision that needs more than 1000 expressions is refused, whatever the data. On 17-18 Dec
 * 2026 every write the app sends to a household (plus the per-family invite and the household create) was
 * measured: the joins by invite link had the least room, under the 2x bar, and nothing in the repo would
 * have noticed a rules edit that took the rest. Family size moves no number (2 members to 2000, a document
 * near the 1 MiB limit): only the rules do. So this pins today's room per path and fails a change that eats it.
 *
 * HOW (headroom K). A scratch copy of the rules gets K always-true filler terms in front of the one rule
 * that decides the write, on the same line, so line numbers hold. K is the largest number of filler terms
 * with which the real write still passes. A filler-only rule passes at 167 terms and is refused at 168, so
 * one term is about 6 expressions: used ~= 1001 - 6K of 1000, margin = 1000 / used. Each write is the one
 * the app sends (its field mask, server-timestamp transforms and whole batch), on the largest plausible
 * family: 30 members, 4 owners, 60 tombstones, 25 pending invites, 50 link rows, 6 babies, a 450 KB blob.
 * K is measured exactly every run: from the pin, out to the edge (passes at K, refused at K + 1).
 *
 * ASSERTIONS (each has its own mutant in --self-test)
 *   A1 calibration: the filler-only rule passes at 167 terms and is refused at 168. An emulator or
 *      firebase-tools upgrade that counts differently would make every number below mean something else.
 *   A2 every legitimate write passes on the rules as they are, with no filler.
 *   A3 the measurement is sound: one term past K the write is refused by the ceiling itself, never for
 *      another reason, and no write passes with more filler than the filler-only rule holds.
 *   A4 RATCHET: no path's K is more than RATCHET_SLACK (3) terms below its pin.
 *   A5 HARD FLOOR: no path's margin is under HARD_FLOOR (1.5x, K >= 56), whatever the pins say.
 *   A6 the removed member's writes stay refused.
 *   A7 family size moves nothing: join-link and cg-persist-all have the same K on a 2-member family, on
 *      the largest plausible one and on a 2000-member one.
 *   A8 RAISE THE PIN: no path's K is more than RATCHET_SLACK terms ABOVE its pin. A change that gains room
 *      locks it in, or the room drains back to the old pin - 3 later with nothing red.
 *   A9 the per-commit note is measured every run: a claim or pointer anchor that no longer matches, or an
 *      edge there that is not the ceiling, is red, never a silent fall back to old numbers.
 *   A10 the PINS keys are exactly the scenario ids: no pin outlives its path, no path runs unpinned.
 *       A pin that is not a whole number is a placeholder: the path is measured and A10 stays red, naming the K to write in.
 *
 * PER WRITE, NOT PER COMMIT. The emulator gives each write of a commit its own 1000. Firebase documents the
 * limit per request; if production counts a whole commit as one, a link join's batch also pays for the link
 * claim and the user pointer beside it: about 1.73x, whatever else the joiner holds (before the join doors
 * were reordered on 19 Dec 2026: 1.42x with nothing held, 1.18x at worst). That cannot be proven locally.
 * Every run prints it, from the claim and pointer rules measured the same way (A9).
 *
 * A pin is today's K. A rise of 1-3 terms prints a tighten line; past the slack it is red (A8): raise the
 * pin in the change that made the room. A fall of 1-3 terms prints an eroded line; past the slack it is red
 * (A4): make the rules cheaper, or, if the cost is wanted, lower the pin in that same change and say why in
 * its commit. The floor holds whatever the pins say.
 *
 *   node test/rules-ceiling-emulator.test.js               the gate (RULES-CEILING: PASS / FAIL)
 *   node test/rules-ceiling-emulator.test.js --self-test   each mutant must turn its own assertion red
 *   RULES_FILE=<a staged copy> node test/...               grade another rules file (red by hand)
 *
 * Ports: FS_PORT and WS_PORT when tools/gates.js hands them over, else two free ones in 20000-32000.
 * Needs java and the Firestore emulator jar firebase-tools caches (FIREBASE_EMULATORS_PATH, else
 * ~/.cache/firebase/emulators): the version test/node_modules' firebase-tools pins, as CI runs it.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const RULES = fs.readFileSync(RULES_FILE, 'utf8');
const SELF_TEST = process.argv.includes('--self-test');
const PROJECT = 'demo-cubby-rules-ceiling';

/* ------------------------------------------------------------------ the numbers */
const LIMIT = 1000;
const CAL_K0 = 167;         // a rule of filler alone passes at 167 terms and is refused at 168 (A1)
const TERM_COST = 6;        // so one filler term is about 6 expressions (1000/168 < cost <= 1000/167)
const CAP = CAL_K0 + 1;     // no real write can pass with this many filler terms in front of it (A3)
const RATCHET_SLACK = 3;    // A4: red when K < pin - 3, A8 when K > pin + 3 (one term is ~6 expressions; 3 is ~18)
/* A5. 1.5x is K >= 56. It was 1.4x until the join doors were reordered (19 Dec 2026, founder-approved), when
   the worst path was a link join by someone also holding both email invites, at K 55 (1.49-1.50x). After it
   the worst is K 93 (2.26x), so 1.5x is clear by 37 terms. */
const HARD_FLOOR = 1.5;
const TARGET = 2;           // the bar the rules are meant to clear: printed every run, not gated yet
const usedOf = (k) => LIMIT + 1 - TERM_COST * k;
const marginOf = (k) => LIMIT / usedOf(k);
const kFor = (m) => { let k = 0; while (marginOf(k) < m) k++; return k; };
const FLOOR_K = kFor(HARD_FLOOR);   // 56
const TARGET_K = kFor(TARGET);      // 84

/* Each path's K on the rules after the join doors were reordered (19 Dec 2026, cheap questions first, shared ones
   asked once). Before it (main 81a46c0b, 18 Dec) the link joins were 55-79, the email joins 78-99, the rest within
   one term of today. Now every join is 93-97, whatever else the joiner holds. */
const PINS = {
  'join-link-both-invites': 97, 'join-link-family-invite': 97, 'join-link-legacy-here': 97,
  'join-link-legacy-elsewhere': 97, 'join-family-legacy-elsewhere': 93, 'join-link': 97,
  'join-family-invite': 96, 'join-family-coowner': 96, 'join-legacy-invite': 96, 'join-family-and-legacy': 96,
  /* PLACEHOLDER, not a measurement: the estimate is about K 90. The first emulator run prints the measured K in
     its A10 line; put that number here. Until then this path is red on purpose (A10), never silently green. */
  'join-family-raised-both': 'MEASURE_ME',
  'cg-last-out': 127, 'cg-profile': 134, 'cg-firstrun': 134, 'cg-bear': 134, 'owner-last-out': 133,
  'cg-persist-all': 136, 'cg-persist-one': 136, 'cg-leave': 138, 'owner-strip-legacy': 148, 'owner-invite-family': 147,
  'owner-persist-all': 150, 'owner-persist-one': 150, 'coowner-persist-all': 150, 'owner-profile': 150,
  'owner-email-migrate': 150, 'owner-mint-link': 150, 'owner-link-sentto': 150, 'owner-cancel-link': 150,
  'owner-tidy-links': 150, 'owner-invite-row': 150, 'owner-invite-perfamily': 150, 'owner-cancel-invite': 150,
  'owner-remove-member': 150, 'owner-restore-rows': 150, 'owner-leave-heir': 150, 'household-create': 154,
};
const SIZE_PATHS = ['join-link', 'cg-persist-all'];

/* ------------------------------------------------------------------ the emulator */
const PORT_HOSTS = [undefined, '0.0.0.0', '127.0.0.1', '::1'];
function portFreeOn(port, host) {
  return new Promise((res) => {
    const s = net.createServer();
    s.once('error', (e) => res(e.code === 'EAFNOSUPPORT' || e.code === 'EADDRNOTAVAIL'));
    s.listen(host === undefined ? { port } : { port, host }, () => s.close(() => res(true)));
  });
}
async function portIsFree(p) { for (const h of PORT_HOSTS) if (!(await portFreeOn(p, h))) return false; return true; }
async function pickPorts() {
  const given = [Number(process.env.FS_PORT), Number(process.env.WS_PORT)];
  if (given[0] && given[1]) return given;
  const out = [];
  let p = 20000 + Math.floor(Math.random() * 12001);
  for (let i = 0; i <= 12000 && out.length < 2; i++, p = p >= 32000 ? 20000 : p + 1) if (await portIsFree(p)) out.push(p);
  if (out.length < 2) throw new Error('no two free ports in 20000-32000');
  return out;
}
/* The Firestore emulator version test/node_modules' firebase-tools pins (what CI's setup:emulators fetches). */
function pinnedEmulatorVersion() {
  try {
    const src = fs.readFileSync(path.join(ROOT, 'test', 'node_modules', 'firebase-tools', 'lib', 'emulator', 'downloadableEmulators.js'), 'utf8');
    const m = src.match(/firestore:\s*\{\s*version:\s*"([\d.]+)"/);
    return m ? m[1] : null;
  } catch (e) { return null; }
}
/* FIRESTORE_EMULATOR_JAR if set. Else, in firebase-tools' cache (FIREBASE_EMULATORS_PATH, read as firebase-tools
   reads it, else ~/.cache/firebase/emulators), the pinned version, so the Mac counts with CI's engine. Only
   when that one is not cached: the highest there, said out loud (A1 still checks it counts the same). */
function emulatorJar() {
  if (process.env.FIRESTORE_EMULATOR_JAR) return { jar: process.env.FIRESTORE_EMULATOR_JAR, why: 'FIRESTORE_EMULATOR_JAR' };
  const dir = process.env.FIREBASE_EMULATORS_PATH || path.join(os.homedir(), '.cache', 'firebase', 'emulators');
  const pinned = pinnedEmulatorVersion();
  const want = pinned && path.join(dir, 'cloud-firestore-emulator-v' + pinned + '.jar');
  if (want && fs.existsSync(want)) return { jar: want, why: 'the version firebase-tools pins' };
  let jars = [];
  try { jars = fs.readdirSync(dir).filter((n) => /^cloud-firestore-emulator-v[\d.]+\.jar$/.test(n)); } catch (e) {}
  const ver = (n) => n.match(/v([\d.]+)\.jar$/)[1].split('.').map(Number);
  jars.sort((a, c) => { const x = ver(a), y = ver(c); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; });
  return { dir, jar: jars.length ? path.join(dir, jars[jars.length - 1]) : null,
    why: pinned ? 'NOT ' + pinned + ', the version firebase-tools pins, which is not in ' + dir + ': the highest there' : 'the highest in ' + dir + ' (no firebase-tools in test/node_modules says which it pins)' };
}
const EMU = { proc: null, dir: null, base: '', gone: false, jar: '' };
async function startEmulator() {
  const found = emulatorJar(), jar = found.jar;
  if (!jar || !fs.existsSync(jar)) throw new Error('no Firestore emulator jar' + (found.dir ? ' in ' + found.dir : ' at ' + jar) + ' (test/node_modules/.bin/firebase setup:emulators:firestore fetches it), or set FIRESTORE_EMULATOR_JAR');
  const [port, ws] = await pickPorts();
  EMU.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-ceiling-emu-'));
  const rules = path.join(EMU.dir, 'firestore.rules');
  fs.writeFileSync(rules, RULES);
  const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
  let said = '';
  const keep = (d) => { said = (said + d).slice(-4000); };
  EMU.proc = spawn(java, ['-jar', jar, '--host=127.0.0.1', '--port=' + port, '--websocket_port=' + ws, '--rules=' + rules], { cwd: EMU.dir, stdio: ['ignore', 'pipe', 'pipe'] });
  EMU.proc.stdout.on('data', keep);
  EMU.proc.stderr.on('data', keep);
  EMU.proc.on('exit', () => { EMU.gone = true; });
  EMU.proc.on('error', (e) => { EMU.gone = true; said += 'could not start ' + java + ': ' + e.message; });
  process.on('exit', () => { try { if (EMU.proc) EMU.proc.kill('SIGKILL'); } catch (e) {} });
  EMU.base = 'http://127.0.0.1:' + port;
  const stop = Date.now() + 60000;
  for (;;) {
    if (EMU.gone) throw new Error('the Firestore emulator exited: ' + said.slice(-300));
    try { const r = await fetch(EMU.base + '/'); if (r.ok) break; } catch (e) {}
    if (Date.now() > stop) throw new Error('the Firestore emulator never answered on ' + port + ': ' + said.slice(-300));
    await new Promise((r) => setTimeout(r, 250));
  }
  EMU.jar = path.basename(jar);
  console.log('firestore emulator: ' + EMU.jar + ' (' + found.why + ') on 127.0.0.1:' + port + ', project ' + PROJECT);
}
async function stopEmulator() {
  if (EMU.proc) {
    const p = EMU.proc; EMU.proc = null;
    await new Promise((res) => {
      if (EMU.gone || p.exitCode !== null) return res();
      p.once('exit', () => res());
      try { p.kill('SIGTERM'); } catch (e) { res(); }
      setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {} res(); }, 5000);
    });
  }
  if (EMU.dir && path.dirname(EMU.dir) === path.resolve(os.tmpdir()) && /^cubby-ceiling-emu-/.test(path.basename(EMU.dir))) { try { fs.rmSync(EMU.dir, { recursive: true, force: true }); } catch (e) {} }
  EMU.dir = null;
}

/* ------------------------------------------------------------------ REST, as the SDK sends it */
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tokenFor(uid, email) {
  const now = Math.floor(Date.now() / 1000);
  return b64u({ alg: 'none', kid: 'fakekid', typ: 'JWT' }) + '.' + b64u({ iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT,
    iat: now, exp: now + 3600, auth_time: now, sub: uid, user_id: uid, email, email_verified: true,
    firebase: { sign_in_provider: 'google.com', identities: {} } }) + '.';
}
function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: v.length ? { values: v.map(toValue) } : {} };
  switch (typeof v) {
    case 'boolean': return { booleanValue: v };
    case 'number': return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    case 'string': return { stringValue: v };
    case 'object': return { mapValue: { fields: toFields(v) } };
  }
  throw new Error('toValue: ' + typeof v);
}
function toFields(o) { const f = {}; Object.keys(o).forEach((k) => { f[k] = toValue(o[k]); }); return f; }
const seg = (s) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s) ? s : '`' + String(s).replace(/\\/g, '\\\\').replace(/`/g, '\\`') + '`');
const fp = (parts) => parts.map(seg).join('.');
const docName = (rel) => 'projects/' + PROJECT + '/databases/(default)/documents/' + rel;
/* update(): deleted paths sit in the mask with no value; server timestamps are transforms, not in the
   mask; a timestamp inside a map keeps the map's path in the mask and adds a transform at its own path. */
const DELETE = { del: true }, SERVER_TS = { ts: true };
function stripTs(v, parts, transforms) {
  if (v === SERVER_TS) { transforms.push({ fieldPath: fp(parts), setToServerValue: 'REQUEST_TIME' }); return undefined; }
  if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
    const o = {};
    Object.keys(v).forEach((k) => { const x = stripTs(v[k], parts.concat(k), transforms); if (x !== undefined) o[k] = x; });
    return o;
  }
  return v;
}
function sdkUpdate(rel, paths) {
  const fields = {}, mask = [], transforms = [];
  for (const [parts, val0] of paths) {
    if (val0 === SERVER_TS) { transforms.push({ fieldPath: fp(parts), setToServerValue: 'REQUEST_TIME' }); continue; }
    mask.push(fp(parts));
    if (val0 === DELETE) continue;
    const val = stripTs(val0, parts, transforms);
    let node = fields;
    for (let i = 0; i < parts.length - 1; i++) { node[parts[i]] = node[parts[i]] || { mapValue: { fields: {} } }; node = node[parts[i]].mapValue.fields; }
    node[parts[parts.length - 1]] = toValue(val);
  }
  const w = { update: { name: docName(rel), fields }, updateMask: { fieldPaths: mask }, currentDocument: { exists: true } };
  if (transforms.length) w.updateTransforms = transforms;
  return w;
}
function sdkSetMerge(rel, data) {
  const mask = [];
  const walk = (o, pre) => Object.keys(o).forEach((k) => {
    const v = o[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && Object.keys(v).length) walk(v, pre.concat(k));
    else mask.push(fp(pre.concat(k)));
  });
  walk(data, []);
  return { update: { name: docName(rel), fields: toFields(data) }, updateMask: { fieldPaths: mask } };
}
function sdkSet(rel, data) {
  const t = [], d = stripTs(data, [], t);
  const w = { update: { name: docName(rel), fields: toFields(d) } };
  if (t.length) w.updateTransforms = t;
  return w;
}
const sdkDelete = (rel) => ({ delete: docName(rel) });

const commitUrl = () => EMU.base + '/v1/projects/' + PROJECT + '/databases/(default)/documents:commit';
async function commit(user, writes) {
  const headers = { 'content-type': 'application/json' };
  headers.authorization = 'Bearer ' + (user === 'admin' ? 'owner' : tokenFor(user.uid, user.email));
  const r = await fetch(commitUrl(), { method: 'POST', headers, body: JSON.stringify({ writes }) });
  return { ok: r.ok, status: r.status, text: r.ok ? '' : await r.text() };
}
async function adminSet(rel, data) {
  const r = await commit('admin', [sdkSet(rel, data)]);
  if (!r.ok) throw new Error('seeding ' + rel + ': ' + r.status + ' ' + r.text.slice(0, 200));
}
async function clearDb() {
  const r = await fetch(EMU.base + '/emulator/v1/projects/' + PROJECT + '/databases/(default)/documents', { method: 'DELETE' });
  if (!r.ok) throw new Error('could not empty the emulator: ' + r.status);
}
let lastRules = null;
async function putRules(content) {
  if (content === lastRules) return;
  const r = await fetch(EMU.base + '/emulator/v1/projects/' + PROJECT + ':securityRules', { method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) });
  if (!r.ok) { lastRules = null; throw new Error('the emulator refused a rules file: ' + r.status + ' ' + (await r.text()).slice(0, 300)); }
  lastRules = content;
}

/* ------------------------------------------------------------------ households */
const HID = 'hh-ceiling';
const H = 'households/' + HID;
const RELS = ['Mama Bear', 'Papa Bear', 'Grandma', 'Grandpa', 'Nana', 'Pops', 'Aunt', 'Uncle', 'Nanny', 'Babysitter', 'Daycare', 'Big sister', 'Godmother', 'Step-grandma'];
const alnum = (n, seed) => { const A = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'; let s = '', x = seed * 2654435761 >>> 0; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) >>> 0; s += A[x % A.length]; } return s; };
const rowId = (i) => 'r_' + alnum(16, i + 1);
const NOW = Date.now();
const SHAPES = {
  // The smallest family: one owner, one caregiver, nothing else.
  small: { members: 2, owners: 1, former: 0, pendingInvites: 0, pendingLinks: 0, babies: 1, blobKB: 8 },
  /* The largest PLAUSIBLE family. Nothing caps any of these in code or rules ("Unlimited family and
     caregivers, free forever"), so each is a stated realistic upper bound: both parents and two co-owner
     grandparents, about 25 more relatives and carers, three years of nanny and daycare turnover (tombstones
     are never pruned), expired link rows that stay until cancelled, twins plus four siblings, den lists. */
  plausibleMax: { members: 30, owners: 4, former: 60, pendingInvites: 25, pendingLinks: 50, babies: 6, blobKB: 450 },
  // Far past plausible, the blob shrunk to stay under 1 MiB: the members map is what is under test.
  huge: { members: 2000, owners: 4, former: 60, pendingInvites: 25, pendingLinks: 50, babies: 6, blobKB: 20 },
};
function memberIds(s) {
  const ids = ['u-own'];
  for (let i = 1; i < s.owners; i++) ids.push('u-coown' + i);
  for (let i = 0; ids.length < s.members; i++) ids.push('u-cg' + i);
  return ids;
}
function blob(s) {
  // Shaped like appBlobFromState(): its 14 keys, grown to the shape's size through the den lists.
  const babies = [];
  for (let b = 0; b < s.babies; b++) babies.push({ id: 'b' + b, name: 'Baby ' + b, dob: '2025-0' + ((b % 9) + 1) + '-1' + b, sex: b % 2 ? 'girl' : 'boy', color: '#a3c4bc', twinOf: b === 1 ? 'b0' : null, photo: null, birthWeight: 3.2, birthLength: 50 });
  const milestones = [], meds = [], illnesses = [], photos = [], vaccines = {};
  babies.forEach((bb, bi) => {
    for (let i = 0; i < 40; i++) milestones.push({ id: 'm' + bi + '_' + i, babyId: bb.id, key: 'ms' + i, at: NOW - i * 86400000, note: 'First ' + i });
    vaccines[bb.id] = {}; for (let i = 0; i < 30; i++) vaccines[bb.id]['v' + i] = { at: NOW - i * 864e5, by: 'u-own', note: '' };
  });
  for (let i = 0; i < 12; i++) meds.push({ id: 'med' + i, name: 'Medicine ' + i, dose: '2.5 ml', every: 6, babyId: 'b' + (i % Math.max(1, s.babies)), active: i < 3 });
  for (let i = 0; i < 20; i++) illnesses.push({ id: 'ill' + i, babyId: 'b0', start: NOW - i * 7 * 864e5, notes: 'Fever and a cough', temps: [38.1, 38.4, 37.9] });
  for (let i = 0; i < 60; i++) photos.push({ id: 'p' + i, babyId: 'b0', at: NOW - i * 864e5, caption: 'A day ' + i });
  const den = { chores: [], shopping: [], meals: [], staff: [], expenses: [], weights: [] };
  const target = s.blobKB * 1024;
  const base = JSON.stringify({ babies, milestones, meds, vaccines, illnesses, photos }).length;
  for (let i = 0; base + JSON.stringify(den).length < target; i++) {
    den.shopping.push({ id: 's' + i, text: 'Nappies size 3 and wipes, the sensitive ones ' + i, done: i % 3 === 0, by: 'u-cg' + (i % 5) });
    den.expenses.push({ id: 'x' + i, amount: 12.5 + i, what: 'Formula ' + i, at: NOW - i * 864e5, by: 'u-own' });
  }
  return { babies, settings: { units: 'metric', feedUnit: 'ml', firstDay: 1 }, milestones, meds, vaccines, illnesses, photos,
    handoff: { text: 'Bo had a big nap, next feed at 3', by: 'u-own', at: NOW }, den, consents: [], guardians: null,
    timers: { nap: { start: NOW - 1200000, by: 'u-cg0' } }, journey: { titles: {}, dismissed: [] }, lossHolding: null };
}
function household(s) {
  const ids = memberIds(s), members = {}, memberInfo = {};
  ids.forEach((u, i) => {
    const role = i < s.owners ? 'owner' : 'caregiver';
    members[u] = role;
    memberInfo[u] = { name: 'Person ' + i, photoURL: 'https://lh3.googleusercontent.com/a/ACg8ocJ' + alnum(60, i), role, relationship: RELS[i % RELS.length],
      joinedAt: new Date(NOW - i * 864e5), setupDone: true, avatar: { art: 'cub-' + (i % 12), fur: '#c69c6d', acc: 'none', auto: true } };
    if (s.legacyEmails) memberInfo[u].email = u.slice(2) + '@example.com';
  });
  const formerMemberInfo = {};
  for (let i = 0; i < s.former; i++) formerMemberInfo['u-former' + i] = { name: 'Former ' + i, relationship: RELS[(i + 8) % RELS.length], avatar: null };
  formerMemberInfo['u-mia'] = { name: 'Mia', relationship: 'Nanny', avatar: null };
  const pendingInvites = {};
  for (let i = 0; i < s.pendingInvites; i++) pendingInvites['invitee' + i + '@example.com'] = { name: 'Invitee ' + i, relationship: RELS[i % RELS.length], role: 'caregiver', at: NOW - i * 36e5, perFamily: true };
  const pendingLinks = {};
  for (let i = 0; i < s.pendingLinks; i++) pendingLinks[rowId(i)] = { at: NOW - i * 864e5, expiresAt: NOW - i * 864e5 + 24 * 36e5, sentTo: i % 2 ? 'someone' + i + '@example.com' : '' };
  return { ownerId: 'u-own', members, memberInfo, formerMemberInfo, pendingInvites, pendingLinks, app: blob(s),
    createdAt: new Date(NOW - 400 * 864e5), updatedAt: new Date(NOW), joinToken: 'OldSpentToken' + alnum(9, 7),
    pro: { active: false, plan: null, source: 'paddle' } };
}

/* ------------------------------------------------------------------ the writes the app sends */
const U = (uid, email) => ({ uid, email });
const OWNER = U('u-own', 'own@example.com');
const COOWNER = U('u-coown1', 'coown1@example.com');
const CG = U('u-cg0', 'cg0@example.com');
const NEW = U('u-new', 'new@example.com');
const REMOVED = U('u-mia', 'mia@example.com');
const TOKEN = 'JoinTok' + alnum(15, 99);   // 22 characters, like newInviteToken()
const NEWROW = 'r_' + alnum(16, 4242);
const future = () => new Date(Date.now() + 20 * 36e5);
const memberInfoNew = (role) => ({ name: 'New Person', photoURL: '', role, relationship: 'Grandma', joinedAt: SERVER_TS });
const APP_KEYS = ['babies', 'settings', 'milestones', 'meds', 'vaccines', 'illnesses', 'photos', 'handoff', 'den', 'consents', 'guardians', 'timers', 'journey', 'lossHolding'];
const appPaths = (doc, keys) => [[['updatedAt'], SERVER_TS]].concat(keys.map((k) => [['app', k], doc.app[k]]));
const inviteDoc = (hid, role) => ({ householdId: hid, role: role || 'caregiver', relationship: 'Grandma', name: 'New Person', invitedBy: OWNER.uid, status: 'pending', createdAt: new Date(NOW), fromEmail: OWNER.email, invitedByName: 'Olive' });
const linkDoc = () => ({ rowId: NEWROW, householdId: HID, role: 'caregiver', relationship: 'Grandma', invitedBy: OWNER.uid, invitedByName: 'Olive', usedBy: null, createdAt: new Date(NOW), expiresAt: future(), fromEmail: OWNER.email });

/* claimInviteJoin's batch (link claim, join, pointer). `held`: what email invites the joiner also holds.
   The app tries her link before her email invite, so a joiner holding one still joins by the link. */
function linkJoin(s, held) {
  const hh = household(s);
  hh.pendingLinks[NEWROW] = { at: NOW, expiresAt: NOW + 24 * 36e5, sentTo: '' };
  const aux = [['inviteLinks/' + TOKEN, linkDoc()]];
  if (held.family || held.legacyHere) hh.pendingInvites[NEW.email] = { name: 'New Person', relationship: 'Grandma', role: 'caregiver', at: NOW, perFamily: !!held.family };
  if (held.family) aux.push(['invites/' + NEW.email + '/from/' + HID, inviteDoc(HID)]);
  if (held.legacyHere) aux.push(['invites/' + NEW.email, inviteDoc(HID)]);
  if (held.legacyElsewhere) aux.push(['invites/' + NEW.email, inviteDoc('hh-other')]);
  const p = [[['joinToken'], TOKEN], [['members', NEW.uid], 'caregiver'], [['memberInfo', NEW.uid], memberInfoNew('caregiver')], [['pendingLinks', NEWROW], DELETE]];
  return { hh, actor: NEW, aux, writes: [sdkUpdate('inviteLinks/' + TOKEN, [[['usedBy'], NEW.uid], [['consumed'], true]]), sdkUpdate(H, p),
    sdkSetMerge('users/' + NEW.uid, { householdId: HID, name: 'New Person', email: NEW.email })] };
}
/* joinByEmailBatch with this family's own invite (role as set), optionally holding another family's
   address-keyed invite too, which this family's join leaves alone. */
function familyJoin(s, role, held) {
  const hh = household(s);
  hh.pendingInvites[NEW.email] = { name: 'New Person', relationship: role === 'owner' ? 'Papa Bear' : 'Grandma', role, at: NOW, perFamily: true };
  const aux = [['invites/' + NEW.email + '/from/' + HID, inviteDoc(HID, role)]];
  if (held.legacyElsewhere) aux.push(['invites/' + NEW.email, inviteDoc('hh-other')]);
  const p = [[['pendingInvites', NEW.email], DELETE], [['members', NEW.uid], role], [['memberInfo', NEW.uid], memberInfoNew(role)]];
  return { hh, actor: NEW, aux, writes: [sdkUpdate(H, p), sdkDelete('invites/' + NEW.email + '/from/' + HID), sdkSetMerge('users/' + NEW.uid, { householdId: HID })] };
}

/* Each: (shape) -> { hh, aux: [[rel, data]], actor, writes }. `rule`: which rule's line takes the filler
   (update: the household update rule; create: the household create; from: the per-family invite). */
const SCEN = [
  { id: 'join-link-both-invites', branch: 'link join', site: 'claimInviteJoin, holding this family\'s own and address-keyed invites', make: (s) => linkJoin(s, { family: true, legacyHere: true }) },
  { id: 'join-link-family-invite', branch: 'link join', site: 'claimInviteJoin, holding this family\'s own invite', make: (s) => linkJoin(s, { family: true }) },
  { id: 'join-link-legacy-here', branch: 'link join', site: 'claimInviteJoin, holding an address-keyed invite to this family', make: (s) => linkJoin(s, { legacyHere: true }) },
  { id: 'join-link-legacy-elsewhere', branch: 'link join', site: 'claimInviteJoin, holding an address-keyed invite to another family', make: (s) => linkJoin(s, { legacyElsewhere: true }) },
  { id: 'join-family-legacy-elsewhere', branch: 'family email join', site: 'joinByEmailBatch, holding another family\'s address-keyed invite', make: (s) => familyJoin(s, 'caregiver', { legacyElsewhere: true }) },
  { id: 'join-link', branch: 'link join', site: 'claimInviteJoin, holding nothing else', make: (s) => linkJoin(s, {}) },
  { id: 'join-family-invite', branch: 'family email join', site: 'joinByEmailBatch (this family\'s own invite)', make: (s) => familyJoin(s, 'caregiver', {}) },
  { id: 'join-family-coowner', branch: 'family email join', site: 'joinByEmailBatch, an owner-role invite', make: (s) => familyJoin(s, 'owner', {}) },
  /* The costliest join the reorder creates: the row and the address-keyed invite say owner, this family's own
     invite still says caregiver (an older build raised the role on one invite only), and the batch deletes both
     and joins as owner. The per-family door fails on the row's role, then the address-keyed door admits. This
     guards that the room for that path stays pinned; invite-family-rules section 8 guards that it is allowed. */
  { id: 'join-family-raised-both', branch: 'family email join', site: 'joinByEmailBatch, role raised to owner on the address-keyed invite only, both invites spent',
    make: (s) => { const hh = household(s); hh.pendingInvites[NEW.email] = { name: 'New Person', relationship: 'Papa Bear', role: 'owner', at: NOW, perFamily: true };
      const p = [[['pendingInvites', NEW.email], DELETE], [['members', NEW.uid], 'owner'], [['memberInfo', NEW.uid], memberInfoNew('owner')]];
      return { hh, actor: NEW, aux: [['invites/' + NEW.email + '/from/' + HID, inviteDoc(HID, 'caregiver')], ['invites/' + NEW.email, inviteDoc(HID, 'owner')]],
        writes: [sdkUpdate(H, p), sdkDelete('invites/' + NEW.email + '/from/' + HID), sdkDelete('invites/' + NEW.email), sdkSetMerge('users/' + NEW.uid, { householdId: HID })] }; } },
  { id: 'join-legacy-invite', branch: 'legacy email join', site: 'joinByEmailBatch (address-keyed invite only)',
    make: (s) => { const hh = household(s); hh.pendingInvites[NEW.email] = { name: 'New Person', relationship: 'Grandma', role: 'caregiver', at: NOW };
      const p = [[['pendingInvites', NEW.email], DELETE], [['members', NEW.uid], 'caregiver'], [['memberInfo', NEW.uid], memberInfoNew('caregiver')]];
      const inv = inviteDoc(HID); delete inv.fromEmail; delete inv.invitedByName;
      return { hh, actor: NEW, aux: [['invites/' + NEW.email, inv]], writes: [sdkUpdate(H, p), sdkDelete('invites/' + NEW.email), sdkSetMerge('users/' + NEW.uid, { householdId: HID })] }; } },
  { id: 'join-family-and-legacy', branch: 'family email join', site: 'joinByEmailBatch, both invites to this family held',
    make: (s) => { const hh = household(s); hh.pendingInvites[NEW.email] = { name: 'New Person', relationship: 'Grandma', role: 'caregiver', at: NOW, perFamily: true };
      const p = [[['pendingInvites', NEW.email], DELETE], [['members', NEW.uid], 'caregiver'], [['memberInfo', NEW.uid], memberInfoNew('caregiver')]];
      return { hh, actor: NEW, aux: [['invites/' + NEW.email + '/from/' + HID, inviteDoc(HID)], ['invites/' + NEW.email, inviteDoc(HID)]],
        writes: [sdkUpdate(H, p), sdkDelete('invites/' + NEW.email + '/from/' + HID), sdkDelete('invites/' + NEW.email), sdkSetMerge('users/' + NEW.uid, { householdId: HID })] }; } },
  { id: 'cg-last-out', branch: 'leaving (last one out)', site: 'deleteAccount, a caregiver is the last one out',
    make: (s) => { const hh = household(s); hh.members = { [CG.uid]: 'caregiver' }; hh.memberInfo = { [CG.uid]: hh.memberInfo[CG.uid] };
      return { hh, actor: CG, writes: [sdkUpdate(H, [[['members', CG.uid], DELETE], [['memberInfo', CG.uid], DELETE], [['formerMemberInfo', CG.uid], { name: '', relationship: 'Papa Bear', avatar: null }],
        [['deleteAfter'], Date.now() + 30 * 864e5], [['deletionRequestedBy'], CG.uid]])] }; } },
  { id: 'cg-profile', branch: 'caregiver', site: 'saveMyRelationship',
    make: (s) => ({ hh: household(s), actor: CG, writes: [sdkUpdate(H, [[['memberInfo', CG.uid, 'relationship'], 'Papa Bear'], [['memberInfo', CG.uid, 'name'], 'Sam']])] }) },
  { id: 'cg-firstrun', branch: 'caregiver', site: 'the first-run sheet\'s save',
    make: (s) => ({ hh: household(s), actor: CG, writes: [sdkUpdate(H, [[['memberInfo', CG.uid, 'setupDone'], true], [['memberInfo', CG.uid, 'name'], 'Sam'], [['memberInfo', CG.uid, 'relationship'], 'Uncle']])] }) },
  { id: 'cg-bear', branch: 'caregiver', site: 'cubby-extras.js bear claim and picker',
    make: (s) => ({ hh: household(s), actor: CG, writes: [sdkUpdate(H, [[['memberInfo', CG.uid, 'avatar'], { art: 'cub-3', fur: '#8a6a4f', acc: 'none', auto: true }]])] }) },
  { id: 'owner-last-out', branch: 'owner (last one out)', site: 'deleteAccount, the owner is the last one out',
    make: (s) => { const hh = household(s); hh.members = { [OWNER.uid]: 'owner' }; hh.memberInfo = { [OWNER.uid]: hh.memberInfo[OWNER.uid] };
      return { hh, actor: OWNER, writes: [sdkUpdate(H, [[['members', OWNER.uid], DELETE], [['memberInfo', OWNER.uid], DELETE], [['formerMemberInfo', OWNER.uid], { name: '', relationship: 'Mama Bear', avatar: null }],
        [['deleteAfter'], Date.now() + 30 * 864e5], [['deletionRequestedBy'], OWNER.uid], [['pendingInvites'], DELETE], [['pendingLinks'], DELETE]])] }; } },
  { id: 'cg-persist-all', branch: 'caregiver', site: 'pushNow as a caregiver, every app key',
    make: (s) => { const hh = household(s); return { hh, actor: CG, writes: [sdkUpdate(H, appPaths(hh, APP_KEYS))] }; } },
  { id: 'cg-persist-one', branch: 'caregiver', site: 'pushNow as a caregiver, one key',
    make: (s) => { const hh = household(s); return { hh, actor: CG, writes: [sdkUpdate(H, appPaths(hh, ['timers']))] }; } },
  { id: 'cg-leave', branch: 'leaving', site: 'deleteAccount\'s leave transaction, a caregiver, not the last',
    make: (s) => ({ hh: household(s), actor: CG, writes: [sdkUpdate(H, [[['members', CG.uid], DELETE], [['memberInfo', CG.uid], DELETE], [['formerMemberInfo', CG.uid], { name: '', relationship: 'Papa Bear', avatar: null }]])] }) },
  { id: 'owner-strip-legacy', branch: 'owner', site: 'maybeMigrateLegacyJourney (app.pregnancy deleted)',
    make: (s) => { const hh = household(s); hh.app.pregnancy = { weeks: 20 }; return { hh, actor: OWNER, writes: [sdkUpdate(H, [[['updatedAt'], SERVER_TS], [['app', 'pregnancy'], DELETE]])] }; } },
  { id: 'owner-invite-family', branch: 'per-family invite', rule: 'from', site: 'createEmailInvite: invites/{email}/from/{hid}',
    make: (s) => ({ hh: household(s), actor: OWNER, writes: [sdkSet('invites/gran@example.com/from/' + HID, { householdId: HID, role: 'caregiver', relationship: 'Grandma', name: 'Gran', invitedBy: OWNER.uid, status: 'pending', createdAt: SERVER_TS, fromEmail: OWNER.email, invitedByName: 'Olive' })] }) },
  { id: 'owner-persist-all', branch: 'owner', site: 'pushNow, every app key',
    make: (s) => { const hh = household(s); return { hh, actor: OWNER, writes: [sdkUpdate(H, appPaths(hh, APP_KEYS))] }; } },
  { id: 'owner-persist-one', branch: 'owner', site: 'pushNow, one key (a nap timer)',
    make: (s) => { const hh = household(s); return { hh, actor: OWNER, writes: [sdkUpdate(H, appPaths(hh, ['timers']))] }; } },
  { id: 'coowner-persist-all', branch: 'owner', site: 'pushNow as a co-owner',
    make: (s) => { const hh = household(s); return { hh, actor: COOWNER, writes: [sdkUpdate(H, appPaths(hh, APP_KEYS))] }; } },
  { id: 'owner-profile', branch: 'owner', site: 'saveMyRelationship as the owner',
    make: (s) => ({ hh: household(s), actor: OWNER, writes: [sdkUpdate(H, [[['memberInfo', OWNER.uid, 'relationship'], 'Mama Bear'], [['memberInfo', OWNER.uid, 'name'], 'Olive']])] }) },
  { id: 'owner-email-migrate', branch: 'owner', site: 'maybeMigrateMemberEmails (every member\'s legacy email)',
    make: (s) => { const hh = household(Object.assign({}, s, { legacyEmails: true })); return { hh, actor: OWNER, writes: [sdkUpdate(H, Object.keys(hh.memberInfo).map((u) => [['memberInfo', u, 'email'], DELETE]))] }; } },
  { id: 'owner-mint-link', branch: 'owner', site: 'createInviteLink batch (owner link, invite link, row)',
    make: (s) => ({ hh: household(s), actor: OWNER, writes: [
      sdkSet(H + '/ownerLinks/' + NEWROW, { token: TOKEN, at: NOW, expiresAt: NOW + 24 * 36e5 }),
      sdkSet('inviteLinks/' + TOKEN, { rowId: NEWROW, householdId: HID, role: 'caregiver', relationship: 'Grandma', invitedBy: OWNER.uid, invitedByName: 'Olive', usedBy: null, createdAt: SERVER_TS, expiresAt: future(), fromEmail: OWNER.email }),
      sdkUpdate(H, [[['pendingLinks', NEWROW], { at: NOW, expiresAt: NOW + 24 * 36e5, sentTo: '' }]])] }) },
  { id: 'owner-link-sentto', branch: 'owner', site: 'sendInviteEmail (the row\'s sentTo)',
    make: (s) => ({ hh: household(s), actor: OWNER, writes: [sdkUpdate(H, [[['pendingLinks', rowId(0), 'sentTo'], 'gran@example.com']])] }) },
  { id: 'owner-cancel-link', branch: 'owner', site: 'cancelling a link row',
    make: (s) => ({ hh: household(s), actor: OWNER, writes: [sdkUpdate(H, [[['pendingLinks', rowId(0)], DELETE]])] }) },
  { id: 'owner-tidy-links', branch: 'owner', site: 'tidyOwnerLinks (5 used rows and their owner links)',
    make: (s) => { const k = Math.min(5, s.pendingLinks); const w = []; for (let i = 0; i < k; i++) w.push(sdkDelete(H + '/ownerLinks/' + rowId(i)));
      return { hh: household(s), actor: OWNER, aux: Array.from({ length: k }, (_, i) => [H + '/ownerLinks/' + rowId(i), { token: 'Tok' + alnum(19, i), at: NOW, expiresAt: NOW }]),
        writes: w.concat([sdkUpdate(H, Array.from({ length: k }, (_, i) => [['pendingLinks', rowId(i)], DELETE]))]) }; } },
  { id: 'owner-invite-row', branch: 'owner', site: 'createEmailInvite\'s pending row',
    make: (s) => ({ hh: household(s), actor: OWNER, writes: [sdkUpdate(H, [[['pendingInvites', 'gran@example.com'], { name: 'Gran', relationship: 'Grandma', role: 'caregiver', at: NOW }]])] }) },
  { id: 'owner-invite-perfamily', branch: 'owner', site: 'createEmailInvite\'s perFamily mark',
    make: (s) => ({ hh: household(s), actor: OWNER, writes: [sdkUpdate(H, [[['pendingInvites', 'invitee0@example.com', 'perFamily'], true]])] }) },
  { id: 'owner-cancel-invite', branch: 'owner', site: 'cancelInvite\'s tidy (the row deleted)',
    make: (s) => ({ hh: household(s), actor: OWNER, writes: [sdkUpdate(H, [[['pendingInvites', 'invitee0@example.com'], DELETE]])] }) },
  { id: 'owner-remove-member', branch: 'owner', site: 'removeMember (member, entry, tombstone, every link row)',
    make: (s) => { const hh = household(s); const victim = memberIds(s)[s.members - 1];
      const p = [[['members', victim], DELETE], [['memberInfo', victim], DELETE], [['formerMemberInfo', victim], { name: 'Person', relationship: 'Nanny', avatar: null }]];
      Object.keys(hh.pendingLinks).forEach((rk) => p.push([['pendingLinks', rk], DELETE]));
      return { hh, actor: OWNER, writes: [sdkUpdate(H, p)] }; } },
  { id: 'owner-restore-rows', branch: 'owner', site: 'removeMember: link rows given back',
    make: (s) => { const hh = household(s); return { hh, actor: OWNER, writes: [sdkUpdate(H, Object.keys(hh.pendingLinks).slice(0, 5).map((rk) => [['pendingLinks', rk], hh.pendingLinks[rk]]))] }; } },
  { id: 'owner-leave-heir', branch: 'owner', site: 'deleteAccount\'s leave transaction, the owner hands over',
    make: (s) => { const heir = memberIds(s)[1]; const p = [[['members', OWNER.uid], DELETE], [['memberInfo', OWNER.uid], DELETE], [['formerMemberInfo', OWNER.uid], { name: '', relationship: 'Mama Bear', avatar: null }]];
      if (s.owners < 2) p.push([['members', heir], 'owner']); p.push([['ownerId'], heir]);
      return { hh: household(s), actor: OWNER, writes: [sdkUpdate(H, p)] }; } },
  { id: 'household-create', branch: 'create', rule: 'create', site: 'resolveHousehold\'s born batch (household and pointer)',
    make: (s) => { const hh = household(s); const m = { ownerId: NEW.uid, members: { [NEW.uid]: 'owner' }, memberInfo: { [NEW.uid]: { name: 'New', photoURL: '', role: 'owner', relationship: '' } }, app: hh.app, createdAt: SERVER_TS };
      return { hh, actor: NEW, writes: [sdkSet('households/hh-new', m), sdkSetMerge('users/' + NEW.uid, { householdId: 'hh-new', name: 'New', email: NEW.email })] }; } },
];
/* Refused, and they must stay refused (A6): a removed member's save, her profile, her old spent link. */
const REFUSED = [
  { id: 'removed-member-persist', make: (s) => { const hh = household(s); return { hh, actor: REMOVED, writes: [sdkUpdate(H, appPaths(hh, ['babies']))] }; } },
  { id: 'removed-member-profile', make: (s) => ({ hh: household(s), actor: REMOVED, writes: [sdkUpdate(H, [[['memberInfo', REMOVED.uid, 'name'], 'Mia']])] }) },
  { id: 'removed-member-spent-link', make: (s) => { const hh = household(s); const p = [[['joinToken'], TOKEN], [['members', REMOVED.uid], 'caregiver'], [['memberInfo', REMOVED.uid], memberInfoNew('caregiver')]];
    return { hh, actor: REMOVED, aux: [['inviteLinks/' + TOKEN, { householdId: HID, role: 'caregiver', usedBy: REMOVED.uid, consumed: true, createdAt: new Date(NOW), expiresAt: future() }]],
      writes: [sdkUpdate(H, p), sdkSetMerge('users/' + REMOVED.uid, { householdId: HID })] }; } },
];

/* ------------------------------------------------------------------ padding and the edge */
const FILLER = 'request.time != null';
/* Balanced: a flat chain of a few hundred terms is refused at compile time; balanced it is log2(K) deep. */
const padExpr = (k, term) => (k <= 1 ? term : '(' + padExpr(k >> 1, term) + ' && ' + padExpr(k - (k >> 1), term) + ')');
/* The rule each write's filler goes in front of (A3 reads that rule's verdicts), and two batch members
   measured for the per-commit note only. */
const ANCHORS = {
  update: 'allow update: if proUnchanged() && appBlobClean() && (',
  create: 'allow create: if request.auth != null\n        && request.resource.data.ownerId == request.auth.uid',
  from: 'allow create, update: if familyOwner()',
  claim: 'allow update: if request.auth != null\n        && request.resource.data.householdId == resource.data.householdId\n        && (',
  pointer: 'match /users/{uid} {\n      allow read, write: if request.auth != null && request.auth.uid == uid;',
};
function anchorIn(rules, key) {
  const a = ANCHORS[key];
  const at = rules.indexOf(a);
  if (at < 0 || rules.indexOf(a, at + 1) >= 0) throw new Error('the ' + key + ' rule is not found exactly once in the rules (' + JSON.stringify(a.split('\n')[0]) + '): re-point ANCHORS');
  return { text: a, line: rules.slice(0, at + a.indexOf('allow')).split('\n').length };   // the allow's line: where its verdicts point
}
function padded(rules, key, k, term) {
  if (k === 0) return rules;
  const a = anchorIn(rules, key).text;
  return rules.replace(a, a.replace('if ', 'if ' + padExpr(k, term || FILLER) + ' && '));
}
/* One write, on its own: these rules, an empty database, the family and its other docs seeded by the admin
   bypass, then the app's commit as the actor. */
async function attempt(rules, sc, opts) {
  await putRules(rules);
  await clearDb();
  await adminSet(H, sc.hh);
  for (const [rel, data] of (sc.aux || [])) await adminSet(rel, data);
  return commit(opts && opts.admin ? 'admin' : sc.actor, sc.writes);
}
let probes = 0;
/* The largest K in [0, CAP] at which probe(K) passes, walked from `hint` (the pin): out by doubling steps
   until it brackets, then halved. Two probes when K is the pin. k -1: refused with no filler; over: it
   passed at CAP. failText is the refusal one term past K. */
async function edge(probe, hint) {
  const run = async (k) => { probes++; return probe(k); };
  let lo = -1, hi = -1, failText = '';
  hint = Math.max(0, Math.min(CAP, hint));
  const r = await run(hint);
  if (r.ok) {
    lo = hint;
    for (let step = 1; ; step *= 2) {
      if (lo >= CAP) return { k: lo, over: true };
      const t = Math.min(CAP, lo + step), x = await run(t);
      if (x.ok) lo = t; else { hi = t; failText = x.text; break; }
    }
  } else {
    hi = hint; failText = r.text;
    for (let step = 1; ; step *= 2) {
      if (hi === 0) return { k: -1, failText };
      const t = Math.max(0, hi - step), x = await run(t);
      if (x.ok) { lo = t; break; }
      hi = t; failText = x.text;
    }
  }
  while (hi - lo > 1) { const m = (lo + hi) >> 1; const x = await run(m); if (x.ok) lo = m; else { hi = m; failText = x.text; } }
  return { k: lo, failText };
}
/* The emulator's refusal lists one verdict per rule it tried: "<verdict> for '<op>' @ L<line>". */
function verdicts(text) {
  let m = text;
  try { m = JSON.parse(text).error.message; } catch (e) {}
  const out = [], re = /(?:^|, )([\s\S]*?) for '(\w+)' @ L(\d+)/g;
  let x;
  while ((x = re.exec(m))) out.push({ text: x[1].trim(), op: x[2], line: Number(x[3]) });
  return out;
}
const CEILING = /maximum of 1000 expressions/;
const ceilingDecides = (text, line) => { const v = verdicts(text).filter((x) => x.line === line); return v.length > 0 && v.every((x) => CEILING.test(x.text)); };
const brief = (text) => verdicts(text).map((v) => (CEILING.test(v.text) ? 'CEILING' : v.text.slice(0, 60)) + ' @ L' + v.line).join('; ') || String(text).replace(/\s+/g, ' ').slice(0, 200);

/* ------------------------------------------------------------------ one run of the gate */
/* o: { rules, pins, term, admin, paths (ids; default all), calibrate, calTerm, refused, size, perCommit, quiet }
   Returns { rows, fails: [{ a, path, msg }], notes, info }. */
async function gate(o) {
  const rules = o.rules || RULES, pins = o.pins || PINS, say = o.quiet ? () => {} : (s) => console.log(s);
  const fails = [], notes = [], rows = [], info = {};
  const fail = (a, p, msg) => fails.push({ a, path: p, msg });
  const shape = SHAPES.plausibleMax;
  const measure = async (sc, key, hint, sh) => {
    const made = sc.make(sh || shape);
    const line = anchorIn(rules, key).line;
    const e = await edge((k) => attempt(padded(rules, key, k, o.term), made, o), hint);
    return Object.assign(e, { line });
  };

  if (o.calibrate) {
    const calRules = (k) => "rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /calib/{id} {\n      allow create: if " + padExpr(k, o.calTerm || FILLER) + ";\n    }\n  }\n}\n";
    const tryK = async (k) => { probes++; await putRules(calRules(k)); return commit(OWNER, [sdkSet('calib/c' + k + '-' + Math.random().toString(36).slice(2), { a: 1 })]); };
    const at = await tryK(CAL_K0), over = await tryK(CAL_K0 + 1);
    const good = at.ok && !over.ok && ceilingDecides(over.text, 5);
    info.calibration = { passesAt167: at.ok, refusedAt168: !over.ok, byCeiling: !over.ok && ceilingDecides(over.text, 5) };
    say('calibration: a filler-only rule ' + (at.ok ? 'passes' : 'is REFUSED') + ' at ' + CAL_K0 + ' terms and ' + (over.ok ? 'PASSES' : 'is refused' + (ceilingDecides(over.text, 5) ? ' by the ceiling' : ' for another reason: ' + brief(over.text))) + ' at ' + (CAL_K0 + 1) + (good ? ' (one term ~' + TERM_COST + ' expressions, as pinned)' : ''));
    if (!good) fail('A1', 'calibration', 'the filler-only rule should pass at ' + CAL_K0 + ' terms and be refused by the ceiling at ' + (CAL_K0 + 1) + ': ' + (at.ok ? '' : 'refused at ' + CAL_K0 + ' (' + brief(at.text) + ') ') + (over.ok ? 'passed at ' + (CAL_K0 + 1) : brief(over.text)) + '. The engine counts differently now: re-measure every pin before trusting this gate');
  }

  // A10: the pins and the paths are one list. Checked against every scenario, whatever this run measures.
  const ids = new Set(SCEN.map((s) => s.id));
  Object.keys(pins).filter((p) => !ids.has(p)).forEach((p) => fail('A10', p, 'pinned, but no scenario measures it: a path deleted or renamed takes its pin with it'));
  SCEN.filter((s) => pins[s.id] === undefined).forEach((s) => fail('A10', s.id, 'no pin for this path: measure it and add it to PINS'));

  const list = o.paths ? SCEN.filter((s) => o.paths.includes(s.id)) : SCEN;
  for (const sc of list) {
    let pin = pins[sc.id];
    if (pin === undefined) continue;   // red above (A10)
    const key = sc.rule || 'update';
    if (!Number.isInteger(pin)) {   // a placeholder pin: measure from a guess, say what to write, and stay red
      const m = await measure(sc, key, 90);
      fail('A10', sc.id, 'its pin is a placeholder (' + JSON.stringify(pin) + '): measured K ' + m.k + '. Put ' + m.k + ' in PINS, then re-run');
      rows.push({ id: sc.id, branch: sc.branch, pin: 0, k: m.k, verdict: ['PLACEHOLDER'] });
      continue;
    }
    const e = await measure(sc, key, pin);
    const row = { id: sc.id, branch: sc.branch, pin, k: e.k, verdict: [] };
    if (e.k < 0) { row.verdict.push('REFUSED'); fail('A2', sc.id, 'refused on the rules as they are, with no filler at all: ' + brief(e.failText)); }
    else if (e.over) { row.verdict.push('UNSOUND'); fail('A3', sc.id, 'passed with ' + CAP + ' filler terms in front, more than a filler-only rule holds: the write was not judged by the rules'); }
    else if (!ceilingDecides(e.failText, e.line)) { row.verdict.push('UNSOUND'); fail('A3', sc.id, 'one term past K=' + e.k + ' it was refused for another reason, so K is not headroom: ' + brief(e.failText)); }
    else {
      if (e.k < pin - RATCHET_SLACK) { row.verdict.push('RATCHET'); fail('A4', sc.id, 'K ' + e.k + ' is ' + (pin - e.k) + ' terms (~' + (pin - e.k) * TERM_COST + ' expressions) below its pin ' + pin + ' (slack ' + RATCHET_SLACK + ')'); }
      else if (e.k < pin) notes.push('eroded within slack: ' + sc.id + ' has K ' + e.k + ', ' + (pin - e.k) + ' term' + (pin - e.k > 1 ? 's' : '') + ' (~' + (pin - e.k) * TERM_COST + ' expressions) below its pin ' + pin + '; ' + (RATCHET_SLACK + 1 - (pin - e.k)) + ' more turns it red. Make it cheaper, or lower the pin in this change and say why');
      if (marginOf(e.k) < HARD_FLOOR) { row.verdict.push('FLOOR'); fail('A5', sc.id, 'margin ' + marginOf(e.k).toFixed(2) + 'x is under the hard floor ' + HARD_FLOOR + 'x (K ' + e.k + ' < ' + FLOOR_K + ')'); }
      if (e.k > pin + RATCHET_SLACK) { row.verdict.push('RAISE'); fail('A8', sc.id, 'K ' + e.k + ' is ' + (e.k - pin) + ' terms (~' + (e.k - pin) * TERM_COST + ' expressions) above its pin ' + pin + ' (slack ' + RATCHET_SLACK + '): this change made room; raise the pin to ' + e.k + ' in it, or the room drains back unseen'); }
      else if (e.k > pin) notes.push('tighten: ' + sc.id + ' has K ' + e.k + ', above its pin ' + pin + ': raise the pin to ' + e.k + ' in this change');
    }
    rows.push(row);
  }
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));

  if (o.perCommit) {
    /* What the link join's batch would cost if production counted the whole commit as one. The numbers are
       printed, not gated, but they are MEASURED every run: an anchor that misses or an edge that is not the
       ceiling is red (A9), never a quiet fall back to the 18 Dec figures. */
    const jl = byId['join-link'];
    if (!jl) info.perCommitError = 'join-link was not measured this run';
    else if (jl.k < 0) info.perCommitError = 'join-link is refused (A2), so its batch has no cost to add to';
    else {
      try {
        const sc = SCEN.find((s) => s.id === 'join-link');
        const claim = await measure(sc, 'claim', 140), pointer = await measure(sc, 'pointer', 164);
        const sound = (e) => e.k >= 0 && !e.over && ceilingDecides(e.failText, e.line);
        if (sound(claim) && sound(pointer)) info.perCommit = { claimUsed: usedOf(claim.k), pointerUsed: usedOf(pointer.k) };
        else info.perCommitError = 'the claim or pointer edge was not the ceiling (claim K ' + claim.k + ', pointer K ' + pointer.k + ')';
      } catch (e) { info.perCommitError = String(e.message || e); }
    }
    if (info.perCommitError && !(jl && jl.k < 0)) fail('A9', 'per-commit', 'the per-commit note was not measured: ' + info.perCommitError);
  }

  if (o.size) {
    for (const id of SIZE_PATHS) {
      const sc = SCEN.find((s) => s.id === id);
      const main = byId[id] ? byId[id].k : (await measure(sc, 'update', pins[id])).k;
      const ks = { plausibleMax: main };
      for (const name of ['small', 'huge']) ks[name] = (await measure(sc, 'update', main, SHAPES[name])).k;
      info['size:' + id] = ks;
      const same = ks.small === main && ks.huge === main;
      say('family size: ' + id + ' K ' + ks.small + ' on 2 members, ' + main + ' on the plausible maximum (30), ' + ks.huge + ' on 2000' + (same ? ': the same' : ': DIFFERENT'));
      if (!same) fail('A7', id, 'K depends on family size: ' + JSON.stringify(ks) + '. A rule whose cost grows with the family puts a ceiling on how big a family can be');
    }
  }

  if (o.refused) {
    for (const sc of REFUSED) {
      probes++;
      const r = await attempt(rules, sc.make(SHAPES.plausibleMax), o);
      info['refused:' + sc.id] = r.ok ? 'PASSED' : 'refused';
      if (r.ok) fail('A6', sc.id, 'a removed member\'s write PASSED: she is back in a family that removed her');
    }
  }
  return { rows, fails, notes, info };
}

/* ------------------------------------------------------------------ printing */
function printTable(res) {
  console.log('\n  ' + 'path'.padEnd(30) + 'accepting branch'.padEnd(22) + '  pin    K   used  margin  verdict');
  for (const r of res.rows) {
    const k = r.k, ok = k >= 0;
    const v = r.verdict.length ? r.verdict.join('+') : 'ok';
    console.log('  ' + r.id.padEnd(30) + String(r.branch).padEnd(22) + String(r.pin).padStart(5) + String(k).padStart(5) +
      (ok ? ('~' + usedOf(k)).padStart(7) + (marginOf(k).toFixed(2) + 'x').padStart(8) : '      -       -') + '  ' + v);
  }
}
function printSummary(res) {
  const measured = res.rows.filter((r) => r.k >= 0);
  if (measured.length) {
    const worst = measured.reduce((a, b) => (b.k < a.k ? b : a));
    console.log('\nworst path: ' + worst.id + ', K ' + worst.k + ', margin ' + marginOf(worst.k).toFixed(2) + 'x. Hard floor ' + HARD_FLOOR + 'x (K >= ' + FLOOR_K + '); the ' + TARGET + 'x bar is K >= ' + TARGET_K + ' and ' +
      measured.filter((r) => r.k < TARGET_K).length + ' of ' + measured.length + ' paths are under it (printed, not gated).');
  }
  const pc = res.info.perCommit;
  console.log('\nCounted per WRITE: the emulator gives each write of a commit its own ' + LIMIT + '. Firebase documents the limit per request;');
  console.log('if production counts a whole commit as one, each link join also pays for its batch\'s link claim and user pointer.');
  if (pc) {
    const extra = pc.claimUsed + pc.pointerUsed;
    console.log('Measured here: claim ~' + pc.claimUsed + ', pointer ~' + pc.pointerUsed + '. Per commit that would be:');
    res.rows.filter((r) => /^join-link/.test(r.id) && r.k >= 0).forEach((r) => console.log('  ' + r.id.padEnd(30) + '~' + (usedOf(r.k) + extra) + ' of ' + LIMIT + ', ' + (LIMIT / (usedOf(r.k) + extra)).toFixed(2) + 'x'));
  } else console.log('Claim and pointer NOT measured this run' + (res.info.perCommitError ? ': ' + res.info.perCommitError : '') + (res.fails.some((f) => f.a === 'A9') ? ' (red, A9)' : '') + '.');
  console.log('That cannot be proven locally, so the numbers are printed, not gated (that they were measured is: A9).');
  res.notes.forEach((n) => console.log(n));
}

/* ------------------------------------------------------------------ --self-test: a mutant per assertion */
/* Each mutant edits one line of a scratch copy of the rules (line numbers hold) or the measurement itself,
   runs only the paths it needs, and must turn exactly the `red` rows red: no assertion beyond them (`loose`
   lets more paths under the same assertion go red). The control, the same paths unmutated, must be green. */
function editLine(rules, needle, to) {
  const L = rules.split('\n'), at = L.map((l, i) => (l.trim() === needle ? i : -1)).filter((i) => i >= 0);
  if (at.length !== 1) throw new Error('the line ' + JSON.stringify(needle) + ' is not in the rules exactly once (' + at.length + '): re-point this mutant');
  L[at[0]] = L[at[0]].replace(needle, to);
  return L.join('\n');
}
const LINK_HEAD = '|| ( request.auth != null';   // the first line of the link-join branch of the update rule
const CG_HEAD = '|| ( isMember()';               // the first line of the caregiver branch
const LINKS = ['join-link-both-invites', 'join-link-family-invite', 'join-link-legacy-here', 'join-link-legacy-elsewhere', 'join-link'];
const linkPad = (n) => editLine(RULES, LINK_HEAD, '|| ( ' + padExpr(n, FILLER) + ' && request.auth != null');
const lowered = (n) => Object.assign({}, PINS, Object.fromEntries(LINKS.map((id) => [id, PINS[id] - n])));
/* Enough terms in the link-join branch to put every link join under the hard floor, from the pins: the link joins
   all cost the same since the 19 Dec reorder (what else the joiner holds no longer moves them), so they cross it
   together, 3 terms under it so a term of rounding cannot leave one on the line. */
const FLOOR_PAD = Math.max(...LINKS.map((id) => PINS[id])) - FLOOR_K + 3;
// The link branch's single-use check: the link was not yet consumed before this batch.
const SPENT_CHECK = "&& get(/databases/$(database)/documents/inviteLinks/$(request.resource.data.joinToken)).data.get('consumed', false) != true";
// The link branch's last line: she clears only her own pending row. Taking it out gains ~10 terms on every link join.
const LINK_ROW = "&& onlyClearsOwnPending('pendingLinks', get(/databases/$(database)/documents/inviteLinks/$(request.resource.data.joinToken)).data.get('rowId', request.resource.data.joinToken)) ) ) ) );";
const USERS_MATCH = 'match /users/{uid} {';   // the first line of the pointer anchor
const pinsMoved = () => { const p = Object.assign({}, PINS, { 'join-link-retired': 60 }); delete p['cg-bear']; return p; };
const MUTANTS = [
  { id: 'M1', what: 'the engine counts a filler term differently (a heavier term calibrated)', red: { A1: ['calibration'] },
    o: () => ({ calibrate: true, calTerm: '(request.time != null) == true', paths: [] }) },
  { id: 'M2', what: 'the caregiver branch lets no caregiver in', red: { A2: ['cg-persist-all'] },
    o: () => ({ rules: editLine(RULES, CG_HEAD, '|| ( false'), paths: ['cg-persist-all'] }) },
  { id: 'M3', what: 'a filler term that refuses (false) is never read as headroom', red: { A3: ['cg-persist-all'] },
    o: () => ({ term: 'request.time == null', paths: ['cg-persist-all'] }) },
  { id: 'M4', what: 'writes the rules never judge (the admin bypass) are never read as headroom', red: { A3: ['cg-persist-all'] },
    o: () => ({ admin: true, paths: ['cg-persist-all'] }) },
  { id: 'M5', what: '5 more terms in the link-join branch: the ratchet goes red on every link join, the floor stays green', red: { A4: LINKS },
    o: () => ({ rules: linkPad(5), paths: LINKS.concat(['join-family-invite']) }) },
  { id: 'M6', what: FLOOR_PAD + ' more terms in the link-join branch, link pins lowered by as many to hide it: the floor goes red, the ratchet stays green', red: { A5: LINKS },
    o: () => ({ rules: linkPad(FLOOR_PAD), pins: lowered(FLOOR_PAD), paths: LINKS.concat(['join-family-invite']) }) },
  { id: 'M7', what: FLOOR_PAD + ' more terms in the link-join branch: ratchet red on every link join, and each crosses the hard floor', red: { A4: LINKS, A5: LINKS },
    o: () => ({ rules: linkPad(FLOOR_PAD), paths: LINKS.concat(['join-family-invite']) }) },
  { id: 'M8', what: 'the caregiver branch lets anyone in: the removed member saves', red: { A6: ['removed-member-persist'] }, loose: ['A6'],
    o: () => ({ rules: editLine(RULES, CG_HEAD, '|| ( true'), refused: true, paths: [] }) },
  { id: 'M9', what: 'a branch that costs 10 terms more on a 2-member family', red: { A7: SIZE_PATHS },
    o: () => ({ rules: editLine(RULES, CG_HEAD, '|| ( (resource.data.members.size() > 2 || ' + padExpr(10, FILLER) + ') && isMember()'), size: true, paths: SIZE_PATHS }) },
  { id: 'M10', what: 'the link branch\'s single-use check gone: the removed member comes back on her spent link', red: { A6: ['removed-member-spent-link'] },
    o: () => ({ rules: editLine(RULES, SPENT_CHECK, '&& true'), refused: true, paths: [] }) },
  { id: 'M11', what: 'the link branch made ~10 terms cheaper with the pins left where they were: raise the pin', red: { A8: LINKS },
    o: () => ({ rules: editLine(RULES, LINK_ROW, '&& true ) ) ) );'), paths: LINKS.concat(['join-family-invite']) }) },
  { id: 'M12', what: 'a comment on the user pointer\'s match line: its anchor misses, and the per-commit note is red, not old numbers', red: { A9: ['per-commit'] },
    o: () => ({ rules: editLine(RULES, USERS_MATCH, USERS_MATCH + ' // her pointer to her family'), perCommit: true, paths: ['join-link'] }) },
  { id: 'M13', what: 'a pin left behind by a retired path, and a path with no pin', red: { A10: ['join-link-retired', 'cg-bear'] },
    o: () => ({ pins: pinsMoved(), paths: [] }) },
  { id: 'M14', what: 'a placeholder pin (not a number) on the raised-role join: red until a measured K is written in', red: { A10: ['join-family-raised-both'] },
    o: () => ({ pins: Object.assign({}, PINS, { 'join-family-raised-both': 'MEASURE_ME' }), paths: ['join-family-raised-both'] }) },
];
function judgeMutant(m, fails) {
  const problems = [], got = {};
  fails.forEach((f) => { (got[f.a] = got[f.a] || new Set()).add(f.path); });
  for (const a of Object.keys(m.red)) for (const p of m.red[a]) if (!(got[a] && got[a].has(p))) problems.push('expected ' + a + ' red on ' + p + ', it stayed green');
  for (const f of fails) {
    const want = m.red[f.a];
    if (!want) problems.push('also red, outside this mutant: ' + f.a + ' ' + f.path + ' (' + f.msg.slice(0, 160) + ')');
    else if (!want.includes(f.path) && !(m.loose || []).includes(f.a)) problems.push('also red: ' + f.a + ' on ' + f.path);
  }
  return problems;
}
async function selfTest() {
  const all = new Set(); MUTANTS.forEach((m) => (m.o().paths || []).forEach((p) => all.add(p)));
  console.log('control: the mutants\' ' + all.size + ' paths, calibration, family size, the refused writes and the per-commit note, on the rules and pins unmutated');
  const control = await gate({ paths: [...all], calibrate: true, size: true, refused: true, perCommit: true, quiet: true });
  control.fails.forEach((f) => console.log('  FAIL control ' + f.a + ' ' + f.path + ': ' + f.msg));
  let caught = 0;
  if (!control.fails.length) console.log('  ok   control green: ' + control.rows.map((r) => r.id + ' K' + r.k).join(', '));
  for (const m of MUTANTS) {
    let problems;
    try {
      const res = await gate(Object.assign({ quiet: true }, m.o()));
      problems = judgeMutant(m, res.fails);
      const red = res.fails.map((f) => f.a + ' ' + f.path).join(', ') || 'nothing';
      if (!problems.length) { caught++; console.log('  ok   ' + m.id + ' ' + m.what + ': red ' + red + (res.rows.length ? ' (K ' + res.rows.map((r) => r.id + ' ' + r.k).join(', ') + ')' : '')); }
      else console.log('  FAIL ' + m.id + ' ' + m.what + ': red ' + red + '. ' + problems.join('; '));
    } catch (e) { console.log('  FAIL ' + m.id + ' ' + m.what + ': ' + String(e.message || e)); }
  }
  const pass = !control.fails.length && caught === MUTANTS.length;
  console.log('\n' + caught + ' of ' + MUTANTS.length + ' mutants caught, control ' + (control.fails.length ? 'RED' : 'green') + ', ' + probes + ' probes');
  return pass;
}

/* ------------------------------------------------------------------ main */
(async () => {
  const t0 = Date.now();
  console.log('rules-ceiling: ' + path.relative(ROOT, RULES_FILE) + (process.env.RULES_FILE ? ' (RULES_FILE)' : '') + ', limit ' + LIMIT + ' expressions per rules decision');
  await startEmulator();
  let pass;
  try {
    if (SELF_TEST) {
      pass = await selfTest();
      console.log(pass ? 'RULES-CEILING SELF-TEST: PASS' : 'RULES-CEILING SELF-TEST: FAIL');
    } else {
      console.log('headroom K = filler terms (~' + TERM_COST + ' expressions each) that still fit in front of the deciding rule; used ~= ' + (LIMIT + 1) + ' - ' + TERM_COST + 'K; margin = ' + LIMIT + ' / used.');
      console.log('RATCHET (A4): red when K < pin - ' + RATCHET_SLACK + '. RAISE THE PIN (A8): red when K > pin + ' + RATCHET_SLACK + '. HARD FLOOR (A5): red when margin < ' + HARD_FLOOR + 'x (K < ' + FLOOR_K + '). Shape: the largest plausible family (' + JSON.stringify(SHAPES.plausibleMax) + ').');
      const res = await gate({ calibrate: true, refused: true, size: true, perCommit: true });
      printTable(res);
      console.log('\nrefused, and must stay refused (A6): ' + REFUSED.map((s) => s.id + ' ' + res.info['refused:' + s.id]).join(', '));
      printSummary(res);
      if (res.fails.length) { console.log('\n' + res.fails.length + ' red:'); res.fails.forEach((f) => console.log('  FAIL ' + f.a + ' ' + f.path + ': ' + f.msg)); }
      pass = !res.fails.length;
      console.log('\n' + res.rows.length + ' paths, ' + res.rows.filter((r) => !r.verdict.length).length + ' green, ' + res.fails.length + ' red; ' + probes + ' probes in ' + Math.round((Date.now() - t0) / 1000) + ' s');
      console.log(pass ? 'RULES-CEILING: PASS' : 'RULES-CEILING: FAIL');
    }
  } finally { await stopEmulator(); }
  process.exit(pass ? 0 : 1);
})().catch(async (e) => { console.error('RULES-CEILING: CRASH ' + (e && e.stack || e)); try { await stopEmulator(); } catch (x) {} process.exit(2); });
