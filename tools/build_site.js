#!/usr/bin/env node
/* What production serves, built from this repo: the same pages and code, without our notes in them.
 *
 *   node tools/build_site.js                 build .site-build/ (wrangler runs this before every deploy)
 *   node tools/build_site.js --out=<dir>     build somewhere else
 *
 * WHY. Until Dec 2026 the deploy was the repository folder itself, so every comment in app/index.html
 * reached every visitor: incident history, security reasoning, plans. A person or an AI agent copying Cubby
 * got the explanation along with the code. Comments are for us; this takes them out on the way to the site.
 *
 * WHAT IT DOES, AND NOTHING ELSE
 *   - Copies every TRACKED file that .assetsignore does not exclude. .assetsignore stays the one list of
 *     what is internal. An untracked file (a key, a scratch page) can no longer ship, not even from a
 *     manual `npx wrangler deploy`.
 *   - Takes comments out of our own HTML, CSS and JavaScript, and adds one copyright line.
 *   - Renames nothing and moves no code. 700-odd inline handlers call functions by name, and offline use
 *     depends on this exact code. Line breaks inside a removed comment stay, so a line number in an error
 *     report is still the line in the source, and no source map is needed.
 *   - Leaves out features that are written but switched off (PARKED below).
 *   - app/vendor/ is other people's code under their licences: copied byte for byte.
 *
 * WHAT IT REFUSES. The build fails, and so does the deploy, on a source map, on a console.log/debug/info or a
 * `debugger` in our shipped code, on a script that does not parse, or if one token of a script changed.
 *
 * This makes copying slower, never impossible: a browser has to receive code to run it.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const acorn = require('./vendor/acorn.js');

const ROOT = path.join(__dirname, '..');
const OUT = '.site-build';
const NOTICE = '© 2026 RAS Inc. (Cubby). All rights reserved. Copying, scraping or republishing is not allowed: https://little-cubby.com/terms/';
const VENDOR = /^app\/vendor\//;
const JS_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module']);

const newlines = (s) => (s.match(/\n/g) || []).join('');

/* ---------- JavaScript ---------- */
function parse(code, module, extra) {
  return acorn.parse(code, Object.assign({
    ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', allowHashBang: true, locations: true,
  }, extra));
}
function tokensOf(code, module) {
  const out = [];
  parse(code, module, { onToken: (t) => {
    const v = t.value && t.value.pattern !== undefined ? t.value.pattern + '/' + t.value.flags : t.value;
    out.push(t.type.label + '\u0000' + String(v) + '\u0000' + t.loc.start.line);
  } });
  return out;
}
/* A real parser finds the comments, so a `//` inside a string, a regex or a template is never one. */
function stripJs(code, where, module) {
  const comments = [], problems = [];
  let ast;
  try { ast = parse(code, module, { onComment: (block, text, start, end) => comments.push([start, end]) }); }
  catch (e) { throw new Error(where + ' does not parse: ' + e.message); }
  walk(ast, (n) => {
    if (n.type === 'DebuggerStatement') problems.push(where + ':' + n.loc.start.line + ' debugger');
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.object.name === 'console'
      && ['log', 'debug', 'info'].includes(n.callee.property.name || n.callee.property.value)) {
      problems.push(where + ':' + n.loc.start.line + ' console.' + (n.callee.property.name || n.callee.property.value));
    }
  });
  let out = '', at = 0;
  for (const [start, end] of comments) {
    let head = code.slice(at, start);
    const nl = newlines(code.slice(start, end));
    const endsLine = nl || end >= code.length || code[end] === '\n' || code[end] === '\r';
    if (endsLine) head = head.replace(/[ \t]+$/, '');
    out += head + (nl || (endsLine ? '' : ' '));
    at = end;
  }
  out += code.slice(at);
  const a = tokensOf(code, module), b = tokensOf(out, module);
  if (a.length !== b.length || a.some((t, i) => t !== b[i])) throw new Error(where + ': taking the comments out changed the code');
  return { code: out, problems };
}
function walk(node, fn) {
  const stack = [node];
  while (stack.length) {
    const n = stack.pop();
    if (!n || typeof n !== 'object') continue;
    if (Array.isArray(n)) { for (const x of n) stack.push(x); continue; }
    if (typeof n.type === 'string') fn(n);
    for (const k in n) if (k !== 'loc' && k !== 'value' && k !== 'regex') stack.push(n[k]);
    if (n.value && typeof n.value === 'object' && typeof n.value.type === 'string') stack.push(n.value);
  }
}

/* ---------- parked features ----------
   Den (chores, meals, staff, expenses) is written and switched off: FEATURES.den is false in app/index.html.
   While it is, its code stays home. Flip the flag to true and it ships again, with no change here.
   The two names the running app can still reach become empty stand-ins; anything else that still points at a
   removed name fails the build, so this can never leave a button that throws. */
const PARKED = [{ flag: 'den', name: /^(?:[a-z]+Den(?:[A-Z]\w*)?|den[A-Z]\w*|DEN_\w+)$/, stubs: { goDen: 'function goDen(){}', renderDenHub: "function renderDenHub(){return ''}" } }];
function holdBack(code, where) {
  if (!/\bFEATURES\s*=/.test(code)) return { code, held: [] };
  const ast = parse(code, false), cuts = [], held = [];
  let flags = null;
  for (const n of ast.body) if (n.type === 'VariableDeclaration') for (const d of n.declarations) {
    if (d.id.name === 'FEATURES' && d.init && d.init.type === 'ObjectExpression') flags = Object.fromEntries(d.init.properties.map((p) => [p.key.name, p.value.value]));
  }
  if (!flags) throw new Error(where + ': FEATURES is no longer a plain list of switches, so the build cannot tell what is parked');
  for (const P of PARKED) {
    if (flags[P.flag] !== false) continue;
    for (const n of ast.body) {
      const names = n.type === 'FunctionDeclaration' ? [n.id.name] : n.type === 'VariableDeclaration' ? n.declarations.map((d) => d.id.name) : [];
      if (!names.length || !names.every((x) => P.name.test(x || ''))) continue;
      const stub = P.stubs[names[0]] || '';
      cuts.push([n.start, n.end, stub]);
      if (!stub) held.push(...names);
    }
    walk(ast, (n) => {
      if (n.type === 'ConditionalExpression' && n.test.type === 'MemberExpression' && n.test.object.name === 'FEATURES' && n.test.property.name === P.flag) {
        cuts.push([n.start, n.end, code.slice(n.alternate.start, n.alternate.end)]);
      }
    });
  }
  let out = '', at = 0;
  for (const [s, e, put] of cuts.sort((a, b) => a[0] - b[0])) {
    if (s < at) continue;                                   // inside a piece already cut
    out += code.slice(at, s) + put + newlines(code.slice(s, e)).slice((put.match(/\n/g) || []).length);
    at = e;
  }
  out += code.slice(at);
  const bare = stripJs(out, where, false).code;             // a comment may name one; code and handlers may not
  const still = held.filter((h) => new RegExp('(?<![\\w$])' + h.replace(/\$/g, '\\$') + '(?![\\w$])').test(bare));
  if (still.length) throw new Error(where + ': parked, but still used: ' + still.join(', '));
  return { code: out, held };
}

/* ---------- CSS ---------- */
function stripCss(css) {
  return css.replace(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|url\(\s*(?!["'\s])[^)]*\)|\/\*[\s\S]*?\*\//g, (m, at) => {
    if (!m.startsWith('/*')) return m;
    /* `a` and `b` in a, comment, b are two tokens. An empty comment keeps them two without adding a space,
       which in a selector would mean "inside". */
    const before = css[at - 1], after = css[at + m.length];
    if (before && after && /\S/.test(before) && /\S/.test(after) && !/[{};,]/.test(before) && !/[{};,]/.test(after)) return '/**/';
    return newlines(m);
  });
}

/* ---------- HTML ---------- */
const TAG = /<!--[\s\S]*?-->|<([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
function stripHtml(html, where) {
  const problems = [], held = [];
  let out = '', at = 0, m;
  TAG.lastIndex = 0;
  while ((m = TAG.exec(html))) {
    out += html.slice(at, m.index);
    at = TAG.lastIndex;
    if (m[0].startsWith('<!--')) {
      /* A line break where there was no space at all would show as a space, so it stays out there. */
      const before = out[out.length - 1], after = html[at];
      if (/\s/.test(before || ' ') || /\s/.test(after || ' ')) out += newlines(m[0]);
      continue;
    }
    out += m[0];
    const tag = m[1].toLowerCase();
    if (!['script', 'style', 'textarea', 'title', 'pre'].includes(tag)) continue;
    const close = new RegExp('</' + tag + '\\s*>', 'gi');
    close.lastIndex = at;
    const c = close.exec(html);
    if (!c) throw new Error(where + ': <' + tag + '> is never closed');
    const body = html.slice(at, c.index);
    const type = ((/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(m[2]) || [])[1] || '').toLowerCase();
    if (tag === 'script' && JS_TYPES.has(type) && body.trim()) {
      const line = html.slice(0, at).split('\n').length;
      const at2 = where + ' (script at line ' + line + ')';
      const h = type === 'module' ? { code: body, held: [] } : holdBack(body, at2);
      held.push(...h.held);
      const r = stripJs(h.code, at2, type === 'module');
      problems.push(...r.problems);
      out += r.code;
    } else out += tag === 'style' ? stripCss(body) : body;
    out += c[0];
    at = TAG.lastIndex = close.lastIndex;
  }
  return { code: out + html.slice(at), problems, held };
}

/* ---------- one file ---------- */
function transform(rel, text) {
  if (VENDOR.test(rel)) return null;
  if (/\.html$/.test(rel)) {
    const r = stripHtml(text, rel);
    /* After the doctype and on its line: nothing may come before it, and no line may move. */
    r.code = r.code.replace(/^(\s*<!doctype[^>]*>)/i, (d) => d + '<!-- ' + NOTICE + ' -->');
    return r;
  }
  if (/\.m?js$/.test(rel)) {
    const r = stripJs(text, rel, /\.mjs$/.test(rel));
    r.code = '/* ' + NOTICE + ' */ ' + r.code;
    return r;
  }
  if (/\.css$/.test(rel)) return { code: '/* ' + NOTICE + ' */ ' + stripCss(text), problems: [] };
  return null;
}

/* What ships: tracked, and not excluded. Asked of git, whose ignore rules .assetsignore is written in. */
function servedFiles(root) {
  const env = Object.assign({}, process.env);
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];   // a hook's GIT_DIR names another tree
  const git = (args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
  const held = new Set(git(['ls-files', '-z', '-c', '-i', '--exclude-from=.assetsignore']));
  return git(['ls-files', '-z', '-c']).filter((f) => !held.has(f) && fs.existsSync(path.join(root, f)));
}

function build(root, out) {
  const files = servedFiles(root), problems = [], held = [];
  if (!files.includes('index.html') || !files.includes('app/index.html')) throw new Error('index.html or app/index.html is not in the list of served files');
  fs.rmSync(out, { recursive: true, force: true });
  const made = new Set();
  let before = 0, after = 0;
  for (const rel of files) {
    if (/\.map$/.test(rel)) problems.push(rel + ' is a source map');
    const from = path.join(root, rel), to = path.join(out, rel), dir = path.dirname(to);
    if (!made.has(dir)) { fs.mkdirSync(dir, { recursive: true }); made.add(dir); }
    const r = /\.(html|css|m?js)$/.test(rel) && !VENDOR.test(rel) ? transform(rel, fs.readFileSync(from, 'utf8')) : null;
    if (!r) { fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE); continue; }
    problems.push(...r.problems);
    held.push(...(r.held || []));
    fs.writeFileSync(to, r.code);
    before += fs.statSync(from).size; after += fs.statSync(to).size;
  }
  return { files, problems, held, before, after };
}

module.exports = { build, holdBack, servedFiles, transform, stripJs, stripCss, stripHtml, tokensOf, NOTICE, OUT };

if (require.main === module) {
  const arg = (process.argv.find((a) => a.startsWith('--out=')) || '').slice(6);
  const out = path.resolve(ROOT, arg || OUT);
  /* The folder is emptied first, so it may only ever be one this tool made. */
  if (path.relative(ROOT, out) === '' || (fs.existsSync(out) && fs.readdirSync(out).length && !fs.existsSync(path.join(out, 'app/index.html')))
    || fs.existsSync(path.join(out, '.git'))) {
    console.error('BUILD-SITE: ' + out + ' is not a build folder; refusing to empty it.');
    process.exit(1);
  }
  const t = Date.now();
  try {
    const r = build(ROOT, out);
    if (r.problems.length) {
      console.error('BUILD-SITE: FAIL, this may not ship:\n  ' + r.problems.join('\n  '));
      process.exit(1);
    }
    const kb = (n) => Math.round(n / 1024) + ' KB';
    console.log('BUILD-SITE: ' + r.files.length + ' files in ' + path.relative(ROOT, out) + '/, our HTML, CSS and JS '
      + kb(r.before) + ' -> ' + kb(r.after) + ', ' + (Date.now() - t) + ' ms');
  } catch (e) { console.error('BUILD-SITE: FAIL ' + e.message); process.exit(1); }
}
