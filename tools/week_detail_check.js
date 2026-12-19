#!/usr/bin/env node
/* WEEK DETAIL: what's developing and how she might be feeling, every line sourced, none after a loss.
 *
 * Founder, 28-29 Nov 2026: the week sheets say what is developing and how she might be feeling, with
 * cravings, "biologically sound", only from named official sources (docs/HEALTH-COPY-RULES.md), never
 * after a loss. PREG.detail(week) holds 2 or 3 lines of each for weeks 4 to 41, every line carrying
 * its own source key; PREG.detailSource(key) turns a key into the NHS page it came from.
 *
 * 1. The words (no browser): every week 4 to 41 has 2 or 3 lines of each; every line names a source
 *    that resolves to an official https host; no line names a person ("you", "she"), so carrier and
 *    partner read the same words; no em-dash; no survival line at week 24 (founder, 29 Nov).
 *    Plants: a line with no source, an unofficial source, a line that says "you".
 * 2. The approved text lock: the words' sha256 must equal the hash for 'app-week-detail' in
 *    docs/text-locks.json, so any edit to an approved line fails here until the lock is updated on
 *    purpose. `node tools/week_detail_check.js --hash` prints the hash. The lock file holds the hash only.
 *    Plants: one changed word, an extra field in the lock file.
 * 3. The sheets in the app, and Home's two week cards that lead into them: the size sheet, "Baby this week" and "You this week" show exactly these
 *    lines, the cravings card from week 5 only, the NHS link for the week, the health caution word for
 *    word, "the baby" on the friendly-size card; her partner reads "How Maya might be feeling".
 * 4. After a loss, nothing: openWeekDetail opens no sheet during loss holding, in the sync race too.
 *    Plant: openWeekDetail with its loss guard stripped must open.
 *
 * Runs the app in local mode (cubby-quick-uid=local): a PASS attests to index.html and
 * pregnancy-data.js. It cannot judge whether a line says only what its page says: that is a reading
 * job, done before the lock was set.
 *
 *   node tools/serve.js &   &&   node tools/week_detail_check.js http://localhost:8123
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const SLUG = 'app-week-detail';
const CAUTION = 'In an emergency, call your local emergency number straight away. For anything else, please check with your own doctor before acting on health information, including what you read here. Information online can never replace a doctor who knows you.';

const sandbox = { window: {} };
vm.createContext(sandbox);
const dataSrc = fs.readFileSync(path.join(ROOT, 'app', 'pregnancy-data.js'), 'utf8');
vm.runInContext(dataSrc, sandbox);
const PREG = sandbox.window.PREG;
const WEEKS = []; for (let w = 4; w <= 41; w++) WEEKS.push(w);

/* The exact words the lock covers: every line in order, the cravings line, the caution. Sources are
   not part of the hash; a changed source is caught by section 1. */
const wordsOf = (P) => JSON.stringify({
  weeks: WEEKS.map((w) => { const d = P.detail(w) || {}; return [w, (d.dev || []).map((l) => l.t), (d.feel || []).map((l) => l.t)]; }),
  cravings: P.cravings && P.cravings.t, caution: P.caution,
});
const hashOf = (P) => crypto.createHash('sha256').update(wordsOf(P)).digest('hex');

if (process.argv.includes('--hash')) {
  if (typeof PREG.detail !== 'function') { console.error('no PREG.detail'); process.exit(2); }
  console.log(SLUG + ' ' + hashOf(PREG));
  process.exit(0);
}

const BASE = (process.argv.find((a, i) => i >= 2 && /^https?:/.test(a)) || 'http://localhost:8123').replace(/\/$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(x).slice(0, 240) : '')); } };
const planted = (n, real) => { ok('plant caught: ' + n, real === false, 'the check stayed green on broken code'); };

/* Official hosts, as tools/clinical_lock_check.js lists them (PACK.md's order: NHS first). */
const OFFICIAL = ['nhs.uk', 'nhs.scot', 'nhsinform.scot', 'nice.org.uk', 'gov.uk', 'who.int', 'healthdirect.gov.au', 'hse.ie', 'canada.ca'];
const official = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && OFFICIAL.some((d) => x.hostname === d || x.hostname.endsWith('.' + d)); } catch (e) { return false; } };
const NAMES_A_PERSON = /\b(you|your|yours|she|her|hers)\b/i;

/* ---- 1. the words ------------------------------------------------------------------------------ */
const wordProblems = (P) => {
  const out = [];
  if (typeof P.detail !== 'function') return ['no PREG.detail'];
  for (const w of WEEKS) {
    const d = P.detail(w);
    if (!d) { out.push('week ' + w + ' missing'); continue; }
    for (const k of ['dev', 'feel']) {
      const L = d[k] || [];
      if (L.length < 2 || L.length > 3) out.push('week ' + w + ' ' + k + ' has ' + L.length + ' lines');
      for (const l of L) {
        if (!l || typeof l.t !== 'string' || !l.t.trim()) out.push('week ' + w + ' empty line');
        else {
          if (!official(P.detailSource(l.src))) out.push('week ' + w + ' "' + l.t.slice(0, 30) + '" source ' + l.src);
          if (NAMES_A_PERSON.test(l.t)) out.push('week ' + w + ' names a person: ' + l.t.slice(0, 40));
          if (/[—–]/.test(l.t)) out.push('week ' + w + ' em-dash');
        }
      }
    }
  }
  const c = P.cravings;
  if (!c || !c.t || !(c.src || []).length || !c.src.every((s) => official(P.detailSource(s)))) out.push('cravings line unsourced');
  if (P.caution !== CAUTION) out.push('caution is not word for word');
  if (P.detail(24) && P.detail(24).dev.some((l) => /surviv/i.test(l.t))) out.push('week 24 survival line (left out, founder 29 Nov)');
  return out;
};
console.log('\n1. the words');
const wp = wordProblems(PREG);
ok('every week 4 to 41: 2 or 3 lines each, every line from an official source, no one named, no em-dash, caution word for word', wp.length === 0, wp.slice(0, 5).join('; '));
if (typeof PREG.detail === 'function') {
  const n = WEEKS.reduce((t, w) => t + PREG.detail(w).dev.length + PREG.detail(w).feel.length, 0);
  ok('189 lines in all', n === 189, n);
  const stage = (mut) => Object.assign({}, PREG, { detail: (w) => { const d = JSON.parse(JSON.stringify(PREG.detail(w))); if (w === 12) mut(d); return d; } });
  planted('a line with no source', wordProblems(stage((d) => { d.dev[0].src = ''; })).length === 0);
  planted('a line from an unofficial site', wordProblems(stage((d) => { d.feel[0].src = 'https://example.com/pregnancy'; })).length === 0);
  planted('a line that says "you"', wordProblems(stage((d) => { d.feel[0].t = 'You may feel tired.'; })).length === 0);
}

/* Reduced movements are an emergency at any hour (NHS, your baby's movements: call the midwife or maternity unit
   immediately, do not wait until the next day, even in the middle of the night). Every line from week 16 about
   movements slowing, stopping or changing is this one line, cited to that page, never a softer week-page version
   ("talk to a midwife", "report any change"). Review, 7 Dec 2026. */
const MOVE_LINE = 'If movements slow down, stop or change, call the midwife or maternity unit straight away, even in the middle of the night.';
const MOVE_SRC = 'https://www.nhs.uk/pregnancy/keeping-well/your-babys-movements/';
const isMoveChange = (t) => /\b(movements?|kicks?|moving)\b/i.test(t) && /\b(slows?|slower|stops?|stopped|change|changes|changed|less)\b/i.test(t);
const moveProblems = (P) => {
  const out = [];
  for (const w of WEEKS) {
    if (w < 16) continue;
    const d = P.detail(w);
    for (const l of d.dev.concat(d.feel)) if (isMoveChange(l.t) && (l.t !== MOVE_LINE || P.detailSource(l.src) !== MOVE_SRC)) out.push(w + ': ' + l.t);
  }
  return out;
};
const moveWeeks = (P) => WEEKS.filter((w) => P.detail(w).dev.concat(P.detail(w).feel).some((l) => l.t === MOVE_LINE));
if (typeof PREG.detail === 'function') {
  const mp = moveProblems(PREG);
  ok('every movement line from week 16 is the one urgent line, cited to the NHS movements page', mp.length === 0, mp.slice(0, 4).join(' | '));
  ok('and it is there in weeks 23, 26, 29, 32 and 40', [23, 26, 29, 32, 40].every((w) => moveWeeks(PREG).includes(w)), moveWeeks(PREG));
  const at30 = Object.assign({}, PREG, { detail: (w) => { const d = JSON.parse(JSON.stringify(PREG.detail(w))); if (w === 30) d.feel[0] = { t: 'If kicks slow down, talk to a midwife.', src: 'nhs-week-30' }; return d; } });
  planted('a softer movement line at week 30', moveProblems(at30).length === 0);
  /* Week 37: the NHS week 37 page says "full term"; US guidance (ACOG, SMFM) says early term until 39 weeks. The
     founder chose the NHS label on 7 Dec 2026, knowing the US one differs, so the line follows its cited source.
     Home quotes it as the week's headline (dev[1]). "Early term" is not on any page we cite. */
  const d37 = PREG.detail(37), w37 = d37.dev.concat(d37.feel).map((l) => l.t).join(' ');
  ok('week 37 headline is the NHS label, "Now considered full term.", cited to the week 37 page', !!d37.dev[1] && d37.dev[1].t === 'Now considered full term.' && d37.dev[1].src === 'nhs-week-37', JSON.stringify(d37.dev[1]));
  ok('and week 37 says no "early term", which no cited source says', !/early term/i.test(w37), w37);
}

/* ---- 2. the approved text lock ----------------------------------------------------------------- */
console.log('\n2. the approved text lock');
const lockFile = path.join(ROOT, 'docs', 'text-locks.json');
const lockDoc = fs.existsSync(lockFile) ? JSON.parse(fs.readFileSync(lockFile, 'utf8')) : { locks: [] };
const locked = (doc, hash) => (doc.locks || []).some((l) => l.slug === SLUG && l.sha256 === hash);
const hashOnly = (doc) => (doc.locks || []).every((l) => Object.keys(l).every((k) => k === 'slug' || k === 'sha256'));
if (typeof PREG.detail === 'function') {
  const h = hashOf(PREG);
  console.log('  words hash ' + h);
  ok('the words match the approved text lock (docs/text-locks.json, ' + SLUG + ')', locked(lockDoc, h), 'the words changed: if the change is approved, update the lock with --hash');
  ok('the lock file holds the hash only (slug and sha256)', hashOnly(lockDoc));
  planted('an extra field in the lock file', hashOnly({ locks: [{ slug: SLUG, sha256: h, note: 'x' }] }));
  const changed = Object.assign({}, PREG, { detail: (w) => { const d = JSON.parse(JSON.stringify(PREG.detail(w))); if (w === 30) d.dev[1].t = d.dev[1].t.replace('focus', 'see'); return d; } });
  planted('one changed word still matches the lock', hashOf(changed) === h ? true : locked({ locks: [{ slug: SLUG, sha256: h }] }, hashOf(changed)));
}

(async () => {
  const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
  const dl = require('./gate_downloads');
  const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'], downloadBehavior: dl.downloadBehavior() });
  const errs = [];
  const now = Date.now(), DAY = 86400000, HOUR = 3600000;
  const base = { babies: [], activeBabyId: null, events: [], illnesses: [],
    settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, welcome: 1, log: 1 } },
    timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, notes: [], pregnancy: null };
  const preg = (w) => ({ id: 'p1', stage: 'expecting', dueDate: now + (40 - w) * 7 * DAY - HOUR, appts: [], bp: [], weights: [], periods: [], ownerUid: 'local' });
  const atWeek = (w) => Object.assign({}, base, { pregnancy: preg(w) });
  const race = Object.assign({}, atWeek(24), { lossHolding: { local: { at: now } } });
  const arrive = async (state) => {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    await p.setViewport({ width: 390, height: 844 });
    await p.evaluateOnNewDocument((x) => { localStorage.setItem('cubby-quick-uid', 'local'); localStorage.setItem('little-log-v1', JSON.stringify(x)); }, state);
    await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
    await sleep(2000);
    return p;
  };
  /* What a sheet shows: its lists, headings, cravings, source link and caution. */
  const sheet = (p, kind) => p.evaluate(async (k) => {
    openWeekDetail(k); await new Promise((r) => setTimeout(r, 400));
    const s = document.getElementById('sheet');
    const open = !!(s && s.classList.contains('show'));
    const txt = (sel) => [...(s ? s.querySelectorAll(sel) : [])].map((e) => e.textContent.replace(/\s+/g, ' ').trim());
    const out = { open, dev: txt('.pd-dev li'), feel: txt('.pd-feel li'), feelHead: txt('.pd-feel-head')[0] || '', crave: txt('.pd-crave')[0] || '',
      src: ((s && s.querySelector('.pd-src a')) || {}).href || '', caution: txt('.pd-caution')[0] || '', body: s ? s.innerText.replace(/\s+/g, ' ') : '' };
    if (open) closeSheet();
    await new Promise((r) => setTimeout(r, 300));
    return out;
  }, kind);

  try {
    console.log('\n3. the sheets');
    if (typeof PREG.detail !== 'function') throw new Error('no PREG.detail: nothing to compare the sheets with');
    const p24 = await arrive(atWeek(24));
    const wk = await p24.evaluate(() => pregWeek());
    console.log('  [checkout] ' + BASE + (wk === 24 ? ' boots a pregnancy at week 24. Good.' : ' answered week ' + wk + '.'));
    const d24 = PREG.detail(24);
    const s = await sheet(p24, 'size');
    ok('size sheet, week 24: exactly the developing lines', JSON.stringify(s.dev) === JSON.stringify(d24.dev.map((l) => l.t)), JSON.stringify(s.dev));
    ok('size sheet, week 24: exactly the feeling lines, headed "How you might be feeling"', JSON.stringify(s.feel) === JSON.stringify(d24.feel.map((l) => l.t)) && s.feelHead === 'How you might be feeling', s.feelHead + ' ' + JSON.stringify(s.feel));
    ok('size sheet, week 24: the cravings line', s.crave.includes(PREG.cravings.t), s.crave);
    ok('size sheet, week 24: links its NHS page', s.src === PREG.detailSource('nhs-week-24'), s.src);
    ok('size sheet, week 24: the health caution, word for word', s.caution === CAUTION, s.caution);
    ok('size sheet: the friendly-size card says "the baby"', /how the baby is growing/.test(s.body) && !/how your baby is growing/.test(s.body), s.body.slice(0, 200));
    /* Home's two week cards lead into these sheets and must quote them, not the old unsourced lines
       (week 24's said "viability milestones", the survival point the founder left out). */
    const home = await p24.evaluate(() => [...document.querySelectorAll('.preg-card')].filter((c) => /Baby this week|You this week/.test(c.textContent)).map((c) => (c.querySelector('.pc-b') || {}).textContent || ''));
    const homeOk = (h) => h.length === 2 && h[0] === (d24.dev[1] || d24.dev[0]).t && h[1] === d24.feel[0].t;
    ok('Home week cards quote the sourced lines (developing, feeling)', homeOk(home), JSON.stringify(home));
    planted('the old unsourced Home lines', homeOk(['Baby reaches viability milestones; taste buds form.', 'Glucose test window opens (24-28w).']));
    const b = await sheet(p24, 'baby');
    ok('"Baby this week", week 24: the developing lines, the link and the caution', JSON.stringify(b.dev) === JSON.stringify(d24.dev.map((l) => l.t)) && b.src === s.src && b.caution === CAUTION, JSON.stringify(b));
    const y = await sheet(p24, 'you');
    ok('"You this week", week 24: the feeling lines, cravings, link and caution', JSON.stringify(y.feel) === JSON.stringify(d24.feel.map((l) => l.t)) && y.crave.includes(PREG.cravings.t) && y.caution === CAUTION, JSON.stringify(y).slice(0, 220));

    /* Her partner: the same words, her name on the heading. */
    const partner = await p24.evaluate(async () => {
      window.LL = Object.assign(window.LL || {}, { pregIsOwner: () => false, matIsOwner: () => false, memberInfo: { u2: { name: 'Maya Rao' } } });
      state.pregnancy.ownerUid = 'u2';
      openWeekDetail('size'); await new Promise((r) => setTimeout(r, 400));
      const h = (document.querySelector('#sheet .pd-feel-head') || {}).textContent || '';
      closeSheet(); return h.trim();
    });
    ok('her partner reads "How Maya might be feeling"', partner === 'How Maya might be feeling', partner);
    await p24.close();

    /* Weeks 1 to 3 and 42 have no NHS page of their own. Before week 4 the early sheet shows week 4's sourced lines;
       past 41 the sheets and Home quote week 41's. Never the old unsourced lines, never the old disclaimer. */
    const OLD_DISCLAIM = /Informational only, not medical advice/;
    const p2 = await arrive(atWeek(2));
    const e2 = await p2.evaluate(async () => {
      openWeekDetail('early'); await new Promise((r) => setTimeout(r, 400));
      const s = document.getElementById('sheet'); const t = s ? s.innerText.replace(/\s+/g, ' ') : '';
      const out = { open: !!(s && s.classList.contains('show')), text: t, feel: [...(s ? s.querySelectorAll('.pd-feel li') : [])].map((e) => e.textContent.trim()), caution: ((s && s.querySelector('.pd-caution')) || {}).textContent || '' };
      closeSheet(); return out;
    });
    ok('week 2, the early sheet: week 4\'s sourced lines and the caution, nothing unsourced', e2.open && JSON.stringify(e2.feel) === JSON.stringify(PREG.detail(4).feel.map((l) => l.t)) && e2.caution.trim() === CAUTION && !OLD_DISCLAIM.test(e2.text) && !/implanting/.test(e2.text), JSON.stringify(e2).slice(0, 240));
    await p2.close();
    const p42 = await arrive(atWeek(42));
    const s42 = await sheet(p42, 'size');
    const y42 = await sheet(p42, 'you');
    const d41 = PREG.detail(41);
    /* A week with the movement line cites the NHS movements page beside its week page. */
    const p32 = await arrive(atWeek(32));
    const y32 = await p32.evaluate(async () => { openWeekDetail('you'); await new Promise((r) => setTimeout(r, 400)); const s = document.getElementById('sheet'); const hrefs = [...(s ? s.querySelectorAll('.pd-src a') : [])].map((a) => a.href); closeSheet(); return hrefs; });
    ok('week 32: the source line links the NHS movements page as well as the week page', y32.includes(MOVE_SRC) && y32.includes(PREG.detailSource('nhs-week-32')), y32);
    await p32.close();
    ok('week 42: the sheets quote week 41\'s sourced lines, its NHS page and the caution', JSON.stringify(s42.dev) === JSON.stringify(d41.dev.map((l) => l.t)) && JSON.stringify(y42.feel) === JSON.stringify(d41.feel.map((l) => l.t)) && s42.src === PREG.detailSource('nhs-week-41') && s42.caution === CAUTION && !OLD_DISCLAIM.test(s42.body + y42.body), JSON.stringify({ s42: s42.dev, y42: y42.feel, src: s42.src }).slice(0, 240));
    /* The calendar file: each week's event carries that week's sourced developing lines, never the old ones
       (week 24's said "viability milestones"). Unfolded and unescaped as a calendar app reads it. */
    const ics = await p42.evaluate(() => (typeof pregWeeksIcsText === 'function' ? pregWeeksIcsText([24, 37], 1) : ''));
    const icsText = ics.replace(/\r?\n[ \t]/g, '').replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, ' ');
    ok('the calendar export carries the sourced lines for weeks 24 and 37, never the old ones', !!ics && PREG.detail(24).dev.every((l) => icsText.includes(l.t)) && PREG.detail(37).dev.every((l) => icsText.includes(l.t)) && !/viability/i.test(icsText), icsText.slice(0, 240));
    await p42.close();

    const p4 = await arrive(atWeek(4));
    const s4 = await sheet(p4, 'size');
    ok('week 4: no cravings card (it starts at week 5, where the NHS page has it)', s4.open && s4.crave === '' && s4.dev.length >= 2, JSON.stringify(s4).slice(0, 200));
    await p4.close();

    console.log('\n4. after a loss');
    const pr = await arrive(race);
    const r = await sheet(pr, 'size');
    const r2 = await sheet(pr, 'you');
    ok('loss synced, journey not yet gone: no week sheet opens', !r.open && !r2.open, JSON.stringify({ size: r.open, you: r2.open }));
    const plant = await pr.evaluate(async () => {
      const src = openWeekDetail.toString().replace(/if\s*\(\s*typeof myLossHolding[^;]*;/, '');
      if (src === openWeekDetail.toString()) return 'no guard found';
      const keep = window.openWeekDetail; window.openWeekDetail = eval('(' + src + ')');
      try { window.openWeekDetail('size'); await new Promise((r) => setTimeout(r, 400)); const s = document.getElementById('sheet'); return !!(s && s.classList.contains('show')); }
      finally { window.openWeekDetail = keep; try { closeSheet(); } catch (e) {} }
    });
    planted('openWeekDetail without its loss guard opens during the race', !(plant === true));
    await pr.close();
  } catch (e) {
    ok('the run finished', false, e.stack);
  }
  ok('no page errors', errs.length === 0, errs.join(' | '));
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'FAIL' : 'PASS');
  process.exit(fail ? 1 : 0);
})();
