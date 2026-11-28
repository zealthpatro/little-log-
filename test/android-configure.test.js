/* The tracked Android shell and the script that copies it into android/ (plan 6, Task 2).
 *
 *   node test/android-configure.test.js
 *
 * Part A builds a temp root holding a fake Capacitor scaffold (carrying the real scaffold markers) and runs
 * the real configure() on it: byte-equal copy, a second run that writes nothing, nothing deleted, the
 * Firebase file copied from the keys folder, and every refusal naming the path it refused.
 * Part B reads the tracked sources themselves: headers, pins, the manifest, and the backup posture.
 * The backup check (allowBackup false; every domain excluded, under cloud-backup AND device-transfer) is a
 * function, so it is also run on flipped temp copies and must go red on each (founder A-14, 27 Nov 2026).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

const REPO = path.join(__dirname, '..');
const SRC = path.join(REPO, 'native-android');
const HEADER = 'Copied into android/ by tools/cap_android_configure.js from native-android/. Edit it there.';
const OWNED = ['build.gradle', 'variables.gradle', 'app/build.gradle', 'app/src/main/AndroidManifest.xml', 'app/src/main/java/com/littlecubby/app/MainActivity.java'];
const rd = (p) => fs.readFileSync(p, 'utf8');
const walk = (d, base) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  return e.isDirectory() ? walk(p, base || d) : [path.relative(base || d, p)];
});
const TMPS = [];
const tmp = (tag) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-andcfg-' + tag + '-')); TMPS.push(d); return d; };
const put = (root, rel, text) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const cp = (from, to) => { fs.mkdirSync(to, { recursive: true }); fs.cpSync(from, to, { recursive: true }); };

/* ---------------- the backup posture, as a function so it can be run on flipped copies ---------------- */
const DOMAINS = ['root', 'file', 'database', 'sharedpref', 'external', 'device_root', 'device_file', 'device_database', 'device_sharedpref'];
const noComments = (t) => t.replace(/<!--[\s\S]*?-->/g, '');
// Only a whole-tree exclude counts: path="." exactly, not a narrowed path, and not one inside a comment.
function excluded(block) { return DOMAINS.filter((d) => new RegExp('<exclude\\s+domain="' + d + '"\\s+path="\\."\\s*/>').test(noComments(block))); }
function backupProblems(srcDir) {
  const bad = [];
  const man = noComments(rd(path.join(srcDir, 'app/src/main/AndroidManifest.xml')));
  if (!/android:allowBackup="false"/.test(man)) bad.push('manifest: allowBackup is not "false"');
  if (!/android:fullBackupContent="@xml\/cubby_backup_rules"/.test(man)) bad.push('manifest: fullBackupContent not wired');
  if (!/android:dataExtractionRules="@xml\/cubby_data_extraction_rules"/.test(man)) bad.push('manifest: dataExtractionRules not wired');
  const xml = path.join(srcDir, 'app/src/main/res/xml');
  const full = noComments(rd(path.join(xml, 'cubby_backup_rules.xml')));
  for (const d of DOMAINS) if (!excluded(full).includes(d)) bad.push('cubby_backup_rules.xml: domain ' + d + ' not excluded');
  if (/<include\b/.test(full)) bad.push('cubby_backup_rules.xml: has an include');
  const ext = noComments(rd(path.join(xml, 'cubby_data_extraction_rules.xml')));
  for (const blk of ['cloud-backup', 'device-transfer']) {
    const m = new RegExp('<' + blk + '[^>]*>([\\s\\S]*?)</' + blk + '>').exec(ext);
    if (!m) { bad.push('cubby_data_extraction_rules.xml: no <' + blk + '> block'); continue; }
    for (const d of DOMAINS) if (!excluded(m[1]).includes(d)) bad.push('cubby_data_extraction_rules.xml: ' + blk + ' domain ' + d + ' not excluded');
    if (/<include\b/.test(m[1])) bad.push('cubby_data_extraction_rules.xml: ' + blk + ' has an include');
  }
  return bad;
}

/* ---------------- Part A: configure() on a fake scaffold ---------------- */
const SCAFFOLD = {
  'build.gradle': "buildscript {\n  dependencies {\n    classpath 'com.android.tools.build:gradle:8.13.0'\n  }\n}\n",
  'variables.gradle': "ext {\n    cordovaAndroidVersion = '14.0.1'\n}\n",
  'app/build.gradle': "apply plugin: 'com.android.application'\ntry {\n  def servicesJSON = file('google-services.json')\n  if (servicesJSON.text) { apply plugin: 'com.google.gms.google-services' }\n} catch(Exception e) {}\n",
  'app/src/main/AndroidManifest.xml': '<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application><provider android:name="androidx.core.content.FileProvider"/></application></manifest>\n',
  'app/src/main/java/com/littlecubby/app/MainActivity.java': 'package com.littlecubby.app;\n\nimport com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {}\n',
  'app/capacitor.build.gradle': "dependencies {\n    implementation project(':capacitor-firebase-authentication')\n    implementation project(':capacitor-firebase-messaging')\n    implementation project(':capacitor-app')\n    implementation project(':capacitor-browser')\n    implementation project(':capacitor-filesystem')\n    implementation project(':capacitor-haptics')\n    implementation project(':capacitor-share')\n}\n",
  'app/src/main/res/values/strings.xml': '<?xml version="1.0" encoding="utf-8"?>\n<resources><string name="app_name">Cubby</string><string name="title_activity_main">Cubby</string></resources>\n',
  'app/src/test/java/com/getcapacitor/myapp/ExampleUnitTest.java': '// scaffold example\n',
};
const sha = (t) => require('crypto').createHash('sha256').update(t).digest('hex');
const FAKE_SHA = Object.fromEntries(OWNED.map((r) => [r, sha(SCAFFOLD[r])]));
function makeRoot(tag, mut) {
  const root = tmp(tag);
  const files = Object.assign({}, SCAFFOLD, mut && mut.files);
  for (const [rel, text] of Object.entries(files)) put(path.join(root, 'android'), rel, text);
  const keys = path.join(root, 'keys');
  if (!(mut && mut.noKeys)) put(keys, 'google-services.json', '{}');
  fs.mkdirSync(keys, { recursive: true });
  return { root, keys };
}
function main() {
let configure = null, loadErr = null;
try { configure = require('../tools/cap_android_configure.js').configure; } catch (e) { loadErr = e; }
ok('tools/cap_android_configure.js loads and exports configure()', typeof configure === 'function', loadErr && loadErr.message);

function refuses(name, mut, mustName, src) {
  const r = makeRoot('ref', mut);
  process.env.CUBBY_ANDROID_KEYS = r.keys;
  let msg = null;
  try { configure({ src: src || REPO, root: r.root, scaffoldSha256: FAKE_SHA }); } catch (e) { msg = e.message; }
  ok(name + ': refused, and the message names ' + mustName, msg !== null && msg.includes(mustName), msg);
  return r;
}

if (configure) {
  console.log('\nA. configure() on a fake scaffold');
  const r = makeRoot('main');
  process.env.CUBBY_ANDROID_KEYS = r.keys;
  const before = walk(path.join(r.root, 'android'));
  const stringsBefore = rd(path.join(r.root, 'android/app/src/main/res/values/strings.xml'));
  let first = null, err = null;
  try { first = configure({ src: REPO, root: r.root, scaffoldSha256: FAKE_SHA }); } catch (e) { err = e; }
  ok('the first run succeeds', first !== null, err && err.message);
  if (first) {
    const srcFiles = walk(SRC);
    const unequal = srcFiles.filter((rel) => !fs.existsSync(path.join(r.root, 'android', rel)) || rd(path.join(SRC, rel)) !== rd(path.join(r.root, 'android', rel)));
    ok('every file under native-android/ lands byte-equal at android/<same path>', srcFiles.length > 0 && unequal.length === 0, unequal);
    ok("Capacitor's strings.xml is untouched (the manifest needs app_name and title_activity_main)", rd(path.join(r.root, 'android/app/src/main/res/values/strings.xml')) === stringsBefore);
    const second = configure({ src: REPO, root: r.root, scaffoldSha256: FAKE_SHA });
    ok('a second run writes nothing', second.wrote.length === 0, second.wrote);
    const after = walk(path.join(r.root, 'android'));
    const missing = before.filter((f) => !after.includes(f));
    ok('no file that existed before is gone afterwards (ExampleUnitTest.java stays)', missing.length === 0 && after.includes('app/src/test/java/com/getcapacitor/myapp/ExampleUnitTest.java'), missing);
    ok('google-services.json is copied in from the keys folder', rd(path.join(r.keys, 'google-services.json')) === rd(path.join(r.root, 'android/app/google-services.json')));
  }

  console.log('\nA2. refusals (each in a fresh root; each message names the path)');
  refuses('no google-services.json in the keys folder', { noKeys: true }, 'google-services.json');
  refuses("a scaffold build.gradle on another AGP (Capacitor's template moved)", { files: { 'build.gradle': SCAFFOLD['build.gradle'].replace('8.13.0', '8.14.0') } }, 'build.gradle');
  refuses("another AGP: the message says the template moved", { files: { 'build.gradle': SCAFFOLD['build.gradle'].replace('8.13.0', '8.14.0') } }, "Capacitor's template moved");
  refuses('a hand-edited app/build.gradle (neither scaffold nor ours)', { files: { 'app/build.gradle': "apply plugin: 'com.android.application'\n// hand edit\n" } }, 'app/build.gradle');
  refuses('the scaffold app/build.gradle plus ONE added dependency (marker kept, hand edit elsewhere)', { files: { 'app/build.gradle': SCAFFOLD['app/build.gradle'] + "dependencies { implementation 'x:y:1' }\n" } }, 'app/build.gradle');
  refuses('a scaffold manifest with one attribute added', { files: { 'app/src/main/AndroidManifest.xml': SCAFFOLD['app/src/main/AndroidManifest.xml'].replace('<application>', '<application android:allowBackup="true">') } }, 'AndroidManifest.xml');
  const gsPlant = tmp('gsplant');
  cp(SRC, path.join(gsPlant, 'native-android'));
  put(gsPlant, 'native-android/app/google-services.json', '{}\n');
  refuses('a google-services.json under native-android/ (tracked Firebase config)', {}, 'google-services.json', gsPlant);
  refuses('a capacitor.build.gradle still naming :capacitor-push-notifications', { files: { 'app/capacitor.build.gradle': SCAFFOLD['app/capacitor.build.gradle'].replace('}\n', "    implementation project(':capacitor-push-notifications')\n}\n") } }, 'capacitor.build.gradle');
  refuses('a capacitor.build.gradle missing a plugin the shell needs', { files: { 'app/capacitor.build.gradle': SCAFFOLD['app/capacitor.build.gradle'].replace("    implementation project(':capacitor-haptics')\n", '') } }, 'capacitor-haptics');
  // The companion plant: the same matcher must FIND a native-android that would clobber Capacitor's strings.xml.
  const planted = tmp('planted');
  cp(SRC, path.join(planted, 'native-android'));
  put(planted, 'native-android/app/src/main/res/values/strings.xml', '<resources/>\n');
  refuses("a native-android/ with its own res/values/strings.xml (companion plant)", {}, 'strings.xml', planted);
  // And a source tree that is clean must NOT be refused for it (the matcher finds only the plant).
  const clean = makeRoot('clean');
  process.env.CUBBY_ANDROID_KEYS = clean.keys;
  let cleanErr = null; try { configure({ src: REPO, root: clean.root, scaffoldSha256: FAKE_SHA }); } catch (e) { cleanErr = e.message; }
  ok('the clean tracked tree is not refused', cleanErr === null, cleanErr);
}

/* ---------------- Part B: the tracked sources ---------------- */
console.log('\nB. the tracked sources');
const exists = (rel) => fs.existsSync(path.join(SRC, rel));
const FILES = OWNED.concat(['app/src/main/res/xml/cubby_backup_rules.xml', 'app/src/main/res/xml/cubby_data_extraction_rules.xml']);
const missingFiles = FILES.filter((f) => !exists(f));
ok('every file the plan names exists under native-android/', missingFiles.length === 0, missingFiles);
if (missingFiles.length === 0) {
  for (const rel of OWNED) {
    const lines = rd(path.join(SRC, rel)).split('\n');
    const at = /^<\?xml/.test(lines[0]) ? 1 : 0;
    ok(rel + ' carries the header on line ' + (at + 1), lines[at].includes(HEADER), lines[at]);
  }
  const real256 = require('../tools/cap_android_configure.js').SCAFFOLD_SHA256;
  ok('a whole-file sha256 is pinned for each OWNED file', OWNED.every((r) => /^[0-9a-f]{64}$/.test(real256[r] || '')), real256);
  const gs = walk(SRC).filter((f) => path.basename(f) === 'google-services.json');
  ok('no google-services.json is tracked under native-android/', gs.length === 0, gs);
  const gi = rd(path.join(REPO, '.gitignore')).split('\n');
  const noIgnore = ['*.jks', '*.keystore', 'keystore.properties', 'google-services.json'].filter((x) => !gi.includes(x));
  ok('.gitignore names the signing and Firebase files', noIgnore.length === 0, noIgnore);
  const vars = rd(path.join(SRC, 'variables.gradle'));
  const want = { minSdkVersion: '24', compileSdkVersion: '36', targetSdkVersion: '36', androidxActivityVersion: "'1.11.0'", androidxAppCompatVersion: "'1.7.1'", androidxCoordinatorLayoutVersion: "'1.3.0'", androidxCoreVersion: "'1.17.0'", androidxFragmentVersion: "'1.8.9'", coreSplashScreenVersion: "'1.2.0'", androidxWebkitVersion: "'1.14.0'", junitVersion: "'4.13.2'", androidxJunitVersion: "'1.3.0'", androidxEspressoCoreVersion: "'3.7.0'", cordovaAndroidVersion: "'14.0.1'",
    kotlinVersion: "'2.2.20'", glanceVersion: "'1.1.1'", workVersion: "'2.10.0'", coroutinesVersion: "'1.9.0'", robolectricVersion: "'4.14.1'", androidxTestCoreVersion: "'1.6.1'", firebaseMessagingVersion: "'25.0.1'", rgcfaIncludeGoogle: 'true', rgcfaIncludeFacebook: 'false' };
  const wrong = Object.entries(want).filter(([k, v]) => !new RegExp('\\b' + k + '\\s*=\\s*' + v.replace(/[.']/g, (c) => '\\' + c) + '(?![\\w.])').test(vars)).map(([k]) => k);
  ok('variables.gradle holds the scaffold values and the new pins (rgcfaIncludeGoogle true, Facebook false)', wrong.length === 0, wrong);

  const root = rd(path.join(SRC, 'build.gradle'));
  ok('root build.gradle: AGP 8.13.0, google-services 4.4.4, the Kotlin and Compose compiler plugins', /gradle:8\.13\.0'/.test(root) && /google-services:4\.4\.4'/.test(root) && /kotlin-gradle-plugin:\$kotlinVersion/.test(root) && /compose-compiler-gradle-plugin:\$kotlinVersion/.test(root));

  const app = rd(path.join(SRC, 'app/build.gradle'));
  ok('app/build.gradle applies Android, Kotlin and the Compose plugin', /'com\.android\.application'/.test(app) && /'org\.jetbrains\.kotlin\.android'/.test(app) && /'org\.jetbrains\.kotlin\.plugin\.compose'/.test(app));
  ok('app/build.gradle applies google-services unconditionally (no try, no servicesJSON.text) and last', !/\btry\b/.test(app) && !/servicesJSON/.test(app) && /apply plugin: 'com\.google\.gms\.google-services'\s*$/.test(app.trim()));
  ok('versionCode and versionName come from cubbyVersionCode and cubbyVersionName, with debug defaults', /cubbyVersionCode/.test(app) && /cubbyVersionName/.test(app) && /0\.0\.0-dev/.test(app));
  ok('release packaging is refused without the version properties or keystore.properties', /bundleRelease/.test(app) && /assembleRelease/.test(app) && /GradleException/.test(app) && /keystore\.properties/.test(app));
  ok('signing reads ~/.android-keys, never a path in the repo, and the config is assigned only when the file exists', /user\.home/.test(app) && /\.android-keys/.test(app) && /signingConfig signingConfigs\.release/.test(app) && /keystoreFile\.exists\(\)/.test(app.replace(/cubbyKeystoreFile/g, 'keystoreFile')));
  ok('the keys folder honours CUBBY_ANDROID_KEYS, as configure does', /System\.getenv\("CUBBY_ANDROID_KEYS"\)/.test(app));
  ok('a keystore.properties missing any of the four keys throws, naming key names only', ['storeFile', 'storePassword', 'keyAlias', 'keyPassword'].every((k) => app.includes('"' + k + '"')) && /GradleException\("keystore\.properties is missing " \+ cubbyMissingKeys\.join/.test(app));
  ok('app/build.gradle never prints the signing properties', !/(println|logger\.\w+|print)\s*\(?[^\n]*(storePassword|keyPassword|keystoreProps)/.test(app));
  ok('Compose, Kotlin 21 target and unit-test resources are on', /compose\s+true/.test(app) && /JVM_21|jvmTarget\s*=?\s*'?21/.test(app) && /includeAndroidResources\s*=?\s*true/.test(app));
  const deps = ['glance-appwidget', 'work-runtime-ktx', 'kotlinx-coroutines-android', 'firebase-messaging', 'robolectric', 'androidx.test:core', 'glance-appwidget-testing', 'work-testing', 'kotlinx-coroutines-test'];
  const noDep = deps.filter((d) => !app.includes(d));
  ok('app/build.gradle carries the widget, worker, Firebase and test dependencies', noDep.length === 0, noDep);

  const man = rd(path.join(SRC, 'app/src/main/AndroidManifest.xml'));
  ok('manifest declares xmlns:tools', /xmlns:tools="http:\/\/schemas\.android\.com\/tools"/.test(man));
  ok('manifest: an autoVerify VIEW filter, https, little-cubby.com, /app/ prefix and /__/auth/action',
    /<intent-filter android:autoVerify="true">/.test(man) && /android\.intent\.action\.VIEW/.test(man) && /category\.DEFAULT/.test(man) && /category\.BROWSABLE/.test(man) && /android:scheme="https"/.test(man) && /android:host="little-cubby\.com"/.test(man) && /android:pathPrefix="\/app\/"/.test(man) && /android:path="\/__\/auth\/action"/.test(man));
  ok('MainActivity stays Java', /public class MainActivity extends BridgeActivity/.test(rd(path.join(SRC, 'app/src/main/java/com/littlecubby/app/MainActivity.java'))));
  const leak = walk(SRC).filter((f) => /^\/Users\//m.test(rd(path.join(SRC, f))) || /\/Users\/[a-z0-9]+\//i.test(rd(path.join(SRC, f))));
  ok('no tracked source names a home folder', leak.length === 0, leak);

  console.log('\nB2. backup posture (A-14: nothing leaves the phone by backup or transfer)');
  const real = backupProblems(SRC);
  ok('the tracked shell: allowBackup false, every domain excluded, both rule files, both paths', real.length === 0, real);
  const flips = {
    'allowBackup flipped to true': (d) => { const p = path.join(d, 'app/src/main/AndroidManifest.xml'); fs.writeFileSync(p, rd(p).replace('android:allowBackup="false"', 'android:allowBackup="true"')); },
    'backup rules stop excluding sharedpref': (d) => { const p = path.join(d, 'app/src/main/res/xml/cubby_backup_rules.xml'); fs.writeFileSync(p, rd(p).replace(/\s*<exclude domain="sharedpref"[^>]*>/, '')); },
    'extraction rules stop excluding external under device-transfer': (d) => { const p = path.join(d, 'app/src/main/res/xml/cubby_data_extraction_rules.xml'); const s = rd(p); const i = s.indexOf('<device-transfer'); fs.writeFileSync(p, s.slice(0, i) + s.slice(i).replace(/\s*<exclude domain="external"[^>]*>/, '')); },
    'a sharedpref exclude narrowed to path="cubby_widget.xml"': (d) => { const p = path.join(d, 'app/src/main/res/xml/cubby_backup_rules.xml'); fs.writeFileSync(p, rd(p).replace('domain="sharedpref" path="."', 'domain="sharedpref" path="cubby_widget.xml"')); },
    'a database exclude commented out': (d) => { const p = path.join(d, 'app/src/main/res/xml/cubby_data_extraction_rules.xml'); fs.writeFileSync(p, rd(p).replace(/<exclude domain="database" path="\." \/>/, (m) => '<!-- ' + m + ' -->')); },
    'device_sharedpref dropped from the extraction rules': (d) => { const p = path.join(d, 'app/src/main/res/xml/cubby_data_extraction_rules.xml'); fs.writeFileSync(p, rd(p).replace(/\s*<exclude domain="device_sharedpref"[^>]*>/, '')); },
    'extraction rules lose the cloud-backup block': (d) => { const p = path.join(d, 'app/src/main/res/xml/cubby_data_extraction_rules.xml'); fs.writeFileSync(p, rd(p).replace(/<cloud-backup[\s\S]*?<\/cloud-backup>/, '')); },
  };
  for (const [name, flip] of Object.entries(flips)) {
    const d = tmp('flip'); cp(SRC, d); flip(d);
    const bad = backupProblems(d);
    ok('flipped copy (' + name + ') goes red', bad.length > 0, bad);
  }
}

}
try { main(); } finally {
  for (const d of TMPS) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* a leftover temp dir is not a verdict */ } }
}
console.log('\nANDROID-CONFIGURE: ' + (fail ? 'FAIL' : 'PASS') + ' (' + pass + ' ok, ' + fail + ' failed)');
process.exit(fail ? 1 : 0);
