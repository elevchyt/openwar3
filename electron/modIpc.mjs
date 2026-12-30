// Options → Mods, the shell's side of it: the mod store's calls for the page (electron/modStore.mjs),
// and the window a mod SITE is browsed in.
//
// The Hive Workshop, Mod DB and Nexus Mods refuse a plain fetch, and Nexus wants a member signed in.
// So their pages are SHOWN, in a window over the game, and the player presses the site's own
// download button; the first archive that arrives is taken from there. It is a plain web page: a
// session of its own (`persist:modsites`, so a login survives), no preload, no bridge back.

import { join } from "node:path";
import * as electron from "electron";
import { isArchive, parseLink } from "./downloadLink.mjs";

const { BrowserWindow, dialog, session, shell } = electron;
const PARTITION = "persist:modsites";
const web = (url) => /^https?:\/\//i.test(url);

/** Show `url` and resolve to the first archive downloaded there, `{ path, name }`, or null when the
 *  player closes the window without one. */
function browseFor(game, url, dir, cursor, { onProgress, signal }) {
  return new Promise((resolve, reject) => {
    const win = new BrowserWindow({
      parent: game, modal: process.platform !== "darwin", width: 1200, height: 820, title: "Choose the file to download", backgroundColor: "#101010",
      webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
    });
    const wc = win.webContents;
    const ses = session.fromPartition(PARTITION);
    // Somebody else's page: no camera, notifications or the rest of what it may ask for.
    ses.setPermissionRequestHandler((_wc, _what, answer) => answer(false));
    let taken = null;
    const done = (settle, value) => {
      ses.off("will-download", onDownload);
      signal.removeEventListener("abort", onAbort);
      if (!win.isDestroyed()) win.destroy();
      settle(value);
    };
    const onAbort = () => { taken?.cancel(); done(reject, new Error("cancelled")); };
    const onDownload = (event, item) => {
      const name = item.getFilename();
      if (taken || !isArchive(name)) return event.preventDefault();
      taken = item;
      const path = join(dir, `archive${/\.\w{1,5}$/.exec(name)?.[0].toLowerCase() ?? ""}`);
      item.setSavePath(path);
      win.hide(); // the game's own progress box takes over
      const host = new URL(url).hostname.replace(/^www\./, "");
      item.on("updated", () => onProgress({ stage: "download", host, received: item.getReceivedBytes(), total: item.getTotalBytes() }));
      item.once("done", (_e, state) => {
        if (signal.aborted) return;
        if (state === "completed") done(resolve, { path, name });
        else done(reject, new Error("The download did not finish. Try again."));
      });
    };
    ses.on("will-download", onDownload);
    signal.addEventListener("abort", onAbort, { once: true });
    win.on("closed", () => { if (!taken) done(resolve, null); });
    // The game's cursor on their page too, as the map sites' views wear it.
    if (cursor) wc.on("dom-ready", () => void wc.insertCSS(`*, *::before, *::after { cursor: ${cursor} !important; }`).catch(() => {}));
    // One window: a link that wants another opens in this one (Mod DB's mirrors, a sign-in).
    wc.setWindowOpenHandler(({ url: to }) => { if (web(to)) void wc.loadURL(to).catch(() => {}); return { action: "deny" }; });
    wc.on("will-navigate", (event, to) => { if (!web(to)) event.preventDefault(); });
    wc.on("before-input-event", (_e, key) => { if (key.type === "keyDown" && key.key === "Escape" && !taken) win.close(); });
    wc.on("did-fail-load", (_e, code, why, _to, main) => {
      if (main && code !== -3 && !taken) done(reject, new Error(`The page could not be opened (${why || code}).`)); // -3: replaced, by a download say
    });
    void wc.loadURL(url).catch(() => { /* did-fail-load has it */ });
  });
}

export function wireMods(ipc, store, { devFiles }) {
  /** The one import under way. */
  let running = null;
  /** The files last picked. The page is told their names and sizes, never where they are. */
  let picked = [];

  /** One import at a time, given up with the page that asked. Null when it was cancelled. */
  const job = async (event, run) => {
    if (running) throw new Error("A mod is already being imported.");
    const abort = (running = new AbortController());
    const page = event.sender;
    const gone = () => abort.abort();
    page.once("destroyed", gone);
    page.once("render-process-gone", gone);
    try {
      return await run({ signal: abort.signal, onProgress: (p) => { if (!page.isDestroyed()) page.send("ow3:mod-progress", p); } });
    } catch (err) {
      if (abort.signal.aborted) return null;
      console.warn("[mods]", err);
      throw err;
    } finally {
      running = null;
      if (!page.isDestroyed()) { page.off("destroyed", gone); page.off("render-process-gone", gone); }
    }
  };
  const words = (s) => String(s ?? "").slice(0, 120);

  ipc.handle("ow3:mod-list", () => store.list());
  ipc.handle("ow3:mod-started", () => store.started());
  ipc.handle("ow3:mod-arrange", (_event, rows) => store.arrange(rows));
  ipc.handle("ow3:mod-remove", (_event, id) => store.remove(String(id)));
  ipc.on("ow3:mod-cancel", () => running?.abort());
  ipc.handle("ow3:mod-reveal", (_event, id) => void shell.openPath(store.locate(String(id)) ?? store.dir));
  ipc.handle("ow3:mod-link", (event, { link, title, from, browse, cursor } = {}) => job(event, (opts) => {
    const about = { title: words(title), from: words(from) };
    if (!browse) return store.importLink(String(link), about, opts);
    const url = parseLink(link).href;
    return store.importFetched((dir) => browseFor(BrowserWindow.fromWebContents(event.sender), url, dir, String(cursor ?? ""), opts), about, opts);
  }));
  ipc.handle("ow3:mod-pick", async (event) => {
    let paths = devFiles; // a dialog cannot be driven, so a dev run may name the files
    if (!paths) {
      const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
        title: "Import a mod", buttonLabel: "Import", properties: ["openFile", "multiSelections"],
        filters: [
          { name: "Mods", extensions: ["zip", "7z", "rar", "mpq", "mdx", "mdl", "blp", "dds"] },
          { name: "All files", extensions: ["*"] },
        ],
      });
      paths = res.canceled ? [] : res.filePaths;
    }
    picked = paths;
    return picked.map((p) => p.split(/[\\/]/).pop());
  });
  /** `which`: places in the list `mod-pick` answered with, which together are one mod. */
  ipc.handle("ow3:mod-files", (event, which, title) => job(event, (opts) => {
    const paths = (Array.isArray(which) ? which : []).map((i) => picked[i]).filter(Boolean);
    if (!paths.length) throw new Error("No files were chosen.");
    return store.importFiles(paths, { title: words(title) }, opts);
  }));
}
