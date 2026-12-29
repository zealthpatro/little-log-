#!/usr/bin/env node
/* Is what we ship free of our notes, and still exactly the site we tested?
 *
 *   node tools/build_site_check.js [--self-test]     build into a temp dir and judge every file (about 10 s)
 *   node tools/build_site_check.js --browser         also: Chrome reads the source page and the built page as
 *                                                    the same document, on every page, and the built app boots
 *
 * Every gate here grades the source tree, and tools/build_site.js ships a processed copy of it. So this holds
 * the gap between the two: comments gone, one copyright line in, nothing internal, no source map, no debug
 * log, no key, no AI provider called from the browser; and code, styles and pages that mean what they meant.
 * Everything here is its own reading of the source tree and the OUTPUT, never what the build says it did: the
 * list of files comes from git, every file the build should leave alone is compared byte for byte, and every
 * script and style token for token.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const acorn = require('./vendor/acorn.js');
const B = require('./build_site.js');
const ROOT = path.join(__dirname, '..');
const ARGS = process.argv.slice(2);
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 400) : '')); } };

/* Private by nature, whoever's it is. The Firebase web key is not one: it names the project to Google, every
   Firebase web app publishes its own, and the Firestore rules are what guard the data. */
const SECRET = /(?<![A-Za-z])sk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}|\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{16,}|pdl_(?:live|sdbx)_[A-Za-z0-9_]{16,}|\bsk_live_[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|"private_key"\s*:/;
const FIREBASE_KEY = 'AIzaSyBj10mZkKlaX4BvYprssPdnUKsIXUCVvZU';
const AI_HOST = /api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|openrouter\.ai|api\.mistral\.ai/;

function scriptsOf(html) {
  const out = [], bare = html.replace(/<(script|style)\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/\1\s*>/gi, (m, tag, attrs, body) => {
    const type = ((/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs) || [])[1] || '').toLowerCase();
    if (tag.toLowerCase() === 'style') out.push({ css: body });
    else if (['', 'text/javascript', 'application/javascript', 'module'].includes(type) && body.trim()) out.push({ js: body, module: type === 'module' });
    return '';
  });
  return { parts: out, bare };
}
function jsComments(code, module) {
  const c = [];
  acorn.parse(code, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', allowHashBang: true, onComment: (b, t) => c.push(t.trim()) });
  return c;
}
const cssComments = (css) => (css.replace(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g, '""').match(/\/\*[\s\S]*?\*\//g) || []).map((s) => s.slice(2, -2).trim()).filter(Boolean);
function leftovers(rel, text) {
  let c;
  if (/\.html$/.test(rel)) {
    const { parts, bare } = scriptsOf(text);
    c = (bare.match(/<!--[\s\S]*?-->/g) || []).map((s) => s.slice(4, -3).trim());
    for (const p of parts) c = c.concat(p.css !== undefined ? cssComments(p.css) : jsComments(p.js, p.module));
  } else c = /\.css$/.test(rel) ? cssComments(text) : jsComments(text, /\.mjs$/.test(rel));
  return { ours: c.filter((s) => s === B.NOTICE).length, other: c.filter((s) => s !== B.NOTICE) };
}

/* Every script in a file as its tokens: read from the source and from the output here, so nothing the build does
   between the two (a cut, a rename, a stand-in) can pass by checking itself. */
function codeOf(rel, text) {
  const toks = (code, module) => { const o = []; for (const k of acorn.tokenizer(code, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', allowHashBang: true })) o.push(k.type.label + ' ' + code.slice(k.start, k.end)); return o; };
  const parts = /\.html$/.test(rel) ? scriptsOf(text).parts.filter((p) => p.js !== undefined) : [{ js: text, module: /\.mjs$/.test(rel) }];
  return parts.map((p) => toks(p.js, p.module));
}
function codeMoved(rel, src, built) {
  const a = codeOf(rel, src), b = codeOf(rel, built);
  if (a.length !== b.length) return a.length + ' scripts -> ' + b.length;
  for (let s = 0; s < a.length; s++) for (let i = 0; i < Math.max(a[s].length, b[s].length); i++) if (a[s][i] !== b[s][i]) return 'script ' + (s + 1) + ' has "' + b[s][i] + '" where the source has "' + a[s][i] + '"';
  return '';
}

/* The same for styles. A comment only separates two tokens; spaces count, except beside { } ; and , where they
   mean nothing and a removed comment may leave its line break. */
function cssTokens(css) {
  const all = (css.match(/\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|url\(\s*(?!["'\s])[^)]*\)|\s+|[\w-]+|[^\s\w-]/gi) || []).filter((k) => !k.startsWith('/*')).map((k) => (/^\s/.test(k) ? ' ' : k));
  const out = [];
  for (const k of all) {
    const last = out[out.length - 1];
    if (k === ' ') { if (last !== undefined && last !== ' ' && !/^[{};,]$/.test(last)) out.push(k); continue; }
    if (/^[{};,]$/.test(k) && last === ' ') out.pop();
    out.push(k);
  }
  if (out[out.length - 1] === ' ') out.pop();
  return out;
}
function stylesMoved(rel, src, built) {
  const of = (t) => (/\.css$/.test(rel) ? [t] : scriptsOf(t).parts.filter((p) => p.css !== undefined).map((p) => p.css)).map(cssTokens);
  const a = of(src), b = of(built);
  if (a.length !== b.length) return a.length + ' styles -> ' + b.length;
  for (let s = 0; s < a.length; s++) for (let i = 0; i < Math.max(a[s].length, b[s].length); i++) if (a[s][i] !== b[s][i]) return 'style ' + (s + 1) + ' has ' + b[s][i] + ' where the source has ' + a[s][i];
  return '';
}
/* What ought to ship, asked of git here and not taken from the build: tracked, less what .assetsignore matches. */
function expected(root) {
  const env = Object.assign({}, process.env); for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
  const ls = (...a) => execFileSync('git', ['ls-files', '-z', ...a], { cwd: root, env, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
  const off = new Set(ls('-c', '-i', '--exclude-from=.assetsignore'));
  return ls('-c').filter((f) => !off.has(f) && fs.existsSync(path.join(root, f)));
}
/* And these by name, so a line in .assetsignore cannot quietly take one off the site. _headers is the caching
   and security policy: without it the site still opens, which is why nothing else would notice. */
const MUST = ['_headers', 'robots.txt', 'sitemap.xml', '404.html', 'index.html', 'app/index.html', 'app/sw.js', 'app/manifest.webmanifest'];

/* Everything that must hold of a built folder. Returns the list of what does not. */
function judge(root, out, r) {
  const bad = [], add = (k, d) => bad.push(k + ': ' + d);
  if (r.problems.length) { if (fs.existsSync(out) || fs.existsSync(out + '.new')) add('left behind', 'a refused build left a folder'); return bad.concat(r.problems.map((p) => 'refused: ' + p)); }
  const listed = new Set(expected(root)), found = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else found.push(path.relative(out, p)); } })(out);
  for (const f of found) if (!listed.has(f)) add('unlisted', f);
  for (const f of listed) if (!found.includes(f)) add('missing', f);
  for (const f of MUST) if (!found.includes(f)) add('must ship', f);
  for (const f of found) {
    if (/\.map$|\.md$|\.toml$|\.rules$|\.p8$|\.pem$|^(worker\.js|\.firebaserc|capacitor\.config\.json)$|^(tools|test|workers|docs|design|schema)\//.test(f)) add('internal', f);
    if (!listed.has(f)) continue;   // named above; it has no source to be compared with
    const theirs = /^app\/(vendor|fonts)\//.test(f);
    if ((theirs || !/\.(html|css|m?js)$/.test(f)) && !fs.readFileSync(path.join(root, f)).equals(fs.readFileSync(path.join(out, f)))) add('bytes', f);
    if (theirs || !/\.(html|css|m?js|json|txt|webmanifest|xml)$/.test(f)) continue;
    const text = fs.readFileSync(path.join(out, f), 'utf8');
    if (SECRET.test(text)) add('secret', f);
    if (text.split(FIREBASE_KEY).join('').match(/AIza[0-9A-Za-z_-]{30,}/)) add('secret', f + ' has another Google key');
    if (AI_HOST.test(text)) add('ai in the browser', f);
    if (/\.(html|css|m?js)$/.test(f)) {
      const l = leftovers(f, text);
      if (l.other.length) add('comment', f + ': ' + l.other[0].slice(0, 80));
      if (l.ours !== 1) add('notice', f + ' carries it ' + l.ours + ' times');
      if (/\n?\/\/[#@] *sourceMappingURL/.test(text)) add('source map', f);
      /* Same line count, so an error's line number is the source's. HTML may lose a break inside a word. */
      const src = fs.readFileSync(path.join(root, f), 'utf8'), a = src.split('\n').length, b = text.split('\n').length;
      if (a !== b && !/\.html$/.test(f)) add('lines', f + ' ' + a + ' -> ' + b);
      if (f === 'app/index.html' && a !== b) add('lines', f + ' ' + a + ' -> ' + b);
      if (!/\.css$/.test(f)) { const m = codeMoved(f, src, text); if (m) add('code', f + ': ' + m); }
      if (!/\.m?js$/.test(f)) { const m = stylesMoved(f, src, text); if (m) add('style', f + ': ' + m); }
    }
  }
  return bad;
}
function deployUsesBuild(toml) {
  const t = toml.replace(/^\s*#.*$/gm, '');
  return /\[build\]\s*\ncommand\s*=\s*"node tools\/build_site\.js"/.test(t) && /\[assets\]\s*\ndirectory\s*=\s*"\.\/\.site-build"/.test(t);
}

function selfTest(tmp) {
  console.log('\nself-test: what the build must keep, and what must go red');
  const js = "var a='// not a comment', b=\"/* nor this */\", c=/\\/\\*x\\/\\//g; // gone\nvar d=`${a /* gone */} // kept <!-- kept -->`;/* two\nlines */\nfunction f(){ return/* gone */a }\nx/**/=1";
  const s = B.stripJs(js, 'sample', false);
  ok('strings, regexes and templates keep their slashes; every comment goes', /\/\/ not a comment/.test(s.code) && /nor this/.test(s.code) && /\/\/ kept <!-- kept -->/.test(s.code) && !/gone|two|lines/.test(s.code), s.code);
  ok('and no line moves, and return/**/a does not become returna', s.code.split('\n').length === js.split('\n').length && /return a/.test(s.code), s.code);
  ok('a line break inside a comment still ends a statement', B.stripJs('var a=1/*\n*/var b=2', 's', false).code === 'var a=1\nvar b=2');
  const css = B.stripCss('a::before{content:"/* kept */"}/* gone */\nb/* gone */.c{x:url(//h/*k)}\n/* gone */d{}');
  ok('CSS strings and urls survive, comments go, and b.c does not become "b .c"', /\/\* kept \*\//.test(css) && /url\(\/\/h\/\*k\)/.test(css) && /b\/\*\*\/\.c/.test(css) && !/gone/.test(css), css);
  const h = B.stripHtml('<p title="<!-- kept -->">a<!-- gone\n -->b</p> <!-- gone -->\n<textarea><!-- kept --></textarea><script type="application/ld+json">{"u":"https://x"}</script>', 's').code;
  ok('HTML attributes, textareas and JSON survive, comments go, and "ab" gains no space', (h.match(/kept/g) || []).length === 2 && /">ab<\/p>/.test(h) && /https:\/\/x/.test(h) && !/gone/.test(h), h);

  const root = path.join(tmp, 'tree'), out = path.join(tmp, 'planted');
  const env = Object.assign({}, process.env); for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
  const git = (...a) => execFileSync('git', a, { cwd: root, env, stdio: 'pipe' });
  const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); };
  fs.mkdirSync(root); git('init', '-q');
  const base = { 'index.html': '<!doctype html>\n<title>x</title>\n<!-- why -->\n', 'app/index.html': '<!doctype html>\n<script>\nvar a=1; // why\n</script>\n', 'app/a.js': '/* why */\nvar b=2;\n', 'site.css': "/* why */\na{font-family:'Fraunces',serif}\nb /* why */ c,/* why\n*/d{}\n", '_headers': '/*\n  X: y\n', 'robots.txt': 'User-agent: *\n', 'sitemap.xml': '<urlset/>', '404.html': '<!doctype html>\n<style>\n/* why */ p{content:"x"}\n</style>\n', 'app/sw.js': '1;\n', 'app/manifest.webmanifest': '{}', 'app/fonts/f.woff2': 'wOF2 bytes', 'app/fonts/fonts.css': '/* theirs */\n', 'icons/i.png': 'png bytes', '.assetsignore': '*.md\n.assetsignore\n', 'NOTES.md': 'x' };
  const run = (extra, after) => {
    fs.readdirSync(root).filter((f) => f !== '.git').forEach((f) => fs.rmSync(path.join(root, f), { recursive: true }));
    for (const [f, t] of Object.entries(Object.assign({}, base, extra))) put(f, t);
    git('add', '-A', '-f');
    put('app/untracked-key.json', '{"private_key":"x"}');
    let r; try { r = B.build(root, out); } catch (e) { return ['threw: ' + e.message]; }
    if (after) after(out);
    return judge(root, out, r);
  };
  const clean = run({});
  ok('control: a clean tree passes, and an untracked key beside it never ships', clean.length === 0 && !fs.existsSync(path.join(out, 'app/untracked-key.json')) && !fs.existsSync(path.join(out, 'NOTES.md')), clean);
  const red = (name, want, extra, after) => { const b = run(extra, after); ok(name + ' goes RED', b.some((x) => x.startsWith(want)), b); };
  red('a comment left in a script', 'comment', {}, (o) => fs.appendFileSync(path.join(o, 'app/a.js'), '// left'));
  red('a comment left in an inline script', 'comment', {}, (o) => fs.writeFileSync(path.join(o, 'app/index.html'), '<!doctype html><!-- ' + B.NOTICE + ' -->\n<script>\nvar a=1; // left\n</script>\n'));
  red('a comment left in a page', 'comment', {}, (o) => fs.appendFileSync(path.join(o, 'index.html'), '<!-- left -->'));
  red('a comment left in a stylesheet', 'comment', {}, (o) => fs.appendFileSync(path.join(o, 'site.css'), '/* left */'));
  red('a missing copyright line', 'notice', {}, (o) => fs.writeFileSync(path.join(o, 'app/a.js'), '\nvar b=2;\n'));
  red('one word of a script changed', 'code', {}, (o) => fs.writeFileSync(path.join(o, 'app/a.js'), '/* ' + B.NOTICE + ' */ \nvar b=3;\n'));
  red('a piece cut from an inline script', 'code', { 'app/index.html': '<!doctype html>\n<script>\nvar a=1; function f(){}\n</script>\n' }, (o) => { const p = path.join(o, 'app/index.html'); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('function f(){}', '')); });
  const edit = (f, a, b) => (o) => { const p = path.join(o, f), t = fs.readFileSync(p, 'utf8'); if (!t.includes(a)) throw new Error('nothing to stage in ' + f); fs.writeFileSync(p, t.replace(a, b)); };
  red('a font name changed in a stylesheet', 'style', {}, edit('site.css', "'Fraunces'", "'zz'"));
  red('a space lost between two selectors', 'style', { 'site.css': 'b c{}\n' }, edit('site.css', 'b c', 'bc'));
  red('a string changed in an inline style', 'style', {}, edit('404.html', '"x"', '"y"'));
  for (const f of ['_headers', 'robots.txt', 'icons/i.png']) red(f + ' dropped by the build', 'missing', {}, (o) => fs.rmSync(path.join(o, f)));
  for (const f of ['icons/i.png', 'app/fonts/f.woff2', 'app/fonts/fonts.css', 'app/manifest.webmanifest', '_headers']) red(f + ' emptied by the build', 'bytes', {}, (o) => fs.writeFileSync(path.join(o, f), ''));
  red('_headers named in .assetsignore', 'must ship', { '.assetsignore': base['.assetsignore'] + '_headers\n' });
  { const b = run({ 'app/a.js': 'console.log(1)' }); ok('a refused build leaves no folder behind', b.length > 0 && !b.some((x) => x.startsWith('left behind')) && !fs.existsSync(out), b); }
  red('a console.log', 'refused', { 'app/a.js': 'console.log(1)' });
  red("a console['debug'] in an inline script", 'refused', { 'app/index.html': "<script>console['debug'](1)</script>" });
  red('a debugger statement', 'refused', { 'app/a.js': 'debugger' });
  red('a source map', 'refused', { 'app/a.js.map': '{}' });
  red('a script that does not parse', 'threw', { 'app/a.js': 'var = 1' });
  red('a private key', 'secret', { 'app/a.js': 'var k="sk-ant-' + 'a'.repeat(30) + '"' });
  red('a second Google key', 'secret', { 'app/a.js': 'var k="AIza' + 'b'.repeat(35) + '"' });
  red('an AI provider called from the browser', 'ai in', { 'app/a.js': 'fetch("https://api.openai.com/v1/x")' });
  red('an internal file', 'internal', { 'capacitor.config.json': '{}' });
  red('a file nobody listed', 'unlisted', {}, (o) => fs.writeFileSync(path.join(o, 'x.txt'), 'x'));
  const toml = fs.readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8');
  ok('a deploy pointed back at the repo folder goes RED', !deployUsesBuild(toml.replace('./.site-build', './')));
  ok('a deploy with the build line commented out goes RED', !deployUsesBuild(toml.replace('command = "node tools/build_site.js"', '# command = "node tools/build_site.js"')));
}

/* ---------- the browser half ---------- */
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };
const serve = (dir) => new Promise((res) => {
  const s = http.createServer((q, a) => {
    let f = path.join(dir, decodeURIComponent(q.url.split('?')[0]));
    try { if (fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); } catch (e) {}
    fs.readFile(f, (e, d) => { a.writeHead(e ? 404 : 200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); a.end(e ? '404' : d); });
  }).listen(0, '127.0.0.1', () => res(s));
});
async function browserHalf(out, files) {
  console.log('\nin Chrome');
  const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
  const dl = require('./gate_downloads'), { closeServer } = require('./close_server');
  const srcS = await serve(ROOT), outS = await serve(out);
  const S = 'http://127.0.0.1:' + srcS.address().port, O = 'http://127.0.0.1:' + outS.address().port;
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--no-sandbox', '--disable-features=Prerender2,SpeculationRulesPrefetchProxy'], downloadBehavior: dl.downloadBehavior() });
  try {
    const page = await browser.newPage();
    /* The document Chrome builds from each, scripts and styles set aside (their tokens are compared elsewhere)
       and runs of whitespace taken as one, which is how a page shows them. */
    const shape = (html) => {
      const d = new DOMParser().parseFromString(html, 'text/html');
      d.querySelectorAll('script:not([type="application/ld+json"]),style').forEach((e) => { e.textContent = ''; });
      const w = d.createTreeWalker(d, 128), c = []; while (w.nextNode()) c.push(w.currentNode);
      c.forEach((n) => n.remove()); d.normalize();
      return d.documentElement.outerHTML.replace(/\s+/g, ' ');
    };
    const differ = await page.evaluate(`(${async function (pairs) {
      const out = [];
      for (const [f, a, b] of pairs) { const x = shape(a), y = shape(b); if (x !== y) { let i = 0; while (x[i] === y[i]) i++; out.push(f + ' at ' + x.slice(Math.max(0, i - 30), i + 40)); } }
      return { out, planted: shape('<p>a b</p>') !== shape('<p>ab</p>') };
    }.toString().replace(/^async function/, 'async function').replace('{', '{ const shape = ' + shape.toString() + ';')})(${JSON.stringify(files.filter((f) => /\.html$/.test(f)).map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8'), fs.readFileSync(path.join(out, f), 'utf8')])).replace(/<\//g, '<\\/')})`);
    ok('every page is the same document, built or not', differ.out.length === 0, differ.out);
    ok('the companion: the same matcher sees one missing space', differ.planted === true);

    const boot = async (base) => {
      const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const p = await ctx.newPage(), errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.setRequestInterception(true);
      p.on('request', (q) => (q.url().startsWith(base) || q.url().startsWith('data:') || q.url().startsWith('blob:') ? q.continue() : q.abort()));
      await p.goto(base + '/app/', { waitUntil: 'load' });
      const up = await p.waitForFunction(() => document.body.innerText.trim().length > 200, { timeout: 15000 }).then(() => true, () => false);
      const got = await p.evaluate(() => ({ text: document.body.innerText.replace(/\s+/g, ' ').trim(), fns: Object.keys(window).filter((k) => typeof window[k] === 'function'),
        rules: [...document.styleSheets].reduce((n, s) => { try { return n + s.cssRules.length; } catch (e) { return n; } }, 0) }));
      await ctx.close();
      return Object.assign(got, { up, errors });
    };
    const [a, b] = await Promise.all([boot(S), boot(O)]);
    ok('the built app opens, with no script error', b.up && b.errors.length === 0, b.errors.concat(b.up ? [] : ['never drew']));
    const lost = a.fns.filter((f) => !b.fns.includes(f)), extra = b.fns.filter((f) => !a.fns.includes(f));
    ok('and it is the same app: same words, same ' + a.rules + ' style rules, same ' + a.fns.length + ' functions',
      a.up && a.text === b.text && a.rules === b.rules && a.rules > 500 && a.fns.length > 500 && !lost.length && !extra.length, { lost, extra, rules: [a.rules, b.rules], text: [a.text.length, b.text.length] });
  } finally { await browser.close(); await closeServer(srcS); await closeServer(outS); }
}

/* One owner, one name: every copyright line we write by hand names B.OWNER, or the answer to "who says I may not
   copy this?" depends on the page. */
function ownerProblems(read) {
  return [['LICENSE.md', 2], ['terms/index.html', 1]].filter(([f, n]) => {
    const lines = read(f).split('\n').filter((l) => /(?:©|&copy;) \d{4} |permission from /.test(l));
    return lines.length !== n || lines.some((l) => !l.includes(B.OWNER));
  }).map(([f]) => f + ' does not name ' + B.OWNER + ' on each copyright line');
}

/* The opening screen: <link rel="expect" blocking="render"> in <head> holds the first paint until the element it
   names has been read. Lose either half, or let the two names drift, and a family sees an unfinished page first. The
   name is read from the link, so a new one needs no edit here. Comments are taken out before looking. */
function holdProblems(html) {
  const de = html.replace(/<!--[\s\S]*?-->/g, ''), end = de.indexOf('</head>'), links = de.match(/<link\b[^>]*\brel="?expect\b[^>]*>/g) || [];
  if (links.length !== 1) return ['app/ has ' + links.length + ' first-paint holds, not one'];
  const id = (links[0].match(/\bhref="?#([\w-]+)/) || [])[1], out = [];
  if (end < 0 || de.indexOf(links[0]) > end) out.push('the hold is not in <head>');
  if (!/\bblocking="?render\b/.test(links[0])) out.push('the hold does not block the first paint');
  const n = de.slice(end).split(/(?=<)/).filter((t) => id && new RegExp('^<[a-z][^>]*\\sid="?' + id + '["\\s>]').test(t)).length;
  if (n !== 1) out.push('#' + id + ', which the hold names, is in the page ' + n + ' times, not once');
  return out;
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-build-'));
  try {
    const out = path.join(tmp, 'site'), r = B.build(ROOT, out);
    console.log('what ships, built from this tree');
    const bad = judge(ROOT, out, r);
    ok(r.files.length + ' files: all git says should ship, scripts and styles token for token, the rest byte for byte, no notes, one copyright line each, nothing internal, no map, log, key or AI call', bad.length === 0, bad.slice(0, 6).join(' | '));
    ok('the build made it smaller', r.after < r.before * 0.97, [r.before, r.after]);
    ok('wrangler.toml builds before it deploys, and deploys the build', deployUsesBuild(fs.readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8')));
    const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8'), owner = ownerProblems(read);
    ok('LICENSE.md and the terms name the owner the build names', owner.length === 0, owner);
    const appHtml = fs.readFileSync(path.join(out, 'app/index.html'), 'utf8'), held = holdProblems(appHtml);
    ok('the built app still holds its first paint, for an element that is there', held.length === 0, held);
    if (ARGS.includes('--self-test')) {
      selfTest(tmp);
      const link = (appHtml.match(/<link\b[^>]*rel="?expect\b[^>]*>/) || [''])[0], id = (link.match(/#([\w-]+)/) || [])[1];
      for (const [name, from, to] of [['the hold is gone', link, ''], ['the hold is only a comment', link, '<!--' + link + '-->'],
        ['the hold lets the page paint', ' blocking="render"', ''], ['the element it names is gone', 'id="' + id + '"', 'id="else"'],
        ['the hold names something else', 'href="#' + id + '"', 'href="#else"']]) {
        const broken = appHtml.replace(from, () => to); ok('RED: ' + name, broken !== appHtml && holdProblems(broken).length > 0);
      }
      const other = appHtml.replace('href="#' + id + '"', 'href="#other-' + id + '"').replace('</body>', '<div id="other-' + id + '"></div></body>');
      ok('and a hold on another element that is there passes', other !== appHtml && !holdProblems(other).length, holdProblems(other));
      for (const f of ['LICENSE.md', 'terms/index.html']) {
        ok('RED: another owner in ' + f, ownerProblems((x) => (x === f ? read(x).replaceAll(B.OWNER, 'Somebody Else') : read(x))).length === 1);
        ok('RED: no copyright line in ' + f, ownerProblems((x) => (x === f ? '' : read(x))).length === 1);
      }
    }
    if (ARGS.includes('--browser')) await browserHalf(out, r.files);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nBUILD-SITE-CHECK: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
