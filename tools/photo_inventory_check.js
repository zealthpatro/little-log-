/* The export and the photos deletion work from one inventory of the family's photos (09, Dec 2026).
 *
 * The export embedded the gallery, avatars and entry photos only, so a milestone's picture (its id in the file,
 * its bytes not) and a scrapbook moment's were missing from the copy a family keeps. Deleting "Photos & keepsakes"
 * went through the gallery and avatars only, and a milestone's picture and a food photo stayed. Both now walk one
 * inventory: every place the family's record names a photo. Her pregnancy media is hers, outside both.
 *
 * Drives the REAL app (local e2e page). A family with: a gallery photo that is also the baby's avatar, a
 * milestone-only picture, a food photo, an old activity photo, a scrapbook moment, a relationship picture, one
 * record whose bytes are not on the phone, and a pregnancy moment's private photo.
 *   1  the exported file, opened on its own: every photo the family's record names is in it once, the one with no
 *      bytes is named as missing, and nothing of her pregnancy media is in it
 *   2  an export while older entries are still loading makes no file and says why
 *   3  deleting photos: every picture goes from every record, the records themselves (milestone, feed, moment) stay
 *      with their words, the bytes of each are deleted once, her pregnancy media stays; a second export has none
 *
 *   PORT=8123 node tools/serve.js &
 *   node tools/photo_inventory_check.js http://localhost:8123
 */
'use strict';
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const dl = require(__dirname + '/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

const DAY = 86400000;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const FAMILY = ['ph-gallery', 'ph-milestone', 'ph-food', 'ph-activity-old', 'ph-moment', 'ph-rel'];
const PREG = 'ph-preg-scan', MISSING = 'ph-no-bytes';

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.setViewport({ width: 390, height: 900 });
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
  await page.evaluate(() => localStorage.setItem('cubby-quick-uid', 'local'));
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof exportData === 'function', { timeout: 20000 });
  await sleep(600);

  const load = () => page.evaluate((D, P) => {
    try { closeSheet(); } catch (e) {}
    const now = Date.now();
    Object.assign(state, {
      babies: [{ id: 'b1', name: 'Wren', birth: now - 300 * D, sex: 'F', routines: [], allergies: [], avatarPhotoId: 'ph-gallery' }], activeBabyId: 'b1',
      photos: [{ id: 'g1', babyId: 'b1', photoId: 'ph-gallery', at: now - 2 * D }],
      milestones: [{ id: 'm1', babyId: 'b1', key: 'custom-1', title: 'First beach day', cat: 'Custom', achievedAt: now - 3 * D, note: 'sandy toes', photoId: 'ph-milestone' },
        { id: 'm2', babyId: 'b1', key: 'custom-2', title: 'First snow', cat: 'Custom', achievedAt: now - 4 * D, note: '', photoId: 'ph-no-bytes' }],
      events: [{ id: 'e1', type: 'feed', method: 'solids', babyId: 'b1', notes: 'Mango', time: now - 1 * D, photoId: 'ph-food' },
        { id: 'e2', type: 'activity', babyId: 'b1', activity: 'park', time: now - 200 * D, photoId: 'ph-activity-old' }],
      journey: { saved: { b1: { 'first-smile': { photoId: 'ph-moment', note: 'at the window', date: '2026-09-01', at: now - 90 * D } } },
        rel: { b1: [{ id: 'r1', relation: 'grandma', label: 'Grandma', photoId: 'ph-rel', at: now - 30 * D }] } },
      pregnancy: { id: 'p1', ownerUid: 'local', stage: 'expecting', dueDate: now + 100 * D, moments: [{ id: 'pm1', week: 12, photoId: P, note: 'scan', at: now - 10 * D }] }
    });
    window.cubbyHistoryPending = false;
    persist();
  }, DAY, PREG);
  // Every photo but MISSING has its bytes on this phone.
  const bytesIn = () => page.evaluate((F, P, b64) => { PhotoStore.map = {}; F.concat([P]).forEach((id) => { PhotoStore.map[id] = b64 + '#' + id; }); }, FAMILY, PREG, PNG);
  /* The file the export makes, read back on its own (saveFile is the app's one way out; it is caught here). */
  const exported = () => page.evaluate(async () => {
    window.__file = null;
    const save0 = saveFile;
    saveFile = function (href, name) { window.__file = { href, name }; };
    try { exportData(); } finally { saveFile = save0; }
    if (!window.__file) return null;
    const text = await fetch(window.__file.href).then((r) => r.text());
    return { name: window.__file.name, text, toast: ((document.getElementById('toast') || {}).textContent || '').trim() };
  });

  console.log('\n1. the exported file');
  {
    await load(); await bytesIn();
    const f = await exported();
    ok('(a file was made)', !!f, f);
    const j = f ? JSON.parse(f.text) : {};
    const ids = Object.keys(j.photoData || {});
    ok('every photo the family\'s record names is in it', FAMILY.every((id) => ids.indexOf(id) >= 0), { missing: FAMILY.filter((id) => ids.indexOf(id) < 0), ids });
    ok('each once, with its bytes', ids.length === new Set(ids).size && FAMILY.every((id) => typeof j.photoData[id] === 'string' && j.photoData[id].indexOf('data:image/') === 0));
    ok('the record with no bytes on this phone is named as missing, not left out without a word', Array.isArray(j.photoMissing) && j.photoMissing.indexOf(MISSING) >= 0, j.photoMissing);
    ok('nothing of her pregnancy media is in it', ids.indexOf(PREG) < 0 && f.text.indexOf('#' + PREG) < 0);
    ok('the milestone in the file names a photo that the file holds', (j.milestones || []).filter((m) => m.photoId === 'ph-milestone').length === 1 && !!j.photoData['ph-milestone']);
  }

  console.log('\n2. an export while older entries are still loading');
  {
    await load(); await bytesIn();
    await page.evaluate(() => { window.cubbyHistoryPending = true; const t = document.getElementById('toast'); if (t) t.textContent = ''; });
    const f = await page.evaluate(() => {
      window.__file = null; const save0 = saveFile; saveFile = function (href, name) { window.__file = { href, name }; };
      try { exportData(); } finally { saveFile = save0; }
      return { made: !!window.__file, toast: ((document.getElementById('toast') || {}).textContent || '').trim() };
    });
    ok('makes no file', f.made === false, f);
    ok('and says why', /Still loading older entries/.test(f.toast), f.toast);
    await page.evaluate(() => { window.cubbyHistoryPending = false; });
  }

  console.log('\n3. deleting photos');
  {
    await load(); await bytesIn();
    const r = await page.evaluate(() => {
      const dels = [];
      const del0 = PhotoStore.del;
      PhotoStore.del = function (id) { dels.push(id); return del0.apply(PhotoStore, arguments); };
      try { executeScopedDelete({ photos: true }); } finally { PhotoStore.del = del0; }
      return {
        dels,
        // The test's own walk, not the product's helper, so it grades an old tree too.
        inventory: (function () {
          const ids = []; const skip = { pregnancy: 1, pregnancyArchive: 1 };
          (function walk(v, top) {
            if (!v || typeof v !== 'object') return;
            for (const k of Object.keys(v)) {
              if (top && skip[k]) continue;
              if ((k === 'photoId' || k === 'avatarPhotoId') && typeof v[k] === 'string' && v[k]) ids.push(v[k]);
              else walk(v[k], false);
            }
          })(state, true);
          return ids;
        })(),
        milestones: state.milestones.map((m) => ({ title: m.title, note: m.note, photoId: m.photoId })),
        events: state.events.map((e) => ({ id: e.id, notes: e.notes || e.activity, photoId: e.photoId || null })),
        moment: JSON.parse(JSON.stringify(state.journey.saved.b1['first-smile'])),
        rel: JSON.parse(JSON.stringify(state.journey.rel.b1[0])),
        avatar: state.babies[0].avatarPhotoId || null,
        gallery: state.photos.length,
        preg: state.pregnancy.moments[0].photoId,
        pregBytes: !!PhotoStore.map['ph-preg-scan']
      };
    });
    ok('no record of the family\'s names a photo any more', r.inventory.length === 0 && !r.avatar && r.gallery === 0, r.inventory);
    ok('the milestones stay, with their words, without their picture', r.milestones.length === 2 && r.milestones[0].title === 'First beach day' && r.milestones[0].note === 'sandy toes' && r.milestones.every((m) => !m.photoId), r.milestones);
    ok('the food and activity entries stay, without their picture', r.events.length === 2 && r.events.every((e) => !e.photoId) && r.events[0].notes === 'Mango', r.events);
    ok('the scrapbook moment and the relationship picture keep their words, not their picture', !r.moment.photoId && r.moment.note === 'at the window' && !r.rel.photoId && r.rel.label === 'Grandma', { moment: r.moment, rel: r.rel });
    const want = ['ph-gallery', 'ph-milestone', 'ph-food', 'ph-activity-old', 'ph-moment', 'ph-rel', 'ph-no-bytes'];
    ok('the bytes of each are deleted, once', want.every((id) => r.dels.indexOf(id) >= 0) && r.dels.length === new Set(r.dels).size, r.dels);
    ok('her pregnancy media stays', r.preg === 'ph-preg-scan' && r.pregBytes && r.dels.indexOf('ph-preg-scan') < 0, r);
    const f = await exported();
    const j = f ? JSON.parse(f.text) : {};
    ok('a second export has no photo of the family\'s in it', f && Object.keys(j.photoData || {}).length === 0 && !(j.photoMissing || []).length, f && { ids: Object.keys(j.photoData || {}), missing: j.photoMissing });
  }

  ok('no page errors throughout', errs.length === 0, errs);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'PHOTO-INVENTORY: FAIL' : 'PHOTO-INVENTORY: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
