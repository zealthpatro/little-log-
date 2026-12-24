#!/usr/bin/env node
/* Does a secret ride along in what this repo is about to publish? The repo is public.
 *
 *   node tools/secret_shape_check.js              every tracked file in this checkout (the gate)
 *   node tools/secret_shape_check.js --staged     the staged content only (.githooks/pre-commit runs this)
 *   node tools/secret_shape_check.js --stdin      every new object in the pushed range, read from git's
 *                                                 pre-push stdin (.githooks/pre-push runs this; read-only)
 *   node tools/secret_shape_check.js --self-test  plant each shape in a throwaway repo, each must go red;
 *                                                 then judge this checkout
 *   --quiet                                       print nothing when nothing is found (the hooks use it)
 *
 * WHAT COUNTS. A Paddle API key (pdl_live_apikey_ / pdl_sdbx_apikey_, the documented shape), a Paddle
 * notification-destination secret (pdl_ntfset_), a PEM private-key block with a real body, and a JSON
 * "private_key" that holds one even with its markers gone, the JSON written out, escaped inside a string, or
 * base64-encoded on one line. A body is counted line by line, splitting on real newlines and on JSON's \n
 * escapes, after quotes, commas, concatenation pluses, a leading "> " or "# " and a trailing shell
 * continuation are trimmed from each line: only lines made wholly of base64 count, and 40 such characters
 * is a key (an Ed25519 key is 64, an App Store .p8 about 200, RSA 2048 about 1,600). So the short fake PEMs the
 * tests use (bodies like "not-a-real-key-just-bytes") stay green. Paddle client-side tokens are public by
 * design and are not matched.
 *
 * WHY. Paddle revokes an API key it finds in a public repository, so a committed key is an outage as well
 * as a leak, and the service-account key is read and write on every family's data. pre-commit stops it in
 * the staged files; pre-push stops it anywhere in the pushed range, including a commit that added a key
 * and a later one that took it out (both are published by the push). Nothing it prints repeats a value:
 * only the file, the line and what kind of secret it is.
 */
'use strict';
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ARGS = process.argv.slice(2);
const QUIET = ARGS.includes('--quiet');
const ZERO = /^0+$/;
const MAX_BYTES = 20 * 1024 * 1024;   // a text file bigger than this is not something a person pasted a key into
const MIN_KEY_CHARS = 40;

const PADDLE_KEY = /pdl_(?:live|sdbx)_apikey_[a-zA-Z\d]{26}_[a-zA-Z\d]{22}_[a-zA-Z\d]{3}/g;
const PADDLE_NTF = /pdl_ntfset_[a-zA-Z0-9]{26}_[a-zA-Z0-9]{32}/g;
const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g;
const PEM_END = /-----END [A-Z0-9 ]*PRIVATE KEY-----/;
const SA_KEY = /"private_key"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
/* A base64 run of 200 or more characters that starts like encoded JSON ('{"', '{ ', '{' and a newline). */
const B64_JSON = /(?<![A-Za-z0-9+/])e[wy][A-Za-z0-9+/]{198,}={0,2}(?![A-Za-z0-9+/=])/g;

/* Base64 characters in a key body, counted only on lines that are wholly base64. */
function keyChars(body) {
  let n = 0;
  for (const seg of String(body).split(/\\+[nr]|[\r\n]/)) {
    const s = seg.replace(/\\\//g, '/').replace(/^[\s"'`+,>#]+/, '').replace(/[\s"'`+,;)\\]+$/, '');
    if (s.length >= 4 && /^[A-Za-z0-9+/]+={0,2}$/.test(s)) n += s.length;
  }
  return n;
}

const lineAt = (text, i) => text.slice(0, i).split('\n').length;

/* Every secret in one text: [{ kind, line }]. Never the value. `nested` is set when the text was decoded from a
   base64 run, so a decoded text is not decoded again. */
function findSecrets(text, nested) {
  const out = [];
  const add = (kind, i) => out.push({ kind, line: lineAt(text, i) });
  for (const m of text.matchAll(PADDLE_KEY)) add('a Paddle API key', m.index);
  for (const m of text.matchAll(PADDLE_NTF)) add('a Paddle notification secret', m.index);
  for (const m of text.matchAll(PEM_BEGIN)) {
    const from = m.index + m[0].length;
    const rest = text.slice(from, from + 16384);
    const end = PEM_END.exec(rest);
    if (keyChars(end ? rest.slice(0, end.index) : rest) >= MIN_KEY_CHARS) add('a private key', m.index);
  }
  /* A "private_key" value, with or without its markers, whatever else the JSON holds. Read as written and, when
     the JSON sits escaped inside a string (\"private_key\"), once more with one level of escapes taken off;
     that removes backslashes only, so every line number stays where it was. */
  const views = [text];
  if (text.includes('\\"private_key\\"')) views.push(text.replace(/\\(["\\])/g, '$1'));
  for (const view of views) {
    for (const m of view.matchAll(SA_KEY)) {
      const body = m[1].replace(/-----(?:BEGIN|END) [A-Z0-9 ]*PRIVATE KEY-----/g, '\\n');
      const line = lineAt(view, m.index);
      if (keyChars(body) >= MIN_KEY_CHARS && !out.some((h) => h.line === line && /private key|service-account key/.test(h.kind))) out.push({ kind: 'a service-account key', line });
    }
  }
  /* A whole JSON file base64-encoded on one line (how a service-account key is often put in an env var). */
  if (!nested) {
    for (const m of text.matchAll(B64_JSON)) {
      const inner = findSecrets(Buffer.from(m[0], 'base64').toString('utf8'), true);
      if (inner.length) add([...new Set(inner.map((h) => h.kind))].join(' and ') + ', base64-encoded', m.index);
    }
  }
  return out;
}

function scanBuffer(buf) {
  if (!buf || buf.length > MAX_BYTES) return [];
  if (buf.subarray(0, 8000).includes(0)) return [];   // binary
  return findSecrets(buf.toString('utf8'));
}

const git = (cwd, args, opts) => execFileSync('git', args, Object.assign({ cwd, maxBuffer: 1024 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] }, opts || {}));
const gitText = (cwd, args, opts) => git(cwd, args, Object.assign({ encoding: 'utf8' }, opts || {})).toString();
const tryGit = (cwd, args) => { try { return gitText(cwd, args).trim(); } catch (e) { return null; } };

/* Read many objects at once: [{ sha, type, buf }]. Trees are skipped (binary, and their names are scanned
   as paths by nobody). Anything over MAX_BYTES is skipped. */
function readObjects(cwd, shas) {
  if (!shas.length) return [];
  const check = gitText(cwd, ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], { input: shas.join('\n') + '\n' });
  const want = [];
  for (const l of check.split('\n')) {
    const [sha, type, size] = l.split(' ');
    if (!sha || type === 'tree' || type === undefined || Number(size) > MAX_BYTES) continue;
    if (type === 'missing') throw new Error('object ' + sha.slice(0, 12) + ' is missing');
    want.push(sha);
  }
  if (!want.length) return [];
  const raw = git(cwd, ['cat-file', '--batch'], { input: want.join('\n') + '\n' });
  const out = [];
  let at = 0;
  while (at < raw.length) {
    const nl = raw.indexOf(10, at);
    if (nl < 0) break;
    const [sha, type, size] = raw.subarray(at, nl).toString('utf8').split(' ');
    const n = Number(size);
    out.push({ sha, type, buf: raw.subarray(nl + 1, nl + 1 + n) });
    at = nl + 1 + n + 1;
  }
  return out;
}

/* Every tracked file of the checkout at `root`, as it is on disk. */
function scanTracked(root) {
  const hits = [];
  const files = git(root, ['ls-files', '-z']).toString('utf8').split('\0').filter(Boolean);
  for (const f of files) {
    const abs = path.join(root, f);
    let st;
    try { st = fs.lstatSync(abs); } catch (e) { continue; }   // deleted in the working tree
    if (!st.isFile() || st.size > MAX_BYTES) continue;
    for (const h of scanBuffer(fs.readFileSync(abs))) hits.push(Object.assign({ where: f }, h));
  }
  return { hits, scanned: files.length + ' tracked files' };
}

/* What the commit will record: the index git is committing from (GIT_INDEX_FILE when git sets one, as
   `git commit -o <paths>` does), never the working tree. */
function scanStaged(cwd) {
  const raw = git(cwd, ['diff', '--cached', '--raw', '-z', '--no-abbrev', '--diff-filter=ACMRT', '--no-renames']).toString('utf8');
  const parts = raw.split('\0');
  const blobs = new Map();
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const meta = parts[i].replace(/^:/, '').split(' ');
    if (meta.length < 4) continue;
    blobs.set(meta[3], parts[i + 1]);
  }
  const hits = [];
  for (const o of readObjects(cwd, [...blobs.keys()])) for (const h of scanBuffer(o.buf)) hits.push(Object.assign({ where: blobs.get(o.sha) + ' (staged)' }, h));
  return { hits, scanned: blobs.size + ' staged files' };
}

/* Every object the push would publish: everything reachable from each pushed sha that is not already on the
   remote (its old sha for that ref, and every remote-tracking ref). Read-only. A deleted ref publishes nothing. */
function scanPushed(cwd, stdinText) {
  const hits = [];
  let n = 0, refs = 0;
  for (const line of String(stdinText || '').split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p.length < 4) continue;
    const [localRef, localSha, , remoteSha] = p;
    if (ZERO.test(localSha)) continue;
    refs++;
    const args = ['rev-list', '--objects', localSha, '--not'];
    if (!ZERO.test(remoteSha) && tryGit(cwd, ['cat-file', '-e', remoteSha + '^{commit}']) !== null) args.push(remoteSha);
    args.push('--remotes');
    const listed = gitText(cwd, args).split('\n').filter(Boolean);
    const names = new Map();
    for (const l of listed) { const sp = l.indexOf(' '); names.set(sp < 0 ? l : l.slice(0, sp), sp < 0 ? '' : l.slice(sp + 1)); }
    n += names.size;
    for (const o of readObjects(cwd, [...names.keys()])) {
      const label = o.type === 'commit' ? 'the message of commit ' + o.sha.slice(0, 10) : (names.get(o.sha) || o.type) + ' at ' + o.sha.slice(0, 10);
      for (const h of scanBuffer(o.buf)) hits.push(Object.assign({ where: label + ' (' + localRef + ')' }, h));
    }
  }
  return { hits, scanned: n + ' new objects in ' + refs + ' pushed ref' + (refs === 1 ? '' : 's') };
}

function report(r, label) {
  if (!r.hits.length && QUIET) return 0;
  console.log('\nsecret shapes, ' + label + ': ' + r.scanned);
  if (!r.hits.length) { console.log('  ok   no Paddle key, notification secret, private key or service-account key'); return 0; }
  for (const h of r.hits) console.log('  FAIL ' + h.where + ':' + h.line + ' holds ' + h.kind);
  console.log('  -> take it out before it is published (the repo is public). A Worker secret goes in with');
  console.log('     `npx wrangler secret put <NAME>` in your own terminal, never into a file. If it was ever');
  console.log('     pushed, rotate it: deleting it from the tree does not take it out of the history.');
  return 1;
}

/* ---------- self-test: a throwaway repo, the real CLI, every shape ---------- */
function cleanGitEnv() {
  const env = {};
  for (const k of Object.keys(process.env)) if (!/^GIT_/.test(k)) env[k] = process.env[k];
  return Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull });
}

function selfTest() {
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(x).slice(0, 700) : '')); } };
  console.log('\nsecret shapes, self-test: each planted in a throwaway repo, through the real command\n');
  const crypto = require('crypto');
  /* Fixtures are built at run time, so this file never holds a matching string itself. */
  const pemOf = (k) => k.export({ type: 'pkcs8', format: 'pem' });
  const RSA = pemOf(crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey);
  const EC = pemOf(crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey);
  const ED = pemOf(crypto.generateKeyPairSync('ed25519').privateKey);
  const alnum = (n, seed) => { let s = ''; for (let i = 0; i < n; i++) s += 'aZ09xQ7mK2'[(i * 7 + seed) % 10]; return s; };
  const PADDLE_LIVE = 'pdl_' + 'live_apikey_' + alnum(26, 1).toLowerCase() + '_' + alnum(22, 2) + '_' + alnum(3, 3);
  const PADDLE_SDBX = 'pdl_' + 'sdbx_apikey_' + alnum(26, 4).toLowerCase() + '_' + alnum(22, 5) + '_' + alnum(3, 6);
  const NTFSET = 'pdl_' + 'ntfset_' + alnum(26, 7) + '_' + alnum(32, 8);
  const SA = JSON.stringify({ type: 'service_account', project_id: 'sample-project', private_key_id: 'abc', private_key: RSA, client_email: 'x@sample-project.iam.gserviceaccount.com' }, null, 2);
  const bodyOf = (pem) => pem.split('\n').filter((l) => l && !/-----/.test(l)).join('\n');
  const SA_BARE = JSON.stringify({ type: 'service_account', private_key: bodyOf(RSA) });
  const B64 = (n) => { let s = ''; for (let i = 0; i < n; i++) s += 'QUJDRGVm'[i % 8]; return s; };
  const markers = (body) => '-----BEGIN ' + 'PRIVATE KEY-----\n' + body + '\n-----END ' + 'PRIVATE KEY-----\n';

  /* The detector alone first, on strings: each shape found, nothing echoed, the fakes left alone. */
  const kinds = (t) => findSecrets(t).map((h) => h.kind);
  ok('a raw RSA private key is found', kinds('const k = `' + RSA + '`;').includes('a private key'));
  ok('an EC P-256 key (the App Store .p8 kind) is found', kinds(EC).includes('a private key'));
  ok('an Ed25519 key (64 base64 characters) is found', kinds(ED).includes('a private key'));
  ok('a service-account JSON, its key JSON-escaped (\\n inside one string), is found', kinds(SA).length >= 1 && /\\n/.test(SA));
  ok('a service-account JSON with the PEM markers stripped is still found', kinds(SA_BARE).includes('a service-account key'));
  const NO_TYPE = JSON.stringify({ project_id: 'sample-project', private_key: bodyOf(RSA) });
  ok('a markerless private_key in JSON with no "type" line is still found', kinds(NO_TYPE).includes('a service-account key'), JSON.stringify(findSecrets(NO_TYPE)));
  const DOUBLE = 'const sa = ' + JSON.stringify(NO_TYPE) + ';';
  ok('the same, escaped twice inside a JS string, is found', /\\"private_key\\"/.test(DOUBLE) && kinds(DOUBLE).includes('a service-account key'), JSON.stringify(findSecrets(DOUBLE)));
  const AFTER = Array.from({ length: 30 }, () => 's = "\\"q\\"";').join('\n') + '\n' + DOUBLE;
  ok('and is reported at its own line (31), after 30 lines of other escapes', (findSecrets(AFTER)[0] || {}).line === 31, JSON.stringify(findSecrets(AFTER)));
  const B64_PRETTY = 'GOOGLE_SA=' + Buffer.from(SA).toString('base64');
  const B64_MIN = "const sa = '" + Buffer.from(JSON.stringify({ type: 'service_account', private_key: RSA })).toString('base64') + "';";
  ok('a whole service-account JSON, base64-encoded on one line (the env-var form), is found, pretty or minified',
    findSecrets(B64_PRETTY).length >= 1 && findSecrets(B64_MIN).length >= 1, JSON.stringify([findSecrets(B64_PRETTY), findSecrets(B64_MIN)]));
  const QUOTED = markers(B64(64)).split('\n').map((l) => '> ' + l).join('\n');
  const CONT = markers(B64(64)).split('\n').map((l) => l + ' \\').join('\n');
  const HASHED = markers(B64(64)).split('\n').map((l) => '# ' + l).join('\n');
  ok('a key quoted with "> ", commented with "# ", or with each line ending in a shell continuation is found',
    kinds(QUOTED).length === 1 && kinds(HASHED).length === 1 && kinds(CONT).length === 1, JSON.stringify([findSecrets(QUOTED), findSecrets(HASHED), findSecrets(CONT)]));
  ok('companion: a long base64 run that decodes to JSON with no key in it is not matched',
    kinds('x = "' + Buffer.from(JSON.stringify({ name: 'a'.repeat(400), n: 1 })).toString('base64') + '"').length === 0);
  ok('companion: a "private_key" holding a short fake value is not matched',
    kinds(JSON.stringify({ private_key: markers('not-a-real-key-just-bytes') })).length === 0 && kinds(JSON.stringify({ private_key: 'abc' })).length === 0);
  ok('a Paddle live API key is found', kinds('KEY=' + PADDLE_LIVE).includes('a Paddle API key'));
  ok('a Paddle sandbox API key is found', kinds('"' + PADDLE_SDBX + '"').includes('a Paddle API key'));
  ok('a Paddle notification secret is found, inside a longer word too', kinds('x' + NTFSET + 'y').includes('a Paddle notification secret'));
  ok('a body of 40 base64 characters between the markers is a key', kinds(markers(B64(40))).length === 1);
  ok('and 39 is not (the boundary)', kinds(markers(B64(39))).length === 0);
  ok('a key split into concatenated JS strings is still found', kinds(markers(B64(64)).split('\n').map((l) => "'" + l + "\\n' +").join('\n')).length === 1);
  ok('the line number points at the key', (findSecrets('a\nb\n' + RSA)[0] || {}).line === 3, JSON.stringify(findSecrets('a\nb\n' + RSA)));
  ok('a Paddle client-side token (public by design) is not matched', kinds('token: "live_' + alnum(27, 9) + '"').length === 0);
  ok('a PEM regex in code (deploy_exclusion_check.js) is not matched', kinds('const KEY_BYTES = /-----BEGIN [A-Z ]*PRIVATE KEY-----|"private_key"\\s*:/;').length === 0);
  ok('code between two marker strings is not a key body', kinds("const pem = sa.replace('-----BEGIN " + "PRIVATE KEY-----', '').split('\\n').map((line) => line.trim()).filter(Boolean).join('');\nconst end = '-----END " + "PRIVATE KEY-----';").length === 0);
  /* The must-stay-green rows: the fakes the real tests use, read from this tree. */
  const FAKES = ['test/dose-ticket.test.js', 'test/signin-email.test.js', 'test/admin-access.test.js'];
  for (const f of FAKES) {
    let src = '';
    try { src = fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) {}
    ok(f + ' (its short fake PEM) stays green', !!src && /PRIVATE KEY/.test(src) && findSecrets(src).length === 0, src ? JSON.stringify(findSecrets(src)) : 'missing');
  }

  /* Through the real command in a throwaway repo, with nothing of this machine's git in it. */
  const env = cleanGitEnv();
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-secretshape-'));
  const W = path.join(T, 'work');
  const g = (args) => execFileSync('git', args, { cwd: W, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const w = (p, s) => { fs.mkdirSync(path.dirname(path.join(W, p)), { recursive: true }); fs.writeFileSync(path.join(W, p), s); };
  const run = (args, input) => {
    const r = spawnSync(process.execPath, [path.join(W, 'tools', 'secret_shape_check.js')].concat(args), { cwd: W, env, input: input || '', encoding: 'utf8' });
    return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
  };
  const VALUES = [bodyOf(RSA).split('\n')[1], bodyOf(EC).split('\n')[0], PADDLE_LIVE, PADDLE_SDBX, NTFSET];
  const leaks = (out) => VALUES.some((v) => out.includes(v));
  try {
    fs.mkdirSync(W);
    g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 'shape@example.test']); g(['config', 'user.name', 'shape test']); g(['config', 'commit.gpgsign', 'false']);
    w('tools/secret_shape_check.js', fs.readFileSync(__filename, 'utf8'));
    for (const f of FAKES) w(f, fs.readFileSync(path.join(ROOT, f), 'utf8'));
    w('README.md', 'x\n');
    g(['add', '-A']); g(['commit', '-q', '-m', 'root']);
    const root = g(['rev-parse', 'HEAD']);

    let r = run([]);
    ok('tracked: a clean tree with the three fake-PEM tests passes', r.code === 0 && /no Paddle key/.test(r.out), r.out);

    const STAGED = [
      ['a full-length private key in a renamed text file', 'notes/key.txt', RSA],
      ['a JSON-escaped service-account key', 'config/sa.json', SA],
      ['a Paddle API key in a config file', 'workers/pro-billing/vars.toml', 'PADDLE_API_KEY = "' + PADDLE_LIVE + '"\n'],
      ['a Paddle notification secret in a test', 'test/x.test.js', "const SECRET = '" + NTFSET + "';\n"],
    ];
    for (const [label, file, body] of STAGED) {
      w(file, body); g(['add', file]);
      r = run(['--staged', '--quiet']);
      ok('staged: ' + label + ' goes RED, naming the file (even with --quiet)', r.code === 1 && r.out.includes(file) && /FAIL/.test(r.out), r.out);
      ok('staged: and the output never repeats the value', !leaks(r.out), r.out);
      g(['rm', '-q', '--cached', file]); fs.rmSync(path.join(W, file));
    }
    /* A typechange: a symlink committed, then replaced by a file that holds a key. */
    fs.symlinkSync('README.md', path.join(W, 'notes-link')); g(['add', 'notes-link']); g(['commit', '-q', '-m', 'a link']);
    fs.unlinkSync(path.join(W, 'notes-link')); w('notes-link', RSA); g(['add', 'notes-link']);
    r = run(['--staged', '--quiet']);
    ok('staged: a symlink replaced by a file holding a key (a typechange) goes RED', r.code === 1 && r.out.includes('notes-link') && !leaks(r.out), r.out);
    g(['reset', '-q', '--hard', 'HEAD~1']);
    r = run(['--staged']);
    ok('staged: companion, nothing staged passes', r.code === 0, r.out);
    r = run(['--staged', '--quiet']);
    ok('staged: --quiet prints nothing when nothing is found', r.code === 0 && r.out === '', r.out);
    w('docs/fakes.js', fs.readFileSync(path.join(ROOT, 'test', 'dose-ticket.test.js'), 'utf8')); g(['add', 'docs/fakes.js']);
    r = run(['--staged']);
    ok('staged: companion, a staged copy of a fake-PEM test passes', r.code === 0 && /1 staged files/.test(r.out), r.out);
    g(['rm', '-q', '--cached', 'docs/fakes.js']); fs.rmSync(path.join(W, 'docs', 'fakes.js'));
    /* The index git commits from, not the working tree: a key in the working copy but not staged passes, and a
       key staged and then cleaned in the working copy still fails. */
    w('notes/a.txt', 'clean\n'); g(['add', 'notes/a.txt']); w('notes/a.txt', RSA);
    r = run(['--staged']);
    ok('staged: a key only in the working copy (not staged) is not what the commit records, so it passes', r.code === 0, r.out);
    w('notes/a.txt', RSA); g(['add', 'notes/a.txt']); w('notes/a.txt', 'clean\n');
    r = run(['--staged']);
    ok('staged: a key staged and then cleaned in the working copy still goes RED', r.code === 1, r.out);
    g(['rm', '-q', '-f', '--cached', 'notes/a.txt']); fs.rmSync(path.join(W, 'notes', 'a.txt'));

    /* Tracked mode reads the tree on disk. */
    w('config/old.json', SA); g(['add', 'config/old.json']); g(['commit', '-q', '-m', 'oops']);
    r = run([]);
    ok('tracked: a committed service-account key goes RED', r.code === 1 && r.out.includes('config/old.json'), r.out);
    g(['rm', '-q', 'config/old.json']); g(['commit', '-q', '-m', 'take it out']);
    const cleaned = g(['rev-parse', 'HEAD']);
    r = run([]);
    ok('tracked: and the tree is green again once it is gone', r.code === 0, r.out);

    /* --stdin: the push publishes every commit in the range, so a key added and then removed is still red. */
    const Z = '0'.repeat(40);
    r = run(['--stdin'], 'refs/heads/f ' + cleaned + ' refs/heads/f ' + root + '\n');
    ok('pushed: a range with a key added and then removed goes RED (both commits are published)', r.code === 1 && /config\/old\.json/.test(r.out), r.out);
    ok('pushed: and the output never repeats the value', !leaks(r.out), r.out);
    r = run(['--stdin'], 'refs/heads/f ' + cleaned + ' refs/heads/f ' + Z + '\n');
    ok('pushed: a new branch with no remote is judged from its whole history, and goes RED', r.code === 1, r.out);
    const bare = path.join(T, 'origin.git');
    execFileSync('git', ['init', '-q', '--bare', bare], { env });
    g(['remote', 'add', 'origin', bare]); g(['push', '-q', 'origin', 'main']); g(['fetch', '-q', 'origin']);
    w('docs/notes.md', 'words\n'); g(['add', 'docs/notes.md']); g(['commit', '-q', '-m', 'docs']);
    const docs = g(['rev-parse', 'HEAD']);
    r = run(['--stdin'], 'refs/heads/f ' + docs + ' refs/heads/f ' + Z + '\n');
    const counted = Number((/(\d+) new objects/.exec(r.out) || [])[1]);
    ok('pushed: companion, a new branch on top of what the remote has scans only the new commit (' + counted + ' objects), and passes',
      r.code === 0 && counted > 0 && counted < 10, r.out);
    g(['commit', '-q', '--allow-empty', '-m', 'notes\n\nkey ' + PADDLE_SDBX]);
    r = run(['--stdin'], 'refs/heads/f ' + g(['rev-parse', 'HEAD']) + ' refs/heads/f ' + docs + '\n');
    ok('pushed: a key in a commit message goes RED', r.code === 1 && /message of commit/.test(r.out), r.out);
    g(['reset', '-q', '--hard', docs]);
    r = run(['--stdin'], '(delete) ' + Z + ' refs/heads/f ' + docs + '\n');
    ok('pushed: deleting a remote branch publishes nothing and passes', r.code === 0, r.out);
    r = run(['--stdin'], 'refs/heads/f ' + 'f'.repeat(40) + ' refs/heads/f ' + docs + '\n');
    ok('pushed: a sha git cannot read fails closed', r.code === 1 && /cannot/.test(r.out), r.out);
  } catch (e) {
    ok('the self-test ran to its end', false, e && e.stack || e);
  } finally {
    fs.rmSync(T, { recursive: true, force: true });
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  return fail;
}

if (require.main === module) {
  let code = 0;
  try {
    if (ARGS.includes('--self-test')) {
      code = selfTest() ? 1 : 0;
      code = report(scanTracked(ROOT), 'this checkout') || code;
    } else if (ARGS.includes('--staged')) {
      code = report(scanStaged(process.cwd()), 'the staged files');
    } else if (ARGS.includes('--stdin')) {
      code = report(scanPushed(process.cwd(), fs.readFileSync(0, 'utf8')), 'the pushed range');
    } else {
      code = report(scanTracked(ROOT), 'this checkout');
    }
  } catch (e) {
    console.log('\nsecret shapes: cannot read what is being published, so it is refused: ' + String(e && e.message || e).split('\n')[0]);
    code = 1;
  }
  if (code || !QUIET) console.log('SECRET-SHAPE: ' + (code ? 'FAIL' : 'PASS'));
  process.exit(code);
}
module.exports = { findSecrets, keyChars, scanTracked, scanStaged, scanPushed, MIN_KEY_CHARS };
