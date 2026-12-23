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
 * The comment count comes from its own reading of the OUTPUT, never from what the build says it removed.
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

/* Everything that must hold of a built folder. Returns the list of what does not. */
function judge(root, out, r) {
  const bad = [], add = (k, d) => bad.push(k + ': ' + d);
  const listed = new Set(r.files), found = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else found.push(path.relative(out, p)); } })(out);
  for (const f of found) if (!listed.has(f)) add('unlisted', f);
  if (found.length !== listed.size) add('count', found.length + ' files built, ' + listed.size + ' listed');
  for (const p of r.problems) add('refused', p);
  for (const f of found) {
    if (/\.map$|\.md$|\.toml$|\.rules$|\.p8$|\.pem$|^(worker\.js|\.firebaserc|capacitor\.config\.json)$|^(tools|test|workers|docs|design|schema)\//.test(f)) add('internal', f);
    const vendor = /^app\/vendor\//.test(f);
    if (vendor || !/\.(html|css|m?js|json|txt|webmanifest|xml)$/.test(f)) {
      if (vendor && !fs.readFileSync(path.join(root, f)).equals(fs.readFileSync(path.join(out, f)))) add('vendor changed', f);
      continue;
    }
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
      const a = fs.readFileSync(path.join(root, f), 'utf8').split('\n').length, b = text.split('\n').length;
      if (a !== b && !/\.html$/.test(f)) add('lines', f + ' ' + a + ' -> ' + b);
      if (f === 'app/index.html' && a !== b) add('lines', f + ' ' + a + ' -> ' + b);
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
  const den = (flag, more) => 'const FEATURES={den:' + flag + '};\nconst DEN_DAYS=[1,\n2];\nfunction goDen(){ openDenMeals() }\nfunction openDenMeals(){ return DEN_DAYS }\nfunction hidden(){}\nvar b=FEATURES.den?`<b\n onclick="goDen()">`:"";' + (more || '');
  const off = B.holdBack(den('false'), 's'), on = B.holdBack(den('true'), 's');
  ok('a parked feature stays home, line for line, and its neighbours stay', off.held.join() === 'DEN_DAYS,openDenMeals' && !/DEN_DAYS|openDenMeals|onclick/.test(off.code) && /function goDen\(\)\{\}/.test(off.code) && /hidden/.test(off.code) && off.code.split('\n').length === den('false').split('\n').length, off);
  ok('the companion: switched on, it ships whole', on.held.length === 0 && on.code === den('true'), on);
  let threw = ''; try { B.holdBack(den('false', '\nvar h=`<i onclick="openDenMeals()">`;'), 's'); } catch (e) { threw = e.message; }
  ok('a button still pointing at a parked feature stops the build', /still used: openDenMeals/.test(threw), threw);
  const css = B.stripCss('a::before{content:"/* kept */"}/* gone */\nb/* gone */.c{x:url(//h/*k)}\n/* gone */d{}');
  ok('CSS strings and urls survive, comments go, and b.c does not become "b .c"', /\/\* kept \*\//.test(css) && /url\(\/\/h\/\*k\)/.test(css) && /b\/\*\*\/\.c/.test(css) && !/gone/.test(css), css);
  const h = B.stripHtml('<p title="<!-- kept -->">a<!-- gone\n -->b</p> <!-- gone -->\n<textarea><!-- kept --></textarea><script type="application/ld+json">{"u":"https://x"}</script>', 's').code;
  ok('HTML attributes, textareas and JSON survive, comments go, and "ab" gains no space', (h.match(/kept/g) || []).length === 2 && /">ab<\/p>/.test(h) && /https:\/\/x/.test(h) && !/gone/.test(h), h);

  const root = path.join(tmp, 'tree'), out = path.join(tmp, 'planted');
  const env = Object.assign({}, process.env); for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
  const git = (...a) => execFileSync('git', a, { cwd: root, env, stdio: 'pipe' });
  const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); };
  fs.mkdirSync(root); git('init', '-q');
  const base = { 'index.html': '<!doctype html>\n<title>x</title>\n<!-- why -->\n', 'app/index.html': '<!doctype html>\n<script>\nvar a=1; // why\n</script>\n', 'app/a.js': '/* why */\nvar b=2;\n', 'site.css': '/* why */\na{}\n', '.assetsignore': '*.md\n.assetsignore\n', 'NOTES.md': 'x' };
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
async function browserHalf(out, files, held) {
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
    const want = a.fns.filter((f) => !held.includes(f)), lost = want.filter((f) => !b.fns.includes(f)), extra = b.fns.filter((f) => !want.includes(f));
    ok('and it is the same app: same words, same ' + a.rules + ' style rules, and its ' + a.fns.length + ' functions less the ' + (a.fns.length - want.length) + ' parked ones',
      a.up && a.text === b.text && a.rules === b.rules && a.rules > 500 && want.length > 500 && !lost.length && !extra.length, { lost, extra, rules: [a.rules, b.rules], text: [a.text.length, b.text.length] });
  } finally { await browser.close(); await closeServer(srcS); await closeServer(outS); }
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-build-'));
  try {
    const out = path.join(tmp, 'site'), r = B.build(ROOT, out);
    console.log('what ships, built from this tree');
    const bad = judge(ROOT, out, r);
    ok(r.files.length + ' files: no notes, one copyright line each, nothing internal, no map, log, key or AI call', bad.length === 0, bad.slice(0, 6).join(' | '));
    // Its name stays in the list of data a family can delete: some hold Den entries from before it was parked.
    ok('parked features stay home (Den, while FEATURES.den is false)', /const FEATURES = \{ den: true/.test(fs.readFileSync(path.join(ROOT, 'app/index.html'), 'utf8')) || (r.held.length > 30 && !/openDenMeals|What are we eating/.test(fs.readFileSync(path.join(out, 'app/index.html'), 'utf8'))), r.held);
    ok('the build made it smaller', r.after < r.before * 0.97, [r.before, r.after]);
    ok('wrangler.toml builds before it deploys, and deploys the build', deployUsesBuild(fs.readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8')));
    if (ARGS.includes('--self-test')) selfTest(tmp);
    if (ARGS.includes('--browser')) await browserHalf(out, r.files, r.held);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nBUILD-SITE-CHECK: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
