#!/usr/bin/env ruby
# Configure the generated iOS Xcode project for Cubby. Idempotent: safe to re-run.
#
# WHY THIS EXISTS
# `ios/` is gitignored (the Cloudflare Worker serves the whole repo, so the native project stays local)
# and is regenerated with `npx cap add ios`. Anything done by hand in Xcode is therefore LOST on the
# next regen. Every non-default project setting Cubby needs lives here instead, so a fresh machine can
# reproduce the exact build. Run after `npx cap sync ios`.
#
# What it does:
#   1. Bundles GoogleService-Info.plist as a resource. Without it FirebaseApp.configure() crashes on
#      launch, and native Google/Apple sign-in (the only sign-in that works in a WKWebView) can't run.
#   2. Adds the Sign in with Apple entitlement. Required by App Review 4.8 whenever Google sign-in is
#      offered, and it's the smoothest path on iOS anyway (Face ID, no account picker).
#   3. Declares WKAppBoundDomains. WKWebView does NOT expose Service Workers unless the app declares
#      app-bound domains, and Cubby's SW is what makes the PWA launch instantly and work offline — so
#      without this the wrapper is strictly worse than the website it wraps. The side effect is that the
#      webview may not navigate outside the listed domains, which we can now afford: sign-in is native
#      (no accounts.google.com in the webview) and articles/off-site links open in a separate process
#      (Browser.open / the system browser). Must be paired with
#      ios.limitsNavigationsToAppBoundDomains=true in capacitor.config.json, or script injection is
#      restricted and the Capacitor bridge itself breaks.
#   4. Patches AppDelegate.swift: FirebaseApp.configure() (nothing Firebase-native works without it) and
#      the Auth.auth().canHandle(url) guard that @capacitor-firebase/authentication REQUIRES when it is
#      used alongside @capacitor-firebase/messaging (both hook the URL/APNs delegates; without the guard
#      the auth callback URL is swallowed by the messaging plugin and sign-in never completes).
#   5. Re-applies the REVERSED_CLIENT_ID URL scheme that Google Sign-In needs to hand control back to
#      the app, read straight out of GoogleService-Info.plist.
#   6. Adopts the UIScene lifecycle: writes SceneDelegate.swift, declares UIApplicationSceneManifest and
#      compiles the delegate into the App target. An app built with the iOS 27 SDK that has no scene
#      manifest is KILLED at launch by UIKit itself (EXC_BREAKPOINT in
#      _UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption). TestFlight 2026.46.1 died that
#      way on every iPhone, because `npx cap add ios` (Capacitor 8.4) still generates an app-delegate-
#      only project. Under scenes, links arrive at the scene delegate, not the app delegate, so it
#      forwards them the same way (Firebase Auth first, then Capacitor). tools/ios_launch_smoke.sh is
#      the gate: cap_ios_build.sh refuses to upload a build that does not stay running on a simulator.
#   7. Compiles native-ios/App/CubbyLaunch.swift (tracked) into the App target, and the scene delegate
#      arms it: a NATIVE 8 s timeout on the launch screen that also gives touches back, whatever the web
#      does (launchAutoHide is false, so before this every hide was JavaScript and a page that never ran
#      froze the app on the bear), and the window's real safe areas for the page's own splash.
#   8. Bundles the privacy manifest. Apple requires PrivacyInfo.xcprivacy in the app (tracking, collected
#      data types, required-reason APIs). The tracked source is native-ios/PrivacyInfo.xcprivacy, because
#      ios/ is regenerated; it is copied in on every run and added to Copy Bundle Resources.
#      tools/privacy_manifest_check.js gates it; tools/ios_launch_smoke.sh asserts it is in the built .app.
#   9. Shows the bundled error page (cap-web/error.html) only for a real failure. Capacitor's
#      server.errorPath fires on cancelled loads too (-999: a sign-in or invite link interrupting the first
#      load), which stranded a parent on a false error page and dropped the link, so errorPath is off and
#      native-ios/CubbyBridgeViewController.swift (the storyboard's root, set here) asks
#      native-ios/CubbyLoadFailure.swift instead. tools/native_error_page_check.js gates it.
#   W. (widgets-native block, below) The home-screen widget plumbing without the widget UI yet: App.entitlements
#      gains the App Group group.com.littlecubby.app; native-ios/App, native-ios/Shared, native-ios/Tests and
#      native-ios/CubbyWidget/Generated.swift are copied in (overwriting, never deleting); the root view controller
#      calls registerCubbyPlugins() (native-ios/App/CubbyPlugins.swift; step 9 makes CubbyBridgeViewController the
#      storyboard's root); the hostless CubbyWidgetTests target
#      and its shared scheme compile Shared + Generated.swift + the tests. Signed builds need the App Group enabled
#      on the App ID first (founder step); simulator builds do not.
#   X. (widget-extension block, below) The CubbyWidget extension itself: one small widget (cubby.small). Target
#      CubbyWidget, bundle id com.littlecubby.app.widget, iOS 17.0 (the App stays 15.0), its own entitlements (the
#      App Group only), Info.plist and privacy manifest from native-ios/CubbyWidget, SWIFT_ACTIVE_COMPILATION_CONDITIONS
#      with CUBBY_WIDGET_EXT, compiling Shared + native-ios/CubbyWidget/*.swift, embedded in the App by an "Embed
#      Foundation Extensions" phase with a target dependency. Its versions are the App's. The App compiles only
#      Generated.swift from native-ios/CubbyWidget; the tests compile every file there but CubbyWidgetBundle.swift
#      (the @main). A widget tap reaches SceneDelegate as a URL context and goes through OpenRouter's widget slot.
#
# Requires: gem install --user-install xcodeproj
# See docs/plans/2026-07-15-native-wrapper-app-store.md

require 'xcodeproj'
require 'fileutils'

TEAM_ID = 'F5NVQV7NVB'
ROOT = File.expand_path('..', __dir__)
PROJ = File.join(ROOT, 'ios', 'App', 'App.xcodeproj')
APP_DIR = File.join(ROOT, 'ios', 'App', 'App')
# The plist is founder-downloaded from the Firebase console and lives in gitignored native-build/,
# so it never reaches the publicly-served repo.
PLIST_SRC = File.join(ROOT, 'native-build', 'GoogleService-Info.plist')
PLIST_DST = File.join(APP_DIR, 'GoogleService-Info.plist')
ENTITLEMENTS = File.join(APP_DIR, 'App.entitlements')
SCENEDELEGATE = File.join(APP_DIR, 'SceneDelegate.swift')
LAUNCH_SRC = File.join(ROOT, 'native-ios', 'App', 'CubbyLaunch.swift')
LAUNCH_DST = File.join(APP_DIR, 'CubbyLaunch.swift')
PRIVACY_SRC = File.join(ROOT, 'native-ios', 'PrivacyInfo.xcprivacy')
PRIVACY_DST = File.join(APP_DIR, 'PrivacyInfo.xcprivacy')
NATIVE_SWIFT = %w[CubbyLoadFailure.swift CubbyBridgeViewController.swift]
STORYBOARD = File.join(APP_DIR, 'Base.lproj', 'Main.storyboard')
CAP_ROOT_VC = 'customClass="CAPBridgeViewController" customModule="Capacitor"'
CUBBY_ROOT_VC = 'customClass="CubbyBridgeViewController" customModule="App" customModuleProvider="target"'
SCENE_CONFIG = 'Default Configuration'
# Xcode expands $(PRODUCT_MODULE_NAME) in Info.plist at build time (to "App"), the same way it expands
# $(PRODUCT_BUNDLE_IDENTIFIER). A bare "SceneDelegate" would not resolve: Swift classes are module-qualified.
SCENE_CLASS = '$(PRODUCT_MODULE_NAME).SceneDelegate'
SCENEDELEGATE_SRC = <<~'SWIFT'
  // GENERATED by tools/cap_ios_configure.rb. Edits here are lost on the next run; change that script.
  //
  // iOS 27 kills an app built with the iOS 27 SDK at launch unless it adopts the UIScene lifecycle
  // (TestFlight 2026.46.1 died that way). Main.storyboard still builds the window and the
  // CAPBridgeViewController (UISceneStoryboardFile in Info.plist); this class only receives the scene.
  import UIKit
  import Capacitor
  import FirebaseAuth

  class SceneDelegate: UIResponder, UIWindowSceneDelegate {

      var window: UIWindow?

      func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
          guard let windowScene = scene as? UIWindowScene else { return }
          // Plugins (SplashScreen) still look for UIApplication.shared.delegate?.window first.
          if let appDelegate = UIApplication.shared.delegate as? AppDelegate {
              appDelegate.window = window
          }
          // The launch screen's native 8 s timeout (touches back too) and the page's real safe areas.
          CubbyLaunch.arm(windowScene)
          // A link that LAUNCHES the app arrives here, never in openURLContexts or continue below.
          // >>> widget (cold): a small widget's tap is held (OpenRouter's widget slot), then opened once the scene is
          // active; it never reaches Capacitor. Every other URL goes on exactly as before.
          for context in connectionOptions.urlContexts {
              if OpenRouter.holdWidget(context.url) { continue }
              open(context)
          }
          // <<< widget (cold)
          for activity in connectionOptions.userActivities {
              forward(activity)
          }
          // >>> shortcuts (cold): a long-press item that LAUNCHES the app is held, then opened once the scene is active.
          if let item = connectionOptions.shortcutItem {
              OpenRouter.hold(type: item.type)
          }
          // <<< shortcuts (cold)
      }

      // Custom-scheme links while running (the app delegate's application(_:open:options:) under scenes).
      // >>> widget (warm): a small widget's tap (its widgetURL arrives here) is routed by OpenRouter, rebuilt from a
      // validated baby id: the page's cubbyOpenLink, else one load. Never Capacitor's proxy, so no lastURL, no reload loop.
      func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
          for context in URLContexts {
              if OpenRouter.tapWidget(context.url, web: { [weak self] in CubbyWebRunner(window: self?.window) }, later: Self.later) { continue }
              open(context)
          }
      }
      // <<< widget (warm)

      // Universal links while running, e.g. the sign-in link from the email.
      func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
          forward(userActivity)
      }

      // >>> shortcuts: the long-press menu (native-ios/Shared/OpenRouter.swift). Neither path calls Capacitor's
      // app-delegate proxy, so the tap never becomes lastURL and no reload can replay it.
      // Warm: the app was running; the page routes it, else one load of the rebuilt URL.
      func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
          completionHandler(OpenRouter.tap(type: shortcutItem.type, web: { [weak self] in CubbyWebRunner(window: self?.window) }, later: Self.later))
      }

      // Cold: the item held in willConnectTo, taken once (the slot is emptied before it is opened). With no web view
      // yet it is held again and retried shortly, three tries in all.
      func sceneDidBecomeActive(_ scene: UIScene) {
          OpenRouter.openPending(web: { [weak self] in CubbyWebRunner(window: self?.window) }, later: Self.later)
          OpenRouter.openPendingWidget(web: { [weak self] in CubbyWebRunner(window: self?.window) }, later: Self.later)
      }

      private static func later(_ retry: @escaping () -> Void) {
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: retry)
      }
      // <<< shortcuts

      private func open(_ context: UIOpenURLContext) {
          let url = context.url
          // Same order as AppDelegate: Firebase Auth first, or @capacitor-firebase/messaging swallows the
          // auth callback URL and sign-in hangs.
          if Auth.auth().canHandle(url) {
              return
          }
          var options: [UIApplication.OpenURLOptionsKey: Any] = [:]
          if let source = context.options.sourceApplication {
              options[.sourceApplication] = source
          }
          if let annotation = context.options.annotation {
              options[.annotation] = annotation
          }
          options[.openInPlace] = context.options.openInPlace
          _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: options)
      }

      private func forward(_ activity: NSUserActivity) {
          _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: activity, restorationHandler: { _ in })
      }
  }
SWIFT

abort("✖ No Xcode project at #{PROJ}\n  Run: npx cap add ios && npx cap sync ios") unless File.exist?(PROJ)

unless File.exist?(PLIST_DST)
  abort("✖ Missing GoogleService-Info.plist.\n  Put it at native-build/GoogleService-Info.plist\n  (Firebase console -> project little-log-a9caa -> iOS app com.littlecubby.app -> download)") unless File.exist?(PLIST_SRC)
  FileUtils.cp(PLIST_SRC, PLIST_DST)
  puts '✓ Copied GoogleService-Info.plist into the app'
end

# Always (re)write, so a changed entitlement can never be left behind by an `unless File.exist?` guard.
# `aps-environment` is what actually turns on push: without it FirebaseMessaging fails registration with
# "no valid aps-environment entitlement string found" and no APNs token is ever issued, no matter what
# key is uploaded to Firebase.
#
# It says `production`, and the reasoning that used to sit here is worth keeping because it is right
# in general and wrong HERE: "development is fine, Apple rewrites it to production when it re-signs
# for distribution." That is true of the ordinary Xcode export. It is not true of this build, which
# deliberately hand-signs the .app with `codesign --entitlements` using this exact file and then lets
# -exportArchive PRESERVE what it finds (see the header of tools/cap_ios_build.sh for why that dance
# exists). Nothing rewrites it, so whatever this file says is what ships. `development` therefore
# shipped in build 9, and production APNs rejects a development token: push was dead on arrival for
# every TestFlight and App Store install, silently, because the app still reports success locally.
# cap_ios_build.sh now asserts the VALUE after signing, so this cannot regress unnoticed.
#
# Caveat for a future --local install onto a device with a DEVELOPMENT profile: that pairing wants
# `development`. Both paths this script actually produces (TestFlight upload, and --local export) are
# signed for distribution, so production is the correct value for both.
File.write(ENTITLEMENTS, <<~PLIST)
  <?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <plist version="1.0">
  <dict>
  	<key>com.apple.developer.applesignin</key>
  	<array>
  		<string>Default</string>
  	</array>
  	<key>aps-environment</key>
  	<string>production</string>
  	<key>com.apple.developer.associated-domains</key>
  	<array>
  		<string>applinks:little-cubby.com</string>
  	</array>
  </dict>
  </plist>
PLIST
puts '✓ Wrote App.entitlements (Sign in with Apple + push + universal links)'
# >>> widgets-native: App Group (the shared container the widget reads; every clear empties it)
APP_GROUP = 'group.com.littlecubby.app'
system('/usr/libexec/PlistBuddy', '-c', 'Add :com.apple.security.application-groups array', ENTITLEMENTS, out: File::NULL)
system('/usr/libexec/PlistBuddy', '-c', "Add :com.apple.security.application-groups:0 string #{APP_GROUP}", ENTITLEMENTS, out: File::NULL)
abort("✖ App.entitlements lacks #{APP_GROUP} after the write") unless File.read(ENTITLEMENTS).include?("<string>#{APP_GROUP}</string>")
puts "✓ App.entitlements: App Group #{APP_GROUP}"
# <<< widgets-native: App Group

# WKAppBoundDomains: the Service Worker / offline unlock (see header). Applied with PlistBuddy because
# `npx cap add ios` regenerates Info.plist.
INFO = File.join(APP_DIR, 'Info.plist')
DOMAINS = ['little-cubby.com']
pb = '/usr/libexec/PlistBuddy'
if File.exist?(INFO)
  system(pb, '-c', 'Delete :WKAppBoundDomains', INFO, out: File::NULL, err: File::NULL)
  system(pb, '-c', 'Add :WKAppBoundDomains array', INFO)
  DOMAINS.each_with_index { |d, i| system(pb, '-c', "Add :WKAppBoundDomains:#{i} string #{d}", INFO) }

  # Google Sign-In returns to the app through this custom URL scheme. Read from the plist rather than
  # hardcoded so a re-downloaded GoogleService-Info.plist can never silently desync it.
  rev = `#{pb} -c "Print :REVERSED_CLIENT_ID" "#{PLIST_DST}" 2>/dev/null`.strip
  abort('✖ No REVERSED_CLIENT_ID in GoogleService-Info.plist — Google sign-in cannot return to the app') if rev.empty?
  system(pb, '-c', 'Delete :CFBundleURLTypes', INFO, out: File::NULL, err: File::NULL)
  system(pb, '-c', 'Add :CFBundleURLTypes array', INFO)
  system(pb, '-c', 'Add :CFBundleURLTypes:0 dict', INFO)
  system(pb, '-c', 'Add :CFBundleURLTypes:0:CFBundleURLSchemes array', INFO)
  system(pb, '-c', "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string #{rev}", INFO)

  # The name iOS puts on its own sheets. `npx cap add ios` leaves CFBundleName as $(PRODUCT_NAME), which
  # is "App", and the system sheet before Google sign-in read "App" Wants to Use "google.com" to Sign In
  # (device test, 16 Nov 2026), although the home screen said Cubby (CFBundleDisplayName). Both say Cubby.
  # PRODUCT_NAME itself stays App: the Swift module, App.SceneDelegate and the storyboard depend on it.
  APP_NAME = 'Cubby'
  %w[CFBundleName CFBundleDisplayName].each do |k|
    system(pb, '-c', "Delete :#{k}", INFO, out: File::NULL, err: File::NULL)
    system(pb, '-c', "Add :#{k} string #{APP_NAME}", INFO)
  end

  # Cubby only uses the OS's standard HTTPS/TLS, so declare it and skip the export-compliance prompt
  # on every upload.
  system(pb, '-c', 'Delete :ITSAppUsesNonExemptEncryption', INFO, out: File::NULL, err: File::NULL)
  system(pb, '-c', 'Add :ITSAppUsesNonExemptEncryption bool false', INFO)

  # iOS KILLS the app instantly if it touches the camera/photo library without a usage string. The app
  # has photo upload + video capture, so these are required, not optional.
  # NOTE: no apostrophes. PlistBuddy parses its own -c string and dies on one ("Parse Error: Unclosed
  # Quotes") — and it FAILS SILENTLY, so the key is simply absent and the app crashes on first use.
  # That is exactly how NSPhotoLibraryUsageDescription went missing once already; the check below is
  # what turns a silent miss into a loud one.
  USAGE = {
    'NSCameraUsageDescription' => 'Cubby uses the camera so you can add a photo to a moment.',
    'NSPhotoLibraryUsageDescription' => 'Cubby needs your photo library so you can add photos to your moments and keepsakes.',
    'NSPhotoLibraryAddUsageDescription' => 'Cubby saves the keepsakes and photos you create back to your photo library.',
    'NSMicrophoneUsageDescription' => 'Cubby uses the microphone when you record a moment, and for voice logging.',
    'NSSpeechRecognitionUsageDescription' => 'Cubby uses speech recognition so you can log a feed or a nap by speaking.'
  }.freeze
  USAGE.each do |key, val|
    abort("✖ #{key} contains an apostrophe; PlistBuddy will drop it silently. Reword it.") if val.include?("'")
    system(pb, '-c', "Delete :#{key}", INFO, out: File::NULL, err: File::NULL)
    system(pb, '-c', "Add :#{key} string #{val}", INFO)
  end

  # 6. The scene manifest (see header). One window scene, built from Main.storyboard exactly as the
  # app-delegate lifecycle built it, so CAPBridgeViewController is still the root.
  system(pb, '-c', 'Delete :UIApplicationSceneManifest', INFO, out: File::NULL, err: File::NULL)
  [
    'Add :UIApplicationSceneManifest dict',
    'Add :UIApplicationSceneManifest:UIApplicationSupportsMultipleScenes bool false',
    'Add :UIApplicationSceneManifest:UISceneConfigurations dict',
    'Add :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication array',
    'Add :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0 dict',
    "Add :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneConfigurationName string #{SCENE_CONFIG}",
    "Add :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneDelegateClassName string #{SCENE_CLASS}",
    'Add :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneStoryboardFile string Main'
  ].each { |cmd| system(pb, '-c', cmd, INFO) }

  abort('✖ Info.plist is malformed after the edits') unless system('plutil', '-lint', INFO, out: File::NULL)

  # Verify every key actually landed. PlistBuddy reports failures on stdout and still exits 0.
  written = `plutil -p "#{INFO}"`
  missing = (USAGE.keys + ['WKAppBoundDomains', 'CFBundleURLTypes']).reject { |k| written.include?(k) }
  abort("✖ Info.plist keys missing after write: #{missing.join(', ')}") unless missing.empty?
  abort('✖ Google URL scheme did not land in Info.plist') unless written.include?(rev)
  # Read the scene class back by its exact path: a near miss here is a launch crash on every iPhone.
  scene_cls = `#{pb} -c "Print :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneDelegateClassName" "#{INFO}" 2>/dev/null`.strip
  abort("✖ Scene manifest did not land in Info.plist (got #{scene_cls.inspect}); iOS 27 kills the app at launch without it") unless scene_cls == SCENE_CLASS
  %w[CFBundleName CFBundleDisplayName].each do |k|
    got = `#{pb} -c "Print :#{k}" "#{INFO}" 2>/dev/null`.strip
    abort("✖ #{k} is #{got.inspect}, not #{APP_NAME.inspect}: iOS would name the app that on its own sheets") unless got == APP_NAME
  end
  puts "✓ Info.plist: name #{APP_NAME}, WKAppBoundDomains=#{DOMAINS.join(',')}, Google URL scheme, encryption + usage strings, scene manifest"
end

# 6. The scene delegate itself. Always rewritten (like App.entitlements) so a fix here always ships.
File.write(SCENEDELEGATE, SCENEDELEGATE_SRC)
# 7. Always recopied, for the same reason; the scene delegate above calls it, so it cannot be missing.
abort("✖ Missing #{LAUNCH_SRC}") unless File.exist?(LAUNCH_SRC)
FileUtils.cp(LAUNCH_SRC, LAUNCH_DST)
puts '✓ Copied CubbyLaunch.swift (native launch-screen timeout, safe areas for the page)'
puts '✓ Wrote SceneDelegate.swift (UIScene lifecycle; links forwarded to Firebase Auth, then Capacitor)'

# AppDelegate.swift is regenerated by `npx cap add ios`, so these two edits must live here or native
# sign-in silently dies on the next regen.
APPDELEGATE = File.join(APP_DIR, 'AppDelegate.swift')
if File.exist?(APPDELEGATE)
  src = File.read(APPDELEGATE)
  before = src.dup

  # Check each import on its own: a combined guard silently skipped FirebaseAuth when FirebaseCore was
  # already present, leaving Auth.auth() unresolved (a compile error, or worse a stale working build).
  %w[FirebaseCore FirebaseAuth].each do |mod|
    next if src.match?(/^import #{mod}$/)
    src.sub!(/^import Capacitor$/, "import Capacitor\nimport #{mod}")
  end

  unless src.include?('FirebaseApp.configure()')
    src.sub!(/(func application\(_ application: UIApplication, didFinishLaunchingWithOptions[^\n]*\n)/) do
      "#{$1}        // Nothing Firebase-native (incl. the only sign-in that works in a WKWebView) runs without this.\n        FirebaseApp.configure()\n"
    end
  end

  # REQUIRED because we ship @capacitor-firebase/authentication AND @capacitor-firebase/messaging: both
  # hook the URL/APNs delegates, and without this guard the auth callback URL is swallowed by messaging
  # and sign-in never completes. Documented in the auth plugin's README.
  unless src.include?('Auth.auth().canHandle(url)')
    src.sub!(/(func application\(_ app: UIApplication, open url: URL, options: \[UIApplication\.OpenURLOptionsKey: Any\] = \[:\]\) -> Bool \{\n)/) do
      "#{$1}        // Must run before Capacitor's proxy: @capacitor-firebase/messaging would otherwise swallow\n        // the auth callback URL and sign-in would hang forever.\n        if Auth.auth().canHandle(url) {\n            return true\n        }\n"
    end
  end

  if src == before
    puts '· AppDelegate.swift already patched'
  else
    File.write(APPDELEGATE, src)
    puts '✓ AppDelegate.swift: FirebaseApp.configure() + Auth.auth().canHandle(url)'
  end
  %w[FirebaseCore FirebaseAuth].each do |mod|
    abort("✖ AppDelegate.swift is missing `import #{mod}` — Capacitor changed the template. Fix this script.") unless src.match?(/^import #{mod}$/)
  end
  ['FirebaseApp.configure()', 'Auth.auth().canHandle(url)'].each do |needle|
    abort("✖ AppDelegate.swift patch did not apply (#{needle}) — Capacitor changed the template. Fix this script.") unless src.include?(needle)
  end
end

# >>> widgets-native: copy native-ios in, overwriting and never deleting (ios_widget_check.sh fails a stray .swift)
WN_IOS = File.join(ROOT, 'ios', 'App')
WN_COPIES = [   # [source dir, glob, destination dir]
  ['native-ios/App', '*.swift', File.join(WN_IOS, 'App')],
  ['native-ios/Shared', '*.swift', File.join(WN_IOS, 'Shared')],
  ['native-ios/Tests', '*.swift', File.join(WN_IOS, 'CubbyWidgetTests')],
  ['native-ios/CubbyWidget', '*.swift', File.join(WN_IOS, 'CubbyWidget')]   # the App compiles only Generated.swift of these
].freeze
wn_copied = Hash.new { |h, k| h[k] = [] }
WN_COPIES.each do |src, glob, dst|
  FileUtils.mkdir_p(dst)
  Dir.glob(File.join(ROOT, src, glob)).sort.each do |f|
    to = File.join(dst, File.basename(f))
    FileUtils.cp(f, to) unless File.exist?(to) && FileUtils.compare_file(f, to)
    wn_copied[dst] << to
  end
  abort("✖ Nothing copied from #{src}") if wn_copied[dst].empty?
end
puts "✓ Copied native-ios (#{wn_copied.values.flatten.size} Swift files)"
# The long-press menu's nappy is the app's own glyph, written from app/index.html into the APP's asset catalog (the
# system reads a shortcut's template image from the app), and into the hostless tests' own, so they can draw it.
[File.join(WN_IOS, 'App', 'Assets.xcassets'), File.join(WN_IOS, 'CubbyWidgetTests', 'Assets.xcassets')].each do |catalog|
  FileUtils.mkdir_p(catalog)
  info = File.join(catalog, 'Contents.json')
  File.write(info, %({\n  "info" : { "author" : "xcode", "version" : 1 }\n}\n)) unless File.exist?(info)
  system('python3', File.join(ROOT, 'tools', 'gen_widget_nappy.py'), catalog, out: File::NULL) or
    abort("✖ tools/gen_widget_nappy.py could not write CubbyNappy into #{catalog}")
end
# <<< widgets-native: copy

# >>> widget-extension: the extension's Info.plist and privacy manifest (tracked), and its entitlements (written here,
# like App.entitlements, so a changed entitlement can never be left behind)
WX_NAME = 'CubbyWidget'
WX_BUNDLE = 'com.littlecubby.app.widget'
WX_DIR = File.join(WN_IOS, WX_NAME)
WX_MAIN = 'CubbyWidgetBundle.swift'   # @main: the extension only, never the hostless tests
WX_ENTITLEMENTS = File.join(WX_DIR, "#{WX_NAME}.entitlements")
%w[Info.plist PrivacyInfo.xcprivacy].each do |name|
  src = File.join(ROOT, 'native-ios', WX_NAME, name)
  abort("✖ Missing #{src}") unless File.exist?(src)
  abort("✖ #{src} does not lint") unless system('plutil', '-lint', src, out: File::NULL)
  dst = File.join(WX_DIR, name)
  FileUtils.cp(src, dst) unless File.exist?(dst) && FileUtils.compare_file(src, dst)
end
wx_ent = <<~PLIST
  <?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <plist version="1.0">
  <dict>
  	<key>com.apple.security.application-groups</key>
  	<array>
  		<string>#{APP_GROUP}</string>
  	</array>
  </dict>
  </plist>
PLIST
File.write(WX_ENTITLEMENTS, wx_ent) unless File.exist?(WX_ENTITLEMENTS) && File.read(WX_ENTITLEMENTS) == wx_ent
abort("✖ #{WX_NAME}.entitlements lacks #{APP_GROUP}") unless File.read(WX_ENTITLEMENTS).include?("<string>#{APP_GROUP}</string>")
puts "✓ #{WX_NAME}: Info.plist, PrivacyInfo.xcprivacy, entitlements (App Group #{APP_GROUP})"
# The brand the widget draws in: Cubby's two fonts (OFL, with their licence) and the one cub (an asset catalog). Copied in
# overwriting, never deleting; bundled into the extension AND the hostless tests, which look them up the same way.
WX_BRAND = %w[Fonts/Fraunces.ttf Fonts/NunitoSans.ttf Fonts/OFL.txt Assets.xcassets].freeze
WX_BRAND.each do |rel|
  src = File.join(ROOT, 'native-ios', WX_NAME, rel)
  abort("✖ Missing #{src}") unless File.exist?(src)
  dst = File.join(WX_DIR, rel)
  FileUtils.mkdir_p(File.dirname(dst))
  File.directory?(src) ? FileUtils.cp_r(File.join(src, '.'), dst) : (FileUtils.cp(src, dst) unless File.exist?(dst) && FileUtils.compare_file(src, dst))
end
puts "✓ #{WX_NAME}: Cubby's fonts and cub copied in (#{WX_BRAND.join(', ')})"
# <<< widget-extension: files

project = Xcodeproj::Project.open(PROJ)
target = project.targets.find { |t| t.name == 'App' } or abort('✖ No "App" target')
group = project.main_group.find_subpath('App', true)

# 1. GoogleService-Info.plist as a bundled resource.
if group.files.none? { |f| f.display_name == 'GoogleService-Info.plist' }
  ref = group.new_reference(PLIST_DST)
  target.add_resources([ref])
  puts '✓ Added GoogleService-Info.plist to Copy Bundle Resources'
else
  puts '· GoogleService-Info.plist already in the project'
end

# 8. The privacy manifest, always re-copied (like App.entitlements) so the tracked source always ships.
abort("✖ Missing #{PRIVACY_SRC}") unless File.exist?(PRIVACY_SRC)
abort('✖ native-ios/PrivacyInfo.xcprivacy does not lint') unless system('plutil', '-lint', PRIVACY_SRC, out: File::NULL)
FileUtils.cp(PRIVACY_SRC, PRIVACY_DST)
priv_ref = group.files.find { |f| f.display_name == 'PrivacyInfo.xcprivacy' } || group.new_reference(PRIVACY_DST)
if target.resources_build_phase.files_references.include?(priv_ref)
  puts '· PrivacyInfo.xcprivacy already in Copy Bundle Resources'
else
  target.add_resources([priv_ref])
  puts '✓ Added PrivacyInfo.xcprivacy to Copy Bundle Resources'
end
abort('✖ PrivacyInfo.xcprivacy is not in the App target resources') unless target.resources_build_phase.files_references.include?(priv_ref)

# 9. The error-page guard (see header): both Swift files re-copied and compiled, the storyboard's root
# view controller pointed at the subclass. A storyboard still naming CAPBridgeViewController would build and
# launch fine with no error page at all for a phone that is offline at first launch.
NATIVE_SWIFT.each do |name|
  src = File.join(ROOT, 'native-ios', name)
  abort("✖ Missing #{src}") unless File.exist?(src)
  FileUtils.cp(src, File.join(APP_DIR, name))
  ref = group.files.find { |f| f.display_name == name } || group.new_reference(File.join(APP_DIR, name))
  target.source_build_phase.add_file_reference(ref) unless target.source_build_phase.files_references.include?(ref)
  abort("✖ #{name} is not in the App target sources") unless target.source_build_phase.files_references.include?(ref)
end
board = File.read(STORYBOARD)
board = board.sub(CAP_ROOT_VC, CUBBY_ROOT_VC) unless board.include?(CUBBY_ROOT_VC)
File.write(STORYBOARD, board)
abort('✖ Main.storyboard root is not CubbyBridgeViewController: Capacitor changed the template. Fix this script.') unless board.include?(CUBBY_ROOT_VC)
puts '✓ Error-page guard: CubbyLoadFailure + CubbyBridgeViewController compiled, Main.storyboard root points at it'

# 6. SceneDelegate.swift must be COMPILED into the target, not just referenced: the manifest names the
# class, and a missing class is the same launch crash with a different message.
scene_ref = group.files.find { |f| f.display_name == 'SceneDelegate.swift' } || group.new_reference(SCENEDELEGATE)
if target.source_build_phase.files_references.include?(scene_ref)
  puts '· SceneDelegate.swift already compiled into the App target'
else
  target.source_build_phase.add_file_reference(scene_ref)
  puts '✓ Added SceneDelegate.swift to Compile Sources'
end
abort('✖ SceneDelegate.swift is not in the App target sources') unless target.source_build_phase.files_references.include?(scene_ref)

# 7. CubbyLaunch.swift compiled into the target too: SceneDelegate calls it.
launch_ref = group.files.find { |f| f.display_name == 'CubbyLaunch.swift' } || group.new_reference(LAUNCH_DST)
if target.source_build_phase.files_references.include?(launch_ref)
  puts '· CubbyLaunch.swift already compiled into the App target'
else
  target.source_build_phase.add_file_reference(launch_ref)
  puts '✓ Added CubbyLaunch.swift to Compile Sources'
end
abort('✖ CubbyLaunch.swift is not in the App target sources') unless target.source_build_phase.files_references.include?(launch_ref)

# 2. Entitlements file: register it and point every build configuration at it.
if group.files.none? { |f| f.display_name == 'App.entitlements' }
  group.new_reference(ENTITLEMENTS)
  puts '✓ Added App.entitlements to the project'
end
target.build_configurations.each do |config|
  config.build_settings['CODE_SIGN_ENTITLEMENTS'] = 'App/App.entitlements'
  # 3. The development team. `npx cap add ios` leaves this EMPTY, so a signed archive dies with
  #    "Signing for App requires a development team". Builds 1-5 papered over that by archiving with
  #    CODE_SIGNING_ALLOWED=NO — which SKIPS the packaging step that embeds entitlements, so the app
  #    shipped with NO Sign in with Apple and NO aps-environment (verified by dumping the signed IPA).
  #    That is why Apple sign-in and push were both dead. Set the team and archive signed instead.
  config.build_settings['DEVELOPMENT_TEAM'] = TEAM_ID
  config.build_settings['CODE_SIGN_STYLE'] = 'Automatic'
  # `npx cap add ios` hardcodes CODE_SIGN_IDENTITY = "iPhone Developer" on EVERY configuration. For a
  # Release archive that makes Xcode hunt for an "iOS App Development" profile, which needs a registered
  # device — the team has none, so the archive fails. That failure is what pushed builds 1-5 onto the
  # CODE_SIGNING_ALLOWED=NO workaround that silently dropped the entitlements. Ask for a distribution
  # identity instead: an App Store profile needs no device, and -allowProvisioningUpdates + the ADMIN
  # API key mints the cert and profile in the cloud.
  if config.name == 'Release'
    config.build_settings['CODE_SIGN_IDENTITY'] = 'Apple Distribution'
    config.build_settings['CODE_SIGN_IDENTITY[sdk=iphoneos*]'] = 'Apple Distribution'
  end
end
puts "✓ CODE_SIGN_ENTITLEMENTS + DEVELOPMENT_TEAM=#{TEAM_ID} set on all configurations"

# >>> widgets-native: sources and the hostless test target
wn_ref = lambda do |grp, file|
  grp.files.find { |f| f.display_name == File.basename(file) } || grp.new_reference(file)
end
wn_compile = lambda do |tgt, ref|
  tgt.source_build_phase.add_file_reference(ref, true) unless tgt.source_build_phase.files_references.include?(ref)
end
wn_groups = {
  File.join(WN_IOS, 'App') => group,
  File.join(WN_IOS, 'Shared') => project.main_group.find_subpath('Shared', true),
  File.join(WN_IOS, 'CubbyWidgetTests') => project.main_group.find_subpath('CubbyWidgetTests', true),
  File.join(WN_IOS, 'CubbyWidget') => project.main_group.find_subpath('CubbyWidget', true)
}
wn_refs = {}
wn_copied.each { |dst, files| wn_refs[dst] = files.map { |f| wn_ref.call(wn_groups.fetch(dst), f) } }
tests = project.targets.find { |t| t.name == 'CubbyWidgetTests' } ||
        project.new_target(:unit_test_bundle, 'CubbyWidgetTests', :ios, '17.0', nil, :swift)
tests.build_configurations.each do |config|
  bs = config.build_settings
  bs.delete('TEST_HOST')       # hostless: the tests load Shared + Generated.swift on their own, no app
  bs.delete('BUNDLE_LOADER')
  bs['PRODUCT_BUNDLE_IDENTIFIER'] = 'com.littlecubby.app.CubbyWidgetTests'
  bs['PRODUCT_NAME'] = '$(TARGET_NAME)'
  bs['GENERATE_INFOPLIST_FILE'] = 'YES'
  bs['IPHONEOS_DEPLOYMENT_TARGET'] = '17.0'
  bs['SWIFT_VERSION'] = '5.0'
  bs['TARGETED_DEVICE_FAMILY'] = '1,2'
  bs['DEVELOPMENT_TEAM'] = TEAM_ID
  bs['CODE_SIGN_STYLE'] = 'Automatic'
  bs['SWIFT_ACTIVE_COMPILATION_CONDITIONS'] = config.name == 'Debug' ? 'DEBUG $(inherited)' : '$(inherited)'
end
wx_refs = wn_refs[File.join(WN_IOS, 'CubbyWidget')]
gen = wx_refs.find { |r| r.display_name == 'Generated.swift' } or abort('✖ native-ios/CubbyWidget/Generated.swift was not copied')
(wn_refs[File.join(WN_IOS, 'App')] + wn_refs[File.join(WN_IOS, 'Shared')] + [gen]).each { |r| wn_compile.call(target, r) }
(wn_refs[File.join(WN_IOS, 'Shared')] + wx_refs.reject { |r| r.display_name == WX_MAIN } + wn_refs[File.join(WN_IOS, 'CubbyWidgetTests')]).each { |r| wn_compile.call(tests, r) }
abort('✖ Generated.swift is not compiled into App and CubbyWidgetTests') unless [target, tests].all? { |t| t.source_build_phase.files_references.include?(gen) }
puts '✓ App compiles native-ios/App + Shared + Generated.swift; CubbyWidgetTests (hostless) compiles Shared + Generated.swift + Tests'
# <<< widgets-native: sources and the hostless test target

# >>> widget-extension: the CubbyWidget target, its sources and resources, and its embedding in the App
wx = project.targets.find { |t| t.name == WX_NAME } ||
     project.new_target(:app_extension, WX_NAME, :ios, '17.0', nil, :swift)
wx_group = wn_groups.fetch(WX_DIR)
app_release = target.build_configurations.find { |c| c.name == 'Release' } || target.build_configurations.first
wx.build_configurations.each do |config|
  bs = config.build_settings
  bs['PRODUCT_BUNDLE_IDENTIFIER'] = WX_BUNDLE
  bs['PRODUCT_NAME'] = '$(TARGET_NAME)'
  bs['INFOPLIST_FILE'] = "#{WX_NAME}/Info.plist"
  bs['GENERATE_INFOPLIST_FILE'] = 'NO'
  bs['IPHONEOS_DEPLOYMENT_TARGET'] = '17.0'
  bs['SWIFT_VERSION'] = '5.0'
  bs['TARGETED_DEVICE_FAMILY'] = '1,2'
  bs['APPLICATION_EXTENSION_API_ONLY'] = 'YES'
  bs['SKIP_INSTALL'] = 'YES'
  bs['LD_RUNPATH_SEARCH_PATHS'] = ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks']
  bs['SWIFT_ACTIVE_COMPILATION_CONDITIONS'] = config.name == 'Debug' ? 'DEBUG CUBBY_WIDGET_EXT $(inherited)' : 'CUBBY_WIDGET_EXT $(inherited)'
  bs['CODE_SIGN_ENTITLEMENTS'] = "#{WX_NAME}/#{WX_NAME}.entitlements"
  bs['DEVELOPMENT_TEAM'] = TEAM_ID
  bs['CODE_SIGN_STYLE'] = 'Automatic'
  if config.name == 'Release'   # as the App target (step 3): a distribution identity, never "iPhone Developer"
    bs['CODE_SIGN_IDENTITY'] = 'Apple Distribution'
    bs['CODE_SIGN_IDENTITY[sdk=iphoneos*]'] = 'Apple Distribution'
  end
  # The App's own versions, so the extension's CFBundleShortVersionString and CFBundleVersion equal the app's
  # (cap_ios_build.sh passes MARKETING_VERSION on the command line, which reaches both targets).
  app_cfg = target.build_configurations.find { |c| c.name == config.name } || app_release
  %w[MARKETING_VERSION CURRENT_PROJECT_VERSION].each do |k|
    v = app_cfg.build_settings[k]
    abort("✖ The App target has no #{k} (#{config.name}): the extension's version could not follow it") if v.to_s.empty?
    bs[k] = v
  end
end
(wn_refs[File.join(WN_IOS, 'Shared')] + wx_refs).each { |r| wn_compile.call(wx, r) }
%w[PrivacyInfo.xcprivacy].each do |name|
  ref = wn_ref.call(wx_group, File.join(WX_DIR, name))
  wx.add_resources([ref]) unless wx.resources_build_phase.files_references.include?(ref)
end
wx_brand_refs = %w[Fonts/Fraunces.ttf Fonts/NunitoSans.ttf Assets.xcassets].map { |rel| wn_ref.call(wx_group, File.join(WX_DIR, rel)) }
wx_brand_refs.each do |ref|
  [wx, tests].each { |t| t.add_resources([ref]) unless t.resources_build_phase.files_references.include?(ref) }
end
wn_ref.call(wx_group, File.join(WX_DIR, 'Fonts/OFL.txt'))   # the licence travels with the repo's copy, not the bundle
%w[Info.plist].each { |name| wn_ref.call(wx_group, File.join(WX_DIR, name)) }   # referenced, never a resource
wn_ref.call(wx_group, WX_ENTITLEMENTS)
nappy_ref = wn_ref.call(wn_groups.fetch(File.join(WN_IOS, 'CubbyWidgetTests')), File.join(WN_IOS, 'CubbyWidgetTests', 'Assets.xcassets'))
tests.add_resources([nappy_ref]) unless tests.resources_build_phase.files_references.include?(nappy_ref)
embed = target.copy_files_build_phases.find { |p| p.name == 'Embed Foundation Extensions' } ||
        target.new_copy_files_build_phase('Embed Foundation Extensions')
embed.dst_subfolder_spec = '13'   # PlugIns
embed.dst_path = ''
unless embed.files_references.include?(wx.product_reference)
  bf = embed.add_file_reference(wx.product_reference, true)
  bf.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
end
target.add_dependency(wx) unless target.dependencies.any? { |d| d.target == wx }
abort("✖ #{WX_NAME} is not embedded in the App") unless embed.files_references.include?(wx.product_reference)
abort("✖ #{WX_NAME} does not compile Generated.swift") unless wx.source_build_phase.files_references.include?(gen)
abort("✖ #{WX_MAIN} is compiled into CubbyWidgetTests (two @main)") if tests.source_build_phase.files_references.any? { |r| r.display_name == WX_MAIN }
abort("✖ #{WX_MAIN} is compiled into App") if target.source_build_phase.files_references.any? { |r| r.display_name == WX_MAIN }
puts "✓ #{WX_NAME} (#{WX_BUNDLE}, iOS 17.0, CUBBY_WIDGET_EXT) compiles Shared + native-ios/CubbyWidget and is embedded in App"
# <<< widget-extension: target

project.save
puts '✓ Saved. Xcode project is configured for native sign-in.'

# >>> widgets-native: the shared CubbyWidgetTests scheme (xcodebuild test -scheme CubbyWidgetTests), written only when it changes
wn_scheme = Xcodeproj::XCScheme.new
wn_scheme.add_build_target(tests)
wn_scheme.add_test_target(tests)
wn_scheme_path = File.join(Xcodeproj::XCScheme.shared_data_dir(PROJ).to_s, 'CubbyWidgetTests.xcscheme')
unless File.exist?(wn_scheme_path) && File.read(wn_scheme_path) == wn_scheme.to_s
  wn_scheme.save_as(PROJ, 'CubbyWidgetTests', true)
  puts '✓ Saved the shared CubbyWidgetTests scheme'
end
# <<< widgets-native: scheme
