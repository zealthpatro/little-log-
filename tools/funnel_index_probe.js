#!/usr/bin/env node
/* Can production answer the funnel snapshot's care-log query? A go-live check, run BEFORE the snapshot fix
 * is merged (merge = deploy), and again whenever the snapshot's reason says "needs an index".
 *
 *   node tools/funnel_index_probe.js                 uses tools/serviceAccountKey.json beside this file
 *   node tools/funnel_index_probe.js --key=<path>    any service-account key for the project
 *
 * The key is gitignored and lives only in the main checkout's tools/. From a worktree, pass it:
 *   node tools/funnel_index_probe.js --key=<main checkout>/tools/serviceAccountKey.json
 *
 * The Firestore emulator never enforces indexes, so every emulator gate passes a query production refuses.
 * This asks production itself: the snapshot's events query (collection group, time >= 37 days ago) with
 * limit 1 and an EMPTY field mask. It is read-only, reads at most one document name, and prints only the
 * HTTP status and Firestore's status word, never a document. Exit 0 only on 200 with no error in the
 * answer; 400 FAILED_PRECONDITION means the index in firestore.indexes.json is not built yet.
 *
 * Red first: on 21 Dec 2026, before the index existed, this query answered 400 FAILED_PRECONDITION.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const keyArg = process.argv.find((a) => a.startsWith('--key='));
const keyPath = keyArg ? keyArg.slice(6) : path.join(__dirname, 'serviceAccountKey.json');
if (!fs.existsSync(keyPath)) {
  console.error('No service-account key at ' + keyPath + '. The key is gitignored and lives only in the main checkout\'s'
    + ' tools/, so from a worktree pass it: --key=<main checkout>/tools/serviceAccountKey.json');
  process.exit(2);
}
const sa = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
const DAY = 86400000;
const WINDOW_DAYS = 37; // worker.js FUNNEL_LOG_WINDOW_DAYS: the cohort's 30 days and 7 before them
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');

(async () => {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 600 });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.private_key).toString('base64url');
  const tr = await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=' + unsigned + '.' + sig });
  const tok = await tr.json();
  if (!tr.ok || !tok.access_token) { console.error('FUNNEL-INDEX: FAIL (no token, HTTP ' + tr.status + ')'); process.exit(1); }

  const structuredQuery = {
    from: [{ collectionId: 'events', allDescendants: true }],
    where: { fieldFilter: { field: { fieldPath: 'time' }, op: 'GREATER_THAN_OR_EQUAL',
      value: { integerValue: String(Date.now() - WINDOW_DAYS * DAY) } } },
    select: { fields: [] },
    limit: 1,
  };
  const r = await fetch('https://firestore.googleapis.com/v1/projects/' + sa.project_id + '/databases/(default)/documents:runQuery', {
    method: 'POST', headers: { authorization: 'Bearer ' + tok.access_token, 'content-type': 'application/json' },
    body: JSON.stringify({ structuredQuery }) });
  let word = 'unparsed';
  try {
    const j = JSON.parse(await r.text());
    const err = (Array.isArray(j) ? j : [j]).map((x) => x && x.error).find(Boolean);
    word = err ? String(err.status || err.code) : 'OK';
  } catch (e) { /* the status code still decides */ }
  const pass = r.status === 200 && word === 'OK';
  console.log('events collection-group query, time >= ' + WINDOW_DAYS + ' days ago, limit 1: HTTP ' + r.status + ' ' + word);
  if (word === 'FAILED_PRECONDITION') console.log('The collection-group index on events.time (ascending) is missing or still building. See OPERATIONS.md.');
  console.log('FUNNEL-INDEX: ' + (pass ? 'PASS' : 'FAIL'));
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('FUNNEL-INDEX: FAIL (' + (e && e.message) + ')'); process.exit(1); });
