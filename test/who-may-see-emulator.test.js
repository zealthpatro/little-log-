/* Who may see her pregnancy, and each part of her health, is what she tapped last, on any of her phones; and a pregnancy she
 * has closed stays closed. The real app, twice as her and once as him, against the Firestore and Auth emulators and the real
 * rules. What he may see is asked by his own signed-in app, of the server, for every part, for as long as the row lasts.
 *
 *   OFF   phone A has no signal and she logs something in every part; on phone B she takes him off; A comes back.
 *         He is given nothing, at no moment, and phone B does not bring him back. What she logged is all there.
 *   ON    the same, and on phone B she adds him: he stays on, and sees what she logged. Nobody ever sees her mood notes.
 *   END   the same, and on phone B she closes the pregnancy, kept or cleared: no part of it is on the server again. Every phone
 *         is opened once more, and she moves on from the quiet page: none of them shows it, his neither.
 *   DAY   an ordinary day on one phone: a start makes each record, he sees what she logs while he is on, and nothing after.
 *   A comes back in two ways: its signal is back; or Cubby was closed, and is opened again.
 *   What a phone hears and what it sends go over two lines, and either can be first. END stages both orders: the other line
 *   opens only once the first has done its part. From the first word that it is gone, phone A never has it again, on its
 *   screen or in its memory, whatever it still had to send.
 *
 *   node test/who-may-see-emulator.test.js [--self-test]     SEEN_ONLY=OFF,DAY for some rows; SEEN_STORE=<file> serves that store
 *   --self-test adds two broken copies, made where the app hands a write to Firestore, so they fit any version of the app:
 *   an entry carries the list this phone knows (OFF, ON), and an entry makes the record when it is not there (END).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FS_PORT = Number(process.env.FS_PORT) || 8867, AUTH_PORT = Number(process.env.AUTH_PORT) || 9867, WEB_PORT = Number(process.env.WEB_PORT) || 8868;
const HUB_PORT = Number(process.env.HUB_PORT) || 0, LOG_PORT = Number(process.env.LOG_PORT) || 0, WS_PORT = Number(process.env.WS_PORT) || 0;
const EXEC_PROJECT = 'demo-cubby-seen';
const PAGE_PROJECT = 'little-log-a9caa'; // the id app/firebase-init.js gives the SDK; emulator only
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PW = 'emulator-only-pw-seen';
const SELF_TEST = process.argv.includes('--self-test');
const RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

if (!process.env.SEEN_INNER) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-seen-'));
  fs.writeFileSync(path.join(scratch, 'firestore.rules'), RULES);
  fs.writeFileSync(path.join(scratch, 'firebase.json'), JSON.stringify({
    firestore: { rules: 'firestore.rules' },
    emulators: Object.assign({ firestore: Object.assign({ port: FS_PORT }, WS_PORT ? { websocketPort: WS_PORT } : {}), auth: { port: AUTH_PORT }, ui: { enabled: false } },
      HUB_PORT ? { hub: { port: HUB_PORT } } : {}, LOG_PORT ? { logging: { port: LOG_PORT } } : {})
  }));
  const javaBin = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '/opt/homebrew/opt/openjdk/bin';
  try {
    execFileSync(path.join(__dirname, 'node_modules', '.bin', 'firebase'), ['emulators:exec', '--only', 'firestore,auth', '--project', EXEC_PROJECT,
      '--config', path.join(scratch, 'firebase.json'), `node ${JSON.stringify(__filename)}${SELF_TEST ? ' --self-test' : ''}`],
    { cwd: scratch, env: Object.assign({}, process.env, { SEEN_INNER: '1', PATH: javaBin + ':' + process.env.PATH }), stdio: 'inherit' });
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
const same = (a, b) => { const sort = (v) => Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v; return JSON.stringify(sort(a)) === JSON.stringify(sort(b)); };

const HERS = ['journey', 'health', 'careteam', 'conditions', 'mood'], SHOWN = HERS.slice(0, 4); // her mood notes are for nobody, ever
const ONLY = (process.env.SEEN_ONLY || '').split(',').filter(Boolean), MINE = process.env.SEEN_STORE && fs.readFileSync(process.env.SEEN_STORE, 'utf8');

/* The broken copies. Every way the app can hand Firestore a write of one of her records, bent the one way the copy says. Runs
   in the page, before anything is signed in. */
const bend = (how) => {
  const FS = window.firebase.firestore, L = window.LL, part = (r) => { const m = /^households\/[^/]+\/(pregnancy\/[^/]+|mhealth\/[^/]+\/cat\/([^/]+))$/.exec(r.path || ''); return !m ? null : m[2] || 'journey'; };
  const list = (c) => c === 'mood' ? [] : c === 'journey' ? L.pregJourneyShared() : L.matShared(c);
  const isEntry = (d) => !!d && typeof d === 'object' && Object.keys(d).some((k) => k === 'data' || k.startsWith('data.'));
  // `data.bp` and the like, written out as what `set` with merge takes.
  const whole = (d) => { const o = {}; for (const k of Object.keys(d)) { const at = k.split('.'); let x = o; at.slice(0, -1).forEach((s) => { x = x[s] = x[s] || {}; }); x[at[at.length - 1]] = d[k]; } return o; };
  const more = (r, d) => { const c = part(r); if (!c || !isEntry(d) || 'sharedWith' in d) return d; window.__bent = (window.__bent || 0) + 1; return Object.assign({}, d, { sharedWith: list(c) }); };
  const make = (r, d) => { const c = part(r); window.__bent = (window.__bent || 0) + 1; return Object.assign(whole(d), { ownerUid: r.path.split('/')[3], sharedWith: list(c) }, c === 'journey' ? {} : { category: c }); };
  for (const [C, on] of [[FS.DocumentReference, false], [FS.WriteBatch, true], [FS.Transaction, true]]) { if (!C) continue; const P = C.prototype, set = P.set, update = P.update;
    if (how === 'list') {
      P.update = function (...a) { const i = on ? 1 : 0; a[i] = more(on ? a[0] : this, a[i]); return update.apply(this, a); };
      P.set = function (...a) { const i = on ? 1 : 0; a[i] = more(on ? a[0] : this, a[i]); return set.apply(this, a); };
    } else P.update = function (...a) { const r = on ? a[0] : this, d = a[on ? 1 : 0]; return part(r) && isEntry(d) ? set.apply(this, (on ? [r] : []).concat([make(r, d), { merge: true }])) : update.apply(this, a); }; }
};

(async () => {
  console.log('\nwho may see it is what she tapped last, and what she closed stays closed; real client, real rules\n');
  const serve = spawn('node', [path.join(ROOT, 'tools', 'serve.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(WEB_PORT) }) });
  process.on('exit', () => { try { serve.kill(); } catch (e) {} });
  const here = await until(async () => (await (await fetch(`http://localhost:${WEB_PORT}/app/store-firebase.js`)).text()) === fs.readFileSync(path.join(ROOT, 'app', 'store-firebase.js'), 'utf8'), 20000);
  ok('(the static server serves THIS checkout)', !!here);
  const dl = require('../tools/gate_downloads.js'), puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, downloadBehavior: dl.downloadBehavior(),
    args: ['--no-sandbox', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });

  const run = async (tag, how, rows) => {
    const want = (r) => (rows || ONLY).length ? (rows || ONLY).includes(r) : true;
    const open = async (F, who, ctx) => {
      const fresh = !ctx; ctx = ctx || await browser.createBrowserContext({ downloadBehavior: dl.downloadBehavior() });
      const P = await ctx.newPage(); P.__down = false;
      await P.setRequestInterception(true); await P.setBypassServiceWorker(true);
      P.on('request', (rq) => { const u = rq.url();
        if (P.__down && (u.includes(':' + FS_PORT + '/') || u.includes(':' + AUTH_PORT + '/'))) return rq.abort('internetdisconnected');
        if (P.__shut && u.includes(P.__shut)) return rq.abort('internetdisconnected');
        if (MINE && /\/app\/store-firebase\.js(\?|$)/.test(u)) return rq.respond({ status: 200, contentType: 'application/javascript', body: MINE });
        rq.continue(); });
      await P.evaluateOnNewDocument(() => { const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine'); Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get() { return window.__netDown ? false : d.get.call(this); } }); });
      // Before the app's own store runs, so a phone that is opened again is bent from its first write on.
      if (how) await P.evaluateOnNewDocument((src, how) => { let v; Object.defineProperty(window, 'LL', { configurable: true, get() { return v; }, set(x) { v = x; } });
        const t = setInterval(() => { if (window.__bend || !(window.firebase && window.firebase.firestore && v && v.db)) return; window.__bend = how; clearInterval(t); (0, eval)('(' + src + ')')(how); }, 1); }, bend.toString(), how);
      await P.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await P.goto(`http://localhost:${WEB_PORT}/app/?fsemu=${FS_PORT}&authemu=${AUTH_PORT}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await P.waitForFunction(() => !!(window.LL && window.LL.auth && window.LL.auth.signInWithEmailAndPassword), { timeout: 30000 });
      if (fresh) await P.evaluate((e, p) => window.LL.auth.signInWithEmailAndPassword(e, p).then(() => true), F[who + 'Mail'], PW);
      P.__ok = await P.waitForFunction(() => !!(window.LL && window.LL.householdId && typeof state !== 'undefined' && !document.getElementById('llAuthOv')), { timeout: 45000 }).then(() => true, () => false);
      if (how) ok('(' + who + ': this page runs the copy)', await P.evaluate((h) => window.__bend === h, how));
      return P;
    };
    const ready = (P) => until(() => P.evaluate(() => pregHealthReady()), 30000);
    const saved = async (...X) => { for (const P of X) await P.evaluate(() => Promise.race([window.LL.waitSaved(), new Promise((y) => setTimeout(y, 15000))])); };
    const family = async (R) => {
      const HH = 'hh-' + tag + R.toLowerCase(), F = { HH };
      for (const w of ['mia', 'dan']) { F[w + 'Mail'] = `${w}.${tag}${R.toLowerCase()}@seen.test`;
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
      p.bag.push({ id, text: 'Slippers', done: false }); p.bp.push({ id, at, sys: 121, dia: 77 }); p.careTeam.push({ id, name: 'Ada', role: 'Midwife', phone: '0100' });
      const free = PREG_CONDS.map((c) => c.key).filter((k) => !(p.conditions || {})[k]); p.conditions = Object.assign({}, p.conditions, { [free[0]]: true }); window.__conds = Object.assign({}, window.__conds, { [id]: free[0] });
      p.moodLog = (p.moodLog || []).concat([{ id, at, mood: 'ok', note: 'mine' }]); persist(); return free[0]; }, id).then((k) => { conds[id] = k; });
    const conds = {};
    const holds = (c, d, id) => c === 'conditions' ? !!((d || {}).conditions || {})[conds[id]] : (((d || {})[{ journey: 'bag', health: 'bp', careteam: 'careTeam', mood: 'moodLog' }[c]]) || []).some((x) => x.id === id);
    const has = async (F, id) => { const o = []; for (const c of HERS) { const d = await read(F.at(c)); if (d && holds(c, d.data, id)) o.push(c); } return o; };
    const there = async (F) => { const o = []; for (const c of HERS) if (await read(F.at(c))) o.push(c); return o; };
    const listed = async (F) => { const o = []; for (const c of HERS) if ((((await read(F.at(c))) || {}).sharedWith || []).includes(F.dan)) o.push(c); return o; };
    // Her tap on who may see each part.
    const tap = (F, P, on) => P.evaluate(async (d, on, cats) => { const l = on ? [d] : []; const a = [await window.LL.pregSetShared(l)]; for (const c of cats) a.push(await window.LL.matSetShared(c, l)); return a.every(Boolean); }, F.dan, on, SHOWN.slice(1));
    // What his own app is given, asked of the server part by part; and what is on his screen.
    const his = (F, D) => D.evaluate(async (at) => { const given = []; for (const c of Object.keys(at)) await window.LL.db.doc(at[c]).get({ source: 'server' }).then((d) => { if (d.exists) given.push(c); }, (e) => { if (e.code !== 'permission-denied') given.push(c + '?' + e.code); });
      const p = state.pregnancy; return { given, screen: p ? 'her pregnancy, ' + (p.bp || []).length + ' readings' : 'none' }; }, Object.fromEntries(HERS.map((c) => [c, F.at(c)])));
    const three = async (R, F, on) => {
      const A = await open(F, 'mia'); ok('(' + R + ': her phone opens, and a start makes each record)', A.__ok && !!(await ready(A)) && !!(await start(F, A)), await there(F));
      if (on) ok('(' + R + ': he is told, of every part)', await tap(F, A, true)); await saved(A);
      const B = await open(F, 'mia'), D = await open(F, 'dan'); ok('(' + R + ': her other phone and his are open)', B.__ok && D.__ok && !!(await ready(B)));
      const g = await until(async () => { const h = await his(F, D); return same(h.given, on ? SHOWN : []) && (h.screen !== 'none') === !!on && h; }, 20000);
      ok('(' + R + ': he is given ' + (on ? 'every part she told him of, and not her mood' : 'nothing') + ')', !!g, await his(F, D)); return { A, B, D };
    };
    const WAYS = ['its signal is back', 'closed, and opened again'], HEARS = 'it hears before it sends', SENDS = 'it sends before it hears';
    // Phone A goes; what she does on it and on phone B; and A comes back, one of two ways.
    const away = async (F, A, way, there2, first) => {
      A.__down = true; await A.evaluate(() => { window.__netDown = true; window.dispatchEvent(new Event('offline')); }); await sleep(400); await log(A, 'late'); await sleep(1200);
      await there2(); await sleep(1200);
      if (way === WAYS[1]) { const ctx = A.browserContext(); await A.close(); return open(F, 'mia', ctx); }
      // What this phone has heard from the server since, and whether all it had to send has its answer, yes or no.
      if (first) await A.evaluate((at) => { window.__lines = {}; window.LL.db.doc(at).onSnapshot({ includeMetadataChanges: true }, (d) => { if (window.__netDown || d.metadata.fromCache) return; window.__lines.heard = 1; if (d.exists || window.__gone) return;
          // Looked at every few ms from here on: when each was first empty, and whether it ever came back.
          const g = window.__gone = { t: performance.now(), looks: 0 }, look = (k, has) => { if (!has && !(k in g)) g[k] = Math.round(performance.now() - g.t); if (has && k in g) g[k + 'Again'] = 1; };
          setInterval(() => { g.looks++; look('memory', !!state.pregnancy); look('screen', /Week \d+/i.test((document.querySelector('#scroll') || document.body).innerText)); }, 4); }, () => {}); window.LL.db.waitForPendingWrites().then(() => { window.__lines.sent = 1; }); }, F.at('journey'));
      A.__shut = !first ? '' : first === HEARS ? '/Write/channel' : '/Listen/channel';
      A.__down = false; await A.evaluate(() => { window.__netDown = false; window.dispatchEvent(new Event('online')); });
      if (first) { const [one, other] = first === HEARS ? ['heard', 'sent'] : ['sent', 'heard'], l = await until(() => A.evaluate((k) => window.__lines[k] && window.__lines, one), 20000); await sleep(2000);
        ok('(' + first + ')', !!l && !(await A.evaluate((k) => window.__lines[k], other)), l);
        A.__shut = ''; await A.evaluate(() => window.dispatchEvent(new Event('online'))); }
      return A;
    };
    const watch = async (F, D, ms, over) => { const seen = {}, stop = Date.now() + ms; let last; do { last = await his(F, D); last.given.concat(last.screen === 'none' ? [] : ['on his screen']).forEach((c) => { seen[c] = 1; }); await sleep(300); } while (Date.now() < stop && !(over && await over())); return { ever: Object.keys(seen), last }; };
    const reopen = async (F, X, who) => { const ctx = X.browserContext(); await X.close(); const Y = await open(F, who, ctx); await sleep(5000); return Y; };
    // What a phone shows: the quiet page, the week count, or neither; and whether it holds a pregnancy at all.
    const shows = (X) => X.evaluate(() => { const t = (document.querySelector('#scroll') || document.body).innerText; return { quiet: /Take all the time you need/.test(t), weeks: (/Week \d+/i.exec(t) || [''])[0], held: !!state.pregnancy }; });
    // "Move on from this screen", and "I'm ready", by their own buttons.
    const moveOn = async (X) => { const a = await X.evaluate(() => { const b = document.querySelector('button[onclick="endLossHolding()"]'); if (b) b.click(); return !!b; }); await sleep(700);
      const b = await X.evaluate(() => { const b = [...document.querySelectorAll('#sheet button')].find((x) => /I.m ready/.test(x.textContent)); if (b) b.click(); return !!b; }); await sleep(2000); return a && b; };
    // He closes Cubby and opens it again: what is on his screen then, once it has had time to show it.
    const anew = async (F, D, on) => { const ctx = D.browserContext(); await D.close(); const E = await open(F, 'dan', ctx); let h; await until(async () => { h = await his(F, E); return on && h.screen !== 'none'; }, on ? 15000 : 6000); return { E, h }; };
    const bye = async (...X) => { for (const P of X) await P.browserContext().close(); };

    let n = 0;
    if (want('OFF')) for (const way of WAYS) {
      const R = 'OFF' + (++n), say = 'OFF phone A: ' + way + '; she took him off on phone B: '; console.log('\n' + R + '. ' + say);
      const F = await family(R), { A, B, D } = await three(R, F, true);
      const Q = await away(F, A, way, async () => { ok('(' + R + ': she takes him off)', await tap(F, B, false)); ok('(' + R + ': he is given nothing any more)', !!(await until(async () => { const h = await his(F, D); return !h.given.length && h.screen === 'none'; }, 20000)), await his(F, D)); });
      const w = await watch(F, D, 25000, async () => (await has(F, 'late')).length === HERS.length), w2 = await watch(F, D, 5000);
      ok(say + 'he is given nothing, at no moment', !w.ever.length && !w2.ever.length, { given: [...new Set(w.ever.concat(w2.ever))], listed: await listed(F) });
      await log(B, 'next'); await saved(B); await sleep(1500);
      ok(say + 'nor after she logs something on phone B', !(await his(F, D)).given.length && !(await listed(F)).length, { his: await his(F, D), listed: await listed(F) });
      const { E, h } = await anew(F, D, false); ok(say + 'and when he opens Cubby again it is not on his screen', h.screen === 'none' && !h.given.length, h);
      ok('(' + R + ': what she logged on phone A arrived, in every part)', (await has(F, 'late')).length === HERS.length, await has(F, 'late')); await bye(Q, B, E);
    }
    if (want('ON')) for (const way of WAYS) {
      const R = 'ON' + (++n), say = 'ON phone A: ' + way + '; she added him on phone B: '; console.log('\n' + R + '. ' + say);
      const F = await family(R), { A, B, D } = await three(R, F, false);
      const Q = await away(F, A, way, async () => { ok('(' + R + ': she adds him)', await tap(F, B, true)); ok('(' + R + ': he is given every part but her mood)', !!(await until(async () => same((await his(F, D)).given, SHOWN), 20000)), await his(F, D)); });
      await until(async () => (await has(F, 'late')).length === HERS.length, 25000); const w = await watch(F, D, 5000);
      ok(say + 'he is still given every part', same(w.last.given, SHOWN), w);
      ok(say + 'and her mood notes at no moment', !w.ever.some((c) => /^mood/.test(c)), w.ever);
      const { E, h } = await anew(F, D, true); ok(say + 'and when he opens Cubby again it is on his screen', h.screen !== 'none' && same(h.given, SHOWN), h);
      ok('(' + R + ': what she logged on phone A arrived, in every part)', (await has(F, 'late')).length === HERS.length, await has(F, 'late')); await bye(Q, B, E);
    }
    if (want('END')) for (const [way, keep, first] of [[WAYS[0], true, HEARS], [WAYS[0], true, SENDS], [WAYS[0], false, HEARS], [WAYS[1], true]]) {
      const R = 'END' + (++n), say = 'END phone A: ' + way + (first ? ', ' + first : '') + '; she closed it on phone B, ' + (keep ? 'kept' : 'cleared') + ': '; console.log('\n' + R + '. ' + say);
      const F = await family(R), { A, B, D } = await three(R, F, true);
      const Q = await away(F, A, way, async () => { await B.evaluate((k) => { endPregnancy(k); }, keep); ok('(' + R + ': it is closed: no part of it is on the server)', !!(await until(async () => !(await there(F)).length, 20000)), await there(F)); }, first);
      const back = {}; let w = { ever: [] }; const stop = Date.now() + 15000; while (Date.now() < stop) { (await there(F)).forEach((c) => { back[c] = 1; }); const x = await watch(F, D, 1); w.ever = [...new Set(w.ever.concat(x.ever))]; }
      ok(say + 'no part of it is there again, at no moment', !Object.keys(back).length, { back: Object.keys(back) }); ok(say + 'and he is given nothing', !w.ever.length, w.ever);
      ok(say + 'both her phones show none', !!(await until(async () => !(await Q.evaluate(() => !!state.pregnancy)) && !(await B.evaluate(() => !!state.pregnancy)), 10000)), { A: await Q.evaluate(() => !!state.pregnancy), B: await B.evaluate(() => !!state.pregnancy) });
      if (first) { const g = await Q.evaluate(() => window.__gone || null); ok(say + 'once it hears that it is gone, phone A never has it again', !!g && g.looks > 100 && g.memory < 1000 && g.screen < 1000 && !g.memoryAgain && !g.screenAgain, g); }
      const X = { A: await reopen(F, Q, 'mia'), B: await reopen(F, B, 'mia'), him: await reopen(F, D, 'dan') }, now = async () => ({ A: await shows(X.A), B: await shows(X.B), him: await shows(X.him) }), none = (v) => Object.values(v).every((x) => !x.weeks && !x.held);
      const v = await now(); ok(say + 'opened again, no phone shows it', none(v), v); ok(say + 'and hers show the quiet page', v.A.quiet && v.B.quiet, v);
      ok('(' + R + ': she moves on from the quiet page)', await moveOn(X.B)); const m = await now(); ok(say + 'she moves on: no phone shows it', none(m) && !m.B.quiet, m); await bye(X.A, X.B, X.him);
    }
    if (want('DAY')) {
      console.log('\nDAY. an ordinary day, with a signal'); const F = await family('DAY'), { A, B, D } = await three('DAY', F, true);
      await log(A, 'day'); await saved(A); ok('DAY what she logs is there, in every part', !!(await until(async () => (await has(F, 'day')).length === HERS.length, 15000)), await has(F, 'day'));
      ok('DAY and he sees it', !!(await until(() => D.evaluate(() => ((state.pregnancy || {}).bp || []).some((x) => x.id === 'day')), 10000))); ok('DAY he is still given every part but her mood', same((await his(F, D)).given, SHOWN), await his(F, D));
      ok('(DAY: she takes him off, on the same phone)', await tap(F, A, false)); await log(A, 'after'); await saved(A); await sleep(1500);
      ok('DAY then nothing, though she logs on', !!(await until(async () => (await has(F, 'after')).length === HERS.length, 15000)) && !(await his(F, D)).given.length, await his(F, D)); await bye(A, B, D);
    }
  };

  try {
    await run('base');
    if (SELF_TEST) { console.log('\nbroken copies: each must turn its own rows red');
      for (const [say, how, rows] of [['an entry carries the list this phone knows', 'list', ['OFF', 'ON']], ['an entry makes the record when it is not there', 'make', ['END']]]) {
        const p0 = pass, f0 = fail; inCopy = true; red = []; await run(how, how, rows); inCopy = false; pass = p0; fail = f0;
        const staged = red.filter((r) => r[0] === '('); ok('broken copy, ' + say + ': ' + rows.join(' and ') + ' red', rows.every((r) => red.some((x) => x.startsWith(r + ' '))) && !staged.length, red); } }
  } catch (e) { inCopy = false; ok('the run finished without throwing', false, String(e && e.stack).slice(0, 500)); }
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n' + (fail ? 'WHO-MAY-SEE: FAIL' : 'WHO-MAY-SEE: PASS'));
  process.exit(fail ? 1 : 0);
})();
