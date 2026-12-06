#!/usr/bin/env node
/* The chip rail, tapped for real (tools/chip_check.js holds its markup; this holds what a tap does).
 *
 * The Health log sheets' chips were inline onclick strings until 6 Dec 2026, one of them carrying a doctor's
 * id, which any member of the circle writes. They are chipRow now, and each tap reaches its handler through
 * the one listener on the document. A static gate can prove the markup names the right action; only a tap
 * in the real page proves the value lands in the draft the sheet saves, and that the rail then shows it.
 *
 * One rule holds after every tap (the skeptic, 6 Dec 2026: the first cut read the draft and never the rail,
 * so a reason that never lit up, a New doctor that could not close, a list cut short and a rail that ran off
 * the screen all passed): each rail draws every choice its list holds, in order, lights exactly the ones the
 * draft holds, and fits the width of a 320px phone without scrolling sideways.
 *
 *   A. Symptom: tapping a symptom makes it the draft's symptom and the one chosen chip.
 *   B. Doctor type: the same for the type of a new doctor.
 *   C. Visit: a reason; a doctor (and a second tap lets it go); New doctor opens its form and lets go of
 *      the doctor, and a second tap closes it; a doctor again closes the form; a doctor saved with only
 *      a type is shown, and chosen, by that type.
 *   D. Today I noticed: tags add and come off in the order she taps them.
 *   E. A doctor id written with quotes, angle brackets and an ampersand reaches the draft exactly, and a
 *      second tap lets her go. An id that is not a string or a number (a hand-edited or broken record)
 *      is never taken into the draft.
 * Taps are a finger on the chip's centre (page.touchscreen), after checking the chip is what is on top
 * there: el.click() would skip hit-testing, and a rail nobody can touch would pass.
 * Each step first reads the state it is about to change, so a tap that did nothing cannot pass.
 * The clock is pinned to a fixed day and hour. Fictional baby (Wren).
 *
 *   node tools/chip_taps_check.js http://127.0.0.1:PORT
 */
'use strict';
const puppeteer = require('puppeteer-core');
const { downloadBehavior } = require('./gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:8080';
const DAY = 86400000;
const T0 = new Date(2026, 10, 18, 10, 10, 0).getTime();   // a Wednesday mid-month, mid-morning
const HOSTILE = 'd\'1"<x>&amp;';
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pin(t0) {
  const R = Date, shift = t0 - R.now();
  function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
  D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
  window.Date = D;
}
const seed = {
  babies: [{ id: 'b1', name: 'Wren', birth: T0 - 40 * DAY, sex: 'F', routines: [], allergies: [],
    doctors: [{ id: 'd1', name: 'Dr. O\'Neil & Co', role: 'Pediatrician' }, { id: 'd2', name: 'Dr. Asha Rao', role: 'Dentist' },
      { id: 'd3', role: 'Midwife' }] }],   // d3 was saved with a type and no name
  activeBabyId: 'b1', events: [], illnesses: [],
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, log: 1, album: 1, health: 1, welcome: 1 } },
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, notes: [], pregnancy: null,
};

/* What each open sheet's rails must draw, said from the lists and the draft alone (never from the call
   site, which is the thing under test). A doctor reads as her name, else her type. */
const WANT = {
  symptom: () => [{ all: SYMPTOMS.slice(), sel: [symptomDraft.symptom].filter((s) => SYMPTOMS.includes(s)) }],
  doctor: () => [{ all: DOCTOR_ROLES.slice(), sel: [docDraft.role].filter((r) => DOCTOR_ROLES.includes(r)) }],
  visit: () => {
    const docs = activeBaby().doctors || [], label = (dc) => dc.name || dc.role || 'Doctor';
    return [{ all: VISIT_REASONS.slice(), sel: [visitDraft.reason].filter((r) => VISIT_REASONS.includes(r)) },
      { all: docs.map(label).concat(['New doctor']),
        sel: docs.filter((dc) => visitDraft.doctorId !== '' && dc.id === visitDraft.doctorId).map(label).concat(visitDraft.addingDoctor ? ['New doctor'] : []) }];
  },
  obs: () => [{ all: OBS_CHIPS.slice(), sel: OBS_CHIPS.filter((c) => obsDraft.tags.includes(c)) }],
};

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], downloadBehavior: downloadBehavior() });
  const errs = [];
  const p = await b.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.setViewport({ width: 320, height: 720, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await p.evaluateOnNewDocument(pin, T0);
  await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
  await p.evaluate((s) => { localStorage.clear(); localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local'); }, seed);
  await p.reload({ waitUntil: 'networkidle2' });
  await p.waitForFunction(() => !document.getElementById('cubbySplash'), { timeout: 30000 });
  await sleep(500);

  // A finger on a real chip in the open sheet, found by the words a parent reads. 'covered' if something
  // else is on top at its centre, false if there is no such chip.
  const tap = async (text, rail) => {
    const pt = await p.evaluate((t, k) => {
      const rows = [...document.querySelectorAll('#sheet .chip-row')];
      const pool = k === undefined ? [...document.querySelectorAll('#sheet .chip')] : [...(rows[k] || document.createElement('i')).querySelectorAll('.chip')];
      const el = pool.find((n) => n.textContent.trim() === t); if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
      return { x, y, onTop: !!hit && (hit === el || el.contains(hit)) };
    }, text, rail);
    if (!pt) return false;
    await p.touchscreen.tap(pt.x, pt.y);
    await sleep(250);
    return pt.onTop ? true : 'covered';
  };
  const chosen = (rail) => p.evaluate((k) => {
    const row = document.querySelectorAll('#sheet .chip-row')[k];
    return row ? [...row.querySelectorAll('.chip.sel')].map((n) => n.textContent.trim()) : null;
  }, rail);
  const val = (js) => p.evaluate((j) => JSON.parse(JSON.stringify(eval(j))), js);
  // The rule: the rails on screen are the rails the draft says, all of them, and each fits.
  const agrees = async (sheet, when) => {
    const got = await p.evaluate(() => [...document.querySelectorAll('#sheet .chip-row')].map((row) => ({
      all: [...row.querySelectorAll('.chip')].map((n) => n.textContent.trim()),
      sel: [...row.querySelectorAll('.chip.sel')].map((n) => n.textContent.trim()),
      over: row.scrollWidth - row.clientWidth,
    })));
    const want = await p.evaluate((src) => (0, eval)('(' + src + ')')(), WANT[sheet].toString());
    const same = got.length === want.length && want.every((w, i) => JSON.stringify(w.all) === JSON.stringify(got[i].all) && JSON.stringify(w.sel) === JSON.stringify(got[i].sel));
    ok(`  the rail${want.length > 1 ? 's' : ''} show${want.length > 1 ? '' : 's'} every choice and light${want.length > 1 ? '' : 's'} what the draft holds (${when})`, same,
      { got: got.map((g) => ({ n: g.all.length, sel: g.sel })), want: want.map((w) => ({ n: w.all.length, sel: w.sel })) });
    ok(`  and fit${want.length > 1 ? '' : 's'} a 320px phone, nothing off the side (${when})`, got.length > 0 && got.every((g) => g.over <= 1), got.map((g) => g.over));
  };

  try {
    console.log('\nA. symptom');
    {
      await p.evaluate(() => openSymptom()); await sleep(300);
      await agrees('symptom', 'as it opens');
      const pick = await val('SYMPTOMS.filter((s) => s !== symptomDraft.symptom)[1]');   // one that is not already chosen
      ok('before the tap the draft holds the default, not the one about to be tapped', (await val('symptomDraft.symptom')) !== pick && !(await chosen(0)).includes(pick), await val('symptomDraft'));
      ok(`"${pick}" is tapped`, (await tap(pick, 0)) === true);
      ok('it is the draft\'s symptom', (await val('symptomDraft.symptom')) === pick, await val('symptomDraft'));
      await agrees('symptom', 'after the tap');
      const last = await val('SYMPTOMS[SYMPTOMS.length - 1]');
      ok(`the last symptom, "${last}", is tapped too (the end of the list is reachable)`, (await tap(last, 0)) === true);
      ok('and it is the draft\'s symptom', (await val('symptomDraft.symptom')) === last, await val('symptomDraft.symptom'));
    }
    console.log('\nB. doctor type');
    {
      await p.evaluate(() => { closeSheet(); openDoctorEdit(); }); await sleep(300);
      await agrees('doctor', 'as it opens');
      const pick = await val('DOCTOR_ROLES.filter((r) => r !== docDraft.role)[2]');
      ok('before the tap the draft\'s type is another', (await val('docDraft.role')) !== pick, await val('docDraft.role'));
      ok(`"${pick}" is tapped`, (await tap(pick, 0)) === true);
      ok('it is the draft\'s type', (await val('docDraft.role')) === pick, await val('docDraft.role'));
      await agrees('doctor', 'after the tap');
    }
    console.log('\nC. visit: reason, doctor, New doctor');
    {
      await p.evaluate(() => { closeSheet(); openVisit(); }); await sleep(300);
      await agrees('visit', 'as it opens');
      ok('"New doctor" carries its plus', await p.evaluate(() => { const rows = document.querySelectorAll('#sheet .chip-row'), c = rows[1] && [...rows[1].querySelectorAll('.chip')].pop();
        return !!c && c.textContent.trim() === 'New doctor' && !!c.querySelector('svg'); }));
      const reason = await val('VISIT_REASONS.filter((r) => r !== visitDraft.reason)[0]');
      const doc = await val('activeBaby().doctors[0]');
      ok('before: another reason, no doctor, no form', (await val('visitDraft.reason')) !== reason && (await val('visitDraft.doctorId')) === '' && !(await val('visitDraft.addingDoctor')), await val('visitDraft'));
      ok(`"${reason}" is tapped`, (await tap(reason, 0)) === true);
      ok('it is the visit\'s reason', (await val('visitDraft.reason')) === reason, await val('visitDraft.reason'));
      await agrees('visit', 'a reason tapped');
      ok(`"${doc.name}" is tapped`, (await tap(doc.name, 1)) === true);
      ok('the visit is with that doctor, by the id the household wrote', (await val('visitDraft.doctorId')) === doc.id, { id: await val('visitDraft.doctorId'), want: doc.id });
      await agrees('visit', 'a doctor tapped');
      await tap(doc.name, 1);
      ok('a second tap lets the doctor go', (await val('visitDraft.doctorId')) === '', await val('visitDraft.doctorId'));
      await agrees('visit', 'the doctor tapped again');
      await tap(doc.name, 1);
      ok('"New doctor" is tapped', (await tap('New doctor', 1)) === true);
      ok('its form opens and the doctor is let go', (await val('visitDraft.addingDoctor')) === true && (await val('visitDraft.doctorId')) === '' && (await p.evaluate(() => !!document.getElementById('nvName'))), await val('visitDraft'));
      await agrees('visit', 'New doctor tapped');
      ok('"New doctor" is tapped a second time', (await tap('New doctor', 1)) === true);
      ok('and its form closes', (await val('visitDraft.addingDoctor')) === false && !(await p.evaluate(() => !!document.getElementById('nvName'))), await val('visitDraft'));
      await agrees('visit', 'New doctor tapped again');
      await tap('New doctor', 1);
      await tap(doc.name, 1);
      ok('with the form open, a doctor closes it and is chosen', (await val('visitDraft.addingDoctor')) === false && (await val('visitDraft.doctorId')) === doc.id && !(await p.evaluate(() => !!document.getElementById('nvName'))), await val('visitDraft'));
      await agrees('visit', 'a doctor tapped from the form');
      ok('the doctor saved with only a type shows as "Midwife", and is tapped', (await tap('Midwife', 1)) === true);
      ok('the visit is with her', (await val('visitDraft.doctorId')) === 'd3', await val('visitDraft.doctorId'));
      await agrees('visit', 'the type-only doctor tapped');
    }
    console.log('\nD. today I noticed');
    {
      await p.evaluate(() => { closeSheet(); openObservation(); }); await sleep(300);
      await agrees('obs', 'as it opens');
      const [a, , c] = await val('OBS_CHIPS.slice(0,3)');
      ok('before: no tags', JSON.stringify(await val('obsDraft.tags')) === '[]', await val('obsDraft.tags'));
      await tap(a); await tap(c);
      ok('two taps add two tags, in her order', JSON.stringify(await val('obsDraft.tags')) === JSON.stringify([a, c]), await val('obsDraft.tags'));
      await agrees('obs', 'two tags tapped');
      await tap(a);
      ok('tapping the first again takes it off', JSON.stringify(await val('obsDraft.tags')) === JSON.stringify([c]), await val('obsDraft.tags'));
      await agrees('obs', 'one taken off');
      const last = await val('OBS_CHIPS[OBS_CHIPS.length - 1]');
      ok(`the last tag, "${last}", is tapped (the end of the list is reachable)`, (await tap(last)) === true && (await val('obsDraft.tags')).includes(last), await val('obsDraft.tags'));
    }
    console.log('\nE. doctor ids nobody should trust');
    {
      await p.evaluate((h) => { closeSheet(); activeBaby().doctors[1].id = h; openVisit(); }, HOSTILE); await sleep(300);
      ok('before: no doctor', (await val('visitDraft.doctorId')) === '');
      ok('"Dr. Asha Rao" is tapped', (await tap('Dr. Asha Rao', 1)) === true);
      ok('her id, quotes, brackets and ampersand, reaches the draft exactly as written', (await val('visitDraft.doctorId')) === HOSTILE, await val('visitDraft.doctorId'));
      await agrees('visit', 'the hostile id tapped');
      await tap('Dr. Asha Rao', 1);
      ok('and a second tap lets her go (the same id compared, whatever is in it)', (await val('visitDraft.doctorId')) === '', await val('visitDraft.doctorId'));
      await p.evaluate(() => { closeSheet(); activeBaby().doctors[2].id = { x: 1 }; openVisit(); }); await sleep(300);
      ok('before: no doctor', (await val('visitDraft.doctorId')) === '');
      await tap('Midwife', 1);
      ok('an id that is an object is never taken into the draft (it would be written into the shared visit)',
        (await val('typeof visitDraft.doctorId')) === 'string' && (await val('visitDraft.doctorId')) === '', await val('visitDraft.doctorId'));
      // The companion: the same tap on a doctor with a good id does land, so "nothing taken" is the guard.
      ok('(and the same tap on a doctor with a good id does land)', (await tap('Dr. O\'Neil & Co', 1)) === true && (await val('visitDraft.doctorId')) === 'd1', await val('visitDraft.doctorId'));
    }
    ok('no page error', errs.length === 0, errs);
  } finally { await b.close(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(fail ? 'CHIP-TAPS: FAIL' : 'CHIP-TAPS: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
