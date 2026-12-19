/* A guard on window.X, where X is a top-level const, let or class of the app, can never be true (Dec 2026).
 *
 * A top-level const, let or class in a classic script is a global binding but NOT a property of window. So
 * `if(window.PhotoStore&&PhotoStore.del)` was false from the day it was written (7828c0b6, 10 Jun 2026) and the
 * "Photos & keepsakes" deletion never deleted a picture file (docs/postmortems/2026-12-19-photo-deletion-kept-every-picture.md).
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

/* Comments are blanked (newlines kept, so line numbers hold): a note that names window.X is not a read of it. */
function code(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).split('\n').map((l) => l.replace(/(^|[\s;{}()])\/\/.*$/, '$1')).join('\n');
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
  grade('a top-level function read through window is not flagged', "function cubbyBootFail(){}\nwindow.cubbyBootFail&&cubbyBootFail();", false);
  console.log(failed ? 'WINDOW-CONST SELF-TEST: FAIL' : 'WINDOW-CONST SELF-TEST: PASS');
  if (failed) process.exit(1);
}

const root = path.resolve(process.argv.slice(2).find((a) => a.indexOf('--') !== 0) || path.join(__dirname, '..'));
const bad = findings(sources(root));
for (const b of bad) console.log('  FAIL ' + b.at + ' reads window.' + b.name + ', a top-level binding (' + b.declared + ') that is never on window: always undefined\n         ' + b.line);
console.log(bad.length ? 'WINDOW-CONST: FAIL (' + bad.length + ')' : 'WINDOW-CONST: PASS');
process.exit(bad.length ? 1 : 0);
