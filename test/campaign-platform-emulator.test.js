/* Offers never reach the iPhone app (T76, CEO 5 Dec 2026), proved through the REAL deliverCampaign in
 * worker.js against a REAL Firestore (the emulator holds each user's pushLedger). FCM is recorded, never
 * called.
 *
 * Offers are about Pro, and the iPhone app shows no Pro (App Store 3.1.1). The app tags each push token
 * with where it lives (push.tokens.<token>.plat: ios, android or web; pushPlat in app/index.html).
 *   A. An offer goes to the android and web tokens of a family and never to its iPhone token. A user
 *      whose only token is the iPhone's is sent nothing, and no cap is spent (her ledger stays empty).
 *      A token stored before tagging is judged by the device it came from (ua): from an iPhone, nothing.
 *   B. What still goes. Feature news is not about Pro, so it reaches the iPhone token, tagged or not: that
 *      proves the recorder sees a send to an iPhone token and the ledger read sees a write, so A's
 *      absences can be trusted. And an untagged Android or Mac token still hears an offer.
 *
 *   cd test && npx firebase-tools emulators:exec --only firestore --project demo-cubby 'node campaign-platform-emulator.test.js [<worker.js>]'
 *
 * Pass a worker.js (or CAMPAIGN_WORKER) to grade another tree: main before T76, with only its __camp
 * export added, must go red in A.
 */
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x) : '')); } };
const done = () => {
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'CAMPAIGN-PLATFORM-EMU: FAIL' : 'CAMPAIGN-PLATFORM-EMU: PASS');
  process.exit(fail ? 1 : 0);
};

const EMU = process.env.FIRESTORE_EMULATOR_HOST;
if (!EMU) { console.log('  FAIL FIRESTORE_EMULATOR_HOST is not set: this test needs the Firestore emulator'); fail++; done(); }
const WORKER = path.resolve(process.argv[2] || process.env.CAMPAIGN_WORKER || path.join(__dirname, '..', 'worker.js'));
const BASE = 'http://' + EMU + '/v1/projects/demo-cubby/databases/(default)/documents';
const TOKEN = 'owner';   // the emulator's admin credential stands in for the Worker's service account

const realFetch = globalThis.fetch;
let sent = [];
globalThis.fetch = async (input, init) => {
  const url = String(input && input.url ? input.url : input);
  if (url.startsWith('https://fcm.googleapis.com/')) {
    const m = JSON.parse(String((init && init.body) || '{}')).message || {};
    sent.push(m.token);
    return new Response('{"name":"projects/x/messages/1"}', { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.startsWith('http://' + EMU + '/')) return realFetch(input, init);
  throw new Error('unexpected fetch ' + url);
};

const NOW = Date.UTC(2026, 11, 5, 13, 0, 0);   // 13:00 in her time zone (UTC): no quiet hours
const UA = {
  iphoneApp: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  ipadApp: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)',   // the app's web view on an iPad
  ipadMobile: 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  ipod: 'Mozilla/5.0 (iPod touch; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
};
const tok = (plat, ua) => ({ mapValue: { fields: Object.assign({ ua: { stringValue: (ua || UA.android).slice(0, 120) }, at: { integerValue: '1' } }, plat ? { plat: { stringValue: plat } } : {}) } });
const user = (tokens) => ({ push: { mapValue: { fields: {
  enabled: { booleanValue: true }, tz: { stringValue: 'UTC' }, quietStart: { integerValue: '21' }, quietEnd: { integerValue: '7' },
  allow: { mapValue: { fields: { critical: { booleanValue: true }, marketing: { booleanValue: true }, feature: { booleanValue: true } } } },
  chosen: { mapValue: { fields: { feature: { booleanValue: true } } } },
  tokens: { mapValue: { fields: tokens } },
} } } });
const offer = (id) => ({ id, cat: 'marketing', title: 'Cubby', body: 'An offer', url: '', nonPayingOnly: true });
const news = (id) => ({ id, cat: 'feature', title: 'Cubby', body: 'New in Cubby', url: '', nonPayingOnly: false });
const ledger = async (uid) => { const r = await realFetch(BASE + '/pushLedger/' + uid, { headers: { authorization: 'Bearer owner' } }); return r.ok ? (await r.json()).fields : null; };

(async () => {
  console.log('grading ' + WORKER);
  const mod = await import(pathToFileURL(WORKER).href);
  const deliver = mod.__camp && mod.__camp.deliverCampaign;
  ok('worker.js exports __camp.deliverCampaign', typeof deliver === 'function');
  if (typeof deliver !== 'function') done();
  const run = async (camp, uid, tokens) => { sent = []; const why = await deliver(BASE, TOKEN, NOW, camp, uid, user(tokens)); return { why, sent: sent.slice() }; };

  console.log('\nA. an offer never reaches the iPhone app');
  let r = await run(offer('offer-mixed'), 'u-mixed', { 'tok-ios': tok('ios'), 'tok-web': tok('web'), 'tok-android': tok('android') });
  ok('a family on all three: the offer goes to android and web', r.why === 'sent' && r.sent.includes('tok-web') && r.sent.includes('tok-android'), r);
  ok('and never to the iPhone token', !r.sent.includes('tok-ios'), r);
  r = await run(offer('offer-ios'), 'u-ios', { 'tok-ios': tok('ios') });
  ok('a user whose only token is the iPhone\'s is sent nothing, and the run says why ("platform")', r.why === 'platform' && r.sent.length === 0, r);
  ok('and her monthly offer cap is not spent (no ledger written)', (await ledger('u-ios')) === null, await ledger('u-ios'));
  r = await run(offer('offer-old-ios'), 'u-old-ios', { 'tok-old': tok(''), 'tok-ios': tok('ios') });
  ok('an untagged Android token beside an iPhone one: only the untagged one hears the offer', r.why === 'sent' && r.sent.length === 1 && r.sent[0] === 'tok-old', r);
  r = await run(offer('offer-lapsed'), 'u-lapsed', { 'tok-iphone-old': tok('', UA.iphoneApp) });
  ok('an untagged token stored from an iPhone (a parent who has not opened the app since) is sent nothing', r.why === 'platform' && r.sent.length === 0, r);
  r = await run(offer('offer-lapsed-mac'), 'u-lapsed-mac', { 'tok-iphone-old': tok('', UA.iphoneApp), 'tok-mac': tok('', UA.mac) });
  ok('beside an untagged Mac token: only the Mac hears the offer', r.why === 'sent' && r.sent.length === 1 && r.sent[0] === 'tok-mac', r);
  for (const [who, ua] of [['the app on an iPad (its web view reports a Mac)', UA.ipadApp], ['an iPad in mobile mode', UA.ipadMobile], ['an iPod', UA.ipod]]) {
    r = await run(offer('offer-' + who.length), 'u-' + who.length, { 'tok-old': tok('', ua), 'tok-chrome': tok('', UA.macChrome) });
    ok('an untagged token from ' + who + ' is sent nothing; Chrome on a Mac beside it hears the offer', r.why === 'sent' && r.sent.length === 1 && r.sent[0] === 'tok-chrome', r);
  }
  r = await run(offer('offer-iphone-web'), 'u-iphone-web', { 'tok-home-screen': tok('web', UA.iphoneApp) });
  ok('a token tagged web wins over an iPhone device (her home-screen web app still hears offers)', r.why === 'sent' && r.sent.length === 1 && r.sent[0] === 'tok-home-screen', r);

  console.log('\nB. what still goes: feature news reaches the iPhone, and an offer reaches an untagged token');
  r = await run(offer('offer-old'), 'u-old', { 'tok-old': tok('') });
  ok('an untagged Android token (stored before tagging) still hears an offer', r.why === 'sent' && r.sent.length === 1 && r.sent[0] === 'tok-old', r);
  r = await run(news('news-lapsed'), 'u-lapsed-news', { 'tok-iphone-old': tok('', UA.iphoneApp) });
  ok('feature news still reaches an untagged iPhone token', r.why === 'sent' && r.sent.length === 1 && r.sent[0] === 'tok-iphone-old', r);
  r = await run(news('news-ios'), 'u-ios-news', { 'tok-ios': tok('ios') });
  ok('news to a user whose only token is the iPhone\'s is sent to it', r.why === 'sent' && r.sent.length === 1 && r.sent[0] === 'tok-ios', r);
  const led = await ledger('u-ios-news');
  ok('and her ledger records the send (the cap is spent on a real delivery)', !!(led && led.sends && led.sends.mapValue && led.sends.mapValue.fields && led.sends.mapValue.fields['news-ios']), led);
  done();
})().catch((e) => { console.log('  FAIL threw: ' + (e && e.stack || e)); fail++; done(); });
