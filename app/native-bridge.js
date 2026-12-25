/* Cubby native bridge (Capacitor).
   INERT on the plain web PWA: every path is guarded on window.Capacitor.isNativePlatform(),
   which is ONLY true inside the iOS/Android wrapper (which remote-loads little-cubby.com/app/).
   So shipping this to the web changes nothing for browser users. Inside the wrapper it:
     - hides the native splash + themes the status bar
     - registers for OS push (APNs/FCM) and exposes the token (server delivery finished on-device)
     - routes tapped-notification data and universal/custom-scheme links through the deep-link router
     - opens same-origin _blank links (the article reads) in an in-app browser instead of throwing
       the user out to Safari, so the reading room never loses the app
     - gives the Android hardware back button somewhere sensible to go
     - adds haptics, which iOS web can never have
   The token->server wiring (onNativePushToken) is completed during the on-device build, once the
   Firebase iOS app + GoogleService-Info.plist exist. See docs/plans/2026-07-15-native-wrapper-app-store.md */
(function () {
  function routeDeepLink(obj) {
    try {
      if (!obj) return;
      // An invite link (?join=1) carries no deep-link screen, only intent. On iOS the WKWebView loads
      // a FIXED URL, so the query string never reaches location.search — the only way join intent
      // reaches resolveHousehold / landing.js's joinIntent() is this sessionStorage key. Without it
      // an invited tester who signs in with a non-matching address (Hide My Email makes that the
      // default) silently became the owner of a brand-new empty Cubby. Set it before any deep-link
      // screen routing so it is present the moment sign-in resolves.
      if (obj.join === '1' || obj.join === true || obj.join === 1) {
        try { sessionStorage.setItem('cubby-join', '1'); } catch (e) {}
      } else if (typeof obj.join === 'string' && /^[A-Za-z0-9_-]{8,120}$/.test(obj.join)) {
        /* A single-use invite LINK (?join=<token>), the way the web page keeps it (index.html stores
           any join value). Only '1' used to be kept here, so a token link opened in the native app
           dropped the token, and the invitee silently became the owner of an empty Cubby while the
           owner's link sat unclaimed. Token-shaped values only: this lands in a document path. */
        try { sessionStorage.setItem('cubby-join', obj.join); } catch (e) {}
      }
      // The signed-out welcome may already be on the screen: let it say she is invited (T139).
      if (obj.join && window.LL && typeof window.LL.inviteArrived === 'function') window.LL.inviteArrived();
      /* baby, from and m (home-screen widgets and long-press shortcuts) through index.html's own rules, dlBaby,
         dlFrom and dlM, so each rule has one copy (the inline script defines them before this deferred file runs).
         A page without them drops all three: the link still opens its screen, just for the active baby. */
      var dl = { go: obj.go || null, stage: obj.stage || null, read: obj.read || null, tab: obj.tab || null,
        baby: typeof dlBaby === 'function' ? dlBaby(obj.baby) : null,
        from: typeof dlFrom === 'function' ? dlFrom(obj.from) : null,
        m: typeof dlM === 'function' ? dlM(obj.m) : null };
      // A widget body link (?baby=<id>&from=widget, or ?from=widget) has no screen of its own but still routes.
      if (dl.go || dl.stage || dl.read || dl.tab || dl.from) {
        sessionStorage.setItem('cubby-dl', JSON.stringify(dl));
        try { window._dlRan = false; } catch (e) {}
        if (typeof maybeRunDeepLink === 'function') maybeRunDeepLink();
      }
    } catch (e) {}
  }

  /* Haptics. Defined on web too so call sites never have to guard: on the wrapper it's a real Taptic
     tap, on Android web a short vibrate, on iOS web (which has no vibration API at all) a no-op. */
  window.cubbyHaptic = function (kind) {
    try {
      var Cap = window.Capacitor;
      var H = Cap && Cap.isNativePlatform && Cap.isNativePlatform() && (Cap.Plugins || {}).Haptics;
      if (H) {
        if (kind === 'success' || kind === 'warning' || kind === 'error') H.notification({ type: kind.toUpperCase() });
        else H.impact({ style: kind === 'heavy' ? 'HEAVY' : kind === 'medium' ? 'MEDIUM' : 'LIGHT' });
        return;
      }
      if (navigator.vibrate) navigator.vibrate(kind === 'heavy' ? 18 : 8);
    } catch (e) {}
  };

  /* Getting a file out of the app. WKWebView SILENTLY IGNORES `a.download` — no error, no file, the
     button simply does nothing — which quietly killed every keepsake/photo/video/export save in the
     wrapper. So write the bytes to the cache dir and hand the file to the OS share sheet: Save to
     Files, AirDrop, WhatsApp. index.html's saveFile() delegates here when this exists. */
  function nativeSaveFile(href, filename, okMsg) {
    var P = (window.Capacitor && window.Capacitor.Plugins) || {};
    if (!P.Filesystem || !P.Share) { try { toast("Couldn't save that here"); } catch (e) {} return; }
    var safe = String(filename || 'cubby').replace(/[^a-zA-Z0-9._-]/g, '-');
    fetch(href)
      .then(function (r) { return r.blob(); })
      .then(function (b) {
        return new Promise(function (resolve, reject) {
          var fr = new FileReader();
          // Filesystem wants base64 without the data: prefix.
          fr.onload = function () { resolve(String(fr.result).split(',')[1]); };
          fr.onerror = reject;
          fr.readAsDataURL(b);
        });
      })
      .then(function (b64) { return P.Filesystem.writeFile({ path: safe, data: b64, directory: 'CACHE' }); })
      .then(function (w) { return P.Share.share({ title: safe, url: w.uri }); })
      .then(function () { try { if (okMsg) toast(okMsg); } catch (e) {} },
        function (err) {
          // Dismissing the share sheet is a normal choice, not an error worth a message.
          var m = '' + ((err && err.message) || '');
          if (/cancel|abort|dismiss/i.test(m)) return;
          try { toast("Couldn't save that"); } catch (e) {}
        });
  }

  /* Plain-text share through the OS share sheet. WKWebView's navigator.share is flaky for
     text-only payloads, so the doctor reports try this first inside the wrapper. Returns true
     when the native sheet was invoked, false when the plugin is missing (callers then fall
     back to navigator.share / clipboard). */
  function nativeShareText(title, text) {
    var P = (window.Capacitor && window.Capacitor.Plugins) || {};
    if (!P.Share || !P.Share.share) return false;
    P.Share.share({ title: String(title || 'Cubby'), text: String(text || '') })
      .catch(function () {}); // dismissing the sheet is a normal choice, not an error
    return true;
  }

  /* Home-screen widgets (plan 1, Task 7). The one door to the binary's CubbyWidget plugin, defined on the web too so
     callers never guard: off the native app, or on a binary without the plugin or the method, or when the call throws
     or refuses, versions and setSnapshot resolve null and hasWidgets and clear resolve false. hasWidgets caches the
     plugin's WHOLE answer, { value, kinds: { medium, small, lock } }, on window.__cubbyHasWidgets (false otherwise);
     versions caches { snapshot, shortcuts, inPlace } (or null) on window.__cubbyWidgetBinary. */
  function widgetCall(name, arg, none) {
    return new Promise(function (resolve) {
      try {
        var Cap = window.Capacitor;
        if (!Cap || typeof Cap.isNativePlatform !== 'function' || !Cap.isNativePlatform()) { resolve(none); return; }
        var W = (Cap.Plugins || {}).CubbyWidget;
        if (!W || typeof W[name] !== 'function') { resolve(none); return; }
        Promise.resolve(arg === undefined ? W[name]() : W[name](arg)).then(function (r) { resolve(r === undefined ? none : r); }, function () { resolve(none); });
      } catch (e) { resolve(none); }
    });
  }
  var isObj = function (r) { return !!r && typeof r === 'object'; };
  // Readers use the caches directly (window.__cubbyHasWidgets.value === true), and on the web nothing ever asks.
  window.__cubbyHasWidgets = false; window.__cubbyWidgetBinary = null;
  window.cubbyWidget = {
    versions: function () { return widgetCall('versions', undefined, null).then(function (r) { var v = isObj(r) ? r : null; window.__cubbyWidgetBinary = v; return v; }); },
    hasWidgets: function () { return widgetCall('hasWidgets', undefined, false).then(function (r) { var v = isObj(r) ? r : false; window.__cubbyHasWidgets = v; return v; }); },
    /* uid is the signed-in account's uid. The binary refuses every ok or quiet snapshot that comes without an owner
       tag (WidgetStore.writeApp), so one is made here from the uid and sent with it; a signed-out snapshot carries none.
       With no uid for a family write nothing is sent: the binary would refuse it anyway. */
    setSnapshot: function (json, uid) {
      var snap; try { snap = JSON.parse(json); } catch (e) { return Promise.resolve(null); }
      var arg = { v: snap.v, json: json };
      if (snap.state === 'ok' || snap.state === 'quiet') {
        var WS = window.CubbyWidgetSnapshot, owner = WS && typeof WS.widgetOwnerTag === 'function' ? WS.widgetOwnerTag(uid) : null;
        if (!owner) return Promise.resolve(null);
        arg.owner = owner;
      }
      return widgetCall('setSnapshot', arg, null);
    },
    clear: function () { return widgetCall('clear', undefined, false); },
  };
  /* The pre-bridge race (B2). Auth can answer before this file runs, and then the wipe it ran had no
     window.cubbyWidget to clear with, so the last family stayed on glass. That wipe left the family key set, or a
     page that has sent no clear yet (app/index.html widgetFamilyOnGlass), and its reason waiting (widgetWipeDue), so once the binary has said which
     snapshot version it reads (the signed-out snapshot needs it): nobody signed in wipes 'signout', and any other
     wipe that came first (an account over another, a lost family) runs its glass half now. */
  function widgetBridgeWipe() {
    try {
      var out = function () { return !!(window.LL && window.LL.authNull === true); };
      if (typeof window.widgetFamilyOnGlass !== 'function' || !window.widgetFamilyOnGlass()) return;
      window.cubbyWidget.versions().then(function () {
        try {
          if (!window.widgetFamilyOnGlass()) return;
          if (out() && typeof window.widgetWipe === 'function') window.widgetWipe('signout');
          else if (typeof window.widgetWipeDue === 'function') window.widgetWipeDue();
        } catch (e) {}
      });
    } catch (e) {}
  }
  widgetBridgeWipe();

  function boot() {
    var Cap = window.Capacitor;
    if (!Cap || typeof Cap.isNativePlatform !== 'function' || !Cap.isNativePlatform()) return; // web PWA -> no-op
    window.cubbyNativeSaveFile = nativeSaveFile;
    window.cubbyNativeShareText = nativeShareText;
    var platform = (Cap.getPlatform && Cap.getPlatform()) || 'native';
    window.__cubbyNative = platform;
    try { document.documentElement.setAttribute('data-native', platform); } catch (e) {}
    var P = Cap.Plugins || {};

    /* The launch screen is no longer hidden here. capacitor.config.json has launchAutoHide false, and the
       web splash at the top of app/index.html hides it once the same picture is painted underneath, so
       the hand-over cannot be seen. Hiding it here, the moment this deferred file runs, showed whatever
       was painted by then: on a cold start a blank cream screen, sometimes before the face had decoded.
       This is the safety net only: 8 s after the page started, whatever the splash managed. */
    try {
      setTimeout(function () {
        try { P.SplashScreen && P.SplashScreen.hide && P.SplashScreen.hide({ fadeOutDuration: 200 }); } catch (e) {}
      }, Math.max(0, 8000 - Math.round((window.performance && performance.now()) || 0)));
    } catch (e) {}
    /* Status bar follows the app's appearance. In Capacitor's naming Style.LIGHT means "light
       background, therefore dark glyphs", which reads backwards but is correct: cream chrome wants
       LIGHT, the near-black night chrome wants DARK. This used to be hardcoded to LIGHT, so a Night
       user's clock, battery and signal were dark-on-near-black, i.e. invisible, and on Android the
       bar itself was painted cream above a near-black app.
       Exposed as a window function (same pattern as cubbyNativeSaveFile / cubbyNativeShareText) so
       it can be re-called: it used to run once in boot(), so switching theme in Settings left the
       old status bar until the app was relaunched. app/index.html calls it from applyTheme(),
       which also covers the live prefers-color-scheme listener while on System.
       The P.StatusBar && P.StatusBar.setStyle && guards stay so an older installed binary without
       the plugin is a no-op rather than a crash. */
    function nativeSetTheme(isNight) {
      try {
        if (!P.StatusBar) return;
        P.StatusBar.setStyle && P.StatusBar.setStyle({ style: isNight ? 'DARK' : 'LIGHT' });
        if (platform === 'android') {
          P.StatusBar.setOverlaysWebView && P.StatusBar.setOverlaysWebView({ overlay: false });
          P.StatusBar.setBackgroundColor && P.StatusBar.setBackgroundColor({ color: isNight ? '#1A1614' : '#F7F2E8' });
        }
      } catch (e) {}
    }
    window.cubbyNativeSetTheme = nativeSetTheme;
    // Paint it now from whatever the early appearance script already resolved, so the bar is right
    // before the app's first render() gets around to calling applyTheme().
    try {
      var t = document.documentElement.getAttribute('data-theme');
      nativeSetTheme(t === 'night');
    } catch (e) { nativeSetTheme(false); }

    /* Articles + any other same-origin _blank link: keep them inside the app.
       The web app deliberately opens reads with target="_blank" so the browser gives a new tab. In the
       wrapper a _blank link is punted to Safari, which dumps the user out of Cubby with only the little
       "< Cubby" chip to get back. An in-app browser sheet has a Done button and keeps the app alive
       underneath, so the reading room behaves like a native reader. Falls through to the default
       behaviour if the Browser plugin isn't present. */
    try {
      document.addEventListener('click', function (ev) {
        try {
          var a = ev.target && ev.target.closest && ev.target.closest('a[target="_blank"]');
          if (!a || !a.href) return;
          var u = new URL(a.href, location.href);
          if (u.origin !== location.origin) return;           // off-site links can have the system browser
          var B = (window.Capacitor.Plugins || {}).Browser;
          if (!B || !B.open) return;
          ev.preventDefault();
          // Apple 3.1.1: the sheet is still the iPhone app, so mark it and the site hides Pro (/acq.js).
          if (platform === 'ios') u.searchParams.set('in', 'app');
          B.open({ url: u.href, presentationStyle: 'popover', toolbarColor: '#F7F2E8' });
        } catch (e) {}
      }, true);
    } catch (e) {}

    // Deep links from a universal link / custom scheme (Associated Domains).
    /* ONE ROUTE PER OPEN. getLaunchUrl is not "the link that launched the app": Capacitor answers it
       with ApplicationDelegateProxy.lastURL (@capacitor/ios 8.4.2), which every open sets and nothing
       clears while the app process lives, and boot() asks it on every page load. A sign-in link answers
       with location.replace, a page load, which asked again: on the founder's simulator (16 Nov 2026)
       one tapped sign-in link reloaded the app five times in a minute, each time with the bare "Confirm
       your email" box, and she was never signed in. Every join, go, stage, read and tab link was routed
       again on every later load of the process too. So the last link routed is remembered for the
       webview's session: sessionStorage survives location.replace in this webview and ends with it
       (localStorage would outlive both, and a relaunch by the same link would do nothing). That is
       nearly lastURL's lifetime, not quite: lastURL belongs to the process and the webview to its scene
       (ios SceneDelegate), so if iOS drops the scene and reconnects it while the process lives, the new
       webview routes the last link once more. A used sign-in link then gets maybeFinishEmailLink's answer
       to a dead code; only a native change (clearing lastURL once read, a store build) closes it fully.
       Only a short hash is kept, so a sign-in link's one-time code is never written down.
       appUrlOpen is a real tap, so it routes a link even if it was routed before, except as the second
       delivery of this page's own cold-launch link, or as a sign-in link that already signed her in
       (its code is spent: loading it again could only ask for her email and fail).
       test/native-deeplink.test.js proves each of these, and test/native-signin-link.test.js the whole
       sign-in through the real pages and the Auth emulator. */
    var ROUTED = 'cubby-link-routed', bootRouted = null, bootAt = 0;
    function linkMark(raw) {   // FNV-1a: tells two links apart, keeps nothing that was in them
      var h = 2166136261, s = String(raw || '');
      for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
      return h.toString(36) + '.' + s.length;
    }
    function signedIn() { try { return !!(window.LL && window.LL.auth && window.LL.auth.currentUser); } catch (e) { return false; } }
    /* warm (cubbyOpenLink only): route without writing the mark. The mark answers "was lastURL routed?" for the
       launch guard, and only an appUrlOpen or the launch itself also moves lastURL; a warm call overwriting it let
       the next reload (sign-out, family switch, invite) route the old launch link again, a spent sign-in code
       included (Task 7 fix round 1). */
    function routeUrl(rawUrl, fromLaunch, warm) {
      var mark = linkMark(rawUrl), seen = null, u, code;
      try { u = new URL(rawUrl); code = u.searchParams.get('oobCode'); } catch (e) { return; }
      var signin = /[?&](oobCode|mode=signIn)/.test(u.search);
      try { seen = sessionStorage.getItem(ROUTED); } catch (e) {}
      if (fromLaunch && seen === mark) return;
      // The page that IS this sign-in link is finishing it (store-firebase.js maybeFinishEmailLink), storage or not.
      if (fromLaunch && code && code === new URLSearchParams(location.search).get('oobCode')) return;
      if (!fromLaunch && bootRouted === mark && Date.now() - bootAt < 3000) { bootRouted = null; return; }
      // Usage visits (app/cubby-track.js): a link brought the app forward. Only that it was a link, never which.
      try { if (window.cubbyTrackLinkOpened) window.cubbyTrackLinkOpened(); } catch (e) {}
      if (!fromLaunch && signin && seen === mark && signedIn()) return;
      if (fromLaunch) { bootRouted = mark; bootAt = Date.now(); }
      if (!warm) { try { sessionStorage.setItem(ROUTED, mark); } catch (e) {} }
      try {
        // An email sign-in link must be HANDLED, not just parsed for deep-link keys: hand the whole
        // URL to the web app so signInWithEmailLink() can finish inside the webview (in Safari it
        // would sign in to the wrong place entirely).
        if (signin) { location.replace('/app/' + u.search + u.hash); return; }
        var q = u.searchParams;
        routeDeepLink({ join: q.get('join'), go: q.get('go'), stage: q.get('stage'), read: q.get('read'), tab: q.get('tab'),
          baby: q.get('baby'), from: q.get('from'), m: q.get('m') });
      } catch (e) {}
    }
    /* The native app's own way in when it is already running (home-screen widgets, long-press shortcuts): native
       code calls this through evaluateJavascript with the full https://little-cubby.com/app/?... link, instead of
       an appUrlOpen and Capacitor's lastURL, and with no page reload. It routes as an appUrlOpen does (the same
       routeUrl), but leaves the launch mark alone, since lastURL did not move. Only a little-cubby.com /app/ link that
       is not a sign-in link is taken: widgets and shortcuts send nothing else, and a sign-in link comes through
       appUrlOpen. Anything else, junk included, is dropped. */
    window.cubbyOpenLink = function (url) {
      var u; try { u = new URL(String(url)); } catch (e) { return; }
      if (typeof url !== 'string' || u.origin !== 'https://little-cubby.com' || u.pathname !== '/app/') return;
      if (/[?&](oobCode|mode=signIn)/.test(u.search)) return;
      routeUrl(url, false, true);
    };
    try {
      P.App && P.App.addListener && P.App.addListener('appUrlOpen', function (ev) { routeUrl(ev && ev.url, false); });
      // A universal link that COLD-LAUNCHES the app does not always fire appUrlOpen — the tapped URL
      // arrives via getLaunchUrl instead. Without this, tapping an invite link on a freshly-killed app
      // (the common tester case) dropped the ?join=1 entirely.
      if (P.App && P.App.getLaunchUrl) {
        P.App.getLaunchUrl().then(function (r) { if (r && r.url) routeUrl(r.url, true); }).catch(function () {});
      }
    } catch (e) {}
    // Usage visits (app/cubby-track.js): the app coming to the front or going away. JavaScript only, no store review.
    /* Home-screen widgets: ask the binary once per page what it can draw and what is on the home screen, and again
       each time the app comes to the front (a widget added or removed meanwhile). A changed answer repaints. */
    var widgetAnswers = function () { try { return JSON.stringify([window.__cubbyHasWidgets, window.__cubbyWidgetBinary]); } catch (e) { return ''; } };
    var widgetAsk = function () {
      var before = widgetAnswers();
      return Promise.all([window.cubbyWidget.hasWidgets(), window.cubbyWidget.versions()]).then(function () { return widgetAnswers() !== before; });
    };
    try { widgetAsk(); } catch (e) {}
    try {
      P.App && P.App.addListener && P.App.addListener('appStateChange', function (s) {
        try { if (window.cubbyTrackAppState) window.cubbyTrackAppState(!!(s && s.isActive)); } catch (e) {}
        try {
          if (s && s.isActive) widgetAsk().then(function (changed) {
            if (!changed) return;
            try { if (typeof window.renderSoon === 'function') window.renderSoon(); } catch (e) {}
            try { if (typeof window.exportWidgetSnapshot === 'function') window.exportWidgetSnapshot(); } catch (e) {}
          });
        } catch (e) {}
      });
    } catch (e) {}

    /* Android hardware back. Without this, back on the home screen quits the app instantly, which is a
       horrible way to lose a half-typed note. Close whatever is open first; only exit from the top. */
    try {
      P.App && P.App.addListener && P.App.addListener('backButton', function (ev) {
        try {
          if (typeof cubbyCloseGuide === 'function' && document.getElementById('logGuide')) { cubbyCloseGuide(); return; }
          if (typeof closeReadCarousel === 'function' && document.getElementById('readCarousel')) { closeReadCarousel(); return; }
          var sheet = document.getElementById('sheet');
          if (sheet && sheet.classList.contains('show') && typeof closeSheet === 'function') { closeSheet(); return; }
          // store-firebase's closeModal() is IIFE-scoped, so remove the node the same way it does.
          var modal = document.getElementById('llModalOv');
          if (modal) { modal.remove(); return; }
          if (ev && ev.canGoBack) { window.history.back(); return; }
          P.App.exitApp && P.App.exitApp();
        } catch (e) {}
      });
    } catch (e) {}

    /* Native push, via FirebaseMessaging rather than @capacitor/push-notifications. That matters: on iOS
       the plain push plugin hands back the raw APNs device token, but Cubby's whole pipeline is FCM —
       the app stores users/{uid}.push.tokens and the Worker cron sends via the FCM API. FirebaseMessaging
       wraps the native SDK, so getToken() returns a real FCM registration token and the cron, quiet hours
       and the push.due index all keep working untouched.

       Deliberately does NOT ask on launch: an OS permission dialog in front of a parent who hasn't even
       signed in yet is exactly the anxiety the charter says to design out, and Cubby's push policy is
       critical-only (a due dose). So we re-register silently if permission was already granted, and
       expose cubbyEnableNativePush() for the Reminders toggle to call in context. */
    try {
      var Msg = P.FirebaseMessaging;
      if (Msg) {
        /* `explicit` says the parent just tapped On. It has to be threaded from the tap all the way
           through, because enabling and the silent launch re-register share this exact path — and only
           the tap may switch reminders on. Without it, every launch with the OS permission still
           granted would resurrect reminders the parent had turned off. */
        var handOverToken = function (tok, explicit) {
          if (!tok) return null;
          window.__cubbyPushToken = tok;
          if (typeof window.onNativePushToken === 'function') {
            try { window.onNativePushToken(tok, window.__cubbyNative, !!explicit); } catch (e) {}
          }
          return tok;
        };
        var fetchToken = function (explicit) {
          return Msg.getToken().then(function (r) { return handOverToken(r && r.token, explicit); });
        };

        // Silent: refresh a rotated token for someone already opted in. storePushToken() drops it if
        // they aren't — this must never be the thing that turns reminders on.
        Msg.checkPermissions().then(function (res) { if (res && res.receive === 'granted') fetchToken(false); }, function () {});
        window.cubbyEnableNativePush = function () {
          // Usage: only a real OS prompt is an ask; a permission already decided records nothing.
          var asked = new Promise(function (r) { r(Msg.checkPermissions()); }).then(function (p) { var a = !!(p && /^prompt/.test(p.receive || '')); try { if (a && window.cubbyTrack) window.cubbyTrack('push.permission', { state: 'asked' }); } catch (e) {} return a; }, function () { return false; });
          return Msg.requestPermissions().then(function (res) {
            asked.then(function (a) { try { var st = res && res.receive; if (a && window.cubbyTrack && (st === 'granted' || st === 'denied')) window.cubbyTrack('push.permission', { state: st }); } catch (e) {} });
            if (!res || res.receive !== 'granted') return false;
            return fetchToken(true).then(function (t) { return !!t; });
          });
        };
        // Off means off: drop the registration so a stale token can't be delivered to.
        window.cubbyDisableNativePush = function () {
          try { window.__cubbyPushToken = null; return Msg.deleteToken(); } catch (e) { return null; }
        };
        // FCM rotates tokens; keep the stored one current or reminders quietly stop arriving. Never
        // explicit — a rotation is not a request to switch reminders back on.
        Msg.addListener('tokenReceived', function (ev) { try { handOverToken(ev && ev.token, false); } catch (e) {} });
        Msg.addListener('notificationActionPerformed', function (ev) {
          // Only the kind of notification (medicine, feature, marketing...) is recorded, never its words or ids.
          try { if (window.cubbyTrackPushOpened && (!ev || !ev.actionId || ev.actionId === 'tap')) window.cubbyTrackPushOpened((ev && ev.notification && ev.notification.data) || {}); } catch (e) {}
          try { routeDeepLink(ev && ev.notification && ev.notification.data); } catch (e) {}
        });
      }
    } catch (e) {}
  }
  if (document.readyState !== 'loading') boot(); else document.addEventListener('DOMContentLoaded', boot);
})();

/* The wrapper's own CalVer (year.week.release), published for the web layer.
   Native push is gated on it: build 9 and earlier shipped aps-environment=development, which
   production APNs rejects, so those installs must never be told reminders are on. Gating on the
   BUILD rather than a hand-flipped boolean means an old install can never be promised a push its
   binary cannot receive, and nobody has to remember to flip anything. */
try {
  var _capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  if (_capApp && _capApp.getInfo) {
    _capApp.getInfo().then(function (i) {
      window.cubbyNativeVersion = (i && i.version) || '';
      // Boot may already have painted the Reminders sheet before this resolved.
      try { if (typeof window.renderSoon === 'function') window.renderSoon(); } catch (e) {}
    }).catch(function () {});
  }
} catch (e) { /* web, or an older wrapper without @capacitor/app: stays undefined, push stays off */ }
