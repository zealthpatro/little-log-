#!/usr/bin/env python3
"""The operator's line, "© RAS Inc.", in the footer of every served page (the CEO's footer, 18 Dec 2026, no year).

  python3 tools/site_footer.py            stamp every served page that lacks it, and say which
  python3 tools/site_footer.py --dry-run  say which pages it would stamp, and write nothing

claims_truth_check.py rule 10 is the gate: it wants COPYRIGHT shown in each served page's last <footer>, but the pages in
its NO_FOOTER, and this writes exactly that, so the two read one COPYRIGHT and one list of what is served. Re-running it
changes nothing. Per page, the first that fits:
  1. an old "© 2026 Cubby." line (four articles carry one, some with "All rights reserved.") becomes COPYRIGHT, in place;
  2. a page with the site footer (<footer class="foot">: the hand-written top pages) gains <div class="copy"> at its end;
  3. any other page (the article library, the vaccine schedules, the editorial page) gains <footer class="copy"> right
     after its </main>, outside the words tools/clinical_lock_check.js hashes, or before </body> when it has no <main>.
The line is styled in two places: footer.copy (3) in vax.css, and the site footer's .foot .copy (2) in site.css. A page
that loads neither shows it unstyled, as 404.html showed its whole footer before this. tools/gen_category_hub.py and
tools/gen_vax_country.py write the same footer, so a page they rebuild keeps it.
"""
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
sys.dont_write_bytecode = True  # no tools/__pycache__ left behind in the tree
import claims_truth_check as claims  # noqa: E402  COPYRIGHT, NO_FOOTER, served_files and the rule itself

LINE = '&copy; RAS Inc.'  # COPYRIGHT, as markup
OLD = re.compile(r'&copy;\s*2026\s+Cubby\.(?:\s+All rights reserved\.)?')
FOOT_END = re.compile(r'(<footer class="foot">.*?)(\n?</footer>)', re.S)


def stamp(raw):
    """raw with COPYRIGHT in its last footer, or raw unchanged when it already has it."""
    if not claims.footer_problems('page.html', raw):
        return raw
    if OLD.search(raw):
        return OLD.sub(LINE, raw)
    if FOOT_END.search(raw):
        return FOOT_END.sub(lambda m: m.group(1) + '\n  <div class="copy">' + LINE + '</div>' + m.group(2), raw, count=1)
    at = raw.rfind('</main>')
    if at >= 0:
        at += len('</main>')
        return raw[:at] + '\n<footer class="copy">' + LINE + '</footer>' + raw[at:]
    at = raw.lower().rfind('</body>')
    return raw[:at] + '<footer class="copy">' + LINE + '</footer>\n' + raw[at:]


def main():
    os.chdir(ROOT)
    dry = '--dry-run' in sys.argv
    files = [f for f in subprocess.run(['git', 'ls-files'], capture_output=True, text=True, check=True).stdout.split('\n') if f]
    pages = [f for f in claims.served_files(files, open('.assetsignore', encoding='utf-8').read())
             if f.endswith('.html') and f not in claims.NO_FOOTER]
    done, left = [], []
    for f in pages:
        raw = open(f, encoding='utf-8').read()
        new = stamp(raw)
        if new == raw:
            continue
        if claims.footer_problems(f, new):
            left.append(f)
            continue
        done.append(f)
        if not dry:
            with open(f, 'w', encoding='utf-8') as out:
                out.write(new)
    print(f'{"would stamp" if dry else "stamped"} {len(done)} of {len(pages)} served pages with "{claims.COPYRIGHT}"'
          + (': ' + ', '.join(done[:8]) + (' ...' if len(done) > 8 else '') if done else ''))
    for f in left:
        print(f'  NOT STAMPED {f}: the line would not end up in its last footer; place it by hand')
    return 1 if left else 0


if __name__ == '__main__':
    sys.exit(main())
