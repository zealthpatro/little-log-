/* Can a finger reach every control it can see, and does anything it cannot see catch it? (T124 follow-up)
 *
 * T124 was a button a finger could not reach (Undo, under its toast's pointer-events:none) and an
 * invisible layer that caught fingers (a faded reminder). Both were in the app for months because
 * every gate pressed buttons with el.click(). This walks every tab, Settings open and then closed, a
 * logging sheet, and each toast state, and is red on either kind:
 *   - DEAD: a visible control (button, link, input, [onclick], [data-act], role=button) whose computed
 *     pointer-events is none, so a touch on it lands somewhere else.
 *   - GHOST: a point on a 16px grid where the element a touch would land on is invisible (effective
 *     opacity under 0.05), so the touch is swallowed by something the parent cannot see.
 * Exceptions are named below, each with its reason. Anything else is red.
 *
 *   node test/tap-reach.test.js http://localhost:8123
 *   node test/tap-reach.test.js http://localhost:8123 --self-test   plants one of each, must find both
 */
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
const { downloadBehavior } = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
const BASE = (process.argv[2] || 'http://localhost:8123').replace(/\/$/, '');
const SELF = process.argv.includes('--self-test');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/* Named exceptions: a selector path a DEAD or GHOST finding may match, and why it is fine. */
const EXCEPTIONS = [
  { kind: 'dead', match: /\.btn-primary "Tap the people you want to tell"$/, why: 'the pregnancy "who are you ready to tell" button: dimmed and pointer-events:none until someone is picked, on purpose' },
];

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 600) : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 864e5;

const SCAN = () => {
  const out = { dead: [], ghosts: [], controls: 0, points: 0 }; const W = innerWidth, H = innerHeight;
  const eff = (el) => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const c = getComputedStyle(e); if (c.visibility === 'hidden' || c.display === 'none') return 0; o *= parseFloat(c.opacity); } return o; };
  const name = (e) => ((e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).join('.') : '')) || e.tagName.toLowerCase();
  const where = (e) => { const p = []; for (let x = e; x && x !== document.body && p.length < 4; x = x.parentElement) p.unshift(name(x)); return p.join(' > '); };
  document.querySelectorAll('button,a[href],[onclick],[data-act],input,select,textarea,[role=button]').forEach((e) => {
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > H || r.right < 0 || r.left > W || eff(e) < 0.05 || e.disabled) return;
    out.controls++;
    if (getComputedStyle(e).pointerEvents === 'none') out.dead.push(where(e) + ' "' + (e.textContent || e.value || '').trim().slice(0, 30) + '"');
  });
  const seen = {};
  for (let y = 4; y < H; y += 16) for (let x = 4; x < W; x += 16) {
    out.points++;
    const t = document.elementFromPoint(x, y);
    if (t && eff(t) < 0.05) { const k = where(t); if (!seen[k]) { seen[k] = 1; const r = t.getBoundingClientRect(); out.ghosts.push(k + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)); } }
  }
  return out;
};

(async () => {
  const now = Date.now();
  const seed = { babies: [{ id: 'b1', name: 'Bo', birth: now - 60 * DAY, routines: [], doctors: [], allergies: [], feedType: 'formula' }], activeBabyId: 'b1',
    events: [0, 1, 2, 3, 4, 5].map((i) => ({ id: 'e' + i, type: ['feed', 'sleep', 'diaper'][i % 3], kind: 'wet', amount: 90, babyId: 'b1', time: now - (i + 1) * 3 * 3600e3, end: now - (i + 1) * 3 * 3600e3 + 3600e3, authorId: 'local' })),
    settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'us' }, timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, illnesses: [], notes: [], pregnancy: null };
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'], downloadBehavior: downloadBehavior() });
  const errs = [];
  const p = await browser.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  const cdp = await p.createCDPSession();
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await p.goto(BASE + '/app/?e2e=1', { waitUntil: 'networkidle2', timeout: 40000 });
  await p.evaluate((s) => { localStorage.clear(); localStorage.setItem('cubby-quick-uid', 'local'); localStorage.setItem('little-log-v1', JSON.stringify(s)); }, seed);
  await p.reload({ waitUntil: 'networkidle2', timeout: 40000 });
  await sleep(1200);
  console.log('\ncan a finger reach what it sees (' + BASE + (SELF ? ', self-test' : '') + ')');

  const excused = (kind, s) => EXCEPTIONS.some((x) => x.kind === kind && x.match.test(s));
  const check = async (label) => {
    const r = await p.evaluate(SCAN);
    const dead = r.dead.filter((s) => !excused('dead', s)), ghosts = r.ghosts.filter((s) => !excused('ghost', s));
    ok(label + ': it really looked (' + r.controls + ' controls, ' + r.points + ' points)', r.controls >= 3 && r.points > 1000, r);
    ok(label + ': every control it can see takes a touch', dead.length === 0, dead);
    ok(label + ': nothing it cannot see catches one', ghosts.length === 0, ghosts);
    return { dead, ghosts };
  };

  if (SELF) {
    /* One planted of each kind, which the same scan must find; then the real app must still be clean. */
    await p.evaluate(() => {
      const b = document.createElement('button'); b.textContent = 'Planted'; b.style.cssText = 'position:fixed;left:20px;top:300px;width:120px;height:44px;z-index:99;pointer-events:none';
      const g = document.createElement('div'); g.id = 'plantedGhost'; g.style.cssText = 'position:fixed;left:200px;top:400px;width:120px;height:80px;z-index:99;opacity:0';
      document.body.append(b, g);
    });
    const r = await p.evaluate(SCAN);
    ok('self-test: a planted button under pointer-events:none is found', r.dead.some((s) => /"Planted"/.test(s)), r.dead);
    ok('self-test: a planted invisible layer is found', r.ghosts.some((s) => /plantedGhost/.test(s)), r.ghosts);
    await p.evaluate(() => { document.querySelectorAll('button').forEach((b) => { if (b.textContent === 'Planted') b.remove(); }); document.getElementById('plantedGhost').remove(); });
  }

  for (const v of ['home', 'log', 'health', 'album']) { await p.evaluate((v) => go(v), v); await sleep(600); await check('tab ' + v); }
  await p.evaluate(() => go('home')); await sleep(300);
  await p.evaluate(() => openSettings()); await sleep(600); await check('Settings open');
  await p.evaluate(() => closeSheet()); await sleep(600); await check('Settings closed');
  await p.evaluate(() => openDiaper()); await sleep(600); await check('a logging sheet open');
  await p.evaluate(() => closeSheet()); await sleep(600); await check('the sheet closed');
  await p.evaluate(() => toast('Saved')); await sleep(400); await check('a plain toast up');
  await p.evaluate(() => loggedToast('Nappy logged', ['e0'], 'nappy')); await sleep(400); await check('an Undo toast up');
  await p.evaluate(() => hideToast()); await sleep(450); await check('the Undo toast gone');
  await p.evaluate(() => toast('Time for Bo\'s reminder', { tapToDismiss: true, silent: true, ms: 60000 })); await sleep(400); await check('a reminder up');
  await p.evaluate(() => hideToast()); await sleep(450); await check('the reminder gone');

  ok('no page errors', errs.length === 0, errs.slice(0, 3));
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('TAP-REACH: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
