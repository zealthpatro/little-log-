#!/usr/bin/env node
/* The sheet's head is the seventh code component: the <h2> title and the one line under it (.sheet h2 and
 * .sheet .sub in design/DESIGN-SYSTEM.md) that open nearly every sheet. There were 150 of them written by
 * hand in openSheet templates, and the titles that carried a member's name or an ampersand were escaped
 * by hand (escapeHtml, or a literal &amp;), so the same sheet could be written two ways. 25 now go through
 * one function, sheetHead(title, sub), which escapes both exactly once, so the readers of a heading had
 * to learn to read words and not markup: openSheet compares a new sheet's title with the open one by
 * text (htmlText), and the teaching layer finds a heading's info dot by text (entityText in normLabel).
 * Nothing on screen changes when a title is quietly printed raw, escaped twice, when a sub-line goes
 * missing or turns up empty, when a call hands over escaped text, or when openSheet goes back to reading
 * markup.
 *
 * So this states the head's contract in its own words and holds the code to it:
 *   1  title and sub are escaped (a 0 prints 0, a missing title prints nothing), and the only tags are
 *      <h2> and <div class="sub">
 *   2  sub null or undefined draws no sub, '' draws an empty one, any string draws it
 *   3  five calls match pinned bytes (title only, title and sub, a hostile name, an empty sub, an ampersand)
 *   4  drawing a head names only its params, uiTxt and literals, and reads no global state
 *   5  exactly 25 sheetHead( calls outside the definition, one in each function the spec names, and no
 *      other use of the name (an alias, window['sheetHead'], a quoted name)
 *   6  every call's title and sub text match a table of the 25 written here, as a multiset: a changed title,
 *      a dropped sub or a swapped pair is red
 *   7  no call hands over escaped text (escapeHtml, esc, hArg, jArg, uiTxt, or a written entity); no name a
 *      call is handed is set from one, read as the whole statement (a ternary over two lines) and one hop
 *      (sideW = escapeHtml(..); which = ..sideW..), inside a template's ${...} too; lead (openTimerControl)
 *      and which (openFeedRunning) are pinned the same way
 *   8  hand-written sheet headers may only fall from today's exact numbers (126 openSheet templates that
 *      open on <h2>, 123 <h2>..</h2><div class="sub"> pairs), none in the 25 functions
 *   9  htmlText reads a table of spellings as the words they show, run on the real source in a vm
 *  10  app/teach-ui.js finds a heading's teaching row the same under every spelling of its title (a label
 *      with a double quote and angle brackets included), run on the real file in a vm
 *  11  openSheet reads the new sheet's title through htmlText, and that statement, run, reads each title of
 *      a table as its words
 * What a sheet looks like and what a tap does is the browser gates'. The expected values are tables written
 * here, never read back from the code under test.
 *
 * Static: escapeHtml, htmlText, uiTxt and sheetHead run in a vm, no browser. Calls are found by
 * tools/js_scan.js, which lexes the inline scripts.
 *
 *   node tools/sheethead_check.js               check the tree
 *   node tools/sheethead_check.js --self-test   first break the source many ways and require each break
 *                                               to turn its own numbered check red, then check the tree
 *   node tools/sheethead_check.js --root=DIR    check the tree at DIR (its app/), no self-test
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const J = require('./js_scan.js');

const rootArg = process.argv.find((a) => a.startsWith('--root='));
const ROOT = rootArg ? path.resolve(rootArg.slice(7)) : path.join(__dirname, '..');
const SELF_TEST = process.argv.includes('--self-test');

/* THE SPEC. Written here, not derived from the code it checks. */
const EXPECTED_CALLS = 25;
const HOMES = ['openMoreLogs', 'openTimerControl', 'renderFeedSheet', 'openFeedRunning', 'openFeedCorrect', 'openPastFeed', 'renderSleepSheet',
  'openSleepOngoing', 'openSleepCorrect', 'openPastSleep', 'renderDiaperSheet', 'renderPumpSheet', 'openEdit', 'deleteEvent', 'openTrash',
  'openFirstLogStep', 'renderRelCapture', 'openRelView', 'openDeleteAccount', 'confirmLogout', 'openDeleteRequest', 'openEditPregnancy',
  'openKeepsakeNudge', 'openRoutinesEdit', 'openGrowVideo'];
// Hand-written sheet headers left, on the tree this landed on (SW v438). They may only fall.
const FIRST_H2_CEILING = 126;   // openSheet( calls whose template opens on <h2>
const PAIR_CEILING = 123;       // <h2>..</h2><div class="sub"> written by hand, anywhere in app/index.html
// What sheetHead may name: itself, its two params, the escaper. Nothing else.
const PURE_NAMES = ['function', 'sheetHead', 'title', 'sub', 'return', 'uiTxt', 'null'];
/* Every call, by the function it sits in: the code text of the title argument, then of the sub argument or
   null for a call with none. Whitespace is collapsed, nothing else is. (check 6) */
const TABLE = [
  ['openMoreLogs', "'More logs'", "'The early-days logs, whenever you need them.'"],
  ['openTimerControl', "isSleep?'Nap timer':'Nursing timer'", "lead+fmtDur(ran)+'. You can move the start, stop it at the right time, or forget it.'"],
  ['renderFeedSheet', "'Feed'", "'How are they feeding right now?'"],
  ['openFeedRunning', "'A feed is running'", "which+' '+fmtClock(t.start)+', '+fmtDur(ran)+' so far.'"],
  ['openFeedCorrect', "'When did this feed end?'", null],
  ['openPastFeed', "'Past feed'", "'When did it happen, and how long?'"],
  ['renderSleepSheet', "'Sleep'", "'Is the nap happening now, or did it already finish?'"],
  ['openSleepOngoing', "'Already napping'", "'When did they fall asleep? We\\'ll keep a live timer running until they wake.'"],
  ['openSleepCorrect', "'When did this nap end?'", null],
  ['openPastSleep', "'Finished nap'", "'When did they fall asleep and wake up?'"],
  ['renderDiaperSheet', "'Nappy'", "'Tap to log. Change the time below if it wasn\\'t just now.'"],
  ['renderPumpSheet', "'Pump'", "'Log expressed milk.'"],
  ['openEdit', 'eventTitle(e)', "dayLabel(e.time)+' at '+fmtClock(e.time)+(e.imported?' · brought in from another app':((e.authorId&&loggerName(e.authorId))?' · logged by '+loggerName(e.authorId):''))"],
  ['deleteEvent', "'Delete this entry?'", "'It moves to recently deleted, where you can bring it back for 30 days. The original logger and time stay on the record.'"],
  ['openTrash', "'Recently deleted'", "'Anything here can be brought back with a tap. After 30 days, Cubby clears it for good.'"],
  ['openFirstLogStep', "(b.name||'Your baby')+' is all set up'", "'What did '+(b.name||'your baby')+' do last? Log it in two taps, and today starts here.'"],
  ['renderRelCapture', "'A photo with '+(d.label==null?'':d.label)", "'A moment together, for the journey'"],
  ['openRelView', "'With '+(r.label==null?'':r.label)", 'glDateLabel(r.at)'],
  ['openDeleteAccount', "'Delete my account'", "'This is yours to do. Nobody else needs to agree.'"],
  ['confirmLogout', "'Log out?'", "'Your data stays safely synced. Sign back in anytime, with the same method you used, to pick up right where you left off.'"],
  ['openDeleteRequest', "'Delete data'", "'Pick exactly what should go. '+(solo?'You are the only guardian, so this happens straight away and can\\'t be undone.':'Both guardians must agree before anything is erased. Nothing happens until then.')"],
  ['openEditPregnancy', "'Due date & schedule'", "'Update your dates or the antenatal schedule we suggest.'"],
  ['openKeepsakeNudge', "'Saved 🤍'", "'Tucked into '+(b.name||'your baby')+'’s scrapbook.'"],
  // Watch them grow arrived hand-written from main (merged 12 Dec 2026); it took sheetHead rather than a raised
  // ceiling. test/grow-video.test.js opens it with monthly photos seeded; the taps walk does not (it has no photo store).
  ['openGrowVideo', "'Watch '+(name||'them')+' grow'", null],
  ['openRoutinesEdit', "(b.name||'')+'\\'s day 🌿'", "'The feeds, naps, medicines and small moments you choose to keep. Nothing here is a must-do, and you can change any of it whenever you like.'"]
];
// The probe for check 1: tags, both quotes, an ampersand, a backslash, U+2028, a digit.
const PROBE = '<i>x</i> "dbl" \'sgl\' & co \\   9';
const PROBE_ESC = '&lt;i&gt;x&lt;/i&gt; &quot;dbl&quot; &#39;sgl&#39; &amp; co \\   9';
// Pinned bytes (check 3): [what it is, title, sub (undefined for none), the markup].
const GOLDENS = [
  ['a title only', ['Feed'], '<h2>Feed</h2>'],
  ['a title and a sub', ['Feed', 'How are they feeding right now?'], '<h2>Feed</h2><div class="sub">How are they feeding right now?</div>'],
  ['a hostile name in the title', ['Wren\'s "day" <b>&</b> 🌿', 'Tucked into Wren\'s scrapbook.'],
    '<h2>Wren&#39;s &quot;day&quot; &lt;b&gt;&amp;&lt;/b&gt; 🌿</h2><div class="sub">Tucked into Wren&#39;s scrapbook.</div>'],
  ['an empty sub', ['Delete data', ''], '<h2>Delete data</h2><div class="sub"></div>'],
  ['an ampersand in the title and a 0 sub', ['Due date & schedule', 0], '<h2>Due date &amp; schedule</h2><div class="sub">0</div>']
];
// htmlText's table (check 9): what it is, the html, the words.
const DECODE = [
  ['&amp;', '&amp;', '&'], ['&lt;', '&lt;', '<'], ['&gt;', '&gt;', '>'], ['&quot;', '&quot;', '"'], ['&#39;', '&#39;', "'"], ['&apos;', '&apos;', "'"],
  ['&nbsp; to U+00A0', 'a&nbsp;b', 'a b'],
  ['a decimal numeric', '&#65;', 'A'], ['a hex numeric', '&#x41;', 'A'], ['a hex numeric, capital digits', '&#x2A;', '*'],
  ['an astral hex numeric', '&#x1F33F;', '\u{1F33F}'], ['an astral decimal numeric', '&#128513;', '\u{1F601}'],
  ['&#0; left as written', 'a&#0;b', 'a&#0;b'], ['one past U+10FFFF, decimal, left as written', '&#1114112;', '&#1114112;'],
  ['one past U+10FFFF, hex, left as written', '&#x110000;', '&#x110000;'], ['an unknown name left as written', 'a &bogus; b', 'a &bogus; b'],
  ['one pass: &amp;#39;', '&amp;#39;', '&#39;'], ['one pass: &amp;lt;', '&amp;lt;', '&lt;'],
  ['tags dropped', '<b>Wren</b>', 'Wren'], ['tags dropped between words', '<i>a</i>&amp;<i>b</i>', 'a&b'],
  ['a tag-looking escape is words, not a tag', '&lt;b&gt;x', '<b>x'], ['a lone < with no > stays', 'a<b', 'a<b'],
  ['a name and an apostrophe', 'Wren&#39;s day \u{1F33F}', "Wren's day \u{1F33F}"], ['plain text untouched', 'Due date & schedule', 'Due date & schedule'],
  ['null reads empty', null, ''], ['undefined reads empty', undefined, ''], ['0 reads 0', 0, '0'], ['empty reads empty', '', '']
];
// The teaching layer's table (check 10): the row's label, then spellings of the title that must find it.
const ROW_LABELS = { r1: 'Due date & schedule', r2: "Wren's day", r3: 'Say "hi" <now>' };
const FINDS = [
  ['r1', 'Due date & schedule'], ['r1', 'Due date &amp; schedule'], ['r1', 'Due date &#38; schedule'], ['r1', 'Due date &#x26; schedule'],
  ['r1', 'Due&nbsp;date &amp; schedule'], ['r1', 'Due date &amp; schedule \u{1F33F}'],
  ['r2', "Wren's day"], ['r2', 'Wren&#39;s day'], ['r2', 'Wren&apos;s day'], ['r2', 'Wren&#x27;s day'], ['r2', 'Wren&#39;s day \u{1F33F}'], ['r2', "Wren's day \u{1F33F}"],
  // A row whose label holds a double quote and angle brackets: every spelling of those, named, decimal and hex
  // (a raw < in a heading is never written, escapeHtml makes it &lt;, and sheetDot would read <now> as a tag).
  ['r3', 'Say &quot;hi&quot; &lt;now&gt;'], ['r3', 'Say "hi" &lt;now&gt;'], ['r3', 'Say &#34;hi&#34; &#60;now&#62;'],
  ['r3', 'Say &#x22;hi&#x22; &#x3C;now&#x3E;'], ['r3', 'Say &QUOT;hi&QUOT; &LT;now&GT;']
];
// Titles that must NOT find a row. "&amp;#39;" is one pass: it reads "&#39;", whose letters are not "wrens day".
const MISSES = ['Wren&amp;#39;s day', 'Say &amp;quot;hi&amp;quot; &lt;now&gt;', 'Other day', 'Due date schedule', ''];
// openSheet's new-title statement (check 11): the html, the words it reads.
const NEWH = [
  ['<h2>Due date &amp; schedule</h2>', 'Due date & schedule'], ["<h2> Wren&#39;s day \u{1F33F} </h2>", "Wren's day \u{1F33F}"],
  ['<h2 class="x">Plain</h2>', 'Plain'], ['<h2>Wren&amp;#39;s</h2>', 'Wren&#39;s'], ['<h2><span>A</span> &amp; B</h2>', 'A & B'],
  ['<div>no heading</div>', ''], ['<h2></h2>', '']
];

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const norm = (s) => s.replace(/\s+/g, ' ').trim();
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

/* Reading source text: the file's functions, and a call's arguments (copied from tools/btn_check.js). */
function fnRange(src, name) {
  const m = [...src.matchAll(new RegExp('(?<![\\w$.])function ' + name + '\\(', 'g'))];
  if (m.length !== 1) return null;
  const a = m[0].index, e = src.indexOf('\n}\n', a);
  return e < 0 ? null : { a, b: e + 3, text: src.slice(a, e + 3) };
}
const DEF = (src) => fnRange(src, 'sheetHead');
function homes(src) { const out = {}; HOMES.forEach((n) => { out[n] = fnRange(src, n); }); return out; }
const fnAt = (h, i) => Object.keys(h).find((n) => h[n] && i >= h[n].a && i < h[n].b) || null;
const OPENERS = '([{', CLOSERS = ')]}';
const ps = (p) => p.src.slice(p.a, p.b), pc = (p) => p.code.slice(p.a, p.b);
const sub = (p, a, b) => ({ src: p.src, code: p.code, a, b });
function trimP(p) {
  let a = p.a, b = p.b;
  while (a < b && /\s/.test(p.code[a])) a++;
  while (b > a && /\s/.test(p.code[b - 1])) b--;
  return sub(p, a, b);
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
const calls = (s, name) => {
  const code = J.scrub(s);
  return J.calls(s, name).map((c) => {
    const a = code.indexOf('(', c.index) + 1;
    return { fn: name, line: c.line, index: c.index, args: c.args, p: { src: s, code, a, b: a + c.args.length } };
  });
};

/* The component, run: escapeHtml, htmlText with its table, uiTxt and sheetHead, lifted from app/index.html
   into a fresh context each time. Throws when a piece is missing, so a tree without them goes red. */
function lift(src, start, endAt, label) {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`cannot find ${label} (${JSON.stringify(start)}) in app/index.html`);
  const j = src.indexOf(endAt, i);
  if (j < 0) throw new Error(`cannot find the end of ${label} in app/index.html`);
  return src.slice(i, j);
}
function loadText(src) {
  const esc = lift(src, 'function escapeHtml(s){', '\n', 'escapeHtml');
  const ht0 = src.indexOf('const HTML_NAMED=');
  if (ht0 < 0) throw new Error('cannot find const HTML_NAMED= (htmlText) in app/index.html');
  const ht1 = src.indexOf('\n', src.indexOf('function htmlText(', ht0));
  if (src.indexOf('function htmlText(', ht0) < 0 || ht1 < 0) throw new Error('cannot find function htmlText( in app/index.html');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(esc + '\n' + src.slice(ht0, ht1) + '\nthis.api = { htmlText };', ctx);
  return ctx.api;
}
function load(src) {
  const esc = lift(src, 'function escapeHtml(s){', '\n', 'escapeHtml');
  const ui = lift(src, 'const uiTxt=', '\n', 'uiTxt');
  const f = DEF(src);
  if (!f) throw new Error('cannot find function sheetHead( exactly once in app/index.html');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(esc + '\n' + ui + '\n' + f.text + '\nthis.api = { sheetHead };', ctx);
  return ctx.api;
}

/* A strict reader for the markup a head returns (tools/btn_check.js's, copied): quoted attributes only, no
   stray < or >, every tag closed by its own name. Anything else throws. */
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
const elKids = (e) => e.kids.filter((k) => k.tag);
const textOf = (e) => e.kids.filter((k) => !k.tag).map((k) => k.text).join('');
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/* One head: exactly one <h2> (no attributes, text only), then optionally one <div class="sub"> (text only),
   and nothing else at the top. Returns {h2, sub}; throws otherwise. */
function headOf(html) {
  const root = parse(html);
  const top = root.kids;
  if (!top.length || top.some((k) => !k.tag)) throw new Error('a head is elements only: ' + JSON.stringify(html));
  if (top.length > 2) throw new Error('a head is an h2 and at most one sub: ' + JSON.stringify(html));
  const [h, s] = top;
  if (h.tag !== 'h2' || Object.keys(h.attrs).length || elKids(h).length) throw new Error('the first element is not a plain <h2>: ' + JSON.stringify(html));
  if (s && (s.tag !== 'div' || !(Object.keys(s.attrs).length === 1 && s.attrs.class === 'sub') || elKids(s).length)) throw new Error('the second element is not <div class="sub">: ' + JSON.stringify(html));
  return { h2: textOf(h), sub: s ? textOf(s) : null };
}

// Strings the escaping check must see as escaped text in an argument (check 7).
const ESCAPERS = /(?<![\w$.])(?:(?:window|self|globalThis)\.)?(?:escapeHtml|esc|hArg|jArg|uiTxt)\s*\(/;
const ENTITY = /&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i;
/* Names and what they were set from, read on the scrubbed code (strings and template text blanked, the code
   inside ${...} kept), so a name handed to a head inside a template counts and a word in copy does not. The
   initialiser of a name is the WHOLE statement: up to its depth-0 ';' or ',' (the next declarator is its own name),
   the close of its block, or a newline before a line that opens a new statement (so a ternary written over two
   lines is one statement). */
const STMT_STOP = /^\s*(?:const|let|var|function|async\s+function|return|if|for|while|switch|try|throw|break|continue|else)\b/;
function initOf(code, i, to) {
  let d = 0;
  for (let k = i; k < to; k++) {
    const ch = code[k];
    if (OPENERS.includes(ch)) d++;
    else if (CLOSERS.includes(ch)) { if (--d < 0) return code.slice(i, k); }
    else if (d === 0 && (ch === ';' || ch === ',')) return code.slice(i, k);
    else if (d === 0 && ch === '\n' && STMT_STOP.test(code.slice(k + 1, k + 40))) return code.slice(i, k);
  }
  return code.slice(i, to);
}
// Every place a name takes a value, read in order: const/let/var NAME =, a later declarator (const a = 0, NAME = ..), a
// bare reassignment (NAME = .., NAME += ..). Not NAME == or ===, not NAME =>, not a property (x.NAME = ..).
// Out of scope: destructuring (const [x] = [escapeHtml(..)], const {x} = ..). Check 6's table of every call's text and
// the label probes in sheet-head-taps catch a call site that changes that way.
function bindings(code, from, to, name) {
  const re = new RegExp('(?<![\\w$.])' + name.replace(/\$/g, '\\$') + '\\s*(?:\\+|\\|\\||&&|\\?\\?)?=(?![=>])', 'g');
  re.lastIndex = from;
  const out = [];
  for (let m; (m = re.exec(code)) && m.index < to;) out.push(initOf(code, m.index + m[0].length, to));
  return out;
}
// Only the const, let or var statements that name it: the spec counts these, a reassignment is not one.
function declarations(code, from, to, name) {
  const re = new RegExp('(?<![\\w$.])(?:const|let|var)\\s+' + name.replace(/\$/g, '\\$') + '\\s*=(?!=)', 'g');
  re.lastIndex = from;
  const out = [];
  for (let m; (m = re.exec(code)) && m.index < to;) out.push(initOf(code, m.index + m[0].length, to));
  return out;
}
const namesIn = (c) => [...new Set([...c.matchAll(/(?<![\w$.])[A-Za-z_$][\w$]*(?![\w$])(?!\s*\()/g)].map((m) => m[0]))].filter((n) => n !== '$');
// Why a name is escaped text: its initialiser calls an escaper, or names another binding in the same function
// whose initialiser does (one hop: sideW = escapeHtml(..); which = capWord(sideW)+..). [] when it is not.
function escapedFrom(code, from, to, name) {
  const why = [];
  bindings(code, from, to, name).forEach((init) => {
    if (ESCAPERS.test(init)) why.push(`${name} is set from escaped text (${norm(init).slice(0, 60)})`);
    else namesIn(init).forEach((n2) => {
      if (n2 !== name) bindings(code, from, to, n2).forEach((i2) => { if (ESCAPERS.test(i2)) why.push(`${name} is built from ${n2}, which is set from escaped text (${norm(i2).slice(0, 60)})`); });
    });
  });
  return why;
}
// Every sheetHead call's names looked up in the function above it. Returns what is wrong, and how many bindings it read.
function handedIn(src, h) {
  const wrong = []; let read = 0;
  calls(src, 'sheetHead').forEach((c) => {
    const code = c.p.code, fn = h ? fnAt(h, c.index) : null;
    const from = fn ? h[fn].a : Math.max(code.lastIndexOf('\nfunction ', c.index), 0);
    splitTop(c.p).forEach((p) => namesIn(pc(p)).forEach((nm) => {
      read += bindings(code, from, c.index, nm).length;
      escapedFrom(code, from, c.index, nm).forEach((why) => wrong.push(`line ${c.line}: sheetHead is handed ${why}; sheetHead escapes it once`));
    }));
  });
  return { wrong, read };
}
// First-markup and pair matchers for the ratchet (check 8).
const FIRST_H2 = /^\s*[`'"]\s*<h2[\s>]/;
const PAIR = /<h2[^>]*>(?:(?!<\/h2>)[\s\S])*<\/h2>\s*<div class="sub"/g;
const countPairs = (s) => (s.match(PAIR) || []).length;
const countFirst = (s) => calls(s, 'openSheet').filter((c) => FIRST_H2.test(c.args)).length;
const withoutDef = (src) => { const f = DEF(src); return f ? src.slice(0, f.a) + src.slice(f.b) : src; };

const CHECKS = [
  ['title and sub are escaped (a 0 prints 0, a missing title prints nothing), and the only tags are <h2> and <div class="sub">', (src) => {
    const { sheetHead } = load(src); const wrong = [];
    const h = headOf(sheetHead(PROBE, PROBE));
    if (h.h2 !== PROBE_ESC) wrong.push('the title printed ' + JSON.stringify(h.h2));
    if (h.sub !== PROBE_ESC) wrong.push('the sub printed ' + JSON.stringify(h.sub));
    if (decode(h.h2) !== PROBE || decode(h.sub || '') !== PROBE) wrong.push('the head does not read back as typed');
    const z = headOf(sheetHead(0, 0));
    if (z.h2 !== '0' || z.sub !== '0') wrong.push('a title and sub of 0 printed ' + JSON.stringify(z));
    [undefined, null].forEach((v) => {
      const html = sheetHead(v);
      if (/undefined|null/.test(html)) wrong.push(`a title of ${v} printed ${JSON.stringify(html)}`);
      else if (headOf(html).h2 !== '') wrong.push(`a title of ${v} printed ${JSON.stringify(headOf(html).h2)}`);
      const s = headOf(sheetHead('T', v === undefined ? undefined : null));
      if (s.sub !== null) wrong.push(`a sub of ${v} drew ${JSON.stringify(s.sub)}`);
    });
    // The companions: the reader sees a raw tag, a foreign class and an attribute on the h2 when staged.
    const rejects = (html) => { try { headOf(html); return false; } catch (e) { return true; } };
    if (!rejects('<h2><i>x</i></h2>') || !rejects('<h2 class="x">T</h2>') || !rejects('<h2>T</h2><div class="sub sub2">s</div>') || !rejects('<h2>T</h2><p class="sub">s</p>')
      || !rejects('<h2>T</h2><div class="sub">s</div><div class="sub">t</div>') || !rejects('<h2>T</h2> <div class="sub">s</div>') || !rejects('<div class="sub">s</div>')) wrong.push('the head reader lets a foreign tag, class, attribute, extra element or stray text through');
    if (rejects('<h2>T</h2><div class="sub">s</div>') || rejects('<h2>T</h2>')) wrong.push('the head reader refuses a good head');
    return wrong.length ? wrong : true;
  }],

  ['sub null or undefined draws no sub, \'\' draws an empty one, any string draws it', (src) => {
    const { sheetHead } = load(src); const wrong = [];
    const want = (label, html, expect) => {
      let got; try { got = headOf(html).sub; } catch (e) { got = 'threw ' + e.message; }
      if (got !== expect) wrong.push(`${label}: sub is ${JSON.stringify(got)}, want ${JSON.stringify(expect)}`);
    };
    want('no second argument', sheetHead('T'), null);
    want('undefined', sheetHead('T', undefined), null);
    want('null', sheetHead('T', null), null);
    want('an empty string', sheetHead('T', ''), '');
    want('a string', sheetHead('T', 'Some words.'), 'Some words.');
    want('a space', sheetHead('T', ' '), ' ');
    want('0', sheetHead('T', 0), '0');
    if (sheetHead('T', null).includes('sub') || sheetHead('T').includes('div')) wrong.push('a head with no sub carries the sub markup');
    if (!sheetHead('T', '').includes('<div class="sub"></div>')) wrong.push('an empty sub is not drawn as an empty div.sub');
    return wrong.length ? wrong : true;
  }],

  ['five calls match pinned bytes', (src) => {
    const { sheetHead } = load(src); const wrong = [];
    GOLDENS.forEach(([what, args, bytes]) => {
      const got = sheetHead.apply(null, args);
      if (got !== bytes) wrong.push(`${what}: drew ${JSON.stringify(got)}, pinned ${JSON.stringify(bytes)}`);
    });
    return wrong.length ? wrong : true;
  }],

  ['drawing a head names only its params, uiTxt and literals, and reads no global state', (src) => {
    const f = DEF(src); if (!f) return ['cannot find function sheetHead('];
    const code = J.scrub('<script>' + f.text + '</script>');
    const names = (c) => [...c.matchAll(/(?<![\w$])[A-Za-z_$][\w$]*/g)].map((m) => m[0]).filter((n, i, all) => n !== '$' && all.indexOf(n) === i);
    const wrong = [];
    names(code).forEach((n) => { if (PURE_NAMES.indexOf(n) < 0) wrong.push(`sheetHead names ${n}, which is not on the list of what it may use`); });
    // The companion: the matcher sees a global, a property read and a call that are not on the list.
    const staged = names('function f(a){ return state.babies + window.x + zz(a) + a.q; }');
    if (!staged.includes('state') || !staged.includes('babies') || !staged.includes('window') || !staged.includes('zz') || !staged.includes('q') || !staged.includes('a')) wrong.push('the name matcher is broken: ' + JSON.stringify(staged));
    // A head drawn calls nothing outside itself: run it with every global a head could reach as a recorder.
    const seen = [];
    const ctx = { state: new Proxy({}, { get: (t, k) => { seen.push('state.' + String(k)); return undefined; } }), render: () => seen.push('render'), window: {}, document: {} };
    vm.createContext(ctx);
    vm.runInContext('const uiTxt=v=>String(v);' + f.text + '\nthis.out = sheetHead("a","b");', ctx);
    if (seen.length) wrong.push('drawing reached ' + JSON.stringify(seen));
    if (ctx.out !== '<h2>a</h2><div class="sub">b</div>') wrong.push('the head did not draw against a bare uiTxt: ' + JSON.stringify(ctx.out));
    return wrong.length ? wrong : true;
  }],

  [`exactly ${EXPECTED_CALLS} sheetHead( calls outside the definition, one in each function the spec names, and no other use of sheetHead`, (src) => {
    // Staged: text, a string, comments and the definition are not calls; one after an accept="image/*"
    // template, one with a space before its bracket and one through window are.
    const staged = '<p>sheetHead(1)</p><script>\nconst a = \'sheetHead(\';\n// sheetHead(\'x\')\n/* sheetHead(\'x\') */\nconst t = `<input accept="image/*">`;\n'
      + 'function sheetHead(a,b){ return \'\'; }\nconst c = sheetHead(\'x\');\nconst d = window.sheetHead (\'y\');\n</script>';
    const seen = calls(staged, 'sheetHead').length;
    if (seen !== 2) return [`the scanner counted ${seen} calls in a staged text that holds two`];
    if (J.refs('<script>const f=sheetHead;</script>', 'sheetHead').length !== 1) return ['the scanner cannot see an alias'];
    const QUOTED = /(['"`])sheetHead\1/g;
    const q = "x=window['sheetHead']('t'); y=window[\"sheetHead\"]; z=window[`sheetHead`]; w=window['sheetHeads']".match(QUOTED);
    if (!q || q.length !== 3) return ['the matcher cannot see sheetHead named in quotes'];
    const f = DEF(src), wrong = [];
    if (!f) return ['cannot find function sheetHead('];
    const out = (i) => i < f.a || i > f.b;
    J.refs(src, 'sheetHead').filter((r) => out(r.index)).forEach((r) => wrong.push(`line ${r.line}: sheetHead used other than by a call, a use this check cannot count`));
    [...src.matchAll(QUOTED)].filter((m) => out(m.index)).forEach((m) => wrong.push(`line ${J.lineAt(src, m.index)}: sheetHead named in quotes (${m[0]}), a use this check cannot count`));
    const list = calls(src, 'sheetHead');
    const h = homes(src);
    HOMES.forEach((n) => { if (!h[n]) wrong.push(`cannot find function ${n}( exactly once`); });
    const per = {};
    list.forEach((c) => { const n = fnAt(h, c.index); if (n) per[n] = (per[n] || 0) + 1; else wrong.push(`line ${c.line}: a sheetHead( call outside the ${HOMES.length} functions`); });
    HOMES.forEach((n) => { if ((per[n] || 0) !== 1) wrong.push(`${n} holds ${per[n] || 0} sheetHead( calls, the spec says 1`); });
    if (list.length !== EXPECTED_CALLS) wrong.push(`found ${list.length}, the spec says ${EXPECTED_CALLS}. A head added or removed on purpose edits EXPECTED_CALLS, HOMES and TABLE in tools/sheethead_check.js in the same commit.`);
    return wrong.length ? wrong : { note: `sheetHead( call sites: ${list.length} (lines ${list.map((c) => c.line).join(', ')})` };
  }],

  [`every call's title and sub match the table of the ${EXPECTED_CALLS} written in this gate, as a multiset`, (src) => {
    const wrong = [];
    const h = homes(src);
    const sig = (fn, title, s) => JSON.stringify([fn, norm(title), s == null ? null : norm(s)]);
    // The companion: the signature tells apart calls that differ in the function, title or sub, and a missing sub from an empty one.
    const A = sig('f', 'a', 'b');
    if (A === sig('g', 'a', 'b') || A === sig('f', 'x', 'b') || A === sig('f', 'a', 'x') || A === sig('f', 'a', null) || sig('f', 'a', null) === sig('f', 'a', "''")) wrong.push('the signature does not tell different calls apart');
    const want = TABLE.map(([fn, t, s]) => sig(fn, t, s));
    const got = [];
    calls(src, 'sheetHead').forEach((c) => {
      const parts = splitTop(c.p), fn = fnAt(h, c.index);
      if (parts.length < 1 || parts.length > 2) { wrong.push(`line ${c.line}: sheetHead is handed ${parts.length} arguments, want a title and an optional sub`); return; }
      const t = ps(parts[0]), s = parts[1] ? ps(parts[1]) : null;
      got.push({ s: sig(fn, t, s), line: c.line, text: `${fn} ${JSON.stringify(norm(t))} ${s == null ? 'with no sub' : JSON.stringify(norm(s))}` });
    });
    const left = want.slice();
    got.forEach((g) => { const i = left.indexOf(g.s); if (i >= 0) left.splice(i, 1); else wrong.push(`line ${g.line}: ${g.text} is not in the table`); });
    left.forEach((s) => wrong.push(`the table has a head no call matches: ${s}`));
    return wrong.length ? wrong : { note: `${got.length} calls match the table` };
  }],

  ['no call hands over escaped text, and the locals lead and which are not built from escapeHtml', (src) => {
    const wrong = [];
    const bad = (p) => ESCAPERS.test(pc(p)) || ENTITY.test(ps(p));
    // The companions: the matcher sees each shape when staged, and passes a clean call.
    const stage = (s) => { const c = calls('<script>\nfunction q(){ ' + s + ' }\n</script>', 'sheetHead')[0]; return splitTop(c.p).some(bad); };
    [['escapeHtml', "sheetHead(escapeHtml(n))"], ['esc', "sheetHead('a', 'b '+esc(n))"], ['hArg', "sheetHead('a'+hArg(n))"], ['jArg', "sheetHead(jArg(n),'b')"],
      ['uiTxt', "sheetHead('a', uiTxt(n))"], ['a written &amp;', "sheetHead('Due date &amp; schedule')"], ['a written &#39;', "sheetHead('a', 'Wren&#39;s')"],
      ['a hex entity', "sheetHead('Wren&#x27;s')"]].forEach(([n, s]) => { if (!stage(s)) wrong.push(`the matcher cannot see ${n} in a staged call`); });
    if (stage("sheetHead('Due date & schedule', 'It\\'s ok '+(b.name||'x')+'. Hi')") || stage("sheetHead('A', 'wes'+bar.escalate(1))")) wrong.push('the matcher flags a clean staged call');
    calls(src, 'sheetHead').forEach((c) => {
      splitTop(c.p).forEach((p) => { if (bad(p)) wrong.push(`line ${c.line}: a sheetHead argument is escaped text (${JSON.stringify(norm(ps(p)).slice(0, 80))}); pass the raw value, sheetHead escapes it once`); });
    });
    const h = homes(src);
    const code = J.scrub(src);
    const local = (code, h, fn, name, wrong) => {
      if (!h[fn]) { wrong.push(`cannot find function ${fn}(`); return; }
      const n = declarations(code, h[fn].a, h[fn].b, name).length;
      if (n !== 1) wrong.push(`${fn} holds ${n} 'const ${name} =' statements, the spec says 1`);
      escapedFrom(code, h[fn].a, h[fn].b, name).forEach((why) => wrong.push(`${fn}: ${why}; sheetHead escapes it once`));
    };
    local(code, h, 'openTimerControl', 'lead', wrong); local(code, h, 'openFeedRunning', 'which', wrong);
    // Every name any call is handed, in its own function: the whole statement, one hop.
    const real = handedIn(src, h);
    real.wrong.forEach((w) => wrong.push(w));
    if (!real.read) wrong.push('the name scan read no binding set earlier in a function for any sheetHead call; the scan is broken');
    // The companions: each shape the reviews found, staged, is seen; a clean one is not.
    const hand = (body) => handedIn('<script>\nfunction q(b,t){ ' + body + ' }\n</script>').wrong.length;
    const seen = [
      ['an escaped local on one line', "const lead = escapeHtml(b.name)+'x'; return sheetHead('T', lead+'.');"],
      ['an escaped local split over two lines', "const lead = (b && b.name)\n    ? escapeHtml(b.name)+'x' : 'y';\n return sheetHead('T', lead+'.');"],
      ['a side escaped one hop earlier', "const sideW = escapeHtml(t.side||'');\n const which = t.side ? capWord(sideW)+' side' : 'Started';\n return sheetHead('T', which+'.');"],
      ['an escaped local handed in inside a template', "const lead = escapeHtml(b.name);\n return sheetHead('T', `${lead}. Hi`);"],
      ['an escaped local handed in as the title', "let lead = esc(b.name); return sheetHead(lead);"],
      ['a window.escapeHtml local', "var lead = window.escapeHtml(b.name); return sheetHead('T', lead);"],
      ['a reassignment of the local', "let lead = 'Running '; if (b && b.name) lead = escapeHtml(b.name)+'x'; return sheetHead('T', lead);"],
      ['a reassignment with no semicolon', "let lead = 'Running '\n if (b && b.name)\n lead = esc(b.name)+'x'\n return sheetHead('T', lead);"],
      ['a reassignment by +=', "let lead = ''; lead += esc(b.name); return sheetHead('T', lead);"],
      ['a reassignment by ||=', "let lead = ''; lead ||= escapeHtml(b.name); return sheetHead('T', lead);"],
      ['a reassignment by &&=', "let lead = b.name; lead &&= escapeHtml(lead); return sheetHead('T', lead);"],
      ['a reassignment by ??=', "let lead; lead ??= escapeHtml(b.name); return sheetHead('T', lead);"],
      ['a later declarator', "const _w0 = 0, which = t.side ? escapeHtml(t.side)+' side' : 'Started'; return sheetHead('T', which+'.');"],
      ['a later declarator escaped one hop earlier', "const _w0 = 0, sideW = escapeHtml(t.side||''); const which = capWord(sideW)+' side'; return sheetHead('T', which);"]
    ];
    seen.forEach(([n, body]) => { if (!hand(body)) wrong.push(`the name scan cannot see ${n} in a staged function`); });
    const clean = [
      ['clean locals over two lines', "const lead = (b && b.name)\n    ? b.name+'x' : 'y';\n const sideW = t.side||'';\n return sheetHead('T', lead+capWord(sideW));"],
      ['an escaped name the call is not handed', "const unrelated = escapeHtml(b.name);\n const lead = b.name+'x';\n return sheetHead('T', lead) + unrelated;"],
      ['the word escapeHtml in copy', "const lead = 'escapeHtml(x)'+b.name;\n return sheetHead('T', lead);"],
      ['a comparison of the local', "const lead = b.name; if (lead == escapeHtml(x) || lead === esc(x)) return 1; return sheetHead('T', lead);"],
      ['an arrow with the local as its parameter', "const lead = b.name; const f = lead => escapeHtml(lead); return sheetHead('T', lead) + f(1);"],
      ['a property of the same name', "const lead = b.name; o.lead = escapeHtml(b.name); return sheetHead('T', lead);"],
      ['a sibling declarator that is escaped', "const lead = b.name, other = escapeHtml(x); return sheetHead('T', lead) + other;"],
      ['another name reassigned from an escaper', "let lead = b.name, other = 0; other = escapeHtml(x); return sheetHead('T', lead) + other;"]
    ];
    clean.forEach(([n, body]) => { if (hand(body)) wrong.push(`the name scan flags ${n}`); });
    // The spec's count reads declarations only: a name declared once and reassigned clean is still one statement,
    // while the escape scan reads both places it takes a value. Staged, so the two readers can be told apart.
    {
      const stSrc = '<script>\nfunction q(x){\n  let lead = \'a\'; if (x) lead = \'b\'; return sheetHead(\'T\', lead);\n}\n</script>';
      const st = J.scrub(stSrc), sh = { q: fnRange(stSrc, 'q') }, got = [];
      local(st, sh, 'q', 'lead', got);
      if (got.length) wrong.push(`a staged function that declares lead once and reassigns it clean reads as: ${got.join('; ')}`);
      const nb = sh.q ? bindings(st, sh.q.a, sh.q.b, 'lead').length : -1;
      if (nb !== 2) wrong.push(`the escape scan reads ${nb} places lead takes a value in a staged function that has two`);
    }
    return wrong.length ? wrong : true;
  }],

  [`hand-written sheet headers may only fall from today's exact numbers (${FIRST_H2_CEILING} openSheet templates that open on <h2>, ${PAIR_CEILING} <h2>..</h2><div class="sub"> pairs), and none is left in the ${HOMES.length} functions`, (src) => {
    const wrong = [];
    // The companions: both matchers find a staged hand-written head of each shape, and nothing else.
    const sc = (s) => [countFirst('<script>\n' + s + '\n</script>'), countPairs(s)];
    const cases = [
      ['a template head', 'openSheet(`<h2>Hi</h2><div class="sub">x</div>`);', 1, 1],
      ['a head after a newline', 'openSheet(`\n  <h2 class="y">Hi</h2>\n  <div class="sub">x</div>`,\'feed\');', 1, 1],
      ['a title with no sub', 'openSheet(`<h2>Hi</h2><div class="actions"></div>`);', 1, 0],
      ['a string head', "openSheet('<h2>Hi</h2><div class=\"sub\">x</div>');", 1, 1],
      ['a pair in a variable', "const x = '<h2>Hi</h2><div class=\"sub\">x</div>'; openSheet(x);", 0, 1],
      ['a component head', "openSheet(`${sheetHead('Hi','x')}<div class=\"actions\"></div>`);", 0, 0],
      ['an h2 that is not first', 'openSheet(`<div class="top"></div><h2>Hi</h2><div class="sub">x</div>`);', 0, 1],
      ['two heads', 'openSheet(`<h2>A</h2><div class="sub">x</div>`); openSheet(`<h2>B</h2>`);', 2, 1]
    ];
    cases.forEach(([n, s, f, p]) => { const g = sc(s); if (g[0] !== f || g[1] !== p) wrong.push(`the matchers read ${g[0]} first-h2 and ${g[1]} pairs in a staged ${n}, want ${f} and ${p}`); });
    const rest = withoutDef(src);
    const f = countFirst(rest), p = countPairs(rest);
    if (f > FIRST_H2_CEILING) wrong.push(`${f} openSheet templates open on a hand-written <h2>, ceiling ${FIRST_H2_CEILING}: draw the head with sheetHead(title, sub)`);
    if (p > PAIR_CEILING) wrong.push(`${p} hand-written <h2>..</h2><div class="sub"> pairs, ceiling ${PAIR_CEILING}: draw it with sheetHead(title, sub)`);
    if (f < FIRST_H2_CEILING || p < PAIR_CEILING) wrong.push('a ceiling below the count: lower FIRST_H2_CEILING and PAIR_CEILING in this gate to the new numbers, in the same commit');
    const h = homes(src);
    HOMES.forEach((n) => {
      if (!h[n]) { wrong.push(`cannot find function ${n}( exactly once`); return; }
      const t = h[n].text, k = (t.match(/<h2\b/g) || []).length;
      if (k) wrong.push(`${n} holds ${k} hand-written <h2>: draw it with sheetHead`);
    });
    return wrong.length ? wrong : { note: `hand-written heads: ${f} templates open on <h2>, ${p} pairs` };
  }],

  ['htmlText reads a table of spellings as the words they show, one pass, null and undefined as empty', (src) => {
    const { htmlText } = loadText(src); const wrong = [];
    DECODE.forEach(([what, html, words]) => {
      const got = htmlText(html);
      if (got !== words) wrong.push(`${what}: ${JSON.stringify(html)} read ${JSON.stringify(got)}, want ${JSON.stringify(words)}`);
    });
    return wrong.length ? wrong : true;
  }],

  ['app/teach-ui.js finds a heading\'s teaching row the same under every spelling of its title', (src, T) => {
    const wrong = [];
    const run = (file, visible) => {
      const win = { escapeHtml: (s) => String(s), CubbyTeachData: { rows: {} }, CubbyTeach: { visible: () => visible } };
      Object.keys(ROW_LABELS).forEach((id) => { win.CubbyTeachData.rows[id] = { label: ROW_LABELS[id], depth: 'one' }; });
      const ctx = { window: win, document: { getElementById: () => null, head: { appendChild() {} }, createElement: () => ({}) }, console };
      vm.createContext(ctx);
      vm.runInContext(file, ctx);
      return win.CubbyTeachUI;
    };
    const dotted = (ui, id, title) => { const h = ui.sheetDot(`<h2>${title}</h2><div class="sub">x</div>`); return h.includes('class="lg-i"') && h.includes("brief('" + id + "')"); };
    const ui = run(T.teach, Object.keys(ROW_LABELS));
    FINDS.forEach(([id, title]) => { if (!dotted(ui, id, title)) wrong.push(`the title ${JSON.stringify(title)} did not find row ${id}`); });
    MISSES.forEach((title) => { if (ui.sheetDot(`<h2>${title}</h2>`).includes('lg-i')) wrong.push(`the title ${JSON.stringify(title)} found a row it should not`); });
    // The companion: the matcher sees an absence. With no row visible, the same plain title finds nothing.
    const none = run(T.teach, []);
    if (dotted(none, 'r1', 'Due date & schedule')) wrong.push('the matcher sees a dot when no row is visible');
    return wrong.length ? wrong : true;
  }],

  ['openSheet reads the new sheet\'s title through htmlText, and that statement, run, reads each title of a table as its words', (src) => {
    const wrong = [];
    const f = fnRange(src, 'openSheet');
    if (!f) return ['cannot find function openSheet( exactly once'];
    const stmt = (t) => [...t.matchAll(/var nm=html\.match\([^\n]*?;\s*var newH=[^;\n]*;/g)].map((m) => m[0]);
    const RAW = "var nm=html.match(/<h2[^>]*>([\\s\\S]*?)<\\/h2>/); var newH=nm?nm[1].replace(/<[^>]*>/g,'').trim():'';";
    const GOOD = "var nm=html.match(/<h2[^>]*>([\\s\\S]*?)<\\/h2>/); var newH=nm?htmlText(nm[1]).trim():'';";
    const viaText = (s) => /varnewH=nm\?htmlText\(nm\[1\]\)\.trim\(\):''/.test(s.replace(/\s+/g, ''));
    // The companions: the matcher accepts the new form and refuses the old raw one.
    if (!viaText(GOOD) || viaText(RAW) || viaText(GOOD.replace('.trim()', ''))) wrong.push('the source matcher cannot tell the htmlText form from the raw one');
    const found = stmt(f.text);
    if (found.length !== 1) return wrong.concat([`openSheet holds ${found.length} 'var nm=... var newH=...;' statements, the spec says 1`]);
    if (!viaText(found[0])) wrong.push('openSheet does not read the new title through htmlText(nm[1]).trim(): ' + found[0].slice(0, 160));
    const read = (s, html) => {
      const ctx = { html, htmlText: (() => { try { return loadText(src).htmlText; } catch (e) { return undefined; } })() };
      vm.createContext(ctx);
      vm.runInContext(s + '\nthis.out = newH;', ctx);
      return ctx.out;
    };
    NEWH.forEach(([html, words]) => {
      let got; try { got = read(found[0], html); } catch (e) { got = 'threw ' + e.message; }
      if (got !== words) wrong.push(`the title of ${JSON.stringify(html)} read ${JSON.stringify(got)}, want ${JSON.stringify(words)}`);
    });
    // The companion for the run: the old raw statement, run the same way, reads "&amp;" as it is written.
    const old = read(RAW, '<h2>Due date &amp; schedule</h2>');
    if (old !== 'Due date &amp; schedule') wrong.push('the staged raw statement did not read an entity as written: ' + JSON.stringify(old));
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
const swapTeach = (from, to) => (T) => (T.teach.split(from).length === 2 ? Object.assign({}, T, { teach: T.teach.replace(from, () => to) }) : T);
const both = (a, b) => (T) => { const x = a(T); return x === T ? T : b(x) === x ? T : b(x); };
const HOME = '/* ---------- HOME ---------- */';
const afterHome = (code) => swap(HOME, HOME + '\n' + code + '\n');
const H2 = '<h2>${uiTxt(title)}</h2>';
const SUBTAG = '<div class="sub">${uiTxt(sub)}</div>';
const DEFHEAD = 'function sheetHead(title,sub){';
const HT = "function htmlText(s){ return String(s==null?'':s).replace(/<[^>]*>/g,'').replace(/&(?:#(\\d+)";
const LEAD = "  const lead = (state.babies.length>1 && b && b.name) ? b.name+'’s timer, running ' : 'Running ';";
const WHICH = "  const which = t.side ? (t.side==='both' ? 'Both sides, started' : capWord(t.side)+' side, started') : 'Started';";
const NAMED = "{ amp: '&', lt: '<', gt: '>', quot: '\"', apos: \"'\", nbsp: ' ' }";
const MUTATIONS = [
  ['the title printed raw', 1, swap(H2, '<h2>${title}</h2>')],
  ['the title goes straight to escapeHtml, which drops 0', 1, swap(H2, '<h2>${escapeHtml(title)}</h2>')],
  ['the sub printed raw', 1, swap(SUBTAG, '<div class="sub">${sub}</div>')],
  ['a missing title falls back to a word', 1, swap(H2, "<h2>${uiTxt(title||'Untitled')}</h2>")],
  ['the title wrapped in a span', 1, swap(H2, '<h2><span>${uiTxt(title)}</span></h2>')],
  ['the h2 gains a class', 1, swap(H2, '<h2 class="lg-h">${uiTxt(title)}</h2>')],
  ['the sub gains a second class', 1, swap('<div class="sub">${uiTxt(sub)}', '<div class="sub dim">${uiTxt(sub)}')],
  ['a null sub draws an empty sub', 2, swap('${sub==null?', '${sub===undefined?')],
  ['an empty sub draws nothing', 2, swap('${sub==null?', '${!sub?')],
  ['no sub ever drawn', 2, swap('${sub==null?', '${true?')],
  ['a newline between the h2 and the sub', 3, swap('</h2>${sub==null', '</h2>\n${sub==null')],
  ['the sub tag changes to a p', 3, swap('<div class="sub">${uiTxt(sub)}</div>', '<p class="sub">${uiTxt(sub)}</p>')],
  ['a read of state', 4, swap(DEFHEAD, DEFHEAD + " if(typeof state!=='undefined'&&state.babies) title+='';")],
  ['a read of window', 4, swap(DEFHEAD, DEFHEAD + ' window.x;')],
  ['drawing a head renders', 4, swap(DEFHEAD, DEFHEAD + ' if(sub) render();')],
  ['a helper outside the list is named', 4, swap(DEFHEAD, DEFHEAD + ' const t2=capWord(title);')],
  ['a twenty-fifth call site', 5, afterHome("const extraHead = () => sheetHead('x');")],
  ['a call with a space before its bracket', 5, afterHome("const extraHead = () => sheetHead ('x');")],
  ['a call site handed back to hand-written markup', 5, swap("${sheetHead('Pump','Log expressed milk.')}", '<h2>Pump</h2><div class="sub">Log expressed milk.</div>')],
  ['sheetHead under another name', 5, afterHome('const head2 = sheetHead;')],
  ['a head drawn through window[\'sheetHead\']', 5, afterHome("const extraHead = () => window['sheetHead']('x');")],
  ['a call moves out of its function', 5, (T) => {
    const from = "${sheetHead('Past feed','When did it happen, and how long?')}";
    if (T.index.split(from).length !== 2) return T;
    return afterHome("const extraHead = () => sheetHead('Past feed','When did it happen, and how long?');")(swap(from, '')(T));
  }],
  ['a title changed', 6, swap("sheetHead('Delete my account'", "sheetHead('Delete account'")],
  ['a sub dropped', 6, swap("sheetHead('Pump','Log expressed milk.')", "sheetHead('Pump')")],
  ['a sub text changed', 6, swap("'Log expressed milk.'", "'Log pumped milk.'")],
  ['a sub that was missing is added', 6, swap("sheetHead('When did this nap end?')", "sheetHead('When did this nap end?','When?')")],
  ['two subs swapped between sheets', 6, both(swap("sheetHead('Feed','How are they feeding right now?')", "sheetHead('Feed','When did it happen, and how long?')"),
    swap("sheetHead('Past feed','When did it happen, and how long?')", "sheetHead('Past feed','How are they feeding right now?')"))],
  ['two titles swapped between sheets', 6, both(swap("sheetHead('Sleep','Is the nap", "sheetHead('Feed','Is the nap"), swap("sheetHead('Feed','How are they", "sheetHead('Sleep','How are they"))],
  ['the apostrophe copy loses its escape', 6, swap("We\\'ll keep a live timer", 'We will keep a live timer')],
  ['a call is handed a third argument', 6, swap("sheetHead('Log out?','Your data", "sheetHead('Log out?','x','Your data")],
  ['a title wrapped in escapeHtml', 7, swap("sheetHead('Delete my account'", "sheetHead(escapeHtml('Delete my account')")],
  ['a name wrapped in hArg', 7, swap("'Tucked into '+(b.name||'your baby')+'’s scrapbook.'", "'Tucked into '+hArg(b.name||'your baby')+'’s scrapbook.'")],
  ['a name wrapped in jArg', 7, swap("'What did '+(b.name||'your baby')+' do last?", "'What did '+jArg(b.name||'your baby')+' do last?")],
  ['a sub wrapped in esc', 7, swap("sheetHead('With '+(r.label==null?'':r.label), glDateLabel(r.at))", "sheetHead('With '+(r.label==null?'':r.label), esc(glDateLabel(r.at)))")],
  ['a logger wrapped in uiTxt', 7, swap("' · logged by '+loggerName(e.authorId)", "' · logged by '+uiTxt(loggerName(e.authorId))")],
  ['a title written with &amp;', 7, swap("'Due date & schedule'", "'Due date &amp; schedule'")],
  ['lead built from escapeHtml again', 7, swap("? b.name+'’s timer, running '", "? escapeHtml(b.name)+'’s timer, running '")],
  ['which built from escapeHtml again', 7, swap("capWord(t.side)+' side, started'", "escapeHtml(capWord(t.side))+' side, started'")],
  ['lead escaped again, the const split over two lines', 7, swap(LEAD, "  const lead = (state.babies.length>1 && b && b.name)\n    ? escapeHtml(b.name)+'’s timer, running ' : 'Running ';")],
  ['the side escaped one hop earlier, which built from it', 7, swap(WHICH, "  const sideW = escapeHtml(t.side||'');\n  const which = t.side ? (t.side==='both' ? 'Both sides, started' : capWord(sideW)+' side, started') : 'Started';")],
  ['lead escaped on its own line and handed in inside a template', 7, both(swap(LEAD, "  const lead = (state.babies.length>1 && b && b.name) ? escapeHtml(b.name)+'’s timer, running ' : 'Running ';"),
    swap("lead+fmtDur(ran)+'. You can move the start, stop it at the right time, or forget it.')}", "`${lead}${fmtDur(ran)}. You can move the start, stop it at the right time, or forget it.`)}"))],
  ['lead escaped by a reassignment', 7, swap(LEAD, "  let lead = 'Running '; if(state.babies.length>1 && b && b.name) lead = escapeHtml(b.name)+'’s timer, running ';")],
  ['which escaped as the second declarator of a const list', 7, swap(WHICH, "  const _w0 = 0, which = t.side ? (t.side==='both' ? 'Both sides, started' : escapeHtml(capWord(t.side))+' side, started') : 'Started';")],
  ['which built from a side escaped in a later declarator', 7, swap(WHICH, "  const _w0 = 0, sideW = escapeHtml(t.side||'');\n  const which = t.side ? (t.side==='both' ? 'Both sides, started' : capWord(sideW)+' side, started') : 'Started';")],
  ['a hand-written template head added', 8, afterHome('function extraSheet(){ openSheet(`<h2>Hi</h2><div class="sub">x</div>`); }')],
  ['a hand-written pair added with no openSheet', 8, afterHome("const extraHtml = '<h2>Hi</h2><div class=\"sub\">x</div>';")],
  ['a migrated function drawn by hand again', 8, swap("${sheetHead('Pump','Log expressed milk.')}", '<h2>Pump</h2><div class="sub">Log expressed milk.</div>')],
  ['a hand-written h2 inside a migrated function', 8, swap("${sheetHead('Pump','Log expressed milk.')}", "${sheetHead('Pump','Log expressed milk.')}<h2>Again</h2>")],
  ['a hand-written head removed without lowering the ceiling', 8, swap('openSheet(`<h2>Name this journey</h2><div class="sub">', 'openSheet(`<div>Name this journey</div><div class="x">')],
  ['&amp; no longer decoded', 9, swap("{amp:'&',lt:", '{lt:')],
  ['&apos; no longer decoded', 9, swap('quot:\'"\',apos:"\'",', 'quot:\'"\',')],
  ['&nbsp; read as a plain space', 9, swap("nbsp:'\\u00a0'", "nbsp:' '")],
  ['hex numerics read as decimal', 9, swap('parseInt(h,16)', 'parseInt(h,10)')],
  ['U+0000 decoded', 9, swap('c>0&&c<=0x10FFFF', 'c>=0&&c<=0x10FFFF')],
  ['no upper bound on a numeric', 9, swap('c>0&&c<=0x10FFFF', 'c>0')],
  ['an unknown name dropped', 9, swap('HTML_NAMED[n.toLowerCase()]:m;', "HTML_NAMED[n.toLowerCase()]:'';")],
  ['two passes: &amp; decoded first', 9, swap(HT, "function htmlText(s){ return String(s==null?'':s).replace(/&amp;/g,'&').replace(/<[^>]*>/g,'').replace(/&(?:#(\\d+)")],
  ['tags no longer dropped', 9, swap(HT, "function htmlText(s){ return String(s==null?'':s).replace(/&(?:#(\\d+)")],
  ['null reads as the word null', 9, swap(HT, "function htmlText(s){ return String(s).replace(/<[^>]*>/g,'').replace(/&(?:#(\\d+)")],
  ['teach-ui no longer decodes entities first', 10, swapTeach("return entityText(s).toLowerCase()", "return String(s || '').toLowerCase()")],
  ['teach-ui loses &amp;', 10, swapTeach("{ amp: '&', lt: '<'", "{ lt: '<'")],
  ['teach-ui reads hex as decimal', 10, swapTeach('parseInt(h, 16)', 'parseInt(h, 10)')],
  ['teach-ui reads &nbsp; as nothing', 10, swapTeach("nbsp: ' '", "nbsp: ''")],
  ['teach-ui decodes twice', 10, swapTeach("return entityText(s).toLowerCase()", "return entityText(entityText(s)).toLowerCase()")],
  ['teach-ui forgets &quot; &lt; &gt;', 10, swapTeach(NAMED, "{ amp: '&', apos: \"'\", nbsp: ' ' }")],
  ['teach-ui reads &apos; as an ampersand', 10, swapTeach("apos: \"'\"", "apos: '&'")],
  ['openSheet back to reading markup', 11, swap("htmlText(nm[1]).trim()", "nm[1].replace(/<[^>]*>/g,'').trim()")],
  ['openSheet loses its trim', 11, swap("htmlText(nm[1]).trim()", 'htmlText(nm[1])')],
  ['openSheet reads the whole html, not the heading', 11, swap("htmlText(nm[1]).trim()", 'htmlText(html).trim()')]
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

const T = { index: read('app/index.html'), teach: read('app/teach-ui.js') };
if (SELF_TEST && !rootArg) {
  console.log('self-test: every break must turn its own numbered check red');
  if (!selfTest(T)) { console.error('sheet-head: FAIL, self-test broken; a gate that cannot go red proves nothing'); process.exit(1); }
}
const results = run(T);
results.forEach((r) => console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${String(r.n).padStart(2)} ${r.name}${r.note ? '\n          ' + r.note : ''}${r.ok ? '' : '\n         got: ' + JSON.stringify(r.detail).slice(0, 600)}`));
const failed = results.filter((r) => !r.ok).length;
if (failed) { console.error(`sheet-head: FAIL, ${failed} of ${results.length} checks`); process.exit(1); }
console.log(`sheet-head: PASS, ${results.length} checks${SELF_TEST ? `, ${MUTATIONS.length} breaks each went red` : ''}`);
