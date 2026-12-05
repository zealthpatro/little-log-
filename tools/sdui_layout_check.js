#!/usr/bin/env node
/* Layer 2 of docs/plans/2026-10-09-ADR-001-sdui.md: config/app may now carry words for the Pro sheet
 * and one card for home (config.layout). It reaches every phone with no deploy and no review, and a
 * mistake in it is not loud: a validator that loosens, a card that drifts above a due dose, an offer
 * that shows during loss holding, a sheet that quietly loses today's words when the document is
 * missing, none of these fail anything a person would notice on the day. So the contract is written
 * here and the real code is held to it:
 *   - no layout, or a broken one, draws exactly today's Pro sheet and no card
 *   - layout.v must be exactly 1; text is plain (no markup, backticks, backslashes, control
 *     characters or edge spaces) and capped per slot; apostrophes, quotes and & are allowed because
 *     every component escapes what it prints
 *   - the feature list and the card are all or nothing: half a list or half a card never renders
 *   - glyphs, card icons, tints, views and actions come from closed lists; a read is a slug
 *   - the server card sits after the alerts whatever home.order says, and only there
 *   - the card never shows during loss holding or after a pregnancy loss, and "Not now" holds
 *   - it takes its turn in home's one-card queue (board 6): after Get started, the celebrations and the
 *     guide, before the nudge, coach mark, tips and good read; it is built only while nothing holds the
 *     place and never in quiet hours, and spends home's one-mark-per-session ask budget
 *     (CubbyTeach.askMark) only once everything else has said it may show
 *   - the closed lists in the code ARE the lists here (a widened list is red, not just a bad value), every
 *     card icon has a drawing in the real icon registry, and every tint is a declared colour in both themes
 *   - each card action re-checks its own argument when tapped
 *   - the iPhone app never offers the web checkout (Apple 3.1.1)
 *   - iPhone 1.0 (4 Dec 2026): inside the iPhone app every extra is free and nothing mentions Pro (no
 *     sheet, Settings row, Pro card, billing portal or Pro teach row); Android and the web keep Pro
 *   - it reports itself first-party (home_card.prompted): shown once a visit, tapped only when its action
 *     runs, dismissed on Not now, and every event it sends passes the phone's own usage allowlist
 *
 * Static: it lifts the config core, the component block, PRO_FEATURES and openPro out of
 * app/index.html and runs them together in a vm, no browser. The probes are plain text.
 *
 *   node tools/sdui_layout_check.js               check the tree
 *   node tools/sdui_layout_check.js --self-test   first break the source many ways and require each
 *                                                 break to turn its own check red, then check the tree
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SELF_TEST = process.argv.includes('--self-test');

/* THE SPEC. Written here, not read from the code it checks. */
const GLYPHS = ['frames', 'heart', 'mic', 'moon', 'palette', 'report', 'sparkle', 'star'];
const CARD_ICONS = ['bell', 'book', 'heart', 'moon', 'note', 'star', 'sun'];
const TINTS = ['diaper', 'feed', 'med', 'note', 'preg', 'pump', 'sleep', 'star'];
const VIEWS = ['album', 'health', 'log'];
// Today's Pro sheet, word for word, as a parent reads it with no config. A default that drifts is red.
const TODAY = {
  intro: 'The essentials, your data and your privacy stay free, always. Pro brings hands-free voice logging, a doctor-ready summary for every visit, and the keepsake studio.',
  note: 'Every treat comes with a free taste or two, so try before you decide',
  register: 'Register for Pro',
  features: [
    ['🎙️', 'Voice logging & notes', 'Just say it, "fed her 120ml" or a quick note for the circle, and Cubby writes the entry for you. Hands-free for the arms-full, 3am moments.'],
    ['📄', 'Doctor visit report (PDF)', 'A clean summary to bring to every appointment: recent days, growth, vaccines, medicines, and your pregnancy health log.'],
    ['🖼️', 'Then & Now + watermark-free', 'Side-by-side keepsakes, and your shares without the "made with Cubby" mark.'],
    ['🎨', 'The full keepsake studio', 'Every template, font and palette, portrait and story formats, the whole sticker set.'],
    ['✨', 'Auto-enhance & background cutout', 'One-tap polish and sticker-style cutouts, all on your device.']
  ],
  annual: 'Start 7-day free trial · $90 a year',
  monthly: 'Or pay $9 a month',
  checkoutNote: 'Cancel anytime in the trial and pay nothing. One plan covers your whole family.'
};
const NOW = new Date(2026, 10, 16, 12, 0, 0).getTime();   // pinned to a DAY and an hour: 16 Nov 2026, noon
const PROBE = `Night feeds, "together" & it's fine`;      // plain text with the characters prose needs
const CARD = { id: 'night-feeds', icon: 'moon', tint: 'sleep', title: 'Sharing the night feeds',
  body: `A two-minute read on splitting nights with your partner, and how Cubby shows who did what.`,
  button: 'Read it', action: 'open.read', arg: 'sharing-night-feeds' };
const SHEET = { intro: 'Pro is on its way.', note: 'Try every treat first.', register: 'Count me in',
  annual: 'Start the trial, yearly', monthly: 'Or monthly', checkoutNote: 'Cancel in the trial, pay nothing.',
  features: [{ icon: 'mic', title: 'Voice notes', sub: 'Say it, Cubby logs it.' }, { icon: 'report', title: 'The doctor report', sub: 'One page for every visit.' }] };

const sorted = (a) => a.slice().sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = (o) => JSON.parse(JSON.stringify(o));
const decode = (s) => s.replace(/<[^>]*>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

function slice(src, start, end, label) {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`cannot find ${label} (${JSON.stringify(start)}) in app/index.html`);
  const j = src.indexOf(end, i + start.length);
  if (j < 0) throw new Error(`cannot find the end of ${label} in app/index.html`);
  return src.slice(i, j + end.length);
}

/* Everything layer 2 touches, in one fresh context per load, with recorders for what it calls out to. */
function load(src, opts) {
  const o = Object.assign({ loss: false, pregLoss: false, stage: 'baby', pro: false, native: false, ios: false, seen: [], reads: {}, layout: null, checkoutUrl: '', mark: true, selling: false, compiled: {} }, opts || {});
  // selling: PRO_SELLING as a later release will set it; compiled: checkoutUrl / portalUrl written into PRO_CFG in code
  const sw = (text, from, to, what) => { if (text.split(from).length !== 2) throw new Error('cannot find ' + what + ' exactly once'); return text.replace(from, () => to); };
  const defaults = [
    Object.keys(o.compiled).reduce((t, k) => {
      const m = t.match(new RegExp('\\b' + k + ":[ \\t]*'',", 'g'));
      if (!m || m.length !== 1) throw new Error('cannot find PRO_CFG.' + k + ' exactly once');
      return t.replace(m[0], () => k + ': ' + JSON.stringify(o.compiled[k]) + ',');
    }, slice(src, 'const PRO_CFG = {', '\n};', 'PRO_CFG')),
    slice(src, 'const PRO_LAUNCH =', ';', 'PRO_LAUNCH'),
    slice(src, 'const PRO_TASTE=', ';', 'PRO_TASTE')
  ].join('\n');
  let core = slice(src, 'const CONFIG_KEY', '\nconst AVATAR_COLORS', 'the remote config core').replace(/\nconst AVATAR_COLORS$/, '');
  if (o.selling) core = sw(core, 'const PRO_SELLING = false;', 'const PRO_SELLING = true;', 'the compiled PRO_SELLING switch');
  const esc = slice(src, 'function escapeHtml(s){', '\n', 'escapeHtml');
  const comp = slice(src, 'const UI_ACTIONS=', '/* ---------- HOME ---------- */', 'the component block').replace('/* ---------- HOME ---------- */', '');
  const feats = slice(src, 'const PRO_FEATURES = [', '\n];', 'PRO_FEATURES');
  const openPro = slice(src, 'function openPro(lockedFeature, tastedOut, entry){', '\n}\n', 'openPro');
  const calls = [], sheets = [], anchors = [], marks = [], tracks = [];
  const rec = (name) => function () { calls.push([name, Array.from(arguments)]); };
  const store = {};
  const ctx = {
    I: { moon: '<svg data-i="moon"></svg>', star: '<svg data-i="star"></svg>', heart: '<svg data-i="heart"></svg>', note: '<svg data-i="note"></svg>',
      sun: '<svg data-i="sun"></svg>', bell: '<svg data-i="bell"></svg>', book: '<svg data-i="book"></svg>', chev: '<svg data-i="chev"></svg>' },
    now: () => NOW,
    window: { LL: {}, CubbyTeach: { askMark: (id) => { marks.push(id); return o.mark; } }, cubbyTrack: (name, props) => tracks.push([name, props]) },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    document: {
      addEventListener: () => {},
      body: { appendChild: () => {} },
      createElement: () => { const a = { click() { anchors.push({ href: a.href, target: a.target, rel: a.rel }); }, remove() {} }; return a; }
    },
    hasSeen: (k) => o.seen.indexOf(k) >= 0,
    markSeen: rec('markSeen'), render: rec('render'), go: rec('go'), openReadCarousel: rec('openReadCarousel'),
    myLossHolding: () => (o.loss ? { at: 1 } : null), pregAfterLoss: () => o.pregLoss,
    stageOf: () => o.stage, activeBaby: () => ({ id: 'b1' }),
    readBySlug: (s) => (Object.prototype.hasOwnProperty.call(o.reads, s) ? o.reads[s] : null),
    readUrl: (s) => '/articles/' + s + '/',
    cubbyStep: rec('cubbyStep'), funnelStage: () => 'baby', isPro: () => o.pro, isNativeApp: () => o.native, proHidden: () => o.ios,
    openSheet: (html) => sheets.push(html), fmtDue: () => ''
  };
  vm.createContext(ctx);
  vm.runInContext([defaults, core, esc, comp, feats, openPro,
    'this.api = { cubbyConfigClean, cubbyApplyConfig, cubbyLayoutClean, layoutFor, homeOrder, HOME_WIDGETS, serverCard, serverCardGo, openPro, UI_ACTIONS, serverCardTrack, proCfg,',
    '  lists: { glyphs: Object.keys(LAYOUT_GLYPHS), cardIcons: LAYOUT_CARD_ICONS, tints: LAYOUT_TINTS, views: LAYOUT_VIEWS, proParts: LAYOUT_PRO_PARTS } };'].join('\n'), ctx);
  const api = ctx.api;
  api.cubbyApplyConfig({ pro: Object.assign(o.checkoutUrl ? { checkoutUrl: o.checkoutUrl } : {}, o.portalUrl ? { portalUrl: o.portalUrl } : {}), layout: o.layout }, true);
  return { api, ctx, calls, sheets, anchors, marks, tracks };
}
const layout = (extra) => Object.assign({ v: 1 }, extra || {});
const withCard = (patch) => layout({ homeCard: Object.assign(clone(CARD), patch || {}) });

const CHECKS = [
  ['no layout, or a broken one, means no layout at all', (src) => {
    const wrong = [];
    [undefined, null, 'free', [], 7, {}, { v: 1 }, { v: 1, proSheet: {}, homeCard: {} }, { v: 1, html: '<p>' }].forEach((raw) => {
      const { api } = load(src, { layout: raw });
      const out = api.cubbyConfigClean({ layout: raw });
      if ('layout' in out) wrong.push(JSON.stringify(raw) + ' kept a layout key: ' + JSON.stringify(out.layout));
      if (api.layoutFor('proSheet') !== null || api.layoutFor('homeCard') !== null) wrong.push(JSON.stringify(raw) + ' left a surface set');
    });
    return wrong.length ? wrong : true;
  }],

  ['a complete layout is kept exactly (the companion: real copy with apostrophes, quotes and & passes)', (src) => {
    const { api } = load(src);
    const raw = layout({ proSheet: Object.assign(clone(SHEET), { intro: PROBE }), homeCard: Object.assign(clone(CARD), { title: PROBE, stages: ['baby'], from: '2026-11-01', until: '2026-12-31' }) });
    const want = { proSheet: raw.proSheet, homeCard: raw.homeCard };
    const wrong = [];
    const out = api.cubbyLayoutClean(raw);
    if (!same(out, want)) wrong.push('the layout cleaner returned ' + JSON.stringify(out));
    // And through the path the app takes: the whole-document cleaner, then the accessor.
    const { api: live } = load(src, { layout: raw });
    if (!same(live.cubbyConfigClean({ layout: raw }).layout, want)) wrong.push('cubbyConfigClean dropped or changed it');
    if (!same(live.layoutFor('proSheet'), want.proSheet) || !same(live.layoutFor('homeCard'), want.homeCard)) wrong.push('layoutFor does not hand it on');
    return wrong.length ? wrong : true;
  }],

  ['layout.v must be exactly 1', (src) => {
    const { api } = load(src);
    const wrong = [];
    [0, 2, '1', 1.5, null, undefined].forEach((v) => {
      const out = api.cubbyLayoutClean({ v, proSheet: { intro: 'Hello' } });
      if (out !== null) wrong.push('v=' + JSON.stringify(v) + ' was accepted');
    });
    if (!api.cubbyLayoutClean({ v: 1, proSheet: { intro: 'Hello' } })) wrong.push('v=1 was refused');
    return wrong.length ? wrong : true;
  }],

  ['a text slot that is not plain text, or too long, is dropped on its own', (src) => {
    const { api } = load(src);
    const wrong = [];
    const caps = { intro: 320, note: 160, register: 40, annual: 60, monthly: 60, checkoutNote: 200 };
    Object.keys(caps).forEach((k) => {
      ['<b>x</b>', 'a > b', 'tick `x`', 'back\\slash', 'line\nbreak', 'tab\tx', ' edge', 'edge ', '', 'x'.repeat(caps[k] + 1)].forEach((bad) => {
        const out = api.cubbyLayoutClean({ v: 1, proSheet: { [k]: bad, note: k === 'note' ? bad : 'Kept' } });
        const p = (out && out.proSheet) || {};
        if (k in p && p[k] === bad) wrong.push(k + ' kept ' + JSON.stringify(bad.slice(0, 20)));
        if (k !== 'note' && p.note !== 'Kept') wrong.push(k + ': a bad slot took its neighbour with it');
      });
      const max = 'x'.repeat(caps[k]);
      const ok = api.cubbyLayoutClean({ v: 1, proSheet: { [k]: max } });
      if (!ok || !ok.proSheet || ok.proSheet[k] !== max) wrong.push(k + ' refused ' + caps[k] + ' characters, its cap');
    });
    return wrong.length ? wrong : true;
  }],

  ['the feature list is all or nothing, 1 to 6 rows, each a known glyph and two plain strings', (src) => {
    const { api } = load(src);
    const wrong = [];
    const row = (icon, title, sub) => ({ icon, title, sub });
    const good = [row('mic', 'Voice', 'Say it.')];
    const bad = [
      [], new Array(7).fill(row('mic', 'Voice', 'Say it.')),
      [row('mic', 'Voice', 'Say it.'), row('bomb', 'X', 'Y')],
      [row('constructor', 'X', 'Y')], [row('__proto__', 'X', 'Y')], [row('toString', 'X', 'Y')],
      [row('mic', '<b>x</b>', 'Y')], [row('mic', 'X', 'x'.repeat(201))], [row('mic', 'x'.repeat(61), 'Y')],
      [row('mic', 'Voice', 'Say it.'), 'mic'], 'mic'
    ];
    bad.forEach((f) => {
      const out = api.cubbyLayoutClean({ v: 1, proSheet: { features: f, note: 'Kept' } });
      if (!out || !out.proSheet || out.proSheet.note !== 'Kept') wrong.push('a bad list took the note with it');
      else if ('features' in out.proSheet) wrong.push('kept ' + JSON.stringify(f).slice(0, 80));
    });
    GLYPHS.forEach((g) => { const out = api.cubbyLayoutClean({ v: 1, proSheet: { features: [row(g, 'T', 'S')] } }); if (!out) wrong.push('refused glyph ' + g); });
    const six = api.cubbyLayoutClean({ v: 1, proSheet: { features: new Array(6).fill(row('mic', 'T', 'S')) } });
    if (!six || six.proSheet.features.length !== 6) wrong.push('refused six rows');
    const extra = api.cubbyLayoutClean({ v: 1, proSheet: { features: [Object.assign(row('mic', 'T', 'S'), { html: '<p>' })] } });
    if (!extra || 'html' in extra.proSheet.features[0]) wrong.push('carried an extra key in a row');
    if (!api.cubbyLayoutClean({ v: 1, proSheet: { features: good } })) wrong.push('refused a good one-row list');
    return wrong.length ? wrong : true;
  }],

  ['the card is all or nothing: closed icons, tints, actions, views; a read is a slug', (src) => {
    const { api } = load(src);
    const wrong = [];
    const bad = [
      { id: undefined }, { id: 'Night Feeds' }, { id: 'a--b' }, { id: 'x'.repeat(41) }, { icon: 'chev' }, { icon: '__proto__' }, { icon: 'constructor' },
      { tint: 'danger' }, { tint: 'line' }, { tint: 'sleep;color:red' }, { title: '<i>x</i>' }, { title: '' }, { title: 'x'.repeat(61) },
      { body: 'x'.repeat(201) }, { button: 'x'.repeat(33) }, { button: undefined }, { action: 'eval' }, { action: 'pro.checkout.annual' },
      { action: 'pro.open', arg: 'x' }, { action: 'open.view', arg: 'home' }, { action: 'open.view', arg: 'settings' },
      { action: 'open.view', arg: '__proto__' }, { action: 'open.read', arg: '../secret' }, { action: 'open.read', arg: 'A-b' },
      { action: 'open.read', arg: undefined }, { stages: [] }, { stages: ['pregnancy'] }, { stages: ['baby', 'baby'] }, { stages: 'baby' },
      { from: '16/11/2026' }, { until: 20261231 }
    ];
    bad.forEach((patch) => {
      const raw = withCard(patch); Object.keys(patch).forEach((k) => { if (patch[k] === undefined) delete raw.homeCard[k]; });
      const out = api.cubbyLayoutClean(raw);
      if (out && out.homeCard) wrong.push('kept a card with ' + JSON.stringify(patch).slice(0, 60));
    });
    CARD_ICONS.forEach((i) => { if (!api.cubbyLayoutClean(withCard({ icon: i }))) wrong.push('refused icon ' + i); });
    TINTS.forEach((t) => { if (!api.cubbyLayoutClean(withCard({ tint: t }))) wrong.push('refused tint ' + t); });
    VIEWS.forEach((v) => { if (!api.cubbyLayoutClean(withCard({ action: 'open.view', arg: v }))) wrong.push('refused view ' + v); });
    const pro = withCard({ action: 'pro.open' }); delete pro.homeCard.arg;
    if (!api.cubbyLayoutClean(pro)) wrong.push('refused pro.open with no argument');
    const extra = api.cubbyLayoutClean(withCard({ html: '<p>', onclick: 'x' }));
    if (!extra || 'html' in extra.homeCard || 'onclick' in extra.homeCard) wrong.push('carried an extra key on the card');
    return wrong.length ? wrong : true;
  }],

  ['the server card sits after the alerts, whatever home.order says', (src) => {
    const wrong = [];
    const { api: base } = load(src);
    const ids = base.HOME_WIDGETS.feed.map((w) => w[0]);
    for (let i = 0; i < ids.length; i++) {
      // Every placement of 'server' at the front of a configured order, with alerts pushed to the end too.
      [['server'].concat(ids.slice(0, i)), ids.slice(0, i).concat(['server']), ['server', 'away', 'alerts'], ['alerts'].concat(ids.filter((x) => x !== 'alerts'))].forEach((order) => {
        const { api } = load(src);
        api.cubbyApplyConfig({ home: { order: { feed: order } } }, true);
        const got = api.homeOrder('feed');
        if (got.indexOf('server') < got.indexOf('alerts')) wrong.push('server above alerts for ' + order.join(','));
        if (!same(sorted(got), sorted(ids)) || got.length !== ids.length) wrong.push('lost or invented a widget for ' + order.join(','));
      });
    }
    return wrong.length ? [...new Set(wrong)].slice(0, 6) : true;
  }],

  ['home registers the server card right after the alerts, unlocked, and renderHome builds it in its turn of the one-card queue', (src) => {
    const wrong = [];
    const { api } = load(src);
    const feed = api.HOME_WIDGETS.feed;
    const a = feed.findIndex((w) => w[0] === 'alerts'), s = feed.findIndex((w) => w[0] === 'server');
    if (s !== a + 1) wrong.push('default feed order puts server at ' + s + ', alerts at ' + a);
    if (s >= 0 && feed[s][1] !== 0) wrong.push('server is locked, so config could never hide a bad card');
    const fn = slice(src, 'function renderHome(){', '\n}\n', 'renderHome');
    // Built in one place only: serverCard() spends the session's one ask, so an eager build before the
    // queue would spend it on a card that then waits.
    const calls = (fn.match(/[=:?(&|][ \t]*serverCard\(\)/g) || []).length;   // call sites, not the comments naming it
    if (calls !== 1) wrong.push('renderHome calls serverCard() ' + calls + ' times, not once');
    const m = /\n(\s*)w\.server\s*=\s*\((.*)\)\s*\?\s*serverCard\(\)\s*:\s*'';/.exec(fn);
    if (!m) wrong.push('renderHome does not build w.server from serverCard() behind a condition');
    else ['!kept', '!quiet', "!homeHidden('server')"].forEach((t) => { if (m[2].split('&&').map((x) => x.trim()).indexOf(t) < 0) wrong.push('the card is built without ' + t); });
    // Its turn: after Get started, the celebrations and the guide; it takes the place; the rest come after.
    const at = (t) => fn.indexOf(t);
    const build = m ? m.index : -1, take = at("waits('server', w.server)");
    const before = ["waits('get-started'", 'gentle.forEach(', "waits('guide', w.guide)"];
    before.forEach((t) => { if (at(t) < 0 || build < 0 || at(t) > build) wrong.push('the card is not built after ' + t); });
    if (take < 0 || take < build) wrong.push('the card does not take its place in the queue once built');
    const rest = at("['nudge','coach','tips','good-read'].forEach(");
    if (rest < 0 || rest < take) wrong.push('the nudge, coach mark, tips and good read do not wait behind the card');
    return wrong.length ? [...new Set(wrong)] : true;
  }],

  ['the card draws escaped words and named actions, stays away when it should, and asks the budget last', (src) => {
    const wrong = [];
    const show = (opts) => load(src, Object.assign({ layout: withCard({ title: PROBE, body: PROBE, button: 'Read "it"' }) }, opts)).api.serverCard();
    const html = show();
    if (!html) return ['no card with a valid layout'];
    if (/"together"|it's|& it/.test(html)) wrong.push('printed a raw quote, apostrophe or ampersand');
    if (decode(html).indexOf(PROBE) < 0) wrong.push('the title does not read back as typed');
    if (!/data-act="serverCardGo" data-args="\[&quot;open\.read&quot;,&quot;sharing-night-feeds&quot;\]"/.test(html)) wrong.push('the button does not carry its action and slug as data');
    if (!/data-act="serverCardDismiss" data-args="\[&quot;night-feeds&quot;\]"/.test(html)) wrong.push('Not now does not carry the card id');
    if (/\son[a-z]+=/i.test(html)) wrong.push('the card carries an inline handler');
    if (html.indexOf('<svg data-i="moon"></svg>') < 0 || html.indexOf('background:var(--sleep-soft);color:var(--sleep)') < 0) wrong.push('icon or tint not drawn from the registry');
    if (!/^<div class="coach">/.test(html)) wrong.push('not the existing .coach card');
    if (load(src).api.serverCard() !== '') wrong.push('drew a card with no layout');
    if (show({ loss: true }) !== '') wrong.push('drew a card during loss holding');
    if (show({ pregLoss: true }) !== '') wrong.push('drew a card after a pregnancy loss');
    if (show({ seen: ['card_night-feeds'] }) !== '') wrong.push('drew a card she waved away');
    if (show({ seen: ['card_other-card'] }) === '') wrong.push('another card\'s Not now hid this one');
    const staged = (stage, stages) => load(src, { stage, layout: withCard({ stages }) }).api.serverCard();
    if (staged('child', ['baby']) !== '' || staged('baby', ['baby']) === '') wrong.push('stages not honoured');
    const dated = (from, until) => load(src, { layout: withCard(Object.assign({}, from ? { from } : {}, until ? { until } : {})) }).api.serverCard();
    if (dated('2026-11-17') !== '' || dated(null, '2026-11-15') !== '') wrong.push('drew a card outside its dates');
    if (dated('2026-11-16') === '' || dated(null, '2026-11-16') === '') wrong.push('dates exclude their own day');
    // The ask budget: one mark a session, shared with the coach marks and the install card.
    const L = load(src, { layout: withCard() });
    if (L.api.serverCard() === '' || !same(L.marks, ['server:night-feeds'])) wrong.push('a card that may show did not ask the budget as server:<id>: ' + JSON.stringify(L.marks));
    if (load(src, { layout: withCard(), mark: false }).api.serverCard() !== '') wrong.push('drew a card the ask budget refused');
    [{ loss: true }, { pregLoss: true }, { seen: ['card_night-feeds'] }, { stage: 'child', layout: withCard({ stages: ['baby'] }) }, { layout: withCard({ until: '2026-11-15' }) }].forEach((opts) => {
      const M = load(src, Object.assign({ layout: withCard() }, opts));
      M.api.serverCard();
      if (M.marks.length) wrong.push('spent the session\'s mark on a card that could not show: ' + JSON.stringify(opts).slice(0, 60));
    });
    return wrong.length ? wrong : true;
  }],

  ['each card action re-checks what it was given', (src) => {
    const wrong = [];
    const go = (action, arg, reads) => { const L = load(src, { reads: reads || {} }); L.ctx.openPro = function () { L.calls.push(['openPro', Array.from(arguments)]); }; L.api.serverCardGo(action, arg); return { calls: L.calls.map((c) => [c[0], c[1]]), anchors: L.anchors }; };
    const exact = (v) => JSON.stringify(v, (k, x) => (x === undefined ? '<undefined>' : x));
    let r = go('pro.open');
    if (exact(r.calls) !== exact([['openPro', [undefined, undefined, 'other']]])) wrong.push('pro.open made ' + exact(r.calls));
    VIEWS.forEach((v) => { r = go('open.view', v); if (!same(r.calls, [['go', [v]]])) wrong.push('open.view ' + v + ' made ' + JSON.stringify(r.calls)); });
    ['home', 'settings', '__proto__', '', 7, null].forEach((v) => { r = go('open.view', v); if (r.calls.length) wrong.push('open.view ' + JSON.stringify(v) + ' went somewhere'); });
    r = go('open.read', 'sharing-night-feeds', { 'sharing-night-feeds': { s: 'sharing-night-feeds', k: ['a', 'b'] } });
    if (!same(r.calls, [['openReadCarousel', ['sharing-night-feeds']]])) wrong.push('a quick read did not open its carousel: ' + JSON.stringify(r.calls));
    r = go('open.read', 'sharing-night-feeds', { 'sharing-night-feeds': { s: 'sharing-night-feeds', k: ['a'] } });
    if (r.calls.length || !same(r.anchors, [{ href: '/articles/sharing-night-feeds/', target: '_blank', rel: 'noopener' }])) wrong.push('a plain read did not open its article: ' + JSON.stringify(r));
    ['../secret', 'javascript:x', 'A', 'a--b', '', 'x'.repeat(81), 7].forEach((s) => { r = go('open.read', s); if (r.calls.length || r.anchors.length) wrong.push('open.read ' + JSON.stringify(s).slice(0, 30) + ' opened something'); });
    ['eval', 'pro.checkout.annual', '__proto__', undefined].forEach((a) => { r = go(a, 'log'); if (r.calls.length || r.anchors.length) wrong.push('action ' + JSON.stringify(a) + ' did something'); });
    return wrong.length ? wrong : true;
  }],

  ['with no layout the Pro sheet says exactly what it says today; with one, only the slots change', (src) => {
    const wrong = [];
    const sheet = (opts, args) => { const L = load(src, opts); L.api.openPro.apply(null, args || []); return L.sheets[L.sheets.length - 1] || ''; };
    const plain = decode(sheet());
    [TODAY.intro, TODAY.note, TODAY.register].concat(TODAY.features.map((f) => f[0] + ' ' + f[1] + ' ' + f[2])).forEach((t) => {
      if (plain.indexOf(t) < 0) wrong.push('today\'s sheet lost: ' + t.slice(0, 50));
    });
    const order = TODAY.features.map((f) => plain.indexOf(f[1]));
    if (order.some((x, i) => i && x < order[i - 1])) wrong.push('today\'s feature rows changed order');
    const buy = decode(sheet({ selling: true, checkoutUrl: 'https://cubby-billing.workers.dev/checkout' }));
    [TODAY.annual, TODAY.monthly, TODAY.checkoutNote].forEach((t) => { if (buy.indexOf(t) < 0) wrong.push('today\'s checkout lost: ' + t); });
    const custom = decode(sheet({ layout: layout({ proSheet: clone(SHEET) }) }));
    [SHEET.intro, SHEET.note, SHEET.register, '🎙️ Voice notes Say it, Cubby logs it.', '📄 The doctor report One page for every visit.'].forEach((t) => {
      if (custom.indexOf(t) < 0) wrong.push('the layout did not print: ' + t);
    });
    if (custom.indexOf(TODAY.features[2][1]) >= 0) wrong.push('a layout feature list was merged with today\'s instead of replacing it');
    const lead = decode(sheet({ layout: layout({ proSheet: clone(SHEET) }) }, ['voice logging']));
    if (lead.indexOf('voice logging is a Pro treat.') < 0) wrong.push('the locked-feature lead-in stopped being compiled');
    const raw = sheet({ layout: layout({ proSheet: { intro: PROBE } }) });
    if (/"together"|it's|& it/.test(raw)) wrong.push('a layout slot printed raw');
    const proBuy = decode(sheet({ selling: true, checkoutUrl: 'https://cubby-billing.workers.dev/checkout', layout: layout({ proSheet: clone(SHEET) }) }));
    [SHEET.annual, SHEET.monthly, SHEET.checkoutNote].forEach((t) => { if (proBuy.indexOf(t) < 0) wrong.push('the layout did not word checkout: ' + t); });
    return wrong.length ? wrong : true;
  }],

  ['the iPhone app never offers the web checkout (Apple 3.1.1), and once it opens says Pro is here, with no link', (src) => {
    const wrong = [];
    const html = (native, url, joined) => {
      const L = load(src, { native, selling: true, checkoutUrl: url === undefined ? 'https://cubby-billing.workers.dev/checkout' : url });
      if (joined) L.ctx.localStorage.setItem('cubby-pro-waitlist', '1');
      L.api.openPro(); return L.sheets[0] || '';
    };
    const HERE = "Cubby Pro is here. It isn't sold inside the app yet, and everything you use today stays free.";
    // Selling open on the web, inside the app (the founder's choice, 28 Nov): the plain line, nothing to tap.
    [false, true].forEach((joined) => {
      const a = html(true, undefined, joined), t = decode(a), who = joined ? 'a registered parent' : 'a parent';
      if (/startProCheckout/.test(a)) wrong.push('the app offers checkout to ' + who);
      if (/joinProWaitlist/.test(a)) wrong.push('the app still asks ' + who + ' to register once selling is open');
      if (/href=|https?:|little-cubby|workers\.dev|lemonsqueezy/i.test(a)) wrong.push('the app sheet points ' + who + ' somewhere else to buy');
      if (/arrives|the moment it opens|No charge today/.test(t)) wrong.push('the app tells ' + who + ' a launch that has happened is still coming');
      if (t.indexOf(HERE) < 0) wrong.push('the app does not tell ' + who + ' that Pro is here');
    });
    // Before selling opens, the app keeps today's register path, word for word.
    const before = html(true, '');
    if (!/joinProWaitlist/.test(before) || decode(before).indexOf(HERE) >= 0) wrong.push('the app lost the register path before selling opens');
    if (!/startProCheckout\('annual'\)/.test(html(false))) wrong.push('the web sheet lost checkout (the companion: the matcher can see it)');
    if (decode(html(false)).indexOf(HERE) >= 0) wrong.push('the web sheet, which can sell, says Pro is not sold here');
    const fn = slice(src, 'async function startProCheckout(plan){', '\n}\n', 'startProCheckout');
    if (!/if\(!proCfg\('checkoutUrl'\) \|\| isNativeApp\(\)\)\{ openPro\(undefined,undefined,'rerender'\); return; \}/.test(fn)) wrong.push('startProCheckout does not refuse inside the app');
    return wrong.length ? wrong : true;
  }],

  ['the closed lists are exactly the spec, every card icon is drawn, every tint is a colour in both themes', (src) => {
    const wrong = [];
    const L = load(src).api.lists;
    [['glyphs', GLYPHS], ['card icons', CARD_ICONS], ['tints', TINTS], ['views', VIEWS]].forEach(([k, spec]) => {
      const got = L[k === 'card icons' ? 'cardIcons' : k];
      if (!same(sorted(Array.from(got)), sorted(spec)) || new Set(got).size !== got.length) wrong.push('the code\'s ' + k + ' are ' + JSON.stringify(Array.from(got)) + ', the spec says ' + JSON.stringify(spec));
    });
    // The real icon registry, not the stub the other checks draw with.
    const ctx = {}; vm.createContext(ctx);
    vm.runInContext(slice(src, 'const I = {', '\n};', 'the icon registry I') + ';this.I = I;', ctx);
    CARD_ICONS.forEach((k) => { if (!Object.prototype.hasOwnProperty.call(ctx.I, k) || !/^<svg[\s>]/.test(ctx.I[k])) wrong.push('card icon ' + k + ' has no drawing in I'); });
    TINTS.forEach((t) => {
      [t, t + '-soft'].forEach((v) => {
        const n = (src.match(new RegExp('(^|[;{\\s])--' + v + '\\s*:', 'g')) || []).length;
        if (n < 2) wrong.push('--' + v + ' is declared ' + n + ' time(s); a card tint needs it in the day and the night theme');
      });
    });
    return wrong.length ? wrong : true;
  }],

  ['the card reports itself: shown once a visit, tapped when its action runs, dismissed on Not now, all inside the allowlist', (src) => {
    const wrong = [];
    // The phone's own allowlist, generated from workers/usage/core.mjs, is what cubbyTrack keeps or drops.
    const actx = { window: {} }; vm.createContext(actx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/usage-allowlist.js'), 'utf8'), actx);
    const spec = (actx.window.CUBBY_USAGE_ALLOWLIST || { events: {} }).events['home_card.prompted'];
    if (!spec) return ['home_card.prompted is not in app/usage-allowlist.js, so the phone would drop every one'];
    const allowed = ([name, props]) => name === 'home_card.prompted' && props && Object.keys(props).length === Object.keys(spec.props).length
      && Object.keys(spec.props).every((k) => spec.props[k].enum && spec.props[k].enum.indexOf(props[k]) >= 0);
    const L = load(src, { layout: withCard({ action: 'pro.open', arg: undefined }) });
    L.api.serverCard(); L.api.serverCard(); L.api.serverCard();
    if (!same(L.tracks, [['home_card.prompted', { outcome: 'shown', action: 'pro_open' }]])) wrong.push('three renders sent ' + JSON.stringify(L.tracks) + ', not one shown');
    [{ loss: true }, { seen: ['card_night-feeds'] }, { mark: false }].forEach((opts) => {
      const M = load(src, Object.assign({ layout: withCard() }, opts)); M.api.serverCard();
      if (M.tracks.length) wrong.push('a card that did not draw reported ' + JSON.stringify(M.tracks) + ' for ' + JSON.stringify(opts));
    });
    const tap = (action, arg, reads) => { const T = load(src, { reads: reads || {} }); T.ctx.openPro = () => {}; T.api.serverCardGo(action, arg); return T.tracks; };
    if (!same(tap('pro.open'), [['home_card.prompted', { outcome: 'tapped', action: 'pro_open' }]])) wrong.push('pro.open did not report one tap');
    if (!same(tap('open.view', 'album'), [['home_card.prompted', { outcome: 'tapped', action: 'open_view' }]])) wrong.push('open.view did not report one tap');
    if (!same(tap('open.read', 'sharing-night-feeds', { 'sharing-night-feeds': { k: ['a', 'b'] } }), [['home_card.prompted', { outcome: 'tapped', action: 'open_read' }]])) wrong.push('open.read did not report one tap');
    [['open.view', 'settings'], ['open.read', '../x'], ['eval', 'log']].forEach(([a, g]) => { const t = tap(a, g); if (t.length) wrong.push(a + ' ' + g + ' went nowhere but reported ' + JSON.stringify(t)); });
    const D = load(src, { layout: withCard() }); D.api.UI_ACTIONS.serverCardDismiss('night-feeds');
    if (!same(D.tracks, [['home_card.prompted', { outcome: 'dismissed', action: 'open_read' }]])) wrong.push('Not now reported ' + JSON.stringify(D.tracks));
    const X = load(src, { layout: withCard() }); X.api.UI_ACTIONS.serverCardDismiss('another-card');
    if (X.tracks.length) wrong.push('a Not now for a card that is not the live one reported ' + JSON.stringify(X.tracks));
    const all = [].concat(L.tracks, tap('pro.open'), tap('open.view', 'log'), D.tracks);
    all.forEach((t) => { if (!allowed(t)) wrong.push('the allowlist would drop ' + JSON.stringify(t)); });
    return wrong.length ? wrong : true;
  }],
  ['the iPhone app shows no Pro and every extra is free in it; Android and the web keep Pro', (src, td) => {
    const wrong = [];
    // the real isIOSApp, proHidden and isPro, on each platform
    const fns = ['function isIOSApp(){', 'function proHidden(){'].map((h) => slice(src, h, '\n', h)).join('\n')
      + '\n' + slice(src, 'function isPro(){', '\n}\n', 'isPro');
    const plat = (cap) => {
      const c = { window: { Capacitor: cap, LL: {} }, localStorage: { getItem: () => null }, now: () => NOW };
      vm.createContext(c); vm.runInContext(fns + '\nthis.r = { ios: isIOSApp(), hidden: proHidden(), pro: isPro() };', c);
      return c.r;
    };
    const native = (p) => ({ isNativePlatform: () => true, getPlatform: () => p });
    const ios = plat(native('ios')), android = plat(native('android')), web = plat(undefined);
    if (!(ios.hidden && ios.pro)) wrong.push('the iPhone app: hidden ' + ios.hidden + ', every extra free ' + ios.pro);
    if (android.hidden || android.pro) wrong.push('Android lost Pro: hidden ' + android.hidden + ', pro ' + android.pro);
    if (web.hidden || web.pro) wrong.push('the web lost Pro: hidden ' + web.hidden + ', pro ' + web.pro);
    // no Pro sheet, and no funnel step for one, in the iPhone app; Android still opens it
    { const r = load(src, { ios: true, native: true }); r.api.openPro(undefined, undefined, 'settings');
      if (r.sheets.length || r.calls.some((c) => c[0] === 'cubbyStep')) wrong.push('the iPhone app opened the Pro sheet'); }
    { const r = load(src, { native: true }); r.api.openPro(undefined, undefined, 'settings');
      if (!r.sheets.length) wrong.push('Android no longer opens the Pro sheet'); }
    // a card that opens Pro never draws there and spends no ask; a card that opens a tab still does
    { const r = load(src, { ios: true, native: true, layout: withCard({ action: 'pro.open', arg: undefined }) });
      if (r.api.serverCard() || r.marks.length) wrong.push('a Pro card drew (or spent the ask) in the iPhone app'); }
    { const r = load(src, { ios: true, native: true, layout: withCard({ action: 'open.view', arg: 'log' }) });
      if (!r.api.serverCard()) wrong.push('the iPhone app hid a card that does not open Pro'); }
    // config/app alone can never put Pro words there. Every phrase below sells Pro, names a price, rations a
    // free try or shows a lock, and each part of LAYOUT_PRO_PARTS must be the ONLY part that catches at least
    // one of them, so deleting any part leaves a phrase that draws (red), and a part added with no phrase of
    // its own is red too. Each phrase, in the title, the body or the button, never draws in the iPhone app and
    // spends no ask; the same card draws on the web (the companion).
    const SELLS = ['Cubby Pro arrives in January', 'Upgrades for your album', 'A clinical trial on colic', 'Taster: the doctor report',
      'Prices change in January', '$9 a month', '9,99 € a month', 'Just 30 AED a year', 'Nine dollars /month', 'Nine dollars per month',
      'The annual plan', 'Two free tries', 'Try one free', '3 free reports, on us', 'Free for a week', '🔒 Some extras open in January'];
    const parts = load(src).api.lists.proParts.map((p) => new RegExp(p, 'i'));
    parts.forEach((re, i) => { if (!SELLS.some((t) => re.test(t) && parts.filter((q) => q.test(t)).length === 1)) wrong.push('Pro-word part ' + i + ' (' + re.source + ') has no phrase only it catches'); });
    const slot = ['title', 'body', 'button'];
    SELLS.forEach((t, i) => {
      const words = {}; words[slot[i % 3]] = t;
      const card = withCard(Object.assign({ action: 'open.read', arg: 'sharing-night-feeds' }, words));
      const r = load(src, { ios: true, native: true, reads: { 'sharing-night-feeds': {} }, layout: card });
      if (r.api.serverCard() || r.marks.length) wrong.push('a card whose ' + slot[i % 3] + ' sells Pro drew (or spent the ask) in the iPhone app: ' + t);
      if (!load(src, { reads: { 'sharing-night-feeds': {} }, layout: card }).api.serverCard()) wrong.push('the web hid a card whose words name Pro (the companion): ' + t);
    });
    // whole words: these only look like Pro talk, and still draw in the iPhone app
    ['Productive nights, approached gently', 'Your feeding plan for a month of firsts', 'First tastes of solids', 'Process the day together'].forEach((t) => {
      const r = load(src, { ios: true, native: true, layout: withCard({ action: 'open.view', arg: 'log', title: t.slice(0, 60) }) });
      if (!r.api.serverCard()) wrong.push('the iPhone app hid a card that does not sell Pro: ' + t);
    });
    // the Settings row, the billing portal and the teach rows
    if (src.indexOf("${proHidden()?'':setItem({act:'openProSettings'") < 0) wrong.push('the Settings row for Pro shows in the iPhone app');
    const portal = slice(src, 'async function openProPortal(){', '\n}\n', 'openProPortal');
    if (!/^async function openProPortal\(\)\{\n\s*if\(proHidden\(\)\) return;/.test(portal)) wrong.push('the billing portal opens in the iPhone app');
    if (!/\bhas: \{ pro: !proHidden\(\),/.test(src)) wrong.push('the teach rows about Pro are not told when Pro is hidden');
    /* Each row's own text only, from its key to the next key at the same depth: a lazy match running on to
       the next row's `who` stayed green when openPro lost its door (review of 2294bc83). */
    ['openPro', 'openProPortal'].forEach((id) => {
      const head = new RegExp('\\n([ \\t]*)' + id + ': \\{').exec(td);
      let who;
      if (head) {
        const from = head.index + head[0].length;
        const next = new RegExp('\\n' + head[1] + '[\'"]?[\\w$-]+[\'"]?: \\{', 'g'); next.lastIndex = from;
        const end = next.exec(td);
        who = (td.slice(from, end ? end.index : td.length).match(/\bwho: \{([^}]*)\}/) || [])[1];
      }
      if (who === undefined || !/\bneeds: 'pro'/.test(who)) wrong.push('teach row ' + id + ' does not need the Pro door');
    });
    // Reminders: the Offers row is about Pro, so the iPhone app leaves it out; New in Cubby stays
    if (src.indexOf(".filter(function(r){ return !(r[0]==='marketing' && proHidden()); })") < 0) wrong.push('the Offers row (news about Pro) shows in the iPhone app');
    return wrong.length ? wrong : true;
  }],

  /* CEO, 4 Dec 2026: config/app alone can never turn selling on. Selling needs PRO_SELLING in code, which
     ships in the same release as the billing Worker it calls. Flipping it is meant to turn this check red:
     change the check in that same PR, on purpose. */
  ['config/app alone can never open a checkout or a billing portal: selling is a switch in code', (src, td) => {
    const wrong = [];
    if (!/\nconst PRO_SELLING = false;\n/.test(src)) wrong.push('PRO_SELLING is not false in code: selling ships only with the billing Worker it calls (change this check in that PR)');
    const CO = 'https://cubby-billing.acct.workers.dev/checkout', PO = 'https://cubby-billing.acct.workers.dev/portal';
    const off = load(src), cleaned = off.api.cubbyConfigClean({ pro: { checkoutUrl: CO, portalUrl: PO, priceLine: 'Cubby Pro, soon' } }).pro;
    if ('checkoutUrl' in cleaned || 'portalUrl' in cleaned) wrong.push('the validator kept a checkout or portal URL from config/app: ' + JSON.stringify(cleaned));
    if (cleaned.priceLine !== 'Cubby Pro, soon') wrong.push('the validator dropped the words too (the companion: it still takes what it may)');
    // a document that names both, on the web and in the apps: the register path, word for word, and no "Pro is here"
    const HERE = "Cubby Pro is here.";
    [false, true].forEach((native) => {
      const L = load(src, { native, checkoutUrl: CO, portalUrl: PO }); L.api.openPro();
      const a = L.sheets[0] || '', who = native ? 'the apps' : 'the web';
      if (/startProCheckout/.test(a)) wrong.push(who + ': config/app opened checkout');
      if (!/joinProWaitlist/.test(a)) wrong.push(who + ': config/app took the register path away');
      if (decode(a).indexOf(HERE) >= 0) wrong.push(who + ': config/app made the sheet say Pro is here');
      if (L.api.proCfg('checkoutUrl') !== '' || L.api.proCfg('portalUrl') !== '') wrong.push(who + ': proCfg reads a checkout or portal from config/app');
    });
    // even a URL written into PRO_CFG reads empty until the switch: one code change can never sell on its own
    { const L = load(src, { compiled: { checkoutUrl: CO, portalUrl: PO } });
      if (L.api.proCfg('checkoutUrl') !== '') wrong.push('a compiled checkoutUrl sells without PRO_SELLING');
      if (L.api.proCfg('portalUrl') !== '') wrong.push('a compiled portalUrl opens the billing portal without PRO_SELLING'); }
    // the companion: with the switch on, the very same document does sell on the web
    { const L = load(src, { selling: true, checkoutUrl: CO }); L.api.openPro();
      if (!/startProCheckout\('annual'\)/.test(L.sheets[0] || '')) wrong.push('with PRO_SELLING on, the web sheet still does not sell (the companion)'); }
    const fn = slice(src, 'async function openProPortal(){', '\n}\n', 'openProPortal');
    if (!/if\(!proCfg\('portalUrl'\) \|\| !p \|\| !p\.customer\)/.test(fn)) wrong.push('openProPortal stopped asking proCfg for the portal');
    return wrong.length ? wrong : true;
  }],
];

const TEACH_DATA = fs.readFileSync(path.join(ROOT, 'app/teach-data.js'), 'utf8');
function run(src, td) {
  td = td === undefined ? TEACH_DATA : td;
  return CHECKS.map(([name, fn], i) => {
    let r;
    try { r = fn(src, td); } catch (e) { r = ['threw: ' + e.message]; }
    return { n: i + 1, name, ok: r === true, detail: r === true ? null : r };
  });
}

/* Each break names the numbered check it must turn red. A break whose search text is not in the file
   exactly once is itself a failure: the source moved, and a self-test that mutates nothing proves nothing. */
const swap = (from, to) => (s) => (s.split(from).length === 2 ? s.replace(from, () => to) : s);
const MUTATIONS = [
  ['an empty layout still counts as one', 1, swap('return Object.keys(out).length ? out : null;', 'return out;')],
  ['the cleaner drops the layout it validated', 2, swap('  if(layout) out.layout=layout;', '  void layout;')],
  ['any version is taken', 3, swap('if(!obj(raw) || raw.v!==LAYOUT_V) return null;', 'if(!obj(raw)) return null;')],
  ['prose may carry markup', 4, swap('const LAYOUT_TEXT = /^[^<>`\\\\\\u0000-\\u001f]+$/;', 'const LAYOUT_TEXT = /^[\\s\\S]+$/;')],
  ['edge spaces are taken', 4, swap('LAYOUT_TEXT.test(v) && v.trim()===v;', 'LAYOUT_TEXT.test(v);')],
  ['the intro cap is lifted', 4, swap("[['intro',320]", "[['intro',3200]")],
  ['one good row is enough for the list', 5, swap('&& s.features.every(f=>obj(f)', '&& s.features.some(f=>obj(f)')],
  ['the list may run to sixty rows', 5, swap('s.features.length<=6', 's.features.length<=60')],
  ['a glyph may be inherited', 5, swap('Object.prototype.hasOwnProperty.call(LAYOUT_GLYPHS,f.icon)', '(f.icon in LAYOUT_GLYPHS)')],
  ['any card icon is taken', 6, swap('LAYOUT_CARD_ICONS.indexOf(c.icon)>=0', 'true')],
  ['pro.open may carry an argument', 6, swap("c.action==='pro.open' ? c.arg===undefined", "c.action==='pro.open' ? true")],
  ['Settings becomes a view a card may open', 6, swap("const LAYOUT_VIEWS = ['log','album','health'];", "const LAYOUT_VIEWS = ['log','album','health','settings'];")],
  ['home.order may put the card above the alerts', 7, swap("if(s>=0 && s<order.indexOf('alerts')){", 'if(false){')],
  ['the registry lists the card before the alerts', 8, swap("['alerts',1],['server',0]", "['server',0],['alerts',1]")],
  ['the card is never built', 8, swap("    w.server = (!kept && !quiet && !homeHidden('server')) ? serverCard() : '';\n", "    w.server = '';\n")],
  ['the card is built before the queue, spending the ask on a card that waits', 8, swap("  const homeWait={};\n", "  const early = homeHidden('server') ? '' : serverCard();\n  const homeWait={};\n")],
  ['the card is built while another card holds the place', 8, swap("w.server = (!kept && !quiet && !homeHidden('server'))", "w.server = (!quiet && !homeHidden('server'))")],
  ['the card is built in quiet hours', 8, swap("w.server = (!kept && !quiet && !homeHidden('server'))", "w.server = (!kept && !homeHidden('server'))")],
  ['a hidden card is still built', 8, swap("w.server = (!kept && !quiet && !homeHidden('server'))", "w.server = (!kept && !quiet)")],
  ['the card jumps above the guide', 8, (s) => {
    const g = "    if(waits('guide', w.guide)) homeWait.guide=1;\n", t = "    waits('server', w.server);\n";
    return s.split(g).length === 2 && s.split(t).length === 2 ? s.replace(g, '').replace(t, () => t + g) : s;
  }],
  ['the card never takes the place, so a second card shows beside it', 8, swap("    waits('server', w.server);\n", '')],
  ['the card shows during loss holding', 9, swap("if((typeof myLossHolding==='function' && myLossHolding()) || (typeof pregAfterLoss==='function' && pregAfterLoss())) return '';", '')],
  ['Not now stops holding', 9, swap("if(hasSeen('card_'+c.id)) return '';", '')],
  ['the card title is printed raw', 9, swap('<div class="cm-t">${uiTxt(c.title)}</div>', '<div class="cm-t">${c.title}</div>')],
  ['the card ignores its dates', 9, swap("if((c.from && today<c.from) || (c.until && today>c.until)) return '';", '')],
  ['the card skips the ask budget', 9, swap("  if(window.CubbyTeach && !window.CubbyTeach.askMark('server:'+c.id)) return '';\n", '')],
  ['the card spends the mark before it knows it can show', 9, (s) => {
    const ask = "  if(window.CubbyTeach && !window.CubbyTeach.askMark('server:'+c.id)) return '';\n";
    const head = "  const c=layoutFor('homeCard'); if(!c) return '';\n";
    return s.split(ask).length === 2 && s.split(head).length === 2 ? s.replace(ask, '').replace(head, () => head + ask) : s;
  }],
  ['open.view goes anywhere', 10, swap("if(action==='open.view'){ if(LAYOUT_VIEWS.indexOf(arg)>=0){ serverCardTrack('tapped',action); go(arg); } return; }", "if(action==='open.view'){ serverCardTrack('tapped',action); go(arg); return; }")],
  ['open.read takes any string', 10, swap("if(action==='open.read' && typeof arg==='string' && arg.length<=80 && LAYOUT_SLUG.test(arg)){", "if(action==='open.read'){")],
  ['the intro default drifts', 11, swap("uiTxt(L.intro||'The essentials, your data", "uiTxt(L.intro||'The basics, your data")],
  ['a layout feature list is ignored', 11, swap('const feats=(L.features||PRO_FEATURES).map(', 'const feats=(PRO_FEATURES).map(')],
  ['a layout slot is printed raw', 11, swap("${uiTxt(L.intro||'The essentials", "${(L.intro||'The essentials")],
  ['the app offers the web checkout again', 12, swap("const canBuy = !!proCfg('checkoutUrl') && !isNativeApp();", "const canBuy = !!proCfg('checkoutUrl');")],
  ['a card may open the parked Den', 13, swap("const LAYOUT_VIEWS = ['log','album','health'];", "const LAYOUT_VIEWS = ['log','album','health','den'];")],
  ['a card icon with no drawing is allowed', 13, swap("const LAYOUT_CARD_ICONS = ['moon','star','heart','note','sun','bell','book'];", "const LAYOUT_CARD_ICONS = ['moon','star','heart','note','sun','bell','book','rocket'];")],
  ['an allowed card icon loses its drawing', 13, (s) => { const i = s.indexOf('const I = {'), j = s.indexOf('\n  book:', i); return i >= 0 && j > i && j < s.indexOf('\n};', i) ? s.slice(0, j) + '\n  bookX:' + s.slice(j + '\n  book:'.length) : s; }],
  ['a tint with no night colour is allowed', 13, swap("const LAYOUT_TINTS = ['star','feed','sleep','pump','note','diaper','preg','med'];", "const LAYOUT_TINTS = ['star','feed','sleep','pump','note','diaper','preg','med','accent2'];")],
  ['the card reports shown on every render', 14, swap("if(!SERVER_CARD_SHOWN[c.id]){ SERVER_CARD_SHOWN[c.id]=1; serverCardTrack('shown',c.action); }", "serverCardTrack('shown',c.action);")],
  ['a view the card may not open still counts as a tap', 14, swap("if(LAYOUT_VIEWS.indexOf(arg)>=0){ serverCardTrack('tapped',action); go(arg); } return; }", "serverCardTrack('tapped',action); if(LAYOUT_VIEWS.indexOf(arg)>=0){ go(arg); } return; }")],
  ['Not now goes unreported', 14, swap("if(c && c.id===id) serverCardTrack('dismissed',c.action); ", '')],
  ['the card sends a value the allowlist drops', 14, swap("'pro.open':'pro_open',", "'pro.open':'pro',")],
  ['the app keeps the waitlist words after selling opens', 12, swap("const sellingElsewhere = !!proCfg('checkoutUrl') && isNativeApp();", 'const sellingElsewhere = false;')],
  ['the app words point to the web to buy', 12, swap("It isn't sold inside the app yet, and everything", "It isn't sold inside the app yet (start it at little-cubby.com), and everything")],
  ['the app shows the Pro line before selling opens', 12, swap("const sellingElsewhere = !!proCfg('checkoutUrl') && isNativeApp();", 'const sellingElsewhere = isNativeApp();')],
  ['a deep link reaches checkout in the app', 12, swap("if(!proCfg('checkoutUrl') || isNativeApp()){ openPro(undefined,undefined,'rerender'); return; }", "if(!proCfg('checkoutUrl')){ openPro(undefined,undefined,'rerender'); return; }")],
  ['the iPhone app has to pay for its extras', 15, swap("  if(proHidden()) return true;   // iPhone 1.0: every extra is free in the iPhone app\n", '')],
  ['Android loses Pro too', 15, swap("C.getPlatform()==='ios'", "C.getPlatform()!=='web'")],
  ['the iPhone app opens the Pro sheet', 15, swap("  if(proHidden()) return;   // iPhone 1.0: no Pro sheet in the iPhone app (see isIOSApp)\n", '')],
  ['a Pro card draws in the iPhone app', 15, swap("  if(proHidden() && (c.action==='pro.open' || LAYOUT_PRO_WORDS.test(c.title+' '+c.body+' '+c.button))) return '';", "  if(false) return '';")],
  ['every card is hidden in the iPhone app', 15, swap("if(proHidden() && (c.action==='pro.open' || LAYOUT_PRO_WORDS.test(", "if(proHidden() && (true || LAYOUT_PRO_WORDS.test(")],
  ['a card whose words sell Pro draws in the iPhone app', 15, swap("(c.action==='pro.open' || LAYOUT_PRO_WORDS.test(c.title+' '+c.body+' '+c.button))", "(c.action==='pro.open')")],
  ['only the card title is read for Pro words', 15, swap("LAYOUT_PRO_WORDS.test(c.title+' '+c.body+' '+c.button)", "LAYOUT_PRO_WORDS.test(c.title)")],
  ['the web drops a card whose words name Pro', 15, swap("if(proHidden() && (c.action==='pro.open' || LAYOUT_PRO_WORDS.test(", "if((proHidden() || true) && (c.action==='pro.open' || LAYOUT_PRO_WORDS.test(")],
  ['the Pro word matcher matches inside a word', 15, swap("  '\\\\b(pro|premium)\\\\b',", "  '(pro|premium)',")],
  ['a Pro-word part is deleted (the lock)', 15, swap("  '🔒',", "")],
  ['a Pro-word part is deleted (a price written number-first)', 15, swap("  '\\\\d[\\\\d.,]*\\\\s?[$£€¥₹]',", "")],
  ['a Pro-word part is added with no phrase of its own', 15, swap("  '🔒',", "  '🔒',\n  '\\\\bzzzq\\\\b',")],
  ['the matcher is case-sensitive', 15, swap("new RegExp(LAYOUT_PRO_PARTS.join('|'), 'i')", "new RegExp(LAYOUT_PRO_PARTS.join('|'))")],
  ['the Settings row shows in the iPhone app', 15, swap("${proHidden()?'':setItem({act:'openProSettings'", "${setItem({act:'openProSettings'")],
  ['the billing portal opens in the iPhone app', 15, swap("  if(proHidden()) return;   // iPhone 1.0: no Pro in the iPhone app (see isIOSApp)\n", '')],
  ['the Pro teach rows show in the iPhone app', 15, swap('has: { pro: !proHidden(),', 'has: { pro: true,')],
  ['the Offers row shows in the iPhone app', 15, swap(".filter(function(r){ return !(r[0]==='marketing' && proHidden()); })", ".filter(function(r){ return true; })")],
  // teach-data.js breaks (the fourth field says which file the break bends)
  ['the openPro teach row loses its who, so it is for everyone', 15, swap("      who: { stage: null, needs: 'pro' },\n      what: 'What Pro adds", "      what: 'What Pro adds"), 'td'],
  ['the openPro teach row loses its door', 15, swap("      who: { stage: null, needs: 'pro' },\n      what: 'What Pro adds", "      who: { stage: null },\n      what: 'What Pro adds"), 'td'],
  ['the switch is on in code', 16, swap('\nconst PRO_SELLING = false;\n', '\nconst PRO_SELLING = true;\n')],
  ['config/app may carry a checkout again', 16, swap("  if(PRO_SELLING) ['checkoutUrl','portalUrl'].forEach(", "  if(true) ['checkoutUrl','portalUrl'].forEach(")],
  ['proCfg reads the checkout without the switch', 16, swap("  if(!PRO_SELLING && (k==='checkoutUrl' || k==='portalUrl')) return '';", "  if(!PRO_SELLING && k==='portalUrl') return '';")],
  ['proCfg reads the portal without the switch', 16, swap("  if(!PRO_SELLING && (k==='checkoutUrl' || k==='portalUrl')) return '';", "  if(!PRO_SELLING && k==='checkoutUrl') return '';")],
  ['the openProPortal teach row loses its door', 15, swap("      who: { stage: null, needs: 'pro' } },\n    showSignIn", "      who: { stage: null } },\n    showSignIn"), 'td'],
];

function selfTest(src) {
  let good = true;
  MUTATIONS.forEach(([label, target, mutate, file]) => {
    const onTd = file === 'td';
    const bent = mutate(onTd ? TEACH_DATA : src);
    const applied = bent !== (onTd ? TEACH_DATA : src);
    const red = applied ? run(onTd ? src : bent, onTd ? bent : TEACH_DATA).filter((r) => !r.ok).map((r) => r.n) : [];
    const pass = applied && red.includes(target);
    if (!pass) good = false;
    console.log(`  self-test ${pass ? 'ok ' : 'BAD'} ${String(target).padStart(2)} ${label}${!applied ? ' (mutation did not apply: the source moved)' : (pass ? '' : ' (check ' + target + ' stayed green)')}`);
  });
  return good;
}

/* The tree's own checks print first, every time: a behaviour that broke is named by the check that
   caught it, even when the same edit also moved a self-test break's search text (20 Nov review: the
   self-test used to stop the run first, so the red read "source moved" instead of the real failure). */
const src = fs.readFileSync(path.join(ROOT, 'app/index.html'), 'utf8');
const results = run(src);
results.forEach((r) => console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${String(r.n).padStart(2)} ${r.name}${r.ok ? '' : '\n         got: ' + JSON.stringify(r.detail)}`));
const failed = results.filter((r) => !r.ok).length;
let selfOk = true;
if (SELF_TEST) {
  console.log('self-test: every break must turn its own check red');
  selfOk = selfTest(src);
}
if (failed) console.error(`sdui-layout: FAIL, ${failed} of ${results.length} checks`);
if (!selfOk) console.error('sdui-layout: FAIL, self-test broken; a gate that cannot go red proves nothing');
if (failed || !selfOk) process.exit(1);
console.log(`sdui-layout: PASS, ${results.length} checks${SELF_TEST ? `, ${MUTATIONS.length} breaks each went red` : ''}`);
