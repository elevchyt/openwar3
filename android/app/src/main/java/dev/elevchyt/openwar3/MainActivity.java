package dev.elevchyt.openwar3;

import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

/**
 * The Android app's window (docs/android.md): the game, full screen, landscape (the manifest),
 * awake while it is up, with the install served through our request hook (OW3WebViewClient).
 */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(OpenWar3Plugin.class);
        super.onCreate(savedInstanceState);
        // A match is long stretches of watching with no touch at all; the screen must not sleep.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WebView web = getBridge().getWebView();
        web.setWebViewClient(new OW3WebViewClient(getBridge()));
        // The install's synchronous reads (InstallSyncReader). Added before the page has loaded
        // (the bridge is still starting it), so the first document already sees it.
        web.addJavascriptInterface(new InstallSyncReader(this), "ow3InstallSync");
        // The menu music and unit voices start without a touch first, as the desktop app's
        // `autoplay-policy` switch lets them (electron/main.mjs).
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        immersive();
        PerfProfiler.install(this, web); // a profiling build only
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) immersive(); // the bars come back after a dialog, the keyboard, a swipe
    }

    /** The whole screen is the game: the status and navigation bars hidden, a swipe from the
     *  edge shows them for a moment. */
    private void immersive() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.hide(WindowInsetsCompat.Type.systemBars());
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }
}
