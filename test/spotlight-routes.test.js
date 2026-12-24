/* T96: Spotlight "App Shortcuts" open https://little-cubby.com/app/?go=note&from=shortcut and ?go=health&from=shortcut.
 * Both are base-layer buttons shown to EVERY parent, so each stage has to answer safely.
 *
 *   node test/spotlight-routes.test.js <base-url>     (tools/gates.js passes THIS tree's URL)
 *
 * Section A (Node): dlTargetClass keeps both coarse (note is 'other', health is 'none': analytics must never learn the
 *   stage), lifted out of the served index.html and run.
 * Section B (browser, ?e2e=1, a fake native Capacitor, the same harness as test/widget-deeplink.test.js): one row per
 *   stage and role. A note composes where a baby exists (it lives on the baby's Home day surface and nowhere in
 *   pregnancy); health is the baby's with a baby, HER OWN Care record for the person carrying the pregnancy, and for
 *   everybody else Home, with no toast, no sheet, and none of her records on the page. Signed out is the real sign-in
 *   overlay: nothing opens until it is gone, then the stage rules above apply to whoever signed in.
 *
 * The runner cannot pass by ending early: a run that hangs, or exits before printing its summary, is a failure.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const BASE = process.argv[2];
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const APP = 'https://little-cubby.com/app/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0, finished = false;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
process.on('beforeExit', () => { if (!finished) { console.log('  FAIL the run ended before its summary (something awaited never settled)'); console.log('SPOTLIGHT-ROUTES: FAIL'); process.exit(1); } });
process.on('exit', () => { if (!finished) { console.log('  FAIL the run exited before its summary'); process.exitCode = 1; } });
setTimeout(() => { if (!finished) { console.log('  FAIL the run did not finish in 280 s'); console.log('SPOTLIGHT-ROUTES: FAIL'); process.exit(1); } }, 280000).unref();

const INDEX = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
function lift(src, name) {
  const m = new RegExp('\\n\\s*function ' + name + '\\s*\\(').exec(src);
  if (!m) return null;
  let depth = 0;
  for (let j = src.indexOf('{', m.index); j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(m.index, j + 1);
  }
  return null;
}
const fetchText = (url) => new Promise((res, rej) => {
  http.get(url, (r) => { let b = ''; r.setEncoding('utf8'); r.on('data', (c) => { b += c; }); r.on('end', () => res(b)); }).on('error', rej);
});

/* ---------------------------------------------------------------- Section A (Node) */
function sectionA() {
  console.log('\nA. analytics stays coarse');
  const src = lift(INDEX, 'dlTargetClass');
  ok('dlTargetClass is in index.html', !!src);
  const ctx = {}; vm.createContext(ctx);
  if (src) vm.runInContext(src, ctx);
  const cls = (g) => (src ? vm.runInContext('dlTargetClass(' + JSON.stringify(g) + ')', ctx) : null);
  ok("A1 note is 'other'", cls('note') === 'other', cls('note'));
  ok("A1 health is 'none': never a health destination, never her stage", cls('health') === 'none', cls('health'));
  ok('A1 the older classes are as they were (feed, sleep, nappy, other, moment, none)', same(['feed', 'sleep', 'diaper', 'pump', 'monthcard', 'junk'].map(cls), ['feed', 'sleep', 'nappy', 'other', 'moment', 'none']), ['feed', 'sleep', 'diaper', 'pump', 'monthcard', 'junk'].map(cls));
}

/* ---------------------------------------------------------------- Section B (browser) */
const MARK = 'Zzmarker Midwife';   // her care team: a name only her Care record draws
async function sectionB() {
  console.log('\nB. the browser: every stage, every role');
  const src = await fetchText(BASE + '/app/index.html');
  ok('the served app is the real file, with the Spotlight routes in it', src.length > 200000 && src.indexOf("dl.go==='note'") >= 0 && src.indexOf('function dlHealthOwn(') >= 0, src.length);

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dlb = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dlb.downloadBehavior(), args: ['--no-sandbox', '--disable-gpu'] });
  try {
    const bctx = await browser.createBrowserContext({ downloadBehavior: dlb.downloadBehavior() });
    const page = await bctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.emulateTimezone('UTC');
    const PIN = Date.UTC(2026, 5, 15, 13, 0, 0);
    await page.evaluateOnNewDocument((pin) => {
      const R = Date, shift = pin - R.now();
      function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
      D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
      window.Date = D;
      const Z = window.__zz = { L: {}, tracked: [], toasts: [], calls: [] };
      let launch = null; try { launch = localStorage.getItem('zz-launch-url'); } catch (e) {}
      window.Capacitor = {
        isNativePlatform: () => true, getPlatform: () => 'ios',
        Plugins: {
          App: { addListener: (n, cb) => { Z.L[n] = cb; return Promise.resolve({ remove() {} }); }, getLaunchUrl: () => Promise.resolve(launch ? { url: launch } : {}) },
          CubbyWidget: {
            versions: () => Promise.resolve({ snapshot: [1], shortcuts: 1, inPlace: false }),
            hasWidgets: () => Promise.resolve({ value: true, kinds: { medium: 1, small: 0, lock: 0 } }),
            setSnapshot: () => Promise.resolve(), clear: () => Promise.resolve(),
          },
        },
      };
    }, PIN);
    await page.setViewport({ width: 390, height: 844 });
    const boot = async () => {
      await page.waitForFunction(() => typeof runDeepLink === 'function' && typeof state !== 'undefined' && window.__zz && window.__zz.L.appUrlOpen && typeof window.cubbyTrack === 'function' && !document.getElementById('llAuthOv'), { timeout: 25000 });
      /* Spies on every door a stage must NOT take (and on the toast): the route calls them by global name. */
      await page.evaluate(() => {
        const Z = window.__zz;
        window.cubbyTrack = function (n, p) { Z.tracked.push({ n, p: JSON.parse(JSON.stringify(p || {})) }); };
        ['toast', 'openLogBP', 'openLogSymptom', 'openLogWeight', 'openNoteCompose', 'openPregRecord', 'pregGo', 'dlHealth', 'openWidgetWhoFor', 'openPro'].forEach((n) => {
          const f = window[n]; if (typeof f !== 'function') return;
          window[n] = function () { Z.calls.push(n); if (n === 'toast') Z.toasts.push(String(arguments[0])); return f.apply(this, arguments); };
        });
      });
    };
    await page.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
    await boot();

    const PREG = (extra) => Object.assign({
      id: 'p1', stage: 'expecting', dueDate: Date.UTC(2026, 10, 24), appts: [], bp: [{ id: 'bp1', at: Date.UTC(2026, 5, 10), sys: 118, dia: 76 }],
      weights: [{ id: 'w1', at: Date.UTC(2026, 5, 9), kg: 71.5 }], periods: [], careTeam: [{ id: 'c1', name: MARK, role: 'Midwife', phone: '' }],
    }, extra || {});
    const seed = (o) => page.evaluate((o) => {
      const t0 = Date.now(), DAY = 86400000;
      state.babies = (o.babies || []).map(([id, name]) => ({ id, name, birth: t0 - 40 * DAY, sex: 'F', routines: [], doctors: [], allergies: [], feedType: 'combo' }));
      state.activeBabyId = o.active || (state.babies[0] ? state.babies[0].id : null);
      state.events = []; state.timers = {}; state.illnesses = o.illnesses || []; state.pregnancy = o.pregnancy || null; state.lossHolding = o.lossHolding || null;
      state.notes = [];
      viewingPreg = false; healthTab = null; cardDraft = null; pregView = o.pregView || 'week';
      if (typeof closeSheet === 'function') closeSheet();
      if (state.pregnancy && !state.babies.length) render(); else go('home');
      window.__zz.calls.length = 0; window.__zz.toasts.length = 0; window.__zz.tracked.length = 0;
    }, o);
    /* which: 'both' (a caregiver), 'journey' (only her journey doc says no) or 'health' (only her health doc says no):
       the two owners quickOwnerOnlyOk asks, each load-bearing alone. */
    const asCaregiver = (on, which) => page.evaluate((on, which) => {
      window.LL = window.LL || {};
      /* matCanRead too: with no signed-in user it answers true for everything, which would read as "she shared it all". */
      if (on) { if (!window.__zzOwn) window.__zzOwn = [window.LL.pregIsOwner, window.LL.matIsOwner, window.LL.matCanRead]; if (which !== 'health') window.LL.pregIsOwner = () => false; if (which !== 'journey') window.LL.matIsOwner = () => false; window.LL.matCanRead = () => false; }
      else if (window.__zzOwn) { window.LL.pregIsOwner = window.__zzOwn[0]; window.LL.matIsOwner = window.__zzOwn[1]; window.LL.matCanRead = window.__zzOwn[2]; window.__zzOwn = null; }
    }, on, which);
    const read = () => page.evaluate(() => {
      const s = document.getElementById('sheet'), shown = !!(s && s.classList.contains('show'));
      const h2 = shown ? s.querySelector('h2') : null;
      let own = h2 ? Array.from(h2.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim() : null;
      if (h2 && !own) own = (h2.textContent || '').replace(/\s+/g, ' ').trim();
      const Z = window.__zz;
      return {
        view, pregView, sheet: shown ? (own || '') : null, active: state.activeBabyId, healthTab,
        buttons: shown ? Array.from(s.querySelectorAll('button')).map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()) : [],
        body: document.body.innerText, shellKey: (document.querySelector('[data-shell]') || {}).dataset ? document.querySelector('[data-shell]').dataset.shell : null,
        calls: Z.calls.slice(), toasts: Z.toasts.slice(), tracked: Z.tracked.filter((t) => t.n === 'widget.opened').map((t) => t.p),
        holding: !!myLossHolding(),
      };
    });
    const open = async (q) => {
      await page.evaluate((u) => window.__zz.L.appUrlOpen({ url: u }), APP + q);
      await page.waitForFunction(() => !sessionStorage.getItem('cubby-dl'), { timeout: 8000 }).catch(() => {});
      await sleep(700);
      return read();
    };
    const NOTE = '?go=note&from=shortcut', HEALTH = '?go=health&from=shortcut';
    const noWrite = (r) => !r.calls.some((c) => ['openLogBP', 'openLogSymptom', 'openLogWeight', 'openPregRecord', 'openPro'].indexOf(c) >= 0);
    /* markOk false for her own phone: her Home legitimately shows her first care contact; only Care is her record. */
    const homeQuiet = (r, markOk) => r.sheet === null && r.toasts.length === 0 && r.pregView !== 'care' && (markOk || r.body.indexOf(MARK) < 0);
    const isNote = (r) => /^Leave a note/.test(r.sheet || '') && r.toasts.length === 0;
    const LIVE_PREG = PREG();
    const LOSS = { local: { at: Date.UTC(2026, 5, 10) } };

    /* 1. baby household */
    await seed({ babies: [['b1', 'Robin']], active: 'b1' });
    let r = await open(NOTE);
    ok('B1 baby household, note: the note sheet opens, no toast', isNote(r), [r.sheet, r.toasts]);
    ok("B1 widget.opened carries from and the coarse class 'other' for note", same(r.tracked, [{ from: 'shortcut', target: 'other' }]), r.tracked);
    await seed({ babies: [['b1', 'Robin']], active: 'b1' });
    r = await open(HEALTH);
    ok("B2 baby household, health: today's behaviour, the active baby's health view, no sheet", r.view === 'health' && r.sheet === null && r.active === 'b1' && r.toasts.length === 0, [r.view, r.sheet, r.active]);
    ok("B2 widget.opened carries the coarse class 'none' for health", same(r.tracked, [{ from: 'shortcut', target: 'none' }]), r.tracked);
    await seed({ babies: [['b1', 'Robin'], ['b2', 'Wren']], active: 'b1' });
    r = await open('?go=health&baby=both&from=shortcut');
    ok('B3 baby household, health for both babies: the Who is this for? picker, one button per baby (dlHealth untouched)', r.sheet === 'Who is this for?' && same(r.buttons.filter((b) => b === 'Robin' || b === 'Wren'), ['Robin', 'Wren']), [r.sheet, r.buttons]);

    /* 2. pregnancy, her own phone */
    await seed({ pregnancy: LIVE_PREG });
    r = await open(NOTE);
    ok('B4 pregnancy owner, note: nothing composes (notes live on the baby day), Home, no toast, no sheet', homeQuiet(r, true) && r.pregView === 'week' && !r.calls.includes('openNoteCompose'), [r.sheet, r.pregView, r.toasts, r.calls]);
    await seed({ pregnancy: LIVE_PREG, pregView: 'week' });
    r = await open(HEALTH);
    ok('B5 pregnancy owner, health: her own Care record (pregGo care), her records on the page, no write sheet, no toast',
      r.pregView === 'care' && r.sheet === null && r.toasts.length === 0 && r.body.indexOf(MARK) >= 0 && noWrite(r) && r.calls.includes('pregGo'), [r.pregView, r.sheet, r.toasts, r.body.indexOf(MARK), r.calls]);
    await seed({ pregnancy: PREG({ stage: 'planning', dueDate: null }) });
    r = await open(HEALTH);
    ok('B6 trying (planning), health: nothing of hers to show yet, so Home, no toast', homeQuiet(r, true) && r.pregView === 'week', [r.sheet, r.pregView, r.toasts]);

    /* 3. pregnancy, a caregiver or member's phone */
    await seed({ pregnancy: LIVE_PREG, pregView: 'care' }); await asCaregiver(true);
    r = await open(NOTE);
    ok('B7 pregnancy caregiver, note: Home, no sheet, no toast, nothing of hers on the page', homeQuiet(r) && r.pregView === 'week' && !r.calls.includes('openNoteCompose'), [r.sheet, r.pregView, r.toasts]);
    await seed({ pregnancy: LIVE_PREG, pregView: 'care' }); await asCaregiver(true);
    r = await open(HEALTH);
    ok('B8 pregnancy caregiver, health: Home (never Care), no toast, no sheet, none of her records on the page, no log opened',
      homeQuiet(r) && r.pregView === 'week' && noWrite(r) && !r.calls.includes('openLogBP'), [r.sheet, r.pregView, r.toasts, r.body.indexOf(MARK), r.calls]);
    ok("B8 the caregiver's health link records only the coarse class (analytics never learns her stage)", same(r.tracked, [{ from: 'shortcut', target: 'none' }]), r.tracked);
    await asCaregiver(false);
    for (const which of ['journey', 'health']) {
      await seed({ pregnancy: LIVE_PREG, pregView: 'care' }); await asCaregiver(true, which);
      r = await open(HEALTH);
      ok('B8 health, only her ' + which + ' doc says no to this phone: still Home, never Care, none of her records', homeQuiet(r, which === 'journey') && r.pregView === 'week' && noWrite(r), [r.sheet, r.pregView, r.toasts, r.body.indexOf(MARK)]);
      await asCaregiver(false);
    }

    /* 4. loss */
    await seed({ babies: [], lossHolding: LOSS });
    const held = await page.evaluate(() => !!myLossHolding());
    const ln = await open(NOTE), lh = await open(HEALTH);
    ok('B9 bereaved, no living child, note and health: the holding screen stays, nothing opens, no toast, no record, nothing counted',
      held && ln.holding && [ln, lh].every((x) => x.sheet === null && x.toasts.length === 0 && x.body.indexOf(MARK) < 0 && !x.calls.includes('openNoteCompose') && noWrite(x) && x.tracked.length === 0), { held, ln: [ln.sheet, ln.toasts, ln.calls], lh: [lh.sheet, lh.toasts, lh.calls] });
    await seed({ babies: [['b1', 'Robin']], active: 'b1', lossHolding: LOSS });
    const held2 = await page.evaluate(() => !!myLossHolding());
    r = await open(NOTE);
    const r2 = await open(HEALTH);
    ok('B10 loss holding beside a living child: the note sheet opens for her child, health is the child\'s, no toast',
      held2 && isNote(r) && r2.view === 'health' && r2.toasts.length === 0, [held2, r.sheet, r2.view, r2.toasts]);

    /* 5. unknown or empty */
    await seed({});
    r = await open(NOTE); const e2 = await open(HEALTH);
    ok('B11 nothing yet (no baby, no pregnancy, not holding), note and health: Home, no sheet, no toast', [r, e2].every((x) => x.sheet === null && x.view === 'home' && x.toasts.length === 0 && !x.calls.includes('openNoteCompose')), [r.sheet, r.view, e2.sheet, e2.view, r.toasts, e2.toasts]);
    await seed({ pregnancy: PREG({ bornBabyId: 'gone' }) });
    r = await open(HEALTH);
    ok('B12 a pregnancy with its baby born and no baby at home: not a live pregnancy, Home, no toast, none of her records', r.sheet === null && r.toasts.length === 0 && r.pregView !== 'care' && r.body.indexOf(MARK) < 0, [r.sheet, r.pregView, r.toasts]);
    await seed({ pregnancy: LIVE_PREG });
    r = await open('?go=health');
    ok('B13 the same link without from still routes (the link, not the counter, decides): her Care record, nothing counted', r.pregView === 'care' && r.tracked.length === 0, [r.pregView, r.tracked]);

    /* 6. a baby household's caregiver is a member like any other: note and health work */
    await seed({ babies: [['b1', 'Robin']], active: 'b1', pregnancy: LIVE_PREG }); await asCaregiver(true);
    r = await open(NOTE); await seed({ babies: [['b1', 'Robin']], active: 'b1', pregnancy: LIVE_PREG });
    const cgH = await open(HEALTH);
    await asCaregiver(false);
    ok('B14 baby household, a member whose partner kept a pregnancy: note composes, health is the baby\'s, never her record', isNote(r) && cgH.view === 'health' && cgH.pregView !== 'care' && cgH.body.indexOf(MARK) < 0 && !cgH.calls.includes('pregGo'), [r.sheet, cgH.view, cgH.pregView]);

    /* 7. the real URL path: a web load of the link, the state saved so the reload boots the same house */
    await seed({ babies: [['b1', 'Robin']], active: 'b1' });
    await page.evaluate(() => Store.save(state));
    await page.goto(BASE + '/app/?e2e=1&go=note&from=shortcut', { waitUntil: 'networkidle2', timeout: 40000 });
    await boot();
    await page.waitForFunction(() => { const s = document.getElementById('sheet'); return s && s.classList.contains('show'); }, { timeout: 8000 }).catch(() => {});
    r = await read();
    const tidy = await page.evaluate(() => location.search);
    ok('B15 a web load of ?go=note&from=shortcut: the note sheet opens once booted, and the link is tidied out of the address bar', isNote(r) && !/go=|from=/.test(tidy) && /e2e=1/.test(tidy), [r.sheet, tidy]);

    /* 8. signed out: the real sign-in overlay (no e2e), then the overlay simulated over each stage */
    const outPage = await bctx.newPage();
    const outErrors = []; outPage.on('pageerror', (e) => outErrors.push(e.message));
    await outPage.setViewport({ width: 390, height: 844 });
    await outPage.evaluateOnNewDocument(() => { window.__out = { calls: [] }; });
    await outPage.goto(BASE + '/app/?go=note&from=shortcut', { waitUntil: 'domcontentloaded', timeout: 40000 });
    await outPage.waitForFunction(() => !!document.getElementById('llAuthOv'), { timeout: 25000 }).catch(() => {});
    await sleep(2500);
    const so = await outPage.evaluate(() => {
      const s = document.getElementById('sheet');
      return { overlay: !!document.getElementById('llAuthOv'), sheet: !!(s && s.classList.contains('show')), ran: typeof _dlRan !== 'undefined' ? _dlRan : null, stash: sessionStorage.getItem('cubby-dl'), url: location.search };
    });
    ok('B16 signed out, note: the sign-in screen is up, no sheet opened, the router has not run', so.overlay && !so.sheet && so.ran === false, so);
    ok('B16 signed out: what is held is the existing deep-link stash (this one intent, no baby, no data), and the address bar is tidied', so.stash === JSON.stringify({ go: 'note', stage: null, read: null, tab: null, baby: null, from: 'shortcut', m: null }) && !/go=|from=/.test(so.url), so);
    await outPage.close();

    await seed({ pregnancy: LIVE_PREG, pregView: 'care' }); await asCaregiver(true);
    const so2 = await page.evaluate(() => {
      const ov = document.createElement('div'); ov.id = 'llAuthOv'; document.body.appendChild(ov);
      _dlRan = false; sessionStorage.setItem('cubby-dl', JSON.stringify({ go: 'health', stage: null, read: null, tab: null, baby: null, from: 'shortcut', m: null }));
      maybeRunDeepLink();
      const held = { ran: _dlRan, stash: !!sessionStorage.getItem('cubby-dl'), calls: window.__zz.calls.slice(), toasts: window.__zz.toasts.slice(), pregView };
      ov.remove();   // she has signed in, as the caregiver
      maybeRunDeepLink();
      return held;
    });
    await sleep(700);
    const after = await read();
    ok('B17 signed out over a pregnancy phone: health does not run while the overlay is up and is still held', so2.ran === false && so2.stash && !so2.calls.includes('pregGo') && so2.pregView === 'care', so2);
    ok('B17 once signed in as a caregiver the stage rules apply: Home, no toast, none of her records', homeQuiet(after) && after.pregView === 'week' && noWrite(after), [after.sheet, after.pregView, after.toasts]);
    await asCaregiver(false);

    ok('no page errors', errors.length === 0 && outErrors.length === 0, errors.concat(outErrors).slice(0, 3));
    await page.evaluate(() => { setTimeout(() => { throw new Error('zz-staged-pageerror'); }, 0); });
    await sleep(300);
    ok('the page-error collector sees a staged page error (companion of "no page errors")', errors.some((e) => /zz-staged-pageerror/.test(e)), errors.slice(-2));
    // The companions of every "nothing of hers on the page" line: the marker IS found where her record is drawn.
    await seed({ pregnancy: LIVE_PREG, pregView: 'care' });
    ok('companion: with her record on screen the marker is found by the same matcher (the absence checks can go red)', (await read()).body.indexOf(MARK) >= 0);
  } finally { await browser.close(); }
}

(async () => {
  if (!BASE) { console.error('usage: node test/spotlight-routes.test.js <base-url>  (tools/gates.js gives THIS tree\'s URL)'); finished = true; process.exit(2); }
  try { sectionA(); } catch (e) { fail++; console.log('  FAIL section A threw: ' + (e && e.stack)); }
  try { await sectionB(); } catch (e) { fail++; console.log('  FAIL section B threw: ' + (e && e.stack)); }
  finished = true;
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('SPOTLIGHT-ROUTES: ' + (fail ? 'FAIL' : 'PASS') + ' (' + pass + ' ok, ' + fail + ' failed)');
  process.exit(fail ? 1 : 0);
})();
