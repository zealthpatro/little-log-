#!/usr/bin/env node
'use strict';
/* What families have today beside the new Home, for the founder's decision on PR 161. On the try branch only: it
   asserts nothing. "Live" is main as it is served today (LIVE_SHA, v561), copied out with git archive and served by
   its own tools/serve.js; "new" is this tree, at the address the runner gives. The same fictional family, the same
   fixed day and hour and the same phone on both. Pictures and numbers go to the run's results folder:
   live/<id>.png is a sheet (its shots in rows, labelled), live/<id>-<shot>.png each shot alone, live/live.json the
   numbers. Under a pair of shots the sheet says how much of the two pictures differs, counted pixel by pixel. */
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), http = require('http');
const { spawn, execSync } = require('child_process');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const NEW = process.argv[2];
if (!NEW) { console.error('usage: node tools/probe_live.js http://localhost:<port>'); process.exit(2); }
const ROOT = path.join(__dirname, '..');
const LIVE_SHA = '105127074fe8485d5228de9a7e4bd2612ba830a0';   // main, v561
const OUT = path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'results', 'live');
fs.mkdirSync(OUT, { recursive: true });
const H = 3600000, M = 60000, D = 86400000;
const DAY0 = new Date(2026, 11, 16, 0, 0, 0, 0).getTime();   // Wednesday 16 December 2026
const clock = (h, m) => DAY0 + h * H + (m || 0) * M;
const at = (h, m, d) => DAY0 + h * H + (m || 0) * M - (d || 0) * D;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* The family's photos are stand-ins: three of Cubby's own painted cards, by their path (a photo is a picture's bytes or a
   path on the app's own address, safeImgSrc in app/index.html). The same files are in the live tree and in the new one. */
const PHOTOS = { p0: '/app/journey-art/060_baby_first_family_photo.webp', p1: '/app/journey-art/067_baby_my_first_bath.webp', p2: '/app/journey-art/064_baby_first_nap.webp' };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const BABY = (T) => ({ id: 'b1', name: 'Bo', birth: T - 96 * D, sex: 'M', routines: [], allergies: [], country: 'us', feedType: 'combo' });
const BASE = { settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'us' }, meds: [], timers: {}, milestones: [], vaccines: {}, illnesses: [], notes: [], pregnancy: null };
const WRAP = (T, events, x) => Object.assign({ babies: [BABY(T)], activeBabyId: 'b1', events,
  photos: [0, 1, 2].map((i) => ({ id: 'ph' + i, babyId: 'b1', photoId: 'p' + i, at: T - i * D })) }, BASE, x);
/* The small page tools/probe_pairs.js draws its short phones with: three rows in the answer, a nap behind her. */
const fam = (T) => WRAP(T, [
  { id: 'f1', type: 'feed', babyId: 'b1', method: 'bottle', amount: 110, unit: 'ml', content: 'breastmilk', time: T - 152 * M, authorId: 'local' },
  { id: 'd1', type: 'diaper', babyId: 'b1', kind: 'wet', time: T - 137 * M, authorId: 'local' },
  { id: 's1', type: 'sleep', babyId: 'b1', time: T - 302 * M, end: T - 162 * M, authorId: 'local' },
  { id: 'f0', type: 'feed', babyId: 'b1', method: 'breast', side: 'left', dur: 15 * M, time: T - 26 * H, authorId: 'local' },
  { id: 'd0', type: 'diaper', babyId: 'b1', kind: 'both', time: T - 27 * H, authorId: 'local' },
]);
/* The day test/new-home.test.js keeps, with twelve days of naps behind it: a bottle, a nappy and the vitamin drops are
   Sam's, the rest hers. */
const famDay = (T, x) => {
  let n = 0;
  const ev = (type, time, y) => Object.assign({ id: 'e' + (n++), type, babyId: 'b1', time, authorId: 'local' }, y);
  const SAM = { authorId: 'uidSam' };
  const bottle = (t, a, y) => ev('feed', t, Object.assign({ method: 'bottle', amount: a, unit: 'ml', content: 'breastmilk' }, y));
  const nurse = (t, side) => ev('feed', t, { method: 'breast', side, dur: 15 * M });
  const nap = (a, b) => ev('sleep', a, { end: b });
  const nappy = (t, kind, y) => ev('diaper', t, Object.assign({ kind }, y));
  const evs = [bottle(at(13, 5), 110, SAM), nappy(at(12, 40), 'wet', SAM), ev('medicine', at(12, 50), Object.assign({ medName: 'Vitamin D drops', dose: 1, unit: 'drop' }, SAM)),
    nap(at(11, 10), at(12, 35)), nurse(at(10, 40), 'left'), nappy(at(9, 50), 'both'), nap(at(8, 55), at(9, 45)), nurse(at(7, 20), 'right'), nappy(at(7, 5), 'wet'), nurse(at(3, 5), 'left'), nurse(at(20, 0, 1), 'right')];
  for (let d = 1; d < 13; d++) [8, 11, 15].forEach((h) => evs.push(nap(at(h, 40 + d % 9, d), at(h + 1, 20, d))));
  return WRAP(T, evs, x);
};
/* The same day on Sam's phone: there "local" is Sam, a caregiver, and Maya is the owner. */
const famSam = (T) => { const s = famDay(T); s.events.forEach((e) => { e.authorId = e.authorId === 'uidSam' ? 'local' : 'uidMaya'; }); return s; };
const NOBABY = (T, pregnancy) => Object.assign({ babies: [], activeBabyId: null, events: [], photos: [] }, BASE, { pregnancy });
const expecting = (T) => NOBABY(T, { createdAt: T - 100 * D, lmp: T - 168 * D, dueDate: T + 112 * D, stage: 'pregnant' });   // 24 weeks
const trying = (T) => NOBABY(T, { id: 'p1', ownerUid: 'local', stage: 'planning', dueDate: null, lmp: T - 10 * D, cycleLen: 28, country: 'us', precon: [], appts: [], moments: [], createdAt: T - 30 * D });
const loss = (T) => famDay(T, { lossHolding: { at: T - D, by: 'local' } });
/* Thirty weeks along, Maya's, and she has shared it with Sam (the record tools/carrier_view_check.js stages, with a
   week of what she logged): on his phone "local" is Sam and the pregnancy is not his. */
const shared = (T) => NOBABY(T, { id: 'p1', ownerUid: 'uidMaya', stage: 'expecting', country: 'us', dueDate: T + 10 * 7 * D, lmp: T - 30 * 7 * D, cycleLen: 28, periods: [], createdAt: T - 30 * 7 * D,
  precon: [], careTeam: [], birthPlan: '', bag: [], moments: [], conditions: {}, glucose: [], urine: [], supplements: [], supplementLog: [], nausea: [], glucoseUnit: 'mmol', bornBabyId: null, bp: [], kicks: [], contractions: [], visitQs: [],
  symptoms: [{ id: 'sy1', at: T - D, kind: 'nausea', note: 'Morning' }], weights: [{ id: 'wt1', at: T - 7 * D, kg: 68.5, unit: 'kg' }],
  appts: [{ id: 'ap1', week: 31, title: 'Midwife check', note: 'Bring notes', place: 'Hill Surgery', done: false, at: null, when: T + 3 * D, timed: true }] });

const READ = () => {
  const q = (s) => document.querySelector('#scroll ' + s), all = (s) => [...document.querySelectorAll('#scroll ' + s)];
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
  const hit = (a, b) => !!(a && b && a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]);
  const nav = document.querySelector('.nav'), bar = nav ? Math.round(nav.getBoundingClientRect().top) : null, plus = box(document.querySelector('.qadd'));
  const tiles = all('.actions .action').map((b) => { const r = box(b), l = b.querySelector('.label'); return { name: ((l || {}).textContent || '').trim(), top: r[1], bottom: r[3], plusOnName: hit(box(l), plus), plusOnTile: hit(r, plus) }; });
  const g = q('.td-greet'), pic = q('.td-scene');
  const broken = [...document.images].filter((i) => { const r = i.getBoundingClientRect(); return r.width > 8 && r.height > 8 && r.bottom > 0 && r.top < innerHeight && (!i.complete || !i.naturalWidth); }).length;
  let preg = ''; try { if (state.pregnancy && !state.babies.length) preg = viewerIsCarrier() ? 'carrier' : 'partner'; } catch (e) {}
  return { broken, today: !!document.querySelector('.home-answer'), bar: [...document.querySelectorAll('.nav-btn')].map((e) => e.innerText.trim()).join(' | '), barTop: bar, plus,
    gear: !!document.querySelector('.topbar [aria-label="settings"]'), preg, greet: g ? g.textContent.replace(/\s+/g, ' ').trim() : '', scene: pic ? pic.getAttribute('src').split('/').pop() : '',
    tiles, whole: bar == null ? null : tiles.filter((t) => t.bottom <= bar).length, night: document.documentElement.getAttribute('data-theme') || document.documentElement.className || '',
    head: ((document.querySelector('#scroll h1, #scroll h2') || {}).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80), sheet: ((document.querySelector('#sheet.show h2') || {}).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60) };
};
const says = (r) => [r.bar ? 'bar: ' + r.bar : 'no bar', r.gear ? 'gear' : '', r.preg ? 'drawn for the ' + (r.preg === 'carrier' ? 'one who is carrying' : 'partner') : '',
  r.tiles.length ? r.whole + ' of ' + r.tiles.length + ' quick-log tiles whole above the bar' + (r.tiles[0] ? ' (' + r.tiles.slice(0, 2).map((t) => t.name + ' ' + t.top + ' to ' + t.bottom).join(', ') + '; bar at ' + r.barTop + ')' : '') : '',
  r.tiles.some((t) => t.plusOnName) ? 'the + lies over the name of ' + r.tiles.filter((t) => t.plusOnName).map((t) => t.name).join(' and ') : '', r.scene ? 'painting' : ''].filter(Boolean).join(' · ');

/* A port nobody listens on, from a band the runner's own servers and tools/probe_pairs.js do not use. */
const freePort = async () => {
  for (let p = 39317; p < 39357; p++) {
    const free = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, () => s.close(() => res(true))); });
    if (free) return p;
  }
  throw new Error('no free port between 39317 and 39356');
};
const answers = (url) => new Promise((res) => { const r = http.get(url, (x) => { x.resume(); res(x.statusCode === 200); }); r.on('error', () => res(false)); r.setTimeout(2000, () => { r.destroy(); res(false); }); });

/* An element by what it says, as a person finds it. */
const nav = (t) => `[...document.querySelectorAll('.nav-btn')].find((b)=>b.innerText.trim()===${JSON.stringify(t)})`;
const seg = (t) => `[...document.querySelectorAll('#scroll button')].find((b)=>b.textContent.trim()===${JSON.stringify(t)})`;
const door = (t) => `[...document.querySelectorAll('.td-doors button')].find((b)=>b.textContent.trim()===${JSON.stringify(t)})`;
const inSheet = (t) => `[...document.querySelectorAll('#sheet.show .set-item,#sheet.show button,#sheet.show [onclick]')].find((e)=>e.textContent.trim().indexOf(${JSON.stringify(t)})===0)`;
/* One old button: what she taps on the live app and what opens, what she taps now and what opens. */
const bar = (id, title, what, live, now) => ({ id, title, what, T: clock(14, 13), state: famDay, sam: true, rows: [{ live, now }] });
const DAY = { T: clock(14, 13), state: famDay, sam: true };
const DOWN = "document.getElementById('scroll').scrollTop=640";
/* What could go at 320 x 568, each drawn on the new Home alone: a picture of a change, not a change. */
const SHORT = [
  ['as it is', ''],
  ['without the greeting line', '.home-answer .td-top{display:none}'],
  ['the answer one size smaller', '.home-answer .td-answer h2{font-size:calc(var(--fs-display)*.8)}'],
  ['tiles without their second line', '.home-answer .action .hint{display:none}.home-answer .action{min-height:0}'],
  ['without the greeting line, tiles without their second line', '.home-answer .td-top{display:none}.home-answer .action .hint{display:none}.home-answer .action{min-height:0}'],
];
const CASES = [
  Object.assign({ id: '1-day', title: 'A day, as she opens it', what: '14:13 on a 390 x 844 phone. Sam logged a bottle, a nappy and the vitamin drops while she was away.' }, DAY),
  Object.assign({ id: '2-night-mode', title: 'The same day in night mode', what: '14:13 on a 390 x 844 phone, Night chosen in Settings.', night: true }, DAY),
  { id: '2b-three-am', title: 'Three in the morning, in night mode', what: '03:12 on a 390 x 844 phone, Night chosen in Settings.', T: clock(3, 12), state: fam, night: true },
  { id: '3-caregiver', title: 'The same day on Sam\'s phone', what: '14:13 on a 390 x 844 phone. Sam is a caregiver in the circle: he logs, and changes only what he logged himself. Cubby has no member who can only look.', T: clock(14, 13), state: famSam, caregiver: true },
  { id: '3b-partner', title: 'A pregnancy shared with Sam, on his phone', what: '14:13 on a 390 x 844 phone. Maya is 30 weeks along and has shared her pregnancy with Sam. This is his phone: the pregnancy is hers, not his. A home the new Home leaves as it is.', T: clock(14, 13), state: shared, partner: true,
    rows: [{ name: 'As he opens it' }, { name: 'Further down the same page', live: [{ pre: DOWN, label: 'Live (v561)' }], now: [{ pre: DOWN, label: 'New' }] }] },
  { id: '4-same-homes', title: 'Expecting, trying, and the quiet home after a loss', what: '14:13 on a 390 x 844 phone. Three homes the new Home leaves as they are.', T: clock(14, 13),
    rows: [{ name: 'Expecting, 24 weeks', state: expecting }, { name: 'Trying', state: trying }, { name: 'The quiet home, the day after a loss', state: loss }] },
  Object.assign({ id: '5-ipad', title: 'A day on an iPad', what: '14:13 on an 820 x 1180 iPad, held upright.', w: 820, h: 1180 }, DAY),
  bar('6-bar-log', 'Where Log went', 'Log was the second button of the bar. It is now All days, at the foot of Today.',
    [{ label: 'Live: Log, on the bar', mark: nav('Log'), tap: true }, { label: 'Live: the Log page' }],
    [{ label: 'New: All days, at the foot of Today', mark: door('All days'), tap: true }, { label: 'New: all days, with the way back to Today' }]),
  bar('6-bar-rituals', 'Where Rituals went', 'Rituals was a tab inside Log. It is now a door of its own at the foot of Today.',
    [{ pre: nav('Log') + '.click()', label: 'Live: Log, then Rituals', mark: seg('Rituals'), tap: true }, { label: 'Live: Rituals' }],
    [{ label: 'New: Rituals, at the foot of Today', mark: door('Rituals'), tap: true }, { label: 'New: Rituals' }]),
  bar('6-bar-stats', 'Where Stats went', 'Stats was a tab inside Log. It is now a door of its own at the foot of Today.',
    [{ pre: nav('Log') + '.click()', label: 'Live: Log, then Stats', mark: seg('Stats'), tap: true }, { label: 'Live: Stats' }],
    [{ label: 'New: Stats, at the foot of Today', mark: door('Stats'), tap: true }, { label: 'New: Stats' }]),
  bar('6-bar-album', 'Where Album went', 'Album was the third button of the bar. It is now Moments, the second.',
    [{ label: 'Live: Album, on the bar', mark: nav('Album'), tap: true }, { label: 'Live: the Album' }],
    [{ label: 'New: Moments, on the bar', mark: nav('Moments'), tap: true }, { label: 'New: Moments' }]),
  bar('6-bar-settings', 'Where Settings went', 'Settings was the gear at the top right. It now opens from Bo\'s picture, at the top left.',
    [{ label: 'Live: the gear, top right', mark: `document.querySelector('.topbar [aria-label="settings"]')`, tap: true }, { label: 'Live: Settings' }],
    [{ label: 'New: Bo\'s picture, top left', mark: `document.querySelector('.baby-pill')`, tap: true }, { label: 'New: what his picture opens, Settings in it', mark: inSheet('Settings'), tap: true }, { label: 'New: Settings' }]),
  { id: '7-small-320', title: 'The smallest phone, a morning', what: '08:00 on a 320 x 568 phone. The second row is the new Home alone, with what could go: pictures of a change, not a change.', T: clock(8, 0), state: fam, w: 320, h: 568,
    rows: [{}, { name: 'The new Home, if something went', only: 'new', variants: SHORT }] },
];

(async () => {
  const out = { day: 'Wed 16 Dec 2026', live: LIVE_SHA, cases: [], errors: [] };
  let server = null, LIVE = null, tmp = null;
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-live-'));
    execSync('git archive ' + LIVE_SHA + ' | tar -x -C "' + tmp + '"', { cwd: ROOT, shell: '/bin/bash', stdio: ['ignore', 'ignore', 'pipe'] });
    const port = await freePort();
    server = spawn(process.execPath, [path.join(tmp, 'tools', 'serve.js')], { env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
    for (let i = 0; i < 40 && !LIVE; i++) { if (await answers('http://localhost:' + port + '/app/')) LIVE = 'http://localhost:' + port; else await sleep(250); }
    if (!LIVE) out.errors.push('the live tree never answered on port ' + port);
    else out.liveCache = (fs.readFileSync(path.join(tmp, 'app', 'sw.js'), 'utf8').match(/CACHE = '([^']+)'/) || [])[1];
  } catch (e) { out.errors.push('the live tree: ' + String(e && e.message).slice(0, 300)); }

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const open = async (base, c, state) => {
    const T = c.T, page = await browser.newPage();
    page.on('pageerror', (e) => out.errors.push(c.id + ': ' + e.message));
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: c.night ? 'dark' : 'light' }]);
    await page.evaluateOnNewDocument((sh) => {
      const R = Date;
      function F(...a) { return a.length === 0 ? new R(R.now() + sh) : new R(...a); }
      F.prototype = R.prototype; F.now = () => R.now() + sh; F.parse = R.parse; F.UTC = R.UTC;
      window.Date = F;
    }, T - Date.now());
    await page.setViewport({ width: c.w || 390, height: c.h || 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.goto(base + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
    await page.evaluate((s, seen, bytes, night) => {
      localStorage.clear();
      localStorage.setItem('cubby-quick-uid', 'local');
      localStorage.setItem('little-log-v1', JSON.stringify(s));
      localStorage.setItem('little-log-photos-v1', JSON.stringify(bytes));
      localStorage.setItem('cubby-seen-local', JSON.stringify(seen));
      localStorage.setItem('cubby-prompts:local', JSON.stringify({ first_log_invite: { done: 1, day: 'answered' } }));
      if (night) localStorage.setItem('cubby-theme:local', 'night');   // Night, as Settings keeps it
    }, state(T), { tip_getstarted: 1, tip_logguide: 1, home: 1, log: 1, album: 1, health: 1, welcome: 1, install: 1, leftnote: 1, gs: 1, tip_picturedoor: 1 }, PHOTOS, !!c.night);
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(900);
    await page.evaluate((sam, caregiver, away, partner, photos) => {
      window.LL = window.LL || {};
      try { Object.assign(PhotoStore.map, photos); } catch (e) {}   // on the page as well, as tools/album_shots.js does: the boot's own read is not relied on
      /* Sam's phone, her pregnancy: what the store answers there (app/store-firebase.js), stood in for as tools/carrier_view_check.js does. */
      if (partner) { LL.role = 'caregiver'; LL.members = { uidMaya: 'owner', local: 'caregiver' }; LL.memberInfo = { uidMaya: { name: 'Maya', relationship: 'Mama Bear' }, local: { name: 'Sam', relationship: 'Papa Bear' } };
        LL.pregIsOwner = function () { var p = state.pregnancy; return !p || !p.ownerUid || p.ownerUid === 'local'; }; LL.matIsOwner = LL.pregIsOwner; LL.matCanRead = function () { return true; };
        LL.pregJourneyShared = function () { return ['local']; }; LL.preconCanWrite = function () { return true; }; }
      else if (caregiver) { LL.role = 'caregiver'; LL.members = { uidMaya: 'owner', local: 'caregiver' }; LL.memberInfo = { uidMaya: { name: 'Maya' }, local: { name: 'Sam' } }; }
      else { LL.members = sam ? { local: 'owner', uidSam: 'caregiver' } : { local: 'owner' }; LL.memberInfo = { uidSam: { name: 'Sam' }, local: { name: 'Maya' } }; }
      if (sam) _awaySince = away;
      try { window.CubbyToday.land(); } catch (e) {}
      render();
    }, !!c.sam, !!c.caregiver, T - 3 * H, !!c.partner, PHOTOS);
    try { await page.evaluate(() => document.fonts.ready.then(() => 1)); } catch (e) {}
    await sleep(500);
    return page;
  };
  /* How much of two pictures differs, counted in a page: every pixel, and the first and last line with a difference. */
  const cmp = await browser.newPage();
  const differ = async (a, b) => {
    try {
      const url = (f) => 'data:image/png;base64,' + fs.readFileSync(path.join(OUT, f)).toString('base64');
      return await cmp.evaluate(async (a, b) => {
        const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('picture not read')); i.src = src; });
        const [A, B] = await Promise.all([load(a), load(b)]);
        if (A.width !== B.width || A.height !== B.height) return { sizes: [A.width, A.height, B.width, B.height] };
        const c = document.createElement('canvas'); c.width = A.width; c.height = A.height; const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(A, 0, 0); const da = x.getImageData(0, 0, c.width, c.height).data; x.clearRect(0, 0, c.width, c.height); x.drawImage(B, 0, 0); const db = x.getImageData(0, 0, c.width, c.height).data;
        let n = 0, seen = 0, most = 0, top = -1, bottom = -1;   // seen: off by more than 32 of 255 in a colour; less is how the browser smooths an edge, and is not read as a difference
        for (let i = 0; i < da.length; i += 4) { const d = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2])); if (!d) continue; n++; if (d > most) most = d;
          if (d > 32) { seen++; const y = Math.floor(i / 4 / c.width); if (top < 0) top = y; bottom = y; } }
        return { n, seen, most, of: c.width * c.height, top, bottom, high: c.height };
      }, url(a), url(b));
    } catch (e) { return { failed: String(e && e.message).slice(0, 120) }; }
  };
  const pct = (n, of) => (n / of * 100).toFixed(n / of < 0.001 ? 3 : 1) + '%';
  const differs = (d) => !d ? '' : d.failed ? 'the two pictures were not compared: ' + d.failed : d.sizes ? 'the two pictures are not the same size' : d.n === 0 ? 'The two pictures are the same, pixel for pixel.'
    : d.seen === 0 ? 'The two pictures show the same thing: ' + pct(d.n, d.of) + ' of their pixels are a shade off, none by more than ' + d.most + ' of 255 in a colour (the edges of letters and lines, smoothed differently).'
    : 'The two pictures differ to the eye in ' + pct(d.seen, d.of) + ' of their pixels, between ' + Math.round(d.top / d.high * 100) + '% and ' + Math.round(d.bottom / d.high * 100) + '% of the way down'
      + (d.n > d.seen ? '; another ' + pct(d.n - d.seen, d.of) + ' are a shade off (32 of 255 in a colour at most).' : '.');

  for (const c of CASES) {
    const entry = { id: c.id, title: c.title, what: c.what, phone: (c.w || 390) + ' x ' + (c.h || 844), rows: [] };
    let k = 0;
    for (const r of (c.rows || [{}])) {
      const row = { name: r.name || '', shots: [], note: '' };
      for (const [side, base, name] of [['live', LIVE, 'Live (v561)'], ['new', NEW, 'New']]) {
        if (!base || (r.only && r.only !== side)) continue;
        let page;
        try {
          page = await open(base, c, r.state || c.state);
          const shoot = async (label) => {
            await page.evaluate(() => Promise.race([Promise.all([...document.images].map((i) => i.complete ? 1 : new Promise((r) => { i.addEventListener('load', r); i.addEventListener('error', r); }))), new Promise((r) => setTimeout(r, 4000))]).then(() => 1)).catch(() => 0);
            const x = await page.evaluate(READ), file = c.id + '-' + (++k) + '-' + side + '.png';
            if (x.broken) out.errors.push(c.id + ' ' + (r.name || '') + ' ' + side + ' "' + label + '": ' + x.broken + ' picture(s) on the screen did not load');
            await page.screenshot({ path: path.join(OUT, file) });
            row.shots.push(Object.assign({ side, label, file, says: says(x) }, x));
          };
          const steps = r[side === 'live' ? 'live' : 'now'];
          if (steps) {
            for (const s of steps) {
              if (s.pre) { await page.evaluate((j) => { (0, eval)(j); }, s.pre); await sleep(600); }
              let found = true;
              if (s.mark) found = await page.evaluate((j) => { const el = (0, eval)(j); if (!el) return false; if (!el.closest('.nav') && !el.closest('.topbar')) el.scrollIntoView({ block: 'center' });
                el.style.outline = '3px solid #D2654E'; el.style.outlineOffset = '3px'; window.__marked = el; return true; }, s.mark);
              if (s.mark) await sleep(350);
              await shoot(s.label + (found ? '' : ' (not found on the page)'));
              if (s.mark && found) { await page.evaluate((tap) => { const el = window.__marked; el.style.outline = ''; el.style.outlineOffset = ''; if (tap) el.click(); }, !!s.tap); await sleep(800); }
            }
          } else if (r.variants) {
            for (const [label, css] of r.variants) {
              const tag = css ? await page.addStyleTag({ content: css }) : null;
              if (tag) { await page.evaluate(() => render()); await sleep(350); }
              await shoot('New, ' + label);
              if (tag) { await tag.evaluate((n) => n.remove()); await sleep(150); }
            }
          } else await shoot(name);
        } catch (e) { out.errors.push(c.id + ' ' + (r.name || '') + ' ' + side + ': ' + String(e && e.message).slice(0, 300)); }
        if (page) { try { await page.close(); } catch (e) {} }
      }
      if (row.shots.length === 2 && row.shots[0].side === 'live' && row.shots[1].side === 'new') { row.differ = await differ(row.shots[0].file, row.shots[1].file); row.note = differs(row.differ); }
      entry.rows.push(row);
    }
    /* The sheet: each row's shots side by side under their labels, at the phone's own size. */
    try {
      const w = c.w || 390, h = c.h || 844, most = Math.max(1, ...entry.rows.map((r) => r.shots.length)), page = await browser.newPage();
      await page.setViewport({ width: most * w + (most - 1) * 28 + 64, height: 600, deviceScaleFactor: 2 });
      const fig = (s) => '<figure><figcaption>' + esc(s.label) + '</figcaption><img width="' + w + '" height="' + h + '" src="data:image/png;base64,' + fs.readFileSync(path.join(OUT, s.file)).toString('base64') + '"><p>' + esc(s.says) + '</p></figure>';
      await page.setContent('<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:28px 32px 32px;background:#f6f1e9;color:#2b2622;font:15px/1.4 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif}'
        + 'h1{font-size:20px;margin:0 0 4px}.what{margin:0 0 18px;color:#6b625a}h2{font-size:16px;margin:26px 0 10px}.row{display:flex;gap:28px;align-items:flex-start}figure{margin:0;width:' + w + 'px}'
        + 'figcaption{font-weight:600;margin:0 0 8px}img{display:block;border-radius:18px;box-shadow:0 0 0 1px rgba(43,38,34,.14)}figure p{margin:8px 0 0;font-size:12.5px;color:#6b625a}.note{margin:12px 0 0;font-weight:600}.foot{margin:26px 0 0;font-size:12.5px;color:#6b625a}</style>'
        + '<h1>' + esc(c.title) + '</h1><p class="what">' + esc(c.what) + '</p>'
        + entry.rows.map((r) => (r.name ? '<h2>' + esc(r.name) + '</h2>' : '') + '<div class="row">' + r.shots.map(fig).join('') + '</div>' + (r.note ? '<p class="note">' + esc(r.note) + '</p>' : '')).join('')
        + '<p class="foot">The family is made up: Bo, Maya and Sam. Their photos are stand-ins, three of Cubby\'s own painted cards.</p>', { waitUntil: 'load' });
      await sleep(200);
      await page.screenshot({ path: path.join(OUT, c.id + '.png'), fullPage: true });
      await page.close();
    } catch (e) { out.errors.push(c.id + ' sheet: ' + String(e && e.message).slice(0, 300)); }
    out.cases.push(entry);
    console.log('  ' + c.id + ':');
    entry.rows.forEach((r) => console.log('    ' + (r.name ? r.name + ': ' : '') + r.shots.map((s) => s.label + ' [' + s.says + ']').join('  |  ') + (r.note ? '  => ' + r.note : '')));
  }

  await browser.close();
  if (server) { try { server.kill('SIGKILL'); } catch (e) {} }
  if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} }
  fs.writeFileSync(path.join(OUT, 'live.json'), JSON.stringify(out, null, 1));
  const shots = out.cases.reduce((a, e) => a + e.rows.reduce((b, r) => b + r.shots.length, 0), 0);
  console.log('\n' + out.cases.length + ' sheets, ' + shots + ' shots, ' + out.errors.length + ' errors' + (out.errors.length ? '\n  ' + out.errors.slice(0, 16).join('\n  ') : ''));
  console.log('PROBE-LIVE: written to ' + OUT);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
