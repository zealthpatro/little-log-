/* The one environment every emulator gate runs the Firebase CLI in (tools/gates.js emuEnv).
 *
 * 28 Nov 2026: three emulator gates printed PASS and then the CLI died at shutdown with its catch-all
 * "Error: An unexpected error has occurred." (exit 2), refusing two pushes. The stack only goes to firebase-debug.log in
 * the CLI's cwd, which the next clean run or the test's own temp-dir cleanup deletes, so nobody saw the cause
 * (~/cubby-reports/findings/emulator-shutdown-error.md). This env:
 *   - preloads emu_cli_preload.js through NODE_OPTIONS: inside the Firebase CLI only, an exit with code 2 copies the
 *     tail of firebase-debug.log to stderr, which the gate already captures;
 *   - sets NO_UPDATE_NOTIFIER=1 (no update check at exit);
 *   - points XDG_CONFIG_HOME at a private folder, so the CLI's configstore (where `usage` lives) is not the user's and
 *     its usage pings to Google stay off for gate runs. The demo-* projects the gates use need no login.
 * Child processes (self-hosting tests, then the CLI they start) inherit all three.
 * test/emu-cli-env.test.js (gate emu-cli-env) holds each line, red first.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const PRELOAD = path.join(__dirname, 'emu_cli_preload.js');
const CONFIG_HOME = path.join(os.tmpdir(), 'cubby-gates-firebase-config');

function emuEnv(ports, baseEnv) {
  const env = Object.assign({}, baseEnv);
  Object.keys(ports || {}).forEach((k) => { env[k] = String(ports[k]); });
  if (env.JAVA_HOME) env.PATH = path.join(env.JAVA_HOME, 'bin') + path.delimiter + (env.PATH || '');
  fs.mkdirSync(CONFIG_HOME, { recursive: true });
  env.XDG_CONFIG_HOME = CONFIG_HOME;
  env.NO_UPDATE_NOTIFIER = '1';
  const req = '--require ' + JSON.stringify(PRELOAD);
  env.NODE_OPTIONS = (env.NODE_OPTIONS || '').includes(PRELOAD) ? env.NODE_OPTIONS
    : ((env.NODE_OPTIONS ? env.NODE_OPTIONS + ' ' : '') + req);
  return env;
}

module.exports = { emuEnv, PRELOAD, CONFIG_HOME };
