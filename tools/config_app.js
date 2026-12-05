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
 *   node tools/config_app.js set file.json --yes --ahead     ...even though the live build drops part of it
 *   node tools/config_app.js --self-test                     the examples in docs/config-app.md validate
 *                                                            with nothing dropped, and a broken one is caught
 *
 * The validator is read twice: from this checkout, and from the build production serves right now
 * (https://little-cubby.com/app/). They differ whenever this checkout is ahead of or behind the deploy,
 * and only the live one is what phones run today (20 Nov review: before layer 2 is deployed, this tree
 * accepts `layout` and every live phone drops it). `set` refuses a document that either build would
 * lose a field of; `--ahead` writes one the live build is not ready for yet, and says so.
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
    // A build from before layer 2 has no layoutFor: it simply has no layout to hand on.
    'this.api = { cubbyConfigClean, cubbyApplyConfig, proLaunch, proCfg, proTasteMax, homeHidden, homeOrder, HOME_WIDGETS,',
    "  layoutFor: typeof layoutFor === 'function' ? layoutFor : () => null };"
  ].join('\n');
  const ctx = { window: {}, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  ctx.api.src = src;   // the build itself, so what the iPhone app draws is read from its code (iphoneCard)
  return ctx.api;
}

/* What the iPhone app does with a config home card, read from the build's own serverCard, because the live
   build can be older than this tree. From PR #47 the iPhone app draws no config card at all: showing one there
   needs a release and a review, never a config write. v409 (live before #47) drew any card that did not open
   Pro. The build must have one serverCard, read left to right from its opening brace: the card head first,
   then the guard, with only whitespace and comments between, so nothing can draw before the guard and it
   sits in no other block. Any other shape is unknown, and `set` stops.
   { show: true | false | null, why } */
const CARD_HEAD = "const c=layoutFor('homeCard'); if(!c) return '';";
const NO_CARD = "if(proHidden()) return '';";
const PRO_ONLY = "if(c.action==='pro.open' && proHidden()) return '';";
const GAP = /^(?:\s+|\/\*[\s\S]*?\*\/|\/\/[^\n]*)*/;   // whitespace and whole comments, nothing else
const past = (t) => t.slice(t.match(GAP)[0].length);
function iphoneCard(src, card) {
  const unknown = (why) => ({ show: null, why: 'unknown (' + why + ')' });
  const parts = src.split('function serverCard(){');
  if (parts.length !== 2) return unknown(parts.length < 2 ? 'this build has no serverCard to read' : 'this build has more than one serverCard');
  const top = past(parts[1]);
  if (!top.startsWith(CARD_HEAD)) return unknown('serverCard does not open with the card head: read it, then teach this tool');
  const next = past(top.slice(CARD_HEAD.length));
  if (next.startsWith(NO_CARD)) return { show: false, why: 'not shown (the iPhone app draws no config card; showing one there needs a release)' };
  if (next.startsWith(PRO_ONLY)) {
    return card.action === 'pro.open' ? { show: false, why: 'not shown (it opens Pro)' } : { show: true, why: 'SHOWN (this build draws any card that does not open Pro)' };
  }
  return unknown('this build\'s serverCard is not a shape this tool knows: read it, then teach this tool');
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
  lines.push('Selling:         ' + (api.proCfg('checkoutUrl') ? 'yes, on the web (the apps say Pro is here, with no button and no link): ' + api.proCfg('checkoutUrl') : 'no, the sheet registers interest'));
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
    // The iPhone app shows no Pro (Apple 3.1.1) and, from PR #47, no config card at all: say which, read from the build.
    lines.push('                 in the iPhone app: ' + iphoneCard(api.src, card).why);
  }
  return lines;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')); }
  catch (e) { console.error('Could not read ' + file + ': ' + e.message); process.exit(2); }
}
/* The build production serves right now, and its service-worker version, or why it could not be read. */
const LIVE = 'https://little-cubby.com/app/';
async function liveBuild() {
  try {
    const page = await fetch(LIVE, { redirect: 'follow' });
    if (!page.ok) return { error: 'HTTP ' + page.status + ' from ' + LIVE };
    const src = await page.text();
    let version = '?';
    try { const sw = await (await fetch(LIVE + 'sw.js')).text(); version = (sw.match(/little-log-v\d+/) || ['?'])[0]; } catch (e) { /* the page is what matters */ }
    validator(src); // it must load, or it cannot judge anything
    return { src, version };
  } catch (e) { return { error: String((e && e.message) || e) }; }
}
function check(raw, label, live) {
  const api = validator();
  const lost = dropped(raw, api.cubbyConfigClean(raw));
  console.log('\n' + label + '\n');
  describe(api, raw).forEach((l) => console.log('  ' + l));
  if (lost.length) {
    console.log('\n  DROPPED by this checkout\'s build, phones on it would ignore these and use what the app ships:');
    lost.forEach((l) => console.log('    ' + l));
  } else console.log('\n  Nothing dropped by this checkout\'s build.');
  const hasCard = !!(raw && raw.layout && raw.layout.homeCard);
  if (!live) return { lost, liveLost: null, liveIphone: null, hasCard };
  if (live.error) { console.log('\n  The live build could not be read (' + live.error + '), so what phones do TODAY is not checked.'); return { lost, liveLost: null, liveIphone: null, hasCard }; }
  const lapi = validator(live.src);
  const liveLost = dropped(raw, lapi.cubbyConfigClean(raw));
  if (liveLost.length) {
    console.log('\n  DROPPED by the live build (' + live.version + '), what phones run today; they ignore these until a deploy carries them:');
    liveLost.forEach((l) => console.log('    ' + l));
  } else console.log('  Nothing dropped by the live build (' + live.version + ') either: phones use every field as written.');
  // The same card can reach the iPhone app on the live build and not on this one: print both, never only this tree's.
  lapi.cubbyApplyConfig(raw, true);   // layoutFor reads the APPLIED document, as a phone's does
  const card = lapi.layoutFor('homeCard');
  const liveIphone = card ? iphoneCard(live.src, card) : null;
  if (liveIphone) console.log('  The home card in the iPhone app on the live build (' + live.version + '): ' + liveIphone.why);
  return { lost, liveLost, liveIphone, hasCard };
}
/* Why `set` must not write this document, or null. Nothing overrides the iPhone stop: config alone can never
   put a card on the iPhone home (CEO, 5 Dec 2026), so --ahead, which only means "ahead of a deploy", does not
   reach it. An iPhone that cannot be judged (the live build unread, or a serverCard shape this tool does not
   know) stops too, when there is a card. */
function iphoneRefusal(liveIphone, version) {
  if (!liveIphone || liveIphone.show === false) return null;
  return liveIphone.show ? 'the live build (' + version + ') still draws this home card in the iPhone app, which must show nothing from config.'
    + '\nDeploy the build that draws no config card there first. No flag writes past this.'
    : 'cannot tell what the live build (' + version + ') does with this card in the iPhone app. Read its serverCard and teach this tool first. No flag writes past this.';
}
function setRefusal(r) {
  if (r.lost.length) return 'fix the dropped fields first, so what is live is what phones use.';
  if (r.liveError && r.hasCard) return 'the live build could not be read (' + r.liveError + '), so this cannot say whether the iPhone app would draw the home card. No flag writes past this; try again when the site answers.';
  if (r.liveError && !r.ahead) return 'the live build could not be read, so this cannot say what phones do today. Add --ahead to write anyway.';
  const iphone = iphoneRefusal(r.liveIphone, r.version);
  if (iphone) return iphone;
  if (r.liveLost && r.liveLost.length && !r.ahead) return 'the live build (' + r.version + ') drops the fields above, so phones would not use them yet.'
    + '\nDeploy the build that carries them first, or add --ahead to write it now and let them switch on with that deploy.';
  return null;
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
    (r) => { r.layout = { v: 2, proSheet: { intro: 'Hello' } }; return 'layout.v'; },
    // selling is a switch in code (PRO_SELLING), so config/app's checkout is dropped and `set` refuses it
    (r) => { r.pro = Object.assign({}, r.pro, { checkoutUrl: 'https://cubby-billing.acct.workers.dev/checkout' }); return 'pro.checkoutUrl'; }
  ];
  breaks.forEach((brk) => {
    const raw = JSON.parse(blocks[0] || '{}');
    const want = brk(raw);
    const lost = dropped(raw, validator().cubbyConfigClean(raw));
    const caught = lost.some((l) => l.indexOf(want) === 0);
    console.log('  ' + (caught ? 'ok  ' : 'FAIL') + ' a broken ' + want + ' is reported as dropped');
    if (!caught) bad++;
  });
  /* The live build is judged with the same loader, and it can be OLDER than this tree. A build from
     before layer 2 (made here by taking layer 2 out of this one, so the test needs no network and no
     history) must still load, and the January card must read as dropped there, or `set` would call a
     document live that no phone uses. */
  const src = fs.readFileSync(path.join(ROOT, 'app/index.html'), 'utf8');
  const keep = "  const layout=cubbyLayoutClean(raw.layout);\n  if(layout) out.layout=layout;\n";
  const older = src.split(keep).length === 2 ? src.replace(keep, '').replace(/\nfunction layoutFor\(k\)\{[^\n]*\}/, '') : null;
  let olderApi = null; try { olderApi = older && validator(older); } catch (e) { olderApi = null; }
  const january = JSON.parse(blocks[1] || '{}');
  const olderLost = olderApi ? dropped(january, olderApi.cubbyConfigClean(january)) : [];
  const olderOk = !!olderApi && older.indexOf('function layoutFor(') < 0 && olderLost.some((l) => l.indexOf('layout.homeCard.') === 0);
  console.log('  ' + (olderOk ? 'ok  ' : 'FAIL') + ' a build from before layer 2 still loads, and reports the January card as dropped' + (olderOk ? '' : ': ' + JSON.stringify(olderLost).slice(0, 160)));
  if (!olderOk) bad++;
  const thisLost = dropped(january, validator().cubbyConfigClean(january));
  console.log('  ' + (!thisLost.length ? 'ok  ' : 'FAIL') + ' (the companion) this build keeps the same card whole');
  if (thisLost.length) bad++;
  /* The iPhone line, read from the build's own code. This tree draws no config card in the iPhone app; the
     v409 shape (the guard as it shipped, made here from this tree) draws any card that does not open Pro;
     a shape this tool does not know is unknown, and `set` stops on both of the last two. */
  const NOCARD = "  if(proHidden()) return '';\n  if((typeof myLossHolding";
  const reshape = (guard) => (src.split(NOCARD).length === 2 ? src.replace(NOCARD, guard + "\n  if((typeof myLossHolding") : null);
  const shapes = { 'this tree': src,
    'the v409 shape': reshape("  if(c.action==='pro.open' && proHidden()) return '';"),
    'an unknown shape': reshape("  if(false) return '';"),
    // the guard is there, but not first, or not at the top level: the build draws plain cards, so never "not shown"
    'the guard nested in a Pro-only block': reshape("  if(c.action==='pro.open'){\n    if(proHidden()) return '';\n  }"),
    'the guard after an early draw': reshape("  if(c.pinned) return '<div class=\"coach\">'+c.title+'</div>';\n  if(proHidden()) return '';"),
    'the guard inside if(false)': reshape("  if(false){\n    if(proHidden()) return '';\n  }"),
    'a draw before the card head': src.split('function serverCard(){\n').length === 2
      ? src.replace('function serverCard(){\n', "function serverCard(){\n  if(layoutFor('homeCard') && layoutFor('homeCard').pinned) return '<div class=\"coach\">pinned</div>';\n") : null,
    'a second serverCard': src + "\n<script>function serverCard(){ return ''; }</script>\n" };
  const PLAIN = { id: 'night-feeds', action: 'open.view', arg: 'log', title: 'Sharing night feeds', body: 'Take turns, and both of you can sleep.', button: 'Read it' };
  const line = (shape, card) => { const r = JSON.parse(blocks[1] || '{}'); if (card) r.layout.homeCard = Object.assign({}, r.layout.homeCard, card);
    let api = null; try { api = shapes[shape] && validator(shapes[shape]); } catch (e) { api = null; }
    const c = api ? (api.cubbyApplyConfig(r, true), api.layoutFor('homeCard')) : null;
    return { said: api ? (describe(api, r).find((l) => /in the iPhone app:/.test(l)) || '').trim() : 'the shape could not be made', v: c ? iphoneCard(shapes[shape], c) : null }; };
  [['this tree', null, /not shown \(the iPhone app draws no config card/, false, 'the January card (it opens Pro)'],
    ['this tree', PLAIN, /not shown \(the iPhone app draws no config card/, false, 'a plain card'],
    ['the v409 shape', null, /not shown \(it opens Pro\)/, false, 'the January card'],
    ['the v409 shape', PLAIN, /SHOWN/, true, 'a plain card'],
    ['an unknown shape', PLAIN, /unknown/, null, 'a plain card'],
    ['the guard nested in a Pro-only block', PLAIN, /unknown/, null, 'a plain card'],
    ['the guard after an early draw', PLAIN, /unknown/, null, 'a plain card'],
    ['the guard inside if(false)', PLAIN, /unknown/, null, 'a plain card'],
    ['a draw before the card head', PLAIN, /unknown/, null, 'a plain card'],
    ['a second serverCard', PLAIN, /unknown/, null, 'a plain card']
  ].forEach(([shape, card, want, show, what]) => {
    const r = line(shape, card);
    const stop = iphoneRefusal(r.v, 'vX');
    const good = want.test(r.said) && !!r.v && r.v.show === show && (show === false ? stop === null : !!stop);
    console.log('  ' + (good ? 'ok  ' : 'FAIL') + ' ' + shape + ': the iPhone line for ' + what + ' reads ' + want + (show === false ? '' : ', and set stops (no flag writes past it)') + (good ? '' : ': ' + JSON.stringify({ said: r.said, v: r.v, stop })));
    if (!good) bad++;
  });
  // And through check() itself, the path `set` takes, with the live build staged as each shape.
  const quiet = (f) => { const log = console.log; console.log = () => {}; try { return f(); } finally { console.log = log; } };
  [['the v409 shape', true], ['this tree', false]].forEach(([shape, show]) => {
    const r = JSON.parse(blocks[1] || '{}'); r.layout.homeCard = Object.assign({}, r.layout.homeCard, PLAIN);
    const got = shapes[shape] ? quiet(() => check(r, '', { src: shapes[shape], version: shape })).liveIphone : null;
    const good = !!got && got.show === show && (show ? !!iphoneRefusal(got, shape) : iphoneRefusal(got, shape) === null);
    console.log('  ' + (good ? 'ok  ' : 'FAIL') + ' check() with the live build as ' + shape + ': a plain card ' + (show ? 'reaches the iPhone there, so set stops' : 'does not reach the iPhone, so set goes on') + (good ? '' : ': ' + JSON.stringify(got)));
    if (!good) bad++;
  });
  /* What `set` decides, with and without --ahead. --ahead writes past a deploy that has not happened yet and
     nothing else: never past an iPhone that would draw the card, or one that cannot be judged. */
  const SHOWN = { show: true, why: 'SHOWN' }, UNKNOWN = { show: null, why: 'unknown' }, HIDDEN = { show: false, why: 'not shown' };
  const base = { lost: [], liveLost: [], liveIphone: HIDDEN, hasCard: true, liveError: null, version: 'vX', ahead: false };
  [['the live build draws the card on the iPhone', { liveIphone: SHOWN }, true],
    ['...and --ahead does not write past it', { liveIphone: SHOWN, ahead: true }, true],
    ['...nor past fields the live build drops as well', { liveIphone: SHOWN, ahead: true, liveLost: ['layout.x'] }, true],
    ['the live build\'s shape is unknown, with --ahead', { liveIphone: UNKNOWN, ahead: true }, true],
    ['the live build unread, with a card, with --ahead', { liveIphone: null, liveError: 'offline', ahead: true }, true],
    ['the live build unread, no card, with --ahead (the companion: it writes)', { liveIphone: null, hasCard: false, liveError: 'offline', ahead: true }, false],
    ['the live build unread, no card, without --ahead', { liveIphone: null, hasCard: false, liveError: 'offline' }, true],
    ['the live build drops a field, without --ahead', { liveLost: ['layout.x'] }, true],
    ['the live build drops a field, with --ahead, iPhone draws nothing (the companion: it writes)', { liveLost: ['layout.x'], ahead: true }, false],
    ['this checkout drops a field, with --ahead', { lost: ['layout.x'], ahead: true }, true],
    ['the iPhone draws nothing and nothing is dropped (the companion: it writes)', {}, false]
  ].forEach(([what, patch, stops]) => {
    const why = setRefusal(Object.assign({}, base, patch));
    const good = stops ? !!why : why === null;
    console.log('  ' + (good ? 'ok  ' : 'FAIL') + ' set ' + (stops ? 'stops' : 'writes') + ': ' + what + (good ? '' : ': ' + JSON.stringify(why)));
    if (!good) bad++;
  });
  if (bad) { console.error('config-app: FAIL, ' + bad); process.exit(1); }
  console.log('config-app: PASS, ' + blocks.length + ' examples, ' + breaks.length + ' breaks each caught, an older build judged');
}

(async () => {
  const cmd = ARGS[0];
  if (cmd === '--self-test') return selfTest();
  if (cmd === 'check' && ARGS[1]) {
    const r = check(readJson(ARGS[1]), 'What every phone does with ' + ARGS[1] + ':', await liveBuild());
    process.exit(r.lost.length || (r.liveLost && r.liveLost.length) ? 1 : 0);
  }
  if (cmd === 'show') {
    const ref = await admin(); const doc = await ref.get();
    if (!doc.exists) { console.log('\nconfig/app does not exist: every phone runs what the app ships.'); process.exit(0); }
    console.log('\nThe live config/app:\n' + JSON.stringify(doc.data(), null, 2));
    check(doc.data(), 'What every phone does with it:', await liveBuild());
    process.exit(0);
  }
  if (cmd === 'set' && ARGS[1]) {
    const raw = readJson(ARGS[1]);
    const live = await liveBuild();
    const { lost, liveLost, liveIphone, hasCard } = check(raw, 'What every phone will do with ' + ARGS[1] + ':', live);
    const stop = setRefusal({ lost, liveLost, liveIphone, hasCard, liveError: live.error, version: live.version, ahead: ARGS.includes('--ahead') });
    if (stop) { console.error('\nNot written: ' + stop); process.exit(1); }
    // An iPhone keeps an older build past the first launch after a deploy (app/sw.js serves the cached page
    // first) and for as long as the app stays open, and a written card reaches open pages at once, so a card
    // that does not open Pro can still reach one running v409 for a while (docs/config-app.md).
    if (hasCard && raw.layout.homeCard.action !== 'pro.open') console.log('\n  An iPhone that has not been closed and opened twice since the no-card build went live still runs its older build,'
      + '\n  and v409 draws a card that does not open Pro. For a week after that deploy, write only cards that open Pro.');
    const ref = await admin(); const doc = await ref.get();
    console.log('\nLive now:   ' + (doc.exists ? JSON.stringify(doc.data()) : 'no document (phones run what the app ships)'));
    console.log('Will write: ' + JSON.stringify(raw));
    if (!ARGS.includes('--yes')) { console.log('\nNothing written. Add --yes to write this as the whole document.'); process.exit(0); }
    await ref.set(raw);
    const back = await ref.get();
    const same = JSON.stringify(back.data()) === JSON.stringify(raw);
    const note = (liveLost && liveLost.length) ? ' Written AHEAD of the live build: ' + liveLost.length + ' field(s) above stay unused until the deploy that carries them.'
      : (live.error ? ' The live build was not checked.' : '');
    console.log(same ? '\nWritten and read back. Phones pick it up on their next open.' + note : '\nWritten, but the read-back differs: ' + JSON.stringify(back.data()));
    process.exit(same ? 0 : 1);
  }
  console.log('usage: node tools/config_app.js check <file.json> | show | set <file.json> [--yes] [--ahead] | --self-test');
  process.exit(2);
})().catch((e) => { console.error(e.message || e); process.exit(2); });
