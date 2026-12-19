/* Deleting the family's photos leaves a partner's shared pregnancy journey whole (09, Dec 2026).
 *
 * The REAL app/store-firebase.js and app/index.html against the Firestore + Auth emulators and the real rules.
 * "Photos & keepsakes" deletion now really deletes picture files, so the phone that runs it must never take one
 * that another member's live journey still shows. Her journey is not this phone's record: it arrives from her
 * own journey document, shared with him, and its pictures live either in her private photos or (left there by an
 * older build, not yet moved) in the family's circle photos.
 *
 * The family is his: he made it, so the rules let him delete any circle photo. She is a member who is expecting
 * and has shared her journey with him. Her journey has two moments: one whose picture an older build left in the
 * circle photos, also kept in the family gallery; one whose picture is in her private photos, also in the gallery.
 * The gallery also holds one picture he added and one ordinary baby picture she added.
 *
 *   P  on his phone, with her shared journey on screen, he deletes the family's photos:
 *        his and her ordinary gallery pictures are gone from the server (the deletion really deletes)
 *        her journey on the server still names both its pictures
 *        the circle copy her journey still reads stays, and her private copy stays
 *        his phone still shows her moments with their pictures, and the family gallery is empty
 *
 * --self-test then serves MUTANTS (below), each one guard out of the served app; the rows named must go red.
 *
 *   node test/photo-delete-partner-emulator.test.js [--self-test]
 *
 * Ports: FS_PORT, AUTH_PORT, WEB_PORT, HUB_PORT, LOG_PORT, WS_PORT.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8837;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9837;
const WEB_PORT = Number(process.env.WEB_PORT) || 8838;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-photodel';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-photodel';
const DAY = 86400000;
const SELF_TEST = process.argv.includes('--self-test');

let pass = 0, fail = 0;
const failed = [];
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; failed.push(n); console.log('  FAIL ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => {
  http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 }));
});

/* MUTANTS (--self-test). Each takes one guard out of the app the browser is served; each row in `red` must FAIL.
   An edit that no longer applies fails too. */
const MUTANTS = [
  { id: 'M1', what: 'the deletion takes a picture another record still names', red: ['P the circle copy her journey still reads stays'],
    edits: [['gone.forEach(id=>{ try{ if(!photoInUse(id)) PhotoStore.del(id); }catch(e){} });', 'gone.forEach(id=>{ try{ PhotoStore.del(id); }catch(e){} });']] },
  { id: 'M2', what: 'the deletion walks her pregnancy too', red: ['P the circle copy her journey still reads stays', 'P his phone still shows her moments with their pictures'],
    edits: [['const PHOTO_REF_SKIP={pregnancy:1, pregnancyArchive:1};', 'const PHOTO_REF_SKIP={};']] }
];

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.PHOTO_DEL_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-photodel-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { PHOTO_DEL_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(firebaseBin, [
      'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}${SELF_TEST ? ' --self-test' : ''}`
    ], { cwd: scratch, env, stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return;
}

/* ---------- emulator admin access (bypasses the rules) ---------- */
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
  if (typeof x === 'string') return { stringValue: x };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toValue) } };
  const f = {}; Object.keys(x).forEach((k) => { f[k] = toValue(x[k]); }); return { mapValue: { fields: f } };
}
async function adminGet(p) {
  const r = await fetch(FS_DOCS + p, { headers: ADMIN });
  if (r.status === 404) return null;
  const j = await r.json();
  return fromValue({ mapValue: { fields: j.fields || {} } });
}
async function adminIds(p) {
  const r = await fetch(FS_DOCS + p + '?pageSize=300', { headers: ADMIN }).catch(() => null);
  if (!r || !r.ok) return [];
  const j = await r.json();
  return (j.documents || []).map((d) => d.name.split('/').pop());
}
async function adminSet(p, obj) {
  const r = await fetch(FS_DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: toValue(obj).mapValue.fields }) });
  return r.ok;
}
async function adminAddMember(hid, uid, role) {
  const r = await fetch(FS_DOCS + 'households/' + hid + '?updateMask.fieldPaths=' + encodeURIComponent('members.`' + uid + '`'), { method: 'PATCH', headers: ADMIN,
    body: JSON.stringify({ fields: { members: { mapValue: { fields: { [uid]: { stringValue: role } } } } } }) });
  return r.ok;
}
async function until(fn, ms) {
  const stop = Date.now() + (ms || 10000);
  let v;
  while (Date.now() < stop) {
    try { v = await fn(); } catch (e) { if (!/Execution context was destroyed|Cannot find context|navigated/.test(String(e && e.message))) throw e; v = null; }
    if (v) return v; await sleep(120);
  }
  return v;
}

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const ID = { legacy: 'ph-bump-legacy', priv: 'ph-bump-private', his: 'ph-his-gallery', hers: 'ph-her-gallery' };

(async () => {
  console.log('\ndeleting the family\'s photos leaves a partner\'s shared pregnancy journey whole; real client, real rules\n');
  const t0 = Date.now();
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')],
    { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  const REAL_STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
  const REAL_INDEX = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
  ok('(the static server serves THIS checkout\'s store-firebase.js)', (await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`).then((r) => r.text()).catch(() => '')) === REAL_STORE);
  ok('(and THIS checkout\'s index.html)', (await fetch(`http://localhost:${WEB_PORT}/app/index.html`).then((r) => r.text()).catch(() => '')) === REAL_INDEX);

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const appUrl = () => `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;

  const run = async (servedIndex, tag) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    await page.setBypassServiceWorker(true);
    if (servedIndex) {
      await page.setRequestInterception(true);
      page.on('request', (rq) => {
        if (rq.isNavigationRequest() && /^\/app\/(index\.html)?$/.test(new URL(rq.url()).pathname)) rq.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: servedIndex });
        else rq.continue();
      });
    }
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const makeAccount = async (who) => {
      const email = `${who}.${tag}@photodel.test`;
      const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`,
        { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true }) }).then((r) => r.json()).catch(() => ({}));
      if (!made.localId) throw new Error('could not make the emulator account: ' + JSON.stringify(made).slice(0, 200));
      return { email, uid: made.localId };
    };
    const booted = () => page.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 40000 }).then(() => true, () => false);

    /* He signs in and his family boots: he made it, so he is its owner. */
    const him = await makeAccount('dev');
    const her = await makeAccount('mira');
    await page.goto(appUrl(), { waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
    await page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p), him.email, PW);
    ok('(he boots into a family of his own)', await booted());
    const hid = await page.evaluate(() => window.LL.householdId);
    const hh = 'households/' + hid;

    /* She is in his family, expecting, and has shared her journey with him. One moment's picture an older build
       left in the family's circle photos; the other's is in her private photos. */
    const now = Date.now();
    ok('(she is a member of his family)', await adminAddMember(hid, her.uid, 'partner'));
    ok('(her journey, shared with him)', await adminSet(hh + '/pregnancy/' + her.uid, {
      ownerUid: her.uid, sharedWith: [him.uid], updatedAt: now,
      data: { id: 'j-mira', stage: 'expecting', dueDate: now + 120 * DAY, lmp: now - 160 * DAY, cycleLen: 28, appts: [], createdAt: now - 60 * DAY,
        moments: [{ id: 'pm1', week: 14, photoId: ID.legacy, note: 'first bump', at: now - 40 * DAY }, { id: 'pm2', week: 20, photoId: ID.priv, note: 'scan day', at: now - 10 * DAY }] }
    }));
    ok('(the picture an older build left in the circle)', await adminSet(hh + '/photos/' + ID.legacy, { data: PNG, authorId: her.uid }));
    ok('(her private picture)', await adminSet(hh + '/pregnancy/' + her.uid + '/photos/' + ID.priv, { data: PNG2, authorId: her.uid }));
    ok('(her ordinary baby picture in the circle)', await adminSet(hh + '/photos/' + ID.hers, { data: PNG, authorId: her.uid }));
    ok('(his picture in the circle)', await adminSet(hh + '/photos/' + ID.his, { data: PNG2, authorId: him.uid }));

    /* His phone opens again with her in the family, so it reads her journey. */
    await page.reload({ waitUntil: 'networkidle2' });
    ok('(his phone boots again)', await booted());
    const shows = () => page.evaluate((ID) => {
      const p = state.pregnancy || {};
      return { owner: p.ownerUid || null, moments: (p.moments || []).map((m) => ({ photoId: m.photoId, shown: !!(m.photoId && PhotoStore.map[m.photoId]) })) };
    }, ID);
    const ready = await until(async () => { const s = await shows(); return s.moments.length === 2 && s.moments.every((m) => m.shown) ? s : null; }, 20000);
    ok('(his phone shows her shared journey, both pictures)', !!ready && ready.owner === her.uid, ready || await shows());

    /* The family gallery: both bump pictures were saved to it as keepsakes, beside one picture each of theirs. */
    await page.evaluate((ID) => {
      try { closeSheet(); } catch (e) {}
      const t = Date.now();
      state.photos = [ID.legacy, ID.priv, ID.his, ID.hers].map((pid, i) => ({ id: 'g' + i, babyId: state.activeBabyId || null, photoId: pid, at: t - i * 1000 }));
      persist();
    }, ID);
    await sleep(800);

    console.log('\nP  on his phone, with her shared journey on screen, he deletes the family\'s photos');
    await page.evaluate(() => { executeScopedDelete({ photos: true }); persist(); });
    const circleGone = await until(async () => { const ids = await adminIds(hh + '/photos'); return ids.indexOf(ID.his) < 0 && ids.indexOf(ID.hers) < 0 ? ids : null; }, 15000);
    const circle = circleGone || await adminIds(hh + '/photos');
    ok('P his and her ordinary gallery pictures are gone from the server', !!circleGone, circle);
    await sleep(1500); // anything still on its way to the server has had time to land
    const j = (await adminGet(hh + '/pregnancy/' + her.uid)) || {};
    const jm = ((typeof j.data === 'string' ? JSON.parse(j.data) : j.data) || {}).moments || [];
    ok('P her journey on the server still names both its pictures', jm.length === 2 && jm[0].photoId === ID.legacy && jm[1].photoId === ID.priv, jm);
    const circleNow = await adminIds(hh + '/photos');
    ok('P the circle copy her journey still reads stays', circleNow.indexOf(ID.legacy) >= 0, circleNow);
    ok('P and her private copy stays', !!(await adminGet(hh + '/pregnancy/' + her.uid + '/photos/' + ID.priv)));
    const after = await shows();
    ok('P his phone still shows her moments with their pictures', after.moments.length === 2 && after.moments.every((m) => m.shown), after);
    ok('P and the family gallery is empty', await page.evaluate(() => (state.photos || []).length === 0));
    await ctx.close();
  };

  await run(null, 'real');
  const realMs = Date.now() - t0;

  if (SELF_TEST) {
    console.log('\nself-test: each mutant must turn its rows red');
    const realPass = pass, realFail = fail, realFailed = failed.slice();
    let bad = 0;
    for (const m of MUTANTS) {
      let body = REAL_INDEX, applied = true;
      for (const [a, b] of m.edits) { if (body.split(a).length !== 2) { applied = false; break; } body = body.replace(a, b); }
      if (!applied) { bad++; console.log('  FAIL ' + m.id + ' (' + m.what + '): its edit no longer applies'); continue; }
      failed.length = 0;
      const quiet = console.log; console.log = () => {};
      try { await run(body, m.id.toLowerCase()); } catch (e) { failed.push('threw: ' + e.message); }
      console.log = quiet;
      const missed = m.red.filter((r) => failed.indexOf(r) < 0);
      if (missed.length) bad++;
      console.log((missed.length ? '  FAIL ' : '  ok   ') + m.id + ' ' + m.what + (missed.length ? ': still green: ' + missed.join('; ') : ''));
    }
    pass = realPass; fail = realFail + bad; failed.length = 0; realFailed.forEach((f) => failed.push(f));
  }

  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed  (the real run took ' + Math.round(realMs / 1000) + ' s)');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
