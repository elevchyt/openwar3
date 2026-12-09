package dev.elevchyt.openwar3;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/**
 * Capacitor's own request hook, with one path of ours in front of it: the Warcraft III folder,
 * served on the page's own origin (InstallStore). Everything else is the app's web assets, as
 * Capacitor serves them.
 */
public class OW3WebViewClient extends BridgeWebViewClient {
    public OW3WebViewClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        String path = url.getPath();
        if ("localhost".equals(url.getHost()) && path != null && path.startsWith(InstallStore.PREFIX + "/")) {
            return InstallStore.get(view.getContext()).serve(request);
        }
        return super.shouldInterceptRequest(view, request);
    }
}
