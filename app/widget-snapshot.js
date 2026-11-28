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
     living child keeps that child's list (F3): nothing here reads the holding. Baby: Feed, Sleep, Nappy, then the
     first of her own pick not already in. Child: her pick (QUICK_DEFAULTS.child, contract note 8). At most
     shortcutsMax. */
  function widgetShortcuts(ctx) {
    if (!ctx || ctx.stage === 'pregnancy') return [];
    var babies = ctx.state && ctx.state.babies;
    if (!Array.isArray(babies) || !babies.length) return [];
    var bin = ctx.binary && Array.isArray(ctx.binary.shortcuts) ? ctx.binary.shortcuts : [];
    var allowed = (ctx.quickActions || []).filter(function (q) {
      return q && q.widget && Array.isArray(q.widget.places) && q.widget.places.indexOf('shortcut') >= 0 && bin.indexOf(q.k) >= 0;
    }).map(function (q) { return q.k; });
    var ok = function (k) { return allowed.indexOf(k) >= 0; };
    var chosen = Array.isArray(ctx.chosen) ? ctx.chosen : [];
    var out = [];
    if (ctx.stage === 'child') chosen.forEach(function (k) { if (ok(k) && out.indexOf(k) < 0) out.push(k); });
    else {
      ['feed', 'sleep', 'diaper'].forEach(function (k) { if (ok(k)) out.push(k); });
      for (var i = 0; i < chosen.length; i++) { if (ok(chosen[i]) && out.indexOf(chosen[i]) < 0) { out.push(chosen[i]); break; } }
    }
    return out.slice(0, rule('shortcutsMax', 4));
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
      pregnancy: null,
      babies: babies,
    };
  }

  /* What the glass shows after a sign-out, a deletion or a lost family: nothing of anyone's. */
  function buildSignedOutSnapshot(v, now) {
    return { v: v, state: 'signedOut', at: now, twins: false, lockScreen: { hide: false }, activeBabyId: null, shortcuts: [], pregnancy: null, babies: [] };
  }

  var api = { buildWidgetSnapshot: buildWidgetSnapshot, widgetShortcuts: widgetShortcuts, widgetByLabel: widgetByLabel, widgetVersion: widgetVersion, buildSignedOutSnapshot: buildSignedOutSnapshot };
  root.CubbyWidgetSnapshot = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
