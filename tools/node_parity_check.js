#!/usr/bin/env node
/* Does CI run the Node this Mac runs? One file says which major: .nvmrc. Everything else is held to it.
 *
 *   node tools/node_parity_check.js                judge this checkout and the node running the check
 *   node tools/node_parity_check.js --root=<dir>   judge another tree's .nvmrc, workflows and package.json files
 *                                                  (the red run: main 3989e21a's, CI on 22 and 20, no .nvmrc)
 *   node tools/node_parity_check.js --self-test    stage each way it must go red in temp copies, one green, then
 *                                                  judge this checkout
 *
 * WHY (15 Dec 2026, PR #90). CI's tree 8/8 shard hit its 45-minute timeout twice, silent, inside one gate.
 * Chrome opens a spare socket to each local server and never sends on it. On Node 24 and older server.close()
 * waits for that socket (105-190 s per server, 23 of 26 servers); on Node 26 it closes in a millisecond. Every
 * gate is verified on the founder's Mac, which runs Homebrew node 26, and CI ran setup-node '22', so the hang
 * existed only where nobody had watched the gate go red or green. Both sides now pin the Mac's major.
 *
 * .nvmrc ALSO SETS THE PRODUCTION BUILD. Cloudflare Workers Builds (merge to main = deploy) reads a root .nvmrc
 * in place of its preinstalled Node 24.22.1. Bumping .nvmrc changes CI, the Mac's gate and the deploy build at
 * once; the PR's "Workers Builds: cubby" check is the proof the build still works on the new major.
 * (.assetsignore keeps the file itself off the public site; tools/deploy_exclusion_check.js holds it there.)
 *
 * THE RULE (every line has a staged red in --self-test).
 *   .nvmrc exists and holds a bare major ("26"), the one source of truth.
 *   Every actions/setup-node step in .github/workflows names a version, and it is .nvmrc's major: read with
 *     node-version-file: .nvmrc (preferred), or a node-version whose major is the same. Not both: setup-node
 *     takes node-version and ignores the file. Not a moving target (lts/*, latest, >=22).
 *   A job that runs node, npm, npx or a node_modules/.bin tool sets Node up first; otherwise it runs whatever
 *     node the runner image carries this month.
 *   A cache of node_modules (actions/cache, cache/restore or cache/save) keys on hashFiles('.nvmrc'): a tree
 *     installed under one major, restored under another, loads native addons built for the old one (re2.node).
 *   A tracked package.json with engines.node says exactly .nvmrc's major ("26") or "26.x", nothing wider.
 *   The node running this check has .nvmrc's major, and so does the first node on PATH: gates.js spawns
 *     `node` by name for every gate, so that is the node every gate on this machine runs.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseYaml } = require('./ci_tier_check');   // one reader for the workflows, the one ci-tier trusts

const ROOT = path.join(__dirname, '..');
const ARGS = process.argv.slice(2);

/* The major of "26", 26, "v26", "26.x", "26.5.1"; null for anything that is not one fixed major. */
function majorOf(v) {
  const m = /^v?(\d+)(?:\.(?:\d+|x|\*)){0,2}$/i.exec(String(v === undefined || v === null ? '' : v).trim());
  return m ? Number(m[1]) : null;
}

function readNvmrc(root) {
  const p = path.join(root, '.nvmrc');
  if (!fs.existsSync(p)) return { major: null, problem: '.nvmrc is missing: nothing says which Node this repo runs, so CI and the Mac can drift apart unseen (CI ran 22 under a Mac on 26 until Dec 2026)' };
  const raw = fs.readFileSync(p, 'utf8');
  if (!/^\d+$/.test(raw.trim())) return { major: null, problem: '.nvmrc holds ' + JSON.stringify(raw.slice(0, 40)) + ', not a bare major such as 26: setup-node and nvm each resolve anything else their own way' };
  return { major: Number(raw.trim()) };
}

/* git with no GIT_* inherited: inside a hook git exports GIT_DIR, which would answer for another repo. */
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const git = (root, args) => spawnSync('git', args, { cwd: root, env: cleanEnv(), encoding: 'utf8' });

const SETUP = /^actions\/setup-node@/;
const CACHE = /^actions\/cache(\/(restore|save))?@/;
/* A run line that starts node: node, npm or npx as a command word, or a tool from node_modules/.bin. */
const RUNS_NODE = /(^|[\s;&|(`])(node|npm|npx)(\s|$)|node_modules\/\.bin\//m;
const given = (x) => x !== undefined && x !== null && String(x).trim() !== '';

/* .github/workflows against major (null when .nvmrc is missing or unreadable). steps: every setup-node step found. */
function judgeWorkflows(root, major) {
  const problems = [];
  let steps = 0;
  const dir = path.join(root, '.github', 'workflows');
  let names;
  try { names = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort(); }
  catch (e) { return { problems: ['.github/workflows could not be read: ' + e.message], steps }; }
  const want = major === null ? 'the major .nvmrc should name' : '.nvmrc\'s ' + major;
  for (const f of names) {
    let wf;
    try { wf = parseYaml(fs.readFileSync(path.join(dir, f), 'utf8')) || {}; }
    catch (e) { problems.push(f + ' could not be read: ' + e.message); continue; }
    for (const [job, j] of Object.entries(wf.jobs || {})) {
      let setUp = false, toldRun = false;
      ((j && j.steps) || []).forEach((s, i) => {
        if (!s) return;
        const at = f + ':' + job + ' step ' + (i + 1);
        const uses = String(s.uses || '');
        const w = s.with || {};
        if (SETUP.test(uses)) {
          steps++;
          setUp = true;
          const nv = w['node-version'], nf = w['node-version-file'];
          if (given(nv) && given(nf)) problems.push(at + ' sets both node-version (' + nv + ') and node-version-file (' + nf + '): setup-node takes node-version and ignores the file, so .nvmrc stops being the one source');
          else if (given(nf)) {
            if (path.posix.normalize(String(nf).trim()) !== '.nvmrc') problems.push(at + ' reads node-version-file: ' + nf + ', not .nvmrc, the one source');
          } else if (given(nv)) {
            const m = majorOf(nv);
            if (m === null) problems.push(at + ' asks for node-version: ' + nv + ', not one fixed major: it moves when Node releases, and the Mac does not. Use node-version-file: .nvmrc');
            else if (major === null) problems.push(at + ' pins Node ' + m + ' (node-version: ' + nv + ') and there is no .nvmrc for it to agree with. Use node-version-file: .nvmrc');
            else if (m !== major) problems.push(at + ' pins Node ' + m + ' (node-version: ' + nv + '), and .nvmrc says ' + major + ': CI would grade on another engine than the Mac. Use node-version-file: .nvmrc');
          } else problems.push(at + ' names no version: setup-node then keeps whatever node the runner image has on PATH, not ' + want + '. Add node-version-file: .nvmrc');
        }
        if (s.run !== undefined && !setUp && !toldRun && RUNS_NODE.test(String(s.run))) {
          toldRun = true;
          problems.push(f + ':' + job + ' runs node at step ' + (i + 1) + ' (' + String(s.run).trim().split('\n')[0].slice(0, 80) + ') before any actions/setup-node step: it gets the runner image\'s node, not ' + want);
        }
        if (CACHE.test(uses) && /node_modules/.test(String(w.path || '')) && !/hashFiles\([^)]*['"](\.\/)?\.nvmrc['"]/.test(String(w.key || '')))
          problems.push(at + ' caches ' + String(w.path).trim() + ' under "' + w.key + '", not keyed on hashFiles(\'.nvmrc\'): a tree installed under one Node major would be restored under another, native addons and all');
      });
    }
  }
  return { problems, steps };
}

/* Every tracked package.json: an engines.node there says .nvmrc's major ("26") or "26.x", nothing else. */
function judgeEngines(root, major) {
  const out = [];
  if (major === null) return out;
  const ls = git(root, ['ls-files', '-z', '*package.json']);
  if (ls.status !== 0) return ['git ls-files could not list the package.json files: ' + String(ls.stderr || ls.error || '').trim()];
  for (const rel of ls.stdout.split('\0').filter((f) => path.posix.basename(f) === 'package.json')) {
    let pkg;
    try { pkg = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')); } catch (e) { out.push(rel + ' could not be read: ' + e.message); continue; }
    const v = pkg && pkg.engines && pkg.engines.node;
    if (v !== undefined && v !== String(major) && v !== major + '.x')
      out.push(rel + ' engines.node ' + JSON.stringify(v) + ' is not "' + major + '" or "' + major + '.x", the major .nvmrc names: npm and the Mac would disagree about the engine');
  }
  return out;
}

/* run: { version, execPath, pathNode: { path, version, same } | null }. */
function judgeRunning(run, major) {
  const out = [];
  if (major === null) return out;
  const fix = 'Fix: brew install node@' + major + ' and make it the node on PATH (brew link --overwrite node@' + major
    + ', or put "$(brew --prefix node@' + major + ')/bin" first), or nvm install && nvm use (both read .nvmrc)';
  const where = run.execPath + (run.pathNode && run.pathNode.same ? ', the first node on PATH' : '');
  if (majorOf(run.version) !== major)
    out.push('the node running this check is ' + run.version + ' (' + where + '), and .nvmrc says ' + major + ': gates run on it, so this machine is not grading what CI grades. ' + fix);
  if (!run.pathNode) out.push('there is no node on PATH: gates.js spawns `node` by name for every gate. ' + fix);
  else if (!run.pathNode.same && majorOf(run.pathNode.version) !== major)
    out.push('the first node on PATH is ' + run.pathNode.version + ' (' + run.pathNode.path + '), and .nvmrc says ' + major + ': gates.js spawns that one for every gate. ' + fix);
  return out;
}

function firstOnPath(name, PATH) {
  for (const d of String(PATH || '').split(path.delimiter)) {
    if (!d) continue;
    const p = path.join(d, name);
    try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) return p; } catch (e) { /* next */ }
  }
  return null;
}
function realRunning(PATH = process.env.PATH) {
  const execPath = process.execPath;
  const p = firstOnPath('node', PATH);
  let pathNode = null;
  if (p) {
    let same = false;
    try { same = fs.realpathSync(p) === fs.realpathSync(execPath); } catch (e) { same = false; }
    if (same) pathNode = { path: p, version: process.version, same: true };
    else {
      const r = spawnSync(p, ['-v'], { encoding: 'utf8', timeout: 10000 });
      pathNode = { path: p, version: String(r.stdout || '').trim() || '(no answer to -v)', same: false };
    }
  }
  return { version: process.version, execPath, pathNode };
}

function judge(root, run) {
  const nv = readNvmrc(root);
  const wf = judgeWorkflows(root, nv.major);
  const problems = [].concat(nv.problem ? [nv.problem] : [], wf.problems, judgeEngines(root, nv.major), judgeRunning(run, nv.major));
  return { problems, major: nv.major, steps: wf.steps };
}

function report(root, run) {
  const r = judge(root, run);
  console.log('\nNode parity: .nvmrc, the workflows, package.json engines and this machine\'s node (' + (path.relative(ROOT, root) || '.') + ')\n');
  console.log('  node running this check: ' + run.version + ' at ' + run.execPath + (run.pathNode && !run.pathNode.same ? '; first node on PATH: ' + run.pathNode.version + ' at ' + run.pathNode.path : ''));
  if (!r.problems.length) console.log('  ok   .nvmrc says ' + r.major + '; all ' + r.steps + ' setup-node steps read it, every node_modules cache keys on it, and this machine runs Node ' + r.major);
  for (const x of r.problems) console.log('  FAIL ' + x);
  return r.problems;
}

function selfTest() {
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 700) : '')); } };
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-node-parity-'));
  let k = 0;
  console.log('\nself-test: each way Node parity can break, staged in a temp copy of .nvmrc and the workflows\n');
  try {
    const wfDir = path.join(ROOT, '.github', 'workflows');
    const src = Object.fromEntries(fs.readdirSync(wfDir).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, fs.readFileSync(path.join(wfDir, f), 'utf8')]));
    const realNvmrc = fs.existsSync(path.join(ROOT, '.nvmrc')) ? fs.readFileSync(path.join(ROOT, '.nvmrc'), 'utf8') : null;
    const M = majorOf(String(realNvmrc || '').trim()) || 26;
    const ON = { version: 'v' + M + '.5.1', execPath: '/staged/node' + M + '/bin/node', pathNode: { path: '/staged/node' + M + '/bin/node', version: 'v' + M + '.5.1', same: true } };
    const must = (s, a, b) => { if (!s.includes(a)) throw new Error('plant does not apply: ' + a); return s.replace(a, b); };
    /* A temp root, a git repo of its own: .nvmrc (null = none), the real workflows through edit(file, text),
       extra files { rel: text }, tracked (git add) so the package.json rule's git ls-files sees them. */
    const stage = ({ nvmrc = realNvmrc, edit = (f, s) => s, files = {} } = {}) => {
      const d = path.join(T, 'r' + (k++));
      fs.mkdirSync(path.join(d, '.github', 'workflows'), { recursive: true });
      if (nvmrc !== null) fs.writeFileSync(path.join(d, '.nvmrc'), nvmrc);
      for (const [f, s] of Object.entries(src)) fs.writeFileSync(path.join(d, '.github', 'workflows', f), edit(f, s));
      for (const [rel, s] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), s); }
      const g = (a) => { const r = git(d, a); if (r.status !== 0) throw new Error('git ' + a.join(' ') + ' in a staged root: ' + r.stderr); };
      g(['init', '-q']);
      if (Object.keys(files).length) g(['add', '--'].concat(Object.keys(files)));
      return d;
    };
    const P = (opts, run) => judge(stage(opts), run || ON).problems;
    const red = (label, opts, want, run) => { const p = P(opts, run); ok(label + ': red', p.some((x) => want.test(x)), p); };

    /* The reader, against a plain text count: a reader that found no step would pass every rule below. */
    const textCount = Object.values(src).reduce((n, s) => n + (s.match(/^\s*-?\s*uses:\s*actions\/setup-node@/gm) || []).length, 0);
    const found = judge(stage(), ON).steps;
    ok('the reader finds every setup-node step a text search finds (' + found + ' of ' + textCount + ')', textCount > 0 && found === textCount, { found, textCount });

    const FILE = "node-version-file: '.nvmrc'";
    const G = (f0, a, b) => ({ edit: (f, s) => (f === f0 ? must(s, a, b) : s) });
    red('a workflow back at 22 (gates.yml\'s first setup-node step)', G('gates.yml', FILE, "node-version: '22'"), /^gates\.yml:gates step \d+ pins Node 22 \(node-version: 22\), and \.nvmrc says \d+/);
    red('teach.yml back at 20, as it was before Dec 2026', G('teach.yml', FILE, "node-version: '20'"), /^teach\.yml:teach-guard step \d+ pins Node 20/);
    red('a moving target (node-version: lts/*)', G('gates.yml', FILE, "node-version: 'lts/*'"), /asks for node-version: lts\/\*, not one fixed major/);
    red('a setup-node step that names no version', G('teach.yml', "      - uses: actions/setup-node@v4\n        with:\n          " + FILE + '\n', '      - uses: actions/setup-node@v4\n'), /^teach\.yml:teach-guard step \d+ names no version/);
    red('node-version-file pointing at another file', G('gates.yml', FILE, "node-version-file: '.node-version'"), /reads node-version-file: \.node-version, not \.nvmrc/);
    red('both node-version and node-version-file (setup-node takes the first)', G('gates.yml', FILE, FILE + "\n          node-version: '" + M + "'"), /sets both node-version/);
    red('a job that runs node with no setup-node step (teach.yml\'s removed)', G('teach.yml', "      - uses: actions/setup-node@v4\n        with:\n          " + FILE + '\n', ''), /^teach\.yml:teach-guard runs node at step \d+ \(node tools\/teach_gate\.js\) before any actions\/setup-node step/);
    red('the test/ cache keyed node22 again (a tree built under 22, restored under ' + M + ')', G('gates.yml', "-node-${{ hashFiles('.nvmrc') }}-", '-node22-'), /^gates\.yml:tree step \d+ caches test\/node_modules under ".*node22.*", not keyed on hashFiles\('\.nvmrc'\)/);
    for (const half of ['restore', 'save'])
      red('the test/ cache on actions/cache/' + half + ' keyed node22', { edit: (f, s) => (f === 'gates.yml' ? must(must(s, "-node-${{ hashFiles('.nvmrc') }}-", '-node22-'), 'id: test-deps\n        uses: actions/cache@', 'id: test-deps\n        uses: actions/cache/' + half + '@') : s) }, /^gates\.yml:tree step \d+ caches test\/node_modules under ".*node22.*", not keyed on hashFiles\('\.nvmrc'\)/);
    red('no .nvmrc', { nvmrc: null }, /^\.nvmrc is missing/);
    for (const bad of ['v' + M + '\n', M + '.5.1\n', 'lts/*\n', M + '\n# the Mac\n'])
      red('.nvmrc holding ' + JSON.stringify(bad) + ', not a bare major', { nvmrc: bad }, /^\.nvmrc holds .*, not a bare major/);
    const N24 = { version: 'v24.24.0', execPath: '/staged/node24/bin/node', pathNode: { path: '/staged/node24bin/node', version: 'v24.24.0', same: true } };
    red('the running node injected as 24 (names the binary and the fix)', {}, new RegExp('^the node running this check is v24\\.24\\.0 \\(/staged/node24/bin/node, the first node on PATH\\), and \\.nvmrc says ' + M + ':.*brew install node@' + M + '.*nvm install && nvm use'), N24);
    const N24path = { version: ON.version, execPath: ON.execPath, pathNode: { path: '/staged/node24bin/node', version: 'v24.24.0', same: false } };
    red('the check on ' + M + ' but the first node on PATH 24 (what every gate runs)', {}, /^the first node on PATH is v24\.24\.0 \(\/staged\/node24bin\/node\)/, N24path);
    red('no node on PATH at all', {}, /^there is no node on PATH/, { version: ON.version, execPath: ON.execPath, pathNode: null });
    const pkg = (v) => JSON.stringify({ name: 'x', private: true, engines: { node: v } }, null, 2);
    red('a tracked test/package.json with engines.node "22.x"', { files: { 'test/package.json': pkg('22.x') } }, new RegExp('^test/package\\.json engines\\.node "22\\.x" is not "' + M + '" or "' + M + '\\.x"'));

    /* Companions: each matcher can also say yes, so a green above is never a matcher that cannot see. */
    const engP = P({ files: { 'package.json': pkg(String(M)), 'test/package.json': pkg(M + '.x') } });
    ok('companion: tracked engines.node "' + M + '" (package.json) and "' + M + '.x" (test/package.json): green', engP.length === 0, engP);
    /* A shim first on PATH (another file, as volta's or asdf's is) that runs a node of the same major. Real:
       written to disk, found by the PATH walk, asked -v. Judged against the major it answers, so any node can run this. */
    const shimDir = path.join(T, 'shim');
    fs.mkdirSync(shimDir);
    fs.writeFileSync(path.join(shimDir, 'node'), '#!/bin/sh\nexec "' + process.execPath + '" "$@"\n', { mode: 0o755 });
    const shimRun = realRunning(shimDir + path.delimiter + process.env.PATH);
    const shimP = judge(stage({ nvmrc: majorOf(process.version) + '\n' }), shimRun).problems;
    ok('companion: a shim first on PATH, another file running the same major: green', shimRun.pathNode && !shimRun.pathNode.same && shimRun.pathNode.path === path.join(shimDir, 'node') && shimP.length === 0, { pathNode: shimRun.pathNode, problems: shimP });
    const litP = P(G('gates.yml', FILE, "node-version: '" + M + "'"));
    ok('companion: a node-version: \'' + M + '\' that agrees with .nvmrc: green (the "pins Node" matcher can say yes)', litP.length === 0, litP);
    const realP = P({});
    ok('companion: the real .nvmrc and workflows staged unaltered, on Node ' + M + ': green', realP.length === 0, realP);
  } catch (e) { ok('the self-test ran to its end', false, e && e.stack || String(e)); }
  finally { fs.rmSync(T, { recursive: true, force: true }); }
  const p = report(ROOT, realRunning());
  p.length ? fail++ : pass++;
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  return fail;
}

if (require.main === module) {
  if (ARGS.includes('--self-test')) { const f = selfTest(); console.log('NODE-PARITY: ' + (f ? 'FAIL' : 'PASS')); process.exit(f ? 1 : 0); }
  const r = (ARGS.find((a) => a.startsWith('--root=')) || '').slice(7);
  const p = report(r ? path.resolve(r) : ROOT, realRunning());
  console.log('\nNODE-PARITY: ' + (p.length ? 'FAIL' : 'PASS'));
  process.exit(p.length ? 1 : 0);
}
module.exports = { majorOf, readNvmrc, judgeWorkflows, judgeEngines, judgeRunning, judge };
