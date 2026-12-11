/* Cubby Pro billing Worker — Lemon Squeezy (Merchant of Record) variant.

   BUILT, NOT LIVE. Mirrors worker.js (Stripe, kept for reference). At go-live, point wrangler `main`
   at this file (or replace worker.js) and deploy — see README.md. It is the ONLY writer of
   households/{hid}.pro, and the entitlement vocabulary it writes (trialing|active|past_due|paused|
   canceled) is normalized to MATCH the existing client, so app-side isPro() needs ZERO changes —
   only PRO_CFG.checkoutUrl/portalUrl point here.

     POST /checkout  {hid, idToken, plan}  -> Lemon Squeezy hosted-checkout URL (variant carries the 7-day trial)
     POST /webhook   (X-Signature)         -> updates households/{hid}.pro in Firestore
     POST /portal    {hid, idToken}        -> fresh Lemon Squeezy customer-portal URL for that household
   /checkout and /portal answer only an owner of the household, signed in (guard.js). The subscription
   is read from households/{hid}.pro, never taken from the request, and the portal URL is fetched fresh
   each time rather than stored where every member can read it.

   Secrets (wrangler secret put ...): LEMONSQUEEZY_API_KEY, LS_WEBHOOK_SECRET, FIREBASE_SA_KEY (one-line JSON).
   Vars (wrangler.toml): ALLOWED_ORIGINS, LS_STORE_ID, LS_VARIANT_MONTHLY, LS_VARIANT_ANNUAL.
   ⚠ Verify in Lemon Squeezy TEST MODE (test store) before flipping to live keys. */

import { ownerOf, googleToken, householdUrl } from './guard.js';

const LS_API = 'https://api.lemonsqueezy.com/v1';
const LS_HEADERS = (env) => ({
  authorization: 'Bearer ' + env.LEMONSQUEEZY_API_KEY,
  accept: 'application/vnd.api+json',
  'content-type': 'application/vnd.api+json',
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const cors = corsHeaders(origin, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      if (url.pathname === '/health') return json({ ok: true }, cors);
      if (request.method !== 'POST') return json({ error: 'POST only' }, cors, 405);
      if (url.pathname === '/checkout') return await checkout(request, env, cors);
      if (url.pathname === '/portal') return await portal(request, env, cors);
      if (url.pathname === '/webhook') return await webhook(request, env);
      return json({ error: 'not found' }, cors, 404);
    } catch (e) {
      console.error(e && e.stack || e);
      return json({ error: 'internal' }, cors, 500);
    }
  }
};

function corsHeaders(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : (allowed[0] || ''),
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Vary': 'Origin'
  };
}
function json(obj, headers, status) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { ...headers, 'content-type': 'application/json' } });
}
function okOrigin(origin, env) {
  return (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).includes(origin);
}

/* ---------- endpoints ---------- */
async function checkout(request, env, cors) {
  const origin = request.headers.get('Origin') || '';
  if (!okOrigin(origin, env)) return json({ error: 'origin' }, cors, 403);
  const body = await request.json().catch(() => ({}));
  const who = await ownerOf(body, env);
  if (!who.ok) return json({ error: who.error }, cors, who.status);
  const plan = body.plan;
  const variantId = plan === 'monthly' ? env.LS_VARIANT_MONTHLY : env.LS_VARIANT_ANNUAL;

  const r = await fetch(LS_API + '/checkouts', {
    method: 'POST',
    headers: LS_HEADERS(env),
    body: JSON.stringify({
      data: {
        type: 'checkouts',
        attributes: {
          // `custom` is echoed back in the webhook (meta.custom_data) so we can map to the household.
          checkout_data: { email: who.email || undefined, custom: { hid: who.hid } },
          product_options: { redirect_url: origin + '/app/?pro=success' },
          checkout_options: { embed: false }
        },
        relationships: {
          store: { data: { type: 'stores', id: String(env.LS_STORE_ID) } },
          variant: { data: { type: 'variants', id: String(variantId) } }
        }
      }
    })
  });
  const d = await r.json();
  if (!r.ok) throw new Error('ls checkout: ' + JSON.stringify(d).slice(0, 300));
  return json({ url: d.data.attributes.url }, cors);
}

async function portal(request, env, cors) {
  const origin = request.headers.get('Origin') || '';
  if (!okOrigin(origin, env)) return json({ error: 'origin' }, cors, 403);
  const who = await ownerOf(await request.json().catch(() => ({})), env);
  if (!who.ok) return json({ error: who.error }, cors, who.status);
  const subId = who.pro.subId;
  if (!subId || !/^\d{1,20}$/.test(subId)) return json({ error: 'no plan' }, cors, 404);
  const r = await fetch(LS_API + '/subscriptions/' + subId, { headers: LS_HEADERS(env) });
  const d = await r.json();
  if (!r.ok) throw new Error('ls portal: ' + JSON.stringify(d).slice(0, 300));
  const portalUrl = d.data.attributes.urls && d.data.attributes.urls.customer_portal;
  return json({ url: portalUrl }, cors);
}

async function webhook(request, env) {
  const payload = await request.text();
  const sig = request.headers.get('X-Signature') || '';
  if (!(await verifyLemonSig(payload, sig, env.LS_WEBHOOK_SECRET))) {
    return new Response('bad signature', { status: 400 });
  }
  const event = JSON.parse(payload);
  const name = event.meta && event.meta.event_name;
  const hid = event.meta && event.meta.custom_data && event.meta.custom_data.hid;
  const data = event.data || {};
  // All subscription_* events carry the full subscription object; map every one to the entitlement.
  if (hid && name && name.indexOf('subscription_') === 0 && data.type === 'subscriptions') {
    await setPro(env, hid, data.attributes || {}, String(data.id || ''));
  }
  return new Response('ok', { status: 200 });
}

// Normalize Lemon Squeezy status -> the SAME vocabulary the Stripe worker wrote, so the client's
// isPro() (trialing|active|past_due + 3-day grace) is unchanged. `status` and `active` always agree: a
// family that has Pro is never written with a status that says it has not, so every reader (the app,
// ops.js, the admin directory) gets the same answer from either field.
// Lemon Squeezy 'cancelled' means the parent cancelled and the plan runs on until ends_at, then it
// becomes 'expired'. So a cancelled plan with ends_at still ahead is written status 'active', active
// true, until = ends_at (a parent who cancels keeps the rest of what she paid for), exactly what
// worker.js gets from Stripe's cancel_at_period_end. A cancelled plan with no end ahead, and an
// expired one, are written 'canceled' with Pro off.
// Every write also records the event's own time (pro.eventAt) and is ordered by it; see setPro below.
const LS_STATUS = { on_trial: 'trialing', active: 'active', past_due: 'past_due', paused: 'paused', unpaid: 'past_due', cancelled: 'canceled', expired: 'canceled' };

/* Each subscription event is applied at most once and never over a newer one.
   Lemon Squeezy retries a failed delivery with backoff, so an older event can arrive after a newer one: a
   late past_due from before a renewal would turn a paying family's Pro off once the app's 3-day grace
   ran out, and a late active from before an expiry would give Pro back. Every payload carries
   attributes.updated_at, so the household keeps it as pro.eventAt (ms) and an event older than the one
   stored is acknowledged and written nowhere.
   - The order is only as fine as Lemon Squeezy's clock, which counts whole seconds. An equal time is the
     same event delivered again, or a different one in the same second: it is written, so the later
     delivery wins, as it did before this change. When the result would be identical it is not written at
     all, so a repeat leaves the same pro map and the same updateTime.
   - An event with no readable updated_at cannot be placed in the order: it is written, as the Worker
     always did (the last delivery wins), and the household keeps the time it already held, so the events
     that do carry a time are still ordered around it. A household written before this change holds no
     time, so any timed event writes over it.
   - A household that does not exist is acknowledged (200) and nothing is written: a PATCH with an
     updateMask would otherwise create a document holding only pro. A plan for a household that is gone
     is not a retry worth having.
   - The write is one documents:commit with the updateTime of the read as its precondition, so a second
     delivery that wrote in between is never overwritten blind. The precondition travels in the body (the
     query-string form is refused by Firestore). When it fails, the household is read again and the
     decision is made again, up to SET_PRO_TRIES times; if it still cannot write, this throws, the
     webhook answers non-2xx and Lemon Squeezy delivers it again. */
const SET_PRO_TRIES = 4;
const PRO_FIELDS = ['active', 'plan', 'status', 'until', 'customer', 'subId', 'eventAt'];
const PRO_RACED = /^(FAILED_PRECONDITION|ABORTED|NOT_FOUND|ALREADY_EXISTS)$/;

async function setPro(env, hid, attrs, subId) {
  const cancelled = attrs.status === 'cancelled';
  const endsAt = cancelled ? Date.parse(attrs.ends_at || '') || 0 : 0; // ms; a cancelled plan runs on until here
  const runsOn = endsAt > Date.now();
  const status = runsOn ? 'active' : (LS_STATUS[attrs.status] || 'canceled');
  const active = runsOn || ['trialing', 'active', 'past_due'].includes(status);
  const endIso = cancelled ? (attrs.ends_at || attrs.renews_at) : (attrs.renews_at || attrs.ends_at || attrs.trial_ends_at);
  const until = endIso ? Date.parse(endIso) || 0 : 0; // ms
  const eventAt = Date.parse(attrs.updated_at || '') || 0; // ms; when Lemon Squeezy last changed this subscription; 0 = not given
  const timed = eventAt > 0;
  const sa = JSON.parse(env.FIREBASE_SA_KEY);
  const token = await googleToken(sa);
  const headers = { authorization: 'Bearer ' + token };
  const url = householdUrl(sa, hid);
  const base = {
    active: { booleanValue: active },
    plan: { stringValue: 'base' },
    status: { stringValue: status },
    until: { integerValue: String(until) },
    customer: { stringValue: String(attrs.customer_id || '') },
    subId: { stringValue: String(subId || '') }
  };
  for (let i = 0; i < SET_PRO_TRIES; i++) {
    const r = await fetch(url + '?mask.fieldPaths=pro', { headers });
    if (r.status === 404) { // no such household: never create one
      console.error('lemonsqueezy webhook: no household ' + hid + ' for subscription ' + subId + ' (' + status + '), nothing written');
      return;
    }
    if (!r.ok) throw new Error('firestore read ' + r.status + ': ' + await r.text());
    const d = await r.json();
    const stored = (d.fields && d.fields.pro && d.fields.pro.mapValue && d.fields.pro.mapValue.fields) || {};
    const storedAt = Number(stored.eventAt && stored.eventAt.integerValue) || 0;
    if (timed && storedAt > eventAt) return; // a newer event already holds the household
    const plan = Object.assign({}, base, { eventAt: { integerValue: String(timed ? eventAt : storedAt) } });
    if (PRO_FIELDS.every((k) => JSON.stringify(stored[k] || null) === JSON.stringify(plan[k]))) return; // the same event again
    const c = await fetch(url.slice(0, url.indexOf('/documents/')) + '/documents:commit', {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json' }, headers),
      body: JSON.stringify({ writes: [{
        update: { name: d.name, fields: { pro: { mapValue: { fields: Object.assign({}, plan, { updatedAt: { integerValue: String(Date.now()) } }) } } } },
        updateMask: { fieldPaths: ['pro'] },
        currentDocument: { updateTime: d.updateTime }
      }] })
    });
    if (c.ok) return;
    let j = null; try { j = await c.json(); } catch (e) {}
    if (!PRO_RACED.test(String((j && j.error && j.error.status) || ''))) throw new Error('firestore commit ' + c.status + ': ' + JSON.stringify(j).slice(0, 300));
    // somebody wrote between the read and the write: read again and decide again
  }
  throw new Error('firestore: household ' + hid + ' kept changing under the write; Lemon Squeezy will deliver it again');
}

/* ---------- Lemon Squeezy webhook signature: HMAC-SHA256 hex of the raw body ---------- */
async function verifyLemonSig(payload, header, secret) {
  if (!header || !secret) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const hex = [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
  if (hex.length !== header.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ header.charCodeAt(i);
  return diff === 0;
}
