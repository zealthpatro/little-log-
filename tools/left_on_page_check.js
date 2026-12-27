/* What the page still remembers when someone leaves.
 *
 * Signing out does not reload the page, so a top-level variable keeps its value for whoever signs in next.
 * cubbyEmptyPage (app/index.html) clears the ones a screen goes on with. This finds every top-level variable the
 * page changes as it runs, and every window._name it sets, and asks of each: is it cleared there, or is it on the
 * list below with the reason it need not be? A new one is neither, and turns this red until someone has decided.
 *
 * Where the line is: only names that are written again after their declaration (assigned, counted up, or changed in
 * place, as with push, delete or x.y=). A const that is never changed holds the app's own words and numbers, not hers.
 * What it cannot see: whether a reason on the list is still true, and what other files keep (store-firebase.js has
 * its own teardown). test/signout-page-emulator.test.js section W asks the page itself.
 *
 * app/onboard-story.js is read the same way: the first open keeps its run (ctx, root, busy) inside its own closure,
 * out of the page's sight, and v542's sweep took #obStory off the page while ctx lived on, so the next person's
 * start() mounted nothing. Its changed names must be cleared in obStory.forget(), or be on STORY_STAYS with the
 * reason, and cubbyEmptyPage must call forget(). test/onboard-story-emulator.test.js section G asks the page itself.
 *
 *   node tools/left_on_page_check.js               (tools/gates.js: left-on-page)
 *   node tools/left_on_page_check.js --self-test   stages a made-up draft, a lost clearing line and a stale reason
 *   node tools/left_on_page_check.js --list        prints every name it finds, with its line
 *
 * The parser is acorn, the copy inside Node itself, as in tools/name_twice_check.js.
 */
'use strict';
const fs = require('fs'), path = require('path');
if (!process.execArgv.includes('--expose-internals')) {
  const r = require('child_process').spawnSync(process.execPath, ['--expose-internals', '--no-warnings', __filename, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(r.status === null ? 1 : r.status);
}
let acorn = null;
try { acorn = require('internal/deps/acorn/acorn/dist/acorn'); } catch (e) { console.log('  FAIL no parser: Node ' + process.version + ' has no acorn where this looks for it'); process.exit(1); }
const PAGE = path.join(__dirname, '..', 'app', 'index.html');
const STORY = path.join(__dirname, '..', 'app', 'onboard-story.js');

/* name: why it may stay. One reason for a group of names. */
const STAYS = {};
const reason = (why, names) => names.trim().split(/\s+/).forEach((n) => { STAYS[n] = why; });
reason('the family itself: emptied by store-firebase.js as she leaves (dropFamilyFromMemory, teardown)', 'state PhotoStore memFallback');
reason('filled afresh whenever its sheet or screen opens', `noteDraft feedDraft diaperDraft pumpDraft activityDraft relDraft visitDraft docDraft
  delDraft pregDraft obsDraft momentDraft glucoseDraft medDraft tempDraft symptomDraft growthDraft glDraft msDraft routineDraft cardDraft posterDraft
  addBabyCtx newBabyColor logTimes logTargets _bwUnit _dp pickSel nzFluids pregAuditSel ttcReportCharged ttcReportSrc ttcReportFree pregReportCharged
  ASK_HITS ASK_SHOWN ASK_Q ASK_TIMER _hoBase window._moodSel window._pregAuditDone window.__dayRecapText window.__visitSummaryText`);
reason('read only by buttons on the sheet that set it, and that sheet is swept', 'importDraft pendingMonth window._lastCard lastBabyBirth _savingNote');
reason('kept under an account, a baby or a photo id, so it answers only for that one', '_firstLine _firstLineBaby _firstLineOnScreen _medLedger _medLedgerKey _medLedgerRaw _pregWeekRoll _photoOk _grow _lastCommit');
reason('which tab, group or chip is open: the next person sees their own things there', `view viewingPreg pregView healthTab albumTab logTab logRange denMealDay
  denExpCat _remindCustom`);
reason('how the screen is drawn: made again from what is in memory at the next paint', `_shellSig _shellHtml _shellTpl _renderQueued _tickTimers _tickSince
  _tickDue _tickSum _tickBeat tickInterval _loaderTimer _tipList _tipIdx _tipTimer heroIdx heroTimer _heroFirst _tlShown _tlIO _tlSigs _tlTmp _ftWait _animRAF _animStart
  _medShown window.__homeOneCard window.__cubbySplash window.__cubbyScreen`);
reason('the app\'s own art, words and lists, the same for everyone', `CFG REGION_FOODS _foodIx _pregDN ASK_LOAD ASK_INDEX ASK_FLAG_BABY_BOTH ASK_PAIR_CACHE ASK_FLAG_CACHE noiseTile
  _segmenter _ksArtImg _posterArtP _posterArt _tintCache _fSrcCache`);
reason('about the phone or this visit to the page, not about a person', `_gestureAt dlOneShot _dlRan _visit SERVER_CARD_SHOWN _awaySince _hiddenAt obFunnel _bhNoteT _pendingPushTok
  _remSync _remSig _medWaitT _medAlertFloorAt window.__cubbyStepTest window._bip`);
reason('the home-screen widget keeps its own rules for who it shows (widgetWipe)', '_wsBlocked _wsTimer _wsLastJson _wsLastAt _wsBlockAt _wsGlassKnown _wsDue _widgetLossOn');

/* app/onboard-story.js: name: why it may stay. */
const STORY_STAYS = {};
STORY_STAYS.kbFull = 'about the phone\'s screen (the page height with no keyboard at this width), not a person';
STORY_STAYS.kbW = 'about the phone\'s width, not a person';
STORY_STAYS.kbWatching = 'about the phone\'s keyboard, not a person: whether the visual-viewport listeners are on, and they act on whichever story is mounted';
STORY_STAYS.PATHS = 'the app\'s own step lists, the same for everyone; a moment rewrites only its own empty slot (PATHS.moment = [])';

const CHANGES = /^(push|pop|shift|unshift|splice|sort|reverse|fill|set|add|delete|clear)$/;
/* Every changed top-level name of a page: { name: { line, cleared } }. */
function read(html) {
  const trees = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => !/\bsrc\s*=|ld\+json/i.test(m[1]))
    .map((m) => ({ above: html.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length - 1, tree: acorn.parse(m[2], { ecmaVersion: 'latest', locations: true }) }));
  return scan(trees, (x) => x.type === 'AssignmentExpression' && x.left.type === 'MemberExpression' && x.left.property.name === 'cubbyEmptyPage' && x.right);
}
/* The story's own closure: the body of the (function () { ... })() that wraps the file, and its forget(). */
function readStory(js) {
  const tree = acorn.parse(js, { ecmaVersion: 'latest', locations: true });
  const wrap = tree.body.find((d) => d.type === 'ExpressionStatement' && d.expression.type === 'CallExpression' && /Function/.test(d.expression.callee.type));
  if (!wrap) return { found: new Map(), cleared: new Set(), clears: 0 };
  return scan([{ above: 0, tree: wrap.expression.callee.body }], (x) => x.type === 'Property' && !x.computed && x.key.name === 'forget' && /Function/.test(x.value.type) && x.value);
}
function scan(trees, emptier) {
  const found = new Map(), cleared = new Set();
  let clears = 0;
  const names = (p, out) => {
    if (!p) return out;
    if (p.type === 'Identifier') out.push(p.name);
    else if (p.type === 'ObjectPattern') p.properties.forEach((x) => names(x.value || x.argument, out));
    else if (p.type === 'ArrayPattern') p.elements.forEach((x) => names(x, out));
    else if (p.type === 'AssignmentPattern') names(p.left, out);
    else if (p.type === 'RestElement') names(p.argument, out);
    return out;
  };
  const top = new Map();
  for (const { above, tree } of trees) for (const d of tree.body) if (d.type === 'VariableDeclaration') for (const v of d.declarations) names(v.id, []).forEach((n) => top.set(n, d.loc.start.line + above));
  const isFn = (x) => /Function/.test(x.type);
  // The names a function (or a block) makes its own, so that a local `s` is not taken for a page-wide one.
  const own = (fn) => {
    const out = new Set(); fn.params.forEach((p) => names(p, []).forEach((n) => out.add(n))); if (fn.type === 'FunctionExpression' && fn.id) out.add(fn.id.name);
    const walk = (x) => { if (!x || typeof x !== 'object') return; if (Array.isArray(x)) return x.forEach(walk);
      if (x.type === 'VariableDeclaration') x.declarations.forEach((v) => names(v.id, []).forEach((n) => out.add(n)));
      if (x.type === 'FunctionDeclaration') out.add(x.id.name);
      if (x.type === 'CatchClause') names(x.param, []).forEach((n) => out.add(n));
      if (x.type && isFn(x)) return;
      for (const k of Object.keys(x)) if (k !== 'loc') walk(x[k]); };
    walk(fn.body); return out;
  };
  for (const { above, tree } of trees) {
    const hit = (target, scopes, line, whole) => {
      let t = target; const via = [];
      while (t && t.type === 'MemberExpression') { via.unshift(t.computed ? '' : t.property.name); t = t.object; }
      if (!t || t.type !== 'Identifier' || scopes.some((s) => s.has(t.name))) return;
      const name = top.has(t.name) ? t.name : t.name === 'window' && /^_/.test(via[0] || '') ? 'window.' + via[0] : '';
      if (!name) return;
      if (scopes.empties && whole && (name === t.name ? !via.length : via.length === 1)) cleared.add(name);
      if (!found.has(name)) found.set(name, name === t.name ? top.get(name) : line + above);
    };
    const walk = (x, scopes) => {
      if (!x || typeof x !== 'object') return;
      if (Array.isArray(x)) { x.forEach((y) => walk(y, scopes)); return; }
      if (x.type === 'AssignmentExpression') {
        const line = x.loc.start.line;
        if (/Pattern$/.test(x.left.type)) names(x.left, []).forEach((n) => hit({ type: 'Identifier', name: n }, scopes, line, true)); else hit(x.left, scopes, line, x.operator === '=');
      }
      const em = emptier(x);
      if (em) { clears++; const s = scopes.concat([own(em)]); s.empties = true; walk(em.body, s); return; }
      if (x.type === 'UpdateExpression') hit(x.argument, scopes, x.loc.start.line);
      if (x.type === 'UnaryExpression' && x.operator === 'delete') hit(x.argument, scopes, x.loc.start.line);
      if (x.type === 'CallExpression' && x.callee.type === 'MemberExpression' && !x.callee.computed && CHANGES.test(x.callee.property.name)) hit(x.callee.object, scopes, x.loc.start.line);
      let inner = scopes;
      if (x.type && isFn(x)) { inner = scopes.concat([own(x)]); inner.empties = false; }
      for (const k of Object.keys(x)) if (k !== 'loc') walk(x[k], inner);
    };
    const s0 = []; s0.empties = false; walk(tree.body, s0);
  }
  return { found, cleared, clears };
}
/* What is wrong with a page: [] when every changed name is cleared or has its reason. */
function judge(html, list, story) {
  const { found, cleared, clears } = story ? readStory(html) : read(html), bad = [];
  const where = story ? 'obStory.forget() in app/onboard-story.js' : 'cubbyEmptyPage';
  if (clears !== 1) bad.push(where + ' is written ' + clears + ' times, so what it clears cannot be read');
  for (const [n, line] of found) if (!cleared.has(n) && !list[n]) bad.push(n + ' (line ' + line + ') is kept for the next person: clear it in ' + where + ', or put it on the list here with the reason');
  for (const n of Object.keys(list)) { if (!found.has(n)) bad.push(n + ' is on the list, but the page has no such variable any more'); else if (cleared.has(n)) bad.push(n + ' is cleared and on the list: one of the two'); }
  return { bad, found, cleared };
}

/* cubbyEmptyPage must hand the story its forget(): the story's names are cleared only if it is called. */
function callsForget(html) {
  const m = html.match(/window\.cubbyEmptyPage=function\(\)\{([\s\S]*?)\n\};/);
  return !!m && /\bobStory\.forget\(\)/.test(m[1]);
}
const html = fs.readFileSync(PAGE, 'utf8'), story = fs.readFileSync(STORY, 'utf8'), args = process.argv.slice(2);
if (args.includes('--list')) { const r = judge(html, STAYS); for (const [n, l] of [...r.found].sort((a, b) => a[1] - b[1])) console.log(String(l).padStart(6), n, r.cleared.has(n) ? '(cleared)' : ''); process.exit(0); }

let fails = 0;
const ok = (n, c, x) => { if (!c) fails++; console.log((c ? '  ok   ' : '  FAIL ') + n + (c || x === undefined ? '' : '  ' + JSON.stringify(x).slice(0, 400))); };
if (!args.includes('--self-test')) {
  const r = judge(html, STAYS);
  ok('the page was read: ' + r.found.size + ' names it changes, ' + r.cleared.size + ' of them cleared when someone leaves', r.found.size > 100 && r.cleared.size > 8);
  r.bad.forEach((b) => ok(b, false));
  if (!r.bad.length) ok('each of the others is on the list with its reason', true);
  const q = judge(story, STORY_STAYS, true);
  ok('app/onboard-story.js was read: ' + q.found.size + ' names its closure changes, ' + q.cleared.size + ' of them cleared in forget()', q.found.size >= 3 && q.cleared.size >= 3);
  q.bad.forEach((b) => ok(b, false));
  if (!q.bad.length) ok('each of its others is on its list with its reason', true);
  ok('cubbyEmptyPage calls obStory.forget()', callsForget(html));
} else {
  const last = html.lastIndexOf('<script>') + 8, add = (js) => html.slice(0, last) + '\n' + js + '\n' + html.slice(last);
  const says = (page, list, re) => judge(page, list).bad.filter((b) => re.test(b)).length;
  ok('(the page as it is has nothing against it)', !judge(html, STAYS).bad.length, judge(html, STAYS).bad);
  ok('a made-up draft that is assigned turns it red', says(add('let madeUpDraft=null; function madeUp(){ madeUpDraft={note:""}; }'), STAYS, /^madeUpDraft /) === 1);
  ok('one that is only changed in place too', says(add('const madeUpList=[]; function madeUp(x){ madeUpList.push(x); }'), STAYS, /^madeUpList /) === 1);
  ok('and one set on the window', says(add('function madeUp(x){ window._madeUp=x; }'), STAYS, /^window\._madeUp /) === 1);
  ok('one that is never changed does not', says(add('const madeUpWords=["a"]; function madeUp(){ return madeUpWords[0]; }'), STAYS, /madeUp/) === 0);
  ok('nor a local of the same kind', says(add('function madeUp(){ let kickDraft=1; kickDraft=2; return kickDraft; }'), STAYS, /kickDraft/) === 0);
  const lost = html.replace('photoEditor=null; prepState=null; kickSession=null;', 'prepState=null; kickSession=null;');
  ok('a clearing line that goes missing turns it red', lost !== html && says(lost, STAYS, /^photoEditor /) === 1);
  ok('a reason for something that is gone does too', says(html, Object.assign({ goneDraft: 'x' }, STAYS), /^goneDraft /) === 1);
  const told = (js, list, re) => judge(js, list, true).bad.filter((b) => re.test(b)).length;
  ok('(the story as it is has nothing against it)', !judge(story, STORY_STAYS, true).bad.length, judge(story, STORY_STAYS, true).bad);
  const madeUp = story.replace('var ctx = null, root = null, busy = false;', 'var ctx = null, root = null, busy = false, madeUpName = \'\';\n  function madeUpType(v) { madeUpName = v; }');
  ok('a made-up name in the story, kept past forget(), turns it red', madeUp !== story && told(madeUp, STORY_STAYS, /^madeUpName /) === 1);
  const noRoot = story.replace("    forget: function () {\n      ctx = null; busy = false;\n      var r = root; root = null;", "    forget: function () {\n      ctx = null; busy = false;\n      var r = root;");
  ok('forget() that no longer clears root turns it red', noRoot !== story && told(noRoot, STORY_STAYS, /^root /) === 1);
  const noForget = story.replace(/    forget: function \(\) \{[\s\S]*?\n    \},\n/, '');
  ok('and a story with no forget() at all', noForget !== story && told(noForget, STORY_STAYS, /written 0 times/) === 1);
  const unCalled = html.replace('try{ if(window.obStory) window.obStory.forget(); }catch(e){}', '');
  ok('cubbyEmptyPage that stops calling forget() turns it red', unCalled !== html && callsForget(html) && !callsForget(unCalled));
}
console.log('LEFT-ON-PAGE: ' + (fails ? 'FAIL' : 'PASS')); process.exit(fails ? 1 : 0);
