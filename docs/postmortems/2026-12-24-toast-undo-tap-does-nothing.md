# Post-mortem: tapping Undo in a toast did nothing (T124)

- **Date:** 2026-12-24
- **Severity:** P1
- **Duration:** Undo broken from 2026-08-21 (4afd4e7a) until this fix. The faded reminder caught taps from 2026-08-07 (4bf28a0c) until this fix.
- **Status:** RESOLVED in v522 (`fix/undo-tap`)
- **Author:** the T124 build session, for the CEO

## What happened
The CEO tapped Undo on the "logged" pill in real Chrome with a real touch, and nothing was undone.
The tap went to the page underneath. All five Undo toasts were broken the same way: entry logged,
entry deleted, and the three "Hidden from ..." lines.

There was a second fault in the same lines. A toast raised with `tapToDismiss` (the medicine
reminder) kept catching taps after it had faded: an invisible pill about 108 x 45 px near the bottom
of the screen, until the next toast replaced it.

## Impact
- Every parent who tried Undo on a phone since 21 Aug got nothing. A mis-logged entry stayed,
  and the only way back was Settings, then Recently deleted, then Restore, or editing the entry by hand.
- After a medicine reminder faded, a tap on that patch of the screen did nothing until the next toast.
- No data was lost or exposed. Undo failed closed: nothing ran, so nothing was wrongly removed.

## Root cause (confirmed)
`.toast` is `pointer-events:none` on purpose, so a passing pill never swallows a tap. `pointer-events`
is inherited, and the Undo button added inside the toast on 21 Aug set nothing of its own, so it was
click-through too. The reminder's `.toast.tappable{pointer-events:auto}` did not depend on `.show`,
so it stayed live after the fade.

Neither fault could turn a test red. Every test pressed Undo with `el.click()`, and that fires the
handler whatever CSS says. Our tests pressed buttons in a way a finger cannot.

## 5 Whys
1. **Why did tapping Undo do nothing?** The touch landed on the page under the toast, not on the button.
2. **Why?** The button inherited `pointer-events:none` from `.toast`.
3. **Why was that not seen when Undo shipped?** It was checked with `a.click()`, which skips hit-testing entirely. The same was true of `t87-undo-firstrun-meds`, `first_entry_line_check` and `undo_away_check`.
4. **Why did every test press buttons that way?** `el.click()` was the house pattern for "tap" in every gate. Nothing in the harness offered a real touch at an element's place, and nothing asked whether a finger could reach the button.
5. **Why did that go unquestioned for four months?** No gate tests reachability. The gates proved that the handlers work, never that a person can get to them. → **Root cause: our tests press buttons in a way a finger cannot.**

## What fixed it
- `app/index.html`: `.toast.show .toast-act{pointer-events:auto}` makes Undo real while the pill shows, and only then. A 44 x 44 `::after` touch area around Undo adds no height to the toast. `.toast.show.tappable` replaces `.toast.tappable`, so a faded reminder catches nothing. The rest of an Undo toast stays click-through.
- `test/helpers/real-tap.js`: `tapEl` sends `page.touchscreen.tap` at the element's own place, and also reports whether the element was really on top there.

## Corrective actions
| # | Action | Type | Status |
|---|--------|------|--------|
| 1 | The toast CSS above | Fix | Done |
| 2 | `test/toast-tap.test.js` (gate `toast-tap`): real taps on all five Undo toasts at 390 and 320, light and night. Checks that Undo is undone and still undone after a reload, that its touch area is at least 44 x 44 with no added height, that the spot is clear once the toast has gone, and that the reminder ends with one tap and then catches nothing. Red on origin/main (122 failures), green on the fix. | Prevent | Done |
| 3 | The three old Undo tests tap for real through `real-tap.js`. Each goes red on main's CSS and green on the fix. | Prevent | Done |
| 4 | `test/tap-reach.test.js` (gates `tap-reach` and `tap-reach-self`) walks every tab, Settings open and closed, a logging sheet, and each toast state. A visible control a touch cannot reach, or an invisible layer that catches one, turns it red. Exceptions are named in the file, each with its reason. On origin/main it is red for both faults: the dead Undo, and a 195 x 64 invisible reminder. `--self-test` plants one of each and requires both to be found. It runs in about 11 s. | Prevent | Done |
| 5 | Make `real-tap.js` the pattern for every new gate that presses a control, and move older gates over as they are touched | Process | TODO |

## Lessons
- `el.click()` proves a handler works, not that a person can reach it. A gate about pressing something presses it with a touch, where it is drawn.
- `pointer-events` is inherited. Anything interactive inside a click-through layer has to set its own value, and only while that layer is visible.
