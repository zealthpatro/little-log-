/* The native wrapper's push half: what app/index.html's sign-out release asks of it.
 *
 * WHY. Log out owes this device's FCM registration a drop until Msg.deleteToken() lands, and while it is
 * owed Reminders On waits on it (cubbyReleaseDevicePush, app/index.html; test/signout-push-token-emulator.test.js
 * drives that half in Chrome with a spy for this one). Two things only the wrapper can answer:
 *   P  whether this install may receive at all (Msg.checkPermissions().receive === 'granted'). An install that was
 *      never granted made no token, so its drop is tried once and never owed: a deleteToken that can never land
 *      must not hold Reminders On back on that phone for good.
 *   R  the app coming back to the front. A resume from the background is not a page load, and the WebView's
 *      'online' is not proven to fire for a network change made while it was suspended (Android WebView only
 *      sends it when told to track network state, and Capacitor's Bridge never does), so an owed drop is
 *      tried again on Capacitor's appStateChange (isActive), the event the wrapper already listens to.
 *   D  the drop itself settles only when FCM has taken it: a deleteToken that rejects or throws must reject,
 *      never read as done.
 *
 * This runs the real app/native-bridge.js in a vm with a stubbed Capacitor (the pattern of
 * test/native-deeplink.test.js) and reads back what it did.
 *
 *   node test/native-push-bridge.test.js              judge app/native-bridge.js
 *   node test/native-push-bridge.test.js --self-test  first prove each check can go red on a mutated bridge
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REAL = fs.readFileSync(path.join(__dirname, '..', 'app', 'native-bridge.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function store() { const m = new Map(); return { setItem: (k, v) => m.set(k, String(v)), getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => m.delete(k) }; }

/* One page load of the wrapper. perm: what checkPermissions answers ('granted', 'prompt', 'denied', or 'throws');
   del: what deleteToken does ('ok', 'rejects', 'throws'). */
async function load(SRC, opts) {
  const listeners = {}, out = { retried: 0, deleted: 0 };
  const Msg = {
    checkPermissions: () => (opts.perm === 'throws' ? Promise.reject(new Error('not implemented')) : Promise.resolve({ receive: opts.perm })),
    requestPermissions: () => Promise.resolve({ receive: opts.perm }),
    getToken: () => Promise.resolve({ token: 'tok-from-fcm' }),
    deleteToken: () => {
      out.deleted++;
      if (opts.del === 'throws') throw new Error('MISSING_INSTANCEID_SERVICE');
      return opts.del === 'rejects' ? Promise.reject(new Error('SERVICE_NOT_AVAILABLE')) : Promise.resolve();
    },
    addListener: () => ({ remove() {} }),
  };
  const win = {
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
      Plugins: {
        FirebaseMessaging: Msg,
        App: {
          addListener: (name, cb) => { listeners[name] = cb; return { remove() {} }; },
          getLaunchUrl: () => Promise.resolve({}),
        },
      },
    },
    cubbyRetryPushReleaseIfOwed: () => { out.retried++; return Promise.resolve(true); },
    LL: { auth: { currentUser: null } },
  };
  const ctx = {
    window: win,
    document: { readyState: 'complete', documentElement: { setAttribute() {}, getAttribute: () => 'day' }, addEventListener() {}, getElementById: () => null },
    sessionStorage: store(), localStorage: store(),
    location: { href: 'https://little-cubby.com/app/', origin: 'https://little-cubby.com', pathname: '/app/', search: '', hash: '', replace() {} },
    navigator: { userAgent: 'iPhone' },
    URL, URLSearchParams, setTimeout, clearTimeout, console, Promise, Math, Date,
  };
  win.document = ctx.document;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx, { filename: 'native-bridge.js' });
  await sleep(20);
  out.win = win;
  out.appState = async (isActive) => { if (listeners.appStateChange) listeners.appStateChange({ isActive }); await sleep(5); };
  return out;
}

const settle = (p) => Promise.resolve().then(() => p).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e && e.message || e) }));

async function suite(SRC) {
  const R = {};
  const ok = (id, n, c, x) => { R[id] = { n, c: !!c, x }; };

  // P: the permission answer, as a boolean, and never a guess when the plugin cannot say.
  const answers = {};
  for (const perm of ['granted', 'prompt', 'denied', 'throws']) {
    const pg = await load(SRC, { perm, del: 'ok' });
    const f = pg.win.cubbyNativePushGranted;
    answers[perm] = typeof f === 'function' ? await settle(f()) : { missing: true };
  }
  ok('P1', 'the wrapper answers whether this install may receive: true when granted', answers.granted.ok && answers.granted.v === true, answers);
  ok('P2', 'false when the OS permission was never granted (prompt) or refused (denied)',
    answers.prompt.ok && answers.prompt.v === false && answers.denied.ok && answers.denied.v === false, answers);
  ok('P3', 'and rejects when the plugin cannot say, so the page owes the drop rather than guess', answers.throws.ok === false, answers);

  // R: coming to the front tries an owed drop; going to the back does not.
  const pr = await load(SRC, { perm: 'granted', del: 'ok' });
  await pr.appState(false);
  const back = pr.retried;
  await pr.appState(true);
  ok('R1', 'the app coming to the front (appStateChange isActive) tries an owed drop again', pr.retried === back + 1, { back, after: pr.retried });
  ok('R2', 'companion: going to the background tries nothing', back === 0, { back });

  // D: the drop settles only when FCM took it.
  const dOk = await load(SRC, { perm: 'granted', del: 'ok' });
  const dRej = await load(SRC, { perm: 'granted', del: 'rejects' });
  const dThr = await load(SRC, { perm: 'granted', del: 'throws' });
  const sOk = await settle(dOk.win.cubbyDisableNativePush()), sRej = await settle(dRej.win.cubbyDisableNativePush()), sThr = await settle(dThr.win.cubbyDisableNativePush());
  ok('D1', 'a deleteToken FCM takes resolves', sOk.ok && dOk.deleted === 1, sOk);
  ok('D2', 'a deleteToken that rejects (no network) rejects, never read as done', !sRej.ok && dRej.deleted === 1, sRej);
  ok('D3', 'a deleteToken that throws rejects too', !sThr.ok && dThr.deleted === 1, sThr);
  return R;
}

function report(R) {
  let fail = 0;
  for (const id of Object.keys(R)) {
    const r = R[id];
    console.log('  ' + (r.c ? 'ok  ' : 'FAIL') + ' ' + id + ' ' + r.n + (r.c ? '' : '  ' + JSON.stringify(r.x).slice(0, 400)));
    if (!r.c) fail++;
  }
  return fail;
}

/* Each mutant breaks one half; the checks it names must go red on it. */
const MUTANTS = [
  { name: 'no permission answer', from: /window\.cubbyNativePushGranted = function \(\) \{[\s\S]*?\n {8}\};\n/, to: '', red: ['P1', 'P2'] },
  { name: 'permission answer swallows a plugin error as granted', from: "function (p) { return !!(p && p.receive === 'granted'); }", to: "function (p) { return !!(p && p.receive === 'granted'); }, function () { return true; }", red: ['P3'] },
  { name: 'no retry on coming to the front', from: 'if (s && s.isActive && window.cubbyRetryPushReleaseIfOwed)', to: 'if (false)', red: ['R1'] },
  { name: 'retry on every state change', from: 'if (s && s.isActive && window.cubbyRetryPushReleaseIfOwed)', to: 'if (window.cubbyRetryPushReleaseIfOwed)', red: ['R2'] },
  { name: 'a throw reads as done', from: 'catch (e) { return Promise.reject(e); }', to: 'catch (e) { return null; }', red: ['D3'] },
];

(async () => {
  let fail = 0;
  if (process.argv.includes('--self-test')) {
    console.log('\nself-test: each mutant of app/native-bridge.js must turn its named checks red\n');
    for (const m of MUTANTS) {
      const hit = typeof m.from === 'string' ? REAL.includes(m.from) : m.from.test(REAL);
      if (!hit) { console.log('  FAIL mutant "' + m.name + '": its anchor is not in the bridge any more'); fail++; continue; }
      const R = await suite(REAL.replace(m.from, m.to));
      const missed = m.red.filter((id) => !R[id] || R[id].c);
      if (missed.length) { console.log('  FAIL mutant "' + m.name + '" left ' + missed.join(', ') + ' green'); fail++; }
      else console.log('  ok   mutant "' + m.name + '" turns ' + m.red.join(', ') + ' red');
    }
  }
  console.log('\nthe native wrapper\'s push half (app/native-bridge.js)\n');
  fail += report(await suite(REAL));
  console.log('\nNATIVE-PUSH-BRIDGE: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
