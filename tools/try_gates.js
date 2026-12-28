#!/usr/bin/env node
/* Run the gates a branch names, on GitHub, a few machines side by side (.github/workflows/try.yml).
 *
 *   git push origin HEAD:refs/heads/try/<name>     the tip's commit message says what to run:
 *       Gates: who-may-see-mut,precon-shared       names or parts of names, as gates.js --only takes them
 *       Set: SEEN_SLOW=6 SEEN_ONLY=END             optional: the settings a test reads (SETTINGS below)
 *   node tools/try_gates.js --plan                 what the workflow asks first: reads TRY_MESSAGE, prints the plan
 *   node tools/try_gates.js --self-test
 *
 * This decides nothing about a merge: a PR's own run is the full set, and only that is required. It is for a gate
 * that would otherwise wait its turn on the Mac. The repository is public, so a branch pushed here is too.
 *
 * Every part of the list must match a gate. A misspelt one stops the plan: a run that left it out would be green.
 */
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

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
function listed(only) {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'gates.js'), '--emulator', '--mutants', '--only=' + only, '--list'], { encoding: 'utf8' });
  const end = /# end of list: (\d+) gates/.exec(r.stdout || ''), names = (r.stdout || '').split('\n').map((l) => l.trim()).filter((l) => l && l[0] !== '#');
  return r.status === 0 && end && Number(end[1]) === names.length ? names : null;
}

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
  const wf = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'try.yml'), 'utf8').replace(/^\s*#.*$/gm, '');
  ok('try.yml runs for try/ branches and for nothing else', /^on:\n  push:\n    branches: \['try\/\*\*'\]\n\s*\npermissions:/m.test(wf) && !/pull_request|workflow_dispatch|schedule/.test(wf));
  ok('it may only read the repository, and holds no secret', /^permissions:\n  contents: read\n/m.test(wf) && !/secrets\./.test(wf));
  ok('the message reaches a shell only as a variable', (wf.match(/head_commit\.message/g) || []).length === 1 && /TRY_MESSAGE: \$\{\{ github\.event\.head_commit\.message \}\}/.test(wf));
  ok('the last job checks that every gate ran', /^  all:\n    needs: \[plan, leg\]\n    if: always\(\)\n/m.test(wf) && /tools\/shard\.js --complete=/.test(wf) && /--legs=\$\{\{ needs\.leg\.result \}\}/.test(wf));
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
} else { console.error('node tools/try_gates.js --plan | --self-test'); process.exitCode = 2; }
