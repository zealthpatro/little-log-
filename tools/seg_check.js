#!/usr/bin/env node
/* SegRow is the fifth code component (design/DESIGN-SYSTEM.md §4, docs/plans/2026-10-09-ADR-001-sdui.md).
 * A segmented control is one of two or three, side by side: Log and Album's tabs, On and Off in settings,
 * Baby, Child or Auto. There were 18: 17 strips written by hand plus setItem's own. 16 of them built onclick
 * strings (setItem's and the feed reminder's mode already used uiAct), and one of those carried a value a
 * member of the circle writes, a guardian's uid, escaped by hand. Two more escaped constants the same way (a
 * push category, a condition key). They are one function now. Nothing on screen changes when a strip quietly
 * prints a word raw, when a uid goes back into a handler string, when an Off sends true, or when someone
 * hand-writes a new strip beside the component.
 *
 * So this states the strip's contract in its own words and holds segRow to it:
 *   - every label is escaped, and the only tags and attributes are the component's own
 *   - a 0 prints as 0; a missing label prints nothing, never "undefined"
 *   - each button carries its own action and its args as values (a hostile uid reads back as itself), the
 *     strip none, data-args only with real args, never an inline handler
 *   - every button is type="button", its class exactly "" or "on"; the strip's class is "seg", plus
 *     "seg-full" when full, plus one more only if it is a plain name
 *   - an id (the strip's or a button's) and a group label are escaped, and printed only when given
 *   - a strip holds exactly the buttons it was given, in order, nothing between them
 *   - three strips match pinned copies (Log's tabs, the feed reminder's mode, nausea's Yes and No)
 *   - drawing a strip decides nothing: no handler runs, nothing renders
 *   - in app/index.html: no hand-written .seg or .seg-full is left anywhere (exact, at 0). It reads every
 *     class= value through any ${...} in it, every className = or += and class or className key, and every
 *     classList and setAttribute('class') call, so a ternary, a concatenated or a classList strip is
 *     counted too. A class, or an element's classList, kept in a variable first is not read
 *   - every call, setItem's strips too, names registry acts and is handed raw text (no escapeHtml, hArg,
 *     jArg or uiTxt output, no entity); exactly the 18 call sites, with no other use of segRow (an alias, a
 *     .call, a quoted name such as window['segRow']). Only setItem's own segRow(p.seg), inside setItem, is
 *     passed over, and a setItem (the component, not a method such as localStorage.setItem) handed anything
 *     but one plain object is a failure
 *   - every option's label matches the value it sends: On and Yes send true, Off and No false (with no args,
 *     On calls an enable and Off a disable), and a value strip's labels map to their values by a table
 *     written here. An option or a call this cannot read is a failure, never a pass, and so is setItem
 *     used other than by a call
 * The registry and the dispatcher belong to tools/alert_pill_check.js, which reads segRow calls too. What
 * a tap does on the real screens is tools/seg_taps_check.js.
 *
 * Static: escapeHtml and the component block run in a vm with stubs, no browser. The probes are plain
 * text. Calls are found by tools/js_scan.js, which lexes the inline scripts.
 *
 *   node tools/seg_check.js               check the tree
 *   node tools/seg_check.js --self-test   first break the source many ways and require each break
 *                                         to turn its own numbered check red, then check the tree
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const J = require('./js_scan.js');

const ROOT = path.join(__dirname, '..');
const SELF_TEST = process.argv.includes('--self-test');

/* THE SPEC. Written here, not derived from the code it checks. */
// Log and Album's tabs, the stage sheet, the sex control, setItem's own strip, the feed reminder's mode,
// medicine alerts, push categories, push itself, guardians, the guess game (three), gentle mode (two),
// conditions, glucose timing, nausea.
const EXPECTED_CALLS = 19;
// Hand-written class="seg" and class="seg-full" outside segRow. Exact: every strip is on the component.
const SEG_CEILING = 0;
const FULL_CEILING = 0;
const OWN_TAGS = ['div', 'button'];
const OWN_ATTRS = ['class', 'data-act', 'data-args', 'type', 'id', 'role', 'aria-label'];
const RECORDERS = ['render', 'openSheet', 'setLogTab', 'setAlbumTab', 'setStageOverride', 'openStageSheet', 'pickSex',
  'setMedAlerts', 'setPushAllow', 'enablePush', 'disablePush', 'setGuardian', 'setMyGuess', 'revealSex', 'setGentle',
  'setCondition', 'setGlucoseTiming', 'setNzFluids', 'setFeedMode', 'setRemind', 'setQuietHours', 'setQuietAllow'];
// What each label sends (check 12). On and Yes send true, Off and No false, as the last arg.
const ONOFF = { On: true, Yes: true, Off: false, No: false };
// A value strip's labels and the value each one sends. A new label is added here in the same commit.
const LABEL_VALUE = {
  Log: 'log', 'All days': 'log', Rituals: 'rituals', Stats: 'stats',                          // Log's tabs
  Photos: 'photos', Moments: 'milestones', Keepsakes: 'memories',          // Album's tabs
  Baby: 'baby', Child: 'child', Auto: 'auto',                              // the stage sheet
  'After the last feed': 'after', 'At set times': 'times',                 // the feed reminder's mode
  '🎀 Girl': 'F', '💙 Boy': 'M',                                           // the guess game and the reveal
  'One of each': 'MF', 'Two girls': 'FF', 'Two boys': 'MM',                // the twins' reveal
  '1 hour': '1', '2 hours': '2',                                           // glucose timing
  'Prefer not to say': '', Girl: 'F', Boy: 'M'                             // the sex control (SEX_OPTS)
};

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function slice(src, start, end, label) {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`cannot find ${label} (${JSON.stringify(start)}) in app/index.html`);
  const j = src.indexOf(end, i + start.length);
  if (j < 0) throw new Error(`cannot find the end of ${label} in app/index.html`);
  return src.slice(i, j + end.length);
}

/* escapeHtml plus the component block, in a fresh context each time, with every handler a strip could
   reach stubbed as a recorder, so a strip that does anything when drawn is seen. */
function load(src) {
  const esc = slice(src, 'function escapeHtml(s){', '\n', 'escapeHtml');
  const core = slice(src, 'const UI_ACTIONS=', '/* ---------- HOME ---------- */', 'the component block').replace('/* ---------- HOME ---------- */', '');
  const calls = [];
  const rec = (name) => function () { calls.push([name, Array.from(arguments)]); return false; };
  const ctx = { I: {}, document: { addEventListener: () => {} }, window: {} };
  RECORDERS.forEach((h) => { ctx[h] = rec(h); });
  vm.createContext(ctx);
  vm.runInContext(esc + '\n' + core + '\nthis.api = { segRow, UI_ACTIONS };', ctx);
  RECORDERS.forEach((h) => { ctx[h] = rec(h); });   // the block may define some of them itself; record over it
  return { api: ctx.api, calls, ctx };
}

/* A strict reader for the markup one strip returns (the reader tools/chip_check.js uses, copied): quoted
   attributes only, no stray < or >, every tag closed by its own name. Anything else throws. */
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
const raw = (e) => e.kids.map((k) => (k.tag ? raw(k) : k.text)).join('');
const textOf = (e) => e.kids.filter((k) => !k.tag).map((k) => k.text).join('');
const elKids = (e) => e.kids.filter((k) => k.tag);
// The five entities escapeHtml writes, &amp; last so "&amp;quot;" comes back as "&quot;", as a browser does.
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const back = (e) => { try { return JSON.parse(decode(e.attrs['data-args'] || '[]')); } catch (x) { return 'unparseable'; } };

// Every call of a function in app/index.html's code, with its argument text and index (tools/js_scan.js),
// and p, the arguments as a piece (below) for reading their structure.
const calls = (s, name) => {
  const code = J.scrub(s);
  return J.calls(s, name).map((c) => {
    const a = code.indexOf('(', c.index) + 1;
    return { fn: name, line: c.line, index: c.index, args: c.args, p: { src: s, code, a, b: a + c.args.length } };
  });
};

/* Reading a strip's options (checks 10 and 12). A piece is {src, code, a, b}: the source, js_scan's scrubbed
   copy of it (the text of strings and templates blank, code kept, every index the same) and a range in both.
   Structure (brackets, commas, keys) is read on the code, so a comma or a bracket in copy never splits
   anything; a quoted value is read from the source at the same place. */
const OPENERS = '([{', CLOSERS = ')]}';
const ps = (p) => p.src.slice(p.a, p.b), pc = (p) => p.code.slice(p.a, p.b);
const sub = (p, a, b) => ({ src: p.src, code: p.code, a, b });
function trimP(p) {
  let a = p.a, b = p.b;
  while (a < b && /\s/.test(p.code[a])) a++;
  while (b > a && /\s/.test(p.code[b - 1])) b--;
  return sub(p, a, b);
}
function closeOf(p, i) {
  let d = 0;
  for (let k = i; k < p.b; k++) { const ch = p.code[k]; if (OPENERS.includes(ch)) d++; else if (CLOSERS.includes(ch) && --d === 0) return k; }
  return -1;
}
function openOf(p, i) {
  let d = 0;
  for (let k = i; k >= p.a; k--) { const ch = p.code[k]; if (CLOSERS.includes(ch)) d++; else if (OPENERS.includes(ch) && --d === 0) return k; }
  return -1;
}
// The pieces between top-level commas, trimmed; a trailing comma adds nothing, a hole is an empty piece.
function splitTop(p) {
  const out = []; let d = 0, from = p.a;
  for (let k = p.a; k < p.b; k++) {
    const ch = p.code[k];
    if (OPENERS.includes(ch)) d++; else if (CLOSERS.includes(ch)) d--;
    else if (ch === ',' && d === 0) { out.push(trimP(sub(p, from, k))); from = k + 1; }
  }
  const last = trimP(sub(p, from, p.b));
  if (last.a < last.b) out.push(last);
  return out;
}
// The inside of a piece that is exactly one bracketed group opened by open, or null.
function inside(p, open) {
  p = trimP(p);
  return p.a < p.b && p.code[p.a] === open && closeOf(p, p.a) === p.b - 1 ? sub(p, p.a + 1, p.b - 1) : null;
}
const listOf = (p) => { const i = p && inside(p, '['); return i ? splitTop(i) : null; };
// A plain object literal's properties, name to value piece; null for anything else (a spread, a quoted or
// computed key, a shorthand, a key twice).
function propsOf(p) {
  const i = inside(p, '{'); if (!i) return null;
  const out = new Map();
  for (const e of splitTop(i)) {
    const m = /^([A-Za-z_$][\w$]*)\s*:/.exec(pc(e));
    if (!m || out.has(m[1])) return null;
    out.set(m[1], trimP(sub(e, e.a + m[0].length, e.b)));
  }
  return out;
}
// The value of a piece that is one quoted string and nothing else, or undefined. The code shows it as a
// quote, blanks and the same quote, so evaluating its source can only make a string.
function strOf(p) {
  if (!p) return undefined;
  p = trimP(p);
  if (!/^(['"`])\s*\1$/.test(pc(p))) return undefined;
  try { const v = vm.runInNewContext(ps(p), {}, { timeout: 50 }); return typeof v === 'string' ? v : undefined; } catch (e) { return undefined; }
}
const reEsc = (s) => s.replace(/[$]/g, '\\$');
// The list a const names: `const NAME=[...]`, declared once in the file under any keyword, or null.
function constList(src, name) {
  const code = J.scrub(src);
  const decl = [...code.matchAll(new RegExp('(?<![\\w$.])(?:const|let|var|function)\\s+' + reEsc(name) + '(?![\\w$])', 'g'))];
  if (decl.length !== 1 || !decl[0][0].startsWith('const')) return null;
  const whole = { src, code, a: 0, b: code.length };
  const eq = /^\s*=\s*/.exec(code.slice(decl[0].index + decl[0][0].length));
  if (!eq) return null;
  const a = decl[0].index + decl[0][0].length + eq[0].length;
  const e = code[a] === '[' ? closeOf(whole, a) : -1;
  return e < 0 ? null : { list: listOf(sub(whole, a, e + 1)), line: J.lineAt(src, a) };
}

/* Check 12's reader. A strip's options come in one of two shapes, and an option neither can read fails:
     [{label:'On', ..., act, args:[..., true]}, ...]               a list of objects, keys in any order
     PAIRS.map(([v,l])=>({label:l, ..., args:[..., v]}))          value and label pairs mapped to options,
                                                                  PAIRS a list there or a const list,
                                                                  the map's parameter a pair or one name (o[1])
   It returns how many options it read and pushes onto bad what is wrong. */
function readOption(e, line, bad, cant) {
  const o = propsOf(e);
  if (!o) return cant('an option that is not a plain object literal');
  const label = strOf(o.get('label'));
  if (typeof label !== 'string') return cant('a label that is not a quoted string');
  const args = o.has('args') ? listOf(o.get('args')) : null;
  if (o.has('args') && (!args || !args.length || args.some((x) => x.a === x.b))) return cant(`'${label}' has args that are not a plain list`);
  const last = args && args[args.length - 1];
  if (own(ONOFF, label)) {
    const want = ONOFF[label];
    if (last) { if (pc(last) !== String(want)) bad.push(`line ${line}: '${label}' sends ${ps(last)}, it must send ${want}`); return 1; }
    const act = strOf(o.get('act'));
    if (label === 'Yes' || label === 'No' || typeof act !== 'string') return cant(`'${label}' has neither args nor a quoted act`);
    if (!(want ? /^enable(?![a-z\d_$])/ : /^disable(?![a-z\d_$])/).test(act)) bad.push(`line ${line}: '${label}' sends nothing and names ${act}, which must start with ${want ? 'enable' : 'disable'}`);
    return 1;
  }
  if (own(LABEL_VALUE, label)) {
    const v = strOf(last);
    if (typeof v !== 'string') return cant(`'${label}' does not send a quoted value last`);
    if (v !== LABEL_VALUE[label]) bad.push(`line ${line}: '${label}' sends '${v}', the SPEC says '${LABEL_VALUE[label]}'`);
    return 1;
  }
  return cant(`the label '${label}' is not On, Off, Yes or No, nor in the SPEC: add it to the SPEC`);
}
function readStrip(p, line, src, bad) {
  const cant = (why) => { bad.push(`a strip option this check cannot read: line ${line} (${why})`); return 0; };
  p = trimP(p);
  const list = listOf(p);
  if (list) {
    if (!list.length) return cant('an empty list');
    return list.reduce((n, e) => n + readOption(e, line, bad, cant), 0);
  }
  if (!pc(p).endsWith(')')) return cant('neither a list of options nor pairs mapped to them');
  const open = openOf(p, p.b - 1);
  const head = trimP(sub(p, p.a, open));
  const mm = /\.\s*map\s*$/.exec(pc(head));
  if (open < 0 || !mm) return cant('neither a list of options nor pairs mapped to them');
  const base = trimP(sub(p, head.a, head.a + mm.index)), fn = trimP(sub(p, open + 1, p.b - 1));
  const arrow = pc(fn).indexOf('=>');
  if (arrow < 0) return cant('the map is not an arrow function');
  const params = pc(fn).slice(0, arrow).trim();
  const ID = '[A-Za-z_$][\\w$]*';
  let at, m;
  // at(text) is the index into the pair that an expression names, or -1.
  if ((m = new RegExp(`^\\(\\s*\\[\\s*(${ID})\\s*,\\s*(${ID})\\s*\\]\\s*\\)$`).exec(params))) {
    const names = [m[1], m[2]]; at = (t) => (names[0] !== names[1] ? names.indexOf(t.trim()) : -1);
  } else if ((m = new RegExp(`^\\(?\\s*(${ID})\\s*\\)?$`).exec(params))) {
    const k = new RegExp(`^${reEsc(m[1])}\\s*\\[\\s*(\\d)\\s*\\]$`); at = (t) => { const x = k.exec(t.trim()); return x ? +x[1] : -1; };
  } else return cant('the map\'s parameter is neither a pair ([v,l]) nor one name');
  const body = inside(sub(fn, fn.a + arrow + 2, fn.b), '('), o = body && propsOf(body);
  if (!o || !o.has('label') || !o.has('args')) return cant('the map does not return a plain {label, ..., args}');
  const li = at(pc(o.get('label')));
  if (li < 0) return cant('the label is not one element of the pair');
  const args = listOf(o.get('args'));
  if (!args || !args.length) return cant('the args are not a plain list');
  const vi = at(pc(args[args.length - 1]));
  if (vi < 0) { bad.push(`line ${line}: every option sends ${ps(args[args.length - 1])}, not the value in its own pair`); return 0; }
  if (vi === li) { bad.push(`line ${line}: every option sends its own label, not its value`); return 0; }
  let pairs = listOf(base), where = '';
  if (!pairs && new RegExp(`^${ID}$`).test(pc(base))) {
    const c = constList(src, pc(base));
    if (!c || !c.list) return cant(`${pc(base)} is not one const list`);
    pairs = c.list; where = ` (${pc(base)}, line ${c.line})`;
  }
  if (!pairs || !pairs.length) return cant('the pairs are not a list');
  let n = 0;
  pairs.forEach((q) => {
    const el = listOf(q);
    const label = el && strOf(el[li]), value = el && strOf(el[vi]);
    if (typeof label !== 'string' || typeof value !== 'string') return cant(`a pair that is not quoted strings${where}`);
    n++;
    if (!own(LABEL_VALUE, label)) bad.push(`line ${line}${where}: the label '${label}' is not in the SPEC: add it to the SPEC`);
    else if (LABEL_VALUE[label] !== value) bad.push(`line ${line}${where}: '${label}' sends '${value}', the SPEC says '${LABEL_VALUE[label]}'`);
  });
  return n;
}
// A setItem call's seg: value. When the call is not one plain object, the text from seg: to the call's end.
function segOf(c) {
  const m = /(?<![\w$.-])seg\s*:/.exec(pc(c.p));
  if (!m) return null;
  const parts = splitTop(c.p), pr = parts.length === 1 ? propsOf(parts[0]) : null;
  if (pr) return pr.has('seg') ? pr.get('seg') : null;
  return trimP(sub(c.p, c.p.a + m.index + m[0].length, c.p.b));
}
// setItem hands its caller's strip on as segRow(p.seg). That one call, inside function setItem itself, is not
// a strip of its own; the same text anywhere else is a call like any other, read and held to every rule.
function passOn(src, c) {
  const a = src.indexOf('function setItem('), b = a < 0 ? -1 : src.indexOf('\n}\n', a);
  return c.args.trim() === 'p.seg' && b > a && c.index > a && c.index < b;
}
// The component's setItem calls: not localStorage.setItem or any other method of that name.
function items(src) {
  const code = J.scrub(src);
  return calls(src, 'setItem').filter((c) => !/\.\s*$/.test(code.slice(Math.max(0, c.index - 8), c.index)));
}
// A setItem call handed something other than one plain object, with no seg: in it (a variable, a helper's
// result, a spread, a shorthand seg): its strip, if it has one, is built where this cannot read it.
const unreadItem = (c) => !segOf(c) && !(splitTop(c.p).length === 1 && propsOf(splitTop(c.p)[0]));
// Those calls, and every use of setItem other than a call (an alias, a .call), as lines this cannot read.
const unreadItems = (src) => items(src).filter(unreadItem).map((c) => ({ line: c.line, what: 'setItem is handed something other than one plain object' }))
  .concat(J.refs(src, 'setItem').map((r) => ({ line: r.line, what: 'setItem used other than by a call' })));
// Every strip a caller hands over: segRow's first argument (not setItem's own pass-through) and setItem's seg:.
function strips(src) {
  const out = [];
  calls(src, 'segRow').forEach((c) => {
    if (passOn(src, c)) return;
    out.push({ line: c.line, p: splitTop(c.p)[0] || c.p });
  });
  items(src).forEach((c) => { const s = segOf(c); if (s) out.push({ line: c.line, p: s }); });
  return out;
}
// The escaping helpers, each as a whole call: a strip is handed raw text and escapes it itself.
const ESCAPERS = /(?<![\w$.])(escapeHtml|hArg|jArg|uiTxt)\s*\(/;
// The act a call names: the quoted name after each act:, or null when it is not a quoted name.
function actsIn(args) {
  const out = []; const re = /(?<![\w$.])act\s*:\s*/g; let m;
  while ((m = re.exec(args))) {
    const lit = /^(['"])([A-Za-z_$][\w$]*)\1/.exec(args.slice(m.index + m[0].length));
    out.push(lit ? lit[2] : null);
  }
  return out;
}
// A strip: exactly one top-level div whose class starts "seg".
function stripOf(html) {
  const root = parse(html);
  const top = elKids(root);
  if (top.length !== 1 || root.kids.some((k) => !k.tag)) throw new Error('a strip is not exactly one element');
  if (top[0].tag !== 'div' || !/^seg(\s|$)/.test(top[0].attrs.class || '')) throw new Error('the strip is not <div class="seg...">');
  return top[0];
}
/* A hand-written strip (check 9): the whole token seg or seg-full in anything a class can be given.
     class="…", class=\"…\" inside a string, class=seg unquoted: the value from its quote to the matching one
       (an unquoted one to its first space or >), with the strings inside any ${...} in it, so
       class="${full?'seg seg-full':'seg'}" and '<div class="'+'seg'+'">' both count, and so does a
       concatenation that runs on over the next lines
     className = …, className += … and a class or className key ({className:'seg'}): every string in the
       expression, to its ; or , or the bracket that closes round it, so a ternary over lines counts
     classList.add, .toggle, .replace(…) and setAttribute('class', …): the strings in the arguments
   A value runs at most 600 characters, and a ${...}, a call or an expression at most a few thousand, and
   the scan starts again after each opening quote, so one that never closes hides nothing after it.
   A class or a classList held in a variable first (const S='seg', const cl=el.classList) is not read. */
const TOKS = { seg: /(?<![\w$.-])seg(?![\w-])/g, 'seg-full': /(?<![\w$.-])seg-full(?![\w-])/g };
// From just inside ( or ${ to its closer, or with no closer from the start of an expression to its end (a ;
// or a , outside brackets, or the bracket that closes round it): the text of every string in it.
function codeStrings(s, i, closer) {
  const opener = closer === ')' ? '(' : '{'; let d = 0, strs = '';
  for (let n = 0; i < s.length && n < 4000; i++, n++) {
    const ch = s[i];
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      for (; j < s.length && s[j] !== ch && s[j] !== '\n'; j++) if (s[j] === '\\') j++;
      strs += ' ' + s.slice(i + 1, j) + ' '; i = j; continue;
    }
    if (ch === '`') { const t = tplText(s, i + 1); strs += ' ' + t.text + ' '; i = t.end; continue; }
    if (!closer) {
      if (OPENERS.includes(ch)) d++;
      else if (CLOSERS.includes(ch)) { if (d === 0) return { end: i, strs }; d--; }
      else if (d === 0 && (ch === ';' || ch === ',')) return { end: i, strs };
    } else if (ch === opener) d++;
    else if (ch === closer) { if (d === 0) return { end: i, strs }; d--; }
  }
  return { end: i, strs };
}
function tplText(s, i) {   // from just inside a backtick to its close: its text, with the strings of its ${...}
  let text = '';
  for (let n = 0; i < s.length && n < 4000; i++, n++) {
    const ch = s[i];
    if (ch === '\\') { text += s[i + 1] || ''; i++; continue; }
    if (ch === '`') return { end: i, text };
    if (ch === '$' && s[i + 1] === '{') { const e = codeStrings(s, i + 2, '}'); text += ' ' + e.strs + ' '; i = e.end; continue; }
    text += ch;
  }
  return { end: i, text };
}
function attrValue(s, i, q, escaped) {   // from just inside the opening quote to the matching closing one
  let text = '';
  for (let n = 0; i < s.length && n < 600; i++, n++) {
    if (escaped ? s[i] === '\\' && s[i + 1] === q : s[i] === q) break;
    if (s[i] === '$' && s[i + 1] === '{') { const e = codeStrings(s, i + 2, '}'); text += ' ' + e.strs + ' '; i = e.end; continue; }
    text += s[i];
  }
  return text;
}
function bareValue(s, i) {   // an unquoted value (class=seg, class=${...}): to the first space, > or quote
  let text = '';
  for (let n = 0; i < s.length && n < 200; i++, n++) {
    if (/[\s>'"`]/.test(s[i])) break;
    if (s[i] === '$' && s[i + 1] === '{') { const e = codeStrings(s, i + 2, '}'); text += ' ' + e.strs + ' '; i = e.end; continue; }
    text += s[i];
  }
  return text;
}
function classTexts(s) {
  const out = [];
  const each = (re, read) => { let m; while ((m = re.exec(s))) out.push(read(m)); };
  each(/(?<![\w$-])class\s*=(?!=)\s*(\\?)(["'`])/g, (m) => attrValue(s, m.index + m[0].length, m[2], m[1] === '\\'));
  each(/(?<![\w$-])class\s*=(?!=)\s*(?![\s\\"'`])/g, (m) => bareValue(s, m.index + m[0].length));
  each(/(?<![\w$-])className\s*(?:\+=|=(?![=>]))|(?<![\w$.-])class(?:Name)?\s*:/g, (m) => codeStrings(s, m.index + m[0].length, null).strs);
  each(/\.classList\s*\.\s*(?:add|toggle|replace)\s*\(|\.setAttribute\s*\(\s*(['"`])class\1\s*,/g, (m) => codeStrings(s, m.index + m[0].length, ')').strs);
  return out;
}
const countTok = (s, tok) => classTexts(s).reduce((n, t) => n + (t.match(TOKS[tok]) || []).length, 0);
// The component's own text: function segRow( up to its closing brace, or null when there is none.
function segFn(src) {
  const a = src.indexOf('function segRow('), b = src.indexOf('\n}\n', a);
  if (a < 0 || b < 0) return null;
  return { a, b: b + 3, text: src.slice(a, b + 3) };
}
// Uses of segRow outside the component that are not calls: an alias or a .call (js_scan's refs), and the
// name in quotes, window['segRow'], read from the raw text because the scanner blanks strings.
const QUOTED = /(['"`])segRow\1/g;
function strays(src, f) {
  const out = (i) => !f || i < f.a || i > f.b;
  return J.refs(src, 'segRow').filter((r) => out(r.index)).map((r) => ({ line: r.line, what: 'segRow used other than by a call' }))
    .concat([...src.matchAll(QUOTED)].filter((m) => out(m.index)).map((m) => ({ line: J.lineAt(src, m.index), what: `segRow named in quotes (${m[0]})` })));
}

const PROBE = `<i>x</i> "dbl" 'sgl' & co \\   9`;
const PROBE_ESC = `&lt;i&gt;x&lt;/i&gt; &quot;dbl&quot; &#39;sgl&#39; &amp; co \\   9`;

/* The pinned markup (check 7): Log's tabs, the feed reminder's mode and nausea's Yes and No. The .seg CSS
   is written against exactly this shape. */
const TABS_PROPS = [[{ label: 'Log', on: true, act: 'setLogTab', args: ['log'] }, { label: 'Stats', on: false, act: 'setLogTab', args: ['stats'] }], { full: true }];
const TABS_GOLDEN = '<div class="seg seg-full"><button type="button" class="on" data-act="setLogTab" data-args="[&quot;log&quot;]">Log</button>'
  + '<button type="button" class="" data-act="setLogTab" data-args="[&quot;stats&quot;]">Stats</button></div>';
const MODE_PROPS = [[{ label: 'After the last feed', on: false, act: 'setFeedMode', args: ['after'] }, { label: 'At set times', on: true, act: 'setFeedMode', args: ['times'] }], { cls: 'rm-mode', label: 'When to remind you' }];
const MODE_GOLDEN = '<div class="seg rm-mode" role="group" aria-label="When to remind you"><button type="button" class="" data-act="setFeedMode" data-args="[&quot;after&quot;]">After the last feed</button>'
  + '<button type="button" class="on" data-act="setFeedMode" data-args="[&quot;times&quot;]">At set times</button></div>';
const NAUSEA_PROPS = [[{ id: 'nzFy', label: 'Yes', on: true, act: 'setNzFluids', args: [true] }, { id: 'nzFn', label: 'No', act: 'setNzFluids', args: [false] }]];
const NAUSEA_GOLDEN = '<div class="seg"><button type="button" id="nzFy" class="on" data-act="setNzFluids" data-args="[true]">Yes</button>'
  + '<button type="button" id="nzFn" class="" data-act="setNzFluids" data-args="[false]">No</button></div>';

const CHECKS = [
  ['every label is escaped, and the only tags and attributes in a strip are the component\'s own', (src) => {
    const { api } = load(src); const wrong = [];
    const html = api.segRow([{ label: PROBE, act: 'setLogTab', args: ['a'], id: 'b1' }, { label: PROBE, on: true, act: 'setAlbumTab', args: ['b'] }], { full: true, cls: 'rm-mode', id: 'sx', label: 'L' });
    const s = stripOf(html);
    walk({ kids: [s] }).forEach((e) => {
      if (OWN_TAGS.indexOf(e.tag) < 0) wrong.push('a foreign tag <' + e.tag + '>');
      Object.keys(e.attrs).forEach((k) => { if (OWN_ATTRS.indexOf(k) < 0) wrong.push(`a foreign attribute ${k} on <${e.tag}>`); });
    });
    if (html.includes('<i>')) wrong.push('a raw <i> reached the markup');
    elKids(s).forEach((b, i) => { if (textOf(b) !== PROBE_ESC) wrong.push(`button ${i} printed ${JSON.stringify(textOf(b))}`); });
    if (decode(textOf(elKids(s)[0])) !== PROBE) wrong.push('a label does not read back as typed');
    return wrong.length ? wrong : true;
  }],

  ['a 0 prints as "0", and a missing label prints nothing, never "undefined"', (src) => {
    const { api } = load(src); const wrong = [];
    const z = elKids(stripOf(api.segRow([{ label: 0, act: 'setLogTab', args: ['log'] }])))[0];
    if (raw(z) !== '0') wrong.push('a label of 0 printed ' + JSON.stringify(raw(z)));
    const html = api.segRow([{ act: 'enablePush' }, { label: null, act: 'disablePush' }]);
    if (/undefined|null/.test(html)) wrong.push('a missing label printed undefined or null');
    elKids(stripOf(html)).forEach((b) => { if (raw(b) !== '') wrong.push('a missing label printed ' + JSON.stringify(raw(b))); });
    return wrong.length ? wrong : true;
  }],

  ['each button carries its own action with its args as values, the strip none, data-args only for real args, no inline handler', (src) => {
    const { api } = load(src); const wrong = [];
    ['a"b', "a'b", 'a\\b', '</div>', 'a b', 42, 'a&amp;b', "');alert(1);('", 'uid with spaces'].forEach((id) => {
      const s = stripOf(api.segRow([{ label: 'Off', act: 'setGuardian', args: [id, false] }, { label: 'On', on: true, act: 'setGuardian', args: [id, true] }]));
      const acting = walk({ kids: [s] }).filter((e) => own(e.attrs, 'data-act'));
      const [a, b] = elKids(s);
      if (acting.length !== 2 || acting[0] !== a || acting[1] !== b) wrong.push(`id ${JSON.stringify(id)}: data-act on ${acting.map((e) => e.tag + '.' + (e.attrs.class || '')).join(', ')}`);
      if (a.attrs['data-act'] !== 'setGuardian' || !same(back(a), [id, false])) wrong.push(`id ${JSON.stringify(id)}: Off carries ${a.attrs['data-act']} ${JSON.stringify(back(a))}`);
      if (b.attrs['data-act'] !== 'setGuardian' || !same(back(b), [id, true])) wrong.push(`id ${JSON.stringify(id)}: On carries ${b.attrs['data-act']} ${JSON.stringify(back(b))}`);
    });
    const bare = stripOf(api.segRow([{ label: 'On', act: 'enablePush' }, { label: 'Off', act: 'disablePush', args: [] }]));
    walk({ kids: [bare] }).forEach((e) => { if (own(e.attrs, 'data-args')) wrong.push('data-args printed with no args, on ' + e.tag); });
    const html = api.segRow(TABS_PROPS[0], TABS_PROPS[1]) + api.segRow(MODE_PROPS[0], MODE_PROPS[1]) + api.segRow(NAUSEA_PROPS[0]);
    if (/\son[a-z]+\s*=/i.test(html)) wrong.push('a strip carries an inline handler');
    return wrong.length ? wrong : true;
  }],

  ['every button is type="button" with class "" or "on"; the strip is "seg", "seg-full" when full, one more class only if a plain name', (src) => {
    const { api } = load(src); const wrong = [];
    [[true, 'on'], ['x', 'on'], [1, 'on'], [false, ''], [0, ''], ['', ''], [undefined, ''], [null, '']].forEach(([on, want]) => {
      const b = elKids(stripOf(api.segRow([{ label: 'a', on, act: 'setLogTab', args: ['a'] }])))[0];
      if (b.attrs.class !== want) wrong.push(`on ${JSON.stringify(on)} drew class ${JSON.stringify(b.attrs.class)}`);
      if (b.attrs.type !== 'button') wrong.push(`a button of type ${JSON.stringify(b.attrs.type)}`);
    });
    [[undefined, 'seg'], [{}, 'seg'], [{ full: false }, 'seg'], [{ full: true }, 'seg seg-full'], [{ cls: 'rm-mode' }, 'seg rm-mode'],
      [{ full: true, cls: 'rm-mode' }, 'seg seg-full rm-mode'], [{ cls: 'a b' }, 'seg'], [{ cls: 'x" onclick="y' }, 'seg'], [{ cls: 'Bad' }, 'seg'], [{ cls: '9x' }, 'seg']].forEach(([o, want]) => {
      const s = stripOf(api.segRow([{ label: 'a', act: 'setLogTab', args: ['a'] }], o));
      if (s.attrs.class !== want) wrong.push(`options ${JSON.stringify(o)} drew class ${JSON.stringify(s.attrs.class)}`);
    });
    return wrong.length ? wrong : true;
  }],

  ['an id (the strip\'s or a button\'s) and a group label are escaped, and printed only when given', (src) => {
    const { api } = load(src); const wrong = [];
    const s = stripOf(api.segRow([{ id: 'b"1', label: 'a', act: 'setLogTab', args: ['a'] }, { label: 'b', act: 'setLogTab', args: ['b'] }], { id: 'x<y', label: 'When "now"' }));
    if (decode(s.attrs.id || '') !== 'x<y') wrong.push('the strip\'s id read back as ' + JSON.stringify(s.attrs.id));
    if (s.attrs.role !== 'group' || decode(s.attrs['aria-label'] || '') !== 'When "now"') wrong.push(`the group label drew role ${JSON.stringify(s.attrs.role)} label ${JSON.stringify(s.attrs['aria-label'])}`);
    const [b1, b2] = elKids(s);
    if (decode(b1.attrs.id || '') !== 'b"1') wrong.push('a button\'s id read back as ' + JSON.stringify(b1.attrs.id));
    if (own(b2.attrs, 'id')) wrong.push('a button with no id printed one');
    [undefined, null, ''].forEach((v) => {
      const t = stripOf(api.segRow([{ id: v, label: 'a', act: 'setLogTab', args: ['a'] }], { id: v, label: v }));
      if (own(t.attrs, 'id') || own(t.attrs, 'role') || own(t.attrs, 'aria-label') || own(elKids(t)[0].attrs, 'id')) wrong.push(`${JSON.stringify(v)} printed an id or a group label: ${JSON.stringify(t.attrs)}`);
    });
    return wrong.length ? wrong : true;
  }],

  ['a strip holds exactly its buttons in order, nothing between them; none is an empty strip', (src) => {
    const { api } = load(src); const wrong = [];
    const labels = ['Photos', 'Moments', 'Keepsakes'];
    const s = stripOf(api.segRow(labels.map((l) => ({ label: l, act: 'setAlbumTab', args: [l] }))));
    if (!same(elKids(s).map((b) => raw(b)), labels)) wrong.push('a strip of three printed ' + JSON.stringify(elKids(s).map((b) => raw(b))));
    if (elKids(s).some((b) => b.tag !== 'button')) wrong.push('a strip holds something that is not a button');
    if (s.kids.some((k) => !k.tag)) wrong.push('text between the buttons');
    let empty;
    try { empty = stripOf(api.segRow()); } catch (e) { wrong.push('a strip with no options threw: ' + e.message); }
    if (empty && empty.kids.length) wrong.push('a strip with no options printed something');
    return wrong.length ? wrong : true;
  }],

  ['three strips match pinned copies (Log\'s tabs, the feed reminder\'s mode, nausea\'s Yes and No)', (src) => {
    const { api } = load(src); const wrong = [];
    const t = api.segRow(TABS_PROPS[0], TABS_PROPS[1]), m = api.segRow(MODE_PROPS[0], MODE_PROPS[1]), n = api.segRow(NAUSEA_PROPS[0]);
    if (t !== TABS_GOLDEN) wrong.push('Log\'s tabs drew ' + JSON.stringify(t));
    if (m !== MODE_GOLDEN) wrong.push('the feed mode drew ' + JSON.stringify(m));
    if (n !== NAUSEA_GOLDEN) wrong.push('nausea drew ' + JSON.stringify(n));
    return wrong.length ? wrong : true;
  }],

  ['drawing a strip decides nothing: no handler runs and nothing renders', (src) => {
    const L = load(src); const wrong = [];
    L.calls.length = 0;
    L.api.segRow(TABS_PROPS[0], TABS_PROPS[1]); L.api.segRow(MODE_PROPS[0], MODE_PROPS[1]); L.api.segRow(NAUSEA_PROPS[0]);
    if (L.calls.length) wrong.push('drawing called ' + JSON.stringify(L.calls));
    // The companion: the recorders are live, so a handler that did run would be seen.
    L.calls.length = 0; L.api.UI_ACTIONS.setLogTab('stats');
    if (!same(L.calls, [['setLogTab', ['stats']]])) wrong.push('the recorders saw nothing when a handler ran: ' + JSON.stringify(L.calls));
    return wrong.length ? wrong : true;
  }],

  [`no hand-written .seg or .seg-full is left anywhere in app/index.html (exact, at ${SEG_CEILING} and ${FULL_CEILING})`, (src) => {
    const f = segFn(src); const rest = f ? src.slice(0, f.a) + src.slice(f.b) : src;
    const c = countTok(rest, 'seg'), full = countTok(rest, 'seg-full');
    const wrong = [];
    // The companions: the matcher finds the component's own .seg and .seg-full, and a strip written in each
    // shape it reads; it does not count a class that only contains "seg", nor a name in code.
    if (!f) wrong.push('cannot find function segRow(, so nothing is excluded as the component\'s own');
    else if (countTok(f.text, 'seg') !== 1 || countTok(f.text, 'seg-full') !== 1) wrong.push(`the matcher found ${countTok(f.text, 'seg')} .seg and ${countTok(f.text, 'seg-full')} .seg-full inside the component, want its own 1 and 1`);
    [['plain', 'x=`<div class="seg seg-full"><button onclick="f()">`', 1, 1],
      ['a ternary', "x=`<div class=\"${full?'seg seg-full':'seg'}\">`", 2, 1],
      ['a template in a ternary', 'x=`<div class="${full?`seg seg-full`:`seg`}">`', 2, 1],
      ['concatenated', "x='<div class=\"'+'seg'+'\">'", 1, 0],
      ['concatenated round a ternary', "x='<div class=\"seg '+(full?'seg-full':'')+'\">'", 1, 1],
      ['escaped quotes in a string', 'x="<div class=\\"seg seg-full\\">"', 1, 1],
      ['concatenated over lines', "x='<div class=\"'\n  + (full ? 'seg seg-full' : 'seg')\n  + '\">'", 2, 1],
      ['an unquoted class', "x=`<div class=${full?'seg seg-full':'seg'}><b class=seg>`", 3, 1],
      ['a className property', "el.className='seg seg-full'", 1, 1],
      ['a className ternary over lines, read to its ;', "el.className = full\n  ? 'seg seg-full'\n  : 'seg'; el.id='seg';", 2, 1],
      ['className +=', "el.className += ' seg'", 1, 0],
      ['a className key, read to its ,', "h('div', {className:'seg', title:'seg'})", 1, 0],
      ['a class key', "h('div', {class:`seg ${w?'seg-full':''}`})", 1, 1],
      ['classList.add', "el.classList.add('seg','seg-full')", 1, 1],
      ['classList.toggle', 'el.classList.toggle("seg-full", wide)', 0, 1],
      ['classList.replace', "el.classList.replace('chip','seg')", 1, 0],
      ['setAttribute', "el.setAttribute('class', wide ? 'seg seg-full' : 'seg')", 2, 1]
    ].forEach(([shape, s, n, nf]) => {
      if (countTok(s, 'seg') !== n || countTok(s, 'seg-full') !== nf) wrong.push(`the matcher read ${countTok(s, 'seg')} .seg and ${countTok(s, 'seg-full')} .seg-full in a staged ${shape} strip, want ${n} and ${nf}`);
    });
    if (countTok('<div class="hm-seg"></div><div class="segs"></div><div class="xseg"></div>', 'seg')) wrong.push('the matcher counts a class that only contains "seg"');
    if (countTok("x=`<div class=\"${seg?'on':''}\">`; if(el.className==='seg'||el.className!=='seg'){} el.classList.contains('seg')", 'seg')) wrong.push('the matcher counts a name in code, a comparison or a query');
    if (c > SEG_CEILING) wrong.push(`${c} hand-written .seg, ceiling ${SEG_CEILING}: draw a new strip with segRow`);
    if (full > FULL_CEILING) wrong.push(`${full} hand-written .seg-full, ceiling ${FULL_CEILING}: draw it with segRow(opts,{full:true})`);
    if (c < SEG_CEILING || full < FULL_CEILING) wrong.push('a ceiling below zero cannot be: the matcher is broken');
    return wrong.length ? wrong : { note: `hand-written .seg ${c}, .seg-full ${full}` };
  }],

  ['every segRow call names registry acts as quoted names and is handed raw text (no escapeHtml, hArg, jArg or uiTxt, no entity)', (src) => {
    const { api } = load(src); const wrong = [];
    // The companion: the escaper matcher sees each helper as a call, and not a longer name or a method.
    if (['escapeHtml(x)', 'hArg (x)', 'jArg(x)', 'uiTxt(x)'].some((t) => !ESCAPERS.test(t)) || ['myuiTxt(x)', 'a.uiTxt(x)', 'uiTxtx(x)'].some((t) => ESCAPERS.test(t))) wrong.push('the escaper matcher is broken');
    const list = calls(src, 'segRow').filter((c) => !passOn(src, c));   // setItem hands on its own caller's strip
    list.forEach(({ line, args, p }) => {
      const acts = actsIn(args);
      if (!acts.length) wrong.push(`line ${line}: a call with no act`);
      acts.forEach((a) => { if (a === null) wrong.push(`line ${line}: an act that is not a quoted name`); else if (!own(api.UI_ACTIONS, a)) wrong.push(`line ${line}: act '${a}' is not in UI_ACTIONS`); });
      const h = ESCAPERS.exec(pc(p));
      if (h) wrong.push(`line ${line}: segRow is handed ${h[1]} output`);
      const e = /&(?:amp|lt|gt|quot|#39|rsquo);/.exec(args);
      if (e) wrong.push(`line ${line}: segRow is handed the entity ${e[0]}`);
    });
    if (!list.length) wrong.push('the matcher found no segRow call');
    // setItem's strips are its callers' calls: the same rules for every seg: it is handed, read as its value
    // alone. A seg: whose options are built somewhere else names no act here, and that is red too, as is a
    // call whose whole argument is built somewhere else.
    let segs = 0;
    items(src).forEach((c) => {
      if (unreadItem(c)) wrong.push(`line ${c.line}: setItem is handed something other than one plain object, so its strip cannot be read`);
      const part = segOf(c); if (!part) return;
      segs++;
      const acts = actsIn(ps(part));
      if (!acts.length) wrong.push(`line ${c.line}: setItem's strip names no act`);
      acts.forEach((a) => { if (a === null || !own(api.UI_ACTIONS, a)) wrong.push(`line ${c.line}: setItem's strip names ${a === null ? 'an act that is not a quoted name' : `'${a}', not in UI_ACTIONS`}`); });
      const h = ESCAPERS.exec(pc(part));
      if (h) wrong.push(`line ${c.line}: setItem's strip is handed ${h[1]} output`);
      const e = /&(?:amp|lt|gt|quot|#39|rsquo);/.exec(ps(part));
      if (e) wrong.push(`line ${c.line}: setItem's strip is handed the entity ${e[0]}`);
    });
    if (!segs) wrong.push('the matcher found no setItem strip');
    return wrong.length ? wrong : true;
  }],

  [`exactly ${EXPECTED_CALLS} segRow( call sites, and no other use of segRow (an alias, a .call, a quoted name) outside the component`, (src) => {
    // Staged: text, a string, comments and the definition are not calls; one after an accept="image/*"
    // template, one with a space before its bracket and one through window are.
    const staged = '<p>segRow(1)</p><script>\nconst a = \'segRow(\';\n// segRow([])\n/* segRow([]) */\nconst t = `<input accept="image/*">`;\n'
      + 'function segRow(c,o){ return \'\'; }\nconst c = segRow([{act:\'setLogTab\'}]);\nconst d = window.segRow ([]);\n</script>';
    const seen = calls(staged, 'segRow').length;
    if (seen !== 2) return [`the scanner counted ${seen} calls in a staged text that holds two`];
    if (J.refs('<script>const f=segRow;</script>', 'segRow').length !== 1) return ['the scanner cannot see an alias'];
    // The scanner blanks strings, so window['segRow'](...) is neither a call nor a ref to it. The name in
    // quotes is read from the raw text instead; staged, all three quotes are seen and a longer name is not.
    const q = "x=window['segRow']([]); y=window[\"segRow\"]; z=window[`segRow`]; w=window['segRows']".match(QUOTED);
    if (!q || q.length !== 3) return ['the matcher cannot see segRow named in quotes'];
    const f = segFn(src), wrong = [];
    if (!f) return ['cannot find function segRow('];
    strays(src, f).forEach((u) => wrong.push(`line ${u.line}: ${u.what}, a use this check cannot count`));
    const list = calls(src, 'segRow');
    const note = `segRow( call sites: ${list.length} (lines ${list.map((c) => c.line).join(', ')})`;
    if (list.length !== EXPECTED_CALLS) wrong.push(`found ${list.length}, the spec says ${EXPECTED_CALLS}. A strip added or removed on purpose edits EXPECTED_CALLS in tools/seg_check.js in the same commit.`, note);
    return wrong.length ? wrong : { note };
  }],

  ['every option\'s label matches the value it sends (On and Yes true, Off and No false, a value strip by the SPEC)', (src) => {
    const wrong = [];
    // The companion: staged, each shape is read and each kind of wrong value is seen, one at a time. Every
    // stage holds a setItem that hands its caller's strip on as segRow(p.seg), which is not a strip itself.
    const stage = (body) => {
      const s = `<script>\nfunction setItem(p){\n  return segRow(p.seg);\n}\n${body}\n</script>`, b = [];
      const n = strips(s).reduce((k, x) => k + readStrip(x.p, x.line, s, b), 0);
      unreadItems(s).forEach((u) => b.push(`line ${u.line}: ${u.what}`));
      return { n, b };
    };
    const good = stage("segRow([{act:'setGentle', on:1, args:['a',false], label:'Off'},{label:'On', act:'setGentle', args:['a',true]}]);\n"
      + "setItem({title:'x', seg:[{label:'On', act:'enablePush'},{label:'Off', act:'disablePush'}]});\n"
      + "const P=[['M','Boy'],['F','Girl']];\nsegRow(P.map(o=>({label:o[1], act:'pickSex', args:[id,o[0]]})));\n"
      + "segRow([['log','Log']].map(([t,l])=>({label:l, act:'setLogTab', args:[t]})));\nlocalStorage.setItem('k', JSON.stringify(row));");
    if (good.n !== 7 || good.b.length) wrong.push(`the reader read ${good.n} of 7 staged options, saying ${JSON.stringify(good.b)}`);
    ["segRow([{label:'Yes', act:'setNzFluids', args:[false]}]);", "segRow([{label:'On', act:'disablePush'}]);",
      "segRow([['M','Girl']].map(([v,l])=>({label:l, act:'pickSex', args:[v]})));", "segRow([['x','Later']].map(([v,l])=>({label:l, act:'pickSex', args:[v]})));",
      'segRow(opts);', "const p={seg:[{label:'No', act:'setNzFluids', args:[true]}]}; segRow(p.seg);",
      "const row={title:'x', seg:[{label:'Off', act:'setRemind', args:['feed',true]}]}; setItem(row);",
      "const seg=[{label:'Off', act:'setRemind', args:['feed',true]}]; setItem({title:'x', seg});",
      "const si=setItem; si({title:'x', seg:[{label:'Off', act:'setRemind', args:['feed',true]}]});"
    ].forEach((body) => { const r = stage(body); if (r.b.length !== 1) wrong.push(`the reader saw ${r.b.length} wrong options in the staged ${JSON.stringify(body)}, want 1: ${JSON.stringify(r.b)}`); });
    let read = 0;
    const list = strips(src);
    list.forEach(({ p, line }) => { read += readStrip(p, line, src, wrong); });
    if (!list.length || !read) wrong.push('the check read no strip');
    // Options in a strip written by hand, or handed to segRow other than by a call, are options this cannot
    // read either (checks 9 and 11 count them; here they keep this check from passing over them).
    const f = segFn(src), hand = countTok(f ? src.slice(0, f.a) + src.slice(f.b) : src, 'seg');
    if (hand) wrong.push(`a strip option this check cannot read: ${hand} hand-written .seg outside the component; draw each with segRow`);
    strays(src, f).forEach((u) => wrong.push(`a strip option this check cannot read: line ${u.line} (${u.what})`));
    unreadItems(src).forEach((u) => wrong.push(`a strip option this check cannot read: line ${u.line} (${u.what})`));
    return wrong.length ? wrong : { note: `${read} options read on ${list.length} strips` };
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
// Two swaps as one break, applied only when each of them applies.
const chain = (...fs) => (T) => { let t = T; for (const f of fs) { const n = f(t); if (n === t) return T; t = n; } return t; };
// The end of the component block. Code put after it is outside the block, where a stray strip would be.
const HOME = '/* ---------- HOME ---------- */';
const afterHome = (code) => swap(HOME, HOME + '\n' + code + '\n');
const BTN = '`<button type="button"${id(b.id)} class="${b.on?\'on\':\'\'}"${uiAct(b.act,b.args)}>${uiTxt(b.label)}</button>`';
const STRIP = 'return `<div class="seg${o.full?\' seg-full\':\'\'}${cls}"${id(o.id)}${o.label?` role="group" aria-label="${uiTxt(o.label)}"`:\'\'}>${(opts||[]).map(b=>';
const CLS = "const cls=/^[a-z][a-z0-9-]*$/.test(o.cls||'')?' '+o.cls:'';";
const ID = "const id=v=>v!=null&&v!==''?` id=\"${uiTxt(v)}\"`:'';";
const MUTATIONS = [
  ['the label printed raw', 1, swap(BTN, BTN.replace('${uiTxt(b.label)}', '${b.label}'))],
  ['the label goes straight to escapeHtml, which drops 0', 2, swap(BTN, BTN.replace('${uiTxt(b.label)}', '${escapeHtml(b.label)}'))],
  ['the label falls back to the act', 2, swap(BTN, BTN.replace('${uiTxt(b.label)}', '${uiTxt(b.label||b.act)}'))],
  ['a button drops its args', 3, swap(BTN, BTN.replace('${uiAct(b.act,b.args)}', '${uiAct(b.act)}'))],
  ['a button builds an onclick string', 3, swap(BTN, BTN.replace('${uiAct(b.act,b.args)}', ' onclick="${uiTxt(b.act)}(${uiTxt(JSON.stringify(b.args||[]))})"'))],
  ['the strip carries the first button\'s action', 3, swap(STRIP, STRIP.replace('<div class="seg', '<div${uiAct(((opts||[])[0]||{}).act)} class="seg'))],
  ['every button carries the first button\'s args', 3, swap('${(opts||[]).map(b=>', '${(opts||[]).map(b=>Object.assign({},b,{args:((opts||[])[0]||{}).args})).map(b=>')],
  ['the button loses type="button"', 4, swap(BTN, BTN.replace('<button type="button"', '<button'))],
  ['on tested as === true', 4, swap(BTN, BTN.replace('${b.on?', '${b.on===true?'))],
  ['the old class shape for off, a class-less button', 4, swap(BTN, BTN.replace(' class="${b.on?\'on\':\'\'}"', '${b.on?\' class="on"\':\'\'}'))],
  ['full not tested', 4, swap(STRIP, STRIP.replace("${o.full?' seg-full':''}", ' seg-full'))],
  ['any class passed through', 4, swap(CLS, "const cls=o.cls?' '+o.cls:'';")],
  ['an id printed raw', 5, swap(ID, ID.replace('${uiTxt(v)}', '${v}'))],
  ['an empty id printed', 5, swap(ID, "const id=v=>v!=null?` id=\"${uiTxt(v)}\"`:'';")],
  ['the group label printed raw', 5, swap(STRIP, STRIP.replace('aria-label="${uiTxt(o.label)}"', 'aria-label="${o.label}"'))],
  ['a group label without its role', 5, swap(STRIP, STRIP.replace(' role="group" aria-label=', ' aria-label='))],
  ['no options throws', 6, swap('${(opts||[]).map(b=>', '${opts.map(b=>')],
  ['the strip drops its last button', 6, swap('${(opts||[]).map(b=>', '${(opts||[]).slice(0,-1).map(b=>')],
  ['buttons joined by a newline', 6, swap(BTN + ").join('')", BTN + ").join('\\n')")],
  ['the strip renamed', 7, swap(STRIP, STRIP.replace('<div class="seg${', '<div class="segs${'))],
  ['drawing a strip renders', 8, swap(CLS, CLS + ' if(o.full) render();')],
  ['Log\'s tabs hand-written again', 9, swap("  const seg=segRow([['log','Log'],['rituals','Rituals'],['stats','Stats']].map(([t,l])=>({label:l, on:logTab===t, act:'setLogTab', args:[t]})),{full:true});",
    "  const seg=`<div class=\"seg seg-full\">${['log','rituals','stats'].map(t=>`<button class=\"${logTab===t?'on':''}\" onclick=\"setLogTab('${t}')\">${t}</button>`).join('')}</div>`;")],
  ['a guardian\'s uid back in a handler string', 9, swap("${canEdit?segRow([{label:'Off', on:!on, act:'setGuardian', args:[u,false]},{label:'On', on:!!on, act:'setGuardian', args:[u,true]}]):",
    "${canEdit?`<div class=\"seg\"><button onclick=\"setGuardian('${hArg(u)}',false)\">Off</button><button onclick=\"setGuardian('${hArg(u)}',true)\">On</button></div>`:")],
  ['a new hand-written full strip elsewhere', 9, swap('/* ---------- HOME ---------- */', 'const extraSeg = \'<div class="seg-full"></div>\';\n/* ---------- HOME ---------- */')],
  ['the component\'s class hidden from the matcher', 9, swap(STRIP, STRIP.replace('<div class="seg${', '<div class="${\'se\'+\'g\'}${'))],
  ['a hand-written strip whose class is a ternary', 9, afterHome("function extraTabs(full){ return `<div class=\"${full?'seg seg-full':'seg'}\"><button class=\"on\" onclick=\"setLogTab('log')\">Log</button></div>`; }")],
  ['a hand-written strip through classList.add', 9, afterHome("function extraTabs(el){ el.classList.add('seg','seg-full'); el.innerHTML='<button>Log</button><button>Stats</button>'; }")],
  ['a hand-written strip whose class is concatenated', 9, afterHome("function extraTabs(){ return '<div class=\"'+'seg'+'\"><button>Log</button><button>Stats</button></div>'; }")],
  ['a hand-written strip concatenated over lines', 9, afterHome("function extraTabs(full){ return '<div class=\"'\n    + (full?'seg seg-full':'seg')\n    + '\"><button>Log</button><button>Stats</button></div>'; }")],
  ['a hand-written strip whose class is unquoted', 9, afterHome("function extraTabs(){ return '<div class=seg><button>Log</button><button>Stats</button></div>'; }")],
  ['a hand-written strip whose className is a ternary', 9, afterHome("function extraTabs(el,full){ el.className=full?'seg seg-full':'seg'; el.innerHTML='<button>Log</button><button>Stats</button>'; }")],
  ['a hand-written strip through className +=', 9, afterHome("function extraTabs(el){ el.className+=' seg'; el.innerHTML='<button>Log</button><button>Stats</button>'; }")],
  ['a hand-written strip given its class as a key', 9, afterHome("function extraTabs(){ return Object.assign(document.createElement('div'),{className:'seg', innerHTML:'<button>Log</button><button>Stats</button>'}); }")],
  ['a call names an act the registry lacks', 10, swap("act:'setGlucoseTiming', args:[v]", "act:'setGlucoseTimingX', args:[v]")],
  ['a call is handed hArg output', 10, swap("act:'setCondition', args:[c.key,false]", "act:'setCondition', args:[hArg(c.key),false]")],
  ['a call is handed an entity', 10, swap("[['MF','One of each'],", "[['MF','One &amp; each'],")],
  ['a setItem strip names an act the registry lacks', 10, swap("act:'setRemind', args:[cat,true]", "act:'setRemindX', args:[cat,true]")],
  ['a call is handed uiTxt output', 10, swap("['MM','Two boys']].map(([v,l])=>({label:l,", "['MM','Two boys']].map(([v,l])=>({label:uiTxt(l),")],
  ['a call is handed jArg output', 10, swap("act:'setGuardian', args:[u,false]", "act:'setGuardian', args:[jArg(u),false]")],
  ['a setItem row built in a variable above the call, its act misspelt', 10, chain(
    swap('function remindRow(cat,on,sub){ return setItem({', 'function remindRow(cat,on,sub){ const row=({'),
    swap("act:'setRemind', args:[cat,false]}]}); }", "act:'setRemindX', args:[cat,false]}]}); return setItem(row); }"))],
  ['segRow(p.seg) outside setItem, its act misspelt', 10, swap("${segRow([{id:'nzFy', label:'Yes', on:true, act:'setNzFluids', args:[true]},{id:'nzFn', label:'No', act:'setNzFluids', args:[false]}])}",
    "${((p)=>segRow(p.seg))({seg:[{id:'nzFy', label:'Yes', on:true, act:'setNzFluidsX', args:[true]},{id:'nzFn', label:'No', act:'setNzFluidsX', args:[false]}]})}")],
  ['a setItem strip built in a variable above the call', 10, chain(
    swap("const q=!!cfg.quietAllow[k];", "const q=!!cfg.quietAllow[k]; const segK=[{label:'On', on:q, act:'setQuietAllow', args:[k,true]}, {label:'Off', on:!q, act:'setQuietAllow', args:[k,false]}];"),
    swap("seg:[{label:'On', on:q, act:'setQuietAllow', args:[k,true]}, {label:'Off', on:!q, act:'setQuietAllow', args:[k,false]}]}", "seg:segK}"))],
  ['a nineteenth call site', 11, swap('/* ---------- HOME ---------- */', "const extraSeg = () => segRow([{label:'x', act:'setLogTab', args:['x']}]);\n/* ---------- HOME ---------- */")],
  ['a strip after an accept="image/*"', 11, swap('function makeKeepsakeFromMoment(', "  const extraSeg = segRow([{label:'x', act:'setLogTab', args:['x']}]);\nfunction makeKeepsakeFromMoment(")],
  ['a strip with a space before its bracket', 11, swap('/* ---------- HOME ---------- */', "const extraSeg = () => segRow ([{label:'x', act:'setLogTab', args:['x']}]);\n/* ---------- HOME ---------- */")],
  ['segRow under another name', 11, swap('/* ---------- HOME ---------- */', 'const strip2 = segRow;\n/* ---------- HOME ---------- */')],
  ['a call site removed', 11, swap("${segRow([['1','1 hour'],['2','2 hours']].map(([v,l])=>({label:l, on:tm===v, act:'setGlucoseTiming', args:[v]})))}", "")],
  ['a strip drawn through window[\'segRow\']', 11, swap(HOME, "const extraSeg = () => window['segRow']([{label:'x', act:'setLogTab', args:['x']}]);\n" + HOME)],
  ['a push category\'s Off sends true', 12, swap("act:'setPushAllow', args:[r[0],false]", "act:'setPushAllow', args:[r[0],true]")],
  ['the reveal\'s Boy sends F', 12, swap("['M','💙 Boy']].map(([v,l])", "['F','💙 Boy']].map(([v,l])")],
  ['the guess sends a fixed F', 12, swap("act:'setMyGuess', args:[g]", "act:'setMyGuess', args:['F']")],
  ['the twins\' labels swapped', 12, swap("[['MF','One of each'],['FF','Two girls'],['MM','Two boys']]", "[['MF','One of each'],['FF','Two boys'],['MM','Two girls']]")],
  ['a condition\'s Off sends true', 12, swap("act:'setCondition', args:[c.key,false]", "act:'setCondition', args:[c.key,true]")],
  ['Gentle reminders\' Off names enablePush', 12, swap("{label:'Off', on:!cfg.enabled, act:'disablePush'}", "{label:'Off', on:!cfg.enabled, act:'enablePush'}")],
  ['SEX_OPTS has Girl and Boy swapped', 12, swap("const SEX_OPTS=[['','Prefer not to say'],['F','Girl'],['M','Boy']];", "const SEX_OPTS=[['','Prefer not to say'],['F','Boy'],['M','Girl']];")],
  ['a new label not in the SPEC', 12, swap("[['1','1 hour'],['2','2 hours']]", "[['1','1 hour'],['2','2 hours'],['3','3 hours']]")],
  ['nausea\'s No sends true', 12, swap("{id:'nzFn', label:'No', act:'setNzFluids', args:[false]}", "{id:'nzFn', label:'No', act:'setNzFluids', args:[true]}")],
  ['a reminder\'s Off sends true (a setItem strip)', 12, swap("act:'setRemind', args:[cat,false]", "act:'setRemind', args:[cat,true]")],
  ['the sex control sends its label', 12, swap("act:'pickSex', args:[id,o[0]]", "act:'pickSex', args:[id,o[1]]")],
  ['an Off sent by a hand-written strip', 12, afterHome("function extraGentle(){ return '<div class=\"seg\"><button onclick=\"setGentle(\\'afterLoss\\',true)\">Off</button></div>'; }")],
  ['an Off sent through window[\'segRow\']', 12, swap(HOME, "const extraSeg = () => window['segRow']([{label:'Off', act:'setGentle', args:['afterLoss',true]}]);\n" + HOME)],
  ['nausea\'s No sends true through segRow(p.seg) outside setItem', 12, swap("${segRow([{id:'nzFy', label:'Yes', on:true, act:'setNzFluids', args:[true]},{id:'nzFn', label:'No', act:'setNzFluids', args:[false]}])}",
    "${((p)=>segRow(p.seg))({seg:[{id:'nzFy', label:'Yes', on:true, act:'setNzFluids', args:[true]},{id:'nzFn', label:'No', act:'setNzFluids', args:[true]}]})}")],
  ['a reminder\'s Off sends true from a setItem row built in a variable', 12, chain(
    swap('function remindRow(cat,on,sub){ return setItem({', 'function remindRow(cat,on,sub){ const row=({'),
    swap("act:'setRemind', args:[cat,false]}]}); }", "act:'setRemind', args:[cat,true]}]}); return setItem(row); }"))],
  ['a reminder\'s Off sends true from a shorthand seg', 12, chain(
    swap('function remindRow(cat,on,sub){ return setItem({', "function remindRow(cat,on,sub){ const seg=[{label:'On', on:on, act:'setRemind', args:[cat,true]}, {label:'Off', on:!on, act:'setRemind', args:[cat,true]}]; return setItem({"),
    swap("sub:sub,\n  seg:[{label:'On', on:on, act:'setRemind', args:[cat,true]}, {label:'Off', on:!on, act:'setRemind', args:[cat,false]}]}); }", 'sub:sub, seg}); }'))],
  ['setItem under another name', 12, afterHome('const item2 = setItem;')],
  ['a strip\'s options built by a helper', 12, swap("segRow([{label:'On', on:!muted, act:'setMedAlerts', args:[true]},{label:'Off', on:muted, act:'setMedAlerts', args:[false]}])", "segRow(medSeg(muted))")]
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
  if (!selfTest(T)) { console.error('seg: FAIL, self-test broken; a gate that cannot go red proves nothing'); process.exit(1); }
}
const results = run(T);
results.forEach((r) => console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${String(r.n).padStart(2)} ${r.name}${r.note ? '\n          ' + r.note : ''}${r.ok ? '' : '\n         got: ' + JSON.stringify(r.detail)}`));
const failed = results.filter((r) => !r.ok).length;
if (failed) { console.error(`seg: FAIL, ${failed} of ${results.length} checks`); process.exit(1); }
console.log(`seg: PASS, ${results.length} checks${SELF_TEST ? `, ${MUTATIONS.length} breaks each went red` : ''}`);
