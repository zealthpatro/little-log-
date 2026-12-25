/* The full-screen first open, signed in for real (24 Dec 2026): sign-in, the first log and the invite join,
 * with the REAL app/store-firebase.js client against the Firestore + Auth emulators and the real rules (the
 * join-offline harness). test/onboard-story.test.js grades every screen on the local e2e boot, which cannot
 * render sign-in or a join; this is the part only a real sign-in reaches.
 *
 *   A. Olive, a brand-new account, signs in and lands on the story, not the sheets. She adds Bo, logs a wet
 *      nappy and says who she is. "Saved for your family" ticks only once the server has answered.
 *   B. In a fresh browser, with nothing on the phone, she signs in again: Bo, the nappy and her name came
 *      back from the server, and the story does not open a second time.
 *   C. Olive invites Sam by email. Sam signs in, is asked first, joins, and gets the two joining steps:
 *      "You're in", Olive named, Bo named. He says who he is. On the server his memberInfo entry holds it,
 *      written by field path: Olive's entry, Bo and the nappy are untouched (the whole-field overwrite rule).
 *
 *   node test/onboard-story-emulator.test.js               (rules = ./firestore.rules)
 *   SHOT_DIR=/abs/dir node test/onboard-story-emulator.test.js    also save screenshots
 *
 * Ports: FS_PORT, AUTH_PORT, WEB_PORT, HUB_PORT, LOG_PORT, WS_PORT. Fictional family: Olive, Sam, Bo.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 24741;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 24742;
const WEB_PORT = Number(process.env.WEB_PORT) || 24743;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-obstory';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-obstory';

let pass = 0, fail = 0;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => { http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 })); });

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.OBSTORY_EMU_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-obstory-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { OBSTORY_EMU_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(firebaseBin, ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'), `node ${JSON.stringify(__filename)}`], { cwd: scratch, env, stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return;
}

/* ---------- emulator admin access (bypasses the rules; reads back) ---------- */
const FS_DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
function fromValue(v) {
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return new Date(v.timestampValue).getTime();
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(fromValue);
  if ('mapValue' in v) { const o = {}; const f = (v.mapValue && v.mapValue.fields) || {}; Object.keys(f).forEach((k) => { o[k] = fromValue(f[k]); }); return o; }
  return v;
}
async function adminGet(p) {
  const r = await fetch(FS_DOCS + p, { headers: ADMIN });
  if (r.status === 404) return null;
  const j = await r.json();
  return fromValue({ mapValue: { fields: j.fields || {} } });
}
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  while (Date.now() < stop) { v = await fn(); if (v) return v; await sleep(250); }
  return v;
}

(async () => {
  console.log('\nthe first open, signed in for real (' + (process.env.RULES_FILE ? 'rules: ' + RULES_FILE : 'firestore.rules') + ')\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  const served = await fetch(`http://localhost:${WEB_PORT}/app/onboard-story.js`).then((r) => r.text()).catch(() => '');
  ok('the static server serves THIS checkout\'s onboard-story.js, byte for byte', served === fs.readFileSync(path.join(ROOT, 'app', 'onboard-story.js'), 'utf8'));

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const errs = [];
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const made = {};
  const makeAccount = async (email) => {
    if (made[email]) return made[email];
    const r = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
      { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) });
    const j = await r.json().catch(() => ({}));
    if (!j.localId) throw new Error('could not make the emulator account for ' + email + ': ' + JSON.stringify(j).slice(0, 200));
    return (made[email] = j.localId);
  };
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  const person = async (email) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });   // nothing on this phone yet
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errs.push(email + ': ' + e.message));
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
    await makeAccount(email);
    await page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
    return { page, ctx };
  };
  const step = (page) => page.evaluate(() => { const p = document.querySelector('#obStory .obs-panel:not(.gone)'); return p ? { step: p.getAttribute('data-step'), h1: (p.querySelector('h1') || {}).textContent || '', text: p.innerText } : null; });
  const waitStep = async (page, id, ms) => { const s = await until(async () => { const x = await step(page); return x && x.step === id ? x : null; }, ms || 30000); return s || (await step(page)); };
  const tap = async (page, sel) => { const hit = await page.evaluate((sel) => { const e = document.querySelector('#obStory .obs-panel:not(.gone) ' + sel); if (!e) return false; e.click(); return true; }, sel); await sleep(450); return hit; };
  const type = async (page, sel, t) => { await page.evaluate((sel) => { const e = document.querySelector(sel); if (e) { e.value = ''; e.focus(); } }, sel); await page.keyboard.type(t); };
  const shot = async (page, name) => { if (process.env.SHOT_DIR) { await sleep(400); await page.screenshot({ path: path.join(process.env.SHOT_DIR, name + '.png') }); } };
  const uidOf = (page) => page.evaluate(() => window.LL.auth.currentUser && window.LL.auth.currentUser.uid);

  /* ================================================================================================ */
  console.log('A. Olive signs in for the first time');
  const A = await person('olive@obstory.test');
  let s = await waitStep(A.page, 'stage', 40000);
  ok('a new account lands on the story\'s first step, not the sheets', s && s.step === 'stage', s);
  ok('with Settings and Log out on it', s && /Settings/.test(s.text) && /Log out/.test(s.text));
  await shot(A.page, 'emu-1-stage');
  const oUid = await uidOf(A.page);
  const hid = await A.page.evaluate(() => window.LL.householdId);
  ok('she has a family of her own on the server', !!hid && !!(await adminGet('households/' + hid)), hid);
  await tap(A.page, '[data-obs-act="stage:baby"]');
  await type(A.page, '#obsName0', 'Bo'); await tap(A.page, '[data-obs-pick="born"][data-v="0"]');
  await tap(A.page, '[data-obs-act="primary"]');
  await tap(A.page, '[data-obs-pick="feed"][data-v="breast"]');
  await tap(A.page, '[data-obs-act="primary"]');
  s = await waitStep(A.page, 'firstlog');
  ok('the first log closes the step before it', s && s.h1 === 'Bo is all set up', s);
  await tap(A.page, '[data-obs-act="log:diaper"]'); await tap(A.page, '[data-obs-pick="nappy"][data-v="wet"]');
  s = await waitStep(A.page, 'you');
  await type(A.page, '#obsMe', 'Olive'); await tap(A.page, '[data-obs-pick="rel"][data-v="Mum"]');
  await tap(A.page, '[data-obs-act="primary"]');
  s = await waitStep(A.page, 'settingup');
  const ticked = await until(async () => { const x = await step(A.page); return x && /Saved for your family\s*Done/.test(x.text) ? x : null; }, 20000);
  ok('"Saved for your family" ticks once the server has answered', !!ticked, await step(A.page));
  await shot(A.page, 'emu-2-settingup');
  const mi = await until(async () => { const h = await adminGet('households/' + hid); return h && h.memberInfo && h.memberInfo[oUid] && h.memberInfo[oUid].name === 'Olive' ? h : null; }, 10000);
  ok('her name and relationship are on the server, setup done', !!mi && mi.memberInfo[oUid].relationship === 'Mum' && mi.memberInfo[oUid].setupDone === true, mi && mi.memberInfo);
  await tap(A.page, '[data-obs-act="primary"]');
  s = await waitStep(A.page, 'invite');
  await tap(A.page, '[data-obs-act="sec:later"]');
  if ((await step(A.page) || {}).step === 'install') await tap(A.page, '[data-obs-act="sec:later"]');
  const home = await until(async () => (await A.page.evaluate(() => !document.getElementById('obStory') && state.babies.length === 1)) || null, 8000);
  ok('the story ends on Home', !!home);

  /* ================================================================================================ */
  console.log('\nB. a fresh phone: what came back from the server');
  const A2 = await person('olive@obstory.test');
  const back = await until(async () => A2.page.evaluate(() => (window.LL && window.LL.householdId && typeof state !== 'undefined' && state.babies.length) ? {
    babies: state.babies.map((b) => b.name + ':' + (b.feedType || '')), ev: state.events.map((e) => e.type + ':' + (e.kind || '')),
    story: !!document.getElementById('obStory'), needs: !!window.LL.needsIdentity } : null), 40000);
  ok('Bo, fed at the breast, came back', back && back.babies.join() === 'Bo:breast', back);
  ok('the wet nappy came back', back && back.ev.join() === 'diaper:wet', back);
  await sleep(1500);
  const again = await A2.page.evaluate(() => ({ story: !!document.getElementById('obStory'), needs: !!window.LL.needsIdentity }));
  ok('the story does not open a second time, and nobody is asked who they are again', !again.story && !again.needs, again);
  await A2.ctx.close();

  /* ================================================================================================ */
  console.log('\nC. Olive invites Sam; Sam joins');
  const inv = await A.page.evaluate((email) => {
    const u = window.LL.auth.currentUser;
    return Promise.all([
      window.LL.db.collection('invites').doc(email).set({ householdId: window.LL.householdId, role: 'caregiver', relationship: 'Dad', name: '',
        invitedBy: u.uid, status: 'pending', fromEmail: u.email.toLowerCase(), invitedByName: 'Olive' }),
      window.LL.db.doc('households/' + window.LL.householdId).update(new firebase.firestore.FieldPath('pendingInvites', email), { name: '', relationship: 'Dad', role: 'caregiver', at: Date.now() }),
    ]).then(() => 'ok', (e) => e && e.code);
  }, 'sam@obstory.test');
  ok('she invites Sam', inv === 'ok', inv);
  const before = await adminGet('households/' + hid);
  const S = await person('sam@obstory.test');
  const asked = await until(async () => S.page.evaluate(() => { const s = document.getElementById('sheet'); return !!(s && s.classList.contains('show') && /invited/i.test(s.innerText)); }) || null, 30000);
  ok('Sam is asked first', !!asked);
  await S.page.evaluate(() => { const b = [...document.querySelectorAll('#sheet button')].find((x) => x.textContent.trim() === 'Join the family'); if (b) b.click(); });
  s = await waitStep(S.page, 'join1', 40000);
  ok('he gets the first joining step', s && s.step === 'join1', s);
  ok('it names who added him and to whose Cubby', s && /Olive added you to Bo's Cubby/.test(s.text), s && s.text);
  await shot(S.page, 'emu-3-join1');
  await tap(S.page, '[data-obs-act="primary"]');
  s = await waitStep(S.page, 'join2');
  ok('then who he is to Bo', s && s.h1 === 'Who are you to Bo?', s);
  await type(S.page, '#obsMe', 'Sam'); await tap(S.page, '[data-obs-pick="rel"][data-v="Dad"]');
  await tap(S.page, '[data-obs-act="primary"]');
  const sUid = await uidOf(S.page);
  const after = await until(async () => { const h = await adminGet('households/' + hid); return h && h.memberInfo && h.memberInfo[sUid] && h.memberInfo[sUid].name === 'Sam' ? h : null; }, 15000);
  ok('his name and relationship are on the server, setup done', !!after && after.memberInfo[sUid].relationship === 'Dad' && after.memberInfo[sUid].setupDone === true, after && after.memberInfo);
  ok('Olive\'s entry is untouched', !!after && JSON.stringify(after.memberInfo[oUid]) === JSON.stringify(before.memberInfo[oUid]), after && after.memberInfo[oUid]);
  const keep = (h) => JSON.stringify(Object.keys(h || {}).filter((k) => k !== 'memberInfo' && k !== 'members' && k !== 'pendingInvites' && !/At$|^updated|^last|^rev/i.test(k)).sort().map((k) => [k, h[k]]));
  ok('nothing else on the family doc changed under it', !!after && keep(after) === keep(before), { before: keep(before).slice(0, 200), after: keep(after).slice(0, 200) });
  const sh = await until(async () => (await S.page.evaluate(() => !document.getElementById('obStory') && state.babies.length === 1 && state.babies[0].name === 'Bo' && state.events.length === 1)) || null, 10000);
  ok('the story is gone and he sees Bo\'s day, the nappy in it', !!sh);
  await shot(S.page, 'emu-4-home');

  /* ================================================================================================ */
  /* T140 on the story's path: the story makes pregnancies too. Wren tries for a baby, shares it with Jo, and
     stops tracking it on her tablet. Her phone, which never ran the close itself, is back on the story; the
     pregnancy she starts there goes to the server shared with nobody, and Jo's phone never gets it. */
  console.log('\nD. a new pregnancy from the story starts shared with nobody (T140)');
  const trail = [];
  const finish = async (page) => {
    trail.length = 0;
    for (let i = 0; i < 12; i++) {
      const x = await step(page); if (!x) return true;
      trail.push(x.step + (await page.evaluate(() => { const m = document.querySelector('#obStory .obs-moment:not(.gone), #obStory [data-moment]'); return m ? '+moment' : ''; })));
      if (x.step === 'you' && await page.$('#obsMe')) { await type(page, '#obsMe', 'Wren'); await tap(page, '[data-obs-pick="rel"][data-v="Mum"]'); }
      if (x.step === 'settingup') await until(async () => { const y = await step(page); return y && /Saved for your family\s*Done/.test(y.text) ? y : null; }, 20000);
      if (x.step === 'invite' || x.step === 'install') await tap(page, '[data-obs-act="sec:later"]');
      else await tap(page, '[data-obs-act="primary"]');
      await sleep(500);
    }
    return !(await step(page));
  };
  const ymdIn = (days) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
  const W = await person('wren@obstory.test');
  s = await waitStep(W.page, 'stage', 40000);
  const wUid = await uidOf(W.page), wHid = await W.page.evaluate(() => window.LL.householdId);
  await tap(W.page, '[data-obs-act="stage:planning"]');
  await W.page.evaluate((v) => { const e = document.getElementById('plLmp'); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, ymdIn(-12));
  await tap(W.page, '[data-obs-act="primary"]'); await sleep(900);
  ok('D wren: trying, from the story, to Home', await finish(W.page) && await W.page.evaluate(() => !!(state.pregnancy && state.pregnancy.stage === 'planning')), trail.slice());
  const jinv = await W.page.evaluate((email) => {
    const u = window.LL.auth.currentUser;
    return Promise.all([
      window.LL.db.collection('invites').doc(email).set({ householdId: window.LL.householdId, role: 'caregiver', relationship: 'Partner', name: '',
        invitedBy: u.uid, status: 'pending', fromEmail: u.email.toLowerCase(), invitedByName: 'Wren' }),
      window.LL.db.doc('households/' + window.LL.householdId).update(new firebase.firestore.FieldPath('pendingInvites', email), { name: '', relationship: 'Partner', role: 'caregiver', at: Date.now() }),
    ]).then(() => 'ok', (e) => e && e.code);
  }, 'jo@obstory.test');
  const J = await person('jo@obstory.test');
  await until(async () => J.page.evaluate(() => { const s = document.getElementById('sheet'); return !!(s && s.classList.contains('show') && /invited/i.test(s.innerText)); }) || null, 30000);
  await J.page.evaluate(() => { const b = [...document.querySelectorAll('#sheet button')].find((x) => x.textContent.trim() === 'Join the family'); if (b) b.click(); });
  if ((await waitStep(J.page, 'join1', 40000) || {}).step === 'join1') {
    await tap(J.page, '[data-obs-act="primary"]'); await waitStep(J.page, 'join2');
    await type(J.page, '#obsMe', 'Jo'); await tap(J.page, '[data-obs-act="primary"]');
  }
  const jUid = await uidOf(J.page);
  const inFam = await until(async () => { const h = await adminGet('households/' + wHid); return h && h.members && h.members[jUid] ? h : null; }, 15000);
  ok('D jo joins Wren\'s family', jinv === 'ok' && !!inFam, { jinv, members: inFam && inFam.members });
  await until(async () => W.page.evaluate((j) => !!(window.LL.members && window.LL.members[j]), jUid), 15000);
  const set = await W.page.evaluate((j) => window.LL.pregSetShared([j]).then((r) => r, (e) => 'threw ' + (e && e.code)), jUid);
  const shared1 = await until(async () => { const d = await adminGet('households/' + wHid + '/pregnancy/' + wUid); return d && (d.sharedWith || []).join() === jUid ? d : null; }, 15000);
  ok('D she shares her trying with Jo: on the server', !!shared1, { set, doc: shared1 && shared1.sharedWith });
  const joRead = () => J.page.evaluate((path) => window.LL.db.doc(path).get({ source: 'server' }).then((d) => (d.exists ? 'read' : 'none'), (e) => e && e.code), 'households/' + wHid + '/pregnancy/' + wUid);
  const jSees = await until(async () => ((await joRead()) === 'read') || null, 20000);
  ok('D and Jo may read it (the rules, from his phone)', !!jSees, await joRead());
  // the tablet: she stops tracking there; her phone never runs the close itself
  const T = await person('wren@obstory.test');
  const tReady = await until(async () => T.page.evaluate(() => !!(state.pregnancy && state.pregnancy.stage === 'planning' && typeof pregSwapReady === 'function' && pregSwapReady())) || null, 40000);
  if (tReady) await T.page.evaluate(() => endPregnancy(false));
  const gone = await until(async () => (await adminGet('households/' + wHid + '/pregnancy/' + wUid)) ? null : true, 15000);
  ok('D stopped on her tablet: the record is gone from the server', !!tReady && !!gone, { tReady, gone });
  await T.ctx.close();
  s = await waitStep(W.page, 'stage', 30000);
  ok('D her phone is back on the story\'s first step', s && s.step === 'stage', s);
  await tap(W.page, '[data-obs-act="stage:expecting"]');
  await W.page.evaluate((v) => { const e = document.getElementById('pgDate'); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, ymdIn(130));
  await tap(W.page, '[data-obs-act="primary"]');
  // Jo is in the family, so the app asks who she is ready to tell, over the story
  const audit = await until(async () => W.page.evaluate(() => {
    const sh = document.getElementById('sheet'); if (!(sh && sh.classList.contains('show') && /ready to tell/.test(sh.innerText))) return null;
    const b = [...sh.querySelectorAll('button')].find((x) => /just to me/.test(x.textContent)); if (!b) return null;
    const r = b.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { onTop: !!top && (top === b || b.contains(top)) };
  }), 15000);
  ok('D "Who are you ready to tell?" comes up over the story, its buttons on top', !!audit && audit.onTop, audit);
  const open = await until(async () => { const d = await adminGet('households/' + wHid + '/pregnancy/' + wUid); return d && d.data && d.data.stage === 'expecting' ? d : null; }, 15000);
  ok('D saved, the sheet still open: on the server, shared with nobody', !!open && (open.sharedWith || []).length === 0, open && open.sharedWith);
  ok('D and her own phone says nobody', (await W.page.evaluate(() => window.LL.pregJourneyShared())).length === 0);
  ok('D and Jo may not read it yet', (await joRead()) === 'permission-denied');
  await W.page.evaluate(() => { const b = [...document.querySelectorAll('#sheet button')].find((x) => /just to me/.test(x.textContent)); if (b) b.click(); });
  await sleep(900);
  const toHome = await finish(W.page);
  const exp = await until(async () => { const d = await adminGet('households/' + wHid + '/pregnancy/' + wUid); return d && d.data && d.data.stage === 'expecting' ? d : null; }, 15000);
  ok('D "Keep it just to me", and the story carries on to Home', toHome && !!exp, { toHome, trail, exp: exp && exp.data && exp.data.stage });
  ok('D shared with nobody', !!exp && (exp.sharedWith || []).length === 0, exp && exp.sharedWith);
  await sleep(1500);
  const jNow = await joRead();
  ok('D and Jo may not read it', jNow === 'permission-denied', jNow);
  await W.ctx.close(); await J.ctx.close();

  ok('no page errors on any phone', errs.length === 0, errs.slice(0, 4));
  await browser.close();
  serveProc.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('ONBOARD-STORY-EMU: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
