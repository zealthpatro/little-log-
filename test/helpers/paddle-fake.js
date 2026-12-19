/* A stand-in for Paddle's API, in memory, for the billing Worker on Miniflare (Paddle plan PR2; PR3, PR4 and the
 * sandbox harness share it). Paddle itself is never called: the Worker's outbound for sandbox-api.paddle.com is
 * `handler`, and the live API host has no handler at all, so a call there is refused and fails the run.
 *
 *   const fake = createPaddleFake({ key });
 *   startPayWorker({ outbound: { 'sandbox-api.paddle.com': fake.handler, ... } });
 *   const s = fake.put(fake.sub({ status: 'trialing', customer, price, txn }));   // Paddle's copy
 *   fake.change(s.id, { status: 'active' });          // Paddle moves on (updated_at moves forward)
 *   fake.failNext('POST', /\/cancel$/, { status: 500 });
 *   fake.failNext('GET', /^\/subscriptions\//, { data: other });   // answered 200 with another entity
 *   const { body } = fake.event('subscription.created', fake.created(s.id));
 *   const header = fake.sign(secret, ts, body);       // Paddle-Signature: ts=..;h1=..
 *   fake.calls        // every request: { method, path, status }
 *   fake.unexpected   // anything but the two calls below: each one fails the run
 *
 * It serves exactly two calls: GET /subscriptions/{id} and POST /subscriptions/{id}/cancel. Another bearer is a
 * 401. A cancel must be sent as JSON (else 415) and say effective_from immediately (canceled now, no billing period
 * left) or next_billing_period (a scheduled change at the period's end, next_billed_at null). Every change moves
 * updated_at on by at least a microsecond (RFC 3339, six digits). Answers are { data, meta: { request_id } }; errors
 * { error: { type, code, detail }, meta }; a 429 carries Retry-After.
 *
 * What Paddle moves by itself, the fake moves too (change() and the cancel): a cancel scheduled for the period's end
 * sets next_billed_at null, and undoing it gives it back as the period's end; a trial that converts starts its first
 * paid period where the trial's ended (one 30-day cycle here), next_billed_at that period's end; a paused or canceled
 * subscription has no current_billing_period. A patch that names one of those fields itself wins.
 *
 * Every entity carries management links and custom_data holding run-time sentinels, and an event can carry an
 * email sentinel, so a test can prove none of them is stored or logged. No fixture holds a real link. Ids are
 * prefix_ plus 26 [a-z0-9]: a tag for this run, then a counter.
 */
'use strict';
const crypto = require('crypto');

const iso = (us) => new Date(Math.floor(us / 1000)).toISOString().slice(0, 19) + '.' + String(us % 1000000).padStart(6, '0') + 'Z';
const clone = (o) => JSON.parse(JSON.stringify(o));
const DAY = 86400000;
const json = (status, body, headers) => new Response(JSON.stringify(body), { status, headers: Object.assign({ 'content-type': 'application/json' }, headers || {}) });

function createPaddleFake(opts = {}) {
  const key = opts.key;
  const tag = crypto.randomBytes(4).toString('hex').replace(/[^a-z\d]/g, '0').slice(0, 6);
  let n = 0, lastUs = 0, req = 0;
  const id = (prefix) => prefix + '_' + tag + String(++n).padStart(20, '0');
  /* Strictly increasing times, so every change is newer than the last. */
  const stamp = () => { const us = Math.max(Date.now() * 1000, lastUs + 1); lastUs = us; return iso(us); };
  const at = (ms) => iso(ms * 1000);
  const hex = crypto.randomBytes(8).toString('hex');
  const sentinel = 'sentinel' + hex;
  const email = 'sentinel' + hex + 'm@example.com';
  const link = 'sentinel' + hex + 'link';
  const subs = new Map();
  const txnOf = new Map();
  const calls = [], unexpected = [], fails = [];

  /* A subscription as Paddle's API returns it. trialing: billed at the period's end; past_due as given; paused and
     canceled with no billing period and nothing next billed. */
  function sub(o = {}) {
    const now = Date.now(), days = o.days === undefined ? 30 : o.days;
    const status = o.status || 'active';
    const running = status !== 'canceled' && status !== 'paused';
    const t = stamp();
    const s = {
      id: o.id || id('sub'), status, customer_id: o.customer || id('ctm'), address_id: id('add'), business_id: null, currency_code: 'USD',
      created_at: t, updated_at: t, started_at: t, first_billed_at: status === 'trialing' ? null : t,
      next_billed_at: running ? at(now + days * DAY) : null, paused_at: status === 'paused' ? t : null, canceled_at: status === 'canceled' ? t : null,
      collection_mode: 'automatic', billing_details: null,
      current_billing_period: running ? { starts_at: at(now), ends_at: at(now + days * DAY) } : null,
      billing_cycle: { interval: 'month', frequency: 1 }, scheduled_change: null,
      items: [{ status: 'active', quantity: 1, recurring: true, created_at: t, updated_at: t,
        price: { id: o.price || id('pri'), product_id: id('pro'), description: 'Cubby Pro', status: 'active' } }],
      discount: o.discount ? { id: o.discount, starts_at: t, ends_at: null, type: 'percentage' } : null,
      custom_data: { hid: o.hid || sentinel, note: sentinel, email },
      management_urls: { update_payment_method: 'https://sandbox-customer-portal.paddle.com/cpl_' + tag + '/' + link + '/update',
        cancel: 'https://sandbox-customer-portal.paddle.com/cpl_' + tag + '/' + link + '/cancel' },
    };
    if (o.txn) txnOf.set(s.id, o.txn);
    return s;
  }
  const put = (s) => { subs.set(s.id, clone(s)); return clone(s); };
  const get = (sid) => (subs.has(sid) ? clone(subs.get(sid)) : null);
  /* Paddle moves on: the patch, what Paddle moves with it (the header's list; a field the patch names wins), then
     updated_at forward. */
  function change(sid, patch) {
    const s = subs.get(sid);
    if (!s) throw new Error('paddle-fake: no ' + sid);
    const p = clone(patch || {}), was = s.status;
    Object.assign(s, p);
    if (was === 'trialing' && s.status === 'active' && !('current_billing_period' in p) && s.current_billing_period) {
      const from = Date.parse(s.current_billing_period.ends_at);
      s.current_billing_period = { starts_at: at(from), ends_at: at(from + 30 * DAY) };
      if (!('next_billed_at' in p)) s.next_billed_at = s.current_billing_period.ends_at;
    }
    if ('scheduled_change' in p && !('next_billed_at' in p)) {
      if (p.scheduled_change && p.scheduled_change.action === 'cancel') s.next_billed_at = null;
      else if (p.scheduled_change === null && s.current_billing_period) s.next_billed_at = s.current_billing_period.ends_at;
    }
    s.updated_at = stamp();
    return clone(s);
  }
  /* A copy of the stored one as an event would carry it (subscription.created adds its transaction). */
  const created = (sid) => Object.assign(get(sid), { transaction_id: txnOf.get(sid) || null });
  function adjustment(o = {}) {
    const t = stamp();
    return { id: o.id || id('adj'), action: o.action || 'refund', type: o.type || 'full', status: o.status || 'approved',
      transaction_id: o.txn || id('txn'), subscription_id: o.sub === undefined ? null : o.sub, customer_id: o.customer || id('ctm'),
      reason: 'requested by the customer ' + email, currency_code: 'USD', items: [], totals: { total: '999', currency_code: 'USD' },
      created_at: o.created_at || t, updated_at: o.updated_at || t };
  }
  /* The notification's body. escape: every / written \/; spaces: laid out with indents. Either way only a
     signature over the bytes as sent verifies. */
  function event(type, data, o = {}) {
    const obj = { event_id: id('evt'), event_type: type, occurred_at: stamp(), notification_id: id('ntf'), data };
    let body = o.spaces ? JSON.stringify(obj, null, 2) : JSON.stringify(obj);
    if (o.escape) body = body.replace(/\//g, '\\/');
    return { body, obj };
  }
  /* Paddle-Signature for `body` at `ts`; extraH1 goes first, so the right value is the second. */
  function sign(secret, ts, body, extraH1) {
    const h1 = crypto.createHmac('sha256', secret).update(String(ts) + ':').update(Buffer.isBuffer(body) ? body : Buffer.from(String(body))).digest('hex');
    return 'ts=' + ts + (extraH1 ? ';h1=' + extraH1 : '') + ';h1=' + h1;
  }
  function failNext(method, pathRe, o = {}) { fails.push({ method, re: pathRe, status: o.status || (o.data ? 200 : 500), code: o.code || 'internal_error', retryAfter: o.retryAfter, times: o.times || 1, data: o.data }); }
  const meta = () => ({ request_id: 'req-' + (++req) });
  const error = (status, type, code, headers) => json(status, { error: { type, code, detail: code }, meta: meta() }, headers);

  async function handler(r) {
    const u = new URL(r.url);
    const rec = { method: r.method, path: u.pathname, status: 0 };
    calls.push(rec);
    const answer = (res) => { rec.status = res.status; return res; };
    if (r.headers.get('authorization') !== 'Bearer ' + key) return answer(error(401, 'request_error', 'authentication_malformed'));
    const fi = fails.findIndex((f) => f.method === r.method && f.re.test(u.pathname));
    if (fi >= 0) {
      const f = fails[fi];
      if (--f.times <= 0) fails.splice(fi, 1);
      if (f.data) return answer(json(f.status, { data: clone(f.data), meta: meta() }));
      return answer(error(f.status, f.status === 429 ? 'request_error' : 'api_error', f.code, f.retryAfter !== undefined ? { 'retry-after': String(f.retryAfter) } : null));
    }
    let m = /^\/subscriptions\/(sub_[a-z\d]{26})$/.exec(u.pathname);
    if (r.method === 'GET' && m) {
      const s = subs.get(m[1]);
      return answer(s ? json(200, { data: clone(s), meta: meta() }) : error(404, 'request_error', 'entity_not_found'));
    }
    m = /^\/subscriptions\/(sub_[a-z\d]{26})\/cancel$/.exec(u.pathname);
    if (r.method === 'POST' && m) {
      const s = subs.get(m[1]);
      if (!s) return answer(error(404, 'request_error', 'entity_not_found'));
      if (!/^application\/json\b/i.test(String(r.headers.get('content-type') || ''))) return answer(error(415, 'request_error', 'unsupported_media_type'));
      let b = null;
      try { b = JSON.parse(await r.text()); } catch (e) { b = null; }
      const when = b && b.effective_from;
      if (when !== 'immediately' && when !== 'next_billing_period') return answer(error(400, 'request_error', 'invalid_field'));
      if (s.status === 'canceled') return answer(error(400, 'request_error', 'subscription_update_when_canceled'));
      if (when === 'immediately') Object.assign(s, { status: 'canceled', canceled_at: stamp(), scheduled_change: null, next_billed_at: null, current_billing_period: null });
      else Object.assign(s, { scheduled_change: { action: 'cancel', effective_at: s.current_billing_period ? s.current_billing_period.ends_at : stamp(), resume_at: null }, next_billed_at: null });
      s.updated_at = stamp();
      return answer(json(200, { data: clone(s), meta: meta() }));
    }
    unexpected.push(r.method + ' ' + u.pathname);
    return answer(error(404, 'request_error', 'not_found'));
  }

  return { handler, put, get, change, created, failNext, calls, unexpected, id, sub, adjustment, event, sign, sentinels: [sentinel, email, link], stamp, at };
}

module.exports = { createPaddleFake };
