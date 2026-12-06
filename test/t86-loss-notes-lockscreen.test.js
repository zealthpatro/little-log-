#!/usr/bin/env node
/* T86 (UX flow audit, 6 Dec 2026): two P1s, one gate.
 *
 * 1. Closing a pregnancy whose only saved things were her private notes about how she felt
 *    (moodLog) offered one button, "Close and clear everything", with no keep choice and no
 *    "can't be undone" line, and that button deleted the notes. confirmEndPregnancy counted
 *    photos, journey cards and the trying record as keepable, never moodLog, even though
 *    endPregnancy(true) already archives moodLog for the owner.
 * 2. checkMedReminders raised an OS Notification titled "Medicine due" whose body named the
 *    medicine and the dose ("Vitamin D drops · 1 drop is due"). An OS notification can sit on the
 *    lock screen, and R1/C7 says the lock screen names no medicine, no dose and no person.
 *
 * Sections:
 *   A. moodLog only, her own record: the sheet offers keep, names the notes, says clearing can't
 *      be undone; tapping keep archives the notes.
 *   B. nothing keepable: the clear button still says it can't be undone.
 *   C. a record that is not hers (ownerUid names someone else, owner check forced open): the sheet
 *      does not promise to keep notes that endPregnancy will not archive for this viewer.
 *   D. a due medicine with notifications granted: the OS notification carries no medicine name,
 *      dose or unit, title "Cubby", the tag is kept, and the in-app toast still names the medicine.
 *   D-companion: the same matcher, fed the old title and body, flags them. Section D asserts an
 *      ABSENCE, so this proves the matcher can see the thing it reports missing.
 *
 * SCOPE: local mode (?e2e=1, cubby-quick-uid=local, window.LL injected by hand), the same harness
 * shape as tools/preg_archive_check.js. Firestore, rules and the server push are not exercised.
 * Clock pinned to 2 Dec 2026 10:00 local, day and hour (no month boundary).
 *
 *   PORT=9547 node tools/serve.js &
 *   node test/t86-loss-notes-lockscreen.test.js http://localhost:9547
 */
const puppeteer = require(__dirname + '/../tools/node_modules/puppeteer-core');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:9547';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400000;
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

const CLOCK = new Date(2026, 11, 2, 10, 0, 0, 0).getTime();
const OFFSET = CLOCK - Date.now();
const now = CLOCK;
const MAYA = 'uidMaya', SAM = 'uidSam';

const MOOD = [
  { id: 'n1', at: now - 20 * DAY, mood: 'low', note: 'A heavy day, told Sam how I felt' },
  { id: 'n2', at: now - 12 * DAY, mood: 'ok', note: 'Walked by the river' },
  { id: 'n3', at: now - 3 * DAY, mood: 'calm', note: 'Slept better' },
];
const preg = (over) => Object.assign({
  id: 'p1', ownerUid: MAYA, stage: 'expecting',
  dueDate: now + 180 * DAY, lmp: now - 100 * DAY, country: 'uk', cycleLen: 28,
  careTeam: [], appts: [], symptoms: [], weights: [], bp: [], kicks: [], contractions: [], bag: [],
  moments: [], journey: { saved: {} }, conditions: {}, glucose: [], urine: [], supplements: [],
  supplementLog: [], nausea: [], moodLog: [], createdAt: now - 100 * DAY,
}, over || {});
const SETTINGS = { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, log: 1, album: 1, health: 1, welcome: 1 } };
const pregSeed = (p) => ({ babies: [], activeBabyId: null, events: [], illnesses: [], notes: [], settings: SETTINGS,
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, pregnancy: p, pregnancyArchive: [] });

const MED = { id: 'med1', babyId: 'b1', name: 'Vitamin D drops', dose: '1', unit: 'drop',
  pattern: { type: 'daily', times: ['08:00'] }, remind: true, active: true, createdAt: now - 5 * DAY };
const babySeed = () => ({
  babies: [{ id: 'b1', name: 'Bo', birth: now - 60 * DAY, sex: 'M', routines: [], doctors: [], allergies: [] }],
  activeBabyId: 'b1', events: [], illnesses: [], notes: [], settings: SETTINGS,
  timers: {}, milestones: [], meds: [MED], photos: [], vaccines: {}, pregnancy: null, pregnancyArchive: [],
});

/* The lock-screen matcher. Whole tokens, case-insensitive: the medicine's name words, its dose with
   its unit, and the old "Medicine due" label. Anything here on an OS notification is a leak. */
const LEAKS = [/\bvitamin\b/i, /\bdrops?\b/i, /\b1\s*drop\b/i, /\bmedicine\b/i, /\bdose\b/i, /\bBo\b/];
const leaks = (s) => LEAKS.filter((r) => r.test(s || '')).map(String);

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.evaluateOnNewDocument((shift) => {
    const R = Date;
    function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
    D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
    window.Date = D;
    /* Notifications granted, every construction captured. Installed before boot so the app sees it. */
    window.__notes = [];
    function N(title, opts) { window.__notes.push({ title: title, body: (opts || {}).body || '', tag: (opts || {}).tag || '' }); }
    N.permission = 'granted'; N.requestPermission = () => Promise.resolve('granted');
    window.Notification = N;
  }, OFFSET);
  await page.setViewport({ width: 390, height: 844 });
  const cdp = await page.createCDPSession();
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
  const ver = await page.evaluate(() => fetch('sw.js').then((r) => r.text()).then((t) => (t.match(/little-log-v\d+/) || [''])[0]));
  console.log('  [checkout] ' + BASE + ' serves ' + ver);
  await page.evaluate(() => localStorage.setItem('cubby-quick-uid', 'local'));

  const attachLL = (w, forceOwner) => page.evaluate((w, forceOwner) => {
    window.LL = window.LL || {};
    window.LL.auth = { currentUser: { uid: w } };
    window.LL.members = {}; window.LL.members[w] = 'owner';
    window.LL.pregIsOwner = function () {
      if (forceOwner) return true;
      var u = window.LL.auth.currentUser; if (!u) return true;
      var p = state.pregnancy; if (!p) return true;
      if (p.ownerUid && p.ownerUid !== 'local') return p.ownerUid === u.uid;
      return true;
    };
    window.LL.matIsOwner = window.LL.pregIsOwner;
    window.LL.matCanRead = function () { return true; };
    window.LL.pregJourneyShared = function () { return []; };
    window.__toasts = []; window.toast = function (m) { window.__toasts.push(m); };
  }, w, !!forceOwner);
  const load = async (s, who, forceOwner) => {
    await page.evaluate((x) => localStorage.setItem('little-log-v1', JSON.stringify(x)), s);
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(1200);
    await attachLL(who || MAYA, forceOwner);
  };
  const sheet = () => page.evaluate(() => {
    var s = document.querySelector('#sheet.show');
    return {
      open: !!s,
      txt: s ? (s.innerText || '').replace(/\s+/g, ' ').trim() : '',
      buttons: s ? [].slice.call(s.querySelectorAll('button')).map(function (b) { return { t: (b.innerText || '').trim(), on: b.getAttribute('onclick') || '' }; }) : [],
    };
  });

  console.log('\nA. her private notes are the only thing saved');
  {
    await load(pregSeed(preg({ moodLog: MOOD })));
    await page.evaluate(() => confirmEndPregnancy());
    await sleep(400);
    const s = await sheet();
    const keep = s.buttons.find((b) => /endPregnancy\(true\)/.test(b.on));
    const clear = s.buttons.find((b) => /endPregnancy\(false\)/.test(b.on));
    ok('the closing sheet opens', s.open, s.txt.slice(0, 80));
    ok('a keep button is offered', !!keep, s.buttons);
    ok('the sheet names the notes ("your private notes about how you felt")', /private notes about how you felt/i.test(s.txt), s.txt);
    /* Nothing shows archived notes after a loss and Remove leaves them, so the card must not say she
       can open or remove them; it may only say they stay hers and come back when she tracks again. */
    ok('it promises only what is true of notes (no "until you choose to remove")', !/until you choose to remove/i.test(s.txt) && /come back if you start tracking again/i.test(s.txt), s.txt);
    ok('clearing says it can\'t be undone', /can't be undone/i.test(s.txt), s.txt);
    ok('keep is the primary button, clear is not', !!keep && !!clear && s.buttons.indexOf(keep) < s.buttons.indexOf(clear), s.buttons.map((b) => b.t));
    if (keep) {
      await page.evaluate(() => { var b = [].slice.call(document.querySelectorAll('#sheet.show button')).find(function (x) { return /endPregnancy\(true\)/.test(x.getAttribute('onclick') || ''); }); b.click(); });
      await sleep(600);
      const arch = await page.evaluate(() => (state.pregnancyArchive || [])[0] || null);
      ok('keeping archives all three notes', !!(arch && arch.moodLog && arch.moodLog.length === 3), arch && arch.moodLog);
    } else ok('keeping archives all three notes', false, 'no keep button to tap');
  }

  console.log('\nA2. notes alongside a scan photo');
  {
    await load(pregSeed(preg({ moodLog: MOOD, moments: [{ id: 'm1', week: 12, at: now - 40 * DAY, note: 'First scan', photoId: null }] })));
    await page.evaluate(() => confirmEndPregnancy());
    await sleep(400);
    const s = await sheet();
    ok('both are named: the photo as a keepsake, the notes in their own sentence', /your scan or photo stays saved/i.test(s.txt) && /private notes about how you felt stay with you/i.test(s.txt), s.txt);
    ok('the wording is not the photo-only wording', !/Keep my memory\b/.test(s.txt), s.buttons.map((b) => b.t));
  }

  console.log('\nB. nothing keepable at all');
  {
    await load(pregSeed(preg()));
    await page.evaluate(() => confirmEndPregnancy());
    await sleep(400);
    const s = await sheet();
    ok('no keep button when there is nothing to keep', !s.buttons.some((b) => /endPregnancy\(true\)/.test(b.on)), s.buttons);
    ok('the clear button still says it can\'t be undone', /can't be undone/i.test(s.txt), s.txt);
  }

  console.log('\nC. a record that is not the viewer\'s');
  {
    await load(pregSeed(preg({ ownerUid: SAM, moodLog: MOOD, periods: [now - 120 * DAY], observations: [{ id: 'o1', at: now - 110 * DAY, tags: ['tired'] }] })), MAYA, true);
    await page.evaluate(() => confirmEndPregnancy());
    await sleep(400);
    const s = await sheet();
    ok('the sheet does not promise to keep notes it will not archive for this viewer', s.open && !/how you felt/i.test(s.txt), s.txt);
    ok('nor the trying dates, which endPregnancy also keeps only for her', s.open && !/while trying/i.test(s.txt), s.txt);
  }

  console.log('\nD. a due medicine with notifications allowed');
  {
    await load(babySeed());
    await page.evaluate(() => { window.__notes.length = 0; window._medAlertFloorAt = 0; try { _medAlertFloorAt = 0; } catch (e) {} checkMedReminders(); });
    await sleep(300);
    const r = await page.evaluate(() => ({ notes: window.__notes.slice(), toasts: (window.__toasts || []).slice() }));
    const n = r.notes[0];
    ok('one OS notification is raised', r.notes.length === 1, r.notes);
    ok('its title is "Cubby"', !!n && n.title === 'Cubby', n);
    ok('it names no medicine, dose, unit or child', !!n && leaks(n.title + ' ' + n.body).length === 0, n && leaks(n.title + ' ' + n.body));
    ok('its body is the agreed line', !!n && n.body === 'You have a reminder. Open Cubby to see it.', n);
    ok('the tag is kept, so repeats replace rather than stack', !!n && n.tag === 'cubby-med-due', n);
    ok('the in-app toast still names the medicine', r.toasts.some((t) => /Vitamin D drops/.test(t)), r.toasts);
  }

  console.log('\nD-companion. the matcher sees the old leak');
  {
    const old = 'Medicine due Vitamin D drops · 1 drop is due';
    ok('COMPANION: the old title and body are flagged', leaks(old).length >= 3, leaks(old));
    ok('COMPANION: a multi-child body naming Bo is flagged', leaks('Bo · Vitamin D drops · 1 drop is due').indexOf(String(/\bBo\b/)) >= 0);
  }

  ok('the page threw nothing while we drove it', errs.length === 0, errs);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('T86-LOSS-NOTES-LOCKSCREEN: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
