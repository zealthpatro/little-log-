#!/usr/bin/env node
/* The website's app screenshots, held to the pages that show them. No browser.
 *
 * WHY. Real screenshots were first asked for around 20 November 2026. Capture scripts were written,
 * outside the repo's main line, and no page was ever switched over, so nothing noticed: the site kept
 * showing hand-built phone drawings. Now the pictures are files in shots/app/, written by one command
 * (node tools/web_shots.js) from the scenes in tools/web_shot_scenes.js, and this holds the two
 * together:
 *   1. every reference a served page makes into /shots/ is a file that exists;
 *   2. every <img> of one has a real description (no em-dash, voice law A7), width and height in the
 *      picture's own proportion (no jump while it loads), and loads lazily unless it is the page's
 *      first picture;
 *   3. every file is a WebP of the capture size, under the weight budget, and has a scene, so it can
 *      be taken again;
 *   4. every scene a page is meant to show has its file, and no file sits there unused;
 *   5. .assetsignore lets the folder ship.
 * The hash of each file is held by tools/brand_image_check.js (tools/brand-images.json).
 *
 *   node tools/web_shots_check.js                 judge this tree
 *   node tools/web_shots_check.js --self-test     plant each defect in a scratch copy, require each to
 *                                                 be caught and the untouched copy to pass, then judge
 *                                                 this tree
 *   --root=DIR                                    judge another tree
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ARGS = process.argv.slice(2);
const ROOT = path.resolve((ARGS.find((a) => a.startsWith('--root=')) || '').slice(7) || path.join(__dirname, '..'));
const DIR = 'shots/app';
const WIDTH = 780, HEIGHT = 1460;           // 390 x 730 at two device pixels (tools/web_shot_scenes.js VIEWPORT)
const MAX_BYTES = 90 * 1024;
const MIN_ALT = 40;
const NOT_SERVED = new Set(['.git', '.claude', '.githooks', '.github', '.wrangler', 'node_modules', 'tools', 'test', 'docs',
  'design', 'schema', 'social', 'art-src', 'articles-drafts', 'ios', 'android', 'native-ios', 'native-android', 'native-build',
  'credentials', 'workers', 'proof', '_local', 'chaos-failures', 'reports-dryrun', 'shots']);

function servedText(root) {
  const out = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        // A folder that is its own checkout (a nested worktree) is never part of the site.
        if (!NOT_SERVED.has(e.name) && !fs.existsSync(path.join(p, '.git'))) walk(p);
      } else if (/\.(html?|css|js|json|webmanifest|xml)$/i.test(e.name)) out.push(p);
    }
  })(root);
  return out;
}

function webpSize(buf) {
  if (buf.length < 30 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return null;
  const kind = buf.toString('latin1', 12, 16);
  if (kind === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 }; }
  if (kind === 'VP8X') return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
  return null;
}

function check(root) {
  const bad = [];
  const say = (rule, what) => bad.push({ rule, what });
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');
  const scenesFile = path.join(root, 'tools', 'web_shot_scenes.js');
  delete require.cache[require.resolve(scenesFile)];
  const scenes = require(scenesFile).SCENES;
  const dir = path.join(root, DIR);
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => !f.startsWith('.')) : [];
  const used = new Set();
  let imgs = 0, refs = 0, pages = 0;

  for (const f of servedText(root)) {
    const text = fs.readFileSync(f, 'utf8');
    if (text.indexOf('shots/') < 0) continue;
    const page = rel(f);
    /* 1. every reference resolves. */
    for (const m of text.matchAll(/(?:https:\/\/little-cubby\.com)?\/shots\/[A-Za-z0-9_./-]+\.(?:webp|png|jpe?g|avif|gif|svg)/g)) {
      const target = m[0].replace(/^https:\/\/little-cubby\.com/, '').slice(1);
      refs++;
      if (!fs.existsSync(path.join(root, target))) say('missing', page + ' points at /' + target + ', which does not exist');
      else used.add(target);
    }
    if (!/\.html?$/i.test(f)) continue;
    /* 2. each <img>. */
    let n = 0;
    for (const tag of text.match(/<img\b[^>]*>/g) || []) {
      const attr = (name) => { const m = new RegExp('\\s' + name + '="([^"]*)"').exec(tag); return m ? m[1] : null; };
      const src = attr('src');
      if (!src || src.indexOf('/shots/') !== 0) continue;
      n++; imgs++;
      const where = page + ' ' + src;
      const alt = attr('alt');
      if (!alt || alt.trim().length < MIN_ALT) say('alt', where + ': the description is ' + (alt === null ? 'missing' : 'under ' + MIN_ALT + ' characters'));
      else if (/[—–]|&mdash;|&ndash;/.test(alt)) say('alt', where + ': an em or en dash in the description');
      const w = Number(attr('width')), h = Number(attr('height'));
      const file = path.join(root, src.slice(1));
      const real = fs.existsSync(file) ? webpSize(fs.readFileSync(file)) : null;
      if (!w || !h) say('size', where + ': needs width and height');
      else if (real && Math.abs((w / h) / (real.w / real.h) - 1) > 0.01) say('size', where + ': ' + w + 'x' + h + ' is not the shape of the picture (' + real.w + 'x' + real.h + ')');
      if (n > 1 && attr('loading') !== 'lazy') say('lazy', where + ': only a page\'s first picture may load eagerly');
    }
    if (n) pages++;
  }

  /* 3. the files. */
  const sceneNames = new Set(scenes.map((s) => s.name));
  for (const name of files) {
    const p = DIR + '/' + name;
    const buf = fs.readFileSync(path.join(root, p));
    const size = webpSize(buf);
    if (!/\.webp$/.test(name) || !size) { say('format', p + ' is not a WebP picture'); continue; }
    if (size.w !== WIDTH || size.h !== HEIGHT) say('format', p + ' is ' + size.w + 'x' + size.h + ', a capture is ' + WIDTH + 'x' + HEIGHT);
    if (buf.length > MAX_BYTES) say('weight', p + ' is ' + Math.round(buf.length / 1024) + ' KB, the budget is ' + MAX_BYTES / 1024);
    if (!sceneNames.has(name.replace(/\.webp$/, ''))) say('scene', p + ' has no scene in tools/web_shot_scenes.js, so nobody can take it again');
    /* 4b. nothing sits unused. */
    if (!used.has(p)) say('unused', p + ' is on no page');
  }
  /* 4a. every scene a page should show has its file. */
  for (const s of scenes) {
    if (!s.pending && !files.includes(s.name + '.webp')) say('uncaptured', 'scene "' + s.name + '" has no picture: node tools/web_shots.js --only=' + s.name + ' --approve');
  }
  /* 5. the folder ships. */
  let ignore = [];
  try { ignore = fs.readFileSync(path.join(root, '.assetsignore'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')); } catch (e) { /* none */ }
  const blocks = ignore.filter((l) => /^\/?(shots(\/.*)?|\*\.webp|app\/\*\.webp)\/?$/.test(l));
  if (blocks.length) say('deploy', '.assetsignore keeps the pictures off the site: ' + blocks.join(', '));

  return { bad, counts: { pages, imgs, refs, files: files.length, scenes: scenes.length } };
}

/* ---------------- self-test ---------------- */
function selfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-web-shots-'));
  const copy = (r) => { const to = path.join(tmp, r); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(ROOT, r), to); };
  const pages = servedText(ROOT).filter((f) => /\.(html?|css)$/i.test(f) && fs.readFileSync(f, 'utf8').indexOf('/shots/app/') >= 0)
    .map((f) => path.relative(ROOT, f).split(path.sep).join('/'));
  if (!pages.length) { console.log('  FAIL no page shows a picture, so nothing can be staged'); return false; }
  const shots = fs.readdirSync(path.join(ROOT, DIR));
  pages.concat(['.assetsignore', 'tools/web_shot_scenes.js', 'tools/manifest_shot_scenes.js'], shots.map((s) => DIR + '/' + s)).forEach(copy);

  const page = pages.find((p) => /<img\b[^>]*src="\/shots\//.test(fs.readFileSync(path.join(ROOT, p), 'utf8')));
  const at = (r) => path.join(tmp, r);
  const original = fs.readFileSync(at(page), 'utf8');
  const tags = original.match(/<img\b[^>]*src="\/shots\/[^>]*>/g);
  const first = tags[0];
  const firstFile = /src="\/(shots\/[^"]+)"/.exec(first)[1];
  const swap = (from, to) => () => { fs.writeFileSync(at(page), original.replace(from, to)); return () => fs.writeFileSync(at(page), original); };
  const addFile = (r, buf) => () => { fs.writeFileSync(at(r), buf); return () => fs.unlinkSync(at(r)); };
  const good = fs.readFileSync(at(firstFile));
  const plants = [
    ['a page pointing at a picture that is not there', 'missing', swap(first, first.replace(/src="[^"]+"/, 'src="/shots/app/not-there.webp"'))],
    ['a picture with no description', 'alt', swap(first, first.replace(/ alt="[^"]*"/, ''))],
    ['an em-dash in a description', 'alt', swap(first, first.replace(/ alt="/, ' alt="Home — '))],
    ['a height that squashes the picture', 'size', swap(first, first.replace(/ height="\d+"/, ' height="300"'))],
    ['a second picture that loads eagerly', 'lazy', swap(first, first + first.replace(' loading="lazy"', ''))],
    ['a file nobody can take again', 'scene', addFile(DIR + '/hand-made.webp', good)],
    ['a file on no page', 'unused', addFile(DIR + '/hand-made.webp', good)],
    ['a file over the weight budget', 'weight', () => { fs.writeFileSync(at(firstFile), Buffer.concat([good, Buffer.alloc(MAX_BYTES)])); return () => fs.writeFileSync(at(firstFile), good); }],
    ['a PNG wearing a .webp name', 'format', () => { fs.writeFileSync(at(firstFile), Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de', 'hex')); return () => fs.writeFileSync(at(firstFile), good); }],
    ['a scene whose picture is gone', 'uncaptured', () => { fs.renameSync(at(firstFile), at(firstFile) + '.away'); return () => fs.renameSync(at(firstFile) + '.away', at(firstFile)); }],
    ['.assetsignore keeping the folder off the site', 'deploy', () => { const was = fs.readFileSync(at('.assetsignore'), 'utf8'); fs.appendFileSync(at('.assetsignore'), '\nshots\n'); return () => fs.writeFileSync(at('.assetsignore'), was); }],
  ];
  let ok = true;
  const report = (name, passed, extra) => { console.log('  ' + (passed ? 'ok   ' : 'FAIL ') + name + (passed ? '' : '  ' + (extra || ''))); if (!passed) ok = false; };
  /* A partial copy has pictures whose pages were not copied only if the copy is wrong, so the untouched
     copy must be clean: otherwise a plant could "pass" on a defect that was already there. */
  const base = check(tmp).bad;
  report('the untouched copy is clean', base.length === 0, JSON.stringify(base.slice(0, 3)));
  for (const [name, rule, plant] of plants) {
    const undo = plant();
    const found = check(tmp).bad.filter((b) => b.rule === rule);
    undo();
    report('catches ' + name + ' (' + rule + ')', found.length > 0);
  }
  report('and the copy is clean again after every plant', check(tmp).bad.length === 0);
  fs.rmSync(tmp, { recursive: true, force: true });
  return ok;
}

let good = true;
if (ARGS.includes('--self-test')) { console.log('self-test: each defect planted in a scratch copy'); good = selfTest(); console.log(''); }
const r = check(ROOT);
console.log(r.counts.imgs + ' pictures on ' + r.counts.pages + ' pages, ' + r.counts.refs + ' references, ' + r.counts.files + ' files, ' + r.counts.scenes + ' scenes');
/* An absence is only worth something when there was something to look at. */
if (!r.counts.imgs) r.bad.push({ rule: 'nothing', what: 'no page shows an app screenshot: nothing was judged' });
r.bad.forEach((b) => console.log('  FAIL [' + b.rule + '] ' + b.what));
const pass = good && !r.bad.length;
console.log(pass ? 'WEB-SHOTS: PASS' : 'WEB-SHOTS: FAIL');
process.exit(pass ? 0 : 1);
