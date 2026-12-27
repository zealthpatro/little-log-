/* A photo that goes with an entry, or into the album: what is written while its save is out, and after it.
 *
 * The real app/index.html on two children; only PhotoStore.set is held here, so that a row can say when it answers and
 * what. (The real one against the emulator and the rules: test/preg-photo-private-emulator.test.js, section E.)
 *
 *   two    two taps while the photo is out make one entry, and the button says "Saving…"
 *   child  the entry goes to the child its sheet was open for, whatever is opened meanwhile, and a sheet opened since stays
 *   no     the photo did not save: the entry is logged all the same, names no photo, and the toast says so
 *   yes    it did, or is queued on this phone: the entry has its photo
 *   album  a photo, a monthly photo, a card, a poster: in the album once, for its own child, and only when it is saved;
 *          else no record, nothing replaced, and the screen it came from is still there with the photo
 *
 *   node test/entry-photo-save.test.js [<base url of this tree's server>] [--self-test]     ONLY=two,no picks sections
 *   --self-test: each broken copy of app/index.html turns its own row red.
 */
'use strict';
const fs = require('fs'), path = require('path');
const puppeteer = require('../tools/node_modules/puppeteer-core');
const { downloadBehavior } = require('../tools/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv.slice(2).find((a) => /^http/.test(a)) || 'http://localhost:8080';
const SELF_TEST = process.argv.includes('--self-test'), ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOST = 'Logged. The photo didn’t save.';
const NO = { status: 'failed', reason: 'permission-denied', code: 'permission-denied' };
const KINDS = [
  ['solids', 'saveSolids()', () => { openFeed(); feedDraft.method = 'solids'; feedDraft.foods = ['Banana']; feedDraft.photoData = window.__pic; renderFeedSheet(); }, () => openActivity(), 'Add to the day'],
  ['activity', 'saveActivity()', () => { openActivity(); activityDraft.activity = 'First swim'; activityDraft.photoData = window.__pic; renderActivitySheet(); }, () => openFeed(), 'Feed'],
];

function runner(browser, body) {
  const out = { pass: 0, red: [], lines: [] };
  const ok = (n, c, x) => { if (c) { out.pass++; out.lines.push('  ok   ' + n); } else { out.red.push(n); out.lines.push('  FAIL ' + n + (x === undefined ? '' : '  ' + JSON.stringify(x).slice(0, 400))); } };
  const open = async () => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: downloadBehavior() }), p = await ctx.newPage();
    p.on('pageerror', (e) => ok('no error on the page', false, e.message)); await p.setBypassServiceWorker(true);
    if (body) { await p.setRequestInterception(true); p.on('request', (r) => (new URL(r.url()).pathname === '/app/' ? r.respond({ status: 200, contentType: 'text/html', body }) : r.continue())); }
    await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await p.waitForFunction(() => typeof state !== 'undefined' && typeof render === 'function' && !document.querySelector('.boot'), { timeout: 20000 });
    await p.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 600; c.height = 600; const x = c.getContext('2d'); x.fillStyle = '#c96'; x.fillRect(0, 0, 600, 600); window.__pic = c.toDataURL('image/jpeg', 0.7);
      const baby = (id, name) => ({ id, name, birth: Date.now() - 240 * 86400000, sex: 'F', solidsStarted: true, routines: [], allergies: [], avatarPhotoId: 'av' });
      state.babies = [baby('b1', 'Mae'), baby('b2', 'Kit')]; state.activeBabyId = 'b1'; state.pregnancy = null; state.events = []; state.photos = [];
      window.__held = []; PhotoStore.set = (id, data) => new Promise((r) => { PhotoStore.map[id] = data; window.__held.push([id, r]); });
      closeSheet(); go('home');
    });
    await sleep(300);
    // What a finger does: whatever is on top at the middle of the button gets the tap.
    p.tapOn = (sel) => p.evaluate((sel) => { const b = document.querySelector(sel); if (!b) return 'none'; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (e) e.click(); return !!e && b.contains(e); }, sel);
    p.held = (n) => p.waitForFunction((n) => window.__held.length >= n, { timeout: 8000 }, n).then(() => true, () => false);
    p.answer = async (r) => { await p.evaluate((r) => { document.getElementById('toast').textContent = ''; window.__held.splice(0).forEach((h) => h[1](r)); }, r); await sleep(350); };
    p.now = (type) => p.evaluate((type) => ({ ev: state.events.filter((e) => e.type === type).map((e) => ({ on: e.babyId, photo: e.photoId || null, words: e.notes || e.activity })), pics: state.photos.map((x) => ({ on: x.babyId, slot: x.slot, deleted: !!x.deleted, photo: x.photoId })),
      toast: document.getElementById('toast').textContent, sheet: (document.querySelector('#sheet.show h2') || {}).textContent || '', loader: !!document.getElementById('loaderOv'), held: window.__held.length, editor: !!photoEditor }), type);
    p.done = () => ctx.close(); return p;
  };
  const S = {};
  for (const [what, save, start, other, title] of KINDS) {
    const type = what === 'solids' ? 'feed' : 'activity', btn = `#sheet [onclick="${save}"]`;
    const out1 = async (p) => { await p.evaluate(start); await sleep(350); await p.tapOn(btn); ok(`(${what}: the photo is out)`, await p.held(1)); };
    S['two-' + what] = async () => {
      const p = await open(); await out1(p);
      const b = await p.evaluate((s) => { const e = document.querySelector(s); return e && { text: e.textContent, off: e.disabled }; }, btn);
      ok(`${what}: while the photo is out the button says Saving…`, !!b && b.text === 'Saving…' && b.off, b);
      await sleep(1100); await p.tapOn(btn); await p.evaluate(what === 'solids' ? () => { saveSolids(); } : () => { saveActivity(); }); await sleep(150); // tapped, and called past the button
      await p.evaluate(() => window.__held.shift()[1]({ status: 'saved' })); await sleep(1100); await p.answer({ status: 'saved' }); // a second one answers later, as it was sent later
      const n = await p.now(type);
      ok(`${what}: two taps make one entry`, n.ev.length === 1, n.ev); await p.done();
    };
    S['child-' + what] = async () => {
      const p = await open(); await out1(p); await p.evaluate(() => switchBaby('b2')); await sleep(100); await p.answer({ status: 'saved' }); let n = await p.now(type);
      ok(`${what}: another child on screen since, the entry is on its own child`, n.ev.length === 1 && n.ev[0].on === 'b1', n.ev); await p.done();
      const q = await open(); await out1(q); await q.evaluate(() => switchBaby('b2')); await q.evaluate(other); await sleep(350); await q.answer({ status: 'saved' }); n = await q.now(type);
      ok(`${what}: and with a sheet open for that other child too`, n.ev.length === 1 && n.ev[0].on === 'b1', n.ev);
      ok(`${what}: the sheet opened since stays`, n.sheet.indexOf(title) === 0, n.sheet); await q.done();
    };
    S['no-' + what] = async () => {
      const p = await open(); await out1(p); await p.answer(NO); const n = await p.now(type);
      ok(`${what}: the entry is logged though its photo did not save`, n.ev.length === 1 && n.ev[0].on === 'b1' && /Banana|First swim/.test(n.ev[0].words), n.ev);
      ok(`${what}: it names no photo`, n.ev.length === 1 && n.ev[0].photo === null, n.ev);
      ok(`${what}: the toast says so`, n.toast.trim().indexOf(LOST) === 0 && !/device/.test(n.toast), n.toast); ok(`${what}: and its sheet is closed`, n.sheet === '', n.sheet); await p.done();
    };
    S['yes-' + what] = async () => {
      for (const status of ['saved', 'pending']) { const p = await open(); await out1(p); await p.answer({ status }); const n = await p.now(type); ok(`${what}: ${status}, the entry has its photo`, n.ev.length === 1 && !!n.ev[0].photo && /logged/.test(n.toast) && n.sheet === '', n); await p.done(); }
    };
  }
  const poster = (fn) => new Function(`const im = new Image(); im.src = window.__pic; cardDraft = { month: 3, photoData: im }; window._lastCard = window.__pic; openSheet('<h2>Its card</h2><button class="btn-primary" onclick="${fn}()">Save to gallery</button>', 'star');`);
  const ALBUM = [
    ['a photo', () => { go('album'); makeMomentFromPhoto(window.__pic, 'By the sea', Date.now()); }, '[onclick="savePhoto()"]', (n) => n.editor],
    ['a card', poster('saveCardImg'), '#sheet [onclick="saveCardImg()"]', (n) => n.sheet === 'Its card'],
    ['a poster', poster('savePosterImg'), '#sheet [onclick="savePosterImg()"]', (n) => n.sheet === 'Its card'],
    ['a monthly photo', () => { state.photos = [{ id: 'old', babyId: 'b1', photoId: 'old', slot: 3, createdAt: 1 }]; go('album'); pendingMonth = 3; const f = new File([Uint8Array.from(atob(window.__pic.split(',')[1]), (c) => c.charCodeAt(0))], 'a.jpg', { type: 'image/jpeg' }); handleMonthly({ files: [f], value: '' }); }, '#sheet .btn-primary', (n) => /^Make it just right/.test(n.sheet)],
  ];
  for (const [what, start, btn, there] of ALBUM) S['album-' + what] = async () => {
    const go1 = async () => { const p = await open(); await p.evaluate(start); await sleep(900); p.first = (await p.now()).sheet; const t = await p.tapOn(btn); ok(`(${what}: its save is out)`, t === true && await p.held(1), t); return p; };
    const mine = (n) => n.pics.filter((x) => x.photo !== 'old'), old = (n) => n.pics.filter((x) => x.photo === 'old')[0];
    const p = await go1(); await p.answer(NO); let n = await p.now();
    ok(`${what}: not saved, no record in the album`, mine(n).length === 0, n.pics);
    ok(`${what}: the screen it came from is still there, free to use`, there(n) && n.sheet === p.first && !n.loader, n);
    ok(`${what}: the toast says it did not save, and nothing about this device`, /didn.t save|allowed|permission/i.test(n.toast) && !/device|saved to|added/i.test(n.toast), n.toast);
    if (old(n)) ok(`${what}: the one it was to replace is still in its place`, !old(n).deleted, n.pics);
    await p.tapOn(btn); ok(`(${what}: the next try is out)`, await p.held(1)); await p.answer({ status: 'saved' }); n = await p.now(); ok(`${what}: the next try saves it, once, and its screen closes`, mine(n).length === 1 && !n.loader && !there(n), n); await p.done();
    const q = await go1(); await sleep(200); const again = await q.tapOn(btn); if (what === 'a photo') await q.evaluate(() => { savePhoto(); }); await sleep(200); await q.evaluate(() => { state.activeBabyId = 'b2'; }); await q.answer({ status: 'saved' }); n = await q.now();
    ok(`${what}: while it is out its button cannot be tapped`, again !== true, again);
    ok(`${what}: two taps put it in the album once`, mine(n).length === 1, n.pics); ok(`${what}: under its own child, whoever is up now`, mine(n).every((x) => x.on === 'b1') && (!old(n) || old(n).deleted), n.pics);
    if (what !== 'a monthly photo') ok(`${what}: and it says whose album`, (n.toast + n.sheet).includes('Saved to Mae\'s album'), n); await q.done();
  };
  return { out, S };
}

/* [what is broken, from, to, the section that has to see it, the row] */
const COPIES = [
  ['a second tap goes through', "  if(feedDraft.saving) return;\n", '', 'two-solids', 'two taps make one entry'],
  ['a second tap goes through', "  if(activityDraft.saving) return;\n", '', 'two-activity', 'two taps make one entry'],
  ['the button does not say so', ", 'saveSolids()':()=>feedDraft, 'saveActivity()':()=>activityDraft };", " };\nconst SAVE_BUTTONS_E={ 'saveSolids()':()=>feedDraft, 'saveActivity()':()=>activityDraft };", 'two-activity', 'the button says Saving'],
  ['the child is looked up after the wait', 'commitEvent(payload,targets);\n  if(SAVE', 'commitEvent(payload);\n  if(SAVE', 'child-solids', 'a sheet open for that other child too'],
  ['a late answer closes whatever is up', 'if(SAVE_BUTTONS[k]()===d&&saveSheetIsUp(k)) closeSheet();', 'closeSheet();', 'child-activity', 'the sheet opened since stays'],
  ['the entry names a photo that did not save', "if(pregPhotoSaved(r)) payload.photoId=pid; else said=", "payload.photoId=pid; if(!pregPhotoSaved(r)) said=", 'no-solids', 'it names no photo'],
  ['nothing is said about it', " else said='Logged. The photo didn’t save.';", '', 'no-activity', 'the toast says so'],
  ['the entry is dropped with its photo', "if(pregPhotoSaved(r)) payload.photoId=pid; else said='Logged. The photo didn’t save.';", "if(!pregPhotoSaved(r)) return; payload.photoId=pid;", 'no-solids', 'the entry is logged though'],
  ['one queued on the phone counts as lost', "if(pregPhotoSaved(r)) payload.photoId=pid; else", "if(r.status==='saved') payload.photoId=pid; else", 'yes-solids', 'pending, the entry has its photo'],
  ['the album takes a photo that did not save', '  if(pregPhotoSaved(r)) return true;\n', '  return true;\n', 'album-a card', 'no record in the album'],
  ['the loader stays up', "  if(here()) hideLoader();", '', 'album-a poster', 'free to use'],
  ['the screen can be tapped again meanwhile', "let r; showLoader(['Tucking it into the album']);", 'let r;', 'album-a photo', 'its button cannot be tapped'],
  ['Done can be tapped again meanwhile', "if(!ed||ed._saving) return;", 'if(!ed) return;', 'album-a photo', 'two taps put it in the album once'],
  ['a photo goes to the child up now', "rec={id:uid(),babyId:b.id,photoId:pid,caption:ed.captionText", "rec={id:uid(),babyId:state.activeBabyId,photoId:pid,caption:ed.captionText", 'album-a photo', 'under its own child'],
  ['a card goes to the child up now', "babyId:b.id,photoId:pid,caption:slotLabel(month)", "babyId:state.activeBabyId,photoId:pid,caption:slotLabel(month)", 'album-a card', 'under its own child'],
  ['a poster goes to the child up now', "babyId:b.id,photoId:pid,caption:'Birth poster'", "babyId:state.activeBabyId,photoId:pid,caption:'Birth poster'", 'album-a poster', 'under its own child'],
  ['a photo is called saved whatever its save answered', "if(!await putPhoto(pid,small.toDataURL('image/jpeg',0.7))){", "if(await putPhoto(pid,small.toDataURL('image/jpeg',0.7)),false){", 'album-a photo', 'no record in the album'],
  ['Done stays shut after a save that failed', "{ ed._saving=false; if(_doneShot===shot)", "{ if(_doneShot===shot)", 'album-a photo', 'the next try'],
  ['the album names the child up now', "render(); toast('Saved to '+b.name+\"'s album\");\n  });\n  tmp.src=window._lastCard;\n}\n\n/* ---- Then", "render(); toast('Saved to '+activeBaby().name+\"'s album\");\n  });\n  tmp.src=window._lastCard;\n}\n\n/* ---- Then", 'album-a card', 'it says whose album'],
  ['a monthly photo goes to the child up now', "babyId:baby,photoId:pid,slot:i,", "babyId:state.activeBabyId,photoId:pid,slot:i,", 'album-a monthly photo', 'under its own child'],
  ['a monthly photo replaces the one of the child up now', 'monthlyMap(baby);', 'monthlyMap();', 'album-a monthly photo', 'under its own child'],
  ['a monthly photo that did not save is gone', 'if(myUid()===me&&(state.babies||[]).some(b=>b.id===baby)) frameMonthly(f,i,baby); return;', 'return;', 'album-a monthly photo', 'the next try'],
  ['its sheet stays after it saved', "closeSheet(); await persist(); render(); toast(slotLabel(i)+' photo added');", "await persist(); render(); toast(slotLabel(i)+' photo added');", 'album-a monthly photo', 'its screen closes'],
];

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], downloadBehavior: downloadBehavior() });
  let bad = 0; const t0 = Date.now(), secs = () => Math.round((Date.now() - t0) / 1000);
  const pool = async (jobs, k) => { const q = jobs.slice(); await Promise.all(Array.from({ length: k }, async () => { while (q.length) await q.shift()(); })); };
  try {
    const { out, S } = runner(browser), keys = Object.keys(S).filter((k) => !ONLY.length || ONLY.some((o) => k.indexOf(o) === 0));
    await pool(keys.map((k) => async () => { try { await S[k](); } catch (e) { out.red.push(k); out.lines.push(`  FAIL ${k} stopped: ${e.message}`); } }), 3);
    out.lines.forEach((l) => console.log(l)); bad = out.red.length; console.log(`ENTRY-PHOTO-SAVE: ${out.pass} passed, ${bad} failed (${secs()} s)`);
    if (SELF_TEST && !bad) {
      const src = fs.readFileSync(path.join(__dirname, '../app/index.html'), 'utf8'); let missed = 0;
      await pool(COPIES.map(([what, from, to, sec, row]) => async () => {
        if (src.split(from).length !== 2) { missed++; console.log(`  NOT CAUGHT ${what}: its line is not there exactly once`); return; }
        const r = runner(browser, src.replace(from, () => to)); let stopped = ''; try { await r.S[sec](); } catch (e) { stopped = e.message; }
        const hit = r.out.red.find((n) => n.indexOf(row) >= 0); if (!hit) missed++;
        console.log(hit ? `  CAUGHT ${what} (${hit})` : `  NOT CAUGHT ${what}${stopped ? ', stopped: ' + stopped : ''}; red were ${JSON.stringify(r.out.red)}`);
      }), 3);
      console.log(`ENTRY-PHOTO-SAVE: ${COPIES.length} broken copies, ${missed} not caught (${secs()} s)`); bad += missed;
    }
  } finally { await Promise.race([browser.close(), sleep(4000)]); }
  console.log(bad ? 'ENTRY-PHOTO-SAVE: FAIL' : 'ENTRY-PHOTO-SAVE: PASS');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
