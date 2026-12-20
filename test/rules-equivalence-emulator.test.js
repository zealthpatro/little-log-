#!/usr/bin/env node
/* Rules equivalence: do two firestore.rules files give the same answer to every request we know how to ask?
 * Built for the December 2026 reorder of the household join doors (cheap questions first, to make room under the
 * 1000-expression limit, test/rules-ceiling-emulator.test.js), which had to change no answer at all. It is kept for
 * the next change that means to change nothing.
 *
 *   node test/rules-equivalence-emulator.test.js --old=<git ref or file> [--new=<file>] [--fuzz=N] [--seed=S] [--no-sweep]
 *        old against new (default: this tree's firestore.rules). EQUIVALENT only with zero differences.
 *   node test/rules-equivalence-emulator.test.js --self-test
 *        the gate: this tree's rules against themselves (zero differences: the harness never sees a difference
 *        that is not there), then against a staged copy with one condition dropped (both halves must see it), then
 *        against staged copies that drop one stored default (the fuzz must see each), and one that drops a check
 *        another rule already makes (the fuzz must see NO difference: see MASKED).
 *
 * WHAT IS ASKED, on one Firestore emulator, every request against both files:
 *   1. SUITES. Every rules suite the emulator tier runs (an `emu:` entry in tools/gates.js whose file uses
 *      @firebase/rules-unit-testing and reads ../firestore.rules), run unchanged, twice, with
 *      test/helpers/rules-outcome-hook.js preloaded. The hook serves the suite's read of firestore.rules from
 *      the file under test and logs every assertSucceeds and assertFails with the emulator's real answer
 *      (allowed, denied, or an error code). Rows are matched by call site, so the suites' allow rows and deny
 *      rows are all compared, and so is every row a suite expects wrongly. A suite that never read its rules
 *      through the hook, a row on one side only, and a different exit code each count as a difference.
 *   2. FUZZ. tools/fuzz_rules.js's whole sweep (every op template as every role, on its world), and then N
 *      random household writes built on the same world: a random actor (the invitee, an unproven address, a
 *      stranger with a link, the removed member, a member, an owner, nobody), a random variant of what she
 *      holds (an address-keyed invite here or elsewhere, this family's own invite and its role, her pending
 *      row and its role, a flagged or memberless family, a link live, spent, expired, row-keyed, foreign or
 *      owner-role), and a random batch of one of three shapes. Faithful: the batch the app sends through one
 *      door (family invite, address-keyed invite, link), made legitimate, then more often than not ONE thing
 *      changed (the role, the circle entry, an invite left behind, the row kept, the claim missing or for
 *      someone else, a family being closed, the row's role, an extra edit, a spent or expired link, another
 *      family's invite, no pointer), so each condition of each door is met and missed in turn. Join-shaped:
 *      members, circle entry, pending row, join token and link row on whatever was drawn. Edits: 1 to 4 edits
 *      of any field the household carries. Beside them, the companions the app batches (the invite deletes,
 *      the link claim, the pointer). Each op is seeded identically and asked of both files as the same person.
 *      The self-test also requires every door to open at least once, so the fuzz tests doors that open.
 *
 *      The fuzz also asks as a signed-in token with no email and as a mixed-case address, over stored data of the wrong
 *      type (pendingInvites null or a list, a pending row that is not a map, an invite with no householdId or role, a
 *      link with no usedBy or expiresAt), a link join where the family already holds that joinToken, and the writes
 *      as an update, a set, a set-merge, a transaction, and two household writes in one batch. The first ops of
 *      every fuzz are FORCED (see FORCED): the join doors with a role field missing, which only a stored default
 *      can answer, so the staged edits that drop a default are seen on every run and not by luck of the seed.
 *   3. NOT COMPARED. Every run ends by naming the emulator suites it did not compare, and why.
 *
 * Equivalence here means the same allow or deny on every one of these requests. It cannot cover a request nobody
 * asks, which is why the fuzz is there; the reorder's own argument is in its commit (the conditions in each door
 * are the ones it had; && and || give the same answer in any order, errors included).
 *
 * Ports: FS_PORT and WS_PORT when tools/gates.js hands them over, else two free ones in 20000-32000. Needs java
 * and the Firestore emulator jar firebase-tools caches, as test/rules-ceiling-emulator.test.js (whose launcher
 * this copies).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ARGS = process.argv.slice(2);
const arg = (k, d) => { const a = ARGS.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
const SELF_TEST = ARGS.includes('--self-test');
const SEED = Number(arg('seed', 20261219));
const FUZZ_N = Math.max(Number(arg('fuzz', SELF_TEST ? 300 : 2000)), 40);   // never fewer than the forced ops (and room past them)
const SWEEP = !ARGS.includes('--no-sweep');
const HOOK = path.join(__dirname, 'helpers', 'rules-outcome-hook.js');
const TREE_RULES = path.join(ROOT, 'firestore.rules');
const SUITE_PROJECT = 'demo-cubby';

/* ------------------------------------------------------------------ the emulator (as rules-ceiling starts it) */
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
function emulatorJar() {
  if (process.env.FIRESTORE_EMULATOR_JAR) return process.env.FIRESTORE_EMULATOR_JAR;
  const dir = process.env.FIREBASE_EMULATORS_PATH || path.join(os.homedir(), '.cache', 'firebase', 'emulators');
  let pinned = null;
  try { const m = fs.readFileSync(path.join(ROOT, 'test', 'node_modules', 'firebase-tools', 'lib', 'emulator', 'downloadableEmulators.js'), 'utf8').match(/firestore:\s*\{\s*version:\s*"([\d.]+)"/); pinned = m && m[1]; } catch (e) {}
  if (pinned && fs.existsSync(path.join(dir, 'cloud-firestore-emulator-v' + pinned + '.jar'))) return path.join(dir, 'cloud-firestore-emulator-v' + pinned + '.jar');
  let jars = [];
  try { jars = fs.readdirSync(dir).filter((n) => /^cloud-firestore-emulator-v[\d.]+\.jar$/.test(n)).sort(); } catch (e) {}
  return jars.length ? path.join(dir, jars[jars.length - 1]) : null;
}
const EMU = { proc: null, dir: null, host: '', gone: false };
async function startEmulator() {
  const jar = emulatorJar();
  if (!jar || !fs.existsSync(jar)) throw new Error('no Firestore emulator jar (test/node_modules/.bin/firebase setup:emulators:firestore fetches it), or set FIRESTORE_EMULATOR_JAR');
  const [port, ws] = await pickPorts();
  EMU.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-equiv-'));
  const rules = path.join(EMU.dir, 'firestore.rules');
  fs.writeFileSync(rules, fs.readFileSync(TREE_RULES, 'utf8'));
  const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
  let said = '';
  EMU.proc = spawn(java, ['-jar', jar, '--host=127.0.0.1', '--port=' + port, '--websocket_port=' + ws, '--rules=' + rules], { cwd: EMU.dir, stdio: ['ignore', 'pipe', 'pipe'] });
  const keep = (d) => { said = (said + d).slice(-4000); };
  EMU.proc.stdout.on('data', keep); EMU.proc.stderr.on('data', keep);
  EMU.proc.on('exit', () => { EMU.gone = true; });
  EMU.proc.on('error', (e) => { EMU.gone = true; said += 'could not start ' + java + ': ' + e.message; });
  process.on('exit', () => { try { if (EMU.proc) EMU.proc.kill('SIGKILL'); } catch (e) {} });
  EMU.host = '127.0.0.1:' + port;
  const stop = Date.now() + 60000;
  for (;;) {
    if (EMU.gone) throw new Error('the Firestore emulator exited: ' + said.slice(-300));
    try { const r = await fetch('http://' + EMU.host + '/'); if (r.ok) break; } catch (e) {}
    if (Date.now() > stop) throw new Error('the Firestore emulator never answered on ' + port);
    await new Promise((r) => setTimeout(r, 250));
  }
  process.env.FIRESTORE_EMULATOR_HOST = EMU.host;
  console.log('firestore emulator: ' + path.basename(jar) + ' on ' + EMU.host);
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
  if (EMU.dir && path.dirname(EMU.dir) === path.resolve(os.tmpdir()) && /^cubby-equiv-/.test(path.basename(EMU.dir))) { try { fs.rmSync(EMU.dir, { recursive: true, force: true }); } catch (e) {} }
}
/* Each suite starts on an empty database, as it does under tools/gates.js (a fresh emulator per suite). A project
   the emulator has not served yet may refuse the delete until it has rules, so it is given the tree's once. */
async function clearProject(project) {
  const del = () => fetch('http://' + EMU.host + '/emulator/v1/projects/' + project + '/databases/(default)/documents', { method: 'DELETE' });
  let r = await del();
  if (!r.ok) {
    const put = await fetch('http://' + EMU.host + '/emulator/v1/projects/' + project + ':securityRules', { method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: fs.readFileSync(TREE_RULES, 'utf8') }] } }) });
    r = put.ok ? await del() : put;
  }
  if (!r.ok) throw new Error('could not empty ' + project + ': ' + r.status + ' ' + (await r.text()).slice(0, 200));
}

/* ------------------------------------------------------------------ the rules files */
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
function rulesFrom(spec) {
  if (fs.existsSync(spec)) return { label: spec, text: fs.readFileSync(spec, 'utf8') };
  const text = execFileSync('git', ['show', spec + ':firestore.rules'], { cwd: ROOT, encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))) });
  return { label: spec + ':firestore.rules', text };
}
let SCRATCH = null;
function rulesFile(name, text) {
  SCRATCH = SCRATCH || fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-equiv-rules-'));
  const f = path.join(SCRATCH, name + '.rules');
  fs.writeFileSync(f, text);
  return f;
}
/* The self-test's staged edit: the join doors stop asking whether the family is being closed. Edits exactly one
   place, or says the rules moved. */
const MUTANT = {
  what: 'the join doors no longer refuse a family that is being closed (one condition dropped)',
  find: "             && !('deleteAfter' in resource.data)\n             && (\n",
  to: "             && (\n",
};
function mutate(text, m) {
  m = m || MUTANT;
  const n = text.split(m.find).length - 1;
  if (n !== 1) throw new Error('the self-test\'s staged edit ' + JSON.stringify(m.what) + ' matches ' + n + ' places in firestore.rules, not one: re-point it');
  return text.replace(m.find, m.to);
}
/* Staged edits that drop one STORED DEFAULT in a join door: a read of `.get('role', 'caregiver')` becomes a bare
   `.role`, which throws on an invite, row or link with no role field. Nothing but a seed with the field missing
   can tell the two apart, so the fuzz must see each (the FORCED ops are those seeds). Fuzz only: these do not
   re-run the suites, which keeps the self-test to a few minutes. */
const DEFAULT_MUTANTS = [
  { what: 'the family door reads its pending row\'s role with no default', find: "resource.data.pendingInvites[request.auth.token.email.lower()].get('role', 'caregiver')", to: "resource.data.pendingInvites[request.auth.token.email.lower()].role" },
  { what: 'the family door compares the row to its invite\'s role with no default', find: "/from/$(hid)).data.get('role', 'caregiver')\n                     && request.resource.data.members.diff", to: "/from/$(hid)).data.role\n                     && request.resource.data.members.diff" },
  { what: 'the family door joins at its invite\'s role with no default', find: "/from/$(hid)).data.get('role', 'caregiver')\n                     && spendsEveryInviteHere()", to: "/from/$(hid)).data.role\n                     && spendsEveryInviteHere()" },
  { what: 'the address-keyed door joins at its invite\'s role with no default', find: "invites/$(request.auth.token.email.lower())).data.get('role', 'caregiver')", to: "invites/$(request.auth.token.email.lower())).data.role" },
  { what: 'the link door joins at its link\'s role with no default', find: "inviteLinks/$(request.resource.data.joinToken)).data.get('role', 'caregiver')", to: "inviteLinks/$(request.resource.data.joinToken)).data.role" },
];
/* A check the link door repeats ("a second lock", its own comment) that the claim rule already makes. The door
   needs the link to be consumed by this uid in this very batch, and the only write that can do that to someone
   else's link is the claim, which refuses an expired link first (request.time < resource.data.expiresAt, on the
   same stored value and the same request.time as the door reads). So dropping the door's copy cannot change an
   answer, and the fuzz (an expired link, a link with no expiresAt) must see NO difference. If a rules change ever
   lets another write consume a link, this goes red, and the copy is then the only expiry check there. */
const MASKED = [
  { what: 'the link door\'s own expiry check (the claim rule makes the same one first)',
    find: "                    && request.time < get(/databases/$(database)/documents/inviteLinks/$(request.resource.data.joinToken)).data.expiresAt\n", to: '' },
];

/* ------------------------------------------------------------------ half 1: the rules suites */
/* Every emu: suite in tools/gates.js that uses rules-unit-testing and reads ../firestore.rules. Read from the
   runner, so a rules suite added there is compared here without anyone remembering to. */
function rulesSuites() {
  const src = fs.readFileSync(path.join(ROOT, 'tools', 'gates.js'), 'utf8');
  const names = [...src.matchAll(/emu: 'node ([\w.-]+\.js)'/g)].map((m) => m[1]);
  const out = names.filter((n) => {
    const s = fs.readFileSync(path.join(__dirname, n), 'utf8');
    return s.includes("require('@firebase/rules-unit-testing')") && /path\.join\(__dirname, '\.\.', 'firestore\.rules'\)/.test(s);
  });
  for (const must of ['rules-test.js', 'household-guard.test.js', 'invite-family-rules.test.js', 'links-leave-rules.test.js', 'invite-link.test.js'])
    if (!out.includes(must)) throw new Error('the rules suite ' + must + ' is not found among the emulator tier\'s rules suites: the discovery in rulesSuites() has gone stale');
  return out;
}
/* The emulator suites this harness does NOT compare, by name, and why: every `emu:` entry in tools/gates.js that
   rulesSuites() leaves out. Printed at the end of every run so the gap is visible, not assumed. A suite that
   drives the emulator without rules-unit-testing (an admin SDK, a Worker, a REST call) never goes through the
   hook, so its answers are not compared here, however much it matters. */
function notCompared() {
  const src = fs.readFileSync(path.join(ROOT, 'tools', 'gates.js'), 'utf8');
  const compared = new Set(rulesSuites());
  const seen = new Set(), out = [];
  for (const m of src.matchAll(/name: '([\w.-]+)',\s*emu: 'node ([\w.-]+\.js)/g)) {
    const [, name, file] = m;
    if (compared.has(file) || seen.has(file)) continue;
    seen.add(file);
    let why = 'not read';
    try {
      const t = fs.readFileSync(path.join(__dirname, file), 'utf8');
      why = !t.includes("require('@firebase/rules-unit-testing')") ? 'does not use @firebase/rules-unit-testing, so the hook cannot see its answers'
        : 'does not read ../firestore.rules the way the hook swaps it';
    } catch (e) { why = 'file not found: ' + file; }
    out.push({ name, file, why });
  }
  return out;
}
function printNotCompared() {
  const list = notCompared();
  console.log('\nNOT COMPARED (emulator suites in tools/gates.js this harness does not run on the rules under test): ' + list.length);
  list.forEach((x) => console.log('  - ' + x.name + ' (' + x.file + '): ' + x.why));
}
function runSuite(suite, file) {
  return new Promise((res) => {
    const log = path.join(SCRATCH, suite + '.' + crypto.randomBytes(4).toString('hex') + '.jsonl');
    const env = Object.assign({}, process.env, { FIRESTORE_EMULATOR_HOST: EMU.host, RULES_EQ_LOG: log, RULES_EQ_FILE: file });
    const p = spawn(process.execPath, ['-r', HOOK, path.join(__dirname, suite)], { cwd: __dirname, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out = (out + d).slice(-6000); });
    p.stderr.on('data', (d) => { out = (out + d).slice(-6000); });
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {} }, 5 * 60000);
    p.on('exit', (code, signal) => {
      clearTimeout(timer);
      const rows = new Map(), reads = [];
      let lines = [];
      try { lines = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) {}
      for (const l of lines) { if (l.rulesRead) reads.push(l.sha); else if (rows.has(l.key)) rows.set(l.key, rows.get(l.key) + ' AND ' + l.got); else rows.set(l.key, l.kind + ' ' + l.got); }
      res({ exit: signal ? 'killed ' + signal : code, rows, reads, tail: out });
    });
  });
}
async function suitesHalf(file) {
  const out = {};
  for (const s of rulesSuites()) {
    await clearProject(SUITE_PROJECT);
    out[s] = await runSuite(s, file);
  }
  return out;
}

/* ------------------------------------------------------------------ half 2: the fuzz */
let F = null, firebase = null;
function fuzzLib() {
  if (!F) {
    F = require(path.join(ROOT, 'tools', 'fuzz_rules.js'));
    firebase = require(path.join(ROOT, 'test', 'node_modules', 'firebase', 'compat', 'app')).default;
  }
  return F;
}
const DAY = 86400000;
/* The two actors fuzz_rules does not have: N, signed in with a token that carries NO email at all, and M, whose
   token spells the invitee's address in mixed case (the rules lower() it; her docs are keyed lowercase). Both ask
   for the docs of i@x.test. `email: undefined` is no email claim, not an empty one. */
const EXTRA_ACTORS = {
  N: { uid: 'N', email: undefined, verified: false, docEmail: 'i@x.test' },
  M: { uid: 'M', email: 'I@X.Test', verified: true, docEmail: 'i@x.test' },
};
function actorOf(name) {
  if (EXTRA_ACTORS[name]) return EXTRA_ACTORS[name];
  const a = fuzzLib().ACTORS[name];
  return a ? Object.assign({ docEmail: a.email }, a) : null;
}
/* One random household write, built on fuzz_rules' world(k). Returns { actor, docs, run(db) }. */
function randomOp(r, k, force) {
  const { ACTORS, world } = fuzzLib();
  const FV = firebase.firestore.FieldValue, FP = firebase.firestore.FieldPath, TS = firebase.firestore.Timestamp;
  const w = world(k);
  const H = w.H, hp = 'households/' + H, hh = w.docs[hp];
  /* `force`: a FORCED op's choices, by name; anything it does not name is drawn as usual. */
  const F_ = force || {};
  const pick = (key, xs) => (key in F_ ? F_[key] : r.pick(xs));
  const chance = (key, p) => (key in F_ ? F_[key] : r() < p);
  const actor = pick('actor', ['I', 'I', 'I', 'U', 'S', 'S', 'R', 'C', 'O', 'O2', 'A', 'N', 'M']);
  const me = actorOf(actor), uid = me ? me.uid : 'A';
  const email = me ? me.docEmail : 'a@x.test';   // the lowercased address her docs are keyed by (the rules lower() hers)
  const variant = {};
  /* What she holds. */
  const legacy = variant.legacy = pick('legacy', ['none', 'here', 'here-owner', 'elsewhere', 'as-seeded']);
  if (legacy === 'none') delete w.docs['invites/' + email];
  else if (legacy !== 'as-seeded') w.docs['invites/' + email] = { householdId: legacy === 'elsewhere' ? 'Elsewhere' : H, role: legacy === 'here-owner' ? 'owner' : 'caregiver', invitedBy: 'O' };
  const family = variant.family = pick('family', ['none', 'none', 'caregiver', 'owner', 'names-elsewhere']);
  if (family !== 'none') w.docs['invites/' + email + '/from/' + H] = { householdId: family === 'names-elsewhere' ? 'Elsewhere' : H, role: family === 'owner' ? 'owner' : 'caregiver', invitedBy: 'O' };
  const row = variant.row = pick('row', ['none', 'caregiver', 'owner', 'as-seeded']);
  if (row === 'none') delete hh.pendingInvites[email];
  else if (row !== 'as-seeded') hh.pendingInvites[email] = { role: row, at: 1 };
  if (chance('flagged', 0.15)) { variant.flagged = true; hh.deleteAfter = w.now + 30 * DAY; hh.deletionRequestedBy = 'O'; if (r() < 0.5) { hh.members = {}; hh.memberInfo = {}; } }
  if (chance('noMembers', 0.03)) { variant.noMembers = true; delete hh.members; }
  /* The link in play. */
  const linkKind = variant.link = pick('link', ['live', 'live', 'used', 'exp', 'rowed', 'foreign', 'owner-role']);
  let token = w.tok.live, rowKey = w.tok.live;
  if (linkKind === 'used') token = rowKey = w.tok.used;
  if (linkKind === 'exp') token = rowKey = w.tok.exp;
  if (linkKind === 'rowed') { rowKey = 'row' + k; w.docs['inviteLinks/' + token].rowId = rowKey; hh.pendingLinks[rowKey] = { at: 1 }; }
  if (linkKind === 'foreign') { token = rowKey = 'tokF' + k; w.docs['inviteLinks/' + token] = { householdId: 'Elsewhere', role: 'caregiver', usedBy: null, expiresAt: TS.fromMillis(w.now + DAY) }; }
  if (linkKind === 'owner-role') { token = rowKey = 'tokOw' + k; hh.pendingLinks[rowKey] = { at: 1 }; w.docs['inviteLinks/' + token] = { householdId: H, role: 'owner', usedBy: null, expiresAt: TS.fromMillis(w.now + DAY) }; }
  /* The family already holds this joinToken (a link join whose token write changes nothing). */
  if (chance('heldToken', 0.1)) { variant.heldToken = true; hh.joinToken = token; }
  /* The household write. */
  const DEL = FV.delete();
  const who = () => r.pick([uid, 'C', 'O', 'O2', 'R', 'Q']);
  const EDITS = [
    () => [['members', who()], r.pick(['caregiver', 'owner', DEL])],
    () => [['memberInfo', who()], r.pick([{ name: 'x', role: 'caregiver' }, { name: 'x', role: 'owner' }, DEL])],
    () => [['memberInfo', who(), 'name'], 'Renamed'],
    () => [['formerMemberInfo', who()], r.pick([{ name: 'Gone' }, DEL])],
    () => [['pendingInvites', r.pick([email, 'i@x.test', 'u@x.test'])], r.pick([DEL, { role: 'owner', at: 2 }])],
    () => [['pendingLinks', r.pick([rowKey, w.tok.live, 'zz'])], DEL],
    () => [['joinToken'], r.pick([token, w.tok.live, w.tok.used, w.tok.exp, 'nope'])],
    () => [['deleteAfter'], r.pick([w.now + 30 * DAY, w.now + DAY, DEL, 1])],
    () => [['deletionRequestedBy'], r.pick([uid, 'O', DEL])],
    () => [['pro'], { active: true }],
    () => [['app', 'pregnancy'], { weeks: 3 }],
    () => [['app', 'settings', 'x'], 2],
    () => [['updatedAt'], 2],
    () => [['ownerId'], r.pick([uid, 'O'])],
    () => [['members'], {}],
    () => [['memberInfo'], {}],
  ];
  const ups = [];
  const clash = (p) => ups.some(([q]) => { const n = Math.min(p.length, q.length); for (let i = 0; i < n; i++) if (p[i] !== q[i]) return false; return true; });
  const put = (p, v) => { if (!clash(p)) ups.push([p, v]); };
  /* Three shapes. faithful: the batch the app sends for one door, made legitimate (her invite and row, or a live
     link), and then, more often than not, ONE thing changed, so each condition of each door is met and missed in
     turn. join: join-shaped writes on whatever world was drawn. edits: 1 to 4 edits of any household field. */
  const roll = r();
  const shape = variant.shape = F_.shape || (roll < 0.4 ? 'faithful' : roll < 0.7 ? 'join' : 'edits');
  const companions = variant.companions = [];
  if (shape === 'faithful') {
    const door = variant.door = pick('door', ['family', 'legacy', 'link', 'link']);
    /* A role field missing from the invite, the row, or both (the link: its own): a door answers it from the
       stored default 'caregiver', so the joiner's role is then the caregiver's. */
    const noRole = variant.noRole = pick('noRole', ['none', 'none', 'none', 'none', 'both', 'row', 'invite']);
    const role = 'role' in F_ && door !== 'link' ? F_.role : noRole !== 'none' && linkKind !== 'owner-role' ? 'caregiver' : door === 'link' ? (linkKind === 'owner-role' ? 'owner' : 'caregiver') : (r() < 0.8 ? 'caregiver' : 'owner');
    if (!hh.members) hh.members = { O: 'owner', O2: 'owner', C: 'caregiver' };
    delete hh.deleteAfter; delete hh.deletionRequestedBy;
    if (door === 'family') {
      w.docs['invites/' + email + '/from/' + H] = { householdId: H, role, invitedBy: 'O' };
      hh.pendingInvites[email] = { role, at: 1, perFamily: true };
    } else if (door === 'legacy') {
      w.docs['invites/' + email] = { householdId: H, role, invitedBy: 'O' };
      delete w.docs['invites/' + email + '/from/' + H];
      hh.pendingInvites[email] = { role, at: 1 };
    } else if (linkKind !== 'foreign' && linkKind !== 'owner-role') {
      w.docs['inviteLinks/' + token] = Object.assign({}, w.docs['inviteLinks/' + token], { usedBy: null, expiresAt: TS.fromMillis(w.now + DAY) });
      delete w.docs['inviteLinks/' + token].consumed;
    }
    if (door === 'link') { put(['joinToken'], token); put(['members', uid], role); put(['memberInfo', uid], { name: 'New', role }); put(['pendingLinks', rowKey], DEL); companions.push('claim'); }
    else {
      put(['pendingInvites', email], DEL); put(['members', uid], role); put(['memberInfo', uid], { name: 'New', role });
      if (door === 'family' || w.docs['invites/' + email + '/from/' + H]) companions.push('del-family');
      const lg = w.docs['invites/' + email];
      if (door === 'legacy' || (lg && lg.householdId === H)) companions.push('del-legacy');
    }
    if (noRole !== 'none') {
      const stripRow = noRole === 'both' || noRole === 'row', stripDoc = noRole === 'both' || noRole === 'invite';
      if (stripRow && hh.pendingInvites && hh.pendingInvites[email]) delete hh.pendingInvites[email].role;
      for (const d of ['invites/' + email + '/from/' + H, 'invites/' + email]) if (stripDoc && w.docs[d]) delete w.docs[d].role;
      if (door === 'link' && w.docs['inviteLinks/' + token]) delete w.docs['inviteLinks/' + token].role;
    }
    companions.push('pointer');
    if (chance('changed', 0.6)) {
      const at = (p) => ups.findIndex(([q]) => q.join('.') === p.join('.'));
      const drop = (p) => { const i = at(p); if (i >= 0) ups.splice(i, 1); };
      const flip = (x) => (x === 'owner' ? 'caregiver' : 'owner');
      const change = variant.change = pick('change', ['role', 'circle-role', 'no-circle', 'keep-invites', 'keep-row', 'no-claim', 'claim-for-other',
        'flagged', 'row-role', 'no-row', 'extra-edit', 'spent-link', 'expired-link', 'another-family', 'no-pointer']);
      if (change === 'role') ups[at(['members', uid])][1] = flip(role);
      if (change === 'circle-role') ups[at(['memberInfo', uid])][1] = { name: 'New', role: flip(role) };
      if (change === 'no-circle') drop(['memberInfo', uid]);
      if (change === 'keep-invites') { const dels = companions.filter((c) => c.startsWith('del-')); if (dels.length) companions.splice(companions.indexOf(r.pick(dels)), 1); }
      if (change === 'keep-row') { drop(['pendingInvites', email]); drop(['pendingLinks', rowKey]); }
      if (change === 'no-claim' && companions.includes('claim')) companions.splice(companions.indexOf('claim'), 1);
      if (change === 'claim-for-other' && companions.includes('claim')) companions[companions.indexOf('claim')] = 'claim-for-other';
      if (change === 'flagged') { hh.deleteAfter = w.now + 30 * DAY; hh.deletionRequestedBy = 'O'; }
      if (change === 'row-role' && hh.pendingInvites[email]) hh.pendingInvites[email].role = flip(hh.pendingInvites[email].role);
      if (change === 'no-row') delete hh.pendingInvites[email];
      if (change === 'extra-edit') { const [p, v] = r.pick(EDITS)(); put(p, v); }
      if (change === 'spent-link' && w.docs['inviteLinks/' + token]) Object.assign(w.docs['inviteLinks/' + token], { usedBy: 'Z', consumed: true });
      if (change === 'expired-link' && w.docs['inviteLinks/' + token]) w.docs['inviteLinks/' + token].expiresAt = TS.fromMillis(w.now - 1000);
      if (change === 'another-family') { for (const d of ['invites/' + email + '/from/' + H, 'invites/' + email]) if (w.docs[d]) w.docs[d].householdId = 'Elsewhere'; if (w.docs['inviteLinks/' + token]) w.docs['inviteLinks/' + token].householdId = 'Elsewhere'; }
      if (change === 'no-pointer') companions.splice(companions.indexOf('pointer'), 1);
    }
  } else if (shape === 'join') {
    const role = r() < 0.8 ? 'caregiver' : 'owner';
    put(['members', uid], role);
    if (r() < 0.9) put(['memberInfo', uid], { name: 'New', role: r() < 0.9 ? role : (role === 'owner' ? 'caregiver' : 'owner') });
    const door = variant.door = pick('door', ['email', 'link', 'link', 'both']);
    if ((door === 'email' || door === 'both') && r() < 0.85) put(['pendingInvites', email], DEL);
    if (door === 'link' || door === 'both') { put(['joinToken'], token); if (r() < 0.85) put(['pendingLinks', r() < 0.9 ? rowKey : w.tok.live], DEL); }
    if (r() < 0.25) { const [p, v] = r.pick(EDITS)(); put(p, v); }
  } else {
    for (let i = 1 + r.int(4); i > 0; i--) { const [p, v] = r.pick(EDITS)(); put(p, v); }
  }
  if (shape !== 'faithful') {
    if (r() < 0.45) companions.push('del-legacy');
    if (r() < 0.45) companions.push('del-family');
    if (r() < 0.5) companions.push(r() < 0.85 ? 'claim' : 'claim-for-other');
    if (r() < 0.3) companions.push('pointer');
  }
  /* Stored data of the wrong type or shape, applied last so the writes above were built on a sound family. A rule
     that reads a field it assumes is there has to answer, the same on both files, when it is not. */
  if (chance('typed', 0.15)) {
    const inv = ['invites/' + email + '/from/' + H, 'invites/' + email].filter((d) => w.docs[d]);
    const lnk = w.docs['inviteLinks/' + token];
    const typed = variant.typed = pick('typedKind', ['invites-null', 'invites-list', 'row-not-map', 'invite-no-household', 'invite-no-role', 'link-no-usedby', 'link-no-expires']);
    if (typed === 'invites-null') hh.pendingInvites = null;
    if (typed === 'invites-list') hh.pendingInvites = [];
    if (typed === 'row-not-map') hh.pendingInvites = Object.assign({}, hh.pendingInvites, { [email]: r.pick(['pending', 7, true, null]) });
    if (typed === 'invite-no-household') inv.forEach((d) => { delete w.docs[d].householdId; });
    if (typed === 'invite-no-role') inv.forEach((d) => { delete w.docs[d].role; });
    if (typed === 'link-no-usedby' && lnk) delete lnk.usedBy;
    if (typed === 'link-no-expires' && lnk) delete lnk.expiresAt;
  }
  const withHousehold = shape === 'faithful' || r() < 0.95;
  /* How the household write is sent: an update (what the app does), a set that replaces the document, a set-merge,
     a transaction that reads the household first, or the same edits split over two writes in one batch. */
  const via = variant.via = pick('via', ['update', 'update', 'update', 'update', 'set', 'set-merge', 'transaction', 'two-writes']);
  const nest = (list) => { const o = {}; for (const [pth, v] of list) { let c = o; pth.slice(0, -1).forEach((kk) => { c = c[kk] = c[kk] || {}; }); c[pth[pth.length - 1]] = v; } return o; };
  const applied = () => {   // the whole household after the edits, for a set that replaces it
    const o = JSON.parse(JSON.stringify(hh));
    for (const [pth, v] of ups) {
      let c = o;
      pth.slice(0, -1).forEach((kk) => { if (!c[kk] || typeof c[kk] !== 'object') c[kk] = {}; c = c[kk]; });
      if (v === DEL) delete c[pth[pth.length - 1]]; else c[pth[pth.length - 1]] = v;
    }
    return o;
  };
  const fieldArgs = (list) => list.flatMap(([pth, v]) => [new FP(...pth), v]);
  const writeHousehold = (db, w_) => {   // w_: a batch or a transaction (both have update, set, delete)
    if (!(withHousehold && ups.length)) return;
    if (via === 'set') w_.set(db.doc(hp), applied());
    else if (via === 'set-merge') w_.set(db.doc(hp), nest(ups), { merge: true });
    else if (via === 'two-writes') {
      const cut = Math.max(1, ups.length >> 1);
      w_.update(db.doc(hp), ...fieldArgs(ups.slice(0, cut)));
      w_.update(db.doc(hp), ...fieldArgs(ups.length > 1 ? ups.slice(cut) : ups));
    } else w_.update(db.doc(hp), ...fieldArgs(ups));
  };
  const writeRest = (db, b, before) => {
    if (before) {
      if (companions.includes('claim')) b.update(db.doc('inviteLinks/' + token), { usedBy: uid, consumed: true });
      if (companions.includes('claim-for-other')) b.update(db.doc('inviteLinks/' + token), { usedBy: 'Z', consumed: true });
    } else {
      if (companions.includes('del-legacy')) b.delete(db.doc('invites/' + email));
      if (companions.includes('del-family')) b.delete(db.doc('invites/' + email + '/from/' + H));
      if (companions.includes('pointer')) b.set(db.doc('users/' + uid), { householdId: H });
    }
  };
  const run = (db) => {
    if (via === 'transaction') {
      return db.runTransaction(async (t) => {
        if (withHousehold) await t.get(db.doc(hp));
        writeRest(db, t, true); writeHousehold(db, t); writeRest(db, t, false);
      });
    }
    const b = db.batch();
    writeRest(db, b, true); writeHousehold(db, b); writeRest(db, b, false);
    return b.commit();
  };
  return { actor, docs: w.docs, run, variant, writes: (withHousehold ? ups.map(([p]) => p.join('.')) : []).concat(companions) };
}
/* Ops that always run first, whatever the seed, because a staged edit that drops a default (DEFAULT_MUTANTS) or a
   check (MASKED) is only seen by a write that needs it. Each is a faithful join through one door by someone who
   holds exactly what it needs, with `plain` choices pinned so nothing else varies. `expect` is what this tree's
   rules answer; the self-test fails if they answer anything else, so a seed that stopped reaching its door cannot
   pass for coverage. `expect` is read from the tree only when no other file is compared (the self-test). */
const PLAIN = { actor: 'I', shape: 'faithful', legacy: 'none', family: 'none', row: 'as-seeded', link: 'live', flagged: false, noMembers: false, heldToken: false, typed: false, via: 'update', changed: false, noRole: 'none', role: 'caregiver' };
const FORCED = [
  { name: 'family door, no role on its invite or its row', expect: 'allowed', f: { door: 'family', noRole: 'both' } },
  { name: 'family door, no role on its row only', expect: 'allowed', f: { door: 'family', noRole: 'row' } },
  { name: 'family door, no role on its invite only', expect: 'allowed', f: { door: 'family', noRole: 'invite' } },
  { name: 'address-keyed door, no role on its invite', expect: 'allowed', f: { door: 'legacy', noRole: 'invite' } },
  { name: 'link door, no role on its link', expect: 'allowed', f: { door: 'link', noRole: 'both', actor: 'S' } },
  { name: 'link door, the family already holds that joinToken', expect: null, f: { door: 'link', actor: 'S', heldToken: true } },
  { name: 'link door, an expired link', expect: 'denied', f: { door: 'link', actor: 'S', changed: true, change: 'expired-link' } },
  { name: 'link door, a link with no expiresAt', expect: 'denied', f: { door: 'link', actor: 'S', typed: true, typedKind: 'link-no-expires' } },
  { name: 'family door, joined as a mixed-case address', expect: 'allowed', f: { door: 'family', actor: 'M' } },
  { name: 'family door, a token with no email', expect: 'denied', f: { door: 'family', actor: 'N' } },
  { name: 'family door, set-merge', expect: null, f: { door: 'family', via: 'set-merge' } },
  { name: 'family door, a transaction', expect: null, f: { door: 'family', via: 'transaction' } },
  { name: 'family door, two household writes in one batch', expect: null, f: { door: 'family', via: 'two-writes' } },
  { name: 'family door, pendingInvites null', expect: null, f: { door: 'family', typed: true, typedKind: 'invites-null' } },
].map((x) => ({ name: x.name, expect: x.expect, f: Object.assign({}, PLAIN, x.f) }));
async function seedDocs(env, docs) {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore(), b = db.batch();
    for (const [p, d] of Object.entries(docs)) b.set(db.doc(p), d);
    await b.commit();
  });
}
async function ask(env, actor, run) {
  const a = actorOf(actor);
  const claims = a && (a.email === undefined ? { email_verified: a.verified } : { email: a.email, email_verified: a.verified });
  const ctx = a ? env.authenticatedContext(a.uid, claims) : env.unauthenticatedContext();
  const db = ctx.firestore();
  let got, code = null;
  try { await run(db); got = 'allowed'; } catch (e) { code = (e && e.code) || String(e).slice(0, 80); got = code === 'permission-denied' ? 'denied' : 'error:' + code; }
  finally {
    const app = ctx.app; ctx.destroyed = true; ctx.app = undefined;
    if (env.contexts && env.contexts.delete) env.contexts.delete(ctx);
    if (app) await app.delete().catch(() => {});
  }
  return got;
}
/* Both halves of the fuzz against ONE rules text, returning op -> answer. The same seed gives the same ops. */
async function fuzzHalf(text, project, sweepOn) {
  const L = fuzzLib();
  const quiet = console.warn; console.warn = () => {};
  const box = { env: await L.makeEnv(project, text) };
  const out = { sweep: new Map(), random: new Map(), meta: new Map(), kind: new Map() };
  try {
    let n = 0;
    const tick = async () => { if (++n % L.RECYCLE === 0) box.env = await L.recycled(box.env); };
    if (sweepOn) {
      const plan = L.opsFor(SEED);
      for (let k = 0; k < plan.sweepLen; k++) {
        const [ti, actor] = plan.next(k);
        const v = await L.runOp(box.env, k, ti, actor);
        out.sweep.set('sweep#' + k + ' ' + L.T[ti].id + ' as ' + actor, v.got ? 'allowed' : (v.code ? 'error:' + v.code : 'denied'));
        await tick();
      }
    }
    const r = L.rng(SEED);
    for (let k = 0; k < FUZZ_N; k++) {
      const op = randomOp(r, 100000 + k, k < FORCED.length ? FORCED[k].f : undefined);
      await seedDocs(box.env, op.docs);
      const key = 'random#' + k;
      out.random.set(key, await ask(box.env, op.actor, op.run));
      out.meta.set(key, op.actor + ' ' + JSON.stringify(op.variant) + ' writes ' + op.writes.join(', '));
      out.kind.set(key, op.actor + ' ' + (op.variant.shape === 'edits' ? 'edits' : op.variant.shape + ' ' + op.variant.door + (op.variant.change ? ' changed' : '')));
      if ((k + 1) % 1000 === 0) console.log('    ' + (k + 1) + ' random writes asked');
      await tick();
    }
  } finally { console.warn = quiet; await box.env.cleanup(); }
  return out;
}

/* ------------------------------------------------------------------ comparing */
async function runAll(label, text, only) {
  const fuzzOnly = !!(only && only.fuzzOnly);   // staged edits that need no re-run of the suites or the sweep
  const t0 = Date.now();
  const file = rulesFile(label.replace(/\W+/g, '-'), text);
  console.log('\n' + label + ' (sha ' + sha(text) + '): the rules suites...');
  const suites = fuzzOnly ? {} : await suitesHalf(file);
  for (const [s, r] of Object.entries(suites)) {
    const allowed = [...r.rows.values()].filter((v) => /allowed/.test(v)).length;
    console.log('  ' + s.padEnd(30) + ' exit ' + r.exit + ', ' + r.rows.size + ' rows (' + allowed + ' allowed, ' + (r.rows.size - allowed) + ' not)' + (r.reads.length ? '' : ', NEVER READ ITS RULES THROUGH THE HOOK'));
  }
  const sweepOn = SWEEP && !fuzzOnly;
  console.log('  the fuzz: ' + (sweepOn ? 'fuzz_rules\' whole sweep and ' : '') + FUZZ_N + ' random household writes, seed ' + SEED + '...');
  const fuzz = await fuzzHalf(text, 'demo-eq-' + sha(label + text).slice(0, 8), sweepOn);
  const tally = (m) => { const a = [...m.values()].filter((v) => v === 'allowed').length; return m.size + ' ops (' + a + ' allowed, ' + (m.size - a) + ' not)'; };
  if (sweepOn) console.log('  sweep:  ' + tally(fuzz.sweep));
  console.log('  random: ' + tally(fuzz.random) + ' in ' + Math.round((Date.now() - t0) / 1000) + ' s for this file');
  /* Which doors the random writes opened, so a run that only ever met refusals cannot pass for a test of the joins. */
  const opened = {};
  for (const [k, v] of fuzz.random) if (v === 'allowed') { const w = fuzz.kind.get(k); opened[w] = (opened[w] || 0) + 1; }
  console.log('  allowed: ' + Object.entries(opened).sort((x, y) => y[1] - x[1]).map(([w, n]) => w + ' ' + n).join(', '));
  return { label, sha: sha(text), suites, fuzz, fuzzOnly };
}
const srcLine = (key) => {
  const m = key.match(/^([\w.-]+\.js):(\d+):/);
  if (!m) return '';
  try { return fs.readFileSync(path.join(__dirname, m[1]), 'utf8').split('\n')[Number(m[2]) - 1].trim().slice(0, 150); } catch (e) { return ''; }
};
/* Every difference between two runs, by half. */
function diff(a, b) {
  const d = { suites: [], fuzz: [] };
  for (const s of b.fuzzOnly || a.fuzzOnly ? [] : Object.keys(a.suites)) {
    const x = a.suites[s], y = b.suites[s];
    if (!y) { d.suites.push(s + ': not run on ' + b.label); continue; }
    if (String(x.exit) !== String(y.exit)) d.suites.push(s + ': exit ' + x.exit + ' on ' + a.label + ', ' + y.exit + ' on ' + b.label);
    if (!x.reads.length || x.reads.some((h) => h !== a.sha)) d.suites.push(s + ': on ' + a.label + ' it did not read the rules under test through the hook (' + JSON.stringify(x.reads) + ')');
    if (!y.reads.length || y.reads.some((h) => h !== b.sha)) d.suites.push(s + ': on ' + b.label + ' it did not read the rules under test through the hook (' + JSON.stringify(y.reads) + ')');
    for (const k of new Set([...x.rows.keys(), ...y.rows.keys()])) {
      const u = x.rows.get(k), v = y.rows.get(k);
      if (u !== v) d.suites.push(s + ' ' + k + ': ' + (u || 'no such row') + ' vs ' + (v || 'no such row') + '  | ' + srcLine(k));
    }
  }
  for (const half of b.fuzzOnly || a.fuzzOnly ? ['random'] : ['sweep', 'random']) {
    const x = a.fuzz[half], y = b.fuzz[half];
    for (const k of new Set([...x.keys(), ...y.keys()])) {
      if (x.get(k) !== y.get(k)) d.fuzz.push(k + ': ' + (x.get(k) || 'not asked') + ' vs ' + (y.get(k) || 'not asked') + (a.fuzz.meta.get(k) ? '  | ' + a.fuzz.meta.get(k) : ''));
    }
  }
  return d;
}
const rowsOf = (run) => Object.values(run.suites).reduce((n, s) => n + s.rows.size, 0);
function report(d, a, b) {
  const n = d.suites.length + d.fuzz.length;
  console.log('\n' + a.label + ' vs ' + b.label + ': ' + rowsOf(a) + ' suite rows, ' + (a.fuzz.sweep.size + a.fuzz.random.size) + ' fuzz ops; ' +
    d.suites.length + ' difference(s) in the suites, ' + d.fuzz.length + ' in the fuzz');
  d.suites.slice(0, 40).forEach((x) => console.log('  DIFF suites ' + x));
  d.fuzz.slice(0, 40).forEach((x) => console.log('  DIFF fuzz ' + x));
  if (d.suites.length > 40 || d.fuzz.length > 40) console.log('  (' + (n - Math.min(40, d.suites.length) - Math.min(40, d.fuzz.length)) + ' more)');
  return n;
}

/* ------------------------------------------------------------------ main */
(async () => {
  const t0 = Date.now();
  await startEmulator();
  let pass;
  try {
    if (SELF_TEST) {
      const tree = fs.readFileSync(TREE_RULES, 'utf8');
      const mutant = mutate(tree);
      console.log('rules-equivalence self-test: this tree\'s firestore.rules against itself (must be zero differences), then against a staged edit: ' + MUTANT.what + ' (both halves must see it)');
      const base = await runAll('firestore.rules', tree);
      const again = await runAll('firestore.rules again', tree);
      const staged = await runAll('the staged edit', mutant);
      const dc = diff(base, again), nc = report(dc, base, again);
      const dm = diff(base, staged); report(dm, base, staged);
      const okControl = nc === 0, okSuites = dm.suites.length > 0, okFuzz = dm.fuzz.length > 0;
      const allowsSeen = [...base.fuzz.random.values()].filter((v) => v === 'allowed').length;
      console.log('\n  ' + (okControl ? 'ok  ' : 'FAIL') + ' control: the same rules twice give the same answer to every row and op' + (okControl ? '' : ' (' + nc + ' differences: the harness is not deterministic, so it cannot vouch for anything)'));
      console.log('  ' + (okSuites ? 'ok  ' : 'FAIL') + ' the suites half sees the staged edit (' + dm.suites.length + ' rows)');
      console.log('  ' + (okFuzz ? 'ok  ' : 'FAIL') + ' the fuzz half sees the staged edit (' + dm.fuzz.length + ' ops)');
      /* Every door must open at least once in the random writes, or the fuzz is testing only refusals there. */
      const doorsOpen = ['family', 'legacy', 'link'].map((d) => [d, [...base.fuzz.random].filter(([k, v]) => v === 'allowed' && / faithful /.test(base.fuzz.kind.get(k)) && base.fuzz.kind.get(k).split(' ')[2] === d).length]);
      const okAllows = allowsSeen > 0 && doorsOpen.every(([, n]) => n > 0);
      console.log('  ' + (okAllows ? 'ok  ' : 'FAIL') + ' the random writes open every join door (' + doorsOpen.map(([d, n]) => d + ' ' + n).join(', ') + '; ' + allowsSeen + ' of ' + base.fuzz.random.size + ' allowed in all), so they test doors that open, not only refusals');
      /* The forced seeds must reach their doors, or the staged edits below prove nothing. */
      const forcedBad = FORCED.map((f, i) => [f, base.fuzz.random.get('random#' + i)]).filter(([f, got]) => f.expect && got !== f.expect);
      const okForced = forcedBad.length === 0;
      console.log('  ' + (okForced ? 'ok  ' : 'FAIL') + ' the ' + FORCED.length + ' forced ops get the answer this tree gives them' + (okForced ? '' : ': ' + forcedBad.map(([f, got]) => f.name + ' is ' + got + ', not ' + f.expect).join('; ')));
      /* Staged edits that drop a stored default: each must change an answer the fuzz asks. */
      let okDefaults = true;
      for (const m of DEFAULT_MUTANTS) {
        const run = await runAll('staged: ' + m.what, mutate(tree, m), { fuzzOnly: true });
        const dd = diff(base, run);
        const seen = dd.fuzz.length > 0;
        okDefaults = okDefaults && seen;
        console.log('  ' + (seen ? 'ok  ' : 'FAIL') + ' the fuzz sees "' + m.what + '" (' + dd.fuzz.length + ' ops)' + (seen ? '' : ': no seed with the role field missing reaches it'));
      }
      /* A masked check: dropping it must change nothing the fuzz asks, and the ops that would show it must be asked. */
      let okMasked = true;
      for (const m of MASKED) {
        const run = await runAll('staged: ' + m.what, mutate(tree, m), { fuzzOnly: true });
        const dd = diff(base, run);
        const same = dd.fuzz.length === 0;
        okMasked = okMasked && same;
        console.log('  ' + (same ? 'ok  ' : 'FAIL') + ' dropping ' + m.what + ' changes ' + dd.fuzz.length + ' answers' + (same ? ' (masked, as its comment says)' : ': it is NOT masked now; read these and re-decide whether it is a second lock or the only one'));
        dd.fuzz.slice(0, 10).forEach((x) => console.log('      DIFF ' + x));
      }
      pass = okControl && okSuites && okFuzz && okAllows && okForced && okDefaults && okMasked;
      printNotCompared();
      console.log('\n' + Math.round((Date.now() - t0) / 1000) + ' s');
      console.log(pass ? 'RULES-EQUIVALENCE SELF-TEST: PASS' : 'RULES-EQUIVALENCE SELF-TEST: FAIL');
    } else {
      const oldSpec = arg('old', null);
      if (!oldSpec) throw new Error('say which rules to compare against: --old=<git ref or file> (or --self-test)');
      const o = rulesFrom(oldSpec), nw = rulesFrom(arg('new', TREE_RULES));
      console.log('rules-equivalence: ' + o.label + ' (sha ' + sha(o.text) + ') against ' + nw.label + ' (sha ' + sha(nw.text) + ')' + (o.text === nw.text ? ': THE SAME TEXT' : ''));
      const a = await runAll('old ' + o.label, o.text);
      const b = await runAll('new ' + nw.label, nw.text);
      const n = report(diff(a, b), a, b);
      const bad = Object.entries(b.suites).filter(([, r]) => r.exit !== 0).map(([s]) => s);
      if (bad.length) console.log('  suites red on the new rules: ' + bad.join(', '));
      pass = n === 0 && !bad.length;
      printNotCompared();
      console.log('\n' + Math.round((Date.now() - t0) / 1000) + ' s');
      console.log(pass ? 'RULES-EQUIVALENCE: EQUIVALENT' : 'RULES-EQUIVALENCE: DIFFERENT');
    }
  } finally { await stopEmulator(); if (SCRATCH) try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (e) {} }
  process.exit(pass ? 0 : 1);
})().catch(async (e) => { console.error('RULES-EQUIVALENCE: CRASH ' + (e && e.stack || e)); try { await stopEmulator(); } catch (x) {} process.exit(2); });
