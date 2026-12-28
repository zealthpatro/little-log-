#!/usr/bin/env node
/* AskCard is the third code component (design/DESIGN-SYSTEM.md §4, docs/plans/2026-10-09-ADR-001-sdui.md).
 * Cubby asks her one thing in a .coach card: the first-open coach marks on four tabs, the install card,
 * and the team's card from config/app (serverCard, layer 2). Each was a hand-written template, and the
 * coach mark printed its title raw and built its Got it from an onclick string. They are one function now.
 * Nothing on screen changes when the card quietly starts printing a word raw, when Not now loses its id,
 * when someone hand-writes a fourth card with an onclick in it, or when the ask job grows a fourth look
 * while the founder decides whether its looks converge. It just waits.
 *
 * So this states the card's contract in its own words and holds askCard to it:
 *   - title, body and both labels are escaped, and the only tags in a card are the component's own
 *   - a 0 prints as 0; a missing value prints nothing, never "undefined"
 *   - only the button and the chip carry an action, data-args only with real args, never an inline handler
 *   - the icon box is uiIco's: a bad colour token falls back to 'line', icons only from I's own keys
 *   - no btn draws no button; a btn draws one .btn-primary, with the 44px padding only when compact
 *   - three cards match pinned copies (the server card's is its markup before this move, byte for byte)
 *   - the card decides nothing: drawing one spends no ask, marks nothing seen and reports nothing
 *   - in app/index.html: no hand-written .coach, every call hands an object with a close and registry acts,
 *     no call (nor a coachMark call, which passes its words straight on) is handed escapeHtml or an entity,
 *     the modules' own cards (every app/*.js) and the other ask looks only fall, exactly the three call
 *     sites, and no alias or other use of askCard or coachMark the scanner cannot read
 *   - the real call sites, run: every coach mark, the install card and the team's card draw the words,
 *     icon, colour, button and close their spec names, with icons from the real I and tokens the CSS defines
 * The registry and the dispatcher belong to tools/alert_pill_check.js, which reads askCard calls too.
 *
 * Static: escapeHtml and the component block run in a vm with stubs, no browser. The probes are plain
 * text: tags, quotes, ampersands, backslashes, U+2028 and numbers. No probe is a script. Calls are found by
 * tools/js_scan.js, which lexes the inline scripts (strings, templates, comments, regex literals), so a call
 * in copy or a comment is never one and a call after an accept="image/*" is never hidden.
 *
 *   node tools/ask_card_check.js               check the tree
 *   node tools/ask_card_check.js --self-test   first break the source many ways and require each break
 *                                              to turn its own numbered check red, then check the tree
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const J = require('./js_scan.js');

const ROOT = path.join(__dirname, '..');
const SELF_TEST = process.argv.includes('--self-test');

/* THE SPEC. Written here, not derived from the code it checks. */
// serverCard, coachMark and the install card in renderHome. A card added or removed changes this on purpose.
const EXPECTED_CALLS = 3;
// Ratchets: they may fall and may not rise. Lower them when the count drops; never raise one to go green.
// The cards app/teach-ui.js (2) and app/log-guide.js (1) still write themselves; they move with those modules.
// Counted across every app/*.js, so a card hand-written in any other module is seen too.
const MODULE_CEILING = 3;
// The four tabs that open with a coach mark, and what each real call site must hand the card.
const COACH_TABS = ['album', 'album', 'health', 'home', 'home', 'log', 'log'];   // three of them twice: the bar from before and Today's bar (homeAnswer) each have their own words for Home, the photos' place and the log's page
const INSTALL_SPEC = { tint: 'feed', icon: 'addHome', btn: { act: 'addToHomeScreen', compact: true }, close: { label: 'Not now', act: 'dismissTip', args: ['install'] } };
// What the team's card looks like when config names one (serverCard runs against this, check 13).
const SERVER_CFG = { id: 'night-feeds', tint: 'sleep', icon: 'moon', title: 'Night feeds, shared', body: 'How two of you can split the nights.',
  button: 'Read it', action: 'open.read', arg: 'sharing-night-feeds' };
// The other looks the ask job has in app/index.html: .vx-setup (2) and .home-prompt (1). Whether they
// converge on the card is the founder's call; until then none may be added.
const ASK_SHAPES_CEILING = 3;
const DEFAULT_TOKEN = 'line';
const ICONS = { star: '<svg data-i="star"></svg>', moon: '<svg data-i="moon"></svg>', addHome: '<svg data-i="addHome"></svg>' };
const OWN_TAGS = ['button', 'div', 'svg'];
const OWN_ATTRS = ['class', 'data-act', 'data-args', 'data-i', 'style'];
const RECORDERS = ['markSeen', 'hasSeen', 'render', 'serverCardTrack', 'dismissCoach', 'dismissTip', 'addToHomeScreen', 'serverCardGo'];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const lineOf = (s, i) => s.slice(0, i).split('\n').length;
const count = (s, sub) => s.split(sub).length - 1;

function slice(src, start, end, label) {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`cannot find ${label} (${JSON.stringify(start)}) in app/index.html`);
  const j = src.indexOf(end, i + start.length);
  if (j < 0) throw new Error(`cannot find the end of ${label} in app/index.html`);
  return src.slice(i, j + end.length);
}

/* escapeHtml plus the component block, in a fresh context each time, with every handler and every
   module a card could reach stubbed as a recorder, so a card that does anything when drawn is seen. */
function load(src) {
  const esc = slice(src, 'function escapeHtml(s){', '\n', 'escapeHtml');
  const core = slice(src, 'const UI_ACTIONS=', '/* ---------- HOME ---------- */', 'the component block').replace('/* ---------- HOME ---------- */', '');
  const calls = [];
  const rec = (name) => function () { calls.push([name, Array.from(arguments)]); return false; };
  const ctx = { I: Object.assign({}, ICONS), document: { addEventListener: () => {} } };
  ctx.window = { CubbyTeach: { askMark: rec('CubbyTeach.askMark') }, cubbyTrack: rec('cubbyTrack') };
  RECORDERS.forEach((h) => { ctx[h] = rec(h); });
  vm.createContext(ctx);
  vm.runInContext(esc + '\n' + core + '\nthis.api = { askCard, UI_ACTIONS };', ctx);
  RECORDERS.forEach((h) => { ctx[h] = rec(h); });   // the block defines some of them itself; record over it
  return { api: ctx.api, calls, ctx };
}

/* A strict reader for the markup one card returns (the reader tools/set_item_check.js uses, copied):
   quoted attributes only, no stray < or >, every tag closed by its own name. Anything else throws. */
function parse(html) {
  const root = { tag: '#root', attrs: {}, kids: [], parent: null };
  let cur = root, i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    const text = html.slice(i, lt < 0 ? html.length : lt);
    if (text) {
      if (text.includes('>')) throw new Error('raw > in text ' + JSON.stringify(text));
      cur.kids.push({ text });
    }
    if (lt < 0) break;
    const rest = html.slice(lt);
    const close = /^<\/([a-z][a-z0-9]*)>/.exec(rest);
    if (close) {
      if (cur.tag !== close[1]) throw new Error(`</${close[1]}> closes <${cur.tag}>`);
      cur = cur.parent; i = lt + close[0].length; continue;
    }
    const open = /^<([a-z][a-z0-9]*)/.exec(rest);
    if (!open) throw new Error('stray < at ' + JSON.stringify(rest.slice(0, 30)));
    let j = lt + open[0].length; const attrs = {};
    for (;;) {
      const m = /^\s+([a-z][a-z0-9-]*)(?:="([^"]*)")?/.exec(html.slice(j));
      if (m) {
        if (own(attrs, m[1])) throw new Error('duplicate attribute ' + m[1]);
        attrs[m[1]] = m[2] === undefined ? '' : m[2]; j += m[0].length; continue;
      }
      if (html[j] === '>') { j++; break; }
      throw new Error('malformed tag ' + JSON.stringify(html.slice(lt, j + 24)));
    }
    const el = { tag: open[1], attrs, kids: [], parent: cur };
    cur.kids.push(el); cur = el; i = j;
  }
  if (cur !== root) throw new Error('unclosed <' + cur.tag + '>');
  return root;
}
const walk = (n, out = []) => { n.kids.forEach((k) => { if (k.tag) { out.push(k); walk(k, out); } }); return out; };
const byClass = (root, c) => walk(root).filter((e) => (e.attrs.class || '').split(' ').includes(c));
const one = (root, c) => { const l = byClass(root, c); if (l.length !== 1) throw new Error(`${l.length} .${c}`); return l[0]; };
const raw = (e) => e.kids.map((k) => (k.tag ? raw(k) : k.text)).join('');
// The markup inside an element, written back out the way the reader read it (attributes in order, quoted).
const inner = (e) => e.kids.map((k) => (k.tag ? `<${k.tag}${Object.keys(k.attrs).map((a) => ` ${a}="${k.attrs[a]}"`).join('')}>${inner(k)}</${k.tag}>` : k.text)).join('');
const textOf = (e) => e.kids.filter((k) => !k.tag).map((k) => k.text).join('');   // its own text, not its children's
const tags = (root, t) => walk(root).filter((e) => e.tag === t);
const elKids = (e) => e.kids.filter((k) => k.tag);
// The five entities escapeHtml writes, &amp; last so "&amp;quot;" comes back as "&quot;", as a browser does.
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/* The scanner tools/set_item_check.js uses, copied: it knows strings, templates and comments, so a ")" inside
   a title never ends a call early. */
function callArgs(s, start) {
  const stack = [{ t: 'code', b: 0 }]; let depth = 1;
  for (let i = start; i < s.length; i++) {
    const f = stack[stack.length - 1], c = s[i];
    if (f.t === 'code') {
      if (c === "'" || c === '"') stack.push({ t: 'str', q: c });
      else if (c === '`') stack.push({ t: 'tpl' });
      else if (c === '/' && s[i + 1] === '/') { const e = s.indexOf('\n', i); i = e < 0 ? s.length : e; }
      else if (c === '/' && s[i + 1] === '*') { const e = s.indexOf('*/', i + 2); i = e < 0 ? s.length : e + 1; }
      else if (c === '{') f.b++;
      else if (c === '}') { if (f.b === 0 && stack.length > 1) stack.pop(); else f.b--; }
      else if (stack.length === 1 && c === '(') depth++;
      else if (stack.length === 1 && c === ')' && --depth === 0) return s.slice(start, i);
    } else if (f.t === 'str') {
      if (c === '\\') i++; else if (c === f.q) stack.pop();
    } else if (c === '\\') i++;
    else if (c === '`') stack.pop();
    else if (c === '$' && s[i + 1] === '{') { stack.push({ t: 'code', b: 0 }); i++; }
  }
  throw new Error('unterminated call at line ' + lineOf(s, start));
}

// The card itself: exactly one top-level div.coach. Anything beside it is a red check.
function cardOf(html) {
  const root = parse(html);
  const top = elKids(root);
  if (top.length !== 1 || root.kids.some((k) => !k.tag && k.text.trim())) throw new Error('a card is not exactly one element');
  if (top[0].tag !== 'div' || top[0].attrs.class !== 'coach') throw new Error('the card is not <div class="coach">');
  return root;
}

// Every call of a function in app/index.html's code, with its argument text (tools/js_scan.js).
const calls = (s, name) => J.calls(s, name).map((c) => ({ fn: name, line: c.line, args: c.args }));
// The act a call names: the quoted name after each act:, or null when it is not a quoted name.
function actsIn(args) {
  const out = []; const re = /(?<![\w$.])act\s*:\s*/g; let m;
  while ((m = re.exec(args))) {
    const lit = /^(['"])([A-Za-z_$][\w$]*)\1/.exec(args.slice(m.index + m[0].length));
    out.push(lit ? lit[2] : null);
  }
  return out;
}
// A hand-written card: class="coach" (or className, or classList.add) as a whole token, any quote or none.
const COACH_RE = () => /class(?:Name)?\s*=\s*(?:\\?["'`][^"'`]*)?(?<![\w-])coach(?![\w-])|classList\.add\([^)]*(?<![\w-])coach(?![\w-])/g;
function coachAt(s) { const out = []; const re = COACH_RE(); let m; while ((m = re.exec(s))) out.push(m.index); return out; }
function askFn(src) {
  const a = src.indexOf('function askCard(p){'), b = src.indexOf('\n}\n', a);
  if (a < 0 || b < 0) throw new Error('cannot find function askCard(p){');
  return { a, b };
}

const PROBE = `<i>x</i> "dbl" 'sgl' & co \\   9`;
const PROBE_ESC = `&lt;i&gt;x&lt;/i&gt; &quot;dbl&quot; &#39;sgl&#39; &amp; co \\   9`;

/* The pinned markup (check 6). The .coach CSS is written against exactly this shape. The server card's copy
   is serverCard's markup before it moved onto askCard, byte for byte: the move changed nothing it draws. */
const SERVER_PROPS = { tint: 'sleep', icon: 'moon', title: 'Night feeds, shared', body: 'How two of you can split the nights.',
  btn: { label: 'Read it', act: 'serverCardGo', args: ['open.read', 'sharing-night-feeds'] },
  close: { label: 'Not now', act: 'serverCardDismiss', args: ['night-feeds'] } };
const SERVER_GOLDEN = '<div class="coach"><div class="cm-ico" style="background:var(--sleep-soft);color:var(--sleep)"><svg data-i="moon"></svg></div>\n'
  + '    <div class="cm-body"><div class="cm-t">Night feeds, shared</div><div class="cm-s">How two of you can split the nights.</div>\n'
  + '    <button class="btn-primary" style="margin-top:9px" data-act="serverCardGo" data-args="[&quot;open.read&quot;,&quot;sharing-night-feeds&quot;]">Read it</button></div>\n'
  + '    <button class="cm-x" data-act="serverCardDismiss" data-args="[&quot;night-feeds&quot;]">Not now</button></div>';
const COACH_PROPS = { tint: 'feed', icon: 'star', title: 'This is Health', body: 'What needs you right now, then every record.',
  close: { label: 'Got it', act: 'dismissCoach', args: ['health'] } };
const COACH_GOLDEN = '<div class="coach"><div class="cm-ico" style="background:var(--feed-soft);color:var(--feed)"><svg data-i="star"></svg></div>\n'
  + '    <div class="cm-body"><div class="cm-t">This is Health</div><div class="cm-s">What needs you right now, then every record.</div></div>\n'
  + '    <button class="cm-x" data-act="dismissCoach" data-args="[&quot;health&quot;]">Got it</button></div>';
const INSTALL_PROPS = { tint: 'feed', icon: 'addHome', title: 'Use Cubby like an app', body: 'Add it to your home screen.',
  btn: { label: 'Add to home screen', act: 'addToHomeScreen', compact: true },
  close: { label: 'Not now', act: 'dismissTip', args: ['install'] } };
const INSTALL_GOLDEN = '<div class="coach"><div class="cm-ico" style="background:var(--feed-soft);color:var(--feed)"><svg data-i="addHome"></svg></div>\n'
  + '    <div class="cm-body"><div class="cm-t">Use Cubby like an app</div><div class="cm-s">Add it to your home screen.</div>\n'
  + '    <button class="btn-primary" style="margin-top:9px;padding:8px 14px" data-act="addToHomeScreen">Add to home screen</button></div>\n'
  + '    <button class="cm-x" data-act="dismissTip" data-args="[&quot;install&quot;]">Not now</button></div>';

const CHECKS = [
  ['title, body and both labels are escaped, and the only tags in a card are the component\'s own', (src) => {
    const { api } = load(src); const wrong = [];
    const html = api.askCard({ tint: 'feed', icon: 'star', title: PROBE, body: PROBE,
      btn: { label: PROBE, act: 'serverCardGo', args: ['a'] }, close: { label: PROBE, act: 'dismissCoach', args: ['b'] } });
    const root = cardOf(html);
    walk(root).forEach((e) => {
      if (OWN_TAGS.indexOf(e.tag) < 0) wrong.push('a foreign tag <' + e.tag + '>');
      Object.keys(e.attrs).forEach((k) => { if (OWN_ATTRS.indexOf(k) < 0) wrong.push(`a foreign attribute ${k} on <${e.tag}>`); });
    });
    if (html.includes('<i>')) wrong.push('a raw <i> reached the markup');
    [['cm-t', 'the title'], ['cm-s', 'the body']].forEach(([c, what]) => { const got = raw(one(root, c)); if (got !== PROBE_ESC) wrong.push(`${what} printed ${JSON.stringify(got)}`); });
    const btns = tags(root, 'button');
    if (btns.length !== 2) wrong.push('want the button and the chip, got ' + btns.length + ' buttons');
    btns.forEach((b) => { if (raw(b) !== PROBE_ESC) wrong.push(`a label printed ${JSON.stringify(raw(b))}`); });
    if (decode(raw(one(root, 'cm-t'))) !== PROBE) wrong.push('the title does not read back as typed');
    return wrong.length ? wrong : true;
  }],

  ['a 0 prints as "0", and a missing value prints nothing, never "undefined"', (src) => {
    const { api } = load(src); const wrong = [];
    const z = cardOf(api.askCard({ tint: 'feed', icon: 'star', title: 0, body: 0, btn: { label: 0, act: 'serverCardGo' }, close: { label: 0, act: 'dismissCoach' } }));
    ['cm-t', 'cm-s'].forEach((c) => { if (raw(one(z, c)) !== '0') wrong.push(`.${c} for 0 printed ${JSON.stringify(raw(one(z, c)))}`); });
    tags(z, 'button').forEach((b) => { if (raw(b) !== '0') wrong.push('a label of 0 printed ' + JSON.stringify(raw(b))); });
    const html = api.askCard({ tint: 'feed', icon: 'star', title: null, btn: { act: 'serverCardGo' }, close: { act: 'dismissCoach' } });
    if (/undefined|null/.test(html)) wrong.push('a missing value printed undefined or null');
    const m = cardOf(html);
    ['cm-t', 'cm-s'].forEach((c) => { if (raw(one(m, c)) !== '') wrong.push(`a missing ${c} printed ${JSON.stringify(raw(one(m, c)))}`); });
    return wrong.length ? wrong : true;
  }],

  ['only the button and the chip carry an action, with data-args only for real args, and no inline handler', (src) => {
    const { api } = load(src); const wrong = [];
    const back = (e) => { try { return JSON.parse(decode(e.attrs['data-args'] || '[]')); } catch (x) { return 'unparseable'; } };
    ['a"b', "a'b", 'a\\b', '</div>', 'a b', 42, 'a&amp;b'].forEach((id) => {
      const root = cardOf(api.askCard({ tint: 'feed', icon: 'star', title: 't', body: 'b',
        btn: { label: 'go', act: 'serverCardGo', args: ['open.read', id] }, close: { label: 'x', act: 'serverCardDismiss', args: [id] } }));
      const acting = walk(root).filter((e) => own(e.attrs, 'data-act'));
      const btn = one(root, 'btn-primary'), chip = one(root, 'cm-x');
      if (acting.length !== 2 || acting.indexOf(btn) < 0 || acting.indexOf(chip) < 0) wrong.push(`id ${JSON.stringify(id)}: data-act on ${acting.map((e) => e.tag + '.' + (e.attrs.class || '')).join(', ')}`);
      if (btn.attrs['data-act'] !== 'serverCardGo' || !same(back(btn), ['open.read', id])) wrong.push(`id ${JSON.stringify(id)}: the button carries ${btn.attrs['data-act']} ${JSON.stringify(back(btn))}`);
      if (chip.attrs['data-act'] !== 'serverCardDismiss' || !same(back(chip), [id])) wrong.push(`id ${JSON.stringify(id)}: the chip carries ${chip.attrs['data-act']} ${JSON.stringify(back(chip))}`);
    });
    const bare = cardOf(api.askCard({ tint: 'feed', icon: 'star', title: 't', body: 'b', btn: { label: 'go', act: 'serverCardGo' }, close: { label: 'x', act: 'dismissCoach', args: [] } }));
    walk(bare).forEach((e) => { if (own(e.attrs, 'data-args')) wrong.push('data-args printed with no args, on ' + e.tag); });
    if (walk(bare).filter((e) => own(e.attrs, 'data-act')).length !== 2) wrong.push('a card with no args lost an action');
    const html = api.askCard(SERVER_PROPS) + api.askCard(COACH_PROPS) + api.askCard(INSTALL_PROPS);
    if (/\son[a-z]+\s*=/i.test(html)) wrong.push('a card carries an inline handler');
    return wrong.length ? wrong : true;
  }],

  [`the icon box is uiIco's: a bad colour token falls back to '${DEFAULT_TOKEN}', icons only from I's own keys`, (src) => {
    const { api } = load(src); const wrong = [];
    const box = (p) => {
      const r = cardOf(api.askCard(Object.assign({ title: 't', body: 'b', close: { label: 'x', act: 'dismissCoach' } }, p)));
      const b = one(r, 'cm-ico');
      return { style: b.attrs.style, inner: inner(b), first: elKids(elKids(r)[0])[0] === b };
    };
    const good = box({ tint: 'sleep', icon: 'moon' });
    if (good.style !== 'background:var(--sleep-soft);color:var(--sleep)' || good.inner !== ICONS.moon) wrong.push('sleep and moon drew ' + JSON.stringify(good));
    if (!good.first) wrong.push('the icon box is not the card\'s first child');
    ['Sleep', 'sleep;color:red', 'x)', '', undefined, 'sleep "x"'].forEach((t) => {
      const b = box({ tint: t, icon: 'moon' });
      if (b.style !== `background:var(--${DEFAULT_TOKEN}-soft);color:var(--${DEFAULT_TOKEN})`) wrong.push(`tint ${JSON.stringify(t)} drew ${b.style}`);
    });
    ['constructor', '__proto__', 'toString', 'nope'].forEach((ic) => { const b = box({ tint: 'feed', icon: ic }); if (b.inner !== '') wrong.push(`icon ${ic} drew ${JSON.stringify(b.inner)}`); });
    const g = box({ tint: 'feed', glyph: '🎀' });
    if (g.inner !== '🎀') wrong.push('a glyph drew ' + JSON.stringify(g.inner));
    return wrong.length ? wrong : true;
  }],

  ['no btn draws no button and no close no chip; a btn draws one .btn-primary under the sentence, with the 44px padding only when compact', (src) => {
    const { api } = load(src); const wrong = [];
    const base = { tint: 'feed', icon: 'star', title: 't', body: 'b', close: { label: 'x', act: 'dismissCoach' } };
    const r0 = cardOf(api.askCard(base));
    if (byClass(r0, 'btn-primary').length || tags(r0, 'button').length !== 1) wrong.push('a card with no btn drew a button besides the chip');
    const nx = cardOf(api.askCard({ tint: 'feed', icon: 'star', title: 't', body: 'b' }));
    if (tags(nx, 'button').length) wrong.push('a card with no close drew a chip that does nothing');
    [[false, 'margin-top:9px'], [true, 'margin-top:9px;padding:8px 14px']].forEach(([compact, style]) => {
      const r = cardOf(api.askCard(Object.assign({}, base, { btn: { label: 'go', act: 'serverCardGo', compact } })));
      const b = byClass(r, 'btn-primary');
      if (b.length !== 1) { wrong.push(`compact ${compact}: ${b.length} primary buttons`); return; }
      if (b[0].attrs.style !== style) wrong.push(`compact ${compact}: style ${JSON.stringify(b[0].attrs.style)}`);
      if (b[0].parent !== one(r, 'cm-body')) wrong.push(`compact ${compact}: the button is not under the sentence`);
    });
    return wrong.length ? wrong : true;
  }],

  ['golden: the server card, a coach mark and the install card render exactly the pinned markup', (src) => {
    const { api } = load(src); const wrong = [];
    [['server', SERVER_PROPS, SERVER_GOLDEN], ['coach mark', COACH_PROPS, COACH_GOLDEN], ['install', INSTALL_PROPS, INSTALL_GOLDEN]].forEach(([n, p, g]) => {
      const got = api.askCard(p);
      if (got !== g) wrong.push(`${n}: ${JSON.stringify(got)}`);
    });
    return wrong.length ? wrong : true;
  }],

  ['drawing a card decides nothing: it spends no ask, marks nothing seen, reports nothing and repaints nothing', (src) => {
    const L = load(src);
    [SERVER_PROPS, COACH_PROPS, INSTALL_PROPS].forEach((p) => L.api.askCard(p));
    if (L.calls.length) return ['drawing a card called ' + JSON.stringify(L.calls)];
    L.ctx.window.CubbyTeach.askMark('probe'); L.ctx.markSeen('probe');
    return L.calls.length === 2 ? true : ['the recorders record nothing (the companion): ' + JSON.stringify(L.calls)];
  }],

  ['no hand-written .coach in app/index.html outside askCard (the matcher finds the component\'s own)', (src) => {
    const { a, b } = askFn(src); const inside = [], outside = [];
    coachAt(src).forEach((i) => (i > a && i < b ? inside : outside).push(i));
    const wrong = outside.map((i) => `line ${lineOf(src, i)}: ${JSON.stringify(src.slice(i, i + 50))}`);
    if (inside.length !== 1) wrong.push(`the matcher found ${inside.length} coach classes inside askCard, want its own 1`);
    return wrong.length ? wrong : true;
  }],

  ['every askCard call hands an object with a close, and each act is a quoted own key of UI_ACTIONS', (src) => {
    const { api } = load(src); const wrong = [];
    const list = calls(src, 'askCard');
    list.forEach(({ line, args }) => {
      const a = args.trim();
      if (a[0] !== '{') { wrong.push(`line ${line}: askCard is not handed an object literal`); return; }
      if (!/(?<![\w$.])close\s*:\s*\{/.test(a)) wrong.push(`line ${line}: no close (every card says not now)`);
      const acts = actsIn(a);
      if (!acts.length) wrong.push(`line ${line}: no act`);
      acts.forEach((n) => { if (n === null) wrong.push(`line ${line}: an act that is not a quoted name`); else if (!own(api.UI_ACTIONS, n)) wrong.push(`line ${line}: act '${n}' is not in UI_ACTIONS`); });
    });
    if (!list.length) wrong.push('the matcher found no askCard call');
    return wrong.length ? wrong : true;
  }],

  ['no askCard or coachMark call is handed escapeHtml output or an HTML entity (it would show on screen)', (src) => {
    const wrong = [];
    const marks = calls(src, 'coachMark');
    calls(src, 'askCard').concat(marks).forEach(({ fn, line, args }) => {
      if (/(?<![\w$.])(?:escapeHtml|uiTxt|hArg)\(/.test(args)) wrong.push(`line ${line}: ${fn} is handed escaped text`);
      const e = /&(?:[a-z]+|#\d+|#x[0-9a-f]+);/i.exec(args);
      if (e) wrong.push(`line ${line}: ${fn} is handed the entity ${e[0]}`);
    });
    if (marks.length < 4) wrong.push(`the matcher found ${marks.length} coachMark calls, not the four tabs'`);
    return wrong.length ? wrong : true;
  }],

  [`the cards the modules (every app/*.js) write themselves, and the other ask looks, can only fall (ceilings ${MODULE_CEILING} and ${ASK_SHAPES_CEILING})`, (src, T) => {
    const mod = Object.keys(T.mods).reduce((n, f) => n + coachAt(T.mods[f]).length, 0);
    const shapes = (src.match(/class="[^"]*(?<![\w-])(?:vx-setup|home-prompt)(?![\w-])/g) || []).length;
    const wrong = [];
    if (!mod) wrong.push('the matcher found no card in app/*.js: the modules moved onto askCard (retire this half) or the scan is broken');
    if (Object.keys(T.mods).length < 20 || !own(T.mods, 'app/teach-ui.js') || !own(T.mods, 'app/log-guide.js')) wrong.push('the module list is short: ' + Object.keys(T.mods).length + ' files');
    if (!shapes) wrong.push('the matcher found no .vx-setup or .home-prompt: they converged (retire this half) or the scan is broken');
    if (mod > MODULE_CEILING) wrong.push(`${mod} hand-written cards in teach-ui.js and log-guide.js, ceiling ${MODULE_CEILING}: draw a new one with askCard`);
    if (shapes > ASK_SHAPES_CEILING) wrong.push(`${shapes} .vx-setup and .home-prompt, ceiling ${ASK_SHAPES_CEILING}: a new ask is an askCard`);
    // Exact, not only a ceiling: a count that fell and was not written down here could quietly rise again.
    if (mod < MODULE_CEILING) wrong.push(`${mod} hand-written cards in app/*.js: lower MODULE_CEILING to ${mod} in the same commit`);
    if (shapes < ASK_SHAPES_CEILING) wrong.push(`${shapes} .vx-setup and .home-prompt: lower ASK_SHAPES_CEILING to ${shapes} in the same commit`);
    return wrong.length ? wrong : { note: `module cards ${mod}, other ask looks ${shapes}` };
  }],

  [`exactly ${EXPECTED_CALLS} askCard( call sites, and no other use of askCard or coachMark (an alias, a .call) the scanner cannot read`, (src) => {
    // Staged: text, a string, comments and the definition are not calls; a call after an accept="image/*"
    // template, one with a space before its bracket and one through window are.
    const staged = '<p>askCard(1)</p><script>\nconst a = \'askCard(\';\n// askCard({})\n/* askCard({}) */\nconst t = `<input accept="image/*">`;\n'
      + 'function askCard(p){ return \'\'; }\nconst c = askCard({close:{}});\nconst d = window.askCard ({close:{}});\n</script>';
    const seen = calls(staged, 'askCard').length;
    if (seen !== 2) return [`the scanner counted ${seen} calls in a staged text that holds two`];
    if (J.refs(staged + '<script>const f=askCard;</script>', 'askCard').length !== 1) return ['the scanner cannot see an alias'];
    // The lexer's own proof can fire: a regex holding ) and a quote lexes, a bracket left open throws.
    try { J.scrub('<script>const r=/[)\'"]/g, d=a/b; f(r);</script>'); } catch (e) { return ['the lexer misread a regex literal: ' + e.message]; }
    let threw = false; try { J.scrub('<script>const s="a)"; f(</script>'); } catch (e) { threw = true; }
    if (!threw) return ['the lexer accepted a bracket left open'];
    const wrong = [];
    ['askCard', 'coachMark'].forEach((n) => J.refs(src, n).forEach((r) => wrong.push(`line ${r.line}: ${n} used other than by a call`)));
    const list = calls(src, 'askCard');
    const note = `askCard( call sites: ${list.length} (lines ${list.map((c) => c.line).join(', ')})`;
    if (list.length !== EXPECTED_CALLS) wrong.push(`found ${list.length}, the spec says ${EXPECTED_CALLS}. A card added or removed on purpose edits EXPECTED_CALLS in tools/ask_card_check.js in the same commit.`, note);
    return wrong.length ? wrong : { note };
  }],

  ['the real call sites, run: every coach mark, the install card and the team\'s card draw what their spec names', (src) => {
    const wrong = [];
    // The real I, the real coachMark and serverCard, the real install call's object, in one vm.
    const Isrc = slice(src, 'const I = {', '\n};', 'the icon set I');
    const esc = slice(src, 'function escapeHtml(s){', '\n', 'escapeHtml');
    const core = slice(src, 'const UI_ACTIONS=', '/* ---------- HOME ---------- */', 'the component block').replace('/* ---------- HOME ---------- */', '');
    const coach = slice(src, 'function coachMark(tab,title,text){', '\n}\n', 'coachMark');
    const ctx = { document: { addEventListener: () => {} }, window: {}, hasSeen: () => false, markSeen: () => {}, render: () => {},
      layoutFor: (k) => (k === 'homeCard' ? Object.assign({}, SERVER_CFG) : null), proHidden: () => false, IPHONE_CONFIG_CARD: false,
      now: () => 1800000000000, activeBaby: () => null, stageOf: () => 'baby', serverCardTrack: () => {} };
    vm.createContext(ctx);
    // The real I's keys, each drawn as a stub the strict reader can read: the check is which key, not the path.
    vm.runInContext(esc + '\n' + Isrc + '\nfor (const k of Object.keys(I)) I[k] = \'<svg data-i="\' + k + \'"></svg>\';\n' + core + '\n' + coach + '\nthis.api = { askCard, coachMark, serverCard }; this.I = I;', ctx);
    const realI = ctx.I, ev = (code) => vm.runInContext(code, ctx);
    if (Object.keys(realI).length < 20 || !own(realI, 'star') || !own(realI, 'addHome')) wrong.push('the real I read short: ' + Object.keys(realI).length + ' keys');
    const token = (t) => new RegExp('--' + t + '-soft\\s*:').test(src) && new RegExp('--' + t + '\\s*:').test(src);
    const readCard = (html) => {
      const root = cardOf(html), x = one(root, 'cm-x'), btn = byClass(root, 'btn-primary')[0];
      return { title: decode(raw(one(root, 'cm-t'))), body: decode(raw(one(root, 'cm-s'))), ico: inner(one(root, 'cm-ico')), icoStyle: one(root, 'cm-ico').attrs.style,
        close: { label: decode(raw(x)), act: x.attrs['data-act'], args: back(x) },
        btn: btn ? { label: decode(raw(btn)), act: btn.attrs['data-act'], args: back(btn), compact: /padding:8px 14px/.test(btn.attrs.style || '') } : null };
    };
    const back = (e) => { try { return JSON.parse(decode(e.attrs['data-args'] || '[]')); } catch (x) { return 'unparseable'; } };
    // Every coach mark: the words its call hands over, a star in feed, Got it, and its own tab.
    const marks = calls(src, 'coachMark'), tabs = [];
    marks.forEach(({ line, args }) => {
      let a; try { a = ev('[' + args + ']'); } catch (e) { wrong.push(`line ${line}: a coachMark call whose words are not plain literals`); return; }
      const [tab, title, text] = a; tabs.push(tab);
      const c = readCard(ctx.api.coachMark(tab, title, text));
      if (typeof title !== 'string' || !title.trim() || typeof text !== 'string' || !text.trim()) wrong.push(`line ${line}: an empty title or sentence`);
      if (c.title !== title || c.body !== text) wrong.push(`line ${line}: the card says ${JSON.stringify([c.title, c.body])}, the call ${JSON.stringify([title, text])}`);
      if (!same(c.close, { label: 'Got it', act: 'dismissCoach', args: [tab] })) wrong.push(`line ${line}: the close is ${JSON.stringify(c.close)}`);
      if (c.btn) wrong.push(`line ${line}: a coach mark drew a button`);
      if (c.ico !== realI.star || c.icoStyle !== 'background:var(--feed-soft);color:var(--feed)') wrong.push(`line ${line}: the icon box is not the feed star`);
    });
    if (!same(tabs.slice().sort(), COACH_TABS)) wrong.push(`the coach marks open on ${JSON.stringify(tabs.slice().sort())}, the spec says ${JSON.stringify(COACH_TABS)}`);
    // The install card: the real call's object, run.
    const inst = calls(src, 'askCard').filter((c) => /act\s*:\s*'addToHomeScreen'/.test(c.args));
    if (inst.length !== 1) wrong.push(`${inst.length} askCard calls name addToHomeScreen, want the install card's 1`);
    else {
      let p; try { p = ev('(' + inst[0].args + ')'); } catch (e) { wrong.push(`line ${inst[0].line}: the install card is not handed plain literals`); }
      if (p) {
        if (p.tint !== INSTALL_SPEC.tint || p.icon !== INSTALL_SPEC.icon) wrong.push(`line ${inst[0].line}: tint ${p.tint}, icon ${p.icon}`);
        const c = readCard(ctx.api.askCard(p));
        if (!c.title.trim() || !c.body.trim()) wrong.push(`line ${inst[0].line}: an empty title or sentence`);
        if (!c.btn || !c.btn.label.trim() || c.btn.act !== INSTALL_SPEC.btn.act || c.btn.compact !== INSTALL_SPEC.btn.compact) wrong.push(`line ${inst[0].line}: the button is ${JSON.stringify(c.btn)}`);
        if (!same(c.close, INSTALL_SPEC.close)) wrong.push(`line ${inst[0].line}: the close is ${JSON.stringify(c.close)}`);
        if (c.ico !== realI[INSTALL_SPEC.icon] || !realI[INSTALL_SPEC.icon]) wrong.push(`line ${inst[0].line}: the icon box does not hold I.${INSTALL_SPEC.icon}`);
      }
    }
    // Every literal icon a call names is a key of the real I, and every literal tint a colour the CSS defines.
    calls(src, 'askCard').forEach(({ line, args }) => {
      [...args.matchAll(/(?<![\w$.])icon\s*:\s*'([^']*)'/g)].forEach((m) => { if (!Object.prototype.hasOwnProperty.call(realI, m[1])) wrong.push(`line ${line}: icon '${m[1]}' is not a key of I`); });
      [...args.matchAll(/(?<![\w$.])tint\s*:\s*'([^']*)'/g)].forEach((m) => { if (!token(m[1])) wrong.push(`line ${line}: tint '${m[1]}' is not a colour the CSS defines`); });
    });
    // The team's card: serverCard against a config, byte for byte (the golden with the real moon).
    const got = ctx.api.serverCard(), want = SERVER_GOLDEN;
    if (got !== want) wrong.push('serverCard drew ' + JSON.stringify(got));
    return wrong.length ? wrong : true;
  }]
];

// A check returns true, or { note } to pass and say something, or a list of what is wrong.
function run(T) {
  return CHECKS.map(([name, fn], i) => {
    let r;
    try { r = fn(T.index, T); } catch (e) { r = ['threw: ' + e.message]; }
    const ok = r === true || (!!r && !Array.isArray(r) && typeof r.note === 'string');
    return { n: i + 1, name, ok, note: ok && r !== true ? r.note : null, detail: ok ? null : r };
  });
}

/* Each break names the numbered check it must turn red. A break whose search text is not in its file exactly
   once is itself a failure: the source moved, and a self-test that mutates nothing proves nothing. */
const swap = (from, to, file) => (T) => {
  const k = file || 'index';
  return T[k].split(from).length === 2 ? Object.assign({}, T, { [k]: T[k].replace(from, () => to) }) : T;
};
// askCard's own button, which no other component writes the same way (setItem's seg also says uiAct(b.act,b.args))
const BTN = "${b.compact?';padding:8px 14px':''}\"${uiAct(b.act,b.args)}>${uiTxt(b.label)}</button>";
const addMod = (file, text) => (T) => Object.assign({}, T, { mods: Object.assign({}, T.mods, { [file]: T.mods[file] + text }) });
// serverCard's call, which no other text in the file shares whole
const SRV = "return askCard({tint:c.tint, icon:c.icon, title:c.title, body:c.body,\n    btn:{label:c.button,";
const MUTATIONS = [
  ['the title printed raw', 1, swap('<div class="cm-t">${uiTxt(p.title)}</div>', '<div class="cm-t">${p.title}</div>')],
  ['the body printed raw', 1, swap('<div class="cm-s">${uiTxt(p.body)}</div>', '<div class="cm-s">${p.body}</div>')],
  ['the button label printed raw', 1, swap(BTN, BTN.replace('${uiTxt(b.label)}', '${b.label}'))],
  ['the chip label printed raw', 1, swap('${uiAct(x.act,x.args)}>${uiTxt(x.label)}</button>', '${uiAct(x.act,x.args)}>${x.label}</button>')],
  ['the body goes straight to escapeHtml, which drops 0', 2, swap('<div class="cm-s">${uiTxt(p.body)}</div>', '<div class="cm-s">${escapeHtml(p.body)}</div>')],
  ['the chip drops its args', 3, swap('${uiAct(x.act,x.args)}', '${uiAct(x.act)}')],
  ['the button drops its args', 3, swap(BTN, BTN.replace('${uiAct(b.act,b.args)}', '${uiAct(b.act)}'))],
  ['the button builds an onclick string', 3, swap(BTN, BTN.replace('${uiAct(b.act,b.args)}', ' onclick="${uiTxt(b.act)}()"'))],
  ['the whole card carries the chip\'s action', 3, swap('return `<div class="coach">${uiIco(', 'return `<div class="coach"${uiAct(x.act,x.args)}>${uiIco(')],
  ['the box skips the token check', 4, swap("${uiIco('cm-ico',p,uiTok(p.tint))}", "${uiIco('cm-ico',p,p.tint||'line')}")],
  ['the box takes the pill\'s class', 4, swap("${uiIco('cm-ico',p,uiTok(p.tint))}", "${uiIco('ap-ico',p,uiTok(p.tint))}")],
  ['compact always on', 5, swap("${b.compact?';padding:8px 14px':''}", ';padding:8px 14px')],
  ['compact padding drifts to 8px 15px', 5, swap("b.compact?';padding:8px 14px':''", "b.compact?';padding:8px 15px':''")],
  ['the button loses its margin', 5, swap('style="margin-top:9px${b.compact', 'style="${b.compact')],
  ['line breaks lost', 6, swap("${uiIco('cm-ico',p,uiTok(p.tint))}\n    <div class=\"cm-body\">", "${uiIco('cm-ico',p,uiTok(p.tint))}<div class=\"cm-body\">")],
  ['cm-body renamed', 6, swap('<div class="cm-body"><div class="cm-t">${uiTxt(p.title)}', '<div class="cm-main"><div class="cm-t">${uiTxt(p.title)}')],
  ['a newline before the card', 6, swap('return `<div class="coach">${uiIco(', 'return `\n<div class="coach">${uiIco(')],
  ['drawing a card spends the ask', 7, swap('  const b=p.btn, x=p.close;', "  const b=p.btn, x=p.close; if(window.CubbyTeach) window.CubbyTeach.askMark('card');")],
  ['a card hand-written again', 8, swap("  return askCard({tint:'feed', icon:'star', title, body:text,", "  if(tab==='x') return '<div class=\"coach\"></div>';\n  return askCard({tint:'feed', icon:'star', title, body:text,")],
  ['the component\'s class hidden from the matcher', 8, swap('return `<div class="coach">${uiIco(', "return `<div class=\"${'coa'+'ch'}\">${uiIco(")],
  ['a call names an act the registry lacks', 9, swap("act:'dismissCoach', args:[tab]", "act:'dismissCoachX', args:[tab]")],
  ['a call without close', 9, swap(", close:{label:'Got it', act:'dismissCoach', args:[tab]}});", '});')],
  ['a coach mark handed escaped text', 10, swap("coachMark('health','This is Health'", "coachMark('health',escapeHtml('This is Health')")],
  ['a coach mark handed an entity', 10, swap("'Log, Rituals & Stats'", "'Log, Rituals &amp; Stats'")],
  ['a fourth card in log-guide.js', 11, addMod('app/log-guide.js', "\nvar extraCard = '<div class=\"coach\"></div>';\n")],
  ['a card hand-written in a module nobody counted before', 11, addMod('app/cubby-extras.js', "\nvar extraCard = '<div class=\"coach\"></div>';\n")],
  ['a module card retired and the ceiling left high', 11, (T) => { const f = 'app/log-guide.js', m = T.mods[f].match(/class=\\?["'][^"']*\bcoach\b/); return m ? addMod(f, '')(Object.assign({}, T, { mods: Object.assign({}, T.mods, { [f]: T.mods[f].replace(m[0], m[0].replace('coach', 'coax')) }) })) : T; }],
  ['a third .vx-setup', 11, swap('/* ---------- HOME ---------- */', 'const vx3 = \'<div class="vx-setup"></div>\';\n/* ---------- HOME ---------- */')],
  ['a fourth call site', 12, swap("  al['preg-weeks'] += pregWeeksLeftAlert();", "  al['preg-weeks'] += pregWeeksLeftAlert();\n  al.child += askCard({tint:'star', icon:'star', title:'x', body:'y', close:{label:'Not now', act:'dismissTip', args:['x']}});")],
  ['a call site removed', 12, swap("  return askCard({tint:'feed', icon:'star', title, body:text, close:{label:'Got it', act:'dismissCoach', args:[tab]}});", "  return '';")],
  // The skeptic's holes (6 Dec 2026), each held red now.
  ['a card without close draws a chip again', 5, swap('const b=p.btn, x=p.close;', 'const b=p.btn, x=p.close||{};')],
  ['an unquoted hand-written card', 8, swap('function dismissCoach(tab){', "const extraCoach='<div class=coach onclick=\"x()\"></div>';\nfunction dismissCoach(tab){")],
  ['a coach mark handed escaped tags', 10, swap("coachMark('album','This is your Album'", "coachMark('album','This is your &lt;b&gt;Album&lt;/b&gt;'")],
  ['a fourth card after an accept="image/*" (it hid 479 lines from the old scanner)', 12, swap('function makeKeepsakeFromMoment(', "  const tip = hasSeen('tip_frames') ? '' : askCard({tint:'star', icon:'star', title:'Frames', body:'Try one.', close:{label:'Not now', act:'dismissTip', args:['frames']}});\nfunction makeKeepsakeFromMoment(")],
  ['a fourth card with a space before its bracket', 12, swap("  al['preg-weeks'] += pregWeeksLeftAlert();", "  al['preg-weeks'] += pregWeeksLeftAlert();\n  al.child += askCard ({tint:'star', icon:'star', title:'x', body:'y', close:{label:'Not now', act:'dismissTip', args:['x']}});")],
  ['a fourth card through window', 12, swap("  al['preg-weeks'] += pregWeeksLeftAlert();", "  al['preg-weeks'] += pregWeeksLeftAlert();\n  al.child += window.askCard({tint:'star', icon:'star', title:'x', body:'y', close:{label:'Not now', act:'dismissTip', args:['x']}});")],
  ['askCard under another name', 12, swap('/* ---------- HOME ---------- */', 'const ask2 = askCard;\n/* ---------- HOME ---------- */')],
  ['Got it dismisses the word "tab", not the tab', 13, swap("act:'dismissCoach', args:[tab]}", "act:'dismissCoach', args:['tab']}")],
  ['the coach mark loses its Got it', 13, swap("close:{label:'Got it', act:'dismissCoach'", "close:{act:'dismissCoach'")],
  ['the coach mark\'s title and sentence swapped', 13, swap('title, body:text, close:', 'title:text, body:title, close:')],
  ['a coach mark on a tab the spec does not name', 13, swap("coachMark('home','Last feed", "coachMark('homes','Last feed")],
  ['the install button loses compact', 13, swap("act:'addToHomeScreen', compact:true}", "act:'addToHomeScreen'}")],
  ['the install icon misspelt', 13, swap("icon:'addHome'", "icon:'addhome'")],
  ['the install tint misspelt', 13, swap("al.install += askCard({tint:'feed'", "al.install += askCard({tint:'fed'")],
  ['Add to home screen dismisses instead', 13, swap("btn:{label:'Add to home screen', act:'addToHomeScreen'", "btn:{label:'Add to home screen', act:'dismissTip'")],
  ['the install card loses its button', 13, swap("\n      btn:{label:'Add to home screen', act:'addToHomeScreen', compact:true},", '')],
  ['the team\'s card swaps its title and button words', 13, swap(SRV, SRV.replace('title:c.title', 'title:c.button').replace('btn:{label:c.button', 'btn:{label:c.title'))]
];

function selfTest(T) {
  let good = true;
  MUTATIONS.forEach(([label, n, mutate]) => {
    const bent = mutate(T);
    const applied = bent !== T;
    const red = applied ? run(bent).filter((r) => !r.ok).map((r) => r.n) : [];
    const pass = applied && red.indexOf(n) >= 0;
    if (!pass) good = false;
    console.log(`  self-test ${pass ? 'ok ' : 'BAD'} ${label} -> check ${n}${!applied ? ' (mutation did not apply: the source moved)' : (pass ? '' : ' (stayed green; red were ' + JSON.stringify(red) + ')')}`);
  });
  return good;
}

const T = { index: fs.readFileSync(path.join(ROOT, 'app/index.html'), 'utf8'), mods: {} };
fs.readdirSync(path.join(ROOT, 'app')).filter((f) => f.endsWith('.js')).sort()
  .forEach((f) => { T.mods['app/' + f] = fs.readFileSync(path.join(ROOT, 'app', f), 'utf8'); });
if (SELF_TEST) {
  console.log('self-test: every break must turn its own numbered check red');
  if (!selfTest(T)) { console.error('ask-card: FAIL, self-test broken; a gate that cannot go red proves nothing'); process.exit(1); }
}
const results = run(T);
results.forEach((r) => console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${String(r.n).padStart(2)} ${r.name}${r.note ? '\n          ' + r.note : ''}${r.ok ? '' : '\n         got: ' + JSON.stringify(r.detail)}`));
const failed = results.filter((r) => !r.ok).length;
if (failed) { console.error(`ask-card: FAIL, ${failed} of ${results.length} checks`); process.exit(1); }
console.log(`ask-card: PASS, ${results.length} checks${SELF_TEST ? `, ${MUTATIONS.length} breaks each went red` : ''}`);
