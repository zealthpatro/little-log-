/* One phone, one listener: a push token delivers only for its LATEST holder. Driven through the REAL
 * worker.js cron (sendPushReminders, campaigns included) against a REAL Firestore (the emulator). Only
 * Google's token endpoint and FCM's HTTP send are stubbed; the owner query (a backtick-quoted map key in a
 * runQuery, newest first), the dead-key delete (documents:commit with an updateMask and a precondition in the body)
 * and every read meet Firestore itself.
 *
 * The story: Ann signs out on a shared phone and Bea signs in. The app stores the phone's token T under
 * Bea; Ann's copy stays in Ann's doc, where only Ann may delete it. Before this, Ann's medicine reminders
 * kept arriving on Bea's lock screen.
 *
 *   node tools/gates.js --emulator-only --only=push-token-owner-emu
 *   --self-test re-breaks each load-bearing line of worker.js in a temp copy and must go red on every one.
 *   PUSH_OWNER_WORKER=<file> grades another build (how it was seen red on origin/main).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const nodeCrypto = require('crypto');
const { pathToFileURL } = require('url');

const say = (s) => process.stdout.write(s + '\n');
const SELF = process.argv.includes('--self-test');
const EMU = process.env.FIRESTORE_EMULATOR_HOST;
if (!EMU) { say('  FAIL FIRESTORE_EMULATOR_HOST is not set: this test needs the Firestore emulator\nPUSH-TOKEN-OWNER-EMU: FAIL'); process.exit(1); }
const ROOT = path.join(__dirname, '..');
const PROJECT = 'demo-cubby';
const DOCS = 'http://' + EMU + '/v1/projects/' + PROJECT + '/databases/(default)/documents';
const ADMIN = { authorization: 'Bearer owner', 'content-type': 'application/json' };
const { privateKey } = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SA = { project_id: PROJECT, client_email: 'cubby@demo-cubby.iam.gserviceaccount.com', private_key: privateKey };
const ENV = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify(SA) };
const MIN = 60000, HR = 3600000, DAY = 24 * HR;

/* Real FCM tokens carry ':' '-' '_', which is why the owner query quotes the map key in backticks. */
const T = 'fPhone1:APA91bE-shared_phone-Tk9';      // the shared phone
const TA2 = 'fAnnTab:APA91bH-ann_tablet-Q2';       // Ann's own tablet
const TD = 'fDead01:APA91bD-unregistered_x1';      // FCM: UNREGISTERED
const TV = 'fBadTok:APA91bV-invalid_token_y2';     // FCM: INVALID_ARGUMENT naming message.token
const TP = 'fPayld1:APA91bP-bad_payload_z3';       // FCM: INVALID_ARGUMENT about the payload
const T403 = 'fForbid:APA91bF-forbidden_w4';       // FCM: 403
const T401 = 'fUnauth:APA91bU-unauthentic_w5';     // FCM: 401 UNAUTHENTICATED
const T429 = 'fQuota1:APA91bQ-quota_exceed_w6';    // FCM: 429 QUOTA_EXCEEDED
const T500 = 'fIntern:APA91bI-internal_err_w7';    // FCM: 500 INTERNAL
const ALL_TOKENS = [T, TA2, TD, TV, TP, T403, T401, T429, T500];
const hash12 = (tk) => nodeCrypto.createHash('sha256').update(tk).digest('hex').slice(0, 12);

const fcmErr = (status, st, code, violations) => ({ status, body: { error: { code: status, message: 'x', status: st, details: [
  { '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: code }
].concat(violations ? [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: violations }] : []) } } });
const FCM_REPLY = {
  [TD]: fcmErr(404, 'NOT_FOUND', 'UNREGISTERED'),
  [TV]: fcmErr(400, 'INVALID_ARGUMENT', 'INVALID_ARGUMENT', [{ field: 'message.token', description: 'Invalid registration token' }]),
  [TP]: fcmErr(400, 'INVALID_ARGUMENT', 'INVALID_ARGUMENT', [{ field: 'message.data[0].value', description: 'Invalid value' }]),
  [T403]: fcmErr(403, 'PERMISSION_DENIED', 'SENDER_ID_MISMATCH'),
  [T401]: fcmErr(401, 'UNAUTHENTICATED', 'THIRD_PARTY_AUTH_ERROR'),
  [T429]: fcmErr(429, 'RESOURCE_EXHAUSTED', 'QUOTA_EXCEEDED'),
  [T500]: fcmErr(500, 'INTERNAL', 'INTERNAL'),
};

/* ---- The world: Firestore is the emulator; FCM records and answers per token ------------------- */
const realFetch = globalThis.fetch;
const W = { fcm: [], ownerQueries: 0, commits: 0, ownerMode: 'real', beforeCommit: null };
const isOwnerQuery = (sq) => { const f = sq && sq.where && sq.where.fieldFilter; return !!(f && /^push\.tokens\./.test(f.field.fieldPath)); };
globalThis.fetch = async (input, init) => {
  let url = String(input && input.url ? input.url : input);
  const method = ((init && init.method) || 'GET').toUpperCase();
  if (url.startsWith('https://oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }), { headers: { 'content-type': 'application/json' } });
  if (url.startsWith('https://fcm.googleapis.com/')) {
    const m = JSON.parse(init.body).message;
    W.fcm.push({ token: m.token, tag: (m.data && m.data.tag) || '' });
    const rep = FCM_REPLY[m.token];
    return rep ? new Response(JSON.stringify(rep.body), { status: rep.status, headers: { 'content-type': 'application/json' } })
               : new Response(JSON.stringify({ name: 'projects/x/messages/1' }), { headers: { 'content-type': 'application/json' } });
  }
  if (!url.startsWith('https://firestore.googleapis.com/v1/')) throw new Error('unexpected fetch ' + method + ' ' + url);
  url = url.replace('https://firestore.googleapis.com/v1/', 'http://' + EMU + '/v1/').replace('/projects/little-log-a9caa/', '/projects/' + PROJECT + '/');
  let body = init && init.body;
  if (/:runQuery$/.test(url) && body) {
    const q = JSON.parse(body);
    if (isOwnerQuery(q.structuredQuery)) {
      W.ownerQueries++;
      if (W.ownerMode === 'error') return new Response('{"error":{"code":503,"status":"UNAVAILABLE"}}', { status: 503 });
      if (W.ownerMode === 'wrongPath') {   // an index or field path that misses her own doc
        const wrong = 'push.tokens.`not-this-token`.at';
        q.structuredQuery.where.fieldFilter.field.fieldPath = wrong;
        if (q.structuredQuery.select) q.structuredQuery.select = { fields: [{ fieldPath: wrong }] };
        if (q.structuredQuery.orderBy) q.structuredQuery.orderBy[0].field.fieldPath = wrong;
        body = JSON.stringify(q);
      }
    }
  }
  if (/:commit$/.test(url)) { W.commits++; if (W.beforeCommit) { const f = W.beforeCommit; W.beforeCommit = null; await f(); } }
  return realFetch(url, Object.assign({}, init, { body, headers: Object.assign({}, (init && init.headers) || {}, ADMIN) }));
};

const fv = (v) => v === null ? { nullValue: null } : typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { booleanValue: v }
  : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : Array.isArray(v) ? { arrayValue: v.length ? { values: v.map(fv) } : {} }
  : { mapValue: Object.keys(v).length ? { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fv(x)])) } : {} };
const pv = (v) => !v ? undefined : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? v.doubleValue
  : 'booleanValue' in v ? v.booleanValue : 'nullValue' in v ? null : 'arrayValue' in v ? (v.arrayValue.values || []).map(pv)
  : 'mapValue' in v ? Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, pv(x)])) : undefined;
const put = async (p, obj) => { const r = await realFetch(DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: fv(obj).mapValue.fields }) }); if (!r.ok) throw new Error('seed ' + p + ' ' + r.status + ' ' + (await r.text())); };
const get = async (p) => { const r = await realFetch(DOCS + p, { headers: ADMIN }); return r.ok ? pv({ mapValue: { fields: (await r.json()).fields || {} } }) : null; };
const clearAll = () => realFetch('http://' + EMU + '/emulator/v1/projects/' + PROJECT + '/databases/(default)/documents', { method: 'DELETE' });

/* A parent with a reminder due now (fired a minute ago, nothing medicine-specific, so no dose ticket). */
async function parent(uid, tokens, opt) {
  opt = opt || {};
  const now = Date.now(), hid = 'hh_' + uid;
  await put('/households/' + hid, { ownerId: uid, members: { [uid]: 'owner' } });
  const push = { enabled: true, tz: 'UTC', tokens: Object.fromEntries(Object.entries(tokens).map(([k, at]) => [k, { ua: 'test', at }])) };
  if (!opt.noReminder) {
    push.due = [{ at: now - MIN, cat: 'critical', title: 'Calpol soon', body: 'Time for Calpol', tag: uid + '-r1' }]
      .concat(opt.two ? [{ at: now - 2 * MIN, cat: 'critical', title: 'Today', body: 'Medicines today', tag: uid + '-r0' }] : []);
    push.nextAt = now - 2 * MIN;
  }
  if (opt.campaign) { push.allow = { feature: true }; push.chosen = { feature: true }; }
  await put('/users/' + uid, { householdId: hid, push });
}
const tokensOf = async (uid) => { const u = await get('/users/' + uid); return Object.keys((u && u.push && u.push.tokens) || {}); };
const sentUpToOf = async (uid) => { const u = await get('/users/' + uid); return (u && u.push && u.push.sentUpTo) || 0; };
const sentTo = (tk, tag) => W.fcm.some((c) => c.token === tk && c.tag === tag);

async function suite(mod, quiet) {
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) { pass++; if (!quiet) say('  ok   ' + n); } else { fail++; if (!quiet) say('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 400) : '')); } };
  const head = (s) => { if (!quiet) say('\n' + s); };
  const send = mod.__dose && mod.__dose.sendPushReminders;
  if (typeof send !== 'function') { ok('worker.js exports __dose.sendPushReminders', false); return { pass, fail }; }
  const allLogs = [];
  let run = null;
  const tick = async (setup) => {
    await clearAll(); W.fcm = []; W.ownerQueries = 0; W.commits = 0; W.ownerMode = 'real'; W.beforeCommit = null;
    await setup();
    const logs = []; const l = console.log, e = console.error;
    console.log = (...a) => logs.push(a.join(' ')); console.error = (...a) => logs.push(a.join(' '));
    try { await send(ENV); } finally { console.log = l; console.error = e; }
    allLogs.push(...logs);
    const line = logs.find((x) => x.startsWith('push_run '));
    run = line ? JSON.parse(line.slice(9)) : {};
    return logs;
  };
  const now = () => Date.now();

  head('a. Ann then Bea store the same phone token, Bea later');
  await tick(async () => { await parent('uAnn', { [T]: now() - 2 * HR }); await parent('uBea', { [T]: now() - HR }); });
  ok('Ann\'s reminder is NOT sent to the phone Bea now holds', !sentTo(T, 'uAnn-r1'), W.fcm);
  ok('Bea\'s reminder IS sent to it', sentTo(T, 'uBea-r1'), W.fcm);
  ok('Ann\'s copy is kept, only skipped: hers again once Bea\'s goes', (await tokensOf('uAnn')).includes(T) && W.commits === 0, [await tokensOf('uAnn'), W.commits]);
  ok('Bea\'s copy is kept', (await tokensOf('uBea')).includes(T), await tokensOf('uBea'));
  ok('Ann\'s reminder had nowhere to go: a drop, her cursor moves on, nothing counted failed',
     (await sentUpToOf('uAnn')) > 0 && run.failed === 0 && run.dropped >= 1, [await sentUpToOf('uAnn'), run]);

  head('a2. Ann stores a token FCM calls dead again between the read and the delete');
  await tick(async () => {
    await parent('uAnn', { [TD]: now() - HR });
    W.beforeCommit = async () => { const u = await get('/users/uAnn'); u.push.tokens[TD].at = Date.now(); await put('/users/uAnn', u); };
  });
  ok('the precondition is real: Firestore refuses the delete, her fresh copy stays', (await tokensOf('uAnn')).includes(TD) && W.commits === 1, [await tokensOf('uAnn'), W.commits]);

  head('b. Ann\'s other device');
  await tick(async () => { await parent('uAnn', { [T]: now() - 2 * HR, [TA2]: now() - 3 * HR }, { two: true }); await parent('uBea', { [T]: now() - HR }); });
  ok('her tablet still gets both her reminders', sentTo(TA2, 'uAnn-r1') && sentTo(TA2, 'uAnn-r0'), W.fcm);
  ok('the shared phone gets neither', !sentTo(T, 'uAnn-r1') && !sentTo(T, 'uAnn-r0'), W.fcm);
  ok('neither of her keys is touched', JSON.stringify((await tokensOf('uAnn')).sort()) === JSON.stringify([T, TA2].sort()), await tokensOf('uAnn'));
  ok('one owner query per token per tick, two messages notwithstanding', W.ownerQueries === 2 && run.ownerQueries === 2, [W.ownerQueries, run]);

  head('c. a forged far-future stamp');
  await tick(async () => { await parent('uEve', { [T]: now() + 30 * DAY }); await parent('uBea', { [T]: now() - HR }); });
  ok('Eve\'s month-ahead "at" does not take the phone: Bea still hears hers', sentTo(T, 'uBea-r1') && (await tokensOf('uBea')).includes(T), W.fcm);
  ok('and Eve\'s reminder does not reach it', !sentTo(T, 'uEve-r1'), W.fcm);
  await tick(async () => { await parent('uEve', { [T]: now() + 6 * MIN }); await parent('uBea', { [T]: now() - HR }); });
  ok('just over the five-minute cap, six minutes ahead, does not take it either', sentTo(T, 'uBea-r1') && !sentTo(T, 'uEve-r1'), W.fcm);
  await tick(async () => { await parent('uEve', { [T]: now() + 2 * MIN }); await parent('uBea', { [T]: now() - HR }); });
  ok('control: a clock two minutes ahead is honest and does win', sentTo(T, 'uEve-r1') && !sentTo(T, 'uBea-r1'), W.fcm);

  head('c2. ten older holders before her');
  await tick(async () => {
    for (let i = 0; i < 10; i++) await parent('uOld' + i, { [T]: now() - (i + 2) * HR }, { noReminder: true });
    await parent('uBea', { [T]: now() - HR });
  });
  ok('the newest holder still comes back on a full page, and hears hers', sentTo(T, 'uBea-r1') && run.failed === 0, [W.fcm, run]);

  head('d. canary: the query misses her own doc, or fails');
  for (const mode of ['wrongPath', 'error']) {
    await tick(async () => { await parent('uAnn', { [T]: now() - HR }); W.ownerMode = mode; });
    ok(mode + ': nothing is sent to the token', !W.fcm.some((c) => c.token === T), W.fcm);
    ok(mode + ': her cursor holds for the next tick', (await sentUpToOf('uAnn')) === 0, await sentUpToOf('uAnn'));
    ok(mode + ': it is counted failed', run.failed >= 1, run);
    ok(mode + ': and her token is not touched', (await tokensOf('uAnn')).includes(T) && W.commits === 0, [await tokensOf('uAnn'), W.commits]);
  }
  await tick(async () => { await parent('uAnn', { [T]: now() - HR }); });
  ok('control: the real query finds her and she hears it', sentTo(T, 'uAnn-r1') && (await sentUpToOf('uAnn')) > 0, W.fcm);

  head('e. what FCM says decides a prune, never a status alone');
  await tick(async () => { await parent('uAnn', Object.fromEntries([TD, TV, TP, T403, T401, T429, T500].map((k, i) => [k, now() - (i + 1) * HR]))); });
  const left = await tokensOf('uAnn');
  ok('UNREGISTERED is pruned', !left.includes(TD), left);
  ok('INVALID_ARGUMENT naming message.token is pruned', !left.includes(TV), left);
  ok('a payload INVALID_ARGUMENT prunes nothing', left.includes(TP), left);
  ok('403 and 401 prune nothing', left.includes(T403) && left.includes(T401), left);
  ok('429 and 500 prune nothing', left.includes(T429) && left.includes(T500), left);
  ok('every token was tried', [TD, TV, TP, T403, T401, T429, T500].every((k) => W.fcm.some((c) => c.token === k)), W.fcm);

  head('g. the campaign loop asks the same question');
  await tick(async () => {
    await parent('uAnn', { [T]: now() - 2 * HR }, { noReminder: true, campaign: true });
    await parent('uBea', { [T]: now() - HR }, { noReminder: true, campaign: true });
    await put('/campaigns/c1', { state: 'sending', cat: 'feature', title: 'New', body: 'Something new' });
  });
  ok('the campaign reaches the phone once, for Bea', W.fcm.filter((c) => c.token === T && c.tag === 'camp-c1').length === 1, W.fcm);
  ok('and both copies are kept there too', (await tokensOf('uAnn')).includes(T) && (await tokensOf('uBea')).includes(T) && W.commits === 0, [await tokensOf('uAnn'), await tokensOf('uBea'), W.commits]);
  ok('Bea\'s ledger records the send, Ann\'s does not', !!(await get('/pushLedger/uBea')) && !(await get('/pushLedger/uAnn')));

  head('f. no log line carries a raw token');
  const leaks = allLogs.filter((x) => ALL_TOKENS.some((k) => x.includes(k)));
  ok('none of ' + allLogs.length + ' log lines names a token', leaks.length === 0, leaks.slice(0, 3));
  ok('control: the same matcher finds a raw token when one is there', ['push_fcm_fail ' + T].filter((x) => ALL_TOKENS.some((k) => x.includes(k))).length === 1);
  ok('and the hash is what is logged instead', allLogs.some((x) => x.includes(hash12(T))) && allLogs.some((x) => x.includes(hash12(TD))), allLogs.slice(0, 5));
  return { pass, fail };
}

(async () => {
  const file = process.env.PUSH_OWNER_WORKER || path.join(ROOT, 'worker.js');
  say('push token owner, against the Firestore emulator at ' + EMU + (process.env.PUSH_OWNER_WORKER ? ' (grading ' + file + ')' : ''));
  const res = await suite(await import(pathToFileURL(file).href), false);
  let pass = res.pass, fail = res.fail;
  if (SELF) {
    say('\n--self-test: each break is caught');
    const SRC = fs.readFileSync(path.join(ROOT, 'worker.js'), 'utf8')
      .replace(/from '\.\/workers\/([a-z-]+)\/([a-z-]+\.mjs)'/g, (m, d, f) => "from '" + pathToFileURL(path.join(ROOT, 'workers', d, f)).href + "'");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-token-owner-'));
    const MUTANTS = [
      ['the reminder loop asks nobody', 'const who = await tokenOwner(base, token, owners, tk, id, now);', "const who = 'mine';"],
      ['the campaign loop asks nobody', 'const who = await tokenOwner(base, token, owners || new Map(), tk, uid, now);', "const who = 'mine';"],
      ['a far-future stamp counts', 'const fair = holders.filter((h) => h.at <= now + TOKEN_SKEW_MS);', 'const fair = holders;'],
      ['the cap relaxed to two days', 'const TOKEN_SKEW_MS = 5 * 60000;', 'const TOKEN_SKEW_MS = 2 * 24 * 3600000;'],
      ['the owner query is not newest first', "    orderBy: [{ field: { fieldPath }, direction: 'DESCENDING' }],\n", ''],
      ['no canary: a query that misses her reads as hers', "if (!mine) { console.error('push_token_unsure', await tokHash(tk)); return 'unsure'; }", "if (!mine) return 'mine';"],
      ['a canary miss advances the cursor', "if (unsure) { failed++; stuck = true; continue; }", "if (unsure) { dropped++; if (!stuck) maxAt = msg.at; continue; }"],
      ['no answer per token per tick (no cache)', 'if (!cache.has(tk)) cache.set(tk, tokenHolders(base, token, tk));', 'cache.set(tk, tokenHolders(base, token, tk));'],
      ['a dead key is never dropped', 'if (mute.size) await dropTokenKeys(base, token, d.name, d.updateTime, [...mute]);', ''],
      ['the reminder loop drops a handed-on key', "if (who === 'other') { away++; continue; }", "if (who === 'other') { mute.add(tk); away++; continue; }"],
      ['the campaign loop drops a handed-on key', "if (who !== 'mine') continue;", "if (who === 'other') mute.push(tk); if (who !== 'mine') continue;"],
      ['the delete takes the whole map', "updateMask: { fieldPaths: keys.map((k) => 'push.tokens.' + _fpQuote(k)) },", "updateMask: { fieldPaths: ['push.tokens'] },"],
      ['the delete has no precondition', 'currentDocument: updateTime ? { updateTime } : { exists: true } }] }) });', '}] }) });'],
      ['a dead token is never pruned', 'if (res.dead) mute.add(tk);', ''],
      ['any refusal prunes', "if (code === 'UNREGISTERED') return true;", 'return true;'],
      ['a payload INVALID_ARGUMENT prunes', "return det.some((x) => x && Array.isArray(x.fieldViolations) && x.fieldViolations.some((v) => v && v.field === 'message.token'));", 'return true;'],
      ['raw tokens in the log', 'const tokHash = (tk) => sha256hex(String(tk)).then((h) => h.slice(0, 12));', 'const tokHash = (tk) => Promise.resolve(String(tk));'],
    ];
    let i = 0;
    for (const [name, find, repl] of MUTANTS) {
      if (!SRC.includes(find)) { fail++; say('  FAIL catches: ' + name + ' (anchor gone from worker.js)'); continue; }
      const f = path.join(dir, 'worker-mut-' + (i++) + '.mjs');
      fs.writeFileSync(f, SRC.split(find).join(repl));
      let caught = false;
      try { caught = (await suite(await import(pathToFileURL(f).href), true)).fail > 0; }
      catch (e) { say('    (mutant failed to load: ' + (e && e.message) + ')'); }
      if (caught) { pass++; say('  ok   catches: ' + name); } else { fail++; say('  FAIL catches: ' + name); }
    }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
  }
  say('\n' + pass + ' passed, ' + fail + ' failed');
  say(fail ? 'PUSH-TOKEN-OWNER-EMU: FAIL' : 'PUSH-TOKEN-OWNER-EMU: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { say('  FAIL threw ' + (e && e.stack)); say('PUSH-TOKEN-OWNER-EMU: FAIL'); process.exit(1); });
