#!/usr/bin/env node
/* Campaign tags: every marketing page captures an outside tag, and no internal link relabels it.
 *
 *   node tools/acq_check.js              judge this checkout
 *   node tools/acq_check.js --self-test  also break copies of the tree, each of which must be caught
 *   node tools/acq_check.js --fix        add the capture tag where it is missing and turn internal utm_*
 *                                        links into cta= (run it after adding or generating pages)
 *
 * WHY. On 27 Nov 2026 only 3 of 691 shipped pages kept an inbound campaign tag, and 1,337 internal
 * links carried utm_* of their own. A creator or paid link to an article was recorded as
 * article/organic by the page's own button.
 *
 * THE CONTRACT (the browser half is tools/acq_journey_check.js)
 *   utm_source, utm_medium, utm_campaign, utm_content   say where someone came from OUTSIDE the site.
 *   cta=<place>.<name>                                  says which of OUR OWN links they used. It is
 *                                                       recorded only when nothing else is, and any
 *                                                       later outside tag replaces it.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SCRIPT = 'acq.js';
const APP = 'app/index.html';
const TAG = '<script src="/acq.js"></script>';
const CTA = /^[a-z0-9-]{1,32}\.[a-z0-9-]{1,64}$/;

/* Shipped HTML that is not a landing page a campaign could point at. Each needs a reason, and an entry
   for a file that is gone is itself a failure. */
const EXEMPT = {
  'cap-web/index.html': 'the native wrapper\'s fallback shim: it redirects to the app and is never linked',
  'cap-web/error.html': 'the native wrapper\'s load-failure page: bundled at capacitor://localhost, shown only when the site '
    + 'cannot load, never linked, and /acq.js is not in the bundle (tools/cap_ios_build.sh copies three files)',
  'mockups/video-loader.html': 'an internal design mock with no links',
  'offline.html': 'shown by sw.js only when the network is gone, so it is self-contained by design',
};
/* Templates that write pages or app links. They are not shipped, so the page walk cannot see them.
   true: it writes whole pages, so its template must carry the capture tag too. */
const WRITES_PAGES = { 'tools/gen_category_hub.py': true, 'tools/gen_vax_country.py': true, 'tools/seo_upgrade.py': false };
const GENERATORS = Object.keys(WRITES_PAGES);

const SCANNED = /\.(html|js|mjs|json|webmanifest|xml|txt)$/;

/* ---- reading the tree ---------------------------------------------------------------------------- */

/* Inside a hook git exports GIT_DIR, which from a linked worktree names the SHARED repo. */
function gitFiles(args) {
  const env = {};
  for (const k of Object.keys(process.env)) if (!/^GIT_/.test(k)) env[k] = process.env[k];
  const r = spawnSync('git', ['-C', ROOT, 'ls-files', '-z'].concat(args), { env, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('git ls-files failed: ' + r.stderr);
  return r.stdout.toString().split('\0').filter(Boolean);
}

/* What production serves: every file git would keep, less what .assetsignore (gitignore rules, the
   same ones wrangler applies) holds back. app/vendor is the Firebase SDK, not our links. */
function loadTree() {
  const all = gitFiles(['-c', '-o', '--exclude-standard']);
  const held = new Set(gitFiles(['-c', '-o', '-i', '--exclude-from=.assetsignore']));
  const tree = new Map();
  const read = (rel) => { try { tree.set(rel, fs.readFileSync(path.join(ROOT, rel), 'utf8')); } catch (e) {} };
  all.filter((f) => !held.has(f) && SCANNED.test(f) && !f.startsWith('app/vendor/')).forEach(read);
  GENERATORS.concat(['_headers']).forEach(read);
  return tree;
}

const isShipped = (rel) => !GENERATORS.includes(rel) && rel !== '_headers';
const pagesOf = (tree) => [...tree.keys()].filter((f) => isShipped(f) && f.endsWith('.html'));

/* ---- matchers ------------------------------------------------------------------------------------ */

/* Every <script> element outside comments. One pass, so a "<!--" inside a script and a "<script"
   inside a comment are each read as what the browser would read them as. */
function scriptsOf(html) {
  const out = [];
  const re = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>/gi;
  let m;
  while ((m = re.exec(html))) if (!m[0].startsWith('<!--')) out.push({ text: m[0], open: m[0].slice(0, m[0].indexOf('>') + 1), at: m.index });
  return out;
}

/* Every URL, or piece of one being concatenated, that carries a utm_ parameter, with where it starts.
   Found from the utm_ outwards: one regex for the whole URL backtracks quadratically over the app. */
const EDGE = /[\s"'`<>()\\]/;
function utmUrls(text) {
  const out = [];
  const re = /utm_[a-z_]+=/g;
  let m;
  while ((m = re.exec(text))) {
    let from = m.index, to = re.lastIndex;
    while (from > 0 && !EDGE.test(text[from - 1])) from--;
    while (to < text.length && !EDGE.test(text[to])) to++;
    out.push({ from, url: text.slice(from, to) });
    re.lastIndex = to;
  }
  return out;
}
/* Another site's link is its own business. Anything else is a link to us. */
function isInternal(url) {
  const m = /^(?:[a-z]+:)?\/\/([^/?#]+)/i.exec(url);
  return !m || /(^|\.)little-cubby\.com$/i.test(m[1]);
}
const internalUtm = (text) => utmUrls(text).map((u) => u.url).filter(isInternal);

const ctaValues = (text) => [...text.matchAll(/(?:\?|&amp;|&)cta=([^&#"'`\s<>\\]*)/g)].map((m) => m[1]);

/* The capture itself: acq.js from its first line of code to the end. */
function captureBody(src) {
  const at = String(src || '').search(/^\(function/m);
  return at < 0 ? '' : src.slice(at).trim();
}

/* ---- the checks ---------------------------------------------------------------------------------- */

/* Returns [{check, file, why}]. An empty list is a pass. */
function judge(tree) {
  const bad = [];
  const fail = (check, file, why) => bad.push({ check, file, why });
  const pages = pagesOf(tree);

  const src = tree.get(SCRIPT);
  const body = captureBody(src);
  if (!src) fail('capture-file', SCRIPT, 'missing: there is no shared capture script');
  else if (!body) fail('capture-file', SCRIPT, 'no capture code found');
  else {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
    const net = code.match(/\bfetch\b|XMLHttpRequest|sendBeacon|WebSocket|EventSource|importScripts|new\s+Image\b|createElement|\.src\s*=|\bimport\s*\(|https?:\/\//);
    if (net) fail('no-network', SCRIPT, 'it must make no request and load nothing, found "' + net[0] + '"');
    if (/utm_term|\bterm\b/.test(code)) fail('no-search-terms', SCRIPT, 'it must not read or keep utm_term');
    if (/document\.cookie/.test(code)) fail('no-cookie', SCRIPT, 'it must not use cookies');
    /* app/index.html inlines the body, comments included, and the type-scale, surface-token, design-doc,
       motion and component-dupe gates read every literal style tag in that file as a stylesheet. A '<style'
       in this code turned all five red in CI twice on PR #39 (6b35a0b5, 1076f0c3). Build the tag name instead. */
    const tag = body.match(/<\/?style\b/i);
    if (tag) fail('no-style-literal', SCRIPT, 'the inlined code must not spell out a style tag, found "' + tag[0] + '"');
  }

  for (const f of pages) {
    if (f === APP || EXEMPT[f]) continue;
    const html = tree.get(f);
    const headEnd = html.search(/<\/head\s*>/i);
    const mine = scriptsOf(html).filter((s) => /\bsrc\s*=\s*["']?[^"'\s>]*\bacq\.js/i.test(s.open));
    if (!mine.length) fail('page-capture', f, 'does not load the capture script');
    else if (mine.length > 1) fail('page-capture', f, 'loads the capture script ' + mine.length + ' times');
    else if (mine[0].text !== TAG) fail('page-capture', f, 'the tag must be exactly ' + TAG + ' (no async or defer: a tap could beat it)');
    else if (headEnd < 0 || mine[0].at > headEnd) fail('page-capture', f, 'the tag must be in <head>, before anyone can tap a link');
  }
  for (const f of Object.keys(EXEMPT)) if (!tree.has(f)) fail('stale-exemption', f, 'exempt but no longer shipped');

  /* The app inlines the same code so that opening it costs no extra request. Two copies, held equal. */
  const app = tree.get(APP) || '';
  let appRest = app;
  if (body) {
    const inline = '<script>\n' + body + '\n</script>';
    const n = app.split(inline).length - 1;
    if (n !== 1) fail('app-copy', APP, 'must inline the code of acq.js exactly once, found ' + n);
    else if (app.indexOf(inline) > app.search(/<\/head\s*>/i)) fail('app-copy', APP, 'the inline copy must be in <head>');
    appRest = app.split(inline).join('');
  }

  for (const [f, text] of tree) {
    if (!isShipped(f) || f === SCRIPT) continue;
    const t = f === APP ? appRest : text;
    if (/setItem\(\s*['"]cubby-acq['"]|localStorage(?:\.cubby-acq|\[\s*['"]cubby-acq['"]\s*\])\s*=[^=]/.test(t)) {
      fail('one-writer', f, 'writes cubby-acq itself; only acq.js (and its copy in the app) may');
    }
    for (const u of internalUtm(text)) fail('internal-utm', f, 'internal link carries a campaign tag, use cta=: ' + u.slice(0, 120));
    for (const v of ctaValues(text)) if (!CTA.test(v)) fail('cta-format', f, 'cta must be <place>.<name> in a-z 0-9 -, or it is ignored: "' + v.slice(0, 80) + '"');
  }

  for (const f of GENERATORS) {
    const text = tree.get(f);
    if (text === undefined) { fail('generator', f, 'listed generator is gone'); continue; }
    for (const u of internalUtm(text)) fail('generator', f, 'would write an internal campaign tag: ' + u.slice(0, 120));
    if (WRITES_PAGES[f] && !text.includes(TAG)) fail('generator', f, 'writes whole pages without the capture tag');
  }

  const csp = (tree.get('_headers') || '').split('\n').find((l) => /^\s+Content-Security-Policy:/.test(l)) || '';
  if (!/script-src[^;]*'self'/.test(csp)) fail('csp', '_headers', 'script-src must allow \'self\', or the browser refuses acq.js');

  return bad;
}

/* ---- the fixer ----------------------------------------------------------------------------------- */

/* One internal utm_ link -> the same link with a single cta= where its first utm_ parameter was.
   Returns null when it cannot name a placement without guessing. */
function toCta(url, file) {
  const q = url.indexOf('?');
  if (q < 0) return null;
  const sep = url.includes('&amp;') ? '&amp;' : '&';
  const hashAt = url.indexOf('#', q);
  const hash = hashAt < 0 ? '' : url.slice(hashAt);
  const params = url.slice(q + 1, hashAt < 0 ? url.length : hashAt).split(/&amp;|&/);
  const utm = {};
  for (const p of params) { const m = /^(utm_[a-z_]+)=(.*)$/.exec(p); if (m) utm[m[1]] = m[2]; }
  const place = utm.utm_source || (file.startsWith('articles/') ? 'article' : '');
  const value = place + '.' + (utm.utm_campaign || utm.utm_medium || '');
  if (!CTA.test(value)) return null;
  let put = false;
  const out = [];
  for (const p of params) {
    if (!/^utm_[a-z_]+=/.test(p)) out.push(p);
    else if (!put) { out.push('cta=' + value); put = true; }
  }
  return url.slice(0, q + 1) + out.join(sep) + hash;
}

function fixFile(file, text) {
  const left = [];
  let next = '', done = 0;
  for (const { from, url } of utmUrls(text)) {
    if (!isInternal(url)) continue;
    const to = toCta(url, file);
    if (to === null) { left.push(url); continue; }
    next += text.slice(done, from) + to;
    done = from + url.length;
  }
  next += text.slice(done);
  if (file.endsWith('.html') && file !== APP && !EXEMPT[file] && !scriptsOf(next).some((s) => /\bacq\.js/.test(s.open))) {
    const viewport = /<meta\s+name="viewport"[^>]*>/i;
    if (viewport.test(next)) next = next.replace(viewport, (m) => m + '\n' + TAG);
    else left.push('no viewport meta to place the capture tag after');
  }
  return { text: next, left };
}

/* ---- running ------------------------------------------------------------------------------------- */

function report(bad, tree) {
  const by = new Map();
  for (const b of bad) { if (!by.has(b.check)) by.set(b.check, []); by.get(b.check).push(b); }
  console.log('\ncampaign tags: ' + pagesOf(tree).length + ' shipped pages, '
    + pagesOf(tree).filter((f) => f !== APP && !EXEMPT[f]).length + ' of them marketing pages\n');
  for (const [check, list] of by) {
    console.log('  FAIL ' + check + ': ' + list.length);
    for (const b of list.slice(0, 6)) console.log('         ' + b.file + ': ' + b.why);
    if (list.length > 6) console.log('         ... and ' + (list.length - 6) + ' more');
  }
  if (!bad.length) {
    const ctas = [...tree].filter(([f]) => isShipped(f)).reduce((n, [, t]) => n + ctaValues(t).length, 0);
    console.log('  ok   every marketing page loads ' + TAG);
    console.log('  ok   the app inlines the same code, and nothing else writes cubby-acq');
    console.log('  ok   no internal link carries utm_*; ' + ctas + ' carry a well-formed cta=');
    console.log('  ok   acq.js makes no request, keeps no search term, and the CSP allows it');
    console.log('  ok   the inlined code spells out no style tag, so the app\'s style gates read only real stylesheets');
  }
}

/* Each mutant breaks a copy of this tree one way. It must add a failure of the named check on the named
   file; "the tree was already red" proves nothing, so only NEW failures count. */
function selfTest(whole) {
  /* The same real files, only the ones the mutants touch: judging all 2,400 once per mutant took 34s. */
  const art = 'articles/counting-kicks/index.html';
  const tree = new Map([SCRIPT, APP, '_headers', art, 'pregnancy/index.html', 'features/index.html', 'why/index.html',
    'vaccination-schedule/uae/index.html', 'install.js', 'rail.js', 'news-widget.js'].concat(GENERATORS, Object.keys(EXEMPT))
    .filter((f) => whole.has(f)).map((f) => [f, whole.get(f)]));
  const key = (b) => b.check + '|' + b.file + '|' + b.why;
  const base = new Set(judge(tree).map(key));
  const fresh = (t) => judge(t).filter((b) => !base.has(key(b)));
  let broken = 0;
  const say = (cond, name, detail) => { console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond || !detail ? '' : '  ' + detail)); if (!cond) broken++; };
  const edit = (file, fn) => {
    const before = tree.get(file);
    if (before === undefined) return null;
    const after = fn(before);
    return after === before ? null : new Map(tree).set(file, after);
  };
  const red = (name, check, file, fn) => {
    const t = edit(file, fn);
    if (!t) return say(false, name, '(the mutation changed nothing: ' + file + ')');
    const got = fresh(t);
    say(got.some((b) => b.check === check && b.file === file), name, '(new failures: ' + JSON.stringify(got.slice(0, 3)) + ')');
  };
  console.log('\nself-test: each of these must be caught\n');
  red('an article that lost the tag', 'page-capture', art, (s) => s.replace(TAG, ''));
  red('a tag that is only a comment', 'page-capture', 'pregnancy/index.html', (s) => s.replace(TAG, '<!-- ' + TAG + ' -->'));
  red('a deferred tag', 'page-capture', 'features/index.html', (s) => s.replace(TAG, '<script defer src="/acq.js"></script>'));
  red('a tag moved below the page', 'page-capture', 'why/index.html', (s) => s.replace(TAG, '').replace('</body>', TAG + '</body>'));
  red('a vaccine page button that relabels the visit', 'internal-utm', 'vaccination-schedule/uae/index.html',
    (s) => s.replace('</body>', '<a href="/app/?utm_source=vax&utm_medium=organic&utm_campaign=vax-uae">x</a></body>'));
  red('the same from a shared script, as a full address', 'internal-utm', 'install.js',
    (s) => s + '\nvar x = "https://little-cubby.com/app/?utm_source=band";\n');
  red('a tag glued together in script', 'internal-utm', 'rail.js', (s) => s + "\nvar y = '/app/?utm_campaign=' + y;\n");
  red('a cta the capture would ignore', 'cta-format', art, (s) => s.replace('</body>', '<a href="/app/?cta=Article%20One">x</a></body>'));
  red('an app copy that drifted', 'app-copy', APP, (s) => s.replace("'internal'", "'internol'"));
  red('a second writer', 'one-writer', 'news-widget.js', (s) => s + "\nlocalStorage.setItem('cubby-acq', '{}');\n");
  red('a capture script that phones home', 'no-network', SCRIPT, (s) => s.replace('try {', "try { navigator.sendBeacon('/x');"));
  red('a capture script that spells out a style tag', 'no-style-literal', SCRIPT, (s) => s.replace('try {', "try { var css = '<style>';"));
  red('a capture script that keeps search terms', 'no-search-terms', SCRIPT, (s) => s.replace('try {', "try { q.get('utm_term');"));
  red('a generator that brings the old links back', 'generator', 'tools/gen_category_hub.py', (s) => s + '\n# href="/app/?utm_source=hub"\n');
  red('a policy that refuses the script', 'csp', '_headers', (s) => s.replace("script-src 'self' ", 'script-src '));
  const noStale = new Map(tree); noStale.delete('offline.html');
  say(fresh(noStale).some((b) => b.check === 'stale-exemption'), 'an exemption for a page that is gone');

  const outbound = edit(art, (s) => s.replace('</body>', '<a href="https://example.org/?utm_source=cubby">x</a></body>'));
  say(!!outbound && fresh(outbound).length === 0, 'control: a tag on a link to ANOTHER site is left alone');

  const old = '<a href="/app/?go=kicks&amp;utm_source=article&amp;utm_medium=organic&amp;utm_campaign=counting-kicks#top">x</a>';
  const stale = edit(art, (s) => s.replace(TAG, '').replace('</body>', old + '</body>'));
  const fixed = stale && fixFile(art, stale.get(art));
  say(!!fixed && !fixed.left.length && fresh(new Map(tree).set(art, fixed.text)).length === 0
    && fixed.text.includes('href="/app/?go=kicks&amp;cta=article.counting-kicks#top"'),
  '--fix repairs a stale page: tag back, link turned into cta=, other parameters kept');
  say(fixFile('why/index.html', '<meta name="viewport" content="x">\n' + TAG).text === '<meta name="viewport" content="x">\n' + TAG,
    '--fix leaves a page that is already right byte for byte');
  say(fixFile('x/index.html', '<a href="/app/?utm_campaign=Spring Sale">x</a>').left.length > 0,
    '--fix refuses to guess a placement it cannot name');
  return broken;
}

if (require.main === module) {
  const tree = loadTree();
  if (process.argv.includes('--fix')) {
    let pagesChanged = 0;
    const left = [];
    for (const [f, text] of tree) {
      if (!isShipped(f) || f === SCRIPT || !/\.(html|js|mjs)$/.test(f)) continue;
      const r = fixFile(f, text);
      if (r.text !== text) { fs.writeFileSync(path.join(ROOT, f), r.text); pagesChanged++; }
      for (const u of r.left) left.push(f + ': ' + u);
    }
    console.log('--fix: rewrote ' + pagesChanged + ' files' + (left.length ? '; left for a person:\n  ' + left.join('\n  ') : ''));
    process.exit(left.length ? 1 : 0);
  }
  const bad = judge(tree);
  report(bad, tree);
  const broken = process.argv.includes('--self-test') ? selfTest(tree) : 0;
  console.log('\n' + (bad.length || broken ? 'FAIL: ' + bad.length + ' problems in the tree, ' + broken + ' self-test failures' : 'PASS') + '\n');
  process.exit(bad.length || broken ? 1 : 0);
}
