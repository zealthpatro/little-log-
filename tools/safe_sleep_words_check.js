#!/usr/bin/env node
/* The cot stays flat and clear, and a young baby's fever line is 38, on every page and in the app's answers.
 *
 *   node tools/safe_sleep_words_check.js              judge this checkout
 *   node tools/safe_sleep_words_check.js --root=<dir> judge another tree
 *   node tools/safe_sleep_words_check.js --self-test  first prove that each rule can go red
 *
 * Three rules, read sentence by sentence over articles/ and app/ask-data.json:
 *   TILT   no sentence suggests raising, tilting or propping a cot mattress
 *          (level, not at an angle: safetosleep.nichd.nih.gov/safe-sleep/environment)
 *   UNDER  no sentence suggests putting a towel, blanket, noodle or wedge under the mattress or sheet
 *          (flat, no raised edges or sides: lullabytrust.org.uk/mattresses-and-bedding)
 *   FEVER  a limit for a baby under three months is 38 C
 *          (nhs.uk, When to get urgent medical help for babies and children under 5)
 * A sentence that says NOT to do it passes. Pages about the mother's own bed are named in ADULT. */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = (process.argv.find((a) => a.startsWith('--root=')) || '').slice(7) || path.join(__dirname, '..');
const ADULT = new Set(['sleep-in-pregnancy', 'pregnancy-heartburn-reflux']);

const NO = /\b(not|never|no|nothing|don't|avoid|avoided|unsafe|non-tilted|without|rather than)\b/i;
const THING = /\b(towels?|blankets?|noodles?|wedges?|pillows?|cushions?|books?|muslins?)\b/i;
const UNDER = /\b(under|underneath|beneath|below)\b[^,;:]{0,25}\b(mattress|sheet|cot|crib)\b/i;
const TILT = /\b(rais(e|es|ed|ing)|elevat\w+|tilt\w*|inclin\w+|prop(s|ped|ping)?)\b[^,;:]{0,45}\b(mattress|cot|crib|bassinet)\b|\b(mattress|cot|crib|bassinet)( surface)? (is|can be|should be) [^,;:]{0,15}\b(raised|elevated|tilted|inclined|propped)\b/i;
const YOUNG = /\b(under|younger than|below|less than)\s+(three|3) months\b/i;
const DEG = /\b(3[4-9]|4[01])(\.\d)?\s*(°\s*C?|degrees|C\b)/gi;

function judge(sentence) {
  const s = sentence.replace(/\s+/g, ' ').trim();
  const out = [];
  if (!NO.test(s)) {
    if (TILT.test(s)) out.push('TILT');
    if (THING.test(s) && UNDER.test(s) && !/\btuck/i.test(s)) out.push('UNDER');
  }
  /* a number belongs to the age it shares a clause with: "38 in a baby under three months, or 39 in an older baby" */
  s.split(/[,;()]/).forEach((c) => {
    if (YOUNG.test(c) && [...c.matchAll(DEG)].some((m) => parseFloat(m[1] + (m[2] || '')) !== 38)) out.push('FEVER');
  });
  return out;
}
const plain = (h) => h.replace(/<(script|style)(?![^>]*ld\+json)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<\/?(a|b|i|em|strong|span|sup|sub)\b[^>]*>/gi, '').replace(/<[^>]+>/g, '. ')
  .replace(/&deg;/g, '°').replace(/&#39;|&rsquo;|’/g, "'").replace(/&nbsp;/g, ' ');
const sentences = (t) => t.split(/(?<=[.!?])["')\]]*\s+|["\]}]\s*[,:}\]]|\n/);

function run() {
  const bad = [];
  let pages = 0, read = 0, flat = 0;
  const walk = (where, t) => sentences(t).forEach((s) => {
    read++;
    if (/\b(mattress|cot|crib)\b/i.test(s)) flat++;
    judge(s).forEach((rule) => bad.push({ rule, where, s: s.replace(/\s+/g, ' ').trim().slice(0, 220) }));
  });
  fs.readdirSync(path.join(ROOT, 'articles')).sort().forEach((slug) => {
    const f = path.join(ROOT, 'articles', slug, 'index.html');
    if (!fs.existsSync(f) || ADULT.has(slug)) return;
    pages++;
    walk('articles/' + slug, plain(fs.readFileSync(f, 'utf8')));
  });
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/ask-data.json'), 'utf8')).d;
  d.forEach((r) => { if (!ADULT.has(r.s)) (r.q || []).forEach((qa) => walk('app/ask-data.json ' + r.s, qa.join('. '))); });
  return { bad, pages, read, flat, answers: d.length };
}

let fail = 0;
const ok = (n, c, x) => { if (!c) fail++; console.log((c ? '  ok   ' : '  FAIL ') + n + (!c && x !== undefined ? '\n         ' + x : '')); };

if (process.argv.includes('--self-test')) {
  const red = [
    ['TILT', 'Slightly raising the head end of the mattress can help with drainage.'],
    ['TILT', 'You can also elevate one end of the cot a little.'],
    ['TILT', 'Put a towel there so the mattress surface is gently inclined.'],
    ['UNDER', 'Placing rolled towels under the mattress cover along the sides can give a slight sense of enclosure.'],
    ['UNDER', 'A pool noodle under the fitted sheet makes the cot feel smaller.'],
    ['FEVER', 'Call if your baby has a temperature above 38 degrees Celsius (36 degrees for babies under three months).'],
    ['FEVER', 'Call for a fever of 39°C in a baby under 3 months.'],
  ];
  red.forEach(([rule, s]) => ok(rule + ' is caught: ' + s.slice(0, 70), judge(s).includes(rule), JSON.stringify(judge(s))));
  ['Do not raise the head end, and never put a towel under the mattress.',
    'Tuck the blanket firmly under the mattress on three sides.',
    'Call for 38°C or above in a baby under 3 months, or 39°C or above in an older baby.',
    'Raising the head of the cot is not recommended.'].forEach((s) => ok('passes: ' + s.slice(0, 70), !judge(s).length, JSON.stringify(judge(s))));
}
const r = run();
ok('the articles and the answers were read (' + r.pages + ' pages, ' + r.answers + ' answers, ' + r.flat + ' sentences about a cot or mattress)', r.pages > 500 && r.answers > 300 && r.flat > 200);
ok('the cot stays flat and clear, and the young baby\'s line is 38', !r.bad.length, r.bad.map((b) => b.rule + '  ' + b.where + ': ' + b.s).join('\n         '));
console.log('SAFE-SLEEP-WORDS: ' + (fail ? 'FAIL' : 'PASS'));
process.exit(fail ? 1 : 0);
