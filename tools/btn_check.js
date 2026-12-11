#!/usr/bin/env node
/* Button is the sixth code component (design/DESIGN-SYSTEM.md §4, docs/plans/2026-10-09-ADR-001-sdui.md).
 * A primary or ghost button is the way out of nearly every sheet: Stop now, Save this nap, Delete entry,
 * Keep it, Restore, Make a keepsake. There were 27 written by hand in the log's timer, edit, delete,
 * trash and keepsake sheets, every one an onclick string, three of them carrying a caption or a label a
 * member of the circle writes (a Together tile's name, a photo's caption) escaped by hand with jArg and
 * hArg, and the ones that closed the sheet first did it inside the string. They are one function now
 * (uiButton). Nothing on screen changes when a button quietly prints a word raw, when a caption goes back
 * into a handler string, when a Delete turns into a Keep, or when someone hand-writes a new one beside it.
 *
 * So this states the button's contract in its own words and holds uiButton to it:
 *   1  the label is escaped (a 0 prints 0, a missing one nothing), and the only tag and attributes are the
 *      component's own
 *   2  the action and its args are values (data-act, data-args through uiAct), never an inline handler; a
 *      hostile arg (quote, <, &amp;, backslash, U+2028) reads back byte-exact
 *   3  the class is exactly btn-ghost for kind 'ghost' and btn-primary for anything else, plus btn-danger
 *      for danger; no other class can be produced
 *   4  the style is the five named looks and nothing else (tint, line, mt, inline, quiet), by a table
 *      written here; a tint goes through uiTok, mt is 8 or 10 and nothing else, no prop passes raw CSS
 *   5  an icon is a key the icon set owns, and nothing inherited (__proto__, constructor) draws
 *   6  five buttons match pinned copies
 *   7  drawing a button reads no global state, by a list of the names it may use
 *   8  exactly 27 uiButton( calls outside the definition, in the ten functions the spec names, and no
 *      other use of the name (an alias, a .call, a quoted name)
 *   9  every call's act is a quoted UI_ACTIONS name (both arms of a ternary), never built from parts
 *  10  every call's label, kind, look, act and args match a table of the 27, written here: a swapped act
 *      or label, a dropped danger or an extra prop is red
 *  11  hand-written .btn-primary and .btn-ghost in app/index.html may only fall from today's exact
 *      numbers, however the class is built (a literal, a ternary, a concatenation, className, classList,
 *      setAttribute)
 *  12  none of the ten migrated functions holds a hand-written .btn-primary or .btn-ghost, and none holds an
 *      onclick beyond the three the edit sheet keeps for its pickers and the photo's remove x
 * The registry and the dispatcher belong to tools/alert_pill_check.js. What a tap does on the real screens
 * is the browser gate's.
 *
 * Static: escapeHtml and the component block run in a vm with stubs, no browser. The probes are plain
 * text. Calls are found by tools/js_scan.js, which lexes the inline scripts.
 *
 *   node tools/btn_check.js               check the tree
 *   node tools/btn_check.js --self-test   first break the source many ways and require each break
 *                                         to turn its own numbered check red, then check the tree
 *   node tools/btn_check.js --root=DIR    check the tree at DIR (its app/index.html), no self-test
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const J = require('./js_scan.js');

const rootArg = process.argv.find((a) => a.startsWith('--root='));
const ROOT = rootArg ? path.resolve(rootArg.slice(7)) : path.join(__dirname, '..');
const SELF_TEST = process.argv.includes('--self-test');

/* THE SPEC. Written here, not derived from the code it checks. */
const EXPECTED_CALLS = 27;
// Calls per function, in file order.
const PER_FN = { timerBanners: 1, openTimerControl: 3, openFeedRunning: 3, openFeedCorrect: 4, openSleepCorrect: 4, openEdit: 2, deleteEvent: 2, openTrash: 3, openRelView: 3, openKeepsakeNudge: 2 };
// Hand-written class="btn-primary" and class="btn-ghost" outside uiButton, on the tree this landed on
// (SW v435). They may only fall.
const PRIMARY_CEILING = 139;
const GHOST_CEILING = 156;   // 174 -> 156 on 2026-12-12, merging main: onboarding-calm drew 18 fewer ghosts; grow video's 2 are counted out by name below
/* Named exceptions to check 11, each pinned to its function and its exact count, so one more button there is
   still red. Watch them grow arrived from main (merged 12 Dec 2026) with three stateful buttons uiButton cannot
   draw as it stands: an id the video maker toggles (gvShare, gvSave, gvRetry), disabled until the video is
   made, hidden until it fails, and a second class (gv-act). Checks 1 and 3 hold uiButton to one tag, its own
   attributes and exactly btn-primary/btn-ghost/btn-danger, so drawing these means a new uiButton API, not a
   merge. Until then they are counted here by name rather than by a raised ceiling. */
const HAND_KEPT = { openGrowVideo: { primary: 1, ghost: 2 } };
// The onclicks the ten functions still hold, none of them on a .btn-primary or .btn-ghost: the edit sheet's
// two pickers of what kind and the photo's remove x. They may only fall; every other function holds none.
const ONCLICK_LEFT = { openEdit: 3 };
const OWN_ATTRS = ['type', 'class', 'style', 'data-act', 'data-args'];
// The five looks, as the style each one writes. Order: tint, line or mt, inline, quiet.
const LOOK_TINT = (t) => `background:var(--${t});--accent-ink:var(--on-${t},var(--on-accent))`;
const LOOK_LINE = 'margin-top:10px;padding:9px 14px;font-size:14px';
const LOOK_MT = (m) => `margin-top:${m}px`;
const LOOK_INLINE = 'width:auto;padding:7px 12px';
const LOOK_QUIET = 'color:var(--ink-soft)';
// What uiButton and its const may name: itself, its locals, the helpers and the icon set. Nothing else.
const PURE_NAMES = ['function', 'uiButton', 'p', 'const', 't', 'uiTok', 'st', 'if', 'else', 'UI_BTN_MT', 'Object', 'I', 'ico', 'return', 'uiAct', 'uiTxt'];
// Every call, by the function it sits in. label, then the props it passes, as the code text of each value
// (whitespace ignored). A swapped act or label, a dropped danger or an extra prop is red (check 10).
const TABLE = [
  ['timerBanners', 'Set when they woke', { tint: "'sleep'", line: 'true', act: "'openSleepCorrect'", args: '[bb.id]' }],
  ['openTimerControl', 'Stop now', { tint: 'acc', act: "isSleep?'stopSleepNow':'stopFeedNow'", args: '[babyId]' }],
  ['openTimerControl', 'Stop at a different time', { kind: "'ghost'", act: "isSleep?'openSleepCorrect':'openFeedCorrect'", args: '[babyId,1]' }],
  ['openTimerControl', 'Forget this timer', { kind: "'ghost'", danger: 'true', act: "isSleep?'discardRunningNap':'discardRunningFeed'", args: '[babyId]' }],
  ['openFeedRunning', 'Stop the timer and say when it ended', { act: "'openFeedCorrectFresh'", args: '[babyId]' }],
  ['openFeedRunning', 'Stop the timer and log it', { act: "'stopFeedNow'", args: '[babyId]' }],
  ['openFeedRunning', 'Log something else instead', { kind: "'ghost'", act: "'openFeed'" }],
  ['openFeedCorrect', 'Save this feed', { act: "'saveFeedCorrect'", args: '[babyId]' }],
  ['openFeedCorrect', 'Keep the timer running', { kind: "'ghost'", act: "'openTimerControl'", args: "['feed',babyId]" }],
  ['openFeedCorrect', 'Keep the timer running', { kind: "'ghost'", act: "'closeSheet'" }],
  ['openFeedCorrect', 'Forget this timer', { kind: "'ghost'", danger: 'true', act: "'discardRunningFeed'", args: '[babyId]' }],
  ['openSleepCorrect', 'Save this nap', { tint: "'sleep'", act: "'saveSleepCorrect'", args: '[babyId]' }],
  ['openSleepCorrect', 'Keep the timer running', { kind: "'ghost'", act: "'openTimerControl'", args: "['sleep',babyId]" }],
  ['openSleepCorrect', 'No, they are still asleep', { kind: "'ghost'", act: "'keepSleepRunning'", args: '[babyId]' }],
  ['openSleepCorrect', 'Forget this timer', { kind: "'ghost'", danger: 'true', act: "'discardRunningNap'", args: '[babyId]' }],
  ['openEdit', 'Save changes', { tint: 'm.c', act: "'saveEdit'", args: '[id]' }],
  ['openEdit', 'Delete entry', { kind: "'ghost'", danger: 'true', icon: "'trash'", act: "'deleteEvent'", args: '[id]' }],
  ['deleteEvent', 'Delete entry', { danger: 'true', act: "'confirmDeleteEvent'", args: '[id]' }],
  ['deleteEvent', 'Keep it', { kind: "'ghost'", act: "'closeSheet'" }],
  ['openTrash', 'Restore', { kind: "'ghost'", inline: 'true', act: "'recoverEvent'", args: '[e.id]' }],
  ['openTrash', 'Restore', { kind: "'ghost'", inline: 'true', act: "'restorePhoto'", args: '[p.id]' }],
  ['openTrash', 'Restore', { kind: "'ghost'", inline: 'true', act: "'restoreNote'", args: '[n.id]' }],
  ['openRelView', '✨ Make a keepsake', { tint: "'star'", act: "'makeKeepsake'", args: "[r.photoId,'With '+(r.label==null?'':r.label),r.at]" }],
  ['openRelView', 'New photo together', { kind: "'ghost'", mt: '8', icon: "'camera'", act: "'openRelCapture'", args: '[r.relation,r.label,r.id]' }],
  ['openRelView', 'Remove', { kind: "'ghost'", mt: '8', quiet: 'true', act: "'removeRelMoment'", args: '[r.id]' }],
  ['openKeepsakeNudge', '✨ Make a keepsake of it', { tint: "'star'", act: "'makeKeepsake'", args: '[photoId,cap,when]' }],
  ['openKeepsakeNudge', 'Done for now', { kind: "'ghost'", mt: '8', act: "'closeSheet'" }]
];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function slice(src, start, end, label) {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`cannot find ${label} (${JSON.stringify(start)}) in app/index.html`);
  const j = src.indexOf(end, i + start.length);
  if (j < 0) throw new Error(`cannot find the end of ${label} in app/index.html`);
  return src.slice(i, j + end.length);
}

/* escapeHtml plus the component block, in a fresh context each time, with every handler a button could
   reach stubbed as a recorder, so a button that does anything when drawn is seen. */
const RECORDERS = ['render', 'openSheet', 'closeSheet', 'openSleepCorrect', 'openFeedCorrect', 'stopSleep', 'stopFeed', 'openFeed', 'openTimerControl',
  'saveFeedCorrect', 'saveSleepCorrect', 'keepSleepRunning', 'discardRunningFeed', 'discardRunningNap', 'saveEdit', 'deleteEvent', 'confirmDeleteEvent',
  'recoverEvent', 'restorePhoto', 'restoreNote', 'openRelCapture', 'removeRelMoment', 'makeMomentFromPhoto'];
function load(src) {
  const esc = slice(src, 'function escapeHtml(s){', '\n', 'escapeHtml');
  const core = slice(src, 'const UI_ACTIONS=', '/* ---------- HOME ---------- */', 'the component block').replace('/* ---------- HOME ---------- */', '');
  const calls = [];
  const rec = (name) => function () { calls.push([name, Array.from(arguments)]); return false; };
  const ctx = { I: { camera: '<svg>cam</svg>', trash: '<svg>bin</svg>' }, document: { addEventListener: () => {} }, window: {} };
  RECORDERS.forEach((h) => { ctx[h] = rec(h); });
  vm.createContext(ctx);
  vm.runInContext(esc + '\n' + core + '\nthis.api = { uiButton, UI_ACTIONS };', ctx);
  RECORDERS.forEach((h) => { ctx[h] = rec(h); });
  return { api: ctx.api, calls, ctx };
}

/* A strict reader for the markup one button returns (tools/seg_check.js's, copied): quoted attributes only,
   no stray < or >, every tag closed by its own name. Anything else throws. */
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
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const back = (e) => { try { return JSON.parse(decode(e.attrs['data-args'] || '[]')); } catch (x) { return 'unparseable'; } };
// One button: exactly one top-level <button>.
function btnOf(html) {
  const root = parse(html);
  const top = elKids(root);
  if (top.length !== 1 || root.kids.some((k) => !k.tag)) throw new Error('a button is not exactly one element: ' + JSON.stringify(html));
  if (top[0].tag !== 'button') throw new Error('not a <button>: ' + JSON.stringify(html));
  return top[0];
}

// Every call of a function in app/index.html's code, with its argument text and index (tools/js_scan.js),
// and p, the arguments as a piece (below) for reading their structure.
const calls = (s, name) => {
  const code = J.scrub(s);
  return J.calls(s, name).map((c) => {
    const a = code.indexOf('(', c.index) + 1;
    return { fn: name, line: c.line, index: c.index, args: c.args, p: { src: s, code, a, b: a + c.args.length } };
  });
};

/* Reading a call's props. A piece is {src, code, a, b}: the source, js_scan's scrubbed copy of it (the text of
   strings and templates blank, code kept, every index the same) and a range in both. Structure (brackets,
   commas, keys) is read on the code, so a comma or a bracket in copy never splits anything. */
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
function inside(p, open) {
  p = trimP(p);
  return p.a < p.b && p.code[p.a] === open && closeOf(p, p.a) === p.b - 1 ? sub(p, p.a + 1, p.b - 1) : null;
}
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
// The value of a piece that is one quoted string and nothing else, or undefined.
function strOf(p) {
  if (!p) return undefined;
  p = trimP(p);
  if (!/^(['"`])\s*\1$/.test(pc(p))) return undefined;
  try { const v = vm.runInNewContext(ps(p), {}, { timeout: 50 }); return typeof v === 'string' ? v : undefined; } catch (e) { return undefined; }
}
const squash = (s) => s.replace(/\s+/g, '');
// An act's arms: the one quoted name, or both quoted names of cond?'a':'b'; null when anything else (an
// identifier, a concatenation, a nested ternary, a template).
function armsOf(p) {
  p = trimP(p);
  const one = strOf(p);
  if (typeof one === 'string') return [one];
  let d = 0, q = -1, c = -1;
  for (let k = p.a; k < p.b; k++) {
    const ch = p.code[k];
    if (OPENERS.includes(ch)) d++; else if (CLOSERS.includes(ch)) d--;
    else if (d === 0 && ch === '?' && q < 0) q = k;
    else if (d === 0 && ch === ':' && q >= 0 && c < 0) c = k;
    else if (d === 0 && (ch === '?' || ch === ':') && q >= 0 && c >= 0) return null;
  }
  if (q < 0 || c < 0) return null;
  const a = strOf(sub(p, q + 1, c)), b = strOf(sub(p, c + 1, p.b));
  return typeof a === 'string' && typeof b === 'string' ? [a, b] : null;
}
/* One call, read: its label, the code text of every prop, and its act's arms. {bad} when it cannot be read. */
function readCall(c) {
  const parts = splitTop(c.p);
  const o = parts.length === 1 ? propsOf(parts[0]) : null;
  if (!o) return { bad: 'uiButton is handed something other than one plain object' };
  const label = strOf(o.get('label'));
  if (typeof label !== 'string') return { bad: 'a label that is not a quoted string' };
  const props = {};
  o.forEach((v, k) => { if (k !== 'label') props[k] = squash(ps(v)); });
  const arms = o.has('act') ? armsOf(o.get('act')) : null;
  return { label, props, arms };
}
// The function a text position is in: function NAME( to its closing brace at column 0.
function fnRange(src, name) {
  const m = [...src.matchAll(new RegExp('(?<![\\w$.])function ' + name + '\\(', 'g'))];
  if (m.length !== 1) return null;
  const a = m[0].index, e = src.indexOf('\n}\n', a);
  return e < 0 ? null : { a, b: e + 3, text: src.slice(a, e + 3) };
}
const DEF = (src) => fnRange(src, 'uiButton');
// The names of the ten functions to the range each holds.
function homes(src) {
  const out = {};
  Object.keys(PER_FN).forEach((n) => { out[n] = fnRange(src, n); });
  return out;
}
const fnAt = (h, i) => Object.keys(h).find((n) => h[n] && i >= h[n].a && i < h[n].b) || null;

/* Hand-written .btn-primary and .btn-ghost: the whole token in anything a class can be given (tools/seg_check.js
   check 9's reader, copied with its tokens). */
const TOKS = { 'btn-primary': /(?<![\w$.-])btn-primary(?![\w-])/g, 'btn-ghost': /(?<![\w$.-])btn-ghost(?![\w-])/g };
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
function tplText(s, i) {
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
function attrValue(s, i, q, escaped) {
  let text = '';
  for (let n = 0; i < s.length && n < 600; i++, n++) {
    if (escaped ? s[i] === '\\' && s[i + 1] === q : s[i] === q) break;
    if (s[i] === '$' && s[i + 1] === '{') { const e = codeStrings(s, i + 2, '}'); text += ' ' + e.strs + ' '; i = e.end; continue; }
    text += s[i];
  }
  return text;
}
function bareValue(s, i) {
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
// An inline handler written as an attribute or assigned, of any event: onclick=, onpointerup =, el.ontouchend =
// (not ===, =>, or a name that merely ends so). Not onclick alone: a handler is a handler whatever it listens to.
const ONCLICK = /(?<![\w$-])on[a-z]+\s*=(?![=>])/g;
const countOnclick = (s) => (s.match(ONCLICK) || []).length;
// Source with the definition cut out.
const withoutDef = (src) => { const f = DEF(src); return f ? src.slice(0, f.a) + src.slice(f.b) : src; };

const PROBE = `<i>x</i> "dbl" 'sgl' & co \\   9`;
const PROBE_ESC = `&lt;i&gt;x&lt;/i&gt; &quot;dbl&quot; &#39;sgl&#39; &amp; co \\   9`;
const HOSTILE = ['a"b', "a'b", 'a\\b', '</button>', 'a b', 42, 'a&amp;b', "');alert(1);('", 'x y', 'x y', 'caption "with" <b>&</b>', ''];

/* The pinned markup (check 6). The .btn-primary and .btn-ghost CSS is written against exactly this shape,
   and each is what its hand-written button drew before. */
const GOLDENS = [
  ['a tinted primary line', { label: 'Set when they woke', tint: 'sleep', line: true, act: 'openSleepCorrect', args: ['b1'] },
    '<button type="button" class="btn-primary" style="background:var(--sleep);--accent-ink:var(--on-sleep,var(--on-accent));margin-top:10px;padding:9px 14px;font-size:14px" data-act="openSleepCorrect" data-args="[&quot;b1&quot;]">Set when they woke</button>'],
  ['a ghost danger with an icon', { kind: 'ghost', danger: true, icon: 'trash', label: 'Delete entry', act: 'deleteEvent', args: ['e1'] },
    '<button type="button" class="btn-ghost btn-danger" data-act="deleteEvent" data-args="[&quot;e1&quot;]"><svg>bin</svg> Delete entry</button>'],
  ['an inline ghost', { kind: 'ghost', inline: true, label: 'Restore', act: 'recoverEvent', args: ['e1'] },
    '<button type="button" class="btn-ghost" style="width:auto;padding:7px 12px" data-act="recoverEvent" data-args="[&quot;e1&quot;]">Restore</button>'],
  ['a quiet ghost under a margin', { kind: 'ghost', mt: 8, quiet: true, label: 'Remove', act: 'removeRelMoment', args: ['r1'] },
    '<button type="button" class="btn-ghost" style="margin-top:8px;color:var(--ink-soft)" data-act="removeRelMoment" data-args="[&quot;r1&quot;]">Remove</button>'],
  ['a plain ghost with no args', { kind: 'ghost', label: 'Keep it', act: 'closeSheet' },
    '<button type="button" class="btn-ghost" data-act="closeSheet">Keep it</button>']
];

const CHECKS = [
  ['the label is escaped (a 0 prints 0, a missing one nothing), and the only tag and attributes are the component\'s own', (src) => {
    const { api } = load(src); const wrong = [];
    const html = api.uiButton({ label: PROBE, act: 'closeSheet' });
    const b = btnOf(html);
    walk({ kids: [b] }).concat([b]).forEach((e) => {
      if (e.tag !== 'button') wrong.push('a foreign tag <' + e.tag + '>');
      Object.keys(e.attrs).forEach((k) => { if (OWN_ATTRS.indexOf(k) < 0) wrong.push(`a foreign attribute ${k} on <${e.tag}>`); });
    });
    if (html.includes('<i>')) wrong.push('a raw <i> reached the markup');
    if (textOf(b) !== PROBE_ESC) wrong.push('the label printed ' + JSON.stringify(textOf(b)));
    if (decode(textOf(b)) !== PROBE) wrong.push('the label does not read back as typed');
    if (raw(btnOf(api.uiButton({ label: 0, act: 'closeSheet' }))) !== '0') wrong.push('a label of 0 did not print 0');
    [undefined, null].forEach((v) => {
      const h = api.uiButton({ label: v, act: 'closeSheet' });
      if (/undefined|null/.test(h) || raw(btnOf(h)) !== '') wrong.push(`a label of ${v} printed ${JSON.stringify(h)}`);
    });
    // The companion: the matcher sees a raw label (a tag it must not allow) when one is staged.
    let staged = true;
    try { const e = btnOf('<button type="button">' + '<i>x</i>' + '</button>'); staged = walk({ kids: [e] }).some((x) => x.tag === 'i'); } catch (x) { staged = false; }
    if (!staged) wrong.push('the matcher cannot see a raw tag in a staged label');
    return wrong.length ? wrong : true;
  }],

  ['the action and its args are values (data-act, data-args), never an inline handler; a hostile arg reads back byte-exact', (src) => {
    const { api } = load(src); const wrong = [];
    HOSTILE.forEach((id) => {
      const b = btnOf(api.uiButton({ label: 'x', act: 'confirmDeleteEvent', args: [id, 'second'] }));
      if (b.attrs['data-act'] !== 'confirmDeleteEvent') wrong.push(`arg ${JSON.stringify(id)}: data-act is ${JSON.stringify(b.attrs['data-act'])}`);
      if (!same(back(b), [id, 'second'])) wrong.push(`arg ${JSON.stringify(id)} read back as ${JSON.stringify(back(b))}`);
    });
    const odd = btnOf(api.uiButton({ label: 'x', act: 'a"b\'c<d>&amp;' }));
    if (decode(odd.attrs['data-act'] || '') !== 'a"b\'c<d>&amp;') wrong.push('a hostile act did not read back as a value: ' + JSON.stringify(odd.attrs['data-act']));
    [undefined, [], null].forEach((a) => {
      const b = btnOf(api.uiButton({ label: 'x', act: 'closeSheet', args: a }));
      if (own(b.attrs, 'data-args')) wrong.push(`data-args printed for args ${JSON.stringify(a)}`);
    });
    const html = GOLDENS.map((g) => api.uiButton(g[1])).join('') + api.uiButton({ label: 'x', act: 'closeSheet', tint: 'sleep', line: true, danger: true, onclick: 'x()', onmouseover: 'y()' });
    if (/\son[a-z]+\s*=/i.test(html)) wrong.push('a button carries an inline handler');
    HOSTILE.forEach((v) => { const b = btnOf(api.uiButton({ label: 'x', act: 'closeSheet', onclick: v, onmouseover: v })); if (Object.keys(b.attrs).some((k) => /^on/.test(k))) wrong.push('a prop reached an on* attribute'); });
    // The companion: the inline-handler matcher sees one when one is staged.
    if (!/\son[a-z]+\s*=/i.test('<button onclick="f()">')) wrong.push('the inline handler matcher is broken');
    return wrong.length ? wrong : true;
  }],

  ['the class is exactly btn-ghost for kind ghost and btn-primary otherwise, plus btn-danger for danger, and no other class can be made', (src) => {
    const { api } = load(src); const wrong = [];
    const classOf = (o) => btnOf(api.uiButton(Object.assign({ label: 'x', act: 'closeSheet' }, o))).attrs.class;
    [['ghost', 'btn-ghost'], [undefined, 'btn-primary'], ['primary', 'btn-primary'], ['x', 'btn-primary'], ['Ghost', 'btn-primary'], ['ghost ', 'btn-primary'],
      [null, 'btn-primary'], ['', 'btn-primary'], ['btn-ghost', 'btn-primary'], ['ghost btn-danger', 'btn-primary'], [1, 'btn-primary']].forEach(([k, want]) => {
      if (classOf({ kind: k }) !== want) wrong.push(`kind ${JSON.stringify(k)} drew class ${JSON.stringify(classOf({ kind: k }))}, want ${want}`);
      if (classOf({ kind: k, danger: true }) !== want + ' btn-danger') wrong.push(`kind ${JSON.stringify(k)} with danger drew ${JSON.stringify(classOf({ kind: k, danger: true }))}`);
    });
    [[true, true], [1, true], [false, false], [0, false], [undefined, false], [null, false], ['', false]].forEach(([d, on]) => {
      if (/btn-danger/.test(classOf({ danger: d })) !== on) wrong.push(`danger ${JSON.stringify(d)} drew class ${JSON.stringify(classOf({ danger: d }))}`);
    });
    ['x" onclick="y', 'a b', 'seg', 'btn-danger btn-danger'].forEach((v) => {
      ['cls', 'class', 'className', 'extra', 'full', 'on', 'sel', 'id'].forEach((k) => {
        const c = classOf({ [k]: v }), d = classOf({});
        if (c !== d) wrong.push(`prop ${k}=${JSON.stringify(v)} changed the class to ${JSON.stringify(c)}`);
      });
    });
    return wrong.length ? wrong : true;
  }],

  ['the style is the five named looks and nothing else; a tint goes through uiTok, mt is 8 or 10, no prop passes raw CSS', (src) => {
    const { api } = load(src); const wrong = [];
    const styleOf = (o) => { const b = btnOf(api.uiButton(Object.assign({ label: 'x', act: 'closeSheet' }, o))); return own(b.attrs, 'style') ? b.attrs.style : null; };
    // Every combination of the five looks, against the table above.
    [undefined, 'sleep'].forEach((t) => [false, true].forEach((line) => [undefined, 8, 10].forEach((mt) => [false, true].forEach((inl) => [false, true].forEach((q) => {
      const parts = [];
      if (t) parts.push(LOOK_TINT(t));
      if (line) parts.push(LOOK_LINE); else if (mt) parts.push(LOOK_MT(mt));
      if (inl) parts.push(LOOK_INLINE);
      if (q) parts.push(LOOK_QUIET);
      const want = parts.length ? parts.join(';') : null, got = styleOf({ tint: t, line, mt, inline: inl, quiet: q });
      if (got !== want) wrong.push(`tint ${t} line ${line} mt ${mt} inline ${inl} quiet ${q} drew style ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
    })))));
    // A tint is a token, or the token rule's fallback (line); never CSS.
    ['x);background:url(', 'Sleep', 'a b', '9x', 'sleep"onclick="y', 'a;b', {}, 5].forEach((t) => {
      if (styleOf({ tint: t }) !== LOOK_TINT('line')) wrong.push(`tint ${JSON.stringify(t)} drew ${JSON.stringify(styleOf({ tint: t }))}, want the token rule's fallback`);
    });
    if (styleOf({ tint: 'x-y' }) !== LOOK_TINT('x-y')) wrong.push('a plain token tint did not pass');
    ['', null, undefined, false, 0].forEach((t) => { if (styleOf({ tint: t }) !== null) wrong.push(`a tint of ${JSON.stringify(t)} drew a style`); });
    // mt: only 8 and 10.
    [7, 9, 12, 0, -8, 8.5, '8', '10', '8px', 'x', null, undefined, NaN, [8], true, {}].forEach((m) => {
      if (styleOf({ mt: m }) !== null) wrong.push(`mt ${JSON.stringify(m)} drew a style ${JSON.stringify(styleOf({ mt: m }))}`);
    });
    // No prop passes raw CSS or a class: the output is the plain button's.
    const base = api.uiButton({ label: 'x', kind: 'ghost', act: 'closeSheet' });
    ['style', 'css', 'cls', 'class', 'className', 'id', 'width', 'padding', 'margin', 'color', 'background', 'bg', 'title', 'font', 'height', 'marginTop', 'mb', 'fontSize'].forEach((k) => {
      ['color:red', 'x" onclick="y', 'margin-top:99px', 8].forEach((v) => {
        const h = api.uiButton({ label: 'x', kind: 'ghost', act: 'closeSheet', [k]: v });
        if (h !== base) wrong.push(`prop ${k}=${JSON.stringify(v)} changed the markup to ${JSON.stringify(h)}`);
      });
    });
    return wrong.length ? wrong : true;
  }],

  ['an icon is a key the icon set owns; nothing inherited (__proto__, constructor) draws', (src) => {
    const { api } = load(src); const wrong = [];
    const mk = (icon) => api.uiButton({ label: 'Go', icon, act: 'closeSheet' });
    const plain = mk(undefined);
    if (!mk('trash').includes('<svg>bin</svg> Go')) wrong.push('an own icon did not draw before the label: ' + mk('trash'));
    if (!mk('camera').includes('<svg>cam</svg> Go')) wrong.push('the camera icon did not draw: ' + mk('camera'));
    ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', 'nope', '', 1, null, false, {}].forEach((k) => {
      if (mk(k) !== plain) wrong.push(`icon ${JSON.stringify(k)} drew ${JSON.stringify(mk(k))}`);
    });
    // The icons the call sites ask for exist in the real icon set.
    const a = src.indexOf('\nconst I = {'), e = a < 0 ? -1 : src.indexOf('\n};', a);
    ['trash', 'camera'].forEach((k) => { if (a < 0 || e < 0 || !new RegExp('\\n\\s*' + k + ':').test(src.slice(a, e))) wrong.push(`the icon set has no ${k}, which a call site asks for`); });
    return wrong.length ? wrong : true;
  }],

  ['five buttons match pinned copies (a tinted line, a ghost danger with an icon, an inline ghost, a quiet margin ghost, a plain ghost)', (src) => {
    const { api } = load(src); const wrong = [];
    GOLDENS.forEach(([name, props, golden]) => { const h = api.uiButton(props); if (h !== golden) wrong.push(`${name} drew ${JSON.stringify(h)}`); });
    return wrong.length ? wrong : true;
  }],

  ['drawing a button reads no global state: it names only itself, its locals, the helpers and the icon set', (src) => {
    const f = DEF(src); if (!f) return ['cannot find function uiButton('];
    const a = src.indexOf('const UI_BTN_MT='); if (a < 0 || a > f.a) return ['cannot find const UI_BTN_MT= before the component'];
    const code = J.scrub(src).slice(a, f.b);
    const names = (c) => [...c.matchAll(/(?<![\w$.])[A-Za-z_$][\w$]*/g)].map((m) => m[0]).filter((n, i, all) => n !== '$' && all.indexOf(n) === i);
    const wrong = [];
    names(code).forEach((n) => { if (PURE_NAMES.indexOf(n) < 0) wrong.push(`uiButton names ${n}, which is not on the list of what it may use`); });
    if (/\b(?:state|document|window|localStorage|navigator)\s*[.[]/.test(code)) wrong.push('uiButton reads state, document, window, localStorage or navigator');
    // The companion: the matcher sees a name that is not on the list, and a global read.
    const staged = names('const x = state.a + zz(1) + p.q');
    if (!staged.includes('state') || !staged.includes('zz') || staged.includes('a') || staged.includes('q')) wrong.push('the name matcher is broken: ' + JSON.stringify(staged));
    if (!/\b(?:state|document|window)\s*[.[]/.test('window.x')) wrong.push('the global matcher is broken');
    // A button drawn calls no handler and renders nothing.
    const L = load(src); L.calls.length = 0;
    GOLDENS.forEach((g) => L.api.uiButton(g[1]));
    if (L.calls.length) wrong.push('drawing called ' + JSON.stringify(L.calls));
    L.calls.length = 0; L.api.UI_ACTIONS.closeSheet();
    if (!same(L.calls, [['closeSheet', []]])) wrong.push('the recorders saw nothing when a handler ran: ' + JSON.stringify(L.calls));
    return wrong.length ? wrong : true;
  }],

  [`exactly ${EXPECTED_CALLS} uiButton( calls outside the definition, in the ten functions the spec names, and no other use of uiButton`, (src) => {
    // Staged: text, a string, comments and the definition are not calls; one after an accept="image/*"
    // template, one with a space before its bracket and one through window are.
    const staged = '<p>uiButton(1)</p><script>\nconst a = \'uiButton(\';\n// uiButton({})\n/* uiButton({}) */\nconst t = `<input accept="image/*">`;\n'
      + 'function uiButton(p){ return \'\'; }\nconst c = uiButton({label:\'x\'});\nconst d = window.uiButton ({});\n</script>';
    const seen = calls(staged, 'uiButton').length;
    if (seen !== 2) return [`the scanner counted ${seen} calls in a staged text that holds two`];
    if (J.refs('<script>const f=uiButton;</script>', 'uiButton').length !== 1) return ['the scanner cannot see an alias'];
    const QUOTED = /(['"`])uiButton\1/g;
    const q = "x=window['uiButton']({}); y=window[\"uiButton\"]; z=window[`uiButton`]; w=window['uiButtons']".match(QUOTED);
    if (!q || q.length !== 3) return ['the matcher cannot see uiButton named in quotes'];
    const f = DEF(src), wrong = [];
    if (!f) return ['cannot find function uiButton('];
    const out = (i) => i < f.a || i > f.b;
    J.refs(src, 'uiButton').filter((r) => out(r.index)).forEach((r) => wrong.push(`line ${r.line}: uiButton used other than by a call, a use this check cannot count`));
    [...src.matchAll(QUOTED)].filter((m) => out(m.index)).forEach((m) => wrong.push(`line ${J.lineAt(src, m.index)}: uiButton named in quotes (${m[0]}), a use this check cannot count`));
    const list = calls(src, 'uiButton');
    const h = homes(src);
    Object.keys(h).forEach((n) => { if (!h[n]) wrong.push(`cannot find function ${n}( exactly once`); });
    const per = {}; let stray = 0;
    list.forEach((c) => { const n = fnAt(h, c.index); if (n) per[n] = (per[n] || 0) + 1; else { stray++; wrong.push(`line ${c.line}: a uiButton( call outside the ten functions`); } });
    Object.keys(PER_FN).forEach((n) => { if ((per[n] || 0) !== PER_FN[n]) wrong.push(`${n} holds ${per[n] || 0} uiButton( calls, the spec says ${PER_FN[n]}`); });
    const note = `uiButton( call sites: ${list.length} (lines ${list.map((c) => c.line).join(', ')})`;
    if (list.length !== EXPECTED_CALLS) wrong.push(`found ${list.length}, the spec says ${EXPECTED_CALLS}. A button added or removed on purpose edits EXPECTED_CALLS, PER_FN and TABLE in tools/btn_check.js in the same commit.`);
    if (EXPECTED_CALLS !== Object.keys(PER_FN).reduce((n, k) => n + PER_FN[k], 0) || EXPECTED_CALLS !== TABLE.length) wrong.push('the spec disagrees with itself: EXPECTED_CALLS, PER_FN and TABLE');
    return wrong.length ? wrong : { note };
  }],

  ['every call\'s act is a quoted UI_ACTIONS name, or both quoted names of a ternary, never built from parts', (src) => {
    const { api } = load(src); const wrong = [];
    // The companion: staged, each shape of act is read, and each wrong one is seen.
    const stage = (act) => { const s = `<script>\nfunction uiButton(p){}\nfunction f(){ return uiButton({label:'a', act:${act}}); }\n</script>`; return readCall(calls(s, 'uiButton')[0]).arms; };
    if (!same(stage("'x'"), ['x']) || !same(stage("c?'x':'y'"), ['x', 'y']) || !same(stage("(c)?'x':'y'"), ['x', 'y'])) wrong.push('the act reader cannot read a quoted name or a plain ternary');
    ["'x'+y", 'name', "c?'x':y", "c?'x':d?'y':'z'", '`x${y}`', "'a'+(c?'b':'c')"].forEach((a) => { if (stage(a) !== null) wrong.push(`the act reader accepted ${a}`); });
    const list = calls(src, 'uiButton');
    list.forEach((c) => {
      const r = readCall(c);
      if (r.bad) { wrong.push(`line ${c.line}: ${r.bad}`); return; }
      if (!r.arms) { wrong.push(`line ${c.line}: '${r.label}' has an act that is not a quoted name or a ternary of two`); return; }
      r.arms.forEach((a) => { if (!own(api.UI_ACTIONS, a)) wrong.push(`line ${c.line}: '${r.label}' names act '${a}', which is not in UI_ACTIONS`); });
    });
    if (!list.length) wrong.push('the matcher found no uiButton call');
    return wrong.length ? wrong : true;
  }],

  ['every call\'s label, look, act and args match the table of the 27 written in this gate', (src) => {
    const wrong = [];
    const h = homes(src);
    const sig = (fn, label, props) => JSON.stringify([fn, label, Object.keys(props).sort().map((k) => [k, props[k]])]);
    // The companion: the signature tells two calls apart that differ in one prop, one label or one act.
    const A = sig('f', 'a', { act: "'x'" });
    if (A === sig('f', 'a', { act: "'y'" }) || A === sig('f', 'b', { act: "'x'" }) || A === sig('g', 'a', { act: "'x'" }) || A === sig('f', 'a', { act: "'x'", danger: 'true' })) wrong.push('the signature does not tell different calls apart');
    const want = TABLE.map(([fn, label, props]) => sig(fn, label, Object.fromEntries(Object.keys(props).map((k) => [k, squash(props[k])]))));
    const got = [];
    calls(src, 'uiButton').forEach((c) => {
      const r = readCall(c), fn = fnAt(h, c.index);
      if (r.bad) { wrong.push(`line ${c.line}: ${r.bad}`); return; }
      got.push({ s: sig(fn, r.label, r.props), line: c.line, text: `${fn} '${r.label}' ${JSON.stringify(r.props)}` });
    });
    const left = want.slice();
    got.forEach((g) => { const i = left.indexOf(g.s); if (i >= 0) left.splice(i, 1); else wrong.push(`line ${g.line}: ${g.text} is not in the table`); });
    left.forEach((s) => wrong.push(`the table has a button no call matches: ${s}`));
    return wrong.length ? wrong : { note: `${got.length} calls match the table` };
  }],

  [`hand-written .btn-primary and .btn-ghost outside uiButton may only fall from today's exact numbers (primary ${PRIMARY_CEILING}, ghost ${GHOST_CEILING})`, (src) => {
    const f = DEF(src); const rest = withoutDef(src);
    let p = countTok(rest, 'btn-primary'), g = countTok(rest, 'btn-ghost');
    const wrong = [];
    Object.keys(HAND_KEPT).forEach((n) => {
      const r = fnRange(src, n), k = HAND_KEPT[n];
      if (!r) { wrong.push(`cannot find function ${n}( exactly once, so its kept buttons cannot be counted out`); return; }
      const kp = countTok(r.text, 'btn-primary'), kg = countTok(r.text, 'btn-ghost');
      if (kp !== k.primary || kg !== k.ghost) wrong.push(`${n} holds ${kp} hand-written .btn-primary and ${kg} .btn-ghost; it is kept at exactly ${k.primary} and ${k.ghost}`);
      p -= kp; g -= kg;
    });
    // The companions: the matcher finds the component's own one of each, and a button written in each shape.
    if (!f) wrong.push('cannot find function uiButton(, so nothing is excluded as the component\'s own');
    else if (countTok(f.text, 'btn-primary') !== 1 || countTok(f.text, 'btn-ghost') !== 1) wrong.push(`the matcher found ${countTok(f.text, 'btn-primary')} .btn-primary and ${countTok(f.text, 'btn-ghost')} .btn-ghost inside the component, want its own 1 and 1`);
    [['plain', 'x=`<button class="btn-primary" onclick="f()">`', 1, 0],
      ['a ghost', 'x=`<button class="btn-ghost btn-danger">`', 0, 1],
      ['both on one line', 'x=`<button class="btn-primary btn-danger"></button><button class="btn-ghost"></button>`', 1, 1],
      ['a ternary', "x=`<button class=\"${on?'btn-ghost':'btn-primary'}\">`", 1, 1],
      ['a template in a ternary', 'x=`<button class="${on?`btn-ghost`:`btn-primary`}">`', 1, 1],
      ['concatenated', "x='<button class=\"'+'btn-primary'+'\">'", 1, 0],
      ['concatenated round a ternary', "x='<button class=\"btn-primary '+(d?'btn-danger':'')+'\">'", 1, 0],
      ['escaped quotes in a string', 'x="<button class=\\"btn-ghost\\">"', 0, 1],
      ['concatenated over lines', "x='<button class=\"'\n  + (g ? 'btn-ghost' : 'btn-primary')\n  + '\">'", 1, 1],
      ['an unquoted class', "x=`<button class=btn-primary><b class=${g?'btn-ghost':'x'}>`", 1, 1],
      ['a className property', "el.className='btn-primary'", 1, 0],
      ['a className ternary over lines, read to its ;', "el.className = g\n  ? 'btn-ghost'\n  : 'btn-primary'; el.id='btn-ghost';", 1, 1],
      ['className +=', "el.className += ' btn-ghost'", 0, 1],
      ['a className key, read to its ,', "h('button', {className:'btn-primary', title:'btn-ghost'})", 1, 0],
      ['a class key', "h('button', {class:`btn-ghost ${w?'btn-primary':''}`})", 1, 1],
      ['classList.add', "el.classList.add('btn-primary','btn-ghost')", 1, 1],
      ['classList.toggle', 'el.classList.toggle("btn-ghost", wide)', 0, 1],
      ['classList.replace', "el.classList.replace('chip','btn-primary')", 1, 0],
      ['setAttribute', "el.setAttribute('class', wide ? 'btn-primary' : 'btn-ghost')", 1, 1]
    ].forEach(([shape, s, n, ng]) => {
      if (countTok(s, 'btn-primary') !== n || countTok(s, 'btn-ghost') !== ng) wrong.push(`the matcher read ${countTok(s, 'btn-primary')} .btn-primary and ${countTok(s, 'btn-ghost')} .btn-ghost in a staged ${shape} button, want ${n} and ${ng}`);
    });
    if (countTok('<div class="btn-primary-x"></div><div class="xbtn-ghost"></div><div class="my-btn-primary"></div><div class="btn-ghosts"></div>', 'btn-primary') + countTok('<div class="btn-primary-x"></div><div class="xbtn-ghost"></div><div class="my-btn-primary"></div><div class="btn-ghosts"></div>', 'btn-ghost')) wrong.push('the matcher counts a class that only contains the name');
    if (countTok("if(el.className==='btn-primary'||el.className!=='btn-ghost'){} el.classList.contains('btn-ghost'); const btnPrimary = 1;", 'btn-primary') + countTok("if(el.className==='btn-ghost'){} el.classList.contains('btn-ghost')", 'btn-ghost')) wrong.push('the matcher counts a name in code, a comparison or a query');
    if (p > PRIMARY_CEILING) wrong.push(`${p} hand-written .btn-primary, ceiling ${PRIMARY_CEILING}: draw a new button with uiButton`);
    if (g > GHOST_CEILING) wrong.push(`${g} hand-written .btn-ghost, ceiling ${GHOST_CEILING}: draw it with uiButton({kind:'ghost'})`);
    if (p < PRIMARY_CEILING || g < GHOST_CEILING) wrong.push('a ceiling below the count: lower PRIMARY_CEILING and GHOST_CEILING in this gate to the new number, in the same commit');
    return wrong.length ? wrong : { note: `hand-written .btn-primary ${p}, .btn-ghost ${g}` };
  }],

  [`none of the ten migrated functions holds a hand-written .btn-primary or .btn-ghost, or more inline handlers (onclick or any on...=) than the ${Object.keys(ONCLICK_LEFT).map((k) => ONCLICK_LEFT[k] + ' in ' + k).join(', ')} the spec leaves`, (src) => {
    const wrong = [];
    // The companion: the same matchers find a staged button and a staged onclick.
    if (countTok('x=`<button class="btn-ghost" onclick="closeSheet()">`', 'btn-ghost') !== 1 || countOnclick('x=`<button class="btn-ghost" onclick="closeSheet()">`') !== 1
      || countOnclick("el.onclick = f") !== 1 || countOnclick("a === b ? 1 : 2; x.onclick==y; myonclick=1; const f=(onx)=>1") !== 0
      || countOnclick('`<a onpointerup="removeRelMoment(1)">`; el.ontouchend = f; <i onkeydown=go()>') !== 3) wrong.push('the matchers cannot see a staged hand-written button or inline handler of any event');
    const h = homes(src);
    Object.keys(h).forEach((n) => {
      if (!h[n]) { wrong.push(`cannot find function ${n}( exactly once`); return; }
      const t = h[n].text;
      const p = countTok(t, 'btn-primary'), g = countTok(t, 'btn-ghost'), o = countOnclick(t);
      if (p) wrong.push(`${n} holds ${p} hand-written .btn-primary: draw it with uiButton`);
      if (g) wrong.push(`${n} holds ${g} hand-written .btn-ghost: draw it with uiButton`);
      if (o > (ONCLICK_LEFT[n] || 0)) wrong.push(`${n} builds ${o} inline handlers (on...=), the spec leaves ${ONCLICK_LEFT[n] || 0}: a button's action is a value (uiButton act and args)`);
    });
    return wrong.length ? wrong : true;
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
const HOME = '/* ---------- HOME ---------- */';
const afterHome = (code) => swap(HOME, HOME + '\n' + code + '\n');
const RET = '`<button type="button" class="${p.kind===\'ghost\'?\'btn-ghost\':\'btn-primary\'}${p.danger?\' btn-danger\':\'\'}"${st.length?` style="${st.join(\';\')}"`:\'\'}${uiAct(p.act,p.args)}>${ico}${uiTxt(p.label)}</button>`';
const ICO = "const ico=p.icon&&Object.prototype.hasOwnProperty.call(I,p.icon)?I[p.icon]+' ':'';\n  return `<button type=\"button\"";
const FIRST = "const t=p.tint?uiTok(p.tint):'', st=[];";
const call = (label, rest) => `uiButton({${rest}label:'${label}'`;
const MUTATIONS = [
  ['the label printed raw', 1, swap(RET, RET.replace('${uiTxt(p.label)}', '${p.label}'))],
  ['the label goes straight to escapeHtml, which drops 0', 1, swap(RET, RET.replace('${uiTxt(p.label)}', '${escapeHtml(p.label)}'))],
  ['the label falls back to the act', 1, swap(RET, RET.replace('${uiTxt(p.label)}', '${uiTxt(p.label||p.act)}'))],
  ['the button loses type="button"', 6, swap(RET, RET.replace('<button type="button" class', '<button class'))],
  ['a second tag wraps the label', 1, swap(RET, RET.replace('${uiTxt(p.label)}', '<span>${uiTxt(p.label)}</span>'))],
  ['a button drops its args', 2, swap(RET, RET.replace('${uiAct(p.act,p.args)}', '${uiAct(p.act)}'))],
  ['a button builds an onclick string', 2, swap(RET, RET.replace('${uiAct(p.act,p.args)}', ' onclick="${uiTxt(p.act)}(${uiTxt(JSON.stringify(p.args||[]))})"'))],
  ['the args printed raw in data-args', 2, swap(RET, RET.replace('${uiAct(p.act,p.args)}', ' data-act="${uiTxt(p.act)}" data-args="${JSON.stringify(p.args||[])}"'))],
  ['a prop reaches an on* attribute', 2, swap(RET, RET.replace('${uiAct(p.act,p.args)}', '${uiAct(p.act,p.args)}${p.onclick?` onclick="${uiTxt(p.onclick)}"`:\'\'}'))],
  ['kind tested as !== primary', 3, swap(RET, RET.replace("p.kind==='ghost'", "p.kind!=='primary'"))],
  ['danger tested as === true', 3, swap(RET, RET.replace('${p.danger?', '${p.danger===true?'))],
  ['danger always on', 3, swap(RET, RET.replace("${p.danger?' btn-danger':''}", ' btn-danger'))],
  ['a cls prop is passed into the class', 3, swap(RET, RET.replace("${p.danger?' btn-danger':''}", "${p.danger?' btn-danger':''}${p.cls?' '+p.cls:''}"))],
  ['a tint printed without uiTok', 4, swap(FIRST, "const t=p.tint?p.tint:'', st=[];")],
  ['mt passes any number', 4, swap('else if(UI_BTN_MT.indexOf(p.mt)>=0)', 'else if(p.mt)')],
  ['mt also allows 12', 4, swap('const UI_BTN_MT=[8,10];', 'const UI_BTN_MT=[8,10,12];')],
  ['a style prop passes raw CSS', 4, swap(FIRST, FIRST + ' if(p.style) st.push(p.style);')],
  ['mt and line both written', 4, swap('else if(UI_BTN_MT.indexOf(p.mt)>=0)', 'if(UI_BTN_MT.indexOf(p.mt)>=0)')],
  ['the quiet colour changed', 4, swap("st.push('color:var(--ink-soft)')", "st.push('color:var(--ink)')")],
  ['the inline width dropped', 4, swap("st.push('width:auto;padding:7px 12px')", "st.push('padding:7px 12px')")],
  ['the line look loses its font size', 4, swap("st.push('margin-top:10px;padding:9px 14px;font-size:14px')", "st.push('margin-top:10px;padding:9px 14px')")],
  ['the tint loses its ink', 4, swap('--accent-ink:var(--on-${t},var(--on-accent))`', '`')],
  ['an inherited icon draws', 5, swap(ICO, ICO.replace('Object.prototype.hasOwnProperty.call(I,p.icon)', 'I[p.icon]'))],
  ['the icon drawn after the label', 6, swap(RET, RET.replace('${ico}${uiTxt(p.label)}', '${uiTxt(p.label)}${ico}'))],
  ['the icon loses its space', 6, swap(ICO, ICO.replace("+' '", "+''"))],
  ['the style moved after the action', 6, swap(RET, RET.replace("${st.length?` style=\"${st.join(';')}\"`:''}${uiAct(p.act,p.args)}", "${uiAct(p.act,p.args)}${st.length?` style=\"${st.join(';')}\"`:''}"))],
  ['a read of state', 7, swap(FIRST, FIRST + ' if(typeof state!==\'undefined\'&&state.x) st.push(\'\');')],
  ['a read of window', 7, swap(FIRST, FIRST + ' window.x;')],
  ['drawing a button renders', 7, swap(FIRST, FIRST + ' if(p.line) render();')],
  ['a twenty-eighth call site', 8, afterHome("const extraBtn = () => uiButton({label:'x', act:'closeSheet'});")],
  ['a call with a space before its bracket', 8, afterHome("const extraBtn = () => uiButton ({label:'x', act:'closeSheet'});")],
  ['a call site removed', 8, swap("    ${uiButton({kind:'ghost', label:'Log something else instead', act:'openFeed'})}", '')],
  ['uiButton under another name', 8, afterHome('const btn2 = uiButton;')],
  ['a button drawn through window[\'uiButton\']', 8, afterHome("const extraBtn = () => window['uiButton']({label:'x', act:'closeSheet'});")],
  ['a call moves out of its function', 8, chainMove()],
  ['a call names an act the registry lacks', 9, swap("act:'saveFeedCorrect'", "act:'saveFeedCorrectX'")],
  ['a ternary act built from parts', 9, swap("act:isSleep?'stopSleepNow':'stopFeedNow'", "act:'stop'+(isSleep?'Sleep':'Feed')+'Now'")],
  ['a ternary arm the registry lacks', 9, swap("act:isSleep?'openSleepCorrect':'openFeedCorrect'", "act:isSleep?'openSleepCorrect':'openFeedCorrectX'")],
  ['an act held in a variable', 9, swap("act:'removeRelMoment'", 'act:rmAct')],
  ['Delete entry in the confirm names closeSheet', 10, swap("danger:true, label:'Delete entry', act:'confirmDeleteEvent'", "danger:true, label:'Delete entry', act:'closeSheet'")],
  ['Keep it names the confirm', 10, swap("label:'Keep it', act:'closeSheet'", "label:'Keep it', act:'confirmDeleteEvent', args:[id]")],
  ['the two labels swapped', 10, swap("danger:true, label:'Delete entry', act:'confirmDeleteEvent'", "danger:true, label:'Keep it', act:'confirmDeleteEvent'")],
  ['a Forget this timer loses its danger', 10, swap("kind:'ghost', danger:true, label:'Forget this timer', act:'discardRunningFeed'", "kind:'ghost', label:'Forget this timer', act:'discardRunningFeed'")],
  ['Delete entry in the edit sheet becomes primary', 10, swap("kind:'ghost', danger:true, icon:'trash', label:'Delete entry'", "danger:true, icon:'trash', label:'Delete entry'")],
  ['a nap\'s Save loses its tint', 10, swap("label:'Save this nap', tint:'sleep'", "label:'Save this nap'")],
  ['a ternary act\'s arms swapped', 10, swap("act:isSleep?'discardRunningNap':'discardRunningFeed'", "act:isSleep?'discardRunningFeed':'discardRunningNap'")],
  ['Stop now runs the other stop', 10, swap("act:'stopFeedNow', args:[babyId]})}\n", "act:'stopFeedNow', args:[babyId, 1]})}\n")],
  ['Remove is no longer quiet', 10, swap("mt:8, quiet:true, label:'Remove'", "mt:8, label:'Remove'")],
  ['Restore sends the wrong id', 10, swap("act:'restorePhoto', args:[p.id]", "act:'restorePhoto', args:[e.id]")],
  ['a keepsake caption lost', 10, swap("act:'makeKeepsake', args:[photoId,cap,when]", "act:'makeKeepsake', args:[photoId,when]")],
  ['an extra prop on a call', 10, swap("label:'Done for now', act:'closeSheet'", "label:'Done for now', style:'color:red', act:'closeSheet'")],
  ['the nap\'s keep-running arm sends the feed', 10, swap("act:'openTimerControl', args:['sleep',babyId]", "act:'openTimerControl', args:['feed',babyId]")],
  ['one more hand-written ghost inside the kept grow-video sheet', 11, swap('id="gvRetry"', 'id="gvRetry"></button><button class="btn-ghost"')],
  ['a hand-written primary added elsewhere', 11, afterHome("function extraBtn(){ return '<button class=\"btn-primary\">x</button>'; }")],
  ['a hand-written ghost added elsewhere', 11, afterHome("function extraBtn(){ return `<button class=\"btn-ghost\">x</button>`; }")],
  ['a hand-written button whose class is a ternary', 11, afterHome("function extraBtn(g){ return `<button class=\"${g?'btn-ghost':'btn-primary'}\">x</button>`; }")],
  ['a hand-written button through classList.add', 11, afterHome("function extraBtn(el){ el.classList.add('btn-primary'); }")],
  ['a hand-written button whose class is concatenated', 11, afterHome("function extraBtn(){ return '<button class=\"'+'btn-ghost'+'\">x</button>'; }")],
  ['a hand-written button through className +=', 11, afterHome("function extraBtn(el){ el.className+=' btn-primary'; }")],
  ['a hand-written button through setAttribute', 11, afterHome("function extraBtn(el){ el.setAttribute('class','btn-ghost'); }")],
  ['a hand-written button given its class as a key', 11, afterHome("function extraBtn(){ return Object.assign(document.createElement('button'),{className:'btn-primary'}); }")],
  ['the component\'s class hidden from the matcher', 11, swap(RET, RET.replace("'btn-ghost':'btn-primary'", "'btn-gh'+'ost':'btn-pri'+'mary'"))],
  ['Done for now hand-written again', 12, swap("${uiButton({kind:'ghost', mt:8, label:'Done for now', act:'closeSheet'})}", '<button class="btn-ghost" style="margin-top:8px" data-act="closeSheet">Done for now</button>')],
  ['Keep it hand-written again with an onclick', 12, swap("${uiButton({kind:'ghost', label:'Keep it', act:'closeSheet'})}", '<button class="btn-ghost" onclick="closeSheet()">Keep it</button>')],
  ['an onclick inside a migrated function', 12, swap("${uiButton({kind:'ghost', mt:8, quiet:true, label:'Remove', act:'removeRelMoment', args:[r.id]})}", "<button onclick=\"removeRelMoment('${hArg(r.id)}')\">Remove</button>")],
  ['an onpointerup beside a uiButton inside a migrated function', 12, swap("${uiButton({kind:'ghost', mt:8, quiet:true, label:'Remove', act:'removeRelMoment', args:[r.id]})}", "${uiButton({kind:'ghost', mt:8, quiet:true, label:'Remove', act:'removeRelMoment', args:[r.id]})}<a class=\"link-inline\" onpointerup=\"removeRelMoment(this.dataset.r)\" data-r=\"x\">Remove it</a>")],
  ['an assigned ontouchend inside a migrated function', 12, swap("act:'makeKeepsake', args:[photoId,cap,when]})}", "act:'makeKeepsake', args:[photoId,cap,when]})}${(document.body.ontouchend=()=>closeSheet(),'')}")],
  ['a hand-written primary in a ternary inside a migrated function', 12, swap("      : uiButton({label:'Stop the timer and log it', act:'stopFeedNow', args:[babyId]})}", "      : `<button class=\"${'btn-primary'}\" data-act=\"stopFeedNow\">Stop the timer and log it</button>`}")]
];
// One call lifted out of its function into the component block: the count stays, the home is wrong.
function chainMove() {
  const from = "    ${uiButton({kind:'ghost', label:'Log something else instead', act:'openFeed'})}";
  return (T) => {
    if (T.index.split(from).length !== 2) return T;
    const a = swap(from, '')(T);
    return afterHome("const extraBtn = () => uiButton({kind:'ghost', label:'Log something else instead', act:'openFeed'});")(a);
  };
}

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
if (SELF_TEST && !rootArg) {
  console.log('self-test: every break must turn its own numbered check red');
  if (!selfTest(T)) { console.error('btn: FAIL, self-test broken; a gate that cannot go red proves nothing'); process.exit(1); }
}
const results = run(T);
results.forEach((r) => console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${String(r.n).padStart(2)} ${r.name}${r.note ? '\n          ' + r.note : ''}${r.ok ? '' : '\n         got: ' + JSON.stringify(r.detail).slice(0, 400)}`));
const failed = results.filter((r) => !r.ok).length;
if (failed) { console.error(`btn: FAIL, ${failed} of ${results.length} checks`); process.exit(1); }
console.log(`btn: PASS, ${results.length} checks${SELF_TEST ? `, ${MUTATIONS.length} breaks each went red` : ''}`);
