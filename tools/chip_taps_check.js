#!/usr/bin/env node
/* The chip rail, tapped for real (tools/chip_check.js holds its markup; this holds what a tap does).
 *
 * The Health log sheets' chips were inline onclick strings until 6 Dec 2026, one of them carrying a doctor's
 * id, which any member of the circle writes. They are chipRow now, and each tap reaches its handler through
 * the one listener on the document. A static gate can prove the markup names the right action; only a tap
 * in the real page proves the value lands in the draft the sheet saves.
 *
 *   A. Symptom: tapping a symptom makes it the draft's symptom and the one chosen chip.
 *   B. Doctor type: the same for the type of a new doctor.
 *   C. Visit: a reason; a doctor (and a second tap lets it go); New doctor opens its form and lets go of
 *      the doctor; a doctor again closes the form.
 *   D. Today I noticed: tags add and come off in the order she taps them.
 *   E. A doctor id written with quotes, angle brackets and an ampersand reaches the draft exactly.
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
    doctors: [{ id: 'd1', name: 'Dr. O\'Neil & Co', role: 'Pediatrician' }, { id: 'd2', name: 'Dr. Asha Rao', role: 'Dentist' }] }],
  activeBabyId: 'b1', events: [], illnesses: [],
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, log: 1, album: 1, health: 1, welcome: 1 } },
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, notes: [], pregnancy: null,
};

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], downloadBehavior: downloadBehavior() });
  const errs = [];
  const p = await b.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await p.evaluateOnNewDocument(pin, T0);
  await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
  await p.evaluate((s) => { localStorage.clear(); localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local'); }, seed);
  await p.reload({ waitUntil: 'networkidle2' }); await sleep(900);

  // A real tap on a real chip in the open sheet, found by the words a parent reads.
  const tap = async (text, rail) => {
    const r = await p.evaluate((t, k) => {
      const rows = [...document.querySelectorAll('#sheet .chip-row')];
      const pool = k === undefined ? [...document.querySelectorAll('#sheet .chip')] : [...(rows[k] || document.createElement('i')).querySelectorAll('.chip')];
      const el = pool.find((n) => n.textContent.trim() === t); if (!el) return false; el.click(); return true;
    }, text, rail);
    await sleep(250); return r;
  };
  const chosen = (rail) => p.evaluate((k) => {
    const row = document.querySelectorAll('#sheet .chip-row')[k];
    return row ? [...row.querySelectorAll('.chip.sel')].map((n) => n.textContent.trim()) : null;
  }, rail);
  const val = (js) => p.evaluate((j) => JSON.parse(JSON.stringify(eval(j))), js);

  try {
    console.log('\nA. symptom');
    {
      await p.evaluate(() => openSymptom()); await sleep(300);
      const pick = await val('SYMPTOMS.filter((s) => s !== symptomDraft.symptom)[1]');   // one that is not already chosen
      ok('before the tap the draft holds the default, not the one about to be tapped', (await val('symptomDraft.symptom')) !== pick && !(await chosen(0)).includes(pick), await val('symptomDraft'));
      ok(`"${pick}" is tapped`, await tap(pick, 0));
      ok('it is the draft\'s symptom', (await val('symptomDraft.symptom')) === pick, await val('symptomDraft'));
      ok('and the one chosen chip', JSON.stringify(await chosen(0)) === JSON.stringify([pick]), await chosen(0));
    }
    console.log('\nB. doctor type');
    {
      await p.evaluate(() => { closeSheet(); openDoctorEdit(); }); await sleep(300);
      const pick = await val('DOCTOR_ROLES.filter((r) => r !== docDraft.role)[2]');
      ok('before the tap the draft\'s type is another', (await val('docDraft.role')) !== pick, await val('docDraft.role'));
      ok(`"${pick}" is tapped`, await tap(pick, 0));
      ok('it is the draft\'s type, and the one chosen chip', (await val('docDraft.role')) === pick && JSON.stringify(await chosen(0)) === JSON.stringify([pick]), { role: await val('docDraft.role'), sel: await chosen(0) });
    }
    console.log('\nC. visit: reason, doctor, New doctor');
    {
      await p.evaluate(() => { closeSheet(); openVisit(); }); await sleep(300);
      const reason = await val('VISIT_REASONS.filter((r) => r !== visitDraft.reason)[0]');
      const doc = await val('activeBaby().doctors[0]');
      ok('before: another reason, no doctor, no form', (await val('visitDraft.reason')) !== reason && (await val('visitDraft.doctorId')) === '' && !(await val('visitDraft.addingDoctor')), await val('visitDraft'));
      ok(`"${reason}" is tapped`, await tap(reason, 0));
      ok('it is the visit\'s reason', (await val('visitDraft.reason')) === reason, await val('visitDraft.reason'));
      ok(`"${doc.name}" is tapped`, await tap(doc.name, 1));
      ok('the visit is with that doctor, by the id the household wrote', (await val('visitDraft.doctorId')) === doc.id && JSON.stringify(await chosen(1)) === JSON.stringify([doc.name]), { id: await val('visitDraft.doctorId'), want: doc.id, sel: await chosen(1) });
      await tap(doc.name, 1);
      ok('a second tap lets the doctor go', (await val('visitDraft.doctorId')) === '' && (await chosen(1)).length === 0, await val('visitDraft.doctorId'));
      await tap(doc.name, 1);
      ok('"New doctor" is tapped', await tap('New doctor', 1));
      ok('its form opens and the doctor is let go', (await val('visitDraft.addingDoctor')) === true && (await val('visitDraft.doctorId')) === '' && (await p.evaluate(() => !!document.getElementById('nvName'))), await val('visitDraft'));
      await tap(doc.name, 1);
      ok('a doctor again closes the form', (await val('visitDraft.addingDoctor')) === false && (await val('visitDraft.doctorId')) === doc.id && !(await p.evaluate(() => !!document.getElementById('nvName'))), await val('visitDraft'));
    }
    console.log('\nD. today I noticed');
    {
      await p.evaluate(() => { closeSheet(); openObservation(); }); await sleep(300);
      const [a, , c] = await val('OBS_CHIPS.slice(0,3)');
      ok('before: no tags', JSON.stringify(await val('obsDraft.tags')) === '[]', await val('obsDraft.tags'));
      await tap(a); await tap(c);
      ok('two taps add two tags, in her order', JSON.stringify(await val('obsDraft.tags')) === JSON.stringify([a, c]), await val('obsDraft.tags'));
      await tap(a);
      ok('tapping the first again takes it off', JSON.stringify(await val('obsDraft.tags')) === JSON.stringify([c]) && JSON.stringify(await chosen(0)) === JSON.stringify([c]), { tags: await val('obsDraft.tags'), sel: await chosen(0) });
    }
    console.log('\nE. a doctor id with quotes, brackets and an ampersand');
    {
      await p.evaluate((h) => { closeSheet(); activeBaby().doctors[1].id = h; openVisit(); }, HOSTILE); await sleep(300);
      ok('before: no doctor', (await val('visitDraft.doctorId')) === '');
      ok('"Dr. Asha Rao" is tapped', await tap('Dr. Asha Rao', 1));
      ok('the id reaches the draft exactly as written', (await val('visitDraft.doctorId')) === HOSTILE, await val('visitDraft.doctorId'));
    }
    ok('no page error', errs.length === 0, errs);
  } finally { await b.close(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(fail ? 'CHIP-TAPS: FAIL' : 'CHIP-TAPS: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
