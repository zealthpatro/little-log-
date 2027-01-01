# config/app: changing Cubby without a deploy

One Firestore document, `config/app`, changes words, switches, the home order, the Pro sheet's words
and one home card on every phone at once. No push, no 45-minute suite, no App Store review: an open
app reads it at once, the rest on their next open. It is read-only to every client (firestore.rules, `match /config/{doc}`);
only the admin key writes it.

The app validates every field with its own rules (`cubbyConfigClean` in `app/index.html`) and drops
anything it does not accept, drawing its own words instead. So a mistake never breaks a phone, but it
also never shows up: a typo just looks like nothing happened. That is why there is one command for it.

## The one command

Run from the main checkout, which has the admin key (`tools/serviceAccountKey.json`, gitignored):

    node tools/config_app.js check docs/config-app.json     # what every phone would do, and anything dropped
    node tools/config_app.js show                           # the live document, and what phones do with it
    node tools/config_app.js set docs/config-app.json       # the change against live, nothing written
    node tools/config_app.js set docs/config-app.json --yes # write it, read it back

Each command judges the document twice: with this checkout's own validator, and with the one in the
build production serves right now (`https://little-cubby.com/app/`), because only the live build is
what phones run today. A checkout ahead of the deploy accepts fields every live phone still drops.

`set` refuses a document that either build would lose a field of, so what is written is exactly what
phones use. To write fields ahead of the deploy that carries them, add `--ahead`: it writes, and says
which fields stay unused until that deploy. The file is the whole document: a key left out of the file
is removed from config/app.

## The starting document

`docs/config-app.json` holds exactly what the app ships today. Creating config/app from it changes
nothing a parent sees; it makes the pipeline live, so the next change is an edit of one file.

```json
{
  "pro": {
    "launch": "January 2027",
    "priceLine": "Cubby Pro · $9/month, or $90/year (save 17%) · 7-day free trial"
  }
}
```

## What it can change

Layer 1 (live since 13 October 2026):

| Field | What it does | Rules |
|---|---|---|
| `pro.launch` | the launch month the Pro sheet prints | plain text, 1 to 160 characters, no `< > " ' & \` or backticks |
| `pro.priceLine` | the price line under Register for Pro | same |
| `pro.checkoutUrl`, `pro.portalUrl` | switch the sheet from registering to selling, once selling is switched on in code | Dropped until `PRO_SELLING` is true in `app/index.html`, which ships in the same release as the billing Worker it calls: config/app alone can never open a checkout or a billing portal, and `set` refuses both until then. After that: https on little-cubby.com, workers.dev or lemonsqueezy.com, or `""`. Selling never shows inside the iPhone or Android app (Apple 3.1.1): once it is on, the apps' Pro sheet says "Cubby Pro is here. It isn't sold inside the app yet, and everything you use today stays free.", with no button and no link. Those words are fixed in code, not a layout slot, so config can never point the app to an outside checkout |
| `pro.taste.<treat>` | free tastes for styles, enhance, cutout, thennow, pdf, voice | whole number 0 to 20 |
| `rollout.<key>` | `native`, `all` or `off` for a feature gated in ROLLOUT | |
| `rollout.onboardingStory` | the full-screen first open | `off` hands a new parent's first open back to the sheets, the safety valve if a step misbehaves. Settings > See the welcome again goes with it |
| `rollout.homeAnswer` | Today and its bar (Today, Moments, Health), on in the code | `off` draws the Home and the bar from before (Home, Log, Album, Health, the gear), the way back if the new one is worse. A phone that is open changes at once; one that is offline or signed out keeps what it last read |
| `home.hide` | home widgets to leave out | a locked widget (doses, fever, illness, vaccines, visits, pregnancy dates, consent) cannot be hidden |
| `home.order.<anchor>` | the order inside `top`, `feed` or `alerts` | ids from HOME_WIDGETS; anything left out keeps its place after. The card always stays after the alerts |

Layer 2 (`layout`, built 16 November 2026). `layout.v` must be `1`. Text here may carry apostrophes,
quotes and `&` (the components escape them), but never `< >`, backticks, backslashes, line breaks or
spaces at either end.

| Field | What it does | Rules |
|---|---|---|
| `layout.proSheet.intro` | the line under the Pro sheet's title | up to 320 characters |
| `layout.proSheet.features` | the whole list of feature rows, replacing today's five | 1 to 6 rows of `{icon, title, sub}`; icon is one of mic, report, frames, palette, sparkle, star, moon, heart; title up to 60, sub up to 200. One bad row and the whole list is today's |
| `layout.proSheet.note` | the line under the rows | up to 160 |
| `layout.proSheet.register` | the Register for Pro button | up to 40 |
| `layout.proSheet.annual`, `.monthly`, `.checkoutNote` | the selling buttons and the line under them | 60, 60, 200 |
| `layout.homeCard` | one card on home, in a slot after the alerts | all fields below must pass, or there is no card |
| `.id` | names the card; "Not now" is remembered per person under it | lowercase words joined by `-`, up to 40. Use a new id to show a new card to people who closed the last one |
| `.icon`, `.tint` | the icon and its colour | icon: moon, star, heart, note, sun, bell, book; tint: star, feed, sleep, pump, note, diaper, preg, med |
| `.title`, `.body`, `.button` | the words | 60, 200, 32 |
| `.action`, `.arg` | what the button does | `pro.open` (no arg), `open.view` with `log`, `album` or `health`, or `open.read` with an article's slug |
| `.stages` | who sees it | optional, `["baby"]`, `["child"]` or both |
| `.from`, `.until` | when | optional dates, `YYYY-MM-DD`, inclusive, on the phone's own calendar |
| `layout.onboarding.steps.<id>` | the words of one step of the full-screen first open (`app/onboard-story.js`) | `title` up to 80, `sub` up to 240, `titleLmp` (the due step's last-period wording) up to 80; `{baby}` becomes the baby's name. Ids: stage, who, feeding, firstlog, you, settingup, invite, install, due, plan, cycle, private. A word over its cap is dropped and the shipped wording stays |
| `layout.onboarding.skip` | steps to leave out | only feeding, settingup, install, plan and private. Leaving any of them out loses nothing: without feeding, the babies are saved on leaving who. A skip of any other step is dropped: who, the first log, you and invite are the five decisions |

The card never shows during loss holding or after a pregnancy loss, and nothing in this document can
put anything above the three answers, the quick log or a due dose.

The iPhone app draws no config home card at all, whatever its action or words (Apple 3.1.1). It shows
no Pro, and a list of words that sell Pro could never be finished, so this is a switch in code, like
`PRO_SELLING`: `IPHONE_CONFIG_CARD` in `app/index.html` is false, and config alone can never put anything
on the iPhone home. Turning it on needs a release and a review. Android and the web draw the card as
written. `node tools/config_app.js check` reads the switch from each build, this checkout and the live
one, and says what the iPhone app does with the card. `set` stops when the live build has the switch on,
when it predates the switch (v409 draws any card that does not open Pro there), or when it cannot be read
and the document has a card. No flag writes past that: `--ahead` only writes ahead of a deploy.

An iPhone that ran an older build keeps it until the app has been launched twice since the deploy, closed
and opened again each time (the first launch still serves the cached build, and coming back to an app left
in the background does not count), however long that takes, and a card you write reaches an open app at
once. So a card that does not open Pro can still reach an iPhone that last ran v409. When to start writing
such cards is the founder's call; until then, write only cards that open Pro, which v409 already keeps off
the iPhone. A fresh install always loads the live build. Before rolling production back past the build
with the switch, take any card that does not open Pro out of config/app: the older build would draw it on
the iPhone, and `set` never runs on a rollback.

## Example: the Pro card for January

Ready, not live. To show it, add the `layout` block to `docs/config-app.json`, run `check`, then `set`.
Until the build that carries layer 2 is deployed, `check` reports the card as dropped by the live build.

```json
{
  "pro": {
    "launch": "January 2027",
    "priceLine": "Cubby Pro · $9/month, or $90/year (save 17%) · 7-day free trial"
  },
  "layout": {
    "v": 1,
    "homeCard": {
      "id": "pro-january",
      "icon": "star",
      "tint": "star",
      "title": "Cubby Pro arrives in January",
      "body": "Voice logging, a doctor visit report and the keepsake studio. Register now for a free trial at launch.",
      "button": "See Pro",
      "action": "pro.open",
      "stages": ["baby", "child"],
      "until": "2027-01-31"
    }
  }
}
```

## Taking it back

Edit the file and `set` again. To return every phone to what the app ships, `set` a file holding `{}`.
Nothing here is cached past the next open that can reach Firestore; offline, a phone keeps the last
good copy it saw and re-validates it on every boot.

Gates: `tools/config_check.js` (layer 1), `tools/sdui_layout_check.js` (layer 2), and
`tools/config_app.js --self-test`, which holds the examples on this page to the app's own validator.
