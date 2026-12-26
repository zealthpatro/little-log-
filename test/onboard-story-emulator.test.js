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
 *   D. A pregnancy started from the story after the last one was closed on another device is shared with nobody (T140).
 *   E. Dee has the iPhone app open, signed out, when Olive's invite link arrives (T139): the welcome turns into
 *      the invite, she signs in and joins, and still gets the two joining steps, never the owner's first open.
 *   F. Two phones on one family, both on the first step: one sets up Robin, the other steps aside for Robin's home by
 *      itself, and the family holds one baby. F2: the same with a pregnancy.
 *   G. One tab, no reload: somebody leaves with the story open (a name typed on "who", her own run with a write on its way,
 *      a look back, the joining steps, the reminder primer) and the next person gets its first step, empty, nothing of hers,
 *      and her late answer moves nothing of his. G6: a render of hers still on its way lands at the door, its welcome is
 *      swept off the page, and the next person still gets a welcome of their own.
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
  const person = async (email, late) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });   // nothing on this phone yet
    const page = await ctx.newPage();
    if (late) await page.evaluateOnNewDocument((ms) => {   // OBS_LATE_EVENTS_MS: this phone's entries reach the app that much later than its children
      const t = setInterval(() => {
        const Q = window.firebase && window.firebase.firestore && window.firebase.firestore.Query; if (!Q) return; clearInterval(t);
        const on = Q.prototype.onSnapshot;
        Q.prototype.onSnapshot = function (...a) {
          return on.apply(this, a.map((f, i) => (typeof f !== 'function' || a.findIndex((x) => typeof x === 'function') !== i ? f
            : (snap) => { if (snap.docs && snap.docs[0] && snap.docs[0].ref.parent.id === 'events') { window.__lateEvents = true; setTimeout(() => f(snap), ms); } else f(snap); })));
        };
      }, 1);
    }, late);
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
  /* Children and entries come by two listeners, in either order, so the nappy is waited for by itself: read in the moment
     Bo arrived it was sometimes not there yet (GitHub, shard 2). OBS_LATE_EVENTS_MS=3000 stages that order. */
  const evOnServer = await until(async () => { const j = await fetch(FS_DOCS + 'households/' + hid + '/events', { headers: ADMIN }).then((r) => r.json()); const l = (j.documents || []).map((d) => fromValue({ mapValue: { fields: d.fields || {} } })); return l.length ? l.map((e) => e.type + ':' + (e.kind || '')) : null; }, 10000);
  ok('(the wet nappy is on the server, once)', !!evOnServer && evOnServer.join() === 'diaper:wet', evOnServer);
  const LATE = Number(process.env.OBS_LATE_EVENTS_MS || 0);
  const A2 = await person('olive@obstory.test', LATE);
  const back = await until(async () => A2.page.evaluate(() => (window.LL && window.LL.householdId && typeof state !== 'undefined' && state.babies.length) ? {
    babies: state.babies.map((b) => b.name + ':' + (b.feedType || '')), ev: state.events.map((e) => e.type + ':' + (e.kind || '')),
    story: !!document.getElementById('obStory'), needs: !!window.LL.needsIdentity } : null), 40000);
  ok('Bo, fed at the breast, came back', back && back.babies.join() === 'Bo:breast', back);
  const nappy = await until(async () => A2.page.evaluate(() => (state.events.length ? state.events.map((e) => e.type + ':' + (e.kind || '')) : null)), 20000);
  ok('the wet nappy came back', !!nappy && nappy.join() === 'diaper:wet', { atFirst: back && back.ev, now: nappy });
  if (LATE) ok('(staged: the children were there before the entries)', await A2.page.evaluate(() => window.__lateEvents === true) && !!back && back.ev.length === 0, back);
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

  /* ================================================================================================ */
  /* The invite that arrives while the app is already open (T139, v539): Dee has Cubby open on its signed-out
     welcome in the iPhone app when Olive's invite link brings it forward. The link goes through the real
     appUrlOpen listener app/native-bridge.js registers (the Capacitor object the wrapper injects is stood in,
     as test/invite-while-open.test.js does). The welcome turns into the invite, she signs in, is asked, joins,
     and still gets the story's two joining steps, never the owner's first open. */
  console.log('\nE. an invite accepted while the app is already open still shows the two joining steps');
  const einv = await A.page.evaluate((email) => {
    const u = window.LL.auth.currentUser;
    return Promise.all([
      window.LL.db.collection('invites').doc(email).set({ householdId: window.LL.householdId, role: 'caregiver', relationship: 'Grandma', name: '',
        invitedBy: u.uid, status: 'pending', fromEmail: u.email.toLowerCase(), invitedByName: 'Olive' }),
      window.LL.db.doc('households/' + window.LL.householdId).update(new firebase.firestore.FieldPath('pendingInvites', email), { name: '', relationship: 'Grandma', role: 'caregiver', at: Date.now() }),
    ]).then(() => 'ok', (e) => e && e.code);
  }, 'dee@obstory.test');
  ok('E Olive invites Dee', einv === 'ok', einv);
  const dctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
  const D = await dctx.newPage();
  D.on('pageerror', (e) => errs.push('dee@obstory.test: ' + e.message));
  await D.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await D.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await D.evaluateOnNewDocument(() => {
    window.__open = [];
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { App: {
      addListener: (n, cb) => { if (n === 'appUrlOpen') window.__open.push(cb); return { remove() {} }; },
      getLaunchUrl: () => Promise.resolve({}) } } };
  });
  await D.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
  await D.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
  const welcome = await until(async () => D.evaluate(() => { const ov = document.getElementById('llAuthOv'); return ov && ov.querySelector('.ll-email-row') ? { inv: !!ov.querySelector('.lp-inv'), listening: window.__open.length } : null; }), 20000);
  ok('E the app is open on its ordinary signed-out welcome, the link listener registered', !!welcome && !welcome.inv && welcome.listening > 0, welcome);
  await D.evaluate(() => window.__open.forEach((cb) => cb({ url: 'https://little-cubby.com/app/?join=1' })));
  const invited = await until(async () => D.evaluate(() => { const ov = document.getElementById('llAuthOv'); return ov && ov.querySelector('.lp-inv') && /invited/i.test(ov.innerText) ? true : null; }), 10000);
  ok('E the link turns the open welcome into "You\'re invited"', !!invited);
  await shot(D, 'emu-5-invited-open');
  await makeAccount('dee@obstory.test');
  await D.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), 'dee@obstory.test', PW);
  const dAsked = await until(async () => D.evaluate(() => { const s = document.getElementById('sheet'); return !!(s && s.classList.contains('show') && /invited/i.test(s.innerText)); }) || null, 30000);
  ok('E signed in, Dee is asked first', !!dAsked);
  const dBefore = await adminGet('households/' + hid);
  await D.evaluate(() => { const b = [...document.querySelectorAll('#sheet button')].find((x) => x.textContent.trim() === 'Join the family'); if (b) b.click(); });
  s = await waitStep(D, 'join1', 40000);
  ok('E she gets the first joining step, not the owner\'s first open', s && s.step === 'join1', s);
  ok('E it names who added her and to whose Cubby', s && /Olive added you to Bo's Cubby/.test(s.text), s && s.text);
  await shot(D, 'emu-6-join1-open');
  await tap(D, '[data-obs-act="primary"]');
  s = await waitStep(D, 'join2');
  ok('E then who she is to Bo', s && s.h1 === 'Who are you to Bo?', s);
  await type(D, '#obsMe', 'Dee'); await tap(D, '[data-obs-act="primary"]');
  const dUid = await uidOf(D);
  const dAfter = await until(async () => { const h = await adminGet('households/' + hid); return h && h.memberInfo && h.memberInfo[dUid] && h.memberInfo[dUid].name === 'Dee' ? h : null; }, 15000);
  ok('E her name is on the server, setup done, by field path', !!dAfter && dAfter.memberInfo[dUid].setupDone === true && JSON.stringify(dAfter.memberInfo[oUid]) === JSON.stringify(dBefore.memberInfo[oUid]), dAfter && dAfter.memberInfo);
  const dHome = await until(async () => (await D.evaluate(() => !document.getElementById('obStory') && state.babies.length === 1 && state.babies[0].name === 'Bo')) || null, 10000);
  ok('E the story is gone and she sees Bo\'s day', !!dHome);
  await dctx.close();

  /* ================================================================================================ */
  /* Two phones on one family, both on the story's first step (CI on 28abd39b: sw-idle-reload, signout-page-emu). The
     story lives on document.body, so a paint no longer replaces it: when the family is set up on one phone, the other
     must step aside for what arrived, or its welcome stays over Robin's home and a second "We have a baby" makes a
     second baby. */
  console.log('\nF. set up on one phone, the other steps aside for it');
  const twoPhones = async (email) => {
    const P1 = await person(email); const s1 = await waitStep(P1.page, 'stage', 40000);
    const P2 = await person(email); const s2 = await waitStep(P2.page, 'stage', 40000);
    return { P1, P2, both: !!s1 && s1.step === 'stage' && !!s2 && s2.step === 'stage', hid: await P1.page.evaluate(() => window.LL.householdId) };
  };
  {
    const { P1, P2, both, hid: kHid } = await twoPhones('kit@obstory.test');
    ok('F both phones open on the story\'s first step', both);
    await tap(P1.page, '[data-obs-act="stage:baby"]');
    await type(P1.page, '#obsName0', 'Robin'); await tap(P1.page, '[data-obs-pick="born"][data-v="0"]');
    await tap(P1.page, '[data-obs-act="primary"]');   // who: names only, nothing saved yet
    await tap(P1.page, '[data-obs-act="primary"]');   // feeding: commitBabies() makes Robin here
    const onServer = await until(async () => { const h = await adminGet('households/' + kHid); const app = h && h.app; return app && (app.babies || []).length ? app : null; }, 20000);
    ok('F (Robin reaches the server from phone 1)', !!onServer, onServer);
    const p2 = await until(async () => P2.page.evaluate(() => (!document.getElementById('obStory') && state.babies.length === 1 && /Robin/.test((document.getElementById('app') || {}).innerText || '')) ? true : null), 20000);
    ok('F the other phone shows Robin\'s home by itself, the story gone', !!p2, await P2.page.evaluate(() => ({ story: !!document.getElementById('obStory'), babies: state.babies.map((x) => x.name), active: state.activeBabyId })));
    await sleep(1500);
    const later = await adminGet('households/' + kHid);
    const ones = { server: ((later && later.app && later.app.babies) || []).map((x) => x.name), p1: await P1.page.evaluate(() => state.babies.map((x) => x.name)), p2: await P2.page.evaluate(() => state.babies.map((x) => x.name)) };
    ok('F and one baby, Robin, on the server and on each phone', ones.server.join() === 'Robin' && ones.p1.join() === 'Robin' && ones.p2.join() === 'Robin', ones);
    ok('F the phone that set it up is still on its own run, at the first log', ((await step(P1.page)) || {}).step === 'firstlog', await step(P1.page));
    await P1.ctx.close(); await P2.ctx.close();
  }
  {
    const { P1, P2, both, hid: lHid } = await twoPhones('lee@obstory.test');
    ok('F2 both phones open on the story\'s first step', both);
    await tap(P1.page, '[data-obs-act="stage:expecting"]');
    await P1.page.evaluate((v) => { const e = document.getElementById('pgDate'); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, ymdIn(140));
    await tap(P1.page, '[data-obs-act="primary"]');
    const lUid = await uidOf(P1.page);
    const pg = await until(async () => { const d = await adminGet('households/' + lHid + '/pregnancy/' + lUid); return d && d.data && d.data.stage === 'expecting' ? d : null; }, 20000);
    const p2 = await until(async () => P2.page.evaluate(() => (!document.getElementById('obStory') && !!state.pregnancy && state.pregnancy.stage === 'expecting') ? true : null), 20000);
    ok('F2 a pregnancy set up on one phone: the other steps aside for it', !!pg && !!p2, await P2.page.evaluate(() => ({ story: !!document.getElementById('obStory'), preg: !!state.pregnancy })));
    await P1.ctx.close(); await P2.ctx.close();
  }

  /* ================================================================================================ */
  /* One tab, two people, no reload. v542's cubbyEmptyPage sweeps #obStory off the page when somebody leaves, but the
     story's own ctx and root live in app/onboard-story.js: unless they are forgotten too, the next person's start()
     sees a story already running, mounts nothing, and the old names wait in ctx.d. */
  console.log('\nG. somebody leaves with the story open; the next person on this tab starts clean');
  /* OBS_G_ONLY=G5 runs one row alone, so a row can be proven red on its own (each earlier row leaves its story
     behind on a build without forget, and a later row would then fail for the earlier row's reason). */
  const G_ONLY = process.env.OBS_G_ONLY || '';
  const gRow = (id) => !G_ONLY || G_ONLY === id;
  {
    const G = await person('ivy@obstory.test'); const P = G.page;
    const atDoor = () => P.waitForFunction(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv'), { timeout: 15000 }).then(() => true, () => false);
    const swapIn = async (email) => { await makeAccount(email); await P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW); };
    const clean = async (row, hers) => {
      const s = await waitStep(P, 'stage', 30000);
      const c = await P.evaluate(() => { const x = window.obStory._ctx(); return x && { mode: x.mode, path: x.path, solo: !!x.solo, babies: x.d.babies.join(''), ids: x.d.babyIds.length, me: x.d.me, pregId: x.d.pregId }; });
      const text = await P.evaluate(() => document.body.innerText);
      ok('G ' + row + ': the next person gets the welcome\'s first step, empty, nothing of hers',
        !!s && s.step === 'stage' && !!c && c.mode === 'live' && c.path === 'start' && !c.solo && c.babies === '' && !c.ids && !c.me && !c.pregId && !hers.test(text),
        { step: s && s.step, ctx: c, hers: (text.match(hers) || [])[0] || null });
    };
    const halOut = async () => { await P.evaluate(() => window.LL.signOut()); await atDoor(); await sleep(600); };
    // G1 Ivy, new, types her baby's name on "who" and her session ends elsewhere
    if (gRow('G1')) {
    ok('(G1 Ivy is on the first step)', !!(await waitStep(P, 'stage', 40000)));
    await tap(P, '[data-obs-act="stage:baby"]'); await type(P, '#obsName0', 'Ivybelle');
    ok('(G1 her name is typed on "who")', ((await step(P)) || {}).step === 'who');
    await P.evaluate(() => { window.LL.auth.signOut(); }); ok('(G1 she is at the door)', await atDoor()); await sleep(600);
    await swapIn('hal@obstory.test'); await clean('G1 a name typed on "who"', /Ivybelle/);
    await halOut();
    } else { await P.evaluate(() => window.LL.signOut()); await atDoor(); await sleep(600); }
    // G2 Jo, new, reaches "you" with Jorunn saved; her name is on its way to the server when she goes. It arrives once Hal is in.
    if (gRow('G2')) {
    await swapIn('jorunn.mum@obstory.test'); ok('(G2 Jo is on the first step)', !!(await waitStep(P, 'stage', 40000)));
    await tap(P, '[data-obs-act="stage:baby"]'); await type(P, '#obsName0', 'Jorunn'); await tap(P, '[data-obs-pick="born"][data-v="0"]');
    await tap(P, '[data-obs-act="primary"]'); await tap(P, '[data-obs-act="primary"]'); await tap(P, '[data-obs-act="log:none"]');
    await type(P, '#obsMe', 'Jo'); await tap(P, '[data-obs-pick="rel"][data-v="Mum"]');
    await P.evaluate(() => { window.__realSave = window.LL.saveIdentity; window.LL.saveIdentity = () => new Promise((r) => { window.__letJo = r; }); });
    await tap(P, '[data-obs-act="primary"]');
    ok('(G2 her name is on its way)', await P.evaluate(() => typeof window.__letJo === 'function' && document.querySelector('#obStory .obs-pri[aria-busy="true"]') !== null));
    await P.evaluate(() => { window.LL.auth.signOut(); }); ok('(G2 she is at the door)', await atDoor()); await sleep(600);
    await P.evaluate(() => { window.LL.saveIdentity = window.__realSave; });
    await swapIn('hal@obstory.test'); await clean('G2 her own run past the save, a write on its way', /Jorunn/);
    await P.evaluate(() => window.__letJo && window.__letJo()); await sleep(900);   // (on a build without forget her run never got this far)
    await clean('G2 and when her late answer lands, it moves nothing of his', /Jorunn/);
    await halOut();
    }
    // G3-G5 Olive, with Bo: a look back, a staged join path, and the reminder primer, each open when her session ends elsewhere
    const OLIVE = /\b(Bo|Olive)\b/;
    for (const [row, open] of [
      ['G3 a look back open', () => window.cubbyWelcomeAgain()],
      ['G4 the joining steps open', () => window.obStory.join({ inviter: 'Olive', baby: 'Bo', me: 'Olive' }, () => {})],
      ['G5 the reminder primer open (start() already mounted over a primer before forget: this row guards it, it does not prove the cure)', () => window.obStory.primer(() => {})]]) {
      if (!gRow(row.slice(0, 2))) continue;
      await swapIn('olive@obstory.test');
      await until(async () => P.evaluate(() => !!window.LL.householdId && state.babies.length === 1 && !document.getElementById('llAuthOv')), 30000);
      const up = await P.evaluate((src) => { (0, eval)('(' + src + ')')(); const r = document.getElementById('obStory'); return !!r && !!window.obStory._ctx(); }, open.toString());
      ok('(' + row + ': it is up)', up);
      await P.evaluate(() => { window.LL.auth.signOut(); }); ok('(' + row + ': she is at the door)', await atDoor()); await sleep(600);
      await swapIn('hal@obstory.test'); await clean(row, OLIVE);
      await halOut();
    }
    // G6 a render still on its way when she goes lands at the door, before the next person's first screen. Staged, not
    // raced: the page is emptied (cubbyEmptyPage) and still sweeping (no cubbyPageOpen yet) when render() runs, so the
    // welcome that render() starts is swept off the page. The next person must still get a welcome of their own.
    if (gRow('G6')) {
      await swapIn('olive@obstory.test');
      await until(async () => P.evaluate(() => !!window.LL.householdId && state.babies.length === 1 && !document.getElementById('llAuthOv')), 30000);
      await P.evaluate(() => { window.LL.auth.signOut(); }); ok('(G6 she is at the door)', await atDoor()); await sleep(600);
      const door = await P.evaluate(() => { const st = window.obStory.start; let n = 0; window.obStory.start = function () { n++; return st.apply(this, arguments); };
        try { render(); } finally { window.obStory.start = st; }
        return new Promise((r) => setTimeout(() => r({ starts: n, up: !!document.getElementById('obStory') }), 50)); });
      ok('(G6 the render at the door started a welcome and the sweep took it off the page)', door.starts >= 1 && door.up === false, door);
      await swapIn('hal@obstory.test'); await clean('G6 a render of hers at the door, before his first screen', OLIVE);
      await halOut();
    }
    await G.ctx.close();
  }

  ok('no page errors on any phone', errs.length === 0, errs.slice(0, 4));
  await browser.close();
  serveProc.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('ONBOARD-STORY-EMU: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
