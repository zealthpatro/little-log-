/* What is half typed for one person never waits in another's box.
 *
 * 1. An allergy.
 * openFoodPrefs keeps what is typed under "Add another allergy", so that a tap on a chip, which draws the sheet
 * again, does not lose it. It was kept in one place for every child: "penicillin" typed for one and not added was
 * waiting in the box of the next child she opened, one tap on Add away from that child's list. Now each child's own
 * is kept apart, and coming back to the first child still finds it.
 *
 * 2. A due date. Two of the four doors into that form ("Already expecting?" on the trying form, and the link that opens
 * it) did not start it afresh: a date typed earlier was filled in again, after a pregnancy had been closed, or for the
 * next account on the same phone. Every door starts it empty now.
 *
 * Judged on the real functions, lifted out of app/index.html by name and run in a sandbox. The sheet's own input is
 * read out of the markup, and what it does as she types is its own oninput, run as written.
 *
 *   node test/half-typed.test.js [--self-test]     (tools/gates.js: half-typed)
 *   --self-test: broken copies, each of which must turn its own line red, and only a line that is green in the app
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const INDEX = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');

// The whole `function name(...) {...}` declaration, by brace matching (as in test/blob-merge.test.js).
function lift(src, name) {
  const m = new RegExp('\\n\\s*function ' + name + '\\s*\\(').exec(src);
  if (!m) return null;
  for (let j = src.indexOf('{', m.index), depth = 0; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(m.index, j + 1);
  }
  return null;
}
const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function judge(src) {
  const out = [], ok = (n, c, x) => out.push({ n, c: !!c, x });
  const need = ['openFoodPrefs', 'toggleAllergy', 'addCustomAllergy', 'switchBaby', 'escapeHtml', 'jArg', 'hArg'].map((n) => [n, lift(src, n)]);
  const decl = /\nlet customAllergyDraft=[^;]+;/.exec(src);
  const leaving = /customAllergyDraft=[^;]+;/.exec(lift(src, 'cubbyEmptyPage') || (/cubbyEmptyPage *= *function[\s\S]{0,6000}/.exec(src) || [''])[0]);
  const gone = need.filter((x) => !x[1]).map((x) => x[0]).concat(decl ? [] : ['the draft'], leaving ? [] : ['its line in cubbyEmptyPage']);
  ok('(app/index.html has everything this judges)', !gone.length, gone);
  if (gone.length) return out;
  const sb = {
    state: { babies: [{ id: 'mia', name: 'Mia', allergies: ['peanut'] }, { id: 'noor', name: 'Noor' }], activeBabyId: 'mia', settings: {} },
    html: '', box: null, viewingPreg: false, ALLERGENS: ['Peanut', 'Egg'], console,
    persist() {}, go() {}, render() {}, feedSolidsOn: () => false, babyIdentity: () => '', firstTastesPanel: () => '', capWord: (t) => t,
  };
  sb.activeBaby = () => sb.state.babies.find((b) => b.id === sb.state.activeBabyId);
  sb.closeSheet = () => { sb.box = null; };
  sb.openSheet = (h) => {
    const tag = (/<input id="customAllergy"[^>]*>/.exec(h) || [''])[0];
    const at = (k) => unescape((new RegExp(' ' + k + '="([^"]*)"').exec(tag) || ['', ''])[1]);
    sb.box = tag ? { value: at('value'), oninput: at('oninput'), dataset: { child: at('data-child') } } : null;
  };
  sb.$ = (q) => (q === '#customAllergy' ? sb.box : null);
  vm.createContext(sb);
  vm.runInContext(decl[0] + need.map((x) => x[1]).join('\n'), sb);
  const run = (code) => vm.runInContext(code, sb);
  const type = (t) => { sb.box.value = t; run('(function(){' + sb.box.oninput + '}).call(box)'); };
  const list = (id) => (sb.state.babies.find((b) => b.id === id).allergies || []).join();
  try {
    run('openFoodPrefs()'); type('Dr. "O\'Neill" <penicillin>'); run("toggleAllergy('mia','egg')");
    ok('a tap on a chip keeps what is half typed', sb.box.value === 'Dr. "O\'Neill" <penicillin>', sb.box.value);
    type('penicillin'); run("closeSheet(); switchBaby('noor'); openFoodPrefs()");
    ok('the next child opens with an empty box', sb.box.value === '', sb.box.value);
    run("addCustomAllergy('noor')");
    ok('and Add there adds nothing to that child', list('noor') === '', list('noor'));
    type('sesame'); run("closeSheet(); switchBaby('mia'); openFoodPrefs()");
    ok('coming back, the first child still has what was typed for them', sb.box.value === 'penicillin', sb.box.value);
    run("addCustomAllergy('mia')");
    ok('Add puts it on that child\'s list and empties the box', list('mia') === 'peanut,egg,penicillin' && sb.box.value === '', { list: list('mia'), box: sb.box.value });
    run("closeSheet(); switchBaby('noor'); openFoodPrefs()");
    ok('and leaves what waits for the other child', sb.box.value === 'sesame' && list('noor') === '', { box: sb.box.value, list: list('noor') });
    run(leaving[0] + ' openFoodPrefs()');
    ok('when someone leaves the page, nothing typed stays on it', sb.box.value === '', sb.box.value);
  } catch (e) { ok('(it runs)', false, String(e && e.message)); }
  return out.concat(dueDate(src));
}

const DOOR = 'a due date typed earlier is not in the form she opens from "We\'re trying"', LINK = 'nor in the one a link opens';
function dueDate(src) {
  const out = [], ok = (n, c, x) => out.push({ n, c: !!c, x });
  const need = ['openStartPregnancy', 'setPregMode', 'openExpectingSetup', 'openPlanningSetup', 'escapeHtml'].map((n) => [n, lift(src, n)]);
  const decl = /\nlet pregDraft *=[^;]+;/.exec(src), link = /else if\(dl\.stage==='expecting'\)(\{.*\})\n/.exec(src);
  const gone = need.filter((x) => !x[1]).map((x) => x[0]).concat(decl ? [] : ['the draft'], link ? [] : ['the link']);
  ok('(and everything the due date needs)', !gone.length, gone);
  if (gone.length) return out;
  const sb = { console, state: { babies: [], pregnancy: null, settings: {}, pregnancyArchive: [] }, PREG_DISCLAIM: '', html: '', dates: {} };
  sb.datePicker = (id, v) => { sb.dates[id] = v || ''; return ''; };
  ['wwa', 'countryPickerHtml', 'searchPickerHtml', 'privNote', 'tryingSincePairs'].forEach((n) => { sb[n] = () => ''; });
  Object.assign(sb, { pregSwapReady: () => true, viewerIsCarrier: () => true, detectCountry: () => 'us', now: () => 1, fertileCardHidden: () => false, pregArchiveList: () => [] });
  sb.openSheet = (h) => { sb.html = h; };
  sb.$ = (q) => (q.slice(1) in sb.dates ? { value: sb.dates[q.slice(1)] } : null);
  vm.createContext(sb);
  vm.runInContext(decl[0] + need.map((x) => x[1]).join('\n'), sb);
  const run = (code) => vm.runInContext(code, sb);
  const typed = () => { run('openStartPregnancy()'); sb.dates.pgDate = '2027-03-01'; run("setPregMode('lmp'); setPregMode('due')"); return sb.dates.pgDate; };
  try {
    const before = typed();
    ok('(a date typed stays while she looks at the other ways to answer)', before === '2027-03-01', before);
    run('openPlanningSetup()');
    const door = /onclick="([^"]+)">Already expecting\?/.exec(sb.html);
    sb.dates = {}; run(door ? door[1] : 'void 0');
    ok(DOOR, door && sb.dates.pgDate === '', sb.dates);
    typed(); sb.dates = {};
    run("(function(dl,hasPreg,_fn){" + link[1] + "})({stage:'expecting'},false,function(n){return this[n]}.bind(this))");
    ok(LINK, sb.dates.pgDate === '', sb.dates);
  } catch (e) { ok('(the due date runs)', false, String(e && e.message)); }
  return out;
}

let fail = 0;
const real = judge(INDEX);
real.forEach((r) => { if (!r.c) fail++; console.log((r.c ? '  ok   ' : '  FAIL ') + r.n + (r.c ? '' : '\n         got: ' + JSON.stringify(r.x))); });

if (process.argv.includes('--self-test')) {
  console.log('\nbroken copies');
  const DRAFT = /customAllergyDraft\[b\.id\]/, TYPE = /customAllergyDraft\[this\.dataset\.child\]/, DROP = 'delete customAllergyDraft[id];';
  const COPIES = [
    ['one place for every child, as it was', (s) => s.replace(DRAFT, 'customAllergyDraft.one').replace(TYPE, 'customAllergyDraft.one').replace(DROP, 'delete customAllergyDraft.one;'), 'the next child opens with an empty box'],
    ['what is typed is not kept', (s) => s.replace(TYPE, 'customAllergyDraft.none'), 'a tap on a chip keeps what is half typed'],
    ['Add empties every child\'s box', (s) => s.replace(DROP, 'customAllergyDraft={};'), 'and leaves what waits for the other child'],
    ['Add leaves the box full', (s) => s.replace(DROP, ''), 'Add puts it on that child\'s list and empties the box'],
    ['leaving the page keeps it', (s) => s.replace(/(contractionResumed=false; )customAllergyDraft=[^;]+;/, '$1customAllergyDraft=customAllergyDraft;'), 'when someone leaves the page, nothing typed stays on it'],
    ['"Already expecting?" does not start the form afresh, as it was', (s) => s.replace('onclick="openStartPregnancy()">Already expecting?', 'onclick="openExpectingSetup(\'due\')">Already expecting?'), DOOR],
    ['nor does the link, as it was', (s) => s.replace("var e=_fn('openStartPregnancy'); if(e) e();", "var e=_fn('openExpectingSetup'); if(e) e('due');"), LINK],
  ];
  COPIES.forEach(([name, cut, line]) => {
    const copy = cut(INDEX), green = real.some((r) => r.n === line && r.c), red = copy !== INDEX && judge(copy).some((r) => r.n === line && !r.c);
    if (!(green && red)) fail++;
    console.log((green && red ? '  ok   ' : '  FAIL ') + name + ' -> "' + line + '"' + (green && red ? ' is red' : copy === INDEX ? ': the copy is the app itself' : ': green in the app ' + green + ', red in the copy ' + red));
  });
}
console.log('\nHALF-TYPED: ' + (fail ? 'FAIL (' + fail + ')' : 'PASS'));
process.exit(fail ? 1 : 0);
