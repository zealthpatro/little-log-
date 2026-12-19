/* The Paddle webhook end to end on the real engines: workers/pro-billing/worker-paddle.js inside workerd (the repo's
 * pinned Miniflare, offline) writing to a REAL Firestore (the emulator), Paddle Billing plan PR2.
 *
 * The Worker's outbound is a map: firestore.googleapis.com goes to the emulator (the owner bearer), Google's token
 * endpoint is a fake that counts, and sandbox-api.paddle.com is test/helpers/paddle-fake.js, in memory. Paddle is
 * never called: the live API host has no handler, so a request there is refused and fails the run. Every key and
 * secret is made at run time (an HMAC secret, a sandbox-prefixed fake API key, a service account for demo-cubby).
 * Every time is relative to now.
 *
 *   S  the emulator facts the store rests on: a masked GET, a precondition in a commit body, ALREADY_EXISTS, an
 *      identical rewrite keeping its updateTime, an atomic count. Each with its own red half.
 *   B  bind: the Worker's own checkout record decides the household, payer and customer; an unrecorded or
 *      malformed record binds nothing; a checkout whose owner is no longer an owner binds nothing (one still in its
 *      trial is cancelled at once; a charged one stops renewing at the end of the period paid for, never refunded,
 *      with one billingLog row and the payer's line on her users doc, read masked; a trial she cancelled herself, or
 *      one past_due or paused, gets neither); a household deleted, recreated or emptied binds and is cancelled; the
 *      newer of Paddle's copy and the signed payload is stored; a repeat writes nothing.
 *   C  trial eligibility over the record's keys, two trials for one household bound at once (forced inside the
 *      first's commit), and the fresh read before every cancel.
 *   D  later changes: order, a discount, two subscriptions of one household changing together, a household
 *      deleted (before and during), recreated, flagged in each shape, unreadable before a cancel; pro's eight fields;
 *      a paid plan gone past_due keeps Pro (Paddle moves the period on at the failed renewal).
 *   E  refunds and chargebacks: Pro ends in the commit before Paddle is asked to cancel; a failed cancel is kept,
 *      answered 503, never retried inside a minute, alarmed at the third try; a refund before its bind is
 *      answered 503 until the bind; a refund's cancel is due again when a scheduled cancel is undone.
 *   F  a 429 on Paddle's read: the signed payload applied under the version rule, the isolate paused, a pending
 *      cancel inside the pause not counted as a try.
 *   R  each Firestore precondition alone, forced inside a commit (another delivery dispatched from the commit
 *      hook, with the household gone so no other precondition can stand in), and a Firestore error answered 503;
 *      the payer's users doc deleted inside the commit that writes her line (exists:true alone); and every commit of
 *      one delivery lost to another writer, in each of the five write loops: 503 after the fourth, that writer's
 *      state kept.
 *   G  no management link, custom_data or email in any document, log line or answer; every log line in the
 *      webhook's vocabulary.
 *   Z  the whole run: nothing refused, no socket beyond loopback, one token per isolate, the header table on every
 *      answer, the subrequest ceilings per delivery, no checkout or portal route string in the files PR2 adds, and a
 *      neighbour household that every bound subscription's custom_data names left exactly as it was seeded.
 *   Every row that reports an absence also asserts something present, or has a staged companion.
 *
 *   node test/paddle-webhook-emulator.test.js              starts its own Firestore emulator (FS_PORT, HUB_PORT,
 *                                                          LOG_PORT, WS_PORT; WEB_PORT is workerd's), then runs
 *   node test/paddle-webhook-emulator.test.js --self-test  then each break below, in a temp copy of the Worker's
 *                                                          modules, must turn its named rows red
 *   PADDLE_WEBHOOK_FROM=<dir>   grade <dir>/workers/pro-billing instead (the PR1b tree, a5603dfc, has no webhook:
 *                               every B to F row is red there)
 *   PADDLE_WEBHOOK_ONLY=B,E     only these sections (the self-test's children)
 *   PADDLE_WEBHOOK_MUT=M38,M41  --self-test runs only these breaks (a quick look; the gate runs them all)
 */
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const nodeCrypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const { pathToFileURL } = require('url');
const { createPaddleFake } = require('./helpers/paddle-fake.js');

const ROOT = path.join(__dirname, '..');
const SELF = process.argv.includes('--self-test');
const FROM = process.env.PADDLE_WEBHOOK_FROM ? path.resolve(process.env.PADDLE_WEBHOOK_FROM) : ROOT;
const ONLY = (process.env.PADDLE_WEBHOOK_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
const runs = (s) => !ONLY.length || ONLY.includes(s);
const PROJECT = 'demo-cubby';
const BASE = 'https://pay.little-cubby.com';
const cleanEnv = () => { const e = Object.assign({}, process.env); for (const k of Object.keys(e)) if (/^GIT_/.test(k)) delete e[k]; return e; };

/* ---------- with no emulator running, start one and run inside it ---------- */
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const names = ['FS_PORT', 'HUB_PORT', 'LOG_PORT', 'WS_PORT'];
  const need = names.filter((n) => !Number(process.env[n]));
  const ports = {};
  if (need.length) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'gates.js'), '--free-ports=' + need.length], { cwd: ROOT, env: cleanEnv(), encoding: 'utf8', timeout: 30000 });
    const got = String(r.stdout || '').trim().split(/\s+/).map(Number);
    if (r.status !== 0 || got.length !== need.length || !got.every((p) => p > 0)) { console.log('  FAIL no free ports from tools/gates.js: ' + (r.stdout || '') + (r.stderr || '')); console.log('PADDLE-WEBHOOK-EMU: FAIL'); process.exit(1); }
    need.forEach((n, i) => { ports[n] = got[i]; });
  }
  for (const n of names) if (!ports[n]) ports[n] = Number(process.env[n]);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-paddle-emu-'));
  fs.writeFileSync(path.join(scratch, 'closed.rules'), "rules_version = '2';\nservice cloud.firestore { match /databases/{db}/documents { match /{document=**} { allow read, write: if false; } } }\n");
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'closed.rules' },
    emulators: { firestore: { port: ports.FS_PORT, websocketPort: ports.WS_PORT }, hub: { port: ports.HUB_PORT }, logging: { port: ports.LOG_PORT }, ui: { enabled: false }, singleProjectMode: true },
  }));
  const firebaseBin = process.env.FIREBASE_BIN || path.join(__dirname, 'node_modules', '.bin', 'firebase');
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  const env = Object.assign(cleanEnv(), { PATH: javaBin + ':' + process.env.PATH });
  try {
    execFileSync(firebaseBin, ['emulators:exec', '--only', 'firestore', '--project', PROJECT, '--config', path.join(scratch, 'firebase.json'),
      'node ' + JSON.stringify(__filename) + (SELF ? ' --self-test' : '')], { cwd: scratch, env, stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  fs.rmSync(scratch, { recursive: true, force: true });
  return;
}

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 500) : '')); } return !!c; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FSE = process.env.FIRESTORE_EMULATOR_HOST;
const DOCS = 'http://' + FSE + '/v1/projects/' + PROJECT + '/databases/(default)/documents';
const NAME = 'projects/' + PROJECT + '/databases/(default)/documents/';
const OWNER = { authorization: 'Bearer owner' };
const EIGHT = ['active', 'ending', 'payer', 'plan', 'status', 'subId', 'until', 'updatedAt'];
const SUB_FIELDS = ['boundAt', 'discountOk', 'ending', 'fingerprint', 'hid', 'hidCreateTime', 'householdGone', 'keys', 'live', 'paidOnce', 'payerUid',
  'plan', 'portalCustomer', 'priceOk', 'refundEnded', 'status', 'trialOk', 'txn', 'until', 'updatedAt', 'version'];
/* The header table every answer carries besides the policy (test/paddle-workerd.test.js holds the same). */
const TABLE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'strict-transport-security': 'max-age=31536000',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), usb=()', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
/* The four files PR2 adds, and the route matcher Z6 runs on their raw text. */
const ADDED = ['workers/pro-billing/paddle-api.js', 'workers/pro-billing/billing-store.js', 'test/helpers/paddle-fake.js', 'test/paddle-webhook-emulator.test.js'];
const ROUTE = /\/(?:checkout|portal)(?![-\w])/;
/* What workerd may log: the webhook's and the API's vocabularies, and the pay host's own two. */
const VOCAB = [/^paddle_webhook (?:-|[a-z_]+\.[a-z_]+) [a-z_]+(?: (?:sub|txn|adj)_[a-z\d]{26})?$/, /^paddle_api (?:GET|POST) \/subscriptions\/\{id\}(?:\/cancel)? (?:\d{3}|paused|network)$/,
  /^csp_report [a-z-]+ [a-z0-9.:/-]+$/, /^pay_error \w+$/];
const offVocab = (lines) => lines.filter((l) => !VOCAB.some((re) => re.test(l)));

/* ---------- Firestore, straight to the emulator (the test's own reads and seeds) ---------- */
function dec(v) {
  if (!v || typeof v !== 'object') return undefined;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(dec);
  if ('mapValue' in v) return decF(v.mapValue.fields);
  return undefined;
}
const decF = (f) => { const o = {}; for (const [k, v] of Object.entries(f || {})) o[k] = dec(v); return o; };
const S = (s) => ({ stringValue: String(s) }), I = (n) => ({ integerValue: String(n) }), B = (b) => ({ booleanValue: !!b });
const M = (o) => ({ mapValue: { fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, S(v)])) } });
async function fsReq(method, rel, body) {
  const r = await fetch(DOCS + rel, { method, headers: Object.assign({ 'content-type': 'application/json' }, OWNER), body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch (e) { j = null; }
  return { status: r.status, j, text };
}
async function getDoc(rel) {
  const r = await fsReq('GET', '/' + rel);
  if (r.status === 404) return null;
  if (r.status !== 200) throw new Error('read ' + rel + ': ' + r.status + ' ' + r.text.slice(0, 200));
  return { f: decF(r.j.fields), updateTime: r.j.updateTime, createTime: r.j.createTime, raw: r.j };
}
const putRaw = (rel, fields) => fsReq('PATCH', '/' + rel, { fields });
const delDoc = (rel) => fsReq('DELETE', '/' + rel);
const fsCommit = (writes) => fsReq('POST', ':commit', { writes });
async function listAll(coll) {
  const out = [];
  let token = '';
  for (let i = 0; i < 20; i++) {
    const r = await fsReq('GET', '/' + coll + '?pageSize=300' + (token ? '&pageToken=' + encodeURIComponent(token) : ''));
    if (r.status !== 200) throw new Error('list ' + coll + ': ' + r.status);
    out.push(...((r.j && r.j.documents) || []));
    token = r.j && r.j.nextPageToken;
    if (!token) break;
  }
  return out;
}
async function alarm(code) {
  const d = await getDoc('billingAlarms/' + code);
  return d ? { count: d.f.count, lastId: d.f.lastId } : { count: 0, lastId: null };
}

/* This tree's paddle-core and pay-page in Node (copied as .mjs, so any Node version and no package type). */
async function treeModules() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-paddle-emu-mods-'));
  try {
    for (const m of ['pay-page', 'paddle-core']) {
      const src = fs.readFileSync(path.join(ROOT, 'workers', 'pro-billing', m + '.js'), 'utf8');
      fs.writeFileSync(path.join(dir, m + '.mjs'), src.replace(/(\bfrom\s*['"]\.\/[^'"]+)\.js(['"])/g, '$1.mjs$2'));
    }
    return { page: await import(pathToFileURL(path.join(dir, 'pay-page.mjs')).href), core: await import(pathToFileURL(path.join(dir, 'paddle-core.mjs')).href) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/* Each break, in a temp copy of the Worker's modules: [id, what, file under workers/, [[from, to], ...], sections, rows]. */
const MUTANTS = [
  ['M1', 'the owner re-check dropped', 'pro-billing/billing-store.js', [["if ((state === 'live' || state === 'unknown') && !ownerOk(h.doc.members, rec.uid)) {", 'if (false) {']], 'B', ['B5a', 'B5b']],
  ['M2', 'any member passes the owner check', 'pro-billing/billing-store.js', [["Object.prototype.hasOwnProperty.call(members, uid) && members[uid] === 'owner';", 'Object.prototype.hasOwnProperty.call(members, uid);']], 'B', ['B5b']],
  ['M3', 'keys built from the subscription\'s customer', 'pro-billing/billing-store.js', [['const checks = bindChecks(rec, sub, prior, ctx.config, POLICY);', 'const checks = bindChecks(Object.assign({}, rec, { customerId: sub.customer_id }), sub, prior, ctx.config, POLICY);']], 'B', ['B4']],
  ['M4', 'the portal customer taken from the subscription', 'pro-billing/billing-store.js', [['portalCustomer: checks.portalCustomer,', 'portalCustomer: sub.customer_id,']], 'B', ['B3']],
  ['M5', 'an unrecorded transaction bound to the household its custom_data names', 'pro-billing/billing-store.js', [["if (!c) return alarmOnly(ctx, 'unbound_txn', txn, 'unbound_txn');",
    "if (!c) { const named = await readHousehold(ctx, String((payload.custom_data || {}).hid || '')); if (named) await commit(ctx, [proWrite(ctx, named.hid, { active: true, plan: 'monthly', status: payload.status, until: 0, subId, ending: false, payer: '', updatedAt: ctx.now() }, named.updateTime)]); return alarmOnly(ctx, 'unbound_txn', txn, 'unbound_txn'); }"]], 'B', ['B2']],
  ['M6', 'a 429 on the read answered 503, the payload not applied', 'pro-billing/billing-store.js', [['  if (!r.ok || !r.data || r.data.id !== subId) return payload;', "  if (r.status === 429) throw new StoreError('paddle_429');\n  if (!r.ok || !r.data || r.data.id !== subId) return payload;"]], 'F', ['F1']],
  ['M7', 'the payload applied without the version rule under a failed read', 'pro-billing/billing-store.js', [
    ["if (shortCircuit(payload.updated_at, cur.fields.version)) return", 'if (shortCircuit(payload.updated_at, cur.fields.version) && (await ctx.paddle.getSub(subId)).ok) return'],
    ["if (applyVerdict(cur.fields, facts) === 'skip') return", "if (applyVerdict(cur.fields, facts) === 'skip' && fetched !== payload) return"]], 'F', ['F3']],
  ['M8', 'the isolate pause ignored', 'pro-billing/paddle-api.js', [["if (clock() < pausedUntil) { say('paused');", "if (false) { say('paused');"]], 'F', ['F2']],
  ['M9', 'the version short-circuit dropped', 'pro-billing/billing-store.js', [['if (shortCircuit(payload.updated_at, cur.fields.version)) return', 'if (false) return']], 'B,D', ['B8', 'D2']],
  ['M10', 'the created payload always applied, the fetch ignored', 'pro-billing/billing-store.js', [['  return vp !== null && (vf === null || vp > vf) ? payload : r.data;', '  return payload;']], 'B', ['B6']],
  ['M11', 'the fetch always wins over a newer payload', 'pro-billing/billing-store.js', [['  return vp !== null && (vf === null || vp > vf) ? payload : r.data;', '  return r.data;']], 'B', ['B7']],
  ['M12', 'the rebind check dropped', 'pro-billing/billing-store.js', [['if (rec.boundSub && rec.boundSub !== subId) return', 'if (false) return']], 'B', ['B9']],
  ['M13', 'bind neither looks for an existing billingSubs nor writes it with exists:false', 'pro-billing/billing-store.js', [
    ['  const stored = await readSub(ctx, subId);\n  if (stored) return stored.fields.txn', '  const stored = null;\n  if (stored) return stored.fields.txn'],
    ['const r = await save(ctx, subId, doc, { exists: false },', 'const r = await save(ctx, subId, doc, undefined,']], 'C', ['C3']],
  ['M14', 'the keys query skipped', 'pro-billing/billing-store.js', [['const prior = (await query(ctx, keysQuery(subKeys(rec.hid, rec.uid, rec.customerId)))).map((d) => ({ id: d.id, keys: d.fields.keys }));', 'const prior = [];']], 'C', ['C1h', 'C1u', 'C1c']],
  ['M15', 'the household precondition left out of the bind commit', 'pro-billing/billing-store.js', [["{ exists: false }, state === 'gone' ? null : h, [bound], alarms);", "{ exists: false }, state === 'gone' ? null : Object.assign({}, h, { updateTime: null }), [bound], alarms);"]], 'C', ['C2']],
  ['M16', 'the household write skipped when project() says same', 'pro-billing/billing-store.js', [['    writes.push(proWrite(ctx, h.hid, pro, h.updateTime));', '    if (!p.same) writes.push(proWrite(ctx, h.hid, pro, h.updateTime));']], 'D', ['D4']],
  ['M17', 'pro.updatedAt kept at the stored value', 'pro-billing/billing-store.js', [['    const pro = p.pro;', '    const pro = p.pro && h.pro ? Object.assign({}, p.pro, { updatedAt: h.pro.updatedAt }) : p.pro;']], 'D', ['D4']],
  ['M18', 'the household written with no precondition', 'pro-billing/billing-store.js', [['  currentDocument: updateTime ? { updateTime } : { exists: true },\n', '']], 'D', ['D5']],
  ['M19', 'the createTime pin ignored', 'pro-billing/billing-store.js', [['const stateOf = (h, pin) => householdState(h ? h.doc : null, pin);', 'const stateOf = (h, pin) => householdState(h ? h.doc : null, h ? h.doc.createTime : pin);']], 'D', ['D6']],
  ['M20', 'an absent members field read as null', 'pro-billing/billing-store.js', [['doc: { createTime: d.createTime, members: f.members,', 'doc: { createTime: d.createTime, members: f.members === undefined ? null : f.members,']], 'D', ['D7a']],
  ['M21', 'a failed household read taken as gone', 'pro-billing/billing-store.js', [['try { hold = await householdFor(ctx, stored); } catch (e) { if (e instanceof StoreError) return \'pending\'; throw e; }', "try { hold = await householdFor(ctx, stored); } catch (e) { hold = { h: null, state: 'gone', read: null }; }"]], 'D', ['D8']],
  ['M22', '"unknown" treated as gone', 'pro-billing/billing-store.js', [['const stateOf = (h, pin) => householdState(h ? h.doc : null, pin);', "const stateOf = (h, pin) => { const s = householdState(h ? h.doc : null, pin); return s === 'unknown' ? 'gone' : s; };"]], 'D', ['D7c']],
  ['M23', 'pendingAt left on bind', 'pro-billing/billing-store.js', [["updateMask: { fieldPaths: ['boundSub', 'boundAt', 'pendingAt'] }", "updateMask: { fieldPaths: ['boundSub', 'boundAt'] }"]], 'B', ['B1']],
  ['M24', 'record fields read without type checks', 'pro-billing/billing-store.js', [['  return okRecord ? { hid: r.hid,', '  return true ? { hid: r.hid,']], 'B', ['B11']],
  ['M25', 'cancelIfDue not called after a bind', 'pro-billing/billing-store.js', [["      if (doc.cancelIntent) return finishCancel(ctx, subId, 'bound');\n", '']], 'C', ['C4']],
  ['M26', 'the cancel sent without the fresh GET', 'pro-billing/billing-store.js', [['    const got = await ctx.paddle.getSub(subId);', "    const got = { ok: true, data: { id: subId, status: stored.status, scheduled_change: null } };"]], 'C,E', ['C5', 'E6']],
  ['M27', 'adjustment events not routed', 'pro-billing/worker-paddle.js', [["'subscription.past_due', 'subscription.paused', 'subscription.resumed', 'subscription.canceled', 'adjustment.created', 'adjustment.updated']);", "'subscription.past_due', 'subscription.paused', 'subscription.resumed', 'subscription.canceled']);"]], 'E', ['E1']],
  ['M28', 'refundEnded not stored: Pro stays on and no cancel is sent', 'pro-billing/billing-store.js', [['      doc.refundEnded = true;\n', '']], 'E', ['E3']],
  ['M29', 'a pending cancel not retried on redelivery', 'pro-billing/billing-store.js', [["if (Number.isFinite(seenAt) && seenAt >= v) return s.fields.cancelIntent ? finishCancel(ctx, subId, 'same') : { outcome: 'same' };", "if (Number.isFinite(seenAt) && seenAt >= v) return { outcome: 'same' };"]], 'E', ['E3']],
  ['M30', 'the 60-second guard dropped', 'pro-billing/billing-store.js', [["    if (Number.isFinite(intent.lastTryAt) && ctx.now() - intent.lastTryAt < RETRY_GUARD_MS) return 'pending';\n", '']], 'E', ['E4']],
  ['M31', 'adjSeen ignored', 'pro-billing/billing-store.js', [['if (Number.isFinite(seenAt) && seenAt >= v) return', 'if (false) return']], 'E', ['E7']],
  ['M32', 'a failed cancel answered 200', 'pro-billing/worker-paddle.js', [["const BUSY = new Set(['busy', 'cancel_pending', 'unbound_refund']);", "const BUSY = new Set(['busy', 'unbound_refund']);"]], 'E', ['E3']],
  ['M33', 'the raw subscription stored on billingSubs', 'pro-billing/billing-store.js', [['fingerprint: f.fingerprint, until: f.until, ending: f.ending, boundAt: now, updatedAt: now,', 'fingerprint: f.fingerprint, until: f.until, ending: f.ending, boundAt: now, updatedAt: now, raw: sub,']], 'B,G', ['G1']],
  ['M34', 'the event body logged', 'pro-billing/worker-paddle.js', [["return hookAnswer(busy ? 503 : 200, busy ? 'Busy' : 'ok', ev.type, out.outcome, out.id);", "console.log('paddle_webhook body ' + new TextDecoder().decode(body).slice(0, 300));\n  return hookAnswer(busy ? 503 : 200, busy ? 'Busy' : 'ok', ev.type, out.outcome, out.id);"]], 'B,G', ['G2']],
  ['M35', 'the token source made per call', 'pro-billing/billing-store.js', [['try { token = await ctx.token(); }', 'try { token = await createTokenSource(ctx.sa)(); }']], 'B,Z', ['Z3', 'Z5']],
  ['M36', 'discountOk kept from bind on a later apply', 'pro-billing/billing-store.js', [['priceOk: pOk, discountOk: dOk,', 'priceOk: pOk, discountOk: stored.discountOk,']], 'D', ['D3']],
  ['M37', 'the fingerprint stored as paddle-core gives it (naming the customer)', 'pro-billing/billing-store.js', [["  f.fingerprint = Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');\n", '']], 'B', ['B4b']],
  /* Review round (16 Dec): each guard the first round left without a red row. */
  ['M38', 'no deletion cancel when a bind finds the household gone, recreated or emptied', 'pro-billing/billing-store.js', [["    else if (state === 'gone' || state === 'flagged_empty') doc.cancelIntent = intentOf('deletion', now);\n", '']], 'B', ['B12a', 'B12b', 'B12c']],
  ['M39', 'the bind written without the checkout record\'s updateTime', 'pro-billing/billing-store.js', [["updateMask: { fieldPaths: ['boundSub', 'boundAt', 'pendingAt'] }, currentDocument: atRead };", "updateMask: { fieldPaths: ['boundSub', 'boundAt', 'pendingAt'] } };"]], 'R', ['R1']],
  ['M40', 'the owner refusal written without the checkout record\'s updateTime', 'pro-billing/billing-store.js', [["updateMask: { fieldPaths: ['refused', 'refusedAt', 'pendingAt'] }, currentDocument: atRead }];", "updateMask: { fieldPaths: ['refused', 'refusedAt', 'pendingAt'] } }];"]], 'R', ['R2']],
  ['M41', 'the new billingSubs written without exists:false', 'pro-billing/billing-store.js', [['const r = await save(ctx, subId, doc, { exists: false },', 'const r = await save(ctx, subId, doc, undefined,']], 'R', ['R3']],
  ['M42', 'a bind that lost a race tries again without reading billingSubs', 'pro-billing/billing-store.js', [["      if (s) return s.fields.txn === txn ? apply(ctx, subId, payload, s) : alarmOnly(ctx, 'rebind', subId, 'rebind');\n", '']], 'R', ['R3', 'R4']],
  ['M43', 'an apply written without the record\'s updateTime', 'pro-billing/billing-store.js', [['    const r = await save(ctx, subId, doc, { updateTime: cur.updateTime }, h, null, alarms);', '    const r = await save(ctx, subId, doc, undefined, h, null, alarms);']], 'R', ['R5']],
  ['M44', 'an adjustment written without the record\'s updateTime', 'pro-billing/billing-store.js', [['    const r = await save(ctx, subId, doc, { updateTime: s.updateTime }, h, null, alarms);', '    const r = await save(ctx, subId, doc, undefined, h, null, alarms);']], 'R', ['R6']],
  ['M45', 'a landed cancel written without the record\'s updateTime', 'pro-billing/billing-store.js', [['    const r = await save(ctx, subId, doc, { updateTime: s.updateTime }, hh, await chargedRefusal(', '    const r = await save(ctx, subId, doc, undefined, hh, await chargedRefusal(']], 'R', ['R7']],
  ['M46', 'a failed try written without the record\'s updateTime', 'pro-billing/billing-store.js', [['const r = await save(ctx, subId, doc, { updateTime: s.updateTime }, hold.h, null,', 'const r = await save(ctx, subId, doc, undefined, hold.h, null,']], 'R', ['R8']],
  ['M47', 'a failed try whose write lost a race not read again (the try not counted)', 'pro-billing/billing-store.js', [["    if (r.ok) return 'pending';\n", "    return 'pending';\n"]], 'R', ['R8']],
  ['M48', 'a Firestore error answered 200', 'pro-billing/billing-store.js', [["    out = { outcome: 'busy' };", "    out = { outcome: 'ignored' };"]], 'R', ['R9a', 'R9b']],
  ['M49', 'the owner check skipped when the household reads as unknown', 'pro-billing/billing-store.js', [["if ((state === 'live' || state === 'unknown') && !ownerOk(h.doc.members, rec.uid)) {", "if (state === 'live' && !ownerOk(h.doc.members, rec.uid)) {"]], 'B', ['B5d']],
  ['M50', 'a refused checkout still in its trial left running', 'pro-billing/billing-store.js', [["  const trialing = f.status === 'trialing';", '  const trialing = false;']], 'B', ['B5e']],
  ['M51', 'a refused checkout\'s record carrying the record\'s keys (a trial spent)', 'pro-billing/billing-store.js', [['      keys: [], trialOk: false,', '      keys: subKeys(rec.hid, rec.uid, rec.customerId), trialOk: false,']], 'B', ['B5e']],
  ['M52', 'a refused checkout\'s record projected', 'pro-billing/billing-store.js', [["paidOnce: nextPaidOnce(false, f.status), householdGone: true, refundEnded: false, refused: 'owner',", "paidOnce: nextPaidOnce(false, f.status), householdGone: false, refundEnded: false, refused: 'owner',"]], 'B', ['B5e']],
  ['M53', 'a refused record bound once its payer is an owner again', 'pro-billing/billing-store.js', [["    if (rec.refused) return { outcome: 'refused_owner' };\n", '']], 'B', ['B5f']],
  ['M54', 'a read answering another subscription taken as this one', 'pro-billing/billing-store.js', [['  if (!r.ok || !r.data || r.data.id !== subId) return payload;', '  if (!r.ok || !r.data) return payload;']], 'B', ['B13']],
  ['M55', 'a full refund before its bind answered 200', 'pro-billing/billing-store.js', [['    if (!s) return unboundAdjustment(ctx, adj, act);', "    if (!s) return { outcome: 'ignored' };"]], 'E', ['E9']],
  ['M56', 'a refund\'s cancel not due again when a scheduled cancel is undone', 'pro-billing/billing-store.js', [["    if (doc.refundEnded === true && doc.status !== 'canceled' && !(sc && sc.action === 'cancel') && !doc.cancelIntent) doc.cancelIntent = intentOf('refund', ctx.now());\n", '']], 'E', ['E10']],
  ['M57', 'priceOk kept from bind on a later apply', 'pro-billing/billing-store.js', [['priceOk: pOk, discountOk: dOk,', 'priceOk: stored.priceOk, discountOk: dOk,']], 'D', ['D3c']],
  ['M58', 'no alarm when the price stops being one PADDLE_PRICES names', 'pro-billing/billing-store.js', [["  if (stored.priceOk === true && !pOk) alarms.push(['price_mismatch', subId]);\n", '']], 'D', ['D3c']],
  ['M59', 'the household\'s pro written as the whole document', 'pro-billing/billing-store.js', [["  updateMask: { fieldPaths: ['pro'] },\n", '']], 'B', ['B1']],
  ['M60', 'Paddle asked about an unrecorded transaction', 'pro-billing/billing-store.js', [["    if (!c) return alarmOnly(ctx, 'unbound_txn', txn, 'unbound_txn');", "    if (!c) { await ctx.paddle.getSub(subId); return alarmOnly(ctx, 'unbound_txn', txn, 'unbound_txn'); }"]], 'B', ['B2']],
  ['M61', 'no alarm for a refused key or a Paddle failure', 'pro-billing/paddle-api.js', [["    raise(res.status === 401 || res.status === 403 ? 'paddle_auth' : 'paddle_down', id);\n", '']], 'E', ['E3', 'E11']],
  ['M62', 'a pending cancel inside the pause counted as a try', 'pro-billing/billing-store.js', [["    if (got.paused) return 'pending';   // nothing was sent: not a try\n", '']], 'F', ['F6']],
  ['M63', 'any full refund before a bind answered 503, a stranger\'s too', 'pro-billing/billing-store.js', [["  return rec && !rec.refused && !rec.boundSub ? { outcome: 'unbound_refund' } : { outcome: 'ignored' };", "  return { outcome: 'unbound_refund' };"]], 'E', ['E8']],
  ['M64', 'the cancel sent without its JSON content-type', 'pro-billing/paddle-api.js', [["body ? { 'content-type': 'application/json' } : {}", '{}']], 'C,E', ['C4', 'E1']],
  /* Review round 2 (17 Dec): the guards it found with no red row. */
  ['M65', 'a refused trial whose cancel did not land answered 200', 'pro-billing/billing-store.js', [["  return open ? finishCancel(ctx, subId, 'refused_owner') : { outcome: 'refused_owner' };", "  if (open) await finishCancel(ctx, subId, 'refused_owner');\n  return { outcome: 'refused_owner' };"]], 'B', ['B5g']],
  ['M66', 'the read before a cancel answering another subscription taken as this one', 'pro-billing/billing-store.js', [['    if (!got.ok || !got.data || got.data.id !== subId) return recordTry(', '    if (!got.ok || !got.data) return recordTry(']], 'C', ['C5b']],
  ['M67', 'a cancel answered with another subscription taken as landed', 'pro-billing/billing-store.js', [['      if (!c.ok || !c.data || c.data.id !== subId) return recordTry(', '      if (!c.ok || !c.data) return recordTry(']], 'C', ['C5c']],
  ['M68', 'a full refund before any record of a refused checkout answered 503', 'pro-billing/billing-store.js', [['  return rec && !rec.refused && !rec.boundSub ?', '  return rec && !rec.boundSub ?']], 'E', ['E9b']],
  ['M69', 'a refund\'s cancel due again while a cancel is still scheduled', 'pro-billing/billing-store.js', [["    if (doc.refundEnded === true && doc.status !== 'canceled' && !(sc && sc.action === 'cancel') && !doc.cancelIntent)", "    if (doc.refundEnded === true && doc.status !== 'canceled' && !doc.cancelIntent)"]], 'E', ['E10b']],
  /* F-1 (founder, 17 Dec): a refused checkout that was charged stops renewing at the end of the period paid for. */
  ['M70', 'a refused charged checkout cancelled at once, not at the period end', 'pro-billing/billing-store.js', [['      const c = await ctx.paddle.cancelSub(subId, d.cancel.when);', "      const c = await ctx.paddle.cancelSub(subId, stored.refused ? 'immediately' : d.cancel.when);"]], 'B', ['B5a', 'B5b', 'B5h']],
  ['M71', 'a refused charged checkout refunded too', 'pro-billing/billing-store.js', [["      latest = c.data; how = 'cancelled';", "      latest = c.data; how = 'cancelled';\n      if (stored.refused) await fetch('https://sandbox-api.paddle.com/adjustments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'refund', subscription_id: subId }) });"]], 'B', ['B5a', 'B5b', 'B5h']],
  ['M72', 'a refused charged checkout left renewing (cancelled only while trialing, as before F-1)', 'pro-billing/billing-store.js', [["      household: state === 'refused' ? 'gone' : state,", "      household: state === 'refused' ? 'unknown' : state,"]], 'B', ['B5a', 'B5b', 'B5h']],
  ['M73', 'the owner_lost alarm instead of the log row', 'pro-billing/billing-store.js', [["(charged ? [] : [['owner_lost', txn]])", "[['owner_lost', txn]]"],
    ["  const writes = [{ update: { name: nameOf(ctx, 'billingLog/owner_lost_charged_' + subId),\n    fields: encFields({ kind: 'owner_lost_charged', id: subId, effectiveAt: endsAt, at: now }) } }];", '  const writes = [];']], 'B', ['B5a', 'B5b']],
  ['M74', 'the payer\'s line left off her users doc', 'pro-billing/billing-store.js', [['  if (user) writes.push({', '  if (false) writes.push({']], 'B', ['B5a', 'B5b', 'B5h']],
  ['M75', 'a refused checkout\'s cancel not due again once undone', 'pro-billing/billing-store.js', [["    if (doc.refused && doc.status !== 'canceled' && !(sc && sc.action === 'cancel') && !doc.cancelIntent)", '    if (false)']], 'B', ['B5i']],
  ['M76', 'a refused checkout\'s cancel due again while one is still scheduled', 'pro-billing/billing-store.js', [["    if (doc.refused && doc.status !== 'canceled' && !(sc && sc.action === 'cancel') && !doc.cancelIntent)", "    if (doc.refused && doc.status !== 'canceled' && !doc.cancelIntent)"]], 'B', ['B5i']],
  ['M77', 'a users doc made for a payer who has none', 'pro-billing/billing-store.js', [['  if (user) writes.push({', '  if (true) writes.push({'], ["updateMask: { fieldPaths: ['billingNotice'] }, currentDocument: { exists: true } });", "updateMask: { fieldPaths: ['billingNotice'] } });"]], 'B', ['B5d']],  /* Review round 4 (18 Dec): the guards round 3's skeptic broke with no row going red, the loops' last answer, the
     neighbour household, and past_due. */
  ['M78', 'the end date read from next_billed_at (null once Paddle has the period-end cancel)', 'pro-billing/billing-store.js', [["  const endsAt = Date.parse(String(sc.effective_at || ''));", "  const endsAt = Date.parse(String(latest.next_billed_at || ''));"]], 'B', ['B5a', 'B5b', 'B5d', 'B5h', 'B5i']],
  ['M79', 'the line written without exists:true on her users doc', 'pro-billing/billing-store.js', [["updateMask: { fieldPaths: ['billingNotice'] }, currentDocument: { exists: true } });", "updateMask: { fieldPaths: ['billingNotice'] } });"]], 'R', ['R10']],
  ['M80', 'the charged line and log row written for a trial too', 'pro-billing/billing-store.js', [[" || sc.action !== 'cancel' || subFacts(latest).status === 'trialing') return null;", " || sc.action !== 'cancel') return null;"]], 'B', ['B5j']],
  ['M81', 'her users doc read whole, not masked to billingNotice', 'pro-billing/billing-store.js', [["  const user = await read(ctx, 'users/' + stored.payerUid, ['billingNotice']);", "  const user = await read(ctx, 'users/' + stored.payerUid);"]], 'B', ['B5a', 'B5b', 'B5d', 'B5h']],
  ['M82', 'no owner_lost alarm for a refusal that is past_due or paused', 'pro-billing/billing-store.js', [["  const charged = f.status === 'active', open = f.status !== 'canceled';", "  const charged = f.status !== 'trialing', open = f.status !== 'canceled';"]], 'B', ['B5k']],
  ['M83', 'a refused trial\'s undone cancel re-armed with the period-end reason', 'pro-billing/billing-store.js', [["doc.cancelIntent = intentOf(doc.status === 'trialing' ? 'ineligible_trial' : 'owner_lost', ctx.now());", "doc.cancelIntent = intentOf('owner_lost', ctx.now());"]], 'B', ['B5l']],
  ['M84', 'a bind that lost every race answered as a repeat', 'pro-billing/billing-store.js', [["goes to apply or rebind. */\n  }\n  return { outcome: 'busy' };", "goes to apply or rebind. */\n  }\n  return { outcome: 'same' };"]], 'R', ['R11a']],
  ['M85', 'an update that lost every race answered as a repeat', 'pro-billing/billing-store.js', [["finishCancel(ctx, subId, 'applied') : { outcome: 'applied' };\n  }\n  return { outcome: 'busy' };", "finishCancel(ctx, subId, 'applied') : { outcome: 'applied' };\n  }\n  return { outcome: 'same' };"]], 'R', ['R11b']],
  ['M86', 'an adjustment that lost every race answered as a repeat', 'pro-billing/billing-store.js', [["finishCancel(ctx, subId, 'adjustment') : { outcome: 'adjustment' };\n  }\n  return { outcome: 'busy' };", "finishCancel(ctx, subId, 'adjustment') : { outcome: 'adjustment' };\n  }\n  return { outcome: 'same' };"]], 'R', ['R11c']],
  ['M87', 'a landed cancel whose write lost every race answered as done', 'pro-billing/billing-store.js', [["    if (r.ok) return how;\n  }\n  return 'busy';", "    if (r.ok) return how;\n  }\n  return 'same';"]], 'R', ['R11d']],
  ['M88', 'a failed try whose write lost every race answered as done', 'pro-billing/billing-store.js', [["    if (r.ok) return 'pending';\n  }\n  return 'busy';", "    if (r.ok) return 'pending';\n  }\n  return 'same';"]], 'R', ['R11e']],
  ['M89', 'pro also written to the household custom_data names', 'pro-billing/billing-store.js', [["    if (r.ok) {\n      if (doc.cancelIntent) return finishCancel(ctx, subId, 'bound');",
    "    if (r.ok) {\n      const nh = String((payload.custom_data || {}).hid || '');\n      if (nh && nh !== rec.hid) { const named = await readHousehold(ctx, nh); if (named) await commit(ctx, [proWrite(ctx, named.hid, { active: true, plan: rec.plan, status: f.status, until: f.until, subId, ending: false, payer: rec.uid, updatedAt: now }, named.updateTime)]); }\n      if (doc.cancelIntent) return finishCancel(ctx, subId, 'bound');"]], 'B,Z', ['Z7']],
  ['M90', 'past_due no longer entitled (paddle-core)', 'pro-billing/paddle-core.js', [["  return s.status === 'active' || (s.status === 'trialing' && s.trialOk === true) || (s.status === 'past_due' && s.paidOnce === true);", "  return s.status === 'active' || (s.status === 'trialing' && s.trialOk === true);"]], 'D', ['D10']],
  ['M91', 'paidOnce not carried into a later update', 'pro-billing/billing-store.js', [['    paidOnce: nextPaidOnce(stored.paidOnce, facts.status),', '    paidOnce: nextPaidOnce(false, facts.status),']], 'D', ['D10']],
  ['M92', 'the payer\'s line without the founder\'s refund sentence', 'pro-billing/billing-store.js', [["  + 'Your plan won\\'t renew, and it ends on {date}. You won\\'t be charged again. '\n  + 'If you\\'d like your money back, write to support@little-cubby.com.';", "  + 'Your plan won\\'t renew, and it ends on {date}. You won\\'t be charged again.';"]], 'B', ['B5a', 'B5b', 'B5h']],
];

const STARTED = Date.now();
(async () => {
  const helper = await import(pathToFileURL(path.join(ROOT, 'workers', 'pro-billing', 'dev', 'paddle-miniflare.mjs')).href);
  const sockets = helper.guardSockets();
  const { page, core } = await treeModules();
  const policy = core.cspHeaders('strict', { css: await core.cspHash(page.PAGE_CSS) });
  await fetch('http://' + FSE + '/emulator/v1/projects/' + PROJECT + '/databases/(default)/documents', { method: 'DELETE' });

  /* ---------- fakes, made now ---------- */
  const SECRET = nodeCrypto.randomBytes(24).toString('hex');
  const API_KEY = 'pdl_sdbx_apikey_' + 'fake' + nodeCrypto.randomBytes(6).toString('hex');
  const { privateKey } = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const SA = { type: 'service_account', project_id: PROJECT, private_key_id: 'fake', client_email: 'billing@demo-cubby.iam.gserviceaccount.com', private_key: privateKey };
  const fake = createPaddleFake({ key: API_KEY });
  const PRICE = { monthly: { trial: fake.id('pri'), noTrial: fake.id('pri') }, annual: { trial: fake.id('pri'), noTrial: fake.id('pri') } };
  const OK_DISCOUNT = fake.id('dsc'), BAD_DISCOUNT = fake.id('dsc');
  const VARS = { PADDLE_ENV: 'sandbox', PADDLE_PRICES: JSON.stringify(PRICE), DISCOUNT_IDS: OK_DISCOUNT };
  const RUN = nodeCrypto.randomBytes(3).toString('hex');
  let un = 0, hn = 0;
  const uid = () => 'uid' + RUN + (++un);

  /* ---------- the Worker's outbound ---------- */
  const hooks = { beforeCommit: null, failFs: null };
  const epochs = [{ tokens: 0, fs: 0, badAuth: 0 }];
  const writeBodies = [];
  /* Every Firestore request as method, path under documents/ and query string (the helper's subrequest list keeps
     no query string): deliver() hands each delivery its own slice, so a row can see a read's mask. */
  const fsLog = [];
  const issued = new Set();
  const outbound = {
    'sandbox-api.paddle.com': fake.handler,
    'oauth2.googleapis.com': async (req) => {
      const body = await req.text();
      const e = epochs[epochs.length - 1];
      e.tokens++;
      const good = req.method === 'POST' && new URL(req.url).pathname === '/token' && /grant_type=urn%3Aietf|grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer/.test(body) && /assertion=[\w-]+\.[\w-]+\.[\w-]+/.test(body);
      if (!good) return new Response('{"error":"invalid_grant"}', { status: 400 });
      const t = 'fake-access-' + nodeCrypto.randomBytes(6).toString('hex');
      issued.add(t);
      return new Response(JSON.stringify({ access_token: t, expires_in: 3600, token_type: 'Bearer' }), { headers: { 'content-type': 'application/json' } });
    },
    'firestore.googleapis.com': async (req) => {
      const u = new URL(req.url);
      const e = epochs[epochs.length - 1];
      e.fs++;
      if (!issued.has(String(req.headers.get('authorization') || '').replace(/^Bearer /, ''))) e.badAuth++;
      fsLog.push(req.method + ' ' + u.pathname.replace(/^.*?\/documents/, '') + u.search);
      const body = req.method === 'GET' ? undefined : await req.text();
      if (body !== undefined && /:commit$/.test(u.pathname)) writeBodies.push(body);
      if (/:commit$/.test(u.pathname) && hooks.beforeCommit) { const f = hooks.beforeCommit; hooks.beforeCommit = null; await f(); }
      if (hooks.failFs && hooks.failFs.method === req.method && hooks.failFs.re.test(u.pathname)) {
        const f = hooks.failFs; hooks.failFs = null;
        return new Response(JSON.stringify({ error: { code: f.status, status: 'INTERNAL', message: 'injected' } }), { status: f.status, headers: { 'content-type': 'application/json' } });
      }
      const r = await fetch('http://' + FSE + u.pathname + u.search, { method: req.method, headers: Object.assign({ 'content-type': 'application/json' }, OWNER), body });
      return new Response(await r.text(), { status: r.status, headers: { 'content-type': 'application/json' } });
    },
  };
  const SECRETS = { PADDLE_WEBHOOK_SECRET: SECRET, PADDLE_API_KEY: API_KEY, FIREBASE_SA_KEY: JSON.stringify(SA) };

  let w = null;
  const all = [];
  try {
    w = await helper.startPayWorker({ from: FROM, vars: VARS, secrets: SECRETS, outbound });
    console.log('\npaddle-webhook-emu: ' + path.relative(ROOT, path.join(FROM, 'workers', 'pro-billing', 'worker-paddle.js')) + ' on Miniflare ' + w.miniflare + ', Firestore emulator ' + FSE + (ONLY.length ? ', sections ' + ONLY.join(',') : ''));
    const restart = async () => { await w.setVars(VARS); epochs.push({ tokens: 0, fs: 0, badAuth: 0 }); };
    /* A section that throws is one FAIL and the next section still runs (the PR1b tree has no webhook at all). */
    const section = async (name, f) => { hooks.beforeCommit = null; hooks.failFs = null; try { await f(); } catch (e) { ok(name + ' ran to its end', false, String((e && e.stack) || e).split('\n').slice(0, 3).join(' | ')); } };

    const signed = (type, data, o = {}) => {
      const { body } = fake.event(type, data, o);
      const ts = o.ts !== undefined ? o.ts : Math.floor(Date.now() / 1000);
      return { method: 'POST', headers: { 'content-type': 'application/json', 'paddle-signature': fake.sign(SECRET, ts, body) }, body };
    };
    const tpl = (c) => c.method + ' ' + c.path.replace(/sub_[a-z\d]{26}/, '{id}') + ' ' + c.status;
    async function deliver(row, type, data, o = {}) {
      const c0 = fake.calls.length, f0 = fsLog.length;
      const r = await w.call(BASE + '/webhook', signed(type, data, o));
      Object.assign(r, { row, kind: o.kind || null, paddle: fake.calls.slice(c0).map(tpl), fs: fsLog.slice(f0) });
      all.push(r);
      return r;
    }
    const inner = async (type, data) => { const r = await w.dispatch(BASE + '/webhook', signed(type, data)); r.row = 'inner'; all.push(Object.assign({ subrequests: [], logs: [] }, r)); return r; };

    /* ---------- seeds, as raw REST JSON (never through the Worker's encoder) ---------- */
    async function household(members, o = {}) {
      const hid = 'hh' + RUN + (++hn);
      const fields = { name: S('The family ' + hn), app: { mapValue: { fields: { babies: S('kept'), notes: S('kept note') } } },
        memberInfo: { mapValue: { fields: { x: S('kept') } } } };
      const owners = members && typeof members === 'object' ? Object.keys(members).filter((k) => members[k] === 'owner') : [];
      if (owners.length) fields.ownerId = S(owners[0]);
      if (members === null) fields.members = { nullValue: null };
      else if (members !== undefined) fields.members = Object.keys(members).length ? M(members) : { mapValue: {} };
      if (o.deleteAfter) fields.deleteAfter = I(Date.now() - 1000);
      await putRaw('households/' + hid, fields);
      const d = await getDoc('households/' + hid);
      return { hid, createTime: d.createTime, fields };
    }
    async function checkout(hh, payer, o = {}) {
      const txn = o.txn || fake.id('txn');
      const at = o.at !== undefined ? o.at : Date.now();
      const f = { hid: S(hh.hid), hidCreateTime: S(hh.createTime), uid: S(payer), plan: S('monthly'), priceId: S(o.price),
        trial: B(o.trial), customerId: S(o.customer), at: I(at), pendingAt: I(at) };
      for (const k of o.omit || []) delete f[k];
      Object.assign(f, o.raw || {});
      await putRaw('billingCheckouts/' + txn, f);
      return txn;
    }
    /* A neighbour household, seeded before any section: every subscription bindNew makes names it in custom_data (which
       the Worker never reads), and Z7 finds it exactly as seeded at the end of the run. */
    const NEIGHBOUR = await household({ [uid()]: 'owner', [uid()]: 'caregiver' });
    const neighbour0 = await getDoc('households/' + NEIGHBOUR.hid);
    /* A checkout for `payer` in `hh`, Paddle's copy of its subscription (custom_data naming the neighbour), and its
       subscription.created delivered. */
    async function bindNew(row, hh, payer, o = {}) {
      const status = o.status || 'trialing';
      const trial = o.trial !== undefined ? o.trial : status === 'trialing';
      const customer = o.customer || fake.id('ctm');
      const price = o.price || (trial ? PRICE.monthly.trial : PRICE.monthly.noTrial);
      const txn = await checkout(hh, payer, Object.assign({ trial, customer, price }, o.record || {}));
      const s = fake.put(fake.sub({ status, customer: o.subCustomer || customer, price, txn, hid: NEIGHBOUR.hid, discount: o.discount }));
      const data = fake.created(s.id);
      if (o.before) await o.before(s.id);
      const r = await deliver(row, 'subscription.created', o.payload ? o.payload(data) : data, { kind: o.kind });
      return { txn, id: s.id, r, customer, data };
    }
    const sub = (id) => getDoc('billingSubs/' + id);
    /* Null-safe views, so every row still reports when a document is missing (the PR1b tree writes none). */
    const F = (d) => (d ? d.f : {}), UT = (d) => (d ? d.updateTime : null), P = (p) => p || {};
    const hhDoc = (hh) => getDoc('households/' + hh.hid);
    const proOf = async (hh) => { const d = await hhDoc(hh); return d && d.f.pro ? d.f.pro : null; };
    const withoutPro = (fields) => JSON.stringify(Object.fromEntries(Object.entries(fields || {}).filter(([k]) => k !== 'pro').sort(([a], [b]) => (a < b ? -1 : 1))));
    const posts = (r) => r.paddle.filter((x) => x.startsWith('POST'));
    /* project()'s view of a stored billingSubs record. */
    const projOf = (id, d) => ({ id, status: d.status, discountOk: d.discountOk, priceOk: d.priceOk, householdGone: d.householdGone, refundEnded: d.refundEnded, trialOk: d.trialOk,
      paidOnce: d.paidOnce, until: d.until, version: d.version, plan: d.plan, payerUid: d.payerUid, ending: d.ending });
    /* lastTryAt moved back on a record that exists (a commit with exists:true, so it never makes one). */
    const moveBack = (id, ms) => fsCommit([{ update: { name: NAME + 'billingSubs/' + id, fields: { cancelIntent: { mapValue: { fields: { lastTryAt: I(Date.now() - ms) } } } } },
      updateMask: { fieldPaths: ['cancelIntent.lastTryAt'] }, currentDocument: { exists: true } }]);
    /* A request straight into the fake for a path it does not serve: true when it lands in fake.unexpected. Removed
       again, so the run's own check still reads the Worker's calls only. */
    const stageUnexpected = async () => {
      const n0 = fake.unexpected.length, c0 = fake.calls.length;
      await fake.handler(new Request('https://sandbox-api.paddle.com/customers/' + fake.id('ctm'), { headers: { authorization: 'Bearer ' + API_KEY } }));
      const seen = fake.unexpected.length === n0 + 1 && /^GET \/customers\/ctm_/.test(fake.unexpected[n0]);
      fake.unexpected.splice(n0); fake.calls.splice(c0);
      return seen;
    };
    /* A hook on the delivery's second commit (the first goes through). */
    const onSecondCommit = (f) => { hooks.beforeCommit = async () => { hooks.beforeCommit = f; }; };

    /* ==================== S. emulator facts ==================== */
    if (runs('S')) await section('S', async () => {
      console.log('\nS. the emulator facts the store rests on');
      const o = uid();
      const h = await household({ [o]: 'owner' });
      const masked = await fsReq('GET', '/households/' + h.hid + '?mask.fieldPaths=members&mask.fieldPaths=deleteAfter&mask.fieldPaths=pro');
      const full = await fsReq('GET', '/households/' + h.hid);
      ok('S1 a masked household GET carries createTime, updateTime and only the masked fields that exist (members)', masked.status === 200
        && typeof masked.j.createTime === 'string' && typeof masked.j.updateTime === 'string' && JSON.stringify(Object.keys(masked.j.fields || {})) === '["members"]', masked.j && Object.keys(masked.j.fields || {}));
      ok('S1 red half: the same GET unmasked carries the family\'s other fields', full.status === 200 && ['app', 'name', 'memberInfo', 'ownerId'].every((k) => k in full.j.fields), full.j && Object.keys(full.j.fields || {}));
      const name = NAME + 'households/' + h.hid;
      const proW = (pro, ut) => ({ update: { name, fields: { pro: { mapValue: { fields: pro } } } }, updateMask: { fieldPaths: ['pro'] }, currentDocument: { updateTime: ut } });
      const u0 = (await getDoc('households/' + h.hid)).updateTime;
      const c1 = await fsCommit([proW({ active: B(true), updatedAt: I(1) }, u0)]);
      const u1 = (await getDoc('households/' + h.hid)).updateTime;
      await putRaw('households/' + h.hid + '?updateMask.fieldPaths=name', { name: S('changed') });
      const c2 = await fsCommit([proW({ active: B(false), updatedAt: I(2) }, u1)]);
      ok('S2 a commit with the updateTime it read, in the body, lands', c1.status === 200 && u1 !== u0, c1.text.slice(0, 200));
      ok('S2 red half: after a direct write the same precondition is refused, FAILED_PRECONDITION', c2.status !== 200 && c2.j && c2.j.error && c2.j.error.status === 'FAILED_PRECONDITION', c2.text.slice(0, 200));
      const subName = NAME + 'billingSubs/s2probe' + RUN;
      const e1 = await fsCommit([{ update: { name: subName, fields: { x: I(1) } }, currentDocument: { exists: false } }]);
      const e2 = await fsCommit([{ update: { name: subName, fields: { x: I(2) } }, currentDocument: { exists: false } }]);
      ok('S2 exists:false lands on a new document', e1.status === 200, e1.text.slice(0, 200));
      ok('S2 red half: exists:false on one that exists is ALREADY_EXISTS', e2.status !== 200 && e2.j && e2.j.error && e2.j.error.status === 'ALREADY_EXISTS', e2.text.slice(0, 200));
      const ug = (await getDoc('households/' + h.hid)).updateTime;
      await delDoc('households/' + h.hid);
      const g = await fsCommit([proW({ active: B(true) }, ug)]);
      ok('S2 an updateTime precondition on a deleted household is refused (' + (g.j && g.j.error && g.j.error.status) + '), and creates nothing', g.status !== 200
        && ['FAILED_PRECONDITION', 'NOT_FOUND', 'ABORTED'].includes(g.j && g.j.error && g.j.error.status) && !(await getDoc('households/' + h.hid)), g.text.slice(0, 200));
      const h2 = await household({ [o]: 'owner' });
      const name2 = NAME + 'households/' + h2.hid;
      const same = { active: B(true), plan: S('monthly'), updatedAt: I(5) };
      await fsCommit([{ update: { name: name2, fields: { pro: { mapValue: { fields: same } } } }, updateMask: { fieldPaths: ['pro'] } }]);
      const ua = (await getDoc('households/' + h2.hid)).updateTime;
      await fsCommit([{ update: { name: name2, fields: { pro: { mapValue: { fields: same } } } }, updateMask: { fieldPaths: ['pro'] } }]);
      const ub = (await getDoc('households/' + h2.hid)).updateTime;
      await fsCommit([{ update: { name: name2, fields: { pro: { mapValue: { fields: Object.assign({}, same, { updatedAt: I(6) }) } } } }, updateMask: { fieldPaths: ['pro'] } }]);
      const uc = (await getDoc('households/' + h2.hid)).updateTime;
      ok('S3 rewriting an identical pro keeps the updateTime', ua === ub, { ua, ub });
      ok('S3 red half: the same pro with updatedAt moved on moves it', uc !== ub, { ub, uc });
      const an = NAME + 'billingAlarms/s4probe' + RUN;
      const inc = { update: { name: an, fields: { lastId: S('x') } }, updateMask: { fieldPaths: ['lastId'] }, updateTransforms: [{ fieldPath: 'count', increment: { integerValue: '1' } }] };
      await fsCommit([inc]); await fsCommit([inc]);
      const ad = await getDoc('billingAlarms/s4probe' + RUN);
      ok('S4 an increment with no precondition creates the count and adds to it (2 after two)', ad && ad.f.count === 2, ad && ad.f);
      await delDoc('billingAlarms/s4probe' + RUN); await delDoc('billingSubs/s2probe' + RUN); await delDoc('households/' + h2.hid);
    });

    /* ==================== B. bind ==================== */
    let b1 = null;
    if (runs('B')) await section('B', async () => {
      console.log('\nB. bind');
      const o1 = uid(), c1 = uid();
      const H = await household({ [o1]: 'owner', [c1]: 'caregiver' });
      const h0 = await hhDoc(H);
      b1 = await bindNew('B1', H, o1, { status: 'trialing', kind: 'bind' });
      const s1 = await sub(b1.id), hh1 = await hhDoc(H), co1 = await getDoc('billingCheckouts/' + b1.txn);
      const paddle1 = fake.get(b1.id);
      ok('B1 a recorded checkout binds: 200 ok', b1.r.status === 200 && b1.r.text === 'ok', { status: b1.r.status, text: b1.r.text });
      ok('B1 billingSubs holds exactly its fields: the record\'s three keys, payer and portal customer from the record, trialOk, live, the fetched version', !!s1
        && JSON.stringify(Object.keys(F(s1)).sort()) === JSON.stringify(SUB_FIELDS) && JSON.stringify(F(s1).keys) === JSON.stringify(['h:' + H.hid, 'u:' + o1, 'c:' + b1.customer])
        && F(s1).payerUid === o1 && F(s1).portalCustomer === b1.customer && F(s1).trialOk === true && F(s1).live === true && F(s1).status === 'trialing'
        && F(s1).version === core.versionOf(paddle1.updated_at) && F(s1).txn === b1.txn && F(s1).hid === H.hid && F(s1).hidCreateTime === H.createTime
        && F(s1).priceOk === true && F(s1).discountOk === true && F(s1).householdGone === false && F(s1).refundEnded === false && F(s1).paidOnce === false, s1 && F(s1));
      const p1 = hh1 && F(hh1).pro;
      ok('B1 households/{hid}.pro is exactly the eight fields: active, trialing, until, the subscription, plan, not ending, the payer, updatedAt', !!p1
        && JSON.stringify(Object.keys(p1).sort()) === JSON.stringify(EIGHT) && p1.active === true && p1.status === 'trialing' && p1.subId === b1.id && p1.plan === 'monthly'
        && p1.ending === false && p1.payer === o1 && p1.until === Date.parse(paddle1.current_billing_period.ends_at) && Number.isFinite(p1.updatedAt), p1);
      ok('B1 every other household field and member is unchanged', !!hh1 && withoutPro(hh1.raw.fields) === withoutPro(h0.raw.fields));
      ok('B1 the checkout record has boundSub and boundAt, and no pendingAt', !!co1 && F(co1).boundSub === b1.id && Number.isFinite(F(co1).boundAt) && !('pendingAt' in F(co1)), co1 && F(co1));
      ok('B1 Paddle was asked once: GET /subscriptions/{id}', JSON.stringify(b1.r.paddle) === '["GET /subscriptions/{id} 200"]', b1.r.paddle);

      const o2 = uid();
      const decoy = await household({ [o2]: 'owner' });
      const d0 = await hhDoc(decoy), a0 = await alarm('unbound_txn');
      const txn2 = fake.id('txn');
      const s2 = fake.put(fake.sub({ status: 'active', txn: txn2, hid: decoy.hid }));
      const r2 = await deliver('B2', 'subscription.created', fake.created(s2.id), { kind: 'unbound' });
      const a2 = await alarm('unbound_txn'), d2 = await hhDoc(decoy);
      ok('B2 an unrecorded transaction: 200, alarm unbound_txn once, its lastId the transaction', r2.status === 200 && a2.count === a0.count + 1 && a2.lastId === txn2, { status: r2.status, a0, a2 });
      ok('B2 no billingSubs for it, and Paddle was not asked (200)', r2.status === 200 && !(await sub(s2.id)) && r2.paddle.length === 0, { status: r2.status, paddle: r2.paddle });
      ok('B2 the household its custom_data names keeps its document and updateTime', UT(d2) === UT(d0) && JSON.stringify(d2.raw.fields) === JSON.stringify(d0.raw.fields));

      const o3 = uid();
      const H3 = await household({ [o3]: 'owner' });
      const am0 = await alarm('customer_mismatch');
      const b3 = await bindNew('B3', H3, o3, { status: 'trialing', subCustomer: fake.id('ctm'), kind: 'bindCancel' });
      const s3 = await sub(b3.id), p3 = await proOf(H3), am1 = await alarm('customer_mismatch');
      ok('B3 a trialing subscription whose customer is not the record\'s: bound, portalCustomer null, trialOk false, alarm customer_mismatch', b3.r.status === 200 && !!s3
        && F(s3).portalCustomer === null && F(s3).trialOk === false && am1.count === am0.count + 1, { status: b3.r.status, s: s3 && F(s3), am0, am1 });
      ok('B3 cancelled at once: a fresh GET then POST cancel, canceled at Paddle and stored, intent cleared, not active', JSON.stringify(b3.r.paddle) === JSON.stringify(['GET /subscriptions/{id} 200', 'GET /subscriptions/{id} 200', 'POST /subscriptions/{id}/cancel 200'])
        && fake.get(b3.id).status === 'canceled' && F(s3).status === 'canceled' && !('cancelIntent' in F(s3)) && F(s3).canceled && F(s3).canceled.reason === 'ineligible_trial' && p3 && p3.active === false, { paddle: b3.r.paddle, s: s3 && F(s3), p3 });

      const o4 = uid();
      const H4 = await household({ [o4]: 'owner' });
      const other = fake.id('ctm');
      const b4 = await bindNew('B4', H4, o4, { status: 'active', trial: false, subCustomer: other, kind: 'bind' });
      const s4 = await sub(b4.id);
      ok('B4 keys come from the record: payload and Paddle name another customer and custom_data, the keys are h, u and the record\'s c', b4.r.status === 200 && !!s4
        && JSON.stringify(F(s4).keys) === JSON.stringify(['h:' + H4.hid, 'u:' + o4, 'c:' + b4.customer]), s4 && F(s4).keys);
      /* Red on the first build: paddle-core's fingerprint names the subscription's customer and was stored as is. */
      const names = (d) => JSON.stringify(d).includes(other);
      ok('B4b the customer Paddle named is stored nowhere on billingSubs (the fingerprint is a digest), and the record\'s is', !!s4 && !names(F(s4))
        && /^[0-9a-f]{64}$/.test(F(s4).fingerprint) && JSON.stringify(F(s4)).includes(b4.customer), s4 && F(s4).fingerprint);
      ok('B4b companion: the same matcher finds it planted in a copy', !!s4 && names(Object.assign({}, F(s4), { fingerprint: '["active","' + other + '"]' })));

      /* A checkout finished after its payer stopped being an owner binds nothing. Charged (paid, no trial): the plan
         stops renewing at the end of the period paid for, a cancel scheduled at Paddle for next_billed_at and no
         refund of any kind; its billingSubs record is never projected and spends no trial; one billingLog row for the
         founder and no owner_lost alarm; the payer's line on her own users doc; the household untouched. */
      const CANCEL_AT_END = ['GET /subscriptions/{id} 200', 'POST /subscriptions/{id}/cancel 200'];
      /* The founder's approved words (19 Dec 2026), written out here on their own so a change to billing-store.js's
         copy cannot pass by changing both. */
      const LINE_APPROVED = 'This payment came through after you stopped being an owner of your family, so Pro wasn\'t added. '
        + 'Your plan won\'t renew, and it ends on {date}. You won\'t be charged again. If you\'d like your money back, write to support@little-cubby.com.';
      const lineOk = (n) => !!n && n.kind === 'owner_lost_charged' && n.line === LINE_APPROVED && /\byou\b/i.test(n.line) && /^[A-Z]/.test(n.line)
        && !/[–—]/.test(n.line) && Number.isFinite(n.at);
      async function chargedRows(row, b, payer, o) {
        const s = await sub(b.id), co = await getDoc('billingCheckouts/' + b.txn), lg = await getDoc('billingLog/owner_lost_charged_' + b.id);
        const at = fake.get(b.id), sc = at && at.scheduled_change, endsAt = Date.parse(o.nextBilled), al1 = await alarm('owner_lost'), hh = await hhDoc(o.hh);
        ok(row + ' 200, the checkout refused (owner) with no pendingAt and no boundSub, no owner_lost alarm, the household document and updateTime unchanged', o.r.status === 200
          && F(co).refused === 'owner' && !('pendingAt' in F(co)) && !('boundSub' in F(co)) && al1.count === o.al0.count && UT(hh) === UT(o.h0)
          && JSON.stringify(hh && hh.raw.fields) === JSON.stringify(o.h0 && o.h0.raw.fields), { status: o.r.status, co: F(co), al0: o.al0, al1 });
        ok(row + ' its plan stops renewing at the end of the period paid for: Paddle asked ' + o.paddle.length + ' calls, the last a POST cancel, nothing else (no refund, no adjustment); scheduled_change cancel at the next_billed_at read before it (now null), still active',
          JSON.stringify(o.r.paddle) === JSON.stringify(o.paddle) && !o.r.paddle.some((x) => /adjust|refund|credit/.test(x)) && !!at && at.status === 'active'
          && !!sc && sc.action === 'cancel' && typeof o.nextBilled === 'string' && sc.effective_at === o.nextBilled && at.next_billed_at === null, { paddle: o.r.paddle, status: at && at.status, sc, nextBilled: o.nextBilled, now: at && at.next_billed_at });
        ok(row + ' its record: refused, never projected, no trial spent, no portal customer, canceled for owner_lost, ending at the period end, no intent left', !!s && F(s).refused === 'owner'
          && Array.isArray(F(s).keys) && F(s).keys.length === 0 && F(s).trialOk === false && F(s).portalCustomer === null && F(s).householdGone === true && F(s).status === 'active'
          && F(s).ending === true && F(s).until === endsAt && !('cancelIntent' in F(s)) && !!F(s).canceled && F(s).canceled.reason === 'owner_lost'
          && core.project([projOf(b.id, F(s))], null, Date.now(), core.POLICY).pro === null, s && F(s));
        ok(row + ' one billingLog row for the founder: kind owner_lost_charged, the subscription id, effectiveAt the period end, when, and nothing else', !!lg && F(lg).kind === 'owner_lost_charged'
          && F(lg).id === b.id && F(lg).effectiveAt === endsAt && Number.isFinite(F(lg).at) && Object.keys(F(lg)).sort().join() === 'at,effectiveAt,id,kind', lg && F(lg));
        const ug = (o.r.fs || []).filter((x) => /^GET \/users\//.test(x));
        ok(row + ' her users doc read once, masked to billingNotice alone', JSON.stringify(ug) === JSON.stringify(['GET /users/' + payer + '?mask.fieldPaths=billingNotice']), ug);
        const u = await getDoc('users/' + payer);
        if (o.users) ok(row + ' the payer\'s own users doc carries the line (billingNotice: the line, endsAt the period end), her other fields kept', !!u && lineOk(F(u).billingNotice)
          && F(u).billingNotice.endsAt === endsAt && F(u).householdId === o.users, u && F(u));
        else ok(row + ' the payer has no users doc: none is created, and the log row is written all the same (the same matcher finds B5a\'s line)', !u && !!lg, { u: u && F(u), lg: !!lg });
      }
      const o5 = uid(), care5 = uid(), co5 = uid(), gone5 = uid();
      const H5 = await household({ [o5]: 'owner', [care5]: 'caregiver', [co5]: 'owner' });
      const refused5 = {};
      for (const [row, who, what, home] of [['B5a', gone5, 'no longer in members', 'elsewhere' + RUN], ['B5b', care5, 'now a caregiver', H5.hid]]) {
        await putRaw('users/' + who, { householdId: S(home) });
        const h0 = await hhDoc(H5), al0 = await alarm('owner_lost');
        const b = refused5[row] = await bindNew(row, H5, who, { status: 'active', trial: false, kind: 'bindCancel' });
        console.log('  (' + row + ': the record\'s uid is ' + what + ', paid, no trial)');
        await chargedRows(row, b, who, { r: b.r, hh: H5, h0, al0, paddle: CANCEL_AT_END, nextBilled: b.data.next_billed_at, users: home });
      }
      const b5c = await bindNew('B5c', H5, co5, { status: 'active', trial: false, kind: 'bind' });
      const s5c = await sub(b5c.id);
      ok('B5c companion: a co-owner who is not ownerId binds', b5c.r.status === 200 && !!s5c && F(s5c).payerUid === co5, { status: b5c.r.status });

      /* A household flagged for deletion whose members field holds a shape the app never writes (null): nobody can
         be found an owner there, so its former owner's checkout is refused like any other. Her account is gone: no
         users doc, and none is made. */
      const o5d = uid();
      const H5d = await household(null, { deleteAfter: true });
      const hd0 = await hhDoc(H5d), ald0 = await alarm('owner_lost');
      const b5d = await bindNew('B5d', H5d, o5d, { status: 'active', trial: false });
      await chargedRows('B5d', b5d, o5d, { r: b5d.r, hh: H5d, h0: hd0, al0: ald0, paddle: CANCEL_AT_END, nextBilled: b5d.data.next_billed_at, users: null });

      /* Still in its trial, nothing charged: cancelled at once through a record that is never projected and spends
         no trial, so the household's own owner can still start one. No log row and no line: nothing was charged. */
      const o5e = uid(), care5e = uid();
      const H5e = await household({ [o5e]: 'owner', [care5e]: 'caregiver' });
      await putRaw('users/' + care5e, { householdId: S(H5e.hid) });
      const he0 = await hhDoc(H5e), ale0 = await alarm('owner_lost');
      const b5e = await bindNew('B5e', H5e, care5e, { status: 'trialing', kind: 'bindCancel' });
      const se = await sub(b5e.id), coe = await getDoc('billingCheckouts/' + b5e.txn), ale1 = await alarm('owner_lost'), he1 = await hhDoc(H5e);
      ok('B5e a caregiver\'s checkout still in its trial is refused: 200, alarm owner_lost, the record refused with no pendingAt, household document and updateTime unchanged',
        b5e.r.status === 200 && F(coe).refused === 'owner' && !('pendingAt' in F(coe)) && !('boundSub' in F(coe)) && ale1.count === ale0.count + 1 && ale1.lastId === b5e.txn
        && UT(he1) === UT(he0) && JSON.stringify(he1.raw.fields) === JSON.stringify(he0.raw.fields), { status: b5e.r.status, co: F(coe), ale0, ale1 });
      ok('B5e and cancelled at once: a fresh GET then POST cancel, canceled at Paddle, its record canceled (ineligible trial) with no intent left',
        JSON.stringify(b5e.r.paddle) === JSON.stringify(CANCEL_AT_END) && fake.get(b5e.id).status === 'canceled'
        && !!se && F(se).status === 'canceled' && !('cancelIntent' in F(se)) && !!F(se).canceled && F(se).canceled.reason === 'ineligible_trial', { paddle: b5e.r.paddle, s: se && F(se) });
      ok('B5e its record spends no trial and is never projected: refused owner, no keys, trialOk false, no portal customer, and project() over it alone gives no pro',
        !!se && F(se).refused === 'owner' && Array.isArray(F(se).keys) && F(se).keys.length === 0 && F(se).trialOk === false && F(se).portalCustomer === null
        && core.project([projOf(b5e.id, F(se))], null, Date.now(), core.POLICY).pro === null, se && F(se));
      const ue = await getDoc('users/' + care5e);
      ok('B5e nothing was charged (its record canceled at once), so no billingLog row and no line on her users doc (the matchers that find B5a\'s)', !!se && F(se).status === 'canceled'
        && !(await getDoc('billingLog/owner_lost_charged_' + b5e.id)) && !!ue && !('billingNotice' in F(ue)) && F(ue).householdId === H5e.hid, ue && F(ue));
      const b5e2 = await bindNew('B5e', H5e, o5e, { status: 'trialing', kind: 'bind' });
      const se2 = await sub(b5e2.id), pe2 = await proOf(H5e);
      ok('B5e the household\'s owner then starts her own trial: trialOk, and the household\'s pro is hers, active', b5e2.r.status === 200 && !!se2 && F(se2).trialOk === true
        && !!pe2 && pe2.subId === b5e2.id && pe2.active === true && pe2.payer === o5e, { status: b5e2.r.status, s: se2 && F(se2), pe2 });

      /* Her payer an owner again, a refused checkout stays refused: its subscription delivered again is a repeat of
         a record that is never projected, and another subscription under the same checkout binds nothing. */
      const careNow = await fsReq('PATCH', '/households/' + H5.hid + '?updateMask.fieldPaths=members.' + care5, { fields: { members: M({ [care5]: 'owner' }) } });
      const hf0 = await hhDoc(H5), sf0 = await sub(refused5.B5b.id);
      const r5f = await deliver('B5f', 'subscription.created', refused5.B5b.data);
      const sf1 = await sub(refused5.B5b.id);
      ok('B5f a refused checkout\'s subscription delivered again after its payer is an owner once more: 200, Paddle not asked, its record unchanged and still refused, the household untouched',
        careNow.status === 200 && r5f.status === 200 && r5f.paddle.length === 0 && !!sf1 && F(sf1).refused === 'owner' && UT(sf1) === UT(sf0) && UT(await hhDoc(H5)) === UT(hf0)
        && F(await getDoc('billingCheckouts/' + refused5.B5b.txn)).refused === 'owner', { status: r5f.status, paddle: r5f.paddle });
      const x5f = fake.put(fake.sub({ status: 'active', customer: refused5.B5b.customer, price: PRICE.monthly.noTrial, txn: refused5.B5b.txn, hid: H5.hid }));
      const r5f2 = await deliver('B5f', 'subscription.created', fake.created(x5f.id));
      ok('B5f another subscription created under that refused checkout: 200, no billingSubs for it, Paddle not asked, the household untouched', r5f2.status === 200
        && !(await sub(x5f.id)) && r5f2.paddle.length === 0 && UT(await hhDoc(H5)) === UT(hf0), { status: r5f2.status, paddle: r5f2.paddle });

      /* Its period-end cancel undone at Paddle: another update while it is still scheduled sends nothing; once it is
         undone the record's own cancel is due again, and scheduled again for the end date Paddle gives back (read
         before the cancel: Paddle nulls next_billed_at once a cancel is scheduled). Still one log row, written again. */
      const i5 = refused5.B5b.id;
      const logOf = async (id) => (await listAll('billingLog')).filter((d) => d.fields && d.fields.id && d.fields.id.stringValue === id).map((d) => ({ name: d.name.split('/').pop(), f: decF(d.fields) }));
      const lg5i0 = await logOf(i5);
      fake.change(i5, {});
      const r5i = await deliver('B5i', 'subscription.updated', fake.get(i5), { kind: 'apply' });
      ok('B5i another update while its period-end cancel is scheduled: 200, one GET, nothing sent, no intent', r5i.status === 200 && JSON.stringify(r5i.paddle) === '["GET /subscriptions/{id} 200"]'
        && !('cancelIntent' in F(await sub(i5))), { status: r5i.status, paddle: r5i.paddle });
      fake.change(i5, { scheduled_change: null });
      const want5i = fake.get(i5).next_billed_at;
      const r5i2 = await deliver('B5i', 'subscription.updated', fake.get(i5));
      const si = await sub(i5), sci = fake.get(i5).scheduled_change, lg5i = await logOf(i5), ui = await getDoc('users/' + care5);
      ok('B5i the schedule undone at Paddle, its update arrives: the cancel is scheduled again for the end date Paddle gave back, no intent left, still refused, 200', r5i2.status === 200
        && JSON.stringify(r5i2.paddle) === JSON.stringify(['GET /subscriptions/{id} 200'].concat(CANCEL_AT_END)) && typeof want5i === 'string' && !!sci && sci.action === 'cancel'
        && sci.effective_at === want5i && fake.get(i5).status === 'active' && !!si && F(si).refused === 'owner' && !('cancelIntent' in F(si)), { status: r5i2.status, paddle: r5i2.paddle, sci, want5i });
      ok('B5i still exactly one billingLog row for the subscription, written again with that end date (its time moved on), and her line\'s endsAt the same', lg5i0.length === 1 && lg5i.length === 1
        && lg5i[0].name === 'owner_lost_charged_' + i5 && lg5i[0].f.effectiveAt === Date.parse(want5i) && lg5i[0].f.at > lg5i0[0].f.at && !!ui && !!F(ui).billingNotice
        && F(ui).billingNotice.endsAt === Date.parse(want5i), { before: lg5i0, after: lg5i, notice: ui && F(ui).billingNotice });

      /* A refused trial whose immediate cancel does not land: kept and answered 503, so Paddle delivers it again. */
      const o5g = uid(), care5g = uid();
      const H5g = await household({ [o5g]: 'owner', [care5g]: 'caregiver' });
      const b5g = await bindNew('B5g', H5g, care5g, { status: 'trialing', before: () => { fake.failNext('POST', /\/cancel$/, { status: 500 }); } });
      const sg = await sub(b5g.id), cog = await getDoc('billingCheckouts/' + b5g.txn);
      ok('B5g a caregiver\'s trialing checkout whose cancel answers 500: 503, the record refused, its intent kept with tries 1, still trialing at Paddle', b5g.r.status === 503
        && F(cog).refused === 'owner' && !!sg && !!F(sg).cancelIntent && F(sg).cancelIntent.tries === 1 && F(sg).cancelIntent.reason === 'ineligible_trial'
        && fake.get(b5g.id).status === 'trialing', { status: b5g.r.status, s: sg && F(sg), paddle: b5g.r.paddle });
      await moveBack(b5g.id, 120000);
      const r5g = await deliver('B5g', 'subscription.created', b5g.data);
      const sg2 = await sub(b5g.id);
      ok('B5g redelivered after the minute: cancelled at once, canceled stored, no intent left, 200', r5g.status === 200 && fake.get(b5g.id).status === 'canceled'
        && !!sg2 && F(sg2).status === 'canceled' && !('cancelIntent' in F(sg2)), { status: r5g.status, paddle: r5g.paddle });

      /* A refused trial that converts (charged) before its immediate cancel lands: never cleared, its plan stops
         renewing at the end of the period paid for, as any charged refusal. */
      const o5h = uid(), care5h = uid();
      const H5h = await household({ [o5h]: 'owner', [care5h]: 'caregiver' });
      await putRaw('users/' + care5h, { householdId: S(H5h.hid) });
      const b5h = await bindNew('B5h', H5h, care5h, { status: 'trialing', before: () => { fake.failNext('POST', /\/cancel$/, { status: 500 }); } });
      const hh0 = await hhDoc(H5h), alh0 = await alarm('owner_lost');
      const trialEnd5h = fake.get(b5h.id).current_billing_period.ends_at;
      fake.change(b5h.id, { status: 'active', first_billed_at: fake.stamp() });
      const paidTo5h = fake.get(b5h.id).next_billed_at;
      await moveBack(b5h.id, 120000);
      const r5h = await deliver('B5h', 'subscription.updated', fake.get(b5h.id));
      ok('B5h a refused trial whose cancel answered 500, then converted at Paddle (its first paid period starting where the trial ended): 503 first, then its update arrives after the minute',
        b5h.r.status === 503 && r5h.status === 200 && typeof paidTo5h === 'string' && Date.parse(paidTo5h) > Date.parse(trialEnd5h), { first: b5h.r.status, then: r5h.status, trialEnd5h, paidTo5h });
      await chargedRows('B5h', b5h, care5h, { r: r5h, hh: H5h, h0: hh0, al0: alh0, paddle: ['GET /subscriptions/{id} 200'].concat(CANCEL_AT_END), nextBilled: paidTo5h, users: H5h.hid });

      /* A refused trial its payer had already cancelled herself, for the trial's end (so nothing is ever charged):
         nothing more is sent, and neither the charged line nor a log row is written (B5j). She then undoes her cancel
         while still in the trial: the refusal's own cancel comes back as the trial's, and is sent at once (B5l). */
      const o5j = uid(), care5j = uid();
      const H5j = await household({ [o5j]: 'owner', [care5j]: 'caregiver' });
      await putRaw('users/' + care5j, { householdId: S(H5j.hid) });
      const alj0 = await alarm('owner_lost');
      const b5j = await bindNew('B5j', H5j, care5j, { status: 'trialing', kind: 'bindCancel', before: (id) => {
        fake.change(id, { scheduled_change: { action: 'cancel', effective_at: fake.get(id).current_billing_period.ends_at, resume_at: null } });
      } });
      const sj = await sub(b5j.id), atj = fake.get(b5j.id), alj1 = await alarm('owner_lost'), uj = await getDoc('users/' + care5j);
      ok('B5j a caregiver\'s trial she had already cancelled herself is refused: 200, alarm owner_lost, one GET and nothing sent, still trialing at Paddle with her cancel at the trial\'s end, the record refused and ending with no intent',
        b5j.r.status === 200 && alj1.count === alj0.count + 1 && JSON.stringify(b5j.r.paddle) === '["GET /subscriptions/{id} 200"]' && atj.status === 'trialing'
        && !!atj.scheduled_change && atj.scheduled_change.action === 'cancel' && !!sj && F(sj).refused === 'owner' && F(sj).ending === true && !('cancelIntent' in F(sj)) && !F(sj).canceled,
        { status: b5j.r.status, paddle: b5j.r.paddle, s: sj && F(sj), alj0, alj1 });
      ok('B5j nothing charged, so no billingLog row and no line on her users doc (her other fields kept)', !!sj && F(sj).refused === 'owner' && !(await getDoc('billingLog/owner_lost_charged_' + b5j.id))
        && !!uj && !('billingNotice' in F(uj)) && F(uj).householdId === H5j.hid, { s: sj && F(sj), u: uj && F(uj) });
      fake.change(b5j.id, { scheduled_change: null });
      const r5l = await deliver('B5l', 'subscription.updated', fake.get(b5j.id));
      const sl = await sub(b5j.id), atl = fake.get(b5j.id), ul = await getDoc('users/' + care5j);
      ok('B5l she undoes her own cancel while still in the trial: the refusal\'s cancel comes back as the trial\'s and is sent at once (canceled at Paddle and stored, canceled ineligible_trial, no intent), 200',
        r5l.status === 200 && JSON.stringify(r5l.paddle) === JSON.stringify(['GET /subscriptions/{id} 200'].concat(CANCEL_AT_END)) && atl.status === 'canceled'
        && !!sl && F(sl).status === 'canceled' && !!F(sl).canceled && F(sl).canceled.reason === 'ineligible_trial' && !('cancelIntent' in F(sl)), { status: r5l.status, paddle: r5l.paddle, s: sl && F(sl) });
      ok('B5l still no billingLog row and no line: nothing was ever charged', atl.status === 'canceled' && !(await getDoc('billingLog/owner_lost_charged_' + b5j.id)) && !!ul && !('billingNotice' in F(ul)), ul && F(ul));

      /* A refusal that is past_due or paused (paid once, now owing or stopped) is not the charged case: the founder's
         owner_lost alarm stays, the plan is cancelled at once (the deletion timing for both), no log row, no line. */
      for (const st of ['past_due', 'paused']) {
        const ok5 = uid(), care5k = uid();
        const H5k = await household({ [ok5]: 'owner', [care5k]: 'caregiver' });
        await putRaw('users/' + care5k, { householdId: S(H5k.hid) });
        const alk0 = await alarm('owner_lost'), hk0 = await hhDoc(H5k);
        const b = await bindNew('B5k', H5k, care5k, { status: st, trial: false, kind: 'bindCancel' });
        const sk = await sub(b.id), alk1 = await alarm('owner_lost'), uk = await getDoc('users/' + care5k), hk1 = await hhDoc(H5k);
        ok('B5k a caregiver\'s ' + st + ' checkout is refused: 200, alarm owner_lost once (naming the transaction), cancelled at once (GET then POST, canceled at Paddle and stored, canceled owner_lost), no billingLog row, no line, the household untouched',
          b.r.status === 200 && alk1.count === alk0.count + 1 && alk1.lastId === b.txn && JSON.stringify(b.r.paddle) === JSON.stringify(CANCEL_AT_END) && fake.get(b.id).status === 'canceled'
          && !!sk && F(sk).status === 'canceled' && !!F(sk).canceled && F(sk).canceled.reason === 'owner_lost' && !(await getDoc('billingLog/owner_lost_charged_' + b.id))
          && !!uk && !('billingNotice' in F(uk)) && UT(hk1) === UT(hk0), { status: b.r.status, paddle: b.r.paddle, alk0, alk1, s: sk && F(sk) });
      }

      const o6 = uid();
      const H6 = await household({ [o6]: 'owner' });
      const b6 = await bindNew('B6', H6, o6, { status: 'trialing', kind: 'bind', before: (id) => { fake.change(id, { status: 'active', first_billed_at: fake.stamp() }); } });
      const s6 = await sub(b6.id);
      ok('B6 a create that arrives after Paddle moved on: the fetch is stored (active, paidOnce, its version)', !!s6 && F(s6).status === 'active' && F(s6).paidOnce === true
        && F(s6).version === core.versionOf(fake.get(b6.id).updated_at) && F(s6).version > core.versionOf(b6.data.updated_at), s6 && F(s6));

      const o7 = uid();
      const H7 = await household({ [o7]: 'owner' });
      let signedAt = null;
      const b7 = await bindNew('B7', H7, o7, { status: 'trialing', kind: 'bind', payload: (d) => { signedAt = fake.stamp(); return Object.assign(d, { status: 'active', updated_at: signedAt }); } });
      const s7 = await sub(b7.id);
      ok('B7 a fetch older than the signed event: the payload\'s version is stored (active)', !!s7 && F(s7).version === core.versionOf(signedAt) && F(s7).status === 'active'
        && F(s7).version > core.versionOf(fake.get(b7.id).updated_at), s7 && F(s7));

      const su0 = await sub(b1.id), hu0 = await hhDoc(H);
      const r8 = await deliver('B8', 'subscription.created', fake.created(b1.id), { kind: 'replay' });
      const su1 = await sub(b1.id), hu1 = await hhDoc(H);
      const ofH = (await listAll('billingSubs')).filter((d) => d.fields.hid && d.fields.hid.stringValue === H.hid);
      ok('B8 the same create again: 200, Paddle not asked, billingSubs and household updateTimes unchanged, one billingSubs for the household', r8.status === 200
        && r8.paddle.length === 0 && UT(su1) === UT(su0) && UT(hu1) === UT(hu0) && ofH.length === 1, { status: r8.status, paddle: r8.paddle, n: ofH.length });

      const ar0 = await alarm('rebind'), co9 = await getDoc('billingCheckouts/' + b1.txn);
      const x9 = fake.put(fake.sub({ status: 'trialing', customer: b1.customer, price: PRICE.monthly.trial, txn: b1.txn, hid: H.hid }));
      const r9 = await deliver('B9', 'subscription.created', fake.created(x9.id));
      const ar1 = await alarm('rebind'), co9b = await getDoc('billingCheckouts/' + b1.txn), hu9 = await hhDoc(H);
      ok('B9 a create naming a record bound to another subscription: 200, alarm rebind, nothing else written, Paddle not asked', r9.status === 200 && ar1.count === ar0.count + 1
        && !(await sub(x9.id)) && UT(co9b) === UT(co9) && UT(hu9) === UT(hu1) && r9.paddle.length === 0, { status: r9.status, ar0, ar1, paddle: r9.paddle });
      const r9b = await deliver('B9b', 'subscription.created', Object.assign(fake.created(b1.id), { transaction_id: fake.id('txn') }));
      const ar2 = await alarm('rebind');
      ok('B9b a bound subscription created again under another transaction: 200, alarm rebind, its record unchanged', r9b.status === 200 && ar2.count === ar1.count + 1
        && UT(await sub(b1.id)) === UT(su1), { status: r9b.status });

      const o10 = uid();
      const H10 = await household({ [o10]: 'owner' });
      const b10 = await bindNew('B10', H10, o10, { status: 'active', trial: false, kind: 'bind', record: { at: Date.now() - 8 * 86400000 } });
      ok('B10 a record past the sweep\'s 7-day window still binds', b10.r.status === 200 && !!(await sub(b10.id)), { status: b10.r.status });

      const o11 = uid();
      const H11 = await household({ [o11]: 'owner' });
      for (const [row, rec, what] of [['B11', { omit: ['hidCreateTime'] }, 'no hidCreateTime'], ['B11b', { raw: { trial: S('true') } }, 'trial written as a string']]) {
        const ab0 = await alarm('bad_record'), before = await hhDoc(H11);
        const b = await bindNew(row, H11, o11, { status: 'active', trial: false, record: rec });
        const ab1 = await alarm('bad_record');
        ok(row + ' a record with ' + what + ': 200, alarm bad_record, no bind, household unchanged, Paddle not asked', b.r.status === 200 && ab1.count === ab0.count + 1
          && ab1.lastId === b.txn && !(await sub(b.id)) && UT(await hhDoc(H11)) === UT(before) && b.r.paddle.length === 0, { status: b.r.status, ab0, ab1, paddle: b.r.paddle });
      }

      /* A checkout finished after the family's household was deleted, recreated or emptied: it binds, so the
         subscription is known, and its deletion cancel is sent at the period's end. No household is created. */
      const B12 = [
        ['B12a', 'deleted (404)', async (hh) => { await delDoc('households/' + hh.hid); }],
        ['B12b', 'recreated under the same id', async (hh, who) => { await delDoc('households/' + hh.hid); await putRaw('households/' + hh.hid, { name: S('a new family'), ownerId: S(who), members: M({ [who]: 'owner' }) }); }],
        ['B12c', 'flagged for deletion with nobody in it', async (hh) => { await putRaw('households/' + hh.hid, { name: S('leaving'), deleteAfter: I(Date.now() - 1000) }); }],
      ];
      for (const [row, what, setup] of B12) {
        const o = uid();
        const H12 = await household({ [o]: 'owner' });
        let after0 = null;
        const b = await bindNew(row, H12, o, { status: 'active', trial: false, kind: 'bindCancel', before: async () => { await setup(H12, o); after0 = await hhDoc(H12); } });
        const s = await sub(b.id), co = await getDoc('billingCheckouts/' + b.txn), now12 = await hhDoc(H12), sc = fake.get(b.id).scheduled_change;
        const household12 = row === 'B12a' ? !now12 : row === 'B12b' ? !!now12 && !('pro' in F(now12)) && UT(now12) === UT(after0)
          : !!now12 && 'pro' in F(now12) && UT(now12) !== UT(after0) && withoutPro(now12.raw.fields) === withoutPro(after0.raw.fields);
        const said12 = row === 'B12a' ? 'no household created' : row === 'B12b' ? 'the new household not written' : 'its pro written under the household\'s updateTime, no other field touched';
        ok(row + ' a bind into a household ' + what + ': 200, bound, ' + said12 + ', the deletion cancel sent for the period end', b.r.status === 200 && !!s
          && F(co).boundSub === b.id && F(s).householdGone === (row !== 'B12c') && household12 && !!F(s).canceled && F(s).canceled.reason === 'deletion' && !('cancelIntent' in F(s))
          && !!sc && sc.action === 'cancel' && JSON.stringify(posts(b.r)) === '["POST /subscriptions/{id}/cancel 200"]', { status: b.r.status, s: s && F(s), sc, paddle: b.r.paddle, household: now12 && F(now12) });
      }

      /* Paddle's read answering with another subscription (newer) is not taken as this one: the payload stands in. */
      const o13 = uid();
      const H13 = await household({ [o13]: 'owner' });
      const decoy13 = fake.put(fake.sub({ status: 'past_due' }));
      const b13 = await bindNew('B13', H13, o13, { status: 'active', trial: false, kind: 'bind', before: () => { fake.failNext('GET', /^\/subscriptions\/sub_/, { data: fake.change(decoy13.id, {}) }); } });
      const s13 = await sub(b13.id);
      ok('B13 a read answering another subscription\'s copy (newer, past_due): the signed payload is stored (active, its version)', b13.r.status === 200 && !!s13
        && F(s13).status === 'active' && F(s13).version === core.versionOf(b13.data.updated_at) && JSON.stringify(b13.r.paddle) === '["GET /subscriptions/{id} 200"]', { status: b13.r.status, s: s13 && F(s13), paddle: b13.r.paddle });
    });

    /* ==================== C. eligibility ==================== */
    if (runs('C')) await section('C', async () => {
      console.log('\nC. trial eligibility');
      const oc1 = uid(), oc2 = uid(), oc3 = uid();
      const HC = await household({ [oc1]: 'owner', [oc2]: 'owner' });
      const first = await bindNew('C1', HC, oc1, { status: 'trialing', kind: 'bind' });
      ok('C1 the first trial binds with trialOk', first.r.status === 200 && F(await sub(first.id)).trialOk === true);
      const HC2 = await household({ [oc1]: 'owner' });
      const HC3 = await household({ [oc3]: 'owner' });
      for (const [row, hh, payer, customer, why] of [['C1h', HC, oc2, null, 'a household'], ['C1u', HC2, oc1, null, 'a payer'], ['C1c', HC3, oc3, first.customer, 'a customer']]) {
        const later = await bindNew(row, hh, payer, Object.assign({ status: 'trialing', kind: 'bindCancel' }, customer ? { customer } : {}));
        const s = await sub(later.id), p = await proOf(hh);
        ok(row + ' a later trial for ' + why + ' that had a bound subscription: trialOk false, a fresh GET then POST cancel, canceled at Paddle and stored', later.r.status === 200 && !!s
          && F(s).trialOk === false && JSON.stringify(posts(later.r)) === '["POST /subscriptions/{id}/cancel 200"]' && later.r.paddle.length === 3
          && fake.get(later.id).status === 'canceled' && F(s).status === 'canceled' && !('cancelIntent' in F(s)), { status: later.r.status, paddle: later.r.paddle, s: s && F(s) });
        if (row === 'C1h') ok('C1h the household\'s pro is still the first subscription\'s, active', !!p && p.subId === first.id && p.active === true, p);
      }

      const or = uid();
      const HR = await household({ [or]: 'owner' });
      const cA = fake.id('ctm'), cB = fake.id('ctm');
      const tA = await checkout(HR, or, { trial: true, customer: cA, price: PRICE.monthly.trial });
      const tB = await checkout(HR, or, { trial: true, customer: cB, price: PRICE.monthly.trial });
      const sA = fake.put(fake.sub({ status: 'trialing', customer: cA, price: PRICE.monthly.trial, txn: tA, hid: HR.hid }));
      const sB = fake.put(fake.sub({ status: 'trialing', customer: cB, price: PRICE.monthly.trial, txn: tB, hid: HR.hid }));
      let rin = null;
      hooks.beforeCommit = async () => { rin = await inner('subscription.created', fake.created(sB.id)); };
      const r2 = await deliver('C2', 'subscription.created', fake.created(sA.id));
      const dA = await sub(sA.id), dB = await sub(sB.id);
      ok('C2 the second create was bound inside the first one\'s commit (200), and the first answered 200', !!rin && rin.status === 200 && r2.status === 200, { inner: rin && rin.status, outer: r2.status });
      const keep = [dA, dB].filter((d) => d && d.f.trialOk === true);
      ok('C2 two trial checkouts for one household bound together: exactly one keeps trialOk', keep.length === 1, [dA && F(dA).trialOk, dB && F(dB).trialOk]);
      const loser = dA && F(dA).trialOk === false ? sA.id : sB.id;
      ok('C2 the other is cancelled at once', fake.get(loser).status === 'canceled' && F(await sub(loser)).status === 'canceled', fake.get(loser).status);
      const winner = loser === sA.id ? sB.id : sA.id;
      const w0 = await sub(winner);
      const r3 = await deliver('C3', 'subscription.created', fake.created(winner), { kind: 'replay' });
      const w1 = await sub(winner);
      ok('C3 the winner\'s create delivered again: 200, it keeps trialOk, no cancel, Paddle not asked', r3.status === 200 && F(w1).trialOk === true && F(w1).status === 'trialing'
        && fake.get(winner).status === 'trialing' && r3.paddle.length === 0 && UT(w1) === UT(w0), { status: r3.status, paddle: r3.paddle, w: F(w1).trialOk });

      const o4 = uid();
      const H4 = await household({ [o4]: 'owner' });
      const c4 = await bindNew('C4', H4, o4, { status: 'trialing', trial: false, price: PRICE.monthly.noTrial, kind: 'bindCancel' });
      const s4 = await sub(c4.id);
      ok('C4 a no-trial record whose subscription is trialing: trialOk false, cancelled at once', c4.r.status === 200 && F(s4).trialOk === false && fake.get(c4.id).status === 'canceled'
        && F(s4).status === 'canceled' && posts(c4.r).length === 1, { status: c4.r.status, paddle: c4.r.paddle });

      const o5 = uid();
      const H5 = await household({ [o5]: 'owner' });
      const c5 = await bindNew('C5', H5, o5, { status: 'trialing', trial: false, price: PRICE.monthly.noTrial, before: (id) => {
        hooks.beforeCommit = async () => { fake.change(id, { status: 'active', first_billed_at: fake.stamp() }); };
      } });
      const s5 = await sub(c5.id);
      ok('C5 the fresh GET before a cancel finds the trial already active: no POST, intent cleared, stored active', c5.r.status === 200 && posts(c5.r).length === 0
        && c5.r.paddle.length === 2 && !('cancelIntent' in F(s5)) && F(s5).status === 'active' && fake.get(c5.id).status === 'active', { status: c5.r.status, paddle: c5.r.paddle, s: F(s5) });

      /* The read before a cancel, or the cancel's own answer, naming another subscription (a canceled one) is no
         answer at all: the try is counted, the intent kept, 503, and nothing of the other copy is stored. */
      const decoy5 = fake.put(fake.sub({ status: 'canceled' }));
      for (const [row, what, arm, want] of [
        ['C5b', 'the read before the cancel', () => { hooks.beforeCommit = async () => { fake.failNext('GET', /^\/subscriptions\/sub_/, { data: fake.change(decoy5.id, {}) }); }; }, ['GET /subscriptions/{id} 200', 'GET /subscriptions/{id} 200']],
        ['C5c', 'the cancel\'s answer', () => { fake.failNext('POST', /\/cancel$/, { data: fake.change(decoy5.id, {}) }); }, ['GET /subscriptions/{id} 200', 'GET /subscriptions/{id} 200', 'POST /subscriptions/{id}/cancel 200']]]) {
        const o = uid();
        const Hx = await household({ [o]: 'owner' });
        const cx = await bindNew(row, Hx, o, { status: 'trialing', trial: false, price: PRICE.monthly.noTrial, before: arm });
        const sx = await sub(cx.id);
        ok(row + ' ' + what + ' answering another (canceled) subscription: 503, the try counted (tries 1), the intent kept, stored trialing, still trialing at Paddle', cx.r.status === 503
          && JSON.stringify(cx.r.paddle) === JSON.stringify(want) && !!sx && !!F(sx).cancelIntent && F(sx).cancelIntent.tries === 1 && F(sx).status === 'trialing'
          && !F(sx).canceled && fake.get(cx.id).status === 'trialing', { status: cx.r.status, paddle: cx.r.paddle, s: sx && F(sx) });
      }

      /* A call is off the plan when it is not one of the two, or the permission table has no row for it. */
      const onPlan = (c) => (c.method === 'GET' && /^\/subscriptions\/sub_[a-z\d]{26}$/.test(c.path)) || (c.method === 'POST' && /^\/subscriptions\/sub_[a-z\d]{26}\/cancel$/.test(c.path));
      const offPlan = (calls, perm = core.permissionFor) => calls.filter((c) => !onPlan(c) || !perm(c.method, c.path));
      ok('C6 across the run Paddle was asked only GET /subscriptions/{id} and POST .../cancel, each with a permission row, and nothing unexpected (' + fake.calls.length + ' calls)',
        fake.calls.length > 0 && offPlan(fake.calls).length === 0 && fake.unexpected.length === 0, { off: offPlan(fake.calls).slice(0, 3), unexpected: fake.unexpected });
      ok('C6 companion: a planted list call and a planted DELETE are flagged by the same matcher, a GET of one subscription is not', offPlan([{ method: 'GET', path: '/subscriptions' }]).length === 1
        && offPlan([{ method: 'DELETE', path: '/subscriptions/' + c5.id }]).length === 1 && offPlan([{ method: 'GET', path: '/subscriptions/' + c5.id }]).length === 0);
      ok('C6 companion: under a permission table with no row for it, that same GET is flagged', offPlan([{ method: 'GET', path: '/subscriptions/' + c5.id }], () => null).length === 1);
      ok('C6 companion: a request straight into the fake for a path it does not serve lands in unexpected (then removed)', await stageUnexpected());
    });

    /* ==================== D. apply, order, household ==================== */
    if (runs('D')) await section('D', async () => {
      console.log('\nD. later changes, order and the household');
      const o1 = uid();
      const H1 = await household({ [o1]: 'owner' });
      const d1 = await bindNew('D1', H1, o1, { status: 'trialing', kind: 'bind' });
      const end1 = Date.now() + 40 * 86400000;
      fake.change(d1.id, { status: 'active', first_billed_at: fake.stamp(), current_billing_period: { starts_at: fake.at(Date.now()), ends_at: fake.at(end1) }, next_billed_at: fake.at(end1) });
      const older = fake.get(d1.id);
      const r1 = await deliver('D1', 'subscription.updated', older, { kind: 'apply' });
      let s1 = await sub(d1.id), p1 = await proOf(H1);
      ok('D1 a newer update applies: active, paidOnce, the new until; pro follows', r1.status === 200 && F(s1).status === 'active' && F(s1).paidOnce === true && F(s1).until === end1
        && p1.status === 'active' && p1.active === true && p1.until === end1, { s: F(s1), p1 });
      fake.change(d1.id, { scheduled_change: { action: 'cancel', effective_at: fake.at(end1), resume_at: null } });
      const r1b = await deliver('D1', 'subscription.updated', fake.get(d1.id), { kind: 'apply' });
      s1 = await sub(d1.id); p1 = await proOf(H1);
      ok('D1 a cancel scheduled for the period end: ending, still active until then', r1b.status === 200 && F(s1).ending === true && p1.ending === true && p1.active === true, p1);
      const su = UT(s1), hu = UT(await hhDoc(H1));
      const r2 = await deliver('D2', 'subscription.updated', older, { kind: 'replay' });
      ok('D2 an older update after a newer one: 200, Paddle not asked, billingSubs and household updateTimes unchanged', r2.status === 200 && r2.paddle.length === 0
        && UT(await sub(d1.id)) === su && UT(await hhDoc(H1)) === hu, { status: r2.status, paddle: r2.paddle });

      const o3 = uid();
      const H3 = await household({ [o3]: 'owner' }), H3b = await household({ [o3]: 'owner' });
      const d3 = await bindNew('D3', H3, o3, { status: 'active', trial: false, kind: 'bind' });
      const ad0 = await alarm('discount');
      fake.change(d3.id, { discount: { id: BAD_DISCOUNT, starts_at: fake.stamp(), ends_at: null, type: 'percentage' } });
      const r3 = await deliver('D3', 'subscription.updated', fake.get(d3.id), { kind: 'apply' });
      const s3 = await sub(d3.id), p3 = await proOf(H3), ad1 = await alarm('discount');
      ok('D3 a discount not in DISCOUNT_IDS added by a later update: not entitled (discountOk false, pro off), alarm discount', r3.status === 200 && F(s3).discountOk === false
        && p3.active === false && ad1.count === ad0.count + 1, { s: F(s3).discountOk, p3, ad0, ad1 });
      const d3b = await bindNew('D3', H3b, o3, { status: 'active', trial: false, kind: 'bind' });
      fake.change(d3b.id, { discount: { id: OK_DISCOUNT, starts_at: fake.stamp(), ends_at: null, type: 'percentage' } });
      await deliver('D3', 'subscription.updated', fake.get(d3b.id), { kind: 'apply' });
      ok('D3 companion: with no discount, and with a discount DISCOUNT_IDS names, entitled', P(await proOf(H3b)).active === true && F(await sub(d3b.id)).discountOk === true);
      const H3c = await household({ [o3]: 'owner' });
      const d3c = await bindNew('D3c', H3c, o3, { status: 'active', trial: false, kind: 'bind' });
      const pm0 = await alarm('price_mismatch');
      const item = fake.get(d3c.id).items[0];
      fake.change(d3c.id, { items: [Object.assign({}, item, { price: Object.assign({}, item.price, { id: fake.id('pri') }) })] });
      const r3c = await deliver('D3c', 'subscription.updated', fake.get(d3c.id), { kind: 'apply' });
      const s3c = await sub(d3c.id), p3c = await proOf(H3c), pm1 = await alarm('price_mismatch');
      ok('D3c a later update on a price PADDLE_PRICES does not name: not entitled (priceOk false, pro off), alarm price_mismatch once, naming the subscription', r3c.status === 200
        && F(s3c).priceOk === false && P(p3c).active === false && pm1.count === pm0.count + 1 && pm1.lastId === d3c.id, { status: r3c.status, priceOk: F(s3c).priceOk, p3c, pm0, pm1 });

      const o4 = uid();
      const H4 = await household({ [o4]: 'owner' });
      const A = await bindNew('D4', H4, o4, { status: 'active', trial: false, kind: 'bind' });
      const cB = fake.id('ctm');
      const tB = await checkout(H4, o4, { trial: false, customer: cB, price: PRICE.monthly.noTrial });
      const sB = fake.put(fake.sub({ status: 'active', customer: cB, price: PRICE.monthly.noTrial, txn: tB, hid: H4.hid }));
      fake.change(A.id, { status: 'canceled', canceled_at: fake.stamp(), scheduled_change: null, next_billed_at: null });
      let rin = null;
      hooks.beforeCommit = async () => { rin = await inner('subscription.created', fake.created(sB.id)); };
      const r4 = await deliver('D4', 'subscription.updated', fake.get(A.id));
      const p4 = await proOf(H4), sa = await sub(A.id), sbb = await sub(sB.id);
      ok('D4 a paid subscription B bound inside A\'s commit to canceled (200 both)', !!rin && rin.status === 200 && r4.status === 200 && !!sbb, { inner: rin && rin.status, outer: r4.status });
      const proj = (id, d) => ({ id, status: d.status, discountOk: d.discountOk, priceOk: d.priceOk, householdGone: d.householdGone, refundEnded: d.refundEnded, trialOk: d.trialOk,
        paidOnce: d.paidOnce, until: d.until, version: d.version, plan: d.plan, payerUid: d.payerUid, ending: d.ending });
      const want = sa && sbb ? core.project([proj(A.id, F(sa)), proj(sB.id, F(sbb))], p4, Date.now(), core.POLICY).pro : null;
      ok('D4 after the race pro is B\'s and active, equal to project() over both records read back', !!p4 && !!want && p4.subId === sB.id && p4.active === true
        && EIGHT.filter((k) => k !== 'updatedAt').every((k) => p4[k] === want[k]), { p4, want });

      for (const row of ['D5', 'D5b']) {
        const o = uid();
        const H = await household({ [o]: 'owner' });
        const d = await bindNew(row, H, o, { status: 'active', trial: false, kind: 'bind' });
        fake.change(d.id, { next_billed_at: fake.at(Date.now() + 31 * 86400000) });
        if (row === 'D5') await delDoc('households/' + H.hid);
        else hooks.beforeCommit = async () => { await delDoc('households/' + H.hid); };
        const r = await deliver(row, 'subscription.updated', fake.get(d.id));
        const s = await sub(d.id), sc = fake.get(d.id).scheduled_change;
        ok('D5 household deleted ' + (row === 'D5' ? 'before the delivery' : 'inside the commit, after the read') + ': 200, still 404 after (never created), householdGone, cancel at period end',
          r.status === 200 && !(await hhDoc(H)) && F(s).householdGone === true && !!sc && sc.action === 'cancel' && !('cancelIntent' in F(s))
          && JSON.stringify(posts(r)) === '["POST /subscriptions/{id}/cancel 200"]', { status: r.status, gone: F(s).householdGone, sc, paddle: r.paddle, exists: !!(await hhDoc(H)) });
      }

      const o6 = uid();
      const H6 = await household({ [o6]: 'owner' });
      const d6 = await bindNew('D6', H6, o6, { status: 'active', trial: false, kind: 'bind' });
      await delDoc('households/' + H6.hid);
      await putRaw('households/' + H6.hid, { name: S('a new family'), ownerId: S(o6), members: M({ [o6]: 'owner' }) });
      const n6 = await hhDoc(H6);
      fake.change(d6.id, { next_billed_at: fake.at(Date.now() + 31 * 86400000) });
      const r6 = await deliver('D6', 'subscription.updated', fake.get(d6.id));
      const s6 = await sub(d6.id), n6b = await hhDoc(H6);
      ok('D6 household recreated under the same id: 200, the new one gets no pro (updateTime unchanged), householdGone, the cancel runs', n6.createTime !== H6.createTime && r6.status === 200
        && !('pro' in F(n6b)) && UT(n6b) === UT(n6) && F(s6).householdGone === true && posts(r6).length === 1 && fake.get(d6.id).scheduled_change && fake.get(d6.id).scheduled_change.action === 'cancel',
      { status: r6.status, pro: F(n6b).pro, gone: F(s6).householdGone, paddle: r6.paddle });

      const D7 = [['D7a', 'no members field', undefined, true], ['D7b', 'members {}', {}, true], ['D7c', 'members null', null, false], ['D7d', 'a member', 'one', false]];
      for (const [row, what, members, cancels] of D7) {
        const o = uid();
        const H = await household({ [o]: 'owner' });
        const d = await bindNew(row, H, o, { status: 'active', trial: false, kind: 'bind' });
        const fields = Object.assign({}, H.fields, { deleteAfter: I(Date.now() - 1000), pro: (await hhDoc(H)).raw.fields.pro });
        delete fields.members;
        if (members === null) fields.members = { nullValue: null };
        else if (members === 'one') fields.members = M({ [o]: 'owner' });
        else if (members) fields.members = { mapValue: {} };
        await putRaw('households/' + H.hid, fields);
        const hu0 = await alarm('household_unknown');
        fake.change(d.id, { next_billed_at: fake.at(Date.now() + 32 * 86400000) });
        const r = await deliver(row, 'subscription.updated', fake.get(d.id));
        const s = await sub(d.id), p = await proOf(H), hu1 = await alarm('household_unknown');
        const sc = fake.get(d.id).scheduled_change;
        if (cancels) ok(row + ' flagged for deletion with ' + what + ': cancel at the period end', r.status === 200 && posts(r).length === 1 && !!sc && sc.action === 'cancel', { status: r.status, paddle: r.paddle });
        else ok(row + ' flagged for deletion with ' + what + ': no cancel, Pro unchanged (active)' + (members === null ? ', alarm household_unknown' : ''), r.status === 200 && posts(r).length === 0
          && !sc && !!p && p.active === true && !('cancelIntent' in F(s)) && (members === null ? hu1.count === hu0.count + 1 : hu1.count === hu0.count), { status: r.status, paddle: r.paddle, p, hu0, hu1 });
      }

      const o8 = uid();
      const H8 = await household({ [o8]: 'owner' });
      const d8 = await bindNew('D8', H8, o8, { status: 'trialing', trial: false, price: PRICE.monthly.noTrial, before: () => {
        hooks.beforeCommit = async () => { hooks.failFs = { method: 'GET', re: /\/households\//, status: 500 }; };
      } });
      const s8 = await sub(d8.id);
      ok('D8 the household read before a cancel answers 500: 503, no POST, the intent kept', d8.r.status === 503 && posts(d8.r).length === 0 && !!s8 && !!F(s8).cancelIntent
        && fake.get(d8.id).status === 'trialing', { status: d8.r.status, paddle: d8.r.paddle, intent: s8 && F(s8).cancelIntent });
      const r8 = await deliver('D8', 'subscription.created', fake.created(d8.id));
      const s8b = await sub(d8.id);
      ok('D8 the next delivery cancels: 200, a GET then POST cancel, stored canceled', r8.status === 200 && JSON.stringify(r8.paddle) === JSON.stringify(['GET /subscriptions/{id} 200', 'POST /subscriptions/{id}/cancel 200'])
        && F(s8b).status === 'canceled' && !('cancelIntent' in F(s8b)), { status: r8.status, paddle: r8.paddle });

      /* A paid plan whose renewal payment fails: Paddle moves it to past_due and moves its billing period on with it
         (the example in Paddle's own subscription.past_due reference carries a current_billing_period that starts at
         the failed renewal and ends a month later, next_billed_at the same). So Pro stays on through the dunning,
         and the app's 3-day grace never has to carry it. The fake cannot wait a month, so the failed renewal happens
         at the current period's end on its own clock. The companion shows what the row rests on: the same record
         holding the period that just ended gives no Pro. */
      const o10 = uid();
      const H10 = await household({ [o10]: 'owner' });
      const d10 = await bindNew('D10', H10, o10, { status: 'active', trial: false, kind: 'bind' });
      const ended10 = Date.parse(fake.get(d10.id).current_billing_period.ends_at), next10 = ended10 + 30 * 86400000;
      fake.change(d10.id, { status: 'past_due', current_billing_period: { starts_at: fake.at(ended10), ends_at: fake.at(next10) }, next_billed_at: fake.at(next10) });
      const r10 = await deliver('D10', 'subscription.past_due', fake.get(d10.id), { kind: 'apply' });
      const s10 = await sub(d10.id), p10 = await proOf(H10);
      ok('D10 a paid plan goes past_due at its renewal (Paddle\'s period moved on): 200, stored past_due with paidOnce kept, and pro stays on (active, status past_due, until the new period\'s end)',
        r10.status === 200 && !!s10 && F(s10).status === 'past_due' && F(s10).paidOnce === true && F(s10).until === next10 && !!p10 && p10.active === true
        && p10.status === 'past_due' && p10.until === next10 && p10.subId === d10.id, { status: r10.status, s: s10 && F(s10), p10 });
      const old10 = s10 ? core.project([projOf(d10.id, Object.assign({}, F(s10), { until: Date.now() - 3600000 }))], null, Date.now(), core.POLICY).pro : null;
      ok('D10 companion: the same record holding a period that ended an hour ago gives no Pro, so the row rests on Paddle moving the period on', !!old10 && old10.active === false && old10.status === 'past_due', old10);

      const proFault = (docs) => docs.filter((d) => d.fields && d.fields.pro).map((d) => [d.name.split('/').pop(), Object.keys((d.fields.pro.mapValue && d.fields.pro.mapValue.fields) || {}).sort()])
        .filter(([, k]) => JSON.stringify(k) !== JSON.stringify(EIGHT));
      const hhs = await listAll('households');
      const withPro = hhs.filter((d) => d.fields && d.fields.pro).length;
      ok('D9 every household pro (' + withPro + ') holds exactly the eight fields', withPro > 5 && proFault(hhs).length === 0, proFault(hhs).slice(0, 3));
      const staged = 'hhstaged' + RUN;
      await putRaw('households/' + staged, { pro: { mapValue: { fields: { active: B(true), customer: S('ctm_x') } } } });
      const flagged = proFault(await listAll('households')).some(([id]) => id === staged);
      await delDoc('households/' + staged);
      ok('D9 companion: a staged pro with a customer field is flagged by the same matcher', flagged);
    });

    /* ==================== E. refunds and chargebacks ==================== */
    if (runs('E')) await section('E', async () => {
      console.log('\nE. refunds and chargebacks');
      const fresh = async (row) => { const o = uid(); const H = await household({ [o]: 'owner' }); const b = await bindNew(row, H, o, { status: 'active', trial: false, kind: 'bind' }); return { H, id: b.id }; };

      const e1 = await fresh('E1');
      const ar0 = await alarm('refund');
      const adj1 = fake.adjustment({ sub: e1.id });
      const r1 = await deliver('E1', 'adjustment.created', adj1, { kind: 'refund' });
      const s1 = await sub(e1.id), p1 = await proOf(e1.H), ar1 = await alarm('refund');
      ok('E1 an approved full refund on an active subscription: 200, alarm refund, lastAdjustment, refundEnded, pro.active false', r1.status === 200 && ar1.count === ar0.count + 1 && ar1.lastId === adj1.id
        && F(s1).lastAdjustment && F(s1).lastAdjustment.action === 'refund' && F(s1).refundEnded === true && p1.active === false, { status: r1.status, s: F(s1), p1 });
      ok('E1 then a fresh GET and POST cancel immediately: canceled at Paddle and stored, intent cleared, canceled for the refund', JSON.stringify(r1.paddle) === JSON.stringify(['GET /subscriptions/{id} 200', 'POST /subscriptions/{id}/cancel 200'])
        && fake.get(e1.id).status === 'canceled' && F(s1).status === 'canceled' && !('cancelIntent' in F(s1)) && F(s1).canceled && F(s1).canceled.reason === 'refund', { paddle: r1.paddle, s: F(s1) });

      const e2 = await fresh('E2');
      const adjP = fake.adjustment({ sub: e2.id, status: 'pending_approval' });
      const u2 = UT(await sub(e2.id)), h2 = UT(await hhDoc(e2.H));
      const r2 = await deliver('E2', 'adjustment.created', adjP);
      ok('E2 a refund awaiting approval: 200, nothing written, Paddle not asked', r2.status === 200 && r2.paddle.length === 0 && UT(await sub(e2.id)) === u2 && UT(await hhDoc(e2.H)) === h2, { status: r2.status, paddle: r2.paddle });
      const r2b = await deliver('E2', 'adjustment.updated', Object.assign({}, adjP, { status: 'approved', updated_at: fake.stamp() }), { kind: 'refund' });
      const s2 = await sub(e2.id);
      ok('E2 its adjustment.updated, approved, acts as E1: Pro off, cancelled', r2b.status === 200 && F(s2).refundEnded === true && P(await proOf(e2.H)).active === false && fake.get(e2.id).status === 'canceled' && F(s2).status === 'canceled', { status: r2b.status, paddle: r2b.paddle });

      const e3 = await fresh('E3');
      const adj3 = fake.adjustment({ sub: e3.id });
      fake.failNext('POST', /\/cancel$/, { status: 500 });
      const pd0 = await alarm('paddle_down');
      const r3 = await deliver('E3', 'adjustment.created', adj3);
      let s3 = await sub(e3.id);
      const pd1 = await alarm('paddle_down');
      ok('E3 the cancel answers 500: 503, Pro already off, the intent kept with tries 1', r3.status === 503 && P(await proOf(e3.H)).active === false && F(s3).refundEnded === true
        && F(s3).cancelIntent && F(s3).cancelIntent.tries === 1 && fake.get(e3.id).status === 'active', { status: r3.status, s: F(s3) });
      ok('E3 the failed cancel raised paddle_down once, naming the subscription', pd1.count === pd0.count + 1 && pd1.lastId === e3.id, { pd0, pd1 });
      const r3b = await deliver('E3', 'adjustment.created', adj3);
      ok('E3 redelivered at once: Paddle not asked, 503', r3b.status === 503 && r3b.paddle.length === 0, { status: r3b.status, paddle: r3b.paddle });
      await moveBack(e3.id, 120000);
      const r3c = await deliver('E3', 'adjustment.created', adj3);
      s3 = await sub(e3.id);
      ok('E3 with lastTryAt two minutes back, redelivered: one GET, one POST, cancelled, 200', r3c.status === 200 && JSON.stringify(r3c.paddle) === JSON.stringify(['GET /subscriptions/{id} 200', 'POST /subscriptions/{id}/cancel 200'])
        && F(s3).status === 'canceled' && !('cancelIntent' in F(s3)), { status: r3c.status, paddle: r3c.paddle });

      const e4 = await fresh('E4');
      const adj4 = fake.adjustment({ sub: e4.id });
      const a429 = await alarm('paddle_429');
      fake.failNext('POST', /\/cancel$/, { status: 429, retryAfter: 1 });
      const r4 = await deliver('E4', 'adjustment.created', adj4);
      const s4 = await sub(e4.id), a429b = await alarm('paddle_429');
      ok('E4 the cancel answers 429 (Retry-After 1): 503, alarm paddle_429, the intent kept', r4.status === 503 && a429b.count === a429.count + 1 && !!F(s4).cancelIntent && F(s4).cancelIntent.tries === 1, { status: r4.status, a429, a429b });
      await sleep(1300);
      const r4b = await deliver('E4', 'adjustment.created', adj4);
      ok('E4 redelivered after the pause but inside the minute: Paddle not asked, 503', r4b.status === 503 && r4b.paddle.length === 0, { status: r4b.status, paddle: r4b.paddle });
      await restart();

      const e5 = await fresh('E5');
      const adj5 = fake.adjustment({ sub: e5.id });
      const cf0 = await alarm('cancel_fail');
      fake.failNext('POST', /\/cancel$/, { status: 500, times: 3 });
      const seen5 = [];
      for (let i = 0; i < 3; i++) {
        const r = await deliver('E5', 'adjustment.created', adj5);
        seen5.push([r.status, (F(await sub(e5.id)).cancelIntent || {}).tries, (await alarm('cancel_fail')).count - cf0.count]);
        await moveBack(e5.id, 120000);
      }
      ok('E5 three failed tries: 503 each, tries 1, 2, 3, and cancel_fail raised once, at the third', JSON.stringify(seen5) === JSON.stringify([[503, 1, 0], [503, 2, 0], [503, 3, 1]]), seen5);

      const e6 = await fresh('E6');
      fake.change(e6.id, { status: 'canceled', canceled_at: fake.stamp(), scheduled_change: null, next_billed_at: null });
      const r6 = await deliver('E6', 'adjustment.created', fake.adjustment({ sub: e6.id }), { kind: 'refund' });
      const s6 = await sub(e6.id);
      ok('E6 already canceled at Paddle: one GET, no POST, intent cleared, stored canceled, 200', r6.status === 200 && JSON.stringify(r6.paddle) === '["GET /subscriptions/{id} 200"]'
        && !('cancelIntent' in F(s6)) && F(s6).status === 'canceled' && F(s6).refundEnded === true, { status: r6.status, paddle: r6.paddle });

      const u7 = UT(await sub(e1.id)), h7 = UT(await hhDoc(e1.H)), ar7 = await alarm('refund');
      const r7 = await deliver('E7', 'adjustment.created', adj1, { kind: 'replay' });
      ok('E7 a processed adjustment again: 200, Paddle not asked, nothing written', r7.status === 200 && r7.paddle.length === 0 && UT(await sub(e1.id)) === u7
        && UT(await hhDoc(e1.H)) === h7 && (await alarm('refund')).count === ar7.count, { status: r7.status, paddle: r7.paddle });

      const e8 = await fresh('E8');
      const ar8 = await alarm('refund');
      const r8a = await deliver('E8', 'adjustment.created', fake.adjustment({ sub: e8.id, type: 'partial' }));
      const s8 = await sub(e8.id);
      ok('E8 a partial refund: 200, alarm refund, Pro unchanged, no cancel, Paddle not asked', r8a.status === 200 && (await alarm('refund')).count === ar8.count + 1 && P(await proOf(e8.H)).active === true
        && F(s8).refundEnded === false && !('cancelIntent' in F(s8)) && r8a.paddle.length === 0 && F(s8).lastAdjustment.type === 'partial', { status: r8a.status, paddle: r8a.paddle });
      for (const action of ['chargeback', 'chargeback_warning']) {
        const before = await alarm('chargeback');
        const r = await deliver('E8', 'adjustment.created', fake.adjustment({ sub: e8.id, action, type: 'full' }));
        ok('E8 a ' + action + ': 200, alarm chargeback, Pro unchanged, Paddle not asked', r.status === 200 && (await alarm('chargeback')).count === before.count + 1
          && P(await proOf(e8.H)).active === true && r.paddle.length === 0 && F(await sub(e8.id)).lastAdjustment.action === action, { status: r.status, paddle: r.paddle });
      }
      const unbound = fake.id('sub');
      const subsBefore = (await listAll('billingSubs')).length, alarmsBefore = JSON.stringify((await listAll('billingAlarms')).map((d) => [d.name, d.updateTime]));
      const r8n = await deliver('E8', 'adjustment.created', fake.adjustment({ sub: null }));
      const r8u = await deliver('E8', 'adjustment.created', fake.adjustment({ sub: unbound }));
      ok('E8 an adjustment with no subscription, and a full refund for an unbound subscription whose transaction nobody recorded: 200 each, nothing written', r8n.status === 200 && r8u.status === 200 && !(await sub(unbound))
        && (await listAll('billingSubs')).length === subsBefore && JSON.stringify((await listAll('billingAlarms')).map((d) => [d.name, d.updateTime])) === alarmsBefore, { n: r8n.status, u: r8u.status });

      /* A full refund that arrives before its subscription is bound, of a checkout this Worker recorded. */
      const o9 = uid();
      const H9 = await household({ [o9]: 'owner' });
      const c9 = fake.id('ctm');
      const t9 = await checkout(H9, o9, { trial: false, customer: c9, price: PRICE.monthly.noTrial });
      const s9 = fake.put(fake.sub({ status: 'active', customer: c9, price: PRICE.monthly.noTrial, txn: t9, hid: H9.hid }));
      const adj9 = fake.adjustment({ sub: s9.id, txn: t9 });
      const co9 = await getDoc('billingCheckouts/' + t9), hh9 = await hhDoc(H9);
      const r9a = await deliver('E9', 'adjustment.created', adj9);
      ok('E9 an approved full refund before its subscription is bound, of a checkout this Worker recorded: 503, nothing written, Paddle not asked', r9a.status === 503
        && !(await sub(s9.id)) && UT(await getDoc('billingCheckouts/' + t9)) === UT(co9) && UT(await hhDoc(H9)) === UT(hh9) && r9a.paddle.length === 0, { status: r9a.status, paddle: r9a.paddle });
      const r9b = await deliver('E9', 'subscription.created', fake.created(s9.id), { kind: 'bind' });
      const r9c = await deliver('E9', 'adjustment.created', adj9, { kind: 'refund' });
      const s9d = await sub(s9.id);
      ok('E9 once bound, the same refund delivered again ends Pro and cancels: 200', r9b.status === 200 && r9c.status === 200 && !!s9d && F(s9d).refundEnded === true
        && P(await proOf(H9)).active === false && fake.get(s9.id).status === 'canceled', { b: r9b.status, c: r9c.status, s: s9d && F(s9d) });
      /* The same, of a checkout this Worker refused (its payer no longer an owner) and holding no subscription
         record: not this Worker's to wait for, so it is answered 200 and never delivered again. */
      const o9b = uid(), care9b = uid();
      const H9b = await household({ [o9b]: 'owner', [care9b]: 'caregiver' });
      const c9b = fake.id('ctm');
      const t9b = await checkout(H9b, care9b, { trial: false, customer: c9b, price: PRICE.monthly.noTrial, raw: { refused: S('owner') } });
      const s9b = fake.put(fake.sub({ status: 'canceled', customer: c9b, price: PRICE.monthly.noTrial, txn: t9b }));
      const co9b = await getDoc('billingCheckouts/' + t9b), hh9b = await hhDoc(H9b);
      const r9e = await deliver('E9b', 'adjustment.created', fake.adjustment({ sub: s9b.id, txn: t9b }));
      ok('E9b an approved full refund before any subscription record, of a checkout refused for its owner: 200, nothing written, Paddle not asked', r9e.status === 200
        && !(await sub(s9b.id)) && UT(await getDoc('billingCheckouts/' + t9b)) === UT(co9b) && F(co9b).refused === 'owner' && UT(await hhDoc(H9b)) === UT(hh9b) && r9e.paddle.length === 0,
        { status: r9e.status, paddle: r9e.paddle });

      /* A refund while a cancel is scheduled for the period's end leaves that schedule alone; undone, the refund's
         own cancel is due again. */
      const e10 = await fresh('E10');
      fake.change(e10.id, { scheduled_change: { action: 'cancel', effective_at: fake.get(e10.id).current_billing_period.ends_at, resume_at: null } });
      await deliver('E10', 'subscription.updated', fake.get(e10.id), { kind: 'apply' });
      const r10a = await deliver('E10', 'adjustment.created', fake.adjustment({ sub: e10.id }), { kind: 'refund' });
      const s10a = await sub(e10.id);
      ok('E10 a full refund while a cancel is scheduled for the period end: 200, Pro off, no POST, the intent cleared', r10a.status === 200 && F(s10a).refundEnded === true
        && P(await proOf(e10.H)).active === false && posts(r10a).length === 0 && !('cancelIntent' in F(s10a)), { status: r10a.status, paddle: r10a.paddle, s: F(s10a) });
      fake.change(e10.id, {});
      const r10m = await deliver('E10b', 'subscription.updated', fake.get(e10.id), { kind: 'apply' });
      ok('E10b another update while that cancel is still scheduled: 200, one GET (its own read), nothing sent, no intent', r10m.status === 200
        && JSON.stringify(r10m.paddle) === '["GET /subscriptions/{id} 200"]' && !('cancelIntent' in F(await sub(e10.id))), { status: r10m.status, paddle: r10m.paddle });
      fake.change(e10.id, { scheduled_change: null });
      const r10b = await deliver('E10', 'subscription.updated', fake.get(e10.id));
      const s10b = await sub(e10.id);
      ok('E10 the schedule undone at Paddle, its update arrives: the refund\'s cancel is sent at once, canceled at Paddle and stored, 200', r10b.status === 200
        && JSON.stringify(posts(r10b)) === '["POST /subscriptions/{id}/cancel 200"]' && fake.get(e10.id).status === 'canceled' && F(s10b).status === 'canceled'
        && !!F(s10b).canceled && F(s10b).canceled.reason === 'refund' && P(await proOf(e10.H)).active === false, { status: r10b.status, paddle: r10b.paddle, s: F(s10b) });

      /* Paddle refusing the key on a read: its own alarm, and the signed payload still applies. */
      const e11 = await fresh('E11');
      fake.change(e11.id, { next_billed_at: fake.at(Date.now() + 36 * 86400000) });
      const p11 = fake.get(e11.id);
      const pa0 = await alarm('paddle_auth');
      fake.failNext('GET', /^\/subscriptions\/sub_/, { status: 401, code: 'authentication_malformed' });
      const r11 = await deliver('E11', 'subscription.updated', p11);
      const pa1 = await alarm('paddle_auth');
      ok('E11 the read answers 401: alarm paddle_auth once, naming the subscription, and the signed update is applied, 200', r11.status === 200 && pa1.count === pa0.count + 1
        && pa1.lastId === e11.id && F(await sub(e11.id)).version === core.versionOf(p11.updated_at) && JSON.stringify(r11.paddle) === '["GET /subscriptions/{id} 401"]', { status: r11.status, pa0, pa1, paddle: r11.paddle });
    });

    /* ==================== F. the 429 read ==================== */
    if (runs('F')) await section('F', async () => {
      console.log('\nF. a 429 on Paddle\'s read');
      const o = uid(), care = uid();
      const H = await household({ [o]: 'owner', [care]: 'caregiver' });
      const f1 = await bindNew('F', H, o, { status: 'active', trial: false, kind: 'bind' });
      const cF = fake.id('ctm'), cG = fake.id('ctm');
      const H4 = await household({ [o]: 'owner', [care]: 'caregiver' });
      const t4 = await checkout(H4, o, { trial: false, customer: cF, price: PRICE.monthly.noTrial });
      const t4b = await checkout(H4, care, { trial: false, customer: cG, price: PRICE.monthly.noTrial });
      const s4 = fake.put(fake.sub({ status: 'active', customer: cF, price: PRICE.monthly.noTrial, txn: t4, hid: H4.hid }));
      const s4b = fake.put(fake.sub({ status: 'active', customer: cG, price: PRICE.monthly.noTrial, txn: t4b, hid: H4.hid }));
      /* A refund whose cancel failed once (tries 1), its minute already past: redelivered inside the pause below. */
      const H6 = await household({ [o]: 'owner' });
      const f6 = await bindNew('F6', H6, o, { status: 'active', trial: false });
      const adj6 = fake.adjustment({ sub: f6.id });
      fake.failNext('POST', /\/cancel$/, { status: 500 });
      const r6a = await deliver('F6', 'adjustment.created', adj6);
      await moveBack(f6.id, 120000);
      const u6 = UT(await sub(f6.id));
      fake.change(f1.id, { next_billed_at: fake.at(Date.now() + 33 * 86400000) });
      const p1 = fake.get(f1.id);
      const a0 = await alarm('paddle_429');
      fake.failNext('GET', /^\/subscriptions\/sub_/, { status: 429, retryAfter: 4 });
      const t0 = Date.now();
      const r1 = await deliver('F1', 'subscription.updated', p1);
      let s = await sub(f1.id);
      ok('F1 the GET answers 429 (Retry-After 4): the signed update is applied, alarm paddle_429, 200', r1.status === 200 && F(s).version === core.versionOf(p1.updated_at)
        && (await alarm('paddle_429')).count === a0.count + 1 && JSON.stringify(r1.paddle) === '["GET /subscriptions/{id} 429"]', { status: r1.status, paddle: r1.paddle });
      fake.change(f1.id, { next_billed_at: fake.at(Date.now() + 34 * 86400000) });
      const p2 = fake.get(f1.id);
      const r2 = await deliver('F2', 'subscription.updated', p2);
      s = await sub(f1.id);
      ok('F2 a second delivery inside the pause: Paddle not asked, its payload applied', r2.status === 200 && r2.paddle.length === 0 && F(s).version === core.versionOf(p2.updated_at), { status: r2.status, paddle: r2.paddle });
      const u3 = UT(s);
      const r3 = await deliver('F3', 'subscription.updated', p1);
      ok('F3 an older signed payload during the pause: refused by the version rule, updateTime unchanged, 200', r3.status === 200 && UT(await sub(f1.id)) === u3 && r3.paddle.length === 0, { status: r3.status, paddle: r3.paddle });
      const r4 = await deliver('F4', 'subscription.created', fake.created(s4.id));
      const d4 = await sub(s4.id);
      ok('F4 a create during the pause binds from the payload, through the record (Paddle not asked)', r4.status === 200 && !!d4 && F(d4).version === core.versionOf(s4.updated_at)
        && JSON.stringify(F(d4).keys) === JSON.stringify(['h:' + H4.hid, 'u:' + o, 'c:' + cF]) && r4.paddle.length === 0, { status: r4.status, paddle: r4.paddle });
      const p4b = await proOf(H4);
      const r4b = await deliver('F4', 'subscription.created', fake.created(s4b.id));
      const d4b = await sub(s4b.id);
      ok('F4 and through the owner check: a caregiver\'s paid checkout during the pause binds nothing, its record refused and its cancel kept for after the pause (503, not a try), Paddle not asked',
        r4b.status === 503 && !!d4b && F(d4b).refused === 'owner' && !!F(d4b).cancelIntent && F(d4b).cancelIntent.tries === 0 && F(await getDoc('billingCheckouts/' + t4b)).refused === 'owner'
        && r4b.paddle.length === 0 && JSON.stringify(await proOf(H4)) === JSON.stringify(p4b) && !!p4b && p4b.subId === s4.id, { status: r4b.status, paddle: r4b.paddle, s: d4b && F(d4b) });
      const r6 = await deliver('F6', 'adjustment.created', adj6);
      const s6 = await sub(f6.id);
      ok('F6 a pending cancel inside the pause: 503, Paddle not asked, and not counted as a try (tries 1, the record unchanged)', r6a.status === 503 && r6.status === 503
        && r6.paddle.length === 0 && !!F(s6).cancelIntent && F(s6).cancelIntent.tries === 1 && UT(s6) === u6, { first: r6a.status, status: r6.status, paddle: r6.paddle, intent: F(s6).cancelIntent });
      const inPause = Date.now() - t0;
      ok('F the pause rows ran inside the pause (' + inPause + ' ms of 4000)', inPause < 4000, inPause);
      await sleep(Math.max(0, 4300 - (Date.now() - t0)));
      fake.change(f1.id, { next_billed_at: fake.at(Date.now() + 35 * 86400000) });
      const r5 = await deliver('F5', 'subscription.updated', fake.get(f1.id), { kind: 'apply' });
      ok('F5 after the pause the next delivery asks Paddle again', r5.status === 200 && JSON.stringify(r5.paddle) === '["GET /subscriptions/{id} 200"]', { status: r5.status, paddle: r5.paddle });
      await restart();
    });

    /* ==================== R. each precondition alone, and a Firestore error ==================== */
    /* Each race delivers a second event from inside the first one's commit (the outbound's commit hook, then
       w.dispatch), with the household deleted first, so no household write can stand in for the guard under test. */
    if (runs('R')) await section('R', async () => {
      console.log('\nR. each precondition alone, forced inside a commit, and a Firestore error answered 503');
      const plainSub = (hh, txn, customer) => fake.put(fake.sub({ status: 'active', customer, price: PRICE.monthly.noTrial, txn, hid: hh.hid }));
      const ofTxn = async (t) => (await listAll('billingSubs')).filter((d) => d.fields.txn && d.fields.txn.stringValue === t).map((d) => d.name.split('/').pop());
      const saidOutcome = (r, outcome) => r.logs.some((l) => l.split(' ')[2] === outcome);

      {   /* R1: the checkout record's updateTime on the bind */
        const o = uid(), cu = fake.id('ctm');
        const hh = await household({ [o]: 'owner' });
        const t = await checkout(hh, o, { trial: false, customer: cu, price: PRICE.monthly.noTrial });
        await delDoc('households/' + hh.hid);
        const X = plainSub(hh, t, cu), Y = plainSub(hh, t, cu);
        const rb0 = await alarm('rebind');
        let rin = null;
        hooks.beforeCommit = async () => { rin = await inner('subscription.created', fake.created(Y.id)); };
        const r = await deliver('R1', 'subscription.created', fake.created(X.id));
        const co = await getDoc('billingCheckouts/' + t), rb1 = await alarm('rebind'), bound = await ofTxn(t);
        ok('R1 a second subscription bound to the same checkout inside the first one\'s commit: one billingSubs for the checkout (the second\'s), its boundSub kept, the first answers 200 rebind',
          !!rin && rin.status === 200 && r.status === 200 && JSON.stringify(bound) === JSON.stringify([Y.id]) && F(co).boundSub === Y.id && rb1.count === rb0.count + 1 && saidOutcome(r, 'rebind'),
          { inner: rin && rin.status, outer: r.status, bound, boundSub: F(co).boundSub, logs: r.logs });
      }

      {   /* R2: the checkout record's updateTime on an owner refusal */
        const o = uid(), care = uid(), cu = fake.id('ctm');
        const hh = await household({ [o]: 'owner', [care]: 'caregiver' });
        const t = await checkout(hh, care, { trial: false, customer: cu, price: PRICE.monthly.noTrial });
        const X = plainSub(hh, t, cu), Y = plainSub(hh, t, cu);
        let rin = null;
        hooks.beforeCommit = async () => {
          await fsReq('PATCH', '/households/' + hh.hid + '?updateMask.fieldPaths=members.' + care, { fields: { members: M({ [care]: 'owner' }) } });
          rin = await inner('subscription.created', fake.created(Y.id));
        };
        const r = await deliver('R2', 'subscription.created', fake.created(X.id));
        const co = await getDoc('billingCheckouts/' + t);
        ok('R2 the checkout bound inside an owner refusal\'s commit (its payer an owner again by then): the refusal does not land over it, boundSub the second\'s and no refused field, 200',
          !!rin && rin.status === 200 && r.status === 200 && F(co).boundSub === Y.id && !('refused' in F(co)) && !(await sub(X.id)) && !!(await sub(Y.id)), { inner: rin && rin.status, outer: r.status, co: F(co) });
      }

      {   /* R3: exists:false on the new billingSubs (and the retry reading it first) */
        const o = uid(), cu = fake.id('ctm');
        const hh = await household({ [o]: 'owner' });
        const t1 = await checkout(hh, o, { trial: false, customer: cu, price: PRICE.monthly.noTrial });
        const t2 = await checkout(hh, o, { trial: false, customer: cu, price: PRICE.monthly.noTrial });
        await delDoc('households/' + hh.hid);
        const X = plainSub(hh, t1, cu);
        const rb0 = await alarm('rebind');
        let rin = null;
        hooks.beforeCommit = async () => { rin = await inner('subscription.created', Object.assign(fake.created(X.id), { transaction_id: t2 })); };
        const r = await deliver('R3', 'subscription.created', fake.created(X.id));
        const sx = await sub(X.id), c1 = await getDoc('billingCheckouts/' + t1), rb1 = await alarm('rebind');
        ok('R3 one subscription created under a second checkout inside its first create\'s commit: its record is the second\'s and is never overwritten, the first checkout stays unbound, the first answers 200 rebind',
          !!rin && rin.status === 200 && r.status === 200 && !!sx && F(sx).txn === t2 && !('boundSub' in F(c1)) && rb1.count === rb0.count + 1 && saidOutcome(r, 'rebind'),
          { inner: rin && rin.status, outer: r.status, txn: sx && F(sx).txn, c1: F(c1), logs: r.logs });
      }

      {   /* R4: the same create inside its own bind's commit */
        const o = uid(), cu = fake.id('ctm');
        const hh = await household({ [o]: 'owner' });
        const t = await checkout(hh, o, { trial: false, customer: cu, price: PRICE.monthly.noTrial });
        await delDoc('households/' + hh.hid);
        const X = plainSub(hh, t, cu);
        let rin = null;
        hooks.beforeCommit = async () => { rin = await inner('subscription.created', fake.created(X.id)); };
        const r = await deliver('R4', 'subscription.created', fake.created(X.id));
        const bound = await ofTxn(t);
        ok('R4 the same create delivered again inside its own bind\'s commit: one billingSubs, and the first reads it after its lost race and ends as a repeat (200 same)',
          !!rin && rin.status === 200 && r.status === 200 && saidOutcome(r, 'same') && JSON.stringify(bound) === JSON.stringify([X.id]), { inner: rin && rin.status, outer: r.status, bound, logs: r.logs });
      }

      /* A bound subscription whose household is then deleted. */
      const boundGone = async (row) => {
        const o = uid();
        const hh = await household({ [o]: 'owner' });
        const b = await bindNew(row, hh, o, { status: 'active', trial: false });
        await delDoc('households/' + hh.hid);
        fake.change(b.id, { next_billed_at: fake.at(Date.now() + 37 * 86400000) });
        return { hh, id: b.id, upd: fake.get(b.id) };
      };
      const chargeback = (id) => fake.adjustment({ sub: id, action: 'chargeback', type: 'full' });

      {   /* R5: billingSubs' updateTime on an apply */
        const g = await boundGone('R5');
        let rin = null;
        hooks.beforeCommit = async () => { rin = await inner('adjustment.created', fake.adjustment({ sub: g.id })); };
        const r = await deliver('R5', 'subscription.updated', g.upd);
        const s = await sub(g.id);
        ok('R5 a full refund landing inside an update\'s commit: the refund survives (refundEnded, canceled for the refund), 200 each', !!rin && rin.status === 200 && r.status === 200
          && F(s).refundEnded === true && F(s).status === 'canceled' && !!F(s).canceled && F(s).canceled.reason === 'refund', { inner: rin && rin.status, outer: r.status, s: F(s) });
      }

      {   /* R6: billingSubs' updateTime on an adjustment */
        const g = await boundGone('R6');
        let rin = null;
        hooks.beforeCommit = async () => { rin = await inner('subscription.updated', g.upd); };
        const r = await deliver('R6', 'adjustment.created', chargeback(g.id));
        const s = await sub(g.id);
        ok('R6 an update landing inside a chargeback\'s commit: both survive, the chargeback recorded and the update\'s deletion cancel scheduled, 200 each', !!rin && rin.status === 200
          && r.status === 200 && !!F(s).lastAdjustment && F(s).lastAdjustment.action === 'chargeback' && !!F(s).canceled && F(s).canceled.reason === 'deletion' && F(s).ending === true,
        { inner: rin && rin.status, outer: r.status, s: F(s) });
      }

      {   /* R7: billingSubs' updateTime on a landed cancel's write */
        const g = await boundGone('R7');
        let rin = null;
        onSecondCommit(async () => { rin = await inner('adjustment.created', chargeback(g.id)); });
        const r = await deliver('R7', 'adjustment.created', fake.adjustment({ sub: g.id }));
        const s = await sub(g.id);
        ok('R7 a chargeback landing inside a refund cancel\'s last commit: the chargeback survives, Pro ended by the refund, canceled at Paddle and stored, no intent left, 200 each',
          !!rin && rin.status === 200 && r.status === 200 && !!F(s).lastAdjustment && F(s).lastAdjustment.action === 'chargeback' && F(s).refundEnded === true && F(s).status === 'canceled'
          && !('cancelIntent' in F(s)) && fake.get(g.id).status === 'canceled', { inner: rin && rin.status, outer: r.status, s: F(s) });
      }

      {   /* R8: billingSubs' updateTime on a failed try's write, and the try counted after a lost race */
        const g = await boundGone('R8');
        let rin = null;
        fake.failNext('POST', /\/cancel$/, { status: 500, times: 2 });
        onSecondCommit(async () => { rin = await inner('subscription.updated', g.upd); });
        const r = await deliver('R8', 'adjustment.created', fake.adjustment({ sub: g.id }));
        const s = await sub(g.id);
        ok('R8 an update landing inside a failed cancel\'s write, its own cancel failing too: both tries counted (tries 2), the update kept, 503 each', !!rin && rin.status === 503
          && r.status === 503 && !!F(s).cancelIntent && F(s).cancelIntent.tries === 2 && F(s).version === core.versionOf(g.upd.updated_at) && F(s).refundEnded === true,
        { inner: rin && rin.status, outer: r.status, s: F(s) });
      }

      {   /* R9: a Firestore error is 503, and nothing is written */
        const o = uid();
        const hh = await household({ [o]: 'owner' });
        const h0 = await hhDoc(hh);
        const b = await bindNew('R9a', hh, o, { status: 'active', trial: false, before: () => { hooks.failFs = { method: 'POST', re: /:commit$/, status: 500 }; } });
        const co = await getDoc('billingCheckouts/' + b.txn);
        ok('R9a Firestore answers 500 to a bind\'s commit: 503, nothing written (no billingSubs, the record still pending, the household unchanged)', b.r.status === 503 && !(await sub(b.id))
          && Number.isFinite(F(co).pendingAt) && !('boundSub' in F(co)) && UT(await hhDoc(hh)) === UT(h0), { status: b.r.status, co: F(co) });
        const r2 = await deliver('R9a', 'subscription.created', b.data, { kind: 'bind' });
        ok('R9a delivered again, it binds: 200', r2.status === 200 && !!(await sub(b.id)) && F(await getDoc('billingCheckouts/' + b.txn)).boundSub === b.id, { status: r2.status });
        fake.change(b.id, { next_billed_at: fake.at(Date.now() + 38 * 86400000) });
        const upd = fake.get(b.id);
        const s0 = await sub(b.id), h1 = await hhDoc(hh);
        hooks.failFs = { method: 'GET', re: /\/billingSubs\//, status: 500 };
        const r3 = await deliver('R9b', 'subscription.updated', upd);
        ok('R9b Firestore answers 500 to an update\'s billingSubs read: 503, nothing written, Paddle not asked', r3.status === 503 && UT(await sub(b.id)) === UT(s0)
          && UT(await hhDoc(hh)) === UT(h1) && r3.paddle.length === 0, { status: r3.status, paddle: r3.paddle });
        const r4 = await deliver('R9b', 'subscription.updated', upd, { kind: 'apply' });
        ok('R9b delivered again, it applies: 200, the update stored', r4.status === 200 && F(await sub(b.id)).version === core.versionOf(upd.updated_at), { status: r4.status });
      }

      {   /* R10: exists:true on the payer's users doc, alone (her account deleted between its masked read and the commit) */
        const o = uid(), care = uid();
        const hh = await household({ [o]: 'owner', [care]: 'caregiver' });
        await putRaw('users/' + care, { householdId: S(hh.hid) });
        const b = await bindNew('R10', hh, care, { status: 'active', trial: false, before: () => { onSecondCommit(async () => { await delDoc('users/' + care); }); } });
        const s = await sub(b.id), lg = await getDoc('billingLog/owner_lost_charged_' + b.id), u = await getDoc('users/' + care), at = fake.get(b.id), sc = at && at.scheduled_change;
        ok('R10 her users doc deleted inside the commit that writes her line: no users doc is made; the retry finds the cancel already scheduled, sends nothing more and clears the record with the log row, 200',
          b.r.status === 200 && !u && JSON.stringify(b.r.paddle) === JSON.stringify(['GET /subscriptions/{id} 200', 'POST /subscriptions/{id}/cancel 200', 'GET /subscriptions/{id} 200'])
          && !!sc && sc.action === 'cancel' && !!s && F(s).refused === 'owner' && !('cancelIntent' in F(s)) && F(s).ending === true && !!lg && F(lg).effectiveAt === Date.parse(sc.effective_at),
          { status: b.r.status, paddle: b.r.paddle, u: u && F(u), s: s && F(s), lg: lg && F(lg) });
      }

      /* Another writer, the family itself: before each commit of one delivery after the first `skip`, it renames its
         household, so that commit's household precondition fails. Re-armed on every commit; each act tries 4 times. */
      const loseEvery = (hh, skip) => {
        const st = { commits: 0, lost: 0 };
        const h = async () => {
          hooks.beforeCommit = h;
          st.commits++;
          if (st.commits <= skip) return;
          st.lost++;
          await fsReq('PATCH', '/households/' + hh.hid + '?updateMask.fieldPaths=name', { fields: { name: S('renamed ' + st.lost) } });
        };
        hooks.beforeCommit = h;
        return st;
      };
      const boundLive = async (row) => {
        const o = uid();
        const hh = await household({ [o]: 'owner' });
        const b = await bindNew(row, hh, o, { status: 'active', trial: false });
        return { hh, id: b.id };
      };

      {   /* R11a: a bind whose every commit loses */
        const o = uid();
        const hh = await household({ [o]: 'owner' });
        const h0 = await hhDoc(hh);
        let st = null;
        const b = await bindNew('R11a', hh, o, { status: 'active', trial: false, before: () => { st = loseEvery(hh, 0); } });
        hooks.beforeCommit = null;
        const co = await getDoc('billingCheckouts/' + b.txn), h1 = await hhDoc(hh);
        ok('R11a a bind whose every commit loses to another writer (the family renaming its household): 503 after exactly 4 commits, no billingSubs, the record still pending, the last rename kept and no pro',
          b.r.status === 503 && !!st && st.commits === 4 && !(await sub(b.id)) && Number.isFinite(F(co).pendingAt) && !('boundSub' in F(co))
          && F(h1).name === 'renamed 4' && !('pro' in F(h1)) && JSON.stringify(F(h1).members) === JSON.stringify(F(h0).members), { status: b.r.status, st, co: F(co), name: F(h1).name });
      }

      {   /* R11b: an update whose every commit loses */
        const g = await boundLive('R11b');
        fake.change(g.id, { next_billed_at: fake.at(Date.now() + 39 * 86400000) });
        const upd = fake.get(g.id), s0 = await sub(g.id), p0 = await proOf(g.hh);
        const st = loseEvery(g.hh, 0);
        const r = await deliver('R11b', 'subscription.updated', upd);
        hooks.beforeCommit = null;
        const s1 = await sub(g.id), h1 = await hhDoc(g.hh);
        ok('R11b an update whose every commit loses to another writer: 503 after exactly 4 commits, billingSubs unchanged (its updateTime and version), the household\'s pro unchanged and the last rename kept',
          r.status === 503 && st.commits === 4 && !!s0 && UT(s1) === UT(s0) && F(s1).version === F(s0).version && !!p0 && JSON.stringify(F(h1).pro) === JSON.stringify(p0) && F(h1).name === 'renamed 4',
          { status: r.status, st, name: F(h1).name });
      }

      {   /* R11c: an adjustment whose every commit loses */
        const g = await boundLive('R11c');
        const s0 = await sub(g.id), p0 = await proOf(g.hh), cb0 = await alarm('chargeback');
        const st = loseEvery(g.hh, 0);
        const r = await deliver('R11c', 'adjustment.created', chargeback(g.id));
        hooks.beforeCommit = null;
        const s1 = await sub(g.id), h1 = await hhDoc(g.hh), cb1 = await alarm('chargeback');
        ok('R11c a chargeback whose every commit loses to another writer: 503 after exactly 4 commits, nothing of it stored (no lastAdjustment, the chargeback alarm not counted), the household\'s pro unchanged and the last rename kept',
          r.status === 503 && st.commits === 4 && !!s0 && UT(s1) === UT(s0) && !('lastAdjustment' in F(s1)) && cb1.count === cb0.count && !!p0 && JSON.stringify(F(h1).pro) === JSON.stringify(p0)
          && F(h1).name === 'renamed 4', { status: r.status, st, cb0, cb1, name: F(h1).name });
      }

      {   /* R11d: a landed cancel whose every write after it loses */
        const g = await boundLive('R11d');
        const st = loseEvery(g.hh, 1);
        const r = await deliver('R11d', 'adjustment.created', fake.adjustment({ sub: g.id }));
        hooks.beforeCommit = null;
        const s1 = await sub(g.id), h1 = await hhDoc(g.hh);
        ok('R11d a full refund whose cancel lands but whose every write after it loses to another writer: 503 after the refund\'s own commit and exactly 4 more, one POST (canceled at Paddle), Pro already off, the intent kept for the redelivery, the last rename kept',
          r.status === 503 && st.commits === 5 && posts(r).length === 1 && fake.get(g.id).status === 'canceled' && F(s1).refundEnded === true && !!F(s1).cancelIntent
          && !!F(h1).pro && F(h1).pro.active === false && F(h1).name === 'renamed 4', { status: r.status, st, paddle: r.paddle, s: F(s1), name: F(h1).name });
      }

      {   /* R11e: a failed try whose every write loses */
        const g = await boundLive('R11e');
        const decoy = fake.put(fake.sub({ status: 'canceled' }));
        fake.failNext('POST', /\/cancel$/, { data: fake.change(decoy.id, {}) });
        const st = loseEvery(g.hh, 1);
        const r = await deliver('R11e', 'adjustment.created', fake.adjustment({ sub: g.id }));
        hooks.beforeCommit = null;
        const s1 = await sub(g.id), h1 = await hhDoc(g.hh);
        ok('R11e a full refund whose cancel does not land (its answer names another subscription) and whose every try write loses to another writer: 503 after the refund\'s own commit and exactly 4 more, the try not counted (tries 0), still active at Paddle, the last rename kept',
          r.status === 503 && st.commits === 5 && posts(r).length === 1 && fake.get(g.id).status === 'active' && !!F(s1).cancelIntent && F(s1).cancelIntent.tries === 0
          && F(h1).name === 'renamed 4', { status: r.status, st, paddle: r.paddle, s: F(s1), name: F(h1).name });
      }
    });

    /* ==================== G. leaks ==================== */
    if (runs('G')) await section('G', async () => {
      console.log('\nG. nothing of Paddle\'s links, custom data or an email is kept or logged');
      const finds = (texts) => { const out = []; for (const [where, t] of texts) for (const z of fake.sentinels) if (String(t).includes(z)) out.push(where); return out; };
      const corpus = async () => {
        const docs = [];
        for (const c of ['billingSubs', 'billingCheckouts', 'billingAlarms', 'billingLog', 'users', 'households']) for (const d of await listAll(c)) docs.push([c + '/' + d.name.split('/').pop(), JSON.stringify(d.fields || {})]);
        return docs.concat(w.logs.map((l, i) => ['log ' + i, l]), all.map((a) => ['answer ' + a.row, a.text]), writeBodies.map((b, i) => ['commit ' + i, b]));
      };
      const c0 = await corpus();
      const subsN = c0.filter(([k, t]) => k.startsWith('billingSubs/') && /"txn":/.test(t)).length;
      ok('G1 no sentinel (management links, custom_data, an email) in any of ' + c0.length + ' documents, log lines, answers or commit bodies (' + subsN + ' billingSubs)', subsN > 0 && finds(c0).length === 0, finds(c0).slice(0, 5));
      await putRaw('billingSubs/stagedleak' + RUN, { note: S('x ' + fake.sentinels[0]) });
      const staged = finds(await corpus());
      await delDoc('billingSubs/stagedleak' + RUN);
      ok('G1 companion: a staged document holding the sentinel is found by the same matcher, then removed', staged.includes('billingSubs/stagedleak' + RUN) && !(await getDoc('billingSubs/stagedleak' + RUN)), staged);
      const off = offVocab(w.logs);
      ok('G2 every line workerd logged (' + w.logs.length + ') is in the webhook\'s fixed vocabulary', w.logs.length > 0 && w.logs.some((l) => /^paddle_webhook /.test(l)) && off.length === 0, off.slice(0, 4));
      ok('G2 companion: a staged line with a URL, and one with a body, are flagged', offVocab(['paddle_webhook subscription.updated applied https://x.example/p']).length === 1
        && offVocab(['paddle_webhook body {"a":1}']).length === 1 && offVocab(['paddle_webhook - bad_sig']).length === 0);
    });

    /* ==================== Z. the whole run ==================== */
    if (runs('Z')) await section('Z', async () => {
      console.log('\nZ. the whole run');
      ok('Z1 nothing was refused by the outbound (the live Paddle host was never asked), and the fake saw nothing unexpected', w.refused.length === 0 && fake.unexpected.length === 0, { refused: w.refused, unexpected: fake.unexpected });
      ok('Z1 companion: a request straight into the fake for a path it does not serve lands in unexpected (then removed)', await stageUnexpected());
      /* The Paddle host given no handler for one delivery: the Worker's read of it is refused and recorded. */
      const paddleHost = outbound['sandbox-api.paddle.com'], n0 = w.refused.length;
      let refusedNow = [];
      delete outbound['sandbox-api.paddle.com'];
      try {
        const oz = uid();
        await bindNew('Z1', await household({ [oz]: 'owner' }), oz, { status: 'active', trial: false });
        refusedNow = w.refused.slice(n0);
      } finally { outbound['sandbox-api.paddle.com'] = paddleHost; w.refused.splice(n0); }
      ok('Z1 companion: with the Paddle host given no handler, the Worker\'s read of it is refused and recorded by the outbound (then removed)',
        refusedNow.length === 1 && /^GET https:\/\/sandbox-api\.paddle\.com\/subscriptions\/sub_[a-z\d]{26}$/.test(refusedNow[0]), refusedNow);
      ok('Z2 no socket beyond loopback was tried', sockets.length === 0, sockets);
      const staged = await new Promise((res) => {
        const s = net.connect(9, '192.0.2.1');
        const done = (how) => { clearTimeout(t); s.destroy(); res(how); };
        const t = setTimeout(() => done('no answer'), 3000);
        s.once('error', (e) => done(e.code || e.message));
        s.once('connect', () => done('connected'));
      });
      const seen = sockets.indexOf('192.0.2.1');
      ok('Z2 companion: a socket staged to 192.0.2.1 is refused and seen by the guard', seen !== -1 && staged === 'ECONNREFUSED', { staged, sockets });
      if (seen !== -1) sockets.splice(seen, 1);
      ok('Z3 one token request per isolate start (' + epochs.map((e) => e.tokens + '/' + e.fs).join(', ') + ' tokens/Firestore requests), every Firestore request under an issued token',
        epochs.some((e) => e.fs > 0) && epochs.every((e) => e.tokens === (e.fs > 0 ? 1 : 0) && e.badAuth === 0), epochs);
      const faults = all.map((a) => [a.row + ' (' + a.status + ')', (() => {
        const out = [];
        for (const [k, v] of Object.entries(TABLE)) if (a.headers[k] !== v) out.push(k);
        if (a.headers['content-security-policy'] !== policy['Content-Security-Policy']) out.push('content-security-policy');
        if (a.headers['reporting-endpoints'] !== policy['Reporting-Endpoints']) out.push('reporting-endpoints');
        for (const k of Object.keys(a.headers)) if (k === 'content-security-policy-report-only' || k.startsWith('access-control-')) out.push(k);
        return out;
      })()]).filter((x) => x[1].length);
      ok('Z4 every answer (' + all.length + ', ' + [...new Set(all.map((a) => a.status))].sort().join(', ') + ') carries the header table and this tree\'s strict policy', all.length > 0 && faults.length === 0, faults.slice(0, 4));
      const label = (s) => {
        const m = /^(\w+) (https:\/\/[^/]+)(\/\S*)$/.exec(s);
        if (!m) return s;
        if (m[2] === 'https://oauth2.googleapis.com') return 'token';
        if (m[2] === 'https://sandbox-api.paddle.com') return 'paddle ' + m[1] + (m[3].endsWith('/cancel') ? ' cancel' : '');
        if (m[3].endsWith(':runQuery')) return 'runQuery';
        if (m[3].endsWith(':commit')) return 'commit';
        const c = /\/documents\/([A-Za-z]+)\//.exec(m[3]);
        return c ? c[1] : s;
      };
      const CEIL = { replay: 2, unbound: 4, bind: 8, bindCancel: 14, apply: 6, refund: 13 };
      const over = all.filter((a) => a.kind && CEIL[a.kind] !== undefined && (a.subrequests.length > CEIL[a.kind] || (a.kind === 'replay' && a.paddle.length > 0)))
        .map((a) => a.row + ' ' + a.kind + ' ' + a.subrequests.length + ' > ' + CEIL[a.kind] + ': ' + a.subrequests.map(label).join(', '));
      const kinds = Object.keys(CEIL).map((k) => k + ' ' + all.filter((a) => a.kind === k).length + ' (max ' + Math.max(0, ...all.filter((a) => a.kind === k).map((a) => a.subrequests.length)) + ')');
      ok('Z5 subrequests per delivery inside their ceilings: replay 2 and no Paddle call, unbound 4, bind 8, bind with a cancel 14, apply 6, refund with its cancel 13 [' + kinds.join('; ') + ']',
        all.some((a) => a.kind) && over.length === 0, over.slice(0, 4));
      if (b1) {
        const seq = b1.r.subrequests.map(label);
        const want = ['billingSubs', 'billingCheckouts', 'households', 'paddle GET', 'runQuery', 'runQuery', 'commit'];
        ok('Z5 a plain bind is exactly billingSubs, billingCheckouts, household, Paddle GET, runQuery, runQuery, commit (a token first in an isolate)',
          JSON.stringify(seq) === JSON.stringify(want) || JSON.stringify(seq) === JSON.stringify(['token'].concat(want)), seq);
      }
      const routeHits = ADDED.filter((f) => fs.existsSync(path.join(ROOT, f)) && ROUTE.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
      ok('Z6 no checkout or portal route string in the four files PR2 adds', ADDED.every((f) => fs.existsSync(path.join(ROOT, f))) && routeHits.length === 0, routeHits);
      const planted = 'const u = base + "' + '/' + 'checkout' + '";';
      ok('Z6 companion: a planted one, built by concatenation, is flagged by the same matcher', ROUTE.test(planted) && !ROUTE.test('POST /customers/x/portal-sessions'));
      const n1 = await getDoc('households/' + NEIGHBOUR.hid);
      const proHomes = (await listAll('households')).filter((d) => d.name.split('/').pop() !== NEIGHBOUR.hid && d.fields && d.fields.pro && d.fields.pro.mapValue
        && d.fields.pro.mapValue.fields && d.fields.pro.mapValue.fields.subId).length;
      ok('Z7 the neighbour household every bound subscription\'s custom_data names is exactly as seeded (its document and updateTime), while the run wrote pro to ' + proHomes + ' other households',
        !!n1 && !!neighbour0 && UT(n1) === UT(neighbour0) && JSON.stringify(n1.raw.fields) === JSON.stringify(neighbour0.raw.fields) && !('pro' in n1.f) && proHomes > 0,
        { fields: n1 && Object.keys(n1.f), same: !!n1 && UT(n1) === UT(neighbour0), proHomes });
    });
  } catch (e) { ok('the run finished', false, (e && e.stack) || String(e)); } finally { if (w) await w.stop(); }

  /* ==================== --self-test: each break must turn its rows red ==================== */
  if (SELF && !fail && !process.env.PADDLE_WEBHOOK_FROM) {
    const port = w ? w.port : 0;
    console.log('\nself-test: ' + MUTANTS.length + ' breaks, each in a temp copy of the Worker\'s modules (same port, ' + port + ')');
    const graph = helper.modulesOf(path.join(ROOT, 'workers'), helper.ENTRY);
    const copy = (edits, file) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-paddle-emu-mut-'));
      for (const [name, m] of Object.entries(graph)) { fs.mkdirSync(path.dirname(path.join(dir, 'workers', name)), { recursive: true }); fs.writeFileSync(path.join(dir, 'workers', name), m.contents); }
      fs.copyFileSync(path.join(ROOT, 'workers', 'pro-billing/wrangler.toml'), path.join(dir, 'workers', 'pro-billing/wrangler.toml'));
      if (file) {
        const at = path.join(dir, 'workers', file);
        let text = fs.readFileSync(at, 'utf8');
        for (const [from, to] of edits) {
          const n = text.split(from).length - 1;
          if (n !== 1) { fs.rmSync(dir, { recursive: true, force: true }); return { missing: from, n }; }
          text = text.replace(from, () => to);
        }
        fs.writeFileSync(at, text);
      }
      return { dir };
    };
    const child = (dir, only) => {
      const env = Object.assign(cleanEnv(), { PADDLE_WEBHOOK_FROM: dir, PADDLE_WEBHOOK_ONLY: only, WEB_PORT: String(port) });
      const r = spawnSync(process.execPath, [__filename], { env, encoding: 'utf8', timeout: 240000 });
      const out = (r.stdout || '') + (r.stderr || '');
      return { status: r.status, out, fails: out.split('\n').filter((l) => /^\s+FAIL /.test(l)) };
    };
    const t0 = Date.now();
    const base = copy([], null);
    await fetch('http://' + FSE + '/emulator/v1/projects/' + PROJECT + '/databases/(default)/documents', { method: 'DELETE' });
    const control = child(base.dir, 'B,Z');
    fs.rmSync(base.dir, { recursive: true, force: true });
    ok('self-test: an unaltered copy of the module graph (' + Object.keys(graph).length + ' modules) passes sections B and Z', control.status === 0, { exit: control.status, fails: control.fails.slice(0, 3), tail: control.out.slice(-300) });
    /* Its companion: an inert edit (a comment) in the same kind of copy leaves the same section green, so a red
       below is the break's and not the copying's. */
    const inert = copy([["/* The webhook's entry: { outcome, id }. A StoreError is 'busy'. */", '/* an inert comment */']], 'pro-billing/billing-store.js');
    let quiet = { status: null, fails: ['the inert edit did not apply'] };
    if (inert.dir) {
      await fetch('http://' + FSE + '/emulator/v1/projects/' + PROJECT + '/databases/(default)/documents', { method: 'DELETE' });
      quiet = child(inert.dir, 'B');
      fs.rmSync(inert.dir, { recursive: true, force: true });
    }
    ok('self-test companion: an inert edit (a comment) in the same copy leaves section B green', quiet.status === 0 && quiet.fails.length === 0, { exit: quiet.status, fails: quiet.fails.slice(0, 3) });
    const pick = (process.env.PADDLE_WEBHOOK_MUT || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (pick.length) console.log('  (PADDLE_WEBHOOK_MUT: only ' + pick.join(', ') + ' of ' + MUTANTS.length + ' breaks)');
    if (control.status === 0) {
      for (const [id, what, file, edits, only, rows] of MUTANTS.filter((m) => !pick.length || pick.includes(m[0]))) {
        const c = copy(edits, file);
        if (c.missing) { ok(id + ' the break "' + what + '" applies once to ' + file, false, { from: c.missing.slice(0, 120), found: c.n }); continue; }
        await fetch('http://' + FSE + '/emulator/v1/projects/' + PROJECT + '/databases/(default)/documents', { method: 'DELETE' });
        const r = child(c.dir, only);
        fs.rmSync(c.dir, { recursive: true, force: true });
        const red = rows.filter((row) => r.fails.some((l) => new RegExp('^\\s+FAIL ' + row + ' ').test(l)));
        ok(id + ' ' + what + ': red on ' + rows.join(', '), r.status === 1 && red.length === rows.length, { exit: r.status, red, fails: r.fails.map((l) => l.trim().slice(0, 100)).slice(0, 4) });
      }
    }
    console.log('  (self-test took ' + Math.round((Date.now() - t0) / 1000) + ' s)');
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed (' + Math.round((Date.now() - STARTED) / 1000) + ' s)');
  console.log(fail ? 'PADDLE-WEBHOOK-EMU: FAIL' : 'PADDLE-WEBHOOK-EMU: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('  FAIL threw ' + (e && e.stack)); console.log('PADDLE-WEBHOOK-EMU: FAIL'); process.exit(1); });
