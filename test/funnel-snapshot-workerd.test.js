/* The daily funnel snapshot, counted on the REAL runtime: how many subrequests one invocation makes, and how
 * that grows with the number of households.
 *
 * WHY. From 21 Nov 2026 every snapshot failed with "Too many subrequests by single Worker invocation": the
 * reader asked Firestore twice per household (its logs and its pregnancy record) plus once per new owner,
 * and Workers Free allows 50 subrequests per invocation, for every job in the cron tick together. At 20
 * households that crossed 50. Nothing local could see it: workerd does not enforce the cap, and the Node test
 * (test/funnel-worker.test.js) stubs fetch. So this gate counts.
 *
 * HOW. worker.js runs inside workerd (Miniflare, offline). A small harness module imports it, wraps GAMES_DB so
 * every D1 call is counted (D1 calls count toward the cap), and calls the real scheduled() or the snapshot
 * alone. Every fetch the Worker makes leaves workerd through the outbound fetcher below, which counts it and
 * forwards Firestore REST calls to the Firestore EMULATOR (project rewritten to this run's), so each query is
 * answered by a real engine, not a stub. Google's token endpoint answers a fake token; any other host is
 * counted and answered 404.
 *
 * WHAT IT ASSERTS, on seeded families (25, then 50, then 2,000: today's 20 and 100 times it):
 *   1. the snapshot is written (ok = 1) and equals what workers/funnel/core.mjs derives from the seeded model,
 *      so a cheaper reader that reads the wrong thing is red;
 *   2. it carries no seeded id, name or note, and no request names mhealth, memberInfo or pregnancyArchive;
 *   3. the snapshot alone makes at most SNAPSHOT_CAP subrequests (fetch + D1) at every size, and adding
 *      1,975 households adds at most GROWTH_CAP;
 *   4. every cron wrangler.toml declares, run as one invocation each through the real scheduled() at today's
 *      size, stays at or under TICK_CAP (Workers Free allows 50), and exactly one of them writes the day's
 *      snapshot, in an invocation of at most SNAPSHOT_CAP: the snapshot has a cron of its own.
 *
 *   cd test && npx firebase-tools emulators:exec --only firestore --project demo-cubby "node funnel-snapshot-workerd.test.js"
 *   (gate funnel-snapshot-workerd, emulator tier)
 *   FUNNEL_SNAPSHOT_WORKER=<path to a worker.js>   grade that file instead (imports still come from this tree).
 *     Seen red: origin/main 964cf1a4 (the per-household reader), 6 FAIL: 64 subrequests for the snapshot alone
 *     at 25 households, 116 at 50, 4,228 at 2,000 (2.1 a household), and 90 for the one shared tick at 25, which
 *     wrote the snapshot. The fix: 15 at every size, 26 for the 15-minute tick, 15 for the snapshot's own cron.
 *     Mutants of the fix, each red here: a 1-day log window (6 FAIL), FUNNEL_CRON spelled unlike wrangler.toml
 *     (2: no cron writes the snapshot), and reading a household's first pregnancy record instead of the owner's
 *     (3: the activity counts move).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const nodeCrypto = require('crypto');
const { createRequire } = require('module');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const LIVE_PROJECT = 'little-log-a9caa';            // FS_PROJECT in worker.js
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-cubby';
const EMU = process.env.FIRESTORE_EMULATOR_HOST;
const DAY = 86400000;
const SNAPSHOT_CAP = 20;       // fetch + D1 for runFunnelSnapshot alone, at any size seeded here
const GROWTH_CAP = 2;          // extra subrequests allowed from 25 to 2,000 households
const TICK_CAP = 35;           // any one cron invocation at today's size; Workers Free allows 50
const SIZES = [25, 50, 2000];

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 400) : '')); } };

/* Offline, and checked: nothing in this process may open a socket beyond loopback. */
const outboundSockets = [];
const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|::1|\[::1\]|::ffff:127(\.\d{1,3}){3})$/i;
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connect(...args) {
  let a = args[0]; if (Array.isArray(a)) a = a[0];
  const host = a && typeof a === 'object' ? (a.path ? null : String(a.host || 'localhost')) : (typeof args[1] === 'string' ? args[1] : 'localhost');
  if (host && !LOOPBACK.test(host)) {
    outboundSockets.push(host);
    process.nextTick(() => this.destroy(Object.assign(new Error('offline: refused ' + host), { code: 'ECONNREFUSED' })));
    return this;
  }
  return realConnect.apply(this, args);
};

/* ---- the seeded world: a model the expected snapshot is derived from, and the same model in the emulator ---- */
/* FUNNEL_STAGE_NOW_BACK_MS stages a run that read NOW before a UTC midnight and reaches the last part after it: NOW's day
   is then not the Worker's day. The Worker's cron reads its own clock (scheduled() ignores scheduledTime), so the last
   part can never be pinned to NOW, only kept clear of the days the sizes write. */
const STAGE_BACK = Number(process.env.FUNNEL_STAGE_NOW_BACK_MS || 0);
const NOW = Math.floor((Date.now() - STAGE_BACK) / 60000) * 60000;   // relative, not pinned: every time below is NOW plus or minus
const INTERNAL = 'own0';
function family(i) {
  const id = 'hh' + String(i).padStart(5, '0'), owner = 'own' + i, care = i % 3 === 0 ? 'care' + i : null;
  const cohort = i % 10 === 0;
  const created = cohort ? NOW - (1 + (Math.floor(i / 10) % 25)) * DAY - 3 * 3600000 : NOW - (45 + (i % 200)) * DAY;
  const events = [];
  const ev = (time, author, type) => events.push({ id: 'e' + i + '_' + events.length, time, authorId: author, type });
  if (cohort) {
    ev(created + 3 * 60000, owner, 'feed');
    ev(created + 3600000, care || owner, 'diaper');
    if (i % 20 === 0) ev(created + DAY, owner, 'sleep');
    if (i % 30 === 0) ev(created - 2 * DAY, owner, 'feed');      // kept on the phone before signing in
  } else {
    ev(created + 3600000, owner, 'feed');
    if (i % 3 !== 2) ev(NOW - (i % 9) * DAY - 2 * 3600000, owner, 'feed');
    if (i % 3 === 0) ev(NOW - (i % 9) * DAY - 3600000, care, 'diaper');
  }
  let preg = null;
  if (i % 4 === 1) {
    preg = { stage: i % 8 === 1 ? 'expecting' : 'planning', kicks: [{ at: NOW - 2 * DAY }], observations: i % 8 === 5 ? [{ at: NOW - 3 * DAY }] : [] };
    if (i % 16 === 9) { preg.bornBabyId = 'b' + i; preg.birthAt = NOW - 5 * DAY; }
  }
  return {
    i, id, owner, care, created, events, preg,
    secondPreg: i % 40 === 1,                     // a former owner's record beside hers: hers is the one read
    babies: i % 2 === 0 ? 1 : 0,
    acq: i % 2 === 0 ? { source: ['instagram', 'tiktok', 'google'][i % 3] } : null,
    referredBy: i % 5 === 0 ? 'ref' + i : null,
    invite: i % 7 === 0, familyInvite: i % 11 === 0, link: i % 13 === 0, waitlisted: i % 6 === 0,
  };
}

/* Firestore REST values. */
const V = (x) => {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'number') return { integerValue: String(Math.round(x)) };
  if (typeof x === 'string') return { stringValue: x };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(V) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(x).map(([k, v]) => [k, V(v)])) } };
};
const fieldsOf = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v && v.__ts ? { timestampValue: new Date(v.__ts).toISOString() } : V(v)]));

function writesOf(f) {
  const docs = [];
  const put = (p, o) => docs.push({ update: { name: 'projects/' + PROJECT + '/databases/(default)/documents/' + p, fields: fieldsOf(o) } });
  const members = { [f.owner]: 'owner' }; if (f.care) members[f.care] = 'caregiver';
  const memberInfo = { [f.owner]: { name: 'Parent ' + f.i } }; if (f.care) memberInfo[f.care] = { name: 'Helper ' + f.i };
  put('households/' + f.id, { createdAt: { __ts: f.created }, ownerId: f.owner, members, memberInfo,
    app: { babies: f.babies ? [{ name: 'Babyname' + f.i }] : [] } });
  put('users/' + f.owner, Object.assign({ displayName: 'Parent ' + f.i, pregnancyArchive: { note: 'private' + f.i } },
    f.acq ? { acq: f.acq } : {}, f.referredBy ? { referredBy: f.referredBy } : {}));
  for (const e of f.events) put('households/' + f.id + '/events/' + e.id, { time: e.time, authorId: e.authorId, type: e.type, note: 'secret note ' + f.i });
  if (f.preg) {
    put('households/' + f.id + '/pregnancy/' + f.owner, { data: f.preg });
    put('households/' + f.id + '/mhealth/' + f.owner, { bp: '120/80', mood: 'private' + f.i });
  }
  // Sorts before hers, and differs in stage and log kind, so reading the wrong one changes the numbers.
  if (f.secondPreg) put('households/' + f.id + '/pregnancy/formerowner' + f.i, { data: { stage: 'planning', observations: [{ at: NOW - DAY }] } });
  if (f.invite) put('invites/a' + f.i + '@x.test', { householdId: f.id });
  if (f.familyInvite) put('invites/b' + f.i + '@x.test/from/' + f.id, { householdId: f.id });
  if (f.link) put('inviteLinks/L' + f.i, { hid: f.id });
  if (f.waitlisted) put('waitlist/' + f.owner, { uid: f.owner });
  return docs;
}

async function seed(from, to) {
  let writes = [];
  for (let i = from; i < to; i++) writes = writes.concat(writesOf(family(i)));
  for (let k = 0; k < writes.length; k += 400) {
    const r = await fetch('http://' + EMU + '/v1/projects/' + PROJECT + '/databases/(default)/documents:commit', {
      method: 'POST', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' },
      body: JSON.stringify({ writes: writes.slice(k, k + 400) }) });
    if (!r.ok) throw new Error('seed commit ' + r.status + ' ' + (await r.text()).slice(0, 200));
  }
}

/* What the snapshot must say about families 0..n-1 at `now`, from core.mjs itself. Cohort households carry
   their whole history here; the seed keeps it inside the reader's window, so any reader must agree. */
function expected(core, n, now) {
  const fams = Array.from({ length: n }, (_, i) => family(i));
  const norm = (f) => {
    const members = { [f.owner]: { role: 'owner', joinedAt: 0 } }; if (f.care) members[f.care] = { role: 'caregiver', joinedAt: 0 };
    const p = f.preg;
    const tryingLogs = p ? (p.observations || []) : [], pregLogs = p ? (p.kicks || []) : [];
    return { id: f.id, ownerId: f.owner, createdAt: f.created, isInternal: f.owner === INTERNAL, members, babyCount: f.babies,
      entries: f.events.map((e) => ({ time: e.time, authorId: e.authorId, type: e.type })),
      preg: p ? { stage: p.stage, bornAt: p.bornBabyId ? p.birthAt : 0, hadTrying: tryingLogs.length > 0,
        logTimes: tryingLogs.concat(pregLogs).map((x) => x.at) } : null };
  };
  const cohort = fams.filter((f) => f.created >= now - 30 * DAY);
  const ids = new Set(cohort.map((f) => f.id));
  const users = {}; for (const f of cohort) users[f.owner] = { acq: f.acq, referredBy: f.referredBy };
  const invited = fams.filter((f) => ids.has(f.id) && (f.invite || f.familyInvite || f.link)).map((f) => f.id);
  return {
    snap: core.snapshot({ now, households: cohort.map(norm), users, invitedHouseholdIds: invited, waitlistUids: fams.filter((f) => f.waitlisted).map((f) => f.owner) }),
    activity: core.activity({ now, households: fams.map(norm) }),
  };
}

/* ---- the harness: worker.js, unchanged, with its D1 counted ---- */
const HARNESS = `import worker, { __funnel } from './worker.js';
let d1 = 0;
const real = new WeakMap();
const stmt = (s) => { const p = new Proxy(s, { get(t, k) {
  if (k === 'bind') return (...a) => stmt(t.bind(...a));
  if (k === 'first' || k === 'all' || k === 'run' || k === 'raw') return (...a) => { d1++; return t[k](...a); };
  const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } }); real.set(p, s); return p; };
const db = (d) => new Proxy(d, { get(t, k) {
  if (k === 'prepare') return (sql) => stmt(t.prepare(sql));
  if (k === 'batch') return (list) => { d1++; return t.batch(list.map((x) => real.get(x) || x)); };
  if (k === 'exec' || k === 'dump') return (...a) => { d1++; return t[k](...a); };
  const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
const counted = (env) => Object.assign({}, env, { GAMES_DB: db(env.GAMES_DB) });
export default {
  async scheduled(event, env, ctx) {
    d1 = 0;
    if (event.cron === 'funnel-only') await __funnel.runFunnelSnapshot(counted(env), event.scheduledTime);
    else await worker.scheduled(event, counted(env), ctx);
  },
  async fetch(req, env, ctx) {
    if (new URL(req.url).pathname === '/__harness/d1') return new Response(String(d1));
    return worker.fetch(req, env, ctx);
  },
};`;

function modulesOf(file) {
  const src = fs.readFileSync(file, 'utf8');
  const modules = { 'harness.mjs': { type: 'esm', contents: HARNESS }, 'worker.js': { type: 'esm', contents: src } };
  const todo = [[src, '']];
  while (todo.length) {
    const [code, dir] = todo.pop();
    for (const im of code.matchAll(/^import\s[^;]*?from\s+['"](\.\.?\/[^'"]+)['"]/gm)) {
      const rel = path.posix.normalize(path.posix.join(dir, im[1]));
      if (modules[rel]) continue;
      const c = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      modules[rel] = { type: 'esm', contents: c };
      todo.push([c, path.posix.dirname(rel)]);
    }
  }
  return modules;
}

(async () => {
  if (!EMU) { console.log('  FAIL no FIRESTORE_EMULATOR_HOST: run inside emulators:exec (gate funnel-snapshot-workerd)'); process.exit(1); }
  const file = process.env.FUNNEL_SNAPSHOT_WORKER ? path.resolve(process.env.FUNNEL_SNAPSHOT_WORKER) : path.join(ROOT, 'worker.js');
  const core = await import(pathToFileURL(path.join(ROOT, 'workers', 'funnel', 'core.mjs')).href);
  const { findMiniflare } = await import(pathToFileURL(path.join(ROOT, 'workers', 'admin', 'dev', 'd1-miniflare.mjs')).href);
  const mfi = findMiniflare(ROOT);   // throws, with what to do, if the pinned Miniflare is not there: never a skip
  console.log('funnel-snapshot-workerd: ' + path.relative(process.cwd(), file) + ' on miniflare ' + mfi.version + ' (workerd ' + mfi.workerd + '), Firestore emulator ' + EMU + '\n');
  process.env.MINIFLARE_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-funnel-mfcache-'));
  const { Miniflare } = createRequire(__filename)(mfi.dir);

  /* Every outbound fetch, in order; `mark` is where the current invocation's began. */
  const calls = [];
  const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { 'content-type': 'application/json' } });
  async function outside(req) {
    const u = new URL(req.url);
    const body = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text();
    calls.push({ host: u.host, path: u.pathname + u.search, body });
    if (u.href === 'https://oauth2.googleapis.com/token') return J({ access_token: 'ya29.test', expires_in: 3600 });
    if (u.host === 'firestore.googleapis.com') {
      const swap = (s) => s.split('projects/' + LIVE_PROJECT + '/').join('projects/' + PROJECT + '/');
      const r = await fetch('http://' + EMU + swap(u.pathname) + u.search, { method: req.method,
        headers: { authorization: 'Bearer owner', 'content-type': 'application/json' }, body: body ? swap(body) : undefined });
      return new Response(await r.text(), { status: r.status, headers: { 'content-type': 'application/json' } });
    }
    return J({ error: 'not here' }, 404);
  }

  const { privateKey } = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const SA = { project_id: LIVE_PROJECT, client_email: 'cubby@' + LIVE_PROJECT + '.iam.gserviceaccount.com', private_key: privateKey };
  const toml = fs.readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8');
  const compatibilityDate = (/^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml) || [])[1];
  const text = (value) => ({ type: 'text', value });
  const mf = new Miniflare({
    host: '127.0.0.1', port: 0, cf: false, handleStructuredLogs: () => {},
    workers: [{
      config: { name: 'cubby', compatibilityDate, manifest: { mainModule: 'harness.mjs', modules: modulesOf(file) },
        env: { FIREBASE_SERVICE_ACCOUNT: text(JSON.stringify(SA)), INTERNAL_UIDS: text(INTERNAL), USAGE_MODE: text('off'),
          GAMES_DB: { type: 'd1', id: 'cubby-funnel-games' } } },
      dev: { outboundService: { type: 'fetcher', handler: outside } },
    }],
  });
  const stop = async () => { try { await mf.dispose(); } catch (e) {} };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { stop().then(() => process.exit(1)); });

  try {
    await mf.ready;
    const worker = await mf.getWorker();
    const games = await mf.getD1Database('GAMES_DB');
    /* One invocation: returns its fetches and D1 calls. */
    const invoke = async (cron, at) => {
      const mark = calls.length;
      await worker.scheduled({ cron, scheduledTime: new Date(at) });
      const d1 = Number(await (await mf.dispatchFetch('http://cubby.test/__harness/d1')).text());
      const mine = calls.slice(mark);
      return { fetches: mine.length, d1, total: mine.length + d1, calls: mine };
    };
        /* Key order is not meaning: by_source fills in whatever order the reader met the owners. */
    const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));
    const byHost = (cs) => { const o = {}; for (const c of cs) o[c.host] = (o[c.host] || 0) + 1; return o; };
    const secrets = (n) => { const out = []; for (let i = 0; i < n; i++) { const f = family(i); out.push(f.id, f.owner, 'Parent ' + f.i, 'Babyname' + f.i, 'secret note ' + f.i, 'private' + f.i); if (f.care) out.push(f.care, 'Helper ' + f.i); } return out; };

    const measured = {};
    let seeded = 0;
    for (const [k, n] of SIZES.entries()) {
      await seed(seeded, n); seeded = n;
      // A new UTC day each time, so each run is the day's first; and from NOW + 2 days, so none is a day the last part's
      // crons can reach (NOW's day, or the next if the run passes a midnight), whose row would then already be there.
      const at = NOW + (k + 2) * DAY;
      console.log((k + 1) + '. ' + n + ' households: the snapshot alone, one invocation');
      const m = await invoke('funnel-only', at);
      measured[n] = m;
      const day = new Date(at).toISOString().slice(0, 10);
      const row = await games.prepare('SELECT ok, reason, body FROM funnel_snapshots WHERE day = ?').bind(day).first();
      console.log('       ' + m.fetches + ' fetches ' + JSON.stringify(byHost(m.calls)) + ' + ' + m.d1 + ' D1 calls = ' + m.total + ' subrequests');
      ok('the snapshot is written and ok', !!row && row.ok === 1, row && { ok: row.ok, reason: row.reason });
      const body = row && row.body ? JSON.parse(row.body) : {};
      const exp = expected(core, n, at);
      const diff = Object.keys(exp.snap).filter((key) => canon(body[key]) !== canon(exp.snap[key]));
      ok('its funnel equals what core.mjs derives from the seeded families', diff.length === 0,
        diff.map((key) => ({ key, got: body[key], want: exp.snap[key] })));
      ok('and so does this week\'s activity of every household', canon(body.activity) === canon(exp.activity), { got: body.activity, want: exp.activity });
      const leaks = (text) => secrets(n).filter((x) => text.indexOf(x) >= 0);
      const leaked = row && row.body ? leaks(row.body) : [];
      ok('it carries no seeded id, name or note', !!(row && row.body) && leaked.length === 0, leaked.slice(0, 5));
      const PRIVATE = /mhealth|memberInfo|pregnancyArchive/;
      const asked = m.calls.map((c) => c.path + ' ' + c.body).join('\n');
      ok('no request names mhealth, memberInfo or pregnancyArchive', !PRIVATE.test(asked) && m.calls.length > 0);
      if (k === 0) {
        /* The two lines above can only report an absence, so the same matchers must find what they look for. */
        const f3 = family(3);
        ok('(companion) the leak matcher finds a planted id, name and note', leaks((row && row.body || '') + f3.id + 'Parent 3' + 'secret note 3').length === 3);
        ok('(companion) the request matcher finds a planted mhealth read', PRIVATE.test(asked + '\n/households/' + f3.id + '/mhealth/' + f3.owner));
      }
      ok('at most ' + SNAPSHOT_CAP + ' subrequests (fetch + D1) for the snapshot', m.total <= SNAPSHOT_CAP, m.total);
    }
    const first = measured[SIZES[0]], last = measured[SIZES[SIZES.length - 1]];
    const perHh = (last.total - first.total) / (SIZES[SIZES.length - 1] - SIZES[0]);
    console.log('\n' + (SIZES.length + 1) + '. growth: ' + first.total + ' at ' + SIZES[0] + ', ' + measured[SIZES[1]].total + ' at ' + SIZES[1] + ', ' + last.total + ' at ' + SIZES[SIZES.length - 1] + ' (' + perHh.toFixed(3) + ' per household)');
    ok('adding ' + (SIZES[SIZES.length - 1] - SIZES[0]) + ' households adds at most ' + GROWTH_CAP + ' subrequests', last.total - first.total <= GROWTH_CAP, last.total - first.total);

    /* The whole tick, as Cloudflare runs it, at today's size. A fresh emulator holds SIZES[0] families again. */
    /* Every cron wrangler.toml declares, each as Cloudflare runs it: one invocation each, the real scheduled(),
       at today's size (a fresh emulator holds SIZES[0] families again). Exactly one of them writes the day's
       snapshot, and none comes near the 50. */
    const crons = JSON.parse('[' + ((/^crons\s*=\s*\[([^\]]*)\]/m.exec(toml) || [])[1] || '') + ']');
    console.log('\n' + (SIZES.length + 2) + '. every cron in wrangler.toml (' + crons.join(' | ') + '), one invocation each, at ' + SIZES[0] + ' households');
    await fetch('http://' + EMU + '/emulator/v1/projects/' + PROJECT + '/databases/(default)/documents', { method: 'DELETE' });
    await seed(0, SIZES[0]);
    // The cron that writes is the one whose invocation adds a row, on whatever day the Worker's own clock says.
    const rowsNow = async () => ((await games.prepare('SELECT day, ok, reason FROM funnel_snapshots').all()).results || []);
    const shape = (c) => c.host + ' ' + c.path.replace(/\?.*$/, '').replace(/projects\/[^/]+\/databases\/\(default\)\/documents/, '…').replace(/(households|users|signinCodes)\/[^/:]+/g, '$1/{id}') + (c.body ? ' ' + ((/"collectionId":"([^"]+)"/.exec(c.body) || [])[1] || '') : '');
    const writers = [];
    for (const cron of crons) {
      const had = new Set((await rowsNow()).map((r) => r.day));
      const tick = await invoke(cron, Date.now());
      const added = (await rowsNow()).filter((r) => !had.has(r.day));
      const after = added[0] || null;
      for (const r of added) writers.push({ cron, day: r.day, total: tick.total, ok: r.ok, reason: r.reason });
      console.log('       "' + cron + '": ' + tick.fetches + ' fetches ' + JSON.stringify(byHost(tick.calls)) + ' + ' + tick.d1 + ' D1 calls = ' + tick.total + ' subrequests' + (after ? ', wrote the snapshot (' + after.day + ')' : ''));
      const paths = {}; for (const c of tick.calls) paths[shape(c)] = (paths[shape(c)] || 0) + 1;
      ok('"' + cron + '" stays at or under ' + TICK_CAP + ' subrequests (Workers Free: 50)', tick.total <= TICK_CAP, { total: tick.total, d1: tick.d1, fetches: paths });
    }
    ok('exactly one cron writes the day\'s snapshot, and it is ok', writers.length === 1 && writers[0].ok === 1, writers);
    ok('that cron\'s invocation is the snapshot\'s own: at most ' + SNAPSHOT_CAP + ' subrequests', writers.length === 1 && writers[0].total <= SNAPSHOT_CAP, writers);
  } catch (e) {
    fail++; console.log('  FAIL threw: ' + ((e && e.stack) || e));
  } finally {
    await stop();
  }
  ok('nothing in this run reached past loopback', outboundSockets.length === 0, outboundSockets);
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
