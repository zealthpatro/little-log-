/* iPhone 1.0 shows no Pro (founder via the CEO, 4 Dec 2026): Pro goes on sale after the user beta, so inside
 * the iPhone app there is no Pro screen, no price, no lock and no taster count, and every extra is free.
 * The web and the Android app keep Pro exactly as before. App Store 3.1.1 is why.
 *
 *   I. The iPhone app (Capacitor native, platform 'ios'): every tab and the sheets that sell, gate or
 *      mention Pro (Settings, Reminders, the visit summary, Pro itself) carry no Pro word, the Pro sheet
 *      never opens, and spending a PDF try spends nothing.
 *   S. The in-app Safari sheet the iPhone app opens for links (no Capacitor; /app/?in=app, the mark
 *      app/native-bridge.js adds and /acq.js keeps): the same sweep, the same verdicts. Apple counts the
 *      sheet as the app.
 *   L. The signed-out landing (app/landing.js): no Pro section and no Pricing link in the iPhone app or
 *      the sheet, while the web landing keeps both (its companion).
 *   M. Offers push (CEO, 5 Dec 2026): a phone that said yes to offers on an older build (v402) writes no
 *      on its next launch, and the switch cannot say yes again. The web writes the same staged yes
 *      (its companion). The Worker sends offers to every token on the account, so this write is the guard.
 *   W. The companion, so an absence can be trusted: the SAME sweep on the web and on Android finds Pro on
 *      the surfaces that sell it (the Settings row, the Offers row, the PDF try tag, the sheet). If the
 *      matcher or the surfaces stopped working, these go red instead of section I going quietly green.
 *
 * The platform is reported after boot, as the shell asks Capacitor at call time, and Home is drawn again.
 *   node test/ios-no-pro.test.js [<base url of this tree's server>]
 * Fictional baby (Robin). Seen red on df7bf4d6 (before iPhone 1.0) and on 2294bc83 (the Offers row); S and L
 * seen red on 0e120338 merged with #39 (the sheet before proHidden knew it), and on de690641 with proHidden
 * blind to the sheet (4) or the landing blind to it (1).
 */
'use strict';
const puppeteer = require('puppeteer-core');
const { downloadBehavior } = require('../tools/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv[2] || 'http://localhost:8080';
const DAY = 86400000, H = 3600000;
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// day AND hour pinned: Friday 4 Dec 2026, 13:00 local (no quiet hours, no month boundary)
const CLOCK = new Date(2026, 11, 4, 13, 0, 0, 0).getTime();
function pin(shift) {
  const R = Date;
  function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
  D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
  window.Date = D;
}
const seed = () => ({
  babies: [{ id: 'b1', name: 'Robin', birth: CLOCK - 90 * DAY, sex: 'F', routines: [], doctors: [], allergies: [], country: 'us' }],
  activeBabyId: 'b1',
  events: [{ id: 'f1', type: 'feed', babyId: 'b1', time: CLOCK - 2 * H, authorId: 'local', method: 'bottle', amount: 120, unit: 'ml' },
    { id: 's1', type: 'sleep', babyId: 'b1', time: CLOCK - 5 * H, end: CLOCK - 3 * H, authorId: 'local' }],
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'us', seen: { home: 1, log: 1, album: 1, health: 1, welcome: 1 } },
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, illnesses: [], notes: [], pregnancy: null,
});
// Any of these on an iPhone surface is Pro talk: the name, a price, a taster in any of its wordings
// ("try one free", "· ✨ free", "3 free", "free tries"), a lock, the launch
const PRO = /\bPro\b|\$\s?\d|\/\s?month|\/\s?year|free (try|tries|taste)|try one free|✨ ?free|\d+ free\b|taster|\bunlock|🔒|launching/i;
// The landing's privacy line carries a padlock ("🔒 Private to your family"): that is not a Pro lock
const hit = (t0) => { const t = (t0 || '').replace(/🔒\s*Private/g, 'Private'); const m = t.match(PRO); if (!m) return null; const i = m.index; return t.slice(Math.max(0, i - 40), i + 40).replace(/\s+/g, ' '); };

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], downloadBehavior: downloadBehavior() });
  const errs = [];
  const sweep = async (platform) => {
    const p = await b.newPage(); p.on('pageerror', (e) => errs.push(platform + ': ' + e.message));
    await p.setViewport({ width: 320, height: 760, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await p.evaluateOnNewDocument(pin, CLOCK - Date.now());
    const url = BASE + '/app/?e2e=1' + (platform === 'sheet' ? '&in=app' : '');
    await p.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
    await p.evaluate((s) => {
      localStorage.clear(); sessionStorage.clear();   // the second load below opens the marked address again, as the bridge does
      localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local');
      localStorage.setItem('cubby-seen-local', JSON.stringify({ tip_getstarted: 1, tip_logguide: 1, home: 1, tip_install: 1 }));
    }, seed());
    // the same address again, not a reload: /acq.js takes ?in=app out of the address as soon as it reads it
    await p.goto(url, { waitUntil: 'networkidle2', timeout: 60000 }); await sleep(1200);
    const r = await p.evaluate(async (platform) => {
      const wait = (ms) => new Promise((x) => setTimeout(x, ms));
      if (platform !== 'web' && platform !== 'sheet') window.Capacitor = { isNativePlatform: () => true, getPlatform: () => platform, isPluginAvailable: () => false, Plugins: {} };
      const sheet = document.getElementById('sheet'), sc = document.getElementById('scroll');
      const shown = () => sheet.classList.contains('show');
      const out = { tabs: {}, sheets: {}, mark: document.documentElement.classList.contains('in-app') };
      for (const v of ['home', 'log', 'album', 'health']) { go(v); await wait(350); out.tabs[v] = sc.innerText; }
      go('home'); await wait(300);
      const open = async (name, fn) => { closeSheet(); await wait(250); try { fn(); } catch (e) { out.sheets[name] = 'threw: ' + e.message; return; } await wait(450); out.sheets[name] = shown() ? sheet.innerText : ''; };
      await open('settings', () => openSettings());
      await open('reminders', () => openReminders());
      await open('visit summary', () => openVisitSummary());
      await open('pro', () => openPro(undefined, undefined, 'settings'));
      closeSheet(); await wait(200);
      const before = JSON.stringify((state.settings || {}).proTaste || {});
      out.tasteOk = useTaste('pdf', 'Doctor PDF report');
      out.tasteSpent = JSON.stringify((state.settings || {}).proTaste || {}) !== before;
      closeSheet();
      return out;
    }, platform);
    await p.close();
    return r;
  };

  const noPro = (who, r) => {
    Object.keys(r.tabs).forEach((v) => ok(`${who}: the ${v} tab says nothing about Pro`, !hit(r.tabs[v]) && r.tabs[v].length > 20, hit(r.tabs[v]) || r.tabs[v].slice(0, 80)));
    ['settings', 'reminders', 'visit summary'].forEach((s) => ok(`${who}: the ${s} sheet opens and says nothing about Pro`, r.sheets[s] && !hit(r.sheets[s]), hit(r.sheets[s]) || r.sheets[s]));
    ok(`${who}: the visit summary still offers the doctor report, free`, /Doctor PDF report/.test(r.sheets['visit summary']), r.sheets['visit summary']);
    ok(`${who}: Reminders still offers the news it may: New in Cubby`, /New in Cubby/.test(r.sheets.reminders), r.sheets.reminders);
    ok(`${who}: the Pro sheet never opens`, r.sheets.pro === '', r.sheets.pro);
    ok(`${who}: a PDF try is not rationed: it is allowed and spends nothing`, r.tasteOk === true && r.tasteSpent === false, { ok: r.tasteOk, spent: r.tasteSpent });
  };
  console.log('I. the iPhone app');
  noPro('iPhone app', await sweep('ios'));

  console.log('\nS. the in-app Safari sheet (no Capacitor, opened with ?in=app)');
  const sheet = await sweep('sheet');
  ok('sheet: the page carries the in-app mark (the companion: this sweep really is the sheet)', sheet.mark === true, sheet.mark);
  noPro('sheet', sheet);

  console.log('\nL. the signed-out landing');
  const landing = async (surface) => {
    const p = await b.newPage(); p.on('pageerror', (e) => errs.push('landing ' + surface + ': ' + e.message));
    await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    if (surface === 'ios') await p.evaluateOnNewDocument(() => { window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', isPluginAvailable: () => false, Plugins: {} }; });
    const url = BASE + '/app/' + (surface === 'sheet' ? '?in=app' : '');
    await p.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
    await p.evaluate(() => { localStorage.clear(); });   // signed out with nothing kept; the sheet's mark is in sessionStorage
    await p.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
    try { await p.waitForSelector('.lp', { timeout: 15000 }); } catch (e) {}
    await sleep(600);
    const r = await p.evaluate(() => { const lp = document.querySelector('.lp'); return { drawn: !!lp && lp.innerText.length > 40, text: lp ? lp.innerText : '',
      section: !!document.querySelector('.lp-pro'), pricing: !!document.querySelector('.lp a[href^="/pricing"]') }; });
    await p.close();
    return r;
  };
  for (const surface of ['ios', 'sheet']) {
    const r = await landing(surface);
    ok(`${surface}: the landing draws`, r.drawn, r.text.slice(0, 80));
    ok(`${surface}: the landing has no Pro section, no Pricing link and no Pro words`, r.drawn && !r.section && !r.pricing && !hit(r.text), { section: r.section, pricing: r.pricing, hit: hit(r.text) });
  }
  { const r = await landing('web');
    ok('web: the landing keeps its Pro section and Pricing link, and the matcher sees them (the companion)', r.drawn && r.section && r.pricing && !!hit(r.text), { section: r.section, pricing: r.pricing, hit: hit(r.text) }); }

  console.log('\nM. offers push: a phone that said yes on an older build says no in the iPhone app');
  const offers = async (platform) => {
    const p = await b.newPage(); p.on('pageerror', (e) => errs.push('offers ' + platform + ': ' + e.message));
    await p.setViewport({ width: 320, height: 760, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await p.evaluateOnNewDocument(pin, CLOCK - Date.now());
    const st = seed();   // a v402 phone: push on, offers on
    st.settings.push = { enabled: true, quietStart: 21, quietEnd: 7, allow: { critical: true, feature: false, marketing: true }, quietAllow: { critical: true } };
    await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 });
    await p.evaluate((s) => {
      localStorage.clear(); sessionStorage.clear();
      localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local');
      localStorage.setItem('cubby-seen-local', JSON.stringify({ tip_getstarted: 1, tip_logguide: 1, home: 1, tip_install: 1 }));
    }, st);
    await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 60000 }); await sleep(1200);
    const r = await p.evaluate(async (platform) => {
      if (platform !== 'web') window.Capacitor = { isNativePlatform: () => true, getPlatform: () => platform, isPluginAvailable: () => false, Plugins: {} };
      // users/{uid}.push as the account sees it: every write the launch and the switch make
      const writes = [], doc = { set: (d) => { writes.push(JSON.parse(JSON.stringify(d))); return Promise.resolve(); } };
      window.LL.db = { collection: () => ({ doc: () => doc }) };
      window.LL.auth = { currentUser: { uid: 'u-robin-parent' } };
      const before = state.settings.push.allow.marketing;
      const launch = await storePushToken('tok-staged', false);   // the silent token refresh every launch makes
      setPushAllow('marketing', true);                             // the switch, if anything ever reached it
      await new Promise((x) => setTimeout(x, 300)); closeSheet();
      return { before, launch, offers: writes.filter((w) => w.push && w.push.allow).map((w) => w.push.allow.marketing) };
    }, platform);
    await p.close();
    return r;
  };
  { const ios = await offers('ios'), web = await offers('web');
    ok('the staged phone said yes to offers before this launch (the staging holds)', ios.before === true && web.before === true, { ios: ios.before, web: web.before });
    ok('iPhone app: the launch writes the account\'s choices, and they say no to offers', ios.launch === true && ios.offers.length >= 1 && ios.offers.every((v) => v === false), ios);
    ok('web: the same staged phone writes yes, so the iPhone\'s no is not a write that never says yes (the companion)', web.launch === true && web.offers.length >= 2 && web.offers.every((v) => v === true), web); }

  console.log('\nW. the web and Android keep Pro (the same sweep finds it, so the absence above can be trusted)');
  for (const platform of ['web', 'android']) {
    const w = await sweep(platform);
    ok(`${platform}: Settings has the Cubby Pro row`, /Cubby Pro/.test(w.sheets.settings || ''), hit(w.sheets.settings));
    ok(`${platform}: Reminders has the Offers row, news about Pro`, /News about Pro/.test(w.sheets.reminders || ''), hit(w.sheets.reminders));
    ok(`${platform}: the PDF button carries its try tag`, /Doctor PDF report[^\n]*(try one free|Pro ✨)/.test(w.sheets['visit summary'] || ''), w.sheets['visit summary']);
    ok(`${platform}: the Pro sheet opens`, /Cubby Pro/.test(w.sheets.pro || ''), (w.sheets.pro || '').slice(0, 80));
    ok(`${platform}: a PDF try is counted`, w.tasteOk === true && w.tasteSpent === true, { ok: w.tasteOk, spent: w.tasteSpent });
    ok(`${platform}: the matcher sees what the iPhone sweep looks for, on every sheet it sweeps`, !!hit(w.sheets.settings) && !!hit(w.sheets.reminders) && !!hit(w.sheets['visit summary']),
      { settings: hit(w.sheets.settings), reminders: hit(w.sheets.reminders), visit: hit(w.sheets['visit summary']) });
    // the taster tag alone, with "Pro" taken out of the text: the matcher must still see it
    ok(`${platform}: the matcher sees a taster with no "Pro" in it`, !!hit((w.sheets['visit summary'] || '').replace(/\bPro\b/g, '')), hit((w.sheets['visit summary'] || '').replace(/\bPro\b/g, '')));
  }

  ok('no page errors', errs.length === 0, errs.slice(0, 3));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
