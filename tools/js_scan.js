/* The JS lexer the component gates share (tools/ask_card_check.js, tools/chip_check.js).
 *
 * The gates used to decide "is this call inside a comment?" with a heuristic: an open /* with no close
 * before it. Every accept="image/*" in a template opened a comment that never closed, so 479 lines of live
 * code were invisible to them, and a fourth card hand-written there went green (skeptic, 6 Dec 2026). This
 * reads the inline scripts the way a JS engine does instead: strings, templates with their ${...} code,
 * comments and regex literals, so a call in copy or in a comment is never a call, and one in code always is.
 *
 *   scrub(html)        the file with everything that is not code blanked to spaces: the HTML outside inline
 *                      <script> blocks, comments, and the text of strings, templates and regex literals.
 *                      Newlines are kept, so an index or a line in it is the same index or line in the file.
 *                      Code inside ${...} is kept. A block that does not lex to a balanced end throws, so a
 *                      gate built on it goes red rather than reading half a file.
 *   calls(html, name)  every call of name in code: name(, name (, x.name( alike, never the definition
 *                      (function name(). Each is {line, index, args}, args being the source text between
 *                      the brackets, matched on the scrubbed text so a bracket in copy never ends it.
 *   refs(html, name)   every other use of the name in code (an alias, a .call, a map(name)): a use the
 *                      gates cannot read, which they turn red unless it is the component's own.
 *
 * The regex rule is the usual one: a / starts a regex literal where an expression may begin (after an
 * operator, an opening bracket, a comma, a semicolon, a keyword such as return, or at the start). After a
 * name, a number, ) or ] it divides.
 */
'use strict';

const REGEX_AFTER = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

function lexBlock(src, a, b, out) {
  // out: an array of chars for the whole file; positions a..b are one script body. Blanks non-code in place.
  const blank = (i, j) => { for (let k = i; k < j; k++) if (out[k] !== '\n') out[k] = ' '; };
  const stack = [{ t: 'code', b: 0 }];
  let prev = '', word = '';   // the last significant code character, and the last word if it ended there
  for (let i = a; i < b; i++) {
    const f = stack[stack.length - 1], c = src[i];
    if (f.t === 'code') {
      if (c === '/' && src[i + 1] === '/') { const e = src.indexOf('\n', i); const j = e < 0 || e > b ? b : e; blank(i, j); i = j - 1; continue; }
      if (c === '/' && src[i + 1] === '*') {
        const e = src.indexOf('*/', i + 2); if (e < 0 || e + 2 > b) throw new Error('an unclosed comment at line ' + lineAt(src, i));
        blank(i, e + 2); i = e + 1; continue;
      }
      if (c === '/') {
        const regex = prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev) || (/[\w$]/.test(prev) && REGEX_AFTER.has(word));
        if (regex) {
          let j = i + 1, cls = false;
          for (; j < b; j++) {
            const d = src[j];
            if (d === '\n') throw new Error('a regex literal runs past its line at line ' + lineAt(src, i));
            if (d === '\\') { j++; continue; }
            if (cls) { if (d === ']') cls = false; continue; }
            if (d === '[') cls = true; else if (d === '/') break;
          }
          blank(i + 1, j); i = j; while (/[a-z]/.test(src[i + 1] || '')) i++;
          prev = ')'; word = ''; continue;
        }
      }
      if (c === "'" || c === '"') { stack.push({ t: 'str', q: c }); continue; }
      if (c === '`') { stack.push({ t: 'tpl' }); continue; }
      if (c === '{') f.b++;
      else if (c === '}') {
        if (f.b === 0 && stack.length > 1) { stack.pop(); continue; }   // the end of a ${...}: back in the template
        f.b--;
      }
      if (!/\s/.test(c)) {
        if (/[\w$]/.test(c)) { word = /[\w$]/.test(prev) ? word + c : c; } else word = '';
        prev = c;
      }
    } else if (f.t === 'str') {
      if (c === '\\') { blank(i, i + 2); i++; }
      else if (c === f.q) { stack.pop(); prev = ')'; word = ''; }
      else if (c === '\n') throw new Error('a string runs past its line at line ' + lineAt(src, i));
      else blank(i, i + 1);
    } else {   // template text
      if (c === '\\') { blank(i, i + 2); i++; }
      else if (c === '`') { stack.pop(); prev = ')'; word = ''; }
      else if (c === '$' && src[i + 1] === '{') { stack.push({ t: 'code', b: 0 }); i++; prev = '{'; word = ''; }
      else blank(i, i + 1);
    }
  }
  if (stack.length !== 1 || stack[0].b !== 0) throw new Error(`a script block ending at line ${lineAt(src, b)} does not lex to a balanced end`);
  // The lexer proves itself: with every string, template text, regex and comment blanked, the brackets left
  // must pair up. A literal read wrongly (a regex taken for a division, a quote inside one) almost never does.
  const want = { ')': '(', ']': '[', '}': '{' }, open = [];
  for (let i = a; i < b; i++) {
    const c = out[i];
    if (c === '(' || c === '[' || c === '{') open.push(c);
    else if (want[c]) { if (open.pop() !== want[c]) throw new Error('unpaired ' + c + ' at line ' + lineAt(src, i) + ': the lexer misread a literal before it'); }
  }
  if (open.length) throw new Error(`${open.length} bracket(s) left open in the script block ending at line ${lineAt(src, b)}`);
}

function lineAt(s, i) { return s.slice(0, i).split('\n').length; }

const cache = new Map();
function scrub(html) {
  if (cache.has(html)) return cache.get(html);
  const out = html.split('');
  const blank = (i, j) => { for (let k = i; k < j; k++) if (out[k] !== '\n') out[k] = ' '; };
  // Inline scripts only: <script> or <script type="module">, never one with a src. The body ends at the
  // first </script>, as the HTML parser ends it.
  const re = /<script(\s[^>]*)?>/gi; let m, from = 0;
  while ((m = re.exec(html))) {
    const end = html.indexOf('</script>', m.index);
    if (end < 0) throw new Error('an unclosed <script> at line ' + lineAt(html, m.index));
    if (/\ssrc\s*=/.test(m[1] || '') || /type\s*=\s*["']?(application\/ld\+json|application\/json|text\/template)/i.test(m[1] || '')) {
      blank(from, end); from = end; re.lastIndex = end; continue;
    }
    const a = m.index + m[0].length;
    blank(from, a);
    lexBlock(html, a, end, out);
    from = end; re.lastIndex = end;
  }
  blank(from, html.length);
  const code = out.join('');
  if (cache.size > 64) cache.clear();
  cache.set(html, code);
  return code;
}

// The source text between the bracket at open and its match, matched on the scrubbed text.
function argsAt(html, code, open) {
  let d = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '(') d++;
    else if (code[i] === ')' && --d === 0) return html.slice(open + 1, i);
  }
  throw new Error('an unclosed call at line ' + lineAt(html, open));
}

function calls(html, name) {
  const code = scrub(html), out = [];
  const re = new RegExp('(?<![\\w$])' + name.replace(/\$/g, '\\$') + '\\s*\\(', 'g'); let m;
  while ((m = re.exec(code))) {
    if (/\bfunction\s*$/.test(code.slice(Math.max(0, m.index - 12), m.index))) continue;
    const open = m.index + m[0].length - 1;
    out.push({ line: lineAt(html, m.index), index: m.index, args: argsAt(html, code, open) });
  }
  return out;
}

function refs(html, name) {
  const code = scrub(html), out = [];
  const re = new RegExp('(?<![\\w$])' + name.replace(/\$/g, '\\$') + '(?![\\w$])(?!\\s*\\()', 'g'); let m;
  while ((m = re.exec(code))) out.push({ line: lineAt(html, m.index), index: m.index });
  return out;
}

module.exports = { scrub, calls, refs, lineAt };
