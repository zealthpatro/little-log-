#!/usr/bin/env node
'use strict';
/* Today's Home beside the new one, for the founder's decision on PR 161. On a try branch only: it asserts nothing.
   "Today's Home" is main as it is served today (LIVE_SHA, v562), copied out with git archive and served by its own
   tools/serve.js; the "New Home" is this tree, at the address the runner gives, or served by this file when it is given
   none. The same made-up family, the same fixed day and hour and the same phone on both. Pictures and numbers go to
   the results folder: live/<id>.png is a sheet (its shots in rows under plain labels, no numbers), live/<id>-<n>-<side>.png
   each shot alone, live/live.json every number: where the quick-log tiles and Hand over stand, how far she scrolls to
   a button, how much of a pair of pictures differs.

     node tools/probe_live.js [http://localhost:<port>] [--out=<folder>] [--only=<id>,<id>]

   Two things on these sheets are pictures of an idea and not of the build, each said on its sheet: a small Hand over on
   the greeting line (9-hand-over-idea, drawn onto the page for the shot), and the feed sheet's line with logging that
   remembers switched on (10-feed-sheet-line: the switch is off in this tree, and config is handed to the page here). */
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), http = require('http');
const { spawn, execSync } = require('child_process');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ARGS = process.argv.slice(2);
const flag = (k) => { const a = ARGS.find((x) => x.indexOf('--' + k + '=') === 0); return a ? a.slice(k.length + 3) : ''; };
const GIVEN = ARGS.find((a) => a.indexOf('--') !== 0) || '';
const ONLY = flag('only') ? flag('only').split(',') : null;
const ROOT = path.join(__dirname, '..');
const LIVE_SHA = 'c53762c7ecc7851188cd7124b168e96ec957ccc2';   // main, v562
const OUT = flag('out') ? path.resolve(flag('out')) : path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'results', 'live');
fs.mkdirSync(OUT, { recursive: true });
const H = 3600000, M = 60000, D = 86400000;
const DAY0 = new Date(2026, 11, 16, 0, 0, 0, 0).getTime();   // Wednesday 16 December 2026
const clock = (h, m) => DAY0 + h * H + (m || 0) * M;
const at = (h, m, d) => DAY0 + h * H + (m || 0) * M - (d || 0) * D;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE_NAME = "Today's Home", NEW_NAME = 'New Home';
/* The family's photos are stand-ins: three of Cubby's own painted cards, by their path (a photo is a picture's bytes or a
   path on the app's own address, safeImgSrc in app/index.html). The same files are in the live tree and in the new one.
   They were saved 3, 10 and 17 days ago (createdAt, the field the photos' page groups by): the last weeks of a baby
   of three months. */
const PHOTOS = { p0: '/app/journey-art/060_baby_first_family_photo.webp', p1: '/app/journey-art/067_baby_my_first_bath.webp', p2: '/app/journey-art/064_baby_first_nap.webp' };
const PHOTO_DAYS = [3, 10, 17];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const BABY = (T) => ({ id: 'b1', name: 'Bo', birth: T - 96 * D, sex: 'M', routines: [], allergies: [], country: 'us', feedType: 'combo' });
const BASE = { settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'us' }, meds: [], timers: {}, milestones: [], vaccines: {}, illnesses: [], notes: [], pregnancy: null };
const WRAP = (T, events, x) => Object.assign({ babies: [BABY(T)], activeBabyId: 'b1', events,
  photos: PHOTO_DAYS.map((d, i) => ({ id: 'ph' + i, babyId: 'b1', photoId: 'p' + i, createdAt: T - d * D })) }, BASE, x);
/* A short day, told from the hour it is opened at: three rows in the answer, a sleep behind her. */
const fam = (T) => WRAP(T, [
  { id: 'f1', type: 'feed', babyId: 'b1', method: 'bottle', amount: 110, unit: 'ml', content: 'breastmilk', time: T - 152 * M, authorId: 'local' },
  { id: 'd1', type: 'diaper', babyId: 'b1', kind: 'wet', time: T - 137 * M, authorId: 'local' },
  { id: 's1', type: 'sleep', babyId: 'b1', time: T - 302 * M, end: T - 162 * M, authorId: 'local' },
  { id: 'f0', type: 'feed', babyId: 'b1', method: 'breast', side: 'left', dur: 15 * M, time: T - 26 * H, authorId: 'local' },
  { id: 'd0', type: 'diaper', babyId: 'b1', kind: 'both', time: T - 27 * H, authorId: 'local' },
]);
/* The day test/new-home.test.js keeps, with twelve days of naps behind it: a bottle, a nappy and the vitamin drops are
   Sam's, the rest hers. Its hours are fixed, so it is opened at 14:13 only. */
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
/* Nursed on the left two hours ago and on the right six hours ago: what the feed sheet's line reads. The app counts
   from when he came off the breast, so each feed ends at that hour. */
const nursed = (T) => WRAP(T, [
  { id: 'fl', type: 'feed', babyId: 'b1', method: 'breast', side: 'left', dur: 10 * M, time: T - 2 * H - 10 * M, authorId: 'local' },
  { id: 'fr', type: 'feed', babyId: 'b1', method: 'breast', side: 'right', dur: 12 * M, time: T - 6 * H - 12 * M, authorId: 'local' },
], { babies: [Object.assign(BABY(T), { feedType: 'breast' })] });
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
  const txt = (s) => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; };
  const nav = document.querySelector('.nav'), bar = nav ? Math.round(nav.getBoundingClientRect().top) : null, plus = box(document.querySelector('.qadd'));
  const tiles = all('.actions .action').map((b) => { const r = box(b), l = b.querySelector('.label'); return { name: ((l || {}).textContent || '').trim(), top: r[1], bottom: r[3], plusOnName: hit(box(l), plus), plusOnTile: hit(r, plus) }; });
  const g = q('.td-greet'), pic = q('.td-scene');
  const hoB = box(all('button').find((b) => b.textContent.trim().indexOf('Hand over') === 0 && !b.classList.contains('probe-only') && b.getClientRects().length));
  const broken = [...document.images].filter((i) => { const r = i.getBoundingClientRect(); return r.width > 8 && r.height > 8 && r.bottom > 0 && r.top < innerHeight && (!i.complete || !i.naturalWidth); }).length;
  let preg = ''; try { if (state.pregnancy && !state.babies.length) preg = viewerIsCarrier() ? 'carrier' : 'partner'; } catch (e) {}
  return { broken, today: !!document.querySelector('.home-answer'), bar: [...document.querySelectorAll('.nav-btn')].map((e) => e.innerText.trim()).join(' | '), barTop: bar, plus,
    gear: !!document.querySelector('.topbar [aria-label="settings"]'), preg, greet: g ? [...g.childNodes].filter((n) => !(n.classList && n.classList.contains('probe-only'))).map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim() : '', scene: pic ? pic.getAttribute('src').split('/').pop() : '',
    tiles, whole: bar == null ? null : tiles.filter((t) => t.bottom <= bar).length, night: document.documentElement.getAttribute('data-theme') || document.documentElement.className || '',
    ho: hoB ? { top: hoB[1], bottom: hoB[3], first: bar != null && hoB[1] >= 0 && hoB[3] <= bar && !hit(hoB, plus) } : null,
    line: txt('#sheet.show .td-why') || txt('#sheet.show #feedLastSide'), lit: [...new Set([...document.querySelectorAll('#sheet.show button.on, #sheet.show [aria-pressed="true"]')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, 6),
    head: ((document.querySelector('#scroll h1, #scroll h2') || {}).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80), sheet: ((document.querySelector('#sheet.show h2') || {}).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60) };
};
const says = (r) => [r.bar ? 'bar: ' + r.bar : 'no bar', r.gear ? 'gear' : '', r.preg ? 'drawn for the ' + (r.preg === 'carrier' ? 'one who is carrying' : 'partner') : '',
  r.tiles.length ? r.whole + ' of ' + r.tiles.length + ' quick-log tiles whole above the bar' + (r.tiles[0] ? ' (' + r.tiles.slice(0, 2).map((t) => t.name + ' ' + t.top + ' to ' + t.bottom).join(', ') + '; bar at ' + r.barTop + ')' : '') : '',
  r.tiles.some((t) => t.plusOnName) ? 'the + lies over the name of ' + r.tiles.filter((t) => t.plusOnName).map((t) => t.name).join(' and ') : '', r.scene ? 'painting ' + r.scene : '',
  r.tiles.length ? (r.ho ? 'Hand over ' + (r.ho.first ? 'whole on this screen' : 'not whole on this screen') + ' (' + r.ho.top + ' to ' + r.ho.bottom + ')' : 'no Hand over on the page') : '',
  r.reach ? 'scrolled ' + r.reach.need + ' px of ' + r.reach.high + ' to bring it clear of the bar and the round +' + (r.reach.moved < r.reach.need ? ' (the page went only ' + r.reach.moved + ')' : '') : '',
  r.tilesMoved != null ? 'the tiles moved ' + r.tilesMoved + ' px against the shot before' : '',
  r.line ? 'the line: ' + r.line + (r.lit.length ? ' (lit: ' + r.lit.join(', ') + ')' : '') : ''].filter(Boolean).join(' · ');
/* How far down a button is, in words for a label: the scroll that brings it whole above the bar and clear of the round +, against the screen's height. */
const far = (r) => {
  if (!r.need) return 'on the first screen';
  const f = r.need / r.high;
  if (f < 0.15) return 'just below the first screen';
  const q = Math.round(f * 4);
  return (['', 'a quarter of a screen', 'half a screen', 'three quarters of a screen', 'one screen', 'a screen and a quarter', 'a screen and a half', 'a screen and three quarters', 'two screens'][q] || (q / 4) + ' screens') + ' down';
};

/* A port nobody listens on, from a band the runner's own servers and tools/probe_pairs.js do not use. */
const freePort = async () => {
  for (let p = 39317; p < 39357; p++) {
    const free = await new Promise((res) => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, () => s.close(() => res(true))); });
    if (free) return p;
  }
  throw new Error('no free port between 39317 and 39356');
};
const answers = (url) => new Promise((res) => { const r = http.get(url, (x) => { x.resume(); res(x.statusCode === 200); }); r.on('error', () => res(false)); r.setTimeout(2000, () => { r.destroy(); res(false); }); });
/* A tree served by its own tools/serve.js, once it answers. */
const serveTree = async (dir) => {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(dir, 'tools', 'serve.js')], { env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
  for (let i = 0; i < 40; i++) { if (await answers('http://localhost:' + port + '/app/')) return { child, base: 'http://localhost:' + port }; await sleep(250); }
  try { child.kill('SIGKILL'); } catch (e) {}
  return { child: null, base: null, port };
};

/* An element by what it says, as a person finds it. */
const nav = (t) => `[...document.querySelectorAll('.nav-btn')].find((b)=>b.innerText.trim()===${JSON.stringify(t)})`;
const seg = (t) => `[...document.querySelectorAll('#scroll button')].find((b)=>b.textContent.trim()===${JSON.stringify(t)})`;
const door = (t) => `[...document.querySelectorAll('.td-doors button')].find((b)=>b.textContent.trim()===${JSON.stringify(t)})`;
const inSheet = (t) => `[...document.querySelectorAll('#sheet.show .set-item,#sheet.show button,#sheet.show [onclick]')].find((e)=>e.textContent.trim().indexOf(${JSON.stringify(t)})===0)`;
const HO = `[...document.querySelectorAll('#scroll button')].find((b)=>b.textContent.trim().indexOf('Hand over')===0&&b.getClientRects().length)`;
/* One old button: what she taps on today's Home and what opens, what she taps on the new one and what opens. */
const bar = (id, title, what, live, now) => ({ id, title, what, T: clock(14, 13), state: famDay, sam: true, rows: [{ live, now }] });
const DAY = { T: clock(14, 13), state: famDay, sam: true };
const DOWN = "document.getElementById('scroll').scrollTop=640";
/* Where Hand over went, on one phone: by day and at 3am. On each side the button is outlined where it stands once she
   has scrolled just far enough to have it whole above the bar and clear of the round +, and the label says how far
   that is. */
const handOver = (id, w, h) => {
  const live = [{ label: LIVE_NAME + ': Hand over', mark: HO, reach: true }];
  const now = [{ label: NEW_NAME + ': as she opens it' }, { label: NEW_NAME + ': Hand over', mark: HO, reach: true }];
  return { id, w, h, title: 'Where Hand over went, on a ' + w + ' x ' + h + ' phone',
    what: "On today's Home the Hand over button stands in Today's rhythm, above the quick logs. On the new Home Today's rhythm stands under the quick logs, and Hand over with it.",
    rows: [{ name: 'By day, 14:13', T: clock(14, 13), state: famDay, sam: true, live, now }, { name: 'At 3am, in night mode', T: clock(3, 12), state: fam, night: true, live, now }] };
};
/* An idea, not built: a small Hand over on the greeting line. Drawn onto the page for the shot and taken off again.
   At the right of the greeting; under the greeting when the painting has the right. It is 26 px high, centred on a
   19 px line: 3.5 px over the line, inside the 4 px the page has above its first line, so nothing of it is cut off.
   Its margins are negative by more than that, so the line keeps its height: the shot's numbers say whether the tiles
   moved. */
const PILL_CSS = '.probe-pill{flex:none;display:inline-flex;align-items:center;gap:6px;margin:-4px 0;padding:0 12px;height:26px;border:1.5px solid var(--line);border-radius:var(--r-pill);background:var(--surface);color:var(--ink);font-family:var(--font-body);font-size:var(--fs-body);font-weight:800;line-height:1;white-space:nowrap}'
  + '.probe-pill svg{width:15px;height:15px;flex:none;color:var(--ink-soft)}.probe-pill.under{display:flex;width:max-content;margin:10px 0 0}';
const PILL_JS = "(function(){var top=document.querySelector('#scroll .home-answer .td-top');if(!top)return;var g=top.querySelector('.td-greet'),b=document.createElement('button');b.type='button';b.className='probe-pill probe-only';"
  + "b.innerHTML=(typeof I!=='undefined'&&I.upload?I.upload:'')+'<span>Hand over</span>';if(top.querySelector('.td-scene')&&g){b.className+=' under';g.appendChild(b);}else top.appendChild(b);})()";
const IDEA = [{ label: NEW_NAME + ', as built' }, { label: NEW_NAME + ', with Hand over on the greeting line (an idea, not built)', css: PILL_CSS, js: PILL_JS, still: true }];
const IDEA_UNDER = [IDEA[0], Object.assign({}, IDEA[1], { label: NEW_NAME + ', with Hand over under the greeting (an idea, not built)' })];
const FEED = [{ pre: 'openFeed()', label: NEW_NAME + ': the feed sheet as built' },
  { fresh: true, pre: "cubbyApplyConfig({rollout:{logRemembers:'all'}},true);openFeed()", label: NEW_NAME + ': with logging that remembers switched on (off in the build)' }];
const CASES = [
  Object.assign({ id: '1-day', title: 'A day, as she opens it', what: '14:13 on a 390 x 844 phone. Sam logged a bottle, a nappy and the vitamin drops while she was away.' }, DAY),
  { id: '1b-morning-evening', title: 'A morning and an evening, with the small painting', what: '07:40 and 20:10 on a 390 x 844 phone. At the day\'s two turns the new Home shows a small painting beside the greeting: a window in the morning, the moon in the evening.',
    state: fam, rows: [{ name: 'A morning, 07:40', T: clock(7, 40), painting: true }, { name: 'An evening, 20:10', T: clock(20, 10), painting: true }] },
  Object.assign({ id: '2-night-mode', title: 'The same day in night mode', what: '14:13 on a 390 x 844 phone, Night chosen in Settings.', night: true }, DAY),
  { id: '2b-three-am', title: 'Three in the morning, in night mode', what: '03:12 on a 390 x 844 phone, Night chosen in Settings.', T: clock(3, 12), state: fam, night: true },
  { id: '3-caregiver', title: 'The same day on Sam\'s phone', what: '14:13 on a 390 x 844 phone. Sam is a caregiver in the circle: he logs, and changes only what he logged himself. Cubby has no member who can only look.', T: clock(14, 13), state: famSam, caregiver: true },
  { id: '3b-partner', title: 'A pregnancy shared with Sam, on his phone', what: '14:13 on a 390 x 844 phone. Maya is 30 weeks along and has shared her pregnancy with Sam. This is his phone: the pregnancy is hers, not his. A home the new Home leaves as it is.', T: clock(14, 13), state: shared, partner: true,
    rows: [{ name: 'As he opens it' }, { name: 'Further down the same page', live: [{ pre: DOWN, label: LIVE_NAME }], now: [{ pre: DOWN, label: NEW_NAME }] }] },
  { id: '4-same-homes', title: 'Expecting, trying, and the quiet home after a loss', what: '14:13 on a 390 x 844 phone. Three homes the new Home leaves as they are.', T: clock(14, 13),
    rows: [{ name: 'Expecting, 24 weeks', state: expecting }, { name: 'Trying', state: trying }, { name: 'The quiet home, the day after a loss', state: loss }] },
  Object.assign({ id: '5-ipad', title: 'A day on an iPad', what: '14:13 on an 820 x 1180 iPad, held upright.', w: 820, h: 1180 }, DAY),
  bar('6-bar-log', 'Where Log went', 'Log was the second button of the bar. It is now All days, at the foot of Today.',
    [{ label: LIVE_NAME + ': Log, on the bar', mark: nav('Log'), tap: true }, { label: LIVE_NAME + ': the Log page' }],
    [{ label: NEW_NAME + ': All days, at the foot of Today', mark: door('All days'), tap: true }, { label: NEW_NAME + ': all days, with the way back to Today' }]),
  bar('6-bar-rituals', 'Where Rituals went', 'Rituals was a tab inside Log. It is now a door of its own at the foot of Today.',
    [{ pre: nav('Log') + '.click()', label: LIVE_NAME + ': Log, then Rituals', mark: seg('Rituals'), tap: true }, { label: LIVE_NAME + ': Rituals' }],
    [{ label: NEW_NAME + ': Rituals, at the foot of Today', mark: door('Rituals'), tap: true }, { label: NEW_NAME + ': Rituals' }]),
  bar('6-bar-stats', 'Where Stats went', 'Stats was a tab inside Log. It is now a door of its own at the foot of Today.',
    [{ pre: nav('Log') + '.click()', label: LIVE_NAME + ': Log, then Stats', mark: seg('Stats'), tap: true }, { label: LIVE_NAME + ': Stats' }],
    [{ label: NEW_NAME + ': Stats, at the foot of Today', mark: door('Stats'), tap: true }, { label: NEW_NAME + ': Stats' }]),
  bar('6-bar-album', 'Where Album went', 'Album was the third button of the bar. It is now Moments, the second.',
    [{ label: LIVE_NAME + ': Album, on the bar', mark: nav('Album'), tap: true }, { label: LIVE_NAME + ': the Album' }],
    [{ label: NEW_NAME + ': Moments, on the bar', mark: nav('Moments'), tap: true }, { label: NEW_NAME + ': Moments' }]),
  bar('6-bar-settings', 'Where Settings went', 'Settings was the gear at the top right. On Today it now opens from Bo\'s picture, at the top left. The gear stays where it was on the pregnancy, trying and after-a-loss pages.',
    [{ label: LIVE_NAME + ': the gear, top right', mark: `document.querySelector('.topbar [aria-label="settings"]')`, tap: true }, { label: LIVE_NAME + ': Settings' }],
    [{ label: NEW_NAME + ': Bo\'s picture, top left', mark: `document.querySelector('.baby-pill')`, tap: true }, { label: NEW_NAME + ': what his picture opens, Settings in it', mark: inSheet('Settings'), tap: true }, { label: NEW_NAME + ': Settings' }]),
  handOver('8-hand-over-390', 390, 844),
  handOver('8-hand-over-375', 375, 667),
  { id: '9-hand-over-idea', title: 'An idea, not built: Hand over on the greeting line', what: '390 x 844 phone. A picture of an idea, drawn onto the new Home for this sheet only: a small Hand over at the right of the greeting line, and under the greeting when the painting is there. Everything below it stands where it stands now.',
    rows: [{ name: 'By day, 14:13', T: clock(14, 13), state: famDay, sam: true, only: 'new', variants: IDEA }, { name: 'A morning, beside the painting', T: clock(7, 40), state: fam, only: 'new', variants: IDEA_UNDER },
      { name: 'At 3am, in night mode', T: clock(3, 12), state: fam, night: true, only: 'new', variants: IDEA }] },
  { id: '10-feed-sheet-line', title: 'The one line under the side buttons of the feed sheet', what: '14:13 on a 390 x 844 phone. Bo was nursed on the left two hours ago and on the right six hours ago. As built, and with logging that remembers switched on: that switch is off in the build.',
    T: clock(14, 13), state: nursed, rows: [{ name: 'By day', only: 'new', now: FEED }, { name: 'In night mode', night: true, only: 'new', now: FEED }] },
].filter((c) => !ONLY || ONLY.includes(c.id));

(async () => {
  const out = { day: 'Wed 16 Dec 2026', live: LIVE_SHA, cases: [], errors: [] };
  let server = null, mine = null, LIVE = null, NEW = GIVEN, tmp = null;
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-live-'));
    execSync('git archive ' + LIVE_SHA + ' | tar -x -C "' + tmp + '"', { cwd: ROOT, shell: '/bin/bash', stdio: ['ignore', 'ignore', 'pipe'] });
    const s = await serveTree(tmp);
    server = s.child; LIVE = s.base;
    if (!LIVE) out.errors.push('the live tree never answered on port ' + s.port);
    else out.liveCache = (fs.readFileSync(path.join(tmp, 'app', 'sw.js'), 'utf8').match(/CACHE = '([^']+)'/) || [])[1];
  } catch (e) { out.errors.push('the live tree: ' + String(e && e.message).slice(0, 300)); }
  if (!NEW) { const s = await serveTree(ROOT); mine = s.child; NEW = s.base; if (!NEW) out.errors.push('this tree never answered on port ' + s.port); }

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  /* A page on one of the two trees: c is the case with its row laid over it (the hour, the family, night, whose phone). */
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
    await sleep(900);   // the quick-log tiles rise into place for 0.72 s after a render: read before that, a tile is a fraction of a pixel short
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
      const row = { name: r.name || '', shots: [], note: '' }, one = Object.assign({}, c, r), state = r.state || c.state, where = c.id + ' ' + (r.name || '');
      for (const [side, base, name] of [['live', LIVE, LIVE_NAME], ['new', NEW, NEW_NAME]]) {
        if (!base || (r.only && r.only !== side)) continue;
        let page;
        try {
          page = await open(base, one, state);
          const shoot = async (label, more) => {
            await page.evaluate(() => Promise.race([Promise.all([...document.images].map((i) => i.complete ? 1 : new Promise((r) => { i.addEventListener('load', r); i.addEventListener('error', r); }))), new Promise((r) => setTimeout(r, 4000))]).then(() => 1)).catch(() => 0);
            const x = Object.assign(await page.evaluate(READ), more || {}), file = c.id + '-' + (++k) + '-' + side + '.png';
            if (x.broken) out.errors.push(where + ' ' + side + ' "' + label + '": ' + x.broken + ' picture(s) on the screen did not load');
            await page.screenshot({ path: path.join(OUT, file) });
            row.shots.push(Object.assign({ side, label, file, says: says(x) }, x));
            return x;
          };
          const steps = r[side === 'live' ? 'live' : 'now'];
          if (steps) {
            for (const s of steps) {
              if (s.fresh) { await page.close(); page = await open(base, one, state); }
              if (s.pre) { await page.evaluate((j) => { (0, eval)(j); }, s.pre); await sleep(700); }
              let reach = null;
              if (s.mark) {
                reach = await page.evaluate((j, how) => {
                  const el = (0, eval)(j); if (!el) return null;
                  const sc = document.getElementById('scroll'), bars = document.querySelector('.nav'), bar = bars ? bars.getBoundingClientRect().top : innerHeight, b = el.getBoundingClientRect();
                  const plus = document.querySelector('.qadd'), pr = plus && plus.getClientRects().length ? plus.getBoundingClientRect() : null;
                  const floor = pr && b.right > pr.left && b.left < pr.right ? Math.min(bar, pr.top) : bar;
                  let need = 0;
                  if (how === 'reach') { need = b.bottom <= floor ? 0 : Math.ceil(b.bottom + 12 - floor); if (need && sc) { sc.style.scrollBehavior = 'auto'; sc.scrollTop = sc.scrollTop + need; } }
                  else if (!el.closest('.nav') && !el.closest('.topbar')) el.scrollIntoView({ block: 'center' });
                  el.style.outline = '3px solid #D2654E'; el.style.outlineOffset = '3px'; window.__marked = el;
                  return { need, high: innerHeight, top: Math.round(b.top), bottom: Math.round(b.bottom), bar: Math.round(bar), floor: Math.round(floor), moved: sc ? Math.round(sc.scrollTop) : 0 };
                }, s.mark, s.reach ? 'reach' : 'centre');
                await sleep(350);
              }
              const found = !s.mark || !!reach;
              await shoot(s.label + (!found ? ' (not found on the page)' : s.reach ? ', ' + far(reach) : ''), s.reach && reach ? { reach } : null);
              if (s.reach && reach && reach.moved < reach.need) out.errors.push(where + ' ' + side + ' "' + s.label + '": the page scrolled ' + reach.moved + ' of the ' + reach.need + ' px asked for');
              if (s.mark && found) { await page.evaluate((tap) => { const el = window.__marked; el.style.outline = ''; el.style.outlineOffset = ''; if (tap) el.click(); }, !!s.tap); await sleep(800); }
            }
          } else if (r.variants) {
            let before = null;
            for (const v of r.variants) {
              const tag = v.css ? await page.addStyleTag({ content: v.css }) : null;
              if (v.js) await page.evaluate((j) => { (0, eval)(j); }, v.js);
              if (tag || v.js) await sleep(400);
              const drawn = v.js ? await page.evaluate(() => document.querySelectorAll('.probe-only').length) : 1;
              if (!drawn) out.errors.push(where + ' "' + v.label + '": nothing was drawn onto the page');
              const x = await shoot(v.label, null), shot = row.shots[row.shots.length - 1];
              /* A variant said to leave everything below it where it was: the tiles against the shot before it. */
              if (v.still && before) {
                const moved = Math.max(0, ...x.tiles.map((t, i) => Math.abs(t.top - ((before.tiles[i] || {}).top || 0))));
                shot.tilesMoved = moved; shot.says = says(Object.assign({}, x, { tilesMoved: moved }));
                if (moved || x.tiles.length !== before.tiles.length) out.errors.push(where + ' "' + v.label + '": the quick-log tiles moved by ' + moved + ' px');
              }
              before = x;
              if (tag) await tag.evaluate((n) => n.remove());
              await page.evaluate(() => document.querySelectorAll('.probe-only').forEach((n) => n.remove()));
              await sleep(150);
            }
          } else await shoot(name);
        } catch (e) { out.errors.push(where + ' ' + side + ': ' + String(e && e.message).slice(0, 300)); }
        if (page) { try { await page.close(); } catch (e) {} }
      }
      if (row.shots.length === 2 && row.shots[0].side === 'live' && row.shots[1].side === 'new') { row.differ = await differ(row.shots[0].file, row.shots[1].file); row.note = differs(row.differ); }
      if (r.painting && !row.shots.some((s) => s.side === 'new' && s.scene)) out.errors.push(where + ': the new Home drew no painting');
      entry.rows.push(row);
    }
    /* The sheet: each row's shots side by side under their labels, at the phone's own size. Pictures and plain words only:
       every number is in live.json and in this run's own lines. */
    try {
      const w = c.w || 390, h = c.h || 844, most = Math.max(1, ...entry.rows.map((r) => r.shots.length)), page = await browser.newPage();
      await page.setViewport({ width: most * w + (most - 1) * 28 + 64, height: 600, deviceScaleFactor: 2 });
      const fig = (s) => '<figure><figcaption>' + esc(s.label) + '</figcaption><img width="' + w + '" height="' + h + '" src="data:image/png;base64,' + fs.readFileSync(path.join(OUT, s.file)).toString('base64') + '"></figure>';
      await page.setContent('<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:28px 32px 32px;background:#f6f1e9;color:#2b2622;font:15px/1.4 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif}'
        + 'h1{font-size:20px;margin:0 0 4px}.what{margin:0 0 18px;color:#6b625a;max-width:' + Math.max(w, 720) + 'px}h2{font-size:16px;margin:26px 0 10px}.row{display:flex;gap:28px;align-items:flex-start}figure{margin:0;width:' + w + 'px}'
        + 'figcaption{font-weight:600;margin:0 0 8px;min-height:42px;display:flex;align-items:flex-end}img{display:block;border-radius:18px;box-shadow:0 0 0 1px rgba(43,38,34,.14)}.foot{margin:26px 0 0;font-size:12.5px;color:#6b625a}</style>'
        + '<h1>' + esc(c.title) + '</h1><p class="what">' + esc(c.what) + '</p>'
        + entry.rows.map((r) => (r.name ? '<h2>' + esc(r.name) + '</h2>' : '') + '<div class="row">' + r.shots.map(fig).join('') + '</div>').join('')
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
  for (const child of [server, mine]) if (child) { try { child.kill('SIGKILL'); } catch (e) {} }
  if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} }
  fs.writeFileSync(path.join(OUT, 'live.json'), JSON.stringify(out, null, 1));
  const shots = out.cases.reduce((a, e) => a + e.rows.reduce((b, r) => b + r.shots.length, 0), 0);
  console.log('\n' + out.cases.length + ' sheets, ' + shots + ' shots, ' + out.errors.length + ' errors' + (out.errors.length ? '\n  ' + out.errors.slice(0, 24).join('\n  ') : ''));
  console.log('PROBE-LIVE: written to ' + OUT);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
