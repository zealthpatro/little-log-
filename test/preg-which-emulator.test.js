/* Which pregnancy a thing kept on this phone belongs to, on the real Auth and Firestore emulators.
 *
 * Customer test, 29 Dec 2026: a signed-in mother added her weeks to her calendar, and at the next opening Home
 * offered "Put my weeks in my calendar" again beside "Take my week markers off my calendar". A pregnancy's id is
 * never saved (store-firebase PREG_META_KEYS), so a signed-in phone has none after a reload, and three keepers
 * compared it: the week markers, the visits in her calendar, and a quick tile she brought forward. They now go
 * by when the pregnancy began, and whose it is (pregStamp, pregIsStamp, pregRecMine in app/index.html).
 * Only a signed-in page shows this: the e2e page keeps the whole record, id included, in localStorage.
 *
 * Each row has a broken copy: the old line put back in the page's own function, and the row must fail.
 * Run: node test/preg-which-emulator.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8767;
const AUTH_PORT = Number(process.env.AUTH_PORT) || 9767;
const WEB_PORT = Number(process.env.WEB_PORT) || 8768;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-which';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-which';

/* ---------- outer phase: both emulators up, then re-run ourselves inside them ---------- */
if (!process.env.WHICH_EMU_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-which-emu-'));
  fs.copyFileSync(path.join(ROOT, 'firestore.rules'), path.join(scratch, 'firestore.rules'));
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign({}, process.env, { WHICH_EMU_INNER: '1', PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), [
      'emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'), `node ${JSON.stringify(__filename)}`
    ], { cwd: scratch, env, stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  return;
}

/* ---------- inner phase ---------- */
let pass = 0, fail = 0;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); }
  return !!c;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => new Promise((res) => { http.get(url, (r) => { r.resume(); res(r.statusCode); }).on('error', () => res(0)); });


const BRK = "(name, from, to) => { const s = window[name].toString(); if (s.split(from).length !== 2) throw new Error('broken copy: line not found once in ' + name); window[name] = (0, eval)('(' + s.replace(from, () => to) + ')'); }";
const until = async (fn, ms) => { const stop = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v || Date.now() > stop) return v || null; await sleep(250); } };

(async () => {
  console.log('\nwhich pregnancy her calendar records and her early tile belong to, signed in\n');
  const serveProc = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serveProc.kill(); } catch (e) {} });
  for (let i = 0; i < 40 && (await get(`http://localhost:${WEB_PORT}/app/`)) !== 200; i++) await sleep(250);
  const served = await fetch(`http://localhost:${WEB_PORT}/app/index.html`).then((r) => r.text()).catch(() => '');
  ok('the static server serves THIS checkout\'s index.html, byte for byte', served === fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8'));

  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const url = `http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`;
  const booted = (page) => page.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 40000 }).then(() => true, () => false);
  try {
    const r = await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`,
      { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer owner' }, body: JSON.stringify({ email: 'grace@which.test', password: PW, emailVerified: true }) });
    if (!(await r.json()).localId) throw new Error('could not make the emulator account');
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const errs = [];
    const open = async () => {
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errs.push(e.message));
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      return page;
    };
    // What the three keepers say right now, read the way Home reads them. A function that is not there reads as an error, not a pass.
    const reads = (page) => page.evaluate(() => {
      try {
        const kicks = quickCatalog('pregnancy').filter((x) => x.k === 'kicks')[0];
        return { id: state.pregnancy ? (state.pregnancy.id || null) : 'no pregnancy', began: state.pregnancy && state.pregnancy.createdAt,
          week: pregWeek(), row: pregWeeksCalendarRow().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
          weeksMine: !!pregWeeksIcsMine(), weeksRec: !!pregWeeksIcsRec(), apptsMine: !!pregApptIcsMine(), apptsRec: !!pregApptIcsRec(), apptsStranded: pregApptsStranded(),
          kicksEarlyRule: !!(kicks && kicks.minWeek && pregWeek() < kicks.minWeek), kicksTooEarly: quickTooEarly(kicks), stamp: quickPrefs().early.kicks || null };
      } catch (e) { return { error: String(e && e.message || e) }; }
    });
    const good = (v) => !v.error && /Update my weeks in my calendar/.test(v.row) && !/Put my weeks|Take my/.test(v.row);

    const first = await open();
    await first.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
    await first.evaluate((p) => window.LL.auth.signInWithEmailAndPassword('grace@which.test', p).then(() => true), PW);
    ok('(signed in, and her family is there)', await booted(first));
    // She starts a pregnancy through its own door, about 18 weeks along, so the kick counter (week 28) is still early.
    await until(() => first.evaluate(() => { if (document.querySelector('#pgDate')) return true; viewingPreg = true; openStartPregnancy(); return !!document.querySelector('#pgDate'); }), 15000);
    await first.evaluate(() => { document.querySelector('#pgDate').value = new Date(Date.now() + 150 * 86400000).toISOString().slice(0, 10); savePregnancy(); });
    await sleep(1500);
    await first.evaluate(() => { const s = document.getElementById('sheet'); if (s && s.classList.contains('show') && /Who are you ready to tell/.test(s.innerText)) return confirmPregnancyAudit(); });
    ok('(she has a pregnancy, begun just now)', !!(await until(() => first.evaluate(() => !!(state.pregnancy && state.pregnancy.createdAt && state.pregnancy.stage === 'expecting')), 15000)));
    await first.evaluate(() => { try { closeSheet(); } catch (e) {} exportPregWeeks(); });
    await sleep(600);
    await first.evaluate(() => { exportAntenatalSchedule(); });
    await sleep(600);
    await first.evaluate(() => { toggleQuickAction('kicks'); });
    await sleep(600);
    const before = await reads(first);
    ok('before any reload: her weeks are hers ("Update my weeks in my calendar", nothing else)', good(before), before);
    ok('before any reload: her visits are hers, and the kick counter she brought forward is on', before.apptsMine === true && before.apptsStranded === false && before.kicksEarlyRule === true && before.kicksTooEarly === false, before);
    await sleep(5000);   // the journey reaches the server
    await first.close();

    const page = await open();
    ok('(reopened, signed in)', await booted(page));
    ok('(the same pregnancy is back from the server)', !!(await until(() => page.evaluate((b) => !!(state.pregnancy && state.pregnancy.createdAt === b), before.began), 25000)));
    await sleep(1500);
    const v = await reads(page);
    ok('(staged) the reopened phone holds the pregnancy with no id, as every signed-in phone does', v.id === null, v.id);
    ok('(staged) both calendar records are still on the phone', v.weeksRec === true && v.apptsRec === true, v);
    ok('1 her week markers: only "Update my weeks in my calendar", not offered again and no take-back row', good(v), v);
    ok('2 her visits in the calendar are still hers (not stranded)', v.apptsMine === true && v.apptsStranded === false, v);
    ok('3 the kick counter she brought forward is still on (week ' + v.week + ', usual week 28)', v.kicksEarlyRule === true && v.kicksTooEarly === false, v);
    if (process.env.SHOT_DIR) { await page.evaluate(() => { try { tab = 'home'; render(); } catch (e) {} }); await sleep(500); await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'weeks-row-after-reload-390.png') }); }

    // Records and stamps of other shapes, put on the phone by hand, read by the same functions.
    const shapes = await page.evaluate(() => {
      const keep = pregWeeksIcsRec(), p = state.pregnancy, c = p.createdAt, me = myUid(), out = {};
      const as = (rec, f) => { pregWeeksIcsSet(rec); try { return f ? f() : !!pregWeeksIcsMine(); } finally { pregWeeksIcsSet(keep); } };
      const base = { seq: 1, wks: keep.wks, from: keep.from, to: keep.to, until: keep.until };
      out.oldAfter = as(Object.assign({}, base, { pid: 'x9k2', at: c + 60000 }));           // written by an older build, during this pregnancy
      out.oldBefore = as(Object.assign({}, base, { pid: 'x9k2', at: c - 60000 }));          // written in the one before
      out.oldNoAt = as(Object.assign({}, base, { pid: 'x9k2' }));
      out.earlier = as(Object.assign({}, base, { pk: { c: String(c - 86400000), o: me }, at: c + 60000 }));   // stamped for the pregnancy before this one
      out.others = as(Object.assign({}, base, { pk: { c: String(c), o: 'someone-else' }, at: c + 60000 }));   // stamped for another person's
      out.local = as(Object.assign({}, base, { pk: { c: String(c), o: 'local' }, at: c + 60000 }));           // stamped before she signed in
      const mine = p.ownerUid;
      try { p.ownerUid = 'someone-else'; out.oldOnOthers = as(Object.assign({}, base, { pid: 'x9k2', at: c + 60000 })); } finally { p.ownerUid = mine; }
      const q = quickPrefs(), kicks = quickCatalog('pregnancy').filter((x) => x.k === 'kicks')[0], st = q.early.kicks;
      const tile = (s) => { const n = quickPrefs(); n.early.kicks = s; saveQuickPrefs(n); try { return quickTooEarly(kicks); } finally { const b = quickPrefs(); b.early.kicks = st; saveQuickPrefs(b); } };
      out.tileOldId = tile('x9k2'); out.tileEarlier = tile({ c: String(c - 86400000), o: me }); out.tileOthers = tile({ c: String(c), o: 'someone-else' });
      return out;
    }).catch((e) => ({ error: String(e && e.message || e) }));
    ok('4 a record from an older build, written after this pregnancy began, counts as hers', shapes.oldAfter === true, shapes);
    ok('5 one written before this pregnancy began does not, nor one with no time on it', shapes.oldBefore === false && shapes.oldNoAt === false, shapes);
    ok('6 a record stamped for the pregnancy before this one is not this one\'s', shapes.earlier === false, shapes);
    ok('7 another person\'s never matches: not by stamp, and not an old record while theirs is on her screen', shapes.others === false && shapes.oldOnOthers === false, shapes);
    ok('8 a record stamped before she signed in (owner "local") is still hers', shapes.local === true, shapes);
    ok('9 the tile: an old id stamp is not known, and an earlier or another person\'s pregnancy does not bring it forward', shapes.tileOldId === true && shapes.tileEarlier === true && shapes.tileOthers === true, shapes);

    // Broken copies: the old line back in the page's own function, the same reading taken again.
    const broken = async (name, from, to, read) => {
      const p2 = await open(); await booted(p2);
      await until(() => p2.evaluate((b) => !!(state.pregnancy && state.pregnancy.createdAt === b), before.began), 25000); await sleep(1200);
      let out; try { await p2.evaluate((B, n, f, t) => (0, eval)(B)(n, f, t), BRK, name, from, to); out = await read(p2); } catch (e) { out = { threw: String(e && e.message || e) }; }
      await p2.close(); return out;
    };
    const b1 = await broken('pregWeeksIcsMine', 'const r=pregWeeksIcsRec(); return pregRecMine(r)?r:null;', 'const r=pregWeeksIcsRec(), p=state.pregnancy; return (r&&p&&r.pid&&r.pid===p.id)?r:null;', reads);
    ok('broken copy of 1 (week markers compared by id again): the row is offered again with the take-back beside it', !b1.threw && !b1.error && /Put my weeks in my calendar/.test(b1.row) && /Take my week markers off my calendar/.test(b1.row), b1);
    const b2 = await broken('pregApptIcsMine', 'const r=pregApptIcsRec(); return pregRecMine(r)?r:null;', 'const r=pregApptIcsRec(), p=state.pregnancy; return (r&&p&&r.pid&&r.pid===p.id)?r:null;', reads);
    ok('broken copy of 2 (visits compared by id again): her visits read as stranded', !b2.threw && b2.apptsMine === false && b2.apptsStranded === true, b2);
    const b3 = await broken('quickTooEarly', 'if(pregIsStamp(quickPrefs().early[a.k])) return false;', 'if(p.id&&quickPrefs().early[a.k]===p.id) return false;', reads);
    ok('broken copy of 3 (tile compared by id again): the kick counter is too early again', !b3.threw && b3.kicksTooEarly === true, b3);
    const shapeOf = (rec, others) => (p2) => p2.evaluate((rec, others) => { const keep = pregWeeksIcsRec(), p = state.pregnancy, c = p.createdAt, mine = p.ownerUid;
      const r = Object.assign({ seq: 1, wks: keep.wks, from: keep.from, to: keep.to, until: keep.until }, JSON.parse(JSON.stringify(rec).replace(/"C([+-]\d+)"/g, (m, d) => String(c + Number(d))).replace(/"SC"/g, '"' + c + '"')));
      pregWeeksIcsSet(r); try { if (others) p.ownerUid = 'someone-else'; return { mine: !!pregWeeksIcsMine() }; } finally { p.ownerUid = mine; pregWeeksIcsSet(keep); } }, rec, !!others);
    const b5 = await broken('pregRecMine', 'if(!r.pid||!p.createdAt||!(r.at>=p.createdAt)) return false;', 'if(!r.pid||!p.createdAt) return false;', shapeOf({ pid: 'x9k2', at: 'C-60000' }));
    ok('broken copy of 5 (no "written after it began"): a record from the pregnancy before counts as hers', b5.mine === true, b5);
    const b7a = await broken('pregIsStamp', "return loose(s.o)||loose(n.o)||s.o===n.o;", 'return true;', shapeOf({ pk: { c: 'SC', o: 'someone-else' }, at: 'C+60000' }));
    ok('broken copy of 7 (owner not looked at): another person\'s stamp matches', b7a.mine === true, b7a);
    const b7b = await broken('pregRecMine', "return !p.ownerUid||p.ownerUid==='local'||p.ownerUid===myUid();", 'return true;', shapeOf({ pid: 'x9k2', at: 'C+60000' }, true));
    ok('broken copy of 7 (old record, whose pregnancy not looked at): it matches another person\'s on her screen', b7b.mine === true, b7b);
    const b6 = await broken('pregIsStamp', 'if(s.c!==n.c) return false;', '', shapeOf({ pk: { c: 'C-86400000', o: 'local' }, at: 'C+60000' }));
    ok('broken copy of 6 (the beginning not compared): the pregnancy before matches this one', b6.mine === true, b6);
    ok('no page errors', errs.length === 0, errs.slice(0, 3));
    await page.close();
  } catch (e) { ok('the run finished', false, String(e && e.stack || e)); }
  await browser.close();
  serveProc.kill();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nPREG-WHICH: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
