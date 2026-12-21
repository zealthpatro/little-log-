# Post-mortem: a pregnancy moment saved offline was lost when Cubby closed soon after

- **Date:** 2026-12-20
- **Severity:** P1 (live data loss, no workaround a parent would know to use)
- **Duration:** latent since 2026-06-14 (1e859d57) → fix in review (branch claude/personal-docs-outbox)
- **Status:** OPEN (fix in review; not yet merged)
- **Author:** red-team fixes lane

> Blameless. Each "why" says whether it was seen or inferred.

## What happened
On 2026-12-19 the private pregnancy photo test's offline-reload section went red once in a timed gate run on a
busy machine: after a reload the photo had reached the server, but the moment it belonged to had not. Two green
reruns did not settle it, so the section was run again with the moment's document dumped at 20 s and 60 s after
the reload.

Seen on 2026-12-20:
- On #110's branch, under load and also at normal load, the moment was gone at both times. The server's journey
  document had none, the page's own state had none, and Firestore reported nothing still waiting to send.
- On main (b6b804aa) the same: gone from the server and from the page at 20 s.

For a family this reads as follows. She is offline (a clinic basement, a flight), saves a moment, an appointment
or a weight, and Cubby is closed or swiped away soon after. She opens it again online. What she saved is not
there, on her phone or anywhere else. A photo saved with the moment may be there with nothing pointing at it.

## Impact
Anyone expecting, on any build since 2026-06-14, who saves offline and closes Cubby soon after. Three documents
share the gap:
- her pregnancy journey (moments, journey cards, appointments, the plan and the rest);
- her private health categories (weights, blood pressure, glucose, symptoms, her mood notes, her care team);
- on a partner's phone, his edit to her shared preparation checklist.

Not affected: entries, the household record (names, milestones, vaccines, medicines, settings) and her
kept-after-loss memories. Each already has a copy written to this phone at once and put back at the next boot.
No data reached anyone it should not: this is loss, not exposure.

## Root cause
The write is never issued before the close. Her own documents are written only by the debounced push: a save
schedules it 350 ms later, and an app closed inside that window ends before the timer fires, so Firestore is never
handed the write. Firestore's offline persistence is not the cause: it keeps what it was given, and it was given
nothing. Nothing else on the phone kept the edit, so two things then combine:
1. **Seen:** a save made offline and closed at once is not in Firestore's local queue after the reload. The
   regression test ends the page's process the way a phone reclaims an app (no pagehide, no last flush): the edit
   is lost every time on main. A polite close that lets the page run its flush hid it, which is why the first
   runs were only sometimes red.
2. **Seen in code:** at the next boot, `knownPregJourney` is null, so `applyPregJourney` judges nothing on the
   phone as unsaved and takes the server's copy over the phone's. Health and the checklist fold the same way.

## 5 Whys
1. **Why was the moment gone after the reload?** The boot took the server's journey, which did not have it, over
   the phone's, which did (seen: page state empty at 20 s and 60 s).
2. **Why did the server not have it?** The write was never sent: the push waits 350 ms after a save, and the app
   was gone before then (seen: nothing pending after the reload, on every run that ends the page's process).
3. **Why did the boot not keep the phone's copy?** Its only test for "this phone holds an edit it has not saved"
   compares against the last signature it synced this session, and a fresh boot has none (seen in code:
   `if (knownPregJourney && state.pregnancy)`).
4. **Why was there no other record of the edit?** On 2026-11-14 (26994dbf) entries and the household record got
   an outbox: a copy in localStorage, written at once, put back at boot against the base it was made on. Her own
   documents had left the household record on 2026-06-13/14 (72ed5d76, 1e859d57), so they were not in it, and
   the outbox was built around the household's writes.
5. **Why was that gap not seen?** Every quick-close test exercised entries and the household record. No test
   closed the page within the push's debounce after an edit to her own documents, so nothing could go red for
   them. → **Root cause:** a save path (her own documents) whose write is issued only after a delay, with no
   durable record of the edit in the meantime, and no gate that closes the page inside that delay.

## Contributing factors (blameless)
- The outbox commit's wording ("an entry logged just before a close is kept") read as covering every save.
- A whole-document `set` cannot be merged at boot without knowing what it was based on, so a fix needs a base.
- The test that caught it was written for a different promise (photos stay private) and caught this only under
  load at first. A single red row that later went green was nearly put down to the machine.

## Found in review of the fix (and fixed in it)
- Her owed writes became transactions, which do not join the queue an account deletion's deletes go through. A
  first write of a part of her health could land after the deletion had listed her records, leaving it behind with
  no account (CI, removed-records-ui). The deletion now waits for writes on their way, and none starts once it runs.
- An empty Firestore cache was read as "the server has no journey of hers", so a phone with an older copy would
  have won every field at the server's first answer (CEO review). Only a server answer says "none" now, and a write
  that has never seen the server's copy takes it rather than writing over it.

## What fixed it
Branch claude/personal-docs-outbox (draft PR, not merged):
- Every persist writes, synchronously, what this phone holds of her own documents that the server has not
  confirmed. The record is `cubby-owed:<uid>:<household>`, one per person and family like the outbox. Each part
  holds the base it was made on, the local copy, when each item last changed here, and the pregnancy it belongs
  to. A later pregnancy never takes an earlier one's edits, and another account never reads it.
- What a listener reads is shown with her edits merged onto it item by item:
  - her deletes stay deleted;
  - her additions are added;
  - the other side's additions stay;
  - an item changed on both sides goes to the newer edit, and the other is logged on the phone (health by path
    only).
- Her documents are written by read-merge-write transactions instead of blind `set`s. A lost signal refuses a
  transaction at once rather than queueing it. Before, Firestore's own queue could replay her whole journey later
  over what her other phone had saved meanwhile, and that lost update was live too. A refused write retries when
  the signal returns and on a backoff.
- Who may see her journey or health is changed only by its own field update. A merged write keeps the server's
  list, so a stale phone never undoes her consent.
- A part leaves storage the moment the server confirms it. Her health sits there only while it is owed, and it
  goes when her pregnancy is closed. It is cleared with her account.
- One skeptic review found seven defects in the first version (health parts with no pregnancy tag outliving a
  loss, a concurrent edit read as a delete, a stale sharing list, whole-document conflict timing, brand-new
  journeys unprotected, a Firestore error code reused as a flag, leftover blind sharing writes). All seven are
  fixed. The first has its own test section (L) and mutant (M7).

## Known limits
- An edit made in a tab whose Firestore cache is memory-only, before that tab has had any answer from the server, is
  not owed: with no base to judge it against, the tab takes the server's copy when it arrives, and the edit is
  dropped. Rarer than main's whole-document write, and it never writes over anyone else's edit. (Recorded by the CEO
  review, 21 Dec 2026.)
- A brand-new journey started on a phone with an empty cache is not owed until the server answers. The doors that
  start one already wait for that answer.

## Corrective actions
| # | Action | Type | Status |
|---|--------|------|--------|
| 1 | Owed-documents record for her journey, health and the shared checklist; item merge; read-merge-write transactions | Fix | In review |
| 2 | test/personal-docs-outbox-emulator.test.js: the page's process ended under load for each document, two phones, account switch, a closed pregnancy and a closed journey, a cache that answers "none", account deletion; red on main; 10 mutants. test/owed-log-once.test.js: one loss logged once (M9) | Prevent | In review |
| 3 | A new document written by the push must state how it survives a close (outbox, owed record, or why not) | Process | TODO |
| 4 | Sign-out policy for what she still owes: kept for her next sign-in, like the outbox; cleared with her account | Decision | Decided (CEO, 21 Dec 2026) |

## Lessons
- A test that goes red once and green twice has still gone red: dump the state at the moment it failed.
- When one save path gets durability, list every other save path and say which do not have it.
