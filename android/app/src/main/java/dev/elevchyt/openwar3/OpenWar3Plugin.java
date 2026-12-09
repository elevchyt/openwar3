package dev.elevchyt.openwar3;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The native half of `window.ow3native` on Android (src/platform/android.ts, docs/android.md):
 * the Warcraft III folder (InstallStore) and the update (Updater). Our own files — replays,
 * saves, logs — need nothing native: the page writes them into the app's private storage through
 * Capacitor's Filesystem plugin.
 */
@CapacitorPlugin(name = "OpenWar3")
public class OpenWar3Plugin extends Plugin {
    private InstallStore store;
    private Updater updater;

    @Override
    public void load() {
        store = InstallStore.get(getContext());
        updater = new Updater(getContext(), (u) -> notifyListeners("updateState", updateJson(u), true));
    }

    private static JSObject updateJson(Updater u) {
        JSObject o = new JSObject();
        o.put("phase", u.phase);
        o.put("version", u.version);
        o.put("percent", u.percent);
        o.put("error", u.error);
        return o;
    }

    // --- the install ----------------------------------------------------------------------

    /** The remembered folder, and why it is not usable when it is not (nativeInstall.ts InstalledFolder). */
    @PluginMethod
    public void getInstall(PluginCall call) {
        getBridge().execute(() -> {
            Uri tree = store.tree();
            JSObject o = new JSObject();
            o.put("path", InstallStore.describe(tree));
            boolean present = tree != null && store.granted();
            String version = present ? store.version(tree) : null;
            o.put("present", present);
            o.put("version", version);
            o.put("valid", present && store.looksLikeInstall(tree));
            call.resolve(o);
        });
    }

    /** Android's own folder picker. Its grant is made PERSISTABLE so the folder is asked once. */
    @PluginMethod
    public void pickInstall(PluginCall call) {
        Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        pick.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        startActivityForResult(call, pick, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject o = new JSObject();
            o.put("cancelled", true);
            call.resolve(o);
            return;
        }
        Uri tree = data.getData();
        int flags = data.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        try {
            getContext().getContentResolver().takePersistableUriPermission(tree, flags);
        } catch (SecurityException e) {
            call.reject("Android did not let OpenWar3 keep access to that folder.");
            return;
        }
        getBridge().execute(() -> {
            // A folder that is not one OpenWar3 plays is refused HERE (install.mjs looksLikeInstall),
            // and never remembered.
            if (!store.looksLikeInstall(tree)) {
                JSObject refused = new JSObject();
                refused.put("version", store.version(tree));
                refused.put("reignOfChaos", store.hasRocArchive(tree));
                if (!tree.equals(store.tree())) {
                    try {
                        getContext().getContentResolver().releasePersistableUriPermission(tree, flags);
                    } catch (SecurityException ignored) {}
                }
                JSObject o = new JSObject();
                o.put("refused", refused);
                call.resolve(o);
                return;
            }
            store.remember(tree);
            JSObject o = new JSObject();
            o.put("path", InstallStore.describe(tree));
            call.resolve(o);
        });
    }

    /** CustomKeys.txt (the hotkey editor's Save) or a map a LAN game handed us. Bytes as base64. */
    @PluginMethod
    public void writeInstallFile(PluginCall call) {
        String kind = call.getString("kind", "");
        String name = call.getString("name", "");
        String data = call.getString("data", "");
        boolean overwrite = Boolean.TRUE.equals(call.getBoolean("overwrite", true));
        getBridge().execute(() -> {
            try {
                byte[] bytes = Base64.decode(data, Base64.DEFAULT);
                String written = "customKeys".equals(kind) ? store.writeCustomKeys(bytes) : store.writeDownloadedMap(name, bytes, overwrite);
                JSObject o = new JSObject();
                o.put("name", written);
                call.resolve(o);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : e.toString());
            }
        });
    }

    // --- the update -------------------------------------------------------------------------

    @PluginMethod
    public void updateState(PluginCall call) {
        call.resolve(updateJson(updater));
    }

    @PluginMethod
    public void checkUpdate(PluginCall call) {
        getBridge().execute(() -> {
            updater.check();
            call.resolve(updateJson(updater));
        });
    }

    @PluginMethod
    public void downloadUpdate(PluginCall call) {
        call.resolve();
        getBridge().execute(() -> updater.download());
    }

    @PluginMethod
    public void installUpdate(PluginCall call) {
        call.resolve();
        getBridge().executeOnMainThread(() -> updater.install(getActivity()));
    }

    @Override
    protected void handleOnResume() {
        if (updater != null) updater.resume(getActivity());
    }
}
