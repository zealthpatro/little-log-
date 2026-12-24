/* A boot script that never arrives, or never runs, leaves a calm card to tap, not a blank screen.
 *
 * Measured on gh/main 747bfdfe (Nov 2026): with store-firebase.js aborted, the page sat empty for as long
 * as anyone waited, body text '', no #llAuthOv and nothing to tap. firebase-init.js only guarded a
 * missing SDK, and the loader, the door and the connectivity card all live inside store-firebase.js.
 * The splash (app/index.html #cubbySplash) now owns that moment: a script tag's onerror, or nothing
 * having taken the screen 2.5 s after DOMContentLoaded, turns it into the connectivity card's words
 * and a "Try again" that reloads.
 *
 *   node test/boot-lost-script.test.js <baseUrl>
 */
'use strict';
const path = require('path');
const puppeteer = require(path.join(__dirname, '..', 'tools', 'node_modules', 'puppeteer-core'));
const dl = require('../tools/gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = (process.argv[2] || 'http://localhost:8080').replace(/\/$/, '');
let pass = 0, fail = 0;
const ok = (c, what, got) => { if (c) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + (got !== undefined ? '\n         got: ' + JSON.stringify(got) : '')); } };

// Every frame with a body: is anything on screen at all (the splash, or any visible text)?
const WATCH = () => {
  window.__blank = [];
  const tick = () => {
    if (document.body) {
      const sp = document.getElementById('cubbySplash');
      const up = (sp && sp.isConnected && getComputedStyle(sp).opacity !== '0') || (document.body.innerText || '').trim().length > 0;
      if (!up) window.__blank.push(Math.round(performance.now()));
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const run = async (name, file, how) => {
    console.log(name);
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.setRequestInterception(true);
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (/google|gstatic/.test(u.hostname)) return r.abort();
      if (u.pathname === '/app/' + file) {
        if (how === 'abort') return r.abort('failed');
        return r.respond({ status: 200, contentType: 'application/javascript', body: 'throw new Error("half a file");' });
      }
      r.continue();
    });
    page.on('pageerror', () => {});
    await page.evaluateOnNewDocument(WATCH);
    await page.goto(BASE + '/app/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    let card = null;
    try {
      await page.waitForFunction(() => {
        const b = [...document.querySelectorAll('button')].find((x) => /try again/i.test(x.textContent) && x.getBoundingClientRect().width > 0);
        return !!b;
      }, { timeout: 12000 });
      card = await page.evaluate(() => {
        const b = [...document.querySelectorAll('button')].find((x) => /try again/i.test(x.textContent));
        const r = b.getBoundingClientRect();
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { text: (b.parentElement.innerText || '').replace(/\s+/g, ' ').trim(), tappable: at === b, h: Math.round(r.height) };
      });
    } catch (e) {}
    const shown = await page.evaluate(() => ({ body: (document.body.innerText || '').trim().slice(0, 80), blank: window.__blank.slice(0, 3), n: window.__blank.length }));
    ok(!!card, name + ': a card with "Try again" comes up', shown);
    ok(!!card && card.tappable && card.h >= 44, name + ': and the button is on top and big enough to tap', card);
    ok(!!card && /Check your connection/.test(card.text) && !/[—–]/.test(card.text), name + ': in the connectivity card\'s calm words', card && card.text);
    ok(shown.n === 0, name + ': never a blank frame on the way', shown);
    if (card) {
      const nav = page.waitForNavigation({ timeout: 10000 }).then(() => true, () => false);
      await page.evaluate(() => [...document.querySelectorAll('button')].find((x) => /try again/i.test(x.textContent)).click());
      ok(await nav, name + ': "Try again" reloads the app');
    }
    await ctx.close();
  };
  try {
    await run('store-firebase.js lost', 'store-firebase.js', 'abort');
    await run('firebase-init.js lost', 'firebase-init.js', 'abort');
    await run('store-firebase.js arrives broken', 'store-firebase.js', 'throw');
  } catch (e) { ok(false, 'the runs finished', String(e && e.stack || e)); }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nBOOT-LOST-SCRIPT: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
