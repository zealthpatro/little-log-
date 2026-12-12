#!/usr/bin/env node
/* The daily merge train (docs/RELEASE-TRAIN.md).
 *
 * A merge to main is a deploy. The train turns N green PRs into ONE merge: it merges every green, non-draft
 * PR into a local train branch cut from origin/main, makes the service-worker CACHE end above production's,
 * and ships that once.
 *
 *   node tools/train.js             build the train branch locally and report; pushes nothing
 *   node tools/train.js --go        same, then push train/<stamp> and open its PR into main (gh pr create)
 *   node tools/train.js --self-test stage the conflicts it must handle in a temp repo, then judge
 *
 * --go never pushes main. It used to (`git push origin train/<stamp>:main`), and main's protection (required
 * checks, strict, enforce_admins) refuses that, after the pre-push hook had run the full suite for 104-140
 * min. The hook now refuses a main ref up front too. The train's PR is the run: its CI goes green, then the
 * release root merges it (gh pr merge --merge, never auto-merge).
 *
 * A train that changes what the native app is BUILT from (tools/launch_smoke_record.js NATIVE: capacitor
 * config, cap-web/, native-ios/, the cap_ios_* tools, package*.json) needs tools/ios_launch_smoke.sh to have
 * passed on THIS tree with this Xcode and the newest iOS runtime: the 2026.46.1 beta crashed at launch on every
 * iPhone because nothing had opened it there. --go refuses without one, and so does the pre-push hook for any
 * push of train/* (`launch_smoke_record.js gate`), which is the gate a hand-pushed train meets too.
 * app/ is not native: the shell loads it from the LIVE site, graded by .github/workflows/live-boot.yml.
 *
 * Every branch bumps CACHE (pre-commit demands it), so two PRs collide on that one line. The train
 * settles a conflict ONLY when app/sw.js is the sole conflicted file and the CACHE line is the sole
 * conflicting hunk; anything else aborts that merge and leaves the PR for its own chat to rebase.
 */
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CACHE_RE = /CACHE *= *'little-log-v(\d+)'/;
const OK_CHECK = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const smoke = require('./launch_smoke_record');

/* A PR rides the train when it is open, not a draft, targets main, and every check finished green.
   No checks at all is NOT green: a PR whose CI never ran has proved nothing. */
function isGreen(pr) {
  if (!pr || pr.isDraft || pr.baseRefName !== 'main') return false;
  const checks = pr.statusCheckRollup || [];
  if (!checks.length) return false;
  return checks.every((c) => OK_CHECK.has(String(c.conclusion || c.state || '').toUpperCase()));
}

function cacheOf(text) {
  const m = CACHE_RE.exec(text || '');
  return m ? Number(m[1]) : null;
}

/* Given sw.js with conflict markers, return the resolved text when every conflict hunk is only the CACHE
   line (taking the higher version), else null. */
function resolveSwConflict(text) {
  const hunk = /<<<<<<< [^\n]*\n([\s\S]*?)=======\n([\s\S]*?)>>>>>>> [^\n]*\n/g;
  let ok = true;
  const out = text.replace(hunk, (_, ours, theirs) => {
    const a = ours.trim(), b = theirs.trim();
    const va = cacheOf(a), vb = cacheOf(b);
    if (va == null || vb == null || a.split('\n').length !== 1 || b.split('\n').length !== 1) { ok = false; return _; }
    return (va >= vb ? ours : theirs);
  });
  if (!ok || /^(<<<<<<<|=======|>>>>>>>)/m.test(out)) return null;
  return out;
}

/* The environment with git's hook exports removed (a hook's GIT_DIR names the shared repo). */
function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
  return env;
}

function makeGit(cwd) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]; // never inherit a hook's GIT_DIR
  return (args, opts = {}) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
}

/* Merge each PR head into the current branch. Returns { merged:[], skipped:[{pr, why}] }. */
function mergeAll(git, cwd, prs) {
  const merged = [], skipped = [];
  for (const pr of prs) {
    try {
      git(['merge', '--no-ff', '--no-edit', '-m', `Train: #${pr.number} ${pr.title}`, pr.ref]);
      merged.push(pr);
      continue;
    } catch (_) { /* conflict, or something worse: look */ }
    let conflicted = [];
    try { conflicted = git(['diff', '--name-only', '--diff-filter=U']).split('\n').filter(Boolean); } catch (_) {}
    const sw = path.join(cwd, 'app/sw.js');
    const fixed = conflicted.length === 1 && conflicted[0] === 'app/sw.js' ? resolveSwConflict(fs.readFileSync(sw, 'utf8')) : null;
    if (fixed) {
      fs.writeFileSync(sw, fixed);
      git(['add', 'app/sw.js']);
      git(['commit', '--no-verify', '--no-edit']); // a merge commit; pre-commit already ran on both sides
      merged.push(pr);
    } else {
      try { git(['merge', '--abort']); } catch (_) {}
      skipped.push({ pr, why: conflicted.length ? `conflicts in ${conflicted.join(', ')}` : 'merge failed' });
    }
  }
  return { merged, skipped };
}

/* After the merges, CACHE must sit above production's if any PR rode. Two PRs that both bumped to the
   same number merge clean at that number; that is still above production, which is all a returning
   phone needs. Only if it is not above (a PR that never bumped) does the train bump it. */
function ensureCacheAbove(git, cwd, baseVersion) {
  const sw = path.join(cwd, 'app/sw.js');
  const text = fs.readFileSync(sw, 'utf8');
  const v = cacheOf(text);
  if (v != null && v > baseVersion) return v;
  const next = baseVersion + 1;
  fs.writeFileSync(sw, text.replace(CACHE_RE, `CACHE = 'little-log-v${next}'`));
  git(['commit', '-o', 'app/sw.js', '-m', `Train: CACHE to v${next}`, '--no-verify']);
  return next;
}

/* deps: { cwd, gh(args) -> stdout, log }. The self-test passes its own gh and a temp repo; nothing else does. */
function run(go, deps = {}) {
  const cwd = deps.cwd || process.cwd();
  const git = makeGit(cwd);
  const gh = deps.gh || ((args) => execFileSync('gh', args, { cwd, encoding: 'utf8' }));
  const console = deps.log ? { log: deps.log, error: deps.log } : global.console;
  if (git(['status', '--porcelain'])) { console.error('✋ Working tree not clean. The train needs a clean checkout.'); if (deps.cwd) return { error: 'dirty' }; process.exit(1); }
  git(['fetch', 'origin', 'main']);
  const raw = gh(['pr', 'list', '--state', 'open', '--base', 'main', '--limit', '50',
    '--json', 'number,title,headRefName,isDraft,baseRefName,statusCheckRollup']);
  const all = JSON.parse(raw);
  const green = all.filter(isGreen).sort((a, b) => a.number - b.number);
  const waiting = all.filter((p) => !isGreen(p));
  console.log(`▸ ${all.length} open PRs: ${green.length} green, ${waiting.length} not ready`);
  for (const p of waiting) console.log(`   waiting  #${p.number} ${p.title}${p.isDraft ? ' (draft)' : ''}`);
  if (!green.length) { console.log('▸ Nothing to ship.'); return; }
  for (const p of green) git(['fetch', 'origin', `${p.headRefName}`]);
  const base = cacheOf(git(['show', 'origin/main:app/sw.js']));
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const branch = `train/${stamp}`;
  git(['checkout', '-b', branch, 'origin/main']);
  const { merged, skipped } = mergeAll(git, cwd, green.map((p) => ({ number: p.number, title: p.title, ref: `origin/${p.headRefName}` })));
  for (const s of skipped) console.log(`   skipped  #${s.pr.number} ${s.pr.title}: ${s.why} (its chat rebases it)`);
  if (!merged.length) { console.log('▸ Every green PR conflicted. Nothing to ship.'); return; }
  const v = ensureCacheAbove(git, cwd, base);
  console.log(`▸ ${branch}: ${merged.length} PRs, CACHE v${base} → v${v}`);
  for (const m of merged) console.log(`   riding   #${m.number} ${m.title}`);
  let url = '';
  const r = finish(git, cwd, { go, branch, base: 'origin/main', log: console.log, probe: deps.probe, push: () => {
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
    // The pre-push hook runs here (change-needs-test and the launch gate, no machine lock; it refuses main, so this is never main).
    execFileSync('git', ['push', '-u', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], { cwd, env, stdio: deps.cwd ? 'pipe' : 'inherit' });
    const body = ['Daily merge train (docs/RELEASE-TRAIN.md), cut from origin/main.', '', `CACHE v${base} → v${v}`, '', 'Riding:']
      .concat(merged.map((m) => `- #${m.number} ${m.title}`))
      .concat(skipped.length ? ['', 'Skipped (each chat rebases its own):'].concat(skipped.map((x) => `- #${x.pr.number} ${x.pr.title}: ${x.why}`)) : [])
      .join('\n');
    url = String(gh(['pr', 'create', '--base', 'main', '--head', branch, '--title', `Train ${stamp}: ${merged.map((m) => '#' + m.number).join(' ')}`, '--body', body]) || '').trim();
  } });
  if (r.refused) { if (!deps.cwd) process.exitCode = 1; return { branch, merged, skipped, refused: true, gate: r.gate }; }
  if (!r.pushed) return { branch, merged, skipped, gate: r.gate };
  console.log(`▸ Opened ${url || 'the train PR'}. Its CI is the run: gh pr checks ${branch} --watch, then gh pr merge --merge (never auto-merge).`);
  console.log('▸ After it lands: the Live boot workflow on main, node tools/gates.js --live, then confirm the live CACHE.');
  return { branch, merged, skipped, url, gate: r.gate };
}

/* Does this train change what the native app is built from, and if so has THIS tree passed the launch smoke? */
function nativeGate(git, cwd, base, probe) {
  return smoke.nativeGate(cwd, base, 'HEAD', probe);
}

/* The last step of every train: report the native gate, then land only on --go and only when it holds. */
function finish(git, cwd, { go, branch, base, push, log = console.log, probe }) {
  const g = nativeGate(git, cwd, base, probe);
  if (!g.needed) log('▸ Native: nothing the app is built from changed; no launch smoke needed.');
  else if (g.ok) log(`▸ Native: ${g.touched.length} file(s) the app is built from changed; launch smoke passed on this tree ${g.tree.slice(0, 12)} (${g.rec.runtime}, ${g.rec.at}).`);
  else {
    log(`▸ Native: ${g.touched.length} file(s) the app is built from changed (${g.touched.slice(0, 4).join(', ')}${g.touched.length > 4 ? ', ...' : ''}),`);
    log(`  and no launch smoke has passed on this tree ${g.tree.slice(0, 12)} with this Xcode. In this checkout, on ${branch}:`);
    log('    npx cap copy ios && ruby tools/cap_ios_configure.rb && bash tools/ios_launch_smoke.sh');
    log('  then rerun with --go (the same PRs make the same tree, so the pass still counts).');
  }
  if (!go) { log(`▸ Dry run. To ship: node tools/train.js --go${g.ok ? '' : ' after the launch smoke'} (pushes ${branch} and opens its PR into main).`); return { pushed: false, gate: g }; }
  if (!g.ok) { log('✋ Refusing --go: this train changes what the native app is built from and THIS tree has not passed tools/ios_launch_smoke.sh on this toolchain.'); return { pushed: false, refused: true, gate: g }; }
  log(`▸ Pushing ${branch} and opening its PR into main.`);
  push();
  return { pushed: true, gate: g };
}

/* ---------- self-test: every case must be able to go red ---------- */
function selfTest() {
  let fails = 0;
  const ok = (cond, msg) => { console.log(`${cond ? '  ok  ' : '  FAIL'} ${msg}`); if (!cond) fails++; };
  const chk = (c) => ({ conclusion: c });
  const pr = (o) => ({ isDraft: false, baseRefName: 'main', statusCheckRollup: [chk('SUCCESS')], ...o });

  ok(isGreen(pr({})), 'green PR rides');
  ok(!isGreen(pr({ isDraft: true })), 'draft waits');
  ok(!isGreen(pr({ statusCheckRollup: [] })), 'PR with no checks waits (CI never ran)');
  ok(!isGreen(pr({ statusCheckRollup: [chk('SUCCESS'), chk('FAILURE')] })), 'one red check holds the PR');
  ok(!isGreen(pr({ statusCheckRollup: [{ state: 'PENDING' }] })), 'pending check holds the PR');
  ok(!isGreen(pr({ baseRefName: 'other' })), 'PR not into main waits');

  // A real repo, two branches that both bump CACHE, one that also fights over a real file.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-train-'));
  const git = makeGit(dir);
  const sw = (v, extra = '') => `const X = 1;\nconst CACHE = 'little-log-v${v}';\n${extra}const ASSETS = [];\n`;
  const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
  try {
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 't@t']); git(['config', 'user.name', 't']); git(['config', 'commit.gpgsign', 'false']);
    write('app/sw.js', sw(100)); write('app/a.js', 'a\n'); write('app/b.js', 'b\n');
    git(['add', '.']); git(['commit', '-qm', 'base']);
    const branch = (name, v, f, body) => {
      git(['checkout', '-qb', name, 'main']);
      write('app/sw.js', sw(v)); write(f, body); git(['add', '.']); git(['commit', '-qm', name]);
    };
    branch('one', 101, 'app/a.js', 'a one\n');
    branch('two', 102, 'app/b.js', 'b two\n');     // CACHE-only conflict with `one`: must merge
    branch('three', 101, 'app/a.js', 'a three\n'); // real conflict with `one` in a.js: must be skipped
    git(['checkout', '-qb', 'merged', 'main']);
    const r = mergeAll(git, dir, [
      { number: 1, title: 'one', ref: 'one' }, { number: 2, title: 'two', ref: 'two' }, { number: 3, title: 'three', ref: 'three' }]);
    ok(r.merged.map((m) => m.number).join() === '1,2', `CACHE-only conflict merged (rode: ${r.merged.map((m) => m.number)})`);
    ok(r.skipped.length === 1 && r.skipped[0].pr.number === 3 && /app\/a\.js/.test(r.skipped[0].why), 'real conflict skipped, not forced');
    const text = fs.readFileSync(path.join(dir, 'app/sw.js'), 'utf8');
    ok(cacheOf(text) === 102 && !/<<<<<<<|>>>>>>>/.test(text), 'sw.js keeps the higher CACHE and no markers');
    ok(fs.readFileSync(path.join(dir, 'app/b.js'), 'utf8') === 'b two\n' && fs.readFileSync(path.join(dir, 'app/a.js'), 'utf8') === 'a one\n', 'both riders\' changes are in the train');
    ok(!git(['status', '--porcelain']), 'tree clean after a skipped merge (aborted, not left half-done)');
    ok(ensureCacheAbove(git, dir, 100) === 102, 'CACHE already above production is left alone');
    ok(ensureCacheAbove(git, dir, 102) === 103 && cacheOf(fs.readFileSync(path.join(dir, 'app/sw.js'), 'utf8')) === 103, 'CACHE not above production is bumped to production + 1');
    // A conflict that also touches another sw.js line is NOT a CACHE-only conflict.
    const mixed = `<<<<<<< a\nconst CACHE = 'little-log-v5';\nconst Y = 1;\n=======\nconst CACHE = 'little-log-v6';\nconst Y = 2;\n>>>>>>> b\n`;
    ok(resolveSwConflict(mixed) === null, 'sw.js conflict beyond the CACHE line is refused');

    // The native launch gate: --go refuses a train that changes what the app is BUILT from without a smoke pass
    // on its tree and this toolchain. Every simulator answer is staged (probe), so each refusal can go red here.
    git(['checkout', '-qb', 'native', 'main']);
    const quiet = { log: () => {} };
    const TOOL = { xcode: 'Xcode 27.2 Build version 27B52', sdk: '27.2', newest: 'iOS 27.2' };
    const installed = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-train-app-')); // the App.app on the simulator
    const probe = (o = {}) => ({ toolchain: () => o.tool || TOOL, deviceRuntime: () => ('rt' in o ? o.rt : 'iOS 27.2'),
      running: () => ('pid' in o ? o.pid : 4242), container: () => ('app' in o ? o.app : installed) });
    const go = (o = {}) => { let pushed = 0; const r = finish(git, dir, { go: true, branch: 'native', base: 'main', push: () => { pushed++; }, probe: probe(o), ...quiet }); return { ...r, pushedCalls: pushed }; };
    write('docs/x.md', 'notes\n'); git(['add', '.']); git(['commit', '-qm', 'docs only']);
    let g = go();
    ok(!g.gate.needed && g.pushed && g.pushedCalls === 1, 'a train that changes nothing the app is built from ships with no smoke');
    write('app/a.js', 'web change\n'); write('app/sw.js', sw(200)); git(['add', '.']); git(['commit', '-qm', 'app change']);
    g = go();
    ok(!g.gate.needed && g.pushed, 'an app/ change (and the sw.js bump every train makes) needs no smoke: the shell loads app/ from the live site', g.gate);
    for (const f of ['native-ios/CubbyWidget/Generated.swift', 'tools/cap_ios_configure.rb', 'tools/cap_ios_build.sh', 'tools/cap_strip_facebook.js',
      'package.json', 'package-lock.json', 'capacitor.config.json', 'cap-web/index.html']) {
      ok(smoke.touchesNative([f]).length === 1, f + ' is something the native app is built from (needs a smoke)');
    }
    ok(!smoke.touchesNative(['app/sw.js', 'app/index.html', 'tools/train.js', 'docs/x.md', 'native-iosX/y']).length, 'app/, other tools and docs are not');
    write('native-ios/CubbyWidget/Generated.swift', 'struct W {}\n'); git(['add', '.']); git(['commit', '-qm', 'widget swift']);
    g = go();
    ok(g.gate.needed && g.refused && g.pushedCalls === 0 && g.gate.touched.includes('native-ios/CubbyWidget/Generated.swift'), '--go REFUSES a widget Swift change with no launch-smoke pass on its tree', g.gate);
    let dry = 0; const d = finish(git, dir, { go: false, branch: 'native', base: 'main', push: () => { dry++; }, probe: probe(), ...quiet });
    ok(!d.pushed && dry === 0, 'a dry run never pushes');
    // Recording: only a tree the native project was really built from, while its launch is up on the newest iOS.
    const cap = { appId: 'com.littlecubby.app', server: { url: 'https://little-cubby.com/app/' } };
    write('capacitor.config.json', JSON.stringify(cap, null, 2)); write('cap-web/index.html', 'offline\n');
    for (const f of ['launch_smoke_record.js', 'ios_sim_pick.js']) write('tools/' + f, fs.readFileSync(path.join(__dirname, f), 'utf8'));
    git(['add', '.']); git(['commit', '-qm', 'cap']);
    const rec1 = (o, info = { udid: 'U' }) => smoke.record(dir, info, probe(o));
    let rec = rec1();
    ok(!rec.recorded && /cap copy ios/.test(rec.why), 'no ios/ build: not recorded', rec);
    write('ios/App/App/capacitor.config.json', JSON.stringify({ ...cap, packageClassList: ['AppPlugin'] }));
    write('ios/App/App/public/index.html', 'an older offline page\n');
    rec = rec1();
    ok(!rec.recorded && /ios\/App\/App\/public\/index\.html/.test(rec.why), 'an ios/ copied from another tree (stale offline page): not recorded', rec);
    write('ios/App/App/public/index.html', 'offline\n');
    write('app/a.js', 'uncommitted\n');
    rec = rec1();
    ok(!rec.recorded && /tracked files changed/.test(rec.why), 'a checkout with uncommitted changes: not recorded', rec);
    git(['checkout', '--', 'app/a.js']);
    write('ios/App/App/capacitor.config.json', JSON.stringify({ ...cap, server: { url: 'http://elsewhere/' } }));
    rec = rec1();
    ok(!rec.recorded && /capacitor\.config\.json/.test(rec.why), 'an ios/ built from another capacitor config: not recorded', rec);
    write('ios/App/App/capacitor.config.json', JSON.stringify({ ...cap, packageClassList: ['AppPlugin'] }));
    // The bundle INSTALLED on the simulator, as `simctl get_app_container` would find it.
    fs.writeFileSync(path.join(installed, 'capacitor.config.json'), JSON.stringify({ ...cap, packageClassList: ['AppPlugin'] }));
    fs.mkdirSync(path.join(installed, 'public'), { recursive: true }); fs.writeFileSync(path.join(installed, 'public', 'index.html'), 'an older offline page\n');
    // Tied to a real launch: a hand-run `record` with no smoke records nothing.
    const cli = (args) => { try { return { code: 0, out: execFileSync('node', [path.join(dir, 'tools', 'launch_smoke_record.js'), ...args], { cwd: dir, encoding: 'utf8', env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e) { return { code: e.status, out: String(e.stdout) + String(e.stderr) }; } };
    let c = cli(['record', '--runtime=x']);
    ok(c.code !== 0 && /NOT recorded: no --udid/.test(c.out) && !fs.existsSync(smoke.dirOf(dir)), '`record --runtime=x` by hand, no launch: refused, nothing written', c);
    c = cli(['record', '--udid=00000000-0000-0000-0000-000000000000']);
    ok(c.code !== 0 && /NOT recorded/.test(c.out) && !fs.existsSync(smoke.dirOf(dir)), '`record --udid=<a simulator that ran nothing>`: refused, nothing written', c);
    rec = rec1({}, {});
    ok(!rec.recorded && /no --udid/.test(rec.why), 'no simulator named: not recorded', rec);
    rec = rec1({ rt: 'iOS 26.5' });
    ok(!rec.recorded && /not the newest installed \(iOS 27\.2\)/.test(rec.why), 'a launch on an older iOS than the newest installed: not recorded', rec);
    rec = rec1({ pid: null });
    ok(!rec.recorded && /is not running/.test(rec.why), 'the app is not running on that simulator (crashed, or never launched): not recorded', rec);
    rec = rec1({ app: null });
    ok(!rec.recorded && /not installed/.test(rec.why), 'the app is not installed on that simulator: not recorded', rec);
    rec = rec1();
    ok(!rec.recorded && /installed App\.app\/public\/index\.html/.test(rec.why), 'the app running there was built from another tree (its offline page differs): not recorded', rec);
    fs.writeFileSync(path.join(installed, 'public', 'index.html'), 'offline\n');
    rec = rec1({ tool: { ...TOOL, xcode: '' } });
    ok(!rec.recorded && /no Xcode/.test(rec.why), 'no Xcode on the machine: not recorded', rec);
    rec = rec1();
    ok(rec.recorded && rec.tree === git(['rev-parse', 'HEAD^{tree}']) && rec.rec.pid === 4242 && rec.rec.toolchain.xcode === TOOL.xcode,
      'the tree the running, installed app was built from, on the newest iOS: recorded with its toolchain', rec);
    g = go();
    ok(g.pushed && g.pushedCalls === 1 && g.gate.rec && g.gate.rec.runtime === 'iOS 27.2', 'with a pass on THIS tree and toolchain, --go ships', g.gate);
    g = go({ tool: { ...TOOL, xcode: 'Xcode 27.3 Build version 27C10', sdk: '27.3' } });
    ok(g.gate.needed && g.refused && g.pushedCalls === 0, 'the same tree after an Xcode/SDK update does NOT count (46.1 was an SDK change, not a repo one)', g.gate);
    g = go({ tool: { ...TOOL, newest: 'iOS 27.3' } });
    ok(g.gate.needed && g.refused, 'nor after a newer iOS runtime is installed', g.gate);
    write('capacitor.config.json', JSON.stringify({ ...cap, appName: 'Cubby' }, null, 2)); git(['add', '.']); git(['commit', '-qm', 'cap change']);
    g = go();
    ok(g.gate.needed && g.refused && g.gate.touched.includes('capacitor.config.json'), 'a pass on an EARLIER tree does not count (capacitor.config.json changed since)', g.gate);
    fs.rmSync(installed, { recursive: true, force: true });

    ok(smoke.dirOf(dir).startsWith(fs.realpathSync(path.join(dir, '.git'))) || smoke.dirOf(dir).startsWith(path.join(dir, '.git')), 'records live in the git dir, never in the tree');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }

  /* --go, end to end: a bare origin with main and one green rider, a clone, and a gh that answers pr list and
     records pr create. The train must land as its own branch on origin with a PR opened from it, and origin's
     main must not move. (The train of 4e50b5e6 pushed train/<stamp>:main here and opened nothing.) */
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-train-go-'));
  try {
    const BARE = path.join(T, 'origin.git'), SEED = path.join(T, 'seed'), W = path.join(T, 'work');
    makeGit(T)(['init', '-q', '--bare', '-b', 'main', BARE]);
    fs.mkdirSync(SEED);
    const sg = makeGit(SEED);
    sg(['init', '-q', '-b', 'main']); sg(['config', 'user.email', 't@t']); sg(['config', 'user.name', 't']); sg(['config', 'commit.gpgsign', 'false']);
    const put = (d, f, txt) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), txt); };
    put(SEED, 'app/sw.js', "const CACHE = 'little-log-v200';\n"); put(SEED, 'app/a.js', 'a\n');
    sg(['add', '.']); sg(['commit', '-qm', 'base']); sg(['remote', 'add', 'origin', BARE]); sg(['push', '-q', 'origin', 'main']);
    sg(['checkout', '-qb', 'rider']); put(SEED, 'app/sw.js', "const CACHE = 'little-log-v201';\n"); put(SEED, 'app/a.js', 'a rider\n');
    sg(['commit', '-qam', 'rider']); sg(['push', '-q', 'origin', 'rider']);
    const mainBefore = makeGit(BARE)(['rev-parse', 'refs/heads/main']);
    makeGit(T)(['clone', '-q', BARE, W]);
    const wg = makeGit(W);
    wg(['config', 'user.email', 't@t']); wg(['config', 'user.name', 't']); wg(['config', 'commit.gpgsign', 'false']);
    const calls = [];
    const fakeGh = (args) => {
      calls.push(args);
      if (args[0] === 'pr' && args[1] === 'list') return JSON.stringify([{ number: 7, title: 'rider', headRefName: 'rider', isDraft: false, baseRefName: 'main', statusCheckRollup: [chk('SUCCESS')] }]);
      if (args[0] === 'pr' && args[1] === 'create') return 'https://example.test/pull/8\n';
      return '';
    };
    const said = [];
    const res = run(true, { cwd: W, gh: fakeGh, log: (m) => said.push(String(m)) }) || {};
    const og = makeGit(BARE);
    const trainSha = res.branch ? (() => { try { return og(['rev-parse', 'refs/heads/' + res.branch]); } catch (_) { return ''; } })() : '';
    ok(og(['rev-parse', 'refs/heads/main']) === mainBefore, '--go leaves origin main where it was (it never pushes main)');
    ok(!!trainSha && og(['show', trainSha + ':app/a.js']) === 'a rider', `--go pushes the train branch itself to origin (${res.branch || 'no branch'})`);
    const create = calls.find((a) => a[0] === 'pr' && a[1] === 'create') || [];
    const flag = (f) => { const i = create.indexOf(f); return i >= 0 ? create[i + 1] : undefined; };
    ok(flag('--base') === 'main' && !!res.branch && flag('--head') === res.branch, '--go opens a PR from the train branch into main (gh pr create --base main --head train/<stamp>)');
    ok(/#7 rider/.test(flag('--body') || ''), 'and the PR body lists every rider');
    ok(calls.indexOf(create) > calls.findIndex((a) => a[1] === 'list') && !!trainSha, 'the PR is opened after the branch is on origin');
    ok(said.some((l) => /gh pr checks/.test(l)) && !said.some((l) => /:main\b/.test(l)), 'and it says the PR\'s checks are the run, never to push :main');

    /* The same --go, end to end, for a rider that changes what the native app is built from, on a tree with no
       launch-smoke pass: nothing reaches origin and no PR is opened. The toolchain is staged (a Linux runner has
       no Xcode); the record lookup is the real one. */
    sg(['checkout', '-qb', 'rider-native', 'main']); put(SEED, 'app/sw.js', "const CACHE = 'little-log-v202';\n");
    put(SEED, 'native-ios/CubbyWidget/Generated.swift', 'struct W {}\n');
    sg(['add', '.']); sg(['commit', '-qm', 'rider native']); sg(['push', '-q', 'origin', 'rider-native']);
    const W2 = path.join(T, 'work2');
    makeGit(T)(['clone', '-q', BARE, W2]);
    const wg2 = makeGit(W2);
    wg2(['config', 'user.email', 't@t']); wg2(['config', 'user.name', 't']); wg2(['config', 'commit.gpgsign', 'false']);
    const trains = () => og(['for-each-ref', '--format=%(refname)', 'refs/heads/train/']).split('\n').filter(Boolean).sort().join(' ');
    const trainsBefore = trains(), createsBefore = calls.filter((a) => a[1] === 'create').length;
    const fakeGh2 = (args) => {
      calls.push(args);
      if (args[0] === 'pr' && args[1] === 'list') return JSON.stringify([{ number: 9, title: 'rider native', headRefName: 'rider-native', isDraft: false, baseRefName: 'main', statusCheckRollup: [chk('SUCCESS')] }]);
      if (args[0] === 'pr' && args[1] === 'create') return 'https://example.test/pull/10\n';
      return '';
    };
    const said2 = [];
    const probe0 = { toolchain: () => ({ xcode: 'Xcode staged', sdk: '27.2', newest: 'iOS 27.2' }) };
    const res2 = run(true, { cwd: W2, gh: fakeGh2, log: (m) => said2.push(String(m)), probe: probe0 }) || {};
    ok(res2.refused === true && res2.gate && res2.gate.touched.includes('native-ios/CubbyWidget/Generated.swift'), '--go of a native rider with no launch-smoke pass is refused', res2);
    ok(trains() === trainsBefore && calls.filter((a) => a[1] === 'create').length === createsBefore, 'and nothing reached origin, no PR was opened', trains());
    ok(said2.some((l) => /ios_launch_smoke\.sh/.test(l)), 'and it names the smoke to run');
  } catch (e) {
    ok(false, '--go self-test ran to its end: ' + (e && e.stack || e));
  } finally { fs.rmSync(T, { recursive: true, force: true }); }

  console.log(fails ? `TRAIN: FAIL (${fails})` : 'TRAIN: PASS');
  process.exit(fails ? 1 : 0);
}

if (require.main === module) {
  const a = process.argv.slice(2);
  if (a.includes('--self-test')) selfTest();
  else run(a.includes('--go'));
}
module.exports = { isGreen, resolveSwConflict, cacheOf, nativeGate, finish, run };
