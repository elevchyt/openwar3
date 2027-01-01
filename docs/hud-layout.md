# HUD Sidepanels and HUD Scale

Two rows on Options → Gameplay, on both the menu's panel and the in-match one. Both are
**Reforged's** (its strings are `HUD_SIDEPANELS` and `HUD_SCALE`); 1.30.4 has neither. They are
about the **bottom console alone**. The strip along the top (menu buttons, clock, resources) keeps
its size and its side panels.

- State: [`src/ui/hudLayout.ts`](../src/ui/hudLayout.ts) (`hudScale()`, `hudSidePanels()`,
  `onHudLayoutChange`). It imports nothing from the FDF side, because `data/options.ts` reads it and
  the headless tests build that. The slider's number is `ui/hudScaleRow.ts`.
- Range: 50 to 100. Ours: Reforged's own is in no file we can read.

## The two halves

The console is drawn by two overlays that must shrink together, toward the middle of the screen's
bottom edge.

- **The art** (`ConsoleUi.placeBottom`) is MOVED: every box in the lower half is re-placed in pixels
  from where the build put it. It is not a CSS transform, because a transformed tile is anti-aliased
  along its edges and the console's four would show a hairline of map where they meet. A drag of the
  slider therefore rebuilds nothing.
- **The widgets** (`.hud-console-skinned`) take one `transform: scale(var(--hud-scale))`, so type in
  pixels, `cqw` and canvases all come down by the same factor. Anything in there that is MEASURED in
  layout pixels (`clientWidth`) and used outside it must be multiplied by `hudScale()`: the carried
  item's icon is the one case. The command tooltip is scaled back up, since it is read, not aimed at.
- What floats above the console (messages, chat, the error line, voice plates, the touch buttons)
  comes down by `--console-drop`, zero for a watcher. The chat and error lines also go UP by
  `--groups-lift` while "Control Groups on HUD" has its row on the console's edge (docs/hotkeys.md). A new area there takes `overConsole(v)`, not
  `uiPx(v)`.
- A smaller band leaves more to fill either side, so `rootFrame` lays as many copies of the side
  panel as the smallest console needs on this stage.

## The portrait and the info panel

- **The bust hangs UNDER the console's art** (`ConsoleUi.mountPortrait`), between the black backing and
  the stone, so each race's own arch cuts it. `.hud-portrait` in the HUD is only the place to click.
- **Its camera is the model's own**, from where the artist put it. The MDX field is the angle across the
  frame's DIAGONAL (`verticalFov`, `src/render/modelViewer.ts`), as on the glue screens. Never dolly or
  pan it for one model: a bust that looks wrong has something else wrong.
- **The info panel is `SimpleInfoPanel.fdf`'s own numbers**, in `--fdf` (one FDF unit, set on
  `.hud-info-text`): every string but the name is 0.0085, an icon 0.032, a row 0.03125. The one thing the
  file does not say is where the rows start, which was measured off a 1.30.4 screenshot at 1080p. To check
  a change, shoot the console at 1920 × 1080 and lay the two pictures over each other: they register at a
  scale of exactly 1.

## The end caps

With the panels away the 1.30.4 console stops dead at a straight line through the minimap's frame:
its art was only ever drawn to run on. [`src/ui/consoleCaps.ts`](../src/ui/consoleCaps.ts) finishes
it off. A cap is **an outline of ours, an SVG path, cut at runtime out of the player's own side
panel**, and it ends where a piece of the art ends: the human merlon on its pilaster, the orc iron
corner on its post, the undead ridge on a bone post, the night elf's ivied trunk. The cut is
anti-aliased with a shaded rim, and the side that meets the console is untouched, so there is no
seam. Nothing of Blizzard's is shipped, and nothing was taken from Reforged's art.

- Paths are in the LEFT panel's texels (512 × 512; x = 512 meets the console, the band starts at
  row 160). The right panels are the left ones mirrored with their tops lower, hence a path each.
- `REMAKE` holds the outlines for OUR panels (`src/fallback/art/UI/Console/`), which an install from
  before 1.29 wears and whose pieces stand elsewhere. Redraw a panel there and its path must follow.
- A race that is none of the four (a whole-game mod's) has no outline, so it keeps its panels.
- **A mod's console may end by itself.** Kenshin Classic+ and Vision Mod fill a thirteenth of their
  `UITile05`/`06` (the end piece) and leave the rest empty, so the option had no panels to show and our
  outline trimmed art that was already finished. `isEndPiece` reads that off the picture. Then the mod's
  piece is always drawn, uncut, and the option shows the GAME's own panels behind it (`GAME_FOLDER` in
  `vfs/mods.ts`: a file as it is with no mod over it).
- **A mod's tiles may have a faint line down their edges**, one pixel over nothing. Kenshin Classic+'s
  human ones do, and the join of the first two crosses the portrait's window. `clearEdgeVeil` wipes it as
  the tile is decoded; no tile of the game's has one.
- **The six-slot cover** (`UITile-InventoryCover`) reaches across the info panel's right half. The game's
  picture is see-through there and a mod's need not be, so the info panel's widgets are drawn after it.
