# Post-mortem — a pregnancy closed with no signal comes back

- **Date:** 2026-12-24
- **Severity:** P1
- **Duration:** live since 1e859d57 (14 Jun 2026), when the journey moved to its own document → the release carrying this file's fix
- **Status:** FIXED (24 Dec 2026; found in review)
- **Author:** red-team fixes lane

> Policy: **every breakage gets a documented, blameless 5-Whys post-mortem.** Blameless = focus on
> systems and decisions, not people. Be honest, including our own contributing actions. If a "why"
> is inferred rather than proven, say so.

## What happened
A mother closes her pregnancy while her phone has no signal, then closes Cubby. When she opens Cubby
again, the pregnancy is back: on that phone, on her other phone, and for anyone she had shared it with.
Her private health records are gone as they should be; the journey itself never was. The same happens
through "Delete data" when the pregnancy is part of it.

She may be closing it because of a loss. This is the worst screen Cubby could show her.

Nobody reported it. It was found on 24 Dec by reading the close while fixing another change (#118).

## Impact
- **Who:** anyone who closed a pregnancy, or stopped tracking while trying, with no signal and closed
  Cubby before the signal came back. A slow connection does the same if Cubby is closed before the
  first answer. We cannot tell how many: nothing records it, and a pregnancy that came back looks the
  same as one that was never closed.
- **What they can do:** closing it again with a signal works.
- **Not affected:** closing with a signal and staying in Cubby for a moment; the memories she chose to
  keep; anyone else's records.

## Root cause
Closing a pregnancy deletes four health documents and one journey document. `LL.pregClear` waited for
the server to confirm the health deletes, and only then made the journey's. Firestore keeps a delete
that has been made on the phone until it is delivered, even if the app closes. With no signal the
confirmation never came, so the journey's delete was never made, and there was nothing to keep.
Confirmed on the emulator (below).

## 5 Whys
1. **Why did the pregnancy come back?** Its document was still on the server.
2. **Why was it still there?** Its delete was never made: it waited for an answer to the health deletes.
3. **Why did one wait for the other?** The two steps were written as a sequence, each awaited. Nothing
   needs that order: the rules let her delete either at any time. That it was written for tidiness and
   not for a reason is inferred; no comment gives one.
4. **Why did nobody see that awaiting an answer means "never" offline?** With a signal the wait is a
   fraction of a second, and offline the pregnancy leaves her screen at once, so the close looks done.
5. **Why did no test catch it?** The tests of a close either stayed online or kept the page open. None
   closed a pregnancy offline, closed Cubby, and looked again. → **Root cause: an act made of several
   writes was only as durable as its slowest answer, and no test closed the app in between.**

## Contributing factors (blameless)
- Both callers start the close and do not wait for it, which is right for her screen and hides a close
  that never finishes.

## What fixed it
All the deletes are made in the same moment, before anything waits, so the phone keeps every one of
them. The order they reach the server in does not matter.

## Corrective actions
| # | Action | Type (Fix/Prevent/Process/Doc) | Status |
|---|--------|--------------------------------|--------|
| 1 | `LL.pregClear` makes every delete before it waits | Fix | DONE |
| 2 | `test/close-offline-emulator.test.js` (gates `close-offline`, `close-offline-mut`): both ways to close, offline, Cubby closed, opened again; the old order turns it red | Prevent | DONE |
| 3 | A save of the pregnancy still on its way when she closes it cannot bring it back | Fix | In review, #118 |

## Lessons
- An `await` between two writes is a promise that the app stays open. If the writes are one act, make
  them all first and wait afterwards.
- "It left the screen" is not "it is done". Test an act that ends something by closing the app and
  looking again, from another phone too.
