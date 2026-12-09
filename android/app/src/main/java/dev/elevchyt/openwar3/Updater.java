package dev.elevchyt.openwar3;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The Android app's own updater (docs/android.md) — electron/updates.mjs said again for a
 * sideloaded APK.
 *
 * The same rules: the source is the repo's GitHub Releases, nothing is fetched until the player
 * says so, and the install happens where they can see it. A release carries the Android build as
 * `OpenWar3-<version>-android.apk` (tools/release-android.mjs puts it there); a release without
 * one is invisible here, as a release without `latest.yml` is to electron-updater.
 *
 * Android has no silent self-replace for an app it did not install from a store: the update is
 * handed to the system's package installer, which asks the player to confirm. The first time,
 * Android also asks them to allow OpenWar3 to install apps (REQUEST_INSTALL_PACKAGES) — that
 * screen is opened for them, and the install carries on when they come back (`resume`). The new
 * APK must be signed with the SAME key as the installed one, or Android refuses it.
 */
final class Updater {
    interface Listener {
        void onChange(Updater u);
    }

    static final String RELEASES = "https://api.github.com/repos/elevchyt/openwar3/releases/latest";

    String phase = "idle";
    String version = null;
    int percent = 0;
    String error = null;

    private final Context context;
    private final Listener listener;
    private String apkUrl = null;
    private File apk = null;
    /** The player pressed Install and was sent to allow installs first. */
    private boolean installWanted = false;

    Updater(Context context, Listener listener) {
        this.context = context.getApplicationContext();
        this.listener = listener;
    }

    private void set(String phase) {
        this.phase = phase;
        listener.onChange(this);
    }

    private void fail(Exception e) {
        error = e.getMessage() != null ? e.getMessage() : e.toString();
        set("error");
    }

    String currentVersion() {
        try {
            return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "0.0.0";
        }
    }

    /** Is `a` a later version than `b`? Dotted numbers, a `v` prefix and a suffix ignored. */
    static boolean newer(String a, String b) {
        int[] x = parts(a);
        int[] y = parts(b);
        for (int i = 0; i < 3; i++) if (x[i] != y[i]) return x[i] > y[i];
        return false;
    }

    private static int[] parts(String v) {
        int[] out = new int[3];
        String[] p = v.replaceFirst("^[vV]", "").split("[.-]");
        for (int i = 0; i < 3 && i < p.length; i++) {
            try {
                out[i] = Integer.parseInt(p[i]);
            } catch (NumberFormatException e) {
                out[i] = 0;
            }
        }
        return out;
    }

    private static HttpURLConnection connect(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestProperty("User-Agent", "OpenWar3-Android");
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(true);
        return c;
    }

    /** Ask GitHub. Run off the main thread. */
    synchronized void check() {
        if (phase.equals("downloading") || phase.equals("ready")) return;
        error = null;
        set("checking");
        try {
            HttpURLConnection c = connect(RELEASES);
            c.setRequestProperty("Accept", "application/vnd.github+json");
            if (c.getResponseCode() != 200) throw new IOException("GitHub answered " + c.getResponseCode());
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] buf = new byte[16384];
                int r;
                while ((r = in.read(buf)) > 0) body.write(buf, 0, r);
            }
            JSONObject release = new JSONObject(body.toString(StandardCharsets.UTF_8.name()));
            String tag = release.optString("tag_name", "").replaceFirst("^[vV]", "");
            String wanted = "OpenWar3-" + tag + "-android.apk";
            String url = null;
            JSONArray assets = release.optJSONArray("assets");
            for (int i = 0; assets != null && i < assets.length(); i++) {
                JSONObject a = assets.getJSONObject(i);
                if (wanted.equals(a.optString("name"))) url = a.optString("browser_download_url", null);
            }
            if (url != null && newer(tag, currentVersion())) {
                apkUrl = url;
                version = tag;
                set("available");
            } else {
                version = null;
                set("none");
            }
        } catch (Exception e) {
            // An update that cannot be checked for is not a reason to fail to start
            // (electron/updates.mjs): no network, a rate limit — the game plays on as it is.
            fail(e);
        }
    }

    /** Fetch the APK the player asked for. Run off the main thread. */
    void download() {
        synchronized (this) {
            if (!phase.equals("available") || apkUrl == null) return;
            percent = 0;
            set("downloading");
        }
        try {
            File dir = new File(context.getCacheDir(), "updates");
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Could not make " + dir);
            for (File old : dir.listFiles() != null ? dir.listFiles() : new File[0]) old.delete();
            File out = new File(dir, "OpenWar3-" + version + "-android.apk");
            HttpURLConnection c = connect(apkUrl);
            if (c.getResponseCode() != 200) throw new IOException("The download answered " + c.getResponseCode());
            long total = c.getContentLengthLong();
            long got = 0;
            int last = -1;
            try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(out)) {
                byte[] buf = new byte[256 * 1024];
                int r;
                while ((r = in.read(buf)) > 0) {
                    o.write(buf, 0, r);
                    got += r;
                    int pc = total > 0 ? (int) (got * 100 / total) : 0;
                    if (pc != last) {
                        last = pc;
                        percent = pc;
                        listener.onChange(this);
                    }
                }
            }
            // The file must BE OpenWar3, at the version it claimed to be, before it is offered.
            PackageInfo info = context.getPackageManager().getPackageArchiveInfo(out.getAbsolutePath(), 0);
            if (info == null || !context.getPackageName().equals(info.packageName)) throw new IOException("The download is not an OpenWar3 app.");
            synchronized (this) {
                apk = out;
                percent = 100;
                set("ready");
            }
        } catch (Exception e) {
            fail(e);
        }
    }

    private boolean mayInstall() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.getPackageManager().canRequestPackageInstalls();
    }

    /** Hand the APK to the system installer — or, the first time, to the "install unknown apps"
     *  switch for this app, carrying on when the player comes back (`resume`). Main thread. */
    void install(android.app.Activity activity) {
        if (!phase.equals("ready") || apk == null || activity == null) return;
        if (!mayInstall()) {
            installWanted = true;
            Intent allow = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.getPackageName()));
            activity.startActivity(allow);
            return;
        }
        installWanted = false;
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apk);
        Intent view = new Intent(Intent.ACTION_VIEW);
        view.setDataAndType(uri, "application/vnd.android.package-archive");
        view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        activity.startActivity(view);
    }

    /** Back from the settings screen: install now if the player allowed it. Main thread. */
    void resume(android.app.Activity activity) {
        if (installWanted && mayInstall()) install(activity);
    }
}
