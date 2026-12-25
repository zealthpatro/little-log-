/* No function name twice in one scope.
 *
 * JavaScript lets a scope declare the same function name twice and says nothing: the later one wins, and every
 * call meant for the first runs the other. In a scope of several thousand lines nobody sees it by reading, and
 * no syntax check does either. This reads the store, the page, the service worker and the Worker with a real
 * parser and names both lines. The same name in different scopes is fine, and stays green.
 *
 *   node tools/name_twice_check.js [file ...]     (default: the four files below; tools/gates.js: name-twice)
 *   node tools/name_twice_check.js --self-test    stages a double in each of them (name-twice-red)
 *
 * The parser is acorn, the copy inside Node itself (.nvmrc), so nothing is installed for it, here or on CI. If a
 * coming Node keeps it elsewhere this goes red and says so; it never passes without having read the files.
 */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), FILES = ['app/store-firebase.js', 'app/index.html', 'app/sw.js', 'worker.js'];
if (!process.execArgv.includes('--expose-internals')) {
  const r = require('child_process').spawnSync(process.execPath, ['--expose-internals', '--no-warnings', __filename, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(r.status === null ? 1 : r.status);
}
let acorn = null;
try { acorn = require('internal/deps/acorn/acorn/dist/acorn'); } catch (e) { console.log('  FAIL no parser: Node ' + process.version + ' has no acorn where this looks for it (' + e.message.split('\n')[0] + ')'); console.log('NAME-TWICE: FAIL'); process.exit(1); }

/* The JavaScript in a file: [source, how many lines stand above it, is it a module]. */
const scripts = (name, text) => {
  if (!name.endsWith('.html')) return [[text, 0, /^\s*(import|export)\b/m.test(text)]];
  return [...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((m) => { const type = (/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(m[1]) || [, ''])[1]; return !/\bsrc\s*=/i.test(m[1]) && (!type || /^(module|(text|application)\/javascript)$/i.test(type)); })
    .map((m) => [m[2], text.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length - 1, /\btype\s*=\s*["']?module/i.test(m[1])]);
};
/* Every double, as { name, lines: [first, later] }, and how many function declarations were read. */
const read = (name, text) => {
  const doubles = [], page = new Map(); let seen = 0; // page: the scope that all plain scripts of one page share
  for (const [src, above, module] of scripts(name, text)) {
    const scope = (list, names) => {
      for (let x of list) {
        if (x && /^Export/.test(x.type)) x = x.declaration;
        if (!x || x.type !== 'FunctionDeclaration' || !x.id) continue;
        const line = x.loc.start.line + above, first = names.get(x.id.name); seen++;
        if (first) doubles.push({ name: x.id.name, lines: [first, line] }); else names.set(x.id.name, line);
      }
    };
    const walk = (x) => {
      if (!x || typeof x !== 'object') return;
      if (Array.isArray(x)) { x.forEach(walk); return; }
      if (x.type === 'Program') scope(x.body, module ? new Map() : page);
      else if (x.type === 'BlockStatement' || x.type === 'StaticBlock') scope(x.body, new Map());
      else if (x.type === 'SwitchStatement') scope(x.cases.flatMap((c) => c.consequent), new Map());
      for (const k of Object.keys(x)) if (k !== 'loc') walk(x[k]);
    };
    walk(acorn.parse(src, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', locations: true, allowHashBang: true }));
  }
  return { doubles, seen };
};

let bad = 0;
const ok = (n, c, x) => { if (!c) bad++; console.log((c ? '  ok   ' : '  FAIL ') + n + (c || x === undefined ? '' : '  ' + JSON.stringify(x).slice(0, 300))); };
const file = (f) => fs.readFileSync(path.resolve(ROOT, f), 'utf8');
const args = process.argv.slice(2);
if (!args.includes('--self-test')) {
  for (const f of args.length ? args : FILES) {
    let r = null; try { r = read(f, file(f)); } catch (e) { ok(f + ': can be read', false, e.message); continue; }
    ok(`${f}: ${r.seen} functions, no name twice in one scope`, r.seen > 0 && !r.doubles.length, r.doubles.map((d) => `${d.name} at line ${d.lines[0]} and again at ${d.lines[1]}`));
  }
} else {
  // Each real file, with a second function of a name it already has, far below the first. The Worker is a module:
  // there a double in the outermost scope stops it at once, so its silent place is inside a function.
  const before = (s, mark, d) => { const i = s.lastIndexOf(mark); if (i < 0) throw new Error('no ' + mark); return s.slice(0, i) + '\n' + d + s.slice(i); };
  const PLACES = {
    'app/store-firebase.js': [/\n  function (\w+)\(/, (s, d) => before(s, '\n  function ', d)],
    'app/index.html': [/\nfunction (\w+)\(/, (s, d) => before(s, '\nfunction ', d)],
    'app/sw.js': [/\n(?:async )?function (\w+)\(/, (s, d) => s + '\n' + d + '\n'],
    'worker.js': [null, (s, d) => s + '\nfunction outerOfAll() { function twiceHere() {} ' + d + ' }\n'] };
  for (const f of FILES) {
    const s = file(f), [first, put] = PLACES[f], name = first ? first.exec(s)[1] : 'twiceHere';
    const r = read(f, put(s, `function ${name}(p) { return p; }`)), at = r.doubles[0] || { lines: [] };
    ok(`${f}: a second ${name} in the same scope is found, with both lines`, r.doubles.length === 1 && at.name === name && at.lines[0] <= at.lines[1], r.doubles);
    const apart = read(f, put(s, `function innerOne() { function ${name}(p) { return p; } return ${name}; }`));
    ok(`${f}: the same name inside another function is fine`, !apart.doubles.length && apart.seen === r.seen + 1, apart.doubles);
  }
  const page = (a, b, t) => read('x.html', `<script>\nfunction a() {}\n${a}</script>\n<script${t || ''}>\n${b}</script>`);
  ok('two plain scripts of one page share a scope: found, on the right lines', JSON.stringify(page('', 'function a() {}').doubles) === '[{"name":"a","lines":[2,5]}]', page('', 'function a() {}').doubles);
  ok('a module script has its own scope: fine', !page('', 'function a() {}', ' type="module"').doubles.length);
  ok('data in a script tag is not read as code', page('', '{"a": 1}', ' type="application/ld+json"').seen === 1);
  ok('two cases of one switch share a scope: found', read('x.js', 'function o(v) { switch (v) { case 1: function b() {} break; default: function b() {} } }').doubles.length === 1);
  ok('two blocks side by side do not: fine', !read('x.js', 'function o(v) { if (v) { function b() {} } else { function b() {} } }').doubles.length);
  let threw = false; try { read('x.js', 'function ('); } catch (e) { threw = true; } ok('a file that cannot be parsed is an error, never a pass', threw);
}
console.log('NAME-TWICE: ' + (bad ? 'FAIL' : 'PASS')); process.exit(bad ? 1 : 0);
