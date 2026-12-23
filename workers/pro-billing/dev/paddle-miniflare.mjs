/* The Paddle billing Worker on workerd, through the repo's pinned Miniflare (Paddle plan PR1b).
 * Tests and the founder's laptop only; never deployed (dev/ is outside the Worker's import graph, and
 * `workers/pro-billing` is fenced by .assetsignore).
 *
 *   import { startPayWorker, guardSockets } from './workers/pro-billing/dev/paddle-miniflare.mjs';
 *   const sockets = guardSockets();          // from here this process opens no socket beyond loopback
 *   const w = await startPayWorker({ vars: { PAY_PAGE: 'on' }, outbound: { 'example.test': handler } });
 *   const r = await w.call('https://pay.little-cubby.com/', { method: 'GET' });
 *   //   r: { status, headers (lowercase keys), text, subrequests, logs }: this call's own, calls run one at a time
 *   await w.setVars({ SELLING: undefined }); // the same runtime and port, rebound: wrangler.toml's [vars] with these over them
 *   await w.dispatch(url, init)              // NOT queued, for a forced interleaving inside another call (a hook its
 *                                            //   outbound runs): { status, headers, text }; its subrequests and logs
 *                                            //   land in the outer call's lists
 *   w.refused                                // outbound requests no handler took (answered 599): each fails a run
 *   await w.stop();
 *
 * - Miniflare is the pinned build findMiniflare (workers/admin/dev/d1-miniflare.mjs) finds; never a skip.
 * - Modules: worker-paddle.js and every module it reaches by a relative import, named by their path under
 *   workers/, so an import of `../shared/x.mjs` resolves as wrangler's bundle would. `from` grades another tree
 *   (a directory holding workers/pro-billing/...), for red runs against a mutated copy.
 * - Bindings: [vars] from workers/pro-billing/wrangler.toml, each overridden by `vars` (undefined drops one),
 *   every rate-limit binding that file declares as a real rate-limit binding at its limit and period, and
 *   `secrets` as text.
 * - cf: false, so workerd asks nothing about this machine. Every outbound fetch goes to `outbound`, a map of
 *   host to handler; a host with no handler is refused (599) and recorded.
 * - workerd's console lines are captured per call.
 * - The port is WEB_PORT (tools/gates.js gives every emulator gate one), else one from tools/gates.js's own picker
 *   (`--free-ports=1`), so EMU_PORT_RANGE holds here too.
 */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { findMiniflare } from '../../admin/dev/d1-miniflare.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const ENTRY = 'pro-billing/worker-paddle.js';

/* ---------- this process opens nothing beyond loopback (the guard of test/signin-delivery-workerd.test.js) ---------- */
const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|::1|\[::1\]|::ffff:127(\.\d{1,3}){3})$/i;
let refusedSockets = null;
export function guardSockets() {
  if (refusedSockets) return refusedSockets;
  refusedSockets = [];
  const realConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function connect(...args) {
    let a = args[0]; if (Array.isArray(a)) a = a[0];
    const host = a && typeof a === 'object' ? (a.path ? null : String(a.host || 'localhost')) : (typeof args[1] === 'string' ? args[1] : 'localhost');
    if (host && !LOOPBACK.test(host)) {
      refusedSockets.push(host);
      process.nextTick(() => this.destroy(Object.assign(new Error('offline: refused ' + host), { code: 'ECONNREFUSED' })));
      return this;
    }
    return realConnect.apply(this, args);
  };
  return refusedSockets;
}

/* ---------- wrangler.toml, the parts this helper reads ---------- */
const uncomment = (text) => String(text).split('\n').map((l) => l.replace(/\s+#.*$|^\s*#.*$/, '')).join('\n');
/* [vars] key = "value" lines. */
export function wranglerVars(text) {
  const out = {};
  const m = /^\s*\[vars\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/m.exec(uncomment(text));
  if (m) for (const l of m[1].split('\n')) { const v = /^\s*([A-Za-z_][\w]*)\s*=\s*"([^"]*)"\s*$/.exec(l); if (v) out[v[1]] = v[2]; }
  return out;
}
/* Every rate limiter: [[unsafe.bindings]] with type = "ratelimit", or [[ratelimits]]. */
export function wranglerRateLimits(text) {
  const out = {};
  const code = uncomment(text);
  for (const b of code.split(/^\s*(?=\[\[)/m)) {
    const head = /^\[\[\s*(unsafe\.bindings|ratelimits)\s*\]\]/.exec(b.trim());
    if (!head) continue;
    const body = b.slice(b.indexOf(']]') + 2).split(/^\s*\[/m)[0];
    const name = (/^\s*name\s*=\s*"([^"]+)"/m.exec(body) || [])[1];
    const type = (/^\s*type\s*=\s*"([^"]+)"/m.exec(body) || [])[1];
    const ns = (/^\s*namespace_id\s*=\s*"?(\d+)"?/m.exec(body) || [])[1];
    const limit = Number((/\blimit\s*=\s*(\d+)/.exec(body) || [])[1]);
    const period = Number((/\bperiod\s*=\s*(\d+)/.exec(body) || [])[1]);
    if (head[1] === 'unsafe.bindings' && type !== 'ratelimit') continue;
    if (!name || !ns || !limit || !period) throw new Error('paddle-miniflare: a rate limiter in wrangler.toml lacks name, namespace_id, limit or period');
    out[name] = { type: 'rate-limit', namespace: ns, simple: { limit, period } };
  }
  return out;
}

/* ---------- the module graph ---------- */
const IMPORTS = /(?:^|[;\n])\s*(?:import\b[^'"`;]*?from\s*|import\s*|export\b[^'"`;]*?from\s*)['"](\.{1,2}\/[^'"]+)['"]/g;
/* name -> { type: 'esm', contents } for the entry and every module it reaches by a relative import. Names are paths
   under `base` (the workers/ directory); an import that leaves it, or names a file that is not there, throws. */
export function modulesOf(base, entry) {
  const out = {};
  const todo = [entry];
  while (todo.length) {
    const name = todo.shift();
    if (out[name]) continue;
    const file = path.join(base, ...name.split('/'));
    if (!fs.existsSync(file)) throw new Error('paddle-miniflare: ' + name + ' is imported but not found under ' + base);
    const src = fs.readFileSync(file, 'utf8');
    out[name] = { type: 'esm', contents: src };
    for (const m of src.matchAll(IMPORTS)) {
      const next = path.posix.normalize(path.posix.join(path.posix.dirname(name), m[1]));
      if (next.startsWith('..')) throw new Error('paddle-miniflare: ' + name + ' imports ' + m[1] + ', outside workers/');
      todo.push(next);
    }
  }
  return out;
}

/* ---------- a port ---------- */
/* From the runner's own picker (`node tools/gates.js --free-ports=1`): inside EMU_PORT_RANGE when a session set
   one, else from 20000-32000, outside every ephemeral range; free at every address either way. */
export function freePort() {
  const env = Object.assign({}, process.env);
  for (const k of Object.keys(env)) if (/^GIT_/.test(k)) delete env[k];
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'gates.js'), '--free-ports=1'], { cwd: ROOT, env, encoding: 'utf8', timeout: 30000 });
  const p = Number(String(r.stdout || '').trim());
  if (r.status !== 0 || !(p > 0)) throw new Error('paddle-miniflare: no free port from tools/gates.js --free-ports=1: ' + String((r.stdout || '') + (r.stderr || '')).trim().slice(0, 200));
  return p;
}

/* ---------- the Worker ---------- */
export async function startPayWorker(opts = {}) {
  const from = path.resolve(opts.from || ROOT);
  const workers = path.join(from, 'workers');
  const mfi = findMiniflare(ROOT);   // throws, with what to do, if the pinned build is not there
  if (!process.env.MINIFLARE_CACHE_DIR) process.env.MINIFLARE_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-pay-mfcache-'));
  const { Miniflare } = createRequire(import.meta.url)(mfi.dir);
  const toml = fs.readFileSync(path.join(workers, 'pro-billing', 'wrangler.toml'), 'utf8');
  const compatibilityDate = (/^\s*compatibility_date\s*=\s*"([^"]+)"/m.exec(toml) || [])[1];
  if (!compatibilityDate) throw new Error('paddle-miniflare: no compatibility_date in workers/pro-billing/wrangler.toml');
  const main = (/^\s*main\s*=\s*"([^"]+)"/m.exec(uncomment(toml)) || [])[1];
  const entry = opts.entry || ENTRY;
  if (!opts.entry && 'pro-billing/' + main !== ENTRY) throw new Error('paddle-miniflare: wrangler.toml main is ' + main + ', not ' + ENTRY.split('/')[1]);
  const modules = modulesOf(workers, entry);

  const envOf = (over) => {
    const env = {};
    for (const [k, v] of Object.entries(Object.assign({}, wranglerVars(toml), over || {}))) if (v !== undefined) env[k] = { type: 'text', value: String(v) };
    for (const [k, v] of Object.entries(opts.secrets || {})) env[k] = { type: 'text', value: String(v) };
    return Object.assign(env, wranglerRateLimits(toml));
  };

  const refused = [];
  let current = null;
  const outbound = async (req) => {
    const u = new URL(req.url);
    if (current) current.subrequests.push(req.method + ' ' + u.origin + u.pathname);
    const handler = (opts.outbound || {})[u.hostname];
    if (!handler) { refused.push(req.method + ' ' + u.origin + u.pathname); return new Response('refused by paddle-miniflare: ' + u.hostname, { status: 599 }); }
    return handler(req);
  };
  const logs = [];
  const port = Number(opts.port || process.env.WEB_PORT) || freePort();
  const options = (over) => ({
    host: '127.0.0.1', port, cf: false,
    handleStructuredLogs: (l) => logs.push(String((l && l.message) || '')),
    workers: [{
      config: { name: 'cubby-pro-billing', compatibilityDate, manifest: { mainModule: entry, modules }, env: envOf(over) },
      dev: { outboundService: { type: 'fetcher', handler: outbound }, stripCfConnectingIp: false },
    }],
  });
  const mf = new Miniflare(options(opts.vars));
  const stop = async () => { for (const s of SIGNALS) process.removeListener(s, onSignal); try { await mf.dispose(); } catch (e) { /* already gone */ } };
  const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const onSignal = () => { stop().then(() => process.exit(1)); };
  for (const s of SIGNALS) process.on(s, onSignal);
  try { await mf.ready; } catch (e) { await stop(); throw e; }

  /* workerd's console reaches this process a little after the answer; wait until it has been quiet a moment. */
  const settle = async () => {
    let n = -1;
    for (let i = 0; i < 20 && n !== logs.length; i++) { n = logs.length; await new Promise((r) => setTimeout(r, 25)); }
  };
  let queue = Promise.resolve();
  const callOnce = async (url, init) => {
    await settle();
    const l0 = logs.length;
    current = { subrequests: [] };
    try {
      const r = await mf.dispatchFetch(url, init || {});
      const text = await r.text();
      await settle();
      const headers = {};
      r.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
      return { status: r.status, headers, text, subrequests: current.subrequests, logs: logs.slice(l0) };
    } finally { current = null; }
  };
  const call = (url, init) => { const p = queue.then(() => callOnce(url, init)); queue = p.catch(() => {}); return p; };
  const dispatch = async (url, init) => {
    const r = await mf.dispatchFetch(url, init || {});
    const text = await r.text();
    const headers = {};
    r.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    return { status: r.status, headers, text };
  };
  const setVars = (over) => { const p = queue.then(async () => { await settle(); await mf.setOptions(options(over)); await mf.ready; }); queue = p.catch(() => {}); return p; };
  return { call, dispatch, setVars, stop, refused, logs, port, miniflare: mfi.version + ' (workerd ' + mfi.workerd + ')', modules: Object.keys(modules) };
}
