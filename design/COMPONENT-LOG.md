# Component log

Every piece of UI goes through four stages. This file is the record of where each one is, so
nothing gets built that was never shown, and nothing that was approved gets quietly lost when a
session ends.

    1. RENDER    an HTML mockup of what is intended          -> design/components/*.html
    2. APPROVE   the founder reacts                          <- a real gate
    3. FIGMA     the component, with its description         -> deferred, see below
    4. BUILD     scalable, loveable, best in class, on brand -> code, behind the gates

**Stage 3 is deferred, deliberately.** Figma is connected and works
(`whoami` -> Saurav Patro), but the only writable seat on this account is on a team called
**Health passport** (`team::991585478486878876`, Full). The other, **Saurav's Starter team**
(`team::1564945629291242088`), is a **View** seat: nothing can be created there.

Rather than file Cubby's design system inside a team named after a different product, the specs
live in `design/components/cubby-components.html` in the exact shape Figma needs: component paths,
description strings, properties, variants, anatomy, and the variable each part binds to. When a
Cubby team exists, publishing is transcription. The order to publish in is the last section of
that file.

---

## Widgets — home screen

| Component | Render | Approved | Figma | Built |
|---|---|---|---|---|
| `Widget / Part / StatusCell` | 2026-09-28 | 2026-09-29 | waiting on a team | — |
| `Widget / Part / ActionButton` | 2026-09-28 | 2026-09-29 | waiting on a team | — |
| `Widget / Part / Header` | 2026-09-28 | 2026-09-29 | waiting on a team | — |
| `Widget / Post birth / Medium` | 2026-09-28 | 2026-09-29 | waiting on a team | blocked: after the first App Store submission |
| `Widget / Post birth / Small` | 2026-09-28 | 2026-09-29 | waiting on a team | blocked: same |
| `Widget / Post birth / Lock screen` | 2026-09-28 | 2026-09-29 | waiting on a team | blocked: same |
| `Widget / Pregnancy / Quiet` (default) | 2026-09-28 | 2026-09-29 | waiting on a team | blocked: same |
| `Widget / Pregnancy / Detailed` (opt-in) | 2026-09-28 | 2026-09-29 | waiting on a team | blocked: same |

Render: Design canvas, https://claude.ai/artifact/5uT24tX7nHpn1MSxGQKhWm (private).
Spec: `design/components/cubby-components.html`.

**What the build needs before it can start**, none of which exists yet:
- a tracked source directory for Swift, because `/ios/` is gitignored (`.gitignore:26`) and anything
  added in Xcode dies on the next `npx cap sync`
- an App Group, so a widget process can read what the app knows; there is no shared container today
- `tools/cap_ios_configure.rb` taught about a second target — line ~190 is
  `project.targets.find { |t| t.name == 'App' } or abort`
- `tools/cap_ios_build.sh` extended to inspect the `.appex`, not only `$APP`

---

## Code components and server-driven content (config + SDUI)

Accepted by the founder on 2026-10-12. Plan: `design/DESIGN-SYSTEM.md` §4, "From vocabulary to code".
Decision: `docs/plans/2026-10-09-ADR-001-sdui.md`.

| Component | Render | Approved | Figma | Built |
|---|---|---|---|---|
| `Home / Anchors` (top, feed, alerts) with remote config | not needed: no visible change | 2026-10-12 | n/a | branch `claude/config-sdui` (c3fc199b), merges after the full suite |
| `Code / AlertPill` | not needed: it reproduces today's pills | 2026-10-12 (plan) | waiting on a team | 2026-10-27, branch `claude/config-sdui`: all 13 pills, gate `alert-pill` |
| `Code / SetItemRow` | not needed: it reproduces today's rows | 2026-10-12 (plan) | waiting on a team | 2026-10-27, branch `claude/config-sdui`: the Settings and Data sheets (23 rows), gate `set-item`. The other 40 hand-written rows move when their screen is next touched; the gate's ratchet only lets that number fall |
| `Code / AskCard` (the card that asks her one thing, canonical `.coach`) | not needed: it reproduces today's cards | 2026-10-12 (plan) | waiting on a team | 2026-12-06, branch `claude/ask-card`: the server card, the four coach marks and the install card (3 call sites), gates `ask-card` (markup and the real call sites) and `ask-card-taps` (a real tap) |
| `Code / ChipRow` (a choice in a rail, canonical `.chip` and `.chip-row`) | not needed: it reproduces today's chips | 2026-10-12 (plan) | waiting on a team | 2026-12-06, branch `claude/chip-row`: the four Health log sheets (5 rails), gates `chip` and `chip-taps`; 32 hand-written chips and 26 rails left, moved a screen at a time |
| `Code / Seg` (a segmented control, canonical `.seg`) | not needed: it reproduces today's strips | 2026-10-12 (plan) | waiting on a team | 2026-12-06, branch `claude/seg`: the 17 hand-written strips and `setItem`'s On and Off (18 call sites), gates `seg` and `seg-taps`; no hand-written `.seg` left (`.unit-toggle`, the Log tab's `.hm-seg` and the growth chart's `.gx-seg` stay) |
| `Code / Button` (the primary and ghost buttons, canonical `.btn-primary` and `.btn-ghost`) | not needed: it reproduces today's buttons | 2026-10-12 (plan) | waiting on a team | 2026-12-06, branch `claude/btn`: the log's timer, edit, delete and restore buttons and the two keepsake sheets (27 call sites), gates `btn` and `btn-taps`; 174 hand-written ghosts and 139 primaries left, moved a screen at a time |
| `Code / SheetHeader` (the title and line that open a sheet, canonical `.sheet h2` and `.sheet .sub`) | not needed: it reproduces today's headers | 2026-10-12 (plan) | waiting on a team | 2026-12-06, branch `claude/sheet-head`: the log's sheets, the keepsake sheets, Log out, Delete my account, Delete data, Due date & schedule and the routines sheet (24 call sites), gates `sheet-head` and `sheet-head-taps`; the rest moved a screen at a time |
| `SDUI / ProSheet` and `SDUI / NudgeCard` from registry components | 2026-10-27 | 2026-11-16 ("lets do all", on the canvas) | waiting on a team | 2026-11-16, branch `claude/sdui-layer2`: config `layout.proSheet` words and `layout.homeCard`, gates `sdui-layout` and `config-app`, operator guide docs/config-app.md |

**Layer 2, as built (16 November 2026).** The four open questions, answered by the build: a Pro card may
appear on home, but only through the server card slot, off unless config names one, never during loss
holding or after a pregnancy loss, "Not now" kept per person; the slot sits after the alerts and the
frame enforces it (homeOrder moves it back even when `home.order` names it first); the intro, the feature
rows, the note and the button labels are server words with today's words as the fallback; and the iPhone
app never offers the web checkout (Apple 3.1.1), which changes nothing until config switches selling on.
With no layout, every Pro sheet state (waitlist, registered, locked, tasted out, checkout, Pro, night,
320px) and home in both themes measured byte-identical to main.

Render: Design canvas, https://claude.ai/artifact/SQwjG6QC8uiw1NbXLiLwQn (private). Four boards: the Pro sheet
built from server blocks (waitlist and checkout states), home with a server card in a new feed-anchor slot that
the frame places after the alerts, the rejected free-form layout (promo first, dose alert hidden by config), and
the registry of blocks, actions and icons. Decisions it asks for: whether a Pro card may appear on home at all,
whether the intro and feature rows are server copy or stay in code, and the iOS price question (Apple 3.1.1).

---

## Rejected, with the reason kept

Recorded so the same idea does not arrive again in six months as a fresh suggestion. Full reasoning
in the Rejected section of the spec sheet.

| Idea | Why not |
|---|---|
| Pregnancy multi-status grid (kicks, BP, weight, contractions, mood) | Tells the room; medical dashboard on glass; four of five are `ownerOnly`; two are empty before 28 and 36 weeks |
| Streak, daily total or target on the post-birth widget | Fails the Anxiety Test; a streak punishes the night she could not log |
| A fourth statistic on the medium widget | Halves the number size, and the number is the reason to look |
| Pregnancy on the lock screen, in any form | A lock screen renders without unlocking |
| Pro gate on the glance widget, or on any widget or quick-action logging button | Breaks four published promises, e.g. pricing:68 "We'll never paywall logging or caregiver sharing" and how-it-works:156 "The things you reach for at 3am are the free ones". Rejected 2026-09-30 |
| Pro gate on widgets or quick actions in iOS before In-App Purchase exists | Apple 3.1.1: unlocking a feature inside the app requires IAP, and there is no StoreKit. Deferred, not rejected: see docs/plans/2026-09-30-pro-gating-widgets-verdict.md |
| "Widget looks" as the Pro element | Costs a picker, storage, a taste counter and lapse rules; palettes are invisible on lock screen, tinted and StandBy. Sells nothing. Rejected 2026-09-30 |
| A `go('home')` fallback for a wrong-stage deep link | Changed nothing visible: the pregnancy shell ignores `view`, so before and after were identical. Reverted 2026-09-26 |

---

## Shipped without a widget stage

Recorded for completeness: these were invisible changes, so there was nothing to draw.

| Change | Date | Note |
|---|---|---|
| `sheetHead`: the title and line that open 24 sheets (the log's sheets, the keepsake sheets, Log out, Delete my account, Delete data, Due date & schedule, the routines sheet) are one component; the words and boxes are unchanged, three behaviours are fixed on purpose | 2026-12-06 | Measured in a real browser against the tree before it (60daca24), each tree served by its own serve.js: 38 scenes, 152 dumps at 320 and 390, light and night, every element the same in box, computed style, text and attributes (4,104 compared). Raw, the only difference is 28 whitespace-only text nodes in the timer and running-feed sheets (a newline the hand-written pair had between the title and its line); no box or style moves. Fixed on purpose, written down: (1) a title holding an escaped apostrophe or ampersand (a name like O'Neil, "Due date & schedule") read as a different title on every redraw, so each redraw pushed a phantom back step (0, 1, 2 before; 0, 0, 0 after); (2) the same headings lost their info dot; (3) a log's photo and its edit sheet share a title, so "Edit this log" replaced the photo with no way back; `openSheet` now takes an optional key (`photo:<id>`, `edit:<id>`) and keyed sheets are known by it, and removing the photo from that edit sheet drops the photo's stale sheet from the way back. Also fixed: the info dot was drawn with a string replacement, so a member-written label holding `$'` or `$&` drew the heading twice. Bent copies went DIFF where expected. Hand-written heads left: 126 sheets open on an `<h2>`, 123 of them as an `<h2>`/`.sub` pair, held by exact ratchets. |
| `uiButton`: 27 primary and ghost buttons (the timer sheets, the forgotten-nap line, edit and its delete confirm, Recently deleted, the Together tile and the keepsake nudge) are one component; no visible change | 2026-12-06 | Measured in a real browser against the tree before it (da870bad), each tree served by its own serve.js: 21 scenes opened, then every button tapped on a fresh copy of its scene (272 steps at 320 and 390, light and night), every element the same in box, computed style, text and attributes (4,944 compared), and the saved state the same after every tap. The only structural change, written down: each button carries `type="button"` and `data-act`/`data-args` instead of an onclick string; the inline style strings are byte for byte the same. Raw, 224 steps differ, by those attributes and nothing else. Two bent copies, the inline look's padding at 7px 11px and the line look's font at 15px, went DIFF at exactly the trash steps and the home line. Interpolated inline handlers 264 to 241. |
| `segRow`: every `.seg` strip (the 17 hand-written ones and `setItem`'s On and Off) is one component; no visible change | 2026-12-06 | Measured in a real browser against the tree before it (3e11a036), each tree served by its own serve.js: every strip opened and tapped the same way (224 steps at 320 and 390, light and night), every element in the sheet or tab the same in box, computed style and text (19,424 compared), and the saved state the same after every tap. One structural change, written down: the stage sheet's strip moved its 14px bottom margin onto a wrapper div, so that comparison skips the classless wrapper and the strip's own margins; raw, only the stage sheet's 20 steps differ, by that wrapper. Two bent copies, the wrapper's margin at 12px and the strip's gap at 4px, went DIFF at the stage steps and at every strip scene. Interpolated inline handlers 270 to 264. |
| `chipRow`: the Health log sheets' rails (symptom, doctor type, visit reason and doctor, today I noticed) are one component; no visible change | 2026-12-06 | Measured in a real browser against the tree before it, each tree served by its own serve.js: the four sheets opened and tapped the same way (84 steps at 320 and 390, light and night), every element in the sheet the same in box, computed style and text (2824 compared), and every draft the same after every tap. A copy bent in two places (the rail's gap, the doctor chip's id) went DIFF at all 84. The rail's `white-space:normal` was dropped: `.chip` sets its own `nowrap`, so it reached nothing. |
| Home markers: `renderHome` wraps every widget a slot prints, every alert pill and each anchor in HTML comments (`<!--w:id-->`, `<!--a:feed-->`), so a test can read which widget is where | 2026-12-07 | Not needed: no visible change, comments are not elements. Parity measured against main (d366bcde) in 21 seeded households (new, dose, settled, a sick day with every locked pill, server card, quiet hours at 03:10, eight with a config document), each booted on both trees at Mon 16 Nov 2026 10:10 Europe/London: 2,610 elements, 1,524,242 computed style values, every box, innerText, the HTML with comment nodes removed and the one-card queue identical, 244 comment nodes on the new side and none on main. A copy whose `mark()` wraps in a div goes DIFF in 21 of 21. `tools/config_check.js` check `the markers` holds it to the source, with 8 breaks that each turn it red |
| `askCard`: the server card, the four first-open coach marks and the install card are one component; no visible change | 2026-12-06 | The server card draws the same bytes as before (both builds' serverCard run in a vm, escaping probes included). Written down before the move: the coach mark's icon box carries an inline style equal to its CSS default (feed-soft, feed; no night override exists); the install button loses a redundant font-size:13px (--fs-body is 13px), so the type ratchet falls 341 to 339; the empty, hidden #homeInstallMsg goes (nothing writes it: addToHomeScreen only opens the install flow); 'Log, Rituals & Stats' is escaped to &amp;, the same text. Interpolated inline handlers 276 to 275. Gate `ask-card`: 12 checks, 28 breaks each red, red on the tree before it (10 of 12). |
| `craft` gate: the mechanical tells of agent-made copy and CSS fail `tools/craft_check.js`, and the brand is exempt by name | 2026-11-26 | Static, about 2 s, wired as `craft`. 12 hard checks at zero (em dash in attributes, non-range en dash, stacked exclamation marks, buzzwords, chatbot residue, stock openers, vague link labels, gradient text, coloured glow, hover zoom, focus outline lost, 100vw). 16 per-file ratchets in tools/craft-baseline.json, first measured at 702 body em dashes in 69 files, 141 in JSON-LD, 15 in app and site strings, 4 placeholders on the privacy and terms pages and 81 emoji used as control icons. The self-test stages every check red and the uppercase labels, middle-dot meta, eyebrows and border-left stripes green |
| Manifest `shortcuts` (Feed, Sleep, Nappy) | 2026-09-26 | Long-press an installed Cubby. Android and desktop today; iPhone needs the native half |
| `sw_cache_guard` derives the bump list from the service worker | 2026-09-26 | The old pattern missed 8 of 30 precached assets, including the manifest |
| `deploy-excl(live)` asks production instead of localhost | 2026-09-24 | Had never once checked production |
| `Code / SetItemRow`: the 23 rows of the Settings and Data sheets become `setItem(props)`, sharing the escaping, token check, action attributes and icon box with `alertPill` | 2026-10-27 | Parity measured against the old tree in 8 households: all 23 rows, 640 of 648 screenshots byte-identical, every tap reaching the same handler with the same values, the info dot on the family row still opening its own explainer and never the row. The other 8 screenshots are the fix: the Guardians row printed a guardian's own member name raw, so a name holding markup rendered as markup; it is text now |
| `Code / AlertPill`: the 13 hand-written alert pills become one component, `alertPill(props)`, and their 17 inline handlers become named actions in `UI_ACTIONS`, run by one listener on the document | 2026-10-27 | Pixel, style and tap parity measured against the old tree, pill by pill: 13 kinds, 136 screenshots byte-identical at 320 and 390 in both themes, every button reaching the same handler with the same arguments. On main this closes the pill half of the stored-script class: the dose, month and consent buttons put member-written ids (and a photo id) inside onclick, and the illness pill printed a member-written temperature and unit raw, which no gate covered. The full id fix for the rest of the app is 33d13699 on `claude/launch-prep`, not merged; its 13 pill hunks will conflict with this one and resolve to the component. The consent shield stays at 17px, the one glyph off the type scale, so no pixel moved |
| App Review notes rewritten | 2026-09-29 | Text for Apple, not a screen. The August draft sent the reviewer to a "Care" tab that does not exist and promised a vaccine schedule in progress and a shared photo album the seeder never writes |
