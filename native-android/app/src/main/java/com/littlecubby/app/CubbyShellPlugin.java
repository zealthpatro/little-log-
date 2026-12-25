// Copied into android/ by tools/cap_android_configure.js from native-android/. Edit it there.
package com.littlecubby.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** How the page tells the app which look is on screen (CubbyShell.WATCH_LOOK), so the system bars can match it. */
@CapacitorPlugin(name = "CubbyShell")
public class CubbyShellPlugin extends Plugin {

    @PluginMethod
    public void look(PluginCall call) {
        final boolean night = Boolean.TRUE.equals(call.getBoolean("night", false));
        final MainActivity activity = (MainActivity) getActivity();
        activity.runOnUiThread(() -> {
            if (activity.shell() != null) activity.shell().pageLook(night);
        });
        call.resolve();
    }
}
