#!/usr/bin/env node
'use strict';
/* Before and after, side by side, for the founder's list on PR 161. On the try branch only: it asserts nothing.
   "Before" is the tree PR 161 had when it was handed over (BEFORE_SHA), copied out with git archive and served by its
   own tools/serve.js; "after" is this tree, at the address the runner gives. The same fictional family, the same fixed
   day and the same phone on both. Pictures and numbers go to the run's results folder: pairs/<id>.png is the sheet
   (the shots in a row, labelled), pairs/<id>-<shot>.png each shot alone, pairs/pairs.json the numbers. */
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), http = require('http');
const { spawn, execSync } = require('child_process');
const { code, offContract } = require('./stack_contract.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const AFTER = process.argv[2];
if (!AFTER) { console.error('usage: node tools/probe_pairs.js http://localhost:<port>'); process.exit(2); }
const ROOT = path.join(__dirname, '..');
const BEFORE_SHA = '533735aae7ec846b9e4cea34a52ea77eec8cc6cf';
const OUT = path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'results', 'pairs');
fs.mkdirSync(OUT, { recursive: true });
const H = 3600000, M = 60000, D = 86400000;
const DAY0 = new Date(2026, 11, 16, 0, 0, 0, 0).getTime();   // Wednesday 16 December 2026
const clock = (h, m) => DAY0 + h * H + (m || 0) * M;
const at = (h, m, d) => DAY0 + h * H + (m || 0) * M - (d || 0) * D;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const BABY = (T) => ({ id: 'b1', name: 'Bo', birth: T - 96 * D, sex: 'M', routines: [], allergies: [], country: 'us', feedType: 'combo' });
const WRAP = (T, events) => ({ babies: [BABY(T)], activeBabyId: 'b1', events,
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'us' }, meds: [], timers: {}, milestones: [],
  photos: [0, 1, 2].map((i) => ({ id: 'ph' + i, babyId: 'b1', photoId: 'p' + i, at: T - i * D })), vaccines: {}, illnesses: [], notes: [], pregnancy: null });
/* The page tools/probe_today.js measured: three rows in the answer, a nap behind her, nothing else above the quick logs. */
const fam = (T, o) => {
  const who = o.sam ? { authorId: 'uidSam' } : { authorId: 'local' };
  return WRAP(T, [
    Object.assign({ id: 'f1', type: 'feed', babyId: 'b1', method: 'bottle', amount: 110, unit: 'ml', content: 'breastmilk', time: T - 152 * M }, who),
    Object.assign({ id: 'd1', type: 'diaper', babyId: 'b1', kind: 'wet', time: T - 137 * M }, who),
    { id: 's1', type: 'sleep', babyId: 'b1', time: T - 302 * M, end: T - 162 * M, authorId: 'local' },
    { id: 'f0', type: 'feed', babyId: 'b1', method: 'breast', side: 'left', dur: 15 * M, time: T - 26 * H, authorId: 'local' },
    { id: 'd0', type: 'diaper', babyId: 'b1', kind: 'both', time: T - 27 * H, authorId: 'local' },
  ]);
};
/* The day test/new-home.test.js keeps (section note), with twelve days of naps behind it so the wake-window line is due. */
const famDay = (T) => {
  let n = 0;
  const ev = (type, time, x) => Object.assign({ id: 'e' + (n++), type, babyId: 'b1', time, authorId: 'local' }, x);
  const SAM = { authorId: 'uidSam' };
  const bottle = (t, a, x) => ev('feed', t, Object.assign({ method: 'bottle', amount: a, unit: 'ml', content: 'breastmilk' }, x));
  const nurse = (t, side) => ev('feed', t, { method: 'breast', side, dur: 15 * M });
  const nap = (a, b) => ev('sleep', a, { end: b });
  const nappy = (t, kind, x) => ev('diaper', t, Object.assign({ kind }, x));
  const evs = [bottle(at(13, 5), 110, SAM), nappy(at(12, 40), 'wet', SAM), ev('medicine', at(12, 50), Object.assign({ medName: 'Vitamin D drops', dose: 1, unit: 'drop' }, SAM)),
    nap(at(11, 10), at(12, 35)), nurse(at(10, 40), 'left'), nappy(at(9, 50), 'both'), nap(at(8, 55), at(9, 45)), nurse(at(7, 20), 'right'), nappy(at(7, 5), 'wet'), nurse(at(3, 5), 'left'), nurse(at(20, 0, 1), 'right')];
  for (let d = 1; d < 13; d++) [8, 11, 15].forEach((h) => evs.push(nap(at(h, 40 + d % 9, d), at(h + 1, 20, d))));
  return WRAP(T, evs);
};

/* One nursing on the left, begun at 23:50 so many days ago: fifteen minutes, so she came off at 00:05 the day after. */
const famNursed = (days) => (T) => WRAP(T, [{ id: 'n1', type: 'feed', babyId: 'b1', method: 'breast', side: 'left', dur: 15 * M, time: at(23, 50, days), authorId: 'local' }]);

const READ = () => {
  const q = (s) => document.querySelector('#scroll ' + s), all = (s) => [...document.querySelectorAll('#scroll ' + s)];
  const nav = document.querySelector('.nav'), bar = nav ? Math.round(nav.getBoundingClientRect().top) : null;
  const tiles = all('.actions .action').map((b) => { const r = b.getBoundingClientRect(); return [((b.querySelector('.label') || {}).textContent || '').trim(), Math.round(r.top), Math.round(r.bottom)]; });
  const g = q('.td-greet'), pic = q('.td-scene'), act = q('.actions'), under = act ? act.getBoundingClientRect().bottom : 0;
  return { today: !!document.querySelector('.home-answer'), lands: !!(window.CubbyToday && window.CubbyToday.land), greet: g ? g.textContent.replace(/\s+/g, ' ').trim() : '',
    scene: pic ? pic.getAttribute('src').split('/').pop() : '', bar, tiles, whole: bar == null ? null : tiles.filter((t) => t[2] <= bar).length,
    feed: tiles.length ? tiles[0][1] : null, h2: ((q('.td-answer h2') || {}).textContent || '').trim(), rows: all('.td-answer .td-row').length,
    handoff: !!q('.td-handoff'), why: ((document.querySelector('#sheet .td-why') || {}).textContent || '').replace(/\s+/g, ' ').trim(), lines: all('.ww-line').map((n) => [(n.dataset.tip || 'wake'), n.getBoundingClientRect().top >= under ? 'under the quick logs' : 'above the quick logs']) };
};
const TICK = (mins) => {
  const R = Date, sh = mins * 60000;
  function F(...a) { return a.length === 0 ? new R(R.now() + sh) : new R(...a); }
  F.prototype = R.prototype; F.now = () => R.now() + sh; F.parse = R.parse; F.UTC = R.UTC;
  window.Date = F;
};

/* A port nobody listens on, from a band the runner's own servers do not use. */
const freePort = async () => {
  for (let p = 39217; p < 39257; p++) {
    const free = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, () => s.close(() => res(true))); });
    if (free) return p;
  }
  throw new Error('no free port between 39217 and 39256');
};
const answers = (url) => new Promise((res) => { const r = http.get(url, (x) => { x.resume(); res(x.statusCode === 200); }); r.on('error', () => res(false)); r.setTimeout(2000, () => { r.destroy(); res(false); }); });

/* id, the words of the sheet, the phone, the hour, and what is on the page. `then` is a repaint so many minutes later,
   with no arrival in between: both moments are drawn. */
const CASES = [
  { id: '1a-5am', title: 'Her top is chosen when she arrives: five in the morning', what: 'Opened at 04:58, repainted at 05:02 without leaving the page.', T: clock(4, 58), then: 4 },
  { id: '1a-11pm', title: 'Her top is chosen when she arrives: eleven at night', what: 'Opened at 22:58, repainted at 23:02 without leaving the page.', T: clock(22, 58), then: 4 },
  { id: '3-one-note', title: 'One note on Today at a time', what: '14:13, the wake-window line due, and she has not yet answered the note about the picture.', T: clock(14, 13), day: true, note: true, sam: true, calm: true },
  { id: '2-morning-390', title: 'Today\'s gaps, a morning with the painting', what: '08:00 on a 390 x 844 phone.', T: clock(8, 0) },
  { id: '2-day-handoff-390', title: 'Today\'s gaps, a day with something handed over', what: '14:13 on a 390 x 844 phone, Sam logged while she was away.', T: clock(14, 13), sam: true },
  { id: '2-evening-390', title: 'Today\'s gaps, an evening with the painting', what: '20:00 on a 390 x 844 phone.', T: clock(20, 0) },
  { id: '1b-night-390', title: 'The quick logs sit eight pixels higher', what: '03:12 on a 390 x 844 phone.', T: clock(3, 12) },
  { id: 'A-night-390', title: 'The note about the picture stands under the quick logs', what: '03:12 on a 390 x 844 phone, the note not yet answered. The last shot is one small scroll further.', T: clock(3, 12), note: true, scroll: true },
  { id: 'A-night-375', title: 'The note about the picture stands under the quick logs, a short phone', what: '03:12 on a 375 x 667 phone, the note not yet answered. The last shot is one small scroll further.', T: clock(3, 12), w: 375, h: 667, note: true, scroll: true },
  { id: 'A-day-390', title: 'The note about the picture stands under the quick logs, by day too', what: '14:13 on a 390 x 844 phone, the note not yet answered. The last shot is one small scroll further.', T: clock(14, 13), note: true, scroll: true },
  { id: 'B-morning-375', title: 'No painting on a short page: a morning', what: '08:00 on a 375 x 667 phone.', T: clock(8, 0), w: 375, h: 667 },
  { id: 'B-evening-375', title: 'No painting on a short page: an evening', what: '20:00 on a 375 x 667 phone.', T: clock(20, 0), w: 375, h: 667 },
  { id: 'F1-ended-today', title: 'The feed sheet gives the last nursing the time Today gives it', what: 'Nursed on the left from 23:50 last night until 00:05. The feed sheet at 14:13, with logging that remembers switched on (it is off in the code).', T: clock(14, 13), state: famNursed(1), remembers: true, act: 'openFeed();setFeedMethod("breast")' },
  { id: 'F1-ended-yesterday', title: 'The feed sheet gives the last nursing the time Today gives it: the day before', what: 'Nursed on the left from 23:50 two nights ago until 00:05 yesterday. The feed sheet at 14:13, with logging that remembers switched on (it is off in the code).', T: clock(14, 13), state: famNursed(2), remembers: true, act: 'openFeed();setFeedMethod("breast")' },
  { id: 'B-morning-320', title: 'No painting on a short page: the smallest phone', what: '08:00 on a 320 x 568 phone.', T: clock(8, 0), w: 320, h: 568 },
];

(async () => {
  const out = { day: 'Wed 16 Dec 2026', before: BEFORE_SHA, cases: [], errors: [] };
  let server = null, BEFORE = null, tmp = null;
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'today-before-'));
    execSync('git archive ' + BEFORE_SHA + ' | tar -x -C "' + tmp + '"', { cwd: ROOT, shell: '/bin/bash', stdio: ['ignore', 'ignore', 'pipe'] });
    const port = await freePort();
    server = spawn(process.execPath, [path.join(tmp, 'tools', 'serve.js')], { env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
    for (let i = 0; i < 40 && !BEFORE; i++) { if (await answers('http://localhost:' + port + '/app/')) BEFORE = 'http://localhost:' + port; else await sleep(250); }
    if (!BEFORE) out.errors.push('the tree from before never answered on port ' + port);
  } catch (e) { out.errors.push('the tree from before: ' + String(e && e.message).slice(0, 300)); }

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const open = async (base, o) => {
    const T = o.T, page = await browser.newPage();
    page.on('pageerror', (e) => out.errors.push(o.id + ': ' + e.message));
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.evaluateOnNewDocument((sh) => {
      const R = Date;
      function F(...a) { return a.length === 0 ? new R(R.now() + sh) : new R(...a); }
      F.prototype = R.prototype; F.now = () => R.now() + sh; F.parse = R.parse; F.UTC = R.UTC;
      window.Date = F;
    }, T - Date.now());
    await page.setViewport({ width: o.w || 390, height: o.h || 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.goto(base + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
    await page.evaluate((s, seen, bytes, calm) => {
      localStorage.clear();
      localStorage.setItem('cubby-quick-uid', 'local');
      localStorage.setItem('little-log-v1', JSON.stringify(s));
      localStorage.setItem('little-log-photos-v1', JSON.stringify(bytes));
      localStorage.setItem('cubby-seen-local', JSON.stringify(seen));
      localStorage.setItem('cubby-prompts:local', JSON.stringify({ first_log_invite: { done: 1, day: 'answered' } }));
      if (calm) localStorage.setItem('cubby-rhythm-hidden-local', '1');   // the rhythm card put away: the wake-window line has its place
    }, o.state ? o.state(T) : o.day ? famDay(T) : fam(T, o), Object.assign({ tip_getstarted: 1, tip_logguide: 1, home: 1, log: 1, album: 1, health: 1, welcome: 1, install: 1, leftnote: 1, gs: 1 }, o.note ? {} : { tip_picturedoor: 1 }),
      { p0: PX, p1: PX, p2: PX }, !!o.calm);
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(900);
    await page.evaluate((sam, away, remembers) => {
      window.LL = window.LL || {}; LL.members = sam ? { local: 'owner', uidSam: 'caregiver' } : { local: 'owner' }; LL.memberInfo = { uidSam: { name: 'Sam' }, local: { name: 'Maya' } };
      if (sam) _awaySince = away;
      if (remembers) cubbyApplyConfig({ rollout: { homeAnswer: 'all', logRemembers: 'all' } }, true);   // what config/app would say
      try { window.CubbyToday.land(); } catch (e) {}
      render();
    }, !!o.sam, T - 3 * H, !!o.remembers);
    try { await page.evaluate(() => document.fonts.ready.then(() => 1)); } catch (e) {}
    await sleep(500);
    return page;
  };
  const read = async (page) => {
    const r = await page.evaluate(READ);
    try { r.off = offContract(await page.evaluate((c) => eval(c), code)).map((g) => g.from + ' -> ' + g.to + ' ' + g.gap + ' (' + g.kind + ' ' + g.want + ')'); } catch (e) { r.off = ['not read: ' + String(e && e.message).slice(0, 120)]; }
    return r;
  };
  const hhmm = (t) => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const says = (r) => [r.feed == null ? 'no quick logs read' : 'Feed starts ' + r.feed + ' down', r.whole == null ? '' : r.whole + ' of ' + r.tiles.length + ' tiles whole above the bar',
    r.scene ? 'painting' : 'no painting', r.why ? 'the sheet says: ' + r.why : '', r.lines.length ? r.lines.map((l) => (l[0] === 'picturedoor' ? 'note about the picture ' : 'wake-window line ') + l[1]).join(', ') : ''].filter(Boolean).join(' · ');

  for (const c of CASES) {
    const row = { id: c.id, title: c.title, what: c.what, phone: (c.w || 390) + ' x ' + (c.h || 844), shots: [] };
    for (const [side, base] of [['before', BEFORE], ['after', AFTER]]) {
      if (!base) continue;
      let page;
      try {
        page = await open(base, c);
        const shoot = async (label, key) => {
          const r = await read(page), file = c.id + '-' + key + '.png';
          await page.screenshot({ path: path.join(OUT, file) });
          row.shots.push(Object.assign({ side, label, file, says: says(r) }, r));
        };
        const name = side === 'before' ? 'Before' : 'After';
        if (c.then) {
          await shoot(name + ', ' + hhmm(c.T), side + '-arrive');
          await page.evaluate(TICK, c.then); await page.evaluate(() => render()); await sleep(400);
          await shoot(name + ', ' + hhmm(c.T + c.then * M) + ' after a repaint', side + '-repaint');
        } else {
          if (c.act) { await page.evaluate((j) => { (0, eval)(j); }, c.act); await sleep(900); }
          await shoot(name, side);
          if (c.scroll) {   // one small scroll: just far enough to bring the note about the picture whole above the bar
            const by = await page.evaluate(() => {
              const sc = document.getElementById('scroll'), n = sc && sc.querySelector('.ww-line[data-tip="picturedoor"]'), nav = document.querySelector('.nav');
              if (!n || !nav) return 0;
              const need = Math.ceil(n.getBoundingClientRect().bottom - (nav.getBoundingClientRect().top - 16));
              if (need > 0) sc.scrollTop += need;
              return Math.max(0, need);
            });
            if (by > 0) { await sleep(350); await shoot(name + ', scrolled ' + by + ' px', side + '-scrolled'); }
          }
        }
      } catch (e) { out.errors.push(c.id + ' ' + side + ': ' + String(e && e.message).slice(0, 300)); }
      if (page) { try { await page.close(); } catch (e) {} }
    }
    /* The sheet: the shots in a row, each under its label, at the phone's own size. */
    try {
      if (row.shots.length) {
        const w = c.w || 390, h = c.h || 844, n = row.shots.length, page = await browser.newPage();
        await page.setViewport({ width: n * w + (n - 1) * 28 + 64, height: h + 220, deviceScaleFactor: 2 });
        const figs = row.shots.map((s) => '<figure><figcaption>' + esc(s.label) + '</figcaption><img width="' + w + '" height="' + h + '" src="data:image/png;base64,' + fs.readFileSync(path.join(OUT, s.file)).toString('base64') + '"><p>' + esc(s.says) + '</p></figure>').join('');
        await page.setContent('<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:28px 32px 32px;background:#f6f1e9;color:#2b2622;font:15px/1.4 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif}'
          + 'h1{font-size:20px;margin:0 0 4px}.what{margin:0 0 18px;color:#6b625a}.row{display:flex;gap:28px;align-items:flex-start}figure{margin:0;width:' + w + 'px}'
          + 'figcaption{font-weight:600;margin:0 0 8px}img{display:block;border-radius:18px;box-shadow:0 0 0 1px rgba(43,38,34,.14)}figure p{margin:8px 0 0;font-size:12.5px;color:#6b625a}</style>'
          + '<h1>' + esc(c.title) + '</h1><p class="what">' + esc(c.what) + '</p><div class="row">' + figs + '</div>', { waitUntil: 'load' });
        await sleep(200);
        await page.screenshot({ path: path.join(OUT, c.id + '.png'), fullPage: true });
        await page.close();
      }
    } catch (e) { out.errors.push(c.id + ' sheet: ' + String(e && e.message).slice(0, 300)); }
    out.cases.push(row);
    console.log('  ' + c.id + ': ' + row.shots.map((s) => s.label + ' [' + s.says + ']').join('  |  '));
  }

  await browser.close();
  if (server) { try { server.kill('SIGKILL'); } catch (e) {} }
  if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} }
  fs.writeFileSync(path.join(OUT, 'pairs.json'), JSON.stringify(out, null, 1));
  console.log('\n' + out.cases.length + ' pairs, ' + out.cases.reduce((a, r) => a + r.shots.length, 0) + ' shots, ' + out.errors.length + ' errors' + (out.errors.length ? '\n  ' + out.errors.slice(0, 12).join('\n  ') : ''));
  console.log('PROBE-PAIRS: written to ' + OUT);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
