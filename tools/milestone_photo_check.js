/* The photo chosen for a milestone is the photo the milestone keeps, from either editor (08, Dec 2026).
 *
 * The custom moment editor showed the chosen photo, said "Moment saved" and stored the moment with no photo at all:
 * saveCustomMilestone never saved the draft's bytes. The standard editor kept the same picture. Both now share one
 * save, awaited before the moment is stored.
 *
 * Drives the REAL app (local e2e page) with a real PNG file picked through the sheet's own file input:
 *   1  a standard milestone keeps its photo
 *   2  a custom moment keeps its photo, and the timeline gets one entry for it
 *   3  after a reload the moment still names its photo
 *   4  a save that fails keeps the sheet and its photo, stores nothing and does not say saved; the second try
 *      stores one moment with the same image
 *   5  a second tap while the first save is out stores one moment
 *   6  switching to the other child while the save is out stores nothing on either child
 *   7  closing the sheet stores nothing; a moment with no photo still saves, with none
 *
 *   PORT=8123 node tools/serve.js &
 *   node tools/milestone_photo_check.js http://localhost:8123
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const dl = require(__dirname + '/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

// A real 4x4 PNG on disk, picked through the file input as a parent would.
const PNG_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-msphoto-')), 'first-beach.png');
fs.writeFileSync(PNG_FILE, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC', 'base64'));
const DAY = 86400000;
const seed = () => ({ babies: [{ id: 'b1', name: 'Wren', birth: Date.now() - 200 * DAY, sex: 'F', routines: [], allergies: [] }, { id: 'b2', name: 'Ivy', birth: Date.now() - 200 * DAY, sex: 'F', routines: [], allergies: [] }],
  activeBabyId: 'b1', events: [], meds: [], milestones: [], photos: [], vaccines: {}, illnesses: [], notes: [], timers: {} });

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.setViewport({ width: 390, height: 900 });
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
  await page.evaluate(() => localStorage.setItem('cubby-quick-uid', 'local'));
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof openCustomMilestone === 'function', { timeout: 20000 });
  await sleep(600);

  const load = () => page.evaluate((s) => { try { closeSheet(); } catch (e) {} Object.assign(state, s); persist(); }, seed());
  const pick = async () => {
    const input = await page.$('#msPhotoInput');
    await input.uploadFile(PNG_FILE);
    await page.waitForFunction(() => !!document.querySelector('#msPhotoSlot img') && !!(msDraft && msDraft.photoData), { timeout: 10000 });
  };
  const quiet = () => page.evaluate(() => { const t = document.getElementById('toast'); if (t) t.textContent = ''; });
  const said = () => page.evaluate(() => ((document.getElementById('toast') || {}).textContent || '').trim());
  const custom = (title) => page.evaluate((t) => { openCustomMilestone(); document.getElementById('cmTitle').value = t; }, title);
  const tapSave = (fn) => page.evaluate((f) => { const b = document.querySelector('#sheet button[onclick="' + f + '()"]'); if (!b) return false; b.click(); return true; }, fn);
  const settle = () => page.waitForFunction(() => !(msDraft && msDraft.saving), { timeout: 10000 }).then(() => sleep(150));
  const ms = () => page.evaluate(() => state.milestones.map((m) => ({ key: m.key, title: m.title, babyId: m.babyId, photoId: m.photoId, bytes: !!(m.photoId && /^data:image\//.test(PhotoStore.map[m.photoId] || '')) })));
  /* A save that fails, or is slow, staged at the photo store the app calls. */
  const stage = (how) => page.evaluate((h) => {
    if (!window.__set0) window.__set0 = PhotoStore.set;
    window.__setCalls = [];
    PhotoStore.set = async function (id, data) {
      window.__setCalls.push(id);
      if (h === 'fail-once' && window.__setCalls.length === 1) return { status: 'failed', reason: 'error', code: '' };
      if (h === 'slow') await new Promise((r) => setTimeout(r, 600));
      return window.__set0.apply(PhotoStore, arguments);
    };
  }, how);
  const unstage = () => page.evaluate(() => { if (window.__set0) PhotoStore.set = window.__set0; });

  console.log('\n1. a standard milestone keeps its photo');
  {
    await load();
    const key = await page.evaluate(() => MILESTONES[0].key);
    await page.evaluate((k) => openMilestone(k), key);
    await pick();
    await tapSave('saveMilestone'); await settle();
    const m = await ms();
    ok('one milestone, with the photo that was picked', m.length === 1 && m[0].key === key && !!m[0].photoId && m[0].bytes, m);
  }

  console.log('\n2. a custom moment keeps its photo');
  {
    await load();
    await custom('First time at the beach');
    await pick();
    await quiet();
    await tapSave('saveCustomMilestone'); await settle();
    const m = await ms();
    ok('one moment, with the photo that was picked', m.length === 1 && m[0].title === 'First time at the beach' && !!m[0].photoId && m[0].bytes, m);
    ok('and it says it was saved', /Moment saved/.test(await said()));
    const tl = await page.evaluate(() => state.events.filter((e) => e.type === 'milestone' && e.title === 'First time at the beach').length);
    ok('the timeline has one entry for it', tl === 1, tl);
    await page.evaluate(() => { const m = state.milestones[0]; openMilestone(m.key); });
    ok('reopened, the sheet shows that photo', await page.evaluate(() => { const i = document.querySelector('#msPhotoSlot img'); const m = state.milestones[0]; return !!i && i.getAttribute('src') === PhotoStore.map[m.photoId]; }));
    await page.evaluate(() => closeSheet());
  }

  console.log('\n3. after a reload');
  {
    const before = await ms();
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForFunction(() => typeof state !== 'undefined' && Array.isArray(state.milestones) && state.milestones.length > 0, { timeout: 20000 });
    const after = await page.evaluate(() => state.milestones.map((m) => ({ title: m.title, photoId: m.photoId })));
    ok('the moment still names its photo', after.length === 1 && !!after[0].photoId && after[0].photoId === before[0].photoId, { before, after });
  }

  console.log('\n4. a save that fails');
  {
    await load();
    await stage('fail-once');
    await custom('First swim');
    await pick();
    await quiet();
    await tapSave('saveCustomMilestone'); await settle();
    let m = await ms();
    ok('stores nothing', m.length === 0, m);
    ok('does not say saved', !/saved/i.test(await said()), await said());
    ok('the sheet and its photo are still there', await page.evaluate(() => !!document.getElementById('cmTitle') && !!document.querySelector('#msPhotoSlot img') && !!(msDraft && msDraft.photoData)));
    await tapSave('saveCustomMilestone'); await settle();
    m = await ms();
    const calls = await page.evaluate(() => window.__setCalls);
    ok('the second try stores one moment, with the photo', m.length === 1 && m[0].bytes, m);
    ok('and writes the same image, not a second one', calls.length === 2 && calls[0] === calls[1] && m[0].photoId === calls[0], { calls, m });
    await unstage();
  }

  console.log('\n5. a second tap while the save is out');
  {
    await load();
    await stage('slow');
    await custom('First tooth');
    await pick();
    await tapSave('saveCustomMilestone');
    await tapSave('saveCustomMilestone');
    await settle(); await sleep(800);
    const m = await ms();
    ok('one moment', m.length === 1 && m[0].bytes, m);
    await unstage();
  }

  console.log('\n6. the other child chosen while the save is out');
  {
    await load();
    await stage('slow');
    await custom('First word');
    await pick();
    await tapSave('saveCustomMilestone');
    await page.evaluate(() => { state.activeBabyId = 'b2'; });
    await settle(); await sleep(800);
    const m = await ms();
    ok('6 the moment is kept on the child it was started for, with its photo, not dropped', m.length === 1 && m[0].babyId === 'b1' && m[0].bytes, m);
    await unstage();
  }

  console.log('\n7. a closed sheet, and a moment with no photo');
  {
    await load();
    await custom('First steps');
    await pick();
    await page.evaluate(() => closeSheet());
    ok('closing the sheet stores nothing', (await ms()).length === 0);
    await custom('First laugh');
    await tapSave('saveCustomMilestone'); await settle();
    const m = await ms();
    ok('a moment with no photo saves, with none', m.length === 1 && m[0].photoId === null, m);
  }

  console.log('\n8. another sheet opened while the save is out');
  {
    await load();
    await stage('slow');
    await custom('First giggle');
    await pick();
    await tapSave('saveCustomMilestone');
    // While it is out: a second moment editor opens, with words of its own.
    await page.evaluate(() => { openCustomMilestone(); document.getElementById('cmTitle').value = 'Second one'; });
    await sleep(1200);
    let m = await ms();
    const other = await page.evaluate(() => ({ editor: !!document.getElementById('cmTitle'), title: (document.getElementById('cmTitle') || {}).value || null, draft: !!msDraft }));
    ok('8 the first moment is kept, with its photo', m.length === 1 && m[0].title === 'First giggle' && m[0].bytes, m);
    ok('8 the editor opened meanwhile stays open, with its words', other.editor && other.title === 'Second one' && other.draft, other);
    await page.evaluate(() => closeSheet());
    await load();
    await custom('First clap');
    await pick();
    await tapSave('saveCustomMilestone');
    await page.evaluate(() => { closeSheet(); openSheet('<h2 id="otherSheet">Something else</h2>', 'feed'); });
    await sleep(1200);
    m = await ms();
    ok('8 a sheet of another kind opened meanwhile is not closed by the late answer', await page.evaluate(() => !!document.getElementById('otherSheet') && document.getElementById('sheet').classList.contains('show')));
    ok('8 and the moment is kept', m.length === 1 && m[0].title === 'First clap' && m[0].bytes, m);
    await page.evaluate(() => closeSheet());
    await unstage();
  }

  console.log('\n9. while the save is out');
  {
    const button = (fn) => page.evaluate((f) => { const b = document.querySelector('#sheet.show [onclick="' + f + '()"]'), g = document.querySelector('#sheet.show .btn-ghost'); return b ? { text: b.textContent, off: b.disabled, photoOff: g.disabled } : null; }, fn);
    for (const [fn, open] of [['saveCustomMilestone', () => custom('First hop')], ['saveMilestone', () => page.evaluate(() => openMilestone(MILESTONES[0].key))]]) {
      await load(); await stage('slow'); await open(); await pick();
      const was = await button(fn);
      await tapSave(fn);
      const b = await button(fn);
      ok('9 ' + fn + ': the button says it is saving and the photo cannot be changed', b && b.text === 'Saving…' && b.off && b.photoOff && !was.off, { was, b });
      await settle(); await sleep(800);
      await load(); await stage('fail-once'); await open(); await pick(); await tapSave(fn); await settle(); await sleep(800);
      const c = await button(fn);
      ok('9 ' + fn + ': after one that did not save, the button is back', c && c.text === was.text && !c.off && !c.photoOff, c);
      await page.evaluate(() => closeSheet()); await unstage();
    }
  }

  ok('no page errors throughout', errs.length === 0, errs);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'MILESTONE-PHOTO: FAIL' : 'MILESTONE-PHOTO: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
