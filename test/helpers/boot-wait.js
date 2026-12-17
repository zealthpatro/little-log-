/* After a reload or a goto, wait until the app has booted with its seed, never for a length of time (Dec 2026).
 *
 * kick-baseline and preg-deeplink each put a seed in localStorage, reloaded with networkidle2, slept a fixed
 * 1.4 s and then read state. On one CI run of 13 Dec 2026 one reload in each booted without the seed, and all
 * either gate could print was its next read: preg-deeplink "got: null", kick-baseline a TypeError on
 * state.pregnancy that read like a kick-counter bug. Neither said the boot had not run, so nobody could tell a
 * script that never loaded from a record that was gone. One failed load of a Firebase SDK file or of
 * store-firebase.js on that reload prints exactly those lines; a slow one does not (networkidle2 waits for it).
 *
 *   const boot = bootWatch(page);           // once, before the first navigation: it hears every script load that fails
 *   await page.reload({ waitUntil: 'networkidle2' });
 *   await boot.ready('section 8', { seed }); // resolves once booted with `seed`, or throws a BootFailure that says why
 *
 * Booted is three things, and only these three decide it; test/boot-wait.test.js holds each with a case that is
 * red without it:
 *   - a NEW document, not the one the last ready() saw (that one is booted too and would answer yes at once; R6);
 *   - the ?e2e=1 (or ?e2e=onboard) boot reached in it: app/store-firebase.js sets window.LL.role there ("Local E2E
 *     boot"), so a store-firebase.js or firebase-init.js that never loaded or ran never gets this far (R5, where the
 *     screen and state look booted anyway, and R1 to R3);
 *   - the seed in state: its pregnancy's id (or no pregnancy) and every one of its babies' ids (R4; each half alone,
 *     R4p and R4b, since both gates seed no babies and lean on the pregnancy half). The seed is the
 *     object the gate stored ({ seed }); without one, whatever little-log-v1 holds now; { seed: false } skips this.
 *     Under ?e2e=onboard it is never checked, whatever was passed: that boot empties babies and pregnancy on purpose
 *     (the first-run wizard), so a record in storage is never in state there (O).
 * The e2e boot sets LL.role and calls Store.load() in one turn, and Store.load() reads localStorage without waiting
 * on anything, so by the next look its callback has run too: the seed in state, a render, boot's cover down.
 * Everything else ready() reads (LL and LL.auth, the cover #llAuthOv, the splash and its last step, the service
 * worker, storage) decides nothing: it is there to say what happened when the wait fails.
 * When that has not happened within the timeout (20 s; boot lands within milliseconds of networkidle2), ready()
 * throws a BootFailure. Its message names every part that never came true and what was there instead: script
 * loads that failed since the last ready(), page and console errors, LL and LL.auth, the splash's last step and
 * whether it shows its failure card, the cover, whether a service worker controls the page, what storage holds and
 * what state.pregnancy holds. stored=yes: the seed was there and boot never took it (a script load, the runner).
 * stored=no or stored=other: the record the gate stored has left the device, which is a P0 until shown otherwise.
 * A gate that arrives by a link that may rewrite the record (preg-deeplink) waits with { seed: false } and leaves the
 * record to its own checks, so a link that replaced it fails by name instead of reading as a boot that never took it.
 * Its BootFailure says stored=unchecked whenever anything is stored: with no seed named, "yes" would vouch for a
 * record nobody compared (R6 holds this).
 */
'use strict';
const { waitFor } = require('./wait-for.js');

const KEY = 'little-log-v1';
const STEPS = ['Starting', 'Loading', 'Almost ready', 'Ready'];   // the splash's own names (app/index.html)

class BootFailure extends Error {
  constructor(message) { super(message); this.name = 'BootFailure'; }
}

const pid = (p) => (p ? String(p.id || '(no id)') : null);
const ids = (bs) => (Array.isArray(bs) ? bs.map((b) => b && b.id) : []);

/* Runs in the page, so it is self-contained. The three parts of "booted", and what else was there.
   want: { preg, babies } the seed's ids, null for "whatever storage holds", false for "do not check". */
function look(key, steps, want) {
  var d = document, LL = window.LL, S = window.__cubbySplash;
  var doc = performance.timeOrigin;   // each document has its own
  var pid = function (p) { return p ? String(p.id || '(no id)') : null; };
  var ids = function (bs) { return Array.isArray(bs) ? bs.map(function (b) { return b && b.id; }) : []; };
  var has = function (all, some) { return some.every(function (id) { return all.indexOf(id) >= 0; }); };
  var sp = d.getElementById('cubbySplash'), ov = d.getElementById('llAuthOv');
  var raw = null; try { raw = localStorage.getItem(key); } catch (e) {}
  var kept = null; try { kept = raw ? JSON.parse(raw) : null; } catch (e) { kept = null; }
  var keptPreg = pid(kept && kept.pregnancy), keptBabies = ids(kept && kept.babies);
  var onboard = new URLSearchParams(location.search).get('e2e') === 'onboard';
  var check = onboard ? false : want;   // the onboard boot empties babies and pregnancy on purpose
  var target = check === false ? null : (check || { preg: keptPreg, babies: keptBabies });
  var st; try { st = state; } catch (e) { st = undefined; }   // the app's own top-level binding
  var stepN = (S && S.steps && S.steps.length) ? S.steps[S.steps.length - 1][1] : 0;
  return {
    doc: doc,
    ll: !!LL, llAuth: !!(LL && LL.auth), e2e: !!(LL && LL.role), onboard: onboard,
    cover: ov ? (ov.classList.contains('ll-booting') ? 'boot cover' : ov.querySelector('.conn-card') ? 'connection card' : 'a screen') : null,
    connCard: !!d.querySelector('.conn-card'),
    splash: sp ? (sp.classList.contains('sp-failed') ? 'failure card' : 'up') : null,
    step: stepN + ' "' + steps[stepN] + '"',
    sw: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
    // { seed: false } names no record, so whatever is stored is neither hers nor another's: unchecked, never yes
    stored: !raw ? 'no' : want === false ? 'unchecked' : (!want || (keptPreg === want.preg && has(keptBabies, want.babies))) ? 'yes' : 'other',
    keptPreg: keptPreg, keptBabies: keptBabies, target: target,
    hasState: st !== undefined,
    statePreg: st ? pid(st.pregnancy) : undefined, stateBabies: ids(st && st.babies),
    landed: check === false || (!!st && pid(st.pregnancy) === target.preg && has(ids(st.babies), target.babies)),
  };
}

/* The three conditions, each held by a case in test/boot-wait.test.js (R6, R5, R4). Nothing else decides it. */
const booted = (p, prev) => p.doc !== prev && p.e2e && p.landed;

/* Which of the three never came true, in boot's order, each with the earliest reason look() can see. */
function missing(p, prev) {
  const m = [];
  if (p.doc === prev) m.push('a new document (this is the one the last ready() saw: did the navigation happen?)');
  // firebase-init.js sets LL only after its SDK guard, so a missing SDK file leaves no LL at all.
  if (!p.e2e) m.push('the e2e boot (window.LL.role unset: ' + (!p.ll
    ? 'firebase-init.js did not finish, there is no window.LL: ' + (p.connCard ? 'a Firebase SDK file did not load, so it put up the connection card' : 'it, or a Firebase SDK file, did not load or run')
    : !p.llAuth ? 'firebase-init.js did not finish, window.LL has no auth'
    : 'store-firebase.js did not load, or stopped before it') + ')');
  if (!p.landed) m.push(!p.hasState ? 'the seed in state (there is no state: the inline app script never ran)'
    : 'the seed in state (pregnancy ' + p.target.preg + ' wanted, state.pregnancy ' + p.statePreg
    + (p.target.babies.length ? '; babies ' + p.target.babies.join(',') + ' wanted, state has ' + (p.stateBabies.join(',') || 'none') : '') + ')');
  return m;
}

function bootWatch(page, opts) {
  const timeout = (opts && opts.timeout) || 20000;
  let loads = [], errors = [], prev = null;
  const name = (u) => { try { return new URL(u).pathname.replace(/^\//, ''); } catch (e) { return String(u); } };
  page.on('requestfailed', (r) => {
    const t = r.resourceType();
    if (t === 'script' || t === 'document') loads.push(name(r.url()) + ' (' + ((r.failure() && r.failure().errorText) || 'failed') + ')');
  });
  page.on('response', (r) => {
    const t = r.request().resourceType();
    if ((t === 'script' || t === 'document') && r.status() >= 400) loads.push(name(r.url()) + ' (HTTP ' + r.status() + ')');
  });
  page.on('pageerror', (e) => errors.push('page error: ' + String((e && e.message) || e).split('\n')[0].slice(0, 160)));
  page.on('console', (m) => {   // a failed load is already in `loads`, by name
    if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push('console: ' + m.text().split('\n')[0].slice(0, 160));
  });

  async function ready(label, o) {
    const limit = (o && o.timeout) || timeout;
    const s = o && o.seed;
    const want = s === false ? false : s ? { preg: pid(s.pregnancy), babies: ids(s.babies) } : null;
    let last = null;
    const w = await waitFor(async () => {
      last = await page.evaluate(look, KEY, STEPS, want);
      return booted(last, prev) ? last : false;
    }, { timeout: limit, every: 50 });
    const seenLoads = loads, seenErrors = errors;
    loads = []; errors = [];
    if (w.ok) { prev = w.value.doc; return w.value; }
    const p = last;
    const head = 'BOOT FAILURE after ' + label + ': the app did not boot' + (want === false ? '' : ' with its seed')
      + ' within ' + Math.round(limit / 100) / 10 + ' s';   // 1500 ms is "1.5 s", never "2 s"
    if (!p) throw new BootFailure(head + '\n         the page never answered: ' + (w.error || 'no reply'));
    const there = [
      'failed script loads: ' + (seenLoads.length ? seenLoads.join(', ') : 'none heard'),
      'LL ' + (p.ll ? 'yes' : 'no') + ', LL.auth ' + (p.llAuth ? 'yes' : 'no') + ', e2e boot ' + (p.e2e ? 'reached' : 'not reached')
        + (p.connCard ? ', connection card up' : ''),
      'splash ' + (p.splash ? p.splash + ' at step ' + p.step : 'gone (last step ' + p.step + ')'),
      'boot cover ' + (p.cover || 'gone'),
      'service worker ' + (p.sw ? 'on' : 'off'),
      'stored=' + p.stored + (p.stored === 'no' ? ' (nothing under ' + KEY + ')'
        : ' (pregnancy ' + p.keptPreg + ', babies ' + (p.keptBabies.join(',') || 'none') + ')'),
      'state.pregnancy ' + (p.hasState ? p.statePreg : '(no state)') + (p.onboard ? ' (?e2e=onboard: the seed is not checked there)' : ''),
    ];
    throw new BootFailure(head
      + '\n         missing: ' + (missing(p, prev).join('; ') || '(nothing: it booted as the time ran out)')
      + '\n         there:   ' + there.join('; ')
      + (seenErrors.length ? '\n         errors:  ' + seenErrors.slice(0, 3).join(' | ') : ''));
  }
  return { ready };
}

module.exports = { bootWatch, BootFailure };
