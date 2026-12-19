/* Does every word on the marketing site clear WCAG AA against the ground it actually sits on?
 *
 *   node tools/marketing_contrast_check.js [http://localhost:8080]
 *   node tools/marketing_contrast_check.js --self-test     prove the predicate can go red
 *
 * WHY THIS EXISTS. On 2026-09-08 every light-band eyebrow and every .hx-more link on the site
 * measured 2.89:1, and white on the primary CTA measured 2.99:1. Both under the 4.5 that normal
 * text needs. The colour was --h-accent #C97FA0 doing two jobs with opposite pressures: text on
 * cream, and a fill under white text. Nothing measured either, so both had been red since the day
 * they shipped. The fix was one token, #96496C, which clears every surface as text (worst case
 * 4.77 on --h-cream3) and clears the CTA as a fill (6.06). This gate is what stops the next accent
 * change, or the next "lighter pink looks nicer", from quietly undoing that.
 *
 * WHAT IT MEASURES. Computed colour of every visible text element versus the EFFECTIVE background:
 * the first non-transparent ancestor background, alpha-composited over the page body. Not the
 * token, not the stylesheet, the pixels the person gets. Large text (>= 24px, or >= 18.66px at
 * weight >= 700) is held to 3.0 per WCAG; everything else to 4.5.
 *
 * WHAT IT DOES NOT MEASURE, said plainly. Text over images or gradients, where "the background" is
 * not a colour; those are skipped and counted, never passed. And it cannot see anti-aliasing or a
 * font's weight rendering, so it is a floor, not a design review.
 *
 * AND, ON /pricing/ AND /faq/, THE FOUNDER'S TAX AND PRICE LINES (16 Dec 2026). claims_truth_check.py
 * says which lines each page must show (NEEDS); this reads them as Chrome renders the page, where CSS
 * can hide them, and stages each way of hiding red on every run (see linesMissing below). The medicine
 * line (MED_NEEDS, 17 Dec 2026) comes with them, and so does UNBUILT: on every page, each Pro extra not
 * built yet shows its own "Coming soon", in sentence case (see labelsMissing below). And COPYRIGHT ("© RAS Inc.",
 * rule 10, 18 Dec 2026) is painted in the last footer of every page here, with display:none, opacity:0 and a later
 * footer each staged red, and a footer nested in the last one staged green.
 */
const path = require('path');

const BASE = process.argv.find((a) => a.startsWith('http')) || 'http://localhost:8080';
const SELFTEST = process.argv.includes('--self-test');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PAGES = ['/', '/pregnancy/', '/features/', '/how-it-works/', '/why/', '/pricing/', '/faq/', '/vaccination-schedule/in/',
  /* The trust pages. On 2026-11-16 an audit measured "Start free" here at 1.07:1: these five loaded
     site.css alone, and site.css borrows every token (--pink, --ink, the fonts) from vax.css. The
     gate never visited them, so it stayed green the whole time. */
  '/privacy/', '/about/', '/terms/', '/refund/', '/contact/'];
/* The four selectors that were red, named so their status is legible in the output rather than
   buried in a count. */
const NAMED = ['.hx-eyebrow', '.hx-more a', '.nav-cta', '.hero-cta', '.hx-bigcta'];

let pass = 0, fail = 0;
const ok = (m) => { pass++; console.log('  ok   ' + m); };
const bad = (m) => { fail++; console.log('  FAIL ' + m); };

/* THE LINES A PRICE PAGE MUST SHOW, AS CHROME SHOWS THEM. claims_truth_check.py's NEEDS (the founder's tax and price
   lines on /pricing/, the tax line in the FAQ's answer to the Pro question) is read from the markup in the claims
   gate, which cannot see CSS. A class or a style that hides a line is only seen here, so this gate, which already
   loads both pages, reads them again where a family reads them. --needs prints NEEDS; this never keeps its own copy. */
function readNeeds() {
  const r = require('child_process').spawnSync('python3', [path.join(__dirname, 'claims_truth_check.py'), '--needs'], { encoding: 'utf8' });
  try { const n = JSON.parse(r.stdout); return n && n.question && Object.keys(n.pages || {}).length ? n : null; } catch (e) { return null; }
}
/* Run in the page. Every <details> is opened first (a closed one counts as shown: one tap opens it). A line is shown
   where the innerText of the page, or of each answer to the question, holds it (innerText leaves out what
   display:none and visibility:hidden hide), the smallest element holding it has a box and is not transparent
   (checkVisibility), and its words are painted where a reader can see them (painted, below). Returns what is missing:
   an empty list is a pass. */
function linesMissing(need, question) {
  const norm = (s) => String(s || '').replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  for (const d of document.querySelectorAll('details')) d.open = true;
  /* The words under el a reader can see: each text node whose element Chrome shows (checkVisibility) at 10px or more,
     with no clip or clip-path from it up to the root, whose boxes have real size, sit inside the document, and are not
     cut away by a box that hides its overflow. The visually-hidden (sr-only) pattern, an off-screen position, a negative
     text-indent, transform:scale(0) and a font-size:0 or opacity:0 span inside the line each fail one of these. */
  const root = document.documentElement, W = Math.max(root.scrollWidth, root.clientWidth), H = Math.max(root.scrollHeight, root.clientHeight);
  const painted = (el) => {
    let out = '';
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t; (t = w.nextNode());) {
      const p = t.parentElement;
      if (!p || p.closest('script,style,template,noscript')) continue;
      const r = document.createRange();
      r.selectNodeContents(t);
      const rects = [...r.getClientRects()];
      let ok = rects.length > 0 && p.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && parseFloat(getComputedStyle(p).fontSize) >= 10;
      for (const b of ok ? rects : []) if (b.width < 1 || b.height < 1 || b.right + scrollX <= 0 || b.bottom + scrollY <= 0 || b.left + scrollX >= W || b.top + scrollY >= H) ok = false;
      for (let n = p; ok && n && n !== root; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.clipPath !== 'none' || (cs.clip && cs.clip !== 'auto')) ok = false;
        else if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
          const box = n.getBoundingClientRect();
          for (const b of rects) if (Math.min(b.right, box.right) - Math.max(b.left, box.left) < b.width / 2 || Math.min(b.bottom, box.bottom) - Math.max(b.top, box.top) < b.height / 2) ok = false;
        }
      }
      out += ok ? t.data : ' ';
    }
    return norm(out);
  };
  const seen = (el, line) => {
    if (getComputedStyle(el).display !== 'contents' && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    if (!norm(el.innerText).includes(line)) return false;
    const kids = [...el.children].filter((k) => norm(k.innerText).includes(line));
    return kids.length ? kids.some((k) => seen(k, line)) : painted(el).includes(line);
  };
  const miss = [];
  for (const [where, line] of need) {
    if (where === 'page') {
      if (!seen(document.body, line)) miss.push('the page does not show "' + line.slice(0, 48) + '..."');
      continue;
    }
    if (where === 'footer') {  // rule 10's COPYRIGHT, in the last footer that sits in no other footer (claims' last to close)
      const feet = [...document.querySelectorAll('footer')].filter((f) => !f.parentElement || !f.parentElement.closest('footer'));
      if (!feet.length || !seen(feet[feet.length - 1], line)) miss.push('the last footer does not show "' + line + '"');
      continue;
    }
    const asked = [...document.querySelectorAll('dt')].filter((dt) => norm(dt.textContent) === question);
    if (!asked.length) miss.push('no <dt> reads "' + question + '"');
    for (const dt of asked) {
      const dd = dt.nextElementSibling;
      if (!dd || dd.tagName !== 'DD' || !seen(dd, line)) miss.push('an answer to "' + question + '" does not show "' + line.slice(0, 48) + '..."');
    }
  }
  return miss;
}
/* Run in the page. Each extra in claims_truth_check.py's UNBUILT, wherever the page shows it, shows "Coming soon" (or
   "coming soon") right after it: innerText leaves out what display:none and visibility:hidden hide and applies
   text-transform, so a tag a stylesheet hides or shouts in capitals is missing here. A "coming soon" that has no box or
   is transparent (checkVisibility) is missing too. Returns { seen, miss }: how many names were read, and what is wrong. */
function labelsMissing(unbuilt) {
  const norm = (s) => String(s || '').replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  for (const d of document.querySelectorAll('details')) d.open = true;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const name = new RegExp(unbuilt.map((n) => '\\b' + esc(n.endsWith('s') ? n.slice(0, -1) : n).replace(/[ -]+/g, '[\\s-]+') + 's?\\b').join('|'), 'gi');
  const text = norm(document.body.innerText), miss = [];
  let seen = 0;
  for (let m; (m = name.exec(text));) {
    seen++;
    if (!/^\W{0,4}[Cc]oming soon\b/.test(text.slice(m.index + m[0].length))) {
      miss.push('"' + m[0] + '" shows without its own "Coming soon": "' + text.slice(Math.max(0, m.index - 24), m.index + m[0].length + 24) + '"');
    }
  }
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let t; (t = w.nextNode());) {
    const el = t.parentElement;
    if (!/coming soon/i.test(t.data) || !el || el.closest('script,style,template,noscript')) continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) miss.push('a "coming soon" is in the page but not shown: "' + norm(t.data).slice(0, 40) + '"');
  }
  return { seen, miss };
}
/* Run in the page: one way of hiding a line, staged on the real page. Returns false when the stage does not apply.
   'class' gives the line's element a class whose rule is css (display:none when none is given); 'word' puts frag, words
   of the line (the tax line's "the EU," when none is given), in a span styled css (display:none when none is given). */
function stageHiding(kind, line, question, frag, css) {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  let el = document.body;  // the smallest element whose text holds the line, outside script, style and template
  for (let k; (k = [...el.children].find((c) => !/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(c.tagName) && norm(c.textContent).includes(line)));) el = k;
  const dd = [...document.querySelectorAll('dt')].filter((dt) => norm(dt.textContent) === question).map((dt) => dt.nextElementSibling)[0];
  if (kind === 'class') { const s = document.createElement('style'); s.textContent = '.fine{' + (css || 'display:none') + '}'; document.head.appendChild(s); el.classList.add('fine'); }
  else if (kind === 'style') el.setAttribute('style', 'display:none');
  else if (kind === 'opacity') el.setAttribute('style', 'opacity:0');
  else if (kind === 'word') {  // two words of the line in a span that shows nothing: the rest of it still shows
    const f = frag || 'the EU,';
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let t;
    while ((t = w.nextNode()) && !t.data.includes(f));
    if (!t) return false;
    const r = document.createRange(), sp = document.createElement('span');
    r.setStart(t, t.data.indexOf(f));
    r.setEnd(t, t.data.indexOf(f) + f.length);
    sp.setAttribute('style', css || 'display:none');
    r.surroundContents(sp);
  }
  else if (kind === 'details') { const d = document.createElement('details'); d.innerHTML = '<summary>More</summary>'; el.replaceWith(d); d.appendChild(el); }
  else if (kind === 'answer' && dd) dd.setAttribute('style', 'display:none');
  else if (kind === 'second') { const dl = document.createElement('dl'); dl.innerHTML = '<dt></dt><dd>Pro is $9/month.</dd>'; dl.firstChild.textContent = question; el.parentElement.appendChild(dl); }
  else return false;
  return el !== document.body;
}

/* The predicate, kept pure so --self-test can hit it with known numbers. */
function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(fg, bg) {
  const a = luminance(fg), b = luminance(bg);
  return +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2);
}
function needed(px, weight) { return (px >= 24 || (px >= 18.66 && weight >= 700)) ? 3.0 : 4.5; }

if (SELFTEST) {
  console.log('\nself-test: the predicate against numbers we already know\n');
  const oldPink = [201, 127, 160], newPlum = [150, 73, 108], cream = [253, 251, 246], white = [255, 255, 255];
  const r1 = ratio(oldPink, cream);
  ok(`old accent on cream computes ${r1} (independently measured 2.89)`) ; if (Math.abs(r1 - 2.89) > 0.02) bad('predicate disagrees with the measured 2.89');
  if (r1 < needed(12, 800)) ok('and a 12px eyebrow in it is judged a failure'); else bad('a 2.89 eyebrow was judged fine, predicate broken');
  const r2 = ratio(white, oldPink);
  if (r2 < needed(15, 800)) ok(`white on the old accent (${r2}) fails a 15px bold button`); else bad('white on 2.99 passed');
  /* The large-text rule, asserted on the thresholds themselves rather than on a colour that happens
     to sit at 2.99: WCAG large is >= 24px, or >= 18.66px at weight >= 700, and it needs 3.0 not 4.5. */
  if (needed(24, 400) === 3.0 && needed(18.66, 700) === 3.0) ok('large text is held to 3.0'); else bad('large-text thresholds wrong');
  if (needed(18, 700) === 4.5 && needed(23.9, 400) === 4.5 && needed(15, 800) === 4.5) ok('and anything smaller to 4.5'); else bad('normal-text threshold wrong');
  const r3 = ratio(newPlum, cream);
  if (r3 >= 4.5) ok(`the new accent on cream is ${r3}, clear`); else bad('new accent fails its own gate');
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('MARKETING-CONTRAST: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
}

(async () => {
  console.log('\nmarketing contrast: the pixels, not the tokens · ' + BASE + '\n');
  const puppeteer = require(path.join(__dirname, 'node_modules', 'puppeteer-core'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  let worst = { r: 99 }, measured = 0, skipped = 0;
  const namedSeen = {};
  /* Two widths. The phone is where most parents read this; the desktop pass exists because some
     elements (.hx-bigcta among them) only render wide, and a gate that never sees them cannot fail them. */
  const VIEWS = [{ w: 375, h: 812, mobile: true }, { w: 1280, h: 900, mobile: false }];
  const NEEDS = readNeeds();
  if (!NEEDS) bad('claims_truth_check.py --needs gave no lines, so no price page was read for them');
  if (NEEDS && !(NEEDS.unbuilt || []).length) bad('claims_truth_check.py --needs gave no UNBUILT, so no "Coming soon" was read');
  /* Rule 10's COPYRIGHT ("© RAS Inc."), which claims_truth_check.py finds in each page's last footer from the markup: here
     it must be painted there, on every page at both widths, where a stylesheet could hide it. */
  const COPY = NEEDS && NEEDS.lines && NEEDS.lines.copyright;
  if (NEEDS && !COPY) bad('claims_truth_check.py --needs gave no copyright line, so no footer was read for it');
  let linesRead = 0, footersRead = 0;
  const labelsSeen = {};
  for (const v of VIEWS) for (const p0 of PAGES) {
    const p = p0 + (v.mobile ? '' : ' @1280');
    await page.setViewport({ width: v.w, height: v.h, deviceScaleFactor: 1, isMobile: v.mobile, hasTouch: v.mobile });
    const res = await page.goto(BASE + p0, { waitUntil: 'networkidle2', timeout: 45000 });
    if (!res || res.status() !== 200) { bad(`${p} did not load (${res && res.status()})`); continue; }
    await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
    const out = await page.evaluate((NAMED) => {
      const parse = (c) => { const m = String(c).match(/[\d.]+/g); return m ? m.slice(0, 4).map(Number) : null; };
      const bodyBg = parse(getComputedStyle(document.body).backgroundColor) || [255, 255, 255, 1];
      /* Effective background: walk up until a non-transparent colour; composite alpha over what is
         beneath. A background-image anywhere on the way up means "not a colour": skip, count. */
      const effBg = (el) => {
        let stack = [];
        for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
          const cs = getComputedStyle(n);
          if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;
          const c = parse(cs.backgroundColor);
          if (c && (c[3] === undefined || c[3] > 0)) { stack.push(c); if (c[3] === undefined || c[3] >= 1) break; }
        }
        let bg = bodyBg.slice(0, 3);
        for (const c of stack.reverse()) { const a = c[3] === undefined ? 1 : c[3]; bg = bg.map((v, i) => Math.round(c[i] * a + v * (1 - a))); }
        return bg;
      };
      const rows = [], named = {};
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const seen = new Set();
      let t;
      while ((t = walker.nextNode())) {
        if (!t.nodeValue.trim()) continue;
        const el = t.parentElement; if (!el || seen.has(el)) continue; seen.add(el);
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
        if (el.closest('[aria-hidden="true"]')) continue;   // decorative, exempt under WCAG 1.4.3
        const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
        const fg = parse(cs.color); if (!fg || (fg[3] !== undefined && fg[3] === 0)) continue;
        const bg = effBg(el);
        const px = parseFloat(cs.fontSize), w = parseInt(cs.fontWeight, 10) || 400;
        /* Every matching selector, not the first: .hx-bigcta and .hero-cta sit on ONE element, and
           first-match left .hx-bigcta "never seen" while it was measured under the other name. */
        const tags = NAMED.filter((sel) => el.matches(sel) || el.closest(sel));
        rows.push({ fg: fg.slice(0, 3), bg, px, w, tags, txt: t.nodeValue.trim().slice(0, 28) });
      }
      return rows;
    }, NAMED);

    let pageWorst = { r: 99 }, pageFails = [];
    for (const row of out) {
      if (!row.bg) { skipped++; continue; }
      measured++;
      const r = ratio(row.fg, row.bg), need = needed(row.px, row.w);
      for (const tg of row.tags) { namedSeen[tg] = namedSeen[tg] || { min: 99, n: 0 }; namedSeen[tg].n++; namedSeen[tg].min = Math.min(namedSeen[tg].min, r); }
      if (r < pageWorst.r) pageWorst = { r, need, ...row };
      if (r < need) pageFails.push(`${r} < ${need} "${row.txt}" ${row.px}px/${row.w}${row.tags.length ? ' ' + row.tags.join(',') : ''}`);
    }
    if (pageWorst.r < worst.r) worst = { page: p, ...pageWorst };

    /* The keyboard focus ring (SC 1.4.11, 3:1 against what is next to it). A real Tab press, so
       :focus-visible applies; the ring sits OUTSIDE the element, so it is judged against the
       element's surroundings, not its own fill. On 2026-11-16 it was --pump #C97FA0 at ~2.9 on cream. */
    await page.keyboard.press('Tab');
    const ring = await page.evaluate(() => {
      const parse = (c) => { const m = String(c).match(/[\d.]+/g); return m ? m.slice(0, 4).map(Number) : null; };
      const el = document.activeElement; if (!el || el === document.body) return null;
      const cs = getComputedStyle(el);
      if (cs.outlineStyle === 'none' || !parseFloat(cs.outlineWidth)) return { none: true, tag: el.tagName };
      let bg = parse(getComputedStyle(document.body).backgroundColor) || [255, 255, 255];
      for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && (c[3] === undefined || c[3] >= 1)) { bg = c; break; }
      }
      return { fg: parse(cs.outlineColor).slice(0, 3), bg: bg.slice(0, 3), txt: (el.textContent || '').trim().slice(0, 20) };
    });
    if (!ring) bad(`${p} Tab focused nothing`);
    else if (ring.none) bad(`${p} the first focused ${ring.tag} shows no outline`);
    else { const rr = ratio(ring.fg, ring.bg); if (rr >= 3) ok(`${p} focus ring ${rr}:1 on "${ring.txt}"`); else bad(`${p} focus ring ${rr} < 3 on "${ring.txt}"`); }
    if (pageFails.length) bad(`${p} ${pageFails.length} below AA: ${pageFails.slice(0, 3).join(' · ')}`);
    else ok(`${p} every measured text clears AA (worst ${pageWorst.r} "${pageWorst.txt}")`);
    const need = NEEDS && NEEDS.pages[p0];
    if (need) {
      linesRead++;
      const miss = await page.evaluate(linesMissing, need, NEEDS.question);
      if (miss.length) bad(`${p} ${miss.join('; ')}`);
      else ok(`${p} shows the ${need.length} line${need.length > 1 ? 's' : ''} claims_truth_check.py's NEEDS asks for`);
    }
    if (COPY) {
      footersRead++;
      const miss = await page.evaluate(linesMissing, [['footer', COPY]], NEEDS.question);
      if (miss.length) bad(`${p} ${miss.join('; ')}`);
      else ok(`${p} shows "${COPY}" in its last footer`);
    }
    if (NEEDS && (NEEDS.unbuilt || []).length) {
      const l = await page.evaluate(labelsMissing, NEEDS.unbuilt);
      labelsSeen[p0] = (labelsSeen[p0] || 0) + l.seen;
      if (l.miss.length) bad(`${p} ${l.miss.slice(0, 3).join('; ')}`);
      else if (l.seen) ok(`${p} shows each of the ${l.seen} extras not built yet with its own "Coming soon"`);
    }
  }
  /* Paired, so a green run cannot be one that read no name: /pricing/ lists every extra in UNBUILT, at both widths. */
  if (NEEDS && (NEEDS.unbuilt || []).length) {
    const want = NEEDS.unbuilt.length * VIEWS.length;
    if ((labelsSeen['/pricing/'] || 0) >= want) ok(`the extras not built yet were read with their labels on /pricing/ ${labelsSeen['/pricing/']} times (at least ${want})`);
    else bad(`the extras not built yet were read on /pricing/ ${labelsSeen['/pricing/'] || 0} times, not at least ${want}`);
  }

  /* Paired, so a green run cannot be one that read no page for its lines: every NEEDS page, at both widths. */
  if (NEEDS) {
    const want = Object.keys(NEEDS.pages).length * VIEWS.length;
    if (linesRead === want) ok(`the lines NEEDS asks for were read on ${linesRead} page views (${Object.keys(NEEDS.pages).join(', ')} at two widths)`);
    else bad(`the lines NEEDS asks for were read on ${linesRead} page views, not ${want}: a NEEDS page is missing from PAGES`);
  }
  /* Paired, so a green run cannot be one that read no footer: every page, at both widths. */
  if (COPY) {
    const want = PAGES.length * VIEWS.length;
    if (footersRead === want) ok(`"${COPY}" was read in the last footer on ${footersRead} page views`);
    else bad(`"${COPY}" was read in the last footer on ${footersRead} page views, not ${want}`);
  }

  /* Each way of hiding a line staged on the real page, in Chrome: each red. A check that read the markup (textContent)
     would pass them all. A closed <details> stays green: one tap opens it. */
  const TAX = NEEDS && ((NEEDS.pages['/faq/'] || []).find(([w]) => w === 'answer') || [])[1];
  if (NEEDS && !TAX) bad('NEEDS has no answer line for /faq/, so the hiding stages have no line to hide');
  if (TAX) {
    console.log('\nthe lines NEEDS asks for, each way of hiding them staged in Chrome');
    await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
    /* The visually-hidden pattern a site keeps for screen readers: in the page, out of sight. */
    const SR_ONLY = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0';
    const US = 'any sales tax where you live is added.';
    for (const [p0, kind, red, label, frag, css] of [
      ['/pricing/', 'class', true, 'the tax line given a class a stylesheet hides (.fine{display:none})'],
      ['/pricing/', 'style', true, 'the tax line with style="display:none"'],
      ['/pricing/', 'opacity', true, 'the tax line at opacity:0'],
      ['/pricing/', 'word', true, 'two words of the tax line in a span with display:none'],
      ['/pricing/', 'details', false, 'the tax line inside a closed <details>'],
      ['/pricing/', 'class', true, 'the tax line given the visually-hidden (sr-only) class', null, SR_ONLY],
      ['/pricing/', 'class', true, 'the tax line moved off-screen (position:absolute;left:-9999px)', null, 'position:absolute;left:-9999px'],
      ['/pricing/', 'class', true, 'the tax line cut away by clip-path:inset(50%)', null, 'clip-path:inset(50%)'],
      /* nowrap keeps the line in the document's height, so only the box that hides its overflow cuts it away */
      ['/pricing/', 'class', true, 'the tax line on one line in a 1px box that hides its overflow, no clip', null, 'display:block;width:1px;height:1px;overflow:hidden;white-space:nowrap'],
      ['/pricing/', 'class', true, 'the tax line pushed out by text-indent:-9999px, alone in its box', null, 'text-indent:-9999px;white-space:nowrap;overflow:visible'],
      ['/pricing/', 'class', true, 'the tax line at transform:scale(0)', null, 'display:inline-block;transform:scale(0)'],
      ['/pricing/', 'word', true, 'the US sentence of the tax line in a span at font-size:0', US, 'font-size:0'],
      ['/pricing/', 'word', true, 'the US sentence of the tax line in a span at opacity:0', US, 'opacity:0'],
      ['/pricing/', 'word', true, 'the US sentence of the tax line in a span at font-size:6px', US, 'font-size:6px'],
      ['/faq/', 'answer', true, 'the answer to the Pro question with style="display:none"'],
      ['/faq/', 'class', true, 'the tax line in the answer to the Pro question given the sr-only class', null, SR_ONLY],
      ['/faq/', 'second', true, 'a second Pro question whose answer has no tax line']]) {
      await page.goto(BASE + p0, { waitUntil: 'networkidle2', timeout: 45000 });
      if (!(await page.evaluate(stageHiding, kind, TAX, NEEDS.question, frag || null, css || null))) { bad(`staged ${p0} ${label}: the stage does not apply`); continue; }
      const miss = await page.evaluate(linesMissing, NEEDS.pages[p0], NEEDS.question);
      if (red ? miss.length : !miss.length) ok(`staged ${p0} ${label}: ${red ? 'RED' : 'green'}`);
      else bad(`staged ${p0} ${label}: ${red ? 'stayed green' : 'went red: ' + miss.join('; ')}`);
    }
  }

  /* The medicine line, hidden each way, red for the medicine line itself (not for another line hidden with it). */
  const MED = NEEDS && NEEDS.lines && NEEDS.lines.medicine;
  if (NEEDS && !MED) bad('--needs gave no medicine line, so its hiding stages have no line to hide');
  if (MED) {
    console.log('\nthe medicine line, each way of hiding it staged in Chrome');
    for (const [p0, kind, frag, label] of [
      ['/pricing/', 'class', null, 'the medicine line given a class a stylesheet hides (.fine{display:none})'],
      ['/pricing/', 'opacity', null, 'the medicine line at opacity:0'],
      ['/faq/', 'word', 'always stay', 'two words of the medicine line, in the answer to the Pro question, in a span with display:none']]) {
      await page.goto(BASE + p0, { waitUntil: 'networkidle2', timeout: 45000 });
      if (!(await page.evaluate(stageHiding, kind, MED, NEEDS.question, frag))) { bad(`staged ${p0} ${label}: the stage does not apply`); continue; }
      const miss = (await page.evaluate(linesMissing, NEEDS.pages[p0], NEEDS.question)).filter((m) => m.includes(MED.slice(0, 48)));
      if (miss.length) ok(`staged ${p0} ${label}: RED`);
      else bad(`staged ${p0} ${label}: stayed green`);
    }
  }

  /* The operator's line hidden in its footer, or left in a footer that is no longer the last: each red. A footer nested
     in the last one (a source note) is not the last footer, as in claims_truth_check.py: green. */
  if (COPY) {
    console.log('\nthe operator\'s line in the last footer, each way of losing it staged in Chrome');
    for (const [p0, kind, red, label] of [
      ['/about/', 'style', true, 'the line with style="display:none"'],
      ['/pricing/', 'class', true, 'the line given a class a stylesheet hides (.fine{display:none})'],
      ['/vaccination-schedule/in/', 'opacity', true, 'the line at opacity:0'],
      ['/faq/', 'later', true, 'a later footer after it, without the line'],
      ['/terms/', 'nested', false, 'a footer nested in the last one, without the line']]) {
      await page.goto(BASE + p0, { waitUntil: 'networkidle2', timeout: 45000 });
      const applied = kind === 'later' || kind === 'nested'
        ? await page.evaluate((nested) => {
          const f = document.createElement('footer'), feet = document.querySelectorAll('footer');
          f.textContent = 'More links';
          (nested ? feet[feet.length - 1] : document.body).appendChild(f);
          return true;
        }, kind === 'nested')
        : await page.evaluate(stageHiding, kind, COPY, NEEDS.question, null, null);
      if (!applied) { bad(`staged ${p0} ${label}: the stage does not apply`); continue; }
      const miss = await page.evaluate(linesMissing, [['footer', COPY]], NEEDS.question);
      if (red ? miss.length : !miss.length) ok(`staged ${p0} ${label}: ${red ? 'RED' : 'green'}`);
      else bad(`staged ${p0} ${label}: ${red ? 'stayed green' : 'went red: ' + miss.join('; ')}`);
    }
  }

  /* The "Coming soon" tags, hidden or shouted by a stylesheet: each red. */
  if (NEEDS && (NEEDS.unbuilt || []).length) {
    console.log('\nthe "Coming soon" labels, each way of losing them staged in Chrome');
    for (const [css, label] of [['.tag-soon{display:none}', 'every tag hidden (display:none)'],
      ['.tag-soon{opacity:0}', 'every tag transparent (opacity:0)'], ['.tag-soon{text-transform:uppercase}', 'every tag shouted in capitals']]) {
      await page.goto(BASE + '/pricing/', { waitUntil: 'networkidle2', timeout: 45000 });
      await page.addStyleTag({ content: css });
      const l = await page.evaluate(labelsMissing, NEEDS.unbuilt);
      if (l.seen && l.miss.length) ok(`staged /pricing/ ${label}: RED`);
      else bad(`staged /pricing/ ${label}: stayed green (${l.seen} names read)`);
    }
  }

  console.log('\nthe four that were red on 2026-09-08, by name');
  for (const sel of NAMED) {
    const s = namedSeen[sel];
    if (!s) { bad(`${sel} was never seen on any page, so it is not being measured`); continue; }
    if (s.min >= 4.5) ok(`${sel} clears 4.5 everywhere (${s.n} seen, worst ${s.min})`);
    else bad(`${sel} worst ${s.min} across ${s.n} seen`);
  }

  /* Paired, so a green run cannot be a run that measured nothing. */
  console.log('');
  if (measured > 600) ok(`${measured} text elements measured across ${PAGES.length} pages at two widths, ${skipped} over images skipped`);
  else bad(`only ${measured} elements measured, this run did not see the site`);
  ok(`site-wide worst ${worst.r} on ${worst.page} "${worst.txt}"`);

  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  console.log('MARKETING-CONTRAST: ' + (fail ? 'FAIL' : 'PASS') + '\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('threw:', e); process.exit(1); });
