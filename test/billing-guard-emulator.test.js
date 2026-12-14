/* The Pro billing Workers answer only a signed-in owner of the household (T57, 4 Dec 2026).
 *
 * Both Workers in workers/pro-billing (Stripe and Lemon Squeezy) are driven through their real fetch
 * handlers against a REAL Firestore (the emulator), with households seeded in it. The ID tokens are
 * signed by a test key published at Google's key URL; the vendor APIs are recorded, never called.
 *
 *   A. /checkout: no token, a forged token, another project's token, an expired token, a stranger,
 *      a caregiver and a household that does not exist are all refused with no vendor call. An owner
 *      gets a checkout for HER household, under the email her sign-in carries, not one the body names.
 *   B. /portal: the customer or subscription comes from the household, never from the request. A
 *      stranger naming another family's customer is refused; an owner naming another family's
 *      customer gets her own; a household with no plan gets "no plan".
 *   C. Lemon Squeezy only: the webhook no longer stores a portal link where every member can read it.
 *   D. Every Worker in the folder that serves /checkout or /portal is one this file drives, so a
 *      third variant cannot ship untested.
 *   E. The app's two calls send { hid, idToken } and name no customer or email (BILLING_APP_FILE
 *      grades another tree's app/index.html).
 *
 * The owner rows are the companion: they prove the recorder sees vendor calls, so "no vendor call"
 * on the refusals can be trusted.
 *
 *   cd test && npx firebase-tools emulators:exec --only firestore --project demo-cubby 'node billing-guard-emulator.test.js [<workers dir>]'
 *
 * Pass a workers dir (or BILLING_WORKERS_DIR) to grade another tree's Workers: main before T57 must go red
 * in A, B and C.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const nodeCrypto = require('crypto');
const { pathToFileURL } = require('url');

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x) : '')); } };
const done = () => {
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'BILLING-GUARD-EMU: FAIL' : 'BILLING-GUARD-EMU: PASS');
  process.exit(fail ? 1 : 0);
};

const EMU = process.env.FIRESTORE_EMULATOR_HOST;
if (!EMU) { console.log('  FAIL FIRESTORE_EMULATOR_HOST is not set: this test needs the Firestore emulator'); fail++; done(); }
const ROOT = path.join(__dirname, '..');
const PICK = process.argv[2] || process.env.BILLING_WORKERS_DIR;   // grade another tree's Workers (the red control)
const DIR = PICK ? path.resolve(PICK) : path.join(ROOT, 'workers', 'pro-billing');
const WORKERS = [{ name: 'stripe', file: 'worker.js' }, { name: 'lemon squeezy', file: 'worker-lemonsqueezy.js' }];
const PROJECT = 'demo-cubby';
const DOCS = 'http://' + EMU + '/v1/projects/' + PROJECT + '/databases/(default)/documents';
const ADMIN = { authorization: 'Bearer owner' };
const ORIGIN = 'https://little-cubby.com';

// The Worker's own service account (its Google token is stubbed) and Google's ID-token signing key
const rsa = () => nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const saKey = rsa().privateKey.export({ type: 'pkcs8', format: 'pem' });
const SA = { project_id: PROJECT, client_email: 'billing@demo-cubby.iam.gserviceaccount.com', private_key: saKey };
const google = rsa(), forger = rsa();
const JWK = Object.assign(google.publicKey.export({ format: 'jwk' }), { kid: 'test-kid', alg: 'RS256', use: 'sig' });
const JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function mint(claims, key) {
  const head = b64u(JSON.stringify({ alg: 'RS256', kid: 'test-kid', typ: 'JWT' })) + '.' + b64u(JSON.stringify(claims));
  return head + '.' + b64u(nodeCrypto.sign('sha256', Buffer.from(head), key || google.privateKey));
}
const NOW = Math.floor(Date.now() / 1000);
const claimsFor = (uid, extra) => Object.assign({ iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, sub: uid, user_id: uid,
  iat: NOW - 10, exp: NOW + 3600, email: uid + '@example.test', email_verified: true }, extra || {});
const tokenFor = (uid, extra) => mint(claimsFor(uid, extra));

// Every outside call the Workers make, recorded; vendor calls answered with fixed fakes
const realFetch = globalThis.fetch;
let vendor = [];
globalThis.fetch = async (input, init) => {
  let url = String(input && input.url ? input.url : input);
  const body = init && init.body != null ? String(init.body) : '';
  const res = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' } });
  if (url === JWK_URL) return res({ keys: [JWK] });
  if (url.startsWith('https://oauth2.googleapis.com/token')) return res({ access_token: 't', expires_in: 3600 });
  if (url.startsWith('https://firestore.googleapis.com/v1/')) {
    url = url.replace('https://firestore.googleapis.com/v1/', 'http://' + EMU + '/v1/');
    return realFetch(url, Object.assign({}, init, { headers: Object.assign({}, (init && init.headers) || {}, ADMIN) }));
  }
  if (url.startsWith('https://api.stripe.com/v1/')) {
    const p = url.slice('https://api.stripe.com/v1/'.length);
    vendor.push({ url: p, body: decodeURIComponent(body) });
    if (p === 'checkout/sessions') return res({ url: 'https://checkout.stripe.test/s' });
    if (p === 'billing_portal/sessions') return res({ url: 'https://billing.stripe.test/p' });
    return res({ error: { message: 'unexpected ' + p } }, 400);
  }
  if (url.startsWith('https://api.lemonsqueezy.com/v1/')) {
    const p = url.slice('https://api.lemonsqueezy.com/v1/'.length);
    vendor.push({ url: p, body });
    if (p === 'checkouts') return res({ data: { attributes: { url: 'https://cubby.lemonsqueezy.test/checkout' } } });
    const m = p.match(/^subscriptions\/(\d+)$/);
    if (m) return res({ data: { attributes: { urls: { customer_portal: 'https://cubby.lemonsqueezy.test/portal/' + m[1] } } } });
    return res({ errors: ['unexpected ' + p] }, 400);
  }
  throw new Error('unexpected fetch ' + url);
};

const str = (s) => ({ stringValue: s });
const put = (id, fields) => realFetch(DOCS + '/households/' + id, { method: 'PATCH', headers: Object.assign({ 'content-type': 'application/json' }, ADMIN), body: JSON.stringify({ fields }) });
const get = async (id) => { const r = await realFetch(DOCS + '/households/' + id, { headers: ADMIN }); return r.ok ? (await r.json()).fields : null; };
const members = (m) => ({ mapValue: { fields: Object.fromEntries(Object.entries(m).map(([u, r]) => [u, str(r)])) } });
const pro = (customer, subId) => ({ mapValue: { fields: { active: { booleanValue: true }, status: str('active'), customer: str(customer), subId: str(subId) } } });

const ENV = {
  FIREBASE_SA_KEY: JSON.stringify(SA), ALLOWED_ORIGINS: ORIGIN,
  STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_PRICE_ID: 'price_fake', STRIPE_WEBHOOK_SECRET: 'whsec_fake',
  LEMONSQUEEZY_API_KEY: 'ls_fake', LS_STORE_ID: '1', LS_VARIANT_MONTHLY: '11', LS_VARIANT_ANNUAL: '12', LS_WEBHOOK_SECRET: 'ls_whsec_fake',
};
async function call(worker, route, body, headers) {
  vendor = [];
  const req = new Request('https://billing.test' + route, { method: 'POST', headers: Object.assign({ origin: ORIGIN, 'content-type': 'application/json' }, headers || {}),
    body: typeof body === 'string' ? body : JSON.stringify(body) });
  const origErr = console.error; console.error = () => {};
  let r; try { r = await worker.fetch(req, ENV); } finally { console.error = origErr; }
  let d = null; try { d = await r.json(); } catch (e) {}
  return { status: r.status, d, vendor: vendor.slice() };
}

(async () => {
  console.log('grading the Workers in ' + DIR);
  // Households: hA has an owner and a caregiver and a plan; hB is another family with a plan; hC has no plan
  await put('hA_family', { members: members({ ownA: 'owner', careA: 'caregiver' }), pro: pro('cus_AAAA', '101') });
  await put('hB_family', { members: members({ ownB: 'owner' }), pro: pro('cus_BBBB', '202') });
  await put('hC_family', { members: members({ ownC: 'owner' }) });

  for (const w of WORKERS) {
    const worker = (await import(pathToFileURL(path.join(DIR, w.file)).href)).default;
    const ls = w.name === 'lemon squeezy';
    const refused = (r, status) => r.status === status && r.vendor.length === 0 && !(r.d && r.d.url);
    const show = (r) => ({ status: r.status, d: r.d, vendor: r.vendor.map((v) => v.url) });

    console.log('\n' + w.name + ' A. /checkout answers only an owner');
    const base = { hid: 'hA_family', plan: 'monthly', origin: ORIGIN, email: 'someone-else@example.test' };
    let r = await call(worker, '/checkout', base);
    ok(w.name + ': no sign-in is refused (401) and nothing reaches the vendor', refused(r, 401), show(r));
    r = await call(worker, '/checkout', Object.assign({ idToken: mint(claimsFor('ownA'), forger.privateKey) }, base));
    ok(w.name + ': a token signed by anyone but Google is refused (401)', refused(r, 401), show(r));
    r = await call(worker, '/checkout', Object.assign({ idToken: tokenFor('ownA', { aud: 'other-app', iss: 'https://securetoken.google.com/other-app' }) }, base));
    ok(w.name + ': a token for another Firebase project is refused (401)', refused(r, 401), show(r));
    r = await call(worker, '/checkout', Object.assign({ idToken: tokenFor('ownA', { iat: NOW - 7200, exp: NOW - 3600 }) }, base));
    ok(w.name + ': an expired token is refused (401)', refused(r, 401), show(r));
    r = await call(worker, '/checkout', Object.assign({ idToken: tokenFor('ownB') }, base));
    ok(w.name + ': a signed-in stranger is refused (403) for another family', refused(r, 403), show(r));
    r = await call(worker, '/checkout', Object.assign({ idToken: tokenFor('careA') }, base));
    ok(w.name + ': a caregiver is refused (403): only an owner starts a plan', refused(r, 403), show(r));
    r = await call(worker, '/checkout', Object.assign({}, base, { hid: 'hZ_nobody', idToken: tokenFor('ownA') }));
    ok(w.name + ': a household that does not exist reads the same as a stranger (403)', refused(r, 403), show(r));
    r = await call(worker, '/checkout', Object.assign({ idToken: tokenFor('ownA') }, base));
    const ck = r.vendor[0] || { body: '' };
    ok(w.name + ': the owner gets a checkout (the companion: the recorder sees vendor calls)', r.status === 200 && r.d && /^https:\/\//.test(r.d.url) && r.vendor.length === 1, show(r));
    ok(w.name + ': the checkout is for her household', ck.body.includes('hA_family'), ck.body.slice(0, 300));
    ok(w.name + ': under the email her sign-in carries, never one the body names', ck.body.includes('ownA@example.test') && !ck.body.includes('someone-else@example.test'), ck.body.slice(0, 300));
    if (ls) ok(w.name + ': the plan she picked still picks the variant', /"variants","id":"11"/.test(ck.body.replace(/\s/g, '')), ck.body.slice(0, 400));
    r = await call(worker, '/checkout', Object.assign({ idToken: tokenFor('ownA', { email: 'not-yet@example.test', email_verified: false }) }, base));
    ok(w.name + ': an email her sign-in has not verified is not passed on', r.status === 200 && r.vendor.length === 1 && !r.vendor[0].body.includes('not-yet@example.test') && !r.vendor[0].body.includes('someone-else@example.test'), show(r));

    console.log('\n' + w.name + ' B. /portal: the plan comes from the household, never the request');
    const asks = { customer: 'cus_AAAA', subId: '101', origin: ORIGIN };
    r = await call(worker, '/portal', Object.assign({ hid: 'hA_family' }, asks));
    ok(w.name + ': no sign-in is refused (401)', refused(r, 401), show(r));
    r = await call(worker, '/portal', Object.assign({ hid: 'hA_family', idToken: tokenFor('ownB') }, asks));
    ok(w.name + ': a stranger naming another family\'s plan is refused (403)', refused(r, 403), show(r));
    r = await call(worker, '/portal', Object.assign({ hid: 'hA_family', idToken: tokenFor('careA') }, asks));
    ok(w.name + ': a caregiver is refused (403): only an owner manages the plan', refused(r, 403), show(r));
    r = await call(worker, '/portal', Object.assign({ hid: 'hB_family', idToken: tokenFor('ownB') }, asks));
    const pt = r.vendor[0] || { url: '', body: '' };
    ok(w.name + ': an owner naming ANOTHER family\'s plan gets her own', r.status === 200 && r.d && /^https:\/\//.test(r.d.url)
      && (ls ? pt.url === 'subscriptions/202' : pt.body.includes('customer=cus_BBBB') && !pt.body.includes('cus_AAAA')), show(r));
    r = await call(worker, '/portal', { hid: 'hC_family', idToken: tokenFor('ownC') });
    ok(w.name + ': a household with no plan gets "no plan" (404) and no vendor call', refused(r, 404), show(r));

    if (ls) {
      console.log('\n' + w.name + ' C. the webhook keeps no portal link in the household');
      const payload = JSON.stringify({ meta: { event_name: 'subscription_updated', custom_data: { hid: 'hC_family' } },
        data: { type: 'subscriptions', id: '303', attributes: { status: 'active', customer_id: 77, renews_at: '2027-01-04T00:00:00Z', urls: { customer_portal: 'https://cubby.lemonsqueezy.test/portal/303?signature=secret' } } } });
      const sig = nodeCrypto.createHmac('sha256', ENV.LS_WEBHOOK_SECRET).update(payload).digest('hex');
      r = await call(worker, '/webhook', payload, { 'x-signature': sig });
      const doc = await get('hC_family');
      const p = (doc && doc.pro && doc.pro.mapValue && doc.pro.mapValue.fields) || {};
      ok(w.name + ': the signed webhook wrote the plan (the companion: the write happened)', r.status === 200 && p.subId && p.subId.stringValue === '303', { status: r.status, pro: Object.keys(p) });
      ok(w.name + ': and stored no portal link every member could read', !('portalUrl' in p) && !JSON.stringify(p).includes('signature=secret'), Object.keys(p));
      r = await call(worker, '/portal', { hid: 'hC_family', idToken: tokenFor('ownC') });
      ok(w.name + ': the owner still reaches her portal, fetched fresh', r.status === 200 && r.d && r.d.url === 'https://cubby.lemonsqueezy.test/portal/303', show(r));
    }
  }

  console.log('\nD. every billing Worker in the folder is one this file drives');
  const routed = fs.readdirSync(DIR).filter((f) => /\.js$/.test(f) && /['"]\/(checkout|portal)['"]/.test(fs.readFileSync(path.join(DIR, f), 'utf8')));
  ok('the matcher finds the two Workers this file drives (the companion)', WORKERS.every((w) => routed.includes(w.file)), routed);
  ok('no Worker serves /checkout or /portal without being driven here', routed.every((f) => WORKERS.some((w) => w.file === f)), routed);

  console.log('\nE. the app sends what the Workers now ask for: the household and the sign-in, nothing else');
  const APP = process.env.BILLING_APP_FILE || path.join(ROOT, 'app', 'index.html');
  const html = fs.readFileSync(APP, 'utf8');
  const fnSrc = (name) => { const i = html.indexOf('async function ' + name + '('); return i < 0 ? '' : html.slice(i, html.indexOf('\n}\n', i)); };
  for (const name of ['startProCheckout', 'openProPortal']) {
    const m = fnSrc(name).match(/body:\s*JSON\.stringify\(\{([^}]*)\}\)/), b = m ? m[1].replace(/\s+/g, ' ') : '';
    ok(name + ' posts a body the matcher can read (the companion)', b.length > 0, fnSrc(name).slice(0, 120));
    ok(name + ' sends the household and the sign-in (hid, idToken)', /\bhid\b/.test(b) && /\bidToken\b/.test(b), b);
    ok(name + ' names no customer and no email: the Worker takes both from its own records', !/\bcustomer\b|\bemail\b/.test(b), b);
  }
  done();
})().catch((e) => { console.log('  FAIL threw: ' + (e && e.stack || e)); fail++; done(); });
