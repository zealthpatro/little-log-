/* The Album as the founder approved it on 24 Dec 2026: structure board S2 (Photos, Moments, Keepsakes)
 * and boards 1A to 5A. This holds the parts a parent would feel if they broke.
 *
 *   A. three tabs, Add in the header of each, the + button stays quick log
 *   B. Photos (1A): one stream by age, newest first, each photo once, never a health photo
 *   C. the studio (2A): full screen, one tool at a time, the photo stays on screen, Done then one action
 *   D. Moments (3A): two ideas that fit his age, then her moments, the library folded and in age
 *   E. Keepsakes (4A): one thing ready, filled months and this month only, each thing listed once
 *   F. cards (5A): no sparse averages, one primary button, a red delete confirm
 *   G. after a loss, Keepsakes and Next up stay quiet
 *   H. 320px, and no page errors
 *   I. the studio keeps the child it was opened for, when a widget tap makes another child active
 *
 *   node test/album-s2.test.js <base-url>      e.g. http://localhost:7812
 *
 * The clock is pinned to 29 Nov 2026, 10:30: Bo, born 20 April, is 7 months old.
 * Photos are canvas-made squares. Fictional family, no real photos.
 */
'use strict';
const path = require('path');
const puppeteer = require(path.join(__dirname, '..', 'tools', 'node_modules', 'puppeteer-core'));
const dl = require('../tools/gate_downloads');

const BASE = (process.argv[2] && /^https?:/.test(process.argv[2]) ? process.argv[2] : 'http://localhost:8080').replace(/\/$/, '');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 500) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { at, NOW, SEED, SEEN, PHOTO_IDS, CLOCK } = require('../tools/album_fixture');   // shared with tools/album_shots.js

/* Runs in the page: a browser with the share sheet, or one without it. */
function STAGE_SHARE(on) {
  Object.defineProperty(navigator, 'share', { configurable: true, value: on ? async () => {} : undefined });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: on ? () => true : undefined });
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'],
    downloadBehavior: dl.downloadBehavior() });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.evaluateOnNewDocument(CLOCK, NOW);
  // Whether a browser can share decides the word on the button, and a Linux runner cannot: stage it, never inherit it.
  await page.evaluateOnNewDocument(STAGE_SHARE, true);
  /* The theme follows the system, so pin it: a Mac in dark mode graded this file in Night while CI graded it in Day. */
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
  await page.evaluate((ids) => {
    ids.forEach((id, i) => {
      const c = document.createElement('canvas'); c.width = 480; c.height = 600; const x = c.getContext('2d');
      x.fillStyle = 'hsl(' + ((i * 47) % 360) + ',55%,62%)'; x.fillRect(0, 0, 480, 600);
      PhotoStore.map[id] = c.toDataURL('image/jpeg', 0.8);
    });
  }, PHOTO_IDS);
  const booted = await page.evaluate(() => typeof render === 'function' && !!activeBaby() && activeBaby().name);
  ok('the app booted with Bo as the active baby', booted === 'Bo', booted);

  const openTab = async (tab) => {
    await page.evaluate((t) => { closeSheet(); if (typeof photoEditor !== 'undefined') photoEditor = null; albumTab = t; go('album'); render(); }, tab);
    await sleep(250);
  };
  const sheet = () => page.evaluate(() => {
    const s = document.getElementById('sheet'), open = s.classList.contains('show');
    return { open, text: open ? s.innerText : '', buttons: open ? [...s.querySelectorAll('button')].map((b) => b.innerText.trim()).filter(Boolean) : [],
      primary: open ? [...s.querySelectorAll('.btn-primary')].map((b) => b.innerText.trim()) : [] };
  });
  const clickText = (sel, re) => page.evaluate((s, src) => {
    const el = [...document.querySelectorAll(s)].find((e) => new RegExp(src, 'i').test(e.innerText || e.getAttribute('aria-label') || ''));
    if (el) el.click(); return !!el;
  }, sel, re.source);

  console.log('A. tabs and Add');
  await openTab('photos');
  const segs = await page.evaluate(() => [...document.querySelectorAll('#scroll .seg button')].map((b) => b.innerText.trim()));
  ok('the three tabs read Photos, Moments, Keepsakes', segs.join() === 'Photos,Moments,Keepsakes', segs);
  for (const t of ['photos', 'milestones', 'memories']) {
    await openTab(t);
    const h = await page.evaluate(() => ({ add: document.querySelectorAll('.topbar [aria-label="Add a photo or moment"]').length,
      fab: !!document.querySelector('.qadd[aria-label="Quick log"]'),
      inputs: !!document.getElementById('phInput') && !!document.getElementById('monthInput') }));
    ok(t + ': one Add button in the header, + is still quick log, both pickers present', h.add === 1 && h.fab && h.inputs, h);
  }
  await page.evaluate(() => { const b = document.querySelector('.topbar [aria-label="Add a photo or moment"]'); if (b) b.click(); });
  await sleep(300);
  let sh = await sheet();
  ok('Add offers Photo, Monthly photo and Moment', ['Photo', 'Monthly photo', 'Moment'].every((w) => sh.buttons.some((b) => b.split('\n')[0] === w)), sh.buttons);
  await clickText('#sheet button', /^Monthly photo/);
  await sleep(300);
  sh = await sheet();
  ok('Monthly photo offers every month so far, and none ahead', /Newborn/.test(sh.text) && /7 months/.test(sh.text) && !/8 months|1 year/.test(sh.text), sh.text);

  console.log('B. Photos, one stream by age');
  await openTab('photos');
  const groups = await page.evaluate(() => [...document.querySelectorAll('#scroll .al-group')].map((g) => ({
    title: (g.querySelector('h3') || {}).textContent || '', sub: (g.querySelector('.al-sub') || {}).textContent || '',
    ids: [...g.querySelectorAll('.al-item')].map((i) => i.getAttribute('data-photo')) })));
  ok('groups run newest age first', groups.map((g) => g.title).join() === '7 months,6 months,2 months,Newborn', groups.map((g) => g.title));
  const g7 = groups[0] || { ids: [], sub: '' };
  ok('7 months: the studio photo and the two from the logs, newest first', g7.ids.join() === 'ph_studio,ph_feed,ph_act', g7.ids);
  ok('its line reads "November · 3 photos"', g7.sub === 'November · 3 photos', g7.sub);
  const all = [].concat(...groups.map((g) => g.ids));
  ok('a photo saved twice shows once', all.filter((i) => i === 'ph_sit').length === 1, all);
  ok('a deleted photo is not shown', !all.includes('ph_gone'), all);
  ok('a health photo never appears in the album', all.length > 0 && !all.includes('ph_health'), all);
  ok('2 months reads June, 1 photo', groups[2] && groups[2].sub === 'June · 1 photo', groups[2]);
  const extra = await page.evaluate(() => ({ link: [...document.querySelectorAll('#scroll .al-cardlink')].map((e) => e.innerText.trim()),
    chips: [...document.querySelectorAll('#scroll .al-chips .chip')].map((e) => e.innerText.trim()),
    old: /Saved keepsakes|Moments from the day/i.test(document.getElementById('scroll').innerText), drop: !!document.querySelector('#scroll .ph-drop') }));
  ok('one link under this month: "Make Bo\'s 7-month card"', extra.link.join() === "Make Bo's 7-month card", extra.link);
  ok('the two old headings and the big drop box are gone', !extra.old && !extra.drop, extra);
  ok('filters offer the kinds there are', extra.chips.join() === 'All,Monthly,Moments,From your logs,Made by you', extra.chips);
  await clickText('#scroll .al-chips .chip', /^Monthly/);
  await sleep(250);
  const monthly = await page.evaluate(() => [...document.querySelectorAll('#scroll .al-item')].map((i) => i.getAttribute('data-photo')));
  ok('Monthly shows only the monthly photos', monthly.join() === 'ph_s6,ph_s2,ph_s0', monthly);
  await clickText('#scroll .al-chips .chip', /^All/);
  await sleep(200);
  for (const id of ['ph_studio', 'ph_feed', 'ph_s6', 'ph_sit']) {
    await page.evaluate((i) => { closeSheet(); const el = document.querySelector('#scroll .al-item[data-photo="' + i + '"]'); if (el) el.click(); }, id);
    await sleep(300);
    sh = await sheet();
    ok(id + ': tap offers edit in studio, make a card and share', sh.open && /Edit in studio/i.test(sh.text) && /Make a card/i.test(sh.text) && /Share/i.test(sh.text), sh.buttons);
  }

  console.log('B2. records there, pictures not here yet');
  const shape = () => page.evaluate(() => ({ empty: /No photos yet/.test(document.getElementById('scroll').innerText),
    groups: [...document.querySelectorAll('#scroll .al-group')].map((g) => (g.querySelector('h3') || {}).textContent + ' | ' + (g.querySelector('.al-sub') || {}).textContent),
    ids: [...document.querySelectorAll('#scroll .al-item')].map((i) => i.getAttribute('data-photo')),
    pics: document.querySelectorAll('#scroll .al-item img[src^="data:"]').length,
    broken: document.querySelectorAll('#scroll .al-item img[src=""]').length }));
  await openTab('photos');
  const here = await shape();
  await page.evaluate(() => { window.__bytes = PhotoStore.map; PhotoStore.map = {}; render(); });
  await sleep(250);
  const away = await shape();
  ok('no "No photos yet" while the records are there', here.ids.length > 5 && !away.empty, away);
  ok('every photo still counts, in the same groups and places', away.ids.join() === here.ids.join() && away.groups.join() === here.groups.join(), { here, away });
  ok('a quiet tile stands in, with no empty picture in it', away.pics === 0 && away.broken === 0, away);
  await page.evaluate(() => { const el = document.querySelector('#scroll .al-item[data-photo="ph_sit"]'); if (el) el.click(); });
  await sleep(300);
  await page.evaluate(() => { window.__said = ''; const t = window.toast; window.toast = (...a) => { window.__said = String(a[0]); return t(...a); }; });
  await clickText('#sheet button', /^Edit in studio/);
  await sleep(300);
  const early = await page.evaluate(() => ({ said: window.__said, studio: !!document.getElementById('photoCanvas') }));
  ok('asking to edit it before it arrives says so, rather than nothing', !early.studio && /still on its way/i.test(early.said), early);
  await page.evaluate(() => { closeSheet(); PhotoStore.map = window.__bytes; render(); });
  await sleep(250);
  const back = await shape();
  ok('when the pictures arrive they land in the same places', back.ids.join() === here.ids.join() && back.pics === back.ids.length, { here, back });
  await page.evaluate(() => { window.__keep = { photos: state.photos, events: state.events, milestones: state.milestones, journey: state.journey };
    state.photos = []; state.events = []; state.milestones = []; state.journey = { saved: {} }; render(); });
  await sleep(200);
  ok('no record at all is the one empty album', (await shape()).empty);
  await page.evaluate(() => { Object.assign(state, window.__keep); render(); });

  console.log('C. the studio');
  await openTab('photos');
  const studioAt = async (w, h) => {
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.evaluate(() => { closeSheet(); photoEditor = null; makeMomentFromPhoto(PhotoStore.map.ph_studio, 'Morning', Date.now()); });
    await page.waitForFunction(() => !!document.getElementById('photoCanvas'), { timeout: 5000 }).catch(() => {});
    await sleep(400);
    const base = await page.evaluate(() => ({ nav: !!document.querySelector('.nav'), fab: !!document.querySelector('.qadd'),
      cancel: [...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Cancel'),
      done: [...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Done'),
      tools: [...document.querySelectorAll('.st-tools button')].map((b) => b.innerText.trim()),
      gallery: !!document.querySelector('.gallery, .al-grid') }));
    ok(w + 'px: full screen, no tab bar, no + button, no gallery under it', !base.nav && !base.fab && !base.gallery, base);
    ok(w + 'px: Cancel and Done', base.cancel && base.done, base);
    ok(w + 'px: five tools', base.tools.join() === 'Look,Adjust,Frame,Words,Stickers', base.tools);
    const bad = [];
    for (const tool of ['Look', 'Adjust', 'Frame', 'Words', 'Stickers']) {
      await clickText('.st-tools button', new RegExp('^' + tool + '$'));
      await sleep(250);
      const r = await page.evaluate(() => {
        const cv = document.getElementById('photoCanvas'), tb = document.querySelector('.st-tools');
        if (!cv || !tb) return { panels: [], missing: true };
        const c = cv.getBoundingClientRect(), bar = tb.getBoundingClientRect();
        const panels = [...document.querySelectorAll('.st-panel')];
        const p = panels[0] ? panels[0].getBoundingClientRect() : null;
        return { panels: panels.map((x) => x.getAttribute('data-panel')), top: c.top, bottom: c.bottom, h: c.height, barTop: bar.top, barBottom: bar.bottom,
          panelTop: p && p.top, vh: innerHeight, side: document.documentElement.scrollWidth - innerWidth };
      });
      if (!(r.panels.length === 1 && r.panels[0] === tool && r.top >= 0 && r.h > 150 && r.bottom <= r.panelTop + 1 && r.barBottom <= r.vh + 1 && r.side <= 0)) bad.push(Object.assign({ tool }, r));
    }
    ok(w + 'px: each tool alone, the whole photo above it, the tool bar on screen', !bad.length, bad);
    await clickText('.st-tools button', /^Look$/);
    await sleep(250);
    const links = await page.evaluate(() => [...document.querySelectorAll('.st-row .st-link')].map((e) => Math.round(e.getBoundingClientRect().top)));
    ok(w + 'px: the two Look shortcuts share one line', links.length === 2 && links[0] === links[1], links);
  };
  await studioAt(320, 640);
  await studioAt(390, 844);
  const before = await page.evaluate(() => state.photos.length);
  await clickText('button', /^Done$/);
  await sleep(900);
  sh = await sheet();
  const after = await page.evaluate(() => ({ n: state.photos.length, studio: !!document.getElementById('photoCanvas') }));
  ok('Done saves the photo and closes the studio', after.n === before + 1 && !after.studio, { before, after });
  ok('it says "Saved to Bo\'s album" and where to find it', /Saved to Bo's album/.test(sh.text) && /under 7 months in Photos/.test(sh.text), sh.text);
  ok('one primary action, Share', sh.primary.length === 1 && /^Share/.test(sh.primary[0]), sh.primary);
  ok('then Save to your phone and Back to the album', sh.buttons.includes('Save to your phone') && sh.buttons.includes('Back to the album'), sh.buttons);
  await page.evaluate(STAGE_SHARE, false);
  await page.evaluate(() => { closeSheet(); window.__saved = []; window.__save = window.saveFile; window.saveFile = (d) => { window.__saved.push(String(d).slice(0, 22)); }; });
  await studioAt(390, 844);
  await clickText('button', /^Done$/);
  await sleep(900);
  sh = await sheet();
  ok('without share: one way to keep it, "Save to your phone", and it is the primary', sh.primary.join() === 'Save to your phone' && !sh.buttons.some((b) => /^(Share|Save)$/.test(b)), sh.buttons);
  await clickText('#sheet .btn-primary', /^Save to your phone$/);
  await sleep(500);
  const kept = await page.evaluate(() => window.__saved.slice());
  ok('without share: "Save to your phone" saves the picture', kept.length === 1 && kept[0] === 'data:image/jpeg;base64', kept);
  await page.evaluate(() => { window.saveFile = window.__save; });
  await page.evaluate(STAGE_SHARE, true);
  await page.evaluate(() => { state.photos = state.photos.filter((p) => !String(p.caption).startsWith('Morning') || p.id === 'p_studio'); closeSheet(); });

  /* A save that throws once must not leave Done dead with her card behind it. */
  await page.evaluate(() => { closeSheet(); photoEditor = null; makeMomentFromPhoto(PhotoStore.map.ph_studio, 'Retry', Date.now()); });
  await page.waitForFunction(() => !!document.getElementById('photoCanvas'), { timeout: 5000 }).catch(() => {});
  await sleep(400);
  const n0 = await page.evaluate(() => { window.__persist = persist; persist = async () => { persist = window.__persist; throw new Error('storage full'); }; window.__said = ''; return state.photos.length; });
  await clickText('button', /^Done$/);
  await sleep(700);
  const failed = await page.evaluate(() => ({ n: state.photos.length, studio: !!document.getElementById('photoCanvas'), saving: !!(photoEditor && photoEditor._saving) }));
  ok('a failed save keeps the studio open, adds nothing and frees Done', failed.studio && !failed.saving && failed.n === n0, { n0, failed });
  await clickText('button', /^Done$/);
  await sleep(900);
  const again = await page.evaluate(() => ({ n: state.photos.length, studio: !!document.getElementById('photoCanvas') }));
  ok('and Done works the next time, once', again.n === n0 + 1 && !again.studio, { n0, again });
  /* The photo's own save never throws, it answers: one that did not get there is not in the album either. */
  await page.evaluate(() => { closeSheet(); photoEditor = null; makeMomentFromPhoto(PhotoStore.map.ph_studio, 'Refused', Date.now()); });
  await page.waitForFunction(() => !!document.getElementById('photoCanvas'), { timeout: 5000 }).catch(() => {});
  await sleep(400);
  const refused = await page.evaluate(async () => {
    const set = PhotoStore.set, n = state.photos.length; window.__said = '';
    PhotoStore.set = async () => { PhotoStore.set = set; return { status: 'failed', reason: 'permission-denied', code: 'permission-denied' }; };
    await savePhoto();
    const o = { added: state.photos.length - n, studio: !!document.getElementById('photoCanvas'), saving: !!(photoEditor && photoEditor._saving), sheet: document.getElementById('sheet').classList.contains('show'), shot: !!_doneShot, toast: document.getElementById('toast').textContent };
    photoEditor = null; render(); return o;
  });
  ok('a photo the family\'s record did not take is not called saved: the studio stays, Done is free, and it says so', refused.added === 0 && refused.studio && !refused.saving && !refused.sheet && !refused.shot && /didn.t save/i.test(refused.toast), refused);
  /* The record belongs to the child the card was made for, even if the active one changes while it saves. */
  await page.evaluate(() => { closeSheet(); photoEditor = null; makeMomentFromPhoto(PhotoStore.map.ph_studio, 'Whose', Date.now()); });
  await page.waitForFunction(() => !!document.getElementById('photoCanvas'), { timeout: 5000 }).catch(() => {});
  await sleep(400);
  const whose = await page.evaluate(async () => {
    state.babies.push({ id: 'b2', name: 'Ada', birth: Date.now() - 40 * 86400000, sex: 'F', routines: [], allergies: [], country: 'gb' });
    const set = PhotoStore.set;
    PhotoStore.set = async function (id, data) { PhotoStore.set = set; const r = await set.call(PhotoStore, id, data); state.activeBabyId = 'b2'; return r; };
    await savePhoto();
    const rec = state.photos.filter((p) => p.caption === 'Whose').map((p) => p.babyId);
    state.activeBabyId = 'b1'; state.babies = state.babies.filter((b) => b.id !== 'b2'); state.photos = state.photos.filter((p) => p.caption !== 'Whose' && p.caption !== 'Retry');
    closeSheet(); render();
    return rec;
  });
  ok('the photo is filed under the child it was made for', whose.join() === 'b1', whose);

  /* The studio's own chips reach their setter through the app's delegated handler, never an inline string:
     a chip built as onclick="${...}" is one more place a value could be read as code (xss-sink). */
  await page.evaluate(() => { closeSheet(); photoEditor = null; makeMomentFromPhoto(PhotoStore.map.ph_studio, 'Chips', Date.now()); });
  await page.waitForFunction(() => !!document.getElementById('photoCanvas'), { timeout: 5000 }).catch(() => {});
  await sleep(400);
  const chipTaps = [];
  const tapChip = async (tool, label, key, want) => {
    await clickText('.st-tools button', new RegExp('^' + tool + '$'));
    await sleep(200);
    const r = await page.evaluate((label) => {
      const c = [...document.querySelectorAll('.st-panel .chip')].find((e) => e.textContent.trim().endsWith(label));
      if (!c) return { found: false };
      const inline = c.hasAttribute('onclick'), act = c.getAttribute('data-act');
      c.click();
      return { found: true, inline, act };
    }, label);
    await sleep(200);
    const got = await page.evaluate((key) => (photoEditor ? photoEditor[key] : undefined), key);
    chipTaps.push(Object.assign({ tool, label, got, want }, r));
  };
  // It opens as a card; the plain frames and the stamps belong to the photo as it was taken.
  await page.evaluate(() => { photoEditor.format = 'orig'; render(); drawPhoto(); });
  await tapChip('Frame', 'Polaroid', 'frame', 'Polaroid');
  await tapChip('Words', 'Badge', 'stamp', 'badge');
  await tapChip('Words', 'Dark', 'stampTone', 'dark');
  await tapChip('Words', 'Top L', 'stampPos', 'tl');
  await tapChip('Stickers', 'L', 'stickerSize', 0.2);
  await page.evaluate(() => { photoEditor.cutImg = photoEditor.img; photoEditor.cutout = true; render(); });
  await tapChip('Look', 'Original', 'cutout', false);
  await tapChip('Look', 'Cutout', 'cutout', true);
  await page.evaluate(() => { photoEditor.cutImg = null; photoEditor.cutout = false; photoEditor.format = MOMENT_FORMATS.find((f) => f[0] !== 'orig')[0]; render(); drawPhoto(); });
  await tapChip('Frame', 'Confetti', 'decor', 'confetti');
  await tapChip('Frame', 'More', 'decorDensity', 'med');
  await tapChip('Frame', 'Animate', 'anim', true);
  await tapChip('Frame', 'Stop', 'anim', false);
  await tapChip('Stickers', 'bear', 'character', true);
  ok('each studio chip sets what it says', chipTaps.every((t) => t.found && t.got === t.want), chipTaps.filter((t) => !t.found || t.got !== t.want));
  ok('and none of them is an inline handler', chipTaps.every((t) => t.found && !t.inline && !!t.act), chipTaps.filter((t) => t.inline || !t.act).map((t) => t.label));
  await page.evaluate(() => { photoEditor = null; closeSheet(); render(); });

  console.log('D. Moments');
  await openTab('milestones');
  const mo = await page.evaluate(() => {
    const next = [...document.querySelectorAll('#scroll .mo-next .mo-card')], rows = [...document.querySelectorAll('#scroll .mo-journal .mo-row')];
    const br = document.querySelector('#scroll details.mo-browse');
    return { next: next.map((c) => c.innerText.replace(/\n/g, ' | ')), rows: rows.map((r) => r.innerText.replace(/\n/g, ' | ')),
      order: next.length && rows.length && br ? [next[0].getBoundingClientRect().top, rows[0].getBoundingClientRect().top, br.getBoundingClientRect().top] : null,
      folded: !!br && !br.open };
  });
  ok('two ideas are next up', mo.next.length === 2, mo.next);
  const tooOld = /I am (one|two|three)|birthday|years? old|(eight|nine|ten|eleven|twelve) months/i;
  ok('both fit a 7 month old', mo.next.length === 2 && !mo.next.some((t) => tooOld.test(t)), mo.next);
  ok('his moments are a journal, newest first', mo.rows.length === 3 && /Sitting up/.test(mo.rows[0]) && /First cuddle/.test(mo.rows[1]) && /First wave/.test(mo.rows[2]), mo.rows);
  ok('next up, then his moments, then Browse (canvas C1)', !!mo.order && mo.order[0] < mo.order[1] && mo.order[1] < mo.order[2], mo.order);
  ok('Browse all ideas starts folded', mo.folded === true);
  await page.evaluate(() => { const s = document.querySelector('#scroll details.mo-browse > summary'); if (s) s.click(); });
  await sleep(300);
  const lib = await page.evaluate(() => {
    const br = document.querySelector('#scroll details.mo-browse'); if (!br) return null;
    br.querySelectorAll('details').forEach((d) => { d.open = true; });
    return { cards: br.querySelectorAll('.gl-card').length, text: br.innerText, create: /Create your own/i.test(br.innerText), search: !!br.querySelector('#glSearch') };
  });
  ok('the library holds the ideas, search and Create your own', !!lib && lib.cards > 10 && lib.create && lib.search, lib && lib.cards);
  ok('nothing past his age is in it', !!lib && !/I am two|I am one|second birthday|first birthday|Eight months old|Nine months old|Two years old/i.test(lib.text),
    lib && (lib.text.match(/.{0,30}(I am two|I am one|birthday|Eight months old|Nine months old).{0,30}/i) || [])[0]);
  await page.evaluate(() => render());
  ok('it stays open across a redraw', await page.evaluate(() => !!(document.querySelector('#scroll details.mo-browse') || {}).open));
  ok('Together keeps add someone', await page.evaluate(() => /Add someone/i.test(document.getElementById('scroll').innerText)));

  console.log('D2. Next up at fourteen months');
  await page.evaluate(() => {
    window.__keep = { birth: activeBaby().birth, milestones: state.milestones.slice(), journey: JSON.parse(JSON.stringify(state.journey)) };
    const d = new Date(); d.setMonth(d.getMonth() - 14); d.setDate(d.getDate() - 3); activeBaby().birth = d.getTime();
  });
  const offered = async () => {
    await openTab('milestones');
    const next = await page.evaluate(() => [...document.querySelectorAll('#scroll .mo-next .mo-card')].map((c) => c.innerText.replace(/\n/g, ' | ')));
    await page.evaluate(() => openAlbumMomentAdd());
    await sleep(250);
    const add = await page.evaluate(() => [...document.querySelectorAll('#sheet button')].map((b) => b.innerText.replace(/\n/g, ' | ')));
    await page.evaluate(() => closeSheet());
    return { next, add };
  };
  // Every Firsts card he could be offered: mark them one at a time so the walk card surfaces.
  const walkOnly = () => page.evaluate(() => {
    const cm = cardMonths(), saved = journeySaved();
    glCat().filter((c) => c.stage === 'Baby' && c.section === 'Firsts' && !['LC-132', 'LC-133'].includes(c.id) && glInAge(c))
      .forEach((c) => { saved[c.id] = { date: '2026-01-01', note: '' }; });
  });
  await walkOnly();
  let o = await offered();
  ok('with nothing about walking yet, First steps is offered (the control)', o.next.some((t) => /First steps|I walked/.test(t)), o.next);
  ok('nothing from the first weeks or days at 14 months', !o.next.concat(o.add).some((t) => /(one|two|three|four) weeks? old|\bweek [1-4]\b|\bday [1-6]\b/i.test(t)), o);
  const weeks = await page.evaluate(() => glCat().filter((c) => c.stage === 'Baby' && /^week \d/i.test(c.timing || '')).map((c) => ({ t: c.timing, band: cardAgeBand(c.timing) })));
  ok('the week cards are for the first weeks', weeks.length === 4 && weeks.every((w) => w.band && w.band[1] <= 1.5), weeks);
  await page.evaluate(() => { state.milestones.push({ id: 'ms_walk', babyId: 'b1', key: 'walk', title: 'First steps / walks', cat: 'Movement', achievedAt: Date.now() - 86400000, note: '', photoId: null }); });
  o = await offered();
  ok('a first marked as a milestone is not offered again, on Moments or in Add', o.add.length > 0 && !o.next.concat(o.add).some((t) => /First steps|I walked/.test(t)), o);
  await page.evaluate(() => { state.milestones = state.milestones.filter((m) => m.id !== 'ms_walk');
    journeySaved().c_own = { custom: true, title: 'First steps', section: 'Firsts', date: '2026-11-01', note: '', photoId: null }; });
  o = await offered();
  ok('nor one she wrote in herself', !o.next.concat(o.add).some((t) => /First steps|I walked/.test(t)), o);
  /* This month's card already saved: an older month's card must not take its place under "This month". */
  await page.evaluate(() => { state.journey = { saved: {} }; const c = glCat().find((x) => x.stage === 'Baby' && glMonthOf(x) === cardMonths());
    journeySaved()[c.id] = { date: '2026-11-20', note: '' }; });
  await walkOnly();
  await page.evaluate(() => { const c = glCat().find((x) => x.stage === 'Baby' && glMonthOf(x) === cardMonths()); journeySaved()[c.id] = { date: '2026-11-20', note: '' }; });
  o = await offered();
  const past = await page.evaluate(() => glNextUp(activeBaby()).filter((c) => glMonthOf(c) !== null && glMonthOf(c) !== cardMonths()).map((c) => c.cap));
  ok('no past month is offered as this month', past.length === 0 && !o.next.concat(o.add).some((t) => /This month/.test(t)), { past, next: o.next });
  await page.evaluate(() => { activeBaby().birth = window.__keep.birth; state.milestones = window.__keep.milestones; state.journey = window.__keep.journey; render(); });

  console.log('E. Keepsakes');
  await openTab('memories');
  const kp = await page.evaluate(() => {
    const s = document.getElementById('scroll');
    return { heroes: [...s.querySelectorAll('.kp-hero')].map((e) => e.innerText), months: [...s.querySelectorAll('.kp-months .kp-m')].map((e) => e.innerText.replace(/[+\n]/g, '').trim()),
      rows: [...s.querySelectorAll('.kp-list .kp-row')].map((e) => e.innerText.split('\n')[0].trim()), posters: (s.innerText.match(/birth( announcement)? poster/gi) || []).length,
      grow: /Watch Bo grow/.test(s.innerText) };
  });
  ok('one thing is ready: this month\'s card', kp.heroes.length === 1 && /Bo's 7-month card/.test(kp.heroes[0]) && /Make it/.test(kp.heroes[0]), kp.heroes);
  ok('it says what goes on the card, never her notes: this month holds photos only', /Ready from this month's photos\./.test(kp.heroes[0] || ''), kp.heroes);
  ok('monthly photos: the filled months and this month only', kp.months.join() === 'Newborn,2 mo,6 mo,7 mo', kp.months);
  ok('the birth poster is listed once', kp.posters === 1, kp.posters);
  ok('Make something lists the card, the poster, then and now, and the collage',
    ['Monthly card', 'Birth poster', 'Then and now', 'Growth collage'].every((w) => kp.rows.includes(w)), kp.rows);
  ok('Watch them grow is still here', kp.grow);
  const howLine = () => page.evaluate(() => [...document.querySelectorAll('#scroll .kp-how')].map((e) => e.innerText.trim()));
  const missed = await howLine();
  ok('months were missed, so one line says how to add them', missed.length === 1 && /camera at the top/.test(missed[0]) && /Monthly photo/.test(missed[0]), missed);
  const born = await page.evaluate(() => { const b = activeBaby(), was = b.birth, ph = state.photos; b.birth = now() - 5 * 86400000; state.photos = []; render();
    const t = [...document.querySelectorAll('#scroll .kp-how')].map((e) => e.innerText.trim()); b.birth = was; state.photos = ph; render(); return t; });
  ok('a new baby with no photos yet is told how to start', born.length === 1 && /plus/.test(born[0]), born);
  const full = await page.evaluate(() => { const b = activeBaby(), was = b.birth; b.birth = now() - 5 * 86400000; render();
    const n = document.querySelectorAll('#scroll .kp-how').length; b.birth = was; render(); return n; });
  ok('nothing missed and a photo saved: no line', full === 0, full);

  /* The ready card says only what this month really holds: photos, moments, both, or nothing yet. */
  const readyWith = (what) => page.evaluate((what) => {
    closeSheet();
    window.__ready = window.__ready || { photos: state.photos, events: state.events, milestones: state.milestones, journey: state.journey };
    state.photos = (what === 'photo' || what === 'both') ? [{ id: 'p_one', babyId: 'b1', photoId: 'ph_studio', caption: '', createdAt: Date.now() - 3600000 }] : [];
    state.events = []; state.journey = { saved: {} };
    state.milestones = (what === 'moment' || what === 'both') ? [{ id: 'ms_one', babyId: 'b1', key: 'custom_one', title: 'First wave', cat: 'Custom', achievedAt: Date.now() - 3600000, note: '', photoId: null }] : [];
    albumTab = 'memories'; render();
    const h = document.querySelector('#scroll .kp-hero');
    return h ? { line: (h.querySelector('.mr-s') || {}).textContent, button: (h.querySelector('.kp-btn') || {}).textContent } : null;
  }, what);
  let ready = await readyWith('nothing');
  ok('with nothing this month the card does not claim to be ready', !!ready && ready.line === "Add a photo from this month and it's ready to make." && ready.button === 'Add a photo', ready);
  await clickText('#scroll .kp-hero .kp-btn', /./);
  await sleep(300);
  sh = await sheet();
  ok('and its button opens the Add sheet', sh.open && /Add to Bo's album/.test(sh.text) && sh.buttons.some((b) => /^Photo/.test(b)), sh.buttons);
  ready = await readyWith('photo');
  ok("a photo only: this month's photos", !!ready && ready.line === "Ready from this month's photos." && ready.button === 'Make it', ready);
  ready = await readyWith('moment');
  ok("a moment only: this month's moments", !!ready && ready.line === "Ready from this month's moments." && ready.button === 'Make it', ready);
  ready = await readyWith('both');
  ok("both: this month's photos and moments", !!ready && ready.line === "Ready from this month's photos and moments." && ready.button === 'Make it', ready);
  await page.evaluate(() => { closeSheet(); Object.assign(state, window.__ready); render(); });

  console.log('F. cards');
  await page.evaluate(() => {
    window.__drawn = [];
    state.events.push({ id: 'e_s', babyId: 'b1', type: 'sleep', time: Date.now() - 6 * 3600000, end: Date.now() - 3600000 },
      { id: 'e_n', babyId: 'b1', type: 'diaper', kind: 'wet', time: Date.now() - 3600000 });
  });
  await clickText('#scroll .kp-hero button', /Make it/);
  await sleep(1500);
  sh = await sheet();
  const drawn = await page.evaluate(() => window.__drawn.slice());
  ok('"Make it" goes straight to the finished card', sh.open && /7 months/.test(sh.text) && !/Pick a month/.test(sh.text), sh.text);
  ok('the card was painted', drawn.includes('Bo'), drawn);
  ok('no averages or tallies on it', drawn.includes('Bo') && !drawn.some((t) => /per day|avg|feeds|napp(y|ies)|\d\.\d\s*h/i.test(t)), drawn);
  ok('it counts this month\'s photos', drawn.some((t) => /^3 photos this month$/.test(t)), drawn);
  ok('one primary action: save to his album', sh.primary.length === 1 && /Save to Bo's album/.test(sh.primary[0]), sh.primary);
  ok('share, save to your phone and another month or photo are still there',
    sh.buttons.some((b) => /^Share/.test(b)) && sh.buttons.includes('Save to your phone') && sh.buttons.some((b) => /Change photo or month/.test(b)), sh.buttons);
  await page.evaluate(STAGE_SHARE, false);
  await page.evaluate(async () => { closeSheet(); window.__saved = []; window.__save = window.saveFile; window.saveFile = (d) => { window.__saved.push(String(d).slice(0, 22)); }; await genCard(); });
  sh = await sheet();
  ok('without share: the card offers "Save to your phone" and no second save beside it', sh.buttons.includes('Save to your phone') && !sh.buttons.some((b) => /^(Share|Save)$/.test(b)), sh.buttons);
  await clickText('#sheet button', /^Save to your phone$/);
  await sleep(500);
  const cardKept = await page.evaluate(() => { const k = window.__saved.slice(); window.saveFile = window.__save; return k; });
  ok('without share: the card can still be saved', cardKept.length === 1 && cardKept[0] === 'data:image/jpeg;base64', cardKept);
  await page.evaluate(STAGE_SHARE, true);
  const priv = await page.evaluate(() => {
    const keep = JSON.parse(JSON.stringify(state.journey));
    journeySaved().c_note = { custom: true, title: 'Bath time', note: 'PRIVATE-NOTE cried all evening', section: 'Firsts', date: '2026-11-20', photoId: null, at: Date.now() - 86400000 };
    const lines = cardLines(cardMonths());
    state.journey = keep;
    return lines;
  });
  ok('the card lists titles, never what she wrote in a note', priv.includes('Bath time') && !priv.join(' ').includes('PRIVATE-NOTE'), priv);
  await page.evaluate(() => {
    closeSheet(); window.__drawn = [];
    photoEditor = null; makeMomentFromPhoto(PhotoStore.map.ph_studio, '', Date.now());
  });
  await sleep(700);
  const stats = await page.evaluate(() => { if (!photoEditor) return []; window.__drawn = []; photoEditor.template = 'stats'; photoEditor.frame = 'card'; drawPhoto(); return window.__drawn.slice(); });
  ok('the stats style prints no averages either', stats.length > 0 && !stats.some((t) => /\/ day|per day/i.test(t)), stats);
  /* An Undo pop-up left over from a log takes taps, so it comes down when the studio or an Album sheet opens. */
  const leftover = (where) => page.evaluate((v) => { closeSheet(); photoEditor = null; albumTab = 'photos'; go(v); loggedToast('Feed logged', ['no-such-entry'], 'feed'); }, where || 'album');
  const undoUp = () => page.evaluate(() => { const t = document.getElementById('toast'); return t.classList.contains('show') && !!t.querySelector('.toast-act'); });
  await leftover();
  ok('companion: the Undo pop-up is up after a log', await undoUp());
  await page.evaluate(() => openAlbumAdd()); await sleep(200);
  ok('opening the camera sheet takes the Undo pop-up down', !(await undoUp()));
  await leftover();
  await page.evaluate(async () => { const file = await (await fetch(PhotoStore.map.ph_studio)).blob(); loadPhoto({ files: [file] }); });
  await page.waitForFunction(() => !!document.getElementById('photoCanvas'), { timeout: 5000 }).catch(() => {});
  await sleep(300);
  ok('so does the studio, reached the way a chosen photo reaches it', !(await undoUp()) && await page.evaluate(() => !!document.getElementById('photoCanvas')));
  await page.evaluate(() => { closeSheet(); photoEditor = null; render(); toast('Saved'); openAlbumAdd(); });
  ok('a plain confirmation is left alone', await page.evaluate(() => document.getElementById('toast').classList.contains('show')));
  await leftover('home');
  await page.evaluate(() => openSheet('<h2>Any sheet</h2>'));
  ok('outside the Album the Undo pop-up stays', await undoUp());
  await page.evaluate(() => { closeSheet(); hideToast(); });

  await openTab('photos');
  await page.evaluate(() => deletePhoto('p_oct'));
  await sleep(300);
  for (const theme of ['light', 'night']) {
    const red = await page.evaluate((theme) => {
      document.documentElement.setAttribute('data-theme', theme);
      const b = document.querySelector('#sheet .btn-primary'); if (!b) return null;
      const rgb = (s) => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
      const lum = (c) => { const f = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
      const cs = getComputedStyle(b), bg = rgb(cs.backgroundColor), fg = rgb(cs.color), a = lum(bg), c = lum(fg);
      return { bg, fg, ratio: (Math.max(a, c) + 0.05) / (Math.min(a, c) + 0.05) };
    }, theme);
    ok('the delete confirm is red, ' + theme, !!red && red.bg[0] > red.bg[1] + 30 && red.bg[0] > red.bg[2] + 30, red);
    ok('and its label is readable on it, ' + theme, !!red && red.ratio >= 4.5, red);
  }
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));

  /* A photo, a monthly photo and Then & Now each have their own save button. A browser that cannot
     share must not show a second "Save" beside it; one that can still offers Share. */
  for (const on of [false, true]) {
    await page.evaluate(STAGE_SHARE, on);
    for (const [name, open] of [
      ['a photo', () => viewPhoto(state.photos.filter((p) => p.babyId === state.activeBabyId && !p.deleted).pop().id)],
      ['a monthly photo', () => viewMonthly(6)],
      ['Then & Now', () => { window.__pro = window.isPro; window.isPro = () => true; openThenNow(); state.photos.filter((p) => p.babyId === state.activeBabyId && !p.deleted).slice(-2).forEach((p) => togglePick(p.id)); genThenNow(); }],
    ]) {
      await page.evaluate(() => closeSheet());
      await page.evaluate(open);
      await sleep(900);
      sh = await sheet();
      const ways = sh.buttons.filter((b) => /(^|\s)(Share|Save|Download)($|\s)/.test(b) && !/photo$/.test(b));
      if (on) ok(name + ', with share: Share and Download', ways.length === 2 && /Share/.test(ways[0]) && ways[1] === 'Download', sh.buttons);
      else ok(name + ', without share: Download alone', ways.join() === 'Download', sh.buttons);
      await page.evaluate(() => { if (window.__pro) { window.isPro = window.__pro; delete window.__pro; } closeSheet(); });
    }
  }

  /* A cut-out bear has no plate behind it at Night, so whatever it paints on its own edge shows.
     The two sign-in tiles are meant to be painted to the edge. */
  const edges = await page.evaluate(async (files) => {
    const out = {};
    for (const f of files) {
      const im = new Image(); im.src = '/app/spot-art/' + f; await im.decode();
      const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      const x = c.getContext('2d'); x.drawImage(im, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0;
      for (let y = 0; y < c.height; y++) for (let i = 0; i < c.width; i++) {
        if ((i < 4 || y < 4 || i >= c.width - 4 || y >= c.height - 4) && d[(y * c.width + i) * 4 + 3] > 8) n++;
      }
      out[f] = n;
    }
    return out;
  }, require('fs').readdirSync(path.join(__dirname, '..', 'app', 'spot-art')).filter((f) => f.endsWith('.webp') && !/^(welcome_cub|invite_bears)\./.test(f)));
  ok('no cut-out bear paints a line along its own edge', Object.keys(edges).length > 5 && Object.values(edges).every((n) => n === 0), Object.entries(edges).filter(([, n]) => n));

  console.log('G. after a loss');
  await page.evaluate(() => { closeSheet(); state.lossHolding = { local: { at: Date.now() } }; });
  await openTab('memories');
  const quietK = await page.evaluate(() => ({ hero: document.querySelectorAll('#scroll .kp-hero').length, list: document.querySelectorAll('#scroll .kp-row').length, how: document.querySelectorAll('#scroll .kp-how').length }));
  ok('Keepsakes puts nothing forward, the list stays', quietK.hero === 0 && quietK.list > 0 && quietK.how === 0, quietK);
  await openTab('milestones');
  const quietM = await page.evaluate(() => ({ next: document.querySelectorAll('#scroll .mo-next').length, rows: document.querySelectorAll('#scroll .mo-journal .mo-row').length }));
  ok('Moments has no Next up, his moments stay', quietM.next === 0 && quietM.rows === 3, quietM);
  await page.evaluate(() => { state.lossHolding = null; });

  console.log('H. 320px, and a new album');
  await page.setViewport({ width: 320, height: 640, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  for (const t of ['photos', 'milestones', 'memories']) {
    await openTab(t);
    const o = await page.evaluate(() => { const sc = document.getElementById('scroll'); return { doc: document.documentElement.scrollWidth - innerWidth, sc: sc.scrollWidth - sc.clientWidth }; });
    ok(t + ': nothing runs off the side at 320px', o.doc <= 0 && o.sc <= 0, o);
    const age = await page.evaluate(() => { const e = document.querySelector('.baby-meta span'); const r = document.createRange(); r.selectNodeContents(e);
      return { text: e.textContent, lines: new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size }; });
    ok(t + ': the age under her name stays on one line beside the header buttons', age.lines === 1, age);
  }
  await page.evaluate(() => { state.photos = []; state.events = []; state.milestones = []; state.journey = { saved: {} }; });
  await openTab('photos');
  const empty = await page.evaluate(() => ({ add: [...document.querySelectorAll('#scroll button')].filter((b) => /Add a photo/.test(b.innerText)).length,
    groups: document.querySelectorAll('#scroll .al-group').length }));
  ok('an empty album offers one "Add a photo"', empty.add === 1 && empty.groups === 0, empty);
  /* A second function of the same name silently replaces the first: the Album once took the name of the
     pregnancy "Add a bump or scan photo" sheet. */
  const dup = await page.evaluate(async () => {
    const src = await (await fetch('/app/index.html')).text();
    const names = [...src.matchAll(/^(?:async )?function ([A-Za-z0-9_$]+)/gm)].map((m) => m[1]);
    return { n: names.length, twice: names.filter((x, i) => names.indexOf(x) !== i) };
  });
  ok('no two functions in the app share a name', dup.n > 500 && dup.twice.length === 0, dup);

  /* The studio has no child switcher, but a widget or shortcut tap for another child switches underneath it
     without a reload. Done once saved Bo's photo in Pip's album, stamped with Pip's age. */
  console.log('I. the studio keeps the child it was opened for');
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const TWO = JSON.parse(JSON.stringify(SEED));
  TWO.babies.push({ id: 'b2', name: 'Pip', birth: at(10, 25), sex: 'F', routines: [], allergies: [], country: 'gb' });
  const fresh = async () => {
    await page.evaluate((s) => { localStorage.setItem('little-log-v1', JSON.stringify(s)); }, TWO);
    await page.reload({ waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(1200);
    await page.evaluate(() => {
      window.__files = [];
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
      Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => { window.__files.push(d.files[0].name); } });
    });
  };
  /* What a widget tap does, as the app's own link runner does it. */
  const widgetTap = () => page.evaluate(async () => { runDeepLink({ go: 'feed', baby: 'b2' }); await new Promise((r) => setTimeout(r, 500)); closeSheet(); await new Promise((r) => setTimeout(r, 300)); });
  const pick = (then) => page.evaluate(async (t) => {
    go('album'); render();
    const c = document.createElement('canvas'); c.width = 480; c.height = 600; c.getContext('2d').fillRect(0, 0, 480, 600);
    const url = c.toDataURL('image/jpeg', 0.8), blob = await (await fetch(url)).blob();
    if (t === 'card') makeMomentFromPhoto(url, 'Look at you'); else loadPhoto({ files: [new File([blob], 'x.jpg', { type: 'image/jpeg' })] });
    if (t === 'tapAtOnce') runDeepLink({ go: 'feed', baby: 'b2' });   // before the picture has loaded
    for (let i = 0; i < 50 && !(photoEditor && document.getElementById('photoCanvas')); i++) await new Promise((r) => setTimeout(r, 100));
    closeSheet(); await new Promise((r) => setTimeout(r, 300));
  }, then || '');
  const done = async () => {
    const before = await page.evaluate(() => { window.__drawn.length = 0; const n = state.photos.length; savePhoto(); return n; });
    await sleep(1500);
    return page.evaluate((n) => ({ saved: state.photos.slice(n).map((p) => p.babyId), drawn: window.__drawn.join(' | '), studio: !!photoEditor,
      sheet: document.getElementById('sheet').classList.contains('show') ? document.getElementById('sheet').innerText : '',
      toast: (document.getElementById('toast') || {}).innerText || '', active: state.activeBabyId }), before);
  };
  const bos = (d) => /7 months/i.test(d) && !/5 weeks|\bPip\b/i.test(d);

  await fresh(); await pick(); await widgetTap();
  ok('the widget tap really switched the child under the open photo', await page.evaluate(() => state.activeBabyId === 'b2' && !!photoEditor));
  const preview = await page.evaluate(() => { window.__drawn.length = 0; drawPhoto(); return window.__drawn.join(' | '); });
  ok('the photo on screen still carries Bo\'s age', bos(preview), preview);
  let r = await done();
  ok('Done saves it in Bo\'s album', r.saved.join() === 'b1', r.saved);
  ok('stamped with Bo\'s age', bos(r.drawn), r.drawn);
  ok('the sheet names Bo', /Saved to Bo's album/.test(r.sheet), r.sheet.slice(0, 80));
  ok('and the album behind it is Bo\'s, where the photo is', r.active === 'b1', r.active);
  const shared = await page.evaluate(async () => { state.activeBabyId = 'b2'; await doneShare(); return window.__files.join(); });
  ok('the shared file is named for Bo even if the child changes under the sheet', shared === 'Bo-moment.jpg', shared);

  await fresh(); await pick('card'); await widgetTap();
  const chip = await page.evaluate(() => { setStudioTool('Stickers'); const t = document.getElementById('scroll').innerText;
    window.__art = []; const art = window.cubbyBabyArtSrc; window.cubbyBabyArtSrc = (b) => { window.__art.push(b.id); return art(b); };
    photoEditor._charImg = null; photoEditor._charLoading = false; if (!photoEditor.character) setChar();
    return { own: /Bo.s bear/.test(t), other: /Pip.s bear/.test(t), art: window.__art.join() }; });
  ok('the card offers Bo\'s bear', chip.own && !chip.other, chip);
  ok('and draws Bo\'s', chip.art === 'b1', chip);
  const counted = await page.evaluate(() => { photoEditor.template = 'stats'; window.__drawn.length = 0; drawPhoto(); photoEditor.template = 'classic'; return window.__drawn.join(' | '); });
  ok('a card that counts the month counts Bo\'s photos', /3 photos this month/.test(counted) && !/Every quiet day/.test(counted), counted);
  r = await done();
  ok('a card made from a log photo is saved for Bo, with Bo\'s age', r.saved.join() === 'b1' && bos(r.drawn), { saved: r.saved, drawn: r.drawn });

  await fresh(); await pick('tapAtOnce');
  r = await done();
  ok('a tap that lands while the picture is still loading changes nothing either', r.saved.join() === 'b1' && bos(r.drawn), { saved: r.saved, drawn: r.drawn });

  await fresh(); await pick(); await widgetTap();
  await page.evaluate(() => { window.__files.length = 0; recordVideo(); });
  await sleep(6500);
  const video = await page.evaluate(() => window.__files.join());
  ok('a video of it is named for Bo', /^cubby-bo\.(mp4|webm)$/.test(video), video);

  await fresh(); await pick();
  await page.evaluate(() => { state.babies = state.babies.filter((b) => b.id !== 'b1'); state.activeBabyId = 'b2'; render(); });
  r = await done();
  ok('a child removed meanwhile: it is saved for nobody else', r.saved.length === 0, r.saved);
  ok('and it says so, with the photo still open', r.studio && /removed/.test(r.toast), { studio: r.studio, toast: r.toast });

  ok('no page errors', errs.length === 0, errs);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
