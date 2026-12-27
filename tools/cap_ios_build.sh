#!/bin/bash
# Build + upload the Cubby iOS app to TestFlight. Reproducible; run from the repo root.
#
# WHY THE ODD DANCE (archive unsigned -> hand-sign -> export)
# Builds 1-5 shipped BROKEN because of this exact step, so read before "simplifying" it:
#
#   1. `npx cap add ios` hardcodes CODE_SIGN_IDENTITY = "iPhone Developer" and leaves DEVELOPMENT_TEAM
#      empty. A Release archive with automatic signing therefore hunts for an *iOS App Development*
#      profile, which requires a registered device. The team has ZERO devices, so the archive fails with
#      "Your team has no devices from which to generate a provisioning profile".
#   2. The tempting workaround is CODE_SIGNING_ALLOWED=NO, and it "works" — the archive succeeds and the
#      export uploads. But it SKIPS the packaging step that embeds entitlements, so the app ships with
#      NONE. Builds 1-5 had no com.apple.developer.applesignin and no aps-environment: Sign in with Apple
#      was rejected by iOS and push could never register. Verified by dumping the signed IPA.
#   3. Forcing CODE_SIGN_IDENTITY="Apple Distribution" conflicts with automatic signing. Ad-hoc signing
#      ("-") is rejected outright by the iOS 26 SDK. Registering a device needs a UDID we don't have.
#
# So: archive unsigned (which works), then hand-sign the .app with the entitlements using the local
# DEVELOPMENT certificate, then let `-exportArchive` re-sign for distribution — it PRESERVES the
# entitlements it finds on the app. Verified end to end: the exported IPA carries both entitlements.
# The development cert is only a carrier; the shipped signature is the cloud distribution one.
#
# The App ID already has APPLE_ID_AUTH + PUSH_NOTIFICATIONS enabled, and the App Store profile grants
# com.apple.developer.applesignin — the app just has to CLAIM it.
#
# Usage:  bash tools/cap_ios_build.sh            # build + upload to TestFlight
#         bash tools/cap_ios_build.sh --local    # build + export an IPA locally, no upload
#         bash tools/cap_ios_build.sh --test     # configure + simulator checks only: no version, archive,
#                                                # sign or upload, and no App Store key needed
# Any other argument, a second argument or an empty one is refused (exit 2). Before that guard, a typo
# or a --test fell through to UPLOAD, and later `--local --test` or `"$FLAG" --test` (FLAG empty) did.
# See docs/plans/2026-07-15-native-wrapper-app-store.md
set -euo pipefail

KEY_ID="33AU4Z9QJ4"                                   # MUST be the Admin key; App-Manager cannot cloud-sign
ISSUER="6b58eca9-6e61-450a-8b7c-f49fcb03a7e6"
KEY_PATH="$HOME/.appstore-keys/AuthKey_${KEY_ID}.p8"  # never in the repo: the Worker serves the repo publicly
ARCHIVE="/tmp/Cubby.xcarchive"
DD="/tmp/cubby-dd"
OUT="/tmp/Cubby-export"
ENTITLEMENTS="ios/App/App/App.entitlements"
# The widget extension is signed with ITS OWN entitlements (the App Group only), before the app: signing the app
# seals the appex's signature inside it, so the appex must already carry its final one.
WIDGET_ENTITLEMENTS="ios/App/CubbyWidget/CubbyWidget.entitlements"
APP_GROUP="group.com.littlecubby.app"
# The first argument is checked before anything else runs: an argument this script does not know must
# never fall through to archive, export and upload (tools/native_build_scripts_check.js holds this).
MODE=${1:-}
# One argument at most, and never an empty one: only $1 was read, so `--local --test` archived, signed and
# exported, and a wrapper's `"$FLAG" --test` with FLAG empty went to the bare UPLOAD path.
[ $# -le 1 ] || { echo "✖ One argument at most, got $# ($*): use none, --local or --test"; exit 2; }
[ $# -eq 0 ] || [ -n "$MODE" ] || { echo "✖ An empty argument is not a mode: run with none to upload, or --local or --test"; exit 2; }
case "$MODE" in ''|--local|--test) ;; *) echo "✖ Unknown argument '$MODE' (use --local or --test)"; exit 2 ;; esac
LOCAL=$MODE

# >>> preflight
# What a build needs from OUTSIDE git, named before anything is built. node_modules, ios/, package.json and
# native-build/ are all gitignored, so a fresh worktree has a clean `git status` and none of them; the
# build then died one step at a time (cap copy, then configure, then numpy), twice in one evening.
# And `python3` in a plain shell is Homebrew's, which has no numpy; the icon and splash steps need
# /usr/bin's. One plain line, every gap at once, before the first build step. (tools/native_build_scripts_check.js
# runs this block on a bare folder.)
PY=$(command -v python3 || true)
MISSING=""
need() { MISSING="${MISSING:+$MISSING; }$1"; }
[ -d node_modules/@capacitor/cli ] || need "node_modules (link the main checkout's: ln -s <main>/node_modules node_modules)"
[ -f package.json ] || need "package.json"
[ -d ios/App/App.xcodeproj ] || need "ios/ (copy a built tree's ios/, or run npx cap add ios)"
[ -f native-build/GoogleService-Info.plist ] || need "native-build/GoogleService-Info.plist"
if [ "$MODE" != "--test" ]; then
  [ -f native-build/ExportOptions.plist ] || need "native-build/ExportOptions.plist"
  [ -s "$KEY_PATH" ] || need "the App Store key $KEY_PATH"
fi
{ [ -n "$PY" ] && "$PY" -c 'import numpy' >/dev/null 2>&1; } \
  || need "numpy in python3 (${PY:-no python3 found}): start with PATH=\"/usr/bin:\$PATH\""
[ -z "$MISSING" ] || { echo "✖ This folder cannot build yet. Missing: $MISSING"; exit 1; }
# <<< preflight

# --test stops before anything that signs or uploads, so it needs no App Store key.
if [ "$MODE" != "--test" ]; then
  [ -f "$KEY_PATH" ] || { echo "✖ No API key at $KEY_PATH"; exit 1; }
fi

# The offline fallback page (cap-web/, shown if the phone is offline before the app has ever loaded) is
# COPIED into the native projects by Capacitor; the build never reads cap-web/ itself. Without this step
# a build ships whatever was copied last: on 2026-11-14 the main checkout's ios/App/App/public still had
# the 🐻 the site had dropped, and no logo.png (brand verifier F1). `cap copy` copies web assets and
# capacitor.config.json only; it never touches plugins or Pods (that is `cap sync`/`update`), so the
# Meta-SDK check below still holds. Android is copied too when it exists, so the two shells stay in step.
echo "▸ Copying the offline fallback (cap-web/) into the native projects…"
npx --no-install cap copy ios
if [ -d android ]; then npx --no-install cap copy android; fi
for F in index.html error.html logo.png; do
  cmp -s "cap-web/$F" "ios/App/App/public/$F" \
    || { echo "✖ ios/App/App/public/$F is not cap-web/$F after cap copy: the build would ship a stale offline page. Stopping."; exit 1; }
done
echo "  ✓ offline fallback = cap-web/ (painted logo, no emoji bear)"

echo "▸ Configuring the Xcode project (entitlements, plist, AppDelegate, icon)…"
ruby tools/cap_ios_configure.rb
python3 tools/gen_app_icon.py
python3 tools/gen_splash.py

# Does it OPEN? Every check below inspects the archive; none runs it. 2026.46.1 passed them all and
# crashed at launch on every iPhone (iOS 27 + no UIScene adoption). Build for the newest simulator,
# launch, and stop here unless it is still running with no crash report. set -e makes red fatal.
bash tools/ios_launch_smoke.sh
# The widget plumbing (plugin, long-press routing, App Group, XCTest), its plants first: reads the smoke's build.
bash tools/ios_widget_check.sh --self-test

# --test ends here: everything below versions, archives, signs and uploads.
if [ "$MODE" = "--test" ]; then echo "▸ --test: stopping before version, archive, sign and upload"; exit 0; fi

# Does the LIVE web work with THIS binary? 2026.49.1 shipped needing what no live page sent for eight days, so every
# widget and long-press stayed empty. Stops here, before a version is stamped or anything is archived.
bash tools/ios_live_web_check.sh

# CalVer: year.ISOweek.release (founder-approved 2026-08-02). A second build in the same week:
# CUBBY_REL=2 bash tools/cap_ios_build.sh. Apple compares segments numerically, so 2027.4 > 2026.53.
VER="$(date +%G).$(date +%V | sed 's/^0//').${CUBBY_REL:-1}"
echo "▸ Version $VER (CalVer year.week.release)"

echo "▸ Archiving (unsigned — see the header for why)…"
# >>> keep-previous-build (tools/native_build_scripts_check.js runs this block on a fake archive)
# The previous archive, export and export log are never deleted (CEO, 29 Nov 2026): they are the only
# copy of what was built and uploaded last, and the log the only record of whether that upload succeeded
# (it sits beside $OUT, not in it, so it is moved on its own). Each is moved to
# ~/cubby-work/archives/<version>(<build>)-<time>, read from the archive's own Info.plist; a plist that
# cannot be read names it "unknown".
KEEP_DIR="$HOME/cubby-work/archives"
if [ -e "$ARCHIVE" ] || [ -e "$OUT" ] || [ -e "$OUT.log" ]; then
  plist_value() {
    python3 -I -c 'import plistlib, sys
try:
    d = plistlib.load(open(sys.argv[1], "rb")).get("ApplicationProperties") or {}
    print(d.get(sys.argv[2]) or "")
except Exception:
    print("")' "$ARCHIVE/Info.plist" "$1" 2>/dev/null | tr -cd 'A-Za-z0-9._-' || true
  }
  SHORT=$(plist_value CFBundleShortVersionString); BUILD=$(plist_value CFBundleVersion)
  STEM="$KEEP_DIR/${SHORT:-unknown}(${BUILD:-unknown})-$(date +%Y%m%d-%H%M%S)"
  for DEST in "$STEM.xcarchive" "$STEM.export" "$STEM.export.log"; do
    [ ! -e "$DEST" ] || { echo "✖ $DEST already exists; moving nothing. Wait a second and run again."; exit 1; }
  done
  mkdir -p "$KEEP_DIR"
  if [ -e "$ARCHIVE" ]; then mv "$ARCHIVE" "$STEM.xcarchive"; echo "  ✓ previous archive kept at $STEM.xcarchive"; fi
  if [ -e "$OUT" ]; then mv "$OUT" "$STEM.export"; echo "  ✓ previous export kept at $STEM.export"; fi
  if [ -e "$OUT.log" ]; then mv "$OUT.log" "$STEM.export.log"; echo "  ✓ previous export log kept at $STEM.export.log"; fi
fi
# <<< keep-previous-build
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$ARCHIVE" -derivedDataPath "$DD" \
  MARKETING_VERSION="$VER" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO archive \
  | grep -E "error:|ARCHIVE SUCCEEDED|ARCHIVE FAILED" || true

APP="$ARCHIVE/Products/Applications/App.app"
[ -d "$APP" ] || { echo "✖ Archive failed"; exit 1; }

# No Meta SDK in the binary, ever (tools/cap_strip_facebook.js should have run before cap sync).
FB=$(strings "$APP/App" | grep -ci fbsdk || true)
[ "$FB" = "0" ] || { echo "✖ $FB fbsdk strings in the binary — Meta's SDK got linked. Run tools/cap_strip_facebook.js + cap sync and rebuild."; exit 1; }
echo "  ✓ 0 fbsdk strings"

# The whole point of this script. Without it the entitlements are silently absent (builds 1-5).
IDENTITY=$(security find-identity -v -p codesigning | grep -m1 "Apple Development" | awk '{print $2}')
[ -n "$IDENTITY" ] || { echo "✖ No local signing certificate. Open Xcode once and sign in, or create one."; exit 1; }
APPEX="$APP/PlugIns/CubbyWidget.appex"
[ -d "$APPEX" ] || { echo "✖ No PlugIns/CubbyWidget.appex in the archived app: the widget would not ship. Stopping."; exit 1; }
[ -f "$WIDGET_ENTITLEMENTS" ] || { echo "✖ No $WIDGET_ENTITLEMENTS (run ruby tools/cap_ios_configure.rb)"; exit 1; }
echo "▸ Embedding entitlements (hand-signing with $IDENTITY): the widget extension first, then the app…"
codesign --force --sign "$IDENTITY" --entitlements "$WIDGET_ENTITLEMENTS" --generate-entitlement-der "$APPEX"
codesign --force --sign "$IDENTITY" --entitlements "$ENTITLEMENTS" --generate-entitlement-der "$APP"

# Fail loudly rather than ship another entitlement-less build.
for KEY in "com.apple.developer.applesignin" "aps-environment"; do
  codesign -d --entitlements :- "$APP" 2>/dev/null | grep -q "$KEY" \
    || { echo "✖ $KEY missing from the archived app — the whole reason this script exists. Stopping."; exit 1; }
done
# Presence is not enough. The archive is hand-signed with the literal entitlements file above, which
# BYPASSES the production substitution Xcode normally does on export, so whatever value sits in that
# file is what ships. A build carrying aps-environment=development gets a DEVELOPMENT APNs token,
# which the production APNs servers reject: push then fails silently on every TestFlight and App
# Store install, with nothing in the app to say so. The loop above only ever proved the KEY was
# present, which is exactly the hole this closes.
APS="$(codesign -d --entitlements :- "$APP" 2>/dev/null | tr -d ' \n' | sed -n 's/.*<key>aps-environment<\/key><string>\([a-z]*\)<\/string>.*/\1/p')"
[ "$APS" = "production" ] \
  || { echo "✖ aps-environment is '${APS:-unreadable}', not 'production' — push would be dead on TestFlight and the App Store. Stopping."; exit 1; }
echo "  ✓ applesignin + aps-environment=production embedded"
# The widget reads only what the app writes into the App Group: both signatures must carry it, or the widget
# shows the wordmark forever. Nothing may still read $(AppIdentifierPrefix): the files are signed as written.
for B in "$APP" "$APPEX"; do
  ENT="$(codesign -d --entitlements :- "$B" 2>/dev/null)"
  echo "$ENT" | grep -q "$APP_GROUP" || { echo "✖ $(basename "$B") is not signed with $APP_GROUP. Stopping."; exit 1; }
  if echo "$ENT" | grep -q 'AppIdentifierPrefix'; then echo "✖ $(basename "$B") carries an unexpanded AppIdentifierPrefix. Stopping."; exit 1; fi
done
codesign --verify --strict "$APPEX" || { echo "✖ CubbyWidget.appex signature does not verify. Stopping."; exit 1; }
# App Store refuses an extension whose versions are not the app's, and this one must be a WidgetKit extension.
for K in CFBundleShortVersionString CFBundleVersion; do
  A=$(/usr/libexec/PlistBuddy -c "Print :$K" "$APP/Info.plist" 2>/dev/null || true)
  X=$(/usr/libexec/PlistBuddy -c "Print :$K" "$APPEX/Info.plist" 2>/dev/null || true)
  [ -n "$A" ] && [ "$A" = "$X" ] || { echo "✖ CubbyWidget.appex $K '$X' is not the app's '$A'. Stopping."; exit 1; }
done
XP=$(/usr/libexec/PlistBuddy -c "Print :NSExtension:NSExtensionPointIdentifier" "$APPEX/Info.plist" 2>/dev/null || true)
[ "$XP" = "com.apple.widgetkit-extension" ] || { echo "✖ CubbyWidget.appex extension point is '$XP'. Stopping."; exit 1; }
XB=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$APPEX/Info.plist" 2>/dev/null || true)
[ "$XB" = "com.littlecubby.app.widget" ] || { echo "✖ CubbyWidget.appex bundle id is '$XB'. Stopping."; exit 1; }
plutil -lint "$APPEX/PrivacyInfo.xcprivacy" >/dev/null 2>&1 || { echo "✖ CubbyWidget.appex has no PrivacyInfo.xcprivacy. Stopping."; exit 1; }
echo "  ✓ CubbyWidget.appex signed first: App Group on both, versions equal the app's, widgetkit-extension"

if [ "$LOCAL" = "--local" ]; then
  cat > /tmp/ExportLocal.plist <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>export</string>
  <key>teamID</key><string>F5NVQV7NVB</string>
  <key>signingStyle</key><string>automatic</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
EOF
  # Automatic signing resolves one App Store profile per bundle id (com.littlecubby.app and com.littlecubby.app.widget)
  # with -allowProvisioningUpdates; both App IDs need the App Group on the portal first (founder step).
  PLIST=/tmp/ExportLocal.plist
else
  PLIST=native-build/ExportOptions.plist   # destination: upload -> no local IPA is written (normal)
fi

echo "▸ Exporting (re-signs for distribution, preserving the entitlements)…"
# The old `| grep … || true` printed EXPORT FAILED and still exited 0, so 2026-11-15's agreement-expired
# failure looked like a finished build. Keep the whole log and fail unless it says it succeeded.
EXPORT_LOG="$OUT.log"
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportOptionsPlist "$PLIST" \
  -allowProvisioningUpdates \
  -authenticationKeyPath "$KEY_PATH" -authenticationKeyID "$KEY_ID" -authenticationKeyIssuerID "$ISSUER" \
  -exportPath "$OUT" > "$EXPORT_LOG" 2>&1 || true
grep -E "error|Upload succeeded|EXPORT SUCCEEDED|EXPORT FAILED" "$EXPORT_LOG" || true
# "Redundant Binary Upload ... build number 'N'" (code 90189) means the PRIOR upload SUCCEEDED --
# manageAppVersionAndBuildNumber auto-bumps. Check with node tools/asc.js builds before rebuilding.
grep -qE "EXPORT SUCCEEDED|Upload succeeded" "$EXPORT_LOG" \
  || { echo "✖ Export/upload did not succeed (full log: $EXPORT_LOG). Nothing new reached TestFlight."; exit 1; }
if [ "$LOCAL" = "--local" ]; then
  # The exported IPA must still hold the widget, re-signed for distribution with its App Group.
  IPA=$(ls "$OUT"/*.ipa 2>/dev/null | head -1)
  [ -n "$IPA" ] || { echo "✖ No IPA in $OUT"; exit 1; }
  UNZ="$OUT/ipa-check"; mkdir -p "$UNZ"; unzip -q -o "$IPA" -d "$UNZ"
  [ -d "$UNZ/Payload/App.app/PlugIns/CubbyWidget.appex" ] || { echo "✖ The IPA has no Payload/App.app/PlugIns/CubbyWidget.appex"; exit 1; }
  codesign -d --entitlements :- "$UNZ/Payload/App.app/PlugIns/CubbyWidget.appex" 2>/dev/null | grep -q "$APP_GROUP" \
    || { echo "✖ The exported CubbyWidget.appex lost $APP_GROUP"; exit 1; }
  echo "  ✓ IPA holds CubbyWidget.appex, still signed with $APP_GROUP"
fi
echo "▸ Done. Verify the build state with: node tools/asc.js builds"
