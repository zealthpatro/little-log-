/* Cubby edge worker.
   - Proxies the reserved Firebase namespace (/__/*) to firebaseapp.com so Google sign-in
     runs on little-cubby.com itself (authDomain = little-cubby.com).
   - POST /api/send-signin-link: mints a Firebase email sign-in link via the Identity Toolkit
     Admin API (service account) and sends it through Resend, from our own domain. We do this
     because Firebase's built-in email sender has poor Gmail deliverability. The client still
     completes sign-in with signInWithEmailLink(); only the SENDING moves here.
   - Everything else: static assets.

   Secrets (set with `wrangler secret put`, never in the repo):
     RESEND_API_KEY            - Resend API key
     FIREBASE_SERVICE_ACCOUNT  - the service-account JSON (one line), used to mint the link
   Vars (wrangler.toml): MAIL_FROM - the verified Resend sender, e.g. "Cubby <noreply@mail.little-cubby.com>"
*/

import { impact as prelaunchImpact, lines as impactLines, health as impactHealth, READ_LIMIT } from './workers/funnel/prelaunch.mjs';
import { snapshot as funnelSnapshotOf, activity as funnelActivityOf, stepKey, dayKey as funnelDay } from './workers/funnel/core.mjs';
import { ingest as usageIngest, newIsolate as usageNewIsolate, modeOf as usageModeOf, LIMITS as USAGE_LIMITS, runRetention as usageRunRetention, eraseUid as usageEraseUid, eraseHid as usageEraseHid, orphanSweep as usageOrphanSweep, markHidErase as usageMarkHidErase, erasePending as usageErasePending, internalSet as usageInternalSet, ceilingsOf as usageCeilingsOf, takeSlots as usageTakeSlots, retentionSpent as usageRetentionSpent, ceilingKey as usageCeilingKey, MEMBERSHIP_TTL_MS as USAGE_MEMBERSHIP_TTL_MS, PENDING_UID as USAGE_PENDING_UID, ERASE_STEPS_PER_TICK as USAGE_ERASE_STEPS, RETENTION_DAY_EXTRA as USAGE_RETENTION_DAY_EXTRA } from './workers/usage/core.mjs';

const OAUTH_SCOPE = 'https://www.googleapis.com/auth/identitytoolkit';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const OOB_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode';

function json(data, status) {
  return new Response(JSON.stringify(data), { status: status || 200, headers: { 'content-type': 'application/json' } });
}
/* A text field of a JSON body: the string, '' when it is absent (undefined or null), and null when it is
   there but is not a string ({}, [], 42, true), which the caller answers as 400 bad_request. Five routes
   called .trim() on the raw value, so a non-string email or token threw out of the fetch handler and the
   platform answered with its own error page (found by tools/fuzz_worker.js; test/worker-routes.test.js 9). */
function bodyText(body, key) {
  const v = body && typeof body === 'object' ? body[key] : undefined;
  if (v === undefined || v === null) return '';
  return typeof v === 'string' ? v : null;
}
/* The one way to ask a rate limiter. True only when the request should be held back.

   Almost every route fails OPEN when its limiter is unavailable, on purpose: a limiter outage must
   never block a parent signing in or logging a dose, and each route has a stronger check behind it
   (same-origin, the per-address and per-network sign-in ceilings, a per-code guess count, a signed
   ticket). The page-view counter alone fails CLOSED ({ failClosed: true }), because a lost count
   costs nothing. Failing SILENTLY was the gap. Every call site used to catch the error and throw it
   away, so when production was seen never to return a 429 (73 bad dose tickets in a row, one a
   second, against 10 a minute) nobody could tell a limiter that throws from one that allows. It was
   neither: a Cloudflare limiter is approximate and far looser than its number (a burst gets a few
   429s, a steady trickle gets none; wrangler.toml has the measurements). A reply without a boolean
   `success` used to DENY, which failed closed everywhere. Now a throw and a malformed reply are
   logged and follow the route's policy, a denial is logged and refused, and an allow logs nothing,
   so `wrangler tail` can tell them apart.
   docs/postmortems/2026-10-27-rate-limiters-never-denied.md; test/ratelimit.test.js. */
async function rateLimited(limiter, key, where, opts) {
  if (!limiter) return false;
  const unavailable = !!(opts && opts.failClosed);
  let r;
  try { r = await limiter.limit({ key }); }
  catch (e) { _rlLog('ratelimit_throw', where); return unavailable; }
  if (!r || typeof r.success !== 'boolean') { _rlLog('ratelimit_shape', where); return unavailable; }
  if (!r.success) _rlLog('ratelimit_deny', where);
  return !r.success;
}
/* What a limiter line may say: the reason and the route, NOTHING else. Every key carries the client's
   IP or network (clientIpKey), and a limiter's error text or reply may repeat it, so neither the key,
   the error message nor the reply is ever logged; the November work stores networks only as HMAC tags.
   And at most RL_LOG_PER_MIN lines a minute per reason and route in an isolate, then one
   `ratelimit_dropped <reason> <route> <n>` when the minute turns, so a flood of refused requests cannot
   become a log-volume lever. The map is bounded: a handful of reasons times a fixed set of routes. */
const RL_LOG_PER_MIN = 5;
const _rlLogState = new Map();
function _rlLog(reason, where) {
  const win = Math.floor(Date.now() / 60000), id = reason + ' ' + where;
  let st = _rlLogState.get(id);
  if (!st || st.win !== win) {
    if (st && st.dropped) console.log('ratelimit_dropped', reason, where, st.dropped);
    st = { win, logged: 0, dropped: 0 };
    _rlLogState.set(id, st);
  }
  if (st.logged >= RL_LOG_PER_MIN) { st.dropped++; return; }
  st.logged++;
  if (reason === 'ratelimit_deny') console.log(reason, where); else console.error(reason, where);
}
function b64url(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlStr(s) { return b64url(new TextEncoder().encode(s)); }
function pemToDer(pem) {
  const body = pem.replace(/-----BEGIN [^-]+-----/, '').replace(/-----END [^-]+-----/, '').replace(/\s+/g, '');
  const raw = atob(body);
  const der = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) der[i] = raw.charCodeAt(i);
  return der.buffer;
}

// Service account -> short-lived OAuth access token (RS256 JWT signed via WebCrypto).
async function getAccessToken(sa, scope) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claim = { iss: sa.client_email, scope: scope || OAUTH_SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 };
  const unsigned = b64urlStr(JSON.stringify(header)) + '.' + b64urlStr(JSON.stringify(claim));
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const assertion = unsigned + '.' + b64url(sig);
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=' + assertion
  });
  if (!res.ok) throw new Error('token ' + res.status);
  return (await res.json()).access_token;
}

// Ask Identity Toolkit for the email sign-in link instead of letting it send the email.
async function generateSignInLink(token, email, continueUrl) {
  const res = await fetch(OOB_URL, {
    method: 'POST',
    headers: { 'authorization': 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ requestType: 'EMAIL_SIGNIN', email: email, continueUrl: continueUrl, canHandleCodeInApp: true, returnOobLink: true })
  });
  const data = await res.json();
  if (!res.ok) throw new Error('oob ' + res.status);
  return data.oobLink;
}

/* ONE sign-in email, carrying BOTH a code and a link, because which one works depends on a thing we
   cannot see from here: which storage container she is standing in.
     - Same phone she asked from, normal tab: the link is one tap and she is in.
     - A DIFFERENT device (asked on the laptop, reads mail on the phone): the link signs the phone in
       and leaves the laptop exactly where it was. Only the code finishes the session she started.
     - Installed iOS app: a link tapped in Mail opens Safari, which has its own storage jar, so she
       signs in successfully somewhere the app cannot see and the app stays signed out. Every iOS
       install walked into that (docs/postmortems/2026-08-19-installed-ios-pwa-cannot-sign-in.md).
       The code does not navigate, so the session lands in the container that asked for it.
   Sending both means we never have to guess. She picks the one that works from where she is.

   CODE FIRST and largest, because it is the one that always works; the link sits underneath as the
   shortcut for the common case. Either argument may be empty (a code minted without a link, or a
   link sent without a code) and the email still renders as the half that survived, which is what
   lets both senders degrade instead of failing. */
function signinEmailHtml(code, link) {
  const codeBlock = !code ? '' : ''
    + '<tr><td align="center" style="font-size:13px;font-weight:700;color:#6E635B;letter-spacing:.04em;padding:0 0 8px">YOUR SIGN-IN CODE</td></tr>'
    + '<tr><td align="center"><div style="font-size:34px;font-weight:800;letter-spacing:.16em;color:#2C2521;background:#FBF7EF;border-radius:16px;padding:18px 12px">' + code + '</div></td></tr>'
    + '<tr><td align="center" style="font-size:14px;color:#6E635B;line-height:1.5;padding:12px 0 0">Type it into Cubby on the device you started on. It works for 10 minutes, once.</td></tr>';
  // Only draw the divider when there are genuinely two halves to separate.
  const rule = (code && link)
    ? '<tr><td style="padding:22px 0"><div style="height:1px;background:#EFE7DA"></div></td></tr>' : '';
  const linkBlock = !link ? '' : ''
    + '<tr><td align="center" style="font-size:14px;color:#6E635B;line-height:1.5;padding:0 0 14px">' + (code ? 'Reading this on the phone you started on? Tap instead:' : 'Tap the button to sign in. This link works once and expires soon.') + '</td></tr>'
    + '<tr><td align="center"><a href="' + link + '" style="display:inline-block;background:#C97FA0;color:#fff;font-size:16px;font-weight:700;text-decoration:none;padding:14px 30px;border-radius:12px">Sign in to Cubby</a></td></tr>'
    + '<tr><td align="center" style="font-size:12px;color:#9a8d80;padding:16px 0 0;line-height:1.5">Or paste this link into your browser:<br><span style="color:#6E635B;word-break:break-all">' + link + '</span></td></tr>';
  // Declared, not inherited. Resend sets a MIME charset, but a client that goes by the document wins
  // on its own terms, and latin-1 turns every curly quote and middle dot in a sign-in email into mojibake.
  return '<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#F7F2E8;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;padding:28px 16px">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">'
    + '<table role="presentation" width="100%" style="max-width:440px;background:#fff;border-radius:18px;padding:32px 28px;box-shadow:0 8px 28px rgba(0,0,0,.08)">'
    + '<tr><td align="center"><img src="https://little-cubby.com/icons/logo-512.png?v=09cba32f" width="56" height="56" alt="Cubby" style="display:block;margin:0 auto;border:0;border-radius:14px"></td></tr>'
    + '<tr><td align="center" style="font-family:Georgia,serif;font-size:24px;color:#2C2521;padding:6px 0 18px">Sign in to Cubby</td></tr>'
    + codeBlock + rule + linkBlock
    + '<tr><td align="center" style="font-size:12px;color:#9a8d80;padding:22px 0 0;line-height:1.5">If you didn\'t ask to sign in, you can ignore this email and nothing happens.</td></tr>'
    + '</table><div style="font-size:12px;color:#9a8d80;padding:16px 0 0">Cubby · the only app you\'ll ever need, from two lines to big kid</div>'
    + '</td></tr></table></body></html>';
}

// Canonicalize an email for the anti-abuse cooldown key ONLY (never for delivery): drop +tags,
// and dots in the local part for Gmail/Googlemail, so a+1@/a+2@/a.b@ share one cooldown bucket.
function cooldownKeyFor(email) {
  var at = email.indexOf('@'); if (at < 0) return email;
  var local = email.slice(0, at), domain = email.slice(at + 1);
  var plus = local.indexOf('+'); if (plus >= 0) local = local.slice(0, plus);
  if (domain === 'gmail.com' || domain === 'googlemail.com') local = local.replace(/\./g, '');
  return local + '@' + domain;
}
/* The cooldown's cache key: a keyed hash of the normalised address, never the address itself.
   A Cache API key is a URL, and Cloudflare's zone analytics list every cache read and write a Worker
   makes as a subrequest, path included. Keyed by the address, every address that asked for a sign-in
   email sat in those analytics in plain text (found during the 16 Nov 2026 sign-in email review).
   An HMAC under the code key (signinCodeKey, with its own 'cooldown:' label) rather than a bare hash,
   so a path cannot be checked against a guessed address either. 'code/' and 'link/' keep the two
   senders' buckets apart, as before: a link asked for never arms the code cooldown. Each path is a
   fixed 32 characters of base64url, so no address can spell the other sender's. */
async function cooldownRequest(sa, sender, email) {
  const key = await signinCodeKey(sa);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('cooldown:' + cooldownKeyFor(email)));
  return new Request('https://cooldown.cubby.internal/' + sender + '/' + _b64urlFromBytes(sig).slice(0, 32));
}
/* The address check the three public sign-in endpoints share. '.invalid' is a reserved TLD (RFC
   2606), so no person has one, and the canary's address is one (CANARY_EMAIL, in a public repo).
   Before this, three networks asking for canary@cubby.invalid could cap it and raise a false
   "Firestore write was refused" alarm every six hours (round-4 review, signin-4). Refused exactly
   like any other malformed address. */
function signinEmailOk(email) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && email.length <= 254 && !/\.invalid$/.test(email);
}

/* The per-address cooldown REMEMBERS what the email it was armed by carried, and answers from that.
   It used to hold '1' and answer {ok:true, cached:true}, and every client reads cached as "that
   email had a code and a link". That is only true of a code email whose link minted. At the hourly
   cap the code endpoint answers 429 and the client falls back to the link sender, which mails a
   LINK-only email; a Resend inside the minute then came back cached, and the panel told her to type
   six digits from an email that has none. Reachable with no attacker: five sends in an hour, then
   Send and Resend. The fix lives here, not in app/, so the clients already cached on phones are
   right too: when the earlier email was not a full code-and-link one, answer with what it DID hold
   and leave cached off. That email went out inside the last minute, so "we just emailed" is true. */
/* refKey (16 Nov 2026) is the name the email's status entry is filed under (signinRefKey): a hash of the
   sendRef, never the ref itself, so the cooldown can say what the status route has since learned about
   that email (cooldownReply) without handing anybody a way to ask about it. */
function cooldownArmed(hasCode, hasLink, who, refKey) {
  return new Response(JSON.stringify(Object.assign({ hasCode: !!hasCode, hasLink: !!hasLink, who: String(who || '') }, refKey ? { refKey } : {})), { headers: { 'cache-control': 'max-age=60' } });
}
/* WHICH EXACT ADDRESS armed the cooldown (round-4 review, signin-1). The key is the normalised
   address, so jane+k1@ and jane@ share one bucket, but the code, its document and its ceilings are
   all keyed on the EXACT address. So a stranger asking for jane+k1@ once a minute armed jane@'s
   cooldown every minute, and every one of her own requests was answered "cached": no code was
   minted for her address, and the code in her inbox was jane+k1@'s, a different account. She could
   not sign in for as long as he kept it up. Now the value records a short hash of the exact address
   that armed it, and "cached" is only ever the answer to that same address. A different exact
   address goes on to a real send and re-arms the bucket with its own. The cost, stated plainly: a
   stranger alternating variants is no longer held to one email a minute per inbox by anything. Each
   variant is a fresh exact address with fresh ceilings, so only the per-IP limiter bounds him, and it
   keys IPv6 per /64 (round-5 review measured 10 a minute from one IPv4 and far more from one /48).
   That is nuisance mail she can ignore, and Cubby's own sending reputation, against a cooldown that
   answers for the wrong address and locks her out. Lockout loses. Keying the limiter per /48 would
   bound it, but would also put unrelated phones on one mobile carrier's /48 into one bucket, so it is
   left per /64. Never the plaintext: the cache is not ours to fill with addresses. */
async function cooldownWho(email) {
  return (await sha256hex('cubby-cooldown:' + email)).slice(0, 16);
}
/* null: no cooldown applies to this exact address, so go on and send. Otherwise the answer to give.
   WHAT IS ALREADY KNOWN (skeptic M-S1, 16 Nov 2026). The panel had told her that email could not reach
   her and to check the address. She tapped "Wrong email?", saw it was right and sent again inside the
   minute, or reopened the app and asked again; the cooldown answered cached, and the panel said "We
   already sent an email ... so use that one" over an email that was never coming. So when the status
   route has settled what became of the email that armed this cooldown, the answer carries it as
   `state` ('undeliverable' or 'delivered'), and the panel shows that note instead. Read from this
   colo's cache. It tells nobody anything new: the answer goes only to the exact address that armed it
   (`who`), and anybody who can type that address could send one and ask the status route themselves.
   WHEN NOTHING HAS ASKED YET (round 7, R6M2-2). A reload or a second panel before the panel's first ask
   (8 seconds) found nothing settled, so the answer carried no state, and the new panel, which holds no
   sendRef, could never ask: "use that one" over an email Resend had already suppressed. So when the
   status route has not settled it, the cooldown looks once itself (signinSettledState), inside the same
   bound as the status route: at most six reads of that email in all, four seconds apart, and a settled
   answer is kept and never asked again. It still passes on only a settled state, so the answer says no
   more than before; it is just no longer silent because nobody happened to ask first. With a
   sending-only key that read is a 401, and the answer is exactly what it was (the panel's own "it can
   take a few minutes" line covers her then). */
async function cooldownReply(hit, who, env) {
  if (!hit) return null;
  let was = null;
  try { was = JSON.parse(await hit.text()); } catch (e) { was = null; }
  if (was && typeof was === 'object' && typeof was.who === 'string' && was.who && was.who !== who) return null;
  // Armed by the worker before this one (its value is '1', or carries no address hash): give the answer it always gave.
  if (!was || typeof was.hasCode !== 'boolean' || typeof was.hasLink !== 'boolean') return json({ ok: true, cached: true });
  const known = await signinSettledState(env, was.refKey);
  const state = known ? { state: known } : {};
  if (was.hasCode && was.hasLink) return json(Object.assign({ ok: true, cached: true, hasCode: true, hasLink: true }, state));
  return json(Object.assign({ ok: true, hasCode: was.hasCode, hasLink: was.hasLink }, state));
}

/* ---- Did the sign-in email actually go? ---------------------------------------------------------

   A 2xx from Resend means Resend ACCEPTED the message, and nothing more. It answers 2xx for an
   address on its suppression list too, and then never sends it ("suppressed: the email was not sent
   because the recipient is on the suppression list", Resend's email events). A hard bounce or a
   failure after acceptance is just as invisible from here. Both senders used to turn any 2xx into
   "Check your inbox: we just emailed you", keep nothing, log nothing, and arm the cooldown, so a
   parent whose email would never come was told to wait for it, with no hint that Google or Apple
   would let her in. That is what a new Gmail address met on 16 Nov 2026
   (docs/postmortems/2026-11-16-signin-email-not-delivered.md).

   So a send now ends in three things. One log line, `signin_send {kind, status, id}` (or
   `{kind, status, error}` on a refusal): Resend's message id and HTTP status, which is enough to find
   the email in Resend's dashboard, and never the address, the code, the link or a token. The id kept
   in this colo's cache for an hour, under a hash of a fresh random sendRef. And that sendRef, handed
   to the app, which asks /api/signin-status a few times while she waits.

   WHY A sendRef AND NOT THE ID. The app never holds Resend's id, so it cannot ask about anybody
   else's email; the cache key is a hash of the ref, so the key in Cloudflare's analytics cannot be
   replayed as a ref; and a ref this Worker did not mint (or one minted in another colo, since the
   Cache API is per data centre) finds nothing and is answered 'unknown' without asking Resend at all.

   WHAT IT CAN ANSWER. Reading an email back needs a full-access Resend key; a sending-only key gets
   401 restricted_api_key, which is 'unknown', so the panel then shows exactly what it showed before this.
   Resend's team rate limit (10 a second) is shared with every send, so each email is looked up at
   most SIGNIN_STATUS_LOOKUPS times, at least SIGNIN_STATUS_GAP_MS apart, a settled answer is kept and
   never asked again, and the route has its own per-network limiter bucket (signinGuard). */
const SIGNIN_REF_TTL_S = 3600;
const SIGNIN_STATUS_LOOKUPS = 6;
const SIGNIN_STATUS_GAP_MS = 4000;
const SIGNIN_STATUS_TIMEOUT_MS = 5000;
const SIGNIN_REF_RE = /^[A-Za-z0-9_-]{22}$/;
const RESEND_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
/* Resend's last_event, in the five words the app acts on. 'complained' is delivered: Resend's own
   definition is that the email reached her mail server and she marked it as spam, so "look in Spam"
   is the true thing to say, and "it never reached you" would not be. 'canceled' only happens to a
   scheduled email, which these never are; it is not coming, so it is undeliverable. Anything else
   (a new event name, an empty one) is 'unknown', which changes nothing on her screen. A Map, so an
   inherited name like 'constructor' is not an event. */
const SIGNIN_MAIL_STATE = new Map([
  ['queued', 'sent'], ['scheduled', 'sent'], ['sent', 'sent'],
  ['delivered', 'delivered'], ['opened', 'delivered'], ['clicked', 'delivered'], ['complained', 'delivered'],
  ['delivery_delayed', 'delayed'],
  ['bounced', 'undeliverable'], ['suppressed', 'undeliverable'], ['failed', 'undeliverable'], ['canceled', 'undeliverable'],
]);
const SIGNIN_MAIL_SETTLED = new Set(['delivered', 'undeliverable']);
async function signinRefKey(ref) {
  return (await sha256hex('cubby-signin-ref:' + ref)).slice(0, 40);
}
async function signinRefRequest(ref) {
  return new Request('https://signin-status.cubby.internal/' + await signinRefKey(ref));
}
/* What is settled about the email filed under refKey: 'undeliverable', 'delivered', or '' when nothing is
   (no entry in this colo, a sending-only key, Resend has only said sent or delayed). For cooldownReply. It
   asks the way the status route asks (signinMailStateAt), so the one bound on reads holds for both. */
async function signinSettledState(env, refKey) {
  if (typeof refKey !== 'string' || !/^[0-9a-f]{40}$/.test(refKey)) return '';
  const st = await signinMailStateAt(env, refKey);
  return SIGNIN_MAIL_SETTLED.has(st) ? st : '';
}
function signinRefEntry(e, at) {
  const left = Math.max(1, SIGNIN_REF_TTL_S - Math.floor((Date.now() - at) / 1000));
  return new Response(JSON.stringify(e), { headers: { 'cache-control': 'max-age=' + left } });
}
/* After Resend answered a sign-in send: the one log line, and on a 2xx with an id, the sendRef ('' when
   there is none to give). Never throws: the email may already be on its way, and a throw here would
   turn that into a 500 and a second email from the fallback sender. */
async function signinSent(r, kind) {
  try {
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (!r.ok) {
      /* The error's NAME only (validation_error, daily_quota_exceeded, ...). Its message can repeat
         what was sent, the address included. */
      const name = j && typeof j.name === 'string' && /^[a-z_]{1,40}$/.test(j.name) ? j.name : '';
      console.error('signin_send', JSON.stringify({ kind, status: r.status, error: name }));
      return '';
    }
    const id = j && typeof j.id === 'string' && RESEND_ID_RE.test(j.id) ? j.id : '';
    console.log('signin_send', JSON.stringify({ kind, status: r.status, id }));
    if (!id) return '';
    const ref = _b64urlFromBytes(crypto.getRandomValues(new Uint8Array(16)));
    const at = Date.now();
    await caches.default.put(await signinRefRequest(ref), signinRefEntry({ id, kind, at, n: 0, t: 0, last: '' }, at));
    return ref;
  } catch (e) { return ''; }
}
/* What became of the email behind a sendRef: 'sent', 'delivered', 'delayed', 'undeliverable' or
   'unknown'. Only ever the coarse word: Resend's answer holds the whole email (its HTML carries the
   code and the link), the recipient and the subject, and none of it is returned or logged. Every
   failure (no entry, a sending-only key, a timeout, any non-2xx, an answer it cannot read) is
   'unknown', which the app treats as "say nothing new". */
async function signinMailState(env, ref) {
  if (!SIGNIN_REF_RE.test(ref)) return 'unknown';
  return signinMailStateAt(env, await signinRefKey(ref));
}
/* The same, for the entry filed under refKey (the hash of a sendRef): shared by the status route and the
   cooldown (signinSettledState), so a read either of them makes counts against the one bound. */
async function signinMailStateAt(env, refKey) {
  if (!env || !env.RESEND_API_KEY) return 'unknown';
  const cache = caches.default;
  const key = new Request('https://signin-status.cubby.internal/' + refKey);
  let e = null;
  try { const hit = await cache.match(key); e = hit ? JSON.parse(await hit.text()) : null; } catch (x) { e = null; }
  if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !RESEND_ID_RE.test(e.id)) return 'unknown';
  const at = Number(e.at) || Date.now(), n = Number(e.n) || 0, t = Number(e.t) || 0;
  const last = SIGNIN_MAIL_SETTLED.has(e.last) || e.last === 'sent' || e.last === 'delayed' ? e.last : 'unknown';
  if (SIGNIN_MAIL_SETTLED.has(last)) return last;                   // settled: Resend is not asked again
  const now = Date.now();
  if (n >= SIGNIN_STATUS_LOOKUPS || now - t < SIGNIN_STATUS_GAP_MS) return last;
  // Counted before Resend is asked, so an ask that arrives while this one waits sees the gap.
  try { await cache.put(key, signinRefEntry(Object.assign({}, e, { n: n + 1, t: now }), at)); } catch (x) { return 'unknown'; }
  let status = 0, event = '';
  try {
    const r = await fetch('https://api.resend.com/emails/' + encodeURIComponent(e.id), {
      headers: { authorization: 'Bearer ' + env.RESEND_API_KEY },
      signal: AbortSignal.timeout(SIGNIN_STATUS_TIMEOUT_MS)
    });
    status = r.status;
    if (r.ok) {
      const j = await r.json();
      event = j && typeof j.last_event === 'string' && /^[a-z_]{1,32}$/.test(j.last_event) ? j.last_event : '';
    }
  } catch (x) { event = ''; }
  const state = (status >= 200 && status < 300 && SIGNIN_MAIL_STATE.get(event)) || 'unknown';
  console.log('signin_status', JSON.stringify({ kind: e.kind === 'link' ? 'link' : 'code', status, event, state, id: e.id }));
  if (state !== 'unknown' && state !== last) {
    try { await cache.put(key, signinRefEntry(Object.assign({}, e, { n: n + 1, t: now, last: state }), at)); } catch (x) { /* asked again next time */ }
  }
  return state;
}
/* POST /api/signin-status {ref} -> {state}. Same origin, and its own limiter bucket (signinGuard). */
async function signinStatus(request, env) {
  const bad = await signinGuard(request, env); if (bad) return bad;
  let body; try { body = await request.json(); } catch (e) { return json({ error: 'bad_request' }, 400); }
  const ref = bodyText(body, 'ref');
  if (ref === null) return json({ error: 'bad_request' }, 400);
  return json({ state: await signinMailState(env, ref) });
}

/* The client address every per-IP limiter keys on. IPv6 is cut to its /64: one subscriber is handed
   a whole /64, so the full address gave a single connection 2^64 separate buckets. A household shares
   one /64 anyway, so a family's limit is unchanged. IPv4 (and IPv4-mapped IPv6) stays per address.
   v6Groups is how many 16-bit groups to keep (4 = /64, 3 = /48), so a counter that wants a coarser
   bucket shares this one expansion instead of writing its own. 3 is for a counter where a free
   tunnel's 65,536 /64s must not each get their own allowance (page views). The address is fully
   expanded first, so where '::' falls never changes the key (2001:0:0:5::1 and 2001::5:a:b:c:d are
   the same /64). */
function clientIpKey(request, v6Groups = 4) {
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

async function sendSigninLink(request, env) {
  // Same-origin only. Require an Origin OR Referer matching our host, else reject — this closes
  // the no-Origin bypass (scripted clients that omit the header). Per-IP volume is then capped by
  // the SIGNIN_RATE_LIMITER binding (wrangler.toml: 5 / 60s / IP / colo); the per-email cooldown
  // below stops same-address repeats.
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');
  let sameOrigin = false;
  try {
    if (origin) sameOrigin = new URL(origin).host === url.host;
    else if (referer) sameOrigin = new URL(referer).host === url.host;
  } catch (e) { sameOrigin = false; }
  if (!sameOrigin) return json({ error: 'forbidden' }, 403);

  // Per-IP rate limit (volume defense). Counts every request to this endpoint regardless of body,
  // so garbage floods consume the budget too. Fail open if the binding is missing so a config gap
  // can never block real sign-ins; same-origin + the per-email cooldown still apply.
  if (await rateLimited(env.SIGNIN_RATE_LIMITER, clientIpKey(request), 'signin_link')) {
    return new Response(JSON.stringify({ error: 'rate_limited' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '60' } });
  }

  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'bad_request' }, 400); }
  const rawEmail = bodyText(body, 'email');
  if (rawEmail === null) return json({ error: 'bad_request' }, 400);
  const email = rawEmail.trim().toLowerCase();
  if (!signinEmailOk(email)) return json({ error: 'invalid_email' }, 400);

  let sa;
  try { sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT); } catch (e) { return json({ error: 'server_config' }, 500); }
  if (!env.RESEND_API_KEY) return json({ error: 'server_config' }, 500);

  // Light per-email cooldown (normalized key, hashed: cooldownRequest) to absorb rapid re-sends; set
  // only AFTER a real send. It answers only for the exact address that armed it (cooldownReply).
  const cache = caches.default;
  const cooldown = await cooldownRequest(sa, 'link', email);
  const who = await cooldownWho(email);
  const held = await cooldownReply(await cache.match(cooldown), who, env);
  if (held) return held;

  try {
    /* BOTH scopes. This request mints a sign-in link (identitytoolkit) AND writes the code document
       (datastore, via issueSigninCode below). OAUTH_SCOPE defaults to identitytoolkit only, so a bare
       token silently lost the code half of every email — see the code endpoint for the version of
       this that returned 502 outright. */
    const token = await getAccessToken(sa, 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit');
    let link = await generateSignInLink(token, email, url.origin + '/app/');
    // Rebrand the link onto our own domain (the worker proxies /__/* to Firebase) so the sign-in
    // email never exposes the legacy little-log-a9caa.firebaseapp.com host.
    link = link.replace(/^https:\/\/[^/]+\/__\//, 'https://' + url.host + '/__/');
    /* Carry a code as well. This is the path every non-iOS-install surface takes, and it is exactly
       the path where "she asked on the laptop and read the mail on her phone" strands her: the link
       signs in the phone and the laptop she is sitting at never moves. BEST EFFORT on purpose. This
       route works today and is the majority of all sign-ins, so a Firestore hiccup must degrade the
       email to link-only rather than fail the send. The code endpoint makes the opposite trade. */
    const code = await issueSigninCode(sa, token, email, clientIpKey(request, 3));
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'authorization': 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: env.MAIL_FROM || 'Cubby <noreply@mail.little-cubby.com>',
        to: email,
        subject: 'Your Cubby sign-in code',
        html: signinEmailHtml(code, link)
      })
    });
    const sendRef = await signinSent(r, 'link');   // the log line, and a way for the app to ask what became of it
    if (!r.ok) return json({ error: 'send_failed' }, 502);
    // start cooldown only on success, and remember what this email holds, for whom, and where its status is filed
    await cache.put(cooldown, cooldownArmed(!!code, true, who, sendRef ? await signinRefKey(sendRef) : ''));
    /* Say what the email ACTUALLY carries, rather than leaving the client to assume. This is the
       whole bug class closed at the root: a screen can only offer a code box because the sender just
       told it there is a code in that inbox, so the two can no longer drift apart. */
    return json(Object.assign({ ok: true, hasCode: !!code, hasLink: true }, sendRef ? { sendRef } : {}));
  } catch (e) {
    return json({ error: 'failed' }, 500);
  }
}

/* ---- Page analytics, first-party and server-side ------------------------------------------------

   WHY THIS EXISTS. A user's sign-in link landed on our 404 page and the only reason we know is that a
   founder was handed the phone. Asked "how many times has that happened in five days", the honest
   answer was that nothing anywhere could tell us. That is the third time in a week an outage was found
   by a person rather than by us, and the sign-in post-mortem's own five-whys had already ended at
   "there is no telemetry at all", logged as a follow-up after the July outage and never built.

   WHY IT DOES NOT NEED A TRACKER, and why the promise is intact. Twelve surfaces say "no third-party
   trackers", including the App Store privacy label, which is signed under penalty. That promise is
   about THIRD PARTIES: a beacon loaded from somebody else's domain, reporting your readers to them.
   This counts requests we are already serving, in our own Worker, and tells nobody. No client script,
   nothing to block, nothing to disclose, and it works for users who never run JavaScript at all.

   WHAT IS DELIBERATELY NOT RECORDED, because a health counter must not quietly become a surveillance
   log. No IP, no user id, no user agent string, no timestamps finer than the day, and above all NO
   QUERY STRINGS — our own URLs carry sign-in oobCodes, invite tokens and guest codes, so storing a raw
   URL would put live credentials in a database. Secret-bearing path segments are collapsed too
   (/g/<code> and /join/<token> name a household to whoever holds them). What is left is: on this day,
   this route was served this many times, with this status. That is enough to answer the question that
   started this and not much else, which is the point.

   WHERE IT IS STORED, AND WHY NOT FIRESTORE ANY MORE. Only unmatched paths reach this code, so every
   count is an anonymous GET that anyone can send in a loop. It used to be one Firestore commit per
   request, under the master service account, on the free plan whose ~20k writes a day are shared with
   every family's feeds and doses: a stranger could spend the quota and stop a second caregiver seeing
   a dose. It now lives in D1 (cubby-games, table page_stats), like the funnel, where a flood cannot
   touch family data. The old Firestore pageStats documents are kept and still readable
   (tools/page_stats.js --firestore); nothing writes them now.

   BOUNDED THREE TIMES. The key is one of a small fixed set of buckets, so random paths cannot grow the
   table (they used to make one document each). Counting is throttled per address (per /48 on IPv6), so
   one client cannot grow a row's writes without limit. And there is a hard ceiling per UTC day
   (PAGE_STATS_DAILY_CAP, default 5000), because a per-address throttle multiplies by the number of
   addresses: a few IPv4s or one tunnel /48 could otherwise spend the D1's daily writes, and that D1
   also holds account-deletion cleanup, the guest guessing game and the cron heartbeat. */
const STATS_SECTIONS = new Set(['app', 'articles', 'about', 'contact', 'de', 'faq', 'features', 'how-it-works',
  'pregnancy', 'pricing', 'privacy', 'refund', 'terms', 'vaccination-schedule', 'why', 'g', 'join', 'api', '__',
  '.well-known', 'icons', 'og', 'mockups']);
function statsKey(pathname) {
  const p = String(pathname || '/').toLowerCase();
  if (p === '/' || p === '') return '/';
  // Scanner probes first, so /app/x.php is a probe and not a broken app link.
  if (/\.(php\d?|asp|aspx|jsp|cgi|env|ini|sql|bak|git)(\/|$)|\/(wp-|wordpress|cgi-bin|phpmyadmin)|\/\.(?!well-known)/.test(p)) return '/:probe';
  const segs = p.split('/').filter(Boolean);
  // Section names only, never what follows them: /g/<code> and /join/<token> name a household.
  if (STATS_SECTIONS.has(segs[0])) return '/' + segs[0] + (segs.length > 1 ? '/*' : '');
  if (/\.[a-z0-9]{1,5}$/.test(p) && !/\.html?$/.test(p)) return '/:asset';
  return '/:other';
}
/* Readiness per database, as with funnelReadyDbs: the CREATE runs once per isolate, not per request. */
const pageStatsReadyDbs = new WeakSet();
/* The UTC day this isolate saw the daily ceiling reached. Until that day ends it does not call D1 for
   page stats at all, so a flood past the cap costs D1 nothing, not even a read. */
let pageStatsFullDay = '';
/* Fire-and-forget through waitUntil, so counting never adds a millisecond to anybody's page load, and
   a D1 hiccup can never turn into a failed request. Telemetry that can break the thing it watches is
   worse than none. */
async function recordPageView(env, request, url, status) {
  const db = env.GAMES_DB;
  if (!db) return;
  const day = new Date().toISOString().slice(0, 10);
  if (pageStatsFullDay === day) return;
  const capRaw = parseInt(env.PAGE_STATS_DAILY_CAP, 10);
  const cap = Number.isFinite(capRaw) && capRaw >= 0 ? capRaw : 5000;
  if (cap < 1) return;
  /* No limiter, a refusal, or a limiter error all mean no count. Losing a count costs nothing; an
     unthrottled counter is the hole this replaced. Distinct 'pv' key prefix if it borrows SIGNIN's. */
  const limiter = env.PAGE_RATE_LIMITER || env.SIGNIN_RATE_LIMITER;
  if (!limiter) return;
  if (await rateLimited(limiter, 'pv:' + clientIpKey(request, 3), 'page_view', { failClosed: true })) return;
  const key = statsKey(url.pathname);
  const cls = status === 404 ? 'n404' : (status >= 500 ? 'n5xx' : (status >= 400 ? 'n4xx' : 'ok'));
  try {
    if (!pageStatsReadyDbs.has(db)) {
      await db.prepare('CREATE TABLE IF NOT EXISTS page_stats (day TEXT NOT NULL, path TEXT NOT NULL, cls TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, path, cls))').run();
      await db.prepare('CREATE TABLE IF NOT EXISTS page_stats_total (day TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)').run();
      pageStatsReadyDbs.add(db);
    }
    /* The ceiling first, in one atomic statement: the day's total goes up only while it is under the
       cap, and RETURNING gives no row once it is not. Concurrent isolates cannot overshoot it, and
       past the cap nothing is written at all. */
    const slot = await db.prepare('INSERT INTO page_stats_total (day, n) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET n = n + 1 WHERE n < ? RETURNING n')
      .bind(day, cap).first();
    if (!slot) {
      pageStatsFullDay = day;
      console.log('pagestats_cap_reached', day, cap);
      return;
    }
    // One atomic upsert. Concurrent edges cannot lose a count the way read-modify-write would.
    await db.prepare('INSERT INTO page_stats (day, path, cls, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, path, cls) DO UPDATE SET n = n + 1')
      .bind(day, key, cls).run();
  } catch (e) { console.error('pagestats_fail', (e && e.message) || String(e)); }
}

/* ---- Sign-in by CODE, so sign-in never leaves the container -------------------------------------

   WHY A CODE AND NOT A LINK. A link navigates, and on iOS the app does not get to decide where it
   lands: an installed home-screen PWA has its OWN storage container, the OAuth handler is
   cross-origin, and a link tapped in Mail opens Safari regardless. So the person signs in
   successfully, in Safari, and the installed app stays signed out. Every iOS install walked into
   that (docs/postmortems/2026-08-19-installed-ios-pwa-cannot-sign-in.md). A code does not navigate.
   You read it in Mail, come back, and type it where you already are — so the session is created in
   the container that asked for it, which is the whole point and the only property that matters here.

   NO NEW SECRET, for the same reason the dose ticket has none: the push-cron-403 outage was a
   MISSING secret killing delivery silently for months, and each additional required binding is
   another way to fail exactly like that. The key is derived from the service-account private key we
   already hold, under its own domain-separation string so it can never collide with the dose ticket.

   WHAT IS STORED. Never the code. A doc holds the HMAC of it, keyed by a hash of the address, so:
   one live code per address (a new request replaces the old), and a database dump yields nothing
   usable. Verification is crypto.subtle.verify, which is constant time — comparing two strings
   ourselves would leak the answer a character at a time.

   NO ENUMERATION ORACLE. Issuing always answers the same way whether or not the address is known,
   and verifying creates the account if it is absent, so there is no observable difference between a
   registered address and a stranger's. That is deliberate: the alternative is a free membership
   oracle for anyone who can type an email address.

   WHAT IT GRANTS, stated narrowly: proof of control of an inbox, exchanged for a session as the
   owner of that address. That is the same assurance any password reset gives, and it is the same
   assurance the existing email LINK already gave, so this adds no new exposure — but it does mean
   an inbox is enough, which is worth knowing rather than discovering.
*/
const SIGNIN_CODE_INFO = 'cubby-signin-code-v1';
const SIGNIN_CODE_TTL_MS = 10 * 60 * 1000;   // long enough to fetch it from Mail, short enough to be worthless later
const SIGNIN_CODE_TRIES = 5;                 // 5 guesses against 1,000,000, then the code dies
/* Per-address ceilings that a reissue cannot reset (audit server-1). Without them every new code was
   a fresh 5 guesses, so "5 per code" had no ceiling per address.
   SPLIT BY NETWORK, as well as per address (final review, 2026-11-12). With one ceiling per address,
   anyone who knew a parent's email could spend it from one laptop in about three minutes, and she was
   locked out of code sign-in for an hour; on the installed iOS app a code is the only way in. Now
   each network gets its own share, and the per-address total stays the guessing bound.
   THE THREAT MODEL, honestly (round-4 review, signin-3). A network is the client's IPv4 address or
   its IPv6 /48 (a free tunnel hands out a /48, so a /64 is one machine's spare change). That makes
   ONE ordinary dual-stack home connection TWO networks, not one: a single laptop gets two shares.
   So a share is 5 misses: two networks spend 10 of the 15 and still leave her 5, the full tries of
   one code, from her own phone. Three networks (any spare IPv4, or another /48, are cheap) CAN still
   spend all 15 and pause code sign-in for her address for up to an hour. What they cannot do is get
   in: 15 guesses an hour against a million codes. Every code they ask for is mailed to her, so she
   sees it happening, and her email link still works. Her own allowance, 5 misses an hour from her
   network, a stale code typed after a Resend included, is more than a real parent reaches.
   Codes minted are split the same way, 5 per network (a reissue never resets the guess budget, so a
   higher issue share costs nothing in guesses) and 12 per address in all.
   The network is stored only as a keyed hash, never the address, and the hash is keyed per document
   too (signinNetTag), so two addresses asked for from one network carry unrelated tags. */
const SIGNIN_WINDOW_MS = 60 * 60 * 1000;
const SIGNIN_GUESSES_PER_NET = 5;            // misses compared per address per network per rolling hour
const SIGNIN_GUESSES_PER_WINDOW = 15;        // and per address from every network together
const SIGNIN_ISSUES_PER_NET = 5;             // codes minted per address per network per rolling hour
const SIGNIN_ISSUES_PER_WINDOW = 12;         // and per address in all

/* The rolling window, as entries {t, net}. Stored as "t:net" strings in `spends`/`issues`, in the
   code's own document, so a spend and its record commit in one write. The integer arrays of the
   build before this one (spentAt/issuedAt) are still read, as entries with no network, so they count
   towards the address total and age out within the hour; every write converts them. */
function signinEntries(f, field, legacy, now) {
  const out = [];
  const inWindow = (t) => t > now - SIGNIN_WINDOW_MS && t <= now + 60000;
  for (const v of ((f && f[field] && f[field].arrayValue && f[field].arrayValue.values) || [])) {
    const s = String((v && v.stringValue) || ''), i = s.indexOf(':'), t = i > 0 ? Number(s.slice(0, i)) : NaN;
    if (inWindow(t)) out.push({ t, net: s.slice(i + 1, i + 25) });
  }
  for (const v of ((f && f[legacy] && f[legacy].arrayValue && f[legacy].arrayValue.values) || [])) {
    const t = Number(v && v.integerValue);
    if (inWindow(t)) out.push({ t, net: '' });
  }
  out.sort((a, b) => a.t - b.t);
  return out.slice(-40);
}
function signinEntriesValue(list) {
  return { arrayValue: list.length ? { values: list.map((e) => ({ stringValue: e.t + ':' + e.net })) } : {} };
}
/* Over either ceiling? retryAfter is when the binding one next frees a slot, in seconds, so the
   app can say "about 40 minutes" instead of "try again". */
function signinOver(list, net, perNet, perAll, now) {
  const mine = list.filter((e) => e.net === net);
  const wait = (e) => Math.max(1, Math.ceil((e.t + SIGNIN_WINDOW_MS - now) / 1000));
  if (mine.length >= perNet) return { over: true, retryAfter: wait(mine[mine.length - perNet]) };
  if (list.length >= perAll) return { over: true, retryAfter: wait(list[list.length - perAll]) };
  return { over: false, retryAfter: 0 };
}
/* The network's keyed hash. Same key as the code MACs, its own label, 12 characters.
   PER DOCUMENT (round-4 review, signin-8): the document id is inside the HMAC, so one network's tag
   differs from one address to the next. Tags are only ever compared inside one document, so nothing
   is lost, and whoever can read signinCodes can no longer tell which addresses were asked for from
   the same network. ip is clientIpKey(request, 3); an empty ip is the Worker's own caller (the
   canary), which keeps the fixed tag 'srv'. */
async function signinNetTag(sa, docId, ip) {
  if (!ip) return 'srv';
  try {
    const key = await signinCodeKey(sa);
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('net:' + docId + ':' + ip));
    return _b64urlFromBytes(sig).slice(0, 12);
  } catch (e) { return 'unknown'; }
}
/* Every write to a signinCodes document goes through documents:commit, so its precondition travels
   in the JSON body, which is the form the API documents. The query-string form used before
   (?currentDocument.updateTime=<RFC3339>) is read by the Firestore emulator as base version 0, which
   refused every spend and every reissue: each correct code answered bad_code (round-1 review).
   Returns {ok, updateTime} on success. raced means the precondition itself was refused (somebody
   wrote first, so re-read); anything else, a malformed write included, is a real failure and must
   never be mistaken for a race, or a broken write shape reads as "wrong code" again. */
function signinDocName(sa, docId) { return 'projects/' + sa.project_id + '/databases/(default)/documents/signinCodes/' + docId; }
async function signinCommit(sa, token, write) {
  const r = await fetch('https://firestore.googleapis.com/v1/projects/' + sa.project_id + '/databases/(default)/documents:commit', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ writes: [write] })
  });
  let j = null; try { j = await r.json(); } catch (e) {}
  if (r.ok) {
    const res = (j && j.writeResults && j.writeResults[0]) || {};
    return { ok: true, updateTime: String(res.updateTime || (j && j.commitTime) || '') };
  }
  const st = String((j && j.error && j.error.status) || '');
  return { ok: false, raced: /^(FAILED_PRECONDITION|ALREADY_EXISTS|NOT_FOUND|ABORTED)$/.test(st), status: r.status };
}

async function signinCodeKey(sa) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(sa.private_key || '')),
    { name: 'HKDF' }, false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(SIGNIN_CODE_INFO) }, base, 256);
  return crypto.subtle.importKey('raw', bits, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

/* The document id. A hash rather than the address itself, so the collection is not a list of every
   email that has ever tried to sign in, and so the id is always a safe path segment. */
async function signinCodeDocId(sa, email) {
  const key = await signinCodeKey(sa);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('id:' + email));
  return _b64urlFromBytes(sig).slice(0, 32);
}
async function signinCodeMac(sa, email, code) {
  const key = await signinCodeKey(sa);
  // The address is inside the MAC, so a code minted for one address cannot be replayed against another.
  return await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('code:' + email + ':' + code));
}
function newSigninCode() {
  // Uniform over 000000-999999. Rejection sampling, because % 1000000 on a 32-bit draw is biased and
  // a biased OTP is a smaller keyspace than it looks.
  const a = new Uint32Array(1);
  let n;
  do { crypto.getRandomValues(a); n = a[0]; } while (n >= 4294000000);
  return String(n % 1000000).padStart(6, '0');
}

/* Mint ONE live code for an address and store only its MAC. Shared by both senders, so the invariants
   that make a code safe cannot drift apart between them: the address is inside the MAC, the plaintext
   is never stored, and the write carries NO updateMask so it REPLACES the document rather than merging
   into it. That replace is the single-live-code rule: issuing a new code must kill the previous one,
   never leave two working. Returns '' if the store failed, so each caller can decide whether that is
   fatal (the code endpoint) or merely means a link-only email (the link endpoint).
   The replace CARRIES the window (spends, issues) across, so a reissue gets a new code but never a
   new guess budget. Past a ceiling, for this network or for the address, it mints nothing and
   returns null (falsy like '', so every caller degrades the same way, to a link-only email; the code
   endpoint names it rate_limited instead of store_failed, so the logs can tell them apart, and puts
   the wait in out.retryAfter for the app to show). The write is conditional on the version just
   read, so a verify racing it cannot have its spend erased.
   AT AN ISSUE CEILING WITH HER CODE STILL LIVE (round-4 review, signin-2), out.liveCode is set and
   out.liveFor says for how many seconds the code in her newest email still works. A reissue never
   resets the guess budget, so the issue ceiling only stops new mail; the code already in her inbox
   is as good as ever, and the app keeps its box open instead of sending her to a link. Never at a
   GUESS ceiling: there, this network could not use the code anyway.
   ip is the requester's clientIpKey(request, 3), hashed per document by signinNetTag; empty for the
   Worker's own callers (the canary), whose tag is 'srv'.
   A refused conditional write means somebody else wrote first (a verify's spend, usually), so it is
   re-read and tried again, up to SIGNIN_CODE_TRIES + 1 times as spendSigninCode does. Two goes made
   a few concurrent spends turn her code request into 502 store_failed (round-4 review, signin-9);
   every write that beats this one is a landed spend that counts against the budget, so the loop is
   bounded by the budget, not by luck. */
async function issueSigninCode(sa, token, email, ip, out) {
  try {
    const base = 'https://firestore.googleapis.com/v1/projects/' + sa.project_id + '/databases/(default)/documents';
    const docId = await signinCodeDocId(sa, email);
    const path = base + '/signinCodes/' + docId;
    const net = await signinNetTag(sa, docId, ip);
    for (let attempt = 0; attempt < SIGNIN_CODE_TRIES + 1; attempt++) {   // re-read whenever a verify wrote in between
      const got = await fetch(path, { headers: { authorization: 'Bearer ' + token } });
      if (!got.ok && got.status !== 404) return '';
      const prev = got.ok ? await got.json() : null;
      if (prev && !prev.updateTime) return '';                  // cannot write conditionally: refuse, never guess
      const pf = (prev && prev.fields) || {};
      const now = Date.now();
      const spends = signinEntries(pf, 'spends', 'spentAt', now), issues = signinEntries(pf, 'issues', 'issuedAt', now);
      /* No new code where this network could not use it (its guesses are spent, or the address's
         are), and none past the issue ceilings. */
      const guessCap = signinOver(spends, net, SIGNIN_GUESSES_PER_NET, SIGNIN_GUESSES_PER_WINDOW, now);
      const issueCap = signinOver(issues, net, SIGNIN_ISSUES_PER_NET, SIGNIN_ISSUES_PER_WINDOW, now);
      const capped = [guessCap, issueCap].filter((c) => c.over);
      if (capped.length) {
        if (out) {
          out.retryAfter = Math.max.apply(null, capped.map((c) => c.retryAfter));
          const exp = Number((pf.exp && pf.exp.integerValue) || 0);
          const tries = Number((pf.tries && pf.tries.integerValue) || 0);
          const mac = String((pf.mac && pf.mac.stringValue) || '');
          if (!guessCap.over && mac && exp > now && tries > 0) {
            out.liveCode = true;
            out.liveFor = Math.max(1, Math.floor((exp - now) / 1000));
          }
        }
        return null;
      }
      issues.push({ t: now, net });
      const code = newSigninCode();
      const mac = _b64urlFromBytes(await signinCodeMac(sa, email, code));
      /* No plaintext address in the document. The id is already an HMAC of it and the address is
         inside the mac, so verify never needs it back; storing it only kept an email at rest. */
      const put = await signinCommit(sa, token, {
        update: { name: signinDocName(sa, docId), fields: {
          mac: { stringValue: mac },
          exp: { integerValue: String(now + SIGNIN_CODE_TTL_MS) },
          tries: { integerValue: String(SIGNIN_CODE_TRIES) },
          spends: signinEntriesValue(spends),
          issues: signinEntriesValue(issues)
        } },
        currentDocument: prev ? { updateTime: prev.updateTime } : { exists: false }
      });
      if (put.ok) return code;
      if (!put.raced) return '';
    }
    return '';
  } catch (e) { return ''; }
}

/* THE ALARM THAT DID NOT EXIST.

   /api/signin-code returned 502 store_failed on EVERY request from 2026-08-19 12:03 to 2026-08-23
   14:44. Four days, and the remedy for a standing P0 was dead the whole time it was live. Nothing
   caught it because nothing in this Worker has ever been able to: every failure path here ends at
   console.error, and nobody reads that stream. So this is the first thing in the repo that can wake
   a person up, and the alarm, not the check, is the part that was missing.

   It exercises the OPERATION that broke, not the HTTP route. Going through POST /api/signin-code
   would push a real message through Resend every fifteen minutes, and a bouncing address spends
   sender reputation on the same domain the sign-in mail itself leaves from, so the monitor would be
   quietly eating the thing it is meant to protect. Minting against Firestore directly costs no mail,
   no Resend quota, and does not trip the 60s per-address cooldown.

   It does SPEND, through spendSigninCode, the function a parent's verify runs: a mint alone once stayed
   green on a Firestore that refused every spend. What it therefore does NOT cover: routing,
   signinGuard, the account lookup and token mint after a match, and the Resend send. tools/signin_live_check.js
   walks the whole public path and is the one to run after a deploy. Two tiers on purpose, because
   detection wants to be cheap and frequent while verification can be slow and thorough.
   THE ALARM PATH HAS ALREADY TRIED TO FAIL SILENTLY ONCE. The first version of signinCanaryAlert
   called escapeHtml(), which does not exist at module level here; there is only escHtml, local to
   sendCampaigns. That call sits inside the try around the Resend send, so it would have thrown, been
   swallowed by the catch, and the alarm would have reported nothing while looking entirely alive.
   Exactly the shape of the outage it exists to catch, one layer up. Caught before shipping, by a test
   that asserts an alert is really SENT rather than that the code merely ran. If you edit the mail
   body, keep that test honest: assert the artefact, never the absence of a throw. */
const CANARY_EMAIL = 'canary@cubby.invalid';   // reserved TLD, so it can never be a real person

async function signinCanaryProbe(env) {
  let sa;
  try { sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT); }
  catch (e) { return { ok: false, reason: 'FIREBASE_SERVICE_ACCOUNT missing or unparseable' }; }

  const base = 'https://firestore.googleapis.com/v1/projects/' + sa.project_id + '/databases/(default)/documents';
  let token;
  /* The exact call that regressed. A bare getAccessToken(sa) here would reproduce the outage, which
     is what test/signin-canary.test.js forces it to do. */
  try { token = await getAccessToken(sa, 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit'); }
  catch (e) { return { ok: false, reason: 'could not mint an access token: ' + ((e && e.message) || String(e)) }; }

  const docId = await signinCodeDocId(sa, CANARY_EMAIL);
  const path = base + '/signinCodes/' + docId;
  const remove = async () => {
    try { await fetch(path, { method: 'DELETE', headers: { authorization: 'Bearer ' + token } }); } catch (e) {}
  };

  const capOut = {};
  const first = await issueSigninCode(sa, token, CANARY_EMAIL, '', capOut);
  if (first === null) {
    /* null is a CEILING, not a refused write (round-4 review, signin-4). Said as what it is, so the
       alert does not send someone to check Firestore permissions at 3am. The public endpoints refuse
       this address now, so this should never happen; if it does, something wrote the canary's own
       document. Removed, so the next run tests the path again. */
    await remove();
    return { ok: false, reason: 'capped: the canary address is at its hourly code ceiling (a slot frees in ' + (capOut.retryAfter || 0) + 's), so this run could not test the path', sa: sa, token: token };
  }
  if (!first) {
    /* issueSigninCode swallows its reason and returns '', which is right for the caller and useless
       in an alert. Ask Firestore directly so the mail can say "403 PERMISSION_DENIED" instead of
       "it failed", because the first is actionable at 3am and the second is not. */
    let why = 'the Firestore write was refused and gave no status';
    try {
      const probe = await fetch(path, {
        method: 'PATCH',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ fields: { canary: { stringValue: '1' } } })
      });
      if (!probe.ok) why = 'the Firestore write was refused: ' + probe.status + ' ' + (await probe.text()).slice(0, 180);
    } catch (e) { why = 'the Firestore write threw: ' + ((e && e.message) || String(e)); }
    await remove();
    return { ok: false, reason: why, sa: sa, token: token };
  }

  /* Assert the ARTEFACT, never the return value. A canary that only checks "did the function say ok"
     is the same mistake that let the outage ship: the guards were tested and the feature never was. */
  const readBack = async () => {
    const got = await fetch(path, { headers: { authorization: 'Bearer ' + token } });
    if (got.status === 404) return null;
    if (!got.ok) throw new Error('read ' + got.status);
    return ((await got.json()) || {}).fields || {};
  };
  const fail = async (reason) => { await remove(); return { ok: false, reason: reason, sa: sa, token: token }; };
  let fields;
  try { fields = await readBack(); }
  catch (e) { return fail('a code was minted but reading it back threw: ' + ((e && e.message) || String(e))); }
  if (!fields) return fail('a code was minted but no document exists to show for it, read 404');
  const missing = ['mac', 'exp', 'tries'].filter((k) => !fields[k]);
  if (missing.length) return fail('the document was written but is malformed, missing: ' + missing.join(', '));

  /* Then SPEND, through the very function a parent's sign-in runs. Minting alone never touched the
     conditional writes, so a Firestore that refused their shape left this canary green while every
     correct code a parent typed was answered "did not match" (round-1 review, on the emulator). A
     reissue over the live code takes the updateTime path, a wrong guess must spend exactly one try,
     and the right code must then be accepted once and burned. Every write here is a write she makes. */
  const code = await issueSigninCode(sa, token, CANARY_EMAIL);
  if (!code) return fail('a second code could not replace the first: the conditional reissue was refused');
  const miss = await spendSigninCode(sa, token, CANARY_EMAIL, String((Number(code) + 1) % 1000000).padStart(6, '0'));
  if (miss !== 'bad_code') return fail('a wrong guess was answered ' + miss + ', not bad_code');
  try { fields = await readBack(); }
  catch (e) { return fail('reading the code back after a wrong guess threw: ' + ((e && e.message) || String(e))); }
  const left = Number((fields && fields.tries && fields.tries.integerValue) || 0);
  if (left !== SIGNIN_CODE_TRIES - 1) return fail('a wrong guess did not spend exactly one try: ' + left + ' left');
  const hit = await spendSigninCode(sa, token, CANARY_EMAIL, code);
  if (hit !== 'ok') return fail('the right code was answered ' + hit + ': a parent typing her code cannot sign in');
  try { fields = await readBack(); }
  catch (e) { return fail('reading the code back after it was used threw: ' + ((e && e.message) || String(e))); }
  if (fields) return fail('the right code was accepted but not burned: it would work twice');
  return { ok: true, reason: 'code minted and reissued, a miss spent one try, the right code was accepted once and burned', sa: sa, token: token };
}

/* One mail per six hours. The outage ran four days, which at the cron interval would have been 384
   identical emails, and an alarm that floods is an alarm that gets filtered. The cooldown is armed
   only AFTER a successful send, so a Resend failure does not silence the next attempt. */
async function signinCanaryAlert(env, reason) {
  console.error('signin_canary_fail', reason);
  if (!env.ALERT_EMAIL || !env.RESEND_API_KEY) return false;
  const key = 'https://cooldown.cubby.internal/canary-alert';
  try {
    if (typeof caches !== 'undefined' && caches.default && await caches.default.match(new Request(key))) return false;
  } catch (e) {}
  let sent = false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: env.MAIL_FROM || 'Cubby <noreply@mail.little-cubby.com>',
        to: env.ALERT_EMAIL,
        subject: 'Cubby: nobody can get a sign-in code',
        /* Escaped inline: the reason carries a Firestore error body, which is not ours to trust as
           markup. worker.js has no module-level escaper, only a local one inside sendCampaigns. */
        html: '<p>The sign-in code path is failing in production.</p>'
            + '<p><b>' + String(reason).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) + '</b></p>'
            + '<p>This is the check that did not exist on 19 August, when the same path was dead for '
            + 'four days. A parent asking for a code right now is not getting one.</p>'
            + '<p>To confirm by hand: <code>node tools/signin_live_check.js</code></p>'
      })
    });
    sent = r.ok;
  } catch (e) { sent = false; }
  if (sent) {
    try {
      if (typeof caches !== 'undefined' && caches.default) {
        await caches.default.put(new Request(key), new Response('1', { headers: { 'cache-control': 'max-age=21600' } }));
      }
    } catch (e) {}
  }
  return sent;
}

/* THE HEARTBEAT, and why it is not decoration.

   A healthy canary is SILENT, so "no alarm" and "no canary" are the same observation, and that is the
   failure this whole thing exists to end, one level up. Worse, a canary cannot report its own death:
   if the cron stops, nothing runs to notice that nothing ran. So every cycle records its verdict, and
   GET /api/canary turns that record into an HTTP status in which a STALE record is itself a failure.
   Point any uptime monitor at that URL and the dead man's switch belongs to somebody else's process,
   which is the only place it can honestly live. */
const CANARY_BEAT = '/ops/canary';
const CANARY_STALE_MS = 45 * 60 * 1000;   // three missed crons, so one slow run is not an alarm

async function signinCanaryBeat(sa, token, verdict) {
  try {
    const base = 'https://firestore.googleapis.com/v1/projects/' + sa.project_id + '/databases/(default)/documents';
    await fetch(base + CANARY_BEAT, {
      method: 'PATCH',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ fields: {
        at: { integerValue: String(Date.now()) },
        ok: { booleanValue: !!verdict.ok },
        reason: { stringValue: String(verdict.reason || '').slice(0, 300) }
      } })
    });
  } catch (e) { /* the beat must never be the thing that breaks the cron */ }
}

/* GET /api/canary. Terse ON PURPOSE: it is public, so it carries a code and an age and never the
   Firestore error body, which is for the alert mail. Cached for 60s so a poller cannot make the
   Worker mint an access token per request. */
async function canaryStatus(env) {
  const key = new Request('https://cooldown.cubby.internal/canary-status');
  try {
    if (typeof caches !== 'undefined' && caches.default) {
      const hit = await caches.default.match(key);
      if (hit) return hit;
    }
  } catch (e) {}

  const reply = (status, body) => {
    const r = json(body, status);
    try { r.headers.set('cache-control', 'public, max-age=60'); } catch (e) {}
    return r;
  };
  let out, status;
  try {
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = await getAccessToken(sa, 'https://www.googleapis.com/auth/datastore');
    const base = 'https://firestore.googleapis.com/v1/projects/' + sa.project_id + '/databases/(default)/documents';
    const got = await fetch(base + CANARY_BEAT, { headers: { authorization: 'Bearer ' + token } });
    if (!got.ok) { status = 503; out = { ok: false, code: 'never_run' }; }
    else {
      const f = ((await got.json()) || {}).fields || {};
      const at = Number((f.at && f.at.integerValue) || 0);
      const wasOk = !!(f.ok && f.ok.booleanValue);
      const age = Math.max(0, Math.round((Date.now() - at) / 1000));
      if (!at) { status = 503; out = { ok: false, code: 'never_run' }; }
      else if (Date.now() - at > CANARY_STALE_MS) { status = 503; out = { ok: false, code: 'stale', ageSeconds: age }; }
      else if (!wasOk) { status = 503; out = { ok: false, code: 'failing', ageSeconds: age }; }
      else { status = 200; out = { ok: true, ageSeconds: age }; }
    }
  } catch (e) {
    /* Cannot reach the record at all, which is not the same as a healthy service and must never be
       reported as one. */
    status = 503; out = { ok: false, code: 'unavailable' };
  }
  const res = reply(status, out);
  try {
    if (typeof caches !== 'undefined' && caches.default) await caches.default.put(key, res.clone());
  } catch (e) {}
  return res;
}

/* The per-IP key, exported for test/signin-code-budget.test.js only, and the cooldown's cache key, for
   test/signin-code-emulator.test.js and test/signin-delivery.test.js. Workers ignore named exports. */
export const __signin = { clientIpKey, cooldownRequest };
/* The funnel's pieces, exported for test/funnel-worker.test.js only. Workers ignore named exports. */
export const __funnel = { recordStep: (req, env) => recordStep(req, env), runFunnelSnapshot, countAccountDeleted, maybeSendFunnelDigest, fsPlain, entryTime };

export async function signinCanary(env) {
  const verdict = await signinCanaryProbe(env);
  /* Recorded on BOTH paths. A failing run that wrote no heartbeat would read as "not running", which
     is a different fault with a different fix, and the mail would be arguing with the endpoint. */
  if (verdict.sa && verdict.token) await signinCanaryBeat(verdict.sa, verdict.token, verdict);
  if (!verdict.ok) await signinCanaryAlert(env, verdict.reason);
  return verdict;
}

/* Same-origin + per-IP volume, the same guard the link endpoint uses. Written as a helper for the two
   new endpoints rather than refactored into the existing one: that path works, and an incident is the
   wrong time to rewrite a working sign-in route. */
async function signinGuard(request, env) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin'), referer = request.headers.get('Referer');
  let sameOrigin = false;
  try {
    if (origin) sameOrigin = new URL(origin).host === url.host;
    else if (referer) sameOrigin = new URL(referer).host === url.host;
  } catch (e) { sameOrigin = false; }
  if (!sameOrigin) return json({ error: 'forbidden' }, 403);
  // Fails open, so a config gap cannot block real sign-ins; the code ceilings still hold.
  const where = url.pathname === '/api/signin-verify' ? 'signin_verify' : url.pathname === '/api/signin-status' ? 'signin_status' : 'signin_code';
  /* The status route is polled while she waits, so it has a bucket of its own: asking whether an
     email arrived can never spend the allowance a code request or a code check needs. */
  const bucket = where === 'signin_status' ? 'status:' : 'code:';
  if (await rateLimited(env.SIGNIN_RATE_LIMITER, bucket + clientIpKey(request), where)) return json({ error: 'rate_limited' }, 429);
  return null;
}

/* POST /api/signin-code  {email} -> {ok:true}, always. */
async function sendSigninCode(request, env) {
  const bad = await signinGuard(request, env); if (bad) return bad;
  let body; try { body = await request.json(); } catch (e) { return json({ error: 'bad_request' }, 400); }
  const rawEmail = bodyText(body, 'email');
  if (rawEmail === null) return json({ error: 'bad_request' }, 400);
  const email = rawEmail.trim().toLowerCase();
  if (!signinEmailOk(email)) return json({ error: 'invalid_email' }, 400);

  let sa; try { sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT); } catch (e) { return json({ error: 'server_config' }, 500); }
  if (!env.RESEND_API_KEY) return json({ error: 'server_config' }, 500);

  // Per-address cooldown, so one address cannot be mailed repeatedly. Same shape as the link path:
  // armed only after a real send, so a failed send does not lock the person out of retrying.
  const cache = caches.default;
  /* Its own 'code/' bucket, apart from the link sender's (cooldownRequest), and a keyed hash in the
     key, never the address. It answers only for the exact address that armed it (cooldownReply). */
  const cooldown = await cooldownRequest(sa, 'code', email);
  const who = await cooldownWho(email);
  const held = await cooldownReply(await cache.match(cooldown), who, env);
  if (held) return held;

  try {
    /* BOTH scopes, and this one was returning 502 store_failed on every single request in production:
       a bare token carries identitytoolkit, Firestore refuses it, and the code endpoint IS the code,
       so there was nothing to fall back to. Nobody could get a sign-in code at all. Same defaulted
       scope that kept the page counter empty for two days; that one was silent, this one was not. */
    const token = await getAccessToken(sa, 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit');
    const capOut = {};
    const code = await issueSigninCode(sa, token, email, clientIpKey(request, 3), capOut);
    /* Capped for now: the client falls back to a link, and says how long codes are paused for. Unless
       her newest code is still live (liveCode): then the app keeps its box open and says so. */
    if (code === null) return json(Object.assign({ error: 'rate_limited', retryAfter: capOut.retryAfter || 0 },
      capOut.liveCode ? { liveCode: true, liveFor: capOut.liveFor } : {}), 429);
    if (!code) return json({ error: 'store_failed' }, 502);   // the code IS this endpoint; no code, no email

    /* Carry a link as well. This endpoint is asked for by the installed iOS app, where a tapped link
       lands in Safari's jar and cannot come back — but the same mail gets read on other devices, and
       on any of those the link is one tap instead of six typed digits. BEST EFFORT, the opposite trade
       to the link endpoint: Identity Toolkit being slow must not cost her the code she is waiting for. */
    let link = '';
    try {
      const url = new URL(request.url);
      link = await generateSignInLink(token, email, url.origin + '/app/');
      link = link.replace(/^https:\/\/[^/]+\/__\//, 'https://' + url.host + '/__/');
    } catch (e) { link = ''; }

    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: env.MAIL_FROM || 'Cubby <noreply@mail.little-cubby.com>',
        to: email,
        subject: 'Your Cubby sign-in code',
        html: signinEmailHtml(code, link)
      })
    });
    const sendRef = await signinSent(r, 'code');   // the log line, and a way for the app to ask what became of it
    if (!r.ok) return json({ error: 'send_failed' }, 502);
    await cache.put(cooldown, cooldownArmed(true, !!link, who, sendRef ? await signinRefKey(sendRef) : ''));
    return json(Object.assign({ ok: true, hasCode: true, hasLink: !!link }, sendRef ? { sendRef } : {}));
  } catch (e) {
    return json({ error: 'failed' }, 500);
  }
}

/* Spend one try on the address's live code, compare, and burn it on a match. The whole of what
   /api/signin-verify does before it touches an account, and shared with the canary so the canary
   drives the very writes a parent's sign-in makes. Answers 'ok', 'bad_code', 'capped' (this
   address has had its guesses for the hour) or 'failed' (Firestore refused for a reason that is
   not a race; nothing was compared).

   Spend the attempt BEFORE checking it. If the compare came first, an attacker who can abandon
   the request mid-flight (or make it fail) would get unlimited free guesses.
   The spend is CONDITIONAL on the version we read (currentDocument.updateTime), so fifty requests
   that all read tries=5 cannot all spend it: one write lands and the rest are refused. A refused
   spend re-reads and pays again, at most SIGNIN_CODE_TRIES times; each refusal means another write
   landed, so a request that runs out of goes has watched the code run out of tries. A guess is
   only ever compared against the version its own committed spend paid for. Nothing is deleted on
   a miss, because the document also carries the per-address window that a reissue must not reset;
   the last try removes the mac instead, which is what kills the code. */
async function spendSigninCode(sa, token, email, code, ip, out) {
  const base = 'https://firestore.googleapis.com/v1/projects/' + sa.project_id + '/databases/(default)/documents';
  const docId = await signinCodeDocId(sa, email);
  const path = base + '/signinCodes/' + docId;
  const name = signinDocName(sa, docId);
  const net = await signinNetTag(sa, docId, ip);
  const read = async () => {
    const got = await fetch(path, { headers: { authorization: 'Bearer ' + token } });
    return got.ok ? await got.json() : null;                         // null: no code outstanding
  };
  let doc = await read(), storedMac = '', paidAt = '';
  for (let attempt = 0; attempt < SIGNIN_CODE_TRIES && doc; attempt++) {
    const f = doc.fields || {};
    const now = Date.now();
    const exp = Number((f.exp && f.exp.integerValue) || 0);
    const tries = Number((f.tries && f.tries.integerValue) || 0);
    const spends = signinEntries(f, 'spends', 'spentAt', now);
    storedMac = String((f.mac && f.mac.stringValue) || '');
    if (!storedMac || !(exp > now) || !(tries > 0) || !doc.updateTime) return 'bad_code';
    /* Out of budget for this hour, for this network or for the address: never compared, and
       answered the way the per-IP limiter answers, with how long until a slot frees. */
    const over = signinOver(spends, net, SIGNIN_GUESSES_PER_NET, SIGNIN_GUESSES_PER_WINDOW, now);
    if (over.over) { if (out) out.retryAfter = over.retryAfter; return 'capped'; }
    spends.push({ t: now, net });
    // spentAt is masked with no value, so Firestore drops the previous build's integer array: its
    // entries are carried into spends above. email likewise: a document minted by the production
    // build before this one kept the plaintext address, and the first spend now drops it (round-4
    // review, signin-5). Nothing here reads it; the address is inside the mac.
    const mask = ['tries', 'spends', 'spentAt', 'email'];
    if (tries - 1 <= 0) mask.push('mac');                             // masked but absent: Firestore deletes it
    const spend = await signinCommit(sa, token, {
      update: { name, fields: { tries: { integerValue: String(tries - 1) }, spends: signinEntriesValue(spends) } },
      updateMask: { fieldPaths: mask },
      currentDocument: { updateTime: doc.updateTime }
    });
    if (spend.ok) { if (!spend.updateTime) return 'failed'; paidAt = spend.updateTime; break; }   // no version, no safe burn
    if (!spend.raced) return 'failed';
    doc = await read();                                               // someone wrote first: re-read
  }
  if (!paidAt) return 'bad_code';                                     // no code, or others spent every go first

  const key = await signinCodeKey(sa);
  const ok = await crypto.subtle.verify('HMAC', key, _b64urlToBytes(storedMac),
    new TextEncoder().encode('code:' + email + ':' + code));
  if (!ok) return 'bad_code';

  /* Single use, and only for THIS request's spend: the delete is conditional on the version our own
     spend wrote. A double-tapped correct code has two requests that both paid and both matched; the
     second one's spend moved the version, so the first one's delete is refused and only one of them
     signs in. A refused delete means somebody wrote after us (another spend, or a reissue), so this
     request does not get a session. */
  const burn = await signinCommit(sa, token, { delete: name, currentDocument: { updateTime: paidAt } });
  if (burn.ok) return 'ok';
  return burn.raced ? 'bad_code' : 'failed';
}

/* POST /api/signin-verify  {email, code} -> {token} for signInWithCustomToken. */
async function verifySigninCode(request, env) {
  const bad = await signinGuard(request, env); if (bad) return bad;
  let body; try { body = await request.json(); } catch (e) { return json({ error: 'bad_request' }, 400); }
  const rawEmail = bodyText(body, 'email');
  if (rawEmail === null) return json({ error: 'bad_request' }, 400);
  const email = rawEmail.trim().toLowerCase();
  /* The code: a string, or a number read as its digits (as String() always did). Anything else is a bad
     request: String() itself throws on an object whose toString and valueOf are not functions. */
  const rawCode = body && typeof body === 'object' ? body.code : undefined;
  if (rawCode != null && typeof rawCode !== 'string' && typeof rawCode !== 'number' && rawCode !== false) return json({ error: 'bad_request' }, 400);
  const code = String(rawCode || '').trim();
  if (!signinEmailOk(email)) return json({ error: 'invalid_email' }, 400);
  if (!/^[0-9]{6}$/.test(code)) return json({ error: 'invalid_code' }, 400);

  let sa; try { sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT); } catch (e) { return json({ error: 'server_config' }, 500); }

  try {
    /* BOTH scopes: reads and burns the code document (datastore), then looks up or creates the
       account and mints the custom token (identitytoolkit). */
    const token = await getAccessToken(sa, 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit');
    const capOut = {};
    const spent = await spendSigninCode(sa, token, email, code, clientIpKey(request, 3), capOut);
    // The limiter's own answer, plus how long until this address can try again from here.
    if (spent === 'capped') return json({ error: 'rate_limited', retryAfter: capOut.retryAfter || 0 }, 429);
    if (spent === 'failed') return json({ error: 'failed' }, 500);
    if (spent !== 'ok') return json({ error: 'bad_code' }, 400);
    const uid = await getOrCreateUidByEmail(token, sa.project_id, email);
    if (!uid) return json({ error: 'failed' }, 500);
    const custom = await mintCustomToken(sa, uid);
    if (!custom) return json({ error: 'failed' }, 500);
    return json({ token: custom });
  } catch (e) {
    return json({ error: 'failed' }, 500);
  }
}

/* The uid behind an address, created if there is none. Creating on verify (not on issue) is what keeps
   the issue endpoint from being an enumeration oracle, and emailVerified is true because control of
   the inbox is exactly what was just proven.
   AN UNVERIFIED ACCOUNT IS NOT HERS YET (round-4 review, NP-1). Anyone can try to register an address
   they do not own with a password, and that account sits there unverified. Handing her session to it
   would put her family's data in an account whose password a stranger chose. So before minting, an
   account whose email is not verified is claimed for the person who just proved the inbox: marked
   verified, its password removed, and every session issued before now revoked (validSince), which
   signs out whoever set that password. The same thing Firebase itself does when a verified sign-in
   meets an unverified password account. If that update fails, no session: never mint into an
   account someone else may hold. emailVerified absent counts as false, because a JSON API drops a
   false boolean. A verified account is never touched.
   deleteAttribute:['PASSWORD'], NEVER deleteProvider:['password']. The provider call unlinks email
   sign-in and clears the account's EMAIL with it, so her session carries no email and her next code
   sign-in finds no account for her address and makes a second one: her family on one uid, her
   session on another (round-5 review, proven on the real Auth emulator;
   test/signin-claim-auth-emu.test.js is the gate). */
async function getOrCreateUidByEmail(token, projectId, email) {
  const api = 'https://identitytoolkit.googleapis.com/v1/projects/' + projectId;
  const look = await fetch(api + '/accounts:lookup', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ email: [email] })
  });
  if (look.ok) {
    const j = await look.json();
    const u = j && j.users && j.users[0];
    if (u && u.localId) {
      if (u.emailVerified === true) return u.localId;
      const providers = ((u.providerUserInfo || []).map((p) => p && p.providerId).filter(Boolean)).join(',') || 'none';
      console.error('signin_unverified_account_claimed', u.localId, 'providers=' + providers);
      const upd = await fetch(api + '/accounts:update', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ localId: u.localId, emailVerified: true, deleteAttribute: ['PASSWORD'], validSince: String(Math.floor(Date.now() / 1000)) })
      });
      if (!upd.ok) { console.error('signin_unverified_claim_fail', u.localId, upd.status); return ''; }
      return u.localId;
    }
  }
  const made = await fetch(api + '/accounts', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ email: email, emailVerified: true })
  });
  if (!made.ok) return '';
  const j2 = await made.json();
  return (j2 && j2.localId) || '';
}

/* A Firebase custom token is just an RS256 JWT signed by the service account, addressed to Identity
   Toolkit. Deliberately short-lived: it is redeemed by signInWithCustomToken within seconds. */
async function mintCustomToken(sa, uid) {
  try {
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', typ: 'JWT' };
    const claim = {
      iss: sa.client_email, sub: sa.client_email,
      aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
      iat: now, exp: now + 300, uid: uid
    };
    const unsigned = b64urlStr(JSON.stringify(header)) + '.' + b64urlStr(JSON.stringify(claim));
    const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
    return unsigned + '.' + b64url(sig);
  } catch (e) { console.error('custom_token_mint_fail', (e && e.message) || String(e)); return ''; }
}

/* (signinCodeHtml lived here. Both senders now share signinEmailHtml(code, link) instead, so there is
   one sign-in email and no way for the two routes to drift into saying different things again.) */

/* The inviter's name, as an invite may show it (round-4 review, NP-7). It is free text the inviter
   typed, so two limits. Only when the link also carries fromEmail, which the rules check against the
   creator's own sign-in address: a name travels with a proven address, the rule the in-app invite
   sheet already follows. And never more than 40 characters, so a link cannot turn the headline of a
   Cubby-branded email into a paragraph of somebody else's words ("Your midwife. Urgent: call..."). */
const INVITE_NAME_MAX = 40;
function inviteNameCap(s) { return Array.from(String(s || '').trim()).slice(0, INVITE_NAME_MAX).join('').trim(); }
function inviteSenderName(lf) {
  const from = String(((lf && lf.fromEmail) || {}).stringValue || '').trim();
  if (!from) return '';
  return inviteNameCap(((lf && lf.invitedByName) || {}).stringValue);
}
/* A day ceiling on invite emails per account, in D1 (SEND_INVITE_DAILY_CAP, default 30), with the
   page counter's atomic pattern: the count goes up only while it is under the cap, and RETURNING gives
   no row once it is not, so concurrent sends cannot overshoot it. Any account can own a household and
   mint links, and each link was worth one branded email to any address, so this is what bounds an
   account, not the per-IP limiter, which fails open. Fails OPEN itself (no D1, or a D1 error), like
   that limiter: the sign-in proof, the owner check and one send per link still hold, and a database
   hiccup must not stop a parent inviting her partner. */
const inviteSendReadyDbs = new WeakSet();
async function inviteSendSlot(env, uid) {
  const db = env.GAMES_DB;
  if (!db) return true;
  const capRaw = parseInt(env.SEND_INVITE_DAILY_CAP, 10);
  const cap = Number.isFinite(capRaw) && capRaw >= 0 ? capRaw : 30;
  if (cap < 1) return false;
  try {
    if (!inviteSendReadyDbs.has(db)) {
      await db.prepare('CREATE TABLE IF NOT EXISTS invite_sends (day TEXT NOT NULL, uid TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, uid))').run();
      inviteSendReadyDbs.add(db);
    }
    const slot = await db.prepare('INSERT INTO invite_sends (day, uid, n) VALUES (?, ?, 1) ON CONFLICT(day, uid) DO UPDATE SET n = n + 1 WHERE n < ? RETURNING n')
      .bind(new Date().toISOString().slice(0, 10), String(uid), cap).first();
    if (!slot) console.log('invite_send_cap_reached', cap);
    return !!slot;
  } catch (e) { console.error('invite_send_count_fail', (e && e.message) || String(e)); return true; }
}

/* POST /api/send-invite — email an invite link, from Cubby, on the owner's behalf.
   {idToken, token, email}
   Until now Cubby sent no invite email at all: submitInvite handed the owner a mailto: or a share
   sheet and she was the delivery mechanism. That is fine when she completes the share and silent
   when she does not, and the recipient never learns anything either way.
   AUTHENTICATED, deliberately and properly. It would have been easier to treat possession of the
   token as authorisation — the token is a secret, after all — but that turns this into an open
   relay: mint one link, then send Cubby-branded mail to any address, repeatedly. So the caller
   proves who they are with a real Firebase ID token, and we check against Firestore that they own
   the household the link points at. Three independent gates, then a send. */
/* WHO invited you, and to WHAT, before you have signed in.
 *
 * The arrival screen said "Someone has added you to their Cubby" while the email that sent them
 * there said "Meera has invited you to the Patro family". They read a name, tapped, and landed on
 * "someone", at the highest-intent moment in the entire funnel and for the one behaviour the
 * product rests on.
 *
 * It cannot be read from the client: firestore.rules requires auth to get an inviteLink, quite
 * rightly. So the Worker does it, with the SAME security model the rules use, stated in their own
 * comment: the document id is a secret, so a caller must already hold the token. No auth needed
 * because the token IS the authorisation, exactly as it is when the link is redeemed.
 *
 * What it returns is deliberately smaller than the email the invitee has already received: an
 * inviter's first name, and the family name ONLY if the owner typed one. Never the baby's name,
 * never the household id, never an email address, never the member list. The computed default
 * ("Robin's family") is never persisted, so a value here can only be a chosen one.
 *
 * A spent or expired link says so, which is worth more than a generic screen: the invitee can go
 * back and ask for another instead of assuming they did something wrong.
 */
async function invitePeek(request, env, url) {
  const token = (url.searchParams.get('t') || '').trim();
  if (!/^[A-Za-z0-9]{16,64}$/.test(token)) return json({ error: 'bad_request' }, 400);
  // Fails open: the token requirement still holds.
  if (await rateLimited(env.SIGNIN_RATE_LIMITER, 'peek:' + clientIpKey(request), 'invite_peek')) return json({ error: 'rate_limited' }, 429);
  let sa; try { sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT); } catch (e) { return json({ ok: true }, 200); }
  try {
    const at = await getAccessToken(sa, 'https://www.googleapis.com/auth/datastore');
    const base = 'https://firestore.googleapis.com/v1/projects/' + FS_PROJECT + '/databases/(default)/documents';
    const hdr = { authorization: 'Bearer ' + at };
    const lr = await fetch(base + '/inviteLinks/' + encodeURIComponent(token), { headers: hdr });
    if (!lr.ok) return json({ ok: true, state: 'unknown' }, 200);
    const lf = ((await lr.json()) || {}).fields || {};
    const hid = (lf.householdId || {}).stringValue || '';
    const used = (lf.usedBy || {}).stringValue || null;
    const expiresAt = (lf.expiresAt || {}).timestampValue || null;
    const by = inviteSenderName(lf);
    if (!hid) return json({ ok: true, state: 'unknown' }, 200);
    if (used) return json({ ok: true, state: 'spent', by }, 200);
    if (!expiresAt || Date.parse(expiresAt) < Date.now()) return json({ ok: true, state: 'expired', by }, 200);
    let family = '';
    try {
      const hr = await fetch(base + '/households/' + encodeURIComponent(hid) + '?mask.fieldPaths=app', { headers: hdr });
      if (hr.ok) {
        const hf = (((await hr.json()) || {}).fields || {});
        const set = ((((hf.app || {}).mapValue || {}).fields || {}).settings || {}).mapValue;
        family = String((set && set.fields && set.fields.householdName && set.fields.householdName.stringValue) || '').slice(0, 40);
      }
    } catch (e) { family = ''; }
    return json({ ok: true, state: 'live', by, family }, 200);
  } catch (e) {
    // Never block the sign-in screen on this. A silent fall back to the generic wording is fine.
    return json({ ok: true, state: 'unknown' }, 200);
  }
}

async function sendInviteEmail(request, env, url) {
  // Fails open: the auth check below still holds.
  if (await rateLimited(env.SIGNIN_RATE_LIMITER, 'inv:' + clientIpKey(request), 'invite_send')) return json({ error: 'rate_limited' }, 429);
  let body; try { body = await request.json(); } catch (e) { return json({ error: 'bad_request' }, 400); }
  const rawEmail = bodyText(body, 'email');
  if (rawEmail === null) return json({ error: 'bad_request' }, 400);
  const email = rawEmail.trim().toLowerCase();
  const rawToken = bodyText(body, 'token');
  if (rawToken === null) return json({ error: 'bad_request' }, 400);
  const token = rawToken.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return json({ error: 'invalid_email' }, 400);
  if (!/^[A-Za-z0-9]{16,64}$/.test(token)) return json({ error: 'bad_request' }, 400);

  let auth; try { auth = await verifyFirebaseToken((body && body.idToken) || ''); }
  catch (e) { return json({ error: 'unauthorized' }, 401); }
  if (!auth || !auth.uid) return json({ error: 'unauthorized' }, 401);

  let sa; try { sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT); } catch (e) { return json({ error: 'server_config' }, 500); }
  if (!env.RESEND_API_KEY) return json({ error: 'server_config' }, 500);

  try {
    const at = await getAccessToken(sa, 'https://www.googleapis.com/auth/datastore');
    const base = 'https://firestore.googleapis.com/v1/projects/' + FS_PROJECT + '/databases/(default)/documents';
    const hdr = { authorization: 'Bearer ' + at };

    const lr = await fetch(base + '/inviteLinks/' + encodeURIComponent(token), { headers: hdr });
    if (!lr.ok) return json({ error: 'no_link' }, 404);
    const lf = ((await lr.json()) || {}).fields || {};
    const hid = (lf.householdId || {}).stringValue || '';
    const used = (lf.usedBy || {}).stringValue || null;
    const expiresAt = (lf.expiresAt || {}).timestampValue || null;
    const byName = inviteSenderName(lf);   // only with a proven sender, and capped
    /* The family's own name, read SERVER-SIDE so the sender cannot put words in it, and used only
       when the owner actually chose one. The computed fallback ("Robin's family") is never written
       to Firestore, so a value being present here means somebody typed it. That distinction is the
       whole safeguard: the default contains the BABY'S NAME, and an invite lands in an inbox that
       may not be as private as the person sending it assumes, which is why this email has always
       said nothing about the baby. */
    let famName = '';
    try {
      if (hid) {
        const hr = await fetch(base + '/households/' + encodeURIComponent(hid) + '?mask.fieldPaths=app', { headers: hdr });
        if (hr.ok) {
          const hf = (((await hr.json()) || {}).fields || {});
          famName = inviteNameCap((((((hf.app || {}).mapValue || {}).fields || {}).settings || {}).mapValue || {}).fields
            && hf.app.mapValue.fields.settings.mapValue.fields.householdName
            && hf.app.mapValue.fields.settings.mapValue.fields.householdName.stringValue || '');
        }
      }
    } catch (e) { famName = ''; }
    // Never email a link that cannot be walked through: the recipient would follow it into a dead
    // end and blame themselves.
    if (!hid || used) return json({ error: 'link_spent' }, 409);
    if (!expiresAt || Date.parse(expiresAt) < Date.now()) return json({ error: 'link_expired' }, 409);

    // The sender must actually own the household this link points at.
    const hr = await fetch(base + '/households/' + encodeURIComponent(hid), { headers: hdr });
    if (!hr.ok) return json({ error: 'unauthorized' }, 403);
    const members = ((((await hr.json()) || {}).fields || {}).members || {}).mapValue || {};
    const role = (((members.fields || {})[auth.uid] || {}).stringValue) || '';
    if (role !== 'owner') return json({ error: 'unauthorized' }, 403);

    // One send per token: a token is single-use anyway, so this caps the blast radius of the
    // endpoint at exactly one email per owner-authored Firestore write.
    const cache = caches.default;
    const once = new Request('https://cooldown.cubby.internal/inv/' + encodeURIComponent(token));
    if (await cache.match(once)) return json({ ok: true, cached: true });
    // And a day ceiling per account, counted only for an email that is really about to go out.
    if (!(await inviteSendSlot(env, auth.uid))) return json({ error: 'daily_cap' }, 429);

    const link = url.origin + '/app/?join=' + token;
    // The inviter's name is user-supplied and goes into email HTML, so it is escaped here. There is
    // no esc() in this worker, and reaching for one that does not exist is how an injection ships.
    const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const who = byName ? (escHtml(byName) + ' has') : 'Someone has';
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: env.MAIL_FROM || 'Cubby <noreply@mail.little-cubby.com>',
        to: email,
        subject: 'You have been invited to a Cubby',
        // Deliberately says nothing about the baby: not a name, not a stage, nothing. An invite
        // lands in an inbox that may not be as private as the person sending it assumes.
        html: '<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:440px;margin:0 auto;padding:28px 22px;color:#3a2f28">'
          + '<img src="https://little-cubby.com/icons/logo-512.png?v=09cba32f" width="56" height="56" alt="Cubby" style="display:block;border:0;border-radius:14px">'
          + '<h1 style="font-family:Georgia,serif;font-size:23px;margin:12px 0 10px">' + who + ' invited you to ' + (famName ? escHtml(famName) : 'their Cubby') + '</h1>'
          + '<p style="font-size:15px;line-height:1.55;color:#6b615a">Cubby is where they keep the everyday things: feeds, naps, nappies, the next appointment. Opening this link puts you in their circle so you can see it as it happens, and add to it yourself.</p>'
          + '<p style="margin:22px 0"><a href="' + link + '" style="background:#C97FA0;color:#fff;text-decoration:none;font-weight:700;padding:14px 24px;border-radius:14px;display:inline-block">' + (famName ? 'Join ' + escHtml(famName) : 'Join their Cubby') + '</a></p>'
          + '<p style="font-size:13px;line-height:1.55;color:#8a7a6d">This link works once and only for a day, so it is just for you. If you were not expecting it, you can ignore it and nothing happens.</p>'
          + '</div>'
      })
    });
    if (!r.ok) return json({ error: 'send_failed' }, 502);
    await cache.put(once, new Response('1', { headers: { 'cache-control': 'max-age=86400' } }));
    return json({ ok: true });
  } catch (e) {
    return json({ error: 'failed' }, 500);
  }
}

function sha256hex(s) {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(function (buf) {
    return [].map.call(new Uint8Array(buf), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  });
}

// Newsletter opt-in capture. Stores the subscriber in a Cloudflare D1 database (NEWSLETTER_DB),
// deliberately ISOLATED from Firestore family-health data — a Worker-secret leak can't reach baby
// logs, only this email list. The email is also hashed (email_hash) as the primary key so a
// re-subscribe de-dupes. Capture only — no email is sent here; the send stream (news. subdomain)
// is Phase 2 (EMAIL.md §2/§8).
async function newsletterSignup(request, env) {
  // Same-origin only (closes scripted no-Origin abuse), then per-IP volume cap (fail open).
  const url = new URL(request.url);
  const origin = request.headers.get('origin'), referer = request.headers.get('referer');
  let sameOrigin = false;
  try {
    if (origin) sameOrigin = new URL(origin).host === url.host;
    else if (referer) sameOrigin = new URL(referer).host === url.host;
  } catch (e) { sameOrigin = false; }
  if (!sameOrigin) return json({ error: 'forbidden' }, 403);

  if (await rateLimited(env.NEWSLETTER_RATE_LIMITER || env.SIGNIN_RATE_LIMITER, 'news:' + clientIpKey(request), 'newsletter')) return json({ error: 'rate_limited' }, 429);

  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'bad_request' }, 400); }
  const rawEmail = bodyText(body, 'email');
  if (rawEmail === null) return json({ error: 'bad_request' }, 400);
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return json({ error: 'invalid_email' }, 400);
  const cap = function (v, n) { return (typeof v === 'string' ? v : '').slice(0, n); };
  const stage = cap(body.stage, 32), source = cap(body.source, 200);
  const utmSource = cap(body.utmSource, 64), utmCampaign = cap(body.utmCampaign, 64);

  if (!env.NEWSLETTER_DB) return json({ error: 'server_config' }, 500);

  try {
    const emailHash = await sha256hex(email);
    const nowIso = new Date().toISOString();
    /* Upsert: a new subscriber inserts; a repeat signup of a SUBSCRIBED address refreshes the mutable
       fields but KEEPS the original created_at, unsub_token and consent_at, so any unsubscribe link
       already in someone's inbox stays valid and the consent record stays the one she gave.
       An UNSUBSCRIBED row is never touched (round-4 review, NP-9). This endpoint proves nothing about
       who typed the address, so it used to let anyone flip her "unsubscribed" back to "subscribed" and
       overwrite her consent time with theirs. Coming back after an unsubscribe needs a confirmed
       opt-in, which is Phase 2 with the send stream. The answer is the same {ok:true} either way, so
       this cannot be asked whether an address ever unsubscribed. */
    await env.NEWSLETTER_DB.prepare(
      'INSERT INTO subscribers (email_hash,email,stage,source,utm_source,utm_campaign,status,unsub_token,consent_at,created_at) '
      + "VALUES (?,?,?,?,?,?,'subscribed',?,?,?) "
      + 'ON CONFLICT(email_hash) DO UPDATE SET stage=excluded.stage, source=excluded.source, '
      + "utm_source=excluded.utm_source, utm_campaign=excluded.utm_campaign WHERE subscribers.status = 'subscribed'"
    ).bind(emailHash, email, stage || 'unknown', source, utmSource, utmCampaign, crypto.randomUUID(), nowIso, nowIso).run();
    return json({ ok: true });
  } catch (e) {
    return json({ error: 'store_failed' }, 502);
  }
}

/* ---- Push reminders sender (Wave 5 Phase 2). The hourly cron reads each user's precomputed
   reminder index (users/{uid}.push.due, written by the client which owns the medicine logic) and
   sends due ones via FCM HTTP v1, reusing the same service-account OAuth (datastore + messaging
   scopes). Isolated from fetch(): a failure here only means a reminder did not fire, never a site
   or sign-in problem. ---- */
const FS_PROJECT = 'little-log-a9caa';
function _fsNum(v){ if(!v) return null; if(v.integerValue!=null) return +v.integerValue; if(v.doubleValue!=null) return +v.doubleValue; return null; }
function _fsStr(v){ return (v && v.stringValue!=null) ? v.stringValue : ''; }
function _inQuiet(hr, qs, qe){ if(qs==null||qe==null||qs===qe) return false; return qs<qe ? (hr>=qs&&hr<qe) : (hr>=qs||hr<qe); }
/* ---- Categories, caps and campaigns ------------------------------------------------------------
   Founder policy 2026-08-13: every INTENDED push must arrive; marketing is capped at 2 a month and
   only for non-paying users; feature nudges at 5 a month. Enforced HERE, in the Worker, because a
   cap the user can edit is not a cap: firestore.rules grants a signed-in user blanket write over
   their own users/{uid} document, so a counter kept there could simply be reset. Counters and
   campaigns therefore live in collections no client may touch (`allow read, write: if false`), and
   only the service account, which bypasses rules, can move them.

   The client-written push.due queue is NOT trusted: firestore.rules lets a user write it but does not
   validate it. pushEntryVerdict (below) decides every entry, and the cron loop calls nothing else to
   decide. What it enforces: the queue may carry medicine (`critical`, or no cat from a pre-v301 client)
   and the three parent-chosen reminders (`feed`, `pump`, `visit`). Any other cat, `marketing` and
   `feature` included, is dropped, so a modified client cannot promote its own message into a capped
   category or invent a campaign. The three parent-chosen ones need explicit consent, a timezone, and
   quiet-hours permission, and are at most one per category and baby per tick. */
const PUSH_CAP = { marketing: 2, feature: 5 };   // per calendar month, per user. critical is uncapped.

/* The month key is decided in the USER's timezone. Doing it in UTC would roll someone in Auckland
   over on the 31st and someone in Honolulu on the 2nd, and "2 a month" should mean their month.
   Falls back to UTC when we have no tz, which is what an older token without one will have. */
function _ymFor(tz, now) {
  const d = new Date(now);
  if (tz) {
    try {
      const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).formatToParts(d);
      const y = p.find(x => x.type === 'year'), m = p.find(x => x.type === 'month');
      if (y && m) return y.value + '-' + m.value;
    } catch (e) { /* an unknown tz string must not stop a send; fall through to UTC */ }
  }
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
}
/* Local hour in the user's timezone, so quiet hours can be applied server-side. Until now quiet
   hours existed only in the client while building its own queue, which was fine when the client
   authored every message and is useless the moment WE initiate one. A marketing push at 3am to the
   parent of a newborn is indefensible, so a campaign with no usable tz is deferred, never guessed. */
function _hourIn(tz, now) {
  if (!tz) return null;
  try {
    const h = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }).format(new Date(now));
    const n = parseInt(h, 10); return isNaN(n) ? null : n;
  } catch (e) { return null; }
}

/* ---- One queue entry, one verdict: 'send' | 'drop' | 'wait' ---------------------------------------
   Pure, so test/push-reminder-cats.test.js lifts it out of this file and proves every rule. `entry` is
   the plain shape the cron loop reads off push.due: { at, due, cat, babyId, skipIfSince, ... }.
   `prefs` = { allow:{critical,feed,pump,visit}, quietStart, quietEnd, quietAllow:{...}, tz } as booleans
   or undefined. `hourNow` is _hourIn(prefs.tz, now). `recentEvents` is the household's events as
   _fsEventPlain gives them: an array, null when the read FAILED, undefined when it was never made.
   'wait' = not due yet, keep it (the loop leaves it in the queue, exactly as it always skipped at > now).
   'drop' = done with it, never send (advances the cursor). 'send' = deliver now. */
function pushEntryVerdict(entry, prefs, nowMs, hourNow, recentEvents, uid) {
  const e = entry || {}, p = prefs || {}, allow = p.allow || {};
  const at = e.at;
  if (typeof at !== 'number' || !isFinite(at)) return 'drop';
  if (at > nowMs) return 'wait';
  /* No cat means medicine. Every client since sw v301 (b86abf02, 13 Aug 2026) stamps cat:'critical' on
     both entry kinds it writes, but a build older than that wrote the same medicine entries with no cat
     at all, and until this change the cron ignored cat entirely and sent them. Dropping them would
     silence a parent's medicine reminders for as long as an old cached build keeps her queue fresh.
     Treating them as critical grants nothing a modified client could not already get by writing
     cat:'critical' itself, so it opens no door. Any OTHER cat we do not know is dropped. */
  const cat = (e.cat == null || e.cat === '') ? 'critical' : e.cat;
  if (cat === 'critical') {
    // Exactly the rule the loop always had. Consent: absent means granted (every token minted before
    // categories existed opted in by enabling reminders); only an explicit false silences it. Quiet
    // hours are NOT applied here: the client already filters medicine by her quiet-hours choice
    // (quietDropsPush in app/index.html), and the default lets medicine through. Moving that to the
    // server is a separate change.
    if (allow.critical === false) return 'drop';
    const stale = e.due != null ? (nowMs > e.due) : (at < nowMs - 20 * 60000);
    return stale ? 'drop' : 'send';
  }
  // The parent-chosen reminders. `marketing` and `feature` only ever come from campaigns.
  if (cat !== 'feed' && cat !== 'pump' && cat !== 'visit') return 'drop';
  if (allow[cat] !== true) return 'drop';                 // off by default: silence is not consent
  if (!p.tz || hourNow == null) return 'drop';            // never guess her timezone
  // Inside her quiet hours and she has not let this one through: let it go. Never deferred to the
  // morning, where a nudge about a feed six hours ago is noise.
  if (_inQuiet(hourNow, p.quietStart, p.quietEnd) && !(p.quietAllow && p.quietAllow[cat] === true)) return 'drop';
  if (nowMs > at + 20 * 60000) return 'drop';             // too late to be useful
  if (cat === 'visit') return 'send';
  /* feed / pump: drop if the thing has already happened since the client queued this. skipIfSince must
     be a number between a day before the fire time and the fire time itself; anything else is a
     malformed or hostile entry, and the day bound is what keeps the events read small. */
  const since = e.skipIfSince;
  if (typeof since !== 'number' || !isFinite(since) || since > at || since < at - 24 * 3600000) return 'drop';
  // The read failed (null) or was never made: drop rather than nudge her toward a feed that a partner
  // may have logged ten minutes ago. A missed nudge is cheaper than a wrong one at 4am.
  if (!Array.isArray(recentEvents)) return 'drop';
  for (const ev of recentEvents) {
    if (!ev || ev.deleted === true || ev.type !== cat) continue;
    if (typeof ev.time !== 'number' || ev.time < since) continue;
    if (cat === 'feed' && (ev.babyId || '') !== (e.babyId || '')) continue;  // a twin's feed is not hers
    if (cat === 'pump' && (!uid || ev.authorId !== uid)) continue;           // a pump is hers, any baby
    return 'drop';
  }
  return 'send';
}
/* Every live entry, decided, in fire order. At most one send per (category, baby) per tick for the
   parent-chosen kinds: if a closed app left three feed nudges for one baby due at once, the latest is
   the only one still true, so it goes and the others are dropped. Twins each keep their own. Medicine
   is never thinned: each dose is its own reminder. */
function pushPlan(entries, prefs, nowMs, hourNow, recentEvents, uid, sentUpTo) {
  const plan = [];
  for (const e of entries || []) {
    if (!e || e.at == null || e.at <= sentUpTo) continue;
    const v = pushEntryVerdict(e, prefs, nowMs, hourNow, recentEvents, uid);
    if (v === 'wait') continue;
    plan.push(Object.assign({}, e, { drop: v !== 'send' }));
  }
  plan.sort((a, b) => a.at - b.at);
  const taken = {};
  for (let i = plan.length - 1; i >= 0; i--) {
    const m = plan[i];
    if (m.drop || m.cat == null || m.cat === '' || m.cat === 'critical') continue;
    const k = m.cat + '|' + (m.babyId || '');
    if (taken[k]) m.drop = true; else taken[k] = true;
  }
  return plan;
}
/* Whether this tick needs the household's events at all, and from when: the earliest skipIfSince of
   the feed/pump entries that would SEND if nothing had been logged. Null = no read. Asking the same
   verdict (with no events) means an entry dropped for consent, quiet hours or staleness costs nothing. */
function pushEventsSince(entries, prefs, nowMs, hourNow, uid, sentUpTo) {
  let since = null;
  for (const e of entries || []) {
    if (!e || (e.cat !== 'feed' && e.cat !== 'pump') || e.at == null || e.at <= sentUpTo) continue;
    if (pushEntryVerdict(e, prefs, nowMs, hourNow, [], uid) !== 'send') continue;
    if (since == null || e.skipIfSince < since) since = e.skipIfSince;
  }
  return since;
}
function _fsEventPlain(doc) {
  const f = (doc && doc.fields) || {};
  return { type: _fsStr(f.type), babyId: _fsStr(f.babyId), authorId: _fsStr(f.authorId), time: _fsNum(f.time),
           deleted: !!(f.deleted && f.deleted.booleanValue === true) };
}

async function fsGet(base, token, path) {
  const r = await fetch(base + path, { headers: { authorization: 'Bearer ' + token } });
  if (!r.ok) return null;
  return r.json().catch(() => null);
}
/* fsGet answers null for a 404 AND for a 503. Fine for a lookup that may be absent; wrong for a
   security check, where "could not read the members" must never be mistaken for "no such household",
   let alone fall through to a write. This one keeps them apart: { ok, status, doc }, and status 0 for
   a throw or an unreadable body. Masked, so a check pulls only the fields it decides on. */
async function fsGetStrict(base, token, path, mask) {
  const qs = (mask || []).map(m => 'mask.fieldPaths=' + encodeURIComponent(m)).join('&');
  let r;
  try { r = await fetch(base + path + (qs ? '?' + qs : ''), { headers: { authorization: 'Bearer ' + token } }); }
  catch (e) { console.error('fs_get_throw', (e && e.message) || String(e)); return { ok: false, status: 0, doc: null }; }
  if (r.status === 404) return { ok: false, status: 404, doc: null };
  if (!r.ok) { console.error('fs_get_fail', r.status); return { ok: false, status: r.status, doc: null }; }
  const doc = await r.json().catch(() => null);
  if (!doc || typeof doc !== 'object') return { ok: false, status: 0, doc: null };
  return { ok: true, status: r.status, doc };
}

/* ---- Who may hear about, and log, this family's medicines ---------------------------------------
   users/{uid} is its owner's to write (firestore.rules), so users/{uid}.householdId is a CLAIM, not
   a membership. The cron used to mint a dose ticket for whatever household a user doc named, and
   /api/dose wrote whatever the ticket said, so a stranger who set their own householdId to someone
   else's family could write a medicine event into it as themselves, and a removed caregiver kept
   hearing the child's medicines named. Both halves now ask Firestore, fresh, the question the events
   rule asks: is this uid an owner or caregiver of THIS household, and is the household still live?
   docs/postmortems/2026-10-06-dose-ticket-membership.md. */
const _HID_RE = /^[A-Za-z0-9_-]{1,128}$/;
function _isCarer(hhFields, uid) {
  const mem = hhFields && hhFields.members && hhFields.members.mapValue && hhFields.members.mapValue.fields;
  // Own-property only: a uid of "__proto__" passes the ticket's charset check.
  const role = mem && Object.prototype.hasOwnProperty.call(mem, uid) ? _fsStr(mem[uid]) : '';
  return role === 'owner' || role === 'caregiver';
}
/* For the cron, before anything that names this family's medicines is sent. Masked to the two fields
   it decides on, so the app blob is never pulled for it.
   'member' send | 'no' refuse, a deliberate drop | 'error' could not tell, so send nothing and retry. */
async function pushGate(base, token, hid, uid) {
  if (!_HID_RE.test(hid || '')) return 'no';
  const r = await fsGetStrict(base, token, '/households/' + encodeURIComponent(hid), ['members', 'deleteAfter']);
  if (!r.ok) return r.status === 404 ? 'no' : 'error';
  const f = r.doc.fields || {};
  if (f.deleteAfter) return 'no';
  return _isCarer(f, uid) ? 'member' : 'no';
}
/* Values as the app wrote them. A dose may be "5" or 2.5, hours may be 6 or "6". */
function _fsScalar(v) {
  if (!v) return '';
  if (v.stringValue != null) return v.stringValue;
  if (v.integerValue != null) return String(v.integerValue);
  if (v.doubleValue != null) return String(v.doubleValue);
  return '';
}
function _fsMaps(v) {
  const vals = (v && v.arrayValue && v.arrayValue.values) || [];
  return vals.map(x => (x && x.mapValue && x.mapValue.fields) || null).filter(Boolean);
}
/* app/index.html medIntervalMs, on the Firestore shape. It must agree with the app, because it is the
   same question logDose asks before a second dose: everyX is its hours, daily is the shortest gap
   between its slots (wrapping past midnight), one slot a day is a day, anything else has no interval. */
function _medIntervalMs(medFields) {
  const p = medFields && medFields.pattern && medFields.pattern.mapValue && medFields.pattern.mapValue.fields;
  if (!p) return 0;
  const type = _fsStr(p.type);
  if (type === 'everyX') { const h = Number(_fsScalar(p.hours)) || 0; return Math.max(0, h) * 3600000; }
  if (type === 'daily') {
    const t = ((p.times && p.times.arrayValue && p.times.arrayValue.values) || [])
      .map(v => { const q = String(_fsScalar(v)).split(':').map(Number); return q[0] * 60 + q[1]; }).sort((a, b) => a - b);
    if (t.length < 2) return 86400000;
    let gap = Infinity;
    for (let i = 1; i < t.length; i++) gap = Math.min(gap, t[i] - t[i - 1]);
    gap = Math.min(gap, (t[0] + 1440) - t[t.length - 1]);
    return Number.isFinite(gap) && gap > 0 ? gap * 60000 : 0;
  }
  return 0;
}
/* Every event in one household at or after `since`, newest first, projected to the fields the
   already-logged check reads. A range on `time` alone is served by the automatic single-field index;
   adding `type ==` would need a composite index this repo does not deploy (firebase.json has rules
   only), and a FAILED_PRECONDITION here would block every tap. So the medicine filter runs below. */
const DOSE_RECENT_LIMIT = 500;
async function fsRecentEvents(base, token, hid, since) {
  const sq = {
    from: [{ collectionId: 'events' }],
    where: { fieldFilter: { field: { fieldPath: 'time' }, op: 'GREATER_THAN_OR_EQUAL', value: { integerValue: String(Math.floor(since)) } } },
    orderBy: [{ field: { fieldPath: 'time' }, direction: 'DESCENDING' }],
    // authorId: the pump reminder's skip rule counts only her own pumps (pushEntryVerdict).
    select: { fields: ['type', 'medId', 'babyId', 'time', 'deleted', 'authorId'].map(f => ({ fieldPath: f })) },
    limit: DOSE_RECENT_LIMIT
  };
  let r;
  try {
    r = await fetch(base + '/households/' + encodeURIComponent(hid) + ':runQuery', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ structuredQuery: sq })
    });
  } catch (e) { console.error('dose_recent_throw', (e && e.message) || String(e)); return { ok: false, docs: null }; }
  if (!r.ok) { console.error('dose_recent_fail', r.status, (await r.text().catch(() => '')).slice(0, 300)); return { ok: false, docs: null }; }
  const j = await r.json().catch(() => null);
  if (!Array.isArray(j)) return { ok: false, docs: null };
  return { ok: true, docs: j.map(e => e && e.document).filter(Boolean) };
}
async function fsPatch(base, token, path, masks, fields) {
  const qs = masks.map(m => 'updateMask.fieldPaths=' + encodeURIComponent(m)).join('&');
  return fetch(base + path + '?' + qs, {
    method: 'PATCH', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ fields })
  });
}

/* One user, one campaign. Returns why it did or did not go, so the campaign's own counters can say
   what happened instead of only how many landed. */
/* Consent for a campaign, per category. Absent means not granted: nobody is opted in by silence.
   News about a new feature (`feature`) also needs push.chosen.feature === true. Until 28 Nov 2026 the
   app defaulted allow.feature to true and every device wrote it, so a stored true alone cannot tell
   "she chose news" from "she never chose". privacy/index.html promises news is a separate opt in, so
   only a recorded tap counts (test/news-optin.test.js). Offers (`marketing`) always defaulted off. */
function campaignConsent(push, cat) {
  const f = (m) => (m && m.mapValue && m.mapValue.fields) || null;
  const allow = f(push && push.allow);
  if (!(allow && allow[cat] && allow[cat].booleanValue === true)) return false;
  if (cat !== 'feature') return true;
  const chosen = f(push.chosen);
  return !!(chosen && chosen.feature && chosen.feature.booleanValue === true);
}

async function deliverCampaign(base, token, now, camp, uid, userFields) {
  const push = userFields && userFields.push && userFields.push.mapValue && userFields.push.mapValue.fields;
  if (!push || !(push.enabled && push.enabled.booleanValue)) return 'off';
  const tokensMap = push.tokens && push.tokens.mapValue && push.tokens.mapValue.fields;
  const tokens = tokensMap ? Object.keys(tokensMap) : [];
  if (!tokens.length) return 'off';

  if (!campaignConsent(push, camp.cat)) return 'noConsent';

  const tz = _fsStr(push.tz);
  // Quiet hours, in their time. Deferred, not dropped, and the cap is NOT consumed: a deferred offer
  // still gets its slot on a later tick rather than being silently spent at 3am.
  const hr = _hourIn(tz, now);
  if (hr != null && _inQuiet(hr, _fsNum(push.quietStart), _fsNum(push.quietEnd))) return 'quiet';
  if (hr == null && camp.cat !== 'critical') return 'quiet';   // no tz: never guess, just wait

  // Paying users are excluded from marketing. Pro lives on the HOUSEHOLD, written only by the billing
  // Worker, so this is a second read; it happens only for a nonPayingOnly campaign and only for a
  // user who has already passed consent and caps, which keeps it off the hot path.
  if (camp.nonPayingOnly) {
    const hid = _fsStr(userFields.householdId);
    if (hid) {
      const hh = await fsGet(base, token, '/households/' + encodeURIComponent(hid));
      const pro = hh && hh.fields && hh.fields.pro;
      if (pro && pro.mapValue) return 'paying';
    }
  }

  const ledgerPath = '/pushLedger/' + encodeURIComponent(uid);
  const led = await fsGet(base, token, ledgerPath);
  const lf = (led && led.fields) || {};
  const sends = lf.sends && lf.sends.mapValue && lf.sends.mapValue.fields;
  if (sends && sends[camp.id]) return 'already';     // idempotent: at most once per user, ever

  const caps = lf.caps && lf.caps.mapValue && lf.caps.mapValue.fields;
  const ym = _ymFor(tz, now);
  const capYm = caps ? _fsStr(caps.ym) : '';
  const used = (capYm === ym && caps && _fsNum(caps[camp.cat])) || 0;
  const limit = PUSH_CAP[camp.cat];
  if (limit != null && used >= limit) return 'capped';

  let anyOk = false;
  for (const tk of tokens) {
    const ok = await fetch('https://fcm.googleapis.com/v1/projects/' + FS_PROJECT + '/messages:send', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { token: tk, notification: { title: camp.title, body: camp.body },
        data: { tag: 'camp-' + camp.id, cat: camp.cat, url: camp.url || '' },
        webpush: { fcmOptions: { link: camp.url || 'https://little-cubby.com/app/' } } } })
    }).then(r => r.ok).catch(() => false);
    if (ok) anyOk = true;
  }
  if (!anyOk) return 'failed';   // cap NOT consumed, no send recorded: the next tick tries again

  /* Count only after a real delivery. A crash between the send and this write can let one extra
     message through this month; counting first could silently swallow one the founder intended to
     deliver, and "every intended push arrives" outranks a strict ceiling. */
  const newCaps = { ym: { stringValue: ym } };
  for (const k of Object.keys(PUSH_CAP)) {
    const prev = (capYm === ym && caps && _fsNum(caps[k])) || 0;
    newCaps[k] = { integerValue: String(k === camp.cat ? prev + 1 : prev) };
  }
  const newSends = {};
  if (sends) for (const k of Object.keys(sends)) newSends[k] = sends[k];
  newSends[camp.id] = { mapValue: { fields: { at: { integerValue: String(now) } } } };
  await fsPatch(base, token, ledgerPath, ['caps', 'sends'], {
    caps: { mapValue: { fields: newCaps } },
    sends: { mapValue: { fields: newSends } }
  }).catch(e => console.error('push_ledger_fail', (e && e.message) || String(e)));
  return 'sent';
}

/* Fan a campaign out across users, resuming from a cursor so a run that hits the Worker's time limit
   continues on the next tick rather than starting over (and re-reading everyone it already did). */
async function sendCampaigns(env, base, token, now) {
  const list = await fsGet(base, token, '/campaigns?pageSize=20');
  const docs = (list && list.documents) || [];
  for (const c of docs) {
    const f = c.fields || {};
    if (_fsStr(f.state) !== 'sending') continue;
    const sendAfter = _fsNum(f.sendAfter); if (sendAfter != null && now < sendAfter) continue;
    const expiresAt = _fsNum(f.expiresAt); if (expiresAt != null && now > expiresAt) continue;
    const cat = _fsStr(f.cat);
    if (cat !== 'marketing' && cat !== 'feature') continue;   // campaigns may never be `critical`
    const camp = {
      id: c.name.split('/documents/campaigns/')[1], cat,
      title: _fsStr(f.title) || 'Cubby', body: _fsStr(f.body), url: _fsStr(f.url),
      /* Marketing is non-paying-only by POLICY, not by operator choice: someone paying for Pro is
         paying partly to not be marketed at, and an operator must not be able to tick that away.
         A feature nudge goes to everyone unless the operator deliberately narrows it. */
      nonPayingOnly: cat === 'marketing' ? true : !!(f.nonPayingOnly && f.nonPayingOnly.booleanValue === true)
    };
    const stats = { sent: 0, capped: 0, noConsent: 0, failed: 0, quiet: 0, off: 0, already: 0, paying: 0 };
    let pageToken = _fsStr(f.cursor) || undefined, processed = 0, done = false;
    while (processed < 200) {
      const page = await fsGet(base, token, '/users?pageSize=50' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
      const users = (page && page.documents) || [];
      for (const u of users) {
        const uid = u.name.split('/documents/users/')[1];
        try {
          const why = await deliverCampaign(base, token, now, camp, uid, u.fields || {});
          if (stats[why] != null) stats[why]++;
        } catch (e) { stats.failed++; console.error('camp_user_fail', (e && e.message) || String(e)); }
        processed++;
      }
      pageToken = (page && page.nextPageToken) || '';
      if (!pageToken) { done = true; break; }
    }
    const upd = { state: { stringValue: done ? 'done' : 'sending' } };
    if (!done) upd.cursor = { stringValue: pageToken };
    else upd.cursor = { nullValue: null };
    await fsPatch(base, token, '/campaigns/' + encodeURIComponent(camp.id), ['state', 'cursor', 'stats'], Object.assign(upd, {
      stats: { mapValue: { fields: Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, { integerValue: String(v) }])) } }
    })).catch(e => console.error('camp_stats_fail', (e && e.message) || String(e)));
    console.log('camp_run', JSON.stringify({ id: camp.id, cat: camp.cat, done, stats }));
  }
}

/* Firestore structured query over REST.
   This replaces the list-everything scans both cron jobs used to do. Paging `/users` and
   `/households` in full, 96 times a day, cost (every user + every household) in reads whether or not
   a single reminder was due — against Spark's 50k reads/day that capped the whole product at roughly
   260 users, and made the CRON the binding constraint on growth rather than the app.
   A range filter on ONE field is served by Firestore's automatic single-field index, so there is no
   composite index to author or deploy. Returns null (not []) when the query itself fails, so a
   caller can tell "nothing was due" apart from "we never found out". */
async function fsQuery(base, token, collectionId, fieldPath, op, value, limit, selectFields) {
  const sq = {
    from: [{ collectionId }],
    where: { fieldFilter: { field: { fieldPath }, op, value: { integerValue: String(value) } } },
    orderBy: [{ field: { fieldPath }, direction: 'ASCENDING' }],
    limit: limit || 300
  };
  if (selectFields) sq.select = { fields: selectFields.map(f => ({ fieldPath: f })) };
  const r = await fetch(base + ':runQuery', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ structuredQuery: sq })
  }).catch(e => { console.error('fs_query_throw', collectionId, (e && e.message) || String(e)); return null; });
  if (!r) return { docs: null, error: 'throw' };
  if (!r.ok) {
    // Log the whole body (it names the exact cause, e.g. a FAILED_PRECONDITION missing-index link)
    // but return only the status: /api/health is PUBLIC, so it must not carry Firestore internals.
    const body = await r.text().catch(() => '');
    console.error('fs_query_fail', collectionId, r.status, body.slice(0, 500));
    return { docs: null, error: String(r.status) };
  }
  const j = await r.json().catch(() => null);
  if (!Array.isArray(j)) { console.error('fs_query_shape', collectionId); return { docs: null, error: 'shape' }; }
  return { docs: j.map(e => e && e.document).filter(Boolean), error: null };
}
/* Page a whole collection. This is the thing the queries above exist to avoid, kept for exactly two
   callers: the one-time nextAt backfill, and the push fallback below. */
async function fsPageAll(base, token, path, mask) {
  let out = [], pageToken = '';
  do {
    const r = await fetch(base + '/' + path + '?pageSize=300' + (mask ? ('&mask.fieldPaths=' + mask) : '')
      + (pageToken ? ('&pageToken=' + encodeURIComponent(pageToken)) : ''), { headers: { authorization: 'Bearer ' + token } });
    if (!r.ok) { console.error('fs_page_fail', path, r.status); return null; }
    const j = await r.json();
    (j.documents || []).forEach(d => out.push(d));
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out;
}
/* One-time backfill. Anyone who enabled push BEFORE nextAt existed has a valid push.due and no
   nextAt, so the new query would not see them and their medicine reminders would stop silently.
   Push is critical-only (medicine), so a missed one is the worst outcome this file can produce.
   Pages /users ONCE, fills in nextAt where it is missing, then records that in D1 and never scans
   again. A fetch failure returns WITHOUT marking it done, so it retries on the next tick.
   This is the only full-collection scan left in the Worker and it runs at most once. */
async function backfillPushNextAt(env, base, token) {
  if (!env.GAMES_DB) return;
  try {
    await env.GAMES_DB.prepare("CREATE TABLE IF NOT EXISTS ops_state (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)").run();
    const done = await env.GAMES_DB.prepare("SELECT value FROM ops_state WHERE key='push_nextat_backfill'").first();
    if (done && done.value) return;
    let pageToken = '', fixed = 0, seen = 0;
    do {
      const r = await fetch(base + '/users?pageSize=300' + (pageToken ? ('&pageToken=' + encodeURIComponent(pageToken)) : ''), { headers: { authorization: 'Bearer ' + token } });
      if (!r.ok) { console.error('backfill_fetch_fail', r.status); return; }
      const j = await r.json();
      for (const d of (j.documents || [])) {
        seen++;
        const push = d.fields && d.fields.push && d.fields.push.mapValue && d.fields.push.mapValue.fields;
        if (!push || _fsNum(push.nextAt) != null) continue;
        const dueArr = (push.due && push.due.arrayValue && push.due.arrayValue.values) || [];
        const sentUpTo = _fsNum(push.sentUpTo) || 0;
        let nextAt = null;
        for (const v of dueArr) {
          const f = v.mapValue && v.mapValue.fields; const at = f && _fsNum(f.at);
          if (at != null && at > sentUpTo && (nextAt == null || at < nextAt)) nextAt = at;
        }
        const id = nextAt == null ? '' : d.name.split('/documents/users/')[1];
        if (!id) continue;
        await fetch(base + '/users/' + encodeURIComponent(id) + '?updateMask.fieldPaths=push.nextAt', {
          method: 'PATCH', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
          body: JSON.stringify({ fields: { push: { mapValue: { fields: { nextAt: { integerValue: String(nextAt) } } } } } })
        }).catch(e => console.error('backfill_patch_fail', (e && e.message) || String(e)));
        fixed++;
      }
      pageToken = j.nextPageToken || '';
    } while (pageToken);
    await env.GAMES_DB.prepare("INSERT INTO ops_state(key,value,updated_at) VALUES('push_nextat_backfill',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
      .bind(JSON.stringify({ seen, fixed }), Date.now()).run();
    console.log('backfill_push_nextat', JSON.stringify({ seen, fixed }));
  } catch (e) { console.error('backfill_fail', (e && e.message) || String(e)); }
}
/* Drop `push.nextAt` so this user stops matching the cron's query. Naming the path in the updateMask
   while omitting it from the body is how Firestore REST deletes a field. */
async function clearPushNextAt(base, token, id) {
  return fetch(base + '/users/' + encodeURIComponent(id) + '?updateMask.fieldPaths=push.nextAt', {
    method: 'PATCH', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ fields: { push: { mapValue: { fields: {} } } } })
  }).catch(e => console.error('push_clear_nextat_fail', (e && e.message) || String(e)));
}
async function sendPushReminders(env){
  if(!env.FIREBASE_SERVICE_ACCOUNT) return;
  let sa; try{ sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT); }catch(e){ return; }
  const token = await getAccessToken(sa, 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging');
  const base = 'https://firestore.googleapis.com/v1/projects/' + FS_PROJECT + '/databases/(default)/documents';
  const now = Date.now();
  /* refused = entries held back because the uid is not an owner or caregiver of the household it names.
     Logged, never put in the /api/health summary: that endpoint is public. */
  let sent = 0, userErrors = 0, failed = 0, dropped = 0, refused = 0;
  await backfillPushNextAt(env, base, token);
  // Only the users with something actually due. `push.nextAt` is the earliest unsent fire time,
  // written by the client alongside push.due and kept honest below. Users who have never enabled
  // push have no nextAt at all, so they are not in the index and cost nothing.
  const q = await fsQuery(base, token, 'users', 'push.nextAt', 'LESS_THAN_OR_EQUAL', now, 500);
  let docs = q.docs, queryError = q.error;
  if (!docs) {
    // The query is the OPTIMISATION, not the feature. Push is critical-only (medicine), so if the
    // query fails for any reason we fall back to the old full page rather than silently sending
    // nothing. Expensive, and deliberately loud: the status shows up at /api/health so a degraded
    // cron cannot sit unnoticed the way a missing reminder would.
    docs = await fsPageAll(base, token, 'users');
    if (!docs) { await recordCronRun(env, { due: 0, sent: 0, failed: 0, dropped: 0, userErrors: 0, queryError, fallback: 'failed' }); return; }
  }
  for (const d of docs) {
    try {
      const id = d.name.split('/documents/users/')[1];
      // Needed to address the dose write at households/{hid}/events. The cron query uses no
      // `select`, so the whole user doc is already here and this costs nothing extra. It is the
      // user's own claim (they can write it), so pushGate checks it before anything is sent.
      const hid = _fsStr(d.fields && d.fields.householdId);
      const push = d.fields && d.fields.push && d.fields.push.mapValue && d.fields.push.mapValue.fields;
      const tokensMap = push && push.tokens && push.tokens.mapValue && push.tokens.mapValue.fields;
      const tokens = tokensMap ? Object.keys(tokensMap) : [];
      // Matched the query but cannot be delivered to. Clear nextAt or this doc is re-read on every
      // run forever (96 wasted reads/day each) — the exact failure mode this change exists to remove.
      // Only when nextAt is actually SET: on the fallback path `docs` is every user in the project,
      // and an unguarded clear would PATCH every one of them on every tick.
      // Category consent for the critical lane. Absent means granted: every token minted before
      // categories existed opted in by enabling reminders, and a dose alert is the thing they said
      // yes to. Only an explicit false silences it.
      const allowF = push && push.allow && push.allow.mapValue && push.allow.mapValue.fields;
      const criticalOff = !!(allowF && allowF.critical && allowF.critical.booleanValue === false);
      // A parent who silenced medicine but chose feed, pump or visit reminders still has a queue to
      // serve; pushEntryVerdict then drops her medicine entries one by one. Everyone else who
      // silenced medicine is skipped exactly as before.
      const optedIn = ['feed', 'pump', 'visit'].some(k => allowF && allowF[k] && allowF[k].booleanValue === true);
      if (!push || !(push.enabled && push.enabled.booleanValue) || !tokens.length || (criticalOff && !optedIn)) {
        if (id && _fsNum(push && push.nextAt) != null) await clearPushNextAt(base, token, id);
        continue;
      }
      const dueArr = (push.due && push.due.arrayValue && push.due.arrayValue.values) || [];
      const sentUpTo = _fsNum(push.sentUpTo) || 0;
      /* Plan first, in fire order, then send. The cursor may only pass a message we are DONE with,
         and "done" is two things, never three:
           delivered  - at least one token accepted it
           dropped    - we deliberately chose not to send it (too late to be useful)
         A message we TRIED and failed to deliver is not done. It used to be: maxAt advanced here in
         the planning loop and sentUpTo was PATCHed regardless of what FCM said, so one transient 429
         or 503 (or the network throw caught below) consumed a dose reminder for good and no retry was
         possible, because from the cursor's point of view it had been sent. That is the same shape as
         the fsDeleteAll bug in the purge path: a failure read as "nothing to do".
         NEVER after still holds: a dose reminder carries its dose time, and once that has passed we
         drop it rather than nudge someone toward a dose they should no longer take. The digest (no
         due) is dropped once stale so a long-closed app never bursts. Both are DROPS, which do
         advance the cursor, and both are now counted so they are visible instead of invisible.
         Every rule (category, consent, quiet hours, staleness, the feed/pump skip, one per category
         and baby) lives in pushEntryVerdict / pushPlan, so it is proved by test/push-reminder-cats.test.js. */
      const entries = [];
      for (const v of dueArr) {
        const f = v.mapValue && v.mapValue.fields; if (!f) continue;
        const at = _fsNum(f.at); if (at == null) continue;
        entries.push({ at, cat: _fsStr(f.cat), title: _fsStr(f.title) || 'Cubby', body: _fsStr(f.body), tag: _fsStr(f.tag) || 'cubby',
          // Present only on a pre-dose reminder. The digest names several medicines and has no medId,
          // so it never gets a ticket and never renders a button.
          due: _fsNum(f.due), medId: _fsStr(f.medId), babyId: _fsStr(f.babyId), medName: _fsStr(f.medName),
          dose: _fsStr(f.dose), unit: _fsStr(f.unit), iv: _fsNum(f.iv) || 0, skipIfSince: _fsNum(f.skipIfSince) });
      }
      const qaF = push.quietAllow && push.quietAllow.mapValue && push.quietAllow.mapValue.fields;
      const _bool = (m, k) => (m && m[k] && typeof m[k].booleanValue === 'boolean') ? m[k].booleanValue : undefined;
      const prefs = {
        allow: { critical: _bool(allowF, 'critical'), feed: _bool(allowF, 'feed'), pump: _bool(allowF, 'pump'), visit: _bool(allowF, 'visit') },
        quietAllow: { critical: _bool(qaF, 'critical'), feed: _bool(qaF, 'feed'), pump: _bool(qaF, 'pump'), visit: _bool(qaF, 'visit') },
        quietStart: _fsNum(push.quietStart), quietEnd: _fsNum(push.quietEnd), tz: _fsStr(push.tz)
      };
      const hourNow = _hourIn(prefs.tz, now);
      let gate = null;
      /* The household's events, read only when a feed or pump nudge is actually live this tick, once per
         user, from the earliest moment any of them asks about. Only for a uid the household counts as
         an owner or caregiver: householdId is the user's own claim. Undefined = not read; null = could
         not read (or not theirs), and pushEntryVerdict drops a feed/pump entry on either. */
      let recent;
      const evSince = pushEventsSince(entries, prefs, now, hourNow, id, sentUpTo);
      if (evSince != null) {
        gate = await pushGate(base, token, hid, id);
        recent = null;
        if (gate === 'member') {
          const r = await fsRecentEvents(base, token, hid, evSince);
          if (r.ok) recent = r.docs.map(_fsEventPlain);
        }
      }
      const plan = pushPlan(entries, prefs, now, hourNow, recent, id, sentUpTo);

      let maxAt = sentUpTo, stuck = false;
      for (const msg of plan) {
        if (msg.drop) { dropped++; if (!stuck) maxAt = msg.at; continue; }
        /* Every entry here is about this family (medicines, a baby's feeds, a vaccine visit), so nothing
           goes out until Firestore says this uid is an owner or caregiver of the household its own user
           doc points at. Asked once per user per tick (the events read above may already have asked),
           and only when something is live to send. */
        if (gate == null) gate = await pushGate(base, token, hid, id);
        // Could not tell: send nothing and hold the cursor here, so the next tick asks again.
        if (gate === 'error') { failed++; stuck = true; continue; }
        // Not theirs to hear: refused for good, which moves the cursor like any other drop.
        if (gate !== 'member') { refused++; if (!stuck) maxAt = msg.at; continue; }
        /* One ticket per due dose, not per token: it authorises an ACTION, not a device. Only a medicine
           entry may carry one: a feed, pump or visit entry that names a medId (a modified client) gets
           no ticket, no "Log it" button and no CUBBY_DOSE category. */
        const isCrit = !msg.cat || msg.cat === 'critical';
        const ticket = isCrit && msg.medId ? await mintDoseTicket(sa, {
          u: id, h: hid, m: msg.medId, b: msg.babyId || '', mn: msg.medName || '',
          d: msg.dose || '', n: msg.unit || '', t: msg.due || msg.at, i: msg.iv || 0
        }) : '';
        let anyOk = false;
        for (const tk of tokens) {
          const fcmOk = await fetch('https://fcm.googleapis.com/v1/projects/' + FS_PROJECT + '/messages:send', {
            method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
            body: JSON.stringify({ message: Object.assign({
              token: tk,
              notification: { title: msg.title, body: msg.body },
              // FCM v1 requires every data value to be a string.
              data: Object.assign({ tag: msg.tag }, ticket ? { nonce: ticket, medId: msg.medId, medName: msg.medName || '' } : {}),
              webpush: { fcmOptions: { link: 'https://little-cubby.com/app/' } }
            }, ticket ? {
              /* aps.category is what makes iOS draw the button; the app registers CUBBY_DOSE against
                 it. An install whose binary has never seen that id simply ignores it and renders the
                 notification exactly as before, which is what lets this ship ahead of the app build.
                 collapse-id is the APNs twin of the `tag` the web notification already collapses on,
                 so a retry replaces rather than stacks. */
              apns: { headers: { 'apns-priority': '10', 'apns-collapse-id': msg.tag },
                      payload: { aps: { category: 'CUBBY_DOSE', 'interruption-level': 'time-sensitive' } } }
            } : {}) })
          }).then(r => r.ok).catch(e => { console.error('push_fcm_fail', (e && e.message) || String(e)); return false; });
          if (fcmOk) { anyOk = true; sent++; }
        }
        if (anyOk) { if (!stuck) maxAt = msg.at; }
        // Freeze the cursor at the first undelivered message so the next tick retries from exactly
        // here. Later messages are still attempted (a single bad payload must not block the queue
        // behind it), but they stay behind the cursor and may repeat once; the FCM `tag` collapses a
        // repeat in the OS notification centre rather than stacking a second one.
        else { failed++; stuck = true; }
      }
      // Advance the send cursor and the query key together. nextAt = the earliest fire time still
      // unsent, and it is CLEARED rather than nulled when nothing is left, so the doc drops out of
      // the single-field index entirely instead of merely failing to match (test/push-query.test.js).
      let nextAt = null;
      for (const v of dueArr) {
        const f = v.mapValue && v.mapValue.fields; const at = f && _fsNum(f.at);
        if (at != null && at > maxAt && (nextAt == null || at < nextAt)) nextAt = at;
      }
      if (id && (maxAt > sentUpTo || nextAt !== _fsNum(push.nextAt))) {
        const fields = { sentUpTo: { integerValue: String(maxAt) } };
        if (nextAt != null) fields.nextAt = { integerValue: String(nextAt) };
        await fetch(base + '/users/' + encodeURIComponent(id) + '?updateMask.fieldPaths=push.sentUpTo&updateMask.fieldPaths=push.nextAt', {
          method: 'PATCH', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
          body: JSON.stringify({ fields: { push: { mapValue: { fields } } } })
        }).catch(e => console.error('push_sentupto_fail', (e && e.message) || String(e)));
      }
    } catch (e) { userErrors++; console.error('push_user_fail', (e && e.message) || String(e)); }
  }
  console.log('push_run', JSON.stringify({ due: docs.length, sent, failed, dropped, refused, userErrors, queryError }));
  /* Campaigns run AFTER the critical queue, on the same tick and the same token. Ordering is the
     point: a dose reminder must never wait behind a marketing fan-out. Isolated so a broken campaign
     cannot take the medicine path down with it. */
  try { await sendCampaigns(env, base, token, now); }
  catch (e) { console.error('campaign_cron_fail', (e && e.message) || String(e)); }

  await recordCronRun(env, queryError ? { due: docs.length, sent, failed, dropped, userErrors, queryError, fallback: 'scan' }
                                      : { due: docs.length, sent, failed, dropped, userErrors });
}
/* ---- Account deletion, second half (App Store 5.1.1(v)).
   When the LAST member deletes their account the client cannot erase the household: it would have to
   delete subcollections it is no longer a member of, and Firestore has no recursive delete from a
   browser anyway. So the client flags the doc with `deleteAfter` (+30 days) and this runs on the
   existing 15-minute cron with the service account, which bypasses rules.

   The 30 days is a grace window, not retention — it exists so a mistaken tap is recoverable, and
   privacy/index.html states it. Once it lapses the household goes completely: every subcollection
   first, then the doc itself, so a crash mid-purge can never leave a household doc that looks alive
   but has been gutted. ---- */
/* Every collection directly under a household whose documents have no children of their own.
   memberEmails was missing until the round-4 review (NP-4): each member's sign-in address outlived
   the purge that reported the household erased. ownerLinks (the owner-only copy of each pending
   invite link's token, lane B of the Nov 2026 review) goes the same way. */
const HH_SUBCOLLECTIONS = ['events', 'photos', 'notes', 'memberEmails', 'ownerLinks'];
/* And the two whose documents DO have children: pregnancy/{owner}/photos/{photo} (the journey photo
   bytes) and mhealth/{owner}/cat/{category} (her private health). Both used to survive (NP-4). The
   app never writes the mhealth/{owner} document itself, only its cat children, so a plain listing of
   mhealth is always empty and the purge never found a single record to erase; a pregnancy doc went
   while its photos stayed. fsDeleteNested lists with showMissing, which returns a parent that does
   not exist but has children, and deletes the children before the parent. */
const HH_NESTED = [['pregnancy', 'photos'], ['mhealth', 'cat']];
/* Returns the number deleted, or NULL if anything at all went wrong.
   Null matters: the caller deletes the household doc only after every subcollection is gone. This
   used to return the running count on a failed listing and merely log a failed DELETE, so a 403 or a
   500 read as "0 documents, nothing to do" and the parent was deleted anyway — orphaning every
   remaining child for ever (unreachable, because rules key off membership, but still stored) and
   destroying the retry, since `deleteAfter` went with the parent. On the A6 deletion path those are
   documents someone ASKED to have erased, so a silent partial delete is a privacy failure that
   reports itself as success. A 404 is different and still counts as fine: the collection simply
   never existed. */
async function fsDeleteAll(base, token, path) {
  // Firestore REST has no recursive delete; page the ids and delete them one by one.
  let n = 0, pageToken = '';
  do {
    const url = base + '/' + path + '?pageSize=300&mask.fieldPaths=__name__'
      + (pageToken ? ('&pageToken=' + encodeURIComponent(pageToken)) : '');
    const r = await fetch(url, { headers: { authorization: 'Bearer ' + token } });
    if (!r.ok) {
      if (r.status === 404) return n;
      console.error('purge_list_fail', path, r.status);
      return null;
    }
    const j = await r.json().catch(() => null);
    if (!j) { console.error('purge_list_shape', path); return null; }
    for (const d of (j.documents || [])) {
      const del = await fetch('https://firestore.googleapis.com/v1/' + d.name, {
        method: 'DELETE', headers: { authorization: 'Bearer ' + token }
      });
      if (del.ok) { n++; continue; }
      console.error('purge_del_fail', d.name, del.status);
      return null;
    }
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return n;
}
/* Like fsDeleteAll, for a collection whose documents carry a subcollection (HH_NESTED). Lists with
   showMissing=true, so a parent that was never written (or is already gone) but still has children is
   found; each parent's children go first and the parent after them, so a failure part-way leaves the
   parent, and with it the way back to its children, for the next tick. A missing parent has no
   createTime and nothing to delete. NULL on any failure, the same contract as fsDeleteAll. */
async function fsDeleteNested(base, token, path, child) {
  let n = 0, pageToken = '';
  do {
    const url = base + '/' + path + '?pageSize=300&showMissing=true&mask.fieldPaths=__name__'
      + (pageToken ? ('&pageToken=' + encodeURIComponent(pageToken)) : '');
    const r = await fetch(url, { headers: { authorization: 'Bearer ' + token } });
    if (!r.ok) {
      if (r.status === 404) return n;
      console.error('purge_list_fail', path, r.status);
      return null;
    }
    const j = await r.json().catch(() => null);
    if (!j) { console.error('purge_list_shape', path); return null; }
    for (const d of (j.documents || [])) {
      const rel = String((d && d.name) || '').split('/databases/(default)/documents/')[1];
      if (!rel) { console.error('purge_list_shape', path); return null; }
      const kids = await fsDeleteAll(base, token, rel + '/' + child);
      if (kids === null) return null;
      n += kids;
      if (!d.createTime) continue;
      const del = await fetch('https://firestore.googleapis.com/v1/' + d.name, {
        method: 'DELETE', headers: { authorization: 'Bearer ' + token }
      });
      if (!del.ok) { console.error('purge_del_fail', d.name, del.status); return null; }
      n++;
    }
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return n;
}
/* How many people a members value holds, for the purge's second lock (round-4 review, SB-4). Only an
   empty map, an empty list or no field at all is nobody. Anything else (a list with entries, a string,
   a number, null) is not a shape the app writes, so it counts as people and the family is kept: a lock
   that only understands a map waved an array of members straight through to the purge. */
function purgeMembersCount(v) {
  if (!v) return 0;                       // no members field at all: an old flag, nobody to protect
  if (v.mapValue) return Object.keys(v.mapValue.fields || {}).length;
  if (v.arrayValue) return (v.arrayValue.values || []).length;
  return 1;
}
/* The fields a household keeps while its usage erasure cannot be put on record (ERA-SK-1): what the
   purge query and the account-deleted count read, and nothing a family logged. The shell also carries
   purgeShell: true, which only this purge writes, and only once every child of the household is confirmed
   gone. Its deleteAfter moves PURGE_SHELL_RETRY_MS on each time it is written (RE-SK-4), so while
   cubby-usage keeps refusing, a shell is out of the purge query's range (deleteAfter <= now, oldest first,
   50 at a time) and cannot keep a household that falls due from being found; it comes back an hour later
   to try again. Every field it keeps is read by presence only (pushGate, /api/dose, the admin's deletion
   pending, firestore.rules), so a later deleteAfter changes nothing else. */
const PURGE_SHELL_FIELDS = ['deleteAfter', 'deletionRequestedBy', 'ownerId'];
const PURGE_SHELL_RETRY_MS = 60 * 60000;
/* Every child of one household, the same way for a real household and for a shell's last look: NULL on any
   failure, else the number deleted. */
async function purgeHouseholdChildren(base, token, hid) {
  let n = 0;
  for (const sub of HH_SUBCOLLECTIONS) {
    const k = await fsDeleteAll(base, token, 'households/' + hid + '/' + sub);
    if (k === null) return null;
    n += k;
  }
  // pregnancy/{owner}/photos and mhealth/{owner}/cat: children first, then each parent.
  for (const [sub, child] of HH_NESTED) {
    const k = await fsDeleteNested(base, token, 'households/' + hid + '/' + sub, child);
    if (k === null) return null;
    n += k;
  }
  return n;
}
/* Household shells, written by ONE documents:batchWrite: a family's own as soon as its marker fails, and the
   tick's already-stuck shells together at its end. batchWrite, not commit: each write stands alone, so one
   household written since it was read (its precondition refused) does not hold back the others' shells.
   Never throws: a failed or refused write is logged, and that household is found again on a later tick. */
async function purgeWriteShells(base, token, list) {
  const r = await fetch(base + ':batchWrite', {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ writes: list.map((x) => x.write) })
  }).catch(() => null);
  const j = r && r.ok ? await r.json().catch(() => null) : null;
  list.forEach((x, i) => {
    const st = j && Array.isArray(j.status) ? j.status[i] : null;
    if (!j || (st && st.code)) console.error('purge_shell_fail', x.hid, j ? st.code : (r ? r.status : 'throw'));
  });
  console.log('purge_shells', list.length);
}
async function purgeDeletedHouseholds(env) {
  if (!env.FIREBASE_SERVICE_ACCOUNT) return { households: 0, docs: 0 };
  let sa; try { sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT); } catch (e) { return { households: 0, docs: 0 }; }
  const token = await getAccessToken(sa, 'https://www.googleapis.com/auth/datastore');
  const base = 'https://firestore.googleapis.com/v1/projects/' + FS_PROJECT + '/databases/(default)/documents';
  const now = Date.now();
  let households = 0, docs = 0;
  // Only households whose grace window has actually lapsed. A household that was never flagged has
  // no `deleteAfter` field, so it is absent from the index and is never read. Capped per run because
  // each hit fans out into subcollection deletes; the 15-minute cron picks up the rest.
  {
    // No fallback here on purpose: a 30-day grace window can wait for the next tick, and a full
    // /households scan is the expensive one. A failure is logged and retried, never scanned around.
    const got = (await fsQuery(base, token, 'households', 'deleteAfter', 'LESS_THAN_OR_EQUAL', now, 50, ['deleteAfter', 'ownerId', 'members', 'deletionRequestedBy', 'purgeShell'])).docs;
    if (!got) return { households: 0, docs: 0 };
    const isShell = (d) => !!(d.fields && d.fields.purgeShell && d.fields.purgeShell.booleanValue === true);
    // A family's own data before a shell's last step: both are found here, and a tick has 50 subrequests.
    const found = got.filter((d) => !isShell(d)).concat(got.filter(isShell));
    /* Once cubby-usage refuses one marker, it is not asked again this tick: every household after it that
       needs one is cut down to its shell (or, already a shell, moved on an hour) without a D1 call.
       A family's shell is written as soon as its children are confirmed gone and its marker fails: its own
       write, one subrequest, so nothing later in the tick can keep that family's data in Firestore. Before
       (SK2-1), every shell waited for one write at the end of the tick, and a heavy family after it, whose
       children used up the 50 subrequests, made that write throw: the light family kept its app blob and
       members past its deletion date, tick after tick, until the heavy one's last child was gone.
       Households that were already shells cost nothing else in the loop, so they go together in ONE
       documents:batchWrite at the end, each write with its own precondition and its own answer. So however
       many shells are stuck, a tick spends one D1 call and one Firestore write call on them (RE-SK-4);
       before, each one listed its seven empty subcollections and wrote itself, and five of them used up the
       cron's 50 subrequests. */
    let usageRefusing = false;
    const shells = [];
    for (const d of found) {
      const hid = d.name.split('/documents/households/')[1];
      if (!hid) continue;
      const shell = isShell(d);
      /* Second lock behind the rules. The app flags a household only as its LAST member leaves
         (deleteAccount), so a due household with anyone still in members was flagged by somebody
         exceeding their role. Never purge it. Clear the flag instead, because pushGate and
         /api/dose refuse a flagged household and its medicine reminders would stay dead, and log
         it. The updateTime precondition leaves alone a household that changed since it was read. */
      const people = purgeMembersCount(d.fields && d.fields.members);
      if (people) {
        console.error('purge_refused_members', hid, people);
        if (d.updateTime) {
          /* documents:commit, with the precondition in the JSON body. The query-string form
             (?currentDocument.updateTime=) is read by the emulator as base version 0 and refused,
             the same trap the sign-in code fell into, so the flag was never cleared.
             test/purge-unflag-emulator.test.js drives this against a real Firestore. */
          const un = await fetch(base + ':commit', {
            method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
            body: JSON.stringify({ writes: [{
              update: { name: d.name, fields: {} },
              updateMask: { fieldPaths: ['deleteAfter', 'deletionRequestedBy'] },
              currentDocument: { updateTime: d.updateTime }
            }] })
          }).catch(() => null);
          if (!un || !un.ok) console.error('purge_unflag_fail', hid, un ? un.status : 'throw');
        }
        continue;
      }
      try {
        // Every child must be confirmed gone before the parent goes. Any failure abandons THIS
        // household untouched: `deleteAfter` stays set, so the next tick retries the whole thing.
        // Partial progress is safe to repeat; a deleted parent is not. A shell's children were
        // confirmed gone when it was cut down; they are looked at once more below, before it goes.
        let complete = true;
        const children = async () => { const n = await purgeHouseholdChildren(base, token, hid); if (n === null) complete = false; else docs += n; };
        if (!shell) await children();
        if (!complete) { console.error('purge_hh_incomplete', hid); continue; }
        /* Its usage rows go with it (§10). Once the document is gone this query never finds the household
           again, so the erasure is put on record in cubby-usage FIRST: a pending marker that the erasure
           clears in the same transaction as the last rows, and that usageMaintenance carries on every tick
           until it does (core.mjs erasePending).
           If even the marker cannot be written (D1 refusing: the account's daily write limit, a table not
           made yet), the family's data must still go on time: nothing a parent depends on waits behind
           analytics (ERA-SK-1). So the document is cut down to a shell that holds no family data, only
           what brings this purge back to it (PURGE_SHELL_FIELDS and purgeShell), and an hour later it is
           found again and tries the marker again, until D1 answers.
           Why a shell and not deleting the document anyway: no later sweep would erase this household's
           rows. The weekly orphan sweep erases by uid, only for accounts Auth no longer has, so it misses
           the rows of a caregiver who left earlier and kept her account, and the household's nudges.
           A shell replaces the whole document (no updateMask), with the updateTime precondition in the
           write, so a household written since it was read is left alone for the next tick
           (test/feedback-purge-emulator.test.js proves both against a real Firestore). */
        if (env.USAGE_DB) {
          let marked = !usageRefusing;
          if (marked) {
            try { await usageMarkHidErase(env.USAGE_DB, hid, now); }
            catch (e) { marked = false; usageRefusing = true; console.error('purge_usage_mark_fail'); }
          }
          if (!marked) {
            const fields = {};
            for (const k of PURGE_SHELL_FIELDS) if (d.fields && d.fields[k]) fields[k] = d.fields[k];
            fields.deleteAfter = { integerValue: String(now + PURGE_SHELL_RETRY_MS) };
            fields.purgeShell = { booleanValue: true };
            const cut = { hid, write: { update: { name: d.name, fields }, currentDocument: d.updateTime ? { updateTime: d.updateTime } : { exists: true } } };
            if (shell) shells.push(cut);
            else await purgeWriteShells(base, token, [cut]);
            continue;
          }
        }
        if (shell) await children();
        if (!complete) { console.error('purge_hh_incomplete', hid); continue; }
        // The household doc LAST, so an interrupted run retries rather than orphaning subcollections.
        const delHh = await fetch(base + '/households/' + hid, { method: 'DELETE', headers: { authorization: 'Bearer ' + token } });
        if (delHh.ok) {
          households++; docs++;
          /* After the document is gone: its first erasure step, which clears it from the membership cache
             first, so no later row is stamped with it. What one step cannot finish, or a failure, stays
             under the marker, and usageMaintenance (later in this same cron run, then every tick) carries
             it on. */
          if (env.USAGE_DB) { try { await usageEraseHid(env.USAGE_DB, hid, now, usageDeleteBudget(env)); } catch (e) { console.error('purge_usage_hid_fail'); } }
          const internal = String(env.INTERNAL_UIDS || '').split(',').map((x) => x.trim());
          const owner = d.fields && d.fields.ownerId && d.fields.ownerId.stringValue;
          if (!owner || internal.indexOf(owner) < 0) await countAccountDeleted(env);
        } else console.error('purge_hh_del_fail', hid, delHh.status);
      } catch (e) { console.error('purge_hh_fail', hid, (e && e.message) || String(e)); }
    }
    if (shells.length) await purgeWriteShells(base, token, shells);
  }
  if (households) console.log('purge_run', JSON.stringify({ households, docs }));
  return { households, docs };
}
// Test hook, same pattern as __dose: lets test/purge-guard.test.js drive the real purge.
export const __purge = { purgeDeletedHouseholds: (env) => purgeDeletedHouseholds(env) };

// Operational heartbeat for the push cron: persist last-run summary in the Worker's own D1 (cubby-games),
// read by GET /api/health so a silently-dead cron is detectable. Holds counts + a timestamp only, never
// any family / Firestore data.
async function recordCronRun(env, summary, nowMs) {
  if (!env.GAMES_DB) return;
  const now = nowMs || Date.now();
  try {
    await env.GAMES_DB.prepare("CREATE TABLE IF NOT EXISTS ops_state (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)").run();
    await env.GAMES_DB.prepare("INSERT INTO ops_state(key,value,updated_at) VALUES('push_last_run',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
      .bind(JSON.stringify(summary || {}), now).run();
    /* The day's tally, for the admin dashboard's "Reminders sending" check (admin spec §6.1): reminders
       sent and failed since UTC midnight, added in one statement so two runs cannot lose a count. Kept in
       ops_state for the admin to read; deliberately NOT added to the public /api/health. */
    const day = new Date(now).toISOString().slice(0, 10);
    const sent = Math.max(0, Number(summary && summary.sent) || 0), failed = Math.max(0, Number(summary && summary.failed) || 0);
    await env.GAMES_DB.prepare("INSERT INTO ops_state(key,value,updated_at) VALUES('push_daily', json_object('day', ?1, 'sent', ?2, 'failed', ?3), ?4) "
      + "ON CONFLICT(key) DO UPDATE SET value = CASE WHEN json_extract(ops_state.value, '$.day') = ?1 "
      + "THEN json_object('day', ?1, 'sent', json_extract(ops_state.value, '$.sent') + ?2, 'failed', json_extract(ops_state.value, '$.failed') + ?3) "
      + "ELSE excluded.value END, updated_at = excluded.updated_at")
      .bind(day, sent, failed, now).run();
  } catch (e) { console.error('ops_state_write_fail', (e && e.message) || String(e)); }
}
// Test hook, same pattern as __purge: lets test/push-daily.test.js drive the real cron record.
export const __ops = { recordCronRun: (env, summary, nowMs) => recordCronRun(env, summary, nowMs) };

// Deletes the D1 rows tied to one Firebase uid. Firestore rules cannot see D1, so without this a
// deleted account would leave its guessing-game hubs (and every guest's nickname and guess) behind.
async function purgeAccountData(request, env) {
  let body; try { body = await request.json(); } catch (e) { return json({ error: 'bad_request' }, 400); }
  let auth; try { auth = await verifyFirebaseToken((body && body.idToken) || ''); }
  catch (e) { return json({ error: 'unauthorized' }, 401); }
  if (!auth || !auth.uid) return json({ error: 'unauthorized' }, 401);
  /* Hubs, usage rows and feedback notes go with the account (spec §10). Each part runs whatever the
     others do: the app ignores this answer (best-effort), the weekly orphan sweep backstops the usage
     rows, and a failure is logged by code and answered 500 so it is visible, never silently "ok".
     The usage rows go in bounded steps (core.mjs eraseUid, ERASE-CHUNK). Whenever she has any row, her
     erasure is put on record first (a pending marker, held for as long as any isolate may remember her
     household), then the first step runs here: at most 1,000 rows, her membership row first, from what
     today's delete allowance lets erasures take (at least their floor, 275 rows at the shipped cap,
     backlog or not, unless the day's erasures have used it). That is everything of a person who used
     Cubby a few times; an active parent's rows (about 10,000) take about ten steps, and the cron's next
     ticks take the rest. That is an ok: the erasure is on record and nothing links her to a household.
     SUBREQUESTS. Workers Free allows 50 per invocation and D1 calls count, so the order and the shape
     are fixed: the hubs first, in one D1 batch (the guests' guesses are the part nobody else can
     delete); the usage rows' first step (at most four D1 calls and nine statements: the count, the day's
     counter, the marker and one batch of at most six deletes, and one call more when that batch fails);
     feedback last, one query and one documents:commit per 500 notes, in a bounded number of rounds.
     test/feedback-purge-emulator.test.js counts every call, each D1 statement included, against a real
     Firestore with 0, 40, 500, 1,100 and 4,001 notes and with more usage rows than one step takes, and
     holds the total at 50 or under. */
  let failed = false, hubs = 0;
  if (env.GAMES_DB) {
    try { hubs = await purgeHubsOf(env, auth.uid); }
    catch (e) { failed = true; console.error('purge_account_fail', (e && e.message) || String(e)); }
  }
  if (env.USAGE_DB) { try { await usageEraseUid(env.USAGE_DB, auth.uid, Date.now(), usageDeleteBudget(env)); } catch (e) { failed = true; console.error('purge_usage_fail'); } }
  try { await deleteFeedbackOf(env, auth.uid); } catch (e) { failed = true; console.error('purge_feedback_fail'); }
  return failed ? json({ error: 'db_error' }, 500) : json({ ok: true, hubs });
}

/* Every hub this uid owns, with its games and every guest's guess: children first, then the hub row, in
   ONE batch (one transaction, one subrequest) however many hubs she has. A fresh D1 has no hub tables
   until someone hosts, and a failed batch changes nothing, so on any error the tables are made and the
   batch runs once more; a second failure throws. Returns how many hubs went. */
async function purgeHubsOf(env, uid) {
  const db = env.GAMES_DB;
  const run = () => db.batch([
    db.prepare('DELETE FROM hub_guesses WHERE hub_code IN (SELECT code FROM hubs WHERE owner_uid = ?)').bind(uid),
    db.prepare('DELETE FROM hub_games WHERE hub_code IN (SELECT code FROM hubs WHERE owner_uid = ?)').bind(uid),
    db.prepare('DELETE FROM hubs WHERE owner_uid = ?').bind(uid),
  ]);
  let res;
  try { res = await run(); }
  catch (e) { await ensureHubSchema(env); res = await run(); }
  const last = res && res[2];
  return (last && last.meta && last.meta.changes) || 0;
}

// ---- Boy-or-girl guessing game (hosted, guests need no account). ISOLATED in cubby-games D1. ----
function gameCode(n) {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789'; const arr = new Uint8Array(n); crypto.getRandomValues(arr);
  let s = ''; for (let i = 0; i < n; i++) s += a[arr[i] % a.length]; return s;
}
async function gameState(code, env) {
  const g = await env.GAMES_DB.prepare('SELECT title,result,status FROM games WHERE code=?').bind(code).first();
  if (!g) return json({ error: 'not_found' }, 404);
  const rows = ((await env.GAMES_DB.prepare('SELECT nickname,guess,note FROM guesses WHERE code=? ORDER BY created_at LIMIT 300').bind(code).all()).results) || [];
  const tally = { F: rows.filter(r => r.guess === 'F').length, M: rows.filter(r => r.guess === 'M').length };
  return json({ title: g.title, status: g.status, result: g.result || '', tally, guesses: rows });
}
async function ensureGamesSchema(env) {
  // Idempotent: lets a freshly-created (empty) cubby-games D1 work without a manual schema step.
  await env.GAMES_DB.prepare("CREATE TABLE IF NOT EXISTS games (code TEXT PRIMARY KEY, title TEXT, host_key TEXT, result TEXT DEFAULT '', status TEXT DEFAULT 'open', created_at INTEGER)").run();
  await env.GAMES_DB.prepare("CREATE TABLE IF NOT EXISTS guesses (id TEXT PRIMARY KEY, code TEXT, nickname TEXT, guess TEXT, note TEXT, created_at INTEGER)").run();
  await env.GAMES_DB.prepare("CREATE INDEX IF NOT EXISTS idx_guesses_code ON guesses(code)").run();
}
async function gameRateLimited(request, env, bucket) {
  return rateLimited(env.GAMES_RATE_LIMITER || env.SIGNIN_RATE_LIMITER, bucket + ':' + clientIpKey(request), 'game_' + bucket);
}
/* Our own pages are the only legitimate callers of the anonymous game WRITES: the guest page is
   /g/<code> on this origin, and the host's reveal comes from the app (the native wrapper loads it from
   this origin too). So a write must carry an Origin, or failing that a Referer, naming this host. A
   browser always sends Origin on a POST, so this costs a guest nothing and a script one header; what
   it buys is that a page somewhere else cannot drive these routes from its visitors' browsers.
   Reads are left open: a same-origin GET carries no Origin, and a read writes nothing. */
function sameOriginWrite(request) {
  const host = new URL(request.url).host;
  const origin = request.headers.get('Origin'), referer = request.headers.get('Referer');
  try {
    if (origin) return new URL(origin).host === host;
    if (referer) return new URL(referer).host === host;
  } catch (e) { return false; }
  return false;
}
/* A DAY CEILING on every anonymous game and hub write (round-4 review, SB-1/NP-8), recordStep's
   pattern: one atomic statement raises the day's total only while it is under GAMES_DAILY_CAP
   (default 5000), RETURNING gives no row once it is not, and the isolate then remembers the full day
   so a flood past the cap costs D1 nothing at all. The per-IP limiter multiplies by the number of
   addresses, and this D1 also holds account-deletion cleanup, the funnel and the cron heartbeat. A
   refused write is a 429, which the guest page already shows as "one moment". A D1 error here is
   thrown into the route's own try, which answers 500; it never escapes the handler. */
const gamesTotalReadyDbs = new WeakSet();
let gamesFullDay = '';
/* Checked first in every anonymous write, before any read, so a flood past the ceiling costs D1 nothing. */
function gamesDayFull() { return gamesFullDay === new Date().toISOString().slice(0, 10); }
async function gamesDaySlot(env) {
  const day = new Date().toISOString().slice(0, 10);
  if (gamesFullDay === day) return false;
  const capRaw = parseInt(env.GAMES_DAILY_CAP, 10);
  const cap = Number.isFinite(capRaw) && capRaw >= 0 ? capRaw : 5000;
  if (cap < 1) return false;
  const db = env.GAMES_DB;
  if (!gamesTotalReadyDbs.has(db)) {
    await db.prepare('CREATE TABLE IF NOT EXISTS games_writes_total (day TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)').run();
    gamesTotalReadyDbs.add(db);
  }
  const slot = await db.prepare('INSERT INTO games_writes_total (day, n) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET n = n + 1 WHERE n < ? RETURNING n')
    .bind(day, cap).first();
  if (!slot) { gamesFullDay = day; console.log('games_cap_reached', day, cap); return false; }
  return true;
}
async function gameRoute(request, env, url) {
  if (!env.GAMES_DB) return json({ error: 'server_config' }, 500);   // dormant until the D1 is provisioned
  try {
  const parts = url.pathname.split('/').filter(Boolean); // ['api','game',code?,action?]
  const method = request.method;
  if (method === 'POST' && !sameOriginWrite(request)) return json({ error: 'forbidden' }, 403);
  if (parts.length === 3 && parts[2] === 'create' && method === 'POST') {
    if (gamesDayFull() || await gameRateLimited(request, env, 'gcreate')) return json({ error: 'rate_limited' }, 429);
    /* Signed in only. The app has made hubs (/api/hub/create) since June 2026 and never calls this one; left
       open, it was the one route where a stranger could create something of their own. */
    try { await verifyFirebaseToken(bearer(request)); } catch (e) { return json({ error: 'unauthorized' }, 401); }
    await ensureGamesSchema(env);
    const b = await request.json().catch(() => ({}));
    const title = (b.title || 'Our baby').toString().trim().slice(0, 40) || 'Our baby';
    const code = gameCode(8), hostKey = gameCode(20), at = Date.now();
    if (!(await gamesDaySlot(env))) return json({ error: 'rate_limited' }, 429);
    await env.GAMES_DB.prepare('INSERT INTO games(code,title,host_key,result,status,created_at) VALUES(?,?,?,?,?,?)').bind(code, title, hostKey, '', 'open', at).run();
    return json({ code, hostKey, title });
  }
  const code = parts[2];
  if (!code || !/^[a-z0-9]{4,16}$/.test(code)) return json({ error: 'bad_code' }, 400);
  const action = parts[3];
  if (action === 'guess' && method === 'POST') {
    if (gamesDayFull()) return json({ error: 'rate_limited' }, 429);
    if (await rateLimited(env.GAMES_RATE_LIMITER || env.SIGNIN_RATE_LIMITER, 'game:' + clientIpKey(request), 'game_guess')) return json({ error: 'rate_limited' }, 429);
    const g = await env.GAMES_DB.prepare('SELECT status FROM games WHERE code=?').bind(code).first();
    if (!g) return json({ error: 'not_found' }, 404);
    if (g.status !== 'open') return json({ error: 'closed' }, 409);
    const b = await request.json().catch(() => ({}));
    const nickname = (b.nickname || '').toString().trim().slice(0, 30);
    const guess = (b.guess || '').toString();
    const note = (b.note || '').toString().trim().slice(0, 80);
    if (!nickname || (guess !== 'F' && guess !== 'M')) return json({ error: 'bad_input' }, 400);
    const c = await env.GAMES_DB.prepare('SELECT COUNT(*) n FROM guesses WHERE code=?').bind(code).first();
    if (c && c.n >= 300) return json({ error: 'full' }, 409);
    if (!(await gamesDaySlot(env))) return json({ error: 'rate_limited' }, 429);
    await env.GAMES_DB.prepare('INSERT INTO guesses(id,code,nickname,guess,note,created_at) VALUES(?,?,?,?,?,?)').bind(gameCode(12), code, nickname, guess, note, Date.now()).run();
    return await gameState(code, env);
  }
  if (action === 'reveal' && method === 'POST') {
    // Rate-limited like every other game route; it had no limit at all (round-4 review, SB-1).
    /* But NOT under the day ceiling. The reveal is the host's own act, proven by her hostKey, one write
       per game, and games themselves are counted at create. Under the shared ceiling, a flood of
       anonymous guesses could switch off every family's reveal for the rest of the UTC day, and the
       app fires its reveal once and never retries (round-5 review NF-games-cap). */
    if (await gameRateLimited(request, env, 'greveal')) return json({ error: 'rate_limited' }, 429);
    const b = await request.json().catch(() => ({}));
    const g = await env.GAMES_DB.prepare('SELECT host_key FROM games WHERE code=?').bind(code).first();
    if (!g) return json({ error: 'not_found' }, 404);
    if (!b.hostKey || b.hostKey !== g.host_key) return json({ error: 'forbidden' }, 403);
    const result = (b.result || '').toString();
    if (['F', 'M', 'MF', 'FF', 'MM', ''].indexOf(result) < 0) return json({ error: 'bad_result' }, 400);
    await env.GAMES_DB.prepare('UPDATE games SET result=?, status=? WHERE code=?').bind(result, result ? 'revealed' : 'open', code).run();
    return await gameState(code, env);
  }
  if (!action && method === 'GET') {
    if (await gameRateLimited(request, env, 'gget')) return json({ error: 'rate_limited' }, 429);
    /* AWAITED inside the try. A bare `return gameState(...)` hands back the promise, so a D1 error
       (a fresh database with no games table, say) rejected outside this try/catch and escaped the
       handler as an uncaught exception (round-4 review, NP-11). */
    return await gameState(code, env);
  }
  return json({ error: 'not_found' }, 404);
  } catch (e) {
    console.error('games_db_error', (e && e.message) || String(e));
    return json({ error: 'db_error' }, 500);
  }
}

/* ---- Games Hub (Phase 1): one shareable space per pregnancy hosting several guest games.
   Guests still need NO account (join + guess are open + rate-limited). Ownership of a hub is
   proven by the host's Firebase identity — create + reveal require a verified Firebase ID token,
   so no secret key is ever synced to Firestore. ISOLATED in the cubby-games D1 alongside the
   legacy single-game tables, which are left untouched so old /g/<gameCode> links keep working. ---- */

function bearer(request) {
  const h = request.headers.get('authorization') || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : '';
}
function _b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s); const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
function _b64urlToStr(s) { return new TextDecoder().decode(_b64urlToBytes(s)); }

// Google's public signing keys (JWK), cached in-isolate per the response's max-age.
let _fbJwk = { keys: null, exp: 0 };
async function getFirebaseJWKs() {
  const now = Date.now();
  if (_fbJwk.keys && now < _fbJwk.exp) return _fbJwk.keys;
  const r = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  if (!r.ok) throw new Error('jwk_fetch_' + r.status);
  const j = await r.json();
  const cc = r.headers.get('cache-control') || '';
  const m = cc.match(/max-age=(\d+)/);
  const ttl = m ? parseInt(m[1], 10) * 1000 : 3600000;
  const map = {};
  (j.keys || []).forEach(k => { if (k.kid) map[k.kid] = k; });
  _fbJwk = { keys: map, exp: now + ttl };
  return map;
}
// Verify a Firebase ID token (RS256) the manual way: signature against Google's JWK, then the
// standard exp/iat/aud/iss/sub claims for our project. Returns { uid, email } or throws.
/* ---- The dose ticket -------------------------------------------------------------------------
   A capability, not a credential. It rides inside the push payload, and tapping "Log it" sends it
   straight back to /api/dose. That shape exists because the device has NO identity to offer: the
   wrapper sets skipNativeAuth (capacitor.config.json), deliberately, so the JS SDK stays the single
   source of truth and Auth.auth().currentUser is nil on the Swift side. FirebaseFirestore is not
   linked either. So neither "write as the user from Swift" nor "send me your ID token" is available,
   and the only remaining honest option is for the server to state, in advance and under its own
   signature, exactly one thing it is willing to do.

   What it grants is deliberately tiny: log ONE named dose, for ONE medicine, for ONE baby, at ONE
   due time, idempotently. The request body carries nothing else, so a stolen ticket cannot be edited
   into a different write. It expires 6h after the dose.

   No new secret. The key is derived from the service-account private key we already hold, with a
   domain-separation string. The push-cron-403 lesson was that a MISSING secret killed delivery
   silently for months; an eighth required binding would be an eighth way to fail that way. */
const DOSE_TICKET_INFO = 'cubby-dose-ticket-v1';
async function doseTicketKey(sa) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(sa.private_key || '')),
    { name: 'HKDF' }, false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(DOSE_TICKET_INFO) }, base, 256);
  return crypto.subtle.importKey('raw', bits, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
function _b64urlFromBytes(b) {
  let s = ''; const a = new Uint8Array(b); for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return btoa(s).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
async function mintDoseTicket(sa, claims) {
  try {
    const body = _b64urlFromBytes(new TextEncoder().encode(JSON.stringify(
      Object.assign({}, claims, { x: (Number(claims.t) || Date.now()) + 6 * 3600000 }))));
    const key = await doseTicketKey(sa);
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('v1.' + body));
    return 'v1.' + body + '.' + _b64urlFromBytes(sig);
  } catch (e) { console.error('dose_ticket_mint_fail', (e && e.message) || String(e)); return ''; }
}
async function readDoseTicket(sa, t) {
  if (typeof t !== 'string' || t.length > 2048) return null;
  const p = t.split('.');
  if (p.length !== 3 || p[0] !== 'v1') return null;
  /* Garbage is a refusal like any other, never a throw (round-4 review, NP-11): atob() throws on a
     character outside base64, and that used to escape the route as an uncaught exception instead of
     the one 401 the route promises for every refusal. */
  let okSig = false;
  try {
    const key = await doseTicketKey(sa);
    // verify() is constant time, unlike comparing the two base64 strings ourselves.
    okSig = await crypto.subtle.verify('HMAC', key, _b64urlToBytes(p[2]), new TextEncoder().encode('v1.' + p[1]));
  } catch (e) { return null; }
  if (!okSig) return null;
  let c; try { c = JSON.parse(_b64urlToStr(p[1])); } catch (e) { return null; }
  if (!c || typeof c !== 'object') return null;
  if (!(Number(c.x) > Date.now())) return null;                       // expired
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(c.u || ''))) return null;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(c.h || ''))) return null;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(c.m || ''))) return null;
  return c;
}
/* The cron and the minter, exported for test/dose-membership.test.js only. Workers ignore named
   exports; the redeem half is driven through the real fetch handler. */
export const __dose = { sendPushReminders: (env) => sendPushReminders(env), mintDoseTicket };

async function verifyFirebaseToken(idToken) {
  if (!idToken || typeof idToken !== 'string') throw new Error('no_token');
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('bad_token');
  const header = JSON.parse(_b64urlToStr(parts[0]));
  if (header.alg !== 'RS256' || !header.kid) throw new Error('bad_alg');
  const jwks = await getFirebaseJWKs();
  const jwk = jwks[header.kid];
  if (!jwk) throw new Error('unknown_kid');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const data = new TextEncoder().encode(parts[0] + '.' + parts[1]);
  const ok = await crypto.subtle.verify({ name: 'RSASSA-PKCS1-v1_5' }, key, _b64urlToBytes(parts[2]), data);
  if (!ok) throw new Error('bad_sig');
  const p = JSON.parse(_b64urlToStr(parts[1]));
  const now = Math.floor(Date.now() / 1000), skew = 60;
  if (p.exp == null || p.exp + skew < now) throw new Error('expired');
  if (p.iat == null || p.iat - skew > now) throw new Error('future_iat');
  if (p.aud !== FS_PROJECT) throw new Error('bad_aud');
  if (p.iss !== 'https://securetoken.google.com/' + FS_PROJECT) throw new Error('bad_iss');
  if (!p.sub) throw new Error('no_sub');
  return { uid: p.sub, email: p.email || '' };
}

async function ensureHubSchema(env) {
  await env.GAMES_DB.prepare("CREATE TABLE IF NOT EXISTS hubs (code TEXT PRIMARY KEY, owner_uid TEXT, title TEXT, created_at INTEGER)").run();
  await env.GAMES_DB.prepare("CREATE TABLE IF NOT EXISTS hub_games (id TEXT PRIMARY KEY, hub_code TEXT, type TEXT, prompt TEXT, status TEXT DEFAULT 'open', result TEXT DEFAULT '', created_at INTEGER)").run();
  await env.GAMES_DB.prepare("CREATE TABLE IF NOT EXISTS hub_guesses (id TEXT PRIMARY KEY, game_id TEXT, hub_code TEXT, nickname TEXT, guess TEXT, note TEXT, relation TEXT, created_at INTEGER)").run();
  try { await env.GAMES_DB.prepare("ALTER TABLE hub_guesses ADD COLUMN relation TEXT").run(); } catch (e) {} // add 'relation' to tables created before it existed
  await env.GAMES_DB.prepare("CREATE INDEX IF NOT EXISTS idx_hubgames_hub ON hub_games(hub_code)").run();
  await env.GAMES_DB.prepare("CREATE INDEX IF NOT EXISTS idx_hubguesses_game ON hub_guesses(game_id)").run();
}

function _ddNum(v, max) { const n = Number(v); if (!isFinite(n) || n < 0 || n > max) return null; return Math.round(n); }
function _ddObj(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const date = (raw.date || '').toString();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const o = { date };
  if (raw.weightG != null) { const w = _ddNum(raw.weightG, 8000); if (w != null) o.weightG = w; }
  if (raw.lengthCm != null) { const l = _ddNum(raw.lengthCm, 80); if (l != null) o.lengthCm = l; }
  if (raw.timeOfDay != null) { const t = raw.timeOfDay.toString().trim().slice(0, 20); if (t) o.timeOfDay = t; }
  return o;
}
// A guess/result is shaped by its game type. 'sex' -> 'F'/'M' (guess) or 'F'/'M'/'MF'/'FF'/'MM'/''
// (result); 'duedate' -> a JSON string {date, weightG?, lengthCm?, timeOfDay?}. null = invalid.
function normalizeGuess(type, raw) {
  if (type === 'sex') { const g = (raw || '').toString(); return (g === 'F' || g === 'M') ? g : null; }
  if (type === 'duedate') { const o = _ddObj(raw); return o ? JSON.stringify(o) : null; }
  return null;
}
function normalizeResult(type, raw) {
  if (type === 'sex') { const r = (raw || '').toString(); return (['F', 'M', 'MF', 'FF', 'MM', ''].indexOf(r) >= 0) ? r : null; }
  if (type === 'duedate') { if (raw === '' || raw == null) return ''; const o = _ddObj(raw); return o ? JSON.stringify(o) : null; }
  return null;
}

async function hubState(code, env) {
  let hub;
  try { hub = await env.GAMES_DB.prepare('SELECT title FROM hubs WHERE code=?').bind(code).first(); }
  catch (e) { await ensureHubSchema(env); hub = await env.GAMES_DB.prepare('SELECT title FROM hubs WHERE code=?').bind(code).first(); } // self-heal on a fresh D1
  if (!hub) return json({ error: 'not_found' }, 404);
  const games = ((await env.GAMES_DB.prepare('SELECT id,type,prompt,status,result FROM hub_games WHERE hub_code=? ORDER BY created_at').bind(code).all()).results) || [];
  const out = [];
  for (const g of games) {
    const rows = ((await env.GAMES_DB.prepare('SELECT nickname,guess,note,relation FROM hub_guesses WHERE game_id=? ORDER BY created_at LIMIT 300').bind(g.id).all()).results) || [];
    out.push({ id: g.id, type: g.type, prompt: g.prompt || '', status: g.status, result: g.result || '', count: rows.length, guesses: rows });
  }
  // owner_uid is intentionally NOT returned: guests must never see who owns the hub.
  return json({ title: hub.title, games: out });
}

async function hubRoute(request, env, url) {
  if (!env.GAMES_DB) return json({ error: 'server_config' }, 500);   // dormant until the D1 is provisioned
  try {
    const parts = url.pathname.split('/').filter(Boolean); // ['api','hub',code?,...]
    const method = request.method;

    // POST /api/hub/create  (auth) -> create a hub with its default games
    if (parts.length === 3 && parts[2] === 'create' && method === 'POST') {
      if (await gameRateLimited(request, env, 'hcreate')) return json({ error: 'rate_limited' }, 429);
      let auth; try { auth = await verifyFirebaseToken(bearer(request)); } catch (e) { console.error('hub_auth_fail', (e && e.message) || String(e)); return json({ error: 'unauthorized' }, 401); }
      await ensureHubSchema(env);
      const b = await request.json().catch(() => ({}));
      const title = (b.title || 'Our baby').toString().trim().slice(0, 40) || 'Our baby';
      const reqGames = Array.isArray(b.games) && b.games.length ? b.games.slice(0, 6) : [{ type: 'sex' }, { type: 'duedate' }];
      const code = gameCode(8), at = Date.now();
      await env.GAMES_DB.prepare('INSERT INTO hubs(code,owner_uid,title,created_at) VALUES(?,?,?,?)').bind(code, auth.uid, title, at).run();
      const created = [];
      for (const g of reqGames) {
        const type = (g && g.type === 'duedate') ? 'duedate' : 'sex';
        const prompt = (g && g.prompt ? g.prompt : '').toString().slice(0, 120);
        const gid = gameCode(10);
        await env.GAMES_DB.prepare('INSERT INTO hub_games(id,hub_code,type,prompt,status,result,created_at) VALUES(?,?,?,?,?,?,?)').bind(gid, code, type, prompt, 'open', '', at).run();
        created.push({ id: gid, type });
      }
      return json({ hubCode: code, title, games: created });
    }

    const code = parts[2];
    if (!code || !/^[a-z0-9]{4,16}$/.test(code)) return json({ error: 'bad_code' }, 400);

    // GET /api/hub/:code -> public hub state
    if (parts.length === 3 && method === 'GET') {
      if (await gameRateLimited(request, env, 'hget')) return json({ error: 'rate_limited' }, 429);
      return await hubState(code, env);
    }

    // POST /api/hub/:code/guess -> a guest submits a guess (open, no account)
    if (parts.length === 4 && parts[3] === 'guess' && method === 'POST') {
      // Anonymous, and only ever sent by the guest page on this origin (sameOriginWrite).
      if (!sameOriginWrite(request)) return json({ error: 'forbidden' }, 403);
      if (gamesDayFull() || await gameRateLimited(request, env, 'hguess')) return json({ error: 'rate_limited' }, 429);
      const b = await request.json().catch(() => ({}));
      const gameId = (b.gameId || '').toString();
      const nickname = (b.nickname || '').toString().trim().slice(0, 30);
      if (!nickname) return json({ error: 'bad_input' }, 400);
      const g = await env.GAMES_DB.prepare('SELECT id,type,status FROM hub_games WHERE id=? AND hub_code=?').bind(gameId, code).first();
      if (!g) return json({ error: 'not_found' }, 404);
      if (g.status !== 'open') return json({ error: 'closed' }, 409);
      const guess = normalizeGuess(g.type, b.guess);
      if (guess == null) return json({ error: 'bad_input' }, 400);
      const note = (b.note || '').toString().trim().slice(0, 80);
      const relation = (b.relation || '').toString().trim().slice(0, 24);
      const c = await env.GAMES_DB.prepare('SELECT COUNT(*) n FROM hub_guesses WHERE game_id=?').bind(gameId).first();
      if (c && c.n >= 300) return json({ error: 'full' }, 409);
      if (!(await gamesDaySlot(env))) return json({ error: 'rate_limited' }, 429);
      await env.GAMES_DB.prepare('INSERT INTO hub_guesses(id,game_id,hub_code,nickname,guess,note,relation,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(gameCode(12), gameId, code, nickname, guess, note, relation, Date.now()).run();
      return await hubState(code, env);
    }

    // POST /api/hub/:code/game/:id/reveal  (auth, owner only)
    if (parts.length === 6 && parts[3] === 'game' && parts[5] === 'reveal' && method === 'POST') {
      if (await gameRateLimited(request, env, 'hreveal')) return json({ error: 'rate_limited' }, 429);
      let auth; try { auth = await verifyFirebaseToken(bearer(request)); } catch (e) { console.error('hub_auth_fail', (e && e.message) || String(e)); return json({ error: 'unauthorized' }, 401); }
      const hub = await env.GAMES_DB.prepare('SELECT owner_uid FROM hubs WHERE code=?').bind(code).first();
      if (!hub) return json({ error: 'not_found' }, 404);
      if (hub.owner_uid !== auth.uid) return json({ error: 'forbidden' }, 403);
      const gameId = parts[4];
      const g = await env.GAMES_DB.prepare('SELECT type FROM hub_games WHERE id=? AND hub_code=?').bind(gameId, code).first();
      if (!g) return json({ error: 'not_found' }, 404);
      const b = await request.json().catch(() => ({}));
      const result = normalizeResult(g.type, b.result);
      if (result == null) return json({ error: 'bad_result' }, 400);
      await env.GAMES_DB.prepare('UPDATE hub_games SET result=?, status=? WHERE id=? AND hub_code=?').bind(result, result ? 'revealed' : 'open', gameId, code).run();
      return await hubState(code, env);
    }

    // POST /api/hub/:code/close  (auth, owner only) -> retire the hub on a pregnancy loss/end or data delete
    if (parts.length === 4 && parts[3] === 'close' && method === 'POST') {
      if (await gameRateLimited(request, env, 'hclose')) return json({ error: 'rate_limited' }, 429);
      let auth; try { auth = await verifyFirebaseToken(bearer(request)); } catch (e) { console.error('hub_auth_fail', (e && e.message) || String(e)); return json({ error: 'unauthorized' }, 401); }
      const hub = await env.GAMES_DB.prepare('SELECT owner_uid FROM hubs WHERE code=?').bind(code).first();
      if (!hub) return json({ ok: true });   // already gone
      if (hub.owner_uid !== auth.uid) return json({ error: 'forbidden' }, 403);
      await env.GAMES_DB.prepare('DELETE FROM hub_guesses WHERE hub_code=?').bind(code).run();
      await env.GAMES_DB.prepare('DELETE FROM hub_games WHERE hub_code=?').bind(code).run();
      await env.GAMES_DB.prepare('DELETE FROM hubs WHERE code=?').bind(code).run();
      return json({ ok: true });
    }

    return json({ error: 'not_found' }, 404);
  } catch (e) {
    console.error('games_db_error', (e && e.message) || String(e));
    return json({ error: 'db_error' }, 500);
  }
}


/* ---- The funnel: a daily snapshot, an anonymous step counter, a Monday digest ------------------

   The plan is .telemetry/tracking-plan.yaml. The derivation is workers/funnel/core.mjs, which
   tools/funnel_report.js also calls, so the Monday mail and the founder's laptop cannot disagree.

   STORED IN D1, NOT FIRESTORE, AND THAT IS THE MOST IMPORTANT DECISION HERE. Firestore on this project
   is the free tier: 50,000 reads and 20,000 writes a day for the WHOLE product. POST /api/step is
   unauthenticated, so anyone can call it in a loop; if each call wrote to Firestore, a flood could burn
   the write quota and stop real families saving a feed. In D1 it cannot touch the product at all.
   Same reasoning as the comment on recordPageView: telemetry that can break the thing it watches is
   worse than none.

   THE SNAPSHOT IS A ROLLING COHORT, NOT A SCAN OF HISTORY. It reads households created in the last
   FUNNEL_COHORT_DAYS, and care logs from the last FUNNEL_LOG_WINDOW_DAYS only, so its cost grows with
   recent activity rather than with every entry ever written, and it stops at FUNNEL_READ_BUDGET and
   records that it stopped, rather than spending the quota the product lives on. A full-history scan
   would have a hard ceiling around 40,000 total care entries, past which the analytics job alone would
   take the app down.

   ONE QUERY PER COLLECTION, NEVER ONE PER HOUSEHOLD (Dec 2026). Workers Free allows 50 subrequests per
   invocation, fetches and D1 calls together, shared by every job in the cron tick. The first reader asked
   Firestore for each household's logs and pregnancy record and each new owner's user doc, about two a
   household, and from 21 Nov 2026, at 20 households, every snapshot died on "Too many subrequests by
   single Worker invocation" while nothing local could see it. Now the logs and the pregnancy records are
   each one collection-group query across every family, the owners one batchGet, so the job makes about
   ten fetches whatever the number of families, and it runs on a cron of its own (FUNNEL_CRON), so no other
   job spends its 50. test/funnel-snapshot-workerd.test.js counts them on workerd at 25, 50 and 2,000
   households, and counts each cron in wrangler.toml, one invocation each, against the 50.

   WHAT IT READS, AND WHAT IT REFUSES TO. Care logs with a field mask of time, authorId and type, so
   no note or value is ever downloaded. The shared pregnancy journey (stage, birth, and the timing of
   kicks, contractions and cycle entries). Never households/{hid}/mhealth, her private health. Never
   users/{uid}.pregnancyArchive, her kept-after-loss record. Never memberInfo, which is where names
   live; that is why member join TIMING is not computed. app.babies is read to count babies; the names
   in it exist in memory for the length of the job and are never stored or output. */
const FUNNEL_COHORT_DAYS = 30;
/* The snapshot's own cron, as wrangler.toml spells it: hourly at :07, a minute the 15-minute tick never
   fires on. The first run of a UTC day writes it; a failure retries at the next hour, three times a day. */
const FUNNEL_CRON = '7 * * * *';
const FUNNEL_READ_BUDGET = READ_LIMIT;
const FUNNEL_MAX_ATTEMPTS = 3;
const FUNNEL_DAY_MS = 86400000;
/* Readiness is per DATABASE, not per isolate. A module-wide flag would, once any database was set up,
   skip creating the tables in every later one: harmless with a single binding, wrong the moment there
   are two, and exactly how the tests caught it. */
const funnelReadyDbs = new WeakSet();

async function funnelDb(env) {
  if (!env.GAMES_DB) return null;
  if (!funnelReadyDbs.has(env.GAMES_DB)) {
    await env.GAMES_DB.batch([
      env.GAMES_DB.prepare('CREATE TABLE IF NOT EXISTS funnel_steps (day TEXT NOT NULL, key TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, key))'),
      env.GAMES_DB.prepare('CREATE TABLE IF NOT EXISTS funnel_snapshots (day TEXT PRIMARY KEY, ok INTEGER NOT NULL, reason TEXT, reads INTEGER, attempts INTEGER NOT NULL DEFAULT 0, body TEXT, at INTEGER NOT NULL)'),
      env.GAMES_DB.prepare('CREATE TABLE IF NOT EXISTS funnel_meta (key TEXT PRIMARY KEY, value TEXT, at INTEGER)'),
    ]);
    funnelReadyDbs.add(env.GAMES_DB);
  }
  return env.GAMES_DB;
}

/* A Firestore REST value as plain JS. Only what the reader needs. */
function fsPlain(v) {
  if (!v || typeof v !== 'object') return null;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return !!v.booleanValue;
  if ('timestampValue' in v) return Date.parse(v.timestampValue) || 0;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(fsPlain);
  if ('mapValue' in v) {
    const o = {}, f = (v.mapValue && v.mapValue.fields) || {};
    for (const k of Object.keys(f)) o[k] = fsPlain(f[k]);
    return o;
  }
  return null;
}
const fsField = (doc, path) => {
  let cur = doc && doc.fields ? { mapValue: { fields: doc.fields } } : null;
  for (const k of path.split('.')) cur = cur && cur.mapValue && cur.mapValue.fields ? cur.mapValue.fields[k] : null;
  return fsPlain(cur);
};

/* A log entry's moment, whichever name the entry kind uses for it. */
function entryTime(e) {
  if (!e || typeof e !== 'object') return 0;
  for (const k of ['time', 'at', 't', 'ts', 'start', 'startedAt', 'date']) {
    const v = e[k];
    if (typeof v === 'number' && v > 0) return v;
    if (typeof v === 'string') { const n = Date.parse(v); if (n > 0) return n; }
  }
  return 0;
}

/* The care-log query needs one index Firestore does not make by itself: events.time, ascending, at
   collection-group scope (single-field indexes are made at collection scope only). Without it Firestore
   answers 400 FAILED_PRECONDITION and the snapshot records that, by name, as its reason. */
const FUNNEL_EVENTS_INDEX = 'collection-group index on events.time, ascending';
/* How far back care logs are read: the cohort's FUNNEL_COHORT_DAYS and 7 before them, for entries a parent
   kept on the phone before signing in (they are uploaded with their own times). One query cannot ask for
   "every log of these households", so a cohort household's entries from before that are not counted; the
   second scope needs only the last 7 days. Every log in the window is a read, so this stays short. */
const FUNNEL_LOG_WINDOW_DAYS = FUNNEL_COHORT_DAYS + 7;
const FUNNEL_PREG_FIELDS = ['data.stage', 'data.bornBabyId', 'data.birthAt', 'data.kicks', 'data.contractions', 'data.observations', 'data.periods'];

/* One query, ONE subrequest, however many families it spans. Its limit is what is left of the read budget
   plus one, so it can never read far past the budget, and an answer over it abandons the snapshot. */
async function funnelQuery(base, token, what, structuredQuery, spend, left) {
  const r = await fetch(base + ':runQuery', {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ structuredQuery: Object.assign({}, structuredQuery, { limit: Math.max(0, left()) + 1 }) }),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new Error(what + ' query ' + r.status + (/FAILED_PRECONDITION/.test(t) ? ': needs an index' + (what === 'events' ? ', the ' + FUNNEL_EVENTS_INDEX : '') : ''));
  }
  const docs = funnelRows(await r.json(), what).map((e) => e && e.document).filter(Boolean);
  spend(Math.max(1, docs.length));
  return docs;
}

/* runQuery and batchGet answer a STREAM: an error that comes after the first result arrives as the last
   element of a 200, { error }, and dropping it would store partial counts as a good day. Only its status is
   kept; its message can name the project and an index link. */
function funnelRows(rows, what) {
  if (!Array.isArray(rows)) throw new Error(what + ' query: not a list');
  const bad = rows.find((e) => e && e.error);
  if (bad) throw new Error(what + ' query failed mid-answer: ' + String(bad.error.status || bad.error.code || 'error').slice(0, 40));
  return rows;
}

/* A document directly under households/{hid}/{coll}: its household, or null. A collection-group query
   finds every collection of that name, and 'events' or 'pregnancy' is a plain word another place could use. */
function funnelUnder(doc, coll) {
  const m = /\/documents\/households\/([^/]+)\/([^/]+)\/[^/]+$/.exec((doc && doc.name) || '');
  return m && m[2] === coll ? m[1] : null;
}

/* The cohort's owners, for attribution, masked to acq and referredBy: one batchGet per 300. Each document
   asked for is a read whether it exists or not, so the budget is spent before asking. Only plain ids are
   asked for: an owner may set ownerId to anything, and one name with a slash in it would fail the whole
   batch, every day, for everyone (the admin reader's DOC_ID, workers/shared/fs-read.mjs). */
const FUNNEL_UID = /^[A-Za-z0-9_-]{1,128}$/;
async function funnelOwners(base, token, uids, spend) {
  const users = {}, root = base.slice(base.indexOf('projects/'));
  uids = uids.filter((u) => FUNNEL_UID.test(u));
  for (let i = 0; i < uids.length; i += 300) {
    const part = uids.slice(i, i + 300);
    spend(part.length);
    const r = await fetch(base + ':batchGet', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ documents: part.map((u) => root + '/users/' + u), mask: { fieldPaths: ['acq', 'referredBy'] } }),
    });
    if (!r.ok) throw new Error('owners batchGet ' + r.status);
    for (const row of funnelRows(await r.json(), 'owners')) {
      const d = row && row.found;
      const uid = d && (d.name || '').split('/documents/users/')[1];
      if (uid) users[uid] = { acq: fsField(d, 'acq'), referredBy: fsField(d, 'referredBy') };
    }
  }
  return users;
}

/* Each family's own email invites, invites/{email}/from/{hid} (one invite per family per address).
   Their parent document usually does not exist, so the list of /invites above never sees them: one
   collection-group query, masked to householdId, and only the ones that really sit under /invites,
   because 'from' is a plain word another collection could use one day. */
async function funnelFamilyInvites(base, token, spend, left) {
  const r = await fetch(base + ':runQuery', {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: 'from', allDescendants: true }],
      select: { fields: [{ fieldPath: 'householdId' }] },
      limit: left ? Math.max(0, left()) + 1 : 5000,
    } }),
  });
  if (!r.ok) throw new Error('family invites query ' + r.status);
  const docs = funnelRows(await r.json(), 'family invites').map((e) => e && e.document).filter(Boolean)
    .filter((d) => /\/documents\/invites\/[^/]+\/from\/[^/]+$/.test(d.name || ''));
  spend(Math.max(1, docs.length));
  return docs;
}
// For test/invite-households.test.js, which sends this exact query to the Firestore emulator: a stubbed
// fetch can only prove the stub.
export const __funnelInvites = { funnelFamilyInvites };

/* The shared pregnancy journey, masked to stage, birth and the TIMING of the logs that live there.
   households/{hid}/pregnancy/{owner} is a subcollection; the first audit had it at the top level, which
   would have counted zero pregnancies. Maternal-private health is in mhealth and is never read. Given one
   household's pregnancy documents (in name order): the owner's, or the only one there is. */
function funnelPregOf(pgDocs, ownerId) {
  let preg = null;
  for (const pd of pgDocs) {
    if ((pd.name || '').split('/pregnancy/')[1] !== ownerId && pgDocs.length > 1) continue;
    const tryingLogs = [].concat(fsField(pd, 'data.observations') || [], fsField(pd, 'data.periods') || []);
    const pregLogs = [].concat(fsField(pd, 'data.kicks') || [], fsField(pd, 'data.contractions') || []);
    preg = {
      stage: fsField(pd, 'data.stage') || null,
      bornAt: fsField(pd, 'data.bornBabyId') ? (Number(fsField(pd, 'data.birthAt')) || 1) : 0,
      hadTrying: tryingLogs.length > 0,
      logTimes: tryingLogs.concat(pregLogs).map(entryTime).filter(Boolean),
    };
  }
  return preg;
}

async function funnelInput(env, now) {
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const token = await getAccessToken(sa, 'https://www.googleapis.com/auth/datastore');
  const base = 'https://firestore.googleapis.com/v1/projects/' + FS_PROJECT + '/databases/(default)/documents';
  let reads = 0;
  const spend = (n) => { reads += n; if (reads > FUNNEL_READ_BUDGET) throw Object.assign(new Error('read budget of ' + FUNNEL_READ_BUDGET + ' reached; snapshot abandoned rather than spending the product quota'), { budget: true }); };
  const q = (what, sq) => funnelQuery(base, token, what, sq, spend, () => FUNNEL_READ_BUDGET - reads);
  const sel = (fields) => ({ fields: fields.map((f) => ({ fieldPath: f })) });
  const idOf = (d) => (d.name || '').split('/documents/households/')[1];
  const internal = new Set(String(env.INTERNAL_UIDS || '').split(',').map((x) => x.trim()).filter(Boolean));
  const membersOf = (d) => {
    const roles = fsField(d, 'members') || {}, members = {};
    for (const uid of Object.keys(roles)) members[uid] = { role: roles[uid] === 'owner' ? 'owner' : 'caregiver', joinedAt: 0 };
    return members;
  };

  // The cohort. households.createdAt is a server timestamp, so the filter is a timestampValue.
  const hhDocs = await q('cohort', {
    from: [{ collectionId: 'households' }],
    where: { fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'GREATER_THAN_OR_EQUAL',
      value: { timestampValue: new Date(now - FUNNEL_COHORT_DAYS * FUNNEL_DAY_MS).toISOString() } } },
    select: sel(['createdAt', 'ownerId', 'members', 'app.babies']),
  });
  /* Every family's care logs from the window, in ONE collection-group query, masked to time, authorId, type. */
  const evDocs = await q('events', {
    from: [{ collectionId: 'events', allDescendants: true }],
    where: { fieldFilter: { field: { fieldPath: 'time' }, op: 'GREATER_THAN_OR_EQUAL',
      value: { integerValue: String(now - FUNNEL_LOG_WINDOW_DAYS * FUNNEL_DAY_MS) } } },
    select: sel(['time', 'authorId', 'type']),
  });
  const entriesOf = new Map();
  for (const e of evDocs) {
    const hid = funnelUnder(e, 'events'); if (!hid) continue;
    if (!entriesOf.has(hid)) entriesOf.set(hid, []);
    entriesOf.get(hid).push({ time: Number(fsField(e, 'time')) || 0, authorId: fsField(e, 'authorId') || '', type: fsField(e, 'type') || '' });
  }
  /* Every family's shared pregnancy record, in ONE collection-group query, masked as above. */
  const pgDocs = await q('pregnancy', { from: [{ collectionId: 'pregnancy', allDescendants: true }], select: sel(FUNNEL_PREG_FIELDS) });
  const pregDocsOf = new Map();
  for (const pd of pgDocs) {
    const hid = funnelUnder(pd, 'pregnancy'); if (!hid) continue;
    if (!pregDocsOf.has(hid)) pregDocsOf.set(hid, []);
    pregDocsOf.get(hid).push(pd);
  }
  const pregOf = (id, ownerId) => funnelPregOf(pregDocsOf.get(id) || [], ownerId);

  const households = [];
  for (const d of hhDocs) {
    const id = idOf(d);
    if (!id) continue;
    const ownerId = fsField(d, 'ownerId') || '';
    const babies = fsField(d, 'app.babies');
    households.push({
      id, ownerId, createdAt: Number(fsField(d, 'createdAt')) || 0,
      isInternal: internal.has(ownerId),
      members: membersOf(d), babyCount: Array.isArray(babies) ? babies.length : 0,
      entries: entriesOf.get(id) || [], preg: pregOf(id, ownerId),
    });
  }
  const users = await funnelOwners(base, token, [...new Set(households.map((h) => h.ownerId).filter(Boolean))], spend);

  const cohort = new Set(households.map((h) => h.id));
  const inv = await q('invites', { from: [{ collectionId: 'invites' }], select: sel(['householdId']) });
  const famInv = await funnelFamilyInvites(base, token, spend, () => FUNNEL_READ_BUDGET - reads);
  const links = await q('inviteLinks', { from: [{ collectionId: 'inviteLinks' }], select: sel(['householdId', 'hid']) });
  const invitedHouseholdIds = inv.concat(famInv, links).map((x) => fsField(x, 'householdId') || fsField(x, 'hid')).filter((h) => h && cohort.has(h));
  const wl = await q('waitlist', { from: [{ collectionId: 'waitlist' }], select: sel(['uid']) });
  const waitlistUids = wl.map((x) => fsField(x, 'uid') || (x.name || '').split('/waitlist/')[1]).filter(Boolean);

  /* The second scope: EVERY household's last 7 days. The cohort alone went blind on its first live run,
     when nobody had signed up for 36 days and twelve existing households were invisible. The logs and the
     pregnancy records read above cover every family already; activity() keeps only the last 7 days.
     At a much larger base a count aggregation (one read per thousand entries) is the next step. */
  const all = await q('households', { from: [{ collectionId: 'households' }], select: sel(['ownerId', 'members']) });
  const byId = new Map(households.map((h) => [h.id, h]));
  const activityHouseholds = [];
  for (const d of all) {
    const id = idOf(d);
    if (!id) continue;
    if (byId.has(id)) { activityHouseholds.push(byId.get(id)); continue; }
    const ownerId = fsField(d, 'ownerId') || '';
    activityHouseholds.push({ id, ownerId, isInternal: internal.has(ownerId), members: membersOf(d),
      preg: pregOf(id, ownerId), entries: entriesOf.get(id) || [] });
  }

  return { input: { now, households, users, invitedHouseholdIds, waitlistUids }, activityInput: { now, households: activityHouseholds }, reads };
}

async function funnelStepTotals(db, now, days) {
  const from = funnelDay(now - (days - 1) * FUNNEL_DAY_MS);
  const rows = await db.prepare('SELECT key, SUM(n) AS n FROM funnel_steps WHERE day >= ? GROUP BY key').bind(from).all();
  const out = {};
  for (const row of (rows && rows.results) || []) out[row.key] = Number(row.n) || 0;
  return out;
}

/* Once per UTC day, on the first cron tick that finds no good snapshot. A failure is RECORDED with its
   reason, never swallowed: the launchd report that preceded this died silently for three weeks. */
async function runFunnelSnapshot(env, nowMs) {
  if (!env.FIREBASE_SERVICE_ACCOUNT) return;
  const db = await funnelDb(env); if (!db) return;
  const now = nowMs || Date.now(), day = funnelDay(now);
  const prev = await db.prepare('SELECT ok, attempts FROM funnel_snapshots WHERE day = ?').bind(day).first();
  if (prev && (prev.ok === 1 || prev.attempts >= FUNNEL_MAX_ATTEMPTS)) return;
  let attempts = (prev ? prev.attempts : 0) + 1;
  const save = (ok, reason, reads, body) => db.prepare('INSERT INTO funnel_snapshots (day, ok, reason, reads, attempts, body, at) VALUES (?, ?, ?, ?, ?, ?, ?) '
    + 'ON CONFLICT(day) DO UPDATE SET ok = excluded.ok, reason = excluded.reason, reads = excluded.reads, '
    + 'attempts = excluded.attempts, body = excluded.body, at = excluded.at')
    .bind(day, ok, reason, reads, attempts, body, now).run();
  /* The attempt is counted BEFORE the reads. A run the platform stops (CPU, memory, the subrequest cap)
     never reaches the catch below; without this row it would retry every hour, spending reads each time,
     and Monday's digest, which waits for today's row, would never go. */
  await save(0, 'started, never finished: the run was stopped (CPU, memory or the subrequest cap)', 0, null);
  let ok = 0, reason = '', reads = 0, body = null;
  try {
    const built = await funnelInput(env, now);
    reads = built.reads;
    const snap = funnelSnapshotOf(built.input);
    snap.impact = prelaunchImpact(built.input, String(env.INTERNAL_UIDS || '').split(',').some(x => x.trim()));
    snap.activity = funnelActivityOf(built.activityInput);
    snap.cohort_days = FUNNEL_COHORT_DAYS;
    snap.reads = reads;
    snap.steps_last_7d = await funnelStepTotals(db, now, 7);
    body = JSON.stringify(snap);
    ok = 1;
  } catch (e) {
    reason = String((e && e.message) || e).slice(0, 300);
    /* Over budget is the same answer all day (the data only grows), so it is not tried again today: two
       more tries would spend up to 30,000 more of the product's 50,000 daily reads to learn nothing. */
    if (e && e.budget) attempts = FUNNEL_MAX_ATTEMPTS;
    console.error('funnel_snapshot_fail', reason);
  }
  await save(ok, reason, reads, body);
}

/* POST /api/step {event, props}. Anonymous by construction: no uid, no household, no cookie, no IP
   stored. Only events and values in core.STEP_EVENTS are accepted; anything else is refused and never
   written. Rate-limited per IP so a loop cannot fake a funnel. */
async function recordStep(request, env) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin'), referer = request.headers.get('Referer');
  let same = false;
  try { same = origin ? new URL(origin).host === url.host : (referer ? new URL(referer).host === url.host : false); } catch (e) { same = false; }
  if (!same) return json({ error: 'forbidden' }, 403);
  if (Number(request.headers.get('content-length') || 0) > 512) return json({ error: 'too_large' }, 413);
  if (await rateLimited(env.STEP_RATE_LIMITER, 'step:' + clientIpKey(request), 'step')) return json({ error: 'rate' }, 429);
  let body;
  try { const raw = await request.text(); if (raw.length > 512) return json({ error: 'too_large' }, 413); body = JSON.parse(raw); }
  catch (e) { return json({ error: 'bad_request' }, 400); }
  const key = stepKey(body && body.event, body && body.props);
  if (!key) return json({ error: 'not_in_plan' }, 400);
  /* A DAY CEILING, the page counter's pattern (recordPageView). The per-IP limiter multiplies by the
     number of addresses, and this D1 also holds account-deletion cleanup, the guest guessing game
     and the cron heartbeat: a few addresses at 30 a minute could spend its daily writes and stop
     those. Past the ceiling (STEP_STATS_DAILY_CAP, default 5000) a step is accepted and not counted;
     losing a count costs nothing. A D1 error is caught too: telemetry must never fail a request. */
  const day = funnelDay(Date.now());
  if (stepsFullDay === day) return new Response(null, { status: 204 });
  const capRaw = parseInt(env.STEP_STATS_DAILY_CAP, 10);
  const cap = Number.isFinite(capRaw) && capRaw >= 0 ? capRaw : 5000;
  if (cap < 1) return new Response(null, { status: 204 });
  try {
    const db = await funnelDb(env);
    if (!db) return json({ error: 'unavailable' }, 503);
    if (!stepsTotalReadyDbs.has(db)) {
      await db.prepare('CREATE TABLE IF NOT EXISTS funnel_steps_total (day TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)').run();
      stepsTotalReadyDbs.add(db);
    }
    // One atomic statement: under the cap the total goes up, and RETURNING gives no row once it is not.
    const slot = await db.prepare('INSERT INTO funnel_steps_total (day, n) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET n = n + 1 WHERE n < ? RETURNING n')
      .bind(day, cap).first();
    if (!slot) { stepsFullDay = day; console.log('steps_cap_reached', day, cap); return new Response(null, { status: 204 }); }
    await db.prepare('INSERT INTO funnel_steps (day, key, n) VALUES (?, ?, 1) ON CONFLICT(day, key) DO UPDATE SET n = n + 1')
      .bind(day, key).run();
  } catch (e) {
    console.error('step_fail', (e && e.message) || String(e));
  }
  return new Response(null, { status: 204 });
}
const stepsTotalReadyDbs = new WeakSet();
let stepsFullDay = '';

/* account.deleted is counted at the moment erasure completes, because erasure removes every record
   that could otherwise prove it happened. Aggregate only. */
async function countAccountDeleted(env) {
  try {
    const db = await funnelDb(env); if (!db) return;
    const key = stepKeyUnchecked('account.deleted', { role: 'owner', stage: 'unknown' });
    await db.prepare('INSERT INTO funnel_steps (day, key, n) VALUES (?, ?, 1) ON CONFLICT(day, key) DO UPDATE SET n = n + 1')
      .bind(funnelDay(Date.now()), key).run();
  } catch (e) { console.error('funnel_deleted_count_fail', (e && e.message) || String(e)); }
}
/* The Worker's own events are not client input and are not in the /api/step allowlist, so they are
   keyed directly, in the same canonical form stepKey produces. */
function stepKeyUnchecked(event, props) {
  return event + '|' + Object.keys(props).sort().map((k) => k + '=' + props[k]).join('|');
}

/* Mondays, once per ISO week, after that day's snapshot exists. It reports the snapshot job's own
   health first: a digest that only ever says good things is the silent failure all over again. */
async function maybeSendFunnelDigest(env, nowMs) {
  const now = new Date(nowMs || Date.now());
  if (now.getUTCDay() !== 1 || !env.ALERT_EMAIL || !env.RESEND_API_KEY) return;
  const db = await funnelDb(env); if (!db) return;
  const week = funnelDay(now.getTime());
  const sent = await db.prepare("SELECT value FROM funnel_meta WHERE key = 'digest_last'").first();
  if (sent && sent.value === week) return;
  const rows = ((await db.prepare('SELECT day, ok, reason, reads, body FROM funnel_snapshots ORDER BY day DESC LIMIT 7').all()).results) || [];
  if (!rows.length || rows[0].day !== week) return;     // wait for today's snapshot
  const html = funnelDigestHtml(rows) + await adminChainSummary(env, now.getTime());
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM || 'Cubby <noreply@mail.little-cubby.com>', to: env.ALERT_EMAIL,
      subject: 'Cubby this week: ' + funnelDigestHeadline(rows), html }),
  });
  if (r.ok) {
    await db.prepare("INSERT INTO funnel_meta (key, value, at) VALUES ('digest_last', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at")
      .bind(week, now.getTime()).run();
  } else console.error('funnel_digest_send_fail', r.status);
}

/* The admin access log's chain head and this week's counts, so a copy of the chain's state leaves the
   admin's own database every Monday (docs/superpowers/specs/2026-11-13-admin-dashboard-design.md, S19).
   This is the main Worker's ONLY use of ADMIN_DB (cubby-admin, written by the admin Worker alone): two
   SELECTs, here. Unbound means nothing is added; a read failure says so and never stops the digest. */
async function adminChainSummary(env, nowMs) {
  if (!env.ADMIN_DB) return '';
  try {
    const head = await env.ADMIN_DB.prepare('SELECT seq, hash FROM access_log ORDER BY seq DESC LIMIT 1').first();
    const rows = ((await env.ADMIN_DB.prepare('SELECT action, COUNT(*) AS n FROM access_log WHERE at >= ? GROUP BY action')
      .bind(nowMs - 7 * FUNNEL_DAY_MS).all()).results) || [];
    const n = (re) => rows.filter((r) => re.test(String(r.action))).reduce((a, r) => a + (Number(r.n) || 0), 0);
    const hash = head && /^[0-9a-f]{64}$/.test(String(head.hash)) ? String(head.hash) : '';
    return '<h3>The admin access log</h3><p>' + (head ? 'Chain head at entry ' + (Number(head.seq) || 0) + ': <code>' + hash + '</code>' : 'The access log is empty.')
      + '<br>This week: views ' + n(/^view_/) + ', exports ' + n(/^export_/) + ', notes sent ' + n(/^nudge_outcome$/)
      + ', erasures ' + n(/^erase_outcome$/) + ', manual accesses ' + n(/^manual_access$/) + ', refused requests ' + n(/^denied$/) + '.</p>';
  } catch (e) { return '<p>The admin access log could not be read this week.</p>'; }
}

function funnelDigestHeadline(rows) {
  const s = rows[0] && rows[0].ok ? JSON.parse(rows[0].body) : null;
  if (!s) return 'the funnel snapshot FAILED today';
  const f = s.funnel, sum = (k) => ['trying', 'pregnancy', 'baby', 'none'].reduce((a, st) => a + (f[st][k] || 0), 0);
  const a = s.activity || {};
  return (a.active_households || 0) + ' of ' + (a.households_total || 0) + ' households logged this week, '
    + (a.households_two_loggers || 0) + ' with two people logging; ' + sum('created') + ' new in 30 days';
}

function funnelDigestHtml(rows) {
  const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const failed = rows.filter((r) => !r.ok);
  let h = '<h2>Cubby this week</h2>';
  const warnings = impactHealth(rows, rows[0].day);
  if (warnings.length) h += '<p><b>Measurement incomplete</b> ' + warnings.map(esc).join(', ') + '</p>';
  h += failed.length
    ? '<p><b>The snapshot job failed on ' + failed.length + ' of the last ' + rows.length + ' days.</b> '
      + failed.map((r) => esc(r.day) + ': ' + esc(r.reason || 'no reason')).join('; ') + '</p>'
    : warnings.length ? '' : '<p>Snapshot job healthy: ' + rows.length + ' of ' + rows.length + ' days written.</p>';
  const s = rows.find((r) => r.ok);
  if (!s) return h;
  let snap;
  try { snap = JSON.parse(s.body); } catch { return h + '<p>Unreadable snapshot</p>'; }
  h += '<h3>Prelaunch | ' + esc(s.day) + '</h3><p>' + impactLines(snap.impact).map(esc).join('<br>') + '</p>';
  const stages = ['trying', 'pregnancy', 'baby', 'none'];
  const cols = ['created', 'activated', 'returned', 'retained', 'member_joined', 'shared_logging', 'shared_logging_within_7d', 'invite_sent', 'pro_waitlisted'];
  h += '<table border="1" cellpadding="4" style="border-collapse:collapse"><tr><th>stage</th>' + cols.map((c) => '<th>' + esc(c) + '</th>').join('') + '</tr>';
  for (const st of stages) h += '<tr><td>' + st + '</td>' + cols.map((c) => '<td>' + (snap.funnel[st][c] || 0) + '</td>').join('') + '</tr>';
  h += '</table>';
  const act = snap.activity || { care_entries: { total: 0, by_author_role: {} } };
  h += '<h3>Everyone, the last 7 days</h3><p>' + (act.active_households || 0) + ' of ' + (act.households_total || 0)
    + ' households logged. ' + (act.households_two_loggers || 0) + ' had two different people logging. '
    + act.care_entries.total + ' entries (owner ' + (act.care_entries.by_author_role.owner || 0)
    + ', caregiver ' + (act.care_entries.by_author_role.caregiver || 0) + ').</p>';
  h += '<p>Pregnancy to baby: ' + snap.transitions.pregnancy_to_baby + '. Trying to pregnancy: ' + snap.transitions.trying_to_pregnancy + '.</p>';
  const steps = snap.steps_last_7d || {};
  const keys = Object.keys(steps).sort();
  if (keys.length) h += '<p>Steps, last 7 days:<br>' + keys.map((k) => esc(k) + ': ' + steps[k]).join('<br>') + '</p>';
  h += '<p style="color:#777">' + esc(snap.retention_note) + ' Internal households excluded: ' + snap.households.internal_excluded
    + '. Firestore reads used: ' + snap.reads + ' of a ' + FUNNEL_READ_BUDGET + ' budget.</p>';
  return h;
}

/* ---- Usage events: POST /api/usage, and their retention and erasure -----------------------------
   docs/superpowers/specs/2026-11-13-admin-dashboard-design.md §8 to §10; the rules live in
   workers/usage/core.mjs. Nothing is stored unless USAGE_DB is bound (the founder creates cubby-usage)
   AND USAGE_MODE allows it: off (the default) stores nothing, internal stores only INTERNAL_UIDS, on
   is the last commit of phase 3, after families are told. Who and which household come from the
   verified token and a server-side membership read, never from the body. Log lines carry codes only:
   never a uid, an email, a name or a body. */
const USAGE_MEMBERSHIP_TTL = USAGE_MEMBERSHIP_TTL_MS;   // core.mjs: a person's erasure marker is held this long too
const USAGE_NOTICE_RECHECK = 10 * 60000;

/* The membership cache (spec §8.7): the household a person's events are stamped with, and whether she has
   seen the current notice. Two Firestore reads per person per 6 hours at most: users/{uid} (the household
   CLAIM and the notice they saw) and households/{hid}.members (the PROOF). A read error keeps the previous
   answer and never invents one; until a household is confirmed, hid stays null, and the confirmation
   backfills that person's null rows from the last 24 hours.

   NOTHING LINKS HER BEFORE THE NOTICE (G4). In mode on, a person whose privacyNoticeSeen is not the
   current PRIVACY_NOTICE is stored with no hid and no role: her household is not even read, nothing is
   backfilled for her, and the row says only that she has not seen it (the notice column keeps the current
   notice when she has seen it, and '' otherwise). Her batches are refused anyway (core.mjs ingest), so
   cubby-usage holds no tie between her and a household until she taps "Got it". Spec §8.7: in mode
   internal the check does not apply; only INTERNAL_UIDS reach this, the founder's own accounts, and he is
   the one who decided, so they are stamped whatever their notice.

   WRITES ARE BOUNDED (MEMB-BOUND). The row is written only when what it says changes (household, role,
   notice) or when it is 6 hours old (the refresh that keeps the reads at two per person per 6 hours across
   every isolate). The 10-minute recheck of a stale notice ("Got it" counts from her next batch) writes
   nothing when nothing changed: this isolate remembers when it checked (usageMemberMemo), against the row
   it saw, so it does not ask Firestore again for 10 minutes. Before, every recheck rewrote checked_at:
   about 144 writes a day for one signed-in person who never saw the notice. And every write takes a slot
   of the day's membership ceiling (core.mjs MEMBERSHIP_DAILY_ROWS), because the number of people is not
   bounded by anything else: past it the row is not written, this request still uses the fresh answer, and
   this isolate remembers that answer for as long as the row would have been fresh.
   The memo never outlives a change to the row it was taken against: eraseHid clearing a household from
   the row changes it, so the memo stops answering and the next request reads Firestore again.
   NOR AN ACCOUNT PURGE (RE-SK-3). A memo taken with no stored row (the ceiling's) is tied to nothing the
   purge deletes. So while her erasure is on record (an erase_uid marker, read in the same statement as the
   row), she is linked to nobody at all, whatever row or memo is left: the answer is no household, no role
   and no notice, with no Firestore read and no memo taken. The account purge writes that marker whenever
   she has any row, before the first of them goes, and it is held for USAGE_MEMBERSHIP_TTL, a memo's whole
   life, from when it was first written (core.mjs eraseUid and ERASE_HOLD_MS), so by the time it goes every
   memo any isolate took of her before her purge has expired. That is per person. Before, the purge moved
   one shared epoch that dropped every memo taken with no row, so anyone calling her own purge every ten
   minutes sent every person past the membership ceiling back to Firestore with every batch (SE-V8).
   A purge that finds nothing of hers writes no marker, so a memo with no row also ends with its UTC day. A
   memo is taken only here, and with no row and nothing of hers stored, the batch that took it was refused
   (a batch that stores anything stores a row of hers): for the notice, and then the memo links her to no
   household, or by the day's families' share, and then this isolate answers no linked batch again that
   day without reading this memo (core.mjs ingest, the isolate's full days). The next day she is read
   again, and her row can be written again. What is left: a store that FAILED after the memo was taken
   (D1 refusing) leaves a memo and nothing stored, and a batch on a token from before her purge (at most
   an hour old; Cubby's tracker sends nothing during a deletion, so a client that is not Cubby's) could be
   stamped from it the same day; the weekly orphan sweep erases those rows. */
const usageMemberMemo = new Map();
const USAGE_MEMO_MAX = 5000;
const usageMemberSig = (m) => (m ? [m.hid || '', m.role || '', m.notice || ''].join('|') : '');
function usageMemberFresh(m, at, notice, now) {
  const age = now - at;
  return age < USAGE_MEMBERSHIP_TTL && !(notice && m.notice !== notice && age > USAGE_NOTICE_RECHECK);
}
const USAGE_MEMBER_READ = 'SELECT m.hid, m.role, m.notice, m.checked_at, p.key AS erasing FROM (SELECT 1) AS one '
  + 'LEFT JOIN membership m ON m.uid = ?1 LEFT JOIN usage_meta p ON p.key = ?2';
const usageUtcDay = (t) => Math.floor(t / 86400000);
async function usageMembership(env, uid, now) {
  const db = env.USAGE_DB;
  const got = (await db.prepare(USAGE_MEMBER_READ).bind(uid, USAGE_PENDING_UID + uid).first()) || {};
  if (got.erasing) return { hid: null, role: null, notice: '', checked_at: now };
  const row = got.checked_at == null ? null : { hid: got.hid, role: got.role, notice: got.notice, checked_at: got.checked_at };
  const notice = String(env.PRIVACY_NOTICE || '');
  if (row && usageMemberFresh(row, Number(row.checked_at || 0), notice, now)) return row;
  const memo = usageMemberMemo.get(uid);
  if (memo && memo.sig === usageMemberSig(row) && usageMemberFresh(memo.answer, memo.at, notice, now)
    && (row || usageUtcDay(memo.at) === usageUtcDay(now))) return memo.answer;
  if (!env.FIREBASE_SERVICE_ACCOUNT) return row || null;
  let sa; try { sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT); } catch (e) { return row || null; }
  const token = await getAccessToken(sa, 'https://www.googleapis.com/auth/datastore');
  const base = 'https://firestore.googleapis.com/v1/projects/' + FS_PROJECT + '/databases/(default)/documents';
  const u = await fsGetStrict(base, token, '/users/' + encodeURIComponent(uid), ['householdId', 'privacyNoticeSeen']);
  if (!u.ok && u.status !== 404) return row || null;
  const f = (u.doc && u.doc.fields) || {};
  const claim = (f.householdId && f.householdId.stringValue) || '';
  const seen = (f.privacyNoticeSeen && f.privacyNoticeSeen.stringValue) || '';
  const mode = usageModeOf(env);
  const linkable = mode === 'internal' ? usageInternalSet(env).has(uid) : (mode === 'on' && !!notice && seen === notice);
  let hid = null, role = null;
  if (linkable && claim && _HID_RE.test(claim)) {
    const hh = await fsGetStrict(base, token, '/households/' + encodeURIComponent(claim), ['members']);
    if (!hh.ok && hh.status !== 404) return row || null;
    if (hh.ok && _isCarer(hh.doc.fields, uid)) {
      hid = claim;
      role = _fsStr(hh.doc.fields.members.mapValue.fields[uid]);
    }
  }
  const answer = { hid, role, notice: notice && seen === notice ? notice : '', checked_at: now };
  let stored = row;
  if (!row || usageMemberSig(answer) !== usageMemberSig(row) || now - Number(row.checked_at || 0) >= USAGE_MEMBERSHIP_TTL) {
    const day = new Date(now).toISOString().slice(0, 10);
    if (usageIsolate.full.get('membership') !== day && await usageTakeSlots(db, 'membership', day, 1, usageCeilingsOf(env).membership, now)) {
      await db.prepare('INSERT INTO membership (uid, hid, role, notice, checked_at) VALUES (?, ?, ?, ?, ?) '
        + 'ON CONFLICT(uid) DO UPDATE SET hid = excluded.hid, role = excluded.role, notice = excluded.notice, checked_at = excluded.checked_at')
        .bind(uid, hid, role, answer.notice, now).run();
      stored = answer;
    } else usageIsolate.full.set('membership', day);
  }
  if (usageMemberMemo.size >= USAGE_MEMO_MAX) usageMemberMemo.clear();
  usageMemberMemo.set(uid, { sig: usageMemberSig(stored), at: now, answer });
  if (hid) {
    await db.prepare('UPDATE usage_events SET hid = ?, role = ? WHERE uid = ? AND hid IS NULL AND at >= ?').bind(hid, role, uid, now - 86400000).run();
  }
  return answer;
}

/* What this isolate remembers between requests: the UTC day each usage ceiling was found full (the
   recordStep pattern, spec §8.7; workers/usage/core.mjs newIsolate). Past a ceiling, this isolate answers
   those requests for the rest of the day without touching D1. */
const usageIsolate = usageNewIsolate();

/* The body, read as a stream and stopped as soon as it passes maxBytes, whether or not the request states
   its length, so a chunked upload of many megabytes is never buffered. Bytes are counted, not UTF-16
   units. Returns the text, or null when it is too large. */
const API_BODY_MAX = 16 * 1024;
async function usageReadCapped(request, maxBytes) {
  if (Number(request.headers.get('content-length') || 0) > maxBytes) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const buf = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { buf.set(p, at); at += p.byteLength; }
  return new TextDecoder().decode(buf);
}

async function usageRoute(request, env) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin'), referer = request.headers.get('Referer');
  let same = false;
  try { same = origin ? new URL(origin).host === url.host : (referer ? new URL(referer).host === url.host : false); } catch (e) { same = false; }
  if (!same) return json({ error: 'forbidden' }, 403);
  /* Mode off, or no database yet: answer before reading the body, a token check or a limiter. */
  if (!env.USAGE_DB || usageModeOf(env) === 'off') return json({ mode: 'off' });
  let raw; try { raw = await usageReadCapped(request, USAGE_LIMITS.maxBytes); } catch (e) { return json({ error: 'bad_request' }, 400); }
  if (raw === null) return json({ error: 'too_large' }, 413);
  let body; try { body = JSON.parse(raw); } catch (e) { return json({ error: 'bad_request' }, 400); }
  let uid = null;
  const authz = request.headers.get('Authorization') || '';
  if (authz) {
    const m = /^Bearer (\S+)$/.exec(authz);
    if (!m) return json({ error: 'unauthorized' }, 401);
    try { uid = (await verifyFirebaseToken(m[1])).uid; } catch (e) { return json({ error: 'unauthorized' }, 401); }
  }
  const limiter = env.USAGE_RATE_LIMITER || env.STEP_RATE_LIMITER;
  if (await rateLimited(limiter, uid ? 'usage:' + uid : 'usage-anon:' + clientIpKey(request), 'usage')) return json({ error: 'rate' }, 429);
  const now = Date.now();
  const out = await usageIngest(body, {
    db: env.USAGE_DB, env, uid, now, ua: request.headers.get('User-Agent') || '', notice: String(env.PRIVACY_NOTICE || ''),
    membership: (u) => usageMembership(env, u, now),
    isolate: usageIsolate,
    log: (code) => console.error(code),
  });
  return json(out.body, out.status);
}

/* Every cron tick (each part on its own, so one failing never stops the others):
   1. Retention (§10), person-linked rows first: raw rows past 90 days (a signed-in visit goes whole when it
      can, head first when a day's allowance or a statement's row limit cuts it, for a visit as Cubby's
      tracker sends it; core.mjs, above retentionSteps, names the one other shape), pregnancy and anonymous
      rows past 30, anonymous device rows 30 days after last seen, aggregate days past 13 months, refusal
      counts and day ceilings past 90. At most
      USAGE_RETENTION_STATEMENTS D1 statements a tick, and the day is marked done ONLY once every class is
      drained, so a day with more expired rows than one tick clears keeps going on the next ticks. It also
      stops for the UTC day once its part of the day's delete allowance (retentionDailyRows) is used: a
      backlog (say, after the cron was down) drains over several days instead of spending the account's D1
      write allowance in one.
   2. Sundays: the orphan sweep, which asks Auth which uids still exist. A lookup FAILURE stops the sweep
      and marks nobody; only an answer that leaves a uid out puts that uid's erasure on record.
   3. Pending erasures (a person or a household whose usage rows one step could not finish, or whose
      purge failed after its marker, or a person's marker still held): a bounded step for each of the
      oldest USAGE_ERASE_STEPS that are due, from the same daily allowance as retention (core.mjs eraseStep:
      the erasures' floor, and all that is left once retention has finished the day). The read that finds
      them also reads where that allowance stands, so a tick whose day has no room left runs no step and
      no count: one statement (core.mjs erasePending, SK2-2). */
const USAGE_RETENTION_STATEMENTS = 10;
/* Rows retention and erasure together may delete in one UTC day: two and a quarter times the day's event
   ceiling C. In steady state at the cap, a day expires at most: the signed-in rows stored 90 days before
   (the families' share L, three quarters of C), the anonymous and pregnancy-only rows stored 30 days before
   (C between them: the quarter A with no sign-in, and pregnancy screens inside the families' share), the
   device rows of phones never signed in last seen 30 days before (one per batch, so at most A again), and
   the aggregate daily rows, refusal counts and day counters of one day (66 at most, core.mjs
   RETENTION_DAY_EXTRA). That is 2L + 2A = two caps, plus 66. The linked class also takes the rows of an
   expired visit that arrived within a day after the cutoff (core.mjs VISIT_SPAN_MS), which are the next
   day's to expire: so one day can take up to L more and the next day that much less, and since the classes
   run person-linked first, the rows that then wait are anonymous ones, for a day. Erasures delete from the
   same allowance (core.mjs eraseStep), in two parts until retention has finished the day: retention's,
   retentionDayMax (two caps and 100), and the erasures' floor, the rest (the last quarter less 100). Each
   side takes only its own part, so an erasure asked for during a backlog still has the floor (SE-V2); once
   retention has finished the day an erasure may take all that is left, and at the day's last tick, if it
   has not, retention takes what the erasures left of the floor (usageRetention). So a backlog drains at the
   last quarter less those 66 a day, less what erasures take of the floor. The write arithmetic behind both
   numbers is beside USAGE_DAILY_CAP in wrangler.toml, and test/usage-erasure.test.js recomputes it. */
function retentionDailyRows(env) {
  return Math.max(1000, Math.floor(usageCeilingsOf(env).cap * 9 / 4));
}
/* What a UTC day at the cap expires in steady state (two caps and RETENTION_DAY_EXTRA): retention's own part
   of the allowance, all it may delete in a UTC day before the day's last tick. The rest is the erasures'. */
function retentionDayMax(env) {
  return 2 * usageCeilingsOf(env).cap + USAGE_RETENTION_DAY_EXTRA;
}
/* The day's delete allowance and retention's own part of it, never more than the whole (at every cap the
   shipped formulas give a part below the whole; this keeps the allowance the bound if either one changes). */
function usageDeleteBudget(env) {
  const allowance = retentionDailyRows(env);
  return { allowance, dayMax: Math.min(retentionDayMax(env), allowance) };
}
async function usageMaintenance(env, nowMs) {
  const db = env.USAGE_DB;
  if (!db) return;
  const now = nowMs || Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  let failed = false;
  try { await usageRetention(env, db, now, day); } catch (e) { failed = true; console.error('usage_retention_fail'); }
  try { await usageSweep(env, db, now, day); } catch (e) { failed = true; console.error('usage_sweep_fail'); }
  try { await usageErasePending(db, now, usageDeleteBudget(env), USAGE_ERASE_STEPS); } catch (e) { failed = true; console.error('usage_pending_erase_fail'); }
  return !failed;
}
/* The day's last cron tick: wrangler.toml runs the cron every 15 minutes. */
const USAGE_LAST_TICK_MS = 15 * 60000;
async function usageRetention(env, db, now, day) {
  const meta = {};
  const eraseKey = usageCeilingKey('erase', day);
  for (const r of ((await db.prepare("SELECT key, value FROM usage_meta WHERE key IN ('retention_day', 'retention_rows', ?)").bind(eraseKey).all()).results) || []) meta[r.key] = r.value;
  if (meta.retention_day === day) return;
  /* Retention's part of the day is retentionDayMax, less what it has deleted so far that UTC day
     ('YYYY-MM-DD:n'). The rest of the allowance is the erasures' floor, and it is not touched before the
     day's last tick, so an erasure asked for during a backlog still finds it (SE-V2). From the last tick
     retention takes what the erasures left of it, through their own counter in one atomic statement
     (takeSlots: if an erasure has taken some since the read above, retention takes none), so the two
     never pass the allowance together (SE-V3), and a backlog drains at the whole of it. */
  const spent = usageRetentionSpent(meta.retention_rows, day);
  const budget = usageDeleteBudget(env), floor = budget.allowance - budget.dayMax;
  let maxRows = budget.dayMax - spent;
  if (now >= Date.parse(day + 'T00:00:00Z') + 86400000 - USAGE_LAST_TICK_MS) {
    const unused = floor - (Number(meta[eraseKey]) || 0);
    if (unused > 0 && await usageTakeSlots(db, 'erase', day, unused, floor, now)) maxRows += unused;
  }
  if (maxRows <= 0) { console.log('usage_retention_allowance_spent'); return; }
  const r = await usageRunRetention(db, now, { statements: USAGE_RETENTION_STATEMENTS, maxRows });
  const put = (k, v) => db.prepare('INSERT INTO usage_meta (key, value, at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at').bind(k, v, now);
  const marks = [put('retention_rows', day + ':' + (spent + r.total))];
  if (r.drained) marks.push(put('retention_day', day));
  await db.batch(marks);
  console.log('usage_retention', JSON.stringify(r));
}
async function usageSweep(env, db, now, day) {
  if (new Date(now).getUTCDay() !== 0) return;
  const swept = await db.prepare("SELECT value FROM usage_meta WHERE key = 'sweep_day'").first();
  if (swept && swept.value === day) return;
  if (!env.FIREBASE_SERVICE_ACCOUNT) return;
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const token = await getAccessToken(sa, OAUTH_SCOPE);
  const api = 'https://identitytoolkit.googleapis.com/v1/projects/' + FS_PROJECT;
  const exists = async (uids) => {
    const r = await fetch(api + '/accounts:lookup', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ localId: uids }) });
    if (!r.ok) throw new Error('lookup_' + r.status);
    const j = await r.json();
    return { known: new Set(((j && j.users) || []).map((x) => x.localId)) };
  };
  const marked = await usageOrphanSweep(db, exists, now, 100);
  await db.prepare("INSERT INTO usage_meta (key, value, at) VALUES ('sweep_day', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at").bind(day, now).run();
  console.log('usage_sweep', marked);
}
// Test hooks, same pattern as __purge: test/usage-erasure.test.js checks the D1 write arithmetic against
// retentionDailyRows, and test/usage-route.test.js counts the membership ceiling's writes through usageMembership.
export const __usage = { retentionDailyRows, retentionDayMax, usageMembership: (env, uid, now) => usageMembership(env, uid, now) };

/* The person's feedback notes go with their account (§10): they hold their address, name and a raw
   user agent, and they were written to the team. Query on uid with the master service account, then
   delete what came back in ONE documents:commit (500 writes, Firestore's most per commit), and repeat
   while a full page comes back, at most FEEDBACK_ROUNDS commits: two subrequests per 500 notes, never one
   per note (one per note let 38 planted notes use up the purge's 50-subrequest budget before the hubs).
   Notes still there after the last commit throw, so the purge answers 500 and logs it. */
const FEEDBACK_PAGE = 500, FEEDBACK_ROUNDS = 8;
async function deleteFeedbackOf(env, uid) {
  if (!env.FIREBASE_SERVICE_ACCOUNT || !uid) return 0;
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const token = await getAccessToken(sa, 'https://www.googleapis.com/auth/datastore');
  const base = 'https://firestore.googleapis.com/v1/projects/' + FS_PROJECT + '/databases/(default)/documents';
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  let n = 0;
  for (let round = 0; ; round++) {
    const r = await fetch(base + ':runQuery', {
      method: 'POST', headers,
      body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'feedback' }], where: { fieldFilter: { field: { fieldPath: 'uid' }, op: 'EQUAL', value: { stringValue: uid } } }, select: { fields: [{ fieldPath: 'uid' }] }, limit: FEEDBACK_PAGE } }),
    });
    if (!r.ok) throw new Error('feedback_query_' + r.status);
    const names = ((await r.json()) || []).map((x) => x && x.document && x.document.name).filter(Boolean);
    if (!names.length) return n;
    if (round === FEEDBACK_ROUNDS) throw new Error('feedback_more');
    // No precondition: deleting a note that is already gone is a success, and nothing here may wait on it.
    const c = await fetch(base + ':commit', { method: 'POST', headers, body: JSON.stringify({ writes: names.map((name) => ({ delete: name })) }) });
    if (!c.ok) throw new Error('feedback_commit_' + c.status);
    n += names.length;
    if (names.length < FEEDBACK_PAGE) return n;
  }
}

/* The certificates Android trusts to open Cubby links in the app: ANDROID_CERT_SHA256 (wrangler.toml), public
   SHA-256 fingerprints separated by commas. One bad entry refuses the whole file: Android caches this answer, so a
   404 is better than a list that quietly leaves out the key an install was signed with. */
function assetLinks(env) {
  const fps = String(env.ANDROID_CERT_SHA256 || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!fps.length || !fps.every((x) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x))) return new Response('not found', { status: 404 });
  return new Response(JSON.stringify([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: 'com.littlecubby.app', sha256_cert_fingerprints: fps },
  }]), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' } });
}

export default {
  async scheduled(event, env) {
    /* The funnel has a cron of its own (wrangler.toml), so its subrequests are never shared: Workers Free
       allows 50 per invocation, and on the 15-minute tick the canary, push and purge already spend about 26
       before anything else runs. Nothing else runs on this one. */
    if (event && event.cron === FUNNEL_CRON) {
      try { await runFunnelSnapshot(env); } catch (e) { console.error('funnel_snapshot_throw', (e && e.message) || String(e)); }
      try { await maybeSendFunnelDigest(env); } catch (e) { console.error('funnel_digest_throw', (e && e.message) || String(e)); }
      return;
    }
    try { await sendPushReminders(env); } catch (e) { console.error('push_cron_fail', (e && e.message) || String(e)); }
    // Independent of push: a failure to send a reminder must never postpone an erasure someone asked
    // for, and vice versa.
    try { await purgeDeletedHouseholds(env); } catch (e) { console.error('purge_cron_fail', (e && e.message) || String(e)); }
    /* Third and independent: whether a parent can actually get a sign-in code right now. */
    try { await signinCanary(env); } catch (e) { console.error('signin_canary_fail', (e && e.message) || String(e)); }
    /* The daily funnel snapshot and Monday's digest run on FUNNEL_CRON, above, not here.
       Fourth and independent: pending household usage erasures and retention, every tick until the
       day's retention is done (usageMaintenance), and the orphan sweep on Sundays. */
    try { await usageMaintenance(env); } catch (e) { console.error('usage_maintenance_throw'); }
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    /* ONE BODY CAP FOR EVERY API ROUTE, here so that a new route cannot forget it. Thirteen routes read
       request.json() with no limit, so one caller could make the Worker buffer and parse megabytes. The
       largest honest body is an ID token and an address, about 2 KB. /api/usage and /api/step keep their own
       smaller caps, and answer some requests before reading a body at all. A GET or HEAD is passed through as it
       came: no route reads its body, and a Request cannot be rebuilt with one (the constructor throws). */
    if (url.pathname.startsWith('/api/') && request.body && request.method !== 'GET' && request.method !== 'HEAD' && url.pathname !== '/api/usage' && url.pathname !== '/api/step') {
      let raw; try { raw = await usageReadCapped(request, API_BODY_MAX); } catch (e) { return json({ error: 'bad_request' }, 400); }
      if (raw === null) return json({ error: 'too_large' }, 413);
      request = new Request(request.url, { method: request.method, headers: request.headers, body: raw });
    }
    // Apple universal links. When Cubby is installed, iOS opens the APP (not Safari) for these paths —
    // so an email sign-in link taps straight into the wrapper (finishing in the webview's own storage
    // instead of Safari's, which is the whole reason email couldn't complete in the app), and a
    // /app/?go=… deep link opens the installed app. Must be application/json, no redirect, no auth.
    // Served for both the modern and legacy filenames iOS may request.
    if (url.pathname === '/.well-known/apple-app-site-association' || url.pathname === '/apple-app-site-association') {
      return new Response(JSON.stringify({
        applinks: {
          details: [{
            appIDs: ['F5NVQV7NVB.com.littlecubby.app'],
            // /app/* = the app itself + deep links; /__/auth/action = the email sign-in link the worker
            // mints. Query strings are ignored for matching, so the oobCode still rides along.
            components: [
              { '/': '/app/*' },
              { '/': '/__/auth/action', comment: 'email sign-in link' }
            ]
          }]
        }
      }), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' } });
    }
    // Android App Links: the same job for the Android app (its manifest claims /app/ and /__/auth/action).
    if (url.pathname === '/.well-known/assetlinks.json') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
      return assetLinks(env);
    }
    if (url.pathname === '/api/invite-peek') {
      if (request.method !== 'GET') return new Response('method not allowed', { status: 405 });
      return invitePeek(request, env, url);
    }
    if (url.pathname === '/api/send-invite') {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
      return sendInviteEmail(request, env, url);
    }
    /* The code path, for containers a link cannot come back to. Kept as its own route rather than a
       mode on send-signin-link, so the working link path is untouched. */
    /* The dead man's switch. Public and unauthenticated so an external uptime monitor can poll it;
       it says whether sign-in works and how long ago that was last true, and nothing else. */
    /* Anonymous funnel steps. See recordStep. */
    if (url.pathname === '/api/usage') {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
      return usageRoute(request, env);
    }
    if (url.pathname === '/api/step') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      return recordStep(request, env);
    }
    if (url.pathname === '/api/canary') {
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      return canaryStatus(env);
    }
    if (url.pathname === '/api/signin-code') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      return sendSigninCode(request, env);
    }
    if (url.pathname === '/api/signin-verify') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      return verifySigninCode(request, env);
    }
    /* What became of a sign-in email: asked by the app while she waits for it (signinMailState). */
    if (url.pathname === '/api/signin-status') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      return signinStatus(request, env);
    }
    if (url.pathname === '/api/send-signin-link') {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
      return sendSigninLink(request, env);
    }
    if (url.pathname === '/api/newsletter') {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
      return newsletterSignup(request, env);
    }
    /* Redeem a dose ticket. The whole request body is {"n":"<ticket>"} and nothing else, which is
       the property the safety argument rests on: the caller cannot choose the medicine, the baby,
       the household or the time. Who, where, which medicine and which dose time come out of a
       signature this Worker made; what the medicine IS comes out of the family's own record.

       A signature is not a membership. The service account writes past the events rule (uid in
       members), so this route has to ask that rule's question itself, fresh, on every redeem: a
       ticket minted before someone was removed, or minted for a stranger before the cron checked,
       stays valid for six hours after its dose. Every refusal is the same 401; a read that fails is
       a 503 and writes nothing.

       Idempotent per person by construction: the document id is dose-<medId>-<dueTs>-<uid>, so a
       duplicate delivery, a retry or a double tap from one person address the SAME document, and
       Firestore's documentId= create answers ALREADY_EXISTS, which is success here ("already logged").
       The charter says never auto-log a dose; the flip side of a button that logs one is that a tap is
       a dose the parent says she gave, so it is always saved. Two people acting on one reminder are two
       doses, and a dose already in this slot (logged in the app, or by the other parent) is reported
       back as facts for the notification, the same way logDose shows it in the app. */
    if (url.pathname === '/api/dose') {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
      /* Per IP, before anything costs a token or a read. A tap is one request. Fails open if the
         limiter itself is unavailable, like every other limiter here; the checks below still hold. */
      const limiter = env.DOSE_RATE_LIMITER || env.SIGNIN_RATE_LIMITER;
      if (await rateLimited(limiter, 'dose:' + clientIpKey(request), 'dose')) return json({ error: 'rate' }, 429);
      if (!env.FIREBASE_SERVICE_ACCOUNT) return json({ error: 'server_config' }, 500);
      let sa; try { sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT); } catch (e) { return json({ error: 'server_config' }, 500); }
      let body = null; try { body = await request.json(); } catch (e) {}
      const c = await readDoseTicket(sa, (body && body.n) || '');
      // One message for every rejection: a caller learns whether their ticket worked, never why not.
      if (!c) return json({ error: 'bad_ticket' }, 401);

      const token = await getAccessToken(sa, 'https://www.googleapis.com/auth/datastore');
      const base = 'https://firestore.googleapis.com/v1/projects/' + FS_PROJECT + '/databases/(default)/documents';

      const hh = await fsGetStrict(base, token, '/households/' + encodeURIComponent(String(c.h)),
        ['members', 'deleteAfter', 'app.meds', 'app.babies']);
      if (!hh.ok) {
        if (hh.status !== 404) return json({ error: 'unavailable' }, 503);
        return json({ error: 'bad_ticket' }, 401);
      }
      const hf = hh.doc.fields || {};
      if (hf.deleteAfter) return json({ error: 'bad_ticket' }, 401);
      if (!_isCarer(hf, c.u)) return json({ error: 'bad_ticket' }, 401);
      const appF = (hf.app && hf.app.mapValue && hf.app.mapValue.fields) || {};
      const med = _fsMaps(appF.meds).find(m => _fsStr(m.id) === String(c.m));
      if (!med) return json({ error: 'bad_ticket' }, 401);
      if (!_fsMaps(appF.babies).some(b => _fsStr(b.id) === String(c.b))) return json({ error: 'bad_ticket' }, 401);
      // A medicine pinned to one child is that child's (commitDose: m.babyId || activeBabyId).
      const medBaby = _fsStr(med.babyId);
      if (medBaby && medBaby !== String(c.b)) return json({ error: 'bad_ticket' }, 401);

      const now = Date.now();
      /* ALWAYS SAVE the dose the parent says she gave. Refusing is the dangerous failure: told "Dose
         logged" over nothing saved, she moves on, and a partner who sees no dose gives another. The first
         version refused any tap less than one interval after the last dose, measured from the TAP; the
         reminder fires about 30 minutes before the dose is due, so it refused every on-schedule tap
         (docs/postmortems/2026-11-20-dose-button-saved-nothing.md).
         The one question left is what to SAY: does another dose of this medicine for this child already
         sit in this slot? A dose belongs to the slot it is nearer: after due - interval/2, for every-X and
         daily alike. Not "just after the dose that set this due time": a phone's push.due is projected
         from the last dose IT synced and a Worker write never re-syncs it, so the previous slot's dose is
         wherever the parent really logged it, usually a few minutes after its due. Anchoring there said
         "Two doses logged" at every reminder after a late tap (release review, 2026-11-20). The answer is
         facts for the notification, never a refusal, and a failed read only loses the note. */
      let earlier = 0;
      const iv = _medIntervalMs(med);
      const due = Number(c.t) || now;
      if (iv > 0) {
        const since = due - iv / 2;
        const recent = await fsRecentEvents(base, token, String(c.h), Math.min(since, now));
        if (recent.ok) {
          for (const d of recent.docs) {
            const f = d.fields || {};
            const t = _fsNum(f.time);
            if (_fsStr(f.type) === 'medicine' && _fsStr(f.medId) === String(c.m)
              && _fsStr(f.babyId) === String(c.b)
              && !(f.deleted && f.deleted.booleanValue === true)
              && t != null && t >= since && t <= now && t > earlier) earlier = t;
          }
          if (!earlier && recent.docs.length >= DOSE_RECENT_LIMIT) console.error('dose_earlier_partial');
        } else console.error('dose_earlier_unread');
      }

      /* One id per dose time AND per person. A double tap, a retry or a redelivered push from the same
         person addresses the same document and counts once (ALREADY_EXISTS is success, and honest:
         "Already logged"). Two people acting on one reminder are two doses, and both are saved. */
      const docId = 'dose-' + c.m + '-' + (Number(c.t) || 0) + '-' + c.u;
      /* `time` is NOW, not the dose time. commitDose() does the same, and it is what a doctor report
         needs: when the dose was actually given, not when it was scheduled. `id` is set equal to the
         document id because the client's listener does data.id = doc.id and keys its known-events map
         off it, so matching them keeps the client's own diff-push a no-op instead of a rewrite.
         Name, dose and unit are the family's (app.meds), never the ticket's, which carried whatever
         the user doc it was minted from said. */
      const fields = {
        id: { stringValue: docId }, authorId: { stringValue: String(c.u) },
        type: { stringValue: 'medicine' }, medId: { stringValue: String(c.m) },
        medName: { stringValue: _fsScalar(med.name) || 'Medicine' },
        dose: { stringValue: _fsScalar(med.dose) }, unit: { stringValue: _fsScalar(med.unit) },
        time: { integerValue: String(now) }, babyId: { stringValue: String(c.b) },
        via: { stringValue: 'notification' }
      };
      const r = await fetch(base + '/households/' + encodeURIComponent(String(c.h)) + '/events?documentId=' + encodeURIComponent(docId), {
        method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ fields })
      });
      if (r.ok) return json(earlier ? { ok: true, at: now, earlier } : { ok: true, at: now });
      const txt = await r.text();
      if (r.status === 409 || /ALREADY_EXISTS/.test(txt)) return json({ ok: true, already: true });
      console.error('dose_write_fail', r.status, txt.slice(0, 200));
      return json({ error: 'write_failed' }, 502);
    }

    if (url.pathname === '/api/health') {
      // Each call reads D1, whose daily allowance the games and account deletion share.
      if (await rateLimited(env.STEP_RATE_LIMITER, 'health:' + clientIpKey(request), 'health')) return json({ error: 'rate' }, 429);
      const now = Date.now();
      let cron = null;
      if (env.GAMES_DB) {
        try {
          const r = await env.GAMES_DB.prepare("SELECT value,updated_at FROM ops_state WHERE key='push_last_run'").first();
          if (r) { let s = {}; try { s = JSON.parse(r.value || '{}'); } catch (e) {} cron = { at: r.updated_at, ageMin: Math.round((now - r.updated_at) / 60000), ...s }; }
        } catch (e) {}
      }
      // Cron fires every 15 min; flag unhealthy if the last success is older than an hour.
      // Healthy has to mean RECENT **and** SUCCESSFUL. It used to mean only recent, which is exactly
      // how a cron that was 403-ing on every single run still reported healthy: the old push loop
      // swallowed a failed /users fetch with `break` and then logged `users: 0`, which reads as
      // "nobody had a reminder due" rather than "we never got to look". A heartbeat that cannot go
      // red is not a heartbeat.
      const cronFresh = cron ? (now - cron.at) < 60 * 60000 : null;
      /* A run that queued reminders and delivered NONE is not healthy, however cleanly it finished.
         Before this, a tick where every FCM call failed logged {due:40, sent:0, userErrors:0} and
         still reported cronHealthy:true, which is exactly how the July silent-403 went unnoticed for
         weeks. `failed` is only present on runs from this version onward, so an older record without
         it keeps the old meaning rather than reading as a new failure. */
      const cronDelivering = cron ? !(cron.failed > 0 && cron.sent === 0) : true;
      const cronHealthy = cron ? !!(cronFresh && !cron.queryError && cron.fallback !== 'failed' && cronDelivering) : null;
      /* Public, so it says whether reminders are running and how long ago, never how many were sent: that is
         a usage number. The counts are in the push_run log line and in ops_state. */
      return json({ ok: true, time: now, cron: cron && { ageMin: cron.ageMin }, cronHealthy, cronFresh, cronDelivering });
    }
    // Account deletion reaches into D1, which Firestore rules cannot govern: the guessing-game hubs
    // are keyed by Firebase uid. The client calls this while still signed in; we verify the token
    // ourselves and delete only rows owned by that exact uid.
    if (url.pathname === '/api/account/purge') {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
      return purgeAccountData(request, env);
    }
    if (url.pathname.startsWith('/api/game/')) {
      return gameRoute(request, env, url);
    }
    if (url.pathname.startsWith('/api/hub/')) {
      return hubRoute(request, env, url);
    }
    if (url.pathname === '/g' || url.pathname.startsWith('/g/')) {
      // Standalone guest page for any /g/<code>; the page reads the code from its own path.
      return env.ASSETS.fetch(new Request(new URL('/g/index.html', url), { headers: request.headers }));
    }
    if (url.pathname.startsWith('/__/')) {
      const upstream = new URL(url.pathname + url.search, 'https://little-log-a9caa.firebaseapp.com');
      return fetch(new Request(upstream, request));
    }
    /* The one place every page and every 404 comes out, which is why the counter lives here rather
       than sprinkled through the routes. HTML navigations only: counting every icon and script would
       bury the signal we actually want under two orders of magnitude of noise. */
    const res = await env.ASSETS.fetch(request);
    try {
      if (ctx && request.method === 'GET'
        && /text\/html/i.test(res.headers.get('content-type') || '')) {
        ctx.waitUntil(recordPageView(env, request, url, res.status));
      }
    } catch (e) { console.error('pagecount_wrap_fail', (e && e.message) || String(e)); }
    return res;
  }
};
