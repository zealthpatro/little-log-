/* Saying the baby is awake ends a running nap (Dec 2026).
 *
 * The voice logger tested `window.state` before ending a nap. `state` is a top-level let of app/index.html, a
 * global binding but never a property of window, so the test was always false: with a nap timer running, "she is
 * awake" answered "No nap timer is running" and the nap kept going. Found by tools/window_const_check.js.
 *
 * Drives the REAL app (local e2e page) through the voice sheet's typed path, the same one dictation feeds.
 *   1  a nap timer is running; "she is awake" ends it: the timer is gone, one sleep is logged, nothing says no timer
 *   2  no nap timer; "she is awake" says so and logs nothing
 *   3  a spoken bottle in oz is logged in oz and leaves the household's unit as it was
 *   4  a bottle said with no unit is in the household's unit: oz in an oz home, ml in an ml home
 *
 *   PORT=8123 node tools/serve.js &
 *   node tools/voice_nap_check.js http://localhost:8123
 */
'use strict';
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const dl = require(__dirname + '/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.setViewport({ width: 390, height: 900 });
  await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
  await page.evaluate(() => localStorage.setItem('cubby-quick-uid', 'local'));
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof window.openVoiceLog === 'function', { timeout: 20000 });
  await sleep(600);

  const family = (timer) => page.evaluate((timer) => {
    try { closeSheet(); } catch (e) {}
    const now = Date.now();
    Object.assign(state, {
      babies: [{ id: 'b1', name: 'Wren', birth: now - 120 * 86400000, sex: 'F', routines: [], allergies: [] }], activeBabyId: 'b1',
      events: [], timers: timer ? { b1: { sleep: { start: now - 40 * 60000 } } } : {}
    });
    state.settings = Object.assign({}, state.settings, { unit: 'ml' });
    window.isPro = () => true; // the structured save is Pro; the question here is what it does, not the gate before it
    persist();
  }, timer);
  /* Say it by typing, the path dictation's final text takes too. */
  const say = (words) => page.evaluate(async (words) => {
    window.openVoiceLog();
    await new Promise((r) => setTimeout(r, 50));
    const el = document.getElementById('vcTyped'); if (!el) return { err: 'no typed box' };
    el.value = words; window.voiceParseTyped();
    await new Promise((r) => setTimeout(r, 50));
    window.voiceSaveStructured();
    await new Promise((r) => setTimeout(r, 300));
    return {
      timer: !!(state.timers.b1 && state.timers.b1.sleep),
      sleeps: state.events.filter((e) => e.type === 'sleep').length,
      bottles: state.events.filter((e) => e.type === 'feed').map((e) => ({ amount: e.amount, unit: e.unit })),
      unit: state.settings.unit,
      toast: ((document.getElementById('toast') || {}).textContent || '').trim()
    };
  }, words);

  console.log('\n1. a nap is running; "she is awake"');
  {
    await family(true);
    const r = await say('she is awake');
    ok('the nap timer ends', r.timer === false, r);
    ok('one sleep is logged', r.sleeps === 1, r);
    ok('nothing says there was no timer', !/No nap timer/.test(r.toast), r.toast);
  }

  console.log('\n2. no nap is running; "she is awake"');
  {
    await family(false);
    const r = await say('she is awake');
    ok('says no nap timer is running', /No nap timer is running/.test(r.toast), r.toast);
    ok('and logs nothing', r.sleeps === 0, r);
  }

  console.log('\n3. a spoken bottle in oz');
  {
    await family(false);
    const r = await say('bottle 4 oz');
    ok('is logged in oz', r.bottles.length === 1 && r.bottles[0].amount === 4 && r.bottles[0].unit === 'oz', r.bottles);
    ok('and the household\'s unit stays as it was', r.unit === 'ml', r.unit);
  }

  console.log('\n4. a bottle said with no unit');
  {
    await family(false);
    await page.evaluate(() => { state.settings.unit = 'oz'; persist(); });
    const oz = await say('bottle 5');
    ok('in an oz home it is logged in oz', oz.bottles.length === 1 && oz.bottles[0].amount === 5 && oz.bottles[0].unit === 'oz', oz);
    await family(false);
    const ml = await say('bottle 120');
    ok('in an ml home it is logged in ml', ml.bottles.length === 1 && ml.bottles[0].amount === 120 && ml.bottles[0].unit === 'ml', ml.bottles);
    await family(false);
    await page.evaluate(() => { state.settings.unit = 'oz'; persist(); });
    const said = await say('bottle 90 ml');
    ok('a unit said aloud wins over the household\'s', said.bottles.length === 1 && said.bottles[0].unit === 'ml', said.bottles);
  }

  ok('no page errors throughout', errs.length === 0, errs);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'VOICE-NAP: FAIL' : 'VOICE-NAP: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
