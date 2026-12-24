#!/bin/bash
# Real-path proof for the iOS widget and long-press menu: web code -> CubbyWidget plugin -> App Group -> what the
# widget reads and what SpringBoard shows, with NO fixtures.
#
# WHY: TestFlight 49.1 shipped a widget that refused every real snapshot (the web never sent an owner tag). Every
# simulator proof passed, because DEBUG-only fixtures (native-ios/App/DebugFixtures.swift) wrote the App Group by hand.
#
# What it does: makes a THROWAWAY iOS project under <out>/work/tree (npx cap add ios + tools/cap_ios_configure.rb, a
# made-up GoogleService-Info.plist, server.url = http://localhost), builds it RELEASE for the simulator (DebugFixtures
# compiled out, and checked), serves a web tree with that tree's tools/serve.js against the Auth and Firestore
# EMULATORS with seeded throwaway households, and for each state (signed out, pregnant, bereaved, signed out after a
# family, baby) installs fresh, signs in through the app's own SDK and reads the App Group plist and SpringBoard's
# stored long-press items (tools/ios_real_path_drive.js). Nothing committed is changed and nothing reaches production:
# the throwaway app may only navigate to localhost, and the page may only connect to this Mac.
#
# It does NOT prove on its own: that the home-screen widget draws (no tool here can add one: look by eye), that a
# long-press or a tap on an item routes (--hold keeps the run up so a person can), a real device or a signed build (entitlements here are the simulator's), native Apple or
# Google sign-in, push, the site's own server or service worker caching, or anything on Android.
#
# BY HAND, after a run (simctl cannot long-press or add a widget). The last state, baby, is left on the simulator
# (or pick one with --only). On its home screen: long-press Cubby and expect Log a feed, Log sleep, Log a nappy, Add a
# note; add the Cubby small widget and expect Robin with a feed about an hour old. Without --hold, LOOK ONLY: do not
# tap an item or the widget. The servers are gone by then, and a tap can send the throwaway app's link on to the live site.
#
# Usage (needs Xcode, a simulator, java, firebase-tools, ruby xcodeproj, the main checkout's node_modules):
#   bash tools/ios_real_path_proof.sh                      serve THIS tree
#   bash tools/ios_real_path_proof.sh --web-root <dir>     serve another checkout's web (a WHOLE tree, e.g. a worktree)
#   bash tools/ios_real_path_proof.sh --self-test          first prove it can go red: a Debug build must be caught
#                                                          holding the fixtures, and a dropped owner tag must fail
#   --only <state>   one state (baby | pregnant | bereaved | signed-out | signed-out-after-family); it stays on the
#                    simulator afterwards, for the long-press done by hand
#   --hold <minutes> after the states, keep the servers and the signed-in baby up so a person can add the widget and
#                    tap it for real; ends at <minutes>, or as soon as <out>/release exists (the app is terminated first,
#                    so relaunch or tap from the home screen). The baby state must be in the run.
#   --proxy-port <n> the port the app is built to open (to install a second build over the first and keep the servers)
#   --udid <udid>    another simulator (or CUBBY_SIM_UDID)     --out <dir>   evidence (or CUBBY_PROOF_OUT)
# It uninstalls com.littlecubby.app from that simulator (as tools/ios_launch_smoke.sh does); the data of an install this
# script did not make is first copied to <out>/sim-backup-<time>/. Run it under the machine lock (~/.cache/cubby/push.flock), like other heavy work.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUNDLE=com.littlecubby.app
GROUP=group.com.littlecubby.app
UDID="${CUBBY_SIM_UDID:-35149FFF-E2B5-45D3-849E-374730A3B5D6}"
OUT="${CUBBY_PROOF_OUT:-$HOME/cubby-work/real-path-proof}"
WEB_ROOT="$ROOT"
SELF_TEST=0
ONLY=""
HOLD=0
FIXED_PORT=""
usage() { echo "usage: bash tools/ios_real_path_proof.sh [--web-root <dir>] [--self-test] [--only <state>] [--hold <minutes>] [--proxy-port <n>] [--udid <udid>] [--out <dir>]"; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --web-root) [ $# -ge 2 ] && [ -n "$2" ] || usage; WEB_ROOT=$2; shift 2 ;;
    --udid) [ $# -ge 2 ] && [ -n "$2" ] || usage; UDID=$2; shift 2 ;;
    --out) [ $# -ge 2 ] && [ -n "$2" ] || usage; OUT=$2; shift 2 ;;
    --only) [ $# -ge 2 ] && [ -n "$2" ] || usage; ONLY=$2; shift 2 ;;
    --hold) [ $# -ge 2 ] && [[ "$2" =~ ^[0-9]+$ ]] || usage; HOLD=$2; shift 2 ;;
    --proxy-port) [ $# -ge 2 ] && [[ "$2" =~ ^[0-9]+$ ]] || usage; FIXED_PORT=$2; shift 2 ;;
    --self-test) SELF_TEST=1; shift ;;
    *) usage ;;
  esac
done
[ "$HOLD" = 0 ] || [ -z "$ONLY" ] || [ "$ONLY" = baby ] || usage
die() { echo "✖ $*"; exit 1; }
WEB_ROOT="$(cd "$WEB_ROOT" 2>/dev/null && pwd)" || die "no such --web-root"
[ -f "$WEB_ROOT/app/index.html" ] && [ -f "$WEB_ROOT/tools/serve.js" ] && [ -d "$WEB_ROOT/icons" ] \
  || die "--web-root $WEB_ROOT is not a whole web tree (app/, icons/, tools/serve.js)"
mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
case "$OUT/" in "$ROOT"/*) die "--out must be outside this checkout" ;; esac

# ---- what has to be there ------------------------------------------------------------------------------------------
MAIN="$(cd "$(git -C "$ROOT" rev-parse --git-common-dir)/.." && pwd)"   # worktrees share the main checkout's node_modules
first() { local p; for p in "$@"; do [ -e "$p" ] && { echo "$p"; return 0; }; done; return 1; }
MODULES=$(first "$ROOT/node_modules" "$MAIN/node_modules") || die "no node_modules with @capacitor (here or in $MAIN)"
PKG=$(first "$ROOT/package.json" "$MAIN/package.json") || die "no package.json (here or in $MAIN)"
FIREBASE=$(first "$ROOT/test/node_modules/.bin/firebase" "$MAIN/test/node_modules/.bin/firebase" || command -v firebase) || die "no firebase-tools (test/node_modules)"
[ -d /opt/homebrew/opt/openjdk/bin ] && export PATH="$PATH:/opt/homebrew/opt/openjdk/bin"
command -v java >/dev/null || die "no java (the emulators need it)"
ruby -rxcodeproj -e 1 2>/dev/null || die "ruby has no xcodeproj gem"
[ "$(grep -ci facebook "$MODULES/@capacitor-firebase/authentication/Package.swift" || true)" = 0 ] \
  || die "the auth plugin still links the Facebook SDK: run node tools/cap_strip_facebook.js"
SIMS=$(xcrun simctl list devices available -j)
RUNTIME=$(printf '%s' "$SIMS" | /usr/bin/python3 -I -c '
import json, sys
for k, v in json.load(sys.stdin)["devices"].items():
    if any(d["udid"] == sys.argv[1] for d in v): print(k.rsplit(".", 1)[-1])' "$UDID")
case "$RUNTIME" in iOS-2[7-9]*|iOS-[3-9][0-9]*) ;; *) die "simulator $UDID is '${RUNTIME:-not there}', not iOS 27 or later" ;; esac

# ---- the committed config, before anything runs --------------------------------------------------------------------
shipped_is_clean() {   # nothing that ships may name localhost
  local f bad=0
  for f in "$ROOT/capacitor.config.json" "$ROOT/ios/App/App/capacitor.config.json" "$ROOT/ios/App/App/Info.plist" \
           "$MAIN/capacitor.config.json" "$MAIN/ios/App/App/capacitor.config.json" "$MAIN/ios/App/App/Info.plist"; do
    [ -f "$f" ] && grep -qi localhost "$f" && { echo "✖ $f names localhost"; bad=1; }
  done
  grep -q '"url": "https://little-cubby.com/app/"' "$ROOT/capacitor.config.json" || { echo "✖ capacitor.config.json no longer points at https://little-cubby.com/app/"; bad=1; }
  return $bad
}
shipped_is_clean || die "the shipped config is wrong before the run even started"
TREE_BEFORE=$(git -C "$ROOT" status --porcelain)

# ---- the throwaway project -----------------------------------------------------------------------------------------
WORK="$OUT/work"; T="$WORK/tree"; MARK="$T/.ios-real-path-tree"
if [ -e "$T" ]; then [ -f "$MARK" ] || die "$T exists and this script did not make it"; rm -rf "$T"; fi
mkdir -p "$T/native-build" "$T/app"; : > "$MARK"
# The localhost tree never outlives the run. DerivedData (work/dd) stays, so the next build is quick.
trap 'if [ -f "$MARK" ]; then rm -rf "$T"; fi' EXIT

PORTS=$(node -e '
const net = require("net");
const free = (p, h) => new Promise((r) => { const s = net.createServer(); s.once("error", () => r(false)); s.listen(h ? { port: p, host: h } : { port: p }, () => s.close(() => r(true))); });
(async () => { const out = []; while (out.length < 7) { const p = 20000 + Math.floor(Math.random() * 12000);
  if (!out.includes(p) && await free(p) && await free(p, "127.0.0.1") && await free(p, "0.0.0.0")) out.push(p); } console.log(out.join(" ")); })();')
read -r AUTH_PORT FS_PORT WEB_PORT PROXY_PORT HUB_PORT LOG_PORT WS_PORT <<<"$PORTS"
[ -z "$FIXED_PORT" ] || PROXY_PORT=$FIXED_PORT

echo "▸ Throwaway iOS project in $T (server.url http://localhost:$PROXY_PORT/app/)"
cp -R "$ROOT/native-ios" "$ROOT/cap-web" "$ROOT/icons" "$T/"
rsync -a --exclude node_modules "$ROOT/tools/" "$T/tools/"
cp "$PKG" "$T/package.json"
cp "$ROOT/app/index.html" "$T/app/"   # tools/gen_widget_nappy.py draws the menu glyph from it
ln -s "$MODULES" "$T/node_modules"
node -e '
const fs = require("fs"), c = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
c.server = { url: "http://localhost:" + process.argv[3] + "/app/", cleartext: true };
fs.writeFileSync(process.argv[2], JSON.stringify(c, null, 2));' "$ROOT/capacitor.config.json" "$T/capacitor.config.json" "$PROXY_PORT"
# A made-up Firebase project for the native SDKs: the real plist is never read, so nothing native reaches production.
/usr/bin/python3 -I -c '
import plistlib, sys
plistlib.dump({"API_KEY": "A" + "0" * 38, "BUNDLE_ID": "com.littlecubby.app", "PROJECT_ID": "demo-cubby-realpath",
  "GCM_SENDER_ID": "123456789012", "GOOGLE_APP_ID": "1:123456789012:ios:0123456789abcdef012345",
  "CLIENT_ID": "123456789012-demo.apps.googleusercontent.com", "REVERSED_CLIENT_ID": "com.googleusercontent.apps.123456789012-demo",
  "STORAGE_BUCKET": "demo-cubby-realpath.appspot.com", "PLIST_VERSION": "1"}, open(sys.argv[1], "wb"))' "$T/native-build/GoogleService-Info.plist"
# A tap whose page is not up yet is LOADED by its production link (native-ios/App/CubbyWebRunner.swift). In this
# throwaway copy only, that load goes to localhost instead, so a cold tap can be followed by hand (--hold).
RUNNER="$T/native-ios/App/CubbyWebRunner.swift"
LOAD_LINE='_ = webView?.load(URLRequest(url: url))'
[ "$(grep -cF "$LOAD_LINE" "$RUNNER")" = 1 ] || die "CubbyWebRunner.load changed: the cold-tap rewrite has nothing to patch"
/usr/bin/sed -i '' "s|$LOAD_LINE|_ = webView?.load(URLRequest(url: URL(string: url.absoluteString.replacingOccurrences(of: \"https://little-cubby.com/\", with: \"http://localhost:$PROXY_PORT/\"))!))|" "$RUNNER"
grep -qF "http://localhost:$PROXY_PORT/" "$RUNNER" || die "the cold-tap rewrite did not apply"
(
  cd "$T"
  npx --no-install cap add ios > "$WORK/cap-add.log" 2>&1 || { tail -20 "$WORK/cap-add.log"; die "cap add ios failed"; }
  ruby tools/cap_ios_configure.rb > "$WORK/configure.log" 2>&1 || { tail -20 "$WORK/configure.log"; die "cap_ios_configure.rb failed"; }
  PATH="/usr/bin:$PATH" python3 tools/gen_app_icon.py > "$WORK/art.log" 2>&1 || { tail -20 "$WORK/art.log"; die "gen_app_icon.py failed"; }
  PATH="/usr/bin:$PATH" python3 tools/gen_splash.py >> "$WORK/art.log" 2>&1 || { tail -20 "$WORK/art.log"; die "gen_splash.py failed"; }
)
INFO="$T/ios/App/App/Info.plist"
PB=/usr/libexec/PlistBuddy
# localhost is the ONLY domain the throwaway app may navigate to, so it cannot wander to the live site.
$PB -c 'Delete :WKAppBoundDomains' -c 'Add :WKAppBoundDomains array' -c 'Add :WKAppBoundDomains:0 string localhost' "$INFO"
$PB -c 'Add :NSAppTransportSecurity dict' -c 'Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true' "$INFO"
grep -q "http://localhost:$PROXY_PORT/app/" "$T/ios/App/App/capacitor.config.json" || die "the throwaway build does not point at localhost"

build() {   # <Debug|Release> <log>
  # Ad-hoc signed, so the simulator gets the App Group entitlement; no certificate or profile is used.
  xcodebuild -project "$T/ios/App/App.xcodeproj" -scheme App -configuration "$1" -sdk iphonesimulator \
    -destination "id=$UDID" -derivedDataPath "$WORK/dd" ONLY_ACTIVE_ARCH=YES \
    CODE_SIGN_IDENTITY=- CODE_SIGNING_ALLOWED=YES CODE_SIGNING_REQUIRED=NO build > "$2" 2>&1 \
    || { grep -E "error:" "$2" | head -20 || true; die "$1 simulator build failed (log: $2)"; }
}
# Names the files of a built app that hold a string. Over the whole bundle: a Debug build keeps its code in a dylib.
holds() { grep -rlaF -e "$2" "$1" 2>/dev/null || true; }
fixtures_absent() {   # <App.app>
  [ -n "$(holds "$1" "$GROUP")" ] || { echo "✖ the string matcher finds nothing at all in $1"; return 1; }
  local hit; hit=$(holds "$1" cubbyWidgetFixture)
  [ -z "$hit" ] || { echo "✖ DEBUG fixtures are in the build: $hit"; return 1; }
}

xcrun simctl boot "$UDID" >/dev/null 2>&1 || true
xcrun simctl bootstatus "$UDID" -b >/dev/null
if [ "$SELF_TEST" = 1 ]; then
  echo "▸ self-test: a shipped config that names localhost must be refused"
  mkdir -p "$T/planted"
  sed 's#https://little-cubby.com/app/#http://localhost:1/app/#' "$ROOT/capacitor.config.json" > "$T/planted/capacitor.config.json"
  if ( ROOT="$T/planted"; MAIN="$T/planted"; shipped_is_clean >/dev/null ); then die "self-test: a localhost config passed"; fi
  echo "  self-test ok: red on a localhost config"
  echo "▸ self-test: a Debug build (it has the fixtures) must be refused"
  build Debug "$WORK/build-debug.log"
  if fixtures_absent "$WORK/dd/Build/Products/Debug-iphonesimulator/App.app" >/dev/null; then die "self-test: a Debug build passed the fixture check"; fi
  echo "  self-test ok: red on the Debug build"
fi
echo "▸ Building Release for simulator $UDID ($RUNTIME), log $WORK/build.log…"
build Release "$WORK/build.log"
APP="$WORK/dd/Build/Products/Release-iphonesimulator/App.app"
grep -q "http://localhost:$PROXY_PORT/app/" "$APP/capacitor.config.json" || die "the built app does not point at this run's localhost"
fixtures_absent "$APP" || die "this is not a fixture-free build"
echo "  ✓ Release build: no cubbyWidgetFixture anywhere in App.app (and the same matcher does find $GROUP)"

# Keep what an earlier install left on this simulator before the states reinstall over it. An install pointing at
# localhost is an earlier run of this script, holding only emulator data.
if DATA=$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data 2>/dev/null) \
   && ! grep -qs '"url": "http://localhost:' "$(xcrun simctl get_app_container "$UDID" "$BUNDLE" app)/capacitor.config.json"; then
  KEEP="$OUT/sim-backup-$(date +%Y%m%d-%H%M%S)"; mkdir -p "$KEEP"
  xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
  cp -R "$DATA" "$KEEP/data" 2>/dev/null || true
  G=$(xcrun simctl get_app_container "$UDID" "$BUNDLE" "$GROUP" 2>/dev/null || true)
  [ -z "$G" ] || cp -R "$G" "$KEEP/group" 2>/dev/null || true
  echo "  an earlier install was on the simulator: its data is copied to $KEEP"
fi

# ---- the states, inside the emulators ------------------------------------------------------------------------------
cp "$ROOT/firestore.rules" "$WORK/firestore.rules"
cat > "$WORK/firebase.json" <<EOF
{ "firestore": { "rules": "firestore.rules" },
  "emulators": { "auth": { "port": $AUTH_PORT }, "firestore": { "port": $FS_PORT, "websocketPort": $WS_PORT },
    "hub": { "port": $HUB_PORT }, "logging": { "port": $LOG_PORT }, "ui": { "enabled": false } } }
EOF
RUN="$OUT/run-$(date +%Y%m%d-%H%M%S)"; mkdir -p "$RUN"
{
  echo "root $ROOT @ $(git -C "$ROOT" rev-parse --short HEAD)"
  echo "web-root $WEB_ROOT @ $(git -C "$WEB_ROOT" rev-parse --short HEAD 2>/dev/null || echo 'not a checkout')"
  echo "simulator $UDID $RUNTIME, Release, no fixtures"
} | tee "$RUN/run.txt"
rc=0
( cd "$WORK" && RP_WEB_ROOT="$WEB_ROOT" RP_APP="$APP" RP_UDID="$UDID" RP_OUT="$RUN" RP_AUTH_PORT="$AUTH_PORT" RP_FS_PORT="$FS_PORT" \
    RP_WEB_PORT="$WEB_PORT" RP_PROXY_PORT="$PROXY_PORT" RP_SELF_TEST="$SELF_TEST" RP_ONLY="$ONLY" RP_HOLD="$HOLD" RP_RELEASE="$OUT/release" \
    "$FIREBASE" emulators:exec --only auth,firestore --project demo-cubby-realpath --config "$WORK/firebase.json" \
    "node $(printf '%q' "$ROOT/tools/ios_real_path_drive.js")" ) 2>&1 | tee -a "$RUN/run.txt" || rc=$?

# ---- nothing that ships was touched --------------------------------------------------------------------------------
shipped_is_clean || rc=1
[ "$(git -C "$ROOT" status --porcelain)" = "$TREE_BEFORE" ] || { echo "✖ the run changed this checkout:"; git -C "$ROOT" status --porcelain; rc=1; }
echo "IOS-REAL-PATH: $([ $rc = 0 ] && echo PASS || echo FAIL)" | tee -a "$RUN/run.txt"
exit $rc
