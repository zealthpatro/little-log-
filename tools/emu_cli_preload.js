/* Preloaded into every node process an emulator gate starts (tools/emu_env.js, NODE_OPTIONS). It does nothing unless
 * this process is the Firebase CLI itself (firebase-tools/lib/bin/firebase.js, or the node_modules/.bin/firebase link to
 * it). There, when the CLI exits with code 2 (its "An unexpected error has occurred." path, lib/errorOut.js), it copies
 * the last lines of firebase-debug.log in the CLI's cwd to stderr. The CLI keeps that file only on exit 2, and a later
 * clean run or the test's temp-dir cleanup deletes it, so without this the stack is lost (28 Nov 2026).
 * Synchronous on 'exit', read-only, never throws.
 */
const path = require('path');
const fs = require('fs');

const script = process.argv[1] || '';
const isCli = /firebase-tools[\\/]lib[\\/]bin[\\/]firebase\.js$/.test(script)
  || /node_modules[\\/]\.bin[\\/]firebase$/.test(script);

if (isCli) {
  global.__cubbyEmuCliWatch = true;   // test/emu-cli-env.test.js reads this from the real CLI process
  process.on('exit', (code) => {
    try {
      if (code !== 2) return;
      const file = path.join(process.cwd(), 'firebase-debug.log');
      if (!fs.existsSync(file)) return;
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      const tail = lines.slice(-80).join('\n');
      fs.writeSync(2, '\n--- tail of ' + file + ' (Firebase CLI exited 2) ---\n' + tail + '\n--- end of firebase-debug.log ---\n');
    } catch (e) { /* never get in the CLI's way */ }
  });
}
