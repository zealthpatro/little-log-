#!/usr/bin/env node
/* pay-page: the pay host's pages (pay.little-cubby.com), judged three ways (Paddle plan PR1b).
 *
 *   node tools/pay_page_check.js                     static: this tree's words, links, prices, labels, who runs Cubby,
 *                                                    config and policy
 *   node tools/pay_page_check.js --self-test         static, then each static rule staged red (gate pay-page)
 *   node tools/pay_page_check.js --browser <url>     Chrome on the Worker's own answers, served from this tree:
 *                                                    contrast in light and dark at 320px and 1280px, the focus ring,
 *                                                    no sideways scroll, no policy violation, nothing from another
 *                                                    host, TAX_LINE shown once and RUN_BY shown, and each "Coming
 *                                                    soon" shown, where CSS could hide them; <url> is
 *                                                    the tree server, asked for the pages the footer links to
 *   node tools/pay_page_check.js --browser --self-test <url>
 *                                                    then each browser rule and the live judge staged red against
 *                                                    local servers (gate pay-page-browser)
 *   node tools/pay_page_check.js --live [base] [--expect-config]
 *                                                    pay(live): the DEPLOYED host, https://pay.little-cubby.com by
 *                                                    default. No card, no checkout, nothing written.
 *
 * WHY. The pay page is the page Paddle's reviewer opens before it approves the domain, and from go-live the page
 * card entry sits on. It is a string module under workers/, so the site's SEO, craft and contrast gates never see
 * it; this holds it to the same rules (DESIGN.md A1 and A7, WCAG AA through marketing_contrast_check's own
 * predicate), and holds its policy to paddle-core's strict mode, so nothing can run on it, injected or not.
 *
 * pay(live), and why it is expect-config-aware. Billing deploys are manual and lag merges (plan decision 10), so
 * the committed config and the deployed one differ between a billing merge and its deploy. Without
 * --expect-config, pay(live) judges what is deployed by the mode /health reports (the enforced policy, the
 * headers, and that nothing loads from a host that mode does not allow) and only reports a difference from the
 * committed config as DEPLOY PENDING. With --expect-config (run by the CEO session right after each billing
 * deploy, and before the founder submits the domain) any difference is red: the policy byte for byte, the
 * switches, the CSP mode and the page words. A host with no DNS record at all is NOT DEPLOYED: green while the
 * committed PAY_PAGE is off (nothing is served, and no family can need the page yet), red with --expect-config,
 * and red whenever the committed PAY_PAGE is on, because from then payments depend on it. It sits in gates.js's
 * live list (non-blocking, like every live gate) and in no CI job: the CI live job gains it in PR5, after the
 * first deploy.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const dns = require('dns');
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const ARGS = process.argv.slice(2);
const SELF = ARGS.includes('--self-test');
const BROWSER = ARGS.includes('--browser');
const LIVE = ARGS.includes('--live');
const EXPECT = ARGS.includes('--expect-config');
const URL_ARG = (ARGS.find((a) => /^https?:\/\//.test(a)) || '').replace(/\/$/, '');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PAY_BASE = 'https://pay.little-cubby.com';
const SITE = 'https://little-cubby.com';
const OFFLINE_RULES = '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1';

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '\n         ' + String(typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 400) : '')); } };

/* ---------- no silent hang ----------
   gates.js prints a gate's line only when the gate ends, and gives it no time limit. On 15 Dec 2026 this gate held
   CI's tree 8/8 shard (run 49428228419) silent for 31 minutes, until the 45-minute job limit killed it with this
   process and its Chrome alive. Chrome leaves each local server one socket it never sends a byte on, and Node 22
   (CI) counts that socket as active, so server.close() waits until Chrome drops it: 105 s, then 192 s, and 23 of a
   run's 26 servers have one. Node 26 counts it idle and closes it, so the run took 150 s on a Mac. So a server
   closes every connection, every other wait has a bound (protocolTimeout on each CDP call; within() on newPage,
   page.close and browser.close, which wait on Chrome's events with none; a timeout on http.get), and the whole run
   has LIMIT_S, about twice its usual time: past it, it FAILs naming the step, the page, view and scheme, and the
   stage it was in, and exits 1 (puppeteer kills Chrome on exit). PAY_PAGE_STALL, read with --self-test only: the
   first step whose place contains it never settles, so the watchdog can be seen to fire (docs/TESTING.md). */
const LIMIT_S = 360;
const TAG = LIVE ? 'PAY(LIVE)' : BROWSER ? 'PAY-PAGE-BROWSER' : 'PAY-PAGE';
const AT = { stage: 'starting', visit: '', step: '' };
const where = () => [[AT.step, AT.visit].filter(Boolean).join(' '), AT.stage && 'in ' + AT.stage].filter(Boolean).join(', ');
const STALL = SELF ? process.env.PAY_PAGE_STALL || '' : '';
function at(level, label) {
  if (level === 'stage') AT.visit = '';
  if (level !== 'step') AT.step = '';
  AT[level] = label;
  return STALL && where().includes(STALL) ? new Promise(() => {}) : undefined;
}
const within = (ms, what, p) => {
  let t;
  return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(what + ' did not settle in ' + ms / 1000 + ' s')), ms); })]).finally(() => clearTimeout(t));
};
/* Exit from the write's callback: on a pipe, process.exit right after a write can drop what is still queued (it cut
   tree-complete's gate list short once in CI), and gates.js reads its gist from this output. A write the reader never
   takes still exits after 3 s. */
const end = (code, text) => { process.stdout.write(text, () => process.exit(code)); setTimeout(() => process.exit(code), 3000); };
/* An error keeps the place it was thrown: the cleanup it passes through (page.close, the server's close) moves AT on. */
const tagged = (e) => { if (e && typeof e === 'object' && !e.at) e.at = where(); return e; };
let finished = false;
const stuck = (why) => {
  if (finished) return;
  finished = true;
  ok(why + ': ' + where(), false);
  end(1, '\n' + pass + ' passed, ' + fail + ' failed\n' + TAG + ': FAIL\n\n');
};
setTimeout(() => stuck('the run did not finish in ' + LIMIT_S + ' s'), LIMIT_S * 1000).unref();
process.on('beforeExit', () => stuck('the run ended before its summary (a wait never settled)'));

/* ---------- the Worker's modules, loaded in this process ---------- */
const BILLING = path.join(ROOT, 'workers', 'pro-billing');
/* The router's module graph: workers/pro-billing/<MODS> and workers/shared/<SHARED> (the webhook's store, PR2). */
const MODS = ['worker-paddle.js', 'paddle-core.js', 'pay-page.js', 'billing-store.js', 'paddle-api.js'];
const SHARED = ['google-auth.mjs'];
const treeSources = () => Object.fromEntries(MODS.map((m) => [m, fs.readFileSync(path.join(BILLING, m), 'utf8')])
  .concat(SHARED.map((m) => ['../shared/' + m, fs.readFileSync(path.join(ROOT, 'workers', 'shared', m), 'utf8')])));
/* Each module copied to a temp dir laid out as workers/ is (pro-billing/ and shared/), as .mjs with its import
   specifiers rewritten, so Node loads it as an ES module on any version, whatever the repo's package type. An
   import of ./x or ../x that is not in MODS or SHARED is refused. */
const IMPORT = /\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]/g;
const known = (spec) => (spec.startsWith('./') && MODS.includes(spec.slice(2))) || (spec.startsWith('../shared/') && SHARED.includes(spec.slice(10)));
async function loadPay(sources) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-pay-page-'));
  try {
    fs.mkdirSync(path.join(dir, 'pro-billing'));
    fs.mkdirSync(path.join(dir, 'shared'));
    for (const [name, src] of Object.entries(sources)) {
      for (const m of src.matchAll(IMPORT)) if (!known(m[1])) throw new Error(name + ' imports ' + m[1] + ', which this checker does not load');
      fs.writeFileSync(path.join(dir, 'pro-billing', name.replace(/\.js$/, '.mjs')), src.replace(/(\bfrom\s*['"]\.{1,2}\/[^'"]+)\.js(['"])/g, '$1.mjs$2'));
    }
    const at = (n) => pathToFileURL(path.join(dir, 'pro-billing', n.replace(/\.js$/, '.mjs'))).href;
    const routerMod = await import(at('worker-paddle.js'));
    return { router: routerMod.default, routerMod, page: await import(at('pay-page.js')), core: await import(at('paddle-core.js')) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const committedVars = (toml) => {
  const out = {};
  const m = /^\s*\[vars\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/m.exec(String(toml).split('\n').map((l) => l.replace(/#.*$/, '')).join('\n'));
  if (m) for (const l of m[1].split('\n')) { const v = /^\s*([A-Za-z_]\w*)\s*=\s*"([^"]*)"\s*$/.exec(l); if (v) out[v[1]] = v[2]; }
  return out;
};
const readToml = () => fs.readFileSync(path.join(BILLING, 'wrangler.toml'), 'utf8');

/* ---------- reading a page ---------- */
/* Entities decoded in one pass (named, decimal and hex), then the characters that show nothing taken out: the soft
   hyphen, the zero-width space and joiners, the word joiner and the BOM. "VA&#8203;T" and "ta&shy;x" read as VAT and tax. */
const REFS = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00a0', shy: '\u00ad' };
const ZW = /[\u00ad\u200b-\u200d\u2060\ufeff]/g;
const decode = (s) => String(s).replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, d, h, n) => {
  const c = d !== undefined ? Number(d) : h !== undefined ? parseInt(h, 16) : null;
  return c === null ? (REFS[n.toLowerCase()] !== undefined ? REFS[n.toLowerCase()] : m) : c <= 0x10ffff ? String.fromCodePoint(c) : m;
}).replace(ZW, '');
/* Everything a page says outside its styles: the title, hidden text and all. Words that must NOT be said are read here. */
const visible = (html) => decode(String(html).replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
/* What a reader sees, as far as the markup tells: not the <head> or <title>, a <script>, <style>, <template> or
   <noscript>, nor an element with the hidden attribute or aria-hidden="true" and all inside it, and no attribute value.
   Words a page MUST carry count only here. "/>" closes a void element, or one in SVG or MathML; on any other element it
   is ignored, as a browser does. This is the fast check from the markup alone: it cannot see CSS (a class in PAGE_CSS
   that sets display:none or opacity:0). That is Chrome's job, in the browser rule 'shown' (pay-page-browser), which
   stages each kind of hiding red. A closed <details> counts as shown in both: one tap opens it. */
const UNSEEN = new Set(['head', 'title', 'script', 'style', 'template', 'noscript']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const attrsOf = (s) => {
  const out = {};
  for (const m of String(s).matchAll(/([^\s"'=<>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
};
function shown(html) {
  html = String(html);
  const tagRe = /<!--[\s\S]*?-->|<(\/?)([A-Za-z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let out = '', last = 0, skip = null, depth = 0, foreign = 0;
  for (let m; (m = tagRe.exec(html));) {
    if (!skip) out += html.slice(last, m.index);
    out += ' ';
    last = tagRe.lastIndex;
    if (!m[2]) continue;
    const tag = m[2].toLowerCase(), end = m[1] === '/', attrs = m[3] || '';
    if (end) {
      if ((tag === 'svg' || tag === 'math') && foreign) foreign--;
      if (skip === tag && --depth === 0) skip = null;
      continue;
    }
    if (tag === 'script' || tag === 'style') {  // raw text: its body is never markup, and never seen
      const close = new RegExp('</' + tag + '\\s*>', 'gi');
      close.lastIndex = last;
      last = tagRe.lastIndex = close.exec(html) ? close.lastIndex : html.length;
      continue;
    }
    const selfClosed = /\/\s*$/.test(attrs) && (VOID.has(tag) || foreign > 0 || tag === 'svg' || tag === 'math');
    if ((tag === 'svg' || tag === 'math') && !selfClosed) foreign++;
    if (VOID.has(tag) || selfClosed) continue;
    if (skip) { if (tag === skip) depth++; continue; }
    const a = attrsOf(attrs.replace(/\/\s*$/, ''));
    if (UNSEEN.has(tag) || 'hidden' in a || String(a['aria-hidden'] || '').trim().toLowerCase() === 'true') { skip = tag; depth = 1; }
  }
  if (!skip) out += html.slice(last);
  return decode(out).replace(/\s+/g, ' ').trim();
}
/* A page's sentences: a heading, the title, a paragraph and a list item each end one, and so do . ! and ?. A line wrap
   in the source ends nothing. Each attribute value a reader, a screen reader or a search engine is given (LABELS, as
   claims_truth_check.py reads them: meta content, alt, title, aria-label, value, placeholder) is a sentence of its own,
   on any tag, a block's too. A character that shows nothing (ZW) is taken out first: JavaScript's \s matches the BOM,
   which would otherwise split "ta\ufeffx" into two words. */
const BLOCK_TAGS = /^(?:html|head|body|title|main|header|footer|nav|section|div|h[1-6]|p|ul|ol|li|br)$/i;
const LABELS = ['content', 'alt', 'title', 'aria-label', 'value', 'placeholder'];
const sentencesOf = (html) => {
  const labels = [];
  const text = String(html).replace(ZW, '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/\s+/g, ' ')
    .replace(/<!--[\s\S]*?-->|<\/?([A-Za-z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g, (m, tag, attrs) => {
      if (!tag) return ' ';
      const a = attrsOf(attrs);
      for (const k of LABELS) if (a[k]) labels.push(a[k]);
      return BLOCK_TAGS.test(tag) ? '\n' : ' ';
    });
  return text.split('\n').concat(labels).flatMap((b) => decode(b).replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/)).filter(Boolean);
};
const tagTexts = (html, re) => [...String(html).matchAll(re)].map((m) => visible(m[1]));
/* Every <a> with an href, double-quoted, single-quoted or bare. */
const hrefs = (html) => [...String(html).matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))[^>]*>([\s\S]*?)<\/a>/gi)]
  .map((m) => ({ href: m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3], text: visible(m[4]) }));
const words = (s) => (String(s).match(/[A-Za-z0-9$][\w'.$-]*/g) || []).length;
const parsePolicy = (v) => {
  const out = {};
  for (const part of String(v || '').split(';')) { const t = part.trim().split(/\s+/).filter(Boolean); if (t.length) out[t[0].toLowerCase()] = t.slice(1); }
  return out;
};
const sha256b64 = (s) => require('crypto').createHash('sha256').update(String(s), 'utf8').digest('base64');

/* claims_truth_check.py's CATALOG (Paddle plan PR6a), when this tree has one: its USD entry, wherever it sits in the
   dict and in either quote. A CATALOG with no USD entry this can read is reported, so the comparison is never
   skipped quietly. */
function catalogUsd(py) {
  if (!/^CATALOG\s*=/m.test(py || '')) return { has: false };
  const dict = /^CATALOG\s*=\s*\{([^}]*)\}/m.exec(py);
  const usd = dict && /(['"])USD\1\s*:\s*\(\s*(\d+)\s*,\s*(\d+)\s*,?\s*\)/.exec(dict[1]);
  return usd ? { has: true, monthly: Number(usd[2]), annual: Number(usd[3]) } : { has: true, unread: true };
}
/* claims_truth_check.py's PRICING_LINE or TAX_LINE (PR6a), when this tree has one: a string literal, or adjacent literals
   in parentheses. undefined: not on this tree. null: there, but not in a shape this can read, which is reported. */
/* claims_truth_check.py has its tax rule (rule 6, PR6a) when it defines NOT_TAX_LINES or the TAX regex, or says "tax" at
   all: a rule renamed there (TAX_WORDS, TAX_EXCEPTIONS) still reads as one. Then both lines must be found: a line renamed
   there is red here, never a quiet skip. Before PR6a the file never says tax, and the skip is printed. */
const hasTaxRule = (py) => /^(?:NOT_TAX_LINES|TAX)\s*=/m.test(py || '') || /\btax\b/i.test(py || '');
function pyLine(py, name) {
  if (!new RegExp('^' + name + '\\s*=', 'm').test(py || '')) return undefined;
  const lit = '(?:\'[^\'\\n]*\'|"[^"\\n]*")';
  const m = new RegExp('^' + name + '\\s*=\\s*(\\((?:\\s*' + lit + ')+\\s*\\)|' + lit + ')\\s*$', 'm').exec(py);
  return m ? [...m[1].matchAll(/'([^'\n]*)'|"([^"\n]*)"/g)].map((x) => (x[1] !== undefined ? x[1] : x[2])).join('') : null;
}
/* claims_truth_check.py's UNBUILT (PR6a), when this tree has one: a tuple or list of string literals, over one line or
   several. undefined: not on this tree. null: there, but not in a shape this can read, which is reported. Its rule 7 is
   there when it says "coming soon" at all, and then UNBUILT must be found: a list renamed there is red here. */
const hasSoonRule = (py) => /^(?:UNBUILT|NOT_YET|SOON|OWN_LABEL)\s*=/m.test(py || '') || /coming soon/i.test(py || '');
function pyList(py, name) {
  if (!new RegExp('^' + name + '\\s*=', 'm').test(py || '')) return undefined;
  const lit = '(?:\'[^\'\\n]*\'|"[^"\\n]*")';
  const m = new RegExp('^' + name + '\\s*=\\s*[([]((?:\\s*' + lit + '\\s*,)*\\s*(?:' + lit + ')?\\s*,?\\s*)[)\\]]', 'm').exec(py);
  return m ? [...m[1].matchAll(/'([^'\n]*)'|"([^"\n]*)"/g)].map((x) => (x[1] !== undefined ? x[1] : x[2])) : null;
}

/* ---------- the static rules ---------- */
const ALLOWED_LINKS = { terms: SITE + '/terms/', privacy: SITE + '/privacy/', refund: SITE + '/refund/', app: SITE + '/app/' };
const SYSTEM_FONTS = new Set(['-apple-system', 'blinkmacsystemfont', 'segoe ui', 'roboto', 'helvetica neue', 'helvetica', 'arial', 'sans-serif',
  'georgia', 'times new roman', 'serif', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-rounded', 'ui-monospace', 'monospace']);
const PROPER = new Set(['Cubby', 'Pro', 'PDF', 'US', 'VAT', 'Paddle']);
const CAPS_OK = new Set(['PDF', 'VAT', 'USD', 'FAQ', 'RAS']);
const OTHER_CURRENCY = /£|€|₹|د\.إ|\b(AED|EUR|GBP|INR|CAD|AUD)\b/;
/* The founder's two lines (15 Dec 2026; the CEO approved them word for word), the words claims_truth_check.py's
   PRICING_LINE and TAX_LINE hold the site to. Paddle's prices use tax_mode "location": in the UK, the EU, Australia and
   India the price includes tax, in the US and Canada sales tax is added, and other countries follow Paddle's table. */
const PRICING_LINE = "$9 a month, or $90 a year. At checkout you'll see your price in your currency, with any tax shown before you pay.";
const TAX_LINE = 'In the UK, the EU, Australia and India, tax is included in your price. In the US and Canada, any sales tax where you live is added. Checkout shows it all before you pay.';
const TAX_WORD = /\btax(?:es|ed|able|ation)?\b|\bVAT\b|\bGST\b|\bHST\b/i;
/* The only sentences either page may name a tax in: the two lines' own, each whole. */
const APPROVED_TAX = new Set((PRICING_LINE + ' ' + TAX_LINE).split(/(?<=[.!?])\s+/));
/* TAX_LINE's sentences that name a tax. Alone, each is half the fact ("tax is included in your price" is not so in the
   US), so a page says them only inside the whole line. */
const TAX_HALVES = TAX_LINE.split(/(?<=[.!?])\s+/).filter((s) => TAX_WORD.test(s));
/* The Pro extras the page lists that are not built yet (founder, 17 Dec 2026), claims_truth_check.py's UNBUILT (PR6a),
   compared with it once this tree has it. Nobody pays for something absent: each is listed in an item of its own with
   its own "Coming soon" shown right after its name, in sentence case. Shipping one is taking it out of both lists, and
   then the label left after its name follows no name here, which is red, so each label comes off alone. */
const UNBUILT = Object.freeze(['Adaptive routines', 'Always-on reminders', 'Insights']);
/* Names as one pattern: any case, a space or a hyphen between words, singular or plural. */
const namedRe = (names) => new RegExp(names.map((n) => '\\b' + (n.endsWith('s') ? n.slice(0, -1) : n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  .replace(/[ -]+/g, '[\\s-]+') + 's?\\b').join('|'), 'gi');
const OWN_LABEL = /^\W{0,4}[Cc]oming soon\b/;  // read right where the name ends
/* Who runs Cubby (the founder's legal entity, 18 Dec 2026; the CEO approved the line), claims_truth_check.py's OPERATOR
   and RUN_BY (PR6a), compared with its RUN_BY once this tree has it. Both pages show RUN_BY, word for word, where a
   reader sees it (the footer they share), and every naming of the operator, in the text or an attribute, is exactly
   OPERATOR: no "RAS Inc" without its full stop, "RAS, Inc.", "Ras Inc." or "RAS Incorporated", no "RASInc." with no
   space, and no other company ending ("RAS LLC", "RAS Ltd.", "RAS FZ-LLC"). No "[Legal entity" placeholder is left. */
const OPERATOR = 'RAS Inc.';
const RUN_BY = 'Cubby is run by ' + OPERATOR;
/* RAS, its letters dotted or spaced or not, then any space, hyphen or none, then a company ending: Inc and the endings of
   the US, the UK, Europe, India, Australia and the UAE's free zones. claims_truth_check.py's NAMES_OPERATOR (PR6a) is the
   same pattern. */
const NAMES_OPERATOR = new RegExp('\\bR\\.?\\s?A\\.?\\s?S\\.?,?[\\s-]*(?:Inc(?:orporated)?|L\\.?L\\.?[CP]|L\\.?P|Ltd|Limited|Corp(?:oration)?'
  + '|Co(?:mpany)?|P\\.?L\\.?C|GmbH|AG|S\\.?A(?:\\.?S|\\.?R\\.?L)?|S\\.?R\\.?L|S\\.?L|B\\.?V|N\\.?V|Pty|Pvt'
  + '|FZ-?(?:E|CO|LLC)|DMCC)\\b\\.?', 'gi');
const PLACEHOLDER = /\[\s*legal\s+entity/i;
/* claims_truth_check.py has its operator rule (rule 10, PR6a) when it defines OPERATOR, RUN_BY or COPYRIGHT, or names
   the operator at all; then RUN_BY must be found there. */
const hasOperatorRule = (py) => /^(?:OPERATOR|RUN_BY|COPYRIGHT)\s*=/m.test(py || '') || /\bRAS Inc/.test(py || '');
/* Words, the title and footer included. The product page was 160 until the founder kept the full Pro list and approved
   the 34-word TAX_LINE (15 Dec 2026); it is 181 words with both, 186 with the three "Coming soon" labels the
   founder asked for (17 Dec 2026), and 192 with RUN_BY in the footer (18 Dec 2026; the done page is 39). */
const BRIEF = { product: 200, done: 60 };
/* What every answer must carry besides the policy. The exact table is test/paddle-workerd.test.js's; this is the floor. */
const REQUIRED_HEADERS = [['x-content-type-options', (v) => v === 'nosniff'], ['cache-control', (v) => v === 'no-store'],
  ['strict-transport-security', (v) => /max-age=\d{7,}/.test(v || '')], ['referrer-policy', (v) => !!v && v !== 'unsafe-url'],
  ['permissions-policy', (v) => !!v && !/\bpayment=\(\)/.test(v)]];

function familiesOf(css) {
  const out = [];
  for (const m of String(css).matchAll(/font-family\s*:\s*([^;}]+)/gi)) out.push(...m[1].split(','));
  for (const m of String(css).matchAll(/(?:^|[;{\s])font\s*:\s*([^;}]+)/gi)) {
    const f = /\d(?:px|rem|em|%|pt)(?:\s*\/\s*[\d.]+\w*)?\s+(.+)$/.exec(m[1].trim());
    out.push(...(f ? f[1] : m[1]).split(','));
  }
  return out.map((f) => f.trim().replace(/^["']|["']$/g, '').toLowerCase()).filter(Boolean);
}

/* t: everything one judgement reads (gatherStatic). Returns [[rule, message]]. */
function staticFindings(t) {
  const out = [];
  const bad = (rule, msg) => out.push([rule, msg]);
  const pages = { product: t.product, done: t.done };
  for (const [name, html] of Object.entries(pages)) {
    if (/<script\b/i.test(html) || /\son[a-z]+\s*=/i.test(html) || /javascript:/i.test(html) || /cdn\.paddle\.com/i.test(html)) bad('no-script', name + ' carries a script, a handler or a script URL');
    const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]);
    if (styles.length !== 1 || styles[0] !== t.css) bad('one-style', name + ' has ' + styles.length + ' <style> blocks, or one that is not PAGE_CSS (the policy hashes PAGE_CSS)');
    if (/\sstyle\s*=/i.test(html)) bad('one-style', name + ' has a style= attribute, which the hash cannot allow');
    const el = /<(link|img|iframe|object|embed|form|base|svg|video|audio|source)\b|<meta\s+http-equiv/i.exec(html);
    if (el) bad('one-style', name + ' has a <' + el[1] + '> (no image, frame, form or outside resource on this page)');
  }
  if (/url\s*\(|@import|@font-face|image-set\s*\(/i.test(t.css)) bad('css-local', 'the styles fetch something (url(), @import, @font-face)');
  const fams = familiesOf(t.css).filter((f) => !SYSTEM_FONTS.has(f));
  if (fams.length) bad('css-local', 'a font that is not a system font: ' + fams.join(', '));

  /* Links: only the four site pages and the support address, each page of the site present in this tree. */
  const need = { product: ['terms', 'privacy', 'refund', 'app', 'mail'], done: ['terms', 'privacy', 'refund', 'app', 'mail'] };
  const appText = { product: 'Open Cubby', done: 'Back to Cubby' };
  for (const [name, html] of Object.entries(pages)) {
    const links = hrefs(html);
    const has = new Set();
    for (const l of links) {
      const k = Object.keys(ALLOWED_LINKS).find((x) => ALLOWED_LINKS[x] === l.href) || (l.href === 'mailto:' + t.contact ? 'mail' : null);
      if (!k) { bad('links', name + ' links to ' + l.href + ', not one of the site pages or the support address'); continue; }
      has.add(k);
      if (k === 'app' && l.text !== appText[name]) bad('links', name + '\'s link to Cubby reads "' + l.text + '", not "' + appText[name] + '"');
    }
    for (const k of need[name]) if (!has.has(k)) bad('links', name + ' has no link to ' + (ALLOWED_LINKS[k] || 'mailto:' + t.contact));
    if (!shown(html).includes(t.contact)) bad('links', name + ' does not show the support address');
  }
  for (const [k, u] of Object.entries(ALLOWED_LINKS)) if (!t.exists(u.slice(SITE.length + 1))) bad('links', u + ' is linked but ' + u.slice(SITE.length + 1) + 'index.html is not in this tree');

  /* Prices: what the page quotes is the catalog, and the catalog is what the app and the pricing page sell. */
  const P = t.prices;
  const product = visible(t.product), done = visible(t.done), productShown = shown(t.product);
  const allowed = new Set([P.monthly, P.annual, +(P.annual / 12).toFixed(2)].map((n) => Number(n)));
  for (const [name, s] of [['product', product], ['done', done]]) {
    for (const m of s.matchAll(/\$\s?(\d+(?:\.\d{1,2})?)/g)) if (!allowed.has(Number(m[1]))) bad('prices', name + ' quotes $' + m[1] + ', not a catalog price');
    if (OTHER_CURRENCY.test(s)) bad('prices', name + ' names another currency: ' + OTHER_CURRENCY.exec(s)[0]);
  }
  if (P.currency !== 'USD') bad('prices', 'PRICES.currency is ' + P.currency + ', and the catalog sells in USD');
  /* Tax, in the founder's two lines: on either page, every sentence that names a tax (a heading, the title and the
     footer included) is one of PRICING_LINE's or TAX_LINE's own, whole, and TAX_LINE's come only inside the whole line;
     the product page shows TAX_LINE once, where a reader sees it (shown); and claims_truth_check.py, once it has its tax
     rule, holds the site to the same words. The price and trial sentences and the support address count only where
     shown too. */
  for (const [name, html] of Object.entries(pages)) {
    for (const s of sentencesOf(html)) if (TAX_WORD.test(s) && !APPROVED_TAX.has(s)) bad('prices', name + ' names a tax in words other than the founder\'s two lines: "' + s.slice(0, 120) + '"');
    const v = sentencesOf(html).join(' '), whole = v.split(TAX_LINE).length - 1;  // attribute values too
    for (const h of TAX_HALVES) if (v.split(h).length - 1 > whole) bad('prices', name + ' says part of TAX_LINE without the rest: "' + h.slice(0, 60) + '..."');
  }
  const taxSaid = productShown.split(TAX_LINE).length - 1;
  if (taxSaid !== 1) bad('prices', 'the product page shows TAX_LINE ' + taxSaid + ' times, not once');
  for (const [k, mine] of [['PRICING_LINE', PRICING_LINE], ['TAX_LINE', TAX_LINE]]) {
    const theirs = pyLine(t.claimsPy, k);
    if (theirs === null) bad('prices', 'claims_truth_check.py has a ' + k + ' this check cannot read, so the two checks\' words were not compared');
    else if (theirs === undefined && hasTaxRule(t.claimsPy)) bad('prices', 'claims_truth_check.py has its tax rule (rule 6) but no ' + k + ' this check can find, so the two checks\' words were not compared');
    else if (theirs !== undefined && theirs !== mine) bad('prices', 'claims_truth_check.py\'s ' + k + ' is not this check\'s: "' + theirs.slice(0, 80) + '"');
  }
  if (!productShown.includes('$' + P.monthly + ' a month') || !productShown.includes('$' + P.annual + ' a year') || !/\bUS dollars\b/.test(productShown)) bad('prices', 'the product page does not say $' + P.monthly + ' a month, $' + P.annual + ' a year, in US dollars');
  if (!t.appHtml.includes('$' + P.annual + ' a year') || !t.appHtml.includes('$' + P.monthly + ' a month')) bad('prices', 'the app\'s paywall does not quote $' + P.monthly + ' a month and $' + P.annual + ' a year (app/index.html)');
  /* Whole amounts: "$9" is not inside "$9.99" or "$90". */
  const quotes = (n) => new RegExp('\\$' + n + '(?!\\d|[.,]\\d)').test(t.pricingHtml);
  if (!quotes(P.monthly) || !quotes(P.annual)) bad('prices', 'the pricing page does not quote $' + P.monthly + ' and $' + P.annual);
  const cat = catalogUsd(t.claimsPy);
  if (cat.unread) bad('prices', 'claims_truth_check.py has a CATALOG with no USD entry this check can read, so its prices were not compared');
  else if (cat.has && (cat.monthly !== P.monthly || cat.annual !== P.annual)) bad('prices', 'claims_truth_check.py CATALOG is USD ' + cat.monthly + ' and ' + cat.annual + ', the page quotes ' + P.monthly + ' and ' + P.annual);

  /* Labels. Every naming of an extra in t.unbuilt, in either page's text or attributes, has "Coming soon" right after it,
     and every "Coming soon" follows one; and the product page shows each in a list item of its own carrying its label. */
  const named = namedRe(t.unbuilt), after = new RegExp('(?:' + named.source + ')\\W{0,4}$', 'i');
  for (const [name, html] of Object.entries(pages)) {
    for (const s of sentencesOf(html)) {
      for (const m of s.matchAll(named)) if (!OWN_LABEL.test(s.slice(m.index + m[0].length))) bad('soon', name + ' names "' + m[0] + '", not built yet, without its own "Coming soon": "' + s.slice(0, 100) + '"');
      for (const m of s.matchAll(/coming soon/gi)) if (!after.test(s.slice(0, m.index))) bad('soon', name + ' says "' + m[0] + '" after no extra in UNBUILT (shipped? take its label off): "' + s.slice(0, 100) + '"');
    }
  }
  const items = [...t.product.matchAll(/<li\b[^>]*>[\s\S]*?<\/li>/gi)].map((m) => shown(m[0]));
  for (const n of t.unbuilt) {
    const own = items.filter((i) => { const m = namedRe([n]).exec(i); return m && (i.match(named) || []).length === 1 && OWN_LABEL.test(i.slice(m.index + m[0].length)); });
    if (own.length !== 1) bad('soon', 'the product page shows ' + own.length + ' items that are "' + n + '" alone with its own "Coming soon", not 1');
  }
  const theirList = pyList(t.claimsPy, 'UNBUILT');
  if (theirList === null) bad('soon', 'claims_truth_check.py has an UNBUILT this check cannot read, so the two lists were not compared');
  else if (theirList === undefined && hasSoonRule(t.claimsPy)) bad('soon', 'claims_truth_check.py has its label rule (rule 7) but no UNBUILT this check can find, so the two lists were not compared');
  else if (theirList !== undefined && JSON.stringify(theirList) !== JSON.stringify([...t.unbuilt])) bad('soon', 'claims_truth_check.py\'s UNBUILT is not this check\'s: ' + JSON.stringify(theirList));

  /* The trial: for new subscribers only, in one sentence. */
  const trial = productShown.split(/(?<=[.!?])\s+/).find((s) => /7-day free trial/.test(s));
  if (!trial || !/\bnew to Pro\b|\bnew subscribers\b/.test(trial)) bad('trial', 'the product page does not offer the 7-day free trial to new subscribers only, in one sentence');

  /* Who runs Cubby: RUN_BY shown on both pages, the operator named only as OPERATOR wherever a page says it, no
     placeholder, and the same RUN_BY as claims_truth_check.py's. */
  for (const [name, html] of Object.entries(pages)) {
    if (!shown(html).includes(RUN_BY)) bad('seller', name + ' does not show "' + RUN_BY + '" where a reader sees it');
    /* Read across the sentence ends: "R.A.S. LLC" splits after "R.A.S.", so one sentence holds neither name. */
    const says = sentencesOf(html).join(' ');
    for (const m of says.matchAll(NAMES_OPERATOR)) if (m[0] !== OPERATOR) bad('seller', name + ' names the operator "' + m[0] + '", not exactly "' + OPERATOR + '": "' + says.slice(Math.max(0, m.index - 40), m.index + 60) + '"');
    if (PLACEHOLDER.test(decode(html))) bad('seller', name + ' still has a "[Legal entity" placeholder');
  }
  const theirRunBy = pyLine(t.claimsPy, 'RUN_BY');
  if (theirRunBy === null) bad('seller', 'claims_truth_check.py has a RUN_BY this check cannot read, so the two checks\' lines were not compared');
  else if (theirRunBy === undefined && hasOperatorRule(t.claimsPy)) bad('seller', 'claims_truth_check.py has its operator rule (rule 10) but no RUN_BY this check can find, so the two checks\' lines were not compared');
  else if (theirRunBy !== undefined && theirRunBy !== RUN_BY) bad('seller', 'claims_truth_check.py\'s RUN_BY is not this check\'s: "' + theirRunBy.slice(0, 80) + '"');

  /* Voice: DESIGN.md A1 and A7. */
  for (const [name, html] of Object.entries(pages)) {
    const text = visible(html);
    if (/—/.test(html)) bad('voice', name + ' has an em-dash');
    if (/(?<!\d)–|–(?!\d)/.test(text)) bad('voice', name + ' uses an en-dash as a dash (only between numbers)');
    if (/\s-{1,2}\s|\w--\w/.test(text)) bad('voice', name + ' uses a hyphen as a dash');
    const heads = tagTexts(html, /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi).concat(tagTexts(html, /<title>([\s\S]*?)<\/title>/gi), hrefs(html).map((l) => l.text));
    for (const h of heads) {
      const ws = h.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w));
      const up = ws.slice(1).map((w) => w.replace(/[^A-Za-z']/g, '')).filter((w) => /^[A-Z]/.test(w) && !PROPER.has(w));
      if (up.length) bad('voice', name + ': "' + h + '" is not sentence case (' + up.join(', ') + ')');
    }
    if (!/\byour?\b/i.test(text)) bad('voice', name + ' never speaks to the reader as you');
    if (/\busers?\b|\bcustomers?\b/i.test(text)) bad('voice', name + ' talks about the reader in the third person');
    const caps = (text.match(/\b[A-Z]{3,}\b/g) || []).filter((w) => !CAPS_OK.has(w));
    if (caps.length) bad('voice', name + ' shouts: ' + caps.join(', '));
    if (words(text) > BRIEF[name]) bad('voice', name + ' is ' + words(text) + ' words, past the ' + BRIEF[name] + ' a brief page keeps to');
  }

  /* Config: every value wrangler.toml commits is one this build serves. */
  const vars = committedVars(t.toml);
  for (const k of Object.keys(t.built)) if (!t.built[k].includes(vars[k])) bad('config', 'wrangler.toml commits ' + k + ' = ' + JSON.stringify(vars[k] === undefined ? null : vars[k]) + '; this build serves ' + t.built[k].join(', '));
  if (!/^\s*main\s*=\s*"worker-paddle\.js"\s*$/m.test(t.toml)) bad('config', 'wrangler.toml does not run worker-paddle.js');

  /* The policy: strict, the page's own style hash, on every answer (errors included), never report-only. */
  const want = t.expected;
  const wp = parsePolicy(want['Content-Security-Policy']);
  if (wp['script-src'] || wp['script-src-elem'] || wp['script-src-attr'] || (wp['default-src'] || []).join(' ') !== "'none'") bad('policy', 'the strict policy allows a script source or has no default-src \'none\'');
  if ((wp['style-src'] || []).join(' ') !== "'sha256-" + sha256b64(t.css) + "'") bad('policy', 'the strict policy\'s style hash is not PAGE_CSS\'s');
  for (const a of t.answers) {
    const h = a.headers;
    if (h['content-security-policy'] !== want['Content-Security-Policy']) bad('policy', a.label + ' (' + a.status + ') does not enforce the strict policy: ' + JSON.stringify(h['content-security-policy'] || null).slice(0, 120));
    if (h['reporting-endpoints'] !== want['Reporting-Endpoints']) bad('policy', a.label + ' has no Reporting-Endpoints for /csp-report');
    if (h['content-security-policy-report-only']) bad('policy', a.label + ' sends a report-only policy');
    for (const [k, test] of REQUIRED_HEADERS) if (!test(h[k])) bad('policy', a.label + ' (' + a.status + ') lacks ' + k + ' as required: ' + JSON.stringify(h[k] || null));
  }
  if (!t.answers.some((a) => a.status === 500)) bad('policy', 'no answer was a thrown error, so the error path was never judged');
  if (JSON.stringify(t.logs) !== '["pay_error Error"]') bad('error-log', 'the router logged ' + JSON.stringify(t.logs).slice(0, 160) + ', not one line naming the thrown error\'s type and nothing of its message');
  const hb = t.health;
  if (!hb || hb.ok !== true || hb.csp !== 'strict' || hb.payPage !== 'off' || hb.selling !== 'off' || hb.page !== t.pageId) bad('policy', '/health, run on the committed vars, does not say ok, strict, off, off and this tree\'s page id: ' + JSON.stringify(hb));
  return out;
}

/* Everything staticFindings reads, from this tree, with any module source replaced by `over`. */
async function gatherStatic(over) {
  const sources = Object.assign(treeSources(), over || {});
  const { router, routerMod, page, core } = await loadPay(sources);
  const toml = readToml();
  const env = committedVars(toml);
  const css = await core.cspHash(page.PAGE_CSS);
  const expected = core.cspHeaders('strict', { css });
  const logs = [];
  const call = async (label, p, init, e) => {
    const real = console.log;
    console.log = (...a) => logs.push(a.join(' '));
    let r;
    try { r = await router.fetch(new Request(PAY_BASE + p, init || {}), e === undefined ? env : e); } finally { console.log = real; }
    const headers = {};
    r.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    return { label, status: r.status, headers, text: await r.text() };
  };
  const answers = [
    await call('GET /', '/'), await call('GET /done', '/done'), await call('HEAD /', '/', { method: 'HEAD' }),
    await call('GET /health', '/health'), await call('GET /no-such-page', '/no-such-page'), await call('POST /', '/', { method: 'POST' }),
    await call('POST /csp-report as text/plain', '/csp-report', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' }),
    await call('a thrown error (an env that throws)', '/health', {}, new Proxy({}, { get() { throw new Error('staged'); } })),
  ];
  let health = null;
  try { health = JSON.parse(answers[3].text); } catch (e) { /* judged below */ }
  const file = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch (e) { return ''; } };
  return {
    product: page.PRODUCT_HTML, done: page.DONE_HTML, css: page.PAGE_CSS, prices: page.PRICES, contact: page.CONTACT, pageId: await page.pageId(),
    toml, built: routerMod.BUILT || {}, expected, answers, health, logs,
    appHtml: file('app/index.html'), pricingHtml: file('pricing/index.html'), claimsPy: file('tools/claims_truth_check.py'), unbuilt: UNBUILT,
    exists: (rel) => fs.existsSync(path.join(ROOT, rel, 'index.html')),
  };
}

async function runStatic() {
  console.log('\npay-page, static: ' + path.relative(process.cwd(), BILLING) + '/pay-page.js and the router, on this tree');
  const t = await gatherStatic();
  const found = staticFindings(t);
  for (const rule of ['no-script', 'one-style', 'css-local', 'links', 'prices', 'soon', 'trial', 'seller', 'voice', 'config', 'policy', 'error-log']) {
    const mine = found.filter((f) => f[0] === rule);
    ok(rule + (mine.length ? '' : ': ' + RULE_SAYS[rule]), mine.length === 0, mine.map((f) => f[1]).join('; '));
  }
  const cat = catalogUsd(t.claimsPy);
  console.log('  (prices held to app/index.html\'s paywall, pricing/index.html' + (cat.has && !cat.unread ? ' and claims_truth_check.py\'s CATALOG (USD ' + cat.monthly + ' and ' + cat.annual + ')'
    : cat.has ? '; claims_truth_check.py\'s CATALOG could not be read, which the prices rule reports' : '; claims_truth_check.py has no CATALOG on this tree, so it is not compared') + ')');
  const lines = ['PRICING_LINE', 'TAX_LINE'].filter((k) => pyLine(t.claimsPy, k) !== undefined);
  console.log('  (tax words held to the founder\'s two lines' + (lines.length ? ', and to claims_truth_check.py\'s ' + lines.join(' and ')
    : hasTaxRule(t.claimsPy) ? '; claims_truth_check.py has its tax rule but neither line, which the prices rule reports'
    : '; claims_truth_check.py has no tax rule and neither line on this tree, so they are not compared') + ')');
  const theirList = pyList(t.claimsPy, 'UNBUILT');
  console.log('  (labels held to UNBUILT, ' + t.unbuilt.join(', ') + (theirList ? ', the same as claims_truth_check.py\'s'
    : '; claims_truth_check.py has no UNBUILT on this tree, so the lists are not compared') + ')');
  const theirRunBy = pyLine(t.claimsPy, 'RUN_BY');
  console.log('  (who runs Cubby held to "' + RUN_BY + '"' + (theirRunBy ? ', the same as claims_truth_check.py\'s RUN_BY'
    : '; claims_truth_check.py has no RUN_BY on this tree, so the lines are not compared') + ')');
  console.log('  (' + words(visible(t.product)) + ' words on the product page, ' + words(visible(t.done)) + ' on the done page; page id ' + t.pageId + ')');
  return t;
}
const RULE_SAYS = {
  'no-script': 'neither page carries a script, a handler, a script URL or Paddle',
  'one-style': 'one <style>, exactly PAGE_CSS, and no image, frame, form, link or style= attribute',
  'css-local': 'the styles fetch nothing and use system fonts only',
  links: 'only the terms, privacy, refund and app pages and the support address, each in this tree; "Open Cubby" and "Back to Cubby"',
  prices: '$9 a month and $90 a year in US dollars, as the app and the pricing page sell it, no other amount or currency, and tax named only in the founder\'s two lines, TAX_LINE whole, and shown once on the product page',
  soon: 'each extra not built yet in an item of its own, its own "Coming soon" shown right after it, and none after anything else',
  trial: 'the 7-day free trial is for new subscribers, in one sentence',
  seller: 'both pages show "' + RUN_BY + '" where a reader sees it, the operator is named only "' + OPERATOR + '", no "[Legal entity" placeholder is left, and claims_truth_check.py\'s RUN_BY is the same',
  voice: 'no em-dash or dash stand-in, sentence case, second person, no shouting, brief',
  config: 'wrangler.toml runs the Paddle router with values this build serves',
  policy: 'every answer, a thrown error included, enforces paddle-core\'s strict policy with the page\'s style hash, and the floor headers; /health says so',
  'error-log': 'of eight answers, only the thrown error logged, one line naming its type and nothing of its message',
};

/* Each static rule staged red on its own, from the tree's own inputs. */
async function selfTestStatic(t) {
  console.log('\nself-test (static): each rule staged red, each companion green');
  const rep = (s, a, b) => { if (!s.includes(a)) throw new Error('stage does not apply: ' + a.slice(0, 60)); return s.replace(a, b); };
  /* claims_truth_check.py's shape once it has its tax rule (PR6a): the TAX regex, NOT_TAX_LINES and the two lines. */
  const RULE6_PY = "TAX = re.compile(r'\\btax\\b', re.I)\nNOT_TAX_LINES = {}\nPRICING_LINE = \"" + PRICING_LINE + '"\nTAX_LINE = (\'' + TAX_LINE + "')\n";
  const P = (f) => (x) => Object.assign({}, x, { product: f(x.product) });
  const D = (f) => (x) => Object.assign({}, x, { done: f(x.done) });
  /* The three labelled items as pay-page.js joins them. */
  const LABEL = ' <span class="soon">Coming soon</span>', ITEMS = UNBUILT.map((n) => '<li>' + n + LABEL + '</li>').join('\n');
  /* Each of NAMES_OPERATOR's company endings, and RAS with no space or a hyphen; claims_truth_check.py (PR6a) stages the
     same list. */
  const OPERATOR_VARIANTS = ['RASInc.', 'RAS-Inc.', 'R.A.S. LLC', 'RAS LLC', 'RAS L.L.C.', 'RAS LLP', 'RAS LP', 'RAS Ltd.', 'RAS Limited',
    'RAS Corp.', 'RAS Corporation', 'RAS Co.', 'RAS Company', 'RAS PLC', 'RAS GmbH', 'RAS AG', 'RAS S.A.', 'RAS SAS', 'RAS SARL',
    'RAS S.R.L.', 'RAS S.L.', 'RAS B.V.', 'RAS N.V.', 'RAS Pty Ltd', 'RAS Pvt. Ltd.', 'RAS FZE', 'RAS FZCO', 'RAS FZ-LLC', 'RAS DMCC'];
  const STAGES = [
    ['a script tag injected into the page', 'no-script', P((s) => rep(s, '</body>', '<script src="https://static.cloudflareinsights.com/beacon.min.js"></script></body>'))],
    ['an onclick handler', 'no-script', D((s) => rep(s, '<a class="cta"', '<a onclick="x()" class="cta"'))],
    ['Paddle.js named on the strict page', 'no-script', P((s) => rep(s, '</main>', '<p>https://cdn.paddle.com/paddle/v2/paddle.js</p></main>'))],
    ['a style= attribute', 'one-style', P((s) => rep(s, '<h1>', '<h1 style="color:red">'))],
    ['a second <style> block', 'one-style', D((s) => rep(s, '</head>', '<style>p{}</style></head>'))],
    ['an image from another host', 'one-style', P((s) => rep(s, '</main>', '<img src="https://example.com/x.png" alt=""></main>'))],
    ['a stylesheet link', 'one-style', P((s) => rep(s, '</head>', '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces"></head>'))],
    ['a web font in the styles', 'css-local', (x) => Object.assign({}, x, { css: x.css + '\nh1{font-family:"Fraunces",serif}' })],
    ['a url() in the styles', 'css-local', (x) => Object.assign({}, x, { css: x.css + '\nbody{background:url(https://example.com/bg.png)}' })],
    ['a link to another host', 'links', P((s) => rep(s, 'href="https://little-cubby.com/terms/"', 'href="https://evil.example/terms/"'))],
    ['a relative link (it would resolve on the pay host)', 'links', D((s) => rep(s, 'href="https://little-cubby.com/privacy/"', 'href="/privacy/"'))],
    ['a single-quoted link to another host', 'links', P((s) => rep(s, '</main>', "<p><a href='https://evil.example/'>More</a></p></main>"))],
    ['a bare link to another host', 'links', D((s) => rep(s, '</main>', '<p><a href=https://evil.example/>More</a></p></main>'))],
    ['the refund link gone', 'links', P((s) => rep(s, /<a href="https:\/\/little-cubby\.com\/refund\/">Refunds<\/a>/.exec(s)[0], 'Refunds'))],
    ['the support address gone from the done page', 'links', D((s) => s.split('support@little-cubby.com').join('help'))],
    ['"Back to Cubby" reworded', 'links', D((s) => rep(s, '>Back to Cubby<', '>Continue<'))],
    ['a linked page missing from the tree', 'links', (x) => Object.assign({}, x, { exists: (rel) => rel !== 'refund/' && x.exists(rel) })],
    ['a price that is not in the catalog', 'prices', P((s) => rep(s, '$9 a month', '$10 a month'))],
    ['another currency', 'prices', P((s) => rep(s, 'in US dollars', 'in US dollars (or £8)'))],
    ['the superseded "plus any sales tax where you live"', 'prices', P((s) => rep(s, 'or US dollars if not.', 'or US dollars if not, plus any sales tax where you live.'))],
    ['the old "with any sales tax or VAT for where you live"', 'prices', P((s) => rep(s, 'or US dollars if not.', 'or US dollars if not, with any sales tax or VAT for where you live.'))],
    ['VAT added to the tax line', 'prices', P((s) => rep(s, 'Checkout shows it all before you pay.', 'Checkout shows it all, VAT too, before you pay.'))],
    ['the tax line with a word changed', 'prices', P((s) => rep(s, 'tax is included in your price.', 'tax is included in the price.'))],
    ['a second tax line, prices including VAT', 'prices', P((s) => rep(s, '<h2>Questions</h2>', '<p>Prices include VAT.</p>\n<h2>Questions</h2>'))],
    ['a heading that names a tax', 'prices', P((s) => rep(s, '<h2>What it costs</h2>', '<h2>What it costs, with tax</h2>'))],
    ['the done page naming a tax', 'prices', D((s) => rep(s, 'Thank you for choosing Cubby Pro.', 'Thank you for choosing Cubby Pro. Your receipt shows the VAT you paid.'))],
    ['the done page\'s title naming a tax', 'prices', D((s) => rep(s, '<title>You\'re all set', '<title>Your tax receipt'))],
    ['the tax line said twice', 'prices', P((s) => rep(s, '<h2>Questions</h2>', '<p>' + TAX_LINE + '</p>\n<h2>Questions</h2>'))],
    ['the done page with half the tax line, its US sentence gone', 'prices', D((s) => rep(s, 'Thank you for choosing Cubby Pro.', 'Thank you for choosing Cubby Pro. ' + TAX_HALVES[0]))],
    ['the product page saying the US half of the tax line again', 'prices', P((s) => rep(s, '<h2>Questions</h2>', '<p>' + TAX_HALVES[1] + '</p>\n<h2>Questions</h2>'))],
    ['no tax line at all', 'prices', P((s) => rep(s, '<p>' + TAX_LINE + '</p>\n', ''))],
    /* The words a page must carry, carried only where no reader sees them. */
    ['the tax line only in a hidden paragraph', 'prices', P((s) => rep(s, '<p>' + TAX_LINE, '<p hidden>' + TAX_LINE))],
    ['the tax line only inside aria-hidden="true"', 'prices', P((s) => rep(s, '<p>' + TAX_LINE, '<p aria-hidden="true">' + TAX_LINE))],
    ['the tax line after a nested element inside a hidden one', 'prices', P((s) => rep(s, '<p>' + TAX_LINE + '</p>', '<div hidden><div>Note</div><p>' + TAX_LINE + '</p></div>'))],
    ['the tax line in a hidden <div/> ("/>" does not close a div)', 'prices', P((s) => rep(s, '<p>' + TAX_LINE + '</p>', '<div hidden/><p>' + TAX_LINE + '</p></div>'))],
    ['the tax line only in a <noscript>', 'prices', P((s) => rep(s, '<p>' + TAX_LINE + '</p>', '<noscript>' + TAX_LINE + '</noscript>'))],
    ['the tax line only in a <template>', 'prices', P((s) => rep(s, '<p>' + TAX_LINE + '</p>', '<template><p>' + TAX_LINE + '</p></template>'))],
    ['the tax line only in the title', 'prices', P((s) => rep(rep(s, '<p>' + TAX_LINE + '</p>\n', ''), '<title>Cubby Pro</title>', '<title>' + TAX_LINE + '</title>'))],
    ['the tax line only in an attribute value', 'prices', P((s) => rep(s, '<p>' + TAX_LINE + '</p>', '<p title="' + TAX_LINE + '"></p>'))],
    /* Words that must not be said, said where a plain-text match would miss them: an attribute, meta, an entity. */
    ['a paragraph\'s title naming a tax', 'prices', P((s) => rep(s, '<p class="lede">', '<p class="lede" title="No VAT or sales tax is ever added.">'))],
    ['the nav\'s aria-label naming a tax', 'prices', P((s) => rep(s, '<nav aria-label="Policies">', '<nav aria-label="Prices include VAT everywhere">'))],
    ['a meta description naming a tax', 'prices', P((s) => rep(s, '<meta name="viewport"', '<meta name="description" content="Cubby Pro prices include VAT, and no sales tax is ever added.">\n<meta name="viewport"'))],
    ['a single-quoted title naming a tax on the done page', 'prices', D((s) => rep(s, '<h1>', "<h1 title='VAT included'>"))],
    ['a value attribute naming a tax', 'prices', P((s) => rep(s, '<h2>Questions</h2>', '<p><data value="VAT included">Pro</data></p>\n<h2>Questions</h2>'))],
    ['a placeholder naming a tax', 'prices', D((s) => rep(s, '</main>', '<p><input placeholder="Your VAT number"></p></main>'))],
    ['half the tax line in a title attribute', 'prices', P((s) => rep(s, '<p class="lede">', '<p class="lede" title="' + TAX_HALVES[0] + '">'))],
    ['a zero-width space inside VAT', 'prices', P((s) => rep(s, '<h2>Questions</h2>', '<p>Prices include VA\u200bT everywhere.</p>\n<h2>Questions</h2>'))],
    ['a zero-width space inside VAT, as an entity', 'prices', P((s) => rep(s, '<h2>Questions</h2>', '<p>Prices include VA&#8203;T everywhere.</p>\n<h2>Questions</h2>'))],
    ['a word joiner inside VAT, as a hex entity', 'prices', P((s) => rep(s, '<h2>Questions</h2>', '<p>Prices include VA&#x2060;T everywhere.</p>\n<h2>Questions</h2>'))],
    ['a byte order mark inside tax', 'prices', P((s) => rep(s, '<h2>Questions</h2>', '<p>No sales ta\ufeffx is ever added.</p>\n<h2>Questions</h2>'))],
    ['a soft hyphen inside tax, as an entity', 'prices', P((s) => rep(s, '<h2>Questions</h2>', '<p>No sales ta&shy;x is ever added.</p>\n<h2>Questions</h2>'))],
    ['the price sentence hidden', 'prices', P((s) => rep(s, '<p>$9 a month', '<p hidden>$9 a month'))],
    ['the trial sentence hidden', 'trial', P((s) => rep(s, '<p>If you\'re new to Pro', '<p hidden>If you\'re new to Pro'))],
    ['the support address hidden on the done page', 'links', D((s) => rep(s, '<p>Questions? Email', '<p hidden>Questions? Email'))],
    ['claims_truth_check.py with another TAX_LINE', 'prices', (x) => Object.assign({}, x, { claimsPy: "TAX_LINE = 'Tax is included in your price.'\n" })],
    ['claims_truth_check.py with another PRICING_LINE', 'prices', (x) => Object.assign({}, x, { claimsPy: 'PRICING_LINE = "$9 a month, plus tax."\n' })],
    ['claims_truth_check.py with a TAX_LINE this check cannot read', 'prices', (x) => Object.assign({}, x, { claimsPy: 'TAX_LINE = make_line()\n' })],
    ['claims_truth_check.py with its tax rule and TAX_LINE renamed', 'prices', (x) => Object.assign({}, x, { claimsPy: RULE6_PY.replace('\nTAX_LINE =', '\nFOUNDER_TAX_LINE =') })],
    ['claims_truth_check.py with its tax rule and PRICING_LINE renamed', 'prices', (x) => Object.assign({}, x, { claimsPy: RULE6_PY.replace('\nPRICING_LINE =', '\nPRICE_LINE =') })],
    ['claims_truth_check.py with NOT_TAX_LINES and neither line', 'prices', (x) => Object.assign({}, x, { claimsPy: 'NOT_TAX_LINES = {}\n' })],
    ['claims_truth_check.py with rule 6 renamed (TAX_WORDS, TAX_EXCEPTIONS, FOUNDER_TAX_LINE)', 'prices', (x) => Object.assign({}, x, { claimsPy:
      RULE6_PY.replace('TAX = re.', 'TAX_WORDS = re.').replace('NOT_TAX_LINES =', 'TAX_EXCEPTIONS =').replace('\nTAX_LINE =', '\nFOUNDER_TAX_LINE =') })],
    ['the app\'s paywall selling another price', 'prices', (x) => Object.assign({}, x, { appHtml: x.appHtml.split('$9 a month').join('$12 a month') })],
    ['the pricing page quoting another price', 'prices', (x) => Object.assign({}, x, { pricingHtml: x.pricingHtml.replace(/\$90\b/g, '$99') })],
    ['claims_truth_check.py\'s CATALOG on another annual price', 'prices', (x) => Object.assign({}, x, { claimsPy: "CATALOG = {'USD': (9, 99)}\n" })],
    ['the same with a country price before it', 'prices', (x) => Object.assign({}, x, { claimsPy: "CATALOG = {'GBP': (7, 70), 'USD': (9, 99)}\n" })],
    ['the same in double quotes', 'prices', (x) => Object.assign({}, x, { claimsPy: 'CATALOG = {"USD": (9, 99)}\n' })],
    ['a CATALOG with no USD entry this can read', 'prices', (x) => Object.assign({}, x, { claimsPy: 'CATALOG = load_catalog()\n' })],
    ['the pricing page selling $9.99 and $90.99', 'prices', (x) => Object.assign({}, x, { pricingHtml: x.pricingHtml.replace(/\$9(?!\d)/g, () => '$9.99').replace(/\$90(?!\d)/g, () => '$90.99') })],
    /* Labels: each extra not built yet, its own "Coming soon", shown, in an item of its own. */
    ['the three extras in one item, no label', 'soon', P((s) => rep(s, ITEMS, '<li>Adaptive routines, always-on reminders and insights.</li>'))],
    ['one label after the three in one item', 'soon', P((s) => rep(s, ITEMS, '<li>Adaptive routines, always-on reminders and insights' + LABEL + '</li>'))],
    ['one item\'s label gone', 'soon', P((s) => rep(s, '<li>Insights' + LABEL, '<li>Insights'))],
    ['a label with the hidden attribute', 'soon', P((s) => rep(s, '<li>Always-on reminders <span class="soon">', '<li>Always-on reminders <span class="soon" hidden>'))],
    ['a label inside aria-hidden="true"', 'soon', P((s) => rep(s, '<li>Adaptive routines <span class="soon">', '<li>Adaptive routines <span class="soon" aria-hidden="true">'))],
    ['a label before its name', 'soon', P((s) => rep(s, '<li>Insights' + LABEL + '</li>', '<li><span class="soon">Coming soon</span> Insights</li>'))],
    ['a label only in a title attribute', 'soon', P((s) => rep(s, '<li>Insights' + LABEL + '</li>', '<li title="Coming soon">Insights</li>'))],
    ['a label shouted in capitals', 'soon', P((s) => rep(s, '<li>Insights <span class="soon">Coming soon', '<li>Insights <span class="soon">COMING SOON'))],
    ['an extra named in the lede with no label', 'soon', P((s) => rep(s, 'Pro adds a few extras.', 'Pro adds a few extras, insights among them.'))],
    ['an extra named in a meta description with no label', 'soon', P((s) => rep(s, '<meta name="viewport"', '<meta name="description" content="Pro adds insights.">\n<meta name="viewport"'))],
    ['the done page naming an extra with no label', 'soon', D((s) => rep(s, 'Thank you for choosing Cubby Pro.', 'Thank you for choosing Cubby Pro. Insights are on the way.'))],
    ['an extra dropped from the list', 'soon', P((s) => rep(s, '\n<li>Insights' + LABEL + '</li>', ''))],
    ['a label after a built extra', 'soon', P((s) => rep(s, '<li>Then &amp; Now keepsakes</li>', '<li>Then &amp; Now keepsakes' + LABEL + '</li>'))],
    ['Insights shipped (out of UNBUILT), its label still on', 'soon', (x) => Object.assign({}, x, { unbuilt: x.unbuilt.filter((n) => n !== 'Insights') })],
    ['claims_truth_check.py with another UNBUILT', 'soon', (x) => Object.assign({}, x, { claimsPy: "UNBUILT = ('Adaptive routines', 'Insights')\n" })],
    ['claims_truth_check.py with an UNBUILT this check cannot read', 'soon', (x) => Object.assign({}, x, { claimsPy: 'UNBUILT = tuple(load_unbuilt())\n' })],
    ['claims_truth_check.py with its label rule and UNBUILT renamed', 'soon', (x) => Object.assign({}, x, { claimsPy: "SOON = re.compile(r'coming soon')\nNOT_BUILT = ('Adaptive routines', 'Always-on reminders', 'Insights')\n" })],
    ['the trial offered to everyone', 'trial', P((s) => rep(s, 'If you\'re new to Pro, you start with', 'You start with'))],
    /* Who runs Cubby: RUN_BY shown on both pages, the operator named only as OPERATOR, no placeholder. */
    ['RUN_BY gone from the product page', 'seller', P((s) => rep(s, '<p>' + RUN_BY + '</p>\n', ''))],
    ['RUN_BY gone from the done page', 'seller', D((s) => rep(s, '<p>' + RUN_BY + '</p>\n', ''))],
    /* Each variant beside RUN_BY, which stays shown, so only the variant can turn the rule red. */
    ['"RAS Inc" without its full stop', 'seller', P((s) => rep(s, '</main>', '<p>Made by RAS Inc for families.</p></main>'))],
    ['"RAS, Inc."', 'seller', P((s) => rep(s, '</main>', '<p>Made by RAS, Inc. for families.</p></main>'))],
    ['"Ras Inc." on the done page', 'seller', D((s) => rep(s, '</main>', '<p>Ras Inc. reads every email.</p></main>'))],
    ['"RAS Incorporated"', 'seller', P((s) => rep(s, '</main>', '<p>Made by RAS Incorporated.</p></main>'))],
    ['"RAS INC."', 'seller', P((s) => rep(s, '</main>', '<p>Made by RAS INC. for families.</p></main>'))],
    /* No space, and every other company ending NAMES_OPERATOR knows, one stage each (copy skeptic, 18 Dec 2026). */
    ...OPERATOR_VARIANTS.map((v) => ['"' + v + '"', 'seller', P((s) => rep(s, '</main>', '<p>Made by ' + v + ' for families.</p></main>'))]),
    ['"RASInc." on the done page', 'seller', D((s) => rep(s, '</main>', '<p>RASInc. reads every email.</p></main>'))],
    ['RUN_BY reworded', 'seller', P((s) => rep(s, RUN_BY + '<', 'Cubby is a RAS Inc. app.<'))],
    ['RUN_BY with the hidden attribute', 'seller', P((s) => rep(s, '<p>' + RUN_BY, '<p hidden>' + RUN_BY))],
    ['RUN_BY inside aria-hidden="true" on the done page', 'seller', D((s) => rep(s, '<p>' + RUN_BY, '<p aria-hidden="true">' + RUN_BY))],
    ['RUN_BY only in a title attribute', 'seller', P((s) => rep(s, '<p>' + RUN_BY + '</p>', '<p title="' + RUN_BY + '"></p>'))],
    ['a variant in a meta description, RUN_BY still shown', 'seller', P((s) => rep(s, '<meta name="viewport"', '<meta name="description" content="Cubby Pro, by RAS Inc">\n<meta name="viewport"'))],
    ['the "[Legal entity" placeholder beside RUN_BY', 'seller', P((s) => rep(s, '</main>', '<p>Sold by [Legal entity to be confirmed].</p></main>'))],
    ['the placeholder in an HTML comment on the done page', 'seller', D((s) => rep(s, '</main>', '<!-- [Legal entity] --></main>'))],
    ['claims_truth_check.py with another RUN_BY', 'seller', (x) => Object.assign({}, x, { claimsPy: "RUN_BY = 'Cubby is run by RAS, Inc.'\n" })],
    ['claims_truth_check.py with a RUN_BY this check cannot read', 'seller', (x) => Object.assign({}, x, { claimsPy: "RUN_BY = 'Cubby is run by ' + OPERATOR\n" })],
    ['claims_truth_check.py with its operator rule and RUN_BY renamed', 'seller', (x) => Object.assign({}, x, { claimsPy: "OPERATOR = 'RAS Inc.'\nRUN_BY_LINE = 'Cubby is run by RAS Inc.'\n" })],
    ['an em-dash', 'voice', P((s) => rep(s, 'Pro adds a few extras.', 'Pro adds a few extras — nice ones.'))],
    ['an en-dash as a dash', 'voice', D((s) => rep(s, 'Thank you for choosing Cubby Pro.', 'Thank you – truly.'))],
    ['a hyphen as a dash', 'voice', D((s) => rep(s, 'Thank you for choosing Cubby Pro.', 'Thank you - truly.'))],
    ['a Title Case heading', 'voice', P((s) => rep(s, '<h2>What Pro includes</h2>', '<h2>What Pro Includes</h2>'))],
    ['a page that never says you', 'voice', D((s) => rep(rep(rep(s, 'Thank you for choosing Cubby Pro. It turns on for your family in Cubby shortly.', 'Pro turns on shortly.'), '<h1>You\'re all set</h1>', '<h1>All set</h1>'), '<title>You\'re all set', '<title>All set'))],
    ['the reader in the third person', 'voice', P((s) => rep(s, 'Pro adds a few extras.', 'Pro gives users a few extras.'))],
    ['shouting', 'voice', P((s) => rep(s, 'Pro adds a few extras.', 'Pro adds a few EXTRAS.'))],
    ['a page past brief', 'voice', D((s) => rep(s, '</main>', '<p>' + 'a little more to read '.repeat(20) + '</p></main>'))],
    ['the product page past brief', 'voice', P((s) => rep(s, '</main>', '<p>' + 'a little more to read '.repeat(10) + '</p></main>'))],
    ['CSP_MODE committed as golive-a', 'config', (x) => Object.assign({}, x, { toml: x.toml.replace(/^CSP_MODE = .*$/m, 'CSP_MODE = "golive-a"') })],
    ['PAY_PAGE committed on', 'config', (x) => Object.assign({}, x, { toml: x.toml.replace(/^PAY_PAGE = .*$/m, 'PAY_PAGE = "on"') })],
    ['SELLING not committed at all', 'config', (x) => Object.assign({}, x, { toml: x.toml.replace(/^SELLING = .*$/m, '') })],
    ['main back on the Stripe worker.js', 'config', (x) => Object.assign({}, x, { toml: x.toml.replace(/^main = .*$/m, 'main = "worker.js"') })],
  ];
  for (const [label, rule, f] of STAGES) {
    let got = [];
    try { got = staticFindings(f(t)); } catch (e) { got = [['threw', e.message]]; }
    ok('staged ' + label + ': ' + rule + ' goes RED', got.some((g) => g[0] === rule), got);
  }
  /* The policy rule reads the Worker's own answers, so these stage a changed module and judge its answers. */
  const src = treeSources();
  const MOD_STAGES = [
    ['the policy sent report-only', 'worker-paddle.js', 'if (p) for (const [k, v] of Object.entries(p)) h.set(k, v);',
      "if (p) for (const [k, v] of Object.entries(p)) h.set(k === 'Content-Security-Policy' ? 'content-security-policy-report-only' : k, v);"],
    ['a report-only policy beside the enforced one', 'worker-paddle.js', "  else h.set('content-security-policy', DENY_ALL);",
      "  else h.set('content-security-policy', DENY_ALL);\n  h.set('content-security-policy-report-only', \"default-src 'none'\");"],
    ['a thrown error answered without the headers', 'worker-paddle.js', '    return secure(res);', '    return res.status >= 500 ? res : secure(res);'],
    ['nosniff dropped from every answer', 'worker-paddle.js', "  'x-content-type-options': 'nosniff',\n", ''],
    ['the page\'s style not the hashed PAGE_CSS', 'pay-page.js', "'<style>' + PAGE_CSS + '</style>", "'<style>' + PAGE_CSS + 'p{}</style>"],
    ['/health reporting no page id', 'worker-paddle.js', 'page: await wordsId() };', 'page: null };'],
    ['a thrown error logged with its message', 'worker-paddle.js', "console.log('pay_error ' + String((e && e.name) || 'Error')", "console.log('pay_error ' + String((e && e.message) || 'Error')"],
  ];
  for (const [label, file, from, to] of MOD_STAGES) {
    if (!src[file].includes(from)) { ok('staged ' + label + ': the stage applies to ' + file, false, from); continue; }
    let got = [];
    try { got = staticFindings(await gatherStatic({ [file]: src[file].split(from).join(to) })); } catch (e) { got = [['threw', e.message]]; }
    const want = file === 'pay-page.js' ? ['one-style', 'policy'] : /logged/.test(label) ? ['error-log'] : ['policy'];
    ok('staged ' + label + ': ' + want.join(' or ') + ' goes RED', got.some((g) => want.includes(g[0])), got);
  }
  /* The loader mirrors workers/ and loads only the router's own graph (PR2): any other import is refused. */
  for (const [label, file, spec] of [['an import from the admin Worker', 'billing-store.js', '../admin/src/index.mjs'], ['an import of a module not on the list', 'paddle-api.js', './guard.js']]) {
    let threw = '';
    try { await loadPay(Object.assign({}, src, { [file]: "import { x } from '" + spec + "';\n" + src[file] })); } catch (e) { threw = String(e.message); }
    ok('staged ' + label + ' (' + file + '): the loader refuses it', threw.includes(file + ' imports ' + spec), threw.slice(0, 160));
  }
  /* Companions: each green. */
  const greens = [
    ['an en-dash between two numbers', D((s) => s.replace('</main>', '<p>For ages 0–3.</p></main>'))],
    ['the derived $7.50 a month', P((s) => s.replace('in US dollars.', 'in US dollars, about $7.50 a month paid yearly.'))],
    ['the tax line wrapped across source lines', P((s) => rep(s, 'any sales tax where you live', 'any sales\n  tax where you live'))],
    ['the pricing line\'s checkout sentence for the local currency one', P((s) => rep(s, 'At checkout you\'ll see your local currency if it\'s supported, or US dollars if not.', PRICING_LINE.split('. ')[1]))],
    ['claims_truth_check.py with the same two lines, one over two source lines', (x) => Object.assign({}, x, { claimsPy:
      'PRICING_LINE = "' + PRICING_LINE + '"\nTAX_LINE = (\'' + TAX_LINE.replace('sales tax ', "sales tax '\n            '") + '\')\n' })],
    ['a heading with a proper noun', P((s) => s.replace('<h2>What Pro includes</h2>', '<h2>What Cubby Pro includes</h2>'))],
    ['claims_truth_check.py\'s CATALOG at the same prices', (x) => Object.assign({}, x, { claimsPy: "CATALOG = {'USD': (9, 90)}\n" })],
    ['claims_truth_check.py with its tax rule and the same two lines', (x) => Object.assign({}, x, { claimsPy: RULE6_PY })],
    ['claims_truth_check.py with no tax rule and neither line (a tree before PR6a)', (x) => Object.assign({}, x, { claimsPy: "TAXI = 1\nALWAYS = {'item-by-item sharing': 'x'}\n" })],
    ['a hidden note and an aria-hidden mark beside the shown lines', P((s) => rep(s, '<h2>Questions</h2>', '<p hidden>Nothing here.</p><span aria-hidden="true">*</span>\n<h2>Questions</h2>'))],
    ['a soft hyphen inside a word of the tax line (it shows nothing)', P((s) => rep(s, 'tax is included in your price.', 'ta&shy;x is included in your price.'))],
    ['the same over several lines, with a country price after it', (x) => Object.assign({}, x, { claimsPy: "CATALOG = {\n    'USD': (9, 90),\n    'GBP': (7, 70),\n}\n" })],
    ['claims_truth_check.py with the same UNBUILT', (x) => Object.assign({}, x, { claimsPy: "UNBUILT = ('Adaptive routines', 'Always-on reminders', 'Insights')\nSOON = 1\n" })],
    ['the same as a list over several lines, in double quotes', (x) => Object.assign({}, x, { claimsPy: 'UNBUILT = [\n    "Adaptive routines",\n    "Always-on reminders",\n    "Insights",\n]\n' })],
    ['a running-text "(coming soon)" right after its name', P((s) => rep(s, 'Pro adds a few extras.', 'Pro adds a few extras, insights (coming soon) among them.'))],
    /* claims_truth_check.py ships it too: on a tree with PR6a's UNBUILT, the lists must still agree. */
    ['Insights shipped and its label taken off', (x) => Object.assign({}, x, { unbuilt: x.unbuilt.filter((n) => n !== 'Insights'), product: rep(x.product, '<li>Insights' + LABEL, '<li>Insights'),
      claimsPy: "UNBUILT = ('Adaptive routines', 'Always-on reminders')\n" })],
    ['claims_truth_check.py with the same OPERATOR and RUN_BY', (x) => Object.assign({}, x, { claimsPy: "OPERATOR = 'RAS Inc.'\nRUN_BY = 'Cubby is run by RAS Inc.'\n" })],
    ['the operator\'s possessive, RAS Inc.\'s', D((s) => rep(s, '</main>', '<p>RAS Inc.\'s team reads every email.</p></main>'))],
    ['words that only look like a name with an ending (extras co-sleeping, bras company, Ras Al Khaimah, rascal)', D((s) => rep(s, '</main>',
      '<p>Extras, co-sleeping tips. Nursing bras, company included. Ras Al Khaimah families. A rascal.</p></main>'))],
  ];
  for (const [label, f] of greens) { const got = staticFindings(f(t)); ok('companion: ' + label + ' is not flagged', got.length === 0, got); }
}

/* ---------- serving the Worker's answers locally (browser mode and the live judge's self-test) ---------- */
/* A port from the runner's own picker (`node tools/gates.js --free-ports=1`): inside EMU_PORT_RANGE when a session
   set one, else from 20000-32000, outside the ephemeral ranges; free at every address either way. */
const PORTS_USED = [];
function freePort() {
  const env = Object.assign({}, process.env);
  for (const k of Object.keys(env)) if (/^GIT_/.test(k)) delete env[k];
  const r = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'tools', 'gates.js'), '--free-ports=1'], { cwd: ROOT, env, encoding: 'utf8', timeout: 30000 });
  const p = Number(String(r.stdout || '').trim());
  if (r.status !== 0 || !(p > 0)) throw new Error('no free port from tools/gates.js --free-ports=1: ' + String((r.stdout || '') + (r.stderr || '')).trim().slice(0, 200));
  PORTS_USED.push(p);
  return p;
}
/* handler(Request) -> Response, on 127.0.0.1. Returns { base, close }. */
async function serve(handler) {
  const port = freePort();
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      try {
        const body = chunks.length && req.method !== 'GET' && req.method !== 'HEAD' ? Buffer.concat(chunks) : undefined;
        const r = await handler(new Request('http://127.0.0.1:' + port + req.url, { method: req.method, headers: req.headers, body }));
        const h = {};
        r.headers.forEach((v, k) => { h[k] = v; });
        res.writeHead(r.status, h);
        res.end(Buffer.from(await r.arrayBuffer()));
      } catch (e) { res.writeHead(502); res.end('serve: ' + e.message); }
    });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  /* close() alone waits for every open request; closeAllConnections() drops them, so no held socket can keep it. */
  const close = async () => {
    const before = Object.assign({}, AT);
    AT.visit = 'the server on port ' + port;
    await at('step', 'close');
    await within(10000, 'closing the server on port ' + port, new Promise((r) => { server.close(() => r()); server.closeAllConnections(); }));
    Object.assign(AT, before);
  };
  return { base: 'http://127.0.0.1:' + port, close };
}
/* The other host the staged pages reach for: a script and a pixel. */
const OUTSIDE = (req) => {
  const p = new URL(req.url).pathname;
  if (p === '/beacon.js') return new Response('window.__beacon = 1;', { headers: { 'content-type': 'text/javascript' } });
  if (p === '/pixel.png') return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'), { headers: { 'content-type': 'image/png' } });
  return new Response('no', { status: 404 });
};
/* A router whose answers are rewritten after it, as a zone or a broken deploy would. */
const wrapAnswers = (router, env, f) => async (req) => f(req, await router.fetch(req, env));
async function rewriteHtml(res, f) {
  const type = res.headers.get('content-type') || '';
  if (!/text\/html/.test(type)) return res;
  return new Response(f(await res.text()), { status: res.status, headers: res.headers });
}
function withHeaders(res, f) { const h = new Headers(res.headers); f(h); return new Response(res.body, { status: res.status, headers: h }); }

/* ---------- Chrome ---------- */
let browser = null;
async function chrome(offline) {
  if (browser) return browser;
  const puppeteer = require(path.join(ROOT, 'tools', 'node_modules', 'puppeteer-core'));
  const dl = require('./gate_downloads');
  await at('step', 'launching Chrome');
  browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', downloadBehavior: dl.downloadBehavior(), protocolTimeout: 60000,
    args: ['--no-sandbox', '--disable-gpu'].concat(offline ? [OFFLINE_RULES] : []) });
  return browser;
}
const originOf = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.origin : null; } catch (e) { return null; } };
/* Loads base+p and reports: completed requests to an origin `allowed` refuses, refused ones, policy violations. */
async function visit(base, p, allowed, opts = {}) {
  at('visit', opts.where || p);
  await at('step', 'newPage');
  const page = await within(30000, 'newPage', browser.newPage()).catch((e) => { throw tagged(e); });
  const seen = { status: 0, completed: [], refused: [], violations: [], errors: [] };
  try {
    await at('step', 'setup');
    if (opts.view) await page.setViewport(opts.view);
    if (opts.scheme) await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: opts.scheme }]);
    page.on('response', (r) => { const o = originOf(r.url()); if (o && !allowed(o)) seen.completed.push(o + ' (' + r.request().resourceType() + ')'); });
    page.on('requestfailed', (r) => { const o = originOf(r.url()); if (o && !allowed(o)) seen.refused.push({ origin: o, type: r.resourceType() }); });
    page.on('console', (m) => { const s = m.text(); if (s.startsWith('CSPV ') || /Content Security Policy/i.test(s)) seen.violations.push(s.slice(0, 220)); });
    page.on('pageerror', (e) => seen.errors.push(String((e && e.message) || e).slice(0, 200)));
    await page.evaluateOnNewDocument(() => document.addEventListener('securitypolicyviolation', (e) => console.log('CSPV ' + e.effectiveDirective + ' ' + e.blockedURI)));
    await at('step', 'goto');
    const res = await page.goto(base + p, { waitUntil: 'networkidle0', timeout: 30000 });
    seen.status = res ? res.status() : 0;
    await new Promise((r) => setTimeout(r, opts.linger || 300));
    await at('step', 'measure');
    if (opts.measure) seen.measure = await opts.measure(page);
  } catch (e) { throw tagged(e); } finally { await at('step', 'page.close'); await within(15000, 'page.close', page.close()); }
  /* A refused request is one the policy stopped (a violation names its origin); any other failure to a foreign
     host may still have left the browser, so it counts as completed. */
  for (const r of seen.refused) if (!seen.violations.some((v) => v.includes(r.origin))) seen.completed.push(r.origin + ' (' + r.type + ', failed without a policy refusal)');
  return seen;
}

/* Contrast, the focus ring and sideways scroll, measured in the page and judged with marketing_contrast_check's predicate. */
const { ratio, needed } = require('./marketing_contrast_check');
async function measurePage(page) {
  const out = await page.evaluate(() => {
    const parse = (c) => { const m = String(c).match(/[\d.]+/g); return m ? m.slice(0, 4).map(Number) : null; };
    const bodyBg = parse(getComputedStyle(document.body).backgroundColor) || [255, 255, 255, 1];
    const effBg = (el) => {
      const stack = [];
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
    const rows = [];
    const seen = new Set();
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let t;
    while ((t = w.nextNode())) {
      if (!t.nodeValue.trim()) continue;
      const el = t.parentElement; if (!el || seen.has(el)) continue; seen.add(el);
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
      rows.push({ fg: parse(cs.color).slice(0, 3), bg: effBg(el), px: parseFloat(cs.fontSize), w: parseInt(cs.fontWeight, 10) || 400, txt: t.nodeValue.trim().slice(0, 30) });
    }
    return { rows, bodyBg: bodyBg.slice(0, 3), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });
  await page.keyboard.press('Tab');
  out.ring = await page.evaluate(() => {
    const parse = (c) => { const m = String(c).match(/[\d.]+/g); return m ? m.slice(0, 4).map(Number) : null; };
    const el = document.activeElement; if (!el || el === document.body) return null;
    const cs = getComputedStyle(el);
    if (cs.outlineStyle === 'none' || !parseFloat(cs.outlineWidth)) return { none: true, txt: (el.textContent || '').trim().slice(0, 30) };
    let bg = parse(getComputedStyle(document.body).backgroundColor);
    for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && (c[3] === undefined || c[3] >= 1)) { bg = c; break; } }
    return { fg: parse(cs.outlineColor).slice(0, 3), bg: bg.slice(0, 3), txt: (el.textContent || '').trim().slice(0, 30) };
  });
  out.shown = await page.evaluate(shownInPage, [TAX_LINE, RUN_BY], UNBUILT.map((n) => [n, namedRe([n]).source]));
  return out;
}
/* Run in the page, after the measures: what the static rules cannot see, because CSS can hide it. Every <details> is
   opened first (a closed one counts as shown: one tap opens it).
   For each line (TAX_LINE, RUN_BY): count, how often the page's innerText holds it (innerText leaves out what
   display:none and visibility:hidden hide); seen, the smallest element holding it has a box and is not transparent
   (checkVisibility), and its words are painted where a reader can see them (painted).
   For each extra not built yet: every list item naming it shows "Coming soon" right after the name, sentence case, in
   its innerText (which applies text-transform, so capitals read as capitals) and in what is painted.
   painted(el): the words under el a reader can see. Each text node counts only where Chrome shows its element
   (checkVisibility) at 10px or more, with no clip or clip-path from it up to the root, and its boxes have real size,
   sit inside the document and are not cut away by a box that hides its overflow. The visually-hidden (sr-only)
   pattern, an off-screen position, transform:scale(0) and a tiny or transparent span inside the line each fail one of
   these. tools/marketing_contrast_check.js reads the site's price pages the same way. */
function shownInPage(lines, unbuilt) {
  const norm = (s) => String(s || '').replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  for (const d of document.querySelectorAll('details')) d.open = true;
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
  const soon = [];
  for (const [name, src] of unbuilt) {
    const re = new RegExp(src, 'i');
    const items = [...document.querySelectorAll('li')].filter((li) => re.test(norm(li.textContent)));
    if (!items.length) soon.push('no list item names "' + name + '"');
    for (const li of items) for (const [how, text] of [['shows', norm(li.innerText)], ['paints', painted(li)]]) {
      const m = re.exec(text);
      if (!m || !/^\W{0,4}[Cc]oming soon\b/.test(text.slice(m.index + m[0].length))) soon.push('Chrome ' + how + ' "' + text.slice(0, 60) + '", not "' + name + '" with its own "Coming soon"');
    }
  }
  return { lines: lines.map((line) => ({ count: norm(document.body.innerText).split(line).length - 1, seen: seen(document.body, line) })), soon };
}
const VIEWS = [{ name: '320px', view: { width: 320, height: 740, deviceScaleFactor: 1, isMobile: true, hasTouch: true } },
  { name: '1280px', view: { width: 1280, height: 900, deviceScaleFactor: 1 } }];
const MIN_TEXT = { '/': 12, '/done': 4 };
/* Every browser rule over one served base: [[rule, message]], plus what was seen. scope narrows the pages, views and
   schemes visited (a self-test stage that judges one rule needs one visit). */
async function browserFindings(base, scope = {}) {
  const out = [];
  out.lowest = {};
  const own = originOf(base);
  const bodies = {};
  for (const p of scope.pages || ['/', '/done']) for (const v of scope.views || VIEWS) for (const scheme of scope.schemes || ['light', 'dark']) {
    const where = p + ' at ' + v.name + ', ' + scheme;
    const s = await visit(base, p, (o) => o === own, { view: v.view, scheme, measure: measurePage, where: p + ' ' + v.name + ' ' + scheme });
    if (s.status !== 200) { out.push(['load', where + ' answered ' + s.status]); continue; }
    if (s.violations.length) out.push(['violation', where + ': ' + s.violations.join(' | ')]);
    if (s.completed.length) out.push(['foreign', where + ' loaded from ' + s.completed.join(', ')]);
    if (s.errors.length) out.push(['violation', where + ' threw: ' + s.errors.join(' | ')]);
    const m = s.measure;
    const lows = m.rows.filter((r) => r.bg && ratio(r.fg, r.bg) < needed(r.px, r.w)).map((r) => ratio(r.fg, r.bg) + ' < ' + needed(r.px, r.w) + ' "' + r.txt + '"');
    for (const r of m.rows.filter((x) => x.bg)) { const v = ratio(r.fg, r.bg); if (!(out.lowest[scheme] && out.lowest[scheme].v <= v)) out.lowest[scheme] = { v, txt: r.txt }; }
    if (lows.length) out.push(['contrast', where + ': ' + lows.slice(0, 3).join(' · ')]);
    const measured = m.rows.filter((r) => r.bg).length;
    if (measured < MIN_TEXT[p]) out.push(['measured', where + ': only ' + measured + ' text elements measured']);
    if (!m.ring || m.ring.none) out.push(['focus', where + ': Tab shows no focus ring' + (m.ring ? ' on "' + m.ring.txt + '"' : '')]);
    else if (ratio(m.ring.fg, m.ring.bg) < 3) out.push(['focus', where + ': the focus ring is ' + ratio(m.ring.fg, m.ring.bg) + ':1 on "' + m.ring.txt + '"']);
    if (m.overflow > 1) out.push(['overflow', where + ' scrolls sideways by ' + m.overflow + 'px']);
    const [tax, runBy] = m.shown.lines, hid = ', and where it sits is transparent, has no box or is not painted where a reader can see it';
    if (p === '/' && (tax.count !== 1 || !tax.seen)) out.push(['shown', where + ': Chrome shows TAX_LINE ' + tax.count + ' times, not once' + (tax.seen ? '' : hid)]);
    if (!runBy.count || !runBy.seen) out.push(['shown', where + ': Chrome shows RUN_BY ("' + RUN_BY + '") ' + runBy.count + ' times' + (runBy.seen ? '' : hid)]);
    if (p === '/' && m.shown.soon.length) out.push(['soon', where + ': ' + m.shown.soon.slice(0, 3).join('; ')]);
    bodies[p + ' ' + v.name + ' ' + scheme] = m.bodyBg.join(',');
  }
  for (const p of ['/', '/done']) for (const v of VIEWS) {
    const l = bodies[p + ' ' + v.name + ' light'], d = bodies[p + ' ' + v.name + ' dark'];
    if (l && d && l === d) out.push(['dark', p + ' at ' + v.name + ': dark and light have the same background, so dark was never measured']);
  }
  return out;
}

async function runBrowser() {
  console.log('\npay-page, browser: the Worker\'s own answers from this tree, in Chrome (offline: only 127.0.0.1 resolves)');
  at('stage', 'the tree\'s pages');
  await chrome(true);
  const { router } = await loadPay(treeSources());
  const env = committedVars(readToml());
  const srv = await serve((req) => router.fetch(req, env));
  try {
    const found = await browserFindings(srv.base);
    for (const rule of ['load', 'violation', 'foreign', 'contrast', 'measured', 'focus', 'overflow', 'dark', 'shown', 'soon']) {
      const mine = found.filter((f) => f[0] === rule);
      ok(rule + (mine.length ? '' : ': ' + BROWSER_SAYS[rule]), mine.length === 0, mine.map((f) => f[1]).join('; '));
    }
    console.log('  (lowest text contrast measured: ' + Object.entries(found.lowest).map(([k, x]) => x.v + ':1 ' + k + ' on "' + x.txt + '"').join(', ') + ')');
  } finally { await srv.close(); }
  if (URL_ARG) {
    at('stage', 'the footer\'s pages on ' + URL_ARG);
    const found = await footerFindings(URL_ARG);
    ok('the pages the footer and the button link to answer 200 on this tree (' + URL_ARG + ')', found.length === 0, found.map((f) => f[1]).join('; '));
  } else ok('the tree server was given, so the footer\'s pages can be asked', false, 'pass the tree server URL (tools/gates.js passes it as url)');
}
/* The site pages both pages link to, asked of a server holding the site: [[rule, message]]. */
async function footerFindings(base) {
  const out = [];
  for (const u of Object.values(ALLOWED_LINKS)) {
    const p = u.slice(SITE.length);
    await at('step', 'GET ' + p);
    const s = await new Promise((r) => {
      const q = http.get(base + p, { timeout: 15000 }, (res) => { res.resume(); r(res.statusCode); });
      q.on('timeout', () => q.destroy(new Error('no answer in 15 s'))).on('error', () => r(0));
    });
    if (s !== 200) out.push(['footer', base + p + ' answered ' + s]);
  }
  return out;
}
const BROWSER_SAYS = {
  load: '/ and /done answer 200 at 320px and 1280px, light and dark',
  violation: 'no policy violation and no page error on either page',
  foreign: 'nothing loads from any host but the page\'s own',
  contrast: 'every text clears WCAG AA (marketing_contrast_check\'s predicate) in light and dark',
  measured: 'each page had its text measured (12 on /, 4 on /done, at least)',
  focus: 'Tab shows a focus ring of 3:1 or more',
  overflow: 'no sideways scroll at 320px or 1280px',
  dark: 'dark mode was applied, so it was measured',
  shown: 'Chrome shows TAX_LINE on the product page once and RUN_BY on both pages, each with a box, not transparent and painted where a reader can see it, at both widths, light and dark',
  soon: 'Chrome shows and paints each extra not built yet with its own "Coming soon" right after it, in sentence case, at both widths, light and dark',
};

/* Each browser rule staged red against a local server. */
async function selfTestBrowser() {
  console.log('\nself-test (browser): each rule staged red on a local server');
  const src = treeSources();
  const env = committedVars(readToml());
  const outside = await serve(OUTSIDE);
  const tree = await loadPay(src);
  /* A router built from the tree's modules with file changed: each [from, to] pair must apply. */
  const variant = async (file, ...pairs) => {
    let out = src[file];
    for (let i = 0; i < pairs.length; i += 2) { if (!out.includes(pairs[i])) throw new Error('stage does not apply: ' + pairs[i]); out = out.split(pairs[i]).join(pairs[i + 1]); }
    return (await loadPay(Object.assign({}, src, { [file]: out }))).router;
  };
  /* TAX_LINE's paragraph in pay-page.js, and a class for it added to PAGE_CSS (the router hashes PAGE_CSS, so the
     strict policy lets the class apply). */
  const taxP = "'<p>" + TAX_LINE.slice(0, 20), css = "  '.lede{color:var(--soft)}',";
  const fine = (rule) => [css, css + "\n  '.fine{" + rule + "}',"];
  const hideBy = (rule) => variant('pay-page.js', ...fine(rule), taxP, taxP.replace('<p>', '<p class="fine">'));
  /* A rule for the labels, after PAGE_CSS's own .soon rule so it wins. */
  const lastCss = "  'footer a{color:var(--soft)}',", soonBy = (rule) => variant('pay-page.js', lastCss, lastCss + "\n  '.soon{" + rule + "}',");
  /* The visually-hidden pattern a site keeps for screen readers: in the page, out of sight. */
  const SR_ONLY = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0';
  const US = 'any sales tax where you live is added.', usIn = (rule) => variant('pay-page.js', ...fine(rule), US, '<span class="fine">' + US + '</span>');
  const ONE = { pages: ['/'], views: [VIEWS[1]], schemes: ['light'] };
  const STAGES = [
    ['a script injected after the Worker (the strict policy refuses it)', 'violation',
      wrapAnswers(tree.router, env, (req, res) => rewriteHtml(res, (h) => h.replace('</body>', '<script src="' + outside.base + '/beacon.js"></script></body>')))],
    ['no policy at all, and an image from another host', 'foreign',
      wrapAnswers(tree.router, env, (req, res) => rewriteHtml(withHeaders(res, (h) => h.delete('content-security-policy')), (h) => h.replace('</main>', '<img src="' + outside.base + '/pixel.png" alt=""></main>')))],
    ['soft text too light to read', 'contrast', await variant('pay-page.js', '--soft:#6E635B', '--soft:#C9BFB4')],
    ['the focus ring thrown away', 'focus', await variant('pay-page.js', "'a:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:6px}',", "'a:focus-visible{outline:none}',")],
    ['a page wider than a phone', 'overflow', await variant('pay-page.js', "'main{max-width:560px;", "'main{min-width:600px;max-width:560px;")],
    ['no dark styles', 'dark', await variant('pay-page.js', "'@media (prefers-color-scheme:dark){", "'@media (min-width:99999px){")],
    ['/done answering 500', 'load', wrapAnswers(tree.router, env, (req, res) => (new URL(req.url).pathname === '/done' ? new Response('no', { status: 500 }) : res))],
    ['the words hidden, so nothing is measured', 'measured', await variant('pay-page.js', "'main{max-width:560px;", "'main{visibility:hidden;max-width:560px;")],
    /* TAX_LINE in the markup, hidden by CSS: only Chrome sees it. One visit each. */
    ['the tax line given a class PAGE_CSS hides (.fine{display:none})', 'shown', await hideBy('display:none'), ONE],
    ['the tax line given a class PAGE_CSS makes transparent (.fine{opacity:0})', 'shown', await hideBy('opacity:0'), ONE],
    ['the tax line with style="display:none", the policy dropped so the style applies', 'shown',
      wrapAnswers(tree.router, env, (req, res) => rewriteHtml(withHeaders(res, (h) => h.delete('content-security-policy')), (h) => h.replace('<p>' + TAX_LINE, '<p style="display:none">' + TAX_LINE))), ONE],
    ['two words of the tax line in a span PAGE_CSS hides', 'shown',
      await variant('pay-page.js', ...fine('display:none'), taxP, taxP.replace('the EU, ', '<span class="fine">the EU, </span>')), ONE],
    /* "Once": the tax line shown twice, both where a reader sees them. */
    ['the tax line shown twice', 'shown', await variant('pay-page.js', taxP, "'<p>" + TAX_LINE + '</p>' + taxP.slice(1)), ONE],
    /* Painted where a reader can see it: each way of keeping text in the page but out of sight. */
    ['the tax line given the visually-hidden (sr-only) class', 'shown', await hideBy(SR_ONLY), ONE],
    ['the tax line moved off-screen (position:absolute;left:-9999px)', 'shown', await hideBy('position:absolute;left:-9999px'), ONE],
    ['the tax line cut away by clip-path:inset(50%)', 'shown', await hideBy('clip-path:inset(50%)'), ONE],
    ['the tax line on one line in a 1px box that hides its overflow, no clip', 'shown', await hideBy('display:block;width:1px;height:1px;overflow:hidden;white-space:nowrap'), ONE],
    ['the tax line at transform:scale(0)', 'shown', await hideBy('display:inline-block;transform:scale(0)'), ONE],
    ['the US sentence of the tax line in a span at font-size:6px', 'shown', await usIn('font-size:6px'), ONE],
    ['the US sentence of the tax line in a span at opacity:0', 'shown', await usIn('opacity:0'), ONE],
    ['RUN_BY given the visually-hidden (sr-only) class', 'shown',
      await variant('pay-page.js', ...fine(SR_ONLY), '<p>' + RUN_BY + '</p>', '<p class="fine">' + RUN_BY + '</p>'), ONE],
    /* Each "Coming soon" as Chrome shows it: hidden, transparent, or shouted by CSS. */
    ['the labels hidden by PAGE_CSS (.soon{display:none})', 'soon', await soonBy('display:none'), ONE],
    ['the labels made transparent by PAGE_CSS (.soon{opacity:0})', 'soon', await soonBy('opacity:0'), ONE],
    ['the labels put in capitals by PAGE_CSS (.soon{text-transform:uppercase})', 'soon', await soonBy('text-transform:uppercase'), ONE],
  ];
  const judgeStage = async (label, h, scope) => {
    at('stage', 'self-test "' + label + '"');
    const srv = await serve(typeof h === 'function' && h.length === 1 ? h : (req) => h.fetch(req, env));
    try { return await browserFindings(srv.base, scope); } catch (e) { return [['threw', e.message]]; } finally { await srv.close(); }
  };
  for (const [label, rule, h, scope] of STAGES) {
    const got = await judgeStage(label, h, scope);
    ok('staged ' + label + ': ' + rule + ' goes RED', got.some((g) => g[0] === rule), got.slice(0, 4));
  }
  /* ...and a closed <details> is shown: one tap opens it. */
  const closed = await judgeStage('the tax line inside a closed <details>', await variant('pay-page.js', taxP, "'<details><summary>More</summary>" + taxP.slice(1),
    "before you pay.</p>',", "before you pay.</p></details>',"), ONE);
  ok('companion: the tax line inside a closed <details> is shown (one tap opens it)', !closed.some((g) => g[0] === 'shown' || g[0] === 'threw'), closed.slice(0, 4));
  /* ...and a copy PAGE_CSS hides beside the shown line is not a second showing: Chrome counts what it shows. */
  const twin = await judgeStage('a hidden copy of the tax line beside the shown one', await variant('pay-page.js', ...fine('display:none'),
    taxP, "'<p class=\"fine\">" + TAX_LINE + '</p>' + taxP.slice(1)), ONE);
  ok('companion: a copy of the tax line PAGE_CSS hides, beside the shown one, is not counted', !twin.some((g) => g[0] === 'shown' || g[0] === 'threw'), twin.slice(0, 4));
  /* The footer's pages, asked of a stand-in site with no refund page. */
  at('stage', 'self-test: a site with no /refund/');
  const site = await serve((req) => new Response('page', { status: new URL(req.url).pathname === '/refund/' ? 404 : 200 }));
  try {
    const got = await footerFindings(site.base);
    ok('staged a site with no /refund/: footer goes RED', got.length === 1 && /\/refund\/ answered 404/.test(got[0][1]), got);
  } finally { await site.close(); }
  await outside.close();
}

/* ---------- pay(live) ---------- */
const MODES = ['strict', 'golive-a'];
/* What a mode lets the page load from, besides its own origin. */
const allowedFor = (mode, own) => (o) => o === own || (mode === 'golive-a' && /^https:\/\/([a-z0-9-]+\.)*paddle\.com$/.test(o));
/* The enforced policy, judged on its shape for a mode: nothing runs in strict, only Paddle's CDN and hashes in golive-a,
   no host outside paddle.com anywhere, and the frame, base and form locks. */
function policyShape(value, mode) {
  const out = [];
  const p = parsePolicy(value);
  if ((p['default-src'] || []).join(' ') !== "'none'") out.push("default-src is not 'none'");
  for (const d of ['frame-ancestors', 'base-uri', 'form-action']) if ((p[d] || []).join(' ') !== "'none'") out.push(d + " is not 'none'");
  const scripts = ['script-src', 'script-src-elem', 'script-src-attr'].filter((d) => p[d]);
  if (mode === 'strict' && scripts.length) out.push('strict, yet ' + scripts.join(', ') + ' is set');
  for (const d of scripts) for (const s of p[d]) if (!(mode === 'golive-a' && (s === 'https://cdn.paddle.com' || /^'sha256-[A-Za-z0-9+/]{43}='$/.test(s)))) out.push(d + ' allows ' + s);
  for (const [d, list] of Object.entries(p)) {
    if (d === 'report-uri' || d === 'report-to') continue;
    for (const s of list) {
      if (/^'(none|self)'$|^'sha256-/.test(s)) continue;
      if (mode === 'golive-a' && /^https:\/\/(\*\.)?([a-z0-9-]+\.)*paddle\.com$/.test(s)) continue;
      out.push(d + ' allows ' + s);
    }
  }
  return [...new Set(out)];
}
async function getJson(u) {
  const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
  let body = null;
  try { body = JSON.parse(await r.text()); } catch (e) { /* judged by the caller */ }
  return { status: r.status, body };
}
/* The judge. committed: wrangler.toml's [vars]; tree: { pageId, policy } of this tree; lookup: the DNS lookup (the
   system resolver for --live, a stand-in in the self-test, so no self-test answer depends on this machine's
   network). Returns { findings, notes }. */
async function judgeLive({ base, expect, committed, tree, offline, lookup = (h) => dns.promises.lookup(h) }) {
  const findings = [], notes = [];
  const red = (rule, msg) => findings.push([rule, msg]);
  const host = new URL(base).hostname;
  if (!net.isIP(host) && host !== 'localhost') {
    try { await lookup(host); } catch (e) {
      if (e.code === 'ENOTFOUND' || e.code === 'EAI_NONAME') {
        if (expect) red('not-deployed', host + ' has no DNS record, and --expect-config says the committed config is deployed');
        else if (committed.PAY_PAGE !== 'off') red('not-deployed', host + ' has no DNS record while the committed PAY_PAGE is ' + JSON.stringify(committed.PAY_PAGE || null) + ': payments depend on it');
        else notes.push('NOT DEPLOYED: ' + host + ' has no DNS record. Nothing is served, so nothing unsafe is, and the committed PAY_PAGE is off. After the deploy run this with --expect-config.');
        return { findings, notes };
      }
      red('dns', host + ' could not be looked up (' + e.code + '), so nothing was judged');
      return { findings, notes };
    }
  }
  let health;
  await at('step', 'GET /health');
  try { health = await getJson(base + '/health'); } catch (e) { red('health', '/health did not answer: ' + e.message); return { findings, notes }; }
  const hb = health.body || {};
  if (health.status !== 200 || hb.ok !== true) red('health', '/health answered ' + health.status + ' ' + JSON.stringify(health.body).slice(0, 160));
  const mode = MODES.includes(hb.csp) ? hb.csp : null;
  if (!mode) { red('health', '/health names no known CSP mode: ' + JSON.stringify(hb.csp)); return { findings, notes }; }
  for (const [label, p, init] of [['GET /', '/'], ['GET /done', '/done'], ['GET /health', '/health'], ['GET /csp-report', '/csp-report'], ['GET /no-such-page', '/no-such-page'],
    ['POST /csp-report as text/plain', '/csp-report', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' }]]) {
    let r;
    await at('step', label);
    try { r = await fetch(base + p, Object.assign({ redirect: 'manual', signal: AbortSignal.timeout(15000) }, init || {})); await r.arrayBuffer(); } catch (e) { red('answer', label + ' did not answer: ' + e.message); continue; }
    const csp = r.headers.get('content-security-policy');
    if (!csp) red('policy-missing', label + ' (' + r.status + ') enforces no policy' + (r.headers.get('content-security-policy-report-only') ? ' (only a report-only one)' : ''));
    else {
      for (const s of policyShape(csp, mode)) red('policy-loose', label + ': ' + s);
      if (expect && csp !== tree.policy['Content-Security-Policy']) red('config', label + ': the enforced policy is not this tree\'s strict policy byte for byte');
    }
    for (const [k, test] of REQUIRED_HEADERS) if (!test(r.headers.get(k))) red('headers', label + ' (' + r.status + ') lacks ' + k + ': ' + JSON.stringify(r.headers.get(k)));
    if (p === '/' && r.status !== 200) red('answer', 'GET / answered ' + r.status);
  }
  await chrome(offline);
  for (const p of ['/', '/done']) {
    const s = await visit(base, p, allowedFor(mode, originOf(base)), { linger: 1200 });
    if (s.status !== 200) red('answer', p + ' in Chrome answered ' + s.status);
    if (s.completed.length) red('foreign', p + ' loaded from a host the ' + mode + ' policy does not allow: ' + s.completed.join(', '));
    const refused = [...new Set(s.refused.map((r) => r.origin + ' (' + r.type + ')'))];
    if (refused.length) notes.push('refused on ' + p + ', never run: ' + refused.join(', '));
    /* Everything the policy blocked, the page's own host included (a script a zone adds is served from it): the
       directive and the origin, or the keyword for inline code. */
    const blocked = [...new Set(s.violations.filter((v) => v.startsWith('CSPV ')).map((v) => { const [d, u] = v.slice(5).split(' '); return d + ' ' + (originOf(u) || u); }))];
    if (blocked.length) notes.push('blocked by the policy on ' + p + ': ' + blocked.join(', '));
  }
  const deployed = { CSP_MODE: hb.csp, PAY_PAGE: hb.payPage, SELLING: hb.selling, page: hb.page };
  const want = { CSP_MODE: committed.CSP_MODE, PAY_PAGE: committed.PAY_PAGE, SELLING: committed.SELLING, page: tree.pageId };
  const diff = Object.keys(want).filter((k) => deployed[k] !== want[k]).map((k) => k + ': deployed ' + JSON.stringify(deployed[k]) + ', committed ' + JSON.stringify(want[k]));
  if (diff.length && expect) diff.forEach((d) => red('config', d));
  else if (diff.length) notes.push('DEPLOY PENDING (not a failure without --expect-config): ' + diff.join('; '));
  return { findings, notes };
}
async function treeFacts() {
  const { page, core } = await loadPay(treeSources());
  return { pageId: await page.pageId(), policy: core.cspHeaders('strict', { css: await core.cspHash(page.PAGE_CSS) }) };
}
async function runLive() {
  const base = URL_ARG || PAY_BASE;
  console.log('\npay(live): ' + base + (EXPECT ? ', expecting the committed config' : ', judged by the mode it reports (add --expect-config right after a deploy)'));
  const committed = committedVars(readToml());
  at('stage', 'pay(live) on ' + base);
  const { findings, notes } = await judgeLive({ base, expect: EXPECT, committed, tree: await treeFacts(), offline: false });
  for (const n of notes) console.log('  --   ' + n);
  const rules = ['not-deployed', 'dns', 'health', 'answer', 'policy-missing', 'policy-loose', 'headers', 'foreign', 'config'];
  for (const rule of rules) { const mine = findings.filter((f) => f[0] === rule); if (mine.length) ok(rule, false, mine.map((f) => f[1]).join('; ')); }
  if (!findings.length) ok(notes.some((n) => /^NOT DEPLOYED/.test(n)) ? 'nothing deployed and nothing needed yet' : 'the deployed pay host enforces its policy, carries its headers, loads nothing it should not' + (EXPECT ? ', and is the committed config and words' : ''), true);
}

/* The live judge, staged against local servers standing in for deploys (and a name with no DNS record). */
async function selfTestLive() {
  console.log('\nself-test (pay(live)\'s judge): local servers stand in for deploys');
  const src = treeSources();
  const toml = readToml();
  const committed = committedVars(toml);
  const tree = await treeFacts();
  const { router } = await loadPay(src);
  const env = committedVars(toml);
  const outside = await serve(OUTSIDE);
  const inject = (res) => rewriteHtml(res, (h) => h.replace('</body>', '<script src="' + outside.base + '/beacon.js"></script></body>'));
  const plain = (req) => router.fetch(req, env);
  const CASES = [
    ['the tree\'s own Worker, with --expect-config', plain, true, committed, []],
    ['a beacon injected after the Worker, refused by the strict policy', wrapAnswers(router, env, (req, res) => inject(res)), true, committed, [], /refused on \/, never run: http:\/\/127\.0\.0\.1:\d+ \(script\)/],
    ['a script from the page\'s own host injected after the Worker (as a zone could), blocked by the strict policy',
      wrapAnswers(router, env, (req, res) => rewriteHtml(res, (h) => h.replace('</body>', '<script src="/cdn-cgi/zone.js"></script></body>'))), false, committed, [],
      /^blocked by the policy on \/: script-src(-elem)? http:\/\/127\.0\.0\.1:\d+/],
    ['the same beacon with no policy', wrapAnswers(router, env, (req, res) => inject(withHeaders(res, (h) => h.delete('content-security-policy')))), false, committed, ['foreign', 'policy-missing']],
    ['the policy sent report-only', wrapAnswers(router, env, (req, res) => withHeaders(res, (h) => { h.set('content-security-policy-report-only', h.get('content-security-policy')); h.delete('content-security-policy'); })), false, committed, ['policy-missing']],
    ['a policy that lets another host run a script', wrapAnswers(router, env, (req, res) => withHeaders(res, (h) => h.set('content-security-policy', h.get('content-security-policy').replace("default-src 'none'", "default-src 'none'; script-src https://evil.example")))), false, committed, ['policy-loose']],
    ['a 404 with none of the headers', wrapAnswers(router, env, (req, res) => (res.status === 404 ? new Response('gone', { status: 404 }) : res)), false, committed, ['policy-missing', 'headers']],
    ['nosniff dropped', wrapAnswers(router, env, (req, res) => withHeaders(res, (h) => h.delete('x-content-type-options'))), false, committed, ['headers']],
    ['/ answering 404 (a deploy without the page)', wrapAnswers(router, env, (req, res) => (new URL(req.url).pathname === '/' ? withHeaders(new Response('Not found', { status: 404 }), (h) => res.headers.forEach((v, k) => h.set(k, v))) : res)), false, committed, ['answer']],
    ['/health not ok (a switch this build does not serve)', (req) => router.fetch(req, Object.assign({}, env, { PAY_PAGE: 'on' })), false, committed, ['health']],
    ['older words deployed, without --expect-config: DEPLOY PENDING only', wrapAnswers(router, env, async (req, res) => (new URL(req.url).pathname === '/health'
      ? new Response(JSON.stringify(Object.assign(JSON.parse(await res.text()), { page: '0000000000000000' })), { status: 200, headers: res.headers }) : res)), false, committed, [], /^DEPLOY PENDING .*page: deployed "0000000000000000"/],
    ['older words deployed, with --expect-config', wrapAnswers(router, env, async (req, res) => (new URL(req.url).pathname === '/health'
      ? new Response(JSON.stringify(Object.assign(JSON.parse(await res.text()), { page: '0000000000000000' })), { status: 200, headers: res.headers }) : res)), true, committed, ['config']],
    ['go-live A merged, the strict deploy not yet replaced: pending without --expect-config', plain, false, Object.assign({}, committed, { CSP_MODE: 'golive-a', PAY_PAGE: 'on', SELLING: 'on' }), [], /^DEPLOY PENDING .*CSP_MODE: deployed "strict", committed "golive-a"/],
    ['the same with --expect-config', plain, true, Object.assign({}, committed, { CSP_MODE: 'golive-a', PAY_PAGE: 'on', SELLING: 'on' }), ['config']],
  ];
  for (const [label, handler, expect, comm, want, note] of CASES) {
    at('stage', 'live judge "' + label + '"');
    const srv = await serve(handler);
    let r;
    try { r = await judgeLive({ base: srv.base, expect, committed: comm, tree, offline: true }); } catch (e) { r = { findings: [['threw', e.message]], notes: [] }; } finally { await srv.close(); }
    const rules = [...new Set(r.findings.map((f) => f[0]))];
    const good = want.length ? want.every((w) => rules.includes(w)) : r.findings.length === 0;
    ok((want.length ? 'staged ' + label + ': ' + want.join(' and ') + ' RED' : label + ': green') + (note ? ', and says so' : ''), good && (!note || r.notes.some((n) => note.test(n))), { findings: r.findings.slice(0, 4), notes: r.notes });
  }
  await outside.close();
  /* A host with no DNS record, answered by a stand-in resolver, so no answer here depends on this machine's
     network (a resolver that says EAI_AGAIN for a name it cannot reach is its own case below). */
  at('stage', 'live judge: no DNS record');
  const NX = 'https://pay.cubby-selftest.invalid';
  const asked = [];
  const resolver = (code) => async (h) => { asked.push(h); throw Object.assign(new Error('getaddrinfo ' + code + ' ' + h), { code }); };
  const nx = async (expect, comm, code) => judgeLive({ base: NX, expect, committed: comm, tree, offline: true, lookup: resolver(code || 'ENOTFOUND') });
  let r = await nx(false, committed);
  ok('no DNS record, PAY_PAGE off committed: NOT DEPLOYED, green', r.findings.length === 0 && r.notes.some((n) => /^NOT DEPLOYED/.test(n)), r);
  r = await nx(true, committed);
  ok('no DNS record with --expect-config: not-deployed RED', r.findings.some((f) => f[0] === 'not-deployed'), r);
  r = await nx(false, Object.assign({}, committed, { PAY_PAGE: 'on' }));
  ok('no DNS record while PAY_PAGE on is committed: not-deployed RED', r.findings.some((f) => f[0] === 'not-deployed'), r);
  r = await nx(false, committed, 'EAI_AGAIN');
  ok('a resolver that cannot answer (EAI_AGAIN): dns RED, never read as not deployed', r.findings.some((f) => f[0] === 'dns') && !r.notes.some((n) => /^NOT DEPLOYED/.test(n)), r);
  ok('each of the four asked the stand-in resolver, not this machine\'s', asked.length === 4 && asked.every((h) => h === new URL(NX).hostname), asked);
}

(async () => {
  try {
    if (LIVE) await runLive();
    else if (BROWSER) {
      await runBrowser(); if (SELF) { await selfTestBrowser(); await selfTestLive(); }
      const band = /^(\d+)-(\d+)$/.exec(process.env.EMU_PORT_RANGE || '');
      const out = band ? PORTS_USED.filter((p) => p < Number(band[1]) || p > Number(band[2])) : [];
      ok('the ' + PORTS_USED.length + ' local servers took their ports from tools/gates.js\'s picker' + (band ? ', all inside EMU_PORT_RANGE ' + band[0] : ' (no EMU_PORT_RANGE set)'), PORTS_USED.length > 0 && out.length === 0, 'outside the band: ' + out.join(', '));
    }
    else { const t = await runStatic(); if (SELF) await selfTestStatic(t); }
  } catch (e) { ok('the run finished (it threw at ' + ((e && e.at) || where()) + ')', false, (e && e.stack) || e); }
  /* Every judgement is in by now, so Chrome that will not close is killed and named, not failed. */
  let unclosed = '';
  if (browser) {
    at('stage', 'shutdown');
    await at('step', 'browser.close');
    await within(15000, 'browser.close', browser.close()).catch((e) => {
      unclosed = ' (' + e.message + ', so it was killed)';
      try { browser.process().kill('SIGKILL'); } catch (k) { /* puppeteer kills it on exit too */ }
    });
  }
  if (finished) return;
  finished = true;
  end(fail ? 1 : 0, '\n' + pass + ' passed, ' + fail + ' failed\n' + TAG + ': ' + (fail ? 'FAIL' : 'PASS') + unclosed + '\n\n');
})();
