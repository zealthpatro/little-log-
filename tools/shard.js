#!/usr/bin/env node
/* Split the gates across CI machines, and prove afterwards that every gate ran on one of them.
 *
 *   used by tools/gates.js --shard=i/N (and --list)
 *   node tools/shard.js --complete=<dir> --of=N --legs=<result> -- <gates.js flags>
 *                       CI's tree-complete and emulator jobs (`emulator`, a required check, is this and
 *                       nothing else): every shard's results file is there, every gate passed, and the union
 *                       of what the shards ran is exactly `gates.js --list <the same flags>`, each gate once.
 *                       --legs is needs.<matrix>.result.
 *   node tools/shard.js --times-from=<file>[,<file>...]
 *                       rebuild tools/gate-times.json from timing lines ("452.6 admin-ui", a full run's
 *                       ~/cubby-work/suite-times.txt), --record-times files, or the runner's own output (a CI
 *                       run's log as `gh run view --log` prints it); a later file wins per gate, except that
 *                       between runner logs a gate keeps its longest time (buildTimes)
 *   node tools/shard.js --self-test
 *
 * WHY (test-speed plan items 5-7, 28 Nov 2026). The tree tier is 104 min run one gate at a time; split 8
 * ways on 8 machines it is the slowest shard, about 13-20 min. The hazard of a split is a gate that falls out
 * of every shard: the run is green because the gate never ran. So the split is a pure function of the gate
 * names and tools/gate-times.json (no clock, no randomness, no input order), every leg computes the same
 * one, and the aggregator checks the union against the runner's own list instead of trusting the legs.
 *
 * HOW. Longest first: the names are sorted by recorded seconds, slowest first, ties by name, and each goes
 * to the bin that holds the fewest seconds so far (the lowest-numbered bin on a tie). A gate with no
 * recorded time counts as UNKNOWN_S. Shard i of N (1-based) is bin i-1, in the order the list gave the
 * gates, so a gate that must follow another (usage-tracker-emu after rules) still does within its shard.
 */
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TIMES = path.join(__dirname, 'gate-times.json');
const UNKNOWN_S = 60;

/* The partition. One function holding all three, so the self-test can rebuild it from its own source with
   one line changed and require the properties to go red. */
function impl(UNKNOWN) {
  /* "i/N", 1 <= i <= N, both whole numbers. Anything else throws: a bad shard must never mean "ran
     nothing, passed". */
  function parseShard(spec) {
    const m = /^(\d+)\/(\d+)$/.exec(String(spec));
    if (!m) throw new Error('--shard wants i/N, e.g. --shard=3/8 (got "' + spec + '")');
    const i = Number(m[1]), n = Number(m[2]);
    if (n < 1 || i < 1 || i > n) throw new Error('--shard=' + spec + ': i must be 1..N and N at least 1');
    return { i, n };
  }
  function bins(names, n, times) {
    const t = (x) => (times && Object.prototype.hasOwnProperty.call(times, x) ? Number(times[x]) : UNKNOWN);
    const order = [...new Set(names)].sort((a, b) => t(b) - t(a) || (a < b ? -1 : a > b ? 1 : 0));
    const load = new Array(n).fill(0), out = Array.from({ length: n }, () => []);
    for (const name of order) {
      let best = 0;
      for (let bin = 1; bin < n; bin++) if (load[bin] < load[best]) best = bin;
      out[best].push(name);
      load[best] += t(name);
    }
    return out;
  }
  /* The names of shard `spec`, in list order. */
  function shardOf(names, spec, times) {
    const { i, n } = parseShard(spec);
    const keep = new Set(bins(names, n, times)[i - 1]);
    return names.filter((x) => keep.has(x));
  }
  return { parseShard, bins, shardOf };
}
const { parseShard, bins, shardOf } = impl(UNKNOWN_S);

/* tools/gate-times.json's { name: seconds }; {} when it is missing (every gate then counts UNKNOWN_S). */
function loadTimes(file) {
  try { return JSON.parse(fs.readFileSync(file || TIMES, 'utf8')).seconds || {}; } catch (e) { return {}; }
}
/* One timing source: lines of "<seconds> <name>", or a --record-times JSON file. A result marked outOfTime gives no
   time: its ms is its time limit (tools/gates.js) and the grace, not what the gate takes, and read as its time it
   would make that gate's next limit about four times as long. { log, times }: log is true when the file was the
   runner's own output (a CI run's log), which buildTimes merges by the longest. */
function readTiming(file) {
  const text = fs.readFileSync(file, 'utf8');
  const out = {};
  if (/^\s*\{/.test(text)) {
    for (const r of JSON.parse(text).results || []) if (r && r.name && !r.outOfTime && Number.isFinite(r.ms)) out[r.name] = Math.round(r.ms / 100) / 10;
    return { log: false, times: out };
  }
  const ran = readRunnerLines(text);
  if (Object.keys(ran).length) return { log: true, times: ran };
  for (const l of text.split('\n')) { const m = /^\s*(\d+(?:\.\d+)?)\s+(\S+)\s*$/.exec(l); if (m) out[m[2]] = Number(m[1]); }
  return { log: false, times: out };
}
function readTimingFile(file) { return readTiming(file).times; }
/* What `gh run view --log` puts before each line ("<job>\t<step>\t<time stamp> "), or a raw log's time stamp alone. */
const CI_LOG_PREFIX = /^(?:[^\t\n]*\t[^\t\n]*\t)?\uFEFF?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z /;
/* The runner's result lines in a log, { name: seconds }. gates.js pads a name to 18 columns, so a name of 18 or more
   meets its verdict ("  next-account-cache-mutok     878.0s"), and a reader that wants a space there drops exactly
   the long names: nightly_report.js did until 16 Nov 2026, and on 15 Dec a review read CI's logs that way and missed
   the two slowest gates with no time here (next-account-cache-mut took 878 s on CI, past the 600 s it was given, and
   mhealth-read-first-emu 396 s).
   So the lines are read by nightly_report.js's parseGates, which splits them (its self-test stages such names), and
   only names that are gates today count. A gate out of time gives no time (its time is its limit, as in a results
   file), and a gate the log holds twice (a run's no-browser job and its tree shard both run a Chrome-free gate)
   counts its longer time. */
function readRunnerLines(text) {
  const { parseGates } = require('./nightly_report');
  const known = new Set(allGateNames()), out = {};
  const bare = String(text).split('\n').map((l) => l.replace(CI_LOG_PREFIX, '')).join('\n');
  for (const r of parseGates(bare)) {
    if (known.has(r.name) && !/^ran out of its \d+ s limit/.test(r.gist)) out[r.name] = Math.max(out[r.name] || 0, r.secs);
  }
  return out;
}
function allGateNames() {
  const g = require('./gates.js');
  return [...g.TREE, ...g.EMU_GATES, ...g.LIVE_GATES].map((x) => x.name);
}
/* gate-times.json from timing files, kept to names that are gates today, sorted by name so a rebuild diffs. Files are
   read in order and a later one wins per gate (the current times first, then what replaces them), except between
   runner logs: a gate that several CI runs' logs hold keeps the longest of their times, because its time limit is 4x
   this and one run's time is not the next one's (next-account-cache-mut took 351-878 s in the PR runs of 15 Dec
   2026, so with the later log winning it got whichever run was named last). A later timing-lines or results file
   still wins over a log before it, and ends the run of logs of the gates it names, no other. */
function buildTimes(files) {
  const known = new Set(allGateNames()), merged = {}, fromLog = new Set();
  for (const f of files) {
    const { log, times } = readTiming(f);
    for (const [k, s] of Object.entries(times)) {
      merged[k] = log && fromLog.has(k) ? Math.max(merged[k], s) : s;
      if (log) fromLog.add(k); else fromLog.delete(k);
    }
  }
  const seconds = {};
  for (const k of Object.keys(merged).sort()) if (known.has(k)) seconds[k] = merged[k];
  return { _about: 'Seconds per gate, for tools/gates.js --shard (longest first) and each gate\'s time limit (gateLimit in tools/gates.js). Rebuild: node tools/shard.js --times-from=<files>. A gate missing here counts ' + UNKNOWN_S + ' s in the split.',
    _source: files.map((f) => path.basename(f)).join(', '), seconds };
}

/* The flags that choose WHICH gates run: everything but the shard, where times go, and --list itself. */
const filterFlags = (args) => (args || []).filter((a) => !/^--(shard|record-times)=/.test(a) && a !== '--list').sort();

/* The floor under a tier's list. A filter that leaves 0 gates, with empty shard files, was COMPLETE; one that
   leaves 1 graded that one (28 Nov 2026 skeptic). Every real tier is far above it (37 emulator suites, 73
   Chrome-free, 175 tree), so a list under it is a filter gone wrong, never a tier. The CLI never lowers it. */
const MIN_EXPECTED = 20;
/* The aggregator. expected: the runner's own --list for `flags`. Returns the problems (none = complete). */
function complete({ dir, of, legs, flags, expected, min }) {
  const problems = [];
  const floor = min === undefined ? MIN_EXPECTED : min;
  if (!Array.isArray(expected) || expected.length < floor) problems.push('gates.js --list ' + filterFlags(flags).join(' ') + ' names only ' + (Array.isArray(expected) ? expected.length : 0) + ' gates, under the floor of ' + floor + ': a filter that leaves (almost) nothing proves nothing complete');
  if (legs !== undefined && legs !== 'success') problems.push('the matrix legs did not all succeed (needs.*.result = ' + legs + ')');
  if (!(Number.isInteger(of) && of >= 1)) return problems.concat(['--of=N is required (got ' + of + ')']);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch (e) { problems.push('no results directory ' + dir + ': ' + e.message); }
  const byShard = new Map();
  for (const f of files) {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { problems.push(f + ' is not readable JSON: ' + e.message); continue; }
    if (!/^\d+\/\d+$/.test(String(j.shard)) || Number(String(j.shard).split('/')[1]) !== of) { problems.push(f + ' is shard ' + j.shard + ', not one of ' + of); continue; }
    if (byShard.has(j.shard)) { problems.push('two results files for shard ' + j.shard); continue; }
    if (JSON.stringify(filterFlags(j.args)) !== JSON.stringify(filterFlags(flags))) problems.push(f + ' ran with flags ' + filterFlags(j.args).join(' ') + ', not ' + filterFlags(flags).join(' ') + ': its list is another list');
    byShard.set(j.shard, j);
  }
  for (let i = 1; i <= of; i++) if (!byShard.has(i + '/' + of)) problems.push('shard ' + i + '/' + of + ' left no results file: it was cancelled, refused or never started, so what it held is unknown');
  const seen = new Map();
  for (const [s, j] of byShard) for (const r of j.results || []) {
    if (!r.ok) problems.push(r.name + ' failed in shard ' + s);
    if (r.name === 'served-tree') continue;   // the runner's own after-the-last-gate check: only ever there when it failed
    if (seen.has(r.name)) problems.push(r.name + ' ran in shard ' + seen.get(r.name) + ' and again in shard ' + s);
    else seen.set(r.name, s);
  }
  if (byShard.size === of) {
    const want = new Set(expected);
    for (const n of expected) if (!seen.has(n)) problems.push(n + ' ran in no shard (gates.js --list ' + filterFlags(flags).join(' ') + ' names it)');
    for (const n of seen.keys()) if (!want.has(n)) problems.push(n + ' ran in shard ' + seen.get(n) + ' but gates.js --list does not name it');
  }
  return problems;
}
function cleanEnv() { const e = { ...process.env }; for (const k of Object.keys(e)) if (k.startsWith('GIT_')) delete e[k]; return e; }
/* `node tools/gates.js --list <flags>`: { code, names, err }. The list must end with its own count
   ("# end of list: N gates"). A list cut in the pipe exits 0 (15 Dec 2026, PR #82: 171 of 236 names), and
   without the line that reads as "65 gates ran that the list does not name". code 'cut' says so instead. */
const LIST_END = /^# end of list: (\d+) gates$/;
function runnerList(flags, root) {
  const r = spawnSync(process.execPath, [path.join(root || ROOT, 'tools', 'gates.js'), '--list', ...flags], { cwd: root || ROOT, env: cleanEnv(), encoding: 'utf8', timeout: 120000 });
  return readList(r.status, r.stdout, r.stderr);
}
/* What a --list run printed, judged: the end line taken off, and code 'cut' when it is missing or miscounts. */
function readList(status, stdout, stderr) {
  const lines = String(stdout || '').split('\n').map((s) => s.trim()).filter(Boolean);
  const end = lines.length ? LIST_END.exec(lines[lines.length - 1]) : null;
  const names = end ? lines.slice(0, -1) : lines;
  let code = status, err = String(stderr || '');
  if (code === 0 && !(end && Number(end[1]) === names.length)) {
    code = 'cut';
    err += 'gates.js --list exited 0 but its output stopped after ' + names.length + ' names, ' + (end ? 'its end line saying ' + end[1] : 'with no end line') + ': the list was cut on its way here, so this run cannot judge the shards. Re-run the job.\n';
  }
  return { code, names, err };
}
/* The same judgement, with a reader that is slow on purpose (the self-test's write half). python3 makes an AF_UNIX
   socketpair (what libuv gives a child's stdout), sets SO_SNDBUF small on the child's end and fills that buffer
   itself, starts the command with that end as stdout, then reads to EOF once the command has exited or
   SLOW_READER_GRACE_S has passed. So the command's first write is held back on every OS: a writer that exits
   without waiting for its write (console.log, then process.exit) loses what was held, and one that waits is
   still running when the reader wakes. Never read only after exit: the fixed runner waits for the read. */
const SLOW_READER_SNDBUF = 2048, SLOW_READER_GRACE_S = 1;
const SLOW_READER_PY = [
  'import json, socket, subprocess, sys, time',
  'sndbuf, grace, cmd = int(sys.argv[1]), float(sys.argv[2]), sys.argv[3:]',
  'r, w = socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM)',
  'w.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, sndbuf)',
  'got = w.getsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF)',
  'w.setblocking(False)',
  'fill = 0',
  'for size in (256, 1):',
  '    while fill < (1 << 20):',
  '        try:',
  '            fill += w.send(b"." * size)',
  '        except BlockingIOError:',
  '            break',
  'w.setblocking(True)',
  'p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=w.fileno())',
  'w.close()',
  't0 = time.time()',
  'while p.poll() is None and time.time() - t0 < grace:',
  '    time.sleep(0.01)',
  'alive = p.poll() is None',
  'r.settimeout(60)',
  'data = b""',
  'while True:',
  '    b = r.recv(65536)',
  '    if not b:',
  '        break',
  '    data += b',
  'code = p.wait(60)',
  'print(json.dumps({"code": code, "sndbuf": got, "fill": fill, "fillOk": data[:fill] == b"." * fill, "aliveAtRead": alive, "out": data[fill:].decode("utf8", "replace")}))',
].join('\n');
function slowList(argv) {
  const r = spawnSync('python3', ['-I', '-c', SLOW_READER_PY, String(SLOW_READER_SNDBUF), String(SLOW_READER_GRACE_S), ...argv], { cwd: ROOT, env: cleanEnv(), encoding: 'utf8', timeout: 150000 });
  let j = null; try { j = JSON.parse(r.stdout); } catch (e) {}
  if (!j) return { code: 'no reader', names: [], err: 'the python3 slow reader did not run: ' + (r.error ? r.error.message : 'exit ' + r.status + ', ' + String(r.stderr || '').slice(-400)) };
  return Object.assign(readList(j.code, j.out, r.stderr), { sndbuf: j.sndbuf, fill: j.fill, fillOk: j.fillOk, aliveAtRead: j.aliveAtRead });
}

/* ---------- self-test ---------- */
function selfTest() {
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 700) : '')); } };
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-shard-'));
  try {
    /* 1. The partition's properties, for N = 1..12, on the real gate list with its real times and on lists
          built to be hard (all one time, all distinct, more bins than gates). */
    console.log('\n1. the partition: disjoint, complete, order-free, no idle shard, balanced\n');
    const real = allGateNames(), times = loadTimes();
    const same = Array.from({ length: 40 }, (_, k) => 'g' + String(k).padStart(2, '0'));
    const spread = Array.from({ length: 23 }, (_, k) => 'd' + k);
    const spreadT = Object.fromEntries(spread.map((x, k) => [x, (k * 37) % 101 + 1]));
    const cases = [['the real list', real, times], ['40 gates of one time', same, {}], ['23 distinct times', spread, spreadT], ['3 gates', ['a', 'b', 'c'], { a: 5 }]];
    /* A fixed shuffle (no Math.random: the self-test must give one answer). */
    const shuffle = (a, seed) => { const b = a.slice(); let s = seed; for (let k = b.length - 1; k > 0; k--) { s = (s * 1103515245 + 12345) % 2147483648; const j = s % (k + 1); [b[k], b[j]] = [b[j], b[k]]; } return b; };
    const props = (S, names, tm, n) => {
      const bad = [];
      const t = (x) => (Object.prototype.hasOwnProperty.call(tm, x) ? tm[x] : UNKNOWN_S);
      let parts;
      try { parts = Array.from({ length: n }, (_, k) => S.shardOf(names, (k + 1) + '/' + n, tm)); } catch (e) { return ['threw: ' + e.message]; }
      const all = [].concat(...parts);
      if (new Set(all).size !== all.length) bad.push('disjoint');
      if (all.length !== names.length || !names.every((x) => all.includes(x))) bad.push('union');
      const again = Array.from({ length: n }, (_, k) => S.shardOf(shuffle(names, 7 + n), (k + 1) + '/' + n, tm).slice().sort());
      if (JSON.stringify(again) !== JSON.stringify(parts.map((p) => p.slice().sort()))) bad.push('order-free');
      if (names.length >= n && parts.some((p) => !p.length)) bad.push('no idle shard');
      const loads = parts.map((p) => p.reduce((s, x) => s + t(x), 0)), total = loads.reduce((a, b) => a + b, 0);
      if (Math.max(...loads) > total / n + Math.max(0, ...names.map(t)) + 1e-9) bad.push('balanced');
      parts.forEach((p) => { const idx = p.map((x) => names.indexOf(x)); if (idx.some((v, k) => k && v < idx[k - 1])) bad.push('list order'); });
      return bad;
    };
    const judge = (S) => { const out = []; for (const [label, names, tm] of cases) for (let n = 1; n <= 12; n++) { const b = props(S, names, tm, n); if (b.length) out.push(label + ' N=' + n + ': ' + b.join(', ')); } return out; };
    const real0 = judge({ shardOf });
    ok('every property holds for N = 1..12 on all four lists', real0.length === 0, real0);
    ok('names are unique across the tree, emulator and live lists (the union is by name)', new Set(real).size === real.length, real.filter((x, k) => real.indexOf(x) !== k));
    let threw = 0;
    for (const s of ['0/8', '9/8', '1/0', '0/0', 'a/8', '3', '', '1/8/2', '-1/8', '1.5/8', ' 1/8']) { try { parseShard(s); } catch (e) { threw++; } }
    ok('parseShard refuses 0/8, 9/8, 1/0, 0/0, a/8, 3, empty, 1/8/2, -1/8, 1.5/8 and " 1/8"', threw === 11, threw);

    /* 2. Mutants of the partition, each one line of impl(); each must turn a property red. */
    console.log('\n2. mutants of the partition, each must go red\n');
    const src = impl.toString();
    const mutant = (from, to) => { if (!src.includes(from)) throw new Error('mutant does not apply: ' + from); return new Function('return ' + src.replace(from, to))()(UNKNOWN_S); };
    const M = [
      ['shard i read 0-based (bin i, not i-1)', 'bins(names, n, times)[i - 1]', 'bins(names, n, times)[i]', /union/],
      ['the last bin never chosen (bin < n - 1)', 'bin < n; bin++', 'bin < n - 1; bin++', /no idle shard/],
      ['the tie-break by name dropped', 't(b) - t(a) || (a < b ? -1 : a > b ? 1 : 0)', 't(b) - t(a)', /order-free/],
      ['one gate dropped from every shard', 'for (const name of order)', 'for (const name of order.slice(1))', /union/],
      ['every gate into the first bin (the load never added)', 'load[best] += t(name);', ';', /no idle shard|balanced/],
    ];
    for (const [label, from, to, want] of M) {
      const p = judge(mutant(from, to));
      ok('mutant "' + label + '": red (' + want.source + ')', p.some((x) => want.test(x)), p.slice(0, 3));
    }
    let lax;
    try { lax = mutant("if (n < 1 || i < 1 || i > n)", "if (n < 1 || i > n)"); } catch (e) { lax = null; }
    let laxThrew = true; try { lax.parseShard('0/8'); laxThrew = false; } catch (e) {}
    ok('mutant "0 accepted as a shard": red (parseShard takes 0/8)', !!lax && !laxThrew);

    /* 3. The runner: --list, --shard and --browser-only through the real tools/gates.js. */
    console.log('\n3. tools/gates.js --list and --shard, the real runner\n');
    const L = (flags) => runnerList(flags);
    /* A runner that does not know --list RUNS its gates instead (a self-test against the old runner started a
       full suite for each listing, 28 Nov 2026). Asked first for a list of nothing: a runner that prints its
       banner there has no --list, and this section stops after one cheap, empty run. */
    try {
    const probe = L(['--only=__no_such_gate__']);
    if (probe.code !== 0 || probe.names.length) {
      const noEndLine = probe.code === 'cut' && !probe.names.length;
      ok('--list is understood (the runner printed a list, not a run: ' + JSON.stringify(probe.names.slice(0, 2)) + ')', false, noEndLine ? 'cut: its --list prints no "# end of list: N gates" line (a gates.js from before 15 Dec 2026)' : probe.code);
      throw new Error('tools/gates.js has no --list' + (noEndLine ? ' that ends with its count' : '') + '; nothing else in section 3 is asked of it');
    }
    const full = L([]);
    ok('--list exits 0 and names gates, without starting the tree server', full.code === 0 && full.names.length > 50 && !/serving THIS tree/.test(full.err + full.names.join('\n')), full.code + ' ' + full.names.length + ' ' + full.err.slice(0, 300));
    const tree = require('./gates.js').TREE.filter((g) => !g.mutOnly).map((g) => g.name);
    ok('--list names every tree gate that is not mutation-only', tree.every((n) => full.names.includes(n)), tree.filter((n) => !full.names.includes(n)));
    for (const [flags, ns] of [[[], [1, 3, 8]], [['--no-browser'], [8]], [['--browser-only'], [8]], [['--emulator-only'], [4]]]) {
      const want = L(flags);
      for (const n of ns) {
        const parts = Array.from({ length: n }, (_, k) => L(flags.concat(['--shard=' + (k + 1) + '/' + n])));
        const all = [].concat(...parts.map((p) => p.names));
        ok('--list ' + flags.join(' ') + ' split ' + n + ' ways: every shard exits 0, each gate in exactly one, the union is the list (' + want.names.length + ' gates)',
          want.code === 0 && want.names.length > 0 && parts.every((p) => p.code === 0) && all.length === want.names.length && new Set(all).size === all.length && want.names.every((x) => all.includes(x)),
          { want: want.names.length, got: all.length, codes: parts.map((p) => p.code), missing: want.names.filter((x) => !all.includes(x)).slice(0, 5) });
      }
    }
    const nb = L(['--no-browser']).names, bo = L(['--browser-only']).names;
    ok('--browser-only and --no-browser split the list in two, with nothing in both and nothing in neither', nb.length && bo.length && !nb.some((x) => bo.includes(x)) && nb.length + bo.length === full.names.length && full.names.every((x) => nb.includes(x) || bo.includes(x)), { nb: nb.length, bo: bo.length, full: full.names.length });
    const badRuns = ['0/8', '9/8', '1/0', 'x', '1/8/2', ''].map((s) => L(['--shard=' + s]));
    ok('an invalid --shard exits 2 and names no gate (0/8, 9/8, 1/0, x, 1/8/2, empty)', badRuns.every((r) => r.code === 2 && r.names.length === 0), badRuns.map((r) => r.code + ':' + r.names.length));
    /* A list cut on its way here exits 0 (15 Dec 2026, PR #82: 171 of 236 names, and 65 FAIL lines blaming the
       shards). Fake runners, each printing three names: only the one whose end line counts them is a list. */
    const fakeList = (body) => { const d = fs.mkdtempSync(path.join(T, 'list-')); fs.mkdirSync(path.join(d, 'tools')); fs.writeFileSync(path.join(d, 'tools', 'gates.js'), body); return runnerList([], d); };
    const three = 'process.stdout.write("a\\nb\\nc\\n"';
    const whole = fakeList(three + ' + "# end of list: 3 gates\\n", () => process.exit(0));');
    ok('companion: a list ending with its own count is read whole, the end line not a name', whole.code === 0 && whole.names.join() === 'a,b,c', whole);
    const noEnd = fakeList(three + ', () => process.exit(0));');
    ok('a list with no end line, exit 0: code cut, never a short list', noEnd.code === 'cut' && /no end line/.test(noEnd.err), noEnd);
    const over = fakeList(three + ' + "# end of list: 5 gates\\n", () => process.exit(0));');
    ok('an end line counting more names than came: code cut', over.code === 'cut', over);
    /* The write half. The end line only helps if gates.js still writes the whole list before it exits: a reader that
       drains fast hides a return to console.log + process.exit. slowList holds the first write back on purpose. */
    const slow = slowList([process.execPath, path.join(ROOT, 'tools', 'gates.js'), '--list']);
    const brief = (s) => Object.assign({}, s, { names: s.names.length + ' names, last ' + JSON.stringify(s.names[s.names.length - 1]), err: String(s.err).slice(0, 300) });
    ok('a slow reader gets the real --list whole: all ' + full.names.length + ' names in order, then its end line with that count', slow.code === 0 && JSON.stringify(slow.names) === JSON.stringify(full.names), brief(slow));
    ok('and gates.js was still running when the reader woke after ' + SLOW_READER_GRACE_S + ' s: it waited for its held-back write instead of exiting', slow.fillOk === true && slow.aliveAtRead === true, brief(slow));
    const oldWriter = path.join(T, 'console-log-then-exit.js');
    fs.writeFileSync(oldWriter, 'const n = ' + JSON.stringify(full.names) + ';\nfor (const x of n) console.log(x);\nconsole.log("# end of list: " + n.length + " gates");\nprocess.exit(0);\n');
    const lost = slowList([process.execPath, oldWriter]);
    ok('red companion: the same reader, same wait, cuts a writer that prints the same names with console.log, then process.exit(0)', lost.code === 'cut' && lost.names.length < full.names.length,
      lost.code === 0 ? 'THIS READER CANNOT SEE A CUT LIST on ' + os.platform() + ' ' + os.release() + ' (SO_SNDBUF asked ' + SLOW_READER_SNDBUF + ', got ' + lost.sndbuf + ', ' + lost.fill + ' bytes filled first): console.log + process.exit came through whole, so the slow-reader case above proves nothing on this machine. Fix the reader before trusting it.' : brief(lost));
    const both = L(['--no-browser', '--browser-only']);
    ok('--no-browser with --browser-only exits 2 (that list is empty by definition)', both.code === 2 && both.names.length === 0, both.code);
    /* A real run, not a listing: one fast gate, shard 1/1, its results recorded, then judged complete. */
    const rec = path.join(T, 'rec');
    fs.mkdirSync(rec);
    const runFlags = ['--no-browser', '--only=type-scale'];
    const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'gates.js'), ...runFlags, '--shard=1/1', '--record-times=' + path.join(rec, 'shard-1-of-1.json')], { cwd: ROOT, env: cleanEnv(), encoding: 'utf8', timeout: 300000 });
    let j = null; try { j = JSON.parse(fs.readFileSync(path.join(rec, 'shard-1-of-1.json'), 'utf8')); } catch (e) {}
    ok('--record-times writes the shard, the flags and each gate\'s verdict and time', r.status === 0 && j && j.shard === '1/1' && j.results.length === 1 && j.results[0].name === 'type-scale' && j.results[0].ok === true && Number.isFinite(j.results[0].ms), (r.status + ' ' + JSON.stringify(j) + ' ' + String(r.stdout).slice(-400)));
    /* min: 1 here only: one gate is far under the floor the CLI always applies, which the next line proves. */
    const p0 = complete({ dir: rec, of: 1, legs: 'success', flags: runFlags, expected: L(runFlags).names, min: 1 });
    ok('that recorded run is complete against the runner\'s own --list', p0.length === 0, p0);
    const p0f = complete({ dir: rec, of: 1, legs: 'success', flags: runFlags, expected: L(runFlags).names });
    ok('the same run at the default floor: red (one gate is not a tier)', p0f.some((x) => /under the floor/.test(x)), p0f);
    ok('timings read back from a results file, in seconds', j && readTimingFile(path.join(rec, 'shard-1-of-1.json'))['type-scale'] === Math.round(j.results[0].ms / 100) / 10);

    } catch (e) { ok('section 3 ran to its end', false, e && e.message || e); }

    /* 4. The aggregator, each way a run can be incomplete, staged. */
    console.log('\n4. the aggregator (tree-complete, emulator): each incomplete run staged\n');
    /* 40: above the floor (MIN_EXPECTED), as every real tier is (37 emulator suites, 73 Chrome-free, 175 tree). */
    const names = Array.from({ length: 40 }, (_, k) => 'gate-' + k);
    const flags = ['--mutants'];
    let k = 0;
    const stage = (edit, list) => {
      const d = path.join(T, 'agg' + (k++)); fs.mkdirSync(d);
      for (let i = 1; i <= 4; i++) {
        const res = shardOf(list || names, i + '/4', {}).map((n) => ({ name: n, ok: true, ms: 1000 }));
        let file = { shard: i + '/4', args: flags.concat(['--shard=' + i + '/4', '--record-times=/x/s' + i + '.json']), results: res };
        file = edit ? edit(i, file) : file;
        if (file) fs.writeFileSync(path.join(d, 'shard-' + i + '-of-4.json'), JSON.stringify(file));
      }
      return d;
    };
    const run = (d, o) => complete(Object.assign({ dir: d, of: 4, legs: 'success', flags, expected: names }, o || {}));
    const holder = (n) => [1, 2, 3, 4].find((i) => shardOf(names, i + '/4', {}).includes(n));
    const S = [
      ['companion: four complete shards are complete', stage(), {}, null],
      ['a leg that failed (needs.tree.result = failure)', stage(), { legs: 'failure' }, /did not all succeed/],
      ['a leg that was cancelled (needs.tree.result = cancelled)', stage(), { legs: 'cancelled' }, /did not all succeed/],
      ['shard 3 left no results file', stage((i, f) => (i === 3 ? null : f)), {}, /shard 3\/4 left no results file/],
      ['gate-5 dropped from every shard', stage((i, f) => Object.assign(f, { results: f.results.filter((x) => x.name !== 'gate-5') })), {}, /gate-5 ran in no shard/],
      ['gate-5 ran twice', stage((i, f) => (i !== holder('gate-5') ? Object.assign(f, { results: f.results.concat([{ name: 'gate-5', ok: true, ms: 1 }]) }) : f)), {}, /gate-5 ran in shard .* and again/],
      ['gate-9 failed', stage((i, f) => Object.assign(f, { results: f.results.map((x) => (x.name === 'gate-9' ? { name: x.name, ok: false, ms: 1 } : x)) })), {}, /gate-9 failed/],
      ['the served-tree check failed in a shard', stage((i, f) => (i === 2 ? Object.assign(f, { results: f.results.concat([{ name: 'served-tree', ok: false, ms: 0 }]) }) : f)), {}, /served-tree failed/],
      ['a gate the list does not name', stage((i, f) => (i === 1 ? Object.assign(f, { results: f.results.concat([{ name: 'stranger', ok: true, ms: 1 }]) }) : f)), {}, /stranger ran in shard .* does not name it/],
      ['a shard run with other flags (--no-browser)', stage((i, f) => (i === 4 ? Object.assign(f, { args: f.args.concat(['--no-browser']) }) : f)), {}, /ran with flags/],
      ['a results file from an 8-way split', stage((i, f) => (i === 2 ? Object.assign(f, { shard: '2/8' }) : f)), {}, /is shard 2\/8, not one of 4/],
      ['no results at all', path.join(T, 'nothing-here'), {}, /no results directory|left no results file/],
      /* A filter that leaves nothing (or almost): every shard's file is there, empty or tiny, and each gate ran once.
         Before the floor this was COMPLETE (28 Nov 2026 skeptic). */
      ['a list of 0 gates, with four empty results files', stage(null, []), { expected: [] }, /names only 0 gates.*under the floor/],
      ['a list of 5 gates, each run once', stage(null, names.slice(0, 5)), { expected: names.slice(0, 5) }, /names only 5 gates.*under the floor/],
    ];
    for (const [label, d, o, want] of S) {
      const p = run(d, o);
      ok(want ? label + ': red' : label, want ? p.some((x) => want.test(x)) : p.length === 0, p);
    }

    /* 5. tools/gate-times.json: readable, every name a gate, every time a number. */
    console.log('\n5. tools/gate-times.json\n');
    let gt = null; try { gt = JSON.parse(fs.readFileSync(TIMES, 'utf8')); } catch (e) {}
    const known = new Set(real);
    ok('tools/gate-times.json parses and holds times', !!gt && gt.seconds && Object.keys(gt.seconds).length > 100, gt && Object.keys(gt.seconds || {}).length);
    ok('every name in it is a gate today, and every time is a number >= 0', !!gt && Object.entries(gt.seconds).every(([n, s]) => known.has(n) && Number.isFinite(s) && s >= 0), gt && Object.entries(gt.seconds).filter(([n, s]) => !known.has(n) || !(s >= 0)).slice(0, 5));
    const tf = path.join(T, 'times.txt');
    fs.writeFileSync(tf, '452.6 admin-ui\n  0.0 grid\nnot a line\n12 not-a-gate\n');
    const b = buildTimes([tf]);
    ok('a rebuild takes "<seconds> <name>" lines, keeps only gates, sorted', JSON.stringify(b.seconds) === JSON.stringify({ 'admin-ui': 452.6, grid: 0 }), b.seconds);
    /* A gate that ran out of its time limit is recorded with the limit's ms (gates.js --record-times). */
    const rf = path.join(T, 'out-of-time.json');
    fs.writeFileSync(rf, JSON.stringify({ shard: '1/1', args: [], results: [{ name: 'admin-ui', ok: true, ms: 452600 },
      { name: 'grid', ok: false, ms: 605012, outOfTime: true, limitS: 600 }] }));
    const rt = readTimingFile(rf);
    ok('a results file\'s out-of-time gate gives no time (its ms is its limit), the others do', JSON.stringify(rt) === JSON.stringify({ 'admin-ui': 452.6 }), rt);
    /* A CI run's log: the runner's own result lines, made by its own nameCell and verdictCell, behind the prefix
       `gh run view --log` gives each line. A gate name of 18 or more meets its verdict; reading CI's logs, a review
       dropped exactly those on 15 Dec 2026 and named a 258 s gate the slowest with no time, while
       next-account-cache-mut took 878 s. */
    const g = require('./gates.js');
    /* One long name of each tier. The emulator one is the gate that broke (next-account-cache-mut), its line as the
       emulator rows print it, with the suite's "[firestore :port]" after its gist: a reader that knows only the tree's
       names passed a log of tree names alone, and on PR #92's real log dropped this gate and mhealth-read-first-emu. */
    const treeNames = g.TREE.map((x) => x.name), emuNames = g.EMU_GATES.map((x) => x.name);
    const long = treeNames.filter((n) => n.length >= 18).sort()[0];
    const emuLong = ['next-account-cache-mut'].concat(emuNames.filter((n) => n.length >= 18).sort()).find((n) => emuNames.includes(n));
    const said = (n, pass, ms, gist) => g.nameCell(n) + g.verdictCell(pass, ms) + '  ' + gist;
    const gh = (job, line) => job + '\tRun the gates\t2026-12-15T12:51:36.8644148Z ' + line;
    const glued = said(long, true, 41200, 'APPLE-BUTTON: PASS');
    const gluedEmu = said(emuLong, true, 878000, 'NEXT-ACCOUNT-CACHE MUTANTS: PASS (20 red)  [firestore :27398]');
    ok('companion: a tree gate\'s name of 18 or more (' + long + '), printed as gates.js prints it, meets its verdict with no space', !!long && glued.includes(long + 'ok '), glued);
    ok('companion: so does an emulator gate\'s (' + emuLong + ', no tree gate), its line ending in "[firestore :port]" as the emulator rows print it',
      !!emuLong && !treeNames.includes(emuLong) && gluedEmu.includes(emuLong + 'ok ') && / {2}\[firestore :\d+\]$/.test(gluedEmu), gluedEmu);
    const lf = path.join(T, 'ci-run.log');
    fs.writeFileSync(lf, [
      'emulator (4/4)\tSet up job\t\uFEFF2026-12-15T12:30:00.0000000Z Current runner version: \'2.338.2\'',
      gh('emulator (4/4)', gluedEmu),
      gh('tree (6/8)', glued),
      gh('tree (1/8)', said('grid', true, 3400, 'PASS — 70/70 checks')),
      gh('gates', said('grid', true, 1200, 'PASS — 70/70 checks')),
      gh('tree (2/8)', said('rules', false, 605012, 'ran out of its 600 s limit, so its process group and every process under it were killed; its last line: x')),
      gh('tree (2/8)', said('zz-not-a-gate', true, 5000, 'PASS')),
      '2026-12-15T12:00:00.0000000Z ' + said('type-scale', true, 2500, 'TYPE-SCALE: PASS'),
      gh('tree (3/8)', 'Run node tools/gates.js --shard=3/8 --mutants'),
    ].join('\n') + '\n');
    const lt = readTimingFile(lf), sorted = (o) => JSON.stringify(Object.entries(o).sort());
    ok('a CI log is read: both long names (a tree gate and an emulator gate) split off their verdicts, a gate seen twice at its longer time, a raw time-stamped line; nothing from a gate out of time or a name that is no gate',
      sorted(lt) === sorted({ [long]: 41.2, [emuLong]: 878, grid: 3.4, 'type-scale': 2.5 }), lt);
    /* The reader the review used: a space wanted between name and verdict. It must miss the long names here, or this
       log does not stage what broke. */
    const naive = {};
    for (const l of fs.readFileSync(lf, 'utf8').split('\n')) { const m = /^\s+(\S+)\s+(ok|FAIL)\s+([\d.]+)s/.exec(l.replace(CI_LOG_PREFIX, '')); if (m) naive[m[1]] = Number(m[3]); }
    ok('red companion: a reader that wants a space between name and verdict misses ' + long + ' and ' + emuLong + ' in the same log', !(long in naive) && !(emuLong in naive) && naive['type-scale'] === 2.5, naive);
    /* Several CI runs' logs: a gate keeps the longest time any of them gave, and that replaces an older time given
       before them (the Mac's), while a gate no log holds keeps the older one. With the later file winning, as for
       other files, a refresh from ten runs took whichever run was named last. */
    const lf2 = path.join(T, 'ci-run-2.log'), base = path.join(T, 'mac-times.txt');
    fs.writeFileSync(lf2, [
      gh('emulator (2/4)', said(emuLong, true, 351000, 'NEXT-ACCOUNT-CACHE MUTANTS: PASS (14 red)  [firestore :31063]')),
      gh('gates', said('grid', true, 1200, 'PASS — 70/70 checks')),
      gh('tree (5/8)', said('type-scale', true, 7500, 'TYPE-SCALE: PASS')),
    ].join('\n') + '\n');
    fs.writeFileSync(base, '9.9 grid\n452.6 admin-ui\n');
    const lr = buildTimes([base, lf, lf2]).seconds;
    ok('several CI logs: each gate at the longest time any gave (' + emuLong + ' 878 over a later 351, grid 3.4 over a later 1.2, type-scale a later 7.5 over 2.5), over the Mac\'s 9.9 for grid; admin-ui, in no log, keeps its 452.6',
      sorted(lr) === sorted({ [long]: 41.2, [emuLong]: 878, grid: 3.4, 'type-scale': 7.5, 'admin-ui': 452.6 }), lr);
    /* A lines file after a log still wins, under the log's time too; and it ends that gate's run of logs, so a log
       after the file wins in turn, under the file's time. Each time here is under the one before it, so a merge that
       takes the longest over the file, or still counts the gate as the logs' after the file, keeps a longer one. The
       file does not name grid, so grid's run of logs goes on through it: the log after it keeps the longest, 3.4 over
       its 1.2, and a merge whose plain file ends every gate's run, not only its own, takes the 1.2 (17 Dec 2026). */
    const later = path.join(T, 'later-times.txt');
    fs.writeFileSync(later, '400 ' + emuLong + '\n');
    const lw = buildTimes([base, lf, later]).seconds, la = buildTimes([base, lf, later, lf2]).seconds;
    ok('a lines file after a log wins: ' + emuLong + ' 400 under the log\'s 878; grid, which the file does not name, keeps the log\'s 3.4',
      lw[emuLong] === 400 && lw.grid === 3.4 && lw[long] === 41.2 && lw['type-scale'] === 2.5, lw);
    ok('and a log after that file wins in turn: ' + emuLong + ' 351 under the file\'s 400; grid, its run of logs not ended by the file, keeps 3.4 over the later 1.2',
      la[emuLong] === 351 && la.grid === 3.4 && la['type-scale'] === 7.5 && la['admin-ui'] === 452.6, la);
  } catch (e) { ok('the self-test ran to its end', false, e && e.stack || e); }
  finally { fs.rmSync(T, { recursive: true, force: true }); }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  return fail;
}

if (require.main === module) {
  const ARGS = process.argv.slice(2);
  const dd = ARGS.indexOf('--');
  const own = dd >= 0 ? ARGS.slice(0, dd) : ARGS, rest = dd >= 0 ? ARGS.slice(dd + 1) : [];
  const val = (k) => { const a = own.find((x) => x.startsWith(k + '=')); return a === undefined ? undefined : a.slice(k.length + 1); };
  if (own.includes('--self-test')) { const f = selfTest(); console.log('SHARD: ' + (f ? 'FAIL' : 'PASS')); process.exit(f ? 1 : 0); }
  if (val('--times-from') !== undefined) {
    const files = val('--times-from').split(',').filter(Boolean).map((f) => path.resolve(f.replace(/^~(?=\/)/, os.homedir())));
    const b = buildTimes(files);
    fs.writeFileSync(TIMES, JSON.stringify(b, null, 2) + '\n');
    console.log('wrote ' + path.relative(ROOT, TIMES) + ': ' + Object.keys(b.seconds).length + ' gates from ' + b._source);
    process.exit(0);
  }
  if (val('--complete') !== undefined) {
    const of = Number(val('--of'));
    const list = runnerList(rest);
    if (list.code !== 0) { console.log('gates.js --list ' + rest.join(' ') + (list.code === 'cut' ? ' was cut short' : ' exited ' + list.code) + ':\n' + list.err + '\nSHARDS: INCOMPLETE'); process.exit(1); }
    const p = complete({ dir: val('--complete'), of, legs: val('--legs'), flags: rest, expected: list.names });
    console.log('\n' + of + ' shards against gates.js --list ' + rest.join(' ') + ' (' + list.names.length + ' gates)\n');
    for (const x of p) console.log('  FAIL ' + x);
    if (!p.length) console.log('  ok   every shard left its results, every gate passed, and each of the ' + list.names.length + ' gates ran in exactly one shard');
    console.log('\nSHARDS: ' + (p.length ? 'INCOMPLETE' : 'COMPLETE'));
    process.exit(p.length ? 1 : 0);
  }
  console.log('usage: node tools/shard.js --self-test | --complete=<dir> --of=N [--legs=<result>] -- <gates.js flags> | --times-from=<files>');
  process.exit(64);
}
module.exports = { parseShard, bins, shardOf, loadTimes, readTimingFile, buildTimes, complete, runnerList, filterFlags, UNKNOWN_S, MIN_EXPECTED };
