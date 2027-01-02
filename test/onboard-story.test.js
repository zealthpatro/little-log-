/* The full-screen first open (app/onboard-story.js), founder-approved 24 Dec 2026 from the Design canvas.
 *
 *   A. the new-parent path, by real clicks: the step order, one privacy line per step, the progress strip
 *      and the back arrow, the records it leaves (one baby with its feed type, one nappy, who you are),
 *      the funnel steps in order, and nothing left on screen at the end
 *   B. the parent sets the pace: no step moves on by itself, and a tap on the scene or an edge does nothing
 *   C. back past the save edits the same baby rather than adding a second one; twins make two
 *   D. expecting writes a pregnancy with its plan; trying writes one period; neither writes a baby
 *   E. "Something else": loss holds the quiet page with no baby and no reminders; helping and looking write nothing
 *   F. a joining partner: two steps, who they are goes through LL.saveIdentity, then onDone
 *   G. See the welcome again: every screen, nothing written. state, storage and every write door unchanged
 *   H. config/app: words and {baby} apply, a skip of a skippable step applies, bad words and a skip of a
 *      step that saves something are dropped, rollout off hands the first open back to the sheets
 *   I. the reminder primer never names a medicine or a dose (R1/C7); its Not now asks nothing
 *   J. the offline settingup screen, honest, with a way on
 *   K. copy: no em or en dash anywhere, every title starts with a capital
 *   L. reduced motion: a fade, never a slide
 *   M. no page errors
 *
 *   node test/onboard-story.test.js <base url of this tree's server>
 * Fictional family: Bo (baby), Maya (mum), Sam (joining partner).
 */
'use strict';
const puppeteer = require(require('path').join(__dirname, '..', 'tools', 'node_modules', 'puppeteer-core'));
const { downloadBehavior } = require('../tools/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2];
if (!BASE) { console.error('Pass the base URL of the server for THIS tree, e.g. node test/onboard-story.test.js http://localhost:7821'); process.exit(2); }
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400000;
// Pinned to the 10th at 13:00 local: no run crosses a day, a month or quiet hours.
const CLOCK = (() => { const d = new Date(); d.setDate(10); d.setHours(13, 0, 0, 0); return d.getTime(); })();
const ymd = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const EMPTY = { babies: [], activeBabyId: null, events: [], settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'us' },
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, illnesses: [], notes: [], pregnancy: null };
const BO = { id: 'b1', name: 'Bo', birth: CLOCK - 20 * DAY, country: 'us', feedType: 'formula', color: '#e8a', routines: [], doctors: [], allergies: [] };
const WITH_BO = Object.assign({}, EMPTY, { babies: [BO], activeBabyId: 'b1',
  events: [{ id: 'd1', type: 'diaper', kind: 'wet', babyId: 'b1', time: CLOCK - 3600000, authorId: 'local' }] });
const DASH = /[\u2013\u2014]/;

// a pixel of an 8-bit non-interlaced PNG (what puppeteer saves): inflate the scanlines, undo the filters
const zlib = require('zlib');
function pngPixel(buf, px, py) {
  let o = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (o < buf.length) { const len = buf.readUInt32BE(o), type = buf.toString('latin1', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; } else if (type === 'IDAT') idat.push(d); o += 12 + len; }
  const bpp = ct === 6 ? 4 : 3, raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp; let prev = Buffer.alloc(stride); const rows = [];
  for (let y = 0; y < h; y++) { const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) { const a = i >= bpp ? line[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      line[i] = (line[i] + (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? ((a + b) >> 1) : (() => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; })())) & 255; }
    rows.push(line); prev = line; }
  const r = rows[py]; return [r[px * bpp], r[px * bpp + 1], r[px * bpp + 2]];
}

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], downloadBehavior: downloadBehavior() });
  const errs = [];
  const page = async (opts) => {
    opts = opts || {};
    const p = await b.newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    await p.evaluateOnNewDocument((shift, cfg, vvFake) => {
      const R = Date;
      function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
      D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
      window.Date = D;
      if (vvFake) { const vv = new EventTarget(); vv.width = innerWidth; vv.offsetTop = 0; let hh; Object.defineProperty(vv, 'height', { get: () => (hh === undefined ? window.innerHeight : hh), set: (v) => { hh = v; } });   // live like the real one until a test sets it
        Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true }); window.__vv = vv; }
      // a config document planted BEFORE boot, read by the boot's own cache read (?cfgcache=1)
      try { if (cfg) localStorage.setItem('cubby-config-v1', JSON.stringify(cfg)); else localStorage.removeItem('cubby-config-v1'); } catch (e) {}
    }, CLOCK - Date.now(), opts.cfg || null, !!opts.vv);
    await p.setViewport({ width: opts.w || 390, height: opts.h || 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const media = [{ name: 'prefers-color-scheme', value: opts.dark ? 'dark' : 'light' }];
    if (opts.reduce) media.push({ name: 'prefers-reduced-motion', value: 'reduce' });
    await p.emulateMediaFeatures(media);
    const url = BASE + '/app/?e2e=1' + (opts.cfg ? '&cfgcache=1' : '');
    await p.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
    await p.evaluate((s) => { const keep = localStorage.getItem('cubby-config-v1'); localStorage.clear(); if (keep) localStorage.setItem('cubby-config-v1', keep);
      localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local'); }, opts.seed || EMPTY);
    await p.reload({ waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(1500);
    await p.evaluate((needs) => {
      window.__steps = []; const real = window.cubbyStep;
      window.cubbyStep = function (ev, props) { window.__steps.push((props && props.step) + ':' + (props && props.stage)); try { return real && real.apply(this, arguments); } catch (e) {} };
      window.LL = window.LL || {}; if (needs) window.LL.needsIdentity = true;   // a new owner, as in production
    }, !opts.seed);
    return p;
  };
  // a real click on a visible element inside the live panel (or anywhere, for sheets)
  const tap = async (p, sel) => {
    const hit = await p.evaluate((sel) => {
      const e = document.querySelector('#obStory .obs-panel:not(.gone) ' + sel) || document.querySelector(sel);
      if (!e || !e.getClientRects().length) return false; e.click(); return true;
    }, sel);
    await sleep(420);
    return hit;
  };
  const type = async (p, sel, text) => { await p.evaluate((sel) => { const e = document.querySelector(sel); if (e) { e.value = ''; e.focus(); } }, sel); await p.keyboard.type(text); };
  const setDate = (p, id, v) => p.evaluate((id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, id, v);
  const at = (p) => p.evaluate(() => {
    const s = document.getElementById('obStory'); if (!s) return null;
    const pn = s.querySelector('.obs-panel:not(.gone)');
    return { step: pn && pn.getAttribute('data-step'), h1: ((pn && pn.querySelector('h1')) || {}).textContent || '',
      lock: !!(pn && pn.querySelector('.obs-lock')), bar: !!(pn && pn.querySelector('[role="progressbar"]')),
      back: !!(pn && pn.querySelector('[data-obs-act="back"]')), text: (pn && pn.innerText) || '' };
  });
  const records = (p) => p.evaluate(() => ({
    babies: state.babies.map((x) => ({ name: x.name, ft: x.feedType || '' })),
    ev: state.events.map((e) => e.type + ':' + (e.kind || '')),
    preg: state.pregnancy ? { stage: state.pregnancy.stage, due: !!state.pregnancy.dueDate, appts: (state.pregnancy.appts || []).length, periods: (state.pregnancy.periods || []).length } : null,
    me: (window.LL.memberInfo || {})[window.LL.uid || 'local'] || null, needs: !!window.LL.needsIdentity, steps: window.__steps,
    lh: state.lossHolding || null }));
  const allText = [];
  const visit = async (p, seen) => { const a = await at(p); if (a) { seen.push(a); allText.push(a.h1 + '\n' + a.text); } return a; };

  /* ---------------- A. the new-parent path ---------------- */
  {
    const p = await page();
    const seen = [];
    await visit(p, seen);
    ok('A1 the first open is the story, on the stage step', seen[0] && seen[0].step === 'stage', seen[0]);
    ok('A1 the stage step keeps Settings and Log out reachable', /Settings/.test(seen[0].text) && /Log out/.test(seen[0].text));
    await tap(p, '[data-obs-act="stage:baby"]'); await visit(p, seen);
    await type(p, '#obsName0', 'Bo'); await tap(p, '[data-obs-pick="born"][data-v="0"]');
    await tap(p, '[data-obs-act="primary"]'); await visit(p, seen);
    await tap(p, '[data-obs-pick="feed"][data-v="formula"]');
    await tap(p, '[data-obs-act="primary"]'); await visit(p, seen);
    ok('A2 the first-log step closes the step before it', /^Bo is all set up$/.test(seen[seen.length - 1].h1), seen[seen.length - 1].h1);
    await tap(p, '[data-obs-act="log:diaper"]'); await tap(p, '[data-obs-pick="nappy"][data-v="wet"]'); await visit(p, seen);
    await type(p, '#obsMe', 'Maya'); await tap(p, '[data-obs-pick="rel"][data-v="Mum"]');
    await tap(p, '[data-obs-act="primary"]'); await sleep(900); await visit(p, seen);
    ok('A3 setting up ticks in only what is really done', /Saved for your family/.test(seen[seen.length - 1].text) && /Done/.test(seen[seen.length - 1].text), seen[seen.length - 1].text);
    await tap(p, '[data-obs-act="primary"]'); await visit(p, seen);
    const order = seen.map((s) => s.step);
    ok('A4 the steps run stage, who, feeding, firstlog, you, settingup, invite', order.join(',') === 'stage,who,feeding,firstlog,you,settingup,invite', order);
    ok('A5 every step carries the privacy line', seen.every((s) => s.lock), seen.filter((s) => !s.lock).map((s) => s.step));
    ok('A6 every step after the first has the progress strip', seen.slice(1).every((s) => s.bar), seen.filter((s) => !s.bar).map((s) => s.step));
    ok('A7 the back arrow is there until the baby is saved, then on each later step', ['who', 'feeding', 'firstlog', 'you', 'invite'].every((id) => (seen.find((s) => s.step === id) || {}).back), seen.map((s) => s.step + ':' + s.back));
    await tap(p, '[data-obs-act="sec:later"]');
    let a = await at(p); if (a && a.step === 'install') { allText.push(a.h1 + '\n' + a.text); await tap(p, '[data-obs-act="sec:later"]'); }
    await sleep(700);
    ok('A8 the story ends on Home, nothing left over it', !(await p.$('#obStory')) && await p.evaluate(() => (state.babies || []).length === 1));
    const r = await records(p);
    ok('A9 one baby, Bo, fed by bottle', r.babies.length === 1 && r.babies[0].name === 'Bo' && r.babies[0].ft === 'formula', r.babies);
    ok('A9 the nappy is logged', r.ev.join() === 'diaper:wet', r.ev);
    ok('A9 who you are is saved and the identity prompt is spent', r.me && r.me.name === 'Maya' && r.me.relationship === 'Mum' && r.me.setupDone === true && !r.needs, r.me);
    ok('A10 the funnel steps arrive in order, once each', r.steps.join() === 'stage_chosen:baby,details_entered:baby,first_log_offered:baby,invite_offered:baby', r.steps);
    await p.close();
  }

  /* ---------------- B. the parent sets the pace ---------------- */
  {
    const p = await page();
    await tap(p, '[data-obs-act="stage:baby"]');
    await sleep(6000);
    ok('B1 six seconds on a step and it has not moved', (await at(p)).step === 'who');
    // the scene, both edges and the middle of the blank panel: none of them is a tap zone
    for (const [x, y] of [[195, 140], [8, 420], [382, 420], [195, 600]]) { await p.mouse.click(x, y); await sleep(250); }
    ok('B2 taps on the scene and on either edge do nothing', (await at(p)).step === 'who');
    ok('B2 and wrote nothing', (await records(p)).babies.length === 0);
    await p.close();
  }

  /* ---------------- C. back edits, twins ---------------- */
  {
    const p = await page();
    await tap(p, '[data-obs-act="stage:baby"]');
    await type(p, '#obsName0', 'Bo'); await tap(p, '[data-obs-pick="born"][data-v="0"]');
    await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="primary"]');   // feeding saves the baby
    ok('C1 the baby is saved on leaving feeding', (await records(p)).babies.length === 1 && (await at(p)).step === 'firstlog');
    await tap(p, '[data-obs-act="back"]'); await tap(p, '[data-obs-act="back"]');
    ok('C1 back past the save returns to who, with the name kept', (await at(p)).step === 'who' && await p.$eval('#obsName0', (e) => e.value) === 'Bo');
    await type(p, '#obsName0', 'Bo Rivers');
    await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="primary"]');
    let r = await records(p);
    ok('C2 the second save edits the same baby', r.babies.length === 1 && r.babies[0].name === 'Bo Rivers', r.babies);
    await tap(p, '[data-obs-act="back"]'); await tap(p, '[data-obs-act="back"]');
    await tap(p, '[data-obs-act="twins"]'); await type(p, '#obsName1', 'Mo');
    await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="primary"]');
    r = await records(p);
    ok('C4 a twin added on the way back is a new baby, the first kept', r.babies.map((x) => x.name).join() === 'Bo Rivers,Mo', r.babies);
    await p.close();
    const q = await page();
    await tap(q, '[data-obs-act="stage:baby"]');
    await tap(q, '[data-obs-act="twins"]');
    await type(q, '#obsName0', 'Bo'); await type(q, '#obsName1', 'Mo'); await tap(q, '[data-obs-pick="born"][data-v="0"]');
    await tap(q, '[data-obs-act="primary"]');
    ok('C3 the feeding title speaks of both', /are/.test((await at(q)).h1), (await at(q)).h1);
    await tap(q, '[data-obs-act="primary"]');
    r = await records(q);
    ok('C3 twins make two babies', r.babies.map((x) => x.name).join() === 'Bo,Mo', r.babies);
    await q.close();
  }

  /* ---------------- D. expecting and trying ---------------- */
  {
    const p = await page();
    const seen = [];
    await tap(p, '[data-obs-act="stage:expecting"]'); await visit(p, seen);
    await setDate(p, 'pgDate', ymd(CLOCK + 130 * DAY));
    await tap(p, '[data-obs-act="primary"]'); await sleep(900); await visit(p, seen);
    ok('D1 the week reveal names the due date and today\'s week', /^Due /.test(seen[1].h1) && /Week \d+ today/.test(seen[1].text), seen[1]);
    await tap(p, '[data-obs-act="primary"]'); await visit(p, seen);
    ok('D2 the plan lists real visits, never undefined', seen[2].step === 'plan' && !/undefined/.test(seen[2].text) && /Week \d+/.test(seen[2].text), seen[2].text);
    await tap(p, '[data-obs-act="primary"]'); await visit(p, seen);
    await type(p, '#obsMe', 'Maya'); await tap(p, '[data-obs-pick="rel"][data-v="Mum"]');
    await tap(p, '[data-obs-act="primary"]'); await sleep(700); await visit(p, seen);
    ok('D3 expecting runs due, week, plan, you, invite', seen.map((s) => s.step).join() === 'due,week,plan,you,invite', seen.map((s) => s.step));
    ok('D3 every expecting step has the privacy line', seen.every((s) => s.lock));
    const r = await records(p);
    ok('D4 a pregnancy with its appointment plan, and no baby', r.preg && r.preg.stage === 'expecting' && r.preg.due && r.preg.appts > 0 && !r.babies.length, r.preg);
    ok('D4 funnel: stage_chosen, details_entered, invite_offered for pregnancy', r.steps.join() === 'stage_chosen:pregnancy,details_entered:pregnancy,invite_offered:pregnancy', r.steps);
    await p.close();
    const q = await page();
    const tseen = [];
    await tap(q, '[data-obs-act="stage:planning"]'); await visit(q, tseen);
    await setDate(q, 'plLmp', ymd(CLOCK - 12 * DAY));
    await tap(q, '[data-obs-act="primary"]'); await sleep(900); await visit(q, tseen);
    await tap(q, '[data-obs-act="primary"]'); await visit(q, tseen);
    ok('D5 trying runs cycle, private, you', tseen.map((s) => s.step).join() === 'cycle,private,you', tseen.map((s) => s.step));
    const t = await records(q);
    ok('D6 one period, no baby', t.preg && t.preg.stage === 'planning' && t.preg.periods === 1 && !t.babies.length, t.preg);
    await q.close();
  }

  /* ---------------- E. something else ---------------- */
  {
    const p = await page();
    const seen = [];
    await tap(p, '[data-obs-act="stage:else"]'); await visit(p, seen);
    for (const k of ['helping', 'looking']) {
      await tap(p, '[data-obs-act="else:' + k + '"]'); await visit(p, seen);
      await tap(p, '[data-obs-act="back"]');
    }
    await tap(p, '[data-obs-act="else:loss"]'); await visit(p, seen);
    ok('E1 gentle, helping, looking and loss each open', seen.map((s) => s.step).join() === 'gentle,helping,looking,loss', seen.map((s) => s.step));
    ok('E1 none shows a cub count or a progress strip', seen.every((s) => !s.bar));
    ok('E1 each keeps the privacy line', seen.every((s) => s.lock));
    let r = await records(p);
    ok('E2 looking around wrote nothing', !r.babies.length && !r.preg && !r.lh, r);
    await tap(p, '[data-obs-act="primary"]'); await sleep(900);
    r = await records(p);
    ok('E3 loss holds the quiet page, for this parent only', r.lh && r.lh.local && r.lh.local.at > 0 && Object.keys(r.lh).length === 1, r.lh);
    ok('E3 and no baby, no pregnancy, no story left on screen', !r.babies.length && !r.preg && !(await p.$('#obStory')));
    await p.close();
    // another full-shell screen taking #app closes the story quietly, so its Settings route is never hidden
    const q = await page();
    const up = !!(await q.$('#obStory'));
    const w = await q.evaluate(() => { renderCaregiverWaiting(); return { story: !!document.getElementById('obStory'), needs: !!window.LL.needsIdentity }; });
    ok('E4 a caregiver-waiting screen is never under the story, and the identity prompt is kept', up && !w.story && w.needs, { up, w });
    await q.close();
  }

  /* ---------------- F. a joining partner ---------------- */
  {
    const p = await page({ seed: WITH_BO });
    await p.evaluate(() => {
      window.__ids = []; window.__done = 0;
      window.LL.saveIdentity = (n, r) => { window.__ids.push([n, r]); return Promise.resolve(); };
      obStory.join({ me: 'Sam Lee', inviter: 'Maya', baby: 'Bo' }, () => { window.__done++; });
    });
    await sleep(600);
    const seen = [];
    await visit(p, seen);
    ok('F1 the first step greets them by first name and names who added them', seen[0].step === 'join1' && seen[0].h1 === "You're in, Sam" && /Maya added you to Bo's Cubby/.test(seen[0].text), seen[0]);
    await tap(p, '[data-obs-act="primary"]'); await visit(p, seen);
    ok('F2 the second asks who they are to Bo, name kept', seen[1].step === 'join2' && /Bo\?$/.test(seen[1].h1) && await p.$eval('#obsMe', (e) => e.value) === 'Sam Lee', seen[1]);
    await tap(p, '[data-obs-pick="rel"][data-v="Dad"]');
    await tap(p, '[data-obs-act="primary"]'); await sleep(700);
    const j = await p.evaluate(() => ({ ids: window.__ids, done: window.__done, up: !!document.getElementById('obStory'), babies: state.babies.length }));
    ok('F3 who they are goes through LL.saveIdentity once', JSON.stringify(j.ids) === JSON.stringify([['Sam Lee', 'Dad']]), j.ids);
    ok('F3 then onDone runs and the story is gone', j.done === 1 && !j.up, j);
    ok('F3 a partner adds no baby', j.babies === 1);
    await p.close();
  }

  /* ---------------- G. See the welcome again ---------------- */
  {
    const p = await page({ seed: WITH_BO });
    const before = await p.evaluate(() => ({ s: JSON.stringify(state), ls: localStorage.getItem('little-log-v1') }));
    await p.evaluate(() => {
      window.__w = [];
      const spy = (name, obj) => { const o = obj || window; const real = o[name]; if (typeof real !== 'function') return; o[name] = function () { window.__w.push(name); return real.apply(this, arguments); }; };
      ['persist', 'addEvent', 'saveBaby', 'savePregnancy', 'savePlanning', 'openFamily', 'openFeed', 'openSleep', 'makeBabyRecord', 'openInstall'].forEach((n) => spy(n));
      spy('saveIdentity', window.LL);
      window.__steps = [];
      openSettings();
    });
    await sleep(600);
    const row = await p.evaluate(() => { const e = [...document.querySelectorAll('[data-act="openWelcomeAgain"]')].find((x) => x.getClientRects().length); return e ? e.innerText.replace(/\s+/g, ' ') : null; });
    ok('G1 Settings has See the welcome again, said plainly', row && /See the welcome again/.test(row) && /Nothing you chose changes/.test(row), row);
    await tap(p, '[data-act="openWelcomeAgain"]'); await sleep(400);
    const seen = [];
    for (let i = 0; i < 12; i++) {
      const a = await visit(p, seen); if (!a) break;
      // press everything a parent could press on the screen, then move on
      await p.evaluate(() => { document.querySelectorAll('#obStory .obs-panel:not(.gone) [data-obs-pick], #obStory .obs-panel:not(.gone) [data-obs-act^="stage:"], #obStory .obs-panel:not(.gone) [data-obs-act^="log:"], #obStory .obs-panel:not(.gone) [data-obs-act="twins"], #obStory .obs-panel:not(.gone) [data-obs-act="poster"]').forEach((e) => e.click()); });
      await sleep(200);
      const still = await at(p);
      if (!still || still.step !== a.step) { seen.push({ step: 'MOVED' }); break; }
      await tap(p, '[data-obs-act="primary"]');
    }
    ok('G2 the look back walks the baby screens', seen.map((s) => s.step).join() === 'stage,who,feeding,firstlog,you,invite', seen.map((s) => s.step));
    ok('G2 it says so on every screen', seen.every((s) => /A look back, nothing changes/.test(s.text)));
    ok('G2 it uses the family\'s own words', (seen.find((s) => s.step === 'firstlog') || {}).h1 === 'Bo is all set up', seen.map((s) => s.h1));
    const after = await p.evaluate(() => ({ s: JSON.stringify(state), ls: localStorage.getItem('little-log-v1'), w: window.__w, st: window.__steps, up: !!document.getElementById('obStory') }));
    ok('G3 Done closes it', !after.up);
    ok('G4 no write door was opened', after.w.length === 0, after.w);
    ok('G4 no funnel step was counted', after.st.length === 0, after.st);
    ok('G4 state is byte for byte the same', after.s === before.s);
    ok('G4 the saved copy is byte for byte the same', after.ls === before.ls);
    await p.close();
  }

  /* ---------------- G5-G6. whose look back: a partner, and a parent after a loss ---------------- */
  {
    // G5 a partner replays the two join steps they saw, with the family's names, and writes nothing
    const p = await page({ seed: WITH_BO });
    const before = await p.evaluate(() => ({ s: JSON.stringify(state), ls: localStorage.getItem('little-log-v1') }));
    await p.evaluate(() => {
      window.__w = []; const spy = (name, obj) => { const o = obj || window; const real = o[name]; if (typeof real !== 'function') return; o[name] = function () { window.__w.push(name); return real.apply(this, arguments); }; };
      ['persist', 'addEvent', 'saveBaby', 'makeBabyRecord'].forEach((n) => spy(n)); spy('saveIdentity', window.LL);
      window.LL.role = 'caregiver'; window.LL.members = { own1: 'owner', local: 'caregiver' };
      window.LL.memberInfo = { own1: { name: 'Maya Lee', relationship: 'Mum' }, local: { name: 'Sam', relationship: 'Dad' } };
      openSettings();
    });
    await sleep(500);
    await tap(p, '[data-act="openWelcomeAgain"]'); await sleep(400);
    const j1 = await at(p);
    ok('G5 a partner looks back at the join steps, not the stage picker', j1 && j1.step === 'join1', j1);
    ok('G5 with the family\'s names', j1 && /Maya added you to Bo's Cubby/.test(j1.text), j1 && j1.text);
    await tap(p, '[data-obs-act="primary"]');
    const j2 = await at(p);
    ok('G5 then who they are, filled in, and marked a look back', j2 && j2.step === 'join2' && /A look back, nothing changes/.test(j2.text)
      && (await p.evaluate(() => { const i = document.querySelector('#obsMe'); const on = document.querySelector('#obStory [data-obs-pick="rel"].on'); return i && i.value === 'Sam' && on && on.getAttribute('data-v') === 'Dad'; })), j2);
    await tap(p, '[data-obs-act="primary"]');
    const a5 = await p.evaluate(() => ({ s: JSON.stringify(state), ls: localStorage.getItem('little-log-v1'), w: window.__w, up: !!document.getElementById('obStory') }));
    ok('G5 it closes and wrote nothing', !a5.up && a5.w.length === 0 && a5.s === before.s && a5.ls === before.ls, a5.w);
    await p.close();
  }
  {
    // G6 a parent in the quiet state after a loss: no row, and no look back by any door
    const LOSS = Object.assign({}, EMPTY, { lossHolding: { local: { at: CLOCK - DAY } } });
    const p = await page({ seed: LOSS });
    await p.evaluate(() => openSettings()); await sleep(500);
    const g6 = await p.evaluate(() => ({ quiet: !!myLossHolding(), row: !!document.querySelector('[data-act="openWelcomeAgain"]'),
      settings: !!document.querySelector('#sheet.show'), r: window.obStory.replay(), up: !!document.getElementById('obStory') }));
    ok('G6 (the seed really is the quiet state, and Settings opened)', g6.quiet && g6.settings, g6);
    ok('G6 Settings has no "See the welcome again" after a loss', !g6.row, g6);
    ok('G6 and replay refuses: no screen with a cub or a pregnancy', g6.r === false && !g6.up, g6);
    await p.close();
  }

  {
    // G7 at 320 the look-back badge never squeezes the progress strip: the strip keeps its width, the badge its words
    const p = await page({ seed: WITH_BO, w: 320, h: 640 });
    await p.evaluate(() => window.obStory.replay()); await sleep(500);
    await tap(p, '[data-obs-act="primary"]');
    const g7 = await p.evaluate(() => { const q = (s) => document.querySelector('#obStory .obs-panel:not(.gone) ' + s); const bar = q('.obs-bar'), rep = q('.obs-rep');
      const rb = rep && rep.getBoundingClientRect();
      return { bar: bar ? Math.round(bar.getBoundingClientRect().width) : 0, rep: rep ? rep.textContent : '', in: !!rb && rb.left >= 0 && rb.right <= 320, h: rep ? rep.scrollWidth <= rep.clientWidth + 1 : false }; });
    ok('G7 at 320 the progress strip keeps its width beside the look-back badge', g7.bar >= 180, g7);
    ok('G7 and the badge says all of it, on screen', g7.rep === 'A look back, nothing changes' && g7.in && g7.h, g7);
    await p.close();
  }

  /* ---------------- H. config/app ---------------- */
  {
    const cfg = { layout: { v: 1, onboarding: {
      steps: { firstlog: { title: '{baby} is here with you' }, feeding: { title: 'x'.repeat(300) }, who: { sub: 'Tell us a little.' } },
      skip: ['settingup', 'who', 'firstlog'] } } };
    const p = await page({ cfg });
    await tap(p, '[data-obs-act="stage:baby"]');
    const w = await at(p);
    ok('H1 config words apply', /Tell us a little\./.test(w.text), w.text);
    await type(p, '#obsName0', 'Bo'); await tap(p, '[data-obs-pick="born"][data-v="0"]');
    await tap(p, '[data-obs-act="primary"]');
    const f = await at(p);
    ok('H2 words over the length cap are dropped, the shipped title stays', f.step === 'feeding' && f.h1.length < 80 && !/xxx/.test(f.h1), f.h1);
    await tap(p, '[data-obs-act="primary"]');
    const l = await at(p);
    ok('H3 {baby} fills in with the name', l.step === 'firstlog' && l.h1 === 'Bo is here with you', l);
    ok('H4 a skip of a step that saves something (who, firstlog) is dropped', w.step === 'who' && l.step === 'firstlog', [w.step, l.step]);
    await tap(p, '[data-obs-act="log:none"]');
    await type(p, '#obsMe', 'Maya'); await tap(p, '[data-obs-pick="rel"][data-v="Mum"]');
    await tap(p, '[data-obs-act="primary"]'); await sleep(700);
    ok('H5 a skip of a skippable step (settingup) applies', (await at(p)).step === 'invite', (await at(p)).step);
    await p.close();
    const q = await page({ cfg: { rollout: { onboardingStory: 'off' } } });
    const off = await q.evaluate(() => ({ story: !!document.getElementById('obStory'), sheet: /Our baby's here|We're expecting/.test((document.getElementById('app') || {}).innerText || ''), row: !!document.querySelector('[data-act="openWelcomeAgain"]') }));
    ok('H6 rollout off: the first open is the sheets, no story', !off.story && off.sheet, off);
    await q.close();
  }

  /* ---------------- I. the reminder primer ---------------- */
  {
    const p = await page({ seed: WITH_BO });
    await p.evaluate(() => { window.__asked = 0; obStory.primer(() => { window.__asked++; }); });
    await sleep(600);
    const a = await at(p);
    allText.push(a.h1 + '\n' + a.text);
    ok('I1 the primer opens, with a sample reminder', a.step === 'primer' && /A reminder you chose/.test(a.text), a);
    // the sample notification only: the words around it now say what a real medicine reminder shows (P1)
    const sample = await p.evaluate(() => (document.querySelector('#obStory .obs-notif') || {}).innerText || '');
    ok('I2 R1/C7: the sample names no medicine, no dose, nothing that is due', !!sample && !/medicine|due|dose|\bmg\b|\bml\b|paracetamol|ibuprofen|calpol|tablet|syrup|antibiotic|vitamin d/i.test(sample), sample);
    await tap(p, '[data-obs-act="sec:later"]');
    ok('I3 Not now asks the phone nothing and closes', await p.evaluate(() => window.__asked === 0 && !document.getElementById('obStory')));
    await p.evaluate(() => obStory.primer(() => { window.__asked++; })); await sleep(500);
    await tap(p, '[data-obs-act="primary"]');
    ok('I4 Turn on reminders asks the phone once', await p.evaluate(() => window.__asked === 1));
    // the real door: a reminder saved with the phone's permission still unasked
    const q = await page({ seed: WITH_BO });
    const r = await q.evaluate(async () => {
      window.remindersLive = () => true;
      let asks = 0;
      try { Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'default' }); } catch (e) {}
      Notification.requestPermission = () => { asks++; return Promise.resolve('default'); };
      const wait = () => new Promise((f) => setTimeout(f, 500));
      const out = {};
      requestNotif(); await wait();
      const pn = document.querySelector('#obStory .obs-panel:not(.gone)');
      out.primer = pn && pn.getAttribute('data-step'); out.asksAtPrimer = asks;
      const later = document.querySelector('#obStory [data-obs-act="sec:later"]'); if (later) later.click(); await wait();
      requestNotif(); await wait();
      out.again = !!document.getElementById('obStory'); out.asksAfter = asks;
      return out;
    });
    ok('I5 saving a reminder shows the primer first, and asks the phone nothing yet', r.primer === 'primer' && r.asksAtPrimer === 0, r);
    ok('I5 after Not now, the next save in the visit asks nothing, never the prompt cold', !r.again && r.asksAfter === 0, r);
    await q.close();
    await p.close();
  }

  /* ---------------- J. offline settingup ---------------- */
  {
    const p = await page();
    await p.evaluate(() => { window.LL.waitSaved = () => new Promise(() => {}); });   // the server never answers
    await tap(p, '[data-obs-act="stage:baby"]');
    await type(p, '#obsName0', 'Bo'); await tap(p, '[data-obs-pick="born"][data-v="0"]');
    await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="log:none"]');
    await type(p, '#obsMe', 'Maya'); await tap(p, '[data-obs-pick="rel"][data-v="Mum"]');
    await p.setOfflineMode(true);
    await p.evaluate(() => { window.LL.fsPersist = true; window.dispatchEvent(new Event('offline')); });   // the phone's own store is on
    await tap(p, '[data-obs-act="primary"]'); await sleep(1400);
    const a = await at(p);
    allText.push(a.h1 + '\n' + a.text);
    ok('J1 offline, it says so and never ticks Saved', a.step === 'settingup' && a.h1 === "You're offline" && !/Saved for your family\s*Done/.test(a.text), a);
    ok('J2 with a way on and a way to try again', /Keep going/.test(a.text) && /Try again now/.test(a.text), a.text);
    await tap(p, '[data-obs-act="primary"]');
    ok('J3 Keep going moves on to the invite', (await at(p)).step === 'invite');
    await p.setOfflineMode(false);
    await p.close();
  }

  /* ---------------- K. copy ---------------- */
  ok('K1 no em or en dash on any screen', !allText.some((t) => DASH.test(t)), allText.filter((t) => DASH.test(t)).map((t) => t.slice(0, 60)));
  ok('K2 every title starts with a capital', allText.every((t) => /^[A-Z"']/.test(t)), allText.filter((t) => !/^[A-Z"']/.test(t)).map((t) => t.slice(0, 40)));

  /* ---------------- L. reduced motion ---------------- */
  {
    const p = await page({ reduce: true });
    await tap(p, '[data-obs-act="stage:baby"]');
    const anim = await p.evaluate(() => { const pn = document.querySelector('#obStory .obs-panel:not(.gone)'); return getComputedStyle(pn).animationName; });
    ok('L1 reduced motion: the step fades, it does not slide', /obsFade/.test(anim), anim);
    await p.close();
    const q = await page();
    await tap(q, '[data-obs-act="stage:baby"]');
    const anim2 = await q.evaluate(() => getComputedStyle(document.querySelector('#obStory .obs-panel:not(.gone)')).animationName);
    ok('L2 and with motion on, it slides (the matcher can see a slide)', !/obsFade/.test(anim2) && anim2 !== 'none', anim2);
    await q.close();
  }

  /* ---------------- N. 320 by 640: nothing spills sideways, the button is always on screen ---------------- */
  {
    const p = await page({ w: 320, h: 640 });
    const geo = () => p.evaluate(() => {
      const pn = document.querySelector('#obStory .obs-panel:not(.gone)'); if (!pn) return null;
      const sc = pn.querySelector('.obs-scroll'), pri = pn.querySelector('.obs-pri'), h1 = pn.querySelector('h1');
      const wide = [...pn.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 0.5 || r.left < -0.5); }).map((e) => e.className || e.tagName).slice(0, 3);
      const pr = pri && pri.getBoundingClientRect();
      return { step: pn.getAttribute('data-step'), wide, pri: !pr || (pr.top >= 0 && pr.bottom <= innerHeight), h1: !!h1 && h1.getBoundingClientRect().top >= 0, scrolls: !!sc && sc.scrollHeight >= sc.clientHeight };
    });
    const g = [];
    g.push(await geo());
    await tap(p, '[data-obs-act="stage:baby"]'); g.push(await geo());
    await tap(p, '[data-obs-act="twins"]'); g.push(await geo());
    await type(p, '#obsName0', 'Bo'); await type(p, '#obsName1', 'Mo'); await tap(p, '[data-obs-pick="born"][data-v="0"]');
    await tap(p, '[data-obs-act="primary"]'); g.push(await geo());
    await tap(p, '[data-obs-act="primary"]'); g.push(await geo());
    await tap(p, '[data-obs-act="log:diaper"]'); g.push(await geo());
    await tap(p, '[data-obs-pick="nappy"][data-v="wet"]'); g.push(await geo());
    await type(p, '#obsMe', 'Maya'); await tap(p, '[data-obs-pick="rel"][data-v="__other"]'); g.push(await geo());
    await type(p, '#obsRelOther', 'Aunt'); await tap(p, '[data-obs-act="primary"]'); await sleep(800); g.push(await geo());
    await tap(p, '[data-obs-act="primary"]'); g.push(await geo());
    ok('N1 at 320px nothing on any step reaches past either edge', g.every((x) => x && !x.wide.length), g.filter((x) => !x || x.wide.length));
    ok('N2 at 320 by 640 the main button is always on screen', g.every((x) => x.pri), g.filter((x) => !x.pri).map((x) => x.step));
    ok('N3 and the title starts on screen', g.every((x) => x.h1), g.filter((x) => !x.h1).map((x) => x.step));
    const me = await records(p);
    ok('N4 "Something else" keeps the words they typed', me.me && me.me.relationship === 'Aunt', me.me);
    await p.close();
  }


  /* ---------------- N5. the first step on real phones: "Something else" is there to see without scrolling ----------------
     It is the only way in for someone the three cards are not for. Seen on an iPhone on 26 Dec 2026, wholly below the edge:
     the scene took no notice of the home bar. [name, width, height of the page, status bar, home bar] */
  for (const [name, w, h, it, ib] of [['iPhone app', 402, 812, 0, 34], ['iPhone home screen', 402, 874, 62, 34], ['smaller iPhone app', 390, 797, 0, 34],
    ['iPhone Safari', 390, 664, 0, 0], ['large iPhone app', 440, 894, 0, 34], ['iPhone SE app', 375, 647, 0, 0], ['Android', 360, 740, 0, 0], ['320 by 640', 320, 640, 0, 0]]) {
    const p = await page({ w, h });
    await p.addStyleTag({ content: `#obStory{--obs-it:${it}px !important;--obs-ib:${ib}px !important}` }); await sleep(300);
    const g = await p.evaluate(() => {
      const pn = document.querySelector('#obStory .obs-panel[data-step="stage"]'), e = pn && pn.querySelector('[data-obs-act="stage:else"]'); if (!e) return null;
      const t = document.createRange(); t.selectNodeContents(e); const r = t.getBoundingClientRect(), v = pn.querySelector('.obs-scroll').getBoundingClientRect(), foot = pn.querySelector('.obs-foot').getBoundingClientRect();
      return { clear: Math.round(v.bottom - 16 - r.bottom), top: r.top > v.top, foot: Math.round(innerHeight - foot.bottom), scrolled: pn.querySelector('.obs-scroll').scrollTop };   // its last 16px fade out
    });
    ok(`N5 ${name}, ${w} by ${h}: "Something else" is wholly on screen before any scroll`, !!g && g.clear >= 0 && g.top && g.scrolled === 0, g);
    ok(`N5 ${name}: Settings and Log out stay above the home bar`, !!g && g.foot >= ib, g);
    await p.close();
  }

  /* ---------------- P. the review of 25 Dec 2026: each row seen red on d5de57c6 ---------------- */
  // P1 the primer's words against the real reminder: what the lock screen shows for a medicine, and quiet hours
  {
    const p = await page({ seed: WITH_BO });
    await p.evaluate(() => obStory.primer(() => {})); await sleep(600);
    const a = await at(p);
    const real = await p.evaluate(() => {
      const body = (typeof medReminderBody === 'function') ? medReminderBody({ name: 'Calpol', dose: '5', unit: 'ml' }, '9:00am') : null;
      const q = quietCfg(); return { body, critical: !!(q.allow && q.allow.critical) };
    });
    const showsName = !!real.body && /Calpol/.test(real.body) && /5ml/.test(real.body);
    const saysShows = /medicine reminder shows its name and dose/i.test(a.text);
    const saysNever = /never name a medicine|never.*dose/i.test(a.text);
    ok('P1 the primer says what a medicine reminder really shows on the lock screen', showsName && saysShows && !saysNever, { real: real.body, text: a.text });
    const notif = await p.evaluate(() => (document.querySelector('#obStory .obs-notif') || {}).innerText || '');
    ok('P1 and its sample stays neutral: no medicine, no dose', !!notif && !/medicine|dose|\bmg\b|\bml\b|calpol/i.test(notif), notif);
    const quiet = /Quiet hours[^.]*\./.exec(a.text);
    ok('P1 quiet hours are described as they work: medicine still comes through when that is on', real.critical ? /[Mm]edicine reminders still come through/.test(a.text) : /every reminder/.test(a.text), { critical: real.critical, quiet: quiet && quiet[0] });
    await p.close();
  }
  // P2 a skippable step, left out by config, loses nothing: each alone, then all five together
  {
    const run = async (skip, path) => {
      const p = await page({ cfg: { layout: { v: 1, onboarding: { skip } } } });
      const seen = [];
      await tap(p, '[data-obs-act="stage:' + path + '"]');
      if (path === 'baby') { await type(p, '#obsName0', 'Bo'); await tap(p, '[data-obs-pick="born"][data-v="0"]'); }
      if (path === 'expecting') await setDate(p, 'pgDate', ymd(CLOCK + 130 * DAY));
      if (path === 'planning') await setDate(p, 'plLmp', ymd(CLOCK - 12 * DAY));
      for (let i = 0; i < 12; i++) {
        const a = await at(p); if (!a) break; seen.push(a.step);
        if (a.step === 'feeding') await tap(p, '[data-obs-pick="feed"][data-v="breast"]');
        if (a.step === 'firstlog') { await tap(p, '[data-obs-act="log:diaper"]'); await tap(p, '[data-obs-pick="nappy"][data-v="wet"]'); await sleep(500); continue; }
        if (a.step === 'you') { await type(p, '#obsMe', 'Maya'); await tap(p, '[data-obs-pick="rel"][data-v="Mum"]'); }
        if (a.step === 'settingup') await sleep(2200);
        if (a.step === 'invite' || a.step === 'install') { await tap(p, '[data-obs-act="sec:later"]'); await sleep(500); continue; }
        await tap(p, '[data-obs-act="primary"]'); await sleep(path === 'baby' ? 300 : 900);
      }
      const r = await records(p); await p.close();
      return { seen, r };
    };
    for (const id of ['feeding', 'settingup', 'install']) {
      const { seen, r } = await run([id], 'baby');
      ok('P2 skip ' + id + ' alone: the baby, the nappy and who you are are all saved', !seen.includes(id) && r.babies.length === 1 && r.babies[0].name === 'Bo' && r.ev.join() === 'diaper:wet' && r.me && r.me.name === 'Maya', { seen, babies: r.babies, ev: r.ev, me: r.me });
    }
    { const { seen, r } = await run(['plan'], 'expecting');
      ok('P2 skip plan alone: the pregnancy is saved', !seen.includes('plan') && r.preg && r.preg.stage === 'expecting' && r.preg.due, { seen, preg: r.preg }); }
    { const { seen, r } = await run(['private'], 'planning');
      ok('P2 skip private alone: the trying record is saved', !seen.includes('private') && r.preg && r.preg.stage === 'planning' && r.preg.periods === 1, { seen, preg: r.preg }); }
    const all = ['feeding', 'settingup', 'install', 'plan', 'private'];
    const b = await run(all, 'baby'), x = await run(all, 'expecting'), t = await run(all, 'planning');
    ok('P2 all five skipped: the baby path still saves the baby, the nappy and who you are', b.r.babies.length === 1 && b.r.ev.join() === 'diaper:wet' && b.r.me && b.r.me.name === 'Maya', { seen: b.seen, babies: b.r.babies });
    ok('P2 all five skipped: expecting and trying still save their record', x.r.preg && x.r.preg.stage === 'expecting' && t.r.preg && t.r.preg.stage === 'planning', { x: x.seen, t: t.seen });
  }
  // P3 every line of soft text on the scene reads at 4.5:1, measured on the rendered pixels behind it, Night and light
  {
    const measure = async (p) => {
      const n = await p.evaluate(() => {
        const pn = document.querySelector('#obStory .obs-panel:not(.gone)'); if (!pn) return 0;
        const card = '.obs-card,.obs-choice,.obs-row,.obs-tile,.obs-chip,.obs-in,.obs-pri,.obs-rep,.obs-notif,.obs-tri';
        const els = [...pn.querySelectorAll('h1,.obs-sub,.obs-lbl,.obs-note,.obs-lock span,.obs-q,.obs-foot button,.obs-big')].filter((e) => !e.closest(card) && e.getClientRects().length && e.textContent.trim());
        els.forEach((e, i) => { e.setAttribute('data-cx', i); const c = getComputedStyle(e).color; e.setAttribute('data-cx-color', c); });
        const st = document.createElement('style'); st.id = 'cxHide'; st.textContent = '[data-cx],[data-cx] *{color:transparent!important;text-shadow:none!important;-webkit-text-fill-color:transparent!important}'; document.head.appendChild(st);
        return els.length;
      });
      await sleep(80);
      const shot = await p.screenshot({ encoding: 'base64' });
      return p.evaluate(async (shot) => {
        const img = new Image(); img.src = 'data:image/png;base64,' + shot; await img.decode();
        const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
        const lum = (r, gg, b) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(gg) + 0.0722 * f(b); };
        const out = [];
        document.querySelectorAll('[data-cx]').forEach((e) => {
          const m = /rgba?\(([\d.]+), ([\d.]+), ([\d.]+)/.exec(e.getAttribute('data-cx-color')); const lt = lum(+m[1], +m[2], +m[3]);
          // only the part of the line that is on screen: the scroll area clips it, and its last 16px fade out (mask)
          const r = e.getBoundingClientRect(), sc = e.closest('.obs-scroll'), v = sc ? sc.getBoundingClientRect() : { top: 0, bottom: innerHeight };
          const top = Math.max(r.top, v.top), bot = Math.min(r.bottom, v.bottom - (sc ? 16 : 0));
          const x0 = Math.max(0, Math.floor(r.left)), y0 = Math.max(0, Math.floor(top)), w = Math.min(cv.width - x0, Math.ceil(r.width)), h = Math.min(cv.height - y0, Math.ceil(bot - top));
          if (w < 1 || h < 1) return;
          const d = g.getImageData(x0, y0, w, h).data, cs = [];
          for (let i = 0; i < d.length; i += 4) { const lb = lum(d[i], d[i + 1], d[i + 2]); cs.push((Math.max(lt, lb) + 0.05) / (Math.min(lt, lb) + 0.05)); }
          cs.sort((a, b) => a - b);
          out.push({ t: e.textContent.trim().slice(0, 28), c: Math.round(cs[Math.floor(cs.length * 0.02)] * 100) / 100 });
        });
        document.getElementById('cxHide').remove(); document.querySelectorAll('[data-cx]').forEach((e) => e.removeAttribute('data-cx'));
        return out;
      }, shot);
    };
    for (const [dark, w, h] of [[true, 390, 844], [false, 390, 844], [true, 320, 640], [false, 320, 640]]) {
      const p = await page({ dark, w, h });
      const got = [];
      let here = 'stage';
      const look = async () => { await sleep(900); (await measure(p)).forEach((x) => got.push(Object.assign({ s: here }, x))); };
      await look();
      await tap(p, '[data-obs-act="stage:baby"]'); here = 'who'; await look();
      await type(p, '#obsName0', 'Bo'); await tap(p, '[data-obs-pick="born"][data-v="0"]'); await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="primary"]');
      await tap(p, '[data-obs-act="log:none"]'); here = 'you'; await look();
      await type(p, '#obsMe', 'Maya'); await tap(p, '[data-obs-pick="rel"][data-v="Mum"]'); await tap(p, '[data-obs-act="primary"]'); await sleep(2400);
      await tap(p, '[data-obs-act="primary"]'); here = 'invite'; await look();
      await p.close();
      const q = await page({ dark, w, h });
      await tap(q, '[data-obs-act="stage:else"]'); await tap(q, '[data-obs-act="else:looking"]'); await sleep(900);
      (await measure(q)).forEach((x) => got.push(Object.assign({ s: 'looking' }, x)));
      await q.close();
      const low = got.filter((x) => x.c < 4.5);
      ok('P3 ' + (dark ? 'Night' : 'light') + ' at ' + w + ': every line of text on the scene is 4.5:1 or more on its own pixels (' + got.length + ' measured)', got.length >= 12 && !low.length, low.slice(0, 6));
    }
  }
  // P4 the invite step has no button that does nothing
  {
    const q = await page();
    await tap(q, '[data-obs-act="stage:baby"]'); await type(q, '#obsName0', 'Bo'); await tap(q, '[data-obs-pick="born"][data-v="0"]');
    await tap(q, '[data-obs-act="primary"]'); await tap(q, '[data-obs-act="primary"]'); await tap(q, '[data-obs-act="log:none"]');
    await type(q, '#obsMe', 'Maya'); await tap(q, '[data-obs-pick="rel"][data-v="Mum"]'); await tap(q, '[data-obs-act="primary"]'); await sleep(2400);
    await tap(q, '[data-obs-act="primary"]');
    const v = await q.evaluate(() => { const pn = document.querySelector('#obStory .obs-panel:not(.gone)'); const row = [...pn.querySelectorAll('*')].find((e) => /^Vaccine plan/.test(e.textContent.trim()) && e.children.length <= 3 && /obs-row/.test(e.className)); return { step: pn.getAttribute('data-step'), has: !!row, button: !!row && (row.tagName === 'BUTTON' || row.hasAttribute('data-obs-act')) }; });
    ok('P4 the vaccine plan on the invite step is said, not a button that does nothing', v.step === 'invite' && v.has && !v.button, v);
    await q.close();
  }
  // P5 the privacy line keeps every field: due date and care country, cycle date, names, born date
  {
    const p = await page();
    await tap(p, '[data-obs-act="stage:expecting"]');
    await setDate(p, 'pgDate', '2027-05-04');
    await p.evaluate(() => { const h = document.getElementById('pgCountry'); if (h) h.value = 'uk'; });
    await tap(p, '[data-obs-act="privacy"]'); await tap(p, '[data-obs-act="primary"]'); await sleep(500);
    const due = await p.evaluate(() => ({ step: document.querySelector('#obStory .obs-panel:not(.gone)').getAttribute('data-step'), date: (document.getElementById('pgDate') || {}).value, cc: (document.getElementById('pgCountry') || {}).value }));
    ok('P5 due: after the privacy line, the date and the care country are still there', due.step === 'due' && due.date === '2027-05-04' && due.cc === 'uk', due);
    await p.close();
    const q = await page();
    await tap(q, '[data-obs-act="stage:planning"]'); await setDate(q, 'plLmp', ymd(CLOCK - 12 * DAY));
    await tap(q, '[data-obs-act="privacy"]'); await tap(q, '[data-obs-act="primary"]'); await sleep(500);
    const cy = await q.evaluate(() => (document.getElementById('plLmp') || {}).value);
    ok('P5 cycle: the date is still there', cy === ymd(CLOCK - 12 * DAY), cy);
    await q.close();
    const r = await page();
    await tap(r, '[data-obs-act="stage:baby"]'); await tap(r, '[data-obs-act="twins"]'); await type(r, '#obsName0', 'Bo'); await type(r, '#obsName1', 'Mo');
    await tap(r, '[data-obs-pick="born"][data-v="x"]'); await setDate(r, 'obsBorn', ymd(CLOCK - 9 * DAY));
    await tap(r, '[data-obs-act="privacy"]'); await tap(r, '[data-obs-act="primary"]'); await sleep(500);
    const who = await r.evaluate(() => ({ a: (document.getElementById('obsName0') || {}).value, b: (document.getElementById('obsName1') || {}).value, born: (document.getElementById('obsBorn') || {}).value }));
    ok('P5 who: both names and the born date are still there', who.a === 'Bo' && who.b === 'Mo' && who.born === ymd(CLOCK - 9 * DAY), who);
    await r.close();
  }
  // P6 closing the privacy line repaints the step; it never runs the step's start again
  {
    const p = await page();
    await tap(p, '[data-obs-act="stage:baby"]'); await type(p, '#obsName0', 'Bo'); await tap(p, '[data-obs-pick="born"][data-v="0"]');
    await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="primary"]');
    await tap(p, '[data-obs-act="privacy"]'); await tap(p, '[data-obs-act="primary"]'); await sleep(400);
    const n = (await records(p)).steps.filter((x) => /^first_log_offered/.test(x)).length;
    ok('P6 first_log_offered is counted once, not again on closing privacy', n === 1, (await records(p)).steps);
    await tap(p, '[data-obs-act="log:none"]'); await type(p, '#obsMe', 'Maya'); await tap(p, '[data-obs-pick="rel"][data-v="Mum"]'); await tap(p, '[data-obs-act="primary"]'); await sleep(2600);
    const before = await p.evaluate(() => ({ run: obStory._ctx().run, done: Object.keys(obStory._ctx().done || {}).length }));
    await tap(p, '[data-obs-act="privacy"]'); await tap(p, '[data-obs-act="primary"]'); await sleep(300);
    const after = await p.evaluate(() => ({ run: obStory._ctx().run, done: Object.keys(obStory._ctx().done || {}).length, ticks: document.querySelectorAll('#obStory .obs-panel:not(.gone) .obs-su.on').length }));
    ok('P6 setting up does not start again: the same run, every tick still there', after.run === before.run && after.done === before.done && after.ticks === before.done, { before, after });
    await p.close();
  }
  // P7 a country changed after going back, by real clicks in the picker, reaches the saved baby
  {
    const p = await page();
    await tap(p, '[data-obs-act="stage:baby"]'); await type(p, '#obsName0', 'Bo'); await tap(p, '[data-obs-pick="born"][data-v="0"]');
    await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="primary"]');   // saved on leaving feeding
    await tap(p, '[data-obs-act="back"]'); await tap(p, '[data-obs-act="back"]');
    await tap(p, '[data-obs-act="country"]'); await sleep(300);
    const picked = await p.evaluate(() => { const o = [...document.querySelectorAll('.picker-ov .country-opt')].find((e) => e.getAttribute('data-code') === 'de'); if (!o) return false; o.click(); return true; });
    await sleep(300);
    await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="primary"]'); await sleep(300);
    const cc = await p.evaluate(() => state.babies.map((b) => b.country));
    ok('P7 Germany picked on the way back is the saved baby\'s country', picked && cc.length === 1 && cc[0] === 'de', { picked, cc });
    await p.close();
  }
  // P8 at 320 by 640 the scene's faces sit below the progress strip
  {
    const p = await page({ w: 320, h: 640 });
    const face = () => p.evaluate(() => {
      const f = document.querySelector('#obStory .obs-frame'), bgs = f.querySelectorAll('.obs-bg'), bg = bgs[bgs.length - 1].getBoundingClientRect();
      const bar = document.querySelector('#obStory .obs-panel:not(.gone) .obs-bar'); const b = bar ? bar.getBoundingClientRect().bottom : 0;
      return { step: document.querySelector('#obStory .obs-panel:not(.gone)').getAttribute('data-step'), faceTop: Math.round(bg.top + 0.12 * bg.height), barBottom: Math.round(b) };
    });
    const g = [];
    await tap(p, '[data-obs-act="stage:baby"]'); await sleep(500); g.push(await face());
    await type(p, '#obsName0', 'Bo'); await tap(p, '[data-obs-pick="born"][data-v="0"]'); await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="primary"]');
    await tap(p, '[data-obs-act="log:none"]'); await sleep(500); g.push(await face());
    ok('P8 at 320 the faces clear the progress strip (who, you)', g.every((x) => x.faceTop >= x.barBottom + 8), g);
    await p.close();
  }
  // P9 trying: one true line about what a partner sees
  {
    const p = await page();
    await tap(p, '[data-obs-act="stage:planning"]'); await setDate(p, 'plLmp', ymd(CLOCK - 12 * DAY)); await tap(p, '[data-obs-act="primary"]'); await sleep(900);
    const a = await at(p);
    ok('P9 trying: a partner does not see your dates, symptoms or tests unless you share them, said once and the same way', a.step === 'private' && !/never see|never your cycle/i.test(a.text) && /unless you share them/.test(a.text), a.text);
    await p.close();
  }


  /* ---------------- Q. the review of 25 Dec 2026, second pass ---------------- */
  // Q1 a country changed on the way back rebuilds the stored vaccine plan, for both twins, not only the name on it
  {
    const p = await page();
    await tap(p, '[data-obs-act="stage:baby"]'); await tap(p, '[data-obs-act="twins"]');
    await type(p, '#obsName0', 'Bo'); await type(p, '#obsName1', 'Mo'); await tap(p, '[data-obs-pick="born"][data-v="0"]');
    await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="primary"]'); await sleep(400);   // saved on leaving feeding
    const pre = await p.evaluate(() => state.babies.map((b) => { state.activeBabyId = b.id; return vaccinePlan().length; }));
    await tap(p, '[data-obs-act="back"]'); await tap(p, '[data-obs-act="back"]');
    await tap(p, '[data-obs-act="country"]'); await sleep(300);
    const picked = await p.evaluate(() => { const o = [...document.querySelectorAll('.picker-ov .country-opt')].find((e) => e.getAttribute('data-code') === 'de'); if (!o) return false; o.click(); return true; });
    await sleep(300);
    await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="primary"]'); await sleep(300);
    const r = await p.evaluate(() => state.babies.map((b) => {
      const want = scheduleFor({ country: 'de' }).map(([n, g, m]) => n + '@' + m).join('|');
      const got = ((state.vaccines || {})[b.id] || []).map((v) => v.name + '@' + v.dueMonths).join('|');
      const us = scheduleFor({ country: 'us' }).map(([n, g, m]) => n + '@' + m).join('|');
      return { name: b.name, cc: b.country, same: got === want, differs: want !== us, n: ((state.vaccines || {})[b.id] || []).length };
    }));
    ok('Q1 Germany picked on the way back: both twins\' stored vaccine plans are Germany\'s doses', picked && pre.length === 2 && pre.every((n) => n > 0) && r.length === 2 && r.every((x) => x.cc === 'de' && x.same && x.differs), { picked, pre, r });
    await p.close();
  }
  // Q2 the long-wait screen says only what is true: offline with the store, offline without it, online and slow
  {
    const reach = async (online, store) => {
      const p = await page();
      await p.evaluate(() => { window.LL.waitSaved = () => new Promise(() => {}); });   // the server never answers
      await tap(p, '[data-obs-act="stage:baby"]'); await type(p, '#obsName0', 'Bo'); await tap(p, '[data-obs-pick="born"][data-v="0"]');
      await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="primary"]'); await tap(p, '[data-obs-act="log:none"]');
      await type(p, '#obsMe', 'Maya'); await tap(p, '[data-obs-pick="rel"][data-v="Mum"]');
      if (!online) await p.setOfflineMode(true);
      await p.evaluate((online, store) => { window.LL.fsPersist = store; if (!online) window.dispatchEvent(new Event('offline')); }, online, store);
      await tap(p, '[data-obs-act="primary"]'); await sleep(online ? 9200 : 1400);
      const a = await at(p);
      if (!online) await p.setOfflineMode(false);
      await p.close();
      return a;
    };
    const both = (a) => /Keep going/.test(a.text) && /Try again now/.test(a.text);
    const a = await reach(false, true);
    ok('Q2 offline, with the phone\'s own store: "You\'re offline", saved on this phone', a.h1 === "You're offline" && /saved on this phone/.test(a.text) && both(a), a);
    const b2 = await reach(false, false);
    ok('Q2 offline, without the store: "Still saving", nothing about this phone', b2.h1 === 'Still saving' && /taking a little longer than usual\. Keep Cubby open and it will carry on\./.test(b2.text) && !/on this phone/.test(b2.text) && both(b2), b2);
    const c = await reach(true, true);
    ok('Q2 online and slow: "Still saving", never "offline"', c.h1 === 'Still saving' && !/offline|on this phone/i.test(c.text) && both(c), c);
  }

  // R the story steps aside for a family set up elsewhere, and only then (CI on 28abd39b: sw-idle-reload, signout-page-emu)
  {
    const repaint = (p, n) => p.evaluate((n) => { for (let i = 0; i < n; i++) render(); }, n || 3);
    const arrive = (p, kind) => p.evaluate((kind) => {   // what a snapshot from another phone does: the record lands, the page repaints
      // activeBabyId as store-firebase settleActiveBaby sets it on a real snapshot (this row skips the store; onboard-story-emu
      // F grades the real arrival on two phones)
      if (kind === 'baby') { state.babies.push({ id: 'robin-from-elsewhere', name: 'Robin', color: '#C9A27E', birth: Date.now() - 864e5, country: 'us' }); if (!state.activeBabyId) state.activeBabyId = 'robin-from-elsewhere'; }
      else state.pregnancy = { id: 'preg-from-elsewhere', ownerUid: 'local', stage: 'expecting', dueDate: Date.now() + 120 * 864e5, lmp: null, country: 'us', appts: [], bornBabyId: null, createdAt: Date.now() };
      render();
    }, kind);
    const gone = (p) => p.evaluate(() => !document.getElementById('obStory'));
    // R1 a baby set up elsewhere while she is on "who" with a name half typed: the story goes and Home shows Robin
    {
      const p = await page();
      await tap(p, '[data-obs-act="stage:baby"]'); await type(p, '#obsName0', 'Ro');
      await arrive(p, 'baby'); await sleep(300);
      const r = { gone: await gone(p), home: await p.evaluate(() => (document.getElementById('app') || {}).innerText || ''), babies: await p.evaluate(() => state.babies.map((x) => x.name)) };
      ok('R1 a baby set up elsewhere: the story steps aside, Home shows Robin, and nothing she typed was saved', r.gone && /Robin/.test(r.home) && r.babies.join() === 'Robin', { gone: r.gone, babies: r.babies, home: r.home.slice(0, 120) });
      await p.close();
    }
    // R2 a pregnancy set up elsewhere while she is on the first step: the story goes and the pregnancy shows
    {
      const p = await page();
      await arrive(p, 'pregnancy'); await sleep(300);
      ok('R2 a pregnancy set up elsewhere: the story steps aside for the pregnancy', await gone(p) && await p.evaluate(() => !!document.querySelector('#app') && !!state.pregnancy && typeof viewingPreg !== 'undefined'), await at(p));
      await p.close();
    }
    // R3 her own run is never cut short: a repaint at every step keeps her there, typed fields and all
    {
      const p = await page(); const trail = [];
      const hold = async (want, field, val) => { await repaint(p); const a = await at(p); const v = field ? await p.evaluate((f) => (document.getElementById(f) || {}).value, field) : val;
        trail.push((a && a.step) + (field ? '=' + v : '')); return !!a && a.step === want && v === val; };
      let all = await hold('stage');
      await tap(p, '[data-obs-act="stage:baby"]'); await type(p, '#obsName0', 'Bo'); all = await hold('who', 'obsName0', 'Bo') && all;
      await tap(p, '[data-obs-pick="born"][data-v="0"]'); await tap(p, '[data-obs-act="primary"]'); all = await hold('feeding') && all;
      await tap(p, '[data-obs-act="primary"]'); all = await hold('firstlog') && all;
      await tap(p, '[data-obs-act="log:none"]'); await type(p, '#obsMe', 'Maya'); all = await hold('you', 'obsMe', 'Maya') && all;
      await arrive(p, 'baby'); all = await hold('you', 'obsMe', 'Maya') && all;   // a second baby from elsewhere does not end HER run
      ok('R3 the baby path: a repaint at every step keeps her there, typed fields kept, even when another baby lands', all, trail);
      await p.close();
      const q = await page(); const t2 = [];
      await tap(q, '[data-obs-act="stage:expecting"]'); await setDate(q, 'pgDate', new Date(CLOCK + 130 * 864e5).toISOString().slice(0, 10));
      await repaint(q); t2.push((await at(q) || {}).step);
      await q.evaluate(() => { window.LL.members = { local: 'owner', sam: 'caregiver' }; window.LL.memberInfo = Object.assign({}, window.LL.memberInfo, { sam: { name: 'Sam' } }); });
      await tap(q, '[data-obs-act="primary"]'); await sleep(500);
      const sheet = await q.evaluate(() => { const s = document.getElementById('sheet'); return !!(s && s.classList.contains('show') && /ready to tell/.test(s.innerText)); });
      await repaint(q, 5); const mid = await at(q);
      t2.push('sheet:' + sheet + ':' + (mid && mid.step));
      ok('R3 the expecting path: with her "ready to tell" sheet open, five repaints leave the story on her step', sheet && !!mid && mid.step === 'due', t2);
      await q.close();
    }
    // R6, R7 nobody else in the family: the save door paints the pregnancy before it calls saved(), in the same tick. Her own
    // run goes on (a yield there once closed her story and threw on a null ctx). Then the rest of each path, alone, with a
    // repaint at every step, as R3 walks the baby path.
    {
      const p = await page(); const trail = []; const e0 = errs.length;
      const hold = async (want, field, val) => { await repaint(p); const a = await at(p); const v = field ? await p.evaluate((f) => (document.getElementById(f) || {}).value, field) : val;
        trail.push((a && a.step) + (field ? '=' + v : '')); return !!a && a.step === want && v === val; };
      await tap(p, '[data-obs-act="stage:expecting"]'); await setDate(p, 'pgDate', ymd(CLOCK + 130 * DAY));
      let all = await hold('due');
      await tap(p, '[data-obs-act="primary"]'); await sleep(900);
      const wk = await at(p);
      ok('R6 alone, expecting: Continue leads to the week step, no page error', !!wk && wk.step === 'week' && /^Due /.test(wk.h1) && errs.length === e0, { at: wk, errs: errs.slice(e0) });
      all = await hold('week') && all;
      await tap(p, '[data-obs-act="primary"]'); all = await hold('plan') && all;
      await tap(p, '[data-obs-act="primary"]'); await type(p, '#obsMe', 'Maya'); all = await hold('you', 'obsMe', 'Maya') && all;
      await tap(p, '[data-obs-pick="rel"][data-v="Mum"]'); await tap(p, '[data-obs-act="primary"]'); await sleep(700); all = await hold('invite') && all;
      ok('R6 alone, expecting, to the end: a repaint at every step keeps her there, typed fields kept', all && errs.length === e0, trail);
      await p.close();
    }
    {
      const p = await page(); const trail = []; const e0 = errs.length;
      const hold = async (want, field, val) => { await repaint(p); const a = await at(p); const v = field ? await p.evaluate((f) => (document.getElementById(f) || {}).value, field) : val;
        trail.push((a && a.step) + (field ? '=' + v : '')); return !!a && a.step === want && v === val; };
      await tap(p, '[data-obs-act="stage:planning"]'); await setDate(p, 'plLmp', ymd(CLOCK - 12 * DAY));
      let all = await hold('cycle');
      await tap(p, '[data-obs-act="primary"]'); await sleep(900);
      const pv = await at(p);
      ok('R7 alone, trying: Continue leads to "Your cycle stays yours", no page error', !!pv && pv.step === 'private' && pv.h1 === 'Your cycle stays yours' && errs.length === e0, { at: pv, errs: errs.slice(e0) });
      all = await hold('private') && all;
      await tap(p, '[data-obs-act="primary"]'); await type(p, '#obsMe', 'Maya'); all = await hold('you', 'obsMe', 'Maya') && all;
      await tap(p, '[data-obs-pick="rel"][data-v="Mum"]'); await tap(p, '[data-obs-act="primary"]'); await sleep(700);
      const end = await at(p); await repaint(p); const end2 = await at(p); trail.push('after you: ' + (end && end.step) + ' then ' + (end2 && end2.step));
      all = all && (end ? !!end2 && end2.step === end.step : !end2);
      ok('R7 alone, trying, to the end: a repaint at every step keeps her there, typed fields kept', all && errs.length === e0, trail);
      await p.close();
    }
    // R8 twins made in the welcome leave with two different bears, stored, in the very first save (makeBabyRecord gives
    // each its bear before it joins the list: cubby-extras.js cubbyKeepBears). Without them the first save sends the
    // children unbeared, and a later save (a bear picked for one) sends the whole list again with whatever that phone drew.
    {
      const p = await page();
      await tap(p, '[data-obs-act="stage:baby"]'); await tap(p, '[data-obs-act="twins"]');
      await type(p, '#obsName0', 'Ada'); await type(p, '#obsName1', 'Ben'); await tap(p, '[data-obs-pick="born"][data-v="0"]');
      await tap(p, '[data-obs-act="primary"]');   // who: names only
      await p.evaluate(() => { const real = window.persist; window.__firstSave = null;
        window.persist = function () { if (!window.__firstSave && state.babies.length) window.__firstSave = JSON.parse(JSON.stringify(state.babies.map((b) => ({ name: b.name, avatar: b.avatar || null })))); return real.apply(this, arguments); }; });
      await tap(p, '[data-obs-act="primary"]');   // feeding: both are made here, and saved
      const first = await p.evaluate(() => window.__firstSave);
      const arts = (first || []).map((b) => b.avatar && b.avatar.art);
      ok('R8 twins made in the welcome leave with two different bears in the first save', !!first && first.length === 2 && arts.every(Boolean) && arts[0] !== arts[1], first);
      await p.close();
    }
    // R4 a born pregnancy with no baby left still lands on the story: five repaints keep her step and her typed name
    {
      const born = { babies: [], events: [], settings: {}, pregnancy: { id: 'kept', ownerUid: 'local', stage: 'expecting', dueDate: CLOCK - 40 * 864e5, lmp: null, country: 'us', appts: [], bornBabyId: 'b-removed', createdAt: CLOCK - 300 * 864e5 } };
      const p = await page({ seed: born });
      await p.evaluate(() => { window.LL = window.LL || {}; window.LL.needsIdentity = true; });
      const first = await at(p);
      await tap(p, '[data-obs-act="stage:baby"]'); await type(p, '#obsName0', 'Wren');
      await repaint(p, 5);
      const a = await at(p), v = await p.evaluate(() => (document.getElementById('obsName0') || {}).value);
      ok('R4 a born pregnancy, its baby removed: the story stays on "who" with "Wren" through five repaints', !!first && !!a && a.step === 'who' && v === 'Wren', { first: first && first.step, now: a && a.step, v });
      await p.close();
    }
    // R5 a save door that refuses leaves nothing waiting: a baby set up elsewhere afterwards still moves the story aside
    {
      const p = await page();
      await tap(p, '[data-obs-act="stage:expecting"]'); await setDate(p, 'pgDate', new Date(CLOCK + 130 * 864e5).toISOString().slice(0, 10));
      await p.evaluate(() => { window.__realSwap = window.pregSwapReady; window.pregSwapReady = () => false; });   // the door refuses, as before her family has loaded
      await tap(p, '[data-obs-act="primary"]'); await sleep(300);
      const stayed = await at(p), made = await p.evaluate(() => !!state.pregnancy);
      await p.evaluate(() => { window.pregSwapReady = window.__realSwap; });
      await arrive(p, 'baby'); await sleep(300);
      ok('R5 a refused save makes nothing and waits for nothing: Robin arriving afterwards still moves the story aside', !!stayed && stayed.step === 'due' && !made && await gone(p), { stayed: stayed && stayed.step, made, gone: await gone(p) });
      await p.close();
    }
  }

  /* K the keyboard (26 Dec 2026, real first open in the wrapper): iOS lays the keyboard over the page without
     resizing it, so Continue under one name field sat beneath it. visualViewport is faked here (headless Chrome has
     no keyboard): a shorter visual viewport must lift the story's bottom, and with it Continue, clear of the keyboard. */
  {
    const p = await page({ vv: true });
    await tap(p, '[data-obs-act="stage:baby"]');
    const geo = () => p.evaluate(() => {
      const r = document.getElementById('obStory'), pri = r.querySelector('.obs-panel:not(.gone) .obs-pri');
      const b = r.getBoundingClientRect(); return { top: Math.round(b.top), h: Math.round(b.height), cls: r.classList.contains('kb'), priBottom: pri ? Math.round(pri.getBoundingClientRect().bottom) : null, ih: window.innerHeight, cover: getComputedStyle(r, '::before').content };
    });
    await p.evaluate(() => document.getElementById('obsName0').focus());   // a keyboard is only ever up for a focused field
    const g0 = await geo();
    await p.evaluate(() => { window.__vv.height = window.innerHeight - 336; window.__vv.offsetTop = 120; window.__vv.dispatchEvent(new Event('resize')); });
    await sleep(200);
    const g1 = await geo();
    ok('K1 a keyboard 336px tall, page scrolled 120px: the story is the visual viewport (and paints past its edges, so the page behind never shows) and Continue sits above the keyboard', g1.cls && g1.top === 120 && g1.h === g1.ih - 336 && g1.cover !== 'none' && g1.cover !== 'normal' && g1.priBottom !== null && g1.priBottom <= 120 + g1.ih - 336, { g0, g1 });
    await p.evaluate(() => { window.__vv.height = window.innerHeight - 40; window.__vv.offsetTop = 0; window.__vv.dispatchEvent(new Event('resize')); });
    await sleep(200);
    const g2 = await geo();
    ok('K2 browser chrome (40px) is not a keyboard: nothing moves', !g2.cls && g2.top === 0 && g2.h === g2.ih, g2);
    await p.evaluate(() => { window.__vv.height = window.innerHeight; window.__vv.offsetTop = 0; window.__vv.dispatchEvent(new Event('resize')); });
    await sleep(200);
    const g3 = await geo();
    ok('K3 the keyboard closing puts Continue back where it was', !g3.cls && g3.top === 0 && g3.priBottom === g0.priBottom, { g0, g3 });
    // K7 iOS shrinks window.innerHeight itself when it scrolls the page for a focused field (real wrapper, 'who are you'
    // step: innerHeight 778 -> 465 with the keyboard up, visual viewport 416 high at offset 313): still a keyboard
    await p.evaluate(() => { window.__vv.scale = 1; window.__vv.offsetTop = 0; window.__vv.height = window.innerHeight; window.__vv.dispatchEvent(new Event('resize')); });
    await sleep(150);
    await p.evaluate(() => { const full = window.innerHeight; window.__full = full; window.__ihd = Object.getOwnPropertyDescriptor(window, 'innerHeight'); window.__vv.height = full - 362; window.__vv.offsetTop = 313; Object.defineProperty(window, 'innerHeight', { get: () => full - 313, configurable: true }); window.__vv.dispatchEvent(new Event('resize')); });
    await sleep(250);
    const g7 = await p.evaluate(() => { const r = document.getElementById('obStory'), b = r.getBoundingClientRect(); return { cls: r.classList.contains('kb'), top: Math.round(b.top), h: Math.round(b.height), full: window.__full }; });
    ok('K7 innerHeight shrunk by the page scroll (iOS) with a keyboard up: still the visual viewport', g7.cls && g7.top === 313 && g7.h === g7.full - 362, g7);
    await p.evaluate(() => { Object.defineProperty(window, 'innerHeight', window.__ihd); window.__vv.height = window.innerHeight; window.__vv.offsetTop = 0; window.__vv.dispatchEvent(new Event('resize')); });
    await sleep(150);
    // K4 zoom: pinch-zoomed pages shrink visualViewport.height by the zoom (scale 2, half the height) with no keyboard at all
    await p.evaluate(() => { window.__vv.scale = 2; window.__vv.height = window.innerHeight / 2; window.__vv.offsetTop = 200; window.__vv.dispatchEvent(new Event('resize')); });
    await sleep(200);
    const g4 = await geo();
    ok('K4 a zoomed page (scale 2, half height) is not a keyboard: nothing moves', !g4.cls && g4.top === 0 && g4.h === g4.ih, g4);
    await p.close();
  }

  /* K8/K9 (CEO, 27 Dec): the reference must not take a keyboard that is still leaving. K8: blur, an in-between size
     (500 of 844) while the keyboard goes down, then straight back into the field with the keyboard up again: Continue
     is still above it. K9: a page truly 200px shorter with no field focused (split screen): the story follows it and
     Continue is on screen, nothing cut off. */
  {
    const p = await page({ vv: true });
    await tap(p, '[data-obs-act="stage:baby"]');
    const geo = () => p.evaluate(() => {
      const r = document.getElementById('obStory'), b = r.getBoundingClientRect(), pri = r.querySelector('.obs-panel:not(.gone) .obs-pri').getBoundingClientRect();
      return { cls: r.classList.contains('kb'), top: Math.round(b.top), h: Math.round(b.height), priTop: Math.round(pri.top), priBottom: Math.round(pri.bottom), ih: window.innerHeight };
    });
    const vvSet = async (h) => { await p.evaluate((h) => { window.__vv.height = window.innerHeight - h; window.__vv.offsetTop = 0; window.__vv.dispatchEvent(new Event('resize')); }, h); await sleep(250); };
    await p.evaluate(() => document.getElementById('obsName0').focus()); await vvSet(336);
    await p.evaluate(() => document.activeElement.blur()); await vvSet(344);   // the keyboard on its way down, caught at 500 of 844
    await p.evaluate(() => document.getElementById('obsName0').focus()); await vvSet(336);
    const g8 = await geo();
    ok('K8 blur, an in-between size, straight back into the field: Continue is still above the keyboard', g8.cls && g8.h === g8.ih - 336 && g8.priBottom <= g8.ih - 336, g8);
    await p.close();
    const q = await page({ vv: true });
    await tap(q, '[data-obs-act="stage:baby"]');
    await q.evaluate(() => { window.__vv.height = window.innerHeight - 200; window.__vv.dispatchEvent(new Event('resize')); }); await sleep(250);
    const g9 = await q.evaluate(() => {
      const r = document.getElementById('obStory'), b = r.getBoundingClientRect(), pri = r.querySelector('.obs-panel:not(.gone) .obs-pri').getBoundingClientRect();
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), priTop: Math.round(pri.top), priBottom: Math.round(pri.bottom), ih: window.innerHeight };
    });
    ok('K9 a page truly 200px shorter, no field focused: the story follows it and Continue is on screen', g9.bottom <= g9.ih - 200 && g9.priBottom <= g9.bottom && g9.priTop >= 0, g9);
    await q.close();
  }

  /* K10 (CEO, 27 Dec): the cover. A small phone (320x568), a 300px keyboard, the visual viewport 60px down: just above and
     just below the story is page colour, and a tap there lands on the story, not on the home underneath. */
  {
    const p = await page({ vv: true, w: 320, h: 568 });
    await tap(p, '[data-obs-act="stage:baby"]');
    await p.evaluate(() => { document.getElementById('obsName0').focus(); window.__vv.height = window.innerHeight - 300; window.__vv.offsetTop = 60; window.__vv.dispatchEvent(new Event('resize')); });
    await sleep(400);
    const info = await p.evaluate(() => {
      const r = document.getElementById('obStory'), b = r.getBoundingClientRect(), at = (y) => { const e = document.elementFromPoint(160, y); return !!(e && e.closest('#obStory')); };
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), bg: getComputedStyle(r).backgroundColor, aboveHit: at(b.top - 20), belowHit: at(b.bottom + 12), kb: r.classList.contains('kb') };
    });
    const shot = Buffer.from(await p.screenshot({ type: 'png' }));
    const rgb = (info.bg.match(/\d+/g) || []).slice(0, 3).map(Number), near = (c) => c.every((v, i) => Math.abs(v - rgb[i]) <= 2);
    const above = pngPixel(shot, 160, info.top - 20), below = pngPixel(shot, 160, info.bottom + 12);
    ok('K10a 320x568, 300px keyboard: just above and just below the story are page colour', info.kb && info.top === 60 && info.bottom === 328 && near(above) && near(below), { info, above, below, rgb });
    ok('K10b a tap just above or below the story lands on the story, not the home underneath', info.aboveHit && info.belowHit, info);
    await p.close();
  }

  /* K11 (CEO, 27 Dec): a step sliding in while the keyboard is up stays inside the story's frame. The root gives up its own
     clip while the keyboard is up (it carries the cover), so the frame's overflow is the only thing holding the slide: on a page
     wider than the frame, pause the entering panel a fifth of the way in, check it really reaches past the frame, and look at the
     pixels just outside the frame. The panel leaving only fades: it must sit inside the frame. */
  {
    const p = await page({ vv: true, w: 700, h: 844 });
    await tap(p, '[data-obs-act="stage:baby"]');
    await type(p, '#obsName0', 'Bo'); await tap(p, '[data-obs-pick="born"][data-v="0"]');
    await p.evaluate(() => { document.getElementById('obsName0').focus(); window.__vv.height = window.innerHeight - 336; window.__vv.dispatchEvent(new Event('resize')); });
    await sleep(300);
    await p.evaluate(() => { document.querySelector('#obStory .obs-panel:not(.gone) .obs-pri').click(); });
    await p.waitForFunction(() => document.getAnimations().some((a) => a.effect && a.effect.target && a.effect.target.classList && a.effect.target.classList.contains('obs-panel')), { timeout: 3000 });
    const k11 = await p.evaluate(() => {
      document.getAnimations().forEach((a) => { const t = a.effect && a.effect.target; if (!t || !t.classList || !t.classList.contains('obs-panel')) return; a.pause(); const tm = a.effect.getTiming(); a.currentTime = (+tm.delay || 0) + tm.duration * 0.2; });
      const f = document.querySelector('#obStory .obs-frame').getBoundingClientRect(), r = document.getElementById('obStory');
      const live = document.querySelector('#obStory .obs-panel:not(.gone)'), pri = live.querySelector('.obs-pri').getBoundingClientRect();
      const gone = [].map.call(document.querySelectorAll('#obStory .obs-panel.gone'), (g) => { const b = g.getBoundingClientRect(); return b.left >= f.left - 1 && b.right <= f.right + 1; });
      return { kb: r.classList.contains('kb'), fl: Math.round(f.left), fr: Math.round(f.right), priRight: Math.round(pri.right), priMid: Math.round((pri.top + pri.bottom) / 2), goneInside: gone, bg: getComputedStyle(r).backgroundColor };
    });
    await sleep(60);
    const shot = Buffer.from(await p.screenshot({ type: 'png' }));
    const rgb = (k11.bg.match(/\d+/g) || []).slice(0, 3).map(Number), near = (c) => c.every((v, i) => Math.abs(v - rgb[i]) <= 3);
    const outside = pngPixel(shot, k11.fr + 3, k11.priMid);
    ok('K11a the entering step really reaches past the frame (so the test can see a leak), keyboard up', k11.kb && k11.priRight > k11.fr + 10, k11);
    ok('K11b the step sliding in stays inside the frame: just outside it is page colour', near(outside), { outside, rgb, k11 });
    ok('K11c the step leaving stays inside the frame', k11.goneInside.every(Boolean), k11);
    await p.close();
  }

  /* K5/K6 a small phone (320x568) with a 300px keyboard: the field being typed in and Continue are both on screen,
     Continue above the keyboard, with one name field and with the SECOND of twins focused (26-27 Dec 2026). */
  {
    const p = await page({ vv: true, w: 320, h: 568 });
    await tap(p, '[data-obs-act="stage:baby"]');
    const look = (id) => p.evaluate((id) => {
      const r = document.getElementById('obStory'), rb = r.getBoundingClientRect(), f = document.getElementById(id), fb = f.getBoundingClientRect(),
        pri = r.querySelector('.obs-panel:not(.gone) .obs-pri').getBoundingClientRect(), sc = r.querySelector('.obs-panel:not(.gone) .obs-scroll').getBoundingClientRect();
      return { field: [Math.round(fb.top), Math.round(fb.bottom)], pri: [Math.round(pri.top), Math.round(pri.bottom)], scroll: [Math.round(sc.top), Math.round(sc.bottom)], root: [Math.round(rb.top), Math.round(rb.bottom)] };
    }, id);
    const keyboard = async (h) => { await p.evaluate((h) => { window.__vv.height = window.innerHeight - h; window.__vv.offsetTop = 0; window.__vv.dispatchEvent(new Event('resize')); }, h); await sleep(400); };
    await p.evaluate(() => document.getElementById('obsName0').focus()); await keyboard(300);
    const k5 = await look('obsName0');
    ok('K5 320x568, 300px keyboard, one name field: the field and Continue are on screen, Continue above the keyboard', k5.field[0] >= k5.scroll[0] && k5.field[1] <= k5.scroll[1] && k5.pri[1] <= 568 - 300 && k5.pri[0] >= k5.scroll[1] - 1, k5);
    await keyboard(0);
    await tap(p, '[data-obs-act="twins"]'); await p.evaluate(() => document.getElementById('obsName1').focus()); await keyboard(300);
    const k6 = await look('obsName1');
    ok('K6 the same with twins, the second field focused', k6.field[0] >= k6.scroll[0] && k6.field[1] <= k6.scroll[1] && k6.pri[1] <= 568 - 300 && k6.pri[0] >= k6.scroll[1] - 1, k6);
    await p.close();
  }

  ok('M no page errors', errs.length === 0, errs);
  await b.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
