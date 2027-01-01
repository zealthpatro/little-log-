#!/bin/bash
# Launch gate for the native iOS app. Builds for a simulator on the NEWEST iOS installed, installs,
# launches TWICE, and fails unless, on both starts, the app is still running at the last picture, there is no new
# crash report, the screen is not one plain colour at the last two pictures, and it is no longer the launch picture.
#
# WHY: TestFlight 2026.46.1 crashed at launch on every iPhone. iOS 27 kills an app built with the iOS 27
# SDK that has not adopted the UIScene lifecycle, and every check in cap_ios_build.sh was green because
# none of them ever RAN the app. cap_ios_build.sh runs this before it archives and stops on red, so a
# build that cannot open never reaches TestFlight again.
#
# Usage (repo root, after ruby tools/cap_ios_configure.rb):
#   bash tools/ios_launch_smoke.sh
#   CUBBY_SIM_UDID=<udid>   use this simulator instead of an iPhone on the newest runtime (warns if older)
#   CUBBY_SMOKE_SHOTS="5 12 20"   seconds after each start at which a picture is taken. The last one is the alive check
#                           and the "still on the launch picture" check; the last TWO are the plain-screen check.
#   CUBBY_SMOKE_LOAD_MAX=10 wait until the Mac's 1-minute load is under this before each start ...
#   CUBBY_SMOKE_LOAD_WAIT=600  ... for at most this many seconds, then stop with exit 75: "Mac too busy, no verdict"
#   CUBBY_SMOKE_LOAD_CEIL=30   a picture taken while the load is above this counts for nothing: exit 75, never pass or fail
#   CUBBY_SMOKE_URL=<url>   load this address instead of the live site (patches the built simulator app only; a run
#                           like this is never recorded as the tree's pass). Used to stage a blank page.
#   CUBBY_SMOKE_OUT=<dir>   where the build log, first-frame.png and launch.png go (default $TMPDIR/cubby-launch-smoke)
# Exit codes: 0 pass, 1 fail, 75 Mac too busy (no verdict: run it again when the load is down).
# Next to each picture (start1-12s-load7.png) a .txt and a line in shots.log say when, the load, the app's pid and
# what little-cubby.com/app/sw.js says at that moment, so a picture can be judged against the state it was taken in.
# The project graded is the ios/ folder of the repo that CONTAINS this script (like tools/serve.js).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUNDLE=com.littlecubby.app
SHOTS=(${CUBBY_SMOKE_SHOTS:-5 12 20})
LOAD_MAX=${CUBBY_SMOKE_LOAD_MAX:-10}
LOAD_WAIT=${CUBBY_SMOKE_LOAD_WAIT:-600}
LOAD_CEIL=${CUBBY_SMOKE_LOAD_CEIL:-30}
URL=${CUBBY_SMOKE_URL:-}
LAST=${SHOTS[$((${#SHOTS[@]} - 1))]}
PREV=$LAST; [ "${#SHOTS[@]}" -gt 1 ] && PREV=${SHOTS[$((${#SHOTS[@]} - 2))]}
OUT_DIR="${CUBBY_SMOKE_OUT:-${TMPDIR:-/tmp}/cubby-launch-smoke}"
DD="$OUT_DIR/dd"
REPORTS="$HOME/Library/Logs/DiagnosticReports"
mkdir -p "$OUT_DIR"
[ -d "$ROOT/ios/App/App.xcodeproj" ] || { echo "✖ No ios/App/App.xcodeproj under $ROOT"; exit 1; }

# The NEWEST installed iOS runtime, always (tools/ios_sim_pick.js): Apple's newest launch rules are the ones
# that bite. It used to take the first iPhone on the newest runtime that HAD one, so a Mac with iOS 27 but no
# iPhone created on it launched on iOS 26 and passed. Now, if the newest runtime has no stock iPhone, one is
# created on it. CUBBY_SIM_UDID still wins, with a warning when it is not on the newest runtime.
PICK=$(xcrun simctl list -j | node "$ROOT/tools/ios_sim_pick.js") || { echo "✖ Could not choose a simulator (above)."; exit 1; }
read -r ACTION A B C <<< "$PICK"
if [ "$ACTION" = "create" ]; then
  RUNTIME="$C"
  echo "▸ $RUNTIME has no iPhone simulator yet: creating one ($A)"
  UDID=$(xcrun simctl create "iPhone (Cubby smoke)" "$A" "$B") || { echo "✖ xcrun simctl create failed"; exit 1; }
else
  UDID="$A"; RUNTIME="$B${C:+ $C}"
fi
[ -n "$UDID" ] || { echo "✖ No iPhone simulator to launch on (Xcode > Settings > Components)."; exit 1; }
echo "▸ Launch smoke: $RUNTIME simulator $UDID, two starts, must stay up ${LAST}s, screen not blank"
xcrun simctl boot "$UDID" >/dev/null 2>&1 || true
xcrun simctl bootstatus "$UDID" -b >/dev/null

echo "▸ Building for the simulator (log: $OUT_DIR/build.log)…"
if ! xcodebuild -project "$ROOT/ios/App/App.xcodeproj" -scheme App -configuration Debug -sdk iphonesimulator \
    -destination "id=$UDID" -derivedDataPath "$DD" CODE_SIGNING_ALLOWED=NO build > "$OUT_DIR/build.log" 2>&1; then
  grep -E "error:" "$OUT_DIR/build.log" | head -20 || true
  echo "✖ Simulator build failed"; exit 1
fi
APP="$DD/Build/Products/Debug-iphonesimulator/App.app"

# The name iOS puts on its own sheets: Google's sign-in sheet read "App" until 16 Nov 2026, because
# CFBundleName was Capacitor's $(PRODUCT_NAME). tools/cap_ios_configure.rb sets both keys.
for KEY in CFBundleName CFBundleDisplayName; do
  GOT=$(/usr/libexec/PlistBuddy -c "Print :$KEY" "$APP/Info.plist" 2>/dev/null || true)
  [ "$GOT" = "Cubby" ] || { echo "✖ $KEY is \"$GOT\", not \"Cubby\": iOS would call the app that on its own sheets (run ruby tools/cap_ios_configure.rb)"; exit 1; }
done

# Apple's privacy manifest must be IN the built app, not only in the project (tools/cap_ios_configure.rb step 7).
plutil -lint "$APP/PrivacyInfo.xcprivacy" >/dev/null 2>&1 \
  || { echo "✖ No valid PrivacyInfo.xcprivacy in the built app (run ruby tools/cap_ios_configure.rb)"; exit 1; }
# The root view controller must be Cubby's subclass, or a phone offline at first launch gets no error page
# at all (tools/cap_ios_configure.rb step 8; tools/native_error_page_check.js grades the source).
grep -rqa CubbyBridgeViewController "$APP/Base.lproj/Main.storyboardc" \
  || { echo "✖ The built Main.storyboard does not use CubbyBridgeViewController (run ruby tools/cap_ios_configure.rb)"; exit 1; }

# A run against another address (a staged blank page, a local copy): patch the built simulator app only.
if [ -n "$URL" ]; then
  python3 - "$APP/capacitor.config.json" "$URL" <<'PY'
import json, sys
c = json.load(open(sys.argv[1]))
c["server"] = {"url": sys.argv[2], "cleartext": sys.argv[2].startswith("http://")}
json.dump(c, open(sys.argv[1], "w"), indent=1)
PY
  echo "▸ CUBBY_SMOKE_URL: the app loads $URL (this run is not recorded as a pass)"
fi

# Sign the whole bundle (extensions included) before installing. CODE_SIGNING_ALLOWED=NO leaves it only
# linker-signed ("Info.plist=not bound"), and for such a bundle the system draws the launch frame BLACK whatever
# the launch storyboard is: our own first-frame proofs blamed the storyboard for a black that was the unsigned
# build (18 Dec 2026, docs/postmortems/2026-12-18-black-launch-frame.md). Ad-hoc is enough on a simulator.
codesign -s - --force --deep "$APP" >/dev/null 2>&1 \
  || { echo "✖ Could not ad-hoc sign the simulator build (a launch-frame proof of an unsigned bundle shows black)"; exit 1; }

xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
xcrun simctl uninstall "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
xcrun simctl install "$UDID" "$APP"
MARK="$OUT_DIR/.launched"; touch "$MARK"

# --- The Mac must be quiet enough for a picture to mean anything -------------------------------------------
load1() { sysctl -n vm.loadavg | tr -d '{}' | awk '{print $1}'; }
too_busy() { echo "✖ Mac too busy, no verdict: $1. Run it again when the load is down (this is neither a pass nor a fail)."; xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true; exit 75; }
wait_quiet() {
  local t0=$SECONDS l
  while :; do
    l=$(load1)
    awk -v l="$l" -v m="$LOAD_MAX" 'BEGIN { exit !(l < m) }' && return 0
    [ $((SECONDS - t0)) -ge "$LOAD_WAIT" ] && too_busy "load $l, wanted under $LOAD_MAX within ${LOAD_WAIT}s"
    sleep 5
  done
}
live_sw() {
  [ -n "$URL" ] && { echo local; return; }
  curl -fsS --max-time 8 "https://little-cubby.com/app/sw.js?$RANDOM" 2>/dev/null | grep -o 'little-log-v[0-9]*' | head -1 || true
}
app_pid() {
  xcrun simctl spawn "$UDID" launchctl list 2>/dev/null \
    | awk -v b="UIKitApplication:$BUNDLE" 'index($3, b) == 1 && $1 ~ /^[0-9]+$/ { print $1 }' | head -1
}
: > "$OUT_DIR/shots.log"
BUSY=""; PLAIN_AT=()  # PLAIN_AT: "start@second" for every picture that was one plain colour
DEAD=""; STUCK=""; NOREAD=""  # starts whose app was gone at the last picture / still on the launch picture / unreadable pictures
PID=""

for START in 1 2; do
  wait_quiet
  [ "$START" = 2 ] && { xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true; sleep 2; }
  xcrun simctl launch "$UDID" "$BUNDLE" >/dev/null
  if [ "$START" = 1 ]; then
    # The first frame a person sees, kept next to launch.png (read it: the bear on cream, never black or white).
    sleep 1
    xcrun simctl io "$UDID" screenshot "$OUT_DIR/first-frame.png" >/dev/null 2>&1 || true
    ELAPSED=1
  else
    ELAPSED=0
  fi
  for T in "${SHOTS[@]}"; do
    [ "$T" -gt "$ELAPSED" ] && sleep $((T - ELAPSED)); ELAPSED=$T
    L=$(load1); PID=$(app_pid); SW=$(live_sw)
    IL=${L%.*}; F="$OUT_DIR/start${START}-${T}s-load${IL}.png"
    xcrun simctl io "$UDID" screenshot "$F" >/dev/null 2>&1 || true
    if [ -s "$F" ]; then node "$ROOT/tools/screen_plain.js" "$F" >/dev/null 2>&1 && V=real || { [ $? -eq 1 ] && V=plain || V=unreadable; }; else V=nopicture; fi
    printf 'start %s  +%ss  %s  load %s  pid %s  sw %s  %s  %s\n' "$START" "$T" "$(date +%H:%M:%S)" "$L" "${PID:-none}" "${SW:-unknown}" "$V" "$(basename "$F")" | tee -a "$OUT_DIR/shots.log" | sed 's/^/  /'
    printf '%s load %s pid %s sw %s %s\n' "$(date +%H:%M:%S)" "$L" "${PID:-none}" "${SW:-unknown}" "$V" > "${F%.png}.txt"
    awk -v l="$L" -v c="$LOAD_CEIL" 'BEGIN { exit !(l > c) }' && BUSY="$BUSY start$START@${T}s:load$L"
    [ "$V" = plain ] && PLAIN_AT+=("$START@$T")
    [ "$V" = real ] || { [ "$V" = plain ] || NOREAD="$NOREAD $START@$T($V)"; }
    cp "$F" "$OUT_DIR/launch.png"
    if [ "$T" -eq "$LAST" ]; then
      # Judged at the last picture of EVERY start: the app still there, and no longer the launch picture.
      [ -n "$PID" ] || DEAD="$DEAD $START"
      if [ "$V" = real ]; then
        node "$ROOT/tools/screen_plain.js" --same "$OUT_DIR/first-frame.png" "$F" >/dev/null 2>&1
        case $? in 1) STUCK="$STUCK $START" ;; 0) ;; *) NOREAD="$NOREAD $START@$T(launch-picture compare)" ;; esac
      fi
    fi
  done
done

CRASH=$(find "$REPORTS" -name '*.ips' -newer "$MARK" -print0 2>/dev/null \
  | xargs -0 grep -l "\"bundleID\":\"$BUNDLE\"" 2>/dev/null | head -1 || true)

# A picture taken while the Mac was busy counts for nothing, green or red. A crash report found meanwhile is named.
[ -n "$BUSY" ] && too_busy "the load went above $LOAD_CEIL during a start ($BUSY )${CRASH:+; a crash report was found: $CRASH}"

# A screen that is one plain colour at the last two pictures of one start is a blank page.
BLANK=""
for START in 1 2; do
  case " ${PLAIN_AT[*]:-} " in *" $START@$PREV "*) case " ${PLAIN_AT[*]:-} " in *" $START@$LAST "*) BLANK="$BLANK $START" ;; esac ;; esac
done

if [ -z "$DEAD" ] && [ -z "$CRASH" ] && [ -z "$BLANK" ] && [ -z "$STUCK" ] && [ -z "$NOREAD" ]; then
  echo "  ✓ alive after ${LAST}s on both starts (pid $PID), no crash report, the screen drawn at ${PREV}s and ${LAST}s and past the launch picture; pictures in $OUT_DIR (shots.log has time, load, pid, sw.js)"
  # Recorded WHILE the app is still up: the record asks the simulator itself that the app is running on
  # $UDID and that the bundle installed there is this tree's. The pre-push hook refuses a push to main or
  # train/* that changes what the native app is built from unless THIS tree passed here on this toolchain.
  [ -z "$URL" ] && { node "$ROOT/tools/launch_smoke_record.js" record --udid="$UDID" || true; }
  xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
  exit 0
fi

if [ -n "$BLANK" ]; then
  echo "✖ BLANK SCREEN: the app is running but the screen is one plain colour at ${PREV}s and ${LAST}s on start(s):$BLANK."
  echo "  Pictures: $OUT_DIR/start*-${PREV}s-load*.png and start*-${LAST}s-load*.png; times, load, pid and sw.js in $OUT_DIR/shots.log"
fi
if [ -n "$STUCK" ]; then
  echo "✖ STILL ON THE LAUNCH PICTURE: at ${LAST}s the screen is the same as $OUT_DIR/first-frame.png on start(s):$STUCK."
fi
if [ -n "$NOREAD" ]; then
  echo "✖ A picture could not be read or taken:${NOREAD}. A screen that cannot be judged is not a pass."
fi
if [ -n "$DEAD" ] || [ -n "$CRASH" ]; then
  echo "✖ The app did not stay running on $RUNTIME: gone at ${LAST}s on start(s):${DEAD:- none}."
fi
if [ -n "$CRASH" ]; then
  echo "  Crash report: $CRASH"
  python3 - "$CRASH" <<'PY' || true
import json, sys
raw = open(sys.argv[1]).read()
body = json.loads(raw[raw.index("\n") + 1:])
exc = body.get("exception", {})
print("  %s %s" % (exc.get("type", "?"), exc.get("signal", "")))
th = body["threads"][body.get("faultingThread", 0)]
for f in th.get("frames", [])[:6]:
    print("    %s" % f.get("symbol", "?"))
PY
fi
xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
exit 1
