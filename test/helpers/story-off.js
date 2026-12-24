/* The sheet first run, for the gates that grade it (24 Dec 2026).
 *
 * The first open is now the full-screen story (app/onboard-story.js, graded by test/onboard-story.test.js).
 * The sheets it replaced still ship: config/app rollout.onboardingStory = 'off' hands the first open back to
 * them, and the gates that grade them (first-log-path, funnel-steps, narrow-fonts and the rest) must keep
 * grading what that switch would show. So they plant the switch the way a parent's phone would hold it: as the
 * cached config/app copy, read by the boot's own cache read, which a localhost e2e boot skips unless the URL
 * says cfgcache=1.
 *
 *   await sheetsFirstRun(page);                         // once, before the first navigation
 *   await page.goto(BASE + '/app/?e2e=1' + SHEETS);     // every navigation adds SHEETS
 *
 * evaluateOnNewDocument plants the copy before any script of every new document, so a gate that clears storage
 * and reloads still boots with it.
 */
'use strict';
const OFF = { rollout: { onboardingStory: 'off' } };
async function sheetsFirstRun(page) {
  await page.evaluateOnNewDocument((cfg) => { try { localStorage.setItem('cubby-config-v1', cfg); } catch (e) {} }, JSON.stringify(OFF));
}
module.exports = { sheetsFirstRun, SHEETS: '&cfgcache=1', OFF };
