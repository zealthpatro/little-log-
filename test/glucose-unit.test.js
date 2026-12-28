/* A glucose reading keeps the unit it was taken in, wherever it is shown or compared.
 *
 * The unit on the record is only what the next reading will be typed in, and it can be switched. The report for a visit put it over every
 * reading, the list of readings claimed it for all of them, and a reading was saved in it even when another phone had switched it while
 * the sheet was open.
 *
 * Judged on the real functions, lifted out of app/index.html by name and run in a sandbox.
 *
 *   node test/glucose-unit.test.js [--self-test]     (tools/gates.js: glucose-unit)
 *   --self-test: broken copies, each of which must turn its own row red, and only a row that is green in the app */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const APP = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
const DAY = 86400000, NOW = Date.UTC(2026, 11, 20, 12);
const FUNCS = ['pregVisitSummary', 'pregReportDate', 'glucoseCtxLabel', 'glucoseUnitLabel', 'escapeHtml', 'renderGlucoseLog', 'saveGlucose', 'openGlucoseTracker', 'condCfg', 'glucoseTarget', 'glucoseOver'];
/* One top-level function: a line of its own, or up to the first line that is only its closing brace (as in test/record-words.test.js). */
function take(src, name) {
  const i = src.search(new RegExp('\\nfunction ' + name + '\\(')); if (i < 0) return '';
  const line = src.slice(i + 1, src.indexOf('\n', i + 1));
  try { new vm.Script(line); return line; } catch (e) { return src.slice(i + 1, src.indexOf('\n}', i) + 2); }
}
function app(src, p) {
  const box = {}, said = [];
  const c = { console, Date, JSON, Math, box, said, state: { pregnancy: p }, $: (s) => box[s], toast: (t) => said.push(t), openSheet: (h) => { c.sheet = h; },
    now: () => NOW, uid: () => 'k', getWhen: () => NOW, hArg: String, fmtClock: () => '', dayLabel: () => '', apptSortKey: () => 0, triName: () => '', pregTri: () => 2, pregWeek: () => 24, pregDaysToGo: () => 100, pregReportWho: () => '', pregCareLabel: () => '',
    PREG: { conditions: { gdm: { targets: { mmol: { fasting: 5.3, post1: 7.8 }, mgdl: { fasting: 95, post1: 140 } } } } }, PREG_DISCLAIM: '', I: {} };
  c.tryingRecordCount = () => 0;
  ['closeSheet', 'render', 'persist', 'ensurePregFields'].forEach((n) => { c[n] = () => {}; });
  ['wwa', 'segRow', 'timeStrip'].forEach((n) => { c[n] = () => ''; });
  ['pregCanSee', 'pregIsOwner', 'pregHealthCanWrite', 'pregHealthIsOwner', 'pregHealthReady', 'pregHealthLoaded', 'viewerIsCarrier'].forEach((n) => { c[n] = () => true; });
  c.window = c; vm.createContext(c);
  vm.runInContext([(src.match(/\nlet glucoseDraft=[^\n]*;/) || [''])[0]].concat(FUNCS.map((f) => take(src, f))).join('\n'), c);
  return c;
}
const L = {
  report: 'the report for a visit: after a switch, 95 is still in mg/dL',
  latest: 'its "latest" says its own unit, and the heading claims none for all',
  same: 'with one unit throughout it reads the same way',
  words: 'the rest of its line is as it was',
  saved: 'switched on another phone while the sheet is open: saved in the unit she typed under',
  note: 'and the note after saving compares like with like',
  list: 'the list of readings: each in its own unit, and no unit claimed for all',
  share: 'the share in target holds each reading to the limit of its own unit',
  one: 'with one unit throughout the list says so, as before',
};
function judge(src) {
  const out = [], ok = (n, c, x) => out.push({ n, c: !!c, x }), line = (t, r) => (t.match(r) || [''])[0];
  const us = { id: 'us', at: NOW - 2 * DAY, val: 95, unit: 'mgdl', context: 'fasting' }, eu = { id: 'eu', at: NOW - DAY, val: 5.1, unit: 'mmol', context: 'fasting' };
  const of = (glucose, glucoseUnit) => app(src, { glucose, glucoseUnit, appts: [] });
  try {
    const mixed = of([us, eu], 'mmol').pregVisitSummary(), at = line(mixed, /Glucose[\s\S]{0,140}/);
    ok(L.report, /: 95 mg\/dL \(/.test(mixed) && /: 5\.1 mmol\/L \(/.test(mixed) && !/95 mmol/.test(mixed), at);
    const last = of([us], 'mmol').pregVisitSummary(); ok(L.latest, /Glucose \(1 reading\): latest 95 mg\/dL on /.test(last), line(last, /Glucose.*/));
    const same = of([eu], 'mmol').pregVisitSummary(); ok(L.same, /Glucose \(1 reading\): latest 5\.1 mmol\/L on /.test(same), line(same, /Glucose.*/));
    ok(L.words, (mixed.match(/^  • .+: [\d.]+.* \(fasting\)$/gm) || []).length === 2, at);
    const save = (first, other, typed) => { const p = { glucose: [], glucoseUnit: first }, c = app(src, p); c.renderGlucoseLog(); if (other) p.glucoseUnit = other; c.box['#glVal'] = { value: typed }; c.saveGlucose(); return p.glucose[0].val + ' ' + p.glucose[0].unit + (/above/.test(c.said.join()) ? ', above' : ''); };
    const a = save('mmol', 'mgdl', '6'), b = save('mgdl', 'mmol', '90'), d = save('mgdl', null, '99');
    ok(L.saved, /^6 mmol/.test(a) && /^90 mgdl/.test(b), [a, b]);
    ok(L.note, /above$/.test(a) && !/above/.test(b) && d === '99 mgdl, above', [a, b, d]);
    const t = of([us, eu], 'mmol'); t.openGlucoseTracker();
    ok(L.list, />95 mg\/dL</.test(t.sheet) && />5\.1 mmol\/L</.test(t.sheet) && t.sheet.includes('Your blood glucose readings.<'), line(t.sheet, /Your blood glucose[^<]*/));
    ok(L.share, />100%</.test(t.sheet) && !/above target/.test(t.sheet), line(t.sheet, /ts-big">[^<]*/));
    const one = of([eu], 'mmol'); one.openGlucoseTracker(); ok(L.one, one.sheet.includes('Your blood glucose readings, in mmol/L.'), line(one.sheet, /Your blood glucose[^<]*/));
  } catch (e) { ok('(it runs)', false, String(e && e.stack).slice(0, 300)); }
  return out;
}

let fail = 0;
const real = judge(APP);
real.forEach((r) => { if (!r.c) fail++; console.log((r.c ? '  ok   ' : '  FAIL ') + r.n + (r.c ? '' : '\n         got: ' + JSON.stringify(r.x))); });
if (process.argv.includes('--self-test')) {
  console.log('\nbroken copies');
  const GLV = "const glv=r=>r.val+' '+glucoseUnitLabel(r.unit||p.glucoseUnit||'mmol');";
  [
    ['bare numbers', L.report, GLV, 'const glv=r=>r.val;'],
    ['every reading in the unit of today', L.latest, GLV, "const glv=r=>r.val+' '+glucoseUnitLabel(p.glucoseUnit||'mmol');"],
    ['one unit over them all again', L.same, "L.push('Glucose ('+nRead(gl.length)+'): latest '", "L.push('Glucose ('+nRead(gl.length)+', '+(p.glucoseUnit||'mmol')+'): latest '"],
    ['when it was taken is dropped', L.words, "+glv(r)+(r.context?' ('+r.context+')':'')", '+glv(r)'],
    ['saved in the unit of the other phone', L.saved, 'const unit=glucoseDraft.unit||p.glucoseUnit;', 'const unit=p.glucoseUnit;'],
    ['the note compares with the other unit', L.note, 'toast(glucoseOver(v,glucoseDraft.context,unit)?', 'toast(glucoseOver(v,glucoseDraft.context,p.glucoseUnit)?'],
    ['one unit claimed for a mixed list', L.list, "${all.every(g=>g.unit===unit)?', in '+ul:''}", ', in ${ul}'],
    ['the share compares with the unit of today', L.share, 'rated.filter(g=>!glucoseOver(g.val,g.context,g.unit))', 'rated.filter(g=>!glucoseOver(g.val,g.context,unit))'],
    ['no unit claimed at all', L.one, "${all.every(g=>g.unit===unit)?', in '+ul:''}", ''],
  ].forEach(([name, row, a, b]) => {
    const once = APP.split(a).length === 2, green = real.some((r) => r.n === row && r.c), red = once && judge(APP.replace(a, () => b)).some((r) => r.n === row && !r.c), good = green && red;
    if (!good) fail++;
    console.log((good ? '  ok   ' : '  FAIL ') + name + ' -> "' + row + '"' + (good ? ' is red' : once ? ': green in the app ' + green + ', red in the copy ' + red : ': the line to change is not there exactly once'));
  });
}
console.log('\nGLUCOSE-UNIT: ' + (fail ? 'FAIL (' + fail + ')' : 'PASS'));
process.exit(fail ? 1 : 0);
