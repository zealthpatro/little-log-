#!/usr/bin/env node
/* ONE DOSE, ONE ALERT, TWO TABS (T131, 24 Dec 2026).
 *
 * The dose-alert ledger promises "a single due event can raise at most one alert, ever" on this device. Each tab
 * read it from storage once and then trusted its own copy, so two open tabs each alerted for the same dose, and
 * the tab that saved last wiped a "Not now" or an "In 15 min" pressed in the other.
 *
 * Every row opens two real tabs of one browser. The 1 s tick itself is watched by medalarm_test.js and by row 1
 * here; the other rows call the function the tick calls, so that which tab looks first is staged, not luck.
 * The opposite harm is held just as hard: a tab nobody is looking at must not use up the alert (rows 2 and 3).
 *
 *   node tools/medalarm_two_tabs_test.js [baseUrl] [--self-test]
 * --self-test also breaks the app in each way named in MUTANTS and requires the row beside it to go red. */
'use strict';
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ARGS = process.argv.slice(2);
const BASE = ARGS.find((a) => /^https?:/.test(a)) || 'http://localhost:8080';
const SELF = ARGS.includes('--self-test');
const ONLY = (process.env.ROWS || '').split(',').filter(Boolean);
const APP = BASE + '/app/?e2e=1';
const HOUR = 3600000, LEDGER = 'cubby-med-alerts:local';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* The ledger as it shipped until v522, for the row where one tab still runs that version. */
const OLD_LEDGER = `
  var _oldL = null;
  window.medLedger = function(){ if(_oldL) return _oldL; _oldL={}; try{ _oldL=JSON.parse(localStorage.getItem('${LEDGER}')||'{}')||{}; }catch(e){ _oldL={}; } return _oldL; };
  window.medLedgerSave = function(){ localStorage.setItem('${LEDGER}', JSON.stringify(_oldL||{})); };
  window.medAlerted = function(m,due){ var r=medLedger()[medDueKey(m,due)]; return !!(r&&r.a); };
  window.medDismissed = function(m,due){ var r=medLedger()[medDueKey(m,due)]; return !!(r&&r.d); };
  window.medSnoozedUntil = function(m,due){ var r=medLedger()[medDueKey(m,due)]; return (r&&r.s)||0; };
  window.medLedgerMark = function(m,due,f){ var l=medLedger(),k=medDueKey(m,due); (l[k]||(l[k]={}))[f]=now(); medLedgerSave(); };
  window.MED_HIDDEN_WAIT_MS = 0; medLedger();`;

const MUTANTS = [
  { name: 'the ledger is read once and then trusted', row: '1', from: 'if(raw===_medLedgerRaw) return _medLedger;', to: 'if(_medLedgerRaw!==null) return _medLedger;' },
  { name: 'storage replaces what this tab knows instead of being merged', row: '7', from: '_medLedger[id]=medRowMerge(_medLedger[id],got[id]);', to: '_medLedger[id]=got[id];' },
  { name: 'a hidden tab does not give way', row: '2', from: 'if(document.hidden && now()-Math.max(', to: 'if(false && now()-Math.max(' },
  { name: 'a hidden tab never speaks', row: '3', from: 'if(document.hidden && now()-Math.max(', to: 'if(document.hidden || now()-Math.max(' },
  { name: 'a finished snooze stays answered', row: '5', from: 'a:a>=s?a:0,n:n>=s?n:0', to: 'a:a,n:n' },
  { name: 'what storage lost is not put back', row: '7', from: 'if(lost) medLedgerSave();', to: '' },
  { name: 'an older tab\'s alert silences the tab in front', row: '7', from: '(r.n||(r.a&&', to: '(r.a||(r.a&&' },
  { name: 'home is not redrawn in the quiet tab', row: '9', from: "view==='home' && shown!==_medShown && ", to: 'false && ' },
  { name: 'home is redrawn on every look', row: '9', from: "view==='home' && shown!==_medShown && ", to: "view==='home' && " },
  { name: 'home is redrawn before the reminder is said', row: '9', from: 'if(!ready.length || now()-_medAlertFloorAt<60000) return redraw();', to: 'redraw(); if(!ready.length || now()-_medAlertFloorAt<60000) return;' },
  { name: 'a redraw is not remembered', row: '10', from: 'try{ render(); }finally{ _medShown=shown; }', to: 'render();' },
  { name: 'memory is dropped when storage cannot be read', row: '6', from: 'catch(e){ return _medLedger; }', to: 'catch(e){ return (_medLedger={}); }' },
];

let failed = 0;
async function run(browser, rows, mutant, quiet) {
  const fails = [];
  const html = mutant ? mutate(mutant) : null;

  async function family(fn) {
    const ctx = await browser.createBrowserContext({ downloadBehavior: require('./gate_downloads').downloadBehavior() });
    try { await fn(ctx); } finally { await ctx.close().catch(() => {}); }
  }
  /* A tab of its own. Two medicines: Old, overdue and already waved off, so each tab has read the ledger once by
     the time it is home (as any family's has); and Calpol, which the row makes due. */
  async function tab(ctx, first) {
    const p = await ctx.newPage();
    await p.setViewport({ width: 390, height: 850 });
    // The service worker would hand the second tab its own copy of the page: this tree, but never the broken one.
    await p.setBypassServiceWorker(true);
    if (html) { await p.setRequestInterception(true); p.on('request', (r) => (new URL(r.url()).pathname === '/app/' ? r.respond({ status: 200, contentType: 'text/html', body: html }) : r.continue())); }
    await p.evaluateOnNewDocument((seed, key) => {
      var hid = false;
      Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return hid; } });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return hid ? 'hidden' : 'visible'; } });
      window.__hide = function (v) { hid = v; };
      if (seed && !localStorage.getItem('little-log-v1')) {
        localStorage.setItem('little-log-v1', JSON.stringify(seed)); localStorage.setItem('cubby-quick-uid', 'local');
        localStorage.setItem(key, JSON.stringify({ ['old@' + seed.events[0].time_due]: { d: Date.now(), a: Date.now() } }));
      }
    }, first ? seed() : null, LEDGER);
    await p.goto(APP, { waitUntil: 'load', timeout: 40000 });
    await p.waitForFunction(() => { try { return !!tickInterval && state.meds.length === 2 && view === 'home'; } catch (e) { return false; } }, { timeout: 40000 });
    await sleep(600);
    await p.evaluate(() => {
      window.__alerts = [];
      var real = window.toast;
      window.toast = function (m) { if (String(m).indexOf('⏰') === 0) window.__alerts.push(String(m)); return real.apply(this, arguments); };
      medLedger();
    });
    return p;
  }
  function seed() {
    const t = Date.now(), given = t - 7 * HOUR;
    return { babies: [{ id: 'b1', name: 'Bo', birth: t - 120 * 24 * HOUR, sex: 'F', routines: [] }], activeBabyId: 'b1',
      events: [{ id: 'e0', type: 'medicine', medId: 'old', babyId: 'b1', time: given, time_due: given + 6 * HOUR }],
      meds: [{ id: 'old', name: 'Old', dose: 1, unit: 'ml', babyId: 'b1', active: true, remind: true, createdAt: 1, pattern: { type: 'everyX', hours: 6 } },
        { id: 'cal', name: 'Calpol', dose: 5, unit: 'ml', babyId: 'b1', active: true, remind: true, createdAt: 1, pattern: { type: 'everyX', hours: 6 } }],
      settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', theme: 'light', seen: { home: 1, log: 1, growth: 1, album: 1, health: 1 } },
      timers: {}, milestones: [], photos: [], vaccines: {}, illnesses: [], pregnancy: null, notes: [] };
  }
  const due = (at, ...tabs) => Promise.all(tabs.map((p) => p.evaluate((t, h) => { state.events.push({ id: 'e1', type: 'medicine', medId: 'cal', babyId: 'b1', time: t - 6 * h }); }, at, HOUR)));
  const look = (p) => p.evaluate(() => { window._medAlertFloorAt = 0; checkMedReminders(); });   // the 60 s floor is a backstop, not the guard
  const alerts = (p) => p.evaluate(() => window.__alerts.length);
  const total = async (...tabs) => (await Promise.all(tabs.map(alerts))).reduce((a, b) => a + b, 0);
  const stored = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), LEDGER);
  /* Each tab is a process of its own: what one writes, the other reads a moment later. A row that goes on before that
     grades the browser's delay and not the app (CI, 24 Dec 2026: row 7). So: wait until both read the same. */
  const settled = async (...tabs) => {
    const raw = () => Promise.all(tabs.map((p) => p.evaluate((k) => localStorage.getItem(k), LEDGER)));
    for (const end = Date.now() + 10000; ; await sleep(25)) {
      const got = await raw();
      if (got.every((x) => x === got[0])) return;
      if (Date.now() > end) throw new Error('the tabs never read the same ledger: ' + JSON.stringify(got));
    }
  };
  const press = (p, fn, at) => p.evaluate((f, t) => window[f]('cal', t), fn, at);
  const stopTick = (...tabs) => Promise.all(tabs.map((p) => p.evaluate(() => clearInterval(tickInterval))));

  const ROWS = {
    1: ['two tabs in view, the real tick: one alert in all', async (ctx, ok) => {
      const A = await tab(ctx, true), B = await tab(ctx);
      ok('(neither has alerted yet)', (await total(A, B)) === 0);
      await due(Date.now() + 500, A, B); await sleep(13000);
      const n = [await alerts(A), await alerts(B)];
      ok('one dose raises one alert, not one a tab', n[0] + n[1] === 1, n);
    }],
    2: ['a tab nobody is looking at does not use the alert up', async (ctx, ok) => {
      const A = await tab(ctx, true), B = await tab(ctx); await stopTick(A, B);
      await A.evaluate(() => window.__hide(true));
      await due(Date.now() - 1000, A, B);
      await look(A); await settled(A, B); await look(B); await settled(A, B); await look(A);
      ok('the tab in front is the one that says it', (await alerts(B)) === 1, await alerts(B));
      ok('and the hidden one stays quiet', (await alerts(A)) === 0, await alerts(A));
    }],
    3: ['when every tab is hidden the reminder still comes, once', async (ctx, ok) => {
      const A = await tab(ctx, true), B = await tab(ctx); await stopTick(A, B);
      for (const p of [A, B]) await p.evaluate(() => { window.__hide(true); window.MED_HIDDEN_WAIT_MS = 3000; });
      await due(Date.now(), A, B);
      await look(A); await sleep(1200); await look(B);   // two tabs waking in the very same instant can still both speak: see the PR
      ok('(it waits a moment for a tab in front)', (await total(A, B)) === 0, await total(A, B));
      await sleep(4500);   // no further look: the wait ends by itself
      ok('then it comes, once', (await total(A, B)) === 1, await total(A, B));
    }],
    4: ['"Not now" in one tab holds in the other', async (ctx, ok) => {
      const A = await tab(ctx, true), B = await tab(ctx); await stopTick(A, B);
      const at = Date.now() - 1000; await due(at, A, B);
      await press(A, 'dismissMedAlert', at); await settled(A, B);
      await look(B);
      ok('the other tab does not alert', (await alerts(B)) === 0, await alerts(B));
      ok('nor show the dose as due', await B.evaluate(() => { render(); return !document.querySelector('.alert-pill:has([data-act="logDose"])'); }));
      await B.evaluate((t) => medLedgerMark({ id: 'other' }, t, 'a'), at);   // B saves something of its own
      await settled(A, B);
      const row = (await stored(A))['cal@' + at];
      ok('and a save there keeps it', !!(row && row.d), await stored(A));
    }],
    5: ['"In 15 min" in one tab holds in the other, and comes back once', async (ctx, ok) => {
      const A = await tab(ctx, true), B = await tab(ctx); await stopTick(A, B);
      const at = Date.now() - 1000; await due(at, A, B);
      await look(B); await settled(A, B); await look(A); await settled(A, B);
      const before = await total(A, B);
      ok('(the dose has been said)', before >= 1, before);
      await A.evaluate(() => { window.MED_SNOOZE_MS = 4000; }); await press(A, 'snoozeMedAlert', at); await settled(A, B);
      await B.evaluate((t) => medLedgerMark({ id: 'other' }, t, 'a'), at); await settled(A, B);
      ok('a save in the other tab keeps the snooze', ((await stored(A))['cal@' + at] || {}).s > Date.now(), await stored(A));
      await look(B); await settled(A, B); await look(A); await settled(A, B);
      ok('both are quiet until then', (await total(A, B)) === before, (await total(A, B)) - before);
      await sleep(4300); for (const p of [B, A, B, A]) { await look(p); await settled(A, B); }
      ok('then it comes back once in all', (await total(A, B)) - before === 1, (await total(A, B)) - before);
    }],
    6: ['storage that cannot be used never means a second alert in the same tab', async (ctx, ok) => {
      for (const how of ['neither read nor written', 'full']) {
        const A = await tab(ctx, how !== 'full'); await stopTick(A);
        await A.evaluate((k, both) => {
          var g = Storage.prototype.getItem, s = Storage.prototype.setItem;
          Storage.prototype.setItem = function (n) { if (n === k) throw new Error('QuotaExceededError'); return s.apply(this, arguments); };
          if (both) Storage.prototype.getItem = function (n) { if (n === k) throw new Error('SecurityError'); return g.apply(this, arguments); };
        }, LEDGER, how !== 'full');
        await due(Date.now() - 1000, A);
        for (let i = 0; i < 4; i++) await look(A);
        ok('storage ' + how + ': one alert', (await alerts(A)) === 1, await alerts(A));
      }
    }],
    7: ['one tab still runs the version before', async (ctx, ok) => {
      const N = await tab(ctx, true), O = await tab(ctx); await stopTick(N, O);
      await O.evaluate(OLD_LEDGER); await O.evaluate(() => window.__hide(true));
      const at = Date.now() - 1000; await due(at, N, O);
      await look(O); await settled(N, O); await look(N); await look(N); await look(N);
      ok('(the older tab, hidden, has used up the alert)', (await alerts(O)) === 1, await alerts(O));
      ok('the tab in front still says it, once', (await alerts(N)) === 1, await alerts(N));
      await press(N, 'dismissMedAlert', at); await settled(N, O);
      await O.evaluate((t) => medLedgerMark({ id: 'other' }, t, 'a'), at);   // the older tab saves its own copy over it
      await settled(N, O);
      ok('(the older tab wiped the "Not now" from storage)', !((await stored(N))['cal@' + at] || {}).d, await stored(N));
      await look(N);
      ok('"Not now" still holds in the newer tab', (await alerts(N)) === 1, await alerts(N));
      ok('and is written down again, so it outlives a reload', !!((await stored(N))['cal@' + at] || {}).d, await stored(N));
    }],
    8: ['the weekly clean-up leaves the other tab\'s answers alone', async (ctx, ok) => {
      const A = await tab(ctx, true), B = await tab(ctx); await stopTick(A, B);
      const at = Date.now() - 1000;
      await A.evaluate((k) => { var l = JSON.parse(localStorage.getItem(k)); l['ancient@1'] = { a: Date.now() - 8 * 864e5 }; localStorage.setItem(k, JSON.stringify(l)); }, LEDGER); await settled(A, B);
      await due(at, A, B); await press(A, 'dismissMedAlert', at); await settled(A, B);
      await B.evaluate((t) => medLedgerMark({ id: 'other' }, t, 'a'), at); await settled(A, B);
      const s = await stored(A);
      ok('what she just answered is kept', !!(s['cal@' + at] || {}).d, s);
      ok('and an entry older than a week goes', !s['ancient@1'], s);
    }],
    9: ['home shows what is due in the tab that stayed quiet too', async (ctx, ok) => {
      const A = await tab(ctx, true), B = await tab(ctx); await stopTick(A, B);
      const pill = (p) => p.evaluate(() => !!document.querySelector('.alert-pill:has([data-act="logDose"])'));
      const at = Date.now() - 1000; await due(at, A, B);
      ok('(it is not on home yet)', !(await pill(B)));
      await look(A); await settled(A, B);
      await B.evaluate(() => { document.getElementById('sheet').classList.add('show'); }); await look(B);
      ok('nothing is redrawn under an open sheet', !(await pill(B)));
      await B.evaluate(() => { document.getElementById('sheet').classList.remove('show'); }); await look(B);
      ok('once it is closed the dose is on home', await pill(B));
      ok('without a second alert', (await total(A, B)) === 1, await total(A, B));
      await press(A, 'dismissMedAlert', at); await settled(A, B); await look(B);
      ok('and "Not now" in the first tab takes it away here', !(await pill(B)));
      const said = await A.evaluate(() => { var r = window.render; state.events = state.events.filter((e) => e.id !== 'e1').concat({ id: 'e2', type: 'medicine', medId: 'cal', babyId: 'b1', time: Date.now() - 6 * 3600000 - 500 }); window.render = function () { throw new Error('staged'); }; window._medAlertFloorAt = 0; var n = window.__alerts.length; try { checkMedReminders(); } catch (e) {} window.render = r; return window.__alerts.length - n; });
      ok('and a home that fails to draw never costs her the reminder', said === 1, said);
      const n = await B.evaluate(() => { var c = 0, r = window.render; window.render = function () { c++; return r.apply(this, arguments); }; checkMedReminders(); checkMedReminders(); window.render = r; return c; });
      ok('with nothing changed, home is left alone', n === 0, n);
    }],
    10: ['one change is one redraw, whatever is on screen', async (ctx, ok) => {
      const A = await tab(ctx, true); await stopTick(A);
      await A.evaluate(() => { window.__draws = 0; var r = window.render; window.render = function () { window.__draws++; if (window.__broken) throw new Error('staged'); return r.apply(this, arguments); }; });
      const five = async () => { await A.evaluate(() => { window.__draws = 0; }); for (let i = 0; i < 5; i++) await look(A).catch(() => {}); return A.evaluate(() => window.__draws); };
      await A.evaluate((d) => { state.pregnancy = { id: 'p1', stage: 'expecting', dueDate: Date.now() + 120 * d, lmp: Date.now() - 160 * d, cycleLen: 28, appts: [], moments: [], precon: [], createdAt: Date.now() }; viewingPreg = true; render(); }, 24 * HOUR);
      const pill = () => A.evaluate(() => !!document.querySelector('.alert-pill:has([data-act="logDose"])'));
      ok('(her pregnancy is open, and is what is drawn)', await A.evaluate(() => view === 'home' && usageScreen() === 'pregnancy_week'));
      await due(Date.now() - 1000, A);
      let n = await five();
      ok('a dose due while her pregnancy is open redraws at most once in five looks', n <= 1, n);
      ok('and is said once', (await alerts(A)) === 1, await alerts(A));
      await A.evaluate(() => { viewingPreg = false; render(); });
      ok("back on her baby's home the dose is there", await pill());
      await A.evaluate(() => { window.__babies = state.babies; state.babies = []; state.pregnancy = null; });
      n = await five();
      ok('a screen with no baby on it: at most once', n <= 1, n);
      await A.evaluate(() => { state.babies = window.__babies; window.__broken = true; });
      n = await five();
      ok('a view that fails to draw: tried once, not at every look', n === 1, n);
    }],
  };
  await Promise.all(Object.keys(ROWS).filter((r) => (!rows || rows.includes(r)) && (!ONLY.length || ONLY.includes(r))).map(async (r) => {
    const out = [];
    const ok = (what, pass, got) => { out.push('  ' + (pass ? 'ok  ' : 'FAIL') + ' ' + r + ' ' + what + (pass ? '' : '  got: ' + JSON.stringify(got))); if (!pass) fails.push(r + ' ' + what); };
    try { await family((ctx) => ROWS[r][1](ctx, ok)); } catch (e) { ok('threw', false, String(e.message).slice(0, 200)); }
    if (!quiet) console.log('\n' + r + '. ' + ROWS[r][0] + '\n' + out.join('\n'));
  }));
  return fails;
}
function mutate(m) {
  let s = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  if (s.split(m.from).length !== 2) throw new Error('mutant "' + m.name + '" does not apply: ' + m.from);
  return s.replace(m.from, () => m.to);
}
(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'], downloadBehavior: require('./gate_downloads').downloadBehavior() });
  try {
    failed = (await run(browser)).length;
    if (SELF && !failed) {
      console.log('\nmutants');
      for (let i = 0; i < MUTANTS.length; i += 4) await Promise.all(MUTANTS.slice(i, i + 4).map(async (m) => {
        const all = await run(browser, [m.row], m, true), red = all.filter((f) => !/threw/.test(f));
        if (!red.length) failed++;
        console.log('  ' + (red.length ? 'ok  ' : 'FAIL') + ' ' + m.name + (red.length ? '  red on: ' + red.join('; ') : '  NOT CAUGHT on row ' + m.row + ' ' + all.join('; ')));
      }));
    }
  } finally { await browser.close(); }
  console.log('\n' + (failed ? 'FAIL ' + failed : 'PASS'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('threw', e); process.exit(1); });
