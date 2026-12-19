/* paddle-core: the pure rules of the Paddle billing Worker (workers/pro-billing/paddle-core.js).
 *
 *   node test/paddle-core.test.js               tables, known-answer rows and the static scans
 *   node test/paddle-core.test.js --self-test   break paddle-core.js in temp copies; each break must turn a check red
 *
 * Every section stages what must not pass and a companion that must, so no row is green for free. Signature
 * vectors were computed outside Node (openssl dgst -sha256 -hmac) and are cross-checked against node:crypto.
 * The network key is held equal to the root Worker's clientIpKey, extracted from worker.js. The static scans
 * read every Paddle module under workers/pro-billing/ (the two legacy Workers excluded): no query-string
 * precondition, one field filter and a limit on every structuredQuery, no route strings outside the router,
 * and nothing in paddle-core read from env. Each scan has a staged companion that it must flag.
 * The clock is pinned to a day and an hour: 15 Dec 2026, 09:30 UTC.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const nodeCrypto = require('crypto');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const CORE = path.join(ROOT, 'workers', 'pro-billing', 'paddle-core.js');
const BILLING = path.join(ROOT, 'workers', 'pro-billing');
const LEGACY = ['worker.js', 'worker-lemonsqueezy.js'];
const ROUTER = 'worker-paddle.js';
const SELF = process.argv.includes('--self-test');
const NOW = Date.UTC(2026, 11, 15, 9, 30, 0);
const DAY = 86400000;

async function load(src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paddle-core-'));
  const file = path.join(dir, 'paddle-core.mjs');
  fs.writeFileSync(file, src);
  try { return await import(pathToFileURL(file).href + '?' + Math.random()); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/* The Paddle modules the static scans read: every .js/.mjs under workers/pro-billing/, the legacy Workers
   excluded, with paddle-core.js taken from `coreSrc` (so a broken copy is scanned as it is). */
function billingSources(coreSrc) {
  const out = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(path.join(dir, e.name), r); continue; }
      if (!/\.(m?js)$/.test(e.name) || LEGACY.includes(r)) continue;
      out.push({ file: r, src: r === 'paddle-core.js' ? coreSrc : fs.readFileSync(path.join(dir, e.name), 'utf8') });
    }
  };
  walk(BILLING, '');
  return out;
}
/* The block of balanced braces starting at src[i] === '{'. */
function braceBlock(src, i) {
  let d = 0;
  for (let j = i; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) return src.slice(i, j + 1); }
  return src.slice(i);
}
/* A precondition sent as a URL parameter: after ? or &, set with `currentDocument.x =`, or a string literal that
   starts with `currentDocument.` (a searchParams.set name, a URLSearchParams key). A commit body's
   `currentDocument: { ... }` is none. */
const PRECONDITION_IN_URL = /[?&]currentDocument\b|currentDocument\.(?:updateTime|exists)\s*=|['"`]currentDocument\./;
const PROCESS_ENV = /\bprocess\s*(?:\.\s*env\b|\[\s*['"`]env['"`])/;
/* What paddle-core itself must not hold: [why]. */
function coreFindings(src) {
  const out = [];
  if (/^\s*import[\s{*'"]/m.test(src)) out.push('an import');
  if (/\bimport\s*\(/.test(src)) out.push('a dynamic import');
  if (/^\s*export\s*(?:\*\s*(?:as\s+[\w$]+\s*)?|\{[^}]*\}\s*)from\s*['"`]/m.test(src)) out.push('a re-export');
  if (/\brequire\s*\(/.test(src)) out.push('a require');
  if (/\bfetch\s*\(/.test(src)) out.push('a fetch');
  if (PROCESS_ENV.test(src)) out.push('process.env');
  return out;
}
/* Static findings for a set of { file, src }: [{ file, why }]. */
function scan(files) {
  const bad = [];
  for (const { file, src } of files) {
    if (PRECONDITION_IN_URL.test(src)) bad.push({ file, why: 'a precondition in a query string' });
    if (/\bcompositeFilter\b/.test(src)) bad.push({ file, why: 'a compositeFilter' });
    for (const m of src.matchAll(/\bstructuredQuery\s*(?::|=(?!=))\s*/g)) {
      const at = m.index + m[0].length;
      if (src[at] !== '{') { bad.push({ file, why: 'a structuredQuery that is not a literal the scan can read' }); continue; }
      const block = braceBlock(src, at);
      const filters = (block.match(/\b(?:fieldFilter|unaryFilter)\b/g) || []).length;
      if (filters > 1) bad.push({ file, why: 'a structuredQuery with ' + filters + ' field filters' });
      if (!/\blimit\s*:/.test(block)) bad.push({ file, why: 'a structuredQuery with no limit' });
    }
    if (file !== ROUTER && /['"`]\/(?:checkout|portal)(?![-\w])/.test(src)) bad.push({ file, why: 'a route string outside the router' });
  }
  return bad;
}
const POLICY_NAMES = ['returning', 'ineligibleTrial', 'deletionTiming', 'orphanPayer', 'refund', 'chargeback', 'dupLive', 'SANDBOX_PROJECTS', 'POLICY'];

/* A throw anywhere in the suite is a failure, never a crash of the runner (a break that makes a rule throw is red). */
async function suite(src, quiet) {
  try { return await rows(src, quiet); } catch (e) {
    if (!quiet) console.log('  FAIL the suite threw: ' + (e && e.stack || e));
    return { pass: 0, fail: 1, threw: String(e && e.message || e) };
  }
}
async function rows(src, quiet) {
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) pass++; else { fail++; if (!quiet) console.log('  FAIL ' + n + (x !== undefined ? '\n       ' + String(typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 500) : '')); } };
  const say = (s) => { if (!quiet) console.log(s); };
  const throws = (f) => { try { f(); return false; } catch (e) { return true; } };
  const athrows = async (f) => { try { await f(); return false; } catch (e) { return true; } };
  let C;
  try { C = await load(src); } catch (e) { return { pass, fail, loadError: String(e && e.message || e) }; }
  const P = C.POLICY;
  const alt = (over) => Object.assign({}, P, over);

  /* 1. The policy table: frozen, the defaults built, every other value refused where it acts, never from env. */
  say('\n1. the policy table');
  ok('1. POLICY is frozen all the way down', Object.isFrozen(P) && Object.isFrozen(P.deletionTiming) && Object.isFrozen(P.SANDBOX_PROJECTS));
  ok('1. the defaults are the recommended ones', P.returning === 'no_trial_price' && P.ineligibleTrial === 'cancel' && P.orphanPayer === 'alarm' &&
    P.refund === 'end_pro' && P.chargeback === 'alarm' && P.dupLive === 'alarm' && JSON.stringify(P.SANDBOX_PROJECTS) === '["demo-cubby"]' &&
    P.deletionTiming.trialing === 'next_billing_period' && P.deletionTiming.active === 'next_billing_period' &&
    P.deletionTiming.past_due === 'immediately' && P.deletionTiming.paused === 'immediately', P);
  ok('1. checkPolicy accepts the table as shipped', !throws(() => C.checkPolicy(P)));
  ok('1. checkPolicy refuses an unknown key', throws(() => C.checkPolicy(alt({ extra: 1 }))));
  const prices = { monthly: { trial: 'pri_mt', noTrial: 'pri_mn' }, annual: { trial: 'pri_at', noTrial: 'pri_an' } };
  const rec0 = { hid: 'H1', uid: 'U1', priceId: 'pri_at', trial: true, customerId: 'ctm_a' };
  const cfg0 = { priceIds: ['pri_mt', 'pri_mn', 'pri_at', 'pri_an'], discountIds: [] };
  const unbuilt = [
    ['returning = refuse (sell nothing online)', () => C.checkoutPrice(true, 'annual', prices, alt({ returning: 'refuse' }))],
    ['ineligibleTrial = alarm', () => C.bindChecks(rec0, { id: 'sub_1', status: 'trialing' }, [], cfg0, alt({ ineligibleTrial: 'alarm' }))],
    ['dupLive = cancel_newer', () => C.project([], null, NOW, alt({ dupLive: 'cancel_newer' }))],
    ['orphanPayer = cancel', () => C.orphanAction(alt({ orphanPayer: 'cancel' }))],
    ['orphanPayer = cancel, in cancelDue', () => C.cancelDue({}, alt({ orphanPayer: 'cancel' }))],
    ['chargeback = cancel, in cancelDue', () => C.cancelDue({}, alt({ chargeback: 'cancel' }))],
    ['dupLive = cancel_newer, in cancelDue', () => C.cancelDue({}, alt({ dupLive: 'cancel_newer' }))],
    ['refund = alarm', () => C.adjustmentAction({ subscription_id: 'sub_1', action: 'refund', status: 'approved', type: 'full' }, alt({ refund: 'alarm' }))],
    ['chargeback = cancel', () => C.adjustmentAction({ subscription_id: 'sub_1', action: 'chargeback' }, alt({ chargeback: 'cancel' }))],
    ['deletionTiming all immediately', () => C.cancelWhen('deletion', 'active', alt({ deletionTiming: { trialing: 'immediately', active: 'immediately', past_due: 'immediately', paused: 'immediately' } }))],
    ['deletionTiming with paused at period end', () => C.cancelWhen('deletion', 'paused', alt({ deletionTiming: Object.assign({}, P.deletionTiming, { paused: 'next_billing_period' }) }))],
    ['SANDBOX_PROJECTS holding the production project', () => C.envCheck({ PADDLE_ENV: 'sandbox' }, { project_id: 'demo-cubby' }, alt({ SANDBOX_PROJECTS: ['demo-cubby', 'little-log-a9caa'] }))],
  ];
  for (const [label, f] of unbuilt) ok('1. a value that is not built throws where it acts: ' + label, throws(f));
  const noPolicy = [
    ['checkoutPrice', () => C.checkoutPrice(true, 'annual', prices)], ['bindChecks', () => C.bindChecks(rec0, { id: 'sub_1', status: 'active' }, [], cfg0)],
    ['project', () => C.project([], null, NOW)], ['orphanAction', () => C.orphanAction()], ['adjustmentAction', () => C.adjustmentAction({})],
    ['cancelWhen', () => C.cancelWhen('deletion', 'active')], ['envCheck', () => C.envCheck({}, {})], ['cancelDue', () => C.cancelDue({})],
  ];
  for (const [label, f] of noPolicy) ok('1. ' + label + ' takes the policy as an argument (none given: it throws)', throws(f));
  ok('1. companion: each runs with the shipped table', !throws(() => { C.checkoutPrice(true, 'annual', prices, P); C.bindChecks(rec0, { id: 'sub_1', status: 'active' }, [], cfg0, P);
    C.project([], null, NOW, P); C.orphanAction(P); C.adjustmentAction({}, P); C.cancelWhen('deletion', 'active', P); C.envCheck({}, {}, P); C.cancelDue({}, P); }));
  const ALT_PROJECT = 'cubby-sandbox-one';
  const sbxKey = 'pdl_' + 'sdbx_apikey_' + 'k';
  ok('1. SANDBOX_PROJECTS: the one built alternative (one more project id) is honoured, and refused by the default',
    C.envCheck({ PADDLE_ENV: 'sandbox', PADDLE_API_KEY: sbxKey }, { project_id: ALT_PROJECT }, alt({ SANDBOX_PROJECTS: ['demo-cubby', ALT_PROJECT] })).ok === true &&
    C.envCheck({ PADDLE_ENV: 'sandbox', PADDLE_API_KEY: sbxKey }, { project_id: ALT_PROJECT }, P).ok === false);
  /* Nothing in env can change a choice: envCheck is the only reader of env, and it reads only its own names. */
  const read = new Set();
  const spy = new Proxy({ PADDLE_ENV: 'sandbox', PADDLE_API_KEY: sbxKey, returning: 'refuse', ineligibleTrial: 'alarm', SANDBOX_PROJECTS: 'little-log-a9caa', POLICY: '{}' },
    { get(t, k) { read.add(String(k)); return t[k]; }, has(t, k) { read.add(String(k)); return k in t; } });
  const viaEnv = C.envCheck(spy, { project_id: 'demo-cubby' }, P);
  const allowedNames = ['PADDLE_ENV', 'PADDLE_API_KEY', 'PADDLE_CLIENT_TOKEN', 'BILLING_BIND_SECRET'];
  ok('1. envCheck reads only its own names from env, never a policy key', [...read].every((k) => allowedNames.includes(k)) && viaEnv.ok === true, [...read]);
  const envRead = new RegExp('\\benv\\s*(?:\\.\\s*|\\[\\s*[\'"`])(?:' + POLICY_NAMES.join('|') + ')\\b');
  ok('1. paddle-core reads no policy key from any env object, and no process.env', !envRead.test(src) && !PROCESS_ENV.test(src));
  ok('1. companion: the same process.env matcher finds a staged read', PROCESS_ENV.test('const k = process.env.PADDLE_ENV;') && PROCESS_ENV.test("const e = process['env'];") &&
    PROCESS_ENV.test('globalThis.process .env') && !PROCESS_ENV.test('const environment = processEnvelope(e);') && !PROCESS_ENV.test('const v = process.envelope;'));
  ok('1. companion: the same matcher finds a staged env read', envRead.test('const p = env.SANDBOX_PROJECTS || [];') && envRead.test("x = env['returning'];"));

  /* 2. The webhook signature: known answers from openssl, the rotation case, and every way to be wrong. */
  say('\n2. Paddle-Signature');
  const SECRET = 'pdl_ntfset_' + '01knowntestvectorsecret';
  const B1 = '{"event_id":"evt_01h8bzakzx3hm2fmen703n5q45","event_type":"subscription.created","occurred_at":"2026-12-14T10:00:00.123456Z","data":{"id":"sub_01h8bx8fmywym11t6swgzba704","status":"trialing"}}';
  const B2 = '{"data":{"name":"Café für Mütter 🍼"}}';
  const H1 = '93a35399e411abb4b2e6ef4964fbc5c3acde2555a1418b8d58ceee107d79da8f';   // ts 1765706400, B1
  const H2 = '96cc4b89ba62c6fcb356cd5b9e8adf4bb3ee2bdfe7f1e48ffbbc04aabb71e9ed';   // ts 1765706401, B2 (UTF-8 bytes)
  const HB = '81557cb5beeef3abc323546501210c65025452a5df52bf8b0f6dcd59e906cbd4';   // B1 alone, no ts
  /* A throw is an answer too, and never a refusal: the webhook must answer 401, not 500. */
  const v = async (h, b, s) => { try { return await C.verifySignature(h, b, s === undefined ? SECRET : s); } catch (e) { return 'threw'; } };
  ok('2. known answer: ts=1765706400;h1=' + H1.slice(0, 8) + '... verifies', await v('ts=1765706400;h1=' + H1, B1));
  ok('2. known answer: a UTF-8 body is signed as its bytes', await v('ts=1765706401;h1=' + H2, B2));
  ok('2. the same body as raw bytes (Uint8Array) verifies too', await v('ts=1765706401;h1=' + H2, new TextEncoder().encode(B2)));
  ok('2. during a rotation the second h1 is the good one: accepted', await v('ts=1765706400;h1=' + 'ab'.repeat(32) + ';h1=' + H1, B1));
  ok('2. a signature over the body alone (no ts) is refused', !(await v('ts=1765706400;h1=' + HB, B1)));
  ok('2. a changed body is refused', !(await v('ts=1765706400;h1=' + H1, B1.replace('trialing', 'active'))));
  ok('2. a changed ts is refused', !(await v('ts=1765706401;h1=' + H1, B1)));
  ok('2. no ts, no h1, a short h1, or an empty secret: refused (false, not a throw)', (await v('h1=' + H1, B1)) === false && (await v('ts=1765706400', B1)) === false &&
    (await v('ts=1765706400;h1=' + H1.slice(1), B1)) === false && (await v('ts=1765706400;h1=' + H1, B1, '')) === false && (await v('ts=1765706400;h1=' + H1, B1, null)) === false);
  ok('2. the wrong secret is refused', (await v('ts=1765706400;h1=' + H1, B1, SECRET + 'x')) === false);
  ok('2. upper-case hex and spaces around parts are read', await v(' ts=1765706400 ; h1=' + H1.toUpperCase(), B1));
  let cross = true;
  for (let i = 0; i < 12; i++) {
    const body = nodeCrypto.randomBytes(20 + i * 7).toString('base64') + '"é"', ts = String(1765706400 + i);
    const h = nodeCrypto.createHmac('sha256', SECRET).update(ts + ':' + body).digest('hex');
    cross = cross && (await v('ts=' + ts + ';h1=' + h, body)) && !(await v('ts=' + ts + ';h1=' + h, body + ' '));
  }
  ok('2. twelve random bodies agree with node:crypto both ways', cross);

  /* 3. Versions and the order of events. */
  say('\n3. versions');
  const base = Date.UTC(2026, 11, 14, 10, 0, 0) * 1000;
  ok('3. updated_at becomes integer microseconds', C.versionOf('2026-12-14T10:00:00.123456Z') === base + 123456, C.versionOf('2026-12-14T10:00:00.123456Z'));
  ok('3. one microsecond apart is ordered', C.versionOf('2026-12-14T10:00:00.000002Z') - C.versionOf('2026-12-14T10:00:00.000001Z') === 1);
  ok('3. no fraction, nanoseconds and an offset are read', C.versionOf('2026-12-14T10:00:00Z') === base && C.versionOf('2026-12-14T10:00:00.123456789Z') === base + 123456 &&
    C.versionOf('2026-12-14T14:00:00.5+04:00') === base + 500000);
  ok('3. not a time: null', C.versionOf('yesterday') === null && C.versionOf('') === null && C.versionOf(undefined) === null && C.versionOf('2026-12-14 10:00:00Z') === null);
  const stored = C.versionOf('2026-12-14T10:00:00.5Z');
  ok('3. short-circuit: an event no newer than the stored version (older, equal)', C.shortCircuit('2026-12-14T10:00:00.4Z', stored) && C.shortCircuit('2026-12-14T10:00:00.5Z', stored));
  ok('3. companion: a newer event is not short-circuited', !C.shortCircuit('2026-12-14T10:00:00.500001Z', stored));
  ok('3. an unreadable time, or nothing stored yet, is not short-circuited', !C.shortCircuit('garbage', stored) && !C.shortCircuit('2026-12-14T10:00:00.4Z', undefined));
  const S = (version, status, fingerprint) => ({ version, status, fingerprint: fingerprint || status });
  const verdicts = [
    ['nothing stored', null, S(5, 'active'), 'apply'], ['newer', S(5, 'trialing'), S(6, 'active'), 'apply'], ['older', S(6, 'active'), S(5, 'past_due'), 'skip'],
    ['equal, same content', S(5, 'active', 'x'), S(5, 'active', 'x'), 'skip'], ['equal, other content', S(5, 'active', 'x'), S(5, 'active', 'y'), 'apply'],
    ['equal, incoming canceled', S(5, 'active'), S(5, 'canceled'), 'apply'], ['equal, stored canceled', S(5, 'canceled'), S(5, 'active'), 'skip'],
    ['newer but stored canceled (terminal)', S(5, 'canceled'), S(9, 'active'), 'skip'], ['newer canceled over canceled', S(5, 'canceled', 'a'), S(9, 'canceled', 'b'), 'apply'],
    ['incoming with no version', S(5, 'active'), S(null, 'active', 'other'), 'skip'], ['incoming with no version, nothing stored', null, S(null, 'active'), 'skip'],
  ];
  for (const [label, a, b, want] of verdicts) ok('3. applyVerdict, ' + label + ': ' + want, C.applyVerdict(a, b) === want, C.applyVerdict(a, b));

  /* 4. A Paddle subscription, reduced. */
  say('\n4. subFacts');
  const sub = (over) => Object.assign({ id: 'sub_1', status: 'active', customer_id: 'ctm_a', items: [{ price: { id: 'pri_at' } }], discount: null,
    updated_at: '2026-12-14T10:00:00.000001Z', current_billing_period: { starts_at: '2026-12-14T10:00:00Z', ends_at: '2027-12-14T10:00:00Z' }, scheduled_change: null }, over || {});
  let f = C.subFacts(sub());
  ok('4. until is the end of the billing period, and nothing is ending', f.until === Date.UTC(2027, 11, 14, 10) && f.ending === false && f.version === base + 1, f);
  f = C.subFacts(sub({ scheduled_change: { action: 'cancel', effective_at: '2027-01-14T10:00:00Z' } }));
  ok('4. a scheduled cancel: until is its date and ending is true', f.until === Date.UTC(2027, 0, 14, 10) && f.ending === true, f);
  f = C.subFacts(sub({ scheduled_change: { action: 'pause', effective_at: '2027-02-14T10:00:00Z' } }));
  ok('4. a scheduled pause is ending too', f.until === Date.UTC(2027, 1, 14, 10) && f.ending === true, f);
  f = C.subFacts(sub({ status: 'paused', scheduled_change: { action: 'resume', effective_at: '2027-02-14T10:00:00Z' } }));
  ok('4. a scheduled resume is not ending', f.ending === false, f);
  ok('4. prices, discount and an unknown status', JSON.stringify(C.subFacts(sub({ items: [{ price: { id: 'a' } }, { price: { id: 'b' } }] })).priceIds) === '["a","b"]' &&
    C.subFacts(sub({ discount: { id: 'dsc_1' } })).discountId === 'dsc_1' && C.subFacts(sub({ discount: {} })).discountId === 'unknown' &&
    C.subFacts(sub({ status: 'mystery' })).status === 'unknown');
  ok('4. the fingerprint moves with what the Worker stores, not with updated_at alone',
    C.subFacts(sub()).fingerprint === C.subFacts(sub({ updated_at: '2027-01-01T00:00:00Z' })).fingerprint &&
    C.subFacts(sub()).fingerprint !== C.subFacts(sub({ status: 'past_due' })).fingerprint);

  /* 5. Entitlement: the whole table against an oracle written here. */
  say('\n5. entitlement');
  const oracle = (s) => {
    if (!(s.discountOk && s.priceOk) || s.householdGone || s.refundEnded) return false;
    if (s.status === 'active') return true;
    if (s.status === 'trialing') return s.trialOk;
    if (s.status === 'past_due') return s.paidOnce;
    return false;
  };
  let rows = 0, wrong = [];
  for (const status of ['trialing', 'active', 'past_due', 'paused', 'canceled', 'unknown'])
    for (const trialOk of [true, false]) for (const paidOnce of [true, false]) for (const discountOk of [true, false])
      for (const priceOk of [true, false]) for (const householdGone of [true, false]) for (const refundEnded of [true, false]) {
        const s = { status, trialOk, paidOnce, discountOk, priceOk, householdGone, refundEnded };
        rows++; if (C.entitled(s) !== oracle(s)) wrong.push(s);
      }
  ok('5. all ' + rows + ' rows of the entitlement table agree with the oracle', wrong.length === 0, wrong.slice(0, 3));
  ok('5. a missing flag is never entitled (only strict true counts)', !C.entitled({ status: 'active', priceOk: true }) && !C.entitled({ status: 'active', discountOk: 1, priceOk: true }) && !C.entitled(null));
  ok('5. the dunning end state: a trial that never paid goes past_due then canceled, entitled at neither step',
    !C.entitled({ status: 'past_due', trialOk: true, paidOnce: C.nextPaidOnce(false, 'trialing'), discountOk: true, priceOk: true }) &&
    !C.entitled({ status: 'canceled', trialOk: true, paidOnce: false, discountOk: true, priceOk: true }));
  ok('5. companion: a renewal that fails after a paid period stays entitled while past_due',
    C.entitled({ status: 'past_due', trialOk: true, paidOnce: C.nextPaidOnce(C.nextPaidOnce(false, 'trialing'), 'active'), discountOk: true, priceOk: true }));
  ok('5. paidOnce: set by active, never by trialing or past_due, never unset',
    C.nextPaidOnce(false, 'active') === true && C.nextPaidOnce(false, 'trialing') === false && C.nextPaidOnce(false, 'past_due') === false && C.nextPaidOnce(true, 'canceled') === true);
  ok('5. discountOk: none, or one on the list', C.discountOk(null, []) && !C.discountOk('dsc_1', []) && C.discountOk('dsc_1', ['dsc_1']) && !C.discountOk('unknown', ['dsc_1']));
  ok('5. priceOk: every price configured, and at least one', C.priceOk(['a'], ['a', 'b']) && !C.priceOk(['a', 'c'], ['a', 'b']) && !C.priceOk([], ['a']));

  /* 6. Trial eligibility over the Worker's own keys. */
  say('\n6. eligibility');
  ok('6. keys: household, payer, and the customer when there is one', JSON.stringify(C.subKeys('H1', 'U1', 'ctm_a')) === '["h:H1","u:U1","c:ctm_a"]' &&
    JSON.stringify(C.subKeys('H1', 'U1', null)) === '["h:H1","u:U1"]');
  ok('6. keys refuse an empty household or payer, or a key-like id', throws(() => C.subKeys('', 'U1')) && throws(() => C.subKeys('H1', '')) && throws(() => C.subKeys('H1', 'U1', 'a,b')));
  const bound = (id, hid, uid, ctm) => ({ id, keys: C.subKeys(hid, uid, ctm) });
  const who = { hid: 'H1', uid: 'U1', customerId: 'ctm_a' };
  ok('6. nobody bound before: eligible', C.trialEligible(who, [], 'sub_new'));
  ok('6. the same household before (another payer, another customer): not eligible', !C.trialEligible(who, [bound('sub_0', 'H1', 'U9', 'ctm_z')], 'sub_new'));
  ok('6. the same payer before (another household): not eligible', !C.trialEligible(who, [bound('sub_0', 'H9', 'U1', 'ctm_z')], 'sub_new'));
  ok('6. the same Paddle customer before (another household and payer): not eligible', !C.trialEligible(who, [bound('sub_0', 'H9', 'U9', 'ctm_a')], 'sub_new'));
  ok('6. companion: someone else entirely: eligible', C.trialEligible(who, [bound('sub_0', 'H9', 'U9', 'ctm_z')], 'sub_new'));
  ok('6. the subscription being bound does not count against itself', C.trialEligible(who, [bound('sub_new', 'H1', 'U1', 'ctm_a')], 'sub_new'));
  ok('6. only records the Worker bound count (a record with no keys is not one)', C.trialEligible(who, [{ id: 'sub_x', customer_id: 'ctm_a', hid: 'H1' }], 'sub_new'));
  ok('6. checkoutPrice: eligible gets the trial price, returning the no-trial price',
    JSON.stringify(C.checkoutPrice(true, 'annual', prices, P)) === '{"priceId":"pri_at","trial":true}' &&
    JSON.stringify(C.checkoutPrice(false, 'monthly', prices, P)) === '{"priceId":"pri_mn","trial":false}');
  ok('6. checkoutPrice refuses a plan with no prices, and a prototype name', throws(() => C.checkoutPrice(true, 'weekly', prices, P)) && throws(() => C.checkoutPrice(true, 'constructor', prices, P)));
  ok('6. and a plan inherited through the prototype', throws(() => C.checkoutPrice(true, 'annual', Object.create(prices), P)));
  ok('6. and a plan with only one of its two prices configured', throws(() => C.checkoutPrice(false, 'monthly', { monthly: { trial: 'pri_mt' } }, P)));

  /* 7. The checks made once at bind. */
  say('\n7. bind');
  const trialSub = (over) => sub(Object.assign({ status: 'trialing' }, over || {}));
  let b = C.bindChecks(rec0, trialSub(), [], cfg0, P);
  ok('7. the happy path: trialOk, the record\'s customer for the portal, no alarm, no cancel', b.trialOk === true && b.portalCustomer === 'ctm_a' && b.priceOk && b.discountOk &&
    b.alarms.length === 0 && b.cancel === null && JSON.stringify(b.keys) === '["h:H1","u:U1","c:ctm_a"]', b);
  b = C.bindChecks(rec0, trialSub({ customer_id: 'ctm_other' }), [], cfg0, P);
  ok('7. the customer changed on the checkout: no portal customer, an alarm, no trial, a cancel at once',
    b.portalCustomer === null && b.alarms.includes('customer_mismatch') && b.trialOk === false && b.cancel && b.cancel.when === 'immediately' && b.alarms.includes('ineligible_trial'), b);
  ok('7. and the keys still come from the record, never the subscription', JSON.stringify(b.keys) === '["h:H1","u:U1","c:ctm_a"]', b.keys);
  b = C.bindChecks(rec0, trialSub({ items: [{ price: { id: 'pri_mt' } }] }), [], cfg0, P);
  ok('7. another configured price than the record\'s: no trial, an alarm, still a known price', b.trialOk === false && b.alarms.includes('price_mismatch') && b.priceOk === true, b);
  b = C.bindChecks(rec0, trialSub({ items: [{ price: { id: 'pri_at' } }, { price: { id: 'pri_mt' } }] }), [], cfg0, P);
  ok('7. two items, the record\'s price first and a second configured one: no trial, a price alarm, a cancel at once',
    b.trialOk === false && b.alarms.includes('price_mismatch') && b.priceOk === true && b.cancel && b.cancel.reason === 'ineligible_trial' && b.cancel.when === 'immediately', b);
  b = C.bindChecks(rec0, sub({ items: [{ price: { id: 'pri_elsewhere' } }] }), [], cfg0, P);
  ok('7. a price outside the configured ids: never entitled (priceOk false), with an alarm', b.priceOk === false && b.alarms.includes('price_mismatch'), b);
  b = C.bindChecks(rec0, trialSub({ discount: { id: 'dsc_free' } }), [], cfg0, P);
  ok('7. a discount the Worker does not expect: discountOk false and an alarm', b.discountOk === false && b.alarms.includes('discount'), b);
  b = C.bindChecks(rec0, trialSub({ discount: { id: 'dsc_ok' } }), [], Object.assign({}, cfg0, { discountIds: ['dsc_ok'] }), P);
  ok('7. companion: a listed discount is fine', b.discountOk === true && !b.alarms.includes('discount'), b);
  for (const [k, prior] of [['household', bound('sub_0', 'H1', 'U9', 'ctm_z')], ['payer', bound('sub_0', 'H9', 'U1', 'ctm_z')], ['customer', bound('sub_0', 'H9', 'U9', 'ctm_a')]]) {
    b = C.bindChecks(rec0, trialSub(), [prior], cfg0, P);
    ok('7. had Pro before by ' + k + ': no trial, an alarm and a cancel at once', b.trialOk === false && b.alarms.includes('ineligible_trial') && b.cancel && b.cancel.reason === 'ineligible_trial', b);
  }
  b = C.bindChecks(Object.assign({}, rec0, { trial: false, priceId: 'pri_an' }), sub({ items: [{ price: { id: 'pri_an' } }] }), [bound('sub_0', 'H1', 'U1', 'ctm_a')], cfg0, P);
  ok('7. companion: a returning household on the no-trial price, active: no trial, no alarm, no cancel', b.trialOk === false && b.alarms.length === 0 && b.cancel === null, b);
  b = C.bindChecks(Object.assign({}, rec0, { trial: false }), trialSub(), [], cfg0, P);
  ok('7. a record that sold no trial but a trialing subscription: ineligible, cancelled at once', b.trialOk === false && b.cancel && b.cancel.when === 'immediately', b);

  /* 8. The household. */
  say('\n8. household');
  const CT = '2026-11-01T08:00:00.123456Z';
  /* members as the app writes it: a map of uid to role (app/store-firebase.js memberUpdate). A list is read too. */
  const hh = (over) => Object.assign({ createTime: CT, members: { U1: 'owner' } }, over || {});
  const flagged = (members) => hh({ members, deleteAfter: NOW + DAY });
  ok('8. no document (the read found none), or recreated under the same id (another createTime): gone',
    C.householdState(null, CT) === 'gone' && C.householdState(hh({ createTime: '2026-12-01T00:00:00Z' }), CT) === 'gone');
  ok('8. flagged for deletion with nobody left: flagged_empty, as an empty map and as an empty list',
    C.householdState(flagged({}), CT) === 'flagged_empty' && C.householdState(flagged([]), CT) === 'flagged_empty');
  ok('8. companion: flagged with someone still in the map: live', C.householdState(flagged({ U2: 'owner' }), CT) === 'live' &&
    C.householdState(flagged({ U1: 'owner', U2: 'caregiver' }), CT) === 'live', C.householdState(flagged({ U2: 'owner' }), CT));
  ok('8. companion: flagged with someone still in a list, or not flagged at all: live', C.householdState(flagged(['U2']), CT) === 'live' &&
    C.householdState(hh(), CT) === 'live' && C.householdState(hh({ members: {} }), CT) === 'live');
  ok('8. no pinned createTime, or a document with none: unknown, never gone', C.householdState(hh(), '') === 'unknown' && C.householdState(hh(), undefined) === 'unknown' &&
    C.householdState(hh(), null) === 'unknown' && C.householdState(hh({ createTime: undefined }), CT) === 'unknown' && C.householdState(hh({ createTime: '' }), CT) === 'unknown',
    [C.householdState(hh(), ''), C.householdState(hh({ createTime: undefined }), CT)]);
  ok('8. a household that was not read (undefined, or not an object): unknown, never gone',
    C.householdState(undefined, CT) === 'unknown' && C.householdState('H1', CT) === 'unknown', C.householdState(undefined, CT));
  /* The root purge's shell keeps deleteAfter, deletionRequestedBy and ownerId, and no members field. */
  const shell = { createTime: CT, deleteAfter: NOW + DAY, deletionRequestedBy: 'U1', ownerId: 'U1' };
  ok('8. flagged with no members field at all (the purge shell): flagged_empty, as the root purge reads it',
    C.householdState(shell, CT) === 'flagged_empty' && C.householdState(flagged(undefined), CT) === 'flagged_empty', C.householdState(shell, CT));
  ok('8. companion: not flagged with no members field: live, never a deletion',
    C.householdState({ createTime: CT }, CT) === 'live', C.householdState({ createTime: CT }, CT));
  const odd = [null, 'U1', 3, true];
  ok('8. flagged, with members in a shape the app never writes (null, a string, a number, a boolean): unknown',
    odd.every((m) => C.householdState(flagged(m), CT) === 'unknown'), odd.map((m) => C.householdState(flagged(m), CT)));
  ok('8. isMember reads the map and a list', C.isMember({ U1: 'owner', U2: 'caregiver' }, 'U2') === true && C.isMember({ U1: 'owner' }, 'U2') === false &&
    C.isMember(['U1', 'U2'], 'U2') === true && C.isMember(['U1'], 'U2') === false && C.isMember({}, 'U1') === false);
  ok('8. isMember: a name the map only inherits is not a member', ['__proto__', 'constructor', 'toString', 'hasOwnProperty'].every((u) => C.isMember({ U1: 'owner' }, u) === false));
  ok('8. isMember: no members field, members it cannot read, or no uid, is null (unknown), never false',
    [undefined, ...odd].every((m) => C.isMember(m, 'U1') === null) && C.isMember({ U1: 'owner' }, '') === null && C.isMember({ U1: 'owner' }) === null,
    [undefined, ...odd].map((m) => C.isMember(m, 'U1')));

  /* 9. The projection onto households/{hid}.pro. */
  say('\n9. projection');
  const rec = (id, over) => Object.assign({ id, status: 'active', trialOk: false, paidOnce: true, discountOk: true, priceOk: true, householdGone: false,
    refundEnded: false, until: NOW + 30 * DAY, version: 100, plan: 'annual', payerUid: 'U1', ending: false }, over || {});
  let pr = C.project([], null, NOW, P);
  ok('9. no records: no projection', pr.pro === null && pr.alarms.length === 0);
  pr = C.project([rec('sub_a')], null, NOW, P);
  ok('9. one entitled record: active, its until, payer and plan, and exactly the map\'s keys (no customer)',
    pr.pro.active === true && pr.pro.until === NOW + 30 * DAY && pr.pro.payer === 'U1' && pr.pro.plan === 'annual' && pr.pro.subId === 'sub_a' &&
    JSON.stringify(Object.keys(pr.pro).sort()) === '["active","ending","payer","plan","status","subId","until","updatedAt"]', pr.pro);
  pr = C.project([rec('sub_a', { until: NOW - DAY })], null, NOW, P);
  ok('9. active is never written without a future until', pr.pro.active === false, pr.pro);
  pr = C.project([rec('sub_a', { until: undefined })], null, NOW, P);
  ok('9. nor with no until at all', pr.pro.active === false && pr.pro.until === 0, pr.pro);
  pr = C.project([rec('sub_old', { status: 'canceled', version: 500, until: NOW + 90 * DAY }), rec('sub_new', { until: NOW + 10 * DAY })], null, NOW, P);
  ok('9. an entitled record wins over a canceled one with a later until and a newer version', pr.pro.subId === 'sub_new' && pr.pro.active === true, pr.pro);
  pr = C.project([rec('sub_a', { until: NOW + 10 * DAY }), rec('sub_b', { until: NOW + 300 * DAY })], { subId: 'sub_a', updatedAt: 5 }, NOW, P);
  ok('9. two entitled: an alarm, and the current subId is kept', pr.alarms.includes('dup_live') && pr.pro.subId === 'sub_a', pr);
  pr = C.project([rec('sub_a', { until: NOW + 10 * DAY }), rec('sub_b', { until: NOW + 300 * DAY })], null, NOW, P);
  ok('9. two entitled, neither current: the later until', pr.pro.subId === 'sub_b' && pr.alarms.includes('dup_live'), pr);
  pr = C.project([rec('sub_a', { status: 'canceled', version: 7 }), rec('sub_b', { status: 'paused', version: 9 })], null, NOW, P);
  ok('9. none entitled: the most recent by version, active false', pr.pro.subId === 'sub_b' && pr.pro.active === false && pr.alarms.length === 0, pr.pro);
  pr = C.project([rec('sub_a', { householdGone: true })], null, NOW, P);
  ok('9. a record whose household is gone is never projected', pr.pro === null);
  pr = C.project([rec('sub_a', { status: 'trialing', trialOk: false, paidOnce: false })], null, NOW, P);
  ok('9. an ineligible trial projects as not active', pr.pro.active === false && pr.pro.status === 'trialing', pr.pro);
  pr = C.project([rec('sub_a', { refundEnded: true })], null, NOW, P);
  ok('9. a fully refunded record projects as not active', pr.pro.active === false, pr.pro);
  pr = C.project([rec('sub_a')], { updatedAt: NOW + 5000 }, NOW, P);
  ok('9. updatedAt always moves forward: max(now, stored + 1)', pr.pro.updatedAt === NOW + 5001 && C.project([rec('sub_a')], { updatedAt: 3 }, NOW, P).pro.updatedAt === NOW, pr.pro);
  const first = C.project([rec('sub_a', { ending: true })], null, NOW, P).pro;
  ok('9. same is true when only updatedAt would move, false when anything else does', C.project([rec('sub_a', { ending: true })], first, NOW, P).same === true &&
    C.project([rec('sub_a', { ending: false })], first, NOW, P).same === false && first.ending === true);

  /* 10. Refunds and chargebacks. */
  say('\n10. adjustments');
  const adj = (over) => Object.assign({ subscription_id: 'sub_a', action: 'refund', type: 'full', status: 'approved', created_at: '2026-12-15T09:00:00Z' }, over || {});
  let a = C.adjustmentAction(adj(), P);
  ok('10. an approved full refund: alarm, recorded, Pro ends, cancelled at once', a.kind === 'refund' && a.alarm === 'refund' && a.endsPro === true && a.cancel &&
    a.cancel.when === 'immediately' && a.lastAdjustment && a.lastAdjustment.type === 'full', a);
  a = C.adjustmentAction(adj({ type: 'partial' }), P);
  ok('10. a partial refund: alarm and recorded, Pro stays', a.alarm === 'refund' && a.endsPro === false && a.cancel === null && a.lastAdjustment, a);
  ok('10. a refund still waiting for approval, or rejected: nothing yet', C.adjustmentAction(adj({ status: 'pending_approval' }), P).kind === null && C.adjustmentAction(adj({ status: 'rejected' }), P).kind === null);
  a = C.adjustmentAction(adj({ action: 'chargeback', type: 'full' }), P);
  ok('10. a chargeback: an alarm and recorded, entitlement unchanged', a.kind === 'chargeback' && a.alarm === 'chargeback' && a.endsPro === false && a.cancel === null && a.lastAdjustment, a);
  a = C.adjustmentAction(adj({ action: 'chargeback_warning' }), P);
  ok('10. a chargeback warning: an alarm too', a.alarm === 'chargeback' && a.endsPro === false, a);
  ok('10. companion: a credit, or an adjustment with no subscription, is ignored', C.adjustmentAction(adj({ action: 'credit' }), P).kind === null && C.adjustmentAction(adj({ subscription_id: null }), P).kind === null);

  /* 11. Cancel timing. */
  say('\n11. cancels');
  ok('11. a deletion cancels trialing and active at period end, past_due and paused at once',
    C.cancelWhen('deletion', 'trialing', P) === 'next_billing_period' && C.cancelWhen('deletion', 'active', P) === 'next_billing_period' &&
    C.cancelWhen('deletion', 'past_due', P) === 'immediately' && C.cancelWhen('deletion', 'paused', P) === 'immediately');
  ok('11. an ineligible trial and a full refund cancel at once; a canceled subscription needs nothing',
    C.cancelWhen('ineligible_trial', 'trialing', P) === 'immediately' && C.cancelWhen('refund', 'active', P) === 'immediately' && C.cancelWhen('deletion', 'canceled', P) === null);
  ok('11. no cancel is built for a chargeback, a duplicate or an orphaned payer (their policies are alarm only)',
    throws(() => C.cancelWhen('chargeback', 'active', P)) && throws(() => C.cancelWhen('dup_live', 'active', P)) && throws(() => C.cancelWhen('orphan_payer', 'active', P)));
  ok('11. an orphaned payer: an alarm, no cancel', JSON.stringify(C.orphanAction(P)) === '{"alarm":"orphan_payer","cancel":null}');
  const due = (over) => C.cancelDue(Object.assign({ bound: true, status: 'active', cancelScheduled: false, trialOk: true, household: 'live', intent: false, payerIsMember: true,
    ineligibleTrialIntent: false, refundIntent: false, refundStillFull: false }, over), P);
  const said = (o) => (o.cancel ? o.cancel.reason + '@' + o.cancel.when : 'none') + (o.alarm ? '+' + o.alarm : '');
  const DUE = [
    ['a live household, its payer a member: nothing', {}, 'none'],
    ['the household is gone (active): a deletion cancel at period end', { household: 'gone' }, 'deletion@next_billing_period'],
    ['flagged and empty (past_due): at once', { household: 'flagged_empty', status: 'past_due' }, 'deletion@immediately'],
    ['paused, household gone: at once', { household: 'gone', status: 'paused' }, 'deletion@immediately'],
    ['an intent and the payer no longer a member (trialing): period end', { intent: true, payerIsMember: false, status: 'trialing' }, 'deletion@next_billing_period'],
    ['companion: an intent while the payer is still a member: nothing', { intent: true, payerIsMember: true }, 'none'],
    ['an intent with membership unknown: nothing (no positive evidence)', { intent: true, payerIsMember: undefined }, 'none'],
    ['the payer not a member and no intent: an alarm only', { payerIsMember: false, intent: false }, 'none+orphan_payer'],
    ['an ineligible trial still trialing, trialOk false: at once', { ineligibleTrialIntent: true, status: 'trialing', trialOk: false }, 'ineligible_trial@immediately'],
    ['companion: the ineligible-trial intent but now active: nothing', { ineligibleTrialIntent: true, status: 'active', trialOk: false }, 'none'],
    ['companion: the ineligible-trial intent but trialOk true: nothing', { ineligibleTrialIntent: true, status: 'trialing', trialOk: true }, 'none'],
    ['a full refund still on record: at once', { refundIntent: true, refundStillFull: true }, 'refund@immediately'],
    ['companion: the refund intent but the adjustment not full any more: nothing', { refundIntent: true, refundStillFull: false }, 'none'],
    ['household gone and an ineligible trial: the immediate one wins', { household: 'gone', ineligibleTrialIntent: true, status: 'trialing', trialOk: false }, 'ineligible_trial@immediately'],
    ['not bound: nothing', { bound: false, household: 'gone' }, 'none'],
    ['already canceled: nothing', { status: 'canceled', household: 'gone' }, 'none'],
    ['a cancel already scheduled: nothing', { cancelScheduled: true, household: 'gone' }, 'none'],
    ['the fresh GET unread (cancelScheduled unknown): nothing', { cancelScheduled: undefined, household: 'gone' }, 'none'],
    ['an unknown status: nothing', { status: 'mystery', household: 'gone' }, 'none'],
    ['a household the read cannot tell (unknown): nothing', { household: 'unknown' }, 'none'],
    ['unknown, the payer not a member and no intent: nothing, not even the orphan alarm', { household: 'unknown', payerIsMember: false }, 'none'],
    ['membership unknown (null) with an intent: nothing', { intent: true, payerIsMember: null }, 'none'],
  ];
  for (const [label, over, want] of DUE) ok('11. cancelDue: ' + label, said(due(over)) === want, said(due(over)));
  /* The two together, from the household as read: a map with a member keeps a flagged family's subscription. */
  const fromDoc = (doc, pin, intent) => said(due({ household: C.householdState(doc, pin), payerIsMember: C.isMember(doc && doc.members, 'U1'), intent: intent !== false }));
  ok('11. from the read: flagged, the payer still in the map: no cancel', fromDoc(flagged({ U1: 'owner' }), CT) === 'none', fromDoc(flagged({ U1: 'owner' }), CT));
  ok('11. from the read: flagged, a co-owner still in the map, the payer gone with an intent: a deletion (the intent and the map prove it)',
    fromDoc(flagged({ U2: 'owner' }), CT) === 'deletion@next_billing_period', fromDoc(flagged({ U2: 'owner' }), CT));
  ok('11. companion, from the read: flagged with an empty map, no intent: a deletion (the household alone proves it)',
    fromDoc(flagged({}), CT, false) === 'deletion@next_billing_period', fromDoc(flagged({}), CT, false));
  ok('11. from the read: the purge shell (flagged, no members field), no intent: a deletion', fromDoc(shell, CT, false) === 'deletion@next_billing_period', fromDoc(shell, CT, false));
  ok('11. from the read: no pin, or members in a shape the app never writes: no cancel', fromDoc(hh(), '') === 'none' && fromDoc(flagged(null), CT) === 'none' && fromDoc(flagged('U1'), CT) === 'none',
    [fromDoc(hh(), ''), fromDoc(flagged(null), CT)]);

  /* 12. The environment check, both ways. */
  say('\n12. envCheck');
  const LIVE_KEY = 'pdl_' + 'live_apikey_' + 'k1';
  const SBX_KEY = 'pdl_' + 'sdbx_apikey_' + 'k2';
  const E = (o) => C.envCheck(o.env, o.sa, P);
  const live = { env: { PADDLE_ENV: 'live', PADDLE_API_KEY: LIVE_KEY }, sa: { project_id: 'little-log-a9caa' } };
  const sbx = { env: { PADDLE_ENV: 'sandbox', PADDLE_API_KEY: SBX_KEY }, sa: { project_id: 'demo-cubby' } };
  let r = E(live);
  ok('12. live: the production project, a live key, api.paddle.com', r.ok === true && r.env === 'live' && r.apiBase === 'https://api.paddle.com', r);
  r = E(sbx);
  ok('12. sandbox: demo-cubby, a sandbox key, sandbox-api.paddle.com', r.ok === true && r.env === 'sandbox' && r.apiBase === 'https://sandbox-api.paddle.com', r);
  const refusals = [
    ['a sandbox key with the production project', { env: { PADDLE_ENV: 'sandbox', PADDLE_API_KEY: SBX_KEY }, sa: { project_id: 'little-log-a9caa' } }],
    ['a live key with the sandbox project', { env: { PADDLE_ENV: 'live', PADDLE_API_KEY: LIVE_KEY }, sa: { project_id: 'demo-cubby' } }],
    ['live env with a sandbox key', { env: { PADDLE_ENV: 'live', PADDLE_API_KEY: SBX_KEY }, sa: { project_id: 'little-log-a9caa' } }],
    ['sandbox env with a live key', { env: { PADDLE_ENV: 'sandbox', PADDLE_API_KEY: LIVE_KEY }, sa: { project_id: 'demo-cubby' } }],
    ['no PADDLE_ENV', { env: { PADDLE_API_KEY: LIVE_KEY }, sa: { project_id: 'little-log-a9caa' } }],
    ['an unknown PADDLE_ENV', { env: { PADDLE_ENV: 'production', PADDLE_API_KEY: LIVE_KEY }, sa: { project_id: 'little-log-a9caa' } }],
    ['no service account', { env: { PADDLE_ENV: 'live', PADDLE_API_KEY: LIVE_KEY }, sa: null }],
    ['a sandbox project not on the list', { env: { PADDLE_ENV: 'sandbox', PADDLE_API_KEY: SBX_KEY }, sa: { project_id: 'someone-else' } }],
    ['a live client token in sandbox', { env: Object.assign({}, sbx.env, { PADDLE_CLIENT_TOKEN: 'live_abc' }), sa: sbx.sa }],
    ['a test client token in live', { env: Object.assign({}, live.env, { PADDLE_CLIENT_TOKEN: 'test_abc' }), sa: live.sa }],
    ['a retired secret still bound', { env: Object.assign({}, live.env, { BILLING_BIND_SECRET: 'x' }), sa: live.sa }],
  ];
  for (const [label, o] of refusals) { r = E(o); ok('12. refused (500 config): ' + label, r.ok === false && r.code === 'config', r); }
  ok('12. companion: matching client tokens pass', E({ env: Object.assign({}, live.env, { PADDLE_CLIENT_TOKEN: 'live_abc' }), sa: live.sa }).ok &&
    E({ env: Object.assign({}, sbx.env, { PADDLE_CLIENT_TOKEN: 'test_abc' }), sa: sbx.sa }).ok);
  ok('12. no answer carries the key', refusals.concat([['live', live], ['sbx', sbx]]).every(([, o]) => { const t = JSON.stringify(E(o)); return !t.includes(LIVE_KEY) && !t.includes(SBX_KEY); }));

  /* 13. The network key, held equal to the root Worker's. */
  say('\n13. ipKey');
  const rootSrc = fs.readFileSync(path.join(ROOT, 'worker.js'), 'utf8');
  const m = rootSrc.match(/\nfunction clientIpKey\([\s\S]*?\n}\n/);
  let cik = null; try { cik = m && new Function(m[0] + '; return clientIpKey;')(); } catch (e) { cik = null; }
  ok('13. clientIpKey found in worker.js', !!cik);
  const req = (ip) => ({ headers: { get: (h) => (h === 'CF-Connecting-IP' ? ip : null) } });
  const VECTORS = ['198.51.100.7', ' 198.51.100.7 ', '::ffff:198.51.100.7', '2001:db8:1:2:3:4:5:6', '2001:DB8:1:2::9', '2001:0db8:0001:0002:0000:0000:0000:0001',
    '2001:db8:1:2::ffff:1.2.3.4', 'fe80::1%en0', '2001:db8::', '::1', '1:2:3:4:5:6:7::', ':::', 'not-an-ip', '', '2001:db8:1:2:3:4:5:6:7', '2001::5:a:b:c:d', '2001:0:0:5::1'];
  const diff = cik ? VECTORS.filter((ip) => C.ipKey(req(ip)) !== cik(req(ip)) || C.ipKey(req(ip), 3) !== cik(req(ip), 3)) : VECTORS;
  ok('13. ipKey equals the root clientIpKey on ' + VECTORS.length + ' vectors, at /64 and /48', diff.length === 0, diff.map((ip) => ip + ' -> ' + C.ipKey(req(ip)) + ' vs ' + (cik && cik(req(ip)))));
  ok('13. one /64 is one key however it is written, another /64 is another', C.ipKey(req('2001:0:0:5::1')) === C.ipKey(req('2001::5:a:b:c:d')) &&
    C.ipKey(req('2001:0:0:5::1')) !== C.ipKey(req('2001:0:0:6::1')) && C.ipKey(req('2001:0:0:5::1')) === '2001:0:0:5::/64');
  ok('13. IPv4 stays per address', C.ipKey(req('198.51.100.7')) === '198.51.100.7' && C.ipKey(req('198.51.100.8')) !== C.ipKey(req('198.51.100.7')));

  /* 14. The Paddle permission table. */
  say('\n14. permissions');
  const CTM = 'ctm_01h8441jn5pcwrfhwh78jqt8hk', SUB = 'sub_01h8bx8fmywym11t6swgzba704';
  const CALLS = [
    ['GET', '/customers', 'customer.read'], ['GET', '/customers/' + CTM, 'customer.read'], ['POST', '/customers', 'customer.write'],
    ['PATCH', '/customers/' + CTM, 'customer.write'], ['POST', '/customers/' + CTM + '/portal-sessions', 'customer_portal_session.write'],
    ['POST', '/transactions', 'transaction.write'], ['GET', '/transactions', 'transaction.write'], ['GET', '/subscriptions', 'subscription.read'],
    ['GET', '/subscriptions/' + SUB, 'subscription.read'], ['POST', '/subscriptions/' + SUB + '/cancel', 'subscription.write'],
  ];
  const got = CALLS.map(([mm, p]) => C.permissionFor(mm, p));
  ok('14. every call the Worker makes maps to its permission', CALLS.every(([, , want], i) => got[i] === want), got);
  ok('14. one row per endpoint in the table (' + C.ENDPOINT_COUNT + ')', CALLS.length === C.ENDPOINT_COUNT);
  ok('14. the permissions used are exactly the six the key is created with', JSON.stringify([...new Set(got)].sort()) === JSON.stringify([...C.PADDLE_PERMISSIONS].sort()) && C.PADDLE_PERMISSIONS.length === 6);
  const NOT = [['POST', '/subscriptions/' + SUB + '/activate'], ['GET', '/events'], ['GET', '/notification-settings'], ['PATCH', '/subscriptions/' + SUB],
    ['GET', '/customers/' + CTM + '/addresses'], ['POST', '/adjustments'], ['DELETE', '/customers/' + CTM], ['GET', '/subscriptions/' + SUB + '/../../events'], ['GET', '/customers/' + CTM.toUpperCase()]];
  const leaked = NOT.filter(([mm, p]) => C.permissionFor(mm, p) !== null);
  ok('14. anything else is not in the table (activate, events, notification settings, a PATCH, adjustments ...)', leaked.length === 0, leaked);

  /* 15. Query shapes: one field filter, a limit, no composite index. */
  say('\n15. query shapes');
  const DOCROOT = 'projects/demo-cubby/databases/(default)/documents';
  ok('15. the keys query and the pending query are the allowed shape', C.queryShapeOk(C.keysQuery(['h:H1', 'u:U1'])) && C.queryShapeOk(C.pendingQuery(null, NOW, DOCROOT)) &&
    C.queryShapeOk(C.pendingQuery({ at: NOW - DAY, txn: 'txn_1' }, NOW, DOCROOT)));
  const pq = C.pendingQuery(null, NOW, DOCROOT).structuredQuery;
  ok('15. the pending query reads pendingAt inside 7 days, oldest first, 30 a page', pq.where.fieldFilter.field.fieldPath === 'pendingAt' && pq.where.fieldFilter.op === 'GREATER_THAN' &&
    pq.where.fieldFilter.value.integerValue === String(NOW - 7 * DAY) && pq.limit === 30 && pq.orderBy[0].field.fieldPath === 'pendingAt' && pq.orderBy[0].direction === 'ASCENDING', pq);
  const sa1 = C.pendingQuery({ at: NOW - DAY, txn: 'txn_1' }, NOW, DOCROOT).structuredQuery.startAt;
  ok('15. after a cursor it starts after (pendingAt, document)', sa1 && sa1.before === false && sa1.values[0].integerValue === String(NOW - DAY) && sa1.values[1].referenceValue === DOCROOT + '/billingCheckouts/txn_1', sa1);
  const shape = (over) => { const q = JSON.parse(JSON.stringify(C.keysQuery(['h:H1']))); Object.assign(q.structuredQuery, over); return q; };
  const BAD = [
    ['no limit', shape({ limit: undefined })], ['a limit of 500', shape({ limit: 500 })],
    ['a composite filter', shape({ where: { compositeFilter: { op: 'AND', filters: [] } } })],
    ['a field filter with a composite filter beside it', shape({ where: { fieldFilter: { field: { fieldPath: 'keys' }, op: 'EQUAL', value: {} }, compositeFilter: { op: 'AND', filters: [] } } })],
    ['two collections', shape({ from: [{ collectionId: 'a' }, { collectionId: 'b' }] })], ['every collection group', shape({ from: [{ collectionId: 'a', allDescendants: true }] })],
    ['an inequality op not on the list', shape({ where: { fieldFilter: { field: { fieldPath: 'x' }, op: 'NOT_EQUAL', value: {} } } })],
    ['ordered by another field', shape({ orderBy: [{ field: { fieldPath: 'other' } }] })],
    ['a field filter with no field', shape({ where: { fieldFilter: { op: 'EQUAL', value: {} } } })],
  ];
  for (const [label, q] of BAD) ok('15. refused: ' + label, !C.queryShapeOk(q));

  /* 16. The pending picker, against the query it is paired with (the query evaluated in memory here; PR4's
     sweep suite runs it on the Firestore emulator). */
  say('\n16. pending picker');
  const evalQuery = (docs, body) => {
    const q = body.structuredQuery, ff = q.where.fieldFilter, lo = Number(ff.value.integerValue);
    let rowsQ = docs.filter((d) => Number.isFinite(d.pendingAt) && (ff.op === 'GREATER_THAN' ? d.pendingAt > lo : d.pendingAt >= lo));
    rowsQ.sort((x, y) => (x.pendingAt - y.pendingAt) || (x.txn < y.txn ? -1 : x.txn > y.txn ? 1 : 0));
    if (q.startAt) {
      const at = Number(q.startAt.values[0].integerValue), name = q.startAt.values[1].referenceValue.split('/').pop();
      rowsQ = rowsQ.filter((d) => d.pendingAt > at || (d.pendingAt === at && d.txn > name));
    }
    return rowsQ.slice(0, q.limit);
  };
  /* One sweep tick as PR4 runs it: the page after the cursor and, when it is short, the page from the start. */
  const tick = (docs, cursor, now) => {
    const a1 = evalQuery(docs, C.pendingQuery(cursor, now, DOCROOT));
    const rowsT = a1.length < C.PENDING_PAGE && cursor ? a1.concat(evalQuery(docs, C.pendingQuery(null, now, DOCROOT))) : a1;
    return Object.assign(C.pickPending(rowsT, cursor, now), { read: rowsT.length, pages: rowsT === a1 ? 1 : 2 });
  };
  const fresh = (n, start) => Array.from({ length: n }, (_, i) => ({ txn: 'txn_' + String(start + i).padStart(5, '0'), pendingAt: NOW - 6 * DAY + (start + i) * 1000 }));
  for (const n of [31, 61, 95]) {
    const docs = fresh(n, 0);
    const ticks = Math.ceil(n / 30);
    let cursor = null, seq = [], maxIds = 0, maxRead = 0;
    for (let t = 0; t < ticks * 3; t++) { const out = tick(docs, cursor, NOW); seq = seq.concat(out.ids); cursor = out.cursor; maxIds = Math.max(maxIds, out.ids.length); maxRead = Math.max(maxRead, out.read); }
    const firstN = seq.slice(0, n);
    ok('16. ' + n + ' pending: every one is checked within ' + ticks + ' ticks, none twice before all have been', new Set(firstN).size === n && seq.slice(0, ticks * 30).length >= n, seq.slice(0, 40));
    let windowsOk = true;
    for (let s = 0; s + ticks * 30 <= seq.length; s += 30) windowsOk = windowsOk && new Set(seq.slice(s, s + ticks * 30)).size === n;
    ok('16. ' + n + ' pending: and in every run of ' + ticks + ' ticks after that, each one again', windowsOk);
    ok('16. ' + n + ' pending: never more than 30 ids a tick, never more than 60 rows read', maxIds <= 30 && maxRead <= 60, { maxIds, maxRead });
  }
  const stale = Array.from({ length: 5000 }, (_, i) => ({ txn: 'txn_s' + String(i).padStart(5, '0'), pendingAt: NOW - 8 * DAY - i * 1000 }));
  const mixed = stale.concat(fresh(31, 0));
  let out = tick(mixed, null, NOW);
  ok('16. 5,000 records older than 7 days and 31 fresh: the query reads 30, all fresh, none stale', out.read === 30 && out.ids.every((x) => !x.startsWith('txn_s')), out);
  out = tick(mixed, out.cursor, NOW);
  ok('16. and the next tick reads at most 60, takes the 31st, then wraps, still none stale', out.read <= 60 && out.ids[0] === 'txn_00030' && out.ids.every((x) => !x.startsWith('txn_s')), out);
  ok('16. pickPending alone drops a record older than 7 days, whatever the query returned', C.pickPending([{ txn: 'old', pendingAt: NOW - 7 * DAY }, { txn: 'new', pendingAt: NOW - 7 * DAY + 1 }], null, NOW).ids.join() === 'new');
  ok('16. and never takes more than 30 from a long list', C.pickPending(fresh(100, 0), null, NOW).ids.length === 30);
  ok('16. a record bound since (no pendingAt) is not taken', C.pickPending([{ txn: 'b' }, { txn: 'c', pendingAt: NOW - DAY }], null, NOW).ids.join() === 'c');
  const grow = fresh(40, 0);
  let cur = tick(grow, null, NOW).cursor;
  grow.push(...fresh(5, 40));
  const after2 = tick(grow, cur, NOW);
  ok('16. records added mid-cycle are reached in order after the cursor', after2.ids.slice(0, 15).join() === fresh(15, 30).map((x) => x.txn).join(), after2.ids);
  /* Fewer than a page left and the cursor mid-set: the page after the cursor and the page from the start overlap. */
  const ten = fresh(10, 0);
  const mid = tick(ten, { at: ten[4].pendingAt, txn: ten[4].txn }, NOW);
  ok('16. 10 pending, the cursor at the 5th: both pages are read and overlap, and each id is taken once (all 10, the 6th first)',
    mid.pages === 2 && mid.read === 15 && mid.ids.length === 10 && new Set(mid.ids).size === 10 && mid.ids[0] === ten[5].txn && mid.ids[9] === ten[4].txn, mid);
  ok('16. nothing pending: no ids, the cursor kept', (() => { const o = C.pickPending([], { at: 5, txn: 't' }, NOW); return o.ids.length === 0 && !!o.cursor && o.cursor.txn === 't'; })());

  /* 17. The pay page's CSP. */
  say('\n17. cspHeaders');
  const CSS = 'sha256-' + nodeCrypto.createHash('sha256').update('body{color:#222}').digest('base64');
  const INIT = 'sha256-' + nodeCrypto.createHash('sha256').update('Paddle.Initialize({})').digest('base64');
  ok('17. cspHash matches node:crypto', (await C.cspHash('body{color:#222}')) === CSS);
  const j = (a, sep) => (Array.isArray(a) ? a.join(sep === undefined ? ',' : sep) : '(missing)');
  const parse = (pol) => Object.fromEntries(String(pol || '').split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map((d) => [d[0], d.slice(1)]));
  const srcMatch = (srcs, url) => {
    const u = new URL(url);
    return (srcs || []).some((s) => {
      if (s === "'self'") return u.origin === 'https://pay.little-cubby.com';
      if (s === '*') return true;
      if (/^[a-z]+:$/.test(s)) return u.protocol === s;   // a scheme source allows every host
      if (/^'/.test(s)) return false;
      const mm = /^(https?:)\/\/(\*\.)?([^/:]+)$/.exec(s);
      if (!mm || mm[1] !== u.protocol) return false;
      return mm[2] ? u.hostname.endsWith('.' + mm[3]) : u.hostname === mm[3];
    });
  };
  const allows = (pol, dir, url) => { const p = parse(pol); return srcMatch(p[dir] || p['default-src'], url); };
  const strict = C.cspHeaders('strict', { css: CSS });
  const sp = parse(strict['Content-Security-Policy']);
  ok('17. strict is ENFORCED (not report-only) and has no script source at all', !!strict['Content-Security-Policy'] && !strict['Content-Security-Policy-Report-Only'] &&
    !sp['script-src'] && !sp['script-src-elem'] && j(sp['default-src']) === "'none'", strict);
  ok('17. strict: no host can run a script, the zone\'s own or any other', !allows(strict['Content-Security-Policy'], 'script-src', 'https://static.cloudflareinsights.com/beacon.min.js') &&
    !allows(strict['Content-Security-Policy'], 'script-src', 'https://cdn.paddle.com/paddle/v2/paddle.js'));
  ok('17. strict: the style hash, self images, no base, no forms, no framing, reports to /csp-report', j(sp['style-src']) === "'" + CSS + "'" && j(sp['img-src']) === "'self'" &&
    j(sp['base-uri']) === "'none'" && j(sp['form-action']) === "'none'" && j(sp['frame-ancestors']) === "'none'" && j(sp['report-uri']) === '/csp-report' &&
    j(sp['report-to']) === 'csp' && strict['Reporting-Endpoints'] === 'csp="/csp-report"', sp);
  const ga = C.cspHeaders('golive-a', { css: CSS, init: INIT });
  const enforced = ga['Content-Security-Policy'], ro = ga['Content-Security-Policy-Report-Only'];
  const ep = parse(enforced);
  ok('17. golive-a: script-src is Paddle\'s CDN and the initializer hash, never a wildcard', j(ep['script-src'], ' ') === "https://cdn.paddle.com '" + INIT + "'" && !/\*/.test(j(ep['script-src'], ' ')), ep['script-src']);
  const EVIL = ['https://evil.example.com/x', 'https://paddle.com.evil.example/x', 'https://evilpaddle.com/x', 'http://checkout.paddle.com/x', 'https://static.cloudflareinsights.com/beacon.min.js'];
  const holes = [];
  for (const dir of ['script-src', 'frame-src', 'connect-src', 'img-src', 'style-src', 'font-src', 'object-src', 'media-src', 'worker-src']) for (const u of EVIL) if (allows(enforced, dir, u)) holes.push(dir + ' ' + u);
  ok('17. golive-a blocks every non-Paddle host in every directive (look-alikes and http too)', holes.length === 0, holes);
  ok('17. companion: Paddle.js loads, and Paddle\'s checkout frame, API and images work', allows(enforced, 'script-src', 'https://cdn.paddle.com/paddle/v2/paddle.js') &&
    allows(enforced, 'frame-src', 'https://buy.paddle.com/x') && allows(enforced, 'connect-src', 'https://checkout-service.paddle.com/x') && allows(enforced, 'img-src', 'https://cdn.paddle.com/i.png'));
  ok('17. golive-a reports each Paddle host it uses: the report-only twin allows only self in frame, connect, img, style',
    !!ro && !allows(ro, 'frame-src', 'https://buy.paddle.com/x') && !allows(ro, 'connect-src', 'https://checkout-service.paddle.com/x') && !allows(ro, 'img-src', 'https://cdn.paddle.com/i.png') &&
    allows(ro, 'script-src', 'https://cdn.paddle.com/paddle/v2/paddle.js') && j(parse(ro)['report-uri']) === '/csp-report', ro);
  ok('17. no other mode is built (the exact-host pin was dropped)', throws(() => C.cspHeaders('pinned', { css: CSS, init: INIT })) && throws(() => C.cspHeaders('', { css: CSS })));
  ok('17. a missing or malformed hash throws', throws(() => C.cspHeaders('strict', {})) && throws(() => C.cspHeaders('strict', { css: 'sha256-short' })) && throws(() => C.cspHeaders('golive-a', { css: CSS })));

  /* 18. POST /csp-report. */
  say('\n18. CSP reports');
  const legacy = JSON.stringify({ 'csp-report': { 'document-uri': 'https://pay.little-cubby.com/done?_ptxn=txn_secret', 'effective-directive': 'script-src-elem',
    'blocked-uri': 'https://static.cloudflareinsights.com/beacon.min.js?token=abc#frag', 'script-sample': 'alert(document.cookie)', 'original-policy': "default-src 'none'" } });
  let rp = C.parseCspReport('application/csp-report', legacy);
  ok('18. a legacy report logs directive and origin only (no path, query, page or sample)', rp.status === 204 && rp.lines.length === 1 &&
    rp.lines[0] === 'csp_report script-src-elem https://static.cloudflareinsights.com', rp);
  const modern = JSON.stringify([{ type: 'csp-violation', url: 'https://pay.little-cubby.com/', body: { documentURL: 'https://pay.little-cubby.com/?x=1', effectiveDirective: 'frame-src',
    blockedURL: 'https://buy.paddle.com:8443/checkout/x?y=1', sample: 'z' } }, { type: 'deprecation', body: {} }, { type: 'csp-violation', body: { effectiveDirective: 'script-src', blockedURL: 'inline' } }]);
  rp = C.parseCspReport('application/reports+json; charset=utf-8', modern);
  ok('18. Reporting API batches: each csp-violation, its origin with the port, keywords kept', rp.status === 204 && rp.lines.join('|') === 'csp_report frame-src https://buy.paddle.com:8443|csp_report script-src inline', rp);
  ok('18. data: and blob: become keywords; a strange scheme becomes other', C.parseCspReport('application/csp-report', JSON.stringify({ 'csp-report': { 'effective-directive': 'img-src', 'blocked-uri': 'data:image/png;base64,AAAA' } })).lines[0] === 'csp_report img-src data' &&
    C.parseCspReport('application/csp-report', JSON.stringify({ 'csp-report': { 'effective-directive': 'img-src', 'blocked-uri': 'blob:https://x/1' } })).lines[0] === 'csp_report img-src blob' &&
    C.parseCspReport('application/csp-report', JSON.stringify({ 'csp-report': { 'effective-directive': 'img-src', 'blocked-uri': 'javascript:alert(1)' } })).lines[0] === 'csp_report img-src other');
  rp = C.parseCspReport('application/csp-report', JSON.stringify({ 'csp-report': { 'effective-directive': 'script-src\ncsp_report fake https://x', 'blocked-uri': 'https://a.example\n.com/x' } }));
  ok('18. a line break in a report stays inside its one log line (one directive token, one origin token)', rp.lines.length === 1 && /^csp_report [a-z-]+ [^\s]+$/.test(rp.lines[0]), rp);
  rp = C.parseCspReport('application/csp-report', JSON.stringify({ 'csp-report': { 'effective-directive': 'made-up-src', 'blocked-uri': 'https://x.example/' } }));
  ok('18. a directive not on the list is logged as other', rp.lines[0] === 'csp_report other https://x.example', rp);
  ok('18. more than 8 KB: 413, nothing logged', C.parseCspReport('application/csp-report', '{"csp-report":{"blocked-uri":"' + 'a'.repeat(9 * 1024) + '"}}').status === 413);
  ok('18. companion: just under 8 KB is read', C.parseCspReport('application/csp-report', JSON.stringify({ 'csp-report': { 'effective-directive': 'img-src', 'blocked-uri': 'https://a.example/' + 'a'.repeat(8000) } })).status === 204);
  ok('18. another content type: 415; not JSON: 400', C.parseCspReport('text/plain', legacy).status === 415 && C.parseCspReport('application/json', legacy).status === 415 &&
    C.parseCspReport('application/csp-report', '{nope').status === 400);
  ok('18. at most 10 lines a body', C.parseCspReport('application/reports+json', JSON.stringify(Array.from({ length: 25 }, () => ({ type: 'csp-violation', body: { effectiveDirective: 'img-src', blockedURL: 'https://x.example/' } })))).lines.length === 10);

  /* 19. Static scans of the Paddle modules, each with a staged companion. */
  say('\n19. static scans');
  const files = billingSources(src);
  ok('19. the scan reads paddle-core.js (' + files.map((x) => x.file).join(', ') + ')', files.some((x) => x.file === 'paddle-core.js' && x.src === src));
  const found = scan(files);
  ok('19. no Paddle module puts a precondition in a query string, or a second filter, or leaves a query unbounded, or names a route outside the router', found.length === 0, found);
  const plant = (body) => scan([{ file: 'planted.js', src: body }]).map((x) => x.why);
  const PRE = 'a precondition in a query string';
  ok('19. staged: a query-string precondition is flagged, however the URL is built', plant("fetch(base + '?currentDocument.updateTime=' + t, { method: 'PATCH' })").includes(PRE) &&
    plant("u.searchParams.set('x', 1); url += '&currentDocument.exists=false';").includes(PRE) &&
    plant("u.searchParams.set('currentDocument.updateTime', t);").includes(PRE) &&
    plant("const q = new URLSearchParams({ 'currentDocument.exists': 'false' });").includes(PRE) &&
    plant('const u = `${base}/households/${hid}?mask.fieldPaths=pro&currentDocument.updateTime=${t}`;').includes(PRE));
  ok('19. companion: a precondition in a commit body, or a property read after a string, is not', plant("writes: [{ update: doc, currentDocument: { updateTime: u } }]").length === 0 &&
    plant("const s = 'seen ' + w.currentDocument.exists;").length === 0);
  ok('19. staged: two field filters, a composite filter, no limit, a structuredQuery held in a variable: each flagged',
    plant("{ structuredQuery: { from: [], where: { fieldFilter: {} , x: { fieldFilter: {} } }, limit: 5 } }").some((w) => /2 field filters/.test(w)) &&
    plant("{ structuredQuery: { from: [], where: { compositeFilter: { filters: [] } }, limit: 5 } }").includes('a compositeFilter') &&
    plant("{ structuredQuery: { from: [], where: { fieldFilter: {} } } }").includes('a structuredQuery with no limit') &&
    plant("const body = { structuredQuery: sq };").includes('a structuredQuery that is not a literal the scan can read') &&
    plant("body.structuredQuery = { from: [], where: { fieldFilter: {} } };").includes('a structuredQuery with no limit') &&
    plant("body.structuredQuery = sq;").includes('a structuredQuery that is not a literal the scan can read'));
  ok('19. companion: reading or comparing a structuredQuery is not a query', plant("const q = body && body.structuredQuery; if (q.structuredQuery === x) {}").length === 0);
  ok('19. companion: one field filter with a limit passes', plant("{ structuredQuery: { from: [{ collectionId: 'x' }], where: { fieldFilter: { field: { fieldPath: 'a' } } }, limit: 3 } }").length === 0);
  ok('19. staged: a route string in a non-route module is flagged, and allowed in the router',
    plant("const u = base + '/checkout';").includes('a route string outside the router') && scan([{ file: ROUTER, src: "if (p === '/checkout') {}" }]).length === 0 &&
    plant("const p = '/customers/x/portal-sessions';").length === 0);
  ok('19. paddle-core imports nothing, re-exports nothing, requires nothing, fetches nothing and reads no process.env', coreFindings(src).length === 0, coreFindings(src));
  const STAGED_CORE = [['an import', "import { x } from './y.js';"], ['an import', "import * as y from './y.js';"], ['an import', "import './side-effect.js';"],
    ['a dynamic import', "const y = await import('./y.js');"], ['a re-export', "export { x } from './y.js';"], ['a re-export', "export * from './y.js';"],
    ['a re-export', "export {\n  x,\n  y as z,\n} from './y.js';"], ['a require', "const y = require('y');"], ['a fetch', "await fetch(url);"],
    ['process.env', 'const k = process.env.PADDLE_API_KEY;']];
  ok('19. staged: each of those is flagged by the same scan', STAGED_CORE.every(([why, body]) => coreFindings('/* x */\n' + body + '\n').includes(why)),
    STAGED_CORE.filter(([why, body]) => !coreFindings('/* x */\n' + body + '\n').includes(why)));
  const PLAIN = "/* Imports nothing; import here means nothing. */\nexport const prefetch = (x) => x;\nexport function refetchLater() {}\nexport { prefetch as pf };\nconst from = 'x';\n";
  ok('19. companion: an export, a local export list, the word "imports" in a comment, and a name ending in fetch are not', coreFindings(PLAIN).length === 0, coreFindings(PLAIN));

  return { pass, fail };
}

/* Self-test: each break must turn the suite red. Each runs from a temp copy of paddle-core.js, never the repo, so a
   killed run leaves nothing broken behind. An unaltered copy must pass first; a copy that fails to load is never
   counted as caught. */
const BREAKS = [
  ['only the first h1 is checked', 'for (const h of sig.h1) ok = sameHex(h, want) || ok;', 'ok = sameHex(sig.h1[0], want);'],
  ['the body is signed without ts', "const head = enc(sig.ts + ':');", "const head = enc('');"],
  ['any well-formed signature is accepted', '  for (const h of sig.h1) ok = sameHex(h, want) || ok;\n  return ok;', '  return true;'],
  ['the signature check accepts an empty secret', "if (!sig || typeof secret !== 'string' || !secret) return false;", 'if (!sig) return false;'],
  ['the version short-circuit is dropped', 'return v !== null && Number.isFinite(storedVersion) && v <= storedVersion;', 'return false;'],
  ['an older event is applied', 'if (incoming.version < stored.version) return \'skip\';', ''],
  ['canceled is not terminal', "if (stored.status === 'canceled' && incoming.status !== 'canceled') return 'skip';", ''],
  ['versions lose their microseconds', "return ms * 1000 + Number(((m[2] || '') + '000000').slice(0, 6));", "return ms * 1000 + Number(((m[2] || '') + '000000').slice(0, 3)) * 1000;"],
  ['a trialing subscription is trusted as entitled', "(s.status === 'trialing' && s.trialOk === true)", "(s.status === 'trialing')"],
  ['past_due is always entitled', "(s.status === 'past_due' && s.paidOnce === true)", "(s.status === 'past_due')"],
  ['a discount is ignored', 'if (!s || s.discountOk !== true || s.priceOk', 'if (!s || s.priceOk'],
  ['an unknown price is entitled', "s.discountOk !== true || s.priceOk !== true || s.householdGone", "s.discountOk !== true || s.householdGone"],
  ['a gone household is entitled', " || s.householdGone === true || s.refundEnded === true) return false;", " || s.refundEnded === true) return false;"],
  ['a full refund leaves Pro on', " || s.refundEnded === true) return false;", ') return false;'],
  ['paidOnce is set by a trial', "return prev === true || status === 'active';", "return prev === true || status === 'active' || status === 'trialing';"],
  ['the household key is dropped', "const keys = ['h:' + hid, 'u:' + payerUid];", "const keys = ['u:' + payerUid];"],
  ['the payer key is dropped', "const keys = ['h:' + hid, 'u:' + payerUid];", "const keys = ['h:' + hid];"],
  ['the customer key is dropped', "keys.push('c:' + customerId); }", '}'],
  ['the subscription counts against itself', 'p && p.id !== selfSubId && Array.isArray(p.keys)', 'p && Array.isArray(p.keys)'],
  ['eligibility reads records the Worker did not bind', "Array.isArray(p.keys) && p.keys.some((k) => want.has(k))", "(Array.isArray(p.keys) ? p.keys : ['h:' + p.hid, 'c:' + p.customer_id]).some((k) => want.has(k))"],
  ['returning households get the trial price', "return eligible === true ? { priceId: p.trial, trial: true } : { priceId: p.noTrial, trial: false };", 'return { priceId: p.trial, trial: true };'],
  ['a mismatched customer keeps the portal', "portalCustomer: customerMatch ? record.customerId : null", 'portalCustomer: f.customerId'],
  ['the keys come from the subscription', "const keys = subKeys(record.hid, record.uid, record.customerId || null);", "const keys = subKeys(record.hid, record.uid, f.customerId || null);"],
  ['a price mismatch keeps the trial', "const trialOk = record.trial === true && priceMatch && customerMatch && !prior;", "const trialOk = record.trial === true && customerMatch && !prior;"],
  ['a customer mismatch keeps the trial', "const trialOk = record.trial === true && priceMatch && customerMatch && !prior;", "const trialOk = record.trial === true && priceMatch && !prior;"],
  ['an ineligible trial is not cancelled', "cancel = { reason: 'ineligible_trial', when: 'immediately' };", ''],
  ['an unexpected discount raises no alarm', "if (!dOk) alarms.push('discount');", ''],
  ['an unbuilt policy value is accepted', "if (policy[key] !== BUILT[key]) throw", 'if (false) throw'],
  ['the production project may be a sandbox project', "if (p.includes(PROD_PROJECT)) throw new Error('policy: the production project can never be a sandbox project');", ''],
  ['active without a future until', 'const active = entitled(best) && until > now;', 'const active = entitled(best);'],
  ['updatedAt is not bumped', "updatedAt: Math.max(now, (current && Number.isFinite(current.updatedAt) ? current.updatedAt : 0) + 1),", 'updatedAt: now,'],
  ['the customer is written into pro', "payer: String(best.payerUid || ''),", "payer: String(best.payerUid || ''), customer: String(best.portalCustomer || ''),"],
  ['entitled records do not come first', 'if (ents.length) {', 'if (false) {'],
  ['two entitled raise no alarm', "if (ents.length > 1) alarms.push('dup_live');", ''],
  ['a gone household is projected', "const live = (subs || []).filter((s) => s && s.householdGone !== true);", 'const live = (subs || []).filter(Boolean);'],
  ['a full refund does not end Pro', "endsPro: full, cancel: full ? { reason: 'refund', when: 'immediately' } : null", 'endsPro: false, cancel: null'],
  ['a refund waiting for approval acts', "if (a.status !== 'approved') return none;", ''],
  ['chargebacks are ignored', "if (a.action === 'chargeback' || a.action === 'chargeback_warning') {", 'if (false) {'],
  ['a deletion cancels paused at period end', "if (status === 'canceled') return null;\n  if (reason === 'deletion') {\n    const t = deletionTiming(policy);\n    return Object.prototype.hasOwnProperty.call(t, status) ? t[status] : 'immediately';",
    "if (status === 'canceled') return null;\n  if (reason === 'deletion') {\n    const t = deletionTiming(policy);\n    return status === 'paused' ? 'next_billing_period' : Object.prototype.hasOwnProperty.call(t, status) ? t[status] : 'immediately';"],
  ['an intent alone cancels', "if (gone || (f.intent === true && f.payerIsMember === false)) reasons.push('deletion');", "if (gone || f.intent === true) reasons.push('deletion');"],
  ['a scheduled cancel is cancelled again', "f.status === 'canceled' || f.cancelScheduled !== false) return none;", "f.status === 'canceled') return none;"],
  ['the ineligible-trial premise is not re-checked', "if (f.ineligibleTrialIntent === true && f.status === 'trialing' && f.trialOk === false) reasons.push('ineligible_trial');", "if (f.ineligibleTrialIntent === true) reasons.push('ineligible_trial');"],
  ['a deletion beats an immediate reason', "return { cancel: all.find((c) => c.when === 'immediately') || all[0], alarm: null };", "return { cancel: all[all.length - 1], alarm: null };"],
  ['an orphaned payer raises no alarm', "if (f.household === 'live' && f.payerIsMember === false && f.intent === false) return orphanAction(policy);", ''],
  ['envCheck drops the live project check', "if (project !== PROD_PROJECT) return bad('project');", ''],
  ['envCheck drops the sandbox project check', "if (!project || project === PROD_PROJECT || !sandbox.includes(project)) return bad('project');", "if (!project) return bad('project');"],
  ['envCheck drops the live key prefix', "if (!key.startsWith('pdl_live_apikey_')) return bad('key');", ''],
  ['envCheck drops the client token check', "if (token && !token.startsWith('live_')) return bad('client_token');", ''],
  ['envCheck ignores a retired secret', "for (const r of RETIRED) if (e[r] !== undefined) return bad('retired_secret');", ''],
  ['envCheck reads the sandbox list from env', 'const sandbox = sandboxProjects(policy);', "const sandbox = String((env && env['SANDBOX_PROJECTS']) || 'demo-cubby,little-log-a9caa').split(',');"],
  ['the /64 cut is dropped', "return groups.slice(0, keep).map((g) => parseInt(g, 16).toString(16)).join(':') + '::/' + (keep * 16);", "return groups.map((g) => parseInt(g, 16).toString(16)).join(':');"],
  ['activate is allowed', "  ['POST', /^\\/subscriptions\\/sub_[a-z\\d]{26}\\/cancel$/, 'subscription.write'],", "  ['POST', /^\\/subscriptions\\/sub_[a-z\\d]{26}\\/(cancel|activate)$/, 'subscription.write'],"],
  ['a seventh permission', "'subscription.read', 'subscription.write', 'customer_portal_session.write']);", "'subscription.read', 'subscription.write', 'customer_portal_session.write', 'notification.read']);"],
  ['the pending cursor is ignored', 'const after = c ? inWindow.filter((r) => cmpAt(r, c) > 0) : inWindow;', 'const after = inWindow;'],
  ['the page is above 30', 'export const PENDING_PAGE = 30;', 'export const PENDING_PAGE = 31;'],
  ['the 7-day window is dropped in the picker', "!Number.isFinite(r.pendingAt) || !(r.pendingAt > floor) || seen.has(r.txn)", '!Number.isFinite(r.pendingAt) || seen.has(r.txn)'],
  ['the pending query has no floor', "where: { fieldFilter: { field: { fieldPath: 'pendingAt' }, op: 'GREATER_THAN', value: { integerValue: String(floor) } } },", "where: { fieldFilter: { field: { fieldPath: 'pendingAt' }, op: 'GREATER_THAN', value: { integerValue: '0' } } },"],
  ['the pending query is unbounded', '    limit: PENDING_PAGE,\n', ''],
  ['the shape check allows a composite filter', "if (keys.length !== 1 || keys[0] !== 'fieldFilter') return false;", ''],
  ['a wildcard in script-src', "const script = 'script-src ' + PADDLE_SCRIPT + ' ' + init;", "const script = 'script-src ' + PADDLE_HOSTS + ' ' + init;"],
  ['strict is sent report-only', "out['Content-Security-Policy'] = [\"default-src 'none'\", 'style-src ' + css, \"img-src 'self'\"].concat(tail).join('; ');",
    "out['Content-Security-Policy-Report-Only'] = [\"default-src 'none'\", 'style-src ' + css, \"img-src 'self'\"].concat(tail).join('; ');"],
  ['strict gains a script source', "out['Content-Security-Policy'] = [\"default-src 'none'\", 'style-src ' + css,", "out['Content-Security-Policy'] = [\"default-src 'none'\", 'script-src ' + PADDLE_SCRIPT, 'style-src ' + css,"],
  ['golive-a allows any https host for connections', "'connect-src ' + PADDLE_HOSTS,", "'connect-src https:',"],
  ['the report-only twin allows Paddle hosts (nothing is reported)', "\"frame-src 'self'\", \"connect-src 'self'\",", "'frame-src ' + PADDLE_HOSTS, 'connect-src ' + PADDLE_HOSTS,"],
  ['the full blocked URL is logged', "return /^[a-z]+:\\/\\/[a-z0-9.\\-[\\]:]+$/.test(u.origin) ? u.origin : 'other';", 'return u.href;'],
  ['a report body has no size cap', 'if (bytes > CSP_REPORT_MAX) return { status: 413, lines: [] };', ''],
  ['any content type is read', "if (ct !== 'application/csp-report' && ct !== 'application/reports+json') return { status: 415, lines: [] };", ''],
  ['any directive is logged as sent', 'return DIRECTIVES.has(d) ? d : \'other\'; };', "return String(v || ''); };"],
  ['a query-string precondition is planted', "export const PENDING_PAGE = 30;", "export const PENDING_PAGE = 30;\nexport const patchUrl = (n, t) => n + '?currentDocument.updateTime=' + t;"],
  ['a policy key is read from env', 'const sandbox = sandboxProjects(policy);', 'const sandbox = sandboxProjects(policy) || env.SANDBOX_PROJECTS;'],
  /* Breaks that each row of the tables above must see red at least once (the companions included: an
     over-refusal is a defect too). */
  ['POLICY is not frozen', 'const deepFreeze = (o) => {', 'const deepFreeze = (o) => o; const unused = (o) => {'],
  ['a default changed in POLICY only', "trialing: 'next_billing_period', active: 'next_billing_period', past_due: 'immediately', paused: 'immediately',\n  },\n  orphanPayer", "trialing: 'immediately', active: 'next_billing_period', past_due: 'immediately', paused: 'immediately',\n  },\n  orphanPayer"],
  ['checkPolicy takes unknown keys', 'if (extra.length) throw', 'if (false) throw'],
  ['any deletionTiming is accepted', 'if (Object.keys(want).some((k) => t[k] !== want[k]) || Object.keys(t).length !== Object.keys(want).length) throw', 'if (false) throw'],
  ['no policy means the defaults', "  if (!policy || typeof policy !== 'object') throw new Error('policy: pass the policy table');\n  if (policy[key] !== BUILT[key])", "  if (!policy) return BUILT[key];\n  if (policy[key] !== BUILT[key])"],
  ['no policy means the default timing', "  if (!policy || typeof policy !== 'object') throw new Error('policy: pass the policy table');\n  const t = policy.deletionTiming || {};", "  if (!policy) return POLICY.deletionTiming;\n  const t = policy.deletionTiming || {};"],
  ['no policy means the default sandbox list', "  if (!policy || typeof policy !== 'object') throw new Error('policy: pass the policy table');\n  const p = policy.SANDBOX_PROJECTS;", "  if (!policy) return POLICY.SANDBOX_PROJECTS;\n  const p = policy.SANDBOX_PROJECTS;"],
  ['the projection refuses the shipped table', "  choice(policy, 'dupLive');\n  const live", "  choice(policy, 'dupLive'); choice(policy, 'SANDBOX_PROJECTS');\n  const live"],
  ['a version that is not a time is 0', '  if (!m) return null;', '  if (!m) return 0;'],
  ['an unreadable event is short-circuited', 'return v !== null && Number.isFinite(storedVersion) && v <= storedVersion;', 'return !(v > storedVersion);'],
  ['nothing stored skips', "  if (!stored) return 'apply';", "  if (!stored) return 'skip';"],
  ['an event with no version is applied', "  if (!incoming || !Number.isFinite(incoming.version)) return 'skip';", "  if (!incoming) return 'skip';"],
  ['newer skips', "  if (incoming.version > stored.version) return 'apply';", "  if (incoming.version > stored.version) return 'skip';"],
  ['an equal version always skips', "return incoming.fingerprint === stored.fingerprint ? 'skip' : 'apply';", "return 'skip';"],
  ['an equal version always applies', "return incoming.fingerprint === stored.fingerprint ? 'skip' : 'apply';", "return 'apply';"],
  ['canceled never moves', "if (stored.status === 'canceled' && incoming.status !== 'canceled') return 'skip';", "if (stored.status === 'canceled') return 'skip';"],
  ['until ignores a scheduled change', 'const until = (sc && timeMs(sc.effective_at)) || ', 'const until = '],
  ['a scheduled resume counts as ending', "const scheduled = sc && (sc.action === 'cancel' || sc.action === 'pause') ? sc.action : null;", 'const scheduled = sc ? sc.action : null;'],
  ['any status is kept', "status: STATUSES.includes(s.status) ? s.status : 'unknown',", "status: String(s.status || ''),"],
  ['a discount with no id counts as none', ": (s.discount ? 'unknown' : null),", ': null,'],
  ['the fingerprint leaves out the status', 'JSON.stringify([facts.status, facts.customerId,', 'JSON.stringify([facts.customerId,'],
  ['past_due is never entitled', " || (s.status === 'past_due' && s.paidOnce === true);", ';'],
  ['every discount is ok', 'return discountId === null || (Array.isArray(allowedIds) && allowedIds.includes(discountId)); }', 'return true; }'],
  ['no price is a configured price', 'return Array.isArray(priceIds) && priceIds.length > 0 && Array.isArray(configuredIds)', 'return Array.isArray(priceIds) && Array.isArray(configuredIds)'],
  ['an empty household or payer makes keys', "if (!ID.test(String(hid || '')) || !ID.test(String(payerUid || ''))) throw", 'if (false) throw'],
  ['everyone had Pro before', 'return (priorSubs || []).some((p) => p && p.id !== selfSubId', 'return true || (priorSubs || []).some((p) => p && p.id !== selfSubId'],
  ['a plan with half its prices sells', "if (!p || !p.trial || !p.noTrial) throw new Error('prices: no ' + plan + ' prices configured');", "if (!p) throw new Error('prices: no ' + plan + ' prices configured');"],
  ['the configured price list is not asked', 'const pOk = priceOk(f.priceIds, config && config.priceIds);', 'const pOk = true;'],
  ['a listed discount is refused', 'const dOk = discountOk(f.discountId, config && config.discountIds);', 'const dOk = f.discountId === null;'],
  ['an active subscription with no trial is cancelled', "if (f.status === 'trialing' && !trialOk) {", 'if (!trialOk) {'],
  ['a recreated household counts as the same', "  if (doc.createTime !== pinnedCreateTime) return 'gone';\n", ''],
  ['a flagged empty household is live', "    if (people === 0) return 'flagged_empty';\n", ''],
  ['flagged is enough, members or not', "  if (doc.deleteAfter) {\n    const people", "  if (doc.deleteAfter) return 'flagged_empty';\n  if (doc.deleteAfter) {\n    const people"],
  ['members are read as a list only (a map counts as nobody)', "  if (members && typeof members === 'object') return Object.keys(members).length;\n", "  if (members && typeof members === 'object') return 0;\n"],
  ['flagged members that cannot be read count as nobody', "    if (people === null) return 'unknown';\n", "    if (people === null) return 'flagged_empty';\n"],
  ['the purge shell (no members field) keeps its subscription', '  if (members === undefined) return 0;\n', ''],
  ['no members field is someone', '  if (members === undefined) return 0;\n', '  if (members === undefined) return 1;\n'],  ['no pin means gone', "  if (typeof pinnedCreateTime !== 'string' || !pinnedCreateTime) return 'unknown';", "  if (typeof pinnedCreateTime !== 'string' || !pinnedCreateTime) return 'gone';"],
  ['a document with no createTime is gone', "  if (typeof doc.createTime !== 'string' || !doc.createTime) return 'unknown';", "  if (typeof doc.createTime !== 'string' || !doc.createTime) return 'gone';"],
  ['a household not read is gone', "  if (!doc || typeof doc !== 'object') return 'unknown';", "  if (!doc || typeof doc !== 'object') return 'gone';"],
  ['a missing household is not gone', "  if (doc === null) return 'gone';\n", ''],
  ['membership reads the prototype', 'return Object.prototype.hasOwnProperty.call(members, uid);', 'return uid in members;'],
  ['a map member is not found', "  if (members && typeof members === 'object') return Object.prototype.hasOwnProperty.call(members, uid);\n", ''],
  ['members that cannot be read mean not a member', "return Object.prototype.hasOwnProperty.call(members, uid);\n  return null;", "return Object.prototype.hasOwnProperty.call(members, uid);\n  return false;"],
  ['no uid means not a member', "  if (typeof uid !== 'string' || !uid) return null;", "  if (typeof uid !== 'string' || !uid) return false;"],
  ['an unknown household is a deletion', "const gone = f.household === 'gone' || f.household === 'flagged_empty';", "const gone = f.household !== 'live';"],
  ['an unknown household raises the orphan alarm', "if (f.household === 'live' && f.payerIsMember === false && f.intent === false)", "if (f.household !== 'gone' && f.payerIsMember === false && f.intent === false)"],
  ['a second item keeps the trial', 'const priceMatch = f.priceIds.length === 1 && f.priceIds[0] === record.priceId;', 'const priceMatch = f.priceIds[0] === record.priceId;'],
  ['the picker takes one record twice', "!(r.pendingAt > floor) || seen.has(r.txn)) continue;", "!(r.pendingAt > floor)) continue;"],
  ['no records still projects', '  if (!live.length) return { pro: null, same: true, alarms };', '  if (!live.length) return { pro: {}, same: true, alarms };'],
  ['none entitled: the oldest version', '((b.version || 0) - (a.version || 0))', '((a.version || 0) - (b.version || 0))'],
  ['same ignores the fields', 'const same = !!current && KEYS.every((k) => current[k] === pro[k]);', 'const same = !!current;'],
  ['a partial refund ends Pro', "const full = a.type === 'full';", 'const full = true;'],
  ['an adjustment with no subscription acts', '  if (!a.subscription_id) return none;\n', ''],
  ['a canceled subscription is cancelled again', "  if (status === 'canceled') return null;\n  if (reason === 'deletion') {", "  if (reason === 'deletion') {"],
  ['an unbuilt cancel reason cancels at once', "throw new Error('cancel: no cancel is built for ' + reason);", "return 'immediately';"],
  ['the orphan alarm is silent', "return { alarm: 'orphan_payer', cancel: null };", 'return { alarm: null, cancel: null };'],
  ['cancelDue cancels everything', "if (gone || (f.intent === true && f.payerIsMember === false)) reasons.push('deletion');", "reasons.push('deletion');"],
  ['a gone household is not a deletion', "const gone = f.household === 'gone' || f.household === 'flagged_empty';", "const gone = f.household === 'flagged_empty';"],
  ['a flagged empty household is not a deletion', "const gone = f.household === 'gone' || f.household === 'flagged_empty';", "const gone = f.household === 'gone';"],
  ['a payer who left with an intent is not a deletion', "if (gone || (f.intent === true && f.payerIsMember === false)) reasons.push('deletion');", "if (gone) reasons.push('deletion');"],
  ['an ineligible trial is never due', "  if (f.ineligibleTrialIntent === true && f.status === 'trialing' && f.trialOk === false) reasons.push('ineligible_trial');\n", ''],
  ['a full refund is never due', "  if (f.refundIntent === true && f.refundStillFull === true) reasons.push('refund');\n", ''],
  ['a refund intent cancels without the adjustment', "if (f.refundIntent === true && f.refundStillFull === true) reasons.push('refund');", "if (f.refundIntent === true) reasons.push('refund');"],
  ['an unbound subscription is due', "if (!f || f.bound !== true || !STATUSES", "if (!f || !STATUSES"],
  ['a canceled subscription is due', "!STATUSES.includes(f.status) || f.status === 'canceled' || f.cancelScheduled", '!STATUSES.includes(f.status) || f.cancelScheduled'],
  ['an unknown status is due', "if (!f || f.bound !== true || !STATUSES.includes(f.status) || ", "if (!f || f.bound !== true || "],
  ['live answers the sandbox API', "return { ok: true, env: 'live', apiBase: PADDLE_API.live };", "return { ok: true, env: 'live', apiBase: PADDLE_API.sandbox };"],
  ['sandbox answers the live API', "return { ok: true, env: 'sandbox', apiBase: PADDLE_API.sandbox };", "return { ok: true, env: 'sandbox', apiBase: PADDLE_API.live };"],
  ['envCheck drops the sandbox key prefix', "if (!key.startsWith('pdl_sdbx_apikey_')) return bad('key');", ''],
  ['no PADDLE_ENV means live', "  return bad('env');\n}", "  return { ok: true, env: 'live', apiBase: PADDLE_API.live };\n}"],
  ['envCheck drops the sandbox client token check', "if (token && !token.startsWith('test_')) return bad('client_token');", ''],
  ['any live client token is refused', "if (token && !token.startsWith('live_')) return bad('client_token');", "if (token) return bad('client_token');"],
  ['a refusal names the key', "if (!key.startsWith('pdl_live_apikey_')) return bad('key');", "if (!key.startsWith('pdl_live_apikey_')) return bad('key ' + key);"],
  ['IPv4 is cut to a /24', "if (ip.indexOf(':') < 0) return ip;", "if (ip.indexOf(':') < 0) return ip.split('.').slice(0, 3).join('.');"],
  ['a call is missing from the table', "  ['GET', /^\\/transactions$/, 'transaction.write'],\n", ''],
  ['the cursor is included again', '}, { referenceValue: docRoot + \'/billingCheckouts/\' + cursor.txn }], before: false };', '}, { referenceValue: docRoot + \'/billingCheckouts/\' + cursor.txn }], before: true };'],
  ['a query with no limit or a big one passes', '  if (!Number.isInteger(q.limit) || q.limit < 1 || q.limit > QUERY_LIMIT_MAX) return false;\n', ''],
  ['a field filter with no field passes', 'if (!ff || !ff.field || !QUERY_OPS.includes(ff.op)) return false;', 'if (!ff || !QUERY_OPS.includes(ff.op)) return false;\n    if (!ff.field) return true;'],
  ['NOT_EQUAL is allowed', "const QUERY_OPS = ['EQUAL',", "const QUERY_OPS = ['NOT_EQUAL', 'EQUAL',"],
  ['more than one collection passes', "if (!q || !Array.isArray(q.from) || q.from.length !== 1 || q.from[0].allDescendants) return false;", 'if (!q || !Array.isArray(q.from)) return false;'],
  ['any ordering passes', "    if (!(i === 0 && fp === field) && !(fp === '__name__' && i === (q.orderBy.length - 1))) return false;\n", ''],
  ['the picker takes records with no pendingAt', "if (!r || typeof r.txn !== 'string' || !Number.isFinite(r.pendingAt) || !(r.pendingAt > floor) || seen.has(r.txn)) continue;", 'if (!r || seen.has(r.txn)) continue;'],
  ['an empty pick drops the cursor', ': (c ? { at: c.pendingAt, txn: c.txn } : null) };', ': null };'],
  ['cspHash drops the padding', "return 'sha256-' + btoa(bin);", "return 'sha256-' + btoa(bin).replace(/=$/, '');"],
  ['an unknown CSP mode sends only the report endpoint', "throw new Error('csp: unknown mode ' + JSON.stringify(mode));", 'return out;'],
  ['a CSP with no hash is built', "  if (!list.length) throw new Error('csp: a ' + what + ' hash is required');\n", ''],
  ['data: is logged as other', "  if (s.startsWith('data:')) return 'data';\n", ''],
  ['the report cap is 4 KB', 'export const CSP_REPORT_MAX = 8192;', 'export const CSP_REPORT_MAX = 4096;'],
  ['every report in a body is logged', 'found.slice(0, 10).map(', 'found.map('],
  ['plans are read through the prototype', 'const p = prices && Object.prototype.hasOwnProperty.call(prices, plan) ? prices[plan] : null;', 'const p = prices ? prices[plan] : null;'],
  ['the where clause is not checked', "if (keys.length !== 1 || keys[0] !== 'fieldFilter') return false;\n    const ff = w.fieldFilter;\n    if (!ff || !ff.field || !QUERY_OPS.includes(ff.op)) return false;\n    field = ff.field.fieldPath;", 'const ff = w.fieldFilter;\n    field = ff && ff.field ? ff.field.fieldPath : null;'],
  ['golive-a blocks Paddle frames', "[\"default-src 'none'\", script, 'frame-src ' + PADDLE_HOSTS,", "[\"default-src 'none'\", script, \"frame-src 'self'\","],
  ['paddle-core fetches', 'export const PENDING_PAGE = 30;', "export const PENDING_PAGE = 30;\nexport const ping = () => fetch('https://example.com/');"],
  ['a precondition set as a URL parameter is planted', 'export const PENDING_PAGE = 30;', "export const PENDING_PAGE = 30;\nexport const pre = (u, t) => u.searchParams.set('currentDocument.updateTime', t);"],
  ['paddle-core imports at run time', 'export const PENDING_PAGE = 30;', "export const PENDING_PAGE = 30;\nexport const later = () => import('./elsewhere.js');"],
  ['paddle-core reads process.env', 'export const PENDING_PAGE = 30;', 'export const PENDING_PAGE = 30;\nexport const k = () => globalThis.process.env.PADDLE_ENV;'],
];

(async () => {
  const SRC = fs.readFileSync(CORE, 'utf8');
  if (!SELF) {
    console.log('\npaddle-core: the pure rules of the Paddle billing Worker');
    const r = await suite(SRC, false);
    if (r.loadError) { console.log('  FAIL paddle-core.js did not load: ' + r.loadError); r.fail++; }
    console.log('\n' + r.pass + ' passed, ' + r.fail + ' failed');
    console.log('PADDLE-CORE: ' + (r.fail ? 'FAIL' : 'PASS'));
    process.exit(r.fail ? 1 : 0);
  }
  console.log('\npaddle-core self-test: each break in a temp copy of paddle-core.js must turn the suite red');
  let good = true, caught = 0;
  const clean = await suite(SRC, true);
  if (clean.loadError) { good = false; console.log('  FAIL an unaltered copy did not load: ' + clean.loadError); }
  else if (clean.fail) { good = false; console.log('  FAIL an unaltered copy fails ' + clean.fail + ' check(s)'); }
  else console.log('  ok   an unaltered copy passes (' + clean.pass + ' checks)');
  for (const [name, find, repl] of BREAKS) {
    const at = SRC.indexOf(find);
    if (at < 0 || SRC.indexOf(find, at + 1) >= 0) { good = false; console.log('  FAIL anchor missing or not unique for: ' + name); continue; }
    const r = await suite(SRC.replace(find, repl), true);
    if (r.loadError) { good = false; console.log('  FAIL did not load, so not caught: ' + name + ' (' + r.loadError + ')'); }
    else if (r.fail > 0) { caught++; console.log('  ok   caught (' + (r.threw ? 'the suite threw: ' + r.threw.slice(0, 80) : r.fail + ' red') + '): ' + name); }
    else { good = false; console.log('  FAIL not caught: ' + name); }
  }
  console.log('self-test: ' + caught + ' of ' + BREAKS.length + ' breaks caught');
  good = good && caught === BREAKS.length;
  console.log('PADDLE-CORE SELF-TEST: ' + (good ? 'PASS' : 'FAIL'));
  process.exit(good ? 0 : 1);
})().catch((e) => { console.error('threw:', e && e.stack || e); process.exit(1); });
