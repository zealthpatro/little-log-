#!/usr/bin/env node
/* Copies the tracked Android shell (native-android/) into the generated android/ folder.
 *
 *   node tools/cap_android_configure.js [--root <dir>]
 *
 * android/ is gitignored and made by `npx cap add android`; this script is how this repo rebuilds the
 * parts of it that are ours. Run `npx --no-install cap sync android` first.
 *
 * - native-android/<rel> lands at android/<rel>, written only when the bytes differ. Nothing is deleted.
 * - Five files are OWNED (below). They are replaced only when they are still Capacitor's scaffold (every
 *   marker present) or already ours (the header). Anything else is a hand edit, and is refused.
 * - Capacitor's own files are never overwritten: a native-android/ copy of one is refused.
 * - google-services.json is copied from ${CUBBY_ANDROID_KEYS:-~/.android-keys}, never from the repo.
 * - Every check runs before the first write, so a refusal leaves android/ as it was.
 * Plan: docs/superpowers/plans/2026-11-17-widgets-6-android.md, Task 2.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const HEADER = 'Copied into android/ by tools/cap_android_configure.js from native-android/. Edit it there.';
const SCAFFOLD_MARKERS = {
  'build.gradle': "classpath 'com.android.tools.build:gradle:8.13.0'",
  'variables.gradle': "cordovaAndroidVersion = '14.0.1'",
  'app/build.gradle': 'if (servicesJSON.text)',
  'app/src/main/AndroidManifest.xml': 'androidx.core.content.FileProvider',
  'app/src/main/java/com/littlecubby/app/MainActivity.java': 'public class MainActivity extends BridgeActivity {}',
};
const OWNED = Object.keys(SCAFFOLD_MARKERS);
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

  // 3. Owned files must still be the scaffold or already ours.
  for (const rel of OWNED) {
    const target = path.join(dst, rel);
    if (!fs.existsSync(target)) throw new Error(target + ' is missing: run npx --no-install cap add android first');
    const text = fs.readFileSync(target, 'utf8');
    if (text.includes(HEADER)) continue;
    if (text.includes(SCAFFOLD_MARKERS[rel])) continue;
    if (rel === 'build.gradle' && /com\.android\.tools\.build:gradle:/.test(text)) {
      throw new Error("Capacitor's template moved: " + target + ' names a different Android Gradle Plugin than 8.13.0. Re-pin native-android/build.gradle and the marker here, then retry.');
    }
    throw new Error(target + ' is neither the Capacitor scaffold nor a copy of native-android/ (a hand edit?). Move your change into native-android/' + rel + ' and restore the scaffold.');
  }

  // 4. Our sources must not shadow Capacitor's files.
  const files = walk(src);
  for (const rel of files) {
    if (PROTECTED.includes(rel)) throw new Error('native-android/' + rel + " would replace Capacitor's own " + rel + ' (' + path.join(dst, rel) + '). Name it differently.');
  }

  // 5. Write.
  const wrote = [];
  for (const rel of files) {
    const from = path.join(src, rel), to = path.join(dst, rel);
    if (same(from, to)) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    wrote.push(rel);
  }
  const gdst = path.join(dst, 'app/google-services.json');
  if (!same(gsrc, gdst)) { fs.copyFileSync(gsrc, gdst); wrote.push('app/google-services.json'); }
  return { wrote };
}

module.exports = { configure, OWNED, HEADER };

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
