/* The family's member list changed while her phone was closed, or while Cubby is open, and her Firestore lives on.
 *
 * Cubby asks for every other member's journey, and the rules refuse the ones not shared with her. Until v524 any
 * change of the member list dropped all of those listeners and started them again. At launch that happened with the
 * first refusals still on their way: the list saved on the phone started them, and the server's newer list started
 * them again. Firestore 10.12.2 loses count of a listener that is refused, dropped and asked again within one answer,
 * throws INTERNAL ASSERTION FAILED and is dead until the page is opened again: nothing saved or received
 * (docs/postmortems/2026-12-24-member-list-change-kills-firestore.md). The REAL store, page, library and rules, on the
 * Firestore + Auth emulators; the server's bytes reach the page late, in order, through a small proxy.
 *
 *   1  Launches with the saved list out of date (someone joined, left, or changed role) and up to date, with the
 *      server near and far and the phone fast and slow: Firestore lives, and an entry logged then reaches the server.
 *   2  Page open, Mia's pregnancy shared with Pat. Someone joins: it never leaves his screen (2.1), her next edit
 *      reaches him (2.2), and when she stops sharing it goes (2.3). Mia's own phone, when someone joins: what she
 *      saves next is still shared with the same people (2.4).
 *   3  Nan shares her journey, and Pat's phone was refused it before: the next change of the list asks again (3.1).
 *   4  Someone joins, leaves and is back before the server has answered once: Firestore lives (4.1).
 *   5  Mia leaves: her edits no longer reach Pat (5.1). She comes back: her pregnancy does too (5.2).
 *
 * MUTANTS (--self-test): M1 a changed list starts everything again, as before v524 (1 red). M2 a member still there
 * is forgotten when the list changes (2.3 red). M3 a refused journey is never asked again (3.1 red). M4 someone who
 * left is let go before the server has answered (4.1 red). M5 someone who left is still followed (5.1 red).
 *
 *   node test/member-list-emulator.test.js [--self-test]     (tools/gates.js: member-list-emu, member-list-mut)
 *   STORE_FROM=/path/to/store-firebase.js grades another version. ROUNDS=n launches of each kind (default 3).
 *   ONLY=1,4 runs some sections. AWAY=40x1,150x4 sets section 1's phones: ms away x times slower.
 *
 * Ports: FS_PORT, AUTH_PORT, WEB_PORT, LATE_PORT, HUB_PORT, LOG_PORT, WS_PORT.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const { execFileSync, spawn } = require('child_process');
const { reportCrash } = require('./helpers/crash-report.js');

const ROOT = path.join(__dirname, '..');
const SELF_TEST = process.argv.includes('--self-test');
const FS_PORT = Number(process.env.FS_PORT) || 28747;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 28748;
const WEB_PORT = Number(process.env.WEB_PORT) || 28749;
const LATE_PORT = Number(process.env.LATE_PORT) || 28750;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-memberlist';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const RULES_FILE = process.env.RULES_FILE || path.join(ROOT, 'firestore.rules');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-memberlist';
const DAY = 86400000;
const ROUNDS = Number(process.env.ROUNDS) || 3;
const ONLY = process.env.ONLY ? process.env.ONLY.split(',').map(Number) : [1, 2, 3, 4, 5];

/* [ms away, how many times slower than this Mac the phone is]. It is the two together that open the window: her journeys
   are asked for in a later trip than the family's record when the phone starts slowly for the connection it has. */
const AWAY = (process.env.AWAY || '40x1,150x4').split(',').map((x) => x.split('x').map(Number));

const MUTANTS = [
  { id: 'M1', what: 'a changed list starts every listener again, as before v524', sections: [1], red: ['1'],
    edits: [["    if (pregFor && pregFor.ref === hhRef && pregFor.uid === uidNow) { followMemberList(uidNow); return; }\n", '']] },
  { id: 'M2', what: 'whose pregnancy is on screen is forgotten when the list changes', sections: [2], red: ['2.3'],
    edits: [["    var now = window.LL.members || {};\n    Object.keys(pregOthers)", "    var now = window.LL.members || {}; pregOwner = null;\n    Object.keys(pregOthers)"]] },
  { id: 'M3', what: 'a journey refused once is never asked for again', sections: [3], red: ['3.1'],
    edits: [[" || pregOthers[m].at === 'refused')) listenOther", ")) listenOther"]] },
  { id: 'M4', what: 'someone who left is let go before the server has answered', sections: [4], red: ['4.1'],
    edits: [["      if (it.at !== 'waiting') letGoOfOther(m);", "      letGoOfOther(m);"]] },
  { id: 'M5', what: 'someone who left is still followed', sections: [5], red: ['5.1'],
    edits: [["      it.gone = !(m in now);\n", "      it.gone = false;\n"]] }
];

let pass = 0, fail = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => { http.get(url, (r) => { r.resume(); res({ status: r.statusCode }); }).on('error', () => res({ status: 0 })); });

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.MEMBER_LIST_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-memberlist-'));
  fs.copyFileSync(RULES_FILE, path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { MEMBER_LIST_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(firebaseBin, ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT, '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}${SELF_TEST ? ' --self-test' : ''}`], { cwd: scratch, env, stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return;
}

/* ---------- emulator admin access (bypasses the rules): her other phone ---------- */
const FS_DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
const fromValue = (v) => {
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fromValue(x)]));
  if ('integerValue' in v) return Number(v.integerValue);
  return Object.values(v)[0];
};
const toValue = (x) => {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'string') return { stringValue: x };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toValue) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(x).map(([k, y]) => [k, toValue(y)])) } };
};
const adminGet = async (p) => { const r = await fetch(FS_DOCS + p, { headers: ADMIN }); return r.status === 404 ? null : fromValue({ mapValue: { fields: (await r.json()).fields || {} } }); };
const adminSet = async (p, o) => { const r = await fetch(FS_DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: toValue(o).mapValue.fields }) }); if (!r.ok) throw new Error('admin set ' + r.status); };
const until = async (fn, ms) => { const stop = Date.now() + ms; let v; while (Date.now() < stop) { v = await fn(); if (v) return v; await sleep(150); } return v; };

/* The way back from the server takes `late.ms` longer. Bytes leave in the order they came: a phone further away, never a
   reordered stream, which the real connection cannot give either. */
const late = { ms: 0 };
const proxy = net.createServer((page) => {
  const server = net.connect(FS_PORT, '127.0.0.1'), queue = []; let timer = null, ended = false;
  const pump = () => { timer = null; while (queue.length && queue[0].at <= Date.now()) page.write(queue.shift().bytes); if (queue.length) timer = setTimeout(pump, Math.max(1, queue[0].at - Date.now())); else if (ended) page.end(); };
  server.on('data', (bytes) => { const last = queue[queue.length - 1]; queue.push({ bytes, at: Math.max(Date.now() + late.ms, last ? last.at : 0) }); if (!timer) pump(); });
  server.on('end', () => { ended = true; if (!queue.length) page.end(); });
  page.pipe(server);
  page.on('error', () => server.destroy()); server.on('error', () => page.destroy()); page.on('close', () => { clearTimeout(timer); server.destroy(); });
});

/* ---------- inner phase ---------- */
(async () => {
  console.log('\nthe member list changes and Firestore lives on; real client, real rules\n');
  await new Promise((r) => proxy.listen(LATE_PORT, r));
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)).status !== 200; i++) await sleep(250);
  const REAL = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8');
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 120000,
    args: ['--no-sandbox', '--disable-gpu', '--disable-features=LocalNetworkAccessChecks', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const AUTH_PROJECT = process.env.GCLOUD_PROJECT || EXEC_PROJECT;
  const appUrl = `http://localhost:${WEB_PORT}/app/?fsemu=${LATE_PORT}&authemu=${AUTH_PORT}`;
  let seq = 0, opened = 0, store = null;

  const run = async (sections, src) => {
    store = src; const rows = [];
    const ok = (n, c, extra) => { rows.push({ name: n, ok: !!c }); console.log((c ? '  ok   ' : '  FAIL ') + n + (c || extra === undefined ? '' : '  ' + JSON.stringify(extra).slice(0, 400))); return !!c; };

    /* A family: Olive owns it; the names are caregivers. Everyone is seeded directly. */
    const family = async (names) => {
      const k = ++seq, HH = 'HL' + k, u = (n) => 'u-' + n + k, F = { HH, u, roles: { olive: 'owner' } };
      names.forEach((n) => { F.roles[n] = 'caregiver'; });
      F.save = async (roles) => {
        if (roles) F.roles = roles;
        const members = {}, memberInfo = {};
        Object.keys(F.roles).forEach((n) => { members[u(n)] = F.roles[n]; memberInfo[u(n)] = { name: n[0].toUpperCase() + n.slice(1), role: F.roles[n], relationship: n === 'pat' ? 'Papa Bear' : 'Mama Bear', setupDone: true }; });
        await adminSet('households/' + HH, { ownerId: u('olive'), members, memberInfo, app: { babies: [{ id: 'b1', name: 'Pip', birth: Date.now() - 40 * DAY, sex: 'M', routines: [], doctors: [], allergies: [] }] } });
      };
      F.join = (n) => F.save(Object.assign({}, F.roles, { [n]: 'caregiver' }));
      F.leave = (n) => { const r = Object.assign({}, F.roles); delete r[n]; return F.save(r); };
      F.journey = (n, nick, sharedWith) => adminSet('households/' + HH + '/pregnancy/' + u(n), { ownerUid: u(n), data: { id: 'p-' + n, stage: 'expecting', nickname: nick, dueDate: Date.now() + 120 * DAY, precon: [] }, sharedWith: sharedWith.map(u) });
      await F.save();
      return F;
    };
    const wire = (page) => {
      page.dead = []; page.on('pageerror', (e) => { if (/INTERNAL ASSERTION FAILED/.test(e.message)) page.dead.push(String(e.stack || e.message)); });
    };
    const openPage = async (ctx, cpu) => {
      const page = await ctx.newPage(); wire(page);
      if (store === null) await reportCrash(page, 'page ' + (++opened));   // a graded or broken store crashes on purpose
      if (cpu > 1) await page.emulateCPUThrottling(cpu);
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.setBypassServiceWorker(true);   // the store under test, never a copy the worker cached
      if (store) {
        await page.setRequestInterception(true);
        page.on('request', (rq) => (/\/app\/store-firebase\.js(\?|$)/.test(rq.url()) ? rq.respond({ status: 200, contentType: 'application/javascript', body: store }) : rq.continue()));
      }
      await page.goto(appUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      return page;
    };
    const signedIn = async (F, n) => {
      const uid = F.u(n), email = uid + '@list.test';
      const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      await adminSet('users/' + uid, { householdId: F.HH });
      const r = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${AUTH_PROJECT}/accounts`, { method: 'POST', headers: ADMIN, body: JSON.stringify({ email, password: PW, emailVerified: true, localId: uid }) });
      if (!r.ok) throw new Error('no emulator account: ' + r.status);
      const page = await openPage(ctx);
      await page.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 20000 });
      await page.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), email, PW);
      return { ctx, page };
    };
    const listIs = (page, F) => until(() => page.evaluate((want) => { const m = (window.LL && window.LL.members) || {}; return typeof state !== 'undefined' && !document.getElementById('llAuthOv') && JSON.stringify(Object.keys(m).sort().map((k) => [k, m[k]])) === want; },
      JSON.stringify(Object.keys(F.roles).map((n) => [F.u(n), F.roles[n]]).sort((a, b) => (a[0] < b[0] ? -1 : 1)))).catch(() => false), 15000);
    // Logged by the app itself, and then on the server or not.
    const logReaches = async (page, F) => {
      const id = await page.evaluate(() => addEvent({ type: 'diaper', kind: 'wet', time: Date.now() })).catch((e) => 'threw ' + e.message);
      return !!(await until(() => adminGet('households/' + F.HH + '/events/' + id), 6000));
    };
    const preg = (page) => page.evaluate(() => (state.pregnancy ? state.pregnancy.nickname || 'unnamed' : null)).catch(() => 'no answer');

    if (sections.includes(1)) {
      console.log('\n1  she opens Cubby, and the member list saved on her phone is out of date');
      for (const [ms, cpu] of AWAY) {
        late.ms = 0;
        const F = await family(['pat', 'nan', 'sam']);
        const { ctx, page } = await signedIn(F, 'pat');
        ok('(her first sign-in boots, server ' + ms + ' ms away, phone ' + cpu + 'x)', await listIs(page, F));
        await sleep(2000); await page.close();
        const tally = {};
        for (let r = 0; r < ROUNDS; r++) for (const what of ['nothing changed', 'someone joined', 'someone changed role', 'someone left']) {
          const T = tally[what] = tally[what] || { launches: 0, dead: 0, lost: 0, listLate: 0 };
          if (what === 'someone joined') await F.join('zed');
          if (what === 'someone changed role') await F.save(Object.assign({}, F.roles, { zed: 'owner' }));
          if (what === 'someone left') await F.leave('zed');
          late.ms = ms;
          const p = await openPage(ctx, cpu);
          const listed = await listIs(p, F);
          await sleep(1200 + 4 * ms + 400 * (cpu - 1));   // every refusal is back
          const reached = await logReaches(p, F);
          T.launches++; if (p.dead.length) T.dead++; if (!reached) T.lost++; if (!listed) T.listLate++;
          late.ms = 0; await sleep(300); await p.close();
        }
        Object.keys(tally).forEach((what) => { const T = tally[what]; ok('1 ' + what + ', server ' + ms + ' ms away' + (cpu > 1 ? ', phone ' + cpu + 'x slower' : '') + ': Firestore lives and her entry reaches the server, ' + T.launches + ' launches', !T.dead && !T.lost && !T.listLate, T); });
        await ctx.close();
      }
    }
    if (sections.includes(2)) {
      console.log('\n2  the page is open and somebody joins');
      late.ms = 60;
      const F = await family(['mia', 'pat', 'nan']);
      await F.journey('mia', 'Bean', ['pat']);
      const a = await signedIn(F, 'pat'), P = a.page;
      ok('(Pat sees Mia\'s pregnancy)', !!(await until(async () => (await preg(P)) === 'Bean', 20000)), await preg(P));
      await sleep(1500);
      await P.evaluate(() => { window.__gone = 0; window.__looks = 0; const look = () => { window.__looks++; if (!state.pregnancy) window.__gone++; }; new MutationObserver(look).observe(document.body, { childList: true, subtree: true }); setInterval(look, 4); });
      await F.join('zed');
      ok('(his phone has the new list)', await listIs(P, F));
      await sleep(2000);
      const seen = await P.evaluate(() => [window.__gone, window.__looks]);
      ok('2.1 her pregnancy never leaves his screen (' + seen[1] + ' looks)', seen[0] === 0 && seen[1] > 100, seen);
      await F.journey('mia', 'Peanut', ['pat']);
      ok('2.2 her next edit reaches him', !!(await until(async () => (await preg(P)) === 'Peanut', 10000)), await preg(P));
      await F.join('kit'); await listIs(P, F); await sleep(1500);
      await F.journey('mia', 'Peanut', []);
      ok('2.3 she stops sharing it: it goes from his screen', !!(await until(async () => (await preg(P)) === null, 10000)), await preg(P));
      ok('(his Firestore lives)', !P.dead.length && (await logReaches(P, F)), P.dead.length);
      await a.ctx.close();

      const G = await family(['mia', 'pat']);
      await G.journey('mia', 'Bean', ['pat']);
      const b = await signedIn(G, 'mia'), M = b.page;
      ok('(Mia sees her own pregnancy)', !!(await until(async () => (await preg(M)) === 'Bean', 20000)), await preg(M));
      await sleep(1500);
      await G.join('zed'); await listIs(M, G);
      await M.evaluate(() => { state.pregnancy.nickname = 'Pip Two'; persist(); });
      const saved = await until(async () => { const d = await adminGet('households/' + G.HH + '/pregnancy/' + G.u('mia')); return d && d.data.nickname === 'Pip Two' ? d : null; }, 10000);
      ok('2.4 what she saves next is still shared with Pat alone', !!saved && JSON.stringify(saved.sharedWith) === JSON.stringify([G.u('pat')]), saved && saved.sharedWith);
      await b.ctx.close();
    }
    if (sections.includes(3)) {
      console.log('\n3  a journey he was refused before is shared since');
      late.ms = 60;
      const F = await family(['nan', 'pat']);
      await F.journey('nan', 'Sprout', []);
      const { ctx, page } = await signedIn(F, 'pat');
      ok('(his phone boots)', await listIs(page, F)); await sleep(2500);
      ok('(he sees no pregnancy)', (await preg(page)) === null, await preg(page));
      await F.journey('nan', 'Sprout', ['pat']); await sleep(800);
      await F.join('zed');
      ok('3.1 the next change of the list asks again, and he sees it', !!(await until(async () => (await preg(page)) === 'Sprout', 8000)), await preg(page));
      ok('(his Firestore lives)', !page.dead.length && (await logReaches(page, F)), page.dead.length);
      await ctx.close();
    }
    if (sections.includes(4)) {
      console.log('\n4  someone joins, leaves and is back inside one answer');
      late.ms = 0;
      const F = await family(['nan', 'pat']);
      const { ctx, page } = await signedIn(F, 'pat');
      ok('(his phone boots)', await listIs(page, F)); await sleep(2000);
      late.ms = 400;
      await page.evaluate(() => { window.__lists = []; let was = ''; setInterval(() => { const s = Object.keys(window.LL.members || {}).length + ''; if (s !== was) window.__lists.push(was = s); }, 2); });
      await F.join('zed'); await sleep(120); await F.leave('zed'); await sleep(120); await F.join('zed');
      await sleep(4000);
      const saw = await page.evaluate(() => window.__lists);
      ok('(his phone saw the list go 3, 4, 3, 4)', saw.join() === '3,4,3,4', saw);
      late.ms = 0;
      ok('4.1 Firestore lives and his entry reaches the server', !page.dead.length && (await logReaches(page, F)), page.dead.length);
      await ctx.close();
    }
    if (sections.includes(5)) {
      console.log('\n5  the one whose pregnancy he follows leaves the family, and comes back');
      late.ms = 60;
      const F = await family(['mia', 'pat']);
      await F.journey('mia', 'Bean', ['pat']);
      const { ctx, page } = await signedIn(F, 'pat');
      ok('(Pat sees Mia\'s pregnancy)', !!(await until(async () => (await preg(page)) === 'Bean', 20000)), await preg(page)); await sleep(1500);
      await F.leave('mia'); ok('(his phone has the new list)', await listIs(page, F)); await sleep(800);
      await F.journey('mia', 'Secret', ['pat']); await sleep(2500);
      ok('5.1 her edits no longer reach him', (await preg(page)) !== 'Secret', await preg(page));
      await F.join('mia');
      ok('5.2 she comes back, and so does her pregnancy', !!(await until(async () => (await preg(page)) === 'Secret', 8000)), await preg(page));
      ok('(his Firestore lives)', !page.dead.length && (await logReaches(page, F)), page.dead.length);
      await ctx.close();
    }
    return rows;
  };

  try {
    const from = process.env.STORE_FROM ? fs.readFileSync(process.env.STORE_FROM, 'utf8') : null;
    if (!SELF_TEST) (await run(ONLY, from)).forEach((r) => { r.ok ? pass++ : fail++; });
    else for (const m of MUTANTS) {
      console.log('\n--- mutant ' + m.id + ': ' + m.what);
      let src = REAL; const fits = m.edits.every(([a]) => src.split(a).length === 2);
      m.edits.forEach(([a, b]) => { src = src.replace(a, () => b); });
      const rows = fits ? await run(m.sections, src).catch((e) => { console.log('  threw ' + e.message); return []; }) : [];
      const caught = fits && m.red.every((r) => rows.some((x) => x.name.startsWith(r + ' ') && !x.ok)) && rows.filter((x) => x.name[0] === '(').every((x) => x.ok);
      caught ? pass++ : fail++;
      console.log((caught ? '  ok   ' : '  FAIL ') + 'mutant ' + m.id + (fits ? ' turns ' + m.red.join(', ') + ' red' : ' no longer matches the code'));
    }
  } catch (e) { fail++; console.log('  FAIL threw ' + (e && e.stack)); }
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed\nMEMBER-LIST: ${fail ? 'FAIL' : 'PASS'}`);
  process.exit(fail ? 1 : 0);
})();
