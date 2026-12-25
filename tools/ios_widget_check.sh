#!/bin/bash
# The iOS widget plumbing (native plugin brief T1-T4): what the configured project, the built app and the XCTest
# target must hold. Mac only (Xcode, a simulator, ruby xcodeproj); tools/cap_ios_build.sh runs it with --self-test
# right after tools/ios_launch_smoke.sh, before anything versions, archives, signs or uploads.
#
#   bash tools/ios_widget_check.sh               judge this checkout's ios/ (after ruby tools/cap_ios_configure.rb and
#                                                the launch smoke's simulator build)
#   bash tools/ios_widget_check.sh --self-test   first plant each guard's target in a temp dir and require each check
#                                                to FAIL by name, then judge
#
# Each failed assertion prints one `FAIL <what>` line; the last line is IOS-WIDGET: PASS|FAIL.
# CUBBY_SIM_UDID and CUBBY_SMOKE_OUT mean what they mean to tools/ios_launch_smoke.sh.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IOS="$ROOT/ios/App"
OUT_DIR="${CUBBY_SMOKE_OUT:-${TMPDIR:-/tmp}/cubby-launch-smoke}"
BUILT_PLIST="$OUT_DIR/dd/Build/Products/Debug-iphonesimulator/App.app/Info.plist"
BUILT_APPEX="$OUT_DIR/dd/Build/Products/Debug-iphonesimulator/App.app/PlugIns/CubbyWidget.appex"
# The render proof's PNGs (RenderTests): look at them. Passed to the test process as TEST_RUNNER_CUBBY_RENDER_OUT.
RENDER_OUT="${CUBBY_RENDER_OUT:-$OUT_DIR/widget-shots}"
WX_BUNDLE=com.littlecubby.app.widget
APP_GROUP=group.com.littlecubby.app
# Every XCTest file the CubbyWidgetTests target runs; each must report `Test Suite '<Name>' passed`.
TESTS=(
  native-ios/Tests/BundleTests.swift
  native-ios/Tests/PluginTests.swift
  native-ios/Tests/RouterTests.swift
  native-ios/Tests/SmallWidgetTests.swift
  native-ios/Tests/WidgetRouteTests.swift
  native-ios/Tests/RenderTests.swift
  native-ios/Tests/MockupTests.swift
  native-ios/Tests/BoardWidgetTests.swift
)
PLUGIN_METHODS=(versions hasWidgets glass setSnapshot clear)

FAILS=0
fail() { echo "  FAIL $*"; FAILS=$((FAILS + 1)); return 1; }
ok() { echo "  ok   $*"; }

# ---- checks: each takes the paths it judges, so --self-test can hand it a planted copy ----------------------------

check_entitlements() {   # <App.entitlements>
  local f=$1 r=0
  [ -f "$f" ] || { fail "App.entitlements missing ($f)"; return 1; }
  grep -q "<string>$APP_GROUP</string>" "$f" && grep -q 'com.apple.security.application-groups' "$f" \
    || { fail "App.entitlements lacks $APP_GROUP"; r=1; }
  grep -q 'com.apple.developer.applesignin' "$f" || { fail "App.entitlements lost applesignin"; r=1; }
  tr -d ' \t\n' < "$f" | grep -q '<key>aps-environment</key><string>production</string>' \
    || { fail "App.entitlements lost aps-environment production"; r=1; }
  grep -q 'applinks:little-cubby.com' "$f" || { fail "App.entitlements lost applinks:little-cubby.com"; r=1; }
  [ $r = 0 ] && ok "App.entitlements: App Group, applesignin, aps-environment production, applinks"
  return $r
}

check_wx_entitlements() {   # <CubbyWidget.entitlements>: the App Group, nothing else the app holds
  local f=$1 r=0
  [ -f "$f" ] || { fail "CubbyWidget.entitlements missing ($f)"; return 1; }
  grep -q "<string>$APP_GROUP</string>" "$f" && grep -q 'com.apple.security.application-groups' "$f" \
    || { fail "CubbyWidget.entitlements lacks $APP_GROUP"; r=1; }
  grep -q 'aps-environment\|applesignin\|AppIdentifierPrefix' "$f" && { fail "CubbyWidget.entitlements holds an app-only key or \$(AppIdentifierPrefix)"; r=1; }
  [ $r = 0 ] && ok "CubbyWidget.entitlements: App Group only"
  return $r
}

check_appex() {   # <built CubbyWidget.appex>: in the simulator build, a WidgetKit extension with its id and privacy manifest
  local d=$1 r=0
  [ -d "$d" ] || { fail "no PlugIns/CubbyWidget.appex in the simulator build ($d)"; return 1; }
  [ "$(/usr/libexec/PlistBuddy -c 'Print :NSExtension:NSExtensionPointIdentifier' "$d/Info.plist" 2>/dev/null)" = com.apple.widgetkit-extension ] \
    || { fail "CubbyWidget.appex is not a com.apple.widgetkit-extension"; r=1; }
  [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$d/Info.plist" 2>/dev/null)" = "$WX_BUNDLE" ] \
    || { fail "CubbyWidget.appex bundle id is not $WX_BUNDLE"; r=1; }
  plutil -lint "$d/PrivacyInfo.xcprivacy" >/dev/null 2>&1 || { fail "CubbyWidget.appex has no valid PrivacyInfo.xcprivacy"; r=1; }
  [ $r = 0 ] && ok "built CubbyWidget.appex: widgetkit-extension, $WX_BUNDLE, privacy manifest"
  return $r
}

check_membership() {   # <App.xcodeproj> <native-ios dir>: what each target compiles
  local proj=$1 nat=$2 out
  out=$(ruby -rxcodeproj -e '
    p = Xcodeproj::Project.open(ARGV[0]); nat = ARGV[1]
    names = ->(t) { t ? t.source_build_phase.files_references.compact.map(&:display_name) : [] }
    app = p.targets.find { |t| t.name == "App" }; tests = p.targets.find { |t| t.name == "CubbyWidgetTests" }
    puts "FAIL no CubbyWidgetTests target" unless tests
    if tests
      tests.build_configurations.each do |c|
        puts "FAIL CubbyWidgetTests is not hostless (#{c.name} TEST_HOST)" if c.build_settings["TEST_HOST"].to_s != ""
      end
    end
    shared = Dir[File.join(nat, "Shared", "*.swift")].map { |f| File.basename(f) }
    appsrc = Dir[File.join(nat, "App", "*.swift")].map { |f| File.basename(f) }
    rootsrc = Dir[File.join(nat, "*.swift")].map { |f| File.basename(f) }   # App only (the PR #5 error-page guard)
    testsrc = Dir[File.join(nat, "Tests", "*.swift")].map { |f| File.basename(f) }
    wxsrc = Dir[File.join(nat, "CubbyWidget", "*.swift")].map { |f| File.basename(f) }
    wx = p.targets.find { |t| t.name == "CubbyWidget" }
    puts "FAIL no CubbyWidget target" unless wx
    (names.(app) & (wxsrc - ["Generated.swift"])).each { |n| puts "FAIL #{n} (extension-only) is compiled into App" }
    puts "FAIL CubbyWidgetBundle.swift (the @main) is compiled into CubbyWidgetTests" if names.(tests).include?("CubbyWidgetBundle.swift")
    { "App" => [app, ["Generated.swift"] + shared + appsrc + rootsrc], "CubbyWidgetTests" => [tests, shared + testsrc + (wxsrc - ["CubbyWidgetBundle.swift"])],
      "CubbyWidget" => [wx, shared + wxsrc] }.each do |tn, (t, want)|
      next unless t
      have = names.(t)
      (want - have).each { |n| puts "FAIL #{n} is not compiled into #{tn}" }
    end
    (names.(tests) & (appsrc + rootsrc)).each { |n| puts "FAIL #{n} (app-only, it needs Capacitor) is compiled into CubbyWidgetTests" }
    (names.(wx) & (appsrc + rootsrc)).each { |n| puts "FAIL #{n} (app-only, it needs Capacitor) is compiled into CubbyWidget" }
    if wx
      wx.build_configurations.each do |c|
        bs = c.build_settings
        puts "FAIL CubbyWidget #{c.name} bundle id is #{bs["PRODUCT_BUNDLE_IDENTIFIER"].inspect}" unless bs["PRODUCT_BUNDLE_IDENTIFIER"] == "com.littlecubby.app.widget"
        puts "FAIL CubbyWidget #{c.name} deployment target is #{bs["IPHONEOS_DEPLOYMENT_TARGET"].inspect}, not 17.0" unless bs["IPHONEOS_DEPLOYMENT_TARGET"] == "17.0"
        puts "FAIL CubbyWidget #{c.name} lacks CUBBY_WIDGET_EXT" unless bs["SWIFT_ACTIVE_COMPILATION_CONDITIONS"].to_s.split.include?("CUBBY_WIDGET_EXT")
        puts "FAIL CubbyWidget #{c.name} entitlements are #{bs["CODE_SIGN_ENTITLEMENTS"].inspect}" unless bs["CODE_SIGN_ENTITLEMENTS"] == "CubbyWidget/CubbyWidget.entitlements"
        puts "FAIL CubbyWidget #{c.name} team is #{bs["DEVELOPMENT_TEAM"].inspect}" unless bs["DEVELOPMENT_TEAM"] == "F5NVQV7NVB"
      end
      app && app.build_configurations.each do |c|
        puts "FAIL App #{c.name} sets CUBBY_WIDGET_EXT" if c.build_settings["SWIFT_ACTIVE_COMPILATION_CONDITIONS"].to_s.split.include?("CUBBY_WIDGET_EXT")
      end
      embed = app && app.copy_files_build_phases.find { |ph| ph.dst_subfolder_spec.to_s == "13" && ph.files_references.include?(wx.product_reference) }
      puts "FAIL CubbyWidget.appex is not embedded in App (no PlugIns copy phase holds it)" unless embed
      puts "FAIL App does not depend on CubbyWidget" unless app && app.dependencies.any? { |d| d.target == wx }
    end
    ios = app && app.build_configurations.map { |c| c.build_settings["IPHONEOS_DEPLOYMENT_TARGET"] }.uniq
    puts "FAIL App deployment target is #{ios.inspect}, not 15.0" unless ios == ["15.0"]
  ' "$proj" "$nat" 2>&1 | grep -v '^Ignoring ')
  if echo "$out" | grep -q '^FAIL\|Error\|error'; then
    echo "$out" | sed 's/^FAIL /  FAIL /; s/^\([^ ]\)/  FAIL \1/'; FAILS=$((FAILS + 1)); return 1
  fi
  ok "targets: App compiles native-ios/App + Shared + Generated.swift (iOS 15.0); CubbyWidget (com.littlecubby.app.widget, iOS 17.0, CUBBY_WIDGET_EXT) compiles Shared + native-ios/CubbyWidget and is embedded; hostless CubbyWidgetTests compiles Shared + Tests + the widget's views"
}

check_registered() {   # <native-ios dir>: the root view controller's capacitorDidLoad registers Cubby's plugins
  local calls
  calls=$(grep -rh --include='*.swift' 'registerCubbyPlugins()' "$1" 2>/dev/null | grep -v 'func registerCubbyPlugins' | grep -vc '^[[:space:]]*//')
  [ "$calls" -ge 1 ] 2>/dev/null || { fail "nothing calls registerCubbyPlugins() (the CubbyWidget plugin would never load)"; return 1; }
  grep -rq --include='*.swift' 'registerPluginInstance(CubbyWidgetPlugin())' "$1" || { fail "registerCubbyPlugins() does not register CubbyWidgetPlugin"; return 1; }
  ok "the root view controller registers CubbyWidgetPlugin"
}

check_plugin() {   # <CubbyWidgetPlugin.swift>
  local f=$1 r=0 m
  [ -f "$f" ] || { fail "plugin source missing ($f)"; return 1; }
  grep -q 'jsName = "CubbyWidget"' "$f" || { fail "plugin does not name jsName = \"CubbyWidget\""; r=1; }
  grep -q 'identifier = "CubbyWidgetPlugin"' "$f" || { fail "plugin does not name identifier = \"CubbyWidgetPlugin\""; r=1; }
  for m in "${PLUGIN_METHODS[@]}"; do
    grep -q "CAPPluginMethod(name: \"$m\", returnType: CAPPluginReturnPromise)" "$f" \
      || { fail "plugin lists no CAPPluginMethod \"$m\" (JS would never see it)"; r=1; }
    grep -q "@objc func $m(_ call: CAPPluginCall)" "$f" || { fail "plugin has no @objc func $m"; r=1; }
  done
  [ "$(grep -c 'CAPPluginMethod(name:' "$f")" = "${#PLUGIN_METHODS[@]}" ] || { fail "plugin lists a method that is not one of the five"; r=1; }
  grep -q 'reload: { WidgetCenter.shared.reloadAllTimelines() }' "$f" \
    || { fail "plugin's reload does not call WidgetCenter.shared.reloadAllTimelines() (the widget would keep old data)"; r=1; }
  [ $r = 0 ] && ok "plugin: jsName CubbyWidget and exactly the five methods"
  return $r
}

check_intents() {   # <built App.app>: what iOS reads to run a widget button. CubbyOpenIntent must be in the APP's own metadata
  # (that is what makes iOS run it in the app's process and bring Cubby forward) and in the extension's, which also carries
  # the Edit Widget sheets. Read from the built bundles: a target that lost the file compiles without a word.
  local d=$1 r=0 out
  out=$(plutil -extract actions.CubbyOpenIntent.openAppWhenRun raw -o - "$d/Metadata.appintents/extract.actionsdata" 2>/dev/null)
  [ "$out" = true ] || { fail "the built App has no CubbyOpenIntent that opens it: a widget button would open nothing"; r=1; }
  for name in CubbyOpenIntent SmallConfigIntent BoardConfigIntent; do
    plutil -extract "actions.$name.identifier" raw -o - "$d/PlugIns/CubbyWidget.appex/Metadata.appintents/extract.actionsdata" >/dev/null 2>&1 \
      || { fail "the built CubbyWidget.appex has no $name"; r=1; }
  done
  [ $r = 0 ] && ok "built AppIntents metadata: CubbyOpenIntent in the App (opens it) and the extension, SmallConfigIntent and BoardConfigIntent in the extension"
  return $r
}
check_nappy() {   # <built App.app>: the menu's nappy is a template image the system reads from the APP's catalog; a missing one
  # draws an item with no icon and says nothing
  local d=$1
  xcrun --sdk iphonesimulator assetutil --info "$d/Assets.car" 2>/dev/null \
    | ruby -rjson -e 'a = JSON.parse(STDIN.read) rescue exit(1); exit(a.any? { |x| x["Name"] == "CubbyNappy" && x["Template Mode"] == "template" } ? 0 : 1)' \
    || { fail "the built App has no CubbyNappy template image (the long-press nappy item would have no icon)"; return 1; }
  ok "built App: the CubbyNappy template image is in its asset catalog"
}
check_built_plist() {   # <built App.app/Info.plist>: a check that graded nothing is a FAIL
  local f=$1
  [ -f "$f" ] || { fail "no simulator-built App Info.plist at $f (run tools/ios_launch_smoke.sh first)"; return 1; }
  if plutil -extract UIApplicationShortcutItems raw -o - "$f" >/dev/null 2>&1 || grep -q UIApplicationShortcutItems "$f"; then
    fail "the built App Info.plist declares static shortcut items (the menu is dynamic only)"; return 1
  fi
  ok "built Info.plist: no static shortcut items"
}

# The two bodies a shortcut runs through, extracted by brace matching from the func line.
body_of() {   # <file> <regex for the func line>
  python3 -I - "$1" "$2" <<'PY'
import re, sys
src = open(sys.argv[1]).read()
m = re.search(sys.argv[2], src)
if not m:
    sys.exit(3)
i = src.index("{", m.end())
depth, j = 0, i
while j < len(src):
    if src[j] == "{": depth += 1
    elif src[j] == "}":
        depth -= 1
        if depth == 0: break
    j += 1
print(src[i:j + 1])
PY
}

check_scene() {   # <SceneDelegate.swift>
  local f=$1 r=0 b n name re
  [ -f "$f" ] || { fail "SceneDelegate.swift missing ($f)"; return 1; }
  for n in performActionFor shortcutItem sceneDidBecomeActive "OpenRouter.tap(" "OpenRouter.openPending(" "OpenRouter.hold("; do   # whole calls: openPendingWidget( must not satisfy openPending
    grep -qF "$n" "$f" || { fail "SceneDelegate.swift has no $n"; r=1; }
  done
  for name in performActionFor sceneDidBecomeActive; do
    case $name in
      performActionFor) re='func windowScene\(_ windowScene: UIWindowScene, performActionFor' ;;
      sceneDidBecomeActive) re='func sceneDidBecomeActive\(' ;;
    esac
    b=$(body_of "$f" "$re") || { fail "SceneDelegate.swift: no $name body found"; r=1; continue; }
    if echo "$b" | grep -q ApplicationDelegateProxy; then fail "SceneDelegate.swift: the $name body calls ApplicationDelegateProxy (lastURL, the reload loop)"; r=1; fi
    echo "$b" | grep -q 'OpenRouter\.' || { fail "SceneDelegate.swift: the $name body does not go through OpenRouter"; r=1; }
  done
  for n in 'OpenRouter.holdWidget(context.url)' 'OpenRouter.tapWidget(context.url' 'OpenRouter.openPendingWidget('; do
    grep -qF "$n" "$f" || { fail "SceneDelegate.swift has no $n (a widget tap would go to Capacitor)"; r=1; }
  done
  b=$(body_of "$f" 'func scene\(_ scene: UIScene, openURLContexts') || { fail "SceneDelegate.swift: no openURLContexts body found"; r=1; }
  echo "$b" | grep -q 'tapWidget' || { fail "SceneDelegate.swift: openURLContexts does not try the widget slot first"; r=1; }
  n=$(grep -o ApplicationDelegateProxy "$f" | wc -l | tr -d ' ')
  [ "$n" = 2 ] || { fail "SceneDelegate.swift names ApplicationDelegateProxy $n times, not 2 (URL contexts and user activities only)"; r=1; }
  [ $r = 0 ] && ok "SceneDelegate.swift: shortcuts held cold and opened warm through OpenRouter only; ApplicationDelegateProxy exactly twice, never on the shortcut path"
  return $r
}

check_fixtures() {   # <native-ios dir> <configure.rb>: the DEBUG launch argument lives only inside #if DEBUG
  local nat=$1 rb=$2 f="$1/App/DebugFixtures.swift" first last others r=0
  [ -f "$f" ] || { fail "DebugFixtures.swift missing ($f)"; return 1; }
  first=$(grep -v '^[[:space:]]*$' "$f" | head -1); last=$(grep -v '^[[:space:]]*$' "$f" | tail -1)
  [ "$first" = "#if DEBUG" ] || { fail "DebugFixtures.swift does not open with #if DEBUG (got: $first)"; r=1; }
  [ "$last" = "#endif" ] || { fail "DebugFixtures.swift does not close with #endif (got: $last)"; r=1; }
  others=$(grep -rl cubbyWidgetFixture "$nat" "$rb" 2>/dev/null | grep -v '/App/DebugFixtures\.swift$' || true)
  [ -z "$others" ] || { fail "cubbyWidgetFixture outside DebugFixtures.swift: $(echo $others)"; r=1; }
  [ $r = 0 ] && ok "DebugFixtures.swift is wholly #if DEBUG and the only source naming cubbyWidgetFixture"
  return $r
}

check_stray() {   # <ios/App> <native-ios>: every copied .swift has a source, so a rename cannot leave the old one compiling
  local ios=$1 nat=$2 r=0 f pair dst src
  for pair in "App:App" "Shared:Shared" "CubbyWidgetTests:Tests" "CubbyWidget:CubbyWidget"; do
    dst=${pair%%:*}; src=${pair##*:}
    for f in "$ios/$dst"/*.swift; do
      [ -e "$f" ] || continue
      case "$dst/$(basename "$f")" in App/AppDelegate.swift|App/SceneDelegate.swift) continue ;; esac
      [ -f "$nat/$src/$(basename "$f")" ] && continue
      [ "$dst" = App ] && [ -f "$nat/$(basename "$f")" ] && continue   # native-ios/*.swift (PR #5's error-page guard) also lands in App
      { fail "stray ios/App/$dst/$(basename "$f"): no native-ios/$src/$(basename "$f") (move it aside)"; r=1; }
    done
  done
  [ $r = 0 ] && ok "no stray copied .swift"
  return $r
}

check_idempotent() {   # <project.pbxproj> <command...>: running configure again changes nothing
  local pbx=$1; shift
  local a b
  a=$(shasum "$pbx" | cut -d' ' -f1)
  "$@" >/dev/null 2>&1 || { fail "configure failed on its second run"; return 1; }
  b=$(shasum "$pbx" | cut -d' ' -f1)
  [ "$a" = "$b" ] || { fail "a second configure run changed project.pbxproj (not idempotent)"; return 1; }
  ok "configure is idempotent (project.pbxproj unchanged by a second run)"
}

check_test_log() {   # <xcodebuild test log> <exit code>
  local log=$1 rc=$2 r=0 t name
  [ "$rc" = 0 ] || { fail "xcodebuild test -scheme CubbyWidgetTests exited $rc"; r=1; }
  for t in "${TESTS[@]}"; do
    name=$(basename "$t" .swift)
    grep -q "Test Suite '$name' passed" "$log" || { fail "no \"Test Suite '$name' passed\" in the test log"; r=1; }
  done
  grep -q "Test Suite '.*' failed" "$log" && { fail "a test suite failed: $(grep -m1 "Test Suite '.*' failed" "$log")"; r=1; }
  [ $r = 0 ] && ok "XCTest: ${#TESTS[@]} suites passed (${TESTS[*]##*/})"
  return $r
}

newest_iphone() {
  xcrun simctl list devices available -j | python3 -I -c '
import json, re, sys
devs = json.load(sys.stdin)["devices"]
def ver(k):
    m = re.search(r"iOS-(\d+)-(\d+)", k)
    return (int(m.group(1)), int(m.group(2))) if m else (0, 0)
for k in sorted((k for k in devs if ".iOS-" in k), key=ver, reverse=True):
    for d in devs[k]:
        if d["name"].startswith("iPhone"):
            print(d["udid"]); sys.exit(0)
'
}

# ---- the real run -------------------------------------------------------------------------------------------------

judge() {
  echo "▸ iOS widget check ($ROOT)"
  [ -d "$IOS/App.xcodeproj" ] || { fail "no ios/App/App.xcodeproj (npx cap add ios, then ruby tools/cap_ios_configure.rb)"; return; }
  check_entitlements "$IOS/App/App.entitlements"
  check_wx_entitlements "$IOS/CubbyWidget/CubbyWidget.entitlements"
  check_membership "$IOS/App.xcodeproj" "$ROOT/native-ios"
  check_plugin "$ROOT/native-ios/App/CubbyWidgetPlugin.swift"
  check_registered "$ROOT/native-ios"
  check_scene "$IOS/App/SceneDelegate.swift"
  check_fixtures "$ROOT/native-ios" "$ROOT/tools/cap_ios_configure.rb"
  check_stray "$IOS" "$ROOT/native-ios"
  check_built_plist "$BUILT_PLIST"
  check_appex "$BUILT_APPEX"
  check_intents "$(dirname "$BUILT_PLIST")"
  check_nappy "$(dirname "$BUILT_PLIST")"
  check_idempotent "$IOS/App.xcodeproj/project.pbxproj" ruby "$ROOT/tools/cap_ios_configure.rb"
  local udid="${CUBBY_SIM_UDID:-$(newest_iphone)}" log="$OUT_DIR/widget-tests.log" rc
  [ -n "$udid" ] || { fail "no iPhone simulator for the XCTest run"; return; }
  echo "▸ xcodebuild test -scheme CubbyWidgetTests on $udid (log: $log)"
  mkdir -p "$RENDER_OUT"
  TEST_RUNNER_CUBBY_RENDER_OUT="$RENDER_OUT" xcodebuild test -project "$IOS/App.xcodeproj" -scheme CubbyWidgetTests -destination "id=$udid" \
    -derivedDataPath "$OUT_DIR/dd-tests" CODE_SIGNING_ALLOWED=NO > "$log" 2>&1
  rc=$?
  [ $rc = 0 ] || grep -E "error:|failed|XCTAssert" "$log" | head -20
  check_test_log "$log" $rc
  echo "  the render proof's PNGs (read them): $RENDER_OUT"
}

# ---- --self-test: every check must go red on its planted target --------------------------------------------------

self_test() {
  echo "▸ self-test: plant each target in a temp dir; each check must FAIL"
  local T plants=0 missed=0 saved
  T=$(mktemp -d "${TMPDIR:-/tmp}/ios-widget-selftest.XXXXXX")
  plant_red() {   # <plant name> <FAIL text it must print> <check...>: the check must fail BY NAME; its output is swallowed
    local name=$1 want=$2 out; shift 2; plants=$((plants + 1)); saved=$FAILS
    if out=$("$@" 2>&1); then echo "  MISSED $name (the check passed)"; missed=$((missed + 1))
    elif ! printf '%s\n' "$out" | grep -q "FAIL.*$want"; then echo "  MISSED $name (red, but not by \"$want\": $(printf '%s' "$out" | grep -m1 FAIL))"; missed=$((missed + 1))
    else echo "  red  $name"; fi; FAILS=$saved; }

  # entitlements
  cat > "$T/ent.plist" <<'EOF'
<plist version="1.0"><dict>
<key>com.apple.developer.applesignin</key><array><string>Default</string></array>
<key>aps-environment</key><string>production</string>
<key>com.apple.developer.associated-domains</key><array><string>applinks:little-cubby.com</string></array>
</dict></plist>
EOF
  plant_red "entitlements without the App Group" "lacks group.com.littlecubby.app" check_entitlements "$T/ent.plist"
  sed 's#</dict>#<key>com.apple.security.application-groups</key><array><string>group.com.littlecubby.app</string></array></dict>#; s#production#development#' "$T/ent.plist" > "$T/ent2.plist"
  plant_red "entitlements with aps-environment development" "lost aps-environment production" check_entitlements "$T/ent2.plist"

  # plugin
  local P="$ROOT/native-ios/App/CubbyWidgetPlugin.swift"
  grep -v 'name: "glass"' "$P" > "$T/p1.swift"; plant_red "plugin with glass dropped from pluginMethods" "no CAPPluginMethod \"glass\"" check_plugin "$T/p1.swift"
  sed 's/jsName = "CubbyWidget"/jsName = "Widget"/' "$P" > "$T/p2.swift"; plant_red "plugin jsName renamed" "jsName" check_plugin "$T/p2.swift"

  grep -v 'reloadAllTimelines' "$P" > "$T/p3.swift"; plant_red "plugin whose reload no longer reloads the widget" "reloadAllTimelines" check_plugin "$T/p3.swift"

  # the extension's entitlements and built appex
  printf '<plist version="1.0"><dict><key>com.apple.security.application-groups</key><array/></dict></plist>\n' > "$T/wx.plist"
  plant_red "extension entitlements without the App Group" "CubbyWidget.entitlements lacks" check_wx_entitlements "$T/wx.plist"
  plant_red "no appex in the simulator build" "no PlugIns/CubbyWidget.appex" check_appex "$T/nope/CubbyWidget.appex"
  mkdir -p "$T/fake.appex"; printf '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.littlecubby.app.widget</string><key>NSExtension</key><dict><key>NSExtensionPointIdentifier</key><string>com.apple.share-services</string></dict></dict></plist>\n' > "$T/fake.appex/Info.plist"
  cp "$ROOT/native-ios/CubbyWidget/PrivacyInfo.xcprivacy" "$T/fake.appex/"
  plant_red "an appex that is not a WidgetKit extension" "not a com.apple.widgetkit-extension" check_appex "$T/fake.appex"

  # the built AppIntents metadata: an App that lost the intent, then an extension that lost its two
  local Mx="$T/intents/App.app" Me="$T/intents/App.app/PlugIns/CubbyWidget.appex"
  mkdir -p "$Mx/Metadata.appintents" "$Me/Metadata.appintents"
  printf '{"actions":{}}\n' > "$Mx/Metadata.appintents/extract.actionsdata"
  printf '{"actions":{"CubbyOpenIntent":{"identifier":"CubbyOpenIntent"},"SmallConfigIntent":{"identifier":"SmallConfigIntent"},"BoardConfigIntent":{"identifier":"BoardConfigIntent"}}}\n' > "$Me/Metadata.appintents/extract.actionsdata"
  plant_red "a built App without the widget button's intent" "the built App has no CubbyOpenIntent" check_intents "$Mx"
  printf '{"actions":{"CubbyOpenIntent":{"identifier":"CubbyOpenIntent","openAppWhenRun":true}}}\n' > "$Mx/Metadata.appintents/extract.actionsdata"
  printf '{"actions":{}}\n' > "$Me/Metadata.appintents/extract.actionsdata"
  plant_red "a built extension without the button and Edit Widget intents" "appex has no SmallConfigIntent" check_intents "$Mx"
  printf '{"actions":{"CubbyOpenIntent":{"identifier":"CubbyOpenIntent"},"SmallConfigIntent":{"identifier":"SmallConfigIntent"}}}\n' > "$Me/Metadata.appintents/extract.actionsdata"
  plant_red "a built extension without the medium widget's Edit Widget intent" "appex has no BoardConfigIntent" check_intents "$Mx"
  # the extension's own catalog is a real one without the nappy
  mkdir -p "$T/nonappy/App.app"; cp "$BUILT_APPEX/Assets.car" "$T/nonappy/App.app/Assets.car" 2>/dev/null
  plant_red "a built App whose catalog lacks the nappy" "no CubbyNappy template image" check_nappy "$T/nonappy/App.app"

  mkdir -p "$T/reg/App"; cp "$ROOT/native-ios/App/CubbyPlugins.swift" "$ROOT/native-ios/App/CubbyWidgetPlugin.swift" "$T/reg/App/"
  plant_red "a root view controller that never calls registerCubbyPlugins()" "nothing calls registerCubbyPlugins" check_registered "$T/reg"

  # built Info.plist
  printf '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleName</key><string>Cubby</string><key>UIApplicationShortcutItems</key><array/></dict></plist>\n' > "$T/Info.plist"
  plant_red "a built plist with static shortcut items" "static shortcut items" check_built_plist "$T/Info.plist"
  plant_red "a missing built plist (graded nothing)" "no simulator-built App Info.plist" check_built_plist "$T/nope/Info.plist"

  # SceneDelegate: written from the real heredoc, then planted
  ruby -e 's = File.read(ARGV[0], encoding: "UTF-8"); h = s[/^SCENEDELEGATE_SRC = <<~.SWIFT.\n(.*?)\nSWIFT$/m, 1] or abort("no heredoc")
            puts h.gsub(/^  /, "")' "$ROOT/tools/cap_ios_configure.rb" > "$T/Scene.swift" || { echo "  MISSED the heredoc could not be read"; missed=$((missed + 1)); }
  check_scene "$T/Scene.swift" >/dev/null 2>&1 || { echo "  MISSED the unplanted heredoc should pass check_scene"; missed=$((missed + 1)); check_scene "$T/Scene.swift"; }
  python3 -I - "$T/Scene.swift" "$T/s1.swift" <<'PY'
import sys
s = open(sys.argv[1]).read()
a = "completionHandler(OpenRouter.tap(type:"
assert a in s
open(sys.argv[2], "w").write(s.replace(a, "_ = ApplicationDelegateProxy.shared\n        " + a, 1))
PY
  [ $? = 0 ] || { echo "  MISSED could not plant inside performActionFor"; missed=$((missed + 1)); }
  plant_red "ApplicationDelegateProxy inside performActionFor (body rule)" "the performActionFor body calls ApplicationDelegateProxy" check_scene "$T/s1.swift"
  python3 -I - "$T/Scene.swift" "$T/s2.swift" <<'PY'
import sys
s = open(sys.argv[1]).read().rstrip()
assert s.endswith("}")
open(sys.argv[2], "w").write(s[:-1] + "    private func helper(_ u: URL) { _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: u) }\n}\n")
PY
  [ $? = 0 ] || { echo "  MISSED could not plant a helper"; missed=$((missed + 1)); }
  plant_red "a third ApplicationDelegateProxy in a new helper (count rule)" "names ApplicationDelegateProxy 3 times" check_scene "$T/s2.swift"
  sed 's/^\([[:space:]]*\)OpenRouter\.openPending(web:/\1_ = (web:/' "$T/Scene.swift" > "$T/s3.swift"
  cmp -s "$T/Scene.swift" "$T/s3.swift" && { echo "  MISSED could not plant the untaken key"; missed=$((missed + 1)); }
  plant_red "sceneDidBecomeActive that never opens the held key" "no OpenRouter.openPending" check_scene "$T/s3.swift"
  sed 's/if OpenRouter.holdWidget(context.url) { continue }//' "$T/Scene.swift" > "$T/s4.swift"
  plant_red "a cold widget tap sent on to Capacitor" "no OpenRouter.holdWidget" check_scene "$T/s4.swift"
  sed 's/if OpenRouter.tapWidget(context.url, web:.*{ continue }//' "$T/Scene.swift" > "$T/s5.swift"
  plant_red "a warm widget tap sent on to Capacitor" "no OpenRouter.tapWidget" check_scene "$T/s5.swift"

  # DEBUG fixtures
  mkdir -p "$T/nat/App" "$T/nat/Shared"
  { echo 'import Foundation'; cat "$ROOT/native-ios/App/DebugFixtures.swift"; } > "$T/nat/App/DebugFixtures.swift"
  : > "$T/rb.rb"
  plant_red "code before #if DEBUG in DebugFixtures.swift" "does not open with #if DEBUG" check_fixtures "$T/nat" "$T/rb.rb"
  cp "$ROOT/native-ios/App/DebugFixtures.swift" "$T/nat/App/DebugFixtures.swift"
  check_fixtures "$T/nat" "$T/rb.rb" >/dev/null 2>&1 || { echo "  MISSED the real DebugFixtures.swift should pass"; missed=$((missed + 1)); }
  echo 'let a = ProcessInfo.processInfo.arguments.contains("-cubbyWidgetFixture")' > "$T/nat/Shared/Leak.swift"
  plant_red "cubbyWidgetFixture outside the guard, in another source" "cubbyWidgetFixture outside DebugFixtures.swift" check_fixtures "$T/nat" "$T/rb.rb"

  # stray copies
  mkdir -p "$T/ios/Shared" "$T/ios/App" "$T/nat2/Shared" "$T/nat2/App"
  : > "$T/nat2/Shared/A.swift"; : > "$T/ios/Shared/A.swift"; : > "$T/ios/App/AppDelegate.swift"
  check_stray "$T/ios" "$T/nat2" >/dev/null 2>&1 || { echo "  MISSED a clean copy should pass check_stray"; missed=$((missed + 1)); }
  : > "$T/ios/Shared/OldName.swift"
  plant_red "a stray renamed .swift left in ios/App/Shared" "stray ios/App/Shared/OldName.swift" check_stray "$T/ios" "$T/nat2"

  # idempotency
  echo a > "$T/pbx"
  plant_red "a configure that changes project.pbxproj on a second run" "not idempotent" check_idempotent "$T/pbx" bash -c "echo b >> '$T/pbx'"

  # the XCTest log
  printf "Test Suite 'BundleTests' passed\nTest Suite 'PluginTests' passed\n" > "$T/t1.log"
  plant_red "a test log missing RouterTests" "RouterTests' passed" check_test_log "$T/t1.log" 0
  : > "$T/t2.log"; for t in "${TESTS[@]}"; do echo "Test Suite '$(basename "$t" .swift)' passed" >> "$T/t2.log"; done
  grep -v "RenderTests" "$T/t2.log" > "$T/t3.log"
  plant_red "a test log missing RenderTests (the render proof)" "RenderTests' passed" check_test_log "$T/t3.log" 0
  plant_red "a nonzero xcodebuild exit" "exited 65" check_test_log "$T/t2.log" 65
  check_test_log "$T/t2.log" 0 >/dev/null 2>&1 || { echo "  MISSED a full log should pass"; missed=$((missed + 1)); }

  # target membership: needs the configured project; a copy loses Generated.swift from App
  if [ -d "$IOS/App.xcodeproj" ]; then
    mkdir -p "$T/proj" && cp -R "$IOS/App.xcodeproj" "$T/proj/"
    ruby -rxcodeproj -e 'p = Xcodeproj::Project.open(ARGV[0]); t = p.targets.find { |x| x.name == "App" }
      bf = t.source_build_phase.files.find { |f| f.file_ref && f.file_ref.display_name == "Generated.swift" } or abort("no Generated.swift in App")
      t.source_build_phase.remove_build_file(bf); p.save' "$T/proj/App.xcodeproj" \
      && plant_red "Generated.swift removed from the App target" "Generated.swift is not compiled into App" check_membership "$T/proj/App.xcodeproj" "$ROOT/native-ios" \
      || { echo "  MISSED could not plant the membership case"; missed=$((missed + 1)); }
    rm -rf "$T/proj2" && mkdir -p "$T/proj2" && cp -R "$IOS/App.xcodeproj" "$T/proj2/"
    ruby -rxcodeproj -e 'p = Xcodeproj::Project.open(ARGV[0]); t = p.targets.find { |x| x.name == "App" }
      ph = t.copy_files_build_phases.find { |x| x.dst_subfolder_spec.to_s == "13" } or abort("no embed phase")
      ph.files.dup.each { |f| ph.remove_build_file(f) }; p.save' "$T/proj2/App.xcodeproj" \
      && plant_red "CubbyWidget.appex no longer embedded in App" "not embedded in App" check_membership "$T/proj2/App.xcodeproj" "$ROOT/native-ios" \
      || { echo "  MISSED could not plant the embed case"; missed=$((missed + 1)); }
    rm -rf "$T/proj3" && mkdir -p "$T/proj3" && cp -R "$IOS/App.xcodeproj" "$T/proj3/"
    ruby -rxcodeproj -e 'p = Xcodeproj::Project.open(ARGV[0]); t = p.targets.find { |x| x.name == "CubbyWidget" } or abort("no CubbyWidget")
      t.build_configurations.each { |c| c.build_settings["IPHONEOS_DEPLOYMENT_TARGET"] = "15.0" }; p.save' "$T/proj3/App.xcodeproj" \
      && plant_red "CubbyWidget deployment target 15.0" "CubbyWidget Debug deployment target" check_membership "$T/proj3/App.xcodeproj" "$ROOT/native-ios" \
      || { echo "  MISSED could not plant the deployment case"; missed=$((missed + 1)); }
  else
    echo "  MISSED membership plant: no ios/App/App.xcodeproj to copy (configure first)"; missed=$((missed + 1))
  fi

  echo "  self-test: $((plants - missed)) of $plants plants went red"
  [ $missed = 0 ] || FAILS=$((FAILS + missed))
  # The temp dir is this script's own (mktemp above); it is kept for a look if anything was missed.
  if [ $missed = 0 ]; then rm -rf "$T"; else echo "  planted tree kept at $T"; fi
}

case "$#:${1:-}" in 0:|1:--self-test) ;; *) echo "usage: bash tools/ios_widget_check.sh [--self-test]"; exit 2 ;; esac
[ "${1:-}" = "--self-test" ] && self_test
judge
echo "IOS-WIDGET: $([ $FAILS = 0 ] && echo PASS || echo FAIL)"
[ $FAILS = 0 ]
