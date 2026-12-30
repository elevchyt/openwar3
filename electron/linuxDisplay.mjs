// A WAYLAND SESSION PLAYS THROUGH X11 (XWayland), so the screen's edges scroll the map.
//
// Electron 38 and later opens a native Wayland window in a Wayland session. A player on
// CachyOS/Hyprland could not edge-scroll reliably in one, and starting the game with
// `--ozone-platform=x11` fixed it. What the compositor does differently at the edge was never
// measured. XWayland is where Wine and Proton games normally run, and X11 is what the game is
// developed on, so every Wayland session gets it rather than the one desktop that was reported.
//
// Chromium picks the platform BEFORE the main script runs: `app.commandLine.appendSwitch` and a
// changed environment were both tried from here and both ignored (Electron 44). Only a real
// command-line argument is heard, so the app starts itself again with it, before `ready` and so
// before there is a window. It costs about 0.1 s, plus the AppImage's own mount.
//
// A player who wants the Wayland window (XWayland can look soft under fractional scaling) says so
// with `"displayBackend": "wayland"` in settings.json, or by passing `--ozone-platform=wayland`.
//
// OURS, not the game's: Warcraft III never ran on Linux.

import { existsSync } from "node:fs";

/** The argument Chromium listens to. */
export const X11_ARG = "--ozone-platform=x11";

/** Is a LOCAL X server there to be used? `DISPLAY` can outlive its server, and an app told to use
 *  one that is gone does not start at all, so its socket is looked for too. */
function hasXServer(display, exists) {
  const local = /^(?:unix)?:(\d+)(?:\.\d+)?$/.exec(display ?? "");
  return !!local && exists(`/tmp/.X11-unix/X${local[1]}`);
}

/**
 * Should this launch start itself again on X11? `ozone` is the platform Chromium chose for it
 * (the `ozone-platform` switch as it stands when the main script runs). False on the second
 * launch by the argument it carries, so there is no loop to fall into.
 */
export function wantsX11({ platform = process.platform, argv = process.argv, env = process.env, ozone, saved = {}, exists = existsSync }) {
  if (platform !== "linux" || ozone !== "wayland") return false;
  if (saved.displayBackend === "wayland") return false;
  if (argv.some((a) => a.startsWith("--ozone-platform"))) return false; // the player's choice, or ours
  return hasXServer(env.DISPLAY, exists);
}

/**
 * The program that starts this app again, or null for `app.relaunch` (not an AppImage at all).
 *
 * An AppImage's own runtime runs us out of a folder that goes away with this process (its mount,
 * `.mount_…`, or `appimage_extracted_…` where there is no FUSE), so the FILE the player launched is
 * what to start: `APPIMAGE`. But NixOS's `appimage-run` unpacks the AppImage itself, into a folder
 * that stays, and still sets `APPIMAGE` to the packed file. That file cannot mount itself inside
 * its sandbox ("fusermount: mount failed: Operation not permitted"), so a Wayland launch there
 * closed and never came back. Whatever runs from a folder that stays starts its own executable.
 */
export function restartProgram({ env = process.env, execPath = process.execPath } = {}) {
  if (!env.APPIMAGE) return null;
  return /\/(?:\.mount_|appimage_extracted_)[^/]*\//.test(execPath) ? env.APPIMAGE : execPath;
}
