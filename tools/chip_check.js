#!/usr/bin/env node
/* Chip and ChipRow are the fourth code component (design/DESIGN-SYSTEM.md §4, docs/plans/2026-10-09-ADR-001-sdui.md).
 * A chip is one choice in a rail: a symptom, a doctor type, a visit reason, a doctor, a thing she noticed.
 * Each was a hand-written <div class="chip" onclick="..."> with the value baked into the handler string,
 * and one of those values was a doctor's id, which any member of the circle writes. The Health log
 * sheets' rails are one function now. Nothing on screen changes when a chip quietly starts printing a
 * word raw, when the doctor's id goes back into a handler string, or when someone hand-writes a new rail
 * beside the component. It just waits.
 *
 * So this states the chip's contract in its own words and holds chip and chipRow to it:
 *   - every label is escaped, and the only tags in a rail are the component's own
 *   - a 0 prints as 0; a missing label prints nothing, never "undefined"
 *   - each chip carries its own action and its args as values (a hostile id reads back as itself), the
 *     rail carries none, data-args only with real args, never an inline handler
 *   - the class is exactly "chip", or "chip sel" for the chosen one
 *   - an icon comes only from I's own keys, before the label and a space
 *   - a rail is one .chip-row holding exactly the chips it was given, in order; wrap:true lets it wrap
 *   - two rails match pinned copies
 *   - drawing a rail decides nothing: no handler runs, nothing renders
 *   - in app/index.html: the four Health sheets hold no hand-written chip or rail, the hand-written chips
 *     and rails left elsewhere only fall, every call names registry acts and is handed raw text, and
 *     exactly the five call sites
 * The registry and the dispatcher belong to tools/alert_pill_check.js, which reads chipRow calls too, and
 * tools/jaundice_symptom_check.js taps the symptom chips in a real browser.
 *
 * Static: escapeHtml and the component block run in a vm with stubs, no browser. The probes are plain
 * text: tags, quotes, ampersands, backslashes and numbers. No probe is a script. Calls are found by
 * tools/js_scan.js, which lexes the inline scripts, so none hides behind an accept="image/*". What a tap
 * does in the real sheets is tools/chip_taps_check.js.
 *
 *   node tools/chip_check.js               check the tree
 *   node tools/chip_check.js --self-test   first break the source many ways and require each break
 *                                          to turn its own numbered check red, then check the tree
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const J = require('./js_scan.js');

const ROOT = path.join(__dirname, '..');
const SELF_TEST = process.argv.includes('--self-test');

/* THE SPEC. Written here, not derived from the code it checks. */
// The Health log sheets: symptom, doctor type, visit reason, visit doctor, today I noticed.
const EXPECTED_CALLS = 5;
const SHEETS = ['renderSymptomSheet', 'renderDoctorEdit', 'renderVisitSheet', 'renderObsSheet'];
// Ratchets: they may fall and may not rise. Lower them when a migration takes more; never raise one to go green.
// Hand-written class="chip" and class="chip-row" in app/index.html, outside chip and chipRow.
const CHIP_CEILING = 32;
const ROW_CEILING = 26;
const ICONS = { plus: '<svg data-i="plus"></svg>', star: '<svg data-i="star"></svg>' };
const OWN_TAGS = ['div', 'svg'];
const OWN_ATTRS = ['class', 'data-act', 'data-args', 'data-i', 'style'];
const RECORDERS = ['render', 'openSheet', 'markSeen', 'pickSymptom', 'pickDocRole', 'pickVisitReason', 'pickVisitDoctor',
  'toggleVisitNewDoctor', 'toggleObsChip', 'renderSymptomSheet', 'renderVisitSheet', 'renderDoctorEdit', 'renderObsSheet'];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const lineOf = (s, i) => s.slice(0, i).split('\n').length;
const count = (s, sub) => s.split(sub).length - 1;

function slice(src, start, end, label) {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`cannot find ${label} (${JSON.stringify(start)}) in app/index.html`);
  const j = src.indexOf(end, i + start.length);
  if (j < 0) throw new Error(`cannot find the end of ${label} in app/index.html`);
  return src.slice(i, j + end.length);
}

/* escapeHtml plus the component block, in a fresh context each time, with every handler a chip could
   reach stubbed as a recorder, so a rail that does anything when drawn is seen. */
function load(src) {
  const esc = slice(src, 'function escapeHtml(s){', '\n', 'escapeHtml');
  const core = slice(src, 'const UI_ACTIONS=', '/* ---------- HOME ---------- */', 'the component block').replace('/* ---------- HOME ---------- */', '');
  const calls = [];
  const rec = (name) => function () { calls.push([name, Array.from(arguments)]); return false; };
  const ctx = { I: Object.assign({}, ICONS), document: { addEventListener: () => {} }, window: {} };
  RECORDERS.forEach((h) => { ctx[h] = rec(h); });
  vm.createContext(ctx);
  vm.runInContext(esc + '\n' + core + '\nthis.api = { chip, chipRow, UI_ACTIONS };', ctx);
  RECORDERS.forEach((h) => { ctx[h] = rec(h); });   // the block may define some of them itself; record over it
  return { api: ctx.api, calls, ctx };
}

/* A strict reader for the markup one card returns (the reader tools/set_item_check.js uses, copied):
   quoted attributes only, no stray < or >, every tag closed by its own name. Anything else throws. */
function parse(html) {
  const root = { tag: '#root', attrs: {}, kids: [], parent: null };
  let cur = root, i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    const text = html.slice(i, lt < 0 ? html.length : lt);
    if (text) {
      if (text.includes('>')) throw new Error('raw > in text ' + JSON.stringify(text));
      cur.kids.push({ text });
    }
    if (lt < 0) break;
    const rest = html.slice(lt);
    const close = /^<\/([a-z][a-z0-9]*)>/.exec(rest);
    if (close) {
      if (cur.tag !== close[1]) throw new Error(`</${close[1]}> closes <${cur.tag}>`);
      cur = cur.parent; i = lt + close[0].length; continue;
    }
    const open = /^<([a-z][a-z0-9]*)/.exec(rest);
    if (!open) throw new Error('stray < at ' + JSON.stringify(rest.slice(0, 30)));
    let j = lt + open[0].length; const attrs = {};
    for (;;) {
      const m = /^\s+([a-z][a-z0-9-]*)(?:="([^"]*)")?/.exec(html.slice(j));
      if (m) {
        if (own(attrs, m[1])) throw new Error('duplicate attribute ' + m[1]);
        attrs[m[1]] = m[2] === undefined ? '' : m[2]; j += m[0].length; continue;
      }
      if (html[j] === '>') { j++; break; }
      throw new Error('malformed tag ' + JSON.stringify(html.slice(lt, j + 24)));
    }
    const el = { tag: open[1], attrs, kids: [], parent: cur };
    cur.kids.push(el); cur = el; i = j;
  }
  if (cur !== root) throw new Error('unclosed <' + cur.tag + '>');
  return root;
}
const walk = (n, out = []) => { n.kids.forEach((k) => { if (k.tag) { out.push(k); walk(k, out); } }); return out; };
const byClass = (root, c) => walk(root).filter((e) => (e.attrs.class || '').split(' ').includes(c));
const one = (root, c) => { const l = byClass(root, c); if (l.length !== 1) throw new Error(`${l.length} .${c}`); return l[0]; };
const raw = (e) => e.kids.map((k) => (k.tag ? raw(k) : k.text)).join('');
// The markup inside an element, written back out the way the reader read it (attributes in order, quoted).
const inner = (e) => e.kids.map((k) => (k.tag ? `<${k.tag}${Object.keys(k.attrs).map((a) => ` ${a}="${k.attrs[a]}"`).join('')}>${inner(k)}</${k.tag}>` : k.text)).join('');
const textOf = (e) => e.kids.filter((k) => !k.tag).map((k) => k.text).join('');   // its own text, not its children's
const tags = (root, t) => walk(root).filter((e) => e.tag === t);
const elKids = (e) => e.kids.filter((k) => k.tag);
// The five entities escapeHtml writes, &amp; last so "&amp;quot;" comes back as "&quot;", as a browser does.
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/* The scanner tools/set_item_check.js uses, copied: it knows strings, templates and comments, so a ")" inside
   a title never ends a call early. */
function callArgs(s, start) {
  const stack = [{ t: 'code', b: 0 }]; let depth = 1;
  for (let i = start; i < s.length; i++) {
    const f = stack[stack.length - 1], c = s[i];
    if (f.t === 'code') {
      if (c === "'" || c === '"') stack.push({ t: 'str', q: c });
      else if (c === '`') stack.push({ t: 'tpl' });
      else if (c === '/' && s[i + 1] === '/') { const e = s.indexOf('\n', i); i = e < 0 ? s.length : e; }
      else if (c === '/' && s[i + 1] === '*') { const e = s.indexOf('*/', i + 2); i = e < 0 ? s.length : e + 1; }
      else if (c === '{') f.b++;
      else if (c === '}') { if (f.b === 0 && stack.length > 1) stack.pop(); else f.b--; }
      else if (stack.length === 1 && c === '(') depth++;
      else if (stack.length === 1 && c === ')' && --depth === 0) return s.slice(start, i);
    } else if (f.t === 'str') {
      if (c === '\\') i++; else if (c === f.q) stack.pop();
    } else if (c === '\\') i++;
    else if (c === '`') stack.pop();
    else if (c === '$' && s[i + 1] === '{') { stack.push({ t: 'code', b: 0 }); i++; }
  }
  throw new Error('unterminated call at line ' + lineOf(s, start));
}

// Every call of a function in app/index.html's code, with its argument text and index (tools/js_scan.js).
const calls = (s, name) => J.calls(s, name).map((c) => ({ fn: name, line: c.line, index: c.index, args: c.args }));
// The act a call names: the quoted name after each act:, or null when it is not a quoted name.
function actsIn(args) {
  const out = []; const re = /(?<![\w$.])act\s*:\s*/g; let m;
  while ((m = re.exec(args))) {
    const lit = /^(['"])([A-Za-z_$][\w$]*)\1/.exec(args.slice(m.index + m[0].length));
    out.push(lit ? lit[2] : null);
  }
  return out;
}

// A rail: exactly one top-level div.chip-row, and every element child of it a div whose class starts "chip".
function railOf(html) {
  const root = parse(html);
  const top = elKids(root);
  if (top.length !== 1 || root.kids.some((k) => !k.tag)) throw new Error('a rail is not exactly one element');
  if (top[0].tag !== 'div' || top[0].attrs.class !== 'chip-row') throw new Error('the rail is not <div class="chip-row">');
  return top[0];
}
// A hand-written chip or rail: the class token as a whole word right after class= (or className=), any quote.
const tokenRe = (tok) => new RegExp('class(?:Name)?\\s*=\\s*\\\\?["\'`][^"\'`]*?(?<![\\w-])' + tok + '(?![\\w-])', 'g');
const countTok = (s, tok) => (s.match(tokenRe(tok)) || []).length;
// The component's own text: function chip up to the end of function chipRow.
function chipFn(src) {
  const a = src.indexOf('function chip(p){'), r = src.indexOf('function chipRow(', a), b = src.indexOf('\n}\n', r);
  if (a < 0 || r < 0 || b < 0) throw new Error('cannot find function chip(p){ and function chipRow(');
  return { a, b: b + 3, text: src.slice(a, b + 3) };
}
function fnAt(src, name) {
  const a = src.indexOf('function ' + name + '('), b = src.indexOf('\n}\n', a);
  if (a < 0 || b < 0) throw new Error('cannot find function ' + name);
  return { a, b: b + 3, text: src.slice(a, b + 3) };
}
const back = (e) => { try { return JSON.parse(decode(e.attrs['data-args'] || '[]')); } catch (x) { return 'unparseable'; } };

const PROBE = `<i>x</i> "dbl" 'sgl' & co \\   9`;
const PROBE_ESC = `&lt;i&gt;x&lt;/i&gt; &quot;dbl&quot; &#39;sgl&#39; &amp; co \\   9`;

/* The pinned markup (check 7): the symptom rail and the visit sheet's doctor rail. The .chip CSS is written
   against exactly this shape. */
const SYMPTOM_PROPS = [[{ label: 'Cough', sel: true, act: 'pickSymptom', args: ['Cough'] }, { label: 'Rash', sel: false, act: 'pickSymptom', args: ['Rash'] }], { wrap: true }];
const SYMPTOM_GOLDEN = '<div class="chip-row" style="flex-wrap:wrap"><div class="chip sel" data-act="pickSymptom" data-args="[&quot;Cough&quot;]">Cough</div>'
  + '<div class="chip" data-act="pickSymptom" data-args="[&quot;Rash&quot;]">Rash</div></div>';
const DOCTOR_PROPS = [[{ label: 'Dr. Rao', sel: false, act: 'pickVisitDoctor', args: ['d1'] }, { icon: 'plus', label: 'New doctor', sel: true, act: 'toggleVisitNewDoctor' }], { wrap: true }];
const DOCTOR_GOLDEN = '<div class="chip-row" style="flex-wrap:wrap"><div class="chip" data-act="pickVisitDoctor" data-args="[&quot;d1&quot;]">Dr. Rao</div>'
  + '<div class="chip sel" data-act="toggleVisitNewDoctor"><svg data-i="plus"></svg> New doctor</div></div>';

const CHECKS = [
  ['every label is escaped, and the only tags in a rail are the component\'s own', (src) => {
    const { api } = load(src); const wrong = [];
    const html = api.chipRow([{ label: PROBE, act: 'pickSymptom', args: ['a'] }, { label: PROBE, icon: 'plus', sel: true, act: 'pickDocRole', args: ['b'] }]);
    const row = railOf(html);
    walk({ kids: [row] }).forEach((e) => {
      if (OWN_TAGS.indexOf(e.tag) < 0) wrong.push('a foreign tag <' + e.tag + '>');
      Object.keys(e.attrs).forEach((k) => { if (OWN_ATTRS.indexOf(k) < 0) wrong.push(`a foreign attribute ${k} on <${e.tag}>`); });
    });
    if (html.includes('<i>')) wrong.push('a raw <i> reached the markup');
    elKids(row).forEach((c, i) => { if (textOf(c).replace(/^ /, '') !== PROBE_ESC) wrong.push(`chip ${i} printed ${JSON.stringify(textOf(c))}`); });
    if (decode(textOf(elKids(row)[0])) !== PROBE) wrong.push('a label does not read back as typed');
    return wrong.length ? wrong : true;
  }],

  ['a 0 prints as "0", and a missing label prints nothing, never "undefined"', (src) => {
    const { api } = load(src); const wrong = [];
    const z = elKids(railOf(api.chipRow([{ label: 0, act: 'toggleObsChip', args: [0] }])))[0];
    if (raw(z) !== '0') wrong.push('a label of 0 printed ' + JSON.stringify(raw(z)));
    const html = api.chipRow([{ act: 'toggleObsChip' }, { label: null, act: 'toggleObsChip' }]);
    if (/undefined|null/.test(html)) wrong.push('a missing label printed undefined or null');
    elKids(railOf(html)).forEach((c) => { if (raw(c) !== '') wrong.push('a missing label printed ' + JSON.stringify(raw(c))); });
    return wrong.length ? wrong : true;
  }],

  ['each chip carries its own action with its args as values, the rail none, data-args only for real args, no inline handler', (src) => {
    const { api } = load(src); const wrong = [];
    ['a"b', "a'b", 'a\\b', '</div>', 'a b', 42, 'a&amp;b', "');alert(1);('"].forEach((id) => {
      const row = railOf(api.chipRow([{ label: 'Dr', act: 'pickVisitDoctor', args: [id] }, { label: 'x', act: 'pickVisitReason', args: ['Checkup'] }]));
      const acting = walk({ kids: [row] }).filter((e) => own(e.attrs, 'data-act'));
      const [a, b] = elKids(row);
      if (acting.length !== 2 || acting[0] !== a || acting[1] !== b) wrong.push(`id ${JSON.stringify(id)}: data-act on ${acting.map((e) => e.tag + '.' + (e.attrs.class || '')).join(', ')}`);
      if (a.attrs['data-act'] !== 'pickVisitDoctor' || !same(back(a), [id])) wrong.push(`id ${JSON.stringify(id)}: the chip carries ${a.attrs['data-act']} ${JSON.stringify(back(a))}`);
      if (b.attrs['data-act'] !== 'pickVisitReason' || !same(back(b), ['Checkup'])) wrong.push(`the second chip carries ${b.attrs['data-act']} ${JSON.stringify(back(b))}`);
    });
    const bare = railOf(api.chipRow([{ label: 'New doctor', act: 'toggleVisitNewDoctor' }, { label: 'y', act: 'toggleVisitNewDoctor', args: [] }]));
    walk({ kids: [bare] }).forEach((e) => { if (own(e.attrs, 'data-args')) wrong.push('data-args printed with no args, on ' + e.tag); });
    const html = api.chipRow(SYMPTOM_PROPS[0], SYMPTOM_PROPS[1]) + api.chipRow(DOCTOR_PROPS[0], DOCTOR_PROPS[1]);
    if (/\son[a-z]+\s*=/i.test(html)) wrong.push('a rail carries an inline handler');
    return wrong.length ? wrong : true;
  }],

  ['the class is exactly "chip", or "chip sel" for the chosen one', (src) => {
    const { api } = load(src); const wrong = [];
    [[true, 'chip sel'], ['x', 'chip sel'], [1, 'chip sel'], [false, 'chip'], [0, 'chip'], ['', 'chip'], [undefined, 'chip'], [null, 'chip']].forEach(([sel, want]) => {
      const c = elKids(railOf(api.chipRow([{ label: 'a', sel, act: 'pickSymptom', args: ['a'] }])))[0];
      if (c.attrs.class !== want) wrong.push(`sel ${JSON.stringify(sel)} drew class ${JSON.stringify(c.attrs.class)}`);
    });
    return wrong.length ? wrong : true;
  }],

  ['an icon comes only from I\'s own keys, before the label and one space', (src) => {
    const { api } = load(src); const wrong = [];
    const c = elKids(railOf(api.chipRow([{ icon: 'plus', label: 'New doctor', act: 'toggleVisitNewDoctor' }])))[0];
    if (inner(c) !== ICONS.plus + ' New doctor') wrong.push('plus drew ' + JSON.stringify(inner(c)));
    ['constructor', '__proto__', 'toString', 'nope', ''].forEach((ic) => {
      const d = elKids(railOf(api.chipRow([{ icon: ic, label: 'L', act: 'toggleVisitNewDoctor' }])))[0];
      if (inner(d) !== 'L') wrong.push(`icon ${JSON.stringify(ic)} drew ${JSON.stringify(inner(d))}`);
    });
    return wrong.length ? wrong : true;
  }],

  ['a rail is one .chip-row holding exactly its chips in order; wrap:true lets it wrap, and nothing else styles it', (src) => {
    const { api } = load(src); const wrong = [];
    const labels = ['one', 'two', 'three', 'four'];
    const row = railOf(api.chipRow(labels.map((l) => ({ label: l, act: 'pickSymptom', args: [l] }))));
    const got = elKids(row).map((c) => raw(c));
    if (!same(got, labels)) wrong.push('a rail of four printed ' + JSON.stringify(got));
    if (elKids(row).some((c) => c.tag !== 'div' || !/^chip( sel)?$/.test(c.attrs.class || ''))) wrong.push('a rail holds something that is not a chip');
    if (row.kids.some((k) => !k.tag)) wrong.push('text between the chips');
    [[undefined, undefined], [{}, undefined], [{ wrap: false }, undefined], [{ wrap: true }, 'flex-wrap:wrap']].forEach(([o, want]) => {
      const r = railOf(api.chipRow([{ label: 'a', act: 'pickSymptom', args: ['a'] }], o));
      if (r.attrs.style !== want) wrong.push(`options ${JSON.stringify(o)} drew style ${JSON.stringify(r.attrs.style)}`);
    });
    let empty;
    try { empty = railOf(api.chipRow()); } catch (e) { wrong.push('a rail with no chips threw: ' + e.message); }
    if (empty && empty.kids.length) wrong.push('a rail with no chips printed something');
    return wrong.length ? wrong : true;
  }],

  ['two rails match pinned copies (the symptom rail and the visit sheet\'s doctors)', (src) => {
    const { api } = load(src); const wrong = [];
    const s = api.chipRow(SYMPTOM_PROPS[0], SYMPTOM_PROPS[1]), d = api.chipRow(DOCTOR_PROPS[0], DOCTOR_PROPS[1]);
    if (s !== SYMPTOM_GOLDEN) wrong.push('the symptom rail drew ' + JSON.stringify(s));
    if (d !== DOCTOR_GOLDEN) wrong.push('the doctor rail drew ' + JSON.stringify(d));
    return wrong.length ? wrong : true;
  }],

  ['drawing a rail decides nothing: no handler runs and nothing renders', (src) => {
    const L = load(src); const wrong = [];
    L.calls.length = 0;
    L.api.chipRow(SYMPTOM_PROPS[0], SYMPTOM_PROPS[1]); L.api.chipRow(DOCTOR_PROPS[0], DOCTOR_PROPS[1]);
    L.api.chip({ label: 'a', act: 'toggleObsChip', args: [1] });
    if (L.calls.length) wrong.push('drawing called ' + JSON.stringify(L.calls));
    // The companion: the recorders are live, so a handler that did run would be seen.
    L.calls.length = 0; L.api.UI_ACTIONS.toggleObsChip(2);
    if (!same(L.calls, [['toggleObsChip', [2]]])) wrong.push('the recorders saw nothing when a handler ran: ' + JSON.stringify(L.calls));
    return wrong.length ? wrong : true;
  }],

  [`the four Health sheets (${SHEETS.join(', ')}) draw every rail with chipRow and hold no hand-written chip`, (src) => {
    const wrong = [];
    const all = calls(src, 'chipRow');
    SHEETS.forEach((name) => {
      const f = fnAt(src, name), body = f.text;
      const c = countTok(body, 'chip'), r = countTok(body, 'chip-row');
      if (c || r) wrong.push(`${name}: ${c} hand-written .chip and ${r} .chip-row`);
      if (!all.some((k) => k.index > f.a && k.index < f.b)) wrong.push(`${name} draws no chipRow`);
      if (/\sonclick\s*=\s*\\?"(?:pick|toggle)/.test(body)) wrong.push(`${name} builds a chip's onclick string`);
    });
    // The companion: the matcher finds a chip written the old way.
    if (countTok('x=`<div class="chip ${a?\'sel\':\'\'}" onclick="f()">`', 'chip') !== 1) wrong.push('the matcher cannot see a hand-written chip');
    return wrong.length ? wrong : true;
  }],

  [`hand-written chips and rails elsewhere in app/index.html can only fall (ceilings ${CHIP_CEILING} and ${ROW_CEILING})`, (src) => {
    const f = chipFn(src); const rest = src.slice(0, f.a) + src.slice(f.b);
    const c = countTok(rest, 'chip'), r = countTok(rest, 'chip-row');
    const wrong = [];
    // The companion: the matcher finds the component's own chip and rail, so a zero is a real zero.
    if (countTok(f.text, 'chip') !== 1 || countTok(f.text, 'chip-row') !== 1) wrong.push(`the matcher found ${countTok(f.text, 'chip')} .chip and ${countTok(f.text, 'chip-row')} .chip-row inside the component, want its own 1 and 1`);
    if (countTok('<div class="rm-chip"></div><div class="chip-rows"></div><div class="xchip"></div>', 'chip')) wrong.push('the matcher counts a class that only contains "chip"');
    if (c > CHIP_CEILING) wrong.push(`${c} hand-written .chip, ceiling ${CHIP_CEILING}: draw a new chip with chipRow`);
    if (r > ROW_CEILING) wrong.push(`${r} hand-written .chip-row, ceiling ${ROW_CEILING}: draw a new rail with chipRow`);
    // Exact, not only a ceiling: a count that fell and was not written down here could quietly rise again.
    if (c < CHIP_CEILING) wrong.push(`${c} hand-written .chip: lower CHIP_CEILING to ${c} in the same commit`);
    if (r < ROW_CEILING) wrong.push(`${r} hand-written .chip-row: lower ROW_CEILING to ${r} in the same commit`);
    return wrong.length ? wrong : { note: `hand-written .chip ${c}, .chip-row ${r}` };
  }],

  ['every chipRow call names registry acts as quoted names and is handed raw text (no escapeHtml, no entity)', (src) => {
    const { api } = load(src); const wrong = [];
    const list = calls(src, 'chipRow');
    list.forEach(({ line, args }) => {
      const acts = actsIn(args);
      if (!acts.length) wrong.push(`line ${line}: a call with no act`);
      acts.forEach((a) => { if (a === null) wrong.push(`line ${line}: an act that is not a quoted name`); else if (!own(api.UI_ACTIONS, a)) wrong.push(`line ${line}: act '${a}' is not in UI_ACTIONS`); });
      if (args.includes('escapeHtml(') || args.includes('hArg(')) wrong.push(`line ${line}: chipRow is handed escapeHtml or hArg output`);
      const e = /&(?:amp|lt|gt|quot|#39|rsquo);/.exec(args);
      if (e) wrong.push(`line ${line}: chipRow is handed the entity ${e[0]}`);
    });
    if (!list.length) wrong.push('the matcher found no chipRow call');
    return wrong.length ? wrong : true;
  }],

  [`exactly ${EXPECTED_CALLS} chipRow( call sites, each wrapping its chips onto more lines, and no other use of chip or chipRow (an alias, a .call) outside the component`, (src) => {
    // Staged: text, a string, comments and the definition are not calls; one after an accept="image/*"
    // template, one with a space before its bracket and one through window are.
    const staged = '<p>chipRow(1)</p><script>\nconst a = \'chipRow(\';\n// chipRow([])\n/* chipRow([]) */\nconst t = `<input accept="image/*">`;\n'
      + 'function chipRow(c,o){ return \'\'; }\nconst c = chipRow([{act:\'pickSymptom\'}]);\nconst d = window.chipRow ([]);\n</script>';
    const seen = calls(staged, 'chipRow').length;
    if (seen !== 2) return [`the scanner counted ${seen} calls in a staged text that holds two`];
    if (J.refs('<script>const f=chipRow;</script>', 'chipRow').length !== 1) return ['the scanner cannot see an alias'];
    const f = chipFn(src), wrong = [];
    ['chip', 'chipRow'].forEach((n) => J.refs(src, n).filter((r) => r.index < f.a || r.index > f.b).forEach((r) => wrong.push(`line ${r.line}: ${n} used other than by a call`)));
    const strays = calls(src, 'chip').filter((c) => c.index < f.a || c.index > f.b);
    strays.forEach((c) => wrong.push(`line ${c.line}: a lone chip( outside a rail (draw it with chipRow)`));
    const list = calls(src, 'chipRow');
    const note = `chipRow( call sites: ${list.length} (lines ${list.map((c) => c.line).join(', ')})`;
    if (list.length !== EXPECTED_CALLS) wrong.push(`found ${list.length}, the spec says ${EXPECTED_CALLS}. A rail added or removed on purpose edits EXPECTED_CALLS in tools/chip_check.js in the same commit.`, note);
    /* Every Health rail wraps: unwrapped, the symptom rail is 1661px of chips in a 276px sheet at 320px, two
       of fifteen in view (skeptic, 6 Dec 2026). tools/chip_taps_check.js measures the same on screen. */
    list.filter((c) => !/,\s*\{\s*wrap\s*:\s*true\s*\}\s*$/.test(c.args)).forEach((c) => wrong.push(`line ${c.line}: a rail that does not wrap (end the call with ,{wrap:true})`));
    return wrong.length ? wrong : { note };
  }]
];

// A check returns true, or { note } to pass and say something, or a list of what is wrong.
function run(T) {
  return CHECKS.map(([name, fn], i) => {
    let r;
    try { r = fn(T.index, T); } catch (e) { r = ['threw: ' + e.message]; }
    const ok = r === true || (!!r && !Array.isArray(r) && typeof r.note === 'string');
    return { n: i + 1, name, ok, note: ok && r !== true ? r.note : null, detail: ok ? null : r };
  });
}

/* Each break names the numbered check it must turn red. A break whose search text is not in its file exactly
   once is itself a failure: the source moved, and a self-test that mutates nothing proves nothing. */
const swap = (from, to) => (T) => (T.index.split(from).length === 2 ? Object.assign({}, T, { index: T.index.replace(from, () => to) }) : T);
const CHIP_RET = 'return `<div class="chip${p.sel?\' sel\':\'\'}"${uiAct(p.act,p.args)}>${ico}${uiTxt(p.label)}</div>`;';
const ROW_RET = 'return `<div class="chip-row"${o&&o.wrap?\' style="flex-wrap:wrap"\':\'\'}>${(chips||[]).map(chip).join(\'\')}</div>`;';
// Anchored on chip's own opening line: uiButton draws its icon with the same text, so the bare line is in the file twice.
const CHIP_OPEN = 'function chip(p){\n  ';
const ICO = CHIP_OPEN + "const ico=p.icon&&Object.prototype.hasOwnProperty.call(I,p.icon)?I[p.icon]+' ':'';";
const MUTATIONS = [
  ['the label printed raw', 1, swap(CHIP_RET, CHIP_RET.replace('${uiTxt(p.label)}', '${p.label}'))],
  ['the label goes straight to escapeHtml, which drops 0', 2, swap(CHIP_RET, CHIP_RET.replace('${uiTxt(p.label)}', '${escapeHtml(p.label)}'))],
  ['the label falls back to the act', 2, swap(CHIP_RET, CHIP_RET.replace('${uiTxt(p.label)}', '${uiTxt(p.label||p.act)}'))],
  ['a chip drops its args', 3, swap(CHIP_RET, CHIP_RET.replace('${uiAct(p.act,p.args)}', '${uiAct(p.act)}'))],
  ['a chip builds an onclick string', 3, swap(CHIP_RET, CHIP_RET.replace('${uiAct(p.act,p.args)}', ' onclick="${uiTxt(p.act)}(${uiTxt(JSON.stringify(p.args||[]))})"'))],
  ['the rail carries the first chip\'s action', 3, swap(ROW_RET, ROW_RET.replace('<div class="chip-row"', '<div class="chip-row"${uiAct((chips||[{}])[0].act)}'))],
  ['every chip carries the first chip\'s args', 3, swap('(chips||[]).map(chip).join', '(chips||[]).map(c=>chip(Object.assign({},c,{args:(chips[0]||{}).args}))).join')],
  ['the old class shape, with its trailing space', 4, swap(CHIP_RET, CHIP_RET.replace("class=\"chip${p.sel?' sel':''}\"", "class=\"chip ${p.sel?'sel':''}\""))],
  ['sel tested as === true', 4, swap(CHIP_RET, CHIP_RET.replace('${p.sel?', '${p.sel===true?'))],
  ['the icon looked up without the own-key test', 5, swap(ICO, CHIP_OPEN + "const ico=p.icon&&I[p.icon]?I[p.icon]+' ':'';")],
  ['the icon loses its space', 5, swap(ICO, ICO.replace("I[p.icon]+' '", 'I[p.icon]'))],
  ['the icon after the label', 5, swap(CHIP_RET, CHIP_RET.replace('${ico}${uiTxt(p.label)}', '${uiTxt(p.label)}${ico}'))],
  ['wrap always on', 6, swap(ROW_RET, ROW_RET.replace('${o&&o.wrap?\' style="flex-wrap:wrap"\':\'\'}', ' style="flex-wrap:wrap"'))],
  ['wrap carries white-space too', 6, swap(ROW_RET, ROW_RET.replace('style="flex-wrap:wrap"', 'style="flex-wrap:wrap;white-space:normal"'))],
  ['no chips throws', 6, swap(ROW_RET, ROW_RET.replace('(chips||[])', 'chips'))],
  ['the rail drops its last chip', 6, swap('(chips||[]).map(chip)', '(chips||[]).slice(0,-1).map(chip)')],
  ['chips joined by a newline', 7, swap(ROW_RET, ROW_RET.replace(".join('')", ".join('\\n')"))],
  ['the rail renamed', 7, swap(ROW_RET, ROW_RET.replace('class="chip-row"', 'class="chip-rail"'))],
  ['drawing a chip renders', 8, swap(ICO, ICO + ' if(p.sel) render();')],
  ['a hand-written chip back in the visit sheet', 9, swap('${docChips}${newForm}', '${docChips}<div class="chip" onclick="toggleVisitNewDoctor()">New</div>${newForm}')],
  ['the symptom rail hand-written again', 9, swap("  const chips=chipRow(SYMPTOMS.map(s=>({label:s, sel:d.symptom===s, act:'pickSymptom', args:[s]})),{wrap:true});",
    "  const chips=`<div class=\"chip-row\">${SYMPTOMS.map(s=>`<div class=\"chip\" data-act=\"pickSymptom\">${s}</div>`).join('')}</div>`;")],
  ['a new hand-written chip elsewhere', 10, swap('/* ---------- HOME ---------- */', 'const extraChip = \'<div class="chip">x</div>\';\n/* ---------- HOME ---------- */')],
  ['a new hand-written rail elsewhere', 10, swap('/* ---------- HOME ---------- */', 'const extraRow = \'<div class="chip-row"></div>\';\n/* ---------- HOME ---------- */')],
  ['the component\'s class hidden from the matcher', 10, swap(CHIP_RET, CHIP_RET.replace('class="chip${', 'class="${\'chi\'+\'p\'}${'))],
  ['a call names an act the registry lacks', 11, swap("act:'pickVisitReason', args:[r]", "act:'pickVisitReasonX', args:[r]")],
  ['a call is handed escaped text', 11, swap("label:dc.name||dc.role||'Doctor'", "label:escapeHtml(dc.name||dc.role||'Doctor')")],
  ['a call is handed an entity', 11, swap("{icon:'plus', label:'New doctor'", "{icon:'plus', label:'New &amp; doctor'")],
  ['a sixth call site', 12, swap('/* ---------- HOME ---------- */', "const extraRail = () => chipRow([{label:'x', act:'pickSymptom', args:['x']}]);\n/* ---------- HOME ---------- */")],
  ['a rail after an accept="image/*" (the old scanner could not see it)', 12, swap('  // editor\n', "  // editor\n  const extraRail = chipRow([{label:'x', act:'pickSymptom', args:['x']}]);\n")],
  ['a rail with a space before its bracket', 12, swap('/* ---------- HOME ---------- */', "const extraRail = () => chipRow ([{label:'x', act:'pickSymptom', args:['x']}]);\n/* ---------- HOME ---------- */")],
  ['chipRow under another name', 12, swap('/* ---------- HOME ---------- */', 'const rail2 = chipRow;\n/* ---------- HOME ---------- */')],
  ['a lone chip drawn outside a rail', 12, swap('/* ---------- HOME ---------- */', "const oneChip = () => chip({label:'x', act:'pickSymptom', args:['x']});\n/* ---------- HOME ---------- */")],
  ['a hand-written chip retired and the ceiling left high', 10, swap('class="chip ${photoEditor.cutout?', 'class="chap ${photoEditor.cutout?')],
  ['a rail that no longer wraps', 12, swap("act:'pickSymptom', args:[s]})),{wrap:true});", "act:'pickSymptom', args:[s]})));")],
  ['a call site removed', 12, swap("  const chips=chipRow(OBS_CHIPS.map((c,i)=>({label:c, sel:obsDraft.tags.indexOf(c)>=0, act:'toggleObsChip', args:[i]})),{wrap:true});", "  const chips='';")]
];

function selfTest(T) {
  let good = true;
  MUTATIONS.forEach(([label, n, mutate]) => {
    const bent = mutate(T);
    const applied = bent !== T;
    const red = applied ? run(bent).filter((r) => !r.ok).map((r) => r.n) : [];
    const pass = applied && red.indexOf(n) >= 0;
    if (!pass) good = false;
    console.log(`  self-test ${pass ? 'ok ' : 'BAD'} ${label} -> check ${n}${!applied ? ' (mutation did not apply: the source moved)' : (pass ? '' : ' (stayed green; red were ' + JSON.stringify(red) + ')')}`);
  });
  return good;
}

const T = { index: fs.readFileSync(path.join(ROOT, 'app/index.html'), 'utf8') };
if (SELF_TEST) {
  console.log('self-test: every break must turn its own numbered check red');
  if (!selfTest(T)) { console.error('chip: FAIL, self-test broken; a gate that cannot go red proves nothing'); process.exit(1); }
}
const results = run(T);
results.forEach((r) => console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${String(r.n).padStart(2)} ${r.name}${r.note ? '\n          ' + r.note : ''}${r.ok ? '' : '\n         got: ' + JSON.stringify(r.detail)}`));
const failed = results.filter((r) => !r.ok).length;
if (failed) { console.error(`chip: FAIL, ${failed} of ${results.length} checks`); process.exit(1); }
console.log(`chip: PASS, ${results.length} checks${SELF_TEST ? `, ${MUTATIONS.length} breaks each went red` : ''}`);
