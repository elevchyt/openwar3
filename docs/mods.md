# Mods

Options → Mods. A player imports a mod from disk or from a link, puts the list in order, and the game
reads it: the highest enabled mod that has a file wins it, and whatever no mod has is the game's own.

Read this before touching `src/mods/`, `src/vfs/mods.ts`, `src/vfs/gameMod.ts`, `src/vfs/mergeText.ts`,
`src/ui/modsPanel.ts`, `src/ui/gameSwitch.ts` or `electron/mod*.mjs`.

## Importing

Mods live in `mods/` in the data folder ([`electron/modStore.mjs`](../electron/modStore.mjs)), never in
the player's install. A link is fetched by [`electron/downloadLink.mjs`](../electron/downloadLink.mjs);
a site that refuses one opens in a window for the player to press its download button
(`electron/modIpc.mjs`). Archives inside the archive are unpacked too. **A program inside a mod is
deleted, never run**, and no mod gets a built-in download link. The panel is the desktop app's: it is
greyed elsewhere and shows sample rows under `pnpm dev`.

Mods are mounted once, at launch, so leaving Options with a changed list offers a restart. The rules
thread mounts the same list.

## Two kinds

| | an ordinary mod | a whole game |
|---|---|---|
| for example | a dub, new textures, new icons | Empire of the Tides |
| told by | everything else | its own `Scripts\common.j` in an MPQ (`electron/mpqPeek.mjs`) |
| how many at once | all that are enabled | one, picked on the main menu |
| laid | on the store, UNDER the patches and the editions | over everything |
| a table's row | merged cell by cell | the mod's row whole |

### Ordinary mods

[`src/vfs/mods.ts`](../src/vfs/mods.ts). Sitting under the patches, a translated tooltip still gets a
patch's new number written into it. Two mods can each have half of a table: a ROW or a KEY a mod leaves
out is the next one's, then the game's ([`mergeText.ts`](../src/vfs/mergeText.ts)).

Most mods are made for Reforged, whose names are not 1.30.4's. A lookup tries these, in order:

- `.dds` for `.blp`, and `.mp3` / `.flac` / `.ogg` for `.wav`. Readers go by the bytes.
- `<name>_diffuse` for a ground texture (`TerrainArt\…`), `.blp` or `.dds`: Reforged's HD spelling, which
  the Classic Terrain pack and Vision Mod use.
- `TerrainArt\Ruins\Ruins_Cliff0.blp` for `Z.mpq:ReplaceableTextures\Cliff\Cliff0.blp`. The classic game
  has ONE path for every tileset's cliff and an archive per tileset (`src/vfs/tileset.ts`); Reforged
  files the faces beside the tileset's tiles. Vision Mod also has them as `Cliff0Legacy_diffuse` in the
  tileset's own folder.
- the file's name ALONE, for a pack made for a map's Import Manager (Classic HD): `TownHall.mdx` and its
  textures in no game folder. The importer puts those under `_loose/`, except a texture its readme gives a
  path for ("X.blp => Textures/X.blp", `placeByReadme`).
- Art at the very top of a mod, beside its folders, is at the top of the game: Rebirth keeps three hundred
  textures there (`Bandit_Skin.blp`) and its models name them with no folder. Anything else there is a readme.
- A picture named where neither a mod nor the game has one is looked for by its file name in the mod
  (`strayIn`), except under `ReplaceableTextures\` and `UI\`, where a missing file is an answer.

A mod's textures may also stop their mipmaps early, which WebGL 1 draws as BLACK. `src/render/ddsMipmaps.ts`
and `src/render/blpMipmaps.ts` make the levels a file lacks. Or a file HAS them and its header does not say so
(every texture of "Kenshin Lab"): drawn off the full-size one alone the whole mod shimmered, which reads as
"antialiasing is off" (`readDds`). When a texture mod is tested, check that the app
is really reading it (`openwar3.vfs.rawBytes(path).length`): at normal zoom a remaster looks much like the game.

A DXT1 picture may have holes in it, and the library uploads every one as solid: the edge of a grass tile
was a black square over the dirt. `seeThroughDxt1` (`src/render/imageHandlers.ts`) puts that right.

### HD models

[`src/mods/hdModel.ts`](../src/mods/hdModel.ts) turns a model made for Reforged's HD graphics into a
classic version 800 one as it is read, so it is lit, faded, fogged and drawn in crowds like every other
body. Weights become repeated bones in a matrix group; the diffuse and the ORM's team mask become the one
picture a classic skin is ([`hdSkin.ts`](../src/mods/hdSkin.ts), asked for as `_hdskin\<diffuse>|<ORM>`).
Normal maps, roughness and reflections have no classic counterpart and are dropped, so it looks like its
author's textures under the classic game's light, not like Reforged.

A model whose diffuse nobody has is REFUSED, and the next mod's or the game's own stands there. That is
most of Vision Mod: it is made on top of Reforged and leaves the textures to it. Of its 1,397 models 280
can be drawn, and of the 661 that replace one of 1.30.4's, 119. A tree takes the map's leaves
(`<tree>_diffuse`), and only a mod with the HD trees has its leaves used.

A portrait's camera is re-aimed (`aimCamera`): Reforged's target is ten units from the eye whatever the
size of the body, a direction and no more, and its bust stands lower in the frame than a classic one. A camera its own tracks fly (most buildings') is left as it is.

Kenshin Classic+ needs none of this. Its models are classic ones, and the grain on its buildings is in
its pictures, sharpened in every mipmap.

### Whole games

[`src/mods/games.ts`](../src/mods/games.ts), [`src/vfs/gameMod.ts`](../src/vfs/gameMod.ts). With one
enabled, the main menu's edition button becomes a list (`src/ui/gameSwitch.ts`): The Frozen Throne,
Reign of Chaos, then each such mod. With none it is the two-way switch it always was.

Its archive is read as it is asked for, not unpacked. It need not carry a listfile, so files are asked
for by name. A unit it re-makes is the mod's row alone, because half of ours under half of theirs is a
unit nobody designed; settings lists (skins, commands, strings) still keep what the mod does not mention.

**More than four races.** [`src/mods/races.ts`](../src/mods/races.ts) reads them out of the mod: the
engine's four, then one per extra race section of its `war3skins.txt`, labelled by its own lobby menu.
Such a mod adds `GetRaceIndex()` to `common.j` and lays its race list over the HANDICAP pulldown, so that
is where the lobby shows races, and there are no handicaps. Its `Blizzard.j` then finds each player's race
two ways, and both have to answer:

- a person's: each machine calls `GetRaceIndex()`, stores it in a game cache and sends it round with
  `SyncStoredInteger`. What is stored inside a `GetLocalPlayer` block is that player's alone until it is
  synced (`src/jass/natives/gamecache.ts`, `tools/tests/jass-cache-sync-test.cjs`);
- a computer's: read off `GetPlayerHandicap`, where the lobby left it, until the script sets a real one.

It founds the bases a moment AFTER that, so nothing may decide early that the script forgot to.

**What is off in a mod's game**

- **Computer+.** It knows the units of the game's own two editions. `plusAllowed()` is the one question:
  every checkbox is off and greyed, and the seat refuses it again. The mod's own `.ai` scripts play.
- **Multiplayer.** Two machines would each need the same mod, and nothing checks that yet.
- A saved game or a replay of one game is refused in another, by name (`gameHeader`, `sameGame`).

**Not read yet:** a mod's `Units\MiscGame.txt` (ours is compiled in, `src/data/gameplayConstants.ts`) and
loose maps packed inside the mod.

An archive its author has ENCRYPTED (The Eternal Conflict's) is imported and says it cannot be read. We do
not go round an author's lock.

## Tests

`mods-list-test`, `vfs-mods-test`, `mod-hd-model-test`, `mod-game-test`, `jass-cache-sync-test`, `render-blp-mipmaps-test`, and `mod-store-test` for the shell.
