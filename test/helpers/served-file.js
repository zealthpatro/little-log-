/* Is the file a server hands out the one on disk here? Then the verdicts of the run are about this checkout.
 *
 * A download comes in pieces, and a piece can end in the middle of a character (’ is three bytes). Added up as they come, each piece is turned
 * into text by itself and that character is garbled, so the right file looked like another. setEncoding holds the first bytes back until the
 * rest is there. A file that does differ is named with its status, both lengths and the first place where they part.
 *
 *   node test/helpers/served-file.js --self-test      a file cut inside a character, the wrong file, and a page that is not there */
const fs = require('fs'), http = require('http');

function getText(url) {
  return new Promise((resolve) => {
    http.get(url, (res) => { let b = ''; res.setEncoding('utf8'); res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, body: b })); })
      .on('error', () => resolve({ status: 0, body: '' }));
  });
}
async function servedFile(url, file) {
  const r = await getText(url), want = fs.readFileSync(file, 'utf8');
  let at = 0; while (at < want.length && r.body[at] === want[at]) at++;
  const same = r.status === 200 && r.body === want;
  return { same, why: same ? '' : 'status ' + r.status + ', ' + r.body.length + ' characters served, ' + want.length + ' on disk, the first difference at ' + at };
}
module.exports = { getText, servedFile };

if (require.main === module) (async () => {
  if (!process.argv.includes('--self-test')) { console.log('usage: node test/helpers/served-file.js --self-test'); process.exit(2); }
  const os = require('os'), path = require('path'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-served-')), file = path.join(dir, 'a.js');
  const text = '// it’s here, and it’s whole\n', whole = Buffer.from(text), cut = whole.indexOf(Buffer.from('’')) + 1;
  fs.writeFileSync(file, text);
  const srv = http.createServer((q, s) => {
    if (q.url === '/gone') { s.writeHead(404); return s.end(whole); }
    if (q.url === '/other') return s.end(text.replace('whole', 'other'));
    s.write(whole.subarray(0, cut)); setTimeout(() => s.end(whole.subarray(cut)), 60);   // two pieces, parted inside the first ’
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const at = 'http://127.0.0.1:' + srv.address().port; let bad = 0;
  const ok = (n, c, x) => { if (!c) bad++; console.log((c ? '  ok   ' : '  FAIL ') + n + (c ? '' : '  ' + JSON.stringify(x))); };
  const plain = await new Promise((r) => http.get(at + '/cut', (res) => { let b = '', n = 0; res.on('data', (d) => { n++; b += d; }); res.on('end', () => r({ b, n })); }));
  ok('the staged file does come in two pieces, and added up as they come it is not the file', plain.n === 2 && plain.b !== text, plain);
  const good = await servedFile(at + '/cut', file); ok('read here, it is', good.same && !good.why, good);
  const other = await servedFile(at + '/other', file); ok('another file is not, and the first difference is named', !other.same && other.why.endsWith('at ' + text.indexOf('whole')) && /status 200/.test(other.why), other);
  const gone = await servedFile(at + '/gone', file); ok('nor is a page that is not there, whatever it says', !gone.same && /status 404/.test(gone.why), gone);
  srv.close(); console.log('SERVED-FILE: ' + (bad ? 'FAIL' : 'PASS')); process.exit(bad ? 1 : 0);
})();
