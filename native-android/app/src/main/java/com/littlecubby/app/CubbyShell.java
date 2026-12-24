// Copied into android/ by tools/cap_android_configure.js from native-android/. Edit it there.
package com.littlecubby.app;

import android.content.res.Configuration;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.TextView;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;

/**
 * What the Android app does itself around the live page. All of it runs on the main thread.
 *
 * 1. The "Cubby can't open just now" screen, with the iPhone's words (cap-web/error.html). It is a view OVER
 *    the web view, not another page, so a slow load carries on underneath and the screen goes the moment
 *    the page arrives. It comes up when a load fails, or when nothing has arrived SLOW_MS after a start.
 *    Before it shows, whenever a page lands, and every second while it is up, the page itself is asked whether
 *    it is there (WHAT_IS_HERE). Its yes always counts, however late: a busy app is not a missing one. Silence
 *    can bring the screen up, but only a real no, or her own tap, ever loads the page again.
 * 2. A native end to the launch screen. launchAutoHide is false, so only the page used to hide it, and a page
 *    that never ran, or that is not Cubby (a 403 from the site), left the phone on the launch screen for good.
 * 3. The status and navigation bars in the colours of the page: Cubby's own day or night, which a parent can
 *    set apart from the phone's.
 */
final class CubbyShell {

    /** As long as the iPhone waits (native-ios/App/CubbyLaunch.swift, watchdogSeconds). */
    static final long SLOW_MS = 8000;
    /** How long the page gets before no answer counts as a no. A web view with no working page may never answer. */
    private static final long ASK_MS = 1000;
    /** A failed load is reported just before the page it replaces has gone. */
    private static final long SETTLE_MS = 250;

    // 'app' is Cubby (app/index.html sets cubbyBootSplash). 'page' is any other real page, such as a sign-in link's,
    // once all of it has come. '' is neither: nothing yet, Chrome's error page (chrome-error:, never http), or a
    // server error, which the page reports itself, so nothing here has to remember which load went wrong.
    // A web view older than version 109 has no responseStatus and would show a server error's own page.
    // The page a retry is replacing (OLD_PAGE) is never here: its yes would take the screen down over a load that
    // has not arrived, and stop the timer that brings "Try again" back.
    private static final String WHAT_IS_HERE =
        "(function(){if(window.__cubbyOld)return '';if(window.cubbyBootSplash)return 'app';" +
        "var n=performance.getEntriesByType&&performance.getEntriesByType('navigation')[0],b=document.body;" +
        "return /^https?:$/.test(location.protocol)&&document.readyState!=='loading'&&b&&b.childElementCount>0" +
        "&&!(n&&n.responseStatus>=500)?'page':''})()";
    private static final String OLD_PAGE = "window.__cubbyOld=1";

    // The opening picture is cream in both looks inside the app, so the bars stay cream until it has gone.
    // Repeated while it is up because the app sets the bar icons once itself on the way in.
    private static final String WATCH_LOOK =
        "(function(){if(window.__cubbyLook)return;window.__cubbyLook=1;var d=document,e=d.documentElement;" +
        "function up(){return !!d.getElementById('cubbySplash')}" +
        "function say(){try{Capacitor.Plugins.CubbyShell.look({night:e.getAttribute('data-theme')==='night'&&!up()})}catch(x){}}" +
        "new MutationObserver(say).observe(e,{attributes:true,attributeFilter:['data-theme']});" +
        "new MutationObserver(say).observe(d.body,{childList:true});" +
        "var t=setInterval(function(){say();if(!up())clearInterval(t)},500);say()})()";

    private final MainActivity activity;
    private final Bridge bridge;
    private final WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ConnectivityManager net;

    private View screen;
    private String retryUrl;
    private boolean retrying;
    private boolean pageNight;
    /** 0 no network, 1 a network, 2 a network that reaches the internet. */
    private int signal;
    private Network network;
    /** The signal came back, or moved to another network, since the last load began. Worth one more try. */
    private boolean signalRose;
    /** Goes up with every failure and every retry. An answer to a question asked before that is about an older load. */
    private int load;
    private boolean inFront = true;

    private final Runnable slow = () -> askPage(this::show);
    private final Runnable watchPage = this::watchPage;

    private final ConnectivityManager.NetworkCallback watcher = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
            final int now = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) ? 2 : 1;
            main.post(() -> signalChanged(now, network));
        }

        @Override
        public void onLost(Network network) {
            main.post(() -> signalChanged(0, null));
        }
    };

    CubbyShell(MainActivity activity, Bridge bridge) {
        this.activity = activity;
        this.bridge = bridge;
        this.web = bridge.getWebView();
        this.retryUrl = bridge.getAppUrl();
        this.net = ContextCompat.getSystemService(activity, ConnectivityManager.class);
        this.network = net.getActiveNetwork();
        this.signal = signalNow();
        try {
            net.registerDefaultNetworkCallback(watcher);
        } catch (RuntimeException e) {
            Logger.warn("CubbyShell", "no network watcher: " + e.getMessage()); // "Try again" still works
        }
        main.postDelayed(slow, SLOW_MS);
        main.postDelayed(this::hideLaunchScreen, SLOW_MS + 2 * ASK_MS); // whatever happened, as on iPhone
        main.post(this::paintBars); // after Capacitor's SystemBars, which posts its own first paint
    }

    void destroy() {
        main.removeCallbacksAndMessages(null);
        try {
            net.unregisterNetworkCallback(watcher);
        } catch (RuntimeException e) {
            // never registered
        }
    }

    /* ---------------- how the load went ---------------- */

    /** @param url the page that failed, or null when Android does not say whether it was the page. */
    void failed(String url) {
        if (url != null) retryUrl = CubbyLoadFailure.retryUrl(url, bridge.getAppUrl());
        final int mine = ++load;
        main.postDelayed(() -> {
            if (mine == load) askPage(this::show);
        }, SETTLE_MS);
    }

    void arrived() {
        askPage(null);
    }

    /**
     * A load has ended, well or badly. Android does not report a server error that came through Cubby's own worker
     * (app/sw.js), so a page that is neither Cubby nor any other real one is a failed load too. failed() asks again
     * after SETTLE_MS, because a page that is just being replaced can answer no as well.
     */
    void finished(String url) {
        askPage(answered -> {
            if (answered && screen == null) failed(url);
        });
    }

    private void pageIsHere(boolean app) {
        main.removeCallbacks(slow);
        retryUrl = bridge.getAppUrl();
        signalRose = false;
        web.evaluateJavascript(WATCH_LOOK, null);
        if (!app) hideLaunchScreen(); // Cubby ends its own; no other page knows how
        dismiss();
    }

    private interface NotHere {
        /** @param answered false when the page said nothing in time: it may be there and busy. */
        void run(boolean answered);
    }

    /** Asks the page what it is. A yes is acted on whenever it comes. A no, or nothing within ASK_MS, runs `no` once. */
    private void askPage(NotHere no) {
        final int mine = load;
        final boolean[] done = { false };
        final NotHere notHere = answered -> {
            if (done[0] || mine != load) return;
            done[0] = true;
            if (no != null) no.run(answered);
        };
        main.postDelayed(() -> notHere.run(false), ASK_MS);
        web.evaluateJavascript(WHAT_IS_HERE, value -> {
            if (mine != load) return;
            final boolean app = "\"app\"".equals(value);
            if (app || "\"page\"".equals(value)) {
                done[0] = true;
                pageIsHere(app);
            } else {
                notHere.run(true);
            }
        });
    }

    /* ---------------- the screen ---------------- */

    private void show(boolean answered) {
        main.removeCallbacks(slow);
        retrying = false;
        hideLaunchScreen();
        if (screen == null) build();
        else fill();
        paintBars();
        main.removeCallbacks(watchPage);
        main.postDelayed(watchPage, ASK_MS);
        retryIfSignalRose(answered);
    }

    private void watchPage() {
        main.removeCallbacks(watchPage);
        if (screen == null || !inFront) return;
        askPage(this::retryIfSignalRose);
        paintBars(); // Android 12's launch screen puts its own colours back as it leaves
        main.postDelayed(watchPage, ASK_MS);
    }

    private void retryIfSignalRose(boolean answered) {
        if (answered && signalRose) retry();
    }

    /** Nothing is asked while the app is out of sight. Coming back asks at once. */
    void inFront(boolean yes) {
        inFront = yes;
        watchPage();
    }

    private void build() {
        final ViewGroup root = activity.findViewById(android.R.id.content);
        screen = LayoutInflater.from(activity).inflate(R.layout.cubby_cant_open, root, false);
        ViewCompat.setOnApplyWindowInsetsListener(screen, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });
        ViewCompat.setAccessibilityPaneTitle(screen, activity.getString(R.string.cubby_cant_open_title));
        screen.findViewById(R.id.cubby_cant_open_retry).setOnClickListener(v -> retry());
        root.addView(screen);
        ViewCompat.requestApplyInsets(screen);
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        fill();
    }

    private void fill() {
        if (screen == null) return;
        Button button = screen.findViewById(R.id.cubby_cant_open_retry);
        button.setEnabled(!retrying);
        button.setAlpha(retrying ? 0.7f : 1f);
        button.setText(retrying ? R.string.cubby_cant_open_opening : R.string.cubby_cant_open_retry);
        TextView note = screen.findViewById(R.id.cubby_cant_open_note);
        CharSequence words = signal == 0 ? activity.getText(R.string.cubby_cant_open_offline) : "";
        if (!words.toString().contentEquals(note.getText())) note.setText(words);
    }

    private void retry() {
        if (screen == null || retrying) return;
        retrying = true;
        signalRose = false;
        load++;
        fill();
        web.evaluateJavascript(OLD_PAGE, null);
        web.loadUrl(retryUrl);
        main.removeCallbacks(slow);
        main.postDelayed(slow, SLOW_MS); // still nothing: the button comes back, the load carries on
    }

    private void dismiss() {
        if (screen == null) return;
        ((ViewGroup) screen.getParent()).removeView(screen);
        screen = null;
        retrying = false;
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        paintBars();
    }

    private void signalChanged(int now, Network on) {
        // Another network counts even at the same strength: a dead Wi-Fi hands over to mobile data at once.
        final boolean better = now > signal || (now > 0 && !on.equals(network));
        signal = now;
        network = on;
        if (better) signalRose = true; // watchPage tries again within a second, if the page really is not there
        fill();
    }

    private int signalNow() {
        NetworkCapabilities caps = net.getNetworkCapabilities(net.getActiveNetwork());
        if (caps == null) return 0;
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) ? 2 : 1;
    }

    /** The splash plugin's own hide, as when the page asks. Does nothing once it has gone. */
    private void hideLaunchScreen() {
        PluginHandle plugin = bridge.getPlugin("SplashScreen");
        if (plugin == null) return;
        try {
            plugin.invoke("hide", new PluginCall(null, "SplashScreen", PluginCall.CALLBACK_ID_DANGLING, "hide", new JSObject().put("fadeOutDuration", 200)) {
                @Override
                public void resolve() {} // nobody in the page asked, so nobody is told
            });
        } catch (Exception e) {
            Logger.error("CubbyShell", "could not hide the launch screen", e);
        }
    }

    /* ---------------- the bars ---------------- */

    void pageLook(boolean night) {
        pageNight = night;
        paintBars();
    }

    void configurationChanged() {
        if (screen != null) { // the phone went light or dark, or turned: the same screen, drawn again
            ((ViewGroup) screen.getParent()).removeView(screen);
            build();
        }
        paintBars(); // Capacitor has just repainted them for the phone's look
    }

    @SuppressWarnings("deprecation") // the two colour setters are how Android 14 and older paint the bars
    private void paintBars() {
        final int phone = activity.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        final boolean night = screen != null ? phone == Configuration.UI_MODE_NIGHT_YES : pageNight;
        final int ground = ContextCompat.getColor(activity, night ? R.color.cubby_night : R.color.cubby_cream);
        final Window window = activity.getWindow();
        // From Android 15 the bars are see-through and this is what shows behind them.
        window.getDecorView().setBackgroundColor(ground);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            window.setStatusBarColor(ground);
            // Before Android 8 the navigation buttons are always white, so that bar stays black.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) window.setNavigationBarColor(ground);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.setNavigationBarContrastEnforced(false);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        bars.setAppearanceLightStatusBars(!night);
        bars.setAppearanceLightNavigationBars(!night);
    }
}
