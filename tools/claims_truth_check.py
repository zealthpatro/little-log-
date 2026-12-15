#!/usr/bin/env python3
"""Claims the site and the app make must stay true.

1. Three claims the app does not keep must not come back: sharing "item by item" (it is grouped),
   "170 countries" of schedules (11 national vaccine schedules plus a WHO-based fallback), and export
   "any time" for everyone (guardians only).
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
6. Tax words (the founder's two lines, 15 Dec 2026). On TAX_PAGES, and on any other served file that
   quotes a catalog price (an article, llms.txt, the app), every sentence that names a tax (tax, VAT,
   GST, sales tax), headings, meta and structured data included, is one of the sentences of
   PRICING_LINE or TAX_LINE, word for word, or is listed in NOT_TAX_LINES with its reason. On every
   other served file the same holds for each sentence that names a tax beside Pro, checkout, Paddle, a
   subscription, a plan or a price (a page about Child Benefit's tax is not about Pro). TAX_LINE's
   sentences come only inside the whole line, never half of it, in any served file. What a page must
   carry counts only where a reader sees it (shown(): no <head> or <title>, script, style, template or
   noscript, no hidden or aria-hidden element, no attribute value): /pricing/ shows both lines, /faq/
   shows TAX_LINE in its answer to PRO_QUESTION and says it in that question's structured-data answer,
   and every other page in BILLING_PAGES shows one of the two.

  python3 tools/claims_truth_check.py              judge this checkout
  python3 tools/claims_truth_check.py --self-test  stage each kind of false claim and require red,
                                                   and the true wording next to it green
"""
import html
import json
import os
import re
import subprocess
import sys
from html.parser import HTMLParser

DOCS = ('LAUNCH-PRIVACY-WEDGE.md', 'INSTAGRAM-PLAYBOOK.md', 'docs/plans/2026-08-04-app-store-listing.md')
SKIP = ('test/', 'tools/', 'design/', 'mockups/')
ALWAYS = {'item-by-item sharing': r'item[ -]by[ -]item|part by part',
          '170-country schedules': r'\b170[ -]countr'}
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
LABELS = re.compile(r'\b(?:content|alt|title|aria-label)\s*=\s*"([^"]*)"', re.I)


def uncommented(raw):
    """raw without its HTML comments, or the /* */ comments in its <script> and <style> bodies. A "/*" in
    markup (accept="image/*") is text, so the copy after it is still read."""
    t = re.sub(r'<!--.*?-->', ' ', raw, flags=re.S)
    return re.sub(r'(<(script|style)\b[^>]*>)(.*?)(</\2\s*>)',
                  lambda m: m.group(1) + CODE_COMMENT.sub(' ', m.group(3)) + m.group(4), t, flags=re.S | re.I)


def said(raw):
    """What a file says: its text, its meta, alt and title attributes, and its structured data. Comments
    and markup are dropped, entities are decoded and whitespace is one space."""
    t = re.sub(r'<[^>]*>', lambda m: ' ' + ' '.join(LABELS.findall(m.group(0))) + ' ', uncommented(raw))
    return re.sub(r'\s+', ' ', html.unescape(t))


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


def sentences(raw, headings=False):
    """What a file says, one sentence at a time. A block, an attribute value and a JSON string each end
    one, and so do . ! ? ; and the "·" between a price and its terms. Headings name a topic, so they are
    left out, unless headings=True: then each heading is a sentence of its own."""
    t = re.sub(r'\s+', ' ', uncommented(raw))  # a line wrap in the source ends nothing
    if headings:
        t = re.sub(r'</?h[1-6]\b[^>]*>', '\n', t, flags=re.I)
    else:
        t = re.sub(r'<h[1-6]\b[^>]*>.*?</h[1-6]\s*>', '\n', t, flags=re.I)
    t = BLOCKS.sub('\n', t)
    t = re.sub(r'<[^>]*>', lambda m: ''.join('\n' + v + '\n' for v in LABELS.findall(m.group(0))) or ' ', t)
    return [x.strip() for x in re.split(r'(?<=[.!?;])\s+|[\n"\u00b7]', html.unescape(t)) if x.strip()]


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
# A sentence about buying Pro. On a served file that quotes no price, a sentence that names a tax is held to the two
# lines only when it also says one of these: "Child Benefit is not taxable" is about the family's money, not Pro's.
# "Pro" is matched as the name it is ("pro rata" is not it); the rest in any case.
ABOUT_PRO = re.compile(r'\b(?:Pro|PRO)\b|(?i:\b(?:checkout|paddle|subscri(?:be|bed|bers?|ptions?)|plans?|'
                       r'pric(?:e|es|ed|ing))\b)')
# The FAQ question whose answer states the Pro price, in the page and in the structured data alike.
PRO_QUESTION = 'Is Cubby free, and what does Pro add?'
# What a page must show, and where: 'page' is all a reader sees (shown), 'answer' the shown answer to PRO_QUESTION,
# 'structured data answer' that question's answer in the JSON-LD. Every other page in BILLING_PAGES shows one line or
# the other.
NEEDS = {'pricing/index.html': [('page', PRICING_LINE), ('page', TAX_LINE)],
         'faq/index.html': [('answer', TAX_LINE), ('structured data answer', TAX_LINE)]}
# Read whatever they say: the price pages, and privacy, which says what Paddle takes the payment for.
TAX_PAGES = BILLING_PAGES + ('privacy/index.html',)
# A sentence that names a tax but states no price, whole and word for word, with its reason. An entry that no
# sentence matches is red, so this list cannot quietly outlive its text.
NOT_TAX_LINES = {
    'privacy/index.html': [('how long billing records are kept',
                            "We keep Paddle's ids and the subscription's status for 12 months, for refund and tax "
                            "questions, then delete them.")],
    'terms/index.html': [('who works out the tax: Paddle, the merchant of record',
                          "Paddle takes the payment, works out the tax and sends your receipt, so your purchase is "
                          "also subject to Paddle's own terms.")],
}
LD = re.compile(r'<script\b[^>]*application/ld\+json[^>]*>(.*?)</script\s*>', re.S | re.I)


# ---- what a reader sees -------------------------------------------------------------------------------------------
# Required words count only here. Words that must NOT be said are read everywhere (said() and sentences(): meta, title,
# JSON-LD, headings and hidden text too), because a hidden sentence that contradicts the lines is still said.
UNSEEN = {'head', 'title', 'script', 'style', 'template', 'noscript'}
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'}


class _Shown(HTMLParser):
    """Text a reader sees: no <head> or <title>, no script, style, template or noscript, no element with the hidden
    attribute or aria-hidden="true" (with all inside it), and no attribute value. Records each shown <dt> and <dd>."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.skip, self.foreign, self.open, self.pairs = [], None, 0, [], []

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

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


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
                        out.append((x.get('name'), re.sub(r'\s+', ' ', html.unescape(a['text'])).strip()))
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
    """Rule 6 reads TAX_PAGES, and any other served file that quotes a catalog price anywhere in it."""
    return path in TAX_PAGES or any(states_price(x) for x in sentences(raw, headings=True))


def tax_problems(path, raw):
    """Rule 6 on any served file. In scope (tax_in_scope) every sentence naming a tax is read; elsewhere each one that
    also says ABOUT_PRO. The half check reads every file; what a page must show is read from what a reader sees."""
    whole = tax_in_scope(path, raw)
    out, said_ = [], sentences(raw, headings=True)
    exempt = {line: why for why, line in NOT_TAX_LINES.get(path, [])}
    for line, why in exempt.items():
        if line not in said_:
            out.append(f'{path} NOT_TAX_LINES entry ({why}) matches no sentence: "{line[:70]}..."')
    for x in said_:
        if TAX.search(x) and (whole or ABOUT_PRO.search(x)) and x not in APPROVED and x not in exempt:
            out.append(f'{path} names a tax in words other than the founder\'s two lines'
                       f'{"" if whole else " (about Pro, on a page that quotes no price)"}: "{x[:140]}"')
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
            at = {'page': 'shown page', 'answer': f'shown answer to "{PRO_QUESTION}"',
                  'structured data answer': f'structured-data answer to "{PRO_QUESTION}"'}[where]
            out.append(f'{path} does not carry {name} in its {at}: "{line[:60]}..."')
    page = has['page'][0]
    if path in BILLING_PAGES and path not in NEEDS and PRICING_LINE not in page and TAX_LINE not in page:
        out.append(f'{path} quotes the Pro price but shows neither PRICING_LINE nor TAX_LINE')
    return out


# ---- self-test and main ----------------------------------------------------------------------------

def self_test():
    fails = []

    def red(name, got):
        if not got:
            fails.append(name + ' stayed green')

    def green(name, got):
        if got:
            fails.append(name + ' went red: ' + '; '.join(got))

    # 1. the three claims the app does not keep
    bad = {'item-by-item sharing': 'shared item by item.', '170-country schedules': 'vaccines for 170 countries.',
           'export promised to everyone': 'You can export your data at any time.'}
    for k, v in bad.items():
        red(k, [p for p in problems('x.html', v) if k in p])
    green('a qualified export sentence', problems('x.html', 'Parents can export the family record anytime.'))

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

    # 6. tax words. Today's pages, each line wrapped across source lines as a page may wrap it.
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
            # A page that quotes no price, saying a tax about Pro: read sentence by sentence.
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
            ('a page with no price saying half of TAX_LINE', 'features/index.html', '<p>' + TAX_HALVES[0] + '</p>')]:
        red(name, tax_problems(path, text))
    green("today's /pricing/", tax_problems('pricing/index.html', pricing))
    green("today's /faq/", tax_problems('faq/index.html', faq))
    green("terms' tax line and Paddle's merchant-of-record sentence", tax_problems('terms/index.html', terms))
    green("privacy's records sentence", tax_problems('privacy/index.html',
          '<p>Paddle takes the payment.</p><p>We keep Paddle\'s ids and the subscription\'s status for 12 months, for refund '
          'and tax\n  questions, then delete them.</p>'))
    green('an article on tax credits that quotes no Cubby price', tax_problems('articles/x/index.html',
          '<h2>Is Child Benefit taxed?</h2><p>Child Benefit is not taxable. Huckleberry is $9.99 a month.</p>'))
    green('a tax article that also names a plan, a price and Pro, each in a sentence of its own', tax_problems(
          'articles/x/index.html', '<meta name="description" content="Child Benefit and tax: what to claim.">'
          '<p>Child Benefit is not taxable. Statutory pay is taxed pro rata. Plan your claim early. Childcare prices vary. '
          'Cubby Pro can remind you.</p>'))
    green('a page with no price saying the whole TAX_LINE', tax_problems('features/index.html', '<p>' + TAX_LINE + '</p>'))
    green("today's /pricing/ beside hidden and self-closed elements", tax_problems('pricing/index.html',
          '<head><title>Pricing</title></head><svg aria-hidden="true"/><span aria-hidden="true">*</span>'
          '<div hidden><div>Nothing here.</div></div>' + pricing))

    print('self-test: ' + ('FAIL\n  ' + '\n  '.join(fails) if fails else
                           'every staged false claim went red, and the true wording next to it passed'))
    return 1 if fails else 0


def main():
    if '--self-test' in sys.argv:
        return self_test()
    files = subprocess.run(['git', 'ls-files'], capture_output=True, text=True, check=True).stdout.split('\n')
    served = [f for f in files if f.endswith(('.html', '.txt', '.webmanifest')) and not f.startswith(SKIP)]
    read = lambda f: open(f, encoding='utf-8', errors='ignore').read()
    pay_on, found = pay_switch({f: read(f) for f in files if WRANGLER.search(f) and os.path.exists(f)})
    for f in served + list(DOCS):
        found += problems(f, read(f))
    for f in PRICE_PAGES:
        found += price_problems(f, read(f))
    for f in served:
        found += promise_problems(f, read(f), PROMISES, pay_on)
    for f in BILLING_PAGES:
        found += billing_problems(f, read(f))
    taxed = [f for f in served if tax_in_scope(f, read(f))]
    for f in served:
        found += tax_problems(f, read(f))
    found += [f'{f} is in PROMISES but is not a served file' for f in PROMISES if f not in served]
    print('\n'.join(found) if found else
          f'claims: clean across {len(served) + len(DOCS)} files; prices on {len(PRICE_PAGES)} pages are in the catalog; '
          f'{len(PROMISES)} files make the promise, all listed (PAY_PAGE {"on" if pay_on else "off"}); '
          f'trial and currency words hold on {len(BILLING_PAGES)} pages; '
          f'tax is said only in the founder\'s two lines on {len(taxed)} files ({len(TAX_PAGES)} price and privacy pages, '
          f'{len(taxed) - len(TAX_PAGES)} more that quote the price), and beside Pro, checkout or a price on the other '
          f'{len(served) - len(taxed)}; the lines a page must show are shown')
    return 1 if found else 0


if __name__ == '__main__':
    sys.exit(main())
