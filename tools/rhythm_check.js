#!/usr/bin/env node
/* Today's rhythm, the maths and the words, on made-up logs (spec ~/cubby-reports/growth/spec-todays-rhythm-2026-12-24.md).
 *
 * The hand-over note leaves Cubby: a parent forwards it to a nanny or a grandparent in any messaging app, past
 * every privacy rule the app keeps. So the first thing held here is what it may NOT say. A medicine, a
 * temperature, a symptom, a note, a mood entry and a pregnancy record are planted beside the feeds, along with
 * the private details a feed itself carries (an amount, a side, a solids note, who logged it), and the note
 * must carry none of their words. Then the facts it does say: the right last entry, by calendar day across
 * midnight and a clock change, deleted entries and the other twin's entries left out, her own line as one line.
 *
 * Pure node, no browser: app/rhythm.js takes its clock as an argument, so every case pins the DAY and the hour.
 * The time zone is pinned too (Europe/London, so 29 March 2026 is a real clock change).
 *
 *   node tools/rhythm_check.js               the suite
 *   node tools/rhythm_check.js --self-test   the suite, then broken copies of app/rhythm.js that must each fail
 */
process.env.TZ = 'Europe/London';
const fs = require('fs');
const path = require('path');
const os = require('os');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'app', 'rhythm.js');

const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi || 0, 0, 0).getTime();
const MIN = 60000, HOUR = 3600000;

function suite(R, quiet) {
  let pass = 0, fail = 0; const failed = [];
  const ok = (n, c, x) => {
    if (c) { pass++; if (!quiet) console.log('  ok   ' + n); }
    else { fail++; failed.push(n); if (!quiet) console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); }
  };
  const log = (x) => { if (!quiet) console.log(x); };
  const has = (t, s) => t.split('\n').indexOf(s) >= 0;   // whole lines, never a substring ("7:5" is in "7:50")

  // Thursday 24 December 2026, 08:40. Bo and her twin Robin.
  const NOW = at(2026, 12, 24, 8, 40);
  const BO = { id: 'b1', name: 'Bo' }, ROBIN = { id: 'b2', name: 'Robin' };
  const ev = (o) => Object.assign({ id: Math.random().toString(36).slice(2), babyId: 'b1', authorId: 'u_sam' }, o);
  const base = [
    ev({ type: 'feed', method: 'bottle', amount: 120, unit: 'ml', content: 'formula', time: at(2026, 12, 24, 7, 50) }),
    ev({ type: 'sleep', time: at(2026, 12, 23, 19, 40), end: at(2026, 12, 24, 7, 30) }),
    ev({ type: 'diaper', kind: 'wet', time: at(2026, 12, 24, 8, 15) }),
    // planted: none of these may reach the note
    ev({ type: 'medicine', medName: 'Calpolzine', dose: '2.5 ml', time: at(2026, 12, 24, 8, 30) }),
    ev({ type: 'temperature', temp: 38.9, time: at(2026, 12, 24, 8, 31) }),
    ev({ type: 'symptom', symptom: 'Rashwhisper', time: at(2026, 12, 24, 8, 32) }),
    ev({ type: 'note', title: 'Quietmarrow', text: 'Quietmarrow', time: at(2026, 12, 24, 8, 33) }),
    ev({ type: 'mood', text: 'I feel lowmoss', time: at(2026, 12, 24, 8, 34) }),
    ev({ type: 'pregnancy', stage: 'expecting', dueDate: at(2027, 6, 1, 9), time: at(2026, 12, 24, 8, 35) }),
    // the other twin's nappy, later than Bo's: must not be Bo's last
    ev({ babyId: 'b2', type: 'diaper', kind: 'dirty', time: at(2026, 12, 24, 8, 38) }),
    // a deleted feed, later than the real one
    ev({ type: 'feed', method: 'breast', side: 'left', time: at(2026, 12, 24, 8, 20), deleted: true }),
  ];

  log('\n1. the note says only what it names (an allowlist, not a filter)');
  const n1 = R.note({ babies: [BO], events: base, now: NOW, own: '' });
  ['Calpolzine', '2.5', '38.9', 'Rashwhisper', 'Quietmarrow', 'lowmoss', 'expecting', 'pregnan', '120', 'formula', 'left', 'u_sam', 'mood']
    .forEach((w) => ok('the note carries no "' + w + '"', n1.toLowerCase().indexOf(w.toLowerCase()) < 0, n1));
  const solids = base.concat([ev({ type: 'feed', method: 'solids', notes: 'Peanutglade trial', amount: 2, unit: 'tbsp', time: at(2026, 12, 24, 8, 36) })]);
  const n1b = R.note({ babies: [BO], events: solids, now: NOW, own: '' });
  ok('a solids note and its amount stay out', n1b.indexOf('Peanutglade') < 0 && n1b.indexOf('tbsp') < 0 && has(n1b, 'Last feed: 8:36 AM, solids'), n1b);

  log('\n2. the three facts, as the home card counts them');
  ok('header names the baby, the weekday and the time', n1.split('\n')[0] === 'Bo, Thursday 8:40 AM', n1.split('\n')[0]);
  ok('last feed is the live bottle, not the deleted one', has(n1, 'Last feed: 7:50 AM, bottle'), n1);
  ok('last sleep says when she woke', has(n1, 'Last sleep: woke 7:30 AM'), n1);
  ok('last nappy is Bo\'s, not her twin\'s', has(n1, 'Last nappy: 8:15 AM, wet'), n1);
  ok('it signs off, and nothing else is added', n1.split('\n').slice(-1)[0] === 'Shared from Cubby' && n1.indexOf('usually') < 0, n1);
  const nurse = [ev({ type: 'feed', method: 'breast', side: 'right', time: at(2026, 12, 24, 7, 10), dur: 25 * MIN })];
  ok('a feed with a duration is "last" at its end, as the home card counts it', has(R.note({ babies: [BO], events: nurse, now: NOW }), 'Last feed: 7:35 AM, nursed'));
  ok('both kinds of nappy, in words', has(R.note({ babies: [BO], events: [ev({ type: 'diaper', kind: 'both', time: at(2026, 12, 24, 6, 5) })], now: NOW }), 'Last nappy: 6:05 AM, wet and dirty'));
  ok('asleep now says since when', has(R.note({ babies: [Object.assign({ asleepSince: at(2026, 12, 24, 8, 20) }, BO)], events: base, now: NOW }), 'Sleep: asleep since 8:20 AM'));

  log('\n3. by calendar day: midnight, the week, a clock change');
  const late = [ev({ type: 'feed', method: 'bottle', time: at(2026, 12, 23, 23, 58) })];
  ok('11:58 PM last night reads "yesterday", not as this morning', has(R.note({ babies: [BO], events: late, now: at(2026, 12, 24, 0, 20) }), 'Last feed: yesterday 11:58 PM, bottle'));
  const early = [ev({ type: 'feed', method: 'bottle', time: at(2026, 12, 24, 0, 5) })];
  ok('12:05 AM today is today, 8 hours on', has(R.note({ babies: [BO], events: early, now: NOW }), 'Last feed: 12:05 AM, bottle'));
  const tue = [ev({ type: 'diaper', kind: 'wet', time: at(2026, 12, 22, 21, 10) })];
  ok('two days back names the day', has(R.note({ babies: [BO], events: tue, now: NOW }), 'Last nappy: Tuesday 9:10 PM, wet'));
  const old = [ev({ type: 'feed', method: 'bottle', time: at(2026, 12, 16, 9, 0) })];
  ok('older than a week says so rather than a stale time', has(R.note({ babies: [BO], events: old, now: NOW }), 'Last feed: none logged this week'));
  // Sunday 29 March 2026: clocks go forward at 01:00 GMT. 00:30 GMT and 02:30 BST are one hour apart, same day.
  const dst = [ev({ type: 'feed', method: 'bottle', time: at(2026, 3, 29, 0, 30) })];
  ok('across the clock change, the same day and the wall-clock time', has(R.note({ babies: [BO], events: dst, now: at(2026, 3, 29, 2, 30) }), 'Last feed: 12:30 AM, bottle'));
  ok('the night before the clock change is still "yesterday"', has(R.note({ babies: [BO], events: [ev({ type: 'feed', method: 'bottle', time: at(2026, 3, 28, 23, 30) })], now: at(2026, 3, 29, 9, 0) }), 'Last feed: yesterday 11:30 PM, bottle'));

  log('\n4. twins, and her own line');
  const tw = R.note({ babies: [BO, ROBIN], events: base, now: NOW, own: '' });
  ok('one note for both, both named in the header', tw.split('\n')[0] === 'Bo and Robin, Thursday 8:40 AM', tw.split('\n')[0]);
  const robinAt = tw.split('\n').indexOf('Robin');
  ok('each twin has her own block, Robin\'s nappy under Robin', robinAt > 0 && tw.split('\n').slice(robinAt).indexOf('Last nappy: 8:38 AM, dirty') > 0, tw);
  ok('Robin has no feed of Bo\'s', tw.split('\n').slice(robinAt).indexOf('Last feed: none logged this week') > 0, tw);
  const own = R.note({ babies: [BO], events: base, now: NOW, own: '  Bottles are\n in the fridge.  ' });
  ok('her line is one line, trimmed, just above the sign-off', own.split('\n').slice(-3)[0] === 'Bottles are in the fridge.', own);
  ok('her line is capped', R.ownLine('x'.repeat(900)).length === R.OWN_LINE_MAX);
  ok('an empty line adds nothing', R.note({ babies: [BO], events: base, now: NOW, own: '   ' }) === n1);
  ok('no baby, no note', R.note({ babies: [], events: base, now: NOW }) === '');

  return { pass, fail, failed };
}

/* Broken copies. Each one is a plausible later edit, and each must turn the suite red. */
const MUTANTS = [
  ['deleted entries come back', "!e.deleted && ", ''],
  ['the other twin\'s entries come in', "(babyId == null || e.babyId === babyId)", 'true'],
  ['a solids note rides along', "out.push('Last feed: ' + when(feedAt(feed), now) + (fw ? ', ' + fw : ''));",
    "out.push('Last feed: ' + when(feedAt(feed), now) + (fw ? ', ' + fw : '') + (feed.notes ? ' (' + feed.notes + ')' : ''));"],
  ['a bottle amount rides along', "var FEED_WORD = { breast: 'nursed', bottle: 'bottle',", "var FEED_WORD = { breast: 'nursed', bottle: '120 ml bottle',"],
  ['"yesterday" by 24 hours, not by calendar day', "if (sameDay(ts, now)) return clock(ts);", "if (now - ts < 86400000) return clock(ts);"],
  ['a feed is last at its start', "return (+e.dur > 0) ? (+e.time + +e.dur) : +e.time;", "return +e.time;"],
  ['her line keeps its line breaks', ".replace(/\\s+/g, ' ')", ".replace(/ +/g, ' ')"],
  ['a medicine is read as a feed', [["NOTE_TYPES[e.type] === 1 && ", ''], ["if (!feed && e.type === 'feed')", "if (!feed && (e.type === 'feed' || e.type === 'medicine'))"]]],
];

function loadFrom(src) {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rhythm-')), 'rhythm.js');
  fs.writeFileSync(f, src);
  return require(f);
}

/* The page's own code for the sheet (and, from commit 2, the card), run in node: everything from the wake-window
   constants to renderHero(), with the few app functions it calls stubbed. What runs is index.html's text. */
const vm = require('vm');
function homeBox(html, o) {
  o = o || {};
  const a = html.indexOf('const WW_DAYS=14'), b = html.indexOf('function renderHero(){');
  if (a < 0 || b < a) throw new Error('the home block is not where it was');
  const clock = { t: o.now };
  const els = {}, out = { sheet: '', shared: null, copied: null, toasts: [], counted: [] };
  const store = {};
  const ctx = {
    console, Math, Date, JSON, Object, Array, String, Number, isFinite, setTimeout,
    state: o.state, now: () => clock.t, myLossHolding: () => !!o.loss, quickUid: () => 'u_sam', render: () => {},
    toast: (t) => out.toasts.push(t), escapeHtml: (x) => (x ? String(x) : '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    fmtDur: (ms) => { const s2 = Math.floor(ms / 1000), h = Math.floor(s2 / 3600), m = Math.floor((s2 % 3600) / 60), sec = s2 % 60; return h > 0 ? (m ? h + 'h ' + m + 'm' : h + 'h') : (m > 0 ? m + 'm' : sec + 's'); },
    fmtClock: null, dayKey: (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); },
    stageOf: () => 'baby', I: { upload: '<svg></svg>' }, _firstLineOnScreen: false,
    activeBaby: () => o.state.babies.find((x) => x.id === o.state.activeBabyId),
    babyEvents: () => o.state.events.filter((e) => e.babyId === o.state.activeBabyId && !e.deleted).sort((x, y) => y.time - x.time),
    timersFor: (id) => { if (!o.state.timers[id]) o.state.timers[id] = {}; return o.state.timers[id]; },
    openSheet: (h) => { out.sheet = h; const m = /<pre class="visit-sum" id="hoNote">([\s\S]*?)<\/pre>/.exec(h);
      els.hoNote = { textContent: m ? m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&') : '' };
      els.hoOwn = { value: '' }; },
    document: { getElementById: (id) => els[id] || null, documentElement: { classList: { contains: () => false } } },
    navigator: { clipboard: { writeText: (t) => { out.copied = t; return Promise.resolve(); } } },
    shareTextOut: (title, t) => { out.shared = t; },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    proHidden: () => !!o.iphone, openPro: (...a) => { out.pro = a; }, openImport: () => {},
  };
  ctx.window = ctx;
  ctx.cubbyTrack = (n, p) => out.counted.push(n + ':' + p.outcome);
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(SRC, 'utf8'), ctx);
  ctx.fmtClock = ctx.CubbyRhythm.clock;
  vm.runInContext(html.slice(a, b), ctx);
  return { ctx, out, els, clock, store };
}
function sheetChecks(html, quiet) {
  let fail = 0; const failed = [];
  const ok = (n, c, x) => { if (!quiet) console.log((c ? '  ok   ' : '  FAIL ') + n + (!c && x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); if (!c) { fail++; failed.push(n); } };
  const NOW = at(2026, 12, 24, 8, 40);
  const mk = (babies) => ({ activeBabyId: 'b1', timers: {}, babies,
    events: [
      { id: 'f1', babyId: 'b1', type: 'feed', method: 'bottle', time: at(2026, 12, 24, 7, 50) },
      { id: 's1', babyId: 'b1', type: 'sleep', time: at(2026, 12, 23, 19, 40), end: at(2026, 12, 24, 7, 30) },
      { id: 'd1', babyId: 'b1', type: 'diaper', kind: 'wet', time: at(2026, 12, 24, 8, 15) },
    ] });
  let box;
  try { box = homeBox(html, { now: NOW, state: mk([{ id: 'b1', name: 'Bo' }]) }); } catch (e) { ok('the sheet\'s code runs: ' + e.message, false); return { fail, failed }; }
  const { ctx, out, els, clock } = box;
  ctx.openHandover();
  const read = els.hoNote && els.hoNote.textContent;
  ok('the sheet shows the note', !!read && read.split('\n')[0] === 'Bo, Thursday 8:40 AM', read);
  // Someone logs a feed while she reads, and the minute turns over.
  ctx.state.events.push({ id: 'f2', babyId: 'b1', type: 'feed', method: 'bottle', time: at(2026, 12, 24, 8, 44) });
  clock.t = at(2026, 12, 24, 8, 45);
  ctx.shareHandover();
  ok('Share sends exactly the text she read, not a fresh one', out.shared === read, out.shared);
  els.hoOwn.value = 'Bottles are in the fridge.';
  ctx.refreshHandover();
  const after = els.hoNote.textContent;
  ok('her own line changes the note, and nothing else does', after.indexOf('Bottles are in the fridge.') > 0 && after.split('\n')[0] === 'Bo, Thursday 8:40 AM' && after.indexOf('8:44') < 0, after);
  els.hoOwn.value = 'Bottles are in the fridge. Nap at noon.';   // typed, but the screen has not caught up yet
  ctx.copyHandover();
  ok('Copy sends the text on the screen, even a keystroke ahead of it', out.copied === after, out.copied);
  ok('each tap is counted as which button, nothing else', out.counted.join() === 'rhythm.card:note_shared,rhythm.card:note_copied', out.counted);
  const three = homeBox(html, { now: NOW, state: mk([{ id: 'b1', name: 'Bo' }, { id: 'b2', name: 'Robin' }, { id: 'b3', name: 'Wren' }]) });
  three.ctx.openHandover();
  ok('three babies: "the babies", never "both"', /whoever is with the babies\./.test(three.out.sheet) && /whoever is with the babies\./.test(three.ctx.handoverRow()) && !/both/i.test(three.out.sheet + three.ctx.handoverRow()), three.ctx.handoverRow());
  ok('three babies: one note names all three', (three.els.hoNote.textContent.split('\n')[0] || '') === 'Bo, Robin and Wren, Thursday 8:40 AM', three.els.hoNote.textContent.split('\n')[0]);
  return { fail, failed };
}
const SHEET_MUTANTS = [
  ['Share builds a fresh note', "function shareHandover(){ const t=hoShown();", "function shareHandover(){ const t=CubbyRhythm.note(handoverInput(''));"],
  ['Copy builds a fresh note', "  const t=hoShown(); if(!t) return; rhythmCount('note_copied');", "  const t=handoverText(); if(!t) return; rhythmCount('note_copied');"],
  ['the note is not fixed when the sheet opens', "_hoBase=handoverInput(''); _hoBase.events=state.events.slice();", "_hoBase=handoverInput('');"],
  ['three babies are "both"', "  const who=bs.length>1?'the babies':escapeHtml(bs[0].name||'your baby');\n  return `<button class=\"ho-row\"", "  const who=bs.length>1?'both babies':escapeHtml(bs[0].name||'your baby');\n  return `<button class=\"ho-row\""],
];

/* The page and the service worker load it the way the card needs: before the first render, and offline. */
function wiring() {
  let fail = 0;
  const ok = (n, c) => { console.log((c ? '  ok   ' : '  FAIL ') + n); if (!c) fail++; };
  const html = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'app', 'sw.js'), 'utf8');
  const tag = html.indexOf('<script src="rhythm.js"></script>'), app = html.indexOf('LITTLE LOG: baby activity tracker');
  ok('index.html loads rhythm.js without defer, ahead of the app script that renders home', tag > 0 && app > tag);
  ok('the service worker precaches it, so the card works offline', /'\/app\/rhythm\.js'/.test(sw.slice(sw.indexOf('const ASSETS'), sw.indexOf('];', sw.indexOf('const ASSETS')))));
  const count = (html.match(/function rhythmCount\(outcome\)\{[^\n]*\n/) || [''])[0];
  ok('counting sends which button, never the note', /cubbyTrack\('rhythm\.card',\{outcome:outcome\}\)/.test(count) && !/note|text|name/i.test(count.replace(/rhythmCount|outcome/g, '')));
  return fail;
}

const real = require(SRC);
console.log('Today\'s rhythm: app/rhythm.js on made-up logs');
console.log('\n0. wiring');
let bad = wiring();
console.log('\n12. the sheet sends what she read (index.html\'s own code, in node)');
bad += sheetChecks(fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8'), false).fail;
const r = suite(real, false);
bad += r.fail;
if (process.argv.includes('--self-test')) {
  console.log('\n5. broken copies of app/rhythm.js must each fail');
  const src = fs.readFileSync(SRC, 'utf8');
  MUTANTS.forEach(([name, from, to]) => {
    const pairs = Array.isArray(from) ? from : [[from, to]];
    let mut = src, lost = false;
    pairs.forEach(([a, b]) => { if (mut.split(a).length !== 2) lost = true; else mut = mut.replace(a, b); });
    if (lost) { bad++; console.log('  FAIL mutant "' + name + '" no longer matches the source exactly once'); return; }
    let m; try { m = suite(loadFrom(mut), true); } catch (e) { m = { fail: 1, failed: ['threw ' + e.message] }; }
    if (m.fail > 0) console.log('  ok   red: ' + name + ' (' + m.fail + ': ' + m.failed[0] + ')');
    else { bad++; console.log('  FAIL survived: ' + name); }
  });
  const PAGE = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
  SHEET_MUTANTS.forEach(([name, from, to]) => {
    if (PAGE.split(from).length !== 2) { bad++; console.log('  FAIL mutant "' + name + '" no longer matches index.html exactly once'); return; }
    const m = sheetChecks(PAGE.replace(from, to), true);
    if (m.fail > 0) console.log('  ok   red: ' + name + ' (' + m.failed[0] + ')');
    else { bad++; console.log('  FAIL survived: ' + name); }
  });
}
console.log('\n' + (bad ? 'RHYTHM: FAIL (' + bad + ')' : 'RHYTHM: PASS (' + r.pass + ' checks)'));
process.exit(bad ? 1 : 0);
