// A map's FILE, as the map list's right-click menu means it (ui/mapBrowser.ts): where it is on the
// disk, and taking it off.
//
// Both belong to the install DOOR the map came through, exactly as keeping a downloaded one does
// (assets/downloadedMaps.ts), and no door has to have both:
//
//   · the desktop app — both, in its shell (electron/install.mjs `mapOnDisk`, `removeMap`): the
//     file manager opens on the folder with the map selected, and Delete goes to the trash;
//   · the Android app — both, through the picked folder's grant (InstallStore.java), the folder
//     opening in Android's own Files app;
//   · `?dev` — both, through the dev server (tools/vite-plugin-dev-install.ts);
//   · a browser's picked folder — Delete alone. A page is never told a real path, so there is no
//     location for it to open;
//   · a folder read through `<input webkitdirectory>` — neither: it is a pile of read-only files.
//
// A missing one is a row LEFT OUT of the menu, never a row that fails.

/** A map is named by its key in the install's map list: `Maps\FrozenThrone\(2)EchoIsles.w3x`. */
export interface MapFileOps {
  /** Open the map's folder in the system's file manager, the file selected where it can be. */
  reveal?(path: string): Promise<void>;
  /** Take the file off the disk. Resolves once it is gone — already gone counts. */
  remove?(path: string): Promise<void>;
}

let ops: MapFileOps = {};

/** The install door's, set once at mount (vfs/loader.ts `loadProfile`). */
export function setMapFileOps(next: MapFileOps | null): void {
  ops = next ?? {};
}

export const mapFileOps = (): MapFileOps => ops;

/** Why a shell call failed, for a message box: Electron puts the IPC channel's name in front of the
 *  sentence the shell wrote ("Error invoking remote method 'ow3:map-delete': Error: …"). */
export function shellErrorText(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, "");
}
