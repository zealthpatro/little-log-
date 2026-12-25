/* A guard on window.X, where X is a top-level const, let or class of the app, can never be true (Dec 2026).
 *
 * A top-level const, let or class in a classic script is a global binding but NOT a property of window. So
 * `if(window.PhotoStore&&PhotoStore.del)` was false from the day it was written (7828c0b6, 10 Jun 2026) and the
 * line after it never ran; in app/voice-log.js the same test on window.state kept a nap running (24 Dec 2026).
 * This check reads every app script (the inline scripts of app/index.html and app/*.js), collects the names
 * declared with const, let or class at the start of a line, and fails any `window.NAME` read of one of them,
 * unless the app also assigns window.NAME somewhere (then the property is real).
 *
 *   node tools/window_const_check.js [repo-root]
 *   node tools/window_const_check.js --self-test     (the 7828c0b6 guard and three neighbours, graded)
 */
'use strict';
const fs = require('fs');
const path = require('path');

/* Script sources of the app: inline classic scripts of index.html (not JSON-LD), and every app/*.js. */
function sources(root) {
  const out = [];
  const html = fs.readFileSync(path.join(root, 'app/index.html'), 'utf8');
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    if (/\bsrc=/.test(attrs) || /type="application\/(ld\+)?json"/.test(attrs)) continue;
    const line0 = html.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length;
    out.push({ file: 'app/index.html', text: m[2], line0 });
  }
  for (const f of fs.readdirSync(path.join(root, 'app')).sort()) {
    if (f.endsWith('.js')) out.push({ file: 'app/' + f, text: fs.readFileSync(path.join(root, 'app', f), 'utf8'), line0: 1 });
  }
  return out;
}

/* A small tokenizer, so a comment marker inside a string, template or regex (accept="image/*" in a template) is
   not read as a comment that swallows the code after it. Comments and the text of strings, templates and regexes
   are blanked (newlines kept, so line numbers hold): a note or a message that names window.X is not a read of it.
   Code inside a template's ${...} is kept. A string that is a bare name is kept too, for window['NAME']=. */
const KW_BEFORE_REGEX = /(?:^|[^\w$])(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/;
function code(text) {
  const out = text.split('');
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' '; };
  const n = text.length;
  const tpl = []; // brace depth at each open ${ of a template
  let depth = 0, i = 0, prev = ''; // prev: last significant code character (or word) before i
  const regexCanStart = () => !prev || /[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || KW_BEFORE_REGEX.test(prev);
  const readTemplate = (from) => { // from is just after ` or }; returns index after the closing ` or after ${
    let j = from;
    while (j < n) {
      const ch = text[j];
      if (ch === '\\') { j += 2; continue; }
      if (ch === '`') { blank(from, j); return { end: j + 1, open: false }; }
      if (ch === '$' && text[j + 1] === '{') { blank(from, j); return { end: j + 2, open: true }; }
      j++;
    }
    blank(from, n); return { end: n, open: false };
  };
  while (i < n) {
    const c = text[i], d = text[i + 1];
    if (c === '/' && d === '/') { let j = text.indexOf('\n', i); if (j < 0) j = n; blank(i, j); i = j; continue; }
    if (c === '/' && d === '*') { let j = text.indexOf('*/', i + 2); j = j < 0 ? n : j + 2; blank(i, j); i = j; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      if (!/^[A-Za-z_$][\w$]*$/.test(text.slice(i + 1, j))) blank(i + 1, j);
      i = j + 1; prev = 'x'; continue;
    }
    if (c === '`') { const r = readTemplate(i + 1); if (r.open) { tpl.push(depth); depth++; prev = '{'; } else prev = 'x'; i = r.end; continue; }
    if (c === '/' && regexCanStart()) {
      let j = i + 1, cls = false;
      while (j < n && text[j] !== '\n') {
        const ch = text[j];
        if (ch === '\\') { j += 2; continue; }
        if (ch === '[') cls = true; else if (ch === ']') cls = false; else if (ch === '/' && !cls) break;
        j++;
      }
      blank(i + 1, j); i = j + 1; prev = 'x'; continue;
    }
    if (c === '{') { depth++; prev = '{'; i++; continue; }
    if (c === '}') {
      depth--;
      if (tpl.length && depth === tpl[tpl.length - 1]) { tpl.pop(); const r = readTemplate(i + 1); if (r.open) { tpl.push(depth); depth++; prev = '{'; } else prev = 'x'; i = r.end; continue; }
      prev = '}'; i++; continue;
    }
    if (/\s/.test(c)) { i++; continue; }
    if (/[\w$]/.test(c)) { let j = i; while (j < n && /[\w$]/.test(text[j])) j++; prev = (prev + ' ' + text.slice(i, j)).slice(-24); i = j; continue; }
    prev = c; i++;
  }
  return out.join('');
}

function findings(srcs) {
  srcs = srcs.map((s) => Object.assign({}, s, { text: code(s.text) }));
  const declared = new Map(); // name -> where
  const onWindow = new Set();
  const realGlobal = new Set(); // a top-level var or function of the same name makes window.NAME real
  for (const s of srcs) {
    s.text.split('\n').forEach((l, i) => {
      let m = l.match(/^(?:const|let|class)\s+([A-Za-z_$][\w$]*)/);
      if (m && !declared.has(m[1])) declared.set(m[1], s.file + ':' + (s.line0 + i));
      m = l.match(/^(?:var|function|async function)\s+([A-Za-z_$][\w$]*)/);
      if (m) realGlobal.add(m[1]);
      const w = /window\.([A-Za-z_$][\w$]*)\s*(?:=(?!=)|\|\|=|\?\?=)|window\[['"]([A-Za-z_$][\w$]*)['"]\]\s*=(?!=)/g;
      let a;
      while ((a = w.exec(l))) onWindow.add(a[1] || a[2]);
    });
  }
  const bad = [];
  for (const s of srcs) {
    s.text.split('\n').forEach((l, i) => {
      const r = /window\.([A-Za-z_$][\w$]*)/g;
      let m;
      while ((m = r.exec(l))) {
        const n = m[1];
        if (declared.has(n) && !onWindow.has(n) && !realGlobal.has(n)) {
          bad.push({ at: s.file + ':' + (s.line0 + i), name: n, declared: declared.get(n), line: l.trim().slice(0, 140) });
        }
      }
    });
  }
  return bad;
}

/* Known reads whose repair is a change of its own. One line each, matched by name and by its own words, and it must be
   there exactly once: when the line is repaired, or a second one appears, this check fails until the entry goes. */
const KNOWN = [{ name: 'PhotoStore', has: 'had.forEach(p=>{ try{ if(window.PhotoStore&&PhotoStore.del&&!keepForOwner(' }];
function judge(bad, known) {
  const left = bad.slice(), stale = [];
  for (const k of known) {
    const i = left.findIndex((b) => b.name === k.name && b.line.indexOf(k.has) >= 0);
    if (i < 0) stale.push(k); else left.splice(i, 1);
  }
  return { left, stale };
}

if (process.argv.indexOf('--self-test') >= 0) {
  let failed = 0;
  const grade = (name, text, wantFlag) => {
    const got = findings([{ file: 'fixture', text, line0: 1 }]).length > 0;
    const good = got === wantFlag;
    if (!good) failed++;
    console.log((good ? '  ok   ' : '  FAIL ') + name);
  };
  // The guard as 7828c0b6 wrote it, with the store declared the way the app has always declared it.
  grade('the 7828c0b6 guard on a top-level const is flagged',
    "const PhotoStore={\n  map:{},\n  async del(id){ delete this.map[id]; }\n};\nfunction executeScopedDelete(scope){\n  if(scope.photos){\n    try{ (state.photos||[]).forEach(p=>{ if(window.PhotoStore&&PhotoStore.del) PhotoStore.del(p.photoId); }); }catch(e){}\n  }\n}", true);
  grade('a top-level let and class are flagged too', "let cubbyQueue=[];\nclass Painter{}\nif(window.cubbyQueue&&window.Painter) go();", true);
  grade('a const that is also put on window is not flagged', "const PhotoStore={};\nwindow.PhotoStore=PhotoStore;\nif(window.PhotoStore) go();", false);
  grade('a local const named like a window property is not flagged', "window.LL=window.LL||{};\nfunction f(){\n  const LL=window.LL;\n  return LL&&LL.role;\n}", false);
  grade('a comment that names window.X is not a read of it', "const PhotoStore={};\n// never window.PhotoStore here\n/* nor window.PhotoStore */\nPhotoStore.del(1);", false);
  grade('a URL in a string does not hide a read after it', "const PhotoStore={};\nconst u='https://x.test/'; if(window.PhotoStore) go();", true);
  grade('a comment marker inside a string does not hide a read after it', "const PhotoStore={};\nconst h='<input accept=\"image/*\">';\nif(window.PhotoStore) go();\nconst t='*/';", true);
  grade('nor inside a template', "const PhotoStore={};\nconst h=`<input accept=\"image/*\" data-x=\"${1+2}\">`;\nif(window.PhotoStore) go();\nconst t=`*/`;", true);
  grade('nor inside a regex', "const PhotoStore={};\nconst r=/\\/*x/;\nif(window.PhotoStore) go();\nconst t=2*/a/.source.length;", true);
  grade('a read inside a template\'s ${...} is still a read', "const PhotoStore={};\nconst h=`<b>${window.PhotoStore?1:0}</b>`;", true);
  grade('a message that names window.X is not a read of it', "const PhotoStore={};\ntoast('see window.PhotoStore');\nconst t=`window.PhotoStore`;", false);
  grade('window[\'NAME\']= still makes the property real', "const PhotoStore={};\nwindow['PhotoStore']=PhotoStore;\nif(window.PhotoStore) go();", false);
  grade('a top-level function read through window is not flagged', "function cubbyBootFail(){}\nwindow.cubbyBootFail&&cubbyBootFail();", false);
  const one = { name: 'PhotoStore', line: KNOWN[0].has + 'x' }, say = (name, good) => { if (!good) failed++; console.log((good ? '  ok   ' : '  FAIL ') + name); };
  say('the one known read passes', (() => { const j = judge([one], KNOWN); return !j.left.length && !j.stale.length; })());
  say('a second one like it does not', judge([one, one], KNOWN).left.length === 1);
  say('nor does another read of the same name', judge([one, { name: 'PhotoStore', line: 'if(window.PhotoStore) go();' }], KNOWN).left.length === 1);
  say('a known read that is gone must leave the list', judge([], KNOWN).stale.length === 1);
  console.log(failed ? 'WINDOW-CONST SELF-TEST: FAIL' : 'WINDOW-CONST SELF-TEST: PASS');
  if (failed) process.exit(1);
}

const root = path.resolve(process.argv.slice(2).find((a) => a.indexOf('--') !== 0) || path.join(__dirname, '..'));
const judged = judge(findings(sources(root)), KNOWN), bad = judged.left;
for (const k of judged.stale) console.log('  FAIL the known read of window.' + k.name + ' is no longer there: take it out of KNOWN');
for (const b of bad) console.log('  FAIL ' + b.at + ' reads window.' + b.name + ', a top-level binding (' + b.declared + ') that is never on window: always undefined\n         ' + b.line);
const n = bad.length + judged.stale.length;
console.log(n ? 'WINDOW-CONST: FAIL (' + n + ')' : 'WINDOW-CONST: PASS');
process.exit(n ? 1 : 0);
