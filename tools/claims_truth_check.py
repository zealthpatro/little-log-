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

  python3 tools/claims_truth_check.py              judge this checkout
  python3 tools/claims_truth_check.py --self-test  stage each kind of false claim and require red,
                                                   and the true wording next to it green
"""
import html
import os
import re
import subprocess
import sys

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


def price_problems(path, text):
    out = []
    text = html.unescape(text)
    for why, phrase in NOT_PRICES.get(path, []):
        if phrase not in text:
            out.append(f'{path} NOT_PRICES entry "{phrase}" ({why}) matches nothing: delete it')
        text = text.replace(phrase, ' ' * len(phrase))
    for n, line in enumerate(text.split('\n'), 1):
        for m in MONEY.finditer(line):
            if m.group(1):
                cur, num = SYMBOLS[m.group(1)], m.group(2)
            elif m.group(3):
                cur, num = m.group(3), m.group(4)
            else:
                cur, num = m.group(6), m.group(5)
            amount = float(num.replace(',', ''))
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


def sentences(raw):
    """What a file says, one sentence at a time. A block, an attribute value and a JSON string each end
    one, and so do . ! ? ; and the "·" between a price and its terms. Headings name a topic and are left out."""
    t = re.sub(r'\s+', ' ', uncommented(raw))  # a line wrap in the source ends nothing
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
          'local currency if it\'s supported, or US dollars if not, plus any sales tax or VAT.</p>'))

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
    found += [f'{f} is in PROMISES but is not a served file' for f in PROMISES if f not in served]
    print('\n'.join(found) if found else
          f'claims: clean across {len(served) + len(DOCS)} files; prices on {len(PRICE_PAGES)} pages are in the catalog; '
          f'{len(PROMISES)} files make the promise, all listed (PAY_PAGE {"on" if pay_on else "off"}); '
          f'trial and currency words hold on {len(BILLING_PAGES)} pages')
    return 1 if found else 0


if __name__ == '__main__':
    sys.exit(main())
