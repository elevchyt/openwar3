// The preload of a HEADLESS INSTANCE (docs/headless-tests.md, src/headless/bridge.ts) — the whole
// of what a hidden match window may ask of the shell. Like the replay window's `ow3replay`
// (electron/replayPreload.cjs) it is a bridge of its own, not `preload.cjs` with things removed:
// no folder picker, no settings, no replay folder, no updater, no LAN beacon. It reads the
// player's install through `ow3-install://`, read-only, as every OpenWar3 page does, and plays
// the one job it was handed.

const { contextBridge, ipcRenderer } = require("electron");

const boot = ipcRenderer.sendSync("ow3headless:boot");
if (boot) {
  contextBridge.exposeInMainWorld("ow3headless", {
    contract: boot.contract,
    version: boot.version,
    job: () => ipcRenderer.invoke("ow3headless:job"),
    mapBytes: () => ipcRenderer.invoke("ow3headless:map"),
    progress: (p) => ipcRenderer.send("ow3headless:progress", p),
    matchLog: {
      combat: !!boot.combat,
      begin: (map) => ipcRenderer.invoke("ow3headless:log-begin", String(map ?? "")),
      append: (id, text) => ipcRenderer.send("ow3headless:log-append", String(id), String(text ?? "")),
      end: (id) => ipcRenderer.invoke("ow3headless:log-end", String(id)),
    },
    finish: (result, replay) => ipcRenderer.send("ow3headless:finish", result, replay ?? null),
    fail: (message) => ipcRenderer.send("ow3headless:fail", String(message ?? "")),
  });
}
