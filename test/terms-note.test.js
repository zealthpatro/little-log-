/* "We've updated our terms", said once to each person who had a Cubby before the terms changed.
 *
 * terms/ section 12 promises a word in the app about a material change, and 27 Dec 2026's is one (no copying or
 * scraping). The founder: "yes to the line". The real page, a stubbed account (its real one is judged by
 * test/terms-note-emulator.test.js).
 *
 *   T  the note's edition is the date on terms/, and section 12 still makes the promise
 *   Y  what the app keeps about a cycle, the privacy page says it keeps
 *   A  someone who was here before sees it, once on the screen, in every stage, and at 320px it fits;
 *      up to the last second of the day the terms are dated, and when there is no sign-up date to read
 *   B  someone new never does; nor anyone whose answer from the server is not here yet
 *   C  Close: gone, told to her account, and still gone after a restart
 *   D  closed on her other phone: not said here
 *   G  not while she is held after a loss, and not spent there: it comes once she has moved on
 *   P  it arrives below what she came for: a late answer moves nothing above it
 *   U  Close answers only for the person it was said to
 *   E  it waits: quiet hours, a dose that is due, a request that needs an answer
 *   F  Read them opens /terms/ the way our other pages open (in the iPhone app: its own browser, marked in=app)
 *
 *   node test/terms-note.test.js <base url of this tree's server> [--self-test] [--shots=<dir>] [--home-before] [--on=2027-03-15]
 * Both homes draw it, so it runs twice in tools/gates.js: on Today, as the code has it, and with --home-before on the
 * Home from before (test/helpers/home-before.js). Row P reads what she came for on the home it was sent to.
 * --self-test breaks a copy of the page one way at a time: each must turn its own row red. Fictional family (Bo).
 *
 * The phones show the machine's own day; --on=<yyyy-mm-dd> gives them another. Bo's age is counted in months, as the
 * app counts it (born()): until 1 Jan 2027 he was 60 days old, and 60 days is two months to the day whenever February
 * is one of the two. From 28 Feb to 29 Apr 2027 his two-month card would have held the place the note waits for, and
 * this file would have been red for 61 days with nothing wrong in the app. tools/gates.js runs it once more with the
 * clock on 15 March 2027 (terms-note-march), and --self-test counts him in days again on that day: row A must go red.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');
const { downloadBehavior } = require('../tools/gate_downloads.js');
const { homeAsAsked, homeIsAsAsked, ASKED, ASKED_NAME, BEFORE_ASKED } = require('./helpers/home-before.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ARGS = process.argv.slice(2);
const BASE = (ARGS.find((a) => /^http/.test(a)) || 'http://localhost:8080').replace(/\/$/, '');
const SHOTS = (ARGS.find((a) => a.startsWith('--shots=')) || '').slice(8);
const ON = (ARGS.find((a) => a.startsWith('--on=')) || '').slice(5);
if (ON && !/^\d{4}-\d\d-\d\d$/.test(ON)) { console.error('--on wants a day as yyyy-mm-dd, got ' + ON); process.exit(2); }
const ROOT = path.join(__dirname, '..'), DAY = 86400000, H = 3600000;
const PAGE = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
const TERMS = fs.readFileSync(path.join(ROOT, 'terms', 'index.html'), 'utf8');
const PRIVACY = fs.readFileSync(path.join(ROOT, 'privacy', 'index.html'), 'utf8');
/* The app keeps a cycle length or period dates, and the privacy page says so, in its item on what she logs. Asked both ways:
   a page that says it of an app that no longer does (or names them otherwise) is to be looked at too. */
const CYCLE = 'If you are trying to conceive, we store your cycle dates, your usual cycle length and anything you choose to log about your cycle.';
const cycle = (app, privacy) => ({
  keeps: /\bcycleLen\s*[:=](?!=)/.test(app) || /\.periods\s*(=(?!=)|\.push\()/.test(app),
  told: ((/<li><strong>The information you log<\/strong>[\s\S]*?<\/li>/.exec(privacy) || [''])[0]).replace(/\s+/g, ' ').includes(CYCLE) });
const EDITION = (/const TERMS_EDITION='(\d{4}-\d\d-\d\d)'/.exec(PAGE) || [])[1] || '';
// The moment that parts them: the end (UTC) of the day the terms are dated.
const LINE = Date.parse(EDITION || '2026-12-27') + DAY, BEFORE = new Date(LINE - 1000).toUTCString(), AFTER = new Date(LINE).toUTCString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* The day the phones show, at local midnight: the one asked for, or the machine's own. */
const dayOf = (on) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(on || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(); };
/* When Bo was born. One month and twenty days before now, by the calendar (where that month has no such date, its
   last day): he is one month and 20 to 23 days old on every day of every year, so his month card, which waits 14 days
   from each month he turns (app/index.html monthiversary), is never due. days: a count of days instead, as it was. */
function born(now, days) {
  if (days) return now - days * DAY;
  const t = new Date(now - 20 * DAY), last = new Date(t.getFullYear(), t.getMonth(), 0).getDate();
  return new Date(t.getFullYear(), t.getMonth() - 1, Math.min(t.getDate(), last), t.getHours(), t.getMinutes()).getTime();
}

function seed(now, stage, days) {
  const baby = { id: 'b1', name: 'Bo', birth: born(now, days), sex: 'M', routines: [], allergies: [], country: 'us' };
  const s = { babies: [baby], activeBabyId: 'b1', events: [{ id: 'f1', type: 'feed', babyId: 'b1', time: now - H, authorId: 'local', method: 'bottle', amount: 90, unit: 'ml' }],
    settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'us' }, meds: [], timers: {}, milestones: [], photos: [], vaccines: {}, illnesses: [], notes: [], pregnancy: null };
  if (stage === 'loss' || stage === 'pregnancy' || stage === 'trying') { s.babies = []; s.activeBabyId = null; s.events = []; }
  if (stage === 'loss' || stage === 'baby, after a loss') s.lossHolding = { local: { at: now - 3 * DAY } };
  if (stage === 'pregnancy') s.pregnancy = { stage: 'pregnant', dueDate: now + 120 * DAY, bornBabyId: null, createdAt: now - 9 * DAY };
  if (stage === 'trying') s.pregnancy = { stage: 'planning', bornBabyId: null, createdAt: now - 9 * DAY };
  return s;
}

/* only: the one letter whose rows run (a broken copy runs just the rows it should turn red).
   when: { on, days } for a run on another day or with Bo counted in days (the broken seed of --self-test). */
async function run(browser, page, say, only, when) {
  const W = Object.assign({ on: ON, days: 0 }, when);
  const errs = [];
  const res = []; const ok = (n, c, x) => { res.push([n, !!c]); if (say) console.log((c ? '  ok   ' : '  FAIL ') + n + (c || x === undefined ? '' : '  ' + JSON.stringify(x).slice(0, 400))); };
  /* One phone: o.stage, o.made (sign-up date), o.answer (what the server says of termsSeen, null: nothing yet),
     o.copy (only this phone's copy has answered), o.hour, o.width, o.dark, o.ios, o.dose, o.ask. */
  const phone = async (o) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: downloadBehavior() });
    const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
    if (page) {
      await p.setRequestInterception(true); await p.setBypassServiceWorker(true);
      p.on('request', (r) => (/\/app\/(index\.html)?(\?|$)/.test(r.url()) && r.isNavigationRequest() ? r.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: page }) : r.continue()));
    }
    await p.setViewport({ width: o.width || 390, height: 844, deviceScaleFactor: SHOTS ? 2 : 1, isMobile: true, hasTouch: true });
    await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: o.dark ? 'dark' : 'light' }]);
    const d = dayOf(W.on); d.setHours(o.hour === undefined ? 11 : o.hour, 10, 0, 0);
    await p.evaluateOnNewDocument((shift, ios) => {
      const R = Date; function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
      D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC; window.Date = D;
      if (ios) { window.__opened = []; window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', isPluginAvailable: () => true, Plugins: { Browser: { open: (x) => { window.__opened.push(x.url); return Promise.resolve(); } } } }; }
    }, d.getTime() - Date.now(), !!o.ios);
    await homeAsAsked(p);
    const url = BASE + '/app/?e2e=1' + ASKED;
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await p.waitForFunction(() => typeof render === 'function' && window.CubbyTeachData && window.CubbyTeachData.rows, { timeout: 30000 });
    await p.evaluate((s) => {
      localStorage.clear(); sessionStorage.clear();
      localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local');
      // every card that ranks above it on Home has been answered (test/home-one-card.test.js, clear)
      localStorage.setItem('cubby-seen-local', JSON.stringify({ home: 1, tip_install: 1, tip_getstarted: 1, tip_logguide: 1, tip_poster_b1: 1 }));
      localStorage.setItem('cubby-teach:local', JSON.stringify({ seen: Object.fromEntries(Object.keys(window.CubbyTeachData.rows).map((id) => [id, 1])) }));
    }, seed(d.getTime(), o.stage || 'baby', W.days));
    p.start = async (answer) => {
      await p.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
      await p.waitForFunction(() => typeof state !== 'undefined' && !document.getElementById('llAuthOv') && document.getElementById('app').innerText.length > 40, { timeout: 30000 });
      await sleep(500);
      await p.evaluate((made, ans, copy, dose, ask) => {
        window.LL.members = { local: 'owner', uidSam: 'caregiver' }; window.__saved = [];
        const real = window.LL.saveTermsSeen; window.LL.saveTermsSeen = real && ((u, e) => window.__saved.push(e));
        Object.defineProperty(window.LL.auth, 'currentUser', { configurable: true, get: () => ({ uid: 'local', email: 'bo@example.test', metadata: made ? { creationTime: made } : {} }) });
        state.babies.forEach(() => { vaccinePlan().forEach((v) => { v.given = true; v.givenAt = activeBaby().birth; }); });
        const b = state.babies[0]; if (b) markSeen(posterOfferKey(b));
        try { localStorage.setItem('cubby-prompts:local', JSON.stringify(Object.fromEntries(['invite', 'first_nap', 'visit_cal', 'visit_done'].map((k) => [k, { done: 1 }])))); } catch (e) {}
        const hm = new Date(Date.now() - 30 * 60000), t = String(hm.getHours()).padStart(2, '0') + ':' + String(hm.getMinutes()).padStart(2, '0');
        if (dose) state.meds = [{ id: 'm1', babyId: 'b1', name: 'Vitamin D drops', dose: '1', unit: 'drop', pattern: { type: 'daily', times: [t] }, remind: true, active: true, createdAt: Date.now() - 5 * 86400000 }];
        if (ask) state.consents = [{ id: 'c1', type: 'export', status: 'pending', label: 'Export', requestedBy: 'local', approvals: ['local'] }];
        if (ans !== null && window.cubbyTermsSeen) window.cubbyTermsSeen('local', ans, !copy);
        if (!myLossHolding() || state.babies.length) go('home'); else render();
      }, o.made === undefined ? BEFORE : o.made, answer, !!o.copy, !!o.dose, !!o.ask);
      await sleep(300);
    };
    await p.start(o.answer === undefined ? '' : o.answer);
    p.see = () => p.evaluate(() => {
      const hits = [...document.querySelectorAll('.alert-pill')].filter((e) => /updated our terms/.test(e.innerText)), e = hits[0];
      const r = e && e.getBoundingClientRect(), B = e ? [...e.querySelectorAll('button')] : [];
      return { n: hits.length, text: e ? e.innerText.replace(/\s+/g, ' ').trim() : '', w: innerWidth, right: r ? r.right : 0, left: r ? r.left : 0, wide: document.documentElement.scrollWidth,
        cut: B.some((b) => b.scrollWidth > b.clientWidth + 1), tall: B.length ? Math.min(...B.map((b) => b.getBoundingClientRect().height)) : 0, kept: (window.__homeOneCard || {}).kept, body: document.getElementById('app').innerText.replace(/\s+/g, ' ').slice(0, 160) };
    });
    p.tap = (label) => p.evaluate((l) => { const b = [...document.querySelectorAll('.alert-pill button')].find((x) => x.textContent === l); if (!b) return false; b.click(); return true; }, label);
    p.done = () => ctx.close();
    return p;
  };
  const WORDS = '📄 We’ve updated our terms Your family’s records are still yours. Read them Close';
  const rows = [
    ['T', async () => {
      const on = (/class="upd">Last updated: ([^<]+)</.exec(TERMS) || [])[1], t = Date.parse(on + ' 00:00 UTC');
      ok('T the edition is the very date on terms/', !!EDITION && t === Date.parse(EDITION), { on, EDITION });
      ok('T section 12 still promises a word in the app or by email', /for material\s+changes, notify you in the app or by email/.test(TERMS));
    }],
    ['Y', async () => { const c = cycle(PAGE, PRIVACY); ok('Y the app keeps her cycle, and the privacy page says so', c.keeps && c.told || !c.keeps && !c.told, c); }],
    ...['baby', 'pregnancy', 'trying'].map((stage) => ['A', async () => {
      const p = await phone({ stage }); const s = await p.see();
      if (stage === 'baby') ok('(A the home it was sent to grade is up: ' + ASKED_NAME + ')', await homeIsAsAsked(p) && !!(await p.$(BEFORE_ASKED ? '#scroll .since-row' : '#scroll .home-answer')));
      if (stage === 'baby') { const age = await p.evaluate(() => { const b = activeBaby(), t = Date.now(), m = window.CubbySince.monthsOld(b.birth, t); return { day: new Date(t).toDateString(), months: m, days: Math.floor((t - window.CubbySince.monthMark(b.birth, m)) / 86400000), card: monthiversary() }; });
        ok('(A no month card of Bo\'s is due on the day the phones show)', age.card === null, age); }
      ok('A ' + stage + ': said once, in the same words', s.n === 1 && s.text === WORDS, s); await p.done();
    }]),
    ...[[320, false], [320, true], [390, false], [390, true]].flatMap(([width, dark]) => ['baby', 'pregnancy'].map((stage) => ['W', async () => {
      if (!SHOTS && (dark || width === 390)) return;
      const p = await phone({ stage, width, dark }); const s = await p.see();
      ok('A at ' + width + (dark ? ' at night' : '') + ', ' + stage + ': inside the screen, nothing cut', s.n === 1 && s.left >= 0 && s.right <= s.w && s.wide <= s.w && !s.cut && s.tall >= 32, s);
      if (SHOTS) { await p.evaluate(() => { const e = [...document.querySelectorAll('.alert-pill')].find((x) => /our terms/.test(x.innerText)); if (e) e.scrollIntoView({ block: 'center' }); }); await sleep(400); await p.screenshot({ path: path.join(SHOTS, `terms-${stage}-${width}-${dark ? 'night' : 'light'}.png`) }); }
      await p.done();
    }])),
    ...[['new since the terms changed', { made: AFTER }], ['the server has not answered', { answer: null }], ['only this phone\'s copy has answered', { copy: true }]].map(([n, o]) => ['B', async () => {
      const p = await phone(o); const s = await p.see(); ok('B ' + n + ': nothing is said', s.n === 0 && /Bo/.test(s.body), s); await p.done();
    }]),
    ...[['no sign-up date', null], ['a sign-up date nobody can read', 'soon']].map(([n, made]) => ['A', async () => {
      const p = await phone({ made }); const s = await p.see(); ok('A ' + n + ': said once', s.n === 1, s); await p.done();
    }]),
    ...['loss', 'baby, after a loss'].map((stage) => ['G', async () => {
      const p = await phone({ stage }); const s = await p.see(), left = await p.evaluate(() => ({ held: !!myLossHolding(), seen: hasSeen('terms_' + TERMS_EDITION), saved: window.__saved.length }));
      ok('G ' + stage + ': nothing is said while she is held', left.held && s.n === 0 && !left.seen && !left.saved, { s, left });
      // moved on: her own baby's Home, or (nobody there yet) a new pregnancy
      await p.evaluate(() => { state.lossHolding = null; if (!state.babies.length) state.pregnancy = { stage: 'pregnant', dueDate: Date.now() + 120 * 86400000, bornBabyId: null, createdAt: Date.now() }; go('home'); }); await sleep(300);
      ok('G ' + stage + ': it comes once she has moved on', (await p.see()).n === 1, await p.see()); await p.done();
    }]),
    ...[['pregnancy', '.week-hero, .preg-cards'], ['trying', '.preg-card, .btn-ghost'], ['baby', BEFORE_ASKED ? '.since-row, .actions' : '.td-row, .actions, .td-day']].map(([stage, sel]) => ['P', async () => {
      const p = await phone({ stage, answer: null }); const tops = () => p.evaluate((q) => [...document.querySelectorAll('#scroll ' + q.split(', ').join(', #scroll '))].map((e) => Math.round(e.getBoundingClientRect().top)).slice(0, 4), sel);
      const was = await tops(), none = (await p.see()).n; await p.evaluate(() => { window.cubbyTermsSeen('local', '', true); render(); }); await sleep(300); const is = await tops();
      ok('P ' + stage + ': a late answer moves nothing above it', none === 0 && (await p.see()).n === 1 && was.length > 1 && JSON.stringify(was) === JSON.stringify(is), { none, was, is }); await p.done();
    }]),
    ['U', async () => {
      const p = await phone({}); const got = await p.evaluate(() => {
        const close = [...document.querySelectorAll('.alert-pill button')].find((x) => x.textContent === 'Close');
        Object.defineProperty(window.LL.auth, 'currentUser', { configurable: true, get: () => ({ uid: 'sam', metadata: {} }) });
        if (close) close.click(); return { close: !!close, saved: window.__saved.length, seen: Object.keys(localStorage).filter((k) => /^cubby-seen-/.test(k) && /terms_/.test(localStorage.getItem(k))) }; });
      ok('U closed after someone else signed in: nobody is marked, no account is written', got.close && !got.saved && !got.seen.length, got); await p.done();
    }],
    ['C', async () => {
      const p = await phone({}); const tapped = await p.tap('Close'); await sleep(200); const s = await p.see(), saved = await p.evaluate(() => window.__saved);
      ok('C Close takes it away', tapped && s.n === 0, s);
      ok('C and her account is told', saved.length === 1 && saved[0] === EDITION, saved);
      await p.start(''); const again = await p.see();
      ok('C and it is still gone after a restart', tapped && again.n === 0, again); await p.done();
    }],
    ['D', async () => {
      const p = await phone({ answer: EDITION }); const s = await p.see(); ok('D closed on her other phone: not said here', s.n === 0 && /Bo/.test(s.body), s);
      await p.evaluate(() => { window.cubbyTermsSeen('local', '', true); render(); }); await sleep(200);
      ok('(D the same phone does say it when her account has not closed it)', (await p.see()).n === 1); await p.done();
    }],
    ['E', async () => { const p = await phone({ hour: 3 }); const s = await p.see(); ok('E in quiet hours it waits', s.n === 0 && /Bo/.test(s.body), s); await p.done(); }],
    ['E', async () => { const p = await phone({ dose: true }); const s = await p.see(), due = await p.evaluate(() => /Vitamin D/.test(document.getElementById('app').innerText)); ok('E with a dose due it waits', due && s.n === 0, { due, s }); await p.done(); }],
    ...['baby', 'pregnancy'].map((stage) => ['E', async () => { const p = await phone({ stage, ask: true }); const s = await p.see(), up = await p.evaluate(() => /Waiting for/.test(document.getElementById('app').innerText)); ok('E with a request up it waits, ' + stage, up && s.n === 0, { up, s }); await p.done(); }]),
    ['F', async () => {
      const p = await phone({}); await p.evaluate(() => { window.__went = []; document.addEventListener('click', (e) => { const a = e.target.closest('a'); if (a) { window.__went.push([a.getAttribute('href'), a.target]); e.preventDefault(); } }, true); });
      await p.tap('Read them'); await sleep(200); const went = await p.evaluate(() => window.__went), s = await p.see();
      ok('F Read them opens our terms in a page of their own', went.length === 1 && went[0][0] === '/terms/' && went[0][1] === '_blank', went);
      ok('F and it counts as seen', s.n === 0 && (await p.evaluate(() => window.__saved.length)) === 1, s); await p.done();
    }],
    ['F', async () => {
      const p = await phone({ ios: true }); const s = await p.see(); await p.tap('Read them'); await sleep(300); const opened = await p.evaluate(() => window.__opened);
      ok('F the iPhone app says the same, with no word of Pro', s.n === 1 && s.text === WORDS && !/\bPro\b/.test(s.text), s);
      ok('F and opens them in its own browser, marked as the app', opened.length === 1 && /\/terms\/\?in=app$/.test(opened[0]), opened); await p.done();
    }]
  ];
  const left = rows.filter((r) => !only || r[0] === only).map((r) => r[1]);
  await Promise.all([0, 1, 2].map(async () => { while (left.length) { const r = left.shift(); try { await r(); } catch (e) { ok('(a row ran without throwing)', false, r.name + String(e && e.message).slice(0, 200)); } } }));
  ok('(no error on any page)', !errs.length, errs.slice(0, 3));
  return res;
}

const MUTANTS = [
  ['it is said to someone new', "||'')>=Date.parse(TERMS_EDITION)+86400000) return '';", "||'')>=Infinity) return '';", /^B new/],
  ['the day of the change is left out', '>=Date.parse(TERMS_EDITION)+86400000)', '>=Date.parse(TERMS_EDITION))', /^A baby/],
  ['no sign-up date means nothing is said', "if(Date.parse((u.metadata", "if(!(u.metadata&&Date.parse(u.metadata.creationTime))) return '';\n  if(Date.parse((u.metadata", /^A no sign-up/],
  ['this phone\'s copy counts as the server\'s answer', '  else if(sure) _termsAsk=uid;', '  else if(true) _termsAsk=uid;', /^B only this/],
  ['closing is not kept on the phone', "    markSeen('terms_'+TERMS_EDITION);\n", '', /^C and it is still/],
  ['her account is never told', "try{ if(window.LL.saveTermsSeen) window.LL.saveTermsSeen(u.uid,TERMS_EDITION); }catch(e){}", '', /^C and her account/],
  ['her other phone is not believed', "{ if(_termsAsk===uid) _termsAsk=null; }", '{ _termsAsk=uid; }', /^D closed/],
  ['it does not wait for a pill', '!quiet && !pillUp && ', '!quiet && ', /^E with a dose/],
  ['it does not wait for the morning', 'const quiet = inQuietHours();', 'const quiet = false;', /^E in quiet/],
  ['it is said while she is held after a loss', " || myLossHolding()) return '';", ") return '';", /^G baby, after a loss: nothing/],
  ['it is spent while she is held', " || myLossHolding()) return '';", ") return ''; if(myLossHolding()){ markSeen('terms_'+TERMS_EDITION); return ''; }", /^G baby, after a loss: it comes/],
  /* Both copies of row P: moved, not printed twice. One note on the page, so the row is red by what moved under it
     and not by the count of notes. Where the note has two places in the page, the copy is two cuts. */
  ['it stands above the week', [['<div class="greeting">${pregGreeting()}</div>', '<div class="greeting">${pregGreeting()}</div>${consentBanners()?\'\':termsNote()}'],
    ["    ${consentBanners()?'':termsNote()}\n    ${pregWeeksCalendarRow()}", '    ${pregWeeksCalendarRow()}']], null, /^P pregnancy/],
  ['on Today it stands above the quick logs', "top:slot('top'), quick:quickBlock,", "top:slot('top'), quick:(()=>{ const t=w.terms; w.terms=''; return t; })()+quickBlock,", /^P baby/],
  ['Close answers for whoever is signed in', 'if(u && _termsAsk===u.uid){', 'if(u){', /^U closed/],
  ['the link opens over the app', "a.href='/terms/'; a.target='_blank';", "a.href='/terms/';", /^F Read them/]
];

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], downloadBehavior: downloadBehavior(), protocolTimeout: 120000 });
  console.log("\nthe word about our terms, once for each person who was here before" + (ON ? ' (the phones show ' + dayOf(ON).toDateString() + ')' : '') + "\n");
  const base = await run(browser, null, true);
  let pass = base.filter((r) => r[1]).length, fail = base.length - pass;
  if (ARGS.includes('--self-test')) {
    console.log('\nbroken copies: each must turn its own row red');
    const gone = cycle(PAGE, PRIVACY.replace(/If you are trying to conceive,[^<]*/, '')), none = cycle(PAGE.replace(/cycleLen|periods/g, 'x'), PRIVACY);
    for (const [n, c, was] of [['the privacy page no longer says it', gone, gone.keeps && !gone.told], ['the app no longer keeps it, the page still says so', none, !none.keeps && none.told]]) {
      if (was) pass++; else fail++;
      console.log((was ? '  ok   ' : '  FAIL ') + n + ': row Y red  ' + JSON.stringify(c));
    }
    /* A broken seed, not a broken page: Bo counted in days again, on a day inside the weeks that would have gone red. */
    { const red = (await run(browser, null, false, 'A', { on: '2027-03-15', days: 60 })).filter((r) => !r[1]).map((r) => r[0]);
      const good = red.some((r) => /^A baby/.test(r)) && red.some((r) => /^\(A no month card/.test(r)) && !red.some((r) => r.startsWith('(a row'));
      if (good) pass++; else fail++;
      console.log((good ? '  ok   ' : '  FAIL ') + 'Bo counted as 60 days old, on 15 March 2027: red at ' + JSON.stringify(red).slice(0, 220)); }
    for (const [n, a, b, want] of MUTANTS) {
      const cuts = Array.isArray(a) ? a : [[a, b]];
      if (cuts.some(([x]) => PAGE.split(x).length !== 2)) { fail++; console.log('  FAIL ' + n + ': the line to break is not there once'); continue; }
      const red = (await run(browser, cuts.reduce((page, [x, y]) => page.replace(x, () => y), PAGE), false, want.source[1])).filter((r) => !r[1]).map((r) => r[0]);
      const good = red.some((r) => want.test(r)) && !red.some((r) => r.startsWith('(a row'));
      if (good) pass++; else fail++;
      console.log((good ? '  ok   ' : '  FAIL ') + n + ': red at ' + JSON.stringify(red).slice(0, 220));
    }
  }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'TERMS-NOTE: FAIL' : 'TERMS-NOTE: PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
