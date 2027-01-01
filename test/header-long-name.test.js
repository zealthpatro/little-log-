/* The header with a long baby name: the light and settings buttons keep their place.
 *
 * 320 and 390 px, light and Night, names of one long word, of several words, and a short one. Graded on every screen:
 * both buttons whole inside the screen, in their usual place, 44 px, and the thing a tap at their middle reaches; the name beside them, never
 * under them, and none of its letters cut off below; a short name and its place as they were.
 *
 * Both headers. The Home from before (test/helpers/home-before.js) has the light and the settings button. Today, as the
 * code has it, put settings behind the picture: the light button is the last one, and every row is asked of it alone.
 *
 *   node test/header-long-name.test.js [<base url of this tree's server>] [--self-test]
 *   --self-test: each broken copy of app/index.html turns its own row red.   SHOTS=<dir> keeps a picture of each header.
 */
'use strict';
const fs = require('fs'), path = require('path');
const puppeteer = require('../tools/node_modules/puppeteer-core');
const { downloadBehavior } = require('../tools/gate_downloads.js');
const { homeBefore, BEFORE } = require('./helpers/home-before.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.argv.slice(2).find((a) => /^http/.test(a)) || 'http://localhost:8080';
const SELF_TEST = process.argv.includes('--self-test'), SHOTS = process.env.SHOTS || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NAMES = [['one long word', 'Maximilianajosephine'], ['several words', 'Anna Maximiliana Josephine'], ['a short name', 'Bo']];

async function suite(browser, body, today) {
  const red = [], lines = []; let pass = 0;
  const ok = (n, c, x) => { if (c) { pass++; lines.push('  ok   ' + n); } else { red.push(n); lines.push('  FAIL ' + n + (x === undefined ? '' : '  ' + JSON.stringify(x))); } };
  const ctx = await browser.createBrowserContext({ downloadBehavior: downloadBehavior() }), page = await ctx.newPage();
  page.on('pageerror', (e) => ok('no error on the page', false, e.message)); await page.setBypassServiceWorker(true);
  if (body) { await page.setRequestInterception(true); page.on('request', (r) => (new URL(r.url()).pathname === '/app/' ? r.respond({ status: 200, contentType: 'text/html', body }) : r.continue())); }
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (!today) await homeBefore(page);
  await page.goto(BASE + '/app/?e2e=1' + (today ? '' : BEFORE), { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof render === 'function' && !document.querySelector('.boot'), { timeout: 20000 });
  for (const width of [320, 390]) for (const night of [false, true]) for (const [kind, name] of NAMES) {
    await page.setViewport({ width, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.evaluate((name, night) => {
      try { closeSheet(); } catch (e) {}
      state.babies = [{ id: 'b1', name, birth: Date.now() - 130 * 86400000, sex: 'F', routines: [], allergies: [] }]; state.activeBabyId = 'b1'; state.pregnancy = null;
      for (let i = 0; i < 3 && (themeResolved() === 'night') !== night; i++) toggleTheme();
      go('home'); render();
    }, name, night);
    await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
    const m = await page.evaluate(() => {
      const h = document.querySelector('.topbar .baby-meta h1'), box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
      const button = (s) => { const e = document.querySelector('.topbar ' + s); if (!e) return null; const b = box(e), hit = document.elementFromPoint((b.l + b.r) / 2, (b.t + b.b) / 2); return Object.assign(b, { tap: !!hit && e.contains(hit) }); };
      const range = document.createRange(); range.selectNodeContents(h); const cs = getComputedStyle(h);
      return { today: todayOn(), bar: [...document.querySelectorAll('.nav-btn')].map((e) => e.innerText.trim()).join(' | '), wide: innerWidth, night: document.documentElement.getAttribute('data-theme') === 'night', text: h.textContent, cut: h.scrollWidth > h.clientWidth, lines: Math.round(range.getBoundingClientRect().height / parseFloat(cs.lineHeight)),
        below: h.scrollHeight - h.clientHeight, clips: cs.overflowY !== 'visible', ends: cs.overflowX === 'visible' ? range.getBoundingClientRect().right : box(h).r, // where its last letter is seen
        h1: box(h), theme: button('[data-themebtn]'), gear: button('[aria-label="settings"]') };
    });
    const at = `${today ? 'Today, ' : ''}${width} px, ${night ? 'Night' : 'light'}, ${kind}`;
    const up = today ? m.today && m.bar === 'Today | Moments | Health' : !m.today && m.bar === 'Home | Log | Album | Health';
    if (m.wide !== width || m.night !== night || m.text !== name || !up || !m.theme) { ok(`(${at}: the right screen is up)`, false, m); continue; }
    const whole = (b) => !!b && b.l >= 0 && b.r <= width && b.w >= 44 && b.h >= 44 && b.tap;
    if (today) {
      ok(`${at}: settings are behind the picture, and the light button is whole and can be tapped`, m.gear === null && whole(m.theme), [m.gear, m.theme]);
      ok(`${at}: it stands where the last button always stands`, Math.abs(m.theme.r - (width - 20)) < 1, m.theme.r);
    } else {
      ok(`${at}: the settings button is whole and can be tapped`, whole(m.gear), m.gear);
      ok(`${at}: so is the light button`, whole(m.theme), m.theme);
      ok(`${at}: both stand where they always stand`, !!m.gear && Math.abs(m.gear.r - (width - 20)) < 1 && Math.abs(m.gear.l - m.theme.r - (width < 360 ? 6 : 12)) < 1, [m.theme.r, m.gear && m.gear.l, m.gear && m.gear.r]);
    }
    ok(`${at}: the name ends before them`, m.ends <= m.theme.l, [m.ends, m.theme.l]);
    ok(`${at}: no letter is cut off below`, !m.clips || m.below <= 0, m.below);
    if (kind !== 'one long word') ok(`${at}: every word of it can be read`, !m.cut, m);
    if (kind === 'a short name') ok(`${at}: it stands on one line`, m.lines === 1, m.lines);
    if (SHOTS && !body) await sleep(700); // the first fade is over
    if (SHOTS && !body) await page.screenshot({ path: path.join(SHOTS, `header-${today ? 'today-' : ''}${width}-${night ? 'night' : 'light'}-${kind.replace(/ /g, '-')}.png`), clip: { x: 0, y: 0, width, height: 120 } });
  }
  await ctx.close();
  return { red, lines, pass };
}

/* [what is broken, from, to, the row that has to see it on the Home from before, and on Today (null: not asked there)] */
const COPIES = [
  ['the name may push the buttons', '.baby-pill,.baby-meta{min-width:0;}', '', /^320 px, light, one long word: the settings button/, /^Today, 320 px, light, one long word: it stands where the last button always stands/],   // there it is moved, not cut
  ['a long word runs on under the buttons', 'overflow:hidden;text-overflow:ellipsis;padding-bottom:.2em;margin-bottom:-.2em;', '', /one long word: the name ends before them|one long word: so is the light button/, /^Today, .*one long word: (the name ends before them|settings are behind the picture)/],
  ['the letters are cut off below', 'padding-bottom:.2em;margin-bottom:-.2em;', '', /no letter is cut off below/, /^Today, .*no letter is cut off below/],
  // Today's header has one button fewer, so the narrow phone's smaller gaps are not what lets these words fit there.
  ['the gaps stay wide on a narrow phone', '@media (max-width:359px){ .topbar{gap:6px;} .baby-pill{padding:6px 0;gap:8px;} }', '', /^320 px, light, several words: every word of it/, null],
  ['a name of several words is held to one line', 'overflow:hidden;text-overflow:ellipsis;padding-bottom', 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-bottom', /several words: every word of it/, /^Today, .*several words: every word of it/],
  ['the settings button is back in Today\'s header', "${td&&!myLossHolding()?'':`<button class=\"icon-btn\" onclick=\"openSettings()\" aria-label=\"settings\">", "${`<button class=\"icon-btn\" onclick=\"openSettings()\" aria-label=\"settings\">", null, /^Today, .*it stands where the last button always stands/],
];

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], downloadBehavior: downloadBehavior() });
  let bad = 0;
  try {
    let pass = 0;
    for (const today of [false, true]) { const r = await suite(browser, null, today); r.lines.forEach((l) => console.log(l)); bad += r.red.length; pass += r.pass; }
    console.log(`HEADER-LONG-NAME: ${pass} passed, ${bad} failed`);
    if (SELF_TEST && !bad) {
      const src = fs.readFileSync(path.join(__dirname, '../app/index.html'), 'utf8');
      for (const [what, from, to, before, onToday] of COPIES) {
        if (src.split(from).length !== 2) { bad++; console.log('  NOT CAUGHT ' + what + ': its line is not there exactly once'); continue; }
        for (const [today, want] of [[false, before], [true, onToday]]) {
          if (!want) continue;
          const r = await suite(browser, src.replace(from, () => to), today), hit = r.red.find((n) => want.test(n)); if (!hit) bad++;
          console.log(hit ? `  CAUGHT ${what} (${hit})` : `  NOT CAUGHT ${what}${today ? ', on Today' : ''}; red were ${JSON.stringify(r.red)}`);
        }
      }
    }
  } finally { await browser.close(); }
  console.log(bad ? 'HEADER-LONG-NAME: FAIL' : 'HEADER-LONG-NAME: PASS');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
