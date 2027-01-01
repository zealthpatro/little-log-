#!/usr/bin/env node
/* Remote config (layer 1 of docs/plans/2026-10-09-ADR-001-sdui.md) lets one Firestore document,
 * config/app, change words, switches and the order of home widgets on every phone at once, with no
 * deploy and no review. That is the point of it, and it is also the risk: the only thing standing
 * between a typo in the Firebase console and every parent's home screen is cubbyConfigClean. A
 * validator that quietly loosens does not fail anything visible. It just waits for the first bad
 * document.
 *
 * So this states the contract in its own words and holds the validator to it:
 *   - no document, or a broken one, renders exactly what app/index.html compiles in
 *   - text is plain: no markup, quotes, backslashes or control characters, 1 to 160 characters
 *   - checkout links are https on little-cubby.com, workers.dev or lemonsqueezy.com, nothing else
 *   - the safety widgets are locked and can never be hidden (the list is written out below, not
 *     read from HOME_WIDGETS, so unlocking the dose pill in the app turns this red)
 *   - reordering an anchor can never drop a widget
 *   - config carries nothing beyond pro, rollout and home
 *   - a cached copy is re-validated on every boot and never written back
 *   - every widget renderHome builds is in the registry and every registry id is built, because a
 *     widget missing from HOME_WIDGETS silently never renders
 *
 * And the same home as before (ADR-001 item 5), so a component or config change cannot move it quietly:
 *   - with no document, every anchor lays out exactly the widgets DEFAULT_HOME writes out, in order
 *   - nothing is hidden with no document, and no document hides a locked widget, by hide or rollout
 *   - the frame above and below the today strip is printed exactly as FRAME_HEAD and FRAME_TAIL write it
 *   - the lines between the queue and the screen are the PINNED ones, written once, and it returns once
 *   - the one-card queue holds exactly the QUEUE cards and can never make a locked widget wait; every use
 *     of al, homeWait, gentle and waits is a form this check reads, and the locked pills read no queue state
 *   renderHome is read with its comments blanked, so a comment never counts as code.
 *   - the markers (ADR-001 item 5, the reader the browser half needs): every widget a slot prints and every
 *     alert pill is wrapped in <!--w:id-->...<!--/w:id--> and each anchor in <!--a:anchor-->...<!--/a:anchor-->,
 *     by one mark() that reads nothing but its two arguments; ids come only from homeOrder, never from config;
 *     a widget that drew nothing gets no pair, and the anchor always does. Comments are not elements, so
 *     they change nothing a parent can see; tools/config_check.js runs the real lines to prove it.
 *
 * Static: it lifts the config core out of app/index.html and runs it in a vm, no browser.
 *
 *   node tools/config_check.js               check the tree
 *   node tools/config_check.js --self-test   first break the source every way MUTATIONS lists and require
 *                                            each break to turn its own check red, then check the tree
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SELF_TEST = process.argv.includes('--self-test');

/* THE SPEC. Written here, not derived from the code it checks. */
const LOCKED = ['alerts', 'consent', 'dose', 'fever', 'illness', 'preg-weeks', 'vaccine', 'visit'];
const TOP_KEYS = ['home', 'pro', 'rollout'];
const PRO_KEYS = ['checkoutUrl', 'launch', 'portalUrl', 'priceLine', 'taste'];
/* The home as it stood on main 7a588daf (5 Dec 2026): every anchor's widgets in their default order, with
   their lock flags. Moving, adding or dropping a home widget is a product change, so it edits this literal
   in the same commit, on purpose (ADR-001 item 5: the same home as before). */
const DEFAULT_HOME = {
  top: [['coach', 0], ['consent', 1]],
  feed: [['away', 0], ['hero', 0], ['tips', 0], ['get-started', 0], ['guide', 0], ['teach', 0], ['nudge', 0],
    ['alerts', 1], ['server', 0], ['terms', 0], ['ask', 0], ['good-read', 0]],
  alerts: [['dose', 1], ['vaccine', 1], ['illness', 1], ['fever', 1], ['visit', 1], ['month', 0], ['poster', 0],
    ['child', 0], ['preg-weeks', 1], ['install', 0]]
};
/* renderHome's frame: everything its template prints outside the three today-strip cells, whitespace
   collapsed and ${/* note *\/''} comments dropped. A card added, moved or made conditional here is a
   product change, so it edits these in the same commit. */
const FRAME_HEAD = '<div class="fade-in home-today"> <div class="greeting">${greet}</div> ${subLine} ${timers} '
  + '<div class="since-row stagger"> ${sinceFeed} ${sinceSleep} ${sinceNappy} </div> ${firstLine} ${wwLine} ${chCard}${rhCard} ${hoRow} '
  + "${surfaceUp ? surfaceCard : ''} ${slot('top')} ${quickBlock} ${slot('feed')} <div class=\"today-strip\">";
const FRAME_TAIL = " ${surfaceUp ? '' : surfaceCard} </div>";
/* The new Today (switch homeAnswer) is a second layout of the same pieces: one block in renderHome, whole and exactly so,
   and app/today.js todayHome prints them. Every other check here reads renderHome WITHOUT this block, so today's home stays
   pinned as it was, and a second early return, or this one bent, is still an early return. */
const TODAY_BLOCK = [
  "  if(td){   // Today: the same pieces in a new order (app/today.js). The pills stand directly under the quick logs, above the day.",
  "    const pills=w.alerts; w.alerts=''; w.away='';",
  "    return todayHome({greet:greet, timers:timers, handoff:away, firstLine:firstLine, surfaceUp:surfaceUp, surfaceCard:surfaceCard, top:slot('top'), quick:quickBlock,",
  "      alerts:pills, changed:chCard, rhythm:rhCard, wake:wwLine, handover:hoRow, feed:slot('feed'), feeds:feedCount, sleepMs:sleepMs, napNow:napNow, napStart:napNow?ts.start:0, nappies:diaperCount});",
  "  }",
].join('\n') + '\n';
const TODAY_PRINTS = ['timers', 'handoff', 'top', 'quick', 'alerts', 'feed'];   // each printed bare, once: no condition may hold back a pill or a running nap
/* What today's home prints and the new Today says in its own way: the line under the greeting, and the three tiles that its
   answer replaces. Anything else today's home prints has to be handed to todayHome and printed there, so a card that is
   added to one home and forgotten on the other turns this red. */
const TODAY_REPLACES = ['subLine', 'sinceFeed', 'sinceSleep', 'sinceNappy'];
const withoutToday = (src) => (src.split(TODAY_BLOCK).length === 2 ? src.replace(TODAY_BLOCK, () => TODAY_BLOCK.replace(/[^\n]/g, ' ')) : src);
/* The lines between the queue and the screen, written once each, exactly so. A filter, a cap or a condition
   added to any of them changes what she sees after the queue has decided, so it edits the spec too. */
const PINNED = [
  ["const waits=(id,has)=>{ if(!has) return false; offered.push(id); if(kept) return true; kept=id; return false; };", 'the first card that has something takes the place, and only the first'],
  ["w.alerts = homeOrder('alerts').filter(id=>!homeHidden(id)).map(id=>mark(id,al[id])).join('');", 'every alert pill the queue leaves is printed'],
  ["const slot = a => '<!--a:'+a+'-->'+homeOrder(a).filter(id=>!homeHidden(id) && !homeWait[id]).map(id=>mark(id,w[id])).join('\\n    ')+'<!--/a:'+a+'-->';", 'every widget the queue leaves is printed, in config order'],
  ['w.consent = consentBanners();', 'the consent banners wait on nothing'],
  ["\n  al['preg-weeks'] += pregWeeksLeftAlert();\n", 'the pregnancy weeks pill waits on nothing'],
  ['const quickBlock = `<div class="sec-title with-act">', 'Quick log is always built']
];
const WRITTEN_ONCE = ['w.alerts', 'w.consent', 'slot', 'quickBlock', 'waits'];
/* The marker function, whole. It reads its two arguments and nothing else: no config, no clock, no state. An
   empty widget comes back unchanged, so it gets no pair (the reader finds exactly the widgets on screen). */
const MARK_LINE = "const mark = (id,h) => h ? '<!--w:'+id+'-->'+h+'<!--/w:'+id+'-->' : h;";
/* Every name the two statements that print widgets may read. config, CFG, raw, Object, keys and the producers
   are not here, so config text can never become a marker id. */
const ALLOWED_PRINT_NAMES = ['w', 'al', 'a', 'id', 'mark', 'homeOrder', 'homeHidden', 'homeWait', 'const', 'slot', 'filter', 'map', 'join'];
/* The two loops that empty a gentle pill, whole: one when it waits its turn, one in quiet hours. */
const GENTLE_LOOPS = ["gentle.forEach(id=>{ if(waits(id, al[id])) al[id]=''; });", "gentle.forEach(id=>{ al[id]=''; });"];
/* Every form the queue's names may take in renderHome. Any other use (an alias, Object.assign, delete, a
   Set, a spread) is one this check cannot read, so it is red, never harmless. */
const QUEUE_FORMS = {
  al: [/^const al=\{/, /^al(?:\.[a-z]\w*|\['[a-z-]+'\])\s*\+=/, /^al\[id\]=''/, /^al\[id\]\)/],
  homeWait: [/^const homeWait=\{\};/, /^homeWait(?:\.[a-z]\w*|\['[a-z-]+'\]|\[id\])=1;/, /^homeWait\[id\]\)/],
  gentle: [/^const gentle=\[[^\]]*\];/, /^gentle\.forEach\(id=>\{/],
  waits: [/^const waits=\(id,has\)=>/, /^waits\(/]
};
/* What the queue decides. The locked pills are filled before it and may read none of it. */
// __homeOneCard is reached as window.__homeOneCard, so it is matched after a dot as well
const QUEUE_STATE = '(?<![\\w$.])(gsCard|guideCard|promptCard|quiet|inQuietHours|kept|offered|homeWait|waits)\\b|(__homeOneCard)\\b';
const LOCKED_FILLS = ['dose', 'vaccine', 'illness', 'fever', 'visit'];
/* What the one-card queue (board 6) may make wait: what waits() names and what homeWait empties. 'prompt'
   is the name a pending prompt takes in place of the teach cue. */
const QUEUE = ['child', 'coach', 'get-started', 'good-read', 'guide', 'install', 'month', 'nudge', 'poster',
  'prompt', 'server', 'teach', 'terms', 'tips'];

const sorted = (a) => a.slice().sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function slice(src, start, end, label) {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`cannot find ${label} (${JSON.stringify(start)}) in app/index.html`);
  const j = src.indexOf(end, i + start.length);
  if (j < 0) throw new Error(`cannot find the end of ${label} in app/index.html`);
  return src.slice(i, j + end.length);
}

/* The config core plus the three compiled defaults it falls back to, in a fresh context each time,
   because CFG is module state and one check must never see another check's document.
   selling: run the core with PRO_SELLING on, as the release that ships billing will (the URL rules
   below are what that release enforces); off, tools/sdui_layout_check.js check 16 proves config/app
   alone can never carry a checkout. */
function load(src, opts) {
  let core = slice(src, 'const CONFIG_KEY', '\nconst AVATAR_COLORS', 'the remote config core').replace(/\nconst AVATAR_COLORS$/, '');
  if (opts && opts.selling) {
    if (core.split('const PRO_SELLING = false;').length !== 2) throw new Error('cannot find the compiled PRO_SELLING switch exactly once');
    core = core.replace('const PRO_SELLING = false;', 'const PRO_SELLING = true;');
  }
  const defaults = [
    slice(src, 'const PRO_CFG = {', '\n};', 'PRO_CFG'),
    slice(src, 'const PRO_LAUNCH =', ';', 'PRO_LAUNCH'),
    slice(src, 'const PRO_TASTE=', ';', 'PRO_TASTE')
  ].join('\n');
  const store = {};
  const ctx = {
    window: {},
    store,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; }
    }
  };
  vm.createContext(ctx);
  vm.runInContext(defaults + '\n' + core + '\nthis.api = { cubbyConfigClean, cubbyApplyConfig, proLaunch, proCfg, proTasteMax, homeHidden, homeOrder, HOME_WIDGETS, CONFIG_KEY, PRO_CFG, PRO_LAUNCH, PRO_TASTE };', ctx);
  return { api: ctx.api, store, ctx };
}

/* renderHome with its comments blanked (code) and, in a second copy, its string and template text blanked
   too (bare). Both keep every character where it was, so a name found in bare is read in code at the same
   index, and a word in a comment or in copy is never read as code. renderHome holds no regex literal; a
   string that runs past its line, or a scan that ends unbalanced, throws, and the check goes red. */
function scrub(fn) {
  const code = fn.split(''), bare = fn.split('');
  const blank = (arr, a, b) => { for (let k = a; k < b; k++) if (arr[k] !== '\n') arr[k] = ' '; };
  const stack = [{ t: 'code', b: 0 }];
  for (let i = 0; i < fn.length; i++) {
    const f = stack[stack.length - 1], c = fn[i];
    if (f.t === 'code') {
      if (c === '/' && fn[i + 1] === '/') { const e = fn.indexOf('\n', i); const j = e < 0 ? fn.length : e; blank(code, i, j); blank(bare, i, j); i = j - 1; }
      else if (c === '/' && fn[i + 1] === '*') {
        const e = fn.indexOf('*/', i + 2); if (e < 0) throw new Error('an unclosed comment in renderHome');
        blank(code, i, e + 2); blank(bare, i, e + 2); i = e + 1;
      }
      else if (c === "'" || c === '"') stack.push({ t: 'str', q: c });
      else if (c === '`') stack.push({ t: 'tpl' });
      else if (c === '{') f.b++;
      else if (c === '}') { if (f.b === 0 && stack.length > 1) stack.pop(); else f.b--; }
    } else if (f.t === 'str') {
      if (c === '\\') { blank(bare, i, i + 2); i++; }
      else if (c === f.q) stack.pop();
      else if (c === '\n') throw new Error('a string in renderHome runs past its line (a regex literal?)');
      else blank(bare, i, i + 1);
    } else if (c === '\\') { blank(bare, i, i + 2); i++; }
    else if (c === '`') stack.pop();
    else if (c === '$' && fn[i + 1] === '{') { stack.push({ t: 'code', b: 0 }); i++; }
    else blank(bare, i, i + 1);
  }
  if (stack.length !== 1) throw new Error('renderHome does not scan to a balanced end');
  return { code: code.join(''), bare: bare.join('') };
}
const home = (src) => scrub(slice(src, 'function renderHome(){', '\n}\n', 'renderHome'));
const lineIn = (src, h, i) => { const at = src.indexOf('function renderHome(){'); return src.slice(0, at).split('\n').length + h.code.slice(0, i).split('\n').length - 1; };
const count = (text, sub) => text.split(sub).length - 1;

/* The ids of a literal list ('a','b',...), or null when any item is not a quoted id. */
function listIds(text) {
  const items = text.split(',').map((t) => t.trim()).filter(Boolean);
  const ids = items.map((t) => (t.match(/^'([a-z-]+)'$/) || [])[1]);
  return ids.every(Boolean) ? ids : null;
}

/* The list walked by the innermost `<list>.forEach(id=>{ ... })` around pos: a literal ['a','b'] or a name
   in `named`. {ids, label} when it can be read, {unknown} when the list is anything else, null when pos
   sits in no such loop. Unreadable is never read as harmless: every caller turns it red. */
function forEachList(fn, pos, named) {
  const head = '.forEach(id=>{';
  for (let at = fn.lastIndexOf(head, pos); at >= 0; at = fn.lastIndexOf(head, at - 1)) {
    let depth = 0, end = -1;
    for (let k = at + head.length - 1; k < fn.length; k++) {
      if (fn[k] === '{') depth++;
      else if (fn[k] === '}' && --depth === 0) { end = k; break; }
    }
    if (end < pos) continue;
    // a callback inside the loop could rename id (shadowing it), so the list would not be what it walks
    if (/=>|\bfunction\b/.test(fn.slice(at + head.length, end))) return { unknown: 'a callback inside the loop body' };
    if (fn[at - 1] === ']') {
      let d = 0, k = at - 1;
      for (; k >= 0; k--) { if (fn[k] === ']') d++; else if (fn[k] === '[' && --d === 0) break; }
      const ids = listIds(fn.slice(k + 1, at - 1));
      return ids ? { ids, label: '[' + ids.join(',') + ']' } : { unknown: fn.slice(k, at) };
    }
    const name = (fn.slice(0, at).match(/([A-Za-z_$][\w$]*)$/) || [])[1];
    return name && named[name] ? { ids: named[name], label: name } : { unknown: fn.slice(Math.max(0, at - 40), at) };
  }
  return null;
}

/* Everything renderHome's one-card queue can make wait or empty, read from the source. */
function readQueue(src) {
  const fn = home(src).code;
  const wrong = [], touched = [], emptied = [], alBad = [];
  const g = fn.match(/const gentle\s*=\s*\[([^\]]*)\]/g) || [];
  const gentle = g.length === 1 ? listIds(g[0].replace(/^[^[]*\[/, '').replace(/\]$/, '')) : null;
  if (!gentle) { wrong.push('cannot read one const gentle=[...] list of quoted ids in renderHome'); return { wrong, touched, emptied, alBad }; }
  const named = { gentle };
  const take = (ids, where) => ids.forEach((id) => touched.push([id, where]));
  const viaId = (pos, where) => {
    const l = forEachList(fn, pos, named);
    if (!l || l.unknown !== undefined) wrong.push(where + ' walks a list this check cannot read: ' + (l ? l.unknown : 'no forEach(id=>{...}) around it'));
    else take(l.ids, where + ' over ' + l.label);
  };
  take(gentle, 'gentle');
  let m, calls = 0;
  const wRe = /\bwaits\(\s*([^,]+?)\s*,/g;
  while ((m = wRe.exec(fn))) {
    calls++;
    if (m[1] === 'id') { viaId(m.index, 'waits(id)'); continue; }
    const q = (m[1].match(/'([a-z-]+)'/g) || []).map((s) => s.slice(1, -1));
    if (!q.length) wrong.push('waits(' + m[1] + ') names no widget this check can read');
    take(q, 'waits(' + m[1] + ')');
  }
  if (!calls) wrong.push('found no waits(...) call in renderHome: the queue moved, so this check would read nothing');
  const hRe = /\bhomeWait(?:\.([a-z]\w*)|\[\s*'([a-z-]+)'\s*\]|\[\s*([^\]]+?)\s*\])\s*=(?!=)/g;
  while ((m = hRe.exec(fn))) {
    if (m[1] || m[2]) take([m[1] || m[2]], 'homeWait');
    else if (m[3] === 'id') viaId(m.index, 'homeWait[id]');
    else wrong.push('homeWait[' + m[3] + '] is written with a key this check cannot read');
  }
  // Every write to an alert slot empties a pill. Only the gentle celebrations may be emptied, by id, inside gentle.forEach.
  const aRe = /\bal(?:\.([a-z]\w*)|\[\s*([^\]]+?)\s*\])\s*=(?!=)/g;
  while ((m = aRe.exec(fn))) {
    const l = m[2] === 'id' ? forEachList(fn, m.index, named) : null;
    emptied.push(m[0]);
    if (!l || l.label !== 'gentle') alBad.push('an alert pill is written outside gentle.forEach: ' + m[0]);
  }
  return { wrong, touched, emptied, alBad };
}

const CHECKS = [
  ['no document, or a broken one, renders the compiled defaults', (src) => {
    const bad = [];
    [null, undefined, 'config', 42, [], {}, { pro: 'x', home: [], rollout: 7 }].forEach((raw) => {
      const { api } = load(src);
      api.cubbyApplyConfig(raw, true);
      const ids = api.HOME_WIDGETS.feed.map((w) => w[0]);
      if (api.proLaunch() !== api.PRO_LAUNCH || api.proCfg('priceLine') !== api.PRO_CFG.priceLine
        || api.proTasteMax('voice') !== api.PRO_TASTE.voice || !same(api.homeOrder('feed'), ids)
        || api.homeHidden('tips')) bad.push(JSON.stringify(raw === undefined ? 'undefined' : raw));
    });
    return bad.length ? bad : true;
  }],

  ['plain words are taken (the companion: the matcher that refuses markup still accepts copy)', (src) => {
    const { api } = load(src);
    const long = 'a'.repeat(160);
    api.cubbyApplyConfig({ pro: { launch: 'February 2027', priceLine: 'Cubby Pro · $9 a month, or $90 a year · 7-day free trial' } }, true);
    const one = api.proLaunch() === 'February 2027' && api.proCfg('priceLine').startsWith('Cubby Pro · $9');
    api.cubbyApplyConfig({ pro: { launch: long } }, true);
    return (one && api.proLaunch() === long) || [api.proLaunch(), api.proCfg('priceLine')];
  }],

  ['markup, quotes, backslashes and control characters are refused', (src) => {
    const bad = [];
    ['<b>soon</b>', 'He said "soon"', "it's soon", 'a`b', 'a & b', 'a\\b', 'line\nbreak', 'tab\there', '',
      'a'.repeat(161), 2027, null, {}, ['January']].forEach((v) => {
      ['launch', 'priceLine'].forEach((k) => {
        const { api } = load(src);
        if (k in api.cubbyConfigClean({ pro: { [k]: v } }).pro) bad.push(k + '=' + JSON.stringify(v));
      });
    });
    return bad.length ? bad : true;
  }],

  ['checkout links are https on the three known hosts, and nothing else (once PRO_SELLING ships)', (src) => {
    const { api } = load(src, { selling: true });
    const takes = (u) => 'checkoutUrl' in api.cubbyConfigClean({ pro: { checkoutUrl: u } }).pro;
    const good = ['https://cubby-billing.acct.workers.dev/checkout', 'https://little-cubby.com/pro',
      'https://pay.lemonsqueezy.com/buy/abc', ''];
    const bad = ['http://little-cubby.com/pro', 'ftp://little-cubby.com/pro', 'https://little-cubby.com.example.net/pro',
      'https://evillittle-cubby.com/pro', 'https://little-cubby.com@example.net/', 'https://little-cubby.com/pro?ref=1',
      'https://little-cubby.com:8443/pro', 'https://LITTLE-CUBBY.COM/pro', 'data:text/plain,hi', '//little-cubby.com/pro', 7];
    const wrong = good.filter((u) => !takes(u)).map((u) => 'refused ' + JSON.stringify(u))
      .concat(bad.filter(takes).map((u) => 'took ' + JSON.stringify(u)));
    const portal = 'portalUrl' in api.cubbyConfigClean({ pro: { portalUrl: 'http://little-cubby.com/x' } }).pro;
    if (portal) wrong.push('portalUrl took http');
    if (!('portalUrl' in api.cubbyConfigClean({ pro: { portalUrl: 'https://little-cubby.com/portal' } }).pro)) wrong.push('portalUrl refused a good https link (the companion)');
    return wrong.length ? wrong : true;
  }],

  ['taste counts are whole numbers from 0 to 20, for known treats only', (src) => {
    const { api } = load(src);
    const t = (v) => api.cubbyConfigClean({ pro: { taste: { voice: v } } }).pro.taste;
    const wrong = [];
    [0, 7, 20].forEach((n) => { if (t(n).voice !== n) wrong.push('refused ' + n); });
    [21, -1, 2.5, '3', NaN, null, true].forEach((n) => { if ('voice' in t(n)) wrong.push('took ' + JSON.stringify(n)); });
    if ('bogus' in api.cubbyConfigClean({ pro: { taste: { bogus: 3 } } }).pro.taste) wrong.push('took an unknown treat');
    api.cubbyApplyConfig({ pro: { taste: { voice: 99 } } }, true);
    if (api.proTasteMax('voice') !== api.PRO_TASTE.voice) wrong.push('a refused count did not fall back');
    return wrong.length ? wrong : true;
  }],

  ['rollout takes native, all or off, for well-formed keys, at most 50', (src) => {
    const { api } = load(src);
    const r = (o) => api.cubbyConfigClean({ rollout: o }).rollout;
    const wrong = [];
    if (!same(r({ journeyBook: 'native', x_1: 'off', y: 'all' }), { journeyBook: 'native', x_1: 'off', y: 'all' })) wrong.push('refused good stages');
    if (Object.keys(r({ a: 'beta', b: true, c: 1 })).length) wrong.push('took a bad stage');
    if (Object.keys(r({ 'has space': 'all', 'a.b': 'all', ['x'.repeat(41)]: 'all' })).length) wrong.push('took a bad key');
    const many = {}; for (let i = 0; i < 60; i++) many['k' + i] = 'all';
    if (Object.keys(r(many)).length > 50) wrong.push('kept more than 50');
    return wrong.length ? wrong : true;
  }],

  ['the locked widgets are exactly the ones the spec names', (src) => {
    const { api } = load(src);
    const locked = [];
    Object.keys(api.HOME_WIDGETS).forEach((a) => api.HOME_WIDGETS[a].forEach(([id, l]) => { if (l) locked.push(id); }));
    return same(sorted(locked), LOCKED) || { locked: sorted(locked), spec: LOCKED };
  }],

  ['a locked widget can never be hidden, and an unlocked one can', (src) => {
    const { api } = load(src);
    const wrong = [];
    const hid = api.cubbyConfigClean({ home: { hide: LOCKED } }).home.hide;
    if (hid.length) wrong.push('hid ' + hid.join(','));
    const ok = api.cubbyConfigClean({ home: { hide: ['tips', ['hero'], 'hero', 'tips', 'banner', 7, ['dose'], [['tips']]] } }).home.hide;
    if (!same(ok, ['tips', 'hero'])) wrong.push('hide tips,hero gave ' + JSON.stringify(ok));
    api.cubbyApplyConfig({ home: { hide: ['tips', 'dose'] } }, true);
    if (!api.homeHidden('tips') || api.homeHidden('dose')) wrong.push('homeHidden disagrees with the clean list');
    return wrong.length ? wrong : true;
  }],

  ['reordering an anchor never drops or invents a widget', (src) => {
    const wrong = [];
    const { api: base } = load(src);
    Object.keys(base.HOME_WIDGETS).forEach((a) => {
      const ids = base.HOME_WIDGETS[a].map((w) => w[0]);
      const other = Object.keys(base.HOME_WIDGETS).filter((b) => b !== a).map((b) => base.HOME_WIDGETS[b][0][0]);
      const want = ids.slice(-2).reverse();
      const { api } = load(src);
      // a one-id list is not an id: String(['hero']) is 'hero', so it would draw its widget twice
      api.cubbyApplyConfig({ home: { order: { [a]: want.concat([want[0], 'banner', [want[0]], [want[1]]], other) } } }, true);
      const got = api.homeOrder(a);
      if (!same(sorted(got), sorted(ids)) || got.length !== ids.length) wrong.push(a + ' became ' + got.join(','));
      else if (!same(got.slice(0, 2), want)) wrong.push(a + ' ignored the configured order');
    });
    return wrong.length ? wrong : true;
  }],

  ['config carries nothing beyond pro, rollout and home', (src) => {
    const { api } = load(src);
    // layout is validated by tools/sdui_layout_check.js; one that fails it adds no key at all.
    const out = api.cubbyConfigClean({ features: { den: true }, logging: {}, html: '<p>', pro: { launch: 'June', extra: 1 },
      home: { hide: [], order: {}, layout: 'free' }, rollout: {}, layout: { v: 2, html: '<p>' } });
    const wrong = [];
    if (!same(sorted(Object.keys(out)), TOP_KEYS)) wrong.push('top keys ' + Object.keys(out).join(','));
    if (Object.keys(out.pro).some((k) => PRO_KEYS.indexOf(k) < 0)) wrong.push('pro keys ' + Object.keys(out.pro).join(','));
    if (!same(sorted(Object.keys(out.home)), ['hide', 'order'])) wrong.push('home keys ' + Object.keys(out.home).join(','));
    return wrong.length ? wrong : true;
  }],

  ['a cached copy is re-validated and never written back; a live one is cached', (src) => {
    const { api, store } = load(src);
    const wrong = [];
    // Spaced out on purpose: a write-back re-serialises it, so the bytes change if it happens.
    store[api.CONFIG_KEY] = '{ "pro": { "launch": "<i>x</i>" } }';
    const before = store[api.CONFIG_KEY];
    api.cubbyApplyConfig(JSON.parse(before), true);
    if (api.proLaunch() !== api.PRO_LAUNCH) wrong.push('a cached bad launch was used');
    if (store[api.CONFIG_KEY] !== before) wrong.push('the boot read wrote itself back');
    api.cubbyApplyConfig({ pro: { launch: 'March 2027' } }, false);
    if (!String(store[api.CONFIG_KEY] || '').includes('March 2027')) wrong.push('a live document was not cached');
    api.cubbyApplyConfig(null, false);
    if (api.CONFIG_KEY in store) wrong.push('a deleted document stayed cached');
    return wrong.length ? wrong : true;
  }],

  ['the boot read of the cached copy: a real boot reads it, a gate boot (?e2e, ?fsemu) does not, and only ?cfgcache=1 turns it back on', (src) => {
    // The end-of-script block, run for real. A gate must render what the code says, not what this browser once cached, so
    // e2e and fsemu boots skip the read; test/home-same.test.js plants a copy and boots ?e2e=1&cfgcache=1 to prove the
    // app's own read applies it before the first paint. Anything else a parent can have in the URL reads the cache as ever.
    const wrong = [];
    const block = slice(src, 'try{\n  if(!/[?&](e2e|fsemu)=/', '\n}catch(e){}', 'the boot read of the cached config');
    const reads = (search) => {
      const { api, store, ctx } = load(src);
      store[api.CONFIG_KEY] = JSON.stringify({ home: { hide: ['tips'] } });
      const before = store[api.CONFIG_KEY];
      ctx.location = { search };
      vm.runInContext(block, ctx);
      if (store[api.CONFIG_KEY] !== before) wrong.push(`the boot read wrote itself back under ${JSON.stringify(search)}`);
      return api.homeHidden('tips');
    };
    [['', true], ['?go=feed', true], ['?utm_source=x', true], ['?cfgcache=1', true], ['?e2e=1&cfgcache=1', true], ['?fsemu=1&cfgcache=1', true], ['?cfgcache=1&e2e=1', true],
      ['?e2e=1', false], ['?fsemu=1', false], ['?utm=a&e2e=1', false], ['?e2e=1&cfgcache=0', false], ['?e2e=1&cfgcache=10', false], ['?e2e=1&xcfgcache=1', false], ['?e2e=1&cfgcache=', false]]
      .forEach(([search, want]) => { if (reads(search) !== want) wrong.push(`${JSON.stringify(search)} ${want ? 'must read' : 'must not read'} the cached copy`); });
    return wrong.length ? wrong : true;
  }],

  ['every widget renderHome builds is in the registry, and every registry id is built', (src) => {
    const { api } = load(src);
    const fn = slice(src, 'function renderHome(){', '\n}\n', 'renderHome');
    const wKeys = []; let m;
    const wRe = /\bw(?:\.([a-z][\w]*)|\['([a-z-]+)'\])\s*=(?!=)/g;
    while ((m = wRe.exec(fn))) wKeys.push(m[1] || m[2]);
    const alLit = (fn.match(/const al=\{([^}]*)\}/) || [])[1];
    if (alLit === undefined) return ['cannot find the al={...} alert slots in renderHome'];
    const alKeys = []; const kRe = /(?:'([a-z-]+)'|([a-z][\w]*))\s*:/g;
    while ((m = kRe.exec(alLit))) alKeys.push(m[1] || m[2]);
    const ids = (a) => api.HOME_WIDGETS[a].map((w) => w[0]);
    const wrong = [];
    if (!same(sorted(wKeys), sorted(ids('top').concat(ids('feed'))))) wrong.push({ built: sorted(wKeys), registry: sorted(ids('top').concat(ids('feed'))) });
    if (!same(sorted(alKeys), sorted(ids('alerts')))) wrong.push({ alerts: sorted(alKeys), registry: sorted(ids('alerts')) });
    ['top', 'feed'].forEach((a) => { if (!fn.includes(`slot('${a}')`)) wrong.push(`renderHome never prints slot('${a}')`); });
    if (!/w\.alerts\s*=\s*homeOrder\('alerts'\)/.test(fn)) wrong.push("the alert pills are not ordered by homeOrder('alerts')");
    return wrong.length ? wrong : true;
  }],

  ['the home keeps its order: with no document, every anchor lays out exactly the widgets the spec writes out', (src) => {
    const { api } = load(src);
    api.cubbyApplyConfig(null, true);
    const wrong = [];
    if (!same(sorted(Object.keys(api.HOME_WIDGETS)), sorted(Object.keys(DEFAULT_HOME)))) wrong.push('anchors ' + Object.keys(api.HOME_WIDGETS).join(','));
    Object.keys(DEFAULT_HOME).forEach((a) => {
      if (!same(api.HOME_WIDGETS[a], DEFAULT_HOME[a])) wrong.push({ anchor: a, registry: api.HOME_WIDGETS[a], spec: DEFAULT_HOME[a] });
      let got; try { got = api.homeOrder(a); } catch (e) { got = 'threw ' + e.message; }
      const want = DEFAULT_HOME[a].map((w) => w[0]);
      if (!same(got, want)) wrong.push({ anchor: a, homeOrder: got, spec: want });
    });
    // nothing is hidden with no document, and no document can hide a locked widget, by hide or by rollout
    const ids = [].concat(...Object.keys(DEFAULT_HOME).map((a) => DEFAULT_HOME[a].map((w) => w[0])));
    ids.forEach((id) => { if (api.homeHidden(id)) wrong.push('hidden with no document: ' + id); });
    const { api: H } = load(src);
    const off = {}; ids.forEach((id) => { off[id] = 'off'; });
    H.cubbyApplyConfig({ home: { hide: ids }, rollout: off }, true);
    LOCKED.forEach((id) => { if (H.homeHidden(id)) wrong.push('a document hid a locked widget: ' + id); });
    if (!H.homeHidden('tips')) wrong.push('the hide-everything document hid nothing (the companion)');
    return wrong.length ? wrong : true;
  }],

  ['the home frame: everything above and below the today strip is printed exactly as the spec writes it', (src) => {
    const h = home(src);
    const s0 = h.code.indexOf('return `<div class="fade-in home-today">');
    const s1 = h.code.lastIndexOf('`;');
    if (s0 < 0 || s1 < s0) return ['cannot find renderHome\'s return `<div class="fade-in home-today">...`;'];
    const t = h.code.slice(s0 + 8, s1).replace(/\$\{\s*''\}/g, '').replace(/\s+/g, ' ');
    const ts = t.indexOf('<div class="today-strip">');
    if (ts < 0) return ['the today strip is gone from the template'];
    let d = 0, end = -1; const re = /<div\b|<\/div>/g; re.lastIndex = ts; let m;
    while ((m = re.exec(t))) { if (m[0] === '</div>') { if (--d === 0) { end = m.index + 6; break; } } else d++; }
    const head = t.slice(0, ts + '<div class="today-strip">'.length), tail = end < 0 ? null : t.slice(end);
    const wrong = [];
    const diff = (got, want, where) => {
      let k = 0; while (k < got.length && got[k] === want[k]) k++;
      wrong.push(`${where} differs at ${k}: got ${JSON.stringify(got.slice(Math.max(0, k - 20), k + 50))}, the spec says ${JSON.stringify(want.slice(Math.max(0, k - 20), k + 50))}`);
    };
    if (head !== FRAME_HEAD) diff(head, FRAME_HEAD, 'above the today strip');
    if (tail !== FRAME_TAIL) diff(tail || '', FRAME_TAIL, 'below the today strip');
    return wrong.length ? wrong : true;
  }],

  ['the new Today prints the same pieces: its block is written once as the spec writes it, on in the code with logging that remembers off, and no pill waits on anything', (src, raw, today) => {
    const wrong = [];
    if (raw.split(TODAY_BLOCK).length !== 2) wrong.push('the block in renderHome is not there exactly once, as the spec writes it');
    if (!/'homeAnswer':\s*'all'/.test(raw)) wrong.push("homeAnswer is not 'all' in ROLLOUT");
    if (!/'logRemembers':\s*'off'/.test(raw)) wrong.push("logRemembers is not 'off' in ROLLOUT: it is a release of its own");
    if (raw.split('const td = todayOn() && !myLossHolding();').length !== 2) wrong.push('a loss is not asked before the new Today');
    const fn = slice(today, 'function todayHome(p){', '\n}\n', 'todayHome');
    TODAY_PRINTS.forEach((k) => { if (fn.split('\n    ${p.' + k + '}\n').length !== 2) wrong.push(`todayHome does not print p.${k} bare, once`); });
    const old = slice(raw, '  return `<div class="fade-in home-today">', '</div>`;\n}', "today's home"), block = slice(raw, '    return todayHome({', '});', 'the call of todayHome');
    const printed = [...new Set([...old.matchAll(/\$\{\s*([A-Za-z_]\w*)(\('\w+'\))?/g)].map((m) => m[1] + (m[2] || '')))].concat('surfaceCard');
    if (printed.length < 15) wrong.push(`only ${printed.length} pieces read off today's home`);
    printed.filter((n) => !TODAY_REPLACES.includes(n)).forEach((n) => { if (!new RegExp('(?<![\\w$])' + n.replace(/[()]/g, '\\$&') + (n.endsWith(')') ? '' : '(?![\\w$])')).test(block.replace(/(\w+):/g, ' '))) wrong.push(`today's home prints ${n}, and the new Today is not given it`); });
    [...block.matchAll(/(?<=[{,]\s*)(\w+):/g)].forEach((m) => { if (!new RegExp('\\bp\\.' + m[1] + '\\b').test(today)) wrong.push(`todayHome is given ${m[1]} and prints it nowhere`); });
    return wrong.length ? wrong : true;
  }],

  ['the home prints what the queue leaves: its fixed lines are written once, as the spec writes them, and it returns once', (src) => {
    const h = home(src);
    const wrong = [];
    PINNED.forEach(([line, why]) => { const n = count(h.code, line); if (n !== 1) wrong.push(`${why}: ${JSON.stringify(line.trim())} is written ${n} times, not once`); });
    WRITTEN_ONCE.forEach((name) => {
      const n = (h.bare.match(new RegExp('(?<![\\w$.])' + name.replace('.', '\\.') + '\\s*=(?![=>])', 'g')) || []).length;
      if (n !== 1) wrong.push(`${name} is assigned ${n} times, not once`);
    });
    // one return: the template. The ones inside waits are its own.
    const w = h.code.indexOf(PINNED[0][0]);
    const rest = w < 0 ? h.bare : h.bare.slice(0, w) + h.bare.slice(w + PINNED[0][0].length);
    const r = (rest.match(/(?<![\w$.])return\b/g) || []).length;
    if (r !== 1) wrong.push(`renderHome returns in ${r} places outside waits, not once: an early return skips the alert pills`);
    return wrong.length ? wrong : true;
  }],

  ['every use of the queue\'s names in renderHome is a form this check can read', (src) => {
    const h = home(src);
    const wrong = [];
    Object.keys(QUEUE_FORMS).forEach((name) => {
      const re = new RegExp('(?<![\\w$.])' + name + '\\b', 'g'); let m, n = 0;
      while ((m = re.exec(h.bare))) {
        n++;
        const at = h.code.slice(m.index - 6, m.index) === 'const ' ? m.index - 6 : m.index;
        const text = h.code.slice(at, at + 160);
        if (!QUEUE_FORMS[name].some((f) => f.test(text))) wrong.push(`line ${lineIn(src, h, m.index)}: ${name} used as ${JSON.stringify(text.split('\n')[0].slice(0, 70))}, a form this check cannot read`);
      }
      if (!n) wrong.push(`found no ${name} in renderHome: the queue moved, so this check would read nothing`);
    });
    return wrong.length ? wrong : true;
  }],

  ['the locked pills are filled before the queue and read nothing it decides', (src) => {
    const h = home(src);
    const wrong = [];
    const a = h.bare.indexOf('const al={'), b = h.bare.indexOf('al.month', a);
    if (a < 0 || b < 0) return ['cannot find const al={ ... al.month in renderHome'];
    const region = h.bare.slice(a, b);
    LOCKED_FILLS.forEach((id) => {
      const re = () => new RegExp('(?<![\\w$.])al\\.' + id + '\\s*\\+=', 'g');
      const inside = (region.match(re()) || []).length, all = (h.bare.match(re()) || []).length;
      if (!inside || inside !== all) wrong.push(`al.${id} is filled ${all} times, ${inside} of them in the locked fills (const al={ up to al.month)`);
    });
    const state = () => new RegExp(QUEUE_STATE, 'g');
    let m; const sr = state();
    while ((m = sr.exec(region))) wrong.push(`line ${lineIn(src, h, a + m.index)}: the locked fills read ${m[1] || m[2]}`);
    // one step back: a const or let defined above the fills that they read
    const dre = /(?<![\w$.])(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=([^\n]*)/g; const read = new Set(region.match(/[A-Za-z_$][\w$]*/g) || []);
    while ((m = dre.exec(h.bare.slice(0, a)))) {
      if (!read.has(m[1])) continue;
      const q = state().exec(m[2]);
      if (q) wrong.push(`the locked fills read ${m[1]}, which is built from ${q[1] || q[2]}`);
    }
    return wrong.length ? wrong : true;
  }],

  ['the one-card queue holds exactly the cards the spec names (the companion: the matcher reads every one)', (src) => {
    const q = readQueue(src);
    const ids = sorted([...new Set(q.touched.map(([id]) => id))]);
    const wrong = q.wrong.slice();
    if (!same(ids, QUEUE)) wrong.push({ queue: ids, spec: QUEUE });
    // the alert-slot matcher must find the two real places that empty a gentle pill: when one waits, and in quiet hours
    if (q.emptied.length !== 2) wrong.push('found ' + q.emptied.length + " writes to an alert slot, not the two al[id]='' in gentle.forEach");
    return wrong.length ? wrong : true;
  }],

  ['the one-card queue never makes a locked widget wait: a due dose, fever or visit always shows', (src) => {
    const q = readQueue(src);
    const locked = q.touched.filter(([id]) => LOCKED.includes(id)).map(([id, where]) => id + ' (' + where + ')');
    const wrong = q.wrong.concat(q.alBad, locked);
    // the two loops that empty a gentle pill, whole, so nothing can ride inside one
    const code = home(src).code;
    GENTLE_LOOPS.forEach((l) => { const n = count(code, l); if (n !== 1) wrong.push(`${JSON.stringify(l)} is written ${n} times, not once`); });
    const loops = count(code, 'gentle.forEach(');
    if (loops !== GENTLE_LOOPS.length) wrong.push(`gentle.forEach( appears ${loops} times, the spec writes ${GENTLE_LOOPS.length}`);
    return wrong.length ? wrong : true;
  }],

  ['the markers: every slot entry and every alert goes through mark(), its ids come only from homeOrder, and an empty widget gets no pair (the companion: the real lines run and are read back)', (src) => {
    const h = home(src);
    const wrong = [];
    // 1. mark is written once, as the spec writes it, and called in exactly the two places that print a widget
    const n = count(h.code, MARK_LINE);
    if (n !== 1) wrong.push(`mark() is written ${n} times as the spec writes it, not once`);
    const calls = (h.bare.match(/(?<![\w$.])mark\s*\(/g) || []).length;
    if (calls !== 2) wrong.push(`mark( is called ${calls} times, not twice (once for the slot entries, once for the alert pills)`);
    // 2. the two statements that print widgets, read as statements: root, one map, only names the spec allows
    const stmt = (start, end) => {
      const i = h.code.indexOf(start); if (i < 0) return null;
      const j = h.code.indexOf(end, i); return j < 0 ? null : { code: h.code.slice(i, j + end.length), bare: h.bare.slice(i, j + end.length) };
    };
    const al = stmt('w.alerts =', ';\n'), sl = stmt('const slot =', ';\n');
    const read = (st, what, root, mapBody, wrap) => {
      if (!st) return wrong.push(`cannot find ${what} in renderHome`);
      const body = st.code.replace(/^\s*(?:const slot|w\.alerts)\s*=\s*(?:a\s*=>\s*)?/, '').replace(/;\s*$/, '');
      const inner = wrap ? (body.startsWith(wrap[0]) && body.endsWith(wrap[1]) ? body.slice(wrap[0].length, body.length - wrap[1].length) : null) : body;
      if (inner === null) return wrong.push(`${what} is not wrapped in its anchor pair ${wrap[0]} ... ${wrap[1]}`);
      if (!inner.startsWith(root)) wrong.push(`${what} does not start from ${root}: its ids would not come from the registry`);
      const maps = inner.split('.map(').length - 1;
      if (maps !== 1 || !inner.includes('.map(' + mapBody + ')')) wrong.push(`${what} does not print through exactly one .map(${mapBody})`);
      const names = (st.bare.match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) || []).filter((x) => ALLOWED_PRINT_NAMES.indexOf(x) < 0);
      if (names.length) wrong.push(`${what} reads ${[...new Set(names)].join(', ')}, a name the spec does not allow where ids are chosen (config text must never reach a marker)`);
    };
    read(al, 'the alert pills', "homeOrder('alerts')", 'id=>mark(id,al[id])', null);
    read(sl, 'the slot', 'homeOrder(a)', 'id=>mark(id,w[id])', ["'<!--a:'+a+'-->'+", "+'<!--/a:'+a+'-->'"]);
    // 3. every slot( call names an anchor the registry has, by literal
    const { api } = load(src);
    const slots = [...h.code.matchAll(/(?<![\w$.])slot\(([^)]*)\)/g)].map((m) => m[1]);
    slots.forEach((a) => { if (!/^'[a-z]+'$/.test(a) || !api.HOME_WIDGETS[a.slice(1, -1)]) wrong.push(`slot(${a}) names an anchor by something other than a registry literal`); });
    // 4. run the real lines, even when the reading above found something: the two halves are graded on their own. The companion: marked widgets are found by the same reader that must find nothing for an empty one.
    try {
    const i = h.code.indexOf('const mark ='), j = h.code.indexOf(';\n', h.code.indexOf('const slot ='));
    if (i < 0 || j < 0) throw new Error('cannot find the lines from const mark to const slot to run');
    const lines = h.code.slice(i, j + 1).replace(/\bw\.ask = [^\n]*\n/, '');
    const build = (cfg, fill) => {
      const L = load(src); L.api.cubbyApplyConfig(cfg, true);
      const w = {}, alr = {}, homeWait = {};
      ['top', 'feed'].forEach((a) => L.api.HOME_WIDGETS[a].forEach(([id]) => { w[id] = fill(id); }));
      L.api.HOME_WIDGETS.alerts.forEach(([id]) => { alr[id] = fill(id); });
      const ctx = { w, al: alr, homeWait, homeOrder: L.api.homeOrder, homeHidden: L.api.homeHidden, out: null };
      vm.createContext(ctx);
      vm.runInContext(lines + '\nout = { top: slot("top"), feed: slot("feed"), alerts: w.alerts };', ctx);
      return { out: ctx.out, L };
    };
    const tags = (html) => [...html.matchAll(/<!--(\/?)([wa]):([^>]*?)-->/g)].map((m) => ({ close: !!m[1], kind: m[2], id: m[3] }));
    const reg = {}; Object.keys(api.HOME_WIDGETS).forEach((a) => api.HOME_WIDGETS[a].forEach(([id]) => { reg[id] = a; }));
    const balanced = (html) => { const st = []; for (const t of tags(html)) { if (!t.close) st.push(t.kind + t.id); else if (st.pop() !== t.kind + t.id) return false; } return st.length === 0; };
    const pair = (id, body) => `<!--w:${id}-->${body}<!--/w:${id}-->`;
    // every widget filled: each is wrapped, in homeOrder's order, and the feed's alerts entry holds the pills' pairs
    const full = build(null, (id) => `<i data-id="${id}"></i>`);
    ['top', 'feed'].forEach((a) => {
      const want = full.L.api.homeOrder(a).map((id) => pair(id, id === 'alerts' ? full.out.alerts : `<i data-id="${id}"></i>`)).join('\n    ');
      const got = full.out[a];
      if (got !== `<!--a:${a}-->${want}<!--/a:${a}-->`) wrong.push(`the ${a} slot prints ${JSON.stringify(got.slice(0, 160))}, not every entry marked in order`);
      if (!balanced(got)) wrong.push(`the ${a} slot's markers are not balanced`);
    });
    const wantAl = full.L.api.homeOrder('alerts').map((id) => pair(id, `<i data-id="${id}"></i>`)).join('');
    if (full.out.alerts !== wantAl) wrong.push(`the alert pills print ${JSON.stringify(full.out.alerts.slice(0, 160))}, not every pill marked in order`);
    // taking the markers out leaves exactly the unmarked page: nothing but comments was added
    const bare = (html) => html.replace(/<!--\/?[wa]:[^>]*?-->/g, '');
    const plain = full.L.api.homeOrder('feed').map((id) => (id === 'alerts' ? full.L.api.homeOrder('alerts').map((x) => `<i data-id="${x}"></i>`).join('') : `<i data-id="${id}"></i>`)).join('\n    ');
    if (bare(full.out.feed) !== plain) wrong.push('with the markers taken out the feed is not what it printed before them');
    // the empty rule: a widget that drew '' has no pair, and an anchor with nothing in it still has its own
    const none = build(null, () => '');
    ['top', 'feed'].forEach((a) => { if (tags(none.out[a]).some((t) => t.kind === 'w')) wrong.push(`an empty widget got a pair in ${a}: ${JSON.stringify(none.out[a].slice(0, 120))}`); if (!none.out[a].startsWith(`<!--a:${a}-->`) || !none.out[a].endsWith(`<!--/a:${a}-->`)) wrong.push(`the empty ${a} anchor lost its own pair`); });
    const one = build(null, (id) => (id === 'dose' ? '<i></i>' : ''));
    if (one.out.alerts !== pair('dose', '<i></i>')) wrong.push(`one pill drew, so only it is marked: got ${JSON.stringify(one.out.alerts)}`);
    if (!one.out.feed.includes(pair('alerts', pair('dose', '<i></i>')))) wrong.push('the feed entry for the alerts does not hold the dose pill pair');
    // hostile config: whatever a document says, every id in a marker is a registry id, in its own anchor
    const hostile = [{ home: { order: { feed: ['<script>', 'x"y', 'hero', 'dose'], top: ['consent', 'a--b'], alerts: ['--><b>', 'visit'] }, hide: ['tips', '<i>'] } }, { home: { order: { feed: ['server', 'hero'] }, hide: ['hero'] } },
      { home: { order: { feed: [['hero'], 'tips'], top: [['consent']], alerts: [['dose'], ['month']] }, hide: [['tips']] } }];
    hostile.forEach((cfg, k) => {
      const r = build(cfg, (id) => `<i data-id="${id}"></i>`);
      ['top', 'feed'].forEach((a) => tags(r.out[a]).forEach((t) => { if (t.kind === 'w' && reg[t.id] !== a && !(a === 'feed' && reg[t.id] === 'alerts')) wrong.push(`document ${k}: ${JSON.stringify(t.id)} marked in ${a}`); if (t.kind === 'a' && t.id !== a) wrong.push(`document ${k}: anchor ${JSON.stringify(t.id)} in ${a}`); }));
      tags(r.out.alerts).forEach((t) => { if (reg[t.id] !== 'alerts') wrong.push(`document ${k}: ${JSON.stringify(t.id)} marked among the alert pills`); });
      // and each id is marked once: a one-id list that String() turned back into an id would draw its widget twice
      ['top', 'feed', 'alerts'].forEach((x) => { const seen = {}; tags(r.out[x]).filter((t) => t.kind === 'w' && !t.close).forEach((t) => { seen[t.id] = (seen[t.id] || 0) + 1; }); Object.keys(seen).filter((id) => seen[id] > 1).forEach((id) => wrong.push(`document ${k}: ${id} is marked ${seen[id]} times in ${x}`)); });
    });
    } catch (e) { wrong.push('running the real lines threw: ' + e.message); }
    return wrong.length ? wrong : true;
  }]
];

const TODAY_SRC = fs.readFileSync(path.join(ROOT, 'app/today.js'), 'utf8');
function run(src) {
  const bare = withoutToday(src);   // today's home without the new Today's block; the block has a check of its own
  return CHECKS.map(([name, fn]) => {
    let r;
    try { r = fn(bare, src, TODAY_SRC); } catch (e) { r = ['threw: ' + e.message]; }
    return { name, ok: r === true, detail: r === true ? null : r };
  });
}

/* Each break names the check it must turn red. A break that no longer applies is itself a failure:
   the source moved, and a self-test that mutates nothing proves nothing. */
const once = (s, a, b) => (s.split(a).length === 2 ? s.replace(a, () => b) : s);   // exactly one match, or no break
const MUTATIONS = [
  ['plain-text pattern loosened', 'markup, quotes', (s) => s.replace(/const CONFIG_TEXT = [^\n]*;/, 'const CONFIG_TEXT = /^[\\s\\S]{0,999}$/;')],
  ['link pattern loosened to any https', 'checkout links', (s) => s.replace(/const CONFIG_URL = [^\n]*;/, 'const CONFIG_URL = /^https:\\/\\//;')],
  ['the dose pill unlocked in the registry', 'locked widgets are exactly', (s) => s.replace("['dose',1]", "['dose',0]")],
  ['the validator stops honouring locks', 'can never be hidden', (s) => s.replace('if(l) locked[id]=1;', 'void l;')],
  ['a short order list drops the rest', 'never drops', (s) => s.replace('const order=first.concat(ids.filter(id=>first.indexOf(id)<0));', 'const order=first.length?first.slice():ids.slice();')],
  ['taste cap raised to 200', 'taste counts', (s) => s.replace('n>=0 && n<=20', 'n>=0 && n<=200')],
  ['an extra key passed through', 'nothing beyond', (s) => s.replace('  if(layout) out.layout=layout;\n  return out;', '  if(layout) out.layout=layout;\n  if(raw.features) out.features=raw.features;\n  return out;')],
  ['the boot read writes itself back', 'never written back', (s) => s.replace('if(!fromCache){', 'if(true){')],
  ['renderHome builds a widget the registry lacks', 'every widget renderHome', (s) => s.replace('  const slot = a =>', "  w.promo = '';\n  const slot = a =>")],
  ['the launch accessor loses its fallback', 'no document', (s) => s.replace("function proLaunch(){ return ('launch' in CFG.pro) ? CFG.pro.launch : PRO_LAUNCH; }", 'function proLaunch(){ return CFG.pro.launch; }')],
  ['hero and tips swap places in the feed', 'keeps its order', (s) => once(s, "['hero',0],['tips',0]", "['tips',0],['hero',0]")],
  ['homeOrder turns the alert pills round when no document is set', 'keeps its order', (s) => once(s, '  return order;\n', "  return anchor==='alerts' ? order.slice().reverse() : order;\n")],
  ['the top slot drops below Quick log', 'home frame', (s) => once(s, "${slot('top')}\n    ${quickBlock}", "${quickBlock}\n    ${slot('top')}")],
  ['something is printed between Quick log and the feed', 'home frame', (s) => once(s, "${quickBlock}\n    ${slot('feed')}", "${quickBlock}\n    ${w.ask}\n    ${slot('feed')}")],
  ['the install card leaves the queue', 'holds exactly the cards', (s) => once(s, "const gentle=['month','poster','child','install'];", "const gentle=['month','poster','child'];")],
  ['a due visit joins the gentle cards', 'never makes a locked', (s) => once(s, "const gentle=['month','poster','child','install'];", "const gentle=['month','poster','child','install','visit'];")],
  ['the dose pill waits its turn', 'never makes a locked', (s) => once(s, "    if(waits('guide', w.guide)) homeWait.guide=1;", "    if(waits('dose', al.dose)) al.dose='';\n    if(waits('guide', w.guide)) homeWait.guide=1;")],
  ['the gentle loop walks every alert pill', 'never makes a locked', (s) => once(s, "gentle.forEach(id=>{ if(waits(id, al[id])) al[id]=''; });", "homeOrder('alerts').forEach(id=>{ if(waits(id, al[id])) al[id]=''; });")],
  ['alert pills drawn one at a time', 'fixed lines', (s) => once(s, ".map(id=>mark(id,al[id])).join('');", ".map(id=>mark(id,al[id])).filter(Boolean).slice(0,1).join('');")],
  ['the feed capped at three cards', 'fixed lines', (s) => once(s, ".map(id=>mark(id,w[id])).join('\\n    ')", ".map(id=>mark(id,w[id])).filter(Boolean).slice(0,3).join('\\n    ')")],
  ['the consent banners wait for Get started', 'fixed lines', (s) => once(s, 'w.consent = consentBanners();', "w.consent = gsCard ? '' : consentBanners();")],
  ['nothing ever waits its turn', 'fixed lines', (s) => once(s, 'if(kept) return true;', 'if(kept) return false;')],
  ['an early return at night skips the pills', 'fixed lines', (s) => once(s, "  const al={dose:''", "  if(isNightHome()) return '';\n  const al={dose:''")],
  ['the new Today holds the pills back at night', 'the new Today', (s) => once(s, '      alerts:pills,', "      alerts:isNightHome()?'':pills,")],
  ['the new Today is drawn after a loss', 'the new Today', (s) => once(s, 'const td = todayOn() && !myLossHolding();', 'const td = todayOn();')],
  ['a card is added to today\'s home only', 'the new Today', (s) => once(s, '    ${hoRow}\n', '    ${hoRow}\n    ${newCard}\n')],
  ['the new Today is off in the code', 'the new Today', (s) => once(s, "'homeAnswer': 'all'", "'homeAnswer': 'off'")],
  ['logging that remembers is on in the code', 'the new Today', (s) => once(s, "'logRemembers': 'off'", "'logRemembers': 'all'")],
  ['Quick log hidden at night', 'fixed lines', (s) => once(s, 'const quickBlock = `', "const quickBlock = isNightHome() ? '' : `")],
  ['a visit waits while Get started shows', 'locked pills', (s) => once(s, 'if(uv){', 'if(uv && !gsCard){')],
  ['a visit waits on the last paint\'s queue', 'locked pills', (s) => once(s, 'const uv=upcomingVisit();', 'const uv=(window.__homeOneCard&&window.__homeOneCard.kept)?null:upcomingVisit();')],
  ['a fever waits for the morning', 'locked pills', (s) => once(s, 'const fev=lastFeverEvent();', 'const fev=inQuietHours()?null:lastFeverEvent();')],
  ['homeWait written through Object.assign', 'every use', (s) => once(s, "if(waits('guide', w.guide)) homeWait.guide=1;", "if(waits('guide', w.guide)) Object.assign(homeWait,{guide:1,alerts:1});")],
  ['an alert pill emptied through Object.assign', 'every use', (s) => once(s, "if(waits('guide', w.guide)) homeWait.guide=1;", "Object.assign(al,{visit:''});\n    if(waits('guide', w.guide)) homeWait.guide=1;")],
  ['the gentle list grows at run time', 'every use', (s) => once(s, "const gentle=['month','poster','child','install'];", "const gentle=['month','poster','child','install'].concat(quiet?['visit']:[]);")],
  ['a shadowed id empties a locked pill', 'never makes a locked', (s) => once(s, "gentle.forEach(id=>{ al[id]=''; });", "gentle.forEach(id=>{ [id,'visit'].map(id=>{ al[id]=''; }); });")],
  ['the gentle loop commented out', 'never makes a locked', (s) => once(s, "    gentle.forEach(id=>{ if(waits(id, al[id])) al[id]=''; });\n", "    // gentle.forEach(id=>{ if(waits(id, al[id])) al[id]=''; });\n")],
  ['a promo card above the top slot', 'home frame', (s) => once(s, '    ${wwLine}\n', '    ${wwLine}\n    ${promoBanner()}\n')],
  ['rollout off hides a locked widget', 'keeps its order', (s) => once(s, 'function homeHidden(id){ return CFG.home.hide.indexOf(id)>=0; }', "function homeHidden(id){ return CFG.home.hide.indexOf(id)>=0 || CFG.rollout[id]==='off'; }")],
  ['the nudge hidden with no document', 'keeps its order', (s) => once(s, 'function homeHidden(id){ return CFG.home.hide.indexOf(id)>=0; }', "function homeHidden(id){ return CFG.home.hide.indexOf(id)>=0 || id==='nudge'; }")],
  ['a slot entry is printed without its marker', 'the markers', (s) => once(s, '.map(id=>mark(id,w[id]))', '.map(id=>w[id])')],
  ['an alert pill is printed without its marker', 'the markers', (s) => once(s, '.map(id=>mark(id,al[id]))', '.map(id=>al[id])')],
  ['the slot takes its ids from the config order', 'the markers', (s) => once(s, "'-->'+homeOrder(a).filter(", "'-->'+(CFG.home.order[a]||homeOrder(a)).filter(")],
  ['an alert pill is marked with a fixed id', 'the markers', (s) => once(s, '.map(id=>mark(id,al[id]))', ".map(id=>mark('dose',al[id]))")],
  ['a third widget is marked outside the two statements', 'the markers', (s) => once(s, "w.ask = homeHidden('ask') ? '' : askBoxRow();", "w.ask = homeHidden('ask') ? '' : mark('ask',askBoxRow());")],
  ['an empty widget gets a pair too', 'the markers', (s) => once(s, "const mark = (id,h) => h ? '<!--w:'+id+'-->'+h+'<!--/w:'+id+'-->' : h;", "const mark = (id,h) => '<!--w:'+id+'-->'+h+'<!--/w:'+id+'-->';")],
  ['a gate boot reads the cached config too', 'the boot read of the cached copy', (s) => once(s, "if(!/[?&](e2e|fsemu)=/.test(location.search) || /[?&]cfgcache=1(&|$)/.test(location.search)){", "if(true){")],
  ['cfgcache never turns the read back on', 'the boot read of the cached copy', (s) => once(s, " || /[?&]cfgcache=1(&|$)/.test(location.search)){", "){")],
  ['cfgcache=0 turns the read on too', 'the boot read of the cached copy', (s) => once(s, "/[?&]cfgcache=1(&|$)/.test(location.search)", "/[?&]cfgcache=/.test(location.search)")],
  ['the order loop takes an id that is not a string (a one-id list draws its widget twice)', 'reordering an anchor', (s) => once(s, "if(typeof id==='string' && anchorOf[id]===a && seen.indexOf(id)<0)", "if(anchorOf[id]===a && seen.indexOf(id)<0)")],
  ['the order loop takes an id that is not a string (the markers see it twice)', 'the markers', (s) => once(s, "if(typeof id==='string' && anchorOf[id]===a && seen.indexOf(id)<0)", "if(anchorOf[id]===a && seen.indexOf(id)<0)")],
  ['the hide loop takes an id that is not a string', 'a locked widget can never be hidden', (s) => once(s, "if(typeof id==='string' && anchorOf[id] && !locked[id]", "if(anchorOf[id] && !locked[id]")],
  ['the anchor loses its closing marker', 'the markers', (s) => once(s, "+'<!--/a:'+a+'-->';", ";")],
  ['the markers become elements', 'the markers', (s) => once(s, "const mark = (id,h) => h ? '<!--w:'+id+'-->'+h+'<!--/w:'+id+'-->' : h;", "const mark = (id,h) => h ? '<div data-w=\"'+id+'\">'+h+'</div>' : h;")],
  ['quiet hours make the alerts slot wait', 'never makes a locked', (s) => once(s, "['teach','get-started','guide','server','nudge','coach','tips','good-read'].forEach(id=>{ homeWait[id]=1; })", "['teach','get-started','guide','server','nudge','coach','tips','good-read','alerts'].forEach(id=>{ homeWait[id]=1; })")]
];

function selfTest(src) {
  let good = true;
  MUTATIONS.forEach(([label, target, mutate]) => {
    const bent = mutate(src);
    const applied = bent !== src;
    const red = applied ? run(bent).filter((r) => !r.ok).map((r) => r.name) : [];
    const pass = applied && red.some((n) => n.includes(target));
    if (!pass) good = false;
    console.log(`  self-test ${pass ? 'ok ' : 'BAD'} ${label}${!applied ? ' (mutation did not apply: the source moved)' : (pass ? '' : ' (stayed green: ' + target + ')')}`);
  });
  return good;
}

const src = fs.readFileSync(path.join(ROOT, 'app/index.html'), 'utf8');
if (SELF_TEST) {
  console.log('self-test: every break must turn its own check red');
  if (!selfTest(src)) {
    console.error('config: FAIL, self-test broken; a gate that cannot go red proves nothing');
    process.exit(1);
  }
}
const results = run(src);
results.forEach((r) => console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.ok ? '' : '\n         got: ' + JSON.stringify(r.detail)}`));
const failed = results.filter((r) => !r.ok).length;
if (failed) { console.error(`config: FAIL, ${failed} of ${results.length} checks`); process.exit(1); }
console.log(`config: PASS, ${results.length} checks${SELF_TEST ? `, ${MUTATIONS.length} breaks each went red` : ''}`);
