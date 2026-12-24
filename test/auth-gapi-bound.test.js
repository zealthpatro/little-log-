/* Google's web sign-in helper (apis.google.com) can never hold the app's door shut.
 *
 * On an iPhone (the app, or Safari) and on phone browsers, the Firebase Auth SDK loads
 * apis.google.com/js/api.js and its iframe before it says whether anyone is signed in, and its script
 * loader has no timeout. Measured on gh/main 747bfdfe with the app's user agent and that request held
 * open: auth never resolved and the splash stayed up for the whole 80 s run, nothing to tap.
 * app/firebase-init.js now declines that first load in the app (it signs in natively) and gives it 4 s
 * on a phone browser.
 *
 * The request is held, never answered, so the check is about the bound, not about Google's speed.
 *
 *   node test/auth-gapi-bound.test.js <baseUrl>
 */
'use strict';
const path = require('path');
const puppeteer = require(path.join(__dirname, '..', 'tools', 'node_modules', 'puppeteer-core'));
const dl = require('../tools/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = (process.argv[2] || 'http://localhost:8080').replace(/\/$/, '');
let pass = 0, fail = 0;
const ok = (c, what, got) => { if (c) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + (got !== undefined ? '\n         got: ' + JSON.stringify(got) : '')); } };
// The Capacitor iOS web view sends no "Safari" token; Safari on an iPhone does.
const UA_APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const UA_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
// Enough of window.Capacitor for the app to know it is inside the wrapper; no plugin answers.
const FAKE_APP = () => { window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: {} }; };

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const run = async (name, ua, inApp, limit) => {
    console.log(name);
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    await page.setUserAgent(ua);
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.setRequestInterception(true);
    const asked = [];
    page.on('request', (r) => {
      const h = new URL(r.url()).hostname;
      if (h === 'apis.google.com') { asked.push(Math.round(Date.now())); return; } // held: never answered
      if (/google|gstatic/.test(h)) return r.abort();
      r.continue();
    });
    page.on('pageerror', () => {});
    if (inApp) await page.evaluateOnNewDocument(FAKE_APP);
    const t0 = Date.now();
    await page.goto(BASE + '/app/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    let at = null;
    try {
      await page.waitForFunction(() => {
        const ov = document.getElementById('llAuthOv');
        return !!(ov && !ov.classList.contains('ll-booting') && /Continue with|Sign in|email/i.test(ov.innerText || ''));
      }, { timeout: 20000 });
      at = Date.now() - t0;
    } catch (e) {}
    const sdk = await page.evaluate(() => !!(window.LL && window.LL.auth));
    ok(at !== null && at <= limit, name + ': the door opens within ' + (limit / 1000) + ' s with apis.google.com held', { at, sdk, asked: asked.length });
    if (inApp) ok(asked.length === 0, name + ': and the app never asks apis.google.com at launch', asked.length);
    await ctx.close();
  };
  try {
    await run('in the app (iOS web view)', UA_APP, true, 4000);
    await run('Safari on an iPhone', UA_SAFARI, false, 8000);
  } catch (e) { ok(false, 'the runs finished', String(e && e.stack || e)); }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nAUTH-GAPI-BOUND: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
