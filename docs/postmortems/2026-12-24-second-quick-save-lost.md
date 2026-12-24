# Post-mortem — The second of two quick saves could be lost

- **Date:** 2026-12-24
- **Severity:** P1 (a parent's own entry could disappear, with nothing said)
- **Duration:** present since her health moved to its own documents (72ed5d76, 13 Jun 2026, from the history, not bisected) → 24 Dec 2026, 14:44 (+0530)
- **Status:** RESOLVED: live in v516, 24 Dec 2026, 14:44 (+0530)
- **Author:** CEO session, from a finding by the skeptic who read PR 92

## What happened
A parent ticks a vitamin. Cubby sends the save 350 ms later. She ticks the next one just before the server answers
the first. The answer is put over the page, the second tick goes, and nothing is left to send. Nobody reported it:
it was found by reading the code while another change was being checked.

## Impact
Her own health entries (weights, blood pressure, glucose, nausea, vitamins, care team, conditions, mood), and the
parts of her journey other than the visits and the checklist (the hospital bag, kicks, contractions, the birth
plan). Only when a second change is made in the moment before the first one is answered, so it is likelier on a
slow connection. The baby's log is separate and is not affected. We cannot tell whether it has happened to a family:
nothing records an entry that was never sent.

## Root cause
Each save carries `updatedAt`, a time the server fills in. When it does, the document has changed, so the listener
is called again with the content this phone sent. `applyMatDoc` and `applyPregJourney` folded that content over the
page without asking whether it said anything new, and marked it as the last thing saved. The unsent edit was gone
from memory, and the page now matched what was saved, so there was nothing to send.

## 5 Whys
1. **Why did the second entry disappear?** The answer to the first save was folded over it.
2. **Why was an answer to our own save folded?** It arrives as a change, because the server fills in `updatedAt`.
3. **Why did nothing send the second one afterwards?** The fold also set the marker that says "this is saved".
4. **Why was this not caught in August?** The same loss was found for the visits and later for the checklist, and
   each was fixed for its own field. The question "can an answer take away any unsent edit?" was not asked.
5. **Why did no test see it?** The tests let the server answer at once, so the two changes never met. **Root
   cause:** a rule that belongs to every field was fixed one field at a time, and tested one field at a time.

## How it was seen
On the code live that day (v510), `test/quick-saves.test.js` lost the second of two vitamins, the second of two things
in the hospital bag, and a vitamin ticked while a care team save was unanswered: none stayed on the page, none was
saved (7 rows red). With the fix, 19 of 19. In a small model of the same functions, taking out the health half, the
journey half, or the check that the pregnancy on the page is the same one each turned its own row red.

## Contributing factors (blameless)
- The emulator answers in a few milliseconds. This needs an answer that is held.

## What fixed it
An answer that says exactly what this phone last sent, or last took in, for the same pregnancy brings nothing new
and leaves the page alone (`matSeen` and `pregSeen` in `app/store-firebase.js`). Anything else is folded as before.

## Corrective actions
| # | Action | Type (Fix/Prevent/Process/Doc) | Status |
|---|--------|--------------------------------|--------|
| 1 | Leave the page alone when an answer brings nothing new, for health and journey | Fix | DONE (v516) |
| 2 | `test/quick-saves.test.js`: the real app on the emulator with the server's answers held | Prevent | DONE (v516) |
| 3 | A real change from another phone that lands on an unsent edit in the same area can still replace it. PR 118 merges these entry by entry | Fix | OPEN |

## Lessons
- When one field is found to lose data to a snapshot, ask the question of every field that snapshot touches.
