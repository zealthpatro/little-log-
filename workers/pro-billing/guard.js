/* Who may start or manage a household's Pro, decided here and nowhere else (both billing Workers import it).

   A request must carry the caller's Firebase ID token. The Worker checks the token's signature against
   Google's published keys and its audience and issuer against this project, then reads the household
   with the service account and requires the caller to be one of its owners. Billing changes a shared
   setting, and in Cubby only an owner does that: firestore.rules draws the same line for invites and
   membership, and the app says "Only an owner can..." wherever it refuses. A caregiver who could start
   a plan could never manage it. Nothing a client sends names a customer or a subscription: the portal looks those
   up from households/{hid}.pro, which only the billing Worker writes.

   The Origin check stays in each Worker as well, for CORS. It is not the guard: any client that is not a
   browser can set it.

   Secrets: FIREBASE_SA_KEY (the service-account JSON as one line). Its project_id is the project the ID
   token must be minted for. */

const JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let _jwk = { keys: null, exp: 0 };

const b64urlToBytes = (s) => {
  const b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};
const b64urlToStr = (s) => new TextDecoder().decode(b64urlToBytes(s));

async function firebaseKeys() {
  const now = Date.now();
  if (_jwk.keys && now < _jwk.exp) return _jwk.keys;
  const r = await fetch(JWK_URL);
  if (!r.ok) throw new Error('jwk_fetch_' + r.status);
  const j = await r.json();
  const m = (r.headers.get('cache-control') || '').match(/max-age=(\d+)/);
  const map = {};
  (j.keys || []).forEach((k) => { if (k.kid) map[k.kid] = k; });
  _jwk = { keys: map, exp: now + (m ? parseInt(m[1], 10) * 1000 : 3600000) };
  return map;
}

/* The ID token, verified the way the root worker.js verifyFirebaseToken does. Returns { uid, email } or
   throws; every throw is a 401 to the caller, never a 500. */
export async function verifyIdToken(idToken, project) {
  if (!idToken || typeof idToken !== 'string' || idToken.length > 4096) throw new Error('no_token');
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('bad_token');
  let header, p;
  try { header = JSON.parse(b64urlToStr(parts[0])); } catch (e) { throw new Error('bad_token'); }
  if (!header || header.alg !== 'RS256' || !header.kid) throw new Error('bad_alg');
  const jwk = (await firebaseKeys())[header.kid];
  if (!jwk) throw new Error('unknown_kid');
  let ok = false;
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    ok = await crypto.subtle.verify({ name: 'RSASSA-PKCS1-v1_5' }, key, b64urlToBytes(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  } catch (e) { throw new Error('bad_sig'); }
  if (!ok) throw new Error('bad_sig');
  try { p = JSON.parse(b64urlToStr(parts[1])); } catch (e) { throw new Error('bad_token'); }
  const now = Math.floor(Date.now() / 1000), skew = 60;
  if (p.exp == null || p.exp + skew < now) throw new Error('expired');
  if (p.iat == null || p.iat - skew > now) throw new Error('future_iat');
  if (!project || p.aud !== project) throw new Error('bad_aud');
  if (p.iss !== 'https://securetoken.google.com/' + project) throw new Error('bad_iss');
  if (!p.sub || typeof p.sub !== 'string') throw new Error('no_sub');
  return { uid: p.sub, email: p.email_verified === true && typeof p.email === 'string' ? p.email : '' };
}

/* ---------- Google service-account token (RS256 JWT -> access token) ---------- */
export async function googleToken(sa) {
  const iat = Math.floor(Date.now() / 1000);
  const enc = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const header = enc(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = enc(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat, exp: iat + 3600
  }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der.buffer, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(header + '.' + claims));
  const jwt = header + '.' + claims + '.' + btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + jwt
  });
  const d = await r.json();
  if (!d.access_token) throw new Error('google token: ' + JSON.stringify(d));
  return d.access_token;
}

export function householdUrl(sa, hid) {
  return `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents/households/${encodeURIComponent(hid)}`;
}

/* The one door into /checkout and /portal. Reads { idToken, hid } from the JSON body and returns either
   { ok: true, uid, email, hid, sa, pro } (pro: the household's pro fields, decoded to strings) or
   { ok: false, status, error } for the Worker to send back. Every refusal names a reason and nothing
   else: whether a household exists is not told to someone outside it. */
export async function ownerOf(body, env) {
  let sa;
  try { sa = JSON.parse(env.FIREBASE_SA_KEY); } catch (e) { return { ok: false, status: 500, error: 'config' }; }
  const hid = body && body.hid;
  if (typeof hid !== 'string' || !/^[A-Za-z0-9_-]{4,80}$/.test(hid)) return { ok: false, status: 400, error: 'bad hid' };
  let who;
  try { who = await verifyIdToken(body.idToken, sa.project_id); } catch (e) { return { ok: false, status: 401, error: 'sign in' }; }
  const token = await googleToken(sa);
  const r = await fetch(householdUrl(sa, hid), { headers: { authorization: 'Bearer ' + token } });
  if (r.status === 404) return { ok: false, status: 403, error: 'not owner' };
  if (!r.ok) throw new Error('firestore read ' + r.status);
  const f = ((await r.json()) || {}).fields || {};
  const members = (f.members && f.members.mapValue && f.members.mapValue.fields) || {};
  const role = members[who.uid] && members[who.uid].stringValue;
  if (role !== 'owner') return { ok: false, status: 403, error: 'not owner' };
  const proF = (f.pro && f.pro.mapValue && f.pro.mapValue.fields) || {};
  const pro = {};
  Object.keys(proF).forEach((k) => { const v = proF[k]; pro[k] = v.stringValue != null ? v.stringValue : v.integerValue != null ? String(v.integerValue) : v.booleanValue != null ? String(v.booleanValue) : ''; });
  return { ok: true, uid: who.uid, email: who.email, hid, sa, pro };
}

