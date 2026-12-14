/* Are the git hooks the ONE path git will actually use, and do they run what they claim?
 *
 *   node tools/hooks_check.js
 *   node tools/hooks_check.js --self-test    prove this gate can go red
 *
 * WHY THIS EXISTS. tools/install_hooks.sh wrote pre-push into .git/hooks. Later core.hooksPath was
 * pointed at .githooks so the pre-commit hook could be tracked and travel with a clone. Git then
 * ignores .git/hooks ENTIRELY. The pre-push hook stayed there, executable, looking installed, and
 * had not run before a single push since. On this repo a push to main IS the deploy, so the full
 * gate suite had never once blocked a bad deploy automatically, and nothing reported that, because
 * a hook that is never invoked cannot report anything.
 *
 * Same shape as the other two found the same week: an Android release that builds clean and cannot
 * sign anybody in, and a canary that runs every fifteen minutes and mails an address nobody set. A
 * safeguard that looks present and does nothing is worse than an absent one, because it is budgeted
 * for. So the assertion here is never "a file exists somewhere" but "the exact path git resolves is
 * a real executable, and its contents do what the push needs" (since 28 Nov 2026: refuse main up front,
 * ask change-needs-test, take the push lock, run no gates; the PR's CI is the gating run).
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail !== undefined ? '\n         ' + detail : '')); }
};
const git = (args) => execSync('git ' + args, { encoding: 'utf8' }).trim();

const SELF_TEST = process.argv.includes('--self-test');

console.log('\ngit hooks: the path git actually uses\n');

/* The only question that matters. Not "is there a hook file", which was true the whole time it was
   broken, but "what will git run", which is one path and one path only. */
const resolved = {};
for (const h of ['pre-commit', 'pre-push']) {
  const p = git('rev-parse --git-path hooks/' + h);
  resolved[h] = p;
  const exists = fs.existsSync(p);
  ok(h + ' resolves to a file that exists', exists, p);
  if (exists) {
    let mode = 0;
    try { mode = fs.statSync(p).mode & 0o111; } catch (e) {}
    ok('and ' + h + ' is executable here, so git can run it', mode !== 0, p + ' mode ' + mode.toString(8));
    /* The working tree is the tree you are standing in. The COMMITTED object is what every clone gets.
       On 2026-09-07 .githooks/pre-push was +x here and 100644 on origin/main, so this Mac was green
       while every fresh checkout had a hook git could not execute. Ask git, not stat. */
    /* In a git worktree core.hooksPath is an absolute path into the MAIN checkout, so git runs the main
       checkout's hook and p lies outside this tree. Relative to this worktree it became
       "../../../.githooks/pre-commit", ls-tree found nothing, and this failed in every worktree, which
       also blocked every push from one, because pre-push runs this suite. The committed-mode question is
       about the repository's file, so a path outside this tree is re-based on the main repository root.
       A hook outside ANY repository still resolves to "../" there and still fails, as it should. */
    let rel = path.relative(git('rev-parse --show-toplevel'), p);
    if (rel.startsWith('..')) {
      const mainRoot = path.dirname(git('rev-parse --path-format=absolute --git-common-dir'));
      rel = path.relative(mainRoot, p);
    }
    rel = rel.split(path.sep).join('/');
    let committed = '';
    try { committed = execSync('git ls-tree HEAD -- ' + JSON.stringify(rel), { encoding: 'utf8' }).split(/\s+/)[0] || ''; } catch (e) {}
    ok('and ' + h + ' is committed as 100755, so a CLONE can run it too', committed === '100755',
      rel + ' committed as ' + (committed || 'untracked') + ' (fix: git update-index --chmod=+x ' + rel + ')');
  }
}

/* What the pre-push must do (28 Nov 2026, docs/TESTING.md). main takes merges only through a PR whose CI is green,
   so the hook refuses a main ref UP FRONT (before the lock, the check or anything else: the old hook ran the full
   suite for 104-140 min on a push GitHub then refused), stops a product change that came with no test
   (tools/change_test_check.js) WITHOUT the machine push lock (a read-only range check with no ports; job.sh suites
   hold that flock for 15-45 min, and until 28 Nov a one-line branch push queued behind them), and runs NO gates on
   a branch push: CI runs them on the PR, and a red PR cannot merge. A lock kept for later (with_push_lock) must be
   a kernel flock, never a mkdir with a pid in it: a skeptic broke that one three ways on 28 Nov. Behaviour is proven by test/prepush-tier.test.js and test/push-lock.test.js
   in throwaway repos; these lines only stop the wiring being edited out. */
const pp = resolved['pre-push'];
const body = fs.existsSync(pp) ? fs.readFileSync(pp, 'utf8') : '';
const codeOf = (b) => b.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');   // comments may name the old way
const LOCK_FN = /^with_push_lock\(\) \{\n[\s\S]*?\n\}\n/m;   // the definition, up to its closing brace at column 0
/* A hook runs tools/secret_shape_check.js <mode> inside `if ! ...; then ... exit 1`, before any `exit 0`. */
const scanStops = (code, mode) => {
  const m = new RegExp('if ! [^\\n]*node "\\$(?:ROOT|\\(git rev-parse --show-toplevel\\))/tools/secret_shape_check\\.js" ' + mode + '\\b[^\\n]*; then\\n(?:[^\\n]*\\n){0,4}?\\s*exit 1\\n').exec(code);
  const firstExit0 = code.search(/\bexit 0\b/);
  return !!m && (firstExit0 < 0 || m.index < firstExit0);
};
const hookAsks = (b) => {
  const code = codeOf(b);
  const mainAt = code.search(/\$3 == "refs\/heads\/main"/), checkAt = code.indexOf('change_test_check.js'), lockAt = code.search(/flock\(\$fh, LOCK_EX/);
  const scanAt = code.indexOf('secret_shape_check.js');
  return {
    mainFirst: mainAt >= 0 && /refs\/heads\/main"[^\n]*\n(?:[^\n]*\n){0,6}?\s*exit 1/.test(code.slice(mainAt)) &&
      (checkAt < 0 || mainAt < checkAt) && (lockAt < 0 || mainAt < lockAt) && (scanAt < 0 || mainAt < scanAt),
    /* The pushed range is scanned for secrets (the repo is public), the push stops when it finds one, and the scan
       sits before the hook's last word, so no path through the hook skips it. */
    secretScan: scanStops(code, '--stdin'),
    changeTest: /tools\/change_test_check\.js"? --stdin/.test(code) && /change_test_check[\s\S]*?exit 1/.test(code),
    /* The check runs with no lock: outside the with_push_lock definition nothing names the lock or a flock. */
    checkUnlocked: /node "\$ROOT\/tools\/change_test_check\.js" --stdin/.test(code) && !/with_push_lock|flock|PUSH_LOCK/.test(code.replace(LOCK_FN, '')),
    /* A lock kept for later is the kernel flock (released by the kernel however its holder ends). A mkdir lock is
       refused outright: six waiters behind a dead mkdir holder all took it over (6731b9de:test/push-lock.test.js). */
    lockKind: !/mkdir "\$PUSH_LOCK"/.test(code) && (!LOCK_FN.test(code) || /flock\(\$fh, LOCK_EX/.test(code.match(LOCK_FN)[0])),
    noGates: !/tools\/gates\.js/.test(code),
  };
};
const asks = hookAsks(body);
ok('pre-push refuses a push to main up front, before the lock, the check or any gate', asks.mainFirst,
  'a push to main would run here and then be refused by GitHub (main needs passing status checks)');
ok('pre-push stops a product change that came with no test (change_test_check.js --stdin)', asks.changeTest,
  'the hook never asks tools/change_test_check.js, or does not stop the push when it says no');
ok('and runs that check WITHOUT the machine push lock (a branch push never queues behind a suite)', asks.checkUnlocked,
  'change_test_check.js runs inside with_push_lock, or the lock or a flock is named outside the with_push_lock definition');
ok('and any push lock it keeps for later is a kernel flock, never a mkdir', asks.lockKind, 'a mkdir "$PUSH_LOCK" lock, or a with_push_lock with no flock($fh, LOCK_EX)');
ok('pre-push scans the whole pushed range for secrets and stops the push on one (secret_shape_check.js --stdin)', asks.secretScan,
  'the hook never runs tools/secret_shape_check.js --stdin, runs it where an earlier exit 0 skips it, or does not stop on a find');
ok('and runs no gates on a branch push (CI runs them on the PR)', asks.noGates,
  'the hook still calls tools/gates.js: the 23-minute run CI repeats on the PR minutes later');

/* Paired, so the lines above cannot pass on a technicality: the resolved path must be the TRACKED
   directory. If it points back into .git/hooks, a fresh clone or a new worktree gets nothing. */
const tracked = /\.githooks\//.test(pp);
ok('the hooks git uses are the tracked ones, so a clone gets them', tracked, pp);

/* The dead copies are not a failure, but they are the exact confusion that caused this, so say so
   out loud rather than letting the next person read them as protection. */
const root = git('rev-parse --show-toplevel');
const strays = ['pre-commit', 'pre-push'].filter((h) => fs.existsSync(root + '/.git/hooks/' + h));
if (strays.length) {
  console.log('  note  .git/hooks/' + strays.join(', .git/hooks/') +
    ' still exist and git will never run them (core.hooksPath wins)');
}

/* THE CACHE-BUMP GUARD, AND WHY IT IS DERIVED RATHER THAN WRITTEN DOWN.
   pre-commit stops a commit that changes a precached asset without bumping app/sw.js's CACHE,
   because the service worker is cache-first for everything but HTML and JS: a missed bump ships to
   new installs and reaches nobody who already has Cubby. The list of what counts used to be a
   hand-written pattern, `^app/.*\.(js|html|css)$`, and it had silently fallen behind ASSETS —
   app/manifest.webmanifest, app/spot-art/offline_balloon.webp and five PNGs under /icons are all
   precached and none of them matched. Adding `shortcuts` to the manifest on 2026-09-26 was the
   first change to land in that gap. It is now derived from ASSETS by tools/sw_cache_guard.js, so
   growing the precache cannot leave the guard behind; these two assertions pin that wiring. */
const pc = resolved['pre-commit'];
const pcBody = fs.existsSync(pc) ? fs.readFileSync(pc, 'utf8') : '';
ok('pre-commit derives the cacheable set from the service worker, not from a pattern',
  /sw_cache_guard\.js/.test(pcBody), 'the hook still hardcodes which files count as cacheable');
ok('and tools/sw_cache_guard.js is there to be called',
  fs.existsSync(root + '/tools/sw_cache_guard.js'), root + '/tools/sw_cache_guard.js');
/* The secret scan of the staged files (the repo is public): called, stopping the commit on a find, and before the
   hook's first `exit 0` (the cache guard's early exit), so a commit with no app asset is still scanned. */
const commitScans = (b) => scanStops(codeOf(b), '--staged');
ok('pre-commit scans the staged files for secrets and stops the commit on one (secret_shape_check.js --staged)',
  commitScans(pcBody), 'the hook never runs tools/secret_shape_check.js --staged, runs it after an exit 0, or does not stop on a find');
ok('and tools/secret_shape_check.js is there to be called', fs.existsSync(root + '/tools/secret_shape_check.js'), root + '/tools/secret_shape_check.js');

/* This gate can only ever report an ABSENCE of breakage, so on its own a green line is
   indistinguishable from a check that stopped checking. Stage the real failure and make the same
   predicate catch it. */
if (SELF_TEST) {
  console.log('\nself-test: the same assertions against hooks that do the wrong thing');
  const fake = '#!/bin/sh\necho "I look like a hook"\nexit 0\n';
  const f = hookAsks(fake);
  ok('a hook that does nothing is caught (no main refusal, no change-test)', !f.mainFirst && !f.changeTest && !f.checkUnlocked);
  /* The hook of 4e50b5e6: change-test, then the Chrome-free gates on a branch push, the full suite on main. */
  const oldHook = '#!/bin/sh\nROOT=$(git rev-parse --show-toplevel)\nRANGES=$(cat)\n' +
    'if ! printf \'%s\\n\' "$RANGES" | node "$ROOT/tools/change_test_check.js" --stdin; then\n  exit 1\nfi\n' +
    'if ! printf \'%s\\n\' "$RANGES" | awk \'$3 == "refs/heads/main" { found = 1 } END { exit !found }\'; then\n' +
    '  if ! node "$ROOT/tools/gates.js" --no-browser; then\n    exit 1\n  fi\n  exit 0\nfi\nnode "$ROOT/tools/gates.js" || exit 1\n';
  const o = hookAsks(oldHook);
  ok('the hook of 4e50b5e6 is caught: it runs gates on a branch push', o.changeTest && !o.noGates);
  ok('and its main test only picks a tier (no exit 1 after it), after change-test: not a refusal up front', !o.mainFirst);
  const flockFn = 'with_push_lock() {\n  perl -MFcntl=:flock -e \'\n    open(my $fh, ">>", shift) or exit 1;\n    flock($fh, LOCK_EX) or exit 1;\n    exit(system(@ARGV) >> 8);\n  \' "$PUSH_LOCK" "$@"\n}\n';
  const lateMain = '#!/bin/sh\nRANGES=$(cat)\n' + flockFn +
    'printf \'%s\\n\' "$RANGES" | with_push_lock node "$ROOT/tools/change_test_check.js" --stdin || exit 1\n' +
    'if printf \'%s\\n\' "$RANGES" | awk \'$3 == "refs/heads/main" { found = 1 } END { exit !found }\'; then\n  exit 1\nfi\n';
  ok('a hook that refuses main only after the lock and the check is caught', !hookAsks(lateMain).mainFirst && !hookAsks(lateMain).checkUnlocked);
  /* The first push lock of 28 Nov: a mkdir with a pid in it, released by a trap. */
  const mkdirHook = '#!/bin/sh\nRANGES=$(cat)\n' +
    'if printf \'%s\\n\' "$RANGES" | awk \'$3 == "refs/heads/main" { found = 1 } END { exit !found }\'; then\n  exit 1\nfi\n' +
    'until mkdir "$PUSH_LOCK" 2>/dev/null; do sleep 15; done\ntrap \'rm -f x; rmdir "$PUSH_LOCK"\' EXIT\n' +
    'printf \'%s\\n\' "$RANGES" | node "$ROOT/tools/change_test_check.js" --stdin || exit 1\n';
  ok('a mkdir push lock (the design a skeptic broke) is caught twice: a lock on the branch path, and not a flock',
    hookAsks(mkdirHook).mainFirst && hookAsks(mkdirHook).changeTest && !hookAsks(mkdirHook).checkUnlocked && !hookAsks(mkdirHook).lockKind);
  /* The hook of 6731b9de: main refused first, then the check inside with_push_lock, so a branch push queued
     behind a 15-45 min job.sh suite. And the same lock taken inline, with no function to name. */
  const mainFirstHead = '#!/bin/sh\nRANGES=$(cat)\n' +
    'if printf \'%s\\n\' "$RANGES" | awk \'$3 == "refs/heads/main" { found = 1 } END { exit !found }\'; then\n  exit 1\nfi\n';
  const lockedCheck = mainFirstHead + flockFn + 'printf \'%s\\n\' "$RANGES" | with_push_lock node "$ROOT/tools/change_test_check.js" --stdin || exit 1\n';
  ok('the hook of 6731b9de, the check inside with_push_lock, is caught', hookAsks(lockedCheck).mainFirst && hookAsks(lockedCheck).lockKind && !hookAsks(lockedCheck).checkUnlocked);
  const inlineLock = mainFirstHead + 'printf \'%s\\n\' "$RANGES" | perl -MFcntl=:flock -e \'open(my $fh, ">>", shift); flock($fh, LOCK_EX); exit(system(@ARGV) >> 8)\' "$PUSH_LOCK" node "$ROOT/tools/change_test_check.js" --stdin || exit 1\n';
  ok('and so is the same lock taken inline, outside any with_push_lock', !hookAsks(inlineLock).checkUnlocked);
  ok('a with_push_lock kept but never called, around nothing, passes (the shape this hook has)',
    hookAsks(mainFirstHead + flockFn + 'printf \'%s\\n\' "$RANGES" | node "$ROOT/tools/change_test_check.js" --stdin || exit 1\n').checkUnlocked);
  ok('and its companion, the real hook, passes all six (the matchers can say yes)', (() => { const r = hookAsks(body); return r.mainFirst && r.changeTest && r.checkUnlocked && r.lockKind && r.noGates && r.secretScan; })());
  /* The secret scans, against the real hooks with the scan taken out, moved past an exit 0, or not stopping. */
  const scanLine = /^if ! printf '%s\\n' "\$RANGES" \| node "\$ROOT\/tools\/secret_shape_check\.js" --stdin[^\n]*\n(?:[^\n]*\n)*?fi\n/m;
  ok('the real pre-push has its scan block to cut (the plants below apply)', scanLine.test(body), 'no secret_shape_check --stdin block in ' + pp);
  ok('a pre-push without the secret scan is caught', !hookAsks(body.replace(scanLine, '')).secretScan && hookAsks(body.replace(scanLine, '')).changeTest);
  ok('a pre-push whose scan does not stop the push (no exit 1) is caught', !hookAsks(body.replace(scanLine, (m) => m.replace(/\n\s*exit 1\n/, '\n'))).secretScan);
  ok('a pre-push that runs the scan after its final exit 0 is caught', !hookAsks(body.replace(scanLine, '').replace(/\nexit 0\n?$/, '\nexit 0\n' + (body.match(scanLine) || [''])[0])).secretScan);
  ok('a pre-push that scans before refusing main is caught (main is refused first)', !hookAsks(body.replace(scanLine, '').replace(/^RANGES=\$\(cat\)\n/m, (m) => m + (body.match(scanLine) || [''])[0])).mainFirst);
  const pcLine = /^if ! node "\$\(git rev-parse --show-toplevel\)\/tools\/secret_shape_check\.js" --staged[^\n]*\n(?:[^\n]*\n)*?fi\n/m;
  ok('the real pre-commit has its scan block to cut, and passes', pcLine.test(pcBody) && commitScans(pcBody), 'no secret_shape_check --staged block in ' + pc);
  ok('a pre-commit without the secret scan is caught', !commitScans(pcBody.replace(pcLine, '')));
  ok('a pre-commit whose scan only warns (no exit 1) is caught', !commitScans(pcBody.replace(pcLine, (m) => m.replace(/\n\s*exit 1\n/, '\n'))));
  ok('a pre-commit that scans only after the cache guard\'s early exit 0 is caught', !commitScans(pcBody.replace(pcLine, '').replace(/^\[ -z "\$cacheable" \] && exit 0\n/m, (m) => m + (pcBody.match(pcLine) || [''])[0])));
  ok('a scan named only in a comment does not count', !commitScans('#!/bin/sh\n# if ! node "$(git rev-parse --show-toplevel)/tools/secret_shape_check.js" --staged; then\n#   exit 1\n# fi\nexit 0\n'));
  const commented = '#!/bin/sh\n# it used to run node "$ROOT/tools/gates.js"\n';
  ok('a gates.js named only in a comment does not count as running gates', hookAsks(commented).noGates);
  const deadPath = root + '/.git/hooks/pre-push';
  ok('an untracked hook path is caught', /\.githooks\//.test(deadPath) === false, deadPath);
  const m644 = execSync('git ls-tree HEAD -- CLAUDE.md', { encoding: 'utf8' }).split(/\s+/)[0];
  ok('a committed 100644 mode is caught (CLAUDE.md stands in)', m644 !== '100755', m644);

  /* The cache guard, both ways, against the real ASSETS list. A guard that answered "yes" to
     everything would pass the line above just as well as one that answers "no" to everything. */
  const askGuard = (paths) => execSync('node ' + JSON.stringify(root + '/tools/sw_cache_guard.js'),
    { input: paths.join('\n'), encoding: 'utf8' }).trim().split('\n').filter(Boolean);
  const flagged = askGuard(['app/manifest.webmanifest', 'app/index.html', 'icons/icon-192.png']);
  const ignored = askGuard(['README.md', 'icons/screenshots/01-two-names.png', 'tools/gates.js', 'app/sw.js']);
  ok('the cache guard flags a precached file the old pattern missed',
    flagged.indexOf('app/manifest.webmanifest') >= 0 && flagged.indexOf('icons/icon-192.png') >= 0, flagged);
  ok('and it stays quiet on files the service worker does not precache',
    ignored.length === 0, ignored);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
console.log('HOOKS: ' + (fail ? 'FAIL' : 'PASS') + '\n');
process.exit(fail ? 1 : 0);
