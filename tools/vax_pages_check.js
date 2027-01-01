#!/usr/bin/env node
/* Every row of a vaccine schedule page counts the age it names: "2 months (from 6 weeks)" is two months after the
 * birthday, not six weeks. Pages are written by tools/gen_vax_country.py, or by hand; vax.js does the counting.
 *   node tools/vax_pages_check.js */
'use strict';
const fs = require('fs'), path = require('path');
const DIR = path.join(__dirname, '..', 'vaccination-schedule');

/* the attribute a label asks for, its notes in brackets aside; a range counts from its start */
function wanted(label) {
  const s = label.replace(/<[^>]*>/g, '').replace(/\([^)]*\)/g, '').toLowerCase();
  if (/birth/.test(s)) return 'months=0';
  const w = /(\d+)[^a-z]*weeks?/.exec(s); if (w) return 'weeks=' + w[1];
  const y = /(\d+)[^a-z]*years?/.exec(s), m = /(\d+)[^a-z]*months?/.exec(s);
  return y || m ? 'months=' + ((y ? +y[1] * 12 : 0) + (m ? +m[1] : 0)) : null;
}
function read(html) {
  const rows = [...html.matchAll(/<tr data-(weeks|months)="(\d+)"[^>]*>\s*<td class="age">([\s\S]*?)<\/td>/g)];
  return { n: rows.length, bad: rows.filter((r) => wanted(r[3]) !== r[1] + '=' + r[2]).map((r) => '"' + r[3] + '" counts ' + r[2] + ' ' + r[1]) };
}
let bad = 0, seen = 0;
const ok = (n, c, x) => { if (!c) bad++; console.log((c ? '  ok   ' : '  FAIL ') + n + (c || x === undefined ? '' : ' ' + JSON.stringify(x))); };
const row = (a, l) => read('<tr ' + a + '><td class="age">' + l + '</td>').bad.length;
ok('six weeks counted for "2 months" is red', row('data-weeks="6"', '2 months') === 1);
ok('six weeks counted for "2 months (from 6 weeks)" is red', row('data-weeks="6"', '2 months <small>(from 6 weeks)</small>') === 1);
ok('two months counted for it is green', row('data-months="2"', '2 months <small>(from 6 weeks)</small>') === 0);
ok('a label with no age in it is red', row('data-months="2"', 'soon') === 1);
for (const c of fs.readdirSync(DIR).filter((d) => fs.existsSync(path.join(DIR, d, 'index.html')))) {
  const html = fs.readFileSync(path.join(DIR, c, 'index.html'), 'utf8'), r = read(html), all = (html.match(/<tr data-/g) || []).length;
  seen++; ok(c + ': ' + r.n + ' rows, each counts the age it names', r.n >= 3 && r.n === all && !r.bad.length, r.bad.length ? r.bad : { read: r.n, rows: all });
}
ok('every country was read', seen >= 10, seen);
console.log(bad ? 'VAX-PAGES: FAIL' : 'VAX-PAGES: PASS'); process.exit(bad ? 1 : 0);
