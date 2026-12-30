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
- `<name>_diffuse.blp` for a ground texture (`TerrainArt\…`): Reforged's HD spelling, which the Classic
  Terrain pack uses.
- `TerrainArt\Ruins\Ruins_Cliff0.blp` for `Z.mpq:ReplaceableTextures\Cliff\Cliff0.blp`. The classic game
  has ONE path for every tileset's cliff and an archive per tileset (`src/vfs/tileset.ts`); Reforged
  files the faces beside the tileset's tiles.

A mod's textures may also stop their mipmaps early, which WebGL 1 draws as BLACK. `src/render/ddsMipmaps.ts`
and `src/render/blpMipmaps.ts` make the levels a file lacks. When a texture mod is tested, check that the app
is really reading it (`openwar3.vfs.rawBytes(path).length`): at normal zoom a remaster looks much like the game.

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

`mods-list-test`, `vfs-mods-test`, `mod-game-test`, `jass-cache-sync-test`, `render-blp-mipmaps-test`, and `mod-store-test` for the shell.
