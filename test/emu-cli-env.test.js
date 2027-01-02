/* Emulator gates run the Firebase CLI quietly, and when the CLI dies with its catch-all error the gate shows why.
 *
 * 28 Nov 2026: three emulator gates printed PASS, then the CLI said "Error: An unexpected error has occurred." while
 * shutting down, exit 2, and two pushes were refused. The stack only goes to firebase-debug.log in the CLI's cwd, which
 * the next clean run (or the test's own temp-dir cleanup) deletes, so the cause was never seen
 * (~/cubby-reports/findings/emulator-shutdown-error.md). tools/emu_env.js gives every emulator gate one env:
 *   1. NODE_OPTIONS preloads tools/emu_cli_preload.js; inside the Firebase CLI only, an exit with code 2 copies the tail
 *      of firebase-debug.log to stderr, so it lands in the gate's output before anything can delete it;
 *   2. NO_UPDATE_NOTIFIER=1 and a private XDG_CONFIG_HOME: no update check, and the CLI's usage pings to Google are off
 *      (its configstore, where `usage` lives, is no longer the user's).
 *
 *   node test/emu-cli-env.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0, finished = false;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (extra !== undefined ? '  ' + String(extra).slice(0, 400) : '')); }
};
process.on('beforeExit', () => { if (!finished) { console.log('EMU-CLI-ENV: FAIL (ended before its summary)'); process.exitCode = 1; } });

let emu = null;
try { emu = require(path.join(ROOT, 'tools', 'emu_env.js')); } catch (e) { ok('tools/emu_env.js loads', false, e.message); }

const ports = { FS_PORT: 1, AUTH_PORT: 2 };
const base = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_OPTIONS: '--max-old-space-size=4096' };
const env = emu ? emu.emuEnv(ports, base) : base;

console.log('\n1. the env every emulator gate gets');
ok('the ports are set as strings', env.FS_PORT === '1' && env.AUTH_PORT === '2');
ok('NO_UPDATE_NOTIFIER is 1', env.NO_UPDATE_NOTIFIER === '1');
ok('XDG_CONFIG_HOME is a private folder that exists, never the user\'s',
  !!env.XDG_CONFIG_HOME && fs.existsSync(env.XDG_CONFIG_HOME) && !env.XDG_CONFIG_HOME.startsWith(path.join(os.homedir(), '.config')));
ok('NODE_OPTIONS keeps what was there and adds the preload',
  /--max-old-space-size=4096/.test(env.NODE_OPTIONS || '') && (env.NODE_OPTIONS || '').includes('emu_cli_preload.js'));
ok('the caller\'s env object is not changed', base.NO_UPDATE_NOTIFIER === undefined && base.XDG_CONFIG_HOME === undefined);

console.log('\n2. the CLI\'s config store (where its usage switch lives) moves to that folder');
const fbDir = path.dirname(require.resolve('firebase-tools/package.json', { paths: [path.join(ROOT, 'test')] }));
const csPath = require.resolve('configstore', { paths: [fbDir] });
const probe = `const C=require(${JSON.stringify(csPath)});process.stdout.write(new C('firebase-tools').path)`;
const inGate = spawnSync(process.execPath, ['-e', probe], { env, encoding: 'utf8' });
ok('under the gate env, firebase-tools\' config store is inside XDG_CONFIG_HOME',
  inGate.status === 0 && !!env.XDG_CONFIG_HOME && inGate.stdout.startsWith(env.XDG_CONFIG_HOME), inGate.stdout + inGate.stderr);
const outside = spawnSync(process.execPath, ['-e', probe], { env: Object.assign({}, base, { XDG_CONFIG_HOME: '' }), encoding: 'utf8' });
ok('companion: outside the gate env the same probe names another folder (the matcher can tell them apart)',
  outside.status === 0 && !!env.XDG_CONFIG_HOME && !outside.stdout.startsWith(env.XDG_CONFIG_HOME), outside.stdout);

console.log('\n3. a CLI that dies with exit 2 shows the tail of its debug log');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-emu-cli-env-'));
const binDir = path.join(scratch, 'node_modules', 'firebase-tools', 'lib', 'bin');
fs.mkdirSync(binDir, { recursive: true });
const fakeCli = path.join(binDir, 'firebase.js');
// The real CLI writes firebase-debug.log in its cwd and, on the catch-all, exits 2 after a timer (errorOut.js).
fs.writeFileSync(fakeCli, [
  "const fs = require('fs');",
  "fs.writeFileSync('firebase-debug.log', 'line 1\\n[debug] TypeError: FAKE-STACK-7731 at shutdown\\n    at Hub.stop (hub.js:9)\\n');",
  "const code = Number(process.env.FAKE_CODE || 2);",
  "if (code === 2) console.error('Error: An unexpected error has occurred.');",
  "process.exitCode = code; setTimeout(() => process.exit(), 20);",
].join('\n'));
const run = (extraEnv, script) => spawnSync(process.execPath, [script || fakeCli],
  { cwd: scratch, env: Object.assign({}, env, extraEnv || {}), encoding: 'utf8' });
const died = run();
ok('the CLI\'s own exit code is kept (2)', died.status === 2, died.status);
ok('stderr carries the debug log\'s stack line', /FAKE-STACK-7731/.test(died.stderr), died.stderr);
ok('it is labelled, so a reader knows where it came from', /firebase-debug\.log/.test(died.stderr), died.stderr);
const bare = spawnSync(process.execPath, [fakeCli], { cwd: scratch, env: Object.assign({}, base, ports), encoding: 'utf8' });
ok('companion: without the gate env the same death shows no stack (what the 28 Nov gates printed)',
  bare.status === 2 && !/FAKE-STACK-7731/.test(bare.stderr), bare.stderr);
const clean = run({ FAKE_CODE: '0' });
ok('a clean CLI exit prints nothing extra', clean.status === 0 && !/FAKE-STACK-7731/.test(clean.stderr), clean.stderr);
const other = path.join(scratch, 'not-the-cli.js');
fs.writeFileSync(other, "require('fs').writeFileSync('firebase-debug.log','FAKE-STACK-7731\\n'); process.exitCode = 2;");
const notCli = run({}, other);
ok('any other node process (a test, the web server) is left alone, even exiting 2 beside a debug log',
  notCli.status === 2 && !/FAKE-STACK-7731/.test(notCli.stderr), notCli.stderr);
try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}

console.log('\n4. the real Firebase CLI binary is the process the preload watches');
// A probe preloaded after ours reports, at exit, whether our preload recognised the process it is in.
const realBin = path.join(ROOT, 'test', 'node_modules', '.bin', 'firebase');
const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-emu-cli-real-'));
const probeFile = path.join(probeDir, 'probe.js');
fs.writeFileSync(probeFile, "process.on('exit', () => { require('fs').writeSync(2, 'WATCH=' + String(global.__cubbyEmuCliWatch) + '\\n'); });");
const withProbe = (e) => Object.assign({}, e, { NODE_OPTIONS: ((e.NODE_OPTIONS || '') + ' --require ' + JSON.stringify(probeFile)).trim() });
const real = spawnSync(realBin, ['--version'], { cwd: probeDir, env: withProbe(env), encoding: 'utf8', timeout: 60000 });
ok('the real CLI (test/node_modules/.bin/firebase) is recognised', /WATCH=true/.test(real.stderr), real.status + ' ' + real.stderr);
const plainNode = spawnSync(process.execPath, ['-e', '0'], { cwd: probeDir, env: withProbe(env), encoding: 'utf8' });
ok('companion: plain node under the same env is not', /WATCH=undefined/.test(plainNode.stderr), plainNode.stderr);
try { fs.rmSync(probeDir, { recursive: true, force: true }); } catch (e) {}
// The preload relies on the CLI keeping firebase-debug.log when it exits 2 and deleting it below 2. A CLI upgrade that
// changes that rule must be looked at, so the line is pinned here.
const cliMain = fs.readFileSync(path.join(fbDir, 'lib', 'bin', 'firebase.js'), 'utf8');
ok('the CLI still deletes its debug log only below exit 2 (lib/bin/firebase.js)',
  /!process\.env\.DEBUG && code < 2 && fsutils\.fileExistsSync\(logFilename\)/.test(cliMain));

console.log('\n5. tools/gates.js builds its emulator env from this module');
const gates = fs.readFileSync(path.join(ROOT, 'tools', 'gates.js'), 'utf8');
ok('gates.js requires tools/emu_env.js', /require\(['"]\.\/emu_env(\.js)?['"]\)/.test(gates));
const m = gates.match(/function emuEnv\(ports\)\s*\{([\s\S]*?)\n\}/);
ok('gates.js emuEnv hands over to it', !!m && /emu_?[eE]nv\.emuEnv\(ports, process\.env\)|emuEnvFor\(ports, process\.env\)/.test(m[1]), m && m[1]);

finished = true;
console.log('\n' + pass + ' passed, ' + fail + ' failed');
console.log('EMU-CLI-ENV: ' + (fail ? 'FAIL' : 'PASS'));
process.exitCode = fail ? 1 : 0;
