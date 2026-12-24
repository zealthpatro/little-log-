#!/usr/bin/env python3
"""Claims the site and the app make must stay true.

1. Four claims the app does not keep must not come back: sharing "item by item" (it is grouped),
   "170 countries" of schedules (11 national vaccine schedules plus a WHO-based fallback), export
   "any time" for everyone (guardians only), and a caregiver who "sees the day" only (19 Dec 2026: a
   caregiver reads earlier shared entries and circle photos; no day-only role exists yet; the homepage
   promised one).
2. Prices. On PRICE_PAGES, the pages that quote Cubby Pro's price, every amount is one in CATALOG,
   the prices set up in Paddle, or one derived from them ($7.50 a month is $90 a year). Any other
   currency is red: Paddle does not sell in AED at all. Change the Paddle catalog and CATALOG together.
   Amounts are read as written, so one split across tags or built up in script is not seen.
3. The no-third-party promise. Every served page, meta tag, structured-data string, manifest and
   text file that says no outside party tracks you or runs code here is listed in PROMISES, phrase by
   phrase, and each phrase is marked KEEPS or FALSE_ONCE_PADDLE (the founder's call). A page or phrase
   that PROMISE finds and PROMISES does not list is red, and so is a listed phrase that is gone.
4. Once a committed Worker config sets PAY_PAGE = "on" (Paddle's script then loads on the checkout
   page), any FALSE_ONCE_PADDLE phrase still on a page is red. The switch lives in PAY_CONFIG; if that
   file is gone the check is red rather than reading the switch as off, and a PAY_PAGE set in any other
   wrangler config counts too.
5. Billing words on BILLING_PAGES. The free trial is for new subscribers, so every sentence offering it
   says so. Paddle shows a local currency only where it supports one, so every sentence promising a
   local currency at checkout says what happens otherwise.
6. Tax words (the founder's two lines, 15 Dec 2026). On every served page outside articles/, every
   sentence that names a tax (tax, VAT, GST, HST, sales tax) is one of the sentences of PRICING_LINE or
   TAX_LINE, word for word, or a whole sentence listed in NOT_TAX_LINES with its reason. No list guesses
   which sentences are about Pro: outside articles/ the site talks tax only about Pro. Inside articles/
   the same holds on an article that quotes a catalog price; the rest write about a family's own tax
   (Child Benefit, tax credits). Served is what .assetsignore leaves the deploy (mockups/ is served,
   design/ is not), and a served page is each .html, .txt and .webmanifest in it (READ): served app JS and JSON
   are not read here, but for the /app/ landing's words in rules 7 to 10. A sentence is read from the text, from the attribute values a reader, a screen
   reader or a search engine is given (content, alt, title, aria-label, value, placeholder; meta
   included) and from the JSON-LD strings, with zero-width characters taken out first. TAX_LINE's
   sentences come only inside the whole line, never half of it, in any served file. What a page must
   carry (NEEDS) counts only where a reader sees it: here from the markup (shown()), and in Chrome in
   tools/marketing_contrast_check.js (gate mkt-contrast), which is what catches CSS hiding. /pricing/
   shows both lines, /faq/ shows TAX_LINE in every answer to PRO_QUESTION and says it in each of that
   question's structured-data answers, and every other page in BILLING_PAGES shows one of the two.
7. What Pro offers (the founder's copy decisions, 16-17 Dec 2026), read in every served page outside articles/, in
   the pay page's source (PAY_PAGE_SRC) and in the /app/ landing's script (APP_LANDING), as rule 6 reads them. Each extra in UNBUILT, wherever it is named, has "coming
   soon" right after it, its own label, shown wherever the name is shown; a "coming soon" after no name in UNBUILT is
   red, so shipping one is taking it out of UNBUILT and then its labels off. NOT_YET lists what may wait, with why.
8. MEDICINE_LINE, word for word, shown under /pricing/'s Pro list and in the FAQ's answer to PRO_QUESTION, and said in
   that question's structured data (MED_NEEDS); no sentence names always-on reminders and medicine together.
9. Free tastes, as an allowlist: a sentence that promises a taste or a free try names a treat in TASTED, says no every,
   each, all or any (QUANTIFIER), no other, more, whole, else, full or entire (BEYOND), and names no extra in UNBUILT. A
   "free" that is the trial's or the free plan's promises no taste. app/index.html names its treat only at run time, so
   there the last three are read, and its // comments are not.
10. Who runs Cubby (18 Dec 2026): the entity is named exactly OPERATOR, "RAS Inc.", on every served page outside
   articles/, in the pay page's source and the /app/ landing, never with another company ending or with no space; no
   "[Legal entity" placeholder is left in any served file; the terms, privacy and refund pages (and the pay page) show
   their OPERATOR_NEEDS line; every served page but NO_FOOTER shows COPYRIGHT, "© RAS Inc.", in its last footer (python3
   tools/site_footer.py stamps it), and so does each footer the /app/ landing draws, but what NOT_YET names for PR6.

  python3 tools/claims_truth_check.py              judge this checkout
  python3 tools/claims_truth_check.py --self-test  stage each kind of false claim and require red,
                                                   and the true wording next to it green
  python3 tools/claims_truth_check.py --needs      NEEDS and MED_NEEDS as JSON, with UNBUILT and COPYRIGHT, for
                                                   mkt-contrast's check in Chrome
"""
import functools
import html
import json
import os
import re
import subprocess
import sys
import tempfile
from html.parser import HTMLParser

DOCS = ('LAUNCH-PRIVACY-WEDGE.md', 'INSTAGRAM-PLAYBOOK.md', 'docs/plans/2026-08-04-app-store-listing.md')
ALWAYS = {'item-by-item sharing': r'item[ -]by[ -]item|part by part',
          '170-country schedules': r'\b170[ -]countr',
          'day-only caregiver': r'sees the day\b|\bday[ -]only\b|only (?:sees|see) (?:today|the day)'}
EXPORT = r'export[^.!?<>"]{0,60}?(?:any ?time|whenever)'
QUALIFIED = r'parent|guardian|either of you'


def problems(path, text):
    out = []
    for n, line in enumerate(text.split('\n'), 1):
        for name, pat in ALWAYS.items():
            if re.search(pat, line, re.I):
                out.append(f'{path}:{n} {name}')
        if path == 'app/index.html':
            continue  # the app shows its export row to guardians only
        for sentence in re.split(r'(?<=[.!?])\s+|[<>"]', line):
            if re.search(EXPORT, sentence, re.I) and not re.search(QUALIFIED, sentence, re.I):
                out.append(f'{path}:{n} export promised to everyone')
    return out


# ---- 2. Prices -------------------------------------------------------------------------------------

# The Pro prices in the Paddle catalog, by currency. A country price the founder adds goes here too.
CATALOG = {'USD': (9, 90)}
# Amounts that follow from the catalog: the free plan, and the yearly price as a monthly figure.
DERIVED = {'USD': (0, 7.5)}
PRICE_PAGES = ('index.html', 'pricing/index.html', 'faq/index.html', 'refund/index.html', 'terms/index.html',
               'how-it-works/index.html', 'app/index.html')
# Money-shaped text on those pages that is not a price. Each has its reason; an entry that no longer
# matches anything is red, so this list cannot quietly outlive its text.
NOT_PRICES = {
    'terms/index.html': [('the liability cap in section 9', '(b) USD 50')],
    'app/index.html': [('a regex back-reference in the inlined /acq.js', "'$1'")],
}
SYMBOLS = {'$': 'USD', 'US$': 'USD', '£': 'GBP', '€': 'EUR', '₹': 'INR', '¥': 'JPY', '₩': 'KRW', '₪': 'ILS',
           '₺': 'TRY', '₽': 'RUB', '฿': 'THB', '₫': 'VND', 'R$': 'BRL', 'A$': 'AUD', 'C$': 'CAD', 'NZ$': 'NZD',
           'HK$': 'HKD', 'S$': 'SGD', 'MX$': 'MXN', 'Dh': 'AED', 'Dhs': 'AED', 'د.إ': 'AED'}
CODES = ('USD AED SAR QAR KWD BHD OMR GBP EUR INR JPY AUD CAD CHF HKD SGD SEK NOK DKK PLN CZK HUF ILS KRW '
         'MXN NZD BRL ARS COP CNY THB TRY TWD UAH VND ZAR RUB').split()
_SYM = '|'.join(re.escape(s) for s in sorted(SYMBOLS, key=len, reverse=True))
_CODE = '|'.join(CODES)
_NUM = r'(\d+(?:,\d{3})*(?:\.\d+)?)'
MONEY = re.compile(r'(?<![\w$])(' + _SYM + r')\s?' + _NUM + r'|\b(' + _CODE + r')\s?' + _NUM
                   + r'|' + _NUM + r'\s?(' + _CODE + r')\b')
# A currency named with no amount next to it (a picker's option, a symbol in a price table).
NAMED = re.compile(r'(?<![\w$])(' + '|'.join(re.escape(s) for s in sorted(SYMBOLS, key=len, reverse=True)
                                             if SYMBOLS[s] != 'USD') + r')(?![A-Za-z])|\b(' + _CODE + r')\b')


def _allowed(cur, amount):
    return amount in CATALOG.get(cur, ()) or amount in DERIVED.get(cur, ())


def _money(m):
    """A MONEY match as (currency, amount)."""
    if m.group(1):
        cur, num = SYMBOLS[m.group(1)], m.group(2)
    elif m.group(3):
        cur, num = m.group(3), m.group(4)
    else:
        cur, num = m.group(6), m.group(5)
    return cur, float(num.replace(',', ''))


def price_problems(path, text):
    out = []
    text = html.unescape(text)
    for why, phrase in NOT_PRICES.get(path, []):
        if phrase not in text:
            out.append(f'{path} NOT_PRICES entry "{phrase}" ({why}) matches nothing: delete it')
        text = text.replace(phrase, ' ' * len(phrase))
    for n, line in enumerate(text.split('\n'), 1):
        for m in MONEY.finditer(line):
            cur, amount = _money(m)
            if not _allowed(cur, amount):
                out.append(f'{path}:{n} a price that is not in the catalog: "{m.group(0).strip()}"')
        for m in NAMED.finditer(line):
            cur = SYMBOLS.get(m.group(1)) if m.group(1) else m.group(2)
            if cur not in CATALOG:
                out.append(f'{path}:{n} a currency the catalog does not sell in: "{m.group(0)}"')
    return out


# ---- 3 and 4. The no-third-party promise -----------------------------------------------------------

# Every way the site says, or could say, that nothing from outside tracks you or runs here. Broad on
# purpose: a phrasing it misses is a promise nobody re-checks when Paddle's script goes live.
PROMISE = re.compile('|'.join([
    r"\bno\s+third[- ]part(?:y|ies)\b",
    r"\bthird[- ]part(?:y|ies)(?:\s+[\w-]+){0,3}?\s+(?:trackers?|tracking|analytics|pixels?|scripts?|sdks?|cookies|"
    r"code|cdns?|data sharing|image service)\b",
    r"\b(?:advertising|analytics|ad[- ]network|behaviou?ral|tracking)\s+(?:network\s+)?(?:trackers|tracking scripts?|"
    r"pixels?|scripts?|cookies)\b",
    r"\b(?:google analytics|(?:meta|facebook)(?:\s+\(facebook\))?\s+pixel)\b",
    r"\b(?:outside|external)\s+(?:scripts?|code|trackers|analytics)\b",
    r"\b(?:no|zero)\s+(?:trackers|tracking(?!\s+(?:of|how|what|it|them|your|their)\b)|pixels?|analytics|cookies)\b",
    r"\btracker[- ]free\b",
    r"\bfont cdn\b",
]), re.I)
KEEPS, FALSE_ONCE_PADDLE = 'keeps', 'false-once-paddle'
PAY_CONFIG = 'workers/pro-billing/wrangler.toml'

# Each served file that makes the promise, and each phrase it makes it in (matched without regard to
# case). KEEPS: still true while Paddle's script loads on the checkout page, because Paddle takes the
# payment and tracks nobody. FALSE_ONCE_PADDLE: says no outside party is reached or shared with at all,
# so it is reworded before PAY_PAGE goes on. The marks are the founder's; these are the recommended ones.
TRACKERS = {'no third-party trackers': KEEPS}
PROMISES = {
    'about/index.html': TRACKERS,
    'app/index.html': {'no third-party trackers': KEEPS, 'not a third-party ad tracker': KEEPS},
    'app/manifest.webmanifest': TRACKERS,
    'articles/baptism-first-religious-ceremonies/index.html': TRACKERS,
    'articles/cubby-care-team/index.html': {'no ads, no trackers': KEEPS},
    'articles/cubby-privacy-layers/index.html': {'no trackers': KEEPS, 'no third-party tracking': KEEPS,
                                                 'no analytics pixels': KEEPS},
    'articles/cubby-privacy/index.html': {
        'no tracking': KEEPS, 'without any advertising trackers': KEEPS, 'no google analytics': KEEPS,
        'no meta pixel': KEEPS, 'no meta (facebook) pixel': KEEPS, 'does cubby use google analytics?': KEEPS,
        'does not use google analytics or any other third-party analytics platform': KEEPS,
        'no analytics pixels': KEEPS, 'no behavioural tracking scripts': KEEPS,
        'no advertising network trackers': KEEPS, 'no third-party analytics scripts': KEEPS,
        # The two font phrases (here and on what-is-cubby) are about the app, which serves its own fonts.
        # These article pages load Google Fonts today; the founder confirms the marks.
        'no font cdn call leaving your session': KEEPS, 'no trackers': KEEPS,
        'no third-party data sharing': FALSE_ONCE_PADDLE},
    'articles/cubby/index.html': {'no google analytics': KEEPS, 'no meta pixel': KEEPS,
                                  'no third-party tracking': KEEPS, 'no tracking': KEEPS},
    'articles/dakko-himo-babywearing/index.html': TRACKERS,
    'articles/hatsu-zekku-first-festival/index.html': TRACKERS,
    'articles/index.html': {'no tracking': KEEPS, 'no google analytics': KEEPS, 'no meta pixel': KEEPS},
    'articles/postpartum-depression-ppd-screening/index.html': TRACKERS,
    'articles/what-is-cubby/index.html': {'no ads, no tracking': KEEPS, 'no third-party analytics pixels': KEEPS,
                                          'not even a font cdn call going to a third party': FALSE_ONCE_PADDLE},
    'faq/index.html': TRACKERS,
    'features/index.html': TRACKERS,
    'how-it-works/index.html': TRACKERS,
    'index.html': TRACKERS,
    'llms.txt': TRACKERS,
    'pregnancy/index.html': TRACKERS,
    'pricing/index.html': TRACKERS,
    'privacy/index.html': {'no third-party trackers': KEEPS, 'third-party advertising or analytics trackers': KEEPS,
                           'not sent to any third-party image service': KEEPS},
    'why/index.html': {'never show you ads or load third-party trackers': KEEPS, 'no pixels watching': KEEPS,
                       'no trackers': KEEPS},
}


# A /* */ comment in a script or a style. "/*" right after a word, a quote or a slash starts none: that is
# 'image/*' in a string, or a path.
CODE_COMMENT = re.compile(r'''(?<![\w'"/*\\])/\*.*?\*/''', re.S)
# The attribute values a reader, a screen reader or a search engine is given, in either quote: meta content, alt,
# title, aria-label, a button's or a field's value, a placeholder.
LABELS = re.compile(r'''\b(?:content|alt|title|aria-label|value|placeholder)\s*=\s*(?:"([^"]*)"|'([^']*)')''', re.I)
# Characters that show nothing: the soft hyphen, the zero-width space and joiners, the word joiner and the BOM. "VA&#8203;T"
# and "ta&shy;x" read as VAT and tax, so they are taken out before any word is matched.
ZW = re.compile(r'[\u00ad\u200b-\u200d\u2060\ufeff]')
LD = re.compile(r'<script\b[^>]*application/ld\+json[^>]*>(.*?)</script\s*>', re.S | re.I)


def labels(tag):
    """The LABELS values in one tag, in order."""
    return [a or b for a, b in LABELS.findall(tag)]


def unescape(s):
    """Entities decoded, and the characters that show nothing taken out."""
    return ZW.sub('', html.unescape(s))


def uncommented(raw):
    """raw without its HTML comments, or the /* */ comments in its <script> and <style> bodies. A "/*" in
    markup (accept="image/*") is text, so the copy after it is still read."""
    t = re.sub(r'<!--.*?-->', ' ', raw, flags=re.S)
    return re.sub(r'(<(script|style)\b[^>]*>)(.*?)(</\2\s*>)',
                  lambda m: m.group(1) + CODE_COMMENT.sub(' ', m.group(3)) + m.group(4), t, flags=re.S | re.I)


def _ld_strings(m):
    """A JSON-LD block as the strings it holds, each in quotes, JSON escapes decoded ("VA\\u200bT" is VAT). A block that
    does not parse is left as it is, and read as text."""
    try:
        data = json.loads(m.group(1))
    except ValueError:
        return m.group(0)
    out = []

    def walk(x):
        if isinstance(x, str):
            out.append(x.replace('<', '&lt;').replace('>', '&gt;'))
        for y in x if isinstance(x, list) else x.values() if isinstance(x, dict) else ():
            walk(y)
    walk(data)
    start, end = m.start(1) - m.start(0), m.end(1) - m.start(0)
    return m.group(0)[:start] + ' '.join('"' + s + '"' for s in out) + m.group(0)[end:]


def readable(raw):
    """raw uncommented, with its JSON-LD as plain strings: what said() and sentences() read."""
    return LD.sub(_ld_strings, uncommented(raw))


def said(raw):
    """What a file says: its text, its LABELS attributes, and its structured data. Comments and markup
    are dropped, entities are decoded, what shows nothing is taken out and whitespace is one space."""
    t = re.sub(r'<[^>]*>', lambda m: ' ' + ' '.join(labels(m.group(0))) + ' ', readable(raw))
    return re.sub(r'\s+', ' ', unescape(t))


WRANGLER = re.compile(r'(?:^|/)wrangler\.(?:toml|json|jsonc)$')


def pay_page_on(config):
    """True when a Worker config (toml, json or jsonc) sets PAY_PAGE to "on". A commented-out line is off."""
    live = '\n'.join(line for line in config.split('\n') if not re.match(r'\s*(?:#|//)', line))
    return bool(re.search(r'''(?<![\w"'])["']?PAY_PAGE["']?\s*[=:]\s*["']on["']''', live))


def pay_switch(configs):
    """configs: each committed wrangler config there is, by path. Returns (PAY_PAGE is on, problems)."""
    out = [] if PAY_CONFIG in configs else [
        f'{PAY_CONFIG} is gone, so PAY_PAGE cannot be read where it lives: point PAY_CONFIG at the billing config']
    return any(pay_page_on(text) for text in configs.values()), out


def promise_problems(path, raw, inventory, pay_on):
    out, text = [], said(raw)
    listed = inventory.get(path)
    found = [m for m in PROMISE.finditer(text)]
    if listed is None:
        return [f'{path} makes the no-third-party promise ("{m.group(0)}") but is not in PROMISES' for m in found[:1]]
    low, spans = text.lower(), []
    for phrase, mark in listed.items():
        at = [m.span() for m in re.finditer(re.escape(phrase.lower()), low)]
        if not at:
            out.append(f'{path} PROMISES lists "{phrase}", which the page no longer says: update the entry')
        elif pay_on and mark == FALSE_ONCE_PADDLE:
            out.append(f'{path} says "{phrase}", which is false once Paddle\'s script loads (PAY_PAGE is on)')
        spans += at
    for m in found:
        if not any(a < m.end() and m.start() < b for a, b in spans):
            out.append(f'{path} makes the promise in words PROMISES does not list: "{text[max(0, m.start() - 30):m.end() + 20]}"')
    return out


# ---- 5. Billing words -------------------------------------------------------------------------------

# The site pages that describe buying Pro. The app's own Pro sheet is worded on its own.
BILLING_PAGES = tuple(p for p in PRICE_PAGES if p != 'app/index.html')
TRIAL = re.compile(r'\b\d+-day (?:free )?trial\b|\bfree trial\b', re.I)
NEW = re.compile(r'\bnew\b', re.I)
LOCAL = re.compile(r'\blocal currenc', re.I)
HEDGE = re.compile(r'\bif not\b|\botherwise\b|\b(?:if|where)\b[^.;]{0,30}\b(?:supported|offered|available)\b', re.I)
BLOCKS = re.compile(r'</?(?:p|li|ul|ol|dl|dt|dd|div|table|tr|td|th|section|header|footer|main|nav|aside|br|title|'
                    r'details|summary|figure|figcaption|blockquote|button|option|select)\b[^>]*>', re.I)


@functools.lru_cache(maxsize=4096)
def sentences(raw, headings=False):
    """What a file says, one sentence at a time. A block, an attribute value and a JSON string each end
    one, and so do . ! ? ; and the "·" between a price and its terms. Headings name a topic, so they are
    left out, unless headings=True: then each heading is a sentence of its own. A tag's LABELS values are
    read whatever the tag, a block's and a heading's too. Cached: rule 6 reads a file more than once."""
    t = re.sub(r'\s+', ' ', readable(raw))  # a line wrap in the source ends nothing
    cut = lambda m: '\n' + ''.join(v + '\n' for v in labels(m.group(0)))
    if headings:
        t = re.sub(r'</?h[1-6]\b[^>]*>', cut, t, flags=re.I)
    else:
        t = re.sub(r'<h[1-6]\b[^>]*>.*?</h[1-6]\s*>', '\n', t, flags=re.I)
    t = BLOCKS.sub(cut, t)
    t = re.sub(r'<[^>]*>', lambda m: ''.join('\n' + v + '\n' for v in labels(m.group(0))) or ' ', t)
    return tuple(x.strip() for x in re.split(r'(?<=[.!?;])\s+|[\n"\u00b7]', unescape(t)) if x.strip())


def billing_problems(path, raw):
    out = []
    for x in sentences(raw):
        if TRIAL.search(x) and not NEW.search(x):
            out.append(f'{path} offers the free trial to everyone, not new subscribers: "{x[:120]}"')
        if LOCAL.search(x) and not HEDGE.search(x):
            out.append(f'{path} promises a local currency at checkout with no "or US dollars if not": "{x[:120]}"')
    return out


# ---- 6. Tax words -----------------------------------------------------------------------------------

# The founder's two lines (15 Dec 2026; the CEO approved them word for word). Paddle's prices use tax_mode
# "location": in the UK, the EU, Australia and India the price includes tax, in the US and Canada sales tax is added,
# and other countries follow Paddle's own table. tools/pay_page_check.js holds the pay page to the same words.
PRICING_LINE = "$9 a month, or $90 a year. At checkout you'll see your price in your currency, with any tax shown before you pay."
TAX_LINE = ('In the UK, the EU, Australia and India, tax is included in your price. In the US and Canada, any sales tax '
            'where you live is added. Checkout shows it all before you pay.')
TAX = re.compile(r'\btax(?:es|ed|able|ation)?\b|\bVAT\b|\bGST\b|\bHST\b', re.I)
# The only sentences that may name a tax: the two lines' own, each whole.
APPROVED = set(re.split(r'(?<=[.!?])\s+', PRICING_LINE + ' ' + TAX_LINE))
# TAX_LINE's sentences that name a tax. Alone, each is half the fact ("tax is included in your price" is not so in
# the US), so a file says them only inside the whole line.
TAX_HALVES = [s for s in re.split(r'(?<=[.!?])\s+', TAX_LINE) if TAX.search(s)]
# The FAQ question whose answer states the Pro price, in the page and in the structured data alike.
PRO_QUESTION = 'Is Cubby free, and what does Pro add?'
# What a page must show, and where: 'page' is all a reader sees (shown), 'answer' every shown answer to PRO_QUESTION,
# 'structured data answer' each of that question's answers in the JSON-LD. Every other page in BILLING_PAGES shows one
# line or the other. mkt-contrast reads 'page' and 'answer' again in Chrome (--needs).
NEEDS = {'pricing/index.html': [('page', PRICING_LINE), ('page', TAX_LINE)],
         'faq/index.html': [('answer', TAX_LINE), ('structured data answer', TAX_LINE)]}
# A sentence that names a tax but is neither line, whole and word for word, with its reason. An entry that no
# sentence matches is red, so this list cannot quietly outlive its text.
NOT_TAX_LINES = {
    'privacy/index.html': [('how long billing records are kept',
                            "We keep Paddle's ids and the subscription's status for 12 months, for refund and tax "
                            "questions, then delete them.")],
    'terms/index.html': [('who works out the tax: Paddle, the merchant of record',
                          "Paddle takes the payment, works out the tax and sends your receipt, so your purchase is "
                          "also subject to Paddle's own terms.")],
}


# ---- what a reader sees -------------------------------------------------------------------------------------------
# Required words count only here. Words that must NOT be said are read everywhere (said() and sentences(): meta, title,
# JSON-LD, headings and hidden text too), because a hidden sentence that contradicts the lines is still said.
# shown() is the fast check from the markup alone. It cannot see CSS (a class or a style that sets display:none or
# opacity:0); that is Chrome's job, in mkt-contrast (tools/marketing_contrast_check.js), which reads NEEDS through
# --needs and stages each kind of hiding red. A closed <details> counts as shown in both: one tap opens it.
UNSEEN = {'head', 'title', 'script', 'style', 'template', 'noscript'}
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'}


class _Shown(HTMLParser):
    """Text a reader sees, as far as the markup tells: no <head> or <title>, no script, style, template or noscript, no
    element with the hidden attribute or aria-hidden="true" (with all inside it), no attribute value, and nothing that
    shows nothing (ZW). Records each shown <dt> and <dd>, and each shown <footer> in the order they close. CSS is not read
    here (see above)."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.skip, self.foreign, self.open, self.pairs = [], None, 0, [], []
        self.feet_open, self.footers = [], []

    def handle_starttag(self, tag, attrs):
        self.parts.append(' ')
        if tag in ('svg', 'math'):
            self.foreign += 1
        if tag in VOID:
            return
        if self.skip:  # inside an unseen element: count its own tag, so a nested one does not end it early
            self.skip[1] += tag == self.skip[0]
            return
        a = dict(attrs)
        if tag in UNSEEN or 'hidden' in a or (a.get('aria-hidden') or '').strip().lower() == 'true':
            self.skip = [tag, 1]
        elif tag in ('dt', 'dd'):
            self.open.append((tag, len(self.parts)))
        elif tag == 'footer':
            self.feet_open.append(len(self.parts))

    def handle_startendtag(self, tag, attrs):
        # "/>" closes only a void element or one inside SVG or MathML; on any other HTML element it is ignored.
        if tag in VOID or self.foreign or tag in ('svg', 'math'):
            self.parts.append(' ')
        else:
            self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        self.parts.append(' ')
        if tag in ('svg', 'math') and self.foreign:
            self.foreign -= 1
        if self.skip:
            if tag == self.skip[0]:
                self.skip[1] -= 1
                if not self.skip[1]:
                    self.skip = None
            return
        if self.open and self.open[-1][0] == tag:
            name, at = self.open.pop()
            self.pairs.append((name, re.sub(r'\s+', ' ', ''.join(self.parts[at:])).strip()))
        if tag == 'footer' and self.feet_open:
            self.footers.append(re.sub(r'\s+', ' ', ''.join(self.parts[self.feet_open.pop():])).strip())

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(ZW.sub('', data))


@functools.lru_cache(maxsize=64)
def _reader(raw):
    p = _Shown()
    p.feed(raw)
    p.close()
    return p


def shown(raw):
    """What a reader sees of a page, one space between words."""
    return re.sub(r'\s+', ' ', ''.join(_reader(raw).parts)).strip()


def shown_answers(raw, question):
    """The shown answer (<dd>) right after each shown <dt> that reads question."""
    pairs = _reader(raw).pairs
    return [a for (t, q), (u, a) in zip(pairs, pairs[1:]) if t == 'dt' and u == 'dd' and q == question]


def ld_answers(raw):
    """Each Question in the page's JSON-LD, as (name, answer text). A block that does not parse gives nothing."""
    out = []

    def walk(x):
        if isinstance(x, list):
            for y in x:
                walk(y)
        elif isinstance(x, dict):
            kind = x.get('@type')
            if kind == 'Question' or (isinstance(kind, list) and 'Question' in kind):
                answers = x.get('acceptedAnswer')
                for a in answers if isinstance(answers, list) else [answers]:
                    if isinstance(a, dict) and isinstance(a.get('text'), str):
                        out.append((x.get('name'), re.sub(r'\s+', ' ', unescape(a['text'])).strip()))
            for y in x.values():
                walk(y)
    for block in LD.findall(raw):
        try:
            walk(json.loads(block))
        except ValueError:
            pass
    return out


def carried(raw):
    """Where a page carries what NEEDS asks for, by NEEDS' names."""
    return {'page': [shown(raw)], 'answer': shown_answers(raw, PRO_QUESTION),
            'structured data answer': [a for q, a in ld_answers(raw) if q == PRO_QUESTION]}


def states_price(x):
    """True when x quotes a Pro price: an amount in CATALOG, or a non-zero one derived from it."""
    for m in MONEY.finditer(x):
        cur, amount = _money(m)
        if amount and _allowed(cur, amount):
            return True
    return False


def tax_in_scope(path, raw):
    """Rule 6 reads every sentence of a served file outside articles/, and of an article that quotes a catalog price
    anywhere in it. The other articles talk about a family's own tax (Child Benefit, tax credits), never Pro's."""
    return not path.startswith('articles/') or any(states_price(x) for x in sentences(raw, headings=True))


def tax_problems(path, raw):
    """Rule 6 on one served file. In scope (tax_in_scope), every sentence naming a tax is one of the two lines' own or
    a NOT_TAX_LINES entry. The half check reads every file; what a page must show is read from what a reader sees."""
    whole = tax_in_scope(path, raw)
    out, said_ = [], sentences(raw, headings=True)
    exempt = {line: why for why, line in NOT_TAX_LINES.get(path, [])}
    for line, why in exempt.items():
        if line not in said_:
            out.append(f'{path} NOT_TAX_LINES entry ({why}) matches no sentence: "{line[:70]}..."')
    for x in said_ if whole else ():
        if TAX.search(x) and x not in APPROVED and x not in exempt:
            out.append(f'{path} names a tax in words other than the founder\'s two lines: "{x[:140]}"')
    everything = said(raw)
    for half in TAX_HALVES:
        if everything.count(half) > everything.count(TAX_LINE):
            out.append(f'{path} says part of TAX_LINE without the rest: "{half[:60]}..."')
    if not whole:
        return out
    has = carried(raw)
    for where, line in NEEDS.get(path, []):
        if not has[where] or any(line not in x for x in has[where]):
            name = 'PRICING_LINE' if line == PRICING_LINE else 'TAX_LINE'
            at = {'page': 'its shown page', 'answer': f'every shown answer to "{PRO_QUESTION}"',
                  'structured data answer': f'every structured-data answer to "{PRO_QUESTION}"'}[where]
            out.append(f'{path} does not carry {name} in {at}: "{line[:60]}..."')
    page = has['page'][0]
    if path in BILLING_PAGES and path not in NEEDS and PRICING_LINE not in page and TAX_LINE not in page:
        out.append(f'{path} quotes the Pro price but shows neither PRICING_LINE nor TAX_LINE')
    return out


# ---- 7, 8 and 9. What Pro offers (the founder's copy decisions, 16-17 Dec 2026) -------------------------------------
# Read in every served page outside articles/, in the pay page's source (PAY_PAGE_SRC, once the tree has it) and in the
# /app/ landing's script (APP_LANDING): the text, the LABELS attributes and the JSON-LD, sentence by sentence (sentences(),
# headings included).

# The pay host's pages are strings in a Worker module, never a served file; PR1b adds it. Its /* */ comments are not read.
PAY_PAGE_SRC = 'workers/pro-billing/pay-page.js'


def _named(names):
    """Names as one pattern: any case, a space or a hyphen between words, singular or plural."""
    return re.compile('|'.join(r'\b' + re.sub(r'(?:\\[ -])+', r'[\\s-]+', re.escape(n[:-1] if n.endswith('s') else n)) + r's?\b'
                               for n in names), re.I)


# 7. The Pro extras that are listed but not built yet. Wherever one is named, "coming soon" follows that name, its own
# label: a list item carries a small "Coming soon" tag, running text says "(coming soon)" after each name. Nobody pays
# for something absent. Shipping one = taking it out of this list: then a "coming soon" left after its name follows no
# name here, which is red, so each label comes off alone the day its feature ships.
UNBUILT = ('Adaptive routines', 'Always-on reminders', 'Insights')
SOON = re.compile(r'\bcoming soon\b', re.I)
OWN_LABEL = re.compile(r'\W{0,4}coming soon\b', re.I)  # matched right where the name ends
# What app/ copy (PR6's, and this PR edits no app/ file) may keep for now, with its reason: a sentence rules 7 and 9 skip,
# or a footer of the /app/ landing that rule 10 lets go without COPYRIGHT, written as that footer shows (its words, one
# space between). An entry that no sentence and no footer matches is red, so this list cannot quietly outlive its text:
# the day PR6 rewords one, or stamps a footer, its entry has to come out here too.
NOT_YET = {
    'app/index.html': [("the app's own words about Pro are PR6's (the in-app Pro copy), not this PR's",
                        'Pro adds extras like insights and exports.'),
                       # The Pro sheet's default note (app/index.html:8605), a sentence as sentences() reads the script.
                       ("PR6: the Pro sheet's note promises tastes of every treat; the keepsake treats alone have them",
                        "${uiTxt(L.note||'Every treat comes with a free taste or two, so try before you decide')}")],
    # The /app/ landing (APP_LANDING) is app/ copy, so PR6 rewords it. Rules 7 and 9 both skip these sentences.
    'app/landing.js': [("PR6: the /app/ landing's Pro list promises tastes of every treat; the keepsake treats alone have them",
                        'A few free tastes of every treat'),
                       ("PR6: the /app/ landing's Pro note puts insights on a roadmap with no label, beside reminders that "
                        "medicine never needs Pro for", 'Rituals, push reminders & insights are on the Pro roadmap for later.'),
                       # Its two footers (app/landing.js:365-366), the native app's and the web's: rule 10 wants
                       # COPYRIGHT in each, and app/ files ship with a CACHE bump in app/sw.js, which is PR6's.
                       ("PR6: the /app/ landing's footer in the native app does not show © RAS Inc. yet",
                        'Cubby · a warm, private baby tracker'),
                       ("PR6: the /app/ landing's footer on the web does not show © RAS Inc. yet",
                        'Cubby · a warm, private baby tracker little-cubby.com · Articles · FAQ')],
}
# The app's toasts say "coming soon" of other things (push on this device, online sharing), so the stale-label half of
# rule 7 leaves app/index.html to PR6. Rule 7's first half and rule 8 read it, and so does rule 9, in part: see there.
APP = 'app/index.html'
# The /app/ landing: a served script, not a page, that writes the Pro list at little-cubby.com/app/. Rules 7 to 10 read
# its words, comments taken out, as they read PAY_PAGE_SRC.
APP_LANDING = 'app/landing.js'


def soon_problems(path, raw):
    """Rule 7 on one file: each UNBUILT name has "coming soon" right after it, and each "coming soon" right after one."""
    named, out = _named(UNBUILT), []
    raw = CODE_COMMENT.sub(' ', raw) if path.endswith('.js') else raw
    said_ = sentences(raw, headings=True)
    exempt = {line: why for why, line in NOT_YET.get(path, [])}
    feet = _reader(raw).footers if exempt else []
    for line, why in exempt.items():
        if line not in said_ and line not in feet:
            out.append(f'{path} NOT_YET entry ({why}) matches no sentence and no footer: "{line[:70]}"')
    for x in said_:
        for m in named.finditer(x) if x not in exempt else ():
            if not OWN_LABEL.match(x, m.end()):
                out.append(f'{path} names "{m.group(0)}", not built yet, without its own "coming soon": "{x[:140]}"')
        for m in SOON.finditer(x) if path != APP else ():
            if not re.search('(?:' + named.pattern + r')\W{0,4}$', x[:m.start()], re.I):
                out.append(f'{path} says "coming soon" after no name in UNBUILT (shipped? take its label off): "{x[:140]}"')
    # The label is a word a page must carry, so it counts only where a reader sees it: a name shown with its label hidden
    # is red. CSS hiding is mkt-contrast's to see (--needs gives it UNBUILT).
    page = shown(raw) if path.endswith('.html') else ''
    for line in exempt:  # an exempt sentence, if a reader sees it, is exempt here too
        page = page.replace(line, ' ')
    for m in named.finditer(page):
        if not OWN_LABEL.match(page, m.end()):
            out.append(f'{path} shows "{m.group(0)}", not built yet, with its "coming soon" hidden: "{page[max(0, m.start() - 40):m.end() + 30]}"')
    return out


# 8. Medicine reminders are never Pro (founder, 16 Dec 2026, word for word). /pricing/ shows MEDICINE_LINE under its Pro
# list, and the FAQ says it in its answer to PRO_QUESTION, shown and in the structured data; mkt-contrast reads the shown
# ones again in Chrome (--needs). Always-on reminders, a Pro extra, never cover medicine, so no sentence names both.
MEDICINE_LINE = 'Medicine reminders always stay free.'
MED_NEEDS = {'pricing/index.html': [('page', MEDICINE_LINE)],
             'faq/index.html': [('answer', MEDICINE_LINE), ('structured data answer', MEDICINE_LINE)]}
ALWAYS_ON = _named(['Always-on reminders'])  # not UNBUILT: shipped or not, they never cover medicine
MEDICINE = re.compile(r'\bmedic(?:ines?|ations?)\b|\bdos(?:e|es|ing)\b|\bmeds\b|\bprescri', re.I)


def medicine_problems(path, raw):
    out = []
    for x in sentences(CODE_COMMENT.sub(' ', raw) if path.endswith('.js') else raw, headings=True):
        if ALWAYS_ON.search(x) and MEDICINE.search(x):
            out.append(f'{path} names always-on reminders and medicine in one sentence, and they never cover it: "{x[:140]}"')
    has = carried(raw) if path in MED_NEEDS else {}
    for where, line in MED_NEEDS.get(path, []):
        if not has[where] or any(line not in x for x in has[where]):
            at = {'page': 'its shown page', 'answer': f'every shown answer to "{PRO_QUESTION}"',
                  'structured data answer': f'every structured-data answer to "{PRO_QUESTION}"'}[where]
            out.append(f'{path} does not carry MEDICINE_LINE, whole, in {at}: "{line}"')
    return out


# 9. Free tastes. The app lets a family try the keepsake treats free a few times (PRO_TASTE in app/index.html: the
# keepsake styles, auto-enhance, cutout, Then & Now, and the doctor PDF; voice too, which the site leaves out rather than
# overclaim). An allowlist, not a hunt for bad words: a sentence that promises a taste or a free try passes only if it
# names a treat in TASTED, has no QUANTIFIER (every, each, all, any, everything, the rest), no BEYOND (other, more,
# whole, else, full, entire: "the keepsake styles and the other Pro extras", "keepsakes and more"), and names no extra in
# UNBUILT. Naming a treat does not make the rest of the sentence true.
# A "free" that is the trial's ("7-day free trial", "free for 7 days": rule 5's) or the free plan's ("Try Cubby free",
# "start free") makes no promise of tastes, unless the rest of that sentence still names something of Pro.
# app/index.html offers a taste beside the treat it is for, named at run time (the sheet's ${lockedFeature}, a toast's
# feature), so its source cannot show the treat: there the TASTED half is not read, the other three are, and its //
# comments are not read (the developer notes say "every extra is free in the iPhone app", which is a build fact).
TASTE = re.compile(r'\btast(?:e|es|er|ers)\b', re.I)
TRY_FREE = re.compile(r'\btr(?:y|ies|ied)\b[^.;]{0,60}\bfree\b|\bfree\b[^.;]{0,20}\btr(?:y|ies)\b|\btry\b[^.;]{0,30}\bbefore you\b', re.I)
FREE_TRIAL = re.compile(r'\b\d+[- ]days?\s+free\s+trial\b|\bfree\s+trial\b|\bfree\s+for\s+(?:the\s+first\s+)?\d+[- ]days?\b'
                        r'|\b\d+[- ]days?\s+free\b', re.I)
FREE_PLAN = re.compile(r'\b(?:try|use)\s+(?:Cubby|it|the app)\s*,?\s+(?:for\s+)?free\b|\bstart\s+free\b', re.I)
QUANTIFIER = re.compile(r'\b(?:every|each|all|any|everything|anything)\b|\bthe rest\b', re.I)
BEYOND = re.compile(r'\b(?:others?|more|whole|else|full|entire)\b', re.I)
PAID = re.compile(r'\bPro\b|\btreats?\b|\bextras?\b|\bpremium\b', re.I)
TASTED = re.compile(r'keepsake|\bstudio\b|\bstyles?\b|enhance|cutout|then (?:&|and) now|\bPDF\b|doctor report', re.I)
# A // comment in a script, to the end of its line. "//" after a colon, a word, a quote, a slash or a backslash starts
# none: that is a URL ("https://"), a path or a string.
LINE_COMMENT = re.compile(r'''(?<![:\w'"/\\])//[^\n]*''')


def promises_tastes(x):
    """True when sentence x promises a taste or a free try of something."""
    if TASTE.search(x):
        return True
    rest = FREE_TRIAL.sub(' ', x)  # the trial's "free" is rule 5's
    plan = FREE_PLAN.sub(' ', rest)  # the free plan's "free" is the free plan
    return bool(TRY_FREE.search(plan)) or (plan != rest and bool(PAID.search(plan)))


def tastes_problems(path, raw):
    out, named, app = [], _named(UNBUILT), path == APP
    exempt = {line for _, line in NOT_YET.get(path, [])}
    text = CODE_COMMENT.sub(' ', raw) if path.endswith('.js') else LINE_COMMENT.sub(' ', raw) if app else raw
    for x in sentences(text, headings=True):
        if x in exempt or not promises_tastes(x):
            continue
        if (not app and not TASTED.search(x)) or QUANTIFIER.search(x) or BEYOND.search(x) or named.search(x):
            out.append(f'{path} promises tastes beyond the keepsake treats (a treat in TASTED, no every/each/all/any, no '
                       f'other/more/whole/else/full/entire, no extra not built yet): "{x[:140]}"')
    return out


# 10. Who runs Cubby (the founder's legal entity, 18 Dec 2026; the CEO approved each line). The entity is exactly OPERATOR:
# capital RAS, a full stop after Inc. Every served page outside articles/, the pay page's source and the app's landing
# name it only so: no "RAS Inc" without the stop, "RAS, Inc.", "Ras Inc." or "RAS Incorporated", no "RASInc." with no
# space, and no other company ending ("RAS LLC", "RAS Ltd.", "RAS FZ-LLC"; NAMES_OPERATOR lists them). No "[Legal entity"
# placeholder is left in any served file. The terms and the privacy policy show OPERATOR as the party, in their own
# sentence (the footer's COPYRIGHT holds the name too, so the name alone proves nothing), and the refund policy and the pay
# page (once the tree has it) show RUN_BY, word for word (OPERATOR_NEEDS). And every served page shows
# COPYRIGHT, the CEO's footer with no year, in its last <footer>, but the pages in NO_FOOTER, each with why:
# python3 tools/site_footer.py stamps it. The address and jurisdiction placeholders stay until the founder answers.
OPERATOR = 'RAS Inc.'
# RUN_BY stays one plain literal with nothing after it: tools/pay_page_check.js (PR1b) reads it and holds the pay page to it.
RUN_BY = 'Cubby is run by RAS Inc.'
COPYRIGHT = '© RAS Inc.'
# RAS, its letters dotted or spaced or not, then any space, hyphen or none, then a company ending: Inc and the endings of
# the US, the UK, Europe, India, Australia and the UAE's free zones. tools/pay_page_check.js (PR1b) holds the same one.
NAMES_OPERATOR = re.compile(r'\bR\.?\s?A\.?\s?S\.?,?[\s-]*(?:Inc(?:orporated)?|L\.?L\.?[CP]|L\.?P|Ltd|Limited|Corp(?:oration)?'
                            r'|Co(?:mpany)?|P\.?L\.?C|GmbH|AG|S\.?A(?:\.?S|\.?R\.?L)?|S\.?R\.?L|S\.?L|B\.?V|N\.?V|Pty|Pvt'
                            r'|FZ-?(?:E|CO|LLC)|DMCC)\b\.?', re.I)
PLACEHOLDER = re.compile(r'\[\s*legal\s+entity', re.I)
OPERATOR_NEEDS = {'terms/index.html': 'an agreement between you and ' + OPERATOR,
                  'privacy/index.html': 'The service is operated by ' + OPERATOR, 'refund/index.html': RUN_BY}
NO_FOOTER = {
    'app/index.html': "the app itself; the /app/ landing draws its own footers in app/landing.js, which landing_footer_problems "
                      "reads (NOT_YET holds them for PR6)",
    'cap-web/index.html': "the native wrapper's start page, which hands straight on to the app",
    'g/index.html': 'the family games page a guest opens from a shared link: noindex, its own styles, no site chrome',
    'mockups/video-loader.html': 'a design mock the articles do not link, served only because mockups/ holds article art',
    'offline.html': "the service worker's offline fallback, shown inside the app",
}


def operator_problems(path, raw, need=None):
    """Rule 10 on one file outside articles/ (or the pay page's source): every naming of the operator is OPERATOR, and
    what OPERATOR_NEEDS asks of it is shown."""
    text = CODE_COMMENT.sub(' ', raw) if path.endswith('.js') else raw
    out = [f'{path} names the operator "{m.group(0)}", not exactly "{OPERATOR}"'
           for m in NAMES_OPERATOR.finditer(said(text)) if m.group(0) != OPERATOR]
    if need and need not in shown(text):
        out.append(f'{path} does not show "{need}" where a reader sees it')
    return out


def footer_problems(path, raw):
    """Rule 10's footer on one served page: COPYRIGHT shown in its last <footer>."""
    feet = _reader(raw).footers
    if path in NO_FOOTER:
        return [f'{path} has a <footer> now, so NO_FOOTER no longer fits it: take it out and stamp the footer'] if '<footer' in raw.lower() else []
    if not feet or COPYRIGHT not in feet[-1]:
        return [f'{path} does not show "{COPYRIGHT}" in its last footer ({"none shown" if not feet else feet[-1][:60]}): '
                f'run python3 tools/site_footer.py']
    return []


def landing_footer_problems(path, raw):
    """Rule 10's footer on the /app/ landing's script (APP_LANDING): it draws one footer for the native app and one for the
    web, never both, so each shows COPYRIGHT, but one NOT_YET names, by the words it shows (its entry is red the day those
    words change, COPYRIGHT added or not: soon_problems)."""
    feet = _reader(CODE_COMMENT.sub(' ', raw)).footers
    waits = {line for _, line in NOT_YET.get(path, [])}
    out = [f'{path} draws a footer without "{COPYRIGHT}": "{f[:80]}"' for f in feet if COPYRIGHT not in f and f not in waits]
    return out or ([] if feet else [f'{path} draws no footer, so /app/ shows no "{COPYRIGHT}"'])


# ---- what the deploy serves, and every rule over one tree -------------------------------------------

# The file types a claim is read in.
READ = ('.html', '.txt', '.webmanifest')


@functools.lru_cache(maxsize=None)
def _left_out(ignore_text, paths):
    """Which of paths .assetsignore keeps off the site. wrangler.toml deploys the whole repository and reads
    .assetsignore with gitignore rules, so git answers, as in tools/deploy_exclusion_check.js: check-ignore in a
    throwaway repo whose only ignore file is a copy of it, with nothing of this machine's (no GIT_* a hook exports, no
    global or system config)."""
    env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
    env.update(GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull)
    with tempfile.TemporaryDirectory(prefix='cubby-claims-') as d:
        subprocess.run(['git', 'init', '-q', d], env=env, check=True, capture_output=True)
        os.makedirs(os.path.join(d, '.git', 'info'), exist_ok=True)
        for name, text in (('.gitignore', ignore_text), (os.path.join('.git', 'info', 'exclude'), '')):
            with open(os.path.join(d, name), 'w', encoding='utf-8') as f:
                f.write(text)
        r = subprocess.run(['git', '-c', 'core.excludesFile=' + os.devnull, 'check-ignore', '--no-index', '--stdin',
                            '-z', '-v'], cwd=d, env=env, input='\0'.join(paths) + '\0', capture_output=True, text=True)
    if r.returncode not in (0, 1):  # 1 is "none matched"; anything else is git failing, never "nothing left out"
        raise RuntimeError(f'git check-ignore failed ({r.returncode}): {r.stderr}')
    f = r.stdout.split('\0')  # source, line, pattern, path; a "!" pattern is one that lets a path back in
    return frozenset(f[i + 3] for i in range(0, len(f) - 3, 4) if not f[i + 2].startswith('!'))


def served_files(files, ignore_text):
    """The pages, text files and manifests among files that the deploy uploads (mockups/ is served; design/ is not)."""
    paths = tuple(sorted(f for f in files if f.endswith(READ)))
    out = _left_out(ignore_text, paths) if paths else frozenset()
    return [f for f in paths if f not in out]


def judge(files, read):
    """Every rule over one tree. files: its tracked paths. read(path): a file's text, or None when it is not there.
    Returns ([(rule, problem)], counts). main() judges this checkout with it and the self-test judges staged trees
    with it, so a file main() stops reading is a self-test stage that stays green."""
    cache = {}

    def get(f):
        if f not in cache:
            cache[f] = read(f)
        return cache[f]
    found = []
    served = served_files(files, get('.assetsignore') or '')
    pay_on, moved = pay_switch({f: get(f) for f in files if WRANGLER.search(f) and get(f) is not None})
    found += [(4, m) for m in moved]
    for f in served + list(DOCS):
        found += [(1, m) for m in problems(f, get(f))] if get(f) is not None else [(1, f'{f} is gone: DOCS names it')]
    for f in PRICE_PAGES:
        found += [(2, m) for m in price_problems(f, get(f))] if get(f) is not None else [(2, f'{f} is gone: PRICE_PAGES names it')]
    for f in served:
        found += [(3, m) for m in promise_problems(f, get(f), PROMISES, pay_on)]
    found += [(3, f'{f} is in PROMISES but is not a served file') for f in PROMISES if f not in served]
    for f in BILLING_PAGES:
        found += [(5, m) for m in billing_problems(f, get(f) or '')]
    for f in served:
        found += [(6, m) for m in tax_problems(f, get(f))]
    found += [(6, f'{f} must show {", ".join(sorted({"PRICING_LINE" if l == PRICING_LINE else "TAX_LINE" for _, l in NEEDS[f]}))}'
                  f' but is not a served file') for f in NEEDS if f not in served]
    taxed = sum(tax_in_scope(f, get(f)) for f in served)
    # Rules 7 to 10 read every served page outside articles/, and two scripts' words once the tree has them: the pay
    # page's source (not served here) and the /app/ landing (served, as the app is).
    scripts = [f for f in (PAY_PAGE_SRC, APP_LANDING) if f in files and get(f) is not None
               and (f == PAY_PAGE_SRC or not _left_out(get('.assetsignore') or '', (f,)))]
    pro = [f for f in served if not f.startswith('articles/')] + scripts
    for f in pro:
        found += [(7, m) for m in soon_problems(f, get(f))]
        found += [(8, m) for m in medicine_problems(f, get(f))]
        found += [(9, m) for m in tastes_problems(f, get(f))]
        found += [(10, m) for m in operator_problems(f, get(f), OPERATOR_NEEDS.get(f, RUN_BY if f == PAY_PAGE_SRC else None))]
        found += [(10, m) for m in landing_footer_problems(f, get(f))] if f == APP_LANDING else []
    found += [(7, f'{f} is in NOT_YET but is not read') for f in NOT_YET if f not in pro]
    found += [(8, f'{f} must show MEDICINE_LINE but is not a served file') for f in MED_NEEDS if f not in served]
    found += [(10, f'{f} must show "{OPERATOR_NEEDS[f]}" but is not a served file') for f in OPERATOR_NEEDS if f not in served]
    found += [(10, f'{f} still has a "[Legal entity" placeholder') for f in served + scripts if PLACEHOLDER.search(unescape(get(f)))]
    pages = [f for f in served if f.endswith('.html')]
    for f in pages:
        found += [(10, m) for m in footer_problems(f, get(f))]
    found += [(10, f'{f} is in NO_FOOTER but is not a served page') for f in NO_FOOTER if f not in pages]
    return found, {'served': len(served), 'taxed': taxed, 'pay_on': pay_on, 'pro': len(pro), 'pages': len(pages)}


# ---- self-test and main ----------------------------------------------------------------------------

def self_test():
    global UNBUILT, NOT_YET  # rule 7's stages ship an extra by taking it out, rule 10's let PR6 stamp the landing; both put it back
    fails = []

    def red(name, got):
        if not got:
            fails.append(name + ' stayed green')

    def green(name, got):
        if got:
            fails.append(name + ' went red: ' + '; '.join(got))

    # 1. the four claims the app does not keep
    bad = {'item-by-item sharing': 'shared item by item.', '170-country schedules': 'vaccines for 170 countries.',
           'day-only caregiver': 'You add the nanny, and she sees the day, and nothing else.',
           'export promised to everyone': 'You can export your data at any time.'}
    for k, v in bad.items():
        red(k, [p for p in problems('x.html', v) if k in p])
    green('a qualified export sentence', problems('x.html', 'Parents can export the family record anytime.'))
    green('"today only" read as a day-only promise', problems('x.html', 'Open today only if you like, or see yesterday only started when she was born.'))

    # 2. prices: each staged false price red, today's USD wording green
    for name, text in [('an AED price', '<div class="price">AED 33/mo</div>'),
                       ('AED in a currency picker', '<option value="AED">AED</option>'),
                       ('a price in pounds', 'Pro is £7 a month'),
                       ('a dirham price', 'Pro is Dh 33 a month'),
                       ('a USD price not in the catalog', 'Pro is $12/month'),
                       ('an amount written before its code', 'Pro is 33 AED a month')]:
        red(name, price_problems('pricing/index.html', text))
    green("today's USD wording", price_problems('pricing/index.html',
          '$9/month or $90/year (about $7.50/mo effective, save 17%) · $0, forever, for the essentials · '
          '9 USD per month or 90 USD per year · US$9 · Prices are in US dollars.'))
    green('the liability cap, which is not a price', price_problems('terms/index.html', 'or (b) USD 50.'))
    red('a NOT_PRICES entry whose text is gone', price_problems('terms/index.html', 'or (b) the amount you paid.'))

    # 3. the inventory: every phrasing is found on a page nobody listed
    for phrase in ['No ads, no third-party trackers.', 'We load no third party scripts.', 'No outside scripts run here.',
                   'No Google Analytics.', 'No Meta pixel.', 'No ads, no trackers.', 'There are no analytics pixels.',
                   'We use no third-party advertising or analytics trackers.', 'Cubby is tracker-free.',
                   'There is not even a font CDN call.', 'No behavioural tracking scripts.',
                   '<meta name="description" content="Private, no third-party trackers.">']:
        red('an unlisted page saying "' + phrase + '"', promise_problems('x/index.html', phrase, {}, False))
    # ...and ordinary words about tracking a baby are not the promise
    green('ordinary uses of tracker and third party', promise_problems('x/index.html',
          'Cubby is a baby tracker. There is no tracking of how many millilitres went in. Ask a third party, such as '
          'a grandparent. Is growth not tracking normally? Turn on the health trackers you want.', {}, False))
    listed = {'x/index.html': {'no third-party trackers': KEEPS}}
    green('a listed page saying only its listed phrase', promise_problems('x/index.html', 'No third-party trackers.', listed, False))
    red('a listed page with a new phrasing', promise_problems('x/index.html', 'No third-party trackers. No Meta pixel.', listed, False))
    red('a listed phrase the page no longer says', promise_problems('x/index.html', 'Private to your family.', listed, False))

    # ...and copy after a "/*" in markup or in a script string is still read; a real code comment is not
    for name, text in [('after an accept="image/*" attribute',
                        '<input type="file" accept="image/*" onchange="go(this)">\n<p>No Meta pixel, ever.</p>\n'
                        '<script>var a = 1; /* a note */</script>'),
                       ("after 'image/*' in a script string",
                        "<script>input.accept = 'image/*'; var t = 'No Meta pixel, ever.'; /* a note */</script>")]:
        red('a promise ' + name, promise_problems('x/index.html', text, {}, False))
    green('a promise only inside a code comment', promise_problems('x/index.html',
          '<script>var a = 1; /* no Meta pixel here */ var b = 2;</script><style>/* no trackers */ p{margin:0}</style>',
          {}, False))

    # 4. PAY_PAGE on: a phrase marked false-once-paddle is red, a kept one is not
    marked = {'x/index.html': {'not even a font cdn call going to a third party': FALSE_ONCE_PADDLE,
                               'no third-party trackers': KEEPS}}
    page = 'No third-party trackers. There is not even a font CDN call going to a third party.'
    toml = '[vars]\nSELLING = "off"\nPAY_PAGE = "on"\n'
    red('a false-once-paddle phrase with PAY_PAGE on', promise_problems('x/index.html', page, marked, pay_page_on(toml)))
    green('the same page with PAY_PAGE off', promise_problems('x/index.html', page, marked, pay_page_on(toml.replace('"on"', '"off"'))))
    green('the same page with PAY_PAGE on only in a comment', promise_problems('x/index.html', page, marked,
          pay_page_on('[vars]\n# PAY_PAGE = "on"\nPAY_PAGE = "off"\n')))
    green('a kept phrase with PAY_PAGE on', promise_problems('x/index.html', 'No third-party trackers.',
          {'x/index.html': {'no third-party trackers': KEEPS}}, True))
    # ...the switch is read wherever it is committed, and a missing billing config is red, not off
    red('the billing config gone', pay_switch({'wrangler.toml': '[vars]\n'})[1])
    on, moved = pay_switch({PAY_CONFIG: '[vars]\nSELLING = "off"\n', 'workers/x/wrangler.jsonc': '{"vars": {"PAY_PAGE": "on"}}'})
    red('PAY_PAGE on in another wrangler config', promise_problems('x/index.html', page, marked, on) + moved)
    on, out = pay_switch({PAY_CONFIG: '[vars]\n', 'workers/x/wrangler.jsonc': '{\n  // "PAY_PAGE": "on",\n  "vars": {}\n}'})
    green('PAY_PAGE on only in a jsonc comment', promise_problems('x/index.html', page, marked, on) + out)

    # 5. billing words: a trial offered to everyone, or a local currency with no fallback, is red
    for name, text in [('a trial for everyone', '<p>Pro has a 7-day free trial.</p>'),
                       ('a trial for everyone in a meta description',
                        '<meta name="description" content="Pro is $9/month with a 7-day free trial.">'),
                       ('a trial for everyone in structured data', '{"description":"$9/month. 7-day free trial."}'),
                       ('a trial for everyone after a price', '<div class="pr">$9/mo \u00b7 or $90/yr \u00b7 7-day trial</div>'),
                       ('a trial to claim at launch', '<p>Register in the app to claim your free trial at launch.</p>'),
                       ('"new" in the sentence before', '<p>Cubby Pro is new. It comes with a 7-day free trial.</p>'),
                       ('a local currency for everyone', '<p>At checkout you see your local currency, with any sales tax.</p>'),
                       ('a local currency next to US dollars', '<p>Priced in US dollars, and checkout shows your local currency.</p>')]:
        red(name, billing_problems('pricing/index.html', text))
    # a sentence wrapped across source lines is still one sentence
    green("today's trial and currency wording", billing_problems('pricing/index.html',
          '<li>In US dollars. At checkout you see your local currency if it\'s supported,\n      or US dollars if not. '
          'New subscribers start with a\n      <strong>7-day free trial</strong>; if you don\'t cancel before the trial '
          'ends, it renews.</li><h2>Cubby Pro and the free trial</h2><p>If you\'re new to Pro, it starts with a 7-day '
          'free trial: cancel before day 7.</p><div>$9/mo \u00b7 7-day free trial for new subscribers</div>'
          '<p>Email <a href="mailto:x@y.z">us</a>. A trial you cancel costs nothing.</p><p>At checkout you\'ll see your '
          'local currency if it\'s supported, or US dollars if not, plus any sales tax where you live.</p>'))

    # 6. tax words, judged as main() judges them: by judge(), over a tree that holds the staged file and an
    # .assetsignore of the real one's shape (it leaves mockups/ served and design/ out). A file main() stopped reading
    # would leave its stages green here.
    ignore = 'design\ntools\n*.md\n'

    def six(path, text, ignore=ignore):
        tree = {'.assetsignore': ignore, path: text}
        return [m for r, m in judge(list(tree), tree.get)[0] if r == 6 and m.startswith(path + ' ')]

    # Today's pages, each line wrapped across source lines as a page may wrap it.
    wrapped_p, wrapped_t = PRICING_LINE.replace(' At ', '\n      At '), TAX_LINE.replace(' In the US', '\n  In the US')
    pricing = ('<div class="pb-price">$90/year</div><div class="pb-note">' + wrapped_p + '</div><div class="pb-note">'
               'Prices are in US dollars. ' + wrapped_t + ' The free plan stays free forever.</div>')
    faq = ('<script type="application/ld+json">{"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"' + PRO_QUESTION +
           '","acceptedAnswer":{"@type":"Answer","text":"Pro is 9 USD per month. ' + TAX_LINE + '"}},{"@type":"Question",'
           '"name":"Who takes the payment for Pro?","acceptedAnswer":{"@type":"Answer","text":"Paddle."}}]}</script>'
           '<p class="faq-none" hidden>No questions match.</p><dl><dt>' + PRO_QUESTION + '</dt>\n<dd>Pro is $9/month. ' +
           wrapped_t + ' See the <a href="/pricing/">pricing page</a>.</dd>\n<dt>Who takes the payment for Pro?</dt>'
           '<dd>Paddle.</dd></dl>')
    # A line moved where no reader sees it, and what is left behind.
    unseen_t = pricing.replace(wrapped_t, '')
    faq_no_answer = faq.replace(' ' + wrapped_t, '')
    mor = NOT_TAX_LINES['terms/index.html'][0][1]
    terms = ('<li><strong>Cubby Pro:</strong> <strong>$9 a month or $90 a year</strong> in US dollars. ' + wrapped_t +
             '</li><li><strong>Payments:</strong> Paddle sells Pro. ' + mor.replace(' so your', '\n      so your') + '</li>')
    old = "At checkout you'll see your local currency if it's supported, or US dollars if not, plus any sales tax where you live."
    for name, path, text in [
            ('the superseded "plus any sales tax where you live" line', 'pricing/index.html', pricing + '<p>' + old + '</p>'),
            ('the old "sales tax or VAT" line', 'refund/index.html',
             '<p>$9 a month. ' + TAX_LINE + ' ' + old.replace('sales tax where', 'sales tax or VAT for where') + '</p>'),
            ('a VAT-included line beside the founder\'s', 'pricing/index.html', pricing + '<p>Prices include VAT.</p>'),
            ('the tax line with a word changed', 'pricing/index.html', pricing.replace('in your price', 'in the price')),
            ('VAT added to the tax line', 'pricing/index.html', pricing.replace('is added.', 'is added, or VAT.')),
            ('a heading that names a tax', 'pricing/index.html', pricing + '<h3>Prices include VAT</h3>'),
            ('a meta description that names a tax', 'pricing/index.html',
             pricing + '<meta name="description" content="Pro is $9/month, plus VAT.">'),
            ('a second tax line in structured data', 'faq/index.html',
             faq + '<script type="application/ld+json">{"text":"Paddle works out any VAT."}</script>'),
            ('/pricing/ without PRICING_LINE', 'pricing/index.html', pricing.replace(wrapped_p, '$9 a month, or $90 a year.')),
            ('/pricing/ without TAX_LINE', 'pricing/index.html', pricing.replace(wrapped_t, '')),
            ('/faq/ with TAX_LINE in its page only', 'faq/index.html', faq.replace(' ' + TAX_LINE + '"', '"')),
            ('/faq/ with TAX_LINE in its structured data only', 'faq/index.html', faq.replace(' ' + wrapped_t, '')),
            ('a price page with neither line', 'refund/index.html', '<p>Pro is $9 a month, or $90 a year, in US dollars.</p>'),
            ('an article quoting the price, plus VAT', 'articles/x/index.html', '<p>Cubby Pro is $9 a month plus VAT.</p>'),
            ('an article quoting the price, then tax in the next sentence', 'articles/x/index.html',
             '<p>Cubby Pro is $90 a year. Sales tax comes on top.</p>'),
            ('llms.txt quoting the price, plus sales tax', 'llms.txt', '- Pricing: Pro is $9/month or $90/year, plus sales tax\n'),
            ('the app quoting the price, plus VAT', 'app/index.html', "<script>var L = {priceLine: 'Pro $9/month plus VAT'};</script>"),
            ('a NOT_TAX_LINES entry whose sentence is gone', 'privacy/index.html', '<p>We keep them 12 months.</p>'),
            ('a NOT_TAX_LINES sentence with a tax clause put in front', 'terms/index.html',
             terms.replace('Paddle takes the payment,', 'Where VAT applies, Paddle takes the payment,')),
            ('a NOT_TAX_LINES sentence kept, and said again with a tax clause in front', 'terms/index.html',
             terms + '<p>Where VAT applies, ' + mor + '</p>'),
            ('half of TAX_LINE, its US sentence gone, beside PRICING_LINE', 'index.html',
             '<p>Pro is out. ' + PRICING_LINE + ' ' + TAX_HALVES[0] + '</p>'),
            ('an article quoting the price with only the US half of TAX_LINE', 'articles/x/index.html',
             '<p>Cubby Pro is $9 a month. ' + TAX_HALVES[1] + '</p>'),
            ('/faq/ saying TAX_LINE in both places and one half again', 'faq/index.html',
             faq + '<p>' + TAX_HALVES[0] + '</p>'),
            ('an article with all of TAX_LINE in its page and half of it in its structured data', 'articles/x/index.html',
             '<script type="application/ld+json">{"text":"Cubby Pro is $9 a month. ' + TAX_HALVES[0] + '"}</script>'
             '<p>Cubby Pro is $9 a month. ' + TAX_LINE + '</p>'),
            # What a page must carry, carried only where no reader sees it.
            ('/faq/ with TAX_LINE moved from its answer into the meta description', 'faq/index.html',
             faq_no_answer + '<meta name="description" content="' + TAX_LINE + '">'),
            ('/faq/ with TAX_LINE in another question\'s answer', 'faq/index.html',
             faq_no_answer.replace('<dd>Paddle.</dd>', '<dd>Paddle. ' + TAX_LINE + '</dd>')),
            ('/faq/ with TAX_LINE in another question\'s structured-data answer', 'faq/index.html',
             faq.replace(' ' + TAX_LINE + '"', '"').replace('"text":"Paddle."', '"text":"Paddle. ' + TAX_LINE + '"')),
            ('/faq/ with its answer to the Pro question hidden', 'faq/index.html',
             faq.replace('<dd>Pro is', '<dd hidden>Pro is')),
            ('/pricing/ with TAX_LINE only in a hidden paragraph', 'pricing/index.html',
             unseen_t + '<p hidden>' + TAX_LINE + '</p>'),
            ('/pricing/ with TAX_LINE only inside aria-hidden="true"', 'pricing/index.html',
             unseen_t + '<div aria-hidden="true"><p>' + TAX_LINE + '</p></div>'),
            ('/pricing/ with TAX_LINE after a nested element inside a hidden one', 'pricing/index.html',
             unseen_t + '<div hidden><div>Note</div>' + TAX_LINE + '</div>'),
            ('/pricing/ with TAX_LINE in a hidden <div/> ("/>" does not close a div)', 'pricing/index.html',
             unseen_t + '<div hidden/>' + TAX_LINE + '</div>'),
            ('/pricing/ with TAX_LINE only in a <noscript>', 'pricing/index.html',
             unseen_t + '<noscript>' + TAX_LINE + '</noscript>'),
            ('/pricing/ with TAX_LINE only in a <template>', 'pricing/index.html',
             unseen_t + '<template><p>' + TAX_LINE + '</p></template>'),
            ('/pricing/ with TAX_LINE only in its <head>', 'pricing/index.html',
             '<head><title>' + TAX_LINE + '</title></head>' + unseen_t),
            ('/pricing/ with PRICING_LINE only in an image\'s alt', 'pricing/index.html',
             pricing.replace(wrapped_p, '') + '<img alt="' + PRICING_LINE + '">'),
            ('a price page showing neither line, TAX_LINE hidden', 'refund/index.html',
             '<p>Pro is $9 a month, or $90 a year, in US dollars.</p><p hidden>' + TAX_LINE + '</p>'),
            # Outside articles/, every sentence that names a tax, whatever else it says: no list guesses which are Pro's.
            ('a page with no price saying Pro prices include VAT', 'features/index.html',
             '<p>Cubby Pro prices include VAT, and sales tax is added on top in every country.</p>'),
            ('a page with no price, a heading naming Pro and VAT and nothing else', 'features/index.html',
             '<h2>Cubby Pro, VAT included</h2>'),
            ('a page with no price: "VAT is added at checkout."', 'why/index.html', '<p>VAT is added at checkout.</p>'),
            ('a page with no price: "Every plan includes sales tax."', 'why/index.html', '<p>Every plan includes sales tax.</p>'),
            ('a page with no price: "Prices include VAT."', 'features/index.html', '<li>Prices include VAT.</li>'),
            ('a page with no price saying no tax is added at checkout', 'why/index.html',
             '<p>Cubby Pro: no tax is ever added at checkout.</p>'),
            ('a page with no price, Paddle and VAT in its meta description', 'why/index.html',
             '<meta name="description" content="Paddle works out the VAT for you.">'),
            ('a page with no price, a subscription and sales tax in its structured data', 'features/index.html',
             '<script type="application/ld+json">{"text":"Sales tax is added to your subscription."}</script>'),
            ('a page with no price saying half of TAX_LINE', 'features/index.html', '<p>' + TAX_HALVES[0] + '</p>'),
            ('an article that quotes no price saying half of TAX_LINE', 'articles/x/index.html', '<p>' + TAX_HALVES[0] + '</p>'),
            ('Pro in one sentence, a false tax claim in the next', 'features/index.html',
             '<p>Cubby Pro costs less than you think. No VAT or sales tax is ever added.</p>'),
            ('buying Pro in words no list would hold (upgrading, charged)', 'why/index.html',
             '<p>Upgrading is simple, and you will never be charged sales tax.</p>'),
            ('a tax claim that names nothing of Pro', 'why/index.html', '<p>The extras never carry hidden tax.</p>'),
            ('a page under mockups/, which .assetsignore leaves served', 'mockups/video-loader.html',
             '<p>Cubby Pro prices include VAT.</p>'),
            # Read from what a reader is given but a plain-text match would miss.
            ('a zero-width space inside VAT', 'features/index.html', '<p>Cubby Pro prices include VA&#8203;T in every country.</p>'),
            ('a soft hyphen inside tax', 'features/index.html', '<p>Cubby Pro: no sales ta&shy;x is ever added at checkout.</p>'),
            ('a raw word joiner inside GST', 'why/index.html', '<p>No G\u2060ST, ever.</p>'),
            ('a zero-width space inside VAT in JSON-LD, as a JSON escape', 'why/index.html',
             '<script type="application/ld+json">{"text":"Prices include VA\\u200bT."}</script>'),
            ('VAT spelled with a JSON escape in JSON-LD', 'why/index.html',
             '<script type="application/ld+json">{"text":"Prices include \\u0056AT."}</script>'),
            ('a button\'s value naming a tax', 'why/index.html', '<input type="button" value="Cubby Pro, no VAT ever">'),
            ('a field\'s placeholder naming a tax', 'features/index.html', '<input placeholder="Your VAT number">'),
            ('a single-quoted title on a button naming a tax', 'why/index.html', "<button title='Prices include VAT'>Go</button>"),
            ('a paragraph\'s own title naming a tax', 'features/index.html', '<p title="No VAT or sales tax is ever added.">Hi.</p>'),
            ('a nav\'s aria-label naming a tax', 'why/index.html', '<nav aria-label="Prices include VAT"><a href="/">Home</a></nav>'),
            ('a heading\'s own title naming a tax', 'why/index.html', '<h2 title="VAT included">Cubby Pro</h2>'),
            ('a page with no price naming HST', 'why/index.html', '<p>HST is added in Ontario.</p>'),
            # Every answer to the Pro question carries TAX_LINE, not just one of them.
            ('/faq/ with a second Pro question whose answer has no TAX_LINE', 'faq/index.html',
             faq + '<dl><dt>' + PRO_QUESTION + '</dt><dd>Pro is $9/month.</dd></dl>'),
            ('/faq/ with a second Pro question in its structured data, no TAX_LINE in it', 'faq/index.html',
             faq + '<script type="application/ld+json">{"@type":"Question","name":"' + PRO_QUESTION +
             '","acceptedAnswer":{"@type":"Answer","text":"Pro is 9 USD per month."}}</script>')]:
        red(name, six(path, text))
    red('/pricing/ left out of the deploy by .assetsignore', [m for r, m in judge(
        ['.assetsignore', 'pricing/index.html'], {'.assetsignore': ignore + 'pricing\n', 'pricing/index.html': pricing}.get)[0]
        if r == 6 and m.startswith('pricing/index.html ')])
    green("today's /pricing/", six('pricing/index.html', pricing))
    green("today's /faq/", six('faq/index.html', faq))
    green("terms' tax line and Paddle's merchant-of-record sentence", six('terms/index.html', terms))
    green("privacy's records sentence", six('privacy/index.html',
          '<p>Paddle takes the payment.</p><p>We keep Paddle\'s ids and the subscription\'s status for 12 months, for refund '
          'and tax\n  questions, then delete them.</p>'))
    green('an article on tax credits that quotes no Cubby price', six('articles/x/index.html',
          '<h2>Is Child Benefit taxed?</h2><p>Child Benefit is not taxable. Huckleberry is $9.99 a month.</p>'))
    green('a tax article that also names a plan, a price and Pro, each in a sentence of its own', six(
          'articles/x/index.html', '<meta name="description" content="Child Benefit and tax: what to claim.">'
          '<p>Child Benefit is not taxable. Statutory pay is taxed pro rata. Plan your claim early. Childcare prices vary. '
          'Cubby Pro can remind you.</p>'))
    green('a page with no price saying the whole TAX_LINE', six('features/index.html', '<p>' + TAX_LINE + '</p>'))
    green("today's /pricing/ beside hidden and self-closed elements", six('pricing/index.html',
          '<head><title>Pricing</title></head><svg aria-hidden="true"/><span aria-hidden="true">*</span>'
          '<div hidden><div>Nothing here.</div></div>' + pricing))
    green('/pricing/ with TAX_LINE inside a closed <details> (one tap opens it)', six('pricing/index.html',
          unseen_t + '<details><summary>More</summary><p>' + TAX_LINE + '</p></details>'))
    green('/pricing/ with a soft hyphen inside a word of each line (it shows nothing)', six('pricing/index.html',
          pricing.replace('price in', 'pri&shy;ce in').replace('tax is included', 'ta&shy;x is included')))
    green('a false tax claim under design/, which .assetsignore leaves out', six('design/x.html', '<p>Prices include VAT.</p>'))
    green("/faq/'s structured-data answer with a soft hyphen inside a word of TAX_LINE (it shows nothing)", six(
          'faq/index.html', faq.replace('per month. ' + TAX_LINE + '"', 'per month. ' + TAX_LINE.replace('tax is', 'ta\\u00adx is') + '"')))
    green('ids, classes and other attributes that say tax (only LABELS are read)', six('features/index.html',
          '<div id="tax" class="vat-note" data-tax="VAT">Hello.</div>'))

    # 7, 8 and 9: what Pro offers, judged as main() judges it, by judge(), one rule's findings at a time.
    def rule(n, path, text, ignore=ignore):
        tree = {'.assetsignore': ignore, path: text}
        return [m for r, m in judge(list(tree), tree.get)[0] if r == n and m.startswith(path + ' ')]

    # Today's surfaces: a list item carries its own tag; running text, page and JSON-LD alike, its own "(coming soon)".
    tag = ' <span class="tag-soon">Coming soon</span>'
    items = ''.join(f'<li>{n}{tag}</li>' for n in UNBUILT)
    one_item = '<li>Adaptive routines, always-on reminders &amp; insights</li>'
    tastes = 'You can try the keepsake treats and a doctor PDF report free in the app first.'
    home = f'<ul><li>Then &amp; Now keepsakes</li>{items}</ul><p class="hx-more">Register in the app now. {tastes}</p>'
    pricing7 = (pricing + f'<ul><li>Then &amp; Now keepsakes</li>{items}</ul><p class="pro-free">{MEDICINE_LINE}</p>'
                '<p class="lead2">Pro is for the extras. You can try the keepsake treats and a doctor PDF report free in the app '
                'before you decide; free shares simply carry a small "made with Cubby" mark.</p>')
    said7 = ('Pro adds auto-enhance and background cutout, adaptive routines (coming soon), always-on reminders (coming soon) '
             'and insights (coming soon). ' + MEDICINE_LINE + ' ' + TAX_LINE)
    lumped = said7.replace(' (coming soon),', ',', 1).replace(' (coming soon) and', ' and', 1)

    def faq7(ld=said7, dd=said7):
        return ('<script type="application/ld+json">{"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"' + PRO_QUESTION +
                '","acceptedAnswer":{"@type":"Answer","text":"' + ld + '"}},{"@type":"Question","name":"Who takes the payment?",'
                '"acceptedAnswer":{"@type":"Answer","text":"Paddle."}}]}</script><dl><dt>' + PRO_QUESTION + '</dt>\n<dd>' + dd +
                '</dd>\n<dt>Who takes the payment?</dt><dd>Paddle.</dd></dl>')
    pay = ("/* The pay host's pages. Insights and adaptive routines are not built yet. */\n"
           "export const PRODUCT_HTML = shell('Cubby Pro', [\n  '<ul>',\n  '<li>Then &amp; Now keepsakes.</li>',\n" +
           ''.join(f"  '<li>{n} <span class=\"soon\">Coming soon</span></li>',\n" for n in UNBUILT) +
           "  '</ul>',\n  '<p>$' + PRICES.monthly + ' a month.</p>',\n].join('\\n'));\n")
    pay_one = pay.replace(''.join(f"  '<li>{n} <span class=\"soon\">Coming soon</span></li>',\n" for n in UNBUILT),
                          "  '<li>Adaptive routines, always-on reminders and insights.</li>',\n")
    # The app's words as app/index.html holds them: its structured data, and the Pro sheet's template in a script, whose
    # note is a NOT_YET sentence.
    app_note = ("<script>function showPro(){ openSheet(`<h2>Cubby Pro</h2>\n    <div class=\"csub\" style=\"text-align:center\">"
                "${uiTxt(L.note||'Every treat comes with a free taste or two, so try before you decide')}</div>`,'star'); }</script>")
    app_ld = ('<script type="application/ld+json">{"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Is Cubby free?",'
              '"acceptedAnswer":{"@type":"Answer","text":"Yes. Pro adds extras like insights and exports."}}]}</script>' + app_note)
    # The /app/ landing as app/landing.js writes it: strings of markup joined with +, its two NOT_YET sentences in them,
    # and its two footers, the native app's and the web's, each a NOT_YET footer.
    foot_native = '<footer class="lp-foot">Cubby · a warm, private baby tracker</footer>'
    foot_web = ('<footer class="lp-foot">Cubby · a warm, private baby tracker<br><a href="/">little-cubby.com</a> · '
                '<a href="/articles/">Articles</a> · <a href="/faq/">FAQ</a></footer>')
    landing = ("/* The /app/ landing. Insights are not built yet. */\nvar pro = '<ul>'\n  + '<li>Then &amp; Now keepsakes</li>'\n"
               "  + '<li>A few free tastes of every treat</li>'\n  + '</ul>'\n  + '<p class=\"lp-pro-note\">Cubby Pro launches "
               "January 2027. Rituals, push reminders &amp; insights are on the Pro roadmap for later.</p>'\n"
               f"  + (native\n    ? '{foot_native}'\n    : '{foot_web}');\n")
    for n, name, path, text in [
            (7, 'the three extras in one list item, no label', 'index.html', home.replace(items, one_item)),
            (7, 'one label after the three in one list item', 'index.html', home.replace(items, one_item.replace('</li>', tag + '</li>'))),
            (7, "/pricing/ with one item's tag gone", 'pricing/index.html', pricing7.replace('<li>Insights' + tag, '<li>Insights')),
            (7, 'how-it-works with the three in one item', 'how-it-works/index.html', '<ul>' + one_item + '</ul>'),
            (7, 'the label before the name', 'how-it-works/index.html', '<ul><li><span class="tag-soon">Coming soon</span> Insights</li></ul>'),
            (7, 'the label hidden in a title attribute only', 'index.html', home.replace('<li>Insights' + tag, '<li title="Coming soon">Insights')),
            (7, 'the label with the hidden attribute', 'pricing/index.html',
             pricing7.replace('<li>Insights <span class="tag-soon">', '<li>Insights <span class="tag-soon" hidden>')),
            (7, 'the label inside aria-hidden="true"', 'how-it-works/index.html',
             '<ul>' + items.replace('<li>Adaptive routines <span', '<li>Adaptive routines <span aria-hidden="true"') + '</ul>'),
            (7, "/faq/'s shown answer with one label for the three", 'faq/index.html', faq7(dd=lumped)),
            (7, "/faq/'s structured data with one label for the three", 'faq/index.html', faq7(ld=lumped)),
            (7, "/faq/'s structured data naming insights with no label", 'faq/index.html',
             faq7(ld=said7.replace('insights (coming soon)', 'insights'))),
            (7, 'a meta description naming insights', 'index.html', home + '<meta name="description" content="Pro adds insights.">'),
            (7, "an item's own title naming an extra", 'index.html', home.replace('<li>Insights', '<li title="Insights">Insights')),
            (7, 'a heading naming an extra', 'features/index.html', '<h3>Adaptive routines</h3>'),
            (7, 'always on reminders, unhyphenated, no label', 'features/index.html', '<p>Pro adds always on reminders.</p>'),
            (7, 'one insight, singular, no label', 'features/index.html', '<p>Pro gives you an insight each week.</p>'),
            (7, 'the pay page source with the three in one item', PAY_PAGE_SRC, pay_one),
            (7, "the pay page source with one item's label gone", PAY_PAGE_SRC,
             pay.replace('Insights <span class="soon">Coming soon</span>', 'Insights')),
            (7, 'the app naming another extra with no label', 'app/index.html', app_ld + '<p>Pro adds adaptive routines.</p>'),
            (7, 'a NOT_YET entry whose sentence is gone', 'app/index.html', '<p>Pro adds extras.</p>'),
            (7, 'the app naming an extra with no label in its structured data only', 'app/index.html',
             app_ld.replace('}}]}', '}},{"@type":"Question","name":"What is new?","acceptedAnswer":{"@type":"Answer","text":'
                                    '"Pro adds adaptive routines."}}]}')),
            (7, 'the /app/ landing naming insights with no label, outside its NOT_YET sentence', APP_LANDING,
             landing.replace("</ul>'", "<li>Insights</li></ul>'")),
            (7, 'a NOT_YET entry for the /app/ landing whose sentence is gone', APP_LANDING,
             landing.replace('Rituals, push reminders &amp; insights are on the Pro roadmap for later.', 'More soon.')),
            (7, 'a "coming soon" after a built extra', 'pricing/index.html',
             pricing7.replace('<li>Then &amp; Now keepsakes</li>', '<li>Then &amp; Now keepsakes' + tag + '</li>')),
            (8, '/pricing/ without MEDICINE_LINE', 'pricing/index.html', pricing7.replace(MEDICINE_LINE, '')),
            (8, '/pricing/ with MEDICINE_LINE reworded', 'pricing/index.html',
             pricing7.replace(MEDICINE_LINE, 'Medicine reminders stay free.')),
            (8, '/pricing/ with MEDICINE_LINE hidden', 'pricing/index.html', pricing7.replace('<p class="pro-free">', '<p class="pro-free" hidden>')),
            (8, '/pricing/ with MEDICINE_LINE only in its meta description', 'pricing/index.html',
             pricing7.replace(MEDICINE_LINE, '') + '<meta name="description" content="' + MEDICINE_LINE + '">'),
            (8, "/faq/'s shown answer without MEDICINE_LINE", 'faq/index.html', faq7(dd=said7.replace(MEDICINE_LINE + ' ', ''))),
            (8, "/faq/'s structured data without MEDICINE_LINE", 'faq/index.html', faq7(ld=said7.replace(MEDICINE_LINE + ' ', ''))),
            (8, "/faq/ with a second shown answer to the Pro question, without MEDICINE_LINE", 'faq/index.html',
             faq7() + '<dl><dt>' + PRO_QUESTION + '</dt><dd>Pro is $9 a month. ' + TAX_LINE + '</dd></dl>'),
            (8, "/faq/ with a second structured-data answer to the Pro question, without MEDICINE_LINE", 'faq/index.html',
             faq7() + '<script type="application/ld+json">{"@type":"Question","name":"' + PRO_QUESTION +
             '","acceptedAnswer":{"@type":"Answer","text":"Pro is 9 USD a month. ' + TAX_LINE + '"}}</script>'),
            (8, "MEDICINE_LINE in another question's answer only", 'faq/index.html',
             faq7(dd=said7.replace(MEDICINE_LINE + ' ', '')).replace('<dd>Paddle.</dd>', '<dd>Paddle. ' + MEDICINE_LINE + '</dd>')),
            (8, 'always-on reminders said to cover medicine, in a list item', 'index.html',
             home.replace('<li>Always-on reminders' + tag, '<li>Always-on reminders' + tag + ', for every medicine dose')),
            (8, 'always-on reminders and medicine in the structured data', 'faq/index.html',
             faq7(ld=said7.replace('always-on reminders (coming soon)', 'always-on reminders (coming soon) for feeds and meds'))),
            (8, 'always-on reminders and medicine in a meta description', 'pricing/index.html',
             pricing7 + '<meta name="description" content="Pro adds always-on reminders for medication.">'),
            (8, 'always-on reminders and medicine in the pay page source', PAY_PAGE_SRC,
             pay.replace('Always-on reminders <span class="soon">Coming soon</span>',
                         'Always-on reminders <span class="soon">Coming soon</span>, doses included')),
            (9, 'every Pro treat with a few free tastes', 'index.html', home.replace(tastes, 'Every Pro treat comes with a few free tastes.')),
            (9, 'the old /pricing/ line: every Pro treat, try before you decide', 'pricing/index.html', pricing7 +
             '<p>And every Pro treat comes with a few free tastes in the app, so you can try before you decide; free shares carry a mark.</p>'),
            (9, 'Pro with free tastes and no treat named', 'index.html', home.replace(tastes, 'Pro comes with a few free tastes.')),
            (9, 'every Pro treat, keepsakes named among them, with free tastes', 'index.html',
             home.replace(tastes, 'Every Pro treat, from the keepsake studio to the doctor PDF, comes with a few free tastes.')),
            (9, 'tastes of an extra not built yet', 'index.html', home.replace(tastes, 'You can taste insights (coming soon) free.')),
            (9, 'all of Pro free to try before you decide', 'features/index.html', '<p>Try all of Pro free before you decide.</p>'),
            (9, 'free tries of each Pro extra', 'features/index.html', '<p>Each Pro extra has a few free tries.</p>'),
            (9, 'free tastes of every Pro extra in structured data', 'faq/index.html',
             faq7() + '<script type="application/ld+json">{"text":"Every Pro extra comes with free tastes."}</script>'),
            (9, 'free tastes of everything in Pro in a meta description', 'index.html',
             home + '<meta name="description" content="Free tastes of everything in Pro.">'),
            (9, 'every Pro treat with free tastes in the pay page source', PAY_PAGE_SRC,
             pay.replace("  '</ul>',", "  '</ul>',\n  '<p>Every Pro treat comes with a few free tastes.</p>',")),
            # The copy skeptic's seven escapes from the old rule (18 Dec 2026), each red under the allowlist.
            (9, 'every treat with a few free tastes, Pro not named', 'index.html', home.replace(tastes, 'Every treat comes with a few free tastes.')),
            (9, "a few free tastes of every treat (the /app/ landing's words) on a site page", 'index.html',
             home.replace('<ul><li>Then &amp; Now keepsakes</li>', '<ul><li>Then &amp; Now keepsakes</li><li>A few free tastes of every treat</li>')),
            (9, 'try every extra free before you decide', 'features/index.html', '<p>Try every extra free before you decide.</p>'),
            (9, 'each one of the extras with free tastes, Pro named only in the sentence before', 'pricing/index.html',
             pricing7 + '<p>Pro is for the extras. Each one has a few free tastes in the app.</p>'),
            (9, 'taste all the extras free', 'features/index.html', '<p>You can taste all the extras free.</p>'),
            (9, 'the keepsake studio and everything else in Pro, free first', 'features/index.html',
             '<p>Try the keepsake studio and everything else in Pro free first.</p>'),
            (9, 'every Pro treat tried free beside the trial, which covers the rest', 'features/index.html',
             '<p>Every Pro treat can be tried free, and the 7-day trial covers the rest.</p>'),
            (9, 'the free plan, and every Pro treat too', 'features/index.html', '<p>Try Cubby free, and every Pro treat too.</p>'),
            (9, 'a keepsake treat and the rest free', 'features/index.html', '<p>Try the keepsake studio and the rest free first.</p>'),
            (9, 'a keepsake treat and an extra not built yet, to try free', 'features/index.html',
             '<p>Try the keepsake studio and insights (coming soon) free first.</p>'),
            (9, 'the /app/ landing promising tastes of every extra, not its NOT_YET sentence', APP_LANDING,
             landing.replace('A few free tastes of every treat', 'A few free tastes of every extra')),
            # Each QUANTIFIER beside a treat in TASTED, so the word alone turns the sentence red (copy skeptic, 18 Dec 2026).
            (9, 'all the keepsake styles and the extras, to try free', 'features/index.html', '<p>Try all the keepsake styles and extras free.</p>'),
            (9, 'each keepsake style and each extra with free tastes', 'features/index.html',
             '<p>Each keepsake style and each extra has a few free tastes.</p>'),
            (9, 'the keepsake studio and any extra, free first', 'features/index.html', '<p>Try the keepsake studio and any extra free first.</p>'),
            (9, 'the keepsake studio and everything in Pro, free first', 'features/index.html',
             '<p>Try the keepsake studio and everything in Pro free first.</p>'),
            (9, 'the keepsake studio or anything in Pro, free first', 'features/index.html',
             '<p>Try the keepsake studio or anything in Pro free first.</p>'),
            # Each BEYOND word beside a treat in TASTED: naming a treat does not make the rest of the promise true.
            (9, 'the keepsake styles and the other Pro extras, free', 'features/index.html',
             '<p>Try the keepsake styles and the other Pro extras free.</p>'),
            (9, 'the keepsake studio and the whole of Pro, free first', 'features/index.html',
             '<p>Try the keepsake studio and the whole of Pro free first.</p>'),
            (9, 'a few free tastes of keepsakes and more', 'features/index.html', '<p>A few free tastes of keepsakes and more.</p>'),
            (9, 'the keepsake studio and whatever else is in Pro, free first', 'features/index.html',
             '<p>Try the keepsake studio and whatever else is in Pro free first.</p>'),
            (9, 'the keepsake styles and the full Pro set, free first', 'features/index.html',
             '<p>Try the keepsake styles and the full Pro set free first.</p>'),
            (9, 'the keepsake styles and a few others, free', 'features/index.html', '<p>Try the keepsake styles and a few others free.</p>'),
            (9, 'the keepsake studio and the entire Pro set, free first', 'features/index.html',
             '<p>Try the keepsake studio and the entire Pro set free first.</p>'),
            # The app: its treat is named at run time, but a quantifier, a BEYOND word or an extra not built yet is red.
            (9, "the app's Pro sheet note reworded, every Pro treat still promised (not its NOT_YET sentence)", 'app/index.html',
             app_ld.replace("L.note||'Every treat comes", "L.note||'Every Pro treat comes")),
            (9, 'the app promising tastes of the other extras in a toast', 'app/index.html',
             app_ld + "<script>toast('Pro taster: try the other extras free too');</script>"),
            (9, 'the app offering tastes of an extra not built yet', 'app/index.html',
             app_ld + "<script>toast('Insights taster, 2 free tries left');</script>"),
            (9, "the app's promise after a URL on the same line (https:// starts no comment)", 'app/index.html',
             app_ld + "<script>go('https://little-cubby.com/app/'); toast('Every treat comes with a free taste or two');</script>"),
            # A NOT_YET entry of the app's that its text no longer has.
            (7, "the Pro sheet's note reworded, its NOT_YET entry left in", 'app/index.html',
             app_ld.replace("'Every treat comes with a free taste or two", "'A few keepsake styles come with a free taste")),
            # The /app/ landing's footers: each shows COPYRIGHT, but the two NOT_YET holds for PR6, word for word.
            (10, 'the /app/ landing with its native footer reworded, still without the line', APP_LANDING,
             landing.replace('a warm, private baby tracker</footer>', 'a warm baby tracker</footer>')),
            (10, 'the /app/ landing with its web footer given one more link, still without the line', APP_LANDING,
             landing.replace('FAQ</a></footer>', 'FAQ</a> · <a href="/about/">About</a></footer>')),
            (10, 'the /app/ landing drawing no footer', APP_LANDING, landing.replace(foot_native, '').replace(foot_web, '')),
            (10, 'a third footer in the /app/ landing, without the line', APP_LANDING,
             landing + "var more = '<footer class=\"lp-more\">Links</footer>';\n"),
            (7, "a NOT_YET footer of the /app/ landing given the line, its entry left in", APP_LANDING,
             landing.replace('baby tracker</footer>', 'baby tracker<br>&copy; RAS Inc.</footer>'))]:
        red(f'rule {n}: {name}', rule(n, path, text))
    # PR6 stamps both of the landing's footers and takes their NOT_YET entries out: green; one footer left bare: red.
    stamped = (landing.replace('baby tracker</footer>', 'baby tracker<br>&copy; RAS Inc.</footer>')
               .replace('FAQ</a></footer>', 'FAQ</a><br>&copy; RAS Inc.</footer>'))
    kept_not_yet = NOT_YET
    try:
        NOT_YET = {k: [e for e in v if '© RAS Inc.' not in e[0]] for k, v in kept_not_yet.items()}
        assert sum(map(len, NOT_YET.values())) == sum(map(len, kept_not_yet.values())) - 2
        green('rule 10: the /app/ landing with both footers stamped, their NOT_YET entries out', rule(10, APP_LANDING, stamped))
        green('rule 7: the same landing, no NOT_YET entry left unmatched', rule(7, APP_LANDING, stamped))
        red('rule 10: both NOT_YET entries out, the web footer left without the line', rule(
            10, APP_LANDING, stamped.replace('FAQ</a><br>&copy; RAS Inc.</footer>', 'FAQ</a></footer>')))
    finally:
        NOT_YET = kept_not_yet
    tree = {'.assetsignore': ignore, 'pricing/index.html': pricing7}
    red('rule 7: a NOT_YET file the tree does not have', [m for r, m in judge(list(tree), tree.get)[0]
                                                          if r == 7 and m == 'app/index.html is in NOT_YET but is not read'])
    red('rule 8: /pricing/ left out of the deploy by .assetsignore', [m for r, m in judge(
        ['.assetsignore', 'pricing/index.html'], {'.assetsignore': ignore + 'pricing\n', 'pricing/index.html': pricing7}.get)[0]
        if r == 8 and m.startswith('pricing/index.html ')])
    # Shipping one: it leaves UNBUILT, and the label still on it is red until it comes off; then green.
    kept = UNBUILT
    try:
        UNBUILT = tuple(n for n in kept if n != 'Insights')
        red('rule 7: Insights shipped, its "Coming soon" still on /pricing/', rule(7, 'pricing/index.html', pricing7))
        red('rule 7: Insights shipped, its "(coming soon)" still in /faq/', rule(7, 'faq/index.html', faq7()))
        green('rule 7: Insights shipped and its label taken off', rule(7, 'pricing/index.html', pricing7.replace('<li>Insights' + tag, '<li>Insights')))
    finally:
        UNBUILT = kept
    for n, name, path, text in [
            (7, "today's home list", 'index.html', home), (7, "today's /pricing/", 'pricing/index.html', pricing7),
            (7, "today's /faq/, shown and structured", 'faq/index.html', faq7()),
            (7, "today's how-it-works list", 'how-it-works/index.html', '<ul>' + items + '</ul>'),
            (7, 'a whole item hidden, its label with it', 'how-it-works/index.html',
             '<ul>' + items.replace('<li>Insights', '<li hidden>Insights') + '</ul>'),
            (7, "today's pay page source, a comment naming two extras", PAY_PAGE_SRC, pay),
            (7, "the app's one NOT_YET sentence, in its structured data", 'app/index.html', app_ld),
            (7, "the app's NOT_YET sentence shown on its page too", 'app/index.html',
             app_ld + '<p>Pro adds extras like insights and exports.</p>'),
            (7, "the /app/ landing's two NOT_YET sentences", APP_LANDING, landing),
            (7, "the app's own toasts saying \"coming soon\" of other things (PR6's)", 'app/index.html',
             app_ld + "<script>toast('Reminders coming soon');</script>"),
            (7, 'an article, which these rules do not read', 'articles/x/index.html', '<p>Insights help.</p>'),
            (8, "today's /pricing/", 'pricing/index.html', pricing7), (8, "today's /faq/", 'faq/index.html', faq7()),
            (8, "the FAQ's reminder answers, which name medicine and not always-on reminders", 'faq/index.html', faq7() +
             '<dl><dt>Are reminders on by default?</dt><dd>No. A medicine dose is the only one on by default. Feed reminders '
             'are off until you turn them on.</dd></dl>'),
            (8, "today's pay page source", PAY_PAGE_SRC, pay),
            (9, "today's home line", 'index.html', home), (9, "today's /pricing/ line", 'pricing/index.html', pricing7),
            (9, '"Try Cubby, free"', 'g/index.html', '<a href="/">Try Cubby, free</a>'),
            (9, 'the trial, which is rule 5\'s', 'features/index.html',
             '<p>New subscribers can try every Pro extra free for 7 days.</p><p>Every Pro plan starts with a 7-day free trial.</p>'),
            (9, "the app's taster toasts (PR6's)", 'app/index.html', app_ld + "<script>toast('Pro taster, 2 free tries left');</script>"),
            (9, "today's pay page source", PAY_PAGE_SRC, pay),
            (9, '"Try another word, or just start free." (the FAQ search)', 'faq/index.html',
             faq7() + '<p class="faq-none">Try another word, or just start free.</p>'),
            (9, 'a few keepsake styles to try free', 'features/index.html', '<p>Try a few keepsake styles free before you decide.</p>'),
            (9, "the /app/ landing's two NOT_YET sentences", APP_LANDING, landing),
            (9, "the app's Pro sheet note, its NOT_YET sentence", 'app/index.html', app_ld),
            (9, "a // developer note in the app's script, every extra free to try on iPhone", 'app/index.html',
             app_ld + "<script>function isPro(){\n  // iPhone 1.0: every extra is free to try in the iPhone app\n  return true;\n}</script>"),
            (8, "the /app/ landing", APP_LANDING, landing)]:
        green(f'rule {n}: {name}', rule(n, path, text))

    # 10. Who runs Cubby: the entity named only as OPERATOR, the lines OPERATOR_NEEDS asks for shown, no "[Legal entity"
    # placeholder left, and COPYRIGHT in every served page's last footer. Today's pages, as they are written.
    foot = ('<footer class="foot"><div class="fl"><a href="/">Home</a><a href="/terms/">Terms</a></div>Cubby, a warm private baby '
            'tracker<div class="tiny">Not medical advice.</div>\n  <div class="copy">&copy; RAS Inc.</div>\n</footer>')
    terms10 = ('<p>These Terms are an agreement between you and\n  <strong>RAS Inc.</strong> ("Cubby", "we", "us") and govern your '
               'use of the Service.</p><p>These Terms are governed by <strong>[governing law, to be set]</strong>.</p>' + foot)
    privacy10 = ('<h2>Who we are</h2><p>The service is operated by <strong>RAS Inc.</strong>, [address/jurisdiction\n  to be '
                 'confirmed]. For any privacy question, contact us.</p>' + foot)
    refund10 = ('<p class="lead2">Cubby is run by RAS Inc. Paddle takes the payment as our merchant of record. That means Paddle is '
                'the seller on your receipt.</p>' + foot)
    article10 = ('<main class="wrap article"><p>Hello.</p><footer class="src">Reviewed by the Cubby editorial team. Sources: NHS.'
                 '</footer>\n</main>\n<footer class="copy">&copy; RAS Inc.</footer>\n<script defer src="/install.js"></script>')
    pay10 = pay.replace("].join('\\n'));", "  '<footer><p>Cubby is run by RAS Inc.</p></footer>',\n].join('\\n'));")
    assert pay10 != pay
    # Each of NAMES_OPERATOR's company endings, and RAS with no space or a hyphen: tools/pay_page_check.js stages the same.
    OPERATOR_VARIANTS = ['RASInc.', 'RAS-Inc.', 'R.A.S. LLC', 'RAS LLC', 'RAS L.L.C.', 'RAS LLP', 'RAS LP', 'RAS Ltd.', 'RAS Limited',
                         'RAS Corp.', 'RAS Corporation', 'RAS Co.', 'RAS Company', 'RAS PLC', 'RAS GmbH', 'RAS AG', 'RAS S.A.',
                         'RAS SAS', 'RAS SARL', 'RAS S.R.L.', 'RAS S.L.', 'RAS B.V.', 'RAS N.V.', 'RAS Pty Ltd', 'RAS Pvt. Ltd.',
                         'RAS FZE', 'RAS FZCO', 'RAS FZ-LLC', 'RAS DMCC']
    reds10 = [
        # Every naming of the operator is exactly OPERATOR, wherever a page says it.
        ('"RAS Inc" without its full stop', 'why/index.html', '<p>Cubby is made by RAS Inc for families.</p>' + foot),
        ('"RAS, Inc."', 'why/index.html', '<p>Cubby is made by RAS, Inc. for families.</p>' + foot),
        ('"Ras Inc."', 'why/index.html', '<p>Cubby is made by Ras Inc. for families.</p>' + foot),
        ('"RAS Incorporated"', 'why/index.html', '<p>Cubby is made by RAS Incorporated.</p>' + foot),
        ('"R.A.S. Inc."', 'why/index.html', '<p>Cubby is made by R.A.S. Inc. for families.</p>' + foot),
        ('"RAS INC."', 'why/index.html', '<p>Cubby is made by RAS INC. for families.</p>' + foot),
        ('the terms naming the party "RAS, Inc."', 'terms/index.html', terms10.replace('<strong>RAS Inc.</strong>', '<strong>RAS, Inc.</strong>')),
        ('a variant in a meta description', 'about/index.html', '<meta name="description" content="Cubby, by RAS Inc">' + foot),
        ('a variant in structured data', 'index.html',
         '<script type="application/ld+json">{"@type":"Organization","legalName":"RAS Incorporated"}</script>' + foot),
        ('a variant in llms.txt', 'llms.txt', '- Operator: Ras Inc.\n'),
        ('a variant in the pay page source', PAY_PAGE_SRC, pay10.replace('run by RAS Inc.', 'run by RAS, Inc.')),
        ('a variant in the /app/ landing', APP_LANDING, landing + "var by = '<p>Cubby is run by RAS Inc</p>';\n"),
        ('a variant in the footer line', 'pricing/index.html', '<p>Pro.</p>' + foot.replace('&copy; RAS Inc.', '&copy; RAS Inc')),
        # The placeholder, gone from every served file, a comment or an article included.
        ('the terms still holding the "[Legal entity" placeholder', 'terms/index.html',
         terms10 + '<p>Also <strong>[Legal entity \u2014 to be confirmed]</strong>.</p>'),
        ('the privacy policy holding the placeholder beside the name', 'privacy/index.html',
         privacy10.replace('<strong>RAS Inc.</strong>', '<strong>RAS Inc. [Legal entity, to be confirmed]</strong>')),
        ('the placeholder in an HTML comment', 'contact/index.html', '<!-- [Legal entity to be confirmed] --><p>Hi.</p>' + foot),
        ('the placeholder in an article', 'articles/x/index.html', article10.replace('Hello.', 'Run by [legal entity].')),
        ('the placeholder in llms.txt', 'llms.txt', '- Operator: [Legal entity to be confirmed]\n'),
        ('the placeholder in the pay page source, beside RUN_BY', PAY_PAGE_SRC,
         pay10.replace("  '</ul>',", "  '</ul>',\n  '<p>Sold by [Legal entity to be confirmed].</p>',")),
        # What OPERATOR_NEEDS asks for, shown where a reader sees it, on each page.
        ('the terms naming no operator', 'terms/index.html', terms10.replace('<strong>RAS Inc.</strong>', '<strong>Cubby</strong>')),
        ('the privacy policy naming no operator', 'privacy/index.html', privacy10.replace('<strong>RAS Inc.</strong>', '<strong>us</strong>')),
        ('the refund policy without RUN_BY', 'refund/index.html', refund10.replace('Cubby is run by RAS Inc. ', '')),
        ('the refund policy with RUN_BY reworded', 'refund/index.html', refund10.replace('Cubby is run by RAS Inc.', 'Cubby is a RAS Inc. app.')),
        ('the refund policy with RUN_BY only in its meta description', 'refund/index.html',
         refund10.replace('Cubby is run by RAS Inc. ', '') + '<meta name="description" content="Cubby is run by RAS Inc.">'),
        ('the refund policy with RUN_BY hidden', 'refund/index.html',
         refund10.replace('Cubby is run by RAS Inc. ', '') + '<p hidden>Cubby is run by RAS Inc.</p>'),
        ('the terms with the name only in its <head>', 'terms/index.html',
         '<head><title>Terms, RAS Inc.</title></head>' + terms10.replace('<strong>RAS Inc.</strong>', '<strong>Cubby</strong>')),
        ('the pay page source without RUN_BY', PAY_PAGE_SRC, pay),
        ('the pay page source with RUN_BY only in a comment', PAY_PAGE_SRC, '/* Cubby is run by RAS Inc. */\n' + pay),
        ('the pay page source with RUN_BY inside aria-hidden="true"', PAY_PAGE_SRC,
         pay10.replace("'<footer><p>Cubby", "'<footer><p aria-hidden=\"true\">Cubby")),
        # COPYRIGHT in the last footer of every served page.
        ('an article with no copyright footer', 'articles/x/index.html', article10.replace('\n<footer class="copy">&copy; RAS Inc.</footer>', '')),
        ("an article with the old \u00a9 2026 Cubby footer", 'articles/x/index.html',
         article10.replace('&copy; RAS Inc.', '&copy; 2026 Cubby. All rights reserved.')),
        ('a top page whose site footer lost the line', 'index.html', '<p>Hi.</p>' + foot.replace('\n  <div class="copy">&copy; RAS Inc.</div>', '')),
        ('the copyright with the year put back', 'index.html', '<p>Hi.</p>' + foot.replace('&copy; RAS Inc.', '&copy; 2026 RAS Inc.')),
        ('the copyright footer hidden', 'articles/x/index.html', article10.replace('<footer class="copy">', '<footer class="copy" hidden>')),
        ('the copyright footer inside aria-hidden="true"', 'articles/x/index.html',
         article10.replace('<footer class="copy">&copy; RAS Inc.</footer>', '<div aria-hidden="true"><footer class="copy">&copy; RAS Inc.</footer></div>')),
        ('the line only in a footer that is not the last', 'articles/x/index.html', article10 + '<footer class="more">Links.</footer>'),
        ('the line in the page but in no footer', 'editorial/index.html', '<main><p>Hello. &copy; RAS Inc.</p></main>'),
        ('the line only in the source footer inside <main>, a related-articles footer after it', 'articles/x/index.html',
         article10.replace('\n<footer class="copy">&copy; RAS Inc.</footer>', '').replace('NHS.</footer>', 'NHS. &copy; RAS Inc.</footer>')
         + '<footer class="art-related">More.</footer>'),
        ('a page in NO_FOOTER that has a footer now', 'offline.html', '<p>You look offline.</p><footer>Links.</footer>'),
        # No space, and every other company ending NAMES_OPERATOR knows, one stage each (copy skeptic, 18 Dec 2026).
        ('"RAS LLC" in the pay page source, RUN_BY still shown', PAY_PAGE_SRC,
         pay10.replace("'<footer>", "'<p>Sold by RAS LLC.</p><footer>")),
        ('"RASInc." in the /app/ landing', APP_LANDING, landing + "var by = '<p>Cubby is run by RASInc.</p>';\n"),
    ] + [(f'"{v}"', 'about/index.html', f'<p>Cubby is made by {v} for families.</p>' + foot) for v in OPERATOR_VARIANTS]
    for name, path, text in reds10:
        red('rule 10: ' + name, rule(10, path, text))
    for f in ('terms/index.html', 'refund/index.html'):
        tree = {'.assetsignore': ignore + f.split('/')[0] + '\n', f: {'terms/index.html': terms10, 'refund/index.html': refund10}[f]}
        red(f'rule 10: {f} left out of the deploy', [m for r, m in judge(list(tree), tree.get)[0]
                                                    if r == 10 and m.startswith(f + ' must show')])
    tree = {'.assetsignore': ignore, 'terms/index.html': terms10}
    red('rule 10: a NO_FOOTER page that is not served', [m for r, m in judge(list(tree), tree.get)[0]
                                                         if r == 10 and m == 'offline.html is in NO_FOOTER but is not a served page'])
    for name, path, text in [
            ("today's terms (the governing-law placeholder stays)", 'terms/index.html', terms10),
            ("today's privacy policy (the address placeholder stays)", 'privacy/index.html', privacy10),
            ("today's refund policy", 'refund/index.html', refund10),
            ("today's article, the line in its own footer after <main>", 'articles/x/index.html', article10),
            ("a top page with the site footer", 'index.html', '<p>Hi.</p>' + foot),
            ("the line with a no-break space, as an entity", 'index.html', '<p>Hi.</p>' + foot.replace('&copy; RAS Inc.', '&copy;&nbsp;RAS Inc.')),
            ("the line written as the character itself", 'articles/x/index.html', article10.replace('&copy;', '\u00a9')),
            ("RAS Inc.'s, a possessive, and RAS Inc. ending a sentence", 'about/index.html',
             "<p>RAS Inc.'s team builds Cubby. Cubby is run by RAS Inc.</p>" + foot),
            ("words that only look like the name (bras, RAS income)", 'why/index.html', '<p>Nursing bras. RAS income rules.</p>' + foot),
            ("words that only look like a name with an ending (extras co-sleeping, bras company, Ras Al Khaimah, rascal)",
             'why/index.html', '<p>Extras, co-sleeping tips. Nursing bras, company included. Ras Al Khaimah families. A rascal.</p>' + foot),
            ("today's pay page source", PAY_PAGE_SRC, pay10),
            ("the /app/ landing, which names no operator", APP_LANDING, landing),
            ("a NO_FOOTER page with no footer", 'offline.html', '<p>You look offline.</p>'),
            ("llms.txt naming the operator", 'llms.txt', '- Operator: RAS Inc.\n')]:
        green('rule 10: ' + name, rule(10, path, text))

    print('self-test: ' + ('FAIL\n  ' + '\n  '.join(fails) if fails else
                           'every staged false claim went red, and the true wording next to it passed'))
    return 1 if fails else 0


def main():
    if '--self-test' in sys.argv:
        return self_test()
    if '--needs' in sys.argv:  # what mkt-contrast reads again in Chrome, by URL path: rule 6's lines, then rule 8's
        print(json.dumps({'question': PRO_QUESTION, 'lines': {'tax': TAX_LINE, 'medicine': MEDICINE_LINE, 'copyright': COPYRIGHT},
                          'unbuilt': list(UNBUILT),
                          'pages': {'/' + f[:-len('index.html')]: [
                              [where, line] for where, line in NEEDS.get(f, []) + MED_NEEDS.get(f, []) if where in ('page', 'answer')]
                              for f in list(NEEDS) + [f for f in MED_NEEDS if f not in NEEDS]}}))
        return 0
    files = [f for f in subprocess.run(['git', 'ls-files'], capture_output=True, text=True, check=True).stdout.split('\n') if f]
    read = lambda f: open(f, encoding='utf-8', errors='ignore').read() if os.path.isfile(f) else None
    found, n = judge(files, read)
    print('\n'.join(m for _, m in found) if found else
          f'claims: clean across {n["served"] + len(DOCS)} files; prices on {len(PRICE_PAGES)} pages are in the catalog; '
          f'{len(PROMISES)} files make the promise, all listed (PAY_PAGE {"on" if n["pay_on"] else "off"}); '
          f'trial and currency words hold on {len(BILLING_PAGES)} pages; '
          f'tax is said only in the founder\'s two lines in every sentence of {n["taxed"]} served pages (each one outside '
          f'articles/, and each article that quotes the price), and TAX_LINE only whole in all {n["served"]}; the lines '
          f'a page must show are in its markup (mkt-contrast reads them in Chrome); in {n["pro"]} files outside articles/ '
          f'each of the {len(UNBUILT)} extras not built yet has its own "coming soon", MEDICINE_LINE is on /pricing/ and '
          f'/faq/, every promise of tastes names a keepsake treat and no more, and the operator is named only "{OPERATOR}"; '
          f'no "[Legal entity" placeholder is left, and {n["pages"] - len(NO_FOOTER)} of {n["pages"]} pages show '
          f'"{COPYRIGHT}" in their last footer (the other {len(NO_FOOTER)} are NO_FOOTER\'s)')
    return 1 if found else 0


if __name__ == '__main__':
    sys.exit(main())
