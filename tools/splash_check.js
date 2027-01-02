/* The one splash, judged frame by frame in a real browser.
 *
 * Opening the app is the most exposed moment Cubby has: TestFlight 2026.46.1 crashed at launch on every
 * iPhone, and the build before this one showed the iOS launch screen for 800 ms, then a blank cream
 * screen for up to 8 s on a cold start, then a separate loader card, then the first screen. This holds
 * the replacement to what it promises:
 *
 *   1  config: capacitor.config.json keeps the iOS launch screen up (launchAutoHide false) and something
 *      always takes it down: the splash hides it once its own face is painted, native-bridge.js has
 *      a safety hide at about 8 s, and because a page that never runs cannot ask, the app itself
 *      (native-ios/App/CubbyLaunch.swift, wired by tools/cap_ios_configure.rb) hides it at about 8 s and
 *      gives touches back, whatever the web does.
 *   2  in a real browser, every animation frame from the first one with a <body>:
 *        - never a visible loader (the old boot card, its spinner, the generic loader overlay)
 *        - never more than one splash, and the splash is shown once
 *        - never a blank frame: the splash or a real screen is always up
 *        - the splash is gone soon after the first real screen is painted
 *        - one quote and its writer are there from the first frame, one for the whole wait, and it does not move
 *          when the strip comes in; the stored ring turns only after that first frame
 *        - the name and the tagline are up from the first frame with the splash in it
 *        - the progress strip comes in after 1.2 s, only ever moves forward, and moves only on a real
 *          step: it never passes step 1 before the first sign-in answer (window.LL.authNull) has come,
 *          and on a slow download its first segment fills part-way as the boot's own files arrive
 *      for a cold signed-out boot on a slow connection, a warm one, and a signed-in boot (?e2e=1).
 *   3  anything put in front of her before the first screen (the invite question, the invite notes, the
 *      access-lost note, a store sheet) is what a tap at its button reaches, within 1.5 s: the splash
 *      never covers it. Seen red on 91eda505: the tap landed on the splash and it never left.
 *   5  every quote in app/quotes.js, on nine screens: nothing cut off (a phone held sideways shows only the short
 *      ones), light and night, and the face stays where the launch screen has it.
 *   6  larger system text on two small phones: the longest quote never runs off the bottom. It says which step it
 *      took (nothing, tagline away, a short one, none) and what the measuring cost before the first paint.
 *
 *   node tools/splash_check.js <url> --config   only section 1 (no browser)
 *   node tools/serve.js & node tools/splash_check.js http://localhost:8080
 */
/* WHY THE SPLASH IS BUILT AS IT IS. The long comments that stood in app/index.html until the inline part had to
 * shrink (every byte there is parsed before the first paint). Old wording, kept so nobody has to learn these again.
 * Where they speak of turning lines, it is one quote for the whole wait now. */

// == The launch screen and the hand-over
//    The one splash (#cubbySplash, controller at the top of <body>) ----
//    The iOS launch screen cannot move, so it only stays up until this page has painted the SAME picture:
//    the painted face on Cubby cream, long side 22% of the longer screen side, centred 46% of the way down
//    that side's square (tools/gen_splash.py FACE_FRAC and CENTRE_Y, which also build the native splash).
//    Then the native one is hidden over this one, which cannot be seen, and this one carries the waiting:
//    a slow breath on the face, and after 1.2 s the gentle lines, one at a time. It leaves with one fade
//    into the first real screen. On the web there is no native splash, so it follows the night theme and
//    its size is capped on a wide screen.
//    Under the face: the name and the tagline from the first frame (on iOS the launch screen's own 200 ms fade
//    brings them in), then, with the lines, a three-step strip that moves only on a real step (step(): the app's
//    code is running, the first sign-in answer, the first screen). Never on a timer, so it never sits at 90%.

// == The tagline's and writer's font
//    The tagline's 600 weight from the file <head> already preloads: Nunito Sans is one variable font saved
//    under every weight's name, so the 600 name would be a second download of the same bytes, arriving late
//    and reflowing the line on a cold open. Same URL, same request; the variable axis draws the 600.

// == The broken-boot card
//    A broken boot: the card's own title says who it is, so the name and tagline step aside, and on a screen too short
//    for it the card moves up (and the face goes) so "Try again" is always on screen: the splash cannot scroll.

// == Native: hiding the iOS launch screen
//    The one splash: the only thing on screen from the first frame until the first real screen (the
//    sign-in door, a card that explains itself, or her Cubby). store-firebase.js drives it through
//    window.cubbyBootSplash (show, from showStatus; not window.cubbySplash, which is the element itself by id; it leaves on its own once a real screen is painted).
//    There is no other loader at boot. tools/splash_check.js watches it frame by frame in a real browser.
//    
//    NATIVE: capacitor.config.json has launchAutoHide false, so the iOS launch screen stays until this
//    says so, and this says so once the face has decoded and two frames have painted it: the two
//    pictures are identical, so the hand-over cannot be seen. hide() is a no-op once hidden, so it is also
//    asked again a little later (the plugin ignores a hide that lands before its own fade-in finished),
//    and native-bridge.js asks at 8 s whatever happens here. A page that never runs at all (offline first
//    launch, a captive portal) is covered natively: native-ios/App/CubbyLaunch.swift hides the launch
//    screen at 8 s and gives touches back, whatever the web does.

// == Native geometry
//    NATIVE geometry. The web view sits inside the safe areas (ios.contentInset "always") while the launch
//    screen fills the whole window, so the face is placed in WINDOW points less the web view's top and
//    left insets. Those come from the app itself: native-ios/App/CubbyLaunch.swift hands over the window's
//    size and real safeAreaInsets as window.__cubbySafeArea (and again through cubbyBootSplash.inset, for
//    a page that was already parsing). Only without them is the split guessed from the screen: a
//    home-indicator phone loses 34 pt at the bottom, a Face ID iPad 20, a landscape phone all of it.

// == The strip
//    The strip: a segment fills only when its step has really happened, and never goes back. Before step 1
//    the first segment fills part-way, never past 90%, as the boot's own scripts (every one preloaded right
//    after the splash, so known before this runs) finish downloading: on a slow cold open that is most of the wait.

// == The hand-over wait
//    The hand-over waits for the real geometry, briefly: a face placed on a guess and then moved would be
//    the one jump this is here to hide. 600 ms at most, then the guess it is.

// == What a real screen is
//    A real screen is up: the door or a card in #llAuthOv, or the app itself with no overlay. Boot's own
//    cover (#llAuthOv.ll-booting, kept so everything that asks "is the overlay still up?" still can)
//    is not a screen. Watching for it, rather than trusting every path to call us, is what makes a
//    forgotten path a slower fade instead of a splash that never leaves.

// == Things put in front of her
//    Anything that asks her something or tells her something before the first screen is a screen too,
//    even with the boot cover gone and #app still the static page under it: the invite question (#sheet,
//    outside #app), the invite notes, the access-lost note, a store sheet, the goodbye. Each used to sit
//    under the splash, which then never left (store-firebase.js hideOverlay() also calls done()).

// == The half-parsed page
//    #app's static markup starts with the seo-fallback's style and noscript tags, about 1.7 KB before
//    its main element: a slow download can stop the parser between them, and that half page is not a
//    screen (it once sent the splash away at 2 s on a slow cold boot; tools/splash_check.js).

// == The settle time
//    One fade, after the first screen has settled: its first renders come in a burst (four or five in
//    300 ms after a signed-in boot), so wait for 150 ms without a change, never more than 800 ms.

// == Boot broke
//    The boot itself broke: a script never arrived, or never ran. Say so where she is already looking,
//    in the connectivity card's own words (app/firebase-init.js), and give her the one thing that helps.

// == Keeping the card on screen
//    The card must stay on screen: lift the words above the bottom edge, and hide the face if it would sit
//    under them. Measured from scratch each time, so turning the phone after the card is up refits it.

// == When the card shows
//    Every boot script has run by DOMContentLoaded. If by then nothing has taken the screen, not even the
//    boot's own cover, store-firebase.js never got going (lost, or it threw), and nothing else would ever
//    say so. Any boot that has not put a screen up by 30 s gets the same card, including one stalled under
//    its own cover (#llAuthOv.ll-booting: signed in, then the household never answered), which used to be
//    exempt and turned the lines for good. If the page finishes after all, the first screen or showStatus()
//    takes the card down again.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const puppeteer = require('puppeteer-core');
const dl = require('./gate_downloads.js');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = (process.argv[2] || 'http://localhost:8080').replace(/\/$/, '');
const ROOT = path.join(__dirname, '..');
const DAY = 86400000;
let pass = 0, fail = 0;
const ok = (c, what, got) => { if (c) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + (got !== undefined ? '\n         got: ' + JSON.stringify(got) : '')); } };

/* ---- 1. config ---- */
console.log('1. the launch screen waits for the page, and something always takes it down');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));
const ss = (cfg.plugins || {}).SplashScreen || {};
ok(ss.launchAutoHide === false, 'capacitor.config.json SplashScreen.launchAutoHide is false', ss.launchAutoHide);
const bridge = fs.readFileSync(path.join(ROOT, 'app', 'native-bridge.js'), 'utf8');
const safety = /setTimeout\(function \(\) \{\s*try \{ P\.SplashScreen && P\.SplashScreen\.hide && P\.SplashScreen\.hide\([^)]*\); \} catch \(e\) \{\}\s*\}, Math\.max\(0, (\d+) - /.exec(bridge);
ok(!!safety && +safety[1] >= 6000 && +safety[1] <= 10000, 'native-bridge.js hides it on a timer of about 8 s', safety && safety[1]);
ok(!/^\s*try \{ P\.SplashScreen && P\.SplashScreen\.hide && P\.SplashScreen\.hide\(\); \} catch/m.test(bridge), 'and no longer hides it the moment it runs, painted or not');
const html = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
const bodyAt = html.indexOf('\n<body>\n') + 1, splashAt = html.indexOf('<div id="cubbySplash"');
ok(splashAt > bodyAt && splashAt - bodyAt < 40, 'the splash is the first thing in <body>, so it paints from the first bytes', splashAt - bodyAt);
/* First in <body> is not enough: the parser can pause between <body> and the splash and paint an empty
   frame (5 in 36 throttled cold boots, and once in CI on 12 Dec 2026). rel=expect holds the first paint
   until the splash is parsed. It must sit in <head>, before any <style>, to count. */
const expectAt = html.search(/<link rel="expect" href="#[\w-]+" blocking="render"\s*\/?>/);
ok(expectAt > 0 && expectAt < html.indexOf('<style') && expectAt < bodyAt, 'no first paint until the splash is parsed (rel=expect, early in <head>)', expectAt);
/* Chrome 152 lets go as soon as it reaches the OPENING tag of what it waits for (160 waits for the end). Waiting
   for #cubbySplash itself therefore painted the name and tagline with no quote on a slow link, and once neither
   (CI, 24 and 26 Dec 2026). So it waits for an empty marker that begins only after the whole splash. */
ok(/<link rel="expect" href="#sp-end" blocking="render"\s*\/?>/.test(html) && /<\/script><\/div><\/div>\n<i id="sp-end" hidden><\/i>/.test(html),
  'and what it waits for starts only after the whole splash, quote script and all (#sp-end)');
/* A page that stops inside the splash and never goes on would otherwise stay blank for as long as it hangs.
   So the hold has a limit, counted from the end of <head>, which is when the splash starts to arrive. */
ok(/<script>setTimeout\(function\(\)\{var h=document\.querySelector\('link\[rel=expect\]'\);if\(h\)h\.remove\(\);?\},1000\)<\/script>\n<\/head>\n<body>/.test(html),
  'and the hold lets go 1 s after the head at the latest, so a page that hangs is not blank for good');
/* screenUp() is "#app has an element child and #seo-fallback does not exist yet". While the HTML streams in,
   any element in #app before #seo-fallback is a window where a half-parsed page reads as a real screen: the
   splash fades and the page goes blank. The hide rule sat there until 6 Dec 2026, and 6 KB added to <head>
   (PR #39) moved a parse pause into that gap. So #app's first element must be #seo-fallback itself. */
const appInner = html.slice(html.indexOf('<div id="app">') + '<div id="app">'.length).replace(/^(\s|<!--[^]*?-->)*/, '');
ok(/^<main id="seo-fallback"/.test(appInner), '#app\'s first element is #seo-fallback, so a half-streamed page never reads as a screen', appInner.slice(0, 60));
ok(/P\.hide\(\{fadeOutDuration:200\}\)/.test(html) && /function live\(\)\{[^]*hideNative\(\)/.test(html), 'the splash hides the launch screen once its face is painted');
// The web face must sit where the native one does, or the hand-over jumps. Both come from these numbers.
const gen = fs.readFileSync(path.join(ROOT, 'tools', 'gen_splash.py'), 'utf8');
const FRAC = +(/^FACE_FRAC = ([\d.]+)/m.exec(gen) || [])[1], CY = +(/^CENTRE_Y = ([\d.]+)/m.exec(gen) || [])[1];
const cssW = +(/#cubbySplash \.sp-face\{[^}]*width:calc\(([\d.]+) \* var\(--sp-s\)\)/.exec(html) || [])[1];
const cssY = +(/--sp-cy:calc\(50vh - ([\d.]+) \* var\(--sp-s\)\)/.exec(html) || [])[1];
const jsY = +(/\(h\/2 - ([\d.]+)\*S - top\)/.exec(html) || [])[1];
ok(FRAC === cssW && Math.abs((0.5 - CY) - cssY) < 1e-9 && cssY === jsY, 'the web face has the native face\'s size and centre (gen_splash.py FACE_FRAC, CENTRE_Y)', { FRAC, CY, cssW, cssY, jsY });
// A page that never runs JS cannot hide anything: the app hides its own launch screen and gives touches back.
const swiftPath = path.join(ROOT, 'native-ios', 'App', 'CubbyLaunch.swift');
// Code only: its comments say what the plugin does wrong, in the plugin's own words.
const swift = (fs.existsSync(swiftPath) ? fs.readFileSync(swiftPath, 'utf8') : '').replace(/^\s*\/\/.*$/gm, '');
const wd = +(/static let watchdogSeconds: Double = ([\d.]+)/.exec(swift) || [])[1];
ok(wd >= 6 && wd <= 10, 'native-ios/App/CubbyLaunch.swift hides the launch screen natively at about 8 s', wd || 'no CubbyLaunch.swift');
ok(/after\(watchdogSeconds\) \{[^}]*hideLaunchScreen/.test(swift) && /plugin\(withName: "SplashScreen"\)/.test(swift) && /NSSelectorFromString\("hide:"\)/.test(swift),
  'through the plugin\'s own hide, on a timer armed natively');
ok(/after\(watchdogSeconds \+ 1\) \{[^}]*giveTouchesBack/.test(swift) && /isUserInteractionEnabled = true/.test(swift) && !/isUserInteractionEnabled = false/.test(swift),
  'and a second later touches are given back, never taken');
ok(/window\.__cubbySafeArea=/.test(swift) && /safeAreaInsets/.test(swift) && /cubbyBootSplash\.inset/.test(swift) && /function inset\(g\)/.test(html) && /window\.__cubbySafeArea/.test(html),
  'the page\'s face is placed from the window\'s real safe areas, handed over by the app');
const rb = fs.readFileSync(path.join(ROOT, 'tools', 'cap_ios_configure.rb'), 'utf8');
ok(/LAUNCH_SRC = File\.join\(ROOT, 'native-ios', 'App', 'CubbyLaunch\.swift'\)/.test(rb) && /FileUtils\.cp\(LAUNCH_SRC, LAUNCH_DST\)/.test(rb)
  && /add_file_reference\(launch_ref\)/.test(rb) && /^\s*CubbyLaunch\.arm\(windowScene\)$/m.test(rb),
  'tools/cap_ios_configure.rb copies it, compiles it into the App target, and the scene delegate arms it');
const sw = fs.readFileSync(path.join(ROOT, 'app', 'sw.js'), 'utf8');
ok(/'\/app\/splash-face\.webp'/.test(sw), 'the face is in the service worker precache, so an offline launch has it');
ok(/'\/app\/quotes\.js'/.test(sw), 'and so is the quote list');

/* The splash says who it is and that it is working (founder, 7 Dec 2026: "no loading progress or any engaging
   element"). Its tagline is loss-safe like the lines: no baby, since a parent who is trying, or who has lost a
   baby, sees it too. No gentle line repeats the tagline's "private" right under it. */
const TAGLINE = 'The calm, private place for your family.';
const spMarkup = (/<div id="cubbySplash"[^]*?<\/div><\/div>/.exec(html) || [''])[0];
ok(/<p class="sp-name"[^>]*>Cubby<\/p>/.test(spMarkup) && spMarkup.includes('<p class="sp-tag">' + TAGLINE + '</p>'), 'the splash carries the name and the tagline in its own markup', spMarkup.slice(0, 400));
ok(!/baby/i.test(TAGLINE), 'the tagline is loss-safe: no baby in it');
const qsrc = fs.existsSync(path.join(ROOT, 'app', 'quotes.js')) ? fs.readFileSync(path.join(ROOT, 'app', 'quotes.js'), 'utf8') : '';
const QUOTES = (() => { try { const w = { localStorage: { getItem: () => null, setItem() {} }, Math, JSON }; w.window = w; vm.createContext(w); vm.runInContext(qsrc, w); return w.cubbyQuotes || []; } catch (e) { return []; } })();
ok(QUOTES.length > 0 && !QUOTES.some((p) => /private/i.test(p[0])), 'the quote list is there, and no quote repeats "private" under the tagline', QUOTES.length);
ok(QUOTES.every((p) => p[0].length < 160 && p[1].length < 160), 'every line is short enough for the splash to take it from the ring', QUOTES.filter((p) => p[0].length >= 160).slice(0, 2));
ok(!/<script[^>]*src="quotes\.js"/.test(html), 'the list is not a script tag in the page: only the splash asks for it, after the first screen');
ok(/<div class="sp-prog" role="progressbar" aria-label="Progress" aria-hidden="true" aria-valuemin="0" aria-valuemax="3" aria-valuenow="0" aria-valuetext="Starting"><i><\/i><i><\/i><i><\/i><\/div>/.test(spMarkup), 'a three-step progress strip, announced as a progress bar, out of the tree until it shows', spMarkup.slice(0, 600));
/* On a slow first visit every download named before the splash takes the line from it: 4.2 s to the first picture
   at 50 KB/s, 2.5 s with the script and font preloads after the splash (27 Dec 2026). They stay before the
   splash's own script, which counts the scripts for its strip. */
{
  const head = html.slice(0, html.indexOf('\n</head>\n<body>')), a = html.indexOf('<i id="sp-end"'), after = html.slice(a, html.indexOf('<script>', a));
  const kinds = (t) => [...t.matchAll(/<link rel="preload" as="(script|font)"/g)].map((m) => m[1]);
  ok(head.length > 1000 && kinds(head).length === 0, 'no script or font preload before the splash: the splash gets the line first', kinds(head).length);
  ok(kinds(after).filter((k) => k === 'script').length >= 16 && kinds(after).filter((k) => k === 'font').length === 2,
    'they are asked for right after the splash, before its script counts them', kinds(after));
}
/* The tagline must draw from a font file the page preloads, or it reflows when a late font arrives on a cold open
   (review, 13 Dec 2026: its 600 weight was a second, unpreloaded download of the same variable font). */
{
  const fam = ((/#cubbySplash \.sp-tag\{[^}]*font:\s*\d+\s+[\d.]+px\/[\d.]+\s+["']([^"']+)["']/.exec(html)) || [])[1];
  const face = fam && new RegExp("@font-face\\{font-family:'" + fam + "';[^}]*src:url\\(([^)]+)\\)").exec(html);
  const pre = [...html.matchAll(/<link rel="preload" as="font"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  ok(!!face && pre.includes(face[1]), 'the tagline\'s font is one the page preloads', { fam, src: face && face[1], pre });
}
/* The words a screen reader hears per step. Step 2 rarely lasts a frame in a browser run, so its word is held here. */
ok(/var STEPS=\['Starting','Loading','Almost ready','Ready'\];/.test(html) && /prog\.setAttribute\('aria-valuetext', STEPS\[stepN\]\)/.test(html), 'every step has its words for a screen reader (aria-valuetext)');
const store = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
ok(/showStatus\('Loading…'\);[^\n]*\n\s*bootStep\(1\);/.test(store), 'step 1 is the app\'s own code running (store-firebase.js, right after its first showStatus)');
ok(/window\.LL\.authNull = !user;\s*\n\s*bootStep\(2\);/.test(store) && /showStatus\('Setting things up…'\);\s*\n\s*bootStep\(2\);/.test(store), 'step 2 is the first sign-in answer, signed out or in, and again after the splash comes back for "Setting things up…"');
// Scoped to done()'s own body (lift(), as test/splash-unit.test.js does it): a lazy match from "function done(){"
// could run on into later functions and find a step(3) that done() never calls (review, 13 Dec 2026).
function lift(src, name) {
  const m = new RegExp('\\n\\s*function ' + name + '\\s*\\(').exec(src);
  if (!m) return null;
  let i = src.indexOf('{', m.index), depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(m.index, j + 1);
  }
  return null;
}
const doneBody = lift(html, 'done') || '';
ok(/\bstep\(3\)/.test(doneBody), 'step 3 is the first real screen, as the splash leaves (done() itself calls step(3))', doneBody.slice(0, 160));

/* A slow download stops the parser anywhere. #app's static markup starts with the seo-fallback's <style> (and its
   <noscript>), about 1.7 KB before <main id="seo-fallback">, so a page cut between them has #app with a first child
   and no #seo-fallback yet. painted() must not call that a screen: it once did, the splash left at about 2 s on a
   slow cold boot, the parent saw a blank page until the real first screen near 9 s, and a show() brought the
   splash back (CI shard 5 on PR 29, 6 Dec 2026, red at 6e9a962f: shows 2, a blank frame at 1980 ms). Judged on the
   real painted() lifted from the page, against that half-parsed document and the finished states around it. */
const paintedSrc = (() => { const i = html.indexOf('function painted(){'); if (i < 0) return null; let d = 0; for (let j = html.indexOf('{', i); j < html.length; j++) { if (html[j] === '{') d++; else if (html[j] === '}' && --d === 0) return html.slice(i, j + 1); } return null; })();
const fakeDoc = (appFirst, seo) => ({ querySelector: () => null, getElementById: (id) => (id === 'app' ? { firstElementChild: appFirst } : id === 'seo-fallback' ? seo : null) });
const FRONT_SEL = (/var FRONT='([^']*)'/.exec(html) || [])[1] || '';
const judgePainted = (src, doc) => { try { return new Function('d', 'FRONT', src + '\nreturn painted();')(doc, FRONT_SEL); } catch (e) { return 'error: ' + e.message; } };
const halfStates = (src) => [judgePainted(src, fakeDoc({ tagName: 'STYLE' }, null)), judgePainted(src, fakeDoc({ tagName: 'NOSCRIPT' }, null))];
ok(!!paintedSrc && halfStates(paintedSrc).every((v) => v === false), 'a page cut mid-download (#app holds only the static <style> or <noscript>) is not a screen', paintedSrc ? halfStates(paintedSrc) : 'no painted()');
ok(!!paintedSrc && judgePainted(paintedSrc, fakeDoc({ tagName: 'STYLE' }, {})) === false && judgePainted(paintedSrc, fakeDoc({ tagName: 'DIV' }, null)) === true,
  'the whole static page is not a screen, and the app\'s own first render is');
const oldPainted = paintedSrc && paintedSrc.replace(/var first=app&&app\.firstElementChild;[\s\S]*?return [^;]*;/, "return !!(app && app.firstElementChild && !d.getElementById('seo-fallback'));");
ok(!!oldPainted && oldPainted !== paintedSrc && halfStates(oldPainted).some((v) => v === true), 'plant caught: the old painted() calls the half-parsed page a screen', oldPainted ? halfStates(oldPainted) : 'no plant');

/* ---- 2. frames ---- */
// Installed before the page's own scripts. One row per change of what is on screen, with the time.
const WATCH = () => {
  const LOADER = '.loader-ov,#loaderOv,.ll-boot,.ll-spin,#llAuthMsg,.loader-spin';
  const F = window.__F = { rows: [], lines: [], maxSplash: 0, firstBody: null, words: null, steps: [], quotes: [], qtop: [], frames: 0, splashAt: null, turn: null };
  // The files the strip waits on, as the page itself collects them.
  const qsa = document.querySelectorAll;
  document.querySelectorAll = function (s) { const r = qsa.call(this, s); if (/as="script"/.test(s)) F.counted = [...r].map((e) => e.getAttribute('href') || e.getAttribute('src')); return r; };
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) { if (k === 'cubby-quotes' && !F.turn) F.turn = { at: Math.round(performance.now()), frames: F.frames }; return set.call(this, k, v); };
  const opacity = (el) => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity); return o; };
  const vis = (el) => {
    if (!el || !el.isConnected) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || opacity(el) < 0.02) return false;
    const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0;
  };
  const screenUp = () => {
    const ov = document.getElementById('llAuthOv');
    if (ov) return !ov.classList.contains('ll-booting') && !!ov.firstElementChild && vis(ov);
    const app = document.getElementById('app');
    return !!(app && app.firstElementChild && !document.getElementById('seo-fallback'));
  };
  let last = '';
  const tick = () => {
    if (document.body) {
      if (F.firstBody === null) F.firstBody = Math.round(performance.now());
      const sps = document.querySelectorAll('#cubbySplash');
      F.maxSplash = Math.max(F.maxSplash, sps.length);
      const spVis = [...sps].filter(vis).length;
      const loaders = [...document.querySelectorAll(LOADER)].filter(vis).map((e) => e.id || e.className);
      const on = [...document.querySelectorAll('#cubbySplash .sp-line.on')].filter(vis);
      const txt = on.map((e) => e.textContent).join(' | ');
      if (txt && F.lines[F.lines.length - 1] !== txt) F.lines.push(txt);
      const quote = on.find((e) => e.classList.contains('q'));
      if (spVis) { F.frames++; if (F.splashAt === null) F.splashAt = Math.round(performance.now()); }
      if (quote) {
        if (F.quotes[F.quotes.length - 1] !== quote.textContent) F.quotes.push(quote.textContent);
        const top = Math.round(quote.getBoundingClientRect().top); if (!F.qtop.includes(top)) F.qtop.push(top);
      }
      // The first frame with the splash visible: are the name and the tagline on it?
      if (F.words === null && spVis) {
        const nm = document.querySelector('#cubbySplash .sp-name'), tg = document.querySelector('#cubbySplash .sp-tag');
        F.words = { name: vis(nm) ? nm.textContent : null, tag: vis(tg) ? tg.textContent : null, t: Math.round(performance.now()) };
        F.words.tagH = tg ? tg.offsetHeight : 0;
        const by = quote && quote.querySelector('cite');
        F.words.quote = quote ? { text: quote.firstChild.textContent, by: by ? by.textContent : '', opacity: opacity(quote), byFont: by ? getComputedStyle(by).fontFamily : '', byWeight: by ? getComputedStyle(by).fontWeight : '' } : null;
        /* SEEN ONCE, NOT EXPLAINED: red in CI on 24 Dec 2026 (#112, Chrome 159), and in none of 149 opens on a Mac
           (160), slowed or busy. A red now says what was in the splash. If it comes back, read that; do not just rerun. */
        if (!F.words.name || !F.words.tag) {
          const sp = document.getElementById('cubbySplash'), css = (e) => { if (!e) return 'not in the page'; const c = getComputedStyle(e), r = e.getBoundingClientRect(); return [c.display, c.visibility, 'opacity ' + opacity(e), Math.round(r.width) + 'x' + Math.round(r.height)].join(' '); };
          F.words.why = { name: css(nm), tag: css(tg), splash: css(sp), cls: sp.className, inside: sp.querySelectorAll('*').length, whole: !!sp.nextSibling, page: document.readyState, chrome: (/Chrome\/([\d.]+)/.exec(navigator.userAgent) || [])[1] };
        }
      }
      const pg = document.querySelector('#cubbySplash .sp-prog');
      if (pg && spVis) {
        const f0 = pg.children[0] ? +(pg.children[0].style.getPropertyValue('--f') || 0) : 0;
        const st = [+pg.getAttribute('aria-valuenow') || 0, vis(pg) ? 1 : 0, (window.LL && window.LL.authNull !== undefined) ? 1 : 0, pg.querySelectorAll('i.done').length, Math.round(f0 * 100) / 100, (pg.classList.contains('show') ? 1 : 0) === (pg.getAttribute('aria-hidden') === 'true' ? 0 : 1) ? 1 : 0, pg.getAttribute('aria-valuetext') || ''];
        const p0 = F.steps[F.steps.length - 1];
        if (!p0 || p0.slice(1).join() !== st.join()) F.steps.push([Math.round(performance.now())].concat(st));
      }
      const row = [spVis, loaders.join(','), screenUp() ? 1 : 0, on.length];
      const sig = JSON.stringify(row);
      if (sig !== last) { last = sig; F.rows.push([Math.round(performance.now())].concat(row)); }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

const SEED = {
  babies: [{ id: 'b1', name: 'Aria', birth: Date.now() - 40 * DAY, sex: 'F', country: 'uk', routines: [] }],
  activeBabyId: 'b1', events: [{ id: 'e1', type: 'feed', time: Date.now() - 3600000, babyId: 'b1', side: 'L', dur: 12 }],
  settings: { unit: 'ml', wUnit: 'kg', hUnit: 'cm', tempUnit: 'C', theme: 'light', seen: { install: 1, home: 1 } },
  timers: {}, milestones: [], meds: [], photos: [], vaccines: {}, illnesses: [], pregnancy: null, notes: []
};

function judge(name, F, S, opts) {
  const rows = F.rows;
  ok(rows.length > 0 && rows[0][1] === 1, name + ': the first frame with a page in it shows the splash', rows.slice(0, 3));
  const loaders = rows.filter((r) => r[2]);
  ok(!loaders.length, name + ': never a visible loader', loaders.slice(0, 3));
  ok(F.maxSplash <= 1 && S && S.shows === 1, name + ': one splash, shown once', { max: F.maxSplash, shows: S && S.shows });
  const blank = rows.filter((r) => !r[1] && !r[3]);
  ok(!blank.length, name + ': never a blank frame (always the splash or a real screen)', blank.slice(0, 3));
  const up = rows.find((r) => r[3]);
  ok(!!up, name + ': a real screen came up', rows.slice(-4));
  const gone = rows.find((r) => up && r[0] >= up[0] && !r[1]);
  ok(!!gone && S && S.goneAt > 0 && gone[0] - up[0] <= 1500, name + ': the splash is gone within 1.5 s of the first screen', { up: up && up[0], gone: gone && gone[0], S });
  ok(!rows.some((r) => r[4] > 1), name + ': at most one line at a time');
  const q = F.words && F.words.quote;
  if (q) ok(/^"?Cubby Boot Sans/.test(q.byFont) && q.byWeight === '600', name + ': the writer\'s name is in the boot\'s own font file from the first frame, so no late reflow', [q.byFont, q.byWeight]);
  ok(!!q && !!q.text && !!q.by && q.opacity > 0.99, name + ': a quote and its writer are on the first frame with the splash', F.words);
  if (opts.first) ok(!!q && q.text === 'Begin at the beginning.' && q.by === 'Lewis Carroll', name + ': the very first open says "Begin at the beginning."', q);
  ok(F.quotes.length === 1, name + ': one quote for the whole wait', F.quotes);
  ok(F.qtop.length === 1, name + ': the quote does not move when the strip comes in', F.qtop);
  if (opts.ring) {
    ok(!!q && q.text === opts.ring[0][0] && q.by === opts.ring[0][1], name + ': it is the front of the stored ring', q);
    ok(!!F.turn && F.turn.frames >= 1, name + ': the ring turns only after the first frame with the splash', F.turn);
    if (F.turn) console.log('       the ring turned ' + (F.turn.at - F.splashAt) + ' ms after the first frame with the splash: leave sooner than that and the same quote shows again');
  }
  ok(!!F.words && F.words.name === 'Cubby' && F.words.tag === TAGLINE, name + ': the name and the tagline are on the first frame with the splash', F.words);
  const st = F.steps;
  ok(st.every((r, i) => !i || r[1] >= st[i - 1][1]), name + ': the strip only ever moves forward', st);
  ok(st.every((r) => r[4] === r[1]), name + ': its filled segments are its announced step', st);
  /* A screen reader hears the strip only while it is shown, and hears words, not a bare number (review, 13 Dec 2026). */
  ok(st.length > 0 && st.every((r) => r[6] === 1), name + ': the strip is in the accessibility tree exactly while it shows', st.filter((r) => r[6] !== 1).slice(0, 3));
  ok(st.every((r) => r[7] === ['Starting', 'Loading', 'Almost ready', 'Ready'][r[1]]), name + ': each step is announced in words', st.map((r) => r[1] + ':' + r[7]).slice(0, 6));
  ok(st.every((r, i) => !i || r[1] > 0 || r[5] >= st[i - 1][5]) && st.every((r) => r[5] <= 0.9), name + ': the part-filled first segment only grows, and never looks complete before step 1', st);
  ok(!st.some((r) => r[1] >= 2 && !r[3]) || opts.noAuth, name + ': it never passes step 1 before the first sign-in answer', st.filter((r) => r[1] >= 2 && !r[3]).slice(0, 3));
  if (opts.fast) ok(up && up[0] < 1100 ? !st.some((r) => r[2]) : true, name + ': a boot over before 1.2 s shows no strip either', { up: up && up[0], st });
  if (opts.slow) ok(st.some((r) => r[2]) && st.some((r) => r[1] >= 2 && r[2]), name + ': a slow boot shows the strip, and it moves with the boot', st);
  if (opts.slow) ok(new Set(st.filter((r) => r[1] === 0 && r[2] && r[5] > 0 && r[5] < 0.9).map((r) => r[5])).size >= 2, name + ': while the app\'s files download, the shown strip fills part-way, in more than one move', st);
  if (opts.slow) {
    const asked = [...html.matchAll(/<link rel="preload" as="script" href="([^"]+)"/g)].map((m) => m[1]);
    const missed = asked.filter((f) => !(F.counted || []).includes(f));
    ok(asked.length >= 16 && missed.length === 0, name + ': the strip waits on every script the page preloads', { preloaded: asked.length, counted: (F.counted || []).length, missed });
  }
  if (opts.phoneFont) ok(!!F.words && F.words.tagH > 0 && F.words.tagH < 30, name + ': (staged) on the first frame the tagline is one line, as in a phone\'s own font', F.words && F.words.tagH);
  if (opts.slow) ok(!!up && up[0] > 1500, name + ': (staged) the slow boot was slow', up && up[0]);
}

/* ---- 3. nothing before the first screen is ever under the splash ---- */
// Each is put up the way the boot puts it up: boot's cover goes (hideOverlay), and the thing goes in front.
const FRONTS = [
  ['the invite question', () => {
    window.confirmSheet({ title: 'You’ve been invited', lead: 'x', mustAnswer: true, body: 'y', confirmLabel: 'Join the family', cancelLabel: 'Start my own Cubby', onConfirm() {}, onCancel() {} });
    return [...document.querySelectorAll('#sheet button')].find((b) => /Join the family/.test(b.textContent));
  }],
  ['the invite-link note', () => {
    const o = document.createElement('div'); o.id = 'll-invite-mismatch';
    o.setAttribute('style', 'position:fixed;inset:0;z-index:3000;background:#F7F2E8;display:flex;align-items:center;justify-content:center');
    o.innerHTML = '<a href="#" id="ll-im-own" style="display:inline-flex;min-height:44px;padding:0 14px">Start my own Cubby instead</a>';
    document.body.appendChild(o); return o.querySelector('a');
  }],
  ['the access-lost note', () => {
    const o = document.createElement('div'); o.id = 'll-access-lost';
    o.setAttribute('style', 'position:fixed;inset:0;z-index:3000;background:#F7F2E8;display:flex;align-items:center;justify-content:center');
    o.innerHTML = '<button id="ll-al-btn" style="padding:15px 24px">Back to sign in</button>';
    document.body.appendChild(o); return o.querySelector('button');
  }],
  ['a store sheet', () => {
    const o = document.createElement('div'); o.id = 'llModalOv';
    o.setAttribute('style', 'position:fixed;inset:0;z-index:99998;background:rgba(0,0,0,.3);display:flex;align-items:center;justify-content:center');
    o.innerHTML = '<div class="ll-modal"><button id="llModalX" style="padding:12px">×</button></div>';
    document.body.appendChild(o); return o.querySelector('button');
  }],
];

const CONFIG_ONLY = process.argv.includes('--config');
(async () => {
  if (CONFIG_ONLY) { console.log('\n' + pass + ' passed, ' + fail + ' failed\nSPLASH (config): ' + (fail ? 'FAIL' : 'PASS')); process.exit(fail ? 1 : 0); }
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const run = async (name, url, o) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    // Google's sign-in helper is not part of what is judged here, and the gate must not depend on it.
    await page.setRequestInterception(true);
    page.on('request', (r) => { const h = new URL(r.url()).hostname; if (/apis\.google\.com|gstatic|googleapis/.test(h)) r.abort(); else r.continue(); });
    if (o.ring) await page.evaluateOnNewDocument((r) => { if (!localStorage.getItem('cubby-quotes')) localStorage.setItem('cubby-quotes', JSON.stringify(r)); }, o.ring);
    if (o.seed) await page.evaluateOnNewDocument((s) => { if (!localStorage.getItem('little-log-v1')) { localStorage.setItem('little-log-v1', JSON.stringify(s)); localStorage.setItem('cubby-quick-uid', 'local'); } }, o.seed);
    if (o.warmFirst) { await page.goto(url, { waitUntil: 'load', timeout: 60000 }); await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, { timeout: 30000 }).catch(() => {}); }
    /* A phone's own font (Android, iPhone) sets the tagline on one line before Nunito Sans lands. A CI runner's
       DejaVu is far wider, takes two, and everything under it then moves up 22 px. So the slow run stages a
       fallback of a phone's width. */
    if (o.phoneFont) await page.evaluateOnNewDocument(() => new MutationObserver((l, m) => {
      if (!document.head) return;
      const st = document.createElement('style');
      st.textContent = "@font-face{font-family:'Phone width';src:local('DejaVu Sans'),local('Verdana'),local('Arial');size-adjust:79%}"
        + "#cubbySplash .sp-tag{font-family:'Cubby Boot Sans','Phone width',system-ui!important}";
      document.head.appendChild(st); m.disconnect();
    }).observe(document, { childList: true, subtree: true }));
    await page.evaluateOnNewDocument(WATCH);
    const cdp = await page.createCDPSession();
    if (o.slow) {
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 400 * 1024, uploadThroughput: 150 * 1024 });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    }
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 });
    try {
      await page.waitForFunction(() => window.__cubbySplash && window.__cubbySplash.goneAt > 0, { timeout: 60000 });
      await new Promise((r) => setTimeout(r, 300));
    } catch (e) {}
    const F = await page.evaluate(() => window.__F);
    const S = await page.evaluate(() => window.__cubbySplash || null);
    if (process.env.SPLASH_DEBUG) console.log(JSON.stringify({ name, F, S }));
    judge(name, F, S, o);
    await ctx.close();
  };
  console.log('2. every frame of the boot');
  try {
    await run('signed out, cold, slow connection', BASE + '/app/', { slow: true, first: true, phoneFont: true });
    await run('signed out, warm', BASE + '/app/', { warmFirst: true, fast: true });
    await run('signed in (?e2e=1)', BASE + '/app/?e2e=1&splashfade=1', { seed: SEED, noAuth: true, ring: QUOTES.slice(0, 8) });
  } catch (e) { ok(false, 'the browser runs finished', String(e && e.stack || e)); }
  console.log('2b. the page stops inside the splash: nothing is painted until the quote is in, for 1 s at most');
  {
    // This checkout's page, sent in two parts with a pause between them; everything else comes from BASE.
    const page0 = Buffer.from(html), from = page0.indexOf('<div id="cubbySplash"');
    const after = (mark, start) => page0.indexOf(mark, start) + Buffer.byteLength(mark);
    const script = page0.indexOf('<script>', from), CUTS = {
      'after the tagline': after('your family.</p>', from),
      'before the quote\'s script': script,
      'in the middle of the quote\'s script': page0.indexOf('line.say=function', script),
    };
    let cut = 0, pause = 700;   // under the limit; null is a page that never goes on
    const server = require('http').createServer((q, r) => {
      if (q.url.split('?')[0] !== '/app/') {
        return void require('http').get(BASE + q.url, (u) => { r.writeHead(u.statusCode, u.headers); u.pipe(r); }).on('error', () => { r.writeHead(502); r.end(); });
      }
      r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      r.write(page0.subarray(0, cut));
      if (pause !== null) setTimeout(() => r.end(page0.subarray(cut)), pause);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const stopped = async (where, at, wait, judgeIt) => {
      cut = at; pause = wait;
      const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const page = await ctx.newPage();
      try {
        await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
        await page.setBypassServiceWorker(true);
        page.goto('http://127.0.0.1:' + server.address().port + '/app/', { timeout: 60000 }).catch(() => {});
        await page.waitForFunction(() => location.pathname === '/app/' && performance.getEntriesByName('first-contentful-paint').length > 0, { timeout: 8000, polling: 100 });
        judgeIt(await page.evaluate(() => ({ fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0].startTime),
          tagline: !!document.querySelector('#cubbySplash .sp-tag') })));
      } catch (e) { ok(false, where + ': something is painted', String(e && e.message || e)); }
      await ctx.close();
    };
    for (const [where, at] of Object.entries(CUTS)) {
      await stopped(where, at, 700, (P) => ok(P.fcp >= 650, where + ': nothing is painted during a 0.7 s stop, so never a splash without its quote', P));
    }
    await stopped('a page that hangs before the quote\'s script', CUTS['before the quote\'s script'], null,
      (P) => ok(P.fcp >= 650 && P.fcp <= 3000 && P.tagline, 'a page that hangs before the quote\'s script: the splash is painted by itself after about 1 s', P));
    server.closeAllConnections(); server.close();
  }
  console.log('3. nothing put in front of her before the first screen is under the splash');
  for (const [name, put] of FRONTS) {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    try {
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.setRequestInterception(true);
      page.on('request', (r) => { const h = new URL(r.url()).hostname; if (/apis\.google\.com|gstatic|googleapis/.test(h)) r.abort(); else r.continue(); });
      await page.goto(BASE + '/app/', { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.waitForFunction(() => window.cubbyBootSplash && !window.cubbyBootSplash.isUp() && !document.getElementById('cubbySplash') && document.getElementById('llAuthOv'), { timeout: 60000 });
      // Back to the boot: the cover and the splash up again, as after sign-in ("Setting things up…").
      await page.evaluate(() => { const ov = document.getElementById('llAuthOv'); ov.classList.add('ll-booting'); ov.innerHTML = ''; window.cubbyBootSplash.show('Setting things up…'); });
      ok(await page.evaluate(() => window.cubbyBootSplash.isUp() && !!document.getElementById('cubbySplash')), name + ': (staged) the splash is back up over the boot');
      // The boot's own hand-over: its cover is taken down without help from the page (the old probe), then the thing.
      await page.evaluate(`(() => { document.getElementById('llAuthOv').remove(); window.__front = (${put.toString()})(); })()`);
      let hit = null;
      for (let i = 0; i < 15 && hit !== 'it'; i++) {
        await new Promise((r) => setTimeout(r, 100));
        hit = await page.evaluate(() => {
          const b = window.__front; if (!b || !b.isConnected) return 'missing';
          const q = b.getBoundingClientRect(); const el = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
          return !el ? 'nothing' : (el === b || b.contains(el)) ? 'it' : el.closest('#cubbySplash') ? 'SPLASH' : (el.id || el.tagName);
        });
      }
      ok(hit === 'it', name + ': a tap on its button reaches it within 1.5 s, not the splash', hit);
      await new Promise((r) => setTimeout(r, 1000));
      ok(await page.evaluate(() => !window.cubbyBootSplash.isUp() && !document.getElementById('cubbySplash')), name + ': and the splash has left');
    } catch (e) { ok(false, name + ': the run finished', String(e && e.stack || e)); }
    await ctx.close();
  }
  /* ---- 4. the broken-boot card is always reachable ----
     "Try again" is the only way out of a boot that broke, and the splash cannot scroll. With the name and the
     tagline above it, the card once ran off the bottom of a 320x568 phone and a landscape one (review, 7 Dec 2026). */
  console.log('4. the broken-boot card fits every screen');
  const failCard = async (page, w, h, mobile) => {
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
    await page.setRequestInterception(true);
    page.on('request', (r) => { const hh = new URL(r.url()).hostname; if (/apis\.google\.com|gstatic|googleapis/.test(hh)) r.abort(); else r.continue(); });
    await page.goto(BASE + '/app/', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForFunction(() => window.cubbyBootSplash && !window.cubbyBootSplash.isUp() && document.getElementById('llAuthOv'), { timeout: 60000 });
    await page.evaluate(() => {
      const ov = document.getElementById('llAuthOv'); ov.classList.add('ll-booting'); ov.innerHTML = '';
      window.cubbyBootSplash.show('Loading…'); window.cubbyBootSplash.fail();
    });
  };
  const tryAgain = (page) => page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const b = document.querySelector('#cubbySplash .sp-fail button'); if (!b) return res(null);
    const q = b.getBoundingClientRect(); const el = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
    res({ top: Math.round(q.top), bottom: Math.round(q.bottom), h: innerHeight, hit: !!el && (el === b || b.contains(el)) });
  }))));
  const onScreen = (r) => !!r && r.top >= 0 && r.bottom <= r.h && r.hit;
  for (const [w, h] of [[320, 568], [667, 375], [390, 844], [1280, 600]]) {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    try {
      await failCard(page, w, h, w < 900);
      const r = await tryAgain(page);
      ok(onScreen(r), w + 'x' + h + ': "Try again" is wholly on screen and takes the tap', r);
    } catch (e) { ok(false, w + 'x' + h + ': the run finished', String(e && e.stack || e)); }
    await ctx.close();
  }
  /* The fit used to run once, when the card appeared: a phone turned to landscape after that had the button
     below the bottom edge (568x320: bottom 352, review 13 Dec 2026). Turn it both ways with the card up. */
  for (const [w, h] of [[320, 568], [390, 844], [667, 375]]) {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    try {
      await failCard(page, w, h, true);
      await page.setViewport({ width: h, height: w, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      const r = await tryAgain(page);
      ok(onScreen(r), w + 'x' + h + ' turned to ' + h + 'x' + w + ' with the card up: "Try again" is still wholly on screen', r);
    } catch (e) { ok(false, w + 'x' + h + ' turned: the run finished', String(e && e.stack || e)); }
    await ctx.close();
  }
  console.log('5. every quote fits, and the face stays where it was');
  // The splash is held up by never answering store-firebase.js; each quote is then put in the line as say() puts it.
  for (const [w, h, scheme, motion] of [[320, 568, 'light'], [320, 568, 'dark'], [390, 844, 'light'], [390, 844, 'dark'], [375, 553, 'light'],
    [360, 640, 'light'], [667, 375, 'light'], [844, 390, 'light'], [568, 320, 'light'], [800, 360, 'light'], [390, 844, 'light', 'reduce'],
    [320, 693, 'light'], [360, 800, 'light']]) {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    const name = w + 'x' + h + (scheme === 'dark' ? ' night' : '') + (motion ? ' reduced motion' : '');
    try {
      await page.setViewport({ width: w, height: h, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: motion || 'no-preference' }]);
      await page.setRequestInterception(true);
      page.on('request', (r) => { const u = new URL(r.url()); if (/store-firebase\.js$/.test(u.pathname)) return; if (/apis\.google\.com|gstatic|googleapis/.test(u.hostname)) r.abort(); else r.continue(); });
      page.goto(BASE + '/app/', { timeout: 90000 }).catch(() => {});
      await page.waitForFunction(() => window.__cubbySplash && document.querySelector('#cubbySplash .sp-line'), { timeout: 30000 });
      const r = await page.evaluate(async (list) => {
        await document.fonts.ready;
        const sp = document.getElementById('cubbySplash'), line = sp.querySelector('.sp-line');
        const booted = !!line.querySelector('cite');   // what this open itself put up
        const cut = [], hidden = []; let least = Infinity;
        for (const [q, by] of list) {
          line.textContent = q; const c = document.createElement('cite'); c.textContent = by; line.appendChild(c);
          line.className = 'sp-line on' + (q.length > 60 ? ' q long' : ' q');
          if (getComputedStyle(line).display === 'none') { hidden.push(q.length); continue; }
          const b = line.getBoundingClientRect();
          least = Math.min(least, Math.round(innerHeight - b.bottom));
          if (b.bottom > innerHeight || b.left < 0 || b.right > innerWidth || line.scrollWidth > line.clientWidth) cut.push(q.slice(0, 40));
        }
        line.className = 'sp-line on q'; line.textContent = 'x'; const c = document.createElement('cite'); c.textContent = 'y'; line.appendChild(c);
        const f = sp.querySelector('.sp-face').getBoundingClientRect(), tag = sp.querySelector('.sp-tag'), shown = getComputedStyle(tag).display !== 'none';
        return { tagLines: shown ? Math.round(tag.offsetHeight / parseFloat(getComputedStyle(tag).lineHeight)) : 0, booted, cut, hidden, least, face: [f.x + f.width / 2, f.y + f.height / 2], ink: getComputedStyle(line).color, soft: getComputedStyle(c).color, fade: getComputedStyle(line).transitionDuration };
      }, QUOTES);
      const low = h < 500, long = QUOTES.filter((p) => p[0].length > 60).length;
      /* Design keeps 16 px clear under it sideways (24 upright). These two screens have 1 px and 9 px, so they open
         with no quote; if that changes, this row says so. */
      const bare = (w === 568 && h === 320) || (w === 800 && h === 360);
      ok(r.booted === !bare, name + (bare ? ': no room for a quote with the clear space, so none' : ': it opens with a quote'), { booted: r.booted, least: r.least });
      ok(!r.cut.length && QUOTES.length > 0, name + ': no quote that shows is cut off (least room under one: ' + r.least + ' px)', r.cut.slice(0, 4));
      ok(r.hidden.length === (low ? long : 0), name + (low ? ': sideways shows only the short ones' : ': every one shows'), { hidden: r.hidden.length, long });
      const S = Math.min(Math.max(w, h), 1000), want = [w / 2, h / 2 - 0.04 * S];
      ok(Math.abs(r.face[0] - want[0]) <= 1 && Math.abs(r.face[1] - want[1]) <= 1, name + ': the face is centred where it was', { face: r.face, want });
      const col = scheme === 'dark' ? ['rgb(242, 234, 224)', 'rgb(196, 184, 171)'] : ['rgb(44, 37, 33)', 'rgb(110, 99, 91)'];
      ok(r.ink === col[0] && r.soft === col[1], name + ': the quote in ink, the writer softer', [r.ink, r.soft]);
      // Android's and iPhone's own fonts are narrower than ours, so if ours fits on one line nothing moves when it lands.
      if (r.tagLines) ok(r.tagLines === 1, name + ': the tagline is one line in its own font', r.tagLines);
      if (motion) ok(r.fade === '0s', name + ': nothing fades', r.fade);
    } catch (e) { ok(false, name + ': the run finished', String(e && e.message || e)); }
    await ctx.close();
  }
  console.log('6. larger system text: never a cut line');
  /* What a system text size does where the engine honours it (Android): font sizes grow, the layout's pixels do not.
     Set before the page's own scripts, so the first measurement sees it. */
  const LONGEST = QUOTES.slice().sort((a, b) => b[0].length - a[0].length)[0];
  const SHORTS = QUOTES.filter((p) => p[0].length <= 60).slice(0, 8);
  const MIDDLE = QUOTES.filter((p) => p[0].length <= 60).sort((a, b) => b[0].length - a[0].length)[0];
  for (const [w, h] of [[360, 640], [320, 568]]) for (const size of [1.3, 2]) for (const [which, WANT] of [['longest line', LONGEST], ['60-character line', MIDDLE]]) {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    const name = w + 'x' + h + ', text ' + size + 'x, ' + which;
    try {
      await page.setViewport({ width: w, height: h, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.setRequestInterception(true);
      page.on('request', (r) => { const u = new URL(r.url()); if (/store-firebase\.js$/.test(u.pathname)) return; if (/apis\.google\.com|gstatic|googleapis/.test(u.hostname)) r.abort(); else r.continue(); });
      await page.evaluateOnNewDocument((ring, k) => {
        localStorage.setItem('cubby-quotes', JSON.stringify(ring));
        const px = (n) => n * k + 'px !important';
        const css = '#cubbySplash .sp-name{font-size:' + px(34) + '}#cubbySplash .sp-tag{font-size:' + px(16) + '}#cubbySplash .sp-line.q{font-size:' + px(18) + '}@media(max-height:600px){#cubbySplash .sp-line.q{font-size:' + px(16) + '}}#cubbySplash .sp-line cite{font-size:' + px(13) + '}';
        const put = () => { if (!document.documentElement) return false; const st = document.createElement('style'); st.textContent = css; document.documentElement.appendChild(st); return true; };
        if (!put()) new MutationObserver((m, o) => { if (put()) o.disconnect(); }).observe(document, { childList: true });
        // What the measuring itself costs before the first paint.
        window.__fit = { ms: 0, n: 0 };
        const rect = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = function () { if (!this.classList.contains('sp-line')) return rect.call(this); const a = performance.now(), b = rect.call(this); window.__fit.ms += performance.now() - a; window.__fit.n++; return b; };
        requestAnimationFrame(() => { window.__fit.boot = { ms: window.__fit.ms, n: window.__fit.n }; });   // up to the first frame
      }, [WANT].concat(SHORTS), size);
      page.goto(BASE + '/app/', { timeout: 90000 }).catch(() => {});
      await page.waitForSelector('#cubbySplash .sp-line', { timeout: 30000 });
      const r = await page.evaluate(async () => {
        await document.fonts.ready; await new Promise((res) => setTimeout(res, 1500));
        const sp = document.getElementById('cubbySplash'), line = sp.querySelector('.sp-line'), b = line.getBoundingClientRect(), face = sp.querySelector('.sp-face');
        face.style.animation = 'none';   // her breathing moves the box by a pixel or two
        const f = face.getBoundingClientRect();
        return { snug: sp.classList.contains('sp-snug'), text: line.firstChild ? line.firstChild.textContent : '', bottom: Math.round(b.bottom), room: Math.round(innerHeight - b.bottom), face: [f.x + f.width / 2, f.y + f.height / 2], fit: window.__fit, tagFont: parseFloat(getComputedStyle(sp.querySelector('.sp-tag')).fontSize) };
      });
      const step = !r.text ? 'no quote' : r.text !== WANT[0] ? 'a short one (tagline away)' : r.snug ? 'tagline away' : 'nothing';
      console.log('       ' + name + ': needs: ' + step + (r.text ? ', ' + r.room + ' px to spare' : '') + '; measuring before the first frame: ' + (r.fit.boot ? r.fit.boot.n + ' times, ' + r.fit.boot.ms.toFixed(1) + ' ms' : 'not seen'));
      ok(!!r.fit.boot && r.fit.boot.n >= 1, name + ': the line was measured before the first frame', r.fit.boot);
      ok(r.tagFont === 16 * size, name + ': (staged) the larger text is in force', r.tagFont);
      ok(!r.text || r.room >= 24, name + ': nothing is cut off, and 24 px stay clear under it', { bottom: r.bottom, step });
      const S = Math.min(Math.max(w, h), 1000), want = [w / 2, h / 2 - 0.04 * S];
      ok(Math.abs(r.face[0] - want[0]) <= 1 && Math.abs(r.face[1] - want[1]) <= 1, name + ': the face is centred where it was', { face: r.face, want });
    } catch (e) { ok(false, name + ': the run finished', String(e && e.message || e)); }
    await ctx.close();
  }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nSPLASH: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
