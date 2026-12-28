#!/usr/bin/env node
'use strict';
/* A measuring run for the new Today, on the try branch only: it asserts nothing. Numbers and pictures go to the run's
   results folder (today.json and *.png under probe/), for the red list of PR 161. Fictional family, fixed day. */
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const fs = require('fs'), path = require('path'), os = require('os');
const { code, offContract } = require('./stack_contract.js');
const { homeBefore, BEFORE } = require('../test/helpers/home-before.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2];
if (!BASE) { console.error('usage: node tools/probe_today.js http://localhost:<port>'); process.exit(2); }
const OUT = path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'results', 'probe');
fs.mkdirSync(OUT, { recursive: true });
const H = 3600000, M = 60000, D = 86400000;
const DAY0 = new Date(2026, 11, 16, 0, 0, 0, 0).getTime();   // Wednesday 16 December 2026
const clock = (h, m) => DAY0 + h * H + (m || 0) * M;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';

const fam = (T, o) => {
  o = o || {};
  const who = o.sam ? { authorId: 'uidSam' } : { authorId: 'local' };
  let evs = [
    Object.assign({ id: 'f1', type: 'feed', babyId: 'b1', method: 'bottle', amount: 110, unit: 'ml', content: 'breastmilk', time: T - 152 * M }, who),
    Object.assign({ id: 'd1', type: 'diaper', babyId: 'b1', kind: 'wet', time: T - 137 * M }, who),
    { id: 's1', type: 'sleep', babyId: 'b1', time: T - 302 * M, end: T - 162 * M, authorId: 'local' },
    { id: 'f0', type: 'feed', babyId: 'b1', method: 'breast', side: 'left', dur: 15 * M, time: T - 26 * H, authorId: 'local' },
    { id: 'd0', type: 'diaper', babyId: 'b1', kind: 'both', time: T - 27 * H, authorId: 'local' },
  ];
  if (o.one) evs = evs.filter((e) => e.id === 'f1');
  if (o.empty) evs = evs.map((e) => Object.assign({}, e, { time: e.time - D }, e.end ? { end: e.end - D } : {}));
  if (o.more) for (let i = 0; i < 5; i++) evs.push({ id: 'x' + i, type: 'diaper', babyId: 'b1', kind: 'wet', time: T - (20 + i * 11) * M, authorId: 'local' });
  if (o.rest) evs.push({ id: 'm1', type: 'medicine', babyId: 'b1', medName: 'Vitamin D drops', dose: 1, unit: 'drop', time: T - 30 * M, authorId: 'local' });
  return { babies: [{ id: 'b1', name: 'Bo', birth: T - 96 * D, sex: 'M', routines: [], allergies: [], country: 'us', feedType: 'combo' }], activeBabyId: 'b1', events: evs,
    settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'us' }, meds: [], timers: o.timer ? { b1: { sleep: { start: T - 12 * M } } } : {}, milestones: [],
    photos: [0, 1, 2].map((i) => ({ id: 'ph' + i, babyId: 'b1', photoId: 'p' + i, at: T - i * D })), vaccines: {}, illnesses: [], notes: [], pregnancy: null };
};

const READ = () => {
  const wrap = document.querySelector('#scroll > .fade-in') || document.getElementById('scroll').firstElementChild;
  const nm = (n) => n.tagName.toLowerCase() + (n.classList.length ? '.' + [...n.classList].join('.') : '') + (n.dataset && n.dataset.tip ? '[' + n.dataset.tip + ']' : '');
  const kids = [...wrap.children].filter((n) => n.getBoundingClientRect().height > 2).map((n) => { const r = n.getBoundingClientRect(); return [nm(n).slice(0, 44), Math.round(r.top), Math.round(r.bottom)]; });
  const nav = document.querySelector('.nav'), sc = document.getElementById('scroll');
  const tiles = [...document.querySelectorAll('#scroll .actions .action')].map((b) => { const r = b.getBoundingClientRect(); return [((b.querySelector('.label') || {}).textContent || '').trim(), Math.round(r.top), Math.round(r.bottom)]; });
  const g = document.querySelector('.td-greet, .greeting'), pic = document.querySelector('.td-scene'), hero = document.querySelector('#scroll .hero, #scroll .hero-invite');
  const hr = hero ? hero.getBoundingClientRect() : null;
  return { home: document.querySelector('.home-answer') ? 'today' : 'before', greet: g ? g.textContent.replace(/\s+/g, ' ').trim() : '', scene: pic ? pic.getAttribute('src').split('/').pop() : '',
    h2: ((document.querySelector('.td-answer h2') || {}).textContent || '').trim(), navTop: nav ? Math.round(nav.getBoundingClientRect().top) : null, tiles, kids,
    hero: hr ? [Math.round(hr.top), Math.round(hr.bottom)] : null, view: [Math.round(sc.getBoundingClientRect().top), sc.clientHeight, sc.scrollHeight],
    notes: [...document.querySelectorAll('#scroll .ww-line')].map((n) => (n.dataset.tip || 'ww') + ':' + n.textContent.replace(/\s+/g, ' ').trim().slice(0, 40)), seenDoor: typeof hasSeen === 'function' ? hasSeen('tip_picturedoor') : null };
};
const TICK = (mins) => {
  const R = Date, sh = mins * 60000;
  function F(...a) { return a.length === 0 ? new R(R.now() + sh) : new R(...a); }
  F.prototype = R.prototype; F.now = () => R.now() + sh; F.parse = R.parse; F.UTC = R.UTC;
  window.Date = F;
};

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const out = { day: 'Wed 16 Dec 2026', cases: [], edges: [], errors: [] };
  const open = async (o) => {
    const T = o.T, page = await browser.newPage();
    page.on('pageerror', (e) => out.errors.push(o.name + ': ' + e.message));
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.evaluateOnNewDocument((sh) => {
      const R = Date;
      function F(...a) { return a.length === 0 ? new R(R.now() + sh) : new R(...a); }
      F.prototype = R.prototype; F.now = () => R.now() + sh; F.parse = R.parse; F.UTC = R.UTC;
      window.Date = F;
    }, T - Date.now());
    if (o.before) await homeBefore(page);
    await page.setViewport({ width: o.w || 390, height: o.h || 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const url = BASE + '/app/?e2e=1' + (o.before ? BEFORE : '');
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
    await page.evaluate((s, seen, bytes, calm) => {
      localStorage.setItem('cubby-quick-uid', 'local');
      localStorage.setItem('little-log-v1', JSON.stringify(s));
      localStorage.setItem('little-log-photos-v1', JSON.stringify(bytes));
      localStorage.setItem('cubby-seen-local', JSON.stringify(seen));
      localStorage.setItem('cubby-prompts:local', JSON.stringify({ first_log_invite: { done: 1, day: 'answered' } }));
      Object.keys(localStorage).forEach((k) => { if (k.indexOf('cubby-theme') === 0) localStorage.removeItem(k); });
      if (calm) localStorage.setItem('cubby-rhythm-hidden-local', '1');   // the rhythm card closed, as most of a day has it
    }, fam(T, o), Object.assign({ tip_getstarted: 1, tip_logguide: 1, home: 1, log: 1, album: 1, health: 1, welcome: 1, install: 1, leftnote: 1, gs: 1 }, o.note ? {} : { tip_picturedoor: 1 }),
      { p0: PX, p1: PX, p2: PX }, !!o.calm);
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(900);
    await page.evaluate((sam, away) => {
      window.LL = window.LL || {}; LL.members = sam ? { local: 'owner', uidSam: 'caregiver' } : { local: 'owner' }; LL.memberInfo = { uidSam: { name: 'Sam' }, local: { name: 'Maya' } };
      if (sam) _awaySince = away;
      try { window.CubbyToday.land(); } catch (e) {}
      render();
    }, !!o.sam, T - 3 * H);
    try { await page.evaluate(() => document.fonts.ready.then(() => 1)); } catch (e) {}
    await sleep(500);
    return page;
  };
  const read = async (page) => { const r = await page.evaluate(READ); r.off = offContract(await page.evaluate((c) => eval(c), code)).map((g) => g.from + ' -> ' + g.to + ' ' + g.gap + ' (' + g.kind + ' ' + g.want + ')'); return r; };
  const one = async (o, shot) => {
    let page;
    try {
      page = await open(o);
      const r = Object.assign({ name: o.name }, await read(page));
      if (shot) await page.screenshot({ path: path.join(OUT, o.name.replace(/[^a-z0-9]+/gi, '-') + '.png') });
      if (o.scrolled) {   // one swipe of a screen: where the photo is then
        await page.evaluate(() => { const s = document.getElementById('scroll'); s.scrollTo(0, s.clientHeight); }); await sleep(300);
        const h = await page.evaluate(READ); r.afterOneScreen = { hero: h.hero, navTop: h.navTop, view: h.view };
        if (shot) await page.screenshot({ path: path.join(OUT, o.name.replace(/[^a-z0-9]+/gi, '-') + '-scrolled.png') });
      }
      out.cases.push(r);
    } catch (e) { out.errors.push(o.name + ': ' + (e && e.message)); }
    if (page) await page.close();
  };

  const VPS = [[390, 844], [375, 667], [320, 568]], HOURS = [['night', 3, 12], ['morning', 8, 0], ['day', 14, 13], ['evening', 20, 0]];
  for (const [w, h] of VPS) for (const [part, hh, mm] of HOURS) for (const note of [true, false]) {
    await one({ name: `${w}x${h} ${part} ${note ? 'note' : 'plain'}`, T: clock(hh, mm), w, h, note, scrolled: part === 'night' && !note }, part === 'night' || (w === 390 && !note));
  }
  for (const [w, h] of VPS) await one({ name: `${w}x${h} night before`, T: clock(3, 12), w, h, before: true }, true);
  // like for like: the rhythm card closed on both homes (on the Home from before it stands above the quick log)
  for (const [w, h] of VPS) { await one({ name: `${w}x${h} night before calm`, T: clock(3, 12), w, h, before: true, calm: true }, true); await one({ name: `${w}x${h} night calm`, T: clock(3, 12), w, h, calm: true }, false); }
  // the small phones with something to hand over, with a nap running, and both
  for (const [w, h] of [[375, 667], [320, 568]]) for (const [part, hh, mm] of [['night', 3, 12], ['day', 14, 13]]) {
    await one({ name: `${w}x${h} ${part} sam`, T: clock(hh, mm), w, h, sam: true }, true);
    await one({ name: `${w}x${h} ${part} timer`, T: clock(hh, mm), w, h, timer: true }, part === 'night');
    await one({ name: `${w}x${h} ${part} sam note`, T: clock(hh, mm), w, h, sam: true, note: true }, false);
  }
  for (const [w, h] of VPS) await one({ name: `${w}x${h} night one row note`, T: clock(3, 12), w, h, note: true, one: true }, false);
  for (const [part, hh, mm] of [['day', 14, 13], ['night', 3, 12], ['evening', 20, 0]]) {
    for (const st of ['sam', 'empty', 'more', 'rest', 'timer']) await one(Object.assign({ name: `390x844 ${part} ${st}`, T: clock(hh, mm) }, { [st]: true }), part !== 'evening' || st === 'sam');
    await one({ name: `390x844 ${part} sam note`, T: clock(hh, mm), sam: true, note: true }, false);
  }

  /* The hours that change the top: a repaint across each, then arriving from another tab, then back from the background. */
  for (const [hh, mm] of [[4, 58], [9, 58], [11, 58], [16, 58], [17, 58], [22, 58], [23, 58]]) for (const note of [false, true]) {
    const name = `${hh}:${mm} ${note ? 'note' : 'plain'}`, e = { name };
    let page;
    try {
      page = await open({ name, T: clock(hh, mm), note, sam: true });
      const feed = (r) => { const t = r.tiles.find((x) => /^(feed|nursing)$/i.test(x[0])); return t ? t[1] : null; };
      const brief = (r) => ({ feed: feed(r), greet: r.greet, scene: r.scene, notes: r.notes.length, handoff: r.kids.some((k) => /td-handoff/.test(k[0])) });
      e.before = brief(await page.evaluate(READ));
      await page.evaluate(TICK, 4); await page.evaluate(() => render()); await sleep(250);
      e.repaint = brief(await page.evaluate(READ));
      await page.evaluate(() => { noteHidden(); }); await page.evaluate(TICK, 5); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await sleep(500);
      e.back5 = brief(await page.evaluate(READ));
      await page.evaluate(() => { noteHidden(); }); await page.evaluate(TICK, 25); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await sleep(700);
      e.back25 = brief(await page.evaluate(READ));
      await page.evaluate(() => { go('log'); }); await sleep(200); await page.evaluate(() => { go('home'); }); await sleep(400);
      e.tab = brief(await page.evaluate(READ));
      out.edges.push(e);
    } catch (err) { out.errors.push(name + ': ' + (err && err.message)); }
    if (page) await page.close();
  }

  fs.writeFileSync(path.join(OUT, 'today.json'), JSON.stringify(out, null, 1));
  await browser.close();
  const night = out.cases.filter((c) => / night (note|plain)$/.test(c.name)).map((c) => c.name.replace(' night', '') + ' bar ' + c.navTop + ' tiles ' + c.tiles.map((t) => t[0][0] + t[2]).join(','));
  console.log('PROBE: ' + out.cases.length + ' pages, ' + out.edges.length + ' edges, ' + out.errors.length + ' errors. ' + night.join(' | ') + (out.errors.length ? ' ERRORS ' + out.errors.slice(0, 3).join(' ; ') : ''));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
