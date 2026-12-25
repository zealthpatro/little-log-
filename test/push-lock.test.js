/* Does a branch push go straight through .githooks/pre-push while a suite holds the machine lock?
 *
 *   node test/push-lock.test.js
 *
 * WHY. ~/cubby-work/job.sh runs heavy suites under one machine lock, a kernel flock on push.flock in the
 * user cache (CUBBY_PUSH_LOCK moves it), because two suites at once clash on ports and load (27 Nov 2026).
 * Until 28 Nov 2026 the pre-push hook took that same flock around tools/change_test_check.js, its only job
 * on a branch push. That check is a read-only git-range check of a second or two with no ports, yet a
 * one-line branch push queued behind a 15-45 minute suite. Now the hook never takes the lock on a branch
 * push, and a push to main is still refused up front.
 *
 * This stages, in a throwaway repo with the REAL hook and a stub tools/change_test_check.js that records each
 * call: no holder (no lock file is made), a live holder taken the way job.sh takes it (the push finishes in
 * under 10 s, runs its check, never waits, and the holder still holds), a failing check behind that holder
 * (refused just as fast), six pushes at once behind it, a lock path that cannot be made (irrelevant now), and
 * a push to main behind it (refused at once, the holder untouched). The holder is a real flock held by a live
 * process, and each case first proves a waiter would be refused it, so "did not wait" is never vacuous.
 * The lock is always under a temp dir here, never the real one.
 *
 *   PREPUSH_HOOK=/path/to/old/pre-push node test/push-lock.test.js   grade another hook (the red run)
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn, spawnSync } = require('child_process');

/* Before any git: a hook exports GIT_DIR, which from a linked worktree names the SHARED repository. And this
   suite may run inside a job that holds the real lock and says so in CUBBY_PUSH_LOCK_HELD. */
for (const k of Object.keys(process.env)) if (/^GIT_/.test(k) || /^CUBBY_PUSH_LOCK/.test(k)) delete process.env[k];

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(x).slice(0, 900).replace(/\n/g, '\n         ') : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-pushlock-'));
const W = path.join(T, 'work');
const LOCK = path.join(T, 'cache', 'cubby', 'push.flock');
const CALLS = path.join(T, 'check-calls.txt');
const git = (args) => execFileSync('git', args, { cwd: W, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const w = (p, s) => { fs.mkdirSync(path.dirname(path.join(W, p)), { recursive: true }); fs.writeFileSync(path.join(W, p), s); };

fs.mkdirSync(W);
git(['init', '-q', '-b', 'main']);
git(['config', 'user.email', 'pushlock@example.test']); git(['config', 'user.name', 'push lock test']); git(['config', 'commit.gpgsign', 'false']);
w('.githooks/pre-push', fs.readFileSync(process.env.PREPUSH_HOOK || path.join(ROOT, '.githooks', 'pre-push'), 'utf8'));
fs.chmodSync(path.join(W, '.githooks', 'pre-push'), 0o755);
/* The stub change_test_check.js: reads git's stdin as the real one does, records that it ran, and fails when
   STUB_CHECK_FAIL is set. */
w('tools/change_test_check.js', "const fs = require('fs'); try { fs.readFileSync(0); } catch (e) {}\n"
  + "fs.appendFileSync(" + JSON.stringify(CALLS) + ", JSON.stringify({ args: process.argv.slice(2), t: Date.now() }) + '\\n');\n"
  + "process.exit(process.env.STUB_CHECK_FAIL ? 1 : 0);\n");
/* The hook's launch gate, real (a read-only look at the range; a branch push here is not train/*, so it passes),
   with the simulator picker its toolchain reading loads. */
for (const f of ['launch_smoke_record.js', 'ios_sim_pick.js']) w('tools/' + f, fs.readFileSync(path.join(ROOT, 'tools', f), 'utf8'));
w('README.md', 'x\n');
w('.gitignore', 'tools/node_modules\ntest/node_modules\n');
git(['add', '-A']); git(['commit', '-q', '-m', 'root']);
fs.mkdirSync(path.join(W, 'tools', 'node_modules'), { recursive: true }); fs.mkdirSync(path.join(W, 'test', 'node_modules'), { recursive: true });
const root = git(['rev-parse', 'HEAD']);
w('docs/notes.md', 'words\n'); git(['add', 'docs/notes.md']); git(['commit', '-q', '-m', 'docs']);
const docs = git(['rev-parse', 'HEAD']);
const LINE = 'refs/heads/feature ' + docs + ' refs/heads/feature ' + root + '\n';
const MAIN_LINE = 'refs/heads/main ' + docs + ' refs/heads/main ' + root + '\n';

const lines = (f) => { try { return fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean); } catch (e) { return []; } };
const calls = () => lines(CALLS).map((l) => JSON.parse(l));
const clearCalls = () => { try { fs.unlinkSync(CALLS); } catch (e) { /* none yet */ } };
/* Between holders only: removing the file under a live holder would hand the next push a fresh, free lock. */
const reset = () => { clearCalls(); fs.rmSync(LOCK, { recursive: true, force: true }); };
/* Is the lock held RIGHT NOW? Asked the way a waiter would: a flock taken without blocking. */
const PROBE = 'use Fcntl ":flock"; open(my $f, ">>", $ARGV[0]) or exit 2; exit(flock($f, LOCK_EX | LOCK_NB) ? 0 : 1);';
const lockHeld = () => fs.existsSync(LOCK) && spawnSync('perl', ['-e', PROBE, LOCK]).status === 1;

const live = new Set();
/* A suite holding the machine lock the way ~/cubby-work/job.sh takes it (flock LOCK_EX on the same file),
   for up to 120 s, in a process group of its own. Resolves once the lock is really held. */
async function holder() {
  fs.mkdirSync(path.dirname(LOCK), { recursive: true });
  const p = spawn('perl', ['-MFcntl=:flock', '-e', 'open(my $f, ">>", $ARGV[0]) or die; flock($f, LOCK_EX) or die; truncate($f, 0); syswrite($f, "$$ job.sh heavy suite\\n"); sleep 120;', LOCK],
    { detached: true, stdio: 'ignore' });
  live.add(p.pid);
  const h = { pid: p.pid, exited: false };
  p.on('exit', () => { h.exited = true; live.delete(p.pid); });
  h.stop = () => { try { process.kill(-p.pid, 'SIGKILL'); } catch (e) { /* gone */ } };
  h.ready = await until(lockHeld, 10000);
  return h;
}
/* One hook run, started now, in a process group of its own; .done resolves with its exit, output and how long
   it took. Killed after `limit` ms so a hook that waits on the lock fails the case instead of hanging. */
function hook(env, limit, line) {
  const t0 = Date.now();
  const p = spawn('sh', [path.join(W, '.githooks', 'pre-push'), 'origin', 'nowhere'], { cwd: W, detached: true,
    env: Object.assign({}, process.env, { CUBBY_PUSH_LOCK: LOCK }, env || {}) });
  live.add(p.pid);
  const h = { pid: p.pid, out: '' };
  p.stdout.on('data', (d) => { h.out += d; }); p.stderr.on('data', (d) => { h.out += d; });
  const timer = setTimeout(() => { h.out += '\n[test: still running after ' + limit / 1000 + ' s, killed]'; h.timedOut = true; try { process.kill(-p.pid, 'SIGKILL'); } catch (e) { /* gone */ } }, limit);
  h.done = new Promise((res) => p.on('close', (code) => { clearTimeout(timer); live.delete(p.pid); res({ code, out: h.out, timedOut: !!h.timedOut, ms: Date.now() - t0 }); }));
  p.stdin.end(line || LINE);
  return h;
}
async function until(f, ms) { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return true; await sleep(50); } return f(); }
const PROMPT = 10000;
const waited = (r) => /Waiting for another push/.test(r.out);

(async () => {
  console.log('\npre-push: a branch push never waits on the machine lock (lock ' + LOCK + ')\n');
  try {
    /* 1. Nobody holds it: the check runs, the push passes, and the hook leaves no lock file behind. */
    reset();
    let r = await hook(null, PROMPT).done;
    ok('1. with no holder a branch push runs its check once and passes with "no gates run here"', r.code === 0 && calls().length === 1 && /no gates run here/.test(r.out), r.out);
    ok('1. and it never touches the machine lock (no lock file is made)', !fs.existsSync(LOCK), LOCK);

    /* 2. A live job.sh-style holder: the push finishes in seconds, never waits, and the holder still holds. */
    reset();
    let hd = await holder();
    ok('2. the stage is real: a live holder has the lock, and a waiter asking for it is refused', hd.ready && lockHeld() && !hd.exited, LOCK);
    r = await hook(null, PROMPT).done;
    ok('2. a branch push with a live lock holder completes in under 10 s (' + r.ms + ' ms) and passes', !r.timedOut && r.code === 0 && r.ms < PROMPT, r.out);
    ok('2. and it ran its check once without waiting for the lock', calls().length === 1 && !waited(r), r.out + '\n' + JSON.stringify(calls()));
    ok('2. and the holder still holds the lock, untouched, in its own name', !hd.exited && lockHeld() && fs.readFileSync(LOCK, 'utf8').trim() === hd.pid + ' job.sh heavy suite', LOCK);

    /* 3. A failing check behind the same holder is refused just as fast. */
    clearCalls();
    r = await hook({ STUB_CHECK_FAIL: '1' }, PROMPT).done;
    ok('3. and the holder still holds the lock', !hd.exited && lockHeld(), LOCK);
    ok('3. behind a live holder, a code change with no test is refused in under 10 s, not after the holder',
      !r.timedOut && r.code === 1 && /Push stopped: product code changed/.test(r.out) && !waited(r) && calls().length === 1, r.out);
    hd.stop(); await until(() => hd.exited, 5000);

    /* 4. Six branch pushes at once behind a live holder: every one passes in under 10 s. */
    reset();
    hd = await holder();
    const rs = await Promise.all(Array.from({ length: 6 }, () => hook(null, PROMPT).done));
    ok('4. six branch pushes at once behind a live holder all pass in under 10 s, none waiting (slowest ' + Math.max(...rs.map((x) => x.ms)) + ' ms)',
      hd.ready && lockHeld() && rs.every((x) => !x.timedOut && x.code === 0 && !waited(x)) && calls().length === 6, rs.map((x) => x.out).join('\n---\n'));
    ok('4. and the holder still holds the lock', !hd.exited && lockHeld(), LOCK);

    /* 5. A push to main behind a live holder is still refused up front: at once, no check, holder untouched. */
    clearCalls();
    const t5 = Date.now();
    const rm = await hook(null, PROMPT, MAIN_LINE).done;
    ok('5. a push to main, with a live holder, is still refused at once (within 5 s) and runs no check',
      !rm.timedOut && rm.code === 1 && /This push targets main/.test(rm.out) && !waited(rm) && Date.now() - t5 < 5000 && calls().length === 0, rm.out);
    ok('5. and the holder still holds the lock', !hd.exited && lockHeld(), LOCK);
    ok('5. companion: the same refs with main swapped for a branch name do run the check', await (async () => { const rb = await hook(null, PROMPT, MAIN_LINE.replace(/refs\/heads\/main/g, 'refs/heads/maint')).done; return rb.code === 0 && calls().length === 1; })(), JSON.stringify(calls()));
    hd.stop(); await until(() => hd.exited, 5000);

    /* 6. A lock path that cannot be made (its parent is a file) no longer matters: the push never asks for it. */
    reset();
    const blocker = path.join(T, 'not-a-dir');
    fs.writeFileSync(blocker, 'x\n');
    r = await hook({ CUBBY_PUSH_LOCK: path.join(blocker, 'cubby', 'push.flock') }, PROMPT).done;
    ok('6. a lock path that cannot be made does not stop a branch push (the lock is never asked for)', !r.timedOut && r.code === 0 && calls().length === 1, r.out);
  } catch (e) {
    ok('the test ran to its end', false, e && e.stack || e);
  } finally {
    for (const p of live) { try { process.kill(-p, 'SIGKILL'); } catch (e) { /* gone */ } }
    try { fs.rmSync(T, { recursive: true, force: true }); } catch (e) { /* best effort */ }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('PUSH-LOCK: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
