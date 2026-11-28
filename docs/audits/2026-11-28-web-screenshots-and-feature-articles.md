# Website screenshots and feature articles: audit, 28 November 2026

Tree judged: `origin/main` at `4e50b5e6` (app `little-log-v381`). 660 article pages. The pictures were
taken again on `20c1d2cf` (v389) the same day and came out byte for byte the same.

How to read this: "drawn" means a picture of the app made by hand (HTML or SVG), not a capture.
The feature list comes from reading the code. Rows marked **seen** were also run in the app with an
invented family. Anything not marked seen should be run before an article is written about it.

## 1. Why the site had no real screenshots

1. The main pages were built with hand-coded phone drawings. Twelve more drawings (SVG) were added to
   product articles on 24 June.
2. Real capture was built on 25 August, but only for the three install-sheet pictures in
   `icons/screenshots/`. No web page used it.
3. Capture scripts for the website were written around 20 November. They stayed as uncommitted files
   in one working folder (no commit on any branch holds them), each tied to one local port, and no
   page was edited to use their output.
4. Since 13 November `tools/brand-images.json` has listed the twelve article drawings under
   "needs founder decision: keep them, or replace each with a real screenshot?" It is still open.
5. No gate asked for a real screenshot, so nothing could go red.

What changes with this work: the scenes live in `tools/web_shot_scenes.js`, one command takes every
picture (`node tools/web_shots.js --approve`), and the `web-shots` gate holds pages to the files.

## 2. Marketing pages

| Page | Before | Where the drawing differs from the app | Now |
|---|---|---|---|
| `/` | 2 drawn phones | Emoji icons. "While you were away" is drawn as four rows with a handover note; the app shows one summary line and who logged. | Real |
| `/features/` | 5 drawn phones | Emoji icons. The circle, memories and "today" screens are laid out differently from the app. | 4 real. Vaccines stays drawn until the Health redesign is live (section 9) |
| `/pregnancy/` | 3 drawn phones | Tab bar drawn as Week, Visits, Scans, Health; the app has Home, Moments, Care, and no tab bar while trying. "Kicks today, 10 by 11:30" is not a home card. | Real |
| `/how-it-works/` | 1 drawn phone | Same "Today, together" drawing as the home page. | Real |
| `/why/`, `/pricing/`, `/faq/`, `/about/`, `/contact/`, `/editorial/`, `404` | No product picture | | No change proposed |
| `/g/` (guest games) | Artwork only | | No change proposed |
| `/vaccination-schedule/` country pages, `/de/impfkalender/` | No pictures | | Not in this pass |
| `/articles/` and `/articles/cubby/` hubs | Cards, no pictures | | New articles get cards at rollout |

The small caption line inside each drawn screen goes with the drawing.

## 3. Articles

| What the page shows | Count |
|---|---|
| A drawn SVG of an app screen | 12 |
| A title card (`hero.png`), no picture of the product | 140 |
| No picture | 508 |

The twelve drawings. "Not in the app" was checked against the code.

| Article | Drawing | Not in the app | Real scene to use |
|---|---|---|---|
| `cubby-family-circle` | `family-circle.svg` | Invite row and role badges drawn differently | `family-circle` (done) |
| `cubby-rituals` | `rituals.svg` | One multi-step bedtime ritual; "5 of 7 nights" for the group | `rituals` |
| `cubby-vaccine-tracker` | `vaccine-tracker.svg` | "(in 4 days)" | `vaccines-uk` |
| `cubby-pregnancy-tracking` | `pregnancy.svg` | Week 26 shown as a cucumber (the app says lettuce); length and weight; "reminded in-app" | `pregnancy-week` |
| `coordinated-baby-care` | `log-main.svg` | "Log something" button | `timeline-two-carers` (done) |
| `cubby-night-feed-problem` | `log-night.svg` | A "last fed" header naming who logged it | `night-log` (done) |
| `cubby-nanny-handover` | `nanny-handover.svg` | A "handover at 3 PM" marker | `nanny-day` (done) |
| `cubby-medicine-log` | `add-medicine.svg` | "Given at" form; "next dose not before" | New scene, after a health look at what it shows |
| `cubby-temperature-tracker` | `temperature-note.svg` | "Temp dropping" badge | New scene, after a health look at what it shows |
| `cubby-growth-tracker` | `growth-chart.svg` | "Above average", "+2.0 kg since birth" | New scene needed, after the text is fixed (section 5) |
| `cubby-before-the-appointment` | `pre-appointment.svg` | "Share as PDF, coming soon" | New scene needed, after the text is fixed |
| `cubby-privacy-layers` | `privacy-layers.svg` | It is a diagram, not a screen | Founder call: keep as a diagram or drop |

## 4. Shipped features and whether an article explains them

"Own" means a product article explains it. "Passing" means a line or two. "None" means no article.

| Area | Feature | Article | Seen |
|---|---|---|---|
| Logging | Feed, nap and nappy quick log | Own / passing | seen |
| Logging | "Say it": type or speak an entry | None | seen (typed; microphone not testable here) |
| Logging | Log for one, both or all (twins) | None | seen |
| Logging | Bring in old logs from a CSV | None | seen |
| Logging | Solids with food chips, first tastes | Passing / none | |
| Logging | Pumping, "add to the day", undo and recently deleted | Passing / none | |
| Logging | Notes for everyone or one person | Own (out of date) | |
| Home | Last feed, last sleep, last nappy | Own | seen |
| Home | While you were away | None | seen |
| Home | Today's recap, copy or share | None | seen |
| Home | Wake window from your own naps | Passing | seen |
| Log | Timeline with who logged | Own / passing | seen |
| Log | Week and month strips, stats | None | |
| Health | Vaccine dates on 11 country schedules plus a general one | Own (out of date) | seen (UK) |
| Health | Vaccine visits into your phone's calendar | None | button seen |
| Health | Illness episode, nappy colour, yellowing log | None | |
| Health | Medicines and as-needed limits | Own | |
| Health | Growth charts with WHO or CDC curves | Own (out of date) | |
| Health | Symptoms | Own (out of date) | |
| Health | Care team, visits, "things to ask" | Own (out of date) / none | |
| Health | Doctor summary and PDF | Own (out of date) | |
| Health | Fill vaccines in from a photo of the card | None | |
| Memories | Birth poster and monthly memory cards | None | seen |
| Memories | Moments cards for firsts | None | seen |
| Memories | Photo editor, then and now, growth collage | None | seen (tiles only) |
| Memories | Rituals and weekly rhythm | Own (out of date) | seen |
| Circle | Family and sharing | Own | seen |
| App | Night appearance | None | seen |
| App | Add to home screen, offline | Own | |
| Pregnancy | Week view | Own (out of date) | seen |
| Pregnancy | Weeks and visits into your phone's calendar | None | seen |
| Pregnancy | Kick counter, contraction timer | None / passing | |
| Pregnancy | Blood pressure, glucose, urine, supplements, nausea logs | None | |
| Pregnancy | Birth plan and hospital bag | Passing | seen |
| Pregnancy | Moments cards, bump and scan album | None | |
| Pregnancy | Family games: boy or girl, due-date pool, guest link | None | seen (app, and the guest page against this tree's Worker) |
| Trying | Cycle range, "Today I noticed", appointment summary | None | seen (home) |
| Loss | Quiet mode, kept memories | None | |

Not shipped, so not photographed and not to be written about: home-screen widgets, Our Den (switched
off in the app), a browsable milestone library with typical ages, and pet firsts.

## 5. Product articles whose text no longer matches the app

Not changed here. A real screenshot should not go under text that says the opposite.

| Article | Says | The app |
|---|---|---|
| `cubby-growth-tracker` | Does not plot WHO or national centile curves | Overlays WHO or CDC curves when sex is set |
| `cubby-symptom-diary` | No symptom entry type | Has a symptom log |
| `cubby-care-team` | No contacts section | Has a care team |
| `cubby-before-the-appointment` | Doctor PDF is coming soon | PDF report exists (one free, then Pro) |
| `cubby-vaccine-tracker`, `what-is-cubby` | Five country schedules | 11 countries plus a general schedule |
| `cubby-pregnancy-tracking`, `cubby-one-app`, `what-is-cubby`, and a card on `/pregnancy/` | A due-date countdown | The pregnancy home shows no countdown |
| `cubby-rituals` | Measures "within 30 minutes of planned" | Shows how many of the last 7 days |

## 6. App wording seen while capturing

Not fixed here.

- Weeks 15, 16 and 28 read "about the size of a apple / a avocado / a aubergine", on screen and in
  the titles of the weeks calendar export.
- The monthly memory card says "Diapers"; the rest of the app says nappy.
- The guest games page says "1 guesses".
- On the birth poster the name sits across the bunting.

## 7. New articles proposed (waiting for the founder's yes)

Search phrasing was checked with Google autocomplete (United Kingdom, 28 November). Autocomplete
shows how people phrase a search, not how many search it.

| # | Working title | Phrases seen in autocomplete | Notes |
|---|---|---|---|
| 1 | A boy or girl guessing game the whole family can join online | gender guessing game online; gender prediction game online; baby due date pool app | Guests need a nickname, no account |
| 2 | Make a birth announcement poster and monthly cards from your phone | baby announcement maker free; birth announcement maker | Free shares carry a small "made with Cubby" mark |
| 3 | Switching baby trackers: bring your old logs with you | baby tracker import data; baby tracker export data | Feeds, sleeps and nappies only. No other app named |
| 4 | Tracking twins: log one, both or all at once | twin baby tracker app; baby tracker for twins | |
| 5 | While you were away: your baby's day, already written down | baby daily report; shared baby tracker app | |
| 6 | Your pregnancy weeks in the calendar you already use | pregnancy weeks calendar by due date; pregnancy week calendar app | Fix the "a aubergine" titles first |
| 7 | Birth plan and hospital bag, in one place | hospital bag checklist app; birth plan app | Packing list only, no medical advice |
| 8 | Say it: log a feed by typing or speaking | little autocomplete signal | Try the microphone on a real phone first. Five free structured saves |

Held back:
- **Needs a health decision first:** kick counter, contraction timer, nappy colour and yellowing log,
  illness episode, filling vaccines from a card photo, pregnancy readings, the trying-to-conceive view.
- **Founder's call on tone:** quiet mode after a loss.
- **Smaller, could wait:** Night appearance, Moments cards.

## 8. What ships in the first pass (28 November)

Real screens: `/` (2), `/features/` (4 of 5), `/pregnancy/` (3), `/how-it-works/` (1), and the
articles `cubby-family-circle`, `coordinated-baby-care`, `cubby-night-feed-problem` and
`cubby-nanny-handover`. No new articles in this pass. The drawing files stay in `mockups/`.

## 9. After the 28 November release is live

The release train was simulated with this branch merged last. Nine of the first ten pictures came out
byte for byte the same. The Vaccines screen did not: the Health redesign shows vaccines as visits,
and the capture refused to write it. So the vaccine phone on `/features/` stays as drawn for now.
Once the release is live: update the `vaccines-uk` scene, take it, drop its `pending` mark, and put
it back on the page.

## 10. Re-taking the pictures

```
node tools/web_shots.js --approve        # every picture a page shows, and its approved hash
node tools/web_shots_check.js --self-test
```

The pictures are pinned to Wednesday 18 November 2026, 09:41, so a second run on the same app gives
the same files. A scene that shows the wrong screen, a banner, or covered text is not written.
After any run, open each changed picture and read it.
