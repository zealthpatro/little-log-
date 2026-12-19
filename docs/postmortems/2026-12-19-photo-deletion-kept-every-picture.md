# Post-mortem: deleting "Photos & keepsakes" kept every picture

- **Date:** 2026-12-19
- **Severity:** P1 (a deletion the family agreed to did less than it said; no data reached anyone outside the family)
- **Duration:** 2026-06-10 (7828c0b6, the guarded delete) to the merge of the photo inventory PR
- **Status:** OPEN until the photo inventory PR merges
- **Author:** red-team fixes lane

> Blameless. The timeline below is dated from `git log`, read before the whys were written.

## Timeline (from git log)
| Date | Commit | What |
|------|--------|------|
| 2026-06-06 | b55127ed | First snapshot. `PhotoStore` is declared as a top-level `const` in app/index.html. It has never been `var`, and nothing has ever assigned `window.PhotoStore`. |
| 2026-06-10 | 7828c0b6 | Consent governance adds `executeScopedDelete`. Its photos branch deletes each gallery picture only `if(window.PhotoStore&&PhotoStore.del)`. |
| 2026-06-10 to 2026-12-19 | (none) | The guard never changed. `window.PhotoStore` was never set, so the condition was false from the day it was written. |
| 2026-12-19 | 0af4f25c | Found while writing the photo inventory check: the deletion recorded no byte deletes. Fixed in the same PR. |

## What happened
When a family chose to delete "Photos & keepsakes" (and, with two guardians, both agreed), the app emptied the gallery list and cleared baby avatars. The picture files behind them were never deleted, on the phone or in the family's cloud photo store. Separately, the deletion only looked at the gallery and avatars, so pictures on milestones, food and activity entries, journey cards and relationship pictures stayed attached and visible.

## Impact
- Families who used this deletion still had those pictures stored, though the gallery no longer listed them.
- Milestone, entry and journey card pictures stayed visible after a deletion that promised "Every saved photo and moment".
- Not affected: who can read the pictures. They stayed in the family's own store, behind the same rules, and reached no one new. Pregnancy media was never in this scope and is still not.
- Not measured: how many families used this deletion. Live usage would need a query, and none has been run for this note.

## Root cause
A top-level `const` in a classic script is not a property of `window`. The guard `window.PhotoStore&&` was written as a safety check against a missing store, but `window.PhotoStore` is always `undefined`, so the guard always skipped the delete. Confirmed by reading the code at 7828c0b6 and by the photo inventory check, which recorded no deletes on main (`dels: []`).

## 5 Whys
1. **Why did deleting photos keep the pictures?** The code that deletes each picture's file never ran.
2. **Why did it never run?** It was guarded by `window.PhotoStore`, which is always undefined, because `PhotoStore` is a top-level `const` and those never become `window` properties.
3. **Why did nobody see it?** Nothing checked what the deletion did to the stored pictures. The screen only showed the list, and the list did empty.
4. **Why was there no such check?** The consent work tested who may ask for and agree to a deletion, not what the deletion removes. And because each part of the record named its pictures in its own way, there was no single list of a family's pictures to check against.
5. **Why was there no single list?** Each feature that added a picture (milestones, entries, journey cards, relationship pictures) stored its own `photoId`. Export and deletion each kept their own partial list, and the two drifted apart. → **Root cause:** a family's pictures had no one inventory, and the deletion's only safety check was a guard that could never be true.

## Contributing factors (blameless)
- A guard that can only ever be false reads like caution and fails silently: no error, no log.
- "Does it exist?" was answered (a deletion branch exists) and "what would it do right now?" was not.
- The export had the same partial list, so a family's own copy was also missing pictures.

## What fixed it
The photo inventory PR (claude/photo-inventory):
- `photoInventory` / `photoRefWalk` is one walk over the family's record that finds every picture. Export and deletion both use it.
- The deletion detaches every reference (the records stay, with their words) and deletes each file directly through `PhotoStore.del`, unless something outside the photos scope still names the same picture (her pregnancy media, a loss keepsake, another member's record, an archived pregnancy).

## Corrective actions
| # | Action | Type | Status |
|---|--------|------|--------|
| 1 | Delete through `PhotoStore` directly; drop the `window.` guard | Fix | Done in the PR |
| 2 | Gate `photo-inventory` section 3: deleting photos deletes each file once; section 4: six "still used elsewhere" cases | Prevent | Done in the PR |
| 3 | `--self-test` plants four mutants (avatar left pointing, journey cards skipped, no in-use guard, pregnancy walked) and each must turn its rows red | Prevent | Done in the PR |
| 4 | Swept the app for other `window.X&&` guards on a top-level `const`/`let`: none found (`window.LL` is assigned in firebase-init.js) | Process | Done |
| 5 | A static gate that fails any `window.X` read where X is a top-level `const`/`let` of the same page | Prevent | Proposed |

## Lessons
- A guard against "missing" must be one that can come out true. Check it by making it fail once.
- One inventory per kind of data: when two features each keep their own list, they drift apart.
