/* The closing sheet closes the pregnancy it was opened on, and no other.
 *
 * If another one is there by the time of the tap, or its stage changed, or the baby was born, the tap closes the sheet,
 * clears nothing, keeps nothing, and shows what is there.
 *
 * Judged on the real sheet: confirmEndPregnancy draws it, and the tap runs what its own button says. Lifted by name out of
 * app/index.html, with the real owner check out of app/store-firebase.js.
 *
 *   node test/end-sheet.test.js [--self-test]     (tools/gates.js: end-sheet)
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'app', f), 'utf8');
const PAGE = read('index.html'), STORE = read('store-firebase.js');
function block(src, head) {
  const at = src.indexOf(head); if (at < 0) return '';
  for (let j = src.indexOf('{', at), d = 0; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) return src.slice(at, j + 1); }
  return '';
}
const FNS = ['confirmEndPregnancy', 'endPregnancy', 'endSheetOf', 'pregIsOwner'];
const HERS = () => ({ ownerUid: 'her', createdAt: 100, stage: 'expecting', bornBabyId: null, moments: [{ photoId: 'scan' }], journey: { saved: {} } });

function phone(page, was, me) {
  const did = [], sb = { console, did, state: { babies: [], pregnancyArchive: [], pregnancy: was }, auth: { currentUser: { uid: me || 'her' } }, sheet: null,
    openSheet: (h) => { sb.sheet = h; }, closeSheet: () => { sb.sheet = null; }, render: () => did.push('drawn'), toast: (t) => did.push('said ' + t), persist: () => did.push('saved'),
    pregSwapReady: () => true, pregJourneyShared: () => [], widgetWipe: () => did.push('widget emptied'), closeHubIfAny() {}, tryingRecord: () => ({}), tryingRecordPhrase: () => '', tryingRecordCount: () => 0,
    now: () => 1, uid: () => 'new', myUid: () => sb.auth.currentUser.uid, pregWeek: () => 12, escapeHtml: String, PhotoStore: { del: (id) => did.push('photo ' + id) } };
  sb.window = { LL: { pregClear: () => did.push('cleared') } };
  vm.createContext(sb);
  vm.runInContext('let endSheetFor=null;\n' + FNS.map((n) => block(page, '\nfunction ' + n + '(')).join('\n') + '\n' + block(STORE, '\n  window.LL.matIsOwner = ') + ';', sb);
  sb.open = () => { vm.runInContext('confirmEndPregnancy()', sb); return !!sb.sheet; };
  // The button on the sheet that is up, by what it says it does.
  sb.tap = (call) => { if (!(sb.sheet || '').includes('onclick="' + call + '"')) { did.push('no such button'); return; } vm.runInContext(call, sb); };
  sb.end = () => did.join(', ') + ' | ' + (sb.sheet ? 'sheet up' : 'no sheet') + ' | ' + (sb.state.pregnancy ? sb.state.pregnancy.createdAt + ' stands' : 'none') + ' | kept ' + sb.state.pregnancyArchive.length;
  return sb;
}
const NOTHING = (at) => 'drawn | no sheet | ' + at + ' stands | kept 0';
function rows(page) {
  const red = [], all = [], row = (n, got, want) => { all.push(n); if (got !== want) red.push(n + '\n         got:       ' + got + '\n         should be: ' + want); };
  const run = (was, then, call, again) => { const P = phone(page, was); if (!P.open()) return 'the sheet did not open'; then(P.state); P.tap(call); if (again) { P.did.length = 0; P.open(); P.tap(call); } return P.end(); };
  const KEEP = 'endPregnancy(true)', CLEAR = 'endPregnancy(false)', next = (s) => { s.pregnancy = Object.assign(HERS(), { createdAt: 200, moments: [{ photoId: 'new-scan' }] }); };
  const born = (s) => { s.pregnancy = Object.assign(HERS(), { bornBabyId: 'robin' }); }, trying = () => Object.assign(HERS(), { stage: 'planning', moments: [] });
  for (const [n, call] of [['clear', CLEAR], ['keep', KEEP]]) {
    row('a new one was started on her other phone: ' + n + ' leaves it alone', run(HERS(), next, call), NOTHING(200));
    row('the baby was born there: ' + n + ' leaves it alone', run(HERS(), born, call), NOTHING(100));
  }
  row('a new one was started there: Stop tracking leaves it alone', run(trying(), next, CLEAR), NOTHING(200));
  row('a test was positive there: Stop tracking leaves it alone', run(trying(), (s) => { s.pregnancy = Object.assign(trying(), { stage: 'expecting' }); }, CLEAR), NOTHING(100));
  row('the sheet opened again is for the one that is there now', run(HERS(), next, CLEAR, true), 'widget emptied, photo new-scan, cleared, saved, drawn | no sheet | none | kept 0');
  // The ordinary close is as it was, also when the same pregnancy came in anew from the server, with one more photo.
  const more = (s) => { s.pregnancy = Object.assign(HERS(), { moments: [{ photoId: 'scan' }, { photoId: 'later' }] }); };
  row('the same one: cleared', run(HERS(), () => {}, CLEAR), 'widget emptied, photo scan, cleared, saved, drawn | no sheet | none | kept 0');
  row('the same one, come in anew: cleared', run(HERS(), more, CLEAR), 'widget emptied, photo scan, photo later, cleared, saved, drawn | no sheet | none | kept 0');
  row('the same one, come in anew: kept', run(HERS(), more, KEEP), 'widget emptied, cleared, saved, drawn | no sheet | none | kept 1');
  row('trying, the same one: stopped', run(trying(), () => {}, CLEAR), 'widget emptied, cleared, saved, drawn | no sheet | none | kept 0');
  row('it is gone already: the sheet goes, and nothing else', run(HERS(), (s) => { s.pregnancy = null; }, CLEAR), ' | no sheet | none | kept 0');
  const D = phone(page, HERS(), 'him'); row('someone she shares it with: the sheet never opens', D.open() + ' ' + D.end(), 'false said Only the person whose journey this is can close it | no sheet | 100 stands | kept 0');
  row('nothing else on the page closes a pregnancy', String((page.match(/onclick="endPregnancy\(/g) || []).length + ' of ' + (block(page, '\nfunction confirmEndPregnancy(').match(/onclick="endPregnancy\(/g) || []).length + ', called elsewhere: ' + (page.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '').match(/endPregnancy\((?!keep\))/g) || []).length), '3 of 3, called elsewhere: 3');
  return { red, all };
}

let bad = 0; const say = (ok, n) => { if (!ok) bad++; console.log((ok ? '  ok   ' : '  FAIL ') + n); };
const { red, all } = rows(PAGE); all.forEach((n) => say(!red.some((r) => r.startsWith(n + '\n')), n)); red.forEach((r) => console.log('       ' + r));
if (process.argv.includes('--self-test')) {
  console.log('\nbroken copies: each must turn its own row red');
  for (const [n, a, b, want] of [
    ['the tap asks nothing', 'if(endSheetFor!==null && endSheetFor!==endSheetOf(p))', 'if(false)', 'a new one was started on her other phone: keep'],
    ['only clearing asks', 'if(endSheetFor!==null && endSheetFor!==endSheetOf(p))', 'if(!keep && endSheetFor!==endSheetOf(p))', 'a new one was started on her other phone: keep'],
    ['a birth does not count', 'p.createdAt,p.stage,p.bornBabyId', 'p.createdAt,p.stage', 'the baby was born there: clear'],
    ['a positive test does not count', 'p.createdAt,p.stage,p.bornBabyId', 'p.createdAt,p.bornBabyId', 'a test was positive there'],
    ['a new one does not count', 'p.createdAt,p.stage,p.bornBabyId', 'p.stage,p.bornBabyId', 'a new one was started on her other phone: clear'],
    ['one more photo counts as another', 'p.createdAt,p.stage,p.bornBabyId', 'p.createdAt,p.stage,p.bornBabyId,p.moments.length', 'the same one, come in anew: cleared'],
    ['the sheet remembers the first one for good', '  endSheetFor=endSheetOf(p);', '  if(!endSheetFor) endSheetFor=endSheetOf(p);', 'the sheet opened again'],
    ['the screen is not drawn again', '{ closeSheet(); render(); return; }   // nothing is cleared', '{ closeSheet(); return; }   // nothing is cleared', 'the baby was born there: keep'],
    ['anyone may open it', "&& !pregIsOwner()){ closeSheet(); toast('Only the person whose journey this is can close it'); return; }\n  if(!pregSwapReady()) return;", '&& false){}\n  if(!pregSwapReady()) return;', 'someone she shares it with']]) {
    if (PAGE.split(a).length !== 2) { say(false, 'broken copy, ' + n + ': its line is not found once'); continue; }
    const got = rows(PAGE.replace(a, () => b)).red; say(got.some((r) => r.startsWith(want)), 'broken copy, ' + n + ': ' + got.length + ' red');
  }
}
console.log('\n' + (bad ? 'END-SHEET: FAIL' : 'END-SHEET: PASS')); process.exit(bad ? 1 : 0);
