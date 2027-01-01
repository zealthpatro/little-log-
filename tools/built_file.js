#!/usr/bin/env node
/* The bytes the site serves for one file at one commit.
 *
 *   node tools/built_file.js <commit> <path>            print them (pipe to shasum or cmp)
 *   node tools/built_file.js --self-test
 *
 * WHY. The deploy is built (tools/build_site.js takes our comments out), so the live file is no longer the file
 * in git. A check that asks "is this commit live?" with `git show <commit>:<path>` would be red for ever.
 *
 * It runs THAT commit's own builder on that commit's file, and gives a commit from before the builder existed
 * its file unchanged. So the same command is right on both sides of the switch, and after a rollback across it.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

const env = Object.assign({}, process.env);
for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];   // a hook's GIT_DIR names another tree
const git = (root, args) => execFileSync('git', args, { cwd: root, env, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });

function builtFile(root, commit, rel) {
  const sha = String(git(root, ['rev-parse', '--verify', commit + '^{commit}'])).trim();
  const raw = git(root, ['show', sha + ':' + rel]);
  const has = (p) => String(git(root, ['ls-tree', '--name-only', sha, '--', p])).trim() === p;
  /* wrangler.toml says what is deployed: a builder that nothing runs yet changes nothing. */
  if (!has('tools/build_site.js') || !/^directory\s*=\s*"\.\/\.site-build"/m.test(String(git(root, ['show', sha + ':wrangler.toml'])))) return raw;
  if (!/\.(html|css|m?js)$/.test(rel)) return raw;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'built-file-'));
  try {
    fs.mkdirSync(path.join(tmp, 'tools/vendor'), { recursive: true });
    for (const f of ['tools/build_site.js', 'tools/vendor/acorn.js']) fs.writeFileSync(path.join(tmp, f), git(root, ['show', sha + ':' + f]));
    const r = require(path.join(tmp, 'tools/build_site.js')).transform(rel, raw.toString('utf8'));
    return r ? Buffer.from(r.code, 'utf8') : raw;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

function selfTest() {
  let bad = 0;
  const ok = (n, c) => { if (!c) bad++; console.log((c ? '  ok   ' : '  FAIL ') + n); };
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'built-file-test-'));
  try {
    const put = (f, s) => { fs.mkdirSync(path.dirname(path.join(t, f)), { recursive: true }); fs.writeFileSync(path.join(t, f), s); };
    const commit = () => {
      git(t, ['add', '-A']);
      git(t, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'x']);
      return String(git(t, ['rev-parse', 'HEAD'])).trim();
    };
    git(t, ['init', '-q']);
    const page = '/* our note */\nconst a = 1;\n', pic = Buffer.from([0, 255, 137, 10]);
    put('app/x.js', page); put('app/p.webp', pic); put('wrangler.toml', '[assets]\ndirectory = "./"\n');
    const old = commit();
    for (const f of ['tools/build_site.js', 'tools/vendor/acorn.js']) put(f, fs.readFileSync(path.join(ROOT, f)));
    const idle = commit();
    put('wrangler.toml', '[assets]\ndirectory = "./.site-build"\n');
    const now = commit();
    /* A later builder must not be used for an earlier commit. */
    put('tools/build_site.js', fs.readFileSync(path.join(ROOT, 'tools/build_site.js'), 'utf8').replace(/const NOTICE = .*/, "const NOTICE = 'another line';"));
    const later = commit();
    const at = (c, f) => builtFile(t, c, f || 'app/x.js');
    ok('before the builder: the file as it is in git', at(old).equals(Buffer.from(page)));
    ok('a builder the deploy does not use yet: still the file as it is', at(idle).equals(Buffer.from(page)));
    ok('once the deploy is built: the note is gone and the code is there', !at(now).includes('our note') && at(now).includes('const a = 1;'));
    ok('and it is not the file in git, so a check that compares with git show is wrong', !at(now).equals(Buffer.from(page)));
    ok('each commit is built by its own builder', at(later).includes('another line') && !at(now).includes('another line'));
    ok('a picture is never touched', at(now, 'app/p.webp').equals(pic));
    let threw = false; try { at(now, 'app/none.js'); } catch (e) { threw = true; }
    ok('a file the commit does not have is an error, never an empty answer', threw);
    /* The same answer as the whole build, for this checkout's own files. */
    const b = require('./build_site.js');
    for (const f of ['app/sw.js', 'terms/index.html', 'app/fonts/fonts.css']) {
      const src = git(ROOT, ['show', 'HEAD:' + f]), r = b.transform(f, src.toString('utf8'));
      const want = r ? Buffer.from(r.code, 'utf8') : src;
      ok('HEAD:' + f + ' is what the build makes of it', builtFile(ROOT, 'HEAD', f).equals(want));
    }
  } finally { fs.rmSync(t, { recursive: true, force: true }); }
  console.log('BUILT-FILE: ' + (bad ? 'FAIL' : 'PASS'));
  return bad ? 1 : 0;
}

module.exports = { builtFile };
if (require.main === module) {
  const a = process.argv.slice(2);
  if (a[0] === '--self-test') process.exit(selfTest());
  if (a.length !== 2) { console.error('usage: node tools/built_file.js <commit> <path>'); process.exit(2); }
  try { fs.writeSync(1, ''); process.stdout.write(builtFile(ROOT, a[0], a[1])); }
  catch (e) { console.error('built_file: ' + String(e.stderr || e.message).trim()); process.exit(1); }
}
