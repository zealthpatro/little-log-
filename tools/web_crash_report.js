#!/usr/bin/env node
/* Is the app crashing for families? The web crash reports, read from D1.
 *
 *   node tools/web_crash_report.js               the last 24 hours: top signatures, and a spike flag per build
 *   node tools/web_crash_report.js --json        the same summary as JSON
 *   node tools/web_crash_report.js --self-test   render synthetic rows (a spike, a steady week, an empty table,
 *                                                the day's cap reached) and require each verdict; no credentials
 *
 * The reports are written by worker.js recordWebError (POST /api/err, from app/crash.js) into cubby-games.
 * The numbers come from workers/crash/core.mjs summarize(), which the admin's Crashes section also uses, so
 * the laptop and the dashboard cannot disagree. It reads D1 through `npx wrangler d1 execute --remote`, with
 * the Cloudflare login already on this machine. Read only: three SELECTs, never a write. What it reads holds
 * no id of any family: every string was scrubbed on the phone and again by the Worker before it was stored.
 *
 * THE SPIKE FLAG. The newest build's reports an hour over its first 24 hours against the newest earlier
 * build's. Flagged at more than 3 times, from 5 reports up. Cubby counts no page loads, so this is reports an
 * hour, not per visit: it says look, not roll back. A new signature (first seen in the last 24 hours) is
 * marked NEW, because a new crash after a deploy is the release's to answer for.
 */
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const ARGS = process.argv.slice(2);
const DB = 'cubby-games';
const core = () => import(pathToFileURL(path.join(ROOT, 'workers', 'crash', 'core.mjs')).href);

function d1(sql) {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', DB, '--remote', '--json', '--command', sql],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const j = JSON.parse(out.slice(out.indexOf('[')));
  return (j[0] && j[0].results) || [];
}

const ago = (ms, now) => {
  const m = Math.round((now - ms) / 60000);
  return m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago';
};

/* Every value printed goes through this: no control or format character reaches the terminal (an ESC could
   retitle, clear or rewrite it, an OSC 8 plant a link, a bidi override reorder a line). summarize() already
   strips what D1 holds; this does not take that on trust. */
const plain = (v) => String(v == null ? '' : v).replace(/[\p{Cc}\p{Cf}]/gu, '');

/* rows/sigs/totals as D1 returns them. Returns the text the founder reads. */
function render(s, totals, cap, now) {
  const lines = [];
  const L = (x) => lines.push(x == null ? '' : x);
  L('\nCubby web crashes, the last 24 hours (from ' + s.from + ':00 UTC)\n');
  const today = new Date(now).toISOString().slice(0, 10);
  const t = (totals || []).find((r) => r.day === today);
  if (t && Number(t.n) >= cap) L('  CAP REACHED: ' + t.n + ' reports stored today, the ceiling (ERR_DAILY_CAP ' + cap + '). Later reports today were dropped, so the real number is higher.\n');
  L('── Builds ──');
  L('  ' + (s.spike ? 'SPIKE  ' : 'ok     ') + plain(s.why));
  if (!s.top.length) {
    L('\n  No crash reported in the last 24 hours.');
    return lines.join('\n');
  }
  L('\n── Top signatures: ' + s.total + ' report' + (s.total === 1 ? '' : 's') + ' in ' + s.top.length + ' signature' + (s.top.length === 1 ? '' : 's') + ' ──');
  s.top.slice(0, 15).forEach((x, i) => {
    const plat = Object.keys(x.platforms).map((p) => plain(p) + ' ' + Number(x.platforms[p])).join(', ');
    L('  ' + String(i + 1).padStart(2) + '. ' + String(Number(x.n)).padStart(4) + '  ' + (x.isNew ? 'NEW ' : '    ') + plain(x.kind).padEnd(9) + ' ' + plain(x.name) + ': ' + plain(x.message));
    L('            at ' + (plain(x.file) || '?') + ':' + Number(x.line) + ':' + Number(x.col) + (x.route ? '  on ' + plain(x.route) : '') + '   ' + plat + '   builds ' + x.builds.map(plain).join(' ')
      + '   last ' + ago(x.last_at, now) + '   sig ' + plain(x.sig));
  });
  return lines.join('\n');
}

async function selfTest() {
  const C = await core();
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(x).slice(0, 600) : '')); } };
  const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);   // Saturday 28 November 2026, 12:00 UTC (day and hour pinned)
  const H = 3600000;
  const row = (sig, at, build, n, platform) => ({ sig, hour: C.hourKey(at), build, platform: platform || 'web', n, first_at: at, last_at: at });
  const sig = (s, kind, name, message, first) => ({ sig: s, kind, name, message, file: '/app/index.html', line: 10, col: 2, route: 'home', first_build: 'v381', first_at: first, last_at: NOW });

  console.log('\nweb-crash-report: the verdicts the founder reads\n');
  // A: v381 had 24 reports over its first day (1/h); v382 came out 4 hours ago and has 20 (5/h): a spike.
  let rows = [];
  for (let h = 0; h < 24; h++) rows.push(row('aaaa', NOW - 72 * H + h * H, 'v381', 1));
  for (let h = 0; h < 4; h++) rows.push(row('bbbb', NOW - 4 * H + h * H + 60000, 'v382', 5, h % 2 ? 'ios' : 'web'));
  let s = C.summarize(rows, [sig('aaaa', 'error', 'TypeError', 'x is undefined', NOW - 72 * H), sig('bbbb', 'rejection', 'FirebaseError', 'Missing or insufficient permissions.', NOW - 4 * H)], NOW);
  let out = render(s, [], 1000, NOW);
  ok('five times the earlier build\'s rate is a SPIKE', s.spike && /^ {2}SPIKE {2}v382 5\.00\/h over 4 h vs v381 1\.00\/h/m.test(out), out);
  ok('the new signature is marked NEW and leads the list', /^ {3}1\. {3}20 {2}NEW rejection FirebaseError: Missing/m.test(out), out);
  ok('its platforms are split (ios 10, web 10)', /ios 10, web 10/.test(out), out);
  ok('the old one, last seen 2 days ago, is not in the last 24 hours', !/x is undefined/.test(out), out);

  // B: the same, but v382 reports at the earlier rate: no spike.
  rows = [];
  for (let h = 0; h < 24; h++) rows.push(row('aaaa', NOW - 72 * H + h * H, 'v381', 1));
  for (let h = 0; h < 4; h++) rows.push(row('aaaa', NOW - 4 * H + h * H + 60000, 'v382', 2));
  s = C.summarize(rows, [sig('aaaa', 'error', 'TypeError', 'x is undefined', NOW - 72 * H)], NOW);
  out = render(s, [], 1000, NOW);
  ok('twice the earlier rate is not a spike', !s.spike && /^ {2}ok {5}v382 2\.00\/h/m.test(out), out);
  ok('and a signature first seen days ago is not NEW', !/NEW/.test(out), out);

  // C: four reports at a high rate are too few to call.
  rows = [row('aaaa', NOW - 72 * H, 'v381', 1), row('cccc', NOW - 1 * H, 'v382', 4)];
  s = C.summarize(rows, [], NOW);
  ok('four reports are too few to call a spike', !s.spike && /too few to call/.test(s.why), s.why);

  // D: nothing at all, and the first build ever to report.
  s = C.summarize([], [], NOW);
  out = render(s, [], 1000, NOW);
  ok('an empty table says so, and is no spike', !s.spike && /No crash reported in the last 24 hours/.test(out) && /no reports from any build yet/.test(out), out);
  s = C.summarize([row('dddd', NOW - H, 'v382', 9)], [], NOW);
  ok('one build alone has nothing to compare with, and says so', !s.spike && /no earlier build to compare v382/.test(s.why), s.why);

  // E: the day's ceiling reached is said first, because every number under it is then too low.
  out = render(C.summarize([row('aaaa', NOW - H, 'v382', 3)], [], NOW), [{ day: '2026-11-28', n: 1000 }], 1000, NOW);
  ok('the day\'s cap reached is reported', /CAP REACHED: 1000 reports stored today/.test(out), out);
  out = render(C.summarize([row('aaaa', NOW - H, 'v382', 3)], [], NOW), [{ day: '2026-11-27', n: 1000 }], 1000, NOW);
  ok('(companion) yesterday\'s cap is not today\'s', !/CAP REACHED/.test(out), out);

  // F: build numbers sort as numbers, not text (v99 is older than v100).
  rows = [];
  for (let h = 0; h < 24; h++) rows.push(row('aaaa', NOW - 72 * H + h * H, 'v99', 1));
  for (let h = 0; h < 4; h++) rows.push(row('aaaa', NOW - 4 * H + h * H, 'v100', 6));
  s = C.summarize(rows, [], NOW);
  ok('v100 is newer than v99', s.newest && s.newest.build === 'v100' && s.previous.build === 'v99' && s.spike, JSON.stringify([s.newest, s.previous]));

  // G: v0 is "build unknown" (a first visit, or a claim above the deployed build the Worker would not take).
  // It is never a build to compare with, however many reports it holds.
  rows = [];
  for (let h = 0; h < 24; h++) rows.push(row('aaaa', NOW - 240 * H + h * H, 'v0', 40));
  for (let h = 0; h < 24; h++) rows.push(row('aaaa', NOW - 72 * H + h * H, 'v388', 1));
  for (let h = 0; h < 4; h++) rows.push(row('bbbb', NOW - 3 * H + h * H, 'v389', 10));
  s = C.summarize(rows, [], NOW);
  ok('v0 rows never stand in for a build: v389 is compared with v388 and is a SPIKE', s.spike && s.newest.build === 'v389' && s.previous.build === 'v388', s.why);
  s = C.summarize([row('aaaa', NOW - 72 * H, 'v0', 50), row('bbbb', NOW - 2 * H, 'v389', 30)], [], NOW);
  ok('(companion) against v0 alone there is nothing to compare with', !s.spike && /no earlier build to compare v389/.test(s.why), s.why);

  // H: what reaches the founder's terminal carries no escape (retitle, clear, cursor up, an OSC 8 link) or bidi override.
  const evil = 'boom \x1b]0;owned\x07\x1b[2J\x1b[1A ok ‮desrever‬ \x1b]8;;https://x\x07link\x1b]8;;\x07';
  out = render({ from: '2026-11-27T13', total: 1, spike: false, why: 'v1\x1b[2J', top: [{ sig: 's\x07', n: 1, kind: 'error\x1b[1A', name: 'TypeError', message: evil, file: '/app/‮', line: 1, col: 1,
    route: 'home\x1b', builds: ['v1\x9b'], platforms: { web: 1 }, isNew: false, last_at: NOW }] }, [], 1000, NOW);
  ok('the CLI prints no control or format character but its own newlines', /boom \]0;owned\[2J\[1A ok desrever/.test(out) && !/[\p{Cf}]|[\x00-\x09\x0b-\x1f\x7f-\x9f]/u.test(out), JSON.stringify(out));
  console.log('\n' + pass + ' passed, ' + fail + ' failed\nWEB-CRASH-REPORT: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
}

async function main() {
  if (ARGS.includes('--self-test')) return selfTest();
  const C = await core();
  const now = Date.now();
  const since = now - 14 * 86400000;
  let rows, sigs, totals;
  try {
    rows = d1("SELECT sig, hour, build, platform, n, first_at, last_at FROM web_errors WHERE hour >= '" + C.hourKey(since) + "'");
    sigs = d1('SELECT sig, kind, name, message, file, line, col, route, first_build, n, first_at, last_at FROM web_error_sigs WHERE last_at >= ' + Math.floor(now - 86400000));
    totals = d1('SELECT day, n FROM web_errors_total ORDER BY day DESC LIMIT 2');
  } catch (e) {
    const msg = String((e && e.stderr) || (e && e.message) || e);
    if (/no such table/.test(msg)) { console.log('\nNo crash report has ever been stored: the tables are created by the first one. Has the Worker with /api/err deployed?'); return; }
    throw e;
  }
  const s = C.summarize(rows, sigs, now);
  if (ARGS.includes('--json')) { console.log(JSON.stringify(s, null, 2)); return; }
  console.log(render(s, totals, Number(process.env.ERR_DAILY_CAP) || C.LIMITS.DAILY_CAP, now));
}

if (require.main === module) main().catch((e) => { console.error(e && e.message ? e.message : e); process.exit(1); });
module.exports = { render };
