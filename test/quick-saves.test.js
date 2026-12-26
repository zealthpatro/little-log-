/* Two quick saves on one phone: the server's answer to the first never takes the second away.
 *
 * THE BUG (24 Dec 2026). She ticks a vitamin and the save goes out 350 ms later. She ticks the next one just before
 * the server answers the first. That answer counts as a change (updatedAt gets its real time), so Cubby put it over
 * the page: the second tick was gone, and with it anything left to send. The same for every part of her journey
 * outside the visits and the checklist (docs/postmortems/2026-12-24-second-quick-save-lost.md).
 *
 * The real app (index.html + store-firebase.js) on the Firestore emulator, through a small relay that can hold the
 * server's answers. Each row: hold them, tap once, wait until the database has it, tap again, let them go at once.
 *   A  her health: two vitamins                B  her journey: two things for the hospital bag
 *   C  two areas of her health: a care team save answered while a vitamin tick is still unsent
 *   D  the companion: what another phone saves is still taken in, health and journey
 *
 *   node test/quick-saves.test.js [<base url of this tree's server>]
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const UID = 'QUICKMOM';
const EXEC_PROJECT = 'demo-cubby-quick';
const PROJECT = 'little-log-a9caa';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

let pass = 0, fail = 0;
const ok = (n, c, extra) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (extra !== undefined ? ('  ' + JSON.stringify(extra)) : '')); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function req(method, url, body) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const r = http.request({ method, hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      headers: body ? { 'content-type': 'application/json' } : {} }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => resolve({ status: res.statusCode, body: b }));
    });
    r.on('error', () => resolve({ status: 0, body: '' }));
    if (body) r.write(JSON.stringify(body));
    r.end();
  });
}
const get = (url) => req('GET', url);

/* ---------- outer phase: this tree's app server, free ports, then the emulator with ourselves inside it ---------- */
if (!process.env.QUICK_SAVES_INNER) {
  const TB = require('./helpers/tree-base');
  let app = { stop() {} }, inner = null;
  for (const [sig, n] of [['SIGTERM', 15], ['SIGINT', 2], ['SIGHUP', 1]]) {
    process.on(sig, () => { app.stop(); if (inner) { try { inner.kill(sig); } catch (e) { /* gone */ } } process.exit(128 + n); });
  }
  const give = (why) => { app.stop(); console.log('\nFAIL — ' + why); process.exit(1); };
  (async () => {
    const url = /^https?:\/\//.test(process.argv[2] || '') ? process.argv[2] : null;
    const ports = await TB.freePorts(['FS_PORT', 'WS_PORT', 'HUB_PORT', 'LOG_PORT', 'PLANT_PORT', 'RELAY_PORT'].concat(url ? [] : ['WEB_PORT']));
    app = await TB.appServer(url, ports.WEB_PORT);
    /* The THIS-tree line only once the check has passed: a refused run never claims it. */
    console.log('\nchecking that the app server at ' + app.base + ' is THIS tree\'s (' + ROOT + ')');
    for (const [n, c, x] of await TB.provenThisTree(app.base, ports.PLANT_PORT)) ok(n, c, c ? undefined : x);
    if (fail) give('this run would not be grading THIS tree, so it grades nothing');
    console.log('the app server at ' + app.base + ' is THIS tree\'s (' + ROOT + ')');

    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-quicksaves-'));
    fs.writeFileSync(path.join(scratch, 'open.rules'),
      "rules_version = '2';\nservice cloud.firestore { match /databases/{db}/documents { match /{document=**} { allow read, write: if true; } } }\n");
    fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
      firestore: { rules: 'open.rules' },
      emulators: { firestore: { port: ports.FS_PORT, websocketPort: ports.WS_PORT }, hub: { port: ports.HUB_PORT },
        logging: { port: ports.LOG_PORT }, ui: { enabled: false } }
    }));
    const firebaseBin = path.join(__dirname, 'node_modules', '.bin', 'firebase');
    const env = Object.assign({}, process.env, {
      QUICK_SAVES_INNER: '1', QUICK_SAVES_BASE: app.base, QUICK_SAVES_FS_PORT: String(ports.FS_PORT), QUICK_SAVES_RELAY_PORT: String(ports.RELAY_PORT), QUICK_SAVES_PASSED: String(pass),
      PATH: '/opt/homebrew/opt/openjdk/bin:' + process.env.PATH
    });
    inner = spawn(firebaseBin, [
      'emulators:exec', '--only', 'firestore', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'),
      `node ${JSON.stringify(__filename)}`
    ], { cwd: scratch, env, stdio: 'inherit' });
    const code = await new Promise((res) => { inner.on('close', (c) => res(c === null ? 1 : c)); inner.on('error', (e) => { console.log('FAIL — ' + e.message); res(1); }); });
    app.stop();
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) { /* best effort */ }
    process.exit(code);
  })().catch((e) => give(String((e && e.message) || e)));
  return;
}

/* ---------- inner phase: drive the real app against the emulator ---------- */
/* The outer phase checked that QUICK_SAVES_BASE serves this tree (its checks count in the total), and picked the
   emulator's port. */
pass = Number(process.env.QUICK_SAVES_PASSED) || 0;
const EMU_PORT = Number(process.env.QUICK_SAVES_FS_PORT);
const RELAY_PORT = Number(process.env.QUICK_SAVES_RELAY_PORT);
const APP_URL = `${process.env.QUICK_SAVES_BASE}/app/?fsemu=${RELAY_PORT}&fsuid=${UID}`;
/* The app talks to the emulator through this. While held, what the server says waits here, in order. The hold starts
   as the save itself goes past (its bytes carry `at`), never before: a connection the save still needs to open would
   wait for an answer that is being held, and the save would never leave (one red run in three, 24 Dec 2026). */
const relay = { held: false, at: null, queue: [] };
relay.letGo = () => { relay.held = false; relay.at = null; relay.queue.splice(0).forEach((f) => f()); };
net.createServer((c) => {
  const s = net.connect(EMU_PORT, '127.0.0.1');
  const back = (f) => { if (relay.held) relay.queue.push(f); else f(); };
  let seen = '';
  c.on('data', (d) => {
    if (relay.at) { seen = (seen + d.toString('latin1')).slice(-200000); if (seen.indexOf(relay.at) >= 0) { relay.held = true; relay.at = null; } }
    s.write(d);
  }); c.on('end', () => s.end()); c.on('error', () => s.destroy());
  s.on('data', (d) => back(() => { if (!c.destroyed) c.write(d); }));
  s.on('end', () => back(() => c.end())); s.on('error', () => c.destroy());
}).listen(RELAY_PORT, '127.0.0.1');
(async () => {
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'], downloadBehavior: require(path.join(ROOT, 'tools', 'gate_downloads.js')).downloadBehavior() });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 900 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(APP_URL, { waitUntil: 'networkidle2', timeout: 45000 });

  let hid = null;
  for (let i = 0; i < 80 && !hid; i++) {
    hid = await page.evaluate(() => { try { return (window.LL && LL.householdId) || null; } catch (e) { return null; } });
    if (!hid) await sleep(250);
  }
  console.log('\nthe app is signed in and syncing');
  ok('a household exists to sync into', !!hid, { hid });
  if (!hid) { console.log('\nFAIL — never booted'); await browser.close(); process.exit(1); }


  const docs = `http://localhost:${EMU_PORT}/v1/projects/${PROJECT}/databases/(default)/documents/households/${hid}/`;
  const J = `pregnancy/${UID}`, H = `mhealth/${UID}/cat/health`, T = `mhealth/${UID}/cat/careteam`;
  const has = async (p, id) => { const r = await get(docs + p); return r.status === 200 && r.body.indexOf('"' + id + '"') >= 0; };
  const until = async (fn, ms) => { const t = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > t) return !!v; await sleep(50); } };

  await page.evaluate((uid) => {
    state.pregnancy = {
      id: 'p1', ownerUid: (window.LL && LL.uid) || uid, stage: 'expecting', createdAt: Date.now(),
      lmp: Date.now() - 27 * 7 * 86400000, dueDate: Date.now() + 13 * 7 * 86400000, country: 'in', appts: [], precon: [],
      careTeam: [], symptoms: [], weights: [], bp: [], kicks: [], contractions: [], supplementLog: [],
      supplements: [{ id: 'vit-1', name: 'One' }, { id: 'vit-2', name: 'Two' }, { id: 'vit-3', name: 'Three' }],
      bag: [{ id: 'bag-1', text: 'Shawl', done: false }, { id: 'bag-2', text: 'Snacks', done: false }]
    };
    persist();
  }, UID);
  ok('her pregnancy and her health reach the database', await until(async () => (await has(J, 'bag-2')) && (await has(H, 'vit-2')), 20000));
  ok('and her health inputs are open', await until(() => page.evaluate(() => pregHealthReady()), 20000));
  await sleep(1500); // every answer to that is in

  const took = (id) => page.evaluate((i) => supplementsTakenToday().indexOf(i) >= 0, id);
  const packed = (id) => page.evaluate((i) => !!(state.pregnancy.bag.find((b) => b.id === i) || {}).done, id);
  const logged = async (id) => { const r = JSON.parse((await get(docs + H)).body || '{}'); return JSON.stringify(((((r.fields || {}).data || {}).mapValue || {}).fields || {}).supplementLog || {}).indexOf('"' + id + '"') >= 0; };
  const bagDone = async (id) => { const r = JSON.parse((await get(docs + J)).body || '{}');
    const v = (((((((r.fields || {}).data || {}).mapValue || {}).fields || {}).bag || {}).arrayValue || {}).values || []).map((x) => x.mapValue.fields).find((f) => f.id.stringValue === id);
    return !!(v && v.done && v.done.booleanValue); };
  /* Tap one, its save on the server with the answer held, tap two, and the answer lands before two is sent. */
  async function twice(mark, first, sent, second) {
    relay.at = mark;
    await page.evaluate(first);
    const on = await until(sent, 20000);
    await until(() => relay.queue.length > 0, 5000);
    await sleep(300); // the answer to the first is all in the relay
    await page.evaluate(second);
    const waiting = relay.queue.length;
    relay.letGo();
    await sleep(3000);
    return { on, waiting };
  }

  console.log('\nA  two vitamins, the second just before the first is answered');
  let r = await twice('vit-1', () => { toggleSupplementToday('vit-1'); }, () => logged('vit-1'), () => { toggleSupplementToday('vit-2'); });
  ok('(the first is saved and its answer was held)', r.on && r.waiting > 0, r);
  ok('A both ticks are on her phone', (await took('vit-1')) && (await took('vit-2')), [await took('vit-1'), await took('vit-2')]);
  ok('A both are saved', (await logged('vit-1')) && (await until(() => logged('vit-2'), 5000)));

  console.log('\nB  two things in the hospital bag, the same way');
  r = await twice('bag-1', () => { toggleBag('bag-1'); }, () => bagDone('bag-1'), () => { toggleBag('bag-2'); });
  ok('(the first is saved and its answer was held)', r.on && r.waiting > 0, r);
  ok('B both are ticked on her phone', (await packed('bag-1')) && (await packed('bag-2')), [await packed('bag-1'), await packed('bag-2')]);
  ok('B both are saved', (await bagDone('bag-1')) && (await until(() => bagDone('bag-2'), 5000)));

  console.log('\nC  her care team saved, and a vitamin ticked before that is answered');
  r = await twice('team-1', () => { state.pregnancy.careTeam = [{ id: 'team-1', name: 'Midwife', role: 'midwife' }]; persist(); }, () => has(T, 'team-1'), () => { toggleSupplementToday('vit-3'); });
  ok('(the first is saved and its answer was held)', r.on && r.waiting > 0, r);
  ok('C the vitamin is ticked on her phone', await took('vit-3'));
  ok('C and saved', await until(() => logged('vit-3'), 5000));

  console.log('\nD  what another phone saves is still taken in');
  const from = async (p, field, value) => { const d = JSON.parse((await get(docs + p)).body); d.fields.data.mapValue.fields[field] = value;
    return (await req('PATCH', docs + p, { fields: d.fields })).status; };
  const list = (id, more) => ({ arrayValue: { values: [{ mapValue: { fields: Object.assign({ id: { stringValue: id } }, more) } }] } });
  ok('(another phone saves a weight and a contraction)', (await from(H, 'weights', list('kg-9', { at: { integerValue: String(Date.now()) }, kg: { integerValue: '61' }, unit: { stringValue: 'kg' } }))) === 200
    && (await from(J, 'contractions', list('con-9', { start: { integerValue: String(Date.now() - 60000) }, end: { integerValue: String(Date.now()) } }))) === 200);
  ok('D the weight arrives', await until(() => page.evaluate(() => (state.pregnancy.weights || []).some((w) => w.id === 'kg-9')), 8000));
  ok('D the contraction arrives', await until(() => page.evaluate(() => (state.pregnancy.contractions || []).some((w) => w.id === 'con-9')), 8000));
  ok('D and nothing of hers went', (await took('vit-2')) && (await took('vit-3')) && (await packed('bag-2')));

  ok('no uncaught page errors', errs.length === 0, errs.join(' | '));
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'QUICK-SAVES: FAIL' : 'QUICK-SAVES: PASS'));
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
