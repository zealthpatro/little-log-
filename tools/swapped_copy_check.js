#!/usr/bin/env node
/* A test that hands the page its own copy of an app file must pass the service worker by.
 *   node tools/swapped_copy_check.js [--self-test]
 * On a second open the app's service worker answers from its cache and never asks the test: a mutant then runs the
 * unbroken app and passes (docs/TESTING.md, "A broken copy that never ran"). So any file that answers a request with a
 * script or a page calls setBypassServiceWorker, or is excused below. It reads text, one verdict per file: a second
 * page in the same file without the bypass is not seen, so the test itself should also prove which copy is running. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const EXCUSED = {
  'test/boot-lost-script.test.js': 'one open per browser profile, and the card it waits for only shows if the broken file ran',
  'test/access-lost-emulator.test.js': 'only with SDK_DIR set, by hand, never in CI: a phone it reopens may run the shipped SDK',
};
const bare = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const swaps = (s) => /respond\([^\n]*(javascript|text\/html|contentType: *[^'"\s])/.test(bare(s));
const passes = (s) => /etBypassServiceWorker['"]?[,(]/.test(bare(s));
function judge(files, excused) {
  const bad = Object.keys(files).filter((f) => swaps(files[f]) && !passes(files[f]) && !excused[f]).map((f) => f + ' answers for an app file and does not bypass the service worker');
  return bad.concat(Object.keys(excused).filter((f) => !files[f] || !swaps(files[f]) || passes(files[f])).map((f) => f + ' no longer needs its excuse'));
}
const files = {};
for (const d of ['test', 'tools']) for (const f of fs.readdirSync(path.join(ROOT, d))) if (f.endsWith('.js') && f !== path.basename(__filename)) files[d + '/' + f] = fs.readFileSync(path.join(ROOT, d, f), 'utf8');
let red = judge(files, EXCUSED);
if (process.argv.includes('--self-test')) {
  const swap = "rq.respond({ status: 200, contentType: 'application/javascript', body: broken });\n", by = 'await page.setBypassServiceWorker(true);\n';
  const row = (n, want, f, ex) => { const got = judge(f, ex || {}).length; if (got !== want) red.push('self-test: ' + n + ' gave ' + got + ', wanted ' + want); };
  row('a swap with no bypass', 1, { 'a.js': swap });
  row('a bypass only in a comment', 1, { 'a.js': '// ' + by + swap });
  row('a swap with the bypass', 0, { 'a.js': by + swap });
  row('a JSON answer', 0, { 'a.js': "r.respond({ status: 200, contentType: 'application/json', body: '{}' });" });
  row('a stale excuse', 1, { 'a.js': by + swap }, { 'a.js': 'x' });
}
const n = Object.keys(files).filter((f) => swaps(files[f])).length;
if (!n) red.push('no test answers for an app file at all: this check has stopped seeing them');
red.forEach((r) => console.log('  FAIL ' + r));
console.log('SWAPPED-COPY: ' + (red.length ? 'FAIL' : 'PASS') + ' (' + n + ' files answer for app code)');
process.exit(red.length ? 1 : 0);
