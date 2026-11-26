/* Is the harness layer real? .claude/settings.json hooks, their scripts, and .claude/rules.
 *
 *   node tools/harness_check.js
 *   node tools/harness_check.js --self-test     also prove every line here can go red
 *   node tools/harness_check.js --strict        an over-budget memory index fails instead of warning
 *
 * WHY. CLAUDE.md is context, not enforcement. The docs say to block an action regardless of what
 * Claude decides you use a PreToolUse hook, and that hooks in .claude/settings.json ship with the
 * repo. So this repo now has them. But a hook is a shell script named in a JSON file, which is the
 * exact shape of thing that looks installed and does nothing: the pre-push hook sat dead for three
 * weeks that way (docs/postmortems/2026-09-04-pre-push-hook-dead-on-arrival.md). So this does not
 * ask whether the files exist. It runs the guard with real commands on stdin and asserts allow and
 * deny, runs the session hook and asserts it speaks, and checks every path the rules name.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SELF_TEST = process.argv.includes('--self-test');
const STRICT = process.argv.includes('--strict');
const RULES_MAX_LINES = 120;
/* Token budget (.claude/rules/ways-of-working.md): these load into every session before the first word. */
const BUDGET = { claudemd: 4096, rule: 9216, memory: 8192 };
function memoryIndex(root) {
  /* Claude Code keys auto-memory by the MAIN checkout's path, so a worktree shares it. Absent on CI: skipped. */
  let common = null;
  try { common = path.resolve(root, require('child_process').execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch (e) { return null; }
  const key = path.dirname(common).replace(/[^A-Za-z0-9]/g, '-');
  return path.join(require('os').homedir(), '.claude', 'projects', key, 'memory', 'MEMORY.md');
}
const EVENTS = new Set(['SessionStart','Setup','UserPromptSubmit','UserPromptExpansion','PreToolUse','PermissionRequest',
  'PermissionDenied','PostToolUse','PostToolUseFailure','PostToolBatch','Notification','MessageDisplay','SubagentStart',
  'SubagentStop','TaskCreated','TaskCompleted','Stop','StopFailure','TeammateIdle','InstructionsLoaded','ConfigChange',
  'CwdChanged','DirectoryAdded','FileChanged','WorktreeCreate','WorktreeRemove','PreCompact','PostCompact',
  'PreModelSwitch','PostModelSwitch','Elicitation','ElicitationResult','SessionEnd']);
// Mirrors tools/claudemd_check.js pathTokens on purpose; keep the two in step.
const EXT = /\.(md|js|py|rules|toml|css|html|sh|json|xml|txt)$/;
const SKIP = new Set(['tools/node_modules']);
function pathTokens(text) {
  const out = new Set();
  for (const raw of text.split(/[\s`"'()]+/)) {
    let t = raw.replace(/[.,:;!?—]+$/, '');
    if (!t || t.includes('*') || t.includes('..') || t.includes('$') || /^https?:/.test(t)) continue;
    if (t.startsWith('/')) t = t.slice(1);
    if (!t) continue;
    if (!(t.includes('/') || EXT.test(t) || /^\.[A-Za-z][A-Za-z0-9_.]*$/.test(t))) continue;
    out.add(t.replace(/\/$/, ''));
  }
  return [...out];
}

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(x).slice(0, 300) : '')); } };

function runHook(script, stdinJson) {
  const r = spawnSync('sh', [script], { input: stdinJson, encoding: 'utf8', env: Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: ROOT }), timeout: 20000 });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
const bashCall = (command) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });

function check(root, label, memPath, strict) {
  console.log('\n' + label);
  const size = (p) => { try { return fs.statSync(p).size; } catch (e) { return -1; } };
  const cm = size(path.join(root, 'CLAUDE.md'));
  if (cm >= 0) ok('CLAUDE.md within the ' + BUDGET.claudemd + ' byte token budget (' + cm + ')', cm <= BUDGET.claudemd, 'cut a line before adding one');
  const mem = memPath === undefined ? memoryIndex(root) : memPath;
  const ms = mem ? size(mem) : -1;
  /* The index lives outside the repo, so any session adding a pointer mid-release would turn every pre-push red
     over a file nobody pushed. It warns here; --strict (and the self-test) make it fail. */
  if (ms >= 0) {
    const name = 'memory index within the ' + BUDGET.memory + ' byte token budget (' + ms + ')';
    if (ms <= BUDGET.memory || strict) ok(name, ms <= BUDGET.memory, mem + ': pointers only, detail goes in the memory files');
    else console.log('  WARN ' + name + '\n         ' + mem + ': trim it; run with --strict to fail on this');
  }
  const sp = path.join(root, '.claude', 'settings.json');
  let settings = null;
  try { settings = JSON.parse(fs.readFileSync(sp, 'utf8')); } catch (e) { settings = null; }
  ok('.claude/settings.json exists and parses', !!settings, sp);
  const hooks = (settings && settings.hooks) || {};
  const events = Object.keys(hooks);
  ok('it registers at least one hook event', events.length > 0);
  for (const ev of events) ok('event "' + ev + '" is one Claude Code fires', EVENTS.has(ev), ev);
  const cmds = [];
  for (const ev of events) for (const group of hooks[ev] || []) for (const h of group.hooks || []) if (h.command) cmds.push({ ev, cmd: h.command });
  for (const { ev, cmd } of cmds) {
    const p = cmd.replace('${CLAUDE_PROJECT_DIR}', root);
    ok(ev + ' hook script exists: ' + path.relative(root, p), fs.existsSync(p), p);
    let exe = false; try { exe = (fs.statSync(p).mode & 0o111) !== 0; } catch (e) {}
    ok('and it is executable here', exe, p);
    /* And committed that way, or every clone gets a hook the harness cannot run (see hooks_check). */
    const rel = path.relative(root, p).split(path.sep).join('/');
    let committed = '';
    try { committed = spawnSync('git', ['ls-tree', 'HEAD', '--', rel], { cwd: root, encoding: 'utf8' }).stdout.split(/\s+/)[0] || ''; } catch (e) {}
    if (committed) ok('and committed as 100755, so a clone can run it', committed === '100755', rel + ' is ' + committed + ' (fix: git update-index --chmod=+x ' + rel + ')');
  }
  ok('PreToolUse is guarded on Bash', cmds.some((c) => c.ev === 'PreToolUse'));
  ok('SessionStart reports enforcement state', cmds.some((c) => c.ev === 'SessionStart'));

  /* Behaviour, not existence. */
  const guard = path.join(root, '.claude', 'hooks', 'guard-bash.sh');
  if (fs.existsSync(guard)) {
    /* Executing these must be denied. */
    const denyCases = ['git push origin main --no-verify', 'git worktree remove ../x', 'git branch -D claude/foo',
      'git stash pop', 'git reset --hard origin/main', 'rm -rf .claude/worktrees/abc', 'rm -rf /', 'rm -rf app',
      'rm -rf ./tools/node_modules', 'cd /tmp && git stash drop', 'M=/x; cd $M && git clean -fd'];
    for (const c of denyCases) {
      const r = runHook(guard, bashCall(c));
      ok('guard DENIES: ' + c, r.code === 2 && /"permissionDecision":"deny"/.test(r.out), 'exit ' + r.code + ' ' + r.out.slice(0, 80));
    }
    /* MENTIONING them must not be. The first guard blocked a test fixture inside a heredoc and a scratch
       rm under /tmp, which is how a guard teaches people to route around it. Every case below is a real
       command this repo's own tooling runs. */
    const allowCases = ['git status', 'node tools/gates.js', 'git commit -o app/index.html -m x', 'git stash list', 'ls -la',
      'rm -rf /tmp/fresh-clone', 'rm -rf /private/tmp/claude-501/x/scratch', 'rm -rf node_modules/.cache',
      'echo "git stash pop is blocked here"', 'grep -c "git reset --hard" tools/harness_check.js',
      "cat <<'EOF'\nrm -rf app\ngit worktree remove x\nEOF", "python3 - <<'PY'\ns='rm -rf .claude/worktrees/abc'\nPY",
      'cp .claude/hooks/guard-bash.sh .claude/worktrees/eager/.claude/hooks/guard-bash.sh', 'git push origin main'];
    for (const c of allowCases) {
      const r = runHook(guard, bashCall(c));
      ok('guard allows: ' + c.split('\n')[0].slice(0, 60), r.code === 0 && r.out === '', 'exit ' + r.code + ' ' + r.out.slice(0, 80));
    }
    const bad = runHook(guard, 'not json at all');
    ok('guard fails OPEN on malformed input, never blocks by accident', bad.code === 0, 'exit ' + bad.code);
  }
  const ss = path.join(root, '.claude', 'hooks', 'session-start.sh');
  if (fs.existsSync(ss)) {
    const r = runHook(ss, '{}');
    ok('session-start exits 0 and says something', r.code === 0 && r.out.length > 20, 'exit ' + r.code + ' "' + r.out.slice(0, 60) + '"');
    ok('and it names where the rules live', /\.claude\/rules\//.test(r.out), r.out.slice(0, 120));
  }

  /* The rules files: short, and every path they name exists. */
  const rd = path.join(root, '.claude', 'rules');
  const rules = fs.existsSync(rd) ? fs.readdirSync(rd).filter((f) => f.endsWith('.md')) : [];
  ok('.claude/rules has at least one rule file', rules.length > 0);
  for (const f of rules) {
    const text = fs.readFileSync(path.join(rd, f), 'utf8');
    const lines = text.split('\n').length;
    ok(f + ' stays under ' + RULES_MAX_LINES + ' lines (' + lines + ')', lines <= RULES_MAX_LINES);
    const bytes = Buffer.byteLength(text);
    ok(f + ' within the ' + BUDGET.rule + ' byte token budget (' + bytes + ')', bytes <= BUDGET.rule, 'cut a line before adding one');
    /* .git paths resolve against git's COMMON dir. In a worktree .git is a file pointing at the main
       repository, so ".git/hooks" never exists under root there and this went red in every worktree over
       a rules file that was correct. Same fix, same reason, as tools/claudemd_check.js. */
    let gitCommon = null;
    try { gitCommon = path.resolve(root, require('child_process').execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch (e) {}
    const named = (t) => (gitCommon && (t === '.git' || t.indexOf('.git/') === 0)) ? path.join(gitCommon, t.slice(5)) : path.join(root, t);
    const missing = pathTokens(text).filter((t) => !SKIP.has(t) && !fs.existsSync(named(t)));
    ok(f + ' names only paths that exist', missing.length === 0, 'missing: ' + missing.join(', '));
  }
}

console.log('\nharness: are the hooks and rules that every session gets actually real?');
check(ROOT, 'this checkout', undefined, STRICT);

if (SELF_TEST) {
  /* Stage the failures this gate exists to catch, in a scratch tree, and require red. */
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-red-'));
  fs.mkdirSync(path.join(tmp, '.claude', 'hooks'), { recursive: true });
  fs.mkdirSync(path.join(tmp, '.claude', 'rules'), { recursive: true });
  fs.writeFileSync(path.join(tmp, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '${CLAUDE_PROJECT_DIR}/.claude/hooks/missing.sh' }] }], Bogus: [] } }));
  fs.writeFileSync(path.join(tmp, '.claude', 'hooks', 'guard-bash.sh'), '#!/bin/sh\nexit 0\n'); // a guard that never denies
  fs.chmodSync(path.join(tmp, '.claude', 'hooks', 'guard-bash.sh'), 0o755);
  fs.writeFileSync(path.join(tmp, '.claude', 'rules', 'r.md'), '# r\nSee tools/does_not_exist.js\n');
  fs.writeFileSync(path.join(tmp, '.claude', 'rules', 'fat.md'), '# fat\n' + ('x'.repeat(200) + '\n').repeat(50)); // over budget, under the line cap
  fs.writeFileSync(path.join(tmp, 'CLAUDE.md'), 'y'.repeat(BUDGET.claudemd + 1));
  fs.writeFileSync(path.join(tmp, 'MEMORY.md'), 'z'.repeat(BUDGET.memory + 1));
  const before = fail;
  const quiet = console.log; const seen = []; console.log = (l) => seen.push(String(l));
  check(tmp, 'self-test scratch', path.join(tmp, 'MEMORY.md'), true);
  console.log = quiet;
  const staged = fail - before;
  fail = before; // the scratch failures are the point, not a verdict on this checkout
  console.log('\nself-test');
  ok('a missing hook script, a bogus event, a guard that never denies, and a stale path all go RED (' + staged + ' lines)', staged >= 11, staged);
  /* Each budget line by name, so one going quiet cannot hide behind the others. */
  /* And the default path: the same over-budget index must WARN, never FAIL, or a release is blocked again. */
  const seen2 = []; const f2 = fail; console.log = (l) => seen2.push(String(l));
  check(tmp, 'self-test scratch, not strict', path.join(tmp, 'MEMORY.md'), false);
  console.log = quiet; fail = f2;
  ok('without --strict an over-budget memory index WARNs and does not FAIL',
    seen2.some((l) => l.startsWith('  WARN memory index within')) && !seen2.some((l) => l.startsWith('  FAIL memory index within')));
  for (const what of ['CLAUDE.md within', 'memory index within', 'fat.md within']) ok('an over-budget ' + what.split(' within')[0] + ' goes RED', seen.some((l) => l.startsWith('  FAIL ' + what)));
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
console.log('HARNESS: ' + (fail ? 'FAIL' : 'PASS') + '\n');
process.exit(fail ? 1 : 0);
