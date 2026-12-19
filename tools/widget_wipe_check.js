/* ONE wipe from every exit (plan 1 Task 8, CEO addition B, 28 Nov 2026). widgetWipe(reason) in app/index.html is the
 * only thing that clears the home-screen widget and the long-press shortcuts; this gate holds every exit from a
 * family to calling it.
 *
 *   node tools/widget_wipe_check.js                judge this checkout
 *   node tools/widget_wipe_check.js --self-test    first take the wipe out of each exit in a temporary copy, one at a
 *                                                  time (each must go red, for its own reason), then judge
 *   node tools/widget_wipe_check.js --root=<dir>   judge another tree (what the self-test runs)
 *
 *   1. exits        each exit function is lifted by name from the source (comments blanked) and must call
 *                   widgetWipe('<its reason>'); a wipe that is never run counts for nothing, so render must run
 *                   widgetCheckLoss and native-bridge must run widgetBridgeWipe.
 *   2. page loads   every location.reload, location.replace and location.assign, and every assignment to location or
 *                   location.href (window.location.href = ..., location = ...), in app/store-firebase.js,
 *                   app/index.html and app/native-bridge.js sits in an exit, after its wipe (in joinPendingInvite each
 *                   reload has a wipe of its own), or in a function listed below with the one line that says why it is
 *                   not an exit, and that list's counts are exact: a new one anywhere is red until it is classified.
 *   3. teardowns    the same for every call that empties this phone of a family (teardown(), dropFamilyFromMemory()).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ARGS = process.argv.slice(2);
const SELF_TEST = ARGS.includes('--self-test');
const ROOT_ARG = (ARGS.find((a) => a.startsWith('--root=')) || '').slice(7);
const ROOT = ROOT_ARG ? path.resolve(ROOT_ARG) : path.join(__dirname, '..');
const REAL = path.join(__dirname, '..');
const SF = 'app/store-firebase.js', IDX = 'app/index.html', NB = 'app/native-bridge.js';
const FILES = [SF, IDX, NB];

let fails = 0;
const ok = (name, cond, detail) => {
  if (cond) console.log('  ok   ' + name);
  else { fails++; console.log('  FAIL ' + name + (detail !== undefined ? '\n         ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
};
const section = (n) => console.log('\n' + n);

const AUTH = 'auth.onAuthStateChanged(async function (user) {';
/* The exits (brief addition B). `line` narrows a callback to the one statement that is the exit; `perReload` asks
   for a wipe of its own before each page load in the function. */
const EXITS = [
  { name: 'LL.signOut', file: SF, head: 'window.LL.signOut = async function', reason: 'signout' },
  { name: 'the auth-null answer', file: SF, head: AUTH, line: /^\s*if \(!user\) \{/, reason: 'signout' },
  { name: 'an account signed in over another', file: SF, head: AUTH, line: /^\s*if \(switched \|\| \(typeof window\.widgetFamilyNotOf === 'function' && window\.widgetFamilyNotOf\(user\.uid\)\)\)/, reason: 'switch' },   // switched: another account over this one, family attached or not (T101)
  { name: 'leaveFamily', file: SF, head: 'function leaveFamily(', reason: 'signout' },
  { name: 'showAccessLost', file: SF, head: 'function showAccessLost(', reason: 'accessLost' },
  { name: 'readUserDoc', file: SF, head: 'async function readUserDoc(', reason: 'switch' },   // one reload, so the plain wipe-before rule covers it
  { name: 'joinPendingInvite', file: SF, head: 'async function joinPendingInvite(', reason: 'switch', perReload: true },
  { name: 'LL.deleteAccount', file: SF, head: 'window.LL.deleteAccount = async function', reason: 'delete' },
  { name: 'endPregnancy', file: IDX, head: 'function endPregnancy(', reason: 'endPregnancy' },
  { name: 'widgetCheckLoss', file: IDX, head: 'function widgetCheckLoss(', reason: 'loss' },
  { name: 'widgetBridgeWipe', file: NB, head: 'function widgetBridgeWipe(', reason: 'signout' },
];
/* Not exits: one line each on why, and the exact count of page loads and teardowns in each. */
const LISTED = [
  { file: SF, head: 'function showInviteMismatch(', loads: 3, teardowns: 0,
    why: 'no family booted on this sign-in (the invite did not match); "Try a different sign in" is LL.signOut, which wipes (its reload is for a page without it), and "Start my own Cubby" reloads into her own household, whose first export replaces the glass' },
  { file: SF, head: 'async function signOutAfterStop(', loads: 0, teardowns: 2,
    why: 'a deletion that stopped at the login: LL.deleteAccount wiped \'delete\' before anything went, and its teardown runs leaveFamily, which wipes again if a family is still on glass' },
  { file: IDX, head: 'function showDeletedGoodbye(', loads: 2, teardowns: 0,
    why: 'Close after a finished deletion (a replace, and a reload if that throws): LL.deleteAccount wiped \'delete\' first and nobody is signed in' },
  { file: IDX, head: 'function doLogout(', loads: 1, teardowns: 0,
    why: 'the reload is the fallback for a page whose store never loaded (LL.signOut, which wipes, runs whenever it exists); without the store no household booted, so nothing was ever exported' },
  { file: NB, head: 'function routeUrl(', loads: 1, teardowns: 0,
    why: 'a sign-in link\'s page load: the fresh page has no syncUid, so its first auth answer wipes \'switch\' when the family key names another account (widgetFamilyNotOf), and \'signout\' when nobody is signed in' },
  { file: SF, head: 'function confirmAccessLost(', loads: 3, teardowns: 0, calls: ["widgetWipe('accessLost')"],
    why: 'a refusal that came while her own pointer write was on its way: it wiped \'accessLost\' on entering the wait (T94), and the page opens again when the server lets her in after all, gives no answer, or her own write was refused, so the boot asks afresh and exports the family again if it is still hers' },
  { file: SF, head: 'function tryRelisten(', loads: 1, teardowns: 0,
    why: 'brings dead listeners back on the same account and the same family (a refusal undone, or her own new family that reached the server after its listeners were refused): the glass already holds that family, and the boot exports it again; once a minute at most, never while she is mid-entry' },
  { file: SF, head: 'function showReady(', loads: 1, teardowns: 0,
    why: 'the invite\'s Email button opens a mailto: link, which hands the address to the mail app and leaves this page, its account and its family where they are' },
  { file: IDX, head: 'async function startProCheckout(', loads: 1, teardowns: 0,
    why: 'Pro checkout goes to the payment page and comes back to the same account and family; nobody signs out or switches' },
  { file: IDX, head: 'async function openProPortal(', loads: 1, teardowns: 0,
    why: 'the billing portal is the same round trip as checkout: the same account and family when she comes back' },
  { file: IDX, head: 'function fail(', loads: 1, teardowns: 0,
    why: 'the splash\'s Try again: the boot never finished, so no household booted and nothing was ever exported' },
  { file: IDX, head: 'function swReloadIfIdle(', loads: 1, teardowns: 0,
    why: 'a new build is waiting and the page is idle, signed in and booted with nothing unsent: it opens again on the same account and family, whose first export replaces the glass' },
  { file: SF, head: 'function teardown(', loads: 0, teardowns: 1, calls: ['leaveFamily()'],
    why: 'teardown empties memory through leaveFamily, an exit; every caller of teardown is an exit or listed here. Its one dropFamilyFromMemory is for an account signed in with no family attached (T101): no family of hers was ever booted onto the glass' },
];

/* ---- a small JS scanner: blank comments (strings, templates and regex literals are kept), and find the end of a
   brace block. Good enough for this repo's own source; a lift that runs off the end is red, not silent. */
function scan(src, from, wantClose) {
  let i = from, depth = 0, prev = '', sep = false;
  const out = [];
  const regexOk = () => /^$|[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || /\b(return|typeof|case|do|else|in|of|void)$/.test(prev);
  const push = (s) => { out.push(s); };
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { const e = src.indexOf('\n', i); const j = e < 0 ? src.length : e; push(' '.repeat(j - i)); i = j; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); const j = e < 0 ? src.length : e + 2; push(src.slice(i, j).replace(/[^\n]/g, ' ')); i = j; continue; }
    if (c === '\'' || c === '"') {
      let j = i + 1; while (j < src.length && src[j] !== c && src[j] !== '\n') { if (src[j] === '\\') j++; j++; }
      push(src.slice(i, j + 1)); i = j + 1; prev = 'x'; continue;
    }
    if (c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== '`') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '$' && src[j + 1] === '{') { const r = scan(src, j + 1, true); if (r.end < 0) return { end: -1, code: '' }; j = r.end + 1; continue; }
        j++;
      }
      push(src.slice(i, j + 1)); i = j + 1; prev = 'x'; continue;
    }
    if (c === '/' && regexOk()) {
      let j = i + 1, cls = false;
      while (j < src.length && src[j] !== '\n') { if (src[j] === '\\') { j += 2; continue; } if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false; else if (src[j] === '/' && !cls) break; j++; }
      push(src.slice(i, j + 1)); i = j + 1; prev = 'x'; continue;
    }
    if (c === '{') depth++;
    if (c === '}') { depth--; if (wantClose && depth === 0) { push(c); return { end: i, code: out.join('') }; } }
    push(c);
    if (/\s/.test(c)) sep = true;
    else { prev = (/[A-Za-z0-9_$]/.test(c) && !sep && /[A-Za-z0-9_$]$/.test(prev)) ? prev + c : c; sep = false; }
    i++;
  }
  return { end: wantClose ? -1 : i, code: out.join('') };
}
/* The function a head names: its start, its end, and its code with comments blanked. null when the head is not
   there exactly once or its block never closes. */
function lift(src, head) {
  const at = src.indexOf(head);
  if (at < 0 || src.indexOf(head, at + 1) >= 0) return null;
  const open = src.indexOf('{', at + head.length - 1);
  if (open < 0) return null;
  const r = scan(src, open, true);
  if (r.end < 0) return null;
  return { start: at, end: r.end, code: src.slice(at, open) + r.code };
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wipeRe = (reason) => new RegExp('\\bwidgetWipe\\(\\s*\'' + esc(reason) + '\'\\s*\\)');
const lineOf = (src, i) => src.slice(0, i).split('\n').length;

/* Every occurrence of `re` in the file that is code (not inside a comment), as absolute offsets. Comments are found
   by scanning each script region: a whole .js file, or each inline <script> block of the HTML. */
function codeHits(src, file, re) {
  const regions = [];
  if (file.endsWith('.html')) {
    const sre = /<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*>/g; let m;
    while ((m = sre.exec(src))) { const s = m.index + m[0].length, e = src.indexOf('</script>', s); if (e > s) regions.push([s, e]); }
  } else regions.push([0, src.length]);
  const hits = [];
  regions.forEach(([s, e]) => {
    const code = scan(src.slice(s, e), 0, false).code;
    const g = new RegExp(re.source, 'g'); let m;
    while ((m = g.exec(code))) hits.push(s + m.index);
  });
  return hits;
}
/* A call, or a navigation written as an assignment (location.href = ..., window.location = ...); == and === are reads. */
const LOAD_RE = /\blocation\.(reload|replace|assign)\s*\(|\blocation(\.href)?\s*=(?!=)/;
const TEAR_RE = /(?<!function\s)\b(teardown|dropFamilyFromMemory)\(\)/;

function judge() {
  const src = {};
  FILES.forEach((f) => { try { src[f] = fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) { src[f] = ''; } });
  section('1. every exit calls widgetWipe with its reason');
  const ranges = [];   // [file, start, end, kind, entry] for section 2 and 3
  EXITS.forEach((x) => {
    const L = lift(src[x.file], x.head);
    if (!L) { ok(x.name + ' is found in ' + x.file + ' (' + x.head + ')', false); return; }
    let code = L.code, start = L.start, end = L.end;
    if (x.line) {
      const lines = code.split('\n'); const n = lines.findIndex((l) => x.line.test(l));
      if (n < 0) { ok(x.name + ' is found in ' + x.file + ' (' + x.line + ')', false); return; }
      start = L.start + lines.slice(0, n).join('\n').length + (n ? 1 : 0); code = lines[n]; end = start + code.length;
    }
    ok(x.name + ' calls widgetWipe(\'' + x.reason + '\')', wipeRe(x.reason).test(code), x.file + ':' + lineOf(src[x.file], start));
    ranges.push({ file: x.file, start, end, exit: x, code });
  });
  const render = lift(src[IDX], 'function render(');
  ok('render runs widgetCheckLoss() (the loss wipe for a holding that arrives on this phone)', !!render && /\bwidgetCheckLoss\(\)/.test(render.code));
  const wb = lift(src[NB], 'function widgetBridgeWipe(');
  const nbRest = wb ? scan(src[NB].slice(0, wb.start) + ' '.repeat(wb.end + 1 - wb.start) + src[NB].slice(wb.end + 1), 0, false).code : '';
  const def = nbRest.indexOf('window.cubbyWidget = {'), call = nbRest.search(/\bwidgetBridgeWipe\(\);/);
  ok('native-bridge runs widgetBridgeWipe() once it has defined window.cubbyWidget', !!wb && def >= 0 && call > def);

  section('2. every page load is in an exit, after its wipe, or listed with why it is not an exit');
  const listed = [];
  LISTED.forEach((l) => {
    const L = lift(src[l.file], l.head);
    ok('listed: ' + l.head.replace(/^(async )?function /, '').replace('(', '') + ' is found in ' + l.file, !!L);
    if (L) listed.push(Object.assign({ L }, l));
  });
  const claim = (file, at) => {
    const inner = (a, b) => (a.end - a.start) <= (b.end - b.start) ? a : b;
    let best = null;
    ranges.filter((r) => r.file === file && at >= r.start && at <= r.end).forEach((r) => { best = best ? inner(best, r) : r; });
    listed.filter((l) => l.file === file && at >= l.L.start && at <= l.L.end).forEach((l) => { const r = { start: l.L.start, end: l.L.end, listed: l }; best = best ? inner(best, r) : r; });
    return best;
  };
  const counts = new Map(listed.map((l) => [l, { loads: 0, teardowns: 0 }]));
  const stray = [], early = [];
  const tally = (re, what) => FILES.forEach((f) => codeHits(src[f], f, re).forEach((at) => {
    const c = claim(f, at);
    const where = f + ':' + lineOf(src[f], at);
    if (!c) { stray.push(what + ' at ' + where); return; }
    if (c.listed) { counts.get(c.listed)[what === 'page load' ? 'loads' : 'teardowns']++; return; }
    // In an exit: a wipe with its reason must come before it, and (perReload) after the page load before it.
    const rel = at - c.start, code = src[f].slice(c.start, at);
    const prevLoad = c.exit.perReload ? Math.max(-1, ...codeHits(src[f].slice(c.start, at), f.endsWith('.html') ? 'x.js' : f, LOAD_RE)) : -1;
    const seg = code.slice(prevLoad < 0 ? 0 : prevLoad + 1, rel);
    if (!wipeRe(c.exit.reason).test(scan(seg, 0, false).code)) early.push(what + ' at ' + where + ' in ' + c.exit.name);
  }));
  tally(LOAD_RE, 'page load');
  tally(TEAR_RE, 'teardown');
  ok('every location.reload, replace and assign is in an exit or a listed function', !stray.filter((s) => s.startsWith('page load')).length, stray.filter((s) => s.startsWith('page load')));
  const jpi = EXITS.find((x) => x.perReload);
  ok(jpi.name + ' wipes before each location.reload, one wipe each', !early.some((e) => e.indexOf(jpi.name) >= 0), early);
  ok('in every other exit the wipe comes before its page loads and teardowns', !early.some((e) => e.indexOf(jpi.name) < 0), early);
  listed.forEach((l) => {
    const n = counts.get(l);
    ok('listed counts are exact: ' + l.head + ' has ' + l.loads + ' page load(s) and ' + l.teardowns + ' teardown(s)', n.loads === l.loads && n.teardowns === l.teardowns, n);
    (l.calls || []).forEach((cl) => ok('listed: ' + l.head + ' calls ' + cl, l.L && new RegExp('\\b' + esc(cl)).test(l.L.code)));
    ok('listed: ' + l.head + ' says why in a line of 40+ characters', typeof l.why === 'string' && l.why.length >= 40);
  });

  section('3. every teardown is in an exit, after its wipe, or listed');
  ok('every teardown() and dropFamilyFromMemory() call is in an exit or a listed function', !stray.filter((s) => s.startsWith('teardown')).length, stray.filter((s) => s.startsWith('teardown')));
}

/* ---- self-test ---------------------------------------------------------------------------------- */
const inBody = (file, head, fn) => [file, (s) => { const L = lift(s, head); if (!L) return s; const body = s.slice(L.start, L.end + 1); return s.slice(0, L.start) + fn(body) + s.slice(L.end + 1); }];
const cut = (reason, nth) => (b) => { let k = 0; return b.replace(new RegExp('(window\\.)?widgetWipe\\(\'' + esc(reason) + '\'\\)', 'g'), (m) => (nth === undefined || k++ === nth) ? 'void 0' : m); };
const PLANTS = [];
EXITS.forEach((x) => {
  if (x.line) {
    PLANTS.push(['the wipe taken out of ' + x.name, x.name + ' calls widgetWipe', [inBody(x.file, x.head, (b) => b.split('\n').map((l) => (x.line.test(l) ? cut(x.reason)(l) : l)).join('\n'))]]);
  } else if (x.perReload) {
    [0, 1].forEach((n) => PLANTS.push(['wipe ' + (n + 1) + ' of 2 taken out of ' + x.name, x.name + ' wipes before each location.reload', [inBody(x.file, x.head, cut(x.reason, n))]]));
  } else {
    PLANTS.push(['the wipe taken out of ' + x.name, x.name + ' calls widgetWipe', [inBody(x.file, x.head, cut(x.reason))]]);
  }
});
PLANTS.push(
  ['leaveFamily wipes with the wrong reason (switch)', 'leaveFamily calls widgetWipe', [inBody(SF, 'function leaveFamily(', (b) => b.replace("widgetWipe('signout')", "widgetWipe('switch')"))]],
  ['leaveFamily\'s wipe written inside a comment', 'leaveFamily calls widgetWipe', [inBody(SF, 'function leaveFamily(', (b) => b.replace("window.widgetWipe('signout')", "void 0 /* window.widgetWipe('signout') */"))]],
  ['render no longer runs widgetCheckLoss()', 'render runs widgetCheckLoss()', [inBody(IDX, 'function render(', (b) => b.replace('widgetCheckLoss();', ''))]],
  ['native-bridge no longer runs widgetBridgeWipe()', 'native-bridge runs widgetBridgeWipe()', [[NB, (s) => s.replace('\n  widgetBridgeWipe();\n', '\n')]]],
  ['a new location.reload in householdSeen', 'every location.reload, replace and assign', [inBody(SF, 'function householdSeen(', (b) => b.replace('{', '{ try { location.reload(); } catch (e) {}'))]],
  ['a new location.replace in index.html\'s refCode', 'every location.reload, replace and assign', [inBody(IDX, 'function refCode(', (b) => b.replace('{', '{ location.replace(\'/app/\');'))]],
  ['a new location.href = in householdSeen', 'every location.reload, replace and assign', [inBody(SF, 'function householdSeen(', (b) => b.replace('{', '{ if (!who) location.href = \'/app/\';'))]],
  ['a new window.location = in index.html\'s refCode', 'every location.reload, replace and assign', [inBody(IDX, 'function refCode(', (b) => b.replace('{', '{ if (0) window.location = \'/app/\';'))]],
  ['the account-over-another wipe reads only syncUid (a fresh page after a sign-in link keeps the last family)', 'an account signed in over another is found', [inBody(SF, AUTH, (b) => b.replace(" || (typeof window.widgetFamilyNotOf === 'function' && window.widgetFamilyNotOf(user.uid))", ''))]],
  ['a fourth page load in the listed showInviteMismatch', 'listed counts are exact: function showInviteMismatch(', [inBody(SF, 'function showInviteMismatch(', (b) => b.replace('{', '{ if (!email) location.reload();'))]],
  ['a page load before the wipe in showAccessLost', 'in every other exit the wipe comes before', [inBody(SF, 'function showAccessLost(', (b) => b.replace('accessLostShown = true;', 'accessLostShown = true; if (!hhRef) location.reload();'))]],
  ['a new teardown() in householdSeen', 'every teardown() and dropFamilyFromMemory() call', [inBody(SF, 'function householdSeen(', (b) => b.replace('{', '{ if (!who) teardown();'))]],
  ['confirmAccessLost enters its wait without the wipe', "listed: function confirmAccessLost( calls widgetWipe('accessLost')", [inBody(SF, 'function confirmAccessLost(', (b) => b.replace("window.widgetWipe('accessLost')", 'void 0'))]],
  ['a second page load in the listed tryRelisten', 'listed counts are exact: function tryRelisten(', [inBody(SF, 'function tryRelisten(', (b) => b.replace('{', '{ if (!RELISTEN_KEY) location.reload();'))]],
  ['leaveFamily renamed (the lift must find it, not pass for want of it)', 'leaveFamily is found', [[SF, (s) => s.replace('function leaveFamily(', 'function leaveFamilyNow(')]]],
);

function stage(edits) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-wipe-'));
  FILES.forEach((f) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.copyFileSync(path.join(REAL, f), path.join(dir, f)); });
  for (const [rel, fn] of edits) {
    const p = path.join(dir, rel), before = fs.readFileSync(p, 'utf8'), after = fn(before);
    if (after === before) { fs.rmSync(dir, { recursive: true, force: true }); return { error: 'edit changed nothing in ' + rel }; }
    fs.writeFileSync(p, after);
  }
  return { dir };
}
function runOn(dir) {
  return new Promise((res) => {
    const ch = spawn(process.execPath, [__filename, '--root=' + dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    let o = ''; ch.stdout.on('data', (d) => { o += d; }); ch.stderr.on('data', (d) => { o += d; });
    ch.on('close', (code) => res({ code, out: o }));
  });
}
async function selfTest() {
  console.log('\nwidget wipe self-test: each exit loses its wipe in a temporary copy, one at a time, and must go red for its reason\n');
  let bad = 0, caught = 0;
  const base = stage([]);
  const b = await runOn(base.dir);
  fs.rmSync(base.dir, { recursive: true, force: true });
  if (b.code === 0) console.log('  ok   an unaltered copy passes, so every red below is the staging\'s');
  else { bad++; console.log('  FAIL an unaltered copy does not pass:\n' + b.out.split('\n').filter((l) => /FAIL/.test(l)).join('\n')); }
  for (const [name, expect, edits] of PLANTS) {
    const t = stage(edits);
    if (t.error) { bad++; console.log('  FAIL not staged: ' + name + ' (' + t.error + ')'); continue; }
    const r = await runOn(t.dir);
    fs.rmSync(t.dir, { recursive: true, force: true });
    const hit = r.out.split('\n').some((l) => l.startsWith('  FAIL ' + expect));
    if (r.code !== 0 && hit) { caught++; console.log('  ok   caught: ' + name + '  [FAIL ' + expect + ']'); }
    else { bad++; console.log('  FAIL not caught: ' + name + (r.code === 0 ? ' (the gate passed)' : ' (red, but not for: ' + expect + ')\n' + r.out.split('\n').filter((l) => /FAIL/.test(l)).join('\n'))); }
  }
  console.log('\nself-test: ' + caught + ' of ' + PLANTS.length + ' plants caught' + (bad ? ', ' + bad + ' problem(s)' : ''));
  return bad;
}
(async () => {
  let failed = 0;
  if (SELF_TEST) failed += await selfTest();
  judge();
  failed += fails;
  console.log('\nWIDGET-WIPE-COVERAGE: ' + (failed ? 'FAIL' : 'PASS'));
  process.exit(failed ? 1 : 0);
})();
