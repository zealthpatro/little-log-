#!/usr/bin/env node
/* Pictures of every Album tab, the Add sheet, the studio, the Done sheet and a monthly card, at 390 and
 * 320px, light and dark, for comparing with the design boards. It serves the repo that holds this file.
 *
 *   node tools/album_shots.js <out-dir> [390-light,320-dark,...]
 */
'use strict';
const path = require('path'), fs = require('fs'), cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const puppeteer = require('puppeteer-core');
const dl = require('./gate_downloads');
const { NOW, SEED, SEEN, PHOTO_IDS, CLOCK } = require('./album_fixture');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const OUT = process.argv[2];
if (!OUT) { console.error('usage: node tools/album_shots.js <out-dir> [390-light,320-dark,...]'); process.exit(64); }
const only = process.argv[3] ? process.argv[3].split(',') : null;
const PORT = 20000 + Math.floor(Math.random() * 12000), BASE = 'http://127.0.0.1:' + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = cp.spawn(process.execPath, [path.join(ROOT, 'tools/serve.js')], { env: Object.assign({}, process.env, { PORT: String(PORT) }), stdio: 'ignore' });
  const errs = [];
  let browser, taken = 0;
  try {
    await sleep(900);
    // The app's own illustrations stand in for a family's photos.
    const art = fs.readdirSync(path.join(ROOT, 'app/journey-art')).filter((n) => /^(0[5-9]\d|1\d\d)_/.test(n));
    browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', protocolTimeout: 600000,
      args: ['--no-sandbox', '--hide-scrollbars'], downloadBehavior: dl.downloadBehavior() });
    for (const [w, h] of [[390, 844], [320, 640]]) for (const mode of ['light', 'dark']) {
      const tag = w + '-' + mode;
      if (only && !only.includes(tag)) continue;
      const page = await browser.newPage();
      page.on('pageerror', (e) => errs.push(tag + ': ' + e.message));
      await page.setViewport({ width: w, height: h, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: mode }]);
      await page.evaluateOnNewDocument(CLOCK, NOW);
      await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
      await page.evaluate((s, seen) => {
        localStorage.clear();
        localStorage.setItem('little-log-v1', JSON.stringify(s));
        localStorage.setItem('cubby-quick-uid', 'local');
        localStorage.setItem('cubby-seen-local', JSON.stringify(seen));
      }, SEED, SEEN);
      await page.reload({ waitUntil: 'networkidle2', timeout: 60000 });
      await sleep(1500);
      await page.evaluate(async (ids, files) => {
        await Promise.all(ids.map((id, i) => new Promise((res) => {
          const im = new Image();
          im.onload = () => {
            const c = document.createElement('canvas'); c.width = 600; c.height = 750; const x = c.getContext('2d');
            x.fillStyle = ['#F3E6D0', '#E5EBDD', '#F2DFDC', '#DEE6F0'][i % 4]; x.fillRect(0, 0, 600, 750);
            const r = Math.min(600 / im.naturalWidth, 750 / im.naturalHeight);
            x.drawImage(im, (600 - im.naturalWidth * r) / 2, (750 - im.naturalHeight * r) / 2, im.naturalWidth * r, im.naturalHeight * r);
            PhotoStore.map[id] = c.toDataURL('image/jpeg', 0.85); res();
          };
          im.onerror = () => res(); im.src = 'journey-art/' + files[(i * 7 + 3) % files.length];
        })));
      }, PHOTO_IDS, art);
      const shot = async (name) => { await sleep(500); await page.screenshot({ path: path.join(OUT, tag + '-' + name + '.png') }); taken++; };
      const tab = (t) => page.evaluate((x) => { closeSheet(); photoEditor = null; albumFilter = 'all'; momentsBrowseOpen = false; albumTab = x; go('album'); render(); document.getElementById('scroll').scrollTo(0, 0); }, t);
      const down = () => page.evaluate(() => { const s = document.getElementById('scroll'); s.scrollTo(0, s.scrollHeight); });
      await tab('photos'); await shot('1-photos'); await down(); await shot('1b-photos-end');
      await tab('milestones'); await shot('2-moments'); await down(); await shot('2b-moments-end');
      await tab('memories'); await shot('3-keepsakes'); await down(); await shot('3b-keepsakes-end');
      await tab('photos'); await page.evaluate(() => openAlbumAdd()); await shot('4-add');
      await page.evaluate(() => { closeSheet(); makeMomentFromPhoto(PhotoStore.map.ph_studio, 'First smile', Date.now()); });
      await sleep(900);
      for (const t of ['Look', 'Adjust', 'Frame', 'Words', 'Stickers']) { await page.evaluate((x) => setStudioTool(x), t); await shot('5-studio-' + t); }
      await page.evaluate(() => savePhoto()); await sleep(900); await shot('6-done');
      await page.evaluate(() => { closeSheet(); albumTab = 'memories'; render(); openMemoryCard(7); }); await sleep(2000); await shot('7-card');
      await page.close();
    }
  } finally {
    if (browser) await browser.close();
    srv.kill();
  }
  console.log(taken + ' pictures in ' + OUT + '; page errors: ' + (errs.length ? errs.join(' | ') : 'none'));
  process.exit(errs.length || !taken ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
