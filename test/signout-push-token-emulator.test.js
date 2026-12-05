/* Signing out ends this device's reminders for her, and only this device's.
 *
 * The REAL app (app/index.html + app/store-firebase.js) against the Firestore + Auth emulators and the real rules.
 * The Worker cron sends a due reminder to every token in users/{uid}.push.tokens and checks only that she is
 * still in the family, which a sign-out does not change. Log out (LL.signOut) took no token away, so after she
 * signed out her baby's medicine reminders, named, kept reaching this phone, onto the lock screen of whoever
 * signs in on it next. Only Off (disablePush) and account deletion dropped tokens.
 *
 *   W  Ann turns reminders on on this device (storePushToken, the real write), chooses product news and set feed
 *      times here, and has a second phone whose token is in her map too. She logs out: this device's key is gone
 *      from users/{Ann}, her other phone's key and push.enabled are still there, and this device's whole push
 *      setup (opt-in, remembered token, news consent, feed times) is back to a fresh device's.
 *   N  Cleo, on the native wrapper: her token reached the page the way the wrapper hands it over
 *      (window.__cubbyPushToken + onNativePushToken), on an install that never remembered it (stored before this
 *      build). She logs out: that key is gone, her other phone's survives, and the device registration is
 *      dropped (window.cubbyDisableNativePush, a spy here: it is the native SDK's).
 *   B  Bea signs in next in that same tab and the wrapper's silent token refresh arrives (onNativePushToken,
 *      explicit=false): nothing is stored to Bea, who never chose reminders. Companion: Bea taps On (explicit),
 *      and the same matcher finds the token in her doc, with none of Ann's choices (news, feed times) in it.
 *   E  Ann signs back in, turns reminders on, and is signed out from elsewhere (auth.signOut, the way another tab
 *      or a revoked session lands): nothing can be written, so her key stays, but the registration is dropped and
 *      the opt-in reset.
 *   O  Dana logs out of the native app OFFLINE, where FCM's deleteToken fails (the spy rejects with no network, as
 *      the SDK does): the sign-out still reaches the door inside the 3 s bound, and the device remembers that its
 *      registration is still owed a drop. Coming back online tries again ('online'), and so does the next launch
 *      (a reload). While it is owed, the same live token handed over for Bea is refused; once the drop lands,
 *      nothing is owed and a fresh token stores for Bea. Her queued key delete survives that reload and Bea's
 *      session in HER mutation queue, and lands when Dana signs in again.
 *   ON Cleo logs out of the native app offline before this launch's token has reached the page: the drop is
 *      owed all the same, and lands once back online.
 *   NP the same with the OS permission never granted (so no launch ever made a token): the drop is tried once
 *      but never owed, so a deleteToken that can never land cannot hold Reminders On back on that phone.
 *      Companion: only the permission changed to granted, and the same failure is owed.
 *   G  FCM refuses the drop while online, over and over: after five online failures AND an hour it is let go
 *      and logged. Each half is staged apart (an hour old with three failures; six inside the hour), and
 *      failures offline are not counted.
 *   V  the drop is owed and FCM becomes reachable while the app is in the background (no 'online', no
 *      reload): the app coming to the front (visibilitychange) lands it.
 *   S  the same, and the next sign-in on the phone lands it, with no Reminders On tap.
 *   Web (a second tab with no native spy; the browser's push subscription and FCM's getToken/deleteToken are
 *      stand-ins, since headless Chrome cannot subscribe):
 *   WA Eve's token was stored before this build remembered it: Log out finds it through getToken on the live
 *      subscription, deletes that key only, calls deleteToken and unsubscribes.
 *   WB companion: with no subscription, getToken is never called (it would make one) and nothing subscribes.
 *   WE signed out from elsewhere: nothing is written, but the subscription is still dropped.
 *   WH getToken hangs (a token past FCM's 7-day refresh on a network that never answers): the key this device
 *      remembered is still deleted and the subscription still dropped, inside the bound.
 *   WR the unsubscribe fails: the device owes it, Reminders On waits on it (no permission asked), and the next
 *      'online' drops it; companion: with nothing owed, Reminders On goes ahead to the ask.
 *
 * Every "gone" is read by the same admin matcher that first finds the key there.
 *
 *   node test/signout-push-token-emulator.test.js
 *
 * Ports: FS_PORT, AUTH_PORT, WEB_PORT, HUB_PORT, LOG_PORT, WS_PORT.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8817;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9817;
const WEB_PORT = Number(process.env.WEB_PORT) || 8818;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-signoutpush';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-signoutpush';
// Shaped like FCM registration tokens: a colon, dashes and underscores, which a dotted field path would misread.
const TOK = {
  annHere: 'eAnnThisDevice-x_1:APA91bHereAnn-Token_aa',
  annOther: 'fAnnOtherPhone-y_2:APA91bOtherAnn-Token_bb',
  cleoHere: 'gCleoNative-z_3:APA91bHereCleo-Token_cc',
  cleoOther: 'hCleoTablet-w_4:APA91bOtherCleo-Token_dd',
  rotated: 'iRotatedSilent-v_5:APA91bRotated-Token_ee',
  annAgain: 'jAnnAgain-u_6:APA91bAgainAnn-Token_ff',
  dana: 'kDanaOffline-t_7:APA91bDana-Token_gg',
  fresh: 'lFreshForBea-s_8:APA91bFresh-Token_hh',
  eve: 'mEveWeb-r_9:APA91bEveWeb-Token_ii',
  eveOther: 'nEvePhone-q_0:APA91bEveOther-Token_jj',
  eveAgain: 'oEveAgain-p_1:APA91bEveAgain-Token_kk',
  gina: 'pGinaOnline-o_2:APA91bGina-Token_ll',
  ginaAgain: 'qGinaAgain-n_3:APA91bGinaAgain-Token_mm'
};
const OWED_KEY = 'cubby-push-release-owed';

let pass = 0, fail = 0;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 700) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.SIGNOUT_PUSH_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-signoutpush-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { SIGNOUT_PUSH_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(firebaseBin, [
      'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}`
    ], { cwd: scratch, env, stdio: 'inherit' });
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
function toValue(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (typeof x === 'string') return { stringValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toValue) } };
  const fields = {}; Object.keys(x).forEach((k) => { fields[k] = toValue(x[k]); }); return { mapValue: { fields } };
}
async function adminGet(p) {
  const r = await fetch(FS_DOCS + p, { headers: ADMIN });
  if (r.status === 404) return null;
  const j = await r.json();
  return fromValue({ mapValue: { fields: j.fields || {} } });
}
/* Her other phone's token, written as the server sees any device's: into push.tokens beside what is there. */
async function adminAddToken(uid, tok) {
  const doc = (await adminGet('users/' + uid)) || {};
  const tokens = Object.assign({}, (doc.push && doc.push.tokens) || {});
  tokens[tok] = { ua: 'her other phone', at: Date.now() };
  const r = await fetch(FS_DOCS + 'users/' + uid + '?updateMask.fieldPaths=push.tokens', {
    method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: { push: toValue({ tokens }) } })
  });
  return r.ok;
}
/* THE matcher: the token keys the server holds for her, and her push.enabled. */
async function pushOf(uid) {
  const d = (await adminGet('users/' + uid)) || {};
  const p = d.push || {};
  return { tokens: Object.keys(p.tokens || {}), enabled: p.enabled === undefined ? null : p.enabled };
}
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  while (Date.now() < stop) { v = await fn(); if (v) return v; await sleep(150); }
  return v;
}

/* ---------- inner phase ---------- */
(async () => {
  console.log('\nsigning out ends this device\'s reminders for her, real client, real rules (' + (process.env.RULES_FILE ? 'RULES_FILE=' + RULES_FILE : 'firestore.rules') + ')\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')],
    { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  for (const f of ['store-firebase.js', 'index.html']) {
    const served = await fetch(`http://localhost:${WEB_PORT}/app/${f}`).then((r) => r.text()).catch(() => '');
    ok('the static server serves THIS checkout\'s app/' + f + ', byte for byte', served === fs.readFileSync(path.join(ROOT, 'app', f), 'utf8'));
  }

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const errs = [], offHostAnswered = [], consoleErrs = [], warns = [];
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  const ready = (page) => page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
  const makeAccount = async (email) => {
    const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
      { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
    if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
    return made.localId;
  };
  const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
  const atDoor = (page, ms) => page.waitForFunction(() => !window.LL.auth.currentUser && !!document.getElementById('llAuthOv'), { timeout: ms || 15000 }).then(() => true, () => false);
  const hidOf = async (uid) => ((await adminGet('users/' + uid)) || {}).householdId || null;
  const booted = async (page, uid, ms) => {
    const stop = Date.now() + (ms || 45000);
    while (Date.now() < stop) {
      const on = await page.evaluate(() => ({ uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: window.LL.householdId || null, door: !!document.getElementById('llAuthOv') }));
      if (on.uid === uid && on.hid && !on.door && on.hid === await hidOf(uid)) return true;
      await sleep(200);
    }
    return false;
  };
  /* This device, as the page holds it: its own push setup, the token it remembers, what it still owes, and how
     many times the native registration drop was tried and how many landed (the spy below). */
  const deviceOf = (page) => page.evaluate((OWED) => {
    let remembered = null, owed = null; try { remembered = localStorage.getItem('cubby-push-token'); owed = localStorage.getItem(OWED); } catch (e) {}
    const c = (typeof state !== 'undefined' && state.settings && state.settings.push) || null;
    return { enabled: !!(c && c.enabled), remembered, owed: owed ? JSON.parse(owed) : null,
      chosen: Object.keys((c && c.remindChosen) || {}).filter((k) => c.remindChosen[k]), news: !!(c && c.allow && c.allow.feature),
      feedTimes: (c && c.remind && c.remind.feedTimes) || [], newsAdopted: !!(c && c.newsAdopted),
      tries: window.__nativeUnreg || 0, unreg: window.__nativeUnregOk || 0, web: window.__web ? Object.assign({}, window.__web) : null };
  }, OWED_KEY);
  /* The wrapper's native SDK is not in Chrome: stand in for cubbyDisableNativePush as native-bridge.js defines it
     (null the handed-over token, then Msg.deleteToken()). FCM's deleteToken needs the network on iOS and Android
     and does not queue itself, so the spy rejects offline, or while the test says FCM cannot be reached. Installed
     before every document, so a reload (the next launch) has it too. */
  const installNativeSpy = (page) => page.evaluateOnNewDocument(() => {
    window.__nativeUnreg = 0; window.__nativeUnregOk = 0;
    window.cubbyDisableNativePush = function () {
      window.__nativeUnreg++; window.__cubbyPushToken = null;
      let fail = !navigator.onLine; try { if (localStorage.getItem('test:native-deletetoken-fails') === '1') fail = true; } catch (e) {}
      if (fail) return Promise.reject(new Error('SERVICE_NOT_AVAILABLE'));
      window.__nativeUnregOk++; return Promise.resolve();
    };
    // Msg.checkPermissions().receive === 'granted', as native-bridge.js answers it (test/native-push-bridge.test.js).
    window.cubbyNativePushGranted = function () {
      let g = true; try { if (localStorage.getItem('test:native-permission') === 'denied') g = false; } catch (e) {}
      return Promise.resolve(g);
    };
  });
  /* The web page's push stand-ins: one subscription the browser holds (or not), counting unsubscribe(); and
     FCM's getToken/deleteToken, counting. getRegistration goes in before any script runs; messaging after the
     SDK has loaded (setWebMessaging). deleteToken does not unsubscribe here: it stands for the SDK's network
     half, which stops there offline. */
  const installWebStubs = (page) => page.evaluateOnNewDocument(() => {
    const W = window.__web = { live: false, unsub: 0, unsubFails: false, getTok: 0, getTokHang: false, del: 0, subscribe: 0, tok: null };
    const sub = { endpoint: 'https://push.example.invalid/send/test-web-endpoint',
      unsubscribe() { W.unsub++; if (W.unsubFails) return Promise.reject(new Error('unsubscribe failed')); W.live = false; return Promise.resolve(true); } };
    const reg = { pushManager: {
      getSubscription() { return Promise.resolve(W.live ? sub : null); },
      subscribe() { W.subscribe++; W.live = true; return Promise.resolve(sub); } } };
    try { navigator.serviceWorker.getRegistration = function () { return Promise.resolve(reg); }; } catch (e) {}
  });
  const setWebMessaging = (page) => page.evaluate(() => {
    const W = window.__web;
    const m = {
      getToken() { W.getTok++; if (W.getTokHang) return new Promise(() => {}); return Promise.resolve(W.live ? W.tok : null); },
      deleteToken() { W.del++; return Promise.resolve(true); }
    };
    const f = function () { return m; }; f.isSupported = function () { return true; };
    window.firebase.messaging = f;
    return true;
  });
  /* LL.signOut, timed, never waited on for more than 20 s (an unbounded wait offline is a failure, not a hang). */
  const logOut = (page) => page.evaluate(() => {
    const t0 = Date.now();
    return Promise.race([window.LL.signOut().then(() => ({ ms: Date.now() - t0, done: true })),
      new Promise((r) => setTimeout(() => r({ ms: Date.now() - t0, done: false }), 20000))]);
  });

  const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
  const P = await ctx.newPage();
  P.on('pageerror', (e) => errs.push(e.message));
  P.on('console', (m) => { if (m.type() === 'error') consoleErrs.push(m.text().slice(0, 300)); if (m.type() === 'warn' || m.type() === 'warning') warns.push(m.text().slice(0, 300)); });
  P.on('response', (rs) => { try { const h = new URL(rs.url()).hostname; if (h && h !== 'localhost' && h !== '127.0.0.1') offHostAnswered.push(h); } catch (e) {} });
  await P.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await installNativeSpy(P);
  await P.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
  await ready(P);

  const annUid = await makeAccount('ann@signoutpush.test');
  const cleoUid = await makeAccount('cleo@signoutpush.test');
  const beaUid = await makeAccount('bea@signoutpush.test');
  const danaUid = await makeAccount('dana@signoutpush.test');
  const eveUid = await makeAccount('eve@signoutpush.test');
  const ginaUid = await makeAccount('gina@signoutpush.test');

  /* ---------------- W ---------------- */
  console.log('\n  W  Ann logs out on this device; her other phone keeps its reminders');
  await signIn(P, 'ann@signoutpush.test');
  ok('Ann boots into her own family', await booted(P, annUid));
  const stored = await P.evaluate((t) => storePushToken(t, true), TOK.annHere);
  ok('(this device stored its token to Ann, through the real storePushToken)', stored === true, { stored });
  ok('(her other phone\'s token is added beside it)', await adminAddToken(annUid, TOK.annOther));
  const annBefore = await pushOf(annUid);
  ok('(before: the matcher finds BOTH keys in users/{Ann}, and push.enabled true)',
    annBefore.tokens.includes(TOK.annHere) && annBefore.tokens.includes(TOK.annOther) && annBefore.enabled === true, annBefore);
  ok('(before: this device is opted in)', (await deviceOf(P)).enabled === true);
  // Her own choices on this device, through the real setters: product news, and feeds at set times.
  await P.evaluate(() => {
    setPushAllow('feature', true); setRemind('feed', true);
    const c = pushCfg(); c.remind.feedMode = 'times'; c.remind.feedTimes = ['06:00', '09:00']; remindSave();
    try { closeSheet(); } catch (e) {}
  });
  const annChose = await until(async () => { const d = (await adminGet('users/' + annUid)) || {}; const p = d.push || {}; return (p.chosen && p.chosen.feature && p.remind) ? p : null; }, 8000);
  ok('(before: her news and feed-time choices reached users/{Ann})', !!annChose, ((await adminGet('users/' + annUid)) || {}).push);
  const devW0 = await deviceOf(P);
  ok('(before: this device holds her choices)', devW0.chosen.includes('feature') && devW0.news && devW0.feedTimes.length === 2, devW0);
  const unregW0 = devW0.unreg;
  const outW = await logOut(P);
  ok('W Log out finishes', outW.done, outW);
  ok('W and reaches the door', await atDoor(P));
  const annAfter = await until(async () => { const p = await pushOf(annUid); return p.tokens.includes(TOK.annHere) ? null : p; }, 8000) || await pushOf(annUid);
  ok('W this device\'s key is gone from users/{Ann}.push.tokens', !annAfter.tokens.includes(TOK.annHere), annAfter);
  ok('W her other phone\'s key is still there', annAfter.tokens.includes(TOK.annOther), annAfter);
  ok('W push.enabled is unchanged for her other phone', annAfter.enabled === true, annAfter);
  const devW = await deviceOf(P);
  ok('W this device\'s own opt-in is reset', devW.enabled === false, devW);
  ok('W and it no longer remembers a token of hers', devW.remembered === null, devW);
  ok('W the device registration is dropped', devW.unreg > unregW0, { devW, unregW0 });
  ok('W none of her choices stay on this device (news, feeds, feed times)', devW.chosen.length === 0 && !devW.news && devW.feedTimes.length === 0 && !devW.newsAdopted, devW);
  ok('W and with the drop landed, nothing is owed', devW.owed === null, devW);

  /* ---------------- B ---------------- */
  console.log('\n  B  Bea signs in next in that tab; the silent token refresh stores nothing for her');
  await signIn(P, 'bea@signoutpush.test');
  ok('Bea boots into her own family', await booted(P, beaUid));
  await P.evaluate((t) => { window.__cubbyPushToken = t; window.onNativePushToken(t, 'ios', false); }, TOK.rotated);
  await sleep(2500); // a store would have landed by now
  const beaSilent = await pushOf(beaUid);
  ok('B the silent refresh stored no token to Bea, who never chose reminders', !beaSilent.tokens.includes(TOK.rotated), beaSilent);
  ok('B and none to Ann either', !(await pushOf(annUid)).tokens.includes(TOK.rotated));
  await P.evaluate((t) => window.onNativePushToken(t, 'ios', true), TOK.rotated);
  const beaChose = await until(async () => { const p = await pushOf(beaUid); return p.tokens.includes(TOK.rotated) ? p : null; }, 8000);
  ok('B companion: once Bea taps On, the same matcher finds the token in her doc', !!beaChose, await pushOf(beaUid));
  const beaPush = ((await adminGet('users/' + beaUid)) || {}).push || {};
  ok('B and none of Ann\'s news consent went with it (no chosen.feature, no allow.feature)', !(beaPush.chosen && beaPush.chosen.feature) && !(beaPush.allow && beaPush.allow.feature), beaPush);
  ok('B nor her feed reminders or feed times', !beaPush.remind && !(beaPush.allow && beaPush.allow.feed), beaPush);
  await logOut(P);
  ok('(Bea logs out)', await atDoor(P));
  ok('(and her own key goes with her)', !(await pushOf(beaUid)).tokens.includes(TOK.rotated), await pushOf(beaUid));

  /* ---------------- N ---------------- */
  console.log('\n  N  Cleo on the native wrapper, a token stored before this build remembered it');
  await signIn(P, 'cleo@signoutpush.test');
  ok('Cleo boots into her own family', await booted(P, cleoUid));
  await P.evaluate((t) => { window.__cubbyPushToken = t; window.onNativePushToken(t, 'ios', true); }, TOK.cleoHere);
  const cleoStored = await until(async () => { const p = await pushOf(cleoUid); return p.tokens.includes(TOK.cleoHere) ? p : null; }, 8000);
  ok('(the wrapper\'s hand-over stored her token)', !!cleoStored, await pushOf(cleoUid));
  ok('(her tablet\'s token is added beside it)', await adminAddToken(cleoUid, TOK.cleoOther));
  await P.evaluate(() => { try { localStorage.removeItem('cubby-push-token'); } catch (e) {} }); // an install older than this build
  const cleoBefore = await pushOf(cleoUid);
  ok('(before: the matcher finds both of Cleo\'s keys)', cleoBefore.tokens.includes(TOK.cleoHere) && cleoBefore.tokens.includes(TOK.cleoOther), cleoBefore);
  const unregN0 = (await deviceOf(P)).unreg;
  const outN = await logOut(P);
  ok('N Log out finishes and reaches the door', outN.done && await atDoor(P), outN);
  const cleoAfter = await until(async () => { const p = await pushOf(cleoUid); return p.tokens.includes(TOK.cleoHere) ? null : p; }, 8000) || await pushOf(cleoUid);
  ok('N the native token\'s key is gone from users/{Cleo}', !cleoAfter.tokens.includes(TOK.cleoHere), cleoAfter);
  ok('N her tablet\'s key is still there', cleoAfter.tokens.includes(TOK.cleoOther), cleoAfter);
  const devN = await deviceOf(P);
  ok('N the native registration is dropped (cubbyDisableNativePush)', devN.unreg > unregN0, { devN, unregN0 });
  ok('N and this device\'s opt-in is reset', devN.enabled === false, devN);

  /* ---------------- E ---------------- */
  console.log('\n  E  Ann is signed out from elsewhere: nothing can be written, the registration still goes');
  await signIn(P, 'ann@signoutpush.test');
  ok('Ann boots again', await booted(P, annUid));
  await P.evaluate((t) => { window.__cubbyPushToken = t; return storePushToken(t, true); }, TOK.annAgain);
  ok('(her token from this device is stored again)', (await pushOf(annUid)).tokens.includes(TOK.annAgain), await pushOf(annUid));
  const unregE0 = (await deviceOf(P)).unreg;
  await P.evaluate(() => window.LL.auth.signOut());
  ok('E the page reaches the door', await atDoor(P));
  await sleep(500);
  const devE = await deviceOf(P);
  ok('E the device registration is dropped', devE.unreg > unregE0, { devE, unregE0 });
  ok('E this device\'s opt-in is reset', devE.enabled === false, devE);
  ok('E it no longer remembers her token', devE.remembered === null, devE);
  console.log('    (her key after a sign-out from elsewhere, left for FCM to refuse: ' + (await pushOf(annUid)).tokens.includes(TOK.annAgain) + ')');

  /* ---------------- O ---------------- */
  console.log('\n  O  Dana logs out of the native app offline, where the registration drop fails');
  await signIn(P, 'dana@signoutpush.test');
  ok('Dana boots into her own family', await booted(P, danaUid));
  await P.evaluate((t) => { window.__cubbyPushToken = t; window.onNativePushToken(t, 'ios', true); }, TOK.dana);
  ok('(her token is stored)', !!(await until(async () => ((await pushOf(danaUid)).tokens.includes(TOK.dana) ? 1 : 0), 8000)), await pushOf(danaUid));
  await P.setOfflineMode(true);
  await sleep(300);
  const devO0 = await deviceOf(P);
  const outO = await logOut(P);
  console.log('    (offline Log out took ' + outO.ms + ' ms, finished: ' + outO.done + ')');
  ok('O Log out offline finishes, bounded (under 6 s)', outO.done && outO.ms < 6000, outO);
  ok('O and reaches the door', await atDoor(P, 8000));
  const devO = await deviceOf(P);
  ok('O this device\'s opt-in is reset offline too', devO.enabled === false, devO);
  ok('O the registration drop was tried offline, and failed', devO.tries > devO0.tries && devO.unreg === devO0.unreg, { devO0, devO });
  ok('O so the device remembers it still owes that drop, for her token', !!(devO.owed && devO.owed.native === true && (devO.owed.toks || []).includes(TOK.dana)), devO);
  ok('(offline, the server still holds her key)', (await pushOf(danaUid)).tokens.includes(TOK.dana), await pushOf(danaUid));
  // FCM stays out of reach after the network returns: coming back online tries again, and fails again.
  await P.evaluate(() => localStorage.setItem('test:native-deletetoken-fails', '1'));
  const triesBack0 = (await deviceOf(P)).tries;
  await P.setOfflineMode(false);
  const triedOnline = await until(async () => ((await deviceOf(P)).tries > triesBack0 ? 1 : 0), 8000);
  ok('O coming back online tries the drop again', !!triedOnline, await deviceOf(P));
  ok('(and while FCM cannot be reached, it is still owed)', !!(await deviceOf(P)).owed, await deviceOf(P));
  // The next launch: a reload, signed out. It tries again at boot, and her queued delete must survive it.
  await P.reload({ waitUntil: 'networkidle2', timeout: 45000 });
  await ready(P);
  const triedBoot = await until(async () => ((await deviceOf(P)).tries > 0 ? 1 : 0), 8000);
  ok('O the next launch tries the drop again', !!triedBoot, await deviceOf(P));
  ok('(still owed after that launch, FCM still unreachable)', !!(await deviceOf(P)).owed, await deviceOf(P));
  ok('O while it is owed, the release reports it is not done (Reminders On waits on this)', (await P.evaluate(() => window.cubbyRetryPushRelease ? window.cubbyRetryPushRelease() : 'missing')) === false);
  // Bea signs in on the handed-on phone and taps On; Msg.getToken() still returns Dana's live token.
  await signIn(P, 'bea@signoutpush.test');
  ok('Bea boots on the handed-on phone', await booted(P, beaUid));
  await P.evaluate((t) => { window.__cubbyPushToken = t; window.onNativePushToken(t, 'ios', true); }, TOK.dana);
  await sleep(2500);
  ok('O Dana\'s still-live token is not stored to Bea while its drop is owed', !(await pushOf(beaUid)).tokens.includes(TOK.dana), await pushOf(beaUid));
  // FCM is reachable again: the next 'online' drops it, and nothing is owed.
  await P.evaluate(() => localStorage.removeItem('test:native-deletetoken-fails'));
  const okBefore = (await deviceOf(P)).unreg;
  await P.setOfflineMode(true); await sleep(300); await P.setOfflineMode(false);
  const cleared = await until(async () => { const d = await deviceOf(P); return (d.unreg > okBefore && d.owed === null) ? d : null; }, 8000);
  ok('O once FCM answers, the owed drop lands and nothing is owed', !!cleared, await deviceOf(P));
  ok('O and the release reports done', (await P.evaluate(() => window.cubbyRetryPushRelease ? window.cubbyRetryPushRelease() : 'missing')) === true);
  await P.evaluate((t) => { window.__cubbyPushToken = t; window.onNativePushToken(t, 'ios', true); }, TOK.fresh);
  ok('O companion: the fresh token FCM mints next stores for Bea, by the same matcher', !!(await until(async () => ((await pushOf(beaUid)).tokens.includes(TOK.fresh) ? 1 : 0), 8000)), await pushOf(beaUid));
  await logOut(P);
  ok('(Bea logs out)', await atDoor(P));
  ok('(Dana\'s key is still waiting: only her own sign-in sends her queue)', (await pushOf(danaUid)).tokens.includes(TOK.dana), await pushOf(danaUid));
  await signIn(P, 'dana@signoutpush.test');
  ok('Dana signs back in', await booted(P, danaUid));
  const danaLater = await until(async () => { const p = await pushOf(danaUid); return p.tokens.includes(TOK.dana) ? null : p; }, 15000);
  ok('O the delete waited in HER queue through a relaunch and Bea\'s session, and lands once she is back', !!danaLater, await pushOf(danaUid));
  await logOut(P);
  ok('(Dana logs out again)', await atDoor(P));

  /* ---------------- ON ---------------- */
  console.log('\n  ON  a native Log out offline before this launch\'s token has arrived: the drop is owed all the same');
  await signIn(P, 'cleo@signoutpush.test');
  ok('Cleo boots again', await booted(P, cleoUid));
  await P.evaluate(() => { window.__cubbyPushToken = null; try { localStorage.removeItem('cubby-push-token'); } catch (e) {} });
  ok('(before: no token known on this page, nothing owed)', await P.evaluate(() => !window.__cubbyPushToken && !localStorage.getItem('cubby-push-token') && !localStorage.getItem('cubby-push-release-owed')));
  await P.setOfflineMode(true);
  await sleep(300);
  const outON = await logOut(P);
  ok('ON Log out offline finishes, bounded, and reaches the door', outON.done && outON.ms < 6000 && await atDoor(P, 8000), outON);
  const devON = await deviceOf(P);
  ok('ON the failed native drop is owed though no token was known', !!(devON.owed && devON.owed.native === true), devON);
  const onBefore = devON.unreg;
  await P.setOfflineMode(false);
  const onCleared = await until(async () => { const d = await deviceOf(P); return (d.unreg > onBefore && d.owed === null) ? d : null; }, 8000);
  ok('ON back online it lands, and nothing is owed', !!onCleared, await deviceOf(P));

  /* ---------------- NP ---------------- */
  console.log('\n  NP  a native Log out where this install can hold no registration: no token here, permission never granted');
  const fails = (on) => P.evaluate((v) => { if (v) localStorage.setItem('test:native-deletetoken-fails', '1'); else localStorage.removeItem('test:native-deletetoken-fails'); }, on);
  const permission = (granted) => P.evaluate((v) => { if (v) localStorage.removeItem('test:native-permission'); else localStorage.setItem('test:native-permission', 'denied'); }, granted);
  const noTokenHere = () => P.evaluate(() => { window.__cubbyPushToken = null; try { localStorage.removeItem('cubby-push-token'); } catch (e) {} });
  await signIn(P, 'cleo@signoutpush.test');
  ok('Cleo boots again', await booted(P, cleoUid));
  await noTokenHere(); await permission(false); await fails(true);   // deleteToken fails for an install that never registered
  const np0 = await deviceOf(P);
  const outNP = await logOut(P);
  ok('NP Log out finishes and reaches the door', outNP.done && await atDoor(P), outNP);
  const devNP = await deviceOf(P);
  ok('NP the registration drop is still tried once', devNP.tries > np0.tries, { np0, devNP });
  ok('NP but with no token here and no permission, it is not owed', devNP.owed === null, devNP);
  ok('NP so nothing holds Reminders On back (the release reports done)', (await P.evaluate(() => window.cubbyRetryPushRelease())) === true);
  // Companion: one thing changed, the permission granted (the launch then makes a token): the same matcher finds it owed.
  await signIn(P, 'cleo@signoutpush.test');
  ok('Cleo boots again', await booted(P, cleoUid));
  await noTokenHere(); await permission(true);
  await logOut(P);
  ok('(she logs out)', await atDoor(P));
  const devNPc = await deviceOf(P);
  ok('NP companion: with the permission granted, the same failed drop is owed', !!(devNPc.owed && devNPc.owed.native === true), devNPc);
  await fails(false);
  ok('(and lands once FCM answers)', (await P.evaluate(() => window.cubbyRetryPushRelease())) === true && (await deviceOf(P)).owed === null, await deviceOf(P));

  /* ---------------- G ---------------- */
  console.log('\n  G  FCM refuses the drop while online, again and again: after five tries and an hour it is let go');
  const owedNow = async () => (await deviceOf(P)).owed;
  const age = (ms) => P.evaluate((K, v) => { const o = JSON.parse(localStorage.getItem(K)); o.since = Date.now() - v; localStorage.setItem(K, JSON.stringify(o)); }, OWED_KEY, ms);
  const retry = () => P.evaluate(() => window.cubbyRetryPushRelease());
  await signIn(P, 'gina@signoutpush.test');
  ok('Gina boots into her own family', await booted(P, ginaUid));
  await P.evaluate((t) => { window.__cubbyPushToken = t; window.onNativePushToken(t, 'ios', true); }, TOK.gina);
  ok('(her token is stored)', !!(await until(async () => ((await pushOf(ginaUid)).tokens.includes(TOK.gina) ? 1 : 0), 8000)), await pushOf(ginaUid));
  await fails(true);
  await logOut(P);
  ok('(she logs out)', await atDoor(P));
  const g0 = await owedNow();
  ok('G the failed drop is owed, and the failure online is counted', !!(g0 && g0.native === true && g0.fails === 1 && g0.since > 0), g0);
  await age(2 * 3600e3); await retry(); await retry();
  const gCount = await owedNow();
  ok('G an hour old with three failures: still owed (the count half)', !!(gCount && gCount.native === true && gCount.fails === 3), gCount);
  await age(0); await retry(); await retry(); await retry();
  const gTime = await owedNow();
  ok('G six failures inside the hour: still owed (the time half)', !!(gTime && gTime.native === true && gTime.fails === 6), gTime);
  await P.setOfflineMode(true); await sleep(300);
  await retry(); await retry();
  ok('G failures offline are not counted', ((await owedNow()) || {}).fails === 6, await owedNow());
  await age(2 * 3600e3);
  ok('(still owed while offline, an hour on)', !!(await owedNow()));
  await P.setOfflineMode(false);
  const gLet = await until(async () => ((await owedNow()) === null ? 1 : 0), 8000);
  ok('G online again, past five failures and an hour, the drop is let go: nothing is owed', !!gLet, await deviceOf(P));
  ok('G and the release reports done, so Reminders On works on this phone again', (await retry()) === true);
  ok('G letting it go is written to the console', warns.some((w) => /gave up/.test(w)), warns.slice(-4));
  await fails(false);

  /* ---------------- V ---------------- */
  console.log('\n  V  FCM is reachable again while the app sat in the background: coming to the front lands the drop');
  await signIn(P, 'gina@signoutpush.test');
  ok('Gina boots again', await booted(P, ginaUid));
  await P.evaluate((t) => { window.__cubbyPushToken = t; window.onNativePushToken(t, 'ios', true); }, TOK.ginaAgain);
  ok('(her token is stored)', !!(await until(async () => ((await pushOf(ginaUid)).tokens.includes(TOK.ginaAgain) ? 1 : 0), 8000)), await pushOf(ginaUid));
  await fails(true);
  await logOut(P);
  ok('(she logs out, and the drop is owed)', await atDoor(P) && !!(await owedNow()), await deviceOf(P));
  await fails(false);   // the network came back while suspended: no 'online', no reload
  await sleep(1500);
  ok('(nothing has tried it since: still owed)', !!(await owedNow()), await deviceOf(P));
  const v0 = (await deviceOf(P)).unreg;
  await P.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const vDone = await until(async () => { const d = await deviceOf(P); return (d.unreg > v0 && d.owed === null) ? d : null; }, 8000);
  ok('V the app coming to the front lands the owed drop', !!vDone, await deviceOf(P));

  /* ---------------- S ---------------- */
  console.log('\n  S  the next sign-in on this phone lands an owed drop, with no Reminders On tap');
  await signIn(P, 'gina@signoutpush.test');
  ok('Gina boots again', await booted(P, ginaUid));
  await P.evaluate((t) => { window.__cubbyPushToken = t; window.onNativePushToken(t, 'ios', true); }, TOK.ginaAgain);
  ok('(her token is stored)', !!(await until(async () => ((await pushOf(ginaUid)).tokens.includes(TOK.ginaAgain) ? 1 : 0), 8000)), await pushOf(ginaUid));
  await fails(true);
  await logOut(P);
  ok('(she logs out, and the drop is owed)', await atDoor(P) && !!(await owedNow()), await deviceOf(P));
  await fails(false);
  await sleep(1500);
  ok('(nothing has tried it since: still owed)', !!(await owedNow()), await deviceOf(P));
  const s0 = (await deviceOf(P)).unreg;
  await signIn(P, 'bea@signoutpush.test');
  const sDone = await until(async () => { const d = await deviceOf(P); return (d.unreg > s0 && d.owed === null) ? d : null; }, 10000);
  ok('S Bea signing in lands the owed drop', !!sDone, await deviceOf(P));
  ok('(Bea boots into her own family)', await booted(P, beaUid));
  await logOut(P);
  ok('(Bea logs out)', await atDoor(P));

  /* ---------------- Web ---------------- */
  console.log('\n  Web  a browser tab with no native SDK');
  const wctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
  const Q = await wctx.newPage();
  Q.on('pageerror', (e) => errs.push(e.message));
  Q.on('console', (m) => { if (m.type() === 'error') consoleErrs.push(m.text().slice(0, 300)); });
  Q.on('response', (rs) => { try { const h = new URL(rs.url()).hostname; if (h && h !== 'localhost' && h !== '127.0.0.1') offHostAnswered.push(h); } catch (e) {} });
  await Q.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await installWebStubs(Q);
  await Q.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
  await ready(Q);
  await setWebMessaging(Q);
  ok('(this tab has no native unregister: a browser\'s own)', await Q.evaluate(() => typeof window.cubbyDisableNativePush) === 'undefined');
  const web = async () => (await deviceOf(Q)).web;

  console.log('\n  WA  a token stored before this build remembered it, found through the live subscription');
  await signIn(Q, 'eve@signoutpush.test');
  ok('Eve boots into her own family', await booted(Q, eveUid));
  await Q.evaluate((t) => { window.__web.live = true; window.__web.tok = t; return storePushToken(t, true); }, TOK.eve);
  ok('(her other phone\'s token is added beside it)', await adminAddToken(eveUid, TOK.eveOther));
  await Q.evaluate(() => localStorage.removeItem('cubby-push-token'));  // an install older than this build
  ok('(before: the matcher finds both of Eve\'s keys)', (await pushOf(eveUid)).tokens.includes(TOK.eve), await pushOf(eveUid));
  const wa0 = await web();
  const outWA = await logOut(Q);
  ok('WA Log out finishes and reaches the door', outWA.done && await atDoor(Q), outWA);
  const eveA = await until(async () => { const p = await pushOf(eveUid); return p.tokens.includes(TOK.eve) ? null : p; }, 8000) || await pushOf(eveUid);
  ok('WA the web token\'s key is gone from users/{Eve}', !eveA.tokens.includes(TOK.eve), eveA);
  ok('WA her other phone\'s key is still there', eveA.tokens.includes(TOK.eveOther), eveA);
  const wa = await web();
  ok('WA FCM was asked which token this subscription is', wa.getTok > wa0.getTok, { wa0, wa });
  ok('WA FCM\'s deleteToken was called', wa.del > wa0.del, { wa0, wa });
  ok('WA and the subscription was unsubscribed', wa.unsub > wa0.unsub && wa.live === false, { wa0, wa });
  ok('WA nothing is owed', (await deviceOf(Q)).owed === null, await deviceOf(Q));

  console.log('\n  WB  companion: no subscription, so nothing is asked of FCM');
  await signIn(Q, 'eve@signoutpush.test');
  ok('Eve boots again', await booted(Q, eveUid));
  const wb0 = await web();
  await logOut(Q);
  ok('(she logs out)', await atDoor(Q));
  const wb = await web();
  ok('WB getToken was never called (it would make a subscription)', wb.getTok === wb0.getTok, { wb0, wb });
  ok('WB and nothing subscribed', wb.subscribe === wb0.subscribe && wb.live === false, { wb0, wb });

  console.log('\n  WE  signed out from elsewhere: the subscription still goes');
  await signIn(Q, 'eve@signoutpush.test');
  ok('Eve boots again', await booted(Q, eveUid));
  await Q.evaluate((t) => { window.__web.live = true; window.__web.tok = t; return storePushToken(t, true); }, TOK.eveAgain);
  const we0 = await web();
  await Q.evaluate(() => window.LL.auth.signOut());
  ok('(the page reaches the door)', await atDoor(Q));
  const weDone = await until(async () => { const w = await web(); return (w.unsub > we0.unsub && !w.live) ? w : null; }, 8000);
  ok('WE the subscription is unsubscribed', !!weDone, await web());
  console.log('    (her key after a sign-out from elsewhere: ' + (await pushOf(eveUid)).tokens.includes(TOK.eveAgain) + ')');

  console.log('\n  WH  FCM\'s getToken never answers');
  await signIn(Q, 'eve@signoutpush.test');
  ok('Eve boots again', await booted(Q, eveUid));
  await Q.evaluate((t) => { window.__web.live = true; window.__web.tok = t; return storePushToken(t, true); }, TOK.eveAgain);
  ok('(her key from this tab is in her map)', (await pushOf(eveUid)).tokens.includes(TOK.eveAgain), await pushOf(eveUid));
  await Q.evaluate(() => { window.__web.getTokHang = true; });
  const wh0 = await web();
  const outWH = await logOut(Q);
  ok('WH Log out finishes, bounded (under 6 s)', outWH.done && outWH.ms < 6000, outWH);
  ok('(and reaches the door)', await atDoor(Q));
  const eveH = await until(async () => { const p = await pushOf(eveUid); return p.tokens.includes(TOK.eveAgain) ? null : p; }, 8000) || await pushOf(eveUid);
  ok('WH the key this tab remembered is deleted anyway', !eveH.tokens.includes(TOK.eveAgain), eveH);
  const whDone = await until(async () => { const w = await web(); return (w.unsub > wh0.unsub && !w.live) ? w : null; }, 8000);
  ok('WH and the subscription is unsubscribed anyway', !!whDone, await web());
  await Q.evaluate(() => { window.__web.getTokHang = false; });

  console.log('\n  WR  the unsubscribe fails, and is owed until it lands');
  await signIn(Q, 'eve@signoutpush.test');
  ok('Eve boots again', await booted(Q, eveUid));
  await Q.evaluate((t) => { window.__web.live = true; window.__web.tok = t; window.__web.unsubFails = true; return storePushToken(t, true); }, TOK.eveAgain);
  await logOut(Q);
  ok('(she logs out)', await atDoor(Q));
  const devR = await deviceOf(Q);
  ok('WR the failed unsubscribe is owed, for this subscription', !!(devR.owed && devR.owed.endpoint === 'https://push.example.invalid/send/test-web-endpoint') && devR.web.live === true, devR);
  // Reminders On while it is owed: FCM would hand back Eve's token for that subscription, so it waits.
  const permAsked = () => Q.evaluate(() => window.__perm || 0);
  await Q.evaluate(() => { window.__perm = 0; Notification.requestPermission = function () { window.__perm++; return Promise.resolve('denied'); }; });
  await Q.evaluate(() => enablePush());
  ok('WR Reminders On does not go ahead while the drop is owed (no permission asked)', (await permAsked()) === 0, await permAsked());
  await Q.evaluate(() => { window.__web.unsubFails = false; });
  const wr0 = await web();
  await Q.setOfflineMode(true); await sleep(300); await Q.setOfflineMode(false);
  const wrDone = await until(async () => { const d = await deviceOf(Q); return (d.web.unsub > wr0.unsub && !d.web.live && d.owed === null) ? d : null; }, 8000);
  ok('WR the next \'online\' unsubscribes it, and nothing is owed', !!wrDone, await deviceOf(Q));
  await Q.evaluate(() => enablePush());
  ok('WR companion: with nothing owed, Reminders On goes ahead to the permission ask', (await permAsked()) === 1, await permAsked());
  await Q.evaluate(() => { try { closeSheet(); } catch (e) {} });
  await wctx.close();

  await ctx.close();
  if (consoleErrs.length) console.log('\n  (console errors seen, for reading: ' + JSON.stringify([...new Set(consoleErrs)].slice(0, 8)) + ')');
  ok('no page errors', errs.length === 0, errs.slice(0, 4));
  ok('nothing off localhost was ever answered', offHostAnswered.length === 0, [...new Set(offHostAnswered)]);

  await browser.close();
  serveProc.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('SIGNOUT-PUSH-TOKEN: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
