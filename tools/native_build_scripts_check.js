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
 * run a TEMP COPY with an empty HOME (so no App Store key exists), a PATH whose first directory stubs
 * every build tool (npx, xcodebuild, codesign, ...), and every /tmp/ path in the copy (ARCHIVE, OUT, DD,
 * the export plist) rewritten into the temp dir, so even a script that ignored its guard could reach,
 * move or overwrite nothing real (the real /tmp/Cubby.xcarchive was once one keep block away from a
 * temp HOME the cleanup deletes). An unguarded script exits 1 at its key check there, uploading nothing.
 *
 * iOS (tools/cap_ios_build.sh):
 *   (1) a `case` on the first argument admits exactly '', --local and --test, exits non-zero otherwise,
 *       and sits before the KEY_PATH existence check
 *   (2) that key check is skipped for --test
 *   (3) an `exit 0` guarded by --test comes after the launch smoke (and the widget check, once T1 adds it)
 *       and before the first xcodebuild and the -exportArchive line
 *   (4) behaviour: the temp copy run as `--bogus` exits 2 and reaches no build tool
 *   (5) no `rm` of $ARCHIVE, $OUT or the kept archives anywhere in the script
 *   (6) behaviour: the keep-previous-build block, run alone on a fake archive, export and export log, moves
 *       them to ~/cubby-work/archives/<short>(<build>)-<YYYYmmdd-HHMMSS>.xcarchive / .export / .export.log
 *       (the log is the only record of whether the last upload succeeded), reads `unknown` from an
 *       unreadable plist, and deletes nothing; it runs before the first xcodebuild
 *   (7) behaviour: the temp copy run with more than one argument (`--test --bogus`, `--local --test`) or an
 *       explicit empty one (`""`, `"" --test`) exits 2 and reaches no build tool: checking only $1 let
 *       `--local --test` archive, sign and export, and `"$FLAG" --test` with FLAG empty UPLOAD
 *   (8) behaviour: the temp copy run as `--test`, every build tool stubbed to succeed, exits 0 after the
 *       launch smoke with no App Store key, and reaches no xcodebuild, codesign, security or altool and
 *       moves nothing: (2) and (3) read the text, this runs it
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
const STUBBED = ['npx', 'xcodebuild', 'codesign', 'security', 'ruby', 'python3', 'plutil', 'xcrun', 'node', 'git', 'curl',
  'altool', 'pod', 'swift', 'fastlane'];
const SIGN_OR_SHIP = ['xcodebuild', 'codesign', 'security', 'altool', 'xcrun'];   // nothing past the --test exit may reach these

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

/* Run a TEMP COPY of the script, sandboxed: an empty HOME, every build tool and every `bash tools/<x>.sh` the
   script runs stubbed (logging to reached.log, exiting stubExit), and every /tmp/ path pointed into the temp dir. */
function runCopy(text, tag, argv, stubExit, opt = {}) {
  const t = tmp(tag);
  const home = path.join(t, 'home'); fs.mkdirSync(home);
  const stubs = path.join(t, 'stubs'); fs.mkdirSync(stubs);
  const sbx = path.join(t, 'sbx'); fs.mkdirSync(sbx);
  const log = path.join(t, 'reached.log');
  const stub = (p, name) => { fs.writeFileSync(p, '#!/bin/sh\necho "' + name + ' $*" >> "' + log + '"\nexit ' + stubExit + '\n'); fs.chmodSync(p, 0o755); };
  for (const s of STUBBED) stub(path.join(stubs, s), s);
  /* python3 answers the preflight's `import numpy` with exit 1 when this run is the numpy-less one */
  if (opt.noNumpy) { fs.writeFileSync(path.join(stubs, 'python3'), '#!/bin/sh\necho "python3 $*" >> "' + log + '"\nexit 1\n'); fs.chmodSync(path.join(stubs, 'python3'), 0o755); }
  fs.mkdirSync(path.join(t, 'tools'));
  for (const m of text.matchAll(/^\s*bash\s+tools\/([\w.-]+\.sh)\b/gm)) stub(path.join(t, 'tools', m[1]), 'tools/' + m[1]);
  /* the offline-fallback compare reads these; identical, so a --test run gets as far as it would on a good tree */
  for (const d of ['cap-web', 'ios/App/App/public']) {
    fs.mkdirSync(path.join(t, d), { recursive: true });
    for (const f of ['index.html', 'error.html', 'logo.png']) fs.writeFileSync(path.join(t, d, f), 'same');
  }
  /* what the build needs from outside git (the preflight): a complete folder unless a run leaves some out */
  const omit = opt.omit || [];
  const have = (n) => !omit.includes(n);
  if (have('node_modules')) fs.mkdirSync(path.join(t, 'node_modules', '@capacitor', 'cli'), { recursive: true });
  if (have('package.json')) fs.writeFileSync(path.join(t, 'package.json'), '{}');
  if (have('ios')) fs.mkdirSync(path.join(t, 'ios', 'App', 'App.xcodeproj'), { recursive: true });
  else fs.rmSync(path.join(t, 'ios'), { recursive: true, force: true });
  if (have('native-build')) {
    fs.mkdirSync(path.join(t, 'native-build'));
    for (const f of ['GoogleService-Info.plist', 'ExportOptions.plist']) fs.writeFileSync(path.join(t, 'native-build', f), 'x');
  }
  const sandboxed = text.split('/tmp/').join(sbx + '/');
  /* refuse to run a copy whose build paths would still land outside the temp dir */
  const loose = sandboxed.split('\n').filter((l) => /^\s*(ARCHIVE|OUT|DD|KEEP_DIR)=/.test(l)
    && !(l.includes(sbx) || /=\s*"?\$\{?HOME\b/.test(l)));
  if (loose.length) return { refused: 'cannot sandbox the copy, a build path is not under /tmp/ or $HOME: ' + loose[0].trim() };
  const copy = path.join(t, 'tools', 'cap_ios_build.sh');
  fs.writeFileSync(copy, sandboxed);
  const r = spawnSync('/bin/bash', [copy, ...argv], {
    cwd: t, encoding: 'utf8', timeout: 20000,
    env: { HOME: home, PATH: stubs + ':/usr/bin:/bin', TMPDIR: t, LANG: 'C' },
  });
  const reached = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  const kept = path.join(home, 'cubby-work', 'archives');
  const moved = fs.existsSync(kept) ? fs.readdirSync(kept) : [];
  return { r, reached, moved, sbx, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}
const lastLine = (x) => x.out.split('\n').pop();

function checkBogus(text) {
  const x = runCopy(text, 'bogus', ['--bogus'], 97);
  if (x.refused) return { ok: false, detail: x.refused };
  if (x.reached.length) return { ok: false, detail: 'a build tool was reached: ' + x.reached[0] };
  if (x.r.status !== 2) return { ok: false, detail: '`--bogus` exited ' + x.r.status + ', not 2: ' + lastLine(x) };
  if (!/Unknown argument '--bogus'/.test(x.r.stdout || '')) return { ok: false, detail: 'exit 2 without the "Unknown argument" line' };
  return { ok: true };
}

function checkExtraArgs(text) {
  for (const argv of [['--test', '--bogus'], ['--local', '--test'], [''], ['', '--test']]) {
    const shown = argv.map((a) => JSON.stringify(a)).join(' ');
    const x = runCopy(text, 'extra', argv, 97);
    if (x.refused) return { ok: false, detail: x.refused };
    if (x.reached.length) return { ok: false, detail: shown + ': a build tool was reached: ' + x.reached[0] };
    if (x.r.status !== 2) return { ok: false, detail: shown + ' exited ' + x.r.status + ', not 2: ' + lastLine(x) };
    if (x.moved.length || fs.readdirSync(x.sbx).length) return { ok: false, detail: shown + ': something was written or moved' };
  }
  return { ok: true };
}

function checkTestRun(text) {
  const x = runCopy(text, 'test', ['--test'], 0);
  if (x.refused) return { ok: false, detail: x.refused };
  const ship = x.reached.filter((l) => SIGN_OR_SHIP.includes(l.split(' ')[0]));
  if (ship.length) return { ok: false, detail: '--test reached ' + ship[0] };
  if (x.r.status !== 0) return { ok: false, detail: '--test exited ' + x.r.status + ', not 0: ' + lastLine(x) };
  if (!x.reached.some((l) => l.startsWith('tools/ios_launch_smoke.sh'))) return { ok: false, detail: '--test exited 0 without running the launch smoke' };
  if (x.moved.length || fs.readdirSync(x.sbx).length) return { ok: false, detail: '--test wrote or moved something: ' + x.moved.concat(fs.readdirSync(x.sbx)).join(', ') };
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
  const planted = plant(archive, out);   // { 'archive:<rel>' | 'export:<rel>' | 'log:' -> content }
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
  const KIND = { archive: '.xcarchive', export: '.export', log: '.export.log' };
  const verify = (res, wantStem, kinds) => {
    if (res.r.status !== 0) return 'the block exited ' + res.r.status + ': ' + ((res.r.stdout || '') + (res.r.stderr || '')).trim().split('\n').pop();
    if (fs.existsSync(res.archive) || fs.existsSync(res.out) || fs.existsSync(res.out + '.log')) return 'the archive, export or export log is still at its old path';
    const names = fs.existsSync(res.keep) ? fs.readdirSync(res.keep).sort() : [];
    const want = kinds.map((k) => new RegExp('^' + wantStem + '-' + stamp + KIND[k].replace(/\./g, '\\.') + '$'));
    if (names.length !== want.length || !want.every((re) => names.some((n) => re.test(n)))) {
      return 'kept as [' + names.join(', ') + '] under ~/cubby-work/archives, not ' + want.map(String).join(' + ');
    }
    const stems = new Set(names.map((n) => n.replace(/\.(xcarchive|export\.log|export)$/, '')));
    if (stems.size !== 1) return 'the kept files do not share one stem: ' + names.join(', ');
    /* nothing deleted: every planted file is under the kept copy, byte for byte, and nothing else moved */
    for (const [rel, body] of Object.entries(res.planted)) {
      const [kind, inner] = rel.split(':');
      const name = names.find((n) => n.endsWith(KIND[kind]) && !(kind === 'export' && n.endsWith('.log')));
      const p = name && path.join(res.keep, name, inner || '');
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
    fs.writeFileSync(out + '.log', 'Upload succeeded');
    return { 'archive:Info.plist': PLIST('2026.48.1', '7'), 'archive:Products/Applications/App.app/App': 'binary-A', 'export:Cubby.ipa': 'ipa-A', 'log:': 'Upload succeeded' };
  });
  let why = verify(A, '2026\\.48\\.1\\(7\\)', ['archive', 'export', 'log']);
  if (why) return { ok: false, detail: 'archive + export: ' + why };
  const B = runBlock(block, 'b', (archive) => {
    fs.mkdirSync(archive);
    fs.writeFileSync(path.join(archive, 'Info.plist'), 'not a plist');
    return { 'archive:Info.plist': 'not a plist' };
  });
  why = verify(B, 'unknown\\(unknown\\)', ['archive']);
  if (why) return { ok: false, detail: 'unreadable plist: ' + why };
  const D = runBlock(block, 'd', (archive, out) => {   // an export that failed before writing $OUT still leaves its log
    fs.writeFileSync(out + '.log', 'EXPORT FAILED');
    return { 'log:': 'EXPORT FAILED' };
  });
  why = verify(D, 'unknown\\(unknown\\)', ['log']);
  if (why) return { ok: false, detail: 'export log alone: ' + why };
  const C = runBlock(block, 'c', () => ({}));
  if (C.r.status !== 0) return { ok: false, detail: 'nothing to keep: the block exited ' + C.r.status };
  if (fs.existsSync(C.keep) && fs.readdirSync(C.keep).length) return { ok: false, detail: 'nothing to keep, yet something was kept' };
  return { ok: true };
}

/* (L) the live-web gate runs on every path that can end in an upload: after the --test exit, before any xcodebuild. */
function checkLiveWeb(text) {
  const code = codeLines(text);
  const gate = firstIdx(code, /^\s*bash\s+tools\/ios_live_web_check\.sh\s*$/);
  const exit = firstIdx(code, /\[\s*"\$\{?MODE\}?"\s*=\s*"?--test"?\s*\].*\bexit\s+0\b/);
  const xb = firstIdx(code, /\bxcodebuild\b/);
  if (gate < 0) return { ok: false, detail: 'no unconditional `bash tools/ios_live_web_check.sh` line' };
  if (exit < 0 || gate < exit) return { ok: false, detail: 'the live-web gate (line ' + (gate + 1) + ') also runs for --test, or there is no --test exit above it' };
  if (xb < 0 || gate > xb) return { ok: false, detail: 'the live-web gate (line ' + (gate + 1) + ') comes after the first xcodebuild' };
  return { ok: true };
}

const CHECKS = [
  ['(1) the first argument is checked before the key check: only "", --local, --test', checkGuard],
  ['(2) the App Store key check is skipped for --test', checkKeySkip],
  ['(3) --test exits 0 after the launch smoke and before any xcodebuild or -exportArchive', checkTestExit],
  ['(4) a temp copy run as --bogus exits 2 and reaches no build tool', checkBogus],
  ['(5) no rm of $ARCHIVE, $OUT or the kept archives', checkNoRm],
  ['(6) the previous archive, export and export log are moved to ~/cubby-work/archives, nothing deleted', checkKeep],
  ['(7) a temp copy given two arguments or an empty one exits 2 and reaches no build tool', checkExtraArgs],
  ['(8) a temp copy run as --test exits 0 after the smoke, with no key, reaching no xcodebuild or signing', checkTestRun],
  ['(L) the live web is checked against this binary before anything is archived', checkLiveWeb],
];

function judge(text) {
  return CHECKS.map(([name, fn]) => {
    let r;
    try { r = fn(text); } catch (e) { r = { ok: false, detail: 'threw: ' + e.message }; }
    return { id: name.match(/^\([^)]+\)/)[0], name, ok: r.ok, detail: r.detail };
  });
}

/* ---- self-test: each plant must turn its own check red ---- */
function lineIndex(lines, re) { return lines.findIndex((l) => re.test(l) && !/^\s*#/.test(l)); }
const PLANTS = [
  { name: 'the live-web gate removed', expect: ['(L)'], apply: (s) => s.split('\n').filter((l) => !/^\s*bash\s+tools\/ios_live_web_check\.sh/.test(l)).join('\n') },
  { name: 'the live-web gate made optional', expect: ['(L)'], apply: (s) => s.replace(/^bash tools\/ios_live_web_check\.sh$/m, 'bash tools/ios_live_web_check.sh || true') },
  { name: 'guard removed', expect: ['(1)', '(4)'], apply: (s) => s.split('\n').filter((l) => !CASE_RE.test(l)).join('\n') },
  { name: 'guard moved below the key check', expect: ['(1)'], apply: (s) => {
    const L = s.split('\n'); const c = lineIndex(L, CASE_RE); if (c < 0) return s;
    const [g] = L.splice(c, 1); const k = lineIndex(L, KEY_RE); if (k < 0) return s;
    let f = L.findIndex((l, i) => i > k && /^\s*fi\b/.test(l)); if (f < 0) f = k;
    L.splice(f + 1, 0, g); return L.join('\n'); } },
  { name: 'the --test exit moved below the archive', expect: ['(3)', '(8)'], apply: (s) => {
    const L = s.split('\n'); const g = L.findIndex((l) => TEST_EQ_RE.test(l) && /exit 0/.test(l)); if (g < 0) return s;
    const [line] = L.splice(g, 1); const a = L.findIndex((l) => /\[ -d "\$APP" \]/.test(l)); if (a < 0) return s;
    L.splice(a + 1, 0, line); return L.join('\n'); } },
  { name: '--bogus admitted', expect: ['(1)', '(4)'], apply: (s) => s.replace("''|--local|--test)", "''|--local|--test|--bogus)") },
  { name: 'the key check runs for --test too', expect: ['(2)', '(8)'], apply: (s) => s.replace(/if \[ "\$MODE" != "--test" \]; then\n(\s*\[ -f "\$KEY_PATH" \][^\n]*)\nfi\n/, (m, k) => k.trim() + '\n') },
  { name: 'rm -rf "$ARCHIVE" restored', expect: ['(5)'], apply: (s) => s.replace(BLOCK_END, BLOCK_END + '\nrm -rf "$ARCHIVE" "$OUT"') },
  { name: 'the move target outside ~/cubby-work/archives', expect: ['(6)'], apply: (s) => s.replace('KEEP_DIR="$HOME/cubby-work/archives"', 'KEEP_DIR="$HOME/cubby-work/old-builds"') },
  { name: 'the export log left behind', expect: ['(6)'], apply: (s) => s.split('\n').filter((l) => !/^\s*if \[ -e "\$OUT\.log" \]; then mv\b/.test(l)).join('\n') },
  { name: 'only the first argument checked (one-argument guard removed)', expect: ['(7)'], apply: (s) => s.split('\n').filter((l) => !/^\s*\[ \$# -le 1 \]/.test(l)).join('\n') },
  { name: 'an explicit empty argument admitted', expect: ['(7)'], apply: (s) => s.split('\n').filter((l) => !/^\s*\[ \$# -eq 0 \] \|\| \[ -n "\$MODE" \]/.test(l)).join('\n') },
  { name: 'the --test exit removed', expect: ['(3)', '(8)'], apply: (s) => s.split('\n').filter((l) => !(TEST_EQ_RE.test(l) && /exit 0/.test(l))).join('\n') },
];

/* >>> widgets-native (native plugin brief T1): the widget check, with its plants, runs right after the launch smoke and
   before the --test exit, so a --test run grades the plugin, the shortcut routing and the XCTest target too. */
function checkWidgetStep(text) {
  const code = codeLines(text);
  const smoke = firstIdx(code, /^\s*bash\s+tools\/ios_launch_smoke\.sh\b/);
  const widget = firstIdx(code, /^\s*bash\s+tools\/ios_widget_check\.sh\s+--self-test\s*$/);
  const exit = code.find((x) => TEST_EQ_RE.test(x.l) && /exit 0/.test(x.l));
  if (widget < 0) return { ok: false, detail: 'no `bash tools/ios_widget_check.sh --self-test` line' };
  if (smoke < 0 || widget < smoke) return { ok: false, detail: 'ios_widget_check.sh runs before the launch smoke (the built Info.plist it reads would be stale)' };
  if (!exit || exit.i < widget) return { ok: false, detail: 'the --test exit comes before ios_widget_check.sh' };
  return { ok: true };
}
CHECKS.push(['(9) ios_widget_check.sh --self-test runs after the launch smoke and before the --test exit', checkWidgetStep]);
PLANTS.push(
  { name: 'the widget check removed', expect: ['(9)'], apply: (s) => s.split('\n').filter((l) => !/^\s*bash\s+tools\/ios_widget_check\.sh/.test(l)).join('\n') },
  { name: 'the widget check run without its self-test', expect: ['(9)'], apply: (s) => s.replace('bash tools/ios_widget_check.sh --self-test', 'bash tools/ios_widget_check.sh') },
  { name: 'the widget check moved below the --test exit', expect: ['(9)'], apply: (s) => {
    const L = s.split('\n'); const w = L.findIndex((l) => /^\s*bash\s+tools\/ios_widget_check\.sh/.test(l)); if (w < 0) return s;
    const [line] = L.splice(w, 1); const g = L.findIndex((l) => TEST_EQ_RE.test(l) && /exit 0/.test(l)); if (g < 0) return s;
    L.splice(g + 1, 0, line); return L.join('\n'); } },
);
/* <<< widgets-native */

/* >>> preflight: a folder that is missing what lives outside git is named in ONE line before the first build step. */
const PRE_START = '# >>> preflight';
const PRE_END = '# <<< preflight';
const onlyPython = (x) => x.reached.filter((l) => !l.startsWith('python3 '));
function checkPreflight(text) {
  const bare = runCopy(text, 'pre-bare', ['--test'], 0, { omit: ['node_modules', 'package.json', 'ios', 'native-build'] });
  if (bare.refused) return { ok: false, detail: bare.refused };
  if (bare.r.status !== 1) return { ok: false, detail: 'a bare folder run as --test exited ' + bare.r.status + ', not 1: ' + lastLine(bare) };
  if (onlyPython(bare).length) return { ok: false, detail: 'a bare folder reached ' + onlyPython(bare)[0] + ' before the preflight stopped it' };
  if (bare.out.split('\n').length !== 1) return { ok: false, detail: 'the stop is not one plain line: ' + bare.out };
  for (const w of ['node_modules', 'package.json', 'ios/', 'GoogleService-Info.plist'])
    if (!bare.out.includes(w)) return { ok: false, detail: 'a bare folder: the line does not name ' + w + ': ' + bare.out };
  if (/ExportOptions|App Store key/.test(bare.out)) return { ok: false, detail: '--test named the upload-only files: ' + bare.out };

  const py = runCopy(text, 'pre-numpy', ['--test'], 0, { noNumpy: true });
  if (py.r.status !== 1 || onlyPython(py).length) return { ok: false, detail: 'a python3 without numpy: exit ' + py.r.status + ', reached ' + (onlyPython(py)[0] || 'nothing else') };
  if (!/numpy/.test(py.out) || !/PATH="\/usr\/bin:/.test(py.out)) return { ok: false, detail: 'the numpy stop does not say what to do: ' + py.out };

  const up = runCopy(text, 'pre-upload', [], 0, { omit: ['native-build'] });
  if (up.r.status !== 1 || onlyPython(up).length) return { ok: false, detail: 'an upload run without native-build: exit ' + up.r.status + ', reached ' + (onlyPython(up)[0] || 'nothing else') };
  for (const w of ['GoogleService-Info.plist', 'ExportOptions.plist', 'App Store key'])
    if (!up.out.includes(w)) return { ok: false, detail: 'an upload run: the line does not name ' + w + ': ' + up.out };
  if (/node_modules|package\.json|ios\//.test(up.out)) return { ok: false, detail: 'the line names what is present: ' + up.out };

  const lines = text.split('\n');
  const a = lines.findIndex((l) => l.startsWith(PRE_START)), b = lines.findIndex((l) => l.startsWith(PRE_END));
  const firstStep = lines.findIndex((l, i) => !/^\s*#/.test(l) && /^\s*npx\s/.test(l));
  if (a < 0 || b < a) return { ok: false, detail: 'no `# >>> preflight` ... `# <<< preflight` block' };
  if (firstStep >= 0 && firstStep < b) return { ok: false, detail: 'a build step (line ' + (firstStep + 1) + ') comes before the preflight ends' };
  return { ok: true };
}
CHECKS.push(['(10) a folder missing what lives outside git (node_modules, ios/, package.json, native-build, numpy, key) stops in one named line before any build step', checkPreflight]);
const dropPreflight = (s) => { const L = s.split('\n'); const a = L.findIndex((l) => l.startsWith(PRE_START)), b = L.findIndex((l) => l.startsWith(PRE_END)); if (a < 0 || b < 0) return s; L.splice(a, b - a + 1); return L.join('\n'); };
PLANTS.push(
  { name: 'the preflight removed', expect: ['(10)'], apply: dropPreflight },
  { name: 'the numpy check removed', expect: ['(10)'], apply: (s) => s.replace(/\{ \[ -n "\$PY" \][^\n]*\n[^\n]*need "numpy[^\n]*\n/, '') },
  { name: 'ExportOptions.plist not checked', expect: ['(10)'], apply: (s) => s.split('\n').filter((l) => !/need "native-build\/ExportOptions\.plist"/.test(l)).join('\n') },
  { name: 'the preflight moved below the first build step', expect: ['(10)'], apply: (s) => {
    const L = s.split('\n'); const a = L.findIndex((l) => l.startsWith(PRE_START)), b = L.findIndex((l) => l.startsWith(PRE_END)); if (a < 0 || b < 0) return s;
    const block = L.splice(a, b - a + 1); const n = L.findIndex((l) => /^\s*npx --no-install cap copy ios/.test(l)); if (n < 0) return s;
    L.splice(n + 1, 0, ...block); return L.join('\n'); } },
);
/* <<< preflight */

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

console.log('\nNATIVE-BUILD-SCRIPTS: ' + (fail ? 'FAIL (' + fail + ')' : 'PASS'));
process.exit(fail ? 1 : 0);
