# `src/overrides/` — OpenWar3's own layer on top of the game's UI files

Everything under `UI\FrameDef\` belongs to the player's Warcraft III install. We read it; we
never write it, and nothing in this repository is a copy of it (see the legal boundary in
[`AGENTS.md`](../../AGENTS.md) — OpenWar3 ships zero Blizzard assets).

So when OpenWar3 needs a control the 2003 UI has no frame for — the Computer+ checkbox of
issue #124, the Observer Mode switch that replaces a dropdown a single-player screen can do
nothing with — the change is expressed **here**, as a small file in the game's own FrameDef
language that is layered onto the screen at mount time:

| file | what it does |
| --- | --- |
| [`ui/GlobalStrings.fdf`](ui/GlobalStrings.fdf) | strings the game has no key for |
| [`ui/OptionsMenu.fdf`](ui/OptionsMenu.fdf) | Options → Gameplay: drops two rows, adds three — the Computer+ default at the end, the "Bars Visibility:" pulldown IN PLACE OF the game's "Always show Health Bars" checkbox (issue #401), and the "Healthbars:" pulldown under it — the hotkey editor's icon button beside "Hotkeys:", the "Maximum Zoom:" slider + edit box under "Show hotkeys on command buttons" (the panel SCROLLS since, through the manifest's `place`), and the "Detect Gamepad" button at the bottom (issue #162, this panel only); Options → Sound: drops "Sound Provider:", and the "Unit Responses" checkbox becomes a pulldown (Off / On / Less frequent) under "3D Positional Audio" |
| [`ui/EscMenuOptionsPanel.fdf`](ui/EscMenuOptionsPanel.fdf) | F10 → Options: the same edits, on the game's IN-GAME panel — three dead checkbox rows, the Network category and the Sound Provider readout out, the "Healthbars:", "Hotkeys:" and "Unit Responses:" pulldowns in, and the "Maximum Zoom:" row — for which the Voice Control download button and "Detect Gamepad" are left to the main menu's Options, so the rows fit without a scrollbar. Its frames deliberately share their names with the glue file's, which is how one `OPTION_DEFS` row binds on either screen |
| [`ui/EscMenuTemplates.fdf`](ui/EscMenuTemplates.fdf) | the in-game menus' shared templates: an open dropdown lights its row gold, as the glue menus' does, instead of the install's red — layered by the F10 menu and the F12 panels |
| [`ui/ChatDialog.fdf`](ui/ChatDialog.fdf) | the F12 panel outside a campaign, "Chat & Log": drops the recipient rows and the /squelch line, and puts the campaign's Message Log over the chat history |
| [`ui/AdvancedOptionsPane.fdf`](ui/AdvancedOptionsPane.fdf) | Custom Game → Advanced Options: adds a row, and replaces the Observers one. The LAN create screen layers the same file through a second manifest that adds the row and KEEPS the Observers one — on a hosted game that dropdown means what it says |
| [`ui/AdvancedOptionsDisplay.fdf`](ui/AdvancedOptionsDisplay.fdf) | the LAN game lobby's Advanced Options summary: adds the Computer+ row to the seven the game prints |
| [`ui/HotkeyEditor.fdf`](ui/HotkeyEditor.fdf) | the hotkey editor, a glue dialog of its own opened from Options → Gameplay (issue #156) — see docs/hotkeys.md |
| [`ui/Changelog.fdf`](ui/Changelog.fdf) | the changelog the main menu's version line opens (`ui/changelogDialog.ts`; the words are GitHub's release notes, `data/releaseNotes.ts`), in three looks: a dev build shows another with `?changelog=box\|stone\|list` |
| [`ui/ModsPanel.fdf`](ui/ModsPanel.fdf) | Options → Mods: the fourth category button (the column closes up to hold it), the panel with its scrolling description, a row template stamped once per mod, and the "Import Link" dialog. The mods themselves: `src/mods/`, `electron/modStore.mjs` |
| [`ui/Loading.fdf`](ui/Loading.fdf) | the loading screen: "Created by: <author>" under the minimap, for a map whose w3i names one |
| [`ui/LocalMultiplayerCreate.fdf`](ui/LocalMultiplayerCreate.fdf) | LAN → Create Game: adds the "Server:" row under the map list — this computer, the OpenWar3 server, or another watched server |

## How a layer is applied

[`index.ts`](index.ts) holds the manifest and the two halves of the mechanism:

* **`layer`** parses the override's FDF and registers its frames and strings in the screen's
  `FdfLibrary`, *winning* over the install's where a name collides. It runs once, at mount.
* **`applyOverride`** edits the resolved frame tree of one build: it REPOINTS the anchors of
  a row that is being replaced, DROPS the frames the override retires and ADOPTS the ones it
  adds into a named container. It runs on every build, because an FDF screen rebuilds its
  whole tree on resize.

`repoint` is the one of the three that is not obvious, and it is what changing a row in the
MIDDLE of a panel needs: an FDF panel is a chain, each row anchored by name to the row above
it, so a retired row takes the rest of the panel with it (an anchor to a frame that is not
there reads as "anchored to my parent"). An entry hands the retired frame's anchors to its
replacement, with a `dx`/`dy` for what the swap changes about the anchor's box — a POPUPMENU's
right edge does not sit where a checkbox's does.

Its `only` clause is for the other case: a row SPLICED INTO the chain rather than replacing
one. There the anchor frame stays exactly where it is and keeps whatever else hangs off it —
the Computer+ default's box keeps its own label — and the single row that was pushed down is the
only one to follow the newcomer. `only` names it.

Both are wired into `mountFdfScreen` through its `overrides` option, so a screen opts in with
one line and everything else about it is unchanged.

## Rules for a file in here

* **Write real FDF.** These are parsed by our own `parseFdf`, the same parser that reads the
  install's files, so anything legal there is legal here — and a reviewer who knows the game's
  UI language can read them without knowing ours.
* **Anchor to the game's frames, not to ours.** A new checkbox says
  `SetPoint TOPLEFT, "AutosaveReplayCheckBox", BOTTOMLEFT` — the row it sits under in the real
  screen — so it lands in the right place whatever else moves.
* **Say why, in the file.** A frame that exists only in OpenWar3 needs its reason next to it as
  much as any code does.
* **Never edit the install.** If a change seems to need it, it needs a file in here instead.
