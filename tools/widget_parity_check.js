/* The widgets' copy and buttons come from one file, and this holds the rules for them (plan 1, Task 4).
 *
 *   node tools/widget_parity_check.js                judge this checkout
 *   node tools/widget_parity_check.js --self-test    first stage every failure in temporary copies of the
 *                                                    inputs (each must be caught, for its reason), then judge
 *   node tools/widget_parity_check.js --root=<dir>   judge another tree (what the self-test runs)
 *
 *   1. generated files are fresh   the generated files are what tools/widget_gen.js would write.
 *   2. QUICK_ACTIONS               the markers, the widget fields, health, and the shortcuts_check row regex.
 *   3. copy rules                  voice, placeholders, platforms, differences, a11y keys, month-day keys.
 *   4. the reference model         docs/widgets/widget-fixtures.json is the model's output over the copy file's
 *                                  cases; every hand-written expectation agrees; the bytes are zone-free.
 *   5. native source              the generated native files carry the copy; no hand-written Swift, Kotlin or Android
 *                                  XML holds a user-facing string literal; no stray AppIntent or ActionCallback;
 *                                  no static shortcuts anywhere.
 *   6. design pairs                DESIGN.md's widget colour pairs equal app/index.html's tokens, and each ratio is
 *                                  the WCAG ratio, rounded to two places.
 *   7. dose wording                no dose or medicine word, nor a medicine name the app knows, in the copy file, the
 *                                  generated native files or a widget-placed QUICK_ACTIONS label (C6, C7, R1).
 *   8. small widget brand        the small widget reads no system colour or font (only the generated palette and the
 *                                  bundled faces), its provider answers the gallery and the placeholder with the sample
 *                                  and never the stored snapshot, the palette equals app/index.html's tokens, the fonts and
 *                                  the cub are bundled, and the gallery words equal the spec's.
 *   9. long-press menu         base items set at every launch and after every wipe, each with its SF Symbol, four
 *                                  at most.
 * Later tasks add the native halves. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { generate, readQuickActions, readAllActions, snakeName, camelName } = require('./widget_gen');
const { createModel } = require('./widget_model');

const ARGS = process.argv.slice(2);
const SELF_TEST = ARGS.includes('--self-test');
const ROOT_ARG = (ARGS.find((a) => a.startsWith('--root=')) || '').slice(7);
const ROOT = ROOT_ARG ? path.resolve(ROOT_ARG) : path.join(__dirname, '..');
const REAL = path.join(__dirname, '..');
const INPUTS = ['app/ask-data.json', 'docs/widgets/widget-copy.json', 'workers/shared/since-rules.mjs', 'workers/shared/widget-rules.mjs',
  'app/since-rules.js', 'app/index.html', 'docs/widgets/widget-fixtures.json',
  'native-ios/CubbyWidget/Generated.swift', 'native-android/app/src/main/java/com/littlecubby/app/widget/Generated.kt',
  'native-android/app/src/main/res/values/widget_strings.xml', 'DESIGN.md', 'tools/cap_ios_configure.rb',
  'native-ios/CubbyWidget/SmallView.swift', 'native-ios/CubbyWidget/CubbyWidgetBundle.swift', 'native-ios/CubbyWidget/BrandFont.swift',
  'native-ios/CubbyWidget/BoardView.swift', 'native-ios/CubbyWidget/LockView.swift', 'native-ios/Shared/BoardWidget.swift',
  'native-ios/CubbyWidget/Info.plist', 'native-ios/CubbyWidget/Fonts/Fraunces.ttf', 'native-ios/CubbyWidget/Fonts/NunitoSans.ttf',
  'native-ios/CubbyWidget/Fonts/OFL.txt', 'native-ios/CubbyWidget/Assets.xcassets/CubbyCub.imageset/cub.png',
  'native-ios/CubbyWidget/Assets.xcassets/CubbyCub.imageset/Contents.json', 'native-ios/Shared/SmallWidget.swift',
  'docs/superpowers/specs/2026-11-16-home-screen-widgets-design.md',
  'native-ios/App/CubbyWidgetPlugin.swift', 'native-ios/Shared/WidgetBridge.swift', 'native-ios/Shared/Shortcuts.swift',
  'native-ios/Shared/GeneratedOpenIntent.swift', 'native-ios/CubbyWidget/GeneratedConfig.swift', 'native-ios/Shared/OpenRouter.swift', 'native-ios/Shared/Kinds.swift'];

let fails = 0;
const ok = (name, cond, detail) => {
  if (cond) console.log('  ok   ' + name);
  else { fails++; console.log('  FAIL ' + name + (detail !== undefined ? '\n         ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
};
const section = (n) => console.log('\n' + n);
const rd = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const BANNED = ['don\'t forget', 'last chance', 'time for', 'streak', 'goal', 'total', 'Pro'];
const PROPER = ['Cubby', 'Smart Rotate', 'AM', 'PM'];
const PLACEHOLDERS = ['name', 'names', 'time', 'day', 'by', 'age'];
const SURFACES = ['gallery', 'home', 'small', 'lock', 'a11y', 'line', 'config', 'app', 'shortcut'];
/* Copied from tools/shortcuts_check.js; asserted byte-equal to that file's line so the two cannot drift. */
const ROW_RE_LITERAL = "/\\{k:'([a-z]+)',\\s*s:\\[([^\\]]*)\\],\\s*label:'([^']*)',\\s*hint:(?:'([^']*)'|\\([^)]*\\)=>)/g";

const TABLE = {
  feed: { go: 'feed', inPlace: false, perBaby: false, platforms: null, places: ['small', 'shortcut'] },
  sleep: { go: 'sleep', inPlace: true, perBaby: false, platforms: null, places: ['small', 'shortcut'] },
  diaper: { go: 'diaper', inPlace: false, perBaby: false, platforms: null, places: ['small', 'shortcut'] },
  pump: { go: 'pump', inPlace: false, perBaby: false, platforms: null, places: ['medium4', 'small', 'shortcut'] },
  measure: { go: 'measure', inPlace: false, perBaby: false, platforms: null, places: ['shortcut'] },
  activity: { go: 'activity', inPlace: false, perBaby: false, platforms: null, places: ['medium4', 'small', 'shortcut'] },
  milestone: { go: 'milestone', inPlace: false, perBaby: false, platforms: null, places: ['shortcut'] },
  voice: { go: 'voice', inPlace: false, perBaby: false, platforms: ['android'], places: ['medium4', 'small', 'shortcut'] },
  health: { go: 'health', inPlace: false, perBaby: true, platforms: null, places: ['medium4', 'small'] },
};

function sortK(v) { if (Array.isArray(v)) return v.map(sortK); if (v && typeof v === 'object') { const o = {}; Object.keys(v).sort().forEach((k) => { o[k] = sortK(v[k]); }); return o; } return v; }
function sameObj(a, b) { return JSON.stringify(sortK(a)) === JSON.stringify(sortK(b)); }

/* A hand-written `expect` is a deep partial of the model's answer: objects check the keys they name, arrays must
 * be the same length (use {} for a row you do not pin), and `intent`, `url` and `moment` are compared whole, so a
 * stray `starts` on a start or a moment where the case says null fails. Returns a description or null. */
const WHOLE = { intent: 1, url: 1, moment: 1 };
function diffPartial(exp, act, key, where) {
  if (WHOLE[key]) return sameObj(exp, act) ? null : where + ': expected ' + JSON.stringify(exp) + ' got ' + JSON.stringify(act);
  if (Array.isArray(exp)) {
    if (!Array.isArray(act) || act.length !== exp.length) return where + ': expected ' + exp.length + ' items, got ' + (Array.isArray(act) ? act.length : JSON.stringify(act));
    for (let i = 0; i < exp.length; i++) { const d = diffPartial(exp[i], act[i], '', where + '[' + i + ']'); if (d) return d; }
    return null;
  }
  if (exp && typeof exp === 'object') {
    if (!act || typeof act !== 'object') return where + ': expected an object, got ' + JSON.stringify(act);
    for (const k of Object.keys(exp)) { const d = diffPartial(exp[k], act[k], k, where ? where + '.' + k : k); if (d) return d; }
    return null;
  }
  return exp === act ? null : where + ': expected ' + JSON.stringify(exp) + ' got ' + JSON.stringify(act);
}

function judge() {
  section('1. generated files are fresh');
  let out = {};
  try { out = generate(ROOT); } catch (e) { ok('generate() runs', false, e.message); }
  Object.keys(out).forEach((rel) => {
    let have = null;
    try { have = rd(rel); } catch (e) { /* missing */ }
    ok('generated files are fresh: ' + rel, have === out[rel], have === null ? 'missing' : 'differs from what tools/widget_gen.js writes');
  });

  try {
    const kt = rd('native-android/app/src/main/java/com/littlecubby/app/widget/Generated.kt');
    const cp = JSON.parse(rd('docs/widgets/widget-copy.json'));
    const want = Object.keys(cp.strings).filter((k) => cp.strings[k].platforms.includes('android')).map((k) => '"' + k + '" to R.string.' + snakeName(k)).sort();
    const m = /val byKey: Map<String, Int> = mapOf\(\n([\s\S]*?)\n\s*\)/.exec(kt);
    const have = m ? m[1].split('\n').map((l) => l.trim().replace(/,$/, '')).filter(Boolean).sort() : null;
    ok('kotlin byKey: exactly one entry per key whose platforms include android, and no other', !!have && JSON.stringify(have) === JSON.stringify(want),
      have ? { missing: want.filter((x) => !have.includes(x)), extra: have.filter((x) => !want.includes(x)) } : 'no byKey map in Generated.kt');
  } catch (e) { ok('kotlin byKey: Generated.kt can be read', false, e.message); }

  try {   // the twin of byKey: Swift WCopy.text(_:) answers every iOS key and no other (the long shortcut labels go through it)
    const sw = rd('native-ios/CubbyWidget/Generated.swift');
    const cp = JSON.parse(rd('docs/widgets/widget-copy.json'));
    const want = Object.keys(cp.strings).filter((k) => cp.strings[k].platforms.includes('ios')).map((k) => 'case "' + k + '": return ' + camelName(k)).sort();
    const m = /static func text\(_ key: String\) -> String\? \{\n\s*switch key \{\n([\s\S]*?)\n\s*default: return nil\n/.exec(sw);
    const have = m ? m[1].split('\n').map((l) => l.trim()).filter(Boolean).sort() : null;
    ok('swift WCopy.text: exactly one case per key whose platforms include ios, and no other', !!have && JSON.stringify(have) === JSON.stringify(want),
      have ? { missing: want.filter((x) => !have.includes(x)), extra: have.filter((x) => !want.includes(x)) } : 'no static func text in Generated.swift');
  } catch (e) { ok('swift WCopy.text: Generated.swift can be read', false, e.message); }

  try {   // what aapt2 would ship: trim the raw text first, then read the escapes, and compare with the copy file
    const xml = rd('native-android/app/src/main/res/values/widget_strings.xml');
    const cp = JSON.parse(rd('docs/widgets/widget-copy.json'));
    const aapt2 = (raw) => raw.trim().replace(/&lt;/g, '<').replace(/&amp;/g, '&')
      .replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(.)/g, '$1');
    const got = {}; let mm; const re = /<string name="([^"]+)">([\s\S]*?)<\/string>/g;
    while ((mm = re.exec(xml))) got[mm[1]] = aapt2(mm[2]);
    const wrong = Object.keys(cp.strings).filter((k) => cp.strings[k].platforms.includes('android') && got[snakeName(k)] !== cp.strings[k].text)
      .map((k) => k + ': copy ' + JSON.stringify(cp.strings[k].text) + ', Android ' + JSON.stringify(got[snakeName(k)]));
    ok('android strings: after aapt2 trims edge whitespace each value equals the copy file exactly', !wrong.length, wrong.join('; '));
  } catch (e) { ok('android strings: widget_strings.xml can be read', false, e.message); }

  section('2. QUICK_ACTIONS');
  const html = rd('app/index.html');
  const count = (s, t) => s.split(t).length - 1;
  ok('the QUICK_ACTIONS markers appear once each',
    count(html, '/* WIDGET-QUICK-ACTIONS-BEGIN */') === 1 && count(html, '/* WIDGET-QUICK-ACTIONS-END */') === 1);
  let rows = null, all = null;
  try { rows = readQuickActions(ROOT); all = readAllActions(ROOT); } catch (e) { ok('QUICK_ACTIONS can be read', false, e.message); }
  if (rows) {
    const got = {};
    rows.forEach((r) => { got[r.key] = { go: r.go, inPlace: r.inPlace, perBaby: r.perBaby, platforms: r.platforms, places: r.places }; });
    ok('the widget fields equal the contract table exactly', sameObj(got, TABLE), got);
    const health = all.find((r) => r.key === 'health');
    ok('health is on no in-app surface (s:[])', !!health && health.stages.length === 0, health);
    ok('health is per baby', !!rows.find((r) => r.key === 'health' && r.perBaby), rows.find((r) => r.key === 'health'));
    ok('kicks, contractions, symptom and mood carry no widget',
      ['kicks', 'contractions', 'symptom', 'mood'].every((k) => { const r = all.find((x) => x.key === k); return r && !r.widget; }));
  }
  const sc = fs.readFileSync(path.join(REAL, 'tools/shortcuts_check.js'), 'utf8').split('\n')
    .find((l) => /^\s*const re = \/\\\{k:'/.test(l));
  ok('the row regex is byte-equal to the one in tools/shortcuts_check.js', !!sc && sc.trim() === 'const re = ' + ROW_RE_LITERAL + ';', sc);
  const blockM = /const QUICK_ACTIONS=\[([\s\S]*?)\n\];/.exec(html);
  if (blockM) {
    const re = new RegExp(ROW_RE_LITERAL.slice(1, ROW_RE_LITERAL.lastIndexOf('/')), 'g');
    const seen = (blockM[1].match(re) || []).length;
    const opens = count(blockM[1].replace(/^\s*\/\/.*$/gm, ''), '{k:\'');
    ok('the shortcuts_check row regex matches every row', seen === opens && seen > 0, { seen, opens });
  } else ok('the QUICK_ACTIONS block is found', false);

  section('3. copy rules');
  const copy = JSON.parse(rd('docs/widgets/widget-copy.json'));
  const strings = copy.strings || {};
  const keys = Object.keys(strings);
  const labels = all ? all.map((r) => r.label) : [];
  ok('banned equals the contract list', JSON.stringify(copy.banned) === JSON.stringify(BANNED), copy.banned);
  ok('properNouns equals the contract list', JSON.stringify(copy.properNouns) === JSON.stringify(PROPER), copy.properNouns);
  const bad = (pred) => keys.filter((k) => !pred(k, strings[k]));
  const kb = bad((k) => /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/.test(k));
  ok('keys are dotted lowerCamel names', keys.length > 0 && !kb.length, kb);
  const on = bad((k, s) => Array.isArray(s.on) && s.on.length > 0 && s.on.every((x) => SURFACES.includes(x)));
  ok('every string is on at least one of the nine surfaces', !on.length, on);
  const pl = bad((k, s) => Array.isArray(s.platforms) && s.platforms.length > 0 && s.platforms.every((x) => x === 'ios' || x === 'android'));
  ok('platforms are ios and android only', !pl.length, pl);
  const ph = bad((k, s) => (s.text.match(/\{[^}]*\}/g) || []).every((p) => PLACEHOLDERS.includes(p.slice(1, -1))));
  ok('only the six placeholders appear', !ph.length, ph.map((k) => k + ': ' + strings[k].text));
  const em = bad((k, s) => s.text.indexOf('\u2014') < 0);
  ok('no em-dash', !em.length, em);
  const bn = bad((k, s) => !BANNED.filter((b) => b !== 'Pro').some((b) => s.text.toLowerCase().includes(b.toLowerCase())) && !/\bPro\b/.test(s.text));
  ok('no banned phrase', !bn.length, bn.map((k) => k + ': ' + strings[k].text));
  const cap = [];
  const properWords = new Set(PROPER.join(' ').split(' '));
  // Button names, only mid-sentence in prose that names the buttons (config, app), and only as a WHOLE label:
  // "Say it" is exempt, "Say Hello" is not. insideLabel(words, i) is true when word i sits in a run of words
  // that spells one of the labels exactly.
  const labelRuns = labels.map((l) => l.split(/\s+/).filter(Boolean));
  const strip = (w) => w.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
  const insideLabel = (words, i) => labelRuns.some((run) => {
    for (let st = Math.max(0, i - run.length + 1); st <= i && st + run.length <= words.length; st++) {
      if (run.every((rw, j) => strip(words[st + j]) === rw)) return true;
    }
    return false;
  });
  keys.forEach((k) => {
    const t = strings[k].text.replace(/\{[^}]*\}/g, '').trim();
    const words = t.split(/\s+/).filter(Boolean);
    words.forEach((w, i) => {
      const clean = w.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
      if (!/^[A-Z]/.test(clean) || properWords.has(clean) || i === 0) return;
      if (insideLabel(words, i) && (strings[k].on.includes('config') || strings[k].on.includes('app'))) return;
      if (/[.?!]$/.test(words[i - 1])) return;
      cap.push(k + ': ' + clean);
    });
  });
  ok('sentence case: no stray capital words', !cap.length, cap);
  const lq = keys.filter((k) => strings[k].on.includes('lock') && strings[k].text.includes('?'));
  ok('no question mark on the lock screen', !lq.length, lq);

  const diffs = copy.differences || [];
  const dk = diffs.map((d) => d.key);
  const oneP = keys.filter((k) => strings[k].platforms.length === 1).concat(['actions.voice']);
  ok('every one-platform key and actions.voice is declared in differences', oneP.every((k) => dk.includes(k)), oneP.filter((k) => !dk.includes(k)));
  const dbad = diffs.filter((d) => !(strings[d.key] || d.key === 'actions.voice') || typeof d.why !== 'string' || d.why.length < 20);
  ok('every differences key is real, with a reason of 20+ characters', !dbad.length, dbad.map((d) => d.key));
  const aKeys = [];
  (rows || []).forEach((r) => {
    if (!r.places.some((p) => p === 'medium4' || p === 'small')) return;
    aKeys.push(['a11y.' + (r.key === 'diaper' ? 'nappy' : r.key === 'voice' ? 'sayIt' : r.key) + 'For', r.label]);
  });
  const abad = aKeys.filter(([k, l]) => !(strings[k] && strings[k].text.startsWith(l)));
  ok('every widget button has an a11y "For" key that starts with its label', aKeys.length > 0 && !abad.length, abad);

  const mBad = [];
  [['moment', null], ['small.moment', '{name}'], ['twins.moment', '{names}'], ['a11y.moment', '{name}']].forEach(([pre, who]) => {
    const depth = pre.split('.').length + 1;
    const have = keys.filter((k) => k.startsWith(pre + '.') && k.split('.').length === depth).map((k) => k.slice(pre.length + 1)).sort();
    if (JSON.stringify(have) !== JSON.stringify(['month1', 'months', 'year1', 'years'])) mBad.push(pre + ' has ' + have.join(','));
    ['month1', 'months', 'year1', 'years'].forEach((n) => {
      const s = strings[pre + '.' + n];
      if (!s) return;
      const plural = n === 'months' || n === 'years';
      if (s.text.includes('{age}') !== plural) mBad.push(pre + '.' + n + ' {age}');
      if (who && !s.text.includes(who)) mBad.push(pre + '.' + n + ' ' + who);
      if (who === '{name}' && s.text.includes('{names}')) mBad.push(pre + '.' + n + ' has {names}');
      if (s.platforms.length !== 2) mBad.push(pre + '.' + n + ' platforms');
    });
  });
  ok('moment keys: the sixteen F10 strings are complete', !mBad.length, mBad);

  section('4. the reference model and its fixtures');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'docs/widgets/widget-copy.json'))).digest('hex');
  let fx = null;
  try { fx = JSON.parse(rd('docs/widgets/widget-fixtures.json')); } catch (e) { /* missing or not JSON */ }
  ok('fixtures: widget-fixtures.json exists and its source is widget-copy.json\'s sha256', !!fx && fx.source === sha, fx ? { have: fx.source, want: sha } : 'missing');
  if (fx) {
    ok('fixtures: tz is UTC', fx.tz === 'UTC', fx.tz);
    ok('fixtures: napCases equal widget-copy.json\'s', sameObj(fx.napCases, copy.napCases || []), fx.napCases);
  }
  const cases = copy.cases || [];
  ok('fixtures: the copy file has cases with unique names', cases.length > 0 && new Set(cases.map((c) => c.name)).size === cases.length, cases.length);
  let model = null;
  try { model = createModel(copy, rows || readQuickActions(ROOT)); } catch (e) { ok('the model builds', false, e.message); }
  if (model) {
    const made = cases.map((c) => { try { return { name: c.name, input: c.input, expect: model(c.input) }; } catch (e) { return { name: c.name, error: e.message }; } });
    ok('fixtures equal renderModel over cases', !!fx && sameObj(fx.fixtures, made), fx ? 'differs from the model\'s output; run node tools/widget_gen.js' : 'missing');
    cases.forEach((c, n) => {
      const got = made[n];
      if (got.error) { ok('case ' + c.name + ' agrees', false, got.error); return; }
      const d = c.expect ? diffPartial(c.expect, got.expect, '', '') : 'has no hand-written expect, so nothing pins it';
      ok('case ' + c.name + ' agrees', !d, d);
    });
  }
  const zone = (tz) => spawnSync(process.execPath, ['-e', 'process.stdout.write(require(process.argv[1]).generate(process.argv[2])["docs/widgets/widget-fixtures.json"])',
    path.join(__dirname, 'widget_gen.js'), ROOT], { env: Object.assign({}, process.env, { TZ: tz }), encoding: 'utf8', maxBuffer: 1 << 27 });
  const zu = zone('UTC'), zc = zone('Pacific/Chatham');
  ok('zone-free: the fixtures are the same bytes under TZ=Pacific/Chatham as under TZ=UTC',
    zu.status === 0 && zc.status === 0 && zu.stdout.length > 100 && zu.stdout === zc.stdout, zu.status !== 0 ? zu.stderr : zc.status !== 0 ? zc.stderr : 'bytes differ');

  nativeSource();
  designPairs();
  smallBrand();
  longPressMenu();
  doseWording();
}
/* ---- 7. no dose or medicine wording on glass or in a shortcut (spec C6, C7; glass rule R1; CEO addition D) ----
 * Every string of docs/widgets/widget-copy.json, the three generated native files whole, and the label of every
 * QUICK_ACTIONS row whose widget.places is non-empty. Banned, case-insensitive and whole word: the dose words below,
 * plus the medicine names the app itself knows. The app keeps no list of medicines (a parent types her own), so the
 * names are read from app/index.html where it names one: every medName:'...' literal (the routine starters) and the
 * Medicine name field's placeholder (id="mName", "e.g. ..."), with MED_NAMES, the medicines its own medicine code
 * names, each of which must still be in app/index.html; MED_NAMES_ASK, the medicines the app's answers name
 * (app/ask-data.json), each of which must still be there; and MED_BRANDS, common brands the app need not name. */
const DOSE_WORDS = ['dose', 'doses', 'dosage', 'dosing', 'medicine', 'medicines', 'medication', 'medications', 'meds'];
const MED_NAMES = ['paracetamol', 'ibuprofen', 'Calpol', 'amoxicillin'];
const MED_NAMES_ASK = ['acetaminophen', 'simethicone', 'Infacol', 'gripe water'];
const MED_BRANDS = ['Tylenol', 'Motrin', 'Nurofen', 'Advil'];
function appMedicineNames(html) {
  const lit = []; let m; const re = /\bmedName:\s*'([^'\\]+)'/g;
  while ((m = re.exec(html))) lit.push(m[1]);
  const ph = /id="mName"[^>]*placeholder="e\.g\. ([^"]+)"/.exec(html);
  return { lit, ph: ph ? ph[1] : null };
}
function doseWording() {
  section('7. no dose or medicine wording (C6, C7, R1)');
  const html = rd('app/index.html');
  const found = appMedicineNames(html);
  ok('the app\'s medicine names are found: medName literals in app/index.html and the Medicine name placeholder', found.lit.length > 0 && !!found.ph, found);
  const lost = MED_NAMES.filter((n) => !new RegExp('\\b' + n + '\\b', 'i').test(html));
  ok('every MED_NAMES medicine is one app/index.html names', !lost.length, lost);
  let ask = ''; try { ask = rd('app/ask-data.json'); } catch (e) { /* red below */ }
  const lostAsk = MED_NAMES_ASK.filter((n) => !new RegExp('\\b' + n.replace(/\s+/g, '\\s+') + '\\b', 'i').test(ask));
  ok('every MED_NAMES_ASK medicine is one app/ask-data.json names', !!ask && !lostAsk.length, ask ? lostAsk : 'app/ask-data.json unreadable');
  const terms = DOSE_WORDS.concat(MED_NAMES, MED_NAMES_ASK, MED_BRANDS, found.lit, found.ph ? [found.ph] : []);
  const words = terms.map((t) => t.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'));
  const BAN = new RegExp('(?<![A-Za-z])(' + words.join('|') + ')(?![A-Za-z])', 'i');
  const hits = (pairs) => pairs.filter(([, t]) => BAN.test(t)).map(([w, t]) => w + ': ' + JSON.stringify(t.match(BAN)[0]) + ' in ' + JSON.stringify(t.length > 120 ? t.slice(0, 120) + '...' : t));
  const walk = (v, at, out) => {
    if (typeof v === 'string') out.push([at, v]);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, at + '[' + i + ']', out));
    else if (v && typeof v === 'object') Object.keys(v).forEach((k) => walk(v[k], at ? at + '.' + k : k, out));
    return out;
  };
  let cp = null; try { cp = JSON.parse(rd('docs/widgets/widget-copy.json')); } catch (e) { /* section 3 says so */ }
  const cj = cp ? hits(walk(cp, '', [])) : ['unreadable'];
  ok('no dose or medicine wording in docs/widgets/widget-copy.json', !cj.length, cj);
  ['native-ios/CubbyWidget/Generated.swift', OPEN_INTENT_FILE, CONFIG_INTENT_FILE,
    'native-android/app/src/main/java/com/littlecubby/app/widget/Generated.kt', 'native-android/app/src/main/res/values/widget_strings.xml'].forEach((rel) => {
    let t = null; try { t = rd(rel); } catch (e) { /* section 1 says so */ }
    const h = t === null ? ['missing'] : hits(t.split('\n').map((l, i) => ['line ' + (i + 1), l]));
    ok('no dose or medicine wording in ' + rel, !h.length, h);
  });
  let rows = []; try { rows = readQuickActions(ROOT); } catch (e) { /* section 2 says so */ }
  const lh = hits(rows.filter((r) => r.places.length > 0).map((r) => [r.key, r.label]));
  ok('no dose or medicine wording in QUICK_ACTIONS labels with a widget place', rows.length > 0 && !lh.length, lh);
}

/* ---- 5. native source --------------------------------------------------------------------------- */
const LIT = '\\s*"';
const LITERAL_MATCHERS = [   // [name, file kind, regex]: a string literal where the copy must come from Generated.*
  ['Text("', 'swift', new RegExp('\\bText\\(' + LIT)],
  ['Text(verbatim: "', 'swift', new RegExp('\\bText\\(\\s*verbatim:' + LIT)],
  ['Button("', 'swift', new RegExp('\\bButton\\(' + LIT)],
  ['Label("', 'swift', new RegExp('\\bLabel\\(' + LIT)],
  ['.configurationDisplayName("', 'swift', new RegExp('\\.configurationDisplayName\\(' + LIT)],
  ['.description("', 'swift', new RegExp('\\.description\\(' + LIT)],
  ['title: LocalizedStringResource = "', 'swift', new RegExp('\\btitle:\\s*LocalizedStringResource\\s*=' + LIT)],
  ['@Parameter(title: "', 'swift', new RegExp('@Parameter\\(\\s*title:' + LIT)],
  ['DisplayRepresentation(title: "', 'swift', new RegExp('DisplayRepresentation\\(\\s*title:' + LIT)],
  ['Glance Text("', 'kt', new RegExp('\\bText\\(' + LIT)],
  ['Glance text = "', 'kt', new RegExp('\\btext\\s*=' + LIT)],
  ['android:label="', 'xml', /android:label="(?!@string\/)/],
  ['android:description="', 'xml', /android:description="(?!@string\/)/],
  // the long-press shortcut APIs (native plugin brief T0): titles and labels come from WCopy and WActions
  ['localizedTitle: "', 'swift', new RegExp('\\blocalizedTitle:' + LIT)],
  ['localizedSubtitle: "', 'swift', new RegExp('\\blocalizedSubtitle:' + LIT)],
  ['setShortLabel("', 'kt', new RegExp('\\bsetShortLabel\\(' + LIT)],
  ['setLongLabel("', 'kt', new RegExp('\\bsetLongLabel\\(' + LIT)],
  ['setDisabledMessage("', 'kt', new RegExp('\\bsetDisabledMessage\\(' + LIT)],
  // the same surfaces through their other call shapes: a mutable item's title set as a property, and the disabled
  // message passed straight to ShortcutManager.disableShortcuts(ids, msg) or ShortcutManagerCompat.disableShortcuts(ctx, ids, msg)
  ['localizedTitle = "', 'swift', new RegExp('\\blocalizedTitle\\s*=(?!=)' + LIT)],
  ['localizedSubtitle = "', 'swift', new RegExp('\\blocalizedSubtitle\\s*=(?!=)' + LIT)],
  ['disableShortcuts(ids, "', 'kt', new RegExp('\\bdisableShortcuts\\((?:[^()",]|\\([^()]*\\))*,' + LIT)],
  ['disableShortcuts(ctx, ids, "', 'kt', new RegExp('\\bdisableShortcuts\\((?:[^()",]|\\([^()]*\\))*,(?:[^()",]|\\([^()]*\\))*,' + LIT)],
];
/* The SceneDelegate is Swift written by tools/cap_ios_configure.rb from a heredoc, so it is not under native-ios/ and the
   file walk never sees it. The Swift matchers read the heredoc too; a heredoc that cannot be found is a FAIL, not a pass. */
const HEREDOC_RE = /^SCENEDELEGATE_SRC = <<~'SWIFT'\n([\s\S]*?)\nSWIFT$/m;
const INTENT_DECL = /^[ \t]*(?:@\w+(?:\([^)]*\))?[ \t]+)*(?:(?:public|private|internal|fileprivate|final|open)[ \t]+)*(?:struct|class|enum|extension)[ \t]+(\w+)[^{\n]*?:[^{\n]*\b(AppIntent|OpenIntent|LiveActivityIntent|AudioPlaybackIntent|WidgetConfigurationIntent)\b/gm;
const CALLBACK_DECL = /^[ \t]*(?:(?:public|private|internal|open|data|abstract)[ \t]+)*(?:class|object)[ \t]+(\w+)[^{\n]*?:[^{\n]*\bActionCallback\b/gm;
function walkFiles(rel) {
  const out = [], stack = [rel];
  while (stack.length) {
    const r = stack.pop();
    let ents = [];
    try { ents = fs.readdirSync(path.join(ROOT, r), { withFileTypes: true }); } catch (e) { continue; }
    for (const e of ents) {
      const q = r + '/' + e.name;
      if (e.isDirectory()) { if (!['build', '.gradle', 'Pods', 'DerivedData', 'node_modules', '.build'].includes(e.name)) stack.push(q); } else if (e.isFile()) out.push(q);
    }
  }
  return out.sort();
}
const SWIFT_FILL = 'native-ios/CubbyWidget/Generated.swift', KOTLIN_FILL = 'native-android/app/src/main/java/com/littlecubby/app/widget/Generated.kt';
/* The two App Intent files are generated whole (AppIntents reads literals at build time); section 1 holds them to the
 * generator's bytes. Exact paths: a hand-written file is never exempt by its name. */
const OPEN_INTENT_FILE = 'native-ios/Shared/GeneratedOpenIntent.swift', CONFIG_INTENT_FILE = 'native-ios/CubbyWidget/GeneratedConfig.swift';
const isGenerated = (f) => /\/Generated\.(swift|kt)$/.test(f) || /\/res\/values\/widget_strings\.xml$/.test(f) || f === OPEN_INTENT_FILE || f === CONFIG_INTENT_FILE;
/* Spec 6.11's allowlist: each intent, and the one file it may be declared in. NapIntent is the in-place sleep action
 * (not built yet); CubbyOpenIntent only opens the app (14 Dec 2026); SmallConfigIntent and BoardConfigIntent are the two
 * Edit Widget sheets (small; medium and large). */
const INTENT_ALLOW = { NapIntent: null, CubbyOpenIntent: OPEN_INTENT_FILE, SmallConfigIntent: CONFIG_INTENT_FILE, BoardConfigIntent: CONFIG_INTENT_FILE };
/* What would make an "open only" path write. */
const WRITES = /\b(WidgetStore|WidgetBridge|writeApp|setSnapshot|clearAll|UserDefaults|URLSession|URLRequest|FileManager|Keychain|Outbox|setItem|write)\b/;
const lineOf = (txt, idx) => txt.slice(0, idx).split('\n').length;
function nativeSource() {
  section('5. native source');
  const files = walkFiles('native-ios').concat(walkFiles('native-android'));
  const kindOf = (f) => (/\.swift$/.test(f) ? 'swift' : /\.kt$/.test(f) ? 'kt' : /\/res\/xml\/[^/]+\.xml$/.test(f) || /\/AndroidManifest\.xml$/.test(f) ? 'xml' : null);
  const src = files.filter((f) => kindOf(f) && !isGenerated(f));
  const text = {};
  src.forEach((f) => { text[f] = rd(f); });
  const HEREDOC = 'tools/cap_ios_configure.rb (SCENEDELEGATE_SRC)';
  let rbSrc = ''; try { rbSrc = rd('tools/cap_ios_configure.rb'); } catch (e) { /* red below */ }
  const hd = HEREDOC_RE.exec(rbSrc);
  ok('native source: the SceneDelegate heredoc is found in tools/cap_ios_configure.rb (the Swift matchers read it)', !!hd && hd[1].trim().length > 0, rbSrc ? 'no SCENEDELEGATE_SRC = <<~\'SWIFT\' ... SWIFT block' : 'tools/cap_ios_configure.rb unreadable');
  if (hd) text[HEREDOC] = hd[1];
  LITERAL_MATCHERS.forEach(([name, kind, re]) => {
    const hits = [];
    src.filter((f) => kindOf(f) === kind).concat(kind === 'swift' && hd ? [HEREDOC] : []).forEach((f) => {
      const g = new RegExp(re.source, 'g'); let m;
      while ((m = g.exec(text[f]))) hits.push(f + ':' + lineOf(text[f], m.index));
    });
    ok('native source: no string literal in ' + name, !hits.length, hits.join(', '));
  });
  const badIntent = [];
  files.filter((f) => kindOf(f) === 'swift').forEach((f) => {
    let m; const t = text[f] === undefined ? rd(f) : text[f];
    INTENT_DECL.lastIndex = 0;
    while ((m = INTENT_DECL.exec(t))) {
      if (!Object.prototype.hasOwnProperty.call(INTENT_ALLOW, m[1]) || (INTENT_ALLOW[m[1]] && INTENT_ALLOW[m[1]] !== f)) badIntent.push(f + ': ' + m[1] + ' : ' + m[2]);
    }
  });
  ok('native source: no App Intent outside the allowlist of spec 6.11 (NapIntent, the open-only button, the Edit Widget sheets)', !badIntent.length, badIntent.join('; '));
  // the button's intent opens the app and writes nothing: its perform() is one call, and the call writes nothing
  const body = (t, sig) => { const i = t.indexOf(sig); if (i < 0) return ''; const j = t.indexOf('\n    }', i); return j < 0 ? '' : t.slice(t.indexOf('{', i) + 1, j); };
  let open = '', router = '';
  try { open = stripSwift(rd(OPEN_INTENT_FILE)); router = stripSwift(rd('native-ios/Shared/OpenRouter.swift')); } catch (e) { /* red below */ }
  const perform = body(open, 'func perform()').split('\n').map((l) => l.trim()).filter(Boolean);
  ok('open-only intent: it opens the app, stays out of Shortcuts, and perform() only hands the tap to OpenRouter',
    /static var openAppWhenRun: Bool = true\b/.test(open) && /static var isDiscoverable: Bool = false\b/.test(open)
    && sameObj(perform, ['OpenRouter.button(key: action, baby: baby)', 'return .result()']), perform);
  const routed = body(router, 'static func button(');
  ok('open-only intent: OpenRouter.button writes nothing', !!routed && !WRITES.test(routed), routed ? (WRITES.exec(routed) || [''])[0] : 'no button() found');
  const badCb = [];
  src.filter((f) => kindOf(f) === 'kt').forEach((f) => { let m; CALLBACK_DECL.lastIndex = 0; while ((m = CALLBACK_DECL.exec(text[f]))) if (m[1] !== 'NapActionCallback') badCb.push(f + ': ' + m[1]); });
  ok('native source: no ActionCallback but NapActionCallback', !badCb.length, badCb.join('; '));
  const readable = (f) => { try { const b = fs.readFileSync(path.join(ROOT, f)); return b.length < 2000000 && !b.includes(0) ? b.toString('utf8') : ''; } catch (e) { return ''; } };
  const shortcutHits = files.filter((f) => f.startsWith('native-ios/') && /UIApplicationShortcutItems/.test(readable(f)));
  let rb = ''; try { rb = rd('tools/cap_ios_configure.rb'); } catch (e) { /* absent */ }
  if (/UIApplicationShortcutItems/.test(rb)) shortcutHits.push('tools/cap_ios_configure.rb');
  ok('native source: no UIApplicationShortcutItems (home-screen quick actions are the widgets\' business, not a static list)', !shortcutHits.length, shortcutHits.join(', '));
  // WCopy.fill must be ONE left-to-right scan: baby names are free text, so a key-by-key replace turns a baby named
  // "{age}" into its age. The body is read from the emitted files; the old body (replacingOccurrences, .replace) goes red.
  [['swift', SWIFT_FILL, /\bstatic func fill\b[\s\S]*?\n    \}\n/, /replacingOccurrences|\.replacing\(|\.replace\(/],
   ['kotlin', KOTLIN_FILL, /\bfun fill\([\s\S]*?\n    \}\n/, /\.replace\(|\.replaceAll\(|replaceFirst\(/]].forEach(([lang, rel, re, bad]) => {
    let t = ''; try { t = rd(rel); } catch (e) { /* absent */ }
    const body = (t.match(re) || [''])[0];
    ok('native source: the emitted fill is one scan, ' + lang + ' (a found fill body with no key-by-key replace)', body.length > 0 && !bad.test(body), body ? (bad.exec(body) || [''])[0] : 'no fill body found in ' + rel);
  });
  const scHits = files.filter((f) => f.startsWith('native-android/') && (/\/shortcuts\.xml$/.test(f) || /android\.app\.shortcuts/.test(readable(f))));
  ok('native source: no shortcuts.xml and no android.app.shortcuts', !scHits.length, scHits.join(', '));
}

/* ---- 6. design pairs ---------------------------------------------------------------------------- */
const PAIRS_BEGIN = '<!-- WIDGET-PAIRS-BEGIN -->', PAIRS_END = '<!-- WIDGET-PAIRS-END -->';
// theme, role, fg token. The background is --surface-2 (the widget ground) except where the role names a fill.
const PAIR_ROWS = [
  ['day', 'soft fill', '--feed-soft'], ['day', 'soft fill', '--diaper-soft'], ['day', 'soft fill', '--note-soft'],
  ['day', 'text on sleep fill', '--on-sleep'], ['day', 'not logged', '--ink-soft'],
  ['night', 'soft fill', '--feed-soft'], ['night', 'soft fill', '--diaper-soft'], ['night', 'soft fill', '--note-soft'],
  ['night', 'stroke', '--feed'], ['night', 'stroke', '--diaper'], ['night', 'stroke', '--note'],
  ['night', 'text on sleep fill', '--on-sleep'], ['night', 'not logged', '--ink-soft'],
];
const pairBg = (role) => (role === 'text on sleep fill' ? '--sleep' : '--surface-2');
function themeBlock(html, start) {
  const a = html.indexOf(start);
  if (a < 0) return null;
  const b = html.indexOf('\n}', a);
  const tokens = {};
  html.slice(a, b < 0 ? undefined : b).replace(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g, (m, k, v) => { tokens[k] = v.trim(); return m; });
  return tokens;
}
function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function wcag(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
function designPairs() {
  section('6. design pairs');
  const html = rd('app/index.html'), doc = rd('DESIGN.md');
  const day = themeBlock(html, ':root{'), night = themeBlock(html, '[data-theme="night"]{');
  ok('design pairs: the day and night token blocks are found in app/index.html', !!day && !!night);
  if (!day || !night) return;
  const resolve = (theme, tok) => {
    let v = (theme === 'night' ? night[tok] : undefined);
    if (v === undefined) v = day[tok];
    for (let n = 0; v && /^var\(/.test(v) && n < 5; n++) {
      const inner = /^var\((--[a-z0-9-]+)/.exec(v)[1];
      v = (theme === 'night' && night[inner] !== undefined) ? night[inner] : day[inner];
    }
    return v ? v.toUpperCase() : v;
  };
  const a = doc.indexOf(PAIRS_BEGIN), b = doc.indexOf(PAIRS_END);
  ok('design pairs: DESIGN.md has the WIDGET-PAIRS markers, once each, in order', a >= 0 && b > a && doc.split(PAIRS_BEGIN).length === 2 && doc.split(PAIRS_END).length === 2);
  if (!(a >= 0 && b > a)) return;
  const rows = doc.slice(a, b).split('\n').map((l) => l.split('|').map((c) => c.trim())).filter((c) => c.length === 8 && c[1] !== 'theme' && !/^-+$/.test(c[1]))
    .map((c) => ({ theme: c[1], role: c[2], token: c[3].replace(/`/g, ''), fg: c[4].replace(/`/g, ''), bg: c[5].replace(/`/g, ''), ratio: c[6] }));
  const absent = PAIR_ROWS.filter(([t, r, k]) => !rows.some((x) => x.theme === t && x.role === r && x.token === k));
  ok('design pairs: every required pair has a row', !absent.length, absent.map((x) => x.join(' ')).join('; '));
  rows.forEach((r) => {
    const name = 'design pairs: ' + r.theme + ' ' + r.role + ' ' + r.token;
    const fg = resolve(r.theme, r.token), bg = resolve(r.theme, pairBg(r.role));
    const want = fg && bg ? (Math.round(wcag(fg, bg) * 100) / 100).toFixed(2) : null;
    ok(name + ' equals the tokens and the WCAG ratio', fg === r.fg.toUpperCase() && bg === r.bg.toUpperCase() && want === r.ratio,
      { token: fg, onBg: bg, ratio: want, doc: [r.fg, r.bg, r.ratio] });
  });
}


/* ---- 8. small widget brand ---------------------------------------------------------------------- */
const COLOUR_BANS = [   // [what, regex]: a system colour, in any spelling, in a file that draws the small widget
  ['a semantic system style (.primary, .secondary, .tertiary, .quaternary)', /\.(primary|secondary|tertiary|quaternary|quinary)\b/],
  ['a named system colour (.white, .black, .gray, .red ... or Color.white)', /\.(white|black|gray|grey|red|orange|yellow|green|mint|teal|cyan|blue|indigo|purple|pink|brown|clear|accentColor)\b/],
  ['UIColor', /\bUIColor\b/],
  ['Color(uiColor:) or Color(.system / .label)', /\bColor\(\s*(uiColor:|\.(system|label|secondaryLabel|tertiaryLabel|separator|link|placeholderText))/],
  ['a system background or label colour name', /\b(systemBackground|secondarySystemBackground|systemGroupedBackground|systemFill|secondaryLabel|tertiaryLabel|labelColor)\b/],
];
const FONT_BANS = [   // every drawing file but BrandFont.swift, whose own last-resort fallback is the one place a system face may be named
  ['a system text style (.font(.footnote), .font(.title3) ...)', /\.font\(\s*\./],
  ['Font.system or .system(size:)', /\b(Font\.system|\.system\(\s*(size|\.))/],
];
const stripSwift = (t) => t.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
function paletteOf(t, which) {
  const m = new RegExp('static let ' + which + ' = WTone\\(([^)]*)\\)').exec(t);
  if (!m) return null;
  const o = {};
  m[1].split(',').forEach((kv) => { const [k, v] = kv.split(':').map((x) => x.trim()); o[k] = v; });
  return o;
}
function smallBrand() {
  section('8. small widget brand');
  const drawing = walkFiles('native-ios/CubbyWidget').filter((f) => /\.swift$/.test(f) && !isGenerated(f));
  ok('small widget: the drawing sources are found (SmallView, BrandFont, the bundle, BoardView, LockView)', ['SmallView.swift', 'BrandFont.swift', 'CubbyWidgetBundle.swift', 'BoardView.swift', 'LockView.swift'].every((n) => drawing.some((f) => f.endsWith('/' + n))), drawing.join(', '));
  const text = {};
  drawing.forEach((f) => { text[f] = stripSwift(rd(f)); });
  COLOUR_BANS.forEach(([what, re]) => {
    const hits = [];
    drawing.forEach((f) => { const g = new RegExp(re.source, 'g'); let m; while ((m = g.exec(text[f]))) hits.push(f.split('/').pop() + ':' + lineOf(text[f], m.index) + ' ' + m[0].trim()); });
    ok('small widget reads no system colour: ' + what, !hits.length, hits.join(', '));
  });
  const small = drawing.find((f) => f.endsWith('/SmallView.swift'));
  const drawn = drawing.filter((f) => !f.endsWith('/BrandFont.swift'));
  const everyHit = (re, say) => drawn.reduce((all, f) => {
    const g = new RegExp(re.source, 'g'); let m;
    while ((m = g.exec(text[f]))) all.push(f.split('/').pop() + ':' + lineOf(text[f], m.index) + (say ? say(m) : ''));
    return all;
  }, []);
  FONT_BANS.forEach(([what, re]) => {
    const hits = everyHit(re);
    ok('small widget reads no system font: ' + what, !hits.length, hits.join(', '));
  });
  // every colour handed to a modifier comes from the palette
  const stray = everyHit(/\.(foregroundStyle|foregroundColor|fill|stroke|strokeBorder|tint)\(\s*(?!palette\.|SmallPalette\()([^)\n]*)/, (m) => ' .' + m[1] + '(' + m[2] + ')');
  ok('small widget colours: every foregroundStyle, fill, stroke and tint argument is the generated palette', !stray.length, stray.join(', '));
  // the provider
  let bundle = ''; try { bundle = stripSwift(rd('native-ios/CubbyWidget/CubbyWidgetBundle.swift')); } catch (e) { /* red below */ }
  const fn = (name) => { const i = bundle.indexOf('func ' + name); if (i < 0) return ''; const j = bundle.indexOf('\n    }', i); return bundle.slice(i, j < 0 ? undefined : j); };
  const ph = fn('placeholder'), snap = fn('snapshot(for'), line = fn('timeline(for');
  ok('small widget provider: placeholder() draws SmallWidget.placeholderModel() (the sample), never the cub alone', /SmallWidget\.placeholderModel\(\)/.test(ph) && !/\.mark\(\)|wordmark|stored\(\)/.test(ph), ph || 'no placeholder() found');
  ok('small widget provider: snapshot() answers context.isPreview with the sample (snapshotModel), not the stored snapshot', /SmallWidget\.snapshotModel\(\s*isPreview:\s*context\.isPreview/.test(snap) && !/\.mark\(\)|wordmark/.test(snap), snap || 'no snapshot(for:) found');
  ok('small widget provider: the snapshot and the timeline draw the buttons the parent picked', /picked:\s*configuration\.picked/.test(snap) && /SmallWidget\.model\([^\n]*picked:\s*configuration\.picked/.test(line), { snap, line });
  ok('small widget: the kind placed widgets already have, now configurable', /AppIntentConfiguration\(\s*kind:\s*CubbyWidgetKinds\.small,\s*intent:\s*SmallConfigIntent\.self/.test(bundle) && /static let [^\n]*\bsmall = "cubby\.small"/.test(rd('native-ios/Shared/Kinds.swift')));
  // every widget: a button only opens Cubby, and nothing else on a face can act
  const acting = everyHit(/\b(Toggle|Link)\s*\(|\bButton\b(?!\(\s*intent:\s*CubbyOpenIntent\()\s*[({]/);
  ok('widgets: every button is CubbyOpenIntent (it only opens Cubby), with no other Button, Link or Toggle', !acting.length, acting.join(', '));
  // medium, large and the Lock Screen
  const part = (from, to) => { const i = bundle.indexOf(from); if (i < 0) return ''; const j = bundle.indexOf(to, i + from.length); return bundle.slice(i, j < 0 ? undefined : j); };
  const bp = part('struct BoardProvider', 'struct BoardEntryView'), lp = part('struct LockProvider', 'struct LockEntryView');
  ok('board widget provider: placeholder() draws the sample and snapshot() answers context.isPreview with it',
    /func placeholder[^\n]*\n\s*BoardEntry\([^\n]*BoardWidget\.sample\(\)/.test(bp) && /BoardWidget\.snapshotModel\(\s*isPreview:\s*context\.isPreview/.test(bp), bp || 'no BoardProvider');
  ok('board widget provider: the snapshot and the timeline draw the button the parent picked',
    /BoardWidget\.snapshotModel\([^\n]*picked:\s*configuration\.picked/.test(bp) && /BoardWidget\.model\([^\n]*picked:\s*configuration\.picked/.test(bp), bp);
  ok('small and board providers: the snapshot and the timeline draw the baby the parent picked (Edit Widget, Baby)',
    /choice:\s*configuration\.choice/.test(snap) && /choice:\s*configuration\.choice/.test(line)
    && /BoardWidget\.snapshotModel\([^\n]*choice:\s*configuration\.choice/.test(bp) && /BoardWidget\.model\([^\n]*choice:\s*configuration\.choice/.test(bp), { snap, line, bp });
  ok('lock widget provider: placeholder() draws the sample and getSnapshot() answers context.isPreview with it',
    /func placeholder[^\n]*\n\s*LockEntry\([^\n]*LockWidget\.sample\(\)/.test(lp) && /LockWidget\.snapshotModel\(\s*isPreview:\s*context\.isPreview/.test(lp), lp || 'no LockProvider');
  ok('widgets: cubby.medium takes medium and large, cubby.lock the three accessories, and the bundle lists all three widgets',
    /AppIntentConfiguration\(\s*kind:\s*CubbyWidgetKinds\.medium,\s*intent:\s*BoardConfigIntent\.self/.test(bundle)
    && /StaticConfiguration\(\s*kind:\s*CubbyWidgetKinds\.lock\b/.test(bundle)
    && /supportedFamilies\(\[\.systemMedium, \.systemLarge\]\)/.test(bundle)
    && /supportedFamilies\(\[\.accessoryRectangular, \.accessoryInline, \.accessoryCircular\]\)/.test(bundle)
    && /CubbySmallWidget\(\)\s*CubbyBoardWidget\(\)\s*CubbyLockWidget\(\)/.test(bundle));
  let words = ''; try { words = stripSwift(rd('native-ios/Shared/BoardWidget.swift')); } catch (e) { /* red below */ }
  const lockWords = words.slice(Math.max(0, words.indexOf('struct LockLine')));
  ok('lock widget: nothing about illness or pregnancy is read for it',
    words.includes('struct LockLine') && !/healthOpen|pregnan/i.test(lockWords), (/healthOpen|pregnan\w*/i.exec(lockWords) || ['no LockLine found'])[0]);
  // tinted and vibrant: the system recolours the widget
  ok('small widget tinted: the cub stays a face (desaturated on iOS 18), not a solid blob',
    !!small && /if #available\(iOS 18\.0, \*\) \{\s*image\.widgetAccentedRenderingMode\(\.desaturated\)/.test(text[small]));
  ok('small widget tinted and vibrant: the night words are drawn whenever the system recolours the widget',
    !!small && /scheme == \.dark \|\| mode != \.fullColor \? WPalette\.night : WPalette\.day/.test(text[small]) && !/SmallPalette\(scheme\)\.(ink|inkSoft|feed)\b/.test(text[small]));
  // the palette equals the app's tokens, read here a second way
  const html = rd('app/index.html'), gen = rd(SWIFT_FILL);
  const day = themeBlock(html, ':root{'), night = themeBlock(html, '[data-theme="night"]{');
  const res = (theme, tok) => {
    let v = theme === 'night' && night[tok] !== undefined ? night[tok] : day[tok];
    for (let n = 0; v && /^var\(/.test(v) && n < 5; n++) { const inner = /^var\((--[a-z0-9-]+)/.exec(v)[1]; v = theme === 'night' && night[inner] !== undefined ? night[inner] : day[inner]; }
    return v ? v.toUpperCase().replace('#', '0x') : v;
  };
  [['ground', '--surface-2'], ['ink', '--ink'], ['inkSoft', '--ink-soft']].concat(
    ...['feed', 'sleep', 'diaper', 'pump', 'note'].map((c) => [[c, '--' + c], [c + 'Ink', '--' + c + '-ink'], [c + 'Soft', '--' + c + '-soft']])).forEach(([role, tok]) => {
    ['day', 'night'].forEach((th) => {
      const p = paletteOf(gen, th);
      const want = res(th, tok), have = p && p[role] ? p[role].replace('0x', '0x').toUpperCase().replace('0X', '0x') : null;
      ok('widget palette: ' + th + ' ' + role + ' equals app/index.html ' + tok, !!want && have === want, { app: want, widget: have });
    });
  });
  const fam = (tok) => { const m = new RegExp(tok + ":'([^']+)'").exec(html); return m ? m[1] : null; };
  ok('widget palette: WFace is the app\'s --font-display and --font-body', gen.includes('static let display = "' + fam('--font-display') + '"') && gen.includes('static let body = "' + fam('--font-body') + '"'));
  // the faces and the cub are bundled, with their licence
  let plist = ''; try { plist = rd('native-ios/CubbyWidget/Info.plist'); } catch (e) { /* red below */ }
  const fonts = ['Fraunces.ttf', 'NunitoSans.ttf'];
  ok('widget fonts: Info.plist lists UIAppFonts with both faces', /<key>UIAppFonts<\/key>/.test(plist) && fonts.every((f) => plist.includes('<string>' + f + '</string>')), plist ? 'UIAppFonts or a font file name missing' : 'Info.plist unreadable');
  fonts.forEach((f) => {
    let b = null; try { b = fs.readFileSync(path.join(ROOT, 'native-ios/CubbyWidget/Fonts', f)); } catch (e) { /* red below */ }
    ok('widget fonts: ' + f + ' is a TrueType file the extension bundles', !!b && b.length > 50000 && b.readUInt32BE(0) === 0x00010000, b ? 'not a TrueType sfnt' : 'missing');
  });
  let ofl = ''; try { ofl = rd('native-ios/CubbyWidget/Fonts/OFL.txt'); } catch (e) { /* red below */ }
  ok('widget fonts: OFL.txt carries the licence and both copyright lines', /SIL OPEN FONT LICENSE Version 1\.1/.test(ofl) && /Fraunces Project Authors/.test(ofl) && /Nunito Sans Project Authors/.test(ofl));
  let cub = null; try { cub = fs.readFileSync(path.join(ROOT, 'native-ios/CubbyWidget/Assets.xcassets/CubbyCub.imageset/cub.png')); } catch (e) { /* red below */ }
  ok('widget cub: the one brand cub is in the extension\'s asset catalog (a PNG)', !!cub && cub.length > 20000 && cub.toString('latin1', 1, 4) === 'PNG', cub ? 'not a PNG' : 'missing');
  // the gallery words are the spec's, character for character
  const spec = rd('docs/superpowers/specs/2026-11-16-home-screen-widgets-design.md');
  const copy = JSON.parse(rd('docs/widgets/widget-copy.json'));
  const m = /small "Last feed" \/ "([^"]+)"/.exec(spec);
  ok('gallery: the small widget\'s description is the spec\'s (section 8, Gallery row)', !!m && copy.strings['gallery.smallDesc'].text === m[1], { spec: m && m[1], copy: copy.strings['gallery.smallDesc'].text });
  ok('gallery: small.sampleName and small.sampleClock exist, so the sample is copy, not a literal', !!copy.strings['small.sampleName'] && !!copy.strings['small.sampleClock']);
}

/* ---- 9. the long-press menu --------------------------------------------------------------------- */
/* Dynamic items only (section 6 bans a static list), so the base items exist only if native code sets them: at every
 * launch, and again after every wipe. */
function longPressMenu() {
  section('9. long-press menu');
  const read = (rel) => { try { return stripSwift(rd(rel)); } catch (e) { return ''; } };
  const plugin = read('native-ios/App/CubbyWidgetPlugin.swift'), bridge = read('native-ios/Shared/WidgetBridge.swift'), menu = read('native-ios/Shared/Shortcuts.swift');
  const fn = (t, name) => { const i = t.indexOf('func ' + name); if (i < 0) return ''; const j = t.indexOf('\n    }', i); return t.slice(i, j < 0 ? undefined : j); };
  const load = fn(plugin, 'load()');
  ok('menu: the plugin\'s load() reconciles, so every launch sets the menu', /widgets\.reconcile\(\)/.test(load), load || 'no load() found');
  const rec = fn(bridge, 'reconcile()');
  ok('menu: reconcile() starts from the base items and always sets the menu (no store, no App Group, nothing held)',
    /var items = WidgetShortcuts\.baseItems/.test(rec) && /sink\.set\(items\)/.test(rec) && !/return\b/.test(rec), rec || 'no reconcile() found');
  const clr = fn(bridge, 'clear()');
  ok('menu: clear() sets the base items before it wipes the store', clr.indexOf('sink.set(WidgetShortcuts.baseItems)') >= 0 && clr.indexOf('sink.set(WidgetShortcuts.baseItems)') < clr.indexOf('clearAll()'), clr || 'no clear() found');
  ok('menu: nothing empties the menu', !/sink\.set\(\[\]\)/.test(bridge + plugin) && !/shortcutItems\s*=\s*(\[\]|nil)/.test(bridge + plugin));
  ok('menu: every item is handed to the system with its icon', /icon: systemIcon\b/.test(menu) && /case \.symbol\(let name\): return UIApplicationShortcutIcon\(systemImageName: name\)/.test(menu)
    && /case \.image\(let name\): return UIApplicationShortcutIcon\(templateImageName: name\)/.test(menu) && /items\.map\(\\\.system\)/.test(plugin));
  const copy = JSON.parse(rd('docs/widgets/widget-copy.json'));
  const images = (copy.menu || {}).images || {};
  let configure = ''; try { configure = rd('tools/cap_ios_configure.rb'); } catch (e) { /* red below */ }
  ok('menu: the nappy is the app\'s own glyph, written into the App\'s asset catalog by configure', images.diaper === 'CubbyNappy' && !((copy.menu || {}).symbols || {}).diaper
    && /\[File\.join\(WN_IOS, 'App', 'Assets\.xcassets'\),[^\n]*\]\.each do \|catalog\|/.test(configure) && /system\('python3', File\.join\(ROOT, 'tools', 'gen_widget_nappy\.py'\), catalog/.test(configure));
  const base = ((copy.menu || {}).base || []).map((r) => r.key);
  ok('menu: the base items are Add a note and Add a health log', sameObj(base, ['note', 'health']) && copy.strings['shortcut.note'].text === 'Add a note' && copy.strings['shortcut.health'].text === 'Add a health log', base);
  const max = /static let menuMax = (\d+)/.exec(menu);
  ok('menu: four items at most, the snapshot\'s shortcutsMax baby buttons and then Add a note', !!max && +max[1] === 4 && copy.rules.shortcutsMax + 1 === 4
    && /min\(WRules\.shortcutsMax \+ 1, menuMax\)/.test(menu), { swift: max && max[1], rules: copy.rules.shortcutsMax });
}

/* ---- self-test ---------------------------------------------------------------------------------- */
const edit = (rel, fn) => [rel, fn];
const jsonEdit = (fn) => edit('docs/widgets/widget-copy.json', (s) => { const o = JSON.parse(s); fn(o); return JSON.stringify(o, null, 2); });
const PLANTS = [
  ['a) a space appended to app/since-rules.js', 'generated files are fresh', [edit('app/since-rules.js', (s) => s + ' ')]],
  ['b) an em-dash in status.lastFeed', 'no em-dash', [jsonEdit((o) => { o.strings['status.lastFeed'].text = 'Last \u2014 feed'; })]],
  ['c) "Last Feed" capitalised', 'sentence case', [jsonEdit((o) => { o.strings['status.lastFeed'].text = 'Last Feed'; })]],
  ['d) "Time for a nap" in line.notSaved', 'no banned phrase', [jsonEdit((o) => { o.strings['line.notSaved'].text = 'Time for a nap'; })]],
  ['e) a question mark in lock.woke', 'no question mark on the lock screen', [jsonEdit((o) => { o.strings['lock.woke'].text = 'woke {time}?'; })]],
  ['f) status.lastFeed marked ios only', 'every one-platform key', [jsonEdit((o) => { o.strings['status.lastFeed'].platforms = ['ios']; })]],
  ['g) perBaby:true removed from the Health row', 'health is per baby', [edit('app/index.html', (s) => s.replace("widget:{go:'health', perBaby:true,", "widget:{go:'health',"))]],
  ['h) {baby} in header.updated', 'only the six placeholders', [jsonEdit((o) => { o.strings['header.updated'].text = 'Updated {baby}'; })]],
  ['i) "total" removed from banned', 'banned equals the contract list', [jsonEdit((o) => { o.banned = o.banned.filter((b) => b !== 'total'); })]],
  ['m) twins.moment.year1 deleted', 'moment keys', [jsonEdit((o) => { delete o.strings['twins.moment.year1']; })]],
  ['j) staleMs 21600001 without regenerating', 'fixtures: widget-fixtures.json exists and its source', [jsonEdit((o) => { o.rules.staleMs = 21600001; })]],
  ['k) a hand-written expectation changed: Asleep now to Asleep', 'case medium-a-asleep-now agrees', [jsonEdit((o) => { o.cases.find((c) => c.name === 'medium-a-asleep-now').expect.rows[1].value = 'Asleep'; })]],
  ['l) the fixtures file says tz Europe/London', 'fixtures: tz is UTC', [edit('docs/widgets/widget-fixtures.json', (s) => s.replace('"tz": "UTC"', '"tz": "Europe/London"'))]],
  ['n) "Say Hello" in app.healthSwitched (a word of a label is not a label)', 'sentence case', [jsonEdit((o) => { o.strings['app.healthSwitched'].text = 'Your widget now says Say Hello until {name} is better.'; })], true],
  ['n2) "Say Feed": every word is a label word but the run is no label', 'sentence case', [jsonEdit((o) => { o.strings['app.healthSwitched'].text = 'Your widget now says Say Feed until {name} is better.'; })], true],
  ['q) `export async function z(){}` planted in since-rules.mjs (the strip cannot read it)', 'generate() runs', [edit('workers/shared/since-rules.mjs', (s) => s + 'export async function z() {}\n')]],
  ['r) a new exported function missing from FN_NAMES', 'generate() runs', [edit('workers/shared/since-rules.mjs', (s) => s + 'export function extra() {}\n')]],
  ['s) the hand-written asleep lock line gets its name back (what the model must not do again)', 'case lock-rect agrees', [jsonEdit((o) => { o.cases.find((c) => c.name === 'lock-rect').expect.rows[1].label = 'Robin \u00b7 asleep since 2:40 AM'; })]],
  ['o) a case with its hand-written expect removed', 'case medium-a-asleep-now agrees', [jsonEdit((o) => { delete o.cases.find((c) => c.name === 'medium-a-asleep-now').expect; })], true],
  // A companion that must PASS: the whole label "Say it" mid-sentence in config prose is still exempt. Without it,
  // the plant above could be red because the matcher got stricter than intended.
  ['p) the whole label "Say it" mid-sentence in a config string still passes', null, [jsonEdit((o) => { o.strings['config.description'].text += ' Tap Say it to talk.'; })], true],
];
// ---- native source and design pairs (plan 1 Task 6)
const SW = 'native-ios/CubbyWidget/Plant.swift', KT = 'native-android/app/src/main/java/com/littlecubby/app/widget/Plant.kt', XM = 'native-android/app/src/main/res/xml/plant.xml';
const addFile = (rel, body) => edit(rel, () => body);
const LIT_PLANTS = [   // each literal matcher gets its own tree and must be the one that catches it
  ['Text("', SW, 'struct V { var body: some View { Text("Last feed") } }'],
  ['Text(verbatim: "', SW, 'struct V { var body: some View { Text(verbatim: "Last feed") } }'],
  ['Button("', SW, 'struct V { var body: some View { Button("Feed") { } } }'],
  ['Label("', SW, 'struct V { var body: some View { Label("Feed", systemImage: "x") } }'],
  ['.configurationDisplayName("', SW, 'let c = StaticConfiguration(kind: "k", provider: P()) { _ in V() }.configurationDisplayName("Feed")'],
  ['.description("', SW, 'let c = StaticConfiguration(kind: "k", provider: P()) { _ in V() }.description("When your baby last fed")'],
  ['title: LocalizedStringResource = "', SW, 'struct I { static var title: LocalizedStringResource = "Start sleep" }'],
  ['@Parameter(title: "', SW, 'struct I { @Parameter(title: "Baby") var baby: String }'],
  ['DisplayRepresentation(title: "', SW, 'let d = DisplayRepresentation(title: "Baby")'],
  ['Glance Text("', KT, 'fun f() { Text("Last feed") }'],
  ['Glance text = "', KT, 'fun f() { Text(text = "Last feed", style = s) }'],
  ['android:label="', XM, '<appwidget-provider android:label="Last feed" />'],
  ['android:description="', XM, '<appwidget-provider android:description="When your baby last fed" />'],
  // the long-press shortcut APIs (native plugin brief T0): their titles come from WCopy, never a literal
  ['localizedTitle: "', SW, 'let i = UIApplicationShortcutItem(type: t, localizedTitle: "Log a feed")'],
  ['localizedSubtitle: "', SW, 'let i = UIApplicationShortcutItem(type: t, localizedTitle: WCopy.shortcutFeed, localizedSubtitle: "Now", icon: nil)'],
  ['setShortLabel("', KT, 'val b = ShortcutInfoCompat.Builder(ctx, id).setShortLabel("Feed")'],
  ['setLongLabel("', KT, 'val b = ShortcutInfoCompat.Builder(ctx, id).setLongLabel("Log a feed")'],
  ['setDisabledMessage("', KT, 'fun off(m: ShortcutManager) { m.disableShortcuts(listOf(id), "Sign in again") }; val b = ShortcutInfoCompat.Builder(ctx, id).setDisabledMessage("Sign in again")'],
  // the same surfaces through their other call shapes: a mutable item's title as a property, the disabled message
  // passed straight to ShortcutManager.disableShortcuts(ids, msg) or ShortcutManagerCompat.disableShortcuts(ctx, ids, msg)
  ['localizedTitle = "', SW, 'let i = UIMutableApplicationShortcutItem(type: t, localizedTitle: WCopy.text("shortcut.feed") ?? ""); i.localizedTitle = "Log a feed"'],
  ['localizedSubtitle = "', SW, 'let i = UIMutableApplicationShortcutItem(type: t, localizedTitle: WCopy.text("shortcut.feed") ?? ""); i.localizedSubtitle = "Now"'],
  ['disableShortcuts(ids, "', KT, 'fun off(m: ShortcutManager) { m.disableShortcuts(listOf("go-feed"), "Sign in again") }'],
  ['disableShortcuts(ctx, ids, "', KT, 'fun off(ctx: Context) { ShortcutManagerCompat.disableShortcuts(ctx, listOf("go-feed", "go-sleep"), "Sign in again") }'],
];
LIT_PLANTS.forEach(([name, rel, body], n) => {
  PLANTS.push(['s' + (n + 1) + ') a literal in ' + name, 'native source: no string literal in ' + name, [addFile(rel, body + '\n')]]);
});
PLANTS.push(
  ['t) a struct LogFeedIntent: AppIntent', 'native source: no App Intent outside the allowlist', [addFile(SW, 'struct LogFeedIntent: AppIntent { func perform() async throws -> some IntentResult { .result() } }\n')]],
  ['u) a class LogFeedCallback : ActionCallback', 'native source: no ActionCallback', [addFile(KT, 'class LogFeedCallback : ActionCallback { }\n')]],
  ['v) UIApplicationShortcutItems in a native-ios plist', 'native source: no UIApplicationShortcutItems', [addFile('native-ios/CubbyWidget/Info.plist', '<plist><dict><key>UIApplicationShortcutItems</key><array/></dict></plist>\n')]],
  ['v2) UIApplicationShortcutItems in tools/cap_ios_configure.rb', 'native source: no UIApplicationShortcutItems', [edit('tools/cap_ios_configure.rb', (t) => t + '\n# UIApplicationShortcutItems\n')]],
  ['w) native-android/.../res/xml/shortcuts.xml', 'native source: no shortcuts.xml', [addFile('native-android/app/src/main/res/xml/shortcuts.xml', '<shortcuts />\n')]],
  ['x) one DESIGN.md hex changed (night on-sleep ink #1A1614 to #1A1615)', 'design pairs: night text on sleep fill --on-sleep', [edit('DESIGN.md', (t) => t.replace('| #1A1614 | #8E97D4 |', '| #1A1615 | #8E97D4 |'))]],
  ['x2) one DESIGN.md ratio changed (night strokes --feed 6.82 to 6.83)', 'design pairs: night stroke --feed', [edit('DESIGN.md', (t) => t.replace('| #E0A655 | #2E2722 | 6.82 |', '| #E0A655 | #2E2722 | 6.83 |'))]],
  ['x3) the night on-sleep row deleted', 'design pairs: every required pair has a row', [edit('DESIGN.md', (t) => t.replace(/^\| night \| text on sleep fill .*\n/m, ''))]],
  ['y3) the old key-by-key fill written into Generated.swift', 'native source: the emitted fill is one scan, swift', [edit(SWIFT_FILL, (t) => t.replace(/static func fill[\s\S]*?\n    \}\n/, 'static func fill(_ s: String, _ args: [String: String]) -> String {\n        var out = s\n        for (k, v) in args { out = out.replacingOccurrences(of: "{" + k + "}", with: v) }\n        return out\n    }\n'))]],
  ['y4) the old key-by-key fill written into Generated.kt', 'native source: the emitted fill is one scan, kotlin', [edit(KOTLIN_FILL, (t) => t.replace(/fun fill\([\s\S]*?\n    \}\n/, 'fun fill(s: String, args: Map<String, String>): String {\n        var out = s\n        for ((k, v) in args) out = out.replace("{" + k + "}", v)\n        return out\n    }\n'))]],
  ['y) WCopy.statusLastFeed edited in Generated.swift', 'generated files are fresh: native-ios', [edit('native-ios/CubbyWidget/Generated.swift', (t) => t.replace('static let statusLastFeed = "', 'static let statusLastFeed = "X'))]],
  ['y2) w_status_last_feed edited in widget_strings.xml', 'generated files are fresh: native-android/app/src/main/res', [edit('native-android/app/src/main/res/values/widget_strings.xml', (t) => t.replace('name="w_status_last_feed">', 'name="w_status_last_feed">X'))]],
  ['z) the "status.lastFeed" entry removed from Generated.kt byKey', 'kotlin byKey', [edit('native-android/app/src/main/java/com/littlecubby/app/widget/Generated.kt', (t) => t.replace(/^ {8}"status\.lastFeed" to .*\n/m, ''))]],
  // Companion that must PASS: the allowed shapes are not tripped by the same matchers.
  // OLD escaping: the edge spaces of names.and written as plain spaces. generated-files-are-fresh also fails, which is
  // why the check under test is matched by name, and the companion below regenerates so only the escaping can differ.
  ['z3) names.and written with plain edge spaces (the old escaping), which aapt2 trims', 'android strings: after aapt2', [edit('native-android/app/src/main/res/values/widget_strings.xml', (t) => t.replace('\\u0020and\\u0020', ' and '))]],
  ['z4) a copy string with no edge space is generated unchanged and passes', null, [jsonEdit((o) => { o.strings['gallery.smallTitle'].text = "Last feed, it's \"fine\" & <ok>"; })], true],
  // Addition D: one plant per source, each caught by its own line.
  ['D1) "dose" in app.lockHideHelp (the copy file, regenerated)', 'no dose or medicine wording in docs/widgets/widget-copy.json', [jsonEdit((o) => { o.strings['app.lockHideHelp'].text = 'The widget will show Cubby, never a dose.'; })], true],
  ['D2) "Calpol" in a comment of Generated.swift', 'no dose or medicine wording in native-ios/CubbyWidget/Generated.swift', [edit('native-ios/CubbyWidget/Generated.swift', (t) => t + '// Calpol\n')]],
  ['D3) "Medication" in Generated.kt', 'no dose or medicine wording in native-android/app/src/main/java/com/littlecubby/app/widget/Generated.kt', [edit('native-android/app/src/main/java/com/littlecubby/app/widget/Generated.kt', (t) => t + '// Medication\n')]],
  ['D4) "Vitamin D" (a name the app knows, from its medName literal) in widget_strings.xml', 'no dose or medicine wording in native-android/app/src/main/res/values/widget_strings.xml', [edit('native-android/app/src/main/res/values/widget_strings.xml', (t) => t.replace('</resources>', '<!-- Vitamin D -->\n</resources>'))]],
  ['D5) the Measure label renamed Meds', 'no dose or medicine wording in QUICK_ACTIONS labels', [edit('app/index.html', (s) => s.replace("label:'Measure',", "label:'Meds',"))]],
  ['D6) the medName literals and the Medicine name placeholder gone', 'the app\'s medicine names are found', [edit('app/index.html', (s) => s.replace(/\bmedName:\s*'/g, 'medName:"').replace('placeholder="e.g. Infant paracetamol"', 'placeholder=""'))]],
  ['D7) amoxicillin no longer named anywhere in app/index.html', 'every MED_NAMES medicine is one app/index.html names', [edit('app/index.html', (s) => s.replace(/amoxicillin/gi, 'antibiotic'))]],
  ['D8) "gripe water" (a name the app\'s answers know) in a comment of Generated.swift', 'no dose or medicine wording in native-ios/CubbyWidget/Generated.swift', [edit('native-ios/CubbyWidget/Generated.swift', (t) => t + '// gripe water\n')]],
  ['D9) "Tylenol" (a brand) in Generated.kt', 'no dose or medicine wording in native-android/app/src/main/java/com/littlecubby/app/widget/Generated.kt', [edit('native-android/app/src/main/java/com/littlecubby/app/widget/Generated.kt', (t) => t + '// Tylenol\n')]],
  ['D10) simethicone no longer named in app/ask-data.json', 'every MED_NAMES_ASK medicine is one app/ask-data.json names', [edit('app/ask-data.json', (s) => s.replace(/simethicone/gi, 'wind drops'))]],
  // The shortcut copy (native plugin brief T0): voice and dose rules reach the shortcut.* strings, the shortcut APIs are
  // fenced in the SceneDelegate heredoc too, and both generated lookups carry every shortcut key.
  ['SC1) "dose" inside shortcut.feed (regenerated)', 'no dose or medicine wording in docs/widgets/widget-copy.json', [jsonEdit((o) => { if (o.strings['shortcut.feed']) o.strings['shortcut.feed'].text = 'Log a dose'; })], true],
  ['SC2) an em-dash inside shortcut.sleep (regenerated)', 'no em-dash', [jsonEdit((o) => { if (o.strings['shortcut.sleep']) o.strings['shortcut.sleep'].text = 'Log \u2014 sleep'; })], true],
  ['SC3) a localizedTitle literal inside the SceneDelegate heredoc of tools/cap_ios_configure.rb', 'native source: no string literal in localizedTitle: "', [edit('tools/cap_ios_configure.rb', (t) => t.replace(/\nSWIFT\n/, '\n  let i = UIApplicationShortcutItem(type: t, localizedTitle: "Log a feed")\nSWIFT\n'))]],
  ['SC4) the SceneDelegate heredoc renamed, so the fence would read nothing', 'native source: the SceneDelegate heredoc is found', [edit('tools/cap_ios_configure.rb', (t) => t.replace("SCENEDELEGATE_SRC = <<~'SWIFT'", "SCENE_SRC = <<~'SWIFT'"))]],
  ['SC5) the shortcut.feed case dropped from WCopy.text in Generated.swift', 'swift WCopy.text', [edit(SWIFT_FILL, (t) => t.replace(/^ +case "shortcut\.feed": .*\n/m, ''))]],
  ['SC6) the shortcut.feed entry dropped from byKey in Generated.kt', 'kotlin byKey', [edit(KOTLIN_FILL, (t) => t.replace(/^ {8}"shortcut\.feed" to .*\n/m, ''))]],
  ['SC7) shortcut APIs fed from WCopy pass, in native source and in the heredoc', null, [
    addFile(SW, 'let i = UIApplicationShortcutItem(type: "go-" + a.key, localizedTitle: WCopy.text("shortcut." + a.key) ?? a.label, localizedSubtitle: nil, icon: nil)\n'),
    addFile(KT, 'val b = ShortcutInfoCompat.Builder(ctx, "go-" + a.key).setShortLabel(a.label).setLongLabel(ctx.getString(WCopy.byKey["shortcut." + a.key] ?: 0))\n'
      + 'fun off(ctx: Context, m: ShortcutManager) { m.disableShortcuts(listOf("go-feed"), ctx.getString(WCopy.byKey["shortcut.off"] ?: 0)); ShortcutManagerCompat.disableShortcuts(ctx, listOf("go-feed", "go-sleep"), ctx.getString(R.string.w_off)) }\n'),
    addFile(SW.replace(/\.swift$/, 'Mutable.swift'), 'let i = UIMutableApplicationShortcutItem(type: "go-" + a.key, localizedTitle: a.label); i.localizedTitle = WCopy.text("shortcut." + a.key) ?? a.label; i.localizedSubtitle = nil\n'),
    edit('tools/cap_ios_configure.rb', (t) => t.replace(/\nSWIFT\n/, '\n  // OpenRouter only; titles come from WCopy\nSWIFT\n'))]],
  ['z2) allowed shapes pass: WCopy references, @string/ labels, NapIntent, NapActionCallback', null, [
    addFile(SW, 'struct V { var body: some View { Text(WCopy.statusLastFeed); Button(intent: CubbyOpenIntent(action: go, baby: nil)) { Label(WCopy.statusLastFeed, systemImage: "x") } } }\nstruct NapIntent: AppIntent { }\n'),
    addFile(KT, 'fun f() { Text(WCopy.statusLastFeed) }\nclass NapActionCallback : ActionCallback { }\n'),
    addFile(XM, '<appwidget-provider android:label="@string/w_gallery_small_title" android:description="@string/w_gallery_small_desc" />\n')]],
);


// ---- the small widget's brand: each guard gets a tree that breaks only it (CEO, 13 Dec: the 49.1 gallery showed a white
// tile with the bare word Cubby in the system font)
const SMALLV = 'native-ios/CubbyWidget/SmallView.swift', BUNDLE = 'native-ios/CubbyWidget/CubbyWidgetBundle.swift';
const BOARDV = 'native-ios/CubbyWidget/BoardView.swift', LOCKV = 'native-ios/CubbyWidget/LockView.swift';
const sub = (rel, from, to) => edit(rel, (t) => { if (!t.includes(from)) throw new Error('plant anchor not found in ' + rel + ': ' + from); return t.replace(from, to); });
PLANTS.push(
  ['B1) .foregroundStyle(.secondary) in SmallView', 'small widget reads no system colour: a semantic system style', [sub(SMALLV, '.foregroundStyle(palette.inkSoft)', '.foregroundStyle(.secondary)')]],
  ['B2) Color.white in SmallView', 'small widget reads no system colour: a named system colour', [sub(SMALLV, 'struct SmallWidgetGround: View {', 'let planted = Color.white\nstruct SmallWidgetGround: View {')]],
  ['B3) Color(uiColor: .systemBackground) in the widget bundle', 'small widget reads no system colour: Color(uiColor:)', [sub(BUNDLE, '{ SmallWidgetGround() }', '{ Color(uiColor: .systemBackground) }')]],
  ['B3b) UIColor.label in SmallView', 'small widget reads no system colour: UIColor', [sub(SMALLV, 'struct SmallWidgetGround: View {', 'let planted = UIColor.label\nstruct SmallWidgetGround: View {')]],
  ['B4) a system text style, .font(.footnote), in SmallView', 'small widget reads no system font: a system text style', [sub(SMALLV, '.brandFont(.body, 12, weight: 800, scales: .footnote)', '.font(.footnote)')]],
  ['B5) .system(size: 34, design: .rounded) in SmallView', 'small widget reads no system font: Font.system', [sub(SMALLV, 'struct SmallWidgetGround: View {', 'let planted = Font.system(size: 34, design: .rounded)\nstruct SmallWidgetGround: View {')]],
  ['B6) a colour that is not the palette handed to foregroundStyle', 'small widget colours: every foregroundStyle', [sub(SMALLV, '.foregroundStyle(palette.ink)', '.foregroundStyle(Color(hex: 0x123456))')]],
  ['B7) placeholder() back to the cub alone', 'small widget provider: placeholder()', [sub(BUNDLE, 'SmallWidget.placeholderModel()', 'SmallWidget.mark()')]],
  ['B8) snapshot() ignoring context.isPreview', 'small widget provider: snapshot()', [sub(BUNDLE, 'SmallWidget.snapshotModel(isPreview: context.isPreview, stored: stored(), picked: configuration.picked, now: now, choice: configuration.choice)', 'SmallWidget.model(stored(), picked: configuration.picked, now: now)')]],
  ['B9) the app changes --surface-2 and nobody regenerates the widget (palette drift)', 'widget palette: day ground equals app/index.html --surface-2', [sub('app/index.html', '--surface-2:#FBF7EF;', '--surface-2:#FBF7EE;')]],
  ['B10) the night ink hand-edited in Generated.swift', 'widget palette: night ink equals app/index.html --ink', [sub('native-ios/CubbyWidget/Generated.swift', 'ink: 0xF2EADF', 'ink: 0xFFFFFF')]],
  ['B11) UIAppFonts removed from the extension Info.plist', 'widget fonts: Info.plist lists UIAppFonts', [sub('native-ios/CubbyWidget/Info.plist', '<key>UIAppFonts</key>', '<key>UIAppFontsX</key>')]],
  ['B12) the OFL file loses a copyright line', 'widget fonts: OFL.txt carries the licence', [sub('native-ios/CubbyWidget/Fonts/OFL.txt', 'Nunito Sans Project Authors', 'Someone Else')]],
  ['B13) the gallery description back to "a tap to open Cubby"', 'gallery: the small widget\'s description is the spec\'s', [jsonEdit((o) => { o.strings['gallery.smallDesc'].text = 'When your baby last fed, and a tap to open Cubby.'; })], true],
  ['B14) the spec\'s own line edited (a copy change must start there)', 'gallery: the small widget\'s description is the spec\'s', [sub('docs/superpowers/specs/2026-11-16-home-screen-widgets-design.md', 'and a tap to log the next one."; lock', 'and a tap to log it."; lock')]],
  ['B15) the cub left to the system on a tinted screen', 'small widget tinted: the cub stays a face', [sub(SMALLV, 'image.widgetAccentedRenderingMode(.desaturated)', 'image')]],
  ['B16) day words kept when the system recolours', 'small widget tinted and vibrant: the night words', [sub(SMALLV, ' || mode != .fullColor ? WPalette.night', ' ? WPalette.night')]],
  ['I1) CubbyOpenIntent declared by hand in another file', 'native source: no App Intent outside the allowlist', [addFile(SW, 'struct CubbyOpenIntent: AppIntent { }\n')]],
  ['I2) a second intent in the Edit Widget file', 'native source: no App Intent outside the allowlist', [sub('native-ios/CubbyWidget/GeneratedConfig.swift', 'struct SmallConfigIntent:', 'struct LogFeedIntent: AppIntent { }\nstruct SmallConfigIntent:')]],
  ['I3) the open intent\'s perform() writes', 'open-only intent: it opens the app', [sub('native-ios/Shared/GeneratedOpenIntent.swift', 'OpenRouter.button(key: action, baby: baby)\n', 'OpenRouter.button(key: action, baby: baby)\n        WidgetStore.shared()?.clearAll()\n')]],
  ['I4) the open intent stops opening the app', 'open-only intent: it opens the app', [sub('native-ios/Shared/GeneratedOpenIntent.swift', 'openAppWhenRun: Bool = true', 'openAppWhenRun: Bool = false')]],
  ['I5) OpenRouter.button writes', 'open-only intent: OpenRouter.button writes nothing', [sub('native-ios/Shared/OpenRouter.swift', 'pendingWidget = WidgetTap(baby: baby, go: target)', 'UserDefaults.standard.set(key, forKey: "last")\n        pendingWidget = WidgetTap(baby: baby, go: target)')]],
  ['B17) the timeline ignoring the picked buttons', 'small widget provider: the snapshot and the timeline draw', [sub(BUNDLE, 'SmallWidget.model(snap, picked: configuration.picked, now: $0, calendar: cal, choice: configuration.choice)', 'SmallWidget.model(snap, now: $0, calendar: cal)')]],
  ['B18) the widget given a new kind, orphaning the ones on home screens', 'small widget: the kind placed widgets already have', [sub(BUNDLE, 'kind: CubbyWidgetKinds.small', 'kind: "cubby.small2"')]],
  ['B19) a button stroked in a system colour', 'small widget colours: every foregroundStyle', [sub(SMALLV, '.strokeBorder(palette.buttonStroke(button.key)', '.strokeBorder(Color(hex: 0x123456)')]],
  ['B20) a system colour in BoardView', 'small widget reads no system colour: a semantic system style', [sub(BOARDV, '.foregroundStyle(palette.ink)', '.foregroundStyle(.primary)')]],
  ['B21) a system font in LockView', 'small widget reads no system font: a system text style', [sub(LOCKV, 'var body: some View { Text(model.inline) }', 'var body: some View { Text(model.inline).font(.footnote) }')]],
  ['B22) a button on the board that is not the open intent', 'widgets: every button is CubbyOpenIntent', [sub(BOARDV, 'Button(intent: CubbyOpenIntent(action: button.action ?? button.key, baby: button.baby ?? model.baby))', 'Button(intent: LogFeedIntent())')]],
  ['B23) a link on a Lock Screen face', 'widgets: every button is CubbyOpenIntent', [sub(LOCKV, 'var body: some View { Text(model.inline) }', 'var body: some View { Link("", destination: model.url) }')]],
  ['B24) the board placeholder reading stored data', 'board widget provider: placeholder()', [sub(BUNDLE, 'model: BoardWidget.sample())', 'model: BoardWidget.model(stored(), now: Date()))')]],
  ['B25) the board timeline ignoring the picked button', 'board widget provider: the snapshot and the timeline', [sub(BUNDLE, 'BoardWidget.model(snap, picked: configuration.picked, now: $0, calendar: cal, choice: configuration.choice)', 'BoardWidget.model(snap, now: $0, calendar: cal)')]],
  ['B29) the small timeline ignoring the baby the parent picked', 'small and board providers: the snapshot and the timeline draw the baby', [sub(BUNDLE, 'SmallWidget.model(snap, picked: configuration.picked, now: $0, calendar: cal, choice: configuration.choice)', 'SmallWidget.model(snap, picked: configuration.picked, now: $0, calendar: cal)')]],
  ['B30) the board snapshot ignoring the baby the parent picked', 'small and board providers: the snapshot and the timeline draw the baby', [sub(BUNDLE, 'BoardWidget.snapshotModel(isPreview: context.isPreview, stored: stored(), picked: configuration.picked, now: now, choice: configuration.choice)', 'BoardWidget.snapshotModel(isPreview: context.isPreview, stored: stored(), picked: configuration.picked, now: now)')]],
  ['B26) the lock gallery ignoring context.isPreview', 'lock widget provider: placeholder()', [sub(BUNDLE, 'LockWidget.snapshotModel(isPreview: context.isPreview, stored: stored(), now: now)', 'LockWidget.model(stored(), now: now)')]],
  ['B27) the round Lock Screen widget dropped', 'widgets: cubby.medium takes medium and large', [sub(BUNDLE, ', .accessoryCircular])', '])')]],
  ['B28) the Lock Screen reading the illness flag', 'lock widget: nothing about illness', [sub('native-ios/Shared/BoardWidget.swift', 'var m = LockModel()\n', 'var m = LockModel()\n        _ = baby.healthOpen\n')]],
  ['I6) BoardConfigIntent declared outside the Edit Widget file', 'native source: no App Intent outside the allowlist', [addFile(SW, 'struct BoardConfigIntent: WidgetConfigurationIntent { }\n')]],
  ['M1) load() no longer reconciles', 'menu: the plugin\'s load() reconciles', [sub('native-ios/App/CubbyWidgetPlugin.swift', 'widgets.reconcile()', '_ = widgets')]],
  ['M2) reconcile() starts from an empty menu', 'menu: reconcile() starts from the base items', [sub('native-ios/Shared/WidgetBridge.swift', 'var items = WidgetShortcuts.baseItems', 'var items: [ShortcutItem] = []')]],
  ['M3) clear() empties the menu', 'menu: clear() sets the base items', [sub('native-ios/Shared/WidgetBridge.swift', 'sink.set(WidgetShortcuts.baseItems)', 'sink.set([])')]],
  ['M4) the icon dropped from the system item', 'menu: every item is handed to the system with its icon', [sub('native-ios/Shared/Shortcuts.swift', 'icon: systemIcon', 'icon: nil')]],
  ['M7) the nappy back to an SF Symbol (regenerated)', 'menu: the nappy is the app\'s own glyph', [jsonEdit((o) => { delete o.menu.images.diaper; o.menu.symbols.diaper = 'rectangle.roundedbottom'; })], true],
  ['M8) configure no longer writes the nappy into the App catalog', 'menu: the nappy is the app\'s own glyph', [sub('tools/cap_ios_configure.rb', "'gen_widget_nappy.py'), catalog", "'gen_widget_nappy.py'), nil")]],
  ['M9) the template image handed to the system as a symbol name', 'menu: every item is handed to the system with its icon', [sub('native-ios/Shared/Shortcuts.swift', 'UIApplicationShortcutIcon(templateImageName: name)', 'UIApplicationShortcutIcon(systemImageName: name)')]],
  ['M5) the cap back at three', 'menu: four items at most', [sub('native-ios/Shared/Shortcuts.swift', 'static let menuMax = 4', 'static let menuMax = 3')]],
  ['M6) a base item dropped from the copy file (regenerated)', 'menu: the base items are Add a note', [jsonEdit((o) => { o.menu.base = o.menu.base.slice(0, 1); })], true],
);

function stage(edits, regen) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-parity-'));
  for (const rel of INPUTS) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.copyFileSync(path.join(REAL, rel), path.join(dir, rel));
  }
  for (const [rel, fn] of edits) {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const before = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;   // a plant may create a file
    const after = fn(before === null ? '' : before);
    if (after === before) { fs.rmSync(dir, { recursive: true, force: true }); return { error: 'edit changed nothing in ' + rel }; }
    fs.writeFileSync(f, after);
  }
  if (regen) {   // the edit is to the copy file; bring every generated file in step so only the rule under test can fail
    const out = generate(dir);
    Object.keys(out).forEach((rel) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), out[rel]); });
  }
  return { dir };
}
function runOn(dir) {
  return new Promise((res) => {
    const ch = spawn(process.execPath, [__filename, '--root=' + dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    let o = '';
    ch.stdout.on('data', (d) => { o += d; });
    ch.stderr.on('data', (d) => { o += d; });
    ch.on('close', (code) => res({ code, out: o }));
  });
}
async function selfTest() {
  console.log('\nwidget parity self-test: each failure is staged in a temporary copy and must be caught for its reason\n');
  let bad = 0, caught = 0;
  const base = stage([]);
  const b = await runOn(base.dir);
  fs.rmSync(base.dir, { recursive: true, force: true });
  if (b.code === 0) console.log('  ok   an unaltered copy passes, so every red below is the staging\'s');
  else { bad++; console.log('  FAIL an unaltered copy does not pass:\n' + b.out.split('\n').filter((l) => /FAIL/.test(l)).join('\n')); }
  for (const [name, expect, edits, regen] of PLANTS) {
    const t = stage(edits, regen);
    if (t.error) { bad++; console.log('  FAIL not staged: ' + name + ' (' + t.error + ')'); continue; }
    const r = await runOn(t.dir);
    fs.rmSync(t.dir, { recursive: true, force: true });
    if (expect === null) {
      if (r.code === 0) { caught++; console.log('  ok   still passes: ' + name); }
      else { bad++; console.log('  FAIL should pass: ' + name + '\n' + r.out.split('\n').filter((l) => /FAIL/.test(l)).join('\n')); }
      continue;
    }
    const hit = r.out.split('\n').some((l) => l.startsWith('  FAIL ' + expect));
    if (r.code !== 0 && hit) { caught++; console.log('  ok   caught: ' + name + '  [FAIL ' + expect + ']'); }
    else { bad++; console.log('  FAIL not caught: ' + name + (r.code === 0 ? ' (the gate passed)' : ' (red, but not for: ' + expect + ')')); }
  }
  console.log('\nself-test: ' + caught + ' of ' + PLANTS.length + ' plants caught' + (bad ? ', ' + bad + ' problem(s)' : ''));
  console.log('WIDGET-PARITY SELF-TEST: ' + (bad ? 'FAIL' : 'PASS'));
  return bad;
}
(async () => {
  let failed = 0;
  if (SELF_TEST) failed += await selfTest();
  judge();
  failed += fails;
  console.log('\nWIDGET-PARITY: ' + (failed ? 'FAIL' : 'PASS'));
  process.exit(failed ? 1 : 0);
})();
