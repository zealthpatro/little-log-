#!/usr/bin/env node
/* The craft gate: the mechanical tells of agent-made copy and CSS, which Cubby's other gates do not catch.
 *
 *   node tools/craft_check.js                    check the tree, then print the baselined debt by check
 *   node tools/craft_check.js --self-test        a CONTROL run of the real tree first, then every check
 *                                                staged red and every brand ruling staged green, in scratch
 *   node tools/craft_check.js --write-baseline   lower the ratchet ceilings to today's counts (never raises)
 *   node tools/craft_check.js --root <dir>       check another tree (a copy, a fixture)
 *   node tools/craft_check.js --baseline <file>  read the ceilings from another file
 *
 * WHY. The voice rules are written down (DESIGN.md A1 and A7, design/MARKETING-SYSTEM.md, CLAUDE.md,
 * CONTENT.md: no em dashes, sentence case, warm and brief), but before this file nothing read the marketing
 * site or the article library against them, and nothing read the app's toasts outside one sheet at a time.
 * An agent writing quickly leaves the same marks every time: the em dash and its stand-ins, stacked
 * exclamation marks, buzzwords, chatbot residue, stock openers, "learn more" links, placeholder text left
 * on a live page, unsourced crowd claims, gradient text, neon glows, hover zoom, focus rings thrown away,
 * 100vw widths, transition:all and endless pulsing. This gate is static, uses only node builtins (and the
 * repo's own tools/js_scan.js), and reads HTML, CSS and the string literals of the shipped JS (a small
 * tokenizer skips comments and regex literals), and the string literals written inside the app's segRow and
 * chipRow calls, where their labels are written.
 *
 * THE BRAND IS EXEMPT BY NAME. These are Cubby, not slop, and no check here may flag them; the self-test
 * stages each one and requires green:
 *   - Fraunces display serif, its italic accents included; Nunito Sans at 600 to 800
 *   - cream and honey surfaces (--bg #F4EEE3) and warm linear-gradient washes
 *   - the category colours (feed #E29A3B, sleep #5E6AA8, diaper #56A08E, pump #C97FA0, note #9A8C6E) on
 *     chips, tiles and chart lines; tinted icon chips; radii from 14 to 30px; the 480px centred app shell
 *   - greetings in headings; emoji inside moments, milestones, toasts and share cards
 *   - founder ruling 2026-11-26, kept as brand: small uppercase letter-spaced labels, "time · who"
 *     middle-dot meta lines, eyebrow and kicker text above marketing headings (.hx-eyebrow, .eyebrow), and
 *     a coloured border-left stripe on rounded alert and note cards (AlertPill, .preg-card, .note-card.priv,
 *     .next-appt)
 *   - also kept: offset rose shadows under the pink CTAs (elevation, not a glow), 0 0 0 Npx focus and
 *     selection rings (blur 0), :active press scale, the live timer's pulse, spinners and the listening mic,
 *     a lone "—" used as a "no value" glyph, en dash ranges between numbers, units allowed (0–12 months,
 *     £60–120, 9pm–7am, 3m–6m) and between weekdays or months (Mon–Fri, Jan–Mar), a trailing or expressive
 *     emoji on a heading or button ("Saved 🤍", "First tooth! 🦷"), any emoji in a moment, milestone,
 *     keepsake, memory or share-card context, and one
 *     earned "calm" per page (the shared footer's "one calm place"; meta tags do not count)
 *
 * MODES. hard: any hit fails (each is at zero today). ratchet: per file, per check, against the committed
 * ceilings in tools/craft-baseline.json; a rise fails and prints the file, the check, old -> new and the
 * lines; a fall passes and asks you to run --write-baseline, which only ever lowers a ceiling. A file
 * not in the baseline has a ceiling of 0. Never raise a ceiling to make a run green: fix the copy.
 *
 * DROPPED, with the reason, so nobody re-adds them by accident:
 *   - a single "!": the brand celebrates in moments and toasts ("First tooth!"); the web ones are quotes
 *   - elevate, magic, unlock, AI-powered, empower, robust, transformative: literal or clinical use dominates
 *     ("elevated risk", "robust evidence", a legal entitlement, a competitor described)
 *   - Title Case headings: sentence case is already kept; every hit was a proper noun
 *   - "calm" on clinical articles, on the article index and on the hubs ("stay calm" is advice, not a mood
 *     word, and the index and hubs are built from clinical blurbs) and in the app (labels are
 *     assembled at runtime, so a static count per screen would be a guess)
 *   - purple-to-blue surface gradients: the one literal hit is dead CSS, and every real hue to hue gradient
 *     is a Cubby category pairing written as var(), which cannot be told from slop without resolving tokens
 *   - peace of mind, at your fingertips: legitimate in context
 *   Left to other gates: bylines and clinical claims (health_claims_check), reduced motion inside the app
 *   (motion_check, design_doc_check count its blocks), contrast, type sizes, links and JSON-LD validity.
 *   Per-screen rules in the app (case, vague labels, calm) stay with the runtime gates that see the screen.
 *
 * SOURCES. The rule ideas were read in, then re-expressed in Cubby's own words and tuned against this
 * tree; no third-party code is copied: nutlope's hallmark sloplint and its gates reference (MIT),
 * pbakaus's impeccable detector rules (Apache-2.0), Leonxlnx's taste-skill copy tells and copy lint (MIT),
 * and heydamir's unslop signs list by Damir Sokolovsky (CC BY 4.0, credited here as that licence asks).
 * The once-per-page "calm" rule is the founder's (2026-06-23).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const jsScan = require('./js_scan.js');   // the JS lexer the component gates share; a call in copy is never a call

const ARGS = process.argv.slice(2);
const argVal = (f) => { const i = ARGS.indexOf(f); return i >= 0 && ARGS[i + 1] ? ARGS[i + 1] : null; };
const REAL_ROOT = path.join(__dirname, '..');
const BASELINE_REL = 'tools/craft-baseline.json';

/* ------------------------------------------------------------------ the surface */

const EXCLUDE_TOP = new Set(['test', 'tools', 'design', 'docs', 'mockups', 'social', 'art-src', 'workers', 'ios', 'android',
  '.claude', '.agents', '.superpowers', 'articles-drafts', 'schema', 'node_modules', 'proof', '_local', 'native-build', 'credentials']);
/* Shipped JS whose strings are not Cubby's copy or CSS: the service workers, Firebase glue, the event
   tracker and its allowlist, the Worker, and vendored libraries. */
const JS_SKIP = /^(sw\.js|worker\.js|app\/sw\.js|app\/firebase-[^/]*\.js|app\/cubby-track\.js|app\/usage-allowlist\.js|app\/vendor\/.*)$/;

function listFiles(root) {
  const r = spawnSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (r.status === 0 && fs.realpathSync(r.stdout.trim()) === fs.realpathSync(root)) {
    const ls = spawnSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
    if (ls.status === 0) return ls.stdout.toString().split('\0').filter(Boolean).filter((f) => fs.existsSync(path.join(root, f)));
  }
  const out = [], stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const p = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (e.name !== '.git' && e.name !== 'node_modules') stack.push(p); } else if (e.isFile()) out.push(p);
    }
  }
  return out.sort();
}

function surface(root) {
  const shipped = listFiles(root).filter((f) => !EXCLUDE_TOP.has(f.split('/')[0]) || !f.includes('/'));
  const html = shipped.filter((f) => /\.html$/.test(f));
  return {
    web: html.filter((f) => !f.startsWith('app/')),            // marketing pages and the article library
    appHtml: html.filter((f) => f.startsWith('app/')),
    css: shipped.filter((f) => /\.css$/.test(f)),
    js: shipped.filter((f) => /\.js$/.test(f) && !JS_SKIP.test(f)),
  };
}

/* ------------------------------------------------------------------ text helpers */

const blank = (s) => s.replace(/[^\n]/g, ' ');
const lineAt = (text, i) => { let n = 1; for (let k = text.indexOf('\n'); k !== -1 && k < i; k = text.indexOf('\n', k + 1)) n++; return n; };
function lineIndex(text) { const nl = []; for (let k = text.indexOf('\n'); k !== -1; k = text.indexOf('\n', k + 1)) nl.push(k); return (i) => { let lo = 0, hi = nl.length; while (lo < hi) { const m = (lo + hi) >> 1; if (nl[m] < i) lo = m + 1; else hi = m; } return lo + 1; }; }
const mask = (text, re) => text.replace(re, blank);

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', minus: '−', hellip: '…',
  rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', sbquo: '‚', bdquo: '„', laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›',
  middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', times: '×', divide: '÷', pound: '£', euro: '€', yen: '¥', cent: '¢',
  deg: '°', plusmn: '±', frac12: '½', frac14: '¼', frac34: '¾', sup2: '²', sup3: '³', micro: 'µ', para: '¶', sect: '§',
  prime: '′', Prime: '″', le: '≤', ge: '≥', ne: '≠', asymp: '≈', larr: '←', rarr: '→', uarr: '↑', darr: '↓', harr: '↔',
  thinsp: ' ', ensp: ' ', emsp: ' ', zwj: '‍', zwnj: '‌', shy: '­', excl: '!', quest: '?',
  num: '#', dollar: '$', percnt: '%', lpar: '(', rpar: ')', ast: '*', plus: '+', comma: ',', period: '.', sol: '/', colon: ':',
  semi: ';', equals: '=', commat: '@', lsqb: '[', rsqb: ']', lcub: '{', rcub: '}', vert: '|', iexcl: '¡', iquest: '¿', szlig: 'ß' };
for (const [b, map] of Object.entries({ a: 'àáâãäå', e: 'èéêë', i: 'ìíîï', o: 'òóôõöø', u: 'ùúûü', y: 'ýýÿÿ', n: 'ññññ', c: 'çççç' })) {
  ['grave', 'acute', 'circ', 'tilde', 'uml', 'ring'].forEach((k, j) => { if (map[j]) { ENT[b + k] = map[j]; ENT[b.toUpperCase() + k] = map[j].toUpperCase(); } });
}
ENT.oslash = 'ø'; ENT.Oslash = 'Ø'; ENT.ccedil = 'ç'; ENT.Ccedil = 'Ç'; ENT.ntilde = 'ñ'; ENT.Ntilde = 'Ñ'; ENT.aring = 'å'; ENT.Aring = 'Å'; ENT.yuml = 'ÿ';
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === '#') { const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return cp > 0 && cp < 0x110000 && cp !== 10 ? String.fromCodePoint(cp) : ' '; }
    return ENT[e] != null ? ENT[e] : (ENT[e.toLowerCase()] != null ? ENT[e.toLowerCase()] : m);
  });
}
const BLOCK = /^(p|div|li|ul|ol|h[1-6]|dt|dd|dl|tr|td|th|table|thead|tbody|section|article|header|footer|nav|main|aside|br|hr|button|summary|details|figcaption|figure|label|option|select|blockquote|pre|form|fieldset|legend|caption|noscript|input|textarea|img)$/i;

/* Comments, script, style, template and head out (noscript stays: it is shown), and of inline svg only its
   <text>, <tspan> and <title> stay, since those are read and shown; newlines kept, so every
   offset in what follows is still on its source line. */
function htmlStage1(html) {
  let h = mask(html, /<!--[\s\S]*?-->/g);
  return h.replace(/<(script|style|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, (m, tag) => (tag.toLowerCase() === 'svg' ? svgText(m) : blank(m)));
}
/* An svg block blanked except the content of its <text> and <title> elements (tspans inside stay as inline
   tags), each opened with a block boundary so no phrase rule joins two labels. */
function svgText(svg) {
  const out = blank(svg).split('');
  for (const m of svg.matchAll(/<(text|title)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
    const off = m.index + m[0].indexOf('>') + 1;
    out[m.index] = '\u0001';
    for (let k = 0; k < m[2].length; k++) out[off + k] = m[2][k];
  }
  return out.join('');
}
/* Visible body text: block tags become a \u0001 boundary that no phrase rule crosses, inline tags a space. */
function bodyText(stage1) {
  const t = stage1.replace(/<\/?([a-zA-Z][\w-]*)\b[^>]*>/g, (m, tag) => (BLOCK.test(tag) ? '\u0001' + blank(m.slice(1)) : blank(m)));
  return decode(t);
}

/* ------------------------------------------------------------------ the JS string tokenizer */

/* Returns [{s, at, kind}] for every string literal and every text part of a template literal (outside ${}),
   skipping // and block comments and regex literals. Heuristic, not a parser; it reconciles on this tree. */
function jsStrings(src) {
  const out = []; const n = src.length; let i = 0; let lastSig = '';
  const regexOK = () => !lastSig || /[(,=:[!&|?{};+\-*%<>~^]$/.test(lastSig) || /^(return|typeof|case|in|of|delete|void|throw|new|else|do|yield|await)$/.test(lastSig);
  function quoted(q) { const at = i; i++; let s = ''; while (i < n && src[i] !== q) { if (src[i] === '\\') { s += src[i] + (src[i + 1] || ''); i += 2; continue; } if (src[i] === '\n') break; s += src[i++]; } i++; out.push({ s, at, kind: 'str' }); }
  function template() {
    i++; let s = ''; let at = i;
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') { s += src[i] + (src[i + 1] || ''); i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') { out.push({ s, at, kind: 'tpl' }); s = ''; i += 2; walk(true); at = i; continue; }
      s += src[i++];
    }
    out.push({ s, at, kind: 'tpl' }); i++;
  }
  function walk(inExpr) {
    let depth = 0;
    while (i < n) {
      const c = src[i];
      if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
      if (c === '"' || c === "'") { quoted(c); lastSig = 'x'; continue; }
      if (c === '`') { template(); lastSig = 'x'; continue; }
      if (c === '/' && regexOK()) {
        i++; let cls = false;
        while (i < n && src[i] !== '\n') { if (src[i] === '\\') { i += 2; continue; } if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; else if (src[i] === '/' && !cls) break; i++; }
        i++; while (i < n && /[a-z]/i.test(src[i])) i++; lastSig = 'x'; continue;
      }
      if (inExpr) { if (c === '{') depth++; else if (c === '}') { if (depth === 0) { i++; return; } depth--; } }
      if (/[A-Za-z0-9_$]/.test(c)) { let w = ''; while (i < n && /[A-Za-z0-9_$]/.test(src[i])) w += src[i++]; lastSig = w; continue; }
      if (!/\s/.test(c)) lastSig = c;
      i++;
    }
  }
  walk(false);
  return out;
}
const unescapeJs = (s) => s.replace(/\\u\{([0-9a-f]+)\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})|\\(.)/gi, (m, a, b, c, d) => {
  if (a || b || c) return String.fromCodePoint(parseInt(a || b || c, 16));
  return d === 'n' || d === 't' || d === 'r' ? ' ' : d;
});
/* A string is copy when, with tags stripped and entities decoded, it holds two words in a row. */
/* Tags out first with a quote-aware pattern, so an attribute holding code (onclick="x=>x.on=!!x.on") goes with
   its tag instead of ending at the arrow's '>'; then any unbalanced fragment the plain way. */
const proseOf = (s) => decode(unescapeJs(s).replace(/<\/?[a-zA-Z](?:[^>"']|"[^"]*"|'[^']*')*>/g, ' ').replace(/<[^>]*>/g, ' '));
const isProse = (t) => /[A-Za-z]{2,}[\s ]+[A-Za-z]{2,}/.test(t) && !/^[\s\w.#:>[\]="'(),*-]*\{[^}]*:[^}]*\}/.test(t.trim());
/* Developer text, not a parent's: console output and thrown errors. */
const DEV_CALL = /(?:console\.\w+|\bError)\s*\(\s*(?:[^()]*?[,+]\s*)?$/;

/* ------------------------------------------------------------------ the copy checks */

/* An en dash is a range when it runs number to number, a unit allowed on either side (0–12 months, 6 – 8,
   £60–120, 9pm–7am, 6 pm–7 am, 3m–6m, 20–30%), or weekday to weekday, month to month (Mon–Fri, Jan–Mar). */
const UNIT = '(?:am|pm|a\\.m\\.|p\\.m\\.|m|mo|mos|months?|w|wk|wks|weeks?|y|yr|yrs|years?|d|days?|h|hr|hrs|hours?|mins?|s|ml|l|kg|g|lb|lbs|oz|cm|mm|%)';
const SPAN = '(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)';
const RANGE_L = new RegExp('\\d[\\s\\u00a0]?' + UNIT + '?\\.?[\\s\\u00a0]?$', 'i');
const RANGE_R = /^[\s\u00a0]?[£$€]?\d/;
const SPAN_L = new RegExp('\\b' + SPAN + '\\.?[\\s\\u00a0]?$', 'i');
const SPAN_R = new RegExp('^[\\s\\u00a0]?' + SPAN + '\\b', 'i');
const enRange = (before, after) => (RANGE_L.test(before) && RANGE_R.test(after)) || (SPAN_L.test(before) && SPAN_R.test(after));

const ALL = ['body', 'meta', 'ld', 'attr', 'js'];
const CHECKS = [
  /* hard: zero today, any hit fails */
  { id: 'emdash-attr', mode: 'hard', zones: ['attr'], re: /—/g, why: 'alt, aria-label, title and placeholder are read aloud; DESIGN.md A1/A7 ban the em dash' },
  { id: 'endash-nonrange', mode: 'hard', zones: ALL, re: /–/g, why: 'an en dash is only a range between two numbers (0–12 months); anywhere else it is an em dash in disguise',
    keep: (t, i) => !enRange(t.slice(Math.max(0, i - 12), i), t.slice(i + 1, i + 14)) },
  { id: 'multi-exclamation', mode: 'hard', zones: ALL, re: /!{2,}|\?!|!\?/g, why: 'stacked marks shout; a single ! is kept for celebrations' },
  { id: 'buzz-hard', mode: 'hard', zones: ALL, why: 'marketing filler a tired parent reads past',
    re: /\b(supercharg\w*|revolutioni[sz]\w*|game[- ]?chang\w*|cutting[- ]edge|next[- ]level|unleash\w*|best[- ]in[- ]class|world[- ]class|state[- ]of[- ]the[- ]art|synerg\w*|leverag\w*)\b/gi },
  { id: 'chatbot-strict', mode: 'hard', zones: ALL, why: 'an assistant talking, left in the page',
    re: /\b(as an ai\b|i hope this helps|certainly!|great question|as a language model|i['’]?d be happy to help)/gi },
  { id: 'stock-strict', mode: 'hard', zones: ALL, why: 'stock openers that say nothing',
    re: /in today['’]?s (fast[- ]paced|busy|modern|digital|hectic) world|look no further|whether you['’]?re an? /gi },
  /* ratchet: per file, may fall, never rise */
  { id: 'emdash-body', mode: 'ratchet', zones: ['body'], re: /—/g, why: 'DESIGN.md A1/A7: no em dashes; the debt is the article library (hub list separators), privacy, terms and editorial' },
  { id: 'emdash-meta', mode: 'ratchet', zones: ['meta'], re: /—/g, why: 'titles and descriptions are what search results and share cards show' },
  { id: 'emdash-jsonld', mode: 'ratchet', zones: ['ld'], re: /—/g, why: 'Google shows FAQ answers and headlines from JSON-LD as they are' },
  { id: 'emdash-js', mode: 'ratchet', zones: ['js'], re: /—/g, why: 'app toasts and sheets, and the site scripts; the runtime gates see one sheet at a time' },
  { id: 'dash-substitute', mode: 'ratchet', zones: ['body', 'meta'], why: 'a spaced hyphen or a double hyphen standing in for the banned em dash',
    re: /(?<![\d\s ])[ \t ]+-[ \t ]+(?![\d\s ])|\w ?-- ?\w/g },
  { id: 'buzz-soft', mode: 'ratchet', zones: ['body', 'meta'], re: /\b(seamless(ly)?|effortless(ly)?)\b/gi, why: 'soft buzzwords; the literal and clinical uses sit in the baseline' },
  { id: 'worth-noting', mode: 'ratchet', zones: ['body'], re: /\bit(?:\s+is|['’]s)\s+worth\s+noting\b/gi, why: 'a classic machine-written hedge' },
  { id: 'stock-evtk', mode: 'ratchet', zones: ['body', 'meta'], re: /everything\s+you\s+need\s+to\s+know/gi, why: 'a stock promise no page keeps' },
  { id: 'negation-run', mode: 'ratchet', zones: ['body'], re: /\bnot\s+just\s+(?:a|an|about)\s+[^.,;\u0001]{1,30}[,;:]?\s+(?:but|it)\b/gi, why: '"not just X, it is Y": a rhetorical tic' },
  { id: 'placeholder', mode: 'ratchet', zones: ALL, why: 'unfinished text on a live page (privacy and terms still carry the legal entity placeholders)',
    re: /\[[^\][]{0,60}(to be confirmed|tbd|todo|insert|placeholder)[^\][]{0,40}\]|lorem ipsum|\bTODO\b|\bFIXME\b|\bTBD\b|\b123,?456\b|\{\{[^}\n]*\}\}|\[object Object\]/gi },
  { id: 'social-proof', mode: 'ratchet', zones: ['body', 'meta'], why: 'a crowd claim with no source; Cubby counts its households and does not round them up',
    re: /\b(join(ed)?|trusted by|loved by)\s+(over\s+|more than\s+)?(thousands|hundreds|millions|\d[\d,.]*\s*(k|m)?\+?)|\b\d[\d,.]*\s*(k|m)?\+\s*(parents|families|users|households)\b/gi },
  { id: 'calm-per-page', mode: 'ratchet', zones: ['body'], re: /\bcalm\b/gi, metric: 'excess',
    why: 'founder rule (2026-06-23): one earned "calm" per page, meta not counted; marketing pages and cubby articles only (the index and hubs are clinical blurbs)',
    scope: (f) => !f.startsWith('articles/') || /^articles\/cubby[^/]*\/index\.html$/.test(f) },
  /* web only, hard */
  { id: 'vague-link-label', mode: 'hard', zones: [], why: 'a link or button whose whole label is "learn more" tells a screen reader nothing' },
  /* CSS */
  { id: 'gradient-text', mode: 'hard', css: true, why: 'clipped gradient text; Cubby colours its accents, it never fills type with a gradient' },
  { id: 'coloured-glow', mode: 'hard', css: true, why: 'a centred coloured blur is a neon glow; elevation is offset and warm, rings have no blur' },
  { id: 'hover-scale', mode: 'hard', css: true, why: 'zoom on hover; press feedback (:active scale) is brand and is not looked at' },
  { id: 'outline-none', mode: 'hard', css: true, why: 'a focus outline removed with nothing in its place' },
  { id: '100vw-width', mode: 'hard', css: true, why: '100vw includes the scrollbar and scrolls the page sideways' },
  { id: 'transition-all', mode: 'ratchet', css: true, why: 'transition:all animates layout by accident; name the properties' },
  { id: 'pulse-on-non-live', mode: 'ratchet', css: true, why: 'endless motion on something that is not live (a running timer, a spinner, the listening mic are allowed by name)' },
  { id: 'reduced-motion-missing', mode: 'ratchet', css: true, why: 'a source that animates with no prefers-reduced-motion rule (inside the app, motion_check owns this)' },
  { id: 'emoji-as-ui-icon', mode: 'ratchet', css: true, why: 'emoji standing as the icon of a button, heading, label, nav or th (its first glyph or its whole label); trailing emoji and moment, milestone, keepsake and share-card contexts are brand; the rest waits for a founder ruling on sheet titles' },
];
const BY_ID = Object.fromEntries(CHECKS.map((c) => [c.id, c]));

/* Infinite animations allowed by name, each because the thing is live. */
const LIVE_ANIM = [
  ['.active-banner .pulse', 'the running timer banner'],
  ['.loader-spin', 'a loading spinner'],
  ['.ll-spin', 'the sign-in spinner'],
  ['.vc-mic.on', 'the mic while it is listening'],
  ['#cubbySplash.sp-live .sp-face', 'the splash face while the app is still loading (sp-live comes off when the boot ends; reduced motion stills it)'],
];

/* ------------------------------------------------------------------ zones */

function htmlZones(file, html) {
  const zones = [];
  const at = lineIndex(html);
  const noComments = mask(html, /<!--[\s\S]*?-->/g);
  // meta: the title and the description and share tags
  const meta = [];
  for (const m of noComments.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)) meta.push({ text: decode(m[1]), line: at(m.index) });
  for (const m of noComments.matchAll(/<meta\b[^>]*>/gi)) {
    const nm = (m[0].match(/\b(?:name|property)\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
    if (!/^(description|og:title|og:description|twitter:title|twitter:description)$/i.test(nm)) continue;
    const c = m[0].match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (c) meta.push({ text: decode(c[1] != null ? c[1] : c[2]), line: at(m.index) });
  }
  for (const x of meta) zones.push({ zone: 'meta', file, text: x.text, line: () => x.line });
  // ld: JSON-LD bodies, escapes and entities decoded, newlines kept
  for (const m of noComments.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    const base = at(m.index) - 1; const raw = m[1];
    const text = decode(raw.replace(/\\u([0-9a-fA-F]{4})/g, (q, h) => (h === '000a' || h === '000A' ? ' ' : String.fromCharCode(parseInt(h, 16)))));
    const li = lineIndex(text);
    zones.push({ zone: 'ld', file, text, line: (i) => base + li(i) });
  }
  const s1 = htmlStage1(html);
  // attr: what screen readers and tooltips say
  for (const m of s1.matchAll(/\s(alt|aria-label|title|placeholder)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const v = m[2] != null ? m[2] : m[3]; if (!v.trim()) continue;
    const line = at(m.index);
    zones.push({ zone: 'attr', file, text: decode(v), line: () => line });
  }
  return { zones, s1, at };
}

function jsZones(file, src, baseLine, out) {
  const at = lineIndex(src);
  for (const t of jsStrings(src)) {
    /* A lone dash between two tags is the "no value" glyph of an empty option or cell, not punctuation. */
    const text = proseOf(t.s.replace(/>\s*(?:—|\\u2014|&mdash;)\s*</g, '><'));
    if (!isProse(text) || text.trim() === '—') continue;
    if (DEV_CALL.test(src.slice(Math.max(0, t.at - 160), t.at))) continue;
    if (/\bRegExp\s*\(\s*$/.test(src.slice(Math.max(0, t.at - 40), t.at))) continue;   // a pattern, not copy
    const line = baseLine + at(t.at) - 1;
    out.push({ zone: 'js', file, text, line: () => line });
  }
}

function inlineScripts(html) {
  const out = [];
  const noComments = mask(html, /<!--[\s\S]*?-->/g);
  for (const m of noComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\bsrc\s*=/.test(m[1]) || /type\s*=\s*["'](?!text\/javascript|module|application\/javascript)/i.test(m[1])) continue;
    out.push({ src: m[2], line: lineAt(html, m.index + m[0].indexOf('>') + 1) });
  }
  return out;
}

/* ------------------------------------------------------------------ CSS */

function stripCssComments(css) { return css.replace(/\/\*[\s\S]*?\*\//g, blank); }
function cssRules(css) {
  const out = []; const stack = []; let last = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === '{') { if (stack.length) stack[stack.length - 1].child = true; stack.push({ sel: css.slice(last, i), start: i + 1, child: false }); last = i + 1; }
    else if (c === '}') { const b = stack.pop(); if (b && !b.child) out.push({ sel: b.sel.split(';').pop().trim(), body: css.slice(b.start, i), at: b.start }); last = i + 1; }
  }
  return out;
}

/* A CSS unit: one stylesheet, one <style> block, or the CSS-looking strings of one JS file joined in order. */
function cssUnits(root, surf, read) {
  const units = [];
  for (const f of surf.css) { const t = read(f); if (t != null) units.push({ file: f, kind: 'sheet', css: stripCssComments(t), line: lineIndex(t) }); }
  for (const f of surf.web.concat(surf.appHtml)) {
    const t = read(f); if (t == null) continue;
    const at = lineIndex(t);
    const nc = mask(t, /<!--[\s\S]*?-->/g);
    for (const m of nc.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
      const off = m.index + m[0].indexOf('>') + 1;
      units.push({ file: f, kind: 'style', css: stripCssComments(m[1]), line: (i) => at(off + i) });
    }
    for (const m of nc.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      const v = m[1] != null ? m[1] : m[2]; const line = at(m.index);
      units.push({ file: f, kind: 'inline', css: '{' + decode(v) + '}', line: () => line });
    }
  }
  for (const f of surf.js) {
    const src = read(f); if (src == null) continue;
    const at = lineIndex(src);
    const segs = []; let css = '';
    for (const t of jsStrings(src)) {
      if (!/[a-z-]+\s*:\s*[^;{}]+[;}]|[{}]|@keyframes|@media/i.test(t.s)) continue;
      if (/<style\b/i.test(t.s)) continue;            // a <style> inside a template is read as a block below
      segs.push({ off: css.length, line: at(t.at) }); css += t.s + '\n';
    }
    for (const t of jsStrings(src)) for (const m of t.s.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
      const off = t.at + 1 + m.index + m[0].indexOf('>') + 1;
      units.push({ file: f, kind: 'jsstyle', css: stripCssComments(m[1]), line: (i) => at(off + i) });
    }
    if (segs.length) {
      const stripped = stripCssComments(css);
      units.push({ file: f, kind: 'js', css: stripped, line: (i) => { let lo = 0, hi = segs.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (segs[m].off <= i) lo = m; else hi = m - 1; } return segs[lo].line + (stripped.slice(segs[lo].off, i).match(/\n/g) || []).length; } });
    }
  }
  return units;
}

function rgbOf(col, vars, depth) {
  col = col.trim();
  let m;
  if ((m = col.match(/^#([0-9a-f]{3,8})$/i))) {
    let h = m[1]; if (h.length <= 4) h = h.split('').map((x) => x + x).join('');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
  }
  if ((m = col.match(/^rgba?\(([^)]*)\)$/i))) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map((x) => (x.endsWith('%') ? parseFloat(x) * 2.55 : parseFloat(x)));
    return [p[0], p[1], p[2], p[3] == null ? 1 : (m[1].split(/[\s,/]+/).filter(Boolean)[3].endsWith('%') ? p[3] / 255 : p[3])];
  }
  if ((m = col.match(/^hsla?\(([^)]*)\)$/i))) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
    const s = p[1] / 100, l = p[2] / 100, c = (1 - Math.abs(2 * l - 1)) * s;
    return [0, c * 255, 0, p[3] == null ? 1 : p[3]];    // chroma only matters
  }
  if ((m = col.match(/^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)$/i)) && depth < 4) {
    const defs = vars.get(m[1]) || (m[2] ? [m[2]] : []);
    let worst = null;
    for (const d of defs) { const r = rgbOf(d, vars, depth + 1); if (r && (!worst || chroma(r) > chroma(worst))) worst = r; }
    return worst;
  }
  return null;
}
const chroma = (r) => (Math.max(r[0], r[1], r[2]) - Math.min(r[0], r[1], r[2])) * Math.min(1, r[3] * 4);
function splitTop(v) { const out = []; let d = 0, s = ''; for (const c of v) { if (c === '(') d++; if (c === ')') d--; if (c === ',' && d === 0) { out.push(s); s = ''; } else s += c; } out.push(s); return out; }
function glowLayer(layer, vars) {
  const colRe = /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|var\([^()]*(?:\([^()]*\))?[^()]*\)/i;
  const cm = layer.match(colRe); if (!cm) return false;
  const rest = layer.replace(cm[0], ' ').replace(/\binset\b/i, ' ').trim().split(/\s+/).filter(Boolean);
  const nums = rest.map((x) => (/^-?[\d.]+(px|em|rem)?$/.test(x) ? parseFloat(x) : NaN));
  if (nums.length < 3 || nums.some(isNaN)) return false;
  if (nums[0] !== 0 || nums[1] !== 0 || !(nums[2] > 0)) return false;
  const rgb = rgbOf(cm[0], vars, 0);
  return !!rgb && chroma(rgb) > 30;
}

/* A bare outline:none is excused only when, in the CSS the page loads, a :focus-visible rule gives the
   outline back: one for the same selector, or a global one (:focus-visible, *:focus-visible,
   button:focus-visible), which outranks a one-class rule. Mentioning :focus-visible somewhere is not enough. */
const RESTORES = /(?:^|[;\s])outline\s*:\s*(?!none|0\b)[^;]|outline-(?:color|width|style|offset)\s*:|box-shadow\s*:\s*(?!none)/i;
const GLOBAL_FV = /^(?:\*|[a-z][\w-]*|\[[^\]]*\])?(?::focus-visible)+$/i;
function focusRestores(units) {
  const out = new Map();   // file -> [selector part]
  for (const u of units) for (const r of cssRules(u.css)) {
    if (!/:focus-visible/.test(r.sel) || !RESTORES.test(r.body)) continue;
    if (!out.has(u.file)) out.set(u.file, []);
    for (const p of r.sel.split(',')) out.get(u.file).push(p.replace(/\s+/g, ' ').trim());
  }
  return out;
}
function outlineCovered(sel, files, restores) {
  const have = [].concat(...[...files].map((f) => restores.get(f) || []));
  const global = have.some((q) => GLOBAL_FV.test(q.split(/[\s>+~]+/).pop()));
  return global || sel.split(',').map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean).every((p) => have.includes(p + ':focus-visible'));
}

/* A reduced-motion rule covers motion only when it stops it: a reduce block that sets animation (none, a
   duration, an iteration count, a play state), or a no-preference block, which is where motion is switched
   on only for those who allow it. A reduce block that only resets scroll-behavior or a transition covers
   no keyframes. */
function reduceStopsMotion(css) {
  for (const m of css.matchAll(/@media\b([^{]*prefers-reduced-motion[^{]*)\{/gi)) {
    if (/no-preference/i.test(m[1])) return true;
    let d = 1, i = m.index + m[0].length; const s = i;
    while (i < css.length && d) { if (css[i] === '{') d++; else if (css[i] === '}') d--; i++; }
    if (/(?:^|[;{\s])animation(?:-name|-duration|-iteration-count|-play-state)?\s*:/i.test(css.slice(s, i - 1))) return true;
  }
  return false;
}

function cssChecks(units, scopeOf) {
  const restores = focusRestores(units);
  const hits = [];
  const add = (id, u, i, text) => hits.push({ id, file: u.file, line: u.line(i), text: text.replace(/\s+/g, ' ').trim().slice(0, 140) });
  const vars = new Map();
  for (const u of units) for (const m of u.css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+)/g)) { if (!vars.has(m[1])) vars.set(m[1], []); vars.get(m[1]).push(m[2].trim()); }
  const motion = new Map();   // file -> {animates, at, reduce, unit}
  for (const u of units) {
    const css = u.css;
    for (const m of css.matchAll(/(?:-webkit-)?background-clip\s*:\s*text\b|-webkit-text-fill-color\s*:\s*transparent/gi)) add('gradient-text', u, m.index, m[0]);
    for (const m of css.matchAll(/transition(?:-property)?\s*:\s*(?:[^;}]*?,\s*)?all(?![\w-])/gi)) add('transition-all', u, m.index, m[0]);   // `all` as a value, not --mo-all
    for (const m of css.matchAll(/(?:^|[;{\s"'])((?:min-)?width\s*:\s*100vw)/gi)) add('100vw-width', u, m.index, m[1]);   // max-width:100vw is a cap, it never forces width
    for (const m of css.matchAll(/(?:^|[;{\s])((?:box|text)-shadow|--[\w-]*(?:shadow|glow|elev)[\w-]*)\s*:\s*([^;{}]+)/gi)) {
      if (splitTop(m[2]).some((l) => glowLayer(l, vars))) add('coloured-glow', u, m.index, m[0]);
    }
    for (const m of css.matchAll(/drop-shadow\(([^()]*(?:\([^()]*\)[^()]*)*)\)/gi)) if (glowLayer(m[1], vars)) add('coloured-glow', u, m.index, m[0]);
    for (const r of cssRules(css)) {
      const sel = r.sel.replace(/\s+/g, ' ');
      if (/:hover/.test(sel) && /(?:^|[;\s])transform\s*:[^;]*scale|(?:^|[;\s])scale\s*:/i.test(r.body)) add('hover-scale', u, r.at, sel + '{' + r.body + '}');
      if (/(?:^|[;\s])outline(?:-style)?\s*:\s*(?:none|0)\s*(?:!important)?\s*(?:;|$)/i.test(r.body) && !/:focus:not\(:focus-visible\)/.test(sel)) {
        const replaced = /box-shadow\s*:\s*(?!none)|(?:^|[;\s])border(?:-[a-z-]+)?\s*:|(?:^|[;\s])outline\s*:\s*(?!none|0\b)[^;]|outline-(?:color|width|offset)\s*:/i.test(r.body);
        const focusSel = /:focus/.test(sel);
        const covered = outlineCovered(sel, scopeOf(u.file), restores);
        if (focusSel ? !replaced : !covered) add('outline-none', u, r.at, sel + '{' + r.body + '}');
      }
      if (/animation(?:-iteration-count)?\s*:[^;]*\binfinite\b/i.test(r.body)) {
        const parts = sel.split(',').map((p) => p.trim()).filter(Boolean);
        if (!parts.every((p) => LIVE_ANIM.some(([a]) => p.includes(a)))) add('pulse-on-non-live', u, r.at, sel + '{' + r.body + '}');
      }
    }
    const mo = motion.get(u.file) || { animates: false, at: null, reduce: false, unit: u };
    const am = css.match(/@keyframes|(?:^|[;{\s])animation(?:-name)?\s*:\s*(?!none\b)[^;}\s]/i);
    if (am && !mo.animates) { mo.animates = true; mo.at = am.index; mo.unit = u; mo.what = /keyframes/.test(am[0]) ? '@keyframes' : 'animation'; }
    if (reduceStopsMotion(css)) mo.reduce = true;
    motion.set(u.file, mo);
  }
  return { hits, motion };
}

/* ------------------------------------------------------------------ the run */

/* Emoji is an icon when it stands where an icon goes: the first glyph of the label, which covers a label that
   is only the emoji ("🍼 Feed", "📄 Doctor report", an icon button's "👶"). A trailing or expressive emoji
   ("Saved 🤍", "First tooth! 🦷", "Maya's day 🌿") is the brand speaking, and so is any emoji in a moment,
   milestone, keepsake, memory or share-card context: a class on the element or an open ancestor, or the
   element's own handler (makeMomentFromPhoto, openKeptMemories, welcomeBaby, openBirthPoster). */
const BRAND_EMOJI_CLASS = /\bclass\s*=\s*["'][^"']*\b(?:mem-card|moment[\w-]*|share-card|keepsake[\w-]*|milestone[\w-]*|scrapbook[\w-]*)\b/i;
const BRAND_EMOJI_CALL = /\b\w*(?:Moment|Keepsake|Memor(?:y|ies)|Milestone|Poster|Scrapbook)\w*\s*\(|\b(?:welcomeBaby|openPositiveTest)\s*\(/;
const VOID = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;
function brandEmojiContext(t, at, openTag) {
  if (BRAND_EMOJI_CLASS.test(openTag) || BRAND_EMOJI_CALL.test(openTag)) return true;
  let back = t.slice(Math.max(0, at - 3000), at);
  const cut = Math.max(back.lastIndexOf('openSheet('), back.lastIndexOf('\nfunction '));
  if (cut >= 0) back = back.slice(cut);
  const stack = [];
  for (const m of back.matchAll(/<(\/?)([a-zA-Z][\w-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
    if (VOID.test(m[2]) || m[3].endsWith('/')) continue;
    if (m[1]) { const k = stack.map((x) => x.name).lastIndexOf(m[2].toLowerCase()); if (k >= 0) stack.length = k; }
    else stack.push({ name: m[2].toLowerCase(), tag: m[0] });
  }
  return stack.some((x) => BRAND_EMOJI_CLASS.test(x.tag));
}

/* The components whose labels are data, read by the emoji check through their calls (a whole name: mysegRow( is not one). */
const LABEL_COMPONENTS = ['segRow', 'chipRow', 'uiButton', 'sheetHead'];
const LABEL_CALL = /(?<![\w$])(?:segRow|chipRow|uiButton|sheetHead)\s*\(/;
function emojiLeads(text) {
  const clean = text.replace(/[©®™←-⇿ -⁯]/g, '');
  const t = clean.trim();
  /* An icon button whose whole label is one ${} with an emoji fallback: ${I.pencil||'✏️'} */
  if (/^\$\{[^`]*\}$/.test(t)) {
    const lits = [...t.matchAll(/'([^']*)'|"([^"]*)"/g)].map((m) => (m[1] != null ? m[1] : m[2]).trim()).filter(Boolean);
    if (lits.length && lits.every((l) => /^\p{Extended_Pictographic}/u.test(l))) return true;
  }
  return /^\p{Extended_Pictographic}/u.test(t);
}

function scan(root) {
  const surf = surface(root);
  const cache = new Map();
  const read = (f) => { if (cache.has(f)) return cache.get(f); let t = null; try { const b = fs.readFileSync(path.join(root, f)); if (!b.subarray(0, 4096).includes(0)) t = b.toString('utf8'); } catch (e) {} cache.set(f, t); return t; };
  const hits = [];
  const zones = [];
  const pageLinks = new Map();
  for (const f of surf.web) {
    const html = read(f); if (html == null) continue;
    const { zones: z, s1, at } = htmlZones(f, html);
    zones.push(...z);
    const bt = bodyText(s1); const bi = lineIndex(bt);
    zones.push({ zone: 'body', file: f, text: bt, line: bi });
    for (const m of s1.matchAll(/<(a|button)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
      const label = decode(m[2].replace(/<[^>]+>/g, ' ')).replace(/[←-⇿›»→↗\s.:]+/g, ' ').trim();
      const disclosure = /^more$/i.test(label) && /^<button\b[^>]*\baria-(?:expanded|haspopup)\b/i.test(m[0]);   // a nav overflow toggle
      if (/^(learn more|read more|click here|find out more|see more|more|here)$/i.test(label) && !disclosure) hits.push({ id: 'vague-link-label', file: f, line: at(m.index), text: m[0].replace(/\s+/g, ' ').slice(0, 140) });
    }
    for (const s of inlineScripts(html)) jsZones(f, s.src, s.line, zones);
    pageLinks.set(f, [...html.matchAll(/<link\b[^>]*rel\s*=\s*["']?stylesheet[^>]*>/gi)].map((m) => ((m[0].match(/href\s*=\s*["']([^"']+)["']/i) || [])[1] || '')).filter((h) => h && !/^(https?:)?\/\//.test(h))
      .map((h) => path.posix.normalize(h.startsWith('/') ? h.slice(1) : path.posix.join(path.posix.dirname(f), h)).split(/[?#]/)[0]));
  }
  for (const f of surf.appHtml) {
    const html = read(f); if (html == null) continue;
    const s1 = htmlStage1(html);
    const bt = bodyText(s1);
    zones.push({ zone: 'js', file: f, text: bt, line: lineIndex(bt) });
    for (const s of inlineScripts(html)) jsZones(f, s.src, s.line, zones);
  }
  for (const f of surf.js) { const src = read(f); if (src != null) jsZones(f, src, 1, zones); }

  for (const c of CHECKS) {
    if (!c.re || c.css) continue;
    for (const z of zones) {
      if (!c.zones.includes(z.zone)) continue;
      if (c.scope && !c.scope(z.file)) continue;
      c.re.lastIndex = 0;
      for (const m of z.text.matchAll(c.re)) {
        if (c.keep && !c.keep(z.text, m.index)) continue;
        const ls = z.text.lastIndexOf('\n', m.index) + 1; let le = z.text.indexOf('\n', m.index); if (le < 0) le = z.text.length;
        const snip = z.text.slice(Math.max(ls, m.index - 70), Math.min(le, m.index + 70)).replace(/[\s\u0001]+/g, ' ').trim();
        hits.push({ id: c.id, file: z.file, line: z.line(m.index), text: snip });
      }
    }
  }

  // CSS
  const units = cssUnits(root, surf, read);
  const appCss = units.filter((u) => u.file.startsWith('app/') && u.file.endsWith('.html')).map((u) => u.css).join('\n');
  const appFiles = [...new Set(units.filter((u) => u.file.startsWith('app/') && u.file.endsWith('.html')).map((u) => u.file))];
  const scopeOf = (f) => new Set([f].concat(pageLinks.get(f) || [], f.startsWith('app/') ? appFiles : []));   // the CSS a file is shown with
  const { hits: ch, motion } = cssChecks(units, scopeOf);
  hits.push(...ch);
  const appReduce = /prefers-reduced-motion/.test(appCss);
  for (const [f, mo] of motion) {
    if (!mo.animates || mo.reduce) continue;
    if (f.startsWith('app/') && (f.endsWith('.html') || appReduce)) continue;        // the app is motion_check's
    if (f.endsWith('.html') && (pageLinks.get(f) || []).some((s) => { const m = motion.get(s); return m && m.reduce; })) continue;
    hits.push({ id: 'reduced-motion-missing', file: f, line: mo.unit.line(mo.at), text: mo.what + ' with no prefers-reduced-motion rule' });
  }
  // emoji as the icon of a control or heading: HTML files, with JS templates in view
  for (const f of surf.web.concat(surf.appHtml)) {
    const html = read(f); if (html == null) continue;
    const at = lineIndex(html);
    const t = mask(mask(html, /<!--[\s\S]*?-->/g), /<(style|svg|head)\b[\s\S]*?<\/\1\s*>/gi);
    for (const m of t.matchAll(/<(button|h[1-3]|label|nav|th)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
      const inner = decode(m[2].replace(/<[^>]*>/g, ' '));
      if (emojiLeads(inner) && !brandEmojiContext(t, m.index, m[0].slice(0, m[0].indexOf('>') + 1))) hits.push({ id: 'emoji-as-ui-icon', file: f, line: at(m.index), text: inner.replace(/\s+/g, ' ').trim().slice(0, 100) });
    }
    /* segRow, chipRow and uiButton draw their buttons as ${uiTxt(b.label)}, and sheetHead draws the sheet's <h2> and .sub as ${uiTxt(title)}, so the reader above sees no label in them:
       the guess game's '🎀 Girl' and '💙 Boy' dropped out of the count when they moved onto segRow. Their
       labels are strings handed to the call. So in the app's HTML, every string literal written inside a
       segRow(, chipRow( or uiButton( call that leads with an emoji is a hit at the call's line. A label kept in a
       constant outside the call (chipRow(SYMPTOMS.map(...))) and setItem's seg labels are out of its sight.
       A label starts where a literal opens, so text after a ${} in a template, or a literal joined on after
       a + (name+' 💙'), trails and is not read. The brand contexts hold as for a button: an open moment or
       keepsake ancestor, or the call's acts standing where a button's handler stood. One strip shares one
       verdict here, so its acts exempt it only when it names at least one and BRAND_EMOJI_CALL matches every
       one of them: a poster's option never exempts its siblings' labels. */
    if (f.startsWith('app/') && LABEL_CALL.test(html)) {
      for (const name of LABEL_COMPONENTS) for (const c of jsScan.calls(html, name)) {
        const acts = [...c.args.matchAll(/\bact\s*:\s*(?:(['"])([\w$]+)\1)?/g)];
        const actBrand = acts.length > 0 && acts.every((a) => a[2] && BRAND_EMOJI_CALL.test(a[2] + '()'));
        for (const lit of jsStrings(c.args)) {
          const open = lit.kind === 'tpl' ? lit.at - 1 : lit.at;   // the literal's quote or backtick
          if (lit.kind === 'tpl' && c.args[open] !== '`') continue;   // text after a ${} is not where a label starts
          if (c.args.slice(0, open).trimEnd().endsWith('+')) continue;   // nor is a literal joined on after a +
          const label = decode(unescapeJs(lit.s));
          if (emojiLeads(label) && !actBrand && !brandEmojiContext(t, c.index, '')) hits.push({ id: 'emoji-as-ui-icon', file: f, line: c.line, text: name + ': ' + label.replace(/\s+/g, ' ').trim().slice(0, 90) });
        }
      }
    }
  }
  return { hits, files: surf.web.length + surf.appHtml.length + surf.css.length + surf.js.length };
}

function counts(hits) {
  const out = {};
  for (const c of CHECKS) if (c.mode === 'ratchet') out[c.id] = {};
  const raw = {};
  for (const h of hits) { const c = BY_ID[h.id]; if (c.mode !== 'ratchet') continue; raw[h.id] = raw[h.id] || {}; raw[h.id][h.file] = (raw[h.id][h.file] || 0) + 1; }
  for (const [id, files] of Object.entries(raw)) for (const [f, n] of Object.entries(files)) {
    const v = BY_ID[id].metric === 'excess' ? Math.max(0, n - 1) : n;
    if (v > 0) out[id][f] = v;
  }
  return out;
}

function readBaseline(file) {
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/* Compare a scan with the ceilings. Returns {ok, lines, failedIds, lowered, now}. */
function judge(result, baseline) {
  const lines = []; const failedIds = new Set(); let lowered = 0;
  const ceil = (baseline && baseline.ceilings) || {};
  const now = counts(result.hits);
  for (const c of CHECKS) {
    if (c.mode === 'hard') {
      const hs = result.hits.filter((h) => h.id === c.id);
      if (hs.length) { failedIds.add(c.id); lines.push('  FAIL hard ' + c.id + ': ' + hs.length + ' hit' + (hs.length > 1 ? 's' : '') + ' (' + c.why + ')'); for (const h of hs.slice(0, 15)) lines.push('         ' + h.file + ':' + h.line + '  ' + h.text); }
      else lines.push('  ok   hard ' + c.id);
      continue;
    }
    const have = now[c.id] || {}; const was = ceil[c.id] || {};
    const rises = [];
    for (const [f, n] of Object.entries(have)) if (n > (was[f] || 0)) rises.push([f, was[f] || 0, n]);
    for (const [f, n] of Object.entries(was)) if ((have[f] || 0) < n) lowered++;
    const total = Object.values(have).reduce((a, b) => a + b, 0), files = Object.keys(have).length;
    if (rises.length) {
      failedIds.add(c.id);
      lines.push('  FAIL ratchet ' + c.id + ': rose in ' + rises.length + ' file' + (rises.length > 1 ? 's' : '') + ' (' + c.why + ')');
      for (const [f, a, b] of rises.slice(0, 10)) {
        lines.push('         ' + f + '  ' + c.id + ' ' + a + ' -> ' + b);
        /* Every line when there are few; else the first and last four, since a new one is often the last. */
        const fh = result.hits.filter((x) => x.id === c.id && x.file === f);
        const show = fh.length <= 12 ? fh : fh.slice(0, 4).concat([null], fh.slice(-4));
        for (const h of show) lines.push(h ? '           ' + f + ':' + h.line + '  ' + h.text : '           ... ' + (fh.length - 8) + ' more ...');
      }
    } else lines.push('  ok   ratchet ' + c.id + ' (' + total + ' in ' + files + ' file' + (files === 1 ? '' : 's') + ', at or under the ceiling)');
  }
  if (lowered) lines.push('  tighten: ' + lowered + ' ceiling' + (lowered > 1 ? 's' : '') + ' can come down; run node tools/craft_check.js --write-baseline');
  return { ok: failedIds.size === 0, lines, failedIds, lowered, now };
}

function backlog(now) {
  const parts = [];
  for (const c of CHECKS) if (c.mode === 'ratchet') {
    const v = now[c.id] || {}; const t = Object.values(v).reduce((a, b) => a + b, 0);
    if (t) parts.push(c.id + ' ' + t + (c.metric === 'excess' ? ' over the limit' : '') + ' in ' + Object.keys(v).length);
  }
  return parts.length ? 'backlog (baselined debt, count in files): ' + parts.join('; ') : 'backlog: none';
}

function writeBaseline(file, now, old) {
  const today = new Date().toISOString().slice(0, 10);
  const ceilings = {};
  const raised = [];
  let lowered = 0;
  for (const c of CHECKS) if (c.mode === 'ratchet') {
    const have = now[c.id] || {}; const was = (old && old.ceilings && old.ceilings[c.id]) || null;
    ceilings[c.id] = {};
    const files = new Set(Object.keys(have).concat(was ? Object.keys(was) : []));
    for (const f of [...files].sort()) {
      const n = have[f] || 0;
      if (was && n > (was[f] || 0)) { raised.push(c.id + ' ' + f + ' ' + (was[f] || 0) + ' -> ' + n); continue; }
      if (was && n < (was[f] || 0)) lowered++;
      if (n > 0) ceilings[c.id][f] = n;
    }
  }
  if (raised.length) return { ok: false, raised };
  const history = (old && old.history) || [];
  history.push(today + ': ' + (old ? lowered + ' ceiling' + (lowered === 1 ? '' : 's') + ' lowered by --write-baseline' : 'first measurement by --write-baseline'));
  const why = {}; for (const c of CHECKS) if (c.mode === 'ratchet') why[c.id] = c.why;
  const body = { about: 'Ceilings for tools/craft_check.js. Per check, per file. A count may fall and may never rise: lower it with --write-baseline, never raise it to make a run green.', why, history, ceilings };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(body, null, 1) + '\n');
  return { ok: true, lowered };
}

/* ------------------------------------------------------------------ CLI */

function main() {
  const root = path.resolve(argVal('--root') || REAL_ROOT);
  const bfile = path.resolve(argVal('--baseline') || path.join(root, BASELINE_REL));
  const t0 = Date.now();
  if (ARGS.includes('--write-baseline')) {
    const r = scan(root);
    const w = writeBaseline(bfile, counts(r.hits), readBaseline(bfile));
    if (!w.ok) { console.log('craft: a ceiling never rises. These went up; fix the copy instead:\n  ' + w.raised.join('\n  ')); console.log('CRAFT: FAIL'); process.exit(1); }
    console.log('craft: wrote ' + path.relative(process.cwd(), bfile) + (w.lowered != null ? ' (' + w.lowered + ' lowered)' : ''));
    console.log(backlog(counts(r.hits)));
    process.exit(0);
  }
  let pass = 0, fail = 0;
  const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(x).slice(0, 900) : '')); } };

  console.log('\ncraft: the mechanical tells of agent-made copy and CSS (' + (path.relative(process.cwd(), root) || '.') + ')');
  const baseline = readBaseline(bfile);
  const r = scan(root);
  const j = judge(r, baseline);
  for (const l of j.lines) console.log(l);
  ok('the tree: no hard tell, and no ratchet above its ceiling (' + r.files + ' files read' + (baseline ? '' : ', NO baseline file') + ')', j.ok && !!baseline,
    !baseline ? 'no ' + path.relative(process.cwd(), bfile) + '; run --write-baseline once' : 'failed: ' + [...j.failedIds].join(', '));
  console.log('  ' + backlog(j.now));

  if (ARGS.includes('--self-test')) selfTest(ok, j.ok && !!baseline);

  console.log('\n' + pass + ' passed, ' + fail + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
  console.log('CRAFT: ' + (fail ? 'FAIL' : 'PASS'));
  process.exit(fail ? 1 : 0);
}

/* ------------------------------------------------------------------ self-test */

function selfTest(ok, controlGreen) {
  console.log('\nself-test');
  ok('CONTROL: the real tree passes before any mutant counts', controlGreen);
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-craft-'));
  let k = 0;
  const tree = (files) => {
    const d = path.join(parent, 't' + (k++)); fs.mkdirSync(d);
    for (const [rel, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), body); }
    return d;
  };
  const page = (body, head) => '<!doctype html><html><head><meta charset="utf-8">' + (head || '<title>Cubby</title>') + '</head><body>\n' + body + '\n</body></html>\n';
  const run = (files, baseline) => judge(scan(tree(files)), baseline || { ceilings: {} });
  const RM = '@media (prefers-reduced-motion: reduce){*{animation:none!important}}';

  /* The harness's own control: a clean fixture through the same run() is green, so a red below is the tell's. */
  const ctl = run({ 'index.html': page('<h1>Good morning</h1><p>Two feeds since midnight.</p>'), 'site.css': '.card{border-radius:22px}\n' });
  ok('CONTROL: a clean fixture is green through the fixture harness', ctl.ok, ctl.lines.filter((l) => /FAIL|^ {9}/.test(l)).join(' / '));

  console.log('\n  (a) every check goes red on its own tell, and names itself');
  const RED = {
    'emdash-attr': { 'index.html': page('<img src="a.png" alt="A cub — asleep">') },
    'endash-nonrange': { 'index.html': page('<p>Feeds – and naps</p>') },
    'multi-exclamation': { 'index.html': page('<p>So tiny!!</p>') },
    'buzz-hard': { 'index.html': page('<p>Supercharge your nights</p>') },
    'chatbot-strict': { 'index.html': page('<p>Great question, here is why babies wake.</p>') },
    'stock-strict': { 'index.html': page('<p>Look no further for sleep help.</p>') },
    'vague-link-label': { 'index.html': page('<p>Night feeds, gently.</p><a href="/x/">Learn more →</a>') },
    'emdash-body': { 'index.html': page('<p>Night feeds — mostly.</p>') },
    'emdash-meta': { 'index.html': page('<p>Hello there.</p>', '<title>Cubby — a baby log</title>') },
    'emdash-jsonld': { 'index.html': page('<script type="application/ld+json">{"@type":"FAQPage","name":"Cubby — log"}</script><p>Hi there.</p>') },
    'emdash-js': { 'app/toast.js': "toast('That photo did not open — try a different one.');\n" },
    'dash-substitute': { 'index.html': page('<p>Feeds - and naps</p>') },
    'buzz-soft': { 'index.html': page('<p>A seamless way to log a feed.</p>') },
    'worth-noting': { 'index.html': page('<p>It is worth noting that babies sleep.</p>') },
    'stock-evtk': { 'index.html': page('<p>Everything you need to know about naps.</p>') },
    'negation-run': { 'index.html': page('<p>Sleep is not just a habit, it is a need.</p>') },
    'placeholder': { 'index.html': page('<p>Operated by [Legal entity to be confirmed].</p>') },
    'social-proof': { 'index.html': page('<p>Join thousands of parents who log with Cubby.</p>') },
    'calm-per-page': { 'features/index.html': page('<p>A calm home.</p><p>One calm card.</p>') },
    'gradient-text': { 'site.css': '.x{background:linear-gradient(90deg,#7c3aed,#06b6d4);-webkit-background-clip:text;color:transparent}\n' },
    'coloured-glow': { 'site.css': '.x{box-shadow:0 0 24px rgba(124,58,237,.6)}\n' },
    'hover-scale': { 'site.css': '.card:hover{transform:translateY(-2px) scale(1.05)}\n' },
    'outline-none': { 'site.css': '.field:focus{outline:none}\n' },
    '100vw-width': { 'site.css': '.band{width:100vw}\n' },
    'transition-all': { 'site.css': '.x{transition:all .2s ease}\n' },
    'pulse-on-non-live': { 'site.css': '.badge{animation:pulse 1.4s ease-in-out infinite}\n@keyframes pulse{50%{opacity:.5}}\n' + RM + '\n' },
    'reduced-motion-missing': { 'install.js': "var css = '@keyframes up{from{opacity:0}to{opacity:1}}' + '.sheet{animation:up .3s ease}';\n" },
    'emoji-as-ui-icon': { 'index.html': page('<button class="b">🍼 Feed</button>') },
  };
  for (const c of CHECKS) {
    const fx = RED[c.id];
    if (!fx) { ok(c.id + ' has a red fixture', false); continue; }
    const j = run(fx);
    ok(c.id + ' goes RED on its tell and names ' + c.id, !j.ok && j.failedIds.has(c.id), [...j.failedIds].join(', ') + ' | ' + j.lines.filter((l) => /FAIL/.test(l)).join(' / '));
  }

  console.log('\n  and on every surface and matcher branch, so a regression in one cannot hide behind the others');
  const SITE = '<title>Cubby</title><link rel="stylesheet" href="/site.css">';
  const RED_MORE = [
    ['coloured-glow', 'a filter:drop-shadow() neon glow', { 'site.css': '.x{filter:drop-shadow(0 0 16px rgba(6,182,212,.8))}\n' }],
    ['multi-exclamation', 'a tell in the body text of app/index.html', { 'app/index.html': page('<p>Saved?! Already</p>') }],
    ['emdash-js', 'an em dash in a sheetHead title or its line, which are short strings handed to a call, not markup', { 'app/index.html': page("<script>openSheet(`${sheetHead('Saved — tucked in','Nothing else here')}`,'a');</script>") }],
    ['emdash-js', 'an em dash in a string of an inline <script> on a web page', { 'index.html': page('<p>Hi there.</p><script>toast("That photo did not open — try again");</script>') }],
    ['buzz-hard', 'a tell in the meta description', { 'index.html': page('<p>Hi there.</p>', '<title>Cubby</title><meta name="description" content="A game-changing baby log">') }],
    ['buzz-hard', 'a tell in og:description', { 'index.html': page('<p>Hi there.</p>', '<title>Cubby</title><meta property="og:description" content="A game-changing baby log">') }],
    ['buzz-hard', 'a tell in twitter:title', { 'index.html': page('<p>Hi there.</p>', '<title>Cubby</title><meta name="twitter:title" content="Unleash your nights">') }],
    ['buzz-hard', '"leverage"', { 'index.html': page('<p>Leverage your village at night.</p>') }],
    ['emdash-body', 'an em dash in the <text> of an inline svg', { 'index.html': page('<svg viewBox="0 0 10 10"><text x="0" y="10">Feeds — naps</text></svg>') }],
    ['vague-link-label', '"Read more"', { 'index.html': page('<a href="/x/">Read more</a>') }],
    ['vague-link-label', '"Click here"', { 'index.html': page('<a href="/x/">Click here</a>') }],
    ['vague-link-label', 'a bare "More" button that is not a disclosure', { 'index.html': page('<button>More</button>') }],
    ['emoji-as-ui-icon', 'a leading emoji in an h2', { 'index.html': page('<h2>📄 Doctor report</h2>') }],
    ['emoji-as-ui-icon', 'a leading emoji in a label', { 'index.html': page('<label>📅 Date</label>') }],
    ['emoji-as-ui-icon', 'an emoji that is the whole nav item', { 'index.html': page('<nav>🏠</nav>') }],
    ['emoji-as-ui-icon', 'an emoji that is the whole th', { 'index.html': page('<table><tr><th>👶</th></tr></table>') }],
    ['emoji-as-ui-icon', 'an icon button whose label is a ${} with an emoji fallback', { 'app/index.html': page('<script>el.innerHTML = `<button class="icon-btn">${(I&&I.pencil)||\'✏️\'}</button>`;</script>') }],
    ['emoji-as-ui-icon', 'a leading emoji in a segRow label', { 'app/index.html': page("<script>const s=segRow([['F','🎀 Girl'],['M','Boy']].map(([g,l])=>({label:l, act:'setMyGuess', args:[g]})));</script>") }],
    ['emoji-as-ui-icon', 'a leading emoji in a uiButton label', { 'app/index.html': page("<script>const b=uiButton({label:'🍼 Feed', act:'openFeed'});</script>") }],
    ['emoji-as-ui-icon', 'a leading emoji in a uiButton label whose act is a ternary of two plain actions', { 'app/index.html': page("<script>const b=uiButton({kind:'ghost', label:'🌙 Stop', act:s?'stopSleepNow':'stopFeedNow', args:[id]});</script>") }],
    ['emoji-as-ui-icon', 'a leading emoji in a sheetHead title', { 'app/index.html': page("<script>openSheet(`${sheetHead('🍼 Feed','How are they feeding right now?')}`,'feed');</script>") }],
    ['emoji-as-ui-icon', 'a leading emoji in a sheetHead title written as a template', { 'app/index.html': page("<script>openSheet(`${sheetHead(`📄 Doctor report`)}`,'note');</script>") }],
    ['emoji-as-ui-icon', 'a leading emoji in a chipRow label', { 'app/index.html': page("<script>const c=chipRow([{label:'🩺 Visit', act:'pickVisitReason', args:['v']}],{wrap:true});</script>") }],
    ['emoji-as-ui-icon', 'a segRow template label that leads with an emoji', { 'app/index.html': page("<script>const s=segRow([{label:`💙 ${name}`, act:'revealSex', args:['M']}]);</script>") }],
    ['emoji-as-ui-icon', 'a leading emoji in a segRow strip where only another option\'s act is a poster\'s', { 'app/index.html': page("<script>const s=segRow([{label:'🎀 Girl', act:'setMyGuess', args:['F']},{label:'See the poster', act:'openPosterOffer'}]);</script>") }],
    ['emoji-as-ui-icon', 'a leading emoji in a segRow strip that names no act', { 'app/index.html': page("<script>const s=segRow([{label:'🎀 Girl', on:g==='F'}]);</script>") }],
    ['100vw-width', 'min-width:100vw', { 'site.css': '.band{min-width:100vw}\n' }],
    ['transition-all', 'transition-property:all', { 'site.css': '.x{transition-property:all}\n' }],
    ['transition-all', 'all after another transition', { 'site.css': '.x{transition:opacity .2s, all .3s}\n' }],
    ['outline-none', 'a bare outline:none excused only by an unrelated :focus-visible in the same file', { 'site.css': '.hx-cta{outline:none}\n.homex .hx-rail-arrow:focus-visible{outline:2px solid #5E6AA8}\n' }],
    ['reduced-motion-missing', 'an animated page whose linked sheet only resets scroll-behavior under reduce', { 'site.css': '@media(prefers-reduced-motion:reduce){.homex .hx-rail{scroll-behavior:auto !important}.homex .hx-rail-arrow{transition:none}}\n', 'index.html': page('<style>@keyframes fadeup{from{opacity:0}to{opacity:1}}.hx-in{animation:fadeup .4s ease}</style><p>Hello there.</p>', SITE) }],
    ['reduced-motion-missing', 'an inline style animation on a page whose linked sheet stops nothing', { 'site.css': '@media(prefers-reduced-motion:reduce){.r{scroll-behavior:auto}}\n', 'index.html': page('<p style="animation:fadeup .4s">Hello there.</p>', SITE) }],
    ['endash-nonrange', 'an en dash between a number and a word', { 'index.html': page('<p>Feeds at 9pm – then sleep</p>') }],
  ];
  for (const [id, label, fx] of RED_MORE) {
    const j = run(fx);
    ok(id + ' goes RED on ' + label, !j.ok && j.failedIds.has(id), [...j.failedIds].join(', ') + ' | ' + j.lines.filter((l) => /FAIL/.test(l)).join(' / '));
  }

  console.log('\n  the shapes next to each tell stay green');
  const GREEN = [
    ['an en dash between two numbers is a range (0–12 months, £60–120, 6 – 8)', { 'index.html': page('<p>0–12 months, £60–120 a day, weeks 6 – 8.</p>') }],
    ['an en dash range with units, days or months (9pm–7am, 6 pm–7 am, 3m–6m, 20–30%, Mon–Fri, Jan–Mar)', { 'index.html': page('<p>Quiet hours 9pm–7am, or 6 pm–7 am, Mon–Fri. Sizes 3m–6m, 20–30% of feeds, Jan–Mar.</p>') }],
    ['code in an attribute of a template, and a RegExp pattern, are not copy', { 'app/x.js': 'el.innerHTML = `<button onclick="S.list.forEach(x=>x.on=!!x.on)">Turn reminders on</button>`;\nvar re = new RegExp(\'(?!foo) bar baz\');\n' }],
    ['max-width:100vw is a cap, and a token named --mo-all is not transition:all', { 'site.css': ':root{--mo-all:opacity .2s}\n.cap{max-width:100vw}\n.x{transition:var(--mo-all)}\n' }],
    ['a "More" button that opens a menu is a disclosure, not a vague label', { 'index.html': page('<nav><button aria-expanded="false">More</button><button aria-haspopup="menu">More</button></nav>') }],
    ['outline:none with the same selector restored at :focus-visible, or a global element rule, is fine', { 'site.css': '.hx-cta{outline:none}\n.hx-cta:focus-visible{outline:2px solid #5E6AA8}\n.vx-btn{outline:none}\nbutton:focus-visible,a:focus-visible{outline:3px solid #C97FA0}\n' }],
    ['an animated page whose linked sheet gates motion with no-preference is covered', { 'site.css': '@media (prefers-reduced-motion: no-preference){.hx-in{animation:fadeup .4s ease}}\n@keyframes fadeup{from{opacity:0}}\n', 'index.html': page('<p class="hx-in">Hello there.</p>', SITE) }],
    ['console and Error text is developer text, not copy', { 'app/x.js': "console.warn('sync failed — will retry soon');\nthrow new Error('bad state — no family attached');\n" }],
    ['a lone "—" is a no-value glyph', { 'app/x.js': "var opts = ['—', 'Mama', 'Papa'];\nel.innerHTML = '<option value=\"\">—</option>';\n" }],
    ['an em dash in a JS comment is not copy', { 'app/x.js': "// Saved — the next tap retries\n/* a — b */\nvar x = 1;\n" }],
    ['a single "!" in a celebration is kept', { 'index.html': page('<p>First tooth!</p>'), 'app/x.js': "toast('It\\'s twins, one of each!');\n" }],
    ['a reader fill-in template and a law report citation are not placeholders', { 'index.html': page('<p>Dr [name] at [surgery], [date]. See [2015] EWCA 12.</p>') }],
    ['"calm" twice on a clinical article is advice, not a mood word', { 'articles/colic-relief/index.html': page('<p>Stay calm.</p><p>Calm the baby with a hold.</p>') }],
    ['"calm" once on a marketing page, with more in the meta, is the earned use', { 'features/index.html': page('<p>Keep track of everything in one calm place.</p>', '<title>Calm baby log</title><meta name="description" content="A calm log, calm nights">') }],
    [':active press scale is feedback, not hover zoom', { 'site.css': '.btn:active{transform:scale(.96)}\n' }],
    ['a focus outline swapped for a ring, and :focus:not(:focus-visible), are fine', { 'site.css': '.f:focus{outline:none;box-shadow:0 0 0 3px var(--focus)}\n:focus:not(:focus-visible){outline:none}\n' }],
    ['the live timer pulse, spinners and the listening mic may loop', { 'site.css': '.active-banner .pulse{animation:pulse 1.2s infinite}\n.loader-spin{animation:spin 1s linear infinite}\n.vc-mic.on{animation:vcpulse 1.2s infinite}\n@keyframes spin{to{transform:rotate(1turn)}}\n' + RM + '\n' }],
    ['an animated page whose linked stylesheet has a reduce rule that stops animation is covered', { 'site.css': RM + '\n', 'index.html': page('<style>.x{animation:fade .3s}@keyframes fade{from{opacity:0}}</style><p>Hello there.</p>', '<title>Cubby</title><link rel="stylesheet" href="/site.css">') }],
    ['an arrow after a real label is not an emoji, and a specific link label is fine', { 'index.html': page('<a href="/x/">Read the sleep guide ↗</a><button>Save ✓</button>') }],
    ['a segRow or chipRow label with a trailing emoji or none, an emoji after a ${} in a template, and a call whose name only ends in segRow, are not icons', { 'app/index.html': page("<script>const s=segRow([{label:'Saved 🤍', act:'a'},{label:'Two girls', act:'b'},{label:`${name} 💙`, act:'c'}]);const c=chipRow([{label:'Night feed 🌙', act:'d'}]);const z=mysegRow([{label:'🎀 Girl'}]);</script>") }],
    ['a sheetHead title with a trailing emoji or none, one joined on after a +, and a call whose name only ends in sheetHead, are not icons', { 'app/index.html': page("<script>openSheet(`${sheetHead('Saved 🤍','Tucked in.')}${sheetHead((b.name||'')+'\\'s day 🌿')}${mysheetHead('🍼 Feed')}`,'a');</script>") }],
    ['a uiButton label with a trailing emoji or none, one that is a keepsake or a moment, and a call whose name only ends in uiButton, are not icons', { 'app/index.html': page("<script>const a=uiButton({label:'Saved 🤍', act:'a'});const b=uiButton({label:'✨ Make a keepsake', tint:'star', act:'makeKeepsake', args:[p]});const c=uiButton({label:'🎉 Add a moment', act:'makeMomentFromPhoto'});const z=myuiButton({label:'🍼 Feed', act:'x'});</script>") }],
    ['a segRow label that joins a trailing emoji on with a +, as a string or a template, is not an icon', { 'app/index.html': page("<script>const s=segRow([{label:name+' 💙', act:'a'},{label:name + `🎀 ${x}`, act:'b'}]);</script>") }],
  ];
  for (const [label, fx] of GREEN) { const j = run(fx); ok(label, j.ok, j.lines.filter((l) => /FAIL|^ {9}/.test(l)).join(' / ')); }

  console.log('\n  (b) every brand ruling stays green');
  const BRAND = [
    ['small uppercase letter-spaced labels', { 'site.css': '.lbl{text-transform:uppercase;letter-spacing:.12em;font-size:11px;font-weight:800;color:var(--ink-2)}\n', 'index.html': page('<span class="lbl">Last feed</span><div class="lbl">TODAY</div><p>Two hours ago.</p>') }],
    ['"time · who" middle-dot meta lines', { 'index.html': page('<p class="meta">2:14 am · Mama · 120 ml</p>'), 'app/x.js': "row.textContent = time + ' · ' + who;\nvar meta = `${t} · logged by ${who} · ${ml} ml`;\n" }],
    ['eyebrow text above a heading', { 'site.css': '.hx-eyebrow,.eyebrow{text-transform:uppercase;letter-spacing:.14em;font-size:12px;font-weight:800;color:var(--honey)}\n', 'index.html': page('<p class="hx-eyebrow">For two parents</p><h2>One log, shared</h2><p class="eyebrow">Pregnancy</p><h2>Week by week</h2>') }],
    ['a coloured border-left stripe on a rounded alert or note card', { 'site.css': '.next-appt,.preg-card,.note-card.priv{border-left:4px solid var(--feed);border-radius:18px;background:var(--surface);padding:14px 16px}\n.alert-pill{border-left:3px solid #C97FA0;border-radius:22px}\n' }],
    ['Fraunces display serif with italic accents, Nunito Sans at 600 to 800', { 'site.css': 'h1{font-family:"Fraunces",Georgia,serif;font-weight:600}\nh1 em{font-style:italic;color:var(--honey)}\nbody{font-family:"Nunito Sans",system-ui,sans-serif;font-weight:600}\nb{font-weight:800}\n', 'index.html': page('<h1>Every feed, <em>remembered</em></h1>') }],
    ['cream and honey surfaces', { 'site.css': ':root{--bg:#F4EEE3;--honey:#E29A3B;--surface:#FFFBF4}\nbody{background:#F4EEE3;color:#2C2521}\n.card{background:var(--surface);border-radius:22px}\n' }],
    ['warm linear-gradient washes', { 'site.css': '.hero{background:linear-gradient(180deg,#F4EEE3 0%,#FBE3C8 100%)}\n.tile{background:linear-gradient(135deg,var(--feed),var(--pump))}\n.wash{background:linear-gradient(160deg,var(--diaper-soft),var(--sleep-soft))}\n' }],
    ['category colours on chips, tiles and chart lines; tinted icon chips; radii 14 to 30; the 480px shell; brand elevation and rings', { 'site.css': ':root{--feed:#E29A3B;--sleep:#5E6AA8;--diaper:#56A08E;--pump:#C97FA0;--note:#9A8C6E;--focus-halo:rgba(94,106,168,.35)}\n.chip.feed{background:#E29A3B22;color:#E29A3B;border-radius:14px;box-shadow:0 2px 6px rgba(226,154,59,.25)}\n.ico{width:36px;height:36px;border-radius:12px;background:color-mix(in srgb,var(--sleep) 14%,transparent);color:var(--sleep)}\n.line{stroke:#5E6AA8}\n.tile{border-radius:30px}\n.shell{max-width:480px;margin:0 auto}\n.cta{box-shadow:0 10px 24px rgba(201,127,160,.34)}\n.cta:focus-visible{box-shadow:0 0 0 2px var(--focus-halo),0 0 0 4px #5E6AA8}\n@keyframes ring{0%{box-shadow:0 0 0 0 rgba(201,127,160,.5)}100%{box-shadow:0 0 0 10px rgba(201,127,160,0)}}\n' + RM + '\n' }],
    ['emoji inside moments, milestones, toasts and share cards', { 'app/journey-catalogue.js': "var M = [{ title: 'First tooth! 🦷', note: 'A tiny pearl 💛' }, { title: 'Loved by everyone', note: 'Grandma came round 🌿' }];\ntoast('Saved to your moments 🌿');\n", 'index.html': page('<div class="moment-card"><p>First smile 😊</p><span class="when">3 weeks · Papa</span></div>') }],
    ['a greeting in a heading', { 'index.html': page('<h1>Good morning, Aisha</h1><h2>Hello again, little one</h2>') }],
    ['a trailing emoji on a moment title, a share card, a greeting and the saved nudge, through the heading path', { 'index.html': page('<div class="mem-card"><h3>First tooth! 🦷</h3></div><div class="share-card"><h2>Maya is one! 🎂</h2></div><h2>A fresh day with Maya 🌿</h2><h2>Saved 🤍</h2><button>Kept memories 🤍</button>') }],
    ['a leading emoji in a segRow inside a keepsake sheet, or in one whose act is a moment\'s', { 'app/index.html': page("<script>openSheet(`<div class=\"keepsake-sheet\">${segRow([{label:'🎀 Her style', act:'pickStyle', args:['a']}])}</div>`);const m=segRow([{label:'🎉 Add a moment', act:'makeMomentFromPhoto'}]);</script>") }],
    ['a leading emoji in a moment, keepsake or milestone context', { 'index.html': page('<div class="moment-card"><h3>🎉 First steps</h3></div><button onclick="openKeptMemories(\'a\')">🤍 Your kept memories</button><button onclick="welcomeBaby()">🎉 Welcome our baby</button><button onclick="makeKeepsakeFromMoment()">✨ Make a keepsake</button>'), 'app/index.html': page('<script>openSheet(`<div class="keepsake-sheet"><h2>🎀 Her birth poster</h2></div>`);</script>') }],
  ];
  for (const [label, fx] of BRAND) {
    const s = scan(tree(fx));
    ok('brand: ' + label, s.hits.length === 0, s.hits.map((h) => h.id + ' ' + h.file + ':' + h.line + ' ' + h.text).join(' / '));
  }

  console.log('\n  (c) the ratchet: a rise is red with old -> new and the lines, a fall is green and says tighten');
  const three = { 'articles/night-feeds/index.html': page('<p>One — two.</p>\n<p>Three — four.</p>\n<p>Five — six.</p>') };
  const one = { 'articles/night-feeds/index.html': page('<p>One — two.</p>') };
  const ceil2 = { ceilings: { 'emdash-body': { 'articles/night-feeds/index.html': 2 } } };
  const up = run(three, ceil2);
  ok('a baselined count that rises (2 -> 3) goes RED', !up.ok && up.failedIds.has('emdash-body'));
  ok('and prints the file, the check, old -> new and the offending lines', up.lines.some((l) => /articles\/night-feeds\/index\.html {2}emdash-body 2 -> 3/.test(l)) && up.lines.some((l) => /night-feeds\/index\.html:3 {2}Three — four\./.test(l)), up.lines.join('\n'));
  const down = run(one, ceil2);
  ok('a baselined count that falls (2 -> 1) stays green', down.ok);
  ok('and says tighten with the command', down.lines.some((l) => /tighten: .*node tools\/craft_check\.js --write-baseline/.test(l)), down.lines.join(' / '));
  ok('a file not in the baseline has a ceiling of 0', !run(one, { ceilings: { 'emdash-body': {} } }).ok);
  const calmUp = run({ 'features/index.html': page('<p>calm</p><p>calm</p><p>calm</p>') }, { ceilings: { 'calm-per-page': { 'features/index.html': 1 } } });
  ok('calm is counted beyond the one earned use: 3 on a page with ceiling 1 over the limit is red', !calmUp.ok && calmUp.lines.some((l) => /calm-per-page 1 -> 2/.test(l)), calmUp.lines.join(' / '));

  console.log('\n  the command line, end to end');
  const cli = (args) => spawnSync(process.execPath, [__filename].concat(args), { encoding: 'utf8' });
  const bad = tree(Object.assign({ 'tools/craft-baseline.json': JSON.stringify({ ceilings: {} }) }, RED['buzz-hard']));
  const r1 = cli(['--root', bad]);
  ok('--root on a tree with a hard tell exits non-zero and names the check', r1.status === 1 && /FAIL hard buzz-hard/.test(r1.stdout) && /CRAFT: FAIL/.test(r1.stdout), r1.stdout.slice(-400));
  const clean = tree({ 'tools/craft-baseline.json': JSON.stringify({ ceilings: {} }), 'index.html': page('<h1>Good morning</h1><p>Two feeds since midnight.</p>') });
  const r2 = cli(['--root', clean]);
  ok('--root on a clean tree exits 0', r2.status === 0 && /CRAFT: PASS/.test(r2.stdout), r2.stdout.slice(-400));
  const nob = tree({ 'index.html': page('<p>Hello there.</p>') });
  const r3 = cli(['--root', nob]);
  ok('a tree with no baseline file fails rather than passing on an empty ceiling', r3.status === 1, r3.stdout.slice(-300));
  const wb = tree(Object.assign({ 'tools/craft-baseline.json': JSON.stringify(ceil2) }, three));
  const r4 = cli(['--root', wb, '--write-baseline']);
  ok('--write-baseline refuses to raise a ceiling', r4.status === 1 && /never rises/.test(r4.stdout) && JSON.parse(fs.readFileSync(path.join(wb, BASELINE_REL), 'utf8')).ceilings['emdash-body']['articles/night-feeds/index.html'] === 2, r4.stdout);
  const wl = tree(Object.assign({ 'tools/craft-baseline.json': JSON.stringify(ceil2) }, one));
  const r5 = cli(['--root', wl, '--write-baseline']);
  const after = JSON.parse(fs.readFileSync(path.join(wl, BASELINE_REL), 'utf8'));
  ok('--write-baseline lowers a ceiling that fell (2 -> 1) and dates it', r5.status === 0 && after.ceilings['emdash-body']['articles/night-feeds/index.html'] === 1 && /lowered/.test(after.history.join(' ')), r5.stdout);
  fs.rmSync(parent, { recursive: true, force: true });     // only the scratch trees this run made
}

if (require.main === module) main();
module.exports = { scan, judge, counts, jsStrings, CHECKS };
