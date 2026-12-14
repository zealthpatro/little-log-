#!/usr/bin/env python3
"""The long-press menu's nappy icon (founder, 14 Dec 2026): the app's OWN nappy glyph as a template image.

    python3 tools/gen_widget_nappy.py <catalog.xcassets>

Writes <catalog>/CubbyNappy.imageset (a vector template, 35x35 pt as iOS asks of a quick action icon) from I.diaper in
app/index.html, so the menu and the app cannot draw two different nappies. tools/cap_ios_configure.rb runs it on the
App target's asset catalog (and the hostless tests'); the menu item is UIApplicationShortcutIcon(templateImageName:
"CubbyNappy"), and tools/ios_widget_check.sh reads the built App.app for it.
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CANVAS = 35.0     # pt
GLYPH_W = 22.0    # pt, the drawn width: beside the SF Symbols of the other rows
STROKE = '1.6'    # units; the app draws it at 2, which reads heavier than the symbols beside it


def glyph():
    with open(os.path.join(ROOT, 'app', 'index.html'), encoding='utf-8') as f:
        html = f.read()
    m = re.search(r"\n\s*diaper:'<svg viewBox=\"0 0 24 24\"([^>]*)>(.*?)</svg>'", html)
    if not m:
        sys.exit('gen_widget_nappy: no I.diaper svg in app/index.html')
    attrs = m.group(1).replace('currentColor', '#000000').replace('stroke-width="2"', 'stroke-width="%s"' % STROKE)
    return attrs, m.group(2)


def svg():
    attrs, body = glyph()
    # I.diaper is 20 units wide with its stroke (x 2..22) and centred on (12, 12.5).
    box = CANVAS * 20.0 / GLYPH_W
    return ('<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="%.3f %.3f %.3f %.3f"%s>%s</svg>\n'
            % (CANVAS, CANVAS, 12 - box / 2, 12.5 - box / 2, box, box, attrs, body))


def main():
    if len(sys.argv) != 2 or not sys.argv[1].rstrip('/').endswith('.xcassets'):
        sys.exit(__doc__)
    out = os.path.join(sys.argv[1], 'CubbyNappy.imageset')
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, 'nappy.svg'), 'w', encoding='utf-8') as f:
        f.write(svg())
    contents = {'images': [{'filename': 'nappy.svg', 'idiom': 'universal'}], 'info': {'author': 'xcode', 'version': 1},
                'properties': {'preserves-vector-representation': True, 'template-rendering-intent': 'template'}}
    with open(os.path.join(out, 'Contents.json'), 'w', encoding='utf-8') as f:
        json.dump(contents, f, indent=2)
        f.write('\n')
    print('wrote ' + out)


if __name__ == '__main__':
    main()
