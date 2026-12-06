/* Signing out ends this device's reminders for her, and only this device's.
 *
 * The REAL app (app/index.html + app/store-firebase.js) against the Firestore + Auth emulators and the real rules.
 * The Worker cron sends a due reminder to every token in users/{uid}.push.tokens and checks only that she is
 * still in the family, which a sign-out does not change. Log out (LL.signOut) took no token away, so after she
 * signed out her baby's medicine reminders, named, kept reaching this phone, onto the lock screen of whoever
 * signs in on it next. Only Off (disablePush) and account deletion dropped tokens.
 *
 *   W  Ann turns reminders on on this device (storePushToken, the real write) and has a second phone whose token
 *      is in her map too. She logs out: this device's key is gone from users/{Ann}, her other phone's key and
 *      push.enabled are still there, and this device's own opt-in and remembered token are reset. Every push
 *      choice she made on this device (feed, news, marketing, quiet hours, feed gaps) goes back to the signed-out
 *      defaults too: state.settings.push survives a sign-out in the tab (applyAppBlob keeps it as per-device).
 *   N  Cleo, on the native wrapper: her token reached the page the way the wrapper hands it over
 *      (window.__cubbyPushToken + onNativePushToken), on an install that never remembered it (stored before this
 *      build). She logs out: that key is gone, her other phone's survives, and the device registration is
 *      dropped (window.cubbyDisableNativePush, a spy here: it is the native SDK's).
 *   B  Bea signs in next in that same tab and the wrapper's silent token refresh arrives (onNativePushToken,
 *      explicit=false): nothing is stored to Bea, who never chose reminders. Companion: Bea taps On (explicit),
 *      and the same matcher finds the token in her doc. The prefs that write sends to users/{Bea}.push carry
 *      none of Ann's choices; companion: Bea's own feed choice, and the same matcher finds it there.
 *   E  Ann signs back in, turns reminders on, and is signed out from elsewhere (auth.signOut, the way another tab
 *      or a revoked session lands): nothing can be written, so her key stays, but the registration is dropped and
 *      the opt-in reset.
 *   O  Dana logs out OFFLINE: the sign-out still reaches the door inside the 3 s bound (plus slack), and the token
 *      delete waits in HER mutation queue: once she is online and signs in again, it lands.
 *   S  Eve logs out while this browser's push lookup is slow (getRegistration held 10 s, past the 3 s bound): the
 *      token this device already knows is queued for deletion before anything waits, so it still leaves her map.
 *   L  Lia logs an entry while her Log out waits on that slow lookup (inside the 350 ms debounce of its end): the
 *      flush runs after the release, the last thing before teardown, so the entry is in her family record.
 *   WB Ann on the web, no native spy and no remembered token (an install older than this build): the lookup finds
 *      this browser's subscription (reg.pushManager.getSubscription and firebase.messaging stubbed, they need a
 *      real push service), her web token's key leaves her map, FCM deleteToken and unsubscribe both run, and her
 *      other phone's key stays.
 *   L2 Mia logs a second entry while the Log out's flush waits for the server to take the first (that write held
 *      in the network until she has): it is in her family record too, not erased by teardown.
 *   X0 Ann logs out with the lookup held past the bound and nobody signs in: the late job still deletes her token
 *      at FCM and unsubscribes this browser. X's companion, so X's "no teardown" cannot pass by never acting late.
 *   X  Ann logs out with that lookup held past the bound and Bea signs in before it returns: the late job does not
 *      deleteToken or unsubscribe the subscription Bea now holds. WB is the companion: same spies, same counts.
 *   P  Ann turns quiet hours off, medicine reminders off and offers on, logs out, signs back in and taps On:
 *      users/{Ann}.push keeps her values, not the signed-out defaults the release put back on this device. Before
 *      her On, a choice synced from this device (not On since the Log out) leaves the account's push.enabled true,
 *      which her other phone set; companion: Off on this device, and the same matcher reads false.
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
  eve: 'lEveSlowLookup-s_8:APA91bEve-Token_hh',
  annWeb: 'mAnnWebOnly-r_9:APA91bWebAnn-Token_ii',
  annBack: 'nAnnBackAgain-q_10:APA91bBackAnn-Token_jj'
};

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
/* Her other phone turned reminders on: push.enabled true, as the server holds it, beside what is there. */
async function adminSetEnabled(uid, on) {
  const r = await fetch(FS_DOCS + 'users/' + uid + '?updateMask.fieldPaths=push.enabled', {
    method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: { push: toValue({ enabled: on }) } })
  });
  return r.ok;
}
/* THE matcher: the token keys the server holds for her, and her push.enabled. */
async function pushOf(uid) {
  const d = (await adminGet('users/' + uid)) || {};
  const p = d.push || {};
  return { tokens: Object.keys(p.tokens || {}), enabled: p.enabled === undefined ? null : p.enabled };
}
/* Her whole push prefs as the server holds them (what pushPrefsShape last wrote). */
async function prefsOf(uid) {
  const d = (await adminGet('users/' + uid)) || {};
  return d.push || {};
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
  const errs = [], offHostAnswered = [], consoleErrs = [];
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
  /* This device, as the page holds it: its own opt-in, the token it remembers, a parked token, and how many
     times the native registration was dropped (the spy below). */
  const deviceOf = (page) => page.evaluate(() => {
    let remembered = null; try { remembered = localStorage.getItem('cubby-push-token'); } catch (e) {}
    const c = (typeof state !== 'undefined' && state.settings && state.settings.push) || null;
    return { enabled: !!(c && c.enabled), remembered, unreg: window.__nativeUnreg || 0 };
  });
  /* Every push pref this device holds that differs from the signed-out default (pushCfg() on an empty
     state.settings.push). Empty means nothing of the last account's choices is left on the device. */
  const prefsLeft = (page) => page.evaluate(() => {
    const c = (typeof state !== 'undefined' && state.settings && state.settings.push) || {};
    const left = [], a = c.allow || {}, q = c.quietAllow || {}, r = c.remind || {}, ch = c.remindChosen || {};
    if (c.quietStart != null && c.quietStart !== 21) left.push('quietStart');
    if (c.quietEnd != null && c.quietEnd !== 7) left.push('quietEnd');
    ['feature', 'marketing', 'feed', 'pump', 'visit'].forEach((k) => { if (a[k]) left.push('allow.' + k); if (q[k]) left.push('quietAllow.' + k); });
    if (a.critical === false) left.push('allow.critical');
    if (q.critical === false) left.push('quietAllow.critical');
    Object.keys(ch).forEach((k) => { if (ch[k]) left.push('remindChosen.' + k); });
    if (c.newsAdopted) left.push('newsAdopted');
    if (r.feedMode && r.feedMode !== 'after') left.push('remind.feedMode');
    if (r.feedGap != null && r.feedGap !== 180) left.push('remind.feedGap');
    if (r.pumpGap != null && r.pumpGap !== 180) left.push('remind.pumpGap');
    if (Array.isArray(r.feedTimes) && r.feedTimes.length) left.push('remind.feedTimes');
    return left;
  });
  /* The wrapper's native SDK is not in Chrome: stand in for its two ends, as native-bridge.js defines them. */
  const installNativeSpy = (page) => page.evaluate(() => {
    window.__nativeUnreg = window.__nativeUnreg || 0;
    window.cubbyDisableNativePush = function () { window.__nativeUnreg++; window.__cubbyPushToken = null; return Promise.resolve(true); };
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
  P.on('console', (m) => { if (m.type() === 'error') consoleErrs.push(m.text().slice(0, 300)); });
  P.on('response', (rs) => { try { const h = new URL(rs.url()).hostname; if (h && h !== 'localhost' && h !== '127.0.0.1') offHostAnswered.push(h); } catch (e) {} });
  await P.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await P.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
  await ready(P);
  await installNativeSpy(P);

  const annUid = await makeAccount('ann@signoutpush.test');
  const cleoUid = await makeAccount('cleo@signoutpush.test');
  const beaUid = await makeAccount('bea@signoutpush.test');
  const danaUid = await makeAccount('dana@signoutpush.test');
  const eveUid = await makeAccount('eve@signoutpush.test');
  const liaUid = await makeAccount('lia@signoutpush.test');
  const miaUid = await makeAccount('mia@signoutpush.test');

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
  // Ann's choices on this device, as setRemind / setPushAllow / setQuietAllow / the feed sheet record them.
  await P.evaluate(() => {
    const c = pushCfg();
    c.allow.feed = true; c.quietAllow.feed = true; c.remindChosen.feed = true;
    c.allow.feature = true; c.remindChosen.feature = true; c.newsAdopted = true;
    c.allow.marketing = true; c.quietAllow.critical = false;
    c.quietStart = 23; c.quietEnd = 6;
    c.remind.feedMode = 'times'; c.remind.feedTimes = ['02:00', '06:00']; c.remind.feedGap = 120; c.remindChosen.remind = true;
    persist();
  });
  const annPrefs = await prefsLeft(P);
  ok('(before: the matcher finds Ann\'s choices on this device)', ['allow.feed', 'allow.feature', 'allow.marketing', 'quietStart', 'remindChosen.feed', 'newsAdopted', 'remind.feedGap'].every((k) => annPrefs.includes(k)), annPrefs);
  const unregW0 = (await deviceOf(P)).unreg;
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
  const leftW = await prefsLeft(P);
  ok('W every push choice Ann made on this device is back to the signed-out default', leftW.length === 0, leftW);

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
  const beaPrefs = await prefsOf(beaUid);
  const annInBea = [];
  const ba = beaPrefs.allow || {}, bq = beaPrefs.quietAllow || {};
  ['feed', 'feature', 'marketing'].forEach((k) => { if (ba[k]) annInBea.push('allow.' + k); });
  if (bq.feed) annInBea.push('quietAllow.feed');
  if (bq.critical === false) annInBea.push('quietAllow.critical');
  if (beaPrefs.chosen) annInBea.push('chosen');
  if (beaPrefs.remind) annInBea.push('remind');
  if (beaPrefs.quietStart !== 21 || beaPrefs.quietEnd !== 7) annInBea.push('quiet hours ' + beaPrefs.quietStart + '-' + beaPrefs.quietEnd);
  ok('B the prefs written to users/{Bea}.push carry none of Ann\'s choices', annInBea.length === 0, { annInBea, beaPrefs });
  await P.evaluate(() => { const c = pushCfg(); c.remindChosen.feed = true; c.allow.feed = true; persist(); return pushSyncPrefs(); });
  const beaFeed = await until(async () => { const p = await prefsOf(beaUid); return p.allow && p.allow.feed === true ? p : null; }, 8000);
  ok('B companion: Bea\'s own feed choice, and the same matcher finds it in her doc', !!beaFeed, await prefsOf(beaUid));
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
  console.log('\n  O  Dana logs out offline');
  await signIn(P, 'dana@signoutpush.test');
  ok('Dana boots into her own family', await booted(P, danaUid));
  await P.evaluate((t) => storePushToken(t, true), TOK.dana);
  ok('(her token is stored)', (await pushOf(danaUid)).tokens.includes(TOK.dana), await pushOf(danaUid));
  await P.setOfflineMode(true);
  await sleep(300);
  const outO = await logOut(P);
  console.log('    (offline Log out took ' + outO.ms + ' ms, finished: ' + outO.done + ')');
  ok('O Log out offline finishes, bounded (under 6 s)', outO.done && outO.ms < 6000, outO);
  ok('O and reaches the door', await atDoor(P, 8000));
  ok('O this device\'s opt-in is reset offline too', (await deviceOf(P)).enabled === false, await deviceOf(P));
  ok('(offline, the server still holds her key)', (await pushOf(danaUid)).tokens.includes(TOK.dana), await pushOf(danaUid));
  await P.setOfflineMode(false);
  await sleep(1000);
  await signIn(P, 'dana@signoutpush.test');
  ok('Dana signs back in', await booted(P, danaUid));
  const danaLater = await until(async () => { const p = await pushOf(danaUid); return p.tokens.includes(TOK.dana) ? null : p; }, 15000);
  ok('O the delete waited in HER queue and lands once she is back', !!danaLater, await pushOf(danaUid));
  await logOut(P);
  ok('(Dana logs out)', await atDoor(P));

  /* ---------------- S ---------------- */
  console.log('\n  S  Eve logs out while this browser\'s push lookup is slow');
  await signIn(P, 'eve@signoutpush.test');
  ok('Eve boots into her own family', await booted(P, eveUid));
  await P.evaluate((t) => storePushToken(t, true), TOK.eve);
  ok('(before: the matcher finds Eve\'s key)', (await pushOf(eveUid)).tokens.includes(TOK.eve), await pushOf(eveUid));
  // The lookup a Log out waits on, held past the 3 s bound (a slow worker start, a busy phone).
  await P.evaluate(() => {
    const sw = navigator.serviceWorker; window.__realGetReg = sw.getRegistration;
    sw.getRegistration = function () { return new Promise((r) => setTimeout(() => r(undefined), 10000)); };
  });
  const outS = await logOut(P);
  ok('S Log out still finishes inside the bound (under 6 s)', outS.done && outS.ms < 6000, outS);
  ok('S and reaches the door', await atDoor(P));
  const eveAfter = await until(async () => { const p = await pushOf(eveUid); return p.tokens.includes(TOK.eve) ? null : p; }, 5000);
  ok('S the token this device knew still left users/{Eve}: its delete was queued before the slow lookup', !!eveAfter, await pushOf(eveUid));
  await P.evaluate(() => { const sw = navigator.serviceWorker; delete sw.getRegistration; if (sw.getRegistration !== window.__realGetReg) sw.getRegistration = window.__realGetReg; });

  /* ---------------- L ---------------- */
  console.log('\n  L  Lia logs an entry while her Log out waits on the slow lookup');
  await signIn(P, 'lia@signoutpush.test');
  ok('Lia boots into her own family', await booted(P, liaUid));
  const liaHid = await hidOf(liaUid);
  await P.evaluate(() => {
    const sw = navigator.serviceWorker; window.__realGetReg = sw.getRegistration;
    sw.getRegistration = function () { return new Promise((r) => setTimeout(() => r(undefined), 10000)); };
  });
  // Logged 2.75 s in: its 350 ms debounce is still waiting when the 3 s bound ends.
  const outL = await P.evaluate(() => {
    const id = 'lia' + Date.now().toString(36), t0 = Date.now();
    setTimeout(() => { state.events.push({ id, type: 'diaper', kind: 'wet', time: Date.now(), notes: 'Logged while signing out' }); persist(); }, 2750);
    return Promise.race([window.LL.signOut().then(() => ({ id, ms: Date.now() - t0, done: true })),
      new Promise((r) => setTimeout(() => r({ id, ms: Date.now() - t0, done: false }), 20000))]);
  });
  ok('L Log out finishes and reaches the door', outL.done && await atDoor(P), outL);
  const liaEntry = await until(() => adminGet('households/' + liaHid + '/events/' + outL.id), 8000);
  ok('L the entry logged while the release waited is in her family record', !!(liaEntry && liaEntry.notes === 'Logged while signing out'), { liaHid, id: outL.id, liaEntry });
  await P.evaluate(() => { const sw = navigator.serviceWorker; delete sw.getRegistration; if (sw.getRegistration !== window.__realGetReg) sw.getRegistration = window.__realGetReg; });

  /* ---------------- L2 ---------------- */
  console.log('\n  L2 Mia logs a second entry while the Log out\'s flush waits for the server');
  await signIn(P, 'mia@signoutpush.test');
  ok('Mia boots into her own family', await booted(P, miaUid));
  const miaHid = await hidOf(miaUid);
  await P.evaluate(() => {
    const sw = navigator.serviceWorker; window.__realGetReg = sw.getRegistration;
    sw.getRegistration = function () { return new Promise((r) => setTimeout(() => r(undefined), 10000)); };
  });
  const L2 = { first: 'miaa' + Date.now().toString(36), second: 'miab' + Date.now().toString(36), held: false, released: false };
  // The flush's write of the first entry is held in the network; while it is held she logs the second, then it goes.
  await P.setRequestInterception(true);
  const holdFirst = async (req) => {
    if (!L2.held && req.method() === 'POST' && String(req.postData() || '').includes(L2.first)) {
      L2.held = true;
      await sleep(1000);
      await P.evaluate((id) => { state.events.push({ id, type: 'feed', kind: 'bottle', time: Date.now(), notes: 'Logged while the flush waited' }); persist(); }, L2.second).catch(() => {});
      await sleep(30); // its 350 ms debounce is still waiting when the first write is taken
      L2.released = true;
    }
    try { await req.continue(); } catch (e) {}
  };
  P.on('request', holdFirst);
  const outL2 = await P.evaluate((id) => {
    const t0 = Date.now();
    setTimeout(() => { state.events.push({ id, type: 'diaper', kind: 'wet', time: Date.now(), notes: 'Logged while signing out' }); persist(); }, 2750);
    return Promise.race([window.LL.signOut().then(() => ({ ms: Date.now() - t0, done: true })),
      new Promise((r) => setTimeout(() => r({ ms: Date.now() - t0, done: false }), 20000))]);
  }, L2.first);
  P.off('request', holdFirst);
  await P.setRequestInterception(false);
  ok('L2 Log out finishes and reaches the door', outL2.done && await atDoor(P), outL2);
  ok('(the flush\'s write of the first entry was held, and the second was logged while it was)', L2.held && L2.released, L2);
  const miaFirst = await until(() => adminGet('households/' + miaHid + '/events/' + L2.first), 8000);
  ok('(the first entry is in her family record)', !!(miaFirst && miaFirst.notes === 'Logged while signing out'), { miaHid, miaFirst });
  const miaSecond = await until(() => adminGet('households/' + miaHid + '/events/' + L2.second), 8000);
  ok('L2 the entry logged while the flush waited is in her family record too', !!(miaSecond && miaSecond.notes === 'Logged while the flush waited'), { miaHid, id: L2.second, miaSecond });
  await P.evaluate(() => { const sw = navigator.serviceWorker; delete sw.getRegistration; if (sw.getRegistration !== window.__realGetReg) sw.getRegistration = window.__realGetReg; });

  /* ---------------- WB ---------------- */
  console.log('\n  WB Ann on the web: a subscription this browser holds, a token it never remembered');
  await signIn(P, 'ann@signoutpush.test');
  ok('Ann boots again', await booted(P, annUid));
  ok('(her web token is in her map, as an older build stored it)', await adminAddToken(annUid, TOK.annWeb));
  // No native spy, no native token, no remembered token: only the web lookup can find this key.
  await P.evaluate((tok) => {
    try { localStorage.removeItem('cubby-push-token'); } catch (e) {}
    window.__cubbyPushToken = null; delete window.cubbyDisableNativePush;
    window.__web = { getToken: 0, deleteToken: 0, unsub: 0 }; window.__webSubLive = true; window.__webHoldMs = 0;
    const sub = { unsubscribe() { window.__web.unsub++; window.__webSubLive = false; return Promise.resolve(true); } };
    const reg = { pushManager: { getSubscription() { return Promise.resolve(window.__webSubLive ? sub : null); } } };
    const sw = navigator.serviceWorker; window.__realGetReg = sw.getRegistration;
    sw.getRegistration = function () { return new Promise((r) => setTimeout(() => r(reg), window.__webHoldMs)); };
    window.__realMessaging = firebase.messaging;
    const m = function () {
      return { getToken() { window.__web.getToken++; return Promise.resolve(tok); }, deleteToken() { window.__web.deleteToken++; return Promise.resolve(true); } };
    };
    m.isSupported = function () { return true; };
    firebase.messaging = m;
  }, TOK.annWeb);
  const wbBefore = await pushOf(annUid);
  const wbDev = await P.evaluate(() => ({ native: typeof window.cubbyDisableNativePush, remembered: localStorage.getItem('cubby-push-token') }));
  ok('(before: the matcher finds her web key and her other phone\'s; no native spy, nothing remembered)',
    wbBefore.tokens.includes(TOK.annWeb) && wbBefore.tokens.includes(TOK.annOther) && wbDev.native === 'undefined' && wbDev.remembered === null, { wbBefore, wbDev });
  const outWB = await logOut(P);
  ok('WB Log out finishes and reaches the door', outWB.done && await atDoor(P), outWB);
  const wbAfter = await until(async () => { const p = await pushOf(annUid); return p.tokens.includes(TOK.annWeb) ? null : p; }, 8000) || await pushOf(annUid);
  ok('WB her web token\'s key, found by the lookup, is gone from users/{Ann}', !wbAfter.tokens.includes(TOK.annWeb), wbAfter);
  ok('WB her other phone\'s key is still there', wbAfter.tokens.includes(TOK.annOther), wbAfter);
  const wbSpy = await P.evaluate(() => window.__web);
  ok('WB FCM deleteToken ran', wbSpy.deleteToken === 1, wbSpy);
  ok('WB and the push subscription was unsubscribed', wbSpy.unsub === 1, wbSpy);

  /* ---------------- X0 ---------------- */
  console.log('\n  X0 Ann\'s web lookup returns after her Log out, and nobody has signed in');
  await signIn(P, 'ann@signoutpush.test');
  ok('Ann boots again', await booted(P, annUid));
  await P.evaluate(() => { window.__web = { getToken: 0, deleteToken: 0, unsub: 0 }; window.__webSubLive = true; window.__webHoldMs = 6000; });
  const outX0 = await logOut(P);
  ok('(Ann\'s Log out finishes inside the bound)', outX0.done && await atDoor(P), outX0);
  await sleep(5000); // the held lookup has returned and its job has run by now
  const x0Spy = await P.evaluate(() => ({ spy: window.__web, live: window.__webSubLive, who: (window.LL.auth.currentUser && window.LL.auth.currentUser.uid) || null }));
  ok('(nobody signed in while it was held)', x0Spy.who === null, x0Spy);
  ok('X0 the late job still deleted her token at FCM and unsubscribed this browser', x0Spy.spy.deleteToken === 1 && x0Spy.spy.unsub === 1 && x0Spy.live === false, x0Spy);

  /* ---------------- X ---------------- */
  console.log('\n  X  Ann\'s web lookup returns only after Bea has signed in');
  await signIn(P, 'ann@signoutpush.test');
  ok('Ann boots again', await booted(P, annUid));
  await P.evaluate(() => { window.__web = { getToken: 0, deleteToken: 0, unsub: 0 }; window.__webSubLive = true; window.__webHoldMs = 6000; });
  const outX = await logOut(P);
  ok('(Ann\'s Log out finishes inside the bound)', outX.done && await atDoor(P), outX);
  await signIn(P, 'bea@signoutpush.test');
  const xWho = await P.evaluate(() => window.LL.auth.currentUser && window.LL.auth.currentUser.uid);
  ok('(Bea is signed in before Ann\'s lookup returns)', xWho === beaUid, { xWho, beaUid });
  await sleep(5000); // the held lookup has returned and its job has run by now
  const xSpy = await P.evaluate(() => ({ spy: window.__web, live: window.__webSubLive }));
  ok('X the late job left the subscription Bea now holds alone: no deleteToken, no unsubscribe', xSpy.spy.deleteToken === 0 && xSpy.spy.unsub === 0 && xSpy.live === true, xSpy);
  await P.evaluate(() => {
    const sw = navigator.serviceWorker; delete sw.getRegistration; if (sw.getRegistration !== window.__realGetReg) sw.getRegistration = window.__realGetReg;
    firebase.messaging = window.__realMessaging;
  });
  await installNativeSpy(P);
  ok('(Bea boots into her own family)', await booted(P, beaUid));
  await logOut(P);
  ok('(Bea logs out)', await atDoor(P));

  /* ---------------- P ---------------- */
  console.log('\n  P  Ann\'s own choices survive Log out and her next On');
  await signIn(P, 'ann@signoutpush.test');
  ok('Ann boots again', await booted(P, annUid));
  const ANN_CHOICE = { quietStart: 0, quietEnd: 0, critical: false, quietCritical: false, marketing: true };
  const choiceOf = (p) => ({ quietStart: p.quietStart, quietEnd: p.quietEnd, critical: (p.allow || {}).critical,
    quietCritical: (p.quietAllow || {}).critical, marketing: (p.allow || {}).marketing });
  const sameChoice = (p) => JSON.stringify(choiceOf(p)) === JSON.stringify(ANN_CHOICE);
  // Quiet hours off, medicine reminders off (and let through at night off), offers on: what her taps write.
  await P.evaluate(() => { const c = pushCfg(); c.quietStart = 0; c.quietEnd = 0; c.allow.critical = false; c.quietAllow.critical = false; c.allow.marketing = true; persist(); return pushSyncPrefs(); });
  const pBefore = await until(async () => { const p = await prefsOf(annUid); return sameChoice(p) ? p : null; }, 8000);
  ok('(before: the matcher finds her choices in users/{Ann}.push)', !!pBefore, choiceOf(await prefsOf(annUid)));
  await logOut(P);
  ok('(Ann logs out)', await atDoor(P));
  await signIn(P, 'ann@signoutpush.test');
  ok('Ann signs back in', await booted(P, annUid));
  ok('(her other phone is On: users/{Ann}.push.enabled true)', await adminSetEnabled(annUid, true) && (await pushOf(annUid)).enabled === true, await pushOf(annUid));
  ok('(this device is not On since her Log out)', (await deviceOf(P)).enabled === false, await deviceOf(P));
  // What every Reminders tap other than On sends (setPushAllow, setQuietAllow, remindSave).
  const pSync = await P.evaluate(() => pushSyncPrefs());
  ok('(the tap\'s prefs reached her doc)', pSync === true, pSync);
  const pEnabled = await pushOf(annUid);
  ok('P a choice synced from this device leaves her account\'s push.enabled true, for her other phone', pEnabled.enabled === true, pEnabled);
  await P.evaluate((t) => storePushToken(t, true), TOK.annBack);
  const pAfter = await until(async () => { const p = await prefsOf(annUid); return p.tokens && p.tokens[TOK.annBack] ? p : null; }, 8000) || await prefsOf(annUid);
  ok('(her On stored the token)', !!(pAfter.tokens && pAfter.tokens[TOK.annBack]), Object.keys(pAfter.tokens || {}));
  ok('P her On kept her choices in users/{Ann}.push: quiet hours off, medicine off, offers on', sameChoice(pAfter), { want: ANN_CHOICE, got: choiceOf(pAfter) });
  await P.evaluate(() => disablePush());
  const pOff = await until(async () => { const p = await pushOf(annUid); return p.enabled === false ? p : null; }, 8000) || await pushOf(annUid);
  ok('P companion: Off on this device, and the same matcher reads push.enabled false', pOff.enabled === false, pOff);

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
