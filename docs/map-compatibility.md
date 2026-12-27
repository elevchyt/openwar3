# Later-format maps: a compatibility layer, and where it is allowed to live

Read this before touching anything that reads a `.w3x`/`.w3m` for a map saved by a World Editor
newer than 1.30.4 — [`src/world/mapInfo.ts`](../src/world/mapInfo.ts),
[`src/world/map.ts`](../src/world/map.ts), [`src/world/terrain.ts`](../src/world/terrain.ts),
[`src/data/objectData.ts`](../src/data/objectData.ts), or the parser hunks in
[`patches/mdx-m3-viewer@5.12.0.patch`](../patches/mdx-m3-viewer@5.12.0.patch).

OpenWar3 targets **TFT 1.30.4** and that does not change: the version gate in
[`src/vfs/version.ts`](../src/vfs/version.ts) is about the INSTALL, and every number, table and
asset still comes out of a 1.30.4 install. What this document is about is the other half — the
**map file**, which a player downloads from Hive or EpicWar and which has been saved by an editor
from 1.31, 1.36 or Reforged 2.0. Those files are still Warcraft III maps. They are the same
archive with the same entries, four of which have grown fields since 2018.

## The rule: a shim at the door, not a second engine

This is a **compatibility layer**, and the whole of its value is that the standard build does not
learn about it. Four constraints, and they are the point of the feature rather than decoration:

1. **Every branch is `if (version >= N) { …new… } else { …exactly what it does today… }`.** A
   v18 or v25 w3i, a v11 w3e, a v2 object file must take byte-for-byte the current code path. The
   regression evidence is free and enormous: the install ships 161 stock maps, none of which may
   change by so much as a corner height.
2. **The format question is asked ONCE, at the map door, and answered into one value.** A
   `MapFormatProfile` — w3i version, editor build version, terrain version, object-data version,
   script language, and the base ids the map wants that this install has not got — read when the
   archive is opened and carried from there. Nothing deeper in the engine re-derives it, and
   nothing in the sim, the renderer, the AI or the data tables ever asks "is this a Reforged
   map".
3. **The layer lives in its own directory and has no privileges.** Proposed:
   `src/compat/` — the tolerant w3i reader, the format profile, the diagnostics surface, and
   later the Blz prelude and the Lua host. `src/compat/` may import from `src/world`, `src/data`
   and `src/jass`; **nothing outside it may import from it except at named seams** (the map
   loaders in `src/world/`, the object-data loaders in `src/data/objectData.ts`, and the map row
   in `src/ui/mapBrowser.ts`). This is the same rule `src/ai/plus/` lives under and for the same
   reason — a thing that must be removable has to be separable.
4. **Where the fix cannot live in our code, it lives in the patch, version-gated.** Two of the
   four files are parsed by mdx-m3-viewer *itself* for rendering (`war3map.w3e` in
   `handlers/w3x/map.js`, `war3map.w3u` through `applyModificationFile`), so a reader of our own
   would be a second, disagreeing copy. Those go in the viewer patch as small version branches —
   and are the only part of this work that is not contained in one directory.

What this layer is NOT: a Reforged mode. We draw SD art out of an SD install, and
`conversation.json` is ignored on purpose. `war3mapSkin.w3u` and friends looked like an HD object
set to ignore as well, and are NOT: they carry the art and the NAMES of every object for SD too,
and a map can depend on them (see "Test of Balance" below).

## What was measured

Three maps the developer named, run through the repo's own parsers:

| | Test of Faith Reborn v3.00 | Balanced Hero Survival v0.70 | Test of Balance v1.24 |
|---|---|---|---|
| source | hiveworkshop 316329 | epicwar 336331 | wc3maps 398959 |
| editor build (w3i) | 2.0.4.23745 | 1.36.1.21015 | 2.0.3.23101 |
| `war3map.w3i` | **v33** | **v31** | **v33** |
| `war3map.w3e` | **v12** | v11 | **v12** |
| `.w3u/.w3t/.w3a/.w3d/.w3h/.w3q` | **v3** | **v3** | **v3** |
| script | **`war3map.lua`**, 1.8 MB, minified | `war3map.j`, 1.1 MB | `war3map.j`, 850 KB |
| art | 23 BLP, 2 MDX, 4 FLAC, 2 TGA | 71 BLP, 47 MDX, 22 FLAC | 70 BLP, 59 MDX, 23 FLAC |
| MDX that fail to parse | 0 of 2 | 0 of 47 | 1 of 59 (v1100 — now read, see the long tail) |

We read w3i ≤ v31 (partially), w3e v11, object data v2, JASS. Everything in bold is unread.

Two things that are NOT problems, checked because they look like they would be: the archives are
ordinary MPQ v1 and every entry decodes (the Huffman+ADPCM patch covers the audio), and
`war3map.wts` is UTF-8 with a BOM — which [`parseWts`](../src/jass/wts.ts) already strips and
[`mapInfo.ts`](../src/world/mapInfo.ts) already decodes as UTF-8.

## The blockers, in the order they bite

### 1. `war3map.w3i` v32/v33 — a hard failure, and it gates everything else

mdx-m3-viewer's w3i reader stops at v31. **v32 appends two ints and v33 a third.** Reconstructing
both v33 files with three extra ints consumes each to its last byte and yields coherent players
and forces; HiveWE's `src/base/map_info.ixx` names them, and names two the viewer has wrong:

| after | field | viewer calls it | what it is |
|---|---|---|---|
| v28 | `lua` | `scriptMode` | 0 = JASS, 1 = Lua |
| v31 | `supported_modes` | `graphicsMode` | 1 = SD, 2 = HD, 3 = both |
| v31 | `game_data_version` | `unknown1` | 0 = RoC, 1 = TFT — read: picks the tables' version (docs/editions.md, issue #428) |
| v32 | `default_cam_distance` | — | all three read 1250 in both maps |
| v32 | `max_cam_distance` | — | |
| v33 | `min_cam_distance` | — | |

The last three are a map's own camera distances and belong beside [`docs/camera.md`](camera.md)
once they are read, not in a scratch field.

What the throw costs today:

* [`mapBrowser.ts`](../src/ui/mapBrowser.ts) catches it and marks the row **invalid — the map
  never appears in the Custom Game list at all**. This is the whole of "I put the map in
  `Maps\Download` and nothing happened".
* [`loadMapBytes`](../src/world/map.ts) throws outright, so nothing downstream runs.
* `getBuildVersion()` is what gates the Reforged **skin id** in `war3map.doo` and
  `war3mapUnits.doo`. That wiring is **already correct** in `map.ts` — it just never receives a
  build version, so the doodads and placed units misparse as well. Free once the w3i reads.

**The same throw hides five of the eight maps in the install's own `Maps\Download`** — Extreme
Candy War, DotA, Angel Arena, Custom Hero Survival, Bleach vs One Piece. Those are plain **v25**:
their w3i has been **truncated by a map protector** (each ends in a lone `0xff` mid-structure).
The comment at `mapBrowser.readFolder` blames "a later editor's format"; that diagnosis is wrong,
and the fix is the same shape — see the next paragraph.

So the w3i reader wants **two** properties, and the second is worth as much as the first:
version-awareness, and **partial tolerance**. Keep what parsed and fall back for the rest, which
is exactly what the viewer's own `loadMapInformation` already does (`try`/`catch`, then read
`tileset` and `buildVersion` off the partially-filled parser). Ours is all-or-nothing and that is
the bug.

### 2. Object data v3 — every custom unit, ability and item silently dropped

The object files gained a layer. After `newId` comes `int setCount`, and then per set
`int setFlags` and `int modCount` before the modifications:

```
v2:  oldId newId  modCount  mod*
v3:  oldId newId  setCount  ( setFlags modCount mod* )*
```

Validated byte-exact on all six object files in all three maps — every file consumed to its last
byte, `setCount` always 1 and `setFlags` always 0 (the sets are the HD/SD skin mechanism, which
an SD-only client never needs to choose between).

The current parser throws `Modification: unknown variable type 6225920`, and the `try`/`catch`
around each loader in [`mapViewer.ts`](../src/render/mapViewer.ts) swallows it: Balanced Hero
Survival loads with **986 custom abilities, 622 custom unit rows and 284 custom items missing**,
every one of them falling back to whatever its base type is. The map runs and is not the map.

### 3. `war3map.w3e` v12 — eight bytes per corner, not seven

The ground-texture field widened from 4 bits to 6, because Reforged lifted the 16-tileset limit
(Test of Faith uses **42** ground tilesets and **5** cliff tilesets). The flags moved up with it:

```
v12:  uint16 texture_and_flags   texture = &0x3F   ramp = &0x040  blight = &0x080  water = &0x100  boundary = &0x200
v11:  uint8  texture_and_flags   texture = &0x0F   ramp = &0x10   blight = &0x20   water = &0x40   boundary = &0x80
```

then `uint8 variation` and `uint8 cliffTexture<<4 | layerHeight` as before. Derived from the
bytes (6 bits is the exact fit for 42 textures, and the two spare bits of byte 4 carry the two
RARE flags — 1377 ramp corners and 52 blight corners out of 66 049), then confirmed against
HiveWE's `terrain.ixx`, which reads precisely this and writes version 12 by default.

This one does **not** throw. `parseW3E` reads 7 bytes per corner and walks off the end of every
row — silent terrain corruption, the worst failure mode in the list.

### 4. The `reforged` flag, sitting directly behind fix 1

`loadMapInformation` sets `solverParams.reforged = true` when `buildVersion > 131`, and that flag
switches texture lookups to **`.dds`**, asks for Reforged's `*Skin.txt` object tables, and widens
the team-colour table from 16 to 28 in the mdx handler. A 1.30.4 install has none of that.

Our maps are build 136 and 200. So the moment the w3i parses, the renderer flips into a mode the
install cannot serve — the fix for blocker 1 *creates* this one. **`reforged` is an ASSET
FLAVOUR and `buildVersion` is a FILE LAYOUT, and they must stop being the same question.** The
build version still gates the doodad skin id; `reforged` stays false, always, because we draw SD
out of an SD install.

### 5. The `Blz*` API — already degrades safely, so it is quality and not a blocker

About 40 distinct names across the two JASS maps, in three clusters:

* **the frame API** — `BlzGetFrameByName` (×258 in one map), `BlzCreateFrame`,
  `BlzFrameSetText/Texture/AbsPoint/Size/Visible`, `BlzGetOriginFrame`, `BlzLoadTOCFile`,
  `BlzTriggerRegisterFrameEvent`. Both maps ship their own `.fdf` and `.toc`.
* **runtime object fields** — `BlzGetUnitRealField`/`IntegerField`/`BooleanField`,
  `BlzSetUnitIntegerFieldBJ`, `BlzSetAbilityRealLevelFieldBJ`, `BlzGetUnitAbility`,
  `BlzStartUnitAbilityCooldown`, `BlzGetItemAbilityByIndex`.
* **the damage engine** — `BlzGetEventDamageType`/`AttackType`/`WeaponType` and their setters.

The interpreter is **already tolerant of all of it**: an unknown function and an undefined global
(`UNIT_RF_STRENGTH_PER_LEVEL`) are each logged once by `warnOnce` and stepped over. Running
Balanced Hero Survival's `config()` against the install's own 1.30.4 `common.j`/`Blizzard.j`
**succeeds**, with three unrelated `Convert*` stubs the only notes. So a later-format map will
*run* with this cluster unimplemented — it will simply have no custom UI, unmodified fields and a
wrong damage-type readback.

The constants those calls take (`UNIT_IF_LEVEL`, `ORIGIN_FRAME_GAME_UI`, `FRAMEPOINT_CENTER`,
`FRAMEEVENT_CONTROL_CLICK`) live in newer `common.j` files we do not have and must not ship.
**We write our own prelude** declaring the natives we implement and the constants they take,
loaded after the install's `common.j` — our code stating an API, the way the six CASC natives
already are. Never lift Blizzard's newer `common.j`.

### 6. Lua

One of the three maps is `war3map.lua`, `scriptMode` 1: a single minified line of 1.8 MB, with
Blizzard's own `__jarray` helper in it. The natives are identical — this is a **host adapter**
binding the existing `registerNatives` table into a Lua VM, not a second engine.

### 7. The long tail

* **13–15 base ids per map that do not exist in 1.30.4 at all** — units `Nmsr`, `Nswt`, `owad`,
  `nwzw`; items `war2`, `fgbd`, `engr`, `iotw`, `pdi2`, `scav`, `ritd`, `sxpl`, `vpur`, `ofr2`.
  Not in any SLK or txt in the install. A custom row whose base is missing cannot be built and
  must be skipped — but **visibly**, because a guess at a "near equivalent" is exactly the kind
  of invention the prime directive forbids.
* **MDX v1100** — one model of 108 across the three maps failed to parse, and it was not a
  doodad: it was Test of Balance's Sacred Pillar (`Obelisk.mdx`), the building the whole draft
  happens at. Fixed in the viewer patch (`parsers/mdlx/material.js`, `layer.js`): a v1100
  material has no 80-byte shader name, and a layer carries a texture LIST after a shader-type id
  — `uint32 shaderTypeId, uint32 count`, then per texture `int32 id, uint32 slot` and an optional
  KMTF — of which an SD renderer draws slot 0 (war3-model's `parseMaterials`, checked byte for
  byte against the file). Alongside it, the model handler no longer turns a v1000+ file into a
  `.dds` request or writes `reforged` into the SHARED solver params — the model-side twin of
  blocker 4. Pinned by `tools/tests/render-mdx-v1100-test.cjs`.
* `war3mapSkin.txt` (the map's own war3skins and FrameDef-string overlay) is read — see "Test of Balance" below.

## Where each fix belongs

| fix | lives in | why there |
|---|---|---|
| w3i v32/v33 field layout | **viewer patch** | one parser: the viewer reads the w3i itself in `loadMapInformation`, for the tileset and the build version |
| TOLERANT w3i read | `src/compat/w3i.ts` | ours alone — the viewer already has its own `try`/`catch` and relies on the same partial fill |
| `MapFormatProfile` + `unsupportedReason` | `src/compat/mapFormat.ts` | one read at the door, carried from there |
| object data v3 | **viewer patch** | the viewer applies `.w3u` itself for rendering |
| w3e v12 corner | **viewer patch** | the viewer parses `war3map.w3e` itself for terrain |
| `reforged` ≠ `buildVersion` | **viewer patch** | one line, in `loadMapInformation` |
| the 1.31 declarations | `src/compat/prelude.ts` | our own JASS, loaded after the install's `common.j` |
| the 1.31 frame API | `src/compat/frames.ts` | none of it exists in 1.30.4; registered through a named seam |
| the 1.31 field constants | `src/compat/blzFields.ts` | one table the prelude and the native are both generated from |
| the field GETTERS | `src/jass/natives/blzFields.ts` + `game/jassHooks.ts` | the natives are natives; the row they read is the registry's |
| hashtables | `src/jass/natives/hashtable.ts` | **not compat** — 1.30.4's own `common.j` declares them; they were simply unimplemented |
| the Lua front end | `src/compat/lua/` | one Lua state over the running JASS runtime; a dynamic import, so it is its own bundle |
| host functions | `src/jass/runtime.ts` + `interpreter.ts` | 6 lines: a third registry beside natives and JASS functions |
| fengari's Node assumptions | **`patches/fengari@0.1.5.patch`** | two unguarded `process` reads at module scope |

The first row moved while this was built. The tolerance is ours and the version knowledge is the
patch's, because the viewer reads the w3i **itself** — a second reader of our own would be a
second, disagreeing answer, which is the rule the w3e and w3u hunks already live under.

## The plan, and what has landed

Each step is shippable alone and each leaves the 1.30.4 path untouched. Steps 0–5 are in;
step 6 is not, and the last paragraph says exactly why.

**Step 0 — the probe. DONE.** `pnpm map:compat` (`tools/map-compat.cjs`): walk a folder, print per map the w3i / w3e /
object-data versions, the script language, the parse status of every entry, and the base ids the
install has not got. `pnpm map:compat:test` makes it a test — it fails if any STOCK-format map (w3i ≤ 25,
w3e v11, object data ≤ v2) stops reading. It is the regression guard for every step below, the
honest answer to "will this map work", and how everything in this document was measured.

**Step 1 — the w3i, and the flag behind it. DONE.** The parser learned v32/v33 (viewer patch) and
the read became tolerant (`src/compat/w3i.ts`); `solverParams.reforged` no longer follows
`buildVersion`. **This is the step that makes these maps appear and load at all**, and it
un-hides five maps in the developer's own `Maps\Download` as a side effect.

**Every reader of `war3map.w3i` has to be the tolerant one, and there are FOUR.** Three were
converted first — `parseMapInfo`, `classifyMap`, `loadMapBytes` — and the fourth was missed:
`MapViewerScene.stampMapPathing`, which runs inside `loadMap`. A throw there does not hide a
row or refuse a file, it aborts the whole bring-up *after* the loading screen has handed over,
so the player gets a black screen with no world behind it and no message. That is precisely
what Angel Arena Allstars 1.69f did once its row was visible: listed, picked, loaded, black.
The lesson is the general one — a tolerant read is only tolerant if EVERY reader is — and the
grep that finds them is `parsers/w3x/w3i`.

**Step 2 — object data v3. DONE.** A version branch in `w3u/modifiedobject.js` with the version
threaded through `modificationtable`, `w3u/file.js` and `w3d/file.js`. All six object files of
all three corpus maps now parse; the probe reports the base ids that have no row here.

**Step 3 — w3e v12. DONE.** A version branch in `w3e/corner.js` and the size threaded through
`file.js`. Every v11 map in the install reads byte-identically — that is what `--check` asserts.

**Step 4 — say so when a map cannot run. DONE.** `unsupportedReason` is the one place that
decides, the row is LISTED and greyed with the reason on hover (`ListItem.disabled`/`title`,
`.fdf-list-row.disabled`), and the map search (Ctrl+F, `ui/mapFind.ts`) skips it. A map that cannot run is now a sentence
instead of a missing file.

**Step 5 — the script API. DONE, in the shape the data asked for rather than the one the plan
guessed.** Three things changed the design, all of them findings:

* **1.30.4 already declares 97 `Blz*` natives** — the unit-stat family, the ability and item
  tooltip family, the whole special-effect family, `BlzSetEventDamage`, the mouse events. Those
  are ordinary unimplemented natives of the standard build, not compatibility work, and none of
  them is what a later-format map trips over first.
* **The thing it trips over first is `InitHashtable`.** Hashtables are declared in 1.30.4's own
  `common.j` and were **entirely unimplemented**, which is not a compatibility gap at all — it is
  a missing standard native family, and it is what every map written after about 2010 keeps its
  state in. A map that finds it missing does not fail loudly: every `Save` is a no-op and every
  `Load` returns 0, so the map runs and quietly forgets everything it knows. Now in
  `src/jass/natives/hashtable.ts`, with `tools/tests/jass-hashtable-test.cjs` pinning the three facts
  it is built on.
* **The field accessors are the wrong shape for us and were left out on purpose.**
  `BlzSetUnitRealField` changes ONE unit, while the repo's complete meta-id → field routing
  (`UNIT_SETTERS` in `data/objectData.ts`) writes a `UnitDef`, which is the TYPE. Writing a
  per-unit override table into the sim to bridge that is exactly the intrusion this layer must
  not make, so the family is still a logged default. The 1.30.4-declared setters
  (`BlzSetUnitMaxHP`, `BlzSetUnitArmor`, `BlzSetUnitBaseDamage`, …) are the per-unit half that
  already has hooks, and are the natural next tranche. *(Superseded: the setters write one unit
  now — see "Test of Balance — the engine under the waves" below.)*

What landed beside the hashtables: our own **prelude** (`src/compat/prelude.ts`) declaring only
what 1.30.4 lacks — the 1.31 damage events, the three local camera fields, the start-location
priority pair, `BlzCreateUnitWithSkin`, and the frame API's types, enums and natives — loaded
between the install's `common.j` and its `blizzard.j`; `EVENT_PLAYER_UNIT_DAMAGED` wired through
`pumpDamageEvents` and `syncEventCaptures`; `BlzCreateUnitWithSkin` as `CreateUnit` with the HD
skin id dropped; and the **frame object model** (`src/compat/frames.ts`) — frames exist, are
found by (name, create context), remember their points, text, texture, visibility and
enabled-ness, and hand back stable handles. It does not DRAW yet, and that split is the point:
before it, `BlzGetFrameByName` answered null and every following call in the map's UI code was a
null dereference dressed up as a no-op, which is how a script silently skips the rest of the
function it is in. *(It draws now — see "Test of Balance — the map's own frames".)*

The result, measured by running `config()` and `main()` against the install's own libraries: both
JASS maps in the corpus **run to completion**, with six and eight distinct "safe default" notes
respectively and not one "undefined variable" or "unknown function" left.

**Step 6 — Lua. DONE.** One of the three corpus maps is `war3map.lua`, and it now runs.

The thing that makes it tractable is that **the language is different and the API is not**.
Every name a Lua map calls is one of three things this engine already has: an engine native, a
BJ from the install's own `blizzard.j`, or a common.j constant. Test of Faith Reborn calls
`IsUnitAliveBJ` **381** times and `ForGroupBJ` **139** — the BJ layer is most of what a Lua map
is made of. So `src/compat/lua/` is a FRONT END, not a second engine: one Lua state
(**fengari**, pure JS, Lua 5.3 — the version 1.31 shipped) whose globals resolve into the
running JASS runtime.

Five things are the design, and each is a decision the shape of the API forced:

1. **Unknown globals resolve into the runtime.** `_G` gets an `__index` that reads a JASS
   global first — **live, never cached**, because blizzard.j writes `bj_lastCreatedUnit` on
   nearly every BJ call and a cached copy would be a lie the second time the script looked —
   and then a callable, which IS cached back into `_G`. `__newindex` writes THROUGH to a JASS
   global that already exists, so the map's Lua and the install's blizzard.j never hold two
   copies of one variable.
2. **A handle is light userdata**, interned per handle id. Lua `==` is then the handle identity
   JASS `==` is, `type()` answers `"userdata"` as the real client does, and a handle works as a
   table key. Nothing about the handle table changes.
3. **A Lua function handed to the engine becomes a named host function.** `TriggerAddAction(t,
   Foo)` registers `Foo` in the new `Runtime.hostFunctions` and gives JASS an ordinary `code`
   value, so trigger actions, boolexprs, timer handlers and `ForGroup` callbacks are unchanged.
   Identity lives in a Lua table keyed by the function itself, so the same function handed over
   twice is one entry.
4. **A wait is a coroutine yield.** Every call into Lua runs inside a Lua coroutine, and
   `TriggerSleepAction` / `PolledWait` yield it. The interpreter's thread protocol is already a
   generator yielding SECONDS, so the two nest exactly — which is why the seam in the
   interpreter is six lines and not a scheduler. That is a trigger ACTION. A wait inside a
   Lua TIMER CALLBACK or a trigger CONDITION never ends — nothing after it runs — because that
   is what Reforged does (Hive "Facts Megathread" fact 58); the coroutine is closed at the wait
   (`Interpreter.hostTimerG`, the host's `call`). A JASS timer handler still waits: the fact
   is about Lua, and 1.30.4's JASS there is unmeasured.
5. **The map's own globals are published by NAME** — `config`, `main`, and every
   `Trig_*_Actions`. That is what makes the map start at all, and what lets blizzard.j's
   `ExecuteFunc("…")` find a Lua trigger.

**`CreateAllUnits` is record-only in Lua too.** The engine places a map's pre-placed units from
war3mapUnits.doo, so the JASS interpreter puts `Runtime.spawnDepth` round the script's own
`CreateAllUnits` and its `CreateUnit` rows only ADOPT what already stands there. A Lua map's
`main` calls a Lua function the interpreter never enters, so the host wraps that global in the
same scope (`scopeRecordOnly`). Without it EVERY pre-placed unit of a Lua map stood twice —
Sunhoof Mesa ATR started with 231 units instead of 127: two of every creep camp, gold mine,
Tavern and Mercenary Camp.

Beside those, two things a Lua map needs that JASS does not: **`__jarray`** (a JASS array in
Lua mode is a table that reads its type's default at an unwritten index — the corpus map calls
it 390 times, once per array its triggers declare) and **`FourCC`** (JASS writes a rawcode as
the literal `'hfoo'` and Lua cannot, so every compiled Lua map converts its ids through this).
`FourCC` is written in JS rather than in the Lua prologue so it produces the same 32-bit value
the lexer gives a JASS literal, sign and all.

**What is not supported, and says so:** a wait reached THROUGH a JASS BJ that Lua called. The
bridge into the interpreter is an ordinary JS call, so Lua cannot yield across it ("attempt to
yield across a JS-call boundary"), and such a call carries on without sleeping and logs once —
the same answer a wait in a JASS condition gets. The two functions that matter are intercepted
in the host for exactly that reason rather than routed to blizzard.j, and the guard is
`lua_isyieldable`: a wait at the chunk's own top level would otherwise raise a Lua error and
take the whole map's script down at load time.

**Safety.** A map is untrusted content the player downloaded. The state opens the standard
libraries and then takes away every door out of the sandbox — `io`, `package`, `require`,
`dofile`, `loadfile`, `collectgarbage`, `debug` — so a map script can compute and call the game
API and nothing else. That is Reforged's own list (Hive "Facts Megathread" fact 2), which keeps
two things we used to take away as well:

* **`load`**, for TEXT chunks only — "b" is struck out of whatever mode the map asks for, so a
  crafted binary chunk (the one way bytecode could break the VM's invariants) is refused with
  Lua's own message. Its environment still defaults to the sandboxed globals.
* **`os.clock`, `os.date`, `os.difftime`, `os.time`** and nothing else of `os`, answered off the
  GAME's clock rather than the machine's (`src/compat/lua/osLib.ts`): `os.clock()` is game time,
  `os.time()` is a wall clock that starts on a date drawn from the match's seed (28 Jan 2020 plus
  up to a year) and runs on game time, and `os.date` reads it in UTC with the C locale's names. A
  real clock would be a desync in a lockstep match and a different answer in its replay; the
  seeded start keeps `math.randomseed(os.time())` rolling differently from match to match.

**Determinism**, because the sim is lockstep: `math.random` and `math.randomseed` are the GAME's
stream — the one `GetRandomInt` and `SetRandomSeed` use, as they are in Reforged (Hive "Facts
Megathread" fact 7: after `SetRandomSeed(42)` `math.random` rolls what `GetRandomInt` would) —
which starts from the match's seed and is a field of the runtime, so every client's Lua rolls the
same numbers and a replay rolls them again. A fractional bound is cut to an integer, as every
native cuts a real, where stock Lua 5.3 raises an error: Kobold Kingdom v2.0 rolls
`math.random(scale*100, scale*110)` with a scale of 0.85, and three of its five dig sites never
finished loading. fengari is a deterministic pure-JS
interpreter, and the host adds no clock, no locale and no iteration over a JS `Map` whose order
could differ. The one thing to keep an eye on is a map that iterates `pairs(_G)` and ACTS on the
order; the host itself does that once, at load, and sorts the names before using them.

**Bounds the wrong way round are a roll too**, for `GetRandomInt`, `GetRandomReal` and
`math.random` alike: the engine adds up to the DISTANCE between them to the first, so
`GetRandomInt(5, 1)` rolls 5 to 9 (measured on the real client, lep's jassdoc on `GetRandomReal`
and its issue 151). Stock Lua raises "interval is empty" there, and so did we: Kobold Kingdom
places the hall of a Gold Rush dig at `math.random(0-360)`, a slip for `(0, 360)`, so its hall,
mine, towers and miners never appeared and the counter stood at 0/200.

**A native may be called with too few arguments.** JASS cannot, Lua can, and what is left out is
nil. The bridge fills the call up to what common.j declares (`Runtime.nativeArity`), so the native
reads 0, false or null; short, it met `undefined` and did nothing. Kobold Kingdom v2.0 calls
`SetHeroLevel(unit, lvl)` without its third argument, and its level-45 hero stayed at level 1.

**No NaN or infinity reaches the engine.** Reforged's Lua makes none — `0/0` is 1.0, `1/0` is
2^127, `100/0` is 0, `math.sqrt(-1)` is 0 (fact 4) — while fengari divides the JavaScript way.
So the division is patched in fengari's VM (`luai_numdiv`, patches/fengari@0.1.5.patch: a zero
divisor scales the dividend by 2^127, a result past the single-float range is 0, and `0/0` is
1.0 — our fit to the three measured answers), `math.sqrt` is replaced (a negative is 0), and at
the one door every Lua value takes into the engine (`read` in host.ts) a NaN made some other way
(`math.huge - math.huge`) becomes 1.0 and an infinity ±2^127. `math.huge` itself stays inf
inside the script, as in Reforged.

**A float is a SINGLE float, and its arithmetic rounds toward zero** (issue #438). Reforged's Lua
is 5.3 built with 32-bit integers and single-precision floats (fact 1), and its `+` and `*` land
just UNDER where they should (fact 3): `0.1 + 0.2` is 0.299999982, `10 * 0.7` is 6.99999952 and
floors to 6, a `t < 1` loop stepping by 0.1 runs eleven times, 0.03 added 120 000 times is 3585.
fengari's integers were already 32-bit; its floats are doubles, so the patch makes two changes in
`llimits.js`. Every float a script HOLDS is the nearest single (`luai_numf32`, through
`TValue.setfltvalue`, `lua_pushnumber` and the compiler's constants), and every float RESULT —
`+ - * / % ^ //` and the numeric `for` step — is the exact result cut toward zero to a single
(`luai_numtrunc`). Only `+` and `*` were measured; the rest take the same rounding because a
rounding mode is one setting for the whole VM. Every number of fact 3 comes out of those two
functions exactly (`tools/tests/jass-lua-test.cjs`). A float PRINTS as Lua 5.3 prints a single
(`luaconf.h`'s `LUA_FLOAT_FLOAT`, `"%.7g"`), or `tostring(0.1)` would read 0.10000000149012.
JASS reals are single floats too (`jReal`, src/jass/values.ts), so a number crossing the bridge
is the same single on either side — but JASS arithmetic rounds to the NEAREST single, not toward
zero: the toward-zero rounding was measured in Lua only, and in JASS it would make Blizzard.j's
own `PercentToInt(100, 127)` 126. That stays the developer's call until JASS is measured.

Not reproduced: the game's `math.sqrt` / `SquareRoot` come out slightly HIGH (`sqrt(25)` is
5.00006676, fact 5) and `sin`/`cos` are off in the sixth decimal (`sin(30°)` is 0.499999851, fact
6). Those are an approximation of the game's own whose shape two data points do not pin down —
none of the usual bit-trick and Newton-step square roots gives 5.00006676 — so ours are the exact
functions rounded to a single until the approximation is measured more widely.

The result, on the corpus map: **10 645 of the map's own functions published, `config()` and
`main()` run to completion, 635 trigger registrations**, and the only notes left are three
`Convert*` stubs and two natives (`SetSkyModel`, `SetPlayerAbilityAvailable`) that a JASS map is
missing in exactly the same way.

`unsupportedReason` now has one clause instead of two — a Lua map is a row like any other.

**Step 7 — the object-FIELD accessors.** Testing the two JASS maps end to end left exactly one
compatibility gap, and it had a gameplay effect rather than a cosmetic one:
`BlzGetUnitIntegerField(u, UNIT_IF_PRIMARY_ATTRIBUTE)` read as an undefined global, so Balanced
Hero Survival's trait system — which asks twelve times which attribute a hero is built on —
put every bonus in the same place.

The fix is the shape the earlier note predicted. **One table**
([`src/compat/blzFields.ts`](../src/compat/blzFields.ts)) names every constant and what it
reads; the prelude's `globals` block is GENERATED from it, and the native's lookup is the same
array, so the two can never disagree about an index. The indices are ours, by the same argument
as the damage event: a `ConvertUnitIntegerField(n)` never appears in a map file — the map writes
the NAME.

**One value in the family is not ours**, because a map compares against it as a literal.
Balanced Hero Survival settles the primary attribute in its own trait trigger, where each branch
modifies the attribute it has just tested for — `== 1` → `bj_HEROSTAT_STR`, `== 2` →
`bj_HEROSTAT_INT`, `== 3` → `bj_HEROSTAT_AGI` — so **1 = strength, 2 = intelligence, 3 =
agility**. That is deliberately NOT the World Editor's own order: `UI\UnitEditorData.txt`
`[attributeType]` reads `00=AGI, 01=INT, 02=STR`, which is the dropdown's order and a different
thing from the value the native answers with. Test of Balance uses the same three values on the
same field, which corroborates the set without disambiguating it.

**A getter reads the TYPE row**, out of the same registry everything else reads — so a map's own
`war3map.w3u` edit is in the answer by construction. **A setter is refused**, once and in one
place: `BlzSetUnitRealField` changes ONE unit while our object-data routing writes the TYPE
(`UNIT_SETTERS`), and bridging that wants a per-unit override table in the sim, which is a
change to the standard build rather than to this layer. *(Superseded — the table exists now,
`SimUnit.fieldOverrides`; see "Test of Balance — the engine under the waves".)* A field we declare and cannot answer
logs once and returns the typed default — better declared than missing, because an undefined
global is a hard error in Lua and a silent null in JASS.

`tools/tests/jass-blz-fields-test.cjs` pins the values, the defaults, the refusal, and that the
prelude and the table still share their indices.

## Step 8 — the native backlog

Once the formats read, a later-format map's remaining problem is the **runtime API**, and the
size of it is a measurement rather than an opinion:

```
pnpm jass:coverage --maps "Warcraft III/Maps/Download" --calls
```

`--maps` points the coverage tool at the later-format corpus instead of the whole install —
the install's own 200-odd maps are Blizzard's, and their ranking says nothing about what a map
downloaded from Hive today calls — and `--calls` ranks by call SITES rather than by how many
maps mention a native once, which is what says how load-bearing one is. The tool asks the real
registry (`buildInterpreter(['']).rt.natives`), not the source text, because a family can be
registered under names the source never spells: `natives/hashtable.ts` builds forty
`Save<Type>Handle`/`Load<Type>Handle` pairs in a loop, and a string scan reported all eighty —
~450 call sites in DotA alone — as missing work that was already done.

Baseline, 2026-09-21: **136 natives, 5019 call sites**. A missing native is logged once and
returns a safe default, so the map RUNS and that one system silently does nothing — which is
why the two rebalance maps in the corpus boot and are inert, their whole content being `Blz*`
accessors.

The work is going in passes, largest first, each with its own test and each re-measured:

| pass | family | sites | landed |
|---|---|---|---|
| 1 | hero attributes — `Get`/`SetHeroStr\|Agi\|Int`, `SuspendHeroXP` | 452 | ✓ |
| 2 | `Get`/`SetWidgetLife`, `GetWidgetX/Y`, `UnitDamageTarget` | 196 | ✓ |
| 4 | the `Is…` predicates, `GetWorldBounds` | 1199 | ✓ |
| 5 | `GetTriggerEventId`, eval/exec counts, `TriggerRemoveAction/Condition` | 562 | ✓ |
| 8 | `SetPlayerAbilityAvailable` | 420 | ✓ |
| 3 | the `BlzGet/SetUnit…` stat accessors | 687 | ✓ |
| 9 | the `Blz…` ability natives — per-unit disable/hide, clocks, costs, words, icons | 576 | ✓ |
| 6 | the summon event, `GetSummonedUnit`/`GetSummoningUnit`, `UnitApplyTimedLife` | 200 | ✓ |
| 7 | `ReviveHero`, `ReviveHeroLoc` | 72 | ✓ |
| 10 | what a script paints — its own lightning, the `BlzSetSpecialEffect…` transforms, ubersplats, images, terrain tiles, water tint; and `GetLocationZ` | 127 | ✓ (`SetSkyModel` since, below) |
| — | the `GetUnitDefault…` family, `GetUnitAcquireRange`, and `SetUnitAcquireRange` actually doing something | 303 | ✓ |
| 11 | a map's own `war3mapMisc.txt` applied (no natives — the constants every system reads) | — | ✓ |

5019 → 4371 → 3172 → 2610 → 2190 → 1503 → 927 → 655 → 528 → **225** call sites (36 natives).

Two findings from those two that are worth more than the code:

* **A hero attribute is DERIVED, so a setter must write the base.** `recomputeStats` recomputes
  `u.str` from `baseStr + strPerLevel × (level − 1) + items + buffs` every tick, so a
  `SetHeroStr` that wrote `u.str` would read back correctly once and be gone by the next frame.
  It writes `baseStr`, solved for the growth the hero has already accrued — the same thing a
  tome does. `includeBonuses`, the native's own second argument, is the difference between
  those two numbers and is a real distinction: a map that reads the unbonused value is asking
  what the hero is worth naked, and answering with the other makes every item it wears count
  twice.
* **The `attacktype` enum's first two entries are crossed over**, and the install says so in as
  many words. `UI\TriggerData.txt` names each constant with the string the World Editor prints
  beside it:

      AttackTypeNormal=1,attacktype,ATTACK_TYPE_NORMAL,WESTRING_UE_ATTACKTYPE_SPELLS
      AttackTypeMelee =1,attacktype,ATTACK_TYPE_MELEE, WESTRING_UE_ATTACKTYPE_NORMAL

  So JASS's `ATTACK_TYPE_NORMAL` is the damage table's **Spells** row and `ATTACK_TYPE_MELEE` is
  its **Normal** row. Read the obvious way round, every trigger's damage in a custom map is
  graded by the wrong column for every blow — Spells is flat 1.0 against everything but Hero and
  Divine, Normal is ×1.5 against Medium and ×0.7 against Fortified, so the two are never the
  same number. (And note which armour is which while you are there: the ×0.7 row is FORTIFIED.
  Normal vs Heavy is a flat 1.0; Heavy's real weakness is Magic at ×2.0.)

`UnitDamageTarget` is **not** `applyDamage`. That is the ATTACK path and a blow carries the
swing's rolled procs with it — Bash, the orbs, lifesteal, thorns — and trigger damage carries
none of them. What it does carry is the damage table and the target's armour, because that is
what passing an `attacktype` is for, so it lands on `landDamage` with the two multipliers
already applied: the same seam a spell lands on. `DAMAGE_TYPE_UNIVERSAL` is the one damagetype
that bypasses both of them and magic immunity with them.

### Pass 4 — the predicates

Twenty-odd `Is…` natives, and they are worth more than their size because they are all
CONDITIONS. An unimplemented native returns a typed default and a boolean's typed default is
FALSE, so an unanswered predicate does not degrade a map's behaviour — **it inverts it**. DotA
gates most of its targeting on `IsUnitVisible`, and with no answer all 153 of those calls said
"nobody has eyes on it": an AoS whose spells believe nothing is ever in sight.

Three things in that family are not obvious and each is settled by evidence rather than by
taste:

* **`IsUnitInRange` is measured to the COLLISION**, not centre to centre — `distance + both
  radii` — because that is what "in range" already means everywhere in this sim (`distSkip`:
  a weapon's reach, a spell's cast range, an acquisition sweep). A script that asked the
  question a second way would get a different answer from the engine for the same two units
  standing still.
* **`IsTerrainPathable` returns TRUE when the terrain is NOT pathable.** Its name says the
  opposite, and the install states the rule outright rather than leaving it to lore —
  `UI\TriggerStrings.txt` names the BJ that wraps it "Terrain Pathing Is Off" and explains:
  *"Terrain pathing is off if it is not pathable to the given pathing type. For example,
  'Buildability' is off if the pathing cell is unbuildable."* Read it the way its name reads
  and every "can I put something here" check in a custom map answers backwards, which is worse
  than answering nothing.
* **`IsUnitVisible` is not `fogHides`.** That one is about DRAWING, and drawing keeps a
  building you have scouted standing in the fog as a memory — right for a model, wrong for
  this question, because a script asking "can this player see it" while the answer is a
  five-minute-old picture has been told yes when it means no. It asks for eyes NOW:
  `fogBlocksAt` on the unit's own position, plus the two things that hide a unit from eyes
  that would otherwise have it (`ShowUnit(false)`, undetected invisibility).

The vision half lives on `VisionSet` and reaches JASS through `visionHooks`, **not** through
`simHooks`: the answer is a viewpoint's, and answering it anywhere else would let what a script
believes a player can see drift from what that player is actually shown. common.j asks five
different questions about a unit (visible / fogged / masked / invisible / detected) and three
about a point, and they are five and three questions rather than one with variations — a unit
in the BLACK is masked, not fogged, and the natives exist to tell those apart.

### Pass 5 — the event id belongs to the REGISTRATION

Maps register one trigger on several events and branch on `GetTriggerEventId()` — the corpus's
commonest comparisons are `EVENT_UNIT_DEATH` (114) and `EVENT_UNIT_DAMAGED` (72), typically on
the same trigger — so the id is taken from the registration that matched, and hands back the very
handle the map registered with. Implicit registrars (a timer, a region, a chat line, a dialog)
carry no constant, and are named by looking the `common.j` constant up BY NAME in the runtime's
own globals (`IMPLIED_EVENT`), so no index is retyped.

### Pass 8 — `SetPlayerAbilityAvailable` takes the button, not the ability

Two Hive tutorials agree (hiveworkshop 225879, 120518): per PLAYER, the button leaves the card and
the ability cannot be used, but the unit KEEPS it — its cooldown keeps running, a cast underway is
not interrupted, a passive keeps working. So it is asked only where an ability is used
(`castUseError`, `issueCast`) and where its button is drawn — REMOVED there, not greyed, which is
what an unresearched ability looks like. Most of DotA's 420 calls are the "disabled spellbook"
trick, which also needs `Aspb` spellbooks, a separate item.

### Pass 3 — the stat accessors are 1.30.4's, and the index is the map's

`BlzSetUnitBaseDamage` and its family are in the install's OWN `common.j`: they are not later-format
natives, just unimplemented ones, and they need no per-unit override table because the unit
already owns its bases (`baseMaxHp`, `baseArmor`, `weapon.baseDamage/baseCooldown/baseDice`,
layered on by `recomputeStats`). What each setter means is on `SimWorld.unitStat`: max life,
max mana and armour are TOTALS with the base solved under today's bonuses (sourced for armour —
hiveworkshop 319734), the life pool is held ABSOLUTE across a new ceiling (317026), and a hero's
"Damage Base" has its starting primary attribute taken back out of the sim's copy.

What these write outlives a DEATH: a revived hero is the same unit, so `SimWorld.heroKeep` files
every one of them with the fallen hero and the revival puts them back. Test of Balance revives whoever
fell each wave and re-applies nothing, so its Base Damage, armour and cooldown rewards used to last
only until the hero first died.

**The weapon index is counted from 0 or 1 depending on the MAP**: "in 1.30 or lower, the function
is 1-indexed, but in 1.31 and newer, it is 0-indexed" (hiveworkshop 319334). Our 1.30.4 counts
from 1; the two rebalance maps, saved by 1.36 and 2.0 editors, pass index 0 in 81 of 108 calls. A
map a 1.31+ editor wrote only ever ran on a 1.31+ client, so `MapFormatProfile.blzIndexBase`
is `editorBuild >= 131 ? 0 : 1`, and it reaches the runtime as a plain number so no native
imports `src/compat/`. The sim also records each weapon's real SLOT: both the SLK parser and the
sim skip undeclared or unarmed slots, so list position is not the slot.

The generic `BlzSetUnit*Field` setters were looked at and deliberately LEFT REFUSED — the reasons
are at the refusal in `natives/blzFields.ts`: they are the editor's BASE columns rather than
totals, which cannot be recovered for a hero; the corpus sets the routable ones zero times; and
the two it does set (armor/defense TYPE, all Bribe's Damage Engine) are a save/restore round-trip
whose getter currently answers 0, so routing them would corrupt the armour class.

### Pass 9 — levels count like weapons, disable and hide are counters

An ability LEVEL is counted from 0 or 1 by the map, like a weapon: 1.31's `BlzSetAbility…` family
"require 0-indexed levels instead of 1-indexed" (hiveworkshop 316163), in the same patch that moved
weapons, and every later-format map here passes `GetUnitAbilityLevel(u, a) - 1`. So pass 3's flag
became `blzIndexBase` and serves both.

`BlzUnitDisableAbility` / `BlzUnitHideAbility` are COUNTERS: "increase/decrease counters on each
usage … switches … state only when moving over the 0 even line" (312477), so a map that disables
twice must enable twice (312184), and "the counters reset when the ability is lost" — which is free
when they live on the unit's own ability entry. A disabled button stays on the card, greyed; a
hidden one (or a disable with `hideUI`) leaves it, and "hide also disables". `hideUI` moves the hide
counter with the disable, which fits every call in the corpus (they come in matched pairs).

Words and icons are PRESENTATION and are composed on `RtsController`, not in `simHooks`, because a
map rewrites them inside `GetLocalPlayer` blocks and the world-writing guard refuses `simHooks`
there. They go into the ability registry's per-map overlay as a CLONE, so nothing leaks into the
next map. Doing this found a HUD bug: the command card redraws only when a per-button key changes,
and that key had never needed an icon or a title — they could not change mid-match before. The
titles are now in it; the icon (a data URL, rebuilt every frame) is compared per slot instead.

Not done, deliberately: `BlzSetUnitAbilityCooldown`/`…ManaCost` (per-unit overrides of a per-type
value, called zero times), so their unit-level getters answer the type — exact while nothing can
have changed it.

### Passes 6 and 7 — a unit's lifecycle

The summon event's SUBJECT is the summoner: the install words it "'Spawns A Summoned Unit'" with the
spawner as the "A unit" (`UI\TriggerStrings.txt`; hiveworkshop 264641), so `GetTriggerUnit` is the
summoner and the player event is filed under the summoner's owner. It is raised when the summon
EXISTS — after its model loads, the first moment it has an id — and after an illusion is set up, so
DotA's `IsUnitIllusion(GetSummonedUnit())` answers true. A TIMED raise now names its caster; a
Resurrection names nobody and is not a summon. `UnitApplyTimedLife` is the summon clock handed to any
unit, without making it a summon (Dispel and the summon XP factor read `isSummon`).

`ReviveHero` is the ALTAR's revival with the altar taken out: the hero comes back under the id it died
with (so the handle a map kept is the hero again), with its level, ranks, items and name, and the
altar's vitals — MiscGame has exactly two sets, Revive and Awaken, and a trigger's is Revive (the
standard advice for a full-mana revive is to set the mana yourself afterwards, hiveworkshop 115134).
Three things the altar never faces: FOOD gates it ("doesn't work if the food cost of the hero is
higher than how much food you have", hiveworkshop 263960 / 241073); a hero QUEUED at an altar has its
altar job cancelled through the player's own `canceltrain` command, refund included, or the altar
would later spawn it again under the id it now lives under; and a trigger does not wait for the body
to dissipate, so a body still on the field is taken off it.

### Pass 10 — what a script paints on the world

Four families, one idea: presentation that the SCRIPT owns, on the host's screen, the way
`AddSpecialEffect` already was (none of it is relayed to a remote client). Every rule below is
from one page of lep.nrw/jassbot or a Hive thread, cited at the code.

* **Lightning** (`natives/lightning.ts`, 70 sites) is the Chain Lightning ribbon with no lifetime
  and no fade, strung between POINTS the script moves. Plain `AddLightning` "attaches to the
  ground" (hiveworkshop 278746); the Ex form's z is ABSOLUTE — blizzard.j's own
  `AddLightningLoc` passes `GetLocationZ` straight in. `checkVisibility` true hides it in the fog.
* **`GetLocationZ` answered 0 everywhere**, which is the trap this pass nearly shipped over: a GUI
  bolt on raised ground (Echo Isles' base is at z ≈ 590) was drawn underground. It now asks the
  SURFACE — terrain, a walkable deck, the water — and `BlzGetUnitZ` is that plus the unit's
  occluder height (unitUI `occH`), not its fly height.
* **Effect transforms** (`natives/effects.ts`): every position is absolute and each of X/Y/Z
  moves only its own axis (jassbot records a "1.29-??" bug that reset the other two; the maps
  that call these were written for a client without it). None applies to an attached effect.
  `BlzPlaySpecialEffect` picks a clip by NAME — the animation word first, then the most of the
  effect's sub-animation tags (`render/effectAnim.ts`); `ConvertAnimType`/`ConvertSubAnimType`
  had never been registered, so every `ANIM_TYPE_`/`SUBANIM_TYPE_` constant was null.
  TimeScale/Time are left out: the documentation does not settle whether normal is 1.0 or 100.
* **Ubersplats, images, tiles, water** (`natives/imagery.ts`). A script's ubersplat plays its
  row's Start → Middle → End colour envelope; `SetUbersplatRenderAlways` lifts the fog rule. An
  image needs BOTH `SetImageRenderAlways` and `ShowImage`, and `SetImageRender` does nothing.
  `SetTerrainType`'s area is the World Editor's BRUSH, read off the install's own brush icons
  (`render/terrainBrush.ts`: a circle of size 1–5 covers 1, 5, 21, 37, 61 points); a tile the
  map's palette lacks is LOADED, up to 16 (hiveworkshop 339901), and the viewer puts it after the
  blight texture. `SetWaterBaseColor` multiplies the tileset's four water colours, held against
  the viewer reading Water.slk asynchronously.

Not done, on purpose: `SetUbersplatRender` and `SetImageAboveWater` (nothing says what they do).
`SetSkyModel` was held back here because nothing drew a sky; it is done now (`render/sky.ts`, the
Test of Balance section below). Tests: `tools/tests/jass-lightning-test.cjs`, `tools/tests/jass-effect-blz-test.cjs`,
`tools/tests/jass-imagery-test.cjs`, `tools/tests/sim-effect-anim-test.cjs`, `tools/tests/sim-terrain-brush-test.cjs`.

### `GetUnitDefault…` — the type, even after the unit is gone

`GetUnitDefaultMoveSpeed` alone was 284 call sites, 268 of them Test of Faith's "can this move"
filter. The family answers the TYPE's row (`unitTypeDefault`, keyed on the handle's type id —
the one `GetUnitTypeId` answers with), because Test of Faith asks it of `GetDyingUnit()` and a
dying unit is out of `sim.units` before its trigger runs. `SetUnitAcquireRange` had been
registered with no engine behind it at all — counted as done by the coverage tool while every
call did nothing — and now replaces the range (never the worker/cloak/hidden gates).

### Pass 11 — a map's own gameplay constants

`war3mapMisc.txt` is the World Editor's Gameplay Constants dialog, written under the SAME keys the
install's `MiscGame.txt`/`MiscData.txt` use, so it is simply the top layer of the chain
`miscGame()` already walked (map → custom-map copy → Reign of Chaos → file) — `setMapMiscOverlay`
at the map door, taken down by the scene that put it up. Across the install's maps it is ~115
distinct keys. Making it reach anything took three things:

* **Every read goes through the accessor.** ~65 sites read `MISC_GAME.X`/`MISC_DATA.X` directly,
  23 of them as module-level constants in `world.ts` captured once at import, which no map could
  ever move. They are `gameNum`/`gameList`/`dataNum` now, parsed once per match into each row's
  own shape.
* **Derived tables follow.** The damage table (Balanced Hero Survival rewrites all five rows), the
  XP curves, the day length (DotA: 450 s), the ethereal bonuses, the revive costs, and the frost
  slow — whose "engine-internal" 0.5/0.25 were `FrostMoveSpeedDecrease`/`FrostAttackSpeedDecrease`
  all along (DotA: 0.3/0.2).
* **Hero types are re-folded.** A hero type's vitals are stored ALREADY FOLDED (`realHP` includes
  strength × 25), and the sim adds only the attributes gained since spawn, so a map's 15 hp per
  strength moved only the strength gained later. `refoldHeroConstants` applies the difference per
  type into the registry's per-map overlay: on Angel Arena a Paladin is 430 hp, not 650.

Two rules were missing from the engine outright and had to exist for the map's value to mean
anything: the **`MinUnitSpeed` floor** ("If you have movement speed of 30, you probably hit the
minimum limit … set to something like 150 instead of 30" — hiveworkshop 335806; a pinned unit
and a type with no speed stay 0, and an uprooted Ancient is a structure, floored at
`MinBldgSpeed`), and **`StrAttackBonus`** (damage per point of primary attribute, an implied 1).

`MISC_UNREAD` lists the 29 rows this engine declares but no system reads (trading,
the follow ranges, decay after death …); the map door logs a map's restatement of one as "no
system reads" rather than applying it, and `tools/tests/sim-map-misc-test.cjs` re-derives the list from
the source so it cannot drift. Frost Nova now reads them too: its `BuffID` is `Bfro` at every rank and its
Data columns are only its two damages, so its slow is the buff's — 0.5/0.25, which is also what
Liquipedia's Frost Nova card states. It had been a hand-typed 0.4/0.4.

One thing was deliberately **not** done: `BlzSetEventDamage` (6 sites). `pumpDamageEvents` fires
after the sim has applied the damage, so there is nothing left to modify, and making it work
means first settling whether 1.31's `EVENT_PLAYER_UNIT_DAMAGED` is pre- or post-application and
how it differs from `_DAMAGING` (315) — a question for the sources, not a guess. *(Settled and
done — see "Test of Balance — the engine under the waves".)*

Tests: `tools/tests/sim-hero-attr-test.cjs` and `tools/tests/sim-trigger-damage-test.cjs` (the sim
arithmetic — the damage multipliers computed from the game's own table rather than transcribed,
and the collision-inclusive range rule), `tools/tests/jass-widget-damage-test.cjs` and
`tools/tests/jass-predicates-test.cjs` (the vocabularies and the wiring, through the real interpreter
against the install's own `common.j`; the predicate stubs answer each hook DIFFERENTLY, so a
native wired to the wrong one of five vision questions cannot pass by accident).
`tools/tests/sim-jass-hooks-test.cjs` pins the exact hook roster on both tables, so every pass that
adds a hook adds its name there too.

### Test of Balance — skin object files, imported art, and the shelf a script stocks

One map, seven reports, five root causes. Every one of them is general.

* **`war3mapSkin.w3u/.w3a/.w3t/.w3b/.w3d`** (1.33+) hold the ART and the WORDS of each object —
  `umdl`, `unam`, `uico`, `usca`, `utub` — under the same ids and field codes as the main files,
  and are applied AFTER them. The main `war3map.w3u` says what a type IS; its skin twin says what
  it LOOKS like and is called. Unread, Test of Balance's invisible hero pickers were Peasants,
  its Sacred Pillar a Marketplace, and every ability carried its base name — which broke the
  map outright, because the dialog picks find the ability by NAME (`GetAbilityName(a) ==
  udg_Abilities[n] + " Q"`). A skin pass starts each object from the row the main file built,
  never from the install's (`ObjectLayer.skin` in `objectData.ts`), and the viewer patch
  applies the same files to the rows it keeps for PRE-PLACED units, which it reads for itself.
* **A map's imported models were found only for what the map PLACES.** The viewer's map handler
  asks the map archive first; the scene's own solver, which loads every unit a trigger creates
  or a shop sells and every script effect, asked only the install — so a drafted hero wearing
  `war3mapImported\Santa.mdx` got no model, no body (`rts.byId`), no `selectedInfo()` and so an
  EMPTY command card. `render/assetSolver.ts` layers the map over the tileset over the install,
  keyed per mount; the console portraits read the same layering (`assetFiles()`), and the audio
  had it already (`SoundBoard.mountMap`).
* **`BlzChangeMinimapTerrainTex`** is real: a Reforged-era map's `war3mapMap.blp` is often its
  lobby SPLASH, and the map puts the real minimap back from its script.
* **A shop's shelf is what the SCRIPT stocked too.** The draft is `AddUnitToStockBJ(hero,
  pillar, 1, 1)`, which no `Sellunits` column names; the card and the authority's "does this
  building sell that" read the live shelf as well as the data (`World.stockedUnits`).
* **A hero with no Hero Abilities has no Learn button**, and a hero-class ability a TRIGGER added
  is not learnable ("Abilities added through triggers will not show up in the skill level
  list" — hiveworkshop 257081; hiveworkshop 139838), so `learnable()` asks the type's own `heroAbilities`
  alone. And an ITEM ability on a unit gets no card button unless it has an on/off order
  (hiveworkshop 134863) — Test of Balance hangs `GeneralHeroGlow.mdx` on its heroes through a
  zero-regeneration `AIgx`, which had drawn as a dead "Glow" button.

Tests: `tools/tests/sim-object-skin-test.cjs` (the skin layer, against the real map when it is in the
install), `tools/tests/render-asset-solver-test.cjs` (map first, per mount), the minimap checks in
`tools/tests/jass-imagery-test.cjs`, and the trigger-added-ability checks in
`tools/tests/sim-shadowmeld-test.cjs`.

The three natives the map logged as missing, done after it:

* **`TriggerRegisterVariableEvent`** — "Value Of Real Variable", "only … non-array variables of
  type 'Real'" (`UI\TriggerStrings.txt`). Raised by the WRITE, synchronously, through one door
  (`Runtime.assignGlobal` — the JASS `set` and a Lua map's `_G` write alike), and asked of the
  DECLARED type (`Runtime.globalTypes`), because the editor's own `InitGlobals` writes integer
  literals into real globals. A write that leaves the value where it was raises nothing ("you set
  variable with value 1 to 1 again which doesn't trigger the event" — hiveworkshop 201641), which
  is why every library resets its variable to 0 between events. NOT settled by any source: a write
  that changes the value while the condition already held (1 → 2 under "greater than 0") — we
  raise it; every call in the corpus is `EQUAL`, where the readings agree. On THIS map it matters
  less than it looks: Damage Engine 5 hooks the native and dispatches its 20 registrations
  itself, so what it needs is the native to exist.
* **`ConvertMouseButtonType`** was never this map's: the install's own `common.j` initialises
  `MOUSE_BUTTON_TYPE_*` with it (lines 299–301), so every map logged it. It was the one
  `Convert*` of common.j's 47 missing from `CONVERT_NATIVES`, and the test now asks for all 47.
* **`AddUnitAnimationProperties`** — "Add/Remove Unit Animation Tag": the same word a type's
  `Animprops` holds, on one unit (`unitAnims.scriptAnimTags`). A tier/state word (`alternate`)
  joins the unit's props; any other (`work`) makes the clip carrying it stand in for the same clip
  without it. Kept per SIM id so a tag set before the model has loaded is there when it does, and
  worn at once, since a map-placed neutral is not re-posed every frame. The pillar's three stands
  (`stand`, `stand work`, `stand alternate`) are its three states.

Tests: `tools/tests/jass-variable-event-test.cjs`, `tools/tests/sim-anim-tags-test.cjs`.

And the map's interface layer, with the four bugs found standing on it:

* **`war3mapSkin.txt`** (`src/data/mapSkin.ts`) — the World Editor's "Game Interface" dialog. Its
  `[CustomSkin]` is a layer over `UI\war3skins.txt` for EVERY race, read inside `skinValue`, so the
  FDF `DecorateFileNames` art, the console's own widgets and the music playlists all see it; its
  `[FrameDef]` is a layer over the FrameDef string tables with `TRIGSTR_` resolved, read inside
  `FdfLibrary.strings` (an `OverlaidStrings`). Both belong to the map: put up at the map door, taken
  down only by the scene that put them up. Test of Balance renames the food counter "Difficulty
  Level:", the upkeep label Balanced / Average / Not Balanced and the idle-worker button "Traits".
  For any of that to reach the HUD, the HUD had to read those words and icons BY KEY: the upkeep
  label is `UPKEEP_NONE`/`_LOW`/`_HIGH` now, with the string's own colour (the game's "low" is
  `ffff00`, where our hand-picked one was orange), and the idle-worker button is `IdlePeon` art under
  `IDLE_PEON`/`IDLE_PEON_DESC`, all three of which 1.30.4's own data carries. The resource bar's
  four readouts answer the mouse too (`ConsoleUi.hoverZones` → `GameHud.showResourceTip`): the
  `RESOURCE_UBERTIP_*` bodies by key, and the upkeep slab's one `RESOURCE_UBERTIP_UPKEEP_INFO`
  line per band, off the bands this match is on (`gameplayConstants upkeepBands` — the official
  basics page's 50/80 at 70 %/40 %, Reign of Chaos's 40/70, or the map's own `UpkeepUsage` /
  `UpkeepGoldTax`) — so the map's "This map is Balanced." and its three renamed bands show there.
  The SIM taxes mined gold by the same bands (`SimWorld.upkeepShare`), which it never did before;
  Test of Balance's `UpkeepGoldTax=0.00` turns the tax off, and its tooltip says 100 % at every band. The slab TITLES are ours
  (GlobalStrings has `GOLD`/`LUMBER` and nothing for supply); `COLON_FOOD` is the info panel's
  "Food:" and never the bar's.
* **A model file that is not there is an INVISIBLE unit, not an absent one.** Pointing Art - Model
  File at a path that does not exist is the standard way to make a dummy ("NONE.mdx",
  "Whatever.mdx" — hiveworkshop 165420), and the viewer cannot deliver such a unit, so
  `seedModellessPlaced` now seeds any placed unit whose model does not EXIST, not only one with an
  empty path; and `spawnUnit` makes a trained or summoned one bodiless instead of dropping it. Test
  of Balance's four `umdl=none` Dummies had vanished with their starting items — and once they
  existed they still held nothing, because only a HERO was given slots. An inventory is an
  ABILITY: every one is base code `AInv`, and its `DataA` is the "Item Capacity" (`inv1` — 6 for
  the hero's, 4 for the Pack Mule's `Apak`, 2 for the racial backpacks), so a unit's slots come
  off the inventory ability it carries (and `UnitAddAbility` of one opens them at run time) —
  once that ability's own `Requires` is met. Every stock Footman, Grunt, Archer and Ghoul lists
  a racial backpack gated on the Backpack research (`[Aihn] Requires=Rhpm`, and the Kodo's `Apak`
  on `Ropm`), so sizing off the row alone handed every melee soldier two slots from the start
  (`SimUnit.backpacks` / `openBackpacks`, asked every tick so the research opens them live). The
  last starting item, `sxpl`, is a stock item from AFTER 1.30.4 that the map edits in its
  ORIGINAL table; with no row to edit it was dropped. An item edit (a row setting an `i…` field)
  whose base this install lacks is now the map's fields over an EMPTY row (`blankItemDef`): the
  map restates what makes it work — class, charges, price, ability, name — and the icon it
  never restated comes off `LATER_ITEM_ART` (items.ts): the ten items 1.31–2.0.4 added, nine of
  whose icons 1.30.4 already ships (the Acorn's `BTNAcorn.blp` among them) and the tenth our
  own drawn Ritual Dagger. Our patch art is served in EVERY data set for the same maps
  (`PatchDataSource`): gated with the balance tables, the map's Sundering Blade, which names
  `BTNSunderingBlades.blp` itself, had no icon on exactly the map that asked for it.
* **A unit with no body still has a panel and a card** (`RtsController.infoFor` reads the type row
  when there is no render entry), with an empty portrait rather than the last unit's bust; and the
  Attack button asks for an ENABLED weapon, as the building card already did — a unit type whose
  `uaen` is none still carries its base's weapon rows, switched off.
* **A selection is this screen's.** `selectUnit`/`clearSelection` are local-view hooks now: in the
  per-recipient re-run of blizzard.j's `SelectUnitForPlayerSingle` (`if GetLocalPlayer() ==
  whichPlayer`), every OTHER seat's pass wrote this machine's selection, so Test of Balance's draft
  ended with the last seat's hero selected — somebody else's unit, and an empty card.
* Map-imported ICONS (`blpIcon`) and the console strip read only the install; both read the map
  first now, for the same reason `assetSolver.ts` does.

Tests: `tools/tests/sim-map-skin-test.cjs`, the selection case in `tools/tests/jass-audience-test.cjs`.

**`SetSkyModel`** ("Environment - Set Sky") — `render/sky.ts`. There is no sky unless a script sets
one: the GUI's default is `SkyModelNone`, a null string (`UI\TriggerData.txt`), and Test of Balance's
black horizon is right. A sky is an ordinary MDX — the editor offers 14, `Environment\Sky\<Name>`,
spheres 3–4 thousand units across — whose layers mostly neither test nor write depth, so it is drawn
FIRST, in a scene of its own that shares the world's camera, centred on the EYE (moved after the
camera, before the scene update, so it never trails a frame). The depth buffer is cleared after it,
because `SkyLight.mdl`'s streak layers DO write depth, and a sphere around the eye is nearer than the
far terrain. Human01's own call (`LordaeronSummerSky`) reaches it. Tests: the sky checks in
`tools/tests/jass-imagery-test.cjs`.

### Test of Balance — the engine under the waves

Test of Balance and Balanced Hero Survival now reference nothing the engine lacks — every call and
constant in their scripts, and (since the gap walker learned to follow a call INTO blizzard.j)
every native a BJ they call reaches. That last clause found eleven more natives, one of which
was the reason no wave had ever spawned. In the order the work landed:

* **Ability instances** (`BlzGetUnitAbility`, `BlzGetItemAbility(ByIndex)`, the eight
  `Blz{Get,Set}Ability{Integer,Real,Boolean,String}[Level]Field` families). A write gives THAT
  unit or item its own copy of the row (`SimAbility.def`, `SimWorld.itemAbilityDefs`) and every
  reader goes through `abilityDefOf` / `itemAbilityDefOf`. A field constant carries its
  `AbilityMetaData.slk` id, so a script's write and an object-editor edit share one routing
  (`writeAbilityField` → `applyAbilityMods`). Levels count the map's way (`blzIndexBase`).
  An item's ability LIST is its own too (`BlzItemAddAbility` / `BlzItemRemoveAbility`,
  `SimWorld.editItemAbility`): seeded from the type's `abilList` on the first edit, read by every
  door through `itemAbilitiesOf`, and felt by a carrier at once — Test of Balance v1.30 keeps ONE
  Demonic Blade's `A0LJ` that way. TRUE when the list changed; FALSE for one it already has.
  A carried item's abilities answer as the CARRIER's (`GetUnitAbilityLevel`,
  `SetUnitAbilityLevel`, `BlzGetUnitAbility` on the hero), each with a level of its own, and a
  LAN client is sent all of it with the unit (`UnitSnapshot.heldAbilities`) — docs/items.md.
  A unit's own rows reach a client as their write log (`AbilityDef.scriptWrites` →
  `UnitSnapshot.abilityWrites`), rebuilt there by `SimWorld.abilityRowFromWrites` and kept until
  the host writes again, so its command card prices, times and words a button as the host does.
  `tools/tests/jass-ability-fields-test.cjs`, `tools/tests/sim-ability-instance-test.cjs`,
  `tools/tests/sim-item-ability-list-test.cjs`.
* **Per-unit unit fields** (`BlzSetUnit{Integer,Real,Boolean}Field`, the weapon fields). ONE unit
  (`SimUnit.fieldOverrides`, `scriptWeaponsOn`, `nameOverride`), with the integer encodings the
  maps compare as literals in `data/unitFieldCodes.ts`, each cited where it is written down.
  The unit's CURRENT values answer through the doors their classic natives take: `UNIT_RF_HP`
  is `GetWidgetLife`/`SetWidgetLife` (a write under 0.405 kills), `UNIT_RF_MANA` is
  UNIT_STATE_MANA, `UNIT_RF_FLY_HEIGHT` (`ufyh`) is `Get`/`SetUnitFlyHeight`'s snap, and
  `UNIT_RF_SIGHT_RADIUS` reads the radius in use this instant (day's or night's, upgrades
  included). A sight WRITE holds by day and by night until written again — OUR reading, nothing
  settles it — kept in `fieldOverrides` so a save and a LAN client carry it.
  `tools/tests/sim-unit-fields-test.cjs`.
* **Damage events a script can change.** For a script that registers DAMAGING or writes a blow
  (`Interpreter.scriptModifiesDamage`), the blow is handed over synchronously, twice: DAMAGING
  "before any armor, armor type and other resistances", DAMAGED just before the hit points move
  (jassbot, `BlzSetEventDamage`). ≤ 0 in DAMAGING skips DAMAGED; negative heals; nesting is capped.
  Every other map keeps the queued `EVENT_UNIT_DAMAGED`. `tools/tests/sim-damage-hook-test.cjs`,
  `tools/tests/jass-damage-event-test.cjs`.
* **`GetHandleId` on a `Convert…` constant is its INDEX.** The Damage Engine reads
  `GetHandleId(BlzGetEventAttackType())` and tests `== 0` (a spell) and `== udg_DAMAGE_TYPE_NORMAL`,
  which its own config sets to the literal 4. Our interned ids (49, 55, 76) made every blow a
  non-spell of no known type.
* **`ChooseRandomCreep`** — every wave creep is `CreateNUnitsAtLoc(1, ChooseRandomCreepBJ(n), …)`,
  so a wave was a round of type-0 creates. The pool is the World Editor's own random-creep one
  (`UnitRegistry.chooseRandomCreep`): Neutral Hostile palette, not `special`, not campaign-only,
  not a building or a hero.
* **`SetPlayerState(p, FOOD_USED, n)` lands.** It was dropped as "read-only", but the map keeps its
  wave DIFFICULTY on the food bar (its heroes cost no food; its triggers write `wave × 2` and add
  2 a wave), and a unit that dies afterwards "will decrease its food from player" (hiveworkshop
  252550) — the same accumulator the cap already was (`Authority.setFoodUsed`).
* **Players 16–23 are players.** 1.29 widened the table to 24, and both maps seat their entire
  enemy on `Player(20)` — a computer in a force of its own (their w3i). Three "≥ 12 is neutral"
  tests (the script's spawn owner, the `.doo` reader, a player's default colour) turned it into
  Neutral Passive: the waves came out passive, the wave-clear trigger counted no Player(20) units,
  and every wave ended as it began. `isNeutralSlot` is the one test now. And a map a 1.31+
  editor saved is ON the 24-player table (`setWidePlayerTable`, off `editorBuild >= 131` at the
  map door): its neutrals are 24–27 — to its script (`GetPlayerNeutralAggressive` & co., 24
  players, 28 slots), to the `.doo` (which already writes them there) and to every place the
  sim's neutral owner is handed back to JASS (`jassOwnerOf`) — so `Player(12)`–`Player(15)` are
  the 13th–16th players there instead of colliding with ours. A 1.30 map keeps 12–15.
* **The rest of what the BJs reach**: `UnitStripHeroLevel` (SetHeroLevelBJ going DOWN — the wave
  bosses are levelled to half the players' food), `Get/SetPlayerHandicapXP`, `UnitPauseTimedLife`,
  `UnitAddType`/`UnitRemoveType` (only 9–20 are changeable — "0 - 8 can't be added, 9 - 20 can be
  added and removed, 21 - 26 can't be added", KnnO, hiveworkshop 218444 — so the waves' own
  `UnitRemoveTypeBJ(UNIT_TYPE_FLYING, …)` does nothing, as in the game), `UnitRemoveBuffs(Ex)` /
  `UnitCountBuffsEx` (jassbot's criteria; polarity is who put the buff there),
  `UnitDamagePoint` (who it reaches is OUR reading — enemies of the source — and says so),
  `CreateCorpse`, `GetTerrainCliffLevel`, `PauseCompAI`, `UnitId`/`UnitId2String`.
  `UnitDamageTarget` now hands its damage and weapon types on too, so a DAMAGING handler sees them.

Verified live: wave 1 spawns as Player(20), fights the heroes, and the Damage Engine reads Pierce
/ Normal / Hero off the blow. Tests: `tools/tests/sim-script-natives-test.cjs` (what each does),
`tools/tests/jass-script-natives-test.cjs` (every argument through the real blizzard.j BJ), the food
write in `tools/tests/sim-jass-hooks-test.cjs`.

### Test of Balance — the map's own frames

The frame model DRAWS now (`ui/scriptFrames.ts`), and it is drawn by the code that draws the
game's own panels rather than by a second renderer: `ui/scriptFrameTree.ts` turns the model
into ONE FDF tree — a size is `Width`/`Height`, an anchor is `SetPoint`, a script texture is
`BackdropBackground` — and `mountFdfScreen` lays it out and paints it, out of the map's archive
over the install.

* **Templates are stamped, children and all.** `BlzLoadTOCFile` reads the `.toc` and its
  `.fdf`s out of the map WHILE THE SCRIPT WAITS (`readMapFile`, synchronous), so the
  `BlzCreateFrame("BoxedText", …)` on the next line finds the template, and every NAMED frame
  inside it becomes a frame the script can find — Test of Balance fetches the tooltip's title
  with `BlzGetFrameByName("BoxedTextTitle", 0)` right after creating it. The drawing clones the
  template per instance (`cloneNamespaced`) and lays the script's changes over it.
* **Where things land.** An ABSOLUTE point is measured from the bottom-left of the 0.8 × 0.6
  box centred on the screen and may leave it (the panel runs to x 0.936 on a wide screen, hung on
  `ConsoleUIBackdrop` — the frame a map uses to get out of 4:3, per Tasyen's UI tutorial);
  `BlzFrameSetScale` scales size, font and point offsets, and children with it; `SetAllPoints`
  covers a frame WITHOUT reparenting it (it used to reparent).
* **Text is patched, everything else rebuilds.** The map rewrites a player's damage total on
  every blow; a text change is written into the frames on screen, and only a change that moves
  or reveals something rebuilds the screen (throttled, swapped when the new one is up).
* **The mouse.** A BUTTON raises `FRAMEEVENT_CONTROL_CLICK` through `Interpreter.fireFrameEvent`
  (`BlzGetTriggerFrame`, `GetTriggerPlayer` in scope) — the Info toggle; a frame with a tooltip
  shows it only while hovered; mouse enter/leave fire where a trigger registered them.
* **Two general fixes it surfaced.** The layout solver gave a TEXT pinned at two horizontal
  points (TOPLEFT + TOPRIGHT) with no Height a height of ZERO, and a text box clips, so every
  tooltip title was blank — it now shrink-wraps to its lines as a singly-anchored TEXT already
  did (the stock screens that had the same shape already declared a Height of their own, which
  is why none of them changed). And `BlzGetAbilityIcon` answers any object with an Art field:
  the map fills its hero column with `BlzGetAbilityIcon(GetUnitTypeId(u))`.
* **The game's own frames.** `BlzHideOriginFrames(true)` takes the ORIGIN frames away — the
  HUD's sockets and the system buttons — and the console art and resource bar with them, and
  leaves the black `ConsoleUIBackdrop`, which a map hides by name (`BlzFrameSetVisible` on it
  reaches `ConsoleUi.setBackdropVisible`); both per Tasyen's "UI: OriginFrames" (hiveworkshop
  316034), whose screenshot shows the box alone. Only 2.0's console art survives the call.
  `ORIGIN_FRAME_WORLD_FRAME` is the whole screen, not the 4:3 box: a frame anchored to it is
  anchored to the window's edges (Kobold Kingdom's title picture and party panel).
  `BlzFrameIsVisible` answers for the SCREEN and not for the frame's own flag: a frame inside a
  hidden one is not visible (hiveworkshop 320238, "The concept of Parent-Frames"). Kobold Kingdom's
  shops ask it of a pane inside the hidden panel to choose between opening and closing, so with the
  flag for an answer the Shinykeeper's button closed a shop that was never open.
  And a hidden frame still has a PLACE: what is pinned to it stands there (`placeOfHidden`,
  ui/scriptFrameTree.ts). That map's lit "craft" button is laid over the greyed one, which hides.
  A frame that goes from under the mouse is LEFT (`FRAMEEVENT_MOUSE_LEAVE`), though a browser says
  nothing about it: that map hides its tooltips on the event alone (`ScriptFrames.leaveGone`).
  The hover is the FRAME's, not the DOM element's: the elements are rebuilt whenever a frame
  changes, and a tooltip opened by one used to stay up when its element was replaced under the
  mouse. A press and its release either side of a rebuild are still one click.
* **`BlzGroupAddGroupFast(whichGroup, addGroup)`** adds the FIRST group's units to the SECOND and
  answers how many went in, and `BlzGroupRemoveGroupFast` is its twin (jassdoc). Read the other way
  round, every group Kobold Kingdom copies before a loop came out empty and no area spell hit.
  A frame of the FRAME group on any parent but `ConsoleUIBackdrop`/Leaderboard/Multiboard is
  held to the 4:3 box ("If a part of them leave it, they become malformed"), drawn clipped to
  it; SIMPLE frames are free, and a script texture on one's `Texture` block is its `File`.

Tests: `tools/tests/jass-frames-test.cjs` (the model through the real interpreter, and the tree it
becomes). Verified live: the Info toggle opens the panel, hovering a learned skill shows its
`BoxedText`.

### A map that ships its own tables

WC3 mounts the map archive ABOVE its own, so a map file at a path the game reads replaces the
game's copy wholesale — and that includes the object tables. It is how an OPTIMISED map defines
its objects: Vexorian's Optimizer and W3x2Lni's "slk" mode fold the w3u/w3a/w3t into the map's
own `Units\UnitData.slk`, `Units\AbilityData.slk`, `Units\ItemData.slk`, the other SLKs and the
`*Func.txt`/`*Strings.txt` profiles, and leave the w3 files holding little or nothing. Three maps
in the install's own `Maps\Download` are built that way (DotA v6.77b AI, Uther Party,
Angel Arena Allstars; BleachVsOnepiece ships an `UpgradeData.slk`), and DotA is the extreme: no
w3u at all, a w3a whose 769 ORIGINAL rows name ids only its own `AbilityData.slk` defines, and 50
table files of its own.

Read past the map, every custom id is a type nothing knows. On DotA that was a world of **56**
units (the script's CreateUnit made nothing for a tower, an Ancient, a creep or a shop), **2**
abilities out of the w3a, and a Circle of Power with no hero to pick; read through the map it
is **243** units, **1110** abilities and 258 heroes.

`MapTableSource` ([`src/vfs/mapTables.ts`](../src/vfs/mapTables.ts)) is that layer, scoped to
the readers handed it — the five registries and the command strings (`syncDataSet`, which
re-reads them when a map shadows any table and once more for the next map that does not), the
destructible table `stampMapPathing` reads, and the viewer's own `unitsData`/`doodadsData`
(`layMapTables`, after `resetObjectData` and before the viewer lays the w3 files on top — the
order the game applies them in). It learns WHICH files are tables off the readers themselves
(`shadows` = every path a reader asked that the map carries), so a loader that starts reading one
more file needs no list updated. Two rules it keeps: the map's copy REPLACES the install's
rather than merging into it, and a ZERO-byte copy is an answer — DotA's empty
`CampaignUpgradeFunc.txt` means "no campaign upgrades", not "ask the install".

`tools/map-compat.cjs` counts the ids a map's own tables define as the map's, so such a map no
longer reads as a thousand rows modifying ids "this install has not got".

**An omitted cell in such a table is ZERO.** The stock `AbilityData.slk` writes `-` in a Data
column that is not the ability's (3344 cells) and almost never leaves one out (13 rows); an
optimiser writes no cell at all for a 0. The loader used to read both as "not stated" (NaN), and
a spell handler's `d(lvl, i, default)` then answered with the STOCK spell's number — so DotA's
Decay (`[A15S] code = AHbz`: DataA 10, nothing else, no `EfctID`) dealt Blizzard's 30 damage a
wave under six shards a second, and so did the other 37 spells that map builds on Blizzard for
its targeting circle (Torrent, Crystal Nova, Shrapnel, Smoke Screen…). `dataCell`
(`src/data/abilities.ts`) keeps the dash as NaN and reads an omitted cell as 0, for the four
levels the SLK has columns for. Two things go with it in `src/sim/spells.ts`: a wave field
draws only the art its row names (`fieldArt` — the "model this code is known to use" table is
gone, since the stock rows name theirs through `EfctID1 = XHbz`), and a field with no damage,
no burn and no art is not registered at all, so it lands no zero-damage waves for the map's own
damage triggers to answer.

**The gap between a wave spell's waves is its Casting Time (`Cast1`)**, not an engine constant.
The stock rows cannot say which: Blizzard and Rain of Fire are the only wave spells with Cast 1,
at every rank, and their waves are a second apart. DotA's table can — Upheaval (`A06P`) is ten
waves with Cast 1 and a real ten-second channel, Decay / Vacuum / Smoke Screen are ten waves
with no Cast and are instant in the real client — so `waveSchedule` (`src/sim/spells.ts`) reads
the column, and a wave spell with no Casting Time is no channel: the caster is free when the
cast is done. It is the gap and nothing else: the wind-up in front of the first wave is the
caster's bare Cast Point (docs/spell-fx.md "Field channels").

**Interface art is the map's too.** The HUD's own textures and models are asked of the map
archive before the install (`blpCanvas` / `modelBytes` on the HUD driver), as every world asset
already was. The case that found it is the minimap's hero marker: `MinimapHero` is a bare quad
whose one texture slot the engine fills with `MinimapHeroTexture` (`UI\Minimap\minimap-hero.blp`,
a white disc in the stock archives) and tints in the hero's colour, and DotA ships its own copy
— a ring round a dot. We filled the quad flat, so every hero on every map was a diamond
(`src/ui/minimapModel.ts`).

### Channel, and the spells a map's triggers carry out

`ANcl` (Channel) is the ability a custom map builds a SCRIPTED spell on: the game casts it — aim,
range, mana, cooldown, the follow-through — and the map's triggers do whatever it does, off
`EVENT_PLAYER_UNIT_SPELL_EFFECT`. DotA builds **183** of its hero skills on it, and with the code
unknown every one of them was dropped from its hero. Its aim, button and order are the ROW's
(`shapeChannel`, data/abilities.ts; field meanings from `UI\UnitEditorData.txt` [channelType] /
[channelFlags]): DataB is the target type (instant / unit / point / unit-or-point), DataC bit 0
"Visible" (clear = no button, still castable by a script or an AI), DataA the follow-through
the caster channels for, DataF the order string scripts cast it by.

Because a hero may carry several Channels, an ability is addressed by its ROW ID wherever the
code is ambiguous: `SimWorld.findAbility` resolves an ID or a code, the cast doors carry on with
the row's base code, the card presses the ID when two of the unit's abilities share a code, and
a script's order by string casts the exact row (`Authority.castOrder`).

The rest of what DotA builds its heroes on is stock abilities a map uses as BASES, whose stock
effect runs and whose triggers add the rest — and each one was simply an unknown code, dropped
from the hero:

| code | stock ability | what the engine now does |
| --- | --- | --- |
| `Amls` | Magic Leash / Aerial Shackles | a channelled hold: `stun` + `mls1` damage per second + the `LEAS` tether, all torn down with the channel (the drain record, `tickDrains`) |
| `Aspb` | Spellbook | a button that opens a page of `spb1`'s abilities, which the unit owns while it has the book (`syncBookAbilities`, `SimAbility.book`, card page `book:<id>`) |
| `Agho` / `Apiv` | Ghost / Permanent Invisibility | always invisible; an attack or a cast gives it away and it fades back after `Dur1` (`PERMANENT_INVIS`) |
| `Apig` | Permanent Immolation (Graphic) | the Infernal's `ANpi` burn (`PERMANENT_IMMOLATION`) |
| `Apsh` | Phase Shift | an autocast a BLOW fires (`tickStruckShifts`), on from birth on the Faerie Dragon: invulnerable, undrawn and out of action for `Dur1`, its `Specialart` where she went and again where she comes back; barred while her Mana Flare burns |
| `AI**` | item abilities on a unit's OWN list | passives apply as on a carrier (`AIdd` is Elune's Grace's `pierceTaken`/`magicTaken` — Spell Shield); an active item code cast off the list runs the item's effect (`AIct` = the Moonstone's night — Darkness) |
| `AUfa` `ANbr` `ANpa` `AIha` `AIda` `AIde` `AIsb` `Amgl` `ANic` `ANde` `Aphx` | dummy bases | castable / passive as the stock row aims them; the map's triggers do the effect |

`tools/tests/sim-map-tables-test.cjs` asserts every DotA hero skill's base code is known.

Two more numbers a map's script keys on and the engine never reads: a unit type's **Point
Value** (`UnitData.slk points`, `upoi`; `GetUnitPointValue[ByType]`) — DotA's shops sell dummy
UNITS and its sell trigger turns one into an item only when the sold unit is worth 200–499 —
and an expired one-shot timer reading exactly **0** (see the timer test).
Tests: `tools/tests/sim-map-tables-test.cjs` (the source's rules, and DotA's types through it when the
map is in the install).

### Stock abilities a map hands out

"Bleach vs One Piece" and "Balanced Hero Survival" keep the install's tables and give their units
and heroes STOCK abilities — and most of what they used was an unknown code too, which means the
STOCK units that carry them had been missing them in every melee game as well: the Mountain
Giant's Taunt and War Club, the Huntress' Sentinel, the Spell Breaker's Spell Steal, the Faerie
Dragon's Mana Flare, the Phoenix's fire, every critter's Wander. Each is the row's own columns
(AbilityMetaData names them); where a column has no source for what it measures it is left
unspent and the comment says so.

| code | stock ability | what the engine now does |
| --- | --- | --- |
| `ANdc` | Dark Conversion (Mal'Ganis) | a `commoner` (DataA) sleeps `Dur1`, then becomes the caster's `UnitID1` (`nzom`) unless killed first (`conversions`) |
| `ANsl` | Soul Preservation | the `UnitID1` body leaves the map — no death, no corpse |
| `ANmo` | Monsoon | a field: DataA every DataB over `Dur1`, DataC to buildings, `XNmo` rain over it and `ANmd`'s bolt on each unit struck |
| `Atau` | Taunt | the nearest DataA enemies inside `Area1` are put on the caster, DataD pulses DataE apart (`taunts`) |
| `Agra` | War Club | the tree in reach comes out; slot DataC (0-based) down, DataD up, for DataE strikes — the Giant's "Upgrade" clips (`SimUnit.warClub`) |
| `Aesn` | Sentinel | the owl on the nearest standing tree, a detecting sight of DataB for DataE |
| `Asps` | Spell Steal | a buff the target's own side hung goes to the caster's side, a curse the other way, never onto a magic-immune unit (the Spell Breaker included); with no recipient it is a plain dispel; order, recipient and exceptions in `spellStealPlan` |
| `Apos` | Possession (RoC) | `Aps2` with no hold: the soul leaves at the cast, and the body changes hands where it lands |
| `ANsu` | Submerge | the morph toggle (DataA ⇄ `UnitID1`) |
| `Amfl` | Mana Flare | a CHANNEL (+DataE armour); one enemy cast inside `Area1` is answered by ONE dragon, who then waits `Cast1`: the caster and every mana user of his side within `Rng1` pay cost × DataA/DataB, capped DataC/DataD, the splash resisted with the CASTER's resistances, all before the spell goes off (`flareStrike`, `sim-mana-flare-test.cjs`) |
| `Apxf` | Phoenix Fire | thrown at a nearby enemy (never a magic-immune one) every `Cool1`: DataA, then DataB a second for `Dur1`/`HeroDur1` |
| `Assp` / `Aspd` | Spawn Spiderlings / Spiders / Hydra | DataA of DataB where it died (`deathSpawns`) |
| `Asac` | Sacrifice | the Acolyte walks INTO the pit (`TARGET_COMES_TO_CASTER`) and is gone; the pit then TRAINS the Shade on its queue for its `bldtm` (Cancel gives the Acolyte back) |
| `Acoi` / `Adec` | Mount / Dismount | the flyer meets the walker and the pair is `UnitID1`; the rider splits back into DataA + DataB |
| `Afrz` `Aflk` `Afsh` `Abof` | research-gated attack passives | a struck building frozen `Dur1`; flak rings vs air; extra vs Unarmored/Medium under a shell; Flame Strike's burn where it lands |
| `Alit` | Lightning Attack | the shot strings the row's `LightningEffect` |
| `Agyv` | Detect (Gyrocopter) | True Sight at `Rng1` |
| `Awan` | Wander | an idle critter strolls about its post — distance and pace are OURS (no columns) |
| `Acha` | Berserker / Chaos / Tank Upgrade | the unit becomes `UnitID1` once the row's `Requires` is met |
| `Acor` `Aimp` | badges | the effect is the research's own (`renw`, the line spill) |
| `Ahid` | Shadow Meld (Akama) | folded onto `Ashm` at the SLK boundary (`LATER_CODE_TWINS`) |
| `ARal` | Rally | gives a building that trains nothing the rally button (`carriesRally` — the Pocket Factory) |
| `Arng` | Revenge | carried, no effect: no tooltip, data or art says what it does |

A spell aimed at a TREE is measured to the trunk's edge with a unit target's one-cell allowance
(tickCast) — measured to its centre, a Giant at the edge of a grove never got within War Club's 32.

A sky (`SetSkyModel`) is drawn as the WHOLE sphere, below the horizon too (render/sky.ts). It was
once clipped to the rows above the horizon to hide DotA's `FoggedSky.mdx` showing past the edge of
the terrain mesh (a lavender rectangle in the tavern corner at our widest zoom), but below the
horizon is also everything past the camera's FarZ: the Frozen Throne credits look through the arch
of a far bridge at ground beyond FarZ 4964, and the clip drew it as a black hole where the real
client shows sky and white fog. The lavender corner is the price.

`tools/tests/sim-stock-abilities-test.cjs` runs each against the install's own rows;
`tools/tests/sim-map-tables-test.cjs` asserts both maps' stock codes are known.

### Bleach vs One Piece — dummies, protected maps, and a script that dresses units early

Six of the eleven maps in `Maps\Download` are PROTECTED and ship **no `war3mapUnits.doo`**. The game
never reads that file (it is the World Editor's); it makes every pre-placed unit by running the
script's own `CreateAllUnits`. We adopt units from the `.doo` and so keep `CreateAllUnits`
record-only — which, with nothing to adopt, left those maps with no pre-placed unit at all (BvO's two
"Other Tavern"s, its waygates). `loadMapScript` lifts the gate when the `.doo` places no units, and
`MapViewerScene.loadMap` marks the viewer's units ready, or every such map sat out the 30 s
`waitForMapUnits` cap on its loading screen.

**Locust (`Aloc`)** is the ability every dummy caster wears, and nothing about it is data:
unselectable, untargetable, no collision, no health bar, and out of every enumeration by PLACE
(`GroupEnumUnitsInRange`/`InRect`) while the by-owner/by-type ones still return it. `SimUnit.locust`
carries it (from the type's abilList and from `UnitAdd/RemoveAbility`), `RtsController.isLocust`
keeps it out of clicks, boxes and bars.

**A buff is an ability on the unit.** Blizzard.j's `UnitHasBuffBJ` is `GetUnitAbilityLevel(u, buff)
> 0` and `UnitRemoveBuffBJ` is `UnitRemoveAbility(u, buff)`; both now see `SimBuff.buffId`. Without
it BvO's base heal ("no `B00A`? have a dummy cast Base Heal") spawned a dummy on every hero in the
base every second.

**A script dresses a unit before its model has loaded.** `SetUnitColor`, `SetUnitVertexColor`,
`SetUnitScale`, `SetUnitTimeScale` and `SetUnitAnimation` on the line after a `CreateUnit` used to
find no render entry and be dropped (BvO's taverns kept the Neutral Passive black roof; Hitsugaya's
ice dragon, a model whose only clip is `Death`, played nothing). They wait in `pendingLook` /
`pendingAnim` and are worn in `attachInstance`. A `SetUnitAnimation` clip is also held while the
unit stands (`castAnimHeld`) — it used to last one frame on anything not casting.

Two more from the same map: an ITEM shop adopts a patron whether or not its `Aneu` shows the Select
User button (BvO sets `Neu3` = 0, and every purchase was "A valid patron must be nearby."), and the
multiboard's corner button wears the skin's `MultiboardMaximizeButton*` down arrow while folded.
What is NOT ours to fix: Neliel's and Grimmjow's models and icons (`!Neliel!.mdl`,
`BTNneliel.blp`, …) are simply not in the archive, so they draw as the missing-model case.

**The interface is the map's too.** Four things one match on it turned up, each a general rule:

* The engine's OWN buttons name their art by KEY: `Units\CommandFunc.txt` says `[CmdSelectSkill]
  Art=CommandNewSkill`, and the key resolves through `UI\war3skins.txt` with the map's
  `war3mapSkin.txt` `[CustomSkin]` above it. The card named the `.blp` files itself, so BvO's
  `CommandNewSkill=…BTN_cr_RIGHTbooK.blp` never reached the Hero Abilities button
  (`cmdArt` / `skinPath` in `buildCommandCard`). The same file's `[Errors]` section is a layer over
  `Units\CommandStrings.txt`'s (`mapErrorString`): "Not enough Medal." for its renamed lumber.
* An ITEM's shop button is three fields it shares with a unit — `utip`, `uhot`, `ubpx`/`ubpy` — and
  `applyMapItemData` read none of them, so every custom item sold under its BASE's title
  ("Purchase Tome of Experience" over a recipe whose Tip is "Katen Kyokotsu"). Half a button
  position is a whole one: a map that writes only `ubpy`=2 means (0,2).
* A REAL newline in a tooltip is a line break (`wc3ToHtml`). The editor's text box writes `\r\n`
  for every Enter and a map's recipes are laid out with them, with no `|n` anywhere.
* A PERSON is called by their own name, and a computer the lobby seated in a slot the map types
  "user" by the lobby's label (`slotLabel`, `SlotConfig.mapController`). BvO names its twelve
  player seats "Computer [1]"…"Computer [12]".

**…and it is where three costs that grow with a custom map were found** (docs/perf-logging.md's
report, on the developer's own replay; 22–37 fps → 113–141 fps headless over the same stretch):

* `Runtime.regsFor` — the event registrations in BUCKETS. BvO makes 8,085 of them and runs ~200
  timers, forty on a 0.02–0.05 s period; every expiry scanned the whole list and every unit event
  copied it first. 12% of all CPU → 4%.
* A creep that cannot get nearer its post than a body's width has ARRIVED (`CREEP_POST_TAKEN`).
  `CreateNUnitsAtLoc` heaps a dozen creeps on one point, so their posts are a body apart, and the
  ones crowded out re-ran a failed floor search every tick for GuardReturnTime, gave up, and began
  again: ~60 failed searches a second.
* Two per-frame LAYOUT reads: the floating-text pass's `clientWidth` (a forced reflow after the
  HUD's writes — 6% of CPU on a map that floats a number over every blow) and `anyModalOpen`'s
  selector-list `querySelector` (115 µs a call on a 5,700-node page; live collections now).

### Protected archives — what the MPQ reader tolerates

A protector damages the ARCHIVE as well as the script, in ways Storm (the game's reader) shrugs off.
The reader is mdx-m3-viewer's, patched (`dist/cjs/parsers/mpq/{archive,hashtable,blocktable,file}.js`
in `patches/mdx-m3-viewer@5.12.0.patch`), and `tools/tests/mpq-protection-test.cjs` builds each trick by
hand and asserts every real file still reads back — the unpatched reader fails 7 of its first 9 cases:

- **Tables that run past EOF** (or claim 2^28 entries): read for the whole entries the file holds,
  padded to the stated size with EMPTY slots / blocks that do not exist, so the hash mask is the
  archive's own; a claim over 2^20 is cut to what the file holds.
- **Same-name decoys**: a lookup walks EVERY entry with the name in probe order and takes the first
  whose block exists (`FILE_EXISTS`, data inside the file), preferring the locale-neutral one — the
  old reader stopped at the first name match and called the file missing.
- **"MoonLight" positions**: a file's position wraps in 32 bits like the tables' do, so data may sit
  before the header (`block.offset` itself is untouched — `FILE_OFFSET_ADJUSTED_KEY` keys off it).
- **A `(listfile)` that does not decode** is no list, not a fatal error.
- **Junk-filled empty slots** (Bleach vs One Piece fills all 173 with `0xEEEEEEEE` so a probe never
  ends early) were always fine: the lookup scans the whole table.
- The header is read through a `DataView`, so a buffer that is a view at an odd offset works.
- **A name with a leading backslash** is not a protector's trick but reads like one: an MPQ has no
  folders, a file is found by the hash of its WHOLE name, so `\Naruto.mdx` and `Naruto.mdx` are two
  entries. Angel Arena Allstars imports 66 files that way (its `UnitUI.slk` `file` is `\Naruto`), and
  `MpqDataSource` used to strip the backslash and find none of them — heroes with no body, effects
  and kill-streak sounds that never played. It asks for the name as written first (`nameOf`,
  `src/vfs/mpq.ts`) and for the stripped form only when the archive has no such entry (case 10).

Not handled: **bzip2**-compressed files (Storm decodes them; the reader throws — no protector in the
corpus uses it), and a file whose sector table is itself corrupt (that file throws; the archive and
every other file are unaffected). After this patch changes, the dev server must be restarted with
`node_modules/.vite` deleted, like any viewer-patch change.

### The natives of 1.31, Reforged and 3.0 — declared, and answered three ways

A map built for a later client calls natives a 1.30.4 `common.j` has never declared. Measured
against jassdoc's annotated `common.j` (github.com/lep/jassdoc, through patch 3.0 — the database
wc3jass.com serves), **331** natives had no answer here, and all of them have one now. The last
two were `BlzSetSpecialEffectTimeScale` / `BlzSetSpecialEffectTime`, held back because jassdoc's
prose calls 100.0 normal speed; Blizzard.j's own `SetUnitTimeScalePercent` (`percent * 0.01`) and
every map that calls them say 1.0, and `src/render/specialFxClock.ts` sets out the evidence.

- **Declared** by `src/compat/preludeLater.ts` — the second half of the prelude, OUR file under
  the prelude's own rule: it names the API (318 natives, 16 handle types, 318 constants of the
  enum types and events those natives take) and carries no Blizzard code. An `oskeytype` is the
  Windows virtual-key code and an event id is what `GetTriggerEventId` compares, so those keep
  the later game's numbers; nothing else has to.
- **Answered** by `src/jass/natives/later.ts`, and the frame API's share by `src/compat/frames.ts`.
  `tools/tests/jass-later-natives-test.cjs` asserts every native the prelude declares is implemented.

Each registration states which of three things it is:

| kind | what it means | examples |
| --- | --- | --- |
| BEHAVIOUR | the engine has the thing | `BlzQueue…OrderById` (starts at once, the old order after it — not the shift-queue), `BlzGetUnitAbilityCooldownPercent` and its setters, `BlzUnitHeal`, `BlzPauseUnitEx` (counted), `BlzTriggerRegisterPlayerKeyEvent`, `BlzSendSyncData`, `BlzGetNumDoodads` / `BlzGetDoodadX…`, the 28 `BlzCreate…Destructable…` creators, `BlzIsTerrainPathableEx`, `BlzBitAnd/Or/Xor`, `MathRound`, the pixel ↔ frame conversions, `BlzFrameSetParent` / `GetChild` / `AddText` |
| STORED | a setting nothing here consumes; the getter answers the setter | HUD scale, camera type and label, the two new handicaps, hero glow, the frame properties the drawing does not read yet (`FrameObj.extra`) |
| ABSENT | a SYSTEM this engine does not have | Reforged HD skins (a unit's "skin" is its type), facial animation, HD water and the fog styles, and the 3.0 equipment / bag / loadout inventory — nothing is ever equipped, every equip is refused, the "extended" inventory is the six slots |

Things that are easy to get wrong:

- **The keyboard is a script INPUT.** `Interpreter.firePlayerKey` is tapped like a dialog click, so
  a replay carries it (`key` in game/replay.ts). The host listens only while a key event is
  registered. The meta set must match EXACTLY — a trigger on plain A does not fire for Shift+A.
  A LAN client's keys do not reach the host's interpreter yet.
- **A queued order is "after", never "instead".** The engine's own orders queue; an ABILITY's
  order has no queued form and is REFUSED when the unit is busy rather than issued in place of
  the order it was meant to follow.
- **`BlzIsTerrainPathableEx` reads the way its name does**; the classic `IsTerrainPathable`
  answers the opposite.
- **Sync data goes nowhere, on purpose.** The interpreter runs once, on the authority, so
  `BlzSendSyncData` is delivered to the sender's own registered triggers.

Still not behaviour: minimap icons and command-button effects are real HANDLES that draw nothing;
the command-button click events and item-stacking events are registered and never raised; ability
level-ARRAY fields answer their typed default. Every object-field constant of Reforged 3.0.1's
`common.j` is DECLARED (issue #443): an ability's and an item's carry the later game's own
metadata id, so an ability field reads and writes whatever column of the 1.30.4 AbilityMetaData
that id names (707 of them; the other 134 name abilities a later patch added, and read their
default), six item fields go through the classic item natives, and the unit and weapon fields
answer where the sim keeps a value (`src/compat/blzFields.ts` lists which);
`BlzGetMouseFocusUnit` and `BlzGetLocale` have no host and answer null / "enUS". Not declared at
all: `RACE_PREF_FORSAKEN` (docs/patches.md) and `ITEM_TYPE_EQUIPMENT`, whose index is 1.30.4's
own `ITEM_TYPE_UNKNOWN`.

### A SIMPLESTATUSBAR's fill

Every bar a map draws for itself (health, mana, Kobold Kingdom's candle wax, Risk Europe's "Fight
Bonus") is a `SIMPLESTATUSBAR`: a `BarTexture` shown from the left as far as `BlzFrameSetValue`
says, between 0 and 100 unless `BlzFrameSetMinMaxValue` names other ends, and swapped by
`BlzFrameSetTexture` (hiveworkshop 316254). The picture is CUT at the value, not squeezed, over
the file's BACKGROUND layer and under everything else (`fillBar`, `ui/scriptFrameTree.ts`). A
value is patched in place like a text (`FrameModel.valueRevision`), never a rebuild: a map writes
its bars several times a second. We used to draw the background alone.

### Gaias Retaliation — a HUD built out of the game's own console

Gaias Retaliation ORPG (`GaiasORPG_v1_3A`) does not draw a HUD beside the console: it takes the
console APART. One function hides everything (`BlzHideOriginFrames(true)`, then
`ConsoleTopBar`, `ConsoleBottomBar` and `ConsoleUIBackdrop` by name), brings pieces back one by
one, and puts each where it wants it — twelve `CommandButton_<i>` in ONE row at 0.77 scale, the
six `InventoryButton_<i>` as a 2 × 3 block, the minimap in the bottom-left corner, the Quests /
Menu / Allies / Log buttons in a column of round buttons of its own — and it READS the console
too: its health bar is the portrait's "657 / 657" parsed every 0.04 s.

`src/compat/stockFrames.ts` is the dictionary between those 1.32 frame names and the widgets
our console is made of, and `GameHud.applyStockLayout` places the widgets. The rules:

- **Shown is read off outcomes.** A stock piece is on screen when every frame in its chain is
  visible AND, if `BlzHideOriginFrames` is in force, one of them was shown or re-parented
  AFTER it. That is what makes a map that only hides (Test of Balance) still lose everything.
- **A piece hung on one of the MAP's frames goes and comes with it.** Kobold Kingdom hides the
  console, finds the minimap by its name (`MiniMapFrame`, the same frame as
  `ORIGIN_FRAME_MINIMAP`) and parents it to its own skill bar. It then pins two pictures and its
  objective counter to it: a frame pinned to the minimap stands on ours, and one given a LEVEL
  above 0 is drawn over it.
- **Only what the script pinned is placed.** An absolute point pins edges; a piece with a
  corner and a scale is our own cell × that scale from the corner. The script's pitch for the
  command row, 0.0305, is our cell (0.0396) × 0.77 — which is the check that the sizes agree.
- **An anchor on one of the map's own frames** is solved off where that frame was drawn
  (`ScriptFrameOverlay.rectOf`), so the console is laid out again for 400 ms after the frame
  model changes. A text piece pinned by two such anchors is `worn`: the map draws that text
  itself and ours is not drawn twice.
- **The portrait is not drawn once it is moved.** The engine renders it UNDER every frame and
  a custom HUD tucks it behind a panel; our console stacks above the map's frames.
- **The HUD root stays up.** Chat, game messages and the error line live in it and are no part
  of the console; before this, `BlzHideOriginFrames` took them too.
- **The system buttons** follow the map's own `UpperButtonBarFrame` (its TOC redefines the
  file): size and pitch from that FDF, the corner from the script's anchor on the first button,
  the faces from the textures it paints by name (`SystemColumn`).
- **A leaderboard with no backdrop is not drawn** — the "full-screen parent" idiom.

Two engine bugs the map found, neither about stock frames:

- **A frame setter in an extra `GetLocalPlayer` pass reached this screen.** The interpreter
  re-runs a local-player block once per other viewer with world writes refused
  (`Runtime.presentationOnly`); the frame model is this machine's screen, so there a setter writes
  that player's own copy, where the host keeps one for them, and nothing otherwise
  ([multiplayer.md](multiplayer.md), "The map's screen"). Without it a HUD built once per player and shown inside
  `if Player(i) == GetLocalPlayer()` drew all six copies on top of each other.
- **A SIMPLEBUTTON's inline `Texture` / `String` blocks were never drawn** — only the four
  named face templates were. A custom button whose art the script sets on that child had none.

Picking a hero found four more:

- **A shop need not be a building.** The class picker is a row of Neutral Passive HEROES, each
  with `Sellunits` naming its own hero; the Brave Soul buys one. The command card only offered
  a foreign shop's wares when the shop was a building, and `train` asked for a building's
  queue. A shop that is a unit now shows its shelf, and its sale — which takes no time anyway
  (`SHOP_HIRE_TIME` = 0) — is handed over at once from where the seller stands
  (`SimWorld.enqueueTrain`).
- **`BlzFrameSetLevel` decides what draws on top**, not the order frames were made in. The
  health bar's fill (level 1) is made after its text (level 3) and covered "657 / 657"; a
  level is now the frame's CSS `z-index`.
- **`BlzFrameSetTextAlignment` reached nothing.** It is read for each value's own axis (TOP /
  MIDDLE / BOTTOM vertical, LEFT / CENTER / RIGHT horizontal), because the common idiom passes
  `TEXT_JUSTIFY_CENTER, TEXT_JUSTIFY_MIDDLE` the "wrong" way round and draws centred text.
- **A TEXT made by type draws at 0.010**, measured off the recording (`DEFAULT_TEXT_HEIGHT`);
  at the 0.013 we had assumed, the threat meter's title wrapped and was clipped.

And the map grants every player control of its "Allied Forces" computer, which put our
engine-drawn Team Resources board on screen; it is drawn in the multiboard frame, so the map's
`MultiboardAllowDisplayBJ(false)` now hides it too.

And the load itself: the map has 71 110 doodads over 989 imported models, and each doodad
fetched and parsed its model again because bytes handed to the viewer are not cached by path.
Every string load now goes through the scene's caching solver (`viewer.load` wrapper in
`mapViewer.ts`), the doodad click search and the walkable-deck lookup are spatial hashes, and
the script-frame overlay keeps its decoded art across rebuilds.

A texture the install does not have (the map names Reforged's `_hd.w3mod:textures\…`) is drawn
flat GREY — `greyMissingTexture` re-uploads the viewer's stand-in texture, which was white.

### W3Champions' Legion TD — a Lua map behind a decoy header

Legion TD 11.4c (Team OZE, from the W3Champions map pack) is a 1.32 Lua map whose script is
Luraph-obfuscated, behind a protector. Everything it needed was a general gap, and each fix
names it where it lives:

- **A decoy MPQ header.** The archive carries a fake header at 512 and the real one at 1024;
  the viewer's `searchHeader` took the first. It now takes the first whose hash and block
  tables lie inside the file (the `isarchive.js` hunk; `tools/tests/mpq-protection-test.cjs` case 11).
- **JASS array globals from Lua.** `bj_FORCE_PLAYER[i]` is a table to Lua — a proxy whose
  `__index`/`__newindex` read and write the live `JassArray` (`compat/lua/host.ts`).
- **`Player(i)` out of range is null** (28 client slots, `CLIENT_PLAYER_SLOTS`): the script loops
  `Player(i)` until it gets nothing back.
- **The game's own FrameDef templates.** `BlzCreateFrame("ScriptDialogButton", …)` names a
  template from `UI\FrameDef\FrameDef.toc`, which the game loads at startup; a map's frames now
  find them there, and the files behind each template mount with the map's screen
  (`compat/frames.ts` `gameTemplates`, `FdfLibrary.loadSync`/`filesBehind`).
- **Its loading screen** is a map model (`war3mapImported\LoadingScreen.mdx`) over a
  1672×941 DXT5 `.dds`. Three things kept it black: the loading scene had no DDS handler; S3TC
  refuses a level-0 image whose sides are not whole 4×4 blocks (INVALID_OPERATION, WebGL 1
  and 2 alike — the `dds/texture.js` hunk decodes such an image on the CPU instead); and the
  model states min = max = 0, so the viewer's sphere test culled it (the loading scene never
  culls). Its plane spans x −0.1333…0.9333 — art for the wide 16:9 UI — and is drawn
  unstretched about the box's centre, as that client shows it; the stock screens keep
  stretching.
- **A builder that gathers nothing.** The builder `u00T` is an Acolyte with a 91-entry
  "Structures Built" list and no harvest row; a unit with a `Builds` list is a worker
  (`BUILDER_ONLY`, data/races.ts), so it gets its Build button.
- **A weapon's Targets Allowed that names no kind restricts no kind.** Every wave creep is
  `ua1g=enemies,vulnerable` and every fighter `ua1g=enemies`; read as a kind allow-list they
  hit nothing, and every wave stood at its spawn (`weaponVs`, `WEAPON_KIND_WORDS`;
  `tools/tests/sim-attack-order-test.cjs`).
- **`IsNoVictoryCheat`/`IsNoDefeatCheat`** answer the game's `itvexesme`/`strengthandhonor`.

**The W3C lock is left alone.** At 8.68 s the script reads
`\Legion_TD_TeamOZE\Player 1\W3C\DataW3C.txt` through `Preloader`, syncs it, and defeats every
player whose file does not carry the token ("This Game Version is for W3C ONLY") unless
`IsNoDefeatCheat()`. That file is written by the W3Champions client (`launch_preload_write`)
from its server, so forging it would be getting round the author's platform lock — a player
who owns the map plays it on W3Champions, and testing here uses `strengthandhonor` (the dev
drawer's **No Defeat**). The dev boot `?dev&edition=tft&map=Legion&close=1,2,3,4,5,6,7`
gives the script one seat to sync; open, client-less seats leave its sync loops waiting.

Not yet settled: wave 1 in its `-pracmix` mode is 100 Crabs into one lane. The count is
decided inside the obfuscated Lua, and nothing published says what the real game spawns.

### W3Champions' Direct Strike — a frame UI that re-applies itself

`5335_Direct Strike 6.5.13f.w3x` (w3i v39, no listfile) is a JASS map whose whole front end
is script frames: the mode vote (Classic / Draft / Mixed), the race picker, the Menu, Ability
A.I. and Move Army buttons. Eight things stood between it and a played wave:

- **A texture named under the wrong extension.** Its loading-screen model names `FullScreen.tga`
  and the archive holds `FullScreen.dds`. A 1.32+ client finds an image under any of its three
  extensions, so both the asset solver and the loading scene try the twins
  (`imageTwins`, render/assetSolver.ts). The viewer reads the format off the bytes.
- **A text button's text is its label's.** `BlzFrameSetText(button, "Menu")` lands on the
  child its `ButtonText` names (`ScriptDialogButtonText`), which is where the letters are drawn.
  Every button was an empty box until it did (`textNames`, ui/scriptFrameTree.ts).
- **A tooltip whose owner is hidden is never up.** The map parks eight option tips on the game
  UI and hides their buttons until its options panel opens. Drawn regardless, they stacked into
  one unreadable line.
- **A setter that changes nothing is not a rebuild.** The map re-applies the same frame state
  about 450 times a game second. Every `BlzFrameSet*` bumped the revision, so the panel was
  remounted without end, and a click landed on a button the newest tree did not know. A setter
  bumps only when the frame's state moved (`stateOf`, compat/frames.ts). An anchor is replaced
  IN PLACE, because re-pushing a point reordered the list and read as a change.
- **A template's point on a frame that does not exist is never set.** Its camera sliders are
  `BlzCreateFrameByType("SLIDER", …, "QuestMainListScrollBar", 0)`, sized and given one point,
  and the template pins its TOPRIGHT to `QuestMainContainer` (QuestDialog.fdf). The solver reads
  an unknown name as the parent, so an invisible slider covered most of the screen and swallowed
  every click on the world. The script tree drops such points (`dropDanglingPoints`).
- **A doodad's scale is along the map's axes.** The build area is outlined with
  `City_LowWall_ShortEndCap` flattened to 0.01 and stretched 18.5× or 28×, turned a quarter-turn,
  with caps on the four corners. Its lengths only fit the rectangle if the stretch runs along
  WORLD X/Y after the rotation. mdx-m3-viewer scales in the model's own axes, which drew the
  outline as a white cross through the build area (render/doodadScale.ts has the arithmetic).

- **Its own skin names twins too.** The map's war3mapSkin.txt sends `EscMenuButtonBackground`,
  the console tiles and the upper buttons to `UI\HUD_Override\*.blp`, and the map ships the
  `.dds`. The UI's image loader takes the twins as well (`imageBytes`, render/assetSolver.ts), or
  every script button was a gold frame around nothing.
- **Script frames draw over the console.** They are the FRAME group and the console is SIMPLE
  frames, which the game draws underneath. The console strip had covered the lower half of Move
  Army Front / Back (style.css `.script-frames`).

A button's face is the install's own art and is not fully opaque: `human-options-menu-background`
and `quest-normal-background` both carry alpha 191. Over the world a Legion TD panel is meant to
show a little of what is behind it.

Open question: the map gives every seat 0–5 a base and a builder (a random race for the seats
nobody picked for) although `GetPlayerSlotState` correctly answers EMPTY for them. Whether the
real game does the same in a short lobby is not yet checked. Dev boot:
`?dev&edition=tft&map=5335_Direct&close=1,2,3,4,5,6,7`, then Classic → a race; the first wave
leaves when the countdown in the food box reaches 0. Missing art is Reforged-only and expected.

### W3Champions' Castle Fight — Reforged-layout tables, bzip2, and a builder that hides at birth

`5329_Castle_Fight_DE_beta10.12_w3p.w3x` is a Wurst-compiled Lua map, run through the W3P
protector: its strings are encrypted, its object data is written out as the game's own tables
in REFORGED's layout, and its archive uses a compression the stock reader did not have. Six
things stood between it and a played round (draft → build → spawn → the lane fight):

- **bzip2 sectors.** Storm's mask bit 0x10. The viewer patch adds a decoder written from the
  format (`parsers/mpq/bzip2.js`) and undoes it FIRST, since Storm applies it last. Before it,
  the map's tables did not open at all. `tools/tests/map-reforged-tables-test.cjs` checks it against
  the `bzip2` tool's own output, three-block streams and bzip2-over-deflate included.
- **Reforged's profile layout** (`src/data/reforgedProfiles.ts`). The art moved out of the SLKs
  into `*Skin.txt` (`UnitUI.slk` has no `file` column at all, so every unit was skipped as
  model-less), a skin field may be written per FLAVOUR (`walk:sd`/`walk:hd` — `:sd` is the plain
  field here and the rest are dropped), and in w3x2Lni's convention the `Name`/`Tip`/`Ubertip`/
  `Hotkey` fields sit in the Func rows, with no Strings files. `backfillStrings` fills a Strings
  row from them and a Strings value always wins, so the install reads exactly what it did.
- **common.ai's price natives in a map script.** `GetUnitGoldCost`, `GetUnitWoodCost` and
  `GetUnitBuildTime` are answered for a map too (natives/world.ts). Left nil, the round's set-up
  stopped on "attempt to call a nil value".
- **A created unit enters its regions INSIDE `CreateUnit`.** The round start creates the
  Ultimate Builder and hides it on the very next line, and the builder's drafted buildings are
  handed out by its enter-region trigger. Pumped at the end of the tick, the builder was already
  hidden, and a hidden unit crosses nothing: it came up with an empty build menu. The script's
  `CreateUnit` now records the crossing, and runs the registration's filter (the map's indexer),
  before it returns (`Interpreter.enterRegionsNow`; the trigger's actions follow once the creating
  thread lets go, docs/triggers.md), and the
  engine's OWN newborns (a building the computer founds, a trained unit) enter their regions at
  the TOP of the script pump, ahead of their order and construct events
  (`Interpreter.enterNewUnits`). The map's unit indexer is built on that event, and its order
  handler printed "error - E40" for a building it met unindexed. The region pump records both,
  so neither fires twice (`tools/tests/jass-region-pump-test.cjs`).
- **The map's own font.** Its war3mapSkin.txt names `MasterFont=universal.ttf` (13 MB, 47 060
  glyphs) and its tooltips write their stat icons (attack, build time, life, armour) as Private
  Use characters U+E000…U+E008 that only that font has. It goes into the stack right BEHIND Friz
  Quadrata (`setMapFont`, ui/gameFont.ts): the text keeps the classic face and the map's answers
  what Friz cannot. Chromium's sanitiser refused the file over glyph 47050, whose point flags set
  the reserved bit 0x80. Windows ignores that bit, and the copy every font takes clears it
  (ui/unhintFont.ts, `tools/tests/font-unhint-test.cjs`).
- **The lane is unbuildable on purpose.** The map's own pathing (`war3map.wpm`) marks the cobbled
  lane 0x08, so a placement ghost goes red there and green on the grass strips beside it. That
  is the map, not a bug.

* **It lays its UI out by the size of its texts.** Every table row is as tall as
  `BlzFrameGetHeight` of the texts in it, and a run of labels is centred by their
  `BlzFrameGetWidth`. Both answered 0, so rows and labels sat on one another. A TEXT now answers
  what its words take (`sizeOf` in `compat/frames.ts`, measured by `ui/fdf/render.ts`
  `measureUiText` in the face we draw), and a dimension a script sets to 0 stays automatic instead
  of clipping the text away.
* **Its scoreboard hangs on the game's own multiboard**: a one-column board with nothing in its
  cells, `MultiboardTitleBackdrop` and `MultiboardBackdrop` sized to the table, and the table's
  frames on `MultiboardListContainer`. Those three are real places now: the script's sizes reach
  `ui/multiboard.ts`, and the frames are pinned to where the board is drawn and come and go with it.
* **`SubString(name, 0, -1)` is the whole name.** The script cuts a battle tag at `#`, and for a
  name without one the search answers -1. An end before the start runs to the end of the string
  (jassdoc's measured `SubString("abcdef", 2, 0) == "cdef"`); we answered "", so every name was
  blank.

Dev boot: `?dev&edition=tft&map=5329_Castle`, then OK → Ladder Modes → I'm ready → six draft picks.

### W3Champions' Survival Chaos — people above seat 11, a screen per player, and a start-up in a condition

Two maps: `5076_SurvivalChaos4.33w3c.w3x` (obfuscated JASS) and `5473_SurvivalChaosReborn_v1.59c.w3x`
(a Wurst map). Four players' bases send waves at one another; the computers that own the waves sit
in seats of their own. Both are played from the first vote to the fall of a base.

- **A protector can hide which editor saved the map.** 4.33's w3i says v25 and no build, yet its
  people sit in seats 10, 12, 13 and 15, which only the 24-player table has: read on the 12-player
  one, three of the four bases were the neutrals'. Where the w3i states no build, `mapFormat.ts`
  reads the script: a frame native means a later client (`LATER_CLIENT`), and a `SetPlayerController`
  for a seat of 12–23 (`scriptSeats`) means the wide table (`widePlayers`).
- **Every player has a scoreboard of their own.** All four were up at once and the last one drawn was
  read as ours. What draws on this machine's one screen ignores another seat's pass of a
  `GetLocalPlayer` block (`natives/ownScreen.ts`).
- **A script orders a building to UPGRADE by the unit's id.** `IssueTrainOrderByIdBJ(foundation, …)`
  gives the random bonus to whoever picked none. It went out as "train", which a Foundation does not
  (`Authority.objectOrder`).
- **Reborn runs its whole start-up inside a condition** (Wurst's `TriggerEvaluate`), and that start-up
  reads `GetLocalPlayer`. The per-seat passes ran it once per player and the game went on in the last
  player's copy: the mode vote never showed, and the race panel on screen was player 3's, so no click
  on it counted. A condition that stores in the map's own globals is work, and runs once; and what a
  pass for another seat writes to a variable is put back when it ends (docs/multiplayer.md 7b).
- **Its panels stand ON the console.** The portrait's empty socket was painted black over them; it
  draws nothing now (the console's backing is black already). The map's frames stay UNDER the sockets:
  Gaias Retaliation's HUD art lies beneath its minimap and command buttons, and moving the layer up
  hid them. A text taller than its box spills over it instead of being cut through the
  letters; that is our choice, no source says what the client does.
- **A JPEG mip one byte short.** `RogFoot.blp` and `Frost2.blp` state a mip size that cuts the end
  marker in half; the viewer patch appends one.

Dev boot: `?dev&edition=tft&map=5076_Surv&player=10`, `?dev&edition=tft&map=5473_Surv`.

### W3Champions' Mini Dota — a hero picker out of libraries

`5438_Mini_Dota_Reforged` is five against five on one lane with the army computers on seats 5 and
11. A captain of each side bans, everybody picks, and the Castle or the Black Citadel falling ends
it. Its script is readable GUI and vJass, and the picker is Tasyen's HeroSelector, HeroInfo and
TeamViewer, libraries many maps share. What they asked for:

* **A frame by type that nobody sized or placed has no area.** HeroSelector keeps an "indicator"
  button above its whole box and only gives it a place when a hero is picked. Our layout fills the
  parent with an unplaced frame, so the button took every click and no hero could be chosen
  (`scriptFrameTree.ts` writes width and height 0).
* **`BlzFrameSetText` on a TEXTAREA** sets its lines. It looked for a label, and the hero's
  description box stayed empty.
* **A SPRITE frame can be the game's own autocast sparkle.** The picked hero is marked with
  `UI-ModalButtonOn`, the banned one with the map's recoloured copy of it. `modalRampOf` reads the
  colours out of the model's four emitters and `ModalButtonFx` draws it, the same drawing the
  command card uses. No other sprite model is drawn yet.
* **`BlzGetAbility…Tooltip` takes "Unit/Item/Ability/Tech Codes"** (jassdoc) and its `<ID,Field>`
  references come back filled in. The hero's own text is asked for by unit id.
* **`GetObjectName` of an id nothing has is `""`.** HeroSelector asks exactly that before it offers
  a hero. The map's 25th is the Forsaken Paladin, which does not exist here
  ([patches.md](patches.md)); answered with the raw id, he went into the random roll and the player
  who drew him had no hero.
* **A lookup inside a `GetLocalPlayer` block is not refused** ([multiplayer.md](multiplayer.md),
  item 7b).

* **A weapon slot the base table leaves out.** Its towers are declared armed by the MAP's own unit
  edits (Targets Allowed on a type with none). `declareSlots` (objectData.ts) arms the slot whichever
  edit states it, in whatever order; read off the base row alone, no tower ever fired.
* **"All players" holds nobody who is not there.** The 45 s picking phase ends in
  `ForForce(GetPlayersAll(), …)`, which forces a hero on everyone without one and asks only whether
  the player is one of the ten hero seats. Our `ForceEnumPlayers` walked every slot `config()`
  declared, empty chairs included, so a 3v3 got four more heroes standing in the bases
  (`enumSlots`, `src/jass/natives/forces.ts`).

Computer+ plays it, every copy ([mini-dota-ai.md](mini-dota-ai.md)). The older ones asked for more:

* **A zero-byte archive entry is an empty file**, not a missing one (`vfs/mpq.ts`), and an emptied
  `*Func.txt` answers with the strings its `*Strings.txt` twin carries (`vfs/mapTables.ts`).
* **`realHP`, `realM` and `realdef` are a spreadsheet's answer, not a source.** An optimiser drops
  them, and a 0.49 hero was born with 90 hit points and no mana. `loadUnitRegistry` works a hero's
  life, mana and armour out of the base columns and his attributes; the install's own derived columns
  agree on every hero it ships.
* **A dead unit still has a side.** `IsUnitAlly(GetTriggerUnit(), p)` in a death trigger asks about a
  unit the sim has already let go; answered "no", both sides' revive triggers refused and nobody came
  back. The handle's own player answers (`isUnitAlly`, jassHooks.ts), as its type does for `IsUnitRace`.

### W3Champions' melee maps — a library in front of the game

Every ladder map (1v1, 2v2, 4v4, FFA, ATR and the RoC set) is the plain map with one w3ts library
compiled into its Lua: `-commands` lists what it adds — a clock, a worker count over each mine, a
"!" over a denied unit, its own minimap icons, a creep's possible drops on the command card, zoom,
the `-draw` and `-gg` votes. Nearly all of them have the w3i melee flag CLEAR, so they come in
through `startCustom`, and Computer+ plays them as an altered melee map (docs/computer-plus.md).

- **Everybody on one spot in the middle of the map** was the library calling `os.clock()` in front
  of the map's own `config()`. There was no `os`, `config()` died on its first line, no start
  location was ever defined, and each base was built at 0,0. `os` (`compat/lua/osLib.ts`, v0.4.29)
  is the cure. `Runtime.applyLobby` is the net under the next one: a seat whose `config()` gave it no
  start takes the one in the map's own files (`LobbySlot.start`), and the console says so.
- **Its settings are Lua inside a preload file.** w3ts' `File` closes the `Preload` call and writes
  `//! beginusercode … //! endusercode`, which the game runs as Lua on a Lua map. Read as JASS it
  did not parse, so no setting outlived a match (`compat/lua/preloadLua.ts`, run in an environment
  of its own because the file assigns `Preload`).
- **A worker sent to a mine or a tree is an ORDER** (`smart`, aimed at it), and so is Return
  Resources; none was announced to triggers (`Authority.notePlayerOrder`). The mine is the unit a
  script knows it by (`mineAsUnit`). The worker count hears nothing else.
- **A text tag takes a new ALPHA only while it is suspended.** The worker count asks for 100 %
  transparency on a running one, and is read.
- **`print` is a line on every player's screen**, as each client runs the script; the draw vote has
  no other line. Text printed during `main()` waits for the loading screen to lift, or its twelve
  seconds are spent behind it.
- **The loot preview is pinned to the command card**: one icon per `CommandButton_n`, so those
  stand in the frame tree where the console draws them (`Hud.consoleButton`), and what is pinned to
  them is drawn over the console. Its tooltips are hidden by the script that registers them: a
  tooltip's visibility is the engine's.
- **Minimap icons** (`CreateMinimapIcon…`) are small models at a point or on a unit, each with the
  darkest fog it still shows under. (The FFA maps also carry a shrinking ring drawn out of them,
  which nothing in the current versions starts.)
- **`IsUnitVisible` of a unit that has just died** is asked of the spot it fell on
  (`natives/predicates.ts`): it has left the sim by the time its death event is heard, and "no such
  unit" hid the "!" over a denied unit from the player watching.
- **The RoC maps' siege engines** name `catapultold.mdl`, `ballistaold.mdl` and `warwagonold.mdl`,
  a later build's names for the Reign of Chaos models this install has as `Catapult.mdx` and so on
  (`RENAMED_MODEL`, `vfs/derivedArt.ts`).
- The FFA and 4v4 maps' `Lua error: … attempt to index a nil value (upvalue 'owner')` is the
  map's own: its "unit denied" trigger looks up the killer of a unit that nobody killed.

The mines also carry OUR crew label (`worldOverlays.ts`), so a mine here shows both counts;
`-workercount` turns the map's off.

### W3Champions' Risk Europe — a map that draws its own minimap

`Risk_Europe_4.09-rc_1v1_w3c.w3x` (w3i v33, Lua out of TypeScript). Europe in 233 cities: both
players are dealt 22, train at them, walk a soldier onto a city's circle to take it, are paid for
whole countries once a 60-second turn, and win at 140 cities, best of three. A seat nobody sits in
is nobody: with one player it says "Victory by default!" at once, so it needs two.

- **`rawget(_G, name)` must see the engine's names** (`installRawget`, `compat/lua/host.ts`). In the
  game natives and blizzard.j are raw entries of `_G`; ours come out of a metatable, which `rawget`
  skips by definition. Total Initialization, the usual start-up library, finds `MarkGameStarted`
  that way, read "no such function" as "already started" and threw its own API away, so nothing of
  the map ran. It then puts a wrapper over it, so blizzard.j's own call has to reach the wrapper
  and the wrapper's call the original (`callFunction(…, engineOnly)`).
- **`getmetatable(_G)` must answer nil** (`installMetatableDoors`, `compat/lua/host.ts`). The same
  fact seen from the other side: the game's `_G` has no metatable and ours is one. Legion TD 11.5
  (Team OZE, a Luraph blob with the whole game init inside) keeps an integrity guard that
  snapshots `getmetatable(_G)` and every global function it expects, checks them again four
  seconds in, and on a mismatch syncs a kill switch whose handler calls `EndGame` for every
  player — the map "crashed" at its mode picker with no error anywhere. The bridge's metatable
  is hidden, and one the MAP sets on `_G` is kept beside it and asked after the engine's names,
  so a guard that traps late globals through `__newindex` behaves as it does in the game. Found
  by dumping the blob's own VM registers (`lua_getstack`/`lua_getlocal`) at the `BlzSendSyncData`
  that carried the switch: the guard's table was sitting in a local with its field names intact.
- **A fog with no length is a wall at its distance.** `SetTerrainFogEx(0, 100000, 100000, …)` puts
  the fog out of sight; divided by zero, it blacked out the world (`render/fog.ts`).
- **The minimap is the map's.** Every unit type has `Hide Minimap Display` (`hideOnMinimap`, set on
  no stock unit, honoured by `minimapView.ts` and carried to a LAN client), and the script moves up
  to two thousand bare BACKDROPs over the minimap five times a second. Those are not frames of the
  tree but MARKS, painted on one canvas (`FrameModel.marks`, `ui/minimapMarks.ts`); the first thing
  that makes one more than a picture (a child, an anchor, a tooltip, an event) makes it a frame again.
- **`ConsoleUIBackdrop`'s width is the HUD scale**: 0.8 at 100 %, whatever the window's shape. The
  script divides it by 0.8 to find the minimap. We answered the window's width.
- **The resource bar is a clock.** The lumber's text is blanked and the upkeep line, moved beside
  its new icon, counts the seconds; the supply is the turn; the three hints are switched off through
  `BlzFrameGetChild(ResourceBarFrame, 1…3)` (`resourceReadouts`, `compat/stockFrames.ts`). A number
  the script wrote stands until the engine's own value changes.
- **Anchors on the game's UI** (`ORIGIN_FRAME_GAME_UI`, or `"ConsoleUI"` inside the map's own .fdf)
  are anchors on the 4:3 box; thrown away, the eight option buttons sat in one corner. A `String`
  with no size, anchor or justification is written in the middle of its bar.
- **An event names its unit's owner AS IT IS NOW.** The script gives a unit away and then orders it;
  the order's event was written with the old owner and put that back on the handle when it was
  heard, so a captured spawner kept working for nobody (`unitForSim`, the `getUnitOwner` hook).
- **A hold's buttons are orders and spells.** Load is 852046 aimed at the passenger, a click on a
  passenger's slot 852047, Unload All 852048 at its point, each followed (Load, Unload All) by the
  SPELL events under the button's own rawcode (`readyHoldCast`, sim/world.ts). Ships here may load and
  unload only on a port's pebble, and the script says so by stopping the ship from those events, so
  they are raised one step before anybody moves. Its ships carry two Unload buttons over one base
  code, and a pair used to be cast as a spell instead of unloading.
- **The quest log's requirement box can be shrunk** (`questItemsBox`): its quests are pages of text
  with no requirements, and the description hangs under that box.
- **`smart` at a friendly hold boards it**, as the right-click does. Auto-Load is nothing but that
  order, once a second, to everybody near.
- A player's army is spread over the empty seats (soldiers owned by players 2, 3, 4…, full shared
  control), which the box select and group orders already took as one's own.

Not answered: `UNIT_BF_USE_EXTENDED_LINE_OF_SIGHT` (no such thing in 1.30.4); the `BoxedText`
template its ranked-statistics button names, which the map's own files never define; and its edits
of the Allies and Escape windows (a list of commands over the first, no Save and no Exit Program in
the second), which stay the game's own here.

### W3Champions' Warhammer: Eternal Strife — sixteen races, picked by typing

`(2)WHEternalStrife_2026-11-14_{AL,LR,NIS,ST,TH}.w3x` (w3i v39, JASS, 92,000 lines, the same object
data in all five): melee on five ladder maps with sixteen Warhammer races beside the stock four.
The map stops the game at 0.01 s, lists the races, and goes on when every person has typed one
(`emp`, `skv`, … or `no` for an original race); computers get a stock race.

- **Chat works in a stopped match** (docs/pause.md). Without it the map cannot be started.
- **`war3mapMisc.txt` has sections beside `[Misc]`**: `[TWN2] DependencyOr=hkee,ostr,…,h017`, with
  `[TWN1]`, `[TWN3]`, `[TALT]` and `[HERO]`, are the editor's "Dependency Equivalents", the map's
  replacement for the rows of the same name in `Units\ItemFunc.txt` (`MapMisc.equivalents`,
  `applyMapEquivalents`). Unread, no custom hall was a town hall or a tier, no custom altar an altar.
- **`Requirescount` 0 takes a hero's tiers away** (`applyTechMods`): its vampire lords are a Blood
  Mage and a Death Knight with "Tiers Used" 0, rationed by the script. The count used only to grow
  the ladder, so the second vampire asked for a human Keep.
- **A dead unit keeps its class.** The match ends on `IsUnitType(GetDyingUnit(),
  UNIT_TYPE_TOWNHALL)`, and a destroyed hall has left the sim before its death trigger runs:
  `deadTypeIs` (jassHooks.ts) now answers giant, sapper, townhall, ancient and tauren off the
  type's own row, for `IsUnitType` and `IsUnitIdType` alike. Nobody could win before. (The map
  arms that trigger 180 s in, so an earlier kill decides nothing — that is its own rule.)
- **Upgrades have a skin file too**: the names and icons of all 953 are in `war3mapSkin.w3q`, and
  an upgrade's hotkey may be a `TRIGSTR_` like any other.
- **An icon may be a `.tga` in the archive.** Every path is read as `.blp` on the way in, so the
  last names asked for are the `.dds` and the `.tga` twins (`iconFileCandidates`).

## A 3.0 editor's map (w3i v39, war3map.doo v13)

Measured on **Test of Balance v1.30-4p.w3x** (editor build 3.0.1) against v1.24 of the same map
(w3i v33, doo v8), field for field — the two files hold the same doodads and the same players, so
every difference is the format's. No public note covers either layout yet; what the new fields
MEAN is unknown, and they are read past and kept as read.

* **`war3map.w3i` v39** — 69 more bytes of header and one int per player: an int after the
  loading-screen number; 24 bytes (an int, three floats, two ints) between the global weather and
  the sound environment; ten ints after the three camera distances; and an int after each player's
  race. With all of them the file is consumed to its last byte. Gated at `version > 38`: nothing
  between 33 and 39 has been seen, and a guess there would misread a file that reads today.
* **`war3map.doo` v13** — each doodad record is 20 bytes longer: an int before the flags, an int
  after the item sets, twelve bytes after the editor id. The twelve bytes' third int is a COUNT of
  36-byte entries that follow the record: 0 in every Test of Balance record, but W3Champions'
  **Fading Autumn v1.3.3b** (the same 3.0.1 editor) gives 52 of its 4686 doodads one entry each —
  a colour, three floats (20, 5, 1000) and three ints, which reads like a light. Read without the
  count, the first such record shifted every later one and the file ran off its end; read with it,
  the walk lands on the terrain-doodad section to the byte.
* **`war3mapUnits.doo` v13** — Fading Autumn has one (Test of Balance has none): each placed unit
  grows by the doodad's two pieces, an int before the flags and the same twelve-byte tail with its
  count, after the creation number — 131 bytes where v8 is 115, all 102 records walked to the
  file's last byte. None carries an entry, so for units the count is read as the doodads' is rather
  than proven. Both readers are the viewer patch's (`doo/doodad.js`, `unitsdoo/unit.js`), gated at
  `version > 8`.
* **A map that is not a multiple of 16 tiles across** (84×84 here). The viewer's culling `Grid`
  divided the map's width by its 2048-unit cell and kept the fraction, so its cells were filed under
  fractional keys and the first frame threw on a hole in the array. It rounds up now.
* Test of Balance has **no `war3mapUnits.doo`** — its one building is made by the script.
* Two script functions: `UnitAlive` (common.ai's native, declared by the map itself — it answered
  the typed default, false) and `UnitHealBJ` (a 3.0 Blizzard.j function, answered as ours in
  `src/jass/natives/later.ts`).

## Traps

* **After editing the viewer patch, restart the dev server AND delete `node_modules/.vite`**, or
  Vite serves the pre-patch bundle and the change does nothing. See
  [`docs/lighting.md`](lighting.md) for the hour that costs.
* **`pnpm patch-commit` regenerates the WHOLE patch from the edit directory, so a stale edit
  directory silently deletes hunks.** `node_modules/.pnpm_patches/mdx-m3-viewer@5.12.0` may
  already exist from an earlier session and be older than the patch file in git — committing
  from it dropped the three Video-options hunks (`blp/texture.js`, `mdx/particleemitter2.js`,
  `mdx/handler.js`) without a word. Delete the directory, run `pnpm install`, then `pnpm patch`
  to get one built from the CURRENT patch, and check afterwards: copy `node_modules/mdx-m3-viewer/dist/cjs`
  aside, reinstall with the previous patch, and `diff -rq` the two trees — the only files that
  may differ are the ones you meant to change.
* **A later-format map plays against 1.30.4 DATA.** Reading the file is not running the patch.
  The install gate stays exactly as it is, and Step 0's missing-base-id line is what keeps that
  mismatch visible instead of mysterious.
* **The w3e flags must come out identical.** A v12 branch that quietly renumbers `water` or
  `boundary` is a pathing and fog change on every Reforged-era map, and nothing will throw.
* **Do not let the layer leak.** The moment a gameplay file asks about a map's editor version,
  this stops being a compatibility layer and becomes a fork of the engine.
* **The compat prelude is a TEMPLATE LITERAL, so a backtick in it ends the string.** JASS has
  no backticks, but a comment wanting to quote an identifier does — and the failure is a
  TypeScript syntax error a hundred lines away from the one that caused it.
* **fengari reads `process` at module scope, twice, before its own browser guard** — in
  `luaconf.js` and `liolib.js` — so merely importing it in a browser throws "process is not
  defined". Patched rather than shimmed: defining a global `process` would flip `lbaselib`,
  `lauxlib` and `loadlib` onto their NODE paths (each tests `typeof process === "undefined"` to
  choose) and they would then reach for `process.stdout`.

## Sources

* The three maps themselves, read with the repo's own parsers — ground truth, per the prime
  directive, and every number above came out of them.
* [HiveWE](https://github.com/stijnherfst/HiveWE) `src/base/terrain.ixx` (w3e v12 corner layout,
  confirming a reading derived from the bytes) and `src/base/map_info.ixx` (w3i v28/v31/v32/v33
  field names). Cross-check only — see [`REFERENCES.md`](REFERENCES.md) on not building on it blindly.
* mdx-m3-viewer's own `parsers/w3x/*` and `viewer/handlers/w3x/map.js`, which is where the
  `buildVersion`/`reforged` conflation and the tolerant-read precedent both live.
* The install's own `Scripts\common.j` and `Scripts\blizzard.j` — read at run time like every
  other asset, never shipped. They are what told us 1.30.4 already declares 97 `Blz*` natives
  and the whole hashtable family, and they are what a Lua map's BJ calls resolve into.
* [fengari](https://github.com/fengari-lua/fengari) — Lua 5.3 in JavaScript, the version 1.31
  shipped. Two `process` reads patched for the browser; nothing else touched.
