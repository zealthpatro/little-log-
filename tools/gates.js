#!/usr/bin/env node
/* Run every gate in this repo, once, with one command.
 *
 * The repo had 24 instruments and 2 of them ran automatically. Nothing required anyone to look at
 * the other 22, so they rotted quietly: a design rule with no blocking check has a half-life of
 * about eight weeks here, and the third-party-tracker gate has been failing against production
 * while five public surfaces promise no third-party trackers.
 *
 * It also fixes a whole class of false PASS. The browser gates defaulted to four different ports
 * (8080, 8099, 8123, none), so running one bare in a shared checkout graded whatever server
 * happened to be listening, which is usually a DIFFERENT tree. This starts one server on a port
 * nothing else is using and passes that URL to every gate explicitly, so a pass is always a pass
 * for THIS working tree; it proves the server is this tree's before the first gate and after the last,
 * or refuses (see "The tree server" below).
 *
 *   node tools/gates.js              tree gates: everything that can be judged from this checkout
 *   node tools/gates.js --live       also check production (third-party trackers, shipped claims)
 *   node tools/gates.js --emulator   also run the Firestore rules suites (needs java + firebase-tools)
 *   node tools/gates.js --emulator-only   only the Firestore suites (what CI's emulator-shard legs run, 6 ways)
 *   node tools/gates.js --all
 *   --only=<name> filters the emulator tier too, so --emulator --only=household-guard runs one suite.
 *   --mutants          every mutation pass (nightly, and every CI job while plan item 14 is held there). Without
 *                      it a pass runs only when this change touched what it guards (its `mut` inputs,
 *                      tools/mut_select.js), against --changed=<rev> or, by default, the merge-base with origin/main.
 *   --browser-only     only the tree gates that need Chrome (the complement of --no-browser)
 *   --shard=i/N        only shard i of N (1-based) of whatever the other flags chose, split longest first by
 *                      tools/gate-times.json (tools/shard.js); CI runs N of these side by side and its
 *                      tree-complete job proves their union is the whole list. An invalid i/N exits 2.
 *   --list             print the names the other flags choose (mutation plan and shard applied), one per line,
 *                      then "# end of list: N gates", and exit: no tree server, no gate. tree-complete
 *                      compares the shards against it, and refuses a list that lacks that last line.
 *   --record-times=<f> write each gate's verdict and time to <f> as JSON (the shard, the flags, the results);
 *                      tree-complete reads these, and tools/shard.js --times-from=<f>,... refreshes the times.
 *
 * Every gate has a time limit, from tools/gate-times.json (see run() below): one that runs out is killed (its
 * process group and every process under it) and FAILS, naming its limit and its last line, and the run goes on.
 *
 * Exit code is non-zero if any REQUIRED gate fails, so CI and a pre-commit hook can both use it.
 */
const { spawn, execFileSync } = require('child_process');
const net = require('net');
const path = require('path');
const fs = require('fs');
const os = require('os');
const dl = require('./gate_downloads');

const ROOT = path.join(__dirname, '..');
const ARGS = process.argv.slice(2);
const has = (f) => ARGS.includes(f) || ARGS.includes('--all');
const EMU_ONLY = ARGS.includes('--emulator-only');
const LIVE = has('--live'), EMU = has('--emulator') || EMU_ONLY;
// CI runs on Linux without the Mac Chrome these gates drive, so it takes the Chrome-free subset.
// That is still 6 gates more than ran automatically before this file existed.
const NO_BROWSER = ARGS.includes('--no-browser');
const ONLY = (ARGS.find((a) => a.startsWith('--only=')) || '').slice(7);
/* --only=a,b runs every gate whose name contains a OR b (the nightly dry-run picks one of each tier). */
const onlyMatch = (name) => ONLY.split(',').filter(Boolean).some((x) => name.includes(x));
const MUTANTS = has('--mutants');
const CHANGED = (ARGS.find((a) => a.startsWith('--changed=')) || '').slice(10);
const BROWSER_ONLY = ARGS.includes('--browser-only');
const LIST = ARGS.includes('--list');
/* undefined when not given; '' when given empty, which is refused like any other bad shard. */
const SHARD = (() => { const a = ARGS.find((x) => x.startsWith('--shard=')); return a === undefined ? undefined : a.slice(8); })();
const RECORD = (ARGS.find((a) => a.startsWith('--record-times=')) || '').slice(15);

/* What each mutation pass guards (`mut`), for tools/mut_select.js: without --mutants a pass runs only when one of
   these changed (or the gate is new, or its entry or the runner changed); nightly runs every one with --mutants.
   The founder's call of 28 Nov 2026 (test-speed plan item 14). CI still passes --mutants on every job (ci-tier
   pins it) until branch protection requires tree-complete (emulator, the shard aggregator, it already does) and plan item 15 traces these. A trailing / is a directory. Wide on purpose: a
   missed input ships a weakened assertion for up to a day, an extra one costs a few minutes. mut_select's
   --self-test fails any entry whose file reads a repo path these leave out. mutOnly: the gate is only the
   mutants (its suite is a gate of its own, or it has none), so off means not run; otherwise off means the
   suite alone, without --self-test. */
const MUT_WORKER = ['worker.js', 'workers/', 'schema/', 'wrangler.toml', '.assetsignore', 'test/helpers/'];
const MUT_ADMIN = MUT_WORKER.concat(['tools/admin_assets_build.js', 'app/fonts/']);
const MUT_APP = ['app/', 'firestore.rules', 'storage.rules', 'firebase.json', 'tools/serve.js', 'tools/gate_downloads.js', 'tools/close_server.js', 'test/helpers/'];
const mutOf = (...xs) => [...new Set([].concat(...xs))];

// Gates that need a browser get `url`; the runner substitutes the real base URL it started.
const TREE = [
  { name: 'seo',            cmd: ['python3', 'tools/seo_check.py'] },
  { name: 'ask-index',      cmd: ['node', 'tools/build_ask_index.js', '--check'] }, // the app's question box must match the articles (28 Nov: a stale index served old UAE emergency numbers)
  /* Health copy: no reviewer notes in a served page or its JSON-LD, no other country's crisis line on a
     country's page, and the rewritten health FAQs held in lockstep with their JSON-LD. Each staged red first. */
  { name: 'health-copy',    cmd: ['node', 'tools/health_copy_check.js', '--self-test'] },
  { name: 'support-words',  cmd: ['node', 'tools/support_words_check.js', '--self-test'] },
  /* Health caution: every MEDICAL article carries the one caution under its title and links an official
     source in its sources list (docs/HEALTH-COPY-RULES.md); NON-MEDICAL ones carry the general line. */
  { name: 'health-caution', cmd: ['node', 'tools/health_caution_check.js', '--self-test'] },
  /* No deployed page may promise a vaccine reminder: Cubby queues medicine doses only. More than twenty
     pages promised "gentle reminders, so you never miss a dose". Visible text, meta and structured data. */
  { name: 'reminder-claims', cmd: ['python3', 'tools/reminder_claims_check.py', '--self-test'] },
  { name: 'claude-md',      cmd: ['node', 'tools/claudemd_check.js', '--self-test'] },
  { name: 'hooks',          cmd: ['node', 'tools/hooks_check.js', '--self-test'] },
  { name: 'window-const',   cmd: ['node', 'tools/window_const_check.js', '--self-test'] }, // a window.X read of a top-level const/let/class is always undefined
  /* One Node major everywhere, .nvmrc's: every setup-node step reads it and this node runs it (CI on 22 hid a hang the Mac's 26 never had, PR #90). */
  { name: 'node-parity',    cmd: ['node', 'tools/node_parity_check.js', '--self-test'] },
  /* Every route worker.js serves is in run_worker_first; an unlisted one is answered by the asset layer
     (/api/* and AASA failed in production 24-27 Nov 2026). */
  { name: 'worker-first',   cmd: ['node', 'tools/worker_first_check.js', '--self-test'] },
  { name: 'harness',        cmd: ['node', 'tools/harness_check.js', '--self-test'] },
  /* The daily merge train (docs/RELEASE-TRAIN.md): green PRs only, CACHE-only sw.js conflicts settled,
     real conflicts skipped and aborted, CACHE ends above production. Real git in a temp repo. */
  { name: 'train',          cmd: ['node', 'tools/train.js', '--self-test'] },
  /* test/helpers/app-record.js, which holds a test's hand-written record against one the app saved in the same run. */
  { name: 'app-record',     cmd: ['node', 'test/helpers/app-record.js', '--self-test'] },
  /* test/helpers/served-file.js, with which a test asks whether a server hands out this checkout's file: read whole, though a character falls across two pieces. */
  { name: 'served-file',    cmd: ['node', 'test/helpers/served-file.js', '--self-test'] },
  /* Two functions of one name in one scope: the later one wins and nothing says so. Read with Node's own acorn. */
  { name: 'name-twice',     cmd: ['node', 'tools/name_twice_check.js'] },
  { name: 'name-twice-red', cmd: ['node', 'tools/name_twice_check.js', '--self-test'] },
  { name: 'left-on-page',   cmd: ['node', 'tools/left_on_page_check.js'] }, // every variable the page changes is cleared when someone leaves, or is on the list with its reason
  { name: 'left-on-page-red', cmd: ['node', 'tools/left_on_page_check.js', '--self-test'] },
  /* Claims the app does not keep (item-by-item sharing, 170 countries, export for everyone). */
  { name: 'claims-truth',   cmd: ['python3', 'tools/claims_truth_check.py'] },
  { name: 'claims-truth-red', cmd: ['python3', 'tools/claims_truth_check.py', '--self-test'] },
  /* Clinical lock: a health page's words change only with 2+ clinician sign-offs at the new hash
     (docs/clinical-review/approved.json; reviewer details stay private in $CUBBY_SIGNOFFS) or a 14-day
     safety fix (docs/clinical-review/safety-fixes.json); other pages hold at tools/clinical-lock-baseline.json. */
  { name: 'clinical-lock',  cmd: ['node', 'tools/clinical_lock_check.js', '--self-test'] },
  /* One-command rollback (OPERATIONS.md, "If the app crashes after a release"): a temp origin and clone, the
     revert is right, CACHE moves forward past main and live, a dry run changes nothing, refusals refuse. */
  { name: 'rollback',       cmd: ['node', 'tools/rollback.js', '--self-test'] },
  /* The iOS launch smoke grades the NEWEST installed iOS runtime, never an older one with an iPhone on it. */
  { name: 'ios-sim-pick',   cmd: ['node', 'tools/ios_sim_pick.js', '--self-test'] },
  { name: 'deploy-excl',    cmd: ['node', 'tools/deploy_exclusion_check.js', '--self-test'] },
  /* What ships is a built copy of this tree (tools/build_site.js): our comments out, nothing else changed. Every
     other gate grades the source, so this one holds the two together. */
  { name: 'build-site',     cmd: ['node', 'tools/build_site_check.js', '--self-test'] },
  /* The guard that keeps gates out of ~/Downloads, and the helper that sends their files elsewhere. */
  { name: 'downloads-guard', cmd: ['node', 'tools/gates.js', '--self-test-downloads'] },
  { name: 'gate-downloads',  cmd: ['node', 'tools/gate_downloads.js', '--self-test', 'url'] },
  /* What the summary prints of a failing gate: every FAIL line and the 3 after it survive the elision. */
  { name: 'failure-excerpt', cmd: ['node', 'tools/gates.js', '--self-test-excerpt'] },
  /* A page error in a test with the real Firestore client says where it happened and what the server had just sent,
     never what was in it (24 Dec 2026). --self-test breaks the helper seven ways first.
     'url' because it opens Chrome: it serves its own page and ignores the address. */
  { name: 'crash-report', cmd: ['node', 'test/crash-report.test.js', '--self-test', 'url'] },
  /* Every gate has a time limit (run() below): a gate that never ends, and what it started, are killed, its FAIL line
     names the limit and its last line, the next gate runs; each signal the runner ends on takes the running gate
     with it; the header names the gates with no recorded time. Against a real runner in a temp tree, with thirteen
     mutants of it, each turning its own check red.
     limitS 600 until CI has timed it: its 47.7 s in gate-times.json is the Mac's (no CI run has run it yet), and of
     the 13 Chrome-free self-tests that take 5 s or more on the Mac, CI ran 10 over 1.25x slower, widget-parity 4.31x.
     At 4.31x this gate takes about 206 s, past the 191 s its Mac time gives it. Once a CI run's --record-times holds
     its time, put that in gate-times.json and drop this limitS. */
  { name: 'gate-limit',      cmd: ['node', 'tools/gates.js', '--self-test-gate-limit'], limitS: 600 },
  /* The runner grades THIS tree or refuses: another checkout's server on the port it would pick (at any
     address), its own serve.js dying, a server serving other bytes, the server lost mid-run, a stranger that
     takes 127.0.0.1 at its port mid-run, and a SIGTERM, a SIGALRM (nightly.sh's watchdog) or a SIGKILL to the
     runner alone, after which its serve.js must be gone, each staged against a real runner in a temp tree
     (--self-test-tree-server). */
  { name: 'tree-server',     cmd: ['node', 'tools/gates.js', '--self-test-tree-server'] },
  /* tools/close_server.js is for any local server Chrome talks to: close() + closeAllConnections(), bounded,
     one line when the bound is hit. On Node 24 and older (CI ran 22 until Dec 2026) a plain close() waits for Chrome's
     spare socket, 105-190 s a server, and held CI's tree 8/8 shard silent to its 45-minute limit on PR #90. Today it
     closes the servers of chaos, inapp-pro, usage-tracker, admin-ui, home-same, ios-signin, native-signin-link
     and tools/web_shots.js; other servers still close their own, and nothing checks adoption. Real sockets. */
  { name: 'close-server',    cmd: ['node', 'tools/close_server.js', '--self-test'] },
  { name: 'preg-tick-race', cmd: ['node', 'test/preg-tick-race.test.js', 'url'] },
  { name: 'quick-saves',    cmd: ['node', 'test/quick-saves.test.js', 'url'] }, // the server's answer to one save never takes away the next, not yet sent
  { name: 'two-caregivers', cmd: ['node', 'test/two-caregiver-journey.test.js', 'url'] },
  { name: 'wide-sheet',     cmd: ['node', 'test/wide-sheet.test.js', 'url'] },   // a closed sheet never peeks under the framed wide layout (iPad, desktop)
  { name: 'mkt-contrast',   cmd: ['node', 'tools/marketing_contrast_check.js', 'url'] },
  { name: 'type',           cmd: ['node', 'tools/type_check.js', 'url'] },
  /* config/app reaches every phone with no deploy and no review, so the validator in front of it is
     held to a written contract: plain text, known hosts, locked safety widgets, nothing dropped. */
  { name: 'config',         cmd: ['node', 'tools/config_check.js', '--self-test'] },
  /* Every script holding the admin key uses firebase-admin's modular entry points: 14 dropped the
     namespace API and Cubby Ops crashed on it (16 Nov 2026). The self-test reads main's broken ops.js. */
  { name: 'admin-sdk',      cmd: ['node', 'tools/admin_sdk_check.js', '--self-test'] },
  /* nav-links(live)'s matcher, held red against this repo's own 404 page, and its live half held to node:https
     (fetch() sends no navigation header, so it passed against the broken production). */
  { name: 'nav-links',      cmd: ['node', 'tools/live_nav_check.js', '--self-test'] },
  /* The post-deploy boot check's rules held red without a browser: an uncaught error, a first screen never
     reached, a missing engine, a CACHE behind the checkout, health or AASA not 200 (each against a staged
     server), and the wiring: nav-links(live) runs it and .github/workflows/live-boot.yml retries and files prod-down. */
  { name: 'live-boot',      cmd: ['node', 'tools/live_boot_check.js', '--self-test'] },
  /* The alert pills are one component now, and their buttons are named actions run by one listener.
     The contract (escaped text, ids as data, a closed registry) is held statically here... */
  { name: 'alert-pill',     cmd: ['node', 'tools/alert_pill_check.js', '--self-test'] },
  /* The second component, the icon-title-subtitle row, held the same way; it also ratchets the
     hand-written .set-item rows that are left, so they can only move onto it. */
  { name: 'set-item',       cmd: ['node', 'tools/set_item_check.js', '--self-test'] },
  /* The third, the card that asks her one thing (coach marks, the install card, the team's card from
     config). Seen red on a5d014c8, the tree before it: 11 of 13 checks. Its calls come from tools/js_scan.js,
     which lexes the scripts, and check 13 runs the real call sites. It ratchets the cards the modules
     still write themselves and the other ask looks, so none can grow. */
  { name: 'ask-card',       cmd: ['node', 'tools/ask_card_check.js', '--self-test'] },
  /* The fourth component, the chip rail (chip, chipRow): the Health log sheets' rails, one of which carried a
     doctor's id, written by any member of the circle, inside an onclick string. Escaping, actions as values,
     the class, the icon, the rail, two goldens, purity, the four sheets, exact ratchets on the hand-written
     chips and rails left (20 and 12), registry acts and raw text at every call, and exactly seven call sites.
     Seen red on ff530a4c, the tree before it: 12 of 12 checks. */
  { name: 'chip',           cmd: ['node', 'tools/chip_check.js', '--self-test'] },
  /* The fifth component, the segmented control (segRow): 17 strips were hand-written, 16 of them with onclick
     strings (a guardian's uid, which a member of the circle writes, among their values), plus setItem's own.
     Escaping, actions as values, the classes, ids and group label, the strip, three goldens, purity, an
     exact ratchet at 0 on hand-written .seg and .seg-full however the class is built (a ternary, a
     concatenation, className, classList), registry acts and raw text at every call (setItem's strips too),
     exactly 18 call sites with no other use, and every option's label matching the value it sends (On sends
     true, Boy sends M, by a table in the gate). Seen red on 3e11a036, the tree before it: 12 of 12. */
  { name: 'seg',            cmd: ['node', 'tools/seg_check.js', '--self-test'] },
  /* Layer 2: the words of the Pro sheet and one home card can come from config/app. Held to a written
     contract: today's sheet with no layout, closed lists, the card after the alerts and never in loss. */
  { name: 'sdui-layout',    cmd: ['node', 'tools/sdui_layout_check.js', '--self-test'] },
  /* The operator's one command for config/app. Its examples (docs/config-app.md) and the file it writes
     (docs/config-app.json) are held to the app's own validator, so the guide cannot drift from the code. */
  { name: 'config-app',     cmd: ['node', 'tools/config_app.js', '--self-test'] },
  /* ...and the dose pill's ways out are tapped for real here. It was orphaned until the AlertPill
     migration: the only test that taps In 15 min and Not now on the pill, and nothing ran it. With the
     listener broken it fails 12 checks; that was watched on 2026-10-27 before it was wired. It reads the
     dose pill, not any pill: the month card sits beside it 89 days a year. It cannot judge a missed
     "set times" slot in the four minutes around midnight, and fails there rather than guess. */
  { name: 'medalarm',       cmd: ['node', 'tools/medalarm_test.js', 'url'] },
  /* One dose, one alert, however many tabs are open; and a tab nobody is looking at never uses the alert up. */
  { name: 'medalarm-tabs',  cmd: ['node', 'tools/medalarm_two_tabs_test.js', 'url', '--self-test'], mut: mutOf('tools/medalarm_two_tabs_test.js', MUT_APP, 'tools/gate_downloads.js') },
  { name: 'grid',           cmd: ['node', 'tools/grid_check.js'] },
  { name: 'type-scale',     cmd: ['node', 'tools/type_scale_check.js'] },
  /* design-doc checks design/DESIGN-SYSTEM.md against the code in both directions, which is the
     only thing keeping that file from turning into decoration. It was held back when it landed
     because it matched sentences and the radius consolidation broke it by CORRECTING the prose it
     was matching; it now reads token-keyed table rows and takes the list of tokens from :root, so
     rewording is free and a dropped row is a failure. It runs first of the design gates, because
     when it and one of them both go red, the one below is usually the cause and this is the
     symptom. */
  { name: 'design-doc',      cmd: ['node', 'tools/design_doc_check.js', 'url'] },
  { name: 'component-dupe',  cmd: ['node', 'tools/component_dupe_check.js', 'url'] },
  { name: 'csub',           cmd: ['node', 'tools/csub_check.js', 'url'] },
  { name: 'entry-photo-save', cmd: ['node', 'test/entry-photo-save.test.js', 'url', '--self-test'], mut: mutOf('test/entry-photo-save.test.js', MUT_APP) }, // an entry is logged once, for its own child, with or without its photo; the album takes only a photo that is saved
  { name: 'header-long-name', cmd: ['node', 'test/header-long-name.test.js', 'url', '--self-test'], mut: mutOf('test/header-long-name.test.js', MUT_APP) }, // a long baby name gives way, the light and settings buttons keep their place
  { name: 'touch-target',    cmd: ['node', 'tools/touch_target_check.js', 'url'] },
  { name: 'ipad-duo-polish', cmd: ['node', 'test/ipad-duo-polish.test.js', 'url'] },
  { name: 't88-ios-email-first', cmd: ['node', 'test/t88-ios-homescreen-email-first.test.js', 'url'] },
  /* While Cubby keeps things quiet for one parent, her Home congratulates nobody and offers nothing; a dose, a vaccine,
     an illness, a fever and a visit still show. --self-test: 11 broken copies, each turns its own row red. */
  { name: 'quiet-home',      cmd: ['node', 'test/quiet-home.test.js', 'url', '--self-test'], mut: mutOf('test/quiet-home.test.js', MUT_APP) },
  { name: 't86-loss-notes', cmd: ['node', 'test/t86-loss-notes.test.js', 'url'] },
  { name: 't87-undo-firstrun-meds', cmd: ['node', 'test/t87-undo-firstrun-meds.test.js', 'url'] },
  /* T124: Undo and the reminder, tapped with page.touchscreen at their own place, never .click(); the five
     Undo toasts at 390 and 320, light and night. Red on main: Undo inherited .toast's pointer-events:none. */
  { name: 'toast-tap', cmd: ['node', 'test/toast-tap.test.js', 'url'] },
  /* Every tab, Settings, a sheet and each toast state: a visible control a touch cannot reach (pointer-events:none),
     or an invisible layer that catches one, is red. Red on main for both T124 faults; --self-test plants one of each. */
  { name: 'tap-reach', cmd: ['node', 'test/tap-reach.test.js', 'url'] },
  // T126: Undo toasts one line at 390 and never cut at 320; Undo stays 8 s and its clock stops under a finger
  { name: 'toast-fit', cmd: ['node', 'test/toast-fit.test.js', 'url'] },
  { name: 'tap-reach-self', cmd: ['node', 'test/tap-reach.test.js', 'url', '--self-test'] },
  { name: 'contrast',        cmd: ['node', 'tools/contrast_check.js', 'url'] },
  { name: 'motion',          cmd: ['node', 'tools/motion_check.js', 'url'] },
  { name: 'surface-token',   cmd: ['node', 'tools/surface_token_check.js', 'url'] },
  { name: 'shortcuts',       cmd: ['node', 'tools/shortcuts_check.js', 'url'] },
  { name: 'ask-emergency',   cmd: ['node', 'tools/ask_emergency_check.js', 'url'] },
  { name: 'temp-units',      cmd: ['node', 'tools/temp_units_fever_check.js', 'url'] },
  { name: 'illness-dose',    cmd: ['node', 'tools/illness_dose_integrity_check.js', 'url'] },
  { name: 'preg-deeplink',   cmd: ['node', 'tools/preg_deeplink_lmp_check.js', 'url'] },
  { name: 'preg-week',       cmd: ['node', 'tools/preg_week_rounding_check.js', 'url'] },
  { name: 'caregiver-write', cmd: ['node', 'tools/caregiver_write_check.js', 'url'] },
  { name: 'caregiver-read',  cmd: ['node', 'tools/caregiver_read_check.js', 'url'] },
  { name: 'loss-keepsake',   cmd: ['node', 'tools/loss_keepsake_check.js', 'url'] },
  { name: 'teach',          cmd: ['node', 'tools/teach_gate.js'] },
  /* The craft gate reads the marketing site, the article library, the app's strings and every shipped
     stylesheet for the tells agent-made work leaves (em dashes, buzzwords, placeholders, neon glows, hover
     zoom, lost focus rings). Hard checks are at zero; the rest is a per-file ratchet in
     tools/craft-baseline.json. The self-test runs the real tree first, then stages every tell red and every
     brand ruling (uppercase labels, middle-dot meta, eyebrows, border-left stripes) green. Static, about 2 s. */
  { name: 'craft',          cmd: ['node', 'tools/craft_check.js', '--self-test'] },
  { name: 'perf',           cmd: ['node', 'tools/perf_check.js', 'url'] },
  { name: 'home-truth',     cmd: ['node', 'tools/home_truth_check.js', 'url'] },
  { name: 'report-truth',   cmd: ['node', 'tools/report_truth_check.js', 'url'] },
  { name: 'bottle-units',   cmd: ['node', 'tools/bottle_units_check.js', 'url'] }, // 01: bottle totals are one physical amount whatever the unit or order: day recap, copied week, printed report, the unit toggle
  { name: 'voice-nap',      cmd: ['node', 'tools/voice_nap_check.js', 'url'] }, // "she is awake" ends a running nap; a spoken unit leaves the household's unit
  { name: 'photo-export',   cmd: ['node', 'tools/photo_export_check.js', 'url', '--self-test'], mut: mutOf('tools/photo_export_check.js', MUT_APP) }, // the copy a family downloads holds every photo their record names, and says what this phone does not hold yet
  { name: 'milestone-photo', cmd: ['node', 'tools/milestone_photo_check.js', 'url'] }, // 08: the photo picked in either milestone editor is the photo the milestone keeps; a failed, doubled or overtaken save stores nothing wrong
  { name: 'journey-late-save', cmd: ['node', 'tools/journey_late_save_check.js', 'url'] }, // 05: a scrapbook moment whose photo answers late is kept on its own card and child
  { name: 'info-dot',       cmd: ['node', 'tools/info_dot_check.js', 'url'] },
  { name: 'flow-walk',      cmd: ['node', 'tools/flow_walk.js', 'url'] },
  { name: 'sleep-timer',    cmd: ['node', 'tools/sleep_timer_check.js', 'url'] },
  { name: 'preg-safety',    cmd: ['node', 'tools/preg_safety_check.js', 'url'] },
  { name: 'illness-report', cmd: ['node', 'tools/illness_report_check.js', 'url'] },
  { name: 'ritual-flow',    cmd: ['node', 'tools/ritual_flow_check.js', 'url'] },
  { name: 'quality',        cmd: ['node', 'tools/quality_check.js', 'url'] },
  { name: 'undo-away',      cmd: ['node', 'tools/undo_away_check.js', 'url'] },
  { name: 'birth-weight',   cmd: ['node', 'tools/birth_weight_check.js', 'url'] },
  { name: 'nappy-note',      cmd: ['node', 'tools/nappy_note_check.js', 'url'] },
  { name: 'poster-beat',     cmd: ['node', 'tools/poster_second_beat_check.js', 'url'] },
  { name: 'poster-beat-before', cmd: ['node', 'tools/poster_second_beat_check.js', 'url', '--home-before'] }, // the same, on the Home from before (test/helpers/home-before.js)
  { name: 'poster-layout',   cmd: ['node', 'tools/poster_layout_check.js', 'url'] },
  { name: 'album-copy',      cmd: ['node', 'tools/album_copy_check.js', '--self-test'] },   // Album copy (T51): no em dash, possessive inside the bold name; seen red on 4db9d98e
  { name: 'grow-video',      cmd: ['node', 'test/grow-video.test.js', 'url'] },   // Watch them grow (6A): seen red on 6731b9de before the feature, 16 of 25 failing
  { name: 'album-s2',        cmd: ['node', 'test/album-s2.test.js', 'url'] },   // Album S2 + boards 1A-5A (founder 24 Dec 2026); seen red on 34f1d47a, 54 of 64 failing
  { name: 'card-text',       cmd: ['node', 'test/card-text.test.js', 'url'] },   // words drawn on a photo never touch; seen red on 0023ee72
  { name: 'vax-cal-row',     cmd: ['node', 'tools/vax_cal_row_check.js', 'url'] },
  { name: 'reminders-row',   cmd: ['node', 'tools/reminders_row_check.js', 'url'] },
  { name: 'wake-window',     cmd: ['node', 'tools/wake_window_voice_check.js', 'url', '--self-test'] },
  { name: 'wake-window-before', cmd: ['node', 'tools/wake_window_voice_check.js', 'url', '--self-test', '--home-before'] }, // the same, on the Home from before
  /* Today's rhythm (spec 2026-12-24): the hand-over note is an allowlist, planted medicine, mood and pregnancy entries
     never reach it; midnight, a clock change and twins. Pure node, plus the sheet's and the card's own code from index.html
     run in node. Every broken copy listed in the file seen red. */
  { name: 'rhythm',          cmd: ['node', 'tools/rhythm_check.js', '--self-test'], mut: mutOf('tools/rhythm_check.js', 'app/rhythm.js', 'app/index.html', 'app/sw.js') },
  { name: 'changed',         cmd: ['node', 'tools/changed_check.js', '--self-test'], mut: mutOf('tools/changed_check.js', 'app/changed.js', 'app/rhythm.js', 'app/since-rules.js', 'app/usage-allowlist.js', 'app/index.html') },
  { name: 'fever-net',       cmd: ['node', 'tools/fever_safety_net_check.js', 'url'] },
  { name: 'family-entry',    cmd: ['node', 'tools/family_entry_mode_check.js', 'url'] },
  { name: 'first-entry',     cmd: ['node', 'tools/first_entry_line_check.js', 'url'] },
  { name: 'quick-minweek',   cmd: ['node', 'tools/quick_minweek_check.js', 'url'] },
  { name: 'preg-bp-row',     cmd: ['node', 'tools/preg_bp_row_check.js', 'url'] },
  { name: 'cycle-median',    cmd: ['node', 'tools/cycle_median_check.js', 'url'] },
  { name: 'preg-weeks-cal',  cmd: ['node', 'tools/preg_weeks_cal_check.js', 'url'] },
  { name: 'preg-fruit',      cmd: ['node', 'tools/preg_fruit_check.js', 'url'] },   // every week has its painting within budget, none precached; none after a loss, kept memories in words
  /* Words a parent reads: "an apple" not "a apple" on every size surface, the .ics included; the memory
     card and Stats say nappy, not diaper; the family games page says "1 guess", and the strips and the
     stats poster say "1 nappy". Seen on real screens. */
  { name: 'wording',        cmd: ['node', 'tools/wording_check.js', 'url'] },
  { name: 'week-detail',     cmd: ['node', 'tools/week_detail_check.js', 'url'] },   // every week-detail line sourced and text-locked; partner heading; nothing after a loss
  { name: 'timer-banner',    cmd: ['node', 'tools/timer_banner_tap_check.js', 'url'] },
  { name: 'timer-banner-before', cmd: ['node', 'tools/timer_banner_tap_check.js', 'url', '--home-before'] }, // the same, on the Home from before
  { name: 'jaundice',        cmd: ['node', 'tools/jaundice_symptom_check.js', 'url'] },
  /* The ask card, tapped for real: a coach mark's Got it and the install card's Not now remember what they
     should, and Add to home screen reaches the guided install. The static ask-card gate holds the markup.
     Seen red on a copy whose Got it, Not now and Add to home screen each carried the wrong action or value. */
  { name: 'ask-card-taps',   cmd: ['node', 'tools/ask_card_taps_check.js', 'url'] },
  /* The chip rail, tapped for real in the four Health sheets: each tap lands in the draft the sheet saves, a
     doctor is chosen and let go by the id the household wrote, and an id with quotes, brackets and an
     ampersand arrives exactly. Seen red on a copy whose doctor chip dropped its id. */
  { name: 'chip-taps',       cmd: ['node', 'tools/chip_taps_check.js', 'url'] },
  /* The segmented controls, tapped for real at 320px: every button of every strip, each as a round trip with
     the state read before and after (Log and Album's tabs, the stage sheet, the sex control in four sheets,
     reminders, news and Offers, quiet hours, guardians with a uid carrying quotes and brackets, the guess
     game and every reveal, gentle mode, every condition, glucose timing, nausea). After each tap the strip
     shows its options and marks what the state says. Seen red on 42 copies, each breaking one button. */
  { name: 'seg-taps',        cmd: ['node', 'tools/seg_taps_check.js', 'url'] },
  { name: 'relative-when',   cmd: ['node', 'tools/relative_when_check.js', 'url'] },
  { name: 'gest-age',        cmd: ['node', 'tools/gest_age_at_birth_check.js', 'url'] },
  { name: 'night-home',      cmd: ['node', 'tools/night_home_check.js', 'url'] },
  { name: 'night-home-before', cmd: ['node', 'tools/night_home_check.js', 'url', '--home-before'] }, // the same, on the Home from before
  { name: 'yesterday-card',  cmd: ['node', 'tools/yesterday_card_check.js', 'url'] },
  { name: 'head-circ',       cmd: ['node', 'tools/head_circ_check.js', 'url'] },
  { name: 'preg-archive',    cmd: ['node', 'tools/preg_archive_check.js', 'url'] },
  { name: 'trying-survivor', cmd: ['node', 'tools/trying_survivor_check.js', 'url'] },
  { name: 'appt-time',       cmd: ['node', 'tools/appt_time_place_check.js', 'url'] },
  { name: 'kick-baseline',   cmd: ['node', 'tools/kick_baseline_check.js', 'url'] },
  { name: 'birthplan',       cmd: ['node', 'tools/birthplan_summary_check.js', 'url'] },
  { name: 'nappy-colour',    cmd: ['node', 'tools/nappy_colour_check.js', 'url'] },
  { name: 'med-limits',      cmd: ['node', 'tools/med_limits_check.js', 'url'] },
  { name: 'things-to-ask',   cmd: ['node', 'tools/things_to_ask_check.js', 'url'] },
  { name: 'pump-stash',      cmd: ['node', 'tools/pump_stash_check.js', 'url'] },
  { name: 'solids',          cmd: ['node', 'tools/solids_structured_check.js', 'url'] },
  { name: 'csv-import',      cmd: ['node', 'tools/csv_import_check.js', 'url'] },
  { name: 'manifest-shots',  cmd: ['node', 'tools/manifest_shots_check.js', 'url'] },
  { name: 'precon-shared',   cmd: ['node', 'tools/precon_shared_check.js', 'url'] },
  { name: 'preg-proof',      cmd: ['node', 'tools/preg_proof_line_check.js', 'url'] },
  { name: 'ask-box',         cmd: ['node', 'tools/ask_box_check.js', 'url'] },
  { name: 'illness-start',  cmd: ['node', 'tools/illness_start_check.js', 'url'] },
  { name: 'appt-ics',       cmd: ['node', 'tools/appt_ics_check.js', 'url'] },
  { name: 'feed-tile',      cmd: ['node', 'tools/feed_tile_guard_check.js', 'url'] },
  { name: 'getstarted',     cmd: ['node', 'tools/getstarted_author_check.js', 'url'] },
  { name: 'notes-unseen',   cmd: ['node', 'tools/notes_unseen_check.js', 'url'] },
  { name: 'preg-canwrite',  cmd: ['node', 'tools/preg_log_canwrite_check.js', 'url'] },
  /* Who is pregnant comes from the journey's ownerUid, never a relationship label. Plants the old
     label rule into the page on every run and fails if that stops going red. */
  { name: 'carrier-view',   cmd: ['node', 'tools/carrier_view_check.js', 'url'] },
  { name: 'preg-session',   cmd: ['node', 'tools/preg_session_resume_check.js', 'url'] },
  { name: 'support-reach',  cmd: ['node', 'tools/support_reach_check.js', 'url'] },
  { name: 'vax-calendar',   cmd: ['node', 'tools/vax_calendar_check.js', 'url'] },
  { name: 'homelogs',       cmd: ['node', 'tools/homelogs_gate.js', 'url'] },
  { name: 'offline',        cmd: ['node', 'tools/offline_gate.js', 'url'] },
  /* The built copy (what ships) in Chrome: every page the same document as its source, and the app boots the same.
     It serves both trees itself, so it ignores the url, which marks it as a browser gate. */
  { name: 'built-file',     cmd: ['node', 'tools/built_file.js', '--self-test'] },   // "is this commit live?" asks what it serves, on both sides of the built deploy
  { name: 'built-app',      cmd: ['node', 'tools/build_site_check.js', '--browser', 'url'] },
  /* Nunito Sans and Fraunces are kept from the first open and after every release, in a real Chrome with the server
     gone; a font answering 500 or never answering does not hold up a new version. Seen red on bd7284b3 (#130), and
     on four breaks: the fonts put in ASSETS, no time limit, a cached fonts.css trusted, a 500 kept. Its own
     servers; 'url' only marks it as a Chrome gate. */
  { name: 'offline-fonts',  cmd: ['node', 'test/offline-fonts.test.js', 'url'] },
  /* A link into Cubby (each home-screen shortcut, an invite, a sign-in link) opens the saved app with no signal and
     when our server answers 5xx, on a server that redirects /app/index.html as production does: that redirect broke
     it on the live site only. A 404 stays a 404 and no error is saved. Its own servers. */
  { name: 'sw-saved-app',   cmd: ['node', 'test/sw-saved-app.test.js', 'url'] },
  { name: 'sw-saved-app-mut', cmd: ['node', 'test/sw-saved-app.test.js', 'url', '--self-test'], mut: mutOf('test/sw-saved-app.test.js', MUT_APP), mutOnly: true },
  /* The one splash, frame by frame from the first paint: never a loader, never two splashes, never a
     blank frame, gone once the first screen is up; and the iOS launch screen waits for it (launchAutoHide
     false, a safety hide at 8 s, and a NATIVE one in native-ios/App/CubbyLaunch.swift that gives touches
     back). Cold slow, warm and signed-in boots; and nothing put in front of her before the first screen
     (the invite question, the invite notes) is under it. Seen red on gh/main 747bfdfe, the last two on 91eda505. */
  { name: 'splash',         cmd: ['node', 'tools/splash_check.js', 'url'] },
  /* The splash controller on a virtual clock: pre-boot sheets and notes take it down, the face is placed
     from the app's real safe areas (a Face ID iPad was 20 pt off), the lines restart after the fail card.
     Seen red on 91eda505. */
  { name: 'splash-unit',    cmd: ['node', 'test/splash-unit.test.js'] },
  /* The native launch screen as the system is handed it: no launch image over 1024 px (a 2732 px one drew
     every cold start BLACK until 2026-12-17), every image and colour the storyboard names exists, also in the
     compiled Assets.car, cream in dark mode too, and the bear's size and place are the web splash's. Goes red
     on purpose five or six ways each run (the plants). Seen red on 75551407, the 49.1 build. */
  { name: 'launch-screen',  cmd: ['node', 'tools/launch_screen_check.js'] },
  /* A boot script lost or broken (store-firebase.js, firebase-init.js) gives a calm card and "Try again",
     never a blank screen with nothing to tap. Seen red on gh/main 747bfdfe (body '' for 12 s). */
  { name: 'boot-lost-script', cmd: ['node', 'test/boot-lost-script.test.js', 'url'] },
  /* test/helpers/boot-wait.js, what a gate waits on after a seeded reload instead of a fixed sleep: a booted reload
     goes through with its seed in state, and so does ?e2e=onboard, which empties state on purpose; a lost
     store-firebase.js (service worker bypassed, under it, and under a screen that looks booted), a lost SDK file, a
     seed gone from storage and no navigation at all each throw a BootFailure that names what broke. Booted is three
     conditions (a new document, the e2e boot, the seed in state), each red without it (docs/TESTING.md). */
  { name: 'boot-wait',      cmd: ['node', 'test/boot-wait.test.js', 'url'] },
  /* apis.google.com held open never holds the door shut: declined at launch in the app, 4 s on a phone
     browser. Seen red on gh/main 747bfdfe (auth never resolved). */
  { name: 'auth-gapi-bound', cmd: ['node', 'test/auth-gapi-bound.test.js', 'url'] },
  /* The page coming back from a redirect sign-in gives Google's helper 20 s, not 4: finishing the
     sign-in needs it. Seen red on 91eda505. */
  { name: 'auth-gapi-redirect', cmd: ['node', 'test/auth-gapi-redirect.test.js'] },
  { name: 'sitesw',         cmd: ['node', 'tools/sitesw_gate.js', 'url'] },
  { name: 'stack',          cmd: ['node', 'tools/stack_check.js', 'url'] },
  { name: 'probe-today',    cmd: ['node', 'tools/probe_today.js', 'url'] },   // try branch only: measures, asserts nothing
  { name: 'probe-pairs',    cmd: ['node', 'tools/probe_pairs.js', 'url'] },   // try branch only: before and after for the founder's list, asserts nothing
  { name: 'probe-live',     cmd: ['node', 'tools/probe_live.js', 'url'] },    // try branch only: the live Home (main, v561) beside the new one, asserts nothing
  { name: 'pad',            cmd: ['node', 'tools/pad_audit.js', 'url'] },
  { name: 'recently-deleted-purge', cmd: ['node', 'test/recently-deleted-purge.test.js'] }, // removing and clearing photos: who may delete what, and what waits in Recently deleted
  { name: 'blob-clobber',   cmd: ['node', 'test/blob-clobber.test.js'] },
  { name: 'glucose-unit',   cmd: ['node', 'test/glucose-unit.test.js', '--self-test'] }, // a glucose reading keeps the unit it was taken in: the visit report, the list of readings, and as it is saved
  { name: 'end-sheet',      cmd: ['node', 'test/end-sheet.test.js', '--self-test'] }, // the closing sheet closes the pregnancy it was opened on, never one that took its place while it was up
  { name: 'half-typed',     cmd: ['node', 'test/half-typed.test.js', '--self-test'] }, // an allergy half typed for one child is never in another child's box, nor a due date typed earlier in a form opened now
  { name: 'blob-merge',     cmd: ['node', 'test/blob-merge.test.js'] },     // a pending edit survives a snapshot: the real merge, hold and re-baseline
  { name: 'kept-list',      cmd: ['node', 'test/kept-list.test.js'] },      // what she keeps after a pregnancy, on more than one device: each sends its own changes, entry by entry (with its broken copies)
  { name: 'shared-pictures', cmd: ['node', 'test/shared-pictures.test.js'] }, // which pictures a phone asks for when a pregnancy is shared with it: those it names, and those of his own keepsake (with its broken copies)
  { name: 'boot-one-account', cmd: ['node', 'test/boot-one-account.test.js'] }, // a boot answers only the account it started for (red on main 0ad138a3)
  { name: 'quick-close',    cmd: ['node', 'test/quick-close.test.js'] },    // an entry logged just before a reload or close is kept: flush on hide, outbox, guarded replay, her own unanswered save is never someone else's change (T120)
  { name: 'history-failsafe', cmd: ['node', 'test/history-after-failsafe.test.js'] }, // a failsafe boot still reads the whole history (red on gh/main 747bfdfe)
  { name: 'outbox-boot',    cmd: ['node', 'test/outbox-old-entry.test.js'] },  // a stored outbox never stops the boot; an old entry's edit is kept (red on gh/main 747bfdfe)
  { name: 'refused-save',   cmd: ['node', 'test/refused-save-toast.test.js'] }, // a refused save is said once, in DESIGN.md §A7 voice (red on gh/main 747bfdfe)
  { name: 'household-first', cmd: ['node', 'test/household-first.test.js'] }, // her family starts from this phone's copy; offers are looked up behind it (red on gh/main 747bfdfe); a server that names no family reloads too (red on 91eda505)
  { name: 'join-pointer-batch', cmd: ['node', 'test/join-pointer-batch.test.js'] },   // T92: each join and its fallback carry her pointer in the one batch
  { name: 'dose-ticket',    cmd: ['node', 'test/dose-ticket.test.js'] },
  /* dose-ticket proves a ticket cannot be forged; this proves only a current owner or caregiver can
     get or redeem one. Drives the real worker.js; --self-test re-breaks a temp copy of it. */
  { name: 'dose-membership', cmd: ['node', 'test/dose-membership.test.js', '--self-test'] },
  /* What the "Log it" button SAYS for every answer /api/dose gives: "Dose logged" only for a dose written,
     facts for a second dose, nothing named on the lock screen. It said "Dose logged" over nothing saved. */
  { name: 'dose-button',    cmd: ['node', 'test/dose-button.test.js', '--self-test'] },
  /* Every limiter call goes through rateLimited(), which fails open but never silently: a throw, a
     malformed reply and a denial are each logged. Production went months without one 429. */
  { name: 'ratelimit',      cmd: ['node', 'test/ratelimit.test.js', '--self-test'] },
  { name: 'push-delivery',  cmd: ['node', 'test/push-delivery.test.js'] },
  { name: 'push-reminder-cats', cmd: ['node', 'test/push-reminder-cats.test.js'] },
  { name: 'signin-canary',  cmd: ['node', 'test/signin-canary.test.js'] },
  /* The funnel: derivation, Worker, client, and the plan they all answer to. Each proven red. */
  { name: 'prelaunch', cmd: ['node', 'test/prelaunch.test.mjs'] },
  { name: 'handover-pilot', cmd: ['node', 'tools/handover_pilot.mjs', '--self-test'] },
  { name: 'funnel-core',    cmd: ['node', 'test/funnel-core.test.js'] },
  { name: 'funnel-worker',  cmd: ['node', 'test/funnel-worker.test.js'] },
  /* The native wrapper routes each link once per open (getLaunchUrl answers with the process's LAST link on
     every page load; a sign-in link looped on it, 16 Nov 2026) and keeps a token invite link. --self-test
     first turns every rule red on a mutated copy of app/native-bridge.js. */
  { name: 'native-deeplink', cmd: ['node', 'test/native-deeplink.test.js', '--self-test'] },
  /* Apple's privacy manifest: parses, tracking false, no tracking domains, and bundled by cap_ios_configure.rb.
     Tracked files only, never the local ios/ project. --self-test stages nine failures first. */
  { name: 'privacy-manifest', cmd: ['node', 'tools/privacy_manifest_check.js', '--self-test'] },
  /* The native error page shows only for a real failure (offline, site unreachable), never for a cancelled load
     (-999) that is a sign-in or invite link arriving. Compiles native-ios/CubbyLoadFailure.swift on a Mac. */
  { name: 'native-error-page', cmd: ['node', 'tools/native_error_page_check.js', '--self-test'] },
  { name: 'sender-name', cmd: ['node', 'test/sender-name.test.js'] },   // a sender's own name never reads as an address or a claim
  { name: 'funnel-steps',   cmd: ['node', 'tools/funnel_steps_check.js', 'url'] },
  /* The plan, both allowlists and the App Store answers agree (admin spec §14 tracking-plan, extended).
     --self-test stages every failure it knows in temp copies (about 2s) before judging this tree. */
  { name: 'tracking-plan',  cmd: ['node', 'tools/tracking_plan_check.js', '--self-test'] },
  /* Usage events, phase 2 of docs/superpowers/specs/2026-11-13-admin-dashboard-design.md. ingest(): what
     /api/usage may store, over real SQLite with a pinned day and hour, and its D1 rows a day under any
     traffic. route: the route around it (body cap, limiter keys, membership, the full-day memory, log lines),
     through the real worker.js. erasure: account and household purges, the orphan sweep and retention, with
     a 100-day steady state through the real cron. Each -mut gate is that file's --self-test: an unaltered
     temp copy must pass, then every mutant must turn its own named check red. */
  { name: 'usage-ingest',   cmd: ['node', 'test/usage-ingest.test.js'] },
  { name: 'usage-ingest-mut', cmd: ['node', 'test/usage-ingest.test.js', '--self-test'], mut: mutOf('test/usage-ingest.test.js', MUT_WORKER, 'app/usage-allowlist.js'), mutOnly: true },
  { name: 'usage-route',    cmd: ['node', 'test/usage-route.test.js'] },
  { name: 'usage-route-mut', cmd: ['node', 'test/usage-route.test.js', '--self-test'], mut: mutOf('test/usage-route.test.js', MUT_WORKER), mutOnly: true },
  { name: 'usage-erasure',  cmd: ['node', 'test/usage-erasure.test.js'] },
  { name: 'usage-erasure-mut', cmd: ['node', 'test/usage-erasure.test.js', '--self-test'], mut: mutOf('test/usage-erasure.test.js', MUT_WORKER), mutOnly: true },
  { name: 'funnel-report',  cmd: ['node', 'tools/funnel_report.js', '--self-test'] },
  { name: 'app-opens-tool', cmd: ['node', 'tools/app_opens.js', '--self-test'] },  // the weekly's app-open line: says "not measured" and why before any number, never prints a count while nothing is stored
  { name: 'prod-counts',    cmd: ['node', 'tools/prod_counts.js', '--self-test'] },  // read-only aggregate counts; the self-test fails on any write call
  { name: 'signin-email',   cmd: ['node', 'test/signin-email.test.js', '--self-test'] },
  { name: 'signin-flow',    cmd: ['node', 'test/signin-flow.test.js', '--self-test'] },
  { name: 'signin-boot',    cmd: ['node', 'test/signin-boot.test.js', '--self-test'] },
  { name: 'push-caps',      cmd: ['node', 'test/push-caps.test.js'] },
  { name: 'duedate-cycle',  cmd: ['node', 'test/duedate-cycle.test.js', 'url'] },
  { name: 'fab-quicklog',   cmd: ['node', 'test/fab-quicklog.test.js', 'url'] },
  /* Calm Health (27 Nov UX review, board 3A): no danger-red Health button, never "overdue", a measurement-only
     day is not a zero day, nothing clips at 320px. Seen red on main 747bfdfe. */
  { name: 'calm-health',    cmd: ['node', 'test/calm-health.test.js', 'url'] },
  /* Vaccines as visits (board 1A): the next visit leads, no 0-of-25 score, a whole visit in one tap, a past
     date never reads "Due soon". Seen red on main 747bfdfe. */
  { name: 'vax-visits',     cmd: ['node', 'test/vax-visits.test.js', 'url'] },
  /* Health as one calm hub (board 2A): Right now first, the doctor summary on the first screen, every record
     a row, nothing said twice, the nav always returns to the hub. Seen red on main 747bfdfe. */
  { name: 'health-hub',     cmd: ['node', 'test/health-hub.test.js', 'url'] },
  /* First log in under a minute, then invite first (boards 5A and 4A): name + Today, "What just happened?",
     Nappy, Wet; identity and the invite follow the log. Seen red on main 747bfdfe. */
  { name: 'first-log-path', cmd: ['node', 'test/first-log-path.test.js', 'url'] },
  /* A calm first run (TestFlight, 2 Dec 2026): the last onboarding sheet has one primary, "Maybe later", at most
     three setItem rows and one closed fold, no emoji, a short sub; the privacy line on the baby and feed sheets;
     the greeting by first name; "Bo is all set up". Seen red on main 0ad138a3 (38 failed). */
  { name: 'onboarding-calm', cmd: ['node', 'test/onboarding-calm.test.js', 'url'] },
  /* The full-screen first open (app/onboard-story.js, founder 24 Dec 2026): every path by real clicks and the
     records it leaves, no auto-advance and no tap zones, back edits rather than duplicates, the joining partner,
     See the welcome again writes nothing, config words, skips and rollout off, the R1/C7 primer, offline, copy,
     reduced motion, 320 by 640, the reminder ask. Seen red on 14 mutated trees, each on its own line: auto-advance (B1), a dropped
     privacy line (A5), a second baby on back (C2), a dose in the primer (I2), an em dash (K1), no reduced-motion
     fade (L1), a skip of who (H4), replay that persists (G4), replay that counts (G4), replay choices live (G2),
     a too-wide title (N1), the button pushed off screen (N2), the story left over a caregiver screen (E4), the phone asked cold after Not now (I5). */
  { name: 'onboard-story',   cmd: ['node', 'test/onboard-story.test.js', 'url'] },
  /* Font-harness findings (17 Dec 2026): at 320px the first-run chooser's top (the "Cubby" wordmark) sat above
     scrollTop 0, and the running-timer banner pushed Stop past its edge; and a cold load fetched the same
     variable-font bytes once per weight. Seen red on main 94a92a31 (v506): 28 failed. --self-test stages each
     failure on the fixed tree (the old centring, a too-wide Stop, two weights on two identical files). */
  { name: 'narrow-fonts',   cmd: ['node', 'test/narrow-and-fonts.test.js', 'url', '--self-test'] },
  /* A link invite is signed with the sender's first name, the way the email invite is (inviterName), not the
     bear label. Static; --self-test stages the old nameForUid expression and requires it red. */
  { name: 'inviter-name',   cmd: ['node', 'test/inviter-name.test.js', '--self-test'] },
  /* One card at a time on Home, and the contextual prompts (boards 6 and 7A): one proactive card, live state
     never rationed, one prompt a day, quiet hours, fever days, Not-now twice. Seen red on main 747bfdfe. */
  { name: 'home-one-card',  cmd: ['node', 'test/home-one-card.test.js', 'url'] },
  /* The new Today, its bar and logging that remembers, behind two switches: Today and its bar are on in the code, logging
     that remembers is off in it. Switched off, nothing of app/today.js runs on any screen. --self-test: every broken copy
     has to turn its own rows red. */
  { name: 'new-home',       cmd: ['node', 'test/new-home.test.js', 'url', '--self-test'], mut: mutOf('test/new-home.test.js', MUT_APP, 'tools/stack_contract.js') },   // its gaps are read by the stack gate's own reader
  /* "We've updated our terms": once, for whoever was here before; and the note's date is the date on terms/. */
  { name: 'terms-note',     cmd: ['node', 'test/terms-note.test.js', 'url'] },
  { name: 'terms-note-before', cmd: ['node', 'test/terms-note.test.js', 'url', '--home-before'] }, // the same, on the Home from before (test/helpers/home-before.js)
  { name: 'terms-note-march', cmd: ['node', 'test/terms-note.test.js', 'url', '--on=2027-03-15'] }, // the same with the phones on 15 March 2027: a baby seeded 60 days old is two months to the day around February, and his month card took the note's place
  { name: 'terms-note-mut', cmd: ['node', 'test/terms-note.test.js', 'url', '--self-test'], mut: mutOf('test/terms-note.test.js', MUT_APP, 'terms/index.html', 'privacy/index.html'), mutOnly: true },
  /* "The default config renders the same home as before, and a locked widget survives any config" (ADR-001 item 5,
     step C; steps A and B are tools/config_check.js and the markers in renderHome). 16 fictional households boot in a
     real browser under every document (none, the compiled defaults, broken, refused noise including own "__proto__"
     keys, docs/config-app.json, feed and alerts reversed) and are read through the markers at three levels: which
     widget is where (L1), what asked for the one card and what kept it (L2), each widget's markup (L3, with each
     widget's top-level and subtree element counts and its list of too-short texts recorded, and each widget's text
     required exactly once). Locked widgets are put under
     hide-all, reversed, junk-first (one-id lists included), server-first and 20 seeded random documents, at boot and
     live, and under two cached copies that the app's own boot read applies (?e2e=1&cfgcache=1). --self-test: sixteen
     mutants of the app (each served from its own temp copy), nine of the reader and three of the harness, each red
     on the assertion it names, after an unmutated control. Seen red on d366bcde with the markers taken out (3,213 of 7,268). */
  { name: 'home-same',      cmd: ['node', 'test/home-same.test.js', 'url', '--self-test'], mut: mutOf('test/home-same.test.js', MUT_APP, 'docs/config-app.json') },
  { name: 'home-same-before', cmd: ['node', 'test/home-same.test.js', 'url', '--self-test', '--home-before'], mut: mutOf('test/home-same.test.js', MUT_APP, 'docs/config-app.json') },   // the same documents, on the Home from before
  /* iPhone 1.0 shows no Pro (founder via the CEO, 4 Dec 2026): every tab and the Settings, Reminders and visit
     summary sheets carry no Pro word in the iPhone app, the sheet never opens, and the same sweep finds Pro on
     the web and Android. Seen red on df7bf4d6 and on 2294bc83 (the Offers row). */
  { name: 'ios-no-pro',     cmd: ['node', 'test/ios-no-pro.test.js', 'url'] },
  /* Quiet hours chosen by the parent (founder, 27 Nov): the setting, the caution, what may still reach her,
     suggestions wait, medicine reminders come through. Seen red on 7058d033. */
  { name: 'quiet-hours',    cmd: ['node', 'test/quiet-hours.test.js', 'url'] },
  /* What the FAQ says about quiet hours matches the app's default: medicine comes through, so no page may
     promise "nothing is sent" (CEO follow-up on #11, 28 Nov). The self-test stages the old line and 3 more breaks. */
  { name: 'quiet-hours-copy', cmd: ['node', 'tools/quiet_hours_copy_check.js', '--self-test'] },
  { name: 'parent-reminders', cmd: ['node', 'test/parent-reminders.test.js', 'url'] },
  { name: 'news-optin',       cmd: ['node', 'test/news-optin.test.js', 'url'] },
  /* The November 2026 security fixes. Each was watched failing on the live code (1a6df125) first.
     page-stats: a stranger looping 404s must make zero Firestore writes and stay under the D1 cap. */
  { name: 'page-stats',     cmd: ['node', 'test/page-stats.test.js'] },
  { name: 'page-stats-tool', cmd: ['node', 'tools/page_stats.js', '--self-test'] },
  /* purge-guard: the purge cron never erases a household that still has people in it. */
  { name: 'purge-guard',    cmd: ['node', 'test/purge-guard.test.js'] },
  /* signin-budget: a reissue never resets an address's guesses, and every limiter keys an IPv6 /64. */
  { name: 'signin-budget',  cmd: ['node', 'test/signin-code-budget.test.js'] },
  { name: 'worker-routes',  cmd: ['node', 'test/worker-routes.test.js'] },   // invite mail caps, newsletter consent, game ceilings, no throws
  /* xss-sink: markup in anything a circle member can write is drawn as text, in every view. It runs
     xss_leaf_check.js as its last section (each leaf field, each sink, mutants included). */
  /* Cubby Ops, the admin Worker (workers/admin), phase 1 of docs/superpowers/specs/2026-11-13-admin-dashboard-design.md.
     Each runs its --self-test: every rule is broken in a temp copy and the suite must go red on it. */
  { name: 'admin-access',     cmd: ['node', 'test/admin-access.test.js', '--self-test'], mut: mutOf('test/admin-access.test.js', MUT_ADMIN) },      // Access JWT re-checked, fail closed, headers on every answer (S1-S8)
  { name: 'admin-access-log', cmd: ['node', 'test/admin-access-log.test.js', '--self-test'], mut: mutOf('test/admin-access-log.test.js', MUT_ADMIN, 'docs/ADMIN-DEPLOY.md') },  // logged before shown, hash chain, fixed vocabulary, digest head (S16-S19)
  { name: 'admin-no-content', cmd: ['node', 'test/admin-no-content.test.js', '--self-test'], mut: mutOf('test/admin-no-content.test.js', MUT_ADMIN) },  // masked reads, no log content anywhere, private pregnancy, read budget
  { name: 'admin-hold',       cmd: ['node', 'test/admin-hold.test.js', '--self-test'], mut: mutOf('test/admin-hold.test.js', MUT_ADMIN) },        // the loss-hold reader fails closed (S12)
  { name: 'dir-erasure',      cmd: ['node', 'test/admin-dir-erasure.test.js', '--self-test'], mut: mutOf('test/admin-dir-erasure.test.js', MUT_ADMIN) }, // gone from Auth = gone from the admin next tick; failure is never "gone"
  { name: 'admin-screens',    cmd: ['node', 'test/admin-screens.test.js', '--self-test'], mut: mutOf('test/admin-screens.test.js', MUT_ADMIN) },     // formula-safe CSV, the three system checks, "Waiting", two-people = digest, own accounts hidden
  /* No personal email address in any tracked file (admin spec S34). The repo is public. */
  { name: 'no-personal-address', cmd: ['node', 'tools/address_check.js', '--self-test'] },
  { name: 'admin-live-self', cmd: ['node', 'tools/admin_live_check.js', '--self-test'] },   // admin(live) can go red: a page, a missing header, a stray redirect, a 404
  { name: 'push-daily',       cmd: ['node', 'test/push-daily.test.js', '--self-test'] },                       // the day's reminders tally the admin reads; not on the public /api/health
  /* The admin's pages in Chrome: a hostile name stays text, nothing loads from another origin, 44px targets,
     no sideways scroll at 390 or 320. --self-test also breaks escaping, wrapping and the fonts in a temp copy. */
  { name: 'admin-ui',         cmd: ['node', 'test/admin-ui.test.js', 'url', '--self-test'], mut: mutOf('test/admin-ui.test.js', MUT_ADMIN, 'tools/gate_downloads.js', 'tools/close_server.js') },
  { name: 'xss-sink',       cmd: ['node', 'tools/xss_sink_check.js', 'url'] },
  { name: 'xss-leaf-static', cmd: ['node', 'tools/xss_leaf_check.js', '--static-only'] },
  /* No tab scrolls sideways at 320px, Light or Night: the Night wash behind the header slid the app 80px. */
  { name: 'sideways-320',   cmd: ['node', 'tools/sideways_scroll_check.js', 'url'] },
  /* brand-images: the founder's rule of 2026-11-13. Only the painted art is on a screen (tools/brand-images.json):
     no flat face, no drawn bear, no emoji bear. Walks every screen at 390px; --self-test plants each defect. */
  { name: 'brand-images',   cmd: ['node', 'tools/brand_image_check.js', 'url', '--self-test'] },
  /* Usage events (admin spec §8, phase 2, USAGE_MODE stays off). usage-tracker drives the real tracker in the
     seeded app: no content leaves, nothing during her loss holding or a deletion, the notice holds linked events
     in mode on, one person's queue never leaves under another's token, the cap, the pagehide batch. --self-test
     serves mutants of app/cubby-track.js (and of its hooks) from temp copies of the tree; each must be caught.
     This is its tree tier (S0-S19, and S8b: what account deletion says, read off index.html for every stage): Chrome
     only, no java and no emulator jar. The sections that run the real sync layer on a Firestore emulator (S20-S23b,
     with their mutants) are usage-tracker-emu, in EMU_GATES below.
     usage-ingest and usage-erasure (the server half) sit with tracking-plan, above. */
  { name: 'usage-tracker',  cmd: ['node', 'tools/usage_tracker_check.js', 'url', '--self-test'], mut: mutOf('tools/usage_tracker_check.js', MUT_APP) },
  /* brand-py: the logo change as one tool (tools/brand.py propose, compare, zoom, set; docs/BRAND.md). Its
     self-test measures made-up subjects, proves compare byte-deterministic and draws sizes exactly as
     gen_brand_icons.py does, runs propose dry with fetch cut off, holds set to its refusals, and runs
     set --yes end to end on a miniature git copy of the tree in a temp folder. The real tree is never written. */
  { name: 'brand-py',       cmd: ['python3', 'tools/brand.py', '--self-test'] },
  /* crash-watch: the hourly TestFlight crash reader (tools/crash_watch.js, launchd com.cubby.crash-watch).
     Offline: a TestFlight text log and a simulator .ips of one crash share a signature, known/new/regressed
     follow the build numerically, each alert fires once, and no tester address reaches a report. */
  { name: 'crash-watch',    cmd: ['node', 'tools/crash_watch.js', '--self-test'] },
  /* daily-watch: is the app up, does sign-in pass, are the numbers written (tools/daily_watch.js, launchd
     com.cubby.daily-watch). Offline: every verdict from fixtures, and a known problem is not news twice. */
  { name: 'daily-watch',    cmd: ['node', 'tools/daily_watch.js', '--self-test'] },
  /* No "Continue with Apple" on Android (founder A-9, 27 Nov): appleBtnHtml lifted into a vm with Capacitor
     stubbed as android, ios and absent. Watched red on the parent and on a mutant that hides it on iOS too. */
  { name: 'apple-button-android', cmd: ['node', 'test/apple-button-android.test.js'] },
];

/* ---- Wiring and the push itself (Nov 2026, "a test not in gates.js does not exist"). ----
   Kept as its own list so parallel edits to TREE above do not collide with it. */
TREE.push(
  /* Every test/*.js and tools/*_check|_gate|_test.js is named here or excused with a checked reason. */
  /* The Android shell (native-android/) and the script that copies it into android/: a fake scaffold, every refusal
     naming its path, the backup posture (A-14) run on flipped copies. */
  { name: 'android-configure', cmd: ['node', 'test/android-configure.test.js'] },
  { name: 'test-wiring',    cmd: ['node', 'tools/test_wiring_check.js', '--self-test'] },
  { name: 'swapped-copy',   cmd: ['node', 'tools/swapped_copy_check.js', '--self-test'] }, // a test that serves its own copy of an app file bypasses the service worker, or it may run the real one
  /* The pre-push refusal of product code with no test, proven in a throwaway repo. */
  { name: 'change-test',    cmd: ['node', 'tools/change_test_check.js', '--self-test'] },
  /* The real .githooks/pre-push, fed git's stdin: main refused up front, no gates on a branch push, and the
     change-needs-test refusal. */
  { name: 'prepush-tier',   cmd: ['node', 'test/prepush-tier.test.js'] },
  /* A branch push never waits on the machine lock (a kernel flock job.sh suites hold): a live holder is not waited for. */
  { name: 'push-lock',      cmd: ['node', 'test/push-lock.test.js'] },
  /* CI: a push to main runs only live and the IndexNow ping; a PR runs every required check (test-speed item 1). */
  { name: 'ci-tier',        cmd: ['node', 'tools/ci_tier_check.js', '--self-test'] },
  /* Mutation passes: the selection rules, and each mut gate's inputs against what its file reads (item 14). */
  { name: 'mut-select',     cmd: ['node', 'tools/mut_select.js', '--self-test'] },
  /* ...and through a real runner in a throwaway repo: off on an unrelated PR, on when touched or new, every one
     with --mutants (nightly), and red there on a weakened assertion. */
  { name: 'mutants-tier',   cmd: ['node', 'test/mutants-tier.test.js'] },
  /* CI's split (items 5-7): --shard's partition disjoint, complete and order-free for N=1..12 (its mutants red),
     --list and --shard through this runner (a slow reader gets the list whole), and tree-complete red on a missing
     shard, a dropped or doubled gate, or a list cut on its way. */
  { name: 'shard',          cmd: ['node', 'tools/shard.js', '--self-test'] },
  /* Every browser gate finds Chrome through CHROME_PATH, so it runs on CI's Linux as on the Mac (item 4). */
  { name: 'chrome-path',    cmd: ['node', 'tools/chrome_path_check.js', '--self-test'] },
  { name: 'try-gates',      cmd: ['node', 'tools/try_gates.js', '--self-test'] },
  /* A real push from a LINKED worktree leaves the shared repository byte-identical (no gate inherits GIT_DIR). */
  { name: 'prepush-worktree', cmd: ['node', 'test/prepush-worktree.test.js'] },
  /* The nightly bug-bash's verdict, board line and open-findings ledger, over synthetic nights in a temp dir. */
  { name: 'nightly-report', cmd: ['node', 'tools/nightly_report.js', '--self-test'] },
  /* The Worker under seeded malformed requests: never throws, never an undeclared 5xx, never reflects. */
  { name: 'fuzz-worker',    cmd: ['node', 'tools/fuzz_worker.js', '--self-test', '--seconds=20'] },
  /* Eleven gates that had been run by nothing. Each was watched red against an empty server and green
     against this tree on 2026-11-13; guide had three stale lines (fixed, see its comments) and
     marketing-type passed against an empty server (it now fails when it graded nothing). */
  { name: 'family-portrait', cmd: ['node', 'tools/family_portrait_check.js', 'url'] },
  { name: 'household-name', cmd: ['node', 'tools/household_name_check.js', 'url'] },
  { name: 'invite-arrival', cmd: ['node', 'tools/invite_arrival_check.js', 'url'] },
  { name: 'invite-while-open', cmd: ['node', 'test/invite-while-open.test.js', 'url', '--self-test'] },   // T139: an invite link into the open, signed-out app
  { name: 'mkt-type',       cmd: ['node', 'tools/marketing_type_check.js', 'url'] },
  { name: 'rerender',       cmd: ['node', 'tools/rerender_gate.js', 'url'] },
  { name: 'avatar',         cmd: ['node', 'tools/avatar_test.js', 'url'] },
  { name: 'deletion-reach', cmd: ['node', 'tools/deletion_reachable_test.js', 'url'] },
  { name: 'dosecal',        cmd: ['node', 'tools/dosecal_test.js', 'url'] },
  { name: 'guide',          cmd: ['node', 'tools/guide_test.js', 'url'] },
  { name: 'vaxcard',        cmd: ['node', 'tools/vaxcard_test.js', 'url'] },
);
/* Campaign tags (27 Nov 2026): 3 of 691 pages kept an outside tag and our own buttons relabelled the rest.
   Its own block, so parallel edits to the lists above do not collide.
   acq-capture (static, so CI runs it): every marketing page loads /acq.js, the app inlines the same code,
   no internal link carries utm_*. --self-test breaks copies of the tree and each break must be caught.
   acq-journey (Chrome): a tagged visit to each non-article page, every vaccine country and sample articles
   reaches the app with the same record. */
TREE.push(
  { name: 'acq-capture', cmd: ['node', 'tools/acq_check.js', '--self-test'] },
  { name: 'acq-journey', cmd: ['node', 'tools/acq_journey_check.js', 'url'] },
);
/* Apple 3.1.1 (4 Dec 2026): the iPhone app opens articles in an in-app Safari sheet marked ?in=app, and
   /acq.js hides Pricing, Pro and prices there. inapp-pro (Chrome) loads each page with and without the mark;
   --self-test serves an acq.js blind to the mark and every in-app check must go red. */
TREE.push({ name: 'inapp-pro', cmd: ['node', 'tools/inapp_pro_check.js', 'url', '--self-test'] });
/* Home-screen widgets, plan 1 (web foundations). One block; each task adds its gate here. */
TREE.push(
  { name: 'widget-snapshot', cmd: ['node', 'test/widget-snapshot.test.js', 'url'] },   // the shared since-rules, both copies, held equal
  { name: 'widget-native-contract', cmd: ['node', 'test/widget-native-contract.test.js'] },   // the exact payload the web sends passes the binary's acceptance rules (owner tag, version, keys, plugin args), read from the Swift when present (T98)
  { name: 'widget-parity', cmd: ['node', 'tools/widget_parity_check.js', '--self-test'] },   // the widget copy rules, the Quick-action fields and the generated files
  { name: 'widget-fonts',  cmd: ['node', 'tools/woff2_to_ttf.js', '--self-test'] },   // the widget's TTFs come from app/fonts through this converter
  { name: 'widget-logger', cmd: ['node', 'test/widget-logger.test.js', 'url'] },   // every new log carries its author (nine doors), and today's sync author rule is pinned
  { name: 'sw-idle-reload', cmd: ['node', 'test/sw-idle-reload.test.js', 'url'] },   // a new build reaches an open app, never over a sheet, a field, an unsent write or a sign-in ('url' marks it as needing Chrome; it serves itself)
  { name: 'widget-deeplink', cmd: ['node', 'test/widget-deeplink.test.js', 'url'] },   // widget and shortcut links: the right sheet, the right baby, once per launch, never Pro
  { name: 'spotlight-routes', cmd: ['node', 'test/spotlight-routes.test.js', 'url'] },   // Spotlight's ?go=note and ?go=health in every stage and role: a note where a baby is, her own Care record only for her, Home and silence for everyone else, nothing opens signed out
  { name: 'preg-shortcuts', cmd: ['node', 'tools/preg_shortcuts_check.js', 'url'] },   // no pregnancy on the press-and-hold list; a loss empties it; a stale tap opens nothing
  { name: 'widget-wipe-coverage', cmd: ['node', 'tools/widget_wipe_check.js', '--self-test'] },   // ONE wipe from every exit: each exit calls widgetWipe with its reason, every page load and teardown is classified
);
/* The native build scripts refuse an argument they do not know (at 0c078f6f a `--test` or a typo fell through
   to archive, export and TestFlight upload), --test stops before anything signs or uploads, and the previous
   archive is moved to ~/cubby-work/archives, never deleted (CEO, 29 Nov 2026). Runs temp copies only, with an
   empty HOME and stubbed build tools; --self-test plants each defect first. */
TREE.push(
  { name: 'native-build-scripts', cmd: ['node', 'tools/native_build_scripts_check.js', '--self-test'] },
);
/* Did the sign-in email actually go? (P0, 16 Nov 2026: Resend accepted three sends to a new Gmail address and
   none arrived, while the app said "we just emailed you".) A send's sendRef and its one log line (Resend's id,
   never the address), /api/signin-status's coarse answer for every Resend event and every failure, the bound
   on lookups, same-origin and its own limiter bucket, no address in any cache key, and a cooldown answer that
   says what is settled about its email (looking once itself when nobody has asked yet); driven through the real
   worker.js. --self-test breaks worker.js eighteen ways in memory and each must turn its own check red. */
TREE.push(
  { name: 'signin-delivery', cmd: ['node', 'test/signin-delivery.test.js', '--self-test'] },
  /* The live delivery check's checker, against a stand-in Worker on 127.0.0.1 only. Its live mode sends real
     email through Resend and refuses to start without --live --yes-send-real-email: the founder's call, never
     a gate's. */
  { name: 'mail-delivery-self', cmd: ['node', 'tools/mail_delivery_check.js', '--self-test'] },
);
/* The website's app screenshots (shots/app/, taken by tools/web_shots.js): every page that points at one
   points at a file that exists, ships, can be taken again, and has a description and its own shape.
   --self-test plants each defect, a page pointing at a missing picture first. No browser. */
TREE.push(
  { name: 'web-shots', cmd: ['node', 'tools/web_shots_check.js', '--self-test'] },
);
// These judge PRODUCTION, not this checkout, so a failure is a deploy problem rather than a code
// problem. Opt-in, because they need the network and they are the founder's to act on.
/* The real host, for the gates that must grade what is DEPLOYED rather than what is in the tree. */
const LIVE_URL = (process.env.CUBBY_LIVE_URL || 'https://little-cubby.com').replace(/\/$/, '');

const LIVE_GATES = [
  { name: 'thirdparty(live)', cmd: ['node', 'tools/thirdparty_gate.js'] },
  { name: 'claims(live)',     cmd: ['node', 'tools/claims_audit.js', 'url'] },
  /* 'liveurl', not 'url'. This is the one gate here that must ask PRODUCTION. Pointed at 'url' it
     got the local serve.js gates.js spawns over the repo root, which serves every file in the repo,
     so all 14 internal paths came back 200 and it reported production as wide open. It had never
     once actually checked production. claims(live) keeps 'url' on purpose — see its header: it needs
     the seeded ?e2e=1 shell, which is hostname-guarded to localhost. */
  { name: 'deploy-excl(live)',cmd: ['node', 'tools/deploy_exclusion_check.js', 'liveurl'] },
  /* The deployed admin (admin.little-cubby.com): every path, asked with no Access session, is a redirect
     to Access or a 401/403, and a 403 the Worker wrote carries its headers. Red until the founder's first
     admin deploy (docs/ADMIN-DEPLOY.md), which is what it is for. */
  { name: 'admin(live)',      cmd: ['node', 'tools/admin_live_check.js'] },
  /* The sign-in link and a shared game link, asked the way a BROWSER asks (a navigation): from 8 Jul to
     17 Nov 2026 both got the 404 page in every browser while every script still reached the Worker. */
  /* ...and, since 28 Nov 2026, the app itself opened in Chromium and WebKit at 390 and 320 px (tools/live_boot_check.js). */
  { name: 'nav-links(live)',  cmd: ['node', 'tools/live_nav_check.js'] },
  /* The browser half of that check held red on THIS tree in a staged production: a throw at boot, an unhandled
     rejection, a page whose scripts never ran. Needs Playwright with WebKit in tools/node_modules; red until then. */
  { name: 'live-boot-browser(live)', cmd: ['node', 'tools/live_boot_check.js', '--self-test-browser'] },
  /* The deployed worker with the signal really gone, on a shortcut's link. Local servers said this worked for
     months while the live site could not do it (test/sw-saved-app.test.js). */
  { name: 'no-signal(live)',  cmd: ['node', 'test/sw-saved-app.test.js', '--live'] },
];
/* These need a real Firestore emulator, so they cannot run in the tree tier. loss-archive and
   push-query drive the app or the Worker's query against it rather than testing rules, which is
   why they live in test/ and still belong here. loss-archive starts what it needs itself, on the
   free ports the loop below hands it (it used to bind 8181 and 8080, and 8080 is usually taken). */
const EMU_GATES = [
  { name: 'rules',        emu: 'node rules-test.js' },
  { name: 'invite-link',  emu: 'node invite-link.test.js' },
  { name: 'push-query',   emu: 'node push-query.test.js' },
  { name: 'claim-rules',  emu: 'node signin-claim-rules.test.js' },
  { name: 'consent-blast',emu: 'node consent-blast.test.js' },   // 03 step 1: each row states the rules' expected answer; any other answer exits 1
  { name: 'consent-blast-mut', emu: 'node consent-blast.test.js --self-test', mut: mutOf('test/consent-blast.test.js', 'firestore.rules'), mutOnly: true },   // a planted wrong expectation must fail the suite
  { name: 'invite-join',  emu: 'node invite-join.test.js' },
  { name: 'loss-leak',    emu: 'node loss-leak.test.js' },
  { name: 'loss-archive', self: ['node', 'test/loss-archive-reload.test.js'] },
  /* The November 2026 security fixes that need a real Firestore to judge them. */
  { name: 'household-guard', emu: 'node household-guard.test.js' },        // caregiver cannot flag, rejoin or self-promote
  { name: 'signin-code-emu', emu: 'node signin-code-emulator.test.js' },   // the real conditional spend, race and burn
  { name: 'purge-unflag-emu', emu: 'node purge-unflag-emulator.test.js' }, // the bogus flag really clears
  { name: 'dose-emu',     emu: 'node dose-slot-emulator.test.js' },       // "Log it": the real create, repeat and earlier-dose query
  { name: 'purge-erase-emu', emu: 'node purge-erase-emulator.test.js' },   // mhealth, pregnancy photos and memberEmails really go
  { name: 'feedback-purge-emu', emu: 'node feedback-purge-emulator.test.js' }, // her notes go by commit, and her hubs inside 50 subrequests
  { name: 'invite-consent', self: ['node', 'test/invite-consent.test.js'] },  // a newcomer is asked before joining
  { name: 'invite-cleanup', self: ['node', 'test/invite-cleanup.test.js'] },  // the one-off cleanup closes every lingering way back in
  { name: 'ios-signin', self: ['node', 'test/ios-signin-code.test.js'] },       // the installed iOS app signs in by code, in its own container
  { name: 'native-signin-link', self: ['node', 'test/native-signin-link.test.js'] }, // the email's link signs her in to the iPhone app once, nothing asked (real Auth emulator)
  { name: 'circle-manage', self: ['node', 'test/circle-manage.test.js'] },    // remove/cancel tap through, a removal closes every live link
  { name: 'signin-claim-auth', self: ['node', 'test/signin-claim-auth-emu.test.js'] }, // claiming an unproven account keeps HER one account (real Auth emulator)
  { name: 'next-account-cache-emu', self: ['node', 'test/next-account-cache-emulator.test.js'] }, // what one person logged before signing in never reaches the next account on that phone (real client, real rules)
  { name: 'next-account-cache-mut', self: ['node', 'test/next-account-cache-emulator.test.js', '--self-test'], mut: mutOf('test/next-account-cache-emulator.test.js', MUT_APP), mutOnly: true }, // T101: each guard taken out of the served store turns its own rows red
  { name: 'shared-pictures-emu', self: ['node', 'test/shared-pictures-emulator.test.js'] }, // two phones: a shared pregnancy's pictures reach the other one, and no others (real client, real rules)
  { name: 'shared-pictures-mut1', self: ['node', 'test/shared-pictures-emulator.test.js', '--self-test', '--part=1/2'], mut: mutOf('test/shared-pictures-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'shared-pictures-mut2', self: ['node', 'test/shared-pictures-emulator.test.js', '--self-test', '--part=2/2'], mut: mutOf('test/shared-pictures-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'stale-family-emu', self: ['node', 'test/stale-family-memory-emulator.test.js'] }, // after a sign-out nothing on the page still names the family left: no stale id on feedback, roster or Pro (real client, real rules)
  { name: 'access-lost-emu', self: ['node', 'test/access-lost-emulator.test.js'] }, // a caregiver removed while her page listens reaches the note: owner and admin removals, writes in flight, two tabs, and a listener error that never arrives (real SDK, real rules)
  { name: 'signout-page-emu', self: ['node', 'test/signout-page-emulator.test.js'] }, // once she has left, the page holds none of her Cubby: under the sign-in screen, for a screen reader, or for the next person (real client, real rules)
  { name: 'signout-page-mut', self: ['node', 'test/signout-page-emulator.test.js', '--self-test'], mut: mutOf('test/signout-page-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'signout-push-emu', self: ['node', 'test/signout-push-token-emulator.test.js'] }, // Log out takes this device's push token out of her map, only that one, offline too; the next account inherits no opt-in (real client, real rules)
  { name: 'signout-offline-owner-emu', self: ['node', 'test/signout-offline-owner-emulator.test.js'] }, // an offline Log out keeps her journey tick and BP reading saved just before (T95; real client, real rules)
  { name: 'removed-records', emu: 'node removed-records.test.js' },                  // a removed mother lists and deletes her own records; nobody else gains anything
  { name: 'removed-records-ui', self: ['node', 'test/removed-records-ui.test.js'] }, // ...from the note, and from account deletion
  { name: 'member-list-emu', self: ['node', 'test/member-list-emulator.test.js'] }, // someone joins, leaves or changes role while her phone is closed: Firestore lives at the next launch (real library, the server's bytes late on the wire)
  { name: 'member-list-mut', self: ['node', 'test/member-list-emulator.test.js', '--self-test'], mut: mutOf('test/member-list-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'new-pregnancy-emu', self: ['node', 'test/new-pregnancy-private-emulator.test.js'] }, // a new pregnancy starts shared with nobody, and an ordinary day changes nobody's view of one (real client, real rules)
  { name: 'new-pregnancy-mut', self: ['node', 'test/new-pregnancy-private-emulator.test.js', '--self-test'], mut: mutOf('test/new-pregnancy-private-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'unshared-section-emu', self: ['node', 'test/unshared-section-emulator.test.js'] }, // a section that is no longer shared goes from the screen and stays gone; what is still shared stays, with no signal too
  { name: 'unshared-section-mut1', self: ['node', 'test/unshared-section-emulator.test.js', '--self-test', '--part=1/3'], mut: mutOf('test/unshared-section-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'unshared-section-mut2', self: ['node', 'test/unshared-section-emulator.test.js', '--self-test', '--part=2/3'], mut: mutOf('test/unshared-section-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'unshared-section-mut3', self: ['node', 'test/unshared-section-emulator.test.js', '--self-test', '--part=3/3'], mut: mutOf('test/unshared-section-emulator.test.js', MUT_APP), mutOnly: true },
  /* The same on the real Auth and Firestore emulators: the quote stays on a signed-in open, cold and warm, and the
     status is only for a splash that comes back (seen red with "Setting things up…" written over the quote). */
  { name: 'splash-signed-in-emu', self: ['node', 'test/splash-signed-in-emulator.test.js'] },
  { name: 'join-offline', self: ['node', 'test/join-offline.test.js'] },             // Join the family offline: the card, not an endless loader, and the join still lands
  { name: 'onboard-story-emu', self: ['node', 'test/onboard-story-emulator.test.js'] },   // the first open signed in for real: sign-in, first log, invite join by field path (seen red on a whole-field memberInfo overwrite)
  { name: 'blob-sync', self: ['node', 'test/blob-sync.test.js'] },       // two phones keep every blob edit: lost update, legacy pregnancy, undefined (real rules)
  { name: 'quick-close-emu', self: ['node', 'test/quick-close-emulator.test.js'] }, // a reload 40 ms after logging keeps the entry, and after correcting an unanswered one keeps the correction (real rules, real IndexedDB)
  { name: 'local-author-sync-emu', self: ['node', 'test/local-author-sync-emulator.test.js'] }, // an entry authored local still syncs; an owner's edit keeps the caregiver as author (real rules)
  { name: 'preg-photo-private-emu', self: ['node', 'test/preg-photo-private-emulator.test.js'] }, // 05: a pregnancy photo is saved privately or not at all: a refused write, a photo too big, no connection then a reload, an account switch mid-save, and an older build's circle copy each leave nothing in the circle's photos at any moment, link nothing that did not save, and keep the draft (real client, real rules)
  { name: 'preg-photo-private-mut1', self: ['node', 'test/preg-photo-private-emulator.test.js', '--self-test', '--part=1/3'], mut: mutOf('test/preg-photo-private-emulator.test.js', MUT_APP), mutOnly: true }, // 05: each guard taken out of the served app turns its own rows red (twenty mutants)
  { name: 'preg-photo-private-mut2', self: ['node', 'test/preg-photo-private-emulator.test.js', '--self-test', '--part=2/3'], mut: mutOf('test/preg-photo-private-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'preg-photo-private-mut3', self: ['node', 'test/preg-photo-private-emulator.test.js', '--self-test', '--part=3/3'], mut: mutOf('test/preg-photo-private-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'milestone-photo-emu', self: ['node', 'test/milestone-photo-emulator.test.js'] }, // 08: a moment's photo through the real photo store: a refused write, a photo too big, no connection then a reload
  { name: 'milestone-photo-mut', self: ['node', 'test/milestone-photo-emulator.test.js', '--self-test'], mut: mutOf('test/milestone-photo-emulator.test.js', MUT_APP), mutOnly: true }, // 08: saving whatever the store said, an unbounded wait, a too-big photo linked: each turns its row red
  { name: 'history-incomplete-emu', self: ['node', 'test/history-incomplete-emulator.test.js'] }, // 07: while older entries have not been read (still out, failed, or answered only by the cache) no surface lists a food as never tried or gives a first date, each says older entries may be missing, and a retry brings the rest in once and redraws the open sheet (real client, real rules)
  { name: 'history-incomplete-mut', self: ['node', 'test/history-incomplete-emulator.test.js', '--self-test'], mut: mutOf('test/history-incomplete-emulator.test.js', MUT_APP), mutOnly: true }, // 07: each guard taken out of the served app turns its own rows red (four mutants)
  { name: 'mhealth-read-first-emu', self: ['node', 'test/mhealth-read-first-emulator.test.js'] }, // no phone of hers writes her health before the server answers her read (a first sign-in, an older cached copy, a relaunch with no connection, a refused listen), every health input waits until it does, her whole record (every list, not only weights) is what the server held after each, and a "not there" on the echo of her own first journey write does not take her journey away, and starting or closing a pregnancy waits for the same answer, so a new one never takes on the last one's health and a close keeps her mood notes; a phone holding no pregnancy waits for her journey's answer too, and each door and act waits on its own; a refused journey listen listens again (real client, real rules; eighteen mutants)
  { name: 'account-switch-save-emu', self: ['node', 'test/account-switch-save-emulator.test.js'] }, // what a page saves goes to the account whose page it is, also in the moment another one signs in (real client, real rules)
  { name: 'account-switch-save-mut', self: ['node', 'test/account-switch-save-emulator.test.js', '--self-test', '--part=saves'], mut: mutOf('test/account-switch-save-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'account-switch-access-mut', self: ['node', 'test/account-switch-save-emulator.test.js', '--self-test', '--part=access'], mut: mutOf('test/account-switch-save-emulator.test.js', MUT_APP), mutOnly: true }, // an answer about one person's access is used on that person's page only: the G rows
  { name: 'open-phone-baby-emu', self: ['node', 'test/open-phone-baby-emulator.test.js'] }, // a phone that is open when the first baby arrives from another one shows that baby; a choice still in the list stays (real client, real rules)
  { name: 'open-phone-baby-mut', self: ['node', 'test/open-phone-baby-emulator.test.js', '--self-test'], mut: mutOf('test/open-phone-baby-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'archive-whole-record-emu', self: ['node', 'test/archive-whole-record-emulator.test.js'] }, // a pregnancy that ended in a birth is kept whole when the next one starts, on the server and on her phone (real client, real rules)
  { name: 'archive-whole-record-mut1', self: ['node', 'test/archive-whole-record-emulator.test.js', '--self-test', '--part=1/2'], mut: mutOf('test/archive-whole-record-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'archive-whole-record-mut2', self: ['node', 'test/archive-whole-record-emulator.test.js', '--self-test', '--part=2/2'], mut: mutOf('test/archive-whole-record-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'who-may-see-emu', self: ['node', 'test/who-may-see-emulator.test.js', '--part=1'] }, // who may see her pregnancy and each part of her health is what she tapped last, on any of her phones, and what she closed stays closed (real client, real rules)
  { name: 'who-may-see-emu2', self: ['node', 'test/who-may-see-emulator.test.js', '--part=2'] },
  { name: 'who-may-see-emu3', self: ['node', 'test/who-may-see-emulator.test.js', '--part=3'] },
  { name: 'who-may-see-emu4', self: ['node', 'test/who-may-see-emulator.test.js', '--part=4'] }, // she starts a new one, by any door, on any of her phones: it is made whole, and nothing she has is written over (parts 4 and 5)
  { name: 'who-may-see-emu5', self: ['node', 'test/who-may-see-emulator.test.js', '--part=5'] },
  { name: 'who-may-see-mut', self: ['node', 'test/who-may-see-emulator.test.js', '--self-test', '--part=1'], mut: mutOf('test/who-may-see-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'who-may-see-mut2', self: ['node', 'test/who-may-see-emulator.test.js', '--self-test', '--part=2'], mut: mutOf('test/who-may-see-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'who-may-see-mut3', self: ['node', 'test/who-may-see-emulator.test.js', '--self-test', '--part=3'], mut: mutOf('test/who-may-see-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'who-may-see-mut4', self: ['node', 'test/who-may-see-emulator.test.js', '--self-test', '--part=4'], mut: mutOf('test/who-may-see-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'who-may-see-mut5', self: ['node', 'test/who-may-see-emulator.test.js', '--self-test', '--part=5'], mut: mutOf('test/who-may-see-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'children-list-emu', self: ['node', 'test/children-list-emulator.test.js'] }, // two phones open: a change to the children list stays, with and without signal, and no phone sends the list by itself; every child keeps its bear (real client, real rules)
  { name: 'children-list-mut', self: ['node', 'test/children-list-emulator.test.js', '--self-test'], mut: mutOf('test/children-list-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'saves-ask-first-emu', self: ['node', 'test/saves-ask-first-emulator.test.js', '--part=1/5'] }, // two phones change the same part of the family's record: both changes stay, with and without signal, with a second tab, and when the page dies (real client, real rules)
  { name: 'saves-ask-first-emu2', self: ['node', 'test/saves-ask-first-emulator.test.js', '--part=2/5'] },
  { name: 'saves-ask-first-emu3', self: ['node', 'test/saves-ask-first-emulator.test.js', '--part=3/5'] },
  { name: 'saves-ask-first-emu4', self: ['node', 'test/saves-ask-first-emulator.test.js', '--part=4/5'] },
  { name: 'saves-ask-first-emu5', self: ['node', 'test/saves-ask-first-emulator.test.js', '--part=5/5'] },
  { name: 'saves-ask-first-mut1', self: ['node', 'test/saves-ask-first-emulator.test.js', '--self-test', '--part=1/5'], mut: mutOf('test/saves-ask-first-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'saves-ask-first-mut2', self: ['node', 'test/saves-ask-first-emulator.test.js', '--self-test', '--part=2/5'], mut: mutOf('test/saves-ask-first-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'saves-ask-first-mut3', self: ['node', 'test/saves-ask-first-emulator.test.js', '--self-test', '--part=3/5'], mut: mutOf('test/saves-ask-first-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'saves-ask-first-mut4', self: ['node', 'test/saves-ask-first-emulator.test.js', '--self-test', '--part=4/5'], mut: mutOf('test/saves-ask-first-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'saves-ask-first-mut5', self: ['node', 'test/saves-ask-first-emulator.test.js', '--self-test', '--part=5/5'], mut: mutOf('test/saves-ask-first-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'closed-tab-emu', self: ['node', 'test/saves-ask-first-emulator.test.js', '--part=closed'] }, // what a closed tab left is taken up once, whole, by one of the others, whatever they read late and whoever dies in between (real client, real rules, real tabs)
  { name: 'closed-tab-mut', self: ['node', 'test/saves-ask-first-emulator.test.js', '--self-test', '--part=closed'], mut: mutOf('test/saves-ask-first-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'links-tidy-emu', self: ['node', 'test/links-tidy-emulator.test.js'] }, // tidying her invite links holds nothing up, and a used link is still tidied away (real client, real rules)
  { name: 'links-tidy-mut', self: ['node', 'test/links-tidy-emulator.test.js', '--self-test'], mut: mutOf('test/links-tidy-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'home-way-back', self: ['node', 'test/home-way-back-emulator.test.js'] }, // config/app switches Today and its bar off again: a signed-in phone may read it, an open phone turns, one with no connection keeps what it had (real client, real rules)
  { name: 'home-way-back-mut', self: ['node', 'test/home-way-back-emulator.test.js', '--self-test'], mut: mutOf('test/home-way-back-emulator.test.js', MUT_APP), mutOnly: true },
  /* try branch only. On 1 January the clean pass of the way back was red once: her open phone had not turned 20 s after the switch.
     The same pass again and again, each with an emulator of its own, so the one that stalls prints where the switch stopped. */
  /* Try run 9, this branch only. Row A alone, ten phones a gate, in five kinds (test/home-way-back-emulator.test.js --again): as it is;
     left alone 3 s before the switch; config/app there before she opens; with the database client's debug lines; nothing of the test
     between her phone and the database; and, in place of the switch, an entry of the family's (a feed the other parent logs) as her
     phone comes up, and 0.3 s after it asked for the family's entries. Then the whole run six more times. Each leaves a file of all
     it saw in the artifacts. */
  ...[['as-it-is', []], ['settled', ['--settle=3000']], ['exists', ['--exists']], ['sdk-log', ['--sdk-log']], ['bare', ['--bare']],
    ['family', ['--family']], ['family-300', ['--family', '--at=300']]].flatMap(([kind, flags]) =>
    Array.from({ length: 4 }, (_, i) => ({ name: 'way-back-turn-' + kind + '-' + (i + 1), self: ['node', 'test/home-way-back-emulator.test.js', '--again=10', '--notes', '--as=' + kind + '-' + (i + 1), ...flags] }))),
  ...Array.from({ length: 6 }, (_, i) => ({ name: 'way-back-whole-' + (i + 1), self: ['node', 'test/home-way-back-emulator.test.js', '--notes', '--as=whole-' + (i + 1)] })),
  { name: 'close-offline', self: ['node', 'test/close-offline-emulator.test.js'] }, // a pregnancy she closes with no signal stays closed after Cubby closes too: server, her phone, her second phone
  { name: 'close-offline-mut', self: ['node', 'test/close-offline-emulator.test.js', '--self-test'], mut: mutOf('test/close-offline-emulator.test.js', MUT_APP), mutOnly: true },
  { name: 'terms-note-emu', self: ['node', 'test/terms-note-emulator.test.js'] }, // closed on one phone, the word about our terms is not said on her other one (real SDK, real rules, real sign-up dates)
  { name: 'terms-note-emu-mut', self: ['node', 'test/terms-note-emulator.test.js', '--self-test'], mut: mutOf('test/terms-note-emulator.test.js', MUT_APP, 'terms/index.html'), mutOnly: true },
  { name: 'second-tab-emu', self: ['node', 'test/second-tab-emulator.test.js'] }, // her health and her journey open in a second Cubby tab, and stay shut there on a copy older than the server's (real SDK, real rules, real tabs)
  { name: 'second-tab-mut', self: ['node', 'test/second-tab-emulator.test.js', '--self-test'], mut: mutOf('test/second-tab-emulator.test.js', MUT_APP), mutOnly: true },
  /* Lane B (Nov 2026 review D1, D4, P4): no caregiver can read a live link token; two deletions at
     once never leave a ghost owner or an empty family nobody purges; a removal closes her other invites. */
  { name: 'links-leave-rules', emu: 'node links-leave-rules.test.js' },
  { name: 'links-leave', self: ['node', 'test/links-leave.test.js'] },
  /* One invite per family per address (lane C): nobody can hold a person's invite slot against her
     real family, an owner's circle says when an invite was declined, and an empty Cubby is not warned
     about switching for good. */
  { name: 'invite-family-rules', emu: 'node invite-family-rules.test.js' },  // invites/{email}/from/{hid}: who reads, writes, joins, spends
  { name: 'invite-households', emu: 'node invite-households.test.js' },      // the founder's reports and the Worker's funnel query count both kinds of email invite
  /* The daily funnel snapshot on workerd (Miniflare, offline) with Firestore answered by this emulator: its
     subrequests (fetch + D1) per invocation at 25, 50 and 2,000 households, and one whole cron tick against
     Workers Free's 50. It failed every day from 21 Nov 2026 on that cap, which nothing local could see. */
  { name: 'funnel-snapshot-workerd', emu: 'node funnel-snapshot-workerd.test.js' },
  { name: 'ops-admin', emu: 'node ops-admin.test.js' },                      // Cubby Ops serves /api/data from a real Firestore on firebase-admin 14
  { name: 'invite-family', self: ['node', 'test/invite-family.test.js'] },   // several families, "Not joined yet", the empty-Cubby question
  /* The admin Worker's masked reads, Auth listing and refresh on the REAL Firestore and Auth emulators:
     every mask honoured by the server, nothing planted reaches D1 or a page, a real 404 reads as held. */
  { name: 'admin-read-emu', self: ['node', 'test/admin-read-emulator.test.js'] },
];

/* ---- The emulator tier on FREE ports (Nov 2026, the pre-push emulator lane). ----
   Every emu suite used to run as `npx firebase-tools emulators:exec` from test/, which reads the repo's
   firebase.json and binds Firestore on 8080 (plus hub 4400, logging 4500, websocket 9150). On this Mac
   8080 is usually another session's server, so the tier either failed to start or, worse, a suite with a
   hard-coded host graded and CLEARED another session's emulator. So each run gets seven ports nothing is
   listening on: an `emu` suite runs inside a temp firebase.json that names them (rules copied from THIS
   tree), and a `self` suite gets them as FS_PORT/AUTH_PORT/WEB_PORT/STATIC_PORT/HUB_PORT/LOG_PORT/WS_PORT,
   which every self-hosting suite reads. The CLI is test/node_modules' own firebase when it is there, so
   nothing is fetched from npm at push time. */
async function emuPorts() {
  const names = ['FS_PORT', 'AUTH_PORT', 'WEB_PORT', 'STATIC_PORT', 'HUB_PORT', 'LOG_PORT', 'WS_PORT'];
  const picked = await freePorts(names.length), out = {};
  names.forEach((n, i) => { out[n] = picked[i]; });
  return out;
}
/* n distinct free ports. EMU_PORT_RANGE=7601-7639 keeps every pick inside a band a session has agreed to use
   (a shared Mac where other sessions own other ports), searched from the bottom; without it they come from
   OWN_BAND (freeRun, below). tools/nightly.sh takes its ports here too (--free-ports=N), so there is one picker. */
async function freePorts(n) {
  const band = /^(\d+)-(\d+)$/.exec(process.env.EMU_PORT_RANGE || '');
  const out = [];
  if (band) {
    for (let p = Number(band[1]); p <= Number(band[2]) && out.length < n; p++) if (await portIsFree(p)) out.push(p);
    if (out.length < n) throw new Error('EMU_PORT_RANGE ' + band[0] + ' has no ' + n + ' free ports');
    return out;
  }
  while (out.length < n) { const p = await freeRun(1); if (!out.includes(p)) out.push(p); }
  return out;
}
/* n consecutive free ports; the first is returned. Inside EMU_PORT_RANGE when set, from its bottom. Otherwise
   from OWN_BAND, 20000-32000, below the ephemeral ranges of macOS (49152-65535) and Linux (32768-60999), from
   an offset this process picks at random and moves past each pick. It used to take the port the OS handed out
   for listen(0) and use the ones after it; macOS hands those out in order, so p+1 was the very next port any
   other process was given, and two suites at once took each other's ports (27 Nov 2026, tree-server case 7).
   `handed`, when given, is the caller's list of the runs it has handed out and not yet taken back, [first, last]
   each: a pick skips every port in them, free or not, and adds its own. A port a run was handed is free until
   the run binds it, and a runner binds its band's top at once (its tree server) but an emulator suite's seven
   below it only when that suite starts. So the gate-limit self-test, under EMU_PORT_RANGE, gave its next run the
   bottom of its 8-port run's band, and that run then had no 7 free ports (17 Dec 2026 skeptic). */
const OWN_BAND = [20000, 32000];
let ownCursor = OWN_BAND[0] + Math.floor(Math.random() * (OWN_BAND[1] - OWN_BAND[0] + 1));
async function freeRun(n, handed) {
  const band = /^(\d+)-(\d+)$/.exec(process.env.EMU_PORT_RANGE || '');
  const out = (p) => (handed || []).some(([a, b]) => p >= a && p <= b);
  const all = async (p) => { for (let k = 0; k < n; k++) if (out(p + k) || !(await portIsFree(p + k))) return false; return true; };
  const take = (p) => { if (handed) handed.push([p, p + n - 1]); return p; };
  if (band) { for (let p = Number(band[1]); p + n - 1 <= Number(band[2]); p++) if (await all(p)) return take(p); throw new Error('EMU_PORT_RANGE ' + band[0] + ' has no ' + n + ' free ports in a row'); }
  const [lo, hi] = OWN_BAND, size = hi - lo + 1;
  for (let i = 0; i < size; i++) {
    const p = lo + ((ownCursor - lo + i) % size);
    if (p + n - 1 > hi) continue;
    if (await all(p)) { ownCursor = p + n > hi ? lo : p + n; return take(p); }
  }
  throw new Error('no ' + n + ' free ports in a row in ' + lo + '-' + hi);
}
/* Free means nothing listens there at ANY address a gate's URL can reach. serve.js listens on the wildcard
   address, the gates ask 127.0.0.1, and the self-hosting suites ask `localhost` (::1 first on macOS). On macOS
   a socket can bind 127.0.0.1 beside a server already listening on [::] at the same port, and [::] beside one
   on 0.0.0.0 (both measured on 16 Nov 2026), so asking 127.0.0.1 alone called a port held by another
   session's serve.js free, and this run's own serve.js then died on EADDRINUSE while the other answered. An
   address family this machine does not have (no IPv6) holds nothing, so it does not make a port busy. */
const PORT_HOSTS = [undefined, '0.0.0.0', '127.0.0.1', '::1'];
function portFreeOn(port, host) {
  return new Promise((res) => {
    const s = net.createServer();
    s.once('error', (e) => res(e.code === 'EAFNOSUPPORT' || e.code === 'EADDRNOTAVAIL'));
    s.listen(host === undefined ? { port } : { port, host }, () => s.close(() => res(true)));
  });
}
async function portIsFree(port) {
  for (const h of PORT_HOSTS) if (!(await portFreeOn(port, h))) return false;
  return true;
}
function emuEnv(ports) {
  const env = Object.assign({}, process.env);
  Object.keys(ports).forEach((k) => { env[k] = String(ports[k]); });
  if (process.env.JAVA_HOME) env.PATH = path.join(process.env.JAVA_HOME, 'bin') + path.delimiter + (process.env.PATH || '');
  return env;
}
function emuConfig(ports) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-emu-'));
  fs.copyFileSync(path.join(ROOT, 'firestore.rules'), path.join(dir, 'firestore.rules'));
  fs.writeFileSync(path.join(dir, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: { firestore: { port: ports.FS_PORT, websocketPort: ports.WS_PORT }, hub: { port: ports.HUB_PORT },
      logging: { port: ports.LOG_PORT }, ui: { enabled: false }, singleProjectMode: true },
  }));
  return dir;
}
function firebaseCli() {
  const local = path.join(ROOT, 'test', 'node_modules', '.bin', 'firebase');
  return fs.existsSync(local) ? [local] : ['npx', 'firebase-tools'];
}

/* Bug-bashing on the emulator: each self-test plants a known bug and must catch it (Nov 2026). The long
   seeded runs are nightly (tools/nightly.sh), not here. */
EMU_GATES.push(
  { name: 'fuzz-rules',   self: ['node', 'tools/fuzz_rules.js', '--self-test'], mut: mutOf('tools/fuzz_rules.js', 'firestore.rules', 'firebase.json', 'test/helpers/'), mutOnly: true },   // model vs real rules, every role
  { name: 'chaos',        self: ['node', 'tools/chaos.js', '--self-test'], mut: mutOf('tools/chaos.js', MUT_APP), mutOnly: true },        // two phones, real app, planted lost write, a deletion after a stale sign-in
);
/* The usage tracker's emulator tier (tools/usage_tracker_check.js --emulator): PRIV-4 through the real sign-in
   layer (S20), a deletion that does not finish and signing out (S21), account deletion saying only what is true,
   with the recent sign-in asked for before anything is deleted, on the web and in the iPhone app (S22), a stop at
   the login signing her out and "sign in again, then delete" finishing it (S23, S23b), and a leave whose answer was
   lost not stopping the deletion (S24), S23-S24 under this tree's firestore.rules; --self-test runs their
   mutants.
   A browser gate, so it gets 'url' (the tree server, below) like a tree gate, and FS_PORT/WS_PORT for the
   Firestore emulator it starts itself from the jar firebase-tools caches. Kept after `rules`, which downloads
   that jar on a fresh machine (CI). It used to run in the tree tier, which made every push need java. */
EMU_GATES.push(
  { name: 'usage-tracker-emu', self: ['node', 'tools/usage_tracker_check.js', 'url', '--emulator', '--self-test'], mut: mutOf('tools/usage_tracker_check.js', MUT_APP) },
);
/* The usage events' SQL on workerd's OWN D1 (Miniflare, local and offline: started with cf: false, and any
   socket beyond loopback is refused and fails the gate), not only on the node:sqlite shim every other usage
   test uses: what D1 refuses (BEGIN, SAVEPOINT, a bound undefined, 101 parameters, a 6-term compound SELECT,
   a 51-byte LIKE pattern), the real code paths on both engines with every answer compared, D1's rows_written
   against wrangler.toml's write arithmetic, and usage-ingest, usage-route, usage-erasure and admin-screens
   re-run on D1 with every statement shadowed on node:sqlite. --self-test: each break D1 alone can see must be
   red on D1 and green on the shim, and a harness started without cf: false must be caught reaching out.
   Emulator tier because it starts a runtime of its own; it finds the pinned miniflare in tools/node_modules
   (CI's emulator job installs it) or npx's cache (MINIFLARE_PATH is held to the same pin), and fails, never
   skips, without it. A push touching only wrangler.toml or schema/usage.sql runs this tier too. A SIGTERM,
   SIGINT, SIGHUP or SIGALRM to a process holding a D1 stops its workerd first (section 0 checks each). */
EMU_GATES.push(
  { name: 'usage-d1', self: ['node', 'test/usage-d1-engine.test.js', '--self-test'], mut: mutOf('test/usage-d1-engine.test.js', MUT_WORKER, 'test/usage-ingest.test.js', 'test/usage-route.test.js', 'test/usage-erasure.test.js', 'test/admin-screens.test.js') },
);
/* The same delivery checks on workerd itself (Miniflare, offline): the sendRef entry and the hashed cooldown in
   workerd's own Cache API (nothing under the address), AbortSignal.timeout, a real rate-limit binding, and
   workerd's console. Emulator tier because it starts a runtime; WEB_PORT is workerd's port. The panel's half
   (what she sees for each answer) is in ios-signin, above. */
EMU_GATES.push(
  { name: 'signin-delivery-workerd', self: ['node', 'test/signin-delivery-workerd.test.js'] },
);
/* A gate's Firebase CLI sends no usage stats, so a slow network cannot turn a green suite red, and a suite or an
   emulator that really fails is still red (cliConfigDir, below). Starts the real CLI with the auth emulator only. */
EMU_GATES.push(
  { name: 'cli-stats', self: ['node', 'test/cli-stats.test.js', '--self-test'], mut: mutOf('test/cli-stats.test.js', 'tools/gates.js', 'test/package-lock.json', 'firebase.json') },
);

/* The tree server's port. Inside EMU_PORT_RANGE when one is set, so a session that agreed a band stays in
   it for every port this runner binds, taken from the TOP of the band so the emulator picks (which start
   at the bottom) are not pushed out of it; otherwise freeRun's own band, like every other port. */
async function treePort() {
  const band = /^(\d+)-(\d+)$/.exec(process.env.EMU_PORT_RANGE || '');
  if (!band) return freeRun(1);
  for (let p = Number(band[2]); p >= Number(band[1]); p--) if (await portIsFree(p)) return p;
  throw new Error('EMU_PORT_RANGE ' + band[0] + ' has no free port for the tree server');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- The tree server is THIS tree's, from before the first gate to after the last (Nov 2026). ----
   A run graded another checkout while its banner said "serving THIS tree". Another session's orphaned serve.js
   held [::]:7739; the port check asked only 127.0.0.1, so 7739 looked free; this run's serve.js died on
   EADDRINUSE, unseen because its output was ignored; and waitFor() took any answer, which came from the
   orphan. usage-tracker then failed a check this tree passes, on that tree's older app; the mirror case is a
   pass for code that is broken. So the run now refuses before the first gate unless:
     - the port was free at every address (portIsFree above);
     - THIS run's serve.js said it is listening (its "serving" line), and had not exited;
     - TREE_PROOF, fetched from the server, is byte for byte what this tree holds (a file this tree does not
       have must be a 404; test/prepush-worktree.test.js runs this runner in a throwaway repo with no app/).
   After the last gate the server must still be up and still serve those bytes, or the run fails; and no gate
   starts after it has exited. `node tools/gates.js --self-test-tree-server` stages each of these. */
const TREE_PROOF = ['app/index.html', 'app/store-firebase.js', 'app/sw.js'];
/* One GET on a connection of its own (agent: false): a pooled one could be a socket the server already closed. */
function getBytes(url) {
  return new Promise((res, rej) => {
    const req = require('http').get(url, { agent: false }, (r) => {
      const parts = [];
      r.on('data', (d) => parts.push(d));
      r.on('end', () => res({ status: r.statusCode, body: Buffer.concat(parts) }));
      r.on('error', rej);
    });
    req.on('error', rej);
    req.setTimeout(10000, () => req.destroy(Object.assign(new Error('no answer in 10 s'), { code: 'ETIMEDOUT' })));
  });
}
async function treeMismatch(root, base) {
  const bad = [];
  for (const rel of TREE_PROOF) {
    let want = null;
    try { want = fs.readFileSync(path.join(root, rel)); } catch (e) { want = null; }
    let status = 0, got = null;
    try { const r = await getBytes(base + '/' + rel); status = r.status; got = r.body; }
    catch (e) { bad.push(rel + ' got no answer (' + (e.code || e.message) + ')'); continue; }
    if (want === null) { if (status !== 404) bad.push(rel + ' is not in this tree, yet it was served (' + status + ', ' + got.length + ' bytes)'); continue; }
    if (status !== 200) { bad.push(rel + ' answered ' + status + ' (this tree has ' + want.length + ' bytes)'); continue; }
    if (!got.equals(want)) {
      let i = 0;
      while (i < want.length && i < got.length && want[i] === got[i]) i++;
      bad.push(rel + ' differs: ' + got.length + ' bytes served, ' + want.length + ' in this tree, the first difference at byte ' + i);
    }
  }
  return bad;
}
/* Asked twice before it says no, so a file saved in the middle of the comparison is not taken for a stranger. */
async function checkTree(root, base) {
  const bad = await treeMismatch(root, base);
  if (!bad.length) return bad;
  await sleep(300);
  return treeMismatch(root, base);
}
/* The tree server lives only as long as this runner. serve.js runs inside a small wrapper that exits when its
   stdin closes, and its stdin is a pipe only this runner holds, which the OS closes however the runner ends:
   a SIGKILL, or a signal with no handler here, included. Before (16 Nov 2026), nightly.sh's watchdog (perl's
   alarm, then exec) ended a run with SIGALRM, which nothing caught, and its serve.js went on listening with
   PPID 1 (seen on :7879), the same leftover as the orphans in this machine's port bands. serve.js itself is
   unchanged and still the tree's own: the wrapper loads it by path, so it serves the folder it sits in and
   prints its "serving" line. */
const TETHER = 'process.stdin.on("end", () => process.exit(0)); process.stdin.on("error", () => process.exit(0));'
  + ' process.stdin.resume(); require(process.argv[1]);';
/* Starts root's own serve.js on port and resolves once it is listening and serving root's bytes; otherwise it
   kills it and rejects with the reason. `track` gets the handle at once, so a signal during the start can
   stop it. handle.gone is set if it exits on its own (not by stop()). */
function startTreeServer(root, port, track) {
  const proc = spawn(process.execPath, ['-e', TETHER, path.join(root, 'tools', 'serve.js')],
    { cwd: root, env: Object.assign(childEnv(), { PORT: String(port) }), stdio: ['pipe', 'pipe', 'pipe'] });
  const srv = { proc, port, base: 'http://127.0.0.1:' + port, said: '', gone: null, stopping: false,
    stop() { srv.stopping = true; try { proc.kill(); } catch (e) { /* already gone */ } } };
  if (track) track(srv);
  const keep = (d) => { if (srv.said.length < 8000) srv.said += d; };
  proc.stdout.on('data', keep);
  proc.stderr.on('data', keep);
  proc.on('close', (code, signal) => { if (!srv.stopping) srv.gone = signal ? 'killed by ' + signal : 'exit code ' + code; });
  proc.on('error', (e) => { if (!srv.stopping) srv.gone = 'it could not start: ' + e.message; });
  const reason = () => { const l = srv.said.split('\n').find((x) => /Error|EADDR/.test(x)) || srv.said.split('\n')[0] || 'it printed nothing'; return l.trim().slice(0, 160); };
  const look = '\n  Another checkout\'s server may be listening there: lsof -nP -iTCP:' + port + ' -sTCP:LISTEN';
  return (async () => {
    const until = Date.now() + 15000;
    while (!/^serving /m.test(srv.said) || !proc.pid) {
      if (srv.gone) throw new Error('the tree server for ' + root + ' on port ' + port + ' exited before it was listening (' + srv.gone + '): ' + reason() + look);
      if (Date.now() > until) throw new Error('the tree server for ' + root + ' on port ' + port + ' never said it was listening' + look);
      await sleep(50);
    }
    const bad = await checkTree(root, srv.base);
    if (srv.gone) throw new Error('the tree server for ' + root + ' on port ' + port + ' exited as it started (' + srv.gone + '): ' + reason() + look);
    if (bad.length) throw new Error('what answers at ' + srv.base + ' is not THIS tree (' + root + '): ' + bad.join('; ') + look);
    return srv;
  })().catch((e) => { srv.stop(); throw e; });
}
/* No gate inherits the repository git handed a hook (Nov 2026). Inside a hook git exports GIT_DIR, and from a
   LINKED worktree it points into the SHARED repository (<repo>/.git/worktrees/<name>). Two gates build
   throwaway repos with plain `git init/config/commit/reset`, and with GIT_DIR inherited every one of those
   wrote the real repository instead: a probe push from a worktree left core.bare=true, core.hooksPath=/dev/null,
   a test user.email and rewritten branch heads, shared by every worktree, while the gate said PASS. Every
   gate runs with its cwd inside this checkout, so git still finds the right repository without them.
   test/prepush-worktree.test.js pushes from a real linked worktree and cuts the scrub line out to watch it go red. */
const GIT_REPO_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_PREFIX'];
/* No gate's Firebase CLI sends usage stats (23 Dec 2026). When a Mac's CLI has them on, it posts to Google
   Analytics after the emulators stop and gives up after 5 s with an error, so on a slow network a suite that had
   printed PASS and exited 0 came back red (invite-family, admin-read-emu, fuzz-rules and chaos in one run). The CLI
   has no switch for it in the environment: it reads `usage` from $XDG_CONFIG_HOME/configstore/firebase-tools.json,
   or ~/.config without one. So every gate gets a config folder of this run's own with usage off, and the person's
   own file is never written. Everything else in their folder (git's global ignore) is linked through. Every gate, not
   only the emulator tier: preg-tick-race, quick-saves and two-caregivers start the CLI from the tree tier. Its exit code still
   counts, so an emulator that breaks is still red (test/cli-stats.test.js). CI never had the setting. */
let cliConfig = null;
function cliConfigDir() {
  if (cliConfig) return cliConfig;
  const own = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-cli-config-'));
  let names = [];
  try { names = fs.readdirSync(own); } catch (e) { /* no config folder: nothing to link */ }
  for (const n of names) if (n !== 'configstore') fs.symlinkSync(path.join(own, n), path.join(dir, n));
  fs.mkdirSync(path.join(dir, 'configstore'));
  fs.writeFileSync(path.join(dir, 'configstore', 'firebase-tools.json'), JSON.stringify({ usage: false }));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* best effort */ } });
  return (cliConfig = dir);
}
function childEnv(env) {
  const e = Object.assign({}, env || process.env);
  for (const k of GIT_REPO_ENV) delete e[k];
  e.XDG_CONFIG_HOME = cliConfigDir();
  return e;
}
/* ---- Every gate has a time limit (Dec 2026). ----
   PR #90's tree shard 8/8 hit CI's 45-minute job timeout twice, inside one gate, and printed nothing: Chrome
   opens a spare socket to each local server and never sends on it, and on Node <= 24 server.close() waits for
   that socket (105-190 s per server, 23 of its 26 servers). Nothing here bounded a gate, so one stuck gate ate
   the whole job and GitHub killed it before the runner could say which. Now each gate gets
     max(LIMIT_FLOOR_S, LIMIT_TIMES x its seconds in tools/gate-times.json), at most LIMIT_CAP_S, but never under
     LIMIT_OVER x those seconds (a gate CI already times near the cap is slow, not stuck: PR #92 records
     next-account-cache-mut2 at 1320.6 s, which the cap alone would kill every run);
   LIMIT_UNKNOWN_S for a gate the file does not hold; or its own `limitS` (still capped). A gate that runs out is
   killed: every process under it is found by walking parent pids, BEFORE any signal (a process whose parent dies
   is re-parented and leaves the tree), then its process group (it leads one of its own) and those processes get
   SIGTERM, and LIMIT_GRACE_MS later SIGKILL. It FAILS, even if it caught the SIGTERM and exited 0, with a line
   naming its limit and its last line, and the run goes on to the next gate. That FAIL line is printed the moment
   the gate ends, so even a run GitHub kills later has said which gate it was.
   The numbers, against CI's own times (ten PR runs of 15 Dec 2026, PRs #81, #87, #88, #92, #93 and #94: a tree
   shard's job took 12.9-19.0 min, an emulator shard's 7.4-34.7, setup at most 44 s; timeout-minutes: 45):
     4x and 180 s: gate-times.json holds, for each of the 283 gates those runs ran, the longest time CI took for it
       in them (62 of the times it held before were more than 1.25x under CI's, home-same 206 s for 349). With those
       the gate closest to its limit on CI is next-account-cache-mut, 878 s of its 1200 s (0.73; on PR #92, which
       gives it 20 mutants for 14, and 351-433 s on the others), then usage-tracker-emu, 750 s (0.63); every other
       gate is under 0.4 (admin-access-log, 471 s of 1200), and one under the cap at 0.25 at most, by the 4x. 180 s is
       three minutes for a gate the file says takes seconds: a cold Chrome or emulator start on a loaded machine.
     600 s for a gate with no time: 5 of the 291 gates have none, all live (they run only with --live, never on
       CI), so it is for a gate added since, until the file holds its CI time; the header of every run names such
       gates (untimedNote, below). Until 15 Dec 93 had none, and three of them ran past 300 s on CI:
       next-account-cache-mut (878 s, which 600 s would have killed), mhealth-read-first-emu (396 s) and
       access-lost-emu (313 s). A review read CI's logs wanting a space between a gate's name and its verdict, and
       a name of 18 or more has none (nameCell, below), so it missed the first two; tools/shard.js reads them now.
     1200 s cap: by gate-times.json (CI's times, plus the Mac's for gate-limit, close-server and node-parity) a tree
       shard plans 17.3 min and an emulator shard 14.6 (in 6 since PR #104; 19.8 in 4). One gate run out to its limit
       in place of its time, with 60 s of setup, ends the worst job at 33.0 min (a tree shard, brand-py; the worst
       emulator shard 28.7, chaos at 1200 s for its 313, of its 60 minutes), 12 before GitHub's kill, room for the
       summary and the artifact upload. usage-tracker-emu took
       872.8 s on the Mac on 29 Nov (0.73 of the cap); without the cap its limit would be 50 min, past the job. The
       Chrome-free gates run in 3 parts (`gates-part`, 24 Dec 2026), each planning 14.9 min; brand-py run out to its
       limit ends its part under 36 of the 45 (.github/workflows/gates.yml).
       gate-limit's own 600 s (its limitS, until CI has timed it) run out adds 9.2 min to a job; brand-py's adds 14.6.
     5 s grace: puppeteer's own SIGTERM handler closes Chrome, and firebase-tools' stops its Java. Both run in
       process groups of their own, which the group kill misses, so they are reached as processes under the gate:
       if their parent's handler is stuck, the SIGTERM and then the SIGKILL reach them anyway. 5 s more for its
       output to close (LIMIT_DRAIN_MS): a process outside its group and under nothing (started detached by a gate
       that has since exited) can hold it, and the run must not wait on that. That process is left running.
     Two costs, accepted. A pid collected under the gate at its limit is SIGKILLed 5 s later (up to 10 s, if the
       runner exits during the drain): if that process ended in between and the system gave its pid to a new one,
       the new one is killed. macOS and Linux hand pids out in turn, so a pid comes back only once the counter has
       wrapped (at 99,999 on macOS), and no gate starts that many processes in 10 s. And a SIGKILL to the runner
       cannot be caught: the running gate, a session of its own, runs on untethered (PPID 1, no limit). Stop a run
       with a SIGTERM, or SIGKILL the gate's group too (`kill -9 -<gate pid>`, docs/TESTING.md).
   `node tools/gates.js --self-test-gate-limit` stages a stuck gate against a real runner in a temp tree. */
const LIMIT_FLOOR_S = 180, LIMIT_TIMES = 4, LIMIT_UNKNOWN_S = 600, LIMIT_CAP_S = 1200, LIMIT_OVER = 1.5;
const LIMIT_GRACE_MS = 5000, LIMIT_DRAIN_MS = 5000;
const GATE_TIMES = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'gate-times.json'), 'utf8')).seconds || {}; } catch (e) { return {}; } })();
/* times: { name: seconds }, tools/gate-times.json's unless given (the self-test gives its own). A gate's recorded
   seconds, or NaN when it has none: the one test of "has a time" that gateLimit and untimedNote share, so the header
   can never name a gate the limit treats as timed, or miss one it gives 600 s. */
function recordedTime(g, times) {
  return Object.prototype.hasOwnProperty.call(times, g.name) ? Number(times[g.name]) : NaN;
}
function gateLimit(g, times) {
  times = times || GATE_TIMES;
  if (Number(g.limitS) > 0) return Math.min(Number(g.limitS), LIMIT_CAP_S);
  const t = recordedTime(g, times);
  return Number.isFinite(t) ? Math.max(Math.ceil(LIMIT_OVER * t), Math.min(LIMIT_CAP_S, Math.max(LIMIT_FLOOR_S, Math.ceil(LIMIT_TIMES * t)))) : LIMIT_UNKNOWN_S;
}
/* The header line naming the gates of a run that tools/gate-times.json has no time for and no limitS covers: each
   gets LIMIT_UNKNOWN_S (and counts 60 s in a shard split). Named in every job's log rather than refused: a new gate's
   honest time is CI's, known only once CI has run it, and one over the 600 s fails anyway, naming its limit. */
function untimedNote(gates, times) {
  times = times || GATE_TIMES;
  const none = gates.filter((g) => !(Number(g.limitS) > 0) && !Number.isFinite(recordedTime(g, times))).map((g) => g.name);
  return none.length
    ? 'time limits: ' + none.length + (none.length === 1 ? ' gate has' : ' gates have') + ' no time in tools/gate-times.json, so ' + LIMIT_UNKNOWN_S + ' s each: ' + none.join(', ')
    : 'time limits: every gate here has a time in tools/gate-times.json (its limit is ' + LIMIT_TIMES + 'x that, ' + LIMIT_FLOOR_S + '-' + LIMIT_CAP_S + ' s) or a limit of its own';
}
/* A gate leads its own process group (spawned detached), so its pid is the group's id: this reaches the gate and
   everything it started that did not leave the group. */
function killGroup(p, sig) {
  if (!p || !p.pid) return;
  try { process.kill(-p.pid, sig); } catch (e) { /* the group is gone */ }
}
/* Every process under pid now, by walking parent pids (`ps -A -o pid= -o ppid=`, the same on macOS and Linux);
   none if ps fails. */
function descendants(pid) {
  let rows = '';
  try { rows = execFileSync('ps', ['-A', '-o', 'pid=', '-o', 'ppid='], { encoding: 'utf8' }); } catch (e) { return []; }
  const kids = new Map();
  for (const l of rows.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)/.exec(l);
    if (m) kids.set(Number(m[2]), (kids.get(Number(m[2])) || []).concat(Number(m[1])));
  }
  const out = [], todo = [pid];
  while (todo.length) for (const k of kids.get(todo.shift()) || []) if (!out.includes(k)) { out.push(k); todo.push(k); }
  return out;
}
/* Every process under a gate now, kept in p.under. Only while the gate runs: once it has exited its pid is free for
   another process, and what it started has left its tree anyway. */
function collectUnder(p) {
  if (p.exitCode === null && p.signalCode === null) p.under = (p.under || []).concat(descendants(p.pid));
}
/* A gate's process group and every process collected under it. */
function killGate(p, sig) {
  killGroup(p, sig);
  for (const k of p.under || []) { try { process.kill(k, sig); } catch (e) { /* gone */ } }
}
/* The last non-empty line a gate printed, as printed but for the whitespace around it, cut to fit a summary line. */
function lastLine(out) {
  const l = String(out).split(/[\r\n]+/).map((x) => x.trim()).filter(Boolean).pop();
  if (!l) return '(it printed nothing)';
  return l.length > 120 ? l.slice(0, 119) + '…' : l;
}
function outOfTimeLine(over) {
  const said = 'ran out of its ' + over.limitS + ' s limit, so its process group and every process under it were killed'
    + (over.exited ? ' (it had exited ' + over.exited + '; what it started still held its output)' : '');
  return said + '; its last line: ' + over.last;
}
/* The gate running now, so this runner can take it (its group and every process under it) along as it exits:
   killRunningGate, below. */
let runningGate = null;
const STOP_SETTLE_MS = 2000;
function run(cmd, cwd, env, limitS) {
  limitS = limitS || LIMIT_UNKNOWN_S;
  return new Promise((res) => {
    /* Timed on the clock the limit's timer runs on (performance.now(): libuv's, which stops while the Mac sleeps),
       not the wall clock, which does not. A run that crossed a night (20 Dec 2026) printed thirdparty(live) at
       1633 s and claims(live) at 2120 s against their 600 s limit: the kill was on time, the printed time counted
       the sleep, and a time like that read into gate-times.json would set the next limit at 1.5 times it. The
       sleep is said apart (asleepMs, over a minute only). */
    const t0 = performance.now(), w0 = Date.now();
    /* detached: its own process group (and session), so the limit reaches all it started. */
    const p = spawn(cmd[0], cmd.slice(1), { cwd: cwd || ROOT, env: childEnv(env), detached: true });
    runningGate = p;
    let out = '', over = null, exited = null, closed = false, code = null, killed = false, settled = false, t1 = null, w1 = null;
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const finish = (c) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (runningGate === p) runningGate = null;
      /* A gate that ran out FAILS, even one that caught the SIGTERM and exited 0 (124, as timeout(1) exits). */
      const ms = Math.round((t1 === null ? performance.now() : t1) - t0), asleep = (w1 === null ? Date.now() : w1) - w0 - ms;
      res({ code: over ? 124 : c, out, ms, over, asleepMs: asleep > 60000 ? asleep : 0 });
    };
    const outOfTime = () => {
      over = { limitS, last: lastLine(out), exited };
      collectUnder(p);
      killGate(p, 'SIGTERM');
      setTimeout(() => {
        killGate(p, 'SIGKILL');
        killed = true;
        if (closed) return finish(code);
        setTimeout(() => { p.stdout.destroy(); p.stderr.destroy(); finish(code); }, LIMIT_DRAIN_MS);
      }, LIMIT_GRACE_MS);
    };
    const timer = setTimeout(outOfTime, limitS * 1000);
    p.on('exit', (c, s) => { exited = s ? 'on ' + s : 'with code ' + c; });
    /* After a limit the SIGKILL is sent whatever happened in the grace: a child that ignored the SIGTERM and
       holds no pipe would otherwise outlive a gate that obeyed it. */
    /* A gate that FAILs on its own is held STOP_SETTLE_MS before the run goes on (20 Dec 2026). A person stopping a
       run sends SIGTERM to the runner and everything under it at once; the gate can die of it first, and its FAIL,
       read at once, started the next gate before the runner's own SIGTERM was handled. In the hold that SIGTERM
       lands, and the run ends with nothing new started. Its time is taken at the close, not after the hold. */
    p.on('close', (c) => {
      closed = true; code = c;
      if (over && !killed) return;
      if (over || c === 0) return finish(c);
      t1 = performance.now(); w1 = Date.now();
      clearTimeout(timer);
      setTimeout(() => finish(c), STOP_SETTLE_MS);
    });
    p.on('error', (e) => { if (p.pid) out += '\n' + e.message; else { out = String(e.message); finish(127); } });   // no pid: it never started
  });
}
/* As this runner exits, however it exits but by a SIGKILL (a signal it catches, an error), the running gate goes
   with it, SIGKILLed: its process group and every process under it. A gate leads a session of its own, so nothing
   else would reach it. Registered in the run below. */
function killRunningGate() {
  const p = runningGate;
  if (!p) return;
  collectUnder(p);
  killGate(p, 'SIGKILL');
}
/* Every gate runs through here, so every gate is watched. Headless Chrome saves an <a download> into
   the real ~/Downloads, and by 2026-09-24 the suite had left 223 calendar files there, a pair a run.
   A gate that adds an entry to the watched folder FAILS, whatever its own exit code, and the failure
   names the files and the fix (tools/gate_downloads.js). `watch` is null where there is no ~/Downloads
   (CI is Linux), and then nothing is checked. Every gate is also timed (gateLimit above): without a
   limitS here, the one tools/gate-times.json gives its name. */
async function runGate(name, cmd, cwd, watch, env, limitS) {
  const before = dl.snapshot(watch);
  const r = await run(cmd, cwd, env, limitS || gateLimit({ name }));
  if (r.over) r.out += '\n' + name + ' FAIL: ' + outOfTimeLine(r.over) + '\n';
  const left = dl.added(before, dl.snapshot(watch));
  if (left.length) {
    r.code = r.code || 1;
    r.downloads = dl.guardMessage(name, left, watch);
    r.out += '\n' + r.downloads + '\n';
  }
  return r;
}
// The one line worth keeping from a gate that passed, or the first real failure from one that did not.
function gist(out, okRun) {
  const lines = out.split('\n').map((l) => l.trim()).filter(Boolean);
  if (okRun) {
    const last = [...lines].reverse().find((l) => /PASS|✓|passed/.test(l));
    return (last || lines[lines.length - 1] || '').slice(0, 96);
  }
  const bad = lines.find((l) => /FAIL|✗|Error|error:|failed/.test(l));
  return (bad || lines[lines.length - 1] || 'no output').slice(0, 96);
}
/* A gate's summary line after its name and time: its limit first (gist would pick some earlier line), then the
   downloads guard, then gist. */
function summaryOf(r, okRun) {
  return (r.over ? outOfTimeLine(r.over) : r.downloads ? r.downloads.split('\n')[0] : gist(r.out, okRun))
    + (r.asleepMs ? '  (and ' + Math.round(r.asleepMs / 1000) + ' s with the Mac asleep, not counted)' : '');
}
/* A gate's result line, written in two parts: its name as it starts, its verdict and time as it ends, then its
   summary. The name is padded to 18, so a name of 18 or more meets its verdict ("next-account-cache-mutok"):
   tools/shard.js and tools/nightly_report.js read these lines back (shard.js's self-test builds them with these two). */
const nameCell = (name) => '  ' + name.padEnd(18);
const verdictCell = (pass, ms) => (pass ? 'ok  ' : 'FAIL') + '  ' + String((ms / 1000).toFixed(1) + 's').padStart(7);

/* What the summary prints of a failing gate's output. Keep the HEAD as well as the tail. A gate names the host,
   port or tree it graded in its opening lines; the assertions come last. Tail-only truncation threw away the one
   line that identified the run and kept 14 that misdescribed it: deploy-excl(live) spent 17 days reporting
   localhost's contents as production's, and the "live, <BASE>" header that would have shown it at a glance was
   exactly what fell off the top. */
const EXCERPT_HEAD = 10, EXCERPT_TAIL = 25;
/* And every FAIL line, with the 3 after it (a check's got: detail is the line after), wherever it falls: a
   long gate's failure sits in its middle, and S21.again-flows failed on CI three times in Nov 2026 with its
   detail among the elided lines. So is every CRASH line: where a page error happened (test/helpers/crash-report.js). */
const EXCERPT_AFTER = 3;
function excerpt(out) {
  const lines = String(out).split('\n');
  const HEAD = EXCERPT_HEAD, TAIL = EXCERPT_TAIL;
  if (lines.length <= HEAD + TAIL) return lines.join('\n');
  const keep = lines.map((l, i) => i < HEAD || i >= lines.length - TAIL);
  lines.forEach((l, i) => { if (/^\s*CRASH\b/.test(l)) keep[i] = true; if (/\bFAIL\b/.test(l)) for (let j = i; j <= i + EXCERPT_AFTER && j < lines.length; j++) keep[j] = true; });
  const shown = [];
  for (let i = 0; i < lines.length;) {
    if (keep[i]) { shown.push(lines[i]); i++; continue; }
    let j = i; while (j < lines.length && !keep[j]) j++;
    shown.push('  … ' + (j - i) + (j - i === 1 ? ' line' : ' lines') + ' elided …');
    i = j;
  }
  return shown.join('\n');
}

/* node tools/gates.js --self-test-excerpt. A long failing output, as usage-tracker-emu's is on CI (its run,
   then 26 mutants), with the one FAIL and its got: detail in the middle: the printed excerpt must carry them.
   S21.again-flows failed on CI three times in Nov 2026 and each time its detail was among the elided lines. */
function selfTestExcerpt() {
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(x).slice(0, 600) : '')); } };
  console.log('\nfailure excerpt: a failing gate\'s FAIL lines and their detail survive the elision');
  const pad = (k, n) => Array.from({ length: n }, (_, i) => '  ok   ' + k + '.' + i + ' a check that passed');
  const out = ['usage-tracker (emulator tier): http://127.0.0.1:1  sections S21', 'firestore emulator: jar on 127.0.0.1:2']
    .concat(pad('S20', 40), [
      '  FAIL S21.again-flows signed out and in again on the same page: her events flow again',
      '         got: {"oldHid":"h1","back":"h2","seen":"zz-del-late","sent":[]}',
      '  ok   S21.next one',
      '  ok   S21.and the next',
      '  ok   S21.fourth after: may go',
    ], pad('S22', 20), ['CRASH Mona: the Firestore client failed, thrown +1.200s after it opened', 'CRASH   at a.b (x.js:1:2)', 'CRASH     +1.100s Listen 4: target REMOVE [2] cause 7'], pad('S22', 40), [
      '  FAIL S23.second a second failure',
      '         got: {"second":true}',
    ], pad('S24', 40), ['self-test: 26 of 26 mutants caught', 'USAGE-TRACKER SELF-TEST: PASS']).join('\n');
  const got = excerpt(out), gl = got.split('\n');
  ok('the first FAIL line is printed', gl.includes('  FAIL S21.again-flows signed out and in again on the same page: her events flow again'), got);
  ok('with its got: detail', /got: \{"oldHid":"h1","back":"h2","seen":"zz-del-late","sent":\[\]\}/.test(got), got);
  ok('and the two lines after that', gl.includes('  ok   S21.next one') && gl.includes('  ok   S21.and the next'), got);
  ok('a second FAIL and its detail too', gl.includes('  FAIL S23.second a second failure') && gl.includes('         got: {"second":true}'), got);
  ok('where a page crashed is printed whole, from the middle of the output', gl.filter((l) => /^CRASH/.test(l)).length === 3, got);
  ok('the head is kept (the run names what it graded)', gl[0] === 'usage-tracker (emulator tier): http://127.0.0.1:1  sections S21', gl[0]);
  ok('the tail is kept', gl[gl.length - 1] === 'USAGE-TRACKER SELF-TEST: PASS', gl[gl.length - 1]);
  ok('the rest is still elided, and says how much', /lines elided/.test(got) && gl.length < out.split('\n').length && !gl.includes('  ok   S22.20 a check that passed'), gl.length);
  ok('the fourth line after a FAIL is elided', !gl.includes('  ok   S21.fourth after: may go'), got);
  const n = got.match(/… (\d+) lines? elided …/g) || [];
  const shown = gl.filter((l) => !/lines? elided/.test(l)).length, hidden = n.reduce((a, x) => a + Number(/\d+/.exec(x)[0]), 0);
  ok('every line is either printed or counted as elided', shown + hidden === out.split('\n').length, { shown, hidden, total: out.split('\n').length });
  const short = 'a\nFAIL b\nc';
  ok('a short output is printed whole', excerpt(short) === short, excerpt(short));
  const src = fs.readFileSync(__filename, 'utf8');
  ok('the summary prints each failed gate through excerpt()', /failed\.forEach\(\(f\) => \{[^}]*console\.log\(excerpt\(f\.out\)\)/.test(src));
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('FAILURE-EXCERPT SELF-TEST: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  return fail ? 1 : 0;
}

/* node tools/gates.js --self-test-downloads. Real gates, run through the real runGate(), against a
   temp folder standing in for ~/Downloads, so proving the guard never writes to the real one. */
async function selfTestDownloads() {
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(x).slice(0, 400) : '')); } };
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-downloads-guard-'));
  const plant = (name) => ['node', '-e', 'require("fs").writeFileSync(' + JSON.stringify(path.join(fake, name)) + ', "BEGIN:VCALENDAR")'];
  console.log('\ndownloads guard: a gate that saves into ~/Downloads fails, by name');

  const a = await runGate('vax-calendar', plant('robin-vaccines (7).ics'), ROOT, fake);
  ok('a gate that exits 0 but saves a file there FAILS', a.code !== 0, a.code);
  ok('naming the file it left', /robin-vaccines \(7\)\.ics/.test(a.out), a.out);
  ok('and the gate', /vax-calendar left 1 new entry/.test(a.out), a.out);
  ok('pointing at the helper', /downloadBehavior from tools\/gate_downloads\.js/.test(a.out), a.out);
  ok('and saying a download the human made trips it too', /A download you made yourself/.test(a.out), a.out);
  ok('in a line the summary row shows', /^FAIL downloads guard/.test(a.downloads || ''), a.downloads);

  const b = await runGate('quiet', ['node', '-e', '0'], ROOT, fake);
  ok('a gate that saves nothing passes, although the folder already holds files', b.code === 0 && !b.downloads, b.out);
  const c = await runGate('broken', ['node', '-e', 'process.exit(3)'], ROOT, fake);
  ok('a gate that fails on its own keeps its own exit code', c.code === 3, c.code);
  const d = await runGate('finder', plant('.DS_Store'), ROOT, fake);
  ok('Finder\'s .DS_Store is not a download', d.code === 0, d.out);
  if (process.platform === 'darwin') {
    /* A real download carries the app that saved it, which is how the founder tells a gate's file
       from one of their own. Stamp a planted file the way macOS stamps one, and read it back. */
    const stamp = path.join(fake, 'LEARNINGS.md');
    const q = await runGate('stamped', ['sh', '-c', 'printf x > "$0" && xattr -w com.apple.quarantine "0081;00000000;Claude;" "$0"', stamp], ROOT, fake);
    ok('a stamped download says which app saved it', /LEARNINGS\.md \(saved by Claude\)/.test(q.out), q.out);
    ok('an unstamped one claims no app', /robin-vaccines \(7\)\.ics(,|\n|$)/.test(a.out), a.out);
  }

  const noHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-no-downloads-'));
  ok('a machine with no ~/Downloads has nothing to watch', dl.userDownloads(noHome) === null, dl.userDownloads(noHome));
  const e = await runGate('ci', plant('anything.ics'), ROOT, dl.userDownloads(noHome));
  ok('and there the guard skips instead of failing', e.code === 0, e.out);

  /* ...but not on CI. There a missing ~/Downloads is a workflow that forgot its mkdir step, and the guard would be
     off without a word (28 Nov 2026 skeptic: the gates and emulator jobs had none). So with CI set the runner
     refuses before its first gate. The real runner, a gate list of nothing, HOME pointed at a temp folder. */
  const { spawnSync } = require('child_process');
  const withDl = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-with-downloads-'));
  fs.mkdirSync(path.join(withDl, 'Downloads'));
  const runner = (home, ci) => {
    const env = { ...process.env, HOME: home };
    for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
    delete env.CI; delete env.GITHUB_ACTIONS;
    if (ci !== undefined) env.CI = ci;
    const r = spawnSync(process.execPath, [__filename, '--no-browser', '--only=__no_such_gate__'], { cwd: ROOT, env, encoding: 'utf8', timeout: 120000 });
    return { code: r.status, out: String(r.stdout || '') + String(r.stderr || '') };
  };
  const f1 = runner(noHome, 'true');
  ok('on CI (CI=true) with no ~/Downloads the runner refuses before any gate: exit 2', f1.code === 2 && /REFUSED: on CI with no .*Downloads/.test(f1.out) && !/serving THIS tree/.test(f1.out), f1.code + ' ' + f1.out.slice(0, 300));
  const f2 = runner(withDl, 'true');
  ok('companion: on CI with a ~/Downloads it runs and watches it', f2.code === 0 && /watching .*cubby-with-downloads-[^/]*\/Downloads/.test(f2.out), f2.code + ' ' + f2.out.slice(-300));
  const f3 = runner(noHome, undefined);
  ok('companion: off CI with no ~/Downloads it runs, and says the guard has nothing to watch', f3.code === 0 && /no ~\/Downloads on this machine/.test(f3.out), f3.code + ' ' + f3.out.slice(-300));
  const f4 = runner(noHome, 'false');
  ok('companion: CI=false is not CI', f4.code === 0, f4.code + ' ' + f4.out.slice(-200));
  fs.rmSync(withDl, { recursive: true, force: true });

  /* runGate() is only worth something if the suite cannot run a gate around it. */
  const src = fs.readFileSync(__filename, 'utf8');
  ok('every gate the suite runs goes through runGate()', (src.match(/await run\(/g) || []).length === 1, (src.match(/await run\(/g) || []).length);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('DOWNLOADS-GUARD: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  return fail ? 1 : 0;
}

/* node tools/gates.js --self-test-tree-server. Every way a run could grade a server that is not THIS tree's is
   staged against a real runner, each in a temp tree of its own (the runner, its serve.js, three small app files
   and a gate that waits until it is let go), never the real app; each run must refuse or fail, saying why.
   GATES_SELF_TEST_SOURCE=<a gates.js> aims those runs at another runner: on 72d7c68f's they go red. */
async function selfTestTreeServer() {
  const http = require('http');
  const { spawnSync } = require('child_process');
  let pass = 0, fail = 0;
  const ok = (n, c, x) => {
    if (c) { pass++; console.log('  ok   ' + n); return; }
    fail++;
    console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + (typeof x === 'string' ? x : JSON.stringify(x)).slice(-1200).replace(/\n/g, '\n         ') : ''));
  };
  const SRC = path.resolve(process.env.GATES_SELF_TEST_SOURCE || __filename);
  const RUNNER = fs.readFileSync(SRC, 'utf8');
  const SERVE = fs.readFileSync(path.join(__dirname, 'serve.js'), 'utf8');
  console.log('\ntree server: a run grades THIS tree, or refuses before its first gate'
    + (SRC !== __filename ? '\n  the runner under test: ' + SRC : ''));
  const APP = { 'app/index.html': '<!doctype html><title>the tree under test</title>\n', 'app/store-firebase.js': '// the store\n', 'app/sw.js': 'const CACHE = 1;\n' };
  const OLDER = Object.assign({}, APP, { 'app/index.html': APP['app/index.html'] + '<!-- an older checkout -->\n' });
  const made = [], plants = [], pids = [];
  const HOLD_GATE = 'self-test-hold';
  /* The gate after it STARTED: its result line, which the runner begins with the name as the gate starts (nameCell;
     20 characters, so the verdict meets it). Never its name anywhere: the header names the gates with no time
     (untimedNote), these two among them, and a bare-name match read that as the gate having run. */
  const AFTER_STARTED = /^ {2}self-test-hold-after(?:\s|ok|FAIL)/m;
  const HOLD = 'const fs = require("fs"), p = require("path"), t0 = Date.now();\n'
    + 'fs.writeFileSync(p.join(__dirname, "hold.pid"), String(process.pid));\n'
    + '(function w() { if (fs.existsSync(p.join(__dirname, "release")) || Date.now() - t0 > 60000) process.exit(0); setTimeout(w, 50); })();\n';
  /* A checkout of its own. edit(src) changes the runner (a mutant), serve replaces its serve.js, noApp leaves
     app/ out. Its TREE gains the hold gate, which writes its pid and exits 0 once `release` exists, and a gate
     after it that passes at once. */
  function tempTree(o) {
    o = o || {};
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-gates-tree-'));
    made.push(t);
    fs.mkdirSync(path.join(t, 'tools'));
    let src = o.edit ? o.edit(RUNNER) : RUNNER;
    const at = src.indexOf('TREE.push(\n');
    if (at >= 0) {
      src = src.slice(0, at + 11) + '  { name: ' + JSON.stringify(HOLD_GATE) + ', cmd: ' + JSON.stringify([process.execPath, path.join(t, 'hold.js')]) + ' },\n'
        + '  { name: ' + JSON.stringify(HOLD_GATE + '-after') + ', cmd: ' + JSON.stringify([process.execPath, '-e', '0']) + ' },\n' + src.slice(at + 11);
    }
    fs.writeFileSync(path.join(t, 'tools', 'gates.js'), src);
    fs.copyFileSync(path.join(__dirname, 'gate_downloads.js'), path.join(t, 'tools', 'gate_downloads.js'));
    fs.writeFileSync(path.join(t, 'tools', 'serve.js'), o.serve || SERVE);
    fs.writeFileSync(path.join(t, 'hold.js'), HOLD);
    if (!o.noApp) { fs.mkdirSync(path.join(t, 'app')); for (const rel of Object.keys(APP)) fs.writeFileSync(path.join(t, rel), APP[rel]); }
    return t;
  }
  /* A server already listening, as another session's serve.js would be: it serves `files` and counts asks. */
  function plant(port, host, files, v6only) {
    return new Promise((res) => {
      const s = http.createServer((q, r) => {
        s.hits++;
        const body = files[decodeURIComponent(String(q.url).split('?')[0]).replace(/^\/+/, '')];
        r.writeHead(body === undefined ? 404 : 200);
        r.end(body === undefined ? '404' : body);
      });
      s.hits = 0;
      s.once('error', (e) => res({ err: e.code }));
      s.listen(Object.assign({ port }, host === undefined ? {} : { host }, v6only ? { ipv6Only: true } : {}), () => { plants.push(s); res({ s }); });
    });
  }
  const unplant = (s) => new Promise((r) => { if (!s) return r(); s.close(() => r()); if (s.closeAllConnections) s.closeAllConnections(); });
  /* freeRun is the runner's own (above): from the bottom of EMU_PORT_RANGE, which the runner that started this
     took the top of, or from OWN_BAND. */
  /* A runner in tree t, its own band given explicitly. */
  function child(t, args, band) {
    const env = Object.assign(childEnv(), { EMU_PORT_RANGE: band });
    const proc = spawn(process.execPath, [path.join(t, 'tools', 'gates.js')].concat(args), { cwd: t, env });
    const c = { proc, out: '' };
    proc.stdout.on('data', (d) => { c.out += d; });
    proc.stderr.on('data', (d) => { c.out += d; });
    const timer = setTimeout(() => { c.out += '\n[self-test: still running after 120 s, killed]'; try { proc.kill('SIGKILL'); } catch (e) { /* gone */ } }, 120000);
    c.done = new Promise((res) => proc.on('close', (code, signal) => { clearTimeout(timer); res({ code, signal, out: c.out }); }));
    return c;
  }
  const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(50); } return !!(await fn()); };
  const alive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  const listening = (port) => new Promise((res) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); res(true); }); s.once('error', () => res(false)); });
  const childrenOf = (pid) => { const r = require('child_process').spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }); return String(r.stdout || '').split('\n').map(Number).filter(Boolean); };
  const holdPid = (t) => { try { return Number(fs.readFileSync(path.join(t, 'hold.pid'), 'utf8')); } catch (e) { return 0; } };
  const refusedFirst = (r) => r.code === 2 && !/serving THIS tree/.test(r.out) && !/GATES: PASS/.test(r.out);
  /* The picker 72d7c68f had (127.0.0.1 alone), so the checks after it can be staged on their own. It replaces the
     runner's own PORT_HOSTS declaration, whatever that line holds (a line that starts with it, which no string in
     this self-test does); a runner without one (72d7c68f's) is left as it is. */
  const oldPicker = (src) => src.replace(/^const PORT_HOSTS = \[[^\]\n]*\];$/m, "const PORT_HOSTS = ['127.0.0.1'];");
  const NONE = '--only=no-gate-has-this-name';

  try {
    /* The comparison itself, on servers planted here. */
    {
      const t = tempTree(), bare = tempTree({ noApp: true });
      const p = await freeRun(1);
      let pl = await plant(p, '127.0.0.1', APP);
      ok('the tree check passes a server that serves this tree byte for byte', (await treeMismatch(t, 'http://127.0.0.1:' + p)).length === 0, await treeMismatch(t, 'http://127.0.0.1:' + p));
      const asBare = await treeMismatch(bare, 'http://127.0.0.1:' + p);
      ok('and names each file a tree without app/ (the throwaway repo of prepush-worktree) does not hold, when served', asBare.length === 3 && asBare.every((x) => /is not in this tree, yet it was served \(200/.test(x)), asBare);
      await unplant(pl.s);
      pl = await plant(p, '127.0.0.1', OLDER);
      const older = await treeMismatch(t, 'http://127.0.0.1:' + p);
      ok('it names the file and the byte where another checkout differs', older.length === 1 && older[0].startsWith('app/index.html differs') && older[0].endsWith('at byte ' + APP['app/index.html'].length), older);
      await unplant(pl.s);
      pl = await plant(p, '127.0.0.1', {});
      ok('companion: for a tree without app/, 404s are the right answer', (await treeMismatch(bare, 'http://127.0.0.1:' + p)).length === 0, await treeMismatch(bare, 'http://127.0.0.1:' + p));
      await unplant(pl.s);
    }

    /* 1. The port check: a server on any address at the one port the run may use, and the run refuses. Each
          entry of PORT_HOSTS is the only one that sees one of these (measured on macOS, 16 Nov 2026). */
    for (const [label, host, v6only] of [['the wildcard address (what serve.js binds)', undefined], ['the IPv6 wildcard alone', '::', true],
      ['0.0.0.0', '0.0.0.0'], ['127.0.0.1', '127.0.0.1'], ['::1', '::1']]) {
      const p = await freeRun(1);
      const pl = await plant(p, host, OLDER, v6only);
      if (pl.err) {
        ok('(' + label + ' cannot be listened on here: ' + pl.err + ', so there is nothing to stage)', /:/.test(host || '') && (pl.err === 'EADDRNOTAVAIL' || pl.err === 'EAFNOSUPPORT'), pl.err);
        continue;
      }
      const r = await child(tempTree(), [NONE], p + '-' + p).done;
      ok('1. another checkout listening on ' + label + ' at :' + p + ', the only port the run may use: refused before any gate, "no free port"',
        refusedFirst(r) && /no free port/.test(r.out) && pl.s.hits === 0, r.out + '\n(the planted server was asked ' + pl.s.hits + ' times)');
      await unplant(pl.s);
    }

    /* 2. Beside it: the run takes the other port of its band, serves itself there, and never asks the plant. */
    {
      const p = await freeRun(2);
      const pl = await plant(p + 1, undefined, OLDER);
      const r = await child(tempTree(), [NONE], p + '-' + (p + 1)).done;
      ok('2. with the top of a two-port band held on the wildcard address, the run serves THIS tree from :' + p + ' and never asks :' + (p + 1),
        r.code === 0 && new RegExp('serving THIS tree \\(.*\\) at http://127\\.0\\.0\\.1:' + p + '\\b').test(r.out) && /GATES: PASS/.test(r.out) && pl.s.hits === 0,
        r.out + '\n(the planted server was asked ' + pl.s.hits + ' times)');
      await unplant(pl.s);
    }

    /* 3. Its own serve.js must be the one listening. With the picker 72d7c68f had and a server on the wildcard
          address that even serves this tree's own bytes, only that check can see it. On Linux a 127.0.0.1 bind
          beside a wildcard listener fails, so there the old picker already sees it and the run refuses at the pick. */
    for (const [name, files] of [['serving this tree\'s own bytes', APP], ['serving an older checkout (the incident of 16 Nov 2026)', OLDER]]) {
      const p = await freeRun(1);
      const pl = await plant(p, undefined, files);
      const bsd = await portFreeOn(p, '127.0.0.1');
      const r = await child(tempTree({ edit: oldPicker }), [NONE], p + '-' + p).done;
      ok('3. picker as on 72d7c68f, a server on the wildcard address ' + name + ': refused before any gate, '
        + (bsd ? 'because its own serve.js exited on EADDRINUSE' : '(this OS refuses that 127.0.0.1 bind, so the pick itself refuses)'),
        refusedFirst(r) && (bsd ? /exited before it was listening/.test(r.out) && /EADDRINUSE/.test(r.out) : /no free port/.test(r.out)), r.out);
      await unplant(pl.s);
    }

    /* 4. The bytes: a serve.js that is listening and alive but answers for another checkout. */
    {
      const at = SERVE.indexOf('res.end(data);');
      ok('4. (serve.js still ends a file with res.end(data), the line this stage changes)', at >= 0 && SERVE.indexOf('res.end(data);', at + 1) < 0);
      const other = SERVE.replace('res.end(data);', 'res.end(/index\\.html$/.test(fp) ? Buffer.concat([data, Buffer.from(' + JSON.stringify('<!-- an older checkout -->\n') + ')]) : data);');
      const p = await freeRun(1);
      const r = await child(tempTree({ serve: other }), [NONE], p + '-' + p).done;
      ok('4. a serve.js that listens and stays up but serves another checkout\'s app/index.html: refused before any gate, naming the file',
        refusedFirst(r) && /is not THIS tree/.test(r.out) && /app\/index\.html differs/.test(r.out), r.out);
      const q = await freeRun(1);
      const c = await child(tempTree(), [NONE], q + '-' + q).done;
      ok('4. companion: the same run on an unaltered tree serves it, says the three files were checked byte for byte, and passes',
        c.code === 0 && /serving THIS tree/.test(c.out) && /byte for byte/.test(c.out) && /GATES: PASS/.test(c.out), c.out);
    }

    /* 5. The server must last the run: it is killed while a gate runs, and the run fails naming it. */
    {
      const t = tempTree();
      const p = await freeRun(1);
      const c = child(t, ['--only=' + HOLD_GATE], p + '-' + p);   // the hold gate, then the one after it
      const held = await until(() => holdPid(t) > 0, 20000);
      const serve = childrenOf(c.proc.pid).filter((x) => x !== holdPid(t));
      pids.push(holdPid(t), ...serve);
      serve.forEach((x) => { try { process.kill(x, 'SIGKILL'); } catch (e) { /* gone */ } });
      const dead = await until(() => !serve.some(alive), 5000);
      fs.writeFileSync(path.join(t, 'release'), '');
      const r = await c.done;
      ok('5. its serve.js killed while a gate runs: that gate ends, the next one is not started, and the run FAILS (served-tree)',
        held && serve.length === 1 && dead && /self-test-hold\s+ok/.test(r.out) && !AFTER_STARTED.test(r.out)
          && /served-tree\s+FAIL/.test(r.out) && /exited during the run/.test(r.out) && r.code === 1,
        'serve.js ' + JSON.stringify(serve) + ' dead ' + dead + '\n' + r.out);
    }

    /* 5b. A stranger takes 127.0.0.1 at the run's port while a gate runs, and its own serve.js stays up. macOS lets
           that bind sit beside the run's wildcard serve.js, and 127.0.0.1 is the address the gates ask, so it
           answers whatever is asked after it; the check after the last gate must see its bytes and fail the run.
           On Linux that bind fails beside a wildcard listener (EADDRINUSE), so there is nothing to stage there. */
    {
      const t = tempTree();
      const p = await freeRun(1);
      const c = child(t, ['--only=' + HOLD_GATE], p + '-' + p);
      const held = await until(() => holdPid(t) > 0, 20000);
      const serve = childrenOf(c.proc.pid).filter((x) => x !== holdPid(t));
      pids.push(holdPid(t), ...serve);
      const pl = await plant(p, '127.0.0.1', OLDER);
      fs.writeFileSync(path.join(t, 'release'), '');
      const r = await c.done;
      if (pl.err) {
        ok('5b. (a server on 127.0.0.1:' + p + ' cannot listen beside the run\'s serve.js on this OS: ' + pl.err + ', so there is nothing to stage)',
          process.platform !== 'darwin' && pl.err === 'EADDRINUSE', pl.err + '\n' + r.out);
      } else {
        ok('5b. a server that takes 127.0.0.1:' + p + ' beside the run\'s serve.js while a gate runs, serving an older checkout: the check after the last gate FAILS the run (served-tree), naming app/index.html',
          held && serve.length === 1 && /self-test-hold\s+ok/.test(r.out) && /served-tree\s+FAIL/.test(r.out) && /app\/index\.html differs/.test(r.out) && r.code === 1 && pl.s.hits > 0,
          r.out + '\n(the planted server was asked ' + pl.s.hits + ' times)');
        ok('5b. companion: here the gate after it did start, and the matcher stage 5 wants absent finds its line', AFTER_STARTED.test(r.out), r.out);
        await unplant(pl.s);
      }
    }

    /* 6. A SIGTERM to the runner alone (what a session stopping a background run sends) takes its server and
          the gate running with it, instead of leaving them behind with PPID 1. */
    {
      const t = tempTree();
      const p = await freeRun(1);
      const c = child(t, ['--only=' + HOLD_GATE], p + '-' + p);
      const held = await until(() => holdPid(t) > 0, 20000);
      const kids = childrenOf(c.proc.pid);
      pids.push(...kids);
      const wasListening = await listening(p);
      c.proc.kill('SIGTERM');
      const r = await c.done;
      const allGone = await until(() => !kids.some(alive), 5000);
      const portFree = await until(async () => !(await listening(p)), 3000);
      ok('6. companion: before the SIGTERM the run was serving on :' + p + ' with its server and the gate as its children', held && wasListening && kids.length === 2, { held, wasListening, kids });
      ok('6. a SIGTERM to the runner alone: it exits 143, its serve.js and the running gate are gone, nothing listens on :' + p,
        r.code === 143 && allGone && portFree, { code: r.code, signal: r.signal, stillAlive: kids.filter(alive), listening: !portFree });
    }

    /* 6b. nightly.sh's watchdog (perl's alarm, then exec) ends a step that runs out of time with SIGALRM, and
           6c. a SIGKILL cannot be caught at all. Each to the runner alone: its serve.js must not outlive it. A
           SIGALRM also ends the running gate (the runner SIGKILLs it as it exits) and the runner exits 142, what
           nightly_report.js reads as the watchdog; after a SIGKILL nothing can tell the gate, so this test lets it
           go itself. */
    for (const [label, sig] of [['6b. a SIGALRM (nightly.sh\'s watchdog)', 'SIGALRM'], ['6c. a SIGKILL', 'SIGKILL']]) {
      const t = tempTree();
      const p = await freeRun(1);
      const c = child(t, ['--only=' + HOLD_GATE], p + '-' + p);
      const held = await until(() => holdPid(t) > 0, 20000);
      const gate = holdPid(t);
      const serve = childrenOf(c.proc.pid).filter((x) => x !== gate);
      pids.push(gate, ...serve);
      const wasListening = await listening(p);
      c.proc.kill(sig);
      const r = await c.done;
      const serveGone = await until(() => !serve.some(alive), 5000);
      const portFree = await until(async () => !(await listening(p)), 3000);
      const gateGone = await until(() => !alive(gate), 3000);
      fs.writeFileSync(path.join(t, 'release'), '');
      ok(label.slice(0, 3) + ' companion: before the signal the run was serving on :' + p + ' from its own serve.js, a gate running', held && wasListening && serve.length === 1, { held, wasListening, serve, gate });
      if (sig === 'SIGALRM') {
        ok(label + ' to the runner alone: it exits 142, its serve.js and the running gate are gone, nothing listens on :' + p,
          r.code === 142 && serveGone && gateGone && portFree, { code: r.code, signal: r.signal, serveAlive: serve.filter(alive), gateAlive: alive(gate), listening: !portFree });
      } else {
        ok(label + ' to the runner alone: its serve.js exits too, and nothing listens on :' + p,
          r.signal === 'SIGKILL' && serveGone && portFree, { code: r.code, signal: r.signal, serveAlive: serve.filter(alive), listening: !portFree });
      }
    }

    /* 7. The same picker and check, for tools/nightly.sh. */
    if (!RUNNER.includes('--free-ports=') || !RUNNER.includes('--served-is-this-tree=')) ok('7. the runner under test has --free-ports and --served-is-this-tree (not run: an unknown flag would start the whole tree tier)', false);
    else {
      const p = await freeRun(3);
      const pl = await plant(p + 1, undefined, OLDER);
      const r = await child(tempTree(), ['--free-ports=2'], p + '-' + (p + 2)).done;
      ok('7. --free-ports=2 over a band whose middle port is held on the wildcard address prints the other two', r.code === 0 && r.out.trim() === p + ' ' + (p + 2), r.out);
      await unplant(pl.s);
      const t = tempTree();
      const q = await freeRun(1);
      let pq = await plant(q, '127.0.0.1', APP);
      const same = await child(t, ['--served-is-this-tree=http://127.0.0.1:' + q], q + '-' + q).done;
      await unplant(pq.s);
      pq = await plant(q, '127.0.0.1', OLDER);
      const diff = await child(t, ['--served-is-this-tree=http://127.0.0.1:' + q], q + '-' + q).done;
      await unplant(pq.s);
      ok('7. --served-is-this-tree says yes for this tree\'s bytes and no, naming the file, for another checkout\'s',
        same.code === 0 && diff.code === 1 && /app\/index\.html differs/.test(diff.out), same.out + '\n' + diff.out);
      /* 7a. Without a band the ports come from outside every ephemeral range (Linux from 32768, macOS from 49152):
             a port the OS hands out for listen(0) is the one the next process is given too (27 Nov 2026). */
      const nb = await child(tempTree(), ['--free-ports=3'], '').done;
      const got = /^(\d+) (\d+) (\d+)$/.exec(nb.out.trim());
      ok('7a. --free-ports=3 with no EMU_PORT_RANGE prints three distinct ports, each in 1024-32767 (below every ephemeral range)',
        nb.code === 0 && !!got && new Set(got.slice(1)).size === 3 && got.slice(1).map(Number).every((x) => x >= 1024 && x <= 32767), nb.out);
    }

    /* 7b. A run picked here must not be where the OS's next listen(0) lands. macOS hands those out in order, so
           the old picker (listen(0) gave p, the run was p..p+n-1) put p+1 in the next process's hands. Twenty
           sockets held open at once, as the next twenty asks on this machine would be. */
    {
      const saved = process.env.EMU_PORT_RANGE;
      delete process.env.EMU_PORT_RANGE;
      let p;
      try { p = await freeRun(3); } finally { if (saved !== undefined) process.env.EMU_PORT_RANGE = saved; }
      /* The old picker, inline: listen(0) gave q, the run was q..q+2. Then the next twenty listen(0) ports. */
      const stage = async () => {
        const q = await new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const x = s.address().port; s.close(() => res(x)); }); });
        const socks = [];
        for (let i = 0; i < 20; i++) socks.push(await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => res(s)); }));
        const gave = socks.map((s) => s.address().port);
        await Promise.all(socks.map((s) => new Promise((r) => s.close(() => r()))));
        return { q, gave };
      };
      const inside = (ports, start, n) => ports.filter((x) => x >= start && x <= start + n - 1);
      /* Companion, where the OS hands ports out in order (macOS): the same matcher finds the next listen(0) ports
         inside the OLD picker's run, so the line below can go red. Another process on a busy Mac can take q+1 and
         q+2 between the probe and the twenty, so the stage is tried up to 3 times and red only if all 3 miss.
         Linux hands them out at random, so no companion can be staged there; the line below still holds because
         OWN_BAND is under its range. */
      const tries = [];
      do tries.push(await stage());
      while (process.platform === 'darwin' && tries.length < 3 && inside(tries[tries.length - 1].gave, tries[tries.length - 1].q, 3).length === 0);
      const last = tries[tries.length - 1];
      if (process.platform === 'darwin') {
        ok('7b. companion: the old picker\'s run (:' + last.q + '-' + (last.q + 2) + ') holds some of the next 20 ports the OS hands out (try ' + tries.length + ' of 3)',
          inside(last.gave, last.q, 3).length >= 1, tries.map((t) => ({ oldRun: [t.q, t.q + 2], osGave: t.gave })));
      }
      /* Every port the OS gave in every try, so a retry can only make this line harder to pass. */
      const os0 = [].concat(...tries.map((t) => t.gave));
      ok('7b. a 3-port run with no EMU_PORT_RANGE (:' + p + '-' + (p + 2) + ') holds none of the next 20 ports the OS hands out for listen(0)',
        inside(os0, p, 3).length === 0, { run: [p, p + 2], osGave: os0 });
    }
  } catch (e) {
    ok('the self-test ran to its end', false, e && e.stack || e);
  } finally {
    for (const s of plants) await unplant(s);
    const left = [...new Set(pids)].filter(alive);
    left.forEach((x) => { try { process.kill(x, 'SIGKILL'); } catch (e) { /* gone */ } });
    if (left.length) console.log('  (killed what a red run left behind: pids ' + left.join(', ') + ')');
    for (const t of made) { try { fs.rmSync(t, { recursive: true, force: true }); } catch (e) { /* best effort */ } }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('TREE-SERVER SELF-TEST: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  return fail ? 1 : 0;
}

/* node tools/gates.js --self-test-gate-limit. A gate that never ends, against a real runner in a temp tree (the
   gates injected as --self-test-tree-server injects its own): it prints a line, starts a child, sleeps forever,
   and ignores SIGTERM (so only the SIGKILL after the grace ends it), under a 3 s limit, with a gate after it. Its
   child ignores SIGTERM too and starts a grandchild with detached:true (a group of its own, as puppeteer starts
   Chrome) that ignores it as well; and a process of the gate's group whose parent exited at once is under nothing.
   The run must end in bounded time with GATES: FAIL, its FAIL line naming the gate, the limit and that last line,
   --record-times holding it as failed with its time, all four processes gone and the gate after it run. Then: a
   gate that catches the SIGTERM, says PASS and exits 0 still FAILS; a gate that exits 0 leaving a detached child
   holding its output FAILS inside limit + grace + drain, saying it had exited; gateLimit()'s numbers, read from the
   runner's module (a pure check); a gate inside its limit passes (companion); and each of the four signals the
   runner ends on (SIGINT, SIGTERM, SIGHUP, SIGALRM), sent to the runner alone while a gate runs: the gate and its
   child must be gone, the runner exiting 128 + the signal (142 for nightly.sh's SIGALRM). And the header line names
   the gate with no recorded time (the temp tree has no gate-times.json) and its 600 s, and no gate with a limitS;
   and since a tree with no gate-times.json cannot tell a header that reads the times from one that ignores them,
   untimedNote() is also called with times of its own (a pure check): of a gate timed 5 s, one timed 0 s, one with a
   limitS and one with neither, it names only the last. And an --emulator run's header names an emulator suite with
   no time beside the tree gate (the temp tree's `self` suite runs with no firebase). And the port picker these runs
   share (freeRun), in a band: the pick after an 8-port run whose top port alone is bound skips the whole run.
   GATES_SELF_TEST_SOURCE=<a gates.js> runs these against that runner alone. Without it they run against this
   runner, then against twenty-one mutants of it, each of which must turn its own check red (the three stall
   mutants on macOS only, where that stall happens; elsewhere each prints a skip). */
async function selfTestGateLimit() {
  let pass = 0, fail = 0;
  const ok = (n, c, x) => {
    if (c) { pass++; console.log('  ok   ' + n); return; }
    fail++;
    console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + (typeof x === 'string' ? x : JSON.stringify(x)).slice(-1500).replace(/\n/g, '\n         ') : ''));
  };
  const SRC = path.resolve(process.env.GATES_SELF_TEST_SOURCE || __filename);
  const RUNNER = fs.readFileSync(SRC, 'utf8');
  const LIMIT = 3, BOUND_S = 25;
  /* The held gate's run: its limit, the grace and the drain (this runner's), and 5 s for the runner's own start
     and end (its tree server, the check after the last gate). */
  const HELD_S = LIMIT + (LIMIT_GRACE_MS + LIMIT_DRAIN_MS) / 1000 + 5;
  const LAST = 'still waiting on server.close() for 127.0.0.1:1 (the line a stuck gate leaves)';
  const TERM0_SAID = 'it caught the SIGTERM and says: PASS';
  const made = [];
  const alive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(50); } return !!(await fn()); };
  const pidsIn = (t, f) => { try { return fs.readFileSync(path.join(t, f), 'utf8').trim().split(' ').map(Number); } catch (e) { return []; } };
  const PID_FILES = ['stuck.pids', 'grand.pid', 'sig.pids', 'held.pid', 'term0.pid', 'soon.pid'];
  /* Whatever a red run (or this self-test stopped by its own limit) left behind: every process it wrote down. */
  const cleanup = () => {
    const left = [].concat(...made.map((t) => [].concat(...PID_FILES.map((f) => pidsIn(t, f))))).filter(alive);
    left.forEach((x) => { try { process.kill(x, 'SIGKILL'); } catch (e) { /* gone */ } });
    for (const t of made) { try { fs.rmSync(t, { recursive: true, force: true }); } catch (e) { /* best effort */ } }
    return left;
  };
  const onTerm = () => { cleanup(); process.exit(143); };
  process.on('SIGTERM', onTerm);
  console.log('\ngate limit: a gate that never ends is killed (its process group and every process under it), named with its last line, and the run goes on'
    + (SRC !== __filename ? '\n  the runner under test: ' + SRC : ''));

  /* A checkout of its own: the runner (src), its serve.js and downloads helper, the gate scripts, and six gates
     injected at the top of a TREE.push. No app/: the tree check then wants 404s, which serve.js gives. */
  const HANG = 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1e9);\n';
  const KID = 'const { spawn } = require("child_process"), fs = require("fs"), p = require("path");\n'
    + 'process.on("SIGTERM", () => {});\n'
    + 'const g = spawn(process.execPath, [p.join(__dirname, "hang.js")], { detached: true, stdio: "ignore" });\n'
    + 'fs.writeFileSync(p.join(__dirname, "grand.pid"), String(g.pid));\n'
    + 'setInterval(() => {}, 1e9);\n';
  const STUCK = 'const { spawn, spawnSync } = require("child_process"), fs = require("fs"), p = require("path");\n'
    + 'process.on("SIGTERM", () => {});\n'
    + 'const kid = spawn(process.execPath, [p.join(__dirname, "kid.js")], { stdio: ["ignore", "inherit", "inherit"] });\n'
    + '/* a process of this group that is under nothing: its parent exits at once */\n'
    + 'const mid = spawnSync(process.execPath, ["-e", "const k = require(\\"child_process\\").spawn(process.execPath, [" + JSON.stringify(p.join(__dirname, "hang.js")) + "], { stdio: \\"ignore\\" }); k.unref(); console.log(k.pid)"], { encoding: "utf8" });\n'
    + 'fs.writeFileSync(p.join(__dirname, "stuck.pids"), process.pid + " " + kid.pid + " " + Number(mid.stdout));\n'
    + 'console.log("an earlier line");\n'
    + 'console.log(' + JSON.stringify(LAST) + ');\n'
    + 'console.log("   ");\n'
    + 'setInterval(() => {}, 1e9);\n';
  const SIG = 'const { spawn } = require("child_process"), fs = require("fs"), p = require("path");\n'
    + 'const kid = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e9)"], { stdio: "ignore" });\n'
    + 'fs.writeFileSync(p.join(__dirname, "sig.pids"), process.pid + " " + kid.pid);\n'
    + 'setInterval(() => {}, 1e9);\n';
  /* A gate that ends by itself, 1.5 s after it starts, having closed its output at once: its pipes are read shut
     before term-stall stops the runner, so on resume its exit and the runner's SIGTERM are all that wait, in that
     order. (With output still open the order turns on which descriptor the kernel lists first.) */
  const SOON = 'const fs = require("fs");\n'
    + 'fs.writeFileSync(require("path").join(__dirname, "soon.pid"), String(process.pid));\n'
    + 'fs.closeSync(1); fs.closeSync(2);\n'
    + 'setTimeout(() => process.exit(0), 1500);\n';
  const TERM0 = 'process.on("SIGTERM", () => process.stdout.write(' + JSON.stringify(TERM0_SAID + '\n') + ', () => process.exit(0)));\n'
    + 'require("fs").writeFileSync(require("path").join(__dirname, "term0.pid"), String(process.pid));\n'
    + 'console.log("waiting, as a gate that never ends does");\n'
    + 'setInterval(() => {}, 1e9);\n';
  /* A night's sleep, staged: the runner's wall clock (Date.now) jumps 1000 s once zz-limit-asleep has started, and
     its timer clock does not, as on a Mac that sleeps through a gate. Loaded into the runner alone (NODE_OPTIONS). */
  const JUMP = 'if (/gates\\.js$/.test(process.argv[1] || "")) {\n'
    + '  const fs = require("fs"), flag = require("path").join(process.cwd(), "jump.now"), real = Date.now;\n'
    + '  let off = 0;\n'
    + '  Date.now = () => real() + off;\n'
    + '  setInterval(() => { if (!off && fs.existsSync(flag)) off = 1000e3; }, 20).unref();\n'
    + '}\n';
  const HELD = 'const { spawn } = require("child_process"), fs = require("fs"), p = require("path");\n'
    + 'const k = spawn(process.execPath, [p.join(__dirname, "hang.js")], { detached: true, stdio: "inherit" });\n'
    + 'fs.writeFileSync(p.join(__dirname, "held.pid"), String(k.pid));\n'
    + 'k.unref();\n'
    + 'console.log("it left a child outside its group holding its output, and exits 0");\n';
  /* The band stage's process: the runner's freeRun as the runs use it (an 8-port run handed out, its top port bound
     as its tree server binds it, then the next pick), and the same pick with nothing handed out. */
  const BAND_JS = (gates) => 'const m = require(' + JSON.stringify(gates) + '), net = require("net");\n'
    + '(async () => {\n'
    + '  if (typeof m.freeRun !== "function") return console.log(JSON.stringify({ err: "the runner exports no freeRun" }));\n'
    + '  const h = [], run = await m.freeRun(8, h);\n'
    + '  const s = net.createServer();\n'
    + '  await new Promise((r, j) => { s.once("error", j); s.listen(run + 7, r); });\n'
    + '  const next = await m.freeRun(1, h), bare = await m.freeRun(1);\n'
    + '  s.close();\n'
    + '  console.log(JSON.stringify({ run, next, bare, handed: h }));\n'
    + '})().catch((e) => console.log(JSON.stringify({ err: String(e && e.stack || e) })));\n';
  function tempTree(src) {
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-gate-limit-'));
    made.push(t);
    fs.mkdirSync(path.join(t, 'tools'));
    const at = src.indexOf('TREE.push(\n');
    if (at < 0) throw new Error('the runner under test has no "TREE.push(" line to add the staged gates to');
    const gates = [
      { name: 'zz-limit-stuck', cmd: [process.execPath, path.join(t, 'stuck.js')], limitS: LIMIT },
      { name: 'zz-limit-after', cmd: [process.execPath, '-e', 'require("fs").writeFileSync(' + JSON.stringify(path.join(t, 'after.ran')) + ', "1"); console.log("the gate after it: PASS")'] },
      { name: 'zz-limit-quick', cmd: [process.execPath, '-e', 'setTimeout(() => console.log("inside its limit: PASS"), 1000)'], limitS: LIMIT },
      { name: 'zz-limit-sig', cmd: [process.execPath, path.join(t, 'sig.js')], limitS: 60 },
      { name: 'zz-stop-soon', cmd: [process.execPath, path.join(t, 'soon.js')], limitS: LIMIT },
      { name: 'zz-stop-next', cmd: [process.execPath, '-e', 'require("fs").writeFileSync(' + JSON.stringify(path.join(t, 'next.ran')) + ', "1"); console.log("the gate after it: PASS")'], limitS: LIMIT },
      { name: 'zz-limit-term0', cmd: [process.execPath, path.join(t, 'term0.js')], limitS: LIMIT },
      { name: 'zz-limit-held', cmd: [process.execPath, path.join(t, 'held.js')], limitS: LIMIT },
      { name: 'zz-limit-asleep', cmd: [process.execPath, '-e', 'require("fs").writeFileSync(' + JSON.stringify(path.join(t, 'jump.now')) + ', "1"); setTimeout(() => console.log("asleep and back: PASS"), 1000)'], limitS: LIMIT },
    ];
    let out = src.slice(0, at + 11) + gates.map((g) => '  ' + JSON.stringify(g) + ',\n').join('') + src.slice(at + 11);
    /* And an emulator suite with no recorded time: a `self` one, so it runs with no firebase (only an `emu` suite
       starts the emulator), on the ports the runner hands it. */
    const ea = out.indexOf('const EMU_GATES = [\n');
    if (ea < 0) throw new Error('the runner under test has no "const EMU_GATES = [" line to add the staged suite to');
    const emu = { name: 'zz-limit-emu', self: [process.execPath, '-e', 'console.log("an emulator suite with no recorded time: PASS")'] };
    /* Mutation passes (mutOnly, --self-test), as the stopped run of 20 Dec was an --emulator --mutants one. */
    const emuSig = { name: 'zz-stopemu-sig-mut', self: [process.execPath, path.join(t, 'sig.js'), '--self-test'], mut: ['app/'], mutOnly: true, limitS: 60 };
    const emuSoon = { name: 'zz-stopemu-soon-mut', self: [process.execPath, path.join(t, 'soon.js'), '--self-test'], mut: ['app/'], mutOnly: true, limitS: LIMIT };
    const emuAfter = { name: 'zz-stopemu-next', self: [process.execPath, '-e', 'require("fs").writeFileSync(' + JSON.stringify(path.join(t, 'next.ran')) + ', "1"); console.log("the suite after it: PASS")'], limitS: LIMIT };
    out = out.slice(0, ea + 20) + [emu, emuSig, emuSoon, emuAfter].map((g) => '  ' + JSON.stringify(g) + ',\n').join('') + out.slice(ea + 20);
    /* And two production checks: one that fails and one that passes, run only with --live. */
    const la = out.indexOf('const LIVE_GATES = [\n');
    if (la < 0) throw new Error('the runner under test has no "const LIVE_GATES = [" line to add the staged checks to');
    const live = [{ name: 'zz-prod(live)', cmd: [process.execPath, '-e', 'console.log("FAIL production does not match the repo"); process.exit(1)'] },
      { name: 'zz-prodok(live)', cmd: [process.execPath, '-e', 'console.log("production matches: PASS")'] }];
    out = out.slice(0, la + 21) + live.map((g) => '  ' + JSON.stringify(g) + ',\n').join('') + out.slice(la + 21);
    fs.writeFileSync(path.join(t, 'tools', 'gates.js'), out);
    fs.copyFileSync(path.join(__dirname, 'gate_downloads.js'), path.join(t, 'tools', 'gate_downloads.js'));
    fs.copyFileSync(path.join(__dirname, 'serve.js'), path.join(t, 'tools', 'serve.js'));
    const scripts = { 'hang.js': HANG, 'kid.js': KID, 'stuck.js': STUCK, 'sig.js': SIG, 'term0.js': TERM0, 'held.js': HELD, 'jump.js': JUMP, 'soon.js': SOON };
    for (const f of Object.keys(scripts)) fs.writeFileSync(path.join(t, f), scripts[f]);
    return t;
  }
  /* A runner in tree t on a port of its own, resolved once it serves; .done resolves when it ends, or after
     BOUND_S, when it is killed and marked so. The runs go side by side, but they start one at a time (queued),
     and each pick skips the ports of every run handed out and not yet ended (`handed`, freeRun's), not only those
     bound so far: a run binds its emulator ports only when its emulator suite starts. n ports in a row: one for
     the tree server, and seven more for a run with an emulator suite (emuPorts). */
  let queue = Promise.resolve();
  const handed = [];
  const giveBack = (p) => { const i = handed.findIndex(([a]) => a === p); if (i >= 0) handed.splice(i, 1); };
  const start = (t, args, n, env) => { const next = queue.then(() => startNow(t, args, n || 1, env)); queue = next.catch(() => {}); return next; };
  /* n ports in a row for a stage's own use, picked in turn with the runs and held from them until giveBack. */
  const hold = (n) => { const next = queue.then(() => freeRun(n, handed)); queue = next.catch(() => {}); return next; };
  async function startNow(t, args, n, env) {
    const p = await freeRun(n, handed);
    const proc = spawn(process.execPath, [path.join(t, 'tools', 'gates.js')].concat(args),
      { cwd: t, env: Object.assign(childEnv(), { EMU_PORT_RANGE: p + '-' + (p + n - 1) }, env || {}) });
    const c = { t, proc, out: '', t0: Date.now(), cut: false };
    proc.stdout.on('data', (d) => { c.out += d; });
    proc.stderr.on('data', (d) => { c.out += d; });
    const timer = setTimeout(() => { c.cut = true; try { proc.kill('SIGKILL'); } catch (e) { /* gone */ } }, BOUND_S * 1000);
    c.done = new Promise((res) => proc.on('close', (code, signal) => { clearTimeout(timer); giveBack(p); res({ code, signal, out: c.out, s: (Date.now() - c.t0) / 1000, cut: c.cut }); }));
    let ended = false;
    c.done.then(() => { ended = true; });
    await until(() => ended || /serving THIS tree/.test(c.out), 10000);
    return c;
  }
  const lineOf = (out, name) => out.split('\n').find((l) => new RegExp('^\\s+' + name + '\\s').test(l)) || '';
  const recOf = (rec, name) => { try { return (JSON.parse(fs.readFileSync(rec, 'utf8')).results || []).find((x) => x.name === name); } catch (e) { return String(e.message); } };
  const SIGS = [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129], ['SIGALRM', 142]];
  /* The stages against one runner: `want` picks which (all of them for the real runner, one for a mutant).
     Returns { id: [pass, name, detail] }. */
  async function stage(src, want) {
    const checks = {};
    const put = (id, name, c, x) => { checks[id] = [!!c, name, x]; };
    const jobs = [];
    if (want.main) jobs.push((async () => {
      const t = tempTree(src);
      const rec = path.join(t, 'rec.json');
      const r = await (await start(t, ['--only=zz-limit-stuck,zz-limit-after', '--record-times=' + rec])).done;
      const line = lineOf(r.out, 'zz-limit-stuck');
      put('bounded', 'a run whose gate never ends ends by itself inside ' + BOUND_S + ' s, exit 1, GATES: FAIL (took ' + r.s.toFixed(1) + ' s)',
        !r.cut && r.code === 1 && /\nGATES: FAIL\s*$/.test(r.out), r.out);
      put('fail-line', 'its summary line names the gate, FAIL, and its ' + LIMIT + ' s limit', /^\s+zz-limit-stuck\s+FAIL\s.*\bran out of its 3 s limit\b/.test(line), line || r.out);
      put('fail-line-last', 'and shows the gate\'s last non-empty line verbatim', line.includes('its last line: ' + LAST), line || r.out);
      const got = recOf(rec, 'zz-limit-stuck');
      put('record', '--record-times holds it as failed, out of time, with its time (at least the ' + LIMIT + ' s limit)',
        got && got.ok === false && got.outOfTime === true && got.limitS === LIMIT && got.ms >= LIMIT * 1000, got);
      const [gate, kid, orphan] = pidsIn(t, 'stuck.pids');
      const [grand] = pidsIn(t, 'grand.pid');
      put('child-gone', 'the gate and the child it started (both ignoring SIGTERM) are gone afterwards',
        !!gate && !!kid && await until(() => !alive(gate) && !alive(kid), 3000), { gate, gateAlive: alive(gate), kid, kidAlive: alive(kid) });
      put('orphan-gone', 'a process of its group that is under nothing (its parent exited at once), ignoring SIGTERM, is gone: the group kill',
        !!orphan && await until(() => !alive(orphan), 3000), { orphan, alive: alive(orphan) });
      put('detached-gone', 'a grandchild started with detached:true (a group of its own, as puppeteer starts Chrome), ignoring SIGTERM, is gone: the walk down from the gate',
        !!grand && await until(() => !alive(grand), 3000), { grand, alive: alive(grand) });
      put('after-ran', 'the gate after it ran, and passed', /^\s+zz-limit-after\s+ok\s/m.test(r.out) && fs.existsSync(path.join(t, 'after.ran')), r.out);
      const head = r.out.split('\n').find((l) => /^time limits: /.test(l)) || '';
      put('untimed-header', 'the header names the gate with no recorded time and no limit of its own (zz-limit-after) and its ' + LIMIT_UNKNOWN_S + ' s, and only that one',
        head === 'time limits: 1 gate has no time in tools/gate-times.json, so ' + LIMIT_UNKNOWN_S + ' s each: zz-limit-after', head || r.out);
    })());
    /* The header counts the emulator suites too: the untimed suites that ran past 300 s on CI were all emulator ones,
       and an --emulator-only run has no tree gate at all, so a header of the tree's alone says "every gate here has
       a time" exactly there (16 Dec 2026 skeptic). */
    if (want.emu) jobs.push((async () => {
      const t = tempTree(src);
      const r = await (await start(t, ['--emulator', '--only=zz-limit-after,zz-limit-emu'], 8)).done;
      const head = r.out.split('\n').find((l) => /^time limits: /.test(l)) || '';
      put('untimed-header-emu', 'an --emulator run\'s header names the emulator suite with no recorded time (zz-limit-emu) beside the tree gate (zz-limit-after), at ' + LIMIT_UNKNOWN_S + ' s',
        head === 'time limits: 2 gates have no time in tools/gate-times.json, so ' + LIMIT_UNKNOWN_S + ' s each: zz-limit-after, zz-limit-emu', head || r.out);
      put('emu-ran', 'companion: that suite ran in the emulator rows (no firebase needed) and the run passed',
        !r.cut && r.code === 0 && /^\s+zz-limit-emu\s*ok\s.*\[firestore :\d+\]$/m.test(r.out) && /\nGATES: PASS\s*$/.test(r.out), r.out);
    })());
    if (want.term0) jobs.push((async () => {
      const t = tempTree(src);
      const rec = path.join(t, 'rec.json');
      const r = await (await start(t, ['--only=zz-limit-term0', '--record-times=' + rec])).done;
      const line = lineOf(r.out, 'zz-limit-term0');
      const got = recOf(rec, 'zz-limit-term0');
      put('term0', 'a gate that, out of time, catches the SIGTERM, says PASS and exits 0 still FAILS: its line names its ' + LIMIT + ' s limit, its record is failed and out of time, the run fails',
        !r.cut && r.code === 1 && /^\s+zz-limit-term0\s+FAIL\s.*\bran out of its 3 s limit\b/.test(line) && r.out.includes(TERM0_SAID)
        && got && got.ok === false && got.outOfTime === true, { line, got, out: r.out });
    })());
    if (want.held) jobs.push((async () => {
      const t = tempTree(src);
      const r = await (await start(t, ['--only=zz-limit-held'])).done;
      const line = lineOf(r.out, 'zz-limit-held');
      const [held] = pidsIn(t, 'held.pid');
      const stillHeld = alive(held);
      try { process.kill(held, 'SIGKILL'); } catch (e) { /* gone */ }
      put('held', 'a gate that exits 0 leaving a detached child holding its output: the run ends inside limit + grace + drain + 5 s (' + HELD_S + ' s; took '
        + r.s.toFixed(1) + ' s), the gate FAILS naming its ' + LIMIT + ' s limit and that it had exited with code 0',
        !r.cut && r.s <= HELD_S && r.code === 1 && /^\s+zz-limit-held\s+FAIL\s.*\bran out of its 3 s limit\b/.test(line) && line.includes('it had exited with code 0'), { line, out: r.out });
      put('held-staged', 'companion: that child was still running as the run ended (outside the group, under nothing), so only the bound on its output ended the wait; killed now',
        !!held && stillHeld, { held, stillHeld });
    })());
    if (want.pure) jobs.push((async () => {
      const t = tempTree(src);
      const times = { big: 500, mid: 100, small: 5, slow: 1320.6 };
      const cases = [[{ name: 'big' }, 1200], [{ name: 'mid' }, 400], [{ name: 'small' }, 180], [{ name: 'missing' }, 600], [{ name: 'big', limitS: 5000 }, 1200], [{ name: 'big', limitS: 3 }, 3], [{ name: 'slow' }, 1981]];
      let got;
      try {
        const m = require(path.join(t, 'tools', 'gates.js'));
        got = typeof m.gateLimit === 'function' ? cases.map(([g, w]) => [g, w, m.gateLimit(g, times)]) : 'the runner exports no gateLimit';
      } catch (e) { got = String(e.stack || e); }
      put('limit-formula', 'gateLimit(): 500 s recorded -> 1200 (the cap), 100 -> 400 (4x), 5 -> 180 (the floor), none -> 600, its own limitS 5000 -> 1200 and 3 -> 3, and 1320.6 -> 1981 (never under 1.5x its time, past the cap)',
        Array.isArray(got) && got.every(([, w, g]) => w === g), got);
      /* The header against times of its own: the temp tree has no gate-times.json, so the run's header alone cannot
         tell an untimedNote that reads the times from one that ignores them (16 Dec 2026 skeptic). */
      let note;
      try {
        const m = require(path.join(t, 'tools', 'gates.js'));
        note = typeof m.untimedNote === 'function'
          ? [m.untimedNote([{ name: 'a' }, { name: 'b' }, { name: 'c', limitS: 5 }, { name: 'z' }], { a: 5, z: 0 }), m.untimedNote([{ name: 'a' }, { name: 'c', limitS: 5 }], { a: 5 })]
          : 'the runner exports no untimedNote';
      } catch (e) { note = String(e.stack || e); }
      put('untimed-pure', 'untimedNote() with times of its own: of a (5 s), z (0 s), c (a limitS of 5) and b (neither) it names b alone, and of a and c none',
        Array.isArray(note) && note[0] === 'time limits: 1 gate has no time in tools/gate-times.json, so ' + LIMIT_UNKNOWN_S + ' s each: b'
        && /^time limits: every gate here has a time /.test(note[1]), note);
    })());
    /* The picker the runs share (freeRun and its `handed`), in a process of its own on a band of 9 ports this
       self-test holds from its runs: the runner under test hands out an 8-port run, the run's top port is bound as its
       tree server binds it, and the next pick must skip the whole run, the seven its emulator suite binds later too. */
    if (want.band) jobs.push((async () => {
      const t = tempTree(src);
      const lo = await hold(9);
      try {
        const out = await new Promise((res) => {
          const p = spawn(process.execPath, ['-e', BAND_JS(path.join(t, 'tools', 'gates.js'))],
            { cwd: t, env: Object.assign(childEnv(), { EMU_PORT_RANGE: lo + '-' + (lo + 8) }) });
          let o = '';
          p.stdout.on('data', (d) => { o += d; });
          p.stderr.on('data', (d) => { o += d; });
          const timer = setTimeout(() => { o += '\n[still running after 20 s, killed]'; try { p.kill('SIGKILL'); } catch (e) { /* gone */ } }, 20000);
          p.on('error', (e) => { o += String(e); });
          p.on('close', () => { clearTimeout(timer); res(o); });
        });
        let got;
        try { got = JSON.parse(out.trim().split('\n').pop()); } catch (e) { got = { err: out }; }
        put('band-skip', 'in a band (EMU_PORT_RANGE ' + lo + '-' + (lo + 8) + '), the pick after an 8-port run whose top port alone is bound skips the whole run: '
          + (lo + 8) + ', not one of the seven its emulator suite binds later', got.run === lo && got.next === lo + 8, got);
        put('band-staged', 'companion: the same pick with nothing handed out gets the bottom of that run (' + lo + '), so those seven were still free',
          got.run === lo && got.bare === lo, got);
      } finally { giveBack(lo); }
    })());
    if (want.asleep) jobs.push((async () => {
      const t = tempTree(src);
      const rec = path.join(t, 'rec.json');
      const r = await (await start(t, ['--only=zz-limit-asleep', '--record-times=' + rec], 1, { NODE_OPTIONS: '--require ' + path.join(t, 'jump.js') })).done;
      const line = lineOf(r.out, 'zz-limit-asleep'), got = recOf(rec, 'zz-limit-asleep');
      const secs = Number((/\s(\d+\.\d)s\s/.exec(line) || [])[1]);
      put('asleep', 'a gate the Mac slept through (the runner\'s wall clock 1000 s on, its timer\'s not) prints and records the time it ran (under its ' + LIMIT + ' s limit), and says the sleep apart',
        /^\s+zz-limit-asleep\s+ok\s/.test(line) && secs < LIMIT && /\(and 10\d\d s with the Mac asleep, not counted\)/.test(line) && got && got.ms < LIMIT * 1000, { line: line || r.out, got });
    })());
    if (want.live) jobs.push((async () => {
      const t = tempTree(src);
      const r = await (await start(t, ['--live', '--only=zz-prod(live)'])).done;
      put('live-fail', 'a --live run whose only FAIL is a production check FAILS: exit 1, GATES: FAIL (production only), and says nothing is wrong with the code',
        !r.cut && r.code === 1 && /^\s+zz-prod\(live\)\s+FAIL\s/m.test(r.out) && /Only production checks failed/.test(r.out) && /\nGATES: FAIL \(production only\)\s*$/.test(r.out), r.out);
      const t2 = tempTree(src);
      const r2 = await (await start(t2, ['--live', '--only=zz-prodok(live)'])).done;
      put('live-pass', 'companion: a --live run whose production check passes, passes', !r2.cut && r2.code === 0 && /\nGATES: PASS\s*$/.test(r2.out), r2.out);
    })());
    if (want.quick) jobs.push((async () => {
      const t = tempTree(src);
      const r = await (await start(t, ['--only=zz-limit-quick'])).done;
      put('quick', 'companion: a gate that ends inside its ' + LIMIT + ' s limit (1 s) passes, and so does the run',
        !r.cut && r.code === 0 && /^\s+zz-limit-quick\s+ok\s.*inside its limit: PASS/m.test(r.out) && /\nGATES: PASS\s*$/.test(r.out), r.out);
      const head = r.out.split('\n').find((l) => /^time limits: /.test(l)) || '';
      put('timed-header', 'companion: a run whose one gate has a limit of its own gets the header line too, naming no gate', /^time limits: every gate here has a time /.test(head), head || r.out);
    })());
    for (const [sig, code] of SIGS.filter(([s]) => want.sigs && want.sigs.includes(s))) jobs.push((async () => {
      const t = tempTree(src);
      const c = await start(t, ['--only=zz-limit-sig']);
      const running = await until(() => pidsIn(t, 'sig.pids').length === 2, 10000);
      const [gate, kid] = pidsIn(t, 'sig.pids');
      try { c.proc.kill(sig); } catch (e) { /* gone */ }
      const r = await c.done;
      const gone = running && await until(() => !alive(gate) && !alive(kid), 3000);
      put('sig-' + sig, 'a ' + sig + ' to the runner alone while a gate runs: it exits ' + code + ', the gate and its child are gone',
        running && r.code === code && gone, { running, code: r.code, signal: r.signal, gateAlive: alive(gate), kidAlive: alive(kid), out: r.out.slice(-400) });
    })());
    /* The stop a person sends (20 Dec 2026): SIGTERM to the runner and to everything under it at once, while a gate
       runs and another waits. The gate dies of it at once, so its exit can reach the runner before the runner's own
       SIGTERM does; read as a FAIL, it once moved the runner on to start the next gate, which a SIGKILL then had to
       end. A TERM'd runner starts nothing new. */
    /* Stopping a run (20 Dec 2026), each in a plain run and in an --emulator --mutants one (a mutation pass):
       all:   SIGTERM to everything under the runner, then the runner, as one kill(1) of a list sends them.
       late:  the gate first; 300 ms later the rest and the runner. Read at once, the gate's FAIL started the next
              gate before the runner's SIGTERM came; held STOP_SETTLE_MS, the SIGTERM lands in the hold.
       under: the gate first; 300 ms later the rest but never the runner (a stop sent to a wrapper's pid). The hold
              lets the run see its tree server go.
       stall: the runner stopped (SIGSTOP: a process not scheduled, as under load 277 after a hibernate) while its
              gate ends by itself and its SIGTERM arrives, then resumed. Both are read in one pass, the exit first;
              without a turn of the loop before the next gate, that gate started before the handler ran.
       In every one the run starts nothing new. */
    const KILLS = [['all', 'zz-limit-sig', 'zz-stopemu-sig'], ['late', 'zz-limit-sig', 'zz-stopemu-sig'],
      ['under', 'zz-limit-sig', 'zz-stopemu-sig'], ['stall', 'zz-stop-soon', 'zz-stopemu-soon']];
    if (want.termAll) for (const [mode, treeGate, emuGate] of KILLS) for (const emu of [false, true]) jobs.push((async () => {
      const key = 'term-' + mode + (emu ? '-emu' : '');
      const args = emu ? ['--emulator', '--mutants', '--only=' + emuGate + ',zz-stopemu-next'] : ['--only=' + treeGate + ',zz-stop-next'];
      const label = emu ? 'an --emulator --mutants run (a mutation pass)' : 'a plain run';
      const t = tempTree(src);
      const c = await start(t, args, emu ? 8 : undefined);
      const term = (x) => { try { process.kill(x, 'SIGTERM'); } catch (e) { /* gone */ } };
      const under = (pid) => { const r = require('child_process').spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }); return String(r.stdout || '').split(/\s+/).filter(Boolean).map(Number); };
      const all = [];
      const walk = (pid) => { for (const x of under(pid)) { all.push(x); walk(x); } };
      let running;
      if (mode === 'stall') {
        running = await until(() => fs.existsSync(path.join(t, 'soon.pid')), 20000);
        await sleep(400);   // the runner reads its pipes shut first
        try { process.kill(c.proc.pid, 'SIGSTOP'); } catch (e) { /* gone */ }
        await sleep(2500);   // the gate ends by itself (1.5 s) while the runner cannot run
        term(c.proc.pid);
        try { process.kill(c.proc.pid, 'SIGCONT'); } catch (e) { /* gone */ }
      } else {
        running = await until(() => pidsIn(t, 'sig.pids').length === 2, 20000);
        const [gate, kid] = pidsIn(t, 'sig.pids');
        walk(c.proc.pid);
        if (mode === 'all') all.concat([c.proc.pid]).forEach(term);
        else { [kid, gate].forEach(term); await sleep(300); all.concat(mode === 'late' ? [c.proc.pid] : []).forEach(term); }
      }
      const r = await c.done;
      await sleep(500);
      const next = fs.existsSync(path.join(t, 'next.ran')) || /^\s+zz-stop(emu)?-next\b/m.test(r.out);
      const ended = mode === 'under' ? (r.code !== 0 && /serve\.js \(pid \d+\) exited during the run/.test(r.out)) : r.code === 143;
      const how = { all: 'a SIGTERM to everything under the runner, then the runner',
        late: 'a SIGTERM to the gate, and 300 ms later to the rest and the runner',
        under: 'a SIGTERM to the gate, and 300 ms later to the rest but not the runner',
        stall: 'the runner stalled while its gate ends and its SIGTERM arrives, then resumed' }[mode];
      put(key, how + ', in ' + label + ': ' + (mode === 'under' ? 'the run fails naming its tree server' : 'it exits 143') + ' and starts nothing new',
        running && !r.cut && ended && !next, { running, code: r.code, signal: r.signal, cut: r.cut, next, under: all.length, out: r.out.slice(-700) });
    })());
    let k = 0;
    await Promise.all(jobs.map((j) => j.catch((e) => put('threw-' + (++k), 'the stage ran to its end', false, e && e.stack || e))));
    return checks;
  }
  /* Each mutant changes one line of the runner, found by a pattern that only the runner's own line can match
     (anchored at its indentation, so this self-test's text of it is never what changes). */
  const MUTANTS = [
    ['no limit at all', /^    const timer = setTimeout\(outOfTime, limitS \* 1000\);$/m, '    const timer = null;', { main: true }, 'bounded'],
    ['kill only the gate\'s pid, not its group', /^  try \{ process\.kill\(-p\.pid, sig\); \}/m, '  try { process.kill(p.pid, sig); }', { main: true }, 'orphan-gone'],
    ['no walk down from the gate when its limit fires', /^      collectUnder\(p\);$/m, '      /* no walk */', { main: true }, 'detached-gone'],
    ['the last line left out', /^  return said \+ '; its last line: ' \+ over\.last;$/m, '  return said;', { main: true }, 'fail-line-last'],
    ['a gate that exited 0 after the SIGTERM passes', /^      res\(\{ code: over \? 124 : c, /m, '      res({ code: c, ', { term0: true }, 'term0'],
    ['no bound on output held after the kill', /^        setTimeout\(\(\) => \{ p\.stdout\.destroy\(\); p\.stderr\.destroy\(\); finish\(code\); \}, LIMIT_DRAIN_MS\);$/m, '        /* no drain */', { held: true }, 'held'],
    ['no cap on a recorded time', /^  return Number\.isFinite\(t\) \? Math\.max\(Math\.ceil\(LIMIT_OVER \* t\), Math\.min\(LIMIT_CAP_S, (Math\.max\(LIMIT_FLOOR_S, Math\.ceil\(LIMIT_TIMES \* t\)\))\)\) : LIMIT_UNKNOWN_S;$/m, '  return Number.isFinite(t) ? $1 : LIMIT_UNKNOWN_S;', { pure: true }, 'limit-formula'],
    ['the cap below a gate\'s own recorded time (a slow gate killed every run)', /^  return Number\.isFinite\(t\) \? Math\.max\(Math\.ceil\(LIMIT_OVER \* t\), (Math\.min\(LIMIT_CAP_S, Math\.max\(LIMIT_FLOOR_S, Math\.ceil\(LIMIT_TIMES \* t\)\)\))\) : LIMIT_UNKNOWN_S;$/m, '  return Number.isFinite(t) ? $1 : LIMIT_UNKNOWN_S;', { pure: true }, 'limit-formula'],
    ['the running gate left behind as the runner exits', /^  process\.on\('exit', killRunningGate\);$/m, '  /* no kill as the runner exits */', { sigs: ['SIGTERM'] }, 'sig-SIGTERM'],
    ['no header line naming the gates with no recorded time', /^  console\.log\(untimedNote\(list\.concat\(emuList\)\) \+ '\\n'\);$/m, "  console.log('');", { main: true }, 'untimed-header'],
    ['a header that ignores the recorded times (names every gate without a limitS)', /^  const none = gates\.filter\(\(g\) => !\(Number\(g\.limitS\) > 0\) && !Number\.isFinite\(recordedTime\(g, times\)\)\)\.map\(\(g\) => g\.name\);$/m, '  const none = gates.filter((g) => !(Number(g.limitS) > 0)).map((g) => g.name);', { pure: true }, 'untimed-pure'],
    ['a header of the tree gates alone (the emulator suites left out)', /^  console\.log\(untimedNote\(list\.concat\(emuList\)\) \+ '\\n'\);$/m, "  console.log(untimedNote(list) + '\\n');", { emu: true }, 'untimed-header-emu'],
    ['a band pick that hands out a port of a run already handed out (the picker before 17 Dec)', /^  const all = async \(p\) => \{ for \(let k = 0; k < n; k\+\+\) if \(out\(p \+ k\) \|\| !\(await portIsFree\(p \+ k\)\)\) return false; return true; \};$/m, '  const all = async (p) => { for (let k = 0; k < n; k++) if (!(await portIsFree(p + k))) return false; return true; };', { band: true }, 'band-skip'],
    ['a gate timed on the wall clock (a night\'s sleep printed and recorded as its time)', /^      const ms = Math\.round\(\(t1 === null \? performance\.now\(\) : t1\) - t0\), asleep = \(w1 === null \? Date\.now\(\) : w1\) - w0 - ms;$/m, '      const ms = (w1 === null ? Date.now() : w1) - w0, asleep = 0;', { asleep: true }, 'asleep'],
    ['a production FAIL that passes the run (the --live verdict before 20 Dec)', /^  const blocking = failed;$/m, '  const blocking = failed.filter((r) => !r.live);', { live: true }, 'live-fail'],
    ['a FAIL that starts the next gate at once (a stopped run went on, 20 Dec)', /^      setTimeout\(\(\) => finish\(c\), STOP_SETTLE_MS\);$/m, '      finish(c);', { termAll: true }, 'term-late'],
    ['a next gate started inside the pass that read the last one\'s exit (no turn of the loop between)', /^    await settle\(\);$/m, '    ;', { termAll: true }, 'term-stall'],
    ['one setImmediate (the end of this pass only, no poll after it)', /^  const settle = \(\) => new Promise\(\(r\) => setImmediate\(\(\) => setImmediate\(r\)\)\);$/m, '  const settle = () => new Promise((r) => setImmediate(r));', { termAll: true }, 'term-stall'],
    ['the same in the emulator loop', /^      await settle\(\);$/m, '      ;', { termAll: true }, 'term-stall-emu'],
    ['a runner that does not stop on SIGTERM', /^  process\.on\('SIGTERM', \(\) => onSignal\(15\)\);$/m, "  process.on('SIGTERM', () => {});", { termAll: true }, 'term-all'],
    ['a pick that does not write down the run it hands out', /^  const take = \(p\) => \{ if \(handed\) handed\.push\(\[p, p \+ n - 1\]\); return p; \};$/m, '  const take = (p) => p;', { band: true }, 'band-skip'],
  ];
  let left = [];
  try {
    const real = await stage(RUNNER, { main: true, emu: true, term0: true, held: true, pure: true, band: true, quick: true, asleep: true, live: true, termAll: true, sigs: SIGS.map(([s]) => s) });
    const order = ['bounded', 'fail-line', 'fail-line-last', 'record', 'child-gone', 'orphan-gone', 'detached-gone', 'after-ran', 'untimed-header', 'untimed-header-emu', 'emu-ran', 'term0', 'held', 'held-staged', 'limit-formula', 'untimed-pure', 'band-skip', 'band-staged', 'quick', 'timed-header', 'asleep', 'live-fail', 'live-pass'].concat(...['all', 'late', 'under', 'stall'].map((m) => ['term-' + m, 'term-' + m + '-emu']))
      .concat(SIGS.map(([s]) => 'sig-' + s));
    for (const id of order.filter((x) => real[x]).concat(Object.keys(real).filter((x) => !order.includes(x)))) ok(real[id][1], real[id][0], real[id][2]);
    ok('(every stage reported: ' + order.length + ' checks)', order.every((x) => real[x]), order.filter((x) => !real[x]));
    if (SRC === __filename) {
      console.log('\n  mutants of this runner, each must turn its own check red:');
      /* The stall the settle guards against is a macOS one: there libuv learns of a child's exit through kqueue
         (EVFILT_PROC), apart from its signal pipe, so a resumed runner can read the exit and start a gate before
         its SIGTERM. On Linux the exit arrives another way, and CI's runners left these mutants green on one run
         and red on the next (#115, 20 Dec). So off macOS their anchors are still checked and term-stall itself
         must still pass (the real runner, above); only the "goes red" is not asked, and the skip is printed. */
      const MAC_ONLY = new Set(['term-stall', 'term-stall-emu']);
      const runs = MUTANTS.map(async ([name, re, to, want, id]) => {
        const n = (RUNNER.match(new RegExp(re.source, 'gm')) || []).length;
        if (n !== 1) return [name, id, null, 'its line is in the runner ' + n + ' times, not once'];
        if (MAC_ONLY.has(id) && process.platform !== 'darwin') return [name, id, 'skip'];
        const got = await stage(RUNNER.replace(re, to), want);
        return [name, id, got[id], got];
      });
      for (const [name, id, c, x] of await Promise.all(runs)) {
        if (c === 'skip') { console.log('  skip mutant "' + name + '": "' + id + '" (macOS only; this is ' + process.platform + ')'); continue; }
        ok('mutant "' + name + '": "' + id + '" goes red', !!c && c[0] === false, c ? (c[0] ? 'still green: ' + c[1] : '') : x);
      }
    }
  } catch (e) {
    ok('the self-test ran to its end', false, e && e.stack || e);
  } finally {
    left = cleanup();
    process.removeListener('SIGTERM', onTerm);
  }
  if (left.length) console.log('  (killed what a red run left behind: pids ' + left.join(', ') + ')');
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('GATE-LIMIT SELF-TEST: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  return fail ? 1 : 0;
}

/* require('./gates.js') gives the lists (tools/mut_select.js checks the mut inputs against them), gateLimit,
   untimedNote and freeRun (the gate-limit self-test checks them), the result line's two cells (tools/shard.js's
   self-test builds a CI log with them), and runGate and firebaseCli (test/cli-stats.test.js), and runs nothing. */
if (require.main !== module) module.exports = { TREE, EMU_GATES, LIVE_GATES, gateLimit, untimedNote, freeRun, nameCell, verdictCell, runGate, firebaseCli };
else (async () => {
  if (ARGS.includes('--self-test-downloads')) process.exit(await selfTestDownloads());
  if (ARGS.includes('--self-test-excerpt')) process.exit(selfTestExcerpt());
  if (ARGS.includes('--self-test-tree-server')) process.exit(await selfTestTreeServer());
  if (ARGS.includes('--self-test-gate-limit')) process.exit(await selfTestGateLimit());
  /* The same port picker and tree check for another runner (tools/nightly.sh): N free ports, inside
     EMU_PORT_RANGE when set; and whether a URL serves this tree's TREE_PROOF bytes. */
  const freeArg = ARGS.find((a) => a.startsWith('--free-ports='));
  if (freeArg) {
    try { console.log((await freePorts(Number(freeArg.slice(13)) || 1)).join(' ')); process.exit(0); }
    catch (e) { console.error(e.message); process.exit(1); }
  }
  const servedArg = ARGS.find((a) => a.startsWith('--served-is-this-tree='));
  if (servedArg) {
    const bad = await checkTree(ROOT, servedArg.slice(22).replace(/\/$/, ''));
    console.log(bad.length ? 'NOT THIS TREE: ' + bad.join('; ') : 'this tree: ' + TREE_PROOF.join(', ') + ' served byte for byte');
    process.exit(bad.length ? 1 : 0);
  }
  /* Which gates, before anything starts: --list prints them and stops, and a bad --shard is refused here, so a
     bad shard can never mean "ran nothing, passed". */
  if (NO_BROWSER && BROWSER_ONLY) { console.error('--no-browser and --browser-only together choose no gate at all; refused.'); process.exit(2); }
  let shard = null;
  if (SHARD !== undefined) {
    try { shard = require('./shard'); shard.parseShard(SHARD); }
    catch (e) { console.error('REFUSED: ' + e.message.split('\n')[0] + '\nNo gate was run.'); process.exit(2); }
  }
  let list = EMU_ONLY ? [] : TREE.slice();
  if (LIVE) list = list.concat(LIVE_GATES);
  if (NO_BROWSER) list = list.filter((g) => !g.cmd.includes('url'));
  if (BROWSER_ONLY) list = list.filter((g) => g.cmd.includes('url'));
  if (ONLY) list = list.filter((g) => onlyMatch(g.name));
  let emuList = EMU ? (ONLY ? EMU_GATES.filter((g) => onlyMatch(g.name)) : EMU_GATES) : [];
  /* The shard is cut before the mutation plan: the plan is per gate, so cutting first or last gives the same
     names, and cutting first keeps the split independent of what this change touched. Each tier is split on
     its own, the same way, so a combined run's shard i is tree shard i plus emulator shard i. */
  let shardNote = '';
  if (shard) {
    const times = shard.loadTimes();
    const [t0, e0] = [list.length, emuList.length];
    const keep = (xs) => { const names = new Set(shard.shardOf(xs.map((g) => g.name), SHARD, times)); return xs.filter((g) => names.has(g.name)); };
    list = keep(list); emuList = keep(emuList);
    const est = list.concat(emuList).reduce((s, g) => s + (g.name in times ? Number(times[g.name]) : shard.UNKNOWN_S), 0);
    shardNote = 'shard ' + SHARD + ': ' + list.length + ' of ' + t0 + ' tree gates' + (EMU ? ', ' + emuList.length + ' of ' + e0 + ' emulator suites' : '') + ', about ' + Math.round(est / 60) + ' min by tools/gate-times.json (the other shards run the rest; tree-complete checks that they did).';
  }

  /* Mutation passes: every one with --mutants (nightly), otherwise only what this change touched. */
  /* A runner copied into a temp tree without tools/mut_select.js (the tree-server and worktree self-tests copy
     only what they need) runs every pass as written: the safe direction, said out loud. */
  const say = LIST ? (x) => console.error(x) : (x) => console.log(x);
  let ms = null;
  try { ms = require('./mut_select'); } catch (e) { say('(tools/mut_select.js not loadable here, so every mutation pass runs: ' + e.message.split('\n')[0] + ')'); }
  const mplan = ms ? ms.plan(list.concat(emuList), { all: MUTANTS, change: MUTANTS ? null : ms.changeSet(ROOT, CHANGED || null),
    headSrc: fs.readFileSync(__filename, 'utf8') }) : new Map();
  const viaPlan = (g) => (ms ? ms.apply(g, mplan.get(g.name)) : g);
  list = list.map(viaPlan).filter(Boolean);
  emuList = emuList.map(viaPlan).filter(Boolean);
  /* One write, then exit only once it has left this process. stdout into a pipe or socket is asynchronous on
     POSIX: once a write is deferred or fails, Node queues the rest, and process.exit() drops the queue.
     15 Dec 2026, PR #82: tree-complete read 171 of 236 names, exit 0, and blamed the shards for the other 65.
     The end line lets tools/shard.js tell a whole list from a cut one; its self-test reads this list slowly on
     purpose (slowList), so a return to console.log and process.exit() goes red. */
  if (LIST) {
    const names = list.concat(emuList).map((g) => g.name);
    process.stdout.write(names.map((n) => n + '\n').join('') + '# end of list: ' + names.length + ' gates\n', (e) => process.exit(e ? 1 : 0));
    return;
  }
  /* On CI the downloads guard must be on: a runner with no ~/Downloads there is a workflow that dropped its
     `mkdir -p ~/Downloads` step, and the guard would be off without a word (docs/TESTING.md, every run, CI included).
     --list (tree-complete) runs no gate, so it is above this. --self-test-downloads stages it. */
  const ci = String(process.env.CI || '').toLowerCase();
  if (ci && ci !== 'false' && ci !== '0' && !dl.userDownloads()) {
    console.log('REFUSED: on CI with no ' + path.join(os.homedir(), 'Downloads') + ', so the downloads guard would have nothing to watch.\n' +
      'Add a step `mkdir -p ~/Downloads` before this one (as every gates.js job in .github/workflows/gates.yml has).\nNo gate was run.\n\nGATES: FAIL');
    process.exit(2);
  }

  console.log('\nCubby gates');
  if (shardNote) console.log(shardNote);
  console.log(untimedNote(list.concat(emuList)) + '\n');

  /* However this run ends, its tree server goes with it (stopped here, and tethered by TETHER above for the
     ends nothing can catch), and so does the running gate: as the runner exits, killRunningGate (above) SIGKILLs
     its process group and every process under it. A runner stopped by a signal used to leave its serve.js
     listening with PPID 1: the orphans on 7729 and 7739 were `node tools/serve.js` by that relative path with
     PPID 1, as the runner of 72d7c68f started it. A SIGINT, SIGTERM, SIGHUP or SIGALRM ends the runner with
     128 + the signal; SIGALRM is what nightly.sh's watchdog sends when a step runs out of time, and 142 is what
     nightly_report.js reads as "the watchdog killed it". Each gate leads a group and session of its own (run()
     above, for its time limit), so Ctrl-C in a terminal, or a SIGKILL to this runner's process group, no longer
     reaches the gate by itself; the first is caught here, the second cannot be (docs/TESTING.md). The signal is
     not passed on first: the SIGKILL as the runner exits would follow it within a millisecond.
     --self-test-gate-limit sends each of the four to a runner and requires the running gate and its child to be
     gone after it. */
  let tree = null;
  const stopServer = () => { if (tree) tree.stop(); };
  process.on('exit', stopServer);
  process.on('exit', killRunningGate);
  const onSignal = (n) => {
    stopServer();
    process.exit(128 + n);
  };
  process.on('SIGINT', () => onSignal(2));
  process.on('SIGTERM', () => onSignal(15));
  process.on('SIGHUP', () => onSignal(1));
  process.on('SIGALRM', () => onSignal(14));
  try { await startTreeServer(ROOT, await treePort(), (s) => { tree = s; }); }
  catch (e) {
    console.log('REFUSED: ' + e.message + '\nNo gate was run: a gate graded by a server this run cannot vouch for proves nothing about this tree.\n\nGATES: FAIL');
    stopServer();
    process.exit(2);
  }
  const base = tree.base;
  console.log('serving THIS tree (' + ROOT + ') at ' + base + ' (serve.js pid ' + tree.proc.pid + '):');
  console.log(TREE_PROOF.join(', ') + ' are served byte for byte as this tree holds them, checked again after the last gate.');
  console.log('every browser gate is given that URL explicitly, so none of them can grade another checkout.\n');

  if (mplan.size) {
    const on = [...mplan].filter(([, v]) => v.run), off = [...mplan].filter(([, v]) => !v.run);
    console.log('mutation passes: ' + on.length + ' of ' + mplan.size + ' run' + (on.length ? ' (' + on.map(([n, v]) => n + ': ' + v.why).join('; ') + ')' : '') + '.');
    if (off.length) console.log('  off, nightly runs them (--mutants): ' + off.map(([n]) => n).join(', ') + ' (' + off[0][1].why + ').');
    console.log('');
  }

  const WATCH = dl.userDownloads();
  console.log(WATCH
    ? 'watching ' + WATCH + ': a gate that saves a file there fails, and so does one running while you download something.\n'
    : '(no ~/Downloads on this machine, so the downloads guard has nothing to watch.)\n');

  const results = [];
  /* One turn of the event loop before each gate (20 Dec 2026). A runner that stalls (load 277 after a hibernate)
     while its gate exits and its own SIGTERM arrives reads both in one pass: the gate's exit first, and its await
     resumed inside that callback, so the next gate started before the SIGTERM handler ran. On macOS the exit can
     come back from one poll and the signal's pipe only from the next, so a single setImmediate (the end of THIS
     pass) is not enough: the nested one runs after the next poll, by which a signal already delivered has ended
     the run. term-stall stages it with SIGSTOP; one setImmediate alone stays red there. */
  const settle = () => new Promise((r) => setImmediate(() => setImmediate(r)));
  for (const g of list) {
    await settle();
    if (tree.gone) break;   // no gate after the tree server has gone: it would grade another server, or none
    const cmd = g.cmd.map((a) => (a === 'url' ? base : a === 'liveurl' ? LIVE_URL : a));
    process.stdout.write(nameCell(g.name));
    const r = await runGate(g.name, cmd, ROOT, WATCH, undefined, gateLimit(g));
    const okRun = r.code === 0;
    results.push({ name: g.name, ok: okRun, live: g.name.includes('(live)'), ms: r.ms, out: r.out, over: r.over });
    console.log(verdictCell(okRun, r.ms) + '  ' + summaryOf(r, okRun));
  }

  if (EMU) {
    console.log('\n  firestore emulator (each suite on its own free ports, never the 8080 default)');
    for (const g of emuList) {
      await settle();
      if (tree.gone) break;
      process.stdout.write(nameCell(g.name));
      /* Free ports for THIS run (see emuPorts below). A self-hosting suite starts its own emulator and
         web server and reads them from the environment; the rest run inside one we start from a temp
         firebase.json that names them. */
      const ports = await emuPorts();
      const env = emuEnv(ports);
      let r, cfgDir = null;
      /* 'url' is the tree server this run started, as for a tree gate (usage-tracker-emu drives the app there). */
      if (g.self) r = await runGate(g.name, g.self.map((a) => (a === 'url' ? base : a)), ROOT, WATCH, env, gateLimit(g));
      else {
        cfgDir = emuConfig(ports);
        r = await runGate(g.name, firebaseCli().concat(['emulators:exec', '--only', 'firestore', '--project', 'demo-cubby',
          '--config', path.join(cfgDir, 'firebase.json'), g.emu]), path.join(ROOT, 'test'), WATCH, env, gateLimit(g));
        try { fs.rmSync(cfgDir, { recursive: true, force: true }); } catch (e) {}
      }
      r.out = 'ports ' + JSON.stringify(ports) + '\n' + r.out;
      results.push({ name: g.name, ok: r.code === 0, ms: r.ms, out: r.out, over: r.over });
      console.log(verdictCell(r.code === 0, r.ms) + '  ' + summaryOf(r, r.code === 0) + '  [firestore :' + ports.FS_PORT + ']');
    }
  }

  /* The tree server, after the last gate: still up, and still serving this tree's bytes. */
  const treeProblem = tree.gone
    ? 'its serve.js (pid ' + tree.proc.pid + ') exited during the run (' + tree.gone + '): no gate was started after that, and the one running then may have graded another server or none'
    : (await checkTree(ROOT, base)).join('; ');
  stopServer();
  if (treeProblem) {
    const out = 'the tree server at ' + base + ' for ' + ROOT + ': ' + treeProblem;
    results.push({ name: 'served-tree', ok: false, ms: 0, out });
    console.log('  ' + 'served-tree'.padEnd(18) + 'FAIL  ' + out.slice(0, 160));
  }
  const failed = results.filter((r) => !r.ok);
  /* A production check that fails fails the run (20 Dec 2026). `gates.js --live` green is how docs/RELEASE-TRAIN.md
     confirms a train is live and tools/weekly_health.sh reads its exit, and until then a run whose only FAILs were
     production printed GATES: PASS and exited 0. The live gates run only with --live, so a run without it is as it was. */
  const blocking = failed;
  const prodOnly = failed.length > 0 && failed.every((r) => r.live);
  /* What ran, for tree-complete (it must find every shard's file and every gate once) and for gate-times.json.
     Written however the gates went; a run refused before its first gate writes none, and that is caught too. */
  if (RECORD) {
    try {
      fs.mkdirSync(path.dirname(path.resolve(RECORD)), { recursive: true });
      fs.writeFileSync(path.resolve(RECORD), JSON.stringify({ shard: SHARD === undefined ? null : SHARD, args: ARGS, root: ROOT,
        results: results.map((r) => Object.assign({ name: r.name, ok: r.ok, ms: r.ms }, r.over ? { outOfTime: true, limitS: r.over.limitS } : {})) }, null, 1) + '\n');
      console.log('recorded ' + results.length + ' results in ' + RECORD);
    } catch (e) { console.log('could not record results in ' + RECORD + ': ' + e.message); blocking.push({ name: 'record-times', ok: false }); }
  }
  console.log('\n' + '-'.repeat(72));
  console.log(results.length + ' gates, ' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed');

  if (failed.length) {
    console.log('\nfull output from what failed:');
    failed.forEach((f) => {
      console.log('\n=== ' + f.name + ' ===');
      console.log(excerpt(f.out)); // head, tail, and every FAIL with its detail (excerpt, above)
    });
  }
  if (prodOnly) {
    console.log('\nOnly production checks failed. Nothing is wrong with this code: something that is');
    console.log('already deployed, or a dashboard setting, does not match what the repo promises.');
  }
  if (!LIVE) console.log('\n(production not checked. `node tools/gates.js --live` also audits what is deployed.)');
  if (!EMU) console.log('(firestore rules not checked. add --emulator for those.)');

  console.log(blocking.length ? '\nGATES: FAIL' + (prodOnly ? ' (production only)' : '') : '\nGATES: PASS');
  process.exit(blocking.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
