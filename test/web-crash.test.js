/* web-crash: a crash in a family's browser or app reaches D1, scrubbed, and is seen (Nov 2026).
 *
 *   node test/web-crash.test.js <url>               every section, D1 as node:sqlite (the shim)
 *   node test/web-crash.test.js <url> --self-test   also: each mutant below must turn its section red
 *   node test/web-crash.test.js <url> --d1          every section on workerd's OWN D1 (Miniflare, offline)
 *   <url> is the tree server tools/gates.js passes; run alone, this tree's serve.js is started on a free port.
 *
 * Before this, a JavaScript crash on a phone was invisible. app/crash.js now sends one scrubbed report per
 * crash to /api/err, worker.js recordWebError stores a count per signature, and tools/web_crash_report.js and
 * the admin's Crashes section read it. What is proved here, each against the real code:
 *   1. the scrub (workers/crash/core.mjs): an email, a Firestore id, a uid, a phone number, a date, a URL query,
 *      an invite path and a family's typed text never survive; code names and property names do (companions);
 *   2. the page's scrubber (app/crash.js, loaded in a VM) answers exactly as core.mjs does on every case;
 *   3. POST /api/err through the real worker.js fetch handler over D1, clock pinned (Saturday 28 November 2026,
 *      06:00 UTC, day and hour): a RAW report (as a page that skipped the scrub would send it) lands with every
 *      id gone; same-origin, 4 KB, the limiter failing closed, the day's ceiling, one row per signature, the
 *      retention sweep;
 *   4. a real page in Chrome: the app at /app/?baby=mayaname throws and rejects; the beacon the page sends
 *      is already scrubbed (the client half), the row in D1 is scrubbed (the server half), the build is the
 *      tree's CACHE, 5 a load and one per signature; a script that does not load is reported; the boot
 *      watchdog fires on a page that never renders (store-firebase.js held forever) and on the connection
 *      card, and stays quiet on a page that renders (the companion);
 *   5. the CLI's render and the admin's Crashes check over those rows: a spike turns the check red.
 * --self-test, each in a temp tree, each required RED in the section it breaks while the rest stays green:
 *   the page's scrub off (4 red at the beacon, D1 still clean: the server half holds), the Worker's scrub off
 *   (3 red), the watchdog not started (4 red), the route gone from fetch (3 and 4 red), the spike ratio 30
 *   (the CLI's own self-test red).
 */
'use strict';
const D1 = process.argv.includes('--d1');
if (D1) process.env.CUBBY_D1_ENGINE = 'miniflare'; else delete process.env.CUBBY_D1_ENGINE;
const fs = require('fs');
const os = require('os');
const vm = require('vm');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { waitFor } = require('./helpers/wait-for');
const { freePorts, appServer, provenThisTree } = require('./helpers/tree-base');

const REPO = path.join(__dirname, '..');
const ARG = (k) => { const a = process.argv.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const ROOT = ARG('root') || REPO;                 // a mutant's tree (worker.js, workers/, app/crash.js); the app is REPO's
const SECTIONS = (ARG('sections') || '1,2,3,4,5').split(',');
const SELF = process.argv.includes('--self-test');
const URL_ARG = process.argv.slice(2).find((a) => /^https?:\/\//.test(a)) || null;
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let importN = 0;
const imp = (root, rel) => import(pathToFileURL(path.join(root, rel)).href + '?n=' + (++importN));

let pass = 0, fail = 0;
const failed = [];
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  ok   ' + n); }
  else { fail++; failed.push(n); console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + (typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 500) : '')); }
};

/* What must never land. Each is in the messages, stacks, file names and URLs below. */
const EMAIL = 'parent.one@example.com';
const FSID = 'Xk3pQ9rT2vLm8NwZ4bHc';           // a Firestore auto-id, 20
const FSID2 = 'HJkqWERtyuPLmnbvCXza';          // 20, no digit, two capitals together
const FSID3 = 'aBcDeFgHiJkLmNoPqRsT';          // 20, no digit, no two capitals together (1 Firestore id in ~2,000)
const FSIDL = 'qmzvtrkpwxjhbnlcdfgs';          // 20, all lowercase: only its place in a path gives it away
const UID = 'aZ9kLmN0pQrStUvWxYz123AbCdEf';    // a Firebase uid, 28
const PHONE = '050 123 4567';
const DATE = '2026-03-14';
const QWORD = 'mayaname';                       // only the URL rule can remove it (lowercase, short)
const TYPED = 'Maya Rose';                      // a family's text, quoted by a JSON.parse error
const INVITE = 'Ab12Cd34Ef56Gh78Ij90';
const SECRETS = [EMAIL, 'parent.one', 'example.com', FSID, FSID2, FSID3, FSIDL, UID, '1234567', '4567', DATE, '03-14', QWORD, TYPED, 'Maya', INVITE, 'evil.example'];
const leaks = (text) => SECRETS.filter((s) => String(text).includes(s));
const HOST = 'little-cubby.com';

/* The scrub's cases: [input, what must be gone, what must stay]. */
const CASES = [
  ['save failed for ' + EMAIL + ' in households/' + FSID + '/events/' + FSID2, [EMAIL, FSID, FSID2], ['save failed for', '<email>', 'households/<id>/events/<id>']],
  ['uid ' + UID + ' not a member', [UID], ['uid <id> not a member']],
  ['no document ' + FSID3 + ' to update', [FSID3], ['no document <id> to update']],
  ['No document to update: households/' + FSIDL + '/events/' + FSID3, [FSIDL, FSID3], ['households/<id>/events/<id>']],
  ['onAuthStateChanged is not a function', [], ['onAuthStateChanged is not a function']],
  ['at /app/vendor/firebase/firebase-auth-compat.js', [], ['/app/vendor/firebase/firebase-auth-compat.js']],
  ['call ' + PHONE + ' or on ' + DATE, ['123', '4567', DATE], ['call <n> or on <n>']],
  ['encoded parent.one%40example.com', ['parent.one', 'example.com'], ['<email>']],
  ['Failed to fetch https://' + HOST + '/app/?baby=' + QWORD + '#x', [QWORD, '#x'], ['Failed to fetch /app/']],
  ['GET https://evil.example/collect?u=' + QWORD, ['evil.example', QWORD], ['GET <url>']],
  ['link https://' + HOST + '/join/' + INVITE, [INVITE], ['/join/<id>']],
  ['Unexpected token \'M\', "' + TYPED + '" is not valid JSON', [TYPED], ["Unexpected token 'M'", '"<str>" is not valid JSON']],
  ['bad value “' + TYPED + '” and `' + TYPED + '`', [TYPED], ['"<str>"']],
  ["Cannot read properties of undefined (reading 'babies')", [], ["Cannot read properties of undefined (reading 'babies')"]],
  ["can't find '" + TYPED + " is late'", [TYPED], ["'<str>'"]],
  ['cubbyTrackScreen is not defined', [], ['cubbyTrackScreen is not defined']],
  ['renderPregMoments failed at step 12 of 40', [], ['renderPregMoments failed at step 12 of 40']],
  ['blob:https://' + HOST + '/6f1c0b8e-1234-4000-8000-00000000abcd', ['6f1c0b8e'], ['<blob>']],
  ['token eyJhbGciOiJSUzI1NiJ9.eyJ1aWQiOiJ4In0.c2lnbmF0dXJlMTIz', ['eyJ', 'c2lnbmF0dXJlMTIz'], ['token <token>']],
  ["Can't find variable: cubbyGuide", [], ["Can't find variable: cubbyGuide"]],
  ['bundle firebase-firestore-compat failed, and abcdefghijklmnopabcdefghijklmnop', ['abcdefghijklmnopabcdefghijklmnop'], ['firebase-firestore-compat', 'and <id>']],
  ['word '.repeat(400), [], []],
];
const STACKS = [
  'TypeError: x\n    at saveEntry (https://' + HOST + '/app/store-firebase.js:120:14)\n    at https://' + HOST + '/app/index.html?baby=' + QWORD + ':2700:3\n    at async Promise.all (index 0)',
  'Error: y\nsave' + FSID + '@https://' + HOST + '/app/index.html:20:5\n@https://evil.example/x.js:1:2\nglobal code@https://' + HOST + '/app/crash.js:3:4\n[native code]',
  'Error\n    at Object.<anonymous> (chrome-extension://abcdefghijklmnopabcdefghijklmnop/inject.js:1:99)',
];

/* ---------- 1 and 2: the scrub, and the page's copy of it ---------- */
async function scrubSections() {
  const C = await imp(ROOT, 'workers/crash/core.mjs');
  if (SECTIONS.includes('1')) {
    console.log('\n1. the scrub (workers/crash/core.mjs): ids, addresses, numbers, queries and typed text go; code stays');
    for (const [input, gone, stay] of CASES) {
      const out = C.scrubText(input, HOST);
      const label = input.length > 70 ? input.slice(0, 67) + '...' : input;
      ok('scrub: ' + label + ' -> ' + out.slice(0, 80), gone.every((g) => !out.includes(g)) && stay.every((s) => out.includes(s)), out);
    }
    ok('scrub: a message is kept to 300 characters', C.scrubText('word '.repeat(400), HOST).length <= 300 && C.scrubText('word '.repeat(400), HOST).length >= 299, C.scrubText('word '.repeat(400), HOST).length);
    ok('scrub: scrubbing twice changes nothing (the Worker scrubs what the page scrubbed)', CASES.every(([i]) => C.scrubText(C.scrubText(i, HOST), HOST) === C.scrubText(i, HOST)));
    const f = C.parseStack(STACKS[0], HOST).concat(C.parseStack(STACKS[1], HOST), C.parseStack(STACKS[2], HOST));
    ok('stack: V8 and JavaScriptCore frames parse, file as a path, line and column kept', f.length === 6 && f[0].fn === 'saveEntry' && f[0].file === '/app/store-firebase.js' && f[0].line === 120 && f[0].col === 14
      && f[1].file === '/app/index.html' && f[1].line === 2700, f);
    ok('stack: another host, and an extension, are <other>; no query survives in a file', f[3].file === '<other>' && f[5].file === '<other>' && !leaks(JSON.stringify(f)).length, f);
    ok('stack: an id inside a function name is scrubbed', f[2].fn === '<id>' && f[4].fn === 'global code', [f[2], f[4]]);
    const n = C.normalize({ v: 1, kind: 'error', name: 'TypeError', message: 'for ' + EMAIL, where: { file: 'https://' + HOST + '/app/?baby=' + QWORD, line: 3, col: 4 }, stack: [{ fn: 'a', file: 'https://' + HOST + '/app/index.html?t=' + QWORD, line: 1, col: 2 }], build: 'v382', platform: 'ios', route: 'home', uid: UID, hid: FSID }, HOST);
    ok('normalize: only the named fields are kept (a uid or household sent along is dropped)', n.ok && JSON.stringify(Object.keys(n.report)) === JSON.stringify(['kind', 'name', 'message', 'where', 'stack', 'build', 'platform', 'route']) && !leaks(JSON.stringify(n.report)).length, n);
    ok('normalize: an unknown kind, platform or build is refused or defaulted', !C.normalize({ v: 1, kind: 'pixel', message: 'x' }, HOST).ok
      && C.normalize({ v: 1, kind: 'error', message: 'x', platform: 'tv', build: 'latest' }, HOST).report.platform === 'web'
      && C.normalize({ v: 1, kind: 'error', message: 'x', build: 'latest' }, HOST).report.build === 'v0' && !C.normalize({ v: 2, kind: 'error', message: 'x' }, HOST).ok);
  }
  if (SECTIONS.includes('2')) {
    console.log('\n2. the page\'s scrubber (app/crash.js in a VM) answers exactly as core.mjs');
    const win = { __cubbyCrashLive: false, addEventListener() {}, navigator: {}, location: { host: HOST, hostname: HOST } };
    win.window = win;
    const ctx = vm.createContext({ window: win, location: win.location, navigator: win.navigator, document: { getElementById: () => null, querySelector: () => null, addEventListener() {}, hidden: false }, setTimeout: () => 0, console });
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'app', 'crash.js'), 'utf8'), ctx);
    const scrub = win.__cubbyCrashScrub, frames = win.__cubbyCrashFrames;
    ok('crash.js exposes its scrubber to this test', typeof scrub === 'function' && typeof frames === 'function');
    if (typeof scrub === 'function') {
      const diff = CASES.map(([i]) => [i, scrub(i), C.scrubText(i, HOST)]).filter(([, a, b]) => a !== b);
      ok('the page and the Worker scrub all ' + CASES.length + ' cases identically', diff.length === 0, diff.slice(0, 2));
      const sd = STACKS.map((s) => [JSON.stringify(frames(s)), JSON.stringify(C.parseStack(s, HOST))]).filter(([a, b]) => a !== b);
      ok('and parse all ' + STACKS.length + ' stacks identically', sd.length === 0, sd.slice(0, 1));
    }
  }
}

/* ---------- a D1, a worker, a request ---------- */
async function tools() {
  const { makeD1 } = await imp(REPO, 'workers/admin/dev/d1-sqlite.mjs');
  const worker = (await imp(ROOT, 'worker.js')).default;
  const all = (db) => ({
    sigs: db.raw.prepare("SELECT * FROM sqlite_master WHERE name = 'web_error_sigs'").all().length ? db.raw.prepare('SELECT * FROM web_error_sigs ORDER BY sig').all() : [],
    rows: db.raw.prepare("SELECT * FROM sqlite_master WHERE name = 'web_errors'").all().length ? db.raw.prepare('SELECT * FROM web_errors ORDER BY sig, hour').all() : [],
    totals: db.raw.prepare("SELECT * FROM sqlite_master WHERE name = 'web_errors_total'").all().length ? db.raw.prepare('SELECT * FROM web_errors_total').all() : [],
  });
  return { makeD1, worker, all };
}
const allow = () => { const l = { keys: [], mode: 'allow' }; l.limit = async ({ key }) => { l.keys.push(key); if (l.mode === 'throw') throw new Error('down ' + key); if (l.mode === 'nonsense') return { echo: key }; return { success: l.mode !== 'deny' }; }; return l; };
const rawReport = () => ({ v: 1, kind: 'error', name: 'TypeError', message: 'save failed for ' + EMAIL + ' in households/' + FSID + ' uid ' + UID + ' tel ' + PHONE,
  where: { file: 'https://' + HOST + '/app/index.html?baby=' + QWORD, line: 2700, col: 3 },
  stack: [{ fn: 'save' + FSID, file: 'https://' + HOST + '/app/store-firebase.js?t=' + QWORD, line: 120, col: 14 }, { fn: 'onTap', file: 'https://' + HOST + '/app/index.html', line: 9, col: 1 }],
  build: 'v382', platform: 'ios', route: 'home' });

/* ---------- 3: the route ---------- */
async function routeSection() {
  console.log('\n3. POST /api/err through the real worker.js, D1 ' + (D1 ? 'on workerd (Miniflare)' : 'as node:sqlite') + ', clock pinned to Sat 28 Nov 2026 06:00 UTC');
  const T = await tools();
  const realNow = Date.now;
  let clock = Date.UTC(2026, 10, 28, 6, 0, 0);
  Date.now = () => clock;
  const realLog = console.log, realErr = console.error, lines = [];
  const mute = () => { console.log = (...a) => lines.push(a.join(' ')); console.error = (...a) => lines.push(a.join(' ')); };
  const loud = () => { console.log = realLog; console.error = realErr; };
  try {
    const send = async (env, body, headers, worker) => {
      const init = { method: 'POST', headers: Object.assign({ Origin: 'https://' + HOST, 'CF-Connecting-IP': '203.0.113.9' }, headers || {}) };
      if (body instanceof ReadableStream) { init.body = body; init.duplex = 'half'; } else init.body = typeof body === 'string' ? body : JSON.stringify(body);
      mute();
      try { const r = await (worker || T.worker).fetch(new Request('https://' + HOST + '/api/err', init), env, { waitUntil() {} }); return r.status; }
      catch (e) { return 'threw: ' + String((e && e.message) || e).slice(0, 80); }
      finally { loud(); }
    };
    let db = T.makeD1(), lim = allow();
    let env = { GAMES_DB: db, ERR_RATE_LIMITER: lim };
    let st = await send(env, rawReport());
    let a = T.all(db);
    ok('a raw report (no scrub on the page) is accepted: 204', st === 204, st);
    ok('it lands: one signature row and one count row', a.sigs.length === 1 && a.rows.length === 1 && a.rows[0].n === 1, a);
    ok('RED-FIRST CASE: no email, Firestore id, uid, phone number or URL query anywhere in D1', a.sigs.length === 1 && leaks(JSON.stringify(a)).length === 0, leaks(JSON.stringify(a)));
    ok('(companion) what is kept says what broke: the message, the file, the build, the platform', a.sigs[0] && a.sigs[0].message === 'save failed for <email> in households/<id> uid <id> tel <n>'
      && a.sigs[0].file === '/app/index.html' && a.sigs[0].line === 2700 && a.rows[0].build === 'v382' && a.rows[0].platform === 'ios' && a.sigs[0].route === 'home'
      && /^<id> \(\/app\/store-firebase\.js:120:14\)\nonTap \(\/app\/index\.html:9:1\)$/.test(a.sigs[0].stack), a.sigs[0]);
    ok('the hour is the pinned one, 2026-11-28T06', a.rows[0] && a.rows[0].hour === '2026-11-28T06', a.rows[0]);
    ok('the limiter was asked with an err: key', lim.keys.length === 1 && lim.keys[0] === 'err:203.0.113.9', lim.keys);
    ok('no log line carries a secret', leaks(lines.join('\n')).length === 0, lines);

    clock += 60000;
    st = await send(env, rawReport());
    a = T.all(db);
    ok('the same crash again: one signature, counted twice, in the same hour row', st === 204 && a.sigs.length === 1 && a.sigs[0].n === 2 && a.rows.length === 1 && a.rows[0].n === 2, a);
    st = await send(env, Object.assign(rawReport(), { build: 'v383', platform: 'android' }));
    a = T.all(db);
    ok('on another build and platform: the same signature, its own count row', st === 204 && a.sigs.length === 1 && a.rows.length === 2, a.rows);
    st = await send(env, Object.assign(rawReport(), { where: { file: 'https://' + HOST + '/app/index.html', line: 2711, col: 3 } }));
    a = T.all(db);
    ok('the same bug after an edit moved its line: still one signature (the top frame\'s function is the key)', a.sigs.length === 1, a.sigs.length);

    const before = JSON.stringify(T.all(db));
    const refused = [
      ['another origin', await send(env, rawReport(), { Origin: 'https://evil.example' }), 403],
      ['no Origin and another Referer', await send(env, rawReport(), { Origin: '', Referer: 'https://evil.example/x' }), 403],
      ['5,000 bytes', await send(env, Object.assign(rawReport(), { message: 'x'.repeat(5000) })), 413],
      ['a chunked 5,000-byte stream with no length', await send(env, new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"v":1,"message":"' + 'x'.repeat(5000) + '"}')); c.close(); } })), 413],
      ['not JSON', await send(env, 'not json'), 400],
      ['a kind it does not know', await send(env, Object.assign(rawReport(), { kind: 'pixel' })), 400],
      ['an empty report', await send(env, { v: 1, kind: 'error' }), 400],
    ];
    for (const [what, got, want] of refused) ok('refused, nothing stored: ' + what + ' (' + want + ')', got === want, got);
    ok('...and D1 is as it was', JSON.stringify(T.all(db)) === before);
    const mget = await (async () => { mute(); try { return (await T.worker.fetch(new Request('https://' + HOST + '/api/err'), env, { waitUntil() {} })).status; } catch (e) { return 'threw'; } finally { loud(); } })();
    ok('GET is a 405', mget === 405, mget);

    for (const mode of ['deny', 'throw', 'nonsense']) {
      lim.mode = mode;
      st = await send(env, Object.assign(rawReport(), { message: 'limiter ' + mode }));
      ok('a limiter that ' + (mode === 'deny' ? 'says no' : mode === 'throw' ? 'throws' : 'answers nonsense') + ': 429, nothing stored (fails closed)', st === 429 && JSON.stringify(T.all(db)) === before, st);
    }
    lim.mode = 'allow';
    st = await send({ GAMES_DB: db }, Object.assign(rawReport(), { message: 'no limiter' }));
    ok('no limiter bound: 204 and nothing stored', st === 204 && JSON.stringify(T.all(db)) === before, st);
    st = await send({ GAMES_DB: db, PAGE_RATE_LIMITER: allow() }, Object.assign(rawReport(), { message: 'page limiter fallback' }));
    ok('(companion) PAGE_RATE_LIMITER stands in when ERR_RATE_LIMITER is absent', st === 204 && T.all(db).sigs.length === 2, T.all(db).sigs.length);
    st = await send({ ERR_RATE_LIMITER: allow() }, rawReport());
    ok('no database bound: 204, nothing thrown', st === 204, st);

    // The day's ceiling, on a fresh worker (the isolate remembers a full day) and a fresh database.
    let w2 = (await imp(ROOT, 'worker.js')).default;
    db = T.makeD1();
    env = { GAMES_DB: db, ERR_RATE_LIMITER: allow(), ERR_DAILY_CAP: '2' };
    for (let i = 0; i < 4; i++) await send(env, Object.assign(rawReport(), { message: 'capped ' + i }), null, w2);
    a = T.all(db);
    ok('ERR_DAILY_CAP=2: two stored, the rest dropped with a 204', a.sigs.length === 2 && a.totals.length === 1 && a.totals[0].n === 2, a.totals);
    ok('and the cap reached is logged once, without a secret', lines.filter((l) => /^web_errors_cap_reached 2026-11-28 2$/.test(l)).length === 1, lines.filter((l) => /cap/.test(l)));
    clock = Date.UTC(2026, 10, 29, 0, 0, 30);
    await send(env, Object.assign(rawReport(), { message: 'next day' }), null, w2);
    ok('the next UTC day stores again', T.all(db).sigs.length === 3, T.all(db).sigs.length);
    w2 = (await imp(ROOT, 'worker.js')).default;
    const db0 = T.makeD1();
    await send({ GAMES_DB: db0, ERR_RATE_LIMITER: allow(), ERR_DAILY_CAP: '0' }, rawReport(), null, w2);
    ok('ERR_DAILY_CAP=0 stores nothing at all (the switch-off)', T.all(db0).sigs.length === 0 && T.all(db0).totals.length === 0, T.all(db0));

    // Retention: rows past 30 days go when the next UTC day's first report is stored.
    w2 = (await imp(ROOT, 'worker.js')).default;
    db = T.makeD1();
    env = { GAMES_DB: db, ERR_RATE_LIMITER: allow() };
    clock = Date.UTC(2026, 10, 28, 6, 0, 0);
    await send(env, rawReport(), null, w2);
    const old = Date.UTC(2026, 9, 20, 6, 0, 0);
    db.raw.prepare("INSERT INTO web_errors (sig, hour, build, platform, n, first_at, last_at) VALUES ('old0000000000000', '2026-10-20T06', 'v300', 'web', 3, ?, ?)").run(old, old);
    db.raw.prepare("INSERT INTO web_error_sigs (sig, kind, name, message, file, line, col, stack, route, first_build, n, first_at, last_at) VALUES ('old0000000000000', 'error', 'Error', 'old', '/app/', 1, 1, '', '', 'v300', 3, ?, ?)").run(old, old);
    db.raw.prepare("INSERT INTO web_errors_total (day, n) VALUES ('2026-10-20', 3)").run();
    clock += 3600000;
    await send(env, Object.assign(rawReport(), { message: 'same day' }), null, w2);
    ok('a later report the same day does not sweep (only the day\'s first does)', T.all(db).rows.some((r) => r.sig === 'old0000000000000'));
    clock = Date.UTC(2026, 10, 29, 1, 0, 0);
    await send(env, Object.assign(rawReport(), { message: 'tomorrow' }), null, w2);
    a = T.all(db);
    ok('the next day\'s first report sweeps every row past 30 days, and keeps the rest', !a.rows.some((r) => r.sig === 'old0000000000000') && !a.sigs.some((r) => r.sig === 'old0000000000000')
      && !a.totals.some((r) => r.day === '2026-10-20') && a.sigs.length === 3, a);
  } finally { Date.now = realNow; loud(); }
}

/* ---------- 4: a real page ---------- */
async function pageSection(cliRows) {
  console.log('\n4. a real page in Chrome: the app throws, the beacon and the row are scrubbed, the watchdog fires');
  const T = await tools();
  const ports = await freePorts(['WEB', 'STATIC', 'PLANT']);
  const app = await appServer(URL_ARG, ports.STATIC);
  for (const [n, c, d] of await provenThisTree(app.base, ports.PLANT)) ok(n, c, d);
  const crashJs = fs.readFileSync(path.join(ROOT, 'app', 'crash.js'));
  const CACHE = (/const CACHE = '(little-log-v\d+)'/.exec(fs.readFileSync(path.join(REPO, 'app', 'sw.js'), 'utf8')) || [])[1];
  const db = T.makeD1();
  const env = { GAMES_DB: db, ERR_RATE_LIMITER: allow() };
  const bodies = [];
  const front = { hold: null, notFound: null, held: [], probe: '' };
  const srv = http.createServer((req, res) => {
    const p = String(req.url).split('?')[0];
    if (p === '/api/err') {
      const parts = [];
      req.on('data', (d) => parts.push(d));
      req.on('end', async () => {
        const text = Buffer.concat(parts).toString('utf8');
        bodies.push({ at: Date.now(), text, json: (() => { try { return JSON.parse(text); } catch (e) { return null; } })() });
        const h = {};
        for (const k of ['origin', 'referer', 'content-type']) if (req.headers[k]) h[k] = req.headers[k];
        h['CF-Connecting-IP'] = '127.0.0.1';
        try {
          const r = await T.worker.fetch(new Request('http://' + req.headers.host + req.url, { method: req.method, headers: h, body: text }), env, { waitUntil() {} });
          res.writeHead(r.status); res.end(await r.text());
        } catch (e) { res.writeHead(500); res.end(String(e.message)); }
      });
      return;
    }
    if (front.hold && front.hold.test(p)) { front.held.push(res); return; }      // never answered: a stalled boot
    if (front.notFound && front.notFound.test(p)) { res.writeHead(404); res.end('404'); return; }
    /* A script of the app's own origin, as the app's code is. A <script> built with textContent from the test's
       evaluate() is <anonymous> to V8 (no file at all), so it cannot show that a crash names its file. */
    if (p === '/app/probe.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(front.probe); return; }
    if (p === '/app/crash.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(crashJs); return; }   // this tree's (a mutant's) copy
    const up = http.request(app.base + req.url, { method: req.method, headers: Object.assign({}, req.headers, { host: new URL(app.base).host }) }, (u) => { res.writeHead(u.statusCode, u.headers); u.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  await new Promise((r) => srv.listen(ports.WEB, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + ports.WEB;
  const puppeteer = require(path.join(REPO, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require(path.join(REPO, 'tools', 'gate_downloads.js'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] });
  const open = async (bootMs) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
    const page = await ctx.newPage();
    await page.evaluateOnNewDocument((ms) => { window.__cubbyCrashLive = true; if (ms) window.__cubbyCrashBootMs = ms; }, bootMs || 0);
    return { ctx, page };
  };
  const shown = (page) => page.evaluate(() => ('__cubbyScreen' in window) || !!document.querySelector('#llAuthOv button'));
  const inject = (page, code) => page.evaluate((c) => { const s = document.createElement('script'); s.textContent = c; document.body.appendChild(s); }, code);
  const since = (t) => bodies.filter((b) => b.at >= t);
  try {
    // 4a. the app, signed out, at a URL with a query; an uncaught error and a rejected promise.
    let { ctx, page } = await open(60000);
    await page.goto(BASE + '/app/?baby=' + QWORD, { waitUntil: 'domcontentloaded', timeout: 60000 });
    let w = await waitFor(() => shown(page), { timeout: 45000 });
    ok('the app reached its first screen (sign-in) in Chrome', w.ok, w);
    await sleep(1500);
    ok('(control) the signed-out app reports nothing of its own as it boots', bodies.length === 0, bodies.map((b) => b.text.slice(0, 160)));
    let t0 = Date.now();
    front.probe = 'setTimeout(function saveFor' + FSID + '(){ throw new TypeError("save failed for ' + EMAIL + ' in households/' + FSID + ' uid ' + UID + ' tel ' + PHONE + '"); }, 0);';
    await page.evaluate((src) => { const s = document.createElement('script'); s.src = src; document.body.appendChild(s); }, '/app/probe.js?baby=' + QWORD + '&u=' + UID);
    await inject(page, 'Promise.reject(new Error("no access to households/' + FSID2 + ' for ' + EMAIL + '"));');
    await inject(page, 'setTimeout(function(){ JSON.parse(' + JSON.stringify(TYPED) + '); }, 0);');
    w = await waitFor(() => since(t0).length >= 3, { timeout: 15000 });
    let got = since(t0);
    ok('three beacons reached /api/err (an error, a rejection, a JSON.parse error)', got.length === 3, got.map((b) => b.text.slice(0, 120)));
    ok('CLIENT HALF: what left the page is already scrubbed (no email, id, uid, phone, query or typed text)', got.length >= 3 && got.every((b) => leaks(b.text).length === 0), got.map((b) => leaks(b.text)));
    const kinds = got.map((b) => b.json && b.json.kind).sort();
    ok('kinds: error, error, rejection', JSON.stringify(kinds) === JSON.stringify(['error', 'error', 'rejection']), kinds);
    const er = got.find((b) => b.json && b.json.name === 'TypeError');
    ok('the error says what and where: TypeError, its message, its script\'s path with no query, web, signin', !!er && er.json.message === 'save failed for <email> in households/<id> uid <id> tel <n>'
      && er.json.where.file === '/app/probe.js' && er.json.where.line > 0 && er.json.platform === 'web' && er.json.route === 'signin' && /^v\d+$/.test(er.json.build), er && er.json);
    const jp = got.find((b) => b.json && b.json.name === 'SyntaxError');
    ok('the JSON.parse error keeps its shape, loses the family\'s text', !!jp && /"<str>" is not valid JSON/.test(jp.json.message), jp && jp.json.message);
    await sleep(300);
    let a = T.all(db);
    ok('SERVER HALF: three signatures in D1, none holding a secret', a.sigs.length === 3 && leaks(JSON.stringify(a)).length === 0, leaks(JSON.stringify(a)).concat(a.sigs.length));

    // 4b. after the service worker has installed, the build is this tree's CACHE.
    w = await waitFor(() => page.evaluate((c) => caches.keys().then((k) => k.includes(c)), CACHE), { timeout: 30000 });
    ok('the service worker installed ' + CACHE, w.ok, w);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitFor(() => shown(page), { timeout: 45000 });
    t0 = Date.now();
    await inject(page, 'setTimeout(function(){ throw new RangeError("after reload"); }, 0);');
    w = await waitFor(() => since(t0).length >= 1, { timeout: 15000 });
    got = since(t0);
    ok('the report names the build running: ' + CACHE.replace('little-log-', ''), got.length === 1 && got[0].json.build === CACHE.replace('little-log-', ''), got.map((b) => b.json && b.json.build));

    // 4c. five a load, one per signature.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitFor(() => shown(page), { timeout: 45000 });
    t0 = Date.now();
    await inject(page, 'setTimeout(function(){ throw new Error("same one"); }, 0); setTimeout(function(){ throw new Error("same one"); }, 0);'
      + 'for (var i = 0; i < 8; i++) (function(i){ setTimeout(function(){ throw new Error("distinct " + i); }, 10); })(i);');
    await waitFor(() => since(t0).length >= 5, { timeout: 15000 });
    await sleep(2500);
    got = since(t0);
    ok('ten errors in one load send five reports, the repeated one once', got.length === 5 && got.filter((b) => b.json.message === 'same one').length === 1, got.map((b) => b.json.message));
    await ctx.close();

    // 4d. a script that never arrives: the boot never reaches a screen. The watchdog says so.
    t0 = Date.now();
    front.hold = /^\/app\/store-firebase\.js$/;
    ({ ctx, page } = await open(3000));
    page.goto(BASE + '/app/', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    w = await waitFor(() => since(t0).some((b) => b.json && b.json.kind === 'boot'), { timeout: 20000 });
    got = since(t0).filter((b) => b.json && b.json.kind === 'boot');
    ok('WATCHDOG: a page that never renders reports BootTimeout once, with what had loaded', got.length === 1 && got[0].json.name === 'BootTimeout'
      && /^no first screen after 3 s \(sdk yes, scripts no, loader no, online yes\)$/.test(got[0].json.message) && got[0].json.route === 'boot', got.map((b) => b.json));
    front.hold = null;
    for (const r of front.held.splice(0)) { try { r.writeHead(404); r.end(); } catch (e) {} }
    await ctx.close();

    // 4e. the auth SDK 404s: a script that did not load, and the connection card.
    t0 = Date.now();
    front.notFound = /^\/app\/vendor\/firebase\/[^/]+\/firebase-auth-compat\.js$/;
    ({ ctx, page } = await open(3000));
    await page.goto(BASE + '/app/', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    w = await waitFor(() => since(t0).some((b) => b.json && b.json.kind === 'boot'), { timeout: 20000 });
    got = since(t0);
    const res = got.find((b) => b.json && b.json.kind === 'resource');
    ok('a script that did not load is reported, by its path', !!res && res.json.name === 'ScriptLoadError' && /^\/app\/vendor\/firebase\/[^/]+\/firebase-auth-compat\.js$/.test(res.json.where.file), got.map((b) => b.json));
    const card = got.find((b) => b.json && b.json.kind === 'boot');
    ok('and the boot that ended on the connection card is BootConnCard', !!card && card.json.name === 'BootConnCard' && /^the connection card after 3 s/.test(card.json.message), card && card.json);
    front.notFound = null;
    await ctx.close();

    // 4f. (companion) a page that renders before the deadline sends no boot report.
    t0 = Date.now();
    ({ ctx, page } = await open(12000));
    await page.goto(BASE + '/app/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    w = await waitFor(() => shown(page), { timeout: 11000 });
    ok('(companion) the app rendered inside the 12 s deadline', w.ok, w);
    await sleep(Math.max(0, t0 + 13500 - Date.now()));
    got = since(t0).filter((b) => b.json && b.json.kind === 'boot');
    ok('(companion) and the watchdog stayed quiet past it', got.length === 0, got.map((b) => b.json));
    await ctx.close();

    await sleep(300);
    a = T.all(db);
    ok('nothing in D1 holds a secret after every scenario (' + a.sigs.length + ' signatures)', leaks(JSON.stringify(a)).length === 0, leaks(JSON.stringify(a)));
    cliRows.push(a);
  } finally {
    await browser.close().catch(() => {});
    for (const r of front.held.splice(0)) { try { r.end(); } catch (e) {} }
    srv.close(); app.stop();
  }
}

/* ---------- 5: what the founder reads ---------- */
async function readSection(cliRows) {
  console.log('\n5. what the founder reads: the CLI and the admin\'s Crashes check');
  const C = await imp(ROOT, 'workers/crash/core.mjs');
  const { render } = require(path.join(ROOT, 'tools', 'web_crash_report.js'));
  if (cliRows.length) {
    const a = cliRows[0];
    const now = Date.now();
    const out = render(C.summarize(a.rows, a.sigs, now), a.totals, 1000, now);
    ok('the CLI over the page\'s own rows lists the TypeError, the BootTimeout and the ScriptLoadError', /TypeError: save failed for <email>/.test(out) && /BootTimeout/.test(out) && /ScriptLoadError/.test(out), out);
    ok('and prints no secret', leaks(out).length === 0, leaks(out));
  }
  const F = await imp(REPO, 'workers/admin/dev/fixture.mjs');
  const S = await imp(REPO, 'workers/admin/dev/sample.mjs');
  const quiet = async (fn) => { const o = [console.log, console.error]; console.log = () => {}; console.error = () => {}; try { return await fn(); } finally { [console.log, console.error] = o; } };
  const checkLine = (h) => { const m = /class="check check-(\w+)">\s*<span class="dot" aria-hidden="true"><\/span>\s*<div><div class="check-title">Crashes<\/div><div class="check-line">([^<]*)<\/div>/.exec(h); return m ? { state: m[1], line: m[2] } : null; };
  const page = async (seed) => {
    const fx = await F.buildFixture({});
    await quiet(() => fx.tickUntilDone());
    if (seed) { for (const q of C.SCHEMA) fx.games.raw.exec(q); seed(fx.games.raw); }
    return (await fx.request('/')).text();
  };
  const H = 3600000, N = S.NOW, B = Date.parse(C.hourKey(S.NOW) + ':00:00Z');   // NOW is 10:42; B its hour, 10:00
  const put = (raw, sig, at, build, n, msg) => {
    raw.prepare('INSERT INTO web_errors (sig, hour, build, platform, n, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET n = n + excluded.n').run(sig, C.hourKey(at), build, 'web', n, at, at);
    raw.prepare('INSERT INTO web_error_sigs (sig, kind, name, message, file, line, col, stack, route, first_build, n, first_at, last_at) VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET last_at = excluded.last_at')
      .run(sig, 'error', 'TypeError', msg, '/app/', '', 'home', build, n, at, at);
  };
  let h = await page(null);
  let c = checkLine(h);
  ok('admin: no table yet: "No crash reported yet", never a green', c && c.state === 'off' && c.line === 'No crash reported yet', c);
  h = await page((raw) => { put(raw, 'aaaa000000000000', N - 2 * H, 'v381', 3, 'x is undefined'); });
  c = checkLine(h);
  ok('admin: three reports, no spike: green, "3 reports in the last 24 hours, 1 kind, 1 new"', c && c.state === 'ok' && c.line === '3 reports in the last 24 hours, 1 kind, 1 new', c);
  ok('admin: and the Crashes card lists it', /<h2 id="h-crashes">Crashes<\/h2>/.test(h) && /TypeError: x is undefined/.test(h), h.slice(h.indexOf('h-crashes'), h.indexOf('h-crashes') + 600));
  h = await page((raw) => {
    for (let i = 0; i < 24; i++) put(raw, 'aaaa000000000000', N - 72 * H + i * H, 'v381', 1, 'x is undefined');
    for (let i = 0; i < 4; i++) put(raw, 'bbbb000000000000', B - 3 * H + i * H, 'v382', 5, 'y is undefined');   // 07:00 to 10:00: 20 in 3.7 h
  });
  c = checkLine(h);
  ok('admin: v382 at 5 an hour against v381 at 1: red, "Spike · v382 is crashing 5 times as often as v381"', c && c.state === 'bad' && c.line === 'Spike · v382 is crashing 5 times as often as v381', c);
  h = await page((raw) => { put(raw, 'aaaa000000000000', N - 30 * H, 'v381', 3, 'x is undefined'); });
  c = checkLine(h);
  ok('admin: (companion) reports older than 24 hours: "None in the last 24 hours"', c && c.state === 'ok' && c.line === 'None in the last 24 hours', c);
}

/* ---------- --self-test: each mutant in a temp tree, required red where it breaks ---------- */
function mutantTree(edits) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-crash-'));
  fs.cpSync(path.join(REPO, 'workers'), path.join(dir, 'workers'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'app')); fs.mkdirSync(path.join(dir, 'tools'));
  for (const rel of ['worker.js', 'app/crash.js', 'tools/web_crash_report.js', 'wrangler.toml']) fs.copyFileSync(path.join(REPO, rel), path.join(dir, rel));
  for (const [rel, from, to] of edits) {
    const f = path.join(dir, rel), src = fs.readFileSync(f, 'utf8');
    if (!src.includes(from)) throw new Error('mutant edit not found in ' + rel + ': ' + from.slice(0, 80));
    fs.writeFileSync(f, src.split(from).join(to));
  }
  return dir;
}
function child(args, env) {
  return new Promise((res) => {
    const e = Object.assign({}, process.env, env || {});
    for (const k of Object.keys(e)) if (/^GIT_/.test(k)) delete e[k];
    delete e.CUBBY_D1_ENGINE;
    const p = spawn(process.execPath, args, { cwd: REPO, env: e });
    let out = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => res({ code, out }));
  });
}
async function selfTest() {
  console.log('\nself-test: each mutant must be caught where it breaks');
  const ME = path.join(REPO, 'test', 'web-crash.test.js');
  const MUTANTS = [
    { name: 'the page\'s scrub off', sections: '2,4', edits: [['app/crash.js', 'var t = String(s == null ? \'\' : s).slice(0, 4000);', 'return String(s == null ? \'\' : s).slice(0, max || MSG); var t;']],
      red: [/FAIL the page and the Worker scrub all/, /FAIL CLIENT HALF/], green: [/ok {3}SERVER HALF/, /ok {3}nothing in D1 holds a secret/] },
    { name: 'the Worker\'s scrub off', sections: '1,3', edits: [['workers/crash/core.mjs', 'let t = String(s == null ? \'\' : s).slice(0, 4000);', 'return String(s == null ? \'\' : s).slice(0, max || LIMITS.MESSAGE); let t;']],
      red: [/FAIL scrub: save failed for/, /FAIL RED-FIRST CASE/], green: [/ok {3}a raw report \(no scrub on the page\) is accepted/] },
    { name: 'the watchdog never started', sections: '4', edits: [['app/crash.js', '  watch();\n})();', '})();']],
      red: [/FAIL WATCHDOG/, /FAIL and the boot that ended on the connection card/], green: [/ok {3}CLIENT HALF/, /ok {3}\(companion\) and the watchdog stayed quiet/] },
    { name: 'the route gone from fetch()', sections: '3,4', edits: [['worker.js', "if (url.pathname === '/api/err') {", "if (url.pathname === '/api/err-gone') {"]],
      red: [/FAIL it lands/, /FAIL SERVER HALF/], green: [/ok {3}CLIENT HALF/] },
  ];
  for (const m of MUTANTS) {
    const dir = mutantTree(m.edits);
    try {
      const r = await child([ME].concat(URL_ARG ? [URL_ARG] : [], ['--root=' + dir, '--sections=' + m.sections]));
      const reds = m.red.filter((re) => !re.test(r.out)), greens = m.green.filter((re) => !re.test(r.out));
      ok('mutant, ' + m.name + ': caught (exit 1, ' + m.red.length + ' named reds) and only there (' + m.green.length + ' still green)', r.code === 1 && !reds.length && !greens.length,
        'exit ' + r.code + '; reds missing ' + reds.join(' ') + '; greens missing ' + greens.join(' ') + '\n' + r.out.split('\n').filter((l) => /FAIL/.test(l)).slice(0, 8).join('\n'));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const dir = mutantTree([['workers/crash/core.mjs', 'export const SPIKE_MIN = 5, SPIKE_RATIO = 3;', 'export const SPIKE_MIN = 5, SPIKE_RATIO = 30;']]);
  try {
    const r = await child([path.join(dir, 'tools', 'web_crash_report.js'), '--self-test']);
    ok('mutant, the spike ratio 30: the CLI\'s self-test goes red on the spike', r.code === 1 && /FAIL five times the earlier build's rate is a SPIKE/.test(r.out), r.out.split('\n').filter((l) => /FAIL/.test(l)).join('\n'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

(async () => {
  console.log('\nweb-crash: crashes on phones reach D1 scrubbed, and are seen' + (ROOT !== REPO ? ' (tree ' + ROOT + ', sections ' + SECTIONS.join(',') + ')' : '') + (D1 ? ' [D1: workerd]' : ' [D1: node:sqlite]'));
  const cliRows = [];
  const run = async (name, fn) => { try { await fn(); } catch (e) { ok(name + ' ran to its end (it threw: ' + String((e && e.stack) || e).slice(0, 400) + ')', false); } };
  await run('sections 1 and 2', scrubSections);
  if (SECTIONS.includes('3')) await run('section 3', routeSection);
  if (SECTIONS.includes('4')) await run('section 4', () => pageSection(cliRows));
  if (SECTIONS.includes('5')) await run('section 5', () => readSection(cliRows));
  if (SELF && ROOT === REPO) await run('the self-test', selfTest);
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nWEB-CRASH: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
})();
