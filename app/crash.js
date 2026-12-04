/* Cubby's own crash reports. The first script on the app page, so it sees every error after it, the boot
 * included. First-party only: one beacon to this site's own /api/err, no SDK, no third party.
 *
 *   an uncaught error            window 'error'
 *   a promise nobody caught      'unhandledrejection'
 *   a script that did not load   'error' on a <script> (capture), e.g. the Firebase SDK on a bad connection
 *   a boot that never finished   the watchdog: no first screen within BOOT_MS of visible time
 *
 * WHAT LEAVES, AND NOTHING ELSE: the error's name, its message and the top frames of its stack (function,
 * file path, line, column), each scrubbed by the rules in workers/crash/core.mjs (which the Worker applies
 * again before storing anything); the build (vNNN, the service worker cache running); the platform (web,
 * pwa, ios, android); the screen, from the app's fixed list of screen names. Never a uid, household, entry,
 * email address, URL query or fragment, or anything a family typed. test/web-crash.test.js holds this file's
 * scrubber to core.mjs's, case by case, and stages each rule breaking.
 *
 * OFFLINE. sendBeacon answers true with no connection and the request is simply lost, so a report made while
 * navigator.onLine is false (or whose fetch fails) is kept, already scrubbed, in localStorage (cubby-crash-q,
 * 5 at most) and sent on the 'online' event or by the next load. A boot that failed offline is the case this
 * reporter most needs to see.
 *
 * LIMITS. 5 reports a page load at most, and never the same signature twice in one load. It never throws,
 * never awaits on a tap and never shows anything: a crash reporter that can crash the app is worse than none.
 * Silent off little-cubby.com (tests set window.__cubbyCrashLive before the page loads).
 */
(function () {
  'use strict';
  var MAX = 5, BOOT_MS = 20000, MSG = 300, FRAMES = 6;
  var sent = 0, seen = {}, booted = false, parsed = false;
  try { document.addEventListener('DOMContentLoaded', function () { parsed = true; }); } catch (e) {}
  var ownHost = '';
  try { ownHost = String(location.host || '').toLowerCase(); } catch (e) {}
  function live() {
    try { return location.hostname === 'little-cubby.com' || window.__cubbyCrashLive === true; } catch (e) { return false; }
  }

  /* ---- the scrub: the same rules, in the same order, as workers/crash/core.mjs scrubText ---- */
  /* Control (Cc) and format (Cf) characters. \p{} where the engine has it (every browser the app runs on); a
     literal \p{} in an older engine would be a SyntaxError that stops this whole file, so it is built here. */
  var CC_RE = /[\u0000-\u001F\u007F-\u009F]/g, CF_RE = /[\u00AD\u0600-\u0605\u061C\u06DD\u070F\u0890\u0891\u08E2\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB]/g;
  try { CC_RE = new RegExp('\\p{Cc}', 'gu'); CF_RE = new RegExp('\\p{Cf}', 'gu'); } catch (e) {}
  var URL_RE = /\b(?:https?|wss?|capacitor|file|blob|ionic|chrome-extension|moz-extension|safari-web-extension|webkit-masked-url):\/\/[^\s'"`()<>]*/gi;
  var EMAIL_RE = /[A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*/gi;
  var TOKEN_RE = /[A-Za-z0-9_-]{16,}/g;
  var BLOB_RE = /\bblob:[^\s'"`()<>]*/gi;
  var DATA_RE = /\bdata:(?:[a-z]+\/[a-z0-9.+-]+)?(?:;[^\s,'"`()<>]*)*,[^\s'"`()<>]*/gi;
  var SEG_RE = /\/([A-Za-z0-9_-]{8,15})(?![A-Za-z0-9_-]|\.[A-Za-z])/g;
  var JWT_RE = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?/g;
  var SQUOTE_RE = /(^|[\s(\[{,:=])'([^'\n]{0,400})'(?=$|[\s)\]},.:;!?])/g;
  var DIGITS_RE = /\d(?:[\s().+\/:-]?\d){5,}/g;
  function idLike(t, afterSlash) {
    return /\d/.test(t) || /[A-Z]{2}/.test(t) || (t.match(/[A-Z]/g) || []).length >= 4 || /^[a-z]{20,}$/.test(t)
      || ((t.length >= 24 || afterSlash) && !/^[a-z]+(?:-[a-z]+)+$/.test(t));
  }
  function codeName(inner) {
    return /^[A-Za-z_$][\w$.-]{0,39}$/.test(inner) && (inner.length === 1 || /^[a-z_$]/.test(inner) || /[A-Z0-9_$.]/.test(inner.slice(1)));
  }
  function urlPart(u) {
    var m = /^([a-z][a-z0-9+.-]*):\/\/([^\/?#]*)([^?#]*)/i.exec(String(u));
    if (!m) return '<url>';
    if (m[1].toLowerCase() === 'blob') return '<blob>';
    if (!ownHost || m[2].toLowerCase() !== ownHost) return '<url>';
    return m[3] || '/';
  }
  function scrub(s, max) {
    var t = String(s == null ? '' : s).slice(0, 4000);
    t = t.replace(CC_RE, ' ').replace(CF_RE, '');
    t = t.replace(BLOB_RE, '<blob>');
    t = t.replace(DATA_RE, '<data>');
    t = t.replace(URL_RE, function (u) { return urlPart(u); });
    t = t.replace(EMAIL_RE, '<email>');
    t = t.replace(/"[^"\n]{0,400}"|“[^”\n]{0,400}”|`[^`\n]{0,400}`/g, '"<str>"');
    t = t.replace(SQUOTE_RE, function (all, pre, inner) { return codeName(inner) ? all : pre + "'<str>'"; });
    t = t.replace(JWT_RE, '<token>');
    t = t.replace(TOKEN_RE, function (tok, at, all) { return idLike(tok, all.charAt(at - 1) === '/') ? '<id>' : tok; });
    t = t.replace(SEG_RE, function (all, seg) { return /\d/.test(seg) ? '/<id>' : all; });
    t = t.replace(DIGITS_RE, '<n>');
    t = t.replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    return t.slice(0, max || MSG).replace(/\s+$/, '');
  }
  function fileOf(u) {
    var s = String(u || '').replace(/^\s+|\s+$/g, '');
    if (!s) return '';
    if (/^<(other|native|blob|url)>$/.test(s)) return s.replace('<url>', '<other>');
    if (/^\[?native code\]?$/i.test(s)) return '<native>';
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s.charAt(0) === '/' ? scrub(s, 120) : '<other>';
    var p = urlPart(s);
    return p === '<url>' ? '<other>' : scrub(p, 120);
  }
  function int(v) { var n = Number(v); return n === Math.floor(n) && n >= 0 && n <= 1e7 ? n : 0; }
  function frames(stack) {
    var out = [], lines = String(stack || '').split('\n');
    for (var i = 0; i < lines.length && out.length < FRAMES; i++) {
      var line = lines[i].replace(/^\s+|\s+$/g, '');
      var m = /^at\s+(?:(.*?)\s+\()?(.+?):(\d+):(\d+)\)?$/.exec(line) || /^(.*?)@(.+?):(\d+):(\d+)$/.exec(line);
      if (!m) continue;
      out.push({ fn: scrub(m[1] || '', 60), file: fileOf(m[2]), line: int(m[3]), col: int(m[4]) });
    }
    return out;
  }
  window.__cubbyCrashScrub = scrub;     // the parity test reads these two; nothing in the app calls them
  window.__cubbyCrashFrames = frames;

  /* ---- what the report says about where it happened ---- */
  function platform() {
    try { var C = window.Capacitor; if (C && C.isNativePlatform && C.isNativePlatform()) return C.getPlatform() === 'android' ? 'android' : 'ios'; } catch (e) {}
    try { if (window.navigator.standalone || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)) return 'pwa'; } catch (e) {}
    return 'web';
  }
  function signInShown() {
    try { var ov = document.getElementById('llAuthOv'); return !!(ov && !ov.querySelector('.ll-boot') && ov.querySelector('button, a[href]')); } catch (e) { return false; }
  }
  function route() {
    try {
      var s = window.__cubbyScreen;
      if (typeof s === 'string' && /^[a-z][a-z0-9_]{0,23}$/.test(s)) return s;
      if (signInShown()) return 'signin';
      return booted || ('__cubbyScreen' in window) ? 'other' : 'boot';
    } catch (e) { return ''; }
  }
  /* The build actually running: the service worker cache it was served from (little-log-vNNN), as
     cubby-track.js learns it. v0 when there is no cache yet (a first visit). Asked once, at load. */
  var build = 'v0', buildKnown = false, waiting = [];
  try {
    if (window.caches && caches.keys) {
      caches.keys().then(function (ks) {
        for (var i = 0; i < ks.length; i++) { var m = /^little-log-v(\d{1,5})$/.exec(ks[i]); if (m) { build = 'v' + m[1]; break; } }
      }, function () {}).then(function () { buildKnown = true; flush(); });
      setTimeout(function () { buildKnown = true; flush(); }, 1500);
    } else buildKnown = true;
  } catch (e) { buildKnown = true; }

  function flush() {
    if (!buildKnown) return;
    var q = waiting; waiting = [];
    for (var i = 0; i < q.length; i++) { q[i].build = build; beacon(q[i]); }
    drain();
  }
  /* ---- kept while offline (see OFFLINE above); every touch of storage inside try ---- */
  var QKEY = 'cubby-crash-q', QMAX = 5;
  function offline() { try { return navigator.onLine === false; } catch (e) { return false; } }
  function kept() {
    try {
      var a = JSON.parse(localStorage.getItem(QKEY) || '[]'), out = [];
      if (!a || !a.length) return out;
      for (var i = 0; i < a.length; i++) if (a[i] && typeof a[i] === 'object' && a[i].v === 1) out.push(a[i]);
      return out.slice(-QMAX);
    } catch (e) { return []; }
  }
  function keepAll(a) {
    try { if (a.length) localStorage.setItem(QKEY, JSON.stringify(a.slice(-QMAX))); else localStorage.removeItem(QKEY); } catch (e) {}
  }
  function keep(r) { try { var a = kept(); a.push(r); keepAll(a); } catch (e) {} }
  function drain() {
    try {
      if (offline() || !live()) return;
      var a = kept();
      try { localStorage.removeItem(QKEY); } catch (e) {}
      for (var i = 0; i < a.length; i++) beacon(a[i]);
    } catch (e) {}
  }
  function beacon(r) {
    try {
      if (offline()) { keep(r); return; }
      var body = JSON.stringify(r);
      if (body.length > 4000) { r.stack = (r.stack || []).slice(0, 2); body = JSON.stringify(r); }
      if (navigator.sendBeacon && navigator.sendBeacon('/api/err', body)) return;
      if (window.fetch) fetch('/api/err', { method: 'POST', body: body, keepalive: true, credentials: 'same-origin' }).catch(function () { keep(r); });
      else keep(r);
    } catch (e) {}
  }
  try { window.addEventListener('online', drain); } catch (e) {}
  function report(kind, name, message, file, line, col, stack) {
    try {
      if (!live() || sent >= MAX) return;
      var st = frames(stack);
      var where = { file: fileOf(file), line: int(line), col: int(col) };
      if (!where.file && st.length) where = { file: st[0].file, line: st[0].line, col: st[0].col };
      var r = { v: 1, kind: kind, name: /^[A-Za-z][\w$]{0,40}$/.test(String(name || '')) ? String(name) : 'Error',
        message: scrub(message, MSG), where: where, stack: st, build: build, platform: platform(), route: route() };
      if (!r.message && !where.file) return;
      var sig = [r.kind, r.name, r.message, where.file, (st[0] && st[0].fn) || ('L' + where.line)].join('|');
      if (seen[sig]) return;
      seen[sig] = 1; sent++;
      if (buildKnown) beacon(r); else waiting.push(r);
    } catch (e) {}
  }

  window.addEventListener('error', function (e) {
    try {
      var t = e && e.target;
      if (t && t !== window && t.tagName === 'SCRIPT') {
        report('resource', 'ScriptLoadError', 'a script did not load', t.src || '', 0, 0, '');
        return;
      }
      if (!e || (e.message === 'Script error.' && !e.filename)) return;   // cross-origin: nothing to say
      var er = e.error;
      report('error', (er && er.name) || 'Error', (er && er.message) || e.message, e.filename, e.lineno, e.colno, er && er.stack);
    } catch (x) {}
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    try {
      var r = e && e.reason;
      if (r && typeof r === 'object' && ('message' in r || 'stack' in r)) report('rejection', r.name || 'Error', r.message, '', 0, 0, r.stack);
      else report('rejection', 'UnhandledRejection', typeof r === 'string' ? r : '<' + (r === null ? 'null' : typeof r) + '>', '', 0, 0, '');
    } catch (x) {}
  });

  /* ---- the boot watchdog ----
     The app has reached its first screen when render() has finished once (it sets window.__cubbyScreen)
     or the sign-in screen is up. If neither has happened after BOOT_MS of VISIBLE time, it says so once,
     with what had loaded by then (a fixed set of yes/no flags: the Firebase SDK, every script run (the
     page's DOMContentLoaded), the loader showing, the browser online), so a dead "Loading the app..." screen is a
     report instead of silence. A page opened in a background tab is not a failed boot: the clock restarts
     when it comes to the front. The connection card at that moment is reported apart (BootConnCard). */
  function rendered() { return ('__cubbyScreen' in window) || signInShown(); }
  function watch() {
    var ms = Number(window.__cubbyCrashBootMs) > 0 ? Number(window.__cubbyCrashBootMs) : BOOT_MS;
    setTimeout(function () {
      try {
        if (rendered()) { booted = true; return; }
        if (document.hidden) {
          var again = function () { if (!document.hidden) { document.removeEventListener('visibilitychange', again); watch(); } };
          document.addEventListener('visibilitychange', again);
          return;
        }
        var yn = function (b) { return b ? 'yes' : 'no'; };
        var conn = !!document.querySelector('.conn-card');
        var flags = 'sdk ' + yn(typeof window.firebase !== 'undefined') + ', scripts ' + yn(parsed)
          + ', loader ' + yn(!!document.querySelector('#llAuthOv .ll-boot')) + ', online ' + yn(navigator.onLine !== false);
        report('boot', conn ? 'BootConnCard' : 'BootTimeout', (conn ? 'the connection card' : 'no first screen') + ' after ' + Math.round(ms / 1000) + ' s (' + flags + ')', '', 0, 0, '');
      } catch (e) {}
    }, ms);
  }
  watch();
})();
