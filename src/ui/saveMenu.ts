import type { DataSource } from "../vfs/types";
import { SAVE_EXT, type SaveSink } from "../game/save/saveSink";
import { shellErrorText } from "../assets/mapFiles";
import { openContextMenu } from "./contextMenu";
import { showGlueDialog } from "./glueDialog";

// A SAVED GAME's right-click menu, the same one on both lists that show saves: the Single Player
// menu's Load Saved Game (ui/fdfLoadSavedGame.ts) and the F10 menu's Save / Load panels
// (ui/escMenu.ts). Where the file is, and Delete, as a map and a replay have (docs/context-menu.md).

/** A save as its list names it: the file without our extension. */
export const bareSaveName = (file: string): string =>
  file.toLowerCase().endsWith(SAVE_EXT) ? file.slice(0, -SAVE_EXT.length) : file;

export interface SaveMenuHost {
  container: HTMLElement;
  vfs: DataSource;
  sink: SaveSink;
  /** GlobalStrings, with the English to fall back on. */
  str(key: string, fallback: string): string;
  /** The save is off the disk: take it off the list. */
  onDeleted(name: string): void;
}

/** Raise the menu for the save `name`, its corner at (x, y) in client pixels. */
export function openSaveMenu(host: SaveMenuHost, name: string, x: number, y: number): void {
  const reveal = host.sink.reveal;
  openContextMenu(x, y, {
    title: bareSaveName(name),
    items: [
      ...(reveal ? [{
        label: host.str("OPEN_FILE_LOCATION", "Open file location"),
        onPick: () => void reveal(name).catch((err: unknown) => say(host, shellErrorText(err))),
      }] : []),
      { label: host.str("DELETE", "Delete"), danger: true, onPick: () => askDeleteSave(host, name) },
    ],
  });
}

/** The game's own question (DELETE_MESSAGE), then the file goes. */
export function askDeleteSave(host: SaveMenuHost, name: string): void {
  void showGlueDialog({
    container: host.container,
    vfs: host.vfs,
    buttons: "yesno",
    dimmed: true,
    text: host.str("DELETE_MESSAGE", "Are you sure you want to delete the saved game '%s'?").replace("%s", () => bareSaveName(name)),
    onConfirm: () => void host.sink.remove(name).catch(() => false).then((gone) => {
      if (gone) host.onDeleted(name);
      else say(host, `The saved game '${bareSaveName(name)}' could not be deleted.`);
    }),
  });
}

function say(host: SaveMenuHost, text: string): void {
  void showGlueDialog({ container: host.container, vfs: host.vfs, buttons: "ok", dimmed: true, text });
}
