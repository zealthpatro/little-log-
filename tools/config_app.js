#!/usr/bin/env node
/* config/app, by one command. The document that changes words, switches, the home order, the Pro
 * sheet's words and the home card on every phone at once, with no deploy (docs/config-app.md).
 *
 * The app drops anything in that document it does not accept and quietly draws its own words instead,
 * which is right for a parent and wrong for the person editing it: a typo looks like nothing happened.
 * So this runs the app's OWN validator, lifted from app/index.html, and says exactly what each phone
 * will do and exactly what it would throw away, before anything is written.
 *
 *   node tools/config_app.js check docs/config-app.json      what phones would do, and anything dropped
 *   node tools/config_app.js show                            the live document, read with the admin key
 *   node tools/config_app.js set file.json                   check, then show the change against live
 *   node tools/config_app.js set file.json --yes             ...and write it (the whole document)
 *   node tools/config_app.js --self-test                     the examples in docs/config-app.md validate
 *                                                            with nothing dropped, and a broken one is caught
 *
 * `set` refuses any document that loses a field, so what is written is what phones use. The admin key
 * is tools/serviceAccountKey.json (gitignored, the same key tools/ops.js reads); only the main checkout
 * has it. Reads and writes go to the project in .firebaserc.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ARGS = process.argv.slice(2);

function slice(src, start, end, label) {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`cannot find ${label} in app/index.html`);
  const j = src.indexOf(end, i + start.length);
  if (j < 0) throw new Error(`cannot find the end of ${label} in app/index.html`);
  return src.slice(i, j + end.length);
}
/* The app's own validator and accessors, exactly as the phones run them. */
function validator(src) {
  src = src || fs.readFileSync(path.join(ROOT, 'app/index.html'), 'utf8');
  const code = [
    slice(src, 'const PRO_CFG = {', '\n};', 'PRO_CFG'),
    slice(src, 'const PRO_LAUNCH =', ';', 'PRO_LAUNCH'),
    slice(src, 'const PRO_TASTE=', ';', 'PRO_TASTE'),
    slice(src, 'const CONFIG_KEY', '\nconst AVATAR_COLORS', 'the remote config core').replace(/\nconst AVATAR_COLORS$/, ''),
    'this.api = { cubbyConfigClean, cubbyApplyConfig, proLaunch, proCfg, proTasteMax, homeHidden, homeOrder, layoutFor, HOME_WIDGETS };'
  ].join('\n');
  const ctx = { window: {}, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx.api;
}

/* Every leaf of the raw document that did not survive into the cleaned one, as a path. Lists of plain
   values are compared by membership (the cleaner de-duplicates them); lists of maps by position. */
// layout.v is read, not carried: the cleaner keeps the surfaces, not the version, so a layout that
// survived used its v. Put it back on a copy before comparing, or every good layout reports v dropped.
function used(raw, clean) {
  if (!clean || !clean.layout || !raw || !raw.layout || raw.layout.v !== 1) return clean;
  return Object.assign({}, clean, { layout: Object.assign({ v: 1 }, clean.layout) });
}
function dropped(raw, clean, at, out) {
  if (!at) clean = used(raw, clean);
  out = out || []; at = at || '';
  if (Array.isArray(raw)) {
    raw.forEach((v, i) => {
      const p = at + '[' + i + ']';
      if (v && typeof v === 'object') dropped(v, Array.isArray(clean) ? clean[i] : undefined, p, out);
      else if (!Array.isArray(clean) || clean.indexOf(v) < 0) out.push(p + ' = ' + JSON.stringify(v));
    });
    return out;
  }
  if (raw && typeof raw === 'object') {
    Object.keys(raw).forEach((k) => {
      const p = at ? at + '.' + k : k;
      const c = clean && typeof clean === 'object' && !Array.isArray(clean) ? clean[k] : undefined;
      if (raw[k] && typeof raw[k] === 'object') dropped(raw[k], c, p, out);
      else if (c !== raw[k]) out.push(p + ' = ' + JSON.stringify(raw[k]));
    });
    return out;
  }
  return out;
}

/* What a phone does with this document, in words. */
function describe(api, raw) {
  const CFG = api.cubbyApplyConfig(raw, true);
  const lines = [];
  lines.push('Pro launch:      ' + api.proLaunch());
  lines.push('Price line:      ' + api.proCfg('priceLine'));
  lines.push('Selling:         ' + (api.proCfg('checkoutUrl') ? 'yes, on the web (never inside the iPhone app): ' + api.proCfg('checkoutUrl') : 'no, the sheet registers interest'));
  const taste = Object.keys(CFG.pro.taste);
  if (taste.length) lines.push('Free tastes:     ' + taste.map((k) => k + ' ' + CFG.pro.taste[k]).join(', '));
  const roll = Object.keys(CFG.rollout);
  if (roll.length) lines.push('Rollout:         ' + roll.map((k) => k + '=' + CFG.rollout[k]).join(', '));
  if (CFG.home.hide.length) lines.push('Home hides:      ' + CFG.home.hide.join(', '));
  Object.keys(CFG.home.order).forEach((a) => lines.push('Home ' + a + ' order: ' + api.homeOrder(a).join(', ')));
  const sheet = api.layoutFor('proSheet');
  lines.push('Pro sheet words: ' + (sheet ? Object.keys(sheet).map((k) => k === 'features' ? 'features (' + sheet.features.length + ' rows)' : k).join(', ') + ' from config, the rest as shipped' : 'as shipped'));
  const card = api.layoutFor('homeCard');
  if (!card) lines.push('Home card:       none');
  else {
    lines.push('Home card:       "' + card.title + '" (' + card.icon + ', ' + card.tint + '), button "' + card.button + '" -> ' + card.action + (card.arg ? ' ' + card.arg : ''));
    lines.push('                 for ' + (card.stages ? card.stages.join(' and ') : 'every baby stage') + ', ' + (card.from || 'from now') + ' to ' + (card.until || 'no end')
      + '; after the alerts; never in loss holding; "Not now" is per person, keyed ' + card.id);
  }
  return lines;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')); }
  catch (e) { console.error('Could not read ' + file + ': ' + e.message); process.exit(2); }
}
function check(raw, label) {
  const api = validator();
  const clean = api.cubbyConfigClean(raw);
  const lost = dropped(raw, clean);
  console.log('\n' + label + '\n');
  describe(api, raw).forEach((l) => console.log('  ' + l));
  if (lost.length) {
    console.log('\n  DROPPED, phones would ignore these and use what the app ships:');
    lost.forEach((l) => console.log('    ' + l));
  } else console.log('\n  Nothing dropped: every field is used as written.');
  return lost;
}
async function admin() {
  const keyPath = path.join(__dirname, 'serviceAccountKey.json');
  if (!fs.existsSync(keyPath)) { console.error('No tools/serviceAccountKey.json here. Run this from the main checkout, which has the admin key.'); process.exit(2); }
  // firebase-admin 14 is modular only: admin.credential and admin.firestore() are gone.
  const { initializeApp, cert, getApps } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');
  if (!getApps().length) initializeApp({ credential: cert(require(keyPath)) });
  return getFirestore().collection('config').doc('app');
}

/* The examples in docs/config-app.md are real documents: each must validate with nothing dropped, so
   the guide can never describe a field the app has stopped accepting. And the check itself must see a
   bad field, or it proves nothing. */
function selfTest() {
  const md = fs.readFileSync(path.join(ROOT, 'docs/config-app.md'), 'utf8');
  const blocks = [...md.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => m[1]);
  let bad = 0;
  if (blocks.length < 2) { console.log('  FAIL docs/config-app.md should carry its examples as ```json blocks; found ' + blocks.length); bad++; }
  blocks.forEach((b, i) => {
    let raw; try { raw = JSON.parse(b); } catch (e) { console.log('  FAIL example ' + (i + 1) + ' is not JSON: ' + e.message); bad++; return; }
    const lost = dropped(raw, validator().cubbyConfigClean(raw));
    console.log('  ' + (lost.length ? 'FAIL' : 'ok  ') + ' example ' + (i + 1) + ' validates with nothing dropped' + (lost.length ? ': ' + lost.join('; ') : ''));
    if (lost.length) bad++;
  });
  // The file `set` is pointed at must be a real document too.
  let file; try { file = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/config-app.json'), 'utf8')); } catch (e) { file = null; }
  const fileLost = file ? dropped(file, validator().cubbyConfigClean(file)) : ['unreadable'];
  console.log('  ' + (fileLost.length ? 'FAIL' : 'ok  ') + ' docs/config-app.json validates with nothing dropped' + (fileLost.length ? ': ' + fileLost.join('; ') : ''));
  if (fileLost.length) bad++;
  // Red first: a broken field in each example must be reported, or the check above passes for free.
  const breaks = [
    (r) => { r.pro = Object.assign({}, r.pro, { launch: 'January <b>2027</b>' }); return 'pro.launch'; },
    (r) => { r.layout = { v: 1, homeCard: { id: 'x', icon: 'rocket', tint: 'star', title: 'T', body: 'B', button: 'Go', action: 'pro.open' } }; return 'layout.homeCard.icon'; },
    (r) => { r.home = { hide: ['dose'] }; return 'home.hide[0]'; },
    (r) => { r.layout = { v: 2, proSheet: { intro: 'Hello' } }; return 'layout.v'; }
  ];
  breaks.forEach((brk) => {
    const raw = JSON.parse(blocks[0] || '{}');
    const want = brk(raw);
    const lost = dropped(raw, validator().cubbyConfigClean(raw));
    const caught = lost.some((l) => l.indexOf(want) === 0);
    console.log('  ' + (caught ? 'ok  ' : 'FAIL') + ' a broken ' + want + ' is reported as dropped');
    if (!caught) bad++;
  });
  if (bad) { console.error('config-app: FAIL, ' + bad); process.exit(1); }
  console.log('config-app: PASS, ' + blocks.length + ' examples, ' + breaks.length + ' breaks each caught');
}

(async () => {
  const cmd = ARGS[0];
  if (cmd === '--self-test') return selfTest();
  if (cmd === 'check' && ARGS[1]) { const lost = check(readJson(ARGS[1]), 'What every phone does with ' + ARGS[1] + ':'); process.exit(lost.length ? 1 : 0); }
  if (cmd === 'show') {
    const ref = await admin(); const doc = await ref.get();
    if (!doc.exists) { console.log('\nconfig/app does not exist: every phone runs what the app ships.'); process.exit(0); }
    console.log('\nThe live config/app:\n' + JSON.stringify(doc.data(), null, 2));
    check(doc.data(), 'What every phone does with it:');
    process.exit(0);
  }
  if (cmd === 'set' && ARGS[1]) {
    const raw = readJson(ARGS[1]);
    const lost = check(raw, 'What every phone will do with ' + ARGS[1] + ':');
    if (lost.length) { console.error('\nNot written: fix the dropped fields first, so what is live is what phones use.'); process.exit(1); }
    const ref = await admin(); const doc = await ref.get();
    console.log('\nLive now:   ' + (doc.exists ? JSON.stringify(doc.data()) : 'no document (phones run what the app ships)'));
    console.log('Will write: ' + JSON.stringify(raw));
    if (!ARGS.includes('--yes')) { console.log('\nNothing written. Add --yes to write this as the whole document.'); process.exit(0); }
    await ref.set(raw);
    const back = await ref.get();
    const same = JSON.stringify(back.data()) === JSON.stringify(raw);
    console.log(same ? '\nWritten and read back. Phones pick it up on their next open.' : '\nWritten, but the read-back differs: ' + JSON.stringify(back.data()));
    process.exit(same ? 0 : 1);
  }
  console.log('usage: node tools/config_app.js check <file.json> | show | set <file.json> [--yes] | --self-test');
  process.exit(2);
})().catch((e) => { console.error(e.message || e); process.exit(2); });
