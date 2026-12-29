/* "We've updated our terms": closed on one phone, it is not said on her other one. The REAL page and store, the
 * Firestore + Auth emulators, the real rules, and a real account with its real sign-up date.
 *
 *   1  someone here before the terms' date sees it on both of her phones; Close reaches her own users doc
 *   2  her other phone, opened again from its own older copy, does not say it, not even for a moment
 *   3  the person she shares the family with still sees hers
 *   4  someone who signed up the day after never does
 *
 * --self-test: closing is not saved to the account (2 red); the phone's own older copy is taken as the answer
 * (2 red, the moment).
 *   node test/terms-note-emulator.test.js [--self-test]      Ports: FS_PORT, AUTH_PORT, WEB_PORT, HUB_PORT, LOG_PORT, WS_PORT.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 28737, AUTH_PORT = Number(process.env.AUTH_PORT) || 28738, WEB_PORT = Number(process.env.WEB_PORT) || 28739;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-termsnote';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-terms';
const SELF_TEST = process.argv.includes('--self-test');

if (!process.env.TERMS_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-termsnote-'));
  fs.copyFileSync(path.join(ROOT, 'firestore.rules'), path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'), `node ${JSON.stringify(__filename)}${SELF_TEST ? ' --self-test' : ''}`],
    { cwd: scratch, env: Object.assign({}, process.env, { TERMS_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return;
}

const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), PAGE = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
const EDITION = (/const TERMS_EDITION='(\d{4}-\d\d-\d\d)'/.exec(PAGE) || [])[1] || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const stop = Date.now() + ms; for (;;) { const v = await Promise.resolve(fn()).catch(() => null); if (v || Date.now() > stop) return v || null; await sleep(150); } };
const DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
const val = (v) => (typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'boolean' ? { booleanValue: v }
  : Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } });
const write = async (p, o) => { const r = await fetch(DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: val(o).mapValue.fields }) }); if (!r.ok) throw new Error('admin write ' + r.status); };
const seenOf = async (uid) => { const r = await fetch(DOCS + 'users/' + uid, { headers: ADMIN }); const f = ((await r.json()).fields || {}); return { termsSeen: (f.termsSeen || {}).stringValue || '', householdId: (f.householdId || {}).stringValue || '' }; };

(async () => {
  let browser, serve;
  const run = async (tag, store, say) => {
    const res = [], ok = (n, c, x) => { res.push([n, !!c]); if (say) console.log((c ? '  ok   ' : '  FAIL ') + n + (c || x === undefined ? '' : '  ' + JSON.stringify(x).slice(0, 400))); };
    const HH = 'hh-' + tag, uid = (w) => w + tag, mail = (w) => `${w}.${tag}@terms.test`, old = Date.parse(EDITION) - 30 * 864e5;
    // The sign-up date is the emulator's own, given when the account is imported.
    const batch = async (users) => { const r = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts:batchCreate`, { method: 'POST', headers: ADMIN, body: JSON.stringify({ users }) }).then((x) => x.json()); if (r.error && r.error.length !== 0) throw new Error(JSON.stringify(r)); };
    await batch(['mia', 'dan', 'new'].map((w) => ({ localId: uid(w), email: mail(w), emailVerified: true, createdAt: String(w === 'new' ? Date.parse(EDITION) + 25 * 36e5 : old) })));
    for (const w of ['mia', 'dan', 'new']) {
      await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts:update`, { method: 'POST', headers: ADMIN, body: JSON.stringify({ localId: uid(w), password: PW }) });
      await write('users/' + uid(w), { householdId: HH });
    }
    const members = { [uid('mia')]: 'owner', [uid('dan')]: 'caregiver', [uid('new')]: 'caregiver' };
    await write('households/' + HH, { ownerId: uid('mia'), members, memberInfo: Object.fromEntries(Object.keys(members).map((u) => [u, { name: u, relationship: 'Family', role: members[u] }])),
      app: { babies: [{ id: 'bo000000001', name: 'Bo', color: '#8fb8a8', birth: Date.now() - 400 * 864e5, country: 'who' }] } });
    const phone = async (w) => {
      const ctx = await browser.createBrowserContext({ downloadBehavior: require(path.join(ROOT, 'tools', 'gate_downloads.js')).downloadBehavior() });
      const P = await ctx.newPage();
      await P.setRequestInterception(true); await P.setBypassServiceWorker(true);
      P.on('request', (rq) => (store && /\/app\/store-firebase\.js(\?|$)/.test(rq.url()) ? rq.respond({ status: 200, contentType: 'application/javascript', body: store }) : rq.continue()));
      // Its answer, at any moment of the page's life: does the note's own function ever draw anything?
      await P.evaluateOnNewDocument(() => { window.__said = 0; const t = setInterval(() => { try { if (typeof termsNote === 'function' && termsNote()) window.__said++; } catch (e) {} }, 15); });
      P.open = async () => {
        await P.goto(`http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await P.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
        if (!P.__in) { await P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), mail(w), PW); P.__in = true; }
        return P.waitForFunction(() => !!(window.LL && window.LL.householdId && window.LL.hhBooted && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
      };
      P.up = await P.open();
      P.says = () => P.evaluate(() => window.__said > 0);
      P.now = () => P.evaluate(() => !!termsNote());
      P.done = () => ctx.close();
      return P;
    };
    const [A, B, D, N] = await Promise.all(['mia', 'mia', 'dan', 'new'].map(phone));
    ok('(all four phones open)', A.up && B.up && D.up && N.up);
    const made = await N.evaluate(() => window.LL.auth.currentUser.metadata.creationTime);
    ok('(the accounts carry the sign-up dates they were given)', Date.parse(made) === Date.parse(EDITION) + 25 * 36e5 && await A.evaluate((o) => Date.parse(window.LL.auth.currentUser.metadata.creationTime) < o, Date.parse(EDITION)), made);
    const both = [await until(() => A.now(), 8000), await until(() => B.now(), 8000)];
    ok('1 it is said on both of her phones', both[0] && both[1], both);
    await A.evaluate(() => termsClose());
    const kept = await until(async () => { const s = await seenOf(uid('mia')); return s.termsSeen === EDITION && s; }, store ? 2500 : 8000);
    ok('1 Close reaches her own account, and her family is still named there', !!kept && kept.householdId === HH, await seenOf(uid('mia')));
    // B's own copy of her users doc is from before the close.
    await B.open(); await sleep(2500);
    ok('2 opened again, her other phone does not say it, not for a moment', !(await B.says()), { said: await B.evaluate(() => window.__said) });
    ok('3 the person she shares the family with still sees his', !!(await until(() => D.now(), 5000)));
    ok('4 someone new never does', !(await N.says()));
    await Promise.all([A, B, D, N].map((p) => p.done()));
    return res;
  };
  let pass = 0, fail = 0;
  try {
    serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
    process.on('exit', () => { try { serve.kill(); } catch (e) {} });
    const served = (f) => fetch(`http://localhost:${WEB_PORT}/app/${f}`).then((r) => r.text()).catch(() => '');
    const mine = !!(await until(async () => (await served('store-firebase.js')) === STORE && (await served('')) === PAGE, 10000));
    console.log((mine ? '  ok   ' : '  FAIL ') + '(the static server serves THIS checkout)'); if (mine) pass++; else fail++;
    const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
    browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: require(path.join(ROOT, 'tools', 'gate_downloads.js')).downloadBehavior(), protocolTimeout: 120000,
      args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1',
        '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });
    const base = await run('base', null, true); pass += base.filter((r) => r[1]).length; fail += base.filter((r) => !r[1]).length;
    if (SELF_TEST) {
      console.log('\nbroken copies: each must turn its own row red');
      for (const [tag, n, a, b] of [['ma', 'closing is not saved to her account', 'db.collection(\'users\').doc(u.uid).update({ termsSeen: edition })', 'Promise.resolve()'],
        ['mb', 'this phone\'s own older copy is taken as the answer', '!(s.metadata && s.metadata.fromCache)', 'true']]) {
        if (STORE.split(a).length !== 2) throw new Error('not there once: ' + a);
        const red = (await run(tag, STORE.replace(a, () => b), false)).filter((r) => !r[1]).map((r) => r[0]), good = red.some((r) => r[0] === '2') && !red.some((r) => r[0] === '(');
        if (good) pass++; else fail++; console.log((good ? '  ok   ' : '  FAIL ') + n + ': red at ' + JSON.stringify(red));
      }
    }
  } catch (e) { fail++; console.log('  FAIL the run finished without throwing  ' + String(e && e.stack).slice(0, 500)); }
  if (browser) await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'TERMS-NOTE-EMU: FAIL' : 'TERMS-NOTE-EMU: PASS'));
  process.exit(fail ? 1 : 0);
})();
