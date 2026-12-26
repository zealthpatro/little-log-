#!/usr/bin/env node
/* Copies the tracked Android shell (native-android/) into the generated android/ folder.
 *
 *   node tools/cap_android_configure.js [--root <dir>]
 *
 * android/ is gitignored and made by `npx cap add android`; this script is how this repo rebuilds the
 * parts of it that are ours. Run `npx --no-install cap sync android` first.
 *
 * - native-android/<rel> lands at android/<rel>, written only when the bytes differ. Nothing is deleted.
 * - Five files are OWNED (below). They are replaced only when they are still Capacitor's scaffold (whole-file sha256) or already ours (the header). Anything else is a hand edit, and is refused.
 * - Capacitor's own files are never overwritten: a native-android/ copy of one is refused.
 * - The bear: the launcher icons, the launch pictures and the two pictures the shell draws are made from the
 *   brand master by tools/gen_brand_icons.py and tools/gen_splash.py on every run, so a logo change is picked
 *   up here and no copy of the art is tracked. Capacitor's stock blue logo (native-android/app/stock-art.sha256)
 *   must all be gone afterwards; app/build.gradle checks the same list again on every build.
 * - google-services.json is copied from ${CUBBY_ANDROID_KEYS:-~/.android-keys}, never from the repo.
 * - Every check runs before the first write, so a refusal leaves android/ as it was.
 * Plan: docs/superpowers/plans/2026-11-17-widgets-6-android.md, Task 2.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HEADER = 'Copied into android/ by tools/cap_android_configure.js from native-android/. Edit it there.';
/* What `npx cap add android` writes for each OWNED file, by sha256 of the WHOLE file, for @capacitor/android 8.4.2
   (taken from a fresh `cap add android` in a scratch dir, 28 Nov 2026). A scaffold is only a scaffold when every
   byte matches: a file that keeps one marker line and carries a hand edit elsewhere is refused, not overwritten.
   A new Capacitor release changes these, and the refusal then says the template moved. */
const SCAFFOLD_SHA256 = {
  'build.gradle': '46ade7db7afeb8049ccea59fce83095dca736ceb8c9acd79cc944e988c3357d9',
  'variables.gradle': '83d502c9ed8fcf1dd4791482067abeedbebae49fafe9cd14a8a1f5891deb0d88',
  'app/build.gradle': '1ab31fa834dae9ad53ae023433357eb32b1e393ec30a802820768c0e84e4ea5a',
  'app/src/main/AndroidManifest.xml': 'b642d0f51d088301d0107c9b94c85994fbc612e0a7b6a9cb1754113ae1be90cd',
  'app/src/main/java/com/littlecubby/app/MainActivity.java': '2959131db1ca221c821d2106fe58bde3079fbe28a41cc387936c6eb37aaed8fe',
};
const OWNED = Object.keys(SCAFFOLD_SHA256);
const sha256 = (buf) => require('crypto').createHash('sha256').update(buf).digest('hex');
// Capacitor's own files: a native-android/ copy of any of these would silently replace them.
const PROTECTED = ['app/src/main/res/values/strings.xml', 'app/src/main/res/values/styles.xml', 'app/src/main/res/values/ic_launcher_background.xml',
  'app/src/main/res/xml/config.xml', 'app/src/main/res/xml/file_paths.xml', 'app/capacitor.build.gradle', 'capacitor.settings.gradle', 'settings.gradle', 'gradle.properties'];
const WANT_PLUGINS = ['capacitor-firebase-authentication', 'capacitor-firebase-messaging', 'capacitor-browser', 'capacitor-share', 'capacitor-filesystem', 'capacitor-haptics'];
const SYNC_HINT = 'run npx --no-install cap sync android first';

function walk(dir, base) {
  base = base || dir;
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p, base) : [path.relative(base, p).split(path.sep).join('/')];
  });
}
const same = (a, b) => fs.existsSync(b) && Buffer.compare(fs.readFileSync(a), fs.readFileSync(b)) === 0;

const RES = 'app/src/main/res/';
/* The first Python that has the brand libraries: PYTHON when set, then python3, then the Mac's own. */
function findPython() {
  const all = process.env.PYTHON ? [process.env.PYTHON] : ['python3', '/usr/bin/python3'];
  const py = all.find((p) => spawnSync(p, ['-c', 'import PIL, numpy'], { stdio: 'ignore' }).status === 0);
  if (!py) throw new Error('the bear could not be drawn: no Pillow and numpy in ' + all.join(' or ') + '. Set PYTHON to a Python that has tools/requirements-brand.txt.');
  return py;
}
/* The launch screen's picture: app/splash-face.webp on a clear square, 150 parts wide out of 288. Android fits the
   square to 288dp and shows the 192dp circle in its middle, so the face is 150dp wide and whole. It has to be one
   picture: Android 12 and newer ignore sizes given in dp inside a drawable, and cut the ears off. */
const LAUNCH_PY = `import sys
from PIL import Image
face = Image.open(sys.argv[1]).convert('RGBA')
side = round(face.width * 288 / 150)
out = Image.new('RGBA', (side, side), (0, 0, 0, 0))
out.paste(face, ((side - face.width) // 2, (side - face.height) // 2))
out.save(sys.argv[2], 'WEBP', lossless=True, exact=False)
`;
/* The bear for android/, as [{ rel, data }]. */
function brandArt(src) {
  const python = findPython();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-android-art-'));
  try {
    const launch = path.join(tmp, 'cubby_launch.webp');
    for (const args of [['tools/gen_brand_icons.py', '--native-out', tmp, '--no-web'], ['tools/gen_splash.py', '--out', tmp], ['-c', LAUNCH_PY, 'app/splash-face.webp', launch]]) {
      const r = spawnSync(python, args, { cwd: src, encoding: 'utf8', maxBuffer: 1 << 26 });
      if (r.status !== 0) {
        throw new Error('the bear could not be drawn: ' + (args[0] === '-c' ? 'the launch picture' : args[0]) + ' failed.\n' + String(r.stderr || r.error || '').trim().split('\n').slice(-3).join('\n'));
      }
    }
    const out = walk(path.join(tmp, 'android')).map((rel) => ({ rel, data: fs.readFileSync(path.join(tmp, 'android', rel)) }));
    const xml = (body) => Buffer.from('<?xml version="1.0" encoding="utf-8"?>\n<!-- Written by tools/cap_android_configure.js over a stock Capacitor drawing. -->\n' + body + '\n');
    const NS = 'xmlns:android="http://schemas.android.com/apk/res/android"';
    return out.concat([
      { rel: RES + 'drawable-v24/ic_launcher_foreground.xml', data: xml('<bitmap ' + NS + ' android:src="@mipmap/ic_launcher_foreground" />') },
      { rel: RES + 'drawable/ic_launcher_background.xml', data: xml('<shape ' + NS + '><solid android:color="@color/ic_launcher_background" /></shape>') },
      { rel: RES + 'drawable-nodpi/cubby_launch.webp', data: fs.readFileSync(launch) },
      { rel: RES + 'drawable-nodpi/cubby_logo.png', data: fs.readFileSync(path.join(src, 'cap-web/logo.png')) },
    ]);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
/* Which files under android/ are still Capacitor's stock icon or splash. */
function stockArtLeft(src, dst) {
  const stock = new Set(fs.readFileSync(path.join(src, 'native-android/app/stock-art.sha256'), 'utf8').split('\n').filter((l) => /^[0-9a-f]{64}  /.test(l)).map((l) => l.slice(0, 64)));
  if (!stock.size) throw new Error('native-android/app/stock-art.sha256 lists nothing, so it can find nothing');
  const res = path.join(dst, RES);
  return fs.existsSync(res) ? walk(res).filter((rel) => stock.has(sha256(fs.readFileSync(path.join(res, rel))))).map((rel) => RES + rel) : [];
}

function configure(opts) {
  const src = path.join(opts.src, 'native-android');
  const dst = path.join(opts.root, 'android');
  if (!fs.existsSync(src)) throw new Error('native-android/ not found at ' + src);
  if (!fs.existsSync(dst)) throw new Error('android/ not found at ' + dst + ': run npx --no-install cap add android first');

  // 1. The Firebase file comes from the keys folder, not the repo.
  const keysDir = process.env.CUBBY_ANDROID_KEYS || path.join(os.homedir(), '.android-keys');
  const gsrc = path.join(keysDir, 'google-services.json');
  if (!fs.existsSync(gsrc)) {
    throw new Error('google-services.json not found at ' + gsrc + '. Download it from Firebase console > Project settings > Your apps > Android (com.littlecubby.app) and save it there.');
  }

  // 2. The plugin set must be the one this shell was written for.
  const cap = path.join(dst, 'app/capacitor.build.gradle');
  if (!fs.existsSync(cap)) throw new Error(cap + ' not found: ' + SYNC_HINT);
  const capText = fs.readFileSync(cap, 'utf8');
  const lacking = WANT_PLUGINS.filter((p) => !capText.includes("':" + p + "'"));
  if (lacking.length) throw new Error(cap + ' does not name :' + lacking.join(', :') + ': ' + SYNC_HINT);
  if (capText.includes("':capacitor-push-notifications'")) throw new Error(cap + " still names :capacitor-push-notifications (the old shell): " + SYNC_HINT);

  // 3. Owned files must still be exactly the scaffold, or already ours.
  const scaffold = opts.scaffoldSha256 || SCAFFOLD_SHA256;
  for (const rel of OWNED) {
    const target = path.join(dst, rel);
    if (!fs.existsSync(target)) throw new Error(target + ' is missing: run npx --no-install cap add android first');
    const buf = fs.readFileSync(target);
    const text = buf.toString('utf8');
    if (text.includes(HEADER)) continue;
    if (sha256(buf) === scaffold[rel]) continue;
    if (rel === 'build.gradle' && /com\.android\.tools\.build:gradle:(?!8\.13\.0')/.test(text)) {
      throw new Error("Capacitor's template moved: " + target + ' names a different Android Gradle Plugin than 8.13.0. Re-pin native-android/build.gradle and the hashes here, then retry.');
    }
    throw new Error(target + ' is neither the pristine Capacitor scaffold (whole-file match) nor a copy of native-android/ (a hand edit?). Move your change into native-android/' + rel + ' and restore the scaffold.');
  }

  // 4. Our sources must not shadow Capacitor's files.
  const files = walk(src);
  for (const rel of files) {
    if (path.basename(rel) === 'google-services.json') throw new Error('native-android/' + rel + ' is a Firebase config: it lives in ' + keysDir + ' and is never tracked. Remove it from native-android/.');
  }
  for (const rel of files) {
    if (PROTECTED.includes(rel)) throw new Error('native-android/' + rel + " would replace Capacitor's own " + rel + ' (' + path.join(dst, rel) + '). Name it differently.');
  }

  // 5. Draw the bear (nothing is written yet, so a machine that cannot draw it changes nothing).
  const art = (opts.art || brandArt)(opts.src);

  // 6. Write.
  const wrote = [];
  for (const { rel, data } of art) {
    const to = path.join(dst, rel);
    if (fs.existsSync(to) && Buffer.compare(data, fs.readFileSync(to)) === 0) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, data);
    wrote.push(rel);
  }
  for (const rel of files) {
    const from = path.join(src, rel), to = path.join(dst, rel);
    if (same(from, to)) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    wrote.push(rel);
  }
  const gdst = path.join(dst, 'app/google-services.json');
  if (!same(gsrc, gdst)) { fs.copyFileSync(gsrc, gdst); wrote.push('app/google-services.json'); }
  const stock = stockArtLeft(opts.src, dst);
  if (stock.length) throw new Error("still Capacitor's stock icon or splash after drawing ours: " + stock.join(', '));
  return { wrote };
}

module.exports = { configure, stockArtLeft, findPython, OWNED, HEADER, SCAFFOLD_SHA256 };

if (require.main === module) {
  const i = process.argv.indexOf('--root');
  const root = i > 0 ? path.resolve(process.argv[i + 1]) : path.join(__dirname, '..');
  try {
    const r = configure({ src: path.join(__dirname, '..'), root });
    console.log(r.wrote.length ? 'android/: wrote ' + r.wrote.length + ' file(s)\n  ' + r.wrote.join('\n  ') : 'android/: already up to date');
  } catch (e) {
    console.error('cap_android_configure: ' + e.message);
    process.exit(1);
  }
}
