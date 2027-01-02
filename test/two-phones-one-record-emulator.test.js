/* Two of her phones, one record: what she writes on either is in it. The real app, twice as her (and once as him, for the
 * checklist they share), against the Firestore and Auth emulators and the real rules.
 *
 *   IN     she logs in every part on both phones within a moment, 20 times: what comes in never takes away what is not sent yet.
 *   WAKE   a phone that had no signal is taken up again and she logs at once, before it has heard what the other one saved.
 *   OFF2   both phones without a signal, an entry in every part on each; they come back one after the other, in both orders.
 *   FIRST2 the same with nothing in her health yet: each makes the first entry of every part.
 *   TAPS2  the same, and what she does on each is adding a person to who may see it: both are on the list.
 *   TWICE  phone A has no signal and saves twice, one save after the other, while phone B saves as well: all three are everywhere. With
 *          something in every part, with nothing yet, and with Cubby closed and opened again before the signal is back.
 *   TAKEN  what was in a part's first save is taken out again before the server's answer is heard: it goes, and only it.
 *   GAP    she starts one on a phone, and logs on both before that phone has heard the server's answer.
 *   REFUSED the server turns two saves down and takes the next one: what they said goes out with it, once.
 *   FIELD  different fields, and different ticks of one form, changed on two phones without a signal: each change stands.
 *   EDIT   an entry is changed on one phone as a new one comes in from the other. DEL the same with an entry taken away.
 *   MIX    a new pregnancy on a phone with entries of the last one not sent: nothing of the last one is in it.
 *   ROUND  one entry of every kind goes out and comes back in one form everywhere, and the next save sends none of it again.
 *   SUPP   a supplement ticked on both phones is taken once, and one tap takes it away; one no longer on her list is not counted.
 *   BY     each save, of her journey and of each part of her health, says which pregnancy it is for, in words of its own: that is how the rules can tell one that says nothing.
 *   LIST   he adds to the checklist and so does she, both without a signal: both are there.
 *
 *   Not asked here: an entry changed or taken away without a signal. That sends its list as this phone holds it, and is a change of its own.
 *
 *   node test/two-phones-one-record-emulator.test.js [--self-test]     TWO_ONLY=IN,OFF2 for some rows; TWO_STORE=<file> serves
 *   that store; TWO_TIMES=5 for IN; TWO_SLOW=6 on phones that much slower; TWO_COPIES=2,5 for some of the broken copies.
 *   --part=1/2 or 2/2: with --self-test, every second broken copy and nothing else; the rows themselves are the other gate's.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8871, AUTH_PORT = Number(process.env.AUTH_PORT) || 9871, WEB_PORT = Number(process.env.WEB_PORT) || 8872;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-two';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-two';
const SELF_TEST = process.argv.includes('--self-test');
const PART = process.argv.find((a) => a.startsWith('--part=')), [part, parts] = PART ? ((/^--part=([12])\/(2)$/.exec(PART) || []).slice(1).map(Number)) : [1, 1];
const RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

if (!process.env.TWO_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-two-'));
  fs.writeFileSync(path.join(scratch, 'firestore.rules'), RULES);
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'), `node ${[JSON.stringify(__filename)].concat(process.argv.slice(2)).join(' ')}`],
    { cwd: scratch, env: Object.assign({}, process.env, { TWO_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
  } catch (e) { process.exitCode = e.status || 1; }
  return;
}

let pass = 0, fail = 0, inCopy = false, red = [];
const ok = (n, c, extra) => {
  const at = inCopy ? '     |  ' : '  ';
  if (c) { pass++; if (!inCopy) console.log(at + 'ok   ' + n); return; }
  fail++; red.push(n); console.log(at + (inCopy ? 'red  ' : 'FAIL ') + n + (extra === undefined ? '' : '\n' + at + '     got: ' + JSON.stringify(extra).slice(0, 700)));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const stop = Date.now() + ms; for (;;) { const v = await Promise.resolve(fn()).catch(() => null); if (v || Date.now() > stop) return v || null; await sleep(150); } };
const DOCS = `http://localhost:${FS_PORT}/v1/projects/${PAGE_PROJECT}/databases/(default)/documents/`;
const ADMIN = { 'content-type': 'application/json', authorization: 'Bearer owner' };
const val = (v) => v === null ? { nullValue: null } : typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : typeof v === 'boolean' ? { booleanValue: v }
  : Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } };
const plain = (v) => 'nullValue' in v ? null : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? Number(v.doubleValue) : 'booleanValue' in v ? v.booleanValue
  : 'timestampValue' in v ? v.timestampValue : 'arrayValue' in v ? (v.arrayValue.values || []).map(plain) : fields((v.mapValue || {}).fields);
const fields = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, x]) => [k, plain(x)]));
// A record, null where there is none, or an error that must never read as "nothing there".
const read = async (p) => { const r = await fetch(DOCS + p, { headers: ADMIN }); if (r.status === 404) return null; if (r.status !== 200) throw new Error('admin read ' + r.status); return fields((await r.json()).fields); };
const write = async (p, o) => { const r = await fetch(DOCS + p, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: val(o).mapValue.fields }) }); return r.ok ? '' : (await r.text()).slice(0, 300); };
// Several records in one step.
const together = async (all) => { const r = await fetch(DOCS.replace(/\/$/, '') + ':commit', { method: 'POST', headers: ADMIN, body: JSON.stringify({ writes: all.map(([p, o]) => ({ update: { name: DOCS.split('/v1/')[1] + p, fields: val(o).mapValue.fields } })) }) }); return r.ok ? '' : (await r.text()).slice(0, 300); };
const same = (a, b) => { const sort = (v) => Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v; return JSON.stringify(sort(a)) === JSON.stringify(sort(b)); };

const HERS = ['journey', 'health', 'careteam', 'conditions', 'mood'], SHOWN = HERS.slice(0, 4); // her mood notes are for nobody, ever
const ONLY = (process.env.TWO_ONLY || '').split(',').filter(Boolean), MINE = process.env.TWO_STORE && fs.readFileSync(process.env.TWO_STORE, 'utf8');

// The app's own lines, broken one at a time, and the rows each must turn red.
// The rules as they are, but for one thing: she may change nothing of hers.
const NO_CHANGE = RULES.replace(/allow create, update: if (request\.auth != null && request\.auth\.uid == owner\s+&& request\.auth\.uid in pm\(\)\s+&& request\.resource\.data\.ownerUid == owner\s+&& \( category)/, 'allow create, update: if false && $1').replace('( request.auth.uid == owner && request.resource.data.ownerUid == owner )', '( false )');
const rules = async (text) => RULES.split('( request.auth.uid == owner && request.resource.data.ownerUid == owner )').length === 2 && NO_CHANGE.includes('if false && request') && (await fetch(`http://localhost:${FS_PORT}/emulator/v1/projects/${PAGE_PROJECT}:securityRules`, { method: 'PUT', headers: ADMIN, body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: text }] } }) })).ok;
const OWN = [
  ['what comes in replaces what is not sent yet', ['IN', 'WAKE'], [['return was && changedHere(was, k, here) ? mergeBlobValue(asTaken(was, k), here, there) : there;', 'return there;']]],
  ['what is kept on top counts as sent', ['IN'], [['into[k] = takenIn(was, k, here[k], own[k]); });', 'into[k] = takenIn(was, k, here[k], own[k]); }); if (was) knownMat[cat] = fieldsOf(matHere(cat, into));']]],
  ['the whole list goes out', ['OFF2', 'GAP', 'TWICE'], [['more = sure ? onlyNew(old, v) : null;', 'more = null;']]],
  ['the first entry of a part goes out as the whole list', ['FIRST2'], [['toSend(was, data, !had || matSeen[cat].p === p)', 'toSend(was, data, had && matSeen[cat].p === p)']]],
  ['the first entry names its lists, and so empties them', ['FIRST2', 'TAPS2'], [['.doc(cat), doc, { merge: true });', ".doc(cat), doc, { mergeFields: ['ownerUid', 'category', 'updatedAt'].concat(doc.sharedWith ? ['sharedWith'] : [], (out || []).map(function (o) { return pathOf(o[0]); })) });"]]],
  ['a form goes out whole', ['FIELD'], [['else if (sure && plainObj(v)) ', 'else if (false) ']]],
  ['the checklist goes out whole from his phone', ['LIST'], [['out = toSend(was || {}, list, !!was);', 'out = toSend(was || {}, list, false);']]],
  ['a tick taken out is not said', ['TAKEN'], [['Object.keys(Object.assign({}, old, v)).forEach(function (f) {', 'Object.keys(v).forEach(function (f) {']]],
  ['a refused save counts as sent', ['REFUSED'], [['function owedAgain(known, was, out) { if (known) ', 'function owedAgain(known, was, out) { if (false) ']]],
  ['a start does not say for which one', ['BY'], [['sharedWith: shared, by: by,', 'sharedWith: shared,']]],
  ['nor of her journey', ['BY'], [['sharedWith: shared, by: saysFor(p),', 'sharedWith: shared,']]],
  ['an entry does not say it', ['BY'], [["by ? ['by', by] : []", '[]']]],
  ['the first entry of a part does not', ['BY'], [['firstOfSection(uidNow, cat, { by: by }, out)', 'firstOfSection(uidNow, cat, {}, out)']]],
  ['it is said in the same words each time', ['BY', 'TWICE'], [['n: Math.random() }; }', 'n: 1 }; }']]],
  ['a supplement counts once for every tick', ['SUPP'], [], [['return (p.supplements||[]).filter(s=>on[s.id]).map(s=>s.id); }', 'return (p.supplementLog||[]).filter(l=>dayKey(l.at)===dk).map(l=>l.supplementId); }']]],
  ['one tap takes one tick away', ['SUPP'], [], [["const rest=(p.supplementLog||[]).filter(l=>!(l.supplementId===id&&dayKey(l.at)===dk));", "let one=0; const rest=(p.supplementLog||[]).filter(l=>!(l.supplementId===id&&dayKey(l.at)===dk&&!one++));"]]],
];
const STORE = fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), INDEX = fs.readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8');
const TIMES = Number(process.env.TWO_TIMES) || 0, SLOW = Number(process.env.TWO_SLOW) || 0;
let SERVED = MINE || '', PAGE = ''; // what the pages get in place of this checkout's store, and of its page, if anything

(async () => {
  console.log('\ntwo of her phones, one record; real client, real rules\n');
  const serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serve.kill(); } catch (e) {} });
  const here = await until(async () => (await (await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`)).text()) === fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), 20000);
  ok('(the static server serves THIS checkout)', !!here);
  const dl = require('../tools/gate_downloads.js'), puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-features=LocalNetworkAccessChecks', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });

  const run = async (tag, rows, mark) => {
    const want = (r) => (rows || ONLY).length ? (rows || ONLY).includes(r) : true;
    const open = async (F, who, ctx) => {
      const fresh = !ctx; ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const P = await ctx.newPage(); P.__down = !!(F.down || F.hush); if (F.down) await P.evaluateOnNewDocument(() => { window.__netDown = true; }); if (F.first) await P.evaluateOnNewDocument(F.first);
      await P.setRequestInterception(true); await P.setBypassServiceWorker(true);
      P.on('request', (rq) => { const u = rq.url();
        if (P.__shut && u.includes(P.__shut)) return rq.abort('internetdisconnected');
        if (P.__down && (u.includes(':' + FS_PORT + '/') || u.includes(':' + AUTH_PORT + '/'))) return rq.abort('internetdisconnected');
        if (PAGE && /\/app\/(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: PAGE });
        if (SERVED && /\/app\/store-firebase\.js(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'application/javascript', body: SERVED });
        rq.continue(); });
      await P.evaluateOnNewDocument(() => { const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine'); Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return window.__netDown ? false : d.get.call(this); } }); });
      // `__late`: what the server says from now on reaches the page, and is read only once this is 0 again. `__lateW`: the same for its answers to what the page sends.
      await P.evaluateOnNewDocument(() => { const f = window.fetch, g = ReadableStream.prototype.getReader, its = new WeakMap(); window.__late = 0; window.__lateW = 0; window.__lateHeld = 0;
        window.fetch = function (i, o) { const p = f.apply(this, arguments), at = /\/(Listen|Write)\/channel/.exec(String((i && i.url) || i)); if (at && ((o && o.method) || 'GET') === 'GET') p.then((r) => { if (r.body) its.set(r.body, at[1] === 'Write' ? '__lateW' : '__late'); }, () => {}); return p; };
        ReadableStream.prototype.getReader = function () { const r = g.apply(this, arguments); const k = its.get(this); if (k) { const read = r.read.bind(r); r.read = () => read().then(async (v) => { if (window[k] && (k === '__late' || (v.value && /writeResults/.test(new TextDecoder().decode(v.value))))) { if (k === '__late') window.__lateHeld++; while (window[k]) await new Promise((y) => setTimeout(y, 10)); } return v; }); } return r; }; });
      if (process.env.TWO_TRACE && who === 'mia') { P.on('console', (m) => { if (m.text().startsWith('TRACE')) console.log('       ' + m.text()); });
        await P.evaluateOnNewDocument(() => { const t0 = Date.now(), say = (...a) => console.log('TRACE ' + (Date.now() - t0) + ' ' + a.join(' ')); let on = 0; const w = setInterval(() => { const FS = window.firebase && window.firebase.firestore; if (!FS || on) return; on = 1; clearInterval(w);
          const at = () => new Error().stack.split('\n').slice(3, 8).map((l) => (/at (?:async )?(?:Object\.)?([\w.$]+) .*?:(\d+):\d+\)?$/.exec(l.trim()) || [0, l.trim().slice(-30), '']).slice(1).join(':')).join(' < ');
          for (const [K, ms, of] of [[FS.DocumentReference, ['set', 'update', 'delete'], null], [FS.WriteBatch, ['set', 'update', 'delete'], 1], [FS.Transaction, ['set', 'update', 'delete'], 1]]) for (const m of ms) { const P = K.prototype, w = P[m]; P[m] = function (...a) { const r = of ? a[0] : this, d = of ? a[1] : a[0]; if (/\/(pregnancy|mhealth)\//.test(r.path) && !/photos/.test(r.path)) say('WRITE ' + m + ' ' + r.path.split('/').slice(-2).join('/').replace(/[A-Za-z0-9]{20,}/g, 'x') + ' day ' + String(((d || {}).data || {}).createdAt || '').slice(-5) + ' keys ' + Object.keys(d || {}).join(',') + ' list ' + JSON.stringify((d || {}).sharedWith || null).length + ' screen ' + String((state.pregnancy || {}).createdAt || '').slice(-5) + ' | ' + at()); const out = w.apply(this, a); if (!of && out && out.then) out.then(() => say('  answered ' + m + ' ' + r.path.split('/').slice(-1)[0].slice(0, 9)), (e) => say('  refused ' + m + ' ' + r.path.split('/').slice(-1)[0].slice(0, 9) + ' ' + e.code)); return out; }; }
          for (const C of [FS.DocumentReference, FS.Query, FS.CollectionReference]) { const P = C.prototype, o = Object.prototype.hasOwnProperty.call(P, 'onSnapshot') && P.onSnapshot; if (!o) continue; P.onSnapshot = function (...a) { const path = this.path || ''; if (!/\/(pregnancy|mhealth)\//.test(path)) return o.apply(this, a); const i = a.findIndex((x) => typeof x === 'function'), f = a[i], meta = i > 0; a[i] = function (d) { const one = (x) => (x.exists ? 'there ' + String((((x.data() || {}).data) || {}).createdAt || '').slice(-5) + ' list ' + ((x.data() || {}).sharedWith || []).length : 'gone') + (x.metadata.hasPendingWrites ? ' pending' : '');
              const was = (state.pregnancy || {}).id; const r = f.apply(this, arguments); say(path.split('/').slice(2).join('/').replace(/[A-Za-z0-9]{20,}/g, (u) => u === window.LL.auth.currentUser.uid ? 'her' : 'other') + (meta ? ' (meta)' : ''), d.metadata.fromCache ? 'phone' : 'SERVER', d.docs ? d.docs.map((x) => x.id + ' ' + one(x)).join(', ') || 'none' : one(d), '| screen', was, '->', (state.pregnancy || {}).id, String((state.pregnancy || {}).createdAt || '').slice(-5)); return r; }; return o.apply(this, a); }; } }, 1); }); }
      if (SLOW) await P.emulateCPUThrottling(SLOW);
      await P.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await P.goto(`http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await P.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
      if (fresh) await P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), F[who + 'Mail'], PW);
      P.__ok = await P.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
      if (mark) ok('(' + who + ': this page runs the copy)', await P.evaluate((m) => window.__copy === m, mark));
      return P;
    };
    const ready = (P) => until(() => P.evaluate(() => pregHealthReady()), 30000);
    const saved = async (...X) => { for (const P of X) await P.evaluate(() => Promise.race([window.LL.waitSaved(), new Promise((y) => setTimeout(y, 15000))])); };
    const family = async (R) => {
      const HH = 'hh-' + tag + R.toLowerCase(), F = { HH };
      for (const w of ['mia', 'dan']) { F[w + 'Mail'] = `${w}.${tag}${R.toLowerCase()}@two.test`;
        F[w] = (await fetch(`http://localhost:${AUTH_PORT}/identitytoolkit.googleapis.com/v1/projects/${process.env.GCLOUD_PROJECT || EXEC_PROJECT}/accounts`, { method: 'POST', headers: ADMIN, body: JSON.stringify({ email: F[w + 'Mail'], password: PW, emailVerified: true }) }).then((r) => r.json())).localId;
        await write('users/' + F[w], { householdId: HH }); }
      await write('households/' + HH, { ownerId: F.mia, members: { [F.mia]: 'owner', [F.dan]: 'caregiver' }, memberInfo: { [F.mia]: { name: 'Mia', relationship: 'Mother', role: 'owner', setupDone: true }, [F.dan]: { name: 'Dan', relationship: 'Father', role: 'caregiver', setupDone: true } }, app: { babies: [] } });
      F.at = (c) => c === 'journey' ? `households/${HH}/pregnancy/${F.mia}` : `households/${HH}/mhealth/${F.mia}/cat/${c}`;
      return F;
    };
    // She starts one by its own screen, tells nobody yet, and has something in every part.
    const start = async (F, P) => {
      await P.evaluate(() => { try { closeSheet(); } catch (e) {} openExpectingSetup('weeks'); document.getElementById('pgWeeks').value = '20'; document.querySelector('#sheet button[onclick="savePregnancy()"]').click(); });
      await until(() => P.evaluate(() => { const b = document.querySelector('#sheet button[onclick="confirmPregnancyAuditNone()"]'); if (b) { b.click(); return true; } return false; }), 4000);
      await log(P, 'first'); return until(async () => (await has(F, 'first')).length === HERS.length, 20000);
    };
    // One thing in every part, by its name.
    const log = (P, id) => P.evaluate((id) => { const p = state.pregnancy, at = Date.now(); ensurePregFields(p);
      p.bag.push({ id, text: 'Slippers', done: false }); (p.bp = p.bp || []).push({ id, at, sys: 121, dia: 77 }); (p.careTeam = p.careTeam || []).push({ id, name: 'Ada', role: 'Midwife', phone: '0100' });
      const free = PREG_CONDS.map((c) => c.key).filter((k) => !(p.conditions || {})[k]); p.conditions = Object.assign({}, p.conditions, { [free[0]]: true }); window.__conds = Object.assign({}, window.__conds, { [id]: free[0] });
      p.moodLog = (p.moodLog || []).concat([{ id, at, mood: 'ok', note: 'mine' }]); persist(); return free[0]; }, id).then((k) => { conds[id] = k; });
    const conds = {};
    const holds = (c, d, id) => c === 'conditions' ? !!((d || {}).conditions || {})[conds[id]] : (((d || {})[{ journey: 'bag', health: 'bp', careteam: 'careTeam', mood: 'moodLog' }[c]]) || []).some((x) => x.id === id);
    const has = async (F, id) => { const o = []; for (const c of HERS) { const d = await read(F.at(c)); if (d && holds(c, d.data, id)) o.push(c); } return o; };
    const there = async (F) => { const o = []; for (const c of HERS) if (await read(F.at(c))) o.push(c); return o; };
    const listed = async (F) => { const o = []; for (const c of HERS) if ((((await read(F.at(c))) || {}).sharedWith || []).includes(F.dan)) o.push(c); return o; };
    const down = (X, off) => { X.__down = off; return X.evaluate((off) => { window.__netDown = off; window.dispatchEvent(new Event(off ? 'offline' : 'online')); }, off); };
    // A pregnancy with nothing in her health yet: the server has her journey and no record of any other part.
    const bare = async (F) => { const at = Date.now(), lmp = at - 140 * 864e5; return write(F.at('journey'), { ownerUid: F.mia, sharedWith: [], data: { stage: 'expecting', lmp, dueDate: lmp + 280 * 864e5, country: 'uk', createdAt: at - 864e5, appts: [], bag: [], kicks: [], contractions: [], moments: [], precon: [], birthPlan: '' } }); };
    // The next one, on her screen and not saved yet.
    const next = (Q) => Q.evaluate(() => { const at = Date.now(); state.pregnancy = { id: 'next', ownerUid: window.LL.auth.currentUser.uid, stage: 'expecting', lmp: at - 60 * 864e5, dueDate: at + 220 * 864e5, createdAt: at, appts: [], bag: [], kicks: [], contractions: [], moments: [], precon: [], birthPlan: '', careTeam: [], symptoms: [], weights: [], bp: [], conditions: {}, glucose: [], urine: [], supplements: [], supplementLog: [], nausea: [], moodLog: [], bornBabyId: null }; });
    const bye = async (...X) => { for (const P of X) await P.browserContext().close(); };

    // Both her phones, holding the same pregnancy with one thing in every part.
    const pair = async (R, F, empty) => {
      if (empty) await bare(F); const A = await open(F, 'mia'); ok('(' + R + ': her phone opens)', A.__ok && !!(await ready(A)) && (empty || !!(await start(F, A)))); await saved(A);
      const B = await open(F, 'mia'); ok('(' + R + ': her other phone holds the same)', B.__ok && !!(await ready(B)) && !!(await until(async () => empty || (await on(B, 'first')).length === HERS.length, 15000))); await sleep(800); return { A, B };
    };
    // Which parts of her record on this phone have it.
    const on = async (X, id) => { const p = await X.evaluate(() => JSON.parse(JSON.stringify(state.pregnancy || {}))); return HERS.filter((c) => holds(c, p, id)); };
    const everywhere = async (F, X, ids, say) => { const get = async () => { const o = {}; for (const id of ids) { const miss = [], look = (where, h) => { const no = HERS.filter((c) => !h.includes(c)); if (no.length) miss.push(where + ': no ' + no.join(', ')); }; look('server', await has(F, id)); for (const [i, P] of X.entries()) look('phone ' + 'AB'[i], await on(P, id)); if (miss.length) o[id] = miss; } return o; };
      const good = await until(async () => !Object.keys(await get()).length, 20000); ok(say, !!good, await get());
      const twice = []; for (const c of HERS) for (const [k, l] of Object.entries(((await read(F.at(c))) || {}).data || {})) if (Array.isArray(l) && new Set(l.map((x) => (x || {}).id)).size < l.length) twice.push(k); ok(say + ', and nothing is there twice', !twice.length, twice); };
    // How often her other phone's save came in while this phone held something it had not sent.
    const count = (F, X, c) => X.evaluate((at) => { window.__mid = 0; let first = true; window.LL.db.doc(at).onSnapshot((d) => { if (!first && !d.metadata.hasPendingWrites && window.LL.unsaved()) window.__mid++; first = false; }); }, F.at(c));

    if (want('IN')) {
      const N = TIMES || 20, say = 'IN she logs on both phones within a moment, ' + N + ' times: '; console.log('\nIN. ' + say); const F = await family('IN'), { A, B } = await pair('IN', F), ids = []; await count(F, B, 'health');
      for (let i = 0; i < N; i++) { ids.push('a' + i, 'b' + i); await Promise.all([log(A, 'a' + i), sleep(60 + i * 20).then(() => log(B, 'b' + i))]); await sleep(1300); }
      const mid = await B.evaluate(() => window.__mid); console.log('  staged: ' + mid + ' of ' + N + ' came in while phone B had something unsent'); ok('(IN: at least a third of them did)', mid >= N / 3, mid);
      await everywhere(F, [A, B], ids, say + 'all of it is on both phones and on the server'); await bye(A, B);
    }
    if (want('WAKE')) {
      const say = 'WAKE phone A is taken up again and she logs at once: '; console.log('\nWAKE. ' + say); const F = await family('WAKE'), { A, B } = await pair('WAKE', F); await down(A, true); await sleep(400); await log(B, 'b'); await saved(B); await sleep(500);
      await count(F, A, 'health'); await down(A, false); await log(A, 'a'); await everywhere(F, [A, B], ['a', 'b'], say + 'both are everywhere'); await bye(A, B);
    }
    if (want('OFF2')) for (const order of ['A', 'B']) {
      const R = 'OFF2' + order, say = 'OFF2 both phones without a signal, phone ' + order + ' is back first: '; console.log('\n' + R + '. ' + say); const F = await family(R), { A, B } = await pair(R, F);
      await down(A, true); await down(B, true); await sleep(400); await log(A, 'a'); await log(B, 'b'); await sleep(1500); ok('(' + R + ': nothing of it is on the server)', !(await has(F, 'a')).length && !(await has(F, 'b')).length);
      const X = order === 'A' ? [A, B] : [B, A], id = order === 'A' ? 'a' : 'b'; await down(X[0], false); ok('(' + R + ': the first one has sent its own)', !!(await until(async () => (await has(F, id)).length === HERS.length, 20000))); await down(X[1], false);
      await everywhere(F, [A, B], ['first', 'a', 'b'], say + 'both entries are everywhere'); await bye(A, B);
    }
    for (const how of ['', 'with nothing in any part yet, ', 'and closed and opened again before that, ']) if (want('TWICE')) {
      const R = 'TWICE' + (how[0] || ''), again = how[0] === 'a', say = 'TWICE phone A saves twice without a signal, ' + how + 'and phone B once: '; console.log('\n' + R + '. ' + say); const F = await family(R); let { A, B } = await pair(R, F, how[0] === 'w');
      await A.evaluate(() => { const FS = window.firebase.firestore, get = (a) => a.map((x) => x && typeof x === 'object' && x.by ? x.by : x).find((x) => x && typeof x === 'object' && x.of && x.n); window.__said = {};
        for (const [P, m, at] of [[FS.DocumentReference.prototype, 'update', 0], [FS.WriteBatch.prototype, 'set', 1]]) { const w = P[m]; P[m] = function (...a) { const ref = at ? a[0] : this, by = get(a.slice(at)); if (by && /\/(pregnancy|mhealth)\//.test(ref.path)) { const c = /\/pregnancy\//.test(ref.path) ? 'journey' : ref.path.split('/').pop(); (window.__said[c] = window.__said[c] || []).push(by.n); } return w.apply(this, a); }; } });
      await down(A, true); await sleep(400); await log(A, 'one'); await sleep(1200); await log(A, 'two'); await sleep(1200); const said = await A.evaluate(() => window.__said);
      ok('(' + R + ': it has saved each part twice, and nothing of it is on the server)', HERS.every((c) => (said[c] || []).length >= 2) && !(await has(F, 'one')).length, said); ok(say + 'each save says so in words of its own', HERS.every((c) => new Set(said[c]).size === said[c].length), said);
      if (again) { const ctx = A.browserContext(); await A.close(); F.down = true; A = await open(F, 'mia', ctx); F.down = false; ok('(' + R + ': both are on its screen, from what the phone holds)', !!(await until(async () => (await on(A, 'one')).length === HERS.length && (await on(A, 'two')).length === HERS.length, 15000)), [await on(A, 'one'), await on(A, 'two')]); }
      await log(B, 'b'); await saved(B); await sleep(500); await down(A, false); await everywhere(F, [A, B], ['one', 'two', 'b'], say + 'all three are everywhere'); await bye(A, B);
    }
    if (want('FIRST2')) {
      const say = 'FIRST2 nothing in her health yet, both phones without a signal: '; console.log('\nFIRST2. ' + say); const F = await family('FIRST2'), { A, B } = await pair('FIRST2', F, true); await down(A, true); await down(B, true); await sleep(400);
      await log(A, 'a'); await log(B, 'b'); await sleep(1500); await down(A, false); await until(async () => (await has(F, 'a')).length === HERS.length, 20000); await down(B, false); await everywhere(F, [A, B], ['a', 'b'], say + 'both first entries are everywhere'); await bye(A, B);
    }
    if (want('TAKEN')) { // until its own save is answered, a phone is not told what the other one adds: so phone B ticks a condition, which has a place of its own
      const say = 'TAKEN the first entries of every part are on the server with no answer yet, and she takes them out again: '; console.log('\nTAKEN. ' + say); const F = await family('TAKEN'), { A, B } = await pair('TAKEN', F, true); await A.evaluate(() => { window.__lateW = 1; }); await log(A, 'a');
      ok('(TAKEN: they are there, and on phone B)', !!(await until(async () => (await has(F, 'a')).length === HERS.length && (await on(B, 'a')).length === HERS.length, 20000)), await has(F, 'a')); await A.evaluate(() => { window.__heard = 0; window.LL.db.waitForPendingWrites().then(() => { window.__heard = 1; }); });
      const other = await B.evaluate(() => { const p = state.pregnancy, k = PREG_CONDS.map((c) => c.key).find((c) => !(p.conditions || {})[c]); p.conditions = Object.assign({}, p.conditions, { [k]: true }); persist(); return k; }); await saved(B); ok('(TAKEN: another one than on phone A)', !!other && other !== conds.a, [other, conds.a]); const ticks = async () => ((await read(F.at('conditions'))) || {}).data.conditions || {}; ok('(TAKEN: what she ticks on phone B is there too)', same(await ticks(), { [conds.a]: true, [other]: true }), await ticks()); ok('(TAKEN: and no answer to phone A)', !(await A.evaluate(() => window.__heard)));
      await A.evaluate((k) => { const p = state.pregnancy, c = Object.assign({}, p.conditions); delete c[k]; p.conditions = c; for (const l of ['bag', 'bp', 'careTeam', 'moodLog']) p[l] = p[l].filter((x) => x.id !== 'a'); persist(); }, conds.a); await sleep(1500); await A.evaluate(() => { window.__lateW = 0; });
      const get = async () => [await has(F, 'a'), await on(A, 'a'), await on(B, 'a')]; ok(say + 'they are gone everywhere', !!(await until(async () => (await get()).every((x) => !x.length), 20000)), await get());
      const left = async () => [await ticks()].concat(await Promise.all([A, B].map((P) => P.evaluate(() => state.pregnancy.conditions)))); ok(say + 'and what she ticked on phone B stays', !!(await until(async () => (await left()).every((x) => same(x, { [other]: true })), 20000)), await left()); await bye(A, B);
    }
    if (want('TAPS2')) {
      const say = 'TAPS2 nothing in her health yet, both phones without a signal, and she adds one person on each: '; console.log('\nTAPS2. ' + say); const F = await family('TAPS2'), { A, B } = await pair('TAPS2', F, true); await down(A, true); await down(B, true); await sleep(400);
      await A.evaluate((d) => { window.LL.matSetShared('health', [d]); }, F.dan); await B.evaluate(() => { window.LL.matSetShared('health', ['nan']); }); await sleep(1200); const list = async () => (((await read(F.at('health'))) || {}).sharedWith || []).slice().sort();
      await down(A, false); ok('(TAPS2: the first is on it)', !!(await until(async () => same(await list(), [F.dan]), 20000)), await list()); await down(B, false); const all = [F.dan, 'nan'].sort();
      const get = async () => [await list()].concat(await Promise.all([A, B].map((P) => P.evaluate(() => window.LL.matShared('health').sort())))); ok(say + 'both are on it, everywhere', !!(await until(async () => (await get()).every((x) => same(x, all)), 20000)), await get()); await bye(A, B);
    }
    if (want('GAP')) {
      const say = 'GAP she starts one on phone A, and logs on both before the start is answered there: '; console.log('\nGAP. ' + say); const F = await family('GAP'), A = await open(F, 'mia'), B = await open(F, 'mia'); ok('(GAP: both her phones open)', A.__ok && B.__ok && !!(await ready(A)) && !!(await ready(B)));
      await A.evaluate(() => { window.__heard = 0; window.__lateW = 1; try { closeSheet(); } catch (e) {} openExpectingSetup('weeks'); document.getElementById('pgWeeks').value = '20'; document.querySelector('#sheet button[onclick="savePregnancy()"]').click(); });
      ok('(GAP: she tells nobody yet)', !!(await until(() => A.evaluate(() => { const b = document.querySelector('#sheet button[onclick="confirmPregnancyAuditNone()"]'); if (b) b.click(); return !!b; }), 8000))); await A.evaluate(() => { window.LL.db.waitForPendingWrites().then(() => { window.__heard = 1; }); });
      ok('(GAP: the new one is on the server)', !!(await until(async () => (await there(F)).length === HERS.length, 20000)), await there(F)); ok('(GAP: and on phone B)', !!(await until(() => B.evaluate(() => !!state.pregnancy && pregHealthReady()), 20000))); await sleep(1000);
      await log(B, 'b'); await saved(B); ok('(GAP: what she logs there is on the server)', (await has(F, 'b')).length === HERS.length, await has(F, 'b')); await sleep(1500); await log(A, 'a'); await sleep(1200); ok('(GAP: she logs on phone A, still with no answer)', !(await A.evaluate(() => window.__heard)));
      await A.evaluate(() => { window.__lateW = 0; }); await everywhere(F, [A, B], ['b', 'a'], say + 'all of it is everywhere'); await bye(A, B);
    }
    if (want('REFUSED')) {
      const say = 'REFUSED the server turns two saves of phone A down, and takes the next one: '; console.log('\nREFUSED. ' + say); const F = await family('REFUSED'), { A, B } = await pair('REFUSED', F);
      ok('(REFUSED: the server takes no change of hers for now)', await rules(NO_CHANGE)); for (const id of ['a', 'a2']) { await log(A, id); await sleep(2500); ok('(REFUSED: ' + id + ' is not there)', !(await has(F, id)).length, await has(F, id)); } ok('(REFUSED: and now it takes them again)', await rules(RULES));
      await log(A, 'then'); await everywhere(F, [A, B], ['first', 'a', 'a2', 'then'], say + 'all of it is everywhere'); await bye(A, B);
    }
    if (want('FIELD')) {
      const say = 'FIELD different things changed on two phones without a signal: '; console.log('\nFIELD. ' + say); const F = await family('FIELD'), { A, B } = await pair('FIELD', F); await down(A, true); await down(B, true); await sleep(400);
      await A.evaluate(() => { const p = state.pregnancy; p.birthPlan = 'Water'; p.glucoseUnit = 'mgdl'; p.conditions = Object.assign({}, p.conditions, { onA: true }); persist(); }); await B.evaluate(() => { const p = state.pregnancy; p.dueDate += 864e5; p.conditions = Object.assign({}, p.conditions, { onB: true }); persist(); window.__due = p.dueDate; }); await sleep(1500);
      await down(A, false); await until(async () => (((await read(F.at('journey'))) || {}).data || {}).birthPlan === 'Water', 20000); await down(B, false); const due = await B.evaluate(() => window.__due);
      const get = async () => { const j = (await read(F.at('journey'))).data, c = (await read(F.at('conditions'))).data.conditions, h = (await read(F.at('health'))).data, s = [j.birthPlan, j.dueDate, !!c.onA, !!c.onB, h.glucoseUnit], o = [s]; for (const P of [A, B]) o.push(await P.evaluate(() => { const p = state.pregnancy; return [p.birthPlan, p.dueDate, !!p.conditions.onA, !!p.conditions.onB, p.glucoseUnit]; })); return o; };
      const w = ['Water', due, true, true, 'mgdl']; ok(say + 'each change stands, everywhere', !!(await until(async () => (await get()).every((x) => same(x, w)), 20000)), await get()); await bye(A, B);
    }
    // One entry changed or taken away on phone A while phone B's new one is on its way: it comes in before phone A has sent.
    for (const [R, what, act, good] of [['EDIT', 'changed', () => { state.pregnancy.bp.find((x) => x.id === 'first').sys = 150; persist(); }, (l) => l.length === 2 && l.some((x) => x.id === 'first' && x.sys === 150) && l.some((x) => x.id === 'b')],
      ['DEL', 'taken away', () => { state.pregnancy.bp = state.pregnancy.bp.filter((x) => x.id !== 'first'); persist(); }, (l) => l.length === 1 && l[0].id === 'b']]) if (want(R)) {
      let done = false; for (let i = 1; i <= 4 && !done; i++) { const T = R + i, say = R + ' an entry is ' + what + ' on phone A as another comes in from phone B: '; console.log('\n' + T + '. ' + say); const F = await family(T), { A, B } = await pair(T, F); await count(F, A, 'health');
        await log(B, 'b'); await sleep(140 + i * 50); await A.evaluate(act); await sleep(2500); done = !!(await A.evaluate(() => window.__mid)); console.log('  staged: ' + (done ? 'it came in before phone A had sent' : 'not this time')); if (done) {
          const get = async () => [(await read(F.at('health'))).data.bp].concat(await Promise.all([A, B].map((P) => P.evaluate(() => state.pregnancy.bp)))); ok(say + 'both hold, everywhere', !!(await until(async () => (await get()).every(good), 15000)), await get()); } await bye(A, B); }
      ok('(' + R + ': it came in at that moment once)', done);
    }
    if (want('MIX')) {
      const say = 'MIX a new pregnancy on phone A with entries of the last one not sent: '; console.log('\nMIX. ' + say); const F = await family('MIX'), { A, B } = await pair('MIX', F); await down(A, true); await sleep(400); await log(A, 'late');
      await A.evaluate(() => { const at = Date.now(); state.pregnancy = { id: 'next', ownerUid: window.LL.auth.currentUser.uid, stage: 'expecting', lmp: at - 60 * 864e5, dueDate: at + 220 * 864e5, createdAt: at, appts: [], bag: [], kicks: [], contractions: [], moments: [], precon: [], birthPlan: '', careTeam: [], symptoms: [], weights: [], bp: [], conditions: {}, glucose: [], urine: [], supplements: [], supplementLog: [], nausea: [], moodLog: [], bornBabyId: null }; persist(); }); await sleep(1200); await down(A, false);
      ok('(MIX: the new one is on the server)', !!(await until(async () => { const a = (await read(F.at('journey'))).data.createdAt; return a === (await A.evaluate(() => state.pregnancy.createdAt)); }, 20000))); await log(A, 'new'); await until(async () => (await has(F, 'new')).length === HERS.length, 15000); await sleep(1500);
      ok(say + 'nothing of the last one is in it', !(await has(F, 'first')).filter((c) => c !== 'conditions').length && !(await has(F, 'late')).filter((c) => c !== 'conditions').length, { first: await has(F, 'first'), late: await has(F, 'late') }); await bye(A, B);
    }
    if (want('ROUND')) {
      const say = 'ROUND one of every kind goes out and comes back: '; console.log('\nROUND. ' + say); const F = await family('ROUND'), { A, B } = await pair('ROUND', F);
      await A.evaluate(() => { const p = state.pregnancy, at = Date.now(); p.weights = [{ id: 'k', at, kg: 71.35, unit: 'kg' }]; p.glucose = [{ id: 'k', at, val: 5.4, unit: 'mmol', context: 'fasting' }]; p.urine = [{ id: 'k', at, result: 'trace' }]; p.symptoms = [{ id: 'k', at, kind: 'nausea', note: '' }]; p.nausea = [{ id: 'k', at, vomits: 2, keptFluids: undefined, water: 5 }]; p.supplements = [{ id: 'k', name: 'Folic <acid> & "D"' }]; p.supplementLog = [{ id: 'k', at, supplementId: 'k' }];
        p.kicks = [{ id: 'k', start: at - 6e5, end: at, count: 10 }]; p.contractions = [{ id: 'k', start: at - 6e4, end: at }]; p.moments = [{ id: 'k', photoId: null, week: 20, note: 'Hi', at }]; p.appts = [{ id: 'k', week: 20, title: 'Scan', note: '', done: false, at: null, when: at, timed: true, place: undefined }]; persist(); });
      const L = ['weights', 'glucose', 'urine', 'symptoms', 'nausea', 'supplements', 'supplementLog', 'kicks', 'contractions', 'moments', 'appts'], srv = async () => Object.assign({}, (await read(F.at('journey'))).data, (await read(F.at('health'))).data), phone = (P) => P.evaluate((L) => JSON.parse(JSON.stringify(L.map((k) => state.pregnancy[k]))), L);
      const all = async () => { const s = await srv(); return [L.map((k) => s[k] || null), await phone(A), await phone(B)]; }; ok(say + 'one form of each, everywhere', !!(await until(async () => { const [s, a, b] = await all(); return same(s, a) && same(s, b); }, 15000)), await all());
      // Nothing left to say: another save sends nothing.
      const wrote = await A.evaluate(async () => { const P = window.firebase.firestore.DocumentReference.prototype, up = P.update; let n = 0; P.update = function (...a) { if (/\/(pregnancy|mhealth)\//.test(this.path)) n++; return up.apply(this, a); }; persist(); await new Promise((y) => setTimeout(y, 1500)); P.update = up; return n; }); ok(say + 'and the next save sends none of it again', wrote === 0, wrote);
      await log(B, 'b'); await everywhere(F, [A, B], ['b'], say + 'and one added on phone B stands beside them'); await bye(A, B);
    }
    if (want('SUPP')) {
      const say = 'SUPP ticked on both phones without a signal: '; console.log('\nSUPP. ' + say); const F = await family('SUPP'), { A, B } = await pair('SUPP', F); await A.evaluate(() => { state.pregnancy.supplements = [{ id: 's1', name: 'Folic acid' }, { id: 's2', name: 'Vitamin D' }]; persist(); }); await until(() => B.evaluate(() => (state.pregnancy.supplements || []).length === 2), 15000);
      const line = (P) => P.evaluate(() => [supplementsTakenToday().length, state.pregnancy.supplements.length, isSupplementTakenToday('s1'), isSupplementTakenToday('s2')]), both = async () => [await line(A), await line(B)], tick = (P, id) => P.evaluate((id) => { toggleSupplementToday(id); closeSheet(); }, id);
      await down(A, true); await down(B, true); await sleep(400); await tick(A, 's1'); await tick(B, 's1'); await sleep(1200); await down(A, false); await sleep(2500); await down(B, false); const two = !!(await until(async () => (await read(F.at('health'))).data.supplementLog.length === 2, 20000)); ok('(SUPP: the server has both ticks)', two); await sleep(1500);
      ok(say + 'one of two is taken', (await both()).every((x) => same(x, [1, 2, true, false])), await both()); await tick(B, 's1'); ok(say + 'one tap takes it away, everywhere', !!(await until(async () => (await both()).every((x) => same(x, [0, 2, false, false])), 15000)), await both());
      await down(A, true); await sleep(400); await tick(A, 's2'); await sleep(1000); await B.evaluate(() => { removeSupplement('s2'); closeSheet(); }); await saved(B); await sleep(800); await down(A, false); ok('SUPP ticked on one phone and taken off the list on the other: it is not counted', !!(await until(async () => (await both()).every((x) => same(x, [0, 1, false, false])), 15000)), await both()); await bye(A, B);
    }
    for (const first of [false, true]) if (want('BY')) {
      const R = first ? 'BY1' : 'BY', say = 'BY ' + (first ? 'from the first entry of each part: ' : 'from the start: ') + 'each save says which pregnancy it is for, in words of its own: '; console.log('\n' + say); const F = await family(R), { A, B } = await pair(R, F, first), H = HERS;
      const said = async () => Object.fromEntries(await Promise.all(H.map(async (c) => [c, ((await read(F.at(c))) || {}).by || {}]))), its = Number(((await read(F.at('journey'))).data || {}).createdAt); let was = await said();
      if (!first) ok(say + 'when it is started', its > 0 && H.every((c) => was[c].of === its && was[c].n > 0), [its, was]);
      for (const [P, id] of [[A, 'a'], [B, 'b'], [A, 'c']]) { await log(P, id); ok(say + 'entry ' + id + ' is there', !!(await until(async () => (await has(F, id)).length === HERS.length, 20000)), await has(F, id)); const now = await said(); ok(say + 'entry ' + id, H.every((c) => now[c].of === its && now[c].n > 0 && now[c].n !== was[c].n), [its, was, now]); was = now; await sleep(600); }
      await A.evaluate((d) => window.LL.matSetShared('health', [d]), F.dan); await saved(A); const h = await read(F.at('health')); ok(say + 'so does one more person who may see it', same(h.sharedWith, [F.dan]) && h.by.of === its && h.by.n > 0 && h.by.n !== was.health.n, [h.sharedWith, its, h.by, was.health]);
      await A.evaluate(() => window.LL.matSetShared('health', [])); await saved(A); const l = await read(F.at('health')); ok(say + 'one less goes without', same(l.sharedWith, []) && same(l.by, h.by), [l.sharedWith, l.by, h.by]);
      if (!first) { // what a start itself sends, before anything else goes out
        await A.evaluate(() => { const P = window.firebase.firestore.DocumentReference.prototype, set = P.set; window.__sets = {}; P.set = function (d) { window.__sets[this.path.split('/').pop() === state.pregnancy.ownerUid ? 'journey' : this.path.split('/').pop()] = (d.by || {}).of; return set.apply(this, arguments); }; endPregnancy(false); });
        ok('(BY: it is closed)', !!(await until(async () => !(await read(F.at('journey'))), 20000))); ok('(BY: and her phone has heard that none is there, so the next one may start)', !!(await ready(A))); await start(F, A); const sent = await A.evaluate(() => [Number(state.pregnancy.createdAt), window.__sets]); ok(say + 'the next one, in every part that a start makes', sent[0] > its && HERS.every((c) => sent[1][c] === sent[0]), sent);
      }
      await bye(A, B);
    }
    if (want('LIST')) {
      const say = 'LIST he ticks her checklist as she adds to it, both without a signal: '; console.log('\nLIST. ' + say); const F = await family('LIST'); await bare(F); const j = await read(F.at('journey')); delete j.updatedAt; j.sharedWith = [F.dan]; j.data.precon = [{ id: 'one', text: 'Folic acid', done: false }]; await write(F.at('journey'), j);
      const A = await open(F, 'mia'), D = await open(F, 'dan'); ok('(LIST: both have it)', A.__ok && D.__ok && !!(await until(async () => (await D.evaluate(() => ((state.pregnancy || {}).precon || []).length)) === 1 && (await A.evaluate(() => ((state.pregnancy || {}).precon || []).length)) === 1, 15000)));
      await down(A, true); await down(D, true); await sleep(400); await A.evaluate(() => { state.pregnancy.precon.push({ id: 'hers', text: 'See the GP', done: false }); persist(); }); await D.evaluate(() => { state.pregnancy.precon.push({ id: 'his', text: 'Call the clinic', done: false }); persist(); }); await sleep(1200); await down(A, false); await sleep(2500); await down(D, false);
      const get = async () => [(await read(F.at('journey'))).data.precon].concat(await Promise.all([A, D].map((P) => P.evaluate(() => state.pregnancy.precon)))).map((l) => l.map((x) => x.id).sort()); ok(say + 'both are everywhere', !!(await until(async () => (await get()).every((x) => same(x, ['hers', 'his', 'one'])), 20000)), await get()); await bye(A, D);
    }
  };

  try {
    if (PART && !(SELF_TEST && parts)) throw new Error('no such part');
    if (!PART) await run('base');
    if (SELF_TEST) for (const [i, [say, rows, cuts, page]] of OWN.entries()) {
      if (i % parts !== part - 1 || process.env.TWO_COPIES && !process.env.TWO_COPIES.split(',').includes(String(i + 1))) continue; if (i === part - 1) console.log('\nbroken copies: each must turn its own rows red');
      const missing = cuts.filter(([a]) => STORE.split(a).length !== 2).concat((page || []).filter(([a]) => INDEX.split(a).length !== 2)).map(([a]) => a.slice(0, 80)); if (missing.length) { ok('broken copy ' + (i + 1) + ', ' + say + ': its lines are found once', false, missing); continue; }
      const p0 = pass, f0 = fail, name = 'own' + (i + 1), bent = (t, l) => l.reduce((x, [a, b]) => x.replace(a, () => b), t); SERVED = bent(STORE, cuts) + '\n;window.__copy=' + JSON.stringify(name) + ';'; PAGE = page ? bent(INDEX, page) : ''; inCopy = true; red = [];
      try { await run(name, rows, name); } catch (e) { red.push('(it threw: ' + String(e && e.message).slice(0, 200)); } inCopy = false; pass = p0; fail = f0; SERVED = MINE || ''; PAGE = '';
      const staged = red.filter((r) => r[0] === '('); ok('broken copy ' + (i + 1) + ', ' + say + ': ' + rows.join(' and ') + ' red', rows.every((r) => red.some((x) => x.startsWith(r + ' '))) && !staged.length, red); }
  } catch (e) { inCopy = false; ok('the run finished without throwing', false, String(e && e.stack).slice(0, 500)); }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'TWO-PHONES-ONE-RECORD: FAIL' : 'TWO-PHONES-ONE-RECORD: PASS'));
  process.exit(fail ? 1 : 0);
})();
