/* Two heartbeats in one page never stop each other.
 *
 * app/store-firebase.js is one wrapper function, so every `var` at its top level shares one scope. Two features each
 * declared `var beatTimer`: an Add's claim heartbeat (#92, record adopt) and a deletion's cubby-deleting heartbeat
 * (T106). They were one variable. An Add that settled in the tab deleting her account cleared the deletion's interval,
 * so 15 s later her other tab took the deletion as over: it stopped holding Log out and could show the removal note
 * while the deletion still ran. And a deletion that started mid-Add stopped the Add's beat, so another tab could
 * take its claim. Found on the Train 1 dry run (23 Dec 2026); red on 8b5e3ba3.
 *
 * 1. Behaviour, judged on the real declarations and functions lifted from app/store-firebase.js into ONE script, so
 *    they share a scope exactly as they do in the wrapper, on a fake clock.
 * 2. The class: no name is declared twice at the top level of the wrapper. A scan of its 2-space declarations, with
 *    staged duplicates the same scan must find, so its green is not an absence it cannot see. It reads `var` statements
 *    (continuation lines and comments included) and function declarations (generators too). It does NOT see a `var`
 *    inside a top-level block (if, try, for), nor a `var` statement holding a regex literal with a quote in it; neither
 *    is in the file today (checked against V8's own scope for the wrapper: 439 of 439 names, 23 Dec 2026).
 *
 *   node test/beat-timers.test.js              (STORE_FILE=<path> judges another copy)
 *   node test/beat-timers.test.js --self-test  each mutant below must turn its named rows red
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const STORE_PATH = process.env.STORE_FILE || path.join(__dirname, '..', 'app', 'store-firebase.js');
const SELF_TEST = process.argv.includes('--self-test');

function lift(src, name) {
  const m = new RegExp('\\n\\s*(?:async\\s+)?function ' + name + '\\s*\\(').exec(src);
  if (!m) return null;
  let i = src.indexOf('{', m.index), depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(m.index, j + 1);
  }
  return null;
}
/* The whole top-level `var` statement (2-space indent) whose text contains `anchor`, up to its closing `;`. */
function liftVar(src, anchor) {
  const at = src.indexOf(anchor);
  if (at < 0) return null;
  const start = src.lastIndexOf('\n  var ', at);
  if (start < 0 || src.slice(start, at).includes(';')) return null;
  const end = statementEnd(src, start + 1);
  return end < 0 ? null : src.slice(start + 1, end + 1);
}
/* Index of the `;` that ends the statement starting at `from`: depth 0, outside strings and comments. */
function statementEnd(src, from) {
  let d = 0;
  for (let j = from; j < src.length; j++) {
    const ch = src[j];
    if (ch === "'" || ch === '"' || ch === '`') { j = skipString(src, j); continue; }
    if (ch === '/' && src[j + 1] === '/') { j = src.indexOf('\n', j); if (j < 0) return -1; continue; }
    if (ch === '/' && src[j + 1] === '*') { j = src.indexOf('*/', j + 2) + 1; if (j <= 0) return -1; continue; }
    if ('([{'.includes(ch)) d++;
    else if (')]}'.includes(ch)) d--;
    else if (ch === ';' && d === 0) return j;
  }
  return -1;
}
function skipString(src, j) {
  const q = src[j];
  for (let k = j + 1; k < src.length; k++) { if (src[k] === '\\') { k++; continue; } if (src[k] === q) return k; }
  return src.length;
}

/* ---- 1. Behaviour ---- */
const PARTS_VAR = ["ADOPT = 'cubby-adopt:'", 'var adoptBusy = false', 'var TAB = ', "var DELETING = 'cubby-deleting:'"];
const PARTS_FN = ['readKeyed', 'readAdopt', 'familyCopy', 'claimFresh', 'writeClaim', 'ownClaim', 'beatClaim', 'stopBeat',
  'markerAge', 'beatOnce', 'beatStart', 'beatStop'];

function phone(src) {
  const missing = [];
  const pieces = PARTS_VAR.map((a) => liftVar(src, a) || (missing.push(a), ''))
    .concat(PARTS_FN.map((n) => lift(src, n) || (missing.push(n), '')));
  const clock = { now: 1700000000000 };
  const timers = new Map(); let nextId = 1;
  const store = new Map();
  const cx = {
    Date: { now: () => clock.now }, Math, JSON, String, Number,
    setInterval: (fn, every) => { const id = nextId++; timers.set(id, { fn, every, due: clock.now + every }); return id; },
    clearInterval: (id) => { timers.delete(id); },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } },
    familyCopyHere: false, deletingAccount: false,   // the page's own state these read; nothing here sets them
  };
  vm.createContext(cx);
  if (!missing.length) vm.runInContext(pieces.join('\n'), cx, { filename: 'lifted-store-firebase.js' });
  const advance = (ms) => {   // fire every interval due, in time order, until `ms` has passed
    const until = clock.now + ms;
    for (;;) {
      let next = null;
      for (const [id, t] of timers) if (t.due <= until && (!next || t.due < next[1].due)) next = [id, t];
      if (!next) break;
      clock.now = next[1].due; next[1].due += next[1].every; next[1].fn();
    }
    clock.now = until;
  };
  const run = (code) => vm.runInContext(code, cx);
  const deletionBeatAge = (uid) => { const at = Number(store.get('cubby-deleting:' + uid)) || 0; return at ? clock.now - at : Infinity; };
  const claim = (uid) => run('readAdopt(' + JSON.stringify(uid) + ')');
  const claimBeatAge = (uid) => { const c = claim(uid); return c && c.beat ? clock.now - c.beat : Infinity; };
  const holdClaim = (uid, at) => run('writeClaim(' + JSON.stringify(uid) + ', { hid: "H1", ids: { r1: 1 }, at: ' + at + ', tab: TAB, beat: Date.now() }) && beatClaim(' + JSON.stringify(uid) + ', ' + at + ')');
  return { missing, advance, run, deletionBeatAge, claim, claimBeatAge, holdClaim, timers };
}

function behaviour(src, ok) {
  const U = 'olive';
  // Premises: each heartbeat alone beats past 15 s and stops when told, so the rows below are about the two together.
  {
    const p = phone(src);
    ok('(1: every declaration and function the rows need was lifted from app/store-firebase.js)', !p.missing.length, p.missing);
    if (p.missing.length) return;
    p.run('beatStart("' + U + '")'); p.advance(21000);
    ok('(1 premise: a deletion alone keeps its cubby-deleting heartbeat fresh past 15 s)', p.deletionBeatAge(U) <= 5000, p.deletionBeatAge(U));
    p.run('beatStop("' + U + '", false)'); p.advance(16000);
    ok('(1 premise: beatStop stops the deletion heartbeat)', p.deletionBeatAge(U) > 15000, p.deletionBeatAge(U));
    const q = phone(src);
    q.holdClaim(U, 111); q.advance(21000);
    ok('(1 premise: an Add alone keeps its claim beat fresh past 15 s)', q.claimBeatAge(U) <= 5000, q.claimBeatAge(U));
    q.run('stopBeat()'); q.advance(16000);
    ok('(1 premise: stopBeat stops the Add\'s beat)', q.claimBeatAge(U) > 15000, q.claimBeatAge(U));
  }
  // A: an Add settles in the tab that is deleting her account.
  {
    const p = phone(src);
    p.run('beatStart("' + U + '")'); p.advance(6000);
    p.holdClaim(U, 222); p.advance(6000);
    ok('(1A: the Add really held its claim and beat it while the deletion ran)', p.claimBeatAge(U) <= 5000, p.claimBeatAge(U));
    p.run('stopBeat()');   // the Add settles
    p.advance(16000);
    ok('1A: an Add that settles mid-deletion leaves the cubby-deleting heartbeat beating past 15 s', p.deletionBeatAge(U) <= 5000, { ageMs: p.deletionBeatAge(U) });
  }
  // B: a deletion starts while an Add is settling in this tab.
  {
    const p = phone(src);
    p.holdClaim(U, 333); p.advance(6000);
    p.run('beatStart("' + U + '")'); p.advance(16000);
    ok('(1B: the deletion really beats while the Add is out)', p.deletionBeatAge(U) <= 5000, p.deletionBeatAge(U));
    ok('1B: a deletion that starts mid-Add leaves the Add\'s claim beating past 15 s', p.claimBeatAge(U) <= 5000, { ageMs: p.claimBeatAge(U) });
    p.run('beatStop("' + U + '", false)');   // the deletion ends (or fails) while the Add is still out
    p.advance(16000);
    ok('1B: a deletion that ends mid-Add leaves the Add\'s claim beating', p.claimBeatAge(U) <= 5000, { ageMs: p.claimBeatAge(U) });
  }
}

/* ---- 2. The class: one name, one declaration, at the wrapper's top level ---- */
/* Names declared by every top-level statement (2-space indent) that is a `var` or a function declaration. A `var`
   statement is read to its closing `;`, continuation lines included, and split on depth-0 commas outside strings. */
function topLevelNames(src) {
  const names = new Map();
  const add = (n, line) => { if (!names.has(n)) names.set(n, []); names.get(n).push(line); };
  const lineAt = (i) => src.slice(0, i).split('\n').length;
  const re = /\n  (?:(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(|var\s)/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[1]) { add(m[1], lineAt(m.index + 1)); continue; }
    const from = m.index + m[0].length, end = statementEnd(src, from);
    if (end < 0) continue;
    let d = 0, cur = from;
    const parts = [];
    for (let j = from; j <= end; j++) {
      const ch = src[j];
      if (ch === "'" || ch === '"' || ch === '`') { j = skipString(src, j); continue; }
      if (ch === '/' && src[j + 1] === '/') { j = src.indexOf('\n', j); continue; }
      if (ch === '/' && src[j + 1] === '*') { j = src.indexOf('*/', j + 2) + 1; continue; }
      if ('([{'.includes(ch)) d++;
      else if (')]}'.includes(ch)) d--;
      else if ((ch === ',' && d === 0) || j === end) { parts.push([cur, j]); cur = j + 1; }
    }
    for (const [a] of parts) {
      const k = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*([A-Za-z_$][\w$]*)/.exec(src.slice(a, a + 400));   // past any comment after the comma
      if (k) add(k[1], lineAt(a + k[0].length - k[1].length));   // the line the name is on, not the comma's
    }
  }
  return names;
}
const dupes = (names) => [...names].filter(([, at]) => at.length > 1).map(([n, at]) => n + ' at lines ' + at.join(', '));

function theClass(src, ok) {
  const names = topLevelNames(src);
  ok('(2: the scan reads the wrapper: over 300 top-level names, beatStart, stopBeat, DELETING and ADOPT among them)',
    names.size > 300 && ['beatStart', 'stopBeat', 'DELETING', 'ADOPT'].every((n) => names.has(n)), { size: names.size });
  const STAGED = '(function () {\n  var a = 1, timer = null, b = { c: 2, d: [3, 4] };\n  var s = \'x, timer = y\';\n  function f() { var timer = 2; }\n  var e = 5,\n      timer = null;\n})();\n';
  const staged = dupes(topLevelNames(STAGED));
  ok('(2: the same scan finds a staged duplicate on a continuation line, and nothing inside a string or a nested function)',
    staged.length === 1 && /^timer at lines 2, 6$/.test(staged[0]), staged);
  const STAGED2 = '(function () {\n  var a = 1, // the first\n      /* then */ late = 2;\n  function* gen() {}\n  var late = 3, gen = 4;\n})();\n';
  const staged2 = dupes(topLevelNames(STAGED2)).sort();
  ok('(2: the scan sees a name after a comment, and a generator declaration)',
    staged2.length === 2 && /^gen at lines 4, 5$/.test(staged2[0]) && /^late at lines 3, 5$/.test(staged2[1]), staged2);
  const found = dupes(names);
  ok('2: no name is declared twice at the top level of app/store-firebase.js (one scope: a second `var` is the same variable)', !found.length, found);
}

function judge(src, quiet) {
  let pass = 0, fail = 0; const red = [];
  const ok = (n, c, x) => {
    if (c) { pass++; if (!quiet) console.log('  ok   ' + n); }
    else { fail++; red.push(n); if (!quiet) console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); }
  };
  if (!quiet) console.log('1. Two heartbeats in one page');
  behaviour(src, ok);
  if (!quiet) console.log('2. One name, one top-level declaration');
  theClass(src, ok);
  return { pass, fail, red };
}

const STORE = fs.readFileSync(STORE_PATH, 'utf8');
const base = judge(STORE, false);
console.log(base.pass + ' passed, ' + base.fail + ' failed');
if (!SELF_TEST) { console.log('BEAT-TIMERS: ' + (base.fail ? 'FAIL' : 'PASS')); process.exit(base.fail ? 1 : 0); }

/* ---- Mutants: each must turn exactly the rows it names red (a name of an assertion, not a substring of one). ---- */
const ROW_A = '1A: an Add that settles mid-deletion leaves the cubby-deleting heartbeat beating past 15 s';
const ROW_B1 = '1B: a deletion that starts mid-Add leaves the Add\'s claim beating past 15 s';
const ROW_B2 = '1B: a deletion that ends mid-Add leaves the Add\'s claim beating';
const ROW_2 = '2: no name is declared twice at the top level of app/store-firebase.js (one scope: a second `var` is the same variable)';
const MUTANTS = [
  { id: 'shared-timer', what: 'the Add\'s heartbeat is beatTimer again: one variable with the deletion\'s',
    edit: (s) => s.split('adoptBeatTimer').join('beatTimer'), red: [ROW_A, ROW_B1, ROW_B2, ROW_2] },
  { id: 'add-stops-deletion', what: 'stopBeat also clears the deletion\'s interval',
    edit: (s) => s.replace('function stopBeat() { clearInterval(adoptBeatTimer);', 'function stopBeat() { clearInterval(beatTimer); clearInterval(adoptBeatTimer);'), red: [ROW_A] },
  { id: 'deletion-starts-stops-add', what: 'beatStart also clears the Add\'s interval',
    edit: (s) => s.replace('function beatStart(uid) { beatOnce(uid); clearInterval(beatTimer);', 'function beatStart(uid) { beatOnce(uid); clearInterval(beatTimer); clearInterval(adoptBeatTimer);'), red: [ROW_B1, ROW_B2] },
  { id: 'deletion-ends-stops-add', what: 'beatStop also clears the Add\'s interval',
    edit: (s) => s.replace('function beatStop(uid, clear) {\n    clearInterval(beatTimer);', 'function beatStop(uid, clear) {\n    clearInterval(beatTimer); clearInterval(adoptBeatTimer);'), red: [ROW_B2] },
  { id: 'dup-elsewhere', what: 'an unrelated name is declared a second time at the top level',
    edit: (s) => s.replace('\n  var TAB = ', '\n  var BEAT_FOR = 1;\n  var TAB = '), red: [ROW_2] },
];
let bad = 0;
for (const m of MUTANTS) {
  const src = m.edit(STORE);
  if (src === STORE) { bad++; console.log('  FAIL mutant ' + m.id + ': its edit no longer applies (the code it mutates moved)'); continue; }
  const r = judge(src, true);
  const missed = m.red.filter((n) => !r.red.includes(n));
  const extra = r.red.filter((n) => !m.red.includes(n));   // a premise row, or a row this mutant should not touch
  if (missed.length || extra.length) { bad++; console.log('  FAIL mutant ' + m.id + ' (' + m.what + '):' + (missed.length ? ' NOT caught by ' + JSON.stringify(missed) : '') + (extra.length ? ' also red: ' + JSON.stringify(extra) : '')); }
  else console.log('  ok   mutant ' + m.id + ': caught (' + m.red.length + ' row' + (m.red.length > 1 ? 's' : '') + ' red)');
}
const total = base.fail + bad;
console.log('BEAT-TIMERS' + ' (with self-test): ' + (total ? 'FAIL' : 'PASS') + ' (' + MUTANTS.length + ' mutants)');
process.exit(total ? 1 : 0);
