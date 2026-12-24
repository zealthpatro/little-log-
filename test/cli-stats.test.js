/* A gate's Firebase CLI sends no usage stats, and its exit code still counts.
 *
 * On 23 Dec 2026 four emulator gates printed PASS, exited 0, and were reported red: the CLI on that Mac had usage
 * stats on, Google Analytics did not answer within its 5 s, and the CLI turned that into "An unexpected error has
 * occurred." and a red exit. tools/gates.js now gives every gate a config folder with the stats off (cliConfigDir).
 *
 * The real CLI, with the auth emulator only (no java). The stage is a home folder whose CLI config has usage on, as
 * on that Mac, and a stats host that takes the connection and never answers (a preload, so nothing leaves this
 * machine: every other host but loopback is refused).
 *   1  the stage bites: the same CLI, not through the runner, fails after a suite that passed
 *   2  through the runner (runGate, which runs every gate): green, and the stats host is never asked
 *   3  through the runner: a suite that fails is red, and an emulator that cannot start is red
 *   4  the person's own config is not written, and the rest of their config folder is still there for the gate
 * --self-test breaks the runner in a temp copy, one way at a time; each must turn exactly its rows red.
 *
 *   node test/cli-stats.test.js [--self-test]        CLI_STATS_RUNNER=<gates.js> grades another runner
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const RUNNER = path.resolve(process.env.CLI_STATS_RUNNER || path.join(ROOT, 'tools', 'gates.js'));
const STATS_HOST = 'www.google-analytics.com';
const made = [];
const temp = (n) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-cli-stats-' + n + '-')); made.push(d); return d; };
process.on('exit', () => { for (const d of made) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* best effort */ } } });

const ROW = {
  bites: '1: the stage bites: without the runner, a suite that passed ends in the CLI\'s error and a red exit',
  asked: '1: and it was the stats host that was asked, and never answered',
  green: '2: through the runner the same suite is green',
  quiet: '2: and the stats host was never asked',
  red: '3: a suite that fails is still red through the runner',
  down: '3: an emulator that cannot start is still red through the runner, and its suite never ran',
  own: '4: the person\'s own CLI config is byte for byte what it was',
  rest: '4: the rest of their config folder is still there for the gate',
};

/* Loaded into the CLI by NODE_OPTIONS. node-fetch asks https.request at call time, so replacing it here is enough. */
const PRELOAD = `
const fs = require('fs'), http = require('http'), https = require('https');
const real = http.request, loop = /^(localhost|127\\.0\\.0\\.1|\\[?::1\\]?)$/;
https.request = function (o) {
  const host = String((o && (o.hostname || o.host)) || '').split(':')[0];
  if (host === ${JSON.stringify(STATS_HOST)}) {
    fs.appendFileSync(process.env.CLI_STATS_ASKED, host + '\\n');
    return real.call(http, { host: '127.0.0.1', port: Number(process.env.CLI_STATS_DEAD), method: 'POST', path: '/' });
  }
  return real.call(http, { host: '127.0.0.1', port: 1, path: '/' });   // refused: nothing leaves this machine
};
const plain = http.request;
http.request = function (o, ...a) {
  const host = o && typeof o === 'object' && (o.hostname || o.host);
  return host && !loop.test(String(host).split(':')[0]) ? plain.call(http, { host: '127.0.0.1', port: 1, path: '/' }) : plain.call(http, o, ...a);
};
`;

function plainRun(cmd, cwd, env) {
  return new Promise((res) => {
    const p = spawn(cmd[0], cmd.slice(1), { cwd, env });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('error', (e) => res({ code: 127, out: out + e.message }));
    p.on('close', (code) => res({ code, out }));
  });
}

/* Every row against one runner. Returns { row key: [pass, detail] }. */
async function grade(runnerFile, withStage) {
  const gates = require(runnerFile);
  const got = {};
  const put = (k, c, x) => { got[k] = [!!c, x]; };
  const work = temp('work'), home = temp('home');
  const store = path.join(home, '.config', 'configstore', 'firebase-tools.json');
  fs.mkdirSync(path.dirname(store), { recursive: true });
  const OWN = JSON.stringify({ usage: true, 'analytics-uuid': '00000000-0000-4000-8000-000000000000' });
  fs.writeFileSync(store, OWN);
  fs.mkdirSync(path.join(home, '.config', 'git'));
  fs.writeFileSync(path.join(home, '.config', 'git', 'ignore'), 'zz-mine\n');
  const preload = path.join(work, 'preload.js');
  fs.writeFileSync(preload, PRELOAD);
  const sockets = new Set();
  const dead = net.createServer((s) => { sockets.add(s); s.on('error', () => {}); s.on('close', () => sockets.delete(s)); });
  await new Promise((r) => dead.listen(0, '127.0.0.1', r));

  let n = 0;
  /* One emulators:exec of `suite` (a node one-liner). `through` is how it is started. */
  const go = async (suite, through, busy) => {
    const dir = path.join(work, 'run' + (++n)), asked = path.join(dir, 'asked'), ran = path.join(dir, 'ran');
    fs.mkdirSync(dir);
    const p = await gates.freeRun(3);
    let hold = null;
    if (busy) { hold = net.createServer(); await new Promise((r) => hold.listen(p, '127.0.0.1', r)); }
    fs.writeFileSync(path.join(dir, 'firebase.json'), JSON.stringify({ emulators: { auth: { host: '127.0.0.1', port: p }, hub: { host: '127.0.0.1', port: p + 1 }, logging: { host: '127.0.0.1', port: p + 2 }, ui: { enabled: false }, singleProjectMode: true } }));
    const script = path.join(dir, 'suite.js');
    fs.writeFileSync(script, 'const fs = require("fs"), path = require("path");\n'
      + 'const cfg = process.env.XDG_CONFIG_HOME || path.join(require("os").homedir(), ".config");\n'
      + 'let mine = ""; try { mine = fs.readFileSync(path.join(cfg, "git", "ignore"), "utf8"); } catch (e) {}\n'
      + 'fs.writeFileSync(' + JSON.stringify(ran) + ', mine);\n' + suite);
    const env = Object.assign({}, process.env, { HOME: home, NODE_OPTIONS: '--require ' + preload, CLI_STATS_ASKED: asked, CLI_STATS_DEAD: String(dead.address().port) });
    delete env.XDG_CONFIG_HOME;
    const cmd = gates.firebaseCli().concat(['emulators:exec', '--only', 'auth', '--project', 'demo-cli-stats', '--config', path.join(dir, 'firebase.json'), '"' + process.execPath + '" "' + script + '"']);
    const r = await through(cmd, dir, env);
    if (hold) await new Promise((res) => hold.close(res));
    const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return null; } };
    return { code: r.code, out: r.out, asked: (read(asked) || '').split('\n').filter(Boolean).length, ran: read(ran) };
  };
  /* The runner reads its own process.env for the person's config folder, so the stage's home is there while it runs. */
  const runner = async (cmd, cwd, env) => {
    const saved = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
    process.env.HOME = home; delete process.env.XDG_CONFIG_HOME;
    try { return await gates.runGate('zz-cli-stats', cmd, cwd, null, env, 60); } finally {
      for (const k of Object.keys(saved)) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
  };
  const tail = (r) => ({ code: r.code, asked: r.asked, ran: r.ran, out: r.out.slice(-500) });
  const PASSES = 'console.log("suite: PASS");\n', FAILS = 'console.log("suite: FAIL"); process.exit(3);\n';
  try {
    const good = await go(PASSES, runner);
    put('green', good.code === 0 && good.ran !== null && /suite: PASS/.test(good.out), tail(good));
    put('quiet', good.ran !== null && good.asked === 0, tail(good));
    put('rest', good.ran === 'zz-mine\n', tail(good));
    const bad = await go(FAILS, runner);
    put('red', bad.ran !== null && /suite: FAIL/.test(bad.out) && bad.code !== 0 && bad.code !== null, tail(bad));
    const down = await go(PASSES, runner, true);
    put('down', down.ran === null && down.code !== 0 && down.code !== null, tail(down));
    put('own', fs.readFileSync(store, 'utf8') === OWN, fs.readFileSync(store, 'utf8'));
    if (withStage) {
      const raw = await go(PASSES, plainRun);
      put('bites', raw.code !== 0 && /suite: PASS/.test(raw.out) && /Script exited successfully/.test(raw.out) && /An unexpected error has occurred/.test(raw.out), tail(raw));
      put('asked', raw.asked > 0, tail(raw));
    }
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise((r) => dead.close(r));
  }
  return got;
}

/* A copy of the runner with one edit, beside links to the rest of its folder, in a tree whose test/ is this one's. */
function brokenRunner(from, to) {
  const src = fs.readFileSync(RUNNER, 'utf8');
  if (src.split(from).length !== 2) throw new Error('the edit no longer applies exactly once: ' + from);
  const t = temp('mutant');
  fs.mkdirSync(path.join(t, 'tools'));
  for (const f of fs.readdirSync(path.join(ROOT, 'tools'))) if (f !== 'gates.js') fs.symlinkSync(path.join(ROOT, 'tools', f), path.join(t, 'tools', f));
  fs.symlinkSync(path.join(ROOT, 'test'), path.join(t, 'test'));
  fs.writeFileSync(path.join(t, 'tools', 'gates.js'), src.replace(from, () => to));
  return path.join(t, 'tools', 'gates.js');
}
const MUTANTS = [
  ['the runner no longer hands gates the config folder', '  e.XDG_CONFIG_HOME = cliConfigDir();\n', '', ['green', 'quiet', 'own']],
  ['the config folder has the stats on', 'JSON.stringify({ usage: false })', 'JSON.stringify({ usage: true })', ['green', 'quiet']],
  ['the person\'s other config is not linked through', "if (n !== 'configstore') fs.symlinkSync", 'if (false) fs.symlinkSync', ['rest']],
  ['a gate\'s exit code is ignored', '      if (over || c === 0) return finish(c);\n', '      return finish(0);\n', ['red', 'down']],
];

(async () => {
  let pass = 0, fail = 0;
  const say = (ok, name, x) => { if (ok) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + (x === undefined ? '' : '\n         ' + JSON.stringify(x).slice(0, 1200))); } };
  console.log('the runner: ' + RUNNER);
  const real = await grade(RUNNER, true);
  for (const k of Object.keys(ROW)) say(real[k] && real[k][0], ROW[k], real[k] ? real[k][1] : 'the row did not run');
  if (process.argv.includes('--self-test')) {
    console.log('\n--self-test: a broken runner must turn exactly its rows red');
    for (const [name, from, to, want] of MUTANTS) {
      let red;
      try { const g = await grade(brokenRunner(from, to), false); red = Object.keys(g).filter((k) => !g[k][0]).sort(); } catch (e) { red = String(e.message || e); }
      say(Array.isArray(red) && red.join() === want.slice().sort().join(), name + ': ' + want.join(', '), { red });
    }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('CLI-STATS: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); console.log('CLI-STATS: FAIL'); process.exit(1); });
