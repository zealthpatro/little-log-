/* Where a page error in a test with the real Firestore client happened (24 Dec 2026).
 *
 * "FIRESTORE (10.12.2) INTERNAL ASSERTION FAILED: Unexpected state" turned two gates red on CI in one run and in
 * none of some 190 rounds here, and all CI kept of it was those words. A log now also says where: the whole stack,
 * once per page, and what the server had just sent it. The client's own failure is taken where it is said, before
 * anything can swallow it, and an ordinary error earlier on the page does not use up its turn.
 *
 *   await reportCrash(page, 'Mona');      // right after newPage(), before the page goes anywhere
 *
 * Every line it prints starts with CRASH, which tools/gates.js never leaves out of a failing gate's excerpt.
 * It prints the KIND of a reply (a target added or removed and its number, a document changed, an error's code),
 * never what was in one: no path, no name, no token. Addresses in the stack lose their query.
 * Limit: an error thrown by code a test itself put in the page (page.evaluate) shows only as "Script error.", with no
 * stack: Chrome hides it. That is not an empty report, and the client's own failures are not affected.
 * It only looks on: each piece of a reply is read after the client's own read() has been given it, and nothing is
 * held back, copied or asked for. test/crash-report.test.js.
 */
'use strict';
const LAST = 40;   // the client takes replies one at a time and can be a dozen and more behind when it fails

function inPage(LAST) {
  Error.stackTraceLimit = 100;   // ten lines end inside the client's own queue
  const said = [], streams = new WeakMap(), t0 = performance.now();
  const at = () => '+' + ((performance.now() - t0) / 1000).toFixed(3) + 's';
  const note = (line) => { said.push(at() + ' ' + line); if (said.length > LAST) said.shift(); };
  const num = (n) => (Number.isInteger(n) ? n : '?');
  const TYPES = ['NO_CHANGE', 'ADD', 'REMOVE', 'CURRENT', 'RESET'];
  const kind = (m) => {
    if (!m || typeof m !== 'object') return m === 'noop' || m === 'close' || m === 'stop' ? m : 'control';
    if (Array.isArray(m)) return m.map(kind).join(', ');
    const e = m.error; if (e) return 'error ' + num(e.code) + (/^[A-Z_]{2,30}$/.test(e.status) ? ' ' + e.status : '');   // a fixed word, never the message
    const t = m.targetChange;
    if (t) return 'target ' + (t.targetChangeType ? (TYPES.includes(t.targetChangeType) ? t.targetChangeType : '?') : 'NO_CHANGE') + ' [' + (t.targetIds || []).map(num) + ']' + (t.cause ? ' cause ' + num(t.cause.code) : '');
    const d = m.documentChange || m.documentDelete || m.documentRemove;
    if (d) return (m.documentChange ? 'document changed' : m.documentDelete ? 'document deleted' : 'document removed') + ' in [' + (d.targetIds || []).map(num) + ']' + ((d.removedTargetIds || []).length ? ' out of [' + d.removedTargetIds.map(num) + ']' : '');
    if (m.filter) return 'filter [' + num(m.filter.targetId) + '] count ' + (m.filter.count === undefined ? 0 : num(m.filter.count));
    if (m.writeResults) return 'write answered x' + m.writeResults.length;
    if ('streamToken' in m) return 'write stream open';
    return 'other';
  };
  // The channel's own framing: a length, a line break, then [[number, [reply, ...]], ...]. A frame can come in pieces.
  // The receipt for something the page sent is three plain numbers, and is left out.
  const read = (s, text) => {
    s.buf += text;
    for (let m; (m = /^\s*(\d+)\n/.exec(s.buf)) && s.buf.length >= m[0].length + Number(m[1]);) {
      const body = s.buf.slice(m[0].length, m[0].length + Number(m[1])); s.buf = s.buf.slice(m[0].length + Number(m[1]));
      try { JSON.parse(body).forEach((f) => { if (Array.isArray(f)) note(s.name + ' ' + num(f[0]) + ': ' + kind(f[1])); }); } catch (e) { note(s.name + ': a frame that could not be read'); }
    }
  };
  const realFetch = window.fetch;
  window.fetch = function (input) {
    const p = realFetch.apply(this, arguments), ch = /\/google\.firestore\.v1\.Firestore\/(Listen|Write)\/channel/.exec(String((input && input.url) || input));
    if (ch) p.then((r) => { if (!r.ok) note(ch[1] + ': answered ' + r.status); if (r.body) streams.set(r.body, { name: ch[1], buf: '', dec: new TextDecoder() }); }, () => note(ch[1] + ': the request failed'));
    return p;
  };
  const realReader = ReadableStream.prototype.getReader;
  ReadableStream.prototype.getReader = function () {
    const r = realReader.apply(this, arguments), s = streams.get(this);
    if (s) { const real = r.read; r.read = function () { const p = real.apply(r, arguments); p.then((v) => { try { if (v.value) read(s, typeof v.value === 'string' ? v.value : s.dec.decode(v.value, { stream: true })); } catch (e) {} }, () => {}); return p; }; }
    return r;
  };
  const CLIENT = /INTERNAL ASSERTION FAILED/, sent = {};
  const crash = (e, how) => {
    const stack = String((e && (e.stack || e.message)) || e), client = CLIENT.test(stack);
    if (sent[client]) return; sent[client] = true;
    try { window.__crashReport({ at: at(), how, client, stack, said: said.slice() }).catch(() => {}); } catch (x) {}
  };
  const realError = console.error;
  console.error = function () {
    const m = [].find.call(arguments, (a) => CLIENT.test(String((a && a.message) || a)));
    if (m) crash(new Error('INTERNAL ASSERTION FAILED, said by the client here'), 'said by the client');
    return realError.apply(this, arguments);
  };
  window.addEventListener('error', (ev) => { if (ev.error || ev.message) crash(ev.error || ev.message, 'thrown'); });
  window.addEventListener('unhandledrejection', (ev) => crash(ev.reason, 'a promise nobody caught'));
}

async function reportCrash(page, who, print) {
  const say = print || ((l) => console.log(l)); const done = {};
  await page.exposeFunction('__crashReport', (r) => {
    if (done[r.client]) return; done[r.client] = true;
    say(['CRASH ' + who + ': ' + (r.client ? 'the Firestore client failed, ' : 'an error on the page, ') + r.how + ' ' + r.at + ' after it opened']
      .concat(r.stack.replace(/\?[^\s:)]*/g, '').split('\n').map((l) => 'CRASH   ' + l.trim().slice(0, 300)))
      .concat(r.said.length ? ['CRASH   the last ' + r.said.length + ' replies before it:'] : ['CRASH   no listen or write reply had come'])
      .concat(r.said.map((l) => 'CRASH     ' + l)).join('\n'));
  });
  await page.evaluateOnNewDocument(inPage, LAST);
}
module.exports = { reportCrash };
