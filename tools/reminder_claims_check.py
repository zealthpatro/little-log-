#!/usr/bin/env python3
"""No deployed page may promise a vaccine reminder. Cubby sends none.

Push carries medicine doses only: syncReminderIndex() in app/index.html queues nothing but medicines, and
worker.js sends only what the phone queued. Found 27 Nov 2026: more than twenty pages promised "gentle
reminders, so you never miss a dose". What Cubby does do: work out due dates from the birthday, and put
the visits still ahead into the parent's own phone calendar.

A sentence is judged when it speaks of a reminder AND its paragraph, meta tag or structured-data string
speaks of vaccines, or the page itself is a vaccine page. It passes only for a stated reason (ALLOW).
Visible text, meta content and structured data are all judged, because a search result shows the last two.
So is the web manifest, whose description a phone shows when someone installs the app.

  python3 tools/reminder_claims_check.py              judge this checkout
  python3 tools/reminder_claims_check.py --root=DIR   judge another tree
  python3 tools/reminder_claims_check.py --self-test  plant each kind of promise and require red
"""
import fnmatch
import html
import json
import os
import re
import shutil
import sys
import tempfile

REM = re.compile(r'remind\w*|never (?:miss|forget)\w*|\balerts?\b|notif\w*|\bnudges?\b|erinner\w*|benachrichtig\w*|verpass\w*|vergessen', re.I)
VAX = re.compile(r'vaccin\w*|\bjabs?\b|immunis\w*|immuniz\w*|\bshots?\b|impf\w*|\bSTIKO\b|\bMMRV?\b', re.I)
VAXPAGE = re.compile(r'^(vaccination-schedule/|de/impfkalender/)|^articles/[^/]*(vaccin|immunis|immuniz|impf|stiko|\bjab)[^/]*/')

# Why a judged sentence may stand. Each is a reason, not a file: a new promise next to one still fails.
ALLOW = [
    ('a question, which claims nothing', r'\?\s*$'),
    ('says Cubby does not send it', r"\b(does not|doesn't|do not|we never|never) (send|push)s?\b[^.]{0,40}\breminders?\b|\bno vaccine reminders\b"),
    ("the parent's own phone calendar does the reminding", r"\b(your|their|your own) (own )?phone(?:'s)? calendar\b|\byour own calendar\b|\bKalender Ihres Handys\b"),
    ('the title of an advice article', r'how to never miss a (baby )?vaccine|^(more reading: )?never miss a vaccine\b'),
    ('general advice about a calendar of your own', r'put in a calendar, set a reminder for'),
    ("about a clinic's or country's own system, not Cubby", r'forgotten appointment reminder|WeChat notification'),
    ('advice to the reader about any app', r'whether anything will remind you'),
    ('a list of the FAQ topics', r'photos, reminders and pricing'),
]

# Medicine, feeding and pumping reminders exist. That excuses a sentence about them and nothing more:
# one that also names a vaccine is judged like any other, or "reminders for vaccines and medicines"
# would pass.
REAL_REMINDER = re.compile(r'\bmedicine\b|\bvitamin D\b|\bsupplement\b|\bfeed(?:ing)?(?: and pumping)? reminders\b|\bpumping reminders\b', re.I)


def allowed(sentence):
    if any(re.search(p, sentence, re.I) for _, p in ALLOW):
        return True
    return bool(REAL_REMINDER.search(sentence)) and not VAX.search(sentence)

# The German schedule page keeps its old lines until someone who reads German has read the new ones. The
# entry must still need its exemption: once the page is fixed, this gate goes red until it is deleted.
EXEMPT_UNTIL_GERMAN_READ = [
    'de/impfkalender/index.html',
]


def deployed(root):
    """Every .html file, web manifest and llms.txt the deploy would upload (.assetsignore names what it leaves out)."""
    try:
        rules = [l.strip() for l in open(os.path.join(root, '.assetsignore'), encoding='utf-8') if l.strip() and not l.startswith('#')]
    except FileNotFoundError:
        rules = []
    out = []
    for dp, dn, fn in os.walk(root):
        dn[:] = [d for d in dn if d not in ('node_modules', '.git')]
        for f in fn:
            rel = os.path.relpath(os.path.join(dp, f), root).replace(os.sep, '/')
            if not (rel.endswith(('.html', '.webmanifest')) or rel == 'llms.txt'):
                continue
            parts = rel.split('/')
            skip = False
            for r in rules:
                bare = r.strip('/')
                if (r.startswith('*') and fnmatch.fnmatch(parts[-1], r)) or parts[0] == bare or rel == bare \
                        or rel.startswith(bare + '/') or bare in parts[:-1]:
                    skip = True
                    break
            if not skip:
                out.append(rel)
    return sorted(out)


def segments(source):
    """The strings a reader or a search engine is shown, one paragraph, tag or value at a time."""
    for m in re.finditer(r'(?s)<script type="application/ld\+json">(.*?)</script>', source):
        try:
            stack = [json.loads(m.group(1))]
        except ValueError:
            continue
        while stack:
            node = stack.pop()
            if isinstance(node, dict):
                if node.get('@type') == 'Question' and isinstance(node.get('acceptedAnswer'), dict):
                    # "Yes, with reminders" names no vaccine. Its question does, so they are read together.
                    yield '%s %s' % (node.get('name', ''), node['acceptedAnswer'].get('text', ''))
                stack.extend(v for k, v in node.items() if k != 'keywords')   # search terms claim nothing
            elif isinstance(node, list):
                stack.extend(node)
            elif isinstance(node, str):
                yield node
    for m in re.finditer(r'<meta\s[^>]*>', source):
        tag = m.group(0)
        content = re.search(r'content="([^"]*)"', tag)
        if content and 'name="keywords"' not in tag:
            yield html.unescape(content.group(1))
    body = re.sub(r'(?s)<(script|style)\b.*?</\1>', ' ', source)
    body = re.sub(r'(?i)</(p|li|h[1-6]|td|th|dt|dd|div|summary|button)>|<br\s*/?>', '\n', body)
    question = ''
    for line in html.unescape(re.sub(r'<[^>]+>', ' ', body)).split('\n'):
        line = line.strip()
        if not line:
            continue
        yield line
        if question:
            yield question + ' ' + line      # the answer under a question, read with it
        question = line if line.endswith('?') else ''


def promises(root, rel):
    source = open(os.path.join(root, rel), encoding='utf-8', errors='ignore').read()
    found = []
    for seg in segments(source):
        seg = re.sub(r'\s+', ' ', seg).strip()
        if not REM.search(seg) or not (VAXPAGE.search(rel) or VAX.search(seg)):
            continue
        for sentence in re.split(r'(?<=[.!?])\s+(?=[A-ZÄÖÜ"“(])', seg):
            if REM.search(sentence) and not allowed(sentence) and sentence not in found:
                found.append(sentence)
    return found


def judge(root, exempt=EXEMPT_UNTIL_GERMAN_READ):
    fails = []
    pages = deployed(root)
    for rel in pages:
        found = promises(root, rel)
        if rel in exempt:
            if not found:
                fails.append('%s: its exemption is stale, delete it from EXEMPT_UNTIL_GERMAN_READ' % rel)
            continue
        fails.extend('%s: %s' % (rel, s[:200]) for s in found)
    return pages, fails


def self_test():
    page = '<!doctype html><html><head>%s</head><body>%s</body></html>'
    planted = {
        'a visible promise': ('vaccination-schedule/xx/index.html', page % ('', '<p>Cubby keeps the schedule with gentle reminders, so you never miss a dose.</p>')),
        'a meta tag that splits vaccine and reminder over two sentences': ('a/index.html', page % ('<meta property="og:description" content="Every shot recommended for babies. Track it in Cubby with reminders.">', '')),
        'German': ('de/impfkalender/index.html', page % ('', '<p>Cubby behält den Impfplan mit sanften Erinnerungen, damit keine Impfung vergessen wird.</p>')),
        'structured data only': ('b/index.html', page % ('<script type="application/ld+json">{"@type":"Answer","text":"Log each vaccine and receive reminders before upcoming appointments."}</script>', '')),
        'the llms.txt summary': ('llms.txt', '> Follow your vaccine schedule with gentle reminders.\n'),
        'a yes to the reminder question': ('faq/index.html', page % ('', '<dt>Does it remind me when a vaccine is due?</dt><dd>Yes, with due dates and reminders in the app.</dd>')),
        'a promise beside an honest sentence': ('c/index.html', page % ('', "<p>Add vaccine visits to your phone's calendar. We also send vaccine reminders.</p>")),
        'a vaccine promise in a sentence that also says medicine': ('d/index.html', page % ('', '<p>Get gentle reminders for vaccines and medicine doses.</p>')),
        'a jab promise in a sentence that also says vitamin D': ('e/index.html', page % ('', '<p>Cubby sends reminders for every jab and for vitamin D drops.</p>')),
        'a vaccine promise in a sentence that also says supplement': ('f/index.html', page % ('', '<p>Never miss an immunisation or a supplement, with Cubby reminders.</p>')),
        "the app's install description": ('app/manifest.webmanifest', '{"name": "Cubby", "description": "Follow your country\'s vaccine schedule with gentle reminders."}'),
        'a vaccine promise beside the feed reminders that do exist': ('g/index.html', page % ('', '<p>Choose feed and vaccine reminders, and never miss a jab.</p>')),
        'a vague push promise in a paragraph about vaccines': ('h/index.html', page % ('', '<p>Your vaccine dates show in the app. Gentle push reminders can nudge you with the app closed.</p>')),
    }
    honest = page % ('', "<p>Cubby does not send vaccine reminders.</p><p>Add vaccine visits to your phone's calendar, so your phone can remind you.</p>"
                         '<p>Vaccines show in the app. You can also choose feed and pumping reminders, each off until you turn it on.</p><h3>Does Cubby have vaccine reminders?</h3>')
    bad = 0

    def check(name, cond, extra=None):
        nonlocal bad
        print('  %s %s' % ('ok  ' if cond else 'FAIL', name) + ('' if cond or extra is None else '  %r' % (extra,)))
        bad += 0 if cond else 1

    for name, (rel, content) in planted.items():
        tmp = tempfile.mkdtemp(prefix='reminder-claims-')
        os.makedirs(os.path.dirname(os.path.join(tmp, rel)), exist_ok=True)
        open(os.path.join(tmp, rel), 'w', encoding='utf-8').write(content)
        _, fails = judge(tmp, exempt=[])
        check('red on ' + name, len(fails) >= 1, fails)
        shutil.rmtree(tmp)
    tmp = tempfile.mkdtemp(prefix='reminder-claims-')
    open(os.path.join(tmp, 'index.html'), 'w', encoding='utf-8').write(honest)
    _, fails = judge(tmp, exempt=[])
    check('green on honest wording', fails == [], fails)
    _, fails = judge(tmp, exempt=['index.html'])
    check('red on an exemption that is no longer needed', len(fails) == 1 and 'stale' in fails[0], fails)
    shutil.rmtree(tmp)
    return bad


if __name__ == '__main__':
    if '--self-test' in sys.argv:
        failed = self_test()
        print('self-test: %d failure(s)' % failed)
        if failed:
            sys.exit(1)
    root = next((a[7:] for a in sys.argv if a.startswith('--root=')), os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
    pages, fails = judge(os.path.abspath(root))
    for f in fails:
        print('  FAIL ' + f)
    print('reminder-claims: %d deployed pages, %d promise(s), %d page(s) held until the German lines are read' % (len(pages), len(fails), len(EXEMPT_UNTIL_GERMAN_READ)))
    sys.exit(1 if fails else 0)
