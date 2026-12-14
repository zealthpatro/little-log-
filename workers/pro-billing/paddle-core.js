/* Cubby Pro on the web, Paddle Billing: the pure rules the billing Worker shares.
 *
 * Pure: no fetch, no storage, no clock (callers pass `now`), and nothing read from env except by envCheck,
 * which reads only the names it checks. Imports nothing, so it runs the same on workerd and in Node.
 *
 * Founder choices live in POLICY, frozen here with the recommended defaults. Every function that acts on a
 * choice takes the policy as an argument, and each choice is built for its chosen value only: any other value
 * throws until that branch is built with its own tests. Nothing in env can change a choice.
 *
 * What is here: the webhook signature check, the version order, entitlement, trial eligibility over the
 * Worker's own keys, the checks made once at bind, the household's state and membership, the household
 * projection, the environment check, the network key, the Paddle permission table, the adjustment rule, when
 * a cancel is due and its timing, the pending-checkout picker and its bounded query, the CSP header builder
 * and the CSP report parser.
 * test/paddle-core.test.js holds the tables and known-answer rows; its --self-test breaks this file.
 */

export const PROD_PROJECT = 'little-log-a9caa';
export const PADDLE_API = Object.freeze({ live: 'https://api.paddle.com', sandbox: 'https://sandbox-api.paddle.com' });

const deepFreeze = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v); return Object.freeze(o); };

/* ---------- the policy table ---------- */
export const POLICY = deepFreeze({
  returning: 'no_trial_price',     // a household or payer that had Pro: sold the price with no trial
  ineligibleTrial: 'cancel',       // a trial that should not have been given: cancelled at once
  deletionTiming: {                // when a deletion cancels, by Paddle status
    trialing: 'next_billing_period', active: 'next_billing_period', past_due: 'immediately', paused: 'immediately',
  },
  orphanPayer: 'alarm',            // the payer is no longer in the household: an alarm, no cancel
  refund: 'end_pro',               // an approved full refund ends Pro (and cancels at once)
  chargeback: 'alarm',             // a chargeback: an alarm, entitlement unchanged
  dupLive: 'alarm',                // two entitled subscriptions for one household: an alarm
  SANDBOX_PROJECTS: ['demo-cubby'],// Firebase projects a sandbox key may run against
});
/* The one value built for each choice, held apart from POLICY so an edit to the table alone is refused. */
const BUILT = Object.freeze({
  returning: 'no_trial_price', ineligibleTrial: 'cancel', orphanPayer: 'alarm', refund: 'end_pro', chargeback: 'alarm', dupLive: 'alarm',
});
const BUILT_TIMING = Object.freeze({ trialing: 'next_billing_period', active: 'next_billing_period', past_due: 'immediately', paused: 'immediately' });
const STATUSES = ['trialing', 'active', 'past_due', 'paused', 'canceled'];

function choice(policy, key) {
  if (!policy || typeof policy !== 'object') throw new Error('policy: pass the policy table');
  if (policy[key] !== BUILT[key]) throw new Error('policy: ' + key + ' = ' + JSON.stringify(policy[key]) + ' is not built');
  return policy[key];
}
function deletionTiming(policy) {
  if (!policy || typeof policy !== 'object') throw new Error('policy: pass the policy table');
  const t = policy.deletionTiming || {};
  const want = BUILT_TIMING;
  if (Object.keys(want).some((k) => t[k] !== want[k]) || Object.keys(t).length !== Object.keys(want).length) throw new Error('policy: deletionTiming is not built');
  return t;
}
function sandboxProjects(policy) {
  if (!policy || typeof policy !== 'object') throw new Error('policy: pass the policy table');
  const p = policy.SANDBOX_PROJECTS;
  if (!Array.isArray(p) || !p.length || !p.every((x) => typeof x === 'string' && /^[a-z][a-z0-9-]{4,29}$/.test(x))) throw new Error('policy: SANDBOX_PROJECTS must list project ids');
  if (p.includes(PROD_PROJECT)) throw new Error('policy: the production project can never be a sandbox project');
  return p;
}
/* Every choice at once: the Worker calls this once with what it will pass everywhere. */
export function checkPolicy(policy) {
  for (const k of Object.keys(BUILT)) choice(policy, k);
  deletionTiming(policy);
  sandboxProjects(policy);
  const known = Object.keys(BUILT).concat(['deletionTiming', 'SANDBOX_PROJECTS']);
  const extra = Object.keys(policy).filter((k) => !known.includes(k));
  if (extra.length) throw new Error('policy: unknown keys ' + extra.join(', '));
  return true;
}

/* ---------- webhook signature (Paddle-Signature: ts=<unix>;h1=<hex>[;h1=<hex>]) ---------- */
export function parseSignatureHeader(header) {
  let ts = null;
  const h1 = [];
  for (const part of String(header || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim(), v = part.slice(eq + 1).trim();
    if (k === 'ts' && /^\d{1,12}$/.test(v)) ts = v;
    else if (k === 'h1' && /^[0-9a-fA-F]{64}$/.test(v)) h1.push(v.toLowerCase());
  }
  return ts && h1.length ? { ts, h1 } : null;
}
const enc = (s) => new TextEncoder().encode(s);
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
function sameHex(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
/* The signed payload is `${ts}:${rawBody}` (the raw bytes as received), HMAC-SHA256 with the destination's
   secret. Any of the h1 values may match: two are sent while a secret is being rotated. */
export async function verifySignature(header, rawBody, secret) {
  const sig = parseSignatureHeader(header);
  if (!sig || typeof secret !== 'string' || !secret) return false;
  const body = typeof rawBody === 'string' ? enc(rawBody) : new Uint8Array(rawBody || []);
  const head = enc(sig.ts + ':');
  const msg = new Uint8Array(head.length + body.length);
  msg.set(head, 0); msg.set(body, head.length);
  const key = await crypto.subtle.importKey('raw', enc(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const want = toHex(await crypto.subtle.sign('HMAC', key, msg));
  let ok = false;
  for (const h of sig.h1) ok = sameHex(h, want) || ok;
  return ok;
}

/* ---------- versions ---------- */
/* Paddle's updated_at as integer microseconds since the epoch, or null when it is not an RFC 3339 time. */
export function versionOf(updatedAt) {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(String(updatedAt || ''));
  if (!m) return null;
  const ms = Date.parse(m[1] + m[3]);
  if (!Number.isFinite(ms)) return null;
  return ms * 1000 + Number(((m[2] || '') + '000000').slice(0, 6));
}
/* An event no newer than the stored version is answered with no Paddle call and no write. */
export function shortCircuit(eventUpdatedAt, storedVersion) {
  const v = versionOf(eventUpdatedAt);
  return v !== null && Number.isFinite(storedVersion) && v <= storedVersion;
}
/* What a fetched subscription does to the stored copy: 'apply' or 'skip'. Older never applies; canceled is
   terminal; an equal version with the same content writes nothing; an equal version with other content
   applies the fetched copy, except that a stored canceled is kept. */
export function applyVerdict(stored, incoming) {
  if (!incoming || !Number.isFinite(incoming.version)) return 'skip';
  if (!stored) return 'apply';
  if (stored.status === 'canceled' && incoming.status !== 'canceled') return 'skip';
  if (incoming.version < stored.version) return 'skip';
  if (incoming.version > stored.version) return 'apply';
  return incoming.fingerprint === stored.fingerprint ? 'skip' : 'apply';
}

/* ---------- a Paddle subscription, reduced to what the Worker uses ---------- */
const timeMs = (s) => { const t = Date.parse(String(s || '')); return Number.isFinite(t) ? t : null; };
export function subFacts(sub) {
  const s = sub || {};
  const sc = s.scheduled_change && typeof s.scheduled_change === 'object' ? s.scheduled_change : null;
  const scheduled = sc && (sc.action === 'cancel' || sc.action === 'pause') ? sc.action : null;
  const until = (sc && timeMs(sc.effective_at)) || (s.current_billing_period && timeMs(s.current_billing_period.ends_at)) || null;
  const priceIds = (Array.isArray(s.items) ? s.items : []).map((it) => it && it.price && it.price.id).filter(Boolean);
  const facts = {
    id: String(s.id || ''),
    status: STATUSES.includes(s.status) ? s.status : 'unknown',
    customerId: s.customer_id ? String(s.customer_id) : null,
    priceIds,
    discountId: s.discount && s.discount.id ? String(s.discount.id) : (s.discount ? 'unknown' : null),
    version: versionOf(s.updated_at),
    until,
    ending: !!scheduled,
  };
  facts.fingerprint = JSON.stringify([facts.status, facts.customerId, priceIds, facts.discountId, until, scheduled,
    s.next_billed_at || null, s.canceled_at || null, s.paused_at || null]);
  return facts;
}

/* ---------- entitlement ---------- */
/* Strictly true flags only, so a missing flag is never entitled. */
export function entitled(s) {
  if (!s || s.discountOk !== true || s.priceOk !== true || s.householdGone === true || s.refundEnded === true) return false;
  return s.status === 'active' || (s.status === 'trialing' && s.trialOk === true) || (s.status === 'past_due' && s.paidOnce === true);
}
/* Set the first time the Worker sees `active`, never unset. */
export function nextPaidOnce(prev, status) { return prev === true || status === 'active'; }
export function discountOk(discountId, allowedIds) { return discountId === null || (Array.isArray(allowedIds) && allowedIds.includes(discountId)); }
export function priceOk(priceIds, configuredIds) {
  return Array.isArray(priceIds) && priceIds.length > 0 && Array.isArray(configuredIds) && priceIds.every((p) => configuredIds.includes(p));
}

/* ---------- trial eligibility over the Worker's own keys ---------- */
const ID = /^[A-Za-z0-9_-]{1,128}$/;
export function subKeys(hid, payerUid, customerId) {
  if (!ID.test(String(hid || '')) || !ID.test(String(payerUid || ''))) throw new Error('keys: hid and uid are required');
  const keys = ['h:' + hid, 'u:' + payerUid];
  if (customerId) { if (!ID.test(String(customerId))) throw new Error('keys: bad customer id'); keys.push('c:' + customerId); }
  return keys;
}
/* Any subscription the Worker bound before (records carrying `keys`), other than this one, sharing a key. */
export function priorFound(keys, priorSubs, selfSubId) {
  const want = new Set(keys);
  return (priorSubs || []).some((p) => p && p.id !== selfSubId && Array.isArray(p.keys) && p.keys.some((k) => want.has(k)));
}
export function trialEligible(who, priorSubs, selfSubId) {
  return !priorFound(subKeys(who.hid, who.uid, who.customerId || null), priorSubs, selfSubId || null);
}
/* The price /checkout sells: prices = { monthly: { trial, noTrial }, annual: { trial, noTrial } }. */
export function checkoutPrice(eligible, plan, prices, policy) {
  choice(policy, 'returning');
  const p = prices && Object.prototype.hasOwnProperty.call(prices, plan) ? prices[plan] : null;
  if (!p || !p.trial || !p.noTrial) throw new Error('prices: no ' + plan + ' prices configured');
  return eligible === true ? { priceId: p.trial, trial: true } : { priceId: p.noTrial, trial: false };
}

/* ---------- the checks made once, when a subscription is first bound to its checkout record ---------- */
/* record: what /checkout stored ({ hid, uid, priceId, trial, customerId }); sub: the subscription fetched from
   Paddle; priorSubs: billingSubs records found by key; config: { priceIds, discountIds }. Eligibility keys and
   the portal customer come only from the record. */
export function bindChecks(record, sub, priorSubs, config, policy) {
  choice(policy, 'ineligibleTrial');
  const f = subFacts(sub);
  const alarms = [];
  const customerMatch = !!record.customerId && f.customerId === record.customerId;
  if (!customerMatch) alarms.push('customer_mismatch');
  const priceMatch = f.priceIds.length === 1 && f.priceIds[0] === record.priceId;
  const pOk = priceOk(f.priceIds, config && config.priceIds);
  if (!priceMatch || !pOk) alarms.push('price_mismatch');
  const dOk = discountOk(f.discountId, config && config.discountIds);
  if (!dOk) alarms.push('discount');
  const keys = subKeys(record.hid, record.uid, record.customerId || null);
  const prior = priorFound(keys, priorSubs, f.id);
  const trialOk = record.trial === true && priceMatch && customerMatch && !prior;
  let cancel = null;
  if (f.status === 'trialing' && !trialOk) {
    alarms.push('ineligible_trial');
    cancel = { reason: 'ineligible_trial', when: 'immediately' };
  }
  return { keys, portalCustomer: customerMatch ? record.customerId : null, priceOk: pOk, discountOk: dOk, trialOk, alarms, cancel };
}

/* ---------- the household ---------- */
/* How many people members holds, as Firestore holds it read into plain values: a map of uid to role (what the app
   writes), or a list. No field at all (undefined) is nobody: the shell the root purge keeps has only deleteAfter,
   deletionRequestedBy and ownerId, and the root's purgeMembersCount reads it the same way. Any other value (null,
   a string, a number) is not a shape the app writes: null, unknown. */
function memberCount(members) {
  if (members === undefined) return 0;
  if (Array.isArray(members)) return members.length;
  if (members && typeof members === 'object') return Object.keys(members).length;
  return null;
}
/* true or false, or null (unknown) when members or the uid cannot be read. Own keys only on a map. No field is
   null here too: only a household flagged for deletion reads a missing field as nobody (householdState). */
export function isMember(members, uid) {
  if (typeof uid !== 'string' || !uid) return null;
  if (Array.isArray(members)) return members.includes(uid);
  if (members && typeof members === 'object') return Object.prototype.hasOwnProperty.call(members, uid);
  return null;
}
/* doc: the household as read ({ createTime, members, deleteAfter }), or null when the read found no document.
   pinnedCreateTime: the createTime stored with the checkout record.
   'gone': no document, or another createTime (recreated under the same id). 'flagged_empty': flagged for
   deletion with nobody in members (an empty map or list, or no members field). 'live': otherwise. 'unknown':
   the facts to tell are missing (no pin, no createTime, a household not read, or a flagged one whose members
   hold a shape the app never writes); never a cancel. */
export function householdState(doc, pinnedCreateTime) {
  if (doc === null) return 'gone';
  if (!doc || typeof doc !== 'object') return 'unknown';
  if (typeof pinnedCreateTime !== 'string' || !pinnedCreateTime) return 'unknown';
  if (typeof doc.createTime !== 'string' || !doc.createTime) return 'unknown';
  if (doc.createTime !== pinnedCreateTime) return 'gone';
  if (doc.deleteAfter) {
    const people = memberCount(doc.members);
    if (people === null) return 'unknown';
    if (people === 0) return 'flagged_empty';
  }
  return 'live';
}

/* households/{hid}.pro, from every billingSubs record of the household. Each sub: { id, status, entitled flags,
   until, version, plan, payerUid, ending, householdGone }. current: the stored pro map (or null).
   Returns { pro, same, alarms }: pro is null when no record counts; same is true when only updatedAt moved. */
export function project(subs, current, now, policy) {
  choice(policy, 'dupLive');
  const live = (subs || []).filter((s) => s && s.householdGone !== true);
  const alarms = [];
  if (!live.length) return { pro: null, same: true, alarms };
  const withEnt = live.map((s) => ({ s, ent: entitled(s) }));
  const ents = withEnt.filter((x) => x.ent);
  if (ents.length > 1) alarms.push('dup_live');
  const cur = current && current.subId ? current.subId : null;
  const untilOf = (s) => (Number.isFinite(s.until) ? s.until : 0);
  let best;
  if (ents.length) {
    best = ents.map((x) => x.s).sort((a, b) => ((b.id === cur) - (a.id === cur)) || (untilOf(b) - untilOf(a)) || (a.id < b.id ? -1 : 1))[0];
  } else {
    best = live.slice().sort((a, b) => ((b.version || 0) - (a.version || 0)) || (a.id < b.id ? -1 : 1))[0];
  }
  const until = untilOf(best);
  const active = entitled(best) && until > now;
  const pro = {
    active, plan: String(best.plan || ''), status: String(best.status || ''), until,
    subId: String(best.id), ending: best.ending === true, payer: String(best.payerUid || ''),
    updatedAt: Math.max(now, (current && Number.isFinite(current.updatedAt) ? current.updatedAt : 0) + 1),
  };
  const KEYS = ['active', 'plan', 'status', 'until', 'subId', 'ending', 'payer'];
  const same = !!current && KEYS.every((k) => current[k] === pro[k]);
  return { pro, same, alarms };
}

/* ---------- refunds and chargebacks ---------- */
/* adj: a Paddle adjustment. Returns what to record and do for a bound subscription. */
export function adjustmentAction(adj, policy) {
  choice(policy, 'refund'); choice(policy, 'chargeback');
  const a = adj || {};
  const last = { action: String(a.action || ''), type: String(a.type || ''), status: String(a.status || ''), at: String(a.updated_at || a.created_at || '') };
  const none = { kind: null, alarm: null, lastAdjustment: null, endsPro: false, cancel: null };
  if (!a.subscription_id) return none;
  if (a.action === 'refund') {
    if (a.status !== 'approved') return none;
    const full = a.type === 'full';
    return { kind: 'refund', alarm: 'refund', lastAdjustment: last, endsPro: full, cancel: full ? { reason: 'refund', when: 'immediately' } : null };
  }
  if (a.action === 'chargeback' || a.action === 'chargeback_warning') {
    return { kind: a.action, alarm: 'chargeback', lastAdjustment: last, endsPro: false, cancel: null };
  }
  return none;
}

/* ---------- cancels ---------- */
/* effective_from for a cancel the Worker makes, or null when there is nothing to cancel. */
export function cancelWhen(reason, status, policy) {
  if (status === 'canceled') return null;
  if (reason === 'deletion') {
    const t = deletionTiming(policy);
    return Object.prototype.hasOwnProperty.call(t, status) ? t[status] : 'immediately';
  }
  if (reason === 'ineligible_trial') { choice(policy, 'ineligibleTrial'); return 'immediately'; }
  if (reason === 'refund') { choice(policy, 'refund'); return 'immediately'; }
  throw new Error('cancel: no cancel is built for ' + reason);
}
/* The payer is no longer a member of the household. */
export function orphanAction(policy) {
  choice(policy, 'orphanPayer');
  return { alarm: 'orphan_payer', cancel: null };
}
/* Whether one bound subscription is due a cancel, decided from reads taken right before the Paddle call. Only
   positive evidence cancels: a missing or unreadable fact never does.
   f: { bound, status and cancelScheduled (from a fresh GET), trialOk (stored at bind), household (householdState),
        intent (billingIntents/{payer} exists), payerIsMember (isMember), ineligibleTrialIntent, refundIntent, refundStillFull }
   Returns { cancel: { reason, when } | null, alarm: string | null }. An immediate reason wins over a deletion's
   period-end timing. */
export function cancelDue(f, policy) {
  choice(policy, 'orphanPayer'); choice(policy, 'chargeback'); choice(policy, 'dupLive');
  const none = { cancel: null, alarm: null };
  if (!f || f.bound !== true || !STATUSES.includes(f.status) || f.status === 'canceled' || f.cancelScheduled !== false) return none;
  const reasons = [];
  if (f.ineligibleTrialIntent === true && f.status === 'trialing' && f.trialOk === false) reasons.push('ineligible_trial');
  if (f.refundIntent === true && f.refundStillFull === true) reasons.push('refund');
  const gone = f.household === 'gone' || f.household === 'flagged_empty';
  if (gone || (f.intent === true && f.payerIsMember === false)) reasons.push('deletion');
  if (reasons.length) {
    const all = reasons.map((reason) => ({ reason, when: cancelWhen(reason, f.status, policy) }));
    return { cancel: all.find((c) => c.when === 'immediately') || all[0], alarm: null };
  }
  if (f.household === 'live' && f.payerIsMember === false && f.intent === false) return orphanAction(policy);
  return none;
}

/* ---------- the environment ---------- */
const RETIRED = ['BILLING_BIND_SECRET'];
/* Every route except the static ones runs only when the Paddle environment, the service account's project and
   the API key's prefix agree. Reads env.PADDLE_ENV, env.PADDLE_API_KEY, env.PADDLE_CLIENT_TOKEN and the
   retired names; never returns or names a value. */
export function envCheck(env, sa, policy) {
  const sandbox = sandboxProjects(policy);
  const bad = (why) => ({ ok: false, code: 'config', why });
  const e = env || {};
  const mode = e.PADDLE_ENV;
  const key = typeof e.PADDLE_API_KEY === 'string' ? e.PADDLE_API_KEY : '';
  const token = typeof e.PADDLE_CLIENT_TOKEN === 'string' ? e.PADDLE_CLIENT_TOKEN : '';
  const project = sa && typeof sa.project_id === 'string' ? sa.project_id : '';
  for (const r of RETIRED) if (e[r] !== undefined) return bad('retired_secret');
  if (mode === 'live') {
    if (project !== PROD_PROJECT) return bad('project');
    if (!key.startsWith('pdl_live_apikey_')) return bad('key');
    if (token && !token.startsWith('live_')) return bad('client_token');
    return { ok: true, env: 'live', apiBase: PADDLE_API.live };
  }
  if (mode === 'sandbox') {
    if (!project || project === PROD_PROJECT || !sandbox.includes(project)) return bad('project');
    if (!key.startsWith('pdl_sdbx_apikey_')) return bad('key');
    if (token && !token.startsWith('test_')) return bad('client_token');
    return { ok: true, env: 'sandbox', apiBase: PADDLE_API.sandbox };
  }
  return bad('env');
}

/* ---------- the network key (a copy of worker.js clientIpKey; test/paddle-core.test.js holds them equal) ---------- */
export function ipKey(request, v6Groups = 4) {
  const ip = String(request.headers.get('CF-Connecting-IP') || '').trim().toLowerCase().split('%')[0];
  if (!ip) return 'unknown';
  if (ip.indexOf(':') < 0) return ip;
  const mapped = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return mapped[1];
  const keep = Math.min(8, Math.max(1, Math.floor(Number(v6Groups)) || 4));
  let s = ip;
  const v4 = s.match(/^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);   // embedded IPv4 tail
  if (v4) s = v4[1] + ((+v4[2] << 8) | +v4[3]).toString(16) + ':' + ((+v4[4] << 8) | +v4[5]).toString(16);
  const halves = s.split('::');
  if (halves.length > 2) return ip;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 2 && head.length + tail.length > 7) return ip;      // '::' must stand for at least one group
  const groups = halves.length === 2 ? head.concat(new Array(8 - head.length - tail.length).fill('0'), tail) : head;
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return ip;   // odd input: key as given
  return groups.slice(0, keep).map((g) => parseInt(g, 16).toString(16)).join(':') + '::/' + (keep * 16);
}

/* ---------- Paddle API permissions ---------- */
/* The six permissions the API key is created with, and the one each call needs. A call not in this table is
   not made. Transaction reads use transaction.write, which includes read. */
export const PADDLE_PERMISSIONS = Object.freeze(['customer.read', 'customer.write', 'transaction.write',
  'subscription.read', 'subscription.write', 'customer_portal_session.write']);
const ENDPOINTS = Object.freeze([
  ['GET', /^\/customers$/, 'customer.read'],
  ['GET', /^\/customers\/ctm_[a-z\d]{26}$/, 'customer.read'],
  ['POST', /^\/customers$/, 'customer.write'],
  ['PATCH', /^\/customers\/ctm_[a-z\d]{26}$/, 'customer.write'],
  ['POST', /^\/customers\/ctm_[a-z\d]{26}\/portal-sessions$/, 'customer_portal_session.write'],
  ['POST', /^\/transactions$/, 'transaction.write'],
  ['GET', /^\/transactions$/, 'transaction.write'],
  ['GET', /^\/subscriptions$/, 'subscription.read'],
  ['GET', /^\/subscriptions\/sub_[a-z\d]{26}$/, 'subscription.read'],
  ['POST', /^\/subscriptions\/sub_[a-z\d]{26}\/cancel$/, 'subscription.write'],
]);
export function permissionFor(method, pathname) {
  const m = String(method || '').toUpperCase(), p = String(pathname || '');
  for (const [mm, re, perm] of ENDPOINTS) if (mm === m && re.test(p)) return perm;
  return null;
}
export const ENDPOINT_COUNT = ENDPOINTS.length;

/* ---------- Firestore queries the billing Worker makes: one field filter, always a limit ---------- */
const QUERY_OPS = ['EQUAL', 'ARRAY_CONTAINS_ANY', 'GREATER_THAN', 'GREATER_THAN_OR_EQUAL'];
export const QUERY_LIMIT_MAX = 201;
/* True when a runQuery body has one collection, at most one field filter, no composite filter, an ordering on
   that field (then __name__) only, and a limit. Such a query needs no composite index and reads a bounded page. */
export function queryShapeOk(body) {
  const q = body && body.structuredQuery;
  if (!q || !Array.isArray(q.from) || q.from.length !== 1 || q.from[0].allDescendants) return false;
  if (!Number.isInteger(q.limit) || q.limit < 1 || q.limit > QUERY_LIMIT_MAX) return false;
  const w = q.where;
  let field = null;
  if (w) {
    const keys = Object.keys(w);
    if (keys.length !== 1 || keys[0] !== 'fieldFilter') return false;
    const ff = w.fieldFilter;
    if (!ff || !ff.field || !QUERY_OPS.includes(ff.op)) return false;
    field = ff.field.fieldPath;
  }
  for (const [i, o] of (q.orderBy || []).entries()) {
    const fp = o && o.field && o.field.fieldPath;
    if (!(i === 0 && fp === field) && !(fp === '__name__' && i === (q.orderBy.length - 1))) return false;
  }
  return true;
}
/* billingSubs carrying any of these keys (trial eligibility): one array-contains-any. */
export function keysQuery(keys) {
  if (!Array.isArray(keys) || !keys.length || keys.length > 30) throw new Error('keys: 1 to 30 keys');
  return { structuredQuery: {
    from: [{ collectionId: 'billingSubs' }],
    where: { fieldFilter: { field: { fieldPath: 'keys' }, op: 'ARRAY_CONTAINS_ANY', value: { arrayValue: { values: keys.map((k) => ({ stringValue: k })) } } } },
    limit: 50,
  } };
}

/* ---------- pending checkouts: the sweep's bind fallback ---------- */
/* billingCheckouts carries pendingAt (an integer, ms) only while it waits to be bound. The sweep reads them by
   one range query on pendingAt, newest 7 days only, oldest first, after a cursor, a page at a time. */
export const PENDING_PAGE = 30;
export const PENDING_WINDOW_MS = 7 * 86400000;
const cmpAt = (a, b) => (a.pendingAt - b.pendingAt) || (a.txn < b.txn ? -1 : a.txn > b.txn ? 1 : 0);
/* docRoot: 'projects/<p>/databases/(default)/documents'. cursor: { at, txn } or null (start of the window). */
export function pendingQuery(cursor, now, docRoot) {
  const floor = Math.floor(now - PENDING_WINDOW_MS);
  const body = { structuredQuery: {
    from: [{ collectionId: 'billingCheckouts' }],
    where: { fieldFilter: { field: { fieldPath: 'pendingAt' }, op: 'GREATER_THAN', value: { integerValue: String(floor) } } },
    orderBy: [{ field: { fieldPath: 'pendingAt' }, direction: 'ASCENDING' }, { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
    limit: PENDING_PAGE,
  } };
  if (cursor && Number.isFinite(cursor.at) && cursor.txn) {
    body.structuredQuery.startAt = { values: [{ integerValue: String(Math.floor(cursor.at)) }, { referenceValue: docRoot + '/billingCheckouts/' + cursor.txn }], before: false };
  }
  return body;
}
/* rows: { txn, pendingAt } from the query after the cursor and, when that page was short, from the start of the
   window. Takes up to PENDING_PAGE inside the window: those after the cursor first, then from the start (the
   wrap), never one twice. Returns the txn ids and the next cursor (the last one taken). */
export function pickPending(rows, cursor, now) {
  const floor = now - PENDING_WINDOW_MS;
  const seen = new Set();
  const inWindow = [];
  for (const r of rows || []) {
    if (!r || typeof r.txn !== 'string' || !Number.isFinite(r.pendingAt) || !(r.pendingAt > floor) || seen.has(r.txn)) continue;
    seen.add(r.txn); inWindow.push({ txn: r.txn, pendingAt: r.pendingAt });
  }
  inWindow.sort(cmpAt);
  const c = cursor && Number.isFinite(cursor.at) && cursor.txn ? { pendingAt: cursor.at, txn: cursor.txn } : null;
  const after = c ? inWindow.filter((r) => cmpAt(r, c) > 0) : inWindow;
  const before = c ? inWindow.filter((r) => cmpAt(r, c) <= 0) : [];
  const taken = after.concat(before).slice(0, PENDING_PAGE);
  const last = taken[taken.length - 1];
  return { ids: taken.map((r) => r.txn), cursor: last ? { at: last.pendingAt, txn: last.txn } : (c ? { at: c.pendingAt, txn: c.txn } : null) };
}

/* ---------- the pay page's Content-Security-Policy ---------- */
/* strict: nothing runs, no script source at all (the pay page while PAY_PAGE is off). golive-a: Paddle.js from
   Paddle's CDN plus one hashed initializer, Paddle's own hosts for frames, connections, images and styles,
   every other host blocked; a report-only twin allows only 'self' in those four, so each Paddle host the page
   uses is reported while it works. Both report to /csp-report. */
const PADDLE_SCRIPT = 'https://cdn.paddle.com';
const PADDLE_HOSTS = 'https://*.paddle.com';
function hashSources(v, what) {
  const list = (Array.isArray(v) ? v : v ? [v] : []).map((h) => String(h).replace(/^'?sha256-/, '').replace(/'$/, ''));
  if (!list.length) throw new Error('csp: a ' + what + ' hash is required');
  if (!list.every((h) => /^[A-Za-z0-9+/]{43}=$/.test(h))) throw new Error('csp: a ' + what + ' hash is not sha256 base64');
  return list.map((h) => "'sha256-" + h + "'").join(' ');
}
export function cspHeaders(mode, hashes) {
  const css = hashSources(hashes && hashes.css, 'style');
  const tail = ["base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", 'report-uri /csp-report', 'report-to csp'];
  const out = { 'Reporting-Endpoints': 'csp="/csp-report"' };
  if (mode === 'strict') {
    out['Content-Security-Policy'] = ["default-src 'none'", 'style-src ' + css, "img-src 'self'"].concat(tail).join('; ');
    return out;
  }
  if (mode === 'golive-a') {
    const init = hashSources(hashes && hashes.init, 'initializer');
    const script = 'script-src ' + PADDLE_SCRIPT + ' ' + init;
    out['Content-Security-Policy'] = ["default-src 'none'", script, 'frame-src ' + PADDLE_HOSTS, 'connect-src ' + PADDLE_HOSTS,
      "img-src 'self' " + PADDLE_HOSTS, 'style-src ' + css + ' ' + PADDLE_HOSTS].concat(tail).join('; ');
    out['Content-Security-Policy-Report-Only'] = ["default-src 'none'", script, "frame-src 'self'", "connect-src 'self'",
      "img-src 'self'", 'style-src ' + css + " 'self'"].concat(tail).join('; ');
    return out;
  }
  throw new Error('csp: unknown mode ' + JSON.stringify(mode));
}
/* 'sha256-<base64>' of a string, for an inline style or script the page serves. */
export async function cspHash(text) {
  const d = await crypto.subtle.digest('SHA-256', enc(String(text)));
  let bin = '';
  for (const b of new Uint8Array(d)) bin += String.fromCharCode(b);
  return 'sha256-' + btoa(bin);
}

/* ---------- POST /csp-report ---------- */
/* Each report becomes one log line, `csp_report <directive> <origin>`: the directive from a fixed list, and the
   blocked resource cut to its origin (scheme, host, port) or a keyword. Never a path, a query, the page's own
   address or a sample. At most 8 KB a body and 10 lines. */
export const CSP_REPORT_MAX = 8192;
const DIRECTIVES = new Set(['default-src', 'script-src', 'script-src-elem', 'script-src-attr', 'style-src', 'style-src-elem',
  'style-src-attr', 'img-src', 'font-src', 'connect-src', 'media-src', 'object-src', 'frame-src', 'child-src', 'worker-src',
  'manifest-src', 'prefetch-src', 'fenced-frame-src', 'frame-ancestors', 'form-action', 'base-uri', 'navigate-to',
  'require-trusted-types-for', 'trusted-types', 'sandbox', 'upgrade-insecure-requests']);
const KEYWORDS = new Set(['inline', 'eval', 'data', 'blob', 'wasm-eval', 'trusted-types-policy', 'trusted-types-sink', 'self']);
function reportOrigin(v) {
  const s = String(v || '').trim().toLowerCase();
  if (KEYWORDS.has(s)) return s;
  if (s.startsWith('data:')) return 'data';
  if (s.startsWith('blob:')) return 'blob';
  try {
    const u = new URL(s);
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return 'other';
    return /^[a-z]+:\/\/[a-z0-9.\-[\]:]+$/.test(u.origin) ? u.origin : 'other';
  } catch (e) { return 'other'; }
}
const directiveOf = (v) => { const d = String(v || '').trim().toLowerCase().split(/\s+/)[0]; return DIRECTIVES.has(d) ? d : 'other'; };
export function parseCspReport(contentType, body) {
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/csp-report' && ct !== 'application/reports+json') return { status: 415, lines: [] };
  const bytes = typeof body === 'string' ? enc(body).length : (body && body.byteLength) || 0;
  if (bytes > CSP_REPORT_MAX) return { status: 413, lines: [] };
  let doc;
  try { doc = JSON.parse(typeof body === 'string' ? body : new TextDecoder().decode(body)); } catch (e) { return { status: 400, lines: [] }; }
  const found = [];
  if (ct === 'application/csp-report') {
    const r = doc && doc['csp-report'];
    if (r && typeof r === 'object') found.push([r['effective-directive'] || r['violated-directive'], r['blocked-uri']]);
  } else if (Array.isArray(doc)) {
    for (const r of doc) if (r && r.type === 'csp-violation' && r.body && typeof r.body === 'object') found.push([r.body.effectiveDirective, r.body.blockedURL]);
  }
  return { status: 204, lines: found.slice(0, 10).map(([d, b]) => 'csp_report ' + directiveOf(d) + ' ' + reportOrigin(b)) };
}
