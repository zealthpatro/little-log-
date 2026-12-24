#!/usr/bin/env node
/* One loss is kept once in her merge log. A write of what she owed is a transaction, and a transaction runs its
 * merge again on every retry (another write touched the document in between); each run meets the same loss. The
 * log on her phone keeps it once, while a different loss is still kept beside it.
 *
 * Runs the owed-record code of app/store-firebase.js itself (the block from `var pregBase` to `function saveOutbox`)
 * in a sandbox with an in-memory localStorage: the merge is pure, so no browser and no emulator are needed.
 *
 *   node test/owed-log-once.test.js              assertions against this checkout
 *   node test/owed-log-once.test.js --self-test  also takes the "already logged" guard out and expects red
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'app', 'store-firebase.js'), 'utf8');
const GUARD = '      if (arr.some(function (x) { return sig(x) === me; })) return;\n';

function between(src, from, to) {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('store shape changed: cannot find ' + (a < 0 ? from : to));
  return src.slice(a, b);
}
function fnSrc(src, head) {
  const i = src.indexOf(head);
  if (i < 0) throw new Error('store shape changed: cannot find ' + head);
  let d = 0;
  for (let k = src.indexOf('{', i); k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1);
  }
  throw new Error('unbalanced ' + head);
}

function run(src) {
  const store = {};
  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
  const ctx = vm.createContext({ localStorage, window: { LL: { householdId: 'fam-1' } }, console: { warn() {}, log() {} }, JSON, Object, Array, String, Date, Math });
  const code = fnSrc(src, 'function stableStringify(') + '\n' + between(src, '  var pregBase, pregCacheBase', '  function saveOutbox()')
    + '\n;this.__t = { owedMergeFor: owedMergeFor, owedLostKey: owedLostKey };';
  vm.runInContext(code, ctx);
  const { owedMergeFor, owedLostKey } = ctx.__t;
  const uid = 'u-amy';
  const logOf = () => JSON.parse(localStorage.getItem(owedLostKey(uid)) || '[]');
  const out = [];
  const ok = (name, cond, extra) => out.push({ name, ok: !!cond, extra });

  // Her phone owed a note on the scan; the other phone changed the same appointment later (the server's edit is newer).
  const part = { base: [{ id: 'ap-1', note: '' }], local: [{ id: 'ap-1', note: 'from phone A' }], ats: { '\u0001ap-1': 1000 } };
  const server = [{ id: 'ap-1', note: 'from phone B' }];
  // The transaction's first run, and two retries: the same merge, three times.
  let merged;
  for (let i = 0; i < 3; i++) merged = owedMergeFor(uid, part, server, 2000, 'journey', false);
  ok('(the newer edit wins: the other phone\'s)', merged && merged[0] && merged[0].note === 'from phone B', merged);
  const once = logOf().filter((e) => JSON.stringify(e.lost).includes('from phone A'));
  ok('the same loss, met on every retry, is logged once', once.length === 1, logOf());

  // Companion: a different loss is a new line, so "once" above is the guard, not a log that keeps nothing.
  const part2 = { base: [{ id: 'ap-2', note: '' }], local: [{ id: 'ap-2', note: 'from phone A, later' }], ats: { '\u0001ap-2': 1000 } };
  owedMergeFor(uid, part2, [{ id: 'ap-2', note: 'from phone B, later' }], 2000, 'journey', false);
  ok('a different loss is still logged beside it', logOf().filter((e) => JSON.stringify(e.lost).includes('phone A, later')).length === 1, logOf());
  return out;
}

function report(rows, prefix) {
  rows.forEach((r) => console.log(prefix + (r.ok ? 'ok   ' : (prefix ? 'red  ' : 'FAIL ')) + r.name + (r.ok ? '' : '  ' + JSON.stringify(r.extra).slice(0, 300))));
}

let fail = 0;
console.log('owed-log-once: one loss, merged on every retry of its write, is logged once');
const rows = run(SRC);
report(rows, '  ');
fail += rows.filter((r) => !r.ok).length;

if (process.argv.includes('--self-test')) {
  if (SRC.split(GUARD).length !== 2) { console.log('  FAIL mutant M9: the guard line is not in the store exactly once'); fail++; }
  else {
    const m = run(SRC.replace(GUARD, ''));
    report(m, '     |  ');
    const red = m.filter((r) => !r.ok).map((r) => r.name);
    const want = ['the same loss, met on every retry, is logged once'];
    const missing = want.filter((w) => !red.includes(w)), extra = red.filter((w) => !want.includes(w));
    const good = !missing.length && !extra.length;
    console.log('  ' + (good ? 'ok   ' : 'FAIL ') + 'mutant M9 (the same loss is logged again on each retry) turns its row red' + (good ? '' : '  ' + JSON.stringify({ missing, extra })));
    if (!good) fail++;
  }
}

console.log('OWED-LOG-ONCE: ' + (fail ? 'FAIL' : 'PASS'));
process.exit(fail ? 1 : 0);
