/* Coming back from a redirect sign-in, Google's helper is not cut off at 4 s.
 *
 * app/firebase-init.js bounds the first load of apis.google.com at 4 s on a phone browser, so a held
 * request can never keep the door shut (test/auth-gapi-bound.test.js). The redirect return shares that
 * first load: on a slow phone network a blocked popup's redirect came back, the helper was cut off at
 * 4 s, getRedirectResult failed with network-request-failed and she read "That sign-in did not come
 * back". Seen red on 91eda505. Now that load gets 20 s (still a bound), whether the return is marked by
 * Firebase's own key or by the app's.
 *
 * Judged on the real boundGoogleHelper (lifted from app/firebase-init.js) on a virtual clock, with
 * apis.google.com never answering.
 *
 *   node test/auth-gapi-redirect.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
const INIT = fs.readFileSync(path.join(__dirname, '..', 'app', 'firebase-init.js'), 'utf8');
const from = INIT.indexOf('(function boundGoogleHelper()');
const to = INIT.indexOf('\n  })();', from);
const SRC = from > 0 && to > from ? INIT.slice(from, to + 7) : '';
ok('boundGoogleHelper is found in app/firebase-init.js', !!SRC);
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

function page(store) {
  let clock = 0; const timers = [];
  const keys = Object.keys(store);
  const ctx = {
    navigator: { userAgent: SAFARI }, Date: { now: () => 1e12 + clock },
    sessionStorage: { getItem: (k) => (k in store ? store[k] : null), get length() { return keys.length; }, key: (i) => keys[i] || null },
    document: { createElement: () => ({}), head: { appendChild() {} } },   // the script never loads
    setTimeout: (fn, ms) => { timers.push({ at: clock + (ms || 0), fn }); return timers.length; }, clearTimeout: (i) => { if (timers[i - 1]) timers[i - 1].fn = null; },
    Promise, RegExp,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  if (SRC) vm.runInContext(SRC, ctx);
  const advance = async (ms) => {
    const end = clock + ms;
    for (const t of timers.slice().sort((x, y) => x.at - y.at)) if (t.fn && t.at <= end) { clock = t.at; const f = t.fn; t.fn = null; f(); }
    clock = end;
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const load = () => { const r = { timedOut: null }; ctx.window.gapi.load('gapi.iframes', { callback() {}, ontimeout() { r.timedOut = clock; } }); return r; };
  return { ctx, advance, load };
}

(async () => {
  console.log('1. an ordinary launch: the 4 s bound stands');
  {
    const P = page({});
    const r = P.load();
    await P.advance(4100);
    ok('the first load gives up at 4 s', r.timedOut === 4000, r);
  }
  for (const [name, store] of [
    ['Firebase marks the return', { 'firebase:pendingRedirect:AIzaKey:[DEFAULT]': '"true"' }],
    ['the app marks the return', { 'cubby-redirect': String(1e12 - 60000) }],
  ]) {
    console.log('2. back from a redirect sign-in: ' + name);
    const P = page(store);
    const r = P.load();
    await P.advance(4100);
    ok(name + ': not cut off at 4 s, so the sign-in can finish', r.timedOut === null, r);
    await P.advance(16000);
    ok(name + ': but still bounded (20 s), so a held request never keeps the door shut', r.timedOut === 20000, r);
  }
  {
    console.log('3. an old mark does not count');
    const P = page({ 'cubby-redirect': String(1e12 - 60 * 60000) });
    const r = P.load();
    await P.advance(4100);
    ok('a mark an hour old is ignored: 4 s', r.timedOut === 4000, r);
  }
  const STORE = fs.readFileSync(path.join(__dirname, '..', 'app', 'store-firebase.js'), 'utf8');
  ok('store-firebase.js marks every redirect it starts, and clears the mark once it is resolved',
    (STORE.match(/markRedirect\(\); auth\.signInWithRedirect\(/g) || []).length === (STORE.match(/auth\.signInWithRedirect\(/g) || []).length
    && /auth\.getRedirectResult\(\)\.then\(redirectBack, function \(err\) \{\s*redirectBack\(\);/.test(STORE));
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nAUTH-GAPI-REDIRECT: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
