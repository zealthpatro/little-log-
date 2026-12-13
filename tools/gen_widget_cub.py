#!/usr/bin/env python3
"""The widget's cub: the SAME painted teddy the app icon is (icons/icon-master-1024.png), cut from its watercolour
wash by tools/gen_brand_icons.analyse (the one cut every other generator uses), cropped to the face and written as a
transparent PNG in an asset catalog the CubbyWidget target bundles. Nothing is drawn: one brand cub, no emoji bear.

  /usr/bin/python3 tools/gen_widget_cub.py             write native-ios/CubbyWidget/Assets.xcassets/CubbyCub.imageset
  /usr/bin/python3 tools/gen_widget_cub.py --check     exit 1 when the committed PNG is not what the master makes

The widget draws it at most about 92pt wide (about 276px at 3x); the file is 360px on its long side so a 3x screen is sharp.
"""
import io
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gen_brand_icons as brand  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SET = os.path.join('native-ios', 'CubbyWidget', 'Assets.xcassets', 'CubbyCub.imageset')
LONG_SIDE = 360


def files():
    sprite = brand.analyse(brand.load_master())['sprite']
    box = sprite.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox()
    face = sprite.crop(box)
    w, h = face.size
    k = LONG_SIDE / float(max(w, h))
    face = face.resize((max(1, round(w * k)), max(1, round(h * k))), brand.Image.LANCZOS)
    buf = io.BytesIO()
    face.save(buf, 'PNG', optimize=True)
    contents = {'images': [{'idiom': 'universal', 'filename': 'cub.png'}], 'info': {'author': 'xcode', 'version': 1}}
    return {
        os.path.join(SET, 'cub.png'): buf.getvalue(),
        os.path.join(SET, 'Contents.json'): (json.dumps(contents, indent=2) + '\n').encode(),
        os.path.join('native-ios', 'CubbyWidget', 'Assets.xcassets', 'Contents.json'): b'{\n  "info" : {\n    "author" : "xcode",\n    "version" : 1\n  }\n}\n',
    }


if __name__ == '__main__':
    out = files()
    if '--check' in sys.argv:
        bad = [p for p, b in out.items() if not os.path.exists(os.path.join(ROOT, p)) or (p.endswith('.json') and open(os.path.join(ROOT, p), 'rb').read() != b)]
        for p in bad:
            print('differs: ' + p)
        sys.exit(1 if bad else 0)
    for p, b in out.items():
        os.makedirs(os.path.dirname(os.path.join(ROOT, p)), exist_ok=True)
        open(os.path.join(ROOT, p), 'wb').write(b)
        print('wrote ' + p)
