#!/bin/bash
# Before an iOS upload: does the web that is LIVE today work with the binary about to be uploaded?
#
#   bash tools/ios_live_web_check.sh     run by tools/cap_ios_build.sh before it versions or archives
#   CUBBY_LIVE_URL=<origin>  CUBBY_LIVE_REF=<commit>   judge another pair (how this gate is seen red)
#
# WHY. TestFlight 2026.49.1 went out on 6 Dec needing an owner tag that no live page sent until 14 Dec (#80). The
# binary refused every family write, so the widget and the long-press stayed empty on every phone, and a phone that
# had cached that web needed a second cold open even after the fix was live.
#
# Two steps, both must pass. 1: every file the app's service worker precaches is, byte for byte, the one origin/main
# builds to (so "live" is a commit that can be served locally). 2: tools/ios_real_path_proof.sh drives this
# checkout's native code against that web with the emulators: a signed-in family must reach the App Group.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LIVE=${CUBBY_LIVE_URL:-https://little-cubby.com}
REF=${CUBBY_LIVE_REF:-origin/main}
OUT=${CUBBY_LIVE_OUT:-$HOME/cubby-work/real-path-proof/live-gate}
die() { echo "✖ $*"; echo "IOS-LIVE-WEB: FAIL"; exit 1; }
[ $# -eq 0 ] || die "this gate takes no arguments, got: $*"

[ -n "${CUBBY_LIVE_REF:-}" ] || git -C "$ROOT" fetch -q origin main || die "could not fetch origin/main"
SHA=$(git -C "$ROOT" rev-parse --verify -q "$REF^{commit}") || die "no such commit: $REF"

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
git -C "$ROOT" show "$SHA:app/sw.js" > "$TMP/sw.js" || die "$REF has no app/sw.js"
FILES=$( { echo /app/sw.js; sed -n '/^const ASSETS = \[/,/^\];/p' "$TMP/sw.js" | grep -oE "'/[^']*'" | tr -d "'"; } | sort -u )
[ "$(printf '%s\n' "$FILES" | wc -l)" -gt 20 ] || die "read fewer than 20 precached files out of $REF:app/sw.js, the list was not parsed"

echo "▸ Is $LIVE serving $REF ($(printf '%.8s' "$SHA"))?"
stale=0; n=0
for u in $FILES; do
  p=${u#/}; p=${p%%\?*}; case "$p" in */) p="${p}index.html" ;; esac   # an asset may carry a ?v= cache key
  git -C "$ROOT" cat-file -e "$SHA:$p" 2>/dev/null || die "$u is precached but $REF has no $p"
  curl -fsSL --max-time 30 "$LIVE$u" -o "$TMP/live" || die "could not read $LIVE$u"
  # what that commit SERVES, not what it holds: the deploy takes our comments out (tools/build_site.js)
  node "$ROOT/tools/built_file.js" "$SHA" "$p" > "$TMP/want" || die "could not build $REF:$p"
  if ! cmp -s "$TMP/want" "$TMP/live"; then echo "  differs: $u"; stale=$((stale + 1)); fi
  n=$((n + 1))
done
[ "$stale" = 0 ] || die "$stale of $n files live are not the ones at $REF: deploy the web first (or wait for the asset cache), then run again"
echo "  ✓ $n precached files identical"

mkdir -p "$OUT"
WEB="$OUT/web-$(printf '%.8s' "$SHA")"
if [ ! -d "$WEB" ]; then
  mkdir -p "$WEB.part"; git -C "$ROOT" archive "$SHA" | tar -x -C "$WEB.part"; mv "$WEB.part" "$WEB"
fi
echo "▸ The real path: this checkout's native code against that web"
bash "$ROOT/tools/ios_real_path_proof.sh" --web-root "$WEB" --out "$OUT" \
  || die "the live web does not give this build a family on the widget: do not upload (evidence in $OUT)"
echo "IOS-LIVE-WEB: PASS"
