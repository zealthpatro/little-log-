/* Cubby Pro on the web, Paddle Billing: the two calls the billing Worker makes to Paddle's API (Paddle plan PR2).
 *
 *   const paddle = createPaddle({ apiBase, key, now, alarm });
 *   await paddle.getSub(id)            GET  /subscriptions/{id}
 *   await paddle.cancelSub(id, when)   POST /subscriptions/{id}/cancel, effective_from = when
 *
 * apiBase comes only from paddle-core's envCheck (never from env), key is the PADDLE_API_KEY secret. Every call is
 * checked against paddle-core's permission table first: a call with no row there is never made (it throws).
 *
 * Never throws on HTTP: each call answers { ok, status, data } or { ok: false, status, code, retryAfter, paused }.
 * - 429: alarm paddle_429, and every call in this isolate is paused until Retry-After has passed (60 s when the
 *   header is missing or not a number of seconds, held between 1 and 300). While paused a call answers
 *   { ok: false, status: 429, paused: true } and nothing is sent. Nothing is retried inside one delivery.
 * - 401 or 403: alarm paddle_auth. Any other failure, the network included: alarm paddle_down.
 * One log line per call, the method, the path template and the status: never an id, a body, the key or a link.
 */
import { permissionFor } from './paddle-core.js';

const PAUSE_DEFAULT_S = 60, PAUSE_MIN_S = 1, PAUSE_MAX_S = 300;
const TIMEOUT_MS = 10000;
const WHEN = ['immediately', 'next_billing_period'];

/* Per isolate: no call to Paddle before this time (ms). */
let pausedUntil = 0;

const pauseFor = (header) => {
  const s = /^\s*\d{1,6}\s*$/.test(String(header || '')) ? Number(header) : PAUSE_DEFAULT_S;
  return Math.min(PAUSE_MAX_S, Math.max(PAUSE_MIN_S, s));
};

/* alarm(code, paddleId): raised by the caller with its next write. */
export function createPaddle({ apiBase, key, now, alarm }) {
  const clock = now || (() => Date.now());
  const raise = alarm || (() => {});
  async function call(method, pathname, template, id, body) {
    if (!permissionFor(method, pathname)) throw new Error('paddle_api: no permission row for ' + method + ' ' + template);
    const say = (status) => console.log('paddle_api ' + method + ' ' + template + ' ' + status);
    if (clock() < pausedUntil) { say('paused'); return { ok: false, status: 429, paused: true }; }
    let res;
    try {
      res = await fetch(apiBase + pathname, {
        method,
        headers: Object.assign({ authorization: 'Bearer ' + key, accept: 'application/json' }, body ? { 'content-type': 'application/json' } : {}),
        body: body || undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      say('network');
      raise('paddle_down', id);
      return { ok: false, status: 0, code: 'network' };
    }
    say(String(res.status));
    let j = null;
    try { j = await res.json(); } catch (e) { j = null; }
    if (res.ok && j && j.data && typeof j.data === 'object' && !Array.isArray(j.data)) return { ok: true, status: res.status, data: j.data };
    const code = j && j.error && typeof j.error.code === 'string' ? j.error.code.replace(/[^\w]/g, '').slice(0, 60) : 'error';
    if (res.status === 429) {
      const retryAfter = pauseFor(res.headers.get('retry-after'));
      pausedUntil = Math.max(pausedUntil, clock() + retryAfter * 1000);
      raise('paddle_429', id);
      return { ok: false, status: 429, code, retryAfter };
    }
    raise(res.status === 401 || res.status === 403 ? 'paddle_auth' : 'paddle_down', id);
    return { ok: false, status: res.status, code };
  }
  return {
    getSub: (id) => call('GET', '/subscriptions/' + id, '/subscriptions/{id}', id),
    cancelSub: (id, when) => {
      if (!WHEN.includes(when)) throw new Error('paddle_api: effective_from must be one of ' + WHEN.join(', '));
      return call('POST', '/subscriptions/' + id + '/cancel', '/subscriptions/{id}/cancel', id, JSON.stringify({ effective_from: when }));
    },
  };
}
