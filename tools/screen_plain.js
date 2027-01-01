#!/usr/bin/env node
/* Is this simulator screenshot one plain colour? (tools/ios_launch_smoke.sh asks it at 12 s and 20 s.)
 *
 *   node tools/screen_plain.js <file.png>   prints "plain <share>" or "real <share>", exits 1 for plain,
 *                                           0 for a screen with something on it, 2 when the file cannot be read
 *   node tools/screen_plain.js --self-test
 *
 * A running app can still show nothing, so the launch smoke looks at the picture. The status bar and the home bar
 * are left out (a blank screen still has the clock), so what is judged is the middle of the screen: the share of it
 * within a few steps of its commonest colour. A screen with a bear, words or buttons on it is far below the line;
 * a blank one is at 100%.
 *
 *   node tools/screen_plain.js --same <a.png> <b.png>   exit 1 when the middle of both pictures is the same
 *                                                       (the app is still on its launch picture), 0 when they differ
 * Needs no packages: PNG, 8 bit, RGB or RGBA, as `xcrun simctl io screenshot` writes it. Anything else is
 * "cannot read" (exit 2), never "real": an unreadable picture must not pass. */
'use strict';
const fs = require('fs');
const zlib = require('zlib');

const PLAIN_AT = 0.995; /* this share of the middle within TOL of the commonest colour = plain */
const SAME_AT = 0.9;  /* overlap of what two pictures draw, at least this = the same picture */
const DRAWN = 40;     /* a pixel this far (per channel) from the picture's background counts as drawn */
const TOL = 8;          /* per channel, of 255 */
const TOP = 0.12, BOTTOM = 0.88; /* the band judged: clear of the status bar and the home bar */

function decode(buf) {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let o = 8, w = 0, h = 0, depth = 0, ct = 0, il = 0;
  const idat = [];
  while (o + 8 <= buf.length) {
    const len = buf.readUInt32BE(o), type = buf.toString('latin1', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; ct = d[9]; il = d[12]; }
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (depth !== 8 || (ct !== 2 && ct !== 6) || il !== 0) throw new Error('unsupported PNG (depth ' + depth + ', type ' + ct + ', interlace ' + il + ')');
  const bpp = ct === 6 ? 4 : 3, stride = w * bpp, raw = zlib.inflateSync(Buffer.concat(idat));
  if (raw.length < h * (stride + 1)) throw new Error('short PNG data');
  const rows = [];
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)], ln = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let k = 0; k < stride; k++) {
      const a = k >= bpp ? ln[k - bpp] : 0, b = prev[k], c = k >= bpp ? prev[k - bpp] : 0;
      let p = 0;
      if (ft === 1) p = a; else if (ft === 2) p = b; else if (ft === 3) p = (a + b) >> 1;
      else if (ft === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      else if (ft !== 0) throw new Error('bad PNG filter ' + ft);
      ln[k] = (ln[k] + p) & 255;
    }
    rows.push(ln);
    prev = ln;
  }
  return { w, h, bpp, rows };
}

/* { share, plain, colour } for a PNG buffer. */
function analyze(buf) {
  const { w, h, bpp, rows } = decode(buf);
  const y0 = Math.floor(h * TOP), y1 = Math.floor(h * BOTTOM), step = 3;
  const hist = new Map();
  for (let y = y0; y < y1; y += step) {
    const r = rows[y];
    for (let x = 0; x < w; x += step) {
      const k = (r[x * bpp] >> 3) << 10 | (r[x * bpp + 1] >> 3) << 5 | (r[x * bpp + 2] >> 3);
      hist.set(k, (hist.get(k) || 0) + 1);
    }
  }
  let best = -1, bn = 0;
  for (const [k, n] of hist) if (n > bn) { best = k; bn = n; }
  /* the commonest colour, taken from one real pixel of that bucket, then every pixel counted against it */
  let ref = null;
  outer: for (let y = y0; y < y1; y += step) {
    const r = rows[y];
    for (let x = 0; x < w; x += step) {
      const k = (r[x * bpp] >> 3) << 10 | (r[x * bpp + 1] >> 3) << 5 | (r[x * bpp + 2] >> 3);
      if (k === best) { ref = [r[x * bpp], r[x * bpp + 1], r[x * bpp + 2]]; break outer; }
    }
  }
  let near = 0, all = 0;
  for (let y = y0; y < y1; y += step) {
    const r = rows[y];
    for (let x = 0; x < w; x += step) {
      all++;
      if (Math.abs(r[x * bpp] - ref[0]) <= TOL && Math.abs(r[x * bpp + 1] - ref[1]) <= TOL && Math.abs(r[x * bpp + 2] - ref[2]) <= TOL) near++;
    }
  }
  const share = near / all;
  return { share, plain: share >= PLAIN_AT, colour: ref };
}

/* Is the later picture still the launch picture? The launch picture can come back a little paler (a veil over the
   same bear), so colours are not compared: each picture's commonest colour is its background, everything that
   stands clear of it is "drawn", and the two pictures are the same when they drew the same shape (overlap of the
   drawn pixels, IoU, at least SAME_AT). Status bar and home bar are left out, as above. */
function drawnMask(img) {
  const { w, h, bpp, rows } = img;
  const y0 = Math.floor(h * TOP), y1 = Math.floor(h * BOTTOM), step = 3;
  const hist = new Map();
  for (let y = y0; y < y1; y += step) for (let x = 0; x < w; x += step) {
    const r = rows[y], k = (r[x * bpp] >> 3) << 10 | (r[x * bpp + 1] >> 3) << 5 | (r[x * bpp + 2] >> 3);
    hist.set(k, (hist.get(k) || 0) + 1);
  }
  let best = -1, bn = 0;
  for (const [k, n] of hist) if (n > bn) { best = k; bn = n; }
  let ref = [0, 0, 0];
  outer: for (let y = y0; y < y1; y += step) for (let x = 0; x < w; x += step) {
    const r = rows[y], k = (r[x * bpp] >> 3) << 10 | (r[x * bpp + 1] >> 3) << 5 | (r[x * bpp + 2] >> 3);
    if (k === best) { ref = [r[x * bpp], r[x * bpp + 1], r[x * bpp + 2]]; break outer; }
  }
  const mask = [];
  for (let y = y0; y < y1; y += step) for (let x = 0; x < w; x += step) {
    const r = rows[y];
    mask.push(Math.max(Math.abs(r[x * bpp] - ref[0]), Math.abs(r[x * bpp + 1] - ref[1]), Math.abs(r[x * bpp + 2] - ref[2])) > DRAWN ? 1 : 0);
  }
  return mask;
}
function same(bufA, bufB) {
  const a = decode(bufA), b = decode(bufB);
  if (a.w !== b.w || a.h !== b.h) return { same: false, share: 0 };
  const ma = drawnMask(a), mb = drawnMask(b);
  let both = 0, either = 0;
  for (let i = 0; i < ma.length; i++) { if (ma[i] && mb[i]) both++; if (ma[i] || mb[i]) either++; }
  const share = either === 0 ? 1 : both / either;
  return { same: share >= SAME_AT, share };
}

/* ---- self-test: pictures made here, no files kept ---- */
function png(w, h, pixel) {
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) { const p = pixel(x, y), o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = p[0]; raw[o + 1] = p[1]; raw[o + 2] = p[2]; raw[o + 3] = 255; }
  }
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeInt32BE(crc(Buffer.concat([Buffer.from(t, 'latin1'), d])), 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc(b) { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) | 0; }

function selfTest() {
  let bad = 0;
  const ok = (name, cond, extra) => { console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond ? '' : ' ' + (extra || ''))); if (!cond) bad++; };
  const W = 300, H = 650, cream = [247, 242, 232];
  /* a blank page: cream, with only the clock and the battery in the status bar */
  const statusBar = (x, y) => y < 60 && ((x > 20 && x < 90) || (x > 230 && x < 280));
  const blank = png(W, H, (x, y) => (statusBar(x, y) ? [0, 0, 0] : cream));
  const a = analyze(blank);
  ok('a blank cream screen with only the status bar is plain', a.plain && a.share > 0.999, JSON.stringify(a));
  /* the same with the soft shade toward the bottom the real blank had */
  const shaded = analyze(png(W, H, (x, y) => (statusBar(x, y) ? [0, 0, 0] : [247 - (y > 560 ? 3 : 0), 242 - (y > 560 ? 3 : 0), 232 - (y > 560 ? 3 : 0)])));
  ok('a blank screen with a faint shade at the foot is plain', shaded.plain, JSON.stringify(shaded));
  /* a page: a face in the middle, a heading, two buttons */
  const page = png(W, H, (x, y) => {
    if (statusBar(x, y)) return [0, 0, 0];
    if ((x - 150) ** 2 + (y - 160) ** 2 < 55 * 55) return [170, 90, 40];
    if (y > 250 && y < 280 && x > 60 && x < 240) return [40, 30, 30];
    if (y > 420 && y < 470 && x > 20 && x < 280) return [0, 0, 0];
    if (y > 485 && y < 535 && x > 20 && x < 280) return [255, 255, 255];
    return cream;
  });
  const p = analyze(page);
  ok('a page with a face, a heading and two buttons is real', !p.plain && p.share < 0.9, JSON.stringify(p));
  /* the launch picture: only a bear on cream (the native launch screen) must not count as blank */
  const bear = analyze(png(W, H, (x, y) => (statusBar(x, y) ? [0, 0, 0] : (x - 150) ** 2 + (y - 325) ** 2 < 60 * 60 ? [170, 90, 40] : cream)));
  ok('a bear on cream is not blank', !bear.plain, JSON.stringify(bear));
  /* one line of text is a screen with something on it, even a small one */
  const line = analyze(png(W, H, (x, y) => (statusBar(x, y) ? [0, 0, 0] : y > 300 && y < 340 && x > 40 && x < 260 ? [40, 30, 30] : cream)));
  ok('one block of text on cream is not blank', !line.plain, JSON.stringify(line));
  let threw = '';
  try { analyze(Buffer.from('not a png at all, just text that is long enough to pass the length check....')); } catch (e) { threw = e.message; }
  ok('a file that is not a PNG cannot be read (never judged real)', /not a PNG/.test(threw), threw);
  const tmp = require('path').join(require('os').tmpdir(), 'screen-plain-self-' + process.pid + '.png');
  fs.writeFileSync(tmp, blank);
  const r = require('child_process').spawnSync(process.execPath, [__filename, tmp], { encoding: 'utf8' });
  fs.unlinkSync(tmp);
  ok('the command says plain and exits 1 for the blank picture', r.status === 1 && /^plain /.test(r.stdout), r.status + ' ' + r.stdout);
  const miss = require('child_process').spawnSync(process.execPath, [__filename, '/no/such/file.png'], { encoding: 'utf8' });
  ok('a missing file exits 2', miss.status === 2, String(miss.status));
  /* same(): the launch picture against a later one. The clock in the status bar may differ. */
  const bearOnly = (clock) => png(W, H, (x, y) => (y < 60 && x > 20 && x < 90 ? clock : (x - 150) ** 2 + (y - 325) ** 2 < 60 * 60 ? [170, 90, 40] : cream));
  ok('the same launch picture, with another clock, is the same', same(bearOnly([0, 0, 0]), bearOnly([90, 90, 90])).same);
  const veiled = png(W, H, (x, y) => (y < 60 && x > 20 && x < 90 ? [0, 0, 0] : (x - 150) ** 2 + (y - 325) ** 2 < 60 * 60 ? [190, 120, 70] : [246, 242, 233]));
  ok('the launch picture a little paler and with another cream is still the same', same(bearOnly([0, 0, 0]), veiled).same);
  ok('the launch picture against a page is not the same', !same(bearOnly([0, 0, 0]), page).same);
  ok('the launch picture against a blank screen is not the same', !same(bearOnly([0, 0, 0]), blank).same);
  const twoFiles = (x, y) => { const d = require('os').tmpdir(), f1 = require('path').join(d, 'sp-a-' + process.pid + '.png'), f2 = require('path').join(d, 'sp-b-' + process.pid + '.png'); fs.writeFileSync(f1, x); fs.writeFileSync(f2, y); const r2 = require('child_process').spawnSync(process.execPath, [__filename, '--same', f1, f2], { encoding: 'utf8' }); fs.unlinkSync(f1); fs.unlinkSync(f2); return r2; };
  ok('--same exits 1 for the same picture and 0 for two that differ', twoFiles(bearOnly([0, 0, 0]), bearOnly([0, 0, 0])).status === 1 && twoFiles(bearOnly([0, 0, 0]), page).status === 0);
  /* The loop and the verdict are RUN here, with stand-ins for xcrun, sysctl, sleep and curl on the PATH and pictures made
     above, so what the script does on a page, a blank screen, a stuck app, a missing picture and a dead app is seen, not
     read. The loop runs under set -e, where a command answering 1 ends the script without a word unless it is guarded. */
  const os = require('os'), pathMod = require('path'), cp = require('child_process');
  const LOOP = pathMod.join(__dirname, 'ios_launch_smoke_loop.sh');
  function runSmoke(kase, loopText) {
    const d = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'smoke-run-')), bin = pathMod.join(d, 'bin'), pics = pathMod.join(d, 'pics');
    fs.mkdirSync(bin); fs.mkdirSync(pics); fs.mkdirSync(pathMod.join(d, 'out')); fs.mkdirSync(pathMod.join(d, 'reports'));
    fs.writeFileSync(pathMod.join(pics, 'bear.png'), bearOnly([0, 0, 0])); fs.writeFileSync(pathMod.join(pics, 'page.png'), page); fs.writeFileSync(pathMod.join(pics, 'blank.png'), blank);
    const stub = (name, body) => { fs.writeFileSync(pathMod.join(bin, name), '#!/bin/bash\n' + body + '\n', { mode: 0o755 }); };
    stub('sysctl', 'echo "{ ${STUB_LOAD:-1.00} 1.00 1.00 }"'); stub('sleep', 'exit 0'); stub('curl', 'exit 1');
    stub('xcrun', `case "$2" in
  io) f="$5"; case "$(basename "$f")" in first-frame.png) cp "${pics}/bear.png" "$f" ;; *) case "$STUB_CASE" in
        page) cp "${pics}/page.png" "$f" ;; blank) cp "${pics}/blank.png" "$f" ;; stuck) cp "${pics}/bear.png" "$f" ;; dead) cp "${pics}/page.png" "$f" ;; *) exit 1 ;; esac ;; esac ;;
  spawn) [ "$STUB_CASE" = dead ] || printf '123\\t0\\tUIKitApplication:com.littlecubby.app[0x1]\\n' ;;
esac
exit 0`);
    const loop = pathMod.join(d, 'loop.sh'); fs.writeFileSync(loop, loopText);
    const h = pathMod.join(d, 'harness.sh');
    fs.writeFileSync(h, `set -euo pipefail
export PATH="${bin}:$PATH"; export STUB_CASE="${kase === 'busy' ? 'page' : kase}" STUB_LOAD="${kase === 'busy' ? '50.00' : '1.00'}"
ROOT="${pathMod.dirname(__dirname)}"; UDID=SIM; BUNDLE=com.littlecubby.app; OUT_DIR="${d}/out"; SHOTS=(1 2 3); LAST=3; PREV=2
URL=http://stub/; LOAD_MAX=10; LOAD_WAIT=0; LOAD_CEIL=30; REPORTS="${d}/reports"; RUNTIME=iOS-stub; MARK="$OUT_DIR/.launched"; touch "$MARK"
. "${loop}"
smoke_main
`);
    const r = cp.spawnSync('bash', [h], { encoding: 'utf8', timeout: 60000 });
    fs.rmSync(d, { recursive: true, force: true });
    return { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
  }
  const loopText = fs.readFileSync(LOOP, 'utf8');
  const exp = { page: [0, /alive after 3s on both starts/], blank: [1, /BLANK SCREEN/], stuck: [1, /STILL ON THE LAUNCH PICTURE/], nopicture: [1, /could not be read or taken/], busy: [75, /Mac too busy, no verdict/], dead: [1, /did not stay running/] };
  for (const [k, [code, re]] of Object.entries(exp)) {
    const r = runSmoke(k, loopText);
    ok('run: ' + k + ' ends in exit ' + code + ' and says so', r.status === code && re.test(r.out), 'exit ' + r.status + ': ' + r.out.slice(-300));
  }
  const guardLine = '|| R=$?';
  ok('the launch-picture compare is guarded against set -e', loopText.includes(guardLine));
  const unguarded = runSmoke('stuck', loopText.split(guardLine).join('; R=$?'));
  ok('  (and unguarded, a stuck app ends the script with no line: the run row goes red)', !(unguarded.status === 1 && exp.stuck[1].test(unguarded.out)), 'the unguarded script still said it');
  const noCp = runSmoke('nopicture', loopText.split('if [ -s "$F" ]; then cp "$F" "$OUT_DIR/launch.png"; fi').join('cp "$F" "$OUT_DIR/launch.png"'));
  ok('  (and an unguarded cp of a missing picture ends the script with no line)', !(noCp.status === 1 && exp.nopicture[1].test(noCp.out)), 'the unguarded script still said it');
  /* The smoke script keeps asking. Each rule is a matcher over the script's text, and each is shown to go red on a
     copy of the script with one fixed edit made to it (from -> to), so a rule that cannot fail is itself a failure. */
  const SMOKE = require('path').join(__dirname, 'ios_launch_smoke.sh');
  const sh = fs.readFileSync(SMOKE, 'utf8') + '\n' + fs.readFileSync(LOOP, 'utf8');
  for (const f of [SMOKE, LOOP]) { const parses = cp.spawnSync('bash', ['-n', f], { encoding: 'utf8' }); ok(require('path').basename(f) + ' parses', parses.status === 0, parses.stderr); }
  const rules = [
    ['each picture is judged with screen_plain.js', /node "\$ROOT\/tools\/screen_plain\.js" "\$F"/, ['screen_plain.js" "$F"', 'screen_plain.js" "/dev/null"']],
    ['a blank screen ends in exit 1', /BLANK SCREEN[\s\S]*exit 1\n\}\n$/, ['  exit 1\n}', '  exit 0\n}']],
    ['a Mac that stays too busy ends in exit 75, its own code', /too_busy\(\) \{[^\n]*exit 75/, ['exit 75; }', 'exit 0; }']],
    ['it waits for the load before each start', /for START in 1 2; do\n    wait_quiet/, ['do\n    wait_quiet', 'do\n    true']],
    ['a picture taken above the load ceiling gives no verdict', /\[ -n "\$BUSY" \] && too_busy/, ['[ -n "$BUSY" ] && too_busy', '[ -n "$BUSY" ] && true']],
    ['a crash report found while busy is named in that line', /too_busy "the load went above[^\n]*\$CRASH/, ['${CRASH:+; a crash report was found: $CRASH}', '']],
    ['the app is judged gone or not at the last picture of every start', /\[ "\$T" -eq "\$LAST" \][\s\S]*DEAD="\$DEAD \$START"/, ['DEAD="$DEAD $START"', 'true']],
    ['the last picture is judged against the launch picture', /--same "\$OUT_DIR\/first-frame\.png" "\$F"/, ['--same "$OUT_DIR/first-frame.png"', '--same "$F"']],
    ['the blank check reads the last two pictures, whichever they are', /\*" \$START@\$PREV "\*\)/, ['$START@$PREV ', '$START@12 ']],
    ['a picture that cannot be read is not a pass', /\[ -z "\$NOREAD" \]/, ['[ -z "$NOREAD" ]', 'true']],
    ['a run against another address is never recorded as a pass', /\[ -z "\$URL" \] && \{ node "\$ROOT\/tools\/launch_smoke_record\.js"/, ['[ -z "$URL" ] && { node', 'true && { node']],
  ];
  for (const [name, re, [from, to]] of rules) {
    ok(name, re.test(sh), 'missing from tools/ios_launch_smoke.sh');
    ok('  (and it goes red when the script is edited: ' + JSON.stringify(from).slice(0, 40) + ' -> ' + JSON.stringify(to).slice(0, 24) + ')', sh.includes(from) && !re.test(sh.split(from).join(to)), 'the edit left the rule green, or the text is not in the script');
  }
  console.log(bad ? 'SCREEN-PLAIN: FAIL' : 'SCREEN-PLAIN: PASS');
  process.exit(bad ? 1 : 0);
}

if (require.main === module) {
  const arg = process.argv[2];
  if (arg === '--self-test') selfTest();
  else if (arg === '--same') {
    try {
      const r = same(fs.readFileSync(process.argv[3]), fs.readFileSync(process.argv[4]));
      console.log((r.same ? 'same ' : 'differs ') + r.share.toFixed(4));
      process.exit(r.same ? 1 : 0);
    } catch (e) { console.error('cannot compare: ' + e.message); process.exit(2); }
  }
  else if (!arg) { console.error('usage: node tools/screen_plain.js <file.png> | --self-test'); process.exit(2); }
  else {
    try {
      const r = analyze(fs.readFileSync(arg));
      console.log((r.plain ? 'plain ' : 'real ') + r.share.toFixed(4) + ' colour ' + r.colour.join(','));
      process.exit(r.plain ? 1 : 0);
    } catch (e) { console.error('cannot read ' + arg + ': ' + e.message); process.exit(2); }
  }
}
module.exports = { analyze, same };
