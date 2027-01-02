#!/usr/bin/env node
/* Daily watch: once a day, is Cubby up, can people sign in, and are the numbers still being written?
 *
 *   node tools/daily_watch.js                   run the four checks, log one line, notify on a change
 *   node tools/daily_watch.js --self-test       offline: every verdict from fixtures
 *   node tools/daily_watch.js --install         write and load the daily launchd job (ops clone)
 *   node tools/daily_watch.js --install --check lint the job and check the ops clone; changes nothing
 *
 * WHY. The daily numbers failed every day for a month (21 Nov to 21 Dec 2026) and nobody was told: the
 * Monday email comes from the same Worker, so it cannot report its own silence. This runs somewhere else.
 *
 *   app       https://little-cubby.com/app/ answers, and serves the version this checkout has
 *   sign-in   GET /api/canary (the Worker's own sign-in canary; a stale record is a failure there)
 *   reminders GET /api/health says the reminder job is healthy (tools/reminder_watch.js, hourly on GitHub too)
 *   numbers   tools/funnel_report.js --check: seven daily snapshots, reads under the cap, test homes excluded
 *
 * Notifies only when the set of problems CHANGES, so a known one does not nag every morning. Everything is
 * in ~/cubby-reports/daily-watch.log (CUBBY_REPORTS overrides), never in the repo, which is public.
 * Exit codes: 0 all well; 3 something needs a person; 1 the watch itself failed (and it notifies).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const reminders = require('./reminder_watch.js');

const ROOT = path.resolve(__dirname, '..');
const LABEL = 'com.cubby.daily-watch';
const SITE = 'https://little-cubby.com';
const versionOf = (text) => (String(text || '').match(/const CACHE = '(little-log-v\d+)'/) || [])[1] || '';

// ---------- verdicts: plain functions of what was seen, so the self-test can stage each one ----------

function appVerdict(page, liveSw, ours) {
  if (page !== 200) return ['the app did not open (' + page + ')'];
  const live = versionOf(liveSw);
  if (!live) return ['the live app has no version'];
  return live === ours ? [] : ['the live app is ' + live + ', main is ' + ours];
}
function canaryVerdict(status, body) {
  let b = null;
  try { b = JSON.parse(body); } catch (e) { /* not JSON: unreadable, below */ }
  return status === 200 && b && b.ok === true ? [] : ['sign-in check failing (' + status + (b && b.code ? ' ' + b.code : '') + ')'];
}
// funnel_report --check: 0 fine, 2 a hold with its reasons on the "HOLD | a / b" line, anything else unreadable.
function numbersVerdict(code, out) {
  if (code === 0) return [];
  const m = code === 2 && String(out).match(/^HOLD \| (.+)$/m);
  return m ? m[1].split(' / ').map((x) => 'numbers: ' + x) : ['the daily numbers could not be read'];
}
// A failed day stays in the seven-day window for a week: the same day is not news twice.
const isNews = (now, before) => now.some((p) => !before.includes(p)) || (!now.length && before.length > 0);

// ---------- the run ----------

const reportsDir = () => process.env.CUBBY_REPORTS || path.join(os.homedir(), 'cubby-reports');
function notify(title, msg) {
  try {
    execFileSync('/usr/bin/osascript', ['-e', 'display notification ' + JSON.stringify(msg) + ' with title ' + JSON.stringify(title)], { stdio: 'ignore' });
  } catch (e) { /* no notification centre: the exit code and the log still say it */ }
}
async function get(url) {
  try {
    const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    return { status: r.status, text: await r.text() };
  } catch (e) { return { status: 0, text: '' }; }
}
const bust = () => '?cb=' + Date.now();
async function checkApp() {
  const ours = versionOf(fs.readFileSync(path.join(ROOT, 'app', 'sw.js'), 'utf8'));
  const page = await get(SITE + '/app/' + bust());
  return appVerdict(page.status, (await get(SITE + '/app/sw.js' + bust())).text, ours);
}
async function checkCanary() { const r = await get(SITE + '/api/canary'); return canaryVerdict(r.status, r.text); }

async function run() {
  // Once more after five minutes before saying the app, sign-in or the reminder job is down: a deploy or a dropped wifi is not news.
  const patient = async (check) => {
    const first = await check();
    if (!first.length) return first;
    await new Promise((r) => setTimeout(r, 300000));
    return check();
  };
  const [app, canary, remind] = await Promise.all([patient(checkApp), patient(checkCanary), patient(() => reminders.ask(SITE))]);
  const n = spawnSync('node', [path.join(ROOT, 'tools', 'funnel_report.js'), '--check'], { cwd: ROOT, encoding: 'utf8', timeout: 180000 });
  const problems = [...app, ...canary, ...remind, ...numbersVerdict(n.status, n.stdout)];
  const dir = reportsDir();
  fs.mkdirSync(dir, { recursive: true });
  const stateFile = path.join(dir, 'daily-watch.json');
  let before = [];
  try { before = JSON.parse(fs.readFileSync(stateFile, 'utf8')).problems || []; } catch (e) { /* first run */ }
  fs.writeFileSync(stateFile, JSON.stringify({ at: new Date().toISOString(), problems }) + '\n');
  const line = problems.length ? problems.join('; ') : 'all well';
  console.log(new Date().toISOString() + ' ' + line);
  if (isNews(problems, before)) notify(problems.length ? 'Cubby needs a look' : 'Cubby is well again', line.slice(0, 180));
  return problems.length ? 3 : 0;
}

// ---------- launchd ----------

function install(checkOnly) {
  const home = os.homedir();
  const clone = path.join(home, 'cubby-ops', 'little-log-pwa');
  const dest = path.join(home, 'Library', 'LaunchAgents', LABEL + '.plist');
  const tpl = fs.readFileSync(path.join(ROOT, 'tools', 'launchd', LABEL + '.plist'), 'utf8').replace(/__HOME__/g, home);
  const tmp = path.join(os.tmpdir(), LABEL + '.' + process.pid + '.plist');
  fs.writeFileSync(tmp, tpl);
  execFileSync('plutil', ['-lint', tmp], { stdio: 'inherit' });
  const missing = !fs.existsSync(path.join(clone, '.git'));
  if (missing) console.log('no ops clone at ' + clone);
  if (checkOnly || missing) { console.log((missing ? 'NOT INSTALLED. ' : 'CHECK ONLY. ') + 'The job goes to ' + dest); fs.unlinkSync(tmp); return missing ? 1 : 0; }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.mkdirSync(path.join(home, 'cubby-reports'), { recursive: true });
  fs.copyFileSync(tmp, dest); fs.unlinkSync(tmp);
  const uid = String(process.getuid());
  try { execFileSync('launchctl', ['bootout', 'gui/' + uid + '/' + LABEL], { stdio: 'ignore' }); } catch (e) { /* not loaded yet */ }
  execFileSync('launchctl', ['bootstrap', 'gui/' + uid, dest], { stdio: 'inherit' });
  console.log('installed: ' + dest);
  return 0;
}

// ---------- self-test ----------

function selfTest() {
  let pass = 0, fail = 0;
  const same = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log('  FAIL ' + name + ': ' + JSON.stringify(got)); } };
  const sw = (v) => "const CACHE = 'little-log-v" + v + "';";
  same('the same version is well', appVerdict(200, sw(507), 'little-log-v507'), []);
  same('an older live version is said', appVerdict(200, sw(506), 'little-log-v507'), ['the live app is little-log-v506, main is little-log-v507']);
  same('an app that does not open is said', appVerdict(503, sw(507), 'little-log-v507'), ['the app did not open (503)']);
  same('no network is a failure, never well', appVerdict(0, '', 'little-log-v507'), ['the app did not open (0)']);
  same('a page with no version is said', appVerdict(200, '<html>', 'little-log-v507'), ['the live app has no version']);
  same('a good canary is well', canaryVerdict(200, '{"ok":true,"ageSeconds":313}'), []);
  same('a failing canary is said', canaryVerdict(503, '{"ok":false,"code":"stale"}'), ['sign-in check failing (503 stale)']);
  same('ok:false inside a 200 is said', canaryVerdict(200, '{"ok":false}'), ['sign-in check failing (200)']);
  same('an unreadable canary is said', canaryVerdict(200, '<html>'), ['sign-in check failing (200)']);
  same('a healthy reminder job is well', reminders.healthVerdict(200, '{"ok":true,"cron":{"ageMin":2},"cronHealthy":true}'), []);
  same('an unhealthy one is said', reminders.healthVerdict(200, '{"ok":true,"cron":{"ageMin":90},"cronHealthy":false,"cronFresh":false}'), ['reminder check: no run in the last hour']);
  same('and the run counts it', /patient\(\(\) => reminders\.ask\(SITE\)\)/.test(run.toString()) && /\.\.\.remind,/.test(run.toString()), true);
  same('numbers well', numbersVerdict(0, 'Snapshot checks passed'), []);
  same('each hold reason is its own problem', numbersVerdict(2, 'HOLD | 2026-12-21 failed / Internal exclusions unset\n'), ['numbers: 2026-12-21 failed', 'numbers: Internal exclusions unset']);
  same('numbers that cannot be read are said', numbersVerdict(1, ''), ['the daily numbers could not be read']);
  same('a killed report is said', numbersVerdict(null, ''), ['the daily numbers could not be read']);
  same('a new problem is news', isNews(['a', 'b'], ['a']), true);
  same('the same problem is not', isNews(['a'], ['a']), false);
  same('one of two going away is not', isNews(['a'], ['a', 'b']), false);
  same('all well again is news', isNews([], ['a']), true);
  same('still well is not', isNews([], []), false);
  same('this checkout has a version', /^little-log-v\d+$/.test(versionOf(fs.readFileSync(path.join(ROOT, 'app', 'sw.js'), 'utf8'))), true);
  same('the job template is this job', fs.readFileSync(path.join(ROOT, 'tools', 'launchd', LABEL + '.plist'), 'utf8').includes('tools/daily_watch.js'), true);
  console.log('DAILY-WATCH: ' + (fail ? 'FAIL' : 'PASS') + ' (' + pass + ' passed, ' + fail + ' failed)');
  return fail ? 1 : 0;
}

(async () => {
  const args = process.argv.slice(2);
  try {
    if (args.includes('--self-test')) process.exit(selfTest());
    if (args.includes('--install')) process.exit(install(args.includes('--check')));
    process.exit(await run());
  } catch (e) {
    console.error('daily watch failed: ' + (e && e.message));
    if (!args.length) notify('Cubby daily watch did not run', String(e && e.message).slice(0, 180));
    process.exit(1);
  }
})();
