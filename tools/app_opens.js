#!/usr/bin/env node
/* Did families open Cubby this week? The first-party app-open count, for the weekly report (ADR-001 item 8).
 *
 *   node tools/app_opens.js              whether the server measures app opens, and the count when it does
 *   node tools/app_opens.js --self-test  render every state from fixtures; needs no network and no login
 *
 * The phone has sent visit.started since 16 Nov (app/cubby-track.js), but the server keeps it only when the
 * usage database is bound (USAGE_DB, cubby-usage) and USAGE_MODE is not "off", both in wrangler.toml. Until
 * then /api/usage answers {"mode":"off"} and stores nothing. So the FIRST thing this prints is whether
 * anything is measured, and if not, why: a zero from a counter that is switched off reads exactly like a
 * week in which nobody opened the app. "Active last 7 days" in tools/analytics.js counts families who
 * LOGGED something, which is a different question; this section sits beside it so the two can be compared.
 *
 * What it reads:
 *   - this checkout's wrangler.toml (the weekly runs on a clone of origin/main, which is what is deployed);
 *   - only while that says nothing is stored: the live /api/usage, sent {} from its own origin. A server
 *     that stores nothing answers {"mode":"off"} before it reads the body, so this probe stores nothing;
 *     while the server measures, the probe is never sent (an empty batch would be counted as refused);
 *   - only while it measures: D1 through `npx wrangler d1 execute` with the Cloudflare login on this
 *     machine. Only counts come back: no household, person or device.
 * Exit 0 when it could say what is true, "not measured" included; 1 when it could not tell.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');

const SITE = 'https://little-cubby.com';
const DB = 'cubby-usage';
const DAY = 86400000;
const STALE_MS = 2 * DAY; // measuring, and no app open stored for two days: say so before any number

/* wrangler.toml, read for the two settings that decide whether anything is kept. Both patterns match a setting
   only at the start of its line, so a commented line (the binding ships commented out until the founder
   creates the database) is never one. */
function readToml(text) {
  const live = String(text || '');
  const m = live.match(/^\s*USAGE_MODE\s*=\s*"([^"]*)"/m);
  const bound = /^\s*\[\[d1_databases\]\]\s*\n(?:\s*[^\s\[].*\n)*?\s*binding\s*=\s*"USAGE_DB"/m.test(live + '\n');
  return { mode: m ? m[1] : null, bound };
}
const measuring = (t) => t.bound && t.mode !== null && t.mode !== 'off';

/* The live answer to {} from its own origin: { mode: 'off' }, another answer, or an error. */
function probe() {
  return new Promise((resolve) => {
    const body = '{}';
    const req = https.request(SITE + '/api/usage', { method: 'POST', timeout: 15000,
      headers: { origin: SITE, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
      let text = ''; res.setEncoding('utf8'); res.on('data', (c) => { text += c; });
      res.on('end', () => {
        let j = null; try { j = JSON.parse(text); } catch (e) {}
        resolve({ status: res.statusCode, off: !!(j && j.mode === 'off'), text: text.slice(0, 120) });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timed out after 15 s')));
    req.on('error', (e) => resolve({ error: e.message }));
    req.end(body);
  });
}

function d1(sql) {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', DB, '--remote', '--json', '--command', sql],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const j = JSON.parse(out.slice(out.indexOf('[')));
  return (j[0] && j[0].results) || [];
}
function counts(now) {
  const n = (sql) => Number((d1(sql)[0] || {}).n) || 0;
  const V = "FROM usage_events WHERE name = 'visit.started'";
  return {
    day: n('SELECT COUNT(DISTINCT hid) AS n ' + V + ' AND hid IS NOT NULL AND at >= ' + (now - DAY)),
    week: n('SELECT COUNT(DISTINCT hid) AS n ' + V + ' AND hid IS NOT NULL AND at >= ' + (now - 7 * DAY)),
    visits: n('SELECT COUNT(*) AS n ' + V + ' AND at >= ' + (now - 7 * DAY)),
    newest: n('SELECT MAX(at) AS n ' + V),
  };
}

const when = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

/* Pure: what the report says, and its exit code. s = { toml, live?, counts?, error?, now }. */
function render(s) {
  const lines = [];
  const L = (x) => lines.push(x == null ? '' : x);
  const t = s.toml;
  const err = s.error || (s.live && s.live.error ? 'the live /api/usage could not be reached (' + s.live.error + '), so "not measured" is not confirmed' : null);
  L('App opens, first-party (visit.started)');
  L('');
  L('── Is the server measuring app opens? ──');
  if (err) {
    L('  COULD NOT TELL: ' + err);
    L('  Nothing below is a count. Is `npx wrangler whoami` logged in to the Cubby account, and is the site up?');
    return { text: lines.join('\n'), code: 1 };
  }
  if (!measuring(t)) {
    const why = [];
    if (!t.bound) why.push('the usage database is not bound in wrangler.toml (USAGE_DB, ' + DB + ')');
    if (t.mode === null) why.push('USAGE_MODE is not set in wrangler.toml');
    else if (t.mode === 'off') why.push('USAGE_MODE is "off" in wrangler.toml');
    if (s.live && !s.live.off) {
      L('  THE LIVE SERVER AND wrangler.toml DISAGREE: the file says nothing is stored, but /api/usage answered '
        + s.live.status + ' ' + s.live.text + ' instead of {"mode":"off"}.');
      L('  Check what is deployed before reading any count.');
      return { text: lines.join('\n'), code: 1 };
    }
    L('  NOT MEASURED. The server keeps no app opens, so there is no count to read.');
    for (const w of why) L('    ' + w);
    L('    the live /api/usage answers {"mode":"off"}');
    L('  The phone sends visit.started (app/cubby-track.js) and nothing keeps it. Until usage is switched on,');
    L('  "Active last 7 days" in the funnel above counts families who LOGGED something, not families who opened Cubby.');
    return { text: lines.join('\n'), code: 0 };
  }
  const c = s.counts;
  if (!c) {
    L('  COULD NOT TELL: wrangler.toml says the server measures, but no counts were read.');
    return { text: lines.join('\n'), code: 1 };
  }
  const ours = t.mode === 'internal';
  if (!c.newest) L('  MEASURING (USAGE_MODE "' + t.mode + '"), BUT NO APP OPEN HAS EVER BEEN STORED. Is the phone side sending, and is the notice shown?');
  else if (s.now - c.newest > STALE_MS) L('  STALE: measuring (USAGE_MODE "' + t.mode + '"), but the newest app open stored is ' + when(c.newest) + '. Nothing has arrived for ' + Math.floor((s.now - c.newest) / DAY) + ' days.');
  else L('  Measuring (USAGE_MODE "' + t.mode + '"). Newest app open stored: ' + when(c.newest) + '.');
  if (ours) L('  "internal" stores only our own accounts (INTERNAL_UIDS): every number below is ours, not families\'.');
  L('');
  L('── ' + (ours ? 'Our own households' : 'Families (our own accounts included)') + ' who opened Cubby ──');
  L('  Last 24 hours:   ' + c.day);
  L('  Last 7 days:     ' + c.week + '  (' + c.visits + ' app opens)');
  L('  Compare: "Active last 7 days" in the funnel above counts households that LOGGED something in the same week.');
  return { text: lines.join('\n'), code: c.newest && s.now - c.newest <= STALE_MS ? 0 : 1 };
}

function selfTest() {
  let fail = 0;
  const ok = (n, c, x) => { console.log('  ' + (c ? 'ok  ' : 'FAIL') + ' ' + n + (c || x === undefined ? '' : '  ' + JSON.stringify(x).slice(0, 300))); if (!c) fail++; };
  console.log('\napp opens self-test\n');
  const NOW = Date.UTC(2026, 11, 13, 9, 0); // Sunday 13 Dec 2026 09:00 UTC, day and hour pinned
  const COMMENTED = '[vars]\nUSAGE_MODE = "off"\n# [[d1_databases]]\n# binding = "USAGE_DB"\n# database_name = "cubby-usage"\n';
  const BOUND = '[vars]\nUSAGE_MODE = "on"\n\n[[d1_databases]]\nbinding = "USAGE_DB"\ndatabase_name = "cubby-usage"\ndatabase_id = "x"\n';
  const OTHER = '[vars]\nUSAGE_MODE = "on"\n\n[[d1_databases]]\nbinding = "GAMES_DB"\ndatabase_name = "cubby-games"\n# binding = "USAGE_DB"\n';
  const MODE_COMMENTED = '[vars]\n# USAGE_MODE = "on"\n[[d1_databases]]\nbinding = "USAGE_DB"\n';

  // the parser: a commented line is not a setting, and a real one is found (each absence has its companion)
  ok('the binding as it ships today (commented out) is not bound', readToml(COMMENTED).bound === false, readToml(COMMENTED));
  ok('and the same binding uncommented is found', readToml(BOUND).bound === true, readToml(BOUND));
  ok('another database\'s binding is not USAGE_DB, even beside a commented USAGE_DB line', readToml(OTHER).bound === false, readToml(OTHER));
  const STRAY = '[vars]\nUSAGE_MODE = "on"\n# [[d1_databases]]\nbinding = "USAGE_DB"\n';
  ok('a binding line under a commented-out header is no D1 binding (it would belong to [vars])', readToml(STRAY).bound === false, readToml(STRAY));
  ok('USAGE_MODE is read: off, on', readToml(COMMENTED).mode === 'off' && readToml(BOUND).mode === 'on');
  ok('a commented USAGE_MODE is no setting', readToml(MODE_COMMENTED).mode === null, readToml(MODE_COMMENTED));
  const real = readToml(fs.readFileSync(path.join(__dirname, '..', 'wrangler.toml'), 'utf8'));
  ok('this checkout\'s wrangler.toml still has a USAGE_MODE the parser can read', ['off', 'internal', 'on'].includes(real.mode), real);

  const OFF = { status: 200, off: true, text: '{"mode":"off"}' };
  const r1 = render({ toml: readToml(COMMENTED), live: OFF, now: NOW });
  ok('today\'s state: NOT MEASURED, first, with both reasons and the live answer, exit 0',
    r1.code === 0 && /NOT MEASURED/.test(r1.text) && /usage database is not bound/.test(r1.text) && /USAGE_MODE is "off"/.test(r1.text)
    && /answers \{"mode":"off"\}/.test(r1.text), r1);
  ok('and it never prints a count while nothing is measured (a zero would read as "nobody opened the app")',
    !/Last 7 days|Last 24 hours|\d+ app opens/.test(r1.text), r1.text);
  ok('it says the funnel\'s "Active last 7 days" counts logging, not opening', /counts families who LOGGED/.test(r1.text));
  const r2 = render({ toml: { bound: true, mode: 'off' }, live: OFF, now: NOW });
  ok('bound but off: names the mode as the reason, not the binding', /USAGE_MODE is "off"/.test(r2.text) && !/not bound/.test(r2.text), r2.text);
  const r3 = render({ toml: { bound: false, mode: 'on' }, live: OFF, now: NOW });
  ok('on but unbound: names the binding as the reason, not the mode', /not bound/.test(r3.text) && !/USAGE_MODE is "off"/.test(r3.text), r3.text);
  const r4 = render({ toml: readToml(COMMENTED), live: { status: 400, off: false, text: '{"error":"bad_request"}' }, now: NOW });
  ok('the file says off but the live server is not off: flagged, no "not measured", exit 1', r4.code === 1 && /DISAGREE/.test(r4.text) && !/NOT MEASURED/.test(r4.text), r4);
  const r5 = render({ toml: readToml(COMMENTED), live: { error: 'getaddrinfo ENOTFOUND' }, now: NOW });
  ok('the live check failing is not read as "off": COULD NOT TELL, exit 1', r5.code === 1 && /COULD NOT TELL: the live/.test(r5.text) && !/NOT MEASURED/.test(r5.text), r5);

  const r6 = render({ toml: { bound: true, mode: 'on' }, counts: { day: 2, week: 5, visits: 17, newest: NOW - 3600000 }, now: NOW });
  ok('measuring: the counts, with the comparison line, exit 0', r6.code === 0 && /Last 24 hours: +2\b/.test(r6.text) && /Last 7 days: +5 +\(17 app opens\)/.test(r6.text)
    && /Compare: "Active last 7 days"/.test(r6.text) && /Families \(our own accounts included\)/.test(r6.text), r6.text);
  ok('and it says it is measuring BEFORE any number', r6.text.indexOf('Measuring') >= 0 && r6.text.indexOf('Measuring') < r6.text.indexOf('Last 24 hours'), r6.text);
  const r7 = render({ toml: { bound: true, mode: 'internal' }, counts: { day: 1, week: 1, visits: 3, newest: NOW - 3600000 }, now: NOW });
  ok('internal: says the numbers are our own, not families\'', /only our own accounts/.test(r7.text) && /Our own households/.test(r7.text) && !/Families \(/.test(r7.text), r7.text);
  const r8 = render({ toml: { bound: true, mode: 'on' }, counts: { day: 0, week: 0, visits: 0, newest: NOW - 3 * DAY }, now: NOW });
  ok('measuring, nothing for three days: STALE before the numbers, exit 1', r8.code === 1 && /STALE: .*2026-12-10 09:00 UTC.*3 days/.test(r8.text)
    && r8.text.indexOf('STALE') < r8.text.indexOf('Last 24 hours'), r8);
  const r8b = render({ toml: { bound: true, mode: 'on' }, counts: { day: 0, week: 1, visits: 1, newest: NOW - 47 * 3600000 }, now: NOW });
  ok('(and 47 hours is not stale: the line is two days)', r8b.code === 0 && !/STALE/.test(r8b.text), r8b);
  const r9 = render({ toml: { bound: true, mode: 'on' }, counts: { day: 0, week: 0, visits: 0, newest: 0 }, now: NOW });
  ok('measuring, never stored a single app open: said out loud, exit 1', r9.code === 1 && /NO APP OPEN HAS EVER BEEN STORED/.test(r9.text), r9);
  const r10 = render({ toml: { bound: true, mode: 'on' }, error: 'wrangler: not logged in', now: NOW });
  ok('D1 unreadable: COULD NOT TELL, no count, exit 1', r10.code === 1 && /COULD NOT TELL/.test(r10.text) && !/Last 7 days/.test(r10.text), r10);

  console.log('\n' + (fail ? 'APP-OPENS: FAIL' : 'APP-OPENS: PASS') + '\n');
  process.exit(fail ? 1 : 0);
}

(async () => {
  if (process.argv.includes('--self-test')) return selfTest();
  const now = Date.now();
  let toml;
  try { toml = readToml(fs.readFileSync(path.join(__dirname, '..', 'wrangler.toml'), 'utf8')); }
  catch (e) { const r = render({ toml: { bound: false, mode: null }, error: 'cannot read wrangler.toml: ' + e.message, now }); console.log(r.text); process.exit(r.code); }
  const s = { toml, now };
  if (!measuring(toml)) s.live = await probe();
  else {
    try { s.counts = counts(now); }
    catch (e) { s.error = 'could not read D1 (' + DB + ') through wrangler: ' + String(e.stderr || e.message || e).slice(0, 300); }
  }
  const r = render(s);
  console.log(r.text);
  process.exit(r.code);
})();
