#!/usr/bin/env node
/* The birth poster is printed and framed, so what is wrong on it stays wrong on a wall.
 *
 * Two defects shipped (28 Nov 2026). A full name was drawn over the short one: the second line sat a
 * fixed 34 units under the first, which is less than the tail of a "y" or a "p" in a 132px hand.
 * And a poster made with a name and a birthday, which is all saveBaby asks for and so the common
 * case in the first weeks, saved "AT", "WEIGHING" and "MEASURING" over three faded icons with
 * nothing in them, under a sheet that promises the placeholders are never on the saved poster.
 *
 * This draws real posters in Chrome, records the box of every line of text, and judges them.
 * The absence checks each have a companion that makes the same matcher find the thing.
 *
 *   node tools/gates.js --only=poster-layout            (starts its own server)
 *   POSTER_DUMP=<dir> node tools/poster_layout_check.js <base-url>   also writes each poster as a PNG
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const dl = require('./gate_downloads');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2];
if (!BASE) {
  console.error('Pass the base URL of the server for THIS tree, or run: node tools/gates.js --only=poster-layout');
  process.exit(2);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

const SEED = {
  babies: [{ id: 'b1', name: 'Robin', birth: new Date(2026, 8, 24, 12, 0).getTime(), sex: 'F', routines: [], doctors: [], allergies: [] }],
  activeBabyId: 'b1', events: [], illnesses: [],
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, log: 1, album: 1, health: 1, welcome: 1 } },
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, pregnancy: null, notes: [],
};

/* Born on a fixed day. `at` is built in the page, so 08:00 is the same local placeholder saveBaby
   writes whatever time zone the machine is in. */
const CASES = {
  full: { at: [3, 12], baby: { name: 'Poppy', fullName: 'Poppy Jane Whitfield', birthWeight: '3.4 kg', birthLength: '50 cm', place: 'Rosie Hospital', parents: 'Sam and Alex' } },
  bare: { at: [8, 0], baby: { name: 'Robin' } },
  noTime: { at: [8, 0], baby: { name: 'Robin', birthWeight: '3.4 kg', birthLength: '50 cm' } },
  // A long full name, with every closing line filled in under it.
  longName: { at: [3, 12], baby: { name: 'Max', fullName: 'Maximilian Alexander Jeremy Montgomery-Fitzwilliam Peyton-Ypres', birthWeight: '3.4 kg', birthLength: '50 cm',
    place: 'Rosie Hospital', town: 'Cambridge', headCirc: '35 cm', blood: 'O+', parents: 'Sam and Alex' } },
};
const OPTIONAL = ['fullName', 'birthWeight', 'birthLength', 'place', 'town', 'parents', 'headCirc', 'blood', 'sign', 'birthTimeSet'];

async function drawPoster(page, def, preview) {
  return page.evaluate(async (d, isPreview, optional) => {
    await Promise.all(['700 132px Caveat', 'italic 400 40px Fraunces', '700 96px Fraunces', '500 38px Fraunces',
      '600 30px "Nunito Sans"', '800 24px "Nunito Sans"'].map((f) => document.fonts.load(f)));
    await loadPosterArt(); await loadKsArt();
    const b = activeBaby();
    optional.forEach((k) => { delete b[k]; });
    Object.assign(b, d.baby, { birth: new Date(2026, 8, 24, d.at[0], d.at[1]).getTime() });
    openBirthPoster();
    const c = document.createElement('canvas');
    const texts = []; let faded = 0, picture = null;
    const P = CanvasRenderingContext2D.prototype, fillText = P.fillText, drawImage = P.drawImage;
    P.fillText = function (t, x, y) {
      if (this.canvas === c) {
        const m = this.measureText(t), tr = this.getTransform();
        texts.push({ t: String(t), x: (x - m.actualBoundingBoxLeft) * tr.a + tr.e, y: (y - m.actualBoundingBoxAscent) * tr.d + tr.f,
          w: (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) * tr.a, h: (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) * tr.d });
      }
      return fillText.apply(this, arguments);
    };
    P.drawImage = function (...a) {
      if (this.canvas === c) {
        if (Math.abs(this.globalAlpha - 0.35) < 0.001) faded++; // only an empty slot's icon is drawn this faint
        if (a[0] === _posterArt['animal_' + posterStyle().k]) picture = { x: a[1], y: a[2], w: a[3], h: a[4] };
      }
      return drawImage.apply(this, a);
    };
    try { composePoster(c, 1, isPreview); } finally { P.fillText = fillText; P.drawImage = drawImage; }
    const born = new Date(b.birth);
    const loaded = (fam) => [...document.fonts].some((f) => f.family.replace(/["']/g, '') === fam && f.status === 'loaded');
    return {
      texts, faded, picture, W: c.width, H: c.height, png: c.toDataURL('image/png'),
      weekday: born.toLocaleDateString(undefined, { weekday: 'long' }).toUpperCase(),
      fonts: ['Caveat', 'Fraunces', 'Nunito Sans'].filter((f) => !loaded(f)),
      artReady: ['icon_cal', 'icon_clock', 'icon_scale', 'icon_tape'].every((k) => _posterArt[k] && _posterArt[k].naturalWidth > 0),
    };
  }, def, preview, OPTIONAL);
}

const overlaps = (texts) => {
  const out = [];
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const a = texts[i], b = texts[j];
    const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    if (ix > 1 && iy > 1) out.push([a.t, b.t, Math.round(iy)]);
  }
  return out;
};
const said = (r, word) => r.texts.filter((x) => x.t === word);
const labels = (r) => ['AT', 'WEIGHING', 'MEASURING'].filter((w) => said(r, w).length);
const centre = (box) => box.x + box.w / 2;

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'], downloadBehavior: dl.downloadBehavior() });
  const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
  await page.evaluate((s) => {
    localStorage.setItem('cubby-quick-uid', 'local');
    localStorage.setItem('little-log-v1', JSON.stringify(s));
    localStorage.setItem('cubby-seen-local', '{}');
  }, SEED);
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(1400);

  const shots = {};
  for (const name of Object.keys(CASES)) {
    for (const mode of ['saved', 'preview']) {
      const r = await drawPoster(page, CASES[name], mode === 'preview');
      shots[name + '-' + mode] = r;
      if (process.env.POSTER_DUMP) {
        fs.mkdirSync(process.env.POSTER_DUMP, { recursive: true });
        fs.writeFileSync(path.join(process.env.POSTER_DUMP, name + '-' + mode + '.png'), Buffer.from(r.png.split(',')[1], 'base64'));
      }
    }
  }

  console.log('\n1. the drawing under test is the real one');
  const any = shots['full-saved'];
  ok('the three poster typefaces loaded, so the boxes are the real ones', any.fonts.length === 0, any.fonts);
  ok('the four painted icons loaded', any.artReady === true);

  console.log('\n2. no line of text is drawn over another');
  for (const key of Object.keys(shots)) ok(key, overlaps(shots[key].texts).length === 0, overlaps(shots[key].texts));
  ok('and the full name is still on the poster', said(shots['full-saved'], 'Poppy Jane Whitfield').length === 1);
  const MARGIN = 34; // the poster's own inner border
  const off = [].concat(...Object.keys(shots).map((k) => shots[k].texts.filter((t) => t.x < MARGIN || t.x + t.w > shots[k].W - MARGIN || t.y < MARGIN || t.y + t.h > shots[k].H - MARGIN)
    .map((t) => [k, t.t, Math.round(t.x), Math.round(t.x + t.w)])));
  ok('every line of text stays inside the poster, a long full name too', off.length === 0, off);
  ok('and that long name is drawn whole', said(shots['longName-saved'], CASES.longName.baby.fullName).length === 1);
  // With the decorations on, the cloud ends 227 units in and the balloons start 975 in.
  const long = said(shots['longName-saved'], CASES.longName.baby.fullName)[0];
  ok('and sits between the cloud and the balloons, not across them', !!long && long.x >= 227 && long.x + long.w <= 975, long && [Math.round(long.x), Math.round(long.x + long.w)]);

  console.log('\n3. a saved poster has no label without a value');
  const full = shots['full-saved'], bare = shots['bare-saved'], bareP = shots['bare-preview'], noTime = shots['noTime-saved'];
  ok('all details: the matcher finds all three labels', labels(full).length === 3, labels(full));
  ok('name and birthday only: none of the three', labels(bare).length === 0, labels(bare));
  ok('and no faded icon standing in an empty slot', bare.faded === 0, bare.faded);
  ok('the preview keeps its three waiting slots', labels(bareP).length === 3 && bareP.faded === 3, [labels(bareP), bareP.faded]);
  ok('weight and length but no time: only "AT" is left out', labels(noTime).join() === 'WEIGHING,MEASURING', labels(noTime));

  console.log('\n4. what is there sits in the middle, not in a corner of an empty grid');
  const dateLabel = (r) => r.texts.find((x) => x.t.indexOf(r.weekday) === 0);
  ok('name and birthday only: the date is drawn', !!dateLabel(bare) && said(bare, '24').length === 1 && said(bare, '2026').length === 1, bare.texts.map((x) => x.t));
  ok('and it is centred', !!dateLabel(bare) && Math.abs(centre(dateLabel(bare)) - bare.W / 2) < 3, dateLabel(bare) && centre(dateLabel(bare)));
  const m = said(noTime, 'MEASURING')[0], w = said(noTime, 'WEIGHING')[0], d = dateLabel(noTime);
  ok('three facts: date and weight share a row', !!(d && w) && Math.abs(d.y - w.y) < 6 && centre(d) < noTime.W / 2 && centre(w) > noTime.W / 2, [d, w]);
  ok('and the third is centred under them', !!(m && w) && m.y > w.y + 100 && Math.abs(centre(m) - noTime.W / 2) < 3, m && centre(m));
  ok('name and birthday only: the picture takes the room the empty rows left', !!(bare.picture && bareP.picture) && bare.picture.h > bareP.picture.h + 100, [bare.picture, bareP.picture]);
  // The animals are 640px paintings and the print export is 2.8 times this canvas.
  ok('but is never stretched past two and a half times its painting', !!bare.picture && bare.picture.w * 2.8 / 640 <= 2.5, bare.picture && Math.round(bare.picture.w * 2.8 / 640 * 100) / 100);
  const above = Math.max(...bare.texts.filter((t) => bare.picture && t.y < bare.picture.y).map((t) => t.y + t.h));
  const below = Math.min(...bare.texts.filter((t) => bare.picture && t.y > bare.picture.y + bare.picture.h).map((t) => t.y));
  ok('and sits midway between the facts above it and the lines below', !!bare.picture && Math.abs(bare.picture.y + bare.picture.h / 2 - (above + below) / 2) < 60, bare.picture && Math.round(bare.picture.y + bare.picture.h / 2 - (above + below) / 2));
  const buried = Object.keys(shots).filter((k) => !shots[k].picture || shots[k].texts.some((t) => overlaps([t, Object.assign({ t: 'picture' }, shots[k].picture)]).length));
  ok('and the picture is on every poster, clear of every line of text', buried.length === 0, buried);
  ok('with all four, the two-by-two layout is unchanged', said(full, 'AT').length === 1 && Math.abs(centre(said(full, 'AT')[0]) - full.W * 0.70) < 3);

  ok('no page error', errs.length === 0, errs);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
