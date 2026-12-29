/* A phone that is already open when a child arrives, or goes, shows the right one. Real client, real rules, real screens.
 *
 *   B1 someone on the shared pregnancy page, when the baby is welcomed on another phone: the baby's day, without reopening.
 *   B2 the same for someone on the waiting screen, who has not been shown the pregnancy.
 *   C  the child this phone shows is no longer in the family's list: the other one, and later the first of a new list.
 *      Staged on the server: no screen of Cubby takes a single child off the list.
 *   K  a choice that is still in the list stays, whatever else arrives, and nothing is sent because of it.
 *   H  a child added here a moment ago, not sent yet, stays chosen when an answer without it arrives.
 *   L  after a loss there is no child and none is chosen: the calm screen, on the other phone too.
 *
 *   "The baby's day" is the home the code draws, Today: its sentence about the day, its quick logs and its bar. The Home
 *   from before said "Last feed" in that place; the way back to it through config/app has a suite of its own
 *   (test/home-way-back-emulator.test.js), and after a loss the calm screen is neither.
 *
 *   node test/open-phone-baby-emulator.test.js [--self-test]     OPEN_ONLY=B1,K for some rows
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8907, AUTH_PORT = Number(process.env.AUTH_PORT) || 9907, WEB_PORT = Number(process.env.WEB_PORT) || 8908;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-openphone';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-open';
const SELF_TEST = process.argv.includes('--self-test');
const RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

if (!process.env.OPEN_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-openphone-'));
  fs.writeFileSync(path.join(scratch, 'firestore.rules'), RULES);
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'), `node ${JSON.stringify(__filename)}${SELF_TEST ? ' --self-test' : ''}`],
    { cwd: scratch, env: Object.assign({}, process.env, { OPEN_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  return;
}

let pass = 0, fail = 0, inCopy = false, red = [];
const ok = (n, c, extra) => {
  const at = inCopy ? '     |  ' : '  ';
  if (c) { pass++; if (!inCopy) console.log(at + 'ok   ' + n); return; }
  fail++; red.push(n); console.log(at + (inCopy ? 'red  ' : 'FAIL ') + n + (extra === undefined ? '' : '\n' + at + '     got: ' + JSON.stringify(extra).slice(0, 700)));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const stop = Date.now() + ms; for (;;) { const v = await Promise.resolve(fn()).catch(() => null); if (v || Date.now() > stop) return v || null; await sleep(150); } };
const DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
const val = (v) => v === null ? { nullValue: null } : typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : typeof v === 'boolean' ? { booleanValue: v }
  : Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } };
const plain = (v) => 'nullValue' in v ? null : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? Number(v.doubleValue) : 'booleanValue' in v ? v.booleanValue
  : 'timestampValue' in v ? v.timestampValue : 'arrayValue' in v ? (v.arrayValue.values || []).map(plain) : fields((v.mapValue || {}).fields);
const fields = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, x]) => [k, plain(x)]));
// A record, null where there is none, or an error that must never read as "nothing there".
const read = async (p) => { const r = await fetch(DOCS + p, { headers: ADMIN }); if (r.status === 404) return null; if (r.status !== 200) throw new Error('admin read ' + r.status); return fields((await r.json()).fields); };
// Another phone's word about one part of the family's record, and nothing else.
const patch = async (p, part, v) => { const r = await fetch(DOCS + p + '?updateMask.fieldPaths=app.' + part, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: { app: { mapValue: { fields: { [part]: val(v) } } } } }) }); if (!r.ok) throw new Error('admin patch ' + r.status); };
const write = async (p, o) => { const r = await fetch(DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: val(o).mapValue.fields }) }); return r.ok ? '' : (await r.text()).slice(0, 300); };

const ONLY = (process.env.OPEN_ONLY || '').split(',').filter(Boolean);

(async () => {
  console.log('\na phone that is open when a child arrives, or goes, shows the right one; real client, real rules\n');
  const serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serve.kill(); } catch (e) {} });
  const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), PAGE = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
  const served = (f) => fetch(`http://localhost:${WEB_PORT}/app/${f}`).then((r) => r.text()).catch(() => '');
  ok('(the static server serves THIS checkout)', !!(await until(async () => (await served('store-firebase.js')) === STORE && (await served('')) === PAGE, 10000)));
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 120000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });

  const run = async (tag, copy, only) => {
    const want = (R) => (!only || only.includes(R)) && (!ONLY.length || ONLY.includes(R));
    const page = async (ctx) => {
      ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const P = await ctx.newPage(); P.__down = false; P.__wire = []; P.__errs = [];
      P.on('pageerror', (e) => P.__errs.push(String(e.message).slice(0, 200)));
      await P.setRequestInterception(true);
      await P.setBypassServiceWorker(true);   // a second open would be answered from the app's cache, not with the copy a row hands it
      P.on('request', (rq) => {
        const u = rq.url(), db = u.indexOf(':' + FS_PORT + '/') >= 0;
        if (P.__down && (db || u.indexOf(':' + AUTH_PORT + '/') >= 0)) return rq.abort('internetdisconnected');
        if (db && rq.method() === 'POST' && /\/Write\/channel/.test(u)) P.__wire.push(decodeURIComponent((rq.postData() || '').replace(/\+/g, ' ').replace(/%(?![0-9A-Fa-f]{2})/g, '%25')));
        if (copy && copy.page && /\/app\/(index\.html)?(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: copy.page });
        if (copy && copy.store && /\/app\/store-firebase\.js(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'application/javascript', body: copy.store });
        rq.continue();
      });
      await P.evaluateOnNewDocument(() => { const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine'); Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return window.__netDown ? false : d.get.call(this); } }); });
      await P.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await P.goto(`http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await P.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
      return P;
    };
    const open = async (F, who, ctx) => {
      const P = await page(ctx);
      if (!ctx) await P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), F[who + 'Mail'], PW);
      P.__ok = await P.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
      return P;
    };
    const ready = (P) => until(() => P.evaluate(() => pregHealthReady()), 30000);
    const family = async (R, babies) => {
      const HH = 'hh-' + tag + R.toLowerCase(), F = { HH };
      for (const w of ['mia', 'dan']) {
        F[w + 'Mail'] = `${w}.${tag}${R.toLowerCase()}@openphone.test`;
        const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`,
          { method: 'POST', headers: ADMIN, body: JSON.stringify({ email: F[w + 'Mail'], password: PW, emailVerified: true }) }).then((r) => r.json());
        F[w] = made.localId; await write('users/' + F[w], { householdId: HH });
      }
      await write('households/' + HH, { ownerId: F.mia, members: { [F.mia]: 'owner', [F.dan]: 'caregiver' }, memberInfo: { [F.mia]: { name: 'Mia', relationship: 'Mother', role: 'owner' }, [F.dan]: { name: 'Dan', relationship: 'Father', role: 'caregiver' } }, app: { babies: babies || [] } });
      F.journey = async () => ((await read(`households/${HH}/pregnancy/${F.mia}`)) || {}).data || null;
      return F;
    };
    const start = async (P) => {
      await P.evaluate(() => { try { closeSheet(); } catch (e) {} openExpectingSetup('weeks'); document.getElementById('pgWeeks').value = '20'; document.querySelector('#sheet button[onclick="savePregnancy()"]').click(); });
      await until(() => P.evaluate(() => { const b = document.querySelector('#sheet button[onclick="confirmPregnancyAuditNone()"]'); if (b) { b.click(); return true; } return false; }), 4000);
    };
    // "Welcome our baby", by its own screen.
    const welcome = (P) => P.evaluate(() => { openWelcomeBaby(); document.getElementById('wbName').value = 'Robin'; document.querySelector('#sheet button[onclick="welcomeBaby()"]').click(); return state.activeBabyId; });
    const look = (P) => P.evaluate(() => ({ screen: document.getElementById('app').innerText.replace(/\s+/g, ' ').slice(0, 200), shown: state.activeBabyId, babies: state.babies.map((b) => b.id) }));
    const shows = async (P, id, name, ms) => { await until(async () => { const l = await look(P); return l.shown === id && l.screen.includes(name); }, ms || 8000); const l = await look(P); return { ok: l.shown === id && l.screen.includes(name), l }; };
    // Which parts of which record a phone sent, by name; and the moment it has nothing more to send of its own accord.
    const sent = (P) => P.__wire.flatMap((b) => [...b.matchAll(/"fieldPaths":\[([^\]]*)\]/g)].map((m) => m[1].replace(/"/g, '')));
    const quiet = async (P, ms) => { let n = -1, at = Date.now(); const stop = Date.now() + 30000; while (Date.now() < stop) { if (P.__wire.length !== n) { n = P.__wire.length; at = Date.now(); } else if (Date.now() - at >= ms) return true; await sleep(100); } return false; };
    const child = (id, name) => ({ id, name, color: '#8fb8a8', birth: Date.now() - 40 * 864e5, country: 'who' });
    const ada = child('ada00000001', 'Ada'), ben = child('ben00000001', 'Ben'), cleo = child('cleo0000001', 'Cleo');

    for (const [R, shares] of [['B1', true], ['B2', false], ['L', true]]) {
      if (!want(R)) continue;
      console.log('\n' + R + '. ' + (R === 'L' ? 'a loss, with someone on the shared pregnancy page' : 'the baby is welcomed, with someone on the ' + (shares ? 'shared pregnancy page' : 'waiting screen')));
      const F = await family(R), P = await open(F, 'mia');
      ok('(' + R + ': her phone opens, her health read)', P.__ok && !!(await ready(P)));
      await start(P); await until(F.journey, 15000);
      if (shares) await P.evaluate((u) => window.LL.pregSetShared([u]), F.dan);
      const Q = await open(F, 'dan'), page0 = shares ? 'Week 20' : 'Nothing for you to set up';
      ok('(' + R + ': the other phone is on that page)', !!(await until(async () => (await look(Q)).screen.includes(page0), 15000)), await look(Q));
      if (R === 'L') {
        await P.evaluate(() => endPregnancy(true));
        await until(() => Q.evaluate(() => !state.pregnancy && !!myLossHolding()), 15000); await sleep(1200);
        const l = await look(Q);
        const noDay = await Q.evaluate(() => !document.querySelector('#scroll .home-answer') && !document.querySelector('#scroll .td-answer'));   // Today is not drawn for her either
        ok('L no child is chosen, and no week, no baby and no day is on that phone', l.shown === null && !l.babies.length && !l.screen.includes('Week') && !/fresh day|Last feed|size of|Nothing logged yet/.test(l.screen) && noDay && await Q.evaluate(() => !!myLossHolding()), Object.assign({ noDay }, l));
      } else {
        const id = await welcome(P), s = await shows(Q, id, 'Robin');
        // Today, as the code has it: the sentence about a day with nothing in it yet, the quick logs under it, and Today's bar.
        const day = await Q.evaluate(() => ({ today: typeof todayOn === 'function' && todayOn(), says: ((document.querySelector('#scroll .home-answer .td-answer h2') || {}).textContent || '').trim(),
          tiles: document.querySelectorAll('#scroll .home-answer .actions .action').length, bar: [...document.querySelectorAll('.nav .nav-btn')].map((b) => b.innerText.trim()).join(' | ') }));
        ok(R + ' the other phone shows the baby\'s day, without being opened again', s.ok && day.today === true && day.says === 'Nothing logged yet.' && day.tiles > 0 && day.bar === 'Today | Moments | Health', Object.assign({ day }, s.l));
        await Q.evaluate(() => { try { go('log'); } catch (e) { window.__went = String(e.message); } }); await sleep(400);
        ok(R + ' and a tap there works', await Q.evaluate(() => !window.__went && view === 'log'), await Q.evaluate(() => window.__went || view));
      }
      ok('(' + R + ': no error on either page)', !P.__errs.length && !Q.__errs.length, P.__errs.concat(Q.__errs));
      await Q.browserContext().close(); await P.browserContext().close();
    }

    if (want('C') || want('K')) {
      console.log('\nK, C. two children, and this phone shows the second');
      const F = await family('CK', [ada, ben]), Q = await open(F, 'dan');
      await Q.evaluate((id) => switchBaby(id), ben.id);
      ok('(K: it shows the second)', (await shows(Q, ben.id, 'Ben')).ok, await look(Q));
      ok('(K: and it has nothing left to send)', await quiet(Q, 2500), sent(Q));
      if (process.env.OPEN_SAY) console.log('     it had sent, before that: ' + JSON.stringify(sent(Q)));
      Q.__wire.length = 0;
      await patch('households/' + F.HH, 'milestones', [{ id: 'mile0000001', babyId: ada.id, key: 'smile', title: 'First smile', achievedAt: Date.now() }]);
      ok('(K: something else arrives)', !!(await until(() => Q.evaluate(() => state.milestones.length === 1), 10000))); await sleep(2500);
      if (want('K')) {
        ok('K it still shows the second', (await shows(Q, ben.id, 'Ben', 500)).ok, await look(Q));
        ok('K and it sent nothing for it', !Q.__wire.length, sent(Q));
      }
      if (want('C')) {
        await patch('households/' + F.HH, 'babies', [ada]);
        let s = await shows(Q, ada.id, 'Ada'); ok('C the second is gone from the list: it shows the other one', s.ok, s.l);
        await patch('households/' + F.HH, 'babies', []); await until(() => Q.evaluate(() => !state.babies.length), 10000); await sleep(500);
        await patch('households/' + F.HH, 'babies', [cleo]);
        s = await shows(Q, cleo.id, 'Cleo'); ok('C none was left, then a new one came: it shows that one', s.ok, s.l);
      }
      ok('(C, K: no error on the page)', !Q.__errs.length, Q.__errs);
      await Q.browserContext().close();
    }

    if (want('H')) {
      console.log('\nH. a child added on this phone, and an answer that does not know it yet');
      const F = await family('H', [ada]), P = await open(F, 'mia');
      ok('(H: it shows the first)', (await shows(P, ada.id, 'Ada')).ok, await look(P)); await sleep(1200);
      // Her save waits 5 s instead of 350 ms, so the answer is here first every time.
      const id = await P.evaluate(() => { const was = window.setTimeout; window.setTimeout = function (f, ms) { return was.apply(window, [f, ms === 350 ? 5000 : ms].concat([].slice.call(arguments, 2))); };
        openAddBaby(); document.getElementById('bName').value = 'Dora'; document.getElementById('bDate').value = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10); document.querySelector('#sheet button[onclick="saveBaby()"]').click(); window.setTimeout = was; return state.activeBabyId; });
      await patch('households/' + F.HH, 'milestones', [{ id: 'mile0000002', babyId: ada.id, key: 'smile', title: 'First smile', achievedAt: Date.now() }]);
      const inTime = await until(() => P.evaluate(() => state.milestones.length === 1), 4000), there = (await read('households/' + F.HH)).app.babies.length;
      ok('(H: the answer came before her save left)', !!inTime && there === 1 && id !== ada.id, { inTime, there });
      const s = await shows(P, id, 'Dora', 1500); ok('H the one just added stays on the screen', s.ok, s.l);
      ok('H and is saved', !!(await until(async () => (await read('households/' + F.HH)).app.babies.length === 2, 12000)));
      ok('(H: no error on her page)', !P.__errs.length, P.__errs);
      await P.browserContext().close();
    }
  };

  try {
    await run('base');
    if (SELF_TEST) {
      console.log('\nbroken copies: each must turn its own row red');
      const cut = (src, a, b) => { if (src.split(a).length !== 2) throw new Error('without throwing: not found once: ' + a.slice(0, 60)); return src.replace(a, () => b); };
      const CALL = "      settleActiveBaby();\n", STAYS = "    if (state.babies.some(function (b) { return b.id === state.activeBabyId; })) return;\n";
      const COPIES = [
        ['a child is chosen only when Cubby opens', cut(STORE, CALL, ''), ['B1', 'B2', 'C']],
        ['it chooses anew at every answer', cut(STORE, STAYS, ''), ['K', 'H']],
        ['the family is told which child it shows', cut(STORE, STAYS, "    if (Date.now() - (window.__told || 0) > 1500) { window.__told = Date.now(); hhRef.update({ 'app.activeBabyId': state.activeBabyId }); }\n" + STAYS), ['K']],
        ['it chooses before her own unsent child is back in the list', cut(cut(STORE, CALL, ''), "applyingRemote = true; applyAppBlob(d.app); applyingRemote = false;\n", "applyingRemote = true; applyAppBlob(d.app); applyingRemote = false;\n" + CALL), ['H']]
      ];
      for (let i = 0; i < COPIES.length; i++) {
        const [n, copy, rows] = COPIES[i], p0 = pass, f0 = fail; if (ONLY.length && !rows.some((r) => ONLY.includes(r))) continue;
        inCopy = true; red = []; await run('m' + i, { store: copy }, rows); inCopy = false; pass = p0; fail = f0;
        const staged = red.filter((r) => r[0] === '('), hit = rows.filter((r) => red.some((x) => x.startsWith(r + ' ')));
        ok('broken copy, ' + n + ': ' + rows.join(' and ') + ' red', hit.length === rows.length && !staged.length, red);
      }
    }
  } catch (e) { inCopy = false; ok('the run finished without throwing', false, String(e && e.stack).slice(0, 500)); }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'OPEN-PHONE-BABY: FAIL' : 'OPEN-PHONE-BABY: PASS'));
  process.exit(fail ? 1 : 0);
})();
