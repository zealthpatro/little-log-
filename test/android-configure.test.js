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
// A stand-in for the drawn bear, so these runs need no Python. Part C draws the real one.
const FAKE_ART = () => [{ rel: 'app/src/main/res/mipmap-hdpi/ic_launcher.png', data: Buffer.from('the bear') }];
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
  try { configure({ src: src || REPO, root: r.root, scaffoldSha256: FAKE_SHA, art: FAKE_ART }); } catch (e) { msg = e.message; }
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
  try { first = configure({ src: REPO, root: r.root, scaffoldSha256: FAKE_SHA, art: FAKE_ART }); } catch (e) { err = e; }
  ok('the first run succeeds', first !== null, err && err.message);
  if (first) {
    const srcFiles = walk(SRC);
    const unequal = srcFiles.filter((rel) => !fs.existsSync(path.join(r.root, 'android', rel)) || rd(path.join(SRC, rel)) !== rd(path.join(r.root, 'android', rel)));
    ok('every file under native-android/ lands byte-equal at android/<same path>', srcFiles.length > 0 && unequal.length === 0, unequal);
    ok("Capacitor's strings.xml is untouched (the manifest needs app_name and title_activity_main)", rd(path.join(r.root, 'android/app/src/main/res/values/strings.xml')) === stringsBefore);
    const second = configure({ src: REPO, root: r.root, scaffoldSha256: FAKE_SHA, art: FAKE_ART });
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
  let cleanErr = null; try { configure({ src: REPO, root: clean.root, scaffoldSha256: FAKE_SHA, art: FAKE_ART }); } catch (e) { cleanErr = e.message; }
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
  ok('and unless every Android source is in the commit it names: neither "+edited" nor "unknown" is a plain commit', /^        if \(!\(cubbyBuiltFrom ==~ \/\[0-9a-f\]\{8,40\}\/\)\) missing << /m.test(app));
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
  // Android's builder refuses "--" inside an XML comment, and only a full build used to say so (24 Dec 2026).
  const badComment = (t) => [...t.matchAll(/<!--([\s\S]*?)-->/g)].some((m) => /--|-$/.test(m[1])) || /<!--/.test(noComments(t));
  const badXml = walk(SRC).filter((f) => /\.xml$/.test(f) && badComment(rd(path.join(SRC, f))));
  ok('no XML comment holds "--", which stops the build', badXml.length === 0, badXml);
  ok('and the same check finds one', badComment('<a><!-- the page\'s --bg --></a>') && !badComment('<a><!-- fine - really --></a>'));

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

console.log('\nC. the bear, never Capacitor\'s blue logo (24 Dec 2026: a test build opened on it)');
partC();

console.log('\nD. the screen for a page that will not open, and the bars');
partD();
}

function partC() {
  const { stockArtLeft } = require('../tools/cap_android_configure.js');
  const LIST = rd(path.join(SRC, 'app/stock-art.sha256')).split('\n').filter((l) => /^[0-9a-f]{64}  \S/.test(l));
  const RES = 'app/src/main/res/';
  const names = LIST.map((l) => l.slice(66));
  ok('stock-art.sha256 lists every stock picture in the template: 11 splashes, 15 icons, 2 icon drawings', names.filter((n) => /splash\.png$/.test(n)).length === 11 && names.filter((n) => /^mipmap-/.test(n)).length === 15 && names.filter((n) => /^drawable.*ic_launcher/.test(n)).length === 2, names);

  // A stock file planted in a scratch tree: the same matcher must find it, and configure() must refuse to finish.
  const stock = Buffer.from('a stock drawing');
  const planted = tmp('stock');
  cp(SRC, path.join(planted, 'native-android'));
  fs.appendFileSync(path.join(planted, 'native-android/app/stock-art.sha256'), sha(stock) + '  drawable/splash.png\n');
  const r = makeRoot('stock', { files: { [RES + 'drawable/splash.png']: stock.toString() } });
  ok('a stock splash in android/ is found, and named', String(stockArtLeft(planted, path.join(r.root, 'android'))) === RES + 'drawable/splash.png');
  process.env.CUBBY_ANDROID_KEYS = r.keys;
  let msg = null;
  try { require('../tools/cap_android_configure.js').configure({ src: planted, root: r.root, scaffoldSha256: FAKE_SHA, art: FAKE_ART }); } catch (e) { msg = e.message; }
  ok('configure() fails when art it drew leaves a stock file behind, and names it', !!msg && msg.includes(RES + 'drawable/splash.png'), msg);
  fs.writeFileSync(path.join(r.root, 'android', RES + 'drawable/splash.png'), 'the bear');
  ok('and is quiet once that file is the bear', stockArtLeft(planted, path.join(r.root, 'android')).length === 0);

  const gradle = rd(path.join(SRC, 'app/build.gradle'));
  const guarded = (g) => /^preBuild\.dependsOn\("refuseStockArt"\)/m.test(g) && /^    def list = file\("stock-art\.sha256"\)/m.test(g) && /^            throw new GradleException\("Capacitor's stock icon/m.test(g);
  ok('every build runs refuseStockArt first (preBuild depends on it) against the same list, and it throws', guarded(gradle));
  // 24 December 2026: a build packed android/ as it was hours before, and a whole round of checks graded the old app under
  // the new commit's name. The rule runs inside Gradle; here only that every build meets it (seen red in a real build too).
  const fresh = (g) => /^preBuild\.dependsOn\("refuseStaleCopy"\)/m.test(g) && /outputs\.upToDateWhen \{ false \}/.test(g) && /^        if \(!stale\.isEmpty\(\)\) throw new GradleException\(/m.test(g);
  ok('every build runs refuseStaleCopy first: android/ must be native-android/, byte for byte', fresh(gradle));
  ok('and that line can fail: a build that does not depend on it', !fresh(gradle.replace('preBuild.dependsOn("refuseStaleCopy")', '')));
  ok('every build says which commit it was made from', /^        resValue "string", "cubby_built_from", cubbyBuiltFrom$/m.test(gradle) && /rev-parse/.test(gradle));
  ok('the same check goes red when that line, or the refusal, is commented out', !guarded(gradle.replace('preBuild.dependsOn("refuse', '// preBuild.dependsOn("refuse')) && !guarded(gradle.replace('throw new GradleException("Capacitor\'s stock', '// throw new GradleException("Capacitor\'s stock')));

  // The real drawing: every stock file has a drawn one in its place, and none of them is stock.
  const real = makeRoot('real', { files: Object.fromEntries(names.map((n) => [RES + n, 'stock ' + n])) });
  process.env.CUBBY_ANDROID_KEYS = real.keys;
  let err = null;
  try { require('../tools/cap_android_configure.js').configure({ src: REPO, root: real.root, scaffoldSha256: FAKE_SHA }); } catch (e) { err = e.message; }
  ok('the real bear is drawn (a Python with tools/requirements-brand.txt)', err === null, err);
  const had = process.env.PYTHON; let noPy = null; process.env.PYTHON = '/nowhere/python3';
  try { require('../tools/cap_android_configure.js').findPython(); } catch (e) { noPy = e.message; }
  if (had === undefined) delete process.env.PYTHON; else process.env.PYTHON = had;
  ok('with no Python that can draw, it says which it tried and what to set', !!noPy && noPy.includes('/nowhere/python3') && noPy.includes('Set PYTHON'), noPy);
  const kept = names.filter((n) => rd(path.join(real.root, 'android', RES + n)) === 'stock ' + n);
  ok('it replaces every file on the stock list', kept.length === 0, kept);
  const eq = (a, b) => fs.existsSync(a) && Buffer.compare(fs.readFileSync(a), fs.readFileSync(b)) === 0;
  // One picture, not a layer-list: Android 12 and newer ignore dp sizes inside a drawable and cut the ears off.
  const launch = path.join(real.root, 'android', RES + 'drawable-nodpi/cubby_launch.webp');
  const look = "import sys\nfrom PIL import Image\no=Image.open(sys.argv[1]).convert('RGBA');f=Image.open(sys.argv[2]).convert('RGBA');a=o.getchannel('A');x=(o.width-f.width)//2;y=(o.height-f.height)//2\nc=o.crop((x,y,x+f.width,y+f.height));n=sum(a.histogram()[1:]);m=sum(f.getchannel('A').histogram()[1:])\nprint(o.width==o.height, round(f.width/o.width*288), n==m, c.getchannel('A').tobytes()==f.getchannel('A').tobytes(), (((f.width/2)**2+(f.height/2)**2)**.5/o.width*288)<=100)";
  const seen = err === null ? require('child_process').spawnSync(require('../tools/cap_android_configure.js').findPython(), ['-c', look, launch, path.join(REPO, 'app/splash-face.webp')], { encoding: 'utf8' }) : { stdout: '' };
  ok("the launch screen's picture is the app's own opening face, whole, 150dp wide in the middle of a clear 288dp square", seen.stdout.trim() === 'True 150 True True True', seen.stdout.trim() || seen.stderr);
  ok('and the launch screen uses it', /windowSplashScreenAnimatedIcon">@drawable\/cubby_launch</.test(noComments(rd(path.join(SRC, 'app/src/main/res/values/cubby_shell.xml')))));
  ok("the logo on the can't-open screen is the iPhone page's", eq(path.join(real.root, 'android', RES + 'drawable-nodpi/cubby_logo.png'), path.join(REPO, 'cap-web/logo.png')));
}

function partD() {
  const { spawnSync } = require('child_process');
  const J = 'app/src/main/java/com/littlecubby/app/';
  const man = noComments(rd(path.join(SRC, 'app/src/main/AndroidManifest.xml')));
  ok('the app opens on the bear (CubbyLaunch), not on the scaffold theme', /android:theme="@style\/CubbyLaunch"/.test(man) && !/NoActionBarLaunch/.test(man));
  ok('it may watch for the signal coming back', /android\.permission\.ACCESS_NETWORK_STATE/.test(man));

  // The words are the iPhone's, one place each. cap-web/error.html is on the iPhone build's branch until it lands.
  const txt = Object.fromEntries([...rd(path.join(SRC, 'app/src/main/res/values/cubby_shell.xml')).matchAll(/<string name="(\w+)">([^<]*)</g)].map((m) => [m[1], m[2].replace(/\\'/g, "'")]));
  const WORDS = { cubby_cant_open_title: "Cubby can't open just now", cubby_cant_open_body: 'Check your connection, then try again.', cubby_cant_open_retry: 'Try again', cubby_cant_open_opening: 'Opening Cubby', cubby_cant_open_offline: "Your phone looks offline. When it's back online, we'll try again for you." };
  ok('the words are the ones agreed for iPhone', JSON.stringify(txt) === JSON.stringify(WORDS), txt);
  const page = path.join(REPO, 'cap-web/error.html');
  if (fs.existsSync(page)) ok("and they are in the iPhone's page today", Object.values(WORDS).every((w) => rd(page).includes(w)), Object.values(WORDS).filter((w) => !rd(page).includes(w)));

  const shell = rd(path.join(SRC, J + 'CubbyShell.java'));
  const css = rd(path.join(REPO, 'app/index.html'));
  const colour = (n) => (new RegExp('name="' + n + '">(#[0-9A-F]{6})<').exec(rd(path.join(SRC, 'app/src/main/res/values/cubby_shell.xml'))) || [])[1];
  const lay = noComments(rd(path.join(SRC, 'app/src/main/res/layout/cubby_cant_open.xml')));
  const btn = (/<Button[\s\S]*?\/>/.exec(lay) || [''])[0];
  ok('Try again is 360dp or the screen, whichever is less (match_parent ignores maxWidth)', /layout_width="wrap_content"/.test(btn) && /maxWidth="360dp"/.test(btn) && /minWidth="360dp"/.test(btn), btn);
  // Cubby's own worker hands a server's error page to the web view without a word to Android (no onReceivedHttpError), so
  // the end of every load is looked at too. Twice, SETTLE_MS apart: a page that is just being replaced is no failure.
  const client = noComments(rd(path.join(SRC, J + 'CubbyWebViewClient.java')));
  ok('a load that ends with nothing worth showing is a failed load, even when Android reported none', /onPageFinished\([^)]*String url\) \{\s*super\.onPageFinished\(view, url\);\s*shell\.finished\(url\);/.test(client) && /void finished\(String url\) \{\s*askPage\(answered -> \{\s*if \(answered && screen == null\) failed\(url\);/.test(noComments(shell)));
  ok('a release carries the web address in capacitor.config.json, not a test build\'s', /^        if \(!cubbyConfigIsOurs\(\)\) missing << /m.test(rd(path.join(SRC, 'app/build.gradle'))));
  ok("the bars use the app's own cream and night", css.includes('--bg-grad-1:' + colour('cubby_cream')) && css.includes("night?'" + colour('cubby_night') + "'"), [colour('cubby_cream'), colour('cubby_night')]);
  ok('the page still has what the shell asks it for (cubbyBootSplash, #cubbySplash, data-theme)', /window\.cubbyBootSplash\s*=/.test(css) && css.includes('id="cubbySplash"') && css.includes("setAttribute('data-theme'") && /window\.cubbyBootSplash/.test(shell));

  // The list of failures, run: this exact file, compiled.
  const d = tmp('javac');
  fs.writeFileSync(path.join(d, 'Main.java'), 'package com.littlecubby.app; public class Main { public static void main(String[] a) { for (int c = -16; c <= 0; c++) System.out.print(CubbyLoadFailure.showsScreen(c) ? "" + c + "," : ""); System.out.println(); for (int s : new int[]{200,404,429,499,500,502,522}) System.out.print(CubbyLoadFailure.showsScreenForStatus(s) ? s + "," : ""); System.out.println(); for (String u : new String[]{"https://little-cubby.com/__/auth/action?x=1", "https://little-cubby.com.evil.example/", "http://little-cubby.com/app/", null, "https://little-cubby.com/app/?join=TESTCODE#from=notification"}) System.out.println(CubbyLoadFailure.retryUrl(u, "https://little-cubby.com/app/")); } }');
  const c = spawnSync('javac', ['-d', d, path.join(d, 'Main.java'), path.join(SRC, J + 'CubbyLoadFailure.java')], { encoding: 'utf8' });
  if (c.error || (c.status !== 0 && /Unable to locate a Java|No Java runtime/i.test(c.stderr))) { console.log('  --   no javac here: the failure list was read by the build, not run'); return; }
  const out = spawnSync('java', ['-cp', d, 'com.littlecubby.app.Main'], { encoding: 'utf8' }).stdout.split('\n');
  ok('lost signal, unreachable, dropped, timed out and a broken secure connection show it; a bad link, a missing file or an app link does not', out[0] === '-15,-11,-9,-8,-7,-6,-2,-1,', c.stderr || out[0]);
  ok('a server error shows it; a missing page does not', out[1] === '500,502,522,', out[1]);
  const APP = 'https://little-cubby.com/app/';
  ok('"Try again" reopens our own failed link, and only ours', out[2] === 'https://little-cubby.com/__/auth/action?x=1' && out[3] === APP && out[4] === APP && out[5] === APP, out.slice(2));
  // On a page that already has this address, one with a # in it only jumps inside that page: the server is never asked.
  ok('and without its # part, so the server is really asked again', out[6] === APP + '?join=TESTCODE', out[6]);
}
try { main(); } finally {
  for (const d of TMPS) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* a leftover temp dir is not a verdict */ } }
}
console.log('\nANDROID-CONFIGURE: ' + (fail ? 'FAIL' : 'PASS') + ' (' + pass + ' ok, ' + fail + ' failed)');
process.exit(fail ? 1 : 0);
