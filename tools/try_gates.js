#!/usr/bin/env node
/* Run the gates a branch names, on GitHub, a few machines side by side (.github/workflows/try.yml).
 *
 *   git push origin HEAD:refs/heads/try/<name>     the tip's commit message says what to run:
 *       Gates: who-may-see-mut,precon-shared       names or parts of names, as gates.js --only takes them
 *       Set: SEEN_SLOW=6 SEEN_ONLY=END             optional: the settings a test reads (SETTINGS below)
 *   node tools/try_gates.js --plan                 what the workflow asks first: reads TRY_MESSAGE, prints the plan
 *   node tools/try_gates.js --complete=<dir> --only=<list> --of=<n> --legs=<result>   what it asks last
 *   node tools/try_gates.js --self-test
 *
 * This decides nothing about a merge: a PR's own run is the full set, and only that is required. It is for a gate
 * that would otherwise wait its turn on the Mac. The repository is public, so a branch pushed here is too.
 *
 * Every part of the list must match a gate. A misspelt one stops the plan: a run that left it out would be green.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const shard = require('./shard.js');

const MAX_LEGS = 5; // the Free plan runs about 20 jobs at once, and one PR's run takes 19
const SETTINGS = ['SEEN_SLOW', 'SEEN_ONLY', 'SEEN_TIMES', 'SEEN_COPIES', 'SAVES_SLOW', 'SAVES_ONLY'];

// { only, set } from a commit message, or { problem }.
function read(message) {
  const line = (key) => (String(message || '').split('\n').map((l) => new RegExp('^' + key + ':\\s*(.*?)\\s*$').exec(l)).filter(Boolean).pop() || [])[1];
  const only = line('Gates');
  if (!only) return { problem: 'the tip\'s commit message has no "Gates: name,name" line' };
  if (!/^[a-z0-9-]+(,[a-z0-9-]+)*$/.test(only)) return { problem: 'Gates: takes names in small letters, digits and dashes, with commas and no spaces (got "' + only + '")' };
  const set = {};
  for (const pair of (line('Set') || '').split(/\s+/).filter(Boolean)) {
    const m = /^([A-Z_]+)=([A-Za-z0-9,]+)$/.exec(pair);
    if (!m || !SETTINGS.includes(m[1])) return { problem: 'Set: takes ' + SETTINGS.join(', ') + ' (got "' + pair + '")' };
    set[m[1]] = m[2];
  }
  return { only, set };
}
// The legs for the gates found, or { problem } when a part of the list found none.
function plan(only, gates) {
  const none = only.split(',').filter((part) => !gates.some((g) => g.includes(part)));
  if (none.length) return { problem: 'no gate is called ' + none.join(' or ') };
  const of = Math.min(MAX_LEGS, gates.length);
  return { of, shards: Array.from({ length: of }, (_, i) => i + 1) };
}
const flagsFor = (only) => ['--emulator', '--mutants', '--only=' + only];
function listed(only) { const l = shard.runnerList(flagsFor(only)); return l.code === 0 ? l.names : null; }
/* Every gate of the list ran once and passed: tools/shard.js's own judgement. Its floor of 20 gates is for a tier; here a
   list of one is a real list, and an empty one is still a problem. */
const judge = (dir, only, of, legs, names) => shard.complete({ dir, of: Number(of), legs: legs || 'missing', flags: flagsFor(only), expected: names || [], min: 1 });

function selfTest() {
  let pass = 0, fail = 0;
  const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond ? '' : '  ' + JSON.stringify(extra))); };
  const G = ['precon-shared', 'who-may-see-mut', 'who-may-see-mut2'];
  let r = read('A title\n\nGates: precon-shared,who-may-see\nSet: SEEN_SLOW=6 SEEN_ONLY=END,DAY\n');
  ok('the names and the settings are read', r.only === 'precon-shared,who-may-see' && r.set.SEEN_SLOW === '6' && r.set.SEEN_ONLY === 'END,DAY', r);
  ok('no Gates line: stopped', !!read('A title').problem);
  for (const bad of ['a b', 'a;ls', '$(ls)', 'a,', 'A']) ok('a list like "' + bad + '" is refused', !!read('Gates: ' + bad).problem, read('Gates: ' + bad));
  for (const bad of ['PATH=x', 'SEEN_STORE=x', 'SEEN_SLOW=$(ls)', 'SEEN_SLOW']) ok('a setting like "' + bad + '" is refused', !!read('Gates: a\nSet: ' + bad).problem, read('Gates: a\nSet: ' + bad));
  r = plan('precon-shared,who-may-see', G);
  ok('three gates get three machines', r.of === 3 && r.shards.join() === '1,2,3', r);
  ok('never more than ' + MAX_LEGS, plan('g', Array.from({ length: 40 }, (_, i) => 'g' + i)).of === MAX_LEGS);
  r = plan('precon-shared,who-may-sea', G);
  ok('a misspelt name beside a right one is named, and nothing runs', /who-may-sea/.test(r.problem || ''), r);
  ok('and a list that finds nothing is stopped', !!plan('zz', []).problem);
  ok('the runner\'s own list is read: a gate that exists is found, one that does not is not', (listed('try-gates') || []).includes('try-gates') && (listed('no-gate-has-this-name') || ['x']).length === 0, [listed('try-gates'), listed('no-gate-has-this-name')]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'try-gates-')), two = ['precon-shared', 'who-may-see-mut'];
  const leg = (i, names, good) => fs.writeFileSync(path.join(dir, 'shard-' + i + '-of-2.json'), JSON.stringify({ shard: i + '/2', args: flagsFor('x').concat('--shard=' + i + '/2'), results: names.map((name) => ({ name, ok: good })) }));
  leg(1, [two[0]], true); leg(2, [two[1]], true);
  ok('two gates, each run once and green: complete', judge(dir, 'x', 2, 'success', two).length === 0, judge(dir, 'x', 2, 'success', two));
  ok('a leg that did not succeed: stopped', judge(dir, 'x', 2, 'failure', two).length > 0 && judge(dir, 'x', 2, '', two).length > 0);
  ok('no list, or an empty one: stopped', judge(dir, 'x', 2, 'success', null).length > 0 && judge(dir, 'x', 2, 'success', []).length > 0);
  leg(2, [two[1]], false); ok('a red gate: stopped, by name', judge(dir, 'x', 2, 'success', two).some((x) => x.startsWith(two[1])));
  leg(2, [], true); ok('a gate that ran nowhere: stopped, by name', judge(dir, 'x', 2, 'success', two).some((x) => x.startsWith(two[1])));
  fs.rmSync(dir, { recursive: true, force: true });
  const wf = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'try.yml'), 'utf8').replace(/^\s*#.*$/gm, '');
  ok('try.yml runs for try/ branches and for nothing else', /^on:\n  push:\n    branches: \['try\/\*\*'\]\n\s*\npermissions:/m.test(wf) && !/pull_request|workflow_dispatch|schedule/.test(wf));
  ok('it may only read the repository, and holds no secret', /^permissions:\n  contents: read\n/m.test(wf) && !/secrets\./.test(wf));
  ok('the message reaches a shell only as a variable', (wf.match(/head_commit\.message/g) || []).length === 1 && /TRY_MESSAGE: \$\{\{ github\.event\.head_commit\.message \}\}/.test(wf));
  ok('the last job checks that every gate ran', /^  all:\n    needs: \[plan, leg\]\n    if: always\(\)\n/m.test(wf) && /tools\/try_gates\.js --complete=/.test(wf) && /--legs=\$\{\{ needs\.leg\.result \}\}/.test(wf));
  console.log('\nTRY-GATES: ' + (fail ? 'FAIL' : 'PASS') + ' (' + pass + ' ok, ' + fail + ' failed)');
  return fail ? 1 : 0;
}

if (process.argv.includes('--self-test')) process.exitCode = selfTest();
else if (process.argv.includes('--plan')) {
  const said = read(process.env.TRY_MESSAGE);
  const names = said.problem ? null : listed(said.only);
  const p = said.problem ? said : names ? plan(said.only, names) : { problem: 'gates.js --list did not answer' };
  if (p.problem) { console.error('TRY-GATES: ' + p.problem); process.exitCode = 1; } else {
    console.log(names.join('\n') + '\n' + names.length + ' gates on ' + p.of + ' machines' + (Object.keys(said.set).length ? ', with ' + JSON.stringify(said.set) : ''));
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'only=' + said.only + '\nof=' + p.of + '\nshards=' + JSON.stringify(p.shards) + '\nset=' + Object.entries(said.set).map(([k, v]) => k + '=' + v).join(' ') + '\n');
  }
} else if (process.argv.some((a) => a.startsWith('--complete='))) {
  const val = (k) => (process.argv.find((a) => a.startsWith(k + '=')) || '').slice(k.length + 1), names = listed(val('--only'));
  const p = judge(val('--complete'), val('--only'), val('--of'), val('--legs'), names);
  for (const x of p) console.log('  FAIL ' + x);
  console.log(p.length ? 'TRY-GATES: INCOMPLETE' : 'TRY-GATES: all ' + names.length + ' ran once and passed');
  process.exitCode = p.length ? 1 : 0;
} else { console.error('node tools/try_gates.js --plan | --complete=<dir> ... | --self-test'); process.exitCode = 2; }
