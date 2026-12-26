/* Tidying her invite links holds nothing up. Real client, real rules; the server's answer to a commit is held by hand.
 *   QC  no link, nothing is held (the control).
 *   QL  she has a link that still waits: Cubby starts without a commit, and what she logs reaches the server at once.
 *   QK  the same, and the page is killed right after.
 *   QT  a link that was used is still tidied away: its row, and the copy only she can read.
 *   QW  a save of hers is on its way for a while: the tidying waits for it, reads nothing meanwhile, and then runs once.
 *   QB  the tidying is reading when she saves something: it lets that go first, and runs afterwards.
 *
 *   node links-tidy-emulator.test.js     LINKS_ONLY=QL for some rows
 *   --self-test: the store with one half taken out at a time; the row for that half must turn red.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8947, AUTH_PORT = Number(process.env.AUTH_PORT) || 9947, WEB_PORT = Number(process.env.WEB_PORT) || 8948;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-links-tidy';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-list';
const SELF_TEST = process.argv.includes('--self-test');
const RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

if (!process.env.LINKS_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-links-tidy-'));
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
    { cwd: scratch, env: Object.assign({}, process.env, { LINKS_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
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
const setRules = async (content) => { const r = await fetch(`http://localhost:${FS_PORT}/emulator/v1/projects/${PAGE_PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) }); return r.status; };
const write = async (p, o) => { const r = await fetch(DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: val(o).mapValue.fields }) }); return r.ok ? '' : (await r.text()).slice(0, 300); };

const ONLY = (process.env.LINKS_ONLY || '').split(',').filter(Boolean);

(async () => {
  console.log('\ntidying her invite links; real client, real rules\n');
  const serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serve.kill(); } catch (e) {} });
  const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), PAGE = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8'), EXTRAS = fs.readFileSync(path.join(ROOT, 'app', 'cubby-extras.js'), 'utf8');
  const between = (src, a, b, c) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0 || src.indexOf(a, i + 1) >= 0) throw new Error('without throwing: not found once: ' + a); return src.slice(0, i) + c + src.slice(j); };
  // The claim as builds before this one have it: onto this phone's list, and saved.
  const CLAIM = "  function claimBabies() {\n    var bs;\n    try { bs = (state && state.babies) || []; } catch (e) { return; }\n    if (!bs.length) return;\n    var changed = false;\n    for (var i = 0; i < bs.length; i++) {\n      var b = bs[i], id = b.id || b.name || 'baby';\n      if (storedSlug('baby', id, b.avatar)) continue;\n      var slug = autoSlug('baby', id);\n      b.avatar = { art: slug, fur: TONE_FUR[toneOf(slug)] || TONE_FUR.cream, acc: 'none', auto: true };\n      changed = true;\n    }\n    if (changed) { try { persist(); } catch (e) {} }\n  }\n";
  const NEW = EXTRAS.includes('window.cubbyGiveBear = '), OLDER = NEW ? between(EXTRAS, '  function hasBear(b) {', '  window.cubbyClaimAvatar = ', CLAIM) : EXTRAS;
  const served = (f) => fetch(`http://localhost:${WEB_PORT}/app/${f}`).then((r) => r.text()).catch(() => '');
  ok('(the static server serves THIS checkout)', !!(await until(async () => (await served('store-firebase.js')) === STORE && (await served('')) === PAGE, 10000)));
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 120000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });

  const run = async (tag, copy, only) => {
    const want = (R) => (!only || only.includes(R)) && (!ONLY.length || ONLY.includes(R));
    const page = async (ctx, older, hold) => {
      ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const P = await ctx.newPage(); P.__down = false; P.__hold = hold === true; P.__held = []; P.__holdAsk = hold === 'ask'; P.__asks = 0; P.__reads = []; P.__holdRead = null; P.__heldRead = []; P.__put = []; P.__said = []; P.__sdk = []; P.__wire = []; P.__errs = [];
      // What the app says in the console; Firestore's own lines about a lost connection are not the app's.
      P.on('console', (m) => { if (/^(warn|error)/.test(m.type())) (/@firebase|Failed to load resource|net::|WebChannel/.test(m.text()) ? P.__sdk : P.__said).push(m.text().slice(0, 160)); });
      P.on('pageerror', (e) => P.__errs.push(String(e.message).slice(0, 200)));
      await P.setRequestInterception(true);
      await P.setBypassServiceWorker(true); // or a second open is answered from the app's own cache
      P.on('request', (rq) => {
        const u = rq.url(), db = u.indexOf(':' + FS_PORT + '/') >= 0;
        if (P.__down && (db || u.indexOf(':' + AUTH_PORT + '/') >= 0)) return rq.abort('internetdisconnected');
        if (db && rq.method() === 'POST' && /\/Write\/channel/.test(u)) {
          const b = decodeURIComponent((rq.postData() || '').replace(/\+/g, ' ').replace(/%(?![0-9A-Fa-f]{2})/g, '%25')); P.__wire.push(b);
          if (P.__hold && /app\.babies/.test(b)) { P.__held.push(rq); return; }
        }
        if (db && rq.method() === 'POST' && /\/documents:batchGet/.test(u)) {   // what a transaction reads, by name
          const b = rq.postData() || ''; P.__reads.push(b); if (P.__holdRead && P.__holdRead.test(b)) { P.__heldRead.push(rq); return; }
        }
        if (db && rq.method() === 'POST' && /\/documents:commit/.test(u)) { P.__asks++; P.__put.push(/"update":/.test(rq.postData() || '')); if (P.__holdAsk) { P.__held.push(rq); return; } }
        const extras = older ? OLDER : copy && copy.extras;
        if (extras && /\/app\/cubby-extras\.js(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'application/javascript', body: extras });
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
    const open = async (F, who, older, hold) => {
      const ctx = null, P = await page(ctx, older, hold);
      if (!ctx) await P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), F[who + 'Mail'], PW);
      P.__ok = await P.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
      if (copy) ok('(' + who + ': this page runs the copy)', (older && copy.extras) || await P.evaluate(() => window.__copy === 1));
      await P.evaluate(() => { window.__toasts = []; const was = window.toast; if (was) window.toast = function (t) { window.__toasts.push(String(t)); return was.apply(this, arguments); }; });
      return P;
    };
    const family = async (R, babies) => {
      const HH = 'hv-' + tag + R.toLowerCase(), F = { HH };
      for (const w of ['mia', 'dan']) {
        F[w + 'Mail'] = `${w}.${tag}${R.toLowerCase()}@links-tidy.test`;
        const made = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`,
          { method: 'POST', headers: ADMIN, body: JSON.stringify({ email: F[w + 'Mail'], password: PW, emailVerified: true }) }).then((r) => r.json());
        F[w] = made.localId; await write('users/' + F[w], { householdId: HH });
      }
      await write('households/' + HH, { ownerId: F.mia, members: { [F.mia]: 'owner', [F.dan]: 'caregiver' }, memberInfo: { [F.mia]: { name: 'Mia', relationship: 'Mother', role: 'owner' }, [F.dan]: { name: 'Dan', relationship: 'Father', role: 'caregiver' } }, app: { babies: babies || [] } });
      F.journey = async () => ((await read(`households/${HH}/pregnancy/${F.mia}`)) || {}).data || null;
      return F;
    };
    // Which parts of which record a phone sent, by name; and the moment it has nothing more to send of its own accord.
    const sent = (P) => P.__wire.flatMap((b) => [...b.matchAll(/"fieldPaths":\[([^\]]*)\]/g)].map((m) => m[1].replace(/"/g, '')));
    const quiet = async (P, ms) => { let n = -1, at = Date.now(); const stop = Date.now() + 30000; while (Date.now() < stop) { if (P.__wire.length + P.__asks !== n) { n = P.__wire.length + P.__asks; at = Date.now(); } else if (Date.now() - at >= ms) return true; await sleep(100); } return false; };
    const child = (id, name) => ({ id, name, color: '#8fb8a8', birth: Date.now() - 40 * 864e5, country: 'who' });
    const ada = child('ada00000001', 'Ada');

    // When the family's record was last written, by anyone.
    const stamp = async (F) => (await (await fetch(DOCS + 'households/' + F.HH, { headers: ADMIN })).json()).updateTime;
    const list = async (F) => ((await read('households/' + F.HH)).app.babies || []);
    const held = (P) => P.evaluate(() => state.babies.map((b) => ({ id: b.id, name: b.name, fullName: b.fullName || '', bear: (b.avatar || {}).art || '' })));
    const brief = (l) => l.map((b) => ({ id: b.id, name: b.name, fullName: b.fullName || '', bear: (b.avatar || {}).art || b.bear || '' }));
    const add = (P, name) => P.evaluate((n) => { try { closeSheet(); } catch (e) {} openAddBaby(); document.getElementById('bName').value = n; document.getElementById('bDate').value = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10); document.querySelector('#sheet button[onclick="saveBaby()"]').click(); return state.activeBabyId; }, name);
    // A child on the list without a bear, as an older build leaves one.
    const bare = async (F, ...names) => { const now = await list(F), more = names.map((n, i) => ({ id: 'bare' + i + n.toLowerCase(), name: n, color: '#C97FA0', birth: Date.now() - 5 * 864e5, country: 'who' })); await patch('households/' + F.HH, 'babies', now.concat(more)); return more.map((b) => b.id); };
    const correct = (P, id, name) => P.evaluate((i, n) => { if (state.activeBabyId !== i) switchBaby(i); openBirthDetails(); document.getElementById('dName').value = n; document.querySelector('#sheet button[onclick^="saveBabyDetails("]').click(); }, id, name);
    // `knows`: the phone notices that it has no signal. Without it nothing gets through, and it still believes it does.
    const signal = async (P, on, knows) => { P.__down = !on; if (!knows) return; await P.setOfflineMode(!on); await P.evaluate((o) => { window.__netDown = !o; window.dispatchEvent(new Event(o ? 'online' : 'offline')); }, on).catch(() => {}); };
    const letGo = async (P) => { P.__hold = P.__holdAsk = false; for (const rq of P.__held.splice(0)) await rq.continue().catch(() => {}); };
    const two = async (R, who) => {
      const F = await family(R, [ada]), P = await open(F, 'mia', who === 'mia'); ok('(' + R + ': Mia has Cubby open, nothing left to send)', P.__ok && await quiet(P, 3200), sent(P));
      const Q = await open(F, 'dan', who === 'dan'); ok('(' + R + ': so has Dan)', Q.__ok && await quiet(Q, 3200) && await quiet(P, 800), sent(Q));
      const first = brief(await list(F)); ok('(' + R + ': the child who was there has a bear)', first.length === 1 && !!first[0].bear, first);
      for (const X of [P, Q]) { X.__wire.length = X.__put.length = 0; X.__asks = 0; X.__said.length = X.__sdk.length = 0; await X.evaluate(() => { window.__toasts.length = 0; }); }
      return { F, P, Q };
    };
    const settle = async (P, Q) => { await quiet(Q, 3500); await quiet(P, 3500); await quiet(Q, 500); await sleep(300); };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const booted = (P) => P.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && (state.babies || []).length && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
    const feeds = async (F) => { const l = await fetch(DOCS + 'households/' + F.HH + '/events', { headers: ADMIN }).then((x) => x.json()); return (l.documents || []).map((d) => fields(d.fields)).filter((e) => e.type === 'feed').length; };
    const onPhone = (P) => P.evaluate(() => ({ feeds: (state.events || []).filter((e) => e.type === 'feed').length, name: (state.babies[0] || {}).fullName || '' }));
    const outbox = (P) => P.evaluate(() => Object.keys(localStorage).filter((k) => /outbox/i.test(k)).map((k) => k.slice(0, 24) + ': ' + localStorage.getItem(k).length + ' signs'));
    const row = 'r_ABCDEFGHIJKLMNOP', link = async (R, F, used) => {
      const at = Date.now(), end = at + 7 * 864e5, token = 'tok' + tag + R + 'abcdefghijklmnopqrstuvwxyz';
      await write('inviteLinks/' + token, Object.assign({ householdId: F.HH, role: 'caregiver', rowId: row, createdAt: at, expiresAt: end, createdBy: F.mia }, used ? { usedBy: F.dan, usedAt: at } : {})); await write('households/' + F.HH + '/ownerLinks/' + row, { token, at, expiresAt: end });
      const h = await fetch(DOCS + 'households/' + F.HH + '?updateMask.fieldPaths=pendingLinks', { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: { pendingLinks: val({ [row]: { role: 'caregiver', relationship: 'Nanny', at, expiresAt: end } }) } }) }); ok('(' + R + ': she has an invite link' + (used ? ', and it was used' : '') + ')', h.ok);
    };
    const links = async (F) => [Object.keys((await read('households/' + F.HH)).pendingLinks || {}).length, (await read('households/' + F.HH + '/ownerLinks/' + row)) ? 1 : 0];
    const log = (P) => P.evaluate(() => { commitEvent({ type: 'feed', method: 'bottle', amount: 90, unit: 'ml', time: Date.now(), babyId: state.activeBabyId }); });
    const there = async (F) => [await feeds(F), ((await list(F))[0] || {}).fullName || ''], both = (x) => x[0] === 1 && x[1] === 'Ada Rose';
    for (const [R, what] of [['QC', 'no link, nothing is held'], ['QL', 'a link that still waits'], ['QK', 'the same, and the page is killed']]) {
      if (!want(R)) continue;
      console.log('\n' + R + '. ' + what);
      const F = await family(R, [ada]); if (R !== 'QC') await link(R, F, false);
      const P = await open(F, 'mia', false, 'ask'), ctx = P.browserContext(); ok('(' + R + ': Cubby is open)', P.__ok);
      if (R !== 'QC') ok('(' + R + ': her phone knows the link)', !!(await until(() => P.evaluate((r) => !!((window.LL.ownerLinks || {})[r]), row), 15000)));
      await sleep(8000); ok(R + ' Cubby starts without a commit', P.__asks === 0, P.__asks);
      await log(P); await correct(P, ada.id, 'Ada Rose'); ok(R + ' what she logs and corrects is on the server while Cubby is still open', !!(await until(async () => both(await there(F)), 10000)), await there(F));
      if (R !== 'QC') ok(R + ' and the link still waits', String(await links(F)) === '1,1', await links(F));
      const keep = await ctx.newPage(); if (R !== 'QK') { await P.goto('about:blank').catch(() => {}); await sleep(500); } await P.close();
      const N = await page(ctx, false, false); ok('(' + R + ': she opens it once more)', await booted(N)); await sleep(2500); await until(async () => { const t = await onPhone(N); return t.feeds === 1 && t.name === 'Ada Rose'; }, 10000); const then = await onPhone(N);   // children and entries come by two listeners, in either order
      ok(R + ' and both are there when she opens Cubby again', then.feeds === 1 && then.name === 'Ada Rose', then);
      ok('(' + R + ': no error on the page)', !P.__errs.length && !N.__errs.length, P.__errs.concat(N.__errs)); await keep.close(); await ctx.close();
    }
    if (want('QT')) {
      console.log('\nQT. a link that was used'); const F = await family('QT', [ada]); await link('QT', F, true); ok('(QT: its row and her copy are there)', String(await links(F)) === '1,1');
      const P = await open(F, 'mia'); ok('(QT: Cubby is open)', P.__ok); ok('QT both are tidied away', !!(await until(async () => String(await links(F)) === '0,0', 20000)), await links(F)); ok('(QT: no error on the page)', !P.__errs.length, P.__errs); await P.browserContext().close();
    }
    if (want('QW')) {
      console.log('\nQW. a save of hers is on its way when there is something to tidy'); const F = await family('QW', [ada]), P = await open(F, 'mia', false, true); ok('(QW: Cubby is open and quiet)', P.__ok && await quiet(P, 4000));
      const n = P.__asks; await correct(P, ada.id, 'Ada Rose'); ok('(QW: her save is on its way)', !!(await until(() => P.__held.length, 10000)) && await P.evaluate(() => window.LL.unsaved())); await link('QW', F, true); ok('(QW: her phone knows the link)', !!(await until(() => P.evaluate((r) => !!((window.LL.ownerLinks || {})[r]), row), 15000)));
      const seen = P.__reads.length; await sleep(20000); const read2 = P.__reads.slice(seen).filter((b) => /inviteLinks|ownerLinks/.test(b)).length; ok('(QW: her save has waited all that time)', P.__held.length > 0 && await P.evaluate(() => window.LL.unsaved()));
      ok('QW nothing about her links is read meanwhile', read2 === 0, read2); ok('QW no commit goes out in front of it', P.__asks === n, [n, P.__asks]); ok('QW and nothing is tidied before it', String(await links(F)) === '1,1', await links(F)); await letGo(P);
      ok('QW her save reaches the server', !!(await until(async () => (await there(F))[1] === 'Ada Rose', 15000)), await there(F)); ok('QW and then the link is tidied away', !!(await until(async () => String(await links(F)) === '0,0', 25000)), await links(F)); await sleep(8000); ok('QW once', P.__asks === n + 1, [n, P.__asks]); ok('(QW: no error on the page)', !P.__errs.length, P.__errs); await P.browserContext().close();
    }
    if (want('QB')) {
      console.log('\nQB. she saves something while the tidying is reading'); const F = await family('QB', [ada]), P = await open(F, 'mia', false); ok('(QB: Cubby is open and quiet)', P.__ok && await quiet(P, 4000));
      const n = P.__asks; P.__holdRead = /inviteLinks/; await link('QB', F, true); ok('(QB: it is reading the link)', !!(await until(() => P.__heldRead.length, 15000)) && P.__asks === n); P.__hold = true; await correct(P, ada.id, 'Ada Rose'); ok('(QB: now her save is on its way)', !!(await until(() => P.__held.length, 10000)) && await P.evaluate(() => window.LL.unsaved()));
      P.__holdRead = null; for (const rq of P.__heldRead.splice(0)) await rq.continue().catch(() => {}); await sleep(6000); ok('QB no commit goes out in front of it', P.__asks === n && String(await links(F)) === '1,1', [n, P.__asks, await links(F)]); await letGo(P);
      ok('QB her save reaches the server', !!(await until(async () => (await there(F))[1] === 'Ada Rose', 15000)), await there(F)); ok('QB and then the link is tidied away', !!(await until(async () => String(await links(F)) === '0,0', 25000)), await links(F)); ok('(QB: no error on the page)', !P.__errs.length, P.__errs); await P.browserContext().close();
    }
  };

  const COPIES = [['it commits with nothing to write', 'QL', 'if (!todo.length && !hhArgs.length) throw tidyNothing;'], ['it reads while her save waits', 'QW', 'if (window.LL.unsaved && window.LL.unsaved()) return Promise.reject(tidyLater);'],
    ['it does not look again before it writes', 'QB', 'if (window.LL.unsaved && window.LL.unsaved()) throw tidyLater;']];
  try {
    if (!SELF_TEST) await run('base');
    else for (let i = 0; i < COPIES.length; i++) {
      const [name, R, line] = COPIES[i], before = [pass, fail]; console.log('\nCOPY ' + (i + 1) + '. ' + name + ' (' + R + ' must turn red)'); if (STORE.split(line).length !== 2) throw new Error('not found once in the store: ' + line);
      inCopy = true; red = []; await run('c' + (i + 1), { store: STORE.replace(line, '') + '\n;window.__copy = 1;\n' }, [R]); inCopy = false; [pass, fail] = before;
      ok('caught: ' + name, red.some((x) => !x.startsWith('(')) && !red.some((x) => x.startsWith('(')), red);
    }
  } catch (e) { inCopy = false; ok('the run finished without throwing', false, String(e && e.stack).slice(0, 500)); }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'LINKS-TIDY: FAIL' : 'LINKS-TIDY: PASS'));
  process.exit(fail ? 1 : 0);
})();
