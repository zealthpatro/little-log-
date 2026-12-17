/* test/helpers/boot-wait.js lets a booted app through and names a boot that never took its seed (Dec 2026).
 *
 * Gates that reload the app with a seed wait on bootWatch(page).ready() instead of a fixed sleep, so this holds
 * the helper to both halves. Green: a seeded reload resolves, with the seed in state. Red, each staged on one
 * reload and each followed by a plain reload that must boot again (H first holds the harness itself to that):
 *   H  a stage whose arm throws: it is that case's FAIL, the next plain reload still runs, and the run carries on
 *   R1 store-firebase.js fails to load, service worker bypassed (request interception at the page)
 *   R2 store-firebase.js fails to load under the service worker, which serves it cache-first: it is dropped from
 *      the worker's caches and the worker's own fetch is failed, so the worker answers the page with nothing
 *   R3 a Firebase SDK file fails to load, so firebase-init.js stops at the connection card
 *   R4 the seed is gone from storage before boot reads it (stored=no, which is the P0 reading)
 *   R4p her pregnancy alone is gone, her baby kept; R4b her baby alone is gone, her pregnancy kept (stored=other
 *      both): each half of "the seed in state" is held on its own, since both gates that wait on it seed no
 *      babies, so for them the pregnancy half is the whole condition
 *   R5 store-firebase.js lost, yet the splash gone and the seed in state, as a boot that painted from storage
 *      before its own script ran would leave it: only "the e2e boot was reached" tells this from a boot
 *   R6 ready() with no navigation at all (the last document is booted too, and must not count); and with
 *      { seed: false } its message judges no record (stored=unchecked)
 * Each must throw a BootFailure whose message names what broke and what was there. Then green again:
 *   O  ?e2e=onboard with her record in storage: that boot empties babies and pregnancy on purpose, so ready()
 *      resolves there without checking a seed, with none passed and with one passed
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
    // R4p and R4b: the same, for one half of it (bw-drop-once names the field: pregnancy goes null, babies empty).
    await page.evaluateOnNewDocument(() => {
      try { if (sessionStorage.getItem('bw-wipe-once')) { sessionStorage.removeItem('bw-wipe-once'); localStorage.removeItem('little-log-v1'); } } catch (e) {}
      try { const d = sessionStorage.getItem('bw-drop-once'); if (d) { sessionStorage.removeItem('bw-drop-once'); const r = JSON.parse(localStorage.getItem('little-log-v1')); r[d] = d === 'babies' ? [] : null; localStorage.setItem('little-log-v1', JSON.stringify(r)); } } catch (e) {}
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
    await boot.ready('the first load');
    await page.evaluate(() => localStorage.setItem('cubby-quick-uid', 'local'));
    const put = () => page.evaluate((x) => localStorage.setItem('little-log-v1', JSON.stringify(x)), SEED);
    const reload = () => page.reload({ waitUntil: 'networkidle2', timeout: 60000 });

    /* ready() must throw a BootFailure whose message matches every pattern in `want`. Printed whole, so a red run
       shows the reading a gate would have printed. A stage that cannot be set up (its arm or disarm throws, say R2
       finding no service worker target, or the reload times out) is that case's FAIL, nothing is graded on a reload
       that never happened, and the plain reload still runs, so the cases after it still run. `rec` is where the
       verdicts go (H collects them to grade the harness itself). */
    const red = async (label, stage, want, rec) => {
      const check = rec || ok;
      let setup = null;
      try {
        await put();
        if (stage.arm) await stage.arm();
        await reload();
      } catch (e) { setup = e; } finally {
        if (stage.disarm) { try { await stage.disarm(); } catch (e) { setup = setup || e; } }
      }
      if (setup) {
        check(label + ': its stage was set up', false, String((setup && setup.message) || setup).split('\n')[0].slice(0, 200));
      } else {
        let msg = null, other = null;
        try { await boot.ready(label, { seed: SEED, timeout: 4000 }); } catch (e) { if (e && e.name === 'BootFailure') msg = e.message; else other = String((e && e.message) || e); }
        check(label + ': ready() throws a BootFailure', !!msg, other || 'it resolved: the helper called this a boot');
        if (msg) console.log('         ' + msg);
        for (const [what, re] of want) check(label + ': it says ' + what, !!msg && re.test(msg), msg);
      }
      // and a plain reload afterwards boots again: a failure does not stick to the helper or the page
      let again = null;
      try { await put(); await reload(); await boot.ready(label + ', then a plain reload', { seed: SEED }); } catch (e) { again = String((e && e.message) || e); }
      check(label + ': the next plain reload boots again', again === null, again);
    };

    console.log('G. a seeded reload boots, and ready() lets it through');
    await put(); await reload();
    let g = null, gErr = null;
    try { g = await boot.ready('G', { seed: SEED }); } catch (e) { gErr = String((e && e.message) || e); }
    ok('ready() resolves', !!g && !gErr, gErr);
    const st = await page.evaluate(() => ({ preg: state.pregnancy && state.pregnancy.id, babies: state.babies.map((b) => b.id), cover: !!document.getElementById('llAuthOv') }));
    ok('and when it does, the seed is in state and boot\'s cover is down', st.preg === 'p1' && st.babies.join() === 'b1' && !st.cover, st);

    console.log('\nH. a stage that cannot be set up is its own case\'s FAIL, and the run carries on');
    const hGot = [];
    let hEscaped = null;
    try {
      await red('H', { arm: async () => { throw new Error('staged: this arm cannot be set up'); } }, [['anything at all', /./]],
        (n, c, x) => hGot.push({ n: n, c: !!c, x: x }));
    } catch (e) { hEscaped = String((e && e.message) || e); }
    ok('H: red() returns instead of throwing', hEscaped === null, hEscaped);
    ok('H: the case is a FAIL that carries the arm\'s own error',
      hGot.some((r) => !r.c && r.n === 'H: its stage was set up' && /staged: this arm cannot be set up/.test(String(r.x))), hGot);
    ok('H: and nothing is graded on the reload that never happened', hGot.filter((r) => !r.c).length === 1
      && !hGot.some((r) => /ready\(\) throws|it says/.test(r.n)), hGot);
    ok('H: the next plain reload still runs and boots', hGot.some((r) => r.c && r.n === 'H: the next plain reload boots again'), hGot);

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
      ['firebase-init.js stopped, at the connection card', /missing: the e2e boot \(window\.LL\.role unset: firebase-init\.js did not finish, there is no window\.LL: a Firebase SDK file did not load, so it put up the connection card\)/],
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

    console.log('\nR4p. her pregnancy is gone from storage before boot reads it, her baby is not');
    await red('R4p', { arm: () => page.evaluate(() => sessionStorage.setItem('bw-drop-once', 'pregnancy')) }, [
      ['the pregnancy is what never reached state', /missing: the seed in state \(pregnancy p1 wanted, state\.pregnancy null;/],
      ['what was stored is another record', /stored=other/],
    ]);

    console.log('\nR4b. her baby is gone from storage before boot reads it, her pregnancy is not');
    await red('R4b', { arm: () => page.evaluate(() => sessionStorage.setItem('bw-drop-once', 'babies')) }, [
      ['the baby is what never reached state', /missing: the seed in state \(pregnancy p1 wanted, state\.pregnancy p1; babies b1 wanted, state has none\)/],
      ['what was stored is another record', /stored=other/],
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
    ok('R6: and it names the wait it was given, 1.5 s', !!r6 && /within 1\.5 s\n/.test(r6.message), r6 && r6.message.split('\n')[0]);
    if (r6) console.log('         ' + r6.message);
    // A gate that names no seed (preg-deeplink's arrivals) gets no verdict on the record: "yes" would vouch for one nobody compared.
    let r6f = null;
    try { await boot.ready('R6, no seed named', { seed: false, timeout: 1500 }); } catch (e) { r6f = e; }
    ok('R6: with { seed: false } it vouches for no record, stored=unchecked', !!r6f && /stored=unchecked \(pregnancy p1, babies b1\)/.test(r6f.message), r6f && r6f.message);

    /* O: the onboard boot (app/store-firebase.js, e2e=onboard) sets babies and pregnancy empty whatever storage
       holds, for the first-run wizard. ready() must not wait there for a record that boot never puts in state. */
    console.log('\nO. ?e2e=onboard with her record in storage');
    const onboard = async (label, o) => {
      await put();
      await page.goto(BASE + '/app/?e2e=onboard', { waitUntil: 'networkidle2', timeout: 60000 });
      let err = null; try { await boot.ready(label, Object.assign({ timeout: 6000 }, o)); } catch (e) { err = String((e && e.message) || e); }
      const seen = await page.evaluate(() => {
        let kept = null; try { kept = JSON.parse(localStorage.getItem('little-log-v1')); } catch (e) {}
        return { kept: kept ? [kept.pregnancy && kept.pregnancy.id, (kept.babies || []).map((b) => b.id).join()] : null,
          state: [state.pregnancy && state.pregnancy.id, state.babies.length], role: !!(window.LL && window.LL.role) };
      });
      return { err: err, seen: seen };
    };
    const o1 = await onboard('O, no seed');
    ok('O: the stage is real: her record is in storage, the onboard boot ran, and state holds none of it',
      !!o1.seen.kept && o1.seen.kept.join() === 'p1,b1' && o1.seen.role && o1.seen.state[0] === null && o1.seen.state[1] === 0, o1.seen);
    ok('O: ready() with no seed resolves there', o1.err === null, o1.err);
    const o2 = await onboard('O, the seed passed', { seed: SEED });
    ok('O: and with the seed passed it resolves too (the seed is not checked under ?e2e=onboard)', o2.err === null, o2.err);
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
