# Testing Cubby: gates, the push hook, CI, chaos, fuzz and the nightly run

A merge to `main` is a deploy, and `main` takes merges only through a PR whose required checks passed
(`gates`, `emulator`, `seo-guard`, `teach-guard`; strict, so the PR is up to date with `main` and its run
is a run of the tree that merges; enforce_admins). Everything below exists so that the PR asks the right
questions once, and so that the questions nobody thought to ask are asked every night by tools that throw
random, seeded, realistic trouble at the real app.

```
 edit ──► pre-commit (.githooks/pre-commit: SW bump, JS syntax, page SEO)
   │
 git push ──► pre-push (.githooks/pre-push), seconds, no gates
   │            1. a main ref (push, or delete)? → refused up front: open a PR (node tools/train.js --go)
   │            2. tools/change_test_check.js --stdin: product code changed with no test? → refused
   │               (unless a commit carries "Test-exempt: <why>")
   ▼
 GitHub Actions on the PR (.github/workflows/gates.yml, seo.yml, teach.yml), the one gating run
   gates (1/3 .. 3/3)     gates.js --no-browser --shard=i/3 --mutants: the Chrome-free tree gates; the legs
     │                    are the `gates-part` job
     └► gates             the same proof for that tier: the REQUIRED `gates` check is this aggregator
   tree (1/8 .. 8/8)      gates.js --shard=i/8 --mutants: the WHOLE tree tier, browser gates included, on Linux
     └► tree-complete     tools/shard.js --complete: every leg passed, every shard's results file is
                          there, and the union is exactly gates.js --list with the same flags (20 gates at least)
   emulator (1/6 .. 6/6)  gates.js --emulator-only --shard=i/6 --mutants, one VM each (Java 21, firebase-tools,
     │                    Chrome); the legs are the `emulator-shard` job
     └► emulator          the same proof for the emulator tier: the REQUIRED `emulator` check is this aggregator
   seo-guard, teach-guard
   (every mutation pass runs here, for now: plan item 14 is held on CI; see "Mutation passes")
   ▼
 merge = deploy. GitHub Actions on the push to main: only these, nothing that re-grades the tree
   live      production checks, after the deploy;  seo-guard's IndexNow ping
   ▼
 02:30 every night, from ~/cubby-ops/little-log-pwa (tools/nightly.sh, launchd com.cubby.nightly)
   gates --emulator --mutants (every mutation pass), 30 min of chaos, 5 min of each fuzzer
   → ~/cubby-reports/nightly-<date>.md, one line on ~/cubby-reports/BOARD.md, a notification if red or new
```

## The gate runner: tools/gates.js

| command | runs |
|---|---|
| `node tools/gates.js` | the tree tier: every gate that can judge this checkout (it serves THIS tree on its own port) |
| `node tools/gates.js --emulator` | the tree tier, then every Firestore emulator suite |
| `node tools/gates.js --emulator-only` | only the emulator suites (what CI's `emulator-shard` legs run, 6 ways; `emulator` aggregates them) |
| `node tools/gates.js --live` | also production; a production FAIL fails the run (GATES: FAIL (production only)) |
| `--only=a,b` | only gates whose name contains `a` or `b`, in BOTH tiers (`--emulator --only=household-guard`) |
| `--no-browser` | drop the tree gates that need Chrome (CI's `gates-part` legs, 3 ways; `gates` aggregates them) |
| `--browser-only` | only the tree gates that need Chrome (the complement of `--no-browser`; both together exit 2) |
| `--shard=i/N` | only shard `i` of `N` (1-based) of whatever the other flags chose, split longest first by `tools/gate-times.json` (`tools/shard.js`); a gate with no time counts 60 s. An invalid `i/N` exits 2 and runs nothing |
| `--list` | print the names the other flags choose (shard and mutation plan applied), one per line, then `# end of list: N gates`, and exit once that one write has left the process: no tree server, no gate. tree-complete (`shard.js --complete`) refuses a list without that last line, or whose N is not the number of names that came ("was cut short", `SHARDS: INCOMPLETE`) |
| `--record-times=<f>` | write the shard, the flags and each gate's verdict and time to `<f>` (JSON), however the run went |
| `--mutants` | every mutation pass (nightly, and every CI job for now). Without it, only the passes this change touched (below) |
| `--changed=<rev>` | the base the change is measured from (once item 14 is on CI: `HEAD^1`, `main` under the PR's merge commit); default: the merge-base with `origin/main` |

On CI (`CI` set) the runner refuses to start, exit 2, when there is no `~/Downloads`: the downloads guard would be
off without a word. Every gates.js job in gates.yml makes one first (`--self-test-downloads` stages the refusal).

**Where each check runs (28 Nov 2026).** The same suite used to run up to seven times per change, mostly on
the Mac: the branch push ran `--no-browser` (23 min), the PR's CI ran the identical command, the train ran
the full suite, the train's push ran `--no-browser` again, and the push to `main` re-ran `gates` and
`emulator` after Cloudflare had already deployed it. Now:
- **A branch push runs no gates.** The hook asks change-needs-test, then stops. It does not take the machine
  lock that `~/cubby-work/job.sh` suites hold for 15-45 min: the check is read-only with no ports, so a branch
  push never queues behind a suite (`test/push-lock.test.js`). A red result shows on the PR minutes later, and
  a red PR cannot merge (`test/prepush-tier.test.js`).
- **A push to `main` is refused by the hook up front.** GitHub refuses it anyway (required checks, strict),
  and the old hook found that out after 104-140 min of suite. `node tools/train.js --go` pushes
  `train/<stamp>` and opens its PR; that PR's CI is the train's run.
- **CI on a push to `main` runs only `live` and the IndexNow ping.** `tools/ci_tier_check.js` (gate
  `ci-tier`) reads the three workflows and fails if `gates`, `emulator`, the seo guard or `teach-guard`
  runs on that push, or if any required check stops running on a PR (it would never report). This is only
  safe while strict=true; re-check whenever protection changes:
  `gh api repos/zealthpatro/little-log-/branches/main/protection/required_status_checks --jq .strict`.
- **The emulator tier is required as its shards** (28 Nov 2026). The `emulator` context branch protection
  requires is now the aggregator of `emulator-shard`, the job once called `emulator-complete`. The single serial
  `emulator` job it replaced ran all 34 suites again, in one sequence on one machine, beside the shards that
  already ran them; protection did not change, because the context name did not. The aggregator's job id is
  the context, so it carries no `name:` (a name reports another context, and protection waits for `emulator`
  forever); `ci-tier` refuses one, refuses the old id, and refuses an `emulator` that runs gates.js itself
  instead of `shard.js --complete`. `gates` is not a duplicate of it: it is the Chrome-free tier.
- **`gates` is required as its 3 parts** (24 Dec 2026). As one job the Chrome-free tier took 22-36 min while
  every other leg ended at about 18, so each merge waited on it; about 25 of those minutes were four gates
  (`admin-access-log`, `admin-screens`, `brand-py`, `usage-erasure-mut`). `gates-part` now runs it in 3 parts
  (each 6.9-12.5 min on the times of four PR runs that day; 2 parts would have reached 18.3), and `gates`, the
  required context, is their aggregator, held by `ci-tier` to the same rules as `emulator`. No gate was
  removed, shortened or given a longer limit. No gate in the tier needs another to have run first.
- **The browser tier runs on CI, not yet as a required check** (test-speed plan items 4-7, 28 Nov 2026).
  The `tree` matrix runs the whole tree tier in 8 shards on Linux (`CHROME_PATH=/usr/bin/google-chrome`,
  `TZ=Asia/Dubai`, puppeteer-core@25.2.1, a `~/Downloads` so the downloads guard is on), and the emulator
  tier runs in 6 (`emulator-shard`; 4 until Dec 2026, when PR #92's suites filled them to GitHub's 45 minutes;
  the plan for 4, 5 and 6 is in the comment above that job in gates.yml). Neither matrix is what protection
  requires: `emulator` (the shard aggregator) is, and `tree-complete` is to be, because a leg that is skipped,
  cancelled or refused never fails by itself. Each aggregator runs `always()`, reads the matrix result, demands
  one results file per shard and compares the union with `gates.js --list` run with the legs' own flags, each
  gate exactly once.
  `ci-tier` holds the workflow to all of that; `shard` stages each way the split or the proof can go wrong.
  `ci-tier` also pins each gates.js job's tier exactly (`TIER` in `tools/ci_tier_check.js`: `--only=type` on
  the legs and their check together, or `--no-browser` for `--emulator-only` on both, agreed with itself and
  was green), and refuses anything that turns a failure into a pass on the five jobs or the step doing their work:
  `continue-on-error`, a step `if:`, `shell:`, `defaults:`, or any text before or after the one command.
  `shard.js --complete` refuses a list of fewer than 20 gates (a filter that leaves nothing was COMPLETE),
  and a list cut on its way to it (no `# end of list: N gates` line, or N not the names that came): on PR #82
  (15 Dec 2026) it read 171 of 236 names, exit 0, and blamed the shards for the other 65.
  The switch for the tree tier, once three PRs in a row are green on it (the founder runs it; `strict` and
  `enforce_admins` are untouched; `emulator` already is the emulator tier's aggregator, so it stays as it is):

  ```
  gh api -X PATCH repos/zealthpatro/little-log-/branches/main/protection/required_status_checks --input - <<'JSON'
  {"strict":true,"checks":[{"context":"gates","app_id":15368},{"context":"emulator","app_id":15368},{"context":"seo-guard","app_id":15368},{"context":"teach-guard","app_id":15368},{"context":"tree-complete","app_id":15368}]}
  JSON
  ```

  Until then the train's manual full run (docs/RELEASE-TRAIN.md) stays the browser tier's only enforced net.
- **Shard times** live in `tools/gate-times.json`: CI's longest time in ten PR runs of 15 Dec 2026 for each
  of the 283 gates those runs ran, the Mac's for the three new gates in none of them (`gate-limit`,
  `close-server`, `node-parity`; `gate-limit` runs on a `limitS` of 600 s until CI has timed it, since CI ran
  10 of 13 Chrome-free self-tests over 1.25x slower than the Mac, one 4.31x), and none for the five live gates
  (`_source` in the file says which). Refresh from CI's results
  with `node tools/shard.js --times-from=<shard-*.json,...>` (the `tree-shard-*` artifacts), or from CI runs'
  logs as text (`gh run view <run> --log > run-<run>.log` for each, then `--times-from=run-1.log,run-2.log,...`):
  it reads the runner's own result lines, a name of 18 or more glued to its verdict included, and keeps a gate's
  longer time when a log holds it twice. It rebuilds the whole file from the files given, in order, a later file
  winning per gate, so to add to it, give a file of the current times (`<seconds> <name>` lines) first. Between
  runner logs the longest time wins instead: a gate several runs' logs hold gets the longest of their times
  whatever order they are named in (`next-account-cache-mut` took 351-878 s across those ten). A stale time can
  never drop a gate, but it unbalances the shards, and it sets the gate's time limit (4x it, below): a time far
  under CI's can end a healthy gate.

**Mutation passes: nightly every one, on a PR only what it touched** (the founder's call, 28 Nov 2026), **held
on CI for now.** Every CI job passes `--mutants`, and `ci-tier` fails the workflow if one does not. The PR half
is only safe once (a) branch protection requires `tree-complete` (the command above; it already requires
`emulator`, the shard aggregator),
and (b) plan item 15 traces each pass's inputs instead of the hand-declared lists below. Turning it on before
both would leave chaos, fuzz-rules, the usage and admin self-tests, usage-tracker(-emu) and usage-d1 with the
nightly run as their only net on any PR that misses a declared input. The switch, once (a) and (b) hold, is
`--mutants` to `--changed=HEAD^1` in gates.yml and in `TIER` together. Locally, a run without `--mutants`
already selects. A mutation pass breaks the code in a temp copy and requires the suite to go red; it proves the suite can still
see. In `tools/gates.js` such a gate carries `mut: [inputs]` (a trailing `/` is a directory), and
`mutOnly: true` when the gate is nothing but mutants. `tools/mut_select.js` decides per run:
- runs: `--mutants`; or the gate is new, or its entry line changed; or a changed file is one of its inputs;
  or the change set is unknown (no base, git fails), the runner part of `tools/gates.js` changed, or
  `tools/mut_select.js` changed: then every pass runs. Unknown never means skip.
- off: a suite + mutants gate runs as its suite alone (`--self-test` dropped); a `mutOnly` gate does not run.
  The run prints which passes are off.
Today: usage-ingest-mut, usage-route-mut, usage-erasure-mut, the seven admin gates, usage-tracker,
fuzz-rules, chaos, usage-tracker-emu, usage-d1, rules-ceiling-mut and rules-equivalence-mut. The inputs are declared by hand,
wide on purpose, until the
traced input sets of plan item 15 exist; `mut-select`'s self-test reads each gate's script, follows its
relative requires, and fails any repo path they name that the inputs leave out (it found
`docs/ADMIN-DEPLOY.md` and `firebase.json` missing on its first run). A missed input means a loosened
assertion is found by the nightly run, within 24 hours, instead of before merge.
`test/mutants-tier.test.js` (gate `mutants-tier`) proves it through a real runner in a throwaway repo, and that
`tools/nightly.sh` passes `--mutants`.

**The tree server is THIS tree's, or the run refuses.** On 16 Nov 2026 a run graded another checkout while
its banner said it served this one: another session's orphaned `serve.js` held `[::]:7739`, the port check
asked only `127.0.0.1` (macOS lets a socket bind there beside a wildcard listener), this run's own `serve.js`
died on `EADDRINUSE` unseen, and the orphan answered every gate. Now a port is free only if a test bind
succeeds at the wildcard address, `0.0.0.0`, `127.0.0.1` and `::1` alike (on macOS each of the four is the
only one that sees one kind of listener: an IPv6-only wildcard, `0.0.0.0`, `127.0.0.1`, `::1`); the run waits
for its own `serve.js` to say it is listening, then fetches `app/index.html`, `app/store-firebase.js` and
`app/sw.js` from it and compares them byte for byte with the tree (a file the tree lacks must be a 404), and
refuses before any gate if any of that fails. If the server exits during the run no further gate starts, and
after the last gate it must still be up and serving those bytes (`served-tree` FAIL otherwise): a stranger that
takes `127.0.0.1` at the run's port mid-run (macOS lets that bind sit beside the run's wildcard `serve.js`, and
`127.0.0.1` is what the gates ask) answers every gate after it, and that last check is what sees it. The banner
names the server's pid. A browser gate grades the URL it is given. The two tree gates that start their own
emulator, `test/preg-tick-race.test.js` and `test/two-caregiver-journey.test.js`, used to ignore it and drive
whatever answered `localhost:8097` and `localhost:8380`; through `test/helpers/tree-base.js` they now take the
runner's URL (alone, they serve this tree themselves on a port from `--free-ports`, as every port they bind
is), and ask `--served-is-this-tree` before they grade anything.

**The tree server never outlives its run.** The orphans on 7729 and 7739 were `node tools/serve.js`, by the
relative path the runner of 72d7c68f used, with PPID 1: a runner ended by a signal left its server listening
for good. Now `serve.js` runs inside a small wrapper that exits when its stdin closes, and that stdin is a pipe
only the runner holds, which the OS closes however the runner ends, a SIGKILL included. A SIGTERM, SIGHUP or
SIGALRM also ends the gate running then: the runner SIGKILLs its process group and every process under it as it
exits (since Dec 2026; before that it passed the signal on, SIGALRM as a SIGTERM). SIGALRM is what
`tools/nightly.sh`'s watchdog (`perl -e 'alarm ...; exec'`) sends a step that runs out of time, and before
this it left the night's `serve.js` and the running gate behind (seen 16 Nov 2026: `*:7879` held with PPID 1
after the alarm). The runner still exits 142 then, which `tools/nightly_report.js` reads as the watchdog.
`tools/nightly.sh` takes its ports from the same picker (`node tools/gates.js --free-ports=N`) and runs its
notes check only if `node tools/gates.js --served-is-this-tree=<url>` says yes. `tree-server`
(`--self-test-tree-server`) stages each case against a real runner in a temp tree.

**Every gate has a time limit (Dec 2026).** PR #90's tree shard 8/8 hit CI's 45-minute job timeout twice,
inside one gate, and printed nothing: on Node 24 and older `server.close()` waits for an idle socket Chrome
opened and never used. Now each gate, tree, emulator and live alike, gets `max(180 s, 4 x its seconds in
tools/gate-times.json)`, at most 1200 s but never under 1.5 x its own time (a gate CI already times near the cap is slow, not stuck: PR #92 records `next-account-cache-mut2` at 1320.6 s), or 600 s when the file has no time for it (5 of the 291 gates, all
live: the file holds CI's longest time in ten PR runs of 15 Dec 2026 for each of the 283 gates those runs ran,
and the Mac's for three new gates in none of them; the header of every run names any gate with no time, so a new one is
seen running on the 600 s); a gate's own `limitS` overrides (still capped). A gate that runs out is
killed: every process under it is found by walking parent pids before any signal, then its process group (it
leads one of its own) and those processes get SIGTERM, and SIGKILL 5 s later. So Chrome and Java, which
puppeteer and firebase-tools start in process groups of their own, are reached even when their parent's
SIGTERM handler is stuck. It FAILS, even if it caught the SIGTERM and exited 0, on a line that names its limit
and shows its last non-empty output line. If it had already exited and something it started outside its group
still holds its output, the line says so, and the runner waits for that output 5 s after the SIGKILL, no longer
(that process is left running). `--record-times` writes it as failed (`outOfTime: true`) with its time, and
the run goes on to the next gate. `tools/shard.js --times-from` skips an out-of-time result: its time is the
limit and the grace, and read as the gate's time it would make the next limit about four times as long. The FAIL line prints
as the gate ends, so even a job GitHub kills later has named the gate. The numbers are CI's own, but for the
Mac's three above (the comment above `LIMIT_FLOOR_S` in `tools/gates.js`): by `gate-times.json` a tree shard
plans 17.3 min and an emulator shard 14.6 (6 shards since PR #104; 19.8 in 4); one gate run out to its limit, with
60 s of setup, ends the worst job at 33.0 of its 45 minutes (a tree shard; the worst emulator shard 28.7 of its 60,
`chaos` at the 1200 s cap for its 313 s).
The longest gates, `next-account-cache-mut` and `usage-tracker-emu`, took 878 s and 750 s on CI (0.73 and 0.63 of the cap;
`usage-tracker-emu` took 872.8 s on the Mac on 29 Nov). A `gates-part` leg plans 14.9 min and, with `brand-py` run out to its limit, ends under 36
of its 45 minutes. Before the
refresh, 62 times in the file were more than 1.25x under CI's (`home-same` 206 s for 349), and `ios-signin` and
`invite-consent` had been 3-4x under until they took CI's times; refresh it from CI's results, never from an old
Mac run, or limits shrink below what CI needs. A process collected under a gate at its limit is SIGKILLed
5 s later (10 s if the runner exits in the drain); if it ended in between and its pid went to a new process,
that one is killed. Accepted: macOS and Linux hand pids out in turn, so one comes back only after the counter
wraps (99,999 on macOS). With a session of its own a gate no longer hears Ctrl-C,
so as the runner exits on a SIGINT, SIGTERM, SIGHUP or SIGALRM (or an error, any end it can catch) it SIGKILLs
the running gate's process group and every process under it. A SIGKILL cannot be caught: one sent to the
runner's process group (`kill -9 -<pgid>`) ends the runner and its tree server (tethered, above) but no longer
reaches the running gate, which can run on with PPID 1 and no limit. Stop a run with a SIGTERM instead, or
SIGKILL the gate's group too (`kill -9 -<gate pid>`: a gate's pid is its group's id). `gate-limit`
(`--self-test-gate-limit`) stages each of these but the uncatchable SIGKILL.

**The emulator tier picks its own ports.** Each suite gets seven ports nothing is listening on
(Firestore, Auth, web, static, hub, logging, websocket). A plain `emu` suite runs inside
`firebase emulators:exec` with a temp `firebase.json` naming them; a self-hosting suite gets them as
`FS_PORT AUTH_PORT WEB_PORT STATIC_PORT HUB_PORT LOG_PORT WS_PORT`. It used to bind the 8080 default,
which on this Mac is usually another session's server. `EMU_PORT_RANGE=7601-7639` confines the picks
to a band. The CLI is `test/node_modules/.bin/firebase`, so nothing is fetched at push time. Every
emulator suite needs `JAVA_HOME` (or java on PATH) and `test/node_modules`. The tree server takes its
port from the top of the same band when one is set.

**The Firebase CLI's usage stats are off in every gate.** The runner gives each gate a config folder of its own
(`XDG_CONFIG_HOME`) that says so, and links the rest of yours through; your own CLI setting is never read or
written. With them on, a slow answer from Google turned four green emulator suites red (23 Dec 2026). The CLI's
exit code still counts. `cli-stats` stages it: a stats host that never answers, a suite that fails, an emulator that
cannot start.

**The tree tier needs no java.** A gate that starts a Firestore emulator belongs in the emulator tier,
however it starts it. The usage tracker is split that way: `usage-tracker` (tree tier, S0-S19 with S8b,
and their mutants) needs only Chrome, and `usage-tracker-emu` (`tools/usage_tracker_check.js <url> --emulator
--self-test`, S20-S24 and their mutants) runs the app's real sync layer on a Firestore emulator it starts
from the jar firebase-tools caches in `~/.cache/firebase/emulators` (or `$FIRESTORE_EMULATOR_JAR`), on the
`FS_PORT`/`WS_PORT` it is handed. S20-S22 run it with open rules; S23, S23b and S24 put this tree's own
`firestore.rules` in force for their run (the page's Firestore calls carry her identity as an emulator mock
token), because what they prove turns on the rule that a family refuses the read of someone who has left it:
the household listener losing her after a deletion stopped at the login (S23b), and a leave whose answer was
lost, which Firestore runs again and the rules then refuse (S24). A fresh machine gets that jar from any CLI-run suite (`rules` runs first in
a full emulator run; alone: `node tools/gates.js --emulator-only --only=rules`). A `self` suite that names
`'url'` gets the tree server's address, as a tree gate does. Proof that the tree tier stays java-free:
`env -u JAVA_HOME PATH=<a dir with only node>:/bin FIRESTORE_EMULATOR_JAR=/nonexistent node tools/gates.js --only=usage-tracker`
passes.

**Which push runs which half of account deletion.** The emulator tier runs before a push only when the range
touches its triggers (the diagram above), so a push that changes only `app/index.html` or `app/cubby-track.js`
runs the tree tier. Each half is placed so that push still meets it: what the app SAYS when a deletion stops
(`doDeleteAccount`'s message for every stage, S8b) and every mutant of `app/cubby-track.js` are judged in the
tree tier; how far a deletion really got (the stage `app/store-firebase.js` stamps) and the end-to-end paths
(S21-S24) are judged in the emulator tier, which any push touching `app/store-firebase.js`, `tools/gates.js` or
`tools/usage_tracker_check.js` runs. What is left to CI's `emulator` job alone, after the deploy: an
`app/index.html` change that breaks deletion only in a way the real sync layer shows, with the message table
intact.

**The usage SQL runs on the real D1 too.** Every usage test drives D1 through the node:sqlite shim
(`workers/admin/dev/d1-sqlite.mjs`). `usage-d1` (`test/usage-d1-engine.test.js`, emulator tier) runs the same
code on workerd's own D1 through Miniflare, locally and offline, and compares every answer with the shim's.
Offline is enforced: Miniflare starts with `cf: false` (without it, it fetches `workers.cloudflare.com/cf.json`,
this machine's city, postcode and coordinates, and caches it under the working directory), and the thread
that runs it refuses and records every socket beyond loopback, so any attempt fails the gate and none leaves
the machine. A SIGTERM, SIGINT, SIGHUP or SIGALRM (nightly.sh's watchdog) sent to a process holding a D1
stops its workerd before the process dies of it (Node gives the worker thread that owns Miniflare no signals,
so a SIGTERM used to leave workerd running with PPID 1, holding its port); section 0 checks all four on every
run. A signal the harness does not catch still leaves workerd running: a SIGKILL cannot be caught, and a
SIGQUIT is not (measured 16 Nov 2026). The `--hold` child section 0 starts for those checks is
tied to the test by its stdin, a pipe only the test holds: it exits, disposing its workerd, however the test
ends, so a signal passed on by the runner between that child's start and the check's own signal no longer
strands it (section 0 SIGKILLs a parent to check this).
Any test written against the shim runs on D1 unchanged with `CUBBY_D1_ENGINE=miniflare` (add
`CUBBY_D1_SHADOW=1` to have every statement checked against node:sqlite as well). What D1 does that the shim
does not, each measured there on 16 Nov 2026 (miniflare 5.20261113.0-beta, workerd 1.20261113.1): it refuses
`BEGIN` and `SAVEPOINT`, a bound `undefined` (the shim stores NULL), more than 100 bound parameters (the shim
takes over 30,000), a compound `SELECT` of more than 5 terms (`orphanSweep`'s `UNION` has 4) and a `LIKE`
pattern over 50 bytes (retention's journey patterns are 18 at most); its `meta.changes` counts the rows a
trigger wrote too; and its `rows_written` bills an insert one
row per index entry (13 for a stored event, as `wrangler.toml` states) but a delete one row, whatever the
indexes. Miniflare is pinned in `workers/admin/dev/d1-miniflare.mjs`; it is found in `tools/node_modules`
(CI installs it there), in npx's cache, or at `MINIFLARE_PATH`, and the gate fails, never skips, without it.
`MINIFLARE_PATH` is held to the same pin; `MINIFLARE_ANY_VERSION=1` runs another build on purpose, and such a
run cannot pass. A push that changes only `wrangler.toml` or `schema/usage.sql` runs the emulator tier, so
`usage-d1`'s checks of the meter sentence and the rows an event bills run before that push deploys.

**A deletion that stops at the login signs her out (16 Nov 2026).** By then she has left her family, her private
records are gone and her usage purge is asked; only the login is left. Kept signed in, she was left on this
phone's copy of the family she had left, where anything she logged was refused, and the same-page retry needed a
ledger of what earlier attempts had done. Now the stop signs her out, the sign-in screen says "Sign in again, then
delete it to finish", and every retry is one path: a fresh sign-in, a new Cubby of her own (her user record went in
step 3, so she has no family to come back to), then a deletion that finishes. S23 drives that path end to end under
the real rules, and `chaos --self-test` drives it on the real Firebase SDK and Auth emulator, with a reload after the
stop; S23b the stop landing inside the household listener's re-check; S22 the stop's message and, with a
stand-in Capacitor, the iPhone app's own Apple sheet at the door; S21(b) a sign-out that fails, where the tracker
stays silent until she signs out herself. A leave refused every round is asked of the server once more: a family
that refuses her read means she is already out (her own leave landed and only its answer was lost, or an owner
removed her meanwhile), so her own records there go and the deletion carries on (S24). Nothing of the family she
left travels into her next Cubby: not its entries, not its name (in memory, on the server, or in Family & sharing),
not its Pro taste counts; only her units (S23).

**A deletion that finishes ends on the goodbye (16 Nov 2026).** Firebase's `user.delete()` signs her out as it
deletes the login, so the sign-in screen (z-index 99999) is up before `doDeleteAccount` draws the goodbye. From
July to November 2026 the goodbye sat at 4000, under it: every family that deleted saw a plain sign-in screen with
no word that the account had gone. The tracker's stand-in now signs her out on a delete as Firebase does, and
S8b, S22, S23, S23b and S24 read the element at the centre of the screen, which must be the goodbye; `chaos
--self-test` reads the same on the real SDK and Auth emulator. Her other phone, still signed in when she leaves
the family, writes her pointer (`showAccessLost`) as an update, which Firestore refuses for a user record that
is not there, so an account deleted on one phone stays deleted from the other; chaos drives that with Olive on
two phones, and checks that a removed member's own record says she has no family.

**No gate inherits the hook's repository.** Inside a hook git exports `GIT_DIR`, and from a linked
worktree it names the SHARED repository. A gate that builds a throwaway repo with plain `git init`,
`git config` or `git reset --hard` then rewrites the real one (`core.bare`, `core.hooksPath`,
`user.email`, branch heads) for every worktree at once. `run()` drops `GIT_DIR`, `GIT_WORK_TREE`,
`GIT_INDEX_FILE`, `GIT_COMMON_DIR`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES` and
`GIT_PREFIX` from every child, and any test that makes a temp repo deletes `GIT_*` from its own
environment before its first git call. `test/prepush-worktree.test.js` pushes from a real linked
worktree through the real hook (which runs no gates now) and, through a two-line test hook that adds
`gates.js --no-browser` after it, through the runner too, and compares the shared repository byte for byte.

## Adding a test so the wiring gate is happy

`tools/test_wiring_check.js` (gate `test-wiring`) fails any of these that nothing runs:
`test/*.js`, `tools/*_check.js`, `tools/*_gate.js`, `tools/*_test.js`, and four Mac-only native shapes:
`tools/*_check.sh`, `tools/*_smoke.sh`, `native-ios/Tests/*Tests.swift` and
`native-android/app/src/test/java/com/littlecubby/app/widget/*Test.kt`.

1. Make it exit non-zero on failure and print one summary line (`NAME: PASS` / `NAME: FAIL`).
2. Watch it fail once: break the product on purpose, or give it a `--self-test` that plants the bug.
   A test that can only report an absence needs that companion.
3. Wire it in `tools/gates.js`:
   - tree tier: `{ name: 'my-thing', cmd: ['node', 'test/my-thing.test.js', 'url'] }` (`'url'` becomes
     the local server's address; leave it out if the test needs no server)
   - emulator tier, inside an emulator: `{ name: 'my-rules', emu: 'node my-rules.test.js' }` (runs from
     `test/`, reads `FIRESTORE_EMULATOR_HOST`)
   - emulator tier, self-hosting: `{ name: 'my-flow', self: ['node', 'test/my-flow.test.js'] }`; read the
     ports from the environment (`Number(process.env.FS_PORT) || <default>`) and launch Chrome with
     `downloadBehavior` from `tools/gate_downloads.js` (every browser AND every `createBrowserContext`).
     Add `'url'` to the command to be given the tree server instead of serving the app yourself.
   - anything that needs java or an emulator goes in the emulator tier, never the tree tier: CI's `gates`
     job has no java
   - a gate whose `--self-test` is a mutation pass gets `mut: [what it reads]` (see "Mutation passes";
     `mut-select` names any path its file reads that the list leaves out)
   - anything that waits for "the server answered", or reads what another page of the app wrote: stage a second
     tab of the same profile too (`ctx.newPage()` twice in one context), opened after the first has loaded.
     Two tabs of one browser are a surface of their own (`test/second-tab-emulator.test.js` is the pattern)
     Anything that starts, drops or restarts listeners is run with the server's bytes late on the wire and the page's
     processor slowed (`test/member-list-emulator.test.js`, the small proxy): held back inside the page, the order can go wrong.
     An act made of several writes is tested offline with Cubby closed before any answer, then opened again
     (`test/close-offline-emulator.test.js` is the pattern): a write that waited for an answer was never made.
4. Only if it truly cannot run there, add it to `ALLOW` in `tools/test_wiring_check.js` with a reason a
   stranger can check, and `ranBy:` the file that does run it. Today that list is six files: two
   production-only checks, the Android parity check (red by design until Android lands), the real push
   sender, `tools/noteshome_test.js` (red for a product reason since 552f36fb; `tools/nightly.sh`
   runs it every night and the report says when it passes, so it can be wired), and
   `tools/ios_launch_smoke.sh` (needs Xcode and a simulator; `tools/cap_ios_build.sh` runs it).
   `tools/ios_real_path_proof.sh` is excused the same way and is run by hand, before a build that touches
   the widget, the long-press menu or what the web sends them: it builds a throwaway Release app for the
   iOS 27 simulator with no DEBUG fixtures, signs into the Auth and Firestore emulators and reads the App
   Group and SpringBoard's menu (`--web-root <checkout>` grades another web tree, `--self-test` first;
   `--hold <minutes>` keeps it up so a person can add the widget and tap it).
   A Mac-only file (a `*_check.sh`, `*_smoke.sh` or `*_proof.sh` gate, an XCTest file, a Kotlin widget test) is
   always excused this way, with `ranBy:` the script that runs it, and that script must name the file.

## A broken copy that never ran

A test that answers `/app/store-firebase.js` with a broken copy, then opens the app again in the same browser, can be
handed the real file: the app's service worker answers from its own cache and never asks the test. Found 24 Dec 2026,
when a mutant had been grading the unbroken app since 4 Dec. So:

1. Call `page.setBypassServiceWorker(true)` before `setRequestInterception(true)`, on every page.
2. Prove which copy is running: add a marker to the copy you serve, read it back on the page, and throw if it is
   missing. Throw, never a failed row: a mutant run counts a failed row as the red it wanted.
3. Reach the guard. With the right copy running, that mutant still passed, because the section never edited the
   record that had changed elsewhere.

`tools/swapped_copy_check.js` (gate `swapped-copy`) enforces the first. It reads text, one verdict per file.

## When a push is refused

- `product code changed and no test or gate did`: product code is `app/**/*.js`, `app/**/*.html`,
  `worker.js`, `workers/**`, `firestore.rules`, `storage.rules`, `native-ios/**`, `native-android/**`.
  Change or add the test that proves the change (`test/**`, `tools/*check*`, `tools/*gate*`,
  `tools/*_test.js`, `tools/chaos*.js`, `tools/fuzz_*.js`, `native-ios/Tests/**`,
  `native-android/app/src/test/**`), or add a trailer to one commit in the range, which every push then prints:

      Test-exempt: copy-only change to the privacy page, no behaviour

  By hand: `node tools/change_test_check.js origin/main..HEAD`. A new branch is judged from its
  merge-base with `origin/main`.
- `This push targets main`: main takes merges only through a PR with green checks. Push your branch and
  `gh pr create --base main`; the daily train is `node tools/train.js --go`. `--no-verify` does not help:
  GitHub refuses the push itself.
- `Waiting for another push on this machine to finish`: another push holds the lock; its holder is named. A
  holder whose pid is gone is taken over by itself.
- A gate failed on the PR: fix it on the branch and push again. Nothing gates a branch push locally any more;
  run what you touched first with `node tools/gates.js --only=<name>`.

## Chaos: tools/chaos.js

Seeded family sessions against the real app, the real `firestore.rules`, and the Firestore and Auth
emulators: Olive (owner), sometimes her second phone, newcomers who join by link or answer an email
invite. Then a seeded mix of feeds, sleeps, nappies, edits and deletes, medicines and milestones, the
sleep timer, going offline, a reload in the middle of a save, a phone whose clock is hours or days out,
two phones inside one 350 ms window, the owner removing someone, a member deleting her account, and a
tab at 320 px.

Invariants, after every step: no page error or unhandled rejection; no permission-denied for a legitimate
action; no loading overlay up more than 12 s online; nothing a person can pan sideways at 320 px (the
document only counts when its overflow is not clipped, which Cubby's `body{overflow:hidden}` does, and
`#scroll` counts unless it clips). At every checkpoint: every acknowledged edit is on the server and on
every member's phone (entries, the baby, medicines, milestones, the sleep timer keyed on that baby);
nothing one member wrote is lost by another's save; a removed member can read nothing, and her own user record
says she has no family and remembers the one she lost. A member whose account deletion resolved (through the
app's own Delete) is no longer in the family on the server, sees the goodbye (the element at the centre of her
screen), and her user record is gone, and stays gone once her other phones have reacted.

The boot adds the baby and waits until the server holds it before Olive names herself; one boot in five
names her inside the same 350 ms window instead (`rushName`), so that order is exercised too and a
missing baby is reported as itself. Each phone's colour scheme is seeded (one in four dark, which turns
on the night theme), so a replay is the same whatever this Mac's own appearance is at that hour.

```
node tools/chaos.js --seed=20261113 --minutes=20      # hunt (needs JAVA_HOME, test/ and tools/node_modules)
node tools/chaos.js --replay=chaos-failures/<seed>.json   # reproduce one saved failure
node tools/chaos.js --self-test                        # gate: planted lost write must be caught
```

A failing session is re-run three more times and every new signature is counted in each re-run: seen
again in 2 of 3 it is **real**, and the session's earliest real violation is shrunk (delta debugging,
keeping each action's prerequisites) to the shortest list that still breaks the same invariant. Each is
saved as `chaos-failures/<seed>.json` with a one-line repro; otherwise it is **flaky** with its count,
or **unchecked** if the re-run budget (box + 15 min) ran out. A signature is what broke, not who it
happened to: names, ids and numbers are folded out, so the same broken invariant seen on another phone in
a re-run is one finding. Race gaps are seeded, so a replay races the same way.
`CHAOS_DEBUG=1` with `--replay` prints what the server and each phone hold at a failed checkpoint. `chaos-failures/` is gitignored and assetsignored: the repo is public. The generator promises
that between two checkpoints an item is touched only by the phone that made it; the self-test counts
that over 400 seeds, and against a generator with the lock removed, which must break it.

**To reproduce a chaos failure:** run the printed `--replay=` command on a checkout at the same commit.
It exits 1 `REPRODUCED` (the saved signature broke again), 2 `OTHER VIOLATIONS` (something else broke:
still a failed replay, never clean) or 0 `CLEAN`, and its last line is always `REPLAY: REPRODUCED|OTHER|CLEAN`.
The JSON is a plain action list; delete actions by hand to narrow it further. App bugs it finds are
reported, never fixed inside the harness.

## Fuzzing the Worker: tools/fuzz_worker.js

Loads the real `worker.js` in node (D1 is real SQLite, Firestore, Google and Resend are in-process
stubs, nothing leaves the process) and throws seeded malformed requests at every route: odd methods,
missing, huge, nested or broken JSON, values of the wrong type (an object where a string belongs, and
objects whose `toString` is not a function, which even `String()` cannot convert), bad headers and
Origins, unicode, long paths, injected upstream failures. Invariants: never throws out of the handler; never a 5xx except the declared `server_config`,
`db_error`, `store_failed` (and upstream codes only when an upstream failure was injected, and the
canary's own 503); never reflects input into HTML or an email unescaped; a limiter's "no" is a 429.

```
node tools/fuzz_worker.js --seed=N --seconds=300 --out=DIR
node tools/fuzz_worker.js --replay=DIR/fuzz-worker-<seed>-<id>.request.json
node tools/fuzz_worker.js --self-test --seconds=20     # gate: three planted bugs must all be found
```

In the gate, an HTML reflection always blocks; any other finding blocks only if it is not on
`~/cubby-reports/known-findings.json` (kept by the nightly run, outside the repo).

## Fuzzing the rules: tools/fuzz_rules.js

Every role (owner, co-owner, caregiver, removed member, invitee with a proven and an unproven
address, a stranger with a live link, anonymous) against every collection in `firestore.rules`, on the
emulator, each op on a freshly seeded household. Judged by an explicit allow-list model written from the
rules' intent (`test/rules-test.js`, `test/household-guard.test.js`), not transcribed from the rules.
Every collection is asked for a single read AND a list, by every role: household photos (members only),
member addresses (owners list them, nobody else), notes (only the filtered lists the app makes), every
deny-all collection, and a collection-group query over photos, events, notes, addresses and maternal
health, which nothing may run. A list is its own question: a planted photo hole that let any signed-in
account read every family's photos passed as AGREE over 3232 ops before the photo templates existed.

```
node tools/fuzz_rules.js --seed=N --seconds=300 --out=DIR
node tools/fuzz_rules.js --seed=N --op=K       # replay one op; prints the request and AGREES/DISAGREES
node tools/fuzz_rules.js --self-test           # gate: four planted rule bugs caught, real rules agree
```

A disagreement is either a rules bug or a model that no longer states the intent. Either way the
report names the op and the role; decide which, and fix that one.

## The rules ceiling: test/rules-ceiling-emulator.test.js

Firestore refuses any rules decision that evaluates more than 1000 expressions, whatever the data. Gates
`rules-ceiling` (the suite) and `rules-ceiling-mut` (its mutants), emulator tier, one emulator each.

- **What it measures.** For each of the 36 legitimate household write paths (the joins by link and by email
  invite, with what else the joiner holds; caregiver and owner saves; leaving; the per-family invite; the
  household create), headroom K: how many always-true filler terms (about 6 expressions each) still fit in
  front of the deciding rule, on a scratch copy of this tree's `firestore.rules` with line numbers unchanged.
  used ≈ 1001 − 6K, margin = 1000 / used. Each write is the one the app sends, batch and all, on the
  largest plausible family (30 members, a 450 KB blob). K is measured exactly every run, starting at the pin.
- **Prints every run:** a table of path, accepting branch, pin, K, used, margin and verdict; the worst path;
  how many paths are under the 2x bar (K ≥ 84, printed, not gated).
- **Red:** calibration moved (a filler-only rule must pass at 167 terms and hit the ceiling at 168); a
  legitimate write refused; an unsound edge (refused one term past K for a reason other than the ceiling,
  or passing more filler than the filler-only rule holds); **ratchet**, any path more than 3 terms below its
  pin; **hard floor**, any path under `HARD_FLOOR` (1.5x, K ≥ 56), whatever the pins say; a removed
  member's write passing (her save, her profile, her spent link); K on a 2-member or a 2000-member family
  differing from the plausible maximum; **raise the pin**, any path more than 3 terms above its pin; the
  per-commit note not measured (a claim or pointer anchor that misses, or an edge there that is not the
  ceiling); a pin with no path, or a path with no pin.
- **`HARD_FLOOR`** is one named constant, 1.5x since the founder-approved reorder of the join doors (19 Dec
  2026). Before it the worst path (a link join by someone who also held both email invites, K 55) was at
  1.49-1.50x and the floor was 1.4x. After it every join is K 93-97 (2.26-2.39x), whatever the joiner holds,
  and every other path is where it was, within a term.
- **Per write, not per commit.** The emulator gives each write of a commit its own 1000. Firebase documents
  the limit per request; if production counts a whole commit as one, a link join also pays for its batch's
  link claim and user pointer: about 1.73x whatever she holds (1.42x with nothing held, 1.18x at worst, before
  the reorder). That cannot be proven locally, so the gate prints it (measured the same way, from the claim
  and pointer rules) and does not gate the numbers. It does gate that they were measured: an anchor that misses is red, never old figures.
- **A pin moved.** A rise of 1 to 3 terms prints a tighten line; more is red: raise the pin in the change that
  made the room, or it drains back to the old pin unseen. A fall of 1 to 3 terms prints an eroded line; more is
  red: make the rules cheaper or, if the cost is wanted, lower the pin in that same change and say why in its
  commit. The floor holds whatever the pins say. A red calibration means the emulator counts differently:
  re-measure every pin before trusting the gate again.
- **The emulator.** The jar firebase-tools in `test/node_modules` pins (1.19.8, what CI fetches), from its
  cache (`FIREBASE_EMULATORS_PATH`, else `~/.cache/firebase/emulators`). If that version is not cached, the
  highest there, and the run says so. `FIRESTORE_EMULATOR_JAR` overrides both.

```
node test/rules-ceiling-emulator.test.js                      # the gate, about a minute
node test/rules-ceiling-emulator.test.js --self-test          # thirteen mutants, each its own assertion
RULES_FILE=<staged copy> node test/rules-ceiling-emulator.test.js   # grade another rules file
```

## Rules equivalence: test/rules-equivalence-emulator.test.js

For a rules change that means to change no answer (the 19 Dec 2026 reorder of the join doors, made to win room
under the ceiling above). Two rules files, one Firestore emulator, every request asked of both:

- **The suites.** Every `emu:` rules suite in `tools/gates.js` that uses `@firebase/rules-unit-testing` and reads
  `../firestore.rules` (ten today), run unchanged with `test/helpers/rules-outcome-hook.js` preloaded. The hook
  serves the suite's read of `firestore.rules` from the file under test and logs every `assertSucceeds` and
  `assertFails` with the emulator's real answer (allowed, denied, or an error code), keyed by its call site. So the
  allow rows and the deny rows are both compared, as answers, not as pass or fail. A row on one side only, a
  different exit code, or a suite that never read its rules through the hook is a difference.
- **The fuzz.** `tools/fuzz_rules.js`'s whole sweep (every op template as every role; the file exports its world,
  roles and templates when required) and then N random household writes on the same world: a random person (the
  invitee, an unproven address, a stranger with a link, the removed member, a member, an owner, nobody), a random
  version of what she holds (an address-keyed invite here or elsewhere, this family's own invite and its role, her
  pending row and its role, a flagged or memberless family, a link live, spent, expired, row-keyed, foreign or
  owner-role) and a random batch (join-shaped, or 1 to 4 edits of any household field, beside the invite deletes,
  the link claim and the pointer the app batches). Each op is seeded the same in two demo projects and asked of both.
- **Equivalent** means the same answer to all of it, which is not a proof for requests nobody asked. The reorder's
  argument is algebraic and is in its commit: each door asks exactly the conditions it always asked, and `&&` and
  `||` give the same answer in any order and grouping, errors included.

```
node test/rules-equivalence-emulator.test.js --old=origin/main             # this tree's rules against main's
node test/rules-equivalence-emulator.test.js --old=<file> --new=<file> --fuzz=5000 --seed=7
node test/rules-equivalence-emulator.test.js --self-test                   # the gate, rules-equivalence-mut
```

The gate (`rules-equivalence-mut`, emulator tier, mutOnly) is the self-test: the tree's rules against themselves must
give zero differences (a harness that sees differences that are not there vouches for nothing), and a staged copy
with the join doors' "not into a family being closed" condition dropped must be seen by the suites and by the fuzz,
each on its own.

## The nightly run: tools/nightly.sh

```
sh tools/nightly.sh --dry-run          # this checkout, a few gates of each tier, 2 min chaos, 1 min per
                                       # fuzzer, no notification, files under ./reports-dryrun/
sh tools/install_nightly.sh            # check only: lints the plist, checks the ops clone
sh tools/install_nightly.sh --install  # write ~/Library/LaunchAgents/com.cubby.nightly.plist and load it
```

It runs from `~/cubby-ops/little-log-pwa` (never `~/Downloads`, which launchd cannot read), moves it to
`origin/main` (detached; a dirty clone is reported, not reset), runs `gates.js --emulator --mutants` (every
mutation pass, the ones a PR left off included), the one
excused test, chaos for 30 minutes with the date as seed, and both fuzzers for 5 minutes, each under a
watchdog. `tools/nightly_report.js` then writes `~/cubby-reports/nightly-<date>.md` (what ran, every
gate, every finding with its repro, timings), appends one line to `~/cubby-reports/BOARD.md` (date,
red or green, new findings, still-open findings by id) and keeps `known-findings.json`. A night is red
when a gate failed, a tool died, or a finding is new; an old open finding stays on the board every
night but does not notify again. Bug details never enter the repo.

**Fixed means replayed clean, for chaos.** Chaos draws new sessions from the date each night and a box
fits a handful, so a race it did not stage tonight is not fixed. Before the report, `nightly_report.js
--replay-open` replays every open chaos finding tonight's hunt did not hit, from its own saved list, up to
three times (stopping at the first that is not clean) into `runs/<date>/replays.json`. Only three clean
replays in a row mark it fixed; a finding with no saved list, or out of time, stays open. The fuzzers sweep
every route and rule each night, so for them "the finished run did not see it" still means fixed. An id
that only a since-corrected harness produced can be closed as a harness artifact with its reason
(`ARTIFACTS` in `tools/nightly_report.js`), but only when no saved list brings its signature back on the
corrected harness. The list is empty: the two "timer stopped" ids of 14 Nov replay clean from their
short lists now, and a longer list still reproduces both, so they stay open.

## Follow-up: links-leave in one long emulator sequence (open, 28 Nov 2026)

On PR #16 the old serial `emulator` job failed `links-leave` (`test/links-leave.test.js`) twice, on the same
line, "she taps Send again beside the older link" with `{found:false}`, while the same gate passed in its
`emulator-shard` leg and the shard aggregator was green. That job ran all 34 suites one after another on one
Linux runner, so the likely cause is test isolation in a long sequence (state or load left by an earlier suite),
not the product. It was not fixed then: the serial job was retired as a duplicate of the shards, and the
`emulator` check is the aggregator now. Still to do: reproduce it with
`node tools/gates.js --emulator-only` in full on Linux (or the suites that run before links-leave in that
order), find what the earlier suite leaves behind, and make links-leave independent of it. A shard that one day
lands links-leave late in a long run would meet the same failure.

## Known intermittent: loss-archive (closed 14 Nov 2026)

`test/loss-archive-reload.test.js` (emulator tier) used to fail on some runs of an unchanged tree, always on
the same lines: after `endPregnancy(true)` and a reload, the holding screen did not come back. It was a
product race, never excused: the suite exited 1 and said so in a `KNOWN INTERMITTENT PRODUCT RACE`
paragraph. It failed in 54 of 68 runs measured on 13-14 Nov. The change that keeps every edit when two
phones save the shared household close together closed it: 6 of 6 runs passed in the release
integration of 14 Nov, under normal load. The paragraph stays in the test so that if it ever comes back,
it reads as a regression of that fix and not as noise. Re-measure after any change to how the app
restores the holding screen, and update `FLAKE` in the test.

## Every gate here was watched red

| gate | how it was made to fail |
|---|---|
| tree-server | `GATES_SELF_TEST_SOURCE=<72d7c68f's gates.js> node tools/gates.js --self-test-tree-server`: 15 of 24 red. That runner took a planted older checkout's answers when it listened on the wildcard address or on `0.0.0.0`, saying "serving THIS tree" each time, started beside one on `::1` (where a `localhost` URL reaches it), took the planted top port of a two-port band, accepted a `serve.js` serving other bytes, did not notice its server dying mid-run or a stranger answering on `127.0.0.1` mid-run, and a SIGTERM, a SIGALRM or a SIGKILL left its `serve.js` behind (the first two the running gate too). Against the runner of de27b1c7 (the first round of this fix): 2 of 25 red, nightly.sh's SIGALRM and a SIGKILL each left `serve.js` listening with PPID 1. Mutants of the new runner (16 Nov 2026), each turning its own line red: every `PORT_HOSTS` entry removed in turn (stage 1 only: stage 3 now swaps the runner's own `PORT_HOSTS` declaration; it used to swap the first match of that line's text, which in such a mutant is a string inside the self-test, so stage 3 graded the mutant's picker and went red too), the wait for its own `serve.js` to listen (stage 3), the byte comparison (4, 5b and 7), each half of the after-the-last-gate check on its own: the server gone (5) and the bytes compared (5b; before 5b, a mutant that dropped the byte half passed every stage), the stop after the server has gone (5), the watch on its exit (3 and 5), the SIGTERM handler and passing the SIGTERM on (6), the SIGALRM handler and passing the SIGALRM on (6b), the wrapper left out and the wrapper not exiting when its stdin closes (6c) |
| gate-limit | `GATES_SELF_TEST_SOURCE=<main 3989e21a's gates.js> node tools/gates.js --self-test-gate-limit`: 15 of 18 red. That runner has no limit: its run with a gate that never ends was still going when the self-test killed it at 25 s, so no FAIL line, no record, the gate after it never ran, and the gate, its child, the child's detached grandchild and the orphan of its group were all left running; the gate that exits 0 leaving a detached child on its output held its run to the 25 s kill too; it exports no `gateLimit`; a SIGINT reached neither the gate nor its child, and a SIGTERM, SIGHUP or SIGALRM ended the gate but not its child. Against this lane's first runner (c816a2a6): 2 of 18 red, the detached grandchild left running (no walk down from the gate) and no `gateLimit` to check. Mutants of the new runner (15 Dec 2026), each red on its own line: no limit at all (10 of 18, the run unbounded), the limit killing only the gate's pid (1: the orphan of its group, which no walk can see, outlived it), no walk down from the gate (1: the detached grandchild outlived it), the last line left out of the FAIL line (1), a gate that caught the SIGTERM and exited 0 passing (1: `zz-limit-term0 ok 8.4s ran out of its 3 s limit`, as the skeptic saw `household-guard` pass), no bound on output held after the kill (1: the run held to the 25 s kill), no cap on a recorded time (1), no cap on a gate's own `limitS` (1), the running gate left behind as the runner exits (4: each signal left the gate and its child running). The gate runs eight of these itself each time (all but the `limitS` cap) and fails if one stays green: with its term0 check made always green, the exit-0 mutant stayed green and the gate failed (1 of 26). Green on Node 26 and on Node 22 |
| close-server | `--self-test` rebuilds closeServer from its own source three ways, and each must turn its case red on every run: without `closeAllConnections()` (case (b), a request whose headers never end, on every Node; case (a), a socket that never sends a byte, where the old rule holds: Node 24 and older, CI's 22 among them), without its bound (a net.Server holding a socket never settles), and rejecting a server that is not running (closed twice, never listened). 15 Dec 2026, on copies of the file: closeAllConnections cut, (b) red on Node 26.5.1 and (a) and (b) red on 24.24.0; the bound cut, the bound case red on both; the half request completed, (b)'s control red on both (a control that cannot hold proves nothing) |
| app-record | `test/helpers/app-record.js`: a record a test writes by hand is made from one the app's own screen saved in the same run (`like`) or compared with it (`differences`). `--self-test`: a field too many, too few or of another kind is named, and nothing saved to compare with is an error. |
| name-twice | `--self-test` puts a second function of a name it already has into the store, the page, the service worker and the Worker: each is found, with both lines; the same name in another scope stays green, and a file that cannot be parsed is an error. Reads with the acorn inside Node, so nothing is installed. |
| craft | `--self-test` runs the real tree first, then stages each of the 28 checks red in a scratch tree (the failure must name the check id), ten brand rulings green, a ratchet rise red with old -> new and a fall green with the tighten line, and the command line end to end. By hand on 2026-11-26: a copied tree with one buzzword and one more em dash on a baselined page exited 1 naming `buzz-hard` and `emdash-body`; the clean copy exited 0 |
| member-list-emu | 24 Dec 2026: red on v519's store in every launch after a change of the member list, server 40 ms away, and on a phone slowed 4 times at 150 ms; clean when nothing had changed. A fast page with the server 90 ms or more away does not show it, so section 1 varies both. `--self-test` breaks the cure five ways, each red in its own row |
| new-pregnancy-emu | 25 Dec 2026: a new pregnancy starts shared with nobody, on the server's record and on the other phone, and so do the sections of her health; an ordinary day, a positive test and a change on the tablet leave the list as it is. Every record is made by the app's own screens; cases run three at a time. `--self-test` breaks it sixteen ways, each red in its own rows |
| unshared-section-emu | 24 Dec 2026: a section that is no longer shared goes from the screen and stays gone, read in every frame of the other person's screen. `--self-test` breaks it 23 ways, each red in its own row, in three parts (`unshared-section-mut1` to `mut3`). The first screen's 1 s limit has no broken copy: an older limit opens Cubby after 3.5 s anyway, so one would not turn red |
| swapped-copy | 24 Dec 2026: red on `tools/inapp_pro_check.js` before its bypass (a second visit to `/app/` there was answered by production's service worker), and with the bypass line cut from `test/second-tab-emulator.test.js`. `--self-test` stages a swap with no bypass, one only in a comment, and a stale excuse |
| test-wiring | `--self-test` plants an unwired test, a comment-only mention, a stale excuse, a missing file; on the base tree it named 12 orphans |
| change-test | `--self-test` builds a throwaway repo: code-only push red, code + test green, `Test-exempt` green |
| prepush-tier | 28 Nov 2026 rewrite: `PREPUSH_HOOK=<old hook> node test/prepush-tier.test.js`, the hook of 4e50b5e6 and the push-lock hook after it each fail 16 of 23 (main not refused, gates on a branch push, node_modules demanded); the new hook passes 23 of 23. Before that: the hook before Nov 2026 failed 11 of 15; the 13 Nov hook failed the two java lines (a stub java that cannot run was waved through). 28 Nov 2026 (claude/push-no-lock): the 6731b9de hook fails 1 of 24, "no branch push above made or took the machine push lock"; this hook 24 of 24 |
| prepush-worktree | `PREPUSH_WT_FROM=<tree before the scrub>`: the shared config came back `bare = true`, `hooksPath = /dev/null`, a test `user.email`, moved heads. Built in: gates.js with its scrub line cut must let a planted leaky gate through, and each self-test with its own scrub cut goes red |
| prepush-worktree (28 Nov) | `PREPUSH_WT_FROM=<the push-lock tree>`: A red twice (the hook ran gates on a branch push, and the push did not land); A2-D, the runner under a test hook, stay green on both |
| prepush-worktree (18 Dec) | PR #100's first CI run killed it at its new 180 s limit, twice (tree 1/8 and the no-browser job), after C: its test shim ran the whole no-browser list inside each push, which now holds the runner's own grown self-tests (gate-limit about 48 s on the Mac). The shim runs `--only=change-test,prepush-tier`, the two gates graded here, so A2 and D's push now lands, and A2 and D share A's rule (`samePastPush`: only the pushed branch may move). 4 min to 11 s on the Mac. Each red: the matcher always same (5 of 20: four pure rows and C's companion on the staged leak), any origin branch let through (1), any remote-tracking ref (1), a ref that went (1), the shim without prepush-tier (2: A2 and D). |
| hooks | `--self-test`, plus the old hook swapped in (a `command -v java` guard is caught). 28 Nov 2026: the push-lock hook swapped in fails "refuses a push to main up front" and "runs no gates on a branch push"; the self-test stages the mkdir lock and a flock the check runs outside, and both fail "runs that check under the machine push lock, a kernel flock". 28 Nov 2026 (claude/push-no-lock): the 6731b9de hook swapped in fails "runs that check WITHOUT the machine push lock" and the real-hook companion; the self-test stages the check inside with_push_lock, the same flock taken inline and the mkdir lock, each red |
| push-lock | 28 Nov 2026, no lock on a branch push (claude/push-no-lock): `PREPUSH_HOOK=<6731b9de hook, the check inside with_push_lock>` 7 of 14 red (1 a lock file made, 2 a push behind a live job.sh-style holder killed at 10 s still "Waiting for another push", 3 a refusal held behind it, 4 six pushes held, 5 the branch companion held, 6 an unmakeable lock path stops the push); the main-refusal lines stay green on both; this hook 14 of 14. Before that, the flock lock around change_test_check: `PREPUSH_HOOK=<fix/concurrent-runs hook, 7c7657d4>` 17 of 25 red, `PREPUSH_HOOK=<test-speed mkdir hook, 2f13d368>` 4 of 25 red; those holder cases are at `git show 6731b9de:test/push-lock.test.js` |
| shard | 28 Nov 2026: run against the runner before `--list` existed, section 3 went red ("--list is understood": the old runner printed a run banner, not a list). Built in: five one-line mutants of the partition (shard `i` read 0-based, the last bin never chosen, the tie-break dropped, one gate dropped from every shard, the load never added) and `0/8` accepted each turn a property red for N=1..12; the aggregator is red on a failed or cancelled leg, a missing shard file, a gate dropped from every shard, a gate run twice, a failed gate, a failed served-tree, a gate the list does not name, a shard run with other flags, a file from another split and no results at all |
| chrome-path | 28 Nov 2026, before the fix: 20 FAILs, two for each of the ten files that named the Mac Chrome bare (household_name, support_reach, family_portrait, vax_calendar, report_truth, invite_arrival, home_truth, marketing_type, duedate-cycle, fab-quicklog). `--self-test` stages a bare constant, a bare path in the launch, a path built elsewhere and a bare path beside a CHROME_PATH read |
| chrome-path (its own lines) | 28 Nov 2026, PR #16's first CI run and the Mac alike: the checker flagged its own lines 25 and 58, which named the Mac path as data (6 passed, 1 failed). The path is now built from parts in the checker; no file is exempt by name. Built in: a bare path planted in a file called `tools/chrome_path_check.js` in the walk's scratch repo must be found; with a name exemption mutated into `judge()` that case is red |
| design-doc (the cited skill, on CI) | PR #16's first CI run: "the skill the doc cites is a file that exists on this machine", red on every Linux runner (no `~/.claude` there). The file is looked for only on the Mac (darwin); elsewhere the run prints a note saying so. Everywhere: exactly one `SKILL.md` path, shaped as a plugin skill path, whose skill folder is the skill the sentence names (the repo keeps no index of skills). Built in: three companions on section 5 (no path, a non-plugin path, another skill's folder) must be refused; `--self-test` case "the cited skill path is moved to a skill the sentence does not name" is RED |
| brand-images (CI's Linux) | PR #16's first CI run: "the web icons are exactly what the painted master gives", DIFFERS `icons/icon-maskable-512.png` and `cap-web/logo.png`, the same encoder bytes as brand-py's (above). `gen_brand_icons.py --check` now takes its mode from `tools/brand.py`'s `ENCODER_FINGERPRINT`, never from the tree: byte for byte where it matches (the Mac), else the same PNG mode, size and decoded pixels, named in the line and on `BRAND ICONS:`. Pixel mode on an encoder that makes every icon's own bytes fails as a stale fingerprint. Built in: `--self-test-check`, run by brand-images' `--self-test`, stages 6 cases in both modes (12 judgements): other bytes for the same pixels (byte mode red, pixel mode green), one pixel, one palette index, a lost palette and a missing icon (red in both). Mutants: pixel mode accepting everything, 4 of 12 red; byte mode comparing pixels, 1 of 12 red; the Mac forced into pixel mode, the real check red ("STALE"). Proven on CI only by brand-py: its pixel-mode way back regenerates every from-master icon there and matches the committed pixels Round 2 (PR #16, second CI run): brand-py red on Linux, 75 passed, 12 failed, all from `set --yes`'s "gen_brand_icons.py --check: BRAND ICONS: FAIL". The STALE guard read the files on disk, which `set` had just written with this encoder, so after any `set` off the Mac every icon was "this encoder's own bytes". The icons are still graded on disk in both modes (byte mode reads nothing else, unchanged); the guard now asks whether this encoder makes every icon git HEAD holds (the disk only outside a git tree). Reproduced on the Mac with `CUBBY_BRAND_SIM_ENCODER=rle`: 75 passed, 12 failed, as on CI. Built in: `--self-test-check` adds R1-R5 on scratch git trees (22 judgements, brand-images asks for at least 22), and its "other bytes" case gets a text chunk, since Z_RLE made the maskable icon's compress_level=1 re-save the same bytes and brand-images was red under the simulation. Mutants: the guard reading the disk, brand-py red under the simulation (75 passed, 12 failed, the CI failure) and R1 and R4 red; grading what HEAD holds, R1, R3 and R4 red (5 judgements). Green: brand-py and brand-images in both byte mode and the simulation. |
| manifest-shots (CI's Linux) | PR #16's first CI run: "the shipped PNG is this screen (mean grey diff 8.18, limit 6)": Chrome on Linux rasterises the same screen differently from the Mac Chrome that made the PNGs. The limit 6 is graded only on the Mac (darwin), unchanged; elsewhere an absolute ceiling of 10 (`LIMITS` in the checker): above the 8.18 CI's Linux measured on 01-two-names (02 and 03 passed under 6 there), below the 16.4 a wrong scene sits at on the Mac. Section 1b grades both renderers' limits on every run, whatever the OS (Linux 8.18 green, 12 and 10 red; the Mac at 8.18 red, at 1.37 green). On every platform, section 2b: each shipped PNG must be strictly nearest the live render of its own scene of the three (measured on the Mac: own 0.00 to 1.37, another scene 16.4 to 31.7). Built in: the same measured numbers with the PNGs declared for each other's scenes must be refused. Also built in (2b): the ceiling in force is under every PNG's distance to another scene. Mutant: the shipped PNGs mapped in reverse order, red ("01-two-names.png is 16.44 from its own scene and 0.00 from another"). 28 Nov 2026, the ceiling's own reds, each in a scratch copy through gates.js on the Mac: `LIMITS.darwin` 20, red on 1b and on the 2b companion ("the ceiling 20 is under every PNG's distance to another scene (nearest 16.44)"); 01-two-names.png moved up one timeline row (180 px, a stale shot of the right screen), red at 16.39, above the Linux ceiling too. Proven only by the next CI run: the Linux numbers of 02, 03 and the 2b companion; if Linux's nearest other scene is under 10, the companion goes red and says so |
| tree legs (test/ dependencies) | PR #16's first CI run: preg-tick-race and two-caregivers died at `spawn test/node_modules/.bin/firebase ENOENT`, fab-quicklog and duedate-cycle at `Cannot find module 'puppeteer-core'`, before any assertion. The two emulator suites are tree-tier by design (`test/helpers/tree-base.js`: every push runs them on the Mac), so they stay there: each `tree` leg now installs test/, Java 21 and a cached Firestore emulator jar, as the emulator jobs do. 28 Nov 2026 (review nit, a cache miss could resolve newer in-range versions than the Mac): `test/package-lock.json` is tracked, the Mac's own lock (721 packages, each the version installed there, devDependencies equal to `test/package.json`'s); every test/ install in gates.yml is `npm ci --prefix test`, and the test/node_modules and emulator-jar caches key on the lockfile. ci-tier asserts all of it (judgeTestDeps, judgeLock): `--dir=` the workflows of ca30ec6b, red five times (three `npm install`, two caches keyed on package.json); nine staged cases each red (npm install on a tree leg and on the emulator job, `npm ci && npm update`, either cache on package.json, the lock missing, package.json moved on without it, either .gitignore ignoring it), the real files staged unaltered green. Proven only by the next CI run: `npm ci` from a Mac-made lock on Linux, setup-java and the cached jar |
| flow-walk (CI's runner) | PR #16's first CI run: `Runtime.callFunctionOn timed out` at 193 s, the 180 s default. protocolTimeout is 600 s; no assertion changed. Mac: PASS in 56.8 s |
| ci-tier (splits) | 28 Nov 2026: the workflow before the split is red (no `tree`, `tree-complete`, `emulator-shard`, `emulator-complete`). `--self-test` stages tree-complete without `always()`, `--of=7` of 8, shard 8 left out of the matrix, fail-fast on, other list flags than the legs, `--legs` dropped, no `--record-times`, emulator-complete `--of=3` and renamed |
| ci-tier (tier, swallowing) | 28 Nov 2026: the 15 new staged cases were each red on the checker before `TIER` and `judgeWork` (20 passed, 15 failed), among them `--only=type` on the tree legs and tree-complete together, `--no-browser` for `--emulator-only` on both emulator jobs, `--changed=HEAD^1` on the tree pair, `gates` and `emulator` without `--mutants`, `continue-on-error` on the tree-complete step, on the tree-complete, emulator-complete and gates jobs and on a leg's step, `\|\| true` after and `true;` before shard.js, a step `if:`, a step `shell:` and a workflow `defaults:`. With them: 35 of 35. `--dir=` the workflows of 45c121ec: red on all six jobs running `--changed=HEAD^1` |
| ci-tier (emulator is the aggregator) | 28 Nov 2026: the checker before this change, run on the workflow without the serial job, was red three times (no `emulator-complete` job, `emulator` running gates.js with null). `--self-test` stages the aggregator given a `name:`, back under its old id `emulator-complete`, removed with its shards left running, without `always()`, `--of=3` of 4, a serial gates.js run in its place, `continue-on-error` on its job and its step, a `shell:` on its step, and the emulator pair without `--mutants`: each red (50 of 50). Each rule then removed from a copy of the checker turned its cases red: the name check, `always()`, `--of`, the aggregator's tier pin, the missing-job check with `emulator` out of `REQUIRED_ON_PR`, and `continue-on-error` |
| ci-tier (6 emulator shards) | 19 Dec 2026: the self-test with its emulator plants moved to 6 shards (`--of=5` of 6, the serial run in the aggregator's place, the pair without `--mutants`, and new: shard 6 left out of the emulator matrix), run on the 4-shard workflow, was red, "plant does not apply: --of=6" (17 passed, 1 failed). On the 6-shard workflow 51 of 51. The new case is red on both rules it can meet: "emulator-shard does not run --shard=${{ matrix.shard }}/5" and "emulator checks --of=6, but emulator-shard has 5 shards" |
| ci-tier (emulator legs 60 min) | 19 Dec 2026: the checker without its `LEG_MINUTES` rule, on its own self-test: both new plants red, the emulator legs back at 45 minutes and with no `timeout-minutes` at all (45 passed, 3 failed). The checker with it, on this workflow lowered to 45: "emulator-shard has timeout-minutes 45, under its 60", `CI-TIER: FAIL`. On this workflow: 53 of 53. |
| shard (floor) | 28 Nov 2026: on `complete()` with no floor, a list of 0 gates with four empty results files, a list of 5, and a 1-gate run at the default floor each came back COMPLETE (3 red); with `MIN_EXPECTED` = 20 all three are refused |
| shard (cut list) | 15 Dec 2026, PR #82: CI's tree-complete read 171 of 236 names from `gates.js --list` (exit 0) and blamed the shards for the other 65. In a temp copy, 2ca7b3a9's gates.js and runnerList under the new self-test: 43 passed, 5 failed, among them the three new read cases (a list with its end line read as four names; one with no end line, and one whose end line counts 5 of 3, both taken as whole lists). The write half, `slowList` (python3: an AF_UNIX socketpair, the runner's end at SO_SNDBUF 2048 and filled by the reader first, read once the runner exits or after 1 s): the fixed gates.js with its --list put back to console.log per name, the end line kept, then `process.exit(0)` gave 0 of 239 names; one write with no callback, then `process.exit(0)`, also 0 (46 passed, 2 failed each); the real runner came through whole, still waiting for its write at 1 s. Its red companion runs console.log + `process.exit(0)` through the same reader every time and fails loudly ("THIS READER CANNOT SEE A CUT LIST on <os>") if that comes through whole: a reader that neither fills nor waits was red that way on darwin 27.2.0 (47 passed, 1 failed). Seen red on macOS only; Linux clamps SO_SNDBUF to about 4.6 KB, which the fill covers |
| shard (CI log) | 15 Dec 2026: a review read CI's logs wanting a space between a gate's name and its verdict, and missed `next-account-cache-mut` (878 s on CI, past the 600 s it had) and `mhealth-read-first-emu` (396 s), printed glued as `next-account-cache-mutok`. The self-test stages a CI run's log made with the runner's own `nameCell` and `verdictCell` behind `gh run view --log`'s prefix. Six mutants of shard.js, each compiled from a copy of its source at its real path, each red on its own check: the reader wanting a space (the long name lost), no gate-name filter (`zz-not-a-gate` read), an out-of-time time kept (`rules` 605), a later line winning over the longer (`grid` 1.2 for 3.4), the prefix left on (nothing read); and the staged name padded past its length turned both companions red (the line no longer glued, so the review's reader found it). Over ten PR runs' logs the reader agreed with a by-hand split on all 2797 per-log times |
| gate-limit (header) | 15 Dec 2026: the runner's header names the gates with no recorded time and their 600 s (`untimedNote`). Built in: the header line dropped turns `untimed-header` red. `GATES_SELF_TEST_SOURCE=<a copy whose untimedNote also counts a gate with its own limitS>`: 2 of 20 red, `untimed-header` (it named `zz-limit-stuck` too) and its companion `timed-header` (it named `zz-limit-quick`) |
| shard (CI log, emulator names) | 16 Dec 2026 skeptic: a reader that knows only the tree's gate names passed the stage above 51/0 (its log held tree names alone), yet on PR #92's real log dropped `next-account-cache-mut` and `mhealth-read-first-emu`. The log now holds an emulator gate's glued line too, `next-account-cache-mut` with the `[firestore :port]` the emulator rows print, and a companion checks that it is no tree gate. That reader, compiled from a copy at its real path: 2 of 53 red (the CI log, and the several-logs stage) |
| shard (several logs) | 16 Dec 2026: `--times-from` kept the last file's time, so a refresh from ten runs gave `next-account-cache-mut` whichever run was named last (351-878 s). Now between runner logs the longest wins, and it still replaces a time given before them. Each red on the several-logs stage, 1 of 53: the later file winning (fd8d6ad2's `buildTimes`), and the longest over every file (the Mac's 9.9 s kept for `grid` over CI's 3.4). The refresh built with it from the ten logs, named in two orders, gave one file, equal for all 283 gates to an independent strict-column parse of the same logs. 16 Dec 2026 skeptic: "a later lines or results file still wins" was untested, and two mutants passed 53/0: a later plain file taking the longest with the log before it, and a plain file never clearing a gate from the logs' set. The stage now merges the Mac's times, a log and a later lines file (the file's 400 s for `next-account-cache-mut`, under the log's 878), and then a log after that file (its 351, under the file's 400). In a scratch copy at the real path, each mutant is red on its own check, 1 of 55; the real file 55/0. 17 Dec 2026 skeptic: `else fromLog.clear()` survived; grid is now dropped from the later file and must keep 3.4 in `lw` and `la`, and that mutant is red 1 of 55 ("and a log after that file wins in turn"). |
| gate-limit (header, pure) | 16 Dec 2026 skeptic: the temp tree has no `gate-times.json`, so an `untimedNote` that ignores the times passed all 20. `untimedNote` and `gateLimit` now share one test of "has a time" (`recordedTime`), and `untimed-pure` calls `untimedNote` with times of its own. `GATES_SELF_TEST_SOURCE=<fd8d6ad2's gates.js with untimedNote ignoring the times>`: 1 of 21 red, `untimed-pure`. Built in: the tenth mutant (the same change to this runner) turns `untimed-pure` red |
| gate-limit (header, emulator) | 16 Dec 2026 skeptic: nothing checked the header's emulator half. A runner printing `untimedNote(list)`, the tree gates alone, passed all 21, and in an `--emulator-only` run that header says every gate has a time, on the tier where the untimed suites ran past 300 s. The temp tree now holds an emulator suite with no time (`zz-limit-emu`, a `self` one, so no firebase), and `untimed-header-emu` runs `--emulator --only=zz-limit-after,zz-limit-emu` and wants both named. `GATES_SELF_TEST_SOURCE=<this runner with the tree-only header>`: 1 of 23 red, `untimed-header-emu` (it named `zz-limit-after` alone). Built in: the eleventh mutant, the same change, turns it red |
| gate-limit (band) | 17 Dec 2026 skeptic: an 8-port emulator run could pick ports a 1-port run already held, since `freeRun` knew nothing of runs handed out. `freeRun(n, handed)` now records each run and skips them. Built in: the old picker and a pick that records nothing each turn `band-skip` red (1 of 25); `band-staged` is its companion. gate-limit itself gets `limitS: 600` until a CI `--record-times` holds its time (47.7 s is a Mac time). |
| gate-limit (sleep, production verdict) | 20 Dec 2026: a `--live` run that crossed a night printed thirdparty(live) at 1633 s and claims(live) at 2120 s against their 600 s limit, and ended GATES: PASS. The kill was on time (the limit's timer stops while the Mac sleeps; the printed time was the wall clock's), and production FAILs never failed a run. `GATES_SELF_TEST_SOURCE=<main faf1d374's gates.js>`: 26 passed, 2 failed, exactly the two new checks. A gate whose runner's wall clock jumps 1000 s (a preload stands in for the sleep) printed `1001.0s` and recorded `ms: 1001048`; a `--live` run whose only FAIL was a staged production check exited 0. This runner: 44 of 44, and the two new mutants (timed on the wall clock; `blocking` without production FAILs) each turn their check red. |
| gate-limit (a stopped run stops) | 20 Dec 2026: an --emulator --mutants run, stopped by SIGTERM to its runner and its 12 descendants at once (load 277, just after a hibernate), started its next gate (ios-no-pro) about a minute later and needed a SIGKILL. Two causes. (1) Stall: a runner not scheduled while its gate exits and its SIGTERM arrives reads the exit first on resume, and its await resumes inside that callback, so the next gate starts before the handler runs. A loop turn with a poll in it (`settle`, two nested setImmediates) before each gate fixes it; one setImmediate stays red. (2) Gate first: a gate killed a moment before the runner or its tree server is read as a FAIL at once; a failing gate is held 2 s (STOP_SETTLE_MS). `--self-test-gate-limit` stages all, late, under and stall, each in a plain run and in an --emulator --mutants run (the killed suite is a mutOnly pass). Red first: main faf1d374 and the stopped run's b846a6ea FAIL late, under and stall, all six. This runner: 57/57, run three times; five mutants go red. A stop by job.sh's pid reached only its wrapper; job.sh now passes SIGTERM on (machine tool, outside the repo). |
| tree-server (stage 5) | 15 Dec 2026: with that header, stage 5's "the next gate was not started", a bare-name match of `self-test-hold-after`, went red on a correct runner, because the header names that gate. It now wants the gate's own result line. With a matcher that wants a space after the name (so the glued `self-test-hold-afterok` line is never seen) stage 5 stays green and the new 5b companion goes red |
| downloads-guard (CI) | 28 Nov 2026: on the runner before the CI refusal, `CI=true` with `HOME` at a folder with no `Downloads` started the tree server and exited 0 (1 red); now exit 2, "REFUSED: on CI with no ...Downloads", no tree server. Companions: CI with a Downloads folder watches it, off CI it says there is nothing to watch, `CI=false` is not CI |
| ci-tier | `--dir=<4e50b5e6's .github/workflows>`: red on gates, emulator, the seo guard step and teach-guard running on the push to main. `--self-test` stages each one back, a required check that stops running on a PR, an unreadable `if`, the IndexNow ping gone and `live` on a PR |
| mut-select | `--self-test`: the selection rules (unrelated change off, `--mutants` all, input dir on, whole paths only, new gate, changed entry, runner change, unknown base, a git-show base without its last newline); its input check found two real gaps on its first run and flags admin-access declared as only its own file |
| mutants-tier | `GATES_FROM=<the push-lock gates.js>`: 8 of 14 red (it ignores `mut`, so every pass runs on every PR), and F red on the nightly.sh without `--mutants`. A runner with `--mutants` cut out: B red ("the weakened assertion turns the run RED" never happens). A selector that never runs a pass: 6 red |
| train (--go) | the old `--go` put back in a temp copy (push `train/<stamp>:main`, no `gh pr create`): 5 of 20 red, origin main moved |
| fuzz-worker | three planted bugs in a temp copy of `worker.js`; the 14 Nov value generator, run on the `worker.js` before the sign-in code field was hardened, finds the throw in 60 s (the 13 Nov generator does not) |
| fuzz-rules | four planted rule bugs, each in its own demo project; the 13 Nov model let the planted photo-read hole through as AGREE |
| rules-ceiling | 18 Dec 2026, through job.sh, against main 81a46c0b's rules. `RULES_FILE=<a copy with 5 filler terms at the head of the link-join branch>`: the ratchet alone, on all five link joins (K 50, 58, 66, 72, 74 against pins 55, 63, 71, 77, 79), the floor green (worst 1.43x), every other path green. With 10 terms: the ratchet on all five and the hard floor on the worst (K 45, 1.37x). The rules as they are: 36 of 36 green, worst 1.49x. The skeptic's round, same day: a copy with the link branch's link-household and expiry lines each `&& true` passed the gate of 054e179b with five tighten lines; now raise the pin (A8) is red on all five link joins (K 60, 68, 76, 81, 84 against 55, 63, 71, 77, 79), every other path green. A copy with the caregiver branch's `ownMemberInfoKept()` as `true` passed there too; now A8 on the five caregiver saves (K 141 and 144, 8 above). A copy with the claim rule's household equality written the other way round: A9, the claim anchor missing, where the gate used to fall back to the 18 Dec figures. A copy with 3 terms in the owner branch passes and prints an eroded line for each of the 28 paths it moved. `FIREBASE_EMULATORS_PATH` at an empty folder: refused, naming that folder; at one holding v1.19.8 and a v9.9.9: the pinned 1.19.8; with only the v9.9.9: that one, said as not the pinned. 19 Dec 2026, the join reorder, through job.sh: its first draft ran red, raise the pin (A8) on eight join paths and the ratchet (A4) on the address-keyed email join (K 90 against 99), so the draft went back for the shared gate; the final rules ran A8 red on the eight joins that moved more than 3 until the pins were raised, then 36 of 36 green, worst 2.26x (`rr-ceil-v1`, `rr-ceil-v2c`, `rr-ceil-g1`) |
| rules-ceiling-mut | `--self-test`, thirteen mutants, each red on its own assertion and nothing else, the control (per-commit note included) green: a heavier calibration term (A1), a caregiver branch that lets nobody in (A2), a false filler and the admin bypass, neither read as headroom (A3), 5 terms in the link-join branch (ratchet alone), 10 with the link pins lowered by 10 (floor alone), 10 with the real pins (both), a caregiver branch that lets anyone in, so the removed member saves (A6), a branch that costs more on a 2-member family (A7), the link branch's single-use check out, so the removed member's spent link lets her back in (A6), the link branch about 10 terms cheaper with the pins left (A8), a comment on the user pointer's match line, so the per-commit anchor misses (A9), and a pin with no path plus a path with no pin (A10). 18 Dec 2026, each of the four new ones seen FAIL on a copy of the test with its assertion taken out (A8, A9 and A10 off, the spent-link write dropped from the refused list): 9 of 13 caught, M10 to M13 "stayed green", SELF-TEST: FAIL. 19 Dec 2026, on the reordered rules: the floor mutants pad the link branch by 44 terms, worked out from the pins (every link join now costs the same, so all five cross the floor together); 13 of 13 caught (`rr-ceil-self1`) |
| rules-equivalence-mut | `--self-test`: the tree's rules twice give 0 differences over 600 suite rows and 1316 fuzz ops; a staged copy with the join doors' "not into a family being closed" condition dropped gives 5 suite differences (household-guard's two flagged-family joins and invite-family-rules' one, each an `assertFails` that was allowed, and both suites' exit codes) and 2 fuzz ops (`rr-eq-self3`). 19 Dec 2026, by hand against main's rules: the link door's `joinsVisibly()` dropped, 3 suite rows and 21 fuzz ops (`rr-eq-mutA`); the family door's row-role check dropped, 3 suite rows (invite-family-rules' withdrawn co-owner invites) and 7 fuzz ops (`rr-eq-mut-row-role`); the address-keyed door's spend check dropped, 4 suite rows (household-guard's and invite-family-rules' joins that leave an invite behind) and 8 fuzz ops (`rr-eq-mut-legacy-spend`). One staged edit came back EQUIVALENT, rightly: the family door's `email in pendingInvites` guard dropped (`rr-eq-mutB`). The row is read on the line after, which errors when it is missing, so no answer can change; the guard is there for cost |
| invite-family | 3e2 (19 Dec 2026), a co-owner joining through the app: on rules whose family door admits only caregivers (staged by a `NODE_OPTIONS` preload that answers the test's copy of `firestore.rules`, the tree's file untouched), "he joins Olive's family as a co-owner" and "his invite and its row were spent" FAIL, 217 other checks pass (`rr-invfam-red`); on the tree, 219 of 219 (`rr-invfam-green`) |
| chaos | a planted lost write (nappies never leave the phone), a generator with its lock removed, the old name-bearing signature, a baby wiped from one phone's blob and saved, a planted 420 px row in the scroller (and the night wash that must NOT count), and a replay that breaks another invariant (exit 2). A member whose sign-in is ten minutes old (the Auth emulator's `lastLoginAt` moved back, read from her phone) deletes her account; with the action's sign-in again taken out, the same deletion must be refused (`reauth_unsupported`), and planted to skip the leave it must break the new invariant (a resolved deletion with her still in the family). And a deletion that stops at the login on the real SDK (its account delete failing on the wire), then a reload, then signing in again and deleting: against `app/store-firebase.js` of 93730af1 she was left signed in on the family she had left, and after a reload she was still signed in ("not left signed out on the sign-in screen", "not still signed out ... after a reload"). And a family's exit (Olive on two phones removes Nina, then deletes her account): against the app files of 72d7c68f, "the goodbye is not what she sees: the centre of her screen is signin" and "her user record is on the server again (her other phone wrote it back)"; both are planted in the self-test (the goodbye at z-index 4000, the pointer as a merge). With the pointer write taken out, "nina was removed and her own record does not say so" (a replay of the same script, not a standing plant) |
| loss-archive | pointed at another session's `:8080` it refuses by name instead of grading that tree |
| mhealth-read-first-emu | `STORE_FROM=<main 68b8243e's app/store-firebase.js>` (7 Dec 2026): a first sign-in on her second phone, the server's answer to her own health read held, ticked the checklist and her whole record on the server became `{ glucose: [], glucoseUnit: 'mmol', urine: [], supplements: [], conditions: {}, moodLog: [], ... }` (1.1 red), the sharing write did the same (1.2), her tablet's cached older copy went over a newer weight (3.1), a refused listen never came back (5.1), and a "not there" on the echo of her first journey write cleared her journey (0.1, 0.2). `STORE_FROM=<f0f897dd's>`, the held-edit design this replaced: every input stayed open before the answer (1.3, 4.1, 5.0), and a relaunch with no connection, her read slower than the app, emptied glucose, glucoseUnit, urine, nausea, supplements, supplementLog, conditions and moodLog on the server and kept only her weights (4.2: its old test looked at weights alone). `INDEX_FROM=<ece134e2's app/index.html>` (12 Dec 2026): a pregnancy started on her relaunched phone before the server answered took on the last one's weights, readings, conditions and care team, on her phone and on the server (6.1, 6.2, 6.3), and one closed on a second phone before it answered was archived without her mood notes, which the close then deleted from the server (7.1, 7.2). `STORE_FROM=<d3fd06dc's>` (12 Dec 2026): a new phone in a family holds no pregnancy until her journey's answer comes, and starting one then went ahead (8.1), took on the born one's whole health on her phone and on the server (8.2, 8.3) and archived nothing (8.4); with her health left behind on the server by a phone offline through a close, a new pregnancy took all of it (8.6). `STORE_FROM=<584538a1's>` (12 Dec 2026): her journey listen refused once left "We're expecting" on "Loading your health records…" for good (10.2), and the journey listener's own server answer did not count (10.3). Every check compares her whole record. 6.0 is the companion to the absence-only 6.2 and 6.3: the same matcher finds the last pregnancy's health on her phone and the server. Eighteen mutants run in every run, each against the checks written for it: eleven of this store, the sync guard out (1.1), the sharing guard out (1.2), the read counted as answered on the cached copy (3.1), the inputs never waiting (1.3 and 4.1), no listening again (5.1), any "not there" taking her journey away (0.1; 0.3 is its companion: once the server has shown her journey, the same "not there" still takes it away), a phone with no pregnancy not waiting for her journey's answer (8.1), her health not listened to while no pregnancy is here (8.5), that answer not folded into the pregnancy that arrives after it (8.4), her journey listen never listening again (10.2), and the journey listener's answer not counted (10.3); and seven of the page, starting or closing a pregnancy never waiting for her record (6.1 and 7.1), then each of the expecting, trying and close sheets and Save, Start and Keep alone (9.1 to 9.6). A page served from interception needs Chrome's LocalNetworkAccessChecks off to reach the emulators; the suite's Chrome has it off |
| nightly-report | synthetic nights in a temp dir; mutants: "not hit tonight means fixed", "one clean replay is enough" and "no artifact list" each turn it red, as did the four of 13 Nov. Before 16 Nov 2026 a notes step nightly.sh never ran (exit 3: the server it started was not this tree's) was reported "still red (exit 3)", and a gate line whose name fills gates.js's 18 columns (`removed-records-uiFAIL`), or the served-tree line (no seconds), was not read, so a red one was never named on the board: 3 of 29 checks red on the old reader. On a real log of 14 gates with 3 failures, the old reader found 13 gates and named 2 failures (`feedback-purge-emu` missing) |
| preg-tick-race, two-caregivers | before 16 Nov 2026 each ignored the URL the runner passed and graded whatever answered on its fixed port (`localhost:8097`, `localhost:8380`); two-caregivers' "the static server is serving this checkout" asked only for a 200. Each, with its ports moved into a band and given the URL of a tree with no app while a server for another checkout listened on the wildcard address of its web port, passed: preg-tick-race 8 of 8 (that server answered 36 requests), two-caregivers 26 of 26 (139 requests). The same tree under each new test: given its own URL, red on the app's first boot (the right verdict for a tree with no app, and the stranger was never asked); given the stranger's URL, refused before the emulator started ('app/index.html differs'); alone, each served the tree itself on a free port and graded that. Their companion (`test/helpers/tree-base.js`) plants a server whose `app/index.html` has one comment more, and the check must say no. preg-tick-race's product half, re-run through the new plumbing: with the 2026-08-20 fix reverted in `applyPregJourney` (the snapshot's `appts` and signature adopted while a tick is unsaved), 3 checks red (the tick gone from the page and from the database). And each printed "the app server is THIS tree's" before checking it, so a refused run claimed THIS tree on one line and refused on the next: given a server whose `app/index.html` had one comment more, both printed that line once (16 Nov 2026). Now they print "checking that the app server at <base> is THIS tree's" first, and the THIS-tree line only once both checks pass: on the same server, 0 such lines; on this tree's own server, 1, after the checks |
| usage-tracker | `--self-test` serves each tree-tier mutant of the tracker and its hooks from a temp tree. Before the split (16 Nov 2026) it started a Firestore emulator itself, and with java off PATH it failed `spawn java ENOENT`, with the jar hidden "no Firestore emulator jar"; it now passes with both hidden. Its temp-tree port picker asked only the wildcard address and 127.0.0.1: with a server on `0.0.0.0` at the bottom of the band (16 Nov 2026), `--only=S7 --self-test --mutants=cap-removed` graded its control on that server ("failing S0.tracker") and called cap-removed "not serving the mutant", the stranger answering 39 requests. It now asks the four addresses gates.js asks: control ok, cap-removed caught by S7.cap, 0 requests |
| usage-tracker-emu | `--self-test`: the S20-S24 mutants, including teardown keeping the family record seen (NEW-2), the recent sign-in asked for only at the end, the old message, and a stop part-way said as "nothing" (S21.early-says). S22 against the app before the fix: a Google sheet she closed, or a stale email-code session, still took her out of her family, deleted her records and asked for her usage purge (6 checks red), and a cancel at the end read "Nothing was deleted". Against the app of 412d78a5 (16 Nov 2026), under the real rules: after a stop at the login the same-page retry was refused at the leave five times ("Could not finish deleting") and switched the tracker back on under the purged account (5 checks red then). Against the app of 93730af1 (the sign-out round, same day): a stop at the login left her signed in on the family she had left, where a log was refused with "Cubby wasn't allowed to save that", the sign-in screen never said what was left, signing in again never reached a Cubby of her own, and a leave whose answer was lost stopped the deletion (11 checks red across S21-S24, S21's being its staging, which needs the sign-out). Mutants added then: kept signed in, the family kept in memory, the listener's re-check let loose on the sign-in screen, the note left as a toast, the leave refusal taken as final, and the iPhone app's door asking with a web popup. Against the app files of 72d7c68f (the goodbye round, same day), with the stand-in signing her out on a delete as Firebase does: every finished deletion's goodbye lay under the sign-in screen (S22.door-companion, S22.native-companion, S23.retry-finishes, S23b.fast-finishes, S24.finishes), and her next Cubby after a stop was named after the family she left and counted its Pro tastes as used (S23.settings-forgotten, S23.new-settings, and S23.new-name-shown, where Family & sharing called it "The Rivers"; its companion S23.name-shown reads that name while she is still in that family): 8 checks red. Mutants added then: the goodbye under the sign-in screen, the family's settings kept whole, its entries kept in memory (S23.events-forgotten, S23.new-no-entries), and the stop's note kept after she signs in again (S23.finished-no-note). Mutant added 16 Nov 2026 (P5V-2): teardown clearing the deletion flag on every sign-out, the one a finished deletion ends with included (`deleting-cleared-on-finish`), caught by S23.silent-after |
| usage-d1 | `--self-test`, each break in a temp tree, run on both engines: seven only D1 can see are red on D1 and green on the shim (the scope bound past 100 parameters, a household bound as `undefined`, the orphan sweep in one 300-parameter statement, a fifth index on `usage_events` billing 14 rows an event, `wrangler.toml` stating another worst day on D1's meter, the orphan sweep's `UNION` grown to 6 terms, a journey key whose `LIKE` pattern is 51 bytes), and two more are red on both (no `WITHOUT ROWID`, an erase step's deletes outside one batch). The harness of a copy started without `cf: false` is caught reaching for `workers.cloudflare.com:443`, refused before DNS; before that fix (16 Nov 2026) a run with no copy younger than 30 days fetched it and wrote `.wrangler/cache/cf.json` (or `node_modules/.mf/cf.json`) under its working directory. A fifth `UNION` term still runs on D1 (that mutant was green), so the sweep has room for one more table. Before the scope bound, 34 internal uids made the overview's saving line fail on D1 alone. On the base tree, `usage-ingest` was red on D1 (1 of 96: a `changes` read under a metering trigger) until that check read the rows back. The signal checks of section 0, on the harness of 72d7c68f: SIGTERM, SIGINT and SIGHUP each left workerd listening on its port (`"gone":false,"free":false`); built in, a copy with no signal handlers must leave workerd after a SIGTERM, and the check kills what it leaves. The `--hold` child's tether, with 7a0f15fb's `hold()` (no tether): its parent SIGKILLed after it held a D1 left it and its workerd listening (`"gone":false,"free":false`, 1 of 16 red with `--checks-only`); built in, a copy of the test without the tether must be caught the same way. SIGALRM (nightly.sh's watchdog), checked in section 0 since 16 Nov 2026: on the harness before it was handled, the process died of it and left workerd listening (`"gone":false,"free":false`, 1 of 18 red with `--checks-only`) |
| usage-tracker (S8b) | the message table read off `doDeleteAccount` for each stage. Against `app/index.html` of 90de0d15 (before DELETE-TRUTH): 7 of 14 checks red, among them a stop at the login, and one that does not say how far it got, both called "Nothing was deleted". Against `app/index.html` of 93730af1: a stop at the login that signs her out left its message as a toast under the sign-in screen (S8b.login-signed-out red, 1 of 15). Against `app/index.html` of 72d7c68f: a finished deletion's goodbye under the sign-in screen (S8b.goodbye red, the centre of the screen "signin"); mutant goodbye-under-signin |
| admin-sdk | `--self-test` reads main's `tools/ops.js` from before 16 Nov 2026 (or, at CI's depth 1, the same three lines) and must catch the namespace `require`, `admin.credential` and `admin.firestore()`; five staged legacy lines are caught and five modular or comment lines are left alone. 20 Nov 2026: a token-level comment stripper; 5 staged legacy shapes are wrong on the 8f3508b9 matcher; each of 13 stripper branches broken in memory turns a staged line wrong; with firebase-admin ABSENT (CI static job) it skips, but a present package missing an entry point or failing to load fails |
| ops-admin | `tools/ops.js` with its old `admin.credential.cert` / `admin.firestore()` lines put back: `/api/data` answered 500 "reading 'cert'" and 12 of 14 checks failed, the crash Cubby Ops had on firebase-admin 14. 20 Nov 2026: the old namespace client, a throwing cert(sa) line (driven with an in-memory throwaway key), a dropped credential and a misspelt key path each fail it |
| next-account-cache-emu | `app/store-firebase.js` put back to v370 (909bd480), real client on the Firestore + Auth emulators, re-measured 24 Nov 2026 with the 106-check test: 73 passed, 33 failed, `NEXT-ACCOUNT-CACHE: FAIL`. After Ann logged signed out, signed in and signed out, the next account to sign in on that browser profile got Ann's baby, entry and photo in its own new family (after a reload and in the same tab); when the next person logged first, her sign-in never finished and a household she owns held the previous person's baby; an entry unsent at a sign-out from elsewhere reached the next account's family; an older build's copy reached the next account; and H, H2 and H3 were red too. Put back to 1a488e43's (the fix before its history-read guard): 97 passed, 9 failed, all in H, H2 and H3: a full history read that landed after Nora signed out put her two older entries back into memory, the next signed-out save wrote them into the phone's record with her uid, and Pam's sign-in was refused and never finished; a late failure of that read told Sue's family its history was in; and in H3, a read Olive left out that landed after Quinn's family was attached put Olive's two older entries into memory under Quinn and told Quinn's family its history was in while her own read was still out. H lands its read with nobody signed in, so a weaker guard passes it: `if (!eventsRef) return` or `if (!auth.currentUser) return` in place of `histRef !== eventsRef` gives 103 passed, 3 failed, all three in H3, with H and H2 green; a guard that drops every answer turns H3's own-read companion red. Each part of the fix reverted on its own (nine mutants, listed in docs/postmortems/2026-11-19-pre-sign-in-data-reaches-next-account.md) turns its own cases red, and the guard's two halves (M8, M9) each only its own. Its "booted" first passed on the PREVIOUS family's id (`window.LL.householdId` survives a sign-out); it now requires the family the server's `users/{uid}` names. With the fix, as the release ships (CACHE v379): 106 passed, 0 failed (the counts first recorded here, 24 passed and 13 failed on 909bd480 and 68 passed with the fix, then 59 passed and 30 failed on 909bd480, 83 passed and 6 failed on 1a488e43 and 89 passed with the fix, came from shorter versions of this test) |
| stale-family-emu | Real client on the Firestore + Auth emulators, one tab, two accounts, run through job.sh on 28 Nov 2026 against main 4e50b5e6. `app/store-firebase.js` as main had it (no reset, no late-answer guard): 36 passed, 16 failed, `STALE-FAMILY-MEMORY: FAIL`. At the door after Ann's sign-out, and in the gap while Bea's household snapshot was held, all eight household fields still named Ann's family (her id, roster, former nanny, pending invite and link, owner role, Pro); feedback Bea sent in the gap was accepted by the server stamped with Ann's family id; her family sheet listed Annabelle, Zinnia and the invited address; isPro() was true; Ann's pending invite, invite queue, join and first-run flag were still there for Bea; a sign-out from elsewhere left the same; and the two invite steps Ann started and whose answers landed after Bea booted put Ann's link token into Bea's memory, handed the link back, tried the invite for Ann's family as Bea, and filed the invitee as Bea's last invite. With the reset but no late-answer guard: 47 passed, 5 failed, all in L. With the fix: 52 passed, 0 failed. Mutants: the reset without formerMemberInfo and hhPendingLinks 28 passed, 3 failed (an earlier, shorter version of this test: S, G1, E); no first-run reset 48 passed, 2 failed (F); no guard after the link's commit 51 passed, 1 failed (L1); no guards in the invite form and createEmailInvite 49 passed, 3 failed (both L2 checks, and the page error from writing into the closed form). The avatar claim is not staged: it writes only for a uid in memberInfo, so it tries nothing on either tree |
| access-lost-emu | Real client on the Firestore + Auth emulators, run through job.sh on 29 Nov 2026 against main 6731b9de. Main as it is (no return-to-page check): 52 passed, 3 failed: R6 (with the household listener's error dropped in the SDK, the removed caregiver's page stayed on the family after the removal, and switching away and back put up nothing) and M's two checks that the return-to-page check asks the server at all. With the check: 55 passed, 0 failed. Mutants: the listener's own 1.5 s re-check puts up nothing, 38 passed, 6 failed (R to R5, her users doc kept the family; an earlier, shorter version of this test), R6 still green from the return-to-page check; any failed read counts as a removal, 52 passed, 3 failed (M: an offline answer and a token blip each put up the note, and her family pointer was cleared). The widgets lane's INTERNAL ASSERTION did not reproduce: not in R to R7 (R7 is its exact staging) on SDK 10.12.2, on 10.14.1 (SDK_DIR) or on the widgets-pipeline tree, and not in its own blob-sync section re-run at d32b84a8 and 0c078f6f. Emulated offline mode does not cut Firestore's open connection (a server read under it resolved in 1 ms), so M stages its doubts in the SDK |
| crash-report | The helper that prints where a page error happened (test/helpers/crash-report.js), real Chrome and a stand-in for the listen channel, 24 Dec 2026. `--self-test`: 7 broken copies, each red on its own check: receipts printed as replies, Chrome's ten lines of stack, the address query kept, a reply printed whole, printed every time, an earlier error using up the client's turn, frames that come in pieces |
| signout-page-emu | Real client on the Firestore + Auth emulators, 24 Dec 2026. The v518 app, before the fix: 13 of 49 red (the first version of the test). On the fixed tree, each on its own broken copy: no sweep, 34 red; a sweep of four named layers instead of everything, 18 red; nothing watching for late answers, T red; the page never opened again for the next person, stops at Ann's second sign-in; swept when the phone goes offline, O red; swept on a page nobody has signed in on, A0 red; no guard and no watch, E's redraw behind the note red; render's own guard gone, N's redraw while she reads the question red; the note's button not opening the page, N's question red (removed-records-ui too: 11 red) |
| signout-push-emu | Real client on the Firestore + Auth emulators, one tab, six accounts, run through job.sh on 5 Dec 2026 (79 checks). `app/index.html` and `app/store-firebase.js` as main had them (7a588daf): 41 passed, 15 failed, `SIGNOUT-PUSH-TOKEN: FAIL`. After Log out this device's token was still in the account's `push.tokens` (web and native), the device stayed opted in, its registration was kept and every push choice made on it (feed, news, marketing, quiet hours, feed gaps) stayed; the next account to sign in in that tab had the silent token refresh stored to it without choosing reminders, and at its first On those choices were written into its own `users` doc. With the first fix (f49d34e1, which reset only `push.enabled` and awaited the web lookup before queuing the delete): 53 passed, 3 failed: W (Ann's choices left on the device), B (Ann's choices in Bea's doc), S (with `getRegistration` held 10 s, past the 3 s bound, Eve's known token never left her map). Mutants of f49d34e1, recorded on the earlier 46-check version: no Firestore delete (4 red: W, N, O and Bea's own key); the whole map deleted instead of this key (2 red: her other phone's key); no opt-in reset (7 red, Bea's silent refresh among them); no native unregister (3 red); the wait unbounded (2 red: offline Log out still waiting at 20 s); no release on a sign-out from elsewhere (3 red, E); the native token not read (1 red, N). With the fix (CACHE v411): 56 passed, 0 failed. Second review round (CACHE v416) adds four sections. L: an entry logged 2.75 s into a Log out whose lookup is held lands in the family record (the flush now runs after the release, the last thing before teardown). WB: the web branch with no native spy and no remembered token (`getRegistration`, `getSubscription` and `firebase.messaging` stubbed): her web key leaves her map, `deleteToken` and `unsubscribe` run, her other phone's key stays. X: the lookup returns only after Bea has signed in, and the late job neither deletes the token nor unsubscribes. P: Ann's quiet hours off, medicine off and offers on survive Log out, sign-in and On (`cubbyAdoptRemindPrefs` now adopts quietStart, quietEnd, allow.critical, quietAllow.critical and allow.marketing). On the app code of d56f0a9d: 76 passed, 3 failed, exactly L, X and P. Mutants, one run each, 78 passed, 1 failed every time: no `dropKeys([webTok])` (WB key), no `deleteToken` (WB deleteToken), no `unsubscribe` (WB unsubscribe), no uid guard on `deleteToken` (X), no uid guard on `unsubscribe` (X). With the fix: 79 passed, 0 failed. Third review round (CACHE v418) adds X0, L2 and a check in P. X0: the lookup returns after Ann's Log out with nobody signed in, and the late job still runs `deleteToken` and `unsubscribe` (X's guard skipped them whenever the uid had changed, nobody included; X0 is the companion that lets X go red the other way). L2: a second entry logged while the flush's write of the first is held in the network (request interception) still lands (the flush repeats while the timer is re-armed, at most three times). P: a prefs sync from a device that is not On since its Log out leaves the account's `push.enabled` true (`pushPrefsShape` writes `enabled` only when true; only Off writes false; companion: Off reads false). On the app code of afe045b5: 90 passed, 3 failed, exactly L2, X0 and P. Mutants, one run each: guard without `!w||` (X0), guard always true (X), flush bound 1 (L2), `enabled:!!cfg.enabled` back (P). With the fix: 93 passed, 0 failed. Not covered on the phone, and owned by the server-side token-ownership thread: an offline Log out whose delete never lands, a sign-out from elsewhere (E leaves her key), and the next account reusing the same FCM token |
| nav-links, nav-links(live) | production on 17 Nov 2026, asked as a browser asks (`Sec-Fetch-Mode: navigate`): the sign-in link `/__/auth/action` and a game link `/g/<code>` both answered the 404 page with status 404 (0 of 2), while a plain request got Firebase's handler and the game page. Its first version asked with `fetch()`, whose `sec-fetch-mode` is always `cors`, and PASSED against that same production (2 of 2); the self-test now fails a live half that uses `fetch()` (seen red by putting it back). The matcher is red on this repo's 404 page at status 404 and at 200, and on the wrong page at 200 |
| design-doc (class vocabulary) | 17 Nov 2026: red on every tree since the iPhone keyboard fix ("doc says 696, code says 698") with no CSS changed: a script that injects a `<style>` was read whole, so `r.bottom >` and `a.closest ?` counted as classes, as 157 JavaScript words already had. It now reads only such a script's strings, and a planted script must give its two CSS classes and none of `bottom`, `closest`, a comment's or a lone `'.row'`'s. Put back to whole-source reading: 698 against the doc's 536, red; with comments kept, the planted check is red |
| local-author-sync-emu | `app/store-firebase.js` put back to 909bd480 (v370), real client on the Firestore + Auth emulators, 19 Nov 2026: 24 passed, 11 failed, `LOCAL-AUTHOR-SYNC: FAIL`. Red: the first sign-in of a parent whose phone holds an entry or birth weight stamped `'local'` (she never boots), a signed-in push of a `'local'` entry from a direct write and from a ticked ritual (never reaches the server, and it leaves her phone), and an owner's edit of a caregiver's entry from a copy that lost `authorId`. With the fix: 35 passed, 0 failed |
| preg-week | 17 Nov 2026 a full run on a loaded machine failed "every pregWeekStart(n) is the exact instant pregWeek() first answers n": two clock reads raced. Under a page clock that ticks on every read the old check is red on every week and the new one (clock pinned to 18 Nov 2026 1 pm, instants frozen with window.__clockPin, both branches, midnight, month end and year end) green; half-week, local-day and rounded product mutants are red |
| ios-signin | the v370 pre-push of 17 Nov 2026 failed "the email row offers a CODE" (toggle null): on an iPhone user agent Firebase Auth waits for apis.google.com before the first auth state, and the test read after a fixed 3.5 s; holding that script 6 s reproduces the exact line. Now Chrome resolves no host but localhost (the test cannot reach Google), every read waits for its condition and settled states are re-read after 400 ms; product mutants (no card, no code request, no room above the keys, room left behind, no sign-in, the lift undone after 250 ms, the padding back after 200 ms, the card 40 s late) are each red |
| getstarted | a full run of 17 Nov 2026 failed "with nothing logged the card is up" (null): store-firebase.js had not run in that document (a lost boot file reproduces it line for line). load() now waits for a booted, signed-out app, then dwells 1400 ms to keep the old reading window, and a lost file fails by name instead of being retried; K1, K2 and K5 (the card auto-dismissed 1.2 s after load) are red |
| dose-membership, dose-button, dose-emu | 20 Nov 2026 on 909bd480's own worker.js and sw.js: dose-membership 17 of 75 red, dose-button 20 of 39 red, dose-emu 7 of 9 red with zero writes (an on-schedule "Log it" tap answered already:true and saved nothing). Then the release review's stale every-X schedule (the previous slot tapped 5 min after its due, and a partner's in-app dose 8 min late) was red on 55876b99 (76/2, 10/1) and green on 344f8725, with a control that a dose in THIS slot is still reported |
| brand-py (CI's Linux) | red on GitHub's `gates` job since 16 Nov 2026 (run 43826307386; again 45308977908, 24 Nov), "79 passed, 2 failed", green on the Mac: the same pinned Pillow on Linux writes other PNG bytes, and two checks compared the committed, Mac-made icons byte for byte with files made on the runner (the miniature tree's 60pt@3x AppIcon against the committed apple-touch icon, and `set --frame`'s way back, "files not back": cap-web/logo.png and five icons). Reproduced on the Mac with `CUBBY_BRAND_SIM_ENCODER=rle` (every brand writer deflates with zlib's Z_RLE: same pixels, other bytes; `tools/brand_style.py`): brand.py of 0428c528 under it fails exactly those two, 79 passed, 2 failed, as on CI. The mode is decided by the encoder alone, never by the committed tree: `ENCODER_FINGERPRINT` in `tools/brand.py` is the sha256 of three 1024px images made in code (ramps, SHAKE-256 noise, stripes, a checkerboard, a ring of alpha, and a palette image with transparency) saved as the generators save PNGs, recorded on the founder's Mac with the pinned Pillow (`python3 tools/brand.py --encoder-fingerprint` prints this machine's). It matches: round trips byte for byte, and every committed icon and card made from the master must also be this encoder's own bytes, or the run FAILS naming it as tree drift. It differs (CI; the simulation): the same mode, size and decoded RGBA pixels, with the registry's files, the logo URLs and app/sw.js exact. The mode is named in those checks and on the last line (`BRAND-PY: PASS (round trips ...)`). Round 1 let the tree pick the mode, and the review of 24 Nov showed the hole: `og/faq.png` re-saved at compress_level=1 (same pixels, 37415 -> 64508 bytes) with its pin replaced, or the same for `icons/icon-192.png`, moved the Mac to pixel mode and brand-py passed. Both are now red on the Mac in byte mode (86 passed, 2 failed each: "tree drift: og/faq.png" or "icons/icon-192.png", and the way back's "files not back"; brand-images still PASSes the card one, so brand-py is the gate that holds its bytes). Mutants: one pixel of a round-tripped `icons/icon-192.png` one level off, red in both modes ("files not back: icons/icon-192.png"); `ENCODER_FINGERPRINT` one digit wrong, red on the Mac (the run drops to pixel mode and "the recorded fingerprint is not stale" fails, since this encoder makes every committed icon's bytes); `set`/`native`'s refusal removed, red ("refused ... naming the switch"). Built in: the fingerprint and the drift probe must both see Z_RLE as another encoder; the drift probe must name exactly `icons/icon-192.png` and `og/faq.png` when both are re-saved at compress_level=1 in a scratch copy pinned to this encoder's own bytes (byte mode only); and a one-level change to one pixel of `icons/apple-touch-icon.png` must be found, and only it, in either mode. `set` and `native` refuse to run while `CUBBY_BRAND_SIM_ENCODER` is set, except in the self-test's own scratch trees. Not proven until CI runs: that Linux's fingerprint differs (if it matched, brand-py would fail there naming every icon as drift, never pass falsely) |
| signin-delivery | 92 checks. `SIGNIN_DELIVERY_WORKER=<worker.js of 274848d4>`: 66 red (no sendRef, no `signin_send` line, no `/api/signin-status`, and cooldown keys of the form `cooldown.cubby.internal/code/<the normalised address>` holding the address). Against `worker.js` of fe9edbda: 7 red, all in section 6b (a cooldown answer inside the minute carried no state, so the panel said "use that one" over an email the status route had found undeliverable). Against `worker.js` of 24c349f5 (round 7, R6M2-2): 3 red, `cooldown-looks-itself`, `cooldown-look-kept` and `cooldown-look-bounded` (nothing had asked the status route yet, so a reload's cooldown answer carried no state over a suppressed email). `--self-test` breaks this tree's `worker.js` eighteen ways in memory (the log line carrying the address, a refusal logging Resend's message, a debug line or the answer carrying Resend's email, a 403 read as an answer, suppressed read as sent, the cooldown keyed by the address, no same-origin guard, polls in the code bucket, no lookup bound, a settled answer asked again, no timeout, the cooldown forgetting what the status route learned, passing on a state that is not settled, passing on whatever its own look said, looking before it checks the address, never looking itself, keeping the sendRef itself) and each turns its own named check red; the lookup-bound and settled-asked-again mutants also turn the cooldown's own `cooldown-look-bounded` and `cooldown-look-kept` red. The absence checks (no address in a line, a key or an answer; no Resend read for another exact address) have `leak-matcher-works`, `cache-matcher-works` and `cooldown-looks-itself` (the same read count seeing the one read); `cooldown-unasked-no-state` and `cooldown-sent-no-state` are the companions to the state checks |
| signin-delivery-workerd | 15 checks. `SIGNIN_DELIVERY_WORKER=<worker.js of 274848d4>`: 10 red on workerd, among them "asked with the key the old Worker used (the address), the cache has nothing": workerd's own Cache API held `{"hasCode":true,"hasLink":true,"who":...}` under `cooldown.cubby.internal/code/<the normalised address>`. Against `worker.js` of fe9edbda: 2 red, the cooldown answers carried no `state`. Against `worker.js` of 24c349f5: 1 red, a reload before any status ask got a cooldown answer with no state over a suppressed email (round 7: the cooldown now looks once itself) |
| ios-signin (whether the email went) | against `app/store-firebase.js` of 274848d4 (a copy of the tree): 12 of 40 red, the undeliverable and delivered notes, the asking itself, and "We already sent an email ... so use that one" after a Resend inside the minute. The companions were seen red on mutants of this tree's client, in copies of the tree: 'unknown' read as delivered (the unknown parent's panel changed, 3 checks), the note closing the code box (the undeliverable parent could not type her code, 2 checks), asking with no sendRef (the older-Worker parent was asked about, 1 check), a delivered answer clearing her digits (1 check), the note promising a code in an email that had none (1 check), and the watch dropped on a cooldown answer ("use that one" came back over the undeliverable note, 1 check). Round 6 (the skeptic's M-S1, M-S2, M-S4, M-S8; ten parents, 65 checks, the schedule-only parents on a page clock 4 times fast): against the client of fe9edbda, 9 of 65 red ("Wrong email?" then the same address inside the minute said "use that one", cached and not cached; a reload inside the minute said it too; a wrong code wiped the note, an undeliverable answer after it had nowhere to go, and Resend and "Wrong email?" went with it; the status line was hidden until its words came, and a redrawn one arrived with its words). Mutants of this tree's client, each red: "Wrong email?" dropping the watch (2), a cooldown answer's state ignored (1), Firebase's fallback sender keeping the old note (1), a code error wiping the note (4), the line hidden until it has words (1), the words put in with a redrawn line (1), no stop at all (2: the parent who signs in and the parent whose panel is removed), a stop on being signed in alone (1: the removed panel), and asks every few real seconds (4, among them the waits the panel asked for). Round 7 (the founder's reading: Suppressed; R6M2-1 to R6M2-5 and M7-3, M7-4; eighteen parents, 118 checks, the stood-in keyboard dropping when focus leaves a field, as on an iPhone): against the client of 24c349f5 in a tree copy, 28 of 118 red (the undeliverable, delivered and slow lines under the keys at 375 and 320 px, the empty code box kept focused under "no code is on its way", a wrong code's error under the keys, no "it can take a few minutes" line with an unknown answer, with no sendRef, after a reload's cooldown answer, or before a late bounce, "Resend email" offered under an undeliverable note, and the 320 px email and code rows running to the screen's edge, 22 px left and 0 right). Mutants of this tree's client, in tree copies, each red: the round-6 skeptic's `else if (!(mailWatch && !res.fallback)) stopMailWatch();` (1: another address inherited the first one's note), no blur (2), a typed box let go (2), any line letting go of the box (2), the fit ignoring the note (8), a code error not refitted (1), the slow line drawn before the 45-second ask came back (1, its answer held 400 ms so the gap is measurable; without the hold this mutant passed once on a 2 ms margin), the slow line kept over a later bounce (2), no slow line without a sendRef (2), "Resend email" kept (4), the row without `width:100%` (2), and the note scrolled to the top with the buttons above it (2: the Google and Apple check, which the 24c349f5 client passes because its buttons sit above a fitted box). Round 7, pass 2 (the skeptic's R7M-1 and R7M-2; twenty-four parents, 140 checks): against the client of 275876d1 in a tree copy, 4 of the six new parents' 22 checks red: back from Mail 60 seconds after the send (the page frozen with CDP's `Page.setWebLifecycleState`, as iOS suspends an app off screen) she had the slow line 9 real seconds (37 on the page's clock) after her return, at the asking chain's 45-second step; back at 30 seconds it came at 67 seconds; with the page's `Date.now()` a minute ahead of its timers (a phone that slept) it came at the third ask, not the first; a status route that never answers held it to 32 real seconds. The parent with no sendRef (the companion, one 45-second timer) and the liveCode parent were green there. Mutants of this tree's client, in tree copies, each red: the slow line after a liveCode answer (1, with `old` as its companion), no give-up on a hung ask (1), an ask already on its way not counted as due (1), no ask made at once when the 45 seconds come (1), the line drawn by the timer without an answer (1), the timer acting after a settled answer (1), no wall-clock half (1) and the wall clock alone (4) |
| mail-delivery-self | the checker's `--self-test` against a stand-in Worker on 127.0.0.1 (a port in `EMU_PORT_RANGE` when one is set), on a clock of its own so nothing waits. When it had 6 checks, a checker that always says ok failed 4 of them (a suppressed address answered delivered, every answer unknown, no sendRef, a status that never settles), and a live mode that starts on `--live` alone failed the refusal check. Round 6 (skeptic M-S7): fe9edbda's `check()` (all three emails asked at 8, 12, 20, 30 and 45 s, a 429 read as unknown), run under this self-test, fails 2 of 8: the world with the status route's own 5-a-minute limit where two emails settle only on their third ask (it ended unknown, unknown, 6 asks refused) and the every-ask-refused world (it blamed the key); the new round-robin with a 2-second gap instead of 15 still gets the answers but fails that world's "no ask refused" half (25 asks refused); and a 429 read as unknown on the new schedule fails the every-ask-refused world. The live run (`--live --yes-send-real-email`) sends three real emails to Resend's test addresses and has never been run; it needs the founder's yes |
| node-parity | 15 Dec 2026, PR #90: CI's tree 8/8 shard ran out its 45 min twice, silent, inside one gate. On Node 24 and older `server.close()` waits for the idle socket Chrome leaves open; the Mac runs Homebrew node 26, CI ran setup-node '22'. Now `.nvmrc` says 26 and all seven setup-node steps name it (`node-version: '26'`: the CEO asked that the workflow itself say which Node CI runs), teach.yml's '20' included (no reason of its own: stdlib only, and already run under 26 by gates.js). The checker against main 3989e21a's files (`--root=`): 9 FAILs (no `.nvmrc`, six steps on 22, teach-guard on 20, the test/ cache keyed `node22`). `--self-test` stages each rule red (a step back at 22 or 20, `lts/*`, no version, `node-version-file` in place of a named version, both set, a job that runs node with no setup-node, the test/ cache keyed without `.nvmrc` on `actions/cache`, `cache/restore` and `cache/save`, no `.nvmrc`, four `.nvmrc`s that are not a bare major, the running node as 24, the first node on PATH as 24, no node on PATH, a tracked test/package.json with `engines.node` "22.x") and three companions green (`engines.node` "26" and "26.x", a real shim first on PATH running the same major, the real tree). Each of eleven rules cut from the checker in turn (then restored) turned its own case red. On a real Node 24 (`PATH=<node 24 bin>:$PATH`): `NODE-PARITY: FAIL`, naming the binary and `brew install node@26` / `nvm use`. Skeptic fixes (15 Dec): mutants of the checker, each red, then restored: the cache rule back to `actions/cache@` alone (2, restore and save) or without `save` (1); the PATH rule without its version compare (the shim companion); the engines rule (now `git ls-files`, exactly "26" or "26.x") accepting anything, refusing "26.x", or listing only the root package.json. `.nvmrc` is in `.assetsignore` (deploy-excl red with it dropped: `missing: .nvmrc`), and it also sets the Workers Builds deploy build's Node, so the PR's "Workers Builds: cubby" check proves a bump. The named-version rule (15 Dec, later): the checker with its `node-version-file` refusal cut is red on 2 staged cases, and the lane's own `node-version-file` workflows fail it on all 7 steps. |
| boot-wait | Booted is three conditions and nothing else decides it, each red without it (16 Dec 2026, `test/helpers/boot-wait.js` mutated in a temp copy, run against the real app): a new document, without it R6 red (2: the document the last ready() saw counted as a boot); the e2e boot (window.LL.role), without it R5 red (3: store-firebase.js lost under a screen and state that look booted); the seed in state, without it R4 red (5: a record gone from storage passed as a boot). Each half of the seed in state is held on its own (18 Dec 2026): with only the babies' ids checked, R4p red (3: her pregnancy gone from storage, her baby kept, passed as a boot); with only the pregnancy's id checked, R4b red (3). R4 wipes both at once, so neither of those mutants turned it, and both gates that wait on it seed no babies: for them the pregnancy half is the whole condition. LL.auth, boot's cover, the splash and "state exists" are read for the message only: no staged failure ever turned on them (the e2e boot sets LL.role and runs Store.load() in one turn, and its callback puts the seed in state and takes the cover down together). Under ?e2e=onboard the seed is not checked, since that boot empties state on purpose: without that, O red (2, "missing: the seed in state" with her record still in storage), and the helper of 4dce9338 is red there too. Also red: ready() always yes, in every case from R1 to R6 (how many checks fail is the machine's: R2's plain reload can hit its 60 s timeout and take R3's stage with it); deaf to failed loads, "which file did not load" in R1, R2, R3 and R5 (4); seconds rounded to whole ones, R6's "within 1.5 s" (1, it printed "2 s"); with { seed: false } (preg-deeplink's arrivals) the message saying stored=yes whenever anything is stored, R6 red (1: it must say stored=unchecked, since no record was named to compare). The harness itself: a stage whose arm throws (H) against 4dce9338's red(), 4 of 4 red (the throw left red(), which in the gate skipped every case after it); red() grading a reload that never happened, 1; no plain reload after a stage that failed, 1; O on ?e2e=1 instead of onboard, its "the stage is real" check, 1. The real helper: 52 passed, 0 failed (18 Dec 2026). R2 runs under the service worker, which serves store-firebase.js cache-first: page-level interception never sees that request, so R2 drops the script from the worker's cache and fails the worker's own fetch |
| kick-baseline, preg-deeplink (boot) | 15 Dec 2026, store-firebase.js failed on one reload (kick-baseline section 11, preg-deeplink section 8), service worker bypassed and under it, in a temp copy: each gate as it was printed CI's lines of 13 Dec exactly, kick-baseline "80 passed, 1 failed" with got "Cannot read properties of null (reading 'kicks')", preg-deeplink "55 passed, 2 failed" with got null and {"n":null,"dates":[]}. Waiting on test/helpers/boot-wait.js, both print `BOOT FAILURE after the reload in section 11` (or 8), naming app/store-firebase.js (net::ERR_FAILED), the e2e boot not reached, the splash's failure card, the service worker on or off, and stored=yes. Unstaged, 4 of 4 green each through job.sh. The fixed sleep was not holding a reading window: after a plain seeded reload (four seeds probed) nothing changed the sheet, state or #app for 1.8 s, and an arrival by link now waits for the link to be taken before its own 900 ms (kick-baseline 25 s, was 53; preg-deeplink 49 s, was 84). 16 Dec 2026: an arrival by link waits for the boot only ({ seed: false }) and leaves her record to sections 1 to 4. Staged in a temp copy, a ?stage=planning link that replaces an expecting record as the link is stashed at load: preg-deeplink of 4dce9338 stopped at section 1 with `BOOT FAILURE after arriving at ?stage=planning in section 1` and stored=other (0 passed, 1 failed, sections 2 to 9 never ran); this one runs to the end, 44 passed, 13 failed, "her record is the same record" (got pSTAGED) and its section 1 neighbours, and section 4's sweep naming stage=planning. The same replacement 350 ms later, in runDeepLink, both name the same way (45 passed, 12 failed). 18 Dec 2026: section 4's sweep keeps her pregnancy's own id (the seed sets it, so it is the same on every boot; only the nested ids uid() makes per boot are dropped). Staged in a temp copy, ?go=bag swapping her record for an identical copy under a new id as the link is stashed: the sweep without the id passed, 57 of 57; with it, 56 passed, 1 failed, "all 13 destinations left the record identical". The real tree, 57 of 57. kick-baseline's first load that never booted (staged: store-firebase.js empty) went to the top-level catch, a stack trace and exit 2 with no FAIL line and no verdict; it now prints `BOOT FAILURE after the first load` as a failed check and ends KICK-BASELINE: FAIL (1 passed, 1 failed, exit 1), as preg-deeplink does |
| children-list-emu | Real client on the Firestore + Auth emulators, two phones, 20 rows, run through job.sh on 25 Dec 2026: 169 passed, 524 s. On the app before the change N, T, G and O were red, the control Z green. children-list-mut runs only the copies, the rows are this gate's: 7 of 7 caught, each by its own rows, 369 s. Row E holds a transaction's commit on the wire: Firestore (10.12.2) keeps every other save of that phone back while one is under way, and nothing that arrives is shown, so nothing the app does by itself may start one |
| saves-ask-first-emu to emu5 | Real client on the Firestore + Auth emulators, 26 Dec 2026: two phones of one family change the same part of its record, and both changes stay. Also with no signal, with an answer that comes late or never, with a second tab of the same phone, when the page dies before or after the server is asked, after a sign-out, and with an older version on the other phone. A new account's first child, added in the welcome: "Saved for your family" is ticked only once the child is on the server, and never after a refusal. What she writes in her pregnancy, and an entry, while the server's answer about a family change comes in, go out by their own timer and not with the answer. A row marked "OPEN" is printed and not judged: it does what the app did before. saves-ask-first-mut1 to mut5 take one half out of the app at a time, and the rows named beside it must turn red |
| links-tidy-emu | Real client on the Firestore + Auth emulators, 26 Dec 2026: with an invite link that still waits, Cubby starts without writing, and what she logs reaches the server at once, also when the page dies right after. A used link is still tidied away. While a save of hers waits, nothing about the links is read. links-tidy-mut takes out one half at a time: "nothing to do, so nothing is written", "nothing is read while a save waits" and "a save made while it reads goes first" |
