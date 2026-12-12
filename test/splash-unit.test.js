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
 *   3  after the "Cubby needs a moment" card is taken down, the gentle lines start again.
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
const at = HTML.indexOf('<div id="cubbySplash"');
const s0 = HTML.indexOf('<script>', at) + 8, s1 = HTML.indexOf('</script>', s0);
const SRC = HTML.slice(s0, s1);
ok('the splash controller is found right after #cubbySplash', at > 0 && /window\.cubbyBootSplash=/.test(SRC));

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
  constructor(tag) { this.tag = tag; this.classList = new CL(); this.children = []; this.parentNode = null; this.textContent = ''; this.props = {}; this.attrs = {};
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
  const doc = {
    documentElement: new El('html'), body,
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
  win.window = win;
  vm.createContext(win);
  vm.runInContext(SRC, win);
  return {
    win, sp, line, hid, advance, front, ov,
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

  console.log('3. after the "Cubby needs a moment" card, the lines start again');
  {
    const P = boot();
    await P.advance(31000);
    ok('(staged) nothing painted for 30 s: the card is up', !!P.sp.querySelector('.sp-fail') && P.line.style.display === 'none');
    P.win.cubbyBootSplash.show('Setting things up…');
    ok('show() takes the card down', !P.sp.querySelector('.sp-fail') && P.line.style.display === '');
    await P.advance(1300);
    ok('and her line comes back, gently, after the usual 1.2 s', P.line.textContent === 'Setting things up…' && P.line.classList.contains('on'), { text: P.line.textContent, on: P.line.classList.contains('on') });
    await P.advance(3000);
    ok('then the others in turn', P.line.textContent !== 'Setting things up…' && P.line.textContent.length > 0, P.line.textContent);
  }

  console.log('4. a boot that stalls under its own cover still gets the card (review, 4 Dec)');
  {
    // Signed in, users doc read, then the household snapshot never comes (offline mid-boot): store-firebase.js
    // has put up #llAuthOv.ll-booting, which used to exempt the page from both fail timers for good.
    const P = boot({ booting: true });
    await P.advance(29000);
    ok('(before 30 s) the lines turn, no card', !P.sp.querySelector('.sp-fail') && P.win.cubbyBootSplash.isUp());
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

  console.log('\n' + pass + ' passed, ' + fail + ' failed\nSPLASH-UNIT: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
