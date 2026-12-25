#!/usr/bin/env node
/* Which trees have passed tools/ios_launch_smoke.sh, and the push gate that asks before a release lands.
 *
 * WHAT NEEDS A SMOKE. The files the native BUILD consumes: capacitor.config.json, cap-web/ (the offline
 * page), native-ios/ (widget Swift), tools/cap_ios_configure.rb (where the 2026.46.1 scene-manifest crash
 * was fixed), tools/cap_ios_build.sh, tools/cap_strip_facebook.js, package.json and package-lock.json (the
 * Capacitor versions). NOT app/: the shell loads app/ from the LIVE site, so a simulator launch never runs
 * an app/ change, and every release bumps app/sw.js. The web code is graded by tools/live_boot_check.js
 * (on every PR in a staged production, after every push on production).
 *
 * WHAT A PASS IS. A record is keyed by the git TREE hash (content, not commit: the train rebuilds its branch
 * with new merge commits, and the same PRs make the same tree) AND the toolchain (Xcode version and build, the
 * simulator SDK, the newest installed iOS runtime): 46.1 was an SDK change with no repo change, so a pass on
 * an older Xcode does not count for a newer one. `record` is written only while the smoke's launch is still
 * up: it asks the simulator itself that the app is RUNNING on the named device, that the device is on the
 * newest iOS runtime, and that the bundle INSTALLED there carries this tree's capacitor.config.json and
 * offline page. Hand-running `record` with no launch records nothing. Records live in the shared git dir
 * (<git-common-dir>/cubby-launch-smoke/), so every worktree sees them; never committed or deployed.
 *
 *   node tools/launch_smoke_record.js record --udid=<udid>    (the smoke calls this before it stops the app)
 *   node tools/launch_smoke_record.js show [<tree>]           what is recorded for a tree on this toolchain
 *   node tools/launch_smoke_record.js gate                    pre-push: git's ref lines on stdin. A push to
 *        main or train/* whose range touches a native file is refused unless its tree passed on this toolchain.
 * The rules are held red in tools/train.js --self-test (the `train` gate) and the hook wiring in
 * test/prepush-tier.test.js.
 */
'use strict';
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const BUNDLE = 'com.littlecubby.app';
const NATIVE = [/^capacitor\.config\.json$/, /^cap-web\//, /^native-ios\//, /^tools\/cap_ios_configure\.rb$/,
  /^tools\/cap_ios_build\.sh$/, /^tools\/cap_strip_facebook\.js$/, /^package\.json$/, /^package-lock\.json$/];
const touchesNative = (files) => files.filter((f) => NATIVE.some((re) => re.test(f)));
/* Only these pushes land a release: main itself, and the train branch whose PR is merged into it. */
const GATED_REF = /^refs\/heads\/(main|train\/.+)$/;
const ZERO = /^0+$/;

function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
  return env;
}
function gitIn(root) {
  const env = cleanEnv();
  return (args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function dirOf(root) {
  return path.join(path.resolve(root, gitIn(root)(['rev-parse', '--git-common-dir'])), 'cubby-launch-smoke');
}

/* ---------- what the simulator and Xcode say (injectable, so the self-test can stage every answer) ---------- */
const sh = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30000 }).trim(); } catch (_) { return ''; } };
const realProbe = {
  toolchain() {
    let newest = '';
    try { const r = require('./ios_sim_pick').pick(JSON.parse(sh('xcrun', ['simctl', 'list', '-j']) || '{}')); newest = r.runtime || ''; } catch (_) {}
    return { xcode: sh('xcodebuild', ['-version']).replace(/\s+/g, ' '), sdk: sh('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-version']), newest };
  },
  deviceRuntime(udid) {
    try {
      const l = JSON.parse(sh('xcrun', ['simctl', 'list', '-j']) || '{}');
      const key = Object.keys(l.devices || {}).find((k) => (l.devices[k] || []).some((d) => d.udid === udid));
      const rt = (l.runtimes || []).find((r) => r.identifier === key);
      return rt ? rt.name : null;
    } catch (_) { return null; }
  },
  running(udid) {
    const out = sh('xcrun', ['simctl', 'spawn', udid, 'launchctl', 'list']);
    const row = out.split('\n').map((l) => l.trim().split(/\s+/)).find((c) => (c[2] || '').startsWith('UIKitApplication:' + BUNDLE) && /^\d+$/.test(c[0]));
    return row ? Number(row[0]) : null;
  },
  container(udid) { return sh('xcrun', ['simctl', 'get_app_container', udid, BUNDLE, 'app']) || null; },
};
const toolKey = (t) => crypto.createHash('sha1').update(JSON.stringify([t.xcode, t.sdk, t.newest])).digest('hex').slice(0, 12);
const toolName = (t) => (t.xcode || 'no Xcode') + ', simulator SDK ' + (t.sdk || '?') + ', newest ' + (t.newest || 'no iOS runtime');

const sameConfig = (built, cfg) => {
  try { const b = JSON.parse(built); delete b.packageClassList; return JSON.stringify(b) === JSON.stringify(JSON.parse(cfg)); } catch (_) { return false; }
};
/* Does the folder `appDir` (ios/App/App, or the installed App.app) carry this tree's config and offline page? */
function sameNativeWeb(root, appDir, label) {
  const read = (f) => { try { return fs.readFileSync(f); } catch (_) { return null; } };
  const built = read(path.join(appDir, 'capacitor.config.json'));
  if (!built) return 'no ' + label + '/capacitor.config.json';
  if (!sameConfig(built, read(path.join(root, 'capacitor.config.json')))) return label + '/capacitor.config.json is not this tree\'s capacitor.config.json: run npx cap copy ios';
  for (const f of fs.existsSync(path.join(root, 'cap-web')) ? fs.readdirSync(path.join(root, 'cap-web')) : []) {
    const a = read(path.join(root, 'cap-web', f)), b = read(path.join(appDir, 'public', f));
    if (!b || !a.equals(b)) return label + '/public/' + f + ' is not cap-web/' + f + ': run npx cap copy ios';
  }
  return '';
}

/* Why the checkout at root cannot be recorded, or '' when it can. */
function unrecordable(root) {
  const dirty = gitIn(root)(['status', '--porcelain', '--untracked-files=no']);
  if (dirty) return 'tracked files changed (' + dirty.split('\n').length + '): the build is not any committed tree';
  if (!fs.existsSync(path.join(root, 'ios/App/App/capacitor.config.json'))) return 'no ios/App/App/capacitor.config.json: run npx cap copy ios first';
  return sameNativeWeb(root, path.join(root, 'ios/App/App'), 'ios/App/App');
}

/* Record a pass, only while the launch it vouches for is up on the simulator. */
function record(root, { udid } = {}, probe = realProbe) {
  const why = unrecordable(root);
  if (why) return { recorded: false, why };
  if (!udid) return { recorded: false, why: 'no --udid: a pass is recorded only for a launch on a named simulator' };
  const tool = probe.toolchain();
  if (!tool.xcode || !tool.newest) return { recorded: false, why: 'no Xcode or no iOS simulator runtime on this machine' };
  const rt = probe.deviceRuntime(udid);
  if (rt !== tool.newest) return { recorded: false, why: 'simulator ' + udid + ' is on ' + (rt || 'no runtime') + ', not the newest installed (' + tool.newest + ')' };
  const pid = probe.running(udid);
  if (!pid) return { recorded: false, why: BUNDLE + ' is not running on ' + udid + ': a pass is recorded only while the smoke\'s launch is still up' };
  const app = probe.container(udid);
  if (!app) return { recorded: false, why: BUNDLE + ' is not installed on ' + udid };
  const installed = sameNativeWeb(root, app, 'the installed App.app');
  if (installed) return { recorded: false, why: installed + ' (the app on the simulator was built from another tree)' };
  const git = gitIn(root);
  const tree = git(['rev-parse', 'HEAD^{tree}']);
  const dir = dirOf(root);
  fs.mkdirSync(dir, { recursive: true });
  const rec = { tree, commit: git(['rev-parse', 'HEAD']), runtime: rt, udid, pid, toolchain: tool, at: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, tree + '-' + toolKey(tool) + '.json'), JSON.stringify(rec, null, 1) + '\n');
  return { recorded: true, tree, rec };
}

function lookup(root, tree, tool) {
  try { return JSON.parse(fs.readFileSync(path.join(dirOf(root), tree + '-' + toolKey(tool) + '.json'), 'utf8')); } catch (_) { return null; }
}

/* Does the range base..head change a native file, and if so has head's tree passed on this toolchain? */
function nativeGate(root, base, head, probe = realProbe) {
  const git = gitIn(root);
  const touched = touchesNative(git(['diff', '--name-only', base, head]).split('\n').filter(Boolean));
  const tree = git(['rev-parse', head + '^{tree}']);
  if (!touched.length) return { needed: false, ok: true, touched, tree };
  const tool = probe.toolchain();
  const rec = lookup(root, tree, tool);
  return { needed: true, ok: !!rec, touched, tree, rec, tool };
}

/* pre-push: one line per ref, `<local ref> <local sha> <remote ref> <remote sha>`. */
function gatePush(root, stdin, { probe = realProbe, log = console.log } = {}) {
  const git = gitIn(root);
  let refused = 0;
  for (const l of String(stdin || '').split('\n')) {
    const [, local, remoteRef, remote] = l.trim().split(/\s+/);
    if (!remoteRef || !GATED_REF.test(remoteRef) || !local || ZERO.test(local)) continue;
    /* The range this push lands: from what the remote had, or for a new train branch from origin/main. */
    let base = remote && !ZERO.test(remote) ? remote : null;
    if (base) { try { git(['cat-file', '-e', base + '^{commit}']); } catch (_) { base = null; } }
    if (!base) { try { base = git(['merge-base', 'refs/remotes/origin/main', local]); } catch (_) { base = null; } }
    if (!base) { refused++; log('✋ launch smoke: cannot tell what ' + remoteRef + ' changes (no origin/main here); fetch origin and push again.'); continue; }
    const g = nativeGate(root, base, local, probe);
    if (!g.needed) continue;
    if (g.ok) { log('▸ launch smoke: ' + g.touched.length + ' native file(s) changed; tree ' + g.tree.slice(0, 12) + ' passed on ' + g.rec.runtime + ' (' + g.rec.at + ').'); continue; }
    refused++;
    log('✋ launch smoke: this push to ' + remoteRef.replace('refs/heads/', '') + ' changes what the native app is built from');
    log('   (' + g.touched.slice(0, 5).join(', ') + (g.touched.length > 5 ? ', ...' : '') + ') and tree ' + g.tree.slice(0, 12)
      + ' has not passed tools/ios_launch_smoke.sh on this toolchain (' + toolName(g.tool) + ').');
    log('   In the checkout that has ios/, on this commit: npx cap copy ios && ruby tools/cap_ios_configure.rb && bash tools/ios_launch_smoke.sh');
  }
  return refused;
}

if (require.main === module) {
  const a = process.argv.slice(2);
  const flag = (n) => (a.find((x) => x.startsWith('--' + n + '=')) || '').slice(n.length + 3);
  const root = path.join(__dirname, '..');
  if (a[0] === 'record') {
    const r = record(root, { udid: flag('udid') });
    console.log(r.recorded ? '  ✓ recorded the launch-smoke pass for tree ' + r.tree.slice(0, 12) + ' (' + r.rec.runtime + ', ' + r.rec.toolchain.xcode + ')'
      : '  ⚠ pass NOT recorded: ' + r.why);
    process.exit(r.recorded ? 0 : 1);
  } else if (a[0] === 'show') {
    const tree = a[1] || gitIn(root)(['rev-parse', 'HEAD^{tree}']);
    const tool = realProbe.toolchain();
    const r = lookup(root, tree, tool);
    console.log(r ? JSON.stringify(r) : 'no launch-smoke pass recorded for tree ' + tree + ' on ' + toolName(tool));
    process.exit(r ? 0 : 1);
  } else if (a[0] === 'gate') {
    process.exit(gatePush(root, fs.readFileSync(0, 'utf8')) ? 1 : 0);
  } else { console.error('usage: launch_smoke_record.js record --udid=<udid> | show [<tree>] | gate  (ref lines on stdin)'); process.exit(64); }
}
module.exports = { touchesNative, unrecordable, record, lookup, dirOf, nativeGate, gatePush, toolKey, realProbe, BUNDLE, GATED_REF };
