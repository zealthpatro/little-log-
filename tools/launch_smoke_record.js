#!/usr/bin/env node
/* Which trees have passed tools/ios_launch_smoke.sh, so tools/train.js --go can ask before it ships.
 *
 * A pass is recorded against the git TREE hash of the checkout the smoke built (content, not commit: the
 * train rebuilds its branch with new merge commits on every run, and the same PRs make the same tree). It is
 * only recorded when that tree is what the native project was built from: no tracked change in the checkout,
 * ios/App/App/capacitor.config.json equal to capacitor.config.json (Capacitor's packageClassList aside) and
 * the offline page in ios/App/App/public equal to cap-web/. Records live in the shared git dir
 * (<git-common-dir>/cubby-launch-smoke/<tree>.json), so every worktree of the repo sees them; they are never
 * committed or deployed.
 *
 *   node tools/launch_smoke_record.js record --runtime="iOS 27.0" --udid=<udid>   (the smoke calls this)
 *   node tools/launch_smoke_record.js show [<tree>]                               what is recorded for a tree
 * Its rules are held red in tools/train.js --self-test (the `train` gate).
 */
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const NATIVE = [/^app\//, /^capacitor\.config\.json$/, /^cap-web\//];
const touchesNative = (files) => files.filter((f) => NATIVE.some((re) => re.test(f)));

function gitIn(root) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
  return (args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function dirOf(root) {
  const git = gitIn(root);
  return path.join(path.resolve(root, git(['rev-parse', '--git-common-dir'])), 'cubby-launch-smoke');
}

/* Why the checkout at root cannot be recorded, or '' when it can. */
function unrecordable(root) {
  const git = gitIn(root);
  const dirty = git(['status', '--porcelain', '--untracked-files=no']);
  if (dirty) return 'tracked files changed (' + dirty.split('\n').length + '): the build is not any committed tree';
  const read = (f) => { try { return fs.readFileSync(path.join(root, f)); } catch (_) { return null; } };
  const cfg = read('capacitor.config.json'), built = read('ios/App/App/capacitor.config.json');
  if (!built) return 'no ios/App/App/capacitor.config.json: run npx cap copy ios first';
  let same = false;
  try { const b = JSON.parse(built); delete b.packageClassList; same = JSON.stringify(b) === JSON.stringify(JSON.parse(cfg)); } catch (_) { same = false; }
  if (!same) return 'ios/App/App/capacitor.config.json is not this tree\'s capacitor.config.json: run npx cap copy ios';
  for (const f of fs.existsSync(path.join(root, 'cap-web')) ? fs.readdirSync(path.join(root, 'cap-web')) : []) {
    const a = read(path.join('cap-web', f)), b = read(path.join('ios/App/App/public', f));
    if (!b || !a.equals(b)) return 'ios/App/App/public/' + f + ' is not cap-web/' + f + ': run npx cap copy ios';
  }
  return '';
}

function record(root, info) {
  const why = unrecordable(root);
  if (why) return { recorded: false, why };
  const tree = gitIn(root)(['rev-parse', 'HEAD^{tree}']);
  const dir = dirOf(root);
  fs.mkdirSync(dir, { recursive: true });
  const rec = { tree, commit: gitIn(root)(['rev-parse', 'HEAD']), runtime: info.runtime || '', udid: info.udid || '', at: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, tree + '.json'), JSON.stringify(rec, null, 1) + '\n');
  return { recorded: true, tree, rec };
}

function lookup(root, tree) {
  try { return JSON.parse(fs.readFileSync(path.join(dirOf(root), tree + '.json'), 'utf8')); } catch (_) { return null; }
}

if (require.main === module) {
  const a = process.argv.slice(2);
  const flag = (n) => (a.find((x) => x.startsWith('--' + n + '=')) || '').slice(n.length + 3);
  const root = path.join(__dirname, '..');
  if (a[0] === 'record') {
    const r = record(root, { runtime: flag('runtime'), udid: flag('udid') });
    console.log(r.recorded ? '  ✓ recorded the launch-smoke pass for tree ' + r.tree.slice(0, 12) + ' (' + r.rec.runtime + ')'
      : '  ⚠ pass NOT recorded for tools/train.js: ' + r.why);
  } else if (a[0] === 'show') {
    const tree = a[1] || gitIn(root)(['rev-parse', 'HEAD^{tree}']);
    const r = lookup(root, tree);
    console.log(r ? JSON.stringify(r) : 'no launch-smoke pass recorded for tree ' + tree);
    process.exit(r ? 0 : 1);
  } else { console.error('usage: launch_smoke_record.js record --runtime=<name> --udid=<udid> | show [<tree>]'); process.exit(64); }
}
module.exports = { touchesNative, unrecordable, record, lookup, dirOf };
