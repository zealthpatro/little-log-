/* Cubby Pro on the web: the Paddle billing Worker's router, served at pay.little-cubby.com (Paddle plan PR1b).
 *
 * This build answers five routes. The first four need no secret or the environment check, so they work while the
 * live Paddle account is still being set up:
 *   GET  /            the product page (pay-page.js)
 *   GET  /done        the page Paddle's checkout returns to
 *   GET  /health      the policy and switches this Worker runs, and which page words it serves
 *   POST /csp-report  one log line per report, the directive and the blocked origin, nothing else; no store
 *   POST /webhook     Paddle's notifications (PR2), outside every switch and limiter; every state change it makes
 *                     is billing-store.js's. Until PADDLE_ENV and the prices are committed (PR5) a signed delivery
 *                     answers 500 config and changes nothing.
 * HEAD works wherever GET does. Anything else is a 404, a known route with another method a 405.
 *
 * Every answer, errors included, carries the enforced strict policy from paddle-core (no script source at all, so
 * nothing runs on this host, injected or not) and SECURITY_HEADERS. If the policy cannot be built, a deny-all
 * policy goes out instead; an answer never leaves without one.
 *
 * The policy mode and the two switches come from wrangler.toml [vars], committed, never from a --var flag. This
 * build serves one value of each (BUILT). Any other value, or none, changes no page: /health answers 503 naming
 * the switch, so pay(live) goes red until the config and the build agree.
 */
import { cspHeaders, cspHash, parseCspReport, CSP_REPORT_MAX, verifySignature, parseSignatureHeader, checkPolicy, envCheck, versionOf, POLICY } from './paddle-core.js';
import { PAGE_CSS, PRODUCT_HTML, DONE_HTML, pageId } from './pay-page.js';
import { IDS, storeFor, handleEvent } from './billing-store.js';

export const BUILT = Object.freeze({ CSP_MODE: Object.freeze(['strict']), PAY_PAGE: Object.freeze(['off']), SELLING: Object.freeze(['off']) });

/* No Permissions-Policy `payment=()`: from go-live Apple Pay and Google Pay run inside Paddle's frame. */
export const SECURITY_HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'strict-transport-security': 'max-age=31536000',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), usb=()',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex',
});
const DENY_ALL = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/* Per isolate: the policy for this build's styles, and the id of its words. */
let policyOnce = null, idOnce = null;
function policy() {
  if (!policyOnce) policyOnce = cspHash(PAGE_CSS).then((css) => cspHeaders('strict', { css })).catch(() => { policyOnce = null; return null; });
  return policyOnce;
}
function wordsId() {
  if (!idOnce) idOnce = pageId().catch(() => { idOnce = null; return 'unknown'; });
  return idOnce;
}

async function secure(res) {
  const h = new Headers(res.headers);
  for (const k of [...h.keys()]) if (/^(access-control-|content-security-policy|reporting-endpoints$)/i.test(k)) h.delete(k);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) h.set(k, v);
  const p = await policy();
  if (p) for (const [k, v] of Object.entries(p)) h.set(k, v);
  else h.set('content-security-policy', DENY_ALL);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

const answer = (body, status, type, head) => new Response(head ? null : body, { status, headers: { 'content-type': type } });
const html = (body, head) => answer(body, 200, 'text/html; charset=utf-8', head);
const text = (body, status, head) => answer(body, status, 'text/plain; charset=utf-8', head);
const refuse = (allow) => { const r = text('Method not allowed', 405); r.headers.set('allow', allow); return r; };

/* What [vars] names that this build does not serve; [] when the config and the build agree. */
function unbuilt(env) {
  const e = env || {};
  return Object.keys(BUILT).filter((k) => !BUILT[k].includes(e[k] === undefined ? undefined : String(e[k])));
}

async function health(env, head) {
  const bad = unbuilt(env);
  const body = { ok: bad.length === 0, csp: 'strict', payPage: 'off', selling: 'off', page: await wordsId() };
  if (bad.length) body.unbuilt = bad;
  return answer(JSON.stringify(body), bad.length ? 503 : 200, 'application/json; charset=utf-8', head);
}

/* The body, read up to max bytes and no further; null past that. */
async function readCapped(request, max) {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { try { await reader.cancel(); } catch (e) { /* already closed */ } return null; }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}

async function cspReport(request) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > CSP_REPORT_MAX) return text('Too large', 413);
  const body = await readCapped(request, CSP_REPORT_MAX);
  if (body === null) return text('Too large', 413);
  const r = parseCspReport(request.headers.get('content-type'), body);
  for (const line of r.lines) console.log(line);
  return r.status === 204 ? new Response(null, { status: 204 }) : text('Not a report', r.status);
}

/* ---------- POST /webhook ----------
   In this order, and nothing before the store is reached makes a subrequest, so a forged, stale or misconfigured
   delivery costs one HMAC: the size (64 KB, declared or streamed), the secret, the signature over the raw bytes as
   received (any h1, so a rotation's second value works), the config (the policy, the service account, envCheck,
   the prices), the event's shape and ids, its freshness (the signature's ts, 72 h back to 5 min ahead), its type.
   Every answer keeps the strict headers; the log says the type, the outcome and the Paddle id, never the body. */
const WEBHOOK_MAX = 65536;
const FRESH_BACK_MS = 72 * 3600000, FRESH_AHEAD_MS = 5 * 60000;
export const HANDLED = Object.freeze(['subscription.created', 'subscription.updated', 'subscription.activated', 'subscription.trialing',
  'subscription.past_due', 'subscription.paused', 'subscription.resumed', 'subscription.canceled', 'adjustment.created', 'adjustment.updated']);
/* Answered 503, so Paddle delivers again: a lost store race or a Firestore error, a cancel that has not landed, a
   full refund that came before its subscription's bind. */
const BUSY = new Set(['busy', 'cancel_pending', 'unbound_refund']);
const hookSays = (type, outcome, id) => console.log('paddle_webhook ' + type + ' ' + outcome + (id ? ' ' + id : ''));
const hookAnswer = (status, body, type, outcome, id) => { hookSays(type, outcome, id); return text(body, status); };

/* PADDLE_PRICES: { monthly: { trial, noTrial }, annual: { trial, noTrial } }, the four pri_ ids; null when not that. */
function priceIdsOf(v) {
  let p; try { p = JSON.parse(String(v || '')); } catch (e) { return null; }
  const ids = [];
  for (const plan of ['monthly', 'annual']) for (const k of ['trial', 'noTrial']) ids.push(p && p[plan] && p[plan][k]);
  return ids.every((x) => typeof x === 'string' && IDS.pri.test(x)) ? ids : null;
}
/* DISCOUNT_IDS: a comma list of dsc_ ids, empty at launch; null when it holds anything else. */
function discountIdsOf(v) {
  const ids = String(v === undefined ? '' : v).split(',').map((x) => x.trim()).filter(Boolean);
  return ids.every((x) => IDS.dsc.test(x)) ? ids : null;
}
function webhookConfig(env) {
  try { checkPolicy(POLICY); } catch (e) { return { ok: false, why: 'policy' }; }
  let sa = null;
  try { sa = JSON.parse(String(env.FIREBASE_SA_KEY || '')); } catch (e) { sa = null; }
  if (!sa || typeof sa.project_id !== 'string' || typeof sa.client_email !== 'string' || typeof sa.private_key !== 'string') return { ok: false, why: 'sa' };
  const e = envCheck(env, sa, POLICY);
  if (!e.ok) return { ok: false, why: e.why };
  const priceIds = priceIdsOf(env.PADDLE_PRICES);
  if (!priceIds) return { ok: false, why: 'prices' };
  const discountIds = discountIdsOf(env.DISCOUNT_IDS);
  if (!discountIds) return { ok: false, why: 'discounts' };
  return { ok: true, sa, apiBase: e.apiBase, priceIds, discountIds };
}
/* { type, data } with every id a handled type relies on on its pattern, or null. */
function parseEvent(bytes) {
  let j;
  try { j = JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { return null; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const type = j.event_type, data = j.data;
  if (typeof type !== 'string' || !/^[a-z][a-z_]{0,39}\.[a-z][a-z_]{0,39}$/.test(type)) return null;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (!HANDLED.includes(type)) return { type, data };
  if (type.startsWith('subscription.')) {
    if (!IDS.sub.test(String(data.id)) || versionOf(data.updated_at) === null) return null;
    if (type === 'subscription.created' && !IDS.txn.test(String(data.transaction_id))) return null;
  } else {
    if (!IDS.adj.test(String(data.id)) || versionOf(data.updated_at || data.created_at) === null) return null;
    if (data.subscription_id !== undefined && data.subscription_id !== null && !IDS.sub.test(String(data.subscription_id))) return null;
  }
  return { type, data };
}
async function webhook(request, env) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > WEBHOOK_MAX) return hookAnswer(413, 'Too large', '-', 'too_large');
  const body = await readCapped(request, WEBHOOK_MAX);
  if (body === null) return hookAnswer(413, 'Too large', '-', 'too_large');
  const secret = env.PADDLE_WEBHOOK_SECRET;
  if (typeof secret !== 'string' || !secret) return hookAnswer(500, 'config', '-', 'config_secret');
  const sigHeader = request.headers.get('paddle-signature');
  if (!(await verifySignature(sigHeader, body, secret))) return hookAnswer(401, 'Bad signature', '-', 'bad_sig');
  const cfg = webhookConfig(env);
  if (!cfg.ok) return hookAnswer(500, 'config', '-', 'config_' + cfg.why);
  const ev = parseEvent(body);
  if (!ev) return hookAnswer(400, 'Bad event', '-', 'bad_event');
  const ts = Number(parseSignatureHeader(sigHeader).ts) * 1000, now = Date.now();
  if (now - ts > FRESH_BACK_MS || ts - now > FRESH_AHEAD_MS) return hookAnswer(400, 'Stale', ev.type, 'stale');
  if (!HANDLED.includes(ev.type)) return hookAnswer(200, 'ignored', ev.type, 'ignored');
  const out = await handleEvent(storeFor(env, cfg), ev.type, ev.data);
  const busy = BUSY.has(out.outcome);
  return hookAnswer(busy ? 503 : 200, busy ? 'Busy' : 'ok', ev.type, out.outcome, out.id);
}

async function route(request, env) {
  const { pathname } = new URL(request.url);
  const m = request.method;
  const read = m === 'GET' || m === 'HEAD';
  if (pathname === '/webhook') return m === 'POST' ? webhook(request, env) : refuse('POST');
  if (pathname === '/' || pathname === '/done') {
    if (!read) return refuse('GET, HEAD');
    return html(pathname === '/' ? PRODUCT_HTML : DONE_HTML, m === 'HEAD');
  }
  if (pathname === '/health') return read ? health(env, m === 'HEAD') : refuse('GET, HEAD');
  if (pathname === '/csp-report') return m === 'POST' ? cspReport(request) : refuse('POST');
  return text('Not found', 404, m === 'HEAD');
}

export default {
  async fetch(request, env) {
    let res;
    try { res = await route(request, env); } catch (e) {
      console.log('pay_error ' + String((e && e.name) || 'Error').replace(/[^\w]/g, '').slice(0, 40));
      res = text('Something went wrong', 500);
    }
    return secure(res);
  },
};
