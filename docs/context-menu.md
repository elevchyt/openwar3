# The context menu

**Every right-click menu in OpenWar3 is [`src/ui/contextMenu.ts`](../src/ui/contextMenu.ts).** Do not
draw another one, and do not restyle it for one screen: call `openContextMenu` with your rows.

```ts
import { closeContextMenu, openContextMenu } from "./contextMenu";

openContextMenu(x, y, {            // client pixels: an event's clientX / clientY
  title: "Echo Isles",             // optional: what was clicked, in the label gold
  items: [
    { label: "Open file location", onPick: () => reveal(path) },
    { label: "Favourite", checked: true, key: "F", onPick: toggle },
    { label: "Sort by", items: [ … ] },           // a submenu
    "-",                                          // a separator
    { label: "Delete", danger: true, onPick: ask }, // red: cannot be taken back
  ],
});
```

It places itself inside the window, closes on a press outside, Escape, a scroll, a resize or the
window losing focus, and holds the keyboard while it is up (arrows, Enter, a row's `key`). The
gamepad's D-pad walks its rows and nothing else (`MENU_ROWS`, `src/ui/gamepad.ts`). A screen that
can raise one calls `closeContextMenu()` in its `dispose`.

## The look

Warcraft III has one context menu of its own: Battle.net's chat room raises it on a name
(`UI\FrameDef\Glue\BattleNetChatActionMenu.fdf`; `UI\MiscUI.txt` [FontHeights] calls it "items in the
right-click context menu in Battle.net" and gives its type 0.011). Its shape is that menu's — a title,
rows under it, the corner at the pointer. Its ART is the glue PULLDOWN's dropped list
(`StandardPopupMenuMenuTemplate`: the blue bevelled border, gold on the row under the pointer), which
the developer picked out of five variations ("Menu blue"). Ticks, icons, key hints, separators and
submenus are ours. The art is read from the player's install as it mounts (`setContextMenuSkin`,
`main.ts`), and the styles are the `.ctx-*` block in `src/style.css`.

## Rules for a new one

- **On an FDF list**, set `ListControl.onContext = (value, x, y) => …` (`src/ui/fdf/widgets.ts`). A
  right click does not pick the row it lands on, and a greyed row still answers.
- **Leave out a row that cannot work here**; do not grey it and do not let it fail. If no row is
  left, raise no menu.
- **Anything that cannot be taken back asks first**, on the menus' own Yes/No box:
  `showGlueDialog({ buttons: "yesno", dimmed: true, … })`. `dimmed` is the dark backdrop our own
  modals stand on. Name the thing in the question, and what failed in an `"ok"` box after.
- **Words** come from the game's `GlobalStrings.fdf` where it has them (`DELETE`,
  `DELETE_REPLAY_MESSAGE`), else from ours, `src/overrides/ui/GlobalStrings.fdf`.

## The menus there are

| Where | Rows |
|---|---|
| A map, on Custom Game and on the multiplayer create screen (`src/ui/mapBrowser.ts`) | Open file location, Delete |
| A replay, on View Replay (`src/ui/fdfViewReplay.ts`) | Open file location, Delete |
| A saved game, on Load Saved Game and in the F10 menu's Save and Load panels (`src/ui/saveMenu.ts`) | Open file location, Delete |

What each can do depends on how the game is running (`src/assets/mapFiles.ts`, `ReplaySink.reveal`,
`SaveSink.reveal`):

| | Open file location | Delete |
|---|---|---|
| Desktop app | Electron's `shell.showItemInFolder`: Explorer with the file picked on Windows, the file manager (`org.freedesktop.FileManager1`) on Linux. On Linux a fullscreen game is minimized first, or the window opens underneath it. | A map goes to the system's trash, or is deleted where there is none. A replay or a saved game is deleted. |
| `pnpm dev` | The same, through the dev server, for a page on this machine only (`tools/shell-files.ts`) | The same |
| Android | A map's FOLDER in the Files app (Android cannot point at one file). Not for a replay or a saved game, which are in the app's private storage. | Deleted: there is no trash behind a picked folder |
| A browser tab | Not there: a page cannot open a folder | A map, if the folder was picked with write access. A replay or a saved game, out of the browser's storage |

The page names a file and the shell decides whether it may be touched: `mapOnDisk`
(`electron/install.mjs`) answers only for a `.w3m`/`.w3x` under the install's own `Maps\`, and the
Android store applies the same rule. `tools/tests/map-files-test.mjs` is mostly what they refuse.
