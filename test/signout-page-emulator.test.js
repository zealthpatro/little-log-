/* Once she has left, the page holds none of her Cubby: not under the sign-in screen, not for a screen reader,
 * not for the next person who signs in on this phone.
 *
 * The REAL app/store-firebase.js client against the Firestore + Auth emulators and the real rules, one tab, no reload.
 * Signing out never reloads, so whatever was drawn last stays in the document unless something empties it.
 * window.cubbyEmptyPage (app/index.html), called from teardown and from the "no longer in this family" note, is that
 * something.
 *
 *   A  Ann, on her baby's Health tab and then her Album, logs out.
 *   B  Bea, a new account with an invite waiting, signs in on the same tab: the invite question has a see-through
 *      backdrop, so whatever the page holds is on her screen for as long as she reads it. No frame between the door
 *      and her own first screen holds Ann's Cubby.
 *   C  Cora, on her pregnancy's Care tab, logs out, and Dee signs in.
 *   D  Cora's visit report is open when her session ends elsewhere: it is drawn above the sign-in screen.
 *   E  Evan is taken out of the family while he is looking at it.
 *   N  Nia is taken out of the family and has records of her own there: the note's own button still asks, and says what
 *      happened, whether she keeps them, deletes them, the deletion fails or she leaves before the answer. A redraw
 *      while she reads the question brings nothing of the family back, and the door is clean after each.
 *   F  Cora deletes her account.
 *   H  The same account is open in two tabs and is deleted in one: the other empties too.
 *   G  Ann signs back in: every tab draws again with everything she had, and a page nobody has signed in on is left as
 *      it came.
 *   L  Every kind of layer the app draws (sheets, reports, readers, pickers, windows, a toast), and two that nobody has
 *      written yet, each open when her session ends.
 *   T  Things of hers still on their way when she signs out (a toast, a sheet, a redraw, a photo) are never painted.
 *   K  The next person signs in and opens every one of those layers: each works, with no error.
 *   S  Someone signs in over someone else, with no sign-in screen in between: her page is drawn and stays.
 *   W  Una leaves with a kick count, a contraction timer, a typed word and a photo under way, or with a photo or a file still
 *      loading: the next person starts with none of it, and she finds her count and timer again.
 *   X  The same for what app/vax-card.js, voice-log.js, teach.js, teach-ui.js and cubby-extras.js keep: a vaccine card being
 *      read, a dictation, a hint, a portrait being saved.
 *   Y  Una saves a photo and leaves before the server has answered: nothing of it reaches the next person, on his screen, his
 *      phone or his family's record. If she is back herself by then, it is in her own album, once; if she has moved to
 *      another family, or opened another child, it stays with the child it was taken for.
 *   O  Someone who is only offline, or whose sign-in is being renewed, keeps her page: emptying it is never called.
 *
 * What the page holds is asked three ways, each of which first finds the name while she is signed in: the text of
 * every element but scripts, the browser's accessibility tree (what a screen reader is given), and what is on top at
 * the screen's own points.
 *
 *   node test/signout-page-emulator.test.js        (SHOTS=<folder> also saves screenshots)
 *   node test/signout-page-emulator.test.js --self-test    section X on broken copies of those files, each red in its own row
 *
 *   SIGNOUT_LATE_EVENTS_MS=3000 lets every page's entries reach the app that much after its children (they come by two listeners).
 * Ports: FS_PORT, AUTH_PORT, WEB_PORT, HUB_PORT, LOG_PORT, WS_PORT.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { reportCrash } = require('./helpers/crash-report.js');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8797;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9797;
const WEB_PORT = Number(process.env.WEB_PORT) || 8798;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-signoutpage';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-signoutpage';
const SHOTS = process.env.SHOTS || ''; // a folder for screenshots, when someone wants to look

let pass = 0, fail = 0;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 700) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});

/* ---------- broken copies for sections X and Y: the page is handed one, and its own row must turn red, no other ---------- */
const BREAKS = {
  'a card still being read goes on after its card is gone': { file: 'vax-card.js', cut: /^ *if \(st !== mine\) return;\n/gm, times: 3, red: /^X his own card, open when hers is read, stays as he left it/, also: /^no page errors/ },
  'the microphone is let go but not switched off': { file: 'voice-log.js', cut: /^ *if \(r\) \{ try \{ if \(r\.abort\).*\n/gm, times: 1, red: /^X the microphone is off once she has left/ },
  'one hint a visit is counted for the phone, not the person': { file: 'teach.js', cut: / try \{ sessionStorage\.removeItem\('cubby-teach-session'\); \} catch \(e\) \{\}/g, times: 1, red: /^X Vic is shown the hint he has earned, not hers/ },
  'an answer about a photo is taken whoever is there by then': { only: 'Y', file: 'store-firebase.js', cut: /^ *if \(stale\(\)\) return \{ status: 'stale' \};\n/gm, times: 3, red: /^Y .* of hers is not on his phone/, also: /^Y .*(is not in his family's record|he is told nothing about it)/ }
};
const brokenCopy = (name) => { const b = BREAKS[name], js = fs.readFileSync(path.join(ROOT, 'app', b.file), 'utf8');
  if ((js.match(b.cut) || []).length !== b.times) throw new Error('nothing to break: ' + name); return js.replace(b.cut, '') + '\nwindow.__brokenCopy = ' + JSON.stringify(name) + ';\n'; };
const BREAK = process.env.SIGNOUT_BREAK || '';
if (process.argv.includes('--self-test')) {
  let bad = 0;
  for (const name of Object.keys(BREAKS)) {
    const b = BREAKS[name], r = require('child_process').spawnSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { SIGNOUT_ONLY: b.only || 'X', SIGNOUT_BREAK: name }), encoding: 'utf8', maxBuffer: 1 << 26 });
    const out = String(r.stdout), red = (out.match(/^  FAIL .*$/gm) || []).map((l) => l.slice(7)), other = red.filter((l) => !b.red.test(l) && !(b.also && b.also.test(l)));
    const good = red.some((l) => b.red.test(l)) && !other.length && /^  ok   \(the broken copy is the one that runs\)$/m.test(out) && /passed, \d+ failed/.test(out);
    if (!good) bad++;
    console.log((good ? '  ok   ' : '  FAIL ') + 'broken copy, ' + name + ': ' + (red.map((l) => l.slice(0, 90)).join(' | ') || 'nothing red'));
    if (!good) console.log(out.split('\n').slice(-25).join('\n'));
  }
  console.log('SIGNOUT-PAGE SELF-TEST: ' + (bad ? 'FAIL' : 'PASS, ' + Object.keys(BREAKS).length + ' breaks each went red')); process.exit(bad ? 1 : 0);
}

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.SIGNOUT_PAGE_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-signoutpage-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { SIGNOUT_PAGE_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(firebaseBin, [
      'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}`
    ], { cwd: scratch, env, stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return;
}

/* ---------- emulator admin access (bypasses the rules; reads back) ---------- */
const FS_DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
function fromValue(v) {
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return new Date(v.timestampValue).getTime();
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(fromValue);
  if ('mapValue' in v) { const o = {}; const f = (v.mapValue && v.mapValue.fields) || {}; Object.keys(f).forEach((k) => { o[k] = fromValue(f[k]); }); return o; }
  return v;
}
function toValue(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (typeof x === 'string') return { stringValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toValue) } };
  const fields = {}; Object.keys(x).forEach((k) => { fields[k] = toValue(x[k]); }); return { mapValue: { fields } };
}
async function adminGet(p) {
  const r = await fetch(FS_DOCS + p, { headers: ADMIN });
  if (r.status === 404) return null;
  const j = await r.json();
  return fromValue({ mapValue: { fields: j.fields || {} } });
}
async function adminList(p) {
  const out = [];
  let tok = '';
  for (let i = 0; i < 20; i++) {
    const r = await fetch(FS_DOCS + p + '?pageSize=300' + (tok ? '&pageToken=' + encodeURIComponent(tok) : ''), { headers: ADMIN });
    if (!r.ok) break;
    const j = await r.json();
    (j.documents || []).forEach((d) => out.push({ id: d.name.split('/').pop(), data: fromValue({ mapValue: { fields: d.fields || {} } }) }));
    if (!j.nextPageToken) break;
    tok = j.nextPageToken;
  }
  return out;
}
/* Set top-level fields of a document as the server (the billing Worker writes pro this way). */
async function adminPatch(p, obj) {
  const mask = Object.keys(obj).map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
  const fields = {}; Object.keys(obj).forEach((k) => { fields[k] = toValue(obj[k]); });
  const r = await fetch(FS_DOCS + p + '?' + mask, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields }) });
  return r.ok;
}
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  while (Date.now() < stop) { v = await fn(); if (v) return v; await sleep(100); }
  return v;
}

/* ---------- inner phase ---------- */
(async () => {
  console.log('\nonce she has left, the page holds none of her Cubby, real client, real rules (' + (process.env.RULES_FILE ? 'RULES_FILE=' + RULES_FILE : 'firestore.rules') + ')\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')],
    { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  const servedStore = await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`).then((r) => r.text()).catch(() => '');
  ok('the static server serves THIS checkout\'s store-firebase.js, byte for byte', servedStore === fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'));

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const errs = [], offHostAnswered = [], consoleErrs = [];
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  const ready = (page) => page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
  const makeAccount = async (email) => {
    const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
      { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
    if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
    return made.localId;
  };
  const signIn = (page, email) => page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
  const atDoor = (page) => page.waitForFunction(() => !!(window.LL && window.LL.auth) && !window.LL.auth.currentUser && !!document.getElementById('llAuthOv'), { timeout: 15000 }).then(() => true, () => false);
  const hidOf = async (uid) => ((await adminGet('users/' + uid)) || {}).householdId || null; // the server's word, never the page's
  /* Booted AS this account into the family its own users doc names (checked against the server). */
  /* The app loads its page afresh when the server names another family than the one it opened, so a look can fall between two
     pages: it says "loading" and is taken again. Anything else that goes wrong, a lost page above all, still throws. */
  const look = (page) => page.evaluate(() => window.LL && window.LL.auth ? { uid: window.LL.auth.currentUser && window.LL.auth.currentUser.uid, hid: window.LL.householdId || null, door: !!document.getElementById('llAuthOv') } : { loading: true })
    .catch((e) => { if (/Execution context was destroyed|Cannot find context/.test(String(e && e.message))) return { loading: true }; throw e; });
  const booted = async (page, uid, ms) => {
    const stop = Date.now() + (ms || 45000);
    while (Date.now() < stop) {
      const on = await look(page);
      if (on.uid === uid && on.hid && !on.door && on.hid === await hidOf(uid)) return true;
      await sleep(200);
    }
    console.log('    (not booted as ' + uid + ': ' + JSON.stringify(await look(page)) + ')');
    return false;
  };


  const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  const LATE = Number(process.env.SIGNOUT_LATE_EVENTS_MS || 0);
  const lateEvents = (page) => LATE && page.evaluateOnNewDocument((ms) => {   // in the order they came, and nothing after the app has stopped listening, as the real one does
    const t = setInterval(() => {
      const Q = window.firebase && window.firebase.firestore && window.firebase.firestore.Query; if (!Q) return; clearInterval(t);
      const on = Q.prototype.onSnapshot, get = Q.prototype.get, entries = (snap) => !!(snap.docs && snap.docs[0] && snap.docs[0].ref.parent.id === 'events');
      // Entries reach the app two ways: its listener, and one reading of everything older.
      Q.prototype.get = function (...a) { return get.apply(this, a).then((snap) => (entries(snap) ? new Promise((r) => { window.__lateEvents = true; setTimeout(() => r(snap), ms); }) : snap)); };
      Q.prototype.onSnapshot = function (...a) {
        let off = false, waiting = 0; const first = a.findIndex((x) => typeof x === 'function');
        const stop = on.apply(this, a.map((f, i) => (i !== first ? f : (snap) => {
          if (!waiting && !entries(snap)) return f(snap);
          window.__lateEvents = true; waiting++; setTimeout(() => { waiting--; if (!off) f(snap); }, ms); })));
        return () => { off = true; stop(); };
      };
    }, 1);
  }, LATE);
  let pages = 0;
  const newTab = async () => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errs.push(e.message + ' ' + String(e.stack || '').split('\n').slice(1, 3).map((l) => l.trim().slice(0, 60)).join(' < ')));
    await reportCrash(page, 'page ' + (++pages));
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await lateEvents(page);
    if (BREAK) {
      await page.setBypassServiceWorker(true); await page.setRequestInterception(true);
      const body = brokenCopy(BREAK), at = '/app/' + BREAKS[BREAK].file;
      page.on('request', (rq) => (new URL(rq.url()).pathname === at ? rq.respond({ status: 200, contentType: 'application/javascript', body }) : rq.continue()));
    }
    await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
    await ready(page);
    return page;
  };
  /* Where a name is: which children of the body hold it, whether the accessibility tree gives it out, and whether
     the element on top at any of the screen's points holds it. */
  const where = async (page, name) => {
    const dom = await page.evaluate((n) => {
      // Text and every attribute of the whole document, whatever layer it is in; scripts and styles are not the page.
      const text = (el) => { const c = el.cloneNode(true); c.querySelectorAll('script,style').forEach((x) => x.remove()); return c.textContent + ' ' + [c].concat([].slice.call(c.querySelectorAll('*'))).map((x) => [].map.call(x.attributes, (a) => a.value).join(' ')).join(' '); };
      const parts = [].slice.call(document.body.children).concat([].filter.call(document.documentElement.children, (el) => el !== document.body));
      const holds = parts.filter((el) => !/^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName) && text(el).includes(n)).map((el) => el.id || el.className || el.tagName);
      const top = {};
      for (let x = 20; x < innerWidth; x += 50) for (let y = 20; y < innerHeight; y += 40) {
        const el = document.elementFromPoint(x, y);
        if (el && el.children.length < 4 && el.textContent.includes(n)) top[(el.closest('body > *') || el).id || el.tagName] = 1;
      }
      return { holds, top: Object.keys(top) };
    }, name);
    const cdp = await page.createCDPSession();
    await cdp.send('Accessibility.enable');
    const tree = await cdp.send('Accessibility.getFullAXTree');
    await cdp.detach();
    const read = tree.nodes.filter((n) => !n.ignored && n.name && String(n.name.value || '').includes(name)).map((n) => String(n.name.value).slice(0, 60));
    return { holds: dom.holds, top: dom.top, read: [...new Set(read)].slice(0, 4) };
  };
  const gone = (w) => !w.holds.length && !w.top.length && !w.read.length;
  /* Every change to the page from here on, asked the same question: did any of it hold this name? */
  const watchFor = (page, name) => page.evaluate((n) => {
    window.__held = { frames: 0, bad: 0, first: null };
    window.__watching = true;
    const tick = () => {
      if (!window.__watching) return;
      const h = window.__held;
      h.frames++;
      if ([].some.call(document.body.children, (el) => !/^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName) && el.textContent.includes(n))) {
        h.bad++;
        if (!h.first) { const o = document.getElementById('llAuthOv'), sp = document.getElementById('cubbySplash'); h.first = { cover: o ? (o.className || 'plain') : 'none', splash: sp ? 'opacity ' + getComputedStyle(sp).opacity : 'none' }; }
        const o = document.getElementById('llAuthOv'), sp = document.getElementById('cubbySplash');
        const covered = (o && !o.classList.contains('ll-booting')) || (sp && Number(getComputedStyle(sp).opacity) > 0.98);
        if (!covered) h.seen = (h.seen || 0) + 1;
      }
      requestAnimationFrame(tick);
    };
    tick();
  }, name);
  const watched = (page) => page.evaluate(() => { window.__watching = false; return window.__held; });
  // The first-run question comes up a moment after a boot, over the page these checks look at.
  const quiet = async (page) => { await sleep(1500); await page.evaluate(() => { try { closeSheet(); } catch (e) {} window.LL.needsIdentity = false; const m = document.getElementById('llModalOv'); if (m) m.remove(); }); };
  // Her baby, her entries and her pregnancy come by listeners of their own, in no fixed order: a row that reads one waits for that one.
  const has = (page, what) => until(() => page.evaluate((w) => (!w.baby || state.babies.some((b) => b.name === w.baby)) && (!w.entry || state.events.some((e) => e.id === w.entry))
    && (!w.midwife || !!(state.pregnancy && (state.pregnancy.careTeam || []).some((c) => c.name === w.midwife))), what), 10000);
  const giveBaby = (page, name) => page.evaluate((n) => {
    try { closeSheet(); } catch (e) {}
    const now = Date.now();
    state.babies = [{ id: 'bq1', name: n, dob: now - 70 * 86400000, color: '#C97FA0' }]; state.activeBabyId = 'bq1';
    state.events = [{ id: 'evq1', babyId: 'bq1', type: 'note', at: now - 3600000, start: now - 3600000, text: n + ' had a temperature' }];
    persist(); go('health');
  }, name);
  const givePregnancy = (page, who) => page.evaluate((n) => {
    try { closeSheet(); } catch (e) {}
    const now = Date.now();
    state.pregnancy = { id: 'pq1', ownerUid: window.LL.auth.currentUser.uid, stage: 'expecting', createdAt: now, country: 'GB', dueDate: new Date(now + 90 * 86400000).toISOString().slice(0, 10),
      careTeam: [{ id: 'ct1', name: n, role: 'Midwife', phone: '' }], appts: [{ id: 'ap1', title: 'Visit with ' + n, at: now + 86400000, date: new Date(now + 86400000).toISOString().slice(0, 10) }],
      symptoms: [], weights: [], bp: [], kicks: [], contractions: [], glucose: [], urine: [], nausea: [], supplements: [], supplementLog: [], moodLog: [], moments: [] };
    persist(); viewingPreg = true; pregView = 'care'; render();
  }, who);

  const ONLY = process.env.SIGNOUT_ONLY || '';   // SIGNOUT_ONLY=W (or X, Y) runs that section by itself
  if (!ONLY) {
  /* ================================================================================================ */
  console.log('A. Ann logs out from her baby\'s Health tab, then from her Album');
  const annUid = await makeAccount('ann@signoutpage.test'), beaUid = await makeAccount('bea@signoutpage.test');
  const P = await newTab();
  ok('A0 a page nobody has signed in on keeps the words it came with', await P.evaluate(() => !!document.getElementById('seo-fallback')));
  await signIn(P, 'ann@signoutpage.test');
  ok('Ann boots into a family of her own', await booted(P, annUid));
  const hidA = await hidOf(annUid);
  await quiet(P); await giveBaby(P, 'Quillon');
  await until(async () => JSON.stringify(await adminGet('households/' + hidA) || {}).includes('Quillon'), 10000);
  for (const tab of ['health', 'album']) {
    if (tab === 'album') { await signIn(P, 'ann@signoutpage.test'); ok('Ann is back in', await booted(P, annUid)); await quiet(P); await has(P, { baby: 'Quillon' }); await P.evaluate(() => go('album')); }
    await sleep(500);
    const w = await where(P, 'Quillon');
    ok('(all three matchers find her baby on the ' + tab + ' tab while she is in)', w.holds.includes('app') && w.read.length > 0 && w.top.includes('app'), w);
    await P.evaluate(() => { confirmLogout(); doLogout(); });
    ok('Ann is at the door', await atDoor(P));
    await sleep(600);
    const d = await where(P, 'Quillon');
    ok('A ' + tab + ': the page under the sign-in screen holds none of it', !d.holds.length, d);
    ok('A ' + tab + ': and a screen reader is given none of it', !d.read.length, d);
    ok('A ' + tab + ': the sign-in screen itself is there to use', await P.evaluate(() => { const o = document.getElementById('llAuthOv'); return !!o && o.querySelectorAll('button').length > 0; }));
    await shot(P, 'A-' + tab + '-door');
  }

  /* ================================================================================================ */
  console.log('B. Bea, with an invite waiting, signs in on the same tab');
  await fetch(FS_DOCS + 'invites/' + encodeURIComponent('bea@signoutpage.test') + '/from/someFamily01', { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: {
    householdId: toValue('someFamily01'), role: toValue('caregiver'), relationship: toValue('Auntie'), name: toValue('Bea'), invitedBy: toValue('wrenUid01'), status: toValue('pending'),
    createdAt: { timestampValue: new Date().toISOString() }, fromEmail: toValue('wren@signoutpage.test'), invitedByName: toValue('Wren') } }) });
  await watchFor(P, 'Quillon');
  await signIn(P, 'bea@signoutpage.test');
  const asked = await until(() => P.evaluate(() => { const s = document.getElementById('sheet'); return !!(s && s.classList.contains('show') && /Wren/.test(s.textContent) && !document.getElementById('llAuthOv')); }), 20000);
  ok('(Bea is asked about Wren\'s invite, and the cover is down)', asked === true);
  await sleep(1300); // the splash has faded
  const b = await where(P, 'Quillon');
  await shot(P, 'B-invite-question');
  ok('B behind the question there is nothing of Ann\'s', gone(b), b);
  await P.evaluate(() => window.__confirmCancel());
  ok('Bea boots into a family of her own', await booted(P, beaUid));
  const bw = await watched(P);
  ok('B no frame from the door to her own first screen held Ann\'s Cubby', bw.frames > 4 && bw.bad === 0, bw);
  ok('B and none of it was uncovered', !bw.seen, bw);
  await P.evaluate(() => window.LL.signOut()); await atDoor(P);

  /* ================================================================================================ */
  console.log('C. Cora logs out from her pregnancy\'s Care tab, and Dee signs in');
  const coraUid = await makeAccount('cora@signoutpage.test'), deeUid = await makeAccount('dee@signoutpage.test');
  const Q = await newTab();
  await signIn(Q, 'cora@signoutpage.test');
  ok('Cora boots', await booted(Q, coraUid));
  await quiet(Q); await givePregnancy(Q, 'Xanthe Vole'); await sleep(700);
  const cIn = await where(Q, 'Xanthe Vole');
  ok('(the matchers find her midwife on the Care tab)', cIn.holds.includes('app') && cIn.read.length > 0, cIn);
  await until(async () => JSON.stringify(await adminList('households/' + await hidOf(coraUid) + '/mhealth/' + coraUid + '/cat')).includes('Xanthe Vole'), 10000);
  /* A toast still up when she goes: Undo and a reminder both take a tap since T124, so it must go for a finger too. */
  const toastNow = (page, at) => page.evaluate((xy) => {
    const t = document.getElementById('toast'), a = t.querySelector('.toast-act') || t, b = a.getBoundingClientRect(), x = xy ? xy.x : b.left + b.width / 2, y = xy ? xy.y : b.top + b.height / 2;
    const el = document.elementFromPoint(x, y);
    return { x, y, text: t.textContent.trim(), show: t.classList.contains('show'), hit: !!(el && el.closest('#toast')) };
  }, at || null);
  await Q.evaluate(() => toast('Xanthe Vole rang', { action: { label: 'Undo', fn: () => { window.__undone = true; } }, ms: 60000 })); await sleep(450);
  const cT = await toastNow(Q);
  ok('(an Undo is up, and a finger reaches it)', cT.show && cT.hit && /Undo/.test(cT.text), cT);
  await Q.evaluate(() => { confirmLogout(); doLogout(); });
  ok('Cora is at the door', await atDoor(Q)); await sleep(600);
  const cT2 = await toastNow(Q, cT);
  ok('C the Undo went with her: no words, not showing, and a finger there does not reach it', !cT2.text && !cT2.show && !cT2.hit, cT2);
  const cOut = await where(Q, 'Xanthe Vole');
  ok('C nothing of her pregnancy is left, for the eye or a screen reader', gone(cOut), cOut);
  await watchFor(Q, 'Xanthe Vole');
  await signIn(Q, 'dee@signoutpage.test');
  ok('Dee boots', await booted(Q, deeUid));
  const cw = await watched(Q);
  ok('C no frame of Dee\'s sign-in held it', cw.frames > 4 && cw.bad === 0, cw);
  await Q.evaluate(() => window.LL.signOut()); await atDoor(Q);

  /* ================================================================================================ */
  console.log('D. Cora\'s visit report is open when her session ends elsewhere');
  await signIn(Q, 'cora@signoutpage.test');
  ok('Cora is back in', await booted(Q, coraUid));
  await quiet(Q);
  await until(() => Q.evaluate(() => !!(state.pregnancy && (state.pregnancy.careTeam || []).length)), 10000);
  await Q.evaluate(() => { const r = document.createElement('div'); r.id = 'reportOv'; r.setAttribute('style', 'position:fixed;inset:0;z-index:100000;background:#fff'); r.innerHTML = '<h1>Pregnancy visit report</h1><p>Xanthe Vole</p>'; document.body.appendChild(r); toast('Saved for Xanthe Vole'); });
  const real = await Q.evaluate(() => { const o = document.getElementById('reportOv'); o.remove(); try { state.settings.pro = true; window.LL.pro = { active: true, until: Date.now() + 1e9 }; openPregDoctorReport(); } catch (e) { return 'threw ' + e.message; } const n = document.getElementById('reportOv'); return n ? { z: getComputedStyle(n).zIndex, week: /Pregnancy visit report/.test(n.textContent) } : null; });
  ok('(her own report opens, drawn above where the sign-in screen goes)', !!real && real.week === true && Number(real.z) >= 99999, real);
  await Q.evaluate(() => toast('Time for Xanthe Vole', { tapToDismiss: true, ms: 60000 })); await sleep(450);
  const dT = await toastNow(Q);
  ok('(a reminder is up)', dT.show && !!dT.text, dT);
  await Q.evaluate(() => window.LL.auth.signOut());
  ok('Cora is at the door', await atDoor(Q)); await sleep(600);
  const dT2 = await toastNow(Q, dT);
  ok('D the reminder went with her too', !dT2.text && !dT2.show && !dT2.hit, dT2);
  const dTop = await Q.evaluate(() => { const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2); const r = el && el.closest('body > *'); return { top: r && (r.id || r.tagName), report: !!document.getElementById('reportOv'), toast: document.getElementById('toast').textContent }; });
  await shot(Q, 'D-session-ended');
  ok('D the sign-in screen is on top, and the report is gone', dTop.top === 'llAuthOv' && !dTop.report, dTop);
  const dW = await where(Q, 'Xanthe Vole');
  ok('D nothing of hers is left anywhere, the last message included', gone(dW), dW);

  /* ================================================================================================ */
  console.log('E. Evan is taken out of the family while he is looking at it');
  const evanUid = await makeAccount('evan@signoutpage.test');
  const hh = await adminGet('households/' + hidA);
  await adminPatch('households/' + hidA, { members: Object.assign({}, hh.members, { [evanUid]: 'caregiver' }), memberInfo: Object.assign({}, hh.memberInfo, { [evanUid]: { name: 'Evan', relationship: 'Uncle', role: 'caregiver' } }) });
  await adminPatch('users/' + evanUid, { householdId: hidA });
  const E = await newTab();
  await signIn(E, 'evan@signoutpage.test');
  ok('Evan boots into Ann\'s family', await booted(E, evanUid));
  await quiet(E); await has(E, { baby: 'Quillon' }); await E.evaluate(() => go('health')); await sleep(500);
  const eIn = await where(E, 'Quillon');
  ok('(he sees the baby)', eIn.holds.includes('app') && eIn.read.length > 0, eIn);
  await adminPatch('households/' + hidA, { members: hh.members, memberInfo: hh.memberInfo });
  ok('the note comes up', await E.waitForFunction(() => !!document.getElementById('ll-access-lost'), { timeout: 40000 }).then(() => true, () => false));
  await sleep(1200);
  const eOut = await where(E, 'Quillon');
  await shot(E, 'E-access-lost');
  ok('E the note stands over an empty page', gone(eOut), eOut);
  ok('E and is still there to read', await E.evaluate(() => { const n = document.getElementById('ll-access-lost'); return !!n && n.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2)); }));
  // He is still signed in, and what this phone holds of the family is still in memory: a listener's redraw must not bring it back.
  ok('(the family is still in memory behind the note)', await E.evaluate(() => state.babies.some((b) => b.name === 'Quillon')));
  await watchFor(E, 'Quillon');
  await E.evaluate(async () => { for (let i = 0; i < 4; i++) { render(); renderSoon(); await new Promise((r) => setTimeout(r, 120)); } });
  const ew = await watched(E), eAgain = await where(E, 'Quillon');
  ok('E a redraw behind the note paints none of it', ew.frames > 4 && ew.bad === 0 && gone(eAgain), { ew, eAgain });
  await E.evaluate(() => document.getElementById('ll-al-btn').click());
  ok('E his button takes him to the door', await atDoor(E)); await sleep(500);
  const eDoor = await where(E, 'Quillon');
  ok('E with nothing of the family under it', gone(eDoor), eDoor);

  /* ================================================================================================ */
  console.log('N. Nia is taken out of the family, and the note offers to delete her own records');
  const niaUid = await makeAccount('nia@signoutpage.test');
  const N = await newTab();
  const inNote = (page) => page.evaluate(() => {
    const s = document.getElementById('sheet'), t = document.getElementById('toast'), z = (el) => Number(getComputedStyle(el).zIndex) || 0;
    return { sheet: s.classList.contains('show') ? s.textContent.trim().slice(0, 60) : '', sheetZ: z(s), toast: t.classList.contains('show') ? t.textContent.trim() : '', toastZ: z(t), note: !!document.getElementById('ll-access-lost') };
  });
  const tapIn = (page, label) => page.evaluate((l) => { const b = [].find.call(document.querySelectorAll('#sheet button'), (x) => x.textContent.trim() === l); if (b) b.click(); return !!b; }, label);
  for (const how of ['she keeps them', 'she deletes them', 'the deletion fails', 'she leaves before the answer', 'she leaves with the question open']) {
    const now = await adminGet('households/' + hidA);
    await adminPatch('households/' + hidA, { members: Object.assign({}, now.members, { [niaUid]: 'caregiver' }), memberInfo: Object.assign({}, now.memberInfo, { [niaUid]: { name: 'Nia', relationship: 'Auntie', role: 'caregiver' } }) });
    await adminPatch('households/' + hidA + '/pregnancy/' + niaUid, { ownerUid: niaUid, data: { stage: 'expecting', createdAt: 1, dueDate: '2027-03-01' }, sharedWith: [] });
    await adminPatch('households/' + hidA + '/mhealth/' + niaUid + '/cat/health', { ownerUid: niaUid, category: 'health', data: { weights: [{ id: 'w1', kg: 60 }] }, sharedWith: [] });
    await adminPatch('users/' + niaUid, { householdId: hidA });
    await signIn(N, 'nia@signoutpage.test');
    if (!ok('(' + how + ') Nia is in the family', await booted(N, niaUid))) break;
    await quiet(N);
    await adminPatch('households/' + hidA, { members: now.members, memberInfo: now.memberInfo });
    ok('(' + how + ') the note comes up, with her own button', await N.waitForFunction(() => { const x = document.getElementById('ll-al-rec-row'); return !!x && !x.hasAttribute('hidden'); }, { timeout: 40000 }).then(() => true, () => false));
    await N.evaluate((fails) => {
      const D = window.firebase.firestore.DocumentReference.prototype, B = window.firebase.firestore.WriteBatch.prototype;
      window.__real = window.__real || { d: D.delete, c: B.commit };
      const no = () => Promise.reject(Object.assign(new Error('unavailable'), { code: 'unavailable' }));
      D.delete = fails ? no : window.__real.d; B.commit = fails ? no : window.__real.c;
    }, how === 'the deletion fails');
    await N.evaluate(() => document.getElementById('ll-al-rec').click()); await sleep(500);
    const q = await inNote(N);
    ok('N ' + how + ': the question is asked, above the note', /^×?Delete your pregnancy records\?/.test(q.sheet) && q.sheetZ > 3000 && q.note, q);
    await watchFor(N, 'Quillon');
    const held = await N.evaluate(async () => { for (let i = 0; i < 3; i++) { render(); await new Promise((r) => setTimeout(r, 120)); } return state.babies.some((b) => b.name === 'Quillon'); });
    const nw = await watched(N);
    ok('N ' + how + ': a redraw behind it paints none of the family (which is still in memory)', held && nw.frames > 4 && nw.bad === 0, { held, nw });
    if (how === 'she keeps them') { ok('(she taps Keep)', await tapIn(N, 'Keep')); await sleep(500); const k = await inNote(N); ok('N ' + how + ': the question goes, the note stays', !k.sheet && k.note, k); }
    if (how === 'she deletes them' || how === 'the deletion fails') {
      ok('(she taps Delete)', await tapIn(N, 'Delete'));
      const said = await until(async () => { const x = await inNote(N); return x.toast && x.toastZ > 3000 ? x : null; }, 10000);
      ok('N ' + how + ': she is told, above the note', !!said && (/records are deleted/.test(said.toast) === (how === 'she deletes them')), said || await inNote(N));
      ok('N ' + how + ': and the server agrees', ((await adminGet('households/' + hidA + '/pregnancy/' + niaUid)) === null) === (how === 'she deletes them'));
    }
    if (how === 'she leaves before the answer') ok('(she taps Delete, then goes at once)', await tapIn(N, 'Delete'));
    await N.evaluate(() => document.getElementById('ll-al-btn').click());
    ok('N ' + how + ': "Back to sign in" takes her to the door', await atDoor(N)); await sleep(1500);
    const nd = await where(N, 'Quillon'), left = await N.evaluate(() => ({ sheet: document.getElementById('sheet').textContent, toast: document.getElementById('toast').textContent, note: !!document.getElementById('ll-access-lost') }));
    ok('N ' + how + ': and the door is clean', gone(nd) && !left.sheet && !left.toast && !left.note, { nd, left });
  }

  /* ================================================================================================ */
  console.log('F. Cora deletes her account');
  await signIn(Q, 'cora@signoutpage.test');
  ok('Cora is back in', await booted(Q, coraUid));
  await quiet(Q);
  await until(() => Q.evaluate(() => !!(state.pregnancy && (state.pregnancy.careTeam || []).length)), 10000);
  await Q.evaluate(() => { const o = document.getElementById('reportOv'); if (o) o.remove(); viewingPreg = true; pregView = 'care'; render(); }); await sleep(400);
  const fIn = await where(Q, 'Xanthe Vole');
  ok('(her midwife is on the page)', fIn.holds.includes('app'), fIn);
  await watchFor(Q, 'Xanthe Vole');
  await Q.evaluate(() => { doDeleteAccount(); });
  ok('the goodbye comes up', await Q.waitForFunction(() => !!document.getElementById('cb-del-goodbye'), { timeout: 40000 }).then(() => true, () => false), await Q.evaluate(() => document.getElementById('toast').textContent));
  await sleep(500);
  const fOut = await where(Q, 'Xanthe Vole');
  await shot(Q, 'F-goodbye');
  ok('F nothing of hers is left under it', gone(fOut), fOut);
  const fw = await watched(Q); console.log('    (frames holding her page once the deletion began: ' + JSON.stringify(fw) + ')');
  ok('F and the goodbye is still on top', await Q.evaluate(() => { const n = document.getElementById('cb-del-goodbye'); return !!n && n.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2)); }));

  /* ================================================================================================ */
  console.log('G. Ann signs back in, and everything draws again');
  await signIn(P, 'ann@signoutpage.test');
  ok('Ann boots', await booted(P, annUid)); await quiet(P);
  if (LATE) { const at = await P.evaluate(() => ({ late: window.__lateEvents === true, babies: state.babies.length, events: state.events.length })); ok('(staged: her baby is there before her entry)', at.late && at.babies === 1 && !at.events, at); }
  await has(P, { baby: 'Quillon', entry: 'evq1' });
  for (const tab of ['home', 'log', 'album', 'health']) {
    await P.evaluate((t) => go(t), tab); await sleep(250);
    ok('G her ' + tab + ' tab is drawn, with her baby and the bar below', await P.evaluate(() => { const a = document.getElementById('app'); return a.textContent.includes('Quillon') && !!a.querySelector('#scroll') && a.querySelector('#scroll').children.length > 0 && !!a.querySelector('.nav'); }));
  }
  ok('G a sheet opens as it did', await P.evaluate(() => { confirmLogout(); const s = document.getElementById('sheet'); const r = s.classList.contains('show') && /Log out\?/.test(s.textContent); closeSheet(); return r; }));

  const evs = await P.evaluate(() => ({ events: state.events.map((e) => e.id).sort(), babies: state.babies.map((b) => b.name) }));
  ok('G and what she had is all there: her baby and her entry', evs.babies.join() === 'Quillon' && evs.events.includes('evq1'), evs);

  /* ================================================================================================ */
  console.log('O. Ann loses her signal, comes back, and her sign-in is renewed: her page stays');
  await P.evaluate(() => { go('health'); window.__emptied = 0; const f = window.cubbyEmptyPage; if (f) window.cubbyEmptyPage = function () { window.__emptied++; return f.apply(this, arguments); }; });
  const stays = async (what) => {
    const w = await where(P, 'Quillon'), st = await P.evaluate(() => ({ emptied: window.__emptied, door: !!document.getElementById('llAuthOv'), nav: !!document.querySelector('#app .nav'), user: !!window.LL.auth.currentUser }));
    ok('O ' + what, w.holds.includes('app') && w.read.length > 0 && st.emptied === 0 && !st.door && st.nav && st.user, { w, st });
  };
  await P.setOfflineMode(true);
  const refused = await P.evaluate(() => window.LL.auth.currentUser.getIdToken(true).then(() => 'renewed', (e) => e.code || String(e)));
  ok('(with no signal her sign-in cannot be renewed)', refused !== 'renewed', refused);
  await P.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('offline')); });
  await sleep(2500);
  await stays('offline, with the renewal refused, her page is as it was');
  await P.evaluate(() => go('home')); await P.evaluate(() => go('health')); await sleep(300);
  await stays('and she can move about in it');
  await P.setOfflineMode(false);
  const renewed = await P.evaluate(() => window.LL.auth.currentUser.getIdToken(true).then(() => 'renewed', (e) => e.code || String(e)));
  ok('(back online it is renewed)', renewed === 'renewed', renewed);
  await sleep(1500);
  await stays('back online and renewed, the same');
  await signIn(P, 'ann@signoutpage.test'); await sleep(2500);
  ok('O signing in again as herself, over herself, does not empty it', await P.evaluate(() => window.__emptied === 0 && document.getElementById('app').textContent.includes('Quillon')));

  /* ================================================================================================ */
  console.log('L. Every kind of layer, open when her session ends');
  await givePregnancy(P, 'Xanthe Vole'); await sleep(900);
  const LAYERS = {
    'the pregnancy visit report': () => openPregDoctorReport(),
    'the trying report': () => { state.pregnancy.periodStarts = [Date.now() - 40 * 86400000]; state.pregnancy.observations = [{ id: 'ob1', at: Date.now() - 86400000, note: 'Xanthe Vole' }]; openTtcDoctorReport(undefined, true); },
    'a quick read': () => { for (const r of [].concat(READS.baby || [], READS.preg || [])) if ((r.k || []).length > 1) { openReadCarousel(r.s || r.slug); if (document.getElementById('readCarousel')) break; } },
    'a photo being framed': () => { const c = document.createElement('canvas'); c.width = c.height = 40; c.getContext('2d').fillRect(0, 0, 40, 40); return new Promise((res) => c.toBlob((b) => { openPhotoPrep(new File([b], 'Quillon.png', { type: 'image/png' }), { title: 'Quillon' }, () => {}, () => {}); res(); })); },
    'the birth screen': () => showBirthArrival(state.babies[0]),
    'the loader': () => showLoader(['Keeping this for Quillon']),
    'the family window': () => openFamily(),
    'the feedback window': () => { openFeedback(); document.getElementById('llFbText').value = 'Quillon'; },
    'a picker window': () => cuModal('<h2>Quillon</h2>'),
    'the logging guide': () => cubbyOpenGuide(),
    'the vaccine card': () => cubbyOpenVaxCard(),
    'the install card': () => openInstall(),
    'the voice sheet': () => openVoiceLog(),
    'the baby sheet': () => openBabySheet(),
    'a question waiting for an answer': () => confirmSheet({ title: 'Remove Quillon?', body: 'Xanthe Vole', confirmLabel: 'Yes', onConfirm() {}, onCancel() { window.__asked = 1; openSheet('<h2>Quillon again</h2>'); } }),
    'a toast with an undo': () => toast('Saved for Quillon', { action: { label: 'Undo', fn() {} } }),
    'a layer nobody has written yet': () => { const d = document.createElement('section'); d.setAttribute('aria-label', 'Quillon'); d.setAttribute('style', 'position:fixed;inset:0;z-index:2147483647;background:#fff'); d.innerHTML = '<input value="Xanthe Vole">Quillon'; document.body.appendChild(d); },
    'and one in the browser\'s own top layer': () => { const d = document.createElement('dialog'); d.innerHTML = 'Quillon and Xanthe Vole'; document.body.appendChild(d); d.showModal(); }
  };
  const parts = (page) => page.evaluate(() => [].filter.call(document.body.children, (e) => !/^(SCRIPT|STYLE|LINK|NOSCRIPT|TEMPLATE|IFRAME)$/.test(e.tagName) && !(e.querySelector('iframe') && !e.textContent.trim())).map((e) => (e.id || e.className || e.tagName) + (e.classList.contains('show') ? '.show' : '')).sort());
  for (const name of Object.keys(LAYERS)) {
    if (!(await P.evaluate(() => !!window.LL.auth.currentUser))) {
      await signIn(P, 'ann@signoutpage.test');
      if (!ok('(Ann is back in, for ' + name + ')', await booted(P, annUid))) break;
      await quiet(P);
      await until(() => P.evaluate(() => !!(state.pregnancy && (state.pregnancy.careTeam || []).length && state.babies.length)), 10000);
    }
    const before = await parts(P);
    const threw = await P.evaluate((src) => Promise.resolve().then(() => (0, eval)('(' + src + ')')()).then(() => '', (e) => String(e && e.message || e)), LAYERS[name].toString());
    await sleep(350);
    const open = (await parts(P)).filter((x) => !before.includes(x));
    ok('(' + name + ' opens)', !threw && open.length > 0, { threw, open });
    await P.evaluate(() => { window.LL.auth.signOut(); });
    await atDoor(P); await sleep(1100);   // long enough for whatever a closing sheet would open next
    const q = await where(P, 'Quillon'), x = await where(P, 'Xanthe Vole');
    const left = (await parts(P)).filter((k) => !/^(app|scrim|sheet|toast|llAuthOv|cubbySplash)$/.test(k));
    const front = await P.evaluate(() => { const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2); return !!(el && el.closest('#llAuthOv')); });
    ok('L ' + name + ' is gone, and the sign-in screen is in front', gone(q) && gone(x) && !left.length && front, { q, x, left, front });
  }

  /* ================================================================================================ */
  console.log('T. Things of Ann\'s still on their way when she signs out');
  await signIn(P, 'ann@signoutpage.test'); ok('Ann is back in', await booted(P, annUid)); await quiet(P); await P.evaluate(() => go('health'));
  await P.evaluate(() => {
    window.__late = []; const b = JSON.parse(JSON.stringify(state.babies[0]));
    const late = (ms, name, f) => setTimeout(() => { try { f(); window.__late.push(name); } catch (e) { window.__late.push(name + ' threw ' + e.message); } }, ms);
    window.__armLate = () => {
      late(700, 'toast', () => toast('Saved for Quillon', { action: { label: 'Undo', fn() {} } }));
      late(800, 'sheet', () => openSheet('<h2>Quillon</h2>'));
      late(900, 'page', () => { document.getElementById('app').innerHTML = '<div id="scroll">Quillon</div>'; });
      late(1000, 'layer', () => showBirthArrival(b));
      late(1100, 'photo', () => { const i = document.createElement('img'); i.alt = 'Quillon'; i.id = 'lateImg'; document.body.appendChild(i); });
      late(1200, 'redraw', () => { state.babies = [b]; state.activeBabyId = b.id; render(); state.babies = []; state.activeBabyId = null; });
    };
  });
  await P.evaluate(() => { window.LL.signOut(); window.__armLate(); });
  ok('Ann is at the door', await atDoor(P));
  await until(() => P.evaluate(() => !!document.querySelector('#llAuthOv button') && !document.querySelector('#app *')), 4000);
  await watchFor(P, 'Quillon');
  await until(() => P.evaluate(() => window.__late.length === 6), 8000); await sleep(400);
  const late = await P.evaluate(() => window.__late), tw = await watched(P), tl = await where(P, 'Quillon');
  ok('(all six arrived after she had gone)', late.join() === 'toast,sheet,page,layer,photo,redraw', late);
  ok('T no painted frame held any of them', tw.frames > 4 && tw.bad === 0, tw);
  ok('T and none is left', gone(tl) && !(await P.evaluate(() => !!document.getElementById('lateImg'))), tl);

  /* ================================================================================================ */
  console.log('K. Bea signs in after her, and everything the app draws works for her');
  await signIn(P, 'bea@signoutpage.test'); ok('Bea boots', await booted(P, beaUid)); await quiet(P);
  await giveBaby(P, 'Quillon'); await givePregnancy(P, 'Xanthe Vole'); await sleep(900);
  const errsBefore = errs.length;
  for (const name of Object.keys(LAYERS)) {
    await P.evaluate(() => { try { closeSheet(); } catch (e) {} hideToast(); [].slice.call(document.body.children).forEach((e) => { if (!/^(SCRIPT|STYLE|LINK|NOSCRIPT|TEMPLATE|IFRAME)$/.test(e.tagName) && !['app', 'scrim', 'sheet', 'toast', 'cubbySplash'].includes(e.id)) e.remove(); }); });
    await sleep(120);
    const before = await parts(P);
    const threw = await P.evaluate((src) => Promise.resolve().then(() => (0, eval)('(' + src + ')')()).then(() => '', (e) => String(e && e.message || e)), LAYERS[name].toString());
    await sleep(350);
    const open = (await parts(P)).filter((x) => !before.includes(x));
    ok('K ' + name + ' opens and stays open for her', !threw && open.length > 0, { threw, open });
  }
  ok('K with no error', errs.length === errsBefore, errs.slice(errsBefore));

  /* ================================================================================================ */
  console.log('S. Ann signs in over Bea, with no sign-in screen in between');
  await P.evaluate(() => { [].slice.call(document.body.children).forEach((e) => { if (e.tagName === 'DIALOG' || e.tagName === 'SECTION') e.remove(); }); });
  await P.evaluate(() => { state.babies[0].name = 'Bramwell'; persist(); viewingPreg = false; go('home'); }); await sleep(900);
  ok('(Bea\'s page is drawn)', (await where(P, 'Bramwell')).holds.includes('app'));
  await watchFor(P, 'Bramwell');
  await signIn(P, 'ann@signoutpage.test'); ok('Ann boots', await booted(P, annUid)); await quiet(P); await has(P, { baby: 'Quillon', midwife: 'Xanthe Vole' });
  await sleep(2500);
  const sw = await P.evaluate(() => ({ text: document.getElementById('app').textContent.includes('Quillon') || document.getElementById('app').textContent.includes('Xanthe'), nav: !!document.querySelector('#app .nav'), scroll: (document.getElementById('scroll') || { children: [] }).children.length }));
  ok('S her page is drawn, and still there after', sw.text && sw.nav && sw.scroll > 0, sw);
  await watched(P);
  const sb = await where(P, 'Bramwell'); ok('S and nothing of Bea\'s is on it', gone(sb), sb);
  await P.evaluate(() => { viewingPreg = false; go('health'); }); await sleep(300);
  ok('S she can move about in it', await P.evaluate(() => document.getElementById('app').textContent.includes('Quillon')));

  /* ================================================================================================ */
  console.log('H. The same account in two tabs, deleted in one');
  const gilUid = await makeAccount('gil@signoutpage.test');
  const H1 = await newTab();
  await signIn(H1, 'gil@signoutpage.test');
  ok('Gil boots', await booted(H1, gilUid)); await quiet(H1); await giveBaby(H1, 'Quillon');
  await until(async () => JSON.stringify(await adminGet('households/' + await hidOf(gilUid)) || {}).includes('Quillon'), 10000);
  const H2 = await H1.browserContext().newPage();
  H2.on('pageerror', (e) => errs.push(e.message));
  await reportCrash(H2, 'his second tab');
  await H2.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await lateEvents(H2);
  await H2.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 }); await ready(H2);
  ok('(his second tab opens on the same Cubby)', await booted(H2, gilUid)); await quiet(H2); await has(H2, { baby: 'Quillon' });
  await H2.evaluate(() => go('health')); await sleep(400);
  const h2in = await where(H2, 'Quillon'); ok('(and shows the baby)', h2in.holds.includes('app'), h2in);
  await H1.bringToFront();
  await H1.evaluate(() => { go('health'); doDeleteAccount(); });
  ok('the goodbye comes up in the first', await H1.waitForFunction(() => !!document.getElementById('cb-del-goodbye'), { timeout: 40000 }).then(() => true, () => false));
  await sleep(500);
  const h1out = await where(H1, 'Quillon'); ok('H nothing of the baby is under it', gone(h1out), h1out);
  await H2.bringToFront();
  const h2out = await until(async () => { const w = await where(H2, 'Quillon'); return gone(w) ? w : null; }, 45000);
  ok('H and the second tab empties by itself', !!h2out, await where(H2, 'Quillon'));
  await shot(H2, 'H-second-tab');
  }

  /* ================================================================================================ */
  console.log('W. Una leaves with things under way, and Vic starts with a page of his own');
  const unaUid = await makeAccount('una@signoutpage.test'), vicUid = await makeAccount('vic@signoutpage.test');
  const R = await newTab();
  await R.evaluate(() => {
    // Photos and files can be made to take as long as a row needs: held, they load when it says so.
    window.__held = []; window.__hold = false;
    const Real = window.Image;
    window.Image = function (w, h) {
      const i = new Real(w, h);
      if (window.__hold) Object.defineProperty(i, 'src', { configurable: true, get() { return ''; }, set(v) { window.__held.push({ what: window.__what, go: () => { delete i.src; i.src = v; } }); } });
      return i;
    };
    const read = FileReader.prototype.readAsText;
    FileReader.prototype.readAsText = function () { const a = arguments; if (window.__hold) window.__held.push({ what: window.__what, go: () => read.apply(this, a) }); else read.apply(this, a); };
    window.__letGo = (what) => { window.__hold = false; const those = window.__held.filter((h) => !what || h.what === what); window.__held = window.__held.filter((h) => !those.includes(h)); those.forEach((h) => h.go()); return those.length; };
    window.__photo = () => { const c = document.createElement('canvas'); c.width = c.height = 60; const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 60, 60);
      return new Promise((res) => c.toBlob((b) => res(new File([b], 'una.png', { type: 'image/png' })))); };
    window.__screen = () => { const s = document.getElementById('sheet'), app = document.getElementById('app');
      return { sheet: s.classList.contains('show') ? s.textContent.trim().slice(0, 70) : '', canvas: app.querySelectorAll('canvas').length, tabs: /Photos\s*Moments\s*Keepsakes/.test(app.textContent) }; };
  });
  let unaHas = false;
  const una = async () => {
    await signIn(R, 'una@signoutpage.test'); if (!ok('(Una is in)', await booted(R, unaUid))) return false;
    await quiet(R);
    if (unaHas) return !!(await until(() => R.evaluate(() => !!(state.babies.length && state.pregnancy && (state.pregnancy.careTeam || []).length)), 10000));
    await giveBaby(R, 'Quillon'); await givePregnancy(R, 'Xanthe Vole'); await sleep(900); return unaHas = true;
  };
  const vic = async () => {
    await signIn(R, 'vic@signoutpage.test'); if (!ok('(Vic is in)', await booted(R, vicUid))) return false;
    await quiet(R); await giveBaby(R, 'Bramwell'); await givePregnancy(R, 'Ysolde Finch'); await sleep(900); return true;
  };
  const leaves = async () => { await R.evaluate(() => { try { closeSheet(); } catch (e) {} window.LL.signOut(); }); ok('(she logs out)', await atDoor(R)); await sleep(600); };

  let hers = null;
  // Her count and her timer as the server has them, wherever in her record they live.
  const onServer = async () => { const d = ((await adminGet('households/' + await hidOf(unaUid) + '/pregnancy/' + unaUid)) || {}).data || {};
    return !!(hers && d.kickOpen && d.kickOpen.count === 3 && d.kickOpen.start === hers.kickAt && d.contractionOpen && d.contractionOpen.start === hers.timerAt); };
  if (!ONLY || ONLY === 'W') {
  if (await una()) {
    const mine = await R.evaluate(async () => {
      tapKick(); tapKick(); tapKick(); closeSheet();
      toggleContraction(); closeSheet();
      openFoodPrefs(); const a = document.getElementById('customAllergy'); a.value = 'sesame'; a.dispatchEvent(new Event('input', { bubbles: true })); closeSheet();
      loadPhoto({ files: [await window.__photo()] }); await new Promise((r) => setTimeout(r, 400)); viewingPreg = false; go('album');
      surfaceDayTs = Date.now() - 3 * 86400000; surfacePicked = true;   // she is looking at an earlier day
      return { kicks: (state.pregnancy.kickOpen || {}).count, timing: !!state.pregnancy.contractionOpen, screen: window.__screen(), kickAt: state.pregnancy.kickOpen.start, timerAt: state.pregnancy.contractionOpen.start };
    });
    hers = mine;
    ok('(Una has counted 3 kicks, is timing a contraction, has typed an allergy, and has a photo open in her Album)', mine.kicks === 3 && mine.timing && mine.screen.canvas > 0 && !mine.screen.tabs, mine);
    ok('(her count and her timer are on the server)', await until(onServer, 10000)); await leaves(); await sleep(1500);
    ok('W leaving wrote nothing over them', await onServer());
  }
  if (await vic()) {
    const his = await R.evaluate(async () => {
      const out = { today: dayKey(surfaceDay()) === dayKey(Date.now()) };
      viewingPreg = false; go('album'); await new Promise((r) => setTimeout(r, 200)); out.album = window.__screen();
      openFoodPrefs(); out.allergy = document.getElementById('customAllergy').value; closeSheet();
      const t0 = Date.now();
      tapKick(); out.kicks = (state.pregnancy.kickOpen || {}).count; out.ownKicks = (state.pregnancy.kickOpen || {}).start >= t0; closeSheet();
      toggleContraction(); out.filed = (state.pregnancy.contractions || []).length; out.ownTimer = !!(state.pregnancy.contractionOpen && state.pregnancy.contractionOpen.start >= t0); closeSheet();
      return out;
    });
    await shot(R, 'W-album');
    ok('W his Album opens on his own photos', his.album.canvas === 0 && his.album.tabs, his.album);
    ok('W he is shown today', his.today, his.today);
    ok('W his allergy box is empty', his.allergy === '', his.allergy);
    ok('W his first kick is his first kick', his.kicks === 1 && his.ownKicks, his);
    ok('W his contraction timer starts with his own', his.filed === 0 && his.ownTimer, his);
    await leaves();
  }
  if (await una()) {
    await until(() => R.evaluate(() => !!(state.pregnancy.kickOpen && state.pregnancy.contractionOpen)), 10000);
    const back = await R.evaluate(() => { const k = kickResume(), c = contractionResume(); return { kicks: k && k.count, kickAt: k && k.start, timerAt: c && c.start }; });
    ok('W and Una finds her own count and timer where she left them, on the server too', back.kicks === 3 && back.kickAt === hers.kickAt && back.timerAt === hers.timerAt && await onServer(), { back, hers });
  }

  // Each of these is chosen by Una and still loading when she goes.
  const LOADS = {
    'a photo for her Album': (f) => loadPhoto({ files: [f] }),
    'a keepsake made from an entry': () => makeMomentFromPhoto(document.createElement('canvas').toDataURL(), 'Quillon', Date.now()),
    'a monthly photo': (f) => { pendingMonth = 0; handleMonthly({ files: [f], value: '' }); },
    'a photo of a meal': (f) => { openFeed(); loadFoodPhoto({ files: [f] }); },
    'a photo of an activity': (f) => { openActivity(); loadActivityPhoto({ files: [f] }); },
    'a photo for a memory card': (f) => { openMemoryCard(); cardPhoto({ files: [f] }); },
    'a photo for the birth poster': (f) => { openBirthPoster(); posterPhoto({ files: [f] }, 0); },
    'a file of older entries': () => importChoose({ files: [new File(['Quillon,feed'], 'una.csv', { type: 'text/csv' })] }),
    'a finished memory card': () => { openMemoryCard(); genCard(); },
    'a finished birth poster': () => { openBirthPoster(); genPoster(); },
    'then and now': () => { pickSel = ['up0', 'up1']; genThenNow(); },
    'the first year on one page': () => makeCollage(),
    'a monthly photo she looks at': () => viewMonthly(0),
    'a memory card going into her album': () => { cardDraft = { month: 0, photoData: null }; saveCardImg(); },
    'a poster going into her album': () => savePosterImg()
  };
  const ALL = Object.keys(LOADS), FIRST = ALL[0];
  const start = (what) => R.evaluate(async (name, src) => { try { viewingPreg = false; const f = await window.__photo(); window.__what = name;
    // Two monthly photos of hers, a card she has made, and artwork this phone has not loaded yet.
    const d = document.createElement('canvas'); d.width = d.height = 60; const u = window._lastCard = d.toDataURL('image/png');
    state.photos = [0, 1].map((n) => ({ id: 'up' + n, babyId: state.activeBabyId, photoId: 'upp' + n, slot: n, clean: true, caption: 'Quillon', createdAt: Date.now() - n * 1000 }));
    PhotoStore.map.upp0 = PhotoStore.map.upp1 = u; _ksArtImg = null; _posterArtP = null; window.useTaste = () => true;
    window.__hold = true; (0, eval)('(' + src + ')')(f); await new Promise((r) => setTimeout(r, 250)); return window.__held.some((h) => h.what === name) ? '' : 'nothing is loading'; } catch (e) { return String(e && e.message || e); } }, what, LOADS[what].toString());
  const album = () => R.evaluate(async () => { const now = window.__screen(); now.photos = state.photos.length; try { closeSheet(); } catch (e) {} viewingPreg = false; go('album'); await new Promise((r) => setTimeout(r, 200)); const a = window.__screen(); photoEditor = null; prepState = null; state.photos = []; go('home'); return { now, album: a }; });
  const nothing = (x) => !x.now.photos && !x.now.sheet && !x.now.canvas && x.album.tabs && !x.album.canvas;
  for (const when of ['just as she goes', 'once she is back herself', 'at the door', 'once Vic is in']) {
    if (!(await una())) break;
    const these = /she/.test(when) ? [FIRST] : ALL, bad = {};
    for (const what of these) { const e = await start(what); if (e) bad[what] = e; }
    ok('(' + (these.length > 1 ? 'all ' + these.length + ' things of hers are' : FIRST + ' is') + ' still loading when Una goes)', !Object.keys(bad).length, bad);
    // The page is emptied a moment before the sign-out itself is through: let it finish loading in between.
    if (when === 'just as she goes') await R.evaluate(() => { const A = window.LL.auth, real = A.signOut; A.signOut = async function () { delete A.signOut; if (A.signOut !== real) A.signOut = real; window.__between = window.__letGo(); await new Promise((r) => setTimeout(r, 500)); return real.call(A); }; });
    await leaves();
    if (when === 'just as she goes') ok('(it loaded in between)', await R.evaluate(() => window.__between > 0));
    if (when === 'at the door') { ok('(they load at the door)', await R.evaluate(() => window.__letGo()) >= ALL.length); await sleep(700); }
    if (!(await (when === 'once she is back herself' ? una : vic)())) break;
    if (!/^once/.test(when)) { const seen = await album(); ok('W what finishes loading ' + when + ' opens nothing by itself', nothing(seen), seen); }
    else for (const what of these) {
      await R.evaluate((name) => { viewingPreg = false; go('home'); window.__letGo(name); }, what); await sleep(600);
      const seen = await album(); ok('W ' + what + ' that finishes loading ' + when + ' opens nothing by itself', nothing(seen), seen);
    }
    await leaves();
  }

  // The other ways to leave: her session ends elsewhere (a second tab, a refused token), or someone signs in over her.
  for (const how of ['her session ends elsewhere', 'Vic signs in over her']) {
    if (!(await una())) break;
    ok('(a photo is open in her Album again)', await R.evaluate(async () => { viewingPreg = false; loadPhoto({ files: [await window.__photo()] }); await new Promise((r) => setTimeout(r, 400)); go('album'); return window.__screen().canvas > 0; }));
    if (how === 'her session ends elsewhere') { await R.evaluate(() => { window.LL.auth.signOut(); }); ok('(she is at the door)', await atDoor(R)); await sleep(600); }
    if (!(await vic())) break;
    const seen = await R.evaluate(async () => { viewingPreg = false; go('album'); await new Promise((r) => setTimeout(r, 200)); return window.__screen(); });
    ok('W ' + how + ': his Album opens on his own photos', !seen.canvas && seen.tabs, seen);
    await leaves();
  }
  // Work on a photo that takes a few seconds: a video being recorded, a background being cut out.
  const WORK = {
    'a video': () => { window.__given = 0; window.saveFile = () => { window.__given++; }; navigator.canShare = () => false; recordVideo(); return _recording; },
    'a cut-out': () => { window.__given = 0; window.refundTaste = () => { window.__given++; }; window.useTaste = () => true; window.getSegmenter = () => new Promise((res, rej) => setTimeout(() => rej(new Error('late')), 9000)); cutoutBackground(); return true; }
  };
  for (const what of Object.keys(WORK)) {
    if (!(await una())) break;
    const began = await R.evaluate(async (src) => { viewingPreg = false; loadPhoto({ files: [await window.__photo()] }); await new Promise((r) => setTimeout(r, 400)); go('album'); window.__t = Date.now(); return (0, eval)('(' + src + ')')(); }, WORK[what].toString());
    ok('(' + what + ' is being made when Una goes)', began === true);
    await leaves();
    if (!(await vic())) break;
    await until(() => R.evaluate(() => Date.now() - window.__t > 10500), 12000);
    const end = await R.evaluate(() => ({ given: window.__given, toast: document.getElementById('toast').classList.contains('show') ? document.getElementById('toast').textContent.trim() : '', busy: _recording }));
    ok('W ' + what + ' of hers is not handed to him, nor anything said about it', !end.given && !/video|cutout/i.test(end.toast) && !end.busy, end);
    await leaves();
  }

  }

  if (!ONLY || ONLY === 'X') {
  /* ================================================================================================ */
  console.log('X. The vaccine card, the microphone and the hints, each kept in a file of its own');
  if (BREAK) ok('(the broken copy is the one that runs)', await R.evaluate(() => window.__brokenCopy) === BREAK);
  // The phone's own reading of a photo and of her voice, answering when a row says so.
  await R.evaluate(() => {
    window.__cards = []; window.__mics = [];
    window.TextDetector = function () { this.detect = () => new Promise((res) => window.__cards.push(() => res([{ rawValue: 'Quillon' }]))); };
    window.SpeechRecognition = function () { const m = this; m.on = false; m.start = () => { m.on = true; }; m.stop = m.abort = () => { m.on = false; }; window.__mics.push(m); };
    const click = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () { if (this.type !== 'file') return click.call(this); window.__photo().then((f) => { const d = new DataTransfer(); d.items.add(f); this.files = d.files; this.dispatchEvent(new Event('change')); }); };
    window.__up = () => { const s = document.getElementById('sheet'); return { card: !!document.getElementById('vaxCard'), sheet: s.classList.contains('show') ? s.textContent.trim().slice(0, 90) : '' }; };
  });
  const reading = () => R.evaluate(async () => { const had = window.__cards.length; cubbyOpenVaxCard(); CubbyVaxCard.begin(true); for (let i = 0; i < 40 && window.__cards.length === had; i++) await new Promise((r) => setTimeout(r, 50)); return window.__cards.length; });
  const read = () => R.evaluate(async () => { const n = window.__cards.length; window.__cards.splice(0, 1).forEach((f) => f()); await new Promise((r) => setTimeout(r, 300)); return Object.assign({ n }, window.__up()); });
  const talking = () => R.evaluate(() => { window.__mics = []; openVoiceLog(); voiceListenToggle(); const m = window.__mics[0]; m.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'fed Quillon 120 ml' }], { isFinal: true })] }); return m.on && /Quillon/.test(document.getElementById('sheet').textContent); });
  const heard = () => R.evaluate(async () => { const m = window.__mics[0]; try { m.onresult && m.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'Quillon again' }], { isFinal: true })] }); } catch (e) { return { threw: e.message }; } try { m.onend && m.onend(); } catch (e) { return { threw: e.message }; } await new Promise((r) => setTimeout(r, 200)); return window.__up(); });
  const nothingUp = (x) => !x.card && !x.sheet && !x.threw;

  if (await una()) {
    ok('(her card is being read)', await reading() === 1);
    await R.keyboard.press('Escape');
    const shut = await read(); ok('X a card she closes while it is read stays closed', shut.n === 1 && nothingUp(shut), shut);
    await leaves();
  }
  for (const when of ['once Vic is in', 'once she is back herself']) {
    if (!(await una())) break;
    ok('(her card is being read, twice over, and she is talking, when Una goes)', await reading() === 1 && await reading() === 2 && await talking());
    await leaves();
    ok('X the microphone is off once she has left', await R.evaluate(() => !window.__mics[0].on));
    if (!(await (when === 'once Vic is in' ? vic : una)())) break;
    const card = await read(); ok('X her card, read ' + when + ', opens nothing by itself', card.n === 2 && nothingUp(card), card);
    if (when === 'once Vic is in') {
      const table = () => R.evaluate(() => { const v = document.getElementById('vaxCard'); return v ? v.innerHTML : ''; });
      await R.evaluate(() => { try { closeSheet(); } catch (e) {} cubbyOpenVaxCard(); CubbyVaxCard.begin(false); });
      const was = await table(), late = await read(), is = await table();
      ok('X his own card, open when hers is read, stays as he left it', late.n === 1 && /Check these against the card/.test(was) && is === was, { n: late.n, was: was.length, is: is.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 260) });
      await R.evaluate(() => CubbyVaxCard.close());
    } else await read();
    const said = await heard(); ok('X what she said, heard ' + when + ', opens nothing by itself', nothingUp(said), said);
    await R.evaluate(() => { try { CubbyVaxCard.close(); closeSheet(); } catch (e) {} });
    await leaves();
  }
  // A new portrait is put up at the latest six seconds after Save, however slow the signal: here that moment comes when the row says so.
  if (await una()) {
    ok('(Una is saving a portrait, and no answer comes)', await R.evaluate((u) => {
      const D = Object.getPrototypeOf(window.LL.db.collection('households').doc('x')), up = D.update, real = window.setTimeout;
      openBearPicker('member', u); const b = document.getElementById('cuSave'); if (!b) return 'no picker';
      D.update = () => new Promise(() => {}); window.setTimeout = (f, ms) => (ms === 6000 ? (window.__sixth = f, 0) : real(f, ms));
      try { b.click(); } finally { D.update = up; window.setTimeout = real; }
      return typeof window.__sixth === 'function'; }, unaUid) === true);
    await leaves();
    if (await vic()) {
      const put = await R.evaluate(async (u) => { hideToast(); window.__sixth(); await new Promise((r) => setTimeout(r, 200)); const t = document.getElementById('toast'); return { toast: t.classList.contains('show') ? t.textContent.trim() : '', hersInHisCircle: !!(window.LL.memberInfo || {})[u] }; }, unaUid);
      ok('X her new portrait is not put up in his Cubby', !put.toast && !put.hersInHisCircle, put); await leaves();
    }
  }
  // A hint is earned by what someone did. Each of them has earned one, and not the same one.
  const earn = (uid, what) => R.evaluate((u, w) => { sessionStorage.removeItem('cubby-teach-session'); localStorage.setItem('cubby-teach:' + u, JSON.stringify({ seen: {}, fired: { [w]: Date.now() }, day: '', spent: 0, last: 0 })); }, uid, what);
  const hint = () => R.evaluate(() => { const d = document.createElement('div'); d.innerHTML = CubbyTeachUI.homeCue(); return ((d.querySelector('.cm-t') || {}).textContent || '').trim(); });
  await earn(unaUid, 'fever');
  if (await una()) {
    const hersIs = await hint(); ok('(Una is shown a hint)', !!hersIs, hersIs);
    await R.evaluate((u) => { const mark = sessionStorage.getItem('cubby-teach-session'); localStorage.setItem('cubby-teach:' + u, JSON.stringify({ seen: {}, fired: { 'second-caregiver': Date.now() }, day: '', spent: 0, last: 0 })); return mark; }, vicUid);
    await leaves();
    if (await vic()) { const his = await hint(); ok('X Vic is shown the hint he has earned, not hers', !!his && his !== hersIs, { hers: hersIs, his }); await leaves(); }
  }

  }
  if (!ONLY || ONLY === 'Y') {
  /* ================================================================================================ */
  console.log('Y. A photo of hers is still being saved when she leaves');
  if (BREAK) ok('(the broken copy is the one that runs)', await R.evaluate(() => window.__brokenCopy) === BREAK);
  // A save has one wait, the server's answer to the photo: writing its entry down afterwards answers at once.
  // The photo itself goes to the server as always; only that answer waits until a row says so, and the app's own limit on
  // how long it waits is held too, so that nothing goes on before the answer.
  await R.evaluate(() => {
    window.__out = []; window.__settled = null;
    const put = PhotoStore.set, later = window.setTimeout;
    PhotoStore.set = function () { window.__settled = false; const done = () => { window.__settled = true; };
      window.setTimeout = function (f, ms) { return ms === 8000 ? 0 : later.apply(window, arguments); };
      try { const p = put.apply(this, arguments); Promise.resolve(p).then(done, done); return p; } finally { window.setTimeout = later; } };
    const D = Object.getPrototypeOf(window.LL.db.collection('households').doc('x')), set = D.set;
    D.set = function () { const real = set.apply(this, arguments), at = String(this.path || '').split('/');
      if (at.length !== 4 || at[2] !== 'photos') return real;
      return new Promise((yes, no) => { window.__out.push({ id: at[3], answer: () => real.then(yes, no) }); }); };
    window.__pic = () => { const c = document.createElement('canvas'); c.width = c.height = 600; const g = c.getContext('2d'); g.fillStyle = '#c96'; g.fillRect(0, 0, 600, 600); return c.toDataURL('image/jpeg', 0.7); };
  });
  const SAVES = {
    'a photo': async () => { loadPhoto({ files: [await window.__photo()] }); await new Promise((r) => setTimeout(r, 400)); savePhoto(); },
    'a monthly photo': async () => { pendingMonth = 1; handleMonthly({ files: [await window.__photo()], value: '' }); for (let i = 0; i < 40 && !prepState; i++) await new Promise((r) => setTimeout(r, 50)); prepUseAsIs(); },
    'a card': async () => { openMemoryCard(1); await new Promise((r) => setTimeout(r, 600)); window._lastCard = window.__pic(); saveCardImg(); },
    'a poster': async () => { window._lastCard = window.__pic(); savePosterImg(); },
    'an entry with a photo': async () => { openActivity(); activityDraft.activity = 'Quillon swims'; activityDraft.photoData = window.__pic(); renderActivitySheet(); saveActivity(); }
  };
  // Where one photo is named: this phone's memory and screen, and one family's record and photos on the server.
  const onPhone = (id) => R.evaluate((id) => { const s = document.getElementById('sheet'), t = document.getElementById('toast'), n = (l) => (l || []).filter((x) => x && x.photoId === id).length;
    return { rows: n(state.photos) + n(state.events), picture: !!(PhotoStore.map || {})[id], editor: !!photoEditor, sheet: s.classList.contains('show') ? s.textContent.trim().slice(0, 80) : '', toast: t.classList.contains('show') ? t.textContent.trim() : '',
      name: [].some.call(document.body.children, (e) => !/^(SCRIPT|STYLE|NOSCRIPT)$/.test(e.tagName) && e.textContent.includes('Quillon')) }; }, id);
  const onServerFor = async (uid, id) => { const hid = await hidOf(uid), doc = [await adminGet('households/' + hid), await adminList('households/' + hid + '/events')];   // the album in the record, an entry in its own document
    return { rows: JSON.stringify(doc).split(JSON.stringify(id)).length - 1, picture: !!(await adminGet('households/' + hid + '/photos/' + id)) }; };
  const starts = async (what) => {
    const n = await R.evaluate(async (src) => { try { closeSheet(); hideToast(); } catch (e) {} window.__out = []; window.__settled = null; viewingPreg = false; go('album'); await (0, eval)('(' + src + ')')();
      for (let i = 0; i < 60 && !window.__out.length; i++) await new Promise((r) => setTimeout(r, 50)); return window.__out.map((o) => o.id); }, SAVES[what].toString());
    ok('(' + what + ' is on its way to the server, and no answer yet)', n.length === 1, n); return n[0];
  };
  const open = () => R.evaluate(() => window.__out.length === 1 && window.__settled === false);
  /* The answer has to reach the page before anything is judged: a busy machine once took longer than the 1.5 s this waited.
     Up to 15 s for that, then the same 1.5 s as before for what the page does with it: a save goes out a third of a second later. */
  const answers = async () => { const n = await open(); await R.evaluate(() => window.__out.splice(0).forEach((x) => x.answer()));
    for (let i = 0; i < 60 && !(await R.evaluate(() => window.__settled === true)); i++) await sleep(250);
    await sleep(1500); return n && await R.evaluate(() => window.__settled === true); };

  for (const what of Object.keys(SAVES)) {
    if (!(await una())) break;
    const id = await starts(what); if (!id) break;
    await leaves(); const atLeaving = await open();
    if (!(await vic())) break;
    // His baby is his own, and the picture did reach the family it was taken for.
    await R.evaluate(() => { state.babies[0].id = 'bv1'; state.activeBabyId = 'bv1'; state.events.forEach((e) => { e.babyId = 'bv1'; }); persist(); viewingPreg = false; go('album'); }); await sleep(900);
    const before = await onPhone(id);
    ok('(' + what + ': no answer when she left, nor now that he is in; it comes now)', atLeaving && await answers(), { atLeaving, page: await R.evaluate(() => ({ out: window.__out.length, settled: window.__settled })) });
    const his = await onPhone(id), server = await onServerFor(vicUid, id);
    ok('Y ' + what + ' of hers is not on his phone', !his.rows && !his.picture, his);
    ok('Y ' + what + ' of hers is not in his family\'s record', !server.rows && !server.picture, server);
    ok('Y ' + what + ': he is told nothing about it, and nothing opens', !his.sheet && !his.toast && !his.name && !his.editor, { before, his });
    const hers1 = await onServerFor(unaUid, id);
    ok('Y ' + what + ': her own family\'s record names no picture it does not hold', !hers1.rows || hers1.picture, hers1);
    console.log('       (shown, not judged: her own family has ' + (hers1.picture ? 'the picture' : 'no picture') + (hers1.rows ? ' and its entry)' : ' and no entry for it)'));
    if (what === 'a photo' || what === 'an entry with a photo') {
      const O = await newTab(); await signIn(O, 'una@signoutpage.test');
      if (ok('(Una is in on another phone)', await booted(O, unaUid))) {
        await quiet(O); await sleep(1500);
        const there = await O.evaluate((id) => { const n = (l) => (l || []).filter((x) => x && x.photoId === id).length; return { inAlbum: n(state.photos), entries: n(state.events), picture: !!(PhotoStore.map || {})[id] }; }, id);
        console.log('       (shown, not judged: on another phone she has ' + JSON.stringify(there) + ')');
      }
      await O.browserContext().close();
    }
    await leaves();
  }
  // Back herself before the answer: it is her photo, and it goes where she put it.
  for (const what of ['a photo', 'an entry with a photo']) {
    if (!(await una())) break;
    const id = await starts(what); if (!id) break;
    await leaves(); const atLeaving = await open();
    if (!(await una())) break;
    ok('(' + what + ': no answer when she left, nor now that she is back; it comes now)', atLeaving && await answers(), { atLeaving, page: await R.evaluate(() => ({ out: window.__out.length, settled: window.__settled })) }); await R.evaluate(() => { try { closeSheet(); hideToast(); } catch (e) {} });
    const inBoth = async () => (await onPhone(id)).rows > 0 && (await onServerFor(unaUid, id)).rows > 0;
    await until(inBoth, 10000); await sleep(700);   // once, and still once a moment later
    const phone = await onPhone(id), server = await onServerFor(unaUid, id);
    ok('Y ' + what + ', answered once she is back herself, is in her own record once', phone.rows === 1 && server.rows === 1 && server.picture, { phone, server });
    await leaves();
  }
  // Another child is opened during the wait: the photo is the first child's.
  if (await una()) {
    await R.evaluate(() => { if (!state.babies.some((b) => b.id === 'bq2')) state.babies.push({ id: 'bq2', name: 'Linnet', dob: Date.now() - 800 * 86400000, color: '#7FA0C9' }); persist(); }); await sleep(900);
    for (const what of Object.keys(SAVES)) {
      await R.evaluate(() => switchBaby('bq1')); const id = await starts(what); if (!id) break;
      // An entry shows "Saving…" on its own button; for a picture by itself the loader lies over everything meanwhile.
      if (what !== 'an entry with a photo') { const through = await R.evaluate(() => { const o = []; for (let x = 15; x < innerWidth; x += 40) for (let y = 15; y < innerHeight; y += 40) { const e = document.elementFromPoint(x, y); if (!e || !e.closest('#loaderOv')) o.push((e && (e.id || e.className || e.tagName)) || 'nothing'); } return [...new Set(o.map(String))].slice(0, 5); });
        ok('Y ' + what + ' being saved: no tap goes through the loader to another child', !through.length, through); }
      await R.evaluate(() => switchBaby('bq2'));
      ok('(' + what + ': no answer when she opened Linnet; it comes now)', await answers());
      const on = await R.evaluate((id) => state.photos.concat(state.events).filter((x) => x.photoId === id).map((x) => x.babyId), id);
      ok('Y ' + what + ' saved while another child is opened stays with the child it was taken for', on.join() === 'bq1', on);
      await R.evaluate(() => { try { closeSheet(); hideToast(); discardPhoto(); } catch (e) {} });
    }
    await leaves();
  }
  // She has moved to another family by the time she is back: here, to Vic's. The app loads its page afresh for that, so the
  // answer has nobody left to come to. (Last here: what this section put into the page is gone with it.)
  for (const what of ['a photo']) {
    if (!(await una())) break;
    const hid = await hidOf(unaUid), hid2 = await hidOf(vicUid), id = await starts(what); if (!id) break;
    await leaves(); const atLeaving = await open(), theirs = await adminGet('households/' + hid2), her = await adminGet('users/' + unaUid);
    await adminPatch('households/' + hid2, { members: Object.assign({}, theirs.members, { [unaUid]: 'caregiver' }), memberInfo: Object.assign({}, theirs.memberInfo, { [unaUid]: { name: 'Una', relationship: 'Auntie', role: 'caregiver' } }) });
    await adminPatch('users/' + unaUid, { householdId: hid2 });
    await signIn(R, 'una@signoutpage.test');
    const moved = ok('(Una is in, in the other family)', await booted(R, unaUid) && hid2 !== hid); await quiet(R); await sleep(1500);
    if (moved) {
      const afresh = await R.evaluate(() => !window.__out); if (!afresh) await answers();
      ok('(' + what + ': no answer when she left; ' + (afresh ? 'the page has been loaded afresh since' : 'it comes now') + ')', atLeaving);
      const phone = await onPhone(id), server = await onServerFor(vicUid, id);
      ok('Y ' + what + ' for the first family is not put in the other one', !phone.rows && !server.rows && !server.picture, { phone, server });
      const first = JSON.stringify([await adminGet('households/' + hid), await adminList('households/' + hid + '/events')]).includes(id), pic = !!(await adminGet('households/' + hid + '/photos/' + id));
      console.log('       (shown, not judged: the first family has ' + (pic ? 'the picture' : 'no picture') + (first ? ' and its entry)' : ' and no entry for it)'));
    }
    await adminPatch('users/' + unaUid, { householdId: her.householdId });
    await adminPatch('households/' + hid2, { members: theirs.members, memberInfo: theirs.memberInfo });
    await leaves();
  }

  }
  ok('no page errors', errs.length === 0, errs);
  console.log(`\n${fail ? 'FAIL' : 'PASS'} — ${pass} passed, ${fail} failed`);
  await browser.close(); try { serveProc.kill(); } catch (e) {}
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw', e); process.exit(1); });
