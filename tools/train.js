#!/usr/bin/env node
/* The daily merge train (docs/RELEASE-TRAIN.md).
 *
 * Push = deploy, and every push runs the full pre-push suite on one Mac (~45-60 min). Five chats pushing
 * five times is five suites queued behind each other and a machine too loaded to finish any of them
 * (26 Nov 2026). The train turns N green PRs into ONE push: it merges every green, non-draft PR into a
 * local train branch cut from origin/main, makes the service-worker CACHE end above production's, and
 * lands them as ONE PR, so the full suite runs once for all of them (node tools/gates.js on the train
 * branch before --go, then CI on its PR).
 *
 *   node tools/train.js             build the train branch locally and report; pushes nothing
 *   node tools/train.js --go        same, then land it the only way protected main allows: push the branch
 *                                   train/<stamp> (plain, never to main) and open its PR into main. The root
 *                                   merges it with `gh pr merge --merge` once its checks are green.
 *   node tools/train.js --self-test stage the conflicts it must handle in a temp repo, then judge
 *
 * A train that changes what the native app is BUILT from (tools/launch_smoke_record.js NATIVE: capacitor
 * config, cap-web/, native-ios/, the cap_ios_* tools, package*.json) needs tools/ios_launch_smoke.sh to have
 * passed on THIS tree with this Xcode and the newest iOS runtime: the 2026.46.1 beta crashed at launch on every
 * iPhone because nothing had opened it there. --go refuses without one, and so does the pre-push hook for ANY
 * push to main or train/* (`launch_smoke_record.js gate`), which is the gate a hand-pushed train meets too.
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

function run(go) {
  const cwd = process.cwd();
  const git = makeGit(cwd);
  if (git(['status', '--porcelain'])) { console.error('✋ Working tree not clean. The train needs a clean checkout.'); process.exit(1); }
  git(['fetch', 'origin', 'main']);
  const raw = execFileSync('gh', ['pr', 'list', '--state', 'open', '--base', 'main', '--limit', '50',
    '--json', 'number,title,headRefName,isDraft,baseRefName,statusCheckRollup'], { encoding: 'utf8' });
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
  const body = 'The daily train (docs/RELEASE-TRAIN.md). Riders, in merge order:\n\n' + merged.map((m) => `- #${m.number} ${m.title}`).join('\n')
    + `\n\nCACHE v${base} -> v${v}.` + (skipped.length ? '\n\nSkipped (conflicts; their chats rebase):\n' + skipped.map((x) => `- #${x.pr.number} ${x.pr.title}`).join('\n') : '');
  const r = finish(git, cwd, { go, branch, base: 'origin/main', push: () => land(branch, body) });
  if (r.refused) process.exitCode = 1;
  if (r.pushed) console.log('▸ Opened. Next: `gh pr checks --watch`, then `gh pr merge --merge`; then the Live boot workflow on main and the live CACHE.');
}

/* The ONLY commands a train lands with. Main is protected (PR + green CI, enforce_admins), so a push to main
   is refused; the train pushes its own branch, plainly (no force, no refspec onto another ref), and opens the
   PR. The pre-push hook runs on that push, launch gate included. The self-test reads these back. */
function landCommands(branch, body) {
  return [
    ['git', ['push', 'origin', branch]],
    ['gh', ['pr', 'create', '--base', 'main', '--head', branch, '--title', `Train ${branch.replace('train/', '')}`, '--body', body]],
  ];
}
function land(branch, body) {
  for (const [cmd, args] of landCommands(branch, body)) execFileSync(cmd, args, { stdio: 'inherit', env: cleanEnv() });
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
  if (!go) { log(`▸ Dry run. To ship: rerun with --go${g.ok ? '' : ' after the launch smoke'}.`); return { pushed: false, gate: g }; }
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

    // The landing commands themselves, run for real against a temp origin: protected main is never pushed,
    // and nothing is forced. A diverged branch of the same name must be refused, not overwritten.
    const origin = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-train-origin-'));
    try {
      makeGit(origin)(['init', '-q', '--bare', '-b', 'main']);
      git(['remote', 'add', 'origin', origin]);
      git(['push', '-q', 'origin', 'main']);
      const mainBefore = makeGit(origin)(['rev-parse', 'main']);
      // Someone else's train of the same name, on a commit that is not in ours: only a force could replace it.
      const theirs = git(['commit-tree', 'main^{tree}', '-p', 'main', '-m', 'their train']);
      git(['push', '-q', 'origin', theirs + ':refs/heads/train/202611280000']);
      git(['branch', 'train/202611280000']); // ours, as run() cuts it
      const cmds = landCommands('train/202611280000', 'riders');
      ok(cmds[0][0] === 'git' && cmds[0][1].join(' ') === 'push origin train/202611280000', 'the push is `git push origin train/<stamp>`: the branch itself, nothing else', cmds[0]);
      ok(!cmds[0][1].some((a) => /^(-f|--force.*|\+.*|.*:.*)$/.test(a)), 'no force, no + refspec, no src:dst onto another ref (main)', cmds[0][1]);
      ok(cmds[1][0] === 'gh' && cmds[1][1].slice(0, 2).join(' ') === 'pr create' && cmds[1][1][cmds[1][1].indexOf('--base') + 1] === 'main'
        && cmds[1][1][cmds[1][1].indexOf('--head') + 1] === 'train/202611280000', 'then a PR from that branch into main (the only way protected main takes a change)', cmds[1]);
      const at = (ref) => { try { return makeGit(origin)(['rev-parse', '--verify', '-q', ref]); } catch (_) { return null; } };
      const pushIn = (args) => { try { execFileSync('git', args, { cwd: dir, env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] }); return true; } catch (_) { return false; } };
      ok(!pushIn(cmds[0][1]) && at('train/202611280000') === theirs, 'run for real onto a diverged branch of that name: refused, theirs kept (never forced)');
      git(['branch', 'train/202611280001']); // the train branch, as run() cuts it
      ok(pushIn(landCommands('train/202611280001', '')[0][1]) && at('train/202611280001') === git(['rev-parse', 'HEAD']), 'run for real with a new stamp: the branch lands on origin');
      ok(at('main') === mainBefore, 'and origin main is untouched by any of it', at('main'));
    } finally { fs.rmSync(origin, { recursive: true, force: true }); }
    const src = fs.readFileSync(__filename, 'utf8');
    const runSrc = src.slice(src.indexOf('function run(go)'), src.indexOf('/* The ONLY commands a train lands with.'));
    ok(!/['"]push['"]/.test(runSrc) && /finish\(git, cwd, \{[^}]*push: \(\) => land\(branch, body\)/.test(runSrc), 'run() lands only through finish() and land(), so the gate cannot be stepped round', runSrc.slice(-400));
    const landSrc = src.slice(src.indexOf('function land('), src.indexOf('/* Does this train change'));
    ok(/for \(const \[cmd, args\] of landCommands\(branch, body\)\) execFileSync\(cmd, args,/.test(landSrc), 'land() runs exactly landCommands(), the commands read back above', landSrc);
    ok(smoke.dirOf(dir).startsWith(fs.realpathSync(path.join(dir, '.git'))) || smoke.dirOf(dir).startsWith(path.join(dir, '.git')), 'records live in the git dir, never in the tree');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }

  console.log(fails ? `TRAIN: FAIL (${fails})` : 'TRAIN: PASS');
  process.exit(fails ? 1 : 0);
}

if (require.main === module) {
  const a = process.argv.slice(2);
  if (a.includes('--self-test')) selfTest();
  else run(a.includes('--go'));
}
module.exports = { isGreen, resolveSwConflict, cacheOf, nativeGate, finish, landCommands };
