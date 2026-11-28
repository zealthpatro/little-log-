#!/usr/bin/env node
/* Do the native build scripts refuse what they do not know, and keep what they replace?
 *
 *   node tools/native_build_scripts_check.js               judge this checkout's tools/cap_ios_build.sh
 *   node tools/native_build_scripts_check.js --self-test   first plant every defect below in a temp copy
 *                                                          and prove each is caught, then judge
 *   node tools/native_build_scripts_check.js --file=<path> judge another copy of the iOS script
 *
 * WHY. At 0c078f6f cap_ios_build.sh read `LOCAL=${1:-}` and acted only on `--local`: any other argument
 * (a typo, or the `--test` the widget plans call for) fell through to archive, export and UPLOAD to
 * TestFlight. A stale worktree carries the old script for weeks, so the guard is a gate, not a habit.
 * And the script began every build by deleting the previous archive and export, the only copy of what
 * was uploaded last; the CEO ruled on 29 Nov 2026 that an archive is never deleted, only moved aside.
 *
 * Every check here is safe on any tree, old or new: nothing runs the real script. The behaviour checks
 * run a TEMP COPY with an empty HOME (so no App Store key exists) and a PATH whose first directory stubs
 * every build tool (npx, xcodebuild, codesign, ...) to exit 97, so even a script that ignored its guard
 * could reach nothing. An unguarded script exits 1 at its key check there, uploading nothing.
 *
 * iOS (tools/cap_ios_build.sh):
 *   (1) a `case` on the first argument admits exactly '', --local and --test, exits non-zero otherwise,
 *       and sits before the KEY_PATH existence check
 *   (2) that key check is skipped for --test
 *   (3) an `exit 0` guarded by --test comes after the launch smoke (and the widget check, once T1 adds it)
 *       and before the first xcodebuild and the -exportArchive line
 *   (4) behaviour: the temp copy run as `--bogus` exits 2 and reaches no build tool
 *   (5) no `rm` of $ARCHIVE, $OUT or the kept archives anywhere in the script
 *   (6) behaviour: the keep-previous-build block, run alone on a fake archive and export, moves them to
 *       ~/cubby-work/archives/<short>(<build>)-<YYYYmmdd-HHMMSS>.xcarchive / .export, reads `unknown` from an
 *       unreadable plist, and deletes nothing; it runs before the first xcodebuild
 * (Android: tools/cap_android_build.sh's --unit section arrives with the Android shell, brief T6.)
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const IOS = path.join(ROOT, 'tools', 'cap_ios_build.sh');
const BLOCK_START = '# >>> keep-previous-build';
const BLOCK_END = '# <<< keep-previous-build';
const STUBBED = ['npx', 'xcodebuild', 'codesign', 'security', 'ruby', 'python3', 'plutil', 'xcrun', 'node', 'git', 'curl'];

const temps = [];
function tmp(tag) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-nbs-' + tag + '-')); temps.push(d); return d; }

/* Lines with their numbers; comment-only lines are kept apart so a word in a comment never satisfies,
   or trips, an ordering check. */
function codeLines(text) {
  return text.split('\n').map((l, i) => ({ i, l })).filter((x) => !/^\s*#/.test(x.l));
}
const firstIdx = (code, re) => { const x = code.find((c) => re.test(c.l)); return x ? x.i : -1; };

const KEY_RE = /-f\s+"?\$\{?KEY_PATH\b/;
const CASE_RE = /^\s*case\s+"?\$(\{?MODE\}?|\{?1(:-)?\}?)"?\s+in\b(.*)$/;
const TEST_EQ_RE = /\[\s*"\$\{?MODE\}?"\s*=\s*"?--test"?\s*\]/;
const TEST_NE_RE = /\[\s*"\$\{?MODE\}?"\s*!=\s*"?--test"?\s*\]/;

function checkGuard(text) {
  const code = codeLines(text);
  const lines = text.split('\n');
  const keyIdx = firstIdx(code, KEY_RE);
  const c = code.find((x) => CASE_RE.test(x.l));
  if (!c) return { ok: false, detail: 'no `case` on the first argument ($MODE or $1)' };
  const m = c.l.match(CASE_RE);
  if (/MODE/.test(m[1])) {
    const assign = firstIdx(code, /^\s*MODE="?\$\{?1(:-)?\}?"?\s*$/);
    if (assign < 0 || assign > c.i) return { ok: false, detail: 'the case reads $MODE but MODE is not set from $1 before it' };
  }
  let body = m[3];
  for (let j = c.i + 1; !/\besac\b/.test(body) && j < lines.length; j++) body += '\n' + lines[j];
  const pats = body.slice(0, body.indexOf(')')).split('|').map((p) => p.trim().replace(/^['"]|['"]$/g, ''));
  const want = ['', '--local', '--test'];
  const same = pats.length === want.length && want.every((w) => pats.includes(w));
  if (!same) return { ok: false, detail: 'the case admits [' + pats.map((p) => JSON.stringify(p)).join(', ') + '], not exactly "", --local, --test' };
  const star = body.indexOf('*)');
  const dflt = star < 0 ? '' : body.slice(star, body.indexOf('esac', star) < 0 ? undefined : body.indexOf('esac', star));
  if (!/\bexit\s+[1-9]\d*\b/.test(dflt) || /\bexit\s+0\b/.test(dflt)) return { ok: false, detail: 'the case has no `*)` branch that exits non-zero' };
  if (keyIdx < 0) return { ok: false, detail: 'no KEY_PATH existence check found to order the guard against' };
  if (c.i > keyIdx) return { ok: false, detail: 'the guard (line ' + (c.i + 1) + ') comes after the key check (line ' + (keyIdx + 1) + ')' };
  return { ok: true };
}

function checkKeySkip(text) {
  const code = codeLines(text);
  const keyIdx = firstIdx(code, KEY_RE);
  if (keyIdx < 0) return { ok: false, detail: 'no KEY_PATH existence check found' };
  const lines = text.split('\n');
  if (new RegExp(TEST_EQ_RE.source + '\\s*\\|\\|').test(lines[keyIdx])) return { ok: true };
  /* the nearest enclosing if/fi above the check must be `if [ "$MODE" != "--test" ]` */
  const above = code.filter((x) => x.i < keyIdx && /^\s*(if|fi)\b/.test(x.l));
  const near = above[above.length - 1];
  if (near && /^\s*if\b/.test(near.l) && TEST_NE_RE.test(near.l)) return { ok: true };
  return { ok: false, detail: 'the key check (line ' + (keyIdx + 1) + ') also runs for --test' };
}

function checkTestExit(text) {
  const code = codeLines(text);
  const lines = text.split('\n');
  const smoke = firstIdx(code, /^\s*bash\s+tools\/ios_launch_smoke\.sh\b/);
  const widget = firstIdx(code, /^\s*bash\s+tools\/ios_widget_check\.sh\b/);
  const xb = firstIdx(code, /\bxcodebuild\b/);
  const ex = firstIdx(code, /-exportArchive\b/);
  let guard = -1;
  for (const x of code) {
    if (!TEST_EQ_RE.test(x.l)) continue;
    let s = x.l;
    for (let j = x.i + 1; !/\bfi\b/.test(s) && j < lines.length && j < x.i + 6; j++) s += '\n' + lines[j];
    if (/\bexit\s+0\b/.test(s)) { guard = x.i; break; }
  }
  if (smoke < 0) return { ok: false, detail: 'no `bash tools/ios_launch_smoke.sh` line' };
  if (guard < 0) return { ok: false, detail: 'no `exit 0` guarded by [ "$MODE" = "--test" ]' };
  if (xb < 0 || ex < 0) return { ok: false, detail: 'no xcodebuild or -exportArchive line to order the exit against' };
  if (guard < smoke) return { ok: false, detail: 'the --test exit (line ' + (guard + 1) + ') comes before the launch smoke (line ' + (smoke + 1) + ')' };
  if (widget >= 0 && guard < widget) return { ok: false, detail: 'the --test exit comes before ios_widget_check.sh' };
  if (guard > xb || guard > ex) return { ok: false, detail: 'the --test exit (line ' + (guard + 1) + ') comes after the first xcodebuild (line ' + (xb + 1) + ') or -exportArchive (line ' + (ex + 1) + ')' };
  return { ok: true };
}

function checkBogus(text) {
  const t = tmp('bogus');
  const home = path.join(t, 'home'); fs.mkdirSync(home);
  const stubs = path.join(t, 'stubs'); fs.mkdirSync(stubs);
  const log = path.join(t, 'reached.log');
  for (const s of STUBBED) {
    const p = path.join(stubs, s);
    fs.writeFileSync(p, '#!/bin/sh\necho "' + s + ' $*" >> "' + log + '"\nexit 97\n');
    fs.chmodSync(p, 0o755);
  }
  fs.mkdirSync(path.join(t, 'tools'));
  const copy = path.join(t, 'tools', 'cap_ios_build.sh');
  fs.writeFileSync(copy, text);
  const r = spawnSync('/bin/bash', [copy, '--bogus'], {
    cwd: t, encoding: 'utf8', timeout: 20000,
    env: { HOME: home, PATH: stubs + ':/usr/bin:/bin', TMPDIR: t, LANG: 'C' },
  });
  const reached = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim() : '';
  if (reached) return { ok: false, detail: 'a build tool was reached: ' + reached.split('\n')[0] };
  if (r.status !== 2) return { ok: false, detail: '`--bogus` exited ' + r.status + ', not 2: ' + ((r.stdout || '') + (r.stderr || '')).trim().split('\n').pop() };
  if (!/Unknown argument '--bogus'/.test(r.stdout || '')) return { ok: false, detail: 'exit 2 without the "Unknown argument" line' };
  return { ok: true };
}

function checkNoRm(text) {
  const bad = text.split('\n').map((l, i) => ({ i, l }))
    .filter((x) => /\brm\b[^\n]*(\$\{?(ARCHIVE|OUT|KEEP_DIR|STEM)\b|Cubby\.xcarchive|Cubby-export|cubby-work\/archives)/.test(x.l));
  if (bad.length) return { ok: false, detail: 'line ' + (bad[0].i + 1) + ': ' + bad[0].l.trim() };
  return { ok: true };
}

const PLIST = (short, build) => '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" '
  + '"http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>ApplicationProperties</key><dict>'
  + '<key>CFBundleShortVersionString</key><string>' + short + '</string><key>CFBundleVersion</key><string>' + build + '</string>'
  + '</dict><key>Name</key><string>App</string></dict></plist>\n';

function listFiles(dir) {
  const out = [];
  (function walk(d) {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) walk(p); else out.push(p);
    }
  })(dir);
  return out.sort();
}

function runBlock(block, tag, plant) {
  const t = tmp('keep-' + tag);
  const home = path.join(t, 'home'); fs.mkdirSync(home);
  const build = path.join(t, 'build'); fs.mkdirSync(build);
  const archive = path.join(build, 'Cubby.xcarchive');
  const out = path.join(build, 'Cubby-export');
  const planted = plant(archive, out);   // { rel path inside archive/out -> content }
  const sh = path.join(t, 'block.sh');
  fs.writeFileSync(sh, 'set -euo pipefail\nARCHIVE="' + archive + '"\nOUT="' + out + '"\n' + block + '\n');
  const r = spawnSync('/bin/bash', [sh], { cwd: t, encoding: 'utf8', timeout: 20000, env: Object.assign({}, process.env, { HOME: home }) });
  const keep = path.join(home, 'cubby-work', 'archives');
  return { r, t, home, build, archive, out, keep, planted };
}

function checkKeep(text) {
  const lines = text.split('\n');
  const a = lines.findIndex((l) => l.startsWith(BLOCK_START));
  const b = lines.findIndex((l) => l.startsWith(BLOCK_END));
  if (a < 0 || b < 0 || b < a) return { ok: false, detail: 'no `' + BLOCK_START + '` ... `' + BLOCK_END + '` block' };
  const xb = firstIdx(codeLines(text), /\bxcodebuild\b/);
  if (xb >= 0 && b > xb) return { ok: false, detail: 'the keep block ends after the first xcodebuild (line ' + (xb + 1) + ')' };
  const block = lines.slice(a + 1, b).join('\n');
  const stamp = '\\d{8}-\\d{6}';
  const verify = (res, wantStem, wantArchive, wantExport) => {
    if (res.r.status !== 0) return 'the block exited ' + res.r.status + ': ' + ((res.r.stdout || '') + (res.r.stderr || '')).trim().split('\n').pop();
    if (fs.existsSync(res.archive) || fs.existsSync(res.out)) return 'the archive or export is still at its old path';
    const names = fs.existsSync(res.keep) ? fs.readdirSync(res.keep).sort() : [];
    const want = [];
    if (wantArchive) want.push(new RegExp('^' + wantStem + '-' + stamp + '\\.xcarchive$'));
    if (wantExport) want.push(new RegExp('^' + wantStem + '-' + stamp + '\\.export$'));
    if (names.length !== want.length || !want.every((re) => names.some((n) => re.test(n)))) {
      return 'kept as [' + names.join(', ') + '] under ~/cubby-work/archives, not ' + want.map(String).join(' + ');
    }
    if (names.length === 2 && names[0].replace(/\.export$/, '') !== names[1].replace(/\.xcarchive$/, '')) return 'the archive and export do not share one stem: ' + names.join(', ');
    /* nothing deleted: every planted file is under the kept copy, byte for byte, and nothing else moved */
    for (const [rel, body] of Object.entries(res.planted)) {
      const [kind, inner] = rel.split(':');
      const name = names.find((n) => n.endsWith(kind === 'archive' ? '.xcarchive' : '.export'));
      const p = name && path.join(res.keep, name, inner);
      if (!p || !fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== body) return 'planted ' + rel + ' is not in the kept copy byte for byte';
    }
    const all = listFiles(res.t).filter((p) => !p.endsWith('block.sh'));
    if (all.length !== Object.keys(res.planted).length) return 'file count changed: ' + Object.keys(res.planted).length + ' planted, ' + all.length + ' found';
    return '';
  };
  const A = runBlock(block, 'a', (archive, out) => {
    fs.mkdirSync(path.join(archive, 'Products', 'Applications', 'App.app'), { recursive: true });
    fs.writeFileSync(path.join(archive, 'Info.plist'), PLIST('2026.48.1', '7'));
    fs.writeFileSync(path.join(archive, 'Products', 'Applications', 'App.app', 'App'), 'binary-A');
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'Cubby.ipa'), 'ipa-A');
    return { 'archive:Info.plist': PLIST('2026.48.1', '7'), 'archive:Products/Applications/App.app/App': 'binary-A', 'export:Cubby.ipa': 'ipa-A' };
  });
  let why = verify(A, '2026\\.48\\.1\\(7\\)', true, true);
  if (why) return { ok: false, detail: 'archive + export: ' + why };
  const B = runBlock(block, 'b', (archive) => {
    fs.mkdirSync(archive);
    fs.writeFileSync(path.join(archive, 'Info.plist'), 'not a plist');
    return { 'archive:Info.plist': 'not a plist' };
  });
  why = verify(B, 'unknown\\(unknown\\)', true, false);
  if (why) return { ok: false, detail: 'unreadable plist: ' + why };
  const C = runBlock(block, 'c', () => ({}));
  if (C.r.status !== 0) return { ok: false, detail: 'nothing to keep: the block exited ' + C.r.status };
  if (fs.existsSync(C.keep) && fs.readdirSync(C.keep).length) return { ok: false, detail: 'nothing to keep, yet something was kept' };
  return { ok: true };
}

const CHECKS = [
  ['(1) the first argument is checked before the key check: only "", --local, --test', checkGuard],
  ['(2) the App Store key check is skipped for --test', checkKeySkip],
  ['(3) --test exits 0 after the launch smoke and before any xcodebuild or -exportArchive', checkTestExit],
  ['(4) a temp copy run as --bogus exits 2 and reaches no build tool', checkBogus],
  ['(5) no rm of $ARCHIVE, $OUT or the kept archives', checkNoRm],
  ['(6) the previous archive and export are moved to ~/cubby-work/archives, nothing deleted', checkKeep],
];

function judge(text) {
  return CHECKS.map(([name, fn]) => {
    let r;
    try { r = fn(text); } catch (e) { r = { ok: false, detail: 'threw: ' + e.message }; }
    return { id: name.slice(0, 3), name, ok: r.ok, detail: r.detail };
  });
}

/* ---- self-test: each plant must turn its own check red ---- */
function lineIndex(lines, re) { return lines.findIndex((l) => re.test(l) && !/^\s*#/.test(l)); }
const PLANTS = [
  { name: 'guard removed', expect: ['(1)', '(4)'], apply: (s) => s.split('\n').filter((l) => !CASE_RE.test(l)).join('\n') },
  { name: 'guard moved below the key check', expect: ['(1)'], apply: (s) => {
    const L = s.split('\n'); const c = lineIndex(L, CASE_RE); if (c < 0) return s;
    const [g] = L.splice(c, 1); const k = lineIndex(L, KEY_RE); if (k < 0) return s;
    let f = L.findIndex((l, i) => i > k && /^\s*fi\b/.test(l)); if (f < 0) f = k;
    L.splice(f + 1, 0, g); return L.join('\n'); } },
  { name: 'the --test exit moved below the archive', expect: ['(3)'], apply: (s) => {
    const L = s.split('\n'); const g = L.findIndex((l) => TEST_EQ_RE.test(l) && /exit 0/.test(l)); if (g < 0) return s;
    const [line] = L.splice(g, 1); const a = L.findIndex((l) => /\[ -d "\$APP" \]/.test(l)); if (a < 0) return s;
    L.splice(a + 1, 0, line); return L.join('\n'); } },
  { name: '--bogus admitted', expect: ['(1)', '(4)'], apply: (s) => s.replace("''|--local|--test)", "''|--local|--test|--bogus)") },
  { name: 'the key check runs for --test too', expect: ['(2)'], apply: (s) => s.replace(/if \[ "\$MODE" != "--test" \]; then\n(\s*\[ -f "\$KEY_PATH" \][^\n]*)\nfi\n/, (m, k) => k.trim() + '\n') },
  { name: 'rm -rf "$ARCHIVE" restored', expect: ['(5)'], apply: (s) => s.replace(BLOCK_END, BLOCK_END + '\nrm -rf "$ARCHIVE" "$OUT"') },
  { name: 'the move target outside ~/cubby-work/archives', expect: ['(6)'], apply: (s) => s.replace('KEEP_DIR="$HOME/cubby-work/archives"', 'KEEP_DIR="$HOME/cubby-work/old-builds"') },
];

let fail = 0;
const ok = (name, cond, detail) => {
  if (cond) console.log('  ok   ' + name);
  else { fail++; console.log('  FAIL ' + name + (detail ? '\n         ' + detail : '')); }
};

const fileArg = (process.argv.find((a) => a.startsWith('--file=')) || '').slice(7);
const target = fileArg ? path.resolve(fileArg) : IOS;
const real = fs.readFileSync(target, 'utf8');

try {
  if (process.argv.includes('--self-test')) {
    console.log('\nnative build scripts: self-test (each plant must turn its own check red)\n');
    for (const p of PLANTS) {
      const planted = p.apply(real);
      if (planted === real) { ok('plant "' + p.name + '" applies', false, 'the mutation found nothing to change in ' + path.relative(ROOT, target)); continue; }
      const res = judge(planted);
      const red = res.filter((r) => !r.ok).map((r) => r.id);
      const missed = p.expect.filter((e) => !red.includes(e));
      ok('plant "' + p.name + '" is caught by ' + p.expect.join(' + ') + ' (red: ' + (red.join(' ') || 'none') + ')', missed.length === 0,
        missed.length ? 'not caught by ' + missed.join(', ') : '');
    }
  }
  console.log('\nnative build scripts: ' + path.relative(ROOT, target) + '\n');
  for (const r of judge(real)) ok(r.name, r.ok, r.detail);
} finally {
  for (const d of temps) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* a temp dir this run made */ } }
}

console.log('\n' + (fail ? fail + ' FAIL' : 'all ok') + '\n');
process.exit(fail ? 1 : 0);
