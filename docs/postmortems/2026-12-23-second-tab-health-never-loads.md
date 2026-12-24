# Post-mortem — a second Cubby tab or window never opens her health

- **Date:** 2026-12-23
- **Severity:** P1
- **Duration:** live since main 5ccfabd9 (12 Dec 2026 19:08, train #76) → the release carrying this file's fix
- **Status:** FIXED (24 Dec 2026; found in review)
- **Author:** red-team fixes lane

> Policy: **every breakage gets a documented, blameless 5-Whys post-mortem.** Blameless = focus on
> systems and decisions, not people. Be honest, including our own contributing actions. If a "why"
> is inferred rather than proven, say so.

## What happened
A parent who opens Cubby in a second tab or window of the same browser, after the first has loaded,
sees her health records stay on "Loading your health records…" in that second one. Her journey waits
the same way when that browser holds no pregnancy yet. Reloading the second tab does not help.
Closing the first one does: within seconds the second opens normally.

Nobody reported it. It surfaced on 23 Dec while staging a two-tab test for another change (#118):
the second tab never became ready, so the test could not reach the state it meant to test. A
control with two plain tabs, nothing faked, failed the same way, and a headful run with two real
windows confirmed it.

## Impact
- **Who:** anyone using Cubby in two tabs or windows of one browser at once (desktop browsers above
  all). The iPhone and Android apps and an installed PWA in its own window run one page at a time and
  are not affected (inferred from how they open pages, not tested).
- **What:** in the second tab her health inputs stay closed and her health is not written from there.
  Her journey's health card waits too.
- **Data:** nothing is lost or overwritten. The waiting is the safe direction: the gate it trips exists
  so that a phone never writes her health before the server has answered. The first tab works
  normally throughout.

## Root cause
Confirmed by test (a scratch harness, not committed; results below):

- Cubby turns on Firestore's shared-tab persistence (`enablePersistence({ synchronizeTabs: true })`,
  `app/firebase-init.js`, since 71bb4c25 on 9 Jun 2026). One tab does the listening for the whole
  browser, and the others read through it.
- A later tab that listens to a query the first tab already holds gets only answers marked
  `fromCache`. The shared target state stays "not-current" (her journey doc's target, id 24, in
  every run), so the later tab is never told the server has answered.
- On 5 Dec (ca68d605) her health began waiting for a first answer that is not from the cache before
  it opens (`matLoaded`, `app/store-firebase.js`). On 12 Dec (59d8e306, a1012dc4) a phone holding no
  pregnancy began waiting for her journey's answer the same way (`pregAnsweredFor`). In a later tab
  neither answer ever comes.

The SDK side is older than our gates. At ca68d605^ (same vendored SDK 10.12.2) the later tab's own
listeners on the same queries also got cache-only answers. Health opened anyway there, because
nothing waited for the server yet.

| Run (headful Chrome, fresh profile, emulator) | main aa69ff8b | ca68d605^ |
|---|---|---|
| Two windows, both visible | not ready after 30 s | opens (no gate); B's listeners cache-only |
| Two tabs, the first hidden | not ready | opens; B's health once cache then server |
| Second opened before the first's first server answer | ready | opens |
| Second reloaded | still not ready | opens; B's listeners cache-only |
| First closed | ready within 30 s, server answers | server answers |

## 5 Whys
1. **Why does the second tab stay on "Loading your health records…"?** `LL.matReady()` stays false:
   `matLoaded` is never set, because every snapshot its health listener receives is `fromCache`.
2. **Why is every snapshot `fromCache`?** With shared-tab persistence, a later tab joining a target
   that an earlier tab already brought current is not told it is current. The shared state it reads
   stays "not-current" (confirmed in the dump; the SDK-internal reason is inferred).
3. **Why does that block her health?** Since 5 Dec, health opens only after a server answer, and
   "server answer" was defined as "a snapshot not marked `fromCache`". That definition holds for one
   tab, not for a later tab in a shared browser.
4. **Why was the definition not tested with two tabs?** Every health and journey gate test opens one
   page per browser context. Nothing in the suite opens a second page of the same profile while the
   first is live.
5. **Why does nothing open a second page?** The test harness models "a phone" as one page in one
   context, and multi-tab was never on the list of surfaces (the visual audit walks tabs of the app,
   not tabs of the browser). → **Root cause:** a server-answer gate built on `fromCache` met a
   shared-tab mode that never clears `fromCache` for a later tab, and no test opened two tabs.

## Contributing factors (blameless)
- The waiting fails safe and silently: no error, no write lost, just a calm loading line, so neither
  a person nor a gate notices it.
- Shared-tab persistence was turned on in June for a different reason (offline cache across tabs).
  Its effect on `fromCache` was never written down next to the gates that later depended on it.
- The trap was found only because a second test needed two signed-in tabs.

## What fixed it
A tab whose listener has no server answer yet asks the server itself (`askTheServer`,
`app/store-firebase.js`), 1.5 s after it starts listening and then further apart, 30 s at most. It
opens only when what the server sent is exactly what this tab's own listener holds, server time
included. A tab holding an older copy stays shut and asks again.

The question is a transaction's read, thrown away before it commits, so nothing is written. The
first plan was `get({ source: 'server' })`, but that is a listen too, and goes through the same
shared state (read from the SDK, not tested). Turning shared-tab persistence off was the other option: larger, and it changes how
Cubby works offline across tabs.

## Corrective actions
| # | Action | Type (Fix/Prevent/Process/Doc) | Status |
|---|--------|--------------------------------|--------|
| 1 | A later tab asks the server itself | Fix | DONE |
| 2 | `second-tab-emu`: two tabs of one profile, health opens in both, updates still arrive, an older copy never opens (red on main at f8cf0a5b: 1.1) | Prevent | DONE |
| 3 | The same gate for the journey with no pregnancy (red on main: 3.1), and `second-tab-mut`, four mutants | Prevent | DONE |
| 4 | Note beside `matLoaded` and `pregAnsweredFor`: "a server answer" in a later tab | Doc | DONE |
| 5 | "Two tabs of one browser" is a surface to stage (`docs/TESTING.md`, Adding a test) | Process | DONE |

## Lessons
- "Not from the cache" means "the server answered" only for the tab that does the listening.
- A gate that waits safely can wait forever. A safe wait still needs a test that it ends.
- Two tabs of one browser are a surface of their own, like a second phone, and need their own staging.
