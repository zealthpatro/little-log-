# Cubby — Operations & quality (right-sized for 0 → 10k active / 3k paid)

Deliberately lean. This is startup hygiene, not enterprise. The full CI/lighthouse/a11y/branch-protection
program is intentionally deferred until there's scale to justify it.

## Before you push (the gate)
The pre-commit hook (`.githooks/pre-commit`, wired via `git config core.hooksPath .githooks`) already:
- blocks an `app/*` change that didn't bump the service-worker `CACHE` in `app/sw.js`;
- `node --check`s every staged `app/*.js`.

Run these by hand before an **app** push (catches what the hook can't):
```sh
node tools/serve.js &              # serve the repo on :8080
node tools/validate.js             # JSON-LD parses, sitemap balanced, FAQ schema==visible lockstep
node tools/smoke.js                # fails on uncaught error / missing global (base url or /app/, both work)
node tools/uitest.js               # authed UI: dead taps + the contrast gate, both themes
node tools/perf_check.js           # jitter gate: render budgets on a real 4-month history
node tools/guide_test.js           # the guide + Notes lane: age bands, privacy gates, loss safety
node tools/dosecal_test.js         # the dose .ics (bounded, cancellable) + multi-baby dose alerts
node tools/vaxcard_test.js         # vaccine-card import: patch-only, never invents a dose, on-device
node tools/noteshome_test.js       # the Notes lane: bottom by default, up only for an unread note
node tools/offline_gate.js         # the connectivity states + which offline messages may promise a queue
node tools/homelogs_gate.js        # what home offers, and that the parent decides it (per person, per stage)
node tools/stack_check.js          # vertical rhythm: 16 / 12 / 8 / 2 across ten surfaces, both themes
node tools/rerender_gate.js        # entering a screen animates; a background sync repainting it does not
cd test && node preg-tick-race.test.js   # the antenatal tick survives a snapshot landing mid-push (needs Java)
cd test && node ios-signin-code.test.js  # an installed iOS app signs in WITHOUT leaving its container (needs Java)
cd test && node native-signin-link.test.js  # the email's link signs her in to the iPhone app ONCE, nothing asked (needs Java)
node tools/type_check.js           # the type contract: who may wear the handwriting face, heading rank
node tools/sitesw_gate.js          # the ROOT service worker: caches no content, bypasses /app/, offline page
node tools/sitesw_gate.js https://little-cubby.com   # AND against the live host, AFTER deploying. Not optional.
node tools/thirdparty_gate.js       # the "no third-party trackers" promise, checked in a real browser
node tools/signin_live_check.js     # can a person ACTUALLY get a code from prod and sign in with it
node tools/android_parity_check.js  # can the Android app WORK, or does it only build (see docs/plans/2026-08-31-*)
node tools/funnel_report.js         # what families are doing: the daily funnel snapshot, and whether the job is alive
node tools/signin_boot_probe.js https://little-cubby.com 5   # and does she LAND IN HER CUBBY afterwards
```

**`signin_boot_probe.js` sends no mail.** It mints the custom token itself, exactly as the worker does
after a correct code, so it exercises the post-verify boot path without touching Resend, the code store
or the per-address cooldown. Unlike `signin_live_check.js` you can run it as often as you like. It
creates a throwaway account and household per run on a reserved TLD and deletes both afterwards.

**It brings its own browser, and that is the point.** The strand it was written to investigate turned
out not to exist: two agent sessions were driving ONE shared in-app browser profile against production
auth, signing each other out mid-run. Both investigations produced unusable data before anyone noticed.
So the probe launches a private profile per run and asserts WHO it is signed in as before and after,
and an unexpected identity aborts the run instead of being reported as a finding.

**If you are driving a browser against production, you are the only one who may be.** The in-app
browser is one profile per machine. Two sessions in it at once cannot produce trustworthy auth results.

**The sign-in canary runs itself.** `worker.js` mints a code against Firestore every 15 minutes on the
existing cron, proves the document is really there and well formed, and removes it. It sends no mail on
the happy path: it deliberately does NOT go through `POST /api/signin-code`, because that would push a
real message through Resend 96 times a day and a bouncing address spends sender reputation on the same
domain the sign-in mail leaves from.

It can only wake you if it has somewhere to shout. **One secret, set once:**

```
npx wrangler secret put ALERT_EMAIL
```

Without it the canary still runs and still fails loudly into `console.error`, which is exactly the
stream nobody read for four days in August. Treat an unset `ALERT_EMAIL` as having no alarm at all.
It mails at most once per six hours, so a long outage does not become 384 identical emails.

Covers the write path, which is what broke. It does NOT cover routing, `signinGuard`, or the Resend
send, so `signin_live_check.js` above is still the post-deploy check.

**And it has a pulse, so silence means something.** A healthy canary is silent, so "no alarm" and "no
canary" used to be the same observation, and a canary cannot report its own death: if the cron stops,
nothing runs to notice that nothing ran. Every cycle now writes its verdict to `ops/canary` (server
only, denied to every client in `firestore.rules`), and:

```
curl -s -o /dev/null -w '%{http_code}\n' https://little-cubby.com/api/canary
```

`200 {ok:true, ageSeconds}` when sign-in was proven working within the last 45 minutes.
`503` otherwise, with a `code` saying which: `failing` (the last run could not mint a code),
`stale` (nothing has run for 45 minutes, three missed crons, so the cron itself is dead),
`never_run`, or `unavailable`. It is public and deliberately terse: a code and an age, never the
Firestore error body, which goes only to the alert mail. Cached 60s so polling cannot make the Worker
mint a token per request.

**Point any uptime monitor at that URL.** That is the whole point of it: a dead man's switch cannot
live inside the thing it watches, so the last hop has to be somebody else's process. Free tiers of
UptimeRobot, Better Stack and Cloudflare's own health checks all do a 200-or-page on a URL. With
`ALERT_EMAIL` set you get the detailed mail when sign-in breaks; with an external monitor on
`/api/canary` you also get told when the alarm itself stops running, which is the failure `ALERT_EMAIL`
alone cannot cover.

## The funnel: what families are doing in Cubby

Plan: `.telemetry/tracking-plan.yaml`, version 2: 19 household events (13 derived from records Cubby
already keeps, 6 anonymous counters) and, in `linked_usage`, the 16 usage events linked to a signed-in
person (admin spec §8). Families are not measured until `USAGE_MODE` is "on", the last step of phase 3.
Read it before adding anything: `tools/tracking_plan_check.js` fails the suite if the code, the plan
and the App Store answers disagree.

```bash
node tools/funnel_report.js
```

It prints whether the snapshot job is alive BEFORE any number, because the report this replaced died
silently for three weeks. The Worker writes one snapshot a day into D1 (`cubby-games` `funnel_snapshots`)
from a cron of its own, hourly at :07 (`wrangler.toml`; the first run of a UTC day writes it, a failure retries
the next hour, three tries a day), and on Mondays mails the week to `ALERT_EMAIL`. It has its own cron
because Workers Free allows 50 subrequests per invocation: from 21 Nov to 20 Dec 2026 every snapshot died on
that cap. It now asks Firestore one query per collection, about ten requests whatever the number of families
(`test/funnel-snapshot-workerd.test.js` counts them).

**One index makes it run at all. Created 21 Dec 2026:** the care-log read is one
collection-group query on `events` filtered by `time`, and Firestore only builds that index at collection
scope by itself. Without it every snapshot fails with the reason "events query 400: needs an index, the
collection-group index on events.time, ascending". The emulator never enforces indexes, so no emulator gate
can see this. It is tracked in `firestore.indexes.json` (wired in `firebase.json`), which mirrors production
exactly: no composite indexes, and one field override on `events.time` that keeps the three automatic
collection indexes (ascending, descending, array-contains) and adds the collection-group ascending one. An
override REPLACES a field's automatic indexes, so never drop those three: the app's own time-ordered reads of
a household's events use them (`test/funnel-worker.test.js` fails if one goes). To create it again (a new
project, or after a reset), from the main checkout, logged in to the Firebase CLI as a project owner:

```bash
npx firebase-tools deploy --only firestore:indexes --project little-log-a9caa
```

Without `--force` it never deletes an index it does not know. Or in the console: Firestore, Indexes, Single
field, Add exemption: collection ID `events`, field `time`, keep the three collection-scope boxes, tick
"Collection group" Ascending. The tools service account cannot do it (403). Then, once it shows Enabled:

```bash
node tools/funnel_index_probe.js
```

It must print `HTTP 200 OK` and `FUNNEL-INDEX: PASS`. On 21 Dec 2026 it answered 400 FAILED_PRECONDITION
before the index was created and 200 after.

**Two secrets make it honest. Neither is set yet:**

```bash
npx wrangler secret put INTERNAL_UIDS
```

Comma-separated uids of the founder's own accounts. Until it is set, those households count as customers,
and five of the first thirteen accounts were the founder's. Then, once per device you test on, open the
app and run `localStorage.setItem('cubby-internal','1')` in the console so that device sends no steps.

```bash
npx wrangler secret put ALERT_EMAIL
```

Shared with the sign-in canary; without it neither the canary nor the Monday digest can reach anyone.

**Deliberately NOT measured**, each written down in the plan's `decisions` so nobody adds it back as a fix:
pregnancy loss (her archive is hers alone), member join timing (it sits beside names), in-app page views,
and any per-entry event (a family's day is not a behavioural trail).

```
node tools/shot.js http://localhost:8080/<page>/ /tmp/x.png 390 full   # eyeball any page (see tools/shot.js)
```
Working in a git worktree? `serve.js` takes `PORT=8099` and every gate takes the base URL as its
first argument (`node tools/guide_test.js http://localhost:8099`). Otherwise the second `serve.js`
dies on EADDRINUSE in the background and the gates quietly grade the **other** checkout's code, which
reads exactly like a fix that does not work. `serve.js` prints the directory it is serving: read it.

`tools/uitest.js` and `tools/perf_check.js` both drive the logged-in app through the localhost-only
`?e2e=1` boot hook. **Run perf_check after anything that touches rendering.** It seeds four months of
real logging (2,500+ events) and measures at 4x CPU throttle, because the failure it exists to catch is
invisible in a screenshot: the app spent months rebuilding its whole shell on every render and building
every event ever logged into the Log tab, which is ~500ms of frozen phone per repaint. Budgets are ~4x
the measured numbers, so it fails on a regression in kind (full-shell rebuild, unwindowed list,
per-second document sweep), not on laptop noise.

## If the app crashes after a release

A merge to main is a deploy, so a bad release reaches families within minutes. Work these five in order; each one
names the tool that does it.

1. **See it.**
   - **The live-boot issue.** `.github/workflows/live-boot.yml` runs after every push to main (and by hand:
     Actions > Live boot > Run workflow). It opens `/app/` on little-cubby.com in headless Chromium and WebKit
     (WebKit is the engine inside iPhone Safari and the native app's WKWebView) at 390 and 320 px and fails
     on any uncaught error or unhandled rejection, a first screen that never draws, a served `sw.js` CACHE
     that is not main's, or `/api/health` or either apple-app-site-association path not answering 200. It
     retries for 5 minutes while Cloudflare propagates, then opens an issue labelled `prod-down`, assigned
     to the owner, so GitHub mails it. A second failure comments on the open issue instead of opening another.
   - **The web crash report.** That issue's body and the run's log are it: each failure names the engine,
     the width and the error with its first stack line. The app has no field crash reporter (never a
     third-party SDK; a first-party one is not built yet), so reproduce with
     `node tools/live_boot_check.js --engines=webkit` (Playwright: see the file's header), then
     `node tools/gates.js --live`, which runs the same check once inside `nav-links(live)`.
   - **iOS native crashes.** `node tools/crash_watch.js` (hourly on the ops clone) sorts TestFlight crash
     reports into `~/cubby-reports/CRASHES.md`, one row per signature, with a brief per new crash in
     `~/cubby-reports/crashes/`. Reproduce with `bash tools/ios_launch_smoke.sh`, which now launches on the
     NEWEST installed iOS runtime by default and creates an iPhone on it if there is none.
2. **Stop it (seconds, no git).** Cloudflare dashboard > Workers & Pages > `cubby` > Deployments > the last
   good deployment > Rollback. `node tools/rollback.js` (a dry run, changes nothing) prints which commit
   that is, as its step 0. The native apps load the live site, so this fixes them too, unless the crash is
   in the native shell itself (a CRASHES.md row on a fresh build): no web rollback fixes that, so stop that
   build's rollout in App Store Connect (the founder's call) and ship a fixed build.
   The same step as one command, on a Mac where `npx wrangler whoami` says it is logged in:
   `npx wrangler rollback <version id>`, the id from `npx wrangler deployments list` (the last good one, not
   the newest). It is production: the CEO session runs it or says go. What it takes back, from Cloudflare's
   rollback page (read 27 Dec 2026): the Worker's code, its bindings and the site's files, how they were built
   included. What it does NOT: anything stored (D1, KV, R2, and Firestore, which is not Cloudflare's). The page
   does not say what happens to secrets or cron triggers, so if a release changed either, check and set them
   by hand. It reaches the last 100 versions, and one over 30 days old may be gone.
   The dashboard rollback leaves main holding the bad release, and the next push ships it again. Step 3
   is not optional.
3. **Make main match.** In a clean checkout: `node tools/rollback.js` to read the plan, then
   `node tools/rollback.js --go`. It makes `hotfix/rollback-<stamp>` from main with the release merge
   reverted (the tree is simulated first, so a revert that would conflict is refused before any branch
   exists) and the service-worker CACHE bumped FORWARD past main's and production's, pushes it and opens a PR titled "Rollback: ...". `--bad=<sha>` rolls
   back an older release and keeps everything merged after it. Merge the PR once its checks are green (CI on
   the PR takes a while, which is why step 2 comes first); the
   Live boot run on that merge must go green, with the served CACHE equal to main's.
   Why forward: a phone that already took the bad build compares CACHE names; an old name would never make
   it refetch. See "Rolling back the root service worker" below.
4. **Fix.** From the rolled-back main, a `hotfix/<name>` branch that re-lands the release with the fix and
   a test that goes red on the bad version, by PR like every change. If it changes what the native app is
   built from (capacitor config, cap-web/, native-ios/, the cap_ios_* tools, package*.json), the pre-push hook
   refuses its train push until `bash tools/ios_launch_smoke.sh` has passed on that tree.
5. **Postmortem.** A blameless 5-whys in `docs/postmortems/` (template there), timeline dated from
   `git log` before the whys, and the finding codified twice: a doc and a gate seen red. Close the
   `prod-down` issue with its link.

Also:
- **Service worker stuck:** bump `app/sw.js` CACHE and redeploy; the SW is network-first for HTML/JS so a bump clears stale assets.
- **Firestore rules:** the pre-hardening rules are the parent of commit `c2e3389` in git history — paste that back into the Firebase console (rules deploy is NOT via git push).

## If the reminder check fails

`.github/workflows/reminder-watch.yml` asks `/api/health` every hour. After two bad answers, 16 minutes apart, it opens
one issue labelled `reminder-watch`, assigned to the owner, and closes it when the check passes. `tools/daily_watch.js`
asks once a day too and shows a Mac notification.

1. Ask again: `node tools/reminder_watch.js`. It names the reason.
2. No usable answer: the site or the Worker is down. Go to "If the app crashes after a release".
3. No run in the last hour, or none on record: Cloudflare dashboard -> the Worker -> Triggers, and its cron log.
4. The last run had an error or delivered nothing: `npx wrangler tail`, wait for the next quarter hour, and read the
   `push_run` line. See also docs/postmortems/2026-07-21-push-cron-silent-403.md.

## Scaling to 10k (FOUNDER actions — needed before a few hundred active users)
1. **Firestore Spark → Blaze.** Spark caps at ~50k reads + 20k writes **per day**; the app's real-time
   `onSnapshot` listeners burn reads continuously, so the free tier breaks at a few *hundred* active users and
   the app stops working. Upgrade to Blaze (pay-as-you-go) early and set a **budget alert**. At 3k subs
   (~$27k MRR) the backend bill (~$50–150/mo) is <1% of revenue — do not migrate for cost.
2. **Backups.** Blaze unlocks scheduled Firestore exports — turn one on. It's irreplaceable family health data.
3. **Recommended next build (mine):** lean first-party **error monitoring** — `window.onerror` +
   `unhandledrejection` → POST to the Worker → a table in the existing `cubby-games` D1 (no new infra). So you
   *see* breakage across users instead of waiting for a report.

## Portability (cheap insurance, no work now)
The data layer is abstracted: `index.html` has a `Store` interface and all Firebase lives in
`app/store-firebase.js`. Keep it that way (no `firebase`/`onSnapshot` calls leaking into `index.html`). That
keeps a future backend swap (e.g. to Cloudflare D1) a contained job rather than a rewrite. Don't pre-build for it.

## Tooling map
- `tools/serve.js` — local static server (:8080)
- `tools/shot.js` — headless screenshots (the mcp preview tool is broken here; uses the system Chrome)
- `tools/smoke.js` — app load smoke test
- `tools/built_boot_check.js` — before a merge: this PR's BUILT site (what ships) opened in WebKit, fresh and after an update from main's build, sign-in drawn, no uncaught error; the same check held red on broken builds. `live-boot.yml` runs it on a PR; a red one does not block the merge button until the `boot` check is required in branch protection.
- `tools/reminder_watch.js` — the hourly question to `/api/health` from GitHub, one issue while it is bad.
- `tools/live_boot_check.js` — production boot in Chromium and WebKit at 390/320 px, signed out and in the signed-in shell (production's files through a local mirror, `?e2e=1`), live CACHE, every precached url 2xx and the worker really installed, health, AASA (the Live boot workflow, and `nav-links(live)`); a browser that cannot start is reported as the runner's problem, never as prod-down
- `tools/rollback.js` — dry-run rollback plan; `--go` opens the rollback PR (see "If the app crashes after a release")
- `tools/ios_sim_pick.js`, `tools/launch_smoke_record.js` — the iOS launch smoke's newest-runtime pick, and its per-tree, per-toolchain pass record that the pre-push launch gate and `tools/train.js --go` require
- `tools/validate.js` — marketing static validation
- `tools/uitest.js` — authed-UI harness: dead taps + WCAG contrast in both themes (`?e2e=1`)
- `tools/perf_check.js` — jitter gate: render/tick budgets on a seeded 4-month history (`?e2e=1`)
- `tools/guide_test.js` — "What to log, and why" + the Notes lane: which chapters each age gets, the
  owner-only Mood gate, loss safety, and the four Notes bugs (`?e2e=1`)
- `tools/dosecal_test.js` — the medicine calendar course (the only reminder that reaches a closed app
  today) and the multi-baby dose alert, incl. that a dose lands on the right child (`?e2e=1`)
- `tools/vaxcard_test.js` — the vaccine-card import: that it patches rows and never creates them,
  never sets `missed`, never writes events, and refuses future / pre-birth dates (`?e2e=1`)
- `tools/noteshome_test.js` — the Notes lane's place on home: bottom by default, above Quick log only
  while another member has left something unread (to the circle or to you by name), back down when it
  is read; the read-marker per member in localStorage as a set of note **ids** rather than a high-water
  timestamp, and never in the shared settings blob (`?e2e=1`)
- `tools/gen_art.js` — the illustration generator. Prompts for the birth poster's sixteen pieces are
  tracked and runnable in `docs/poster-art-jobs.json`; `docs/poster-art-brief.md` says which clauses
  in them are load-bearing (pure white ground, no numerals, generous margin) and why. `art-src/` is
  gitignored because it holds the API keys, so nothing in it counts as a record.
**OPEN, needs the founder: Cloudflare Web Analytics is injecting a third-party tracker into every page,
including `/app/`.** `static.cloudflareinsights.com/beacon.min.js` with a per-zone token, added to every
HTML response served to a browser. Nothing in the repo asks for it, `curl` cannot see it (injection is
browser-targeted), and it directly contradicts the published promise on `/privacy/`, the home page, the
FAQ, `app/index.html` and `articles/cubby-privacy/`. It cannot be disabled from `wrangler.toml`: it is
Cloudflare dashboard -> the `cubby` project -> Settings -> Web Analytics -> turn off automatic setup.
Until then `tools/thirdparty_gate.js` fails, which is the honest state.

**Run `tools/sitesw_gate.js` against the LIVE host after every deploy that touches `/sw.js` or
`/offline.html`.** Passing locally is not evidence. Cloudflare answers `/offline.html` with a **307 to
`/offline`**, and `tools/serve.js` does not, so the first version of this shipped green on 41 local
assertions and failed in production with `ERR_FAILED`: the precache was correct, but the stored response
carried `redirected: true`, and `respondWith()` of a redirected response to a navigation (whose redirect
mode is `manual`) throws. The worker now stores a reconstructed 200 so no host's URL rewriting can
reintroduce it, and the gate asserts `redirected === false` — but only the live run exercises the
redirect at all.

**Rolling back the root service worker.** Reverting `install.js` alone does NOT undo it. A browser that
already registered `/sw.js` keeps that worker until it is replaced or unregistered; removing the
registration line only stops NEW visitors picking it up. The rollback has to ship a replacement `/sw.js`
that unregisters itself:

```js
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => { e.waitUntil(
  caches.keys()
    .then((k) => Promise.all(k.filter((n) => n.startsWith('cubby-site-')).map((n) => caches.delete(n))))
    .then(() => self.registration.unregister())); });
```

Note the filter. The tombstone that used to live at this path deleted **every** cache it could
enumerate, and caches are per-origin: shipping that version today would take the app's `little-log-v*`
precache with it and leave every installed PWA unable to open offline. Copy the snippet above, not the
one in the git history.

- `tools/stack_check.js` — the stack contract (DESIGN.md A3.2), measured on the RENDERED page across **ten
  surfaces** in both themes: every gap between blocks is 16, a heading to its content 12, a row to the next
  row in one list 8, a thing to its own caption 2. Exists because none of these bugs are visible in CSS —
  `gap` is not a margin (the quick-log grid butted into the next card at 0px), adjacent margins collapse
  to the larger (a list's 8px row rhythm beat a section heading's 6px top on five Health headings), and
  `--stack` sat unused while four rules set 18 by hand. `KNOWN` is now **empty** and should stay so.

  Three things it learned on 2026-08-11, each of which had been hiding real violations:

  1. **Sub-tabs are surfaces.** It walked six tabs; Album and Health each render three different trees, so
     it was measuring one of eight and naming it "album". Widening it to ten immediately found four more
     violations. Every step now sets its own sub-tab explicitly, because `logTab`/`albumTab`/`healthTab`
     persist — `go('log')` after the rituals step was rendering rituals while the report said "log", and
     the second theme pass inherited whatever the first left behind.
  2. **An empty fixture is not coverage.** `health/illness` passed only because the seed had no illness, so
     none of the active-episode tree rendered. Seeding one active and one past illness exposed a 6px gap
     under the Mark recovered button that had shipped.
  3. **The exception list matched on tab+from+to and ignored the recorded px.** So once somebody *fixed* a
     listed gap, the entry went on matching, the honesty check stayed quiet, and the now-correct pair was
     skipped forever instead of being asserted. The gap is part of the key now.

  It needs `protocolTimeout` raised at launch: the Moments sub-tab builds the 289-card journey library and
  a cold run blew past puppeteer's 180s default, which surfaces as a `ProtocolError` that reads like a
  broken page rather than a slow one.

  **Do not point it at production.** `stack_check`, `uitest`, `perf_check`, `guide_test` and every other
  authed gate boot the signed-in shell through the local E2E path, which is hostname-guarded to
  `localhost`/`127.0.0.1` (`app/store-firebase.js:2855`) precisely so a query parameter can never bypass
  auth on a real host. Run against `https://little-cubby.com` they get the signed-out landing, no
  `#scroll`, and a `Cannot read properties of null` that looks like a product bug and is not one. If you
  ever find yourself loosening that hostname guard to make a gate run against prod, stop: the guard is the
  point. Verify a deploy by confirming the shipped bytes (a string unique to the change, plus the sw
  version) and trust the measurement taken on the identical committed code locally. The gates that DO run
  against the live host are `sitesw_gate` and `thirdparty_gate`, because neither needs to be signed in.
- `tools/type_check.js` — the type contract (DESIGN.md A3.1): the handwriting face means a person wrote
  this, so it is allowlisted (one entry, `.note-card .nt-by`), and in a block where Cubby is speaking its
  heading is the largest thing in it. Sizes are compared in **cap height**, not `px`, because the three
  faces differ at the same size and that is the blind spot the bug lived in. Both gates put the original
  bug back and require themselves to catch it.
- `tools/own_fonts_check.js` — every page's fonts come from `/fonts.css` and `/app/fonts/`; red on a font, stylesheet or early connection from another site, in a page or in a generator.
- `tools/thirdparty_gate.js` — walks six live surfaces in a real browser and fails on any request to an
  origin the product does not need to function. Cubby publishes "No third-party trackers" on its home
  page, its privacy page, the FAQ, **inside the app**, and in an article comparing it to a competitor on
  exactly that point, and a source scan cannot verify it: nothing in the repo loads a tracker, and the
  promise can still be broken above the code by a host injecting a script into every HTML response.
  **CURRENTLY RED**, and correctly so — see the open item below.
- `tools/sitesw_gate.js` — the ROOT service worker (`/sw.js`), which serves `/offline.html` when a page
  on the marketing site or one of the ~661 articles cannot be reached. Mostly assertions about what it
  must REFUSE to do: cache no content (one precache entry, no article), navigations only, `/app/` and
  `/g/` passed straight through, activate deleting only `cubby-site-*` caches (the stub it replaced
  deleted every cache on the origin, which from the root would wipe the app's precache), and a 404
  passed through rather than dressed up as being offline. Takes the WORKER's network target offline over
  CDP, because `page.setOfflineMode()` only touches the page's session and a worker's `fetch()` sails
  straight past it — without that the test proves nothing. **Bump `CACHE` in `/sw.js` whenever
  `offline.html` changes**, or existing browsers keep the old page forever.
- `tools/homelogs_gate.js` — the Quick log row on home: that pump is not in the default set, that the
  picker still offers it and choosing it sticks, that home and the round button read the SAME per-user
  list so they cannot disagree, that choosing nothing leaves a door rather than a blank space, and that
  the list is keyed by uid in localStorage rather than the shared blob (`?e2e=1`)
- `tools/offline_gate.js` — the connectivity states: that the SDK-failure card paints (including for a
  PARTIAL SDK load), that its artwork is precached and cut out, that the guest games page survives a
  poll blip without wiping a guest's game, and the honesty line on offline copy — "Cubby will pick this
  up when you're back" is opt-in per call site, because it is a guarantee for a queued write and a lie
  for a sign-in link (`?e2e=1`)
- `tools/cutout_white.py` — art painted on white -> a cut-out with an un-multiplied edge. Needed for any
  piece taken from `art-src/` into the app UI: `--spot-paper` is transparent in Night, so a white ground
  becomes a glaring disc. See docs/poster-art-brief.md
- `tools/gen_sitemap.py` — stamps article lastmods
- `test/` — Firestore rules emulator tests (need Java): `cd test && npm i && npm run test:rules`,
  and `npm run test:invitelink` for the tokenised invite links. **Both must be green before
  publishing rules**, and rules do NOT deploy via `git push` — they are published separately:

  ```sh
  npx firebase-tools deploy --only firestore:rules
  ```

  That used to fail with **"No currently active project"** every single time, because `.firebaserc`
  was never committed — it is not gitignored, it simply was not there, so the CLI had no default and
  every publish needed `--project little-log-a9caa` typed from memory. It is committed now. A
  publishing step that fails on a fresh checkout is a publishing step people skip, and these are the
  rules that keep one family's health record out of another family's hands.

  If `java -version` reports "Unable to locate a Java Runtime", install a JDK first
  (`brew install --cask temurin`); the macOS `/usr/bin/java` is only a stub.
