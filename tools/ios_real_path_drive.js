#!/usr/bin/env node
/* The driver half of tools/ios_real_path_proof.sh (run by it inside `firebase emulators:exec`; not run by hand).
 *
 * It serves WEB_ROOT with that tree's own tools/serve.js, puts a thin proxy in front that adds ONE script tag to
 * /app/ (the harness page script below, which exists only here and is never committed into app/), seeds throwaway
 * households into the Auth and Firestore EMULATORS, launches the Release app on the simulator once per state, and
 * reads what the real path left behind: the App Group plist the widget reads, and the long-press items SpringBoard
 * stored. Nothing here writes either of them.
 *
 * The page script does four things: turns on the app's own localhost emulator hooks (?authemu= ?fsemu=,
 * app/firebase-init.js), signs in or out through the app's own SDK and LL.signOut when asked, reports what the
 * page holds, and passes every CubbyWidget.setSnapshot call through unchanged while noting its answer (the one
 * exception is the --self-test plant "drop-owner", which removes the owner tag to prove the assertions go red). */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const need = (k) => { const v = process.env[k]; if (!v) { console.error('✖ ' + k + ' is not set: run tools/ios_real_path_proof.sh'); process.exit(2); } return v; };
const WEB_ROOT = need('RP_WEB_ROOT'), APP = need('RP_APP'), UDID = need('RP_UDID'), OUT = need('RP_OUT');
const AUTH_PORT = Number(need('RP_AUTH_PORT')), FS_PORT = Number(need('RP_FS_PORT'));
const WEB_PORT = Number(need('RP_WEB_PORT')), PROXY_PORT = Number(need('RP_PROXY_PORT'));
const SELF_TEST = process.env.RP_SELF_TEST === '1';
const ONLY = process.env.RP_ONLY || '';
const HOLD_MIN = Number(process.env.RP_HOLD || 0), RELEASE = process.env.RP_RELEASE || '';
const BUNDLE = 'com.littlecubby.app', GROUP = 'group.com.littlecubby.app';
const PAGE_PROJECT = 'little-log-a9caa';   // the id app/firebase-init.js gives the SDK; it only ever reaches the emulator here
const PASSWORD = 'emulator-only-pw-realpath';
const WAIT_MS = 75000, SETTLE_MS = 7000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------------------------------------------------------- the page script, served only by this proxy */
function pageScript() {
  if (location.hostname !== 'localhost') return;
  var q = new URLSearchParams(location.search), added = false;
  if (!q.get('authemu')) { q.set('authemu', '__AUTH__'); added = true; }
  if (!q.get('fsemu')) { q.set('fsemu', '__FS__'); added = true; }
  if (added) history.replaceState(null, '', location.pathname + '?' + q + location.hash);
  var calls = [], errors = [], csp = [], born = Date.now(), busy = false;
  document.addEventListener('securitypolicyviolation', function (e) { if (csp.length < 20) csp.push(e.violatedDirective + ' ' + e.blockedURI); });
  window.addEventListener('error', function (e) { if (errors.length < 20) errors.push(String(e.message)); });
  var mutate = null;
  function watchPlugin() {
    var W = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CubbyWidget;
    if (!W || W.__rp || typeof W.setSnapshot !== 'function') return;
    var real = W.setSnapshot.bind(W);
    var seen = function (arg) {
      var a = Object.assign({}, arg);
      if (mutate === 'drop-owner') delete a.owner;
      var c = { state: null, owner: !!a.owner };
      try { c.state = JSON.parse(a.json).state; } catch (e) {}
      calls.push(c); if (calls.length > 30) calls.shift();
      return real(a).then(function (r) { c.ok = !!(r && r.ok); return r; }, function (e) { c.error = String(e && e.message || e); throw e; });
    };
    try { W.setSnapshot = seen; W.__rp = true; } catch (e) {}
  }
  watchPlugin();
  function report() {
    var L = window.LL || {}, u = null, o = { href: location.pathname, calls: calls, errors: errors, csp: csp, born: born };
    try {
      var h = document.querySelector('#sheet.show h2');
      o.sheet = h ? h.textContent.replace(/\s+/g, ' ').trim().slice(0, 80) : null;
    } catch (e) {}
    try { u = L.auth && L.auth.currentUser; } catch (e) {}
    o.uid = u ? u.uid : null; o.hhBooted = L.hhBooted || 0; o.live = !!L.live;
    try { o.babies = state.babies.length; o.preg = state.pregnancy ? state.pregnancy.stage : null; o.due = state.pregnancy ? state.pregnancy.dueDate : null; } catch (e) {}
    try { o.loss = !!myLossHolding(); } catch (e) {}
    try { o.native = !!window.Capacitor.isNativePlatform(); } catch (e) { o.native = false; }
    o.binary = window.__cubbyWidgetBinary || null; o.patched = !!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CubbyWidget && window.Capacitor.Plugins.CubbyWidget.__rp);
    return o;
  }
  function tick() {
    watchPlugin();
    fetch('/__harness/report', { method: 'POST', cache: 'no-store', body: JSON.stringify(report()) })
      .then(function (r) { return r.json(); })
      .then(function (cmd) {
        mutate = cmd.mutate || null;
        var L = window.LL;
        if (busy || !L || !L.auth || Date.now() - born < 2500) return;   // the signed-out first paint happens first, as for a person
        if (cmd.action === 'signin' && !L.auth.currentUser) {
          busy = true;
          L.auth.signInWithEmailAndPassword(cmd.email, cmd.password)
            .then(function () { busy = false; }, function (e) { busy = false; errors.push('sign in: ' + (e && e.code)); });
        } else if (cmd.action === 'signout' && L.auth.currentUser && typeof L.signOut === 'function') {
          busy = true;
          Promise.resolve(L.signOut()).then(function () { busy = false; }, function () { busy = false; });
        }
      }).catch(function () {});
  }
  setInterval(tick, 500);
}

/* ---------------------------------------------------------------- servers */
let command = { action: null }, lastReport = null;
function startProxy() {
  const script = '(' + pageScript.toString().replace('__AUTH__', String(AUTH_PORT)).replace('__FS__', String(FS_PORT)) + ')();';
  // The page may talk to this Mac only. A request for anything else (production included) is refused by the webview.
  const csp = "connect-src 'self' data: blob: http://localhost:* ws://localhost:*; frame-src 'self' http://localhost:*";
  const server = http.createServer((req, res) => {
    const url = req.url || '/', p = url.split('?')[0];
    if (p === '/__harness/boot.js') { res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }); return res.end(script); }
    if (p === '/__harness/report') {
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        try { lastReport = JSON.parse(body); lastReport.at = Date.now(); } catch (e) {}
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(command));
      });
      return;
    }
    const up = http.request({ host: '127.0.0.1', port: WEB_PORT, path: url, method: req.method }, (r) => {
      if (p !== '/app/' && p !== '/app/index.html') { res.writeHead(r.statusCode, r.headers); return r.pipe(res); }
      const chunks = [];
      r.on('data', (d) => chunks.push(d));
      r.on('end', () => {
        const html = Buffer.concat(chunks).toString('utf8');
        const out = html.replace(/<head(\s[^>]*)?>/i, (m) => m + '<script src="/__harness/boot.js"></script>');
        if (out === html) console.error('✖ no <head> in ' + p + ': the harness script was not added');
        res.writeHead(r.statusCode, { 'Content-Type': 'text/html', 'Content-Security-Policy': csp, 'Cache-Control': 'no-store' });
        res.end(out);
      });
    });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  return new Promise((ok, no) => { server.once('error', no); server.listen(PROXY_PORT, () => ok(server)); });
}

async function startWeb() {
  const proc = spawn(process.execPath, [path.join(WEB_ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { proc.kill(); } catch (e) {} });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch('http://127.0.0.1:' + WEB_PORT + '/app/')).ok) break; } catch (e) {}
    await sleep(250);
  }
  for (const f of ['app/index.html', 'app/native-bridge.js', 'app/widget-snapshot.js', 'app/store-firebase.js']) {
    const served = await fetch('http://127.0.0.1:' + WEB_PORT + '/' + f).then((r) => r.text());
    if (proc.exitCode !== null || served !== fs.readFileSync(path.join(WEB_ROOT, f), 'utf8')) throw new Error('the server is not serving ' + WEB_ROOT + '/' + f);
  }
  return proc;
}

/* ---------------------------------------------------------------- emulator seeding (throwaway users, emulator only) */
const value = (v) => {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(value) } };
  return { mapValue: { fields: fields(v) } };
};
const fields = (o) => Object.keys(o).reduce((a, k) => { a[k] = value(o[k]); return a; }, {});
async function put(doc, data) {
  const r = await fetch('http://127.0.0.1:' + FS_PORT + '/v1/projects/' + PAGE_PROJECT + '/databases/(default)/documents/' + doc,
    { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: 'Bearer owner' }, body: JSON.stringify({ fields: fields(data) }) });
  if (!r.ok) throw new Error('emulator seed ' + doc + ': ' + r.status + ' ' + (await r.text()).slice(0, 200));
}
async function makeUser(email) {
  const r = await fetch('http://127.0.0.1:' + AUTH_PORT + '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=emulator-only',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }) });
  const j = await r.json();
  if (!j.localId) throw new Error('emulator user ' + email + ': ' + JSON.stringify(j).slice(0, 200));
  return j.localId;
}
/* A settled parent: setupDone, so no first-run sheet sits over the screenshot (app/store-firebase.js maybeFirstRun). */
const PARENT = { name: 'Sam Test', photoURL: '', role: 'owner', relationship: 'Mama Bear', setupDone: true };
async function household(who, app) {
  const email = who + '@realpath.test', uid = await makeUser(email), hid = 'hh-' + who;
  await put('households/' + hid, {
    ownerId: uid, members: { [uid]: 'owner' },
    memberInfo: { [uid]: PARENT },
    app: Object.assign({ babies: [], activeBabyId: null }, app),
  });
  await put('users/' + uid, { householdId: hid, name: 'Sam Test', email });
  return { email, uid, hid };
}
async function seed() {
  const now = Math.floor(Date.now() / 60000) * 60000, MIN = 60000, DAY = 86400000;
  const t = { feed: now - 65 * MIN, sleepStart: now - 200 * MIN, sleepEnd: now - 140 * MIN, nappy: now - 30 * MIN, due: now + 120 * DAY };
  const baby = await household('baby', { babies: [{ id: 'b1', name: 'Robin', birth: now - 130 * DAY }], activeBabyId: 'b1' });
  const ev = (id, e) => put('households/' + baby.hid + '/events/' + id, Object.assign({ id, babyId: 'b1', authorId: baby.uid }, e));
  await ev('f1', { type: 'feed', method: 'bottle', amount: 120, unit: 'ml', time: t.feed });
  await ev('s1', { type: 'sleep', time: t.sleepStart, end: t.sleepEnd });
  await ev('d1', { type: 'diaper', kind: 'wet', time: t.nappy });
  const preg = await household('pregnant', {});
  await put('households/' + preg.hid + '/pregnancy/' + preg.uid, {
    ownerUid: preg.uid, sharedWith: [],
    data: { id: 'p1', ownerUid: preg.uid, stage: 'expecting', dueDate: t.due, lmp: t.due - 280 * DAY, createdAt: now - 40 * DAY, bornBabyId: null, moments: [], appts: [] },
  });
  const loss = await household('loss', {});
  await put('households/' + loss.hid, {
    ownerId: loss.uid, members: { [loss.uid]: 'owner' },
    memberInfo: { [loss.uid]: PARENT },
    app: { babies: [], activeBabyId: null, lossHolding: { [loss.uid]: { at: now - 3 * DAY } } },
  });
  return { t, baby, preg, loss };
}

/* ---------------------------------------------------------------- reading the simulator */
const simctl = (...a) => execFileSync('xcrun', ['simctl', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const quiet = (...a) => { try { return simctl(...a); } catch (e) { return ''; } };

function groupDir() { return quiet('get_app_container', UDID, BUNDLE, GROUP).trim(); }
/* { snapshot: object|null, raw: string|null, owner: string|null, group: bool } as the widget would find them. */
function readGlass() {
  const dir = groupDir();
  if (!dir) return { group: false, snapshot: null, raw: null, owner: null };
  const file = path.join(dir, 'Library', 'Preferences', GROUP + '.plist');
  let o = {};
  if (fs.existsSync(file)) {
    try { o = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' })); } catch (e) { o = {}; }
  }
  let snap = null;
  try { snap = o.appSnapshot ? JSON.parse(o.appSnapshot) : null; } catch (e) { snap = null; }
  return { group: true, snapshot: snap, raw: o.appSnapshot || null, owner: o.appOwner || null };
}

/* The long-press items SpringBoard holds for the app, from a copy of the simulator's applicationState.db: null when it
   holds none, else [{ type, title }]. This is the system's own store, not the app's answer about itself. */
const MENU_PY = `
import plistlib, sqlite3, sys
db = sqlite3.connect(sys.argv[1])
row = db.execute("select value from kvs_debug where application_identifier=? and key='SBApplicationShortcutItems'", (sys.argv[2],)).fetchone()
if not row: sys.exit(3)
d = row[0]
while isinstance(d, (bytes, bytearray)): d = plistlib.loads(bytes(d))
objs = d['$objects']
def get(u):
    o = objs[u.data] if isinstance(u, plistlib.UID) else u
    if isinstance(o, dict) and 'NS.keys' in o: return {get(k): get(v) for k, v in zip(o['NS.keys'], o['NS.objects'])}
    if isinstance(o, dict) and 'NS.objects' in o: return [get(v) for v in o['NS.objects']]
    return None if o == '$null' else o
import json
items = get(d['$top']['root']).get('applicationShortcutItems') or []
print(json.dumps([{'type': i.get('type'), 'title': i.get('title')} for i in items]))
`;
function readMenu() {
  const src = path.join(os.homedir(), 'Library/Developer/CoreSimulator/Devices', UDID, 'data/Library/FrontBoard/applicationState.db');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-rp-menu-'));
  try {
    for (const s of ['', '-wal', '-shm']) { if (fs.existsSync(src + s)) fs.copyFileSync(src + s, path.join(dir, 'state.db' + s)); }
    return JSON.parse(execFileSync('/usr/bin/python3', ['-I', '-c', MENU_PY, path.join(dir, 'state.db'), BUNDLE], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  } catch (e) {
    if (e.status !== 3) return { error: String(e.stderr || e.message).slice(-300) };
    return null;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/* ---------------------------------------------------------------- the states */
const BASE_MENU = ['go-note', 'go-health'], BABY_MENU = ['go-feed', 'go-sleep', 'go-diaper', 'go-note'];
const TAG = /^o1\.[0-9a-f]{16}$/;
function ownerTagOf(uid) {   // the served web tree's own function, when it has one
  try { const f = require(path.join(WEB_ROOT, 'app', 'widget-snapshot.js')).widgetOwnerTag; return typeof f === 'function' ? f(uid) : null; } catch (e) { return null; }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/* Every assertion, as [name, pass, what was found]. */
function judge(want, glass, menu, page) {
  const s = glass.snapshot, out = [];
  const ok = (n, c, got) => out.push([n, !!c, got]);
  ok('the page is the native app and the binary answered a snapshot version', page && page.native && page.binary && page.binary.snapshot, page && { native: page.native, binary: page.binary });
  if (want.uid) ok('signed in against the emulator, household booted and live', page && page.uid === want.uid && page.hhBooted > 0 && page.live, page && { uid: page.uid, hhBooted: page.hhBooted, live: page.live });
  else ok('nobody is signed in', page && page.uid === null, page && page.uid);
  if (want.page) for (const k of Object.keys(want.page)) ok('the page loaded the seeded ' + k + ' = ' + want.page[k], page && page[k] === want.page[k], page && page[k]);
  ok('App Group container exists', glass.group, glass.group);
  ok('appSnapshot state is "' + want.state + '"', s && s.state === want.state, s ? s.state : 'no appSnapshot');
  ok('appSnapshot v is 1 and pregnancy is null', s && s.v === 1 && s.pregnancy === null, s && { v: s.v, pregnancy: s.pregnancy });
  ok('appSnapshot shortcuts = ' + JSON.stringify(want.shortcuts), s && same(s.shortcuts, want.shortcuts), s && s.shortcuts);
  ok('appSnapshot babies = ' + JSON.stringify(want.babies), s && same((s.babies || []).map((b) => b.name), want.babies), s && (s.babies || []).map((b) => b.name));
  if (want.last) ok('the baby\'s last feed, sleep and nappy are the seeded times', s && s.babies[0] && same(s.babies[0].last, want.last), s && s.babies[0] && s.babies[0].last);
  if (want.uid) {
    const tag = ownerTagOf(want.uid);
    ok('appOwner is this account\'s tag', glass.owner && TAG.test(glass.owner) && (!tag || glass.owner === tag), { stored: glass.owner, webTreeComputes: tag });
  } else ok('appOwner is absent', s && !glass.owner, glass.owner);
  if (want.never) ok('nothing of the family is in the stored snapshot', glass.raw && !want.never.some((w) => glass.raw.includes(String(w))), glass.raw && glass.raw.slice(0, 160));
  const types = Array.isArray(menu) ? menu.map((i) => i.type) : menu;
  ok('long-press menu = ' + JSON.stringify(want.menu), same(types, want.menu), menu);
  return out;
}

function fresh() {
  quiet('terminate', UDID, BUNDLE);
  quiet('uninstall', UDID, BUNDLE);
  simctl('install', UDID, APP);
}

async function until(want, ms) {
  const stop = Date.now() + ms;
  let res;
  do {
    res = judge(want, readGlass(), readMenu(), lastReport && Date.now() - lastReport.at < 5000 ? lastReport : null);
    if (res.every((r) => r[1])) return res;
    await sleep(1500);
  } while (Date.now() < stop);
  return res;
}
/* Reached, then still true SETTLE_MS later: a passing value on its way to a wrong one does not count. */
async function expect(want, ms) {
  let res = await until(want, ms || WAIT_MS);
  if (res.every((r) => r[1])) { await sleep(SETTLE_MS); res = await until(want, 3000); }
  return res;
}

function print(res) { for (const [n, c, got] of res) console.log((c ? '  ok   ' : '  FAIL ') + n + (c ? '' : '   found: ' + JSON.stringify(got === undefined ? null : got).slice(0, 500))); }
function save(name, res) {
  const glass = readGlass(), menu = readMenu();
  fs.writeFileSync(path.join(OUT, name + '.json'), JSON.stringify({ glass, menu, page: lastReport, assertions: res }, null, 1));
  quiet('io', UDID, 'screenshot', path.join(OUT, name + '.png'));
}

/* One state on a fresh install: nothing of an earlier state may answer for it. */
async function scenario(name, steps, mutate) {
  fresh();
  lastReport = null;
  const before = readGlass(), menuBefore = readMenu();
  command = { action: null };
  console.log('\n▸ ' + name);
  /* SpringBoard keeps an app's long-press items across an uninstall, so an earlier run's (or a fixture's) may still be
     there. Every state therefore opens signed out first, where this launch has to put the base items back. */
  if (menuBefore) console.log('  · SpringBoard still holds items from an earlier install: ' + menuBefore.map((i) => i.type).join(', '));
  const all = [['fresh install: no snapshot in the App Group before launch', !before.snapshot && !before.owner, before]];
  print(all);
  if (!all[0][1]) return all;
  simctl('launch', UDID, BUNDLE);
  let i = 0;
  for (const step of steps) {
    command = Object.assign({ mutate: mutate || null }, step.cmd);
    if (step.label) console.log('  · ' + step.label);
    const res = await expect(step.want, step.ms);
    print(res);
    save(name + (steps.length > 1 ? '-' + (++i) : ''), res);
    all.push(...res);
    if (!res.every((r) => r[1])) {
      const p = lastReport || {};
      console.log('    page: ' + JSON.stringify({ uid: p.uid, babies: p.babies, preg: p.preg, loss: p.loss, setSnapshotCalls: p.calls, errors: p.errors, blocked: p.csp }));
      break;
    }
  }
  quiet('terminate', UDID, BUNDLE);
  return all;
}

/* The servers stay up for hands on the simulator. Each change of what the page holds is one line in held.jsonl. */
async function hold() {
  command = { action: null };
  const stop = Date.now() + HOLD_MIN * 60000, log = path.join(OUT, 'held.jsonl');
  if (RELEASE) fs.rmSync(RELEASE, { force: true });
  console.log('\n▸ holding up to ' + HOLD_MIN + ' min; touch ' + RELEASE + ' to end. Page changes go to ' + log);
  let was = '';
  while (Date.now() < stop && !(RELEASE && fs.existsSync(RELEASE))) {
    const p = lastReport && Date.now() - lastReport.at < 3000 ? lastReport : null;
    const now = JSON.stringify(p ? { born: p.born, uid: p.uid, live: p.live, sheet: p.sheet, errors: p.errors } : { page: 'closed' });
    if (now !== was) { fs.appendFileSync(log, JSON.stringify(Object.assign({ t: new Date().toISOString().slice(11, 19) }, JSON.parse(now))) + '\n'); was = now; }
    await sleep(500);
  }
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const web = await startWeb();
  const proxy = await startProxy();
  console.log('▸ serving ' + WEB_ROOT + ' on :' + WEB_PORT + ', the app sees it through :' + PROXY_PORT + '; emulators auth :' + AUTH_PORT + ' firestore :' + FS_PORT);
  const d = await seed();
  const { t } = d;
  const signin = (who) => ({ action: 'signin', email: who.email, password: PASSWORD });
  const signedOut = { uid: null, state: 'signedOut', shortcuts: [], babies: [], menu: BASE_MENU };
  const babyWant = { uid: d.baby.uid, state: 'ok', shortcuts: ['feed', 'sleep', 'diaper'], babies: ['Robin'], menu: BABY_MENU,
    last: { feed: t.feed, sleep: t.sleepEnd, nappy: t.nappy } };
  /* Every state starts here, as a person does: the app opened with nobody signed in. */
  const opened = { label: 'open the app, nobody signed in', cmd: { action: null }, want: signedOut };
  /* The baby state last, so the simulator is left holding it for the long-press step a person does by eye. */
  const list = [
    ['signed-out', [opened]],
    ['pregnant', [opened, { label: 'sign in', cmd: signin(d.preg), want: { uid: d.preg.uid, state: 'quiet', shortcuts: [], babies: [], menu: BASE_MENU,
      page: { babies: 0, preg: 'expecting', due: t.due }, never: [t.due, 'p1', 'expecting'] } }]],
    ['bereaved', [opened, { label: 'sign in', cmd: signin(d.loss), want: { uid: d.loss.uid, state: 'quiet', shortcuts: [], babies: [], menu: BASE_MENU,
      page: { babies: 0, loss: true } } }]],
    ['signed-out-after-family', [opened,
      { label: 'sign in (the family reaches the glass)', cmd: signin(d.baby), want: babyWant },
      { label: 'sign out through the app (the family leaves it)', cmd: { action: 'signout' }, want: Object.assign({ never: ['Robin', String(t.feed)] }, signedOut) },
    ]],
    ['baby', [opened, { label: 'sign in', cmd: signin(d.baby), want: babyWant }]],
  ].filter(([n]) => !ONLY || n === ONLY);
  if (!list.length) throw new Error('no state named ' + ONLY + ' (signed-out, pregnant, bereaved, signed-out-after-family, baby)');

  let failed = 0;
  if (SELF_TEST) {
    console.log('\n▸ self-test: the page drops the owner tag before the plugin; the baby state must go red');
    const res = await scenario('selftest-drop-owner', [opened, { label: 'sign in', cmd: signin(d.baby), want: babyWant, ms: 40000 }], 'drop-owner');
    const red = res.filter((r) => !r[1]).map((r) => r[0]);
    const calls = (lastReport && lastReport.calls) || [];
    const planted = red.some((n) => /appSnapshot state is "ok"/.test(n)) && red.some((n) => /long-press menu/.test(n))
      && calls.some((c) => c.state === 'ok' && c.owner === false && c.ok === false);
    console.log(planted ? '  self-test ok: red as planted (the binary refused an ok snapshot with no owner)' : '  self-test FAILED: the plant did not go red the way it must');
    if (!planted) failed++;
  }
  const summary = [];
  for (const [name, steps] of list) {
    const res = await scenario(name, steps);
    const bad = res.filter((r) => !r[1]).length;
    summary.push((bad ? 'FAIL ' : 'ok   ') + name + ' (' + (res.length - bad) + '/' + res.length + ')');
    if (bad) failed++;
  }
  console.log('\n▸ states\n  ' + summary.join('\n  '));
  if (HOLD_MIN > 0 && list.some(([n]) => n === 'baby')) await hold();
  proxy.close(); web.kill();
  console.log('  evidence: ' + OUT);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('✖ ' + (e && e.stack || e)); process.exit(1); });
