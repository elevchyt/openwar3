package dev.elevchyt.openwar3;

import android.content.Context;
import android.webkit.JavascriptInterface;

/**
 * The page's synchronous reads of the install (docs/android.md, assets/syncRange.ts), as
 * `window.ow3InstallSync.read(path, start, length)`.
 *
 * The MPQ reader is synchronous, so a phone's on-demand archive answers it with a synchronous
 * request; through the request hook (OW3WebViewClient) a 1 MB slice took ~60 ms on a Snapdragon
 * 835 — the WebView pulls an intercepted body through its network pipeline a few kilobytes at a
 * time — and a Mini RPG load spent twelve seconds of its loading screen blocked so. A JavaScript
 * interface call hands the slice over in one piece: the bytes as a Latin-1 string, one char a
 * byte, which is what the page already unpicks a synchronous request's text into. As base64: a
 * string of chars past 127 crossed far slower than plain ASCII.
 */
final class InstallSyncReader {
    private final Context context;

    InstallSyncReader(Context context) {
        this.context = context.getApplicationContext();
    }

    /** The bytes, one char each; null when they cannot be read (the page then asks the request hook). */
    @JavascriptInterface
    public String read64(String path, double start, int length) {
        byte[] bytes = InstallStore.get(context).readRange(path, (long) start, length);
        return bytes == null ? null : android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP);
    }
}
