#!/usr/bin/env node
/* Is the reminder job on the server running and delivering? Asked every hour from outside it.
 *
 *   node tools/reminder_watch.js               ask once more if the first answer is bad, print, exit 0 or 3
 *   node tools/reminder_watch.js --issue       the same, and keep one GitHub issue in step (reminder-watch.yml)
 *   node tools/reminder_watch.js --self-test   offline: every verdict, and the issue work against a stand-in gh
 *
 * WHY. /api/health has said since July 2026 whether the reminder job is healthy, and nobody asked it: the job
 * once failed on every run for weeks. A server cannot report its own silence, so this runs on GitHub. The mail GitHub
 * sends the owner about an assigned issue is the alarm.
 *
 * QUIET ON PURPOSE. The job runs every 15 minutes, and one bad run mends itself on the next. So a bad answer is asked
 * again 16 minutes later, past the next run. While the issue is open nothing more is said and the run is green; it
 * is closed when the answer is good again. The run is red once, when the issue is opened, and when GitHub refuses.
 * The repo is public: the issue says that a check failed and which kind, and nothing about anybody's reminders.
 */
'use strict';
const { execFileSync } = require('child_process');
const SITE = 'https://little-cubby.com';
const LABEL = 'reminder-watch';
const AGAIN_MS = 16 * 60000;

// [] is well. No answer, an unreadable one and "not known" are never well.
function healthVerdict(status, body) {
  let b = null;
  try { b = JSON.parse(body); } catch (e) { /* unreadable, below */ }
  if (status !== 200 || !b || typeof b !== 'object') return ['reminder check: no usable answer (' + status + ')'];
  if (b.cronHealthy === true) return [];
  const why = !b.cron ? 'no run on record' : b.cronFresh === false ? 'no run in the last hour' : b.cronDelivering === false ? 'the last run delivered nothing' : 'the last run had an error';
  return ['reminder check: ' + why];
}
async function ask(base = SITE) {
  try {
    const r = await fetch(base + '/api/health?cb=' + Date.now(), { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    return healthVerdict(r.status, await r.text());
  } catch (e) { return healthVerdict(0, ''); }
}

const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const openIssue = () => gh('issue', 'list', '--label', LABEL, '--state', 'open', '--limit', '1', '--json', 'number', '--jq', '.[0].number // empty');

async function run({ issue = false, look = ask, wait = AGAIN_MS } = {}) {
  let problems = await look();
  const open = issue ? openIssue() : '';
  if (problems.length && !open) {
    console.log(problems.join('; ') + '. Asking again in ' + Math.round(wait / 60000) + ' minutes.');
    await new Promise((r) => setTimeout(r, wait));
    problems = await look();
  }
  console.log(new Date().toISOString() + ' ' + (problems.join('; ') || 'reminder check: well'));
  if (!issue) return problems.length ? 3 : 0;
  if (problems.length && open) { console.log('issue ' + open + ' is already open'); return 0; }
  if (problems.length) {
    try { gh('label', 'create', LABEL, '--color', 'D93F0B', '--description', 'The hourly server check did not pass'); } catch (e) { /* it exists */ }
    const args = ['issue', 'create', '--title', 'The hourly server check did not pass', '--label', LABEL,
      '--body', problems.map((p) => '- ' + p).join('\n') + '\n\nAsked twice, 16 minutes apart. This issue closes itself when the check passes again.\nWhat to do: OPERATIONS.md, "If the reminder check fails".\n' + (process.env.RUN_URL ? 'Run: ' + process.env.RUN_URL + '\n' : '')];
    // Unassigned is better than unsaid.
    try { gh(...args, '--assignee', process.env.OWNER || '@me'); } catch (e) { gh(...args); }
    return 3;
  }
  if (open) { gh('issue', 'close', open, '--comment', 'The check passes again.'); console.log('issue ' + open + ' closed'); }
  return 0;
}

async function selfTest() {
  const fs = require('fs'), os = require('os'), path = require('path');
  let pass = 0, fail = 0;
  const same = (n, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ': ' + JSON.stringify(got)); } };
  const ans = (o) => JSON.stringify({ ok: true, cron: { ageMin: 2 }, cronHealthy: true, cronFresh: true, cronDelivering: true, ...o });
  same('a healthy answer is well', healthVerdict(200, ans()), []);
  same('a stopped job is said', healthVerdict(200, ans({ cronHealthy: false, cronFresh: false })), ['reminder check: no run in the last hour']);
  same('a run that delivered nothing is said', healthVerdict(200, ans({ cronHealthy: false, cronDelivering: false })), ['reminder check: the last run delivered nothing']);
  same('a run with an error is said', healthVerdict(200, ans({ cronHealthy: false })), ['reminder check: the last run had an error']);
  same('not known is not well', healthVerdict(200, ans({ cron: null, cronHealthy: null, cronFresh: null })), ['reminder check: no run on record']);
  same('ok:true without cronHealthy is not well', healthVerdict(200, '{"ok":true}').length, 1);
  same('no answer is not well', healthVerdict(0, ''), ['reminder check: no usable answer (0)']);
  same('a page instead of the answer is not well', healthVerdict(200, '<html>'), ['reminder check: no usable answer (200)']);
  same('null is not well', healthVerdict(200, 'null').length, 1);
  same('an error status is not well, whatever it says', healthVerdict(503, ans()).length, 1);

  // The names this reads are the names the Worker writes: a renamed field would read as down for ever.
  const w = fs.readFileSync(path.join(__dirname, '..', 'worker.js'), 'utf8');
  same('the Worker still answers with these fields', /return json\(\{ ok: true, time: now, cron: cron && \{ ageMin: cron\.ageMin \}, cronHealthy, cronFresh, cronDelivering \}\)/.test(w), true);

  // The issue work, through a stand-in gh that keeps the open issue in a file and writes down what it was asked.
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-reminder-watch-')), was = process.env.PATH;
  fs.writeFileSync(path.join(T, 'gh'), '#!/bin/sh\necho "$@" >> "$T/log"\ncase "$1 $2" in\n"issue list") cat "$T/open" 2>/dev/null;;\n"issue create") case "$*" in *--assignee*) [ -f "$T/noassign" ] && exit 1;; esac; echo 7 > "$T/open";;\n"issue close") rm -f "$T/open";;\n"label create") exit 1;;\nesac\nexit 0\n', { mode: 0o755 });
  process.env.PATH = T + path.delimiter + was; process.env.T = T;
  const log = () => { let s = ''; try { s = fs.readFileSync(path.join(T, 'log'), 'utf8'); } catch (e) {} fs.rmSync(path.join(T, 'log'), { force: true }); return s; };
  const count = (s, re) => (s.match(re) || []).length;
  const say = console.log;
  const go = async (...answers) => { let n = 0; console.log = () => {}; try { const code = await run({ issue: true, wait: 1, look: async () => answers[Math.min(n++, answers.length - 1)] }); return { code, asked: n, log: log() }; } finally { console.log = say; } };
  try {
    let r = await go([]);
    same('well: asked once, nothing opened or closed, green', [r.code, r.asked, count(r.log, /issue (create|close)/g)], [0, 1, 0]);
    r = await go(['x'], []);
    same('one bad answer that mends itself: asked twice, nothing opened, green', [r.code, r.asked, count(r.log, /issue create/g)], [0, 2, 0]);
    r = await go(['reminder check: no run in the last hour']);
    same('bad twice: one issue, assigned, naming the reason, red', [r.code, r.asked, count(r.log, /issue create/g), /--assignee/.test(r.log), /no run in the last hour/.test(r.log)], [3, 2, 1, true, true]);
    r = await go(['x']);
    same('still bad next hour: no second issue, no second wait, green', [r.code, r.asked, count(r.log, /issue (create|close|comment)/g)], [0, 1, 0]);
    r = await go([]);
    same('well again: the issue is closed', [r.code, count(r.log, /issue close 7/g), fs.existsSync(path.join(T, 'open'))], [0, 1, false]);
    fs.writeFileSync(path.join(T, 'noassign'), '');
    r = await go(['x']);
    same('an owner GitHub cannot assign still gets an issue', [r.code, count(r.log, /issue create/g), fs.existsSync(path.join(T, 'open'))], [3, 2, true]);
  } finally { console.log = say; process.env.PATH = was; fs.rmSync(T, { recursive: true, force: true }); }

  const y = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'reminder-watch.yml'), 'utf8');
  same('the workflow runs it every hour, with the issue', [/cron: '\d+ \* \* \* \*'/.test(y), /run: node tools\/reminder_watch\.js --issue\s*$/m.test(y), /issues: write/.test(y), /timeout-minutes: 25\b/.test(y)], [true, true, true, true]);
  console.log('REMINDER-WATCH: ' + (fail ? 'FAIL' : 'PASS') + ' (' + pass + ' passed, ' + fail + ' failed)');
  return fail ? 1 : 0;
}

if (require.main === module) {
  const a = process.argv.slice(2);
  (a.includes('--self-test') ? selfTest() : run({ issue: a.includes('--issue') })).then((c) => process.exit(c), (e) => { console.error('reminder watch failed: ' + (e && e.message)); process.exit(1); });
}
module.exports = { healthVerdict, ask };
