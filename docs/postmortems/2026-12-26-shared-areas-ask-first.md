# Post-mortem: two people changing the same part of the family's record

- **Date:** 2026-12-26
- **Severity:** P1 proposed (a change could be replaced without a word; no family is known to have reported it)
- **Duration:** the children list 7 Aug 2026 (3e6be37a) to 25 Dec 2026, v544 (be94fc7d); the other parts from the start to v548 (`claude/saves-ask-first`)
- **Status:** RESOLVED in v548 (`claude/saves-ask-first`)
- **Author:** SDUI lane

## What happened
The family's shared record is kept in parts: children, medicines, vaccines, milestones, settings and a few more. When two people changed the same part at about the same time, the later save could replace the
earlier one instead of adding to it. It was found by reading the code, not by a report.

## Impact
- Shown with two phones on the emulators. Whether it ever happened to a family is **not known**: nothing recorded it.
- Not affected: finished feeds, sleeps, nappies and every other entry (each is a record of its own), health records, the pregnancy.
- Nothing was shown to anyone who should not see it.

## Root cause (confirmed)
A save trusted the phone's own picture of the family's record, and nothing asked how old that picture was.

## 5 Whys
1. **Why did a change go?** Another save of the same part came after it, and a part is saved as a whole.
2. **Why was the first change not in it?** The second phone had not heard of it yet.
3. **Why did it save all the same?** The merge of 14 Nov (26994dbf) works when news arrives while a change waits. Saving did not wait for news.
4. **Why did that look enough?** The note of 14 Aug (8cb2a61a) named the rest as "two people changing the same area", and it read as rare. We had pictured two people, not a phone that simply had not heard yet.
5. **Why did no test show it?** The tests with two phones changed different parts, or let the news arrive first. → **Root cause: no test and no rule asked of a save how old its picture was.**

(1 to 3 are proven by runs and code. 4 and 5 are read from commits and tests; what people thought at the time is inferred.)

## What fixed it
- v544 (be94fc7d): no phone saves the children list by itself. Only a person's own change does.
- v548: a changed part is kept on the phone from the tap on, the server is asked for its copy, the two are merged, and the result goes out in that same turn.
- A running nap or feed goes out at once, and carries nothing else with it.
- "Saved for your family" waits for all of it.

### Two versions of the cure that did not ship
- The first wrote inside a Firestore transaction. We had judged it by what it writes, and had not asked what waits while it runs: in Firestore 10.12.2 a phone's other saves do.
- The second asked first for everything, a nap included. It was safe, but slower to reach the other parent, and a nap is the one thing they look at right away. We measured it before anyone had it, and changed it.

## Corrective actions
| # | Action | Type | Status |
|---|--------|------|--------|
| 1 | No phone saves the children list by itself | Fix | live, v544 |
| 2 | A changed part is built on what the server holds | Fix | Done, v548 |
| 3 | `children-list-emu`, `saves-ask-first-emu`: two phones on real rules, each half of the cure taken out once | Prevent | Done |
| 4 | Tidying invite links saves only when there is something to write | Fix | Done, v548 |

## Lessons
- "Two people at the same moment" is rare. "A phone that has not heard yet" is not.
- Ask of every save: what goes out with it, how old is it, and what waits while it runs?
- A cure for "lost" can make something late. Measure from the tap to the other person's phone, on the old code and the new.
- Two changes that merge without a clash can still disagree. "Is it saved?" has to ask everything that can hold a save.
