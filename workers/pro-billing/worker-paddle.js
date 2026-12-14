/* Cubby Pro on the web: the Paddle billing Worker's router, served at pay.little-cubby.com (Paddle plan PR1b).
 *
 * This build answers four routes. None needs a secret or the environment check, so they work while the live
 * Paddle account is still being set up:
 *   GET  /            the product page (pay-page.js)
 *   GET  /done        the page Paddle's checkout returns to
 *   GET  /health      the policy and switches this Worker runs, and which page words it serves
 *   POST /csp-report  one log line per report, the directive and the blocked origin, nothing else; no store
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
import { cspHeaders, cspHash, parseCspReport, CSP_REPORT_MAX } from './paddle-core.js';
import { PAGE_CSS, PRODUCT_HTML, DONE_HTML, pageId } from './pay-page.js';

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

async function route(request, env) {
  const { pathname } = new URL(request.url);
  const m = request.method;
  const read = m === 'GET' || m === 'HEAD';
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
