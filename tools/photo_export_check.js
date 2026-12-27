/* The copy a family downloads holds every photo their record names (09, Dec 2026).
 *
 * Every place the record names a photo is walked: the gallery, avatars, food and activity entries, milestones,
 * scrapbook moments, relationship pictures. The copy is always made, and says what this phone does not hold yet.
 *
 * Drives the REAL app (local e2e page) and reads the file back on its own.
 *   1  every photo is in the file once, with its bytes; one whose bytes are not on this phone is named in the file
 *      and counted on screen; pregnancy photos, now or archived, are not part of the copy
 *   2  while older entries are still loading the file is made, and both it and the screen say so; once they are in,
 *      neither does
 *   3  what a person keeps to themselves (a private mark, cycle details, a deleted note) goes only into their own copy, and making
 *      a copy changes nothing in the record
 *
 *   PORT=8123 node tools/serve.js &
 *   node tools/photo_export_check.js http://localhost:8123 [--self-test]   (each planted mutant turns its rows red)
 */
'use strict';
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const dl = require(__dirname + '/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = (process.argv[2] && process.argv[2].indexOf('--') !== 0) ? process.argv[2] : 'http://localhost:8123';
/* Planted mutants: the app with one line changed, served in place of app/index.html; each must turn its rows red. */
const MUTANTS = {
  'gallery-only': { from: "Object.keys(state).forEach(k=>{ if(k!=='pregnancy'&&k!=='pregnancyArchive') walk(state[k]); });", to: 'walk(state.photos);', red: ['1a'] },
  'pregnancy-walked': { from: "if(k!=='pregnancy'&&k!=='pregnancyArchive') walk(state[k]);", to: 'walk(state[k]);', red: ['1d'] },
  'missing-not-named': { from: 'if(missing.length) out.photoMissing=missing;', to: '', red: ['1c'] },
  'early-not-said': { from: 'early=historyPending();', to: 'early=false;', red: ['2b', '2c'] },
  'every-mark': { from: 'const mark=myLossHolding(); delete out.lossHolding;', to: 'const mark=myLossHolding();', red: ['3a', '3d'] },
  'old-mark-whole': { from: 'out.lossHolding=mark===state.lossHolding?{at:mark.at}:', to: 'out.lossHolding=mark===state.lossHolding?mark:', red: ['3e'] },
  'cycle-of-another': { from: 'if(out.pregnancy&&!viewerIsCarrier()){', to: 'if(false){', red: ['3g'] },
  'own-cycle-too': { from: 'if(out.pregnancy&&!viewerIsCarrier()){', to: 'if(out.pregnancy){', red: ['3h'] },
  'journey-in-place': { from: 'out.pregnancy=Object.assign({}, out.pregnancy); ', to: '', red: ['3f'] },
  'deleted-notes': { from: '!(n&&n.deleted&&n.createdBy!==myUid())', to: 'true', red: ['3i'] },
  'own-deleted-too': { from: 'n.deleted&&n.createdBy!==myUid()', to: 'n.deleted', red: ['3j'] },
  'record-touched': { from: 'const mark=myLossHolding(); delete out.lossHolding;', to: 'const mark=myLossHolding(); delete out.lossHolding; if(!mark) state.lossHolding=null;', red: ['3f'] }
};
const MUT = process.env.PHOTO_EXPORT_MUT || '';
if (process.argv.indexOf('--self-test') >= 0) {
  const { spawnSync } = require('child_process');
  let bad = 0;
  for (const name of Object.keys(MUTANTS)) {
    const r = spawnSync(process.execPath, [__filename, BASE], { env: Object.assign({}, process.env, { PHOTO_EXPORT_MUT: name }), encoding: 'utf8', timeout: 300000 });
    const out = (r.stdout || '') + (r.stderr || '');
    const missed = MUTANTS[name].red.filter((row) => !new RegExp('^  FAIL ' + row + ' ', 'm').test(out));
    const applied = out.indexOf('(mutant ' + name + ' applied)') >= 0;
    const caught = r.status !== 0 && applied && !missed.length;
    if (!caught) bad++;
    console.log((caught ? '  ok   ' : '  FAIL ') + 'mutant ' + name + ' turns ' + MUTANTS[name].red.join(', ') + ' red' + (caught ? '' : '  (applied: ' + applied + ', exit ' + r.status + ', still green: ' + missed.join(', ') + ')'));
  }
  const plain = spawnSync(process.execPath, [__filename, BASE], { encoding: 'utf8', timeout: 300000 });
  if (plain.status !== 0) bad++;
  console.log((plain.status === 0 ? '  ok   ' : '  FAIL ') + 'the real app passes');
  console.log(bad ? 'PHOTO-EXPORT SELF-TEST: FAIL' : 'PHOTO-EXPORT SELF-TEST: PASS');
  process.exit(bad ? 1 : 0);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

const DAY = 86400000;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const FAMILY = ['ph-gallery', 'ph-milestone', 'ph-food', 'ph-activity-old', 'ph-moment', 'ph-rel'];
const PREG = ['ph-preg-scan', 'ph-preg-old'], MISSING = 'ph-no-bytes';

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  if (MUT) {
    const m = MUTANTS[MUT]; if (!m) throw new Error('no mutant ' + MUT);
    const html = await (await fetch(BASE + '/app/index.html')).text();
    if (html.split(m.from).length !== 2) throw new Error('mutant ' + MUT + ' does not match the app once');
    const body = html.replace(m.from, m.to);
    await page.setBypassServiceWorker(true); // the service worker would answer from its own cache, past this
    await page.setRequestInterception(true);
    page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname === '/app/' || u.pathname === '/app/index.html') r.respond({ status: 200, contentType: 'text/html; charset=utf-8', body }); else r.continue(); });
    console.log('(mutant ' + MUT + ' applied)');
  }
  await page.setViewport({ width: 390, height: 900 });
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
  await page.evaluate(() => localStorage.setItem('cubby-quick-uid', 'local'));
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof exportData === 'function', { timeout: 20000 });
  await sleep(600);

  const load = () => page.evaluate((D, P) => {
    try { closeSheet(); } catch (e) {}
    const now = Date.now();
    Object.assign(state, {
      babies: [{ id: 'b1', name: 'Wren', birth: now - 300 * D, sex: 'F', routines: [], allergies: [], avatarPhotoId: 'ph-gallery' }], activeBabyId: 'b1',
      photos: [{ id: 'g1', babyId: 'b1', photoId: 'ph-gallery', at: now - 2 * D }],
      milestones: [{ id: 'm1', babyId: 'b1', key: 'custom-1', title: 'First beach day', cat: 'Custom', achievedAt: now - 3 * D, note: 'sandy toes', photoId: 'ph-milestone' },
        { id: 'm2', babyId: 'b1', key: 'custom-2', title: 'First snow', cat: 'Custom', achievedAt: now - 4 * D, note: '', photoId: 'ph-no-bytes' }],
      events: [{ id: 'e1', type: 'feed', method: 'solids', babyId: 'b1', notes: 'Mango', time: now - 1 * D, photoId: 'ph-food' },
        { id: 'e2', type: 'activity', babyId: 'b1', activity: 'park', time: now - 200 * D, photoId: 'ph-activity-old' }],
      journey: { saved: { b1: { 'first-smile': { photoId: 'ph-moment', note: 'at the window', date: '2026-09-01', at: now - 90 * D } } },
        rel: { b1: [{ id: 'r1', relation: 'grandma', label: 'Grandma', photoId: 'ph-rel', at: now - 30 * D }] } },
      pregnancy: { id: 'p1', ownerUid: 'local', stage: 'expecting', dueDate: now + 100 * D, moments: [{ id: 'pm1', week: 12, photoId: P[0], note: 'scan', at: now - 10 * D }] },
      pregnancyArchive: [{ id: 'a1', ownerUid: 'local', endedAt: 5, moments: [{ id: 'pm2', week: 30, photoId: P[1], note: 'bump', at: 1 }] }]
    });
    window.cubbyHistoryPending = false;
    persist();
  }, DAY, PREG);
  // Every photo but MISSING has its bytes on this phone.
  const bytesIn = () => page.evaluate((F, P, b64) => { PhotoStore.map = {}; F.concat(P).forEach((id) => { PhotoStore.map[id] = b64 + '#' + id; }); }, FAMILY, PREG, PNG);
  /* The file the export makes, read back on its own (saveFile is the app's one way out; it is caught here). */
  const exported = () => page.evaluate(async () => {
    window.__file = null;
    const save0 = saveFile;
    saveFile = function (href, name) { window.__file = { href, name }; };
    try { exportData(); } finally { saveFile = save0; }
    if (!window.__file) return null;
    const text = await fetch(window.__file.href).then((r) => r.text());
    return { name: window.__file.name, text, toast: ((document.getElementById('toast') || {}).textContent || '').trim() };
  });

  console.log('\n1. the exported file');
  {
    await load(); await bytesIn();
    const f = await exported();
    ok('(a file was made)', !!f, f);
    const j = f ? JSON.parse(f.text) : {};
    const ids = Object.keys(j.photoData || {});
    ok('1a every photo the family\'s record names is in it, with its bytes', FAMILY.every((id) => /^data:image\//.test((j.photoData || {})[id] || '')), { missing: FAMILY.filter((id) => ids.indexOf(id) < 0) });
    ok('1b and nothing else', ids.every((id) => FAMILY.indexOf(id) >= 0), ids);
    ok('1c one whose bytes are not on this phone is named in the file and counted on screen', JSON.stringify(j.photoMissing) === JSON.stringify([MISSING]) && /6 of 7 photos included/.test(f.toast), { m: j.photoMissing, t: f && f.toast });
    ok('1d her pregnancy photos, now and archived, are not part of the copy', PREG.every((id) => ids.indexOf(id) < 0 && f.text.indexOf('#' + id) < 0 && (j.photoMissing || []).indexOf(id) < 0), ids);
  }

  console.log('\n2. a copy made while older entries are still loading');
  {
    await load(); await bytesIn();
    await page.evaluate(() => { window.cubbyHistoryPending = true; });
    const f = await exported();
    ok('2a the file is made all the same', !!f && Object.keys(JSON.parse(f.text).photoData).length === FAMILY.length, f && f.toast);
    ok('2b the file says older entries are missing', !!f && JSON.parse(f.text).olderEntriesMissing === true);
    ok('2c and so does the screen', !!f && /Some older entries haven’t loaded yet/.test(f.toast), f && f.toast);
    await page.evaluate(() => { window.cubbyHistoryPending = false; });
    const g = await exported();
    ok('2d once they are in, neither does', !!g && !('olderEntriesMissing' in JSON.parse(g.text)) && !/older entries/.test(g.toast), g && g.toast);
  }

  console.log('\n3. what a person keeps to themselves');
  {
    const T = Date.now() - 5 * DAY, MINE = T + 1111, THEIRS = T + 2222; let touched = [];
    // The record as the family has it, then the copy this person makes. `role` is this person's in the family.
    const copyOf = async (marks, role) => {
      await load(); await page.evaluate((m, role) => { state.lossHolding = m; state.guardians = ['local', 'uidPapa']; window.LL = window.LL || {}; window.LL.members = { local: role, uidPapa: 'owner' }; }, marks, role || 'owner');
      const f = await exported(), after = await page.evaluate(() => JSON.stringify(state.lossHolding)); if (after !== JSON.stringify(marks)) touched.push([marks, after]);
      return { made: !!f, marks: f ? JSON.parse(f.text).lossHolding : null, theirs: !!f && f.text.includes(String(THEIRS)), mine: !!f && f.text.includes(String(MINE)) };
    };
    let c = await copyOf({ uidPapa: { at: THEIRS } });
    ok('3a another person\'s mark is not in it: no key, no time', c.made && c.marks === undefined && !c.theirs, c);
    c = await copyOf({ local: { at: MINE }, uidPapa: { at: THEIRS } });
    ok('3b her own is, and only that', c.made && JSON.stringify(c.marks) === JSON.stringify({ local: { at: MINE } }) && !c.theirs, c);
    c = await copyOf({ at: MINE });
    ok('3c the older shape, which names nobody, is the owner\'s: in the owner\'s copy', c.made && JSON.stringify(c.marks) === JSON.stringify({ at: MINE }), c);
    c = await copyOf({ at: THEIRS }, 'caregiver');
    ok('3d and in nobody else\'s', c.made && c.marks === undefined && !c.theirs, c);
    c = await copyOf({ at: MINE, uidPapa: { at: THEIRS } });
    ok('3e nor does it bring another\'s along', c.made && JSON.stringify(c.marks) === JSON.stringify({ at: MINE }) && !c.theirs, c);
    // A journey, with cycle details, and four notes: whose they are, and who makes the copy.
    const copyFor = async (carrier) => {
      await load(); const before = await page.evaluate((carrier, D) => { const now = Date.now(), n = (id, by, x) => Object.assign({ id, createdBy: by, audience: 'circle', text: 'text of ' + id, at: now - D, day: '2026-1-1' }, x);
        state.guardians = ['local', 'uidPapa']; state.lossHolding = null; Object.assign(state.pregnancy, { ownerUid: carrier, periods: [{ start: '2026-01-04' }], observations: [{ id: 'o1', at: now - 300 * D, note: 'text of o1' }], tryingSince: '2025-08', lmp: now - 180 * D, cycleLen: 31 });
        state.notes = [n('hers', 'local'), n('hers-gone', 'local', { deleted: true, deletedAt: now }), n('theirs', 'uidPapa'), n('theirs-gone', 'uidPapa', { deleted: true, deletedAt: now })];
        window.LL = window.LL || {}; window.LL.members = { local: 'owner', uidPapa: 'owner' }; window.LL.matIsOwner = window.LL.pregIsOwner = () => state.pregnancy.ownerUid === myUid(); return JSON.stringify([state.pregnancy, state.notes]); }, carrier, DAY);
      const f = await exported(), after = await page.evaluate(() => JSON.stringify([state.pregnancy, state.notes])); if (after !== before) touched.push([before, after]);
      const j = f ? JSON.parse(f.text) : {}, p = j.pregnancy || {}; return { made: !!f, cycle: ['periods', 'observations', 'tryingSince', 'lmp', 'cycleLen'].filter((k) => k in p), due: !!p.dueDate, moments: (p.moments || []).length, words: !!f && f.text.includes('text of o1'), notes: (j.notes || []).map((n) => n.id).join() };
    };
    c = await copyFor('uidPapa');
    ok('3g a journey another person shares is in it, without their cycle details', c.made && c.due && c.moments === 1 && !c.cycle.length && !c.words, c);
    ok('3i nor is a note they have deleted', c.made && !/theirs-gone/.test(c.notes) && /theirs/.test(c.notes), c);
    ok('3j a note this person has deleted is in it, and every other', c.notes === 'hers,hers-gone,theirs', c);
    c = await copyFor('local');
    ok('3h this person\'s own journey is in it with its cycle details', c.made && c.cycle.length === 5 && c.words && c.moments === 1, c);
    ok('3f the record is as it was after each of them', !touched.length, touched);
  }

  ok('no page errors throughout', errs.length === 0, errs);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'PHOTO-EXPORT: FAIL' : 'PHOTO-EXPORT: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
