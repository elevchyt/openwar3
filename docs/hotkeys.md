# Hotkeys — which key presses which button

Options → Gameplay → **"Hotkeys:"** offers three, and the row is OpenWar3's
([`src/overrides/ui/OptionsMenu.fdf`](../src/overrides/ui/OptionsMenu.fdf)): the 2003 screen had
a checkbox here instead, "Custom Keyboard Shortcuts", which is one of the three answers rather
than the whole question (issue #142).

Read this before touching [`src/data/hotkeys.ts`](../src/data/hotkeys.ts),
[`src/data/customKeys.ts`](../src/data/customKeys.ts), the key handler in
[`src/ui/hud.ts`](../src/ui/hud.ts), or `cmdSection` in
[`src/render/mapViewer.ts`](../src/render/mapViewer.ts).

| rung | where the key comes from | where it is implemented |
|---|---|---|
| **Legacy** (default) | a letter the DATA carries — `Hotkey` on the ability/unit/upgrade/item row, or `Hotkey` in the `[Cmd*]` section for the engine's own buttons | nowhere: it is what the card has always done |
| **Grid** | the button's PLACE on the card | `hotkeys.ts`, in the HUD's key handler |
| **Custom** | the player's `CustomKeys.txt` | `customKeys.ts`, at the SLK boundary |

**The three are not three implementations of one thing, and that is the point.** Grid is a
KEYBOARD scheme — it changes how a key finds a button and reads nothing about the button. Custom
is a DATA overlay — it changes which letter is written on the button, and the card then finds it
by letter exactly as Legacy does. Which is why `gridHotkeys()` answers **false** for `custom`,
and why nothing in the HUD's key handler mentions custom keys at all.

## Grid

The command card is 4×3 and so is the block of keys under the left hand, row for row:

```
 Q W E R        ← the card's top row
 A S D F        ← its middle row
 Z X C V        ← its bottom row
```

The pockets move with it and take the 2×3 block immediately to the right of that hand — **T/Y,
G/H, B/N** — which is the same shape the numpad's 7/8, 4/5, 1/2 has. The numpad stays live
either way, being a place too.

Every grid key is read off **`KeyboardEvent.code`**, never `.key`. Grid is a claim about the
SHAPE of the keyboard: the top-left four keys are the card's top row whatever the layout prints
on them. Legacy is the opposite — a letter the data names — and goes on reading `.key`.

The pockets are asked **before** the card. The two sets of letters do not overlap, but an
inventory key is the more specific claim, which is the same way round as the numpad block above
it in the handler.

The tooltip has to move with the binding or it lies: Legacy gilds the key inside the name because
that is where the key came from (`|cffffcc00M|rove`), and a grid key is nowhere in the name. So
`gridTitle` strips the gilding and prints the real key after the name — "Train Peasant (Q)",
"Potion of Healing (T)" — in the parentheses and the `|cfffed312` gold the game's own
`ITEM_NAME_HOTKEY` uses for exactly this.

## The autocast switch

The original has one way to switch an autocast, a right click on its button, and so does OpenWar3.
One press of the hotkey, like the left click, CASTS: `pushAbilityButtons` gives every autocast button
`ability:` as its `id` and `autocast:` as its `altId`, and only a stance (`isStance`: Defend, Magic
Defense, Prioritize) has the toggle on both. (A double tap of the hotkey that switched the autocast
was ours for a while and was taken back out at the developer's request.)

The HUD also swallows every Ctrl + letter during a match: Ctrl held over an order means "active
subgroup only", so Ctrl+R is a legal order that would otherwise reload a browser tab.

## Custom — `CustomKeys.txt`

**The format documents itself.** `CustomKeyInfo.txt` ships in every install and is the source for
everything in this section; `CustomKeysSample.txt` beside it is the whole default set written
out, ready to edit. Read those before this.

A section is an OBJECT ID — a unit, an ability, an upgrade, an item — or one of the engine's own
`[Cmd*]` sections, and it may set **eleven** fields and no others:

| family | fields |
|---|---|
| hotkeys | `Hotkey`, `Unhotkey`, `Researchhotkey` |
| button positions | `Buttonpos`, `Unbuttonpos`, `Researchbuttonpos` — `x,y`, x=0 leftmost … x=3 rightmost, y=0 top … y=2 bottom |
| tooltips | `Tip`, `Untip`, `Researchtip`, `Revivetip` (the altar's), `Awakentip` (the tavern's) |

A tavern does not *revive* a hero, it **awakens** one — the game's own word, in its own comment:
`Units\MiscGame.txt` says "Max awaken (tavern) cost of a hero" over `HeroMaxAwakenCostGold`, and
the whole ladder that prices it is spelled `Awaken*` where the altar's is `Revive*`. So the two
tips are two fields on two buttons. The stock data writes them **alike** on all 89 hero rows that
carry either (Blizzard wrote "Revive <hero>" for both, because "Revive" is still the word the
player sees), which means a `CustomKeys.txt` that moves only one of them is the only way to
watch them being read separately.

A comma list is one value **per level**, for the actions that have levels: `[Rhme]
Hotkey=X,Y,Z` is the three ranks of the human melee upgrade, and `Tip=` takes three to match.

**Eleven and not one more.** `OVERRIDABLE` is a closed list on purpose. This file is the
player's — hand-edited, or written by one of the hotkey generators everybody uses — and it is
merged straight onto the game's own data tables. A blanket merge would let it rewrite a damage
column. It may rebind and re-word; it may not change the game, and
[`tools/tests/custom-keys-test.cjs`](../tools/tests/custom-keys-test.cjs) pins that.

### Where it is merged

Each of the four registries (units, abilities, upgrades, items) and `commandStrings` builds a
`MappedData` out of the install's `*Strings.txt` / `*Func.txt` and then reads `Hotkey` / `Tip` /
`Buttonpos` off it. The overlay goes on **there**, one `layCustomKeys` per table — so the command
card, the learn page, the shop and every tooltip read the player's value without knowing this
feature exists. That is also what the file says it does: "Entries in this file will override the
existing default shortcuts."

The engine's own buttons are the half with no object row to carry an edit, and a real
CustomKeys.txt moves them constantly (`[cmdrally] Hotkey=F`). Theirs land in
`Units\CommandStrings.txt`'s table, which is why **the letters are no longer retyped at
`cmdSection`'s fifteen call sites**: a letter written in `mapViewer.ts` is a letter no
CustomKeys.txt can move.

### Three traps, each of which fails silently

1. **Line endings.** mdx-m3-viewer's `IniFile` splits on `"\r\n"` and nothing else. This is the
   one game file a PLAYER writes — on any OS, in any editor, or by a generator — so an LF-only
   file is not a corner case, and unnormalised it parses as one enormous line and yields no
   sections at all. Which looks exactly like "custom keys do nothing".
2. **Casing.** The game's rows are `Anei`, `CmdRally`, `Rhme`; a real file says `[anei]`,
   `[cmdrally]`. `MappedData.getRow` is an exact lookup, so a straight `load()` of the file mints
   a second `anei` row beside `Anei` and overrides nothing. The overlay therefore walks the
   TARGET's rows and matches case-insensitively, which also means a row is only ever
   **overridden, never invented**: a section naming something the install does not have finds
   nothing and is dropped.
3. **`Hotkey=` is sometimes a NUMBER.** `[CmdCancel] Hotkey=27` is in the shipped file, and 27 is
   `VK_ESCAPE` — the engine writes a virtual-key code where the key has no letter, and the Tip
   says so in words ("Cancel (|cffffcc00ESC|r)"). Read as a letter it is "2". `keyName` resolves
   the codes it can name and answers "" for the rest, leaving the caller's own key standing.

### Where the file lives

`CustomKeyInfo.txt` names two places in two consecutive paragraphs — the 1.30 user-data path
`Documents\Warcraft III\CustomKeyBindings\CustomKeys.txt`, and then "once a customization file
has been created in the **installed folder**". The user-data folder is outside the install and
therefore outside everything a folder pick can see, so what OpenWar3 honours is the
installed-folder spelling, plus the same `CustomKeyBindings\` sub-folder inside the install in
case the player kept that shape when they moved the file where the game could be pointed at it.

It is a LOOSE file beside the exe, not an archive entry, so it cannot arrive through the
`DataSource` every other table is read from. It rides on `PickedInstall.customKeys` instead and
is handed to the data layer by `loadProfile` — the one function all three install doors pass
through (the browser's picker, the desktop app's manifest, the `?dev` boot), which is the same
reason the version gate is asked there.

### What it does not reach

* **A map's own object data wins.** `w3u`/`w3a` edits are applied after the SLKs. A map's custom
  ability has an id no CustomKeys.txt could have named anyway; a base ability whose hotkey a map
  deliberately moved keeps the map's. (`uawt`, the map-data half of `Awakentip`, was itself on
  that unimplemented list until issue #142 — so a map that set it was setting nothing. It lands
  now, on `UnitDef.awakenTip`.)

## The editor (issue #156)

With "Hotkeys:" on **Custom**, an icon button stands to the right of the pulldown
(`HotkeyEditorButton` — Battle.net's Profile button restated: `StandardIconicButtonTemplate`
with the `bnet-mainmenu-profile-up/down/disabled.blp` faces) and opens the hotkey editor — the in-game version of the web
generators players write this file with (the issue links jcfields' warcraft3-hotkey-editor). It
is a modal glue dialog of ours ([`src/overrides/ui/HotkeyEditor.fdf`](../src/overrides/ui/HotkeyEditor.fdf),
[`src/ui/hotkeyEditor.ts`](../src/ui/hotkeyEditor.ts)): race tabs, the race's units, the chosen
unit's command card, and the selected button's key.

* **The catalog is read, not listed.** [`src/data/hotkeyCatalog.ts`](../src/data/hotkeyCatalog.ts)
  builds every card from the tables the game builds its own from — `abilList`/`heroAbilList`,
  the func rows' `Trains`/`Researches`/`Upgrade`/`Builds`/`Sell*`/`Makeitems`, and the `[Cmd*]`
  sections with `CommandFunc.txt`'s positions. The roster is `UnitUI.slk` `special` = 0,
  `campaign` = 0, `inEditor` = 1, plus the tavern heroes, the neutral shops and three melee
  forms. A hero has a second card (`Research*` fields), a worker a Build card.
* **The card is the in-game card.** Its buttons wear the same corner key badge
  (`.hud-count-badge.hud-hotkey-badge`), a key two buttons share goes red, and a button is
  DRAGGED to another slot to move it (swapping `Buttonpos` with whatever was there). The drag is
  pointer events and a picture of the icon, never HTML5 drag-and-drop: that would put the
  browser's drag cursor on screen.
* **The General tab** (first of the six, [`src/data/generalKeys.ts`](../src/data/generalKeys.ts),
  [`src/ui/hotkeyGeneral.ts`](../src/ui/hotkeyGeneral.ts)) holds the keys that belong to no
  unit, and the unit list lists its GROUPS while it is up: Unit Orders, Selection, Control
  Groups, Camera, Inventory, Interface. Every key on it is editable. The order buttons are in the
  file's reach: `[CmdMove]` … `[CmdCancel]` are sections like any other, and one edit moves that
  key on every card. Everything else is fixed in 1.30.4, so those bindings are OURS (next bullet).
  The rows are in the game's own words: `UI\HelpStrings.txt` (the in-game Help page) sorted by key, the minimap column's
  `MINIMAP*TOOLTIP` strings for Alt-G/T/A/R, Tip50 for the keypad pockets, Tip53 for Shift, and
  our own "-" (issue #131) and the autocast double tap.
* **The general keys** ([`src/data/generalBinds.ts`](../src/data/generalBinds.ts)) are kept in
  localStorage (`openwar3.generalKeys`), never in the player's `CustomKeys.txt`, and hold on the
  Custom rung alone. A binding is a chord by PLACE (`Ctrl+KeyC`). No handler knows about them:
  [`src/ui/generalKeyInput.ts`](../src/ui/generalKeyInput.ts) is the window's first listener and
  REWRITES a press of the player's chord into the game's own, and makes the stock key that was
  moved away from dead. So a new key of the game's is answered in `hud.ts` or `mapViewer.ts` by its
  stock chord and gets a row in `GENERAL_BINDS`; nothing else. Rules: binding a key another action
  has SWAPS the two (nothing is ever without a key); a chosen key beats a stock chord; a group's
  key, a hero's and Tab take no modifier of their own, since Ctrl and Shift over them mean
  something; what Shift, Ctrl and Alt do is three separate sets (over an order, a selection, a
  group key); a letter given away here is refused on a card. Only trusted events are translated,
  because the gamepad dispatches the game's own keys and means them. A string that prints a key
  goes through `rekeyed`.
* **`UI\MiscUI.txt` [Hotkeys] beats the card** (`isStockChord`): Alt-S is the Save menu, never the
  S on a Peasant's card. F6 saves as "QuickSave" (the file's own `QuickSaveFile`).
* **Esc, Shift, Tab, Alt, Ctrl, F1–F12 and the number row are reserved** (`reservedKey`) — each
  already means something on every card (cancel, queue/add, subgroups, the two held-order
  modifiers, heroes and menus, the ten control groups), and the HUD answers them before it asks
  the card. A digit typed on the numpad is refused too: it writes the same `Hotkey=7` into the
  file. Pressing one while setting a key says so in the status line and keeps listening, on the
  race tabs as on General; a key is a LETTER. A digit already in the player's file is left as it
  is — only the editor refuses to write one. Esc is taken for Cancel alone.
* **Tooltips are not edited.** The heading shows the tooltip as the game draws it, and its
  gilded letter follows the key on its own (`retip`) — in the game's style (`|cffffcc00M|rove`)
  or a generator's bracket (`(|cffffcc00Q|r) Move`), whichever the tip already uses.
* **The file is edited in place** ([`src/data/customKeysDoc.ts`](../src/data/customKeysDoc.ts)):
  comments, blank lines, section order and sections the editor has no button for all survive a
  save, and a value set back to the install's own is taken OUT of the file. It reads INI itself,
  because mdx-m3-viewer's `IniFile` strips a value's outer quotes and so reads a quoted per-level
  list (`Tip="a, b","c"`) wrong. The bytes are UTF-8, as the game's own files are; the read also takes an ANSI file (`src/vfs/gameText.ts`).
* **Set All to Grid** ([`src/data/hotkeyEdits.ts`](../src/data/hotkeyEdits.ts)) writes the Grid
  rung down as letters: every key becomes the letter of the cell its button is in, so a player can
  start from the grid and change single keys (Cancel on Esc rather than V). It replaces every key
  they had, so it asks first, as Reset All does. A button they MOVED keeps its place and takes that
  place's letter. It covers every section with a key and a cell, not only the melee cards shown,
  and Reset All clears the same set. A letter cannot follow a button the game moves along because
  two ask for one cell (Grunt and Demolisher at 0,0) or because it names none (Boots of Speed), so
  those also get a `Buttonpos` — the cell and the key then always agree. Two rows with one stock
  key are one button in two forms (Head Hunter / Berserker) and go on sharing.
  Destroyer Form (`[Aave]`) has a cell and no key, and wears the Destroyer's (`[ubsp]`), so the two
  are bound together. ONE clash is left: on the Ancient of Wonders, Uproot (every Ancient's) and
  Select User (every shop's) both ask for 3,2 and so are both V, where the Grid rung has Select User
  on C. Neither row can move for one building: the Goblin Merchant's card has no free cell.
* **Cancel is four sections and one button.** `[CmdCancel]`, `[CmdCancelBuild]`,
  `[CmdCancelTrain]` and `[CmdCancelRevive]` are bound together, or Cancel would be Esc while
  aiming and V over a training queue. Esc may be pressed for it and for nothing else; that takes
  its lines out of the file, Esc being the stock key. In a match Esc always cancels as well.
* **Saving goes back through the door the install came in by** (`PickedInstall.saveCustomKeys`):
  the browser picker's directory handle (asking for write permission on the Save click), the
  desktop shell's `ow3:customkeys-save` (bytes only; the shell names the path), and the dev
  server's `POST /wc3/customkeys`. A Firefox `webkitdirectory` pick has no writer, so there the
  saved keys last for the session and the editor says so. Either way the text becomes the file
  the next match reads (`saveCustomKeys` → `setCustomKeys`).

`tools/tests/general-keys-test.cjs` pins the general keys. `tools/tests/custom-keys-editor-test.cjs` pins the in-place writer, the re-gilding and the catalog.

## Showing the key on the button

Options → Gameplay → **"Show hotkeys on command buttons"** (ON by default) prints the key that
presses each command button in the button's top-left corner. It is not a 2003 row — the game
names a key only inside the tooltip — so the checkbox is ours (`ShowHotkeysCheckBox` in
`src/overrides/ui/OptionsMenu.fdf`) and so is its string. The box is NOT new art: it is the same
`countBadge` / `CommandButtonNumberOverlay` box the game stamps a quantity into (item charges, a
shop's stock, unspent skill points), so the key and a count read as one family.

* **What it prints follows the scheme.** Legacy and Custom print the button's own `hotkey`; Grid
  prints the slot's letter (`gridCommandKey`). A named key is shortened to its keycap —
  `[CmdCancel] Hotkey=27` is VK_ESCAPE and prints "Esc", in a smaller face (`.long`).
* **A passive or a greyed-out button prints nothing**, because neither takes a press and the key
  handler skips both. A button you merely cannot afford answers its key, so it keeps it.
* **A pocket prints its key too, when the item in it can be used**: a potion or a Sundering Blade
  wears its letter, a passive item wears none, and its tooltip's title names no key either (the
  1.30.4 client, seen in Grid on Test of Balance). Legacy prints the keypad's digit.
* **The key is always top-left**, in a box about a third of the button (a count's is half), so it
  never collides with a count. A count (a shop's stock) keeps the bottom-right; the learn-skill
  button's unspent points sit bottom-right too, at the same size as every other count (`style.css`,
  `.hud-cmd .hud-count-badge:not(.hud-hotkey-badge)`). That button is
  on every hero's card whether or not there is a point to spend; with none it wears no count.

## Showing how far a button reaches

Options → Gameplay → **"Show range indicators"** (OFF by default), the row under it, is ours as
well: `RangeIndicatorsCheckBox`, in both panels. While an ability's button or a pocket is hovered,
and for as long as the order is armed, a soft green circle on the ground shows how far it reaches
from the unit or building it belongs to. [`src/game/rangeIndicator.ts`](../src/game/rangeIndicator.ts)
answers how far, `RtsController.rangeRings` round whom, and the ring is drawn by
`render/uberSplatOverlay.ts` (`SplatOptions.range`).

* **An aimed ability** shows its `Rng1` plus the caster's own radius, because the sim measures a cast
  from hull to hull (`SimWorld.castGap`): a body the circle touches is in reach. Blink's is its
  `DataA`, a Moon Well's its `Area1`, and an arrow's (Searing, Cold …) the weapon's range.
* **A pressed one** shows its `Area1` round the caster when its row says whom it takes (Thunder Clap,
  Roar, a Scroll of Healing); a summon's `Area1` is only where the bodies are set down. **A passive**
  shows a circle when it is an aura or a detector.
* **A global ability has none** (`Rng1` 99999: Far Sight, Mass Teleport, the reveals). The Scroll of
  Town Portal is global too, and shows a circle round each finished town hall it takes, the
  player's own and an ally's: the ground it may be aimed at, and so where the army can land
  (`TOWN_PORTAL_AIM`, 1000, docs/items.md). Those circles are on the MINIMAP as well (`RangeRing.onMinimap`),
  because one is wider than the default view and the hero is usually far from it.
* **Attack** and **Attack Ground** show the weapon's range plus the unit's own radius, hovered or armed.
* The learn page shows the rank the point would buy. Somebody else's pockets show nothing.

`tools/tests/game-range-indicator-test.cjs` pins the distances.

## Showing the control groups

Options → Gameplay → **"Control Groups on HUD"** (OFF by default), the row under that, is ours too:
`ControlGroupsHudCheckBox`, in both panels. Ten slots stand along the console's top edge, 1 to 9 and
then 0, each with the group's key, the icon of its first unit and, for two or more, how many are in it.
[`src/game/groupSummary.ts`](../src/game/groupSummary.ts) answers what a slot says,
`RtsController.controlGroups` for whom, and [`src/ui/controlGroupBar.ts`](../src/ui/controlGroupBar.ts)
draws it. The frame is the game's own `CargoBackdrop` pocket.

* **Who it counts** is who a press of the key would select: on the field and still ours. A dead hero
  keeps its place in the group and comes back to the count with the hero.
* **Whose icon** is the one the selection panel lists first: UnitData `prio`, then the older unit.
* **An empty group draws nothing**, and its place stays empty, so 3 never slides over to where 2 was.
* **A click is the key**: it selects the group, a double click looks at it too. The slot of the group
  that is the selection right now is lit.
* **The key it prints** is the one the player bound (the Custom rung's General tab).
* It lives inside the console, so it is held at 4:3 and shrinks with "HUD Scale". The chat line and
  the error line, which rest on the same edge, go up by `--groups-lift` while it is on.

`tools/tests/game-control-groups-test.cjs` pins the first three.

## When a change takes effect

The overlay is applied when the registries are built. Grid, being a keyboard scheme rather than
data, is live either way — and so is Custom, by a second route: the scene asks once a frame
whether the overlay it built with is still the one wanted (`MapViewerScene.syncCustomKeys`, an
identity compare), and on the frame it is not it reads the tables twice more — under the old
overlay and under the new (`withCustomKeys`) — and writes onto the LIVE rows exactly the leaves
those two disagree on (`rekeyDefs`, data/customKeys.ts). In place, because a match's rows are
held by identity everywhere; by difference, so a map's own object edits stay where they are and
no overlay column has to be named. That covers the editor's Save, the "Hotkeys:" row moving on
or off Custom, and a change made on the glue screen between two matches on one data set.

F10 → Options → Gameplay carries the same "Hotkeys:" pulldown, and beside it — while it says
Custom — the editor's cog (a small bare icon in the gap before the pulldown; that panel has no
room for the glue screen's framed button). It opens the SAME editor (`EscOptions.openHotkeyEditor`).
A glue modal raised from a match (this one, Voice Control's download) is mounted into a
`glue-dialog-scrim`, and style.css exempts a screen inside one from the rule that hides every
glue screen during a match — without that only the scrim showed, and the screen just went dim.
