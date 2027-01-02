// What the desktop app remembers between launches. One small JSON file in Electron's own
// per-user directory — not localStorage, which belongs to a page and would be lost the day the
// app is served from a different port.
//
// Deliberately tiny and deliberately not a settings SYSTEM: the game's own options already have
// a home (src/data/options.ts, in the page's storage where the game can read them). This is only
// for what the SHELL needs to know before there is a page at all, which today is three things —
// where the player's Warcraft III folder is, whether to launch Chromium with vsync, and which
// RENDERER to launch it with (`"renderer": "webgl" | "software" | "experimental"`, electron/main.mjs;
// both launch switches, so the page's own store is read too late for them). The renderer is the
// one a player may have to edit BY HAND, when the rung they picked leaves no window to change it
// in — so it is always written out by name. A fourth is only ever written by hand:
// `"displayBackend": "wayland"` keeps a Wayland session's native window (electron/linuxDisplay.mjs).
// So is `"confineMouse": false`, which lets the mouse leave the window in the middle of a match
// (electron/mouseConfine.mjs). `graphicsCard` is which card draws on a machine with two
// (electron/graphicsCard.mjs); deleting it is the system's own choice.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

let file = null;

/** Point the store at the OpenWar3 data folder (`DATA_DIR`, see electron/dataDir.mjs). Called once, before `ready` — the vsync switch is read before there is a window. */
export function useSettingsDir(dir) {
  file = join(dir, "settings.json");
}

export function readSettings() {
  if (!file) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {}; // absent, or written by a version that wrote something else
  }
}

export function writeSettings(patch) {
  if (!file) return;
  const next = { ...readSettings(), ...patch };
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
  } catch (err) {
    console.warn("[OpenWar3] could not save settings:", err?.message ?? err);
  }
  return next;
}
