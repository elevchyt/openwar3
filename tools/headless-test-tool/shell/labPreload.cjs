// The preload of the HEADLESS TEST TOOL's window (docs/headless-tests.md, ./tool.mjs) — the
// bridge `ow3lab`, and nothing else. The page names maps and files; the shell decides what may
// be read, written or opened (a map file the user picked, a file of the CURRENT batch's folder).

const { contextBridge, ipcRenderer } = require("electron");

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld("ow3lab", {
  info: call("ow3lab:info"),
  remember: call("ow3lab:remember"),
  pickMap: call("ow3lab:pick-map"),
  readMap: call("ow3lab:read-map"),
  pickFolder: call("ow3lab:pick-folder"),
  checkFolder: call("ow3lab:check-folder"),
  savePreset: call("ow3lab:save-preset"),
  loadPreset: call("ow3lab:load-preset"),
  start: call("ow3lab:start"),
  stop: call("ow3lab:stop"),
  state: call("ow3lab:state"),
  openFolder: call("ow3lab:open-folder"),
  openFile: call("ow3lab:open-file"),
  watchReplay: call("ow3lab:watch-replay"),
  onEvent(fn) {
    const listener = (_e, payload) => fn(payload);
    ipcRenderer.on("ow3lab:event", listener);
    return () => ipcRenderer.off("ow3lab:event", listener);
  },
});
