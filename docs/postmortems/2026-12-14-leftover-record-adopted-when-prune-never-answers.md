# Post-mortem: a phone's leftover record reaches the next account when the answer that lets it go never comes

- **Date:** 2026-12-14
- **Severity:** P1 (one parent's baby and entries written into ANOTHER account's family on the server). Rare: it
  needs a shared phone and an answer from the server that never reaches the app.
- **Duration:** latent from 2026-11-20 (1a488e43), when letting the record go was made to wait on the server, until
  the T101 fix. Seen once, in CI, on 2026-12-14. Not seen in production; nothing in the app reports it.
- **Status:** RESOLVED 2026-12-15: live in the release whose service worker is little-log-v502 (#86, merged as 4c8e989f; the served store carries cubby-record-tidy, live gates 4/4, a signed-in returning boot reaches home). The opt-in ask (action 9) follows in #92.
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
- Two rounds of fixes patched the symptom. The first claimed an owner at sign-in. The second wrote an owner mark
  (`cubby-record-owner`) beside the record and kept it in step from many writers. Each round's review found new
  bugs, and every one of them was the mark and the record disagreeing, or a writer overwriting someone's data
  (round 2: a co-parent's outbox dropped on a switch, her own unsent copy overwritten by empty memory, a failed mark
  write stranding the record, a phone-full card with no way out, a caregiver claiming the owner's copy, a partner
  claiming her copy). The CEO stopped the patching and asked for a design pass: who writes and reads the record in
  production, and a model where these bugs cannot happen.
- The design pass found the premise was wrong. In production nobody can log while signed out (the sign-in screen
  and the must-answer sheets stand in front until a family is attached). The writes to the record that were left
  wrote memory over it: defaults, a loss archive read from the server on every returning boot, a whole family after
  a sign-out in the same tab. The only real data in it is what a pre-Firebase build left, and older builds' copies.
  Three skeptics then refuted four points of the first one-pager (a loss archive is written on every returning
  boot; narrowing deletion breaks the deletion promise; "first account ever on this phone" fails across Safari, the
  home-screen app and the native app, and when the marker cannot be written; the prune trusted cached reads and
  unsent writes). Each refutation changed the design before any code was written.

## What fixed it
No owner to keep in step, because nothing writes the record and nothing is given it:
- **No writer.** `Store.save` is a no-op outside the local e2e page (as `PhotoStore.save` already was), so neither
  index.html's `persist` nor the override writes `little-log-v1`. Nothing in it can be overwritten.
- **Given to nobody.** A new family gets this phone's units, from memory, and nothing of the record
  (`newFamilyPayload`). Nothing on the phone can prove whose a record is: Safari, the home-screen app and the native
  app keep separate storage, and any marker can fail to write. So the record is quarantined: kept, unseen, never
  given. Whether to add an explicit, opt-in "add what was saved on this phone" is a founder call.
- **Tidied once.** At boot, before anyone signs in, the record keeps only what a pre-Firebase build could have held
  (entries, babies, the shared blob parts, settings without the per-device ones). A loss archive, timers or a whole
  family a later build wrote from the server goes (`scrubRecord`).
- **Let go of only by the server.** Entries leave when the family's full history read came from the server (not the
  cache) and the document has no unsent write; babies and blob parts when a household snapshot from the server holds
  them, a part only when it is word for word the family's; photos when a photos snapshot from the server holds them.
  So an older build's copy leaves the phone once it is safe on the server, and nothing else ever does.
- **Deleted whole.** Account deletion removes the record, its photo bytes and her pending marker, as the deletion
  sheet and the privacy page promise. A stranger's quarantined copy goes with it (accepted).
- **Kept from round 2.** Another account signing in over this one with no sign-out between empties memory first
  (teardown), and a switch drops only the leaving account's outbox, never the arriving one's.
- **One path left that sends any of the record:** an older build's new family cut short, whose own marker
  (`cubby-pending:<uid>`) lists exactly the ids it gave. `settleBorn` finishes it, create-only.

How each finding became impossible by construction: the O leak and finding 6 (no new family is given the record);
2 and 3 (no writer, no mark); 4 (no phone-full card); 5 (no claim); 1 (fixed directly: the switch drops only the
leaving account's outbox).

## Corrective actions
| # | Action | Type (Fix/Prevent/Process/Doc) | Status |
|---|--------|--------------------------------|--------|
| 1 | No writer of the record in production; a new family is given nothing of it; a one-time tidy; let go of only by server-sourced reads; deleted whole with the account (T101) | Fix | DONE, #86 (live v502) |
| 2 | next-account-cache-emu rewritten for this model: every record staged as an older build left it, before boot. Sections R (two jars, Bea first), A (no writer), B (a returning boot and the tidy), P (offline then online prune), Q (quota), F (deletion), plus T, V, W, D, H, H2, H3. `--self-test` commits mutants M1-M8, wired as next-account-cache-mut | Prevent | DONE, #86 (live v502) |
| 3 | 2026-11-19 actions 6 (J) and 9 (X): a join or a return never takes the record because nothing does | Fix | DONE, #86 (live v502) |
| 4 | Opt-in "add what was saved on this phone before you signed in?" (counts only), for a parent whose pre-Firebase record is now quarantined | Fix | Approved by the founder 15 Dec; see action 9 |
| 5 | The Firestore IndexedDB cache survives account deletion (enablePersistence, app/firebase-init.js): consider clearPersistence after the login is deleted | Fix | TODO, T104 |
| 6 | Account switch with no sign-out between (pre-existing on main): teardown runs, and only the leaving account's outbox is dropped | Fix | DONE, #86 (live v502) (sections W and Z) |
| 7 | Deletion removes every key naming her uid: her outbox for any family, her seen and teaching marks (closes 2026-11-19 action 8) | Fix | DONE, #86 (live v502) (section F, mutant M11) |
| 8 | The record is parsed only when it may have changed: a one-time tidy keyed on its length, and let-go passes that stop until the record or the family changes | Fix | DONE, #86 (live v502) (section C, mutants M9, M10) |
| 9 | Opt-in "Saved on this phone" (founder, 15 Dec): ask whoever signs in, counts only | Fix | #92 (draft; the sheet's look awaits the founder) |

## Lessons
- A safety property that waits on a server answer has to say what happens when the answer never comes. Here it
  silently became "anyone's".
- Before patching a cluster of bugs, list every writer and reader of the state they share in production. Here the
  shared state had no legitimate writer left, so the fix was to remove it, not to guard it.
- A mark kept beside data by many writers is a second copy of the truth; every bug in round 2 was the two
  disagreeing.
- A gate that releases every held answer cannot see the case where one is never released. Hold one forever.
