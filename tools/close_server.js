#!/usr/bin/env node
/* Close a local server and know that it closed, within a bound.
 *
 *   const { closeServer } = require('./close_server');
 *   const r = await closeServer(server);          // { ms, boundHit, wasListening, error }
 *   await closeServer(server, { boundMs: 3000 });
 *
 *   node tools/close_server.js --self-test        real servers, real sockets; its own mutants must go red
 *
 * WHY. server.close() stops taking connections, then waits for every open one to end. Chrome opens a spare
 * socket to each local server and never sends a byte on it. Node 24 and older (CI ran 22 until Dec 2026) count
 * such a socket as busy, so close() waited for Chrome to drop it: 105 to 190 s per server, on 23 of one gate's
 * 26 servers. gates.js gave a gate no time limit then, so on PR #90 (15 Dec 2026) one gate held CI's tree 8/8
 * shard silent until its 45-minute timeout, twice; every gate has a limit now (LIMIT_FLOOR_S in gates.js), and a
 * held one fails naming it instead. Node 26 counts that socket idle and closes it, so the same run passed on a
 * Mac. A socket in the middle of a request (headers begun, never finished) holds a plain close() on every Node.
 *
 * So: close(), then closeAllConnections() where the server has it (http and https; a bare net.Server has
 * none, and the port probes that use one hold no sockets), and a bound (10 s unless boundMs says otherwise)
 * past which it resolves anyway and says so, in its result and in one line on stderr naming the address and
 * the connections still open (no caller reads the result, and a held server costs every run the bound). It
 * never rejects: a server already closed, or one that never listened, resolves at once with error
 * 'ERR_SERVER_NOT_RUNNING'.
 */
'use strict';
const BOUND_MS = 10000;

function closeServer(server, opts) {
  const boundMs = (opts && opts.boundMs) || BOUND_MS;
  const wasListening = Boolean(server.listening);
  const a = server.address();
  const where = a && typeof a === 'object' ? a.address + ':' + a.port : String(a);
  const t0 = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const end = (boundHit, err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ms: Date.now() - t0, boundHit, wasListening, error: err ? err.code || String(err.message || err) : null });
    };
    const atBound = () => server.getConnections((e, n) => {
      if (!settled) console.warn('closeServer: ' + where + ' was still closing after ' + boundMs + ' ms with ' + n + ' connection(s) open; went on without it');
      end(true);
    });
    const timer = setTimeout(atBound, boundMs);
    try { server.close((err) => end(false, err)); } catch (e) { end(false, e); }
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  });
}

module.exports = { closeServer, BOUND_MS };

/* ---------- self-test ----------
   Every case is a real server on 127.0.0.1 and a real client socket:
   (a) silent       a socket that connects and never sends a byte (Chrome's spare socket)
   (b) mid-request  a socket that sent half a request's headers and stopped
   bound            a net.Server (no closeAllConnections) holding a socket: closeServer gives up at its bound,
                    and prints one line naming the address and the 1 connection still open
   closed twice, never listened: resolve at once with ERR_SERVER_NOT_RUNNING, never reject.
   port probe: resolves at once; its port is free after.
   default bound    BOUND_MS is 1-15 s, and a call with no opts takes it (this file's closeServer rebuilt with
                    BOUND_MS 300, so the check costs 300 ms, not 10 s).
   Controls: a plain close() must still be waiting in (b) on every engine, and in (a) wherever the old rule
   holds (read from closeIdleConnections() on a silent socket, and printed). Then closeServer is rebuilt from
   this file without closeAllConnections, and without its bound, and each must turn its cases red. */
if (require.main === module) {
  if (!process.argv.includes('--self-test')) { console.log('usage: node tools/close_server.js --self-test'); process.exit(2); }
  selfTest().then((failed) => {
    console.log('\nCLOSE-SERVER: ' + (failed ? 'FAIL' : 'PASS'));
    process.exit(failed ? 1 : 0);
  }, (e) => { console.log('  FAIL threw ' + (e && e.stack)); console.log('\nCLOSE-SERVER: FAIL'); process.exit(1); });
}

async function selfTest() {
  const fs = require('fs');
  const http = require('http');
  const net = require('net');
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(x).slice(0, 400) : '')); } };
  const CONTROL_MS = 1000;   // a plain close() still waiting after this is held
  const FAST_MS = 500;       // closeServer takes a few ms; this is slack for a loaded CI runner
  const BOUND = 2000;        // the bound the cases give closeServer, so a held close shows as boundHit

  /* How long a promise takes to settle, or null if it has not within ms. A rejection is a result, not a throw. */
  async function within(ms, p) {
    const t0 = Date.now();
    let t;
    const r = await Promise.race([p.then((v) => ({ v }), (e) => ({ rejected: e })), new Promise((res) => { t = setTimeout(() => res(null), ms); })]);
    clearTimeout(t);
    return r && Object.assign(r, { ms: Date.now() - t0 });
  }
  const listen = (srv, port) => new Promise((res, rej) => { srv.once('error', rej); srv.listen(port || 0, '127.0.0.1', () => res(srv.address().port)); });
  const plainClose = (srv) => new Promise((r) => srv.close(() => r()));
  /* A server that has accepted one client socket; `send` is what the client writes and then holds. */
  async function held(kind, send) {
    const srv = kind === 'net' ? net.createServer((s) => s.on('error', () => {})) : http.createServer((q, s) => s.end('ok'));
    let closed = false;
    srv.once('close', () => { closed = true; });
    const accepted = new Promise((r) => srv.once('connection', r));
    const port = await listen(srv);
    const sock = net.connect(port, '127.0.0.1');
    sock.on('error', () => {});
    await new Promise((r) => sock.once('connect', r));
    const conn = await accepted;
    if (send) {
      /* Wait until the server has the bytes. http's own parser listens on 'data' first, so when this fires the
         half request has been parsed, however loaded the machine. A fixed sleep could let a late parse look silent. */
      const got = new Promise((r) => conn.once('data', r));
      sock.write(send);
      if (!(await within(5000, got))) throw new Error('the server never received the ' + send.length + ' bytes the client wrote');
    }
    /* Afterwards, whatever the case did: the client goes, then the server (a held control closes now). */
    const done = async () => {
      sock.destroy();
      if (srv.listening) srv.close();
      if (!closed) await within(3000, new Promise((r) => srv.once('close', r)));
    };
    return { srv, sock, done };
  }
  const HALF = 'GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n';   // no blank line: the headers never end

  /* Each case, given a closeServer, says whether it held to the contract. */
  const CASES = {
    async silent(close) {
      const h = await held('http', null);
      const r = await within(BOUND + 1500, close(h.srv, { boundMs: BOUND }));
      await h.done();
      return { pass: !!r && !r.rejected && !r.v.boundHit && r.ms < FAST_MS, said: r ? JSON.stringify(r.v || r) : 'never settled' };
    },
    async 'mid-request'(close) {
      const h = await held('http', HALF);
      const r = await within(BOUND + 1500, close(h.srv, { boundMs: BOUND }));
      await h.done();
      return { pass: !!r && !r.rejected && !r.v.boundHit && r.ms < FAST_MS, said: r ? JSON.stringify(r.v || r) : 'never settled' };
    },
    async bound(close) {
      const h = await held('net', null);
      const where = '127.0.0.1:' + h.srv.address().port + ' ';   // the space: port 5432 is inside 54321
      const lines = [];
      const warn = console.warn;
      console.warn = (...a) => { lines.push(a.join(' ')); };
      let r;
      try { r = await within(300 + 1500, close(h.srv, { boundMs: 300 })); } finally { console.warn = warn; }
      await h.done();
      const told = lines.length === 1 && lines[0].includes(where) && lines[0].includes(' with 1 connection');
      return { pass: !!r && !r.rejected && r.v.boundHit === true && r.v.ms >= 290 && r.v.ms < 1500 && told,
        said: (r ? JSON.stringify(r.v || r) : 'never settled (no bound)') + ', printed: ' + JSON.stringify(lines) };
    },
    async 'closed twice'(close) {
      const srv = http.createServer();
      await listen(srv);
      const first = await within(BOUND, close(srv));
      const r = await within(1000, close(srv));
      return { pass: !!first && !first.rejected && !!r && !r.rejected && !r.v.boundHit && r.v.wasListening === false && r.v.error === 'ERR_SERVER_NOT_RUNNING' && r.ms < FAST_MS, said: r ? JSON.stringify(r.v || r) : 'never settled' };
    },
    async 'never listened'(close) {
      const r = await within(1000, close(http.createServer()));
      return { pass: !!r && !r.rejected && !r.v.boundHit && r.v.wasListening === false && r.v.error === 'ERR_SERVER_NOT_RUNNING' && r.ms < FAST_MS, said: r ? JSON.stringify(r.v || r) : 'never settled' };
    },
    async 'port probe'(close) {
      const s = net.createServer();
      const port = await listen(s);
      const r = await within(1000, close(s));
      let free = false;
      const again = net.createServer();
      try { await listen(again, port); free = true; } catch (e) { free = e.code; }
      if (again.listening) await plainClose(again);
      return { pass: !!r && !r.rejected && !r.v.boundHit && r.v.wasListening === true && r.ms < FAST_MS && free === true, said: (r ? JSON.stringify(r.v || r) : 'never settled') + ', port free after: ' + free };
    },
  };
  const SAY = {
    silent: '(a) a socket that never sends a byte: closeServer ends well inside its bound',
    'mid-request': '(b) a socket mid-request, headers never finished: closeServer ends well inside its bound',
    bound: 'a net.Server holding a socket: closeServer gives up at its bound (300 ms), says boundHit, and prints one line naming the address and 1 connection open',
    'closed twice': 'a server already closed: resolves at once with ERR_SERVER_NOT_RUNNING, never rejects, wasListening false',
    'never listened': 'a server that never listened: resolves at once with ERR_SERVER_NOT_RUNNING, never rejects, wasListening false',
    'port probe': 'a net.Server port probe: closes at once and its port is free again',
  };

  console.log('\ncloseServer: close() + closeAllConnections(), bounded, never rejects (Node ' + process.version + ')\n');

  /* Which rule this engine has: does closeIdleConnections() drop a socket that has never sent a byte? */
  let oldRule = true;
  if (typeof http.Server.prototype.closeIdleConnections === 'function') {
    const h = await held('http', null);
    const dropped = new Promise((r) => h.sock.once('close', r));
    h.srv.closeIdleConnections();
    oldRule = !(await within(500, dropped));
    await h.done();
  }
  console.log('  Node ' + process.version + (oldRule
    ? ' keeps a socket that never sent a byte open on close(): the OLD rule (CI\'s Node 22 has it), so (a) is a real trap here'
    : ' drops a socket that never sent a byte on close(): the NEW rule, so only (b) can hold a plain close() here') + '\n');

  /* Controls: the traps are real on this engine. */
  for (const [k, send] of [['silent', null], ['mid-request', HALF]]) {
    const h = await held('http', send);
    const r = await within(CONTROL_MS, plainClose(h.srv));
    await h.done();
    const label = k === 'silent' ? '(a)' : '(b)';
    if (k === 'silent' && !oldRule) console.log('  note ' + label + ' control: a plain close() ended in ' + (r ? r.ms + ' ms' : '-') + ' (new rule; not asserted)');
    else ok(label + ' control: a plain close() is still waiting after ' + CONTROL_MS + ' ms', !r, r && 'it ended in ' + r.ms + ' ms');
  }

  /* The real thing. */
  for (const [k, run] of Object.entries(CASES)) { const r = await run(closeServer); ok(SAY[k], r.pass, r.said); }

  /* The default bound, which every caller takes (none passes boundMs): at most 15 s, and a call with no opts
     uses it. That half runs this file's closeServer rebuilt with BOUND_MS 300, so it costs 300 ms, not 10 s. */
  const src = fs.readFileSync(__filename, 'utf8');
  const lib = src.slice(0, src.indexOf('/* ---------- self-test')).replace(/^#!.*\n/, '');
  ok('the default bound is 1-15 s (BOUND_MS ' + BOUND_MS + ')', BOUND_MS >= 1000 && BOUND_MS <= 15000);
  const short = { exports: {} };
  new Function('module', 'exports', 'require', lib.replace(/const BOUND_MS = \d+;/, 'const BOUND_MS = 300;'))(short, short.exports, require);
  const d = await CASES.bound((srv) => short.exports.closeServer(srv));   // the case's opts are dropped here
  ok('a call with no opts takes the default bound (rebuilt with BOUND_MS 300: gives up at 300 ms and says so)', d.pass, d.said);

  /* Mutants: this file's own closeServer, rebuilt with one part taken out. */
  console.log('\nmutants: each must turn its case red\n');
  const MUTANTS = [
    { name: 'no closeAllConnections', edits: [["if (typeof server.closeAllConnections === 'function') server.closeAllConnections();", '']],
      red: oldRule ? ['silent', 'mid-request'] : ['mid-request'] },
    { name: 'no bound', edits: [['const timer = setTimeout(atBound, boundMs);', 'const timer = null;']], red: ['bound'] },
    { name: 'rejects a server that is not running', edits: [['return new Promise((resolve) => {', 'return new Promise((resolve, reject) => {'],
      ['server.close((err) => end(false, err));', 'server.close((err) => (err ? reject(err) : end(false)));']], red: ['closed twice', 'never listened'] },
  ];
  for (const mu of MUTANTS) {
    let mutated = lib;
    const missing = mu.edits.filter(([find]) => lib.split(find).length !== 2);
    if (missing.length) { ok('mutant "' + mu.name + '" planted (each line it changes found once in closeServer)', false, 'not found once: ' + missing.map((e) => e[0]).join(' | ')); continue; }
    for (const [find, to] of mu.edits) mutated = mutated.replace(find, to);
    const m = { exports: {} };
    new Function('module', 'exports', 'require', mutated)(m, m.exports, require);
    for (const k of mu.red) { const r = await CASES[k](m.exports.closeServer); ok('mutant "' + mu.name + '": ' + k + ' goes red', !r.pass, 'it stayed green: ' + r.said); }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  return fail;
}
