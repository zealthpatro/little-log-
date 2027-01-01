/* The stack contract (DESIGN.md A3.2) in one copy: the four values, which elements are rows, headings and pairs, and
 * the reader that measures the page on screen. Two gates use it, so they cannot disagree about what a gap should be:
 *
 *   tools/stack_check.js     every tab, both themes, Today and the Home from before, at one fixed hour
 *   test/new-home.test.js    section hours: Today through the four parts of the day, in each state it has
 */
'use strict';
const BLOCK = 16, HEAD = 12, ROW = 8, COUPLED = 2, SLOP = 1;

// A row is a member of a list with its own rhythm. Row-to-row gets ROW; anything else gets BLOCK.
/* .tl-item and .td-more: on Today the day's entries stand on the page itself (under "Bo's day"), not inside a list box,
   and "Show 3 more from today" is the last row of that list. */
const ROWS = ['.ms-row', '.note-card', '.set-item', '.add-row', '.prof-card', '.bag-row', '.si-row', '.tl-item', '.td-more'];
// A heading labels the thing under it.
/* .greeting-sub is here because the greeting and its second line LABEL the screen: what follows them
   is content being introduced, not a sibling block, so it takes the heading gap. */
/* Today's two: its greeting labels the screen as the old second line did (with the painted scene beside it the top is
   a block and takes 16), and .td-day is the day's title with the day's totals beside it. */
/* A running nap's banner, the ten minutes its two corrections stand under it ("Fell asleep earlier", "Already finished"):
   the banner says what they correct, so it labels them. With nothing of its own under it the banner is a block. */
const HEADS = ['.sec-title', '.set-label', '.greeting-sub', '.td-top:not(:has(.td-scene))', '.td-day', '.active-banner:has(+ .td-nap)'];
/* Pairs that are ONE unit, so they sit at COUPLED distance. Each needs a reason: without one this list
   becomes the place violations go to be forgotten. */
const PAIRS = [
  ['.greeting', '.greeting-sub', 'a greeting and its own second line are one sentence'],
  ['.preg-card', 'div', 'the good-read card and its own "More good reads" link belong to each other'],
  ['.prof-cards', '.csub', 'the two care cards and the caption that says "tap either to update" are one unit'],
  ['.kp-months', '.kp-how', 'the monthly photos row and the line saying how to add one are one unit'],
  ['.td-back', '*', 'the way back to Today is the Log page\'s own link: a 44 px tap area with its words in the middle, so the room under the words is inside it'],
];

const AUDIT = `(function(rows, heads, pairs){
  var sc=document.getElementById('scroll');
  var wrap=sc.querySelector(':scope > .fade-in') || sc.firstElementChild;
  if(!wrap) return [];
  function name(n){ return n.tagName.toLowerCase()+(n.classList.length?'.'+[].slice.call(n.classList).join('.'):''); }
  function is(n, sels){ for(var i=0;i<sels.length;i++){ try{ if(n.matches(sels[i])) return true; }catch(e){} } return false; }
  var kids=[].slice.call(wrap.children).filter(function(n){ return n.getBoundingClientRect().height>2; });
  var out=[];
  for(var i=0;i<kids.length-1;i++){
    var a=kids[i], b=kids[i+1];
    var gap=Math.round(b.getBoundingClientRect().top - a.getBoundingClientRect().bottom);
    // Which of the four is this pair supposed to be?
    var kind='block';
    if(is(a,heads)) kind='head';
    else if(is(a,rows) && is(b,rows)) kind='row';
    for(var p=0;p<pairs.length;p++){
      try{ if(a.matches(pairs[p][0]) && b.matches(pairs[p][1])) { kind='pair'; break; } }catch(e){}
    }
    out.push({ from:name(a).slice(0,30), to:name(b).slice(0,30), gap:gap, kind:kind,
      inline: /margin/.test(a.getAttribute('style')||'') || /margin/.test(b.getAttribute('style')||'') });
  }
  return out;
})(ROWS, HEADS, PAIRS)`;

const code = AUDIT.replace('ROWS', JSON.stringify(ROWS)).replace('HEADS', JSON.stringify(HEADS))
  .replace('PAIRS', JSON.stringify(PAIRS.map((x) => [x[0], x[1]])));
const want = { block: BLOCK, head: HEAD, row: ROW, pair: COUPLED };
// Of the gaps the reader returned, the ones that are not what the contract says, each with what it should be.
const offContract = (gaps) => gaps.filter((g) => Math.abs(g.gap - want[g.kind]) > SLOP).map((g) => Object.assign({ want: want[g.kind] }, g));

module.exports = { BLOCK, HEAD, ROW, COUPLED, SLOP, ROWS, HEADS, PAIRS, AUDIT, code, want, offContract };
