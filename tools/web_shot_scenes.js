/* The real app screens the website shows, described once.
 *
 * tools/web_shots.js photographs every scene in this file into shots/app/<name>.webp; one command,
 * so the pictures can follow the design instead of going stale. tools/web_shots_check.js holds the
 * pages to the files these scenes write.
 *
 * The rules a scene lives by:
 *   - the family is invented. Bo, Maya and Sam do not exist, and no real photo or health record is
 *     ever used;
 *   - the DAY is pinned, not just the hour, so every date in every picture is the same on every run;
 *   - `must` names the words a reader has to be able to SEE (in the frame and not under the app's own
 *     tab bar or buttons); `mustNot` names what would make it the wrong screen;
 *   - nothing is drawn or edited. A scene seeds state and taps through the app's own functions;
 *   - `pending: true` means no page shows it yet. It is taken only when named with --only, so a
 *     plain run never writes a picture nothing uses.
 *
 * Seeding and signing in are shared with the install-sheet shots (tools/manifest_shot_scenes.js).
 */
const S = require('./manifest_shot_scenes.js');

/* Europe/London in both Node (tools/web_shots.js sets TZ) and the browser. Wednesday 18 November
   2026 at 09:41: mid-month, so no month-boundary card appears, and no clock change nearby. */
const TZ = 'Europe/London';
const LOCALE = 'en-GB';
const PIN = Date.UTC(2026, 10, 18, 9, 41, 0);     // London is on UTC in November
const DAY = 86400000;
const H = 3600000;
const MIN = 60000;

/* A phone screen that fits the marketing pages' own phone frame (276 x 560 CSS px) under its drawn
   status bar without any reflow: 390 x 730 scales to 276 x 517. Two device pixels per CSS pixel. */
const VIEWPORT = { width: 390, height: 730, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

/* Words that mean something is sitting on the screen that a shop window must not show. */
const ALWAYS_BANNED = [
  'Got it',                        // coach mark
  'Start free',                    // Pro or sign-up pitch
  'These strips show your week',   // first-run tip bar
  'Install Cubby',                 // install banner
  'Where are you on the journey',  // the stage chooser: nothing was seeded
];

const SEEN = { home: 1, log: 1, growth: 1, album: 1, health: 1, welcome: 1, heat: 1, care: 1 };
const SETTINGS = { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'uk', seen: SEEN };

const at = (hhmm, daysBack) => {                  // wall-clock time on the pinned day (or earlier)
  return Date.UTC(2026, 10, 18 - (daysBack || 0), Math.floor(hhmm / 100), hhmm % 100, 0);
};

const emptyLists = () => ({ timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, illnesses: [], notes: [] });

const BO = (extra) => Object.assign(
  { id: 'b1', name: 'Bo', birth: PIN - 70 * DAY, sex: 'M', country: 'uk', routines: [], allergies: [] },
  extra || {});

const ev = (id, type, time, authorId, extra) => Object.assign({ id, type, babyId: 'b1', time, authorId }, extra || {});

/* One whole ordinary day, split between the two of them, so no day in a frame ever reads like a day
   something went wrong (tools/manifest_shots_check.js block 9 holds the same shape). */
function wholeDay(daysBack, tag) {
  const me = 'local', sam = 'uidPapa';
  const feed = (n, t, who, extra) => ev(tag + 'f' + n, 'feed', at(t, daysBack), who, extra);
  const nap = (n, from, to, who) => ev(tag + 's' + n, 'sleep', at(from, daysBack), who, { end: at(to, daysBack) });
  const nappy = (n, t, who, kind) => ev(tag + 'd' + n, 'diaper', at(t, daysBack), who, { kind });
  return [
    feed(1, 15, sam, { method: 'bottle', amount: 100, unit: 'ml' }),
    nappy(1, 20, sam, 'wet'), nap(1, 40, 315, sam),
    feed(2, 330, me, { method: 'breast', side: 'left', dur: 18 * MIN }),
    nappy(2, 345, me, 'wet'), nap(2, 410, 640, me),
    feed(3, 700, me, { method: 'breast', side: 'right', dur: 16 * MIN }),
    nappy(3, 720, me, 'dirty'), nap(3, 800, 945, me),
    feed(4, 1000, me, { method: 'bottle', amount: 120, unit: 'ml' }),
    nappy(4, 1015, me, 'wet'), nap(4, 1100, 1230, me),
    feed(5, 1300, me, { method: 'breast', side: 'left', dur: 17 * MIN }),
    nappy(5, 1315, me, 'wet'), nap(5, 1400, 1540, me),
    feed(6, 1600, sam, { method: 'bottle', amount: 110, unit: 'ml' }),
    nappy(6, 1610, sam, 'dirty'), nap(6, 1700, 1830, sam),
    feed(7, 1900, sam, { method: 'bottle', amount: 110, unit: 'ml' }),
    nappy(7, 1915, sam, 'wet'), nap(7, 2030, 2200, me),
    feed(8, 2210, me, { method: 'breast', side: 'right', dur: 15 * MIN }),
  ];
}

/* This morning, logged by both of them. */
const THIS_MORNING = [
  ev('t1', 'sleep', at(2250, 1), 'uidPapa', { end: at(240) }),
  ev('t2', 'diaper', at(245), 'uidPapa', { kind: 'wet' }),
  ev('t3', 'feed', at(255), 'uidPapa', { method: 'bottle', amount: 120, unit: 'ml' }),
  ev('t4', 'sleep', at(330), 'uidPapa', { end: at(610) }),
  ev('t5', 'diaper', at(710), 'local', { kind: 'dirty' }),
  ev('t6', 'feed', at(745), 'local', { method: 'breast', side: 'left', dur: 16 * MIN }),
  ev('t7', 'sleep', at(820), 'local', { end: at(905) }),
  ev('t8', 'diaper', at(915), 'local', { kind: 'wet' }),
];

/* A fortnight of days, so the week strips and the trends have a real fortnight behind them. */
const FORTNIGHT = [].concat(...Array.from({ length: 13 }, (_, i) => wholeDay(i + 2, 'p' + i)));

const family = (extra) => Object.assign({
  babies: [BO()], activeBabyId: 'b1',
  events: THIS_MORNING.concat(wholeDay(1, 'y'), FORTNIGHT),
  settings: SETTINGS, pregnancy: null,
}, emptyLists(), extra || {});

/* Pictures a scene's family has saved are the app's own painted art, put through the real photo path.
   No real child and no real photo. */
const ART = {
  phNB: '/app/journey-art/055_baby_i_am_here.webp',
  ph01: '/app/journey-art/090_baby_one_month_old.webp',
  ph02: '/app/journey-art/091_baby_two_months_old.webp',
};
const photo = (n, photoId, slot, caption, daysAgo, authorId) => ({ id: 'pm' + n, babyId: 'b1', photoId, slot, clean: true, caption, createdAt: PIN - daysAgo * DAY, authorId });

/* ---------------- small drivers, shared by scenes ---------------- */

/* The bytes. PhotoStore.map is the one door every picture reaches the page through; in the signed-in
   build they arrive on a database snapshot, so a seeded state alone leaves the frames empty. */
async function loadArt(page) {
  await page.evaluate((art) => { Object.assign(PhotoStore.map, art); }, ART);
}
async function decodeImages(page) {
  await page.evaluate(() => Promise.all([...document.images].map((i) => (i.decode ? i.decode().catch(() => {}) : null))));
}

/* Cubby scrolls inside #scroll, never on the document. Put the top of `sel` just under the header. */
async function scrollTop(page, sel, gap) {
  const ok = await page.evaluate((s, g) => {
    const sc = document.getElementById('scroll');
    const el = typeof s === 'string' ? document.querySelector(s) : null;
    if (!sc || !el) return false;
    sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - g;
    return true;
  }, sel, gap === undefined ? 8 : gap);
  if (!ok) throw new Error('nothing to scroll to: ' + sel);
}
async function scrollZero(page) {
  await page.evaluate(() => { const sc = document.getElementById('scroll'); if (sc) sc.scrollTop = 0; });
}

/* ---------------- the scenes ---------------- */

const SCENES = [];
/* The teaching cards ("Vaccine schedule ... Show me") are for a family's first days. Every scene is a
   family that has already answered them, so each one is dismissed the way a parent does it: by tapping
   its own "Not now". Marking them seen is not enough, the app picks its card once per session. (The
   shared stage() calls CubbyTeach.dismissAll(), which does not exist and dismisses nothing.) */
async function alreadyTaught(page, sleep) {
  for (let i = 0; i < 6; i++) {
    const tapped = await page.evaluate(() => {
      const b = document.querySelector('.coach .cm-x');
      if (b) b.click();
      return !!b;
    });
    if (!tapped) { await sleep(250); return; }
    await sleep(350);
  }
  throw new Error('a teaching card keeps coming back');
}
const scene = (s) => {
  const drive = s.go;
  SCENES.push(Object.assign({}, s, { go: async (page, sleep) => { await alreadyTaught(page, sleep); await drive(page, sleep); } }));
};

/* ---- baby: home and log ---- */

const HOME_SEED = family({ timers: { b1: {} } });

scene({
  name: 'home',
  why: 'Home: the three answers and one-tap logging',
  seed: HOME_SEED,
  must: ['Last feed', 'Last sleep', 'Last nappy', 'Quick log', 'Activity'],
  go: async (page, sleep) => {
    await page.evaluate(() => { go('home'); });
    await sleep(700);
    /* The line about wake windows is closed with its own ×, as a parent can, so every quick log
       button is in the picture. */
    await page.evaluate(() => { const x = document.querySelector('.ww-line .ww-x'); if (x) x.click(); });
    await sleep(500);
    await scrollZero(page);
    await sleep(400);
  },
});

scene({
  name: 'timeline-two-carers',
  why: 'Log: one timeline, every entry says who logged it',
  seed: family(),
  must: ['logged by Mama Bear (you)', 'logged by Papa Bear'],
  go: async (page, sleep) => {
    await page.evaluate(() => { go('log'); });
    await sleep(700);
    await scrollTop(page, '.day-group');
    await sleep(500);
  },
});

/* While you were away. awayRecap() draws this card only when this member's own "last opened" stamp
   exists and someone else logged since. Maya stopped at 22:30 last night; Sam took the whole night. */
const NIGHT = [
  ['ns1', 'sleep', at(2250, 1), { end: at(105) }],
  ['nd1', 'diaper', at(105), { kind: 'wet' }],
  ['nf1', 'feed', at(115), { method: 'bottle', amount: 120, unit: 'ml' }],
  ['ns2', 'sleep', at(140), { end: at(400) }],
  ['nd2', 'diaper', at(405), { kind: 'dirty' }],
  ['nf2', 'feed', at(415), { method: 'bottle', amount: 110, unit: 'ml' }],
  ['ns3', 'sleep', at(440), { end: at(630) }],
  ['nd3', 'diaper', at(635), { kind: 'wet' }],
  ['nf3', 'feed', at(645), { method: 'bottle', amount: 120, unit: 'ml' }],
  ['ns4', 'sleep', at(720), { end: at(850) }],
  ['nd4', 'diaper', at(900), { kind: 'wet' }],
].map(([id, type, time, extra]) => ev(id, type, time, 'uidPapa', extra));
const AWAY_ANCHOR = at(2230, 1);

scene({
  name: 'while-you-were-away',
  why: 'Home: what happened while you were away',
  seed: family({ events: NIGHT.concat(wholeDay(1, 'y').filter((e) => e.time < AWAY_ANCHOR), FORTNIGHT),
    photos: [photo(2, 'ph02', 2, '2 months', 7, 'uidPapa')] }),
  mustNot: ['Today, from your circle', 'activity logged', 'Saved photos appear here', 'Show me'],
  must: ['While you were away', '3 feeds', '4 nappy changes', 'logged by Papa Bear', 'tap for the full day'],
  go: async (page, sleep) => {
    await loadArt(page);
    await page.evaluate((anchor) => {
      go('home');
      localStorage.setItem('cubby-last-open:' + quickUid(), String(anchor));
      initAwayAnchor();
      if (awaySince() !== anchor) throw new Error('away anchor did not take: ' + awaySince());
      render();
    }, AWAY_ANCHOR);
    await sleep(800);
    /* Centre the card in the band the fixed header, tab bar and round + button leave clear. */
    await page.evaluate(() => {
      const sc = document.getElementById('scroll'), card = document.querySelector('.away-card');
      if (!sc || !card) throw new Error('no .away-card');
      const r = (s) => { const el = document.querySelector(s); return el ? el.getBoundingClientRect() : null; };
      const bar = r('.topbar'), nav = r('.nav'), fab = r('button.qadd');
      const top = bar ? bar.bottom : 0, bottom = Math.min(nav ? nav.top : innerHeight, fab ? fab.top : innerHeight);
      const c = card.getBoundingClientRect();
      sc.scrollTop += (c.top + c.height / 2) - (top + bottom) / 2;
    });
    await sleep(600);
  },
  clear: ['.away-card'],
});

/* ---- the log at other hours ---- */
/* A scene may set its own clock with `pin` (same day, another hour). Its seed is written against it. */

/* 3:17 in the morning, Night appearance. The partner fed at 1:04 (left side, 14 minutes) after a wet
   nappy at 12:48: the night the night-feed article describes. */
scene({
  name: 'night-log',
  why: 'Log at 3:17 AM in Night appearance',
  pin: at(317),
  seed: family({ events: [
    ev('n1', 'diaper', at(48), 'uidPapa', { kind: 'wet' }),
    ev('n2', 'feed', at(104), 'uidPapa', { method: 'breast', side: 'left', dur: 14 * MIN }),
    ev('n3', 'sleep', at(125), 'uidPapa', { end: at(305) }),
    ev('n4', 'sleep', at(2215, 1), 'local', { end: at(30) }),
    ev('n5', 'feed', at(2130, 1), 'local', { method: 'breast', side: 'right', dur: 18 * MIN }),
    ev('n6', 'diaper', at(2120, 1), 'local', { kind: 'dirty' }),
  ].concat(wholeDay(1, 'y').filter((e) => e.time < at(2000, 1)), FORTNIGHT) }),
  must: ['Nursed · left', '1:04 AM', 'logged by Papa Bear', 'Nappy · wet', '12:48 AM'],
  go: async (page, sleep) => {
    await page.evaluate(() => { go('log'); if (themeResolved() !== 'night') toggleTheme(); });
    await sleep(900);
    const theme = await page.evaluate(() => themeResolved());
    if (theme !== 'night') throw new Error('Night appearance did not take: ' + theme);
    await scrollTop(page, '.day-group');
    await sleep(500);
  },
});

/* Early evening, the end of a nanny's day: the morning logged by a parent, the afternoon by Rosa. */
scene({
  name: 'nanny-day',
  why: 'Log at the end of a nanny\'s day',
  pin: at(1831),
  seed: family({ events: [
    ev('h1', 'diaper', at(1745), 'uidNanny', { kind: 'dirty' }),
    ev('h2', 'sleep', at(1615), 'uidNanny', { end: at(1700) }),
    ev('h3', 'feed', at(1530), 'uidNanny', { method: 'bottle', amount: 150, unit: 'ml' }),
    ev('h4', 'diaper', at(1310), 'uidNanny', { kind: 'wet' }),
    ev('h5', 'sleep', at(1145), 'uidNanny', { end: at(1250) }),
    ev('h6', 'feed', at(1100), 'uidNanny', { method: 'bottle', amount: 130, unit: 'ml' }),
    ev('h7', 'feed', at(715), 'local', { method: 'breast', side: 'left', dur: 16 * MIN }),
    ev('h8', 'diaper', at(700), 'local', { kind: 'wet' }),
  ].concat(wholeDay(1, 'y'), FORTNIGHT) }),
  must: ['logged by Nanny', 'Bottle', '150 ml', 'Nappy · dirty', '3:30 PM'],
  go: async (page, sleep) => {
    await page.evaluate(() => {
      window.LL.members.uidNanny = 'caregiver';
      window.LL.memberInfo.uidNanny = { name: 'Rosa', relationship: 'Nanny', role: 'caregiver' };
      go('log');
    });
    await sleep(900);
    await scrollTop(page, '.day-group');
    await sleep(500);
  },
});

/* ---- rituals ---- */
const dayKey = (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); };
const ticks = (...daysAgo) => { const o = {}; daysAgo.forEach((d) => { o[dayKey(PIN - d * DAY)] = 'rt-ev-' + d; }); return o; };
const RITUALS = [
  { id: 'rt1', title: 'Morning feed', time: '07:00', assignee: null, evType: 'feed', activity: null, medName: null, done: ticks(0, 1, 2, 3, 4, 5, 6) },
  { id: 'rt2', title: 'Tummy time', time: '10:00', assignee: null, evType: 'activity', activity: 'Tummy time', medName: null, done: ticks(1, 2, 3, 5, 6) },
  { id: 'rt3', title: 'Midday nap', time: '12:30', assignee: null, evType: 'sleep', activity: null, medName: null, done: ticks(1, 2, 3, 4, 6) },
  { id: 'rt4', title: 'Bath', time: '18:30', assignee: 'uidPapa', evType: 'activity', activity: 'Bath', medName: null, done: ticks(1, 2, 3, 4, 5, 6) },
  { id: 'rt5', title: 'Bedtime feed', time: '19:30', assignee: null, evType: 'feed', activity: null, medName: null, done: ticks(1, 2, 3, 4, 5, 6) },
];

scene({
  name: 'rituals',
  why: 'Log, Rituals tab',
  seed: family({ babies: [BO({ routines: RITUALS, routinesSeeded: true })] }),
  must: ["Today's rituals", 'Morning feed', 'Tummy time', 'Midday nap', 'Bath', 'Papa Bear', 'Your rhythm this week'],
  mustNot: ['No rituals yet', 'logged by'],
  go: async (page, sleep) => {
    await page.evaluate(() => { go('log'); setLogTab('rituals'); });
    await sleep(900);
    await scrollZero(page);
    await sleep(400);
  },
});

/* ---- health: vaccines ---- */
/* 75 days old: the 8-week visit is behind them and the 12-week one is nine days off, five clear
   days from the app's two-week status boundary, so the words on screen do not depend on the hour. */
scene({
  name: 'vaccines-uk',
  /* Off the pages since 28 Nov 2026: the Health redesign (vaccines as visits) replaces this screen. Write
     its scene against the live app, take it, and put it back on /features/. */
  pending: true,
  why: 'Health, Vaccines tab on the United Kingdom schedule',
  seed: family({ babies: [BO({ birth: PIN - 75 * DAY })] }),
  must: ['United Kingdom (NHS) schedule', '8 weeks', '6-in-1 (1st dose)', '12 weeks', '6-in-1 (2nd dose)', 'Due soon', 'given '],
  mustNot: ['Has Bo had vaccinations', 'at ~', 'United States (CDC)', 'Catch up', 'To confirm'],
  go: async (page, sleep) => {
    await page.evaluate(() => { go('health'); setHealthTab('vaccines'); });
    await sleep(600);
    /* Record the 8-week visit from the plan the app itself built, never from a list typed here. */
    await page.evaluate(() => {
      vaccinePlan().forEach((v) => { if (v.group === '8 weeks') { v.given = true; v.givenAt = vxDueDate(v); v.estimated = false; v.missed = false; } });
      persist(); render();
    });
    await sleep(600);
    /* Scroll just far enough that the next dose and its "Due soon" clear the tab bar. */
    await page.evaluate(() => {
      const sc = document.getElementById('scroll');
      const w = document.createTreeWalker(sc, NodeFilter.SHOW_TEXT);
      let name = null;
      for (let n = w.nextNode(); n; n = w.nextNode()) { if (n.nodeValue.indexOf('6-in-1 (2nd dose)') >= 0) { name = n.parentElement; break; } }
      if (!name) throw new Error('no 12 week dose on the schedule');
      const fab = document.querySelector('button.qadd'), nav = document.querySelector('.nav');
      const clearTo = Math.min(fab ? fab.getBoundingClientRect().top : innerHeight, nav ? nav.getBoundingClientRect().top : innerHeight);
      sc.scrollTop += name.getBoundingClientRect().bottom + 34 - clearTo;
    });
    await sleep(400);
  },
});

/* ---- the circle ---- */
scene({
  name: 'family-circle',
  why: 'Family and sharing',
  seed: family(),
  must: ['Family & sharing', "Bo's family", 'Maya (you)', 'Mama Bear · Owner', 'Sam', 'Papa Bear', 'Rosa', 'Nanny'],
  mustNot: ['Just you so far', 'Invited, not joined yet', 'Only the person who set up this circle can add people', 'Naming it means an invite'],
  go: async (page, sleep) => {
    await page.evaluate(() => {
      /* A third carer, so the circle on screen is the one the pages talk about. Same shape the app
         keeps: a role in members, a name and relationship in memberInfo. */
      window.LL.members.uidNanny = 'caregiver';
      window.LL.memberInfo.uidNanny = { name: 'Rosa', relationship: 'Nanny', role: 'caregiver' };
      window.LL.memberEmails = { uidPapa: 'sam@example.com', uidNanny: 'rosa@example.com' };
      if (!state.settings) state.settings = {};
      state.settings.householdName = "Bo's family";
      window.openFamily();
    });
    await sleep(1200);
    await page.evaluate(() => { const m = document.querySelector('.ll-modal'); if (m) m.scrollTop = 0; });
    await sleep(300);
  },
});

/* ---- memories ---- */
scene({
  name: 'album-memories',
  why: 'Album, Memories tab',
  seed: family({ photos: [photo(0, 'phNB', 0, 'Newborn', 68, 'local'), photo(1, 'ph01', 1, '1 month', 38, 'local'), photo(2, 'ph02', 2, '2 months', 7, 'uidPapa')] }),
  must: ['Monthly photos', 'Memory card', 'Then vs Now', 'Growth collage', '3 photos', 'NB', '1mo', '2mo'],
  mustNot: ['This is your Album', 'Add your baby'],
  go: async (page, sleep) => {
    await loadArt(page);
    await page.evaluate(() => { go('album'); });
    await sleep(500);
    await page.evaluate(() => { setAlbumTab('memories'); });
    await sleep(900);
    await decodeImages(page);
    await page.evaluate(() => {
      const sc = document.getElementById('scroll'), hero = document.querySelector('.mem-card.hero');
      if (sc && hero) sc.scrollTop += hero.getBoundingClientRect().bottom - sc.getBoundingClientRect().top + 4;
    });
    await sleep(500);
  },
});

/* ---------------- pregnancy ---------------- */

/* pregWeek() reads dueDate. 88 days to go is week 27, with the 28-week check coming up. (Weeks 15,
   16 and 28 are avoided: the app prints "a apple", "a avocado" and "a aubergine" there. Reported as
   an app fix, not photographed.) The glucose test is already logged, so no week 24-29 reminder card
   sits half under the round + button. */
const APPT = Date.UTC(2026, 10, 23, 10, 30, 0);
const journey = (extra) => Object.assign({
  id: 'p1', ownerUid: 'local', stage: 'expecting', country: 'uk',
  appts: [], careTeam: [], symptoms: [], weights: [], bp: [], kicks: [], contractions: [], moments: [],
  conditions: {}, glucose: [], urine: [], supplements: [], supplementLog: [], nausea: [],
  glucoseUnit: 'mgdl', moodLog: [], gentle: { afterLoss: false, noNumbers: false }, guesses: [],
  bornBabyId: null, createdAt: PIN - 200 * DAY,
}, extra || {});
const pregnancyHome = (extra) => Object.assign(
  { babies: [], activeBabyId: null, events: [], settings: SETTINGS, pregnancy: journey(extra) }, emptyLists());

scene({
  name: 'pregnancy-week',
  why: 'Pregnancy Home, week 27',
  seed: pregnancyHome({
    dueDate: PIN + 88 * DAY,
    glucose: [{ id: 'gl1', at: PIN - 9 * DAY, value: 88, tag: 'fasting' }],
    appts: [
      { id: 'ap1', week: 28, title: '28-week check and bloods', note: '', done: false, at: null, when: APPT, timed: true, place: 'Riverside clinic' },
      { id: 'ap2', week: 31, title: '31-week check', note: '', done: false, at: null, when: null },
    ],
    careTeam: [{ id: 'ct1', name: 'Riverside clinic', role: 'Midwife team', phone: '+441632960100' }],
  }),
  must: ['about the size of a cabbage', 'Second trimester', 'Baby this week', 'You this week', 'Next: 28-week check and bloods', 'Riverside clinic', 'Midwife team'],
  mustNot: ['Add your doctor or midwife', 'Getting ready', 'Week 1 ·', 'Glucose test is usually', 'Get to know your baby'],
  go: async (page, sleep) => {
    await page.evaluate(() => { pregGo('week'); });
    await sleep(900);
    await scrollZero(page);
    await sleep(400);
  },
});

/* ---- trying: the planning home ---- */
const STARTS = [133, 102, 75, 46, 18].map((d) => PIN - d * DAY);
const PRECON = [
  ['Take folic acid, 400 micrograms daily', true], ['Check your vitamin D', true],
  ['Review any medicines with your GP or pharmacist', false], ['Book a preconception chat if you have a health condition', false],
  ['Ease off smoking and alcohol', true], ['Gentle movement most days', false],
].map((t, i) => ({ id: 'pc' + i, text: t[0], done: t[1] }));
const since = new Date(PIN - 150 * DAY);

scene({
  name: 'trying-getting-ready',
  why: 'the trying home: what happened, never a forecast',
  seed: pregnancyHome({
    stage: 'planning', dueDate: null, lmp: STARTS[STARTS.length - 1], periods: STARTS, cycleLen: 29,
    tryingSince: since.getUTCFullYear() + '-' + String(since.getUTCMonth() + 1).padStart(2, '0'),
    precon: PRECON,
    observations: [
      { id: 'o1', at: PIN - 2 * DAY, tags: ['Cramps'], note: 'Low, on one side. Noting it, not reading into it.' },
      { id: 'o2', at: PIN - 6 * DAY, tags: ['Energy'], note: 'Better week than the last one.' },
    ],
  }),
  must: ['Your cycles so far', 'cycles ran 27 to 31 days', 'not a forecast', 'Today I noticed', 'For your appointment'],
  mustNot: ['A kind next step'],
  go: async (page, sleep) => {
    await page.evaluate(() => { pregGo('week'); });
    await sleep(700);
    await page.evaluate(() => {
      const sc = document.getElementById('scroll');
      const card = [...document.querySelectorAll('.preg-card')].find((c) => /Your cycles so far/.test(c.textContent));
      if (!sc || !card) throw new Error('no "Your cycles so far" card');
      sc.scrollTop += card.getBoundingClientRect().top - sc.getBoundingClientRect().top - 10;
    });
    await sleep(500);
  },
});

/* ---- hospital bag (not on a page yet) ---- */
const BAG = [
  ['you', 'Maternity notes or records', true], ['you', 'ID and any paperwork', true],
  ['you', 'Comfortable going-home clothes, nothing tight', true], ['you', 'Toiletries and lip balm', false],
  ['you', 'Phone and a long charger', true], ['baby', 'Nappies and cotton wool', true],
  ['baby', 'Vests and sleepsuits', true], ['baby', 'A going-home outfit, one size up', false],
  ['baby', 'Blanket or shawl', false], ['baby', 'Car seat fitted and ready', false],
  ['partner', 'Snacks and a water bottle', true], ['partner', 'Coins or a card for parking', false],
  ['partner', 'A second phone charger', false], ['partner', 'A pillow or something to sleep on', false],
  ['', 'Birth ball', false],
].map((b, i) => ({ id: 'bag' + i, who: b[0], text: b[1], done: b[2] }));

scene({
  name: 'hospital-bag',
  pending: true,
  why: 'the hospital bag, packed together',
  seed: pregnancyHome({ dueDate: PIN + 21 * DAY, lmp: PIN - 259 * DAY, bag: BAG,
    appts: [{ id: 'ap1', title: 'Midwife check', week: 38, when: PIN + 5 * DAY }],
    careTeam: [{ id: 'ct1', name: 'Riverside clinic', role: 'Midwife team', phone: '+441632960100' }] }),
  must: ['Hospital bag', 'A starter list', 'For you', 'For the baby', 'Maternity notes or records', 'Nappies and cotton wool'],
  mustNot: ['Your bag list is empty', 'Only the person whose journey this is'],
  go: async (page, sleep) => {
    await page.evaluate(() => { openBag(); });
    await sleep(900);
    await page.evaluate(() => { const s = document.getElementById('sheet'); if (s) s.scrollTop = 0; });
    await sleep(300);
  },
});

/* ---- boy or girl ---- */
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
/* The shape worker.js hubState() returns, with nicknames only. The static preview has no Worker, so
   the one request this screen makes is answered in the page. */
const HUB = {
  title: 'Our baby',
  games: [
    { id: 'gsex0001', type: 'sex', prompt: 'Boy or girl?', status: 'open', result: '', count: 5, guesses: [
      { nickname: 'Nana', guess: 'F', note: 'A nana always knows', relation: 'Grandma' },
      { nickname: 'Grandad', guess: 'M', note: '', relation: 'Grandad' },
      { nickname: 'Auntie Bee', guess: 'F', note: 'All those sweet cravings', relation: 'Aunt' },
      { nickname: 'Uncle T', guess: 'M', note: '', relation: 'Uncle' },
      { nickname: 'Cousin Ro', guess: 'M', note: 'Just a hunch', relation: 'Cousin' },
    ] },
    { id: 'gdue0001', type: 'duedate', prompt: 'When will baby arrive?', status: 'open', result: '', count: 4, guesses: [
      { nickname: 'Nana', guess: JSON.stringify({ date: iso(PIN + 92 * DAY) }), note: '', relation: 'Grandma' },
      { nickname: 'Grandad', guess: JSON.stringify({ date: iso(PIN + 99 * DAY) }), note: '', relation: 'Grandad' },
      { nickname: 'Auntie Bee', guess: JSON.stringify({ date: iso(PIN + 96 * DAY) }), note: '', relation: 'Aunt' },
      { nickname: 'Uncle T', guess: JSON.stringify({ date: iso(PIN + 103 * DAY) }), note: '', relation: 'Uncle' },
    ] },
  ],
};

scene({
  name: 'boy-or-girl',
  why: 'the family guessing game',
  seed: pregnancyHome({ dueDate: PIN + 96 * DAY, knownSex: '', hubCode: 'bo7k2m9q',
    hubGames: { sex: 'gsex0001', duedate: 'gdue0001' },
    guesses: [{ id: 'g1', uid: 'local', name: 'Mama Bear', guess: 'F', note: 'Carrying high, and a dream about a girl', at: PIN - 3 * DAY }] }),
  must: ['Family games', 'Boy or girl?', 'Mama Bear', 'From your link', 'Nana'],
  mustNot: ['No guesses yet. Be the first', 'Week 1 · First trimester'],
  go: async (page, sleep) => {
    await page.evaluate((hub) => {
      const real = window.fetch;
      window.fetch = function (u) {
        const s = String((u && u.url) || u || '');
        if (/\/api\/hub\/[a-z0-9]{4,16}$/.test(s)) return Promise.resolve(new Response(JSON.stringify(hub), { status: 200, headers: { 'content-type': 'application/json' } }));
        return real.apply(this, arguments);
      };
    }, HUB);
    await page.evaluate(() => { go('home'); });
    await sleep(400);
    await page.evaluate(() => { openGuessGame(); });
    await sleep(1200);
  },
});

/* Text a reader can see only part of, because the app's own floating chrome (the + button, the tab
   bar, the header) sits on top of it. Real scrolled screens do this, so it is a note to read, not a
   refusal: move the scroll until nothing that matters is half there. */
async function halfHidden(page) {
  return page.evaluate(() => {
    const chrome = ['button.qadd', '.nav', '.topbar'].map((s) => document.querySelector(s)).filter(Boolean);
    const sc = document.getElementById('scroll');
    if (!sc || document.querySelector('#sheet.show') || document.querySelector('.ll-modal')) return [];
    const out = [];
    const w = document.createTreeWalker(sc, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const t = (n.nodeValue || '').trim();
      if (t.length < 3) continue;
      const rng = document.createRange(); rng.selectNodeContents(n);
      const hidden = [...rng.getClientRects()].some((r) => {
        if (!r.width || r.bottom <= 0 || r.top >= innerHeight) return false;
        const pts = [[r.left + 2, r.top + r.height / 2], [r.left + r.width / 2, r.top + r.height / 2], [r.right - 2, r.top + r.height / 2]];
        const under = pts.filter(([x, y]) => { const h = document.elementFromPoint(x, y); return h && chrome.some((c) => c.contains(h)); }).length;
        return under > 0 && under < pts.length;
      });
      if (hidden) out.push(t.slice(0, 60));
    }
    return out;
  });
}

module.exports = { SCENES, TZ, LOCALE, PIN, VIEWPORT, ALWAYS_BANNED, DAY, H, MIN, at, family, journey, pregnancyHome, stage: S.stage,
  pinClock: S.pinClock, onScreenText: S.onScreenText, occluded: S.occluded, occludedText: S.occludedText, halfHidden, scrollTop, scrollZero };
