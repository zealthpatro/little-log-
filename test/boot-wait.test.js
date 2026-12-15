/* test/helpers/boot-wait.js lets a booted app through and names a boot that never took its seed (Dec 2026).
 *
 * Gates that reload the app with a seed wait on bootWatch(page).ready() instead of a fixed sleep, so this holds
 * the helper to both halves. Green: a seeded reload resolves, with the seed in state. Red, each staged on one
 * reload and each followed by a plain reload that must boot again:
 *   R1 store-firebase.js fails to load, service worker bypassed (request interception at the page)
 *   R2 store-firebase.js fails to load under the service worker, which serves it cache-first: it is dropped from
 *      the worker's caches and the worker's own fetch is failed, so the worker answers the page with nothing
 *   R3 a Firebase SDK file fails to load, so firebase-init.js stops at the connection card
 *   R4 the seed is gone from storage before boot reads it (stored=no, which is the P0 reading)
 *   R5 store-firebase.js lost, yet the splash gone and the seed in state, as a boot that painted from storage
 *      before its own script ran would leave it: only "the e2e boot was reached" tells this from a boot
 *   R6 ready() with no navigation at all (the last document is booted too, and must not count)
 * Each must throw a BootFailure whose message names what broke and what was there.
 *
 *   node test/boot-wait.test.js <base url of this tree's server>
 * Fictional record (pregnancy p1, baby Robin).
 */
'use strict';
const path = require('path');
const puppeteer = require(path.join(__dirname, '..', 'tools', 'node_modules', 'puppeteer-core'));
const { downloadBehavior } = require('../tools/gate_downloads.js');
const { bootWatch } = require('./helpers/boot-wait.js');
const { waitFor } = require('./helpers/wait-for.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = (process.argv[2] || 'http://localhost:8080').replace(/\/+$/, '');
const DAY = 86400000;
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

const now = Date.now();
const SEED = {
  babies: [{ id: 'b1', name: 'Robin', birth: now - 60 * DAY, sex: 'F', routines: [], doctors: [], allergies: [] }],
  activeBabyId: 'b1', events: [], illnesses: [],
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, welcome: 1 } },
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, notes: [],
  pregnancy: { id: 'p1', ownerUid: 'local', stage: 'expecting', dueDate: now + 70 * DAY, lmp: now - 210 * DAY, cycleLen: 28,
    periods: [], careTeam: [], appts: [], symptoms: [], weights: [], bp: [], kicks: [], contractions: [], birthPlan: '', bag: [],
    moments: [], conditions: {}, glucose: [], urine: [], supplements: [], supplementLog: [], nausea: [], glucoseUnit: 'mmol',
    bornBabyId: null, createdAt: now - 210 * DAY },
};

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'], downloadBehavior: downloadBehavior() });
  let code = 0;
  try {
    const page = await browser.newPage();
    const boot = bootWatch(page);
    // R4's stage: on the document after the flag is set, and only that one, the record is gone before boot reads it.
    await page.evaluateOnNewDocument(() => {
      try { if (sessionStorage.getItem('bw-wipe-once')) { sessionStorage.removeItem('bw-wipe-once'); localStorage.removeItem('little-log-v1'); } } catch (e) {}
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
    await boot.ready('the first load');
    await page.evaluate(() => localStorage.setItem('cubby-quick-uid', 'local'));
    const put = () => page.evaluate((x) => localStorage.setItem('little-log-v1', JSON.stringify(x)), SEED);
    const reload = () => page.reload({ waitUntil: 'networkidle2', timeout: 60000 });

    /* ready() must throw a BootFailure whose message matches every pattern in `want`. Printed whole, so a red run
       shows the reading a gate would have printed. */
    const red = async (label, stage, want) => {
      await put();
      let msg = null, other = null;
      try {
        if (stage.arm) await stage.arm();
        await reload();
      } finally { if (stage.disarm) await stage.disarm(); }
      try { await boot.ready(label, { seed: SEED, timeout: 4000 }); } catch (e) { if (e && e.name === 'BootFailure') msg = e.message; else other = String((e && e.message) || e); }
      ok(label + ': ready() throws a BootFailure', !!msg, other || 'it resolved: the helper called this a boot');
      if (msg) console.log('         ' + msg);
      for (const [what, re] of want) ok(label + ': it says ' + what, !!msg && re.test(msg), msg);
      // and a plain reload afterwards boots again: a failure does not stick to the helper or the page
      await put(); await reload();
      let again = null; try { await boot.ready(label + ', then a plain reload', { seed: SEED }); } catch (e) { again = String((e && e.message) || e); }
      ok(label + ': the next plain reload boots again', again === null, again);
    };

    console.log('G. a seeded reload boots, and ready() lets it through');
    await put(); await reload();
    let g = null, gErr = null;
    try { g = await boot.ready('G', { seed: SEED }); } catch (e) { gErr = String((e && e.message) || e); }
    ok('ready() resolves', !!g && !gErr, gErr);
    const st = await page.evaluate(() => ({ preg: state.pregnancy && state.pregnancy.id, babies: state.babies.map((b) => b.id), cover: !!document.getElementById('llAuthOv') }));
    ok('and when it does, the seed is in state and boot\'s cover is down', st.preg === 'p1' && st.babies.join() === 'b1' && !st.cover, st);

    // R1: the page asks the network itself (service worker bypassed), and that request fails.
    let handler = null, hits = 0;
    const pageFail = (re) => ({
      arm: async () => {
        await page.setBypassServiceWorker(true);
        await page.setRequestInterception(true);
        handler = (r) => { if (r.isInterceptResolutionHandled()) return; if (re.test(r.url())) { hits++; return r.abort('failed'); } return r.continue(); };
        page.on('request', handler);
      },
      disarm: async () => { page.off('request', handler); await page.setRequestInterception(false); await page.setBypassServiceWorker(false); },
    });
    console.log('\nR1. store-firebase.js fails to load, service worker bypassed');
    hits = 0;
    await red('R1', pageFail(/\/app\/store-firebase\.js(\?|$)/), [
      ['which file did not load', /failed script loads: [^;]*app\/store-firebase\.js \(net::ERR_FAILED\)/],
      ['the e2e boot is what is missing', /missing: the e2e boot \(window\.LL\.role unset/],
      ['and that LL.auth was there, so firebase-init.js is not blamed', /LL yes, LL\.auth yes, e2e boot not reached/],
      ['the seed was still in storage', /stored=yes \(pregnancy p1, babies b1\)/],
      ['and no service worker was in it', /service worker off/],
    ]);
    ok('R1 really failed the script at the page', hits >= 1, hits);

    // R2: under the service worker. Page-level interception cannot see what the worker serves from its cache.
    console.log('\nR2. store-firebase.js fails to load under the service worker');
    const ctl = await waitFor(() => page.evaluate(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller)), { timeout: 20000 });
    ok('the page is under the service worker', ctl.ok, ctl);
    let sw = null, swHits = 0, dropped = 0;
    await red('R2', {
      arm: async () => {
        const t = await browser.waitForTarget((x) => x.type() === 'service_worker', { timeout: 10000 });
        sw = await t.createCDPSession();
        await sw.send('Fetch.enable', { patterns: [{ urlPattern: '*/app/store-firebase.js*' }] });
        sw.on('Fetch.requestPaused', (e) => { swHits++; sw.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'Failed' }).catch(() => {}); });
        dropped = await page.evaluate(async () => {
          let n = 0;
          for (const k of await caches.keys()) { if (await (await caches.open(k)).delete('/app/store-firebase.js')) n++; }
          return n;
        });
      },
      disarm: async () => { if (sw) { try { await sw.send('Fetch.disable'); await sw.detach(); } catch (e) { /* gone */ } sw = null; } },
    }, [
      ['which file did not load', /failed script loads: [^;]*app\/store-firebase\.js \(/],
      ['the e2e boot is what is missing', /missing: the e2e boot/],
      ['the seed was still in storage', /stored=yes \(pregnancy p1, babies b1\)/],
      ['and the service worker was in it', /service worker on/],
    ]);
    ok('R2 really took the script out of the worker\'s cache and failed the worker\'s fetch', dropped >= 1 && swHits >= 1, { dropped, swHits });

    console.log('\nR3. a Firebase SDK file fails to load');
    hits = 0;
    await red('R3', pageFail(/firebase-firestore-compat\.js(\?|$)/), [
      ['which file did not load', /failed script loads: [^;]*firebase-firestore-compat\.js \(net::ERR_FAILED\)/],
      ['firebase-init.js stopped, at the connection card', /missing: window\.LL \(firebase-init\.js did not finish: a Firebase SDK file did not load, so it put up the connection card\)/],
      ['and that card is what is on screen', /LL no, LL\.auth no, e2e boot not reached, connection card up/],
      ['the seed was still in storage', /stored=yes/],
    ]);

    console.log('\nR4. the seed is gone from storage before boot reads it');
    await red('R4', { arm: () => page.evaluate(() => sessionStorage.setItem('bw-wipe-once', '1')) }, [
      ['boot itself ran', /e2e boot reached/],
      ['nothing was stored', /stored=no \(nothing under little-log-v1\)/],
      ['the seed is what never reached state', /missing: the seed in state \(pregnancy p1 wanted, state\.pregnancy null; babies b1 wanted, state has none\)/],
      ['and no script load is blamed', /failed script loads: none heard/],
    ]);

    console.log('\nR5. store-firebase.js lost, and the screen and state look booted anyway');
    const lost = pageFail(/\/app\/store-firebase\.js(\?|$)/);
    await red('R5', {
      arm: lost.arm,
      disarm: async () => {
        await lost.disarm();
        await page.evaluate(() => {   // what a paint-from-storage before the boot script would leave
          const sp = document.getElementById('cubbySplash'); if (sp) sp.remove();
          Object.assign(state, JSON.parse(localStorage.getItem('little-log-v1')));
        });
      },
    }, [
      ['the e2e boot is what is missing, and nothing else', /missing: the e2e boot \(window\.LL\.role unset[^;]*\)\n/],
      ['which file did not load', /failed script loads: [^;]*app\/store-firebase\.js \(net::ERR_FAILED\)/],
    ]);

    console.log('\nR6. ready() with no navigation');
    let r6 = null;
    try { await boot.ready('R6', { seed: SEED, timeout: 1500 }); } catch (e) { r6 = e; }
    ok('R6: the document the last ready() saw does not count as a new boot', !!r6 && r6.name === 'BootFailure' && /missing: a new document/.test(r6.message), r6 && r6.message);
    if (r6) console.log('         ' + r6.message);
  } catch (e) {
    ok('the run reached its end', false, String((e && e.stack) || e).slice(0, 400));
    code = 2;
  } finally {
    await browser.close();
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'BOOT-WAIT: FAIL' : 'BOOT-WAIT: PASS');
  process.exit(fail ? (code || 1) : 0);
})();
