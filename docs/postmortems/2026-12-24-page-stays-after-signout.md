# Post-mortem — The last page stayed after signing out

- **Date:** 2026-12-24
- **Severity:** P1 (a pregnancy visit report could stay readable on a signed-out phone)
- **Duration:** the page under the sign-in screen since at least 9 Jun 2026 (71bb4c25), the open report since 14 Jul 2026
  (cc134482), from the history, not bisected → open until this ships
- **Status:** OPEN
- **Author:** Privacy session, from a question by the CEO session

## What happened
Signing out does not reload Cubby. It cleared what the app held in memory and put the sign-in screen on top, but the
last page drawn stayed in the document. Found by reading the code, then seen with the real client on the emulators.
Nobody reported it.

## Impact
On a phone that more than one person uses:
- **A report that was open stayed in front of the sign-in screen**, readable, with Share and Print, when the session
  ended from outside (a revoked sign-in, another tab). Log out cannot be reached while a report is open.
- **The next person to sign in** had the old page behind their first screens: a fraction of a second on an ordinary
  sign-in, and dimmed and blurred behind an invite question for as long as it was open.
- **A screen reader** was given the page under the sign-in screen. Read from Chrome's accessibility tree, not tried with
  VoiceOver on a phone.
- The same held under "You're no longer in this family", and under the goodbye after an account was deleted.

Nothing was sent anywhere and no account could open another's records. We cannot tell whether anyone saw a page that
was not theirs: nothing records it.

## Root cause
The page was treated as covered, not as something that has to be emptied. Each way out cleaned memory; none cleaned
what was already drawn.

## 5 Whys
1. **Why could the next person see it?** The last page was still in the document when the cover came down.
2. **Why was it still there?** Sign-out does not reload, and nothing drew the page again or emptied it.
3. **Why did nobody notice?** The sign-in screen is opaque, so to the eye the page looked gone.
4. **Why did the tests not say so?** The checks after a sign-out read the app's memory and its writes
   (`test/stale-family-memory-emulator.test.js`). None read the page itself.
5. **Why had that not been asked?** The November fix was framed as "what does the app still hold", and what is on the
   page was not counted as something it holds. → **Root cause.** (4 and 5 are inferred from the tests and the November
   post-mortem, `2026-11-19-pre-sign-in-data-reaches-next-account.md`.)

## Contributing factors (blameless)
- Full-screen reports sit above the sign-in screen by design, so they also cover it.
- Boot's cover is see-through, because the loading picture is meant to be over it. That picture fades in.
- After deleting an account from the pregnancy's Care tab the page looked clean, because a redraw already on its way
  replaced it with the first-run screen. From a baby's Health tab it did not: the whole tab was still there.

## Fix
`cubbyEmptyPage` (app/index.html) sweeps the whole page. It is called when someone who was signed in leaves (`teardown`,
which every sign-out goes through) and when the "no longer in this family" note comes up. It is a sweep and not a list
of places, so a layer added later is covered. Nothing is drawn behind that note either.

Something may still be on its way when she goes: a toast after a save, a photo, a redraw. Until the next person's own
first screen, anything drawn is swept again before the browser paints it.

It is not called for someone who is offline or whose sign-in is being renewed: they are still signed in.

## Prevention
- Gate `signout-page-emu` (`test/signout-page-emulator.test.js`): every kind of layer the app draws, plus two made up
  for the test, open when the session ends; each way out; the next person's sign-in, frame by frame; the same person
  coming back; things that arrive late; one person signing in over another; and a phone that is only offline.
- Gate `removed-records-ui` (`test/removed-records-ui.test.js`): the note's own buttons still work. The first version of
  this fix swept the question "Delete your pregnancy records?" away as she tapped for it. That gate was not run at
  first; it was found in review, before anything shipped.
- What to ask of any sign-out: what is in memory, what is stored, **and what is still drawn**.
