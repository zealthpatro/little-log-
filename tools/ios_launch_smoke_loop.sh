# Sourced by tools/ios_launch_smoke.sh (and run with stand-ins by tools/screen_plain.js --self-test, which is how the loop and
# the verdict are seen to give 0, 1 with its line, and 75). It expects the variables the script sets before it: UDID, BUNDLE,
# OUT_DIR, SHOTS, LAST, PREV, ROOT, URL, LOAD_MAX, LOAD_WAIT, LOAD_CEIL, MARK, REPORTS, RUNTIME. Every command whose
# non-zero answer is data (node ... --same, screen_plain.js) is guarded, because the script runs under set -e.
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
smoke_main() {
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
      L=$(load1); PID=$(app_pid || true); SW=$(live_sw || true)
      IL=${L%.*}; F="$OUT_DIR/start${START}-${T}s-load${IL}.png"
      xcrun simctl io "$UDID" screenshot "$F" >/dev/null 2>&1 || true
      if [ -s "$F" ]; then node "$ROOT/tools/screen_plain.js" "$F" >/dev/null 2>&1 && V=real || { [ $? -eq 1 ] && V=plain || V=unreadable; }; else V=nopicture; fi
      printf 'start %s  +%ss  %s  load %s  pid %s  sw %s  %s  %s\n' "$START" "$T" "$(date +%H:%M:%S)" "$L" "${PID:-none}" "${SW:-unknown}" "$V" "$(basename "$F")" | tee -a "$OUT_DIR/shots.log" | sed 's/^/  /'
      printf '%s load %s pid %s sw %s %s\n' "$(date +%H:%M:%S)" "$L" "${PID:-none}" "${SW:-unknown}" "$V" > "${F%.png}.txt"
      awk -v l="$L" -v c="$LOAD_CEIL" 'BEGIN { exit !(l > c) }' && BUSY="$BUSY start$START@${T}s:load$L"
      [ "$V" = plain ] && PLAIN_AT+=("$START@$T")
      [ "$V" = real ] || { [ "$V" = plain ] || NOREAD="$NOREAD $START@$T($V)"; }
      if [ -s "$F" ]; then cp "$F" "$OUT_DIR/launch.png"; fi
      if [ "$T" -eq "$LAST" ]; then
        # Judged at the last picture of EVERY start: the app still there, and no longer the launch picture.
        [ -n "$PID" ] || DEAD="$DEAD $START"
        if [ "$V" = real ]; then
          R=0; node "$ROOT/tools/screen_plain.js" --same "$OUT_DIR/first-frame.png" "$F" >/dev/null 2>&1 || R=$?
          case $R in 1) STUCK="$STUCK $START" ;; 0) ;; *) NOREAD="$NOREAD $START@$T(launch-picture compare)" ;; esac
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
}
