// Copied into android/ by tools/cap_android_configure.js from native-android/. Edit it there.
package com.littlecubby.app;

import android.net.http.SslError;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/** Capacitor's own web client, with CubbyShell told how each page load went. Every call goes to Capacitor first. */
final class CubbyWebViewClient extends BridgeWebViewClient {

    private final CubbyShell shell;

    CubbyWebViewClient(Bridge bridge, CubbyShell shell) {
        super(bridge);
        this.shell = shell;
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        super.onReceivedError(view, request, error);
        if (request.isForMainFrame() && CubbyLoadFailure.showsScreen(error.getErrorCode())) {
            shell.failed(request.getUrl().toString());
        }
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
        super.onReceivedHttpError(view, request, response);
        if (request.isForMainFrame() && CubbyLoadFailure.showsScreenForStatus(response.getStatusCode())) {
            shell.failed(request.getUrl().toString());
        }
    }

    @Override
    public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
        super.onReceivedSslError(view, handler, error); // cancels the load, always
        // Android does not say whether this was the page or one picture on it, so its address is not one to reopen.
        shell.failed(null);
    }

    @Override
    public void onPageCommitVisible(WebView view, String url) {
        super.onPageCommitVisible(view, url);
        shell.arrived();
    }

    @Override
    public void onPageFinished(WebView view, String url) {
        super.onPageFinished(view, url);
        shell.finished(url);
    }
}
