# Cubby pre-launch measurement

What is measured before launch, how to read it, and what to do when it breaks. The pilot targets below are proposals: the founder decides what is run and when anything is promoted. This repo is public, so real counts stay in the private reports, never here.

## The decision

Can the next caregiver reliably find the right answer faster? The primary outcome is a correct, unassisted handover. Two authors logging is useful evidence of adoption but a reader can benefit without ever writing. Neither screen opens nor invitations prove a handover. The percentages below are proposed pilot criteria, not market benchmarks.

## Evidence and gaps

Do not compute conversion from the weekly report: internal membership, eligibility, backdating and invite coverage are not reconciled there. A redeemed or revoked invite may no longer exist, so invites and joins must never be divided.

Use the existing first-party daily Worker snapshot, D1 and Monday digest. No additional Firestore reads for the new metrics. The detailed usage path is configured off. Anonymous app.opened counters are device-days, never unique families. No tracking SDK, replay, raw links, child attributes or clinical data in the new output.

## Work queue

| When | Owner | Work and required evidence |
|---|---|---|
| Done | Engineering | Cohort calculator, weekly digest, `--check` exit status, paired-task scorer and the daily watch. |
| Before pilot | Release owner | Recheck the open release blockers. Use synthetic records. Reconcile current internal owner list against test households, including transferred accounts. Verify two devices can join and revoke access. |
| Before pilot | Data owner | Run a staging comparison with known fixture counts. Confirm anonymous step collection separately. A nonempty exclusion list does not establish completeness. |
| Days 1–3 after readiness | Research | Five dry runs with fictional data. Debug prompts and timing. Freeze scripts before scoring. |
| Days 4–10 | Research | Run 20 independent pairs with identical instructions. Report accuracy, paired speed, sync lag, failures and both task orders. Do not pool dry runs. |
| Days 11–21 | Product | If the paired gate passes, expand privately to 50 new baby households on a dedicated pilot environment. Wait 10 full days after the last household joins. Use a single frozen snapshot before the oldest turns 30 days. Do not sum overlapping snapshots. |
| Before public growth | Engineering | Replace full scans with bounded incremental aggregates. Test replay, late edits, deletion, offline retries and a 10k-household fixture. Compare daily counts to reference calculations before switching. Keep the existing read cap. |
| Decision | Founder | Review raw numerators, denominators, cohort mix, uncertainty and unresolved failures. Passing the screen permits a larger pilot only. Public launch requires an explicit fresh decision. |

## Pilot instructions

Use two matched fictional timelines. Each has six entries including a completed feed, a later nappy change and a completed nap. For set X the last feed is 07:15 and the nap ended at 08:40. For set Y use 14:10 and 15:35. Provide identical information in the family's usual shared method and Cubby. Swap the timeline assignment across pairs. Randomly balance the task order in blocks of four. A starts with the usual method and B starts with Cubby. Give both tools equal preparation time. One independent pair per household, one row per pair.

Ask the incoming caregiver to identify the last feed time and when the nap ended without asking the other adult. Time from the prompt to both answers. Score correct only if both answers match without help within 120 seconds. Stop at 120 and score failures as 0. Separately time a newly acknowledged online save until the other device shows the right record. A timeout is 120. Flag missing, duplicated, incorrectly attributed or wrong-family records as a stop. Never time a real care decision.

Enter rows in a private local CSV outside Git. No header, notes, names, household keys or identifying details. Columns in order are order A/B, usual seconds, usual correct 0/1, Cubby seconds, Cubby correct 0/1, sync seconds, lost or wrong 0/1. Durations are whole seconds. The first two durations must be at least 1. Score the full set and review results by order for learning effects. Delete temporary rows after aggregate review.

    node tools/handover_pilot.mjs < /path/to/anonymous-scores.csv

The score requires 20+ balanced pairs, at least 15 correct in both conditions, at least 90% correct on Cubby, no reduction in correct count, median within-pair time reduction of at least 30% among dual successes, zero online sync delays above 10 seconds and zero integrity incidents. Include failed trials in accuracy. A single severe incident overrides speed. This is a usability screen, not a population effect estimate.

## Product metrics and proposed private expansion thresholds

Use the current baby stage only, excluding configured internal owners. Age starts at household creation. Active pregnancy supersedes baby in the existing stage function. Stage changes can move a household between reports. This is not a signup conversion funnel. Freeze the pilot population or implement stage-at-enrolment before comparing acquisition cohorts.

| Signal | Numerator | Denominator | For 50 mature households |
|---|---|---|---|
| Week-one routine | 3+ care documents over 2+ UTC dates in [0,168h) | Age 7–30 days | 25+ |
| Week-one shared care | 2 authors on the same UTC date within that week | Age 7–30 days | 10+ for a shared-care pilot |
| Return | Activity in week one and [168h,240h) | Age 10–30 days, including non-activators | 15+ |

Report exact counts even for zero. No eligible households means unknown. The rolling cohort uses editable event times, not verified save or visit times. Backfilled or deleted data, multiple households per family and changes of owner can bias results. Never add these figures to the legacy funnel or infer acquisition or causal impact from them. Before growth, validate immutable first-confirmed-write timing and a non-identifying daily cohort series.

## Observability and response

    node tools/funnel_report.js --check
    node tools/funnel_report.js --days 14

`tools/daily_watch.js` runs the first command every morning, with an app and a sign-in check, and notifies when something changes. Install it with `node tools/daily_watch.js --install`. Exit 0 means seven successful daily rows, expected latest impact contract, filter configured and reads below threshold. It says nothing about product readiness. Exit 2 indicates a measurement hold. Exit 1 means investigate reporter or access failure. Never turn missing data into zero. The Monday email comes from the Worker that writes the snapshot, so it cannot report its own outage; the daily watch can. The email needs the `ALERT_EMAIL` secret, and test homes are only left out once `INTERNAL_UIDS` is set.

| Signal | Action |
|---|---|
| Missing or failed day, malformed counts, absent internal filter | Pause decisions. Check D1, Worker cron, release and filters. Reconcile seven complete days. |
| Snapshot at or above 12,000 reads | Investigate scan growth. Do not raise the 15,000 limit. At 10k total households and 5k recent event docs those two queries alone exhaust it. |
| Sign-in canary failure, confirmed save missing, duplicate, cross-family exposure | Stop pilot, isolate build, preserve sanitized reproduction steps and retest with two devices before resuming. |
| Online sync above 10s or missing offline replay | Reproduce in browser and installed PWA. Check save acknowledgment, pending state, reconnect and second-device rendering separately. |
| Metrics healthy but parents still ask each other | Observe paired tasks. Check whether the last record, author and timestamp are understandable. |

Next instrumentation gap is an independent synthetic two-device save/read/revoke canary. Track attempts, successful acknowledgments, second-device visibility, timeouts and recovery by build and surface using fixed categories only. Keep offline queue time separate from online latency. Do not silently enable detailed usage collection or send sensitive payloads. The current patch monitors snapshot health and supplies a manual pilot test, not a deployed end-to-end monitor.

## Local checks

    node test/prelaunch.test.mjs
    node tools/handover_pilot.mjs --self-test
    node test/funnel-core.test.js
    node test/funnel-worker.test.js
    node tools/funnel_report.js --self-test
node tools/daily_watch.js --self-test
    node tools/tracking_plan_check.js

Before release run the repository's full integration gates including the Firestore emulator. The changes are additive in snapshot bodies. Older snapshots are labeled unavailable. Roll back the Worker and reporter together if needed. No data migration required.
