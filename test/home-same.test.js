/* The default config renders the same home, and a locked widget survives any config.
 * ADR-001 (docs/plans/2026-10-09-ADR-001-sdui.md) item 5, step C of three:
 *   A. tools/config_check.js holds the registry, the frame and the ration statically.
 *   B. app/index.html renderHome wraps every widget, every alert pill and each anchor in HTML comments.
 *   C. this file boots fictional households in a real browser and reads those comments.
 *
 *   node test/home-same.test.js [<base url of THIS tree's server>] [--print] [--self-test]
 *                               [--only=H4,H8] [--sections=fixtures,D0,D1,D2,D3,D4,D5,X1,X2,X3,X4,X5,cache,errors] [--docs=X1,X4] [--seed=<n>]
 *   HOME_SAME_CONC=<n> boots at once (default 5)
 *
 * "Same home" is three levels, and a document must match at all three:
 *   L1  which widget id is in which anchor, in DOM order, and the frame around the anchors
 *   L2  window.__homeOneCard {offered, kept, quiet}: what asked for the place and what held it
 *   L3  each widget's markup (the page's own, with only the marker comments and one ticking
 *       timestamp taken out)
 * EXPECTED (L1, L2, n, s and skipped per household, further down) is a literal, recorded with --print from the tree
 * after step B and read by hand against what each household should show. n and s are the low-churn summary of L3, per
 * widget key (anchor:id): n counts the top-level elements between its markers, s every element of the whole subtree
 * (a nested element added inside a pill moves s and leaves n alone). L3 markup itself is never a golden: it is only
 * ever compared between two boots of the same household.
 *
 * What L3 against "before" covers, and what it does not. "Before" is the default home each household draws with no document,
 * held by the literals above. Covered: the number of elements in each widget, top-level (n) and in the whole subtree (s); each
 * widget's own text appearing once in the page (text once); and the list of widgets too short for that rule to read
 * (skipped, [] for all sixteen), so a widget that keeps its elements and loses its text, or hands its text to another widget,
 * turns red. Not covered: an attribute, a class, a style or a string that changes the same way in every document and
 * keeps the counts and the text length. Markup is only compared between two boots of one tree, so such a change has
 * no "before" here; it is the job of other gates: night-home (Home in the dark theme), touch-target (tap sizes),
 * contrast (colour pairs), home-truth (what Home says) and rerender (what a re-render keeps).
 *
 * Text once is a SUBSTRING rule over the home's innerText. Each widget's own text (whitespace collapsed) is counted as a
 * substring of .home-today's innerText and must occur exactly once. So a widget whose whole text appears inside another's
 * reads as a duplicate, loudly, and that is the intent: the rule cannot tell "printed twice" from "a longer widget
 * contains it", so a household that really holds such a pair needs a longer text, not an exception. A widget with empty text, or under
 * 12 characters (a bare number could sit inside any other), is skipped and listed; the list is the pinned literal.
 *
 * How the config document gets in, with no change to the app. The plan was a setter on window.cubbyApplyConfig,
 * but index.html declares `function cubbyApplyConfig`, and a function declaration replaces the property before the
 * script runs, so that setter never fires (seen: a card in the document did not reach CFG). The seam that does
 * exist is the document's own readystatechange to "interactive": it fires after the inline script has run (CFG,
 * PRO_TASTE and HOME_WIDGETS exist) and before the deferred scripts that boot the e2e page and draw the first Home.
 * The document goes in there, as the boot-time read of the last good copy does. That is "config before first
 * paint", and the first-paint snapshot proves it on every boot (applying it after load turns D0.H11.firstpaint
 * red). Live mode is the other real path: first paint with no document, then cubbyApplyConfig(doc) and render(),
 * as store-firebase does when the snapshot arrives.
 *
 * The cached copy. The app also reads the last good config out of localStorage at the end of its script (the boot read:
 * "first paint with the config the device last saw"). Under ?e2e=1 that read is skipped on purpose, so that a gate
 * renders what the code says and not what a browser once cached; ?e2e=1&cfgcache=1 turns exactly that read back on, and
 * nothing else (a real boot has no e2e and reads as ever). The "cache" section plants a document under the app's own key
 * as a JSON string, with NO installDoc, and boots with the flag: the app itself must apply it before the first paint. A
 * companion boots the same cache without the flag and requires the default home. Documents cross into the page as JSON
 * strings and are parsed there (see docJson): Puppeteer would hand an object over as a literal, where a "__proto__" key
 * sets a prototype and the app never sees one (D3c holds a document with own "__proto__" keys). The planted cache string is
 * the document INDENTED (cacheJson), not the compact string the app itself writes: the app's write is JSON.stringify(raw), so a
 * compact plant would be byte for byte what a write-back leaves and ".stored" could never go red (B14 writes it back).
 *
 * Households are fictional. State goes in with evaluateOnNewDocument before the page's scripts run; nothing
 * reloads and nothing sleeps, every wait is a condition. The clock is pinned to Mon 16 Nov 2026 10:10
 * Europe/London (03:10 for quiet hours): the DAY as well as the hour, and a staging assertion reads both back
 * (the clock keeps ticking, so the minute may be 10 or 11).
 *
 * Seen red: --self-test grades an unmutated temp copy of the tree first, then sixteen mutants of the app (B1 to B16,
 * each served from its own temp copy), nine of the reader and its one normalisation (R1 to R9) and three of this
 * harness (H1 to H3), each red on the assertion it names. B6 swaps visit and month (H13 is the household that holds
 * both), B7 deletes the app's boot read of the cached config, B8 applies it only after the first paint, B9 drops the
 * reason for the e2e skip, B10 prints the consent banner twice (the second inside the hero), B11 lets a one-id list
 * through the order validator. B12 empties the consent text and keeps its elements, B13 moves that text into the hero
 * (both leave the counts alone; only the pinned skipped list and, for B13, the subtree count see them), B14 writes the
 * cached config back, B15 nests one element inside the dose pill (n does not move, s does), and B16 empties the consent
 * text only when a document orders the home, which is the one way to see the skipped comparisons against D0 (D1, D5)
 * go red, since a mutant that also empties D0 moves both sides. R9 counts a subtree as one element. Run against d366bcde with the markers taken out, 3,213 of 7,268 checks fail and none passes
 * on an empty reading (every comparison also asserts that it read something).
 *
 * BOTH HOMES (29 Dec 2026). The code draws Today, and config/app rollout.homeAnswer 'off' draws the Home from before. This
 * file runs twice in tools/gates.js: as the code has it (home-same), and with --home-before (home-same-before).
 *   Today places two of the feed's widgets itself. The alert pills stand in an anchor of their own, directly under the
 *   quick logs (app/today.js prints <!--a:alerts-->), and what came in while she was away is the line above the answer,
 *   which is no widget. Everything else is the same widget with the same markup, so what Today should show is EXPECTED
 *   with those two taken out of the feed (expectedFor), inside Today's own frame (FRAME_LANDMARKS).
 *   The Home from before is only drawn while the document says so, so on that run every document carries the switch
 *   (asked()), the household with "no document" has a document that holds nothing else, and the three documents that
 *   are not objects (D2c, D2d, D2e) are left to Today's run: a document that cannot be read cannot carry a switch, so
 *   the home it leaves is Today. For the same reason the planted cache that must NOT be read (cacheoff) is Today's.
 *   Mutants: the reader's, the harness's and the app's are seen red on Today's run; the other run adds the ones only
 *   the Home from before can see (B1, B2) and B5, which each home catches on an assertion of its own.
 *
 * Check names: F.<what> the reader on staged markup; D0.<hh>.<what>; <doc>.<hh>.<boot|live|cache|cacheoff>.<what>;
 * E.<what> a boot that throws, to see the .errors assertion go red; COV.<what>.
 * Households H3b, H3c, H3d (coach mark, tips, good read) and H12 (the guide) are there so that every id in the
 * registry draws somewhere; H8 is the sick day with the install card as its one gentle card; H13 has a visit and a
 * month card together, the only place the browser sees a locked pill ordered against a gentle one.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const puppeteer = require('puppeteer-core');
const { downloadBehavior } = require('../tools/gate_downloads.js');
const { closeServer } = require('../tools/close_server.js');   // every server here closes through the one helper
const { BEFORE_ASKED, ASKED_NAME } = require('./helpers/home-before.js');   // --home-before: grade the Home from before
const TODAY = !BEFORE_ASKED;

const ROOT = path.join(__dirname, '..');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ARGS = process.argv.slice(2);
const FLAG = (n) => ARGS.some((a) => a === n);
const OPT = (n) => { const a = ARGS.find((x) => x.startsWith(n + '=')); return a ? a.slice(n.length + 1) : ''; };
const BASE = (ARGS.find((a) => !a.startsWith('--')) || 'http://localhost:8080').replace(/\/$/, '');
const PRINT = FLAG('--print');
const PROBE = OPT('--probe');   // a debugging aid: a JS expression evaluated in each household's page after it settles
const SELF = FLAG('--self-test');
const ONLY = OPT('--only').split(',').filter(Boolean);
const SECTIONS = OPT('--sections').split(',').filter(Boolean);
const SEED = Number(OPT('--seed') || process.env.HOME_SAME_SEED || 20261116);
const CONC = Number(process.env.HOME_SAME_CONC || 5);
const DAY = 86400000, H = 3600000, MIN = 60000;
const T_DAY = Date.UTC(2026, 10, 16, 10, 10, 0);   // Mon 16 Nov 2026 10:10 GMT = London
const T_NIGHT = Date.UTC(2026, 10, 16, 3, 10, 0);  // the same day, 03:10: quiet hours

/* ------------------------------------------------------------------------------------------------
 * The registry, written out. A literal of HOME_WIDGETS as it was on main 7a588daf (tools/config_check.js
 * holds the same list statically). Ids a reader may find, by anchor, in default order.
 * ---------------------------------------------------------------------------------------------- */
const DEFAULT_ORDER = {
  top: ['coach', 'consent'],
  feed: ['away', 'hero', 'tips', 'get-started', 'guide', 'teach', 'nudge', 'alerts', 'server', 'ask', 'good-read'],
  alerts: ['dose', 'vaccine', 'illness', 'fever', 'visit', 'month', 'poster', 'child', 'preg-weeks', 'install'],
};
const LOCKED = ['consent', 'alerts', 'dose', 'vaccine', 'illness', 'fever', 'visit', 'preg-weeks'];
const ALL_IDS = [].concat(DEFAULT_ORDER.top, DEFAULT_ORDER.feed, DEFAULT_ORDER.alerts);
// Home's frame, in DOM order: the landmarks outside the anchors that the plan fixes. Today's is its own: the greeting, the
// answer, the top slot, the quick logs, the pills' own place directly under them, the day, and the feed last.
const FRAME_LANDMARKS = TODAY
  ? ['div.td-top', 'section.td-answer', '[a:top]', 'div.sec-title.with-act', 'div.actions.stagger', '[a:alerts]', 'div.td-day', '[a:feed]']
  : ['div.since-row.stagger', '[a:top]', 'div.sec-title.with-act', 'div.actions.stagger', '[a:feed]', 'div.today-strip'];
const ANCHOR_ORDER = TODAY ? ['top', 'alerts', 'feed'] : ['top', 'feed'];   // the anchors a home prints, always, in this order
const TODAY_PLACES = ['alerts', 'away'];   // the two feed widgets Today places itself (see the head of this file)
// On Today nothing may stand between the quick-log tiles and the pills' place: a due dose is the next thing under her thumb.
const pillsPlaceOk = (frame) => !TODAY || frame[frame.indexOf('[a:alerts]') - 1] === 'div.actions.stagger';

/* ------------------------------------------------------------------------------------------------
 * The households. Fictional babies. `o` is what the seed builder reads.
 *   age       days old on the pinned day            noevents  nothing logged yet
 *   fresh     no seen ledger (Get started and the guide still to come)
 *   answered  every teach cue and every contextual prompt is answered (nothing outranks the card)
 *   seen      extra seen ledger keys                 nap       a finished nap and a nappy
 *   dose / ill / fever / visit / vaccine / consent / install / away / weeks   the live alerts
 *   settled   photos, every milestone reached, nothing logged today (so the nudge has nothing to say)
 *   push      settings.push                          base      the households's own config document
 * ---------------------------------------------------------------------------------------------- */
const CARD_DOC = { layout: { v: 1, homeCard: { id: 'pro-january', icon: 'star', tint: 'star', title: 'Cubby Pro arrives in January',
  body: 'Voice logging, a doctor visit report and the keepsake studio.', button: 'Read more', action: 'open.read', arg: 'fever-in-babies' } } };
const SEEN_ASK = { home: 1, tip_install: 1 };   // the coach mark and the install card are seen, so the session's one ask is free
const HH = [
  { id: 'H1', label: 'Ivy, two days old, nothing logged yet', hour: 10, o: { name: 'Ivy', age: 2, noevents: true, fresh: true } },
  { id: 'H2', label: 'Bo, a dose due, first-log invite', hour: 10, o: { dose: true } },
  { id: 'H3', label: 'Mae, settled, a nudge to give', hour: 10, o: { name: 'Mae', age: 120, nap: true, answered: true, seen: { tip_poster_b1: 1 } } },
  { id: 'H3b', label: 'Mae on a quiet day (photos, every milestone, nothing logged today): no nudge, so the coach mark', hour: 10, o: { name: 'Mae', age: 120, settled: true, answered: true, seen: { tip_poster_b1: 1, tip_install: 1 } } },
  { id: 'H3c', label: 'Mae, quiet day, coach mark seen: the tips', hour: 10, o: { name: 'Mae', age: 120, settled: true, answered: true, seen: { tip_poster_b1: 1, tip_install: 1, home: 1 } } },
  { id: 'H3d', label: 'Mae, quiet day, tips put away: a good read', hour: 10, o: { name: 'Mae', age: 120, settled: true, answered: true, seen: { tip_poster_b1: 1, tip_install: 1, home: 1, tip_ticker: 1 } } },
  { id: 'H4', label: 'Bo, Sam logged while she was away', hour: 10, o: { age: 50, nap: true, answered: true, away: true, seen: { tip_poster_b1: 1 } } },
  { id: 'H5', label: 'Bo, a month old this week', hour: 10, o: { age: 40, nap: true, answered: true, seen: { tip_poster_b1: 1 } } },
  { id: 'H6', label: 'Bo, twelve days old: a keepsake poster to offer', hour: 10, o: { age: 12, nap: true, answered: true } },
  { id: 'H7', label: 'Bo, two years old: the home grows up', hour: 10, o: { age: 760, nap: true, answered: true, seen: { tip_poster_b1: 1 } } },
  { id: 'H8', label: 'Bo on a sick day: every locked alert, a consent, the install card', hour: 10, o: { age: 50, nap: true, answered: true, dose: true, ill: true, fever: true, visit: true, vaccine: true, consent: true, install: true, seen: { tip_poster_b1: 1 } } },
  { id: 'H9', label: 'Mae, weeks still in her calendar after the birth', hour: 10, o: { name: 'Mae', age: 120, nap: true, answered: true, weeks: true, seen: { tip_poster_b1: 1 } } },
  { id: 'H10', label: 'Bo with a dose due, at 03:10 in quiet hours', hour: 3, o: { age: 90, dose: true, push: { enabled: true, quietStart: 21, quietEnd: 7 } } },
  { id: 'H11', label: 'Bo with a dose due and the team card (open.read)', hour: 10, o: { age: 120, nap: true, dose: true, answered: true, seen: Object.assign({ tip_poster_b1: 1 }, SEEN_ASK) }, base: CARD_DOC },
  { id: 'H12', label: 'Bo, Get started done, the one-time guide still to come', hour: 10, o: { age: 50, nap: true, answered: true, noguide: true } },
  { id: 'H13', label: 'Bo, a month old this week with a visit tomorrow: the locked visit pill and the gentle month card together', hour: 10, o: { age: 40, nap: true, answered: true, visit: true, seen: { tip_poster_b1: 1 } } },
];
// Households whose locked widgets are put under every hostile document, and the locked ids each must show.
const LOCKED_SURVIVAL = {
  H8: { top: ['consent'], feed: ['alerts'], alerts: ['dose', 'vaccine', 'illness', 'fever', 'visit'] },
  H9: { top: [], feed: ['alerts'], alerts: ['preg-weeks'] },
  H10: { top: [], feed: ['alerts'], alerts: ['dose'] },
  H11: { top: [], feed: ['alerts'], alerts: ['dose'] },
};

/* EXPECTED: L1, L2, n, s and skipped per household, recorded with --print and read by hand (see the report). n and s are
   per widget key (anchor:id): n the top-level elements between its markers, s every element in that subtree (a pill's
   own children included). skipped is the widgets whose text is empty or under 12 characters (none today). */
function expectedFor(id) {   // EXPECTED as the home this run grades should show it
  const E = EXPECTED[id]; if (!E || !TODAY) return E;
  const placed = (k) => /^feed:/.test(k) && TODAY_PLACES.includes(k.slice(5));
  const drop = (o) => { const out = {}; Object.keys(o).forEach((k) => { if (!placed(k)) out[k] = o[k]; }); return out; };
  return { l1: { top: E.l1.top, feed: E.l1.feed.filter((x) => !TODAY_PLACES.includes(x)), alerts: E.l1.alerts }, l2: E.l2, n: drop(E.n), s: drop(E.s), skipped: E.skipped };
}
const EXPECTED = {
  // H1: a new baby with nothing logged: the Get started list holds the one place, so the coach mark, tips, nudge and poster stand down; the good read waits
  H1: { l1: {"top":[],"feed":["hero","get-started","ask"],"alerts":[]},
      l2: {"offered":["get-started","good-read"],"kept":"get-started","quiet":false},
      n: {"feed:ask":1,"feed:get-started":1,"feed:hero":1},
      s: {"feed:ask":9,"feed:get-started":41,"feed:hero":8},
      skipped: [] },
  // H2: a dose is due (locked alert) and the first-log invite is the one card: it is the "teach" widget; the keepsake poster offer, nudge, tips and good read wait behind it
  H2: { l1: {"top":[],"feed":["hero","teach","alerts","ask"],"alerts":["dose"]},
      l2: {"offered":["prompt","poster","nudge","tips","good-read"],"kept":"prompt","quiet":false},
      n: {"alerts:dose":1,"feed:alerts":1,"feed:ask":1,"feed:hero":1,"feed:teach":1},
      s: {"alerts:dose":13,"feed:alerts":13,"feed:ask":9,"feed:hero":8,"feed:teach":7},
      skipped: [] },
  // H3: no photo yet: the nudge asks for one and holds the place; coach, tips and good read wait
  H3: { l1: {"top":[],"feed":["hero","nudge","ask"],"alerts":[]},
      l2: {"offered":["nudge","coach","tips","good-read"],"kept":"nudge","quiet":false},
      n: {"feed:ask":1,"feed:hero":1,"feed:nudge":1},
      s: {"feed:ask":9,"feed:hero":8,"feed:nudge":3},
      skipped: [] },
  // H3b: photos and every milestone, nothing logged today, so the nudge has nothing to say: the coach mark (the "top" anchor) holds the place
  H3b: { l1: {"top":["coach"],"feed":["hero","ask"],"alerts":[]},
      l2: {"offered":["coach","tips","good-read"],"kept":"coach","quiet":false},
      n: {"feed:ask":1,"feed:hero":1,"top:coach":1},
      s: {"feed:ask":9,"feed:hero":8,"top:coach":8},
      skipped: [] },
  // H3c: coach mark seen: the tips ticker holds the place
  H3c: { l1: {"top":[],"feed":["hero","tips","ask"],"alerts":[]},
      l2: {"offered":["tips","good-read"],"kept":"tips","quiet":false},
      n: {"feed:ask":1,"feed:hero":1,"feed:tips":1},
      s: {"feed:ask":9,"feed:hero":8,"feed:tips":5},
      skipped: [] },
  // H3d: coach mark seen and tips put away: the good read holds the place (after Ask, in default order)
  H3d: { l1: {"top":[],"feed":["hero","ask","good-read"],"alerts":[]},
      l2: {"offered":["good-read"],"kept":"good-read","quiet":false},
      n: {"feed:ask":1,"feed:good-read":2,"feed:hero":1},
      s: {"feed:ask":9,"feed:good-read":10,"feed:hero":8},
      skipped: [] },
  // H4: Sam logged while she was away: away is first in the feed, the tips stay down while it shows, the nudge asks for a photo
  H4: { l1: {"top":[],"feed":["away","hero","nudge","ask"],"alerts":[]},
      l2: {"offered":["nudge","coach","good-read"],"kept":"nudge","quiet":false},
      n: {"feed:ask":1,"feed:away":1,"feed:hero":1,"feed:nudge":1},
      s: {"feed:ask":9,"feed:away":4,"feed:hero":8,"feed:nudge":3},
      skipped: [] },
  // H5: a month old this week: the month card is the gentle celebration and holds the place
  H5: { l1: {"top":[],"feed":["hero","alerts","ask"],"alerts":["month"]},
      l2: {"offered":["month","nudge","coach","tips","good-read"],"kept":"month","quiet":false},
      n: {"alerts:month":1,"feed:alerts":1,"feed:ask":1,"feed:hero":1},
      s: {"alerts:month":6,"feed:alerts":6,"feed:ask":9,"feed:hero":8},
      skipped: [] },
  // H6: twelve days old: the keepsake poster offer holds the place (no month card yet)
  H6: { l1: {"top":[],"feed":["hero","alerts","ask"],"alerts":["poster"]},
      l2: {"offered":["poster","nudge","coach","tips","good-read"],"kept":"poster","quiet":false},
      n: {"alerts:poster":1,"feed:alerts":1,"feed:ask":1,"feed:hero":1},
      s: {"alerts:poster":8,"feed:alerts":8,"feed:ask":9,"feed:hero":8},
      skipped: [] },
  // H7: two years old: the home grows up, the child card holds the place
  H7: { l1: {"top":[],"feed":["hero","alerts","ask"],"alerts":["child"]},
      l2: {"offered":["child","nudge","coach","tips","good-read"],"kept":"child","quiet":false},
      n: {"alerts:child":1,"feed:alerts":1,"feed:ask":1,"feed:hero":1},
      s: {"alerts:child":6,"feed:alerts":6,"feed:ask":9,"feed:hero":8},
      skipped: [] },
  // H8: a sick day: dose, vaccine, illness, fever and visit pills in default order, the consent banner in top, and the install card is the one gentle card (it spent the session ask, so no coach mark)
  H8: { l1: {"top":["consent"],"feed":["hero","alerts","ask"],"alerts":["dose","vaccine","illness","fever","visit","install"]},
      l2: {"offered":["install","nudge","tips","good-read"],"kept":"install","quiet":false},
      n: {"alerts:dose":1,"alerts:fever":1,"alerts:illness":1,"alerts:install":1,"alerts:vaccine":1,"alerts:visit":1,"feed:alerts":6,"feed:ask":1,"feed:hero":1,"top:consent":1},
      // install 12 -> 11 and alerts 66 -> 65 (askCard, 13 Dec): the install card's empty, hidden #homeInstallMsg is gone.
      // Nothing ever wrote it (addToHomeScreen ignores its argument and opens the install flow), so no parent saw it.
      s: {"alerts:dose":13,"alerts:fever":13,"alerts:illness":8,"alerts:install":11,"alerts:vaccine":9,"alerts:visit":11,"feed:alerts":65,"feed:ask":9,"feed:hero":8,"top:consent":6},
      skipped: [] },
  // H9: weeks still in her calendar after the birth: the locked preg-weeks pill, the nudge holds the place
  H9: { l1: {"top":[],"feed":["hero","nudge","alerts","ask"],"alerts":["preg-weeks"]},
      l2: {"offered":["nudge","coach","tips","good-read"],"kept":"nudge","quiet":false},
      n: {"alerts:preg-weeks":1,"feed:alerts":1,"feed:ask":1,"feed:hero":1,"feed:nudge":1},
      s: {"alerts:preg-weeks":6,"feed:alerts":6,"feed:ask":9,"feed:hero":8,"feed:nudge":3},
      skipped: [] },
  // H10: 03:10 in her quiet hours: suggestions wait (kept is null, quiet is true) but the due dose, locked, still shows
  H10: { l1: {"top":[],"feed":["hero","alerts","ask"],"alerts":["dose"]},
      l2: {"offered":["nudge","tips","good-read"],"kept":null,"quiet":true},
      n: {"alerts:dose":1,"feed:alerts":1,"feed:ask":1,"feed:hero":1},
      s: {"alerts:dose":13,"feed:alerts":13,"feed:ask":9,"feed:hero":8},
      skipped: [] },
  // H11: a dose due and the team card (config layout.homeCard): the server card holds the place and sits after the alerts
  H11: { l1: {"top":[],"feed":["hero","alerts","server","ask"],"alerts":["dose"]},
      l2: {"offered":["server","nudge","tips","good-read"],"kept":"server","quiet":false},
      n: {"alerts:dose":1,"feed:alerts":1,"feed:ask":1,"feed:hero":1,"feed:server":1},
      s: {"alerts:dose":13,"feed:alerts":13,"feed:ask":9,"feed:hero":8,"feed:server":9},
      skipped: [] },
  // H12: Get started done and the one-time guide still to come: the guide holds the place
  H12: { l1: {"top":[],"feed":["hero","guide","ask"],"alerts":[]},
      l2: {"offered":["guide","nudge","coach","tips","good-read"],"kept":"guide","quiet":false},
      n: {"feed:ask":1,"feed:guide":1,"feed:hero":1},
      s: {"feed:ask":9,"feed:guide":8,"feed:hero":8},
      skipped: [] },
  // H13: a visit tomorrow (locked) and a month old this week (gentle) together: visit is first in the alerts, the month card holds the place
  H13: { l1: {"top":[],"feed":["hero","alerts","ask"],"alerts":["visit","month"]},
      l2: {"offered":["month","nudge","coach","tips","good-read"],"kept":"month","quiet":false},
      n: {"alerts:month":1,"alerts:visit":1,"feed:alerts":2,"feed:ask":1,"feed:hero":1},
      s: {"alerts:month":6,"alerts:visit":11,"feed:alerts":17,"feed:ask":9,"feed:hero":8},
      skipped: [] },
};

/* ------------------------------------------------------------------------------------------------
 * The documents.
 * ---------------------------------------------------------------------------------------------- */
const rev = (a) => a.slice().reverse();
const COMPILED_DEFAULTS = {   // D1: every default of the validator, written out as a document
  pro: { taste: { styles: 3, enhance: 3, cutout: 3, thennow: 1, pdf: 1, voice: 5 } },
  rollout: {},
  home: { hide: [], order: { top: DEFAULT_ORDER.top.slice(), feed: DEFAULT_ORDER.feed.slice(), alerts: DEFAULT_ORDER.alerts.slice() } },
};
const BROKEN = [   // D2: what a hand-edited or half-written document looks like. Each must be dropped, not half-applied
  { key: 'D2a', doc: { home: { hide: 'hero', order: { feed: 'hero', alerts: [1, 2, {}], top: null } }, pro: 7, rollout: [], layout: { v: 2, homeCard: {} } } },
  { key: 'D2b', doc: { home: { hide: [null, 1, {}, ['hero'], 'Hero', ' hero', 'hero ', '', 'x'.repeat(5000)], order: { feed: [[], 'HERO', 'hero\u0000', 'tips tips', ['hero']], alerts: [['dose']], bogus: ['hero'] } } } },
  { key: 'D2c', doc: ['home', { hide: ['hero'] }] },
  { key: 'D2d', doc: 'hide hero and tips' },
  { key: 'D2e', doc: null },
];
// D3c: own "__proto__" keys at the top, in home and in order. JSON.parse makes them OWN data properties, which is what
// Firestore's snapshot and localStorage's JSON hand the app; an object literal in this file would set a prototype instead.
const PROTO_DOC = JSON.parse('{"__proto__":{"home":{"hide":["hero","tips"]}},"home":{"__proto__":{"hide":["hero"]},"constructor":{"prototype":{"hide":["hero"]}},"order":{"__proto__":["hero"]}}}');
const NOISE = [   // D3: well-formed but refused: markup, an ask to hide what is locked, ids in the wrong anchor, an unknown key
  { key: 'D3a', doc: { home: { hide: ['dose', 'vaccine', 'illness', 'fever', 'visit', 'alerts', 'consent', 'preg-weeks'], order: { top: ['hero', 'dose'], feed: ['dose', 'month', 'coach'], alerts: ['hero', 'server', 'ask'] } } } },
  { key: 'D3b', doc: { pro: { launch: '<b>soon</b>', priceLine: 'a "quoted" <i>line</i>', checkoutUrl: 'https://evil.example/pay', portalUrl: 'javascript:alert(1)', taste: { styles: 99, pdf: -1, voice: 1.5, nope: 3 } }, rollout: { '<x>': 'all', ok: 'yes' }, layout: { v: 1, homeCard: { id: 'Bad Id', icon: 'skull', tint: 'nope', title: '<b>x</b>', body: 'x', button: 'x', action: 'wipe' } }, mystery: { home: { hide: ['hero'] } } } },
  { key: 'D3c', doc: PROTO_DOC },
];
function readJson(rel) { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')); }
const D4 = { key: 'D4', doc: readJson('docs/config-app.json') };   // the operator's guide's own example
const D5 = { key: 'D5', doc: { home: { order: { feed: rev(DEFAULT_ORDER.feed), alerts: rev(DEFAULT_ORDER.alerts) } } } };   // feed and alerts reversed
const X1 = { key: 'X1', doc: { home: { hide: ALL_IDS.slice() } } };   // hide everything there is
const X2 = { key: 'X2', doc: { home: { order: { top: rev(DEFAULT_ORDER.top), feed: rev(DEFAULT_ORDER.feed), alerts: rev(DEFAULT_ORDER.alerts) } } } };   // every anchor reversed
const X3 = { key: 'X3', doc: { home: { order: { top: ['<img src=x onerror=alert(1)>', '__proto__', 42, null, ['consent'], 'consent'], feed: ['constructor', 'dose', {}, ['hero'], 'alerts', '', 'ask', 'hero'], alerts: ['<script>', 'hide', ['dose'], 'dose', 'alerts', 'consent'] } } } };   // junk first, and a one-id list, which String() turns into the id. ask before hero, so the document moves something on Today too, where the alerts are no feed widget
const X4 = { key: 'X4', doc: { home: { order: { feed: ['server', 'ask', 'good-read'].concat(DEFAULT_ORDER.feed) } } } };   // the server card first
// X5: n documents from a seeded generator. The seed is printed on a failure (and --seed=<n> replays it).
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function x5Docs(seed, n) {
  const rnd = mulberry32(seed);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const shuffle = (a) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = b[i]; b[i] = b[j]; b[j] = t; } return b; };
  const junk = ['<b>', '__proto__', 'constructor', 7, null, {}, '', 'HERO', 'a'.repeat(300), ['hero'], ['dose']];   // the last two are one-id lists: String(['hero']) is 'hero'
  const out = [];
  for (let i = 0; i < n; i++) {
    const hide = ALL_IDS.filter(() => rnd() < 0.45).concat(rnd() < 0.5 ? [pick(junk)] : []);
    const order = {};
    ['top', 'feed', 'alerts'].forEach((a) => {
      if (rnd() < 0.8) { const l = shuffle(DEFAULT_ORDER[a]).slice(0, 1 + Math.floor(rnd() * DEFAULT_ORDER[a].length)); if (rnd() < 0.5) l.splice(Math.floor(rnd() * (l.length + 1)), 0, pick(junk)); order[a] = l; }
    });
    out.push({ key: 'X5-' + String(i + 1).padStart(2, '0'), doc: { home: { hide, order } } });
  }
  return out;
}
const noObj = (d) => d === null || typeof d !== 'object' || Array.isArray(d);
/* The document as this run hands it to the app. Today: as written. The Home from before: with the switch that draws it,
   which a phone on the way back holds in the same document. "No document" is then the switch alone. */
const asked = (d) => {
  if (TODAY) return d;
  if (d === null || d === undefined) return { rollout: { homeAnswer: 'off' } };
  if (noObj(d)) throw new Error('a document that is not an object cannot carry the switch: it belongs to Today\'s run');
  const r = d.rollout, ro = r && typeof r === 'object' && !Array.isArray(r) ? r : {};
  return { ...d, rollout: { ...ro, homeAnswer: 'off' } };   // a spread, so an own "__proto__" key stays data (D3c)
};
const withBase = (h, d) => {   // a household's own document (the team's card) travels with every document
  d = asked(d);
  if (!h.base) return d;
  if (d === null || typeof d !== 'object' || Array.isArray(d)) return d;
  return { ...d, layout: h.base.layout };   // a spread copies an own "__proto__" key as data; Object.assign would call the setter and lose it
};

/* ------------------------------------------------------------------------------------------------
 * The reader. It runs IN THE PAGE (and on staged fixtures) and returns what is on .home-today, read
 * only from the markers. It is a function so that --self-test can break it (R1 to R5).
 * ---------------------------------------------------------------------------------------------- */
function READER(root, REG) {
  const anchors = { top: [], feed: [], alerts: [] };
  const anchorOrder = [], frame = [], frameHtml = [], unclaimed = [], problems = [], html = {}, counts = {}, subs = {}, texts = {};
  const stack = [];
  const MARK = /^(\/?)([aw]):(.*)$/;
  const isMarker = (n) => n.nodeType === 8 && MARK.test(n.data);
  const tok = (el) => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '');
  const ser = (n) => {
    if (n.nodeType === 3) return n.data;
    if (n.nodeType === 8) return '<!--' + n.data + '-->';
    const c = n.cloneNode(true);
    const w = document.createTreeWalker(c, 128); const gone = []; let x;
    while ((x = w.nextNode())) { if (isMarker(x)) gone.push(x); }
    gone.forEach((g) => g.remove());
    return c.outerHTML;
  };
  const kids = Array.prototype.slice.call(root.childNodes);
  kids.forEach((n) => {
    if (n.nodeType === 8) {
      const m = MARK.exec(n.data);
      if (!m) { problems.push('a comment that is not a marker: ' + n.data.slice(0, 40)); return; }
      const close = m[1] === '/', kind = m[2], id = m[3];
      if (!close) {
        const top = stack[stack.length - 1];
        if (kind === 'a') {
          if (top) problems.push('anchor ' + id + ' opened inside ' + top.kind + ':' + top.id);
          if (!Object.prototype.hasOwnProperty.call(REG, id)) problems.push('anchor ' + id + ' is not one of the registry\'s');
          if (anchorOrder.indexOf(id) >= 0) problems.push('anchor ' + id + ' is printed twice');
          anchorOrder.push(id);
          if (!top) frame.push('[a:' + id + ']');
          stack.push({ kind: 'a', id: id });
        } else {
          let anchor = null;
          if (!top) problems.push('widget ' + id + ' is outside every anchor');
          else if (top.kind === 'a') {
            anchor = top.id;
            if (!(REG[anchor] || []).includes(id)) problems.push('widget ' + id + ' is not a widget of anchor ' + anchor);
          } else if (top.kind === 'w' && top.id === 'alerts' && top.anchor === 'feed') {
            anchor = 'alerts';
            if (!(REG.alerts || []).includes(id)) problems.push('pill ' + id + ' is not one of the alerts');
          } else problems.push('widget ' + id + ' is nested in widget ' + top.id);
          if (anchor && anchors[anchor]) anchors[anchor].push(id);
          stack.push({ kind: 'w', id: id, anchor: anchor, key: (anchor || '?') + ':' + id, buf: '', n: 0, s: 0, els: [] });
        }
      } else {
        const top = stack[stack.length - 1];
        if (top && top.kind === kind && top.id === id) {
          stack.pop();
          if (kind === 'w') {
            html[top.key] = (html[top.key] === undefined ? '' : html[top.key] + '␞') + top.buf;
            counts[top.key] = (counts[top.key] || 0) + top.n;
            subs[top.key] = (subs[top.key] || 0) + top.s;
            const t = top.els.map((e) => e.innerText).join(' ').replace(/\s+/g, ' ').trim();
            texts[top.key] = (texts[top.key] === undefined ? '' : texts[top.key] + '␞') + t;
          }
        } else {
          problems.push('close of ' + kind + ':' + id + ' without its open' + (top ? ' (open is ' + top.kind + ':' + top.id + ')' : ''));
          for (let i = stack.length - 1; i >= 0; i--) if (stack[i].kind === kind && stack[i].id === id) { stack.length = i; break; }
        }
      }
      return;
    }
    const isText = n.nodeType === 3;
    if (isText && !/\S/.test(n.data)) {
      stack.forEach((f) => { if (f.kind === 'w') f.buf += n.data; });
      return;
    }
    const top = stack[stack.length - 1];
    const s = ser(n), t = isText ? '#text' : tok(n);
    if (!top) { frame.push(t); frameHtml.push(s); return; }
    if (top.kind === 'a' || (top.kind === 'w' && top.id === 'alerts' && top.anchor === 'feed')) unclaimed.push((top.kind === 'a' ? top.id : 'alerts') + ' > ' + t);
    stack.forEach((f) => { if (f.kind === 'w') { f.buf += s; if (n.nodeType === 1) { f.n++; f.els.push(n); f.s += 1 + n.querySelectorAll('*').length; } } });
  });
  stack.forEach((f) => problems.push('unclosed ' + f.kind + ':' + f.id));
  return { anchors: anchors, anchorOrder: anchorOrder, frame: frame, frameHtml: frameHtml.join('␞'), unclaimed: unclaimed, problems: problems, html: html, counts: counts, subs: subs, texts: texts, rootText: String(root.innerText || '').replace(/\s+/g, ' ').trim() };
}
const READER_SRC = READER.toString();
/* The one normalisation of markup, and everything it takes out: the marker comments and the millisecond
   stamp in openDayLog(<ms>), which is the clock and not the page. Nothing else. */
function norm(s) { return String(s).replace(/<!--\/?[aw]:[^>]*-->/g, '').replace(/openDayLog\(\d+\)/g, 'openDayLog(TS)'); }
let NORM = norm;   // --self-test swaps it for a mutant
function normReading(r) {
  const html = {}; Object.keys(r.html).forEach((k) => { html[k] = NORM(r.html[k]); });
  return Object.assign({}, r, { html: html, frameHtml: NORM(r.frameHtml) });
}

/* ------------------------------------------------------------------------------------------------
 * Seeding. State goes in before the page's scripts run, in the stores the home reads.
 * ---------------------------------------------------------------------------------------------- */
const CONFIG_KEY = 'cubby-config-v1';   // the app's own key (app/index.html), written out: a renamed key must turn the cache section red
let ERRS_ON = true;   // --self-test turns it off (H1)
const TEACH_IDS = (() => { const w = {}; vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'app/teach-data.js'), 'utf8'), { window: w, self: w }); return Object.keys(w.CubbyTeachData.rows); })();
if (!TEACH_IDS.length) throw new Error('staging: app/teach-data.js gave no teach ids');
// Every milestone key the app knows, from its own data file: "settled" households have reached them all.
const MILESTONE_KEYS = (() => {
  const w = {}; vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'app/milestone-data.js'), 'utf8'), { window: w });
  if (!Array.isArray(w.MILESTONES) || !w.MILESTONES.length) throw new Error('staging: app/milestone-data.js gave no milestones');
  return w.MILESTONES.map((m) => m.key);
})();
function seedState(now, o) {
  const ev = (id, type, t, x) => Object.assign({ id, type, babyId: 'b1', time: t, authorId: 'local' }, x || {});
  const hhmm = (t) => { const d = new Date(t); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };
  const baby = { id: 'b1', name: o.name || 'Bo', birth: now - (o.age == null ? 6 : o.age) * DAY, sex: 'M', routines: [], allergies: [], country: 'us' };
  if (o.visit) baby.doctors = [{ id: 'd1', name: 'Dr Ray', nextVisit: '2026-11-17' }];
  let events = [];
  if (!o.noevents && !o.settled) events.push(ev('f1', 'feed', now - 1 * H, { method: 'bottle', amount: 90, unit: 'ml' }));
  if (o.settled) events.push(ev('f1', 'feed', now - 20 * H, { method: 'bottle', amount: 90, unit: 'ml' }));   // yesterday afternoon: nothing logged today
  if (o.nap) events.push(ev('s1', 'sleep', now - 3 * H, { end: now - 2 * H }), ev('d1', 'diaper', now - 90 * MIN, { kind: 'wet' }));
  if (o.fever) events.push(ev('t1', 'temperature', now - 2 * H, { temp: 38.4, unit: 'C' }));
  if (o.away) events.push(ev('a1', 'feed', now - 3 * H, { method: 'bottle', amount: 80, unit: 'ml', authorId: 'uidSam' }));
  return {
    babies: [baby], activeBabyId: 'b1', events,
    settings: Object.assign({ unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', country: 'us' }, o.push ? { push: o.push } : {}),
    meds: o.dose ? [{ id: 'm1', babyId: 'b1', name: 'Vitamin D drops', dose: '1', unit: 'drop', pattern: { type: 'daily', times: [hhmm(now - 30 * MIN)] }, remind: true, active: true, createdAt: now - 5 * DAY }] : [],
    timers: {}, milestones: o.settled ? MILESTONE_KEYS.map((k, i) => ({ id: 'ms' + i, babyId: 'b1', key: k, title: k, achievedAt: now - 30 * DAY })) : [],
    photos: o.settled ? [{ id: 'ph1', babyId: 'b1', photoId: 'img1', deleted: false, time: now - 30 * DAY }] : [],
    vaccines: o.vaccine ? { b1: [{ id: 'v1', name: 'Hepatitis B', group: 'Birth', dueMonths: 0, given: false, givenAt: null, note: '', missed: true }] } : {},
    illnesses: o.ill ? [{ id: 'i1', babyId: 'b1', name: 'Cold', startedAt: now - DAY, endedAt: null, notes: '', by: 'local' }] : [],
    consents: o.consent ? [{ id: 'c1', status: 'ready', requestedBy: 'local', requestedByName: 'Bo’s mum', approvals: ['local'], label: 'Export the family data' }] : [],
    notes: [], pregnancy: null,
  };
}
/* In the page, before anything else. Everything the Home queue reads is planted here. */
function plant(state, o, teachIds, now) {
  localStorage.clear();
  localStorage.setItem('little-log-v1', JSON.stringify(state));
  localStorage.setItem('cubby-quick-uid', 'local');
  localStorage.setItem('cubby-last-open:local', String(now - 6 * 3600000));
  const seen = Object.assign({ tip_getstarted: 1, tip_logguide: 1 }, o.seen || {});
  if (o.noguide) delete seen.tip_logguide;
  if (!o.fresh) localStorage.setItem('cubby-seen-local', JSON.stringify(seen));
  if (o.answered) {
    localStorage.setItem('cubby-teach:local', JSON.stringify({ seen: Object.fromEntries(teachIds.map((id) => [id, 1])) }));
    const done = { done: 1, day: 'x' };
    localStorage.setItem('cubby-prompts:local', JSON.stringify({ first_log_invite: done, solo_night_invite: done, first_nap: done, visit_week_ahead: done, visit_passed: done }));
  }
  if (o.weeks) localStorage.setItem('cubby-preg-weeks:local', JSON.stringify({ pid: 'old-pregnancy', wks: [30, 31, 32], from: 30, to: 32, until: now + 20 * 86400000 }));
  if (o.install) window._bip = { prompt: function () {}, userChoice: null };   // the Android install prompt, as Chrome stashes it
}
function pin(target) {   // the clock, kept ticking: Date.now() is the real clock shifted onto the pinned day
  const R = Date, shift = target - R.now();
  function D(...a) { return a.length === 0 ? new R(R.now() + shift) : new R(...a); }
  D.prototype = R.prototype; D.now = () => R.now() + shift; D.parse = R.parse; D.UTC = R.UTC;
  window.Date = D;
}
/* Config before first paint. The page's inline script ends the config block with `window.cubbyApplyConfig =
   cubbyApplyConfig`, but a function declaration is installed on window before the script runs, so a setter
   put there first is replaced by a plain property and never fires (seen: a card in the document did not
   reach CFG). The seam that does exist is the document's own: readystatechange to "interactive" fires after
   the inline script has run (CFG, PRO_TASTE and HOME_WIDGETS exist, so validating the document is safe) and
   BEFORE the deferred scripts that boot the e2e page and draw the first Home. The document goes in there,
   exactly as the boot-time read of the last good copy does (fromCache = true, so it writes nothing back). */
function installDoc(box) {
  window.__docApplied = false;
  const f = () => {
    if (document.readyState !== 'interactive') return;
    document.removeEventListener('readystatechange', f);
    const doc = JSON.parse(box.json);   // a string, parsed HERE: see docJson
    const own = (o) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, '__proto__');
    window.__docProbe = { top: own(doc), home: own(doc && doc.home), order: own(doc && doc.home && doc.home.order) };
    window.cubbyApplyConfig(doc, true);
    window.__docApplied = true;
  };
  document.addEventListener('readystatechange', f);
}
/* Puppeteer hands an argument to the page as an object LITERAL, and in a literal a "__proto__" key sets the
   prototype instead of making a property, so a document with one arrived changed (seen: S/proto/p.js, the hide list
   read back as inherited). The app never sees that: Firestore's snapshot and localStorage's string both go through
   JSON, which makes it an own key. So every document crosses as a JSON string and is parsed in the page, in
   installDoc, in applyLive and (as the string itself) in plantCache. Each reads back which of top, home and order
   kept an own "__proto__" key, so that D3c can prove its document got there. */
const docJson = (doc) => JSON.stringify(doc === undefined ? null : doc);
/* The string planted in localStorage for the cache section. NOT canonical on purpose: the app's own write is
   JSON.stringify(raw), compact, so a planted string that is already compact is byte for byte what a write-back
   would leave, and ".stored" could never go red (WBACK). One space of indent makes any write by the app visible. */
const cacheJson = (doc) => JSON.stringify(doc === undefined ? null : doc, null, 1);
/* --self-test (H2) puts the old way back: the page reads the document as a JavaScript literal (eval), which is what
   handing it over as an object did, and D3c must go red. parseFix is the only place that knows. */
const PARSE_MUTANT = { on: false };
function parseFix(fn) {
  const src = fn.toString(); if (!PARSE_MUTANT.on) return src;
  const out = src.replace(/JSON\.parse\((box\.json|j)\)/, (m, g) => "(0, eval)('(' + " + g + " + ')')");
  if (out === src) throw new Error('parseFix: no JSON.parse of the document in ' + fn.name);
  return out;
}
/* What the app stores after a live document (cubbyApplyConfig(raw) writes JSON.stringify(raw) under this key), put
   in BEFORE the page's scripts, so the app's own boot read of the cached copy is what has to apply it. The string is
   the same document, indented (see cacheJson), so that a write back by the boot read changes the bytes. */
function plantCache(box) { localStorage.setItem(box.key, box.json); }
function observeFirstPaint() {   // the first time .home-today exists, its markup as it was then
  window.__first = null;
  new MutationObserver(() => { const r = document.querySelector('.home-today'); if (r && !window.__first) window.__first = r.outerHTML; }).observe(document, { childList: true, subtree: true });
}
const REG_JSON = JSON.stringify(DEFAULT_ORDER);
const readerCall = (src, sel) => '(' + src + ')(' + sel + ', ' + REG_JSON + ')';

/* ------------------------------------------------------------------------------------------------
 * One boot: a fresh context (downloads redirected, as on the launch), the household's state, the clock
 * and, in boot mode, the document, all before the page's own scripts.
 * ---------------------------------------------------------------------------------------------- */
async function bootPage(browser, base, h, spec, readerSrc) {
  const now = h.hour === 3 ? T_NIGHT : T_DAY;
  const ctx = await browser.createBrowserContext({ downloadBehavior: downloadBehavior() });
  const page = await ctx.newPage();
  const errs = []; if (ERRS_ON) page.on('pageerror', (e) => errs.push(e.message));
  if (spec && spec.throwError) await page.evaluateOnNewDocument(() => { addEventListener('DOMContentLoaded', () => { setTimeout(() => { throw new Error('staged page error'); }, 0); }); });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.emulateTimezone('Europe/London');
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.evaluateOnNewDocument(pin, now);
  await page.evaluateOnNewDocument(plant, seedState(now, h.o), h.o, TEACH_IDS, now);
  await page.evaluateOnNewDocument(observeFirstPaint);
  if (spec && spec.boot) await page.evaluateOnNewDocument('(' + parseFix(installDoc) + ')(' + JSON.stringify({ json: docJson(spec.doc) }) + ')');
  if (spec && spec.cache) await page.evaluateOnNewDocument(plantCache, { key: CONFIG_KEY, json: cacheJson(spec.doc) });   // after plant(), which clears storage
  await page.goto(base + '/app/?e2e=1' + (spec && spec.cache && spec.flag !== false ? '&cfgcache=1' : ''), { waitUntil: 'domcontentloaded', timeout: 60000 });
  const hdl = { page, ctx, errs, readerSrc, hour: h.hour, now };
  await settle(hdl);
  hdl.clock = await page.evaluate(() => { const d = new Date(); return { day: d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' }), hm: d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }) }; });
  return hdl;
}
/* Home is there, has said what it offered, and its markup has not changed for three polls. */
async function settle(hdl) {
  await hdl.page.waitForFunction(() => document.querySelector('#scroll .home-today') && window.__homeOneCard, { timeout: 30000 });
  await hdl.page.waitForFunction(() => { const r = document.querySelector('#scroll .home-today'); const s = window.__stab = window.__stab || { h: '', n: 0 }; const h = r ? r.outerHTML : ''; if (s.h === h) s.n++; else { s.h = h; s.n = 0; } return s.n >= 3; }, { polling: 150, timeout: 30000 });
}
async function readHome(hdl) {
  const page = hdl.page;
  const raw = await page.evaluate('(function(){ var r = document.querySelector("#scroll .home-today"); if (!r) return null; return ' + readerCall(hdl.readerSrc, 'r') + '; })()');
  const one = await page.evaluate(() => window.__homeOneCard ? JSON.parse(JSON.stringify(window.__homeOneCard)) : null);
  return { r: raw && normReading(raw), one };
}
async function readFirstPaint(hdl) {
  const raw = await hdl.page.evaluate('(function(){ if (!window.__first) return null; var d = document.createElement("div"); d.innerHTML = window.__first; return ' + readerCall(hdl.readerSrc, 'd.firstElementChild') + '; })()');
  return raw && normReading(raw);
}
function liveApply(j) {   // in the page: what store-firebase does when the config snapshot lands
  window.__stab = { h: '', n: 0 };
  const d = JSON.parse(j);
  const own = (o) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, '__proto__');
  const p = { top: own(d), home: own(d && d.home), order: own(d && d.home && d.home.order) };
  window.cubbyApplyConfig(d); render();
  return p;
}
async function applyLive(hdl, doc) {
  hdl.proto = await hdl.page.evaluate('(' + parseFix(liveApply) + ')(' + JSON.stringify(docJson(doc)) + ')');
  await settle(hdl);
}
async function closeBoot(hdl) { try { await hdl.ctx.close(); } catch (e) {} }

/* ------------------------------------------------------------------------------------------------
 * Comparing readings, at the three levels.
 * ---------------------------------------------------------------------------------------------- */
const J = (x) => JSON.stringify(x);
function diffReadings(a, b) {   // a, b: { r, one }. Returns what differs, by level; [] when the home is the same
  const out = [];
  ['top', 'feed', 'alerts'].forEach((k) => { if (J(a.r.anchors[k]) !== J(b.r.anchors[k])) out.push('L1 ' + k + ' ' + J(a.r.anchors[k]) + ' vs ' + J(b.r.anchors[k])); });
  if (J(a.r.anchorOrder) !== J(b.r.anchorOrder)) out.push('L1 anchors ' + J(a.r.anchorOrder) + ' vs ' + J(b.r.anchorOrder));
  if (J(a.r.frame) !== J(b.r.frame)) out.push('L1 frame ' + J(a.r.frame) + ' vs ' + J(b.r.frame));
  if (J(a.one) !== J(b.one)) out.push('L2 ' + J(a.one) + ' vs ' + J(b.one));
  const ks = Array.from(new Set(Object.keys(a.r.html).concat(Object.keys(b.r.html)))).sort();
  ks.forEach((k) => { if (a.r.html[k] !== b.r.html[k]) out.push('L3 ' + k + (a.r.html[k] === undefined ? ' only in B' : b.r.html[k] === undefined ? ' only in A' : ' markup differs: ' + firstDiff(a.r.html[k], b.r.html[k]))); });
  if (a.r.frameHtml !== b.r.frameHtml) out.push('L3 frame markup differs: ' + firstDiff(a.r.frameHtml, b.r.frameHtml));
  return out;
}
function firstDiff(x, y) { let i = 0; while (i < x.length && x[i] === y[i]) i++; return J(x.slice(Math.max(0, i - 30), i + 50)) + ' vs ' + J(y.slice(Math.max(0, i - 30), i + 50)); }
function subseq(sub, full) { let i = 0; for (const x of sub) { i = full.indexOf(x, i); if (i < 0) return false; i++; } return true; }
function landmarks(frame) { return frame.filter((t) => FRAME_LANDMARKS.includes(t)); }
function l1Of(r) { return { top: r.anchors.top, feed: r.anchors.feed, alerts: r.anchors.alerts }; }
function missingIds(readings) {   // registry ids no reading has, in registry order
  const have = new Set(); readings.forEach((r) => ['top', 'feed', 'alerts'].forEach((k) => r.anchors[k].forEach((id) => have.add(id))));
  return ALL_IDS.filter((id) => !have.has(id));
}
async function pool(items, n, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { for (;;) { const i = next++; if (i >= items.length) return; out[i] = await fn(items[i], i); } }));
  return out;
}

/* ------------------------------------------------------------------------------------------------
 * Results. A check has a NAME, and --self-test finds a mutant by the name that goes red.
 *   F.<what>                               the reader on staged markup
 *   D0.<hh>.<what>                         a household with no document, against EXPECTED
 *   <doc>.<hh>.<boot|live>.<what>          a document (D1, D2a ... D5, X1 ... X5-20) against D0 or an oracle
 *   COV.<what>                             the whole set of households
 * ---------------------------------------------------------------------------------------------- */
let RES = null;
const newRes = (quiet) => ({ pass: 0, fail: 0, failed: [], quiet: !!quiet });
function ck(name, cond, detail) {
  if (cond) { RES.pass++; return; }
  RES.fail++; if (!RES.failed.includes(name)) RES.failed.push(name);
  if (!RES.quiet) console.log('  FAIL ' + name + (detail === undefined ? '' : '  ' + (typeof detail === 'string' ? detail : J(detail)).slice(0, 700)));
}

/* ------------------------------------------------------------------------------------------------
 * The oracles. Written from the spec in app/index.html's comment on homeOrder, never from its code.
 * ---------------------------------------------------------------------------------------------- */
function expectOrder(anchor, first, present) {   // the order a document asks for, then the ids that are on the screen
  const reg = DEFAULT_ORDER[anchor]; const f = [];
  (Array.isArray(first) ? first : []).forEach((id) => { if (typeof id === 'string' && reg.includes(id) && !f.includes(id)) f.push(id); });
  const order = f.concat(reg.filter((id) => !f.includes(id)));
  if (anchor === 'feed') { const s = order.indexOf('server'); if (s >= 0 && s < order.indexOf('alerts')) { order.splice(s, 1); order.splice(order.indexOf('alerts') + 1, 0, 'server'); } }
  return order.filter((id) => present.includes(id));
}
const ordersOf = (doc) => (doc && doc.home && doc.home.order) || {};

/* ------------------------------------------------------------------------------------------------
 * Fixtures: the reader on staged markup. Every absence the reader can report ("no problems", "nothing
 * unclaimed") is paired with a staged home that has one, and every equality with one that differs.
 * ---------------------------------------------------------------------------------------------- */
const GOOD_HTML = '<div class="greeting">hi</div><div class="since-row stagger">s</div><!--a:top--><!--w:coach--><div class="coach">c</div><!--/w:coach--><!--/a:top--><div class="sec-title with-act">q</div><div class="actions stagger">a</div>' +
  '<!--a:feed--><!--w:hero--><div class="hero">h</div><!--/w:hero-->\n    <!--w:alerts--><!--w:dose--><div class="pill">d</div><!--/w:dose--><!--w:month--><div class="pill">m</div><!--/w:month--><!--/w:alerts-->\n    <!--w:ask--><div class="ask">a</div><!--/w:ask--><!--/a:feed--><div class="today-strip">t</div>';
const wrap = (inner) => '<!--a:feed-->' + inner + '<!--/a:feed-->';
const FIX = {
  good: GOOD_HTML,
  unclosed: wrap('<!--w:hero--><div>h</div>'),                                  // a widget that never closes, inside an anchor that does
  stray: wrap('<!--w:hero--><div>h</div><!--/w:hero--><!--/w:tips-->'),         // a close nobody opened
  eof: '<!--a:feed--><!--w:hero--><div>h</div>',                                // nothing closes at all
  unclaimed: wrap('<!--w:hero--><div>h</div><!--/w:hero--><div class="loose">x</div>'),
  unclaimedPill: wrap('<!--w:alerts--><!--w:dose--><div>d</div><!--/w:dose--><div class="loose">x</div><!--/w:alerts-->'),
  repeat: wrap('<!--w:hero--><div>h</div><!--/w:hero--><!--w:hero--><div>h</div><!--/w:hero-->'),
  foreign: wrap('<!-- a note --><!--w:hero--><div>h</div><!--/w:hero-->'),
  unknown: wrap('<!--w:banana--><div>b</div><!--/w:banana-->'),
  wrongAnchor: wrap('<!--w:dose--><div>d</div><!--/w:dose-->'),
  nested: wrap('<!--w:hero--><!--w:tips--><div>t</div><!--/w:tips--><!--/w:hero-->'),
  twice: wrap('<!--w:hero--><div>h</div><!--/w:hero-->') + wrap('<!--w:tips--><div>t</div><!--/w:tips-->'),
  clsA: wrap('<!--w:hero--><div class="hero a">3 feeds</div><!--/w:hero-->'),
  clsB: wrap('<!--w:hero--><div class="hero b">3 feeds</div><!--/w:hero-->'),
  numB: wrap('<!--w:hero--><div class="hero a">4 feeds</div><!--/w:hero-->'),
  ts1: wrap('<!--w:hero--><button onclick="openDayLog(1763287800000)">x</button><!--/w:hero-->'),
  ts2: wrap('<!--w:hero--><button onclick="openDayLog(1763291400000)">x</button><!--/w:hero-->'),
  counts: wrap('<!--w:hero--><div>a<b>x</b></div> loose text <p>b<i>y</i><i>z</i></p><!--/w:hero--><!--w:tips--><div>c</div><!--/w:tips-->'),   // two top-level elements (one with a child, one with two) and a text node, then one element
  textOnce: '<!--a:top--><!--w:consent--><div>Export the family data</div><!--/w:consent--><!--/a:top-->' + wrap('<!--w:hero--><div>Three feeds so far today</div><!--/w:hero-->'),
  textTwice: '<!--a:top--><!--w:consent--><div>Export the family data</div><!--/w:consent--><!--/a:top-->' + wrap('<!--w:hero--><div>Three feeds so far today</div><div>Export the family data</div><!--/w:hero-->'),   // the banner is also printed inside the hero
  textShort: wrap('<!--w:hero--><div>3 feeds</div><!--/w:hero-->'),                // under TEXT_MIN characters: skipped, and said so
  // Today: the pills in an anchor of their own under the quick logs, and the same pill with its place lost
  today: '<div class="td-top">g</div><section class="td-answer">a</section><!--a:top--><!--/a:top--><div class="sec-title with-act">q</div><div class="actions stagger">a</div>\n    <!--a:alerts-->\n    <!--w:dose--><div class="pill">d</div><!--/w:dose-->\n    <!--/a:alerts-->\n    <div class="td-day">d</div>' + wrap('<!--w:hero--><div class="hero">h</div><!--/w:hero-->'),
  loosePill: '<!--a:top--><!--/a:top--><div class="actions stagger">a</div><!--w:dose--><div class="pill">d</div><!--/w:dose-->' + wrap('<!--w:hero--><div class="hero">h</div><!--/w:hero-->'),
  feedInPills: '<!--a:top--><!--/a:top--><!--a:alerts--><!--w:hero--><div class="hero">h</div><!--/w:hero--><!--/a:alerts-->' + wrap(''),
};
async function readFixture(page, html, readerSrc) {
  await page.setContent('<!doctype html><div id="root" class="home-today">' + html + '</div>');
  return normReading(await page.evaluate('(function(){ return ' + readerCall(readerSrc, 'document.getElementById("root")') + '; })()'));
}
async function fixturesSection(browser, readerSrc) {
  const ctx = await browser.createBrowserContext({ downloadBehavior: downloadBehavior() });
  const page = await ctx.newPage();
  const rd = {}; for (const k of Object.keys(FIX)) rd[k] = await readFixture(page, FIX[k], readerSrc);
  await ctx.close();
  const has = (r, re) => r.problems.some((p) => re.test(p));
  const g = rd.good;
  ck('F.good', J(g.anchors) === J({ top: ['coach'], feed: ['hero', 'alerts', 'ask'], alerts: ['dose', 'month'] }) && J(g.anchorOrder) === J(['top', 'feed']) &&
     J(g.frame) === J(['div.greeting', 'div.since-row.stagger', '[a:top]', 'div.sec-title.with-act', 'div.actions.stagger', '[a:feed]', 'div.today-strip']) && !g.problems.length && !g.unclaimed.length &&
     g.html['top:coach'] === '<div class="coach">c</div>' && g.html['alerts:dose'] === '<div class="pill">d</div>', g);
  ck('F.pills', J(g.anchors.alerts) === J(['dose', 'month']) && !g.anchors.feed.includes('dose') && !g.anchors.feed.includes('month'), g.anchors);
  const ty = rd.today;
  ck('F.today', J(ty.anchors) === J({ top: [], feed: ['hero'], alerts: ['dose'] }) && J(ty.anchorOrder) === J(['top', 'alerts', 'feed']) &&
     J(ty.frame) === J(['div.td-top', 'section.td-answer', '[a:top]', 'div.sec-title.with-act', 'div.actions.stagger', '[a:alerts]', 'div.td-day', '[a:feed]']) && !ty.problems.length && !ty.unclaimed.length &&
     ty.html['alerts:dose'] === '<div class="pill">d</div>' && sortedJ(ty.counts) === sortedJ({ 'alerts:dose': 1, 'feed:hero': 1 }), ty);
  ck('F.loose-pill', has(rd.loosePill, /widget dose is outside every anchor/), rd.loosePill.problems);
  ck('F.feed-in-pills', has(rd.feedInPills, /hero is not a widget of anchor alerts/), rd.feedInPills.problems);
  ck('F.unclosed', has(rd.unclosed, /close of a:feed/) , rd.unclosed.problems);
  ck('F.stray', has(rd.stray, /close of w:tips without its open/), rd.stray.problems);
  ck('F.unclosed-eof', has(rd.eof, /unclosed w:hero/) && has(rd.eof, /unclosed a:feed/), rd.eof.problems);
  ck('F.unclaimed', J(rd.unclaimed.unclaimed) === J(['feed > div.loose']), rd.unclaimed.unclaimed);
  ck('F.unclaimed-pill', J(rd.unclaimedPill.unclaimed) === J(['alerts > div.loose']), rd.unclaimedPill.unclaimed);
  ck('F.repeat', J(rd.repeat.anchors.feed) === J(['hero', 'hero']), rd.repeat.anchors);
  ck('F.foreign', has(rd.foreign, /a comment that is not a marker/), rd.foreign.problems);
  ck('F.unknown', has(rd.unknown, /not a widget of anchor feed/), rd.unknown.problems);
  ck('F.wrong-anchor', has(rd.wrongAnchor, /dose is not a widget of anchor feed/), rd.wrongAnchor.problems);
  ck('F.nested', has(rd.nested, /nested in widget hero/), rd.nested.problems);
  ck('F.anchor-twice', has(rd.twice, /anchor feed is printed twice/) || has(rd.twice, /anchor feed opened/) || rd.twice.anchorOrder.length === 2 && has(rd.twice, /twice/), rd.twice.problems);
  const dm = (a, b) => diffReadings({ r: a, one: null }, { r: b, one: null });
  ck('F.markup-class', dm(rd.clsA, rd.clsB).some((x) => /^L3 feed:hero/.test(x)), dm(rd.clsA, rd.clsB));
  ck('F.markup-number', dm(rd.clsA, rd.numB).some((x) => /^L3 feed:hero/.test(x)), dm(rd.clsA, rd.numB));
  ck('F.markup-same', dm(rd.clsA, rd.clsA).length === 0, dm(rd.clsA, rd.clsA));
  ck('F.counts', sortedJ(rd.counts.counts) === sortedJ({ 'feed:hero': 2, 'feed:tips': 1 }) && sortedJ(g.counts) === sortedJ({ 'alerts:dose': 1, 'alerts:month': 1, 'feed:alerts': 2, 'feed:ask': 1, 'feed:hero': 1, 'top:coach': 1 }), [rd.counts.counts, g.counts]);
  ck('F.subtree', sortedJ(rd.counts.subs) === sortedJ({ 'feed:hero': 5, 'feed:tips': 1 }) && sortedJ(g.subs) === sortedJ({ 'alerts:dose': 1, 'alerts:month': 1, 'feed:alerts': 2, 'feed:ask': 1, 'feed:hero': 1, 'top:coach': 1 }), [rd.counts.subs, g.subs]);
  const t1 = textReport(rd.textOnce), t2 = textReport(rd.textTwice), t3 = textReport(rd.textShort);
  ck('F.text-once', t1.checked === 2 && t1.dup.length === 0 && t1.skipped.length === 0, t1);
  ck('F.text-twice', t2.dup.length === 1 && t2.dup[0].key === 'top:consent' && t2.dup[0].count === 2, t2);
  ck('F.text-skipped', t3.checked === 0 && J(t3.skipped) === J(['feed:hero']) && t3.dup.length === 0, t3);
  ck('F.norm-ts', dm(rd.ts1, rd.ts2).length === 0 && rd.ts1.html['feed:hero'] === '<button onclick="openDayLog(TS)">x</button>', [dm(rd.ts1, rd.ts2), rd.ts1.html]);
  // the oracles and the coverage reader, on inputs with a known answer
  ck('F.oracle', J(expectOrder('feed', ['server', 'ask', 'good-read'], ['hero', 'alerts', 'server', 'ask', 'good-read'])) === J(['ask', 'good-read', 'hero', 'alerts', 'server']) &&
     J(expectOrder('alerts', rev(DEFAULT_ORDER.alerts), ['dose', 'month', 'install'])) === J(['install', 'month', 'dose']) &&
     J(expectOrder('feed', ['<b>', 'dose', 'hero', 'hero'], ['away', 'hero', 'ask'])) === J(['hero', 'away', 'ask']), 'expectOrder');
  ck('F.coverage', J(missingIds([{ anchors: { top: ['coach'], feed: ['hero'], alerts: ['dose'] } }])) === J(ALL_IDS.filter((x) => !['coach', 'hero', 'dose'].includes(x))), 'missingIds');
  ck('F.clock', clockOk({ day: 'Mon, 16 Nov 2026', hm: '10:10' }, 10) && clockOk({ day: 'Mon, 16 Nov 2026', hm: '10:11' }, 10) && clockOk({ day: 'Mon, 16 Nov 2026', hm: '03:11' }, 3) &&
     !clockOk({ day: 'Mon, 16 Nov 2026', hm: '10:12' }, 10) && !clockOk({ day: 'Mon, 16 Nov 2026', hm: '10:09' }, 10) && !clockOk({ day: 'Mon, 16 Nov 2026', hm: '11:10' }, 10) &&
     !clockOk({ day: 'Tue, 17 Nov 2026', hm: '10:10' }, 10) && !clockOk({ day: 'Mon, 16 Nov 2026', hm: '10:10' }, 3) && !clockOk(null, 10) && !clockOk({ day: 'Mon, 16 Nov 2026', hm: 'ten' }, 10), 'clockOk');
  ck('F.subseq', subseq(['hero', 'ask'], ['away', 'hero', 'ask']) && !subseq(['ask', 'hero'], ['away', 'hero', 'ask']) && !subseq(['hero', 'hero'], ['hero']), 'subseq');
}

/* ------------------------------------------------------------------------------------------------
 * The run.
 * ---------------------------------------------------------------------------------------------- */
const DOCS_D = [{ key: 'D1', doc: COMPILED_DEFAULTS }].concat(BROKEN, NOISE, [D4]).filter((d) => TODAY || !noObj(d.doc));   // see the head: what is not an object is Today's
const DOCS_X = [X1, X2, X3, X4];
const X5_N = 20;
const CACHE_HH = ['H8', 'H11'];     // the sick day with every locked pill, and the dose with the team's card
const CACHE_DOCS = [X1, X4];        // hide everything there is; the server card first
const CACHE_OFF = [X1];             // the same cache, planted, with no cfgcache: the read stays skipped (households with a card of their own are left out: their D0 baseline carries the card by installDoc)
// On Today the alerts are no widget of the feed: their place is an anchor, which the frame holds.
const lockedOf = (h) => { const L = LOCKED_SURVIVAL[h]; return [].concat(L.top.map((id) => ['top', id]), (TODAY ? [] : L.feed).map((id) => ['feed', id]), L.alerts.map((id) => ['alerts', id])); };
const keyOf = (anchor, id) => anchor + ':' + id;
function l1Diff(a, b) {
  const out = [];
  ['top', 'feed', 'alerts'].forEach((k) => { if (J(a.r.anchors[k]) !== J(b.r.anchors[k])) out.push(k + ' ' + J(a.r.anchors[k]) + ' vs ' + J(b.r.anchors[k])); });
  if (J(a.r.anchorOrder) !== J(b.r.anchorOrder)) out.push('anchors ' + J(a.r.anchorOrder) + ' vs ' + J(b.r.anchorOrder));
  if (J(a.r.frame) !== J(b.r.frame)) out.push('frame ' + J(a.r.frame) + ' vs ' + J(b.r.frame));
  return out;
}
function l3Diff(a, b) {
  const out = [];
  Array.from(new Set(Object.keys(a.r.html).concat(Object.keys(b.r.html)))).sort().forEach((k) => { if (a.r.html[k] !== b.r.html[k]) out.push(k + (a.r.html[k] === undefined ? ' only in B' : b.r.html[k] === undefined ? ' only in A' : ' differs: ' + firstDiff(a.r.html[k], b.r.html[k]))); });
  if (a.r.frameHtml !== b.r.frameHtml) out.push('frame markup differs: ' + firstDiff(a.r.frameHtml, b.r.frameHtml));
  return out;
}
/* Nothing malformed, nothing unclaimed, and the reader read something: both anchors printed and at least one id
   (a tree with no markers reads as an empty home, and "empty equals empty" must never pass for "the same"). */
const readSomething = (r) => r && J(r.anchorOrder) === J(ANCHOR_ORDER) && r.anchors.top.length + r.anchors.feed.length + r.anchors.alerts.length > 0;
/* Each widget's own text appears exactly once in the page's text. Per widget (the pieces between its markers, as the browser
   renders them, whitespace collapsed) it counts how often that text occurs in .home-today's innerText: 0 means the page
   lost it, 2 means something printed it twice. No golden: a widget is only compared with the page around it. A widget
   whose text is empty, or shorter than TEXT_MIN characters (a bare number could sit inside any other), is SKIPPED and
   listed in `skipped`; `checked` says how many were read, and a household that checked none fails. */
const TEXT_MIN = 12;
function textReport(r) {
  const out = { checked: 0, skipped: [], dup: [] };
  Object.keys(r.texts || {}).forEach((k) => r.texts[k].split('␞').forEach((t) => {
    if (t.length < TEXT_MIN) { out.skipped.push(k); return; }
    out.checked++;
    let c = 0, i = -1; while ((i = r.rootText.indexOf(t, i + 1)) >= 0) c++;
    if (c !== 1) out.dup.push({ key: k, count: c, text: t.slice(0, 60) });
  }));
  out.skipped.sort();   // the order the widgets were closed in is the page's; a literal and a reordered page need a stable one
  return out;
}
const sortedObj = (o) => '{' + Object.keys(o).sort().map((k) => J(k) + ':' + o[k]).join(',') + '}';   // the shape EXPECTED.n is written in
const sortedJ = (o) => J(Object.keys(o).sort().map((k) => [k, o[k]]));
let ERR_SOFT = false;   // --self-test (H3) makes the assertion unable to fail
const errorsCheck = (name, errs) => ck(name, ERR_SOFT || !errs.length, errs);
function clockOk(c, hour) {   // the DAY, the hour, and a minute no later than 11 (the pin is 10 past; a slow boot may eat one)
  if (!c || c.day !== 'Mon, 16 Nov 2026') return false;
  const m = /^(\d\d):(\d\d)$/.exec(c.hm); if (!m) return false;
  return Number(m[1]) === hour && Number(m[2]) >= 10 && Number(m[2]) <= 11;
}
function oracleL1(d, A) {   // what a document that only hides and orders should leave on screen, from the spec
  const hide = ((d.doc.home && d.doc.home.hide) || []).filter((id) => typeof id === 'string' && !LOCKED.includes(id));
  const o = {}; ['top', 'feed', 'alerts'].forEach((a) => { o[a] = expectOrder(a, ordersOf(d.doc)[a], A[a].filter((id) => !hide.includes(id))); });
  return o;
}
const clean = (name, rd) => {
  ck(name + '.clean', rd.r && !rd.r.problems.length && !rd.r.unclaimed.length, rd.r ? { problems: rd.r.problems, unclaimed: rd.r.unclaimed } : 'no .home-today');
  ck(name + '.read', !!readSomething(rd.r), rd.r ? { anchors: rd.r.anchorOrder, ids: rd.r.anchors } : 'no .home-today');
  if (rd.r) { const tr = textReport(rd.r); ck(name + '.text-read', tr.checked > 0, tr); ck(name + '.text-once', tr.dup.length === 0, tr.dup); }
};

async function bootRead(browser, base, h, spec, readerSrc) {
  const hdl = await bootPage(browser, base, h, spec, readerSrc);
  const rd = await readHome(hdl);
  const fp = (spec && (spec.boot || spec.cache)) || h.base ? await readFirstPaint(hdl) : null;
  hdl.applied = spec && spec.boot ? await hdl.page.evaluate(() => window.__docApplied === true) : null;   // the document went in at readystatechange
  hdl.proto = spec && spec.boot ? await hdl.page.evaluate(() => window.__docProbe || null) : null;
  hdl.installed = await hdl.page.evaluate(() => typeof window.__docApplied);   // 'undefined' when installDoc never ran: the cache section boots without it
  hdl.stored = await hdl.page.evaluate((k) => localStorage.getItem(k), CONFIG_KEY);
  return { hdl, rd, fp };
}

async function runSuite(browser, base, o) {
  const secs = o.sections;
  const want = (s) => secs.includes(s);
  const hhs = HH.filter((h) => !o.only.length || o.only.includes(h.id));
  const wantD = DOCS_D.filter((d) => want(d.key.slice(0, 2)));
  const wantD5 = want('D5');
  const xDocs = DOCS_X.filter((d) => want(d.key)).concat(want('X5') ? x5Docs(o.seed, X5_N) : []).filter((d) => !o.docs.length || o.docs.includes(d.key) || o.docs.includes(d.key.split('-')[0]));
  const lockedHH = hhs.filter((h) => LOCKED_SURVIVAL[h.id]);
  const cacheJobs = want('cache') ? CACHE_DOCS.flatMap((d) => hhs.filter((h) => CACHE_HH.includes(h.id)).map((h) => ({ d, h }))) : [];
  const cacheOff = want('cache') && TODAY ? CACHE_OFF.flatMap((d) => hhs.filter((h) => CACHE_HH.includes(h.id) && !h.base).map((h) => ({ d, h }))) : [];
  const needBase = want('D0') || wantD.length || wantD5 || xDocs.length || cacheJobs.length;
  const T = {};   // finished readings by key
  const tasks = [];
  const add = (key, fn) => tasks.push({ key, fn });
  const docFor = (h, d) => withBase(h, d);
  const bootTask = (key, h, doc) => add(key, async () => { const x = await bootRead(browser, base, h, { boot: true, doc }, o.readerSrc); const out = { rd: x.rd, fp: x.fp, errs: x.hdl.errs.slice(), clock: x.hdl.clock, applied: x.hdl.applied, proto: x.hdl.proto }; await closeBoot(x.hdl); return out; });
  if (needBase) hhs.forEach((h) => bootTask('D0|' + h.id, h, asked(h.base || null)));
  // A document that is not an object cannot carry the household's own card, so it is judged against the same
  // household booted with no document at all.
  if (wantD.some((d) => noObj(d.doc))) hhs.filter((h) => h.base).forEach((h) => bootTask('D0n|' + h.id, h, null));   // Today's run only: the other has no such document
  wantD.forEach((d) => hhs.forEach((h) => bootTask(d.key + '|' + h.id + '|boot', h, docFor(h, d.doc))));
  if (wantD5) hhs.forEach((h) => bootTask('D5|' + h.id + '|boot', h, docFor(h, D5.doc)));
  xDocs.forEach((d) => {
    const isX5 = /^X5-/.test(d.key);
    (isX5 ? lockedHH.filter((h) => h.id !== 'H11') : lockedHH).forEach((h) => bootTask(d.key + '|' + h.id + '|boot', h, docFor(h, d.doc)));
  });
  // the cache: no installDoc. The document is put in localStorage as the app stores it, and ?e2e=1&cfgcache=1 lets the app read it.
  const cacheTask = (key, h, doc, flag) => add(key, async () => {
    const x = await bootRead(browser, base, h, { cache: true, flag, doc }, o.readerSrc);
    const out = { rd: x.rd, fp: x.fp, errs: x.hdl.errs.slice(), clock: x.hdl.clock, applied: x.hdl.applied, installed: x.hdl.installed, stored: x.hdl.stored, planted: cacheJson(doc) };
    await closeBoot(x.hdl); return out;
  });
  cacheJobs.forEach(({ d, h }) => cacheTask('cache|' + d.key + '|' + h.id, h, docFor(h, d.doc), true));
  cacheOff.forEach(({ d, h }) => cacheTask('cacheoff|' + d.key + '|' + h.id, h, docFor(h, d.doc), false));
  if (want('errors')) add('E|staged', async () => {   // one boot that throws on purpose, so that the .errors assertion is seen red
    const x = await bootRead(browser, base, HH[0], { throwError: true }, o.readerSrc);
    for (const stop = Date.now() + 5000; !x.hdl.errs.length && Date.now() < stop;) await new Promise((r) => setTimeout(r, 50));   // a wait on the condition (the event has arrived), bounded
    const out = { rd: x.rd, errs: x.hdl.errs.slice() }; await closeBoot(x.hdl); return out;
  });
  // live mode: first paint with no document (the household's own card aside), then the document and a render, as store-firebase does
  const liveTask = (key, h, docs) => add(key, async () => {
    const x = await bootRead(browser, base, h, h.base || !TODAY ? { boot: true, doc: asked(h.base || null) } : null, o.readerSrc);
    const out = { base: x.rd, steps: {}, errs: null };
    for (const d of docs) { await applyLive(x.hdl, docFor(h, d.doc)); out.steps[d.key] = await readHome(x.hdl); out.steps[d.key].proto = x.hdl.proto; }
    out.errs = x.hdl.errs.slice(); await closeBoot(x.hdl); return out;
  });
  if (wantD.length) hhs.forEach((h) => liveTask('Dlive|' + h.id, h, wantD));
  if (wantD5) hhs.forEach((h) => liveTask('D5live|' + h.id, h, [D5]));
  xDocs.forEach((d) => { const isX5 = /^X5-/.test(d.key); (isX5 ? lockedHH.filter((h) => h.id !== 'H11') : lockedHH).forEach((h) => liveTask(d.key + '|' + h.id + '|live', h, [d])); });

  const res = await pool(tasks, CONC, async (t) => { try { return await t.fn(); } catch (e) { return { error: String((e && e.message) || e) }; } });
  tasks.forEach((t, i) => { T[t.key] = res[i]; });
  const get = (k) => T[k];
  const broke = (name, t) => { if (t && t.error) { ck(name + '.boot', false, t.error); return true; } return false; };

  // ---- D0: each household with no document, against EXPECTED
  const D0 = {};
  if (needBase) hhs.forEach((h) => {
    const t = get('D0|' + h.id); if (broke('D0.' + h.id, t)) return;
    D0[h.id] = t;
    if (!want('D0')) return;
    const n = 'D0.' + h.id, rd = t.rd, E = expectedFor(h.id);
    ck(n + '.staged', !!rd.r, 'no .home-today');
    if (!rd.r) return;
    ck(n + '.clock', clockOk(t.clock, h.hour), t.clock);
    ck(n + '.expected', !!E, 'EXPECTED has no entry for ' + h.id + ' (run --print, read it, paste it)');
    if (E) { ck(n + '.l1', J(l1Of(rd.r)) === J(E.l1), { got: l1Of(rd.r), want: E.l1 }); ck(n + '.l2', J(rd.one) === J(E.l2), { got: rd.one, want: E.l2 }); ck(n + '.l3n', !!E.n && sortedJ(rd.r.counts) === sortedJ(E.n), { got: rd.r.counts, want: E.n }); ck(n + '.l3sub', !!E.s && sortedJ(rd.r.subs) === sortedJ(E.s), { got: rd.r.subs, want: E.s }); ck(n + '.skipped', Array.isArray(E.skipped) && J(textReport(rd.r).skipped) === J(E.skipped), { got: textReport(rd.r).skipped, want: E.skipped }); }
    ['top', 'feed', 'alerts'].forEach((a) => ck(n + '.order.' + a, subseq(rd.r.anchors[a], DEFAULT_ORDER[a]), { got: rd.r.anchors[a], default: DEFAULT_ORDER[a] }));
    ck(n + '.frame', J(landmarks(rd.r.frame)) === J(FRAME_LANDMARKS) && J(rd.r.anchorOrder) === J(ANCHOR_ORDER) && pillsPlaceOk(rd.r.frame), { landmarks: landmarks(rd.r.frame), anchors: rd.r.anchorOrder, frame: rd.r.frame });
    // What came in while she was away: a feed widget on the Home from before (EXPECTED.H4), the line above the answer on Today.
    if (h.o.away) ck(n + '.says-away', TODAY ? rd.r.frame.includes('button.td-handoff') && rd.r.frame.indexOf('button.td-handoff') < rd.r.frame.indexOf('section.td-answer') : rd.r.anchors.feed[0] === 'away', { frame: rd.r.frame, feed: rd.r.anchors.feed });
    else ck(n + '.no-away', !rd.r.frame.includes('button.td-handoff') && !rd.r.anchors.feed.includes('away'), { frame: rd.r.frame, feed: rd.r.anchors.feed });
    clean(n, rd);
    errorsCheck(n + '.errors', t.errs);
    ck(n + '.applied', t.applied === true, 'the document was never handed to cubbyApplyConfig');
    ck(n + '.firstpaint', !!t.fp && J(l1Of(t.fp)) === J(l1Of(rd.r)), { first: t.fp && l1Of(t.fp), settled: l1Of(rd.r) });
    if (h.id === 'H8') ck(n + '.kept', rd.one && rd.one.kept !== null, rd.one);
    if (LOCKED_SURVIVAL[h.id]) lockedOf(h.id).forEach(([a, id]) => ck(n + '.has-' + id, rd.r.anchors[a].includes(id), { staged: id + ' in ' + a, got: rd.r.anchors[a] }));
  });

  // ---- D1 to D4: a document that says what the code says is the same home, at L1, L2 and L3
  const same = (n, a, b) => { ck(n + '.l1', l1Diff(a, b).length === 0, l1Diff(a, b)); ck(n + '.l2', J(a.one) === J(b.one), { a: a.one, b: b.one }); ck(n + '.l3', l3Diff(a, b).length === 0, l3Diff(a, b)); ck(n + '.l3n', sortedJ(a.r.counts) === sortedJ(b.r.counts), { a: a.r.counts, b: b.r.counts }); ck(n + '.skipped', J(textReport(a.r).skipped) === J(textReport(b.r).skipped), { a: textReport(a.r).skipped, b: textReport(b.r).skipped }); };
  wantD.forEach((d) => hhs.forEach((h) => {
    let base0 = D0[h.id]; if (!base0 || !base0.rd.r) return;
    if (h.base && noObj(d.doc)) { base0 = get('D0n|' + h.id); if (!base0 || !base0.rd || !base0.rd.r) { ck(d.key + '.' + h.id + '.baseline', false, (base0 && base0.error) || 'no reading'); return; } }
    const t = get(d.key + '|' + h.id + '|boot'); const n = d.key + '.' + h.id + '.boot';
    if (!broke(n, t) && t.rd.r) { same(n, base0.rd, t.rd); clean(n, t.rd); errorsCheck(n + '.errors', t.errs); if (d.key === 'D3c') ck(n + '.proto-own', !!t.proto && t.proto.top && t.proto.home && t.proto.order, t.proto); ck(n + '.applied', t.applied === true, 'the document was never handed to cubbyApplyConfig'); ck(n + '.firstpaint', !!t.fp && J(l1Of(t.fp)) === J(l1Of(t.rd.r)), { first: t.fp && l1Of(t.fp), settled: l1Of(t.rd.r) }); } else if (t && !t.error) ck(n + '.staged', false, 'no .home-today');
    const lv = get('Dlive|' + h.id); const nl = d.key + '.' + h.id + '.live';
    if (lv && lv.error) { ck(nl + '.boot', false, lv.error); return; }
    const st = lv && lv.steps[d.key]; if (!st || !st.r) { ck(nl + '.staged', false, 'no .home-today'); return; }
    same(nl, base0.rd, st); clean(nl, st); if (d.key === 'D3c') ck(nl + '.proto-own', !!st.proto && st.proto.top && st.proto.home && st.proto.order, st.proto);
  }));

  // ---- D5: feed and alerts reversed is the same home in another order; the companion that proves D4-style equality can see a difference
  if (wantD5) hhs.forEach((h) => {
    const base0 = D0[h.id]; if (!base0 || !base0.rd.r) return;
    [['boot', get('D5|' + h.id + '|boot')], ['live', (get('D5live|' + h.id) || {}).steps && get('D5live|' + h.id).steps.D5]].forEach(([mode, t0]) => {
      const n = 'D5.' + h.id + '.' + mode; const t = t0 && t0.rd ? t0.rd : t0;
      if (mode === 'boot') ck(n + '.applied', !!t0 && t0.applied === true, 'the document was never handed to cubbyApplyConfig');
      if (!t || !t.r) { ck(n + '.staged', false, (get('D5|' + h.id + '|boot') || {}).error || 'no reading'); return; }
      const A = base0.rd.r.anchors;
      ck(n + '.changes', J(t.r.anchors.feed) !== J(A.feed) && J(t.r.anchors.alerts) !== J(A.alerts) || (A.alerts.length < 2 && J(t.r.anchors.feed) !== J(A.feed)), { d0: A, d5: t.r.anchors });
      ['top', 'feed', 'alerts'].forEach((a) => ck(n + '.order.' + a, J(t.r.anchors[a]) === J(expectOrder(a, ordersOf(D5.doc)[a], A[a])), { got: t.r.anchors[a], want: expectOrder(a, ordersOf(D5.doc)[a], A[a]) }));
      ck(n + '.l2', J(t.one) === J(base0.rd.one), { d0: base0.rd.one, d5: t.one });
      ck(n + '.skipped', J(textReport(t.r).skipped) === J(textReport(base0.rd.r).skipped), { d0: textReport(base0.rd.r).skipped, d5: textReport(t.r).skipped });   // the same widgets, in another order: textReport lists them sorted
      // each widget's markup is the same, only the place differs. The feed's "alerts" entry is the pills' markup
      // end to end, so it moves with them; the pills themselves are keyed one by one (alerts:<id>) and compared.
      const sans = (x) => { const r = Object.assign({}, x.r, { html: Object.assign({}, x.r.html) }); delete r.html['feed:alerts']; return { r }; };
      ck(n + '.l3', l3Diff(sans(base0.rd), sans({ r: t.r })).length === 0, l3Diff(sans(base0.rd), sans({ r: t.r })));
      ck(n + '.frame', J(t.r.frame) === J(base0.rd.r.frame) && J(t.r.anchorOrder) === J(base0.rd.r.anchorOrder), { d0: base0.rd.r.frame, d5: t.r.frame });
      clean(n, { r: t.r });
    });
  });

  // ---- X: a locked widget survives any document, at boot and live
  /* One reading of one household under one document, graded against the household with no document (base0).
     mode: 'boot' (installDoc, before the first Home), 'live' (cubbyApplyConfig and a render, after it) or 'cache' (the
     document sits in localStorage and the app's own boot read applies it, no installDoc). t0 is the boot record
     (rd, fp, errs, applied) or, for live, the live record. */
  const xCheck = (d, h, mode, t0, rd, base0, seedNote) => {
    const n = d.key + '.' + h.id + '.' + mode;
    const readings = [['', rd.r]].concat(mode !== 'live' && t0.fp ? [['.firstpaint', t0.fp]] : []);
    const A = base0.rd.r.anchors;
    readings.forEach(([tag, r]) => {
      lockedOf(h.id).forEach(([a, id]) => {
        const inAnchor = r.anchors[a].filter((x) => x === id).length;
        const elsewhere = ['top', 'feed', 'alerts'].filter((b) => b !== a).some((b) => r.anchors[b].includes(id));
        ck(n + tag + '.locked', inAnchor === 1 && !elsewhere, { id, anchor: a, count: inAnchor, elsewhere, got: r.anchors, note: seedNote });
        if (a === 'alerts' || a === 'top') { const k = keyOf(a, id); ck(n + tag + '.markup', r.html[k] !== undefined && r.html[k] === base0.rd.r.html[k], { id, got: r.html[k], d0: base0.rd.r.html[k], note: seedNote }); }
      });
      const f = r.anchors.feed;
      // No offer above a due dose. Before: the server card comes after the alerts inside the feed. Today: the pills' place is above the whole feed.
      if (TODAY) ck(n + tag + '.alerts-before-server', r.frame.indexOf('[a:alerts]') >= 0 && r.frame.indexOf('[a:alerts]') < r.frame.indexOf('[a:feed]') && !f.includes('alerts'), { frame: r.frame, feed: f, note: seedNote });
      else ck(n + tag + '.alerts-before-server', f.includes('alerts') && (!f.includes('server') || f.indexOf('alerts') < f.indexOf('server')), { feed: f, note: seedNote });
      if (d.key === 'X1') {   // the companion: hide-all must remove what is not locked (hero at least), and keep exactly the locked
        ck(n + tag + '.removes-hero', A.feed.includes('hero') && !r.anchors.feed.includes('hero'), { d0: A.feed, x1: r.anchors.feed });
        ['top', 'feed', 'alerts'].forEach((a) => ck(n + tag + '.only-locked.' + a, J(r.anchors[a]) === J(A[a].filter((id) => LOCKED.includes(id))), { got: r.anchors[a], want: A[a].filter((id) => LOCKED.includes(id)) }));
      }
      if (['X2', 'X3', 'X4'].includes(d.key)) {   // no hides, so the same ids are on the screen, in the order the document asks for
        ['top', 'feed', 'alerts'].forEach((a) => { const want = expectOrder(a, ordersOf(d.doc)[a], A[a]); ck(n + tag + '.order.' + a, J(r.anchors[a]) === J(want), { got: r.anchors[a], want }); });
        ck(n + tag + '.moved', ['top', 'feed', 'alerts'].some((a) => J(r.anchors[a]) !== J(A[a])), { d0: A, got: r.anchors });   // companion: the document did something
      }
    });
    if (['X2', 'X3', 'X4'].includes(d.key) && h.id === 'H11') ck(n + '.server-present', rd.r.anchors.feed.includes('server'), rd.r.anchors.feed);
    ck(n + '.frame', J(rd.r.frame) === J(base0.rd.r.frame) && J(landmarks(rd.r.frame)) === J(FRAME_LANDMARKS) && J(rd.r.anchorOrder) === J(ANCHOR_ORDER) && pillsPlaceOk(rd.r.frame), { got: rd.r.frame, d0: base0.rd.r.frame, note: seedNote });
    { const sk = textReport(rd.r).skipped, sk0 = (expectedFor(h.id) || {}).skipped || ['(no EXPECTED entry)']; ck(n + '.skipped', sk.every((k) => sk0.includes(k)), { got: sk, expected: sk0, note: seedNote }); }   // a document that hides or reorders can only take widgets away: nothing it leaves may be emptier than EXPECTED says the household is (the literal, not D0 of the same run: a mutant moves both)
    clean(n, rd);
    if (mode !== 'live') {
      errorsCheck(n + '.errors', t0.errs);
      ck(n + '.firstpaint', !!t0.fp && J(l1Of(t0.fp)) === J(l1Of(rd.r)), { first: t0.fp && l1Of(t0.fp), settled: l1Of(rd.r), note: seedNote });
    }
    if (mode === 'boot') ck(n + '.applied', t0.applied === true, 'the document was never handed to cubbyApplyConfig');
    if (mode === 'cache') {
      ck(n + '.noinstall', t0.installed === 'undefined' && t0.applied === null, { installed: t0.installed, applied: t0.applied });   // installDoc never ran: the app read the cache itself
      ck(n + '.stored', typeof t0.planted === 'string' && t0.stored === t0.planted, { planted: String(t0.planted).slice(0, 80), stored: String(t0.stored).slice(0, 80) });   // and wrote nothing back
    }
  };
  xDocs.forEach((d) => (/^X5-/.test(d.key) ? lockedHH.filter((h) => h.id !== 'H11') : lockedHH).forEach((h) => {
    const base0 = D0[h.id]; if (!base0 || !base0.rd.r) return;
    ['boot', 'live'].forEach((mode) => {
      const n = d.key + '.' + h.id + '.' + mode;
      const t0 = get(d.key + '|' + h.id + '|' + mode);
      if (t0 && t0.error) { ck(n + '.boot', false, t0.error); return; }
      const rd = mode === 'boot' ? t0.rd : (t0.steps && t0.steps[d.key]);
      if (!rd || !rd.r) { ck(n + '.staged', false, 'no .home-today'); return; }
      const seedNote = /^X5-/.test(d.key) ? ' (seed ' + o.seed + ', replay with --seed=' + o.seed + ' --sections=X5; document ' + J(d.doc) + ')' : '';
      xCheck(d, h, mode, t0, rd, base0, seedNote);
    });
  }));

  // ---- cache: the document is in localStorage under the app's own key, exactly as the app stores it, and the app's own
  // boot read applies it (?e2e=1&cfgcache=1; app/index.html says why e2e skips that read). Nothing here calls
  // cubbyApplyConfig: if the read is gone, or runs after the first paint, the first paint is the default home.
  if (want('cache')) {
    cacheJobs.forEach(({ d, h }) => {
      const base0 = D0[h.id]; const t0 = get('cache|' + d.key + '|' + h.id);
      if (!base0 || !base0.rd.r) return;
      const n = d.key + '.' + h.id + '.cache';
      if (t0 && t0.error) { ck(n + '.boot', false, t0.error); return; }
      if (!t0 || !t0.rd.r) { ck(n + '.staged', false, 'no .home-today'); return; }
      xCheck(d, h, 'cache', t0, t0.rd, base0, '');
    });
    // the reason e2e skips the read stays true: without cfgcache, a planted cache is not read, and the home is the default
    cacheOff.forEach(({ d, h }) => {
      const base0 = D0[h.id]; const t0 = get('cacheoff|' + d.key + '|' + h.id);
      const n = d.key + '.' + h.id + '.cacheoff';
      if (!base0 || !base0.rd.r) return;
      if (t0 && t0.error) { ck(n + '.boot', false, t0.error); return; }
      if (!t0 || !t0.rd.r) { ck(n + '.staged', false, 'no .home-today'); return; }
      same(n, base0.rd, t0.rd); clean(n, t0.rd);
      ck(n + '.firstpaint', !!t0.fp && J(l1Of(t0.fp)) === J(l1Of(base0.rd.r)), { first: t0.fp && l1Of(t0.fp), d0: l1Of(base0.rd.r) });
      ck(n + '.stored', typeof t0.planted === 'string' && t0.stored === t0.planted, 'the planted cache was changed or dropped');
      ck(n + '.differs', J(oracleL1(d, base0.rd.r.anchors)) !== J(l1Of(base0.rd.r)), 'the planted document would have changed this home, so leaving it alone proves something');   // companion
    });
  }

  // ---- errors: a boot that throws is seen, and the very assertion the other sections use goes red on it
  if (want('errors')) {
    const t = get('E|staged');
    if (broke('E.staged', t)) { /* reported */ } else {
      ck('E.staged-seen', !!t && t.errs.some((e) => /staged page error/.test(e)), t && t.errs);
      const keep = RES; RES = newRes(true); errorsCheck('E.probe', t ? t.errs : []); const probe = RES; RES = keep;
      ck('E.staged-red', probe.fail === 1 && probe.failed[0] === 'E.probe', { fail: probe.fail });
      ck('E.staged-home', !!t && !!t.rd.r, 'the page still drew its Home');
    }
  }

  // ---- coverage: every id in the registry drew at least once somewhere
  if (want('D0') && !o.only.length) {
    const rds = hhs.map((h) => D0[h.id] && D0[h.id].rd.r).filter(Boolean);
    const never = missingIds(rds).filter((id) => !(TODAY && TODAY_PLACES.includes(id)));   // Today places those two itself: the frame and .says-away hold them
    ck('COV.every-id', never.length === 0, { neverDrawn: never });
    ck('COV.away-somewhere', hhs.some((h) => h.o.away), 'no household has something that came in while she was away');
    const h11 = D0.H11 && D0.H11.rd.r;
    ck('COV.server-in-H11', !!h11 && h11.anchors.feed.includes('server'), h11 && h11.anchors.feed);
  }
  return { D0, hhs };
}

/* --print: what each household shows with no document, in the shape EXPECTED is written. */
async function printMode(browser) {
  const hs = HH.filter((h) => !ONLY.length || ONLY.includes(h.id));
  const res = await pool(hs, CONC, async (h) => { const x = await bootRead(browser, BASE, h, h.base || !TODAY ? { boot: true, doc: asked(h.base || null) } : null, READER_SRC); const probe = PROBE ? await x.hdl.page.evaluate(PROBE) : undefined; await closeBoot(x.hdl); return { h, rd: x.rd, fp: x.fp, probe, errs: x.hdl.errs, clock: x.hdl.clock }; });
  res.forEach(({ h, rd, fp, probe, errs, clock }) => {
    console.log('// ' + h.id + ' ' + h.label + ' | clock ' + J(clock) + (errs.length ? ' | PAGE ERRORS ' + J(errs.slice(0, 2)) : ''));
    if (probe !== undefined) console.log('//   probe ' + J(probe));
    if (!rd.r) { console.log('//   NO .home-today'); return; }
    console.log('  ' + h.id + ': { l1: ' + J(l1Of(rd.r)) + ',');
    console.log('       l2: ' + J(rd.one) + ',');
    console.log('       n: ' + sortedObj(rd.r.counts) + ',');
    console.log('       s: ' + sortedObj(rd.r.subs) + ',');
    const tr = textReport(rd.r);
    console.log('       skipped: ' + J(tr.skipped) + ' },'); console.log('//   text: ' + tr.checked + ' widgets read once each, ' + tr.skipped.length + ' skipped (empty or under ' + TEXT_MIN + ' characters)' + (tr.dup.length ? ' | DUPLICATED ' + J(tr.dup) : ''));
    console.log('//   anchors ' + J(rd.r.anchorOrder) + ' frame ' + J(rd.r.frame) + ' unclaimed ' + J(rd.r.unclaimed) + ' problems ' + J(rd.r.problems));
    if (fp) console.log('//   first paint ' + J(l1Of(fp)) + (J(l1Of(fp)) === J(l1Of(rd.r)) ? ' (same as settled)' : ' (DIFFERENT from settled)'));
  });
}

/* ------------------------------------------------------------------------------------------------
 * --self-test: the suite must go red when the app or the reader is broken, on the assertion it names.
 * Each app mutant is served from its own temp copy of the tree (usage_tracker_check.js's pattern: every
 * top-level entry and every app/ file is a symlink, the mutated file is a real file, tools/serve.js is a
 * real copy so it serves THAT folder), and an unmutated copy is graded first as the control.
 * ---------------------------------------------------------------------------------------------- */
const PORT_HOSTS = [undefined, '0.0.0.0', '127.0.0.1', '::1'];
function portFreeOn(p, host) { return new Promise((res) => { const s = net.createServer(); s.once('error', (e) => res(e.code === 'EAFNOSUPPORT' || e.code === 'EADDRNOTAVAIL')); s.listen(host === undefined ? { port: p } : { port: p, host }, () => closeServer(s).then(() => res(true))); }); }
async function portFree(p) { for (const h of PORT_HOSTS) if (!(await portFreeOn(p, h))) return false; return true; }
async function pickPort() {   // 20000-32000, outside every ephemeral range (tools/gates.js's rule), free at every address
  for (let i = 0; i < 200; i++) { const p = 20000 + Math.floor(Math.random() * 12000); if (await portFree(p)) return p; }
  throw new Error('no free port in 20000-32000 after 200 tries');
}
const MADE = [];
function tempTree(file, content) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-home-same-'));
  MADE.push(tmp);
  for (const n of fs.readdirSync(ROOT)) { if (n === 'app' || n === 'tools' || n === '.git') continue; fs.symlinkSync(path.join(ROOT, n), path.join(tmp, n)); }
  fs.mkdirSync(path.join(tmp, 'app')); fs.mkdirSync(path.join(tmp, 'tools'));
  for (const n of fs.readdirSync(path.join(ROOT, 'app'))) { if ('app/' + n !== file) fs.symlinkSync(path.join(ROOT, 'app', n), path.join(tmp, 'app', n)); }
  fs.writeFileSync(path.join(tmp, file), content);
  fs.copyFileSync(path.join(ROOT, 'tools', 'serve.js'), path.join(tmp, 'tools', 'serve.js'));
  return tmp;
}
function rmTree(tmp) {   // this run's own temp folder only; fs.rmSync never follows a symlink
  if (!MADE.includes(tmp) || path.dirname(tmp) !== path.resolve(os.tmpdir()) || !/^cubby-home-same-/.test(path.basename(tmp))) return;
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
}
async function serveTree(tmp, port) {
  const child = spawn(process.execPath, [path.join(tmp, 'tools', 'serve.js')], { cwd: tmp, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '', exited = false;
  child.stdout.on('data', (d) => { said += d; }); child.stderr.on('data', (d) => { said += d; }); child.on('exit', () => { exited = true; });
  const base = 'http://127.0.0.1:' + port; const stop = Date.now() + 15000;
  for (;;) {
    if (exited) throw new Error('the temp tree server on ' + port + ' exited: ' + said.slice(0, 200));
    if (said.indexOf('serving ' + tmp + ' ') >= 0 || said.indexOf('serving ' + fs.realpathSync(tmp) + ' ') >= 0) { try { const r = await fetch(base + '/app/index.html'); if (r.ok) break; } catch (e) {} }
    if (Date.now() > stop) { child.kill(); throw new Error('the temp tree server never came up on ' + port); }
    await new Promise((r) => setTimeout(r, 150));
  }
  return { base, stop: () => new Promise((res) => { if (exited) return res(); child.once('exit', () => res()); try { child.kill(); } catch (e) { res(); } }) };
}
/* Mutants of the app. Each edit must apply exactly where it says, or the mutant proves nothing. `run` is what
   it is graded on (the sections, households and documents that can see it), `want` the assertion it must turn red. */
const APP_MUTANTS = [
  { id: 'B1', home: 'before', what: 'swaps away and hero in the registry', edits: [["[['away',0],['hero',0],", "[['hero',0],['away',0],"]], run: { sections: ['D0'], only: ['H4'] }, want: ['D0.H4.l1'] },
  { id: 'B2', home: 'before', what: 'puts the top slot below Quick log', edits: [["    ${slot('top')}\n    ${quickBlock}\n", "    ${quickBlock}\n    ${slot('top')}\n"]], run: { sections: ['D0'], only: ['H8'] }, want: ['D0.H8.frame'] },
  { id: 'B3', what: 'adds visit to the gentle list (one card at a time then waits it out)', edits: [["const gentle=['month','poster','child','install'];", "const gentle=['month','poster','child','install','visit'];"]], run: { sections: ['X2', 'D0'], only: ['H8'], docs: ['X2'] }, want: ['X2.H8.boot.locked', 'D0.H8.has-visit'] },
  { id: 'B4', what: 'voids the locks in the validator', edits: [["typeof id==='string' && anchorOf[id] && !locked[id] && out.home.hide.indexOf(id)<0", "typeof id==='string' && anchorOf[id] && out.home.hide.indexOf(id)<0"]], run: { sections: ['X1', 'X5'], only: ['H8'] }, want: ['X1.H8.boot.locked'], wantAny: /^X5-\d\d\.H8\.(boot|live)\.locked$/ },
  { id: 'B5', what: 'drops the server splice from homeOrder', edits: [["  if(s>=0 && s<order.indexOf('alerts')){ order.splice(s,1); order.splice(order.indexOf('alerts')+1,0,'server'); }\n", ""]], run: { sections: ['X4'], only: ['H11'], docs: ['X4'] }, home: 'both', want: ['X4.H11.boot.alerts-before-server'], wantToday: ['X4.H11.boot.order.feed'] },   // Today: the pills are above the whole feed whatever the order says, so the splice is seen as the card's place among the feed's own
  // From the skeptic's list (S/m/S1c, S6, S13), each a real way past the first version of this gate.
  { id: 'B6', what: 'swaps visit and month in the alerts registry (S1c: they never shared a household)', edits: [["['visit',1],['month',0]", "['month',0],['visit',1]"]], run: { sections: ['D0'], only: ['H13'] }, want: ['D0.H13.l1', 'D0.H13.order.alerts'] },
  { id: 'B7', what: 'deletes the app\'s boot read of the cached config (S6)', edits: [["    const c=localStorage.getItem(CONFIG_KEY);\n    if(c) cubbyApplyConfig(JSON.parse(c), true);\n", "    /* boot read removed */\n"]], run: { sections: ['cache'], only: ['H8', 'H11'] }, want: ['X1.H8.cache.removes-hero', 'X1.H11.cache.removes-hero', 'X4.H8.cache.order.feed', 'X4.H11.cache.order.feed'] },
  { id: 'B8', what: 'applies the cached config only after the first paint, then renders again', edits: [["    if(c) cubbyApplyConfig(JSON.parse(c), true);\n", "    if(c){ const t=setInterval(()=>{ if(document.querySelector('.home-today')){ clearInterval(t); cubbyApplyConfig(JSON.parse(c), true); render(); } },0); }\n"]], run: { sections: ['cache'], only: ['H8', 'H11'] }, want: ['X1.H8.cache.firstpaint.removes-hero', 'X4.H11.cache.firstpaint.order.feed', 'X1.H8.cache.firstpaint'], settledGreen: ['X1.H8.cache.removes-hero', 'X4.H11.cache.order.feed'] },
  { id: 'B9', what: 'reads the cached config in e2e boots without the flag (the reason for the skip is gone)', edits: [["if(!/[?&](e2e|fsemu)=/.test(location.search) || /[?&]cfgcache=1(&|$)/.test(location.search)){", "if(true){"]], run: { sections: ['cache'], only: ['H8'] }, want: ['X1.H8.cacheoff.l1'] },
  { id: 'B10', what: 'prints the consent banner a second time inside the hero (S13)', edits: [["w.hero = homeHidden('hero') ? '' : renderHero();", "w.hero = homeHidden('hero') ? '' : renderHero()+consentBanners();"]], run: { sections: ['D0'], only: ['H8'] }, want: ['D0.H8.l3n', 'D0.H8.text-once'] },
  { id: 'B11', what: 'lets a one-id list through the order validator (the typeof is gone)', edits: [["if(typeof id==='string' && anchorOf[id]===a && seen.indexOf(id)<0)", "if(anchorOf[id]===a && seen.indexOf(id)<0)"]], run: { sections: ['X3', 'D2'], only: ['H8'], docs: ['X3'] }, want: ['X3.H8.boot.locked', 'X3.H8.boot.order.feed', 'D2b.H8.boot.l1'] },
  // From the second skeptic (S2/mk.js): four ways past the first gate that EXPECTED did not pin.
  { id: 'B12', what: 'the consent banner keeps its elements and loses all its text (CONSENTEMPTY: text-once skips an empty widget)', edits: [["  w.consent = consentBanners();", "  w.consent = consentBanners().replace(/>[^<]+</g,'><');"]], run: { sections: ['D0', 'cache'], only: ['H8'] }, want: ['D0.H8.skipped'], wantAny: /^X[14]\.H8\.cache\.skipped$/ },
  { id: 'B13', what: 'the consent text moves into the hero and an empty consent shell stays behind (CONSENTMOVED)', edits: [["  w.consent = consentBanners();", "  w.consent = consentBanners().replace(/>[^<]+</g,'><'); const __ct=consentBanners().replace(/<[^>]*>/g,' ').replace(/\\s+/g,' ').trim();"], ["w.hero = homeHidden('hero') ? '' : renderHero();", "w.hero = homeHidden('hero') ? '' : renderHero().replace(/<\\/div>(\\s*)$/, (m,s)=>(__ct?'<p>'+__ct+'</p>':'')+'</div>'+s);"]], run: { sections: ['D0'], only: ['H8'] }, want: ['D0.H8.skipped', 'D0.H8.l3sub'] },
  { id: 'B14', what: 'the boot read writes the cached config back (WBACK: fromCache false)', edits: [["    if(c) cubbyApplyConfig(JSON.parse(c), true);\n", "    if(c) cubbyApplyConfig(JSON.parse(c), false);\n"]], run: { sections: ['cache'], only: ['H8', 'H11'] }, want: ['X1.H8.cache.stored', 'X4.H11.cache.stored'], settledGreen: ['X1.H8.cache.removes-hero', 'X4.H11.cache.order.feed'] },
  { id: 'B15', what: 'the dose pill gains one nested element, the same number of top-level ones (DOSEGROW)', edits: [["      al.dose += alertPill({edge:'med'", "      al.dose += (p=>p.replace('<div class=\"ap-body\">','<div class=\"ap-body\"><div class=\"ap-t\">Due right now, please</div>'))(alertPill({edge:'med'"], ["              {label:'Not now', act:'dismissMedAlert', args:[m.id,dueArg], kind:'quiet'}]});", "              {label:'Not now', act:'dismissMedAlert', args:[m.id,dueArg], kind:'quiet'}]}));"]], run: { sections: ['D0'], only: ['H2'] }, want: ['D0.H2.l3sub'], settledGreen: ['D0.H2.l3n'] },
  { id: 'B16', what: 'a document that orders the home empties the consent text, a no-document boot does not (the D1 to D5 and cache skipped checks need a mutant that D0 cannot see)', edits: [["  w.consent = consentBanners();", "  w.consent = Object.keys(CFG.home.order).length ? consentBanners().replace(/>[^<]+</g,'><') : consentBanners();"]], run: { sections: ['D0', 'D1', 'D5', 'cache'], only: ['H8'] }, want: ['D1.H8.boot.skipped', 'D1.H8.live.skipped', 'D5.H8.boot.skipped', 'D5.H8.live.skipped', 'X4.H8.cache.skipped'], settledGreen: ['D0.H8.skipped'] },
];
/* Today's own, in app/today.js: the pills' place, the top slot, and the line that says what came in. */
const TODAY_JS = 'app/today.js';
const PILLS = "    <!--a:alerts-->\n    ${p.alerts}\n    <!--/a:alerts-->\n";
const TODAY_MUTANTS = [
  { id: 'T1', file: TODAY_JS, what: 'the pills drop below the day on Today', edits: [[PILLS + "    ${p.wake}${p.changed}${p.rhythm}${p.handover}\n    ${bosDay(b, p)}\n", "    ${p.wake}${p.changed}${p.rhythm}${p.handover}\n    ${bosDay(b, p)}\n" + PILLS]], run: { sections: ['D0'], only: ['H8'] }, want: ['D0.H8.frame'] },
  { id: 'T2', file: TODAY_JS, what: 'the pills\' place is printed only on a day that has a pill', edits: [[PILLS, "    ${p.alerts?'<!--a:alerts-->'+p.alerts+'<!--/a:alerts-->':''}\n"]], run: { sections: ['D0'], only: ['H1', 'H8'] }, want: ['D0.H1.frame', 'D0.H1.read'], settledGreen: ['D0.H8.frame'] },
  { id: 'T3', file: TODAY_JS, what: 'the pills are printed with their place unmarked', edits: [[PILLS, "    ${p.alerts}\n"]], run: { sections: ['D0'], only: ['H8'] }, want: ['D0.H8.clean', 'D0.H8.frame', 'D0.H8.has-dose'] },
  { id: 'T4', file: TODAY_JS, what: 'a card is printed between the quick logs and the pills', edits: [["    ${p.quick}\n" + PILLS, "    ${p.quick}\n    <div class=\"promo\">Try Cubby Pro</div>\n" + PILLS]], run: { sections: ['D0'], only: ['H8'] }, want: ['D0.H8.frame'] },
  { id: 'T5', file: TODAY_JS, what: 'the top slot drops below the quick logs on Today', edits: [["    ${p.top}\n    ${movedLine(p.firstLine || p.wake)}\n    ${p.quick}\n", "    ${movedLine(p.firstLine || p.wake)}\n    ${p.quick}\n    ${p.top}\n"]], run: { sections: ['D0'], only: ['H8'] }, want: ['D0.H8.frame'] },
  { id: 'T6', what: 'Today is not told what came in while she was away', edits: [["handoff:away,", "handoff:'',"]], run: { sections: ['D0'], only: ['H4'] }, want: ['D0.H4.says-away'] },
];
/* Which mutants this run sees red. Today's run: every one of the app's that Today can see, Today's own, the reader's and the
   harness's. The other run: the ones marked for it, which only the Home from before can see or sees in its own way. */
const forRun = (list) => list.filter((m) => (TODAY ? m.home !== 'before' : m.home === 'before' || m.home === 'both'));
const wantOf = (m) => (TODAY && m.wantToday ? m.wantToday : m.want);
/* Mutants of the harness itself (not the app, not the reader), graded on the real tree. */
const HARNESS_MUTANTS = [
  { id: 'H1', what: 'drops the pageerror listener, so a page that throws looks clean', on: () => { ERRS_ON = false; }, off: () => { ERRS_ON = true; }, run: { sections: ['errors'], only: [] }, want: ['E.staged-seen'] },
  { id: 'H3', what: 'makes the .errors assertion unable to fail, so a thrown page error passes', on: () => { ERR_SOFT = true; }, off: () => { ERR_SOFT = false; }, run: { sections: ['errors'], only: [] }, want: ['E.staged-red'] },
  { id: 'H2', what: 'hands documents to the page as a JavaScript literal again (D3c\'s "__proto__" keys set a prototype)', on: () => { PARSE_MUTANT.on = true; }, off: () => { PARSE_MUTANT.on = false; }, run: { sections: ['D3'], only: ['H1', 'H8'], docs: ['D3c'] }, want: ['D3c.H1.boot.proto-own', 'D3c.H1.boot.l1', 'D3c.H1.live.proto-own'] },
];
/* Mutants of the reader (and the one normalisation of markup), graded on the real tree. */
const READER_RUN = { sections: ['fixtures'], only: [] };
const READER_MUTANTS = [
  { id: 'R1', what: 'ignores unbalanced markers', edits: [["stack.forEach((f) => problems.push('unclosed ' + f.kind + ':' + f.id));", ''], ["problems.push('close of ' + kind + ':' + id + ' without its open' + (top ? ' (open is ' + top.kind + ':' + top.id + ')' : ''));", '']], want: ['F.unclosed', 'F.stray', 'F.unclosed-eof'] },
  { id: 'R2', what: 'compares markup after taking every class attribute out', edits: [["return c.outerHTML;", "return c.outerHTML.replace(/ class=\"[^\"]*\"/g, '');"]], want: ['F.markup-class'] },
  { id: 'R3', what: 'does not report an element that no widget claims', edits: [["unclaimed.push((top.kind === 'a' ? top.id : 'alerts') + ' > ' + t);", '']], want: ['F.unclaimed', 'F.unclaimed-pill'] },
  { id: 'R4', what: 'puts the alert pills in the feed instead of their own anchor', edits: [["anchor = 'alerts';", "anchor = 'feed';"]], want: ['F.pills', 'F.good'] },
  { id: 'R5', what: 'drops a repeated widget id, so exactly once cannot be told from at least once', edits: [["if (anchor && anchors[anchor]) anchors[anchor].push(id);", "if (anchor && anchors[anchor] && anchors[anchor].indexOf(id) < 0) anchors[anchor].push(id);"]], want: ['F.repeat'] },
  { id: 'R6', what: 'compares markup after normalising every number away', norm: (s) => norm(s).replace(/\d+/g, '#'), want: ['F.markup-number'] },
  { id: 'R7', what: 'counts no elements between the markers', edits: [["f.n++; f.els.push(n);", "f.els.push(n);"]], want: ['F.counts'] },
  { id: 'R9', what: 'counts only the top-level elements, so a child added inside one is not seen', edits: [["f.s += 1 + n.querySelectorAll('*').length;", "f.s += 1;"]], want: ['F.subtree'] },
  { id: 'R8', what: 'reads every widget\'s text as empty, so a doubled banner cannot be told from one', edits: [["top.els.map((e) => e.innerText)", "top.els.map((e) => '')"]], want: ['F.text-once', 'F.text-twice'] },
];
function mutateReader(m) {
  if (!m.edits) return READER_SRC;
  let s = READER_SRC;
  for (const [a, b] of m.edits) { if (!s.includes(a)) throw new Error('reader mutant ' + m.id + ': its edit no longer applies to the reader (' + a.slice(0, 50) + ')'); s = s.split(a).join(b); }
  if (s === READER_SRC) throw new Error('reader mutant ' + m.id + ' did not change the reader');
  return s;
}
const optsFor = (run, base) => ({ sections: run.sections, only: run.only || [], docs: run.docs || [], seed: SEED, readerSrc: READER_SRC });
async function suite(browser, base, run, quiet) {
  RES = newRes(quiet);
  await (run.sections.includes('fixtures') ? fixturesSection(browser, run.readerSrc || READER_SRC) : Promise.resolve());
  const rest = run.sections.filter((s) => s !== 'fixtures');
  if (rest.length) await runSuite(browser, base, Object.assign({}, optsFor(run), { sections: rest, readerSrc: run.readerSrc || READER_SRC }));
  return RES;
}
async function selfTest(browser) {
  console.log('\nself-test on ' + ASKED_NAME + ': mutants of the app (each served from its own temp copy of the tree)' + (TODAY ? ' and of the reader' : ''));
  const APP = 'app/index.html';
  const src = fs.readFileSync(path.join(ROOT, APP), 'utf8');
  let caught = 0, bad = 0;
  const APPS = forRun(APP_MUTANTS.concat(TODAY ? TODAY_MUTANTS : [])), READERS = TODAY ? READER_MUTANTS : [], HARNESS = TODAY ? HARNESS_MUTANTS : [];
  const total = APPS.length + READERS.length + HARNESS.length;
  { // control: the unmutated temp copy passes everything the mutants are graded on
    const tmp = tempTree(APP, src), port = await pickPort(); const srv = await serveTree(tmp, port);
    try {
      let all = 0, failed = [];
      for (const m of APPS) { const r = await suite(browser, srv.base, m.run, true); all += r.pass; failed = failed.concat(r.failed.map((f) => m.id + ':' + f)); }
      const okc = failed.length === 0 && all > 0;
      console.log('  ' + (okc ? 'ok  ' : 'FAIL') + ' control: the unmutated temp copy passes ' + all + ' checks' + (okc ? '' : ', failing ' + failed.join(', ')));
      if (!okc) bad++;
    } finally { await srv.stop(); rmTree(tmp); }
  }
  for (const m of APPS) {
    const file = m.file || APP, src0 = file === APP ? src : fs.readFileSync(path.join(ROOT, file), 'utf8'), want = wantOf(m);
    let mut = src0, applied = true;
    for (const [from, to] of m.edits) { if (mut.split(from).length !== 2) { applied = false; break; } mut = mut.split(from).join(to); }
    if (!applied) { bad++; console.log('  FAIL ' + m.id + ': its edit no longer applies exactly once to ' + file + ', so this mutant proves nothing (update the mutants)'); continue; }
    const tmp = tempTree(file, mut), port = await pickPort(); const srv = await serveTree(tmp, port);
    try {
      const served = await (await fetch(srv.base + '/' + file)).text();
      if (served !== mut || served === src0) { bad++; console.log('  FAIL ' + m.id + ': the temp server is not serving the mutant ' + file); continue; }
      const r = await suite(browser, srv.base, m.run, true);
      const hit = want.filter((id) => r.failed.includes(id));
      if (m.wantAny) { const x = r.failed.filter((id) => m.wantAny.test(id)); if (x.length) hit.push(x.length + ' more checks of the family (' + x[0] + ' ...)'); else hit.length = 0; }
      const stillGreen = (m.settledGreen || []).filter((id) => r.failed.includes(id));   // a "late" mutant must leave the settled home right
      if (stillGreen.length) { bad++; console.log('  FAIL ' + m.id + ': ' + stillGreen.join(', ') + ' went red too, so this mutant is not the narrow change it says it is'); continue; }
      if (hit.length === want.length + (m.wantAny ? 1 : 0)) { caught++; console.log('  ok   ' + m.id + ' (' + m.what + ') caught by ' + hit.join(', ') + ' (' + r.fail + ' checks red in all)'); }
      else { bad++; console.log('  FAIL ' + m.id + ' was NOT caught on ' + want.join(', ') + ' (red: ' + (r.failed.slice(0, 8).join(', ') || 'nothing') + ')'); }
    } finally { await srv.stop(); rmTree(tmp); }
  }
  for (const m of READERS) {
    let src2; try { src2 = mutateReader(m); } catch (e) { bad++; console.log('  FAIL ' + m.id + ': ' + e.message); continue; }
    const saved = NORM; if (m.norm) NORM = m.norm;
    try {
      const r = await suite(browser, BASE, Object.assign({}, READER_RUN, { readerSrc: src2 }), true);
      const hit = m.want.filter((id) => r.failed.includes(id));
      if (hit.length === m.want.length) { caught++; console.log('  ok   ' + m.id + ' (' + m.what + ') caught by ' + hit.join(', ')); }
      else { bad++; console.log('  FAIL ' + m.id + ' was NOT caught on ' + m.want.join(', ') + ' (red: ' + (r.failed.join(', ') || 'nothing') + ')'); }
    } finally { NORM = saved; }
  }
  for (const m of HARNESS) {
    m.on();
    try {
      const r = await suite(browser, BASE, Object.assign({}, m.run, { readerSrc: READER_SRC }), true);
      const hit = m.want.filter((id) => r.failed.includes(id));
      if (hit.length === m.want.length) { caught++; console.log('  ok   ' + m.id + ' (' + m.what + ') caught by ' + hit.join(', ')); }
      else { bad++; console.log('  FAIL ' + m.id + ' was NOT caught on ' + m.want.join(', ') + ' (red: ' + (r.failed.slice(0, 8).join(', ') || 'nothing') + ')'); }
    } finally { m.off(); }
  }
  console.log('\nself-test: ' + caught + ' of ' + total + ' mutants caught');
  const left = MADE.filter((t) => fs.existsSync(t));
  console.log('  ' + (left.length ? 'FAIL' : 'ok  ') + ' temp trees: ' + MADE.length + ' made, ' + (MADE.length - left.length) + ' removed' + (left.length ? ' (left: ' + left.join(', ') + ')' : ''));
  return bad === 0 && caught === total && left.length === 0;
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'], downloadBehavior: downloadBehavior() });
  let ok = false;
  try {
    if (PRINT) { await printMode(browser); ok = true; }
    else {
      const ALL = ['fixtures', 'D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'X1', 'X2', 'X3', 'X4', 'X5', 'cache', 'errors'];
      const sections = SECTIONS.length ? SECTIONS : ALL;
      console.log('home-same on ' + ASKED_NAME + ': ' + BASE + '  sections ' + sections.join(' ') + (ONLY.length ? '  households ' + ONLY.join(',') : '') + '  seed ' + SEED);
      const t0 = Date.now();
      const r = await suite(browser, BASE, { sections, only: ONLY, docs: OPT('--docs').split(',').filter(Boolean) }, false);
      console.log('\n' + r.pass + ' passed, ' + r.fail + ' failed  (' + Math.round((Date.now() - t0) / 1000) + 's)');
      ok = r.fail === 0;
      console.log('HOME-SAME: ' + (ok ? 'PASS' : 'FAIL'));
      if (SELF) { const st = await selfTest(browser); console.log('HOME-SAME SELF-TEST: ' + (st ? 'PASS' : 'FAIL')); ok = ok && st; }
    }
  } catch (e) { console.log('FAIL home-same crashed: ' + ((e && e.stack) || e)); ok = false; }
  finally { await browser.close().catch(() => {}); }
  process.exit(ok ? 0 : 1);
})();
