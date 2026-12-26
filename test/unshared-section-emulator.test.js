/* A section that is no longer shared goes from the screen, and stays gone (T133).
 *
 * Pat and Sam are in Mia's family and she has shared her pregnancy, her health and her photos with both. Pat's screen is
 * read at every frame from the first one on, with the server's answers held back 60, 200 and 1000 ms, and with no signal.
 * Sam may see all of it throughout: the same reader, on the same record, has to find everything there.
 *
 *   stop, closed, loss   all of it: no longer shared, or closed (with and without the quiet screen)
 *   health               her health only: her journey stays
 *   again                shared again: it is all back, also where the record is exactly as it was
 *   line                 the connection goes and comes back: heard, and nothing is drawn anew
 *   gone, error          a section deleted goes; an error that is not a refusal takes nothing away
 *   next                 another account signs in on the same phone: it starts with nothing
 *   own                  Mia's own phone: untouched, her own screen from the first frame
 *   first, tabs          until the server has answered, a family with nothing to show says it waits; in a second tab too
 *
 *   node test/unshared-section-emulator.test.js [--self-test]    (tools/gates.js: unshared-section-emu, -mut1 to -mut3)
 *   ONLY=stop,health  HELD=60,200,1000,none  MUT=words of one broken copy  STORE_FROM=/path/to/store-firebase.js
 * --self-test: each broken copy of the store or the page has to turn its own row red. --part=1/3: every third of them.
 * The REAL page, store, library and rules, on the Firestore + Auth emulators.
 */
'use strict';
const fs = require('fs'), os = require('os'), net = require('net'), path = require('path');
const { execFileSync, spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const P = (n, d) => Number(process.env[n]) || d;
const FS_PORT = P('FS_PORT', 27811), AUTH_PORT = P('AUTH_PORT', 27812), WEB_PORT = P('WEB_PORT', 27813), HUB_PORT = P('HUB_PORT', 27814), LOG_PORT = P('LOG_PORT', 27815), WS_PORT = P('WS_PORT', 27816), LATE_PORT = P('LATE_PORT', 27817);
const EXEC_PROJECT = 'demo-cubby-unshared', PAGE_PROJECT = 'little-log-a9caa'; // the page's own id; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-refused', DAY = 86400000;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const SELF_TEST = process.argv.includes('--self-test');

/* One per line of the cure: [what, the cases to run, a row that must go red, edits]. */
const HEALTH_NO = "          maySee(uidNow, hid, owner, cat, false); sectionGone(owner, cat);\n";
const MUTANTS = [
  ['a refused section is left standing', ['health'], 'health: while his Cubby is open', [[HEALTH_NO, "          maySee(uidNow, hid, owner, cat, false);\n"]]],
  ['a refused section is not remembered', ['health'], 'nothing of it is a tap away', [[HEALTH_NO, "          sectionGone(owner, cat);\n"]]],
  ['any error takes her readings away', ['error'], 'error: her readings stay', [["          if (!e || e.code !== 'permission-denied') return;\n", '']]],
  // Deleted, a record is refused to everyone but its owner: the rules read its own list. The server's "not there" was counted 0 times and the
  // refusal once, for her health and for her journey, so a break of the "not there" line alone turns nothing red. These two break both.
  ['a deleted section is left standing', ['gone'], 'gone: her readings go', [['          if (!doc.exists) { sectionGone(owner, cat); return; }\n', '          if (!doc.exists) return;\n'], [HEALTH_NO, "          maySee(uidNow, hid, owner, cat, false);\n"]]],
  ['a journey taken back is left standing', ['stop', 'closed'], ['stop: while his Cubby is open, it goes', 'closed: while his Cubby is open, it goes'], [['      if (!doc.exists) { if (pregOwner === m) { pregOwner = null; clearPregJourneyState(); if (booted) rerender(); } return; }\n', '      if (!doc.exists) return;\n'], ['      if (pregOwner === m) { pregOwner = null; clearPregJourneyState(); if (booted) rerender(); }\n    });', '    });']]],
  ['the saved copy needs no yes', ['stop'], 'nothing of it is a tap away', [['!maySee(q.me, q.hid, q.m, q.part))', 'false)']]],
  ['a refused journey is not remembered', ['stop'], 'nothing of it is a tap away', [["{ maySee(q.me, q.hid, m, 'journey', false); answered('refused'); }", "{ answered('refused'); }"]]],
  ['a refused journey leaves the yes to her health', ['again'], 'again: her journey alone', [["    else if (part === 'journey') delete all[at];", "    else if (false) delete all[at];"]]],
  ['a section allowed again is not heard', ['again'], 'again: he hears her readings again, in time', [['{ includeMetadataChanges: !maySee(uidNow, hid, owner, cat) }', '{ includeMetadataChanges: false }']]],
  ['a journey allowed again is not heard', ['again'], 'again: he hears her journey again, in time', [["{ includeMetadataChanges: !maySee(q.me, q.hid, m, 'journey') }", '{ includeMetadataChanges: false }']]],
  ['it is drawn again for metadata alone', ['line'], 'line: and it is not drawn anew', [['    return copy !== was;\n', '    return true;\n']]],
  ['the yes stays at sign-out', ['next'], 'next: his yes goes with him', [['    if (leftUid) { try { localStorage.removeItem(MAY_SEE + leftUid); } catch (e) {} }\n', '']]],
  ['the yes is the phone\'s, not the account\'s', ['next'], 'nothing of it is a tap away', [['localStorage.getItem(MAY_SEE + me)', "localStorage.getItem(MAY_SEE)"], ['localStorage.removeItem(MAY_SEE + me); localStorage.setItem(MAY_SEE + me,', 'localStorage.removeItem(MAY_SEE); localStorage.setItem(MAY_SEE,']]],
  ['no answer yet reads as nothing here', ['first'], 'no signal: it says offline, all safe', [["  window.LL.familyWait = function () {\n", "  window.LL.familyWait = function () { return null;\n"]]],
  ['the wait shows only where there is a saved copy', ['first'], 'Nan, never told, reads exactly the same', [["    if (!hhRef || !pregWaits) return null;\n", "    if (!hhRef || !pregWaits || !Object.keys(pregOthers).some(function (m) { return pregOthers[m].hidden; })) return null;\n"], ["      if (!mayShow(doc, q)) return;\n      it.last = doc;", "      if (!mayShow(doc, q)) { if (doc.exists) it.hidden = true; if (booted) rerender(); return; }\n      it.last = doc;"]]],
  ['every joiner starts the wait again', ['first'], 'first: somebody joins and her screen does not wait again', [["    if (pregWaits) pregWaits = stillAsking();\n", ''], ["    if (!hhRef || !pregWaits) return null;\n", "    if (!hhRef || !stillAsking()) return null;\n"]]],
  ['any error ends the wait', ['error'], 'error: nobody has answered, so the card stays', [["      it.at = 'refused';\n", "      answered('refused');\n"]]],
  // Red in "tabs" and nowhere else: the listener's road has its own rows in "again".
  ['the second tab never asks', ['again', 'tabs'], 'tabs: shared, no yes on record', [["    askForKept(q, ref, function", "    (function () {})(q, ref, function"]], '', 'askForKept', 'tabs: '],
  ['the second tab never asks for her readings', ['again', 'tabs'], 'tabs: shared, no yes on record', [['        askForKept(q, base.doc(cat), show);\n', '']], '', 'askForKept', 'tabs: '],
  ['the second tab asks all day', ['tabs'], 'tabs: once refused, the second tab asks no more', [["      q.over = true;\n      it.at = 'refused';\n", "      it.at = 'refused';\n"]], '', 'askForKept'],
  // Its 1 s limit has no copy here: an older limit opens Cubby after 3.5 s anyway, so one without it would not turn red.
  ['the first screen does not wait for her own', ['own'], 'own: her own week is on her screen', [["      if (!force && !state.babies.length && pregHeardFor !== attached)", "      if (false)"]]],
  ['the wait stands above her own pregnancy', ['own'], 'own: her own week is on her screen', null, 'pregnancy'],
  ['the wait stands above her quiet screen', ['own'], 'own: her quiet screen is what she sees', null, 'quiet']
];
const WAIT_LINE = "  if(state.babies.length===0){ const w=window.LL&&window.LL.familyWait&&window.LL.familyWait(); if(w){ if(window.obStory) window.obStory.yieldToFamily(); renderFamilyWait(w); return; } }\n";
const ABOVE = { pregnancy: '  if(state.pregnancy && (viewingPreg || (!state.pregnancy.bornBabyId && state.babies.length===0))){ if(window.obStory) window.obStory.yieldToFamily(); renderPregShell(); return; }\n',
  quiet: '  if(state.babies.length===0 && myLossHolding()){ renderLossHolding(); return; }\n' };

if (!process.env.UNSHARED_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-refused-'));
  fs.copyFileSync(path.join(ROOT, 'firestore.rules'), path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({ firestore: { rules: 'firestore.rules' },
    emulators: { firestore: { port: FS_PORT, websocketPort: WS_PORT }, auth: { port: AUTH_PORT }, hub: { port: HUB_PORT }, logging: { port: LOG_PORT }, ui: { enabled: false } } }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT, '--config', path.join(scratch, 'firebase.json'), `node ${[__filename, ...process.argv.slice(2)].map((a) => JSON.stringify(a)).join(' ')}`],
      { cwd: scratch, env: Object.assign({}, process.env, { UNSHARED_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return;
}

let pass = 0, fail = 0, red = [];
const ok = (n, c, extra) => { if (c) pass++; else { fail++; red.push(n); } console.log((c ? '  ok   ' : '  FAIL ') + n + (c || extra === undefined ? '' : '  ' + JSON.stringify(extra).slice(0, 500))); return !!c; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const stop = Date.now() + ms; for (;;) { const v = await Promise.resolve(fn()).catch(() => null); if (v || Date.now() > stop) return v || null; await sleep(150); } };
const DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const IDP = `http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
const toValue = (x) => x === null || x === undefined ? { nullValue: null } : typeof x === 'string' ? { stringValue: x } : typeof x === 'boolean' ? { booleanValue: x }
  : typeof x === 'number' ? (Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x }) : Array.isArray(x) ? { arrayValue: { values: x.map(toValue) } }
    : { mapValue: { fields: Object.fromEntries(Object.entries(x).map(([k, y]) => [k, toValue(y)])) } };
const write = async (p, o, mask) => { const r = await fetch(DOCS + p + (mask ? '?updateMask.fieldPaths=' + mask : ''), { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: toValue(o).mapValue.fields }) }); if (!r.ok) throw new Error('admin write ' + r.status + ' ' + p); };
const drop = async (p) => { const r = await fetch(DOCS + p, { method: 'DELETE', headers: ADMIN }); if (!r.ok) throw new Error('admin delete ' + r.status); };

/* Bytes from the server reach the page `late.ms` later and in order (as in test/member-list-emulator.test.js). */
const late = { ms: 0, cut: false }, lines = new Set();
const proxy = net.createServer((page) => {
  if (late.cut) { page.destroy(); return; }
  lines.add(page); page.on('close', () => lines.delete(page));
  const server = net.connect(FS_PORT, '127.0.0.1'), queue = []; let timer = null, ended = false;
  const pump = () => { timer = null; while (queue.length && queue[0].at <= Date.now()) page.write(queue.shift().bytes); if (queue.length) timer = setTimeout(pump, Math.max(1, queue[0].at - Date.now())); else if (ended) page.end(); };
  server.on('data', (bytes) => { const last = queue[queue.length - 1]; queue.push({ bytes, at: Math.max(Date.now() + late.ms, last ? last.at : 0) }); if (!timer) pump(); });
  server.on('end', () => { ended = true; if (!queue.length) page.end(); });
  page.pipe(server); page.on('error', () => server.destroy()); server.on('error', () => page.destroy()); page.on('close', () => { clearTimeout(timer); server.destroy(); });
});

/* In the page, from before its first script. Once per frame: what is DRAWN (home's own text, nothing over it) and what is
   merely HELD (in memory, a tap away: the photos and the numbers are on other tabs). Only changes are kept. */
const reader = (down) => {
  if (down) Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return false; } });
  const R = window.__seen = { frames: 0, log: [], since: 0 }; let last = '';
  const over = () => {
    for (const id of ['cubbySplash', 'llAuthOv']) { const e = document.getElementById(id); if (e) { const s = getComputedStyle(e); if (s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.02) return true; } }
    return false;
  };
  const look = () => {
    R.frames++;
    const s = { drawn: '', held: '', over: false, says: '' }; let p = null, map = {};
    try { p = state.pregnancy; } catch (e) {}
    try { map = PhotoStore.map; } catch (e) {}
    const box = document.getElementById('scroll'), text = box ? box.textContent : '';
    s.drawn = [document.querySelector('.week-hero') && 'week', /Zebra scan/.test(text) && 'visit', /BP reading/.test(text) && 'health', box && box.querySelector('.moment-card img:not(.mc-fruit)') && 'photo'].filter(Boolean).join('+');
    s.held = [p && 'week', p && (p.appts || []).some((a) => a.title === 'Zebra scan') && 'visit', p && (p.bp || []).some((b) => b.sys === 141) && 'health', map['ph-zebra'] && 'photo'].filter(Boolean).join('+');
    s.over = over();
    const whole = (document.getElementById('app') || {}).textContent || ''; // what his screen says where nothing is shown
    s.says = /Take all the time you need/.test(whole) ? 'quiet screen' : /Nothing for you to set up/.test(whole) ? 'nothing here' : /We.re expecting/.test(whole) && !p ? 'first questions' : /still here, safe/.test(whole) ? 'offline, all safe' : /Checking your Cubby/.test(whole) ? 'checking' : /Cubby needs a moment/.test(whole) ? 'needs a moment' : '';
    const key = JSON.stringify(s);
    if (key !== last) { last = key; R.log.push(Object.assign({ t: Math.round(performance.now()) }, s)); }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};

(async () => {
  const version = (/little-log-v\d+/.exec(fs.readFileSync(path.join(ROOT, 'app', 'sw.js'), 'utf8')) || ['?'])[0];
  console.log('\na section that is no longer shared (' + version + '); real client, real rules\n');
  await new Promise((r) => proxy.listen(LATE_PORT, r));
  const serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serve.kill(); } catch (e) {} });
  const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
  if (!ok('(the server serves THIS tree)', await until(async () => (await (await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`)).text()) === STORE, 10000))) process.exit(1);
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core')).launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 120000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const url = `http://localhost:${WEB_PORT}/app/?fsemu=${LATE_PORT}&authemu=${AUTH_PORT}`;
  let seq = 0, store = process.env.STORE_FROM ? fs.readFileSync(process.env.STORE_FROM, 'utf8') : null, html = null;
  // Keeps every error callback of a one-record listener, so a row can hand one an error that is not a refusal, and counts its answers.
  const ERRS = `;(function () { var P = firebase.firestore.DocumentReference.prototype, on = P.onSnapshot; window.__errs = [];
    P.onSnapshot = function () { var it = { path: this.path, dead: false, saved: 0, server: 0 }, n = 0; // dead: as after an error, it never speaks again
      var a = [].map.call(arguments, function (x) { if (typeof x !== 'function') return x; if (n++) it.err = x; return function (d) { if (it.dead) return; if (d && d.metadata) it[d.metadata.fromCache ? 'saved' : 'server']++; return x.apply(this, arguments); }; });
      window.__errs.push(it); return on.apply(this, a); }; })();`;

  const open = async (ctx, down, errs) => {
    const page = await ctx.newPage();
    await page.setBypassServiceWorker(true);
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.evaluateOnNewDocument(reader, !!down);
    if (down || store || html || errs) {
      const js = (body) => ({ status: 200, contentType: 'application/javascript', body });
      const sdk = errs && fs.readFileSync(path.join(ROOT, 'app/vendor/firebase/10.12.2/firebase-firestore-compat.js'), 'utf8');
      await page.setRequestInterception(true);
      page.on('request', (rq) => {
        const u = rq.url();
        if (down && new RegExp(':(' + LATE_PORT + '|' + AUTH_PORT + ')/').test(u)) rq.abort('internetdisconnected');
        else if (store && /\/app\/store-firebase\.js(\?|$)/.test(u)) rq.respond(js(store + '\n;window.__storeCopy = "given";'));
        else if (html && rq.isNavigationRequest() && /\/app\/\?/.test(u)) rq.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
        else if (errs && /firebase-firestore-compat\.js(\?|$)/.test(u)) rq.respond(js(sdk + '\n' + ERRS));
        else rq.continue();
      });
    }
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.bringToFront();
    if (html && !(await page.evaluate(() => window.__pageCopy === 'given'))) throw new Error('this tab runs the wrong page');
    if (store) await page.waitForFunction(() => window.__storeCopy === 'given', { timeout: 20000 }); // or the row grades another store
    return page;
  };
  const booted = (page) => page.waitForFunction(() => { try { return !!(window.LL && window.LL.householdId && state && !document.getElementById('llAuthOv')); } catch (e) { return false; } }, { timeout: 30000 }).then(() => true, () => false);
  const now = (page) => page.evaluate(() => { const l = window.__seen.log; return l[l.length - 1] || {}; });
  const ALL = 'week+visit+health+photo';

  const family = async () => {
    const k = ++seq, HH = 'RF' + k, H = 'households/' + HH, F = { H, HH, mia: 'u-mia' + k };
    for (const n of ['pat', 'sam', 'nan', 'mia']) {
      F[n] = 'u-' + n + k;
      const r = await fetch(IDP + `projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`, { method: 'POST', headers: ADMIN, body: JSON.stringify({ localId: F[n], email: F[n] + '@refused.test', password: PW, emailVerified: true }) });
      if (!r.ok) throw new Error('no emulator account ' + r.status);
      await write('users/' + F[n], { householdId: HH });
    }
    F.save = async (extra, app) => {
      const roles = Object.assign({ [F.mia]: 'owner', [F.pat]: F.role || 'caregiver', [F.sam]: 'caregiver', [F.nan]: 'caregiver' }, extra), info = {};
      Object.keys(roles).forEach((u) => { info[u] = { name: u.replace(/^u-|\d+$/g, ''), role: roles[u], relationship: u === F.mia ? 'Mama Bear' : 'Papa Bear', setupDone: true }; });
      await write(H, { ownerId: F.mia, members: roles, memberInfo: info, app: Object.assign({ babies: [] }, app) });
    };
    F.journey = H + '/pregnancy/' + F.mia; F.cat = (c) => H + '/mhealth/' + F.mia + '/cat/' + c; F.photo = F.journey + '/photos/ph-zebra';
    F.share = async (journey, health) => { await write(F.journey, { sharedWith: journey }, 'sharedWith'); for (const c of ['health', 'conditions']) await write(F.cat(c), { sharedWith: health }, 'sharedWith'); };
    await F.save();
    const both = [F.pat, F.sam], t = Date.now();
    await write(F.journey, { ownerUid: F.mia, sharedWith: both, data: { id: 'p-z', ownerUid: F.mia, stage: 'expecting', createdAt: t - 60 * DAY, dueDate: t + 112 * DAY, lmp: t - 168 * DAY, cycleLen: 28, precon: [], kicks: [],
      appts: [{ id: 'ap-z', week: 26, title: 'Zebra scan' }], moments: [{ id: 'mo-z', photoId: 'ph-zebra', week: 20, note: '', at: t - 20 * DAY }] } });
    await write(F.cat('health'), { ownerUid: F.mia, category: 'health', sharedWith: both, data: { bp: [{ id: 'bp-z', at: t - DAY, sys: 141, dia: 91 }] } });
    await write(F.cat('conditions'), { ownerUid: F.mia, category: 'conditions', sharedWith: both, data: { conditions: { bp: true } } });
    await write(F.photo, { data: PNG, authorId: F.mia });
    return F;
  };
  const reads = async (F, who) => { // what the server itself answers him
    const t = (await (await fetch(IDP + 'accounts:signInWithPassword?key=any', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: F[who] + '@refused.test', password: PW, returnSecureToken: true }) })).json()).idToken;
    const st = async (p) => (await fetch(DOCS + p, { headers: { authorization: 'Bearer ' + t } })).status;
    return [await st(F.journey), await st(F.cat('health')), await st(F.photo)].join(' ');
  };
  const phone = async (F, who, errs) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    late.ms = 0;
    const page = await open(ctx, false, errs);
    await signIn(page, F, who);
    ok(`(${who} signs in, and sees all of it)`, (await booted(page)) && !!(await until(async () => { const s = await now(page); return s.held === ALL && /week\+visit\+health/.test(s.drawn) && !s.over; }, 20000)), await now(page));
    await sleep(2500); // saved on the phone
    return { ctx, page };
  };
  const signIn = async (page, F, who) => {
    await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
    await page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), F[who] + '@refused.test', PW);
  };
  /* One reading, from the log: for how long was each thing drawn with nothing over it, and held? */
  const reading = (seen, end, from) => {
    const out = { drawn: {}, held: {} };
    seen.log.forEach((s, i) => {
      const a = Math.max(s.t, from), b = Math.min(i + 1 < seen.log.length ? seen.log[i + 1].t : end, end); if (b <= a) return;
      for (const [k, on] of [['drawn', !s.over], ['held', true]]) if (on) s[k].split('+').filter(Boolean).forEach((x) => { const o = out[k][x] = out[k][x] || { first: a, ms: 0 }; o.ms += b - a; o.still = b >= end; });
    });
    return out;
  };
  const say = (o) => Object.keys(o).map((x) => `${x} from ${o[x].first} for ${o[x].ms} ms${o[x].still ? ', STILL THERE' : ''}`).join('; ') || 'nothing';
  const watch = async (page, tag, wait, may, report, from) => { // may: what he may see
    await sleep(wait);
    const got = await page.evaluate(() => ({ seen: window.__seen, end: Math.round(performance.now()) })), r = reading(got.seen, got.end, from || 0);
    const alive = await booted(page);
    console.log(`       ${tag}\n         drawn: ${say(r.drawn)}\n         held:  ${say(r.held)}   (${got.seen.frames} frames, ${got.end} ms${alive ? '' : ', NEVER BOOTED'})`);
    const bad = (o) => Object.keys(o).filter((x) => !may.includes(x));
    if (report) return r;
    ok(`${tag}: nothing he may not see is on his screen`, alive && got.seen.frames > 60 && !bad(r.drawn).length, bad(r.drawn));
    ok(`${tag}: and nothing of it is a tap away`, alive && !bad(r.held).length, bad(r.held));
    return r;
  };
  const tabs = async (page) => page.evaluate(async () => { // at rest: what his own taps show
    const out = {}, was = (() => { try { return pregView; } catch (e) { return ''; } })();
    let p = null; try { p = state.pregnancy; } catch (e) {} if (!p) return { pregnancy: 'none' };
    for (const v of ['care', 'moments']) { pregGo(v); await new Promise((r) => setTimeout(r, 300)); const b = document.getElementById('scroll'); out[v] = { reading: /141\s*\/\s*91/.test(b.textContent), photos: b.querySelectorAll('.moment-card img:not(.mc-fruit)').length }; }
    pregGo(was || 'week'); return out;
  });
  const again = async (ctx, tag, held, may, report) => {
    const down = held === 'none'; late.ms = down ? 0 : Number(held);
    const page = await open(ctx, down);
    const r = await watch(page, `${tag}, ${down ? 'no signal' : held + ' ms'}`, down ? 15000 : 9000 + 5 * late.ms, may, report);
    return { page, r };
  };

  const HELD = (process.env.HELD || '60,200,1000,none').split(','), ONLY = (process.env.ONLY || 'stop,health,closed,loss,again,line,gone,error,next,own,first,tabs').split(',');
  const change = {
    stop: (F) => F.share([F.sam], [F.sam]),
    health: (F) => F.share([F.pat, F.sam], [F.sam]),
    closed: async (F) => { for (const d of [F.photo, F.cat('health'), F.cat('conditions'), F.journey]) await drop(d); },
    loss: async (F) => { const at = Date.now(); await F.save(null, { lossHolding: { [F.mia]: { at }, [F.pat]: { at }, [F.sam]: { at } } }); await change.closed(F); }
  };
  const MAY = (page, uid) => page.evaluate((k) => localStorage.getItem(k), 'cubby-may-see:' + uid);
  const lost = (page, x) => until(async () => !(await now(page)).held.split('+').includes(x), 10000);
  const said = (seen) => seen.log.filter((s) => !s.over && s.says).map((s) => s.says).filter((x, i, a) => x !== a[i - 1]);
  const others = {
    again: async () => {
      const F = await family(), pat = await phone(F, 'pat'); await pat.page.bringToFront();
      await change.stop(F); ok('(she stops sharing, and it goes)', !!(await lost(pat.page, 'week'))); await pat.page.close();
      await F.share([F.pat, F.sam], [F.sam]);
      let o = await again(pat.ctx, 'again: her journey alone', '1000', ['week', 'visit', 'photo']);
      // IN TIME, or askForKept (it asks the server itself after 1.5 s) hides a listener that hears nothing. Measured 24 Dec, the limits lie half way:
      // her journey at 1000 ms 2.2 s, by the other road 3.6 s; her readings at 200 ms 0.5 s after the week, by the other road 1.9 s.
      ok('again: he hears her journey again, in time', !!o.r.held.week && o.r.held.week.still && o.r.held.week.first < 2900, o.r);
      await o.page.close();
      await change.health(F); await F.share([F.pat, F.sam], [F.pat, F.sam]);
      o = await again(pat.ctx, 'again: Pat opens Cubby', '200', [], true);
      ok('again: all of it is back, the record exactly as it was', ALL.split('+').every((x) => o.r.held[x] && o.r.held[x].still), o.r);
      ok('again: he hears her readings again, in time', !!o.r.held.health && !!o.r.held.week && o.r.held.health.first - o.r.held.week.first < 1200, o.r);
      await o.page.close();
      o = await again(pat.ctx, 'again: Pat opens Cubby', 'none', [], true);
      ok('again: and with no signal it is there', ['week', 'visit', 'health'].every((x) => o.r.drawn[x] && o.r.drawn[x].still), o.r);
      await pat.ctx.close();
    },
    line: async () => { // the connection goes and comes back where his phone waited for the yes: only metadata changes
      const F = await family(), pat = await phone(F, 'pat'); await pat.page.bringToFront();
      await change.stop(F); ok('(she stops sharing, and it goes)', !!(await lost(pat.page, 'week'))); await pat.page.close(); await F.share([F.pat, F.sam], [F.pat, F.sam]);
      late.ms = 200; const page = await open(pat.ctx, false, true); await booted(page);
      ok('(he sees all of it again)', !!(await until(async () => (await now(page)).held === ALL, 20000)), await now(page)); await sleep(1500);
      const count = () => page.evaluate((mia) => window.__errs.filter((x) => x.path.endsWith('/pregnancy/' + mia) || x.path.endsWith(mia + '/cat/health')).map((x) => ({ saved: x.saved, server: x.server })), F.mia);
      const was = await count(), more = (k) => until(async () => { const l = await count(); return was.length >= 2 && l.length === was.length && l.every((x, i) => x[k] > was[i][k]); }, 90000);
      await page.evaluate(() => { window.__was = state.pregnancy.moments; }); // her visits can stay the same object though all of it is drawn again; her moments do not
      late.cut = true; lines.forEach((l) => l.destroy()); const cut = await more('saved'); late.cut = false; const back = await more('server'); await sleep(500); // the cut is heard after 27 to 39 s
      ok('(both listeners heard "from the cache" and then "from the server")', !!cut && !!back, { was, now: await count() });
      // Her journey only: her readings drawn anew by themselves would not turn this red. Both go through the same mayShow.
      if (cut && back) ok('line: and it is not drawn anew when only the connection changed', await page.evaluate(() => window.__was === state.pregnancy.moments)); await pat.ctx.close();
    },
    gone: async () => {
      const F = await family(), pat = await phone(F, 'pat'); await pat.page.bringToFront();
      await drop(F.cat('health'));
      ok('gone: her readings go from his screen', !!(await lost(pat.page, 'health')), await now(pat.page));
      ok('gone: and her journey stays', /week\+visit/.test((await now(pat.page)).drawn), await now(pat.page));
      await pat.ctx.close();
    },
    error: async () => {
      const F = await family(), pat = await phone(F, 'pat', true); await pat.page.bringToFront();
      const n = await pat.page.evaluate((mia) => { const l = window.__errs.filter((x) => x.err && x.path.indexOf('/mhealth/' + mia + '/cat/') > 0); l.forEach((x) => x.err({ code: 'resource-exhausted', message: 'staged' })); return l.length; }, F.mia);
      await sleep(1500);
      ok('error: her readings stay on another error than a refusal', n >= 2 && (await now(pat.page)).held === ALL, { n, now: await now(pat.page) });
      const m = await pat.page.evaluate((mia) => { const l = window.__errs.filter((x) => x.err && x.path.indexOf('/mhealth/' + mia + '/cat/health') > 0); l.forEach((x) => x.err({ code: 'permission-denied', message: 'staged' })); return l.length; }, F.mia);
      ok('(error: the same staging with a refusal does take them)', m === 1 && !!(await lost(pat.page, 'health')), await now(pat.page));
      await pat.page.close();
      // Her journey: an error that is not a refusal keeps the yes. With no yes on record it answers nothing: the wait stays.
      const fire = (page) => page.evaluate((mia) => { const l = window.__errs.filter((x) => x.err && /\/pregnancy\/[^/]+$/.test(x.path)); l.forEach((x) => { if (x.path.indexOf(localStorage.getItem('__me')) < 0) { x.dead = true; x.err({ code: 'resource-exhausted', message: 'staged' }); } }); return l.length; });
      late.ms = 0; let page = await open(pat.ctx, true, true); await booted(page); await page.evaluate((u) => localStorage.setItem('__me', u), F.pat); await sleep(3000);
      await fire(page); await sleep(500);
      ok('error: the yes to her journey is kept', ((await MAY(page, F.pat)) || '').includes('journey'), await MAY(page, F.pat));
      await page.evaluate((k) => localStorage.removeItem(k), 'cubby-may-see:' + F.pat); await page.close();
      late.ms = 5000; page = await open(pat.ctx, false, true); await booted(page);   // online, no yes on record, and the error comes first
      ok('(with no yes he waits)', !!(await until(async () => (await now(page)).says === 'checking', 15000)), await now(page));
      await fire(page); await sleep(11000);
      const words = said(await page.evaluate(() => window.__seen)), text = await page.evaluate(() => document.getElementById('app').innerText);
      ok('error: nobody has answered, so the card stays', words[words.length - 1] === 'needs a moment' && !words.some((x) => ['nothing here', 'first questions'].includes(x)), words);
      ok('error: Settings and Log out are there, and Settings opens', /Settings/.test(text) && /Log out/.test(text) && !!(await page.evaluate(async () => { [...document.querySelectorAll('.ob-logout')].find((b) => b.textContent === 'Settings').click(); await new Promise((r) => setTimeout(r, 800)); return document.getElementById('sheet').classList.contains('show'); })), text.slice(0, 200));
      late.ms = 0;
      await Promise.all([page.waitForNavigation({ timeout: 20000 }), page.evaluate(() => { try { closeSheet(); } catch (e) {} setTimeout(() => document.querySelector('#app .es-cta').click(), 300); })]);
      ok('error: "Try again" asks again, and a normal answer opens the family', !!(await until(async () => (await now(page)).held === ALL, 20000)), await now(page));
      await pat.ctx.close();
    },
    tabs: async () => {
      const F = await family(), pat = await phone(F, 'pat'); // the first tab, open throughout
      const second = async (tag) => { late.ms = 0; const page = await open(pat.ctx); await booted(page); return page; };
      await pat.page.evaluate((k) => localStorage.removeItem(k), 'cubby-may-see:' + F.pat); // no yes on record
      let page = await second(), found = 0; page.on('request', (rq) => { if (/documents:batchGet/.test(rq.url()) && (rq.postData() || '').includes(F.mia)) found++; });
      ok('tabs: shared, no yes on record: the second tab shows all of it', !!(await until(async () => (await now(page)).held === ALL, 20000)), { now: await now(page), said: said(await page.evaluate(() => window.__seen)) });
      console.log('       asks about her seen in the second tab: ' + found); // the counter below has to be able to count
      ok('tabs: and it never read as empty', !said(await page.evaluate(() => window.__seen)).some((x) => ['nothing here', 'first questions'].includes(x)), said(await page.evaluate(() => window.__seen)));
      await page.close(); await pat.page.bringToFront();
      await change.stop(F); ok('(she stops sharing, and it goes from the first tab)', !!(await lost(pat.page, 'week')));
      page = await second();
      let asks = 0; page.on('request', (rq) => { if (/documents:batchGet/.test(rq.url()) && (rq.postData() || '').includes(F.mia)) asks++; });
      ok('tabs: not shared: the wait ends in the second tab', !!(await until(async () => (await now(page)).says === 'nothing here', 20000)), { now: await now(page), said: said(await page.evaluate(() => window.__seen)) });
      asks = 0; await sleep(40000);
      ok('tabs: once refused, the second tab asks no more (40 s)', asks === 0, asks);
      ok('tabs: and nothing of hers was ever there', !(await page.evaluate(() => window.__seen.log.some((x) => x.held))));
      await pat.ctx.close();
    },
    next: async () => {
      const F = await family(), pat = await phone(F, 'pat'); await pat.page.bringToFront();
      const had = await MAY(pat.page, F.pat);
      await pat.page.evaluate(() => { window.LL.signOut(); }); await sleep(6000);
      ok('next: his yes goes with him', !!had && !(await MAY(pat.page, F.pat)), had);
      await pat.page.close();
      late.ms = 0; let page = await open(pat.ctx); await signIn(page, F, 'nan');
      ok('(the server refuses Nan)', (await reads(F, 'nan')) === '403 403 403');
      await watch(page, 'next: Nan signs in on his phone', 9000, [], false, 0); await page.close();
      const o = await again(pat.ctx, 'next: Nan opens Cubby', '1000', []); await o.page.close();
      await pat.ctx.close();
    },
    first: async () => {
      const EMPTY = ['nothing here', 'first questions'];
      for (const role of ['caregiver', 'owner']) { // with no baby yet, an owner is asked the first questions
        const F = await family(); F.role = role; await F.save();
        const pat = await phone(F, 'pat'); await pat.page.bringToFront();
        await pat.page.evaluate((k) => localStorage.removeItem(k), 'cubby-may-see:' + F.pat); await pat.page.close();
        const words = async (ctx, held) => { const o = await again(ctx, `first: a ${role} opens Cubby`, held, [], true), seen = await o.page.evaluate(() => window.__seen);
          const text = await o.page.evaluate(() => document.getElementById('app').innerText); await o.page.close(); return { r: o.r, said: said(seen), text }; };
        let w = await words(pat.ctx, 'none');
        ok(`first, ${role}, no signal: it says offline, all safe, and nothing else`, w.said.length > 0 && w.said[w.said.length - 1] === 'offline, all safe' && !w.said.some((x) => EMPTY.includes(x)), w.said);
        ok(`first, ${role}, no signal: Settings and Log out are in reach`, /Settings/.test(w.text) && /Log out/.test(w.text), w.text.slice(0, 200));
        const told = w.text;
        if (role === 'caregiver') { // the same words for everyone
          const nan = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() }); late.ms = 0;
          const page = await open(nan); await signIn(page, F, 'nan');
          ok('(Nan, never told, is answered: nothing here)', !!(await until(async () => (await now(page)).says === 'nothing here', 20000)), await now(page));
          await sleep(2500); late.ms = 1000; const from = await page.evaluate(() => { const l = window.__seen.log; window.__seen.log = l.slice(-1); return 1; });
          await F.save({ ['u-kit' + F.HH]: 'caregiver' }); ok('(her phone has the new list)', !!from && !!(await until(() => page.evaluate((u) => u in window.LL.members, 'u-kit' + F.HH), 10000)));
          await sleep(5000); const later = said(await page.evaluate(() => window.__seen));
          ok('first: somebody joins and her screen does not wait again', later.length > 0 && later.every((x) => x === 'nothing here'), later); late.ms = 0; await page.close();
          const n = await words(nan, 'none'); ok('first: Nan, never told, reads exactly the same with no signal', n.text === told, { nan: n.text.slice(0, 200), pat: told.slice(0, 200) });
          await nan.close();
        }
        w = await words(pat.ctx, '1000');
        ok(`first, ${role}, 1000 ms: it says checking, then it is all there, and never reads as empty`, w.said.includes('checking') && !w.said.some((x) => EMPTY.includes(x)) && ALL.split('+').every((x) => w.r.held[x] && w.r.held[x].still), { said: w.said, r: w.r });
        w = await words(pat.ctx, 'none');
        ok(`first, ${role}: from then on it is there with no signal`, ['week', 'visit', 'health'].every((x) => w.r.drawn[x] && w.r.drawn[x].still), w.r);
        await pat.ctx.close();
      }
    },
    own: async () => {
      const F = await family(), mia = await phone(F, 'mia');
      ok('own: nothing about herself is kept as a yes', !((await MAY(mia.page, F.mia)) || '').includes(F.mia), await MAY(mia.page, F.mia));
      await mia.page.close();
      for (const held of ['200', 'none']) {
        const o = await again(mia.ctx, 'own: Mia opens Cubby', held, [], true);
        ok(`own: her own is all there, ${held}`, ALL.split('+').every((x) => o.r.held[x] && o.r.held[x].still), o.r);
        const seen = await o.page.evaluate(() => window.__seen);
        ok(`own: her own week is on her screen, ${held}, and no other screen in any frame`, ['week', 'visit', 'health'].every((x) => o.r.drawn[x] && o.r.drawn[x].still) && !said(seen).length, { said: said(seen), r: o.r });
        await o.page.close();
      }
      // She closed it; the quiet screen is hers, whoever has not answered.
      late.ms = 0; let page = await open(mia.ctx); await booted(page); await change.loss(F);
      ok('(her quiet screen comes)', !!(await until(async () => (await now(page)).says === 'quiet screen', 15000)), await now(page)); await sleep(2500); await page.close();
      const o = await again(mia.ctx, 'own: Mia opens Cubby, the quiet screen up', 'none', [], true), after = said(await o.page.evaluate(() => window.__seen));
      ok('own: her quiet screen is what she sees with no signal, and nothing before it', after.length === 1 && after[0] === 'quiet screen', after); await o.page.close();
      await mia.ctx.close();
    }
  };
  const run = async (cases) => { for (const what of cases) {
    console.log('\n' + what);
    if (others[what]) { await others[what](); continue; }
    const F = await family(), may = what === 'health' ? ['week', 'visit', 'photo'] : [], gone = what === 'closed' || what === 'loss';
    const pat = await phone(F, 'pat'), sam = gone ? null : await phone(F, 'sam');
    if (sam) await sam.page.close();
    await pat.page.bringToFront();
    await change[what](F);
    const want = { stop: '403 403 403', health: '200 403 200', closed: '403 403 403', loss: '403 403 403' }[what];
    const says = await until(async () => { const s = await reads(F, 'pat'); return s === want ? s : null; }, 8000);
    ok(`(the server now answers him ${want}: journey, health, photo)`, !!says, await reads(F, 'pat'));
    {
      const t = await pat.page.evaluate(() => performance.now());
      const left = await until(async () => { const s = await now(pat.page); return s.held.split('+').filter((x) => x && !may.includes(x)).length ? null : true; }, 10000);
      const s = await now(pat.page);
      ok(`${what}: while his Cubby is open, it goes from his screen`, !!left, { drawn: s.drawn, held: s.held, afterMs: Math.round((await pat.page.evaluate(() => performance.now())) - t) });
      await sleep(1500); await pat.page.close();
    }
    for (const held of (what === 'loss' ? ['200'] : HELD)) {
      const { page } = await again(pat.ctx, what + ': Pat opens Cubby', held, may);
      if (held === HELD[0] || held === 'none' || what === 'loss') console.log('         his tabs: ' + JSON.stringify(await tabs(page)));
      if (what === 'stop' && held === '200') { // somebody joins while he looks
        const t = await page.evaluate(() => Math.round(performance.now()));
        await F.save({ ['u-zed' + F.HH]: 'caregiver' });
        ok('(his phone has the new list)', !!(await until(() => page.evaluate((u) => u in window.LL.members, 'u-zed' + F.HH), 10000)));
        await watch(page, 'stop: his Cubby is open and somebody joins, 200 ms', 5000, may, false, t);
      }
      await page.close();
    }
    if (sam) for (const held of ['200', 'none']) {
      const { page, r } = await again(sam.ctx, what + ': Sam, who may still see it, opens Cubby', held, [], true);
      ok(`(the same reader finds it all on Sam's phone, ${held})`, ['week', 'visit', 'health'].every((x) => r.drawn[x] && r.drawn[x].still) && !!r.held.photo && r.held.photo.still, r);
      const t = await tabs(page); ok(`(and the photo and the reading on Sam's tabs, ${held})`, !!t.moments && t.moments.photos === 1 && t.care.reading, t);
      await page.close();
    }
    await pat.ctx.close(); if (sam) await sam.ctx.close();
  } };
  let missed = 0;
  if (!SELF_TEST) await run(ONLY);
  else {
    const good = store || STORE;
    const PAGE = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
    const [part, parts] = ((process.argv.find((a) => a.startsWith('--part=')) || '--part=1/1').slice(7)).split('/').map(Number); let ran = 0;
    for (const [n, [what, cases, want, edits, above, only, nowhereElse]] of MUTANTS.entries()) {
      if (n % parts !== part - 1) continue;
      if (only && !(store || STORE).includes(only)) { console.log('\n== left out, not in this store: ' + what); continue; }
      if (process.env.MUT && !what.includes(process.env.MUT)) continue;
      store = good; html = null;
      if (above) {
        if (PAGE.split(WAIT_LINE).length !== 2 || PAGE.split(ABOVE[above]).length !== 2) { console.log('  FAIL the edit no longer fits: ' + what); missed++; continue; }
        html = PAGE.replace(WAIT_LINE, '').replace(ABOVE[above], () => WAIT_LINE + ABOVE[above]).replace('<head>', '<head><script>window.__pageCopy="given"</script>');
      }
      for (const [a, b] of edits || []) { if (store.split(a).length !== 2) { console.log('  FAIL the edit no longer fits: ' + what); missed++; store = null; break; } store = store.replace(a, () => b); }
      if (!store) continue;
      ran++; red = []; console.log('\n== broken: ' + what); HELD.length = 0; HELD.push('200');
      for (const c of cases) await run([c]).catch((e) => { console.log('       ' + c + ' ends here: ' + String(e).slice(0, 160)); late.ms = 0; late.cut = false; }); // a copy can take away what the next step needs; only red rows count
      const hit = [].concat(want).every((w) => red.some((r) => r.includes(w))) && (!nowhereElse || red.every((r) => r.includes(nowhereElse))); if (!hit) missed++;
      console.log((hit ? '  CAUGHT ' : '  NOT CAUGHT ') + what + (hit ? '' : '; red were ' + JSON.stringify(red)));
    }
    console.log(`\n${ran} broken copies run, part ${part} of ${parts}`); if (!ran) missed++; // a part that runs nothing has shown nothing
  }
  await browser.close(); proxy.close(); serve.kill();
  console.log(SELF_TEST ? `\nUNSHARED SECTION ${version}: ${missed} broken copies not caught` : `\nUNSHARED SECTION ${version}: ${pass} passed, ${fail} failed`);
  process.exit((SELF_TEST ? missed : fail) ? 1 : 0);
})().catch((e) => { console.error('THREW', e); process.exit(2); });
