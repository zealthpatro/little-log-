/* The Paddle billing Worker on the REAL runtime: worker-paddle.js inside workerd (the repo's pinned Miniflare,
 * local and offline), through workers/pro-billing/dev/paddle-miniflare.mjs. paddle-core.test.js and
 * tools/pay_page_check.js judge the same code in Node; this proves what only workerd can say: the module graph
 * loads as wrangler would bundle it, workerd's own Request, Response, Headers and crypto give the same bytes and
 * headers, and workerd's console carries exactly the log lines the code means to write.
 *
 * Section 1 (Paddle plan PR1b), the pay host's static routes:
 *   a. GET / and GET /done answer this tree's pay-page.js strings byte for byte, HEAD answers 200, and
 *      /health answers exactly the switches and this tree's page id; none of them makes a subrequest;
 *   b. EVERY answer, the 404s, the 405s, a 413, a 415, a 400 and a 503 included, carries exactly the header
 *      table below and this tree's strict policy (paddle-core cspHeaders with PAGE_CSS's hash), and no
 *      report-only policy and no CORS header; asking for the routes later steps add (checkout, portal,
 *      webhook) is a 404 like any other path;
 *   c. a switch this build does not serve (PAY_PAGE "on", or SELLING missing) changes no page: /health answers
 *      503 naming it, and / is still the strict page;
 *   d. /csp-report: a legacy report and a Reporting API batch each log `csp_report <directive> <origin>` and
 *      nothing of the blocked path or query or the page's own address; more than ten reports log ten lines;
 *      past 8 KB is a 413 whether the length is declared or streamed, and is never parsed;
 *   e. across the whole run: no subrequest, nothing refused, no socket beyond loopback, and every line workerd
 *      logged is a csp_report line.
 *
 *   node test/paddle-workerd.test.js              (WEB_PORT is workerd's port)
 *   node test/paddle-workerd.test.js --self-test  (gate paddle-workerd, emulator tier) then each break in MUTANTS,
 *                                                  in a temp copy of workers/pro-billing, must turn a named row red
 *   PADDLE_WORKERD_FROM=<dir>                     grade the Worker in <dir>/workers/pro-billing instead, against
 *                                                  this tree's strings and table
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SELF = process.argv.includes('--self-test');
const FROM = process.env.PADDLE_WORKERD_FROM ? path.resolve(process.env.PADDLE_WORKERD_FROM) : ROOT;
const BASE = 'https://pay.little-cubby.com';

/* The header table every answer carries besides the policy, pinned here rather than read from the router, so a
   change to the router's table is a change to this file too. */
const TABLE = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'strict-transport-security': 'max-age=31536000',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), usb=()',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex',
};

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 400) : '')); } };

/* Each break, in a temp copy of workers/pro-billing, and the row it must turn red: [label, file, from, to, row]. */
const MUTANTS = [
  ['a 404 answered without the headers', 'worker-paddle.js', '    return secure(res);', '    return res.status === 404 ? res : secure(res);', 'carries exactly the table and this tree\'s strict policy'],
  ['x-robots-tag dropped from the table', 'worker-paddle.js', "  'x-robots-tag': 'noindex',\n", '', 'carries exactly the table and this tree\'s strict policy'],
  ['a report-only policy beside the enforced one on errors', 'worker-paddle.js', '  else h.set(\'content-security-policy\', DENY_ALL);',
    "  else h.set('content-security-policy', DENY_ALL);\n  if (res.status >= 400) h.set('content-security-policy-report-only', \"default-src 'none'\");", 'carries exactly the table and this tree\'s strict policy'],
  ['a 405 with no Allow header', 'worker-paddle.js', "r.headers.set('allow', allow);", '', 'POST / is 405 (Allow: GET, HEAD)'],
  ['HEAD refused', 'worker-paddle.js', "const read = m === 'GET' || m === 'HEAD';", "const read = m === 'GET';", 'HEAD / is 200 html'],
  ['a switch the build does not serve passed as ok', 'worker-paddle.js', '  const bad = unbuilt(env);', '  const bad = [];', 'PAY_PAGE "on": /health is 503 naming PAY_PAGE'],
  ['a switch the build does not serve takes the page down', 'worker-paddle.js', "  if (pathname === '/' || pathname === '/done') {", "  if (unbuilt(env).length) return text('Unavailable', 503);\n  if (pathname === '/' || pathname === '/done') {", 'PAY_PAGE "on": / is still this tree\'s strict product page'],
  ['a report logged with its body', 'worker-paddle.js', '  for (const line of r.lines) console.log(line);', '  for (const line of r.lines) console.log(line + \' \' + new TextDecoder().decode(body).slice(0, 60));', 'a legacy report is 204 and logs exactly'],
  ['every request logged', 'worker-paddle.js', '    let res;', "    let res; console.log('pay_req ' + request.url);", 'is a csp_report line'],
  ['/health asking another host', 'worker-paddle.js', '  const bad = unbuilt(env);', "  const bad = unbuilt(env); await fetch('https://example.com/ping').catch(() => null);", 'none of them made a subrequest'],
  ['more than ten lines a body', 'paddle-core.js', 'found.slice(0, 10)', 'found.slice(0, 12)', 'twelve reports log ten lines'],
  ['the page words changed', 'pay-page.js', 'Pro adds a few extras.', 'Pro adds a few extras!', 'GET / is 200 html, this tree\'s PRODUCT_HTML byte for byte'],
  ['wrangler.toml back on the Stripe worker.js', 'wrangler.toml', 'main = "worker-paddle.js"', 'main = "worker.js"', 'the run finished'],
];

/* This tree's pay-page.js and paddle-core.js, loaded in Node as ES modules (copied as .mjs, so any Node version
   and no package type are needed). */
async function treeModules() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-pay-workerd-'));
  try {
    for (const m of ['pay-page', 'paddle-core']) {
      const src = fs.readFileSync(path.join(ROOT, 'workers', 'pro-billing', m + '.js'), 'utf8');
      fs.writeFileSync(path.join(dir, m + '.mjs'), src.replace(/(\bfrom\s*['"]\.\/[^'"]+)\.js(['"])/g, '$1.mjs$2'));
    }
    return { page: await import(pathToFileURL(path.join(dir, 'pay-page.mjs')).href), core: await import(pathToFileURL(path.join(dir, 'paddle-core.mjs')).href) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/* Every answer's headers against the table and the policy: [] when they match exactly. */
function headerFaults(h, policy) {
  const out = [];
  for (const [k, v] of Object.entries(TABLE)) if (h[k] !== v) out.push(k + '=' + JSON.stringify(h[k] === undefined ? null : h[k]));
  if (h['content-security-policy'] !== policy['Content-Security-Policy']) out.push('content-security-policy=' + JSON.stringify(h['content-security-policy'] || null).slice(0, 80));
  if (h['reporting-endpoints'] !== policy['Reporting-Endpoints']) out.push('reporting-endpoints=' + JSON.stringify(h['reporting-endpoints'] || null));
  for (const k of Object.keys(h)) if (k === 'content-security-policy-report-only' || k.startsWith('access-control-')) out.push(k + ' present');
  return out;
}

(async () => {
  const helper = await import(pathToFileURL(path.join(ROOT, 'workers', 'pro-billing', 'dev', 'paddle-miniflare.mjs')).href);
  const sockets = helper.guardSockets();
  const { page, core } = await treeModules();
  const policy = core.cspHeaders('strict', { css: await core.cspHash(page.PAGE_CSS) });
  const id = await page.pageId();
  const all = [];          // every answer, for b and e
  const instances = [];
  let port = 0;
  const stop = async () => { for (const w of instances) await w.stop(); };
  try {
    const start = async (vars) => { const w = await helper.startPayWorker({ from: FROM, vars }); instances.push(w); return w; };
    const w = await start();
    port = w.port;
    console.log('\npaddle-workerd: ' + path.relative(ROOT, path.join(FROM, 'workers', 'pro-billing', 'worker-paddle.js')) + ' on Miniflare ' + w.miniflare + ', modules ' + w.modules.join(', '));
    const call = async (wk, label, p, init) => { const r = await wk.call(BASE + p, init || {}); r.label = label; all.push(r); return r; };

    console.log('\na. the pages and /health');
    let r = await call(w, 'GET /', '/');
    ok('GET / is 200 html, this tree\'s PRODUCT_HTML byte for byte', r.status === 200 && r.headers['content-type'] === 'text/html; charset=utf-8' && r.text === page.PRODUCT_HTML, { status: r.status, type: r.headers['content-type'], len: r.text.length });
    r = await call(w, 'GET /done', '/done');
    ok('GET /done is 200 html, this tree\'s DONE_HTML byte for byte', r.status === 200 && r.headers['content-type'] === 'text/html; charset=utf-8' && r.text === page.DONE_HTML, { status: r.status, len: r.text.length });
    /* workerd itself sends no body for a HEAD (a router that returned one stayed green here), so these judge the status. */
    r = await call(w, 'HEAD /', '/', { method: 'HEAD' });
    ok('HEAD / is 200 html', r.status === 200 && r.headers['content-type'] === 'text/html; charset=utf-8', { status: r.status });
    r = await call(w, 'GET /health', '/health');
    let hb = null; try { hb = JSON.parse(r.text); } catch (e) { /* judged next */ }
    ok('GET /health is 200 and exactly { ok, strict, off, off, this tree\'s page id ' + id + ' }', r.status === 200 && r.headers['content-type'] === 'application/json; charset=utf-8'
      && JSON.stringify(hb) === JSON.stringify({ ok: true, csp: 'strict', payPage: 'off', selling: 'off', page: id }), { status: r.status, body: r.text });
    r = await call(w, 'HEAD /health', '/health', { method: 'HEAD' });
    ok('HEAD /health is 200', r.status === 200, { status: r.status });
    ok('none of them made a subrequest', all.every((a) => a.subrequests.length === 0), all.map((a) => a.subrequests));

    console.log('\nb. every answer carries the table and the strict policy');
    const STATUS = [
      ['GET /nope', '/nope', {}, 404], ['HEAD /nope', '/nope', { method: 'HEAD' }, 404],
      ['GET /checkout', '/checkout', {}, 404], ['POST /checkout', '/checkout', { method: 'POST', body: '{}' }, 404],
      ['POST /portal', '/portal', { method: 'POST', body: '{}' }, 404], ['POST /webhook', '/webhook', { method: 'POST', body: '{}' }, 404],
      ['GET /done/', '/done/', {}, 404], ['GET /index.html', '/index.html', {}, 404],
      ['POST /', '/', { method: 'POST', body: 'x' }, 405, 'GET, HEAD'], ['DELETE /done', '/done', { method: 'DELETE' }, 405, 'GET, HEAD'],
      ['POST /health', '/health', { method: 'POST' }, 405, 'GET, HEAD'], ['GET /csp-report', '/csp-report', {}, 405, 'POST'],
      ['OPTIONS /csp-report', '/csp-report', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } }, 405, 'POST'],
      ['POST /csp-report as text/plain', '/csp-report', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' }, 415],
      ['POST /csp-report, not JSON', '/csp-report', { method: 'POST', headers: { 'content-type': 'application/csp-report' }, body: '{not json' }, 400],
    ];
    for (const [label, p, init, status, allow] of STATUS) {
      r = await call(w, label, p, init);
      ok(label + ' is ' + status + (allow ? ' (Allow: ' + allow + ')' : ''), r.status === status && (!allow || r.headers.allow === allow) && r.subrequests.length === 0, { status: r.status, allow: r.headers.allow });
    }

    console.log('\nc. a switch this build does not serve changes no page');
    await w.setVars({ PAY_PAGE: 'on' });
    const on = w;
    r = await call(on, 'GET /health with PAY_PAGE on', '/health');
    hb = null; try { hb = JSON.parse(r.text); } catch (e) { /* judged next */ }
    ok('PAY_PAGE "on": /health is 503 naming PAY_PAGE, and still reports what it serves', r.status === 503 && hb && hb.ok === false && JSON.stringify(hb.unbuilt) === '["PAY_PAGE"]' && hb.payPage === 'off' && hb.page === id, r.text);
    r = await call(on, 'GET / with PAY_PAGE on', '/');
    ok('PAY_PAGE "on": / is still this tree\'s strict product page', r.status === 200 && r.text === page.PRODUCT_HTML);
    await w.setVars({ SELLING: undefined, CSP_MODE: 'golive-a' });
    const none = w;
    r = await call(none, 'GET /health with SELLING missing and CSP_MODE golive-a', '/health');
    hb = null; try { hb = JSON.parse(r.text); } catch (e) { /* judged next */ }
    ok('SELLING missing and CSP_MODE "golive-a": /health is 503 naming both', r.status === 503 && hb && JSON.stringify(hb.unbuilt) === '["CSP_MODE","SELLING"]', r.text);
    r = await call(none, 'GET /done with SELLING missing and CSP_MODE golive-a', '/done');
    ok('the same: /done is still this tree\'s page under the strict policy (asserted with b below)', r.status === 200 && r.text === page.DONE_HTML);

    await w.setVars({});
    r = await call(w, 'GET /health, the committed vars again', '/health');
    ok('the committed vars again: /health is 200', r.status === 200, r.text);

    console.log('\nd. /csp-report');
    const post = (wk, label, type, body, extra) => call(wk, label, '/csp-report', Object.assign({ method: 'POST', headers: { 'content-type': type }, body }, extra || {}));
    r = await post(w, 'a legacy report', 'application/csp-report', JSON.stringify({ 'csp-report': {
      'document-uri': BASE + '/done?_ptxn=txn_0123&email=parent%40example.com', 'effective-directive': 'img-src', 'violated-directive': 'img-src',
      'blocked-uri': 'https://tracker.example:8443/p.gif?uid=parent%40example.com', 'script-sample': 'parent@example.com', referrer: 'https://little-cubby.com/app/' } }));
    ok('a legacy report is 204 and logs exactly "csp_report img-src https://tracker.example:8443"', r.status === 204 && r.text === '' && JSON.stringify(r.logs) === JSON.stringify(['csp_report img-src https://tracker.example:8443']), { status: r.status, logs: r.logs });
    r = await post(w, 'a Reporting API batch', 'application/reports+json', JSON.stringify([
      { type: 'csp-violation', url: BASE + '/?email=parent%40example.com', body: { documentURL: BASE + '/?email=parent%40example.com', effectiveDirective: 'script-src-elem', blockedURL: 'https://cdn.evil.example/x.js?k=v', sample: 'parent@example.com', disposition: 'enforce' } },
      { type: 'csp-violation', body: { effectiveDirective: 'style-src-attr', blockedURL: 'inline' } },
      { type: 'deprecation', body: { id: 'x', message: 'parent@example.com' } },
    ]));
    ok('a Reporting API batch is 204 and logs one line per csp-violation, directive and origin only', r.status === 204
      && JSON.stringify(r.logs) === JSON.stringify(['csp_report script-src-elem https://cdn.evil.example', 'csp_report style-src-attr inline']), r.logs);
    const twelve = Array.from({ length: 12 }, (_, i) => ({ type: 'csp-violation', body: { effectiveDirective: 'img-src', blockedURL: 'https://h' + i + '.example/' } }));
    r = await post(w, 'twelve reports', 'application/reports+json', JSON.stringify(twelve));
    ok('twelve reports log ten lines', r.status === 204 && r.logs.length === 10 && r.logs.every((l) => /^csp_report img-src https:\/\/h\d+\.example$/.test(l)), r.logs.length);
    const big = JSON.stringify({ 'csp-report': { 'effective-directive': 'img-src', 'blocked-uri': 'https://big.example/', pad: 'x'.repeat(9000) } });
    r = await post(w, '9 KB declared', 'application/csp-report', big);
    ok('a 9 KB report with its length declared is 413 and logs nothing', r.status === 413 && r.logs.length === 0, { status: r.status, logs: r.logs });
    const stream = () => new ReadableStream({ start(c) { for (let i = 0; i < 9; i++) c.enqueue(new TextEncoder().encode(big.slice(i * 1024, (i + 1) * 1024))); c.close(); } });
    r = await post(w, '9 KB streamed with no length', 'application/csp-report', stream(), { duplex: 'half' });
    ok('a 9 KB report streamed with no length declared is 413 and logs nothing', r.status === 413 && r.logs.length === 0, { status: r.status, logs: r.logs });
    const exact = JSON.stringify({ 'csp-report': { 'effective-directive': 'font-src', 'blocked-uri': 'https://fonts.example/a.woff2' } });
    r = await post(w, 'a report padded to 8192 bytes', 'application/csp-report', exact.slice(0, -1) + ',"pad":"' + 'y'.repeat(8192 - exact.length - 9) + '"}');
    ok('a report of exactly 8192 bytes is still read (204, one line)', r.status === 204 && JSON.stringify(r.logs) === '["csp_report font-src https://fonts.example"]', { status: r.status, logs: r.logs });

    console.log('\nb (continued). the header table on all ' + all.length + ' answers');
    const faults = all.map((a) => [a.label + ' (' + a.status + ')', headerFaults(a.headers, policy)]).filter((x) => x[1].length);
    ok('every answer, ' + [...new Set(all.map((a) => a.status))].sort().join(', ') + ' alike, carries exactly the table and this tree\'s strict policy', faults.length === 0, faults.slice(0, 4));
    ok('the answers judged include a 404, a 405, a 413, a 415, a 400 and a 503', [404, 405, 413, 415, 400, 503].every((s) => all.some((a) => a.status === s)));

    console.log('\ne. the whole run');
    ok('no answer made a subrequest', all.every((a) => a.subrequests.length === 0), all.filter((a) => a.subrequests.length).map((a) => a.label));
    ok('nothing was refused by the outbound guard', instances.every((i) => i.refused.length === 0), instances.map((i) => i.refused));
    ok('no socket beyond loopback was tried', sockets.length === 0, sockets);
    const lines = instances.flatMap((i) => i.logs);
    ok('every line workerd logged (' + lines.length + ') is a csp_report line', lines.length > 0 && lines.every((l) => /^csp_report [a-z-]+ [a-z0-9.:/-]+$/.test(l)), lines.filter((l) => !/^csp_report /.test(l)).slice(0, 4));
  } catch (e) { ok('the run finished', false, (e && e.stack) || String(e)); } finally { await stop(); }

  if (SELF && !fail) {
    console.log('\nself-test: each break in a temp copy of workers/pro-billing turns its row red (same port, ' + port + ')');
    const src = path.join(ROOT, 'workers', 'pro-billing');
    for (const [label, file, from, to, row] of MUTANTS) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-pay-mut-'));
      try {
        const bill = path.join(dir, 'workers', 'pro-billing');
        fs.mkdirSync(bill, { recursive: true });
        for (const f of ['worker-paddle.js', 'paddle-core.js', 'pay-page.js', 'wrangler.toml']) fs.copyFileSync(path.join(src, f), path.join(bill, f));
        const text = fs.readFileSync(path.join(bill, file), 'utf8');
        if (!text.includes(from)) { ok('the break "' + label + '" applies to ' + file, false, from); continue; }
        fs.writeFileSync(path.join(bill, file), text.split(from).join(to));
        const env = Object.assign({}, process.env, { PADDLE_WORKERD_FROM: dir, WEB_PORT: String(port) });
        const r = spawnSync(process.execPath, [__filename], { env, encoding: 'utf8', timeout: 120000 });
        const out = (r.stdout || '') + (r.stderr || '');
        const fails = out.split('\n').filter((l) => /^\s+FAIL /.test(l));
        ok('break ' + label + ': red, on "' + row + '"', r.status === 1 && fails.some((l) => l.includes(row)), { exit: r.status, fails: fails.map((l) => l.trim().slice(0, 90)).slice(0, 3) });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log(fail ? 'PADDLE-WORKERD: FAIL' : 'PADDLE-WORKERD: PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
