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
  vm.createContext(win);
  // A script the splash asks for: the quote list runs in this same page, unless this open's list is to fail.
  head.appendChild = (c) => { asked.push(c.src); if (c.src === 'quotes.js' && o.list !== 'fails' && QSRC) setT(() => vm.runInContext(QSRC, win), 30); return c; };
  vm.runInContext(SRC, win);
  return {
    win, sp, line, hid, advance, front, ov, asked,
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
  const ringOf = (ph) => { try { return JSON.parse(ph.m.get(K) || '[]'); } catch (e) { return ['unreadable']; } };
  ok('(app/quotes.js holds a list of [quote, writer] pairs)', N >= 80 && LIST.every((p) => p.length === 2 && p[0] && p[1]) && new Set(LIST.map((p) => p[0])).size === N, N);
  ok('the built-in line is one of the list\'s own', listed([BEGIN, 'Lewis Carroll']));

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
    ok('the list is not asked for on the way to the first screen', P.asked.length === 0, P.asked);
    await P.advance(5000);
    ok('one quote for the whole wait', P.shown().q === BEGIN, P.shown());
    P.front.add('#llModalOv'); await P.mutate(); await P.advance(500);
    ok('after the first real screen the list is loaded, once', P.asked.join() === 'quotes.js', P.asked);
    const r = ringOf(ph);
    ok('and leaves 8 fresh ones for the next opens, none of them the one just read', r.length === 8 && r.every((p) => listed(p) && p[0] !== BEGIN) && new Set(r.map((p) => p[0])).size === 8, r);
  }
  {
    const ph = phone(); await visit(ph);
    const before = ph.m.get(K), P = boot({ phone: ph }), r0 = JSON.parse(before || '[[]]')[0];
    ok('the next open shows the first of the ring', !!r0[0] && P.shown().q === r0[0] && P.shown().by === r0[1], { s: P.shown(), r0 });
    await P.advance(16);
    ok('nothing is written before the first frame is painted', ph.m.get(K) === before);
    await P.advance(40);
    const r = ringOf(ph);
    ok('then it goes to the back of the ring', r.length === 8 && r[7][0] === r0[0] && r[0][0] !== r0[0], r.map((p) => p[0].slice(0, 12)));
  }
  for (const [name, o] of [['12 opens that each leave before the first real screen', { leaves: true }], ['12 opens with the list failing to load', { list: 'fails' }]]) {
    const ph = phone(); await visit(ph);
    const seen = [];
    for (let i = 0; i < 12; i++) seen.push((await visit(ph, o)).q);
    ok(name + ': never the same within the last 5, never the built-in', gap(seen) > 5 && !seen.includes(BEGIN) && seen.every(Boolean), { gap: gap(seen), seen: seen.map((q) => q.slice(0, 10)) });
    await visit(ph);
    const r = ringOf(ph);
    ok(name + ': once the list loads, everything shown is swapped for fresh', r.length === 8 && r.every((p) => listed(p) && !seen.includes(p[0])), r.map((p) => p[0].slice(0, 10)));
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
        if (ringOf(ph).length !== 8) wrong.push([v.slice(0, 20), 'not refilled']);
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
    const P = boot({ phone: ph });
    P.win.cubbyBootSplash.show('Setting things up…');
    ok('a status message wins at once, with no quote or writer beside it', P.line.textContent === 'Setting things up…' && !P.line.children.length && !P.line.classList.contains('q') && P.line.classList.contains('on'), { s: P.shown(), cls: [...P.line.classList.s] });
    await P.advance(31000);
    ok('the failed card hides the line', !!P.sp.querySelector('.sp-fail') && P.line.style.display === 'none');
    P.win.cubbyBootSplash.done(); await P.advance(1000);
    P.win.cubbyBootSplash.show('Loading…');
    ok('back up later with nothing to say: this open\'s quote again, with its writer', P.line.style.display === '' && P.line.classList.contains('q') && !!P.shown().by && P.shown().q !== 'Setting things up…', P.shown());
  }
  {
    const ph = phone(); await visit(ph);
    const before = ringOf(ph), A = boot({ phone: ph }), B = boot({ phone: ph });
    ok('two tabs opening at once show the same quote', A.shown().q === B.shown().q && A.shown().q === (before[0] || [])[0], [A.shown().q, B.shown().q]);
    await A.advance(60); await B.advance(60);
    let r = ringOf(ph);
    ok('the ring is whole: 8 different lines, turned once', r.length === 8 && new Set(r.map((p) => p[0])).size === 8 && r[0][0] === (before[1] || [])[0], r.map((p) => p[0].slice(0, 10)));
    for (const P of [A, B]) { P.front.add('#llModalOv'); await P.mutate(); await P.advance(500); }
    r = ringOf(ph);
    ok('and after both load the list: still whole, exactly one new line in it', r.length === 8 && new Set(r.map((p) => p[0])).size === 8 && r.filter((p) => !before.some((b) => b[0] === p[0])).length === 1, r.map((p) => p[0].slice(0, 10)));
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
    ok('a phone holding lines the new list no longer has: nothing breaks, the ring holds only listed lines', !err && after.length === 8 && after.every(listed), { err, after: after.map((p) => p[0]) });
    ok('what was still listed stays in line', kept.every((p, i) => after[i] && after[i][0] === p[0]), after.map((p) => p[0].slice(0, 10)));
    ok('and a line we took out is not shown again once the new list has loaded', seen.length === 40 && !seen.some((q) => gone.some((g) => g[0] === q)), seen.filter((q) => gone.some((g) => g[0] === q)));
  }
  {
    const ph = phone({ [DK]: '{"v":1,"d":"nonsense"}' });
    let err = null;
    try { for (let i = 0; i < 3; i++) await visit(ph); } catch (e) { err = e.message; }
    ok('a damaged deck is started again, nothing thrown', !err && ringOf(ph).length === 8, { err });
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
    const long = LIST.filter((p) => p[0].length > 90).slice(0, 3), short = LIST.filter((p) => p[0].length <= 60 && p[0] !== BEGIN).slice(0, 2);
    const ring = JSON.stringify([long[0], long[1], short[0], long[2], short[1]]);
    const side = { innerWidth: 844, innerHeight: 390, screen: { width: 844, height: 390 } };
    const ph = phone({ [K]: ring }), P = boot(Object.assign({ phone: ph }, side));
    ok('sideways: the first short one in the ring, not the long one in front of it', long.length === 3 && short.length === 2 && P.shown().q === short[0][0] && !P.line.classList.contains('long'), { s: P.shown().q });
    await P.advance(60);
    ok('it goes to the back; the long ones keep their place', ringOf(ph).map((p) => p[0]).join('|') === [long[0], long[1], long[2], short[1], short[0]].map((p) => p[0]).join('|'), ringOf(ph).map((p) => p[0].slice(0, 10)));
    const ph2 = phone({ [K]: ring }), U = boot({ phone: ph2 });
    ok('upright: the front one, long as it is', U.shown().q === long[0][0], U.shown().q.slice(0, 30));
    const only = JSON.stringify([long[0], long[1]]), ph3 = phone({ [K]: only }), Q = boot(Object.assign({ phone: ph3 }, side));
    await Q.advance(60);
    ok('nothing short in the ring: marked long (the style hides it on a low screen) and not used up', Q.line.classList.contains('long') && ph3.m.get(K) === only, { cls: [...Q.line.classList.s], ring: ph3.m.get(K) === only });
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed\nSPLASH-UNIT: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
