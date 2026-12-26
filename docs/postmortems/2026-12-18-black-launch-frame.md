# Post-mortem — every cold start of the iOS app began with a black screen

- **Date:** 2026-12-18 (found 2026-12-15 on the 49.1 simulator smoke; cause proven 2026-12-17)
- **Severity:** P1 (proposed: the app opening is Cubby's most exposed moment; nothing crashed, nothing was lost)
- **Duration:** the 2732 px canvas shipped from 21b512c4 (2026-08-02); the black was seen on the newest
  simulator (iOS 27.0), first on 2026-12-15. Whether released builds on phones showed it is **not known**: no
  device has been run.
- **Status:** OPEN until the fix merges and a build on a phone is looked at
- **Author:** native lane

## What happened
Cold-opening the Release build on the iOS 27.0 simulator showed a black screen for about 1.0 to 2.5 s, then the
bear splash, then the welcome screen. The cream the app is painted in was never the first thing seen.

A second thing hid the first: a Release **simulator** build is only linker-signed (`codesign -dv`: "Info.plist=not
bound"), and for such a bundle the system draws its launch frame black WHATEVER the storyboard is. The new bear
build was black as built and cream from the first frame once the whole bundle (widget extension included) was
ad-hoc signed with `codesign -s - --force --deep`, on fresh simulators, with or without the extension, under any
bundle id. So the earlier simulator sheets of the real app (the 49.1 smoke, relB/relD) were partly that artifact.
Signed OLD vs NEW, same way, own bundle ids: OLD black 0.7 to 2.6 s on iPhone and 1.3 to 3.0 s on iPad 13, then the
bear; NEW the bear from the first frame on iPhone, iPad 13 and iPad 11, light and dark, at 0.214 of the long side and
0.460 of the height (iPad 13: 0.215 / 0.459), unchanged through the hand-off to the web splash.

## Impact
Every cold start of the native app on that OS, for as long as the app took to open (longer when slow: the black
lasted exactly as long as the launch). Nothing was lost and nothing crashed. The 49.1 simulator smoke passed:
it asks "did the app stay up", not "what is on screen".

## Root cause (confirmed on the simulator)
`tools/gen_splash.py` wrote the launch art as a 2732 x 2732 canvas (three scale entries, 1.25 MB of Assets.car).
The launch storyboard showed it full-bleed. The system draws its own launch frame from the storyboard before the
app runs, and for a storyboard image over about 2048 px it draws **black**. Same blank app, only the launch screen
changed, 2 s of sleep in `didFinishLaunching` so the frame stays up: empty `UILaunchScreen` white; storyboard with a
plain cream view cream; storyboard with the image missing white; storyboard with the 2732 px image black (both
launches); the same image at 2048, 1536, 1366 and 1024 px the bear; one 3x entry at 2732 px still black; the 2732 px
image named in a `UILaunchScreen` dictionary the bear. The bear that followed the black was the Capacitor
SplashScreen plugin drawing the same storyboard itself, in the app's own process, where the size does not matter.

## 5 Whys
1. **Why was the first screen black?** The system drew the launch frame black.
2. **Why?** The launch storyboard loaded a 2732 px image, over what the system's launch renderer draws.
3. **Why was the image that big?** Capacitor's template ships a 2732 px splash and `gen_splash.py` replaced it
   with a same-size canvas (bear small in the middle of a flat cream square), so the art was right and the size
   was inherited.
4. **Why did nothing catch it?** Every check asked about the app (it runs, it hides the splash, the web splash
   matches the native face), none about what the system is handed. The smoke only waited 12 s and looked for a crash.
5. **Why did we chase the wrong things first?** A slow start looked like a time problem (the 1 to 2.5 s before the
   first scene, `FirebaseApp.configure()`), but the controls (a blank app with a 2 s sleep) showed the launch
   frame stays up for the whole start whatever its length. A launch screen that is not the cream one is a launch
   screen problem. → **Root cause:** a 2732 px launch image, and no gate on launch-screen assets.

## Contributing factors (blameless)
- Nothing sets a background anywhere in native code, so the layer colours (all cream, logged at every lifecycle
  point) pointed away from the cause.
- The first controls used a cream window, which hid the launch frame behind the app's own paint.
- Our own proof was unsigned until 2026-12-18, and the blank controls were signed: the two differed in more than the
  launch screen, and the real build staying black after the fix was what exposed it.
- Screenshot timing on a loaded Mac jittered by about a second; the claim rests on the 2 s sleep controls.

## What fixed it
The launch art is the bear alone (640 px, the same art as the web splash), on the named colour `SplashCream`, in a
storyboard whose constraints give it the web splash's size and place (width 0.22 of the window's longer side,
centre 0.04 of it above the window's centre). `tools/gen_splash.py` writes the asset, the colour set and the
storyboard (`native-ios/LaunchScreen.storyboard`), and removes the old 2732 px files.

## Corrective actions
| # | Action | Type | Status |
|---|--------|------|--------|
| 1 | Bear-alone launch art, 640 px, on SplashCream (cream in dark too) | Fix | DONE |
| 2 | `tools/launch_screen_check.js` (gate `launch-screen`): no launch image over 1024 px, names exist, also in the built Assets.car, cream in dark, bear size and place = web splash; five or six plants that must go red | Prevent | DONE |
| 3 | Any simulator proof of the launch frame signs the bundle (`codesign -s - --force --deep`) first; an unsigned sim build shows black for a reason that is not in the app | Process | DONE: `tools/ios_launch_smoke.sh` signs before install; the `launch-screen` gate fails a smoke that does not (two plants) |
| 4 | Look at a build on a phone (iPhone and iPad) before the next upload | Process | TODO (founder's yes for a device build) |
| 5 | `tools/ios_launch_smoke.sh`: the first frame is saved (`first-frame.png`, 1 s after launch); refusing a black one automatically needs an image reader, so it is read by eye for now | Prevent | PARTIAL: frame saved, not graded |

## Lessons
- A launch screen is drawn by the system, not by the app: nothing the app logs can see it, only a screenshot of it.
- A control that holds the frame still (a sleep) beats a timeline that races it.
- Codified twice: this note and the `launch-screen` gate.
