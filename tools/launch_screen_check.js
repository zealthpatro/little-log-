#!/usr/bin/env node
/* The native launch screen, checked on the tree tools/gen_splash.py builds and in the compiled Assets.car.
 *
 * WHY: until 2026-12-17 every cold start of the iOS app began with a BLACK screen for as long as the app took
 * to open (1 to 2.5 s on the newest simulator, longer on a slow phone), then the bear. The launch storyboard
 * loaded a 2732 px full-bleed image, and the system draws a launch frame black for a storyboard whose image is
 * over ~2048 px (2048 px drew the bear, 2732 px drew black, same app, both launches; a storyboard with the image
 * missing drew white). Nothing in the repo could see it: the Swift, the gates and the page were all fine, and the
 * simulator smoke only asks "did it stay up". So this gate looks at what the system is handed:
 *
 *   1  every PNG in the generated asset catalog is at most 1024 px on each side (the launch art is 640 px)
 *   2  every image and colour the launch storyboard names exists as an asset with a file behind it
 *   3  the colour SplashCream is cream (#F7F2E8) in light AND dark: the web splash is cream on a dark phone too
 *   4  where Xcode's tools are here (a Mac): the catalog and storyboard COMPILE, and the built Assets.car holds
 *      the named image (at most 1024 px) and colour. A missing asset is the white launch frame of 2026-12-17.
 *   5  the bear's size and place in the storyboard are the web splash's (app/index.html #cubbySplash): width 0.22
 *      of the window's longer side, centre 0.04 of it above the window's centre. A change on one side only
 *      moves the bear at the hand-off.
 *
 * (6) tools/ios_launch_smoke.sh signs the bundle before installing it (text check, two plants: line gone, signed late).
 *
 * It then goes red on purpose, five ways (an oversized image, a missing file, a missing image name, a colour with
 * no dark entry, a moved bear), and fails if any of them passes. A green you have not seen fail is not a green.
 *
 *   node tools/launch_screen_check.js            gen_splash.py into a temp tree, check it, then the plants
 *   CUBBY_REQUIRE_IMAGING=1 ...                  fail instead of skipping when no python with numpy + Pillow exists
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const MAXPX = 1024;
const CREAM = [0xF7, 0xF2, 0xE8].map(n => n / 255);
const SB_REL = path.join('ios', 'App', 'App', 'Base.lproj', 'LaunchScreen.storyboard');
const CAT_REL = path.join('ios', 'App', 'App', 'Assets.xcassets');
let pass = 0, fail = 0;
const ok = (c, what, got) => { if (c) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + (got !== undefined ? '\n         got: ' + got : '')); } };

function run(cmd, args) { return spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); }
function haveXcode() { return process.platform === 'darwin' && run('xcrun', ['--find', 'actool']).status === 0; }
function imagingPython() {
  for (const p of [process.env.PYTHON, 'python3', '/usr/bin/python3'].filter(Boolean)) {
    if (run(p, ['-c', 'import numpy, PIL']).status === 0) return p;
  }
  return null;
}
function pngSize(file) {
  const b = fs.readFileSync(file);
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47) return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));

/* One tree in, a list of problems out (empty = good). The plants below feed it broken copies. */
function problems(base, { compile = true } = {}) {
  const bad = [];
  const cat = path.join(base, CAT_REL), sbFile = path.join(base, SB_REL);
  if (!fs.existsSync(cat)) return ['no asset catalog at ' + CAT_REL];
  if (!fs.existsSync(sbFile)) return ['no launch storyboard at ' + SB_REL];
  for (const f of walk(cat).filter(f => /\.png$/i.test(f))) {
    const s = pngSize(f);
    if (!s) bad.push(path.relative(cat, f) + ' is not a PNG');
    else if (s.w > MAXPX || s.h > MAXPX) bad.push(path.relative(cat, f) + ' is ' + s.w + 'x' + s.h + ' px, over ' + MAXPX + ' (the system draws a black launch frame for a storyboard image this big)');
  }
  const sb = fs.readFileSync(sbFile, 'utf8');
  const images = [...sb.matchAll(/\simage="([^"]+)"/g)].map(m => m[1]);
  const colours = [...sb.matchAll(/<color key="backgroundColor" name="([^"]+)"/g)].map(m => m[1]);
  if (!images.length) bad.push('the launch storyboard names no image');
  if (!colours.length) bad.push('the launch storyboard names no background colour');
  for (const name of new Set(images)) {
    const j = path.join(cat, name + '.imageset', 'Contents.json');
    if (!fs.existsSync(j)) { bad.push('image "' + name + '" has no ' + name + '.imageset'); continue; }
    const files = (readJson(j).images || []).map(i => i.filename).filter(Boolean);
    if (!files.length) bad.push(name + '.imageset lists no file');
    for (const f of files) if (!fs.existsSync(path.join(cat, name + '.imageset', f))) bad.push(name + '.imageset names ' + f + ', which is not there');
  }
  for (const name of new Set(colours)) {
    const j = path.join(cat, name + '.colorset', 'Contents.json');
    if (!fs.existsSync(j)) { bad.push('colour "' + name + '" has no ' + name + '.colorset'); continue; }
    const entries = readJson(j).colors || [];
    const dark = entries.filter(c => (c.appearances || []).some(a => a.value === 'dark'));
    const light = entries.filter(c => !(c.appearances || []).length);
    if (!dark.length) bad.push(name + '.colorset has no dark entry (the launch frame follows the system appearance)');
    for (const c of [...dark, ...light]) {
      const k = c.color && c.color.components || {};
      const rgb = ['red', 'green', 'blue'].map(x => parseFloat(k[x]));
      if (rgb.some((v, i) => !(Math.abs(v - CREAM[i]) < 0.002))) bad.push(name + '.colorset has a non-cream entry ' + JSON.stringify(rgb));
    }
  }
  // the bear's size and place against the web splash (and gen_splash.py's own constants)
  const mult = id => { const m = sb.match(new RegExp('id="' + id + '"')) && sb.match(new RegExp('multiplier="([0-9.]+)"[^>]*id="' + id + '"')); return m ? parseFloat(m[1]) : null; };
  const faceSb = mult('c05'), liftSb = mult('c10');
  const html = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
  const wFace = (html.match(/#cubbySplash \.sp-face\{[^}]*width:calc\(\s*([0-9]*\.?[0-9]+)\s*\*\s*var\(--sp-[sS]\)\)/) || [])[1];
  const wLift = (html.match(/--sp-cy:calc\(50vh - \s*([0-9]*\.?[0-9]+)\s*\*/) || [])[1];
  const webFace = parseFloat(wFace), webLift = parseFloat(wLift);
  if (faceSb == null || liftSb == null) bad.push('the storyboard lost its bear size (c05) or lift (c10) constraint');
  else if (!(webFace > 0) || !(webLift > 0)) bad.push('could not read the web splash size (.sp-face width) or lift (--sp-cy) from app/index.html');
  else {
    if (Math.abs(faceSb - webFace) > 0.0005) bad.push('bear width ' + faceSb + ' of the long side in the storyboard, ' + webFace + ' in the web splash');
    if (Math.abs(liftSb - webLift / webFace) > 0.0005) bad.push('bear lift ' + liftSb + ' x its width in the storyboard, ' + (webLift / webFace).toFixed(6) + ' in the web splash');
  }
  if (compile && haveXcode() && !bad.length) {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-launch-'));
    const a = run('xcrun', ['actool', '--compile', out, '--platform', 'iphonesimulator', '--minimum-deployment-target', '17.0', '--output-partial-info-plist', '/dev/null', cat]);
    const i = run('xcrun', ['ibtool', '--compile', path.join(out, 'LaunchScreen.storyboardc'), sbFile]);
    if (a.status !== 0) bad.push('actool could not compile the catalog: ' + (a.stdout + a.stderr).split('\n').find(l => /error/i.test(l)));
    if (i.status !== 0) bad.push('ibtool could not compile the storyboard: ' + (i.stdout + i.stderr).split('\n').find(l => /error/i.test(l)));
    if (!bad.length) {
      const info = run('xcrun', ['assetutil', '--info', path.join(out, 'Assets.car')]);
      let car = [];
      try { car = JSON.parse(info.stdout); } catch (e) { bad.push('assetutil could not read the built Assets.car'); }
      for (const name of new Set(images)) {
        const hits = car.filter(x => x.Name === name && x.AssetType === 'Image');
        const anyHit = car.filter(x => x.Name === name);
        if (!anyHit.length) bad.push('the built Assets.car has no "' + name + '": the launch frame would draw white');
        for (const h of hits) if (h.PixelWidth > MAXPX || h.PixelHeight > MAXPX) bad.push('built Assets.car "' + name + '" is ' + h.PixelWidth + 'x' + h.PixelHeight + ' px');
      }
      for (const name of new Set(colours)) if (!car.some(x => x.Name === name)) bad.push('the built Assets.car has no colour "' + name + '"');
    }
    fs.rmSync(out, { recursive: true, force: true });
  }
  return bad;
}

function cloneTree(from) {
  const to = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-launch-plant-'));
  fs.cpSync(from, to, { recursive: true });
  return to;
}
const has = (list, frag) => list.some(p => [].concat(frag).some(f => p.includes(f)));

/* The simulator smoke must sign what it installs: an unsigned simulator bundle is drawn black at launch whatever
   the storyboard is, so a smoke that does not sign would blame (or clear) the wrong thing. Text check on the script. */
const SMOKE_REL = 'tools/ios_launch_smoke.sh';
function smokeProblems(text) {
  const code = text.split('\n').filter(l => !/^\s*#/.test(l));
  const at = re => code.findIndex(l => re.test(l));
  const sign = at(/codesign\s+-s\s+-\s+--force\s+--deep\s+"\$APP"/), install = at(/simctl\s+install\b/), launch = at(/simctl\s+launch\b/);
  const out = [];
  if (sign < 0) out.push('the smoke does not ad-hoc sign the built app (codesign -s - --force --deep "$APP")');
  else if (install < 0 || sign > install) out.push('the smoke signs the app only after (or without) installing it');
  if (install < 0 || launch < 0 || launch < install) out.push('the smoke does not install then launch');
  return out;
}

function main() {
  console.log('launch screen: the simulator smoke signs what it installs');
  const smokeText = fs.readFileSync(path.join(ROOT, SMOKE_REL), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'tools/ios_launch_smoke_loop.sh'), 'utf8'); /* the launches are in the sourced loop file */
  const realSmoke = smokeProblems(smokeText);
  ok(realSmoke.length === 0, SMOKE_REL + ' signs the bundle before it installs it', realSmoke.join(' | '));
  const noSign = smokeProblems(smokeText.replace(/^codesign -s - --force --deep "\$APP".*$/m, 'true'));
  ok(has(noSign, 'does not ad-hoc sign'), 'plant: a smoke with the signing line gone is refused', noSign.join(' | ') || 'nothing flagged');
  const lateSign = smokeProblems(smokeText.replace(/^(codesign -s - --force --deep "\$APP".*)$/m, 'true').replace(/^(\s*xcrun simctl launch .*)$/m, '$1\ncodesign -s - --force --deep "$APP"'));
  ok(has(lateSign, 'does not ad-hoc sign') || has(lateSign, 'only after'), 'plant: a smoke that signs after launching is refused', lateSign.join(' | ') || 'nothing flagged');

  console.log('launch screen: the tree gen_splash.py builds');
  const sbTemplate = path.join(ROOT, 'native-ios', 'LaunchScreen.storyboard');
  ok(fs.existsSync(sbTemplate), 'native-ios/LaunchScreen.storyboard is tracked (gen_splash.py copies it in)');
  const py = imagingPython();
  if (!py) {
    const msg = 'no python with numpy + Pillow here, so gen_splash.py cannot run';
    if (process.env.CUBBY_REQUIRE_IMAGING) { ok(false, msg); return; }
    console.log('  skip ' + msg + ' (the Mac that builds the app has one; set CUBBY_REQUIRE_IMAGING=1 to fail instead)');
    return;
  }
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-launch-tree-'));
  const g = run(py, [path.join(ROOT, 'tools', 'gen_splash.py'), '--out', tree]);
  ok(g.status === 0, 'gen_splash.py --out writes the launch art', g.status === 0 ? undefined : (g.stderr || g.stdout).split('\n').slice(-4).join(' | '));
  if (g.status !== 0) return;
  const real = problems(tree);
  ok(real.length === 0, 'the generated launch screen is sound' + (haveXcode() ? ' (and compiles, and the built Assets.car holds the art)' : ' (Xcode tools not here: the compile step is skipped)'), real.join(' | '));
  const bear = path.join(tree, CAT_REL, 'Splash.imageset', 'splash-bear.png');
  const s = fs.existsSync(bear) ? pngSize(bear) : null;
  ok(s && s.w <= MAXPX && s.h <= MAXPX, 'the launch art is ' + (s ? s.w + 'x' + s.h : '?') + ' px, at most ' + MAXPX);

  console.log('launch screen: it goes red when it should');
  const plant = (what, expect, mutate, opts) => {
    const t = cloneTree(tree);
    try { mutate(t); } catch (e) { ok(false, 'plant could not be staged: ' + what, e.message); return; }
    const p = problems(t, opts);
    ok(has(p, expect), 'plant: ' + what + ' is refused', p.length ? p.join(' | ') : 'nothing flagged');
    fs.rmSync(t, { recursive: true, force: true });
  };
  const img = t => path.join(t, CAT_REL, 'Splash.imageset');
  const header = (w, h) => { const b = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
  plant('a 2732 px image in the catalog', '2732x2732', t => fs.writeFileSync(path.join(img(t), 'splash-2732x2732.png'), header(2732, 2732)), { compile: false });
  plant('the bear file gone (Contents.json still names it)', 'which is not there', t => fs.rmSync(path.join(img(t), 'splash-bear.png')), { compile: false });
  if (haveXcode()) plant('a bear file that is not an image, compiled (the built Assets.car lacks it)', ['Assets.car has no "Splash"', 'actool could not compile'], t => fs.writeFileSync(path.join(img(t), 'splash-bear.png'), header(640, 555)), { compile: true });
  plant('a storyboard image with no imageset', 'has no Nope.imageset', t => { const f = path.join(t, SB_REL); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('image="Splash"', 'image="Nope"')); }, { compile: false });
  plant('a launch colour with no dark entry', 'no dark entry', t => { const f = path.join(t, CAT_REL, 'SplashCream.colorset', 'Contents.json'); const j = readJson(f); j.colors = j.colors.filter(c => !(c.appearances || []).length); fs.writeFileSync(f, JSON.stringify(j)); }, { compile: false });
  plant('a bear that is not the web splash\'s size', 'bear width', t => { const f = path.join(t, SB_REL); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/multiplier="0.22" priority="250" id="c05"/, 'multiplier="0.25" priority="250" id="c05"')); }, { compile: false });
  fs.rmSync(tree, { recursive: true, force: true });
}

main();
console.log('\nLAUNCH-SCREEN: ' + (fail ? 'FAIL' : 'PASS') + '  (' + pass + ' ok, ' + fail + ' failed)');
process.exit(fail ? 1 : 0);
