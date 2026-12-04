# Birth poster: new designs, colours and a corner mark (design)

28 November 2026. Approved from mockups: five designs, five colours with Honey as the default, and
the mark with a QR code on free posters only. Lines marked **(my call)** were not asked for.

## Why
The current birth poster reads like a form: a dotted grid of labelled boxes, a small name, a small
animal and scattered decorations. Two defects would be printed and framed: a full name is drawn over
the short one, and a poster made with only a name and birthday prints three empty boxes. The birth
poster is offered in a baby's first weeks, so that bare case is the common one.

## Goals
- A poster a parent is proud to frame or share, with their baby's photo as the hero.
- It looks complete with any amount of detail.
- A quiet way for someone who sees it to find Cubby.

## Not goals
Other keepsakes (monthly cards, then and now), pregnancy posters, selling prints, new art beyond the
pieces already made. **Anti-goals:** an advert-looking poster; any third-party request while making
one; colour chosen from the baby's sex; removing a design a parent may already use.

## Approaches
1. **Draw in the app's canvas, as today (chosen).** Exact, works offline once art is cached, exports
   at print size, no new library.
2. Screenshot an HTML layout. Needs a library, and is unreliable on iPhones.
3. SVG templates turned into images. Fonts and embedded pictures inside SVG images behave
   differently between browsers.

## What the parent sees
- **Design:** Moonlight, Our family, Adventure, Your photo, First week, Classic.
- **Colour** (every design except Classic): Honey (default), Blush, Sky, Lilac, Sage.
  Chosen by the parent, never from the baby's sex. In Your photo only the lettering changes.
- **Classic** keeps today's seven animal posters and their decoration switches.
- **Your line:** the warm line on the poster is the parent's. A text box, up to 60 characters, starts
  with the design's suggestion: "We love you to the moon and back" (Moonlight, First week), "The day
  our family grew" (Our family), "Our greatest adventure begins" (Adventure). Your photo starts with
  none. They can rewrite it or clear it. An untouched suggestion follows the design they pick; their
  own words stay across designs and are remembered for that baby.
- **Default (my call):** First week when there is no photo and no weight, length or birth time;
  otherwise Moonlight.

## Rules every design follows
- A detail that is missing is not drawn: no label, icon or empty slot, and the row re-centres.
- A birth time is drawn only when it is real, using the app's existing `birthTimeKnown`.
- Long names and long lines shrink to fit. Nothing overlaps anything else.
- A cleared line is not drawn and leaves no gap.
- No fixed phrase assumes two parents: the other words around their names read right for one or two
  (**my call:** "with love from" in place of "with all our love").
- Names in any script render correctly. Letter spacing is applied to Latin text only, so Arabic
  stays joined and right to left.
- Weight and length are free text ("3.4 kg", "7 lb 8 oz", "20 in"). Number and unit sit inside the
  painted object's face. Text that cannot fit there moves to the small line under the poster's facts.
- No photo: the design's painting fills the photo space.
- A design whose art has not loaded is never saved half drawn; the parent is told it needs a
  connection the first time.

## Mark and QR
- Free posters: a QR code with "made with Cubby" and "little-cubby.com" under it, bottom right,
  96 of the poster's 1200 units (about 1.7 cm wide on A4).
- Pro posters: nothing. This matches what the site already says about free and Pro shares.
- The code is one shipped picture, identical on every poster, and holds only
  `https://little-cubby.com/app/?from=poster`. No family detail, no per-person code, no outside
  service.
- The mockup codes were read by macOS's built-in detector at 600 px poster width; the same detector
  found nothing on versions without a code. A real print has not been tried.

## Where the code goes
The address sits under `/app/` on purpose. It needs no new page and it is live today.

| Phone | What a scan does |
|---|---|
| iPhone with the Cubby app | Opens the app. The site's `apple-app-site-association` covers `/app/*` |
| Android with Cubby added to the home screen | Should open the installed web app, whose scope is `/app/`. Not yet tried on a phone |
| iPhone with Cubby added to the home screen | Opens in Safari. iOS does not hand links to home-screen web apps, so they may need to sign in there |
| No Cubby | Opens the web app's front page, with Start free |

`from=poster` is read by nothing today: the app and the iPhone wrapper ignore it, so a scan simply
opens Cubby. It lets us send scans somewhere else later (an App Store prompt, for example) without
anyone reprinting. It must not be `c` or `ref`, which the app already uses.

## Art and fonts
- New paintings (gpt-image-2, anchored to the approved cub): sleeping cub on a moon, bear family in
  a garland, cub in a balloon, four stat objects with blank faces. The stand-in photo is for mockups
  only and never ships.
- **(my call)** Colours are baked ahead of time into separate image files from a committed script,
  rather than recoloured on the phone: what was approved is exactly what ships. Only the files for
  the chosen design and colour are fetched. Each painting gets a hand-checked mask so no honey is
  left in a coloured moon or balloon and the cub is never tinted.
- Names use Dancing Script 700 (SIL Open Font License), served from `app/fonts/` like the other
  faces.

## Print
Posters export at 3360 x 4704, as today. The new paintings will be enlarged about 1.5 times at that
size, and a photo picked from the album may be only 900 to 1200 pixels. **(my call)** The new
designs say "Ready to print" and drop "crisp up to 40×60 cm" until a printed proof passes.

## How it is proved
A browser gate draws every design and colour with: full details; name and birthday only; very long
names; an Arabic name and line; pounds, ounces and inches; no photo; and a long, a cleared and an
emoji line. It fails on overlapping text, a
label with no value, a missing picture, or a mark that is absent on free, present on Pro, covered, or
not the shipped code. It is seen failing on today's poster first. The two existing poster gates
(`poster-beat`, `xss-leaf`) stay green.

## Release
Its own branch and pull request, after the 28 November train. The service worker cache is bumped.
