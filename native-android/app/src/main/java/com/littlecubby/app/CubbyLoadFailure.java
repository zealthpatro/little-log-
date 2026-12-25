// Copied into android/ by tools/cap_android_configure.js from native-android/. Edit it there.
package com.littlecubby.app;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * Which failed page loads show Cubby's "can't open" screen: the Android twin of
 * native-ios/CubbyLoadFailure.swift. Plain Java with no Android imports, so test/android-configure.test.js
 * compiles and runs this exact file. The numbers are android.webkit.WebViewClient's ERROR_* constants.
 *
 * Being on this list is only the first half: CubbyShell also asks the page whether the app is still there,
 * so a cancelled load over a working app never puts this screen on top of it.
 */
final class CubbyLoadFailure {

    private static final Set<Integer> CODES = new HashSet<>(
        Arrays.asList(
            -1, // ERROR_UNKNOWN: what Android reports for "internet disconnected" on some versions
            -2, // ERROR_HOST_LOOKUP
            -6, // ERROR_CONNECT
            -7, // ERROR_IO: the connection dropped part way
            -8, // ERROR_TIMEOUT
            -9, // ERROR_REDIRECT_LOOP: a Wi-Fi sign-in page
            -11, // ERROR_FAILED_SSL_HANDSHAKE
            -15 // ERROR_TOO_MANY_REQUESTS
        )
    );

    private CubbyLoadFailure() {}

    static boolean showsScreen(int errorCode) {
        return CODES.contains(errorCode);
    }

    /** The site answered, but only to say it cannot: 500 and up. A 404 is a page. */
    static boolean showsScreenForStatus(int status) {
        return status >= 500;
    }

    /**
     * What "Try again" opens: the link that failed when it is on the app's own site (a sign-in link), else the app.
     * Never its # part: on a page that already has this address that is only a jump inside the page, and the
     * server is not asked again. All Cubby puts there is a notification's marker for the usage count.
     */
    static String retryUrl(String failed, String app) {
        final String site = app.substring(0, app.indexOf('/', app.indexOf("//") + 2) + 1);
        return failed != null && failed.startsWith(site) ? failed.split("#", 2)[0] : app;
    }
}
