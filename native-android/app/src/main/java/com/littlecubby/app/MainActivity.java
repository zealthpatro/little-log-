// Copied into android/ by tools/cap_android_configure.js from native-android/. Edit it there.
package com.littlecubby.app;

import android.content.res.Configuration;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private CubbyShell shell;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(CubbyShellPlugin.class);
        super.onCreate(savedInstanceState);
        if (bridge == null) return; // no web view on this phone: Capacitor shows its own page for that
        shell = new CubbyShell(this, bridge);
        bridge.setWebViewClient(new CubbyWebViewClient(bridge, shell));
    }

    CubbyShell shell() {
        return shell;
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (shell != null) shell.configurationChanged();
    }

    @Override
    public void onStart() {
        super.onStart();
        if (shell != null) shell.inFront(true);
    }

    @Override
    public void onStop() {
        if (shell != null) shell.inFront(false);
        super.onStop();
    }

    @Override
    public void onDestroy() {
        if (shell != null) shell.destroy();
        super.onDestroy();
    }
}
