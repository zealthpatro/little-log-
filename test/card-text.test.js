/* The words Cubby draws on a photo must never sit on each other, run off the picture, or (below a framed
 * photo) climb back onto it. A square card drew its date across the bottom of the name (25 Dec 2026).
 *
 * This measures ink, not layout numbers: every fillText the composer makes is drawn again on its own
 * canvas, and the painted pixels are what get compared. The same composer makes the studio preview and
 * the saved file, so one measurement covers both.
 *
 *   node test/card-text.test.js <base-url>
 *
 * Fictional family, canvas-made pictures.
 */
'use strict';
const path = require('path');
const puppeteer = require(path.join(__dirname, '..', 'tools', 'node_modules', 'puppeteer-core'));
const dl = require('../tools/gate_downloads');
const { NOW, SEED, SEEN, CLOCK } = require('../tools/album_fixture');

const BASE = (process.argv[2] && /^https?:/.test(process.argv[2]) ? process.argv[2] : 'http://localhost:8080').replace(/\/$/, '');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 700) : '')); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TITLES = ['', 'Morning', 'Morning in the sun', 'Our very first morning at grandma and grandpa by the sea', "Baby's first giggly day", 'First bath \u{1F6C1}'];
const FONTS = ['Fraunces', 'Playfair Display', 'Poppins', 'Caveat'];
const SHAPES = [['tall', 960, 1200], ['square', 1080, 1080], ['wide', 1600, 900]];

/* Runs in the page. */
function install() {
  const real = CanvasRenderingContext2D.prototype.fillText;
  const inkOf = (ctx, text, x, y) => {
    const m = ctx.measureText(text), pad = 12;
    const left = Math.floor(x - m.actualBoundingBoxLeft - pad), top = Math.floor(y - m.actualBoundingBoxAscent - pad);
    const w = Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight + pad * 2) + 2, h = Math.ceil(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent + pad * 2) + 2;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.font = ctx.font; g.textAlign = ctx.textAlign; g.textBaseline = ctx.textBaseline; g.fillStyle = '#000';
    real.call(g, text, x - left, y - top);
    const d = g.getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) if (d[(py * w + px) * 4 + 3] > 60) {
      if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
    }
    const px_ = +(/([\d.]+)px/.exec(ctx.font) || [0, 0])[1];
    return x1 < 0 ? null : { text, px: px_, x0: left + x0, y0: top + y0, x1: left + x1 + 1, y1: top + y1 + 1 };
  };
  /* Draw, then report every pair of words that touch, every word off the canvas, and every framed word over the photo. */
  window.__measure = (draw, below) => {
    const canvas = document.createElement('canvas'), calls = [];
    let photoBottom = 0;
    const rect = window.roundRect;
    window.roundRect = function (ctx, x, y, w, h) { if (ctx.canvas === canvas && !photoBottom) photoBottom = y + h; return rect.apply(this, arguments); };
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
      if (this.canvas === canvas && String(text).trim()) { const k = inkOf(this, String(text), x, y); if (k) calls.push(k); }
      return real.apply(this, arguments);
    };
    try { draw(canvas); } finally { CanvasRenderingContext2D.prototype.fillText = real; window.roundRect = rect; }
    const W = canvas.width, H = canvas.height, GAP = 2, bad = [];
    for (let i = 0; i < calls.length; i++) {
      const a = calls[i];
      if (a.x0 < 0 || a.x1 > W || a.y0 < 0 || a.y1 > H) bad.push('off the picture: ' + a.text);
      if (below === 'card' && photoBottom && a.y0 < photoBottom) bad.push('over the photo: ' + a.text);
      if (below === 'polaroid') { const iw = 540, edge = H - Math.round(iw * 0.04) - Math.round(iw * 0.16); if (a.y0 < edge) bad.push('over the photo: ' + a.text); }
      for (let j = i + 1; j < calls.length; j++) {
        const b = calls[j];
        if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 + GAP && b.y0 < a.y1 + GAP) bad.push(a.text + ' x ' + b.text);
      }
    }
    return { bad, words: calls.map((c) => c.text).join(' '), n: calls.length, sizes: calls.map((c) => [c.text, c.px]) };
  };
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], downloadBehavior: dl.downloadBehavior() });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.evaluateOnNewDocument(CLOCK, NOW);
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
  await page.evaluate((s, seen) => {
    localStorage.clear();
    localStorage.setItem('little-log-v1', JSON.stringify(s));
    localStorage.setItem('cubby-quick-uid', 'local');
    localStorage.setItem('cubby-seen-local', JSON.stringify(seen));
  }, SEED, SEEN);
  await page.reload({ waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(1500);
  await page.evaluate(install);
  await page.evaluate(async () => {
    await Promise.all(['Fraunces', 'Playfair Display', 'Poppins', 'Caveat', 'Nunito Sans'].flatMap((f) => [400, 600, 700, 800].map((w) => document.fonts.load(w + ' 40px "' + f + '"').catch(() => null))));
    const c = document.createElement('canvas'); c.width = 960; c.height = 1200; const x = c.getContext('2d'); x.fillStyle = '#9ab'; x.fillRect(0, 0, 960, 1200);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    loadPhoto({ files: [new File([blob], 'a.jpg', { type: 'image/jpeg' })] });
  });
  await page.waitForFunction(() => typeof photoEditor !== 'undefined' && photoEditor && photoEditor.img, { timeout: 20000 });

  const control = await page.evaluate(() => window.__measure((c) => { c.width = 540; c.height = 300; const x = c.getContext('2d'); x.font = '40px serif'; x.textAlign = 'center'; x.fillText('Name', 270, 100); x.fillText('Date', 270, 110); x.fillText('Gone', 4, 200); }));
  ok('the measure sees a staged overlap and a staged word off the edge', control.bad.includes('Name x Date') && control.bad.includes('off the picture: Gone'), control.bad);

  const run = (name, cases) => page.evaluate(async (name, cases) => {
    const found = []; let lost = []; const small = [];
    for (const c of cases) {
      const img = new Image(), k = document.createElement('canvas'); k.width = c.shape[1]; k.height = c.shape[2];
      const x = k.getContext('2d'); x.fillStyle = '#9ab'; x.fillRect(0, 0, k.width, k.height); img.src = k.toDataURL('image/jpeg', 0.8); await img.decode();
      const b = activeBaby(); const birth = b.birth; if (c.newborn) b.birth = now() - 5 * 86400000;
      Object.assign(photoEditor, { img, cutout: false, captionText: c.title, format: c.format, template: c.template || 'classic', font: c.font || 'Fraunces',
        frame: c.frame || 'Cream', stamp: c.stamp || 'none', stampPos: 'bl', stampTone: 'light', stickers: [], decor: 'none', char: 'none' });
      const r = window.__measure((canvas) => composeAny(canvas, 540), c.below);
      b.birth = birth;
      const tag = [c.title || '(none)', c.font, c.format === 'orig' ? c.shape[0] : c.format, c.newborn ? 'newborn' : ''].filter(Boolean).join(' | ');
      if (r.bad.length) found.push(tag + ': ' + r.bad.slice(0, 2).join('; '));
      /* every word of her title is on the picture, however many lines it took */
      const drawn = r.words.toLowerCase();
      /* and it is still a title: on a 540px card a short one stays near its 42px, a long one never goes below 24px */
      if (c.title && c.format !== 'orig' && c.template === 'classic') {
        const short = c.title.length <= 24, floor = 540 * (short ? 0.068 : 0.045);
        const px = Math.min(...r.sizes.filter(([t]) => c.title.toLowerCase().includes(t.toLowerCase()) && t.length > 3).map(([, s]) => s));
        if (!(px >= floor)) small.push(tag + ': ' + px + 'px, wants ' + Math.round(floor));
      }
      if (c.title && !c.title.toLowerCase().split(' ').every((w) => drawn.includes(w))) lost.push(tag);
    }
    return { found, lost, small };
  }, name, cases);

  const lostAll = [];
  const row = async (name, cases) => {
    const r = await run(name, cases);
    lostAll.push(...r.lost.map((t) => name + ': ' + t));
    if (name === 'card, classic') ok('her title is still title-sized on a card', r.small.length === 0, { count: r.small.length, first: r.small.slice(0, 4) });
    ok(name + ' (' + cases.length + ' pictures): no words touch or leave their place', r.found.length === 0, { count: r.found.length, first: r.found.slice(0, 3) });
  };
  const cardShape = SHAPES[0];
  for (const template of ['classic', 'big', 'birthday', 'stats']) {
    const cases = [];
    for (const format of ['square', 'portrait', 'story']) for (const font of FONTS) for (const title of TITLES) cases.push({ format, template, font, title, shape: cardShape, below: 'card' });
    for (const format of ['square', 'story']) cases.push({ format, template, font: 'Fraunces', title: '', shape: cardShape, below: 'card', newborn: true });
    await row('card, ' + template, cases);
  }
  await row('polaroid frame', SHAPES.flatMap((shape) => TITLES.map((title) => ({ format: 'orig', frame: 'Polaroid', title, shape, below: 'polaroid' }))));
  for (const stamp of ['minimal', 'corner', 'badge', 'ribbon', 'arc', 'month']) {
    const cases = SHAPES.flatMap((shape) => TITLES.map((title) => ({ format: 'orig', stamp, title, shape })));
    for (const shape of SHAPES) cases.push({ format: 'orig', stamp, title: '', shape, newborn: true });
    await row('stamp, ' + stamp, cases);
  }
  ok('every word of her title is drawn, in every layout that shows it', lostAll.length === 0, { count: lostAll.length, first: lostAll.slice(0, 4) });
  ok('no page errors', errs.length === 0, errs.slice(0, 4));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
