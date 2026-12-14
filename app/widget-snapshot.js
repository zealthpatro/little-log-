/* Home-screen widgets: the snapshot the app hands the native widget and the press-and-hold shortcuts (plan 1
   Task 8; roadmap 2.2 and 2.5; spec 6.6 and 6.10). Pure: no DOM, no storage, no clock of its own. index.html builds
   the ctx (widgetSnapshotCtx), decides when to write (exportWidgetSnapshot) and wipes (widgetWipe); this file only
   says WHAT is written. It reads the rules from window.CubbySince (app/since-rules.js, generated).

   The snapshot carries typed fields only. A baby's display name and a circle label are its only free text: no Pro
   field, photo, illness detail, mood, note or medicine, ever, and `pregnancy` is always null (F4). */
(function (root) {
  'use strict';
  function since() { return root.CubbySince || {}; }
  function rule(k, d) { var R = since().RULES || {}; return typeof R[k] === 'number' ? R[k] : d; }

  /* The highest snapshot version both the web and the binary read, or null (write nothing). */
  function widgetVersion(web, binary) {
    if (!Array.isArray(web) || !Array.isArray(binary)) return null;
    var best = null;
    web.forEach(function (v) { if (typeof v === 'number' && binary.indexOf(v) >= 0 && (best === null || v > best)) best = v; });
    return best;
  }

  /* Who logged it, as a circle label ("Last feed · Dad", F7): the relationship (memberInfo, then a member who
     left), else the first word of the name. null for no author, 'local' or the viewer's own entry; null for an
     empty label or one holding an @ (an email never reaches a home screen). Over byMax code points: its first
     word when that fits, else the first byMax code points, cut on whole code points (Review Focus 3).
     P5 moves this body into since-rules.mjs as byLabel (contract note 17), so it is a function of its four
     arguments only. */
  function widgetByLabel(authorId, viewerUid, memberInfo, formerMemberInfo) {
    if (!authorId || authorId === 'local' || authorId === viewerUid) return null;
    var a = (memberInfo && memberInfo[authorId]) || {}, f = (formerMemberInfo && formerMemberInfo[authorId]) || {};
    var str = function (v) { return typeof v === 'string' ? v.trim() : ''; };
    var t = str(a.relationship) || str(f.relationship) || (str(a.name) || str(f.name)).split(/\s+/)[0] || '';
    if (!t || t.indexOf('@') >= 0) return null;
    var max = rule('byMax', 12), cps = Array.from(t);
    if (cps.length <= max) return t;
    var w = Array.from(t.split(/\s+/)[0]);
    return (w.length <= max ? w : cps.slice(0, max)).join('');
  }

  /* The press-and-hold list (spec 6.10): QUICK_ACTIONS keys the widget places as a shortcut and the binary can draw.
     Stage rules (the pregnancy lane, folded in): an expecting or trying household (stage 'pregnancy') gets none, never
     "Log a feed" for a baby who is not here and nothing that names her pregnancy; no babies, none. A loss beside a
     living child keeps that child's list (F3): nothing here reads the holding. Baby and child alike: Feed, Sleep,
     Nappy, and only keys with an approved long label (CubbySince.SHORTCUT_KEYS, generated from the shortcut.<key>
     strings: Log a feed, Log sleep, Log a nappy) that the binary can draw. Her own pick waits for the UXR study (CEO,
     29 Nov, TestFlight 49.1). At most shortcutsMax. */
  function widgetShortcuts(ctx) {
    if (!ctx || ctx.stage === 'pregnancy') return [];
    var babies = ctx.state && ctx.state.babies;
    if (!Array.isArray(babies) || !babies.length) return [];
    var bin = ctx.binary && Array.isArray(ctx.binary.shortcuts) ? ctx.binary.shortcuts : [];
    var allowed = (ctx.quickActions || []).filter(function (q) {
      return q && q.widget && Array.isArray(q.widget.places) && q.widget.places.indexOf('shortcut') >= 0 && bin.indexOf(q.k) >= 0;
    }).map(function (q) { return q.k; });
    var approved = Array.isArray(since().SHORTCUT_KEYS) ? since().SHORTCUT_KEYS : [];
    var ok = function (k) { return allowed.indexOf(k) >= 0 && approved.indexOf(k) >= 0; };
    var out = [];
    ['feed', 'sleep', 'diaper'].forEach(function (k) { if (ok(k)) out.push(k); });
    return out.slice(0, rule('shortcutsMax', 3));
  }

  /* The small widget's buttons (spec 6.1, 6.3): every QUICK_ACTIONS key placed 'small'. The widget draws only the
     parent's picks among these, so it never offers what the app did not name. No babies, none. The buttons are the
     active baby's: unlike the press-and-hold list they do not follow the screen she is viewing. */
  function widgetButtons(ctx) {
    var babies = ctx && ctx.state && ctx.state.babies;
    if (!Array.isArray(babies) || !babies.length) return [];
    return (ctx.quickActions || []).filter(function (q) {
      return q && q.widget && Array.isArray(q.widget.places) && q.widget.places.indexOf('small') >= 0;
    }).map(function (q) { return q.k; });
  }

  /* The AppSnapshot (roadmap 2.5), keys in the contract's order, or null: write nothing (no user, no household
     booted, a binary that shares no version, or never live this session, so the glass keeps the last session's). */
  function buildWidgetSnapshot(ctx) {
    if (!ctx || !ctx.userLoaded || !ctx.binary) return null;
    var S = since();
    var v = widgetVersion(S.SNAPSHOT_VERSIONS, ctx.binary.snapshot);
    if (v === null) return null;
    if (!ctx.live && !ctx.liveAt) return null;
    var st = ctx.state || {};
    var list = Array.isArray(st.babies) ? st.babies : [];
    var label = function (a) { return widgetByLabel(a, ctx.viewerUid, ctx.memberInfo, ctx.formerMemberInfo); };
    var babies = list.map(function (b) {
      var sb = S.snapshotBaby({ baby: b, events: st.events || [], illnesses: st.illnesses || [], nap: (ctx.naps && ctx.naps[b.id]) || null, now: ctx.now, label: label });
      // No month day on glass during her loss holding, even beside a living child (F10, contract note 18g).
      if (ctx.lossHolding) sb.moments = [];
      return sb;
    });
    return {
      v: v,
      state: babies.length ? 'ok' : 'quiet',
      at: ctx.live ? ctx.now : ctx.liveAt,
      twins: !!S.isTwins(list),
      lockScreen: { hide: !!ctx.lockHide },
      activeBabyId: babies.length ? (st.activeBabyId || null) : null,
      shortcuts: widgetShortcuts(ctx),
      buttons: widgetButtons(ctx),
      pregnancy: null,
      babies: babies,
    };
  }

  /* What the glass shows after a sign-out, a deletion or a lost family: nothing of anyone's. */
  function buildSignedOutSnapshot(v, now) {
    return { v: v, state: 'signedOut', at: now, twins: false, lockScreen: { hide: false }, activeBabyId: null, shortcuts: [], buttons: [], pregnancy: null, babies: [] };
  }

  /* The owner tag the binary requires with every family write (state ok or quiet): "o1." then 16 lowercase hex
     digits, stable for one account and never the raw uid. It is a tag to tell one account's glass from the next
     account's, not a secret: two independent 32-bit FNV-1a hashes of a salted uid, joined. The binary's rule is
     WidgetStore.isOwnerTag (native-ios/Shared/WidgetStore.swift); test/widget-native-contract.test.js holds the two
     together. null for no uid, so a write without a signed-in account cannot carry one. */
  function widgetOwnerTag(uid) {
    if (typeof uid !== 'string' || !uid) return null;
    var s = 'cubby.widget.owner.v1:' + uid, bytes = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) { var d = s.charCodeAt(i + 1); if (d >= 0xdc00 && d <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; } }
      if (c < 0x80) bytes.push(c);
      else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    var fnv = function (seed) {
      var h = seed >>> 0;
      for (var j = 0; j < bytes.length; j++) { h ^= bytes[j]; h = Math.imul(h, 16777619) >>> 0; }
      return ('00000000' + h.toString(16)).slice(-8);
    };
    return 'o1.' + fnv(0x811c9dc5) + fnv(0x01000193 ^ 0x9e3779b9);
  }

  var api = { widgetOwnerTag: widgetOwnerTag, buildWidgetSnapshot: buildWidgetSnapshot, widgetShortcuts: widgetShortcuts, widgetButtons: widgetButtons, widgetByLabel: widgetByLabel, widgetVersion: widgetVersion, buildSignedOutSnapshot: buildSignedOutSnapshot };
  root.CubbyWidgetSnapshot = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
