/* Cubby: the first open, as a story (founder, 6 Dec 2026; "is nice, let's keep that", 24 Dec 2026).
 *
 * Full screen, one idea a screen, a painted scene behind each. The parent sets the pace: nothing moves on
 * by itself, there are no tap zones, and only a button moves the story. A progress strip, a back arrow and
 * a privacy line on every screen. Canvas: https://claude.ai/artifact/Edy9HK43yZpaVPz4FG1Ejn
 *
 * It asks the same five decisions the sheets asked (stage, the baby, the first log, who you are, the
 * invite), and it writes them through the same doors: the baby record is made by makeBabyRecord (the one
 * saveBaby uses), a pregnancy by savePregnancy, trying by savePlanning, a nappy by addEvent, who you are by
 * LL.saveIdentity (the same memberInfo field paths the identity modal writes), the invite by openFamily.
 * Feeding is the baby's own feedType field, which the food sheet already sets; nothing new is stored.
 *
 * The frame is fixed in code; config/app may word it and switch optional steps off (layout.onboarding,
 * validated by cubbyLayoutClean), and rollout.onboardingStory = 'off' hands the first open back to the
 * sheets without a deploy. First-party only: the four onboarding.step_reached counts the sheets sent,
 * no session replay, no streaks, no third-party anything.
 *
 * Replay (Settings > See the welcome again) draws the same screens with Next in place of every choice and
 * writes nothing: no record, no identity, no invite, no count. test/onboard-story.test.js holds all of it.
 */
(function () {
  'use strict';
  var ART = 'onboard-art/';
  var BG = {
    welcome: 'bg-welcome', who: 'bg-who', firstlog: 'bg-firstlog', you: 'bg-you', invite: 'bg-invite',
    expecting: 'bg-expecting', trying: 'bg-trying', loss: 'bg-loss', morning: 'bg-morning',
    privacy: 'bg-privacy', night: 'bg-night'
  };
  var esc = function (s) { return (typeof escapeHtml === 'function') ? escapeHtml(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
  var reduce = function () { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
  var count = function (step, stage) { if (ctx && ctx.mode === 'live') { try { window.cubbyStep && window.cubbyStep('onboarding.step_reached', { step: step, stage: stage }); } catch (e) {} } };

  /* ---------- icons (stroke, aria-hidden) ---------- */
  var SV = function (d, w) { return '<svg width="' + (w || 22) + '" height="' + (w || 22) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
  var IC = {
    back: SV('<path d="M15 5l-7 7 7 7"/>'),
    close: SV('<path d="M6 6l12 12M18 6L6 18"/>'),
    lock: SV('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', 14),
    tick: SV('<path d="M5 13l4 4L19 7"/>', 16),
    feed: SV('<path d="M9 3h6M10 3v3l-2 3v11a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V9l-2-3V3M8 13h8"/>'),
    sleep: SV('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>'),
    nappy: SV('<path d="M4 8h16l-2 8a4 4 0 0 1-4 3h-4a4 4 0 0 1-4-3z"/>'),
    heart: SV('<path d="M12 21s-7-4.6-9.5-9C1 9 2.5 5.5 6 5.5c2 0 3.2 1.2 4 2.3.8-1.1 2-2.3 4-2.3 3.5 0 5 3.5 3.5 6.5C19 16.4 12 21 12 21z"/>'),
    people: SV('<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.5"/><path d="M15.5 14.2A5 5 0 0 1 21 19"/>'),
    eye: SV('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
    shield: SV('<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>'),
    trash: SV('<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>'),
    note: SV('<path d="M4 4h16v12l-4 4H4Z"/><path d="M14 20v-4h4"/>'),
    moon: SV('<path d="M12 3a6.4 6.4 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'),
    bell: SV('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>'),
    share: SV('<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>', 18),
    plus: SV('<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/>', 18),
    leaf: SV('<path d="M5 19c9 0 14-6 14-14-8 0-14 5-14 14z"/><path d="M5 19l7-7"/>')
  };

  /* ---------- copy: the compiled words, which config may override per step ---------- */
  function cfg() {
    try { return (typeof layoutFor === 'function' && layoutFor('onboarding')) || null; } catch (e) { return null; }
  }
  function words(id, k, fallback) {
    var c = cfg(), s = c && c.steps && c.steps[id];
    var v = (s && typeof s[k] === 'string') ? s[k] : fallback;
    v = String(v); return v.replace(/^\{baby\}/, BabyName()).replace(/\{baby\}/g, babyName());
  }
  function skipped(id) { var c = cfg(); return !!(c && c.skip && c.skip.indexOf(id) >= 0); }

  /* ---------- state of one run ---------- */
  var ctx = null, root = null, busy = false;
  function babyName() {
    if (!ctx) return 'your baby';
    if (ctx.mode === 'replay') { var b = activeOrFirst(); return (b && b.name) || 'your baby'; }
    var n = (ctx.d.babies[0] || '').trim();
    return n || 'your baby';
  }
  function BabyName() { var n = babyName(); return n.charAt(0).toUpperCase() + n.slice(1); }
  function babyNames() {
    var list = (ctx.mode === 'replay') ? (state.babies || []).map(function (b) { return b.name; }) : ctx.d.babies.map(function (s) { return (s || '').trim(); }).filter(Boolean);
    if (!list.length) return 'your baby';
    if (list.length === 1) return list[0];
    return list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
  }
  function activeOrFirst() { try { return activeBaby() || (state.babies || [])[0] || null; } catch (e) { return null; } }
  function theme() { try { return document.documentElement.getAttribute('data-theme') === 'night'; } catch (e) { return false; } }

  /* ---------- the steps ---------- */
  var FEED_TYPES = [['breast', 'Breast'], ['formula', 'Bottle'], ['combo', 'Both'], ['', 'Not sure yet']];
  var RELS_OWNER = ['Mum', 'Dad', 'Parent', 'Grandparent'];
  var RELS_JOIN = ['Mum', 'Dad', 'Grandparent', 'Nanny'];
  var PRIV_FAMILY = 'Private to your family. Only you and the people you invite can see this, and we never sell it.';
  var PRIV_YOU = 'Private to you. Only the people you invite can see it.';
  var PRIV_SHORT = 'Private to your family. We never sell it.';

  function chip(name, val, label, on, cls) {
    return '<button type="button" class="obs-chip' + (cls ? ' ' + cls : '') + (on ? ' on' : '') + '" data-obs-pick="' + esc(name) + '" data-v="' + esc(val) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(label) + '</button>';
  }
  function field(id, label, value, ph, extra) {
    return '<label class="obs-lbl" for="' + id + '">' + esc(label) + '</label><input class="obs-in" id="' + id + '" value="' + esc(value || '') + '" placeholder="' + esc(ph || '') + '" autocomplete="off" maxlength="40"' + (extra || '') + '>';
  }
  function rowBtn(act, icon, tint, title, sub) {
    return '<button type="button" class="obs-row" data-obs-act="' + act + '"><span class="obs-ic" style="background:var(--' + tint + '-soft);color:var(--' + tint + ')">' + icon + '</span><span class="obs-rt"><b>' + esc(title) + '</b><span>' + esc(sub) + '</span></span></button>';
  }
  function rowInfo(icon, tint, title, sub) {
    return '<div class="obs-row obs-info"><span class="obs-ic" style="background:var(--' + tint + '-soft);color:var(--' + tint + ')">' + icon + '</span><span class="obs-rt"><b>' + esc(title) + '</b><span>' + esc(sub) + '</span></span></div>';
  }
  function li(icon, tint, text) {
    return '<div class="obs-li"><span style="background:var(--' + tint + '-soft);color:var(--' + tint + ')">' + icon + '</span><span>' + esc(text) + '</span></div>';
  }
  function today(off) { var d = new Date(Date.now() - (off || 0) * 86400000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function fmtDay(ms) { try { return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }); } catch (e) { return ''; } }
  function fmtShort(ms) { try { return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long' }); } catch (e) { return ''; } }

  var STEPS = {
    /* ---- the start ---- */
    stage: {
      art: 'welcome', seg: true, back: false,
      title: function () { return words('stage', 'title', 'Hello, and welcome to Cubby'); },
      sub: function () { return words('stage', 'sub', 'Where are you right now? Cubby sets itself up around it.'); },
      body: function () {
        var c = function (k, dot, t, s) { return '<button type="button" class="obs-choice" data-obs-act="stage:' + k + '"><span class="obs-dot" style="background:var(--' + dot + '-soft)"></span><span class="obs-rt"><b>' + esc(t) + '</b><span>' + esc(s) + '</span></span></button>'; };
        return '<div class="obs-stack">' + c('baby', 'feed', "Our baby's here", 'Feeds, sleep, nappies, health') + c('expecting', 'preg', "We're expecting", 'Your weeks, appointments, the plan') + c('planning', 'sleep', 'Trying for a baby', 'Your cycle, privately') + '</div>'
          + '<button type="button" class="obs-q" data-obs-act="stage:else">Something else</button>';
      },
      privacy: function () { return 'Private to your family. No ads, and we never sell your data.'; },
      foot: true
    },
    /* ---- a baby ---- */
    who: {
      art: 'who', seg: true,
      title: function () { return words('who', 'title', 'Who are we looking after?'); },
      sub: function () { return words('who', 'sub', ''); },
      body: function () {
        var d = ctx.d, rep = ctx.mode === 'replay', b = activeOrFirst();
        var names = rep ? (state.babies || []).map(function (x) { return x.name; }) : d.babies;
        if (!names.length) names = [''];
        var h = '';
        names.forEach(function (n, i) {
          var lab = names.length > 1 ? (['First baby', 'Second baby', 'Third baby', 'Fourth baby'][i] || 'Baby') : 'Their name';
          h += field('obsName' + i, lab, n, i ? '' : "Baby's name", rep ? ' readonly' : ' data-obs-name="' + i + '"');
        });
        if (!rep && names.length > 1 && names.length < 4) h += '<button type="button" class="obs-link" data-obs-act="addbaby">' + IC.plus + 'Add another baby</button>';
        var born = rep ? '' : d.born;
        h += '<span class="obs-lbl">Born</span><div class="obs-g3">' + chip('born', '0', 'Today', born === '0') + chip('born', '1', 'Yesterday', born === '1') + chip('born', 'x', 'Earlier', born === 'x') + '</div>';
        h += '<div class="obs-born-pick"' + (born === 'x' ? '' : ' hidden') + '>' + (typeof datePicker === 'function' ? datePicker('obsBorn', d.bornDate || '', { max: Date.now(), empty: true }) : '') + '</div>';
        var cc = rep ? ((b && b.country) || 'who') : d.country;
        var cname = (typeof vaxCountryName === 'function') ? vaxCountryName(cc) : cc;
        h += '<p class="obs-note obs-cc">Vaccines follow the ' + esc(cname) + ' schedule. ' + (rep ? '' : '<button type="button" class="obs-inl" data-obs-act="country">Change</button>') + '</p>';
        if (!rep) h += '<div class="obs-cc-pick" hidden>' + (typeof searchPickerHtml === 'function' && typeof vaxCountryList === 'function' ? searchPickerHtml('obsCountry', vaxCountryList(), cc, 'Search your country') : '') + '</div>';
        if (!rep && names.length === 1) h += '<button type="button" class="obs-link" data-obs-act="twins">Twins? Add both now.</button>';
        return h;
      },
      privacy: function () { return PRIV_FAMILY; },
      primary: function () { return 'Continue'; },
      go: function () {
        var d = ctx.d;
        readNames();
        if (!d.babies[0] || !d.babies[0].trim()) return say('Give them a name first');
        if (!bornValue()) return say('When were they born?');
        // feeding left out by config/app: who is the last of the two, so the babies are saved here
        if (steps().indexOf('feeding') < 0) return commitBabies();
        return true;
      }
    },
    feeding: {
      art: 'morning', seg: true, optional: true,
      title: function () {
        var many = (ctx.mode === 'live' ? ctx.d.babies.filter(function (x) { return (x || '').trim(); }).length : (state.babies || []).length) > 1;
        return words('feeding', 'title', (many ? 'How are ' : 'How is ') + babyNames() + ' fed?');
      },
      sub: function () { return words('feeding', 'sub', 'Your quick log starts with this. Change it any time.'); },
      body: function () {
        var cur = ctx.mode === 'replay' ? (((activeOrFirst() || {}).feedType) || '') : ctx.d.feed;
        return '<div class="obs-g2">' + FEED_TYPES.map(function (f) { return chip('feed', f[0], f[1], ctx.mode === 'live' && ctx.d.feedPicked && cur === f[0], 'tall'); }).join('') + '</div>';
      },
      privacy: function () { return PRIV_SHORT; },
      primary: function () { return 'Continue'; },
      go: function () { return commitBabies(); }
    },
    firstlog: {
      art: 'firstlog', seg: true,
      enter: function () { count('first_log_offered', 'baby'); },
      title: function () { return words('firstlog', 'title', BabyName() + ' is all set up'); },
      sub: function () { return words('firstlog', 'sub', 'What did ' + babyName() + ' do last? Two taps, and today starts here.'); },
      body: function () {
        var t = function (k, icon, tint, b, s) { return '<button type="button" class="obs-tile" data-obs-act="log:' + k + '"><span class="obs-ic" style="background:var(--' + tint + '-soft);color:var(--' + tint + ')">' + icon + '</span><b>' + esc(b) + '</b><span>' + esc(s) + '</span></button>'; };
        var h = '<div class="obs-g2">' + t('feed', IC.feed, 'feed', 'Feed', 'Breast, bottle, solids') + t('sleep', IC.sleep, 'sleep', 'Sleep', 'Asleep now, or a nap') + t('diaper', IC.nappy, 'diaper', 'Nappy', 'Wet, dirty, both')
          + '<button type="button" class="obs-tile obs-none" data-obs-act="log:none"><b>Nothing yet</b><span>Look around first</span></button></div>';
        if (ctx.d.nappyOpen) h += '<div class="obs-g3 obs-nk" role="group" aria-label="What kind of nappy">' + chip('nappy', 'wet', 'Wet', false) + chip('nappy', 'dirty', 'Dirty', false) + chip('nappy', 'both', 'Both', false) + '</div><p class="obs-note" style="text-align:center">Just now. You can change the time after.</p>';
        return h;
      },
      privacy: function () { return PRIV_SHORT; }
    },
    you: {
      art: 'you', seg: true,
      title: function () {
        var who = ctx.path === 'baby' ? babyName() : '';
        return words('you', 'title', who ? 'And who are you to ' + who + '?' : 'And who are you?');
      },
      sub: function () { return words('you', 'sub', ctx.path === 'baby' ? "We'll greet you by name, and the family sees it next to what you log." : "We'll greet you by name, and anyone you invite sees it next to what you log."); },
      lead: function () { return ctx.d.logged ? ctx.d.logged : ''; },
      body: function () { return youBody(RELS_OWNER); },
      privacy: function () { return PRIV_SHORT; },
      primary: function () { return 'Continue'; },
      go: function () { return saveWho(); }
    },
    /* The honest setting-up screen. When the server has not answered, it says so instead (board E1). */
    settingup: {
      art: function () { return ctx.offline ? 'who' : 'morning'; }, seg: false, optional: true, back: false,
      /* A long wait says only what is true: 'phone' is offline with the phone's own store on (LL.fsPersist), so
         the details really are on this phone; 'slow' is anything else (online and slow, or no store). */
      title: function () { return ctx.offline === 'phone' ? "You're offline" : ctx.offline ? 'Still saving' : words('settingup', 'title', 'Setting up ' + babyName() + "'s Cubby"); },
      sub: function () { return ctx.offline === 'phone' ? BabyName() + "'s details are saved on this phone and will sync when you're back." : ctx.offline ? 'This is taking a little longer than usual. Keep Cubby open and it will carry on.' : words('settingup', 'sub', "Each one ticks in when it's really done, not before."); },
      body: function () { return ctx.offline === 'phone' ? '<div class="obs-card obs-li-wrap">' + li(IC.moon, 'sleep', "We'll keep trying quietly in the background.") + '</div>' : ctx.offline ? '' : setupBody(); },
      enter: function () { runSetup(); },
      privacy: function () { return PRIV_SHORT; },
      primary: function () { return ctx.offline ? 'Keep going' : 'Continue'; },
      second: function () { return ctx.offline ? [['retry', 'Try again now']] : []; },
      go: function () { ctx.offline = false; ctx.run = (ctx.run || 0) + 1; return true; }
    },
    invite: {
      art: 'invite', seg: false,
      enter: function () { count('invite_offered', funnelStageSafe()); },
      title: function () {
        if (ctx.path === 'expecting') return words('invite', 'title', 'Nobody sees this until you say so');
        if (ctx.path === 'trying') return words('invite', 'title', 'Doing this together?');
        return words('invite', 'title', 'Get home, and the day is already there');
      },
      sub: function () {
        if (ctx.path === 'expecting') return words('invite', 'sub', "Want your partner along for the weeks and the appointments? Invite them when you're ready.");
        if (ctx.path === 'trying') return words('invite', 'sub', "Invite your partner and Cubby gives them small ways to help. They don't see your cycle details unless you share them.");
        var many = (state.babies || []).length > 1;
        return words('invite', 'sub', 'Invite whoever else has ' + (many ? 'them' : babyName()) + ', and what they log shows up here with their name on it.');
      },
      body: function () {
        if (ctx.path === 'expecting') return '<div class="obs-card obs-li-wrap">' + li(IC.note, 'preg', 'Your notes and symptoms stay yours unless you share them.') + li(IC.shield, 'sleep', 'No ads, and we never sell your data.') + '</div>';
        if (ctx.path === 'trying') return '';
        var h = '';
        var poster = (ctx.mode === 'live' && typeof posterOfferRow === 'function') ? posterOfferRow() : '';
        if (poster || ctx.mode === 'replay') h += rowBtn('poster', IC.heart, 'star', BabyName() + "'s birth poster", 'Made from ' + babyName() + "'s name and birthday");
        var vs = (typeof vaxPlanSub === 'function' && activeOrFirst()) ? vaxPlanSub(activeOrFirst()) : '';
        if (vs) h += rowInfo(IC.shield, 'sleep', 'Vaccine plan', vs + '. It waits for you in Health.');
        return h ? '<div class="obs-stack obs-rows">' + h + '</div>' : '';
      },
      privacy: function () { return ctx.path === 'trying' ? 'Private to you. No ads, and we never sell your data.' : PRIV_SHORT; },
      primary: function () { return ctx.d.invited ? 'Continue' : (ctx.path === 'baby' ? 'Invite someone' : 'Invite your partner'); },
      second: function () { return ctx.d.invited ? [] : [['later', 'Maybe later']]; },
      go: function () {
        if (ctx.d.invited) return true;
        ctx.d.invited = true;
        try { window.openFamily && window.openFamily('invite', 'onboarding'); } catch (e) {}
        paint(0);
        return false;
      }
    },
    install: {
      art: 'welcome', seg: false, optional: true,
      when: function () { return typeof canShowInstall === 'function' && canShowInstall() && !(typeof isNativeApp === 'function' && isNativeApp()); },
      title: function () { return words('install', 'title', 'Keep Cubby one tap away'); },
      sub: function () { return words('install', 'sub', 'Add it to your home screen and it opens like any other app. No store needed.'); },
      body: function () {
        var ios = typeof isIOSDevice === 'function' && isIOSDevice();
        if (!ios) return '';
        var n = function (i, t, icon) { return '<div class="obs-num"><span>' + i + '</span><span>' + esc(t) + (icon ? ' <span class="obs-ni">' + icon + '</span>' : '') + '</span></div>'; };
        return '<div class="obs-card obs-li-wrap">' + n(1, 'Tap Share', IC.share) + n(2, 'Choose Add to Home Screen', IC.plus) + n(3, 'Tap Add, and Cubby sits with your apps') + '</div>';
      },
      privacy: function () { return null; },
      primary: function () { return (typeof isIOSDevice === 'function' && isIOSDevice()) ? "I've added it" : 'Add to home screen'; },
      second: function () { return [['later', 'Not now']]; },
      go: function () {
        if (!(typeof isIOSDevice === 'function' && isIOSDevice())) { try { if (typeof openInstall === 'function') openInstall(); } catch (e) {} }
        return true;
      }
    },
    /* ---- expecting ---- */
    due: {
      art: 'expecting', seg: true,
      title: function () { return ctx.d.dueMode === 'lmp' ? words('due', 'titleLmp', 'When did your last period start?') : words('due', 'title', 'When is your baby due?'); },
      sub: function () { return ctx.d.dueMode === 'lmp' ? "We'll work out the due date from it." : words('due', 'sub', 'A guess is fine for now.'); },
      body: function () {
        var rep = ctx.mode === 'replay', p = state.pregnancy || {};
        var val = rep ? (p.dueDate ? new Date(p.dueDate).toISOString().slice(0, 10) : '') : ctx.d.dueDate;
        var h = '<span class="obs-lbl">' + (ctx.d.dueMode === 'lmp' ? 'First day of the last period' : 'Due date') + '</span>'
          + (typeof datePicker === 'function' ? datePicker('pgDate', val, ctx.d.dueMode === 'lmp' ? { max: Date.now(), empty: true } : { empty: true }) : '');
        if (!rep) h += ctx.d.dueMode === 'lmp'
          ? '<button type="button" class="obs-link" data-obs-act="duemode:due">I know my due date</button>'
          : '<button type="button" class="obs-link" data-obs-act="duemode:lmp">I don\'t know my due date</button><p class="obs-note">We\'ll work it out from the first day of your last period.</p>';
        var cc = rep ? (p.country || 'generic') : ctx.d.pcountry;
        h += '<span class="obs-lbl" style="margin-top:14px">Where you\'ll have your care</span>' + (rep ? '<p class="obs-note">' + esc(typeof pregCountryName === 'function' ? pregCountryName(cc) : cc) + '</p>' : (typeof countryPickerHtml === 'function' ? countryPickerHtml('pgCountry', cc) : ''));
        return h;
      },
      privacy: function () { return PRIV_YOU; },
      primary: function () { return 'Continue'; },
      go: function () { return commitPregnancy(); }
    },
    week: {
      art: 'expecting', seg: true,
      title: function () { var p = state.pregnancy || {}; return p.dueDate ? 'Due ' + fmtDay(p.dueDate) : 'Your weeks'; },
      body: function () {
        var p = state.pregnancy || {}; if (!p.dueDate) return '';
        var wk = (typeof pregWeek === 'function') ? pregWeek() : 1;
        var tri = wk < 14 ? 0 : (wk < 28 ? 1 : 2);
        var from = p.dueDate - 21 * 86400000, to = p.dueDate + 7 * 86400000;
        var seg = ['First', 'Second', 'Third'].map(function (t, i) { return '<span class="' + (i === tri ? 'on' : '') + '">' + (i === tri ? esc(t + ' trimester') : esc(t)) + '</span>'; }).join('');
        return '<p class="obs-big">Week ' + wk + ' today</p><p class="obs-sub">Most babies arrive between ' + esc(fmtShort(from)) + ' and ' + esc(fmtShort(to)) + '.</p><div class="obs-tri" aria-label="Trimester">' + seg + '</div>';
      },
      privacy: function () { return PRIV_YOU; },
      primary: function () { return 'Continue'; },
      go: function () { return true; }
    },
    plan: {
      art: 'expecting', seg: true, optional: true,
      when: function () { return typeof pregPlanSub === 'function' && !!pregPlanSub(); },
      title: function () { return words('plan', 'title', 'Your appointment plan is ready'); },
      sub: function () { return words('plan', 'sub', (typeof pregPlanSub === 'function' ? pregPlanSub() : '') + '.'); },
      body: function () {
        var ahead = (typeof pregApptsAhead === 'function') ? pregApptsAhead().slice(0, 3) : [];
        if (!ahead.length) return '';
        return '<span class="obs-lbl">Coming up</span><div class="obs-card obs-appts">' + ahead.map(function (a) { var x = a.a || a; return '<div><b>' + esc(x.title || 'Antenatal appointment') + '</b><span>Week ' + esc(String(x.week)) + '</span></div>'; }).join('') + '</div>';
      },
      privacy: function () { return PRIV_YOU; },
      primary: function () { return 'Continue'; },
      go: function () { return true; }
    },
    /* ---- trying ---- */
    cycle: {
      art: 'trying', seg: true,
      title: function () { return words('cycle', 'title', 'When did your last period start?'); },
      sub: function () { return words('cycle', 'sub', 'Roughly is fine.'); },
      body: function () {
        var rep = ctx.mode === 'replay', p = state.pregnancy || {};
        var val = rep ? (p.lmp ? new Date(p.lmp).toISOString().slice(0, 10) : '') : ctx.d.lmp;
        return '<span class="obs-lbl">First day</span>' + (typeof datePicker === 'function' ? datePicker('plLmp', ctx.d.lmpUnsure ? '' : val, { max: Date.now(), empty: true }) : '')
          + '<input type="hidden" id="plCycle" value="28"><input type="hidden" id="plSince" value="">'
          + '<div class="obs-g1">' + chip('unsure', '1', 'Not sure', ctx.d.lmpUnsure) + '</div>';
      },
      privacy: function () { return PRIV_YOU; },
      primary: function () { return 'Continue'; },
      go: function () { return commitTrying(); }
    },
    private: {
      art: 'trying', seg: true, optional: true,
      title: function () { return words('private', 'title', 'Your cycle stays yours'); },
      sub: function () { return words('private', 'sub', "If you invite a partner, they get ways to help. They don't see your cycle details unless you share them."); },
      body: function () { return '<div class="obs-card obs-li-wrap">' + li(IC.heart, 'preg', 'Your partner gets small, kind ways to help.') + li(IC.eye, 'sleep', "They don't see your dates, symptoms or tests unless you share them.") + li(IC.shield, 'diaper', 'You choose what to share, and can change it any time.') + '</div>'; },
      privacy: function () { return PRIV_YOU; },
      primary: function () { return 'Continue'; },
      go: function () { return true; }
    },
    /* ---- something else, loss-safe: no cub, no prompts ---- */
    gentle: {
      art: 'loss', seg: false,
      title: function () { return "However you got here, you're welcome."; },
      sub: function () { return "Cubby can be a quiet place, whatever you're carrying. Choose what fits."; },
      body: function () {
        var c = function (k, t, s) { return '<button type="button" class="obs-choice" data-obs-act="else:' + k + '"><span class="obs-rt"><b>' + esc(t) + '</b><span>' + esc(s) + '</span></span></button>'; };
        return '<div class="obs-stack">' + c('loss', 'We lost a baby', 'A gentle space, at your pace') + c('helping', "I'm helping someone", 'A friend, family, someone you care for') + c('looking', 'Just looking', 'Have a look around, nothing to set up') + '</div>';
      },
      privacy: function () { return 'Whatever you choose stays private to you.'; }
    },
    loss: {
      art: 'loss', seg: false,
      title: function () { return "We're so sorry."; },
      sub: function () { return 'Take all the time you need. Here is only what might help.'; },
      body: function () { return '<div class="obs-card obs-li-wrap">' + li(IC.leaf, 'diaper', 'A quiet page, just for you, with nothing to log') + li(IC.heart, 'preg', 'Who you can talk to, when you want it') + '</div><p class="obs-note">Nothing else unless you ask. No reminders, and no prompts to log.</p>'; },
      privacy: function () { return 'Private to you. Nobody else sees this space.'; },
      primary: function () { return 'Go to my quiet page'; },
      second: function () { return [['support', 'Read about support']]; },
      go: function () {
        if (ctx.mode === 'live') {
          /* The quiet state the app already keeps for a loss, per person (myLossHolding): no cub, no prompts. */
          try { if (!state.lossHolding) state.lossHolding = {}; if (!state.lossHolding.at) state.lossHolding[myUid()] = { at: Date.now() }; persist(); } catch (e) {}
          finish();
          return false;
        }
        return true;
      }
    },
    helping: {
      art: 'invite', seg: false,
      title: function () { return 'Ask them for an invite'; },
      sub: function () { return 'Cubby works best inside their family. When they invite you, you see the same day they do, with your name on what you log.'; },
      body: function () { return '<div class="obs-card obs-li-wrap">' + li(IC.people, 'feed', 'They open Settings, then Your profile and family, then Invite someone.') + li(IC.bell, 'sleep', 'The invite comes by email or as a link. Open it on this phone.') + '</div>'; },
      privacy: function () { return 'Private to your family. No ads, and we never sell your data.'; },
      primary: function () { return 'Set up my own instead'; },
      go: function () { jump('stage'); return false; }
    },
    looking: {
      art: 'welcome', seg: false,
      title: function () { return 'Look around whenever you like'; },
      sub: function () { return 'Nothing to set up. Our guides are free to read, and Cubby is here when a new chapter begins.'; },
      body: function () { return ''; },
      privacy: function () { return 'Private to you. No ads, and we never sell your data.'; },
      primary: function () { return 'Read the guides'; },
      second: function () { return [['tostage', 'Set up Cubby']]; },
      go: function () { try { window.open('/articles/', '_blank', 'noopener'); } catch (e) {} return false; }
    },
    /* ---- a joining partner ---- */
    join1: {
      art: 'invite', seg: true, back: false,
      title: function () { var n = (ctx.j.me || '').split(' ')[0]; return n ? "You're in, " + n : "You're in"; },
      sub: function () {
        var j = ctx.j;
        if (j.inviter && j.baby) return j.inviter + ' added you to ' + j.baby + "'s Cubby, the calm, private log you keep together.";
        if (j.inviter) return j.inviter + " added you to the family's Cubby, the calm, private log you keep together.";
        return "You've joined the family's Cubby, the calm, private log you keep together.";
      },
      body: function () {
        var j = ctx.j, whose = j.inviter ? j.inviter + "'s" : 'their';
        var h = '';
        if (j.baby) h += li(IC.feed, 'feed', j.baby + "'s day so far is already here: the last feed, sleep and nappy.");
        h += li(IC.people, 'sleep', 'What you log shows up on ' + whose + ' phone with your name on it.');
        /* Said to the person it constrains (firestore.rules: mood is the owner's alone, other health only by her sharedWith). */
        h += li(IC.shield, 'diaper', (j.inviter ? j.inviter + "'s" : 'Their') + ' own health notes stay private unless they choose to share them.');
        h += li(IC.lock, 'note', 'Only the family sees it. We never sell it.');
        return '<div class="obs-card obs-li-wrap">' + h + '</div>';
      },
      privacy: function () { return null; },
      primary: function () { return 'Continue'; },
      go: function () { return true; }
    },
    join2: {
      art: 'you', seg: true,
      title: function () { return ctx.j.baby ? 'Who are you to ' + ctx.j.baby + '?' : 'Who are you to the family?'; },
      sub: function () { return (ctx.j.inviter || 'They') + ' see' + (ctx.j.inviter ? 's' : '') + ' this next to everything you log.'; },
      body: function () { return youBody(RELS_JOIN); },
      privacy: function () { return PRIV_SHORT; },
      primary: function () { return ctx.j.baby ? 'See ' + ctx.j.baby + "'s day" : 'Continue'; },
      go: function () { return saveWho(); }
    },
    /* ---- moments, opened from their own place, never as steps ---- */
    privacyinfo: {
      art: 'privacy', seg: false, back: false, close: true,
      title: function () { return 'A word on privacy'; },
      body: function () {
        var r = function (icon, tint, h, s) { return '<div class="obs-li obs-li2"><span style="background:var(--' + tint + '-soft);color:var(--' + tint + ')">' + icon + '</span><span><b>' + esc(h) + '</b>' + esc(s) + '</span></div>'; };
        return '<div class="obs-card obs-li-wrap">' + r(IC.note, 'note', 'What we keep', "What you log, and your baby's details like name and birthday.") + r(IC.people, 'sleep', 'Who sees it', 'Only you and the people you invite.') + r(IC.shield, 'diaper', 'What we never do', 'Sell it, show ads, or use outside trackers.') + r(IC.trash, 'feed', "It's yours to delete", 'Delete everything in Settings, any time.') + '</div>';
      },
      privacy: function () { return null; },
      primary: function () { return 'Got it'; },
      go: function () { closeMoment(); return false; }
    },
    primer: {
      art: 'night', seg: false, back: false, close: true,
      title: function () { return 'Want a gentle reminder?'; },
      lead: function () {
        return '<div class="obs-notif" aria-label="A sample reminder"><span class="obs-nic">' + IC.bell + '</span><span class="obs-nt"><b>Cubby</b><span>A reminder you chose, at the time you chose.</span></span><span class="obs-nnow">now</span></div>';
      },
      sub: function () { return 'A medicine reminder shows its name and dose on your lock screen, so you can act on it quickly.'; },
      body: function () {
        var q = (typeof quietCfg === 'function') ? quietCfg() : { qs: 21, qe: 7, allow: { critical: true } };
        var hh = function (h) { return String(h).padStart(2, '0') + ':00'; };
        // Medicine comes through quiet hours unless she turns that off (quietAllow.critical): said as it works.
        var crit = !q.allow || q.allow.critical !== false;
        var quiet = 'Quiet hours, ' + hh(q.qs) + ' to ' + hh(q.qe) + (crit ? '. Medicine reminders still come through. Change it any time.' : ', for every reminder. Change it any time.');
        return '<div class="obs-card obs-li-wrap">' + li(IC.moon, 'sleep', quiet) + li(IC.bell, 'star', 'Only the ones you turn on. Nothing else unless you ask.') + '</div>';
      },
      privacy: function () { return null; },
      primary: function () { return 'Turn on reminders'; },
      second: function () { return [['later', 'Not now']]; },
      go: function () { var y = ctx.onYes; closeMoment(); if (typeof y === 'function') y(); return false; }
    }
  };

  /* ---------- paths: the order of a run ---------- */
  var PATHS = {
    start: ['stage'],
    baby: ['stage', 'who', 'feeding', 'firstlog', 'you', 'settingup', 'invite', 'install'],
    expecting: ['stage', 'due', 'week', 'plan', 'you', 'invite'],
    trying: ['stage', 'cycle', 'private', 'you', 'invite'],
    else: ['stage', 'gentle'],
    join: ['join1', 'join2']
  };
  function steps() {
    var list = (PATHS[ctx.path] || PATHS.start).slice();
    if (ctx.extra) list = list.concat(ctx.extra);
    return list.filter(function (id) {
      var s = STEPS[id];
      if (s.optional && skipped(id)) return false;
      if (s.when && !s.when()) return false;
      if (ctx.mode === 'replay' && (id === 'settingup' || id === 'install')) return false;
      return true;
    });
  }

  /* ---------- the five decisions: same doors as the sheets ---------- */
  function say(m) { try { toast(m); } catch (e) {} return false; }
  function funnelStageSafe() { try { return funnelStage(); } catch (e) { return 'none'; } }
  function readNames() {
    if (!root) return;
    root.querySelectorAll('[data-obs-name]').forEach(function (el) { ctx.d.babies[+el.getAttribute('data-obs-name')] = el.value; });
    var c = document.getElementById('obsCountry'); if (c && c.value) ctx.d.country = c.value;
    var bd = document.getElementById('obsBorn'); if (bd && bd.value) ctx.d.bornDate = bd.value;
  }
  function bornValue() {
    var d = ctx.d;
    if (d.born === '0') return today(0);
    if (d.born === '1') return today(1);
    if (d.born === 'x') return d.bornDate || '';
    return '';
  }
  function commitBabies() {
    var d = ctx.d, bd = bornValue(), names = d.babies.map(function (s) { return (s || '').trim(); }).filter(Boolean);
    if (!names.length || !bd) { jump('who'); return false; }
    if (d.babyIds.length) {
      /* Back past the save: the same records, edited, never a second baby. */
      d.babyIds.forEach(function (id, i) {
        var b = (state.babies || []).find(function (x) { return x.id === id; }); if (!b) return;
        if (names[i]) b.name = names[i];
        b.birth = new Date(bd + 'T08:00').getTime();
        // a new country remakes the stored vaccine plan (marks carried over), not only the name on it
        if (d.country && b.country !== d.country) {
          if (typeof applyScheduleCountry === 'function') applyScheduleCountry(id, d.country); else b.country = d.country;
        }
        if (d.feed) b.feedType = d.feed; else delete b.feedType;
      });
      // a twin added on the way back is a new record; a name taken away keeps its record (nothing is deleted here)
      names.slice(d.babyIds.length).forEach(function (n) {
        var b = makeBabyRecord({ name: n, bd: bd, cc: d.country });
        if (d.feed) b.feedType = d.feed;
        d.babyIds.push(b.id);
      });
      try { persist(); } catch (e) {}
      return true;
    }
    if (typeof makeBabyRecord !== 'function') return say('Something went wrong. Try again in a moment.');
    names.forEach(function (n) {
      var b = makeBabyRecord({ name: n, bd: bd, cc: d.country });
      if (d.feed) b.feedType = d.feed;
      d.babyIds.push(b.id);
    });
    try { state.activeBabyId = d.babyIds[0]; lastBabyBirth = bd; } catch (e) {}
    try { persist(); } catch (e) {}
    try { go('home'); } catch (e) {}
    count('details_entered', 'baby');
    return true;
  }
  function commitPregnancy() {
    var dv = (document.getElementById('pgDate') || {}).value;
    var cc = (document.getElementById('pgCountry') || {}).value || ctx.d.pcountry;
    if (!dv) return say('Pick a date first');
    ctx.d.dueDate = dv; ctx.d.pcountry = cc;
    var p = state.pregnancy;
    if (ctx.d.pregDone && p && !p.bornBabyId) {
      var picked = new Date(dv + 'T08:00').getTime();
      if (ctx.d.dueMode === 'due') { p.dueDate = picked; p.lmp = null; } else { p.lmp = picked; p.dueDate = dueFromLmp(picked, p.cycleLen); }
      try { persist(); } catch (e) {}
      return true;
    }
    try { pregDraft.mode = ctx.d.dueMode; pregDraft.date = dv; pregDraft.country = cc; } catch (e) {}
    ctx.waiting = 'pregnancy';
    var was = p && p.id;
    ctx.saving = true;   // her own door is running: it may paint the pregnancy before saved() comes back (yieldToFamily)
    try { obFunnel = true; savePregnancy(); } catch (e) { if (ctx) { ctx.saving = false; ctx.waiting = null; } return say('Something went wrong. Try again in a moment.'); }
    madeBy(was);
    return false;   // savePregnancy calls saved('pregnancy') once its records are ready
  }
  function commitTrying() {
    var p = state.pregnancy;
    var dv = ctx.d.lmpUnsure ? '' : ((document.getElementById('plLmp') || {}).value || '');
    ctx.d.lmp = dv;
    if (ctx.d.tryDone && p && p.stage === 'planning') {
      var ms = dv ? new Date(dv + 'T08:00').getTime() : null;
      if ((p.periods || []).length <= 1) { p.periods = ms ? [ms] : []; p.lmp = ms; }
      try { persist(); } catch (e) {}
      return true;
    }
    if (ctx.d.lmpUnsure) { var el = document.getElementById('plLmp'); if (el) el.value = ''; }
    ctx.waiting = 'trying';
    var was = p && p.id;
    ctx.saving = true;   // her own door is running: it may paint the pregnancy before saved() comes back (yieldToFamily)
    try { obFunnel = true; savePlanning(); } catch (e) { if (ctx) { ctx.saving = false; ctx.waiting = null; } return say('Something went wrong. Try again in a moment.'); }
    madeBy(was);
    return false;
  }
  /* After a save door returns: a new record means this run made it (kept by id, so a server copy of the same record
     is still hers); none means the door refused (not ready yet, or a date it would not take) and nothing is waiting. */
  function madeBy(was) {
    if (!ctx) return;
    ctx.saving = false;
    var now = state.pregnancy && state.pregnancy.id;
    if (now && now !== was) ctx.d.pregId = now;
    else if (ctx.waiting === 'pregnancy' || ctx.waiting === 'trying') ctx.waiting = null;
  }
  function youBody(rels) {
    var rep = ctx.mode === 'replay', d = ctx.d;
    var me = rep ? meInfo() : { name: d.me, rel: d.rel };
    var known = rels.indexOf(me.rel) >= 0, custom = !!me.rel && !known;
    var h = field('obsMe', 'Your name', me.name || '', 'Your name', rep ? ' readonly' : ' autocomplete="given-name"');
    h += '<span class="obs-lbl">You are</span><div class="obs-wrap">' + rels.map(function (r) { return chip('rel', r, r, me.rel === r, 'w'); }).join('') + chip('rel', '__other', 'Something else', custom || d.relOther, 'w') + '</div>';
    if (custom || d.relOther) h += '<input class="obs-in" id="obsRelOther" maxlength="24" placeholder="For example Auntie, Godmother" value="' + esc(custom ? me.rel : (d.relText || '')) + '"' + (rep ? ' readonly' : '') + '>';
    return h;
  }
  function meInfo() {
    try { var mi = (window.LL && window.LL.memberInfo && window.LL.memberInfo[myUid()]) || {}; return { name: mi.name || '', rel: mi.relationship || '' }; } catch (e) { return { name: '', rel: '' }; }
  }
  function saveWho() {
    var d = ctx.d;
    var n = document.getElementById('obsMe'); d.me = n ? n.value.trim() : d.me;
    var o = document.getElementById('obsRelOther'); if (o) d.relText = o.value.trim();
    if (!d.me) { if (n) n.focus(); return say('Add your name so your family knows who is who'); }
    var rel = d.relOther ? (d.relText || '').slice(0, 24) : (d.rel || '');
    if (!window.LL || typeof window.LL.saveIdentity !== 'function') return true;
    busy = true; setBusy(true);
    var mine = ctx;   // her answer can land after she has left and someone else's story is up: it goes on only with hers
    window.LL.saveIdentity(d.me, rel).then(function () {
      if (ctx !== mine) return;
      busy = false; setBusy(false); next();
    }, function () {
      if (ctx !== mine) return;
      busy = false; setBusy(false); say('Could not save just now. Check your connection and try again.');
    });
    return false;
  }

  /* ---------- the honest setting-up screen ---------- */
  function setupItems() {
    var b = activeOrFirst(); if (!b) return [];
    var out = [];
    var vs = (typeof vaxPlanSub === 'function') ? vaxPlanSub(b) : '';
    if (vs) out.push({ k: 'vax', t: 'Vaccine plan, ' + vs, ok: function () { return !!vaxPlanSub(activeOrFirst()); } });
    var ft = b.feedType || '';
    out.push({ k: 'quick', t: ft === 'breast' ? 'Quick log for breastfeeds' : (ft === 'formula' ? 'Quick log for bottle feeds' : (ft === 'combo' ? 'Quick log for breast and bottle feeds' : 'Quick log for feeds, sleep and nappies')), ok: function () { return true; } });
    var q = (typeof quietCfg === 'function') ? quietCfg() : null;
    if (q && q.qs !== q.qe) out.push({ k: 'quiet', t: 'Quiet hours ' + String(q.qs).padStart(2, '0') + ':00 to ' + String(q.qe).padStart(2, '0') + ':00', ok: function () { return true; } });
    var logged = (state.events || []).some(function (e) { return e && !e.deleted && /^(feed|sleep|diaper|pump)$/.test(e.type); });
    if (logged) out.push({ k: 'entry', t: "Today's first entry", ok: function () { return true; } });
    out.push({ k: 'saved', t: 'Saved for your family', ok: null });
    return out;
  }
  function setupBody() {
    var items = ctx.setup || setupItems();
    return '<div class="obs-card obs-setup">' + items.map(function (it) {
      var done = !!(ctx.done && ctx.done[it.k]);
      return '<div class="obs-su' + (done ? ' on' : '') + '" data-su="' + it.k + '"><span class="obs-tk" aria-hidden="true">' + (done ? IC.tick : '') + '</span><span>' + esc(it.t) + '</span><span class="obs-st">' + (done ? 'Done' : 'Setting up') + '</span></div>';
    }).join('') + '</div>';
  }
  function tick(k) {
    if (!ctx || !root) return; ctx.done = ctx.done || {}; ctx.done[k] = true;
    var row = root.querySelector('[data-su="' + k + '"]'); if (!row) return;
    row.classList.add('on'); row.querySelector('.obs-tk').innerHTML = IC.tick; row.querySelector('.obs-st').textContent = 'Done';
  }
  function runSetup() {
    var items = ctx.setup = setupItems(); ctx.done = {};
    var run = ctx.run = (ctx.run || 0) + 1, mine = ctx;   // a run belongs to this story, not to whichever is up when a timer fires
    paintBody();
    var i = 0;
    /* Each line ticks when its own check passes, read from the records, one after another so each can be
       read. Nothing is drawn as done that is not; the last line waits for the server's own answer. */
    var stepOn = function () {
      if (ctx !== mine || ctx.run !== run) return;
      var it = items[i]; if (!it) return;
      if (it.ok) { if (it.ok()) tick(it.k); i++; setTimeout(stepOn, 260); return; }
      var settle = (window.LL && typeof window.LL.waitSaved === 'function') ? window.LL.waitSaved() : Promise.resolve();
      var off = setTimeout(function () { if (ctx === mine && ctx.run === run && !(ctx.done || {}).saved) { ctx.offline = (navigator.onLine === false && window.LL && window.LL.fsPersist === true) ? 'phone' : 'slow'; paint(0); } }, navigator.onLine === false ? 600 : 8000);
      Promise.resolve(settle).then(function () {
        clearTimeout(off); if (ctx !== mine || ctx.run !== run) return;
        if (ctx.offline) { ctx.offline = false; ctx.done = ctx.done || {}; ctx.done.saved = true; paint(0); return; }
        tick(it.k);
      }, function () {});
    };
    stepOn();
  }

  /* ---------- CSS: tokens from the app, so night follows the app ---------- */
  var CSS = ''
    + '#obStory{position:fixed;inset:0;z-index:45;background:var(--bg);color:var(--ink);font-family:var(--font-body);display:flex;justify-content:center;overflow:hidden;--obs-w:min(100vw,480px);--obs-it:env(safe-area-inset-top,0px);--obs-ib:env(safe-area-inset-bottom,0px);--obs-sp:clamp(64px,calc(65.7vh - 270px - var(--obs-it) - var(--obs-ib)),304px);}'
    + '#obStory.kb{inset:auto 0 auto 0;top:var(--obs-top,0px);height:var(--obs-h,100%);--obs-ib:0px;--obs-sp:12px;overflow:visible;}'
    + '#obStory.kb::before{content:"";position:absolute;inset:-100vh -100vw;background:var(--bg);z-index:-1;}'
    + '@supports (height:100dvh){#obStory{--obs-sp:clamp(64px,calc(65.7dvh - 270px - var(--obs-it) - var(--obs-ib)),304px);}}'
    /* The status bar and the home bar take from the scene, not from the words: without that, "Something else" on the first
       step lay wholly below the edge on every iPhone with a home bar. That step has the most to say, so its scene gives a little more. */
    + '#obStory .obs-frame{position:relative;width:var(--obs-w);height:100%;overflow:hidden;isolation:isolate;}'
    + '#obStory .obs-frame{--obs-up:max(calc(var(--obs-w)*-0.07),min(0px,calc(var(--obs-sp) - var(--obs-w)*0.728)));}'
    /* --obs-up: how far the scene rises on a short screen. Never more than 7% of its width, so the faces (from 12% of
       its height down) stay below the progress strip at 320 by 640. */
    + '#obStory .obs-bg{position:absolute;left:0;width:100%;top:var(--obs-up);height:auto;aspect-ratio:780/1688;min-height:calc(100% - var(--obs-up));object-fit:cover;object-position:top center;z-index:-1;transition:opacity var(--mo-settle) var(--ease-out);pointer-events:none;}'
    + '[data-theme="night"] #obStory .obs-bg{filter:brightness(.62) saturate(.9);}'
    /* The scene stays to look at, and below it the page is the app's own paper (light) or Night, so the words read at
       4.5:1 or more on every screen size: at 320 by 640 the scene runs on behind the words without it. */
    + '#obStory .obs-veil{position:absolute;inset:0;pointer-events:none;background:linear-gradient(to bottom,transparent 0,transparent calc(var(--obs-sp) - 30px),var(--bg) calc(var(--obs-sp) + 50px),var(--bg) 100%);}'
    + '#obStory .obs-bg.out{opacity:0;}'
    + '#obStory .obs-panel{position:absolute;inset:0;display:flex;flex-direction:column;padding:calc(14px + var(--obs-it)) 22px calc(18px + var(--obs-ib));box-sizing:border-box;}'
    + '#obStory .obs-panel.in-r{animation:obsInR var(--mo-settle) var(--ease-out) both;}#obStory .obs-panel.in-l{animation:obsInL var(--mo-settle) var(--ease-out) both;}'
    + '#obStory .obs-panel.gone{animation:obsOut var(--mo-quick) var(--ease-out) both;pointer-events:none;}'
    + '@keyframes obsInR{from{transform:translateX(28%);opacity:0}to{transform:none;opacity:1}}@keyframes obsInL{from{transform:translateX(-28%);opacity:0}to{transform:none;opacity:1}}@keyframes obsOut{from{opacity:1}to{opacity:0}}@keyframes obsFade{from{opacity:0}to{opacity:1}}'
    + '@media (prefers-reduced-motion:reduce){#obStory .obs-panel.in-r,#obStory .obs-panel.in-l{animation:obsFade var(--mo-tap) linear both;}#obStory .obs-panel.gone{animation:obsOut var(--mo-tap) linear both;}#obStory .obs-bg{transition:opacity var(--mo-tap) linear;}}'
    + '#obStory .obs-top{display:flex;align-items:center;gap:12px;min-height:22px;flex:none;}'
    + '#obStory .obs-bk,#obStory .obs-x{width:44px;height:44px;margin:-11px -6px -11px -11px;display:flex;align-items:center;justify-content:center;color:var(--ink);background:none;border:0;padding:0;cursor:pointer;flex:none;border-radius:12px;}'
    + '#obStory .obs-x{margin:-11px -11px -11px -6px;}'
    + '#obStory .obs-bar{flex:1;display:grid;gap:5px;}#obStory .obs-bar i{height:4px;border-radius:2px;background:var(--line);transition:background var(--mo-settle) var(--ease-out);}#obStory .obs-bar i.d{background:var(--ink);}'
    + '#obStory .obs-rep{display:inline-flex;align-items:center;gap:6px;background:var(--surface);border:1.5px solid var(--line);border-radius:999px;padding:4px 10px;font-size:var(--fs-small);font-weight:700;color:var(--ink-soft);}'
    + '#obStory .obs-sp{height:var(--obs-sp);flex:none;}#obStory .obs-panel[data-step="stage"] .obs-sp{height:calc(var(--obs-sp) - 28px);}'
    + '#obStory .obs-scroll{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;margin:0 -22px;padding:0 22px 8px;-webkit-mask-image:linear-gradient(to bottom,#000 calc(100% - 16px),transparent);mask-image:linear-gradient(to bottom,#000 calc(100% - 16px),transparent);}'
    + '#obStory h1{font-family:var(--font-display);font-size:var(--fs-display);line-height:1.12;font-weight:600;margin:16px 0 8px;letter-spacing:-.01em;}'
    + '#obStory .obs-sub{margin:0 0 18px;font-size:var(--fs-input);line-height:1.45;color:var(--ink-soft);}'
    + '#obStory .obs-big{font-family:var(--font-display);font-size:var(--fs-stat);font-weight:600;margin:0 0 6px;}'
    + '#obStory .obs-lbl{display:block;font-size:var(--fs-body);font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-soft);margin:0 0 8px;}'
    + '#obStory .obs-in{font:inherit;font-size:var(--fs-title);margin:0 0 18px;padding:15px 16px;border-radius:14px;border:1.5px solid var(--line);background:var(--surface);color:var(--ink);width:100%;box-sizing:border-box;}'
    + '#obStory .obs-in:focus{outline:2px solid var(--ink);outline-offset:1px;}'
    + '#obStory .obs-stack{display:flex;flex-direction:column;gap:10px;}'
    + '#obStory .obs-choice,#obStory .obs-row{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:14px;background:var(--surface);border-radius:20px;padding:16px 18px;cursor:pointer;box-shadow:0 1px 8px rgba(60,40,20,.06);min-height:44px;color:var(--ink);}'
    + '#obStory .obs-row{border-radius:18px;padding:12px 14px;}#obStory .obs-info{cursor:default;box-shadow:none;}'
    + '#obStory .obs-dot{width:14px;height:14px;border-radius:50%;flex:none;}'
    + '#obStory .obs-rt{display:flex;flex-direction:column;gap:2px;min-width:0;}#obStory .obs-rt b{font-size:var(--fs-input);}#obStory .obs-rt span{font-size:var(--fs-base);line-height:1.4;color:var(--ink-soft);}'
    + '#obStory .obs-ic{width:42px;height:42px;border-radius:12px;flex:none;display:flex;align-items:center;justify-content:center;}'
    + '#obStory .obs-g1{display:flex;gap:8px;margin-top:10px;}#obStory .obs-g2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;}#obStory .obs-g3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:0 0 4px;}'
    + '#obStory .obs-wrap{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;}'
    + '#obStory .obs-chip{all:unset;box-sizing:border-box;text-align:center;padding:13px 10px;border-radius:14px;background:var(--surface);font-weight:700;font-size:var(--fs-lead);border:2px solid transparent;cursor:pointer;min-height:44px;color:var(--ink);}'
    + '#obStory .obs-chip.on{border-color:var(--ink);}#obStory .obs-chip.w{padding:12px 14px;}#obStory .obs-chip.tall{padding:22px 10px;font-size:var(--fs-input);}'
    + '#obStory .obs-chip:focus-visible,#obStory .obs-choice:focus-visible,#obStory .obs-row:focus-visible,#obStory .obs-tile:focus-visible,#obStory button:focus-visible{outline:2px solid var(--ink);outline-offset:2px;}'
    + '#obStory .obs-tile{all:unset;box-sizing:border-box;display:flex;flex-direction:column;gap:4px;background:var(--surface);border-radius:18px;padding:14px;cursor:pointer;box-shadow:0 1px 8px rgba(60,40,20,.06);min-height:44px;color:var(--ink);}'
    + '#obStory .obs-tile b{font-size:var(--fs-input);margin-top:6px;}#obStory .obs-tile span:last-child{font-size:var(--fs-base);line-height:1.35;color:var(--ink-soft);}#obStory .obs-tile .obs-ic{margin:0;}'
    + '#obStory .obs-none{background:transparent;border:2px dashed var(--line);box-shadow:none;justify-content:center;}'
    + '#obStory .obs-nk{margin-top:12px;}'
    + '#obStory .obs-note{margin:12px 0 0;font-size:var(--fs-base);line-height:1.45;color:var(--ink-soft);}'
    + '#obStory .obs-inl,#obStory .obs-link{all:unset;cursor:pointer;color:var(--feed-ink,#7A5418);font-weight:800;}'
    + '#obStory .obs-link{display:inline-flex;align-items:center;gap:8px;margin-top:14px;min-height:44px;font-size:var(--fs-lead);}'
    + '[data-theme="night"] #obStory .obs-inl,[data-theme="night"] #obStory .obs-link{color:var(--feed);}'
    + '#obStory .obs-card{background:var(--surface);border-radius:18px;padding:14px 16px;box-shadow:0 1px 8px rgba(60,40,20,.06);}'
    + '#obStory .obs-li-wrap{display:flex;flex-direction:column;gap:12px;}'
    + '#obStory .obs-li{display:flex;gap:12px;align-items:flex-start;font-size:var(--fs-lead);line-height:1.4;}#obStory .obs-li>span:first-child{width:28px;height:28px;border-radius:9px;flex:none;display:flex;align-items:center;justify-content:center;}#obStory .obs-li svg{width:16px;height:16px;}'
    + '#obStory .obs-li2 b{display:block;font-size:var(--fs-lead);margin-bottom:2px;}'
    + '#obStory .obs-num{display:flex;gap:12px;align-items:center;font-size:var(--fs-lead);}#obStory .obs-num>span:first-child{width:28px;height:28px;border-radius:50%;background:var(--feed-soft);color:var(--ink);font-weight:800;display:flex;align-items:center;justify-content:center;flex:none;}#obStory .obs-ni{display:inline-flex;vertical-align:middle;}'
    + '#obStory .obs-appts>div{display:flex;justify-content:space-between;gap:10px;padding:8px 0;font-size:var(--fs-lead);border-top:1px solid var(--line);}#obStory .obs-appts>div:first-child{border-top:0;}#obStory .obs-appts span{color:var(--ink-soft);white-space:nowrap;}'
    + '#obStory .obs-tri{display:grid;grid-template-columns:1fr 1.4fr 1fr;gap:6px;margin-top:6px;}#obStory .obs-tri span{text-align:center;font-size:var(--fs-body);font-weight:700;padding:9px 4px;border-radius:12px;background:var(--surface);color:var(--ink-soft);}#obStory .obs-tri span.on{background:var(--preg-soft);color:var(--ink);}'
    + '#obStory .obs-setup{display:flex;flex-direction:column;gap:2px;padding:6px 14px;}#obStory .obs-su{display:flex;gap:12px;align-items:center;min-height:44px;font-size:var(--fs-lead);border-top:1px solid var(--line);}#obStory .obs-su:first-child{border-top:0;}#obStory .obs-su>span:nth-child(2){flex:1;}'
    + '#obStory .obs-tk{width:24px;height:24px;border-radius:50%;border:2px solid var(--line);flex:none;display:flex;align-items:center;justify-content:center;box-sizing:border-box;}#obStory .obs-su.on .obs-tk{background:var(--diaper);border-color:var(--diaper);color:#fff;}'
    + '#obStory .obs-st{font-size:var(--fs-body);font-weight:700;color:var(--ink-soft);}#obStory .obs-su.on .obs-st{color:var(--ink);}'
    + '#obStory .obs-notif{display:flex;gap:10px;align-items:center;background:var(--surface);border-radius:18px;padding:12px 14px;box-shadow:0 4px 18px rgba(30,20,10,.18);margin:6px 0 4px;}#obStory .obs-nic{width:34px;height:34px;border-radius:9px;background:var(--feed-soft);color:var(--feed);display:flex;align-items:center;justify-content:center;flex:none;}#obStory .obs-nt{flex:1;display:flex;flex-direction:column;font-size:var(--fs-base);line-height:1.35;}#obStory .obs-nnow{font-size:var(--fs-small);color:var(--ink-soft);align-self:flex-start;}'
    + '#obStory .obs-fill{flex:1;min-height:12px;}'
    + '#obStory .obs-lock{all:unset;display:flex;gap:8px;align-items:flex-start;font-size:var(--fs-body);line-height:1.4;color:var(--ink-soft);margin:14px 0 12px;cursor:pointer;}#obStory .obs-lock svg{flex:none;margin-top:2px;}'
    + '#obStory .obs-pri{all:unset;box-sizing:border-box;display:block;text-align:center;background:var(--ink);color:var(--bg);font-weight:800;font-size:var(--fs-input);padding:17px;border-radius:16px;cursor:pointer;width:100%;min-height:44px;flex:none;}'
    + '#obStory .obs-pri[aria-busy="true"]{opacity:.6;}'
    + '#obStory .obs-q{all:unset;box-sizing:border-box;display:block;text-align:center;color:var(--ink-soft);font-weight:800;font-size:var(--fs-input);padding:12px;min-height:44px;width:100%;cursor:pointer;flex:none;}'
    + '#obStory .obs-foot{display:flex;justify-content:center;gap:18px;flex:none;}#obStory .obs-foot button{all:unset;cursor:pointer;font-size:var(--fs-base);font-weight:700;color:var(--ink-soft);padding:10px 6px;min-height:24px;}'
    + '#obStory [hidden]{display:none!important;}'
    + '@media (max-width:360px){#obStory .obs-top{flex-wrap:wrap;row-gap:8px;}#obStory .obs-bar{min-width:calc(100% - 96px);}#obStory .obs-rep{order:9;}#obStory .obs-panel{padding-left:18px;padding-right:18px;}#obStory .obs-scroll{margin:0 -18px;padding:0 18px 8px;}#obStory h1{font-size:var(--fs-stat);margin:12px 0 6px;}#obStory .obs-sub{font-size:var(--fs-lead);}#obStory .obs-pri{padding:15px;font-size:var(--fs-input);}#obStory .obs-choice{padding:13px 15px;}}'
    + '@media (max-height:700px){#obStory .obs-choice{padding:10px 16px;}#obStory .obs-stack{gap:8px;}#obStory h1{margin-top:8px;}#obStory .obs-sub{margin-bottom:12px;}#obStory .obs-foot button{padding:6px;}#obStory .obs-in{padding:13px 14px;margin-bottom:14px;}#obStory .obs-chip.tall{padding:16px 10px;}}';

  /* ---------- the keyboard ---------- */
  /* iOS lays the keyboard over the page and scrolls the page to show the field, so the Continue under one name
     field sat beneath the keyboard and its accessory bar (26 Dec 2026, real first open in the wrapper). The story
     follows the VISUAL viewport while a keyboard is up: top at its offset, as tall as it is, so its own bottom
     (the Continue) rides on top of the keyboard however the page was scrolled. Under 80px short is browser
     chrome, not a keyboard, and a zoomed-in page (height times scale) is not one either. */
  function kbInset(fullH, vvH) { var k = Math.round(fullH - vvH); return k >= 80 ? k : 0; }
  /* window.innerHeight is no reference: when iOS scrolls the page to a field low on the step it shrinks innerHeight
     by the scroll (778 -> 465 on "who are you", seen in the wrapper), and the keyboard then looked 49px tall. The
     reference is the visual viewport as it was the last time no field of the story had focus: the page with no
     keyboard, however tall Safari's own bars make it just then. It stands still while a field has focus, and it
     ignores a size more than 120px short of it with no field focused (a keyboard on its way down, caught half way;
     a page truly that much shorter makes the story follow the visual viewport, which is right too). */
  var kbFull = 0, kbW = 0, kbWatching = false;
  function kbApply() {
    var r = document.getElementById('obStory'), vv = window.visualViewport; if (!r || !vv) return;
    var cur = vv.height * (vv.scale || 1);   // pinch-zoom shrinks the height too: times the zoom it is the page again
    var a = document.activeElement, typing = !!(a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && r.contains(a));
    if (window.innerWidth !== kbW) { kbW = window.innerWidth; kbFull = 0; }
    if (!kbFull) kbFull = Math.max(cur, window.innerHeight);
    else if (!typing && cur > kbFull - 120) kbFull = cur;   // not while a keyboard is still leaving: no browser bar is 120px tall
    var k = kbInset(kbFull, cur);
    if (k) { r.style.setProperty('--obs-top', Math.round(vv.offsetTop) + 'px'); r.style.setProperty('--obs-h', Math.round(vv.height) + 'px'); }
    else { r.style.removeProperty('--obs-top'); r.style.removeProperty('--obs-h'); }
    r.classList.toggle('kb', k > 0);
    /* the picture's room above the heading is given up while the keyboard is up, and the field being typed in is kept in view */
    var sc = r.querySelector('.obs-panel:not(.gone) .obs-scroll');
    if (k && a && sc && sc.contains(a)) setTimeout(function () {
      var ar = a.getBoundingClientRect(), cr = sc.getBoundingClientRect();
      if (ar.top < cr.top + 8) sc.scrollTop += ar.top - cr.top - 24; else if (ar.bottom > cr.bottom - 8) sc.scrollTop += ar.bottom - cr.bottom + 24;
    }, 80);
  }
  function kbWatch() {
    var vv = window.visualViewport; if (kbWatching || !vv) return; kbWatching = true;
    vv.addEventListener('resize', kbApply); vv.addEventListener('scroll', kbApply);
  }

  /* ---------- the shell ---------- */
  function mount() {
    if (!document.getElementById('obsCss')) { var st = document.createElement('style'); st.id = 'obsCss'; st.textContent = CSS; document.head.appendChild(st); }
    root = document.getElementById('obStory');
    if (!root) {
      root = document.createElement('div'); root.id = 'obStory';
      root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Welcome to Cubby');
      root.innerHTML = '<div class="obs-frame"><div class="obs-veil" aria-hidden="true"></div></div>';
      document.body.appendChild(root); kbWatch(); kbApply();
      root.addEventListener('click', onClick);
      root.addEventListener('input', function (e) { if (e.target && e.target.hasAttribute('data-obs-name')) ctx.d.babies[+e.target.getAttribute('data-obs-name')] = e.target.value; if (e.target && e.target.id === 'obsMe') ctx.d.me = e.target.value; if (e.target && e.target.id === 'obsRelOther') ctx.d.relText = e.target.value; });
    }
    return root;
  }
  function frame() { return root && root.querySelector('.obs-frame'); }
  function cur() { var l = steps(); return l[Math.max(0, Math.min(ctx.i, l.length - 1))]; }
  function curStep() { return STEPS[cur()]; }

  function paint(dir) {
    var id = cur(), s = STEPS[id], list = steps(), f = frame(); if (!f) return;
    var segs = list.filter(function (x) { return STEPS[x].seg; });
    var at = segs.indexOf(id);
    var filled = at >= 0 ? at + 1 : (list.indexOf(id) > list.indexOf(segs[segs.length - 1]) ? segs.length : 0);
    var showBar = !ctx.moment && segs.length > 1 && (s.seg || filled === segs.length) && id !== 'install';
    var canBack = !ctx.moment && s.back !== false && ctx.i > 0 && !busy && !(list[ctx.i - 1] === 'stage' && committed());
    var close = ctx.mode === 'replay' || s.close;
    var bar = showBar ? '<div class="obs-bar" role="progressbar" aria-label="Your progress" aria-valuemin="0" aria-valuemax="' + segs.length + '" aria-valuenow="' + filled + '" style="grid-template-columns:repeat(' + segs.length + ',minmax(0,1fr))">' + segs.map(function (x, i) { return '<i class="' + (i < filled ? 'd' : '') + '"></i>'; }).join('') + '</div>' : '<div style="flex:1"></div>';
    var top = '<div class="obs-top">' + (canBack ? '<button type="button" class="obs-bk" data-obs-act="back" aria-label="Back">' + IC.back + '</button>' : '') + bar
      + (ctx.mode === 'replay' ? '<span class="obs-rep">A look back, nothing changes</span>' : '')
      + (close ? '<button type="button" class="obs-x" data-obs-act="close" aria-label="Close">' + IC.close + '</button>' : '') + '</div>';
    var lead = s.lead ? s.lead() : '';
    var sub = s.sub ? s.sub() : '';
    var priv = s.privacy ? s.privacy() : null;
    var rep = ctx.mode === 'replay';
    var isLast = ctx.i >= list.length - 1;
    var pri = rep ? (isLast ? 'Done' : 'Next') : (s.primary ? s.primary() : '');
    var sec = (!rep && s.second) ? s.second() : [];
    var html = top + '<div class="obs-scroll"><div class="obs-sp" aria-hidden="true"></div>'
      + (lead ? '<div class="obs-lead">' + (lead.charAt(0) === '<' ? lead : '<span class="obs-rep" style="margin-top:12px">' + esc(lead) + '</span>') + '</div>' : '')
      + '<h1 tabindex="-1">' + esc(s.title()) + '</h1>' + (sub ? '<p class="obs-sub">' + esc(sub) + '</p>' : '')
      + '<div class="obs-body"' + (rep ? ' inert aria-disabled="true"' : '') + '>' + (s.body ? s.body() : '') + '</div><div class="obs-fill"></div>'
      + (priv ? '<button type="button" class="obs-lock" data-obs-act="privacy">' + IC.lock + '<span>' + esc(priv) + '</span></button>' : '')
      + '</div>'
      + (pri ? '<button type="button" class="obs-pri" data-obs-act="primary">' + esc(pri) + '</button>' : '')
      + sec.map(function (x) { return '<button type="button" class="obs-q" data-obs-act="sec:' + x[0] + '">' + esc(x[1]) + '</button>'; }).join('')
      + ((s.foot && !rep) ? '<div class="obs-foot"><button type="button" data-obs-act="settings">Settings</button><button type="button" data-obs-act="logout">Log out</button></div>' : '');
    var old = f.querySelector('.obs-panel:not(.gone)');
    var p = document.createElement('div');
    p.className = 'obs-panel' + (dir > 0 ? ' in-r' : (dir < 0 ? ' in-l' : ''));
    p.setAttribute('data-step', id);
    p.innerHTML = html;
    // the scene behind: cross-fades when it changes
    var art = typeof s.art === 'function' ? s.art() : s.art;
    var src = ART + BG[art] + '.webp';
    var bgs = f.querySelectorAll('.obs-bg');
    var lastBg = bgs[bgs.length - 1];
    if (!lastBg || lastBg.getAttribute('data-art') !== art) {
      var im = document.createElement('img'); im.className = 'obs-bg' + (lastBg ? ' out' : ''); im.alt = ''; im.setAttribute('aria-hidden', 'true'); im.setAttribute('data-art', art); im.src = src; im.decoding = 'async';
      if (lastBg) {
        f.insertBefore(im, lastBg.nextSibling);
        requestAnimationFrame(function () { requestAnimationFrame(function () { im.classList.remove('out'); lastBg.classList.add('out'); }); });
        setTimeout(function () { if (lastBg.parentNode) lastBg.parentNode.removeChild(lastBg); }, 320);
      } else f.insertBefore(im, f.firstChild);
    }
    if (old && dir) { old.classList.add('gone'); setTimeout(function () { if (old.parentNode) old.parentNode.removeChild(old); }, 200); }
    else if (old) { old.parentNode.removeChild(old); }
    f.appendChild(p);
    /* Inline, on this one title, not a stylesheet rule: the title takes focus only so VoiceOver reads the new
       screen, and a 2px ring with the global halo (index.html :focus-visible) round it looks like a mistake.
       Every button, chip, row and field keeps its ring. */
    var h1 = p.querySelector('h1'); if (h1 && dir) { h1.style.outline = 'none'; h1.style.boxShadow = 'none'; try { h1.focus({ preventScroll: true }); } catch (e) {} }
    root.setAttribute('data-step', id);
  }
  function paintBody() { var p = root && root.querySelector('.obs-panel:not(.gone) .obs-body'); var s = curStep(); if (p && s.body) p.innerHTML = s.body(); }
  function setBusy(on) { var b = root && root.querySelector('.obs-panel:not(.gone) .obs-pri'); if (b) b.setAttribute('aria-busy', on ? 'true' : 'false'); }

  function enter(dir) {
    var s = curStep();
    paint(dir);
    if (s.enter && ctx.mode === 'live') s.enter();
  }
  function next() {
    var list = steps();
    if (ctx.i >= list.length - 1) { finish(); return; }
    ctx.i++; enter(1);
  }
  function back() {
    if (ctx.i <= 0) return;
    ctx.i--;
    if (cur() === 'gentle') ctx.extra = [];
    if (cur() === 'stage' && ctx.mode === 'live') { ctx.path = committed() ? ctx.path : 'start'; }
    enter(-1);
  }
  function committed() { return ctx.d.babyIds.length || ctx.d.pregDone || ctx.d.tryDone; }
  function jump(id) {
    var l = steps(), k = l.indexOf(id);
    if (k < 0) return;
    var dir = k >= ctx.i ? 1 : -1; ctx.i = k; enter(dir);
  }

  function onClick(e) {
    var t = e.target.closest('[data-obs-act],[data-obs-pick]'); if (!t || !ctx || busy) return;
    var pick = t.getAttribute('data-obs-pick');
    if (pick) { if (ctx.mode === 'replay') return; onPick(pick, t.getAttribute('data-v'), t); return; }
    var a = t.getAttribute('data-obs-act');
    if (a === 'close') { finish(); return; }
    if (a === 'back') { back(); return; }
    if (a === 'privacy') { moment('privacyinfo'); return; }
    if (a === 'settings') { try { openSettings(); } catch (er) {} return; }
    if (a === 'logout') { try { confirmLogout(); } catch (er) {} return; }
    if (a === 'primary') {
      if (ctx.mode === 'replay') { if (ctx.moment) { closeMoment(); return; } next(); return; }
      var s = curStep(); var r = s.go ? s.go() : true; if (r === true) next(); return;
    }
    if (ctx.mode === 'replay') return;   // every choice is inert in a look back
    if (a.indexOf('stage:') === 0) { return chooseStage(a.slice(6)); }
    if (a.indexOf('else:') === 0) { ctx.extra = [a.slice(5)]; next(); return; }
    if (a.indexOf('log:') === 0) { return firstLog(a.slice(4)); }
    if (a.indexOf('duemode:') === 0) { ctx.d.dueMode = a.slice(8); var keep = (document.getElementById('pgCountry') || {}).value; if (keep) ctx.d.pcountry = keep; paint(0); return; }
    if (a === 'twins') { readNames(); ctx.d.babies = [ctx.d.babies[0] || '', '']; paint(0); var n1 = document.getElementById('obsName1'); if (n1) n1.focus(); return; }
    if (a === 'addbaby') { readNames(); if (ctx.d.babies.length < 4) ctx.d.babies.push(''); paint(0); return; }
    if (a === 'country') { var cc = root.querySelector('.obs-cc'), pk = root.querySelector('.obs-cc-pick'); if (cc) cc.hidden = true; if (pk) { pk.hidden = false; try { openPickerOverlay('obsCountry'); } catch (er) {} } return; }
    if (a === 'poster') { try { openBirthPoster(); } catch (er) {} return; }
    if (a.indexOf('sec:') === 0) {
      var k = a.slice(4);
      if (k === 'later') { if (ctx.moment) { closeMoment(); return; } next(); return; }
      if (k === 'retry') { ctx.offline = false; enter(0); return; }
      if (k === 'support') { try { window.open('/articles/miscarriage-early-pregnancy-loss/#who-you-can-talk-to', '_blank', 'noopener'); } catch (er) {} return; }
      if (k === 'tostage') { ctx.extra = []; ctx.path = 'start'; ctx.i = 0; enter(-1); return; }
    }
  }
  function onPick(name, v, el) {
    var d = ctx.d;
    root.querySelectorAll('[data-obs-pick="' + name + '"]').forEach(function (b) { var on = b === el; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    if (name === 'born') { readNames(); d.born = v; var pk = root.querySelector('.obs-born-pick'); if (pk) pk.hidden = v !== 'x'; if (v === 'x') { try { openDateModal('obsBorn'); } catch (e) {} } return; }
    if (name === 'feed') { d.feed = v; d.feedPicked = true; return; }
    if (name === 'nappy') { return logNappy(v); }
    if (name === 'unsure') { d.lmpUnsure = !d.lmpUnsure; el.classList.toggle('on', d.lmpUnsure); el.setAttribute('aria-pressed', d.lmpUnsure ? 'true' : 'false'); return; }
    if (name === 'rel') {
      var n = document.getElementById('obsMe'); if (n) d.me = n.value;
      if (v === '__other') { d.relOther = true; d.rel = ''; } else { d.relOther = false; d.rel = v; }
      paintBody(); var o = document.getElementById('obsRelOther'); if (o) o.focus();
    }
  }
  function chooseStage(k) {
    ctx.extra = [];
    if (k === 'else') { ctx.path = 'else'; count('stage_chosen', 'none'); next(); return; }
    var stage = k === 'expecting' ? 'pregnancy' : (k === 'planning' ? 'trying' : 'baby');
    try { obFunnel = true; } catch (e) {}
    count('stage_chosen', stage);
    ctx.path = k === 'expecting' ? 'expecting' : (k === 'planning' ? 'trying' : 'baby');
    if (ctx.path === 'expecting') { try { ctx.d.pcountry = ctx.d.pcountry || detectCountry(); } catch (e) {} }
    next();
  }
  function firstLog(k) {
    if (k === 'none') { ctx.d.logged = ''; ctx.waiting = null; try { obAwaitFirstLog = false; } catch (e) {} next(); return; }
    if (k === 'diaper') { ctx.d.nappyOpen = true; paintBody(); var b = root.querySelector('.obs-nk .obs-chip'); if (b) b.focus(); return; }
    // a feed or a sleep opens its usual sheet over the story; logging there carries the story on
    try { obAwaitFirstLog = true; } catch (e) {}
    ctx.waiting = 'firstlog';
    try { if (k === 'feed') openFeed(); else openSleep(); } catch (e) {}
  }
  function logNappy(kind) {
    try { addEvent({ type: 'diaper', kind: kind, time: Date.now() }); } catch (e) {}
    ctx.d.nappyOpen = false; ctx.waiting = null;
    try { obAwaitFirstLog = false; } catch (e) {}
    ctx.d.logged = ({ wet: 'Wet nappy', dirty: 'Dirty nappy', both: 'Wet and dirty nappy' })[kind] + ' logged, just now';
    try { render(); } catch (e) {}
    next();
  }

  /* ---------- moments: privacy and the reminder primer open over whatever is there ---------- */
  /* What is typed or picked on the step, into ctx.d, so a repaint (a moment over it, then back) shows it again. */
  function capture() {
    if (!ctx || !root || ctx.mode !== 'live') return;
    readNames();
    var v = function (id) { var e = document.getElementById(id); return e ? e.value : null; };
    var dv = v('pgDate'); if (dv !== null) ctx.d.dueDate = dv;
    var pc = v('pgCountry'); if (pc) ctx.d.pcountry = pc;
    var lm = v('plLmp'); if (lm !== null && !ctx.d.lmpUnsure) ctx.d.lmp = lm;
    var me = v('obsMe'); if (me !== null) ctx.d.me = me;
    var ro = v('obsRelOther'); if (ro !== null) ctx.d.relText = ro;
  }
  function moment(id, onYes) {
    var startMoment = !onPage();
    capture();
    if (startMoment) { ctx = fresh('live', 'start'); ctx.solo = true; mount(); root.style.zIndex = '1100'; }   // over any sheet it was opened from
    ctx.saved = { path: ctx.path, extra: ctx.extra, i: ctx.i };
    ctx.moment = id; ctx.onYes = onYes || null;
    ctx.extra = [id]; ctx.path = 'moment';
    PATHS.moment = [];
    ctx.i = 0;
    enter(1);
  }
  function closeMoment() {
    if (!ctx) return;
    if (ctx.solo) { finish(); return; }
    var sv = ctx.saved || {}; ctx.moment = null; ctx.onYes = null; ctx.path = sv.path; ctx.extra = sv.extra; ctx.i = sv.i;
    paint(-1);   // a repaint only: the step's start (a count, setting up) has already run once
  }

  /* ---------- a run ---------- */
  /* A run is up only while its screen is on the page. The page can take the screen away without asking: after somebody
     leaves, index.html sweeps everything drawn until the next person's own first screen (cubbyEmptyPage, leftWatch), and a
     render still on its way from the one who left can call start() into that sweep. Its run, with no screen, would then
     answer start() for the next person, who would see nothing. So a run whose screen is gone is forgotten here, before
     anything reads it. test/onboard-story-emulator.test.js G6. */
  function onPage() {
    if (ctx && !(root && root.isConnected)) { ctx = null; root = null; busy = false; }
    return !!ctx;
  }
  function fresh(mode, path) {
    var cc = 'who'; try { cc = (state.pregnancy && state.pregnancy.country) || detectCountry(); } catch (e) {}
    return { mode: mode, path: path, i: 0, extra: [], j: {},
      d: { babies: [''], born: '', bornDate: '', country: cc, feed: '', feedPicked: false, babyIds: [], me: '', rel: '', relOther: false, relText: '', logged: '', invited: false,
        dueMode: 'due', dueDate: '', pcountry: '', pregDone: false, pregId: '', lmp: '', lmpUnsure: false, tryDone: false } };
  }
  function finish() {
    var wasLive = ctx && ctx.mode === 'live';
    var onDone = ctx && ctx.onDone;
    ctx = null; busy = false;
    var r = root; root = null;
    try { obAwaitFirstLog = false; } catch (e) {}
    if (r) {
      // the reveal: Home is already painted underneath; the story fades off it
      r.style.transition = reduce() ? 'opacity var(--mo-tap) linear' : 'opacity var(--mo-settle) var(--ease-out)';
      r.style.pointerEvents = 'none';
      requestAnimationFrame(function () { r.style.opacity = '0'; });
      setTimeout(function () { if (r.parentNode) r.parentNode.removeChild(r); }, reduce() ? 160 : 300);
    }
    if (wasLive) { try { if (window.LL) window.LL.needsIdentity = false; } catch (e) {} try { render(); } catch (e) {} }
    if (typeof onDone === 'function') { try { onDone(); } catch (e) {} }
  }

  var api = {
    /* Live, unless config/app says rollout.onboardingStory is off: then the sheets run the first open. */
    on: function () { try { return typeof rolloutOn !== 'function' || rolloutOn('onboardingStory'); } catch (e) { return true; } },
    active: function () { return onPage() && !ctx.solo; },
    live: function () { return onPage() && ctx.mode === 'live' && !ctx.solo; },
    replaying: function () { return onPage() && ctx.mode === 'replay'; },
    /* renderOnboard: the stage screen. Idempotent: a re-render while the story is up changes nothing. */
    start: function () {
      if (onPage() && !ctx.solo) return true;
      ctx = fresh('live', 'start'); mount(); enter(0); return true;
    },
    /* A partner who has just accepted an invite. onDone runs once they have said who they are. */
    join: function (info, onDone) {
      ctx = fresh('live', 'join'); ctx.j = info || {}; ctx.d.me = (info && info.me) || ''; ctx.onDone = onDone || null;
      mount(); enter(0); return true;
    },
    /* Settings > See the welcome again. The same screens, every choice inert, nothing written. */
    replay: function () {
      if (!api.canReplay()) return false;
      var LL = window.LL || {};
      if (LL.role === 'caregiver') {   // a partner saw the two join steps, never the owner's stage picker
        var mi = LL.memberInfo || {}, mem = LL.members || {}, me = mi[LL.auth && LL.auth.currentUser && LL.auth.currentUser.uid] || {}, inviter = '';
        Object.keys(mem).forEach(function (u) { if (!inviter && mem[u] === 'owner' && mi[u]) inviter = (mi[u].name ? String(mi[u].name).split(' ')[0] : '') || mi[u].relationship || ''; });
        ctx = fresh('replay', 'join'); ctx.j = { inviter: inviter, baby: ((state.babies || [])[0] || {}).name || '', me: me.name || '' };
        mount(); enter(0); return true;
      }
      var p = state.pregnancy;
      var path = (state.babies || []).length ? 'baby' : (p && !p.bornBabyId ? (p.stage === 'planning' ? 'trying' : 'expecting') : 'baby');
      ctx = fresh('replay', path); mount(); enter(0); return true;
    },
    /* No look back for a parent in the quiet state after a loss: every path would show a cub or a pregnancy
       she has lost. The Settings row is not drawn, and replay() refuses if it is reached another way. */
    canReplay: function () {
      try { if (typeof myLossHolding === 'function' && myLossHolding()) return false; } catch (e) { return false; }
      return api.on();
    },
    /* The reminder primer, before the phone's own permission prompt. onYes asks the phone. */
    /* Called by _renderView just before it paints another page (Home, or the pregnancy): the family was set up
       somewhere else while her first open was on the screen, by another phone on the same family. The story lived in #app once, and any paint replaced it;
       on document.body it has to step aside itself, or the welcome stays over the home that arrived and a second
       tap of "We have a baby" makes a second baby. Never while her own run has made something (committed, or the
       pregnancy her save just made while its "ready to tell" sheet is open), never while one of its save doors is
       running (saving: with nobody to tell, the door paints the pregnancy before it calls saved()), and never on the
       join path, a replay or a solo moment. */
    yieldToFamily: function () {
      if (!onPage() || ctx.solo || ctx.mode !== 'live' || ctx.path === 'join' || ctx.saving || committed()) return false;
      if (ctx.d.pregId && state.pregnancy && state.pregnancy.id === ctx.d.pregId) return false;   // her own, its sheet still open
      api.leave(); return true;
    },
    /* Another full-shell screen took #app (loss holding, a caregiver waiting): the story must never sit over it,
       or its Settings route is hidden. A quiet close: nothing written, the identity prompt left as it was. */
    leave: function () {
      if (!ctx || ctx.solo || ctx.mode !== 'live' || ctx.path === 'join') return;
      ctx = null; busy = false;
      var r = root; root = null;
      if (r && r.parentNode) r.parentNode.removeChild(r);
    },
    /* Somebody has left this page (index.html cubbyEmptyPage: a log out, a session ended elsewhere, taken out of the
       family). Whatever was up, in any mode, is forgotten: nothing written, no onDone, no repaint, so the next person's
       start() mounts a story of their own. Answers of hers still on their way find a different ctx and stop. */
    forget: function () {
      ctx = null; busy = false;
      var r = root; root = null;
      if (r && r.parentNode) r.parentNode.removeChild(r);
      var left = document.getElementById('obStory'); if (left && left.parentNode) left.parentNode.removeChild(left);
    },
    primer: function (onYes) { moment('primer', onYes); },
    privacy: function () { moment('privacyinfo'); },
    /* The save doors call back here once their records are ready. */
    saved: function (kind) {
      if (!onPage() || ctx.waiting !== kind) return;
      ctx.waiting = null;
      if (kind === 'pregnancy') ctx.d.pregDone = true;
      if (kind === 'trying') ctx.d.tryDone = true;
      next();
    },
    firstLogged: function () {
      if (!onPage() || ctx.waiting !== 'firstlog') return false;
      ctx.waiting = null;
      var e = (typeof babyEvents === 'function') ? babyEvents()[0] : null;
      ctx.d.logged = e ? (e.type === 'feed' ? 'Feed logged' : (e.type === 'sleep' ? 'Sleep logged' : 'Logged')) + ', just now' : 'Timer started';
      try { obAwaitFirstLog = false; } catch (er) {}
      next(); return true;
    },
    // for gates: the step order of a path and the step registry (read-only use)
    _steps: function () { return ctx ? steps() : []; },
    _ids: function () { return Object.keys(STEPS); },
    _paths: PATHS,
    _ctx: function () { return ctx; }
  };
  window.obStory = api;
  window.cubbyWelcomeAgain = api.replay;   // Settings > See the welcome again (UI_ACTIONS.openWelcomeAgain)
})();
