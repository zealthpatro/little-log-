/* The splash controller (app/index.html, the script after #cubbySplash), run on a virtual clock.
 *
 * tools/splash_check.js judges it in a real browser. This pins three things that a browser run cannot
 * reach cheaply, each seen red on 91eda505:
 *   1  whatever is put in front of her before the first screen takes the splash down: the invite
 *      question (#sheet, outside #app), the invite notes, the access-lost note, a store sheet; and
 *      store-firebase.js hideOverlay(), which every one of those paths calls, says so too.
 *   2  in the app, the face is placed from the window's real safe areas (native-ios/App/CubbyLaunch.swift
 *      hands them over), and the guess without them is right on a Face ID iPad (24 pt top, 20 bottom),
 *      where it was 20 pt off. The hand-over to the page waits briefly for them.
 *   3  after the "Cubby needs a moment" card is taken down, her line comes back.
 *   5  one quote per open, from a short ring kept on this phone (app/quotes.js refills it after the first
 *      real screen): never the same within the last 5 even when she leaves early or the list never loads,
 *      every line once per pass, nothing thrown on broken or blocked storage, a status message wins.
 *
 *   node test/splash-unit.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         got: ' + JSON.stringify(x) : '')); } };
const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
const QFILE = path.join(ROOT, 'app', 'quotes.js');
const QSRC = fs.existsSync(QFILE) ? fs.readFileSync(QFILE, 'utf8') : '';
const at = HTML.indexOf('<div id="cubbySplash"');
// Two scripts: the quote, inside #cubbySplash (so it has run before the first paint), then the controller after it.
const s0 = HTML.indexOf('<script>', at) + 8, s1 = HTML.indexOf('</script>', s0);
const c0 = HTML.indexOf('<script>', s1) + 8, c1 = HTML.indexOf('</script>', c0);
const SRC = HTML.slice(s0, s1) + '\n' + HTML.slice(c0, c1);
ok('the splash controller is found right after #cubbySplash', at > 0 && /window\.cubbyBootSplash=/.test(SRC));
ok('the quote is put in from inside #cubbySplash, so no frame can show without it', HTML.slice(at, s1).includes('line.say();') && !HTML.slice(at, s0).includes('</div></div>') && HTML.slice(s1, s1 + 30).startsWith('</script></div></div>'));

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

class CL { constructor() { this.s = new Set(); } add(...c) { c.forEach((x) => this.s.add(x)); } remove(...c) { c.forEach((x) => this.s.delete(x)); } contains(c) { return this.s.has(c); } }
class El {
  get textContent() { return this.own + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.children = []; this.own = String(v); }
  constructor(tag) { this.tag = tag; this.classList = new CL(); this.children = []; this.parentNode = null; this.own = ''; this.props = {}; this.attrs = {};
    const props = this.props; this.style = { setProperty(k, v) { props[k] = v; }, display: '', pointerEvents: '' }; }
  set className(v) { this.classList = new CL(); String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classList.add(c)); }
  set innerHTML(v) { this._html = v; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  get firstElementChild() { return this.children[0] || null; }
  addEventListener() {}
  setAttribute(k, v) { this.attrs[k] = v; }
  querySelector(sel) {
    if (sel === 'button') return { onclick: null };
    const cls = sel.replace(/^\./, '');
    const walk = (e) => { for (const c of e.children) { if (c.classList.contains(cls)) return c; const r = walk(c); if (r) return r; } return null; };
    return walk(this);
  }
}

function phone(seed) {
  const m = new Map(Object.entries(seed || {}));
  const s = { m, broken: '', getItem(k) { if (s.broken === 'all') throw new Error('SecurityError'); return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { if (s.broken) throw new Error('QuotaExceededError'); m.set(k, String(v)); },
    removeItem(k) { if (s.broken === 'all') throw new Error('SecurityError'); m.delete(k); } };
  return s;
}

function boot(o) {
  o = o || {};
  let clock = 0, seq = 0; const timers = new Map();
  const setT = (fn, ms) => { const id = ++seq; timers.set(id, { at: clock + (ms || 0), fn, every: 0 }); return id; };
  const setI = (fn, ms) => { const id = ++seq; timers.set(id, { at: clock + ms, fn, every: ms }); return id; };
  const clr = (id) => timers.delete(id);
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const advance = async (ms) => {
    const end = clock + ms;
    for (;;) {
      await flush();
      let next = null; for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
      if (!next) break;
      const [id, t] = next; clock = t.at;
      if (t.every) t.at += t.every; else timers.delete(id);
      t.fn();
    }
    clock = end; await flush();
  };
  const sp = new El('div'); sp.id = 'cubbySplash';
  const img = new El('img'); img.className = 'sp-face'; img.complete = true; img.naturalWidth = 640; img.decode = () => Promise.resolve();
  const line = new El('p'); line.className = 'sp-line';
  sp.appendChild(img); sp.appendChild(line);
  const body = new El('body'); body.appendChild(sp);
  const front = new Set(o.front || []);
  const observers = [];
  const hid = [];
  // Boot's own cover (store-firebase.js showStatus): #llAuthOv.ll-booting, empty. Not a screen.
  const ov = o.booting ? new El('div') : null; if (ov) ov.classList.add('ll-booting');
  const head = new El('head');
  const asked = [];
  const doc = {
    documentElement: new El('html'), body, head,
    getElementById: (id) => (id === 'cubbySplash' ? (sp.parentNode ? sp : null) : id === 'llAuthOv' ? ov : null),
    querySelector: (sel) => (sel.split(',').some((x) => front.has(x.trim())) ? {} : null),
    createElement: (t) => new El(t),
    addEventListener() {},
  };
  const win = {
    document: doc, screen: o.screen || { width: 390, height: 844 }, innerWidth: o.innerWidth || 390, innerHeight: o.innerHeight || 844,
    location: { hostname: 'little-cubby.com', search: '' },
    performance: { now: () => clock },
    matchMedia: () => ({ matches: !!o.reduce }),
    requestAnimationFrame: (f) => setT(f, 16),
    setTimeout: setT, clearTimeout: clr, setInterval: setI, clearInterval: clr,
    MutationObserver: class { constructor(cb) { this.cb = cb; this.on = false; observers.push(this); } observe() { this.on = true; } disconnect() { this.on = false; } },
    Math, Promise, Object, JSON,
  };
  if (o.native) win.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { SplashScreen: { hide() { hid.push(clock); } } } };
  if (o.safeArea) win.__cubbySafeArea = o.safeArea;
  if (o.phone) win.localStorage = o.phone;
  win.window = win;
  /* What the screen has room for: o.over says which text runs off the bottom, with the tagline or without it.
     As the CSS does, a long line is not shown at all on a screen 500 px tall or less. */
  const heard = {};
  win.addEventListener = (n, f) => { (heard[n] = heard[n] || []).push(f); };
  win.getComputedStyle = () => ({ display: line.classList.contains('long') && win.innerHeight <= 500 ? 'none' : 'block' });
  // o.over may answer with a number: the px of clear space left under the line.
  line.getBoundingClientRect = () => {
    const v = o.over && line.textContent ? o.over({ snug: sp.classList.contains('sp-snug'), text: line.own, h: win.innerHeight, placed: !!sp.props['--sp-cy'] }) : false;
    return { bottom: typeof v === 'number' ? win.innerHeight - v : v ? win.innerHeight + 40 : 100 };
  };
  vm.createContext(win);
  // A script the splash asks for: the quote list runs in this same page, unless this open's list is to fail.
  const qsrc = o.qsrc || QSRC;
  head.appendChild = (c) => { asked.push(c.src); if (c.src === 'quotes.js' && o.list !== 'fails' && qsrc) setT(() => vm.runInContext(qsrc, win), 30); return c; };
  vm.runInContext(SRC, win);
  return {
    win, sp, line, hid, advance, front, ov, asked,
    turn: (w, h) => { win.innerWidth = w; win.innerHeight = h; (heard.resize || []).forEach((f) => f()); },
    shown: () => { const c = line.children[0]; return { q: line.own, by: c ? c.textContent : '' }; },
    mutate: async () => { observers.filter((m) => m.on).forEach((m) => m.cb([])); await flush(); },
    cy: () => parseFloat(sp.props['--sp-cy']), S: () => parseFloat(sp.props['--sp-s']),
  };
}

(async () => {
  console.log('1. whatever is put in front of her before the first screen takes the splash down');
  for (const [name, sel] of [['the invite question (#sheet, outside #app)', '#sheet.show'], ['the invite notes', '#ll-invite-mismatch'],
    ['the access-lost note', '#ll-access-lost'], ['a store sheet', '#llModalOv']]) {
    const P = boot();
    await P.advance(500);
    ok(name + ': (staged) the splash is up while nothing is', P.win.cubbyBootSplash.isUp());
    P.front.add(sel); await P.mutate(); await P.advance(1000);
    ok(name + ': it is no longer under the splash', !P.win.cubbyBootSplash.isUp() && !P.sp.parentNode, { up: P.win.cubbyBootSplash.isUp() });
  }
  {
    const hide = lift(STORE, 'hideOverlay');
    let done = 0, removed = 0;
    const ctx = { premiseCover: false, _statusRot: null, clearInterval() {}, window: { cubbyBootSplash: { done() { done++; } } },
      document: { getElementById: (id) => (id === 'llAuthOv' ? { remove() { removed++; } } : null) } };
    vm.createContext(ctx);
    if (hide) { vm.runInContext(hide, ctx); ctx.hideOverlay(); }
    ok('store-firebase.js hideOverlay() takes boot\'s cover down and tells the splash to go', !!hide && removed === 1 && done === 1, { found: !!hide, removed, done });
  }

  console.log('2. in the app, the face sits where the launch screen\'s does');
  const want = (w, h, top) => h / 2 - 0.04 * Math.max(w, h) - top;
  // A Face ID iPad, portrait: 24 pt status bar, 20 pt home indicator. The web view is the rest.
  const IPAD = { screen: { width: 820, height: 1180 }, innerWidth: 820, innerHeight: 1136 };
  {
    const P = boot(Object.assign({ native: true, safeArea: { w: 820, h: 1180, top: 24, bottom: 20, left: 0, right: 0 } }, IPAD));
    ok('Face ID iPad, real safe areas from the app: centred 24 pt down, not 44', Math.abs(P.cy() - want(820, 1180, 24)) < 0.01 && P.S() === 1180, { cy: P.cy(), want: want(820, 1180, 24) });
  }
  {
    const P = boot(Object.assign({ native: true }, IPAD));
    ok('Face ID iPad, no word from the app: the guess is right too', Math.abs(P.cy() - want(820, 1180, 24)) < 0.01, { cy: P.cy(), want: want(820, 1180, 24) });
  }
  {
    // iPhone 16 Pro: 62 pt top, 34 bottom. Both ways must agree with what round 1 measured as seamless.
    const P = boot({ native: true, screen: { width: 402, height: 874 }, innerWidth: 402, innerHeight: 778 });
    ok('iPhone with a home indicator, guessed: unchanged (62 pt top)', Math.abs(P.cy() - want(402, 874, 62)) < 0.01, { cy: P.cy() });
    const Q = boot({ native: true, screen: { width: 402, height: 874 }, innerWidth: 402, innerHeight: 778, safeArea: { w: 402, h: 874, top: 62, bottom: 34, left: 0, right: 0 } });
    ok('iPhone with a home indicator, from the app: the same', Math.abs(Q.cy() - want(402, 874, 62)) < 0.01, { cy: Q.cy() });
  }
  {
    // A landscape phone in a window the app describes: the left inset moves the centre with it.
    const P = boot({ native: true, screen: { width: 402, height: 874 }, innerWidth: 756, innerHeight: 381, safeArea: { w: 874, h: 402, top: 0, bottom: 21, left: 59, right: 59 } });
    ok('landscape, from the app: centred in the window, less the left inset', Math.abs(P.cy() - want(874, 402, 0)) < 0.01 && parseFloat(P.sp.props['--sp-cx']) === 874 / 2 - 59, { cy: P.cy(), cx: P.sp.props['--sp-cx'] });
  }
  {
    // The page parsed before the app could say: the hand-over waits for it (600 ms at most), then the face moves into place.
    const P = boot(Object.assign({ native: true }, IPAD, { innerHeight: 1100 }));
    await P.advance(200);
    ok('the launch screen is not handed over on a guess while the real numbers may still come', P.hid.length === 0, P.hid);
    if (typeof P.win.cubbyBootSplash.inset === 'function') P.win.cubbyBootSplash.inset({ w: 820, h: 1180, top: 24, bottom: 56, left: 0, right: 0 });
    await P.advance(100);
    ok('they come: the face is placed from them, then the hand-over', P.hid.length >= 1 && Math.abs(P.cy() - want(820, 1180, 24)) < 0.01, { hid: P.hid, cy: P.cy() });
    const Q = boot(Object.assign({ native: true }, IPAD));
    await Q.advance(700);
    ok('they never come: handed over at 600 ms on the guess', Q.hid.length >= 1 && Q.hid[0] <= 700, Q.hid);
  }

  console.log('3. after the "Cubby needs a moment" card, her line comes back');
  {
    const P = boot();
    await P.advance(31000);
    ok('(staged) nothing painted for 30 s: the card is up', !!P.sp.querySelector('.sp-fail') && P.line.style.display === 'none');
    P.win.cubbyBootSplash.show('Setting things up…');
    ok('show() takes the card down', !P.sp.querySelector('.sp-fail') && P.line.style.display === '');
    ok('and the status is there at once', P.line.textContent === 'Setting things up…' && P.line.classList.contains('on'), { text: P.line.textContent, on: P.line.classList.contains('on') });
    await P.advance(5000);
    ok('and stays: nothing takes turns with it', P.line.textContent === 'Setting things up…', P.line.textContent);
  }

  console.log('4. a boot that stalls under its own cover still gets the card (review, 4 Dec)');
  {
    // Signed in, users doc read, then the household snapshot never comes (offline mid-boot): store-firebase.js
    // has put up #llAuthOv.ll-booting, which used to exempt the page from both fail timers for good.
    const P = boot({ booting: true });
    await P.advance(29000);
    ok('(before 30 s) still waiting, no card', !P.sp.querySelector('.sp-fail') && P.win.cubbyBootSplash.isUp());
    await P.advance(2000);
    ok('at 30 s under the boot cover, the card is up: never a splash with nothing to tap', !!P.sp.querySelector('.sp-fail'));
    // The boot finishes after all: the door or the app takes the cover's place.
    P.ov.classList.remove('ll-booting'); P.ov.appendChild(new El('div')); await P.mutate(); await P.advance(1000);
    ok('a boot that lands after the card takes the splash down', !P.win.cubbyBootSplash.isUp() && !P.sp.parentNode, { up: P.win.cubbyBootSplash.isUp() });
  }
  {
    const P = boot({ booting: true });
    await P.advance(31000);
    P.win.cubbyBootSplash.done(); await P.advance(1000);       // hideOverlay() calls done() directly
    P.win.cubbyBootSplash.show('Setting things up…');          // a later join puts the splash back up
    ok('done() after the card leaves no stale card for a later show()', !P.sp.querySelector('.sp-fail') && P.line.style.display === '', { card: !!P.sp.querySelector('.sp-fail'), display: P.line.style.display });
  }

  console.log('5. one quote for each open, from the ring kept on this phone');
  const K = 'cubby-quotes', DK = 'cubby-quote-deck';
  let LIST = [];
  try { const w = { localStorage: phone(), Math, JSON }; w.window = w; vm.createContext(w); vm.runInContext(QSRC, w); LIST = w.cubbyQuotes || []; } catch (e) {}
  const N = LIST.length, BEGIN = 'Begin at the beginning.';
  const listed = (p) => LIST.some((x) => x[0] === p[0] && x[1] === p[1]);
  const lineUp = (r) => r.filter((p) => p[2] !== 2);
  const ringOf = (ph) => { try { return JSON.parse(ph.m.get(K) || '[]'); } catch (e) { return ['unreadable']; } };
  // The list grows and changes: nothing here writes down how long it is.
  const withList = (list) => QSRC.replace(/var QUOTES = \[[\s\S]*?\n  \];/, () => 'var QUOTES = ' + JSON.stringify(list) + ';');
  const made = (from, n) => Array.from({ length: n }, (_, i) => ['Test line number ' + (from + i) + ', no two alike.', 'Writer ' + ((from + i) % 7)]);
  ok('(app/quotes.js holds a list of [quote, writer] pairs, longer than the ring and the guard together)', N > 8 + 20 && LIST.every((p) => p.length === 2 && p[0] && p[1]) && new Set(LIST.map((p) => p[0])).size === N, N);
  ok('(a test list can be put in its place)', withList(made(0, 3)) !== QSRC);
  ok('the built-in line is one of the list\'s own', listed([BEGIN, 'Lewis Carroll']));
  // The founder said "yes use these 80" (27 Dec 2026). test/opening-quotes-approved.json is a byte copy of the list
  // approved, so a changed word, a dropped line or an added one means asking again, then a new copy and a new pin.
  const APPROVED = fs.readFileSync(path.join(__dirname, 'opening-quotes-approved.json'));
  ok('the approved copy is the founder\'s file, byte for byte', require('crypto').createHash('sha1').update(APPROVED).digest('hex') === '45ccab28da6bab68aef124bbe5ea6753b5f7313c', APPROVED.length);
  const approved = JSON.parse(APPROVED), key = (p) => p.join(" | "), have = new Set(LIST.map(key)), wanted = new Set(approved.map(key));
  ok('app/quotes.js holds exactly the ' + approved.length + ' approved lines, word for word and in order', JSON.stringify(LIST) === JSON.stringify(approved), { missing: approved.filter((p) => !have.has(key(p))).slice(0, 3), extra: LIST.filter((p) => !wanted.has(key(p))).slice(0, 3), n: LIST.length });
  // What the screen has room for (CEO, 27 Dec 2026). The app itself only refuses 160 and more.
  const shortN = LIST.filter((p) => p[0].length <= 60).length;
  ok('list: no line longer than 110 characters (the smallest screens)', N > 0 && LIST.every((p) => p[0].length <= 110), LIST.filter((p) => p[0].length > 110).map((p) => p[0].length + ' ' + p[0].slice(0, 30)));
  ok('list: at least a third, and at least 40, of 60 or fewer (a phone held sideways)', shortN >= 40 && shortN * 3 >= N, { short: shortN, of: N });
  ok('list: no writer\'s name longer than 26', N > 0 && LIST.every((p) => p[1].length <= 26), LIST.filter((p) => p[1].length > 26).map((p) => p[1]));

  // One open: the splash, its first frames, then (unless she leaves first) the first real screen and the list.
  async function visit(ph, o) {
    o = o || {};
    const P = boot(Object.assign({ phone: ph }, o));
    const s = P.shown();
    await P.advance(60);
    if (!o.leaves) { P.front.add('#llModalOv'); await P.mutate(); await P.advance(500); }
    return Object.assign({ P }, s);
  }
  const gap = (seen) => { const last = {}; let min = Infinity; seen.forEach((q, i) => { if (last[q] !== undefined) min = Math.min(min, i - last[q]); last[q] = i; }); return min; };

  {
    const ph = phone(), P = boot({ phone: ph });
    ok('the very first open: "Begin at the beginning.", its writer, on the first words', P.shown().q === BEGIN && P.shown().by === 'Lewis Carroll' && P.line.classList.contains('on') && P.line.classList.contains('q'), { s: P.shown(), cls: [...P.line.classList.s] });
    await P.advance(5000);
    ok('one quote for the whole wait', P.shown().q === BEGIN, P.shown());
    ok('the list is not asked for on the way to the first screen, however long that takes', P.asked.length === 0, P.asked);
    P.front.add('#llModalOv'); await P.mutate(); await P.advance(500);
    ok('after the first real screen the list is loaded, once', P.asked.join() === 'quotes.js', P.asked);
    const r = ringOf(ph);
    ok('and leaves 8 fresh ones for the next opens, none of them the one just read', lineUp(r).length === 8 && r.every((p) => listed(p) && p[0] !== BEGIN) && new Set(r.map((p) => p[0])).size === r.length, r);
  }
  {
    const ph = phone(); await visit(ph);
    const before = ph.m.get(K), P = boot({ phone: ph }), r0 = JSON.parse(before || '[[]]')[0];
    ok('the next open shows the first of the ring', !!r0[0] && P.shown().q === r0[0] && P.shown().by === r0[1], { s: P.shown(), r0 });
    await P.advance(16);
    ok('nothing is written before the first frame is painted', ph.m.get(K) === before);
    await P.advance(40);
    const r = ringOf(ph), was = JSON.parse(before || '[]');
    ok('then it goes to the back of the ring', r.length === was.length && r.length >= 8 && r[r.length - 1][0] === r0[0] && r[0][0] !== r0[0], r.map((p) => p[0].slice(0, 12)));
  }
  for (const [name, o] of [['12 opens that each leave before the first real screen', { leaves: true }], ['12 opens with the list failing to load', { list: 'fails' }]]) {
    const ph = phone(); await visit(ph);
    const seen = [];
    for (let i = 0; i < 12; i++) seen.push((await visit(ph, o)).q);
    ok(name + ': never the same within the last 5, never the built-in', gap(seen) > 5 && !seen.includes(BEGIN) && seen.every(Boolean), { gap: gap(seen), seen: seen.map((q) => q.slice(0, 10)) });
    await visit(ph);
    const r = ringOf(ph);
    ok(name + ': once the list loads, everything shown is swapped for fresh', lineUp(r).length === 8 && r.every((p) => listed(p) && !seen.includes(p[0])), r.map((p) => p[0].slice(0, 10)));
  }
  {
    let worst = Infinity, short = [];
    for (let trial = 0; trial < 3; trial++) {
      const ph = phone(), seen = [];
      for (let i = 0; i < N * 4 && N; i++) seen.push((await visit(ph)).q);
      if (new Set(seen.slice(0, N)).size !== N) short.push(new Set(seen.slice(0, N)).size);
      worst = Math.min(worst, gap(seen));
    }
    ok('every line once before any comes back (the first open counts)', N > 0 && !short.length, { N, short });
    ok('and across a reshuffle never within 20 opens', worst > 20 && worst < Infinity, worst);
  }
  {
    const bad = ['not json', '{}', '[["only one"]]', '[[1,2]]', '[["","x"]]', JSON.stringify([['x'.repeat(400), 'y']]), '[["a","b"],["c"]]', 'null', '"text"'];
    const wrong = [];
    for (const v of bad) {
      const ph = phone({ [K]: v });
      try {
        const P = boot({ phone: ph });
        if (P.shown().q !== BEGIN) wrong.push([v.slice(0, 20), 'shown', P.shown().q.slice(0, 20)]);
        await P.advance(60);
        if (ph.m.has(K)) wrong.push([v.slice(0, 20), 'kept']);
        P.front.add('#llModalOv'); await P.mutate(); await P.advance(500);
        if (lineUp(ringOf(ph)).length !== 8) wrong.push([v.slice(0, 20), 'not refilled']);
      } catch (e) { wrong.push([v.slice(0, 20), String(e.message)]); }
    }
    ok('a damaged ring: the built-in line, the ring thrown away, a fresh one later', !wrong.length, wrong);
  }
  for (const [name, mode] of [['storage blocked altogether', 'all'], ['storage full (no writes)', 'writes']]) {
    const ph = phone({ [K]: JSON.stringify([['Kept line', 'A Writer'], ['Second', 'B Writer']]) }); ph.broken = mode;
    let err = null, s = null;
    try { const v = await visit(ph); s = { q: v.q, by: v.by }; } catch (e) { err = e.message; }
    ok(name + ': a quote still shows and nothing is thrown', !err && s && s.q === (mode === 'all' ? BEGIN : 'Kept line'), { err, s });
  }
  {
    const ph = phone(); await visit(ph);
    const P = boot({ phone: ph }), q0 = P.shown();
    P.win.cubbyBootSplash.show('Setting things up…');          // store-firebase.js, as soon as sign-in has answered
    await P.advance(2000);
    ok('up since the page opened: the quote stays for the whole wait, whatever the boot says', !!q0.by && P.shown().q === q0.q && P.shown().by === q0.by && P.line.classList.contains('q'), { q0, now: P.shown() });
    await P.advance(31000);
    ok('the failed card hides the line', !!P.sp.querySelector('.sp-fail') && P.line.style.display === 'none');
    P.win.cubbyBootSplash.done(); await P.advance(1000);
    P.win.cubbyBootSplash.show('Loading…');
    ok('back up later with nothing to say: this open\'s quote again, with its writer', P.line.style.display === '' && P.line.classList.contains('q') && !!P.shown().by && P.shown().q !== 'Setting things up…', P.shown());
  }
  {
    const ph = phone(); await visit(ph);
    const P = boot({ phone: ph });
    P.win.cubbyBootSplash.done(); await P.advance(1000);
    P.win.cubbyBootSplash.show('Setting things up…');          // back after the door, a join, an answered sheet
    ok('when the splash comes back: the status, with no quote or writer beside it', P.line.textContent === 'Setting things up…' && !P.line.children.length && !P.line.classList.contains('q') && P.line.classList.contains('on'), { s: P.shown(), cls: [...P.line.classList.s] });
    const F = boot({ phone: ph });
    await F.advance(31000);
    F.win.cubbyBootSplash.show('Setting things up…');
    ok('after the "needs a moment" card: the status', F.line.textContent === 'Setting things up…' && !F.line.children.length && F.line.style.display === '', F.shown());
  }
  {
    // What the screen has room for, measured before the first paint: never a cut line.
    const LONG = 'A long made line, number one, that runs on past what a small screen with large text has room for.';
    const ring = () => [[LONG, 'Writer'], ['A short one.', 'Writer'], ['Another short one.', 'Writer'], ['A third short one.', 'Writer']];
    const open = (over, extra) => { const ph = phone({ [K]: JSON.stringify(ring()) }); return { ph, P: boot(Object.assign({ phone: ph, over, list: 'fails' }, extra || {})) }; };
    const front = (ph) => ringOf(ph)[0], back = (ph) => ringOf(ph)[ringOf(ph).length - 1];
    let { ph, P } = open(() => false); await P.advance(100);
    ok('room for it: the line as it is, the tagline stays', P.shown().q === LONG && !P.sp.classList.contains('sp-snug'), P.shown());
    ({ ph, P } = open((v) => v.text === LONG && !v.snug)); await P.advance(100);
    ok('step 1, no room with the tagline: the tagline goes, same line', P.shown().q === LONG && P.sp.classList.contains('sp-snug') && back(ph)[0] === LONG, { s: P.shown(), snug: P.sp.classList.contains('sp-snug') });
    ({ ph, P } = open((v) => v.text === LONG)); await P.advance(100);
    ok('step 2, still no room: a short one from the ring, with its writer', P.shown().q === 'A short one.' && P.shown().by === 'Writer' && P.sp.classList.contains('sp-snug'), P.shown());
    ok('step 2: the short one is the one marked as shown; the long one keeps its place', back(ph)[0] === 'A short one.' && back(ph)[2] === 1 && front(ph)[0] === LONG && !front(ph)[2] && P.win.__cubbySplash.quote[0] === 'A short one.', ringOf(ph));
    ({ ph, P } = open((v) => v.text === LONG || v.text === 'A short one.')); await P.advance(100);
    ok('step 2: a short one that does not fit either is passed over for the next', P.shown().q === 'Another short one.', P.shown());
    ({ ph, P } = open(() => true)); await P.advance(100);
    ok('step 3, nothing fits: no line and no writer, just the strip', P.line.textContent === '' && !P.line.children.length && !P.line.classList.contains('on'), { s: P.shown(), cls: [...P.line.classList.s] });
    ok('step 3: nothing counts as shown', JSON.stringify(ringOf(ph)) === JSON.stringify(ring()) && !P.win.__cubbySplash.quote, ringOf(ph));
    // Turned while it is still up.
    ({ ph, P } = open(() => false)); await P.advance(100);
    P.turn(844, 390);
    ok('turned sideways mid-open: the long line gives way to a short one', P.shown().q === 'A short one.' && !P.line.classList.contains('long') && P.win.__cubbySplash.quote[0] === 'A short one.', P.shown());
    P.turn(390, 844);
    ok('and turned back: the line she is reading stays', P.shown().q === 'A short one.' && !P.sp.classList.contains('sp-snug'), P.shown());
    ({ ph, P } = open((v) => v.h < 400)); await P.advance(100);
    P.turn(844, 390);
    const none = P.line.textContent;
    P.turn(390, 844);
    ok('turned to where nothing fits, then back: no line, then the line again', none === '' && P.shown().q === LONG && !!P.shown().by, { none, now: P.shown() });
    ({ ph, P } = open(() => true)); await P.advance(100);
    P.win.cubbyBootSplash.done(); await P.advance(1000);
    P.win.cubbyBootSplash.show('Setting things up…'); P.turn(844, 390);
    ok('a status is not measured away', P.line.textContent === 'Setting things up…' && P.line.classList.contains('on'), P.shown());
    // Clear space under the line: 24 px upright, 16 sideways (Design). Every step uses it.
    const spare = async (px, extra) => { const o = open((v) => v.text === LONG && px, extra); await o.P.advance(100); return o.P.shown().q === LONG; };
    const SIDE = { screen: { width: 1180, height: 820 }, innerWidth: 1180, innerHeight: 820 };
    ok('upright: a line ending 23 px above the bottom is too close, 24 px will do', !(await spare(23)) && (await spare(24)), {});
    ok('sideways: 15 px is too close, 16 px will do', !(await spare(15, SIDE)) && (await spare(16, SIDE)), {});
    ({ ph, P } = open((v) => (v.text === LONG || v.text === 'A short one.' ? 10 : 30))); await P.advance(100);
    ok('a short one that ends too close to the bottom is passed over like a cut one', P.shown().q === 'Another short one.', P.shown());
    // In the app the words are placed by the safe areas, which can be after the line was first measured.
    const APP = { native: true, screen: { width: 320, height: 568 }, innerWidth: 320, innerHeight: 548 };
    ({ ph, P } = open((v) => v.placed && v.text === LONG, Object.assign({ safeArea: { w: 320, h: 568, top: 20, bottom: 0, left: 0, right: 0 } }, APP))); await P.advance(100);
    ok('the app knows its safe areas at once, and they push the longest line over the edge: measured again, a short one', P.shown().q === 'A short one.' && P.win.__cubbySplash.quote[0] === 'A short one.', P.shown());
    let pushed = false;
    ({ ph, P } = open((v) => pushed && v.text === LONG, APP)); await P.advance(100);
    const first = P.shown().q;
    pushed = true; P.win.cubbyBootSplash.inset({ w: 320, h: 568, top: 0, bottom: 20, left: 0, right: 0 });
    ok('the insets arrive later and push the longest line over the edge: measured again, a short one', first === LONG && P.shown().q === 'A short one.' && P.win.__cubbySplash.quote[0] === 'A short one.', { first, now: P.shown() });
    // Large text for good, and the list file failing: the short ones still go round.
    const big = phone({ [K]: JSON.stringify(Array.from({ length: 16 }, (_, i) => [i % 2 ? 'Short made line ' + i + '.' : LONG + i, 'Writer'])) }), seen = [];
    for (let i = 0; i < 24; i++) { const v = await visit(big, { over: (x) => x.text.length > 60, list: 'fails' }); seen.push(v.q); }
    ok('large text, the list failing: always a short line, never the same within the last 5', seen.every((q) => q && q.length <= 60) && gap(seen) > 5, { worst: gap(seen) });
  }
  {
    const ph = phone(); await visit(ph);
    const before = ringOf(ph), A = boot({ phone: ph }), B = boot({ phone: ph });
    ok('two tabs opening at once show the same quote', A.shown().q === B.shown().q && A.shown().q === (before[0] || [])[0], [A.shown().q, B.shown().q]);
    await A.advance(60); await B.advance(60);
    let r = ringOf(ph);
    ok('the ring is whole: all different lines, turned once', r.length === before.length && new Set(r.map((p) => p[0])).size === r.length && r[0][0] === (before[1] || [])[0], r.map((p) => p[0].slice(0, 10)));
    for (const P of [A, B]) { P.front.add('#llModalOv'); await P.mutate(); await P.advance(500); }
    r = ringOf(ph);
    const was = lineUp(before).map((p) => p[0]), now = lineUp(r).map((p) => p[0]);
    ok('and after both load the list: still whole, and only the line shown has left the line-up', lineUp(r).length === 8 && new Set(r.map((p) => p[0])).size === r.length && was.filter((q) => !now.includes(q)).join() === A.shown().q, { left: was.filter((q) => !now.includes(q)), shown: A.shown().q });
  }
  {
    // A later release changed the list: some of what this phone holds is gone from it.
    const gone = [['A line we took out', 'Old Writer'], ['Another taken out', 'Old Writer'], ['A third', 'Old Writer']];
    const kept = LIST.slice(0, 5);
    const ph = phone({ [K]: JSON.stringify(gone.concat(kept)), [DK]: JSON.stringify({ v: 'another list', d: [1, 2, 900], l: [901] }) });
    let err = null, after = [], seen = [];
    try {
      await visit(ph);
      after = ringOf(ph);
      for (let i = 0; i < 40; i++) seen.push((await visit(ph)).q);
    } catch (e) { err = e.message; }
    ok('a phone holding lines the new list no longer has: nothing breaks, the ring holds only listed lines', !err && lineUp(after).length === 8 && after.every(listed), { err, after: after.map((p) => p[0]) });
    ok('what was still listed stays in line', kept.every((p, i) => after[i] && after[i][0] === p[0]), after.map((p) => p[0].slice(0, 10)));
    ok('and a line we took out is not shown again once the new list has loaded', seen.length === 40 && !seen.some((q) => gone.some((g) => g[0] === q)), seen.filter((q) => gone.some((g) => g[0] === q)));
  }
  {
    const ph = phone({ [DK]: '{"u":"nonsense","l":{}}' });
    let err = null;
    try { for (let i = 0; i < 3; i++) await visit(ph); } catch (e) { err = e.message; }
    ok('a damaged deck is started again, nothing thrown', !err && lineUp(ringOf(ph)).length === 8, { err });
  }
  {
    const ph = phone({ [K]: JSON.stringify([['<img src=x onerror=alert(1)>', '<b>x</b>']]) }), P = boot({ phone: ph });
    ok('what is stored goes in as text, never as HTML', P.shown().q === '<img src=x onerror=alert(1)>' && P.shown().by === '<b>x</b>' && P.line._html === undefined && (P.line.children[0] || {})._html === undefined, P.shown());
  }
  {
    // Leaving before the write: the same one comes again. Say how often, from both sides of the first frame.
    let early = 0, late = 0;
    for (let i = 0; i < 12; i++) {
      const ph = phone(); await visit(ph);
      const a = boot({ phone: ph }); if (i % 2) await a.advance(60);
      const b = boot({ phone: ph });
      if (a.shown().q === b.shown().q) { if (i % 2) late++; else early++; }
    }
    console.log('       left before the write: the same quote again ' + early + ' of 6 times; left after it: ' + late + ' of 6');
    ok('she sees the same one again only if she left before the write', early === 6 && late === 0, { early, late });
  }

  {
    // A phone held sideways has room for a short line only. The long ones wait their turn for an upright screen.
    const long = [1, 2, 3].map((i) => ['A long made line, number ' + i + ', that runs on past what a sideways phone has room for.', 'Writer']);
    const short = [['A short one.', 'Writer'], ['Another short one.', 'Writer']];
    const ring = JSON.stringify([long[0], long[1], short[0], long[2], short[1]]);
    const side = { innerWidth: 844, innerHeight: 390, screen: { width: 844, height: 390 } };
    const ph = phone({ [K]: ring }), P = boot(Object.assign({ phone: ph }, side));
    ok('sideways: the first short one in the ring, not the long one in front of it', P.shown().q === short[0][0] && !P.line.classList.contains('long'), { s: P.shown().q });
    await P.advance(60);
    ok('it goes to the back; the long ones keep their place', ringOf(ph).map((p) => p[0]).join('|') === [long[0], long[1], long[2], short[1], short[0]].map((p) => p[0]).join('|'), ringOf(ph).map((p) => p[0].slice(0, 10)));
    const ph2 = phone({ [K]: ring }), U = boot({ phone: ph2 });
    ok('upright: the front one, long as it is', U.shown().q === long[0][0], U.shown().q.slice(0, 30));
    const only = JSON.stringify([long[0], long[1]]), ph3 = phone({ [K]: only }), Q = boot(Object.assign({ phone: ph3 }, side));
    await Q.advance(60);
    ok('sideways with nothing short in the ring: no quote, and none used up', Q.line.textContent === '' && !Q.line.classList.contains('on') && ph3.m.get(K) === only, { shown: Q.shown(), ring: ph3.m.get(K) === only });
  }

  {
    // Sideways only short lines fit, so the ring has to hold enough of them. Tried on today's list and on one
    // where short lines are only a third (the least the list may hold).
    const third = Array.from({ length: 150 }, (_, i) => (i % 3 ? ['A long made line number ' + i + ' that keeps going well past the sixty letters it may.', 'Writer'] : ['Short made line ' + i + '.', 'Writer']));
    const SIDE = { innerWidth: 844, innerHeight: 390, screen: { width: 844, height: 390 } };
    for (const [list, qsrc] of [['today\'s list', undefined], ['a third short', withList(third)]]) {
      for (const [how, extra] of [['the list loading', {}], ['the list failing', { list: 'fails' }]]) {
        const turns = [['12 opens in a row sideways', () => true], ['turning the phone between opens', (i) => i % 2 === 0]];
        for (const [name, isSide] of turns) {
          let worst = Infinity, hidden = 0, err = null;
          for (let trial = 0; trial < 6 && !err; trial++) {
            const ph = phone(), seen = [];
            try {
              for (let i = 0; i < 5 + trial * 3; i++) await visit(ph, { qsrc });
              const n = name.startsWith('12') ? 12 : 40;
              for (let i = 0; i < n; i++) {
                const v = await visit(ph, Object.assign({ qsrc }, extra, isSide(i) ? SIDE : {}));
                if (isSide(i) && v.P.line.classList.contains('long')) hidden++;
                seen.push(v.q);
              }
            } catch (e) { err = e.message; }
            worst = Math.min(worst, gap(seen));
          }
          ok(list + ', ' + how + ': ' + name + ': always a line that fits, never the same within the last 5', !err && !hidden && worst > 5, { err, hidden, worst });
        }
      }
      // A phone only ever held sideways, for a long while.
      const ph = phone(), seen = []; let hidden = 0;
      for (let i = 0; i < 150; i++) { const v = await visit(ph, Object.assign({ qsrc }, SIDE)); if (v.P.line.classList.contains('long')) hidden++; seen.push(v.q); }
      ok(list + ': a phone only ever sideways still has a line every time', !hidden && gap(seen) > 5, { hidden, worst: gap(seen) });
    }
    // Upright, the spare short ones must not be held back from their turn.
    const ph = phone(), seen = [];
    for (let i = 0; i < third.length; i++) seen.push((await visit(ph, { qsrc: withList(third) })).q);
    ok('upright, a third short: every line once before any comes back', new Set(seen).size === third.length, { distinct: new Set(seen).size, of: third.length });
  }
  {
    // Pass after pass, not only the first: nobody's line waits much longer than two passes to come round.
    const n = 90, qsrc = withList(made(0, n)), ph = phone(), at = new Map(); let longest = 0;
    for (let i = 0; i < n * 10; i++) { const q = (await visit(ph, { qsrc })).q; if (at.has(q)) longest = Math.max(longest, i - at.get(q)); at.set(q, i); }
    at.delete(BEGIN);   // the built-in first line is not on this made list
    const waiting = at.size === n ? Math.max(...[...at.values()].map((i) => n * 10 - i)) : n * 10;
    ok('every pass is a whole one: no line waits more than two passes to come round again', Math.max(longest, waiting) <= 2 * n + 16, { longest, waiting, limit: 2 * n + 16 });
  }
  {
    const qsrc = withList(made(0, 60)), ph = phone(); let prev = 0, after = null;
    for (let i = 0; i < 150 && after === null; i++) { await visit(ph, { qsrc }); const u = JSON.parse(ph.m.get(DK)).u.length; if (u < prev) after = u; prev = u; }
    ok('a new pass starts with every line still to come, the ones waiting in the ring too', after !== null && after <= 2, { usedAtRestart: after });
  }
  {
    // 365 lines, the size it may grow to.
    const big = made(0, 365), qsrc = withList(big), ph = phone(), seen = [];
    let err = null;
    try { for (let i = 0; i < 365 * 2 + 40; i++) seen.push((await visit(ph, { qsrc })).q); } catch (e) { err = e.message; }
    ok('365 lines: every one once before any comes back', !err && new Set(seen.slice(0, 365)).size === 365, { err, distinct: new Set(seen.slice(0, 365)).size });
    ok('365 lines: and never within 20 opens after', gap(seen) > 20, gap(seen));
  }
  for (const [name, after] of [['40 lines taken out and 100 put in', (l) => l.slice(40).concat(made(1000, 100))], ['every line replaced', () => made(2000, 90)]]) {
    // A later release changes the list while the phone goes on being used.
    let worst = Infinity, ghosts = [], err = null;
    for (let trial = 0; trial < 25 && !err; trial++) {
      const before = made(0, 90), next = after(before), ph = phone(), seen = [];
      const gone = before.filter((p) => !next.some((n) => n[0] === p[0])).map((p) => p[0]);
      try {
        for (let i = 0; i < 30; i++) seen.push((await visit(ph, { qsrc: withList(before) })).q);
        for (let i = 0; i < 30; i++) seen.push((await visit(ph, { qsrc: withList(next) })).q);
      } catch (e) { err = e.message; break; }
      worst = Math.min(worst, gap(seen));
      // The first open of the new release still shows from the old ring: the list has not loaded yet.
      ghosts = ghosts.concat(seen.slice(31).filter((q) => gone.includes(q)));
    }
    ok(name + ': no line taken out shows once the new list has loaded', !err && !ghosts.length, { err, ghosts: ghosts.slice(0, 3) });
    ok(name + ': and nothing comes back within 20 opens across the change', !err && worst > 20, { err, worst });
  }
  {
    // The list file run by itself, as a page without this splash would run it (old and new builds mixed by a
    // service worker): no splash, nothing painted. It must still fill the ring and throw nothing.
    let err = null; const ph = phone();
    try { for (const extra of [{}, { __cubbySplash: { shows: 1 } }]) { const w = Object.assign({ localStorage: ph, Math, JSON }, extra); w.window = w; vm.createContext(w); vm.runInContext(QSRC, w); } } catch (e) { err = e.message; }
    ok('the list file alone does no harm and keeps a full ring', !err && lineUp(ringOf(ph)).length === 8, { err, n: ringOf(ph).length });
    const ph2 = phone(); await visit(ph2);
    const P = boot({ phone: ph2, reduce: true });
    ok('reduced motion: the quote is there from the first words, the same way', !!P.shown().by && P.line.classList.contains('on'), P.shown());
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed\nSPLASH-UNIT: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
