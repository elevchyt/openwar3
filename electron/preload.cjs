// The ONE bridge between the game page and the desktop shell.
//
// The renderer is a web page and gets no privileges (`nodeIntegration: false`,
// `contextIsolation: true`) — it reads the player's install through the same fetch it would use
// on the web, against the app's own `ow3-install://` scheme. What it cannot do from a page is
// the two things that are the SHELL's: ask the operating system for a folder, and remember the
// answer past this window. So those, and nothing else, are exposed here by name.
//
// No general "read this file" call is offered, and none should be: that would hand the page an
// arbitrary-read primitive to make the protocol handler's path checks pointless.

const { contextBridge, ipcRenderer } = require("electron");

/** Subscribe to a shell message; returns the unsubscribe. */
function listen(channel, fn) {
  const handler = (_event, ...args) => fn(...args);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
}

const maxFpsArg = process.argv.find((arg) => arg.startsWith("--ow3-max-fps="));

contextBridge.exposeInMainWorld("ow3native", {
  /** The frame-rate cap the page keeps (src/render/frameCap.ts), because the shell turned vsync
   *  off (electron/main.mjs). A number, not a call: it is fixed for the life of the window. 0 when
   *  vsync is on. */
  maxFps: maxFpsArg ? Number(maxFpsArg.slice("--ow3-max-fps=".length)) : 0,
  /** Options → Video → "Vertical Sync", which the SHELL keeps because it is a launch switch.
   *  `get` is the saved choice; `set` saves one for the next launch. */
  vsync: {
    get: () => ipcRenderer.invoke("ow3:vsync-get"),
    set: (on) => ipcRenderer.invoke("ow3:vsync-set", on === true),
  },
  /**
   * The window is closing (Alt+F4, the X, Exit Program). `fn` is the page's goodbye — a LAN
   * player's `leave` to the relay, so the room hears a departure rather than a drop — and the
   * shell holds the close until it settles (electron/main.mjs `CLOSE_GRACE_MS` at most). Handed
   * `true`, nobody has confirmed it yet: `false` back keeps the window open, because the page is
   * asking the player itself (electron/windowClose.mjs).
   */
  onClosing: (fn) => {
    ipcRenderer.on("ow3:closing", async (_ev, ask) => {
      let hold = false;
      try {
        hold = (await fn(ask === true)) === false;
      } finally {
        ipcRenderer.send(hold ? "ow3:close-held" : "ow3:close-ready");
      }
    });
  },
  /** A match is being played, so the mouse is to stay in the window; false = a menu, a pause or no
   *  match, and it may leave. What the shell does about it: electron/mouseConfine.mjs. */
  confineMouse: (on) => ipcRenderer.send("ow3:confine-mouse", on === true),
  /** Exit Program: the shell closes the window, so the close is held for `onClosing` as the X's is.
   *  A page that closes ITSELF (`window.close()`) is destroyed on the spot, with no `close` event. */
  exit: () => ipcRenderer.send("ow3:exit"),
  /** Quit and start the game again — how a saved vsync choice is applied without the player
   *  having to do it by hand. */
  relaunch: () => ipcRenderer.invoke("ow3:relaunch"),
  /** The no-WebGL screen (src/ui/noWebgl.ts). `report` writes what the page found beside what
   *  the shell knows about the GPU into `.logs/` and resolves to `{ file, softwareGl, renderer,
   *  experimentalFailed }`;
   *  `setSoftware` saves the software-rendering launch switch for the next launch. */
  gpu: {
    report: (probe) => ipcRenderer.invoke("ow3:gpu-report", String(probe ?? "")),
    setSoftware: (on) => ipcRenderer.invoke("ow3:software-gl-set", on === true),
  },
  /** Options → Video → "Renderer", which the SHELL keeps because every rung is a launch switch
   *  (electron/main.mjs RENDERER). `get` resolves to `{ saved, running, experimentalFailed }`;
   *  `set` saves a rung for the next launch; `ok` says this launch reached the menu drawing,
   *  which is what keeps an Experimental choice for the launch after. */
  renderer: {
    get: () => ipcRenderer.invoke("ow3:renderer-get"),
    set: (rung) => ipcRenderer.invoke("ow3:renderer-set", String(rung)),
    ok: () => ipcRenderer.invoke("ow3:renderer-ok"),
  },
  /** Options → Video → "Graphics Card" (electron/graphicsCard.mjs), a launch switch too. `get`
   *  resolves to `{ saved, cards }`, `cards` null on a machine with one; `set` saves the next
   *  launch's. `renderer.ok` above confirms a new card as well. */
  graphicsCard: {
    get: () => ipcRenderer.invoke("ow3:graphics-card-get"),
    set: (card) => ipcRenderer.invoke("ow3:graphics-card-set", String(card)),
  },
  /** `{ path, valid }` — the remembered folder, and whether it is still an install. A folder
   *  that has been moved or deleted is reported rather than silently re-asked for, so the
   *  screen can say which one it lost. */
  installPath: () => ipcRenderer.invoke("ow3:install-get"),
  /** Open the OS folder picker. Resolves to `{ path }`, to `{ refused }` for a folder OpenWar3 does
   *  not play (electron/install.mjs `describeRefusal`), or to null if the player cancelled. */
  pickInstall: () => ipcRenderer.invoke("ow3:install-pick"),
  /** The load gate's "Download from a link" (electron/downloadInstall.mjs): fetch the archive
   *  behind `link`, ask where to put it, unpack it and keep the Warcraft III folder found inside.
   *  `onProgress` gets `{ stage, host, received, total }`. Resolves as `pickInstall` does. */
  downloadInstall: async (link, onProgress) => {
    const stop = listen("ow3:install-download-progress", (progress) => onProgress?.(progress));
    try {
      return await ipcRenderer.invoke("ow3:install-download", String(link ?? ""));
    } finally {
      stop();
    }
  },
  cancelDownload: () => ipcRenderer.send("ow3:install-download-cancel"),
  /** Write the folder's CustomKeys.txt — the hotkey editor's Save (issue #156). ONE named file
   *  the shell resolves inside the install itself; the page names no path, so this is not the
   *  general write primitive the note above rules out. */
  saveCustomKeys: (bytes) => ipcRenderer.invoke("ow3:customkeys-save", bytes),
  /**
   * The MATCH LOG (src/game/matchLog.ts): `begin(map)` opens a file in the OpenWar3 data folder's
   * `.logs/` and resolves to its id (null if the disk said no), `append(id, text)` adds whole
   * lines to it, and `end(id)` closes it. The page names a map, never a path — the shell picks
   * the file, and rolls it over at about a megabyte (electron/logStore.mjs).
   */
  matchLog: {
    begin: (map) => ipcRenderer.invoke("ow3:log-begin", String(map ?? "")),
    append: (id, text) => ipcRenderer.send("ow3:log-append", String(id), String(text ?? "")),
    end: (id) => ipcRenderer.invoke("ow3:log-end", String(id)),
  },
  /**
   * REPLAYS (src/game/replay.ts, issue #158): `replays/` in the data folder. `saveLast` writes the match
   * that just ended as LastReplay, `keepLast(name)` copies it under a name, `list()` and
   * `read(name)` are the View Replay screen's, `remove(name)` the Save Replay panel's Delete. Names only — the shell picks the folder.
   */
  replays: {
    saveLast: (bytes, keep) => ipcRenderer.invoke("ow3:replay-save-last", bytes, keep ? String(keep) : undefined),
    keepLast: (name) => ipcRenderer.invoke("ow3:replay-keep", String(name ?? "")),
    /** Keep a replay downloaded from the collection under a name; resolves to the name kept. */
    add: (name, bytes) => ipcRenderer.invoke("ow3:replay-add", String(name ?? ""), bytes),
    list: () => ipcRenderer.invoke("ow3:replay-list"),
    read: (name) => ipcRenderer.invoke("ow3:replay-read", String(name ?? "")),
    remove: (name) => ipcRenderer.invoke("ow3:replay-delete", String(name ?? "")),
    /** Open the replay's folder in the system's file manager, the file selected. */
    reveal: (name) => ipcRenderer.invoke("ow3:replay-reveal", String(name ?? "")),
    /** Another version's replay (electron/replayBundles.mjs): `{ size, usable }` when that
     *  version published replay files, or null. */
    bundleInfo: (version) => ipcRenderer.invoke("ow3:replay-bundle-info", String(version ?? "")),
    /** Watch a replay in the version that recorded it: downloads that version's replay files
     *  (`onProgress({ received, total })`), and opens them in a window of their own with the
     *  options handed here. Resolves when that window is up. */
    watchVersion: async (request, onProgress) => {
      const handler = (_event, progress) => onProgress?.(progress);
      ipcRenderer.on("ow3:replay-bundle-progress", handler);
      try {
        return await ipcRenderer.invoke("ow3:replay-watch-version", request);
      } finally {
        ipcRenderer.off("ow3:replay-bundle-progress", handler);
      }
    },
  },
  /**
   * SAVED GAMES (src/game/save/saveFile.ts, issue #159): `saves/` in the data folder, beside
   * `replays/`. The game's own Save Game panel writes and deletes, Load Saved Game lists and reads.
   * Names only — the shell picks the folder.
   */
  saves: {
    write: (name, bytes) => ipcRenderer.invoke("ow3:save-write", String(name ?? ""), bytes),
    list: () => ipcRenderer.invoke("ow3:save-list"),
    read: (name) => ipcRenderer.invoke("ow3:save-read", String(name ?? "")),
    exists: (name) => ipcRenderer.invoke("ow3:save-exists", String(name ?? "")),
    remove: (name) => ipcRenderer.invoke("ow3:save-delete", String(name ?? "")),
    /** Open the save's folder in the system's file manager, the file selected. */
    reveal: (name) => ipcRenderer.invoke("ow3:save-reveal", String(name ?? "")),
  },
  /**
   * PRELOAD FILES (src/game/preloadFiles.ts, issue #448): `CustomMapData/` in the data folder, where
   * a map's "-save / -load" codes live. `all()` is the folder for a game to start from, `write` one
   * file at a path BELOW the folder — the shell refuses any path that would leave it.
   */
  mapData: {
    all: () => ipcRenderer.invoke("ow3:mapdata-all"),
    write: (path, bytes) => ipcRenderer.invoke("ow3:mapdata-write", String(path ?? ""), bytes),
  },
  /**
   * OPTIONS → MODS (src/mods/store.ts, electron/modStore.mjs): `mods/` in the data folder. `list` is in
   * order, highest priority first, `started` is the switched-on ones with their files, and `arrange` saves the order and the switches. `importLink` fetches
   * a link the player pasted, or with `browse` opens the page for them to download from; `pick` asks
   * for files and answers with their NAMES, and `importFiles` takes some of those as one mod. An
   * import resolves to the new mod's id, or null when it was cancelled.
   */
  mods: {
    list: () => ipcRenderer.invoke("ow3:mod-list"),
    started: () => ipcRenderer.invoke("ow3:mod-started"),
    arrange: (rows) => ipcRenderer.invoke("ow3:mod-arrange", rows),
    remove: (id) => ipcRenderer.invoke("ow3:mod-remove", String(id)),
    reveal: (id) => ipcRenderer.invoke("ow3:mod-reveal", String(id)),
    importLink: (request) => ipcRenderer.invoke("ow3:mod-link", request),
    pick: () => ipcRenderer.invoke("ow3:mod-pick"),
    importFiles: (which, title) => ipcRenderer.invoke("ow3:mod-files", which, String(title ?? "")),
    cancel: () => ipcRenderer.send("ow3:mod-cancel"),
    onProgress: (fn) => listen("ow3:mod-progress", (p) => fn(p)),
  },
  /** Keep a map a LAN game handed us, in the install's Maps\Download\ (src/assets/downloadedMaps.ts).
   *  The page names a FILE, never a folder: the shell puts it in that one folder or nowhere. */
  saveMap: (name, bytes) => ipcRenderer.invoke("ow3:map-save", String(name), bytes),
  /** The map list's right-click menu (src/assets/mapFiles.ts): open a map's folder in the system's
   *  file manager, and delete one (to the trash). A map is named by its key on the list, and the
   *  shell answers only for a map file under the install's `Maps` folder. */
  mapFiles: {
    reveal: (path) => ipcRenderer.invoke("ow3:map-reveal", String(path ?? "")),
    remove: (path) => ipcRenderer.invoke("ow3:map-delete", String(path ?? "")),
  },
  /**
   * The map list's Download Maps dialog (src/ui/mapSites.ts, electron/mapSitesView.mjs).
   * `fetch` reads an EpicWar page or file — the shell refuses any other address
   * (electron/mapSites.mjs). `view` shows a map site INSIDE the dialog: `show` places the site's
   * own web view over `rect` (page pixels), `bounds` moves it, `hide` takes it away, `nav` is the
   * dialog's Back / Forward / Reload / Home / Open-in-browser, `onState` hears where it is, and
   * `onEscape` the Escape the view swallowed. `onProgress` and `onDownloaded` hear the maps it
   * downloads — already written into Maps\Download\ (`saveError` says why when they could not be).
   */
  mapSites: {
    fetch: (url) => ipcRenderer.invoke("ow3:mapsite-fetch", String(url)),
    view: {
      show: (key, home, rect, cursor) => ipcRenderer.invoke("ow3:mapsite-view-show", String(key), String(home), rect, String(cursor ?? "")),
      bounds: (rect) => ipcRenderer.send("ow3:mapsite-view-bounds", rect),
      hide: () => ipcRenderer.send("ow3:mapsite-view-hide"),
      nav: (what) => ipcRenderer.send("ow3:mapsite-view-nav", String(what)),
      onState: (fn) => listen("ow3:mapsite-view-state", (state) => fn(state)),
      onEscape: (fn) => listen("ow3:mapsite-view-escape", () => fn()),
    },
    onProgress: (fn) => listen("ow3:mapsite-progress", (p) => fn(p)),
    onDownloaded: (fn) => listen("ow3:mapsite-downloaded", (name, bytes, saveError) => fn(name, bytes, saveError)),
  },

  /**
   * The OpenWar3s this machine can hear on the local network (electron/beacon.mjs), pushed as
   * the set changes. Each is `{ id, url }`, the url being one `LanLobby.addRelay` takes.
   *
   * A page cannot send or receive a datagram, which is the whole reason this call exists: it is
   * the one thing the desktop shell knows that the game cannot find out for itself. Nothing but
   * an ADDRESS crosses — no game state travels in a broadcast, and a beacon is never trusted for
   * anything except where to knock.
   *
   * Returns its own unsubscribe, because a listener that outlives the screen that made it would
   * keep a disposed lobby alive. Pair it with `servers()` for what is already known: the push
   * fires on CHANGE, so a subscriber that arrives after the beacon found somebody hears nothing.
   */
  servers: () => ipcRenderer.invoke("ow3:servers-now"),

  onServers: (fn) => {
    const handler = (_event, peers) => fn(peers);
    ipcRenderer.on("ow3:servers", handler);
    return () => ipcRenderer.off("ow3:servers", handler);
  },

  /**
   * The updater (electron/updates.mjs). `state()` is `{ phase, version, percent, error }`.
   * Nothing is fetched until `download()` and nothing replaces this build until `install()`, so
   * neither can happen to a player who did not ask: the game asks once, and then does both
   * behind a screen that says so (src/ui/updateOverlay.ts).
   */
  update: {
    state: () => ipcRenderer.invoke("ow3:update-state"),
    download: () => ipcRenderer.invoke("ow3:update-download"),
    install: () => ipcRenderer.invoke("ow3:update-install"),
    onChange: (fn) => {
      const handler = (_event, next) => fn(next);
      ipcRenderer.on("ow3:update", handler);
      return () => ipcRenderer.off("ow3:update", handler);
    },
  },
});
