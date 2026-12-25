/* Watch them grow (feature 6A, founder-approved 29 Nov 2026). In the Album a parent turns her monthly
 * photos into a short video: each photo in turn under a big age stamp, a gentle cross-fade, made on the
 * phone and never uploaded. This holds the parts a parent would feel if they broke.
 *
 *   A. the Keepsakes card "Watch Bo grow" shows with 4 monthly photos; with 1 it offers no video (a calm
 *      line at most); under loss holding it is not there at all, and its action opens nothing
 *   B. the frame plan, through the pure growPlan(): slot order, age labels, the caption line
 *   C. recording gives a non-empty Blob of a video type, lasting about frames x the per-frame time
 *   D. the sheet: "Share the video" and "Save to your phone", the caption, one progress bar per month,
 *      and Save really lands a video file (in the gate's download dir, never ~/Downloads)
 *   E. at 320px nothing in the Memories view or the sheet runs off the side
 *   F. no page errors
 *   I. a baby with no name yet: "Watch them grow", and no empty eyebrow on the sheet or the video
 *
 *   node test/grow-video.test.js <base-url>      e.g. http://localhost:7812
 *
 * Photos are canvas-made squares with a number on them. No real photos, no people.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require(path.join(__dirname, '..', 'tools', 'node_modules', 'puppeteer-core'));
const dl = require('../tools/gate_downloads');

const BASE = (process.argv[2] && /^https?:/.test(process.argv[2]) ? process.argv[2] : 'http://localhost:8080').replace(/\/$/, '');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DAY = 86400000;

let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 400) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SEED = {
  babies: [{ id: 'b1', name: 'Bo', birth: Date.now() - 200 * DAY, sex: 'M', routines: [], allergies: [], country: 'gb' }],
  activeBabyId: 'b1', events: [], pregnancy: null, timers: {}, milestones: [], meds: [], photos: [], vaccines: {},
  illnesses: [], notes: [], settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'gb' }
};
const SEEN = { home: 1, log: 1, album: 1, health: 1, welcome: 1, tip_heat: 1, tip_growth: 1, tip_bday: 1, tip_install: 1,
  tip_ticker: 1, tip_getstarted: 1, tip_leftnote: 1, tip_logguide: 1 };

/* In the page: one canvas-made JPEG per slot straight into PhotoStore.map (an e2e boot never loads the
   photo store from localStorage), the monthly photos into state, and the Album's Memories tab drawn. */
const STAGE = (slots, loss) => `(()=>{
  closeSheet(); photoEditor=null; viewingPreg=false; state.lossHolding=${loss ? "{local:{at:Date.now()}}" : 'null'};
  state.photos=[];
  ${JSON.stringify(slots)}.forEach(function(s,i){
    var c=document.createElement('canvas'); c.width=480; c.height=600; var x=c.getContext('2d');
    x.fillStyle='hsl('+((s*47)%360)+',55%,62%)'; x.fillRect(0,0,480,600);
    x.fillStyle='#fff'; x.font='700 200px sans-serif'; x.textAlign='center'; x.fillText(String(s),240,370);
    PhotoStore.map['gv_'+s]=c.toDataURL('image/jpeg',0.8);
    state.photos.push({id:'p_'+s,babyId:'b1',photoId:'gv_'+s,slot:s,caption:'',createdAt:Date.now()-(30-i)*86400000});
  });
  albumTab='memories'; go('album'); render();
  return document.querySelectorAll('.kp-m.filled').length;
})()`;

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
    downloadBehavior: dl.downloadBehavior() });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
  await page.evaluate((s, seen) => {
    localStorage.clear();
    localStorage.setItem('little-log-v1', JSON.stringify(s));
    localStorage.setItem('cubby-quick-uid', 'local');
    localStorage.setItem('cubby-seen-local', JSON.stringify(seen));
  }, SEED, SEEN);
  await page.reload({ waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(1500);
  const booted = await page.evaluate(() => typeof render === 'function' && !!activeBaby() && activeBaby().name);
  ok('the app booted with Bo as the active baby', booted === 'Bo', booted);

  const cardOf = () => page.evaluate(() => {
    const act = document.querySelector('[data-act="openGrowVideo"]');
    const txt = (document.querySelector('.mem-actions') || {}).innerText || '';
    return { act: !!act, actText: act ? act.innerText : '', title: /Watch Bo grow/.test(txt),
      calm: /Add one more monthly photo to make the video/.test(txt) };
  });

  console.log('A. the Memories card');
  let filled = await page.evaluate(STAGE([0, 1, 2, 6]));
  ok('four monthly photos are on the grid', filled === 4, filled);
  let c4 = await cardOf();
  ok('with 4 monthly photos the card "Watch Bo grow" shows and is tappable', c4.act && /Watch Bo grow/.test(c4.actText), c4);
  const noRec = await page.evaluate(() => { const keep = window.MediaRecorder; window.MediaRecorder = undefined; render();
    const has = !!document.querySelector('[data-act="openGrowVideo"]') || /Watch Bo grow/.test(document.body.innerText);
    window.MediaRecorder = keep; render(); return has; });
  ok('where the browser cannot record a video the card is not shown at all', noRec === false);
  filled = await page.evaluate(STAGE([3]));
  const c1 = await cardOf();
  ok('with 1 monthly photo nothing offers the video', filled === 1 && !c1.act, c1);
  ok('with 1 monthly photo there is at most the calm line, never a bare title', !c1.title || c1.calm, c1);
  const opened1 = await page.evaluate(() => { closeSheet(); try { UI_ACTIONS.openGrowVideo(); } catch (e) { return 'threw ' + e.message; }
    return /Share the video/.test((document.getElementById('sheet') || {}).innerText || '') && document.getElementById('sheet').classList.contains('show'); });
  ok('and the action itself opens no video sheet with 1 photo', opened1 === false, opened1);
  filled = await page.evaluate(STAGE([0, 1, 2, 6], true));
  const loss = await page.evaluate(() => {
    const html = typeof renderMemories === 'function' ? renderMemories() : '';
    let opened = null;
    try { closeSheet(); UI_ACTIONS.openGrowVideo(); opened = document.getElementById('sheet').classList.contains('show'); } catch (e) { opened = 'threw ' + e.message; }
    return { holding: !!myLossHolding(), grow: /Watch Bo grow|openGrowVideo|Add one more monthly photo/.test(html), body: /Watch Bo grow/.test(document.body.innerText), opened };
  });
  ok('under loss holding the card is not in the Memories markup or on screen', loss.holding && !loss.grow && !loss.body, loss);
  ok('under loss holding the action opens nothing', loss.opened === false, loss);
  const back = await page.evaluate(() => { state.lossHolding = null; return /Watch Bo grow/.test(renderMemories()); });
  ok('companion: the same markup does carry the card once holding is cleared', back === true);

  console.log('B. the frame plan');
  const plan = await page.evaluate(() => {
    if (typeof growPlan !== 'function') return null;
    const pick = (p) => ({ slots: p.frames.map((f) => f.slot), labels: p.frames.map((f) => f.label), ids: p.frames.map((f) => f.photoId),
      caption: p.caption, frameMs: p.frameMs, fadeMs: p.fadeMs, durationMs: p.durationMs });
    const m = {}; [0, 1, 2, 3, 4, 5, 6, 7].forEach((s) => { m[s] = { photoId: 'x' + s }; });
    return {
      mixed: pick(growPlan({ 24: { photoId: 'd' }, 0: { photoId: 'a' }, 15: { photoId: 'c' }, 12: { photoId: 'y' }, 1: { photoId: 'b' } })),
      seven: pick(growPlan(m)),
      eighteen: pick(growPlan({ 18: { photoId: 'e' }, 2: { photoId: 'f' } })),
    };
  });
  ok('growPlan is exposed', !!plan);
  if (plan) {
    ok('frames run in slot order, oldest first', JSON.stringify(plan.mixed.slots) === '[0,1,12,15,24]' && plan.mixed.ids.join() === 'a,b,y,c,d', plan.mixed);
    ok('the labels are Newborn, 1 month, 1 year, 15 months, 2 years',
      JSON.stringify(plan.mixed.labels) === JSON.stringify(['Newborn', '1 month', '1 year', '15 months', '2 years']), plan.mixed.labels);
    ok('2 months and 18 months read in full', JSON.stringify(plan.eighteen.labels) === JSON.stringify(['2 months', '18 months']), plan.eighteen.labels);
    ok('each frame lasts about 1.6s with a short cross-fade', plan.seven.frameMs >= 1400 && plan.seven.frameMs <= 1800 && plan.seven.fadeMs > 0 && plan.seven.fadeMs < plan.seven.frameMs / 2, plan.seven);
    ok('the duration is frames x the per-frame time', plan.seven.durationMs === 8 * plan.seven.frameMs, plan.seven);
    const secs = Math.round(8 * plan.seven.frameMs / 1000);
    ok('the caption reads "Newborn to 7 months · N seconds"', plan.seven.caption === 'Newborn to 7 months · ' + secs + ' seconds', plan.seven.caption);
    ok('the caption is built from the first and last slot', plan.mixed.caption.indexOf('Newborn to 2 years · ') === 0 && plan.eighteen.caption.indexOf('2 months to 18 months · ') === 0, [plan.mixed.caption, plan.eighteen.caption]);
    ok('no em dash in the caption', !/—/.test(plan.seven.caption + plan.mixed.caption));
  }

  console.log('C. recording, on the device');
  await page.evaluate(STAGE([0, 1, 2, 6]));
  const reqsBefore = [];
  const onReq = (r) => { if (!/^(data|blob):/.test(r.url())) reqsBefore.push(r.url()); };
  page.on('request', onReq);
  const rec = await page.evaluate(async () => {
    if (typeof recordGrowVideo !== 'function' || typeof growPlan !== 'function') return null;
    const p = growPlan(monthlyMap());
    const t0 = performance.now();
    try {
      const r = await recordGrowVideo(p);
      return { size: r.blob && r.blob.size, type: r.blob && r.blob.type, mime: r.mime, durationMs: r.durationMs, frames: p.frames.length,
        frameMs: p.frameMs, wall: Math.round(performance.now() - t0), isBlob: r.blob instanceof Blob };
    } catch (e) { return { err: String(e && e.message || e) }; }
  });
  page.off('request', onReq);
  ok('recordGrowVideo is exposed and resolves', !!rec && !rec.err, rec);
  if (rec && !rec.err) {
    ok('it gives a non-empty Blob', rec.isBlob && rec.size > 1000, rec);
    ok('of a video type, and says which', /^video\/(mp4|webm)/.test(rec.type) && rec.mime.split(';')[0] === rec.type.split(';')[0], rec);
    const want = rec.frames * rec.frameMs;
    ok('lasting about frames x per-frame time (4 x ' + rec.frameMs + 'ms)', rec.frames === 4 && rec.durationMs >= want * 0.9 && rec.durationMs <= want * 1.25, rec);
  }
  ok('nothing left the device while it was made', reqsBefore.length === 0, reqsBefore);

  console.log('D. the sheet');
  await page.evaluate(STAGE([0, 1, 2, 6]));
  // The card sits under the Make something list (board 4A): bring it clear of the tab bar first.
  await page.evaluate(() => document.querySelector('[data-act="openGrowVideo"]').scrollIntoView({ block: 'center' }));
  await page.click('[data-act="openGrowVideo"]').catch((e) => errs.push('click: ' + e.message));
  await sleep(400);
  const sh = await page.evaluate(() => {
    const s = document.getElementById('sheet');
    const btns = [...s.querySelectorAll('button')].map((b) => ({ t: b.innerText.trim(), act: b.getAttribute('data-act'), on: !!b.getAttribute('onclick') }));
    return { open: s.classList.contains('show'), text: s.innerText, btns, bars: s.querySelectorAll('.gv-bar').length,
      eyebrow: (s.querySelector('.gv-eyebrow') || {}).textContent || '', age: (s.querySelector('.gv-age') || {}).textContent || '' };
  });
  ok('tapping the card opens the sheet', sh.open, sh.text.slice(0, 120));
  const share = sh.btns.find((b) => b.t === 'Share the video'), save = sh.btns.find((b) => b.t === 'Save to your phone');
  ok('it offers "Share the video"', !!share, sh.btns);
  ok('and "Save to your phone"', !!save, sh.btns);
  ok('both act through UI_ACTIONS, no inline handler', !!share && !!save && share.act && save.act && !share.on && !save.on, sh.btns);
  ok('the caption line is there', /Newborn to 6 months · \d+ seconds/.test(sh.text), sh.text);
  ok('one progress bar per month', sh.bars === 4, sh.bars);
  ok('a small eyebrow with her name over a large age', /^BO$/i.test(sh.eyebrow.trim()) && /Newborn|month/.test(sh.age), [sh.eyebrow, sh.age]);
  const ready = await page.waitForFunction(() => {
    const b = [...document.querySelectorAll('#sheet button')].find((x) => x.innerText.trim() === 'Save to your phone');
    return b && !b.disabled;
  }, { timeout: 30000 }).then(() => true, () => false);
  ok('the buttons come alive once the video is made', ready);
  const dir = dl.downloadDir();
  const before = new Set(fs.readdirSync(dir));
  await page.evaluate(() => { const b = [...document.querySelectorAll('#sheet button')].find((x) => x.innerText.trim() === 'Save to your phone'); b && b.click(); });
  let saved = [];
  for (let i = 0; i < 40 && !saved.length; i++) {
    await sleep(250);
    saved = fs.readdirSync(dir).filter((n) => !before.has(n) && /\.(mp4|webm)$/.test(n));
  }
  const size = saved.length ? fs.statSync(path.join(dir, saved[0])).size : 0;
  ok('Save to your phone lands a video file', saved.length === 1 && size > 1000, { saved, size });

  console.log('G. what the frames actually show (pixels, not just a non-empty file)');
  const px = await page.evaluate(async () => {
    const p = growPlan(monthlyMap()); const imgs = await growLoadImages(p);
    const src = imgs.map((im) => { const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      const x = c.getContext('2d'); x.drawImage(im, 0, 0); return [...x.getImageData(2, 2, 1, 1).data].slice(0, 3); });
    const c = document.createElement('canvas'); c.width = GROW_W; c.height = GROW_H; const ctx = c.getContext('2d');
    const at = (t, x, y) => { growDrawFrame(ctx, imgs, p, t, 'BO'); return [...ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data].slice(0, 3); };
    const P = [GROW_W * 0.15, GROW_H * 0.4];
    const pad = GROW_W * 0.045, gap = GROW_W * 0.012, bw = (GROW_W - pad * 2 - gap * (p.frames.length - 1)) / p.frames.length, by = GROW_H * 0.03 + 2;
    const n = p.frames.length, F = p.frameMs, D = p.fadeMs;
    // the stamp sits bottom-left; compare the stamp area with and without a label by drawing the same moment twice
    const stampBox = (t) => { growDrawFrame(ctx, imgs, p, t, 'BO'); return ctx.getImageData(pad, GROW_H * 0.84, GROW_W * 0.5, GROW_H * 0.08).data; };
    const lit = (d) => { let k = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) k++; return k; };
    return { src, first: at(0, ...P), last: at(p.durationMs - 1, ...P), mid: at(F - D / 2, ...P),
      bar0Start: at(5, pad + bw * 0.9, by), bar0Later: at(F + 50, pad + bw * 0.9, by),
      stampLit: lit(stampBox(F / 2)), stampHandover: lit(stampBox(F - D / 2)), n };
  });
  const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
  const between = (m, a, b) => m.every((v, i) => v >= Math.min(a[i], b[i]) - 12 && v <= Math.max(a[i], b[i]) + 12) && !near(m, a, 12) && !near(m, b, 12);
  ok('the first moment shows the first month\'s photo', near(px.first, px.src[0], 14), [px.first, px.src[0]]);
  ok('the last moment shows the last month\'s photo', near(px.last, px.src[px.n - 1], 14), [px.last, px.src[px.n - 1]]);
  ok('halfway through a fade, the two photos are blended', between(px.mid, px.src[0], px.src[1]), [px.mid, px.src[0], px.src[1]]);
  ok('the first progress bar starts empty and fills once its month has played', !near(px.bar0Start, [255, 255, 255], 6) && near(px.bar0Later, [255, 255, 255], 6), [px.bar0Start, px.bar0Later]);
  ok('the age stamp is drawn (white type in the stamp area)', px.stampLit > 500, px.stampLit);
  ok('and dims while it hands over to the next age', px.stampHandover < px.stampLit / 2, [px.stampHandover, px.stampLit]);

  console.log('H. a phone that pauses, a change of photos, and trying again');
  const intr = await page.evaluate(async () => {
    const p = growPlan(monthlyMap()); const out = {};
    // cancel: a baby or photo change stops the recording instead of leaving two encoders running
    let ctl = {}; let t0 = performance.now();
    const c1 = recordGrowVideo(p, ctl).then(() => 'resolved', (e) => e.message);
    await new Promise((r) => setTimeout(r, 600)); ctl.cancel && ctl.cancel();
    out.cancel = await c1; out.cancelMs = Math.round(performance.now() - t0);
    // paused: the screen locks mid-recording; the half-made video is thrown away, not handed over
    ctl = {};
    const c2 = recordGrowVideo(p, ctl).then(() => 'resolved', (e) => e.message);
    await new Promise((r) => setTimeout(r, 600));
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    out.paused = await c2;
    delete document.hidden;
    return out;
  });
  ok('cancelling stops the recording at once', intr.cancel === 'cancelled' && intr.cancelMs < 2500, intr);
  ok('a recording the phone paused is thrown away, not saved as a frozen video', intr.paused === 'paused', intr);
  const sheetRetry = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    closeSheet(); _grow = null; openGrowVideo(); await wait(500);
    const old = _grow;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange')); delete document.hidden;
    await wait(800);
    const st = () => (document.getElementById('gvStatus') || {}).textContent || '';
    const retry = () => { const b = document.getElementById('gvRetry'); return !!b && !b.hidden; };
    const a = { status: st(), retry: retry(), saveDisabled: document.getElementById('gvSave').disabled };
    UI_ACTIONS.retryGrowVideo(); await wait(300);
    const b = { status: st(), retry: retry(), making: !!_grow.making, same: _grow === old };
    return { a, b };
  });
  ok('after a pause the sheet says so, calmly, and offers Try again', /Paused while Cubby was in the background/.test(sheetRetry.a.status) && sheetRetry.a.retry && sheetRetry.a.saveDisabled, sheetRetry.a);
  ok('Try again starts a fresh recording', /Making your video/.test(sheetRetry.b.status) && !sheetRetry.b.retry && sheetRetry.b.making, sheetRetry.b);
  const swap = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const old = _grow;
    const m = monthlyMap(); const slots = Object.keys(m).map(Number);
    m[slots[1]].photoId = m[slots[0]].photoId;   // a different set of photos = a different video
    openGrowVideo(); await wait(1200);
    return { oldFailed: old.failed, oldMaking: !!old.making, fresh: _grow !== old, freshMaking: !!_grow.making };
  });
  ok('changing the photos stops the old recording and starts the new one', swap.fresh && swap.oldFailed && !swap.oldMaking && swap.freshMaking, swap);
  await page.evaluate(() => { try { if (_grow && _grow.ctl && _grow.ctl.cancel) _grow.ctl.cancel(); } catch (e) {} closeSheet(); });

  /* CEO review of #51 (6 Dec 2026): a baby with no name yet read "Watch  grow" on the card, the sheet title
     and the preview eyebrow, and the video drew an empty name line. Unnamed reads "Watch them grow", and
     the eyebrow is left out, on the sheet and on the video. A blank of spaces counts as no name. */
  console.log('I. a baby with no name yet');
  await sleep(300);
  const unnamed = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const b = activeBaby(); const keep = b.name; const out = {};
    // the heading's own words; the teaching layer may add its info dot (.lg-i) inside it
    const titleOf = () => { const t = document.querySelector('#sheet h2'); if (!t) return ''; const c = t.cloneNode(true); c.querySelectorAll('.lg-i').forEach((x) => x.remove()); return c.textContent; };
    const eyebrowOf = () => { const e = document.querySelector('#sheet .gv-eyebrow'); return e ? e.textContent : null; };
    // What the video draws: every string handed to fillText while a short recording is made.
    const drawn = async () => {
      const proto = CanvasRenderingContext2D.prototype, orig = proto.fillText, seen = [];
      proto.fillText = function (s, ...rest) { seen.push(String(s)); return orig.call(this, s, ...rest); };
      try { const all = growPlan(monthlyMap()); const p = growPlan({ [all.frames[0].slot]: { photoId: all.frames[0].photoId }, [all.frames[1].slot]: { photoId: all.frames[1].photoId } }); await recordGrowVideo(p, {}); }
      finally { proto.fillText = orig; }
      return seen;
    };
    for (const nm of ['', '   ']) {
      b.name = nm; render();
      const card = renderMemories();
      closeSheet(); _grow = null; openGrowVideo(); await wait(300);
      out[JSON.stringify(nm)] = { card: (card.match(/Watch[^<]*grow/) || [''])[0], title: titleOf(), eyebrow: eyebrowOf() };
      try { if (_grow && _grow.ctl && _grow.ctl.cancel) _grow.ctl.cancel(); } catch (e) {} closeSheet(); await wait(200);
    }
    out.video = await drawn();
    b.name = 'Bo'; render();
    closeSheet(); _grow = null; openGrowVideo(); await wait(300);
    out.named = { card: (renderMemories().match(/Watch[^<]*grow/) || [''])[0], title: titleOf(), eyebrow: eyebrowOf() };
    try { if (_grow && _grow.ctl && _grow.ctl.cancel) _grow.ctl.cancel(); } catch (e) {} closeSheet(); await wait(200);
    out.namedVideo = await drawn();
    b.name = keep; render();
    return out;
  });
  for (const nm of ['""', '"   "']) {
    const u = unnamed[nm];
    ok('unnamed (' + nm + '): the card reads "Watch them grow"', u.card === 'Watch them grow', u);
    ok('unnamed (' + nm + '): so does the sheet title', u.title === 'Watch them grow', u);
    ok('unnamed (' + nm + '): the preview has no empty eyebrow', u.eyebrow === null, u);
  }
  ok('unnamed: the video never draws an empty line', unnamed.video.length > 0 && unnamed.video.every((s) => s.trim() !== ''), unnamed.video.slice(0, 12));
  ok('unnamed: the video still draws the ages', unnamed.video.includes('Newborn'), unnamed.video.slice(0, 12));
  ok('companion: named, the card, title and eyebrow carry the name', unnamed.named.card === 'Watch Bo grow' && unnamed.named.title === 'Watch Bo grow' && /^Bo$/i.test(unnamed.named.eyebrow || ''), unnamed.named);
  ok('companion: named, the video draws the name, so the matcher can see it', unnamed.namedVideo.includes('BO'), unnamed.namedVideo.slice(0, 12));
  await sleep(500);
  await page.evaluate(STAGE([0, 1, 2, 6]));
  await page.evaluate(() => document.querySelector('[data-act="openGrowVideo"]').scrollIntoView({ block: 'center' }));
  await page.click('[data-act="openGrowVideo"]').catch((e) => errs.push('click: ' + e.message));
  await sleep(300);

  console.log('E. 320px');
  await page.setViewport({ width: 320, height: 640, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await sleep(400);
  const over = () => page.evaluate(() => {
    const W = document.documentElement.clientWidth;
    const bad = [];
    document.querySelectorAll('#sheet.show *, .mem-actions *').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width && (r.right > W + 0.5 || r.left < -0.5)) bad.push((el.className || el.tagName) + ' ' + Math.round(r.left) + '..' + Math.round(r.right));
    });
    const sc = document.getElementById('scroll');
    return { W, docW: document.documentElement.scrollWidth, scrollW: sc ? sc.scrollWidth - sc.clientWidth : 0, bad: bad.slice(0, 8) };
  });
  const o1 = await over();
  ok('the sheet fits 320px', o1.docW <= o1.W && !o1.bad.length, o1);
  await page.evaluate(() => closeSheet());
  await sleep(300);
  const o2 = await over();
  ok('the Memories view fits 320px', o2.docW <= o2.W && o2.scrollW <= 0 && !o2.bad.length, o2);

  console.log('F. page errors: ' + (errs.length ? errs.join(' | ') : 'none'));
  ok('no page errors', errs.length === 0, errs);
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
