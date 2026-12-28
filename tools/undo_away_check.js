#!/usr/bin/env node
/* Two things Cubby used to forget.
 *
 * UNDO. The charter's own law is "forgiving by design: everything editable, backdatable, undoable",
 * and undoable did not exist. Correcting a 3am mis-tap meant four taps in another tab, and
 * correcting rather than deleting stamps editedBy and leaves "edited by Maya" on a row the whole
 * circle reads forever. Undo hard-removes, so a slip leaves no trace at all.
 *
 * AWAY RECAP. The one card built to reward coming back filtered by CALENDAR DAY, so a mother waking
 * at 6am saw nothing about the 2am bottle her partner gave: 2am is filed under yesterday, and the
 * night shift is exactly the shift a second person covers.
 *
 * BOTH HOMES. Undo runs on Today and again on the Home from before. What "you were away" says is drawn
 * twice over: the Home from before has the card (awayRecap), Today has one sentence (handoffLine, in
 * app/today.js). Both are asked at the function, so every card row has its sentence twin beside it.
 * The sentence counts feeds, sleeps and nappies and names who, and never gives a clock time or a length
 * of window, so where the card does, the twin says what the sentence says instead.
 *
 *   PORT=8123 node tools/serve.js &
 *   node tools/undo_away_check.js http://localhost:8123
 */
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const { tapEl } = require('../test/helpers/real-tap.js');   // Undo is tapped where a finger would (T124), never .click()
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400000, HOUR = 3600000;
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

// 06:00, so "the 2am bottle" is genuinely on the previous calendar day.
const CLOCK = (() => { const d = new Date(); d.setHours(6, 0, 0, 0); return d.getTime(); })();
const OFFSET = CLOCK - Date.now();
const now = CLOCK;

const seed = (over) => Object.assign({
  babies: [{ id: 'b1', name: 'Robin', birth: now - 60 * DAY, sex: 'F', routines: [], doctors: [], allergies: [] }],
  activeBabyId: 'b1', events: [], illnesses: [],
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, log: 1, album: 1, health: 1, welcome: 1 } },
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, pregnancy: null, notes: [],
}, over || {});

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await page.evaluateOnNewDocument((shift) => {
    const R = Date;
    function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
    D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
    window.Date = D;
  }, OFFSET);
  await page.setViewport({ width: 390, height: 844, hasTouch: true, isMobile: true });
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
  await page.evaluate(() => localStorage.setItem('cubby-quick-uid', 'local'));
  const load = async (s, extra, today) => {
    await page.evaluate((x, ex) => {
      localStorage.setItem('little-log-v1', JSON.stringify(x));
      Object.keys(localStorage).forEach((k) => { if (k.indexOf('cubby-theme') === 0) localStorage.removeItem(k); });
    }, s, extra || {});
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(1400);
    /* Seeded AFTER the reload and then re-anchored, because a reload fires visibilitychange on the
       way out and the app stamps its leaving time there. This reproduces a fresh boot whose stored
       "last left" is the value under test, which is what a parent's morning actually is. */
    await page.evaluate((ex) => {
      if (ex && ex.lastOpen) localStorage.setItem('cubby-last-open:local', String(ex.lastOpen));
      else localStorage.removeItem('cubby-last-open:local');
      try { initAwayAnchor(); } catch (e) {}
      // Today holds the time she arrived; she arrives again, so the sentence reads the anchor set here.
      window.CubbyToday.land();
    }, extra || {});
    // A reload boots as the code has it (Today). Turned before anything is logged: go() drops an undo.
    if (today === false) await page.evaluate(() => { cubbyApplyConfig({ rollout: { homeAnswer: 'off' } }, true); go('home'); });
    await sleep(200);
  };
  const whichHome = () => page.evaluate(() => ({ today: todayOn(), bar: [...document.querySelectorAll('.nav .nav-btn')].map((b) => b.innerText.trim()).join(' | ') }));
  const onHome = async (today) => {
    const w = await whichHome();
    ok('(on ' + (today ? 'Today' : 'the Home from before') + ')', w.today === today && w.bar === (today ? 'Today | Moments | Health' : 'Home | Log | Album | Health'), w);
  };
  // Today's sentence as words. Called inside the page, after the same setup the card was given.
  const SAID = "handoffLine().replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim()";
  const said = () => page.evaluate(SAID);

  for (const today of [true, false]) {
    const where = today ? ' (Today)' : ' (the Home from before)';
    console.log('\n1. a mis-tapped nappy can be taken straight back' + where);
    {
      await load(seed(), null, today);
      await onHome(today);
      const r = await page.evaluate(() => {
        saveDiaper('wet');
        const t = document.getElementById('toast');
        const act = t.querySelector('.toast-act');
        return { n: state.events.filter((e) => e.type === 'diaper').length,
          toast: (t.textContent || '').replace(/\s+/g, ' ').trim(), hasUndo: !!act, label: act ? act.textContent : null };
      });
      ok('the nappy is written', r.n === 1, r);
      ok('the toast offers Undo', r.hasUndo === true, r);
      ok('and it is labelled Undo', /undo/i.test(r.label || ''), r);
      await sleep(350);
      const tapped = await tapEl(page, '#toast .toast-act');
      ok('Undo is really under a finger there', !!tapped && tapped.own, tapped);
      await sleep(150);
      const r2 = await page.evaluate(() => {
        return { n: state.events.filter((e) => e.type === 'diaper').length,
          deleted: state.events.filter((e) => e.deleted).length };
      });
      ok('tapping it removes the entry', r2.n === 0, r2);
      ok('and leaves NOTHING in Recently deleted, because a slip is not a decision', r2.deleted === 0, r2);
    }

    console.log('\n2. undo never reaches back past where she moved on' + where);
    {
      await load(seed(), null, today);
      const r = await page.evaluate(() => {
        saveDiaper('wet');
        go('log');                       // she moved on
        undoLast();
        return state.events.filter((e) => e.type === 'diaper').length;
      });
      ok('a tab change clears it', r === 1, r);

      /* Its own load, because the block above already logged a wet nappy milliseconds ago in this
         same page and the double-tap guard would correctly suppress a repeat. Two evaluate calls are
         not two taps by a parent, and a test that ignores that measures the guard rather than undo. */
      await load(seed(), null, today);
      const r2 = await page.evaluate(() => {
        saveDiaper('wet');
        saveDiaper('dirty');             // a second, genuinely different write
        undoLast();
        return state.events.filter((e) => e.type === 'diaper').map((e) => e.kind);
      });
      ok('undo only ever takes back the LAST write', r2.length === 1 && r2[0] === 'wet', r2);
    }

    console.log('\n3. stopping a timer can be undone too' + where);
    {
      await load(seed({ timers: { b1: { sleep: { start: now - 40 * 60000 } } } }), null, today);
      const r = await page.evaluate(() => {
        stopSleep('b1');
        const had = state.events.filter((e) => e.type === 'sleep').length;
        undoLast();
        return { had, now: state.events.filter((e) => e.type === 'sleep').length };
      });
      ok('the nap is written on stop', r.had === 1, r);
      ok('and undo takes it back', r.now === 0, r);
    }
  }

  /* From here the card rows (awayRecap) are the Home from before, graded at the function; each has its
     twin on Today's sentence (handoffLine), graded at the function too. */
  console.log('\n4. the away recap sees the night shift');
  {
    // It is 06:00. Papa gave a bottle at 02:00, which is YESTERDAY by calendar day.
    const evs = [
      { id: 'f1', type: 'feed', babyId: 'b1', method: 'bottle', amount: 120, unit: 'ml', time: now - 4 * HOUR, authorId: 'uidPapa' },
      { id: 'd1', type: 'diaper', babyId: 'b1', kind: 'wet', time: now - 3.5 * HOUR, authorId: 'uidPapa' },
    ];
    await load(seed({ events: evs }), { lastOpen: now - 8 * HOUR });
    await onHome(true);
    const r = await page.evaluate(() => {
      window.LL = window.LL || {};
      window.LL.auth = { currentUser: { uid: 'local' } };
      window.LL.members = { local: 'owner', uidPapa: 'caregiver' };
      window.LL.memberInfo = { local: { name: 'Maya', relationship: 'Mama Bear' }, uidPapa: { name: 'Sam', relationship: 'Papa Bear' } };
      const html = awayRecap();
      return { html, txt: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() };
    });
    ok('the card appears at all', r.html.length > 0, r.txt);
    ok('it counts the 2am bottle, which yesterday-filtering missed', /1 feed/.test(r.txt), r.txt);
    ok('it is headed as time away, not as today', /while you were away/i.test(r.txt), r.txt);
    ok('it names who did it', /Sam|Papa/.test(r.txt), r.txt);
    ok('and it says what window it is talking about', /last \d+ hours|last day/i.test(r.txt), r.txt);
    const t = await said();
    ok('Today: the sentence appears at all', t.length > 0, t);
    ok('Today: it counts the 2am bottle', /\ba feed\b/.test(t), t);
    ok('Today: it is said as time away, not as today', /^While you were away, /.test(t), t);
    ok('Today: it names who did it', /Papa Bear logged/.test(t), t);
    // The card names its window ("the last 8 hours"). The sentence never does: this is all of it.
    ok('Today: and this is the whole sentence, with no window length', t === 'While you were away, Papa Bear logged a feed and a nappy.', t);
  }

  console.log('\n5. it stays silent when there is nothing of somebody else\'s');
  {
    await load(seed({ events: [{ id: 'f1', type: 'feed', babyId: 'b1', method: 'bottle', amount: 120, unit: 'ml', time: now - 2 * HOUR, authorId: 'local' }] }),
      { lastOpen: now - 8 * HOUR });
    const r = await page.evaluate(() => {
      window.LL = { auth: { currentUser: { uid: 'local' } }, members: { local: 'owner' }, memberInfo: { local: { name: 'Maya' } } };
      return awayRecap();
    });
    ok('my own logs do not get recapped back to me', r === '', r.slice(0, 120));
    const t = await said();
    ok('Today: my own logs are not said back to me either', t === '', t);
  }

  console.log('\n6. a week away does not produce a wall');
  {
    const evs = [];
    for (let d = 0; d < 7; d++) evs.push({ id: 'f' + d, type: 'feed', babyId: 'b1', method: 'bottle', amount: 120, unit: 'ml', time: now - d * DAY - HOUR, authorId: 'uidPapa' });
    await load(seed({ events: evs }), { lastOpen: now - 7 * DAY });
    const r = await page.evaluate(() => {
      window.LL = { auth: { currentUser: { uid: 'local' } }, members: { local: 'owner', uidPapa: 'caregiver' },
        memberInfo: { local: { name: 'Maya' }, uidPapa: { name: 'Sam' } } };
      return awayRecap().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    });
    ok('it caps at a day rather than recapping the week', /1 feed\b/.test(r), r);
    ok('and says so', /last day/i.test(r), r);
    const t = await said();
    ok('Today: it caps at a day too, one feed and not seven', /\ba feed\b/.test(t) && !/\d feeds/.test(t), t);
    // The card says "the last day". The sentence does not say how far back it looked.
    ok('Today: and this is the whole sentence', t === 'While you were away, Sam logged a feed.', t);
  }

  console.log('\n7. it never credits my own entry to somebody else');
  {
    /* Papa gave a bottle at 02:00 while she slept; she gave one herself at 05:00 and changed a nappy.
       The card counted EVERY entry since she left but named only other people, so it read "2 feeds ·
       1 nappy change · last feed 5:00 AM · logged by Papa Bear": her own feed and her own nappy,
       credited to him. Seen from his side in the real two-phone capture on 2026-10-26: right after his
       own 3:02 AM bottle his card said "2 feeds · last feed 3:02 AM · logged by Mum". */
    const evs = [
      { id: 'f2', type: 'feed', babyId: 'b1', method: 'bottle', amount: 90, unit: 'ml', time: now - 1 * HOUR, authorId: 'local' },
      { id: 'd2', type: 'diaper', babyId: 'b1', kind: 'dirty', time: now - 1.5 * HOUR, authorId: 'local' },
      { id: 'f1', type: 'feed', babyId: 'b1', method: 'bottle', amount: 120, unit: 'ml', time: now - 4 * HOUR, authorId: 'uidPapa' },
    ];
    await load(seed({ events: evs }), { lastOpen: now - 8 * HOUR });
    const r = await page.evaluate((papaAt, mineAt) => {
      window.LL = { auth: { currentUser: { uid: 'local' } }, members: { local: 'owner', uidPapa: 'caregiver' },
        memberInfo: { local: { name: 'Maya', relationship: 'Mama Bear' }, uidPapa: { name: 'Sam', relationship: 'Papa Bear' } } };
      const txt = awayRecap().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      return { txt, papaClock: fmtClock(papaAt), myClock: fmtClock(mineAt) };
    }, now - 4 * HOUR, now - 1 * HOUR);
    // Positive first: the card must still exist and still be about Papa, or every absence below passes for free.
    ok('the card still appears, because Papa logged something', /while you were away/i.test(r.txt), r.txt);
    ok('and it is his name on it', /Papa Bear/.test(r.txt), r.txt);
    ok('it counts his one feed, not hers as well', /\b1 feed\b/.test(r.txt) && !/2 feeds/.test(r.txt), r.txt);
    /* She fed after him, so his 2:00 is not the baby's last feed. Naming it would contradict the Last
       feed tile above the card, which counts everyone's; naming hers would credit it to him. */
    ok('it gives no "last feed" at all, because his (' + r.papaClock + ') is not the newest and hers (' + r.myClock + ') is not his',
      !/last feed/.test(r.txt), r);
    ok('her own nappy is not counted as something he did', !/nappy/.test(r.txt), r.txt);
    ok('and she is not named as somebody who logged while she was away', !/Mama Bear/.test(r.txt), r.txt);
    const t = await said();
    ok('Today: the sentence still appears, because Papa logged something', /^While you were away, /.test(t), t);
    ok('Today: and it is his name on it', /Papa Bear logged/.test(t), t);
    ok('Today: it counts his one feed, not hers as well', /\ba feed\b/.test(t) && !/\d feeds/.test(t), t);
    ok('Today: it gives no last feed and no clock time', !/last feed/i.test(t) && !/\d:\d\d/.test(t), t);
    ok('Today: her own nappy is not counted as something he did', !/napp/.test(t), t);
    ok('Today: and she is not named', !/Mama Bear/.test(t), t);
  }

  console.log('\n7b. when his IS the newest feed, the card says when it was');
  {
    // The positive companion for the absence above: the clause must still appear when it is true.
    const evs = [
      { id: 'f1', type: 'feed', babyId: 'b1', method: 'bottle', amount: 120, unit: 'ml', time: now - 1 * HOUR, authorId: 'uidPapa' },
      { id: 'f2', type: 'feed', babyId: 'b1', method: 'bottle', amount: 90, unit: 'ml', time: now - 5 * HOUR, authorId: 'local' },
    ];
    await load(seed({ events: evs }), { lastOpen: now - 8 * HOUR });
    const r = await page.evaluate((papaAt) => {
      window.LL = { auth: { currentUser: { uid: 'local' } }, members: { local: 'owner', uidPapa: 'caregiver' },
        memberInfo: { local: { name: 'Maya', relationship: 'Mama Bear' }, uidPapa: { name: 'Sam', relationship: 'Papa Bear' } } };
      return { txt: awayRecap().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), papaClock: fmtClock(papaAt) };
    }, now - 1 * HOUR);
    ok('it reports his feed as the last one (' + r.papaClock + ')', r.txt.indexOf('last feed ' + r.papaClock) >= 0, r);
    ok('still counting only his', /\b1 feed\b/.test(r.txt) && !/2 feeds/.test(r.txt), r.txt);
    const t = await said();
    // The one difference: the card gives the time of his feed, the sentence never gives a time.
    ok('Today: it says he logged a feed, with no time in the sentence', t === 'While you were away, Papa Bear logged a feed.', t);
  }

  console.log('\n8. with no currentUser yet, she is still herself');
  {
    /* Reading "me" from LL.auth alone made every stamped entry somebody else's in any render with no
       currentUser, and her own feed came back to her as "logged by Mama Bear". quickUid() is the
       identity the rest of Home uses. A real Firebase-shaped uid, not 'local': 'local' is also what
       a wrong fix such as myUid() returns by default, and this must tell the two apart. */
    const evs = [
      { id: 'f1', type: 'feed', babyId: 'b1', method: 'bottle', amount: 120, unit: 'ml', time: now - 2 * HOUR, authorId: 'uidMaya' },
      { id: 'p1', type: 'feed', babyId: 'b1', method: 'bottle', amount: 90, unit: 'ml', time: now - 4 * HOUR, authorId: 'uidPapa' },
    ];
    await load(seed({ events: evs }), { lastOpen: now - 8 * HOUR });
    const r = await page.evaluate(() => {
      localStorage.setItem('cubby-quick-uid', 'uidMaya');
      window.LL = { members: { uidMaya: 'owner', uidPapa: 'caregiver' },
        memberInfo: { uidMaya: { name: 'Maya', relationship: 'Mama Bear' }, uidPapa: { name: 'Sam', relationship: 'Papa Bear' } } };
      const txt = awayRecap().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const line = handoffLine().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();   // while she is still uidMaya
      localStorage.setItem('cubby-quick-uid', 'local');
      return { txt, line };
    });
    // Positive first, so an empty card cannot pass the absences.
    ok('the card appears for Papa\'s feed', /while you were away/i.test(r.txt) && /Papa Bear/.test(r.txt), r.txt);
    ok('it counts his one feed, not hers as well', /\b1 feed\b/.test(r.txt) && !/2 feeds/.test(r.txt), r.txt);
    ok('and her own feed is not credited back to her as somebody else\'s', !/Mama Bear/.test(r.txt), r.txt);
    const t = r.line;
    ok('Today: the sentence appears for Papa\'s feed', /^While you were away, Papa Bear logged /.test(t), t);
    ok('Today: it counts his one feed, not hers as well', /\ba feed\b/.test(t) && !/\d feeds/.test(t), t);
    ok('Today: and her own feed is not credited back to her', !/Mama Bear/.test(t), t);
  }

  console.log('\n9. the first open says whose entries it is counting');
  {
    /* No away anchor yet, so the card covers today. "Today so far · 1 feed" read as the day's total
       while she had logged four herself, which looks like her entries were lost. */
    const evs = [{ id: 'p1', type: 'feed', babyId: 'b1', method: 'bottle', amount: 120, unit: 'ml', time: now - 5 * HOUR, authorId: 'uidPapa' }];
    for (let i = 0; i < 4; i++) evs.push({ id: 'm' + i, type: 'feed', babyId: 'b1', method: 'bottle', amount: 90, unit: 'ml', time: now - (i + 0.5) * HOUR, authorId: 'local' });
    await load(seed({ events: evs }));
    const r = await page.evaluate(() => {
      window.LL = { auth: { currentUser: { uid: 'local' } }, members: { local: 'owner', uidPapa: 'caregiver' },
        memberInfo: { local: { name: 'Maya', relationship: 'Mama Bear' }, uidPapa: { name: 'Sam', relationship: 'Papa Bear' } } };
      return awayRecap().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    });
    ok('the card appears, credited to Papa', /Papa Bear/.test(r) && /\b1 feed\b/.test(r), r);
    ok('and its heading does not promise the whole day', /from your circle/i.test(r) && !/today so far/i.test(r), r);
    const t = await said();
    ok('Today: the sentence appears, credited to Papa', /Papa Bear logged a feed\b/.test(t), t);
    // No "from your circle" here: the sentence says whose by name, straight after "Today".
    ok('Today: and it does not promise the whole day', t === 'Today, Papa Bear logged a feed.', t);
  }

  ok('no page errors throughout', errs.length === 0, errs.slice(0, 3));
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'UNDO-AWAY: FAIL' : 'UNDO-AWAY: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
