/* Cubby Pro on the web, Paddle Billing: the billing Worker's store (Paddle plan PR2).
 *
 * Every state change the webhook makes lives here, so the sweep (PR4) can call the same acts:
 *   bind        the first time a subscription is seen: its checkout record (written by the Worker when the
 *               checkout began) says which household, payer and customer it belongs to
 *   apply       a later change to a bound subscription
 *   adjustment  a refund or a chargeback on a bound subscription
 *   cancelIfDue the one place a cancel is sent to Paddle, decided from reads taken right before it
 * The rules themselves are paddle-core's; this module reads, decides with them, and writes.
 *
 * Firestore, by REST (the engine of the Lemon Squeezy Worker's setPro, claude/pro-trial):
 * - One token source per service account per isolate (workers/shared/google-auth.mjs). The billing account's
 *   reach is set by IAM (Cloud Datastore User); the scope asks for nothing more than IAM allows.
 * - Reads are GETs, masked where the document is not the Worker's own, and runQuery with one field filter and a
 *   limit. Every write is ONE documents:commit, its preconditions in the body, never in the query string.
 * - Every commit that writes billingSubs while the household exists also writes households/{hid}.pro under the
 *   updateTime the Worker read, with pro.updatedAt moved on, so the document always changes and two writes that
 *   read the same household always conflict. A household is never created: no household write without that read.
 * - A conflict (FAILED_PRECONDITION, ABORTED, NOT_FOUND, ALREADY_EXISTS) is read again and decided again, 4 tries;
 *   a Firestore error throws StoreError, and it or a fifth conflict answers 503 so Paddle delivers it again.
 * - A checkout whose payer is no longer an owner binds nothing. Its subscription is cancelled through a billingSubs
 *   record that is never projected (householdGone) and spends no trial (no keys); no act ever reads or writes the
 *   household for it. Still in its trial (nothing charged): cancelled at once. Charged (paid, or a trial that
 *   converted before its cancel landed): it stops renewing at the end of the period paid for, never refunded by
 *   the Worker. Once that cancel is scheduled, the payer's own users doc gets a line saying so (billingNotice, for
 *   the app to show) and billingLog gets one row for the founder; the refusal raises no alarm for it.
 * - Alarms ride the commit there is; with no other write, one alarm-only commit (an atomic count, no
 *   precondition by design). An alarm names a Paddle id (sub_, txn_, adj_), never a person.
 *
 * Never stored: the subscription as Paddle sends it (its management links, custom_data), any email, any URL.
 * custom_data is never read, and the customer in a payload is never used for a key or the portal.
 */
import {
  POLICY, versionOf, shortCircuit, applyVerdict, subFacts, bindChecks, householdState, isMember, project,
  adjustmentAction, cancelDue, nextPaidOnce, priceOk, discountOk, subKeys, keysQuery,
} from './paddle-core.js';
import { createTokenSource } from '../shared/google-auth.mjs';
import { createPaddle } from './paddle-api.js';

export const IDS = Object.freeze({
  sub: /^sub_[a-z\d]{26}$/, txn: /^txn_[a-z\d]{26}$/, adj: /^adj_[a-z\d]{26}$/, ctm: /^ctm_[a-z\d]{26}$/, pri: /^pri_[a-z\d]{26}$/, dsc: /^dsc_[a-z\d]{26}$/,
});
const KEY_ID = /^[A-Za-z0-9_-]{1,128}$/;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const TRIES = 4;
const RETRY_GUARD_MS = 60000;
const CANCEL_FAIL_AT = 3;
const ADJ_SEEN_KEEP = 20;
const RACED = new Set(['FAILED_PRECONDITION', 'ABORTED', 'NOT_FOUND']);

/* What the payer of a refused, charged checkout is told, once its cancel is scheduled: stored on users/{uid} as
   billingNotice.line, {date} for the app to fill in with endsAt in her own locale. The founder's own words, approved
   19 Dec 2026 with the refund sentence (DESIGN.md A1 and A7: warm, brief, second person, sentence case, no em-dashes).
   The one place the words live; test/paddle-webhook-emulator.test.js pins them exactly. */
export const OWNER_LOST_CHARGED_LINE = 'This payment came through after you stopped being an owner of your family, so Pro wasn\'t added. '
  + 'Your plan won\'t renew, and it ends on {date}. You won\'t be charged again. '
  + 'If you\'d like your money back, write to support@little-cubby.com.';

export class StoreError extends Error {
  constructor(why) { super('store: ' + why); this.name = 'StoreError'; }
}

/* ---------- the context one delivery runs with ---------- */
const tokens = new Map();
function tokenFor(sa) {
  const k = sa.client_email + ' ' + (sa.private_key_id || '');
  if (!tokens.has(k)) tokens.set(k, createTokenSource(sa));
  return tokens.get(k);
}
/* cfg: what the webhook's config check gave ({ sa, apiBase, priceIds, discountIds }). */
export function storeFor(env, cfg, now) {
  const clock = now || (() => Date.now());
  const docs = 'projects/' + cfg.sa.project_id + '/databases/(default)/documents';
  const alarms = [];
  return {
    sa: cfg.sa, docs, base: 'https://firestore.googleapis.com/v1/' + docs, token: tokenFor(cfg.sa), now: clock, alarms,
    config: { priceIds: cfg.priceIds, discountIds: cfg.discountIds },
    paddle: createPaddle({ apiBase: cfg.apiBase, key: env.PADDLE_API_KEY, now: clock, alarm: (code, id) => alarms.push([code, id]) }),
  };
}

/* ---------- Firestore values ---------- */
function enc(v) {
  if (v === null) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('store: cannot write ' + v);
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  if (typeof v === 'object') return { mapValue: { fields: encFields(v) } };
  throw new Error('store: cannot write a ' + typeof v);
}
function encFields(o) {
  const out = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = enc(v);
  return out;
}
/* A field that is not there stays undefined (the purge's shell has no members field: undefined, never null);
   {mapValue:{}} is {}; nullValue is null. Maps are read into objects with no prototype. */
function dec(v) {
  if (!v || typeof v !== 'object') return undefined;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue === true;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('timestampValue' in v) return String(v.timestampValue);
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(dec);
  if ('mapValue' in v) return decFields(v.mapValue && v.mapValue.fields);
  return undefined;
}
function decFields(f) {
  const out = Object.create(null);
  for (const [k, v] of Object.entries(f || {})) out[k] = dec(v);
  return out;
}
const plain = (o) => Object.assign({}, o);

/* ---------- Firestore requests ---------- */
async function req(ctx, method, url, body) {
  let token;
  try { token = await ctx.token(); } catch (e) { throw new StoreError('token'); }
  let res;
  try {
    res = await fetch(url, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) { throw new StoreError('network'); }
  let j = null;
  try { j = await res.json(); } catch (e) { j = null; }
  return { status: res.status, j };
}
const nameOf = (ctx, rel) => ctx.docs + '/' + rel;
/* { fields, updateTime, createTime }, or null on a real 404. Anything else throws. */
async function read(ctx, rel, mask) {
  const q = mask ? '?' + mask.map((f) => 'mask.fieldPaths=' + encodeURIComponent(f)).join('&') : '';
  const r = await req(ctx, 'GET', ctx.base + '/' + rel + q);
  if (r.status === 404) return null;
  if (r.status !== 200 || !r.j || typeof r.j.updateTime !== 'string') throw new StoreError('read');
  return { fields: decFields(r.j.fields), updateTime: r.j.updateTime, createTime: r.j.createTime };
}
async function query(ctx, body) {
  const r = await req(ctx, 'POST', ctx.base + ':runQuery', body);
  if (r.status !== 200 || !Array.isArray(r.j)) throw new StoreError('query');
  return r.j.filter((x) => x && x.document && typeof x.document.name === 'string')
    .map((x) => ({ id: x.document.name.split('/').pop(), fields: decFields(x.document.fields) }));
}
/* { ok: true } or { ok: false, status } for a precondition that failed; anything else throws. */
async function commit(ctx, writes) {
  const r = await req(ctx, 'POST', ctx.base + ':commit', { writes });
  if (r.status === 200) return { ok: true };
  const s = String((r.j && r.j.error && r.j.error.status) || '');
  if (RACED.has(s) || s === 'ALREADY_EXISTS') return { ok: false, status: s };
  throw new StoreError('commit');
}
/* The household's subscriptions, for its projection: one field filter, a limit. */
const householdSubsQuery = (hid) => ({ structuredQuery: {
  from: [{ collectionId: 'billingSubs' }],
  where: { fieldFilter: { field: { fieldPath: 'hid' }, op: 'EQUAL', value: { stringValue: hid } } },
  limit: 50,
} });

/* ---------- what is read ---------- */
const readSub = (ctx, subId) => read(ctx, 'billingSubs/' + subId);
/* households/{hid}: only members, deleteAfter and pro, never the family's own fields. null on a real 404. */
async function readHousehold(ctx, hid) {
  const d = await read(ctx, 'households/' + hid, ['members', 'deleteAfter', 'pro']);
  if (!d) return null;
  const f = d.fields;
  return { hid, updateTime: d.updateTime, doc: { createTime: d.createTime, members: f.members, deleteAfter: f.deleteAfter },
    pro: f.pro && typeof f.pro === 'object' ? plain(f.pro) : null };
}
const stateOf = (h, pin) => householdState(h ? h.doc : null, pin);
/* The household a stored record's writes go under: { h, state, read }. h is null (nothing written there) when the
   household is gone; a refused checkout's record never reads one at all (state 'refused'). */
async function householdFor(ctx, doc) {
  if (doc.refused) return { h: null, state: 'refused', read: null };
  const read = await readHousehold(ctx, doc.hid);
  const state = stateOf(read, doc.hidCreateTime);
  return { h: state === 'gone' ? null : read, state, read };
}
/* The checkout record as the Worker wrote it, every field of the right type, or null. */
export function checkRecord(r) {
  if (!r || typeof r !== 'object') return null;
  const okRecord = typeof r.hid === 'string' && KEY_ID.test(r.hid) && typeof r.uid === 'string' && KEY_ID.test(r.uid)
    && typeof r.hidCreateTime === 'string' && RFC3339.test(r.hidCreateTime)
    && (r.plan === 'monthly' || r.plan === 'annual') && typeof r.priceId === 'string' && IDS.pri.test(r.priceId)
    && typeof r.trial === 'boolean' && typeof r.customerId === 'string' && IDS.ctm.test(r.customerId)
    && Number.isFinite(r.at) && (r.pendingAt === undefined || Number.isFinite(r.pendingAt))
    && (r.boundSub === undefined || (typeof r.boundSub === 'string' && IDS.sub.test(r.boundSub)))
    && (r.refused === undefined || typeof r.refused === 'string');
  return okRecord ? { hid: r.hid, hidCreateTime: r.hidCreateTime, uid: r.uid, plan: r.plan, priceId: r.priceId, trial: r.trial,
    customerId: r.customerId, boundSub: r.boundSub, refused: r.refused } : null;
}
/* The role the household's guard needs to act as its owner: a co-owner counts, ownerId is not required. */
function ownerOk(members, uid) {
  return !!members && typeof members === 'object' && !Array.isArray(members)
    && Object.prototype.hasOwnProperty.call(members, uid) && members[uid] === 'owner';
}

/* ---------- what is written ---------- */
const intentOf = (reason, at) => ({ reason, at, tries: 0, lastTryAt: 0 });
/* project()'s view of one billingSubs record. */
const projected = (id, d) => ({ id, status: d.status, discountOk: d.discountOk, priceOk: d.priceOk, householdGone: d.householdGone,
  refundEnded: d.refundEnded, trialOk: d.trialOk, paidOnce: d.paidOnce, until: d.until, version: d.version, plan: d.plan,
  payerUid: d.payerUid, ending: d.ending });
/* households/{hid}.pro under the updateTime read: a household is never created. */
const proWrite = (ctx, hid, pro, updateTime) => ({
  update: { name: nameOf(ctx, 'households/' + hid), fields: pro ? { pro: enc(pro) } : {} },
  updateMask: { fieldPaths: ['pro'] },
  currentDocument: updateTime ? { updateTime } : { exists: true },
});
function alarmWrites(ctx, list) {
  const by = new Map();
  for (const [code, id] of list) {
    if (!/^[a-z\d_]{1,40}$/.test(String(code))) continue;
    const e = by.get(code) || { n: 0, id: null };
    e.n += 1;
    if (id && /^(?:sub|txn|adj)_[a-z\d]{26}$/.test(id)) e.id = id;
    by.set(code, e);
  }
  return [...by].map(([code, e]) => ({
    update: { name: nameOf(ctx, 'billingAlarms/' + code), fields: encFields({ lastAt: ctx.now(), lastId: e.id }) },
    updateMask: { fieldPaths: ['lastAt', 'lastId'] },
    updateTransforms: [{ fieldPath: 'count', increment: { integerValue: String(e.n) } }],
  }));
}
async function alarmOnly(ctx, code, id, outcome) {
  const r = await commit(ctx, alarmWrites(ctx, [[code, id]].concat(ctx.alarms)));
  if (r.ok) ctx.alarms.length = 0;
  return { outcome };
}
/* One commit: billingSubs/{subId} as `doc` under `pre`, then `extra`, then the household's pro under its updateTime
   (h null: the household is gone, nothing written there), then the alarms. The household's subscriptions are read
   after the household, so a write between the two moves its updateTime and this commit fails. */
async function save(ctx, subId, doc, pre, h, extra, alarms) {
  const writes = [{ update: { name: nameOf(ctx, 'billingSubs/' + subId), fields: encFields(doc) }, currentDocument: pre }].concat(extra || []);
  const all = (alarms || []).slice();
  if (h) {
    const subs = (await query(ctx, householdSubsQuery(h.hid))).filter((d) => d.id !== subId).map((d) => projected(d.id, d.fields));
    subs.push(projected(subId, doc));
    const p = project(subs, h.pro, ctx.now(), POLICY);
    for (const a of p.alarms) all.push([a, subId]);
    const pro = p.pro;
    writes.push(proWrite(ctx, h.hid, pro, h.updateTime));
  }
  writes.push(...alarmWrites(ctx, all.concat(ctx.alarms)));
  const r = await commit(ctx, writes);
  if (r.ok) ctx.alarms.length = 0;
  return r;
}
/* The fields a newer copy of the subscription moves; trialOk, the keys, payer, portal customer, household and
   transaction are set once at bind and never recomputed. */
function withFacts(ctx, stored, facts, alarms, subId) {
  const dOk = discountOk(facts.discountId, ctx.config.discountIds);
  if (stored.discountOk === true && !dOk) alarms.push(['discount', subId]);
  const pOk = priceOk(facts.priceIds, ctx.config.priceIds);
  if (stored.priceOk === true && !pOk) alarms.push(['price_mismatch', subId]);
  return Object.assign(plain(stored), {
    status: facts.status, live: facts.status !== 'canceled', version: facts.version, fingerprint: facts.fingerprint,
    until: facts.until, ending: facts.ending, priceOk: pOk, discountOk: dOk,
    paidOnce: nextPaidOnce(stored.paidOnce, facts.status),
  });
}

/* subFacts, its fingerprint kept as a SHA-256 digest: paddle-core's fingerprint names the subscription's customer,
   and a customer the payload names is never stored. Compared digest to digest, so applyVerdict is unchanged. */
async function factsOf(sub) {
  const f = subFacts(sub);
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(f.fingerprint)));
  f.fingerprint = Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
  return f;
}

/* ---------- Paddle: the newer of what it says now and what it signed ---------- */
/* Any failure to read (a 429 and the pause after it included): the signed payload stands in, under the same
   version rule, and the sweep reconciles later. */
async function fetchNewest(ctx, subId, payload) {
  const r = await ctx.paddle.getSub(subId);
  if (!r.ok || !r.data || r.data.id !== subId) return payload;
  const vf = versionOf(r.data.updated_at), vp = versionOf(payload.updated_at);
  return vp !== null && (vf === null || vp > vf) ? payload : r.data;
}

/* ---------- the acts ---------- */
/* The webhook's entry: { outcome, id }. A StoreError is 'busy'. */
export async function handleEvent(ctx, type, data) {
  let out;
  try {
    if (type === 'subscription.created') out = await created(ctx, data);
    else if (type.startsWith('subscription.')) out = await updated(ctx, data);
    else out = await adjusted(ctx, data);
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    out = { outcome: 'busy' };
  }
  if (ctx.alarms.length) { try { await commit(ctx, alarmWrites(ctx, ctx.alarms)); } catch (e) { /* raised again by the next delivery */ } }
  return { outcome: out.outcome, id: String(data.id) };
}

async function created(ctx, data) {
  const subId = data.id, txn = data.transaction_id;
  const stored = await readSub(ctx, subId);
  if (stored) return stored.fields.txn === txn ? apply(ctx, subId, data, stored) : alarmOnly(ctx, 'rebind', subId, 'rebind');
  return bind(ctx, txn, subId, data);
}
async function updated(ctx, data) {
  const stored = await readSub(ctx, data.id);
  if (!stored) return { outcome: 'unbound' };   // the sweep binds a create that was lost
  return apply(ctx, data.id, data, stored);
}

/* A subscription's first sight, from the Worker's own checkout record. The payload is never the record. */
export async function bind(ctx, txn, subId, payload) {
  let fetched = null;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    if (attempt > 0) {
      const s = await readSub(ctx, subId);
      if (s) return s.fields.txn === txn ? apply(ctx, subId, payload, s) : alarmOnly(ctx, 'rebind', subId, 'rebind');
    }
    const c = await read(ctx, 'billingCheckouts/' + txn);
    if (!c) return alarmOnly(ctx, 'unbound_txn', txn, 'unbound_txn');
    const rec = checkRecord(c.fields);
    if (!rec) return alarmOnly(ctx, 'bad_record', txn, 'bad_record');
    if (rec.refused) return { outcome: 'refused_owner' };
    if (rec.boundSub && rec.boundSub !== subId) return alarmOnly(ctx, 'rebind', txn, 'rebind');
    const h = await readHousehold(ctx, rec.hid);
    const state = stateOf(h, rec.hidCreateTime);
    /* Every write to the record is made under the updateTime it was read with. */
    const atRead = { updateTime: c.updateTime };
    /* The owner check runs on a household that is still there: an unknown one (flagged, members in a shape the app
       never writes) has no owner to find and is refused too. A gone or emptied one binds, so it is cancelled. */
    if ((state === 'live' || state === 'unknown') && !ownerOk(h.doc.members, rec.uid)) {
      const r = await refuse(ctx, txn, subId, rec, payload, atRead);
      if (r) return r;
      continue;
    }
    if (!fetched) fetched = await fetchNewest(ctx, subId, payload);
    const sub = fetched;
    const prior = (await query(ctx, keysQuery(subKeys(rec.hid, rec.uid, rec.customerId)))).map((d) => ({ id: d.id, keys: d.fields.keys }));
    const checks = bindChecks(rec, sub, prior, ctx.config, POLICY);
    const f = await factsOf(sub);
    const now = ctx.now();
    const doc = {
      hid: rec.hid, hidCreateTime: rec.hidCreateTime, txn, payerUid: rec.uid, plan: rec.plan, portalCustomer: checks.portalCustomer,
      keys: checks.keys, trialOk: checks.trialOk, priceOk: checks.priceOk, discountOk: checks.discountOk, paidOnce: nextPaidOnce(false, f.status),
      householdGone: state === 'gone', refundEnded: false, status: f.status, live: f.status !== 'canceled', version: f.version,
      fingerprint: f.fingerprint, until: f.until, ending: f.ending, boundAt: now, updatedAt: now,
    };
    if (checks.cancel) doc.cancelIntent = intentOf(checks.cancel.reason, now);
    else if (state === 'gone' || state === 'flagged_empty') doc.cancelIntent = intentOf('deletion', now);
    const alarms = checks.alarms.map((a) => [a, subId]);
    const bound = { update: { name: nameOf(ctx, 'billingCheckouts/' + txn), fields: encFields({ boundSub: subId, boundAt: now }) },
      updateMask: { fieldPaths: ['boundSub', 'boundAt', 'pendingAt'] }, currentDocument: atRead };
    const r = await save(ctx, subId, doc, { exists: false }, state === 'gone' ? null : h, [bound], alarms);
    if (r.ok) {
      if (doc.cancelIntent) return finishCancel(ctx, subId, 'bound');
      return { outcome: 'bound' };
    }
    /* A lost race, ALREADY_EXISTS included: the next try reads billingSubs first and goes to apply or rebind. */
  }
  return { outcome: 'busy' };
}

/* The refusal, in one commit under the record's updateTime: the record marked refused (pendingAt deleted, so the
   sweep never picks it) and, unless the signed subscription is already canceled, a billingSubs record holding its
   cancel: at once while it is trialing, at the end of the period paid for once it is charged (cancelIfDue decides
   the timing from a fresh read). Alarm owner_lost unless it is charged: that case is logged, not alarmed, once
   its cancel is scheduled. Then the cancel. null when the commit lost a race (the caller reads again). */
async function refuse(ctx, txn, subId, rec, payload, atRead) {
  const now = ctx.now();
  const writes = [{ update: { name: nameOf(ctx, 'billingCheckouts/' + txn), fields: encFields({ refused: 'owner', refusedAt: now }) },
    updateMask: { fieldPaths: ['refused', 'refusedAt', 'pendingAt'] }, currentDocument: atRead }];
  const f = await factsOf(payload);
  const trialing = f.status === 'trialing';
  const charged = f.status === 'active', open = f.status !== 'canceled';
  if (open) {
    const doc = {
      hid: rec.hid, hidCreateTime: rec.hidCreateTime, txn, payerUid: rec.uid, plan: rec.plan, portalCustomer: null,
      keys: [], trialOk: false, priceOk: priceOk(f.priceIds, ctx.config.priceIds), discountOk: discountOk(f.discountId, ctx.config.discountIds),
      paidOnce: nextPaidOnce(false, f.status), householdGone: true, refundEnded: false, refused: 'owner', status: f.status, live: true, version: f.version,
      fingerprint: f.fingerprint, until: f.until, ending: f.ending, cancelIntent: intentOf(trialing ? 'ineligible_trial' : 'owner_lost', now), boundAt: now, updatedAt: now,
    };
    writes.unshift({ update: { name: nameOf(ctx, 'billingSubs/' + subId), fields: encFields(doc) }, currentDocument: { exists: false } });
  }
  const r = await commit(ctx, writes.concat(alarmWrites(ctx, (charged ? [] : [['owner_lost', txn]]).concat(ctx.alarms))));
  if (!r.ok) return null;
  ctx.alarms.length = 0;
  return open ? finishCancel(ctx, subId, 'refused_owner') : { outcome: 'refused_owner' };
}

/* A later change to a bound subscription. */
export async function apply(ctx, subId, payload, stored) {
  let fetched = null, cur = stored;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    if (attempt > 0) { cur = await readSub(ctx, subId); if (!cur) return { outcome: 'busy' }; }
    const pending = !!cur.fields.cancelIntent;
    if (shortCircuit(payload.updated_at, cur.fields.version)) return pending ? finishCancel(ctx, subId, 'same') : { outcome: 'same' };
    if (!fetched) fetched = await fetchNewest(ctx, subId, payload);
    const facts = await factsOf(fetched);
    if (applyVerdict(cur.fields, facts) === 'skip') return pending ? finishCancel(ctx, subId, 'same') : { outcome: 'same' };
    const alarms = [];
    const doc = withFacts(ctx, cur.fields, facts, alarms, subId);
    const { h, state } = await householdFor(ctx, doc);
    if (state === 'gone') { doc.householdGone = true; if (!doc.cancelIntent) doc.cancelIntent = intentOf('deletion', ctx.now()); }
    else if (state === 'flagged_empty') { if (!doc.cancelIntent) doc.cancelIntent = intentOf('deletion', ctx.now()); }
    else if (state === 'unknown') alarms.push(['household_unknown', subId]);
    /* A full refund ended Pro, and its cancel was left alone because one was already scheduled: once nothing is
       scheduled any more (the schedule undone at Paddle), the refund's cancel is due again. */
    const sc = fetched.scheduled_change;
    if (doc.refundEnded === true && doc.status !== 'canceled' && !(sc && sc.action === 'cancel') && !doc.cancelIntent) doc.cancelIntent = intentOf('refund', ctx.now());
    /* So is a refused checkout's, once its cancel is undone: it never renews. */
    if (doc.refused && doc.status !== 'canceled' && !(sc && sc.action === 'cancel') && !doc.cancelIntent) doc.cancelIntent = intentOf(doc.status === 'trialing' ? 'ineligible_trial' : 'owner_lost', ctx.now());
    doc.updatedAt = ctx.now();
    const r = await save(ctx, subId, doc, { updateTime: cur.updateTime }, h, null, alarms);
    if (r.ok) return doc.cancelIntent ? finishCancel(ctx, subId, 'applied') : { outcome: 'applied' };
  }
  return { outcome: 'busy' };
}

/* A refund or chargeback on a bound subscription. An approved full refund ends Pro in this commit, before any
   call to Paddle, and leaves the cancel as an intent that survives a Paddle outage. */
export async function adjusted(ctx, adj) {
  const subId = adj.subscription_id;
  if (!subId) return { outcome: 'ignored' };
  const v = versionOf(adj.updated_at || adj.created_at) || 0;
  const act = adjustmentAction(adj, POLICY);
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const s = await readSub(ctx, subId);
    if (!s) return unboundAdjustment(ctx, adj, act);
    const seenAt = s.fields.adjSeen ? s.fields.adjSeen[adj.id] : undefined;
    if (Number.isFinite(seenAt) && seenAt >= v) return s.fields.cancelIntent ? finishCancel(ctx, subId, 'same') : { outcome: 'same' };
    if (!act.kind) return { outcome: 'ignored' };   // a refund awaiting approval, a credit: its update acts later
    const doc = plain(s.fields);
    const seen = Object.entries(Object.assign(plain(s.fields.adjSeen || {}), { [adj.id]: v }))
      .filter(([, x]) => Number.isFinite(x)).sort((a, b) => b[1] - a[1]).slice(0, ADJ_SEEN_KEEP);
    doc.adjSeen = Object.fromEntries(seen);
    doc.lastAdjustment = act.lastAdjustment;
    if (act.endsPro) {
      doc.refundEnded = true;
      doc.cancelIntent = intentOf('refund', ctx.now());
    }
    const alarms = [[act.alarm, adj.id]];
    const { h, state } = await householdFor(ctx, doc);
    if (state === 'gone') doc.householdGone = true;
    else if (state === 'unknown') alarms.push(['household_unknown', subId]);
    doc.updatedAt = ctx.now();
    const r = await save(ctx, subId, doc, { updateTime: s.updateTime }, h, null, alarms);
    if (r.ok) return doc.cancelIntent ? finishCancel(ctx, subId, 'adjustment') : { outcome: 'adjustment' };
  }
  return { outcome: 'busy' };
}
/* An adjustment for a subscription not bound yet. An approved full refund of a checkout this Worker recorded and
   has not settled is answered 503 (unbound_refund), so Paddle delivers it again once the bind has landed; any
   other is not this Worker's to act on. */
async function unboundAdjustment(ctx, adj, act) {
  if (!act.endsPro || !IDS.txn.test(String(adj.transaction_id || ''))) return { outcome: 'ignored' };
  const c = await read(ctx, 'billingCheckouts/' + adj.transaction_id);
  const rec = c ? checkRecord(c.fields) : null;
  return rec && !rec.refused && !rec.boundSub ? { outcome: 'unbound_refund' } : { outcome: 'ignored' };
}

async function finishCancel(ctx, subId, outcome) {
  const c = await cancelIfDue(ctx, subId);
  if (c === 'pending') return { outcome: 'cancel_pending' };
  if (c === 'busy') return { outcome: 'busy' };
  return { outcome: c === 'cancelled' ? 'cancel_done' : outcome };
}

/* The one cancel. 'none' (no intent), 'cleared' (nothing to cancel any more), 'cancelled', 'pending' (not landed:
   the webhook answers 503 and Paddle delivers again), 'busy'. A delivery that follows one which tried within the
   minute does not try again (deliveries that overlap can each try once; the preconditions keep the record right). */
export async function cancelIfDue(ctx, subId) {
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const s = await readSub(ctx, subId);
    if (!s || !s.fields.cancelIntent) return 'none';
    const stored = s.fields, intent = stored.cancelIntent;
    if (Number.isFinite(intent.lastTryAt) && ctx.now() - intent.lastTryAt < RETRY_GUARD_MS) return 'pending';
    let hold;
    try { hold = await householdFor(ctx, stored); } catch (e) { if (e instanceof StoreError) return 'pending'; throw e; }
    const { h: hh, state, read: h } = hold;
    const got = await ctx.paddle.getSub(subId);
    if (got.paused) return 'pending';   // nothing was sent: not a try
    if (!got.ok || !got.data || got.data.id !== subId) return recordTry(ctx, subId, s, hold);
    const fresh = got.data;
    const sc = fresh.scheduled_change;
    /* A refused checkout's record is never anyone's entitlement: it is cancelled as a deleted household's would be
       (at once while in its trial, else at the end of the period paid for; past_due and paused at once). */
    const d = cancelDue({
      bound: true, status: subFacts(fresh).status, cancelScheduled: !!(sc && sc.action === 'cancel'), trialOk: stored.trialOk,
      household: state === 'refused' ? 'gone' : state, intent: null, payerIsMember: isMember(h ? h.doc.members : undefined, stored.payerUid),
      ineligibleTrialIntent: intent.reason === 'ineligible_trial', refundIntent: intent.reason === 'refund', refundStillFull: stored.refundEnded === true,
    }, POLICY);
    let latest = fresh, how = 'cleared';
    if (d.cancel) {
      const c = await ctx.paddle.cancelSub(subId, d.cancel.when);
      if (!c.ok || !c.data || c.data.id !== subId) return recordTry(ctx, subId, s, hold);
      latest = c.data; how = 'cancelled';
    }
    const alarms = [];
    const facts = await factsOf(latest);
    const doc = applyVerdict(stored, facts) === 'apply' ? withFacts(ctx, stored, facts, alarms, subId) : plain(stored);
    delete doc.cancelIntent;
    if (how === 'cancelled') doc.canceled = { reason: stored.refused && d.cancel.reason === 'deletion' ? 'owner_lost' : d.cancel.reason, at: ctx.now() };
    if (state === 'gone') doc.householdGone = true;
    doc.updatedAt = ctx.now();
    const r = await save(ctx, subId, doc, { updateTime: s.updateTime }, hh, await chargedRefusal(ctx, subId, stored, intent, latest), alarms);
    if (r.ok) return how;
  }
  return 'busy';
}
/* A refused checkout that was charged, its cancel now scheduled for the end of the period paid for (by this Worker,
   or already by the payer): the writes that ride the commit clearing its intent. One billingLog row for the founder
   (a log, not an alarm: kind, the subscription, when it ends), and the line on the payer's own users doc for the app
   to show. None for a trial (nothing charged) or a refund's cancel. The users doc is read masked to that one field
   and only ever updated, never created: an account that is gone gets no line. */
async function chargedRefusal(ctx, subId, stored, intent, latest) {
  const sc = latest.scheduled_change;
  if (!stored.refused || intent.reason === 'refund' || !sc || sc.action !== 'cancel' || subFacts(latest).status === 'trialing') return null;
  const endsAt = Date.parse(String(sc.effective_at || ''));
  if (!Number.isFinite(endsAt)) return null;
  const now = ctx.now();
  const writes = [{ update: { name: nameOf(ctx, 'billingLog/owner_lost_charged_' + subId),
    fields: encFields({ kind: 'owner_lost_charged', id: subId, effectiveAt: endsAt, at: now }) } }];
  const user = await read(ctx, 'users/' + stored.payerUid, ['billingNotice']);
  if (user) writes.push({ update: { name: nameOf(ctx, 'users/' + stored.payerUid), fields: encFields({ billingNotice: { kind: 'owner_lost_charged', line: OWNER_LOST_CHARGED_LINE, endsAt, at: now } }) },
    updateMask: { fieldPaths: ['billingNotice'] }, currentDocument: { exists: true } });
  return writes;
}

/* A cancel that did not land: tries + 1 and lastTryAt on the record as it is now, read again when the write loses
   a race, and cancel_fail at the third. Paddle is never asked again here. 'pending'; 'none' when the intent is
   gone by then (another delivery finished it); 'busy' after the fourth lost race. */
async function recordTry(ctx, subId, s, hold) {
  for (let attempt = 0; attempt < TRIES; attempt++) {
    if (attempt > 0) {
      s = await readSub(ctx, subId);
      if (!s || !s.fields.cancelIntent) return 'none';
      hold = await householdFor(ctx, s.fields);
    }
    const doc = plain(s.fields);
    const tries = (Number(doc.cancelIntent.tries) || 0) + 1;
    doc.cancelIntent = Object.assign(plain(doc.cancelIntent), { tries, lastTryAt: ctx.now() });
    if (hold.state === 'gone') doc.householdGone = true;
    doc.updatedAt = ctx.now();
    const r = await save(ctx, subId, doc, { updateTime: s.updateTime }, hold.h, null, tries >= CANCEL_FAIL_AT ? [['cancel_fail', subId]] : []);
    if (r.ok) return 'pending';
  }
  return 'busy';
}
