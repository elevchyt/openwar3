// Starting an AppImage from inside one: this app again (the X11 launch, a changed video option), or
// the new version an update has just put in its place.
//
// An AppImage's own runtime runs us out of a folder that goes away with this process (its mount,
// `.mount_…`, or `appimage_extracted_…` where there is no FUSE), so the FILE the player launched is
// what to start: `APPIMAGE`. But NixOS's `appimage-run` unpacks the AppImage itself, into a folder
// that stays (`~/.cache/appimage-run/<hash>`), and still sets `APPIMAGE` to the packed file. That
// file cannot mount itself inside its sandbox ("fusermount: mount failed: Operation not
// permitted"), so whatever started it there closed the game and nothing came back.

import { existsSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

/** `appimage-run`'s own script, on the PATH in its sandbox (nixpkgs `build-support/appimage`):
 *  given a packed AppImage it unpacks it, if it has not yet, and runs it. */
const NIX_RUNNER = "appimage-exec.sh";

/** The program that starts this app again, or null for `app.relaunch` (not an AppImage at all).
 *  Whatever runs from a folder that stays starts its own executable. */
export function restartProgram({ env = process.env, execPath = process.execPath } = {}) {
  if (!env.APPIMAGE) return null;
  return /\/(?:\.mount_|appimage_extracted_)[^/]*\//.test(execPath) ? env.APPIMAGE : execPath;
}

/** The program and arguments that start `file`, a packed AppImage: itself, unless this copy was
 *  unpacked by `appimage-run`, which then has to unpack that one too. */
export function startPacked(file, args = [], { env = process.env, execPath = process.execPath, exists = existsSync } = {}) {
  const program = restartProgram({ env, execPath });
  if (!program || program === env.APPIMAGE) return [file, args];
  const runner = (env.PATH ?? "").split(delimiter).filter(isAbsolute).map((dir) => join(dir, NIX_RUNNER)).find((p) => exists(p));
  return runner ? [runner, [file, ...args]] : [file, args];
}
