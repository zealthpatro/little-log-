/* The Home and the bar from before, for the gates that grade them (29 Dec 2026).
 *
 * Today and its bar are on in the code (app/index.html ROLLOUT homeAnswer, app/today.js). config/app rollout.homeAnswer
 * = 'off' draws the Home and the bar from before on a signed-in phone: that is the way back, and it is the frame her quiet
 * home keeps. The gates that grade that Home plant the switch the way a phone holds it: as the kept copy of config/app,
 * read by the boot's own read of it, which a localhost e2e boot skips unless the address says cfgcache=1.
 *
 *   await homeBefore(page);                             // once, before the first navigation
 *   await page.goto(BASE + '/app/?e2e=1' + BEFORE);     // every navigation adds BEFORE
 *
 * evaluateOnNewDocument plants the copy before any script of every new document, so a gate that clears storage and
 * reloads still boots with it. A phone keeps one copy: a gate that needs another switch too hands it over as `more`
 * (homeBefore(page, { rollout: { onboardingStory: 'off' } })), and a gate that plants a copy of its own adds OFF's key
 * to that copy instead of calling this.
 *
 * A page opened with neither is the app as the code has it: Today and its bar.
 *
 * A gate whose subject BOTH homes draw runs twice in tools/gates.js: as the code has it, and once more with
 * --home-before (that entry is named <gate>-before). Such a gate asks for the home it was sent to grade,
 *
 *   await homeAsAsked(page);                            // once, before the first navigation
 *   await page.goto(BASE + '/app/?e2e=1' + ASKED);      // every navigation adds ASKED
 *   ok('(the home asked for is up)', await homeIsAsAsked(page));
 *
 * and reads BEFORE_ASKED where the two differ: GREETING is the greeting's own element on the home asked for. The
 * quiet home after a loss keeps the frame from before on both, with '.greeting' and '.greeting-sub'.
 */
'use strict';
const OFF = { rollout: { homeAnswer: 'off' } };
function copyWith(more) {
  const m = more || {};
  return Object.assign({}, m, { rollout: Object.assign({}, m.rollout || {}, OFF.rollout) });
}
async function homeBefore(page, more) {
  await page.evaluateOnNewDocument((cfg) => { try { localStorage.setItem('cubby-config-v1', cfg); } catch (e) {} }, JSON.stringify(copyWith(more)));
}
const BEFORE = '&cfgcache=1';
const BEFORE_ASKED = process.argv.includes('--home-before');
async function homeAsAsked(page, more) { if (BEFORE_ASKED) await homeBefore(page, more); }
// True when the page is on the home this run was sent to grade. Asked of the app's own switch, so it holds on every stage.
async function homeIsAsAsked(page) {
  const on = await page.evaluate(() => typeof todayOn === 'function' && todayOn());
  return on === !BEFORE_ASKED;
}
module.exports = { homeBefore, BEFORE, OFF, copyWith, BEFORE_ASKED, homeAsAsked, homeIsAsAsked, ASKED: BEFORE_ASKED ? BEFORE : '',
  ASKED_NAME: BEFORE_ASKED ? 'the Home from before' : 'Today', GREETING: BEFORE_ASKED ? '.greeting' : '.td-greet' };
