#!/usr/bin/env node
/* PREGNANCY ON THE HOME SCREEN: the press-and-hold list, and what a loss does to it.
 *
 * Spec: docs/plans/2026-11-28-pregnancy-quick-actions-and-widgets.md (branch claude/preg-quick-actions), folded into
 * widgets plan 1 Task 8: these are widgetShortcuts' stage rules and two of widgetWipe's exits. Before the carrier handover
 * (F4) nothing on the home screen may name a pregnancy, and after a loss nothing may say week or
 * baby again. Three things can break that and none of them is visible by reading index.html:
 *
 * 1. THE LIST. CubbyWidgetSnapshot.widgetShortcuts(ctx) (app/widget-snapshot.js) feeds the native press-and-hold
 *    menu, from the ctx the app itself builds (widgetSnapshotCtx) and a binary that can draw every shortcut key.
 *    An expecting or trying household must get [] (a static Feed, Sleep, Nappy offers her "Log a feed"; a
 *    pregnancy key names her pregnancy to whoever holds the phone). A loss with a living child keeps that
 *    child's, the same list a baby's household gets.
 * 2. THE WIPE. endPregnancy must clear the native list BEFORE its sheet closes, and a loss that
 *    arrives from another phone (lossHolding in the synced blob) must clear it on the next paint.
 * 3. THE ROUTER. A stale "Count kicks" on another phone, tapped after the loss, must not open the
 *    kick counter. runDeepLink swallows every link during her holding with no living child.
 *
 * Every section has a plant: the same assertions run against a broken copy of the code and must
 * fail, so a green here has been seen red (ways-of-working: a gate must be able to go red).
 * Runs the app in local mode (cubby-quick-uid=local), so a PASS attests to index.html, app/widget-snapshot.js and
 * app/native-bridge.js's window.cubbyWidget, not to store-firebase.js, firestore.rules or the native plugin. The
 * wipe's clear() is seen where it really lands: a stand-in Capacitor.Plugins.CubbyWidget behind a native
 * Capacitor, reached through window.cubbyWidget.clear(), with widgetWipe's reason noted beside it.
 *
 *   node tools/serve.js &   &&   node tools/preg_shortcuts_check.js http://localhost:8123
 */
const puppeteer = require(__dirname + '/node_modules/puppeteer-core');
const dl = require('./gate_downloads');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = (process.argv[2] || 'http://localhost:8123').replace(/\/$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(x).slice(0, 240) : '')); } };
/* A plant is a run of the same check against broken code. It must come back false. */
const planted = (n, real) => { ok('plant caught: ' + n, real === false, 'the check stayed green on broken code'); };

const PREG_KEYS = ['kicks', 'contractions', 'symptom', 'mood', 'weight', 'glucose', 'bag', 'birthplan', 'visit', 'danger'];
/* A binary that can draw every shortcut key the app has (app/index.html QUICK_ACTIONS, places 'shortcut'), voice too,
   so the stage rules alone decide what is left out. */
const BIN = { snapshot: [1], shortcuts: ['feed', 'sleep', 'diaper', 'pump', 'activity', 'measure', 'milestone', 'voice'] };

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'], downloadBehavior: dl.downloadBehavior() });
  const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.setViewport({ width: 390, height: 844 });

  const now = Date.now(), DAY = 86400000;
  const base = { babies: [], activeBabyId: null, events: [], illnesses: [],
    settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', seen: { home: 1, welcome: 1, log: 1 } },
    timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, notes: [], pregnancy: null };
  const ROBIN = { id: 'b1', name: 'Robin', birth: now - 400 * DAY, sex: 'F', routines: [], doctors: [], allergies: [] };
  const preg = (stage) => ({ id: 'p1', stage, dueDate: now + 70 * DAY, appts: [], bp: [], weights: [], periods: [] });   // 30 weeks
  const S = {
    baby: Object.assign({}, base, { babies: [ROBIN], activeBabyId: 'b1' }),
    expecting: Object.assign({}, base, { pregnancy: preg('expecting') }),
    trying: Object.assign({}, base, { pregnancy: Object.assign(preg('planning'), { dueDate: null, lmp: now - 10 * DAY }) }),
    loss: Object.assign({}, base, { lossHolding: { local: { at: now } } }),
    lossWithChild: Object.assign({}, base, { babies: [ROBIN], activeBabyId: 'b1', lossHolding: { local: { at: now } } }),
    /* The sync race: her lossHolding has reached this phone, the deleted journey has not. */
    lossRace: Object.assign({}, base, { pregnancy: preg('expecting'), lossHolding: { local: { at: now } } }),
  };

  /* Seeds go in BEFORE boot (a reload's teardown re-stamps anything written into the old document). */
  const arrive = async (state, qs) => {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    await p.setViewport({ width: 390, height: 844 });
    await p.evaluateOnNewDocument((x) => {
      localStorage.setItem('cubby-quick-uid', 'local');
      localStorage.setItem('little-log-v1', JSON.stringify(x));
      try { sessionStorage.removeItem('cubby-dl'); } catch (e) {}
    }, state);
    await p.goto(BASE + '/app/?e2e=1' + (qs ? '&' + qs : ''), { waitUntil: 'networkidle2', timeout: 40000 });
    await sleep(2200);
    return p;
  };
  /* A stand-in for the native plugin, installed after boot, logging clear() beside closeSheet(). The app reaches it
     only through window.cubbyWidget.clear(), which calls the plugin on a native Capacitor and nowhere else, so the
     Capacitor here is native. The plugin's clear() takes no argument (roadmap 2.6); the reason it was called for is
     the one widgetWipe is running with at that moment, noted by a pass-through wrapper, so a clear() from anything
     but widgetWipe logs no reason. */
  const spy = (p) => p.evaluate(() => {
    window.__log = []; window.__wipeReason = '';
    window.Capacitor = window.Capacitor || {};
    window.Capacitor.isNativePlatform = () => true;
    window.Capacitor.getPlatform = () => 'ios';
    window.Capacitor.Plugins = { CubbyWidget: { clear: () => { window.__log.push('clear:' + window.__wipeReason); return Promise.resolve({ ok: true }); } } };
    const ww = window.widgetWipe;
    if (typeof ww === 'function') window.widgetWipe = function (reason) { window.__wipeReason = String(reason || ''); try { return ww.apply(this, arguments); } finally { window.__wipeReason = ''; } };
    const cs = window.closeSheet;
    window.closeSheet = function () { window.__log.push('closeSheet'); return cs.apply(this, arguments); };
  });
  const look = (p) => p.evaluate(() => {
    const s = document.getElementById('sheet');
    return {
      sheetOpen: !!(s && s.classList.contains('show')),
      sheetText: s ? (s.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120) : '',
      body: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 200),
    };
  });

  /* Which checkout answered? */
  const probe = await arrive(S.baby);
  const marker = await probe.evaluate(() => !!(window.CubbyWidgetSnapshot && typeof window.CubbyWidgetSnapshot.widgetShortcuts === 'function') && typeof widgetWipe === 'function' && typeof widgetSnapshotCtx === 'function' && !!window.cubbyWidget);
  console.log(marker
    ? '\n  [checkout] ' + BASE + ' serves a tree with widgetShortcuts and widgetWipe. Good.'
    : '\n  [checkout] WARNING: ' + BASE + ' has no widgetShortcuts. This port probably belongs to another checkout.');
  await probe.close();

  /* ------------------------------------------------------------------ 1. the list */
  console.log('\n1. the press-and-hold list, from the real state of each household');
  /* Robin (13 months, the baby stage): Feed, Sleep, Nappy and the first of her default pick, Measure (plan 1 Task 8). */
  const BABY = ['feed', 'sleep', 'diaper', 'measure'];
  const EXPECT = { baby: BABY, expecting: [], trying: [], loss: [], lossWithChild: BABY, lossRace: [] };
  const lists = {};
  for (const k of Object.keys(EXPECT)) {
    const p = await arrive(S[k]);
    const ctxOf = 'Object.assign(widgetSnapshotCtx(), { binary: ' + JSON.stringify(BIN) + ' })';
    lists[k] = await p.evaluate('(function(){ try { return window.CubbyWidgetSnapshot.widgetShortcuts(' + ctxOf + '); } catch (e) { return ["threw: " + e.message]; } })()');
    /* The plant: the static list this replaces, given the same real context. */
    lists[k + ':planted'] = await p.evaluate('(function(){ try { return (function () { return ["feed", "sleep", "diaper"]; })(' + ctxOf + '); } catch (e) { return ["threw: " + e.message]; } })()');
    await p.close();
  }
  const listOk = (k, got) => JSON.stringify(got) === JSON.stringify(EXPECT[k]);
  Object.keys(EXPECT).forEach((k) => ok(k + ' gets ' + JSON.stringify(EXPECT[k]), listOk(k, lists[k]), JSON.stringify(lists[k])));
  ok('no household ever gets a pregnancy key', Object.keys(EXPECT).every((k) => !(lists[k] || []).some((x) => PREG_KEYS.indexOf(x) >= 0)), JSON.stringify(lists));
  planted('a static Feed, Sleep, Nappy for an expecting household', listOk('expecting', lists['expecting:planted']));
  planted('a static Feed, Sleep, Nappy for a trying household', listOk('trying', lists['trying:planted']));
  planted('a static Feed, Sleep, Nappy after a loss with no child', listOk('loss', lists['loss:planted']));
  /* The pregnancy-key matcher must be able to find one: a list that named her kicks. */
  ok('plant caught: a list naming kicks is seen as a pregnancy key', ['kicks', 'feed'].some((x) => PREG_KEYS.indexOf(x) >= 0));

  /* ------------------------------------------------------------------ 2. the wipe */
  console.log('\n2. closing a pregnancy empties the native list before its sheet shuts');
  const endRun = async (plant) => {
    const p = await arrive(S.expecting);
    await spy(p);
    if (plant) await p.evaluate(() => { window.endPregnancy = eval('(' + String(endPregnancy).replace("widgetWipe('endPregnancy');", '') + ')'); });
    await p.evaluate(() => endPregnancy(true));
    await sleep(600);
    const out = await p.evaluate(() => ({ log: window.__log.slice(), preg: !!state.pregnancy }));
    await p.close();
    return out;
  };
  const real = await endRun(false);
  const wipedFirst = (r) => r.log.indexOf('clear:endPregnancy') >= 0 && r.log.indexOf('clear:endPregnancy') < r.log.indexOf('closeSheet');
  ok('the pregnancy closed', real.preg === false, JSON.stringify(real));
  ok('clear() ran, and ran before closeSheet()', wipedFirst(real), JSON.stringify(real.log));
  planted('endPregnancy without its widgetWipe', wipedFirst(await endRun(true)));

  console.log('\n2b. a loss that arrives from another phone empties this phone\'s list on the next paint, once');
  const syncRun = async (plant) => {
    const p = await arrive(S.expecting);
    await spy(p);
    if (plant) await p.evaluate(() => { window.widgetCheckLoss = function () {}; });
    /* What applyAppBlob plus the journey listener leave behind on HER partner's or her second phone. */
    await p.evaluate(() => { state.lossHolding = { local: { at: Date.now() } }; state.pregnancy = null; render(); render(); });
    await sleep(300);
    const out = await p.evaluate(() => window.__log.filter((x) => x.indexOf('clear:') === 0));
    await p.close();
    return out;
  };
  const synced = await syncRun(false);
  const onceOnLoss = (l) => l.length === 1 && l[0] === 'clear:loss';
  ok('clear("loss") exactly once across two paints', onceOnLoss(synced), JSON.stringify(synced));
  planted('render without widgetCheckLoss', onceOnLoss(await syncRun(true)));

  /* ------------------------------------------------------------------ 3. the router */
  console.log('\n3. a stale "Count kicks" tapped after a loss opens nothing');
  const kickOpen = (v) => v.sheetOpen && /kick|movement/i.test(v.sheetText);
  let p3 = await arrive(S.lossRace, 'go=kicks');
  let v = await look(p3);
  ok('loss holding reached this phone before the journey went: ?go=kicks opens no kick counter', !kickOpen(v), JSON.stringify(v));
  /* The plant: the same tap through a router without its loss guard. */
  await p3.evaluate(() => {
    const src = String(runDeepLink);
    const cut = src.replace(/if\(typeof myLossHolding==='function' && myLossHolding\(\) && !\(state\.babies&&state\.babies\.length\)\) return;/, '');
    window.__guardFound = cut !== src;
    window.runDeepLink = eval('(' + cut + ')');
    window.runDeepLink({ go: 'kicks' });
  });
  await sleep(1200);
  const guardFound = await p3.evaluate(() => window.__guardFound);
  ok('the guard this section plants out is still in runDeepLink', guardFound === true);
  planted('runDeepLink without its loss guard', !kickOpen(await look(p3)));
  await p3.close();

  p3 = await arrive(S.loss, 'go=kicks');
  v = await look(p3);
  ok('after the loss: ?go=kicks lands on the holding screen, no sheet', !v.sheetOpen && /Take all the time you need/.test(v.body), JSON.stringify(v));
  await p3.close();
  p3 = await arrive(S.expecting, 'go=kicks');
  v = await look(p3);
  ok('control: the same link still opens the counter for an expecting mother at 30 weeks', kickOpen(v), JSON.stringify(v));
  await p3.close();

  ok('no page errors', errs.length === 0, errs.join(' | '));
  await browser.close();
  console.log('\n' + (fail ? 'FAIL' : 'PASS') + '  ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
