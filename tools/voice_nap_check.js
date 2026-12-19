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
 *   5  a nap past a day keeps its own question open; 6  the preview names the child, and asks whose with two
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

  /* Two children, naps as given: { b1: minutesAgo, b2: minutesAgo } (absent = none running); Wren is on screen. */
  const twins = (naps) => page.evaluate((naps) => {
    try { closeSheet(); } catch (e) {}
    const now = Date.now(); const timers = {};
    Object.keys(naps).forEach((id) => { timers[id] = { sleep: { start: now - naps[id] * 60000 } }; });
    Object.assign(state, { babies: [{ id: 'b1', name: 'Wren', birth: now - 120 * 86400000, sex: 'F', routines: [], allergies: [] }, { id: 'b2', name: 'Ash', birth: now - 120 * 86400000, sex: 'M', routines: [], allergies: [] }], activeBabyId: 'b1', events: [], timers });
    window.isPro = () => true; persist();
  }, naps);
  const preview = (words) => page.evaluate(async (words) => {
    window.openVoiceLog(); await new Promise((r) => setTimeout(r, 50));
    const el = document.getElementById('vcTyped'); el.value = words; window.voiceParseTyped();
    await new Promise((r) => setTimeout(r, 50));
    const sh = document.getElementById('sheet');
    return { text: (sh.innerText || ''), babies: [...sh.querySelectorAll('[data-baby]')].map((b) => b.textContent.trim()) };
  }, words);
  const naps = () => page.evaluate(() => ({ b1: !!(state.timers.b1 && state.timers.b1.sleep), b2: !!(state.timers.b2 && state.timers.b2.sleep), sleeps: state.events.filter((e) => e.type === 'sleep').map((e) => e.babyId) }));

  console.log('\n5. a nap that has run past a day; "she is awake"');
  {
    await twins({ b1: 26 * 60 });
    const r = await page.evaluate(async () => {
      window.openVoiceLog(); await new Promise((res) => setTimeout(res, 50));
      document.getElementById('vcTyped').value = 'she is awake'; window.voiceParseTyped();
      await new Promise((res) => setTimeout(res, 50));
      window.voiceSaveStructured(); await new Promise((res) => setTimeout(res, 300));
      const sh = document.getElementById('sheet');
      return { show: sh.classList.contains('show'), voice: !!document.getElementById('vcSheet'), text: (sh.innerText || '').slice(0, 120), sleeps: state.events.filter((e) => e.type === 'sleep').length };
    });
    ok('5 the question of when it really ended stays open', r.show && !r.voice && r.sleeps === 0, r);
  }

  console.log('\n6. which child\'s nap');
  {
    await twins({ b2: 30 });
    const one = await preview('he is awake');
    ok('6a the preview names the child whose nap is running', /End Ash’s nap/.test(one.text), one.text.slice(0, 160));
    await page.evaluate(() => { window.voiceSaveStructured(); });
    await sleep(300);
    const n1 = await naps();
    ok('6a and ends that nap, even with the other child on screen', !n1.b2 && n1.sleeps.length === 1 && n1.sleeps[0] === 'b2', n1);

    await twins({ b1: 50, b2: 30 });
    const two = await preview('she is awake');
    ok('6b with two naps running it asks whose', /Whose nap is ending\?/.test(two.text) && two.babies.join(',') === 'Wren,Ash', two);
    await page.evaluate(() => { window.voiceSaveStructured(); });
    await sleep(200);
    const n2 = await naps();
    ok('6b and ends neither until one is chosen', n2.b1 && n2.b2 && n2.sleeps.length === 0, n2);
    await page.evaluate(() => { document.querySelector('#sheet [data-baby="b2"]').click(); });
    await sleep(300);
    const n3 = await naps();
    ok('6b choosing Ash ends only Ash\'s nap', n3.b1 && !n3.b2 && n3.sleeps.join() === 'b2', n3);
  }

  ok('no page errors throughout', errs.length === 0, errs);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'VOICE-NAP: FAIL' : 'VOICE-NAP: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
