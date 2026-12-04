// Copied into android/ by tools/cap_android_configure.js from native-android/. Edit it there.
package com.littlecubby.app;

import android.content.Intent;
import com.getcapacitor.BridgeActivity;
import java.util.Arrays;
import java.util.List;

public class MainActivity extends BridgeActivity {

    /* Home-screen shortcuts (long-press on the icon): Log a feed, Log sleep, Log a nappy, from
       res/xml/shortcuts.xml. They use their own action, never VIEW, so Capacitor's appUrlOpen and its
       launch-URL path never see them; the page is loaded straight into the web view instead.
       BridgeActivity.load() calls onNewIntent(getIntent()) once the bridge exists, so this one method
       covers a cold launch as well as a tap while Cubby is already open. */
    static final String QUICK_ACTION = "com.littlecubby.app.QUICK";
    static final List<String> QUICK_GO = Arrays.asList("feed", "sleep", "diaper");

    static String quickActionUrl(String action, String go) {
        if (!QUICK_ACTION.equals(action) || go == null || !QUICK_GO.contains(go)) return null;
        return "https://little-cubby.com/app/?go=" + go;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent == null || getBridge() == null || getBridge().getWebView() == null) return;
        final String url = quickActionUrl(intent.getAction(), intent.getStringExtra("go"));
        if (url == null) return;
        intent.setAction(Intent.ACTION_MAIN);   // consumed: a recreated activity does not replay it
        getBridge().getWebView().post(() -> getBridge().getWebView().loadUrl(url));
    }
}
