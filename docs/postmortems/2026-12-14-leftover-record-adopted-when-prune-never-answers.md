# Post-mortem: a phone's leftover record reaches the next account when the answer that lets it go never comes

- **Date:** 2026-12-14
- **Severity:** P1 (one parent's baby and entries written into ANOTHER account's family on the server). Rare: it
  needs a shared phone and an answer from the server that never reaches the app.
- **Duration:** latent from 2026-11-20 (1a488e43), when letting the record go was made to wait on the server, until
  the T101 fix. Seen once, in CI, on 2026-12-14. Not seen in production; nothing in the app reports it.
- **Status:** RESOLVED in code on branch claude/t101-leftover-record-fail-closed (T101). Not yet live.
- **Author:** Claude session (CDO lane, T101)

> Policy: **every breakage gets a documented, blameless 5-Whys post-mortem.** Blameless = focus on
> systems and decisions, not people. Be honest, including our own contributing actions. If a "why"
> is inferred rather than proven, say so.

## What happened
While no family is attached, `persist()` keeps the whole state in this phone's record, `little-log-v1`. The first
sign-in that makes a brand-new family copies it into that family (`buildMigrationPayload`). Since 1a488e43 the record
lets go of what a family holds, but only once the server has answered: a new family's writes acknowledged
(`letGoOfRecord`), or the family's full history read (`letGoOfHeldHere`, for a copy an older build kept).

On 2026-12-14 the gates run on PR #79 (head 5faa1cab, run 49218720319, shard 3/4) failed
`next-account-cache-emu`, section O. The Firestore client logged `INTERNAL ASSERTION FAILED: Unexpected state` at
05:24:16 UTC and answered nothing after that. Kim's copy was never let go. Kim signed out, and Lia, a new account,
signed in on the same phone: Lia's brand-new family held `Baby-of-Kim` and `Kim-before-sign-in`, and Lia's screen
showed them.

## Impact
- Seen in CI only. The re-run of the same job passed (05:55 to 06:11 UTC), and so did 9 local runs across main
  (034dc8f4), #79's head before main was merged into it (578b09c4) and its head after (5faa1cab), plus 5 more on
  5faa1cab. No other recent
  gates run had this gate or that assertion fail (last 25 failed runs scanned).
- In production it needs: a phone used by two accounts; the first account's copy still on it (her new family's
  writes never acknowledged on this phone, or an older build's kept copy whose history read never lands); and the
  second account making a brand-new family there. How often that happens is not measured: nothing reports it.
- Whoever signs in second gets the first person's babies, entries and photos in a family they own. Their account
  is not exposed the other way.

## Root cause
Who a leftover record belongs to was never written down. It was inferred from whether the server had confirmed a
family holds it. When that confirmation never came, the record looked like anyone's, and the next new family took
it. Confirmed by mutant: a scratch copy of 5faa1cab in which the history read never answers fails exactly CI's
three section O rows (107 passed, 3 failed). The assertion itself is in the Firestore SDK (10.12.2) and was not
reproduced; why it fired is unknown (inferred: CI load).

## 5 Whys
1. **Why did Lia's family get Kim's baby and entry?** Lia's sign-in made a new family, and the migration copies
   whatever is in this phone's record.
2. **Why was Kim's copy still in the record?** Letting it go waits on the server (her family's full history read),
   and that read never answered: the Firestore client had asserted and stopped.
3. **Why did a missing answer let the copy go to someone else?** The migration had no way to tell Kim's copy from
   data logged signed out by whoever signs in next. Both were just "the record".
4. **Why was there no way to tell?** 1a488e43 fixed the original leak by letting the copy go as soon as a family
   holds it, which is right when the server answers. It never recorded whose the copy was, so its safety rested on
   an answer always arriving. The same gap was already listed as residual risk (J and X, actions 6 and 9 of
   2026-11-19): after a join, or a return to her own family, the record also had no owner.
5. **Why did no gate catch it?** Every section that could lose the answer released it in the end (H, H2, H3), or
   never needed it (R, T, U). No section held it forever. Section O caught it only when the SDK died by chance.
   → **Root cause: ownership of the record was inferred from a server answer instead of being written down, so a
   missing answer failed open.**

## Contributing factors (blameless)
- The first diagnosis called it a flake and asked for a re-run. The re-run passed. The CEO held the PR and asked
  for root cause first; the mechanism was then proven by mutant before any fix.
- An earlier round of this fix (an owner claimed at sign-in) passed its own gate and four mutants. The skeptic found
  it still failed open for older builds' copies and for full storage, and could wipe a held copy on a signed-out
  save. Ownership is now written when the record is written or given, not guessed at sign-in.

## What fixed it
`cubby-record-owner` says whose the record is, written at the moment it is known:
- every save with nobody signed in marks it `''` (nobody's yet: the first new family may take it);
- a new family takes it (`takeRecordFor`) and reads the mark back before anything is written, or takes nothing;
- being placed in a family here (a join, or her own family) makes it hers too (closes J and X);
- a record an older build left gets `'!'` on a phone someone has signed in on: no new family takes it (one new
  family still being finished there, `cubby-pending` of kind born, names its owner instead);
- a sign-out with no family attached yet empties memory too, so what she logged is never saved again as nobody's.

`buildMigrationPayload(uid)` gives a family only a record marked for that uid. Nothing is wiped. A save that would
overwrite a copy held for someone first sets it aside (`little-log-held:<owner>`, one key per owner). Deleting an account takes
only a record that is hers or nobody's, plus her own set-aside copies.

## Corrective actions
| # | Action | Type (Fix/Prevent/Process/Doc) | Status |
|---|--------|--------------------------------|--------|
| 1 | Write the record's owner when it is written or given; a new family takes only its own (T101) | Fix | DONE, this PR |
| 2 | Sections O2 (the history read never answers), O4 (an older build's copy whose owner signed out there), O3 (this build's own copy, entry acks never arrive), O5 (as O3, signed out from elsewhere with no reload), J (a join with no connection) and X (return to her own family): red on main every time, green with the fix, each mutant red | Prevent | DONE, this PR |
| 3 | Close 2026-11-19 actions 6 (J) and 9 (X) with the same mark, taken before a join is written | Fix | DONE, this PR |
| 4 | A copy set aside for someone stays on the phone until her account is deleted. Decide whether her next sign-in here should offer it back to her family | Fix | TODO, founder call |
| 5 | Data an older build left on a phone someone signed in on is no longer given to any new family. A parent who upgraded with her own signed-out entries from an old build keeps them on the phone but they do not reach her new family | Doc | Accepted trade-off (fail closed) |
| 6 | Two paths have no gate: a save on a full phone (the mark stays as it was unless the record reads back as written) and an upgrade with a new family still being finished (the pending marker names the owner). Both were found by the second skeptic and fixed in code | Prevent | TODO |

## Lessons
- A safety property that waits on a server answer has to say what happens when the answer never comes. Here it
  silently became "anyone's".
- Write ownership when it is known, not when it is needed.
- A gate that releases every held answer cannot see the case where one is never released. Hold one forever.
