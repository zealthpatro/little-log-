#!/usr/bin/env node
/* Every font a page of ours shows comes from our own site.
 *
 *   node tools/own_fonts_check.js               every file that ships, and the generators that write pages
 *   node tools/own_fonts_check.js --self-test   the same reading, held red on planted files
 *
 * It fails on a stylesheet, a font file or an early connection from another site, in HTML or in CSS, on the name of a
 * known font host anywhere in our HTML, CSS, JS or generators, and on one of our own font links that leads nowhere.
 * tools/thirdparty_gate.js watches the live pages in a browser for the same. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const OURS = /^(https?:)?\/\/(www\.)?little-cubby\.com(\/|$)/i, AWAY = /^(https?:)?\/\//i;
const HOSTS = /\b(fonts\.(googleapis|gstatic)\.com|fonts\.bunny\.net|use\.typekit\.net|use\.fontawesome\.com)\b/i;
const away = (u) => AWAY.test(u) && !OURS.test(u);
const attr = (tag, n) => { const m = new RegExp('\\s' + n + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag); return m ? (m[2] || m[3] || m[4] || '') : ''; };

/* text in, a list of what is wrong out; exists(path from the root) says whether a file of ours is there */
function read(rel, text, exists) {
  const bad = [];
  const host = HOSTS.exec(text); if (host) bad.push('names ' + host[1]);
  if (/\.(js|mjs|py)$/.test(rel)) return bad;
  for (const [tag] of text.matchAll(/<link\b[^>]*>/gi)) {
    const kind = attr(tag, 'rel').toLowerCase(), href = attr(tag, 'href');
    if (/\bstylesheet\b/.test(kind) || (/preload/.test(kind) && attr(tag, 'as').toLowerCase() === 'font')) {
      if (away(href)) bad.push('loads ' + href.slice(0, 80));
      else if (/^\/[^/]/.test(href) && !exists(href.split(/[?#]/)[0])) bad.push('links ' + href + ', which is not there');
    } else if (/preconnect|dns-prefetch/.test(kind) && away(href) && /font/i.test(href)) bad.push('connects early to ' + href);
  }
  for (const m of text.matchAll(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)/gi)) if (away(m[1])) bad.push('imports ' + m[1].slice(0, 80));
  for (const [face] of text.matchAll(/@font-face\s*\{[^}]*\}/gi)) for (const m of face.matchAll(/url\(\s*["']?([^"')]+)/gi)) {
    if (/^data:/.test(m[1])) continue;
    const own = m[1].split(/[?#]/)[0];
    if (away(m[1])) bad.push('a font-face from ' + m[1].slice(0, 80));
    else if (!exists(own[0] === '/' ? own : path.posix.join('/', path.posix.dirname(rel), own))) bad.push('a font-face with no file: ' + m[1]);
  }
  return [...new Set(bad)];
}

function selfTest() {
  const has = (p) => ['/fonts.css', '/app/fonts/a.woff2'].includes(p), T = [];
  const red = (n, rel, t, re) => { const b = read(rel, t, has); T.push([n + ' is red', b.some((x) => re.test(x)), b]); };
  const green = (n, rel, t) => { const b = read(rel, t, has); T.push([n + ' is green', !b.length, b]); };
  red('a stylesheet from a font company', 'x/index.html', '<link href="https://fonts.googleapis.com/css2?family=Fraunces" rel="stylesheet">', /^loads/);
  red('a stylesheet from any other site', 'x/index.html', "<link rel='stylesheet' href='//cdn.example.com/f.css'>", /^loads/);
  red('an early connection', 'x/index.html', '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>', /^connects/);
  red('a preloaded font from elsewhere', 'x/index.html', '<link rel="preload" as="font" href="https://cdn.example.com/a.woff2">', /^loads/);
  red('an import', 'x.css', "@import url('https://cdn.example.com/f.css');", /^imports/);
  red('a font-face from elsewhere', 'x.css', '@font-face{font-family:A;src:url(https://cdn.example.com/a.woff2)}', /^a font-face from/);
  red('a font-face with no file', 'app/fonts/fonts.css', '@font-face{font-family:A;src:url(./gone.woff2)}', /no file/);
  red('a font sheet of ours that is gone', 'x/index.html', '<link rel="stylesheet" href="/font.css">', /not there/);
  red('a generator that writes the old link', 'tools/gen.py', 'H = """<link href="https://fonts.googleapis.com/css2?family=A">"""', /^names/);
  green('our own sheet', 'x/index.html', '<link rel="stylesheet" href="/fonts.css">');
  green('our own address in full', 'x/index.html', '<link rel="stylesheet" href="https://little-cubby.com/fonts.css">');
  green('our own face, beside its sheet', 'app/fonts/fonts.css', '@font-face{font-family:A;src:url(./a.woff2)}');
  green('an ordinary link to another site', 'x/index.html', '<a href="https://example.com/fonts">x</a><link rel="canonical" href="https://little-cubby.com/x/">');
  for (const [n, ok, b] of T) console.log((ok ? '  ok   ' : '  FAIL ') + n + (ok ? '' : ' ' + JSON.stringify(b)));
  return T.filter((t) => !t[1]).length;
}

if (require.main === module) {
  let bad = selfTest();
  if (!process.argv.includes('--self-test')) {
    const ships = require('./build_site.js').servedFiles(ROOT), set = new Set(ships.map((f) => '/' + f));
    const gens = fs.readdirSync(__dirname).filter((f) => /\.py$/.test(f)).map((f) => 'tools/' + f);
    const files = ships.filter((f) => /\.(html|css|js|mjs)$/.test(f)).concat(gens);
    let own = 0;
    for (const f of files) {
      const text = fs.readFileSync(path.join(ROOT, f), 'utf8'), b = read(f, text, (p) => set.has(p));
      if (/href="\/fonts\.css"/.test(text)) own++;
      if (b.length) { bad++; console.log('  FAIL ' + f + ': ' + b.join('; ')); }
    }
    const enough = files.length > 400 && own > 400; if (!enough) bad++;
    console.log((enough ? '  ok   ' : '  FAIL ') + files.length + ' files read, ' + own + ' of them use /fonts.css');
  }
  console.log(bad ? 'OWN-FONTS: FAIL' : 'OWN-FONTS: PASS'); process.exit(bad ? 1 : 0);
}
module.exports = { read };
