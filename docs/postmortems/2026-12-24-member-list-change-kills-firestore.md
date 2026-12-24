# Post-mortem — Someone joins the family, and the next launch cannot save

- **Date:** 2026-12-24
- **Severity:** P1 (nothing is saved to the family or received from it until Cubby is opened again)
- **Duration:** present since 14 Jun 2026 (1e859d57, from the history, not bisected) → the v524 release
- **Status:** FIXED on this branch, not yet live
- **Author:** sdui-layer2 session

## What happened
Somebody joins the family, leaves it, or changes role while your phone is closed. You open Cubby. Your home screen
looks as it always does, but the part of the app that talks to the family's record has stopped. You log a nappy and
read "That didn’t sync just now. We’ll try again." It is tried again, and cannot work until Cubby is opened again.
Nobody reported it. It was found on 24 Dec while looking for the cause of a different crash in two CI runs.

## Impact
Anyone in a family of two or more whose member list changed since their phone last had it. That includes the first
launch after a partner or grandparent joins. The entries of the others do not arrive in that session either.

Staged with the app's own store, page and rules, the library as shipped and the Firestore emulator. The server's bytes were
held back on the wire, in order. Three launches of each kind, on a quiet Mac (load under 8 throughout):

| phone | server away | before: joined, left or changed role | before: no change | with the fix, all kinds |
|---|---|---|---|---|
| this Mac | 20 ms | 9 of 9 dead | 0 of 3 | 0 of 12 |
| this Mac | 40 ms | 9 of 9 dead | 0 of 3 | 0 of 12 |
| 4x slower | 100 ms | 9 of 9 dead | 0 of 3 | 0 of 12 |
| 4x slower | 150 ms | 9 of 9 dead | 0 of 3 | 0 of 12 |
| 4x slower | 250 ms | 0 of 9 dead | 0 of 3 | 0 of 12 |
| 6x slower | 150 ms | 9 of 9 dead | 0 of 3 | 0 of 12 |

It is a window, not a certainty. This Mac with the server 90 to 300 ms away gave 0 of 48, and the 250 ms row gave 9 of 9
in an earlier run on a busy Mac. The slowdown is Chrome's processor throttle, not a real phone, and the server is the emulator.
How often it happens to real families is not known: we found nothing in the app that reports such an error to us.

**What happens to what you log.** Staged for a mother and a caregiver, three launches each, all six dead: two entries logged
in the dead session did not reach the server, were kept on the phone when the page was left, and reached the server
by themselves at the next launch, 6 of 6. That launch was well, 6 of 6. (In this staging the replies were held back
inside the page, not on the wire.)

**Not staged yet:** her weight, an appointment tick or a photo made in a dead session, and a phone that stops Cubby
while it is on screen. The copy kept for the next launch leaves out her journey and her private health, so those may
be lost. A photo's picture is held in memory only, so it may be lost too.

## Root cause
Confirmed. Cubby asks for every other member's pregnancy, and the rules refuse each one not shared with you. Any
change of the member list dropped all of those listeners and started them again (`ensurePregListeners`). At launch
the list saved on the phone starts them, and the server's newer list starts them again a moment later, with the
first refusals still on their way.

Firestore 10.12.2 counts the replies it is owed for each listener. A refusal throws that count away. If the
listener has been dropped and started again by then, the replies still to come take a fresh count below zero. The library
throws `INTERNAL ASSERTION FAILED` and refuses every later call. In the library alone, a refused listener dropped and
started again before its refusal was back killed it 6 of 6 times, and the same steps on a readable record 0 of 3. The
library's changelog names this fault: `@firebase/firestore` 4.14.1, #9842. We ship 4.6.3.

Speed decides because the window needs the journeys to be asked for in a later trip than the family's record, as seen
on the wire. A phone that starts slowly for the connection it has does that.

Signing out and in, one account over another, and leaving and coming back were staged too, on the code before the fix, at
60 and 200 ms and on a phone 4x slower: 0 dead of 30. They are not changed.

## 5 Whys
1. **Why could nothing be saved?** The Firestore library had stopped itself, for the rest of that session.
2. **Why did it stop?** Its count of replies owed went below zero, for a listener that was refused, dropped and started
   again within one answer.
3. **Why did we drop and start listeners like that?** Every change of the member list started all of them again, the members
   who were still there included.
4. **Why was that never seen?** On a fast machine with the emulator near, a list that changed while Cubby was closed
   was not staged by any test, and with nothing changed it does not happen.
5. **Why did nobody tell us?** The app says "We'll try again", the next launch is well, and nothing reports a stopped
   library to us. → **Root cause: a restart of listeners that were still waiting, and no sign to us when the library dies.**

## Contributing factors (blameless)
- Being refused is an ordinary answer here: the app asks for every journey and lets the rules say no.
- **Our first measurements were staged inside the page, and are not used here.** One held the replies back there and gave
  deaths at 60 and 200 ms on a fast machine. The one before it let a refusal overtake the reply before it, which no real
  connection does. The table above is from the wire.

## What fixed it
Each member's listener is kept when the list changes (`followMemberList`). One that is waiting for the server is never
dropped or asked again. One that is open is kept, with what it has shown. One that was refused is asked again, because her journey
may have been shared since. Someone who left is let go once the server has answered.

## Corrective actions
| # | Action | Type (Fix/Prevent/Process/Doc) | Status |
|---|--------|--------------------------------|--------|
| 1 | Keep the members' listeners when the list changes | Fix | DONE, v524 |
| 2 | `test/member-list-emulator.test.js`: red on the code before, five broken copies each red | Prevent | DONE |
| 3 | Notice a stopped library whatever stopped it, keep what is unsent, open again once, never in a loop, and report it to us with a fixed word and no contents (T129) | Prevent | TODO |
| 4 | Stage her weight, an appointment tick and a photo in a dead session, and a phone that stops Cubby on screen | Prevent | TODO, decides how T129 saves |
| 5 | Price the move to a library with #9842 | Fix | TODO |

The two CI crashes that started the search (a removed member, 24 Dec) are **not** explained by this. They showed a different
sign, and stay open.

## Lessons
- A listener that may be refused is never dropped and started again before its answer is back.
- Hold replies back on the wire, not in the page, and vary the phone's speed as well as the distance: neither alone
  showed this one.
