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
 *   4  a photo still used elsewhere, one family per case: the same picture as gallery photo and avatar, as a journey
 *      card, in a loss keepsake, in her pregnancy media, in another member's pregnancy record, in an archived
 *      pregnancy record. After deleting photos no record names a picture whose bytes went, and a picture that a
 *      record outside the photos scope still names keeps its bytes.
 *   6  an agreed deletion runs only on an owner's phone: on the non-owner's it waits, says who finishes it, shows as
 *      pending; with no owner left it stays pending, never runs and is never dropped; an owner's phone runs it
 *   5  deleting babies and photos together still deletes every picture; babies alone deletes the pictures only their
 *      records named; an agreed deletion while older entries are
 *      loading waits and runs once they are in; an agreed export then is kept to download, not marked done
 *
 *   PORT=8123 node tools/serve.js &
 *   node tools/photo_inventory_check.js http://localhost:8123
 *   node tools/photo_inventory_check.js http://localhost:8123 --self-test   (each planted mutant must turn its rows red)
 */
'use strict';
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const dl = require(__dirname + '/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = (process.argv[2] && process.argv[2].indexOf('--') !== 0) ? process.argv[2] : 'http://localhost:8123';
/* Planted mutants: each is the app with one guard taken out, served in place of app/index.html. Each must turn
   the named rows red, or this check could not see the failure it is here for. */
const MUTANTS = {
  'avatar-left-pointing': { from: "if(key==='avatarPhotoId') delete holder[key]; else holder[key]=null;", to: "if(key!=='avatarPhotoId') holder[key]=null;", red: ['4a'] },
  'journey-skipped': { from: 'const PHOTO_REF_SKIP={pregnancy:1, pregnancyArchive:1};', to: 'const PHOTO_REF_SKIP={pregnancy:1, pregnancyArchive:1, journey:1};', red: ['4b'] },
  'no-in-use-guard': { from: 'gone.forEach(id=>{ try{ if(!photoInUse(id)) PhotoStore.del(id); }catch(e){} });', to: 'gone.forEach(id=>{ try{ PhotoStore.del(id); }catch(e){} });', red: ['4c', '4d', '4e', '4f'] },
  'pregnancy-walked': { from: 'const PHOTO_REF_SKIP={pregnancy:1, pregnancyArchive:1};', to: 'const PHOTO_REF_SKIP={};', red: ['4c', '4d', '4e', '4f'] },
  'babies-cleared-first': { from: 'function executeScopedDelete(scope){\n', to: 'function executeScopedDelete(scope){\n  if(scope.babies&&scope.photos){ state.babies=[]; state.events=[]; state.milestones=[]; }\n', red: ['5a'] },
  'no-history-wait': { from: '  if((scope.photos||scope.babies) && historyPending()) return false;\n', to: '', red: ['5b'] },
  'babies-orphan-bytes': { from: "    theirs.forEach(id=>{ try{ if(!photoInUse(id)) PhotoStore.del(id); }catch(e){} });\n", to: '', red: ['5d'] },
  'runs-inside-history-moment': { from: "function finishAgreedSoon(){ setTimeout(finishAgreedConsents,0); }", to: 'function finishAgreedSoon(){ finishAgreedConsents(); }', red: ['7a'] },
  'export-done-regardless': { from: "  if(exportData()===false) return; // no file was made (older entries still loading): it stays ready to download\n", to: '  exportData();\n', red: ['7c'] },
  'runs-on-any-guardian': { from: "      if(!amOwner()){ if(!c.waitOwner){ c.waitOwner=true; c.agreedAt=now(); } toast(ownerRunsLine()); return; }\n", to: '', red: ['6a', '6c'] }
};
const MUT = process.env.PHOTO_INV_MUT || '';
if (process.argv.indexOf('--self-test') >= 0) {
  const { spawnSync } = require('child_process');
  let bad = 0;
  for (const name of Object.keys(MUTANTS)) {
    const r = spawnSync(process.execPath, [__filename, BASE], { env: Object.assign({}, process.env, { PHOTO_INV_MUT: name }), encoding: 'utf8', timeout: 300000 });
    const out = (r.stdout || '') + (r.stderr || '');
    const missed = MUTANTS[name].red.filter((row) => !new RegExp('^  FAIL ' + row + ' ', 'm').test(out));
    const applied = out.indexOf('(mutant ' + name + ' applied)') >= 0;
    const caught = r.status !== 0 && applied && !missed.length;
    if (!caught) bad++;
    console.log((caught ? '  ok   ' : '  FAIL ') + 'mutant ' + name + ' turns ' + MUTANTS[name].red.join(', ') + ' red' + (caught ? '' : '  (applied: ' + applied + ', exit ' + r.status + ', still green: ' + missed.join(', ') + ')'));
  }
  const plain = spawnSync(process.execPath, [__filename, BASE], { encoding: 'utf8', timeout: 300000 });
  if (plain.status !== 0) bad++;
  console.log((plain.status === 0 ? '  ok   ' : '  FAIL ') + 'the real app passes');
  console.log(bad ? 'PHOTO-INVENTORY SELF-TEST: FAIL' : 'PHOTO-INVENTORY SELF-TEST: PASS');
  process.exit(bad ? 1 : 0);
}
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
  if (MUT) {
    const m = MUTANTS[MUT]; if (!m) throw new Error('no mutant ' + MUT);
    const html = await (await fetch(BASE + '/app/index.html')).text();
    if (html.split(m.from).length !== 2) throw new Error('mutant ' + MUT + ' does not match the app once');
    const body = html.replace(m.from, m.to);
    await page.setBypassServiceWorker(true); // the service worker would answer from its own cache, past this
    await page.setRequestInterception(true);
    page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname === '/app/' || u.pathname === '/app/index.html') r.respond({ status: 200, contentType: 'text/html; charset=utf-8', body }); else r.continue(); });
    console.log('(mutant ' + MUT + ' applied)');
  }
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

  console.log('\n4. a photo still used elsewhere');
  /* One family per case. Each names one picture in two places; deleting photos must leave no record naming a
     picture whose bytes went, and a picture that a record outside the photos scope still names keeps its bytes. */
  const caseRun = (extra, X) => page.evaluate(async (D, b64, extraJson, X) => {
    try { closeSheet(); } catch (e) {}
    const now = Date.now();
    Object.assign(state, {
      babies: [{ id: 'b1', name: 'Wren', birth: now - 300 * D, sex: 'F', routines: [], allergies: [] }], activeBabyId: 'b1',
      photos: [{ id: 'g1', babyId: 'b1', photoId: X, at: now - 2 * D }],
      milestones: [], events: [], journey: { saved: {}, rel: {} }, pregnancy: null, pregnancyArchive: []
    }, JSON.parse(extraJson.split('$NOW').join(String(now))));
    window.cubbyHistoryPending = false;
    PhotoStore.map = {}; PhotoStore.map[X] = b64 + '#' + X;
    persist();
    const dels = []; const del0 = PhotoStore.del;
    PhotoStore.del = function (id) { dels.push(id); return del0.apply(PhotoStore, arguments); };
    try { executeScopedDelete({ photos: true }); } finally { PhotoStore.del = del0; }
    await new Promise((r) => setTimeout(r, 150));
    const named = JSON.stringify(state).indexOf(JSON.stringify(X)) >= 0;
    return { dels, named, bytes: !!PhotoStore.map[X], gallery: state.photos.length, s: JSON.parse(JSON.stringify(state)) };
  }, DAY, PNG, JSON.stringify(extra), X);
  {
    const X = 'ph-both';
    const r = await caseRun({ babies: [{ id: 'b1', name: 'Wren', birth: 0, sex: 'F', routines: [], allergies: [], avatarPhotoId: X }],
      milestones: [{ id: 'm1', babyId: 'b1', key: 'custom-1', title: 'Beach', cat: 'Custom', achievedAt: 1, note: 'sand', photoId: X }] }, X);
    ok('4a one picture as gallery photo, avatar and milestone: no record names it once its bytes went', !r.named && !r.bytes && r.gallery === 0 && !r.s.babies[0].avatarPhotoId && r.s.milestones[0].photoId === null, { named: r.named, bytes: r.bytes, avatar: r.s.babies[0].avatarPhotoId, ms: r.s.milestones[0] });
    ok('4a and its bytes are deleted once', r.dels.filter((d) => d === X).length === 1, r.dels);
  }
  {
    const X = 'ph-card';
    const r = await caseRun({ journey: { saved: { b1: { 'first-smile': { photoId: X, note: 'at the window', date: '2026-09-01', at: 1 } } }, rel: {} } }, X);
    ok('4b one picture as gallery photo and journey card: the card keeps its words, no record names the picture once its bytes went', !r.named && !r.bytes && r.s.journey.saved.b1['first-smile'].note === 'at the window' && !r.s.journey.saved.b1['first-smile'].photoId, { named: r.named, bytes: r.bytes, card: r.s.journey.saved.b1['first-smile'] });
  }
  {
    const X = 'ph-loss';
    const r = await caseRun({ pregnancyArchive: [{ id: 'a1', ownerUid: 'local', loss: true, endedAt: 5, moments: [{ id: 'pm1', week: 9, photoId: X, note: 'hello little one', at: 1 }] }] }, X);
    ok('4c one picture as gallery photo and loss keepsake: the keepsake still names it and its bytes stay', r.named && r.bytes && r.gallery === 0 && r.dels.indexOf(X) < 0 && r.s.pregnancyArchive[0].moments[0].photoId === X, { bytes: r.bytes, dels: r.dels, m: r.s.pregnancyArchive[0].moments[0] });
  }
  {
    const X = 'ph-scan';
    const r = await caseRun({ pregnancy: { id: 'p1', ownerUid: 'local', stage: 'expecting', dueDate: 9e12, moments: [{ id: 'pm1', week: 12, photoId: X, note: 'scan', at: 1 }] } }, X);
    ok('4d one picture as gallery photo and her pregnancy media: her moment still names it and its bytes stay', r.named && r.bytes && r.gallery === 0 && r.dels.indexOf(X) < 0 && r.s.pregnancy.moments[0].photoId === X, { bytes: r.bytes, dels: r.dels, m: r.s.pregnancy.moments[0] });
  }
  {
    const X = 'ph-partner';
    const r = await caseRun({ pregnancyArchive: [{ id: 'a2', ownerUid: 'u-partner', endedAt: 5, dueDate: 4, moments: [{ id: 'pm2', week: 20, photoId: X, note: 'theirs', at: 1 }] }] }, X);
    ok('4e one picture as gallery photo and in another member\'s pregnancy record: their record still names it and its bytes stay', r.named && r.bytes && r.gallery === 0 && r.dels.indexOf(X) < 0 && r.s.pregnancyArchive[0].moments[0].photoId === X, { bytes: r.bytes, dels: r.dels, m: r.s.pregnancyArchive[0].moments[0] });
  }
  {
    const X = 'ph-archived';
    const r = await caseRun({ milestones: [{ id: 'm1', babyId: 'b1', key: 'custom-1', title: 'Beach', cat: 'Custom', achievedAt: 1, note: '', photoId: X }],
      photos: [], pregnancyArchive: [{ id: 'a3', ownerUid: 'local', endedAt: 5, dueDate: 4, bornBabyId: 'b1', moments: [{ id: 'pm3', week: 30, photoId: X, note: 'bump', at: 1 }] }] }, X);
    ok('4f one picture on a milestone and in an archived pregnancy record: the milestone lets go, the record still names it and its bytes stay', r.bytes && r.dels.indexOf(X) < 0 && r.s.milestones[0].photoId === null && r.s.pregnancyArchive[0].moments[0].photoId === X, { bytes: r.bytes, dels: r.dels, ms: r.s.milestones[0], m: r.s.pregnancyArchive[0].moments[0] });
  }

  console.log('\n5. deleting more than photos, and deleting while older entries load');
  {
    await load(); await bytesIn();
    const r = await page.evaluate(() => {
      const dels = []; const del0 = PhotoStore.del;
      PhotoStore.del = function (id) { dels.push(id); return del0.apply(PhotoStore, arguments); };
      try { executeScopedDelete({ babies: true, photos: true }); } finally { PhotoStore.del = del0; }
      return { dels, pregBytes: !!PhotoStore.map['ph-preg-scan'] };
    });
    const want = ['ph-gallery', 'ph-milestone', 'ph-food', 'ph-activity-old', 'ph-moment', 'ph-rel', 'ph-no-bytes'];
    ok('5a babies and photos together: every picture\'s bytes are deleted, none left with nothing pointing at it', want.every((id) => r.dels.indexOf(id) >= 0) && r.pregBytes, { missing: want.filter((id) => r.dels.indexOf(id) < 0), pregBytes: r.pregBytes });
  }
  {
    await load(); await bytesIn();
    const r = await page.evaluate(() => {
      const dels = []; const del0 = PhotoStore.del;
      PhotoStore.del = function (id) { dels.push(id); return del0.apply(PhotoStore, arguments); };
      try { executeScopedDelete({ babies: true }); } finally { PhotoStore.del = del0; }
      return { dels, gallery: state.photos.length, galleryBytes: !!PhotoStore.map['ph-gallery'], moment: !!PhotoStore.map['ph-moment'], rel: !!PhotoStore.map['ph-rel'], preg: !!PhotoStore.map['ph-preg-scan'] };
    });
    const theirs = ['ph-milestone', 'ph-food', 'ph-activity-old', 'ph-no-bytes'];
    ok('5d babies alone: the pictures only their records named are deleted', theirs.every((id) => r.dels.indexOf(id) >= 0), { missing: theirs.filter((id) => r.dels.indexOf(id) < 0), dels: r.dels });
    ok('5d and a picture another record still names keeps its bytes (gallery, journey card, relationship, pregnancy)', r.galleryBytes && r.moment && r.rel && r.preg && r.dels.every((id) => theirs.indexOf(id) >= 0), r);
  }
  {
    await load(); await bytesIn();
    const r = await page.evaluate(async () => {
      window.cubbyHistoryPending = true;
      state.consents = [];
      const dels = []; const del0 = PhotoStore.del;
      PhotoStore.del = function (id) { dels.push(id); return del0.apply(PhotoStore, arguments); };
      const out = {};
      try {
        requestConsent('delete', { photos: true }, 'Photos & keepsakes');
        const c = state.consents[state.consents.length - 1];
        out.waiting = { status: c.status, gallery: state.photos.length, dels: dels.length, toast: ((document.getElementById('toast') || {}).textContent || '').trim() };
        window.cubbyHistoryPending = false;
        window.dispatchEvent(new CustomEvent('cubby-history', { detail: { state: 'complete' } }));
        await new Promise((res) => setTimeout(res, 100));
        out.after = { status: c.status, gallery: state.photos.length, dels: dels.length, toast: ((document.getElementById('toast') || {}).textContent || '').trim() };
      } finally { PhotoStore.del = del0; }
      return out;
    });
    ok('5b an agreed deletion while older entries load deletes nothing yet, is not marked done, and says so', r.waiting && r.waiting.status === 'pending' && r.waiting.gallery === 1 && r.waiting.dels === 0 && /finishes once older entries have loaded/.test(r.waiting.toast), r.waiting);
    ok('5b and runs once they are all in', r.after && r.after.status === 'done' && r.after.gallery === 0 && r.after.dels > 0 && /Deleted, as agreed/.test(r.after.toast), r.after);
  }
  {
    await load(); await bytesIn();
    const r = await page.evaluate(() => {
      window.cubbyHistoryPending = true; state.consents = [];
      window.__file = null; const save0 = saveFile; saveFile = function (href, name) { window.__file = { href, name }; };
      try { requestConsent('export', null, 'Export everything'); } finally { saveFile = save0; }
      const c = state.consents[state.consents.length - 1];
      window.cubbyHistoryPending = false;
      return { status: c.status, made: !!window.__file };
    });
    ok('5c an agreed export while older entries load makes no file and stays ready to download, not done', r.status === 'ready' && !r.made, r);
  }

  console.log('\n6. an agreed deletion runs only on an owner\'s phone');
  {
    await load(); await bytesIn();
    /* A two-guardian family seen from the non-owner's phone: the owner asked, she agrees last. */
    const r = await page.evaluate(async () => {
      const tick = () => new Promise((res) => setTimeout(res, 60));
      const me = myUid();
      const LL0 = window.LL;
      window.LL = Object.assign({}, LL0 || {}, { members: { [me]: 'partner', 'u-owner': 'owner' }, memberInfo: Object.assign({}, (LL0 && LL0.memberInfo) || {}, { 'u-owner': { name: 'Sam' } }) });
      state.guardians = [me, 'u-owner'];
      state.consents = [{ id: 'c1', type: 'delete', scope: { photos: true }, label: 'Photos & keepsakes', requestedBy: 'u-owner', requestedByName: 'Sam', at: Date.now(), approvals: ['u-owner'], status: 'pending' }];
      const dels = []; const del0 = PhotoStore.del;
      PhotoStore.del = function (id) { dels.push(id); return del0.apply(PhotoStore, arguments); };
      const out = {};
      try {
        approveConsent('c1');
        const c = state.consents[0];
        out.mine = { status: c.status, gallery: state.photos.length, dels: dels.length, toast: ((document.getElementById('toast') || {}).textContent || '').trim() };
        openConsentReview('c1');
        out.sheet = (document.getElementById('sheet') || {}).innerText || '';
        closeSheet();
        // Cubby comes back to the front on her phone: still not hers to run.
        document.dispatchEvent(new Event('visibilitychange')); await tick();
        out.again = { status: c.status, dels: dels.length };
        // The owner leaves the family before it runs: it stays agreed and visible.
        window.LL.members = { [me]: 'partner' };
        document.dispatchEvent(new Event('visibilitychange')); await tick();
        out.ownerGone = { status: c.status, dels: dels.length, kept: state.consents.length };
        // Now this phone is an owner's (the owner opens Cubby): it runs.
        window.LL.members = { [me]: 'owner', 'u-owner': 'owner' };
        document.dispatchEvent(new Event('visibilitychange')); await tick();
        out.owner = { status: c.status, gallery: state.photos.length, dels: dels.length };
      } finally { PhotoStore.del = del0; window.LL = LL0; state.guardians = []; }
      return out;
    });
    ok('6a on a non-owner\'s phone the last agreement deletes nothing and is not marked done', r.mine && r.mine.status === 'pending' && r.mine.gallery === 1 && r.mine.dels === 0, r.mine);
    ok('6a and says who finishes it', r.mine && r.mine.toast === 'Agreed. This finishes the next time Sam opens Cubby.', r.mine && r.mine.toast);
    ok('6b the agreement shows as pending, with the same words', /Agreed\. This finishes the next time Sam opens Cubby\./.test(r.sheet), r.sheet.slice(0, 200));
    ok('6c coming back to the front does not run it on her phone', r.again && r.again.status === 'pending' && r.again.dels === 0, r.again);
    ok('6d with no owner left it stays pending and visible, never run, never dropped', r.ownerGone && r.ownerGone.status === 'pending' && r.ownerGone.dels === 0 && r.ownerGone.kept === 1, r.ownerGone);
    ok('6a the non-owner\'s phone never says it was deleted', r.mine && !/Deleted/i.test(r.mine.toast), r.mine && r.mine.toast);
    ok('6e an owner\'s phone runs it', r.owner && r.owner.status === 'done' && r.owner.gallery === 0 && r.owner.dels > 0, r.owner);
  }

  console.log('\n7. when an agreed deletion runs, and an export that made no file');
  {
    await load(); await bytesIn();
    const seedC = () => page.evaluate(() => {
      const me = myUid();
      state.consents = [{ id: 'c7', type: 'delete', scope: { babies: true }, label: 'Babies', requestedBy: me, at: Date.now(), approvals: [me], status: 'pending', waitHistory: true }];
    });
    // 7a: older entries land. Edits left for old entries are put back in that same moment; the deletion waits a tick.
    await seedC();
    const a = await page.evaluate(async () => {
      window.cubbyHistoryPending = false;
      window.dispatchEvent(new CustomEvent('cubby-history', { detail: { state: 'complete' } }));
      const during = state.consents[0].status;
      await new Promise((res) => setTimeout(res, 80));
      return { during, after: state.consents[0].status };
    });
    ok('7a it does not run inside the moment older entries land (their put-back edits come right after)', a.during === 'pending', a);
    ok('7a and runs just after', a.after === 'done', a);
    // 7b: no event at all (a missed one, or a boot): it still runs on its own.
    await load(); await bytesIn(); await seedC();
    await page.evaluate(() => { window.cubbyHistoryPending = false; });
    await sleep(5000);
    const b = await page.evaluate(() => state.consents[0].status);
    ok('7b with no event at all it still runs within a few seconds', b === 'done', b);
    // 7c: an approved export downloaded while older entries are loading makes no file and stays ready.
    await load(); await bytesIn();
    const c = await page.evaluate(() => {
      const me = myUid();
      state.consents = [{ id: 'c8', type: 'export', label: 'A copy', requestedBy: me, at: Date.now(), approvals: [me], status: 'ready' }];
      window.cubbyHistoryPending = true;
      const save0 = saveFile; let saved = 0; saveFile = function () { saved++; };
      try { downloadExport('c8'); } finally { saveFile = save0; window.cubbyHistoryPending = false; }
      return { status: state.consents[0].status, saved };
    });
    ok('7c an export that made no file is not marked done', c.saved === 0 && c.status === 'ready', c);
  }

  ok('no page errors throughout', errs.length === 0, errs);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'PHOTO-INVENTORY: FAIL' : 'PHOTO-INVENTORY: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
