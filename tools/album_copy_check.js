#!/usr/bin/env node
/* Album copy: what a parent reads in the Album follows DESIGN.md §A7 (29 Nov 2026 Album review, CEO item T51).
 *
 * The review's capture found three slips on screen:
 *   - "Biscuit ’s firsts are on": the name was bold and the possessive was not, so the pet bar's flex gap
 *     put a space between them
 *   - an em dash in the photo-prep hint ("A soft touch is plenty — the original is lovely too.")
 *   - an em dash in the pregnancy journey's subtitle
 *
 * This reads the Album's render functions out of app/index.html, drops comments, and checks:
 *   1. no em dash in any string the Album renders
 *   2. a possessive never sits outside the bold name it belongs to (</b>&rsquo;s or </b>'s)
 *
 *   node tools/album_copy_check.js              check this tree
 *   node tools/album_copy_check.js --self-test  stage each slip back in; each must go red
 */
'use strict';
const fs = require('fs');
const path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');

// Every function that draws part of the Album a parent reads (the tab, its three views, the sheets it opens).
const FNS = ['renderAlbum', 'renderPhotos', 'renderMemories', 'renderJourneyLibrary', 'renderPhotoPrep',
  'renderPregMoments', 'openGrowVideo', 'growStatus', 'growEntry'];

function body(src, name) {
  const start = src.indexOf('\nfunction ' + name + '(');
  if (start < 0) return null;
  let i = src.indexOf('{', start), depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  return null;
}
// Drop comments so a developer's em dash in a note never counts as copy.
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');

function check(src) {
  const errs = [];
  for (const fn of FNS) {
    const b = body(src, fn);
    if (!b) { errs.push(fn + ': not found (the probe is dead)'); continue; }
    const code = strip(b);
    const dash = code.match(/[^\n]{0,40}—[^\n]{0,40}/);
    if (dash) errs.push(fn + ': em dash in copy: "' + dash[0].trim() + '"');
    const poss = code.match(/<\/b>(?:&rsquo;|')s\b/);
    if (poss) errs.push(fn + ': a possessive outside its bold name: "' + poss[0] + '"');
  }
  return errs;
}

if (process.argv.includes('--self-test')) {
  let bad = 0;
  const red = (label, src) => { const e = check(src); if (e.length) console.log('  red  ' + label); else { bad++; console.log('  MISSED ' + label); } };
  red('the pet bar possessive outside the bold name',
    SRC.replace("<b>${escapeHtml(b.petName||'Your pet')}&rsquo;s</b> firsts are on", "<b>${escapeHtml(b.petName||'Your pet')}</b>&rsquo;s firsts are on"));
  red('the em dash back in the photo-prep hint',
    SRC.replace('A soft touch is plenty. The original is lovely too.', 'A soft touch is plenty — the original is lovely too.'));
  red('the em dash back in the pregnancy subtitle',
    SRC.replace("escapeHtml(togo):''}. The little moments on the way", "escapeHtml(togo):''} — the little moments on the way"));
  red('a render function renamed (the probe must notice)', SRC.replace('\nfunction renderPhotoPrep(', '\nfunction renderPhotoPrepX('));
  const clean = check(SRC);
  if (clean.length) { bad++; console.log('  this tree is not clean: ' + clean.join('; ')); }
  console.log(bad ? 'ALBUM-COPY SELF-TEST: FAIL' : 'ALBUM-COPY SELF-TEST: PASS, 4 breaks each went red');
  process.exit(bad ? 1 : 0);
}

const errs = check(SRC);
errs.forEach((e) => console.log('  FAIL ' + e));
console.log(errs.length ? 'album-copy: FAIL' : 'album-copy: PASS, ' + FNS.length + ' Album functions read');
process.exit(errs.length ? 1 : 0);
