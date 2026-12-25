#!/usr/bin/env node
/* One command to roll a bad release back (OPERATIONS.md, "If the app crashes after a release").
 *
 * A merge to main is a deploy, so "roll back" has two halves and they are different speeds:
 *   step 0  Cloudflare's dashboard rollback: seconds, and families get the last good build now. But main
 *           still holds the bad release, so the next push would ship it again.
 *   step 1  this tool: a branch with a revert of the release merge, plus a CACHE bumped FORWARD, opened as
 *           a PR. Merging it makes main match what step 0 put live.
 * The CACHE goes forward, never back to an old number: a phone that already took the bad build compares
 * names, and an old name it has seen before would never make it refetch (OPERATIONS.md, "Rolling back the
 * root service worker": a rollback must ship a NEW sw.js).
 *
 *   node tools/rollback.js                  dry run: prints the plan; no branch, file or ref changes (it fetches
 *                                           origin and writes a few loose git objects to simulate the revert)
 *   node tools/rollback.js --bad=<sha>      roll back that release instead of main's newest
 *   node tools/rollback.js --go             do it: hotfix/rollback-<stamp>, revert + CACHE bump, push, PR
 *   node tools/rollback.js --self-test      a temp origin and clone: the revert is right, CACHE moves
 *                                           forward, a dry run changes nothing, refusals refuse
 * --go needs a clean checkout. The branch lands on main only through its PR, once CI is green; that is why
 * step 0 exists.
 */
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CACHE_RE = /CACHE *= *'little-log-v(\d+)'/;
const cacheOf = (text) => { const m = CACHE_RE.exec(text || ''); return m ? Number(m[1]) : null; };
const short = (sha) => String(sha).slice(0, 8);

function makeGit(cwd) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]; // never inherit a hook's GIT_DIR
  const raw = (args, input) => execFileSync('git', args, { cwd, env, encoding: 'utf8', input, stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
  const git = (args, input) => raw(args, input).trim();
  git.raw = raw;
  return git;
}

/* A tree like `tree` but with app/sw.js's CACHE line set to `v` (objects only: no ref, index or file moves).
   Every release bumps CACHE, so a plain revert of anything but the newest release conflicts on that one
   line. Both sides are given the same placeholder CACHE before the merge, and the rollback's own forward
   number goes in after it. */
function withCache(git, tree, v) {
  let app;
  try { app = git(['rev-parse', tree + ':app']); git(['rev-parse', tree + ':app/sw.js']); } catch (_) { return git(['rev-parse', tree + '^{tree}']); }
  const text = (git.raw || git)(['cat-file', 'blob', tree + ':app/sw.js']);
  const blob = git(['hash-object', '-w', '--stdin'], text.replace(CACHE_RE, "CACHE = 'little-log-v" + v + "'"));
  /* NUL-separated both ways, so a file name git would quote survives untouched. */
  const ls = (t) => (git.raw || git)(['ls-tree', '-z', t]).split('\0').filter(Boolean);
  const swap = (entries, name, oid) => entries.map((l) => (l.slice(l.indexOf('\t') + 1) === name ? l.replace(/ [0-9a-f]{40,64}\t/, ' ' + oid + '\t') : l)).join('\0') + '\0';
  const newApp = git(['mktree', '-z'], swap(ls(app), 'sw.js', blob));
  return git(['mktree', '-z'], swap(ls(tree + '^{tree}'), 'app', newApp));
}

/* Everything the rollback will do, worked out without changing anything. The revert is simulated with
   merge-tree (a revert of X onto main is a merge of X's first parent into main, based at X), so the dry
   run already knows whether it is clean and which tree it makes. */
function plan(git, { bad, liveCache = null, mainRef = 'origin/main' } = {}) {
  const main = git(['rev-parse', mainRef + '^{commit}']);
  const target = git(['rev-parse', (bad || main) + '^{commit}']);
  const line = git(['rev-list', '--first-parent', main]).split('\n');
  const at = line.indexOf(target);
  if (at < 0) throw new Error(short(target) + ' is not a release on main (not on its first-parent line); nothing to roll back');
  const parents = git(['rev-list', '--parents', '-n', '1', target]).split(' ').slice(1);
  if (!parents.length) throw new Error(short(target) + ' is the first commit; there is nothing before it to go back to');
  const good = parents[0];
  let tree = null, conflicts = [];
  try {
    const norm = (c) => withCache(git, c, 0);
    tree = git(['merge-tree', '--write-tree', '--name-only', '--merge-base=' + norm(target), norm(main), norm(good)]).split('\n')[0];
  } catch (e) {
    const out = String(e.stdout || '').trim().split('\n');
    conflicts = out.slice(1).filter((l) => l && !/^\s*$/.test(l) && !/^(Auto-merging|CONFLICT)/.test(l));
    if (!conflicts.length) conflicts = ['(merge-tree: ' + String(e.stderr || e.message).split('\n')[0] + ')'];
  }
  const show = (ref) => { try { return git(['show', ref + ':app/sw.js']); } catch (_) { return ''; } };
  const mainCache = cacheOf(show(main)), goodCache = cacheOf(show(good)), badCache = cacheOf(show(target));
  const next = Math.max(mainCache || 0, goodCache || 0, badCache || 0, liveCache || 0) + 1;
  return {
    main, target, good, merge: parents.length > 1, later: at, tree, conflicts,
    subject: git(['log', '-1', '--format=%s', target]),
    goodSubject: git(['log', '-1', '--format=%s', good]),
    files: git(['diff', '--name-only', good, target]).split('\n').filter(Boolean),
    mainCache, goodCache, liveCache, next,
    finalTree: tree ? withCache(git, tree, next) : null,
  };
}

function printPlan(p, { go, worker = 'cubby' } = {}) {
  const L = (s = '') => console.log(s);
  L('\nRollback plan' + (go ? '' : ' (dry run: nothing is changed; --go to do it)'));
  L('  bad release   ' + short(p.target) + ' ' + p.subject + (p.merge ? '  (a merge: reverted with -m 1)' : ''));
  L('  last good     ' + short(p.good) + ' ' + p.goodSubject);
  if (p.later) L('  note          ' + p.later + ' commit(s) landed on main after it; only this release is reverted, theirs stay');
  L('  it changed    ' + p.files.length + ' file(s): ' + p.files.slice(0, 8).join(', ') + (p.files.length > 8 ? ', ...' : ''));
  L();
  L('  0. RIGHT NOW, if families are affected (seconds, no git): Cloudflare dashboard > Workers & Pages > ' + worker);
  L('     > Deployments > the deployment built from ' + short(p.good) + ' > Rollback.');
  L('     (or: npx wrangler deployments list, then npx wrangler rollback <version-id>; never wrangler deploy from a laptop)');
  L('  1. Make main match: branch hotfix/rollback-<stamp> from main ' + short(p.main) + ', git revert ' + (p.merge ? '-m 1 ' : '') + short(p.target));
  L('     CACHE little-log-v' + p.mainCache + ' on main' + (p.liveCache ? ', v' + p.liveCache + ' live' : '') + ' -> little-log-v' + p.next
    + ' (forward, never an old number: the rollback ships a new sw.js)');
  L('     ' + (p.tree ? 'the revert is clean (simulated): tree ' + short(p.tree) : 'the revert CONFLICTS in: ' + p.conflicts.join(', ') + '. Resolve by hand, or roll back the later commits too (--bad=<newer sha>)'));
  L('  2. Push the branch and open a PR titled "Rollback: ...". Merge it once its checks are green.');
  L('  3. Fix forward on a hotfix/<name> branch PR; then the postmortem in docs/postmortems/.');
}

/* --go. Every step that can refuse runs before anything is pushed. */
function apply(git, p, { stamp, push, gh, log = console.log }) {
  if (!p.tree) throw new Error('the revert conflicts; not starting (see the plan)');
  if (git(['status', '--porcelain', '--untracked-files=no'])) throw new Error('working tree has uncommitted changes; commit or set them aside first');
  const branch = 'hotfix/rollback-' + stamp;
  const back = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  const backTo = back === 'HEAD' ? git(['rev-parse', 'HEAD']) : back;
  git(['checkout', '-q', '-b', branch, p.main]);
  let stay = false; // a hook refused the commit: stay on the branch so the person sees what it staged
  try {
    /* The planned tree, exactly: main with this release reverted and the forward CACHE. read-tree, not git
       revert, so the commit is what the dry run simulated, and the CACHE line cannot conflict. */
    git(['read-tree', '-u', '-m', 'HEAD', p.finalTree]);
    const title = 'Rollback: revert ' + short(p.target) + ' "' + p.subject.slice(0, 60) + '"';
    try { git(['commit', '-q', '-m', title + ', CACHE v' + p.mainCache + ' -> v' + p.next,
      '-m', 'This reverts commit ' + p.target + '.',
      '-m', 'Back to the tree of ' + short(p.good) + ' (' + p.goodSubject + ') for everything this release changed, with a NEW\n'
        + 'service-worker CACHE so every phone that took the bad build refetches. Made by tools/rollback.js --go.',
      '-m', 'Test-exempt: a rollback restores the last good tree ' + short(p.good) + '; its tests come back with it']); }
    catch (e) { stay = true; throw new Error('a hook refused the commit (' + String(e.stderr || e.stdout || e.message).trim().split('\n').slice(-3).join(' / ') + '); nothing pushed; you are on ' + branch + ' with the rollback staged'); }
    /* The commit must be exactly the planned tree. The pre-commit hook may restamp sitemap.xml when the
       revert touches public pages (tools/gen_sitemap.py); anything else is a surprise and stops it. */
    const extra = git(['diff', '--name-only', p.finalTree, 'HEAD']).split('\n').filter(Boolean);
    if (extra.some((f) => f !== 'sitemap.xml')) throw new Error('the commit is not the planned tree: ' + extra.join(', ') + '; nothing pushed, branch ' + branch + ' left for a look');
    if (extra.length) log('▸ The pre-commit hook restamped sitemap.xml; that is the only difference from the plan.');
    const body = [
      'Rolls main back to what Cloudflare should be serving after the dashboard rollback (step 0).', '',
      '- Reverts ' + short(p.target) + ' ' + p.subject + (p.merge ? ' (merge, -m 1)' : ''),
      '- Last good: ' + short(p.good) + ' ' + p.goodSubject,
      '- CACHE little-log-v' + p.mainCache + ' -> little-log-v' + p.next + ' (forward: a rollback ships a new sw.js)', '',
      'Runbook: OPERATIONS.md, "If the app crashes after a release". After merge: the Live boot workflow must go green.',
    ].join('\n');
    push(branch);
    log('▸ Pushed ' + branch);
    const url = gh(['pr', 'create', '--base', 'main', '--head', branch, '--title', title, '--body', body]);
    log('▸ PR: ' + String(url || '').trim());
    return { branch, title };
  } finally {
    if (!stay) { try { git(['checkout', '-q', backTo]); } catch (_) { /* leave it where it is; the message above says what happened */ } }
  }
}

/* The ONE push a rollback makes: its own new branch, plainly. No --force (a branch of that name that is
   not ours is refused, never replaced), no src:dst onto another ref, never main: main is protected, and the
   PR is the only way in. run() uses exactly this, and the self-test runs it for real against a temp origin. */
const pushArgs = (branch) => ['push', '-u', 'origin', branch];
function pushBranch(cwd, branch, stdio = 'inherit') {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
  execFileSync('git', pushArgs(branch), { cwd, env, stdio });
}

function liveCacheOf(base) {
  try {
    const out = execFileSync('curl', ['-fsS', '--max-time', '10', base + '/app/sw.js?rollback=' + Date.now()], { encoding: 'utf8' });
    return cacheOf(out);
  } catch (_) { return null; }
}

function run(args) {
  const git = makeGit(process.cwd());
  const go = args.includes('--go');
  const bad = (args.find((a) => a.startsWith('--bad=')) || '').slice(6) || null;
  git(['fetch', '-q', 'origin', 'main']);
  const base = (process.env.CUBBY_LIVE_URL || 'https://little-cubby.com').replace(/\/$/, '');
  const p = plan(git, { bad, liveCache: liveCacheOf(base) });
  printPlan(p, { go });
  if (!go) return 0;
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  apply(git, p, {
    stamp,
    push: (b) => pushBranch(process.cwd(), b),
    gh: (a) => execFileSync('gh', a, { encoding: 'utf8' }),
  });
  console.log('▸ Next: merge the PR when green, then watch the Live boot workflow on main.');
  return 0;
}

/* ---------- self-test: a real origin and clone in a temp dir; every rule can go red ---------- */
function selfTest() {
  let fails = 0;
  const ok = (cond, msg, x) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg + (!cond && x !== undefined ? '  ' + JSON.stringify(x).slice(0, 300) : '')); if (!cond) fails++; };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-rollback-'));
  const originDir = path.join(tmp, 'origin.git'), work = path.join(tmp, 'work'), clone = path.join(tmp, 'clone');
  const sw = (v) => "const X = 1;\nconst CACHE = 'little-log-v" + v + "';\nconst ASSETS = [];\n";
  try {
    makeGit(tmp)(['init', '-q', '--bare', '-b', 'main', originDir]);
    makeGit(tmp)(['clone', '-q', originDir, work]);
    const g = makeGit(work);
    const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(work, f)), { recursive: true }); fs.writeFileSync(path.join(work, f), s); };
    for (const [k, v] of [['user.email', 't@t'], ['user.name', 't'], ['commit.gpgsign', 'false']]) g(['config', k, v]);
    write('app/sw.js', sw(100)); write('app/a.js', 'good a\n'); write('app/b.js', 'b\n');
    g(['add', '.']); g(['commit', '-qm', 'base']);
    // The bad release: a PR merged with a merge commit, the way branch protection lands every change.
    g(['checkout', '-qb', 'release']);
    write('app/a.js', 'BAD a\n'); write('app/new.js', 'new\n'); write('app/sw.js', sw(101));
    g(['add', '.']); g(['commit', '-qm', 'the bad release']);
    g(['checkout', '-q', 'main']); g(['merge', '-q', '--no-ff', '-m', 'Merge pull request #9 from x/release', 'release']);
    const good = g(['rev-parse', 'HEAD^1']), badMerge = g(['rev-parse', 'HEAD']);
    g(['push', '-q', 'origin', 'main', 'release']);

    makeGit(tmp)(['clone', '-q', originDir, clone]);
    const c = makeGit(clone);
    for (const [k, v] of [['user.email', 't@t'], ['user.name', 't'], ['commit.gpgsign', 'false']]) c(['config', k, v]);
    c(['checkout', '-qb', 'my-work']); // the person is on their own branch when it breaks

    // 1. The plan names the release merge and its first parent, and moves CACHE forward.
    const p = plan(c, {});
    ok(p.target === badMerge && p.merge, 'the bad release is main\'s newest merge, reverted as a merge', p);
    ok(p.good === good, 'the last good commit is its first parent');
    ok(p.mainCache === 101 && p.next === 102, 'CACHE goes FORWARD: main v101 -> v102, never back to v100', p);
    ok(plan(c, { liveCache: 105 }).next === 106, 'a live CACHE above main is respected (v105 live -> v106)');
    ok(!!p.tree && !p.conflicts.length, 'the revert is clean (simulated with merge-tree)', p.conflicts);

    // 2. A dry run changes nothing: same branch, same refs, no new branch, nothing pushed.
    const snap = (gg) => [gg(['rev-parse', '--abbrev-ref', 'HEAD']), gg(['for-each-ref', '--format=%(refname) %(objectname)']), gg(['status', '--porcelain'])].join('\n');
    const before = snap(c), originBefore = makeGit(originDir)(['for-each-ref', '--format=%(refname) %(objectname)']);
    const logs = []; const orig = console.log; console.log = (s) => logs.push(String(s));
    try { printPlan(plan(c, {}), { go: false }); } finally { console.log = orig; }
    ok(snap(c) === before, 'a dry run leaves the checkout exactly as it was (branch, refs, tree)');
    ok(makeGit(originDir)(['for-each-ref', '--format=%(refname) %(objectname)']) === originBefore, 'a dry run pushes nothing');
    const txt = logs.join('\n');
    ok(/dry run/.test(txt) && /0\. RIGHT NOW[\s\S]*Cloudflare dashboard[\s\S]*Rollback/.test(txt), 'the plan prints the Cloudflare dashboard rollback as step 0', txt);
    ok(/little-log-v101 on main -> little-log-v102/.test(txt) && txt.includes(short(good)), 'the plan names the last good commit and the forward CACHE', txt);
    const src = fs.readFileSync(__filename, 'utf8');
    const runSrc = src.slice(src.indexOf('function run('), src.indexOf('/* ---------- self-test'));
    ok(/if \(!go\) return 0;[\s\S]*apply\(/.test(runSrc) && runSrc.indexOf('if (!go) return 0;') < runSrc.indexOf('apply('), 'run() returns before apply() unless --go');

    // 3. --go: a hotfix branch with the revert and the bump, pushed, and a PR titled as a rollback.
    const calls = [];
    const r = apply(c, p, {
      stamp: '202611280000',
      push: (b) => { calls.push(['push', b]); pushBranch(clone, b, 'pipe'); }, // the real push run() makes
      gh: (a) => { calls.push(['gh', ...a]); return 'https://example.invalid/pr/1'; },
      log: () => {},
    });
    const o = makeGit(originDir);
    const b = 'hotfix/rollback-202611280000';
    const onOrigin = (ref) => { try { return o(['rev-parse', '--verify', '-q', ref]); } catch (_) { return null; } };
    ok(onOrigin('refs/heads/main') === badMerge, 'the real push left origin main where it was (it pushes the branch, never main)', onOrigin('refs/heads/main'));
    ok(r.branch === b && (onOrigin('refs/heads/' + b) || '').length === 40, 'the hotfix branch is on origin', calls);
    ok(o(['show', b + ':app/a.js']) === 'good a' && !/new\.js/.test(o(['ls-tree', '-r', '--name-only', b])), 'the revert is correct: a.js is the good one again and the release\'s new file is gone');
    ok(cacheOf(o(['show', b + ':app/sw.js'])) === 102, 'the branch ships CACHE v102 (forward)', o(['show', b + ':app/sw.js']));
    ok(o(['diff', '--name-only', good, b]) === 'app/sw.js', 'against the last good commit, only the CACHE line differs', o(['diff', '--name-only', good, b]));
    ok(o(['rev-parse', b + '^']) === badMerge, 'the branch starts from main, so the PR merges without rewriting history');
    const pr = calls.find((x) => x[0] === 'gh') || [];
    ok(pr[1] === 'pr' && pr[2] === 'create' && pr.includes('--base') && pr[pr.indexOf('--base') + 1] === 'main' && pr[pr.indexOf('--head') + 1] === b, 'a PR is opened from the branch into main', pr);
    ok(/^Rollback: revert /.test(pr[pr.indexOf('--title') + 1] || ''), 'the PR is titled as a rollback', pr[pr.indexOf('--title') + 1]);
    ok(/^Test-exempt: /m.test(o(['log', '-1', '--format=%B', b])), 'the commit says Test-exempt, so pre-push\'s change-test check lets a rollback through');
    ok(calls.findIndex((x) => x[0] === 'push') < calls.findIndex((x) => x[0] === 'gh'), 'pushed before the PR is opened');
    ok(c(['rev-parse', '--abbrev-ref', 'HEAD']) === 'my-work' && !c(['status', '--porcelain']), 'the person is back on their own branch, tree clean');
    ok(o(['rev-parse', 'main']) === badMerge, 'main itself is untouched: the PR is the only way in');
    /* The real push, held red on its own: never forced, never onto another ref. A branch of the same name on
       origin that is not ours (someone else's rollback this minute) must be refused, not replaced. */
    ok(pushArgs('hotfix/rollback-x').join(' ') === 'push -u origin hotfix/rollback-x' && !pushArgs('b').some((a) => /^(-f|--force.*|\+.*|.*:.*|--mirror|--delete|-d)$/.test(a)),
      'the push is `git push -u origin <branch>`: no force, no + or src:dst refspec, no delete', pushArgs('hotfix/rollback-x'));
    const theirs = c(['commit-tree', badMerge + '^{tree}', '-p', badMerge, '-m', 'their rollback']);
    c(['push', '-q', 'origin', theirs + ':refs/heads/hotfix/rollback-clash']);
    c(['branch', 'hotfix/rollback-clash', c(['rev-parse', b])]);
    let refusedClash = false;
    try { pushBranch(clone, 'hotfix/rollback-clash', 'pipe'); } catch (_) { refusedClash = true; }
    ok(refusedClash && o(['rev-parse', 'hotfix/rollback-clash']) === theirs, 'run for real onto a diverged branch of that name: refused, theirs kept (never forced)');
    ok(o(['rev-parse', 'main']) === badMerge, 'and main is still untouched after every real push');
    const runSrc2 = src.slice(src.indexOf('function run('), src.indexOf('/* ---------- self-test'));
    ok(/push: \(b\) => pushBranch\(process\.cwd\(\), b\)/.test(runSrc2) && !/execFileSync\('git'/.test(runSrc2), 'run() pushes only through pushBranch(), the push held red here', runSrc2.slice(-500));

    // 4. Refusals.
    let threw = '';
    try { plan(c, { bad: 'origin/release' }); } catch (e) { threw = e.message; }
    ok(/not a release on main/.test(threw), 'a commit that is not on main\'s first-parent line is refused', threw);
    fs.writeFileSync(path.join(clone, 'app', 'a.js'), 'half-done edit\n');
    threw = '';
    try { apply(c, plan(c, {}), { stamp: 'x', push: () => calls.push(['push2']), gh: () => calls.push(['gh2']), log: () => {} }); } catch (e) { threw = e.message; }
    ok(/uncommitted changes/.test(threw) && !calls.some((x) => x[0] === 'push2' || x[0] === 'gh2'), 'a dirty checkout is refused before anything is made', threw);
    c(['checkout', '--', 'app/a.js']);

    // 5. An older release with a later commit on top: only that release goes; the later work stays.
    g(['pull', '-q', 'origin', 'main']);
    write('app/b.js', 'later work\n'); write('app/sw.js', sw(103)); g(['commit', '-qam', 'later fix']); g(['push', '-q', 'origin', 'main']);
    c(['fetch', '-q', 'origin']);
    const p2 = plan(c, { bad: badMerge });
    ok(p2.later === 1 && p2.next === 104, 'an older release: noted, and CACHE goes past main\'s newer v103 to v104', p2);
    const t2 = makeGit(clone)(['ls-tree', '-r', p2.tree]);
    ok(/app\/b\.js/.test(t2) && c(['show', p2.tree + ':app/b.js']) === 'later work' && c(['show', p2.tree + ':app/a.js']) === 'good a', 'its revert keeps the later commit\'s work and removes only the release');
    apply(c, p2, { stamp: 'older', push: (b2) => c(['push', '-q', 'origin', b2]), gh: () => '', log: () => {} });
    const ob = 'hotfix/rollback-older';
    ok(o(['show', ob + ':app/b.js']) === 'later work' && o(['show', ob + ':app/a.js']) === 'good a' && cacheOf(o(['show', ob + ':app/sw.js'])) === 104,
      '--go on it: later work kept, release gone, CACHE v104, though every release bumped the same CACHE line', o(['show', ob + ':app/sw.js']));
    ok(o(['show', ob + ':app/sw.js']) === o(['show', 'main:app/sw.js']).replace("little-log-v103", "little-log-v104"), 'sw.js is main\'s file with only the CACHE number moved');
    // 6. A conflicting revert is caught in the dry run, before any branch exists.
    write('app/a.js', 'BAD a, then edited again\n'); write('app/sw.js', sw(104)); g(['commit', '-qam', 'touches the same line']); g(['push', '-q', 'origin', 'main']);
    c(['fetch', '-q', 'origin']);
    const p3 = plan(c, { bad: badMerge });
    ok(!p3.tree && p3.conflicts.some((f) => /app\/a\.js/.test(f)), 'a revert that would conflict is reported in the plan', p3.conflicts);
    threw = '';
    try { apply(c, p3, { stamp: 'y', push: () => {}, gh: () => {}, log: () => {} }); } catch (e) { threw = e.message; }
    ok(/conflicts/.test(threw) && !/hotfix\/rollback-y/.test(c(['branch', '--list'])), '--go refuses a conflicting revert before making a branch', threw);
    // 7. A non-merge release (a direct commit) is reverted without -m.
    const hooks = path.join(tmp, 'hooks'); fs.mkdirSync(hooks);
    c(['config', 'core.hooksPath', hooks]);
    fs.writeFileSync(path.join(hooks, 'pre-commit'), '#!/bin/sh\necho "<urlset/>" > sitemap.xml && git add sitemap.xml\n', { mode: 0o755 });
    const p5 = plan(c, { bad: c(['rev-parse', 'origin/main~1']) });
    let hookLog = []; const r5 = apply(c, p5, { stamp: 'hook', push: () => {}, gh: () => '', log: (m) => hookLog.push(m) });
    ok(r5.branch === 'hotfix/rollback-hook' && hookLog.some((m) => /restamped sitemap\.xml/.test(m)), 'a pre-commit hook that restamps sitemap.xml is allowed, and said', hookLog);
    fs.writeFileSync(path.join(hooks, 'pre-commit'), '#!/bin/sh\necho "refused by the hook" >&2; exit 1\n', { mode: 0o755 });
    c(['checkout', '-q', '-B', 'my-work', 'origin/main']); // same commit as main: a checkout back would carry the staged rollback over
    let pushed5 = 0; threw = '';
    try { apply(c, p5, { stamp: 'refused', push: () => { pushed5++; }, gh: () => { pushed5++; }, log: () => {} }); } catch (e) { threw = e.message; }
    ok(/a hook refused the commit.*refused by the hook/.test(threw) && !pushed5 && c(['rev-parse', '--abbrev-ref', 'HEAD']) === 'hotfix/rollback-refused', 'a hook that refuses: nothing pushed, and the person is left on the branch to see why', threw);
    c(['config', '--unset', 'core.hooksPath']); c(['reset', '-q', '--hard']); c(['checkout', '-q', 'my-work']);
    const p4 = plan(c, {});
    ok(!p4.merge && p4.good === c(['rev-parse', 'origin/main^']), 'a direct commit on main is reverted as a plain commit');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log(fails ? 'ROLLBACK: FAIL (' + fails + ')' : 'ROLLBACK: PASS');
  return fails;
}

if (require.main === module) {
  const a = process.argv.slice(2);
  try { process.exit(a.includes('--self-test') ? (selfTest() ? 1 : 0) : run(a)); }
  catch (e) { console.error('✋ ' + e.message); process.exit(1); }
}
module.exports = { plan, apply, cacheOf, pushArgs, pushBranch };
