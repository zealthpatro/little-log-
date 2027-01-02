/* What the page still remembers when someone leaves.
 *
 * Signing out does not reload the page, so a top-level variable keeps its value for whoever signs in next.
 * cubbyEmptyPage (app/index.html) clears the ones a screen goes on with. This finds every top-level variable the
 * page changes as it runs, and every window._name it sets, and asks of each: is it cleared there, or is it on the
 * list below with the reason it need not be? A new one is neither, and turns this red until someone has decided.
 *
 * Where the line is: only names that are written again after their declaration (assigned, counted up, or changed in
 * place, as with push, delete or x.y=). A const that is never changed holds the app's own words and numbers, not hers.
 * What it cannot see: whether a reason on the list is still true, and an answer that comes late (stillHere, or the file's
 * own guard). test/signout-page-emulator.test.js sections W and X ask the page itself.
 *
 * Every other file the page loads (app/*.js) is read the same way. Each keeps its names inside its own closure, out of
 * the page's sight, so it clears them in its own forget(), which cubbyEmptyPage calls, or has them on FILES with the
 * reason. app/store-firebase.js has its own way out: teardown and what it calls. A new file is read from its first day.
 *
 * app/onboard-story.js is where that bites: v542's sweep took #obStory off the page while its run (ctx, root, busy) lived
 * on, so the next person's start() mounted nothing. test/onboard-story-emulator.test.js section G asks the page itself.
 *
 * The page has closures of its own too, run once as it loads (the splash, the swipe between days, the sheet's pull).
 * cubbyEmptyPage cannot reach into one, so what one changes must be on CLOSED with the reason, or move out of it.
 *
 *   node tools/left_on_page_check.js               (tools/gates.js: left-on-page)
 *   node tools/left_on_page_check.js --self-test   stages a made-up draft, a lost clearing line, a stale reason, an uncalled forget() and a closure of the page's own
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
const APP = path.dirname(PAGE);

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

/* The page's own closures: { name: why it may stay }. */
const CLOSED = {};
const closed = (why, names) => names.trim().split(/\s+/).forEach((n) => { CLOSED[n] = why; });
closed('the splash: the app\'s own picture, words and steps, the same for everyone', 'native geo geoWait reduce S line want wantN po gotN stepN stripT asked prog sp mo gone failed words');
closed('the opening screen\'s quote: lines from books and Cubby\'s own, about nobody', 'was r turned Q');
/* The splash's two scripts hold the same two things under one name: its element and its line. A third holder is red. */
const SHARED = ['sp', 'line'];
closed('about the phone: whether this page was opened from the iPhone app', 'mark named kept d');
closed('where a finger is, while it is on the screen', 'active x0 y0 dragging armed startY curY');

/* The other files: { file: { name: why it may stay } }. */
const FILES = {};
const stays = (file, why, names) => names.trim().split(/\s+/).forEach((n) => { (FILES[file] = FILES[file] || {})[n] = why; });
stays('cubby-extras.js', 'the app\'s own art and styles, the same for everyone', 'ADULT_ART ART_SET st');
stays('cubby-extras.js', 'kept under an account id: whose bear is being given just now', 'claiming');
stays('landing.js', 'the sign-in screen\'s own styles and its moving words', 'st acTimer');
stays('teach-ui.js', 'the app\'s own words for each hint, the same for everyone', '_labelMap _akaList');
stays('onboard-story.js', 'about the phone\'s screen and width (the page height with no keyboard at this width), not a person', 'kbFull kbW');
stays('onboard-story.js', 'about the phone\'s keyboard, not a person: whether the visual-viewport listeners are on, and they act on whichever story is mounted', 'kbWatching');
stays('onboard-story.js', 'the app\'s own step lists, the same for everyone; a moment rewrites only its own empty slot (PATHS.moment = [])', 'PATHS');
stays('voice-log.js', 'the parser, handed out once for the tests', 'window.__parseVoice');
stays('firebase-init.js', 'Firebase\'s own sign-in object', 'auth');
stays('native-bridge.js', 'about the phone and the app it runs in, not about a person', 'window._dlRan window.__cubbyHasWidgets window.__cubbyWidgetBinary window.__cubbyNative window.__cubbyPushToken');
stays('cubby-track.js', 'which account it counts for, changed with every sign-in, when the token of the one before goes', 'curUid token tokenUid authSeen');
stays('cubby-track.js', 'the counting of this visit to the page, no names and no entries in it', 'ls appVersion visit lastScreen timer sending firstFrom visitAt lastInput coldUsed painted');
const STORE = 'store-firebase.js';
stays(STORE, 'Firebase\'s own objects, and the sign-in screen\'s styles, timers and words', 'auth st _statusRot _signInTimer signInNote');
stays(STORE, 'kept under an account, an address, a family or an entry id, so it answers only for that one', '_signinTries rawDocId deletionReached inviteGone inviteCancelled inviteSeq quietAt recordGen pregHeardFor pregFor pregOthers deferFor deferTimer lastHhSig');
stays(STORE, 'started afresh when the next family is attached', 'histTry histAt histOut legacyBlobPresent pregAskedAt pregWaits preconDenied');
stays(STORE, 'set anew each time its own screen opens, and put back when that screen goes', 'inviteMismatchShown familyMode');
stays(STORE, 'true only while one step runs, and put back at its end', 'applyingRemote ownerLinksTidyBusy lostPremise relistenHold deletingAccount beatTimer');
stays(STORE, 'put back when the note that she is no longer in the family is closed, by any way of signing out', 'accessLostShown');
stays(STORE, 'about this phone\'s visit, not about a person: counts that only rise, when it last asked, whether the page was put away', 'hhBootSeq askTurn hhSeen memberCheckAt outboxSaved');
stays(STORE, 'set to nobody by teardown through householdSeen(\'\')', 'window.__cubbyHouseholdSeen');
/* Workers are not the page: nobody signs in there. */
const WORKERS = ['sw.js', 'firebase-messaging-sw.js'];
const STORE_LEAVES = ['teardown', 'leaveFamily', 'dropFamilyFromMemory', 'cancelRelisten'];

const CHANGES = /^(push|pop|shift|unshift|splice|sort|reverse|fill|set|add|delete|clear)$/;
const treesOf = (html) => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => !/\bsrc\s*=|ld\+json/i.test(m[1]))
    .map((m) => ({ above: html.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length - 1, tree: acorn.parse(m[2], { ecmaVersion: 'latest', locations: true }) }));
/* Every changed top-level name of a page: { name: { line, cleared } }. */
function read(html) {
  return scan(treesOf(html), (x) => x.type === 'AssignmentExpression' && x.left.type === 'MemberExpression' && x.left.property.name === 'cubbyEmptyPage' && x.right);
}
/* The page's own closures: every function called on the spot as a script loads, outside any other function. */
function readClosures(html) {
  const found = new Map(), twice = []; let n = 0;
  const isFn = (x) => !!x && /Function/.test(x.type);
  const look = (x, above) => { if (!x || typeof x !== 'object') return; if (Array.isArray(x)) return x.forEach((y) => look(y, above));
    const c = x.type === 'CallExpression' && (x.callee.type === 'MemberExpression' && isFn(x.callee.object) ? x.callee.object : x.callee);
    if (isFn(c) && c.body.body) { n++; scan([{ above, tree: c.body }], () => false).found.forEach((l, k) => { if (/^window\./.test(k)) return; if (found.has(k)) twice.push(k); found.set(k, l); }); return look(x.arguments, above); }
    if (isFn(x)) return;
    for (const k of Object.keys(x)) if (k !== 'loc') look(x[k], above); };
  treesOf(html).forEach((t) => look(t.tree.body, t.above));
  return { found, twice, n };
}
function judgeClosures(html, list) {
  const { found, twice, n } = readClosures(html), spare = new Set(SHARED), bad = twice.filter((k) => !spare.delete(k)).map((k) => k + ' is kept by two closures of the page: give one another name, so that each has its own reason');
  for (const [k, l] of found) if (!list[k]) bad.push(k + ' (line ' + l + ') is kept by a closure of the page, where cubbyEmptyPage cannot reach it: move it out and clear it, or put it on CLOSED with the reason');
  for (const k of Object.keys(list)) if (!found.has(k)) bad.push(k + ' is on CLOSED, but no closure of the page keeps it any more');
  return { bad, found, n };
}
/* A file's own names: those of the file itself and of the (function () { ... })() around it, cleared in its forget(). */
function readFile(js, leaves) {
  const tree = acorn.parse(js, { ecmaVersion: 'latest', locations: true }), bodies = [tree];
  for (const d of tree.body) { let e = d.type === 'ExpressionStatement' && d.expression; if (e && e.type === 'UnaryExpression') e = e.argument;
    if (e && e.type === 'CallExpression') [e.callee.type === 'MemberExpression' ? e.callee.object : e.callee, ...e.arguments].forEach((f) => { if (/Function/.test(f.type) && f.body.body) bodies.push(f.body); }); }
  const fns = new Map(); bodies.forEach((b) => b.body.forEach((d) => { if (d.type === 'FunctionDeclaration') fns.set(d.id.name, d); }));
  // forget: function () {...}, or forget: close, which names one of the file's own.
  let named = leaves || [];
  const look = (x) => { if (!x || typeof x !== 'object') return; if (Array.isArray(x)) return x.forEach(look);
    if (!leaves && x.type === 'Property' && !x.computed && x.key.name === 'forget' && x.value.type === 'Identifier') named = [x.value.name];
    for (const k of Object.keys(x)) if (k !== 'loc') look(x[k]); };
  look(tree);
  const emptier = (x) => (x.type === 'FunctionDeclaration' && named.includes(x.id.name) && fns.get(x.id.name) === x && x) || (!leaves && x.type === 'Property' && !x.computed && x.key.name === 'forget' && /Function/.test(x.value.type) && x.value);
  const out = { found: new Map(), cleared: new Set(), clears: 0 };
  // The file's own body is read without the closures in it, which are read by themselves.
  const inner = new Set(bodies.slice(1));
  bodies.forEach((b, i) => { const r = scan([{ above: 0, tree: i ? b : { body: tree.body.filter((d) => !JSON.stringify(d, (k, v) => (inner.has(v) ? '<own>' : k === 'loc' ? undefined : typeof v === 'bigint' ? String(v) : v)).includes('<own>')) } }], emptier);
    r.found.forEach((l, n) => out.found.set(n, l)); r.cleared.forEach((n) => out.cleared.add(n)); out.clears += r.clears; });
  return out;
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
/* What is wrong with a page or a file: [] when every changed name is cleared or has its reason. */
function judge(text, list, file) {
  const own = file === STORE, { found, cleared, clears } = file ? readFile(text, own ? STORE_LEAVES : null) : read(text), bad = [];
  const where = own ? 'teardown' : file ? 'its forget()' : 'cubbyEmptyPage', at = file ? 'app/' + file + ': ' : '';
  if (own ? clears !== STORE_LEAVES.length : file ? clears > 1 : clears !== 1) bad.push(at + where + ' is written ' + clears + ' times, so what it clears cannot be read');
  for (const [n, line] of found) if (!cleared.has(n) && !list[n]) bad.push(at + n + ' (line ' + line + ') is kept for the next person: clear it in ' + where + ', or put it on the list here with the reason');
  for (const n of Object.keys(list)) { if (!found.has(n)) bad.push(at + n + ' is on the list, but there is no such variable any more'); else if (cleared.has(n)) bad.push(at + n + ' is cleared and on the list: one of the two'); }
  return { bad, found, cleared, clears };
}
/* What the page calls a file's forget() by: window.X = { forget: ... }, or var a = { forget: ... } and window.X = a. */
const reachedBy = (js) => [...js.matchAll(/(window\.|var )(\w+) = \{(?:(?!\n  \};?\n)[\s\S])*?\bforget:/g)].map((x) => (x[1] === 'var ' ? (js.match(new RegExp('window\\.(\\w+) = ' + x[2] + ';')) || [])[1] : x[2])).filter(Boolean);
/* A forget() nobody calls clears nothing: cubbyEmptyPage calls the forget() of every file that has one. */
function uncalled(page, file, js) {
  const m = page.match(/window\.cubbyEmptyPage=function\(\)\{([\s\S]*?)\n\};/);
  const by = reachedBy(js);
  if (!by.length) return ['app/' + file + ': its forget() is on nothing the page can call'];
  return by.filter((o) => !m || m[1].indexOf('window.' + o + '.forget()') < 0).map((o) => 'app/' + file + ': cubbyEmptyPage does not call ' + o + '.forget()');
}
const html = fs.readFileSync(PAGE, 'utf8'), args = process.argv.slice(2);
const files = {}; fs.readdirSync(APP).filter((f) => f.endsWith('.js') && !WORKERS.includes(f)).forEach((f) => { files[f] = fs.readFileSync(path.join(APP, f), 'utf8'); });
const judgeFile = (f, js, page) => { const r = judge(js, FILES[f] || {}, f); if (f !== STORE && r.clears) r.bad.push(...uncalled(page || html, f, js)); return r; };
if (args.includes('--list')) {
  const say = (r, at) => { for (const [n, l] of [...r.found].sort((a, b) => a[1] - b[1])) console.log((at + String(l)).padStart(26), n, r.cleared.has(n) ? '(cleared)' : ''); };
  say(judge(html, STAYS), ''); Object.keys(files).forEach((f) => say(judgeFile(f, files[f]), f + ':')); process.exit(0);
}

let fails = 0;
const ok = (n, c, x) => { if (!c) fails++; console.log((c ? '  ok   ' : '  FAIL ') + n + (c || x === undefined ? '' : '  ' + JSON.stringify(x).slice(0, 400))); };
if (!args.includes('--self-test')) {
  const r = judge(html, STAYS);
  ok('the page was read: ' + r.found.size + ' names it changes, ' + r.cleared.size + ' of them cleared when someone leaves', r.found.size > 100 && r.cleared.size > 8);
  r.bad.forEach((b) => ok(b, false));
  if (!r.bad.length) ok('each of the others is on the list with its reason', true);
  const c = judgeClosures(html, CLOSED);
  ok('the page\'s own ' + c.n + ' closures were read: ' + c.found.size + ' names they change', c.n > 5 && c.found.size > 6);
  c.bad.forEach((b) => ok(b, false));
  if (!c.bad.length) ok('each of those is on its list with its reason', true);
  const all = Object.keys(files).map((f) => judgeFile(f, files[f])), sum = (k) => all.reduce((n, x) => n + x[k].size, 0), bad = [].concat(...all.map((x) => x.bad));
  ok('the ' + all.length + ' other files were read: ' + sum('found') + ' names they change, ' + sum('cleared') + ' of them cleared when someone leaves', all.length > 15 && sum('found') > 100 && sum('cleared') > 60);
  Object.keys(FILES).filter((f) => !files[f]).forEach((f) => bad.push('app/' + f + ' is on the list, but there is no such file any more'));
  bad.forEach((b) => ok(b, false));
  if (!bad.length) ok('each of their others is on its list with its reason, and every forget() is called', true);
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
  const shut = (page, list, re) => judgeClosures(page, list).bad.filter((b) => re.test(b)).length;
  ok('(the page\'s own closures as they are have nothing against them)', !judgeClosures(html, CLOSED).bad.length, judgeClosures(html, CLOSED).bad);
  ok('a made-up draft inside a closure of the page turns it red', shut(add('(function(){ var madeUpDraft=""; window.madeUp=function(v){ madeUpDraft=v; }; })();'), CLOSED, /^madeUpDraft /) === 1);
  ok('so does one that borrows a name with a reason', shut(add('(function(){ var active=""; window.madeUp=function(v){ active=v; }; })();'), CLOSED, /^active is kept by two/) === 1);
  ok('and a third closure holding one of the splash\'s two shared names turns it red', shut(add('(function(){ var line=""; window.madeUp=function(v){ line=v; }; })();'), CLOSED, /^line is kept by two/) === 1);
  ok('and a reason for something no closure keeps', shut(html, Object.assign({ goneDraft: 'x' }, CLOSED), /^goneDraft /) === 1);
  const told = (f, js, re, page) => judgeFile(f, js, page).bad.filter((b) => re.test(b)).length;
  const cut = (f, a, b) => { const t = files[f].replace(a, b); return t === files[f] ? '' : t; };
  const against = [].concat(...Object.keys(files).map((f) => judgeFile(f, files[f]).bad));
  ok('(the other files as they are have nothing against them)', !against.length, against);
  ok('a made-up name in a file, kept past its forget(), turns it red', told('voice-log.js', cut('voice-log.js', '  var _rec = null;\n', '  var _rec = null, madeUpWords = \'\';\n  function madeUpSay(v) { madeUpWords = v; }\n'), /madeUpWords /) === 1);
  ok('so does one in a file that has no forget()', told('rhythm.js', files['rhythm.js'] + '\n(function () { var madeUp = null; window.madeUpSet = function (v) { madeUp = v; }; })();\n', /madeUp /) === 1);
  ok('a new file is read too', told('made-up.js', '(function () { var hers = null; window.madeUp = { open: function (x) { hers = x; } }; })();', /hers /) === 1);
  ok('a forget() that no longer clears what was said turns it red', told('voice-log.js', cut('voice-log.js', 'var r = _rec; _rec = null; vs = null;', 'var r = _rec; _rec = null;'), /: vs /) === 1);
  ok('so does the store, when its way out leaves something', told(STORE, cut(STORE, /    signedInAs = '';\n/, ''), /signedInAs /) === 1);
  Object.keys(files).filter((f) => f !== STORE && judgeFile(f, files[f]).clears).forEach((f) => {
    const o = reachedBy(files[f])[0], page = html.replace('window.' + o + '.forget();', '');
    ok('and a page that stops calling ' + o + '.forget()', page !== html && told(f, files[f], /does not call/, page) === 1);
  });
}
console.log('LEFT-ON-PAGE: ' + (fails ? 'FAIL' : 'PASS')); process.exit(fails ? 1 : 0);
