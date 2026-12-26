/* Preloaded (node -r) into a rules suite by test/rules-equivalence-emulator.test.js, never by a suite itself.
 *
 * Two things, both only while RULES_EQ_LOG is set:
 *   1. The suite's own read of <repo>/firestore.rules is answered from RULES_EQ_FILE instead, so the same suite
 *      grades another rules file without a single edit to it. Every such read is logged with the file it served
 *      and its sha, so the harness can refuse a suite that never read its rules through here.
 *   2. Every assertSucceeds and assertFails call is logged with what the emulator really answered: allowed,
 *      denied, or the error code. The suite's own verdict (did the answer match what the row expects) is not
 *      what is compared; the answer is. A row is keyed by its call site in the suite (file:line:col) and the
 *      count of calls from that site so far, which is the same on any rules file because a call is made when
 *      the suite reaches it, in program order, whatever the answer turns out to be.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');

const LOG = process.env.RULES_EQ_LOG;
const SWAP = process.env.RULES_EQ_FILE;
const TREE_RULES = path.resolve(__dirname, '..', '..', 'firestore.rules');

if (LOG) {
  const write = (o) => fs.appendFileSync(LOG, JSON.stringify(o) + '\n');

  const realRead = fs.readFileSync;
  fs.readFileSync = function (p, ...rest) {
    if (SWAP && (typeof p === 'string' || p instanceof URL) && path.resolve(String(p instanceof URL ? p.pathname : p)) === TREE_RULES) {
      const out = realRead.call(fs, SWAP, ...rest);
      const body = realRead.call(fs, SWAP);
      write({ rulesRead: SWAP, sha: crypto.createHash('sha256').update(body).digest('hex').slice(0, 16) });
      return out;
    }
    return realRead.call(fs, p, ...rest);
  };

  const counts = new Map();
  const site = () => {
    for (const line of new Error().stack.split('\n').slice(1)) {
      const m = line.match(/\(?((?:\/|[A-Za-z]:\\)[^():]+\.js):(\d+):(\d+)\)?\s*$/);
      if (m && m[1] !== __filename && !m[1].includes(path.sep + 'node_modules' + path.sep)) return path.basename(m[1]) + ':' + m[2] + ':' + m[3];
    }
    return 'unknown';
  };
  const answer = (e) => {
    const code = e && (e.code || (e.message && /PERMISSION_DENIED/.test(e.message) && 'permission-denied'));
    return code === 'permission-denied' ? 'denied' : 'error:' + String(code || (e && e.message) || e).slice(0, 80);
  };
  const wrap = (fn, kind) => function (p) {
    const s = site(), n = (counts.get(s) || 0) + 1;
    counts.set(s, n);
    const key = s + '#' + n;
    Promise.resolve(p).then(() => write({ key, kind, got: 'allowed' }), (e) => write({ key, kind, got: answer(e) }));
    return fn.apply(this, arguments);
  };

  let shim = null;
  const realLoad = Module._load;
  Module._load = function (request) {
    const m = realLoad.apply(this, arguments);
    if (request !== '@firebase/rules-unit-testing') return m;
    if (!shim) shim = Object.assign({}, m, { assertSucceeds: wrap(m.assertSucceeds, 'assertSucceeds'), assertFails: wrap(m.assertFails, 'assertFails') });
    return shim;
  };
}
