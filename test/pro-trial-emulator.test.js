/* The Pro trial, end to end and offline: checkout -> the Lemon Squeezy webhooks -> every phone in the family.
 * (docs ADR-001 item 7: "the trial path tested end to end against the billing Worker in test mode". The hosted
 * Lemon Squeezy checkout page itself stays a manual step; everything either side of it is here.)
 *
 * The REAL Worker (workers/pro-billing/worker-lemonsqueezy.js, its real fetch handler, run in Node) writes to a
 * REAL Firestore (the emulator, real rules for the app), and the REAL app client (app/store-firebase.js and the
 * Firebase SDK it ships) runs on two phones, one browser context each, both at 390px. Lemon Squeezy is never
 * called: its API is recorded and answered with fixed fakes, and every key and secret is made at run time.
 *
 *   J  the join. The owner asks /checkout for the trial and the request the Worker sends Lemon Squeezy is read
 *      back: its custom.hid is the owner's household, and it asks for the variant the Worker is configured with.
 *      Every webhook below carries exactly that echoed value as meta.custom_data.hid (never an id typed here), and
 *      the write it causes lands on that household and on no other (a bystander household is seeded beside it).
 *      The app is run with selling switched on in a temp copy (PRO_SELLING is false in code until go-live), its
 *      checkout address a stub that records the request: the phone's "Start 7-day free trial" button is pressed and
 *      what it sends (the household, plan annual) is read back. J7, at the very end, re-checks the bystander.
 *   W  the Worker half, Lemon Squeezy:
 *      W2 refusals (twice: before any plan exists, and again with a plan on): no X-Signature, a signature made
 *         with another secret, a body changed after signing, an empty secret in the Worker's env, a header that is
 *         only the first half of the right signature. Each answers 400 and leaves the household document exactly as it was (the whole pro map and updateTime).
 *      W1 a signed subscription_created, on_trial, seven days out: households/{hid}.pro reads back active, trialing,
 *         until = renews_at, the subscription and customer from the payload, and every other field of the
 *         household (members, memberInfo, a seeded ordinary field, all of it) is identical before and after.
 *         W1 is the companion that proves the write path works, so W2's "unchanged" can be trusted.
 *         Every signed body is written the way Lemon Squeezy writes it ("\/" for each slash), so the signature is
 *         only right for the bytes as received, and a Worker that re-encodes the body refuses every real webhook.
 *      W3 the trial converts (subscription_updated, active, a year out): still active, until moved. A payment
 *         event (an invoice, not a subscription) is acknowledged and changes nothing.
 *      W4 cancelled, ends_at in the future: Pro stays until ends_at.
 *      W5 expired, ends_at past the app's 3-day grace: Pro is off.
 *      W6 a table: every status Lemon Squeezy has (and one it does not) on each side of its time (paid until an hour
 *         ahead / an hour ago / no end date; expired with ends_at ahead), each row read back for active, status and
 *         until, and a body laid out another way (indented) accepted as signed. status never says "no Pro" while
 *         active says Pro: ops and the admin directory read status, the app reads active.
 *      W7 delivery order and repeats. Lemon Squeezy retries a failed delivery, so an older event can arrive after a newer
 *         one: a late past_due from before a renewal (still active, the newer until) and a late active from before an
 *         expiry (still off), each read back from the emulator with the document's updateTime unchanged; the same event
 *         delivered twice (the same pro map, eventAt included); a webhook for a household that does not exist (200, the
 *         document still does not exist on the server, and the Worker's log names the household); two different events
 *         with the same time (Lemon Squeezy counts whole seconds, and so do this gate's times: the later delivery
 *         wins); a plan that ended, delivered late (expired, cancelled); an event with no readable updated_at (written,
 *         the household keeps its time, and the timed events are still ordered around it); a household with no time at
 *         all (any timed event writes over it); and the race, staged deterministically: the Worker's read
 *         is answered, THEN a second delivery writes (a newer one, which the Worker must see on its second read and
 *         leave alone; an older one, which it must write over; and a stream of them, after which it must give up with a
 *         non-2xx so Lemon Squeezy retries). Both phones stay Pro after the late older event.
 *   G  the grace the app gives a failed renewal: a plan that comes back, then a payment that fails. Two and a half
 *      days late the family keeps Pro; three and a half days late (either side of the 3-day line) the Worker still says
 *      active (past_due is a plan to be fixed) and it is the app that turns Pro off. The "Then vs Now" card is compared word for word, not for the absence of a word.
 *   A  the app half, on both phones, with no reload: before W1 isPro() is false on the owner's phone and the
 *      caregiver's; refused webhooks change nothing; after W1 both are Pro within a bounded wait (one plan covers
 *      the family) and a surface a parent can read changes (Album > Memories > "Then vs Now" loses its "1 free"
 *      count); W3 and W4 keep it; W5 takes it away live and the count comes back; G keeps and then ends it.
 *      Neither phone is the iPhone app path (proHidden() is false) and cubby-pro-dev is not set, or isPro() would
 *      mean nothing.
 *
 *   node test/pro-trial-emulator.test.js [<workers dir>]     grade another tree's Workers (the red control: the
 *                                                            Worker before the cancel fix must go red at W4)
 *   node test/pro-trial-emulator.test.js --self-test          each mutant below, on a temp copy, must turn its named
 *                                                            assertion red; an unmutated control passes first
 *
 * Env: PRO_TRIAL_WORKERS (same as the argument), PRO_TRIAL_TREE (serve another tree's app), PRO_TRIAL_NO_BROWSER=1
 * (sections J, W and G only), PRO_TRIAL_JOBS (self-test parallelism, default 3), RULES_FILE, CHROME_PATH. Ports: FS_PORT, AUTH_PORT, WEB_PORT, HUB_PORT, LOG_PORT,
 * WS_PORT, CK_PORT; a port not given is picked free from 20000-32000.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const nodeCrypto = require('crypto');
const { spawn, spawnSync, execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const ARGV = process.argv.slice(2);
const SELF_TEST = ARGV.includes('--self-test');
const PICK = ARGV.find((a) => !a.startsWith('--')) || process.env.PRO_TRIAL_WORKERS;
const WORKERS_DIR = PICK ? path.resolve(PICK) : path.join(ROOT, 'workers', 'pro-billing');
const TREE = process.env.PRO_TRIAL_TREE ? path.resolve(process.env.PRO_TRIAL_TREE) : ROOT;
const NO_BROWSER = process.env.PRO_TRIAL_NO_BROWSER === '1';
const SELF_JOBS = Math.max(1, Number(process.env.PRO_TRIAL_JOBS) || 3); // mutants run this many at a time
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const EXEC_PROJECT = 'demo-cubby-protrial';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const PORT_NAMES = ['FS_PORT', 'AUTH_PORT', 'WEB_PORT', 'HUB_PORT', 'LOG_PORT', 'WS_PORT', 'CK_PORT'];
const DECOY = 'hDecoyNeighbour'; // a bystander household: the write must never land on it

let pass = 0, fail = 0;
const ok = (id, n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + id + ' ' + n); }
  else { fail++; console.log('  FAIL ' + id + ' ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 700) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});
const finish = (label) => {
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? label + ': FAIL' : label + ': PASS');
  process.exit(fail ? 1 : 0);
};

/* ---------- ports: free ones from 20000-32000 when the runner did not hand them over ---------- */
const HOSTS = [undefined, '0.0.0.0', '127.0.0.1', '::1'];
const freeOn = (port, host) => new Promise((res) => {
  const s = net.createServer();
  s.once('error', (e) => res(e.code === 'EAFNOSUPPORT' || e.code === 'EADDRNOTAVAIL'));
  s.listen(host === undefined ? { port } : { port, host }, () => s.close(() => res(true)));
});
async function isFree(port) { for (const h of HOSTS) if (!(await freeOn(port, h))) return false; return true; }
async function ensurePorts() {
  const taken = [];
  for (const n of PORT_NAMES) {
    if (Number(process.env[n])) { taken.push(Number(process.env[n])); continue; }
    for (let i = 0; i < 400; i++) {
      const p = 20000 + Math.floor(Math.random() * 12000);
      if (!taken.includes(p) && await isFree(p)) { process.env[n] = String(p); taken.push(p); break; }
    }
    if (!process.env[n]) throw new Error('no free port for ' + n + ' in 20000-32000');
  }
}

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
async function outer() {
  await ensurePorts();
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-protrial-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: { firestore: { port: Number(process.env.FS_PORT), websocketPort: Number(process.env.WS_PORT) }, auth: { port: Number(process.env.AUTH_PORT) },
      hub: { port: Number(process.env.HUB_PORT) }, logging: { port: Number(process.env.LOG_PORT) }, ui: { enabled: false } }
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { PRO_TRIAL_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  if (PICK) env.PRO_TRIAL_WORKERS = WORKERS_DIR;
  try {
    execFileSync(firebaseBin, [
      'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}`
    ], { cwd: scratch, env, stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
}

/* ---------- self-test: every mutant on a temp copy ---------- */
const WK = 'worker-lemonsqueezy.js';
const MUTANTS = [
  { id: 'M1', what: 'the signature check always says yes (verifyLemonSig returns true)', worker: [[
    'async function verifyLemonSig(payload, header, secret) {', 'async function verifyLemonSig(payload, header, secret) {\n  return true;']], red: ['W2a', 'W2b', 'W2c', 'W2d'], browser: false },
  { id: 'M1b', what: 'an empty secret in the Worker\'s env is no longer refused', worker: [['if (!header || !secret) return false;', 'if (!header) return false;']], red: ['W2d'], browser: false },
  { id: 'M1c', what: 'the signature is computed but its comparison always passes', worker: [['return diff === 0;', 'return true;']], red: ['W2b', 'W2c'], browser: false },
  { id: 'M2', what: 'on_trial is mapped to canceled', worker: [["on_trial: 'trialing'", "on_trial: 'canceled'"]], red: ['W1b', 'W1c', 'A3'], browser: true },
  { id: 'M3', what: 'the updateMask is dropped (a whole-document write)', worker: [["updateMask: { fieldPaths: ['pro'] },", '']], red: ['W1g'], browser: false },
  { id: 'M4', what: 'the webhook takes the household from a constant, not from the echo', worker: [[
    'const hid = event.meta && event.meta.custom_data && event.meta.custom_data.hid;', "const hid = '" + DECOY + "';"]], red: ['J5', 'J6'], browser: false },
  { id: 'M4b', what: 'the checkout sends a constant household, not the owner\'s', worker: [['custom: { hid: who.hid }', "custom: { hid: '" + DECOY + "' }"]], red: ['J3'], browser: false },
  { id: 'M5', what: 'the cancel fix is reverted (a cancelled plan loses Pro at once)', worker: [
    ['const runsOn = endsAt > Date.now();', 'const runsOn = false;']], red: ['W4b', 'W6f', 'A5'], browser: true },
  { id: 'M6', what: 'store-firebase.js does not set LL.pro from the household', app: ['app/store-firebase.js', [['window.LL.pro = d.pro || null;', 'window.LL.pro = null;']]], red: ['A3'], browser: true },
  { id: 'M6b', what: 'the app reads a different field than the Worker writes (isPro reads .activeNow)', app: ['app/index.html', [['if(!p || !p.active) return false;', 'if(!p || !p.activeNow) return false;']]], red: ['A3'], browser: true },
  { id: 'WM1', what: 'the signature is checked against the body re-encoded, not the bytes as received', worker: [[
    'if (!(await verifyLemonSig(payload, sig, env.LS_WEBHOOK_SECRET))) {', 'if (!(await verifyLemonSig(JSON.stringify(JSON.parse(payload)), sig, env.LS_WEBHOOK_SECRET))) {']], red: ['W1a', 'W6l'], browser: false },
  { id: 'WM6', what: 'a header that is only the start of the right signature is accepted (only its length is compared)', worker: [
    ['if (hex.length !== header.length) return false;', ''], ['for (let i = 0; i < hex.length; i++) diff', 'for (let i = 0; i < header.length; i++) diff']], red: ['W2i', 'W2j'], browser: false },
  { id: 'WM2', what: 'a cancelled plan keeps Pro whatever ends_at says (the end is never looked at)', worker: [['const runsOn = endsAt > Date.now();', 'const runsOn = cancelled;']], red: ['W6g', 'W6h'], browser: false },
  { id: 'WM3', what: 'an expired plan keeps Pro for three more days', worker: [[
    'const active = runsOn ||', "const active = runsOn || (attrs.status === 'expired' && (Date.parse(attrs.ends_at || '') || 0) + 3 * 86400000 > Date.now()) ||"]], red: ['W6i'], browser: false },
  { id: 'WM5', what: 'a paused plan counts as Pro', worker: [["['trialing', 'active', 'past_due'].includes(status)", "['trialing', 'active', 'past_due', 'paused'].includes(status)"]], red: ['W6e'], browser: false },
  { id: 'WM7', what: 'a cancelled plan is written with a status that says no Pro while active says Pro', worker: [["const status = runsOn ? 'active' : (LS_STATUS[attrs.status] || 'canceled');", "const status = LS_STATUS[attrs.status] || 'canceled';"]], red: ['W4c', 'W6f'], browser: false },
  { id: 'WMB', what: 'an expired event is written to a different household than the echoed one', worker: [[
    'await setPro(env, hid, data.attributes || {}, String(data.id || \'\'));', "await setPro(env, (data.attributes || {}).status === 'expired' ? '" + DECOY + "' : hid, data.attributes || {}, String(data.id || ''));"]], red: ['J7'], browser: false },
  { id: 'AM1', what: 'the app gives no grace to a late renewal', app: ['app/index.html', [['return !p.until || (+p.until + 3*86400000) > now();', 'return !p.until || (+p.until) > now();']]], red: ['A8'], browser: true },
  { id: 'AM2', what: 'the app\'s grace is seven days, not three', app: ['app/index.html', [['return !p.until || (+p.until + 3*86400000) > now();', 'return !p.until || (+p.until + 7*86400000) > now();']]], red: ['A9'], browser: true },
  { id: 'AM3', what: 'a family on Pro sees the lock badge on the card (proTag swapped)', app: ['app/index.html', [["function proTag(k){ return isPro()?'':", "function proTag(k){ return isPro()?' \u00b7 Pro \u2728':"]]], red: ['A3'], browser: true },
  { id: 'AM6', what: 'the trial button asks for the monthly plan whatever it was given', app: ['app/index.html', [["plan: plan==='monthly'?'monthly':'annual'", "plan: 'monthly'"]]], red: ['J4'], browser: true },
  { id: 'AM8', what: 'the phones take the Worker\'s write 2.5 s late and the cancel fix is reverted (a check that reads the old state would pass)',
    worker: [['const runsOn = endsAt > Date.now();', 'const runsOn = false;']],
    app: ['app/store-firebase.js', [['window.LL.pro = d.pro || null;', 'setTimeout(function(){ window.LL.pro = d.pro || null; }, 2500);']]], red: ['A5'], browser: true },
  { id: 'M7', what: 'the 3-day grace check is removed from isPro', app: ['app/index.html', [['return !p.until || (+p.until + 3*86400000) > now();', 'return true;']]], red: ['A9'], browser: true },
  // W7: an event is applied once and never over a newer one
  { id: 'RM1', what: 'the age check is removed (an older event overwrites a newer one)', worker: [['if (timed && storedAt > eventAt) return; // a newer event already holds the household', '']], red: ['W7d', 'W7g', 'W7m', 'W7t', 'W7u', 'A11'], browser: true },
  { id: 'RM2', what: 'the age comparison is inverted (a newer event is refused, an older one written)', worker: [['if (timed && storedAt > eventAt) return;', 'if (timed && storedAt < eventAt) return;']], red: ['W7a', 'W7b'], browser: false },
  { id: 'RM3', what: 'the precondition is dropped (the write goes through whatever happened since the read)', worker: [["updateMask: { fieldPaths: ['pro'] },\n        currentDocument: { updateTime: d.updateTime }", "updateMask: { fieldPaths: ['pro'] }"]], red: ['W7l', 'W7m', 'W7n', 'W7p'], browser: false },
  { id: 'RM4', what: 'after a failed precondition the Worker writes the same thing again without reading', worker: [['// somebody wrote between the read and the write: read again and decide again',
    "const c2 = await fetch(url.slice(0, url.indexOf('/documents/')) + '/documents:commit', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, headers), body: JSON.stringify({ writes: [{ update: { name: d.name, fields: { pro: { mapValue: { fields: plan } } } }, updateMask: { fieldPaths: ['pro'] } }] }) }); if (c2.ok) return;"]], red: ['W7l', 'W7m'], browser: false },
  { id: 'RM5', what: 'after a failed precondition the Worker gives up and still answers 200', worker: [['// somebody wrote between the read and the write: read again and decide again', 'return;']], red: ['W7l', 'W7n', 'W7o', 'W7p'], browser: false },
  { id: 'RM6', what: 'a webhook for a household that does not exist creates it again', worker: [["nothing written');\n      return;",
    "nothing written');\n      await fetch(url + '?updateMask.fieldPaths=pro', { method: 'PATCH', headers: Object.assign({ 'content-type': 'application/json' }, headers), body: JSON.stringify({ fields: { pro: { mapValue: { fields: base } } } }) });\n      return;"]], red: ['W7j', 'W7k'], browser: false },
  { id: 'RM7', what: 'the event\'s own time is not stored (eventAt is left out of pro)', worker: [["{ eventAt: { integerValue: String(timed ? eventAt : storedAt) } }", '{}']], red: ['W7b', 'W7d', 'W7g'], browser: false },
  { id: 'RM8', what: 'an equal time is treated as older (a different event in the same second is dropped)', worker: [['if (timed && storedAt > eventAt) return;', 'if (timed && storedAt >= eventAt) return;']], red: ['W7s'], browser: false },
  { id: 'RM9', what: 'an equal time counts as the same event whatever the rest says (only eventAt is compared)', worker: [["const PRO_FIELDS = ['active', 'plan', 'status', 'until', 'customer', 'subId', 'eventAt'];", "const PRO_FIELDS = ['eventAt'];"]], red: ['W7s'], browser: false },
  { id: 'RM10', what: 'an event that ends the plan is never refused for being old', worker: [['if (timed && storedAt > eventAt) return;', "if (timed && storedAt > eventAt && status !== 'canceled') return;"]], red: ['W7t', 'W7u'], browser: false },
  { id: 'RM11', what: 'an event with no time is given the time of its arrival', worker: [["Date.parse(attrs.updated_at || '') || 0; // ms; when", "Date.parse(attrs.updated_at || '') || Date.now(); // ms; when"]], red: ['W7v', 'W7w'], browser: false },
  { id: 'RM12', what: 'an event with no time is given a time in the far future', worker: [["Date.parse(attrs.updated_at || '') || 0; // ms; when", "Date.parse(attrs.updated_at || '') || 8.64e15; // ms; when"]], red: ['W7v', 'W7w', 'W7y'], browser: false },
  { id: 'RM13', what: 'an event with no time is ordered as time 0 (dropped behind any household that holds a time)', worker: [['if (timed && storedAt > eventAt) return;', 'if (storedAt > eventAt) return;']], red: ['W7v', 'W7w'], browser: false },
  { id: 'RM14', what: 'a household with no event time is treated as newer than everything', worker: [['const storedAt = Number(stored.eventAt && stored.eventAt.integerValue) || 0;', 'const storedAt = Number(stored.eventAt && stored.eventAt.integerValue) || 8.64e15;']], red: ['W7z'], browser: false },
  { id: 'RM15', what: 'a webhook for a household that does not exist leaves no line in the log', worker: [["console.error('lemonsqueezy webhook: no household ' + hid + ' for subscription ' + subId + ' (' + status + '), nothing written');", '']], red: ['W7j2'], browser: false },
  { id: 'RM16', what: 'an event with no time wipes the time the household held (eventAt 0 is written)', worker: [['String(timed ? eventAt : storedAt)', 'String(eventAt)']], red: ['W7v', 'W7w', 'W7x'], browser: false },
];
function applyEdits(src, edits, label) {
  let out = src;
  for (const [find, repl] of edits) {
    if (!out.includes(find)) throw new Error(label + ': the mutation does not apply (text not found): ' + find.slice(0, 80));
    out = out.replace(find, () => repl);
  }
  if (out === src) throw new Error(label + ': the mutation changed nothing');
  return out;
}
/* One child run: its own ports (distinct from every other child's), its own process group, and a timeout that
 * stops the whole group (the node child and the emulators it started), not just the one process. */
const takenPorts = new Set();
async function portsFor() {
  const out = {};
  for (const n of PORT_NAMES) {
    for (let i = 0; i < 400 && !out[n]; i++) {
      const p = 20000 + Math.floor(Math.random() * 12000);
      if (!takenPorts.has(p) && await isFree(p)) { takenPorts.add(p); out[n] = String(p); }
    }
    if (!out[n]) throw new Error('no free port for ' + n + ' in 20000-32000');
  }
  return out;
}
const TIMEOUT_MS = 420000;
function runChild(env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [__filename], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', done = false;
    const add = (d) => { out += d; if (out.length > 64 * 1024 * 1024) out = out.slice(-32 * 1024 * 1024); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    const killGroup = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { try { child.kill('SIGKILL'); } catch (e2) {} } };
    const timer = setTimeout(() => { out += '\n  FAIL timeout after ' + TIMEOUT_MS / 1000 + ' s\n'; killGroup(); }, TIMEOUT_MS);
    child.on('close', (code) => {
      if (done) return; done = true; clearTimeout(timer); killGroup();
      resolve({ code, out, fails: [...out.matchAll(/^ {2}FAIL (\S+)/gm)].map((m) => m[1]), pass: /PRO-TRIAL-EMU: PASS/.test(out) });
    });
  });
}
async function selfTest() {
  const baseEnv = () => {
    const e = Object.assign({}, process.env);
    delete e.PRO_TRIAL_INNER; delete e.PRO_TRIAL_WORKERS; delete e.PRO_TRIAL_TREE; delete e.PRO_TRIAL_NO_BROWSER;
    return e;
  };
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-protrial-self-'));
  const bad = [];
  const jobs = [{ id: 'control', what: 'nothing mutated', red: [], browser: true }].concat(MUTANTS);
  console.log('self-test: an unmutated control, then ' + MUTANTS.length + ' mutants, each on a temp copy of the real files (' + SELF_JOBS + ' at a time)\n');
  const results = new Map();
  let next = 0;
  async function lane() {
    while (next < jobs.length) {
      const m = jobs[next++];
      const dir = path.join(scratch, m.id);
      const env = Object.assign(baseEnv(), await portsFor());
      try {
        if (m.id === 'control') { /* the real files */ }
        if (m.worker) {
          const w = path.join(dir, 'workers');
          fs.mkdirSync(w, { recursive: true });
          for (const f of fs.readdirSync(path.join(ROOT, 'workers', 'pro-billing'))) {
            const from = path.join(ROOT, 'workers', 'pro-billing', f);
            if (fs.statSync(from).isFile() && /\.js$/.test(f)) fs.copyFileSync(from, path.join(w, f));
          }
          fs.writeFileSync(path.join(w, WK), applyEdits(fs.readFileSync(path.join(w, WK), 'utf8'), m.worker, m.id));
          env.PRO_TRIAL_WORKERS = w;
        }
        if (m.app) {
          // a temp tree: serve.js, and app/ made of links to the real files except the one mutated copy
          const [rel, edits] = m.app;
          fs.mkdirSync(path.join(dir, 'tools'), { recursive: true });
          fs.copyFileSync(path.join(ROOT, 'tools', 'serve.js'), path.join(dir, 'tools', 'serve.js'));
          fs.mkdirSync(path.join(dir, 'app'));
          for (const f of fs.readdirSync(path.join(ROOT, 'app'))) fs.symlinkSync(path.join(ROOT, 'app', f), path.join(dir, 'app', f));
          fs.unlinkSync(path.join(dir, rel));
          fs.writeFileSync(path.join(dir, rel), applyEdits(fs.readFileSync(path.join(ROOT, rel), 'utf8'), edits, m.id));
          env.PRO_TRIAL_TREE = dir;
        }
      } catch (e) { results.set(m.id, { error: e.message }); continue; }
      if (!m.browser) env.PRO_TRIAL_NO_BROWSER = '1';
      results.set(m.id, await runChild(env));
    }
  }
  await Promise.all(Array.from({ length: SELF_JOBS }, lane));
  for (const m of jobs) {
    const r = results.get(m.id);
    if (r.error) { console.log('  FAIL ' + m.id + ' ' + m.what + ': ' + r.error); bad.push(m.id); continue; }
    if (m.id === 'control') {
      const good = r.code === 0 && r.pass && r.fails.length === 0;
      console.log((good ? '  ok   ' : '  FAIL ') + 'control (nothing mutated) passes' + (good ? '' : ': ' + r.fails.join(',') + '\n' + r.out.slice(-1500)));
      if (!good) bad.push('control');
      continue;
    }
    const missing = m.red.filter((id) => !r.fails.includes(id));
    const good = r.code !== 0 && missing.length === 0;
    console.log((good ? '  ok   ' : '  FAIL ') + m.id + ' ' + m.what + ': red at ' + (r.fails.join(',') || 'nothing')
      + (good ? '' : ' (expected ' + m.red.join(',') + ' red; not red: ' + missing.join(',') + ')'));
    if (!good) { bad.push(m.id); console.log(r.out.slice(-1200)); }
  }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  console.log('\n' + (bad.length ? 'PRO-TRIAL-EMU SELF-TEST: FAIL (' + bad.join(', ') + ')' : 'PRO-TRIAL-EMU SELF-TEST: PASS (control green, ' + MUTANTS.length + ' mutants each red where named)'));
  process.exit(bad.length ? 1 : 0);
}

/* ---------- inner phase ---------- */
async function inner() {
  const FS_PORT = Number(process.env.FS_PORT), AUTH_PORT = Number(process.env.AUTH_PORT), WEB_PORT = Number(process.env.WEB_PORT);
  const FS_DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
  const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
  const realFetch = globalThis.fetch;
  const rnd = (n) => nodeCrypto.randomBytes(n).toString('hex');
  const PW = 'pw-' + rnd(8);
  const ORIGIN = 'https://little-cubby.com';

  function fromValue(v) {
    if (!v || typeof v !== 'object') return v;
    if ('stringValue' in v) return v.stringValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return v.doubleValue;
    if ('nullValue' in v) return null;
    if ('timestampValue' in v) return new Date(v.timestampValue).getTime();
    if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(fromValue);
    if ('mapValue' in v) { const o = {}; const f = (v.mapValue && v.mapValue.fields) || {}; Object.keys(f).forEach((k) => { o[k] = fromValue(f[k]); }); return o; }
    return v;
  }
  function toValue(x) {
    if (x === null || x === undefined) return { nullValue: null };
    if (typeof x === 'boolean') return { booleanValue: x };
    if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
    if (typeof x === 'string') return { stringValue: x };
    if (Array.isArray(x)) return { arrayValue: { values: x.map(toValue) } };
    const fields = {}; Object.keys(x).forEach((k) => { fields[k] = toValue(x[k]); }); return { mapValue: { fields } };
  }
  /* The document as the server holds it: raw fields and updateTime. null when there is none. */
  async function raw(p) {
    const r = await realFetch(FS_DOCS + p, { headers: ADMIN });
    if (r.status === 404) return null;
    const j = await r.json();
    return { fields: j.fields || {}, updateTime: j.updateTime };
  }
  const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v)) ? Object.fromEntries(Object.keys(v).sort().map((q) => [q, v[q]])) : v);
  const proRaw = (d) => canon(d && d.fields.pro || null);
  const proOf = (d) => (d && d.fields.pro) ? fromValue(d.fields.pro) : null;
  const restOf = (d) => { const f = Object.assign({}, d.fields); delete f.pro; return canon(f); };
  async function adminGet(p) { const d = await raw(p); return d ? fromValue({ mapValue: { fields: d.fields } }) : null; }
  async function adminPatch(p, obj) {
    const mask = Object.keys(obj).map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
    const fields = {}; Object.keys(obj).forEach((k) => { fields[k] = toValue(obj[k]); });
    const r = await realFetch(FS_DOCS + p + '?' + mask, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields }) });
    return r.ok;
  }
  async function until(fn, ms) {
    const stop = Date.now() + (ms || 10000);
    let v;
    while (Date.now() < stop) { v = await fn(); if (v) return v; await sleep(100); }
    return v;
  }
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const makeAccount = async (email) => {
    const made = await realFetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
      { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
    if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
    return made.localId;
  };

  console.log('\nthe Pro trial end to end: checkout, Lemon Squeezy webhooks, two phones; Workers from ' + WORKERS_DIR
    + (TREE !== ROOT ? ', app from ' + TREE : '') + (NO_BROWSER ? ', no browser' : '') + '\n');

  /* ---------- the Worker, with every outside call recorded; Google's keys are the test's own ---------- */
  const rsa = () => nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const SA = { project_id: PAGE_PROJECT, client_email: 'billing@' + PAGE_PROJECT + '.iam.gserviceaccount.com', private_key: rsa().privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const google = rsa();
  const JWK = Object.assign(google.publicKey.export({ format: 'jwk' }), { kid: 'test-kid', alg: 'RS256', use: 'sig' });
  const JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
  const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const NOWS = Math.floor(Date.now() / 1000);
  function idTokenFor(uid, email) {
    const head = b64u(JSON.stringify({ alg: 'RS256', kid: 'test-kid', typ: 'JWT' })) + '.' + b64u(JSON.stringify({
      iss: 'https://securetoken.google.com/' + PAGE_PROJECT, aud: PAGE_PROJECT, sub: uid, user_id: uid, iat: NOWS - 10, exp: NOWS + 3600, email, email_verified: true }));
    return head + '.' + b64u(nodeCrypto.sign('sha256', Buffer.from(head), google.privateKey));
  }
  const SECRET = 'ls_whsec_' + rnd(16);
  const ENV = { FIREBASE_SA_KEY: JSON.stringify(SA), ALLOWED_ORIGINS: ORIGIN, LEMONSQUEEZY_API_KEY: 'ls_' + rnd(8), LS_STORE_ID: '5150',
    LS_VARIANT_MONTHLY: '70001', LS_VARIANT_ANNUAL: '70002', LS_WEBHOOK_SECRET: SECRET };
  let vendor = [];
  let fsLog = [];     // what the Worker asked Firestore, in order: 'read', 'commit' or 'write'
  let onRead = null;  // staging: runs after the server has answered the Worker's read of a household, before the Worker is given the answer
  globalThis.fetch = async (input, init) => {
    let url = String(input && input.url ? input.url : input);
    const body = init && init.body != null ? String(init.body) : '';
    const res = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' } });
    if (url === JWK_URL) return res({ keys: [JWK] });
    if (url.startsWith('https://oauth2.googleapis.com/token')) return res({ access_token: 't', expires_in: 3600 });
    if (url.startsWith('https://firestore.googleapis.com/v1/')) {
      const method = String((init && init.method) || 'GET').toUpperCase();
      const kind = /documents:commit$/.test(url) ? 'commit' : method === 'GET' ? 'read' : 'write';
      fsLog.push(kind);
      url = url.replace('https://firestore.googleapis.com/v1/', 'http://localhost:' + FS_PORT + '/v1/');
      const fr = await realFetch(url, Object.assign({}, init, { headers: Object.assign({}, (init && init.headers) || {}, ADMIN) }));
      if (kind === 'read' && onRead && /\/documents\/households\//.test(url)) {
        const text = await fr.text(); // the answer as it stands now; whatever onRead writes is NOT in it
        await onRead();
        return new Response(text, { status: fr.status, headers: { 'content-type': 'application/json' } });
      }
      return fr;
    }
    if (url.startsWith('https://api.lemonsqueezy.com/v1/')) {
      const p = url.slice('https://api.lemonsqueezy.com/v1/'.length);
      vendor.push({ url: p, body });
      if (p === 'checkouts') return res({ data: { attributes: { url: 'https://cubby.lemonsqueezy.test/checkout/' + rnd(6) } } });
      return res({ errors: ['unexpected ' + p] }, 400);
    }
    throw new Error('unexpected fetch ' + url);
  };
  const worker = (await import(pathToFileURL(path.join(WORKERS_DIR, WK)).href)).default;
  async function call(route, body, headers, env) {
    vendor = []; fsLog = [];
    const logs = [];
    const req = new Request('https://billing.test' + route, { method: 'POST', headers: Object.assign({ origin: ORIGIN, 'content-type': 'application/json' }, headers || {}),
      body: typeof body === 'string' ? body : JSON.stringify(body) });
    const origErr = console.error; console.error = (...a) => { logs.push(a.join(' ')); };
    let r; try { r = await worker.fetch(req, env || ENV); } finally { console.error = origErr; }
    let text = ''; try { text = await r.text(); } catch (e) {}
    return { status: r.status, text, vendor: vendor.slice(), fs: fsLog.slice(), logs };
  }
  const sign = (payload, secret) => nodeCrypto.createHmac('sha256', secret).update(payload).digest('hex');
  const iso = (ms) => ms == null ? null : new Date(ms).toISOString().replace('Z', '000Z'); // Lemon Squeezy writes microseconds
  const isoSec = (ms) => iso(Math.floor(ms / 1000) * 1000); // updated_at: Lemon Squeezy counts whole seconds, so the gate does too
  const DAY = 86400000, SEC = 1000;

  /* A subscription webhook as Lemon Squeezy sends it (test mode). `hid` is the value the checkout echoed. */
  const SUB = { id: String(100000 + Math.floor(Math.random() * 800000)), customer: 200000 + Math.floor(Math.random() * 700000) };
  let variantAsked = Number(ENV.LS_VARIANT_ANNUAL);
  function lsEvent(name, hid, a) {
    const t = Date.now();
    // Lemon Squeezy's server writes "\/" for every slash, so what is signed is NOT what JSON.stringify makes of the
    // parsed body: a Worker that checks anything but the raw bytes refuses every real webhook
    return JSON.stringify({
      meta: { test_mode: true, event_name: name, webhook_id: nodeCrypto.randomUUID(), custom_data: hid === undefined ? {} : { hid } },
      data: { type: a.type || 'subscriptions', id: a.type ? String(900000 + Math.floor(Math.random() * 90000)) : SUB.id, attributes: a.type ? { subscription_id: Number(SUB.id), status: 'paid', test_mode: true } : {
        store_id: Number(ENV.LS_STORE_ID), customer_id: SUB.customer, order_id: 300001, order_item_id: 300002, product_id: 60001, variant_id: variantAsked,
        product_name: 'Cubby Pro', variant_name: 'Annual, 7-day trial', user_name: 'Test Parent', user_email: 'owner@protrial.test',
        status: a.status, status_formatted: a.status, pause: null, cancelled: a.status === 'cancelled' || a.status === 'expired',
        trial_ends_at: iso(a.trial), billing_anchor: 12, urls: { update_payment_method: 'https://cubby.lemonsqueezy.test/subscription/' + SUB.id + '/payment-details?signature=' + rnd(8),
          customer_portal: 'https://cubby.lemonsqueezy.test/billing?signature=' + rnd(8) },
        renews_at: iso(a.renews), ends_at: iso(a.ends), created_at: iso(t), updated_at: a.at === false ? undefined : typeof a.at === 'string' ? a.at : isoSec(a.at != null ? a.at : t), test_mode: true } },
    }).replace(/\//g, '\\/');
  }
  const postWebhook = (payload, sig, env) => call('/webhook', payload, sig === null ? {} : { 'x-signature': sig === undefined ? sign(payload, SECRET) : sig }, env);

  /* ======================================================================================================== */
  /* The family: an owner and a caregiver. With a browser the real app makes the household; without, it is seeded. */
  let svc = null, browser = null, ownerPage = null, carePage = null, dl = null;
  const errs = [];
  const ownerUid = await makeAccount('owner@protrial.test');
  const careUid = await makeAccount('care@protrial.test');
  const SEED = 'seeded before the trial ' + rnd(4);
  let hid = null;
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
  const hidOf = async (uid) => ((await adminGet('users/' + uid)) || {}).householdId || null; // the server's word, never the page's
  const booted = async (page, uid, h, ms) => {
    const stop = Date.now() + (ms || 45000);
    while (Date.now() < stop) {
      const on = await page.evaluate(() => ({ uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: window.LL.householdId || null, door: !!document.getElementById('llAuthOv') }));
      if (on.uid === uid && on.hid === h && !on.door) return true;
      await sleep(200);
    }
    return false;
  };
  const stateOf = (page) => page.evaluate(() => {
    let pro = null, hidden = null, dev = null;
    try { pro = isPro(); } catch (e) { pro = 'threw ' + e.message; }
    try { hidden = proHidden(); } catch (e) { hidden = 'threw ' + e.message; }
    try { dev = localStorage.getItem('cubby-pro-dev'); } catch (e) {}
    return { pro, hidden, dev, until: window.LL.pro ? window.LL.pro.until : null, active: window.LL.pro ? window.LL.pro.active : null,
      updatedAt: window.LL.pro ? window.LL.pro.updatedAt : null, sameDocument: window.__protrialDoc === true };
  });
  /* The Then vs Now card in Album > Memories, as a person reads it: its words. "Side by side · 1 free" until Pro. */
  const surface = (page) => page.evaluate(() => {
    const c = Array.from(document.querySelectorAll('.mem-card')).find((x) => /Then vs Now/.test(x.innerText));
    if (c) return c.innerText.replace(/\s+/g, ' ').trim();
    const sc = document.getElementById('scroll');
    return null || ('[no card] view=' + (typeof view === 'string' ? view : '?') + ' tab=' + (typeof albumTab === 'string' ? albumTab : '?') + ' text=' + ((sc && sc.innerText) || document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 260));
  });
  const waitPro = async (want, ms) => {
    const stop = Date.now() + (ms || 10000);
    let s = [];
    while (Date.now() < stop) {
      s = [await stateOf(ownerPage), await stateOf(carePage)];
      if (s.every((x) => x.pro === want)) return { ok: true, s };
      await sleep(150);
    }
    return { ok: false, s };
  };
  /* Both phones hold the Worker's LATEST write (its updatedAt, read from the server), so what isPro() says next is about
   * that write and never the one before it. Without this, a check that wants no change ("still Pro") passes on the old
   * state whenever the snapshot is slower than the check. */
  const synced = async (ms) => {
    const want = (proOf(await raw('households/' + hid)) || {}).updatedAt;
    const s = await until(async () => { const x = [await stateOf(ownerPage), await stateOf(carePage)]; return x.every((y) => y.updatedAt === want) ? x : null; }, ms || 10000);
    return { ok: typeof want === 'number' && want > 0 && !!s, want, s: s || [await stateOf(ownerPage), await stateOf(carePage)] };
  };
  const holdsThen = async (id, what, want) => {
    const y = await synced();
    ok(id, '(both phones hold the Worker\'s latest write before ' + what + ' is read)', y.ok, { want: y.want, got: y.s.map((x) => x.updatedAt) });
    ok(id, what, y.ok && y.s.every((x) => x.pro === want && x.sameDocument), y.s);
  };
  // the card's words, exactly: a missing card, a lock badge or a stray tag is not either of these
  const CARD_FREE = 'Then vs Now Side by side \u00b7 1 free', CARD_PRO = 'Then vs Now Side by side';
  const waitSurface = async (page, wantFree, ms) => {
    const stop = Date.now() + (ms || 8000);
    let t = null;
    while (Date.now() < stop) { t = await surface(page); if (t === (wantFree ? CARD_FREE : CARD_PRO)) return { ok: true, t }; await sleep(150); }
    return { ok: false, t };
  };

  /* The app the phones run is THIS tree's with selling switched on: PRO_SELLING is a code switch (false until the
   * founder's go-live), and while it is false the trial button is never drawn. Two lines are changed in a temp copy,
   * the checkout address is a stub on CK_PORT that records what the phone sends, and nothing else differs. */
  const SELLING_EDITS = [['const PRO_SELLING = false;', 'const PRO_SELLING = true;'], ["checkoutUrl: '',   // e.g.", "checkoutUrl: 'http://localhost:" + Number(process.env.CK_PORT) + "/checkout',   // e.g."]];
  const checkoutAsked = [];
  let ckSrv = null, SERVE = TREE;
  if (!NO_BROWSER) {
    SERVE = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-protrial-tree-'));
    fs.mkdirSync(path.join(SERVE, 'tools'));
    fs.copyFileSync(path.join(TREE, 'tools', 'serve.js'), path.join(SERVE, 'tools', 'serve.js'));
    fs.mkdirSync(path.join(SERVE, 'app'));
    for (const f of fs.readdirSync(path.join(TREE, 'app'))) if (f !== 'index.html') fs.symlinkSync(path.join(TREE, 'app', f), path.join(SERVE, 'app', f));
    fs.writeFileSync(path.join(SERVE, 'app', 'index.html'), applyEdits(fs.readFileSync(path.join(TREE, 'app', 'index.html'), 'utf8'), SELLING_EDITS, 'the selling copy of index.html'));
    process.on('exit', () => { try { fs.rmSync(SERVE, { recursive: true, force: true }); } catch (e) {} });
    ckSrv = http.createServer((req, res) => {
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST, OPTIONS' };
      if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
      let b = ''; req.on('data', (c) => { b += c; });
      req.on('end', () => { checkoutAsked.push(b); res.writeHead(400, Object.assign({ 'content-type': 'application/json' }, cors)); res.end('{"error":"stub"}'); }); // no url: the app stays where it is
    }).listen(Number(process.env.CK_PORT));
    process.on('exit', () => { try { ckSrv.close(); } catch (e) {} });
    svc = spawn('node', [path.join(SERVE, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
    process.on('exit', () => { try { svc.kill(); } catch (e) {} });
    for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
    const servedStore = await realFetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`).then((r) => r.text()).catch(() => '');
    const servedIndex = await realFetch(`http://localhost:${WEB_PORT}/app/index.html`).then((r) => r.text()).catch(() => '');
    ok('A0', 'the static server serves THIS tree\'s store-firebase.js, and its index.html with the two selling lines changed, byte for byte',
      servedStore === fs.readFileSync(path.join(TREE, 'app', 'store-firebase.js'), 'utf8')
      && servedIndex === applyEdits(fs.readFileSync(path.join(TREE, 'app', 'index.html'), 'utf8'), SELLING_EDITS, 'A0'));
    const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
    dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
    browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
      args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
    const openPhone = async (label) => {
      const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errs.push(label + ': ' + e.message));
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
      await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
      return page;
    };
    ownerPage = await openPhone('owner');
    await signIn(ownerPage, 'owner@protrial.test');
    hid = await until(() => hidOf(ownerUid), 20000);
    ok('A0', 'the owner boots into a family of her own', !!hid && await booted(ownerPage, ownerUid, hid));
    // a baby, so both phones boot to Home and Album (a family with none shows the stage picker, or "You're in")
    await ownerPage.evaluate(() => {
      state.babies = [{ id: 'bpip', name: 'Pip', birth: Date.now() - 40 * 86400000, sex: 'M', routines: [], doctors: [], allergies: [] }];
      state.activeBabyId = 'bpip'; persist();
    });
    ok('A0', '(the baby reached the server)', !!(await until(async () => ((((await adminGet('households/' + hid)) || {}).app || {}).babies || []).length === 1, 10000)));
    await ownerPage.evaluate(() => {
      const u = window.LL.auth.currentUser.uid;
      return window.LL.db.doc('households/' + window.LL.householdId).update({ ['memberInfo.' + u + '.setupDone']: true, ['memberInfo.' + u + '.name']: 'Olive' });
    });
    await sleep(3500); // the bear claim (2 s after a snapshot) has written
    const hh = (await adminGet('households/' + hid)) || {};
    ok('A0', '(the caregiver is put into it, and an ordinary field is seeded on the household)', await adminPatch('households/' + hid, {
      members: Object.assign({}, hh.members || {}, { [careUid]: 'caregiver' }),
      memberInfo: Object.assign({}, hh.memberInfo || {}, { [careUid]: { name: 'Cara Lind', relationship: 'Auntie', role: 'caregiver', setupDone: true } }),
      trialGateSeed: SEED })
      && await adminPatch('users/' + careUid, { householdId: hid }));
    carePage = await openPhone('caregiver');
    await signIn(carePage, 'care@protrial.test');
    ok('A0', 'the caregiver boots into the same family on her own phone', await booted(carePage, careUid, hid));
  } else {
    hid = 'hTrial' + rnd(6);
    await adminPatch('households/' + hid, { ownerId: ownerUid, members: { [ownerUid]: 'owner', [careUid]: 'caregiver' },
      memberInfo: { [ownerUid]: { name: 'Olive Hart', role: 'owner' }, [careUid]: { name: 'Cara Lind', role: 'caregiver' } }, trialGateSeed: SEED });
    await adminPatch('users/' + ownerUid, { householdId: hid });
    await adminPatch('users/' + careUid, { householdId: hid });
  }
  // a bystander family next door: whatever the Worker writes must never land here
  await adminPatch('households/' + DECOY, { ownerId: 'decoyOwnerUid', members: { decoyOwnerUid: 'owner' }, trialGateSeed: 'a bystander' });
  const decoyBefore = await raw('households/' + DECOY);

  if (!NO_BROWSER) {
    await ownerPage.evaluate(() => { window.__protrialDoc = true; });
    await carePage.evaluate(() => { window.__protrialDoc = true; });
    // on Home first, then each phone sits on Album > Memories, where the surface lives, and stays there (no reload, ever)
    for (const p of [ownerPage, carePage]) await p.evaluate(() => { albumTab = 'memories'; go('album'); });
    await sleep(4500); // every listener has had its first answer and the avatar claim (2 s after a snapshot) has written
    const a = await Promise.all([stateOf(ownerPage), stateOf(carePage)]);
    ok('A1', 'neither phone is the iPhone app path and cubby-pro-dev is not set (or isPro() would mean nothing)', a.every((x) => x.hidden === false && x.dev === null), a);
    ok('A1', 'before any plan: isPro() is false on the owner\'s phone and on the caregiver\'s', a.every((x) => x.pro === false), a);
    const s0 = [await surface(ownerPage), await surface(carePage)];
    ok('A1', 'and the surface reads as free-tier on both: "Then vs Now" carries its "1 free" count', s0.every((t) => t === CARD_FREE), s0);
  }

  /* ================================================================================================ */
  console.log('J. the join: the checkout names the household and the trial, and the webhooks come back with exactly that');
  const ownerToken = idTokenFor(ownerUid, 'owner@protrial.test');
  const ck = await call('/checkout', { hid, plan: 'annual', idToken: ownerToken });
  const ckBody = (() => { try { return JSON.parse((ck.vendor[0] || {}).body || '{}'); } catch (e) { return {}; } })();
  const ckAttrs = (ckBody.data && ckBody.data.attributes) || {};
  const echoed = ckAttrs.checkout_data && ckAttrs.checkout_data.custom && ckAttrs.checkout_data.custom.hid;
  const rel = (ckBody.data && ckBody.data.relationships) || {};
  ok('J1', 'the owner gets a checkout, and the recorder sees the one call to Lemon Squeezy (the companion)', ck.status === 200 && ck.vendor.length === 1 && ck.vendor[0].url === 'checkouts', { status: ck.status, vendor: ck.vendor.map((v) => v.url) });
  ok('J2', 'it asks for the trial variant the Worker is configured with, in the Worker\'s store',
    !!rel.variant && rel.variant.data.id === ENV.LS_VARIANT_ANNUAL && !!rel.store && rel.store.data.id === ENV.LS_STORE_ID, rel);
  ok('J3', 'the custom.hid it hands Lemon Squeezy to echo back is the owner\'s household (the server\'s own record of it)', typeof echoed === 'string' && echoed === hid && echoed === await hidOf(ownerUid), { echoed, hid });
  variantAsked = Number(rel.variant && rel.variant.data.id) || variantAsked;
  if (!NO_BROWSER) {
    // the owner's phone: open the Pro sheet, press "Start 7-day free trial", and read what the app sent
    await ownerPage.evaluate(() => { openPro(); });
    const pressed = await ownerPage.evaluate(() => {
      const b = Array.from(document.querySelectorAll('#sheet button')).find((x) => /Start 7-day free trial/.test(x.innerText));
      if (b) b.click();
      return !!b;
    });
    await until(() => checkoutAsked.length > 0, 10000);
    const sent = (() => { try { return JSON.parse(checkoutAsked[0] || '{}'); } catch (e) { return {}; } })();
    ok('J4', 'the app\'s "Start 7-day free trial" button is on the sheet, and pressing it sends the household and plan "annual" (the variant J2 checked)',
      pressed && checkoutAsked.length === 1 && sent.plan === 'annual' && sent.hid === hid && typeof sent.idToken === 'string' && sent.idToken.length > 20, { pressed, sent: Object.assign({}, sent, { idToken: sent.idToken ? '(' + sent.idToken.length + ' chars)' : undefined }) });
    await sleep(600); // the loader and the "could not start" toast settle; no navigation happened
    await ownerPage.evaluate(() => { try { hideLoader(); } catch (e) {} closeSheet(); });
    ok('J4', '(and the phone is still on the same page: no reload)', await ownerPage.evaluate(() => window.__protrialDoc === true));
  }

  /* ================================================================================================ */
  console.log('W2. webhooks Lemon Squeezy did not sign change nothing (before any plan exists)');
  const refusals = async (tag, attrs, ids, label) => {
    const payload = lsEvent('subscription_updated', echoed, attrs);
    const changed = lsEvent('subscription_updated', echoed, Object.assign({}, attrs, { status: attrs.status === 'active' ? 'expired' : 'active' }));
    const before = await raw('households/' + hid);
    const cases = [
      [ids[0], 'no X-Signature', await call('/webhook', payload)],
      [ids[1], 'a signature made with another secret', await postWebhook(payload, sign(payload, 'another-secret-' + rnd(6)))],
      [ids[2], 'a body changed after signing', await postWebhook(changed, sign(payload, SECRET))],
      [ids[3], 'an empty secret in the Worker\'s env (even with the signature that secret would make)', await postWebhook(payload, sign(payload, ''), Object.assign({}, ENV, { LS_WEBHOOK_SECRET: '' }))],
      [ids[4], 'the first half of the right signature (a header that only starts like it)', await postWebhook(payload, sign(payload, SECRET).slice(0, 32))],
    ];
    const after = await raw('households/' + hid);
    for (const [id, what, r] of cases) ok(id, what + ' -> 400' + label, r.status === 400, { status: r.status, text: r.text.slice(0, 80) });
    ok(ids[5], 'and the household document is exactly as it was: the whole pro map and updateTime' + label,
      proRaw(after) === proRaw(before) && after.updateTime === before.updateTime && restOf(after) === restOf(before), { before: proRaw(before), after: proRaw(after), t: [before.updateTime, after.updateTime] });
  };
  await refusals('before', { status: 'active', renews: Date.now() + 365 * DAY, trial: Date.now() - DAY }, ['W2a', 'W2b', 'W2c', 'W2d', 'W2i', 'W2u'], '');
  if (!NO_BROWSER) {
    await sleep(1500);
    const after = await waitPro(false, 1500);
    ok('A2', 'the refused webhooks gave no phone Pro (the plan they described was never written)', after.ok, after.s);
  }

  /* ================================================================================================ */
  console.log('W1. the trial starts: subscription_created, on_trial, seven days out');
  const trialEnd = Date.now() + 7 * DAY;
  const beforeW1 = await raw('households/' + hid);
  const p1 = lsEvent('subscription_created', echoed, { status: 'on_trial', trial: trialEnd, renews: trialEnd, ends: null });
  const w1 = await postWebhook(p1);
  const afterW1 = await raw('households/' + hid);
  const pro1 = proOf(afterW1) || {};
  ok('W1a', 'the signed webhook is accepted (200)', w1.status === 200, { status: w1.status, text: w1.text.slice(0, 120) });
  ok('W1b', 'households/{hid}.pro reads back active', pro1.active === true, pro1);
  ok('W1c', 'with status trialing', pro1.status === 'trialing', pro1);
  ok('W1d', 'and until = the payload\'s renews_at, seven days out', Math.abs(pro1.until - Date.parse(iso(trialEnd))) < 1 && Math.abs(pro1.until - (Date.now() + 7 * DAY)) < 60000, { until: pro1.until, trialEnd });
  ok('W1e', 'the subscription and the customer are the payload\'s', pro1.subId === SUB.id && pro1.customer === String(SUB.customer), pro1);
  ok('W1f', 'the plan is base and updatedAt is now', pro1.plan === 'base' && Math.abs(pro1.updatedAt - Date.now()) < 120000, pro1);
  const keep = ['members', 'memberInfo', 'trialGateSeed', 'ownerId'].filter((k) => beforeW1.fields[k]);
  ok('W1g', 'every other field of the household is identical before and after (the pro write did not clobber it)', restOf(afterW1) === restOf(beforeW1), { before: restOf(beforeW1).slice(0, 300), after: restOf(afterW1).slice(0, 300) });
  ok('W1h', '(the matcher sees what it guards: members, memberInfo and the seeded field are on the document, and unchanged)',
    keep.includes('members') && keep.includes('memberInfo') && keep.includes('trialGateSeed') && keep.every((k) => canon(beforeW1.fields[k]) === canon(afterW1.fields[k])), keep);
  const decoyAfter = await raw('households/' + DECOY);
  ok('J5', 'the webhook carrying the echoed id wrote THAT household: its pro is the one the payload describes', !!proOf(afterW1) && pro1.subId === SUB.id, pro1);
  ok('J6', 'and no other household: the bystander next door is exactly as it was', proRaw(decoyAfter) === proRaw(decoyBefore) && decoyAfter.updateTime === decoyBefore.updateTime, { before: proRaw(decoyBefore), after: proRaw(decoyAfter) });
  if (!NO_BROWSER) {
    const on = await waitPro(true, 10000);
    ok('A3', 'with no reload, isPro() turns true on the owner\'s phone and on the caregiver\'s within the wait (one plan covers the family)', on.ok && on.s.every((x) => x.sameDocument), on.s);
    const s = [await waitSurface(ownerPage, false), await waitSurface(carePage, false)];
    ok('A3', 'and a surface a parent can read changed on both: "Then vs Now" reads exactly "' + CARD_PRO + '" (no count, no lock badge)', s.every((x) => x.ok), s.map((x) => x.t));
  }
  // unsigned attempts to change a plan that exists: nothing moves
  console.log('W2. (again, with a plan on) a webhook Lemon Squeezy did not sign cannot end it either');
  await refusals('after', { status: 'expired', renews: null, ends: Date.now() - 30 * DAY }, ['W2e', 'W2f', 'W2g', 'W2h', 'W2j', 'W2v'], ' (a plan is on)');
  if (!NO_BROWSER) { await sleep(1200); const still = await waitPro(true, 1500); ok('A3', 'and both phones are still Pro after them', still.ok, still.s); }

  /* ================================================================================================ */
  console.log('W3. the trial converts: subscription_updated, active, a year out');
  const yearOut = Date.now() + 365 * DAY;
  const w3 = await postWebhook(lsEvent('subscription_updated', echoed, { status: 'active', trial: Date.now() - 60000, renews: yearOut, ends: null }));
  const pro3 = proOf(await raw('households/' + hid)) || {};
  ok('W3a', 'accepted (200)', w3.status === 200, w3.status);
  ok('W3b', 'still active, now with status active', pro3.active === true && pro3.status === 'active', pro3);
  ok('W3c', 'until moved from the trial\'s end to the year\'s renewal', pro3.until === Date.parse(iso(yearOut)) && pro3.until > pro1.until + 300 * DAY, { until: pro3.until, was: pro1.until });
  ok('W3d', 'the same subscription and customer', pro3.subId === SUB.id && pro3.customer === String(SUB.customer), pro3);
  const invoice = lsEvent('subscription_payment_success', echoed, { type: 'subscription-invoices' });
  const inv0 = await raw('households/' + hid);
  const w3i = await postWebhook(invoice);
  const inv1 = await raw('households/' + hid);
  ok('W3e', 'a payment event (an invoice, not a subscription) is acknowledged (200) and changes nothing', w3i.status === 200 && proRaw(inv1) === proRaw(inv0) && inv1.updateTime === inv0.updateTime, { status: w3i.status });
  if (!NO_BROWSER) await holdsThen('A4', 'after the conversion both phones are still Pro', true);

  /* ================================================================================================ */
  console.log('W4. she cancels: Lemon Squeezy says cancelled, with the end of what she paid for ahead');
  const endsAt = Date.now() + 20 * DAY;
  const w4 = await postWebhook(lsEvent('subscription_cancelled', echoed, { status: 'cancelled', trial: Date.now() - 60000, renews: null, ends: endsAt }));
  const pro4 = proOf(await raw('households/' + hid)) || {};
  ok('W4a', 'accepted (200)', w4.status === 200, w4.status);
  ok('W4b', 'Pro stays on until ends_at: active is still true', pro4.active === true, pro4);
  ok('W4c', 'and status says so too (active, as Stripe\'s cancel-at-period-end does): ops and the admin directory read status, the app reads active', pro4.status === 'active', pro4);
  ok('W4d', 'and until is ends_at, twenty days out', pro4.until === Date.parse(iso(endsAt)), { until: pro4.until, endsAt });
  if (!NO_BROWSER) await holdsThen('A5', 'both phones are still Pro after she cancels', true);

  /* ================================================================================================ */
  console.log('W5. the paid time runs out: subscription_expired, ends_at well past the app\'s 3-day grace');
  const gone = Date.now() - 10 * DAY;
  const w5 = await postWebhook(lsEvent('subscription_expired', echoed, { status: 'expired', trial: Date.now() - 40 * DAY, renews: null, ends: gone }));
  const pro5 = proOf(await raw('households/' + hid)) || {};
  ok('W5a', 'accepted (200)', w5.status === 200, w5.status);
  ok('W5b', 'active is false', pro5.active === false, pro5);
  ok('W5c', 'status canceled, until = ends_at (in the past)', pro5.status === 'canceled' && pro5.until === Date.parse(iso(gone)), pro5);
  if (!NO_BROWSER) {
    const off = await waitPro(false, 10000);
    ok('A6', 'live, with no reload, isPro() is false on both phones', off.ok && off.s.every((x) => x.sameDocument), off.s);
    const s = [await waitSurface(ownerPage, true), await waitSurface(carePage, true)];
    ok('A6', 'and the surface is back: "Then vs Now" shows its "1 free" count again', s.every((x) => x.ok), s.map((x) => x.t));
  }


  /* ================================================================================================ */
  console.log('W6. every Lemon Squeezy status, on each side of its time: what the Worker writes for it');
  // One row per case. `want` is what households/{hid}.pro must read back; status and active must agree
  // (a status that says "no Pro" beside active true is a family two readers disagree about).
  const H = 3600000, T = Date.now();
  const rows = [
    ['W6a', 'active, renews in 30 days', { status: 'active', renews: T + 30 * DAY }, { active: true, status: 'active', until: T + 30 * DAY }],
    ['W6b', 'on_trial, seven days out', { status: 'on_trial', renews: T + 7 * DAY, trial: T + 7 * DAY }, { active: true, status: 'trialing', until: T + 7 * DAY }],
    ['W6c', 'past_due, renewal an hour late', { status: 'past_due', renews: T - H }, { active: true, status: 'past_due', until: T - H }],
    ['W6d', 'unpaid is a plan to be fixed too', { status: 'unpaid', renews: T - H }, { active: true, status: 'past_due', until: T - H }],
    ['W6e', 'paused: Pro is off', { status: 'paused', renews: T + 10 * DAY }, { active: false, status: 'paused', until: T + 10 * DAY }],
    ['W6f', 'cancelled, paid for another hour: Pro stays', { status: 'cancelled', ends: T + H }, { active: true, status: 'active', until: T + H }],
    ['W6g', 'cancelled, the paid time ended an hour ago: Pro is off', { status: 'cancelled', ends: T - H }, { active: false, status: 'canceled', until: T - H }],
    ['W6h', 'cancelled with no end date: Pro is off', { status: 'cancelled', ends: null }, { active: false, status: 'canceled', until: 0 }],
    ['W6i', 'expired an hour ago: off at once, no grace of the Worker\'s own', { status: 'expired', ends: T - H }, { active: false, status: 'canceled', until: T - H }],
    ['W6j', 'expired is off whatever ends_at says', { status: 'expired', ends: T + 10 * DAY }, { active: false, status: 'canceled', until: T + 10 * DAY }],
    ['W6k', 'a status the Worker has never heard of: Pro is off', { status: 'something_new', renews: T + 10 * DAY }, { active: false, status: 'canceled', until: T + 10 * DAY }],
  ];
  for (const [id, what, a, want] of rows) {
    const r = await postWebhook(lsEvent('subscription_updated', echoed, a));
    const got = proOf(await raw('households/' + hid)) || {};
    ok(id, what + ' -> active ' + want.active + ', status ' + want.status, r.status === 200 && got.active === want.active && got.status === want.status
      && got.until === (want.until ? Date.parse(iso(want.until)) : 0), { status: r.status, got, want });
  }
  // the bytes as a different JSON writer lays them out: indented, keys in another order, no escaped slashes
  const plain = JSON.stringify(JSON.parse(lsEvent('subscription_updated', echoed, { status: 'active', renews: T + 40 * DAY })), null, 2);
  const wl = await postWebhook(plain);
  const proL = proOf(await raw('households/' + hid)) || {};
  ok('W6l', 'a signed body laid out another way (indented, nothing escaped) is accepted as it was signed', wl.status === 200 && proL.active === true && proL.until === Date.parse(iso(T + 40 * DAY)), { status: wl.status, proL });
  // leave Pro off, so G's first step is a real change on the phones
  await postWebhook(lsEvent('subscription_expired', echoed, { status: 'expired', ends: Date.now() - 20 * DAY }));
  if (!NO_BROWSER) { const s = await waitPro(false, 10000); ok('A6', '(and both phones are back to free before G starts)', s.ok, s.s); }

  /* ================================================================================================ */
  console.log('W7. a retried delivery arrives late: an event is applied once and never over a newer one');
  // Event times are whole seconds, as Lemon Squeezy writes them, strictly increasing on one clock that starts
  // after every event above; "older" is always a second before what the household already holds. G takes its
  // times from the same clock, so nothing here has to wait for the real one.
  let clock = Math.floor(Date.now() / 1000) * 1000;
  const stamp = () => (clock += SEC);
  const evAt = (name, a, at) => lsEvent(name, echoed, Object.assign({}, a, { at }));
  const hhRaw = () => raw('households/' + hid);
  const same = (x, y) => proRaw(x) === proRaw(y) && x.updateTime === y.updateTime;
  const reads = (r) => r.fs.filter((k) => k === 'read').length, commits = (r) => r.fs.filter((k) => k === 'commit').length;

  // the renewal direction: renewed (active), then a past_due from before it, delivered late
  const tNew = stamp();
  const r7a = await postWebhook(evAt('subscription_updated', { status: 'active', renews: tNew + 30 * DAY }, tNew));
  const p7a = proOf(await hhRaw()) || {};
  ok('W7a', 'a renewal (active, a month out) is accepted and written', r7a.status === 200 && p7a.active === true && p7a.status === 'active' && p7a.until === Date.parse(iso(tNew + 30 * DAY)), { status: r7a.status, p7a });
  ok('W7b', 'and the household keeps that event\'s own time: pro.eventAt is the payload\'s updated_at, in ms', p7a.eventAt === Date.parse(iso(tNew)), p7a);
  if (!NO_BROWSER) { const s = await waitPro(true, 10000); ok('A11', '(both phones are Pro after the renewal)', s.ok, s.s); }
  const b7c = await hhRaw();
  const r7c = await postWebhook(evAt('subscription_updated', { status: 'past_due', renews: tNew - 5 * DAY }, tNew - SEC));
  const a7c = await hhRaw();
  ok('W7c', 'a past_due from before the renewal, delivered late, is acknowledged (200: Lemon Squeezy must not retry it)', r7c.status === 200, { status: r7c.status, text: r7c.text.slice(0, 80) });
  ok('W7d', 'and it changes nothing: still active with the renewal\'s until, the pro map and the document\'s updateTime exactly as they were',
    same(a7c, b7c) && (proOf(a7c) || {}).status === 'active' && (proOf(a7c) || {}).until === Date.parse(iso(tNew + 30 * DAY)), { before: proRaw(b7c), after: proRaw(a7c), t: [b7c.updateTime, a7c.updateTime] });
  if (!NO_BROWSER) await holdsThen('A11', 'after the late past_due both phones are still Pro (applying it would have switched them off: its renewal was past the grace)', true);

  // the expiry direction: expired (off), then an active from before it, delivered late
  const tGone = stamp();
  const r7e = await postWebhook(evAt('subscription_expired', { status: 'expired', ends: tGone - 10 * DAY }, tGone));
  const b7f = await hhRaw();
  ok('W7e', 'an expiry is accepted and Pro is off', r7e.status === 200 && (proOf(b7f) || {}).active === false && (proOf(b7f) || {}).eventAt === Date.parse(iso(tGone)), { status: r7e.status, pro: proOf(b7f) });
  const r7f = await postWebhook(evAt('subscription_updated', { status: 'active', renews: tGone + 30 * DAY }, tGone - SEC));
  const a7f = await hhRaw();
  ok('W7f', 'an active from before the expiry, delivered late, is acknowledged (200)', r7f.status === 200, { status: r7f.status, text: r7f.text.slice(0, 80) });
  ok('W7g', 'and it gives Pro back to nobody: still off, the pro map and the updateTime exactly as they were', same(a7f, b7f) && (proOf(a7f) || {}).active === false && (proOf(a7f) || {}).status === 'canceled', { before: proRaw(b7f), after: proRaw(a7f), t: [b7f.updateTime, a7f.updateTime] });

  // the same event twice (Lemon Squeezy retried one the Worker had already taken): the same pro map
  const tDup = stamp();
  const dupPayload = evAt('subscription_updated', { status: 'active', renews: tDup + 30 * DAY }, tDup);
  const d1 = await postWebhook(dupPayload); const afterD1 = await hhRaw();
  const d2 = await postWebhook(dupPayload); const afterD2 = await hhRaw();
  ok('W7h', 'the same event delivered twice: both are acknowledged (200), and the first one did write (active)', d1.status === 200 && d2.status === 200 && (proOf(afterD1) || {}).active === true, { s: [d1.status, d2.status], pro: proOf(afterD1) });
  ok('W7i', 'and the household holds the same pro map after the second: every field, eventAt included', proRaw(afterD2) === proRaw(afterD1) && (proOf(afterD2) || {}).eventAt === Date.parse(iso(tDup)), { first: proRaw(afterD1), second: proRaw(afterD2) });

  // a household that does not exist: acknowledged, never created
  const ghost = 'hGhost' + rnd(6);
  const rGhost = await postWebhook(lsEvent('subscription_created', ghost, { status: 'active', renews: Date.now() + 30 * DAY, at: stamp() }));
  const ghostDoc = await raw('households/' + ghost);
  ok('W7j', 'a webhook for a household that does not exist is acknowledged (200, so Lemon Squeezy does not retry it for ever), and the Worker looked and wrote nothing',
    rGhost.status === 200 && rGhost.fs.join() === 'read', { status: rGhost.status, fs: rGhost.fs });
  ok('W7j2', 'and it says so in the Worker\'s log, with the household and the subscription, so ops can see a family that is still being billed', rGhost.logs.some((l) => l.includes(ghost) && l.includes(SUB.id)), rGhost.logs);
  ok('W7k', 'and households/<that id> still does not exist on the server (the household next to it does: the check can see a document)', ghostDoc === null && !!(await hhRaw()), { ghost: ghostDoc && Object.keys(ghostDoc.fields) });

  const proMap = (over) => Object.assign({ active: true, plan: 'base', status: 'active', until: Date.now() + 40 * DAY, customer: String(SUB.customer), subId: SUB.id, eventAt: 0, updatedAt: Date.now() }, over);
  // the same time, a different event (Lemon Squeezy counts whole seconds): there is no order to keep, so the later delivery wins, as it did before this change
  const tTie = stamp();
  const tie1 = await postWebhook(evAt('subscription_updated', { status: 'active', renews: tTie + 30 * DAY }, tTie));
  const tie2 = await postWebhook(evAt('subscription_updated', { status: 'past_due', renews: tTie + 29 * DAY }, tTie));
  const pTie = proOf(await hhRaw()) || {};
  ok('W7s', 'two different events with the same time: both are acknowledged and the second one is written (status past_due, its own until, the same eventAt)',
    tie1.status === 200 && tie2.status === 200 && pTie.status === 'past_due' && pTie.until === Date.parse(iso(tTie + 29 * DAY)) && pTie.eventAt === Date.parse(iso(tTie)), pTie);

  // a plan that ended, delivered late behind a newer renewal: the ending is as old as the other late events, and is refused as they are
  const tLive = stamp();
  await postWebhook(evAt('subscription_updated', { status: 'active', renews: tLive + 30 * DAY }, tLive));
  const bLive = await hhRaw();
  for (const [id, name, a] of [['W7t', 'subscription_expired', { status: 'expired', ends: tLive - 10 * DAY }], ['W7u', 'subscription_cancelled', { status: 'cancelled', ends: tLive - 10 * DAY }]]) {
    const rr = await postWebhook(evAt(name, a, tLive - SEC));
    const aa = await hhRaw();
    ok(id, 'a late ' + a.status + ' (its end already past) from before the renewal is acknowledged and changes nothing: Pro stays on, the pro map and the updateTime exactly as they were',
      rr.status === 200 && same(aa, bLive) && (proOf(aa) || {}).active === true && (proOf(aa) || {}).status === 'active', { status: rr.status, before: proRaw(bLive), after: proRaw(aa) });
  }

  // an event with no readable time cannot be placed in the order: it is written (the last delivery wins) and the household keeps its time
  const rNo = await postWebhook(evAt('subscription_updated', { status: 'paused', renews: tLive + 5 * DAY }, false));
  const pNo = proOf(await hhRaw()) || {};
  ok('W7v', 'an event with no updated_at at all is written, not dropped (paused: Pro off), and the household keeps the time it held',
    rNo.status === 200 && pNo.status === 'paused' && pNo.active === false && pNo.eventAt === Date.parse(iso(tLive)), { status: rNo.status, pNo });
  const rBad = await postWebhook(evAt('subscription_updated', { status: 'past_due', renews: tLive + 6 * DAY }, 'sometime last week'));
  const pBad = proOf(await hhRaw()) || {};
  ok('W7w', 'the same for an updated_at nobody can read (past_due): written, and the time the household held is still there',
    rBad.status === 200 && pBad.status === 'past_due' && pBad.until === Date.parse(iso(tLive + 6 * DAY)) && pBad.eventAt === Date.parse(iso(tLive)), { status: rBad.status, pBad });
  const bOrd = await hhRaw();
  const rOld = await postWebhook(evAt('subscription_updated', { status: 'active', renews: tLive + 7 * DAY }, tLive - SEC));
  ok('W7x', 'and the events that carry a time are still ordered around it: one older than the time the household held is acknowledged and changes nothing', rOld.status === 200 && same(await hhRaw(), bOrd), { status: rOld.status });
  const tAfterNo = stamp();
  const rNew = await postWebhook(evAt('subscription_updated', { status: 'active', renews: tAfterNo + 30 * DAY }, tAfterNo));
  const pNew = proOf(await hhRaw()) || {};
  ok('W7y', 'and a newer one is written', rNew.status === 200 && pNew.active === true && pNew.eventAt === Date.parse(iso(tAfterNo)), { status: rNew.status, pNew });

  // a household written before this change holds no time at all: the first timed event writes over it
  const legacy = proMap({ status: 'past_due' }); delete legacy.eventAt;
  await adminPatch('households/' + hid, { pro: legacy });
  const tLegacy = stamp();
  const rLg = await postWebhook(evAt('subscription_updated', { status: 'active', renews: tLegacy + 30 * DAY }, tLegacy));
  const pLg = proOf(await hhRaw()) || {};
  ok('W7z', 'a household that holds no event time (written before this change) takes the first timed event: written, with its time', rLg.status === 200 && pLg.status === 'active' && pLg.eventAt === Date.parse(iso(tLegacy)), { status: rLg.status, pLg });

  // the race, staged: the Worker's read is answered, THEN somebody else writes, then the Worker writes
  const interleave = (make, times) => { // each of the Worker's first `times` reads of a household is followed by one write of make(k)'s map; o.last is what was written last
    const o = { k: 0, last: null };
    onRead = async () => { if (o.k >= times) return; o.k++; await adminPatch('households/' + hid, { pro: proMap(make(o.k)) }); o.last = await hhRaw(); };
    return o;
  };
  // 1. a NEWER event gets in between: the Worker must see it on its second read and leave it alone
  const tA = stamp();
  const o1 = interleave(() => ({ eventAt: tA + SEC, subId: 'interleaved-newer' }), 1);
  const r7l = await postWebhook(evAt('subscription_updated', { status: 'paused', renews: tA + 10 * DAY }, tA));
  onRead = null;
  const f1 = await hhRaw();
  ok('W7l', 'the race, a newer event written between the Worker\'s read and its write: the write is refused, the Worker reads again (two reads, one write) and acknowledges (200)',
    r7l.status === 200 && o1.k === 1 && reads(r7l) === 2 && commits(r7l) === 1, { status: r7l.status, interleaved: o1.k, fs: r7l.fs });
  ok('W7m', 'and the household still holds the newer event: exactly what the other delivery wrote, pro map and updateTime', !!o1.last && same(f1, o1.last) && (proOf(f1) || {}).subId === 'interleaved-newer', { want: o1.last && proRaw(o1.last), got: proRaw(f1) });
  clock = Math.max(clock, tA + SEC);
  // 2. an OLDER event gets in between: the retry must write the Worker's own event (the companion: the retry path writes when it should)
  const tB = stamp();
  const o2 = interleave(() => ({ eventAt: tB - SEC, subId: 'interleaved-older', status: 'past_due' }), 1);
  const r7n = await postWebhook(evAt('subscription_updated', { status: 'paused', renews: tB + 10 * DAY }, tB));
  onRead = null;
  const f2 = proOf(await hhRaw()) || {};
  ok('W7n', 'the same staging with an OLDER event written in between: the first write is refused, the Worker reads again, decides to write, and acknowledges (two reads, two writes)',
    r7n.status === 200 && o2.k === 1 && reads(r7n) === 2 && commits(r7n) === 2, { status: r7n.status, interleaved: o2.k, fs: r7n.fs });
  ok('W7o', 'and the household ends with the Worker\'s own event, not the older one', f2.subId === SUB.id && f2.status === 'paused' && f2.active === false && f2.eventAt === Date.parse(iso(tB)), f2);
  // 3. somebody writes after EVERY read: the Worker gives up with a non-2xx, so Lemon Squeezy delivers it again
  const tC = stamp();
  const o3 = interleave((k) => ({ eventAt: tC - 10 * SEC + k * SEC, subId: 'interleaved-' + k, status: 'past_due' }), Infinity);
  const r7p = await postWebhook(evAt('subscription_updated', { status: 'active', renews: tC + 30 * DAY }, tC));
  onRead = null;
  const f3 = await hhRaw();
  ok('W7p', 'a household that changes under every attempt: the Worker tries a small bounded number of times (more than once, never for ever) and then answers an error, so the delivery is retried',
    r7p.status >= 500 && reads(r7p) === commits(r7p) && reads(r7p) >= 2 && reads(r7p) <= 8 && reads(r7p) === o3.k, { status: r7p.status, interleaved: o3.k, fs: r7p.fs });
  ok('W7q', 'and it wrote nothing of its own: the household is exactly what the last other write left', !!o3.last && same(f3, o3.last) && (proOf(f3) || {}).subId === 'interleaved-' + o3.k, { want: o3.last && proRaw(o3.last), got: proRaw(f3) });
  // leave Pro off, stamped after every event above, so G starts as it did before W7
  clock = Math.max(clock, tC);
  const tEnd = stamp();
  const rEnd = await postWebhook(evAt('subscription_expired', { status: 'expired', ends: tEnd - 20 * DAY }, tEnd));
  ok('W7r', '(and the next real event is written again: the household takes an expiry after the race, so G starts from Pro off)', rEnd.status === 200 && (proOf(await hhRaw()) || {}).active === false, rEnd.status);
  if (!NO_BROWSER) { const s = await waitPro(false, 10000); ok('A6', '(and both phones are back to free before G starts)', s.ok, s.s); }

  /* ================================================================================================ */
  console.log('G. a family comes back, then a renewal fails: the app\'s 3-day grace');
  const g1 = await postWebhook(lsEvent('subscription_created', echoed, { status: 'active', trial: null, renews: Date.now() + 30 * DAY, ends: null, at: stamp() }));
  const proG1 = proOf(await raw('households/' + hid)) || {};
  ok('G1', 'a plan that starts again is accepted and active', g1.status === 200 && proG1.active === true && proG1.status === 'active', proG1);
  if (!NO_BROWSER) { const s = await waitPro(true, 10000); ok('A7', 'both phones are Pro again', s.ok, s.s); }
  const g2 = await postWebhook(lsEvent('subscription_updated', echoed, { status: 'past_due', trial: null, renews: Date.now() - 2.5 * DAY, ends: null, at: stamp() }));
  const proG2 = proOf(await raw('households/' + hid)) || {};
  ok('G2', 'a payment two and a half days late: the Worker keeps it active (past_due is a plan to be fixed)', g2.status === 200 && proG2.active === true && proG2.status === 'past_due', proG2);
  if (!NO_BROWSER) await holdsThen('A8', 'inside the 3-day grace (two and a half days late) both phones keep Pro', true);
  const g3 = await postWebhook(lsEvent('subscription_updated', echoed, { status: 'past_due', trial: null, renews: Date.now() - 3.5 * DAY, ends: null, at: stamp() }));
  const proG3 = proOf(await raw('households/' + hid)) || {};
  ok('G3', 'three and a half days late: the Worker still says active, so it is the app\'s grace that decides next', g3.status === 200 && proG3.active === true && proG3.until < Date.now() - 3 * DAY, proG3);
  if (!NO_BROWSER) {
    const s = await waitPro(false, 10000);
    ok('A9', 'past the 3-day grace (three and a half days late) the app turns Pro off on both phones, live', s.ok, s.s);
  }

  const decoyEnd = await raw('households/' + DECOY);
  ok('J7', 'after every event above (W1 to W6 and G) the bystander household next door is still exactly as it was', proRaw(decoyEnd) === proRaw(decoyBefore) && decoyEnd.updateTime === decoyBefore.updateTime, { before: proRaw(decoyBefore), after: proRaw(decoyEnd) });

  /* ================================================================================================ */
  if (!NO_BROWSER) {
    ok('A10', 'no page error on either phone', errs.length === 0, errs.slice(0, 3));
    try { await browser.close(); } catch (e) {}
  }
  finish('PRO-TRIAL-EMU');
}

/* ---------- which phase this is ---------- */
(async () => {
  if (SELF_TEST) return selfTest();
  if (!process.env.PRO_TRIAL_INNER) return outer();
  return inner();
})().catch((e) => { console.log('  FAIL threw: ' + (e && e.stack || e)); fail++; finish('PRO-TRIAL-EMU'); });
