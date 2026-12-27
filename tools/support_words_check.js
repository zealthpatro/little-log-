#!/usr/bin/env node
/* What Cubby says about help must be true for the parent reading it, wherever she lives (27 Dec 2026).
   The loss screen promised "helplines that are there day or night" and opened an article with no helpline in
   it, which then asked "Getting ready for your baby's arrival?".
     1. In the app, no helpline or support line may stand next to "day or night", "24/7" and the like, unless
        CHECKED names the sentence, who checked it and when, less than 180 days ago.
     2. Every article the app opens for a loss has a "who-you-can-talk-to" part, and carries no baby advert,
        no "Start free", no reading list about scans or labour, and no email box: that one reads her stage from
        the app and offered "A calm note through your pregnancy" on this page.
     3. The QUIET pages carry no baby advert and no email box either.
   node tools/support_words_check.js [--root=dir] [--self-test] */
const fs = require('fs'), os = require('os'), path = require('path');
const arg = (n) => (process.argv.find((a) => a.startsWith('--' + n + '=')) || '').split('=').slice(1).join('=');
const ROOT = arg('root') || path.join(__dirname, '..');
/* { text: 'the whole sentence', by: 'who rang or read it', on: '2026-12-27' } */
const CHECKED = [];
const DAYS = 180;
const LINE = "(?:help ?-?lines?|hotlines?|(?:support|crisis|health|loss) lines?)";
const ALWAYS = "(?:day (?:or|and) night|night (?:or|and) day|24/7|24 hours|round the clock|around the clock)";
const PROMISE = new RegExp(LINE + "[^.<>`]{0,80}?" + ALWAYS + '|' + ALWAYS + "[^.<>`]{0,80}?" + LINE, 'gi');
const LOSS_DOORS = ['articles/miscarriage-early-pregnancy-loss/index.html'];
/* Read by a parent who may have had a loss, but not opened by the app for one: no advert and no email box here. */
const QUIET = { 'articles/pregnancy-after-loss/index.html': ['a baby advert', 'a "Start free" button', 'the email box', 'the install box'],
  'articles/understanding-your-fertility/index.html': ['a baby advert', 'the email box'] };
const STINGS = [['a baby advert', /Getting ready for your baby/i], ['a "Start free" button', />\s*Start free\s*</i], ['the email box', /src="\/news-widget\.js"/], ['the install box', /src="\/install\.js"/], ['a link about scans or labour', /href="\/articles\/(?:the-12-week-scan|labour-[^"]*|your-booking-appointment)\//i]];

function appFiles(root) {
  const d = path.join(root, 'app');
  /* Cubby's own words. ask-data and reads-data are cut from the articles, where a line has a name, a number and a
     country; those are judged with their article, not here. */
  return fs.readdirSync(d).filter((f) => /\.(html|js)$/.test(f) && !/^(ask|reads)-data/.test(f)).map((f) => 'app/' + f);
}
function judge(root, checked, today) {
  const fails = [];
  const live = checked.filter((c) => c.by && (today - Date.parse(c.on)) / 864e5 <= DAYS && Date.parse(c.on) <= today);
  for (const rel of appFiles(root)) {
    const s = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const m of s.matchAll(PROMISE)) {
      if (live.some((c) => c.text.includes(m[0]) && s.includes(c.text))) continue;
      fails.push(`${rel}: promises a line at any hour with no checked entry: "${m[0]}"`);
    }
  }
  for (const rel of LOSS_DOORS) {
    const f = path.join(root, rel);
    if (!fs.existsSync(f)) { fails.push(rel + ': the app opens it after a loss, but it is missing'); continue; }
    const s = fs.readFileSync(f, 'utf8');
    if (!/id="who-you-can-talk-to"/.test(s)) fails.push(rel + ': no "who-you-can-talk-to" part');
    for (const [n, re] of STINGS) if (re.test(s)) fails.push(`${rel}: carries ${n}`);
  }
  for (const [rel, not] of Object.entries(QUIET)) {
    const f = path.join(root, rel);
    if (!fs.existsSync(f)) { fails.push(rel + ': listed as a quiet page, but it is missing'); continue; }
    const s = fs.readFileSync(f, 'utf8');
    for (const [n, re] of STINGS) if (not.includes(n) && re.test(s)) fails.push(`${rel}: carries ${n}`);
  }
  return fails;
}
function selfTest() {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'support-words-')); let bad = 0;
  const now = Date.parse('2026-12-27');
  const ok = (l, c) => { console.log((c ? '  ok   ' : '  FAIL ') + l); if (!c) bad++; };
  const GOOD = '<h2 id="who-you-can-talk-to">Who you can talk to</h2>';
  const run = (app, art, chk, quiet) => {
    for (const q of Object.keys(QUIET)) { fs.mkdirSync(path.dirname(path.join(t, q)), { recursive: true }); fs.writeFileSync(path.join(t, q), (quiet || {})[q] || 'calm'); }
    fs.mkdirSync(path.join(t, 'app'), { recursive: true }); fs.writeFileSync(path.join(t, 'app/index.html'), app);
    const f = path.join(t, LOSS_DOORS[0]); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, art);
    return judge(t, chk || [], now);
  };
  try {
    ok('new words and a clean article pass', run('Gentle reading, and who you can talk to', GOOD).length === 0);
    for (const s of ['Gentle reading, and helplines that are there day or night', 'a perinatal mental-health line is there day or night', 'a pregnancy loss support line, can help, day or night', 'Open 24/7: our support line'])
      ok('goes red: ' + s, run(s, GOOD).length === 1);
    ok('a maternity unit, day or night, is not a helpline', run('Contact your midwife or maternity unit straight away, day or night.', GOOD).length === 0);
    const S = 'This support line answers day or night.';
    ok('a freshly checked sentence passes', run(S, GOOD, [{ text: S, by: 'a person', on: '2026-12-01' }]).length === 0);
    ok('a check older than 180 days goes red', run(S, GOOD, [{ text: S, by: 'a person', on: '2026-05-01' }]).length === 1);
    ok('a check with nobody named goes red', run(S, GOOD, [{ text: S, by: '', on: '2026-12-01' }]).length === 1);
    ok('no support part goes red', run('x', '<h2>Hello</h2>').length === 1);
    ok('the baby advert goes red', run('x', GOOD + "<h3>Getting ready for your baby's arrival?</h3>").length === 1);
    ok('"Start free" goes red', run('x', GOOD + '<a>Start free</a>').length === 1);
    ok('the email box goes red', run('x', GOOD + '<script defer src="/news-widget.js"></script>').length === 1);
    ok('a labour link goes red', run('x', GOOD + '<a href="/articles/labour-what-to-expect/">Labour</a>').length === 1);
    ok('the install box goes red', run('x', GOOD + '<script defer src="/install.js"></script>').length === 1);
    const [AFTER, FERT] = Object.keys(QUIET), AD = "<h3>Getting ready for your baby's arrival?</h3>", MAIL = '<script defer src="/news-widget.js"></script>', FREE = '<a>Start free</a>';
    for (const q of [AFTER, FERT]) for (const [n, x] of [['advert', AD], ['email box', MAIL]]) ok(`${q.split('/')[1]}: the ${n} goes red`, run('x', GOOD, [], { [q]: x }).length === 1);
    ok('pregnancy-after-loss: "Start free" goes red', run('x', GOOD, [], { [AFTER]: FREE }).length === 1);
    ok('understanding-your-fertility: "Start free" may stay', run('x', GOOD, [], { [FERT]: FREE }).length === 0);
    ok('a quiet page needs no "who-you-can-talk-to" part', run('x', GOOD, [], { [AFTER]: '<p>Hello</p>' }).length === 0);
  } finally { fs.rmSync(t, { recursive: true, force: true }); }
  return bad;
}
let bad = process.argv.includes('--self-test') ? selfTest() : 0;
const fails = judge(ROOT, CHECKED, Date.now());
fails.forEach((f) => console.log('  FAIL ' + f));
console.log(fails.length || bad ? 'support-words: FAILED' : 'support-words: ok');
process.exit(fails.length || bad ? 1 : 0);
