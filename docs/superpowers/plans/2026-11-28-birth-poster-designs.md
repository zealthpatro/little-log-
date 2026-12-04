# Birth Poster Designs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Five new birth poster designs in five colours, with a corner QR on free posters, and today's two poster defects fixed.

**Architecture:** The new designs live in a new module, `app/poster-designs.js`, which draws onto a canvas from a plain data object; `app/index.html` keeps the sheet, the data and the Classic composer. Paintings and the QR are baked ahead of time into `app/poster-art/v2/`.

**Tech Stack:** Canvas 2D, plain JS, Pillow and numpy for the bake script, puppeteer-core gates.

**Spec:** `docs/superpowers/specs/2026-11-28-birth-poster-designs-design.md`

## Global Constraints
- Branch `claude/birth-poster-designs`, from `origin/main`. Commit only on the founder's yes. Never push `main`; open the PR as a draft.
- No third-party request while making a poster. Fonts, art and QR ship from this origin.
- Parent-facing copy follows `DESIGN.md` §A7: warm, brief, sentence case, no em-dashes. Names exactly: Moonlight, Our family, Adventure, Your photo, First week, Classic; Honey, Blush, Sky, Lilac, Sage.
- Painted art is ChatGPT (gpt-image) only, listed in `tools/brand-images.json`; prompts go into `docs/poster-art-jobs.json`. Bears wear no clothes. No text inside art.
- The seven animal posters and their switches remain, under Classic.
- Poster canvas is 1200 x 1680 units; export scale 2.8; the QR is 96 units square.
- Handlers that carry parent text use `hArg`. `poster-beat` and `xss-leaf` stay green (the poster sheet keeps at least 8 `posterPick` / `posterToggleDeco` / `togglePosterPhoto` handlers with a hostile birth place, and at least 5 chips).
- Any change under `app/` bumps `CACHE` in `app/sw.js`.
- Every new gate is seen red before its green is trusted, and is wired into `tools/gates.js`.

## Review Focus
1. Arabic and other non-Latin names (many families are in the UAE): joined, right to left, no letter spacing, still fits. Pinned in Task 3, case `arabic`.
2. Imperial and odd free text ("7 lb 8 oz", "20 in", "3,4 kg", "about 3 kilos"): inside the face or moved to the small line, never spilling. Task 3, cases `imperial`, `wordy`.
3. Offline, or one painting fails to load: no half-drawn poster is saved; a calm message appears. Task 4, case `art-fails`.
4. Wide, very tall or tiny photos: filled without distortion, upper middle kept. Task 3, cases `photo-wide`, `photo-tall`.
5. Placeholder 8:00 birth time, or no usable birth date: no clock or calendar, the row re-centres, no "Invalid Date". Task 3, cases `bare`, `no-date`.

---

## File structure
| File | Responsibility |
|---|---|
| `tools/poster_layout_check.js` | The gate: draws posters in Chrome, records every `fillText` and `drawImage` box, judges them |
| `app/poster-designs.js` | New: designs, themes, fitting, mark; knows nothing about app state |
| `app/index.html` | Poster sheet, `posterData()`, Classic fixes, export |
| `tools/bake_poster_art.py` | Originals in `art-src/` plus hand-checked masks to `app/poster-art/v2/` |
| `app/poster-art/v2/`, `app/fonts/` | Baked art, `qr.png`, Dancing Script |

### Task 1: Gate first, then fix today's two defects
**Files:** Create `tools/poster_layout_check.js`; Modify `app/index.html` (`composePoster`), `tools/gates.js`, `app/sw.js`.
**Interfaces:** Produces `node tools/poster_layout_check.js <baseUrl>`; in the page, a recorder that returns `[{text, x, y, w, h}]` for every `fillText` during one draw (box from `measureText` actual bounds).
- [ ] Write cases `classic-full-name` (full name set) asserting no two text boxes overlap, and `classic-bare` (name and birthday, 8:00 placeholder) asserting the saved draw (`preview=false`) contains none of "AT", "WEIGHING", "MEASURING".
- [ ] Run against this tree. Expected: FAIL on both.
- [ ] Fix in `composePoster`: place the full name below the measured descent of the short name; when `!preview`, skip a quadrant's label and icon when its value is missing, and lay the present quadrants out centred.
- [ ] Run. Expected: PASS. Run `poster-beat` and `xss-leaf-static`. Expected: PASS.
- [ ] Wire as `{ name: 'poster-layout', cmd: ['node','tools/poster_layout_check.js','url'] }`; bump `CACHE`; commit.

*This task is shippable on its own.*

### Task 2: Art, QR and font
**Files:** Create `tools/bake_poster_art.py`, `tools/poster_masks/*.png`, `app/poster-art/v2/*.webp`, `app/poster-art/v2/qr.png`, `app/fonts/dancingscript-700-{latin,latin-ext}.woff2`; Modify `app/fonts/fonts.css`, `tools/brand-images.json`, `docs/poster-art-jobs.json`.
**Interfaces:** Produces files `v2/{moon,family,balloon,cal,clock,scale,tape}-{honey,blush,sky,lilac,sage}.webp` (moon, family and balloon 1024 wide; objects at their native crop) and `v2/qr.png` (540 x 540, black ink recoloured `#3A2F22` on white).
- [ ] Static assertions in the gate: all 35 art files and `qr.png` exist; each is registered with its hash; no file over 140 KB; both font files exist and `fonts.css` declares `'Dancing Script'` 700 with the two files. Expected: FAIL.
- [ ] The bake script whitens near-white to pure white, applies `tools/poster_masks/<piece>.png` for the theme repaint (mask white = repaint), and writes webp quality 82. Draw each mask, then view every themed file at full size: the cub's fur, cheeks, paws and nose unchanged, no honey left in a coloured moon or balloon.
- [ ] Make `qr.png` with CoreImage (`CIQRCodeGenerator`, level M, text `https://little-cubby.com/app/?from=poster`), and read it back with `CIDetector`. Expected: the exact URL.
- [ ] Font: **needs the founder's yes to download** two files from fonts.gstatic.com (latin 24.9 KB, latin-ext 15.2 KB; SIL OFL).
- [ ] Run gate and `brand-images --static-only`. Expected: PASS. Commit.

### Task 3: The renderer
**Files:** Create `app/poster-designs.js`; Modify `app/index.html` (script tag), `app/sw.js` (add to `ASSETS`, bump), `tools/poster_layout_check.js`.
**Interfaces:** Produces `window.CubbyPoster` with:
- `DESIGNS: ['moonlight','family','adventure','photo','first']`, `THEMES: ['honey','blush','sky','lilac','sage']`
- `load(design, theme) -> Promise<art>`; rejects if any file fails
- `draw(canvas, {scale, design, theme, data, photo, art, mark}) -> void`
- `data = {name, fullName, date: Date|null, time: Date|null, weight: string, length: string, place, town, parents, line: string}` (`line` '' draws nothing)
- `DEFAULT_LINE = {moonlight: 'We love you to the moon and back', family: 'The day our family grew', adventure: 'Our greatest adventure begins', photo: '', first: 'We love you to the moon and back'}`
- `splitMeasure(text) -> {lines: string[]} | {tooLong: true}`: "3.4 kg" gives ["3.4","kg"]; "7 lb 8 oz" gives ["7 lb","8 oz"]; "about 3 kilos" gives tooLong.
- [ ] Gate cases for every design x theme with data sets `full`, `bare`, `long` ("Alexandria-Rose", full name 48 characters, long place and parents), `arabic` ("ليلى", "ليلى أحمد الهاشمي"), `imperial`, `wordy`, `photo-wide` (1600x600), `photo-tall` (600x2000), `no-date`, `no-photo`, `long-line` (60 characters), `no-line`, `arabic-line`, `emoji-line`, `one-parent` (no drawn phrase contains "our love"). Assertions: no two text boxes overlap; no text or art pixel inside the QR box; every drawn text lies inside the canvas; no "undefined", "NaN" or "Invalid Date"; a missing value draws no object; no `drawImage` of a photo changes its aspect ratio; for Arabic, `letterSpacing` is "0px" and the whole name is one `fillText`; with `mark:true` the QR region equals `qr.png` scaled with smoothing off (mean difference under 8 of 255) and a ring two modules wide round it is light; with `mark:false` neither QR nor mark text is drawn; in `wordy`, "about 3 kilos" is drawn on the small line and no scale is drawn. Expected: FAIL (module missing).
- [ ] Implement the five designs from the approved mockups (`art-src/poster-2026-11-28/compose.js` holds positions, sizes and each theme's colour values; copy the values, not the HTML). In `photo`, which the mockups did not theme, a theme changes the name, the rule and the lines under it, nothing else.
- [ ] Run. Expected: PASS. Prove it can fail: move the mark onto the facts; draw an Arabic name with spacing. Expected: FAIL each. Commit.

### Task 4: The poster sheet
**Files:** Modify `app/index.html` (`posterDefaults`, `renderPosterSheet`, `posterPick`, `drawPosterPrev`, `genPoster`, add `posterData()`), `app/teach-data.js` only if its poster copy is now wrong, `app/sw.js`.
**Interfaces:** Consumes `CubbyPoster`, `birthTimeKnown`, `isPro()`, `PhotoStore`, `albumStrip`.
- [ ] Cases: defaults are `first` for a baby with no photo, weight, length or known time, and `moonlight` otherwise, theme `honey`; design and colour chips change the preview; Classic shows the animal chips and decoration switches; colour chips are hidden for Classic; `mark === !isPro()`; case `art-fails` (one v2 file 404) disables Generate, shows "This design needs a connection the first time." and saves nothing. Expected: FAIL.
- [ ] Cases for the line: a text box labelled "Your line", `maxlength=60`, prefilled with `DEFAULT_LINE[design]`; `activeBaby().posterLine` is `undefined` until edited (the suggestion then follows the design), keeps the parent's words across designs and a reload, and `''` means no line; a line holding quotes and `<img onerror>` stays text (`xss-leaf`). Expected: FAIL.
- [ ] Implement. Generated sheet copy for new designs: "Ready to print."
- [ ] Run `poster-layout`, `poster-beat`, `xss-leaf`, `xss-sink`, `type`, `touch-target`, `sideways-320`. Expected: PASS. Commit.

### Task 5: Where a scan lands
**Files:** Modify `tools/poster_layout_check.js`, `test/native-deeplink.test.js`.
- [ ] Cases: `/app/?from=poster` boots like `/app/` (signed out: the front page; seeded `?e2e=1`: the home screen) with no page error and no reload; in the native-link test, a `/app/?from=poster` link, warm and cold, routes nothing and reloads nothing; the live `apple-app-site-association` pattern `/app/*` covers the address. Expected: the new assertions run; any FAIL is fixed in app code before the QR ships.
- [ ] Before release, scan a printed poster with an iPhone that has the app and one that does not.
- [ ] Run `poster-layout`, `native-deeplink`. Expected: PASS. Commit.

### Task 6: Figma, proof and hand-back
- [ ] Add the approved designs and colours to Figma with a short description per design (the founder's usual step; done before Task 3 is started).
- [ ] Capture the real sheet and each exported poster from this tree at 390 and 320 wide, open every picture, and show the founder.
- [ ] Touched gates through `~/cubby-work/job.sh`. Draft PR only on the founder's yes.
