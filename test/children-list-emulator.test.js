/* The children list with two phones open: what one of them changes stays, and no phone sends the list by itself.
 *
 * A child without a stored bear is drawn with one worked out from the list. Nothing saves it but a person's own change of the
 * list: a new sibling, or a bear picked for one; right before that every child keeps the bear it is drawn with. Rows ending
 * in 1: Mia adds a child by its own screen. Rows ending in 2: a child without a stored bear is on the list, as an older build
 * leaves it. Whatever Dan's phone sends about the list by itself is held on the wire until Mia's change is on the server.
 *   Z  nobody touches anything: ten quiet seconds, no save and no request about the family from either phone.
 *   N  she corrects the name.          T  she adds a twin.
 *   G  the child is taken off the list again: it does not come back. Staged on the server: no screen takes a single child off.
 *   O  as N, but Dan's phone has no signal when the child arrives; O3 the same while the phone still believes it has.
 *   F  Dan logs a feed in that moment: his save says nothing about the list.
 *   E  her own save leaves at once: nothing her phone does by itself keeps it back. A commit of a transaction is held, were there one.
 *   W  two children without a stored bear: two different ones, the same two on both phones.
 *   K1 a new sibling: every other child keeps the bear it was drawn with, also a stored one this build does not know.
 *   K2 a bear picked for a sibling, and it is the one the other child is drawn with: the other child keeps it.
 *   X1 X2  one of the phones runs an older build's claim: beside a new child of Mia's, and adding one itself.
 *   S1 S2  the very first save of a new child has its bear, from "Add a baby" and from "Welcome our baby".
 *
 *   node test/children-list-emulator.test.js [--self-test]     LIST_ONLY=N1,T2 for some rows
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8917, AUTH_PORT = Number(process.env.AUTH_PORT) || 9917, WEB_PORT = Number(process.env.WEB_PORT) || 8918;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-childlist';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-list';
const SELF_TEST = process.argv.includes('--self-test');
const RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

if (!process.env.LIST_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-childlist-'));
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
    { cwd: scratch, env: Object.assign({}, process.env, { LIST_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  return;
}

let pass = 0, fail = 0, inCopy = false, red = [];
// Lines that are not the app speaking. Chrome's own "preloaded ... but not used within a few seconds" note is one: this page
// holds every request through puppeteer's interception, and there a font preload the page names after its splash is
// fetched apart from the CSS's own request and then reported unused (without interception, Chrome pairs them and says
// nothing). Only that one sentence, about a font file, is set aside, by its text; anything else the app says still turns the row red.
const PRELOAD_NOTE = /^The resource \S+\/fonts\/\S+\.woff2 was preloaded using link preload but not used within a few seconds from the window's load event/;
const notTheApps = (t) => /@firebase|Failed to load resource|net::|WebChannel/.test(t) || PRELOAD_NOTE.test(t);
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

const ONLY = (process.env.LIST_ONLY || '').split(',').filter(Boolean);

(async () => {
  console.log('\nthe children list with two phones open; real client, real rules\n');
  const serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serve.kill(); } catch (e) {} });
  const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), PAGE = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8'), EXTRAS = fs.readFileSync(path.join(ROOT, 'app', 'cubby-extras.js'), 'utf8');
  const between = (src, a, b, c) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0 || src.indexOf(a, i + 1) >= 0) throw new Error('without throwing: not found once: ' + a); return src.slice(0, i) + c + src.slice(j); };
  // The claim as builds before this one have it: onto this phone's list, and saved.
  const CLAIM = "  function claimBabies() {\n    var bs;\n    try { bs = (state && state.babies) || []; } catch (e) { return; }\n    if (!bs.length) return;\n    var changed = false;\n    for (var i = 0; i < bs.length; i++) {\n      var b = bs[i], id = b.id || b.name || 'baby';\n      if (storedSlug('baby', id, b.avatar)) continue;\n      var slug = autoSlug('baby', id);\n      b.avatar = { art: slug, fur: TONE_FUR[toneOf(slug)] || TONE_FUR.cream, acc: 'none', auto: true };\n      changed = true;\n    }\n    if (changed) { try { persist(); } catch (e) {} }\n  }\n";
  const claims = (src, fn) => { const to = '    } catch (e) {}\n  };\n\n  function artImg('; if (src.split(to).length !== 2) throw new Error('without throwing: the end of cubbyClaimAvatar is not found once'); return src.replace(to, () => '    } catch (e) {}\n    claimBabies();\n  };\n' + fn + '\n  function artImg('); };
  const OLDER = claims(between(EXTRAS, '  function hasBear(b) {', '  window.cubbyClaimAvatar = ', ''), CLAIM).replace('window.cubbyKeepBears(); ', '');
  const served = (f) => fetch(`http://localhost:${WEB_PORT}/app/${f}`).then((r) => r.text()).catch(() => '');
  const NOTE = "The resource http://localhost:1/app/fonts/fraunces-400-latin.woff2 was preloaded using link preload but not used within a few seconds from the window's load event. Please make sure it has an appropriate `as` value and it is preloaded intentionally.";
  ok('(the console filter sets aside Chrome\'s font-preload note, and nothing else the app says)', notTheApps(NOTE) && !notTheApps(NOTE.replace('fonts/fraunces-400-latin.woff2', 'store-firebase.js')) && !notTheApps('Uncaught TypeError: x is not defined') && !notTheApps('cubby: could not save the child'));
  ok('(the static server serves THIS checkout)', !!(await until(async () => (await served('store-firebase.js')) === STORE && (await served('')) === PAGE, 10000)));
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 120000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });

  const run = async (tag, copy, only) => {
    const want = (R) => (!only || only.includes(R)) && (!ONLY.length || ONLY.includes(R));
    const page = async (ctx, older) => {
      ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const P = await ctx.newPage(); P.__down = false; P.__hold = false; P.__held = []; P.__holdAsk = false; P.__asks = 0; P.__said = []; P.__sdk = []; P.__wire = []; P.__errs = [];
      // What the app says in the console; Firestore's own lines about a lost connection are not the app's.
      P.on('console', (m) => { if (/^(warn|error)/.test(m.type())) (notTheApps(m.text()) ? P.__sdk : P.__said).push(m.text().slice(0, 160)); });
      P.on('pageerror', (e) => P.__errs.push(String(e.message).slice(0, 200)));
      await P.setRequestInterception(true);
      await P.setBypassServiceWorker(true); // or a second open is answered from the app's own cache
      P.on('request', (rq) => {
        const u = rq.url(), db = u.indexOf(':' + FS_PORT + '/') >= 0;
        if (P.__down && (db || u.indexOf(':' + AUTH_PORT + '/') >= 0)) return rq.abort('internetdisconnected');
        if (db && rq.method() === 'POST' && /\/Write\/channel/.test(u)) {
          const b = decodeURIComponent((rq.postData() || '').replace(/\+/g, ' ').replace(/%(?![0-9A-Fa-f]{2})/g, '%25')); P.__wire.push(b);
          if (P.__hold && /"app\.babies"|app\.babies/.test(b)) { P.__held.push(rq); return; }
        }
        // What a transaction asks: its read, and its commit. While the commit is under way Firestore keeps every other save of this phone back.
        if (db && rq.method() === 'POST' && /\/documents:(batchGet|commit)/.test(u)) { P.__asks++; if (P.__holdAsk && /:commit/.test(u)) { P.__held.push(rq); return; } }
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
    const open = async (F, who, older) => {
      const ctx = null, P = await page(ctx, older);
      if (!ctx) await P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), F[who + 'Mail'], PW);
      P.__ok = await P.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
      if (copy) ok('(' + who + ': this page runs the copy)', (older && copy.extras) || await P.evaluate(() => window.__copy === 1));
      await P.evaluate(() => { window.__toasts = []; const was = window.toast; if (was) window.toast = function (t) { window.__toasts.push(String(t)); return was.apply(this, arguments); }; });
      return P;
    };
    const family = async (R, babies) => {
      const HH = 'hh-' + tag + R.toLowerCase(), F = { HH };
      for (const w of ['mia', 'dan']) {
        F[w + 'Mail'] = `${w}.${tag}${R.toLowerCase()}@childlist.test`;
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
    const ada = Object.assign(child('ada00000001', 'Ada'), { avatar: { art: 'cub-cream', fur: '#EFD9B4', acc: 'none', auto: true } });

    const list = async (F) => ((await read('households/' + F.HH)).app.babies || []);
    const held = (P) => P.evaluate(() => state.babies.map((b) => ({ id: b.id, name: b.name, fullName: b.fullName || '', bear: (b.avatar || {}).art || '' })));
    const drawn = (P) => P.evaluate(() => Object.fromEntries(state.babies.map((b) => [b.id, window.cubbyBabyArtSrc(b).replace(/^.*\/|\.webp$/g, '')])));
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
      for (const X of [P, Q]) { X.__wire.length = 0; X.__asks = 0; X.__said.length = X.__sdk.length = 0; await X.evaluate(() => { window.__toasts.length = 0; }); }
      return { F, P, Q };
    };
    const settle = async (P, Q) => { await quiet(Q, 3500); await quiet(P, 3500); await quiet(Q, 500); await sleep(300); };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const all3 = async (F, P, Q) => ({ server: brief(await list(F)), mia: await held(P), dan: await held(Q), miaDraws: await drawn(P), danDraws: await drawn(Q) });
    const oneBear = (R, all) => ok(R + ' every child has one bear, the same on both phones, and nobody holds another list', same(all.server, all.mia) && same(all.server, all.dan) && same(all.miaDraws, all.danDraws) && all.server.every((b) => /^cub-/.test(all.miaDraws[b.id]) && (!b.bear || b.bear === all.miaDraws[b.id])), all);
    const done = async (R, P, Q) => { ok('(' + R + ': no error on either page)', !P.__errs.length && !Q.__errs.length, P.__errs.concat(Q.__errs)); if (process.env.LIST_SAY) console.log('     Dan sent ' + JSON.stringify(sent(Q)) + ', asked ' + Q.__asks + '; Mia sent ' + JSON.stringify(sent(P)) + ', asked ' + P.__asks + '; not the app\'s own lines, Dan: ' + JSON.stringify([...new Set(Q.__sdk)]).slice(0, 400)); await Q.browserContext().close(); await P.browserContext().close(); };
    const onServer = (F, fn, ms) => until(async () => fn(await list(F)), ms || 12000);

    const WHAT = { Z: 'nothing else happens', N: 'she corrects the name', T: 'she adds a twin', G: 'the child is taken off the list', O: 'she corrects the name while his phone has no signal' };
    for (const R of ['Z1', 'N1', 'T1', 'G1', 'O1', 'Z2', 'N2', 'T2', 'G2', 'O2', 'O3']) {
      if (!want(R)) continue;
      const K = R[0], fresh = R[1] === '1';
      console.log('\n' + R + '. ' + (fresh ? 'Mia adds a child' : 'a child without a bear') + ', two phones are open, and ' + WHAT[K] + (R === 'O3' ? ', and does not know it' : ''));
      const { F, P, Q } = await two(R);
      if ('NTG'.includes(K)) Q.__hold = true;
      const id = fresh ? await add(P, 'Robbin') : (await bare(F, 'Robbin'))[0];
      ok('(' + R + ': the child is on his phone, and on hers)', !!(await until(async () => (await held(Q)).some((b) => b.id === id) && (await held(P)).some((b) => b.id === id), 10000)));
      if (K === 'O') await signal(Q, false, R !== 'O3');
      if (K === 'Z') { if (fresh) { await quiet(P, 1500); P.__wire.length = 0; P.__asks = 0; } await sleep(10000); ok(R + ' ten quiet seconds: no save and no request about the family, from either phone', !sent(P).length && !sent(Q).length && !P.__asks && !Q.__asks, [sent(P), sent(Q), P.__asks, Q.__asks]); }
      else await sleep(4000); // past the moment in which an older build's phone looks for children without one
      let twin = '';
      if (K === 'N' || K === 'O') { await correct(P, id, 'Robin'); ok('(' + R + ': the server has the corrected name)', !!(await onServer(F, (l) => l.some((b) => b.id === id && b.fullName === 'Robin'))), brief(await list(F))); }
      if (K === 'T') { twin = await add(P, 'Toni'); ok('(' + R + ': the server has the twin)', !!(await onServer(F, (l) => l.some((b) => b.id === twin))), brief(await list(F))); }
      if (K === 'G') { await quiet(P, 1500); await patch('households/' + F.HH, 'babies', (await list(F)).filter((b) => b.id !== id)); ok('(' + R + ': it is off the list, on the server and on her phone)', (await list(F)).length === 1 && !!(await until(async () => (await held(P)).length === 1, 10000)), await held(P)); }
      const early = sent(Q); Q.__wire.length = 0; await letGo(Q);
      if (K === 'O') { await signal(Q, true, R !== 'O3'); ok('(' + R + ': his phone is back)', !!(await until(async () => (await held(Q)).some((b) => b.fullName === 'Robin') || sent(Q).length, 90000)), await held(Q)); }
      await quiet(Q, 1500); await letGo(P); await settle(P, Q);
      const all = await all3(F, P, Q), row = (l) => l.find((b) => b.id === id) || {};
      if (K === 'N' || K === 'O') { ok(R + ' the corrected name is still on the server', row(all.server).fullName === 'Robin', all); ok(R + ' and on both phones', row(all.mia).fullName === 'Robin' && row(all.dan).fullName === 'Robin', all); }
      if (!fresh && 'NTGO'.includes(K)) ok(R + ' and his phone sent nothing about the list', !sent(Q).concat(early).some((m) => m.includes('app.babies')), early);
      if (K === 'O') ok(R + ' and his phone said nothing about it, to anyone', !sent(Q).some((m) => m.includes('app.babies')) && !Q.__said.length && !(await Q.evaluate(() => window.__toasts.length)), [sent(Q), Q.__said]);
      if (K === 'T') ok(R + ' both children are still on the server, and on both phones', [all.server, all.mia, all.dan].every((l) => l.length === 3 && l.some((b) => b.id === twin) && l.some((b) => b.id === id)), all);
      if (K === 'G') ok(R + ' it does not come back, on the server or on either phone', [all.server, all.mia, all.dan].every((l) => l.length === 1), all);
      oneBear(R, all); await done(R, P, Q);
    }

    if (want('F')) {
      console.log('\nF. a child without a stored bear, and Dan logs a feed in that moment');
      const { F, P, Q } = await two('F'); Q.__hold = true;
      const [id] = await bare(F, 'Robbin'); ok('(F: the child is on his phone)', !!(await until(async () => (await held(Q)).some((b) => b.id === id), 10000))); await sleep(4000);
      await Q.evaluate((i) => { commitEvent({ type: 'feed', method: 'bottle', amount: 90, unit: 'ml', time: Date.now(), babyId: i }); state.settings.unit = state.settings.unit === 'oz' ? 'ml' : 'oz'; persist(); }, ada.id); await sleep(1500);
      await correct(P, id, 'Robin'); ok('(F: the server has the corrected name)', !!(await onServer(F, (l) => l.some((b) => b.id === id && b.fullName === 'Robin'))));
      ok('F his feed and his setting went out, and nothing about the list', sent(Q).some((m) => m.includes('app.settings')) && !sent(Q).some((m) => m.includes('app.babies')) && Q.__wire.some((b) => /\/events\//.test(b)), sent(Q));
      await letGo(Q); await settle(P, Q);
      const all = await all3(F, P, Q); ok('F the list on the server is hers', (all.server.find((b) => b.id === id) || {}).fullName === 'Robin', all); oneBear('F', all); await done('F', P, Q);
    }

    if (want('E')) {
      console.log('\nE. a child without a stored bear, his phone is open, and Mia corrects the name; a transaction\'s commit would be held');
      const { F, P, Q } = await two('E'); P.__holdAsk = true;
      const [id] = await bare(F, 'Robbin'); ok('(E: the child is on her phone)', !!(await until(async () => (await held(P)).some((b) => b.id === id), 10000))); await sleep(4000);
      const t = Date.now(); await correct(P, id, 'Robin'); const left = await until(() => sent(P).some((m) => m.includes('app.babies')) && Date.now(), 8000), there = await onServer(F, (l) => l.some((b) => b.id === id && b.fullName === 'Robin'), 8000);
      ok('E her save leaves at once, and reaches the server', !!left && left - t < 3000 && !!there, [left && left - t, !!there]); await letGo(P); await settle(P, Q); oneBear('E', await all3(F, P, Q)); await done('E', P, Q);
    }

    if (want('W')) {
      console.log('\nW. two children without a stored bear at once');
      const { F, P, Q } = await two('W'); await bare(F, 'Robin', 'Toni'); ok('(W: both are on both phones)', !!(await until(async () => (await held(P)).length === 3 && (await held(Q)).length === 3, 10000))); await sleep(4000);
      const all = await all3(F, P, Q); ok('W three children, three different bears', new Set(Object.values(all.miaDraws)).size === 3, all.miaDraws); oneBear('W', all); await done('W', P, Q);
    }

    // An id whose drawn bear changes whenever a new sibling is given its own first, whichever that one is.
    const touchy = (P) => P.evaluate((all) => { const was = state.babies, one = was.slice(0, 1), look = (l, i) => { state.babies = l; return window.cubbyBabyArtSrc(l[i]).replace(/^.*\/|\.webp$/g, ''); };
      try { for (let n = 0; n < 400; n++) { const c = { id: 'touchy' + n, name: 'Robin' }, now = look(one.concat(c), 1); if (all.filter((x) => x !== now && x !== one[0].avatar.art).every((x) => look(one.concat(c, { id: 'z', avatar: { art: x } }), 1) !== now)) return c.id; } return ''; } finally { state.babies = was; } }, ['cream', 'oat', 'honey', 'cinnamon', 'cocoa', 'ash'].map((x) => 'cub-' + x));
    if (want('K1')) {
      console.log('\nK1. a child without a stored bear, one with a bear this build does not know, and Mia adds a sibling');
      const { F, P, Q } = await two('K1'), id = await touchy(P); ok('(K1: a child whose bear would change is found)', !!id);
      const rob = Object.assign(child(id, 'Robin')), odd = Object.assign(child('odd00000001', 'Lou'), { avatar: { art: 'cub-newer', fur: '#123456', acc: 'none' } });
      await patch('households/' + F.HH, 'babies', (await list(F)).concat(rob, odd)); ok('(K1: three children on both phones)', !!(await until(async () => (await held(P)).length === 3 && (await held(Q)).length === 3, 10000)));
      const was = await drawn(P), his = await drawn(Q); ok('(K1: both phones draw the same)', same(was, his), [was, his]);
      const kid = await add(P, 'Toni'); ok('(K1: the server has the sibling)', !!(await onServer(F, (l) => l.some((b) => b.id === kid)))); await settle(P, Q);
      const now = await drawn(P), late = await drawn(Q), there = await list(F), at = (i) => (there.find((b) => b.id === i) || {}).avatar || {};
      ok('K1 the child keeps the bear it was drawn with, on both phones, and it is stored now', now[id] === was[id] && late[id] === was[id] && at(id).art === was[id], [was, now, late, at(id)]);
      ok('K1 a bear this build does not know stays as it is stored', same(at(odd.id), odd.avatar) || (at(odd.id).art === 'cub-newer' && at(odd.id).fur === '#123456'), at(odd.id));
      ok('K1 the new child has its own, another one than theirs', /^cub-/.test(at(kid).art || '') && at(kid).art !== was[id] && at(kid).art !== was[ada.id], [at(kid), was]);
      ok('K1 and both phones draw the same', same(now, late), [now, late]); await done('K1', P, Q);
    }
    if (want('K2')) {
      console.log('\nK2. a child without a stored bear, and Mia picks that very bear for the sibling');
      const { F, P, Q } = await two('K2'), [id] = await bare(F, 'Robin'); ok('(K2: the child is on both phones)', !!(await until(async () => (await held(P)).length === 2 && (await held(Q)).length === 2, 10000)));
      const was = await drawn(P); await P.evaluate((i, art) => { openBearPicker('baby', i); document.querySelector('[data-art="' + art + '"]').click(); document.getElementById('cuSave').click(); }, ada.id, was[id]);
      ok('(K2: the server has the one she picked)', !!(await onServer(F, (l) => l.some((b) => b.id === ada.id && b.avatar && b.avatar.art === was[id]))), brief(await list(F))); await settle(P, Q);
      const all = await all3(F, P, Q); ok('K2 the other child keeps its own, on both phones', all.miaDraws[id] === was[id] && all.danDraws[id] === was[id], [was, all]);
      ok('K2 and the one she picked stays', all.miaDraws[ada.id] === was[id] && all.danDraws[ada.id] === was[id], all); oneBear('K2', all); await done('K2', P, Q);
    }

    if (want('X1')) {
      console.log('\nX1. Mia adds a child, and Dan\'s phone runs an older build');
      const { F, P, Q } = await two('X1', 'dan'); Q.__hold = true;
      const id = await add(P, 'Robbin'); await until(async () => (await held(Q)).some((b) => b.id === id), 10000); await sleep(4000);
      ok('X1 his phone finds a bear there, and sends nothing about the list', !Q.__held.length && !sent(Q).some((m) => m.includes('app.babies')), sent(Q));
      await correct(P, id, 'Robin'); await onServer(F, (l) => l.some((b) => b.id === id && b.fullName === 'Robin')); await letGo(Q); await settle(P, Q);
      const all = await all3(F, P, Q); ok('X1 the corrected name stays', (all.server.find((b) => b.id === id) || {}).fullName === 'Robin', all); oneBear('X1', all); await done('X1', P, Q);
    }
    if (want('X2')) {
      console.log('\nX2. Dan adds a child on an older build, and Mia\'s phone is open');
      const { F, P, Q } = await two('X2', 'dan'), id = await Q.evaluate((n) => { openAddBaby(); document.getElementById('bName').value = n; document.getElementById('bDate').value = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10); document.querySelector('#sheet button[onclick="saveBaby()"]').click(); return state.activeBabyId; }, 'Robin');
      ok('(X2: the server has the child)', !!(await onServer(F, (l) => l.some((b) => b.id === id)))); await settle(P, Q);
      const all = await all3(F, P, Q); ok('X2 two children, on the server and on both phones', all.server.length === 2, all); oneBear('X2', all); await done('X2', P, Q);
    }

    const firstSave = (P, id) => { const b = P.__wire.find((x) => x.includes(id) && /"app\.babies"|app\.babies/.test(x)) || ''; const i = b.indexOf(id); return { found: !!b, bear: /"art":\{"stringValue":"cub-/.test(b.slice(Math.max(0, b.lastIndexOf('{"mapValue":{"fields":{', i) - 400), i + 900)), bears: (b.match(/"art":\{"stringValue":"cub-/g) || []).length }; };
    if (want('S1')) {
      console.log('\nS1. the first save of a new child, from "Add a baby"');
      const { F, P, Q } = await two('S1'), id = await add(P, 'Robin'); await onServer(F, (l) => l.some((b) => b.id === id));
      const f = firstSave(P, id); ok('S1 it has its bear, beside the one who was there', f.found && f.bears === 2, f); await done('S1', P, Q);
    }
    if (want('S2')) {
      console.log('\nS2. the first save of a new child, from "Welcome our baby"');
      const F = await family('S2', []), P = await open(F, 'mia'); await until(() => P.evaluate(() => pregHealthReady()), 30000);
      await P.evaluate(() => { try { closeSheet(); } catch (e) {} openExpectingSetup('weeks'); document.getElementById('pgWeeks').value = '39'; document.querySelector('#sheet button[onclick="savePregnancy()"]').click(); });
      await until(() => P.evaluate(() => { const b = document.querySelector('#sheet button[onclick="confirmPregnancyAuditNone()"]'); if (b) { b.click(); return true; } return false; }), 4000); await quiet(P, 1500); P.__wire.length = 0;
      const id = await P.evaluate(() => { openWelcomeBaby(); document.getElementById('wbName').value = 'Robin'; document.querySelector('#sheet button[onclick="welcomeBaby()"]').click(); return state.activeBabyId; });
      ok('(S2: the server has the child)', !!(await onServer(F, (l) => l.some((b) => b.id === id)))); const f = firstSave(P, id); ok('S2 it has its bear', f.found && f.bears === 1, f);
      ok('(S2: no error on her page)', !P.__errs.length, P.__errs); await P.browserContext().close();
    }
  };

  try {
    // The rows themselves are the other gate's (children-list-emu); here only the copies, or this one would take twice as long.
    if (!SELF_TEST) await run('base');
    else {
      console.log('\nbroken copies: each must turn its own row red');
      const cut = (src, a, b) => { if (src.split(a).length !== 2) throw new Error('without throwing: not found once: ' + a.slice(0, 60)); return src.replace(a, () => b); };
      const KEEP = '  if(window.cubbyKeepBears) cubbyKeepBears(b);\n', PUSH = '  state.babies.push(b); state.activeBabyId=b.id;';
      // "Add a baby" (saveBaby) and the first open both make their child in makeBabyRecord, whose bear line is right before its push.
      const MKEEP = '  if(window.cubbyKeepBears) cubbyKeepBears(b);   // each child keeps the bear it is drawn with before a sibling joins (cubby-extras.js); twins one by one, so the second sees the first\n';
      const MPUSH = '  state.babies.push(b);\n', MNEXT = '  if(!o.color)';
      // The claim that asks for the record and writes one child's bear into it, all inside a transaction.
      const ASKS = "  var asking = false;\n  function claimBabies() {\n    var none = ((state && state.babies) || []).some(function (b) { return !b.avatar; }); if (!none || asking) return; asking = true;\n    var ref = window.LL.db.collection('households').doc(window.LL.householdId);\n    window.LL.db.runTransaction(function (tx) { return tx.get(ref).then(function (s) { tx.update(ref, { 'app.babies': s.data().app.babies.map(function (b) { return b.avatar ? b : Object.assign({}, b, { avatar: { art: autoSlug('baby', b.id), fur: TONE_FUR.cream, acc: 'none', auto: true } }); }) }); }); }).catch(function () {}).then(function () { asking = false; });\n  }\n";
      const COPIES = [
        ['"Add a baby" saves a child without a bear', { page: cut(PAGE, MKEEP + MPUSH + MNEXT, MPUSH + MNEXT) }, ['S1', 'X1']],
        ['"Welcome our baby" does', { page: cut(PAGE, KEEP + PUSH + '\n', PUSH + '\n') }, ['S2']],
        ['a phone puts a bear on its own list, and saves it', { extras: claims(EXTRAS, CLAIM) }, ['Z2', 'N2', 'T2', 'G2', 'O2', 'F']],
        ['a phone asks for the record to write one', { extras: claims(EXTRAS, ASKS) }, ['Z2', 'E']],
        ['the new child gets its bear first', { page: cut(PAGE, MKEEP + MPUSH + MNEXT, MPUSH + MKEEP + MNEXT), extras: cut(EXTRAS, 'bs.concat(child || []).forEach(', '[].concat(child || [], bs).forEach(') }, ['K1']],
        ['the others are not looked at when a bear is picked', { extras: cut(EXTRAS, 'window.cubbyKeepBears(); b.avatar = avatar;', 'b.avatar = avatar;') }, ['K2']],
        ['a stored bear this build does not know is replaced', { extras: cut(EXTRAS, 'return !!(b.avatar && (b.avatar.art || b.avatar.fur));', "return !!storedSlug('baby', b.id, b.avatar);") }, ['K1']]
      ];
      const marked = (c) => Object.assign({}, c.extras ? { extras: 'window.__copy = 1;\n' + c.extras } : {}, c.store ? { store: 'window.__copy = 1;\n' + c.store } : {}, c.page ? { page: c.page.replace('<head>', '<head><script>window.__copy = 1;</script>') } : {});
      for (let i = 0; i < COPIES.length; i++) {
        const [n, copy, rows] = COPIES[i], p0 = pass, f0 = fail; if (ONLY.length && !rows.some((r) => ONLY.includes(r))) continue;
        inCopy = true; red = []; await run('m' + i, marked(copy), rows); inCopy = false; pass = p0; fail = f0;
        const staged = red.filter((r) => r[0] === '('), hit = rows.filter((r) => red.some((x) => x.startsWith(r + ' ')));
        ok('broken copy, ' + n + ': ' + rows.join(' and ') + ' red', hit.length === rows.length && !staged.length, red);
      }
    }
  } catch (e) { inCopy = false; ok('the run finished without throwing', false, String(e && e.stack).slice(0, 500)); }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'CHILDREN-LIST: FAIL' : 'CHILDREN-LIST: PASS'));
  process.exit(fail ? 1 : 0);
})();
