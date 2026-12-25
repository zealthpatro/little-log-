# Post-mortem: with no signal, a shortcut or a link into Cubby shows the browser's error page

- **Date:** 2026-12-24
- **Severity:** P1 (Cubby promises to work without a signal, and these ways in did not)
- **Duration:** the fallback has named `/app/index.html` since 9 Jun 2026 (71bb4c25); the home-screen shortcuts since 26 Sep 2026 (4d0b09d9) → 25 Dec 2026, 01:59 (+0530)
- **Status:** RESOLVED: live in v529 (2dc0a5e0), 25 Dec 2026, 01:59 (+0530)
- **Author:** SDUI layer 2 session

> Policy: **every breakage gets a documented, blameless 5-Whys post-mortem.** If a "why" is inferred rather than
> proven, it says so.

## What happened
Someone with no signal long-presses Cubby and taps Feed, Sleep or Nappy, or opens a link into the app. The browser's
own error page appears (`ERR_FAILED`), with the whole app saved on the phone. Opening Cubby from its icon works.

It was found by reading, on 24 Dec 2026, while curing something smaller: when our server answers 502 or 522, the same
addresses showed that bare error. The cure was to be the no-signal fallback, so the fallback was checked first.

## Impact
- **Who:** anyone with no signal who opens `/app/` with something after the `?`: the three shortcuts, an invite, a
  `?tab=` link. Not if this version had already opened that exact address with a signal, which saves it.
- **Not affected:** opening Cubby from its icon (`/app/` itself is saved), and anything already logged.
- **Nothing is used up (read in the code):** an invite is spent only by the write that joins the family, and a sign-in
  link stays in the address until the sign-in service answers.
- **How many:** not known. A page that never opens cannot report itself, and nobody has written to us about it.
- **How sure:** seen in a real Chrome with v524's own worker, on a server that redirects as production does. Production's
  redirect was read with curl. The fault was never staged on the live site; the cure was tried there (action 3).

## Root cause
The worker answers a page open it cannot fetch with its saved copy of `/app/index.html`. Production does not serve that
address: it answers a 307 to `/app/`. The saved copy therefore carries the mark `redirected`, and a browser refuses a
redirected response for a page open. The saved `/app/`, in the same list, carries no mark.

## 5 Whys
1. **Why the error page?** The browser refused what the worker gave it. **Proven** (row `no-signal-feed`, red on v524).
2. **Why was it refused?** It was the saved `/app/index.html`, which production redirects. **Proven** (the row
   `redirects` reads the mark off the saved copy; the same worker with `/app/` in its place is the cure).
3. **Why did every test pass?** `tools/serve.js` answered 200 to that address, so on every local server the saved copy
   had no mark. The offline gate also only ever reopened addresses it had opened before. **Proven** (read).
4. **Why was our server still unlike production, when the site's own worker had this very fault on 10 Aug (e9791cca)?**
   The lesson was written down as "run the site's gate against the live host after touching these two files". It named
   the files that had broken, not the difference that broke them. **Proven** (OPERATIONS.md).
5. **Why did nobody look at the other worker then?** The fix, the gate and the note were all about `/sw.js`; nothing
   asked "what else falls back on a saved page?". **Inferred.** → **Root cause: we cured the place and left the
   difference between our server and production, which made it, where it was.**

## Contributing factors (blameless)
- The release check never cut the connection on the live site, so a promise made in words was never tried there.
- A failure to open leaves no trace on our side.

## What fixed it
- With no signal, a page open gets the saved `/app/`.
- When our server answers a page open with a 5xx, she gets the saved app too, on the same address. A 4xx stays as it is.

## Corrective actions
| # | Action | Type (Fix/Prevent/Process/Doc) | Status |
|---|--------|--------------------------------|--------|
| 1 | Fall back on the saved `/app/`, with no signal and on a 5xx | Fix | Live in v529 |
| 2 | `test/sw-saved-app.test.js`: an invite, each shortcut to its own sheet, a failing server, on a server that redirects; broken copies turn their own rows red | Prevent | Done, in `tools/gates.js` |
| 3 | `no-signal(live)`: a fresh profile on the live site, the connection really cut, a shortcut's link. Part of the check after each release | Prevent | Done. First run on the live site 25 Dec, 02:01 (+0530), the Feed shortcut on v529: the first screen appears |
| 4 | `tools/serve.js` redirects as production does, and a table asks both the same 14 addresses | Prevent | Own branch; needs the whole suite |

## Left as it is
- `/app/index.html` stays in the saved list: the site's offline page shows "Open Cubby" only when it finds that name,
  and phones hold saved copies of that page.
- Opening `/app/index.html` itself probably fails in the same way, even with a signal (not tried). No link, shortcut or
  start page of ours leads there.

## Lessons
- When a fault exists only in production, the difference that hid it is the thing to cure. Until then it is waiting for
  the next file.
