#!/usr/bin/env python3
"""Four claims the app does not keep must not come back: sharing "item by item" (it is grouped),
"170 countries" of schedules (11 national vaccine schedules plus a WHO-based fallback), export
"any time" for everyone (guardians only), and a caregiver who "sees the day" only (19 Dec 2026: a
caregiver reads earlier shared entries and circle photos; no day-only role exists yet; the homepage
promised one).  --self-test proves each rule can go red."""
import re, subprocess, sys

DOCS = ('LAUNCH-PRIVACY-WEDGE.md', 'INSTAGRAM-PLAYBOOK.md', 'docs/plans/2026-08-04-app-store-listing.md')
SKIP = ('test/', 'tools/', 'design/', 'mockups/')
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


def self_test():
    bad = {'item-by-item sharing': 'shared item by item.', '170-country schedules': 'vaccines for 170 countries.',
           'day-only caregiver': 'You add the nanny, and she sees the day, and nothing else.',
           'export promised to everyone': 'You can export your data at any time.'}
    fails = [k for k, v in bad.items() if not any(k in p for p in problems('x.html', v))]
    if problems('x.html', 'Parents can export the family record anytime.'):
        fails.append('a qualified sentence was flagged')
    if problems('x.html', 'Open today only if you like, or see yesterday only started when she was born.'):
        fails.append('"today only" was read as a day-only promise')
    print('self-test: ' + ('FAIL ' + ', '.join(fails) if fails else 'all 4 rules go red, the true wording passes'))
    return 1 if fails else 0


def main():
    if '--self-test' in sys.argv:
        return self_test()
    files = subprocess.run(['git', 'ls-files'], capture_output=True, text=True, check=True).stdout.split('\n')
    served = [f for f in files if f.endswith(('.html', '.txt', '.webmanifest')) and not f.startswith(SKIP)]
    found = []
    for f in served + list(DOCS):
        found += problems(f, open(f, encoding='utf-8', errors='ignore').read())
    print('\n'.join(found) if found else f'claims: clean across {len(served) + len(DOCS)} files')
    return 1 if found else 0


if __name__ == '__main__':
    sys.exit(main())
