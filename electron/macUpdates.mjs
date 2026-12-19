// The macOS update NOTICE — what stands in for electron/updates.mjs on a Mac (docs/macos.md).
//
// electron-updater cannot replace a Mac build here: Squirrel.Mac checks the new app's code
// signature against the running one's designated requirement, and an AD HOC signature's
// requirement is its own cdhash, which no other build can ever meet. It would also need a ZIP
// and `latest-mac.yml` beside the DMG, which the release does not carry.
//
// So the Mac is told, and the player fetches it — the same question in the same game dialog
// (src/ui/updatePrompt.ts), with `manual` set so that a Yes opens the DMG in the player's
// browser instead of putting up a download screen. Same shape as `startUpdates`'s return, so
// main.mjs wires it identically; `install` has nothing to do.
//
// The release is read off GitHub's API rather than a metadata file: the newest PUBLISHED
// release, and its `-universal.dmg` (the one the macOS release workflow uploads). A release whose
// DMG is not on it yet — the workflow runs after publication — is not offered, so a player is
// never sent to a page with nothing to download.

/** The repository `build.publish` in package.json names, which the other platforms' updater
 *  reads from `app-update.yml`. */
const LATEST = "https://api.github.com/repos/elevchyt/openwar3/releases/latest";

const IDLE = { phase: "idle", version: null, percent: 0, error: null, manual: true };

/** `0.4.52` against `0.4.9`, numerically, field by field. A pre-release suffix is ignored: the
 *  latest-release endpoint never returns a pre-release. */
export function newerVersion(latest, current) {
  const parts = (v) => String(v).replace(/^v/, "").split("-")[0].split(".").map((n) => Number.parseInt(n, 10) || 0);
  const a = parts(latest);
  const b = parts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

/** The DMG a release offers a Mac: the universal one, else any DMG. */
export function macAsset(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  return assets.find((a) => /-universal\.dmg$/i.test(a?.name ?? "")) ?? assets.find((a) => /\.dmg$/i.test(a?.name ?? "")) ?? null;
}

export function startMacUpdates({ currentVersion, openExternal, onChange, log, fetchFn = globalThis.fetch } = {}) {
  let state = { ...IDLE };
  let url = null;
  const set = (patch) => {
    state = { ...state, ...patch };
    onChange?.(state);
  };

  return {
    get state() { return state; },
    async check() {
      if (typeof fetchFn !== "function") return;
      set({ phase: "checking", error: null });
      try {
        const res = await fetchFn(LATEST, {
          headers: { Accept: "application/vnd.github+json", "User-Agent": "OpenWar3" },
          signal: AbortSignal.timeout?.(15_000),
        });
        if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
        const release = await res.json();
        const version = String(release?.tag_name ?? "").replace(/^v/, "");
        const asset = macAsset(release);
        if (!version || !asset || !newerVersion(version, currentVersion)) {
          set({ phase: "none", version: null });
          return;
        }
        url = asset.browser_download_url;
        set({ phase: "available", version });
      } catch (err) {
        // As on the other platforms: failing to reach GitHub never stops the game starting.
        log?.warn?.("[OpenWar3] mac update check failed:", err);
        set({ phase: "error", error: String(err?.message ?? err) });
      }
    },
    /** The player said yes: the DMG opens in their browser, and the game carries on. */
    download() {
      if (state.phase !== "available" || !url) return;
      void openExternal(url);
      set({ phase: "none" });
    },
    install() {},
  };
}
