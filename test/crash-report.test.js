/* A page error says where it happened and what the server had just sent (test/helpers/crash-report.js), and tells
 * nothing that was in it. Real Chrome, a page of our own, and a server that speaks the listen channel's framing with
 * its frames cut in awkward places. No emulator: that it reads the real client's replies was seen once by staging a
 * throw in removed-records-ui (docs/TESTING.md).
 *
 *   node test/crash-report.test.js [--self-test]
 */
'use strict';
const fs = require('fs'), http = require('http'), path = require('path');
const ROOT = path.join(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
const { downloadBehavior } = require(path.join(ROOT, 'tools', 'gate_downloads.js'));
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const REAL = fs.readFileSync(path.join(__dirname, 'helpers', 'crash-report.js'), 'utf8');
const helper = (src) => { const m = { exports: {} }; new Function('module', 'exports', 'require', src)(m, m.exports, require); return m.exports; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DOC = 'projects/p/databases/(default)/documents/households/HSECRET/events/e1';
const REPLIES = [
  [[1, ['noop']]],
  [[2, [{ targetChange: { targetChangeType: 'ADD', targetIds: [2] } }]]],
  [[3, [{ documentChange: { document: { name: DOC, fields: { name: { stringValue: 'Quillon é 🍼' } } }, targetIds: [2] } }]], [4, [{ targetChange: { targetChangeType: 'CURRENT', targetIds: [2], resumeToken: 'TOKENSECRET' } }]]],
  [1, 90, 7],   // a receipt for something the page sent
  [[5, [{ filter: { targetId: 2, count: 1 } }]]],
  [[6, [{ documentRemove: { document: DOC, removedTargetIds: [2] } }]]],
  [[7, [{ targetChange: { targetChangeType: 'REMOVE', targetIds: [2], cause: { code: 7, message: 'no access to HSECRET' } } }]]],
];
const frame = (o) => { const s = JSON.stringify(o); return s.length + '\n' + s; };
const PAGE = `<!doctype html><meta charset="utf-8"><script>
window.got = '';
window.pieces = 0; const me = Math.random().toString(36).slice(2);
async function listen(kind) { const r = await fetch('/google.firestore.v1.Firestore/' + kind + '/channel?token=URLSECRET&me=' + me); const rd = r.body.getReader(), d = new TextDecoder(); for (;;) { const x = await rd.read(); if (x.done) break; if (kind === 'Listen') { window.got += d.decode(x.value, { stream: true }); window.pieces++; fetch('/took?me=' + me); } } }
function deep(n, f) { return n ? deep(n - 1, f) : f(); }
function theOldRope(f) { return deep(14, f); }
window.ready = listen('Listen').then(() => listen('Write'));
</script><script src="/more.js?key=URLSECRET"></script>`;
const CUT = 97, JOINED = !!process.env.CRASH_JOINED;   // CRASH_JOINED=1 sends it all at once: the check for `pieces` must go red, and the copy about them is not caught
const took = {};   // page -> called when it has taken a piece
const server = http.createServer(async (rq, rs) => {
  const me = (/[?&]me=(\w+)/.exec(rq.url) || [])[1];
  if (/^\/took/.test(rq.url)) { rs.writeHead(204); rs.end(); if (took[me]) took[me](); return; }
  if (/Listen\/channel/.test(rq.url)) {
    const all = Buffer.from(REPLIES.map(frame).join('')); rs.writeHead(200, { 'content-type': 'text/plain', 'x-content-type-options': 'nosniff' });   // or Chrome joins the first 1024 bytes
    if (JOINED) return rs.end(all);
    // Cuts lengths, names and the emoji alike. The next piece goes only once the page has taken the last one, or a slow machine joins them.
    for (let i = 0; i < all.length; i += CUT) { const taken = new Promise((r) => { took[me] = r; }); rs.write(all.subarray(i, i + CUT)); await Promise.race([taken, sleep(5000)]); }
    return rs.end();
  }
  if (/Write\/channel/.test(rq.url)) { rs.writeHead(200); return rs.end(frame([[1, [{ streamId: 's', streamToken: 'TOKENSECRET' }]]]) + frame([[2, [{ streamToken: 'TOKENSECRET', writeResults: [{}, {}] }]]])); }
  if (/more\.js/.test(rq.url)) { rs.writeHead(200, { 'content-type': 'application/javascript' }); return rs.end('function fromMore(f) { return theOldRope(f); }'); }
  rs.writeHead(200, { 'content-type': 'text/html' }); rs.end(PAGE);
});

async function suite(browser, base, src) {
  const R = {}, ok = (id, n, c, x) => { R[id] = { n, c: !!c, x }; };
  const { reportCrash } = helper(src);
  const on = async (act, before) => {
    const ctx = await browser.createBrowserContext({ downloadBehavior: downloadBehavior() }), page = await ctx.newPage(), out = [];
    await reportCrash(page, 'Mona', (l) => out.push(l)); await page.goto(base); await page.evaluate(() => window.ready);
    if (before) { await page.evaluate(before); await sleep(80); }
    await page.evaluate(act); await sleep(120);
    const [got, pieces] = await page.evaluate(() => [window.got, window.pieces]); await ctx.close();
    return { out, text: out.join('\n'), got, pieces };
  };
  const BOOM = 'FIRESTORE (10.12.2) INTERNAL ASSERTION FAILED: Unexpected state';
  const [thrown, twice, swallowed, refused, after] = await Promise.all([
    on(`setTimeout(() => fromMore(() => { throw new Error('${BOOM}'); }), 0); 0`),
    on(`setTimeout(() => { throw new Error('${BOOM}'); }, 0); setTimeout(() => { throw new Error('${BOOM}'); }, 20); 0`),
    on(`setTimeout(() => { try { fromMore(() => { console.error('[t] @firebase/firestore:', '${BOOM}'); throw new Error('x'); }); } catch (e) {} }, 0); 0`),
    on(`Promise.reject(new Error('plain refusal')); 0`),
    on(`setTimeout(() => fromMore(() => { throw new Error('${BOOM}'); }), 0); 0`, `setTimeout(() => { throw new Error('something small'); }, 0); 0`),
  ]);
  const lines = thrown.text.split('\n');
  ok('where', 'the whole stack is printed, past the ten lines Chrome keeps', (thrown.text.match(/at deep /g) || []).length === 15 && /at theOldRope /.test(thrown.text) && /at fromMore /.test(thrown.text), thrown.text);
  ok('kinds', 'the last replies before it, in order, by kind and target number', lines.filter((l) => /^CRASH {5}/.test(l)).map((l) => l.replace(/^CRASH +\+[\d.]+s /, '')).join('|') ===
    'Listen 1: noop|Listen 2: target ADD [2]|Listen 3: document changed in [2]|Listen 4: target CURRENT [2]|Listen 5: filter [2] count 1|Listen 6: document removed in [] out of [2]|Listen 7: target REMOVE [2] cause 7|Write 1: write stream open|Write 2: write answered x2', thrown.text);
  ok('quiet', 'and nothing that was in them: no name, no path, no token, no address query', [thrown, twice, swallowed, refused, after].every((r) => !/SECRET|Quillon|households|\?/.test(r.text)), thrown.text);
  ok('marked', 'every line starts with CRASH, so a failing gate\'s excerpt keeps it', lines.length > 10 && lines.every((l) => /^CRASH\b/.test(l)));
  ok('once', 'once per page, however often it throws', twice.out.length === 1, twice.out);
  ok('swallowed', 'a failure the client says and something swallows is reported where it was said', swallowed.out.length === 1 && /at fromMore /.test(swallowed.text), swallowed.out);
  ok('promise', 'a promise nobody caught is reported too', refused.out.length === 1 && /plain refusal/.test(refused.text), refused.out);
  ok('turn', 'an ordinary error first does not use up the client\'s turn', after.out.length === 2 && /something small/.test(after.out[0]) && /INTERNAL ASSERTION/.test(after.out[1]), after.out);
  ok('whole', 'the page itself still gets every byte', [thrown, after].every((r) => r.got === REPLIES.map(frame).join('')), thrown.got.length);
  const cuts = Math.ceil(Buffer.byteLength(REPLIES.map(frame).join('')) / CUT);
  ok('pieces', 'and it came in the pieces it was cut into', [thrown, twice, swallowed, refused, after].every((r) => r.pieces === cuts), { cuts, got: [thrown, twice, swallowed, refused, after].map((r) => r.pieces) });
  return R;
}
const MUTANTS = [
  { id: 'ten lines', want: ['where'], edit: ['Error.stackTraceLimit = 100;', ''] },
  { id: 'address kept', want: ['quiet'], edit: ["r.stack.replace(/\\?[^\\s:)]*/g, '')", 'r.stack'] },
  { id: 'the reply itself', want: ['quiet'], edit: ["return 'write answered x' + m.writeResults.length;", 'return JSON.stringify(m);'] },
  { id: 'every time', want: ['once'], edit: ['if (sent[client]) return; sent[client] = true;', ''], also: ['if (done[r.client]) return; done[r.client] = true;', ''] },
  { id: 'one turn', want: ['turn'], edit: ['client = CLIENT.test(stack);', 'client = false;'] },
  { id: 'receipts too', want: ['kinds'], edit: ['if (Array.isArray(f)) note(', 'note('] },
  { id: 'whole pieces only', want: ['kinds'], edit: ['s.buf += text;', 's.buf = text;'] },
];
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: downloadBehavior(), args: ['--no-sandbox', '--disable-gpu'] });
  let bad = 0, pass = 0, fail = 0;
  if (process.argv.includes('--self-test')) for (const m of MUTANTS) {
    const src = [m.edit, m.also].filter(Boolean).reduce((s, [a, b]) => (s !== null && s.split(a).length === 2 ? s.replace(a, () => b) : null), REAL);
    if (src === null) { bad++; console.log('  FAIL ' + m.id + ': its edit no longer applies'); continue; }
    const R = await suite(browser, base, src), left = m.want.filter((id) => R[id].c).concat(R.pieces.c ? [] : ['(not staged: the pieces were joined)']);
    if (left.length) { bad++; console.log('  FAIL ' + m.id + ' left green: ' + left.join(', ')); } else console.log('  ok   broken (' + m.id + ') turns red: ' + Object.keys(R).filter((id) => !R[id].c).join(', '));
  }
  const R = await suite(browser, base, REAL);
  Object.values(R).forEach((r) => { if (r.c) { pass++; console.log('  ok   ' + r.n); } else { fail++; console.log('  FAIL ' + r.n + '\n' + String(typeof r.x === 'string' ? r.x : JSON.stringify(r.x)).slice(0, 1800)); } });
  await browser.close(); server.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed' + (bad ? ', ' + bad + ' broken not caught' : '')); console.log('CRASH-REPORT: ' + (fail || bad ? 'FAIL' : 'PASS')); process.exit(fail || bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
