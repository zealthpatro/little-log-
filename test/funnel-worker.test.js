/* The funnel's Worker half: the step counter, the daily snapshot, the erasure count, the Monday digest.
 *
 *   node test/funnel-worker.test.js
 *
 * D1 is real SQLite here (node:sqlite), not a fake, so the upserts are exercised as written.
 * Firestore is a recorder that answers from fixtures and logs every URL it was asked for, which is how
 * this proves the snapshot never requests her private health, her loss archive, or anyone's name:
 * not by reading the code, but by watching what it actually fetched.
 */
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { generateKeyPairSync } = require('crypto');

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail !== undefined ? '\n         ' + JSON.stringify(detail).slice(0, 400) : '')); }
};

/* A D1-shaped shim over a real SQLite database. */
function makeD1() {
  const db = new DatabaseSync(':memory:');
  const prepare = (sql) => {
    let args = [];
    const st = {
      bind: (...a) => { args = a; return st; },
      run: async () => { db.prepare(sql).run(...args); return { success: true }; },
      first: async () => { const r = db.prepare(sql).get(...args); return r ? Object.assign({}, r) : null; },
      all: async () => ({ results: db.prepare(sql).all(...args).map((r) => Object.assign({}, r)) }),
    };
    return st;
  };
  return { prepare, batch: async (sts) => { for (const s of sts) await s.run(); return []; }, raw: db };
}

const DAY = 86400000;
const NOW = Date.UTC(2026, 8, 28, 1, 0, 0);          // a Monday, 01:00 UTC
const HH = 'HHID_live_q1', HH2 = 'HHID_founder_q2', OWNER = 'UID_owner_q3', CARE = 'UID_care_q4', FOUNDER = 'UID_founder_q5';
const OLD = 'HHID_old_q6', OLDO = 'UID_oldowner_q7', OLDC = 'UID_oldcare_q8';   // signed up long before the cohort window

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = { project_id: 'little-log-a9caa', client_email: 'x@y.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };

const ts = (ms) => ({ timestampValue: new Date(ms).toISOString() });
const int = (n) => ({ integerValue: String(n) });
const str = (x) => ({ stringValue: x });
const hhDoc = (id, owner, members, babies) => ({
  name: 'projects/p/databases/(default)/documents/households/' + id,
  fields: {
    createdAt: ts(NOW - 5 * DAY), ownerId: str(owner),
    members: { mapValue: { fields: Object.fromEntries(Object.entries(members).map(([u, r]) => [u, str(r)])) } },
    app: { mapValue: { fields: { babies: { arrayValue: { values: babies.map(() => ({ mapValue: { fields: { name: str('Bo') } } })) } } } } },
  },
});
const evDoc = (hid, t, author, type) => ({ name: 'projects/p/databases/(default)/documents/households/' + hid + '/events/e' + t, fields: { time: int(t), authorId: str(author), type: str(type) } });

/* The Firestore recorder. Since Dec 2026 the reader asks one query per collection, never one per household,
   so this answers by the query's collection (and honours its limit, as Firestore does), and keeps every
   query it was sent in `queries`. */
function firestore(opts) {
  opts = opts || {};
  const seen = [], bodies = [], queries = [];
  let spent = 0;   // reads the Worker has been billed so far, to know what limit each query must carry
  const fetchImpl = async (url, init) => {
    url = String(url); seen.push(url);
    const body = init && init.body ? String(init.body) : '';
    if (body && /:(runQuery|batchGet)$/.test(url)) bodies.push(body);
    const j = (o, status) => ({ ok: (status || 200) < 300, status: status || 200, json: async () => o, text: async () => JSON.stringify(o) });
    if (url.indexOf('oauth2.googleapis.com') >= 0) return j({ access_token: 'tok' });
    if (url.indexOf('api.resend.com') >= 0) { (opts.mail || []).push(JSON.parse(init.body)); return j({ id: 'm' }); }
    if (opts.failAll) return j({ error: 'down' }, 503);
    if (url.endsWith(':batchGet')) {
      const b = JSON.parse(body); queries.push({ batchGet: b }); spent += b.documents.length;
      /* As Firestore does: one name that is not a document path fails the whole batch. */
      if (b.documents.some((name) => name.split('/documents/users/')[1].indexOf('/') >= 0)) return j({ error: { code: 400, status: 'INVALID_ARGUMENT' } }, 400);
      return j(b.documents.map((name) => ({ found: { name, fields: { acq: { mapValue: { fields: { source: str('instagram') } } } } } })));
    }
    if (!url.endsWith(':runQuery')) return j({}, 404);
    const sq = JSON.parse(body).structuredQuery; queries.push(Object.assign({ wantLimit: 15000 - spent + 1 }, sq));
    if (opts.onQuery) opts.onQuery(sq);
    const from = sq.from[0], coll = from.collectionId, group = !!from.allDescendants;
    const answer = (docs) => { const out = docs.slice(0, sq.limit); spent += Math.max(1, out.length); return j(out.map((d) => ({ document: d }))); };
    const cohort = [hhDoc(HH, OWNER, { [OWNER]: 'owner', [CARE]: 'caregiver' }, [1]), hhDoc(HH2, FOUNDER, { [FOUNDER]: 'owner' }, [1, 2])]
      .concat(opts.badOwner ? [hhDoc('HHID_bad_q9', 'x/y', { 'x/y': 'owner' }, [])] : []);
    if (coll === 'households' && !group) {
      if (sq.where) return answer(cohort);
      return answer(cohort.concat([{ name: 'projects/p/databases/(default)/documents/households/' + OLD, fields: { ownerId: str(OLDO),
        members: { mapValue: { fields: { [OLDO]: str('owner'), [OLDC]: str('caregiver') } } } } }]));
    }
    if (coll === 'events' && group) {
      if (opts.noIndex) return j([{ error: { code: 400, status: 'FAILED_PRECONDITION', message: 'The query requires a COLLECTION_GROUP_ASC index for collection events and field time.' } }], 400);
      /* A failure after the answer has begun: a 200 whose last element is the error. */
      if (opts.streamError) return j([{ document: evDoc(HH, NOW - 4 * DAY, OWNER, 'feed') }, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for projects/little-log-a9caa' } }]);
      const many = opts.manyEvents ? Array.from({ length: opts.manyEvents }, (_, i) => evDoc(HH, NOW - 4 * DAY + i + 1, OWNER, 'feed')) : [];
      return answer([evDoc(HH, NOW - 4 * DAY, OWNER, 'feed'), evDoc(HH, NOW - 4 * DAY + 3600000, CARE, 'diaper'), evDoc(HH2, NOW - DAY, FOUNDER, 'feed'),
        evDoc(OLD, NOW - DAY, OLDO, 'feed'), evDoc(OLD, NOW - DAY + 60000, OLDC, 'diaper'),
        /* 'events' collections that are not a family's logs: a collection-group query finds them too, one of
           them nested deeper inside a family, where a parse that takes the first id after /households/ counts it. */
        { name: 'projects/p/databases/(default)/documents/users/' + OWNER + '/events/stray', fields: { time: int(NOW - DAY), authorId: str(OWNER), type: str('feed') } },
        { name: 'projects/p/databases/(default)/documents/households/' + HH + '/archive/a1/events/stray', fields: { time: int(NOW - DAY), authorId: str(OWNER), type: str('feed') } }].concat(many));
    }
    if (coll === 'pregnancy' && group) {
      return answer([{ name: 'projects/p/databases/(default)/documents/households/' + OLD + '/pregnancy/' + OLDO, fields: { data: { mapValue: { fields: {
        stage: str('expecting'), kicks: { arrayValue: { values: [{ mapValue: { fields: { at: int(NOW - 2 * DAY) } } }] } } } } } } }]);
    }
    /* Each family's own invites: the collection-group query over 'from'. familyInvites lists the docs
       it answers with (by name); by default there are none, as before that path existed. */
    if (coll === 'from' && group) return answer(opts.familyInvites || []);
    if (coll === 'invites') return answer(opts.noLegacyInvites ? [] : [{ name: 'x/invites/a', fields: { householdId: str(HH) } }]);
    if (coll === 'inviteLinks') return answer([]);
    if (coll === 'waitlist') return answer([{ name: 'x/waitlist/' + OWNER, fields: { uid: str(OWNER) } }]);
    return j({}, 404);
  };
  return { fetchImpl, seen, bodies, queries };
}

(async () => {
  const mod = await import('file://' + path.join(__dirname, '..', 'worker.js'));
  const F = mod.__funnel;
  const realFetch = globalThis.fetch;
  const withFetch = async (impl, fn) => { globalThis.fetch = impl; try { return await fn(); } finally { globalThis.fetch = realFetch; } };
  const req = (body, headers, method) => new Request('https://little-cubby.com/api/step', {
    method: method || 'POST',
    headers: Object.assign({ origin: 'https://little-cubby.com', 'content-type': 'application/json' }, headers || {}),
    body: method === 'GET' ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  const valid = { event: 'onboarding.step_reached', props: { step: 'stage_chosen', stage: 'baby' } };
  const count = (d1) => { try { return d1.raw.prepare('SELECT COALESCE(SUM(n),0) AS n FROM funnel_steps').get().n; } catch (e) { return 0; } };

  console.log('\nfunnel worker: counter, snapshot, erasure, digest\n');

  console.log('1. POST /api/step stores a count and nothing else');
  let d1 = makeD1(); let env = { GAMES_DB: d1 };
  let r = await F.recordStep(req(valid), env);
  ok('a step in the plan is accepted with 204', r.status === 204, r.status);
  await F.recordStep(req(valid), env);
  const row = d1.raw.prepare('SELECT * FROM funnel_steps').all().map((x) => Object.assign({}, x));
  ok('two calls are ONE row with n = 2, an atomic upsert', row.length === 1 && row[0].n === 2, row);
  ok('the stored key is the event and its two enum values, nothing more',
     row[0].key === 'onboarding.step_reached|stage=baby|step=stage_chosen', row[0].key);
  ok('the table has no column that could hold a person', Object.keys(row[0]).sort().join(',') === 'day,key,n', Object.keys(row[0]));

  console.log('\n2. it refuses everything that is not a counted step');
  const before = count(d1);
  r = await F.recordStep(req(valid, { origin: 'https://evil.example' }), env);
  ok('another origin is refused with 403', r.status === 403, r.status);
  r = await F.recordStep(req({ event: 'user.email', props: { step: 'stage_chosen', stage: 'baby' } }), env);
  ok('an event outside the plan is refused with 400', r.status === 400, r.status);
  r = await F.recordStep(req({ event: 'pro.sheet_viewed', props: { stage: 'baby', entry_point: 'settings', uid: 'x' } }), env);
  ok('an extra property is refused', r.status === 400, r.status);
  r = await F.recordStep(req({ event: 'pro.sheet_viewed', props: { stage: 'baby', entry_point: 'me@example.com' } }), env);
  ok('a value outside the enum is refused', r.status === 400, r.status);
  r = await F.recordStep(req('{"event":"' + 'x'.repeat(600) + '"}'), env);
  ok('a body over 512 bytes is refused with 413', r.status === 413, r.status);
  r = await F.recordStep(req('not json'), env);
  ok('malformed JSON is refused with 400', r.status === 400, r.status);
  ok('and none of those refusals wrote anything', count(d1) === before, { before, after: count(d1) });
  r = await F.recordStep(req(valid), Object.assign({}, env, { STEP_RATE_LIMITER: { limit: async () => ({ success: false }) } }));
  ok('a caller over the rate limit gets 429 and no count', r.status === 429 && count(d1) === before, r.status);
  r = await F.recordStep(req(valid), {});
  ok('with no database it answers 503 rather than throwing', r.status === 503, r.status);
  r = await mod.default.fetch(req(null, {}, 'GET'), env, {});
  ok('GET /api/step is 405 through the real router', r.status === 405, r.status);
  r = await mod.default.fetch(req(valid), env, {});
  ok('POST /api/step is routed to the counter', r.status === 204, r.status);

  console.log('\n3. the snapshot reads only what the plan allows');
  d1 = makeD1();
  env = { GAMES_DB: d1, FIREBASE_SERVICE_ACCOUNT: JSON.stringify(SA), INTERNAL_UIDS: FOUNDER };
  let fs = firestore();
  await withFetch(fs.fetchImpl, () => F.runFunnelSnapshot(env, NOW));
  let snap = Object.assign({}, d1.raw.prepare('SELECT * FROM funnel_snapshots').get());
  ok('a snapshot row is written and marked ok', snap.ok === 1, snap);
  const urls = fs.seen.join('\n') + '\n' + fs.bodies.join('\n');
  ok('it never requested her private health (mhealth)', urls.indexOf('mhealth') < 0);
  ok('it never requested her loss archive (pregnancyArchive)', urls.indexOf('pregnancyArchive') < 0);
  ok('it never requested memberInfo, where names live', urls.indexOf('memberInfo') < 0);
  const qOf = (coll, group) => fs.queries.find((x) => x.from && x.from[0].collectionId === coll && !!x.from[0].allDescendants === group) || null;
  const selected = (x) => ((x && x.select && x.select.fields) || []).map((f) => f.fieldPath).join(',');
  const evQ = qOf('events', true);
  ok('care logs are ONE collection-group query masked to exactly time, authorId, type', !!evQ && selected(evQ) === 'time,authorId,type', evQ);
  ok('bounded to the last ' + (30 + 7) + ' days (the cohort\'s 30 and 7 before)',
     !!evQ && evQ.where.fieldFilter.field.fieldPath === 'time' && evQ.where.fieldFilter.op === 'GREATER_THAN_OR_EQUAL'
     && evQ.where.fieldFilter.value.integerValue === String(NOW - 37 * DAY), evQ && evQ.where);
  const bg = (fs.queries.find((x) => x.batchGet) || {}).batchGet;
  ok('the cohort\'s two owners are read in one batchGet, for attribution only', !!bg && bg.mask.fieldPaths.join(',') === 'acq,referredBy'
     && bg.documents.map((d) => d.split('/documents/users/')[1]).sort().join(',') === [FOUNDER, OWNER].sort().join(','), bg);
  ok('no request is made per household: no URL names one', ![HH, HH2, OLD].some((id) => fs.seen.some((u) => u.indexOf(id) >= 0)), fs.seen);
  const runQueries = fs.queries.filter((x) => x.from);
  ok('every query, the family invites too, is limited to what is left of the read budget, plus one',
     runQueries.length >= 7 && runQueries.every((x) => x.limit === x.wantLimit), runQueries.map((x) => [x.from[0].collectionId, x.limit, x.wantLimit]));
  /* Paired with the "never requested" lines: they must not pass because nothing was fetched. */
  ok('and it did read the cohort, logs and invites, so those lines are not passing on silence',
     !!(qOf('households', false) && evQ && qOf('invites', false)));

  /* The emulator never enforces indexes, so a filtered collection-group query that production cannot
     answer passes every emulator gate (it did: production said 400 FAILED_PRECONDITION). Every filtered
     collection-group query the snapshot SENT must have its index in the tracked firestore.indexes.json,
     and that file is the one firebase.json deploys. tools/funnel_index_probe.js asks production itself. */
  const IX = JSON.parse(require('node:fs').readFileSync(path.join(__dirname, '..', 'firestore.indexes.json'), 'utf8'));
  const FB = JSON.parse(require('node:fs').readFileSync(path.join(__dirname, '..', 'firebase.json'), 'utf8'));
  ok('firebase.json deploys firestore.indexes.json', FB.firestore && FB.firestore.indexes === 'firestore.indexes.json', FB.firestore);
  const overrideOf = (coll, field) => (IX.fieldOverrides || []).find((o) => o.collectionGroup === coll && o.fieldPath === field) || null;
  const grouped = fs.queries.filter((x) => x.from && x.from[0].allDescendants && x.where && x.where.fieldFilter);
  const missing = grouped.filter((x) => {
    const field = x.where.fieldFilter.field.fieldPath;
    const dir = (x.orderBy && x.orderBy[0] && x.orderBy[0].direction) || 'ASCENDING';
    const o = overrideOf(x.from[0].collectionId, field);
    return !(o && o.indexes.some((i) => i.queryScope === 'COLLECTION_GROUP' && i.order === dir));
  }).map((x) => x.from[0].collectionId + '.' + x.where.fieldFilter.field.fieldPath);
  ok('every filtered collection-group query it sent has its index in firestore.indexes.json', grouped.length > 0 && missing.length === 0, { grouped: grouped.length, missing });
  /* An override REPLACES the field's automatic indexes. Leaving one out removes it in production, and the
     app's own queries on a household's events, ordered by time, would lose theirs. */
  const evTime = overrideOf('events', 'time');
  const kept = ['COLLECTION/ASCENDING', 'COLLECTION/DESCENDING', 'COLLECTION/CONTAINS'];
  ok('the events.time override keeps the three automatic collection indexes', !!evTime
     && kept.every((k) => evTime.indexes.some((i) => i.queryScope + '/' + (i.order || i.arrayConfig) === k)), evTime);

  const body = JSON.parse(snap.body);
  ok('prelaunch counts are stored with founder filtering', body.impact?.version === 1 && body.impact.filterConfigured === true);
  ok('the stored snapshot carries no household id or uid', [HH, HH2, OWNER, CARE, FOUNDER].every((id) => snap.body.indexOf(id) < 0));
  ok('the founder\'s household is excluded by INTERNAL_UIDS', body.households.internal_excluded === 1 && body.households.total === 1, body.households);
  ok('two authors on one day reach the wedge', body.funnel.baby.shared_logging === 1, body.funnel.baby);
  ok('the invite and the waitlist are attributed', body.funnel.baby.invite_sent === 1 && body.funnel.baby.pro_waitlisted === 1, body.funnel.baby);
  ok('it records how many Firestore reads it spent', typeof body.reads === 'number' && body.reads > 0, body.reads);

  console.log('\n3a. a family\'s own email invite (invites/{email}/from/{hid}) is an invite sent too');
  {
    const famDoc = (pathName) => ({ name: 'projects/p/databases/(default)/documents/' + pathName, fields: { householdId: str(HH) } });
    let d1f = makeD1();
    let fsf = firestore({ noLegacyInvites: true, familyInvites: [famDoc('invites/a@x.test/from/' + HH)] });
    await withFetch(fsf.fetchImpl, () => F.runFunnelSnapshot(Object.assign({}, env, { GAMES_DB: d1f }), NOW));
    const bf = JSON.parse(d1f.raw.prepare('SELECT body FROM funnel_snapshots').get().body);
    ok('with only a family\'s own invite, the household still counts as having sent one', bf.funnel.baby.invite_sent === 1, bf.funnel.baby);
    const famBody = Object.values(fsf.bodies).find((x) => /"collectionId":"from"/.test(x)) || '';
    ok('read with a collection-group query masked to householdId alone',
      /"allDescendants":true/.test(famBody) && /"select":\{"fields":\[\{"fieldPath":"householdId"\}\]\}/.test(famBody), famBody);
    // The companion: the same matcher, given a 'from' document that is NOT under /invites, must not count it.
    d1f = makeD1();
    fsf = firestore({ noLegacyInvites: true, familyInvites: [famDoc('households/' + HH + '/from/x')] });
    await withFetch(fsf.fetchImpl, () => F.runFunnelSnapshot(Object.assign({}, env, { GAMES_DB: d1f }), NOW));
    const bo = JSON.parse(d1f.raw.prepare('SELECT body FROM funnel_snapshots').get().body);
    ok('(companion) a collection called "from" anywhere else is not an invite', bo.funnel.baby.invite_sent === 0, bo.funnel.baby);
  }

  console.log('\n3b. and it sees EVERY household\'s week, not only new sign-ups');
  ok('an old household outside the cohort is seen as active this week', body.activity && body.activity.active_households === 2, body.activity);
  ok('its two people logging this week are counted', body.activity.households_two_loggers === 2, body.activity);
  ok('the old household\'s kick this week is counted as a pregnancy log', body.activity.care_entries.by_type.pregnancy_log === 1, body.activity.care_entries.by_type);
  const pgQ = qOf('pregnancy', true);
  ok('pregnancy records are ONE collection-group query, masked, never whole', !!pgQ && selected(pgQ) === 'data.stage,data.bornBabyId,data.birthAt,data.kicks,data.contractions,data.observations,data.periods', pgQ);
  ok('the founder is excluded from activity too', body.activity.internal_excluded === 1, body.activity);
  ok('a log under any other \'events\' collection is not counted (5 entries, not 6 or 7)', body.activity.care_entries.total === 5, body.activity.care_entries);
  ok('the old household\'s ids never reach the snapshot', [OLD, OLDO, OLDC].every((id) => snap.body.indexOf(id) < 0));

  console.log('\n4. once a day, and a failure is recorded, never swallowed');
  fs = firestore();
  await withFetch(fs.fetchImpl, () => F.runFunnelSnapshot(env, NOW + 3600000));
  ok('a second tick the same day reads nothing from Firestore', fs.seen.filter((u) => u.indexOf('firestore') >= 0).length === 0, fs.seen.length);

  d1 = makeD1(); env = { GAMES_DB: d1, FIREBASE_SERVICE_ACCOUNT: JSON.stringify(SA) };
  await withFetch(firestore({ failAll: true }).fetchImpl, () => F.runFunnelSnapshot(env, NOW));
  snap = Object.assign({}, d1.raw.prepare('SELECT * FROM funnel_snapshots').get());
  ok('a Firestore outage is recorded as ok = 0 WITH its reason', snap.ok === 0 && /503/.test(snap.reason || ''), snap);
  await withFetch(firestore({ failAll: true }).fetchImpl, () => F.runFunnelSnapshot(env, NOW + 1));
  await withFetch(firestore({ failAll: true }).fetchImpl, () => F.runFunnelSnapshot(env, NOW + 2));
  fs = firestore({ failAll: true });
  await withFetch(fs.fetchImpl, () => F.runFunnelSnapshot(env, NOW + 3));
  snap = Object.assign({}, d1.raw.prepare('SELECT * FROM funnel_snapshots').get());
  ok('it stops after three attempts in a day instead of hammering a broken dependency',
     snap.attempts === 3 && fs.seen.filter((u) => u.indexOf('firestore') >= 0).length === 0, snap.attempts);

  d1 = makeD1(); env = { GAMES_DB: d1, FIREBASE_SERVICE_ACCOUNT: JSON.stringify(SA) };
  await withFetch(firestore({ noIndex: true }).fetchImpl, () => F.runFunnelSnapshot(env, NOW));
  snap = Object.assign({}, d1.raw.prepare('SELECT * FROM funnel_snapshots').get());
  ok('with no collection-group index on events.time it is recorded as ok = 0, and the reason names the index',
     snap.ok === 0 && /needs an index, the collection-group index on events\.time/.test(snap.reason || ''), snap.reason);

  d1 = makeD1(); env = { GAMES_DB: d1, FIREBASE_SERVICE_ACCOUNT: JSON.stringify(SA) };
  await withFetch(firestore({ manyEvents: 16000 }).fetchImpl, () => F.runFunnelSnapshot(env, NOW));
  snap = Object.assign({}, d1.raw.prepare('SELECT * FROM funnel_snapshots').get());
  ok('past the read budget it ABANDONS and says why, rather than spending the product\'s quota',
     snap.ok === 0 && /budget/.test(snap.reason || ''), snap.reason);
  ok('and does not try again that day: the answer would be the same, and two more tries cost 30,000 reads',
     snap.attempts === 3, snap.attempts);
  fs = firestore({ manyEvents: 16000 });
  await withFetch(fs.fetchImpl, () => F.runFunnelSnapshot(env, NOW + 3600000));
  ok('(so the next hour reads nothing)', fs.seen.filter((u) => u.indexOf('firestore') >= 0).length === 0, fs.seen.length);

  d1 = makeD1(); env = { GAMES_DB: d1, FIREBASE_SERVICE_ACCOUNT: JSON.stringify(SA) };
  await withFetch(firestore({ streamError: true }).fetchImpl, () => F.runFunnelSnapshot(env, NOW));
  snap = Object.assign({}, d1.raw.prepare('SELECT * FROM funnel_snapshots').get());
  ok('an error at the END of a 200 answer fails the day, it is not stored as partial counts',
     snap.ok === 0 && /failed mid-answer: RESOURCE_EXHAUSTED/.test(snap.reason || ''), snap);
  ok('and its reason keeps the status, never the message (it names the project)', !/little-log|Quota/.test(snap.reason || ''), snap.reason);

  d1 = makeD1(); env = { GAMES_DB: d1, FIREBASE_SERVICE_ACCOUNT: JSON.stringify(SA) };
  let during = null;
  await withFetch(firestore({ onQuery: () => { if (!during) during = Object.assign({}, d1.raw.prepare('SELECT ok, attempts, reason FROM funnel_snapshots').get() || {}); } }).fetchImpl,
    () => F.runFunnelSnapshot(env, NOW));
  ok('the attempt is on record BEFORE Firestore is read, so a run the platform stops still counts as one',
     !!during && during.ok === 0 && during.attempts === 1 && /never finished/.test(during.reason || ''), during);
  snap = Object.assign({}, d1.raw.prepare('SELECT * FROM funnel_snapshots').get());
  ok('(and a run that finishes overwrites it: ok, attempt 1)', snap.ok === 1 && snap.attempts === 1 && snap.reason === '', snap.reason);

  d1 = makeD1(); env = { GAMES_DB: d1, FIREBASE_SERVICE_ACCOUNT: JSON.stringify(SA) };
  fs = firestore({ badOwner: true });
  await withFetch(fs.fetchImpl, () => F.runFunnelSnapshot(env, NOW));
  snap = Object.assign({}, d1.raw.prepare('SELECT * FROM funnel_snapshots').get());
  ok('an ownerId that is not a plain id (x/y) is skipped, and does not fail every family\'s day', snap.ok === 1, snap.reason);
  const bgBad = (fs.queries.find((x) => x.batchGet) || {}).batchGet;
  ok('(companion) the batch asked for the two real owners and not x/y', !!bgBad && bgBad.documents.length === 2 && !bgBad.documents.some((d) => /x\/y/.test(d)), bgBad);

  console.log('\n5. erasure is counted, because it leaves nothing else behind');
  d1 = makeD1();
  await F.countAccountDeleted({ GAMES_DB: d1 });
  const del = d1.raw.prepare('SELECT key, n FROM funnel_steps').all().map((x) => Object.assign({}, x));
  ok('one erasure is one aggregate count', del.length === 1 && del[0].key === 'account.deleted|role=owner|stage=unknown' && del[0].n === 1, del);

  console.log('\n6. the Monday digest');
  d1 = makeD1(); const mail = [];
  env = { GAMES_DB: d1, FIREBASE_SERVICE_ACCOUNT: JSON.stringify(SA), ALERT_EMAIL: 'founder@example.com', RESEND_API_KEY: 'rk', INTERNAL_UIDS: FOUNDER };
  await withFetch(firestore({ mail }).fetchImpl, async () => { await F.runFunnelSnapshot(env, NOW); await F.maybeSendFunnelDigest(env, NOW); });
  ok('on a Monday, with a snapshot, one digest goes to ALERT_EMAIL', mail.length === 1 && mail[0].to === 'founder@example.com', mail.length);
  ok('its subject leads with the wedge', /two people logging/.test((mail[0] || {}).subject || ''), (mail[0] || {}).subject);
  const html = mail[0]?.html || '';
  ok('a single snapshot cannot establish a healthy week', html.includes('Measurement incomplete') && !html.includes('Snapshot job healthy'));
  ok('health precedes prelaunch activity in the digest', html.includes('Week 1 routine') && html.indexOf('Measurement incomplete') < html.indexOf('Week 1 routine'));
  await withFetch(firestore({ mail }).fetchImpl, () => F.maybeSendFunnelDigest(env, NOW + 3600000));
  ok('a second tick that Monday does not send it again', mail.length === 1, mail.length);
  const mail2 = [];
  await withFetch(firestore({ mail: mail2 }).fetchImpl, () => F.maybeSendFunnelDigest(env, NOW + DAY));
  ok('Tuesday sends nothing', mail2.length === 0);
  const mail3 = [];
  await withFetch(firestore({ mail: mail3 }).fetchImpl, () => F.maybeSendFunnelDigest(Object.assign({}, env, { ALERT_EMAIL: '' }), NOW + 7 * DAY));
  ok('with no ALERT_EMAIL it sends nothing and does not throw', mail3.length === 0);

  d1 = makeD1(); const mail4 = [];
  env = { GAMES_DB: d1, FIREBASE_SERVICE_ACCOUNT: JSON.stringify(SA), ALERT_EMAIL: 'founder@example.com', RESEND_API_KEY: 'rk' };
  await withFetch(firestore({ failAll: true, mail: mail4 }).fetchImpl, async () => { await F.runFunnelSnapshot(env, NOW); await F.maybeSendFunnelDigest(env, NOW); });
  ok('when the snapshot failed, the digest SAYS it failed, in the subject',
     mail4.length === 1 && /FAILED/.test(mail4[0].subject) && /failed on 1 of the last 1/.test(mail4[0].html), mail4[0] && mail4[0].subject);

  /* 7. A day ceiling on the anonymous counter (final review XL-5). The per-IP limiter multiplies by
     the number of addresses, and this D1 also holds account-deletion cleanup, the guessing game and
     the cron heartbeat, so a few addresses could spend its daily writes. LAST in this file: the
     Worker remembers a full day per isolate, so nothing after this would be counted today. */
  console.log('\n7. the step counter has a day ceiling, and a D1 error never fails the request');
  {
    const broken = makeD1();
    broken.prepare = () => { const st = { bind: () => st, run: async () => { throw new Error('D1_ERROR: daily rows written limit exceeded'); }, first: async () => { throw new Error('D1_ERROR: daily rows written limit exceeded'); }, all: async () => { throw new Error('D1_ERROR'); } }; return st; };
    broken.batch = async () => [];
    let threw = null, res = null;
    try { res = await F.recordStep(req(valid), { GAMES_DB: broken }); } catch (e) { threw = e.message; }
    ok('a D1 that refuses every write answers 204 instead of throwing', !threw && res && res.status === 204, threw || (res && res.status));
    const capped = makeD1();
    const envCap = { GAMES_DB: capped, STEP_STATS_DAILY_CAP: '3' };
    const sts = [];
    for (let i = 0; i < 6; i++) sts.push((await F.recordStep(req(valid), envCap)).status);
    ok('every step is answered 204, under the cap and over it', sts.every((x) => x === 204), sts);
    ok('only the first 3 are counted (STEP_STATS_DAILY_CAP=3)', count(capped) === 3, count(capped));
    const total = capped.raw.prepare('SELECT n FROM funnel_steps_total').get();
    ok('and the day total stops at the cap', total && total.n === 3, total);
    const later = makeD1();
    await F.recordStep(req(valid), { GAMES_DB: later, STEP_STATS_DAILY_CAP: '3' });
    ok('past the cap the isolate stops touching D1 for the rest of the day', count(later) === 0, count(later));
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('FUNNEL-WORKER: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
