/* Sign in with Apple is hidden on Android only (founder A-9, 27 Nov 2026), judged on the REAL appleBtnHtml.
 *
 * Lifts the function out of app/store-firebase.js by name (the brace-matching lift of test/blob-merge.test.js)
 * and runs it in a vm with window.Capacitor stubbed as android, ios, and absent (the web).
 *
 *   node test/apple-button-android.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

const FILE = process.env.APPLE_BTN_SRC || path.join(__dirname, '..', 'app', 'store-firebase.js');
const STORE = fs.readFileSync(FILE, 'utf8');
function lift(src, name) {
  const m = new RegExp('\\n\\s*(?:async\\s+)?function ' + name + '\\s*\\(').exec(src);
  if (!m) return null;
  const i = src.indexOf('{', m.index);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(m.index, j + 1);
  }
  return null;
}
const code = lift(STORE, 'appleBtnHtml');
ok('app/store-firebase.js has appleBtnHtml', !!code);

function run(platform, variant) {
  const window = platform === null ? {} : { Capacitor: { getPlatform: () => platform } };
  const ctx = vm.createContext({ window, Capacitor: window.Capacitor });
  vm.runInContext(code + '\nthis.__out = appleBtnHtml(' + JSON.stringify(variant) + ');', ctx);
  return ctx.__out;
}
if (code) {
  for (const variant of ['lp', 'card']) {
    const a = run('android', variant), i = run('ios', variant), w = run(null, variant);
    ok('android, ' + variant + ': no Apple button (empty string)', a === '', a);
    ok('ios, ' + variant + ': the Apple button is there', /Continue with Apple/.test(i) && /<button/.test(i), i);
    ok('web, ' + variant + ': the Apple button is there', /Continue with Apple/.test(w) && /<button/.test(w), w);
  }
  ok('card variant keeps id llAppleBtn on ios and web', /id="llAppleBtn"/.test(run('ios', 'card')) && /id="llAppleBtn"/.test(run(null, 'card')));
  ok('lp variant keeps its class on ios and web', /lp-apple/.test(run('ios', 'lp')) && /lp-apple/.test(run(null, 'lp')));
}
console.log('\nAPPLE-BUTTON-ANDROID: ' + (fail ? 'FAIL' : 'PASS') + ' (' + pass + ' ok, ' + fail + ' failed)');
process.exit(fail ? 1 : 0);
