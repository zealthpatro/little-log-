# Post-mortem — A correction made just before closing went back to the old value

- **Date:** 2026-12-24
- **Severity:** P1 (a parent's corrected entry went back to the old value, with nothing said)
- **Duration:** present since the outbox was built (26994dbf, 14 Nov 2026) → open
- **Status:** OPEN
- **Author:** CDO session, from a finding by the skeptic who read the "Add to my Cubby" design

## What happened
A parent logs a feed of 90. Before the server has answered, they correct it to 120 and close Cubby. When they open
it again the feed says 90, on the phone and on the server. An entry logged and removed at once can come back the same
way. Nobody reported it: it was found by reading the code while another change was being designed.

## Impact
Entries in the baby's log, changed again before the first save was answered, with Cubby closed within moments of the
change. Usually that is a short time. With a slow connection or no signal it lasts until the server answers. We cannot
tell whether it has happened to a family: nothing records a correction that was dropped.

## Root cause
A save made while the page is closing is not kept by Firestore, so Cubby also writes an outbox: each entry the server
has not confirmed, with the version the server held before (its base). The next opening puts an entry back only if the
phone's copy still equals that base. Otherwise it takes the difference for somebody else's newer change and leaves it.
But the phone's copy can also be the parent's own first save, which Firestore did keep. That is not the base either,
so the outbox took it for somebody else's change and dropped the correction it was holding.

## 5 Whys
1. **Why did the feed go back to 90?** The next opening had the correction in the outbox and did not use it.
2. **Why did it not use it?** The phone's copy was not the version the server held before the feed was logged.
3. **Why was that taken for somebody else's change?** The outbox kept only that one version. The saves in between, the
   parent's own, were not written down anywhere.
4. **Why were they left out?** The outbox was built on 14 Nov 2026 for an entry logged and closed within 350 ms, where
   there is one save and nothing in between. A second save was thought of, but only for when the server answers the
   first one while the page is still open.
5. **Why did no test see it?** The test for a second save ended on the page that made it, and never opened Cubby
   again. The browser test only ever changed an entry the server already had. **Root cause:** we compared what the
   server had with what the parent has now, and forgot the parent's own saves on the way.

## How it was seen
On the code live that day (v516), `test/quick-close-emulator.test.js` section F corrected 90 to 120 and closed the page
49 ms later. The outbox held 120, and the phone and the server both ended at 90 (2 rows red). With the fix, 38 of 38.
With the fix broken so that any version is accepted, a partner's real change was overwritten and section G went red.

## Contributing factors (blameless)
- The emulator answers in a few milliseconds. This needs a first save that is still unanswered.

## What fixed it
The outbox also carries the parent's own last five unanswered versions of an entry, and the next opening accepts any
of them as a base (`noteEvWrite`, `buildOutbox` and `replayOutboxEvents` in `app/store-firebase.js`). A version that is
none of theirs is still left alone.

## Corrective actions
| # | Action | Type (Fix/Prevent/Process/Doc) | Status |
|---|--------|--------------------------------|--------|
| 1 | The outbox knows the parent's own unanswered saves | Fix | IN REVIEW |
| 2 | `test/quick-close-emulator.test.js` F and G, `test/quick-close.test.js` 4b | Prevent | IN REVIEW |
| 3 | A first save that goes out after the reopening still replaces a partner's change to the same entry. Part of the one rule for saves (T118) | Fix | OPEN |

## Lessons
- The same mistake as [the second of two quick saves](2026-12-24-second-quick-save-lost.md), found the same day.
  Both compared what the server had with what the parent has now, and forgot the parent's own saves on the way. Any
  check that asks "did somebody else change this?" has to know every version this phone has sent.
