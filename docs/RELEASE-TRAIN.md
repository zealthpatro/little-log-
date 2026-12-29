# Release train: many merges a day, one app build a week

**Why this exists.** A merge to `main` is a deploy. On 26 Nov 2026 five chats each pushed their own work, and
every push ran the full suite on one Mac. The suites queued behind each other, two at once overloaded the
machine, and the push in front was stopped. The fix is to batch: many PRs, one train, one merge.

**What runs where (28 Nov 2026, docs/TESTING.md).** `main` takes merges only through a PR whose required
checks passed (strict, enforce_admins), so a direct push to `main` is refused by GitHub, and now by the
pre-push hook up front. A branch push runs no gates and takes no lock (change-needs-test only). CI runs the
gates on the PR, and only `live` and the IndexNow ping on the push to `main`.

## Daily: the merge train

**Each chat**
1. Works on its own branch and bumps `CACHE` in `app/sw.js` as usual (pre-commit still demands it).
2. Opens a PR into `main`. `.github/workflows/gates.yml` runs the Chrome-free gates and the emulator suites
   on the PR, on GitHub, in parallel (every mutation pass: plan item 14 is held on CI, docs/TESTING.md).
3. Is done when the PR is green. It cannot push `main`: the hook refuses it, and so does GitHub.
   Pushing the branch runs no gates (`.githooks/pre-push`: change-needs-test only, no machine lock). Run what
   you touched first: `node tools/gates.js --only=<name>`.

**The release root (one chat, today Cubbydesign), once or twice a day**
1. In a clean checkout: `node tools/train.js`. It lists the open PRs, cuts `train/<stamp>` from
   `origin/main`, merges every green, non-draft PR in number order, and ends with `CACHE` above
   production's. Nothing is pushed.
2. Reads the train's diff (`git diff origin/main...HEAD`). The root reads every diff that ships.
3. If the train changes what the native app is BUILT from (`capacitor.config.json`, `cap-web/`, `native-ios/`,
   `tools/cap_ios_configure.rb`, `tools/cap_ios_build.sh`, `tools/cap_strip_facebook.js`, `package.json`,
   `package-lock.json`), the dry run says so: on the train branch, in the checkout that has `ios/`, run
   `npx cap copy ios && ruby tools/cap_ios_configure.rb && bash tools/ios_launch_smoke.sh`. A pass is recorded
   against the train's tree hash AND this Mac's toolchain (Xcode, simulator SDK, newest iOS runtime), and only
   while the launched app is still running there (`tools/launch_smoke_record.js`); a newer Xcode needs a new
   smoke. `app/` is not on the list: the shell loads it from the live site, and the Live boot workflow grades
   it, on every PR in a staged production and after the merge on production.
4. The browser gates run only on the Mac until CI runs them as a required check (test-speed plan items 4-6),
   so first the full local run on the train branch: `node tools/gates.js` (add `--emulator` when a rider
   touches rules, Worker or store). Keep this step until `tree-complete` is required; today it is the only
   net for the browser tier.
5. `node tools/train.js --go`. It pushes `train/<stamp>` (never `main`) and opens its PR into `main`
   (`gh pr create`, the riders listed in the body). It refuses when step 3 applies and this tree has no pass on
   this toolchain, and so does the pre-push hook for any push of `train/*`, so a hand-run
   `git push origin train/<stamp>` meets the same gate. That PR's CI is the train's gating run:
   `gh pr checks train/<stamp> --watch`, then `gh pr merge --merge`. Never auto-merge, never bypass protection.
6. If the local run or the PR goes red: find the rider that broke it, drop it (rebuild the train without
   it), and ship the rest. Tell that rider's chat what went red.
7. After it lands: the Live boot workflow (`.github/workflows/live-boot.yml`) opens the live app in
   Chromium and WebKit, signed out and in the signed-in shell, checks the live CACHE and that every
   precached url answers 2xx (else no phone can take the new build), retrying for 5 minutes; a production
   red opens a `prod-down` issue. It judges only the engines that proved themselves on that commit first,
   and the same proof runs on every PR that touches `app/`, so a WebKit-only crash is red before the merge.
   Then `node tools/gates.js --live`, and `curl` `/app/sw.js` for the live CACHE (the asset cache can lag
   about 3 minutes). GitHub marks every rider's PR merged on its own. If it broke: OPERATIONS.md, "If the app
   crashes after a release" (`node tools/rollback.js`).

**What the train does and does not settle**
- Two PRs that both bumped `CACHE` conflict on that one line. The train keeps the higher number. It does
  this only when `app/sw.js` is the only conflicted file and the `CACHE` line is the only conflict.
- Any other conflict aborts that merge and skips that PR, with the reason printed. Its own chat rebases
  it onto `main` for the next train. The train never guesses at a real conflict.
- A PR with no checks, a pending check, or a red check waits. No checks is not green.

`tools/train.js --self-test` (the `train` gate) stages each of these in a temp repo with real git, and runs
`--go` against a bare origin with a recording `gh`: the train lands as its own branch with a PR opened from it,
and origin's `main` does not move.

## Weekly: the app build (Thursdays, after that day's train is live)

The native app loads the live site, so most fixes reach phones on the daily train. The weekly build
carries native changes and keeps the store build fresh.

1. Confirm Thursday's train is live (`node tools/gates.js --live` green, live CACHE matches `main`).
2. `node tools/asc.js builds`: know the last build number before you make one.
3. **The matching web is live before the build.** A build that needs something new from the web (a field, an owner
   tag, a route) is uploaded only after that web is deployed. `bash tools/cap_ios_build.sh` enforces it with
   `tools/ios_live_web_check.sh`: the live files must be what `origin/main` builds to (`tools/built_file.js`), byte for byte, and this checkout's native code
   must put a signed-in family on the widget with them. Red means no upload. Run it by hand any time. Why: 2026.49.1
   needed an owner tag that no live page sent for eight days, so every widget and long-press stayed empty.
4. `bash tools/cap_ios_build.sh`. It stamps the CalVer `year.week.release` and runs
   `tools/ios_launch_smoke.sh` on the NEWEST iOS simulator before it archives, and stops on red.
   TestFlight 2026.46.1 crashed at launch on every iPhone because nothing had opened it on the newest iOS.
5. After the upload, `bash tools/ios_launch_smoke.sh` against the live site, and open the build from
   TestFlight on a real phone if one is at hand.
6. The Android build, then `node tools/android_parity_check.js`.
7. One line on `~/cubby-reports/BOARD.md`: version, build number, what it carries.

App Store submission stays the founder's call, every time.

## Parked: reloading an old page from the service worker (14 Dec 2026)

Idea: on `activate`, when the new worker replaces an older one, call `client.navigate()` on the open window, so a
build shows in the same open instead of the next cold start.

Parked, not shipped. It can throw away what a parent typed in the first seconds, and there is no real guard: the old
page has no code to say it is busy. The only limit possible from the worker is time (reload only if install took 4 s or
less). It also does nothing for an app left in memory. The case that hurt (a build that needed web that was not live)
is closed by the live-web gate above.

Proof, iOS 27 simulator, app's WKWebView, signed out, localhost (code seen on each open):

| run | first open after deploy | next open |
| --- | --- | --- |
| no change | old only | new |
| with the reload | old, then new | new |
| with the reload, 9 s install | old only | new |

A first ever install did not reload. If this is ever revived: do not await `navigate()` inside `activate`'s
`waitUntil` (this worker serves that navigation only once activated), and skip pages that already reload themselves
when idle.

## Later: take the Mac out of the loop

The browser gates run only on the Mac (the train's step 3). GitHub runners have Chrome. Moving those gates
into `gates.yml` as a sharded, required check (test-speed plan items 4-6) would let every PR prove itself fully
on GitHub, and step 3 could go. Delete step 3 only after `tree-complete` is required and has been green on
three PRs in a row.
