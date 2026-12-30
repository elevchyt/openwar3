# The undead economy

The night elf plays a different economic game from the other three races ([`night-elf.md`](./night-elf.md)).
The **undead** play a different game again, and the two are not the same difference: the night
elf's is about *where the worker is* (inside a tree, inside a mine), while the undead's is about
*where the worker isn't*. An Acolyte never walks a load anywhere, never stays to finish a
building, and never stands where its gold is dug. Almost none of it is a tuning value — each
piece is a rule, and each rule is stated by a column.

This is that list, so the next person does not have to rediscover which column says what.

Implementation: `tickBlight` / `blightPaintOf` / `reassertBlight` / `footprintBlighted` /
`mineCrewOf` / `hauntedMine` / `ringStation` / `mineRingStations` / `freeRingSlot` /
`tickRingHarvest` / `tickMineCrews` / `hauntTarget` / `hauntMine` / `issueGoldWork` /
`stepOffFootprint` / `unsummonBuilding` / `summonsBuildings` in
[`src/sim/world.ts`](../src/sim/world.ts), the grid itself in
[`src/sim/blight.ts`](../src/sim/blight.ts), the `Auns` and `Aweb` handlers in
[`src/sim/spells.ts`](../src/sim/spells.ts), the Acolyte's profile in
[`src/data/races.ts`](../src/data/races.ts), `requirePlace` in
[`src/data/units.ts`](../src/data/units.ts), `syncBlight` / `groundSuitsBuilding` /
`snapPlacement` / `collectMineCircles` / `playSummonGesture` and the haunt branch of
`tickPendingBuild` in [`src/render/mapViewer.ts`](../src/render/mapViewer.ts), the
`SetBlight*` natives in [`src/jass/natives/melee.ts`](../src/jass/natives/melee.ts), and
`standWorkGold` / `playWorkAnimOnce` in
[`src/render/unitAnims.ts`](../src/render/unitAnims.ts) and
[`src/game/rts.ts`](../src/game/rts.ts). Checked by `tools/tests/sim-undead-test.cjs`
and `tools/tests/sim-regen-test.cjs` (`pnpm sim:test`).

## 1. Blight is TERRAIN, and every building in the game has an opinion about it

The finding worth writing down first: blight is not an undead feature with a counter-feature
bolted on. It is **one mechanism with a boolean**, and `Units\UnitAbilities.slk` hands a piece
of it to every structure in the game.

| ability | `Area1` | `DataA` "Expansion Amount" | `Dur1` | `DataB` "Creates Blight" | carried by |
| --- | --- | --- | --- | --- | --- |
| `Abgs` Blight Growth (Small) | 768 | 64 | 0.08 | **1** | Ziggurat, Crypt, Altar, Tomb, Slaughterhouse, Boneyard, Sacrificial Pit, Temple, Haunted Gold Mine… |
| `Abgl` Blight Growth (Large) | 960 | 64 | 0.08 | **1** | the Necropolis chain |
| `Abds` Blight Dispel (Small) | 768 | 64 | 0.08 | **0** | ~50 Human / Orc / Night Elf / neutral buildings |
| `Abdl` Blight Dispel (Large) | 960 | 64 | 0.08 | **0** | each of those races' main halls |

So a Human player expanding onto a dead undead base scrubs the rot off simply by finishing a
Farm there, and *no code has to say so*. Match on the ABILITY ID rather than the base `code` —
all four share `Abli`.

`DataA` and `Dur1` are why the disc does not appear, it **grows**: 64 world units every twelfth
of a second, so a 768 bloom takes 0.96s and a 960 one 1.2s. That is the purple wash players
watch spread out from a new Ziggurat.

**And what is painted stays painted.** Blight is ground, not an aura: knocking the Ziggurat down
leaves the rot exactly where it was. The classic manual's wording is precise about it — blight
"can be dispelled by your enemies **once the building that generated it has been destroyed or
unsummoned**" ([basics](https://classic.battle.net/war3/undead/basics.shtml)) — so while the
source stands there is nothing to dispel, and a LIVE undead building takes its own disc straight
back after a dispel has scrubbed it (`reassertBlight`, driven off the dispel event rather than
polled).

**The lattice is the terrain's own.** `BlightGrid` is one flag per `war3map.w3e` CORNER, 128
units apart, sharing the map's `centerOffset` — the same lattice mdx-m3-viewer's ground shader
blends `corner.blight` over. Anything coarser or finer would have to be resampled to draw and
the seams would show. The sim never sees the w3e (it is handed a `PathingGrid`) and does not
need to: the pathing map is exactly 4× the tile grid, so `corners = pathingCells / 4 + 1` is an
identity, not an estimate.

**Rendering it is a re-texture, not a decal.** The tileset ships its own
`TerrainArt\Blight\<Tileset>_Blight.blp` and the viewer already loads it and already honours a
`corner.blight` flag; what it had no way to do was change one after load. The patch adds
`setBlight` / `flushBlight` (which re-derive a tile's four texture slots and `bufferSubData`
just those bytes) and `syncBlight` is the only caller. Because blight enters the tile's normal
texture stack it blends into the neighbouring grass the way any two tiles do, instead of ending
at a hard circle.

**And it is FOGGED.** Blight is ground, so what a player knows about it is TERRAIN MEMORY — the
state it was in the last time they had eyes on that corner — never a live feed. `syncBlight`
pushed the sim's grid unconditionally, and the result was that an undead opponent's expansion
announced itself the moment the Necropolis finished: a purple disc spreading across ground nobody
had scouted, and shrinking again the instant a Human razed the building. A change to a corner the
local player cannot currently SEE is now parked (`blightPending`) and applied on the pass after
their vision returns; `blightShown` is what the terrain is actually wearing, so a corner that
changed twice out of sight is one push when it is next looked at and one that changed back is
none. The parked list is re-examined on the fog's own 10 Hz cadence rather than per frame.

**It is on the MINIMAP too** (issue #212), and there it is a LAYER rather than part of the
picture. The minimap's terrain is `war3mapMap.blp`, drawn once by the World Editor, so it cannot
show ground that rots during a match — and the real client paints blight OVER it: a mapmaker who
swapped in a minimap image of their own still found every blighted patch drawn on top of it,
whatever they did to the image or the blight texture
([hiveworkshop 318604](https://www.hiveworkshop.com/threads/minimap-question.318604/)).
`GameHud.paintBlight` draws one pixel per TILE (alpha = how many of its four corners are
blighted) and lets the browser's bilinear stretch feather the edge, between the picture and the
fog veil, hidden with the picture by Alt-T. Its source is the TERRAIN's corner flags
(`MapViewerScene.minimapBlight`), not the sim's grid — so it is fogged for free, appears on the
minimap exactly when it appears on the ground, and includes a map's own pre-placed blight. Its
colour is the mean of the very `TerrainArt\Blight\<name>_Blight.blp` the ground wears
(Lordaeron Summer 56,51,38 measured in the page). `UI\MiscData.txt` [FogOfWar]
`FogColorBlightMask=0,63,63,64` is plainly the minimap's own blight entry, but nothing says how
a zero-alpha mask combines with the picture and every reading tried (add, OR, modulate) gives
the same neutral grey on every tileset; it waits for a measurement off the real client.

> **Upstream bug fixed on the way:** `this.blightTextureIndex = this.tilesetTextures.length`
> read the *previous* map's texture list (the current one is still being built in a local), so
> the index pointed at ground tileset 0 and blight would have drawn as dirt.

Two open items, recorded rather than guessed at:

* `Units\MiscData.txt` carries `BuildingUnblightRadius=350`, commented "Radius of building
  blight dispel". It disagrees with `Abds`/`Abdl`'s own 768/960 and nothing says which event it
  belongs to. The per-building row is the more specific data and the one with a mechanism
  attached, so that is what is implemented.
* Not modelled: the `Environment\BlightDoodad` props the real client scatters over it.

**The TREES turn with it, and never turn back.** Every tree type in `DestructableData.slk` has a
blighted canopy beside its own (`<texFile>Blight.blp`). A tree blight has reached wears it for good,
even once the ground is clean again ([hive 306853](https://www.hiveworkshop.com/threads/306853)),
and so does one an undead worker has chopped, on clean ground too, which goes by the worker's race
([hive 318644](https://www.hiveworkshop.com/threads/318644)). `SimTree.blighted` is the fact
(`SimWorld.paintBlight`, `tickHarvest`), so a save keeps it; a client works the blight out from the
buildings it sees and is told of an axe's work once it sees the tree (`WorldSnapshot.blightedTrees`, on the tree's whole
footprint: a tree hides its own middle).
`mapViewer.syncTreeBlight` draws it, and only under the player's eyes: an opponent's stay green until
that very tree is scouted. Only the trees round your own blight, or an ally's, turn unseen.

## 2. `requirePlace` = "blighted" is the whole placement rule

`UnitBalance.slk` has a column called **`requirePlace`** ("Pathing - Placement Requires"), and
in the entire stock table it takes exactly one value: `blighted`, on exactly **eleven** undead
structures —

    uaod  Altar of Darkness      usap  Sacrificial Pit      uzig  Ziggurat
    ubon  Boneyard               usep  Crypt                uzg1  Spirit Tower
    ugrv  Graveyard              uslh  Slaughterhouse       uzg2  Nerubian Tower
    utod  Temple of the Damned   utom  Tomb of Relics

What is *not* in that list is the point: the **Necropolis chain** and the **Haunted Gold Mine**.
Which is precisely the manual's "only the Necropolis and a Haunted Gold Mine can be placed on
normal land". The column IS the rule, so nothing anywhere needs a list of ids, and a custom
map's own blight-bound building works for free.

It is asked of every BUILD SQUARE the footprint covers, not of its centre: a 12×12 Temple of the
Damned is 384 units across and half of it hanging off the edge of the rot is exactly the
placement the real client refuses. The square (64 units — WC3's own placement grid) is also the
resolution the green/red ghost draws at, so what the player sees refused and what is refused are
the same squares.

The refusal has its own sentence and its own voice, and the undead are the only race with a
second one: `[Errors] Offblight` = **"Must summon structures upon Blight."**, spoken over
`UISounds.slk`'s `OffBlightUndead` → `AcolytePlacedOffBlight1.wav`, distinct from the
`CantPlace*` ("Unable to build there.") that all four races share.

Two columns beside it say what the ground may NOT be, and how near water has to lie:
`UnitBalance.preventPlace` ("Placement Prevented By") and `UnitData.requireWaterRadius`. Every
ordinary building prevents `unbuildable`; the five shipyards prevent `unwalkable` and want water
within 384, so they go in the shallows (wpm `0x08`: wadeable, unbuildable) or on the shore, never in
the deep, and never inland ([Errors] `Notonshoreline`). `PathingGrid.placeable` / `waterWithin`,
`tools/tests/sim-placement-test.cjs`.

## 3. An Acolyte summons and walks away

> "Acolytes do not need to maintain buildings under construction. Buildings will continue
> construction on their own (like Protoss) so start a building summoning then move the Acolyte
> to another task." — [basics](https://classic.battle.net/war3/undead/basics.shtml)

So an Acolyte that reaches its site hands the structure its own clock (`BuildingState.selfBuilds`)
and is released on the spot. That flag already existed for the Entangled Gold Mine, which arrives
at it from the other end — nobody *can* be put on that one — and the undead are the case where a
building HAS a worker and then lets it go.

The consequences are the ones players plan around: one Acolyte lays a Ziggurat, a Crypt and an
Altar in the time a Peasant lays one building, and **nothing can interrupt an undead building by
killing its worker**. It is also why the undead have no equivalent of the human speed-build:
there is nobody there to pile on to.

Per-race construction style now reads:

| race | how | who can help |
| --- | --- | --- |
| human | from outside, hammering | any number — *speed build*, at a surcharge |
| orc / night elf | from INSIDE the shell | one, and it is hidden |
| **undead** | **summons, then leaves** | **nobody, and nobody is needed** |

Two things "then leaves" has to mean literally, and both were missing:

* **It steps out from under what it raised.** The Acolyte walks to the SITE — there is no
  footprint to path around while it is walking — and the stamp lands the instant the structure
  rises, so the summoner is left standing inside its own foundation, on cells nothing can walk
  off. Every consequence of that reads as a different bug: it kneels in the middle of the
  model, a repair order aimed at the new building starts from the centre, and the Acolyte
  cannot leave at all. `stepOffFootprint` is the move the Peasant has always made and the one
  `emergeBuilder` makes for a peon coming back out; the Undead branch simply returned before
  reaching it.
* **The summoning gesture is played ONCE, at the raise.** Every other worker STAYS, so its
  work clip can be driven by the ordinary picker off `constructing`; by the time the picker is
  next asked about an Acolyte there is no job left to read. So the kneel is fired where it
  happens (`playSummonGesture` → `playWorkAnimOnce`) and sized to the clip — held while the
  Acolyte stands there, dropped the moment the player walks it off.

### What a summoning LOOKS like is a second model

Every undead structure's "Birth" is 60 s long and HIDES the building for its first five sixths
(Ziggurat: every geoset's `KGAO` is 0 until 49667 of 60000; Altar of Darkness: its one visible
geoset's material alpha is 0 until 53333). What the player watches instead is an ATTACHMENT:
the Birth clip shows a `BirthLink` node that names `SharedModels\UBirth.mdl` — the green glyph,
the bone claws that rise round it, the rune beam and the ribbons, over UBirth's own 60 s "Birth".
The building is scrubbed to construction PROGRESS (`repinConstructionFrames`), so that attached
clip has to be too: the viewer patch's `AttachmentInstance.ow3Sync` slaves an attached model to
the parent's frame whenever it has a clip of the parent clip's NAME, mapped proportionally into
its own interval. Left on its own clock it ran at a fixed rate from whenever it was last shown,
PAUSED while the building was off-screen (an attached instance is only advanced through its
parent), ignored a build time that is not 60 s and a halted build — so anything summoned out of
view came back as a bare glyph at 30 % or 70 % alike.

## 4. The Haunted Gold Mine: a crew, a clock, and no round trip

`Abgm` "Blighted Gold mine" carries the whole arrangement in four columns:

| column | value | meaning |
| --- | --- | --- |
| `DataA1` | 10 | Gold per Interval |
| `DataB1` | 1 | Interval Duration (seconds) |
| `DataC1` | 5 | Max Number of Miners |
| `DataD1` | **200** | Radius of Mining Ring |

Ten gold a second at a full crew is **two gold a second per Acolyte** — which is a Peasant's
10-per-trip round trip exactly, and the reason the race is not simply richer. `Aegm`, the
Entangled Gold Mine's row, says the same two numbers in the same two columns, so one reader
serves both (`mineCrewOf`) and the only difference is where the crew stands. A short crew is
paid in the same waves of 10, slower — the clock runs at the crew's share of `DataC` (one
Acolyte: 10 every five seconds), not a smaller payout every second (docs/night-elf.md).

And *that* is the whole trade. A Wisp is **safe and stuck** — it is cargo inside a building with
800 hit points. An Acolyte is **exposed and free** — it kneels in the open at 200 units, where
anything can reach it, and it can be pulled off to summon something without losing its place in
a queue, because there is no queue.

> "Up to five Acolytes may gather around the Haunted Gold Mine and begin adding gold to your
> reserves, without having to carry it back to the Necropolis."

**The worker's own row says 200 as well.** `Aaha` "Acolyte Harvest" is the emptiest harvest row
in the game — no lumber per interval, no capacity, no gold per trip, no damage to a tree — and
its single number is `Rng1` = **200**, the ring's radius seen from the worker's side. Compare
`Ahar`/`Ahrl` at 116 (an arm's length: the reach to a shaft or a trunk) and `Awha` at 900 (how
far a wisp looks for a tree). Two rows, one distance, one mechanism. `WorkerProfile.minesInRing`
is the flag that names it, and it is the same *kind* of statement as the Wisp's
`deliversInPlace`: what this worker's harvest ability does NOT carry.

**Its model agrees, too.** `Acolyte.mdx` authors exactly eight clips —

    Stand · Stand 2 · Walk · Attack · **Stand Work Gold** · Death · Decay Flesh · Decay Bone

— with no "Stand Gold" and no "Walk Gold" anywhere, because an Acolyte never carries gold and no
pose for carrying it was ever drawn. In their place is one clip for kneeling at a mine and
working it where it stands. It is the only unit in the game with one (`AnimSet.standWorkGold`).

Three practical rules the geometry forces:

* **The ring is pushed OUT along its own ray** where a station would land inside solid ground.
  `Abgm`'s 200 is measured from the mine's centre and a gold mine is a 16×16-cell building.
  Pushed *radially* the ring keeps its shape and its slots stay distinct; a nearest-free-cell
  search collapses two neighbours onto the same doorstep.
* **A slot is claimed at ARRIVAL, and the NEAREST free one wins.** Acolytes arrive as a clump
  from one side — the melee opening literally spawns three of them together — and handing out
  slots in index order sends some of them round the far side of the building, through the two
  who have already sat down. They wedge, and the ring never fills.
* **An Acolyte cannot mine a BARE mine at all.** There is no ring until the mine is haunted:
  `[Errors] Blightminefirst` = "Must haunt gold mine first." The mirror of a Wisp having no pick.

**And the ring is DRAWN.** WC3 paints a rune circle on the ground at every one of the five
stations — `Abilities\Spells\Undead\UndeadMine\UndeadMineCircle.mdx` — which is what makes a
mine with three of the five taken legible at a glance. The model authors exactly
**Birth · Stand · Death** and nothing else, and that is the whole lifecycle stated by the art:
the marks bloom as the haunting finishes, hold while the building stands, and play their Death
when the record goes — mined out, or knocked down by an enemy and left as the bare rock it was.
They ride the persistent-FX pool buff art uses (`collectMineCircles`), so all three acts come
for free.

Two things follow from the marks existing, and neither is cosmetic:

* **The stations are ONE answer, not two that have to agree.** `mineRingStations` is what the
  renderer places the marks from and what `tickRingHarvest` walks the Acolytes to, so a map
  that widens the ring or seats a sixth Acolyte gets the circles to match with no second
  reading of `Abgm`.
* **An Acolyte STEPS ONTO its mark, it does not walk round to it.** The approach is one leg,
  not two: it walks up to the RING (measured against the mark it is heading for, since the
  stations are pushed clear of the building's 16×16-cell footprint and "within `Abgm`'s 200 of
  the centre" is ground nobody can stand on), takes the nearest free mark on arrival, and is
  placed on it. A second walk leg aimed at the station went straight through the building, so
  the pathfinder took it the long way round the mine and past whoever was already kneeling —
  and left where the walk happened to stop, a crew reads as five Acolytes standing *beside*
  five circles. The station is walkable by construction (`ringStation` pushes out along its
  own ray until it is), and this happens once.
* **The marks are TURNED to face the mine.** The circle is not radially symmetric: it is a
  broken ring whose open side — the straight bar the runes hang off — is the side the Acolyte
  kneels on. Unrotated, all five point the same way and four of them read as litter on the
  ground. The model is authored with its bar along **−X**, so the heading that puts the bar
  INTO the mine is the one pointing AWAY from it — a half-turn off the usual "models face +X",
  measured against the real client rather than assumed.

**A ring is not a cargo hold, and the rally path has to know it.** "Go and mine" aimed at a mine
with a building over it (`issueGoldWork` — a right-click on the rock, and a rally flag planted
on it) used to answer with `issueGarrison` whatever the building was. That is right for an
ENTANGLED mine, whose crew climbs inside, and wrong for a HAUNTED one, which has no hold to
enter: the order was refused and the Acolyte fell through to a plain move and stood at the rock
doing nothing. `garrisonCap` is the question, asked in the same terms `mineCrewOf` reads the two
rows in — a hold, or a ring.

**A mine still being summoned is already a job.** An Acolyte sent at a Haunted Gold Mine that is
still rising — a right-click on the building, a Necropolis rallied onto it — keeps its harvest
order, walks up to the ring and waits there, and takes its mark the first tick the building
stands (`hauntedMine(id, true)` → `tickRingHarvest`). It holds no mark while it waits, and it
is not idle: the order is `harvest`. That is the same wait the wisps keep at an Entangled Gold
Mine's door (docs/night-elf.md). An Acolyte left at a mine with no Haunted Gold Mine standing
or rising — the building was knocked down, cancelled or unsummoned — stops, because walking on
into the shaft would be a Peasant's job. Cancelling a rising one hands the mine back
(`cancelBuilding` → `releaseEntangled`). Before that fix the mine stayed claimed by a building
that no longer existed.

**The rock under it is not a click target.** The building stands over the `SimMine` rather than
replacing it, so the mine's broad ground pick used to sit underneath and win every click that
missed the building's flat base slab. `RtsController.minePickAt` sends that point to the
BUILDING instead (select, hover, right-click), which is what `RemoveUnit` on the mine makes true
in the original. The building's hover slab carries the mine's own `Gold: N` line (`coverGold`).
Rally flags and the Gather cursor still resolve to the mine, because the mine is what they work.

**Placement snaps to the mine.** A building carrying `Abgm` is valid exactly where a free gold
mine is and nowhere else, so the ghost jumps from mine to mine rather than sliding over the
ground — and the ordinary footprint test is bypassed, because the mine's own cells are stamped
unbuildable and that is the one site the building belongs on.

**The melee opening already asked for all of this.** `Blizzard.j`'s `MeleeStartingUnitsUndead`
runs `BlightGoldMineForPlayerBJ` (which is `RemoveUnit` on the mine + `CreateBlightedGoldmine`
in its place) and then `SetBlightLoc(whichPlayer, nearMineLoc, 768, true)` — a patch of rot
around the mine, which is what the three Acolytes standing there regenerate on. Both were
no-ops; as no-ops the race began its game off blight, next to a mine it could not use.

`CreateBlightedGoldmine` raises a real `ugol` but hands back the **mine's** handle, deliberately:
our mine is not a unit (see `MINE_ID_BASE`), the gold lives on the mine record and the building
merely stands over it — and the two things Blizzard.j does with the return value
(`SetResourceAmount`, `GetUnitLoc`) are questions about the mine.

## 5. Unsummon: half of it back

`Auns` — DataA "Salvage Cost Ratio" **0.5**, DataB "Accumulation Step" **50**.

> "Converts buildings back into resources, recovering 50% of construction costs. Acolytes
> automatically Unsummon Haunted Gold mines after they are empty."
> — [Acolyte](https://classic.battle.net/war3/undead/units/acolyte.shtml)

It is the mirror of summoning, and it is why an undead player can *re-shape* a base rather than
live with it: a Ziggurat put down in the wrong place is half its gold back, not a total loss.
The building leaves the way a CANCELLED one does — no death, no corpse, no kill credit, and the
renderer plays the race's own cancel explosion over the spot — which is not an approximation: an
unsummoning is a building being un-made by its owner, which is exactly what a cancel models.

Open: the row carries **no duration** (`Dur1` and `Cast1` are both 0), so the building goes at
once here rather than collapsing over a few seconds as the real client shows. What the step of
50 measures is unrecorded — the granularity the salvage trickles in at is the obvious reading,
and a trickle needs the duration the row does not give — so it is applied as the rounding of the
payout.

## 6. The Acolyte has ONE work pose, and the Ghoul has no hammer

Two card-and-clip facts that belong here because both are read straight off the same rows.

**One pose, three jobs.** `Acolyte.mdx` authors no "Stand Work" at all — its only working clip
is **"Stand Work Gold"**, and WC3 plays that same kneel for every one of the three things an
Acolyte does with its hands: mining a Haunted Gold Mine, repairing (`Arst` Restoration), and the
summoning gesture over a building it lays down. So `AnimSet.build` falls through `standWork` →
**`standWorkGold`** → the attack swing, in that order; without the middle rung an Acolyte swung
its blade at everything it mended. Looped for the two jobs that last (mine, repair), once for
the one that does not (summon — see §3).

The mining kneel needed one more thing said. `chopLumber` falls back to the plain attack clip
for a model that authors no "Attack Lumber", which the Acolyte does not — so the renderer's
chop-driven branch had it hacking at the rock on the chop clock and `pickSequence`'s ring branch
was never reached. `ringSlot` is the flag that tells the two harvests apart: a swing at a tree,
or a channel at a mine.

**Gather is a BUTTON, and the data says so four times.** `Ahar` (Peasant/Peon), `Ahrl` (Ghoul),
`Aaha` (Acolyte) and `Awha` (Wisp) each carry the same pair of faces at the same slot —

    Art=ReplaceableTextures\CommandButtons\BTNGatherGold.blp
    Unart=ReplaceableTextures\CommandButtons\BTNReturnGoods.blp
    Buttonpos=3,1        Order=harvest

— and `[Ahrl]`'s entry in `CommonAbilityFunc.txt` is a comment saying it out loud: "Lumber
Harvest uses button art and position from the [Ahar] Harvest ability." The `Un` half is not a
toggle but a STATE: a worker with a load shows Return Goods, because that is what the same
button does next (`isHarvestCode` in `data/races.ts`, `toggleIsOn` → `carryGold || carryLumber`; the order is `returnresources`). A
Wisp and an Acolyte never carry anything, so theirs never turns over — which is what the
original shows too.

That makes the GHOUL's card fall out of the data rather than out of a list of ids:

| | Ghoul | why |
| --- | --- | --- |
| Build Structure | **no** | `[ugho] Builds` is empty — it gathers lumber and nothing else |
| Repair | **no** | its `abilList` is `Acan,Ahrl,Aiun` — no `Arep`/`Arst`/`Aren` anywhere, and `repairRefusal` was already refusing every press |
| Gather / Return | **yes** | `Ahrl`, at the same `Buttonpos=3,1` as everyone else's |
| Cannibalize | once researched | `[Acan] Requires=Ruac` |

The Build button now asks the worker's own `Builds` list (an empty one used to open an empty
page) and the generic Repair fallback is gone: repairing is an ability, and all four stock
workers carry their own row for it.

## 7. Web (`Aweb`) — Ensnare aimed upward

The Crypt Fiend's, and the two abilities are ONE ability in the data: `AbilityMetaData.slk`
declares the `Ens1..Ens3` field group `useSpecific = "Aens,ACen,Aweb,ACwb,AIwb"`, so a Web's
Data columns ARE an Ensnare's, and the numbers agree (both `DataA` 0.6, `DataB` 200). What is
not shared is `targs1`: Ensnare takes `ground,air,enemy,neutral` and Web takes
**`air,enemy,neutral`** — it is the half of Ensnare that only ever points at a flyer.

Which is why it does the one thing Ensnare does not have to: the target is pulled DOWN.
`SimUnit.webbed` is derived from the buff's group the way `ethereal` is derived from Banish's,
and it changes two answers — `targetKeyOf` reports `ground` instead of `air` (melee units can
reach a webbed Gargoyle, which is the whole point of the ability) and `flyHeight` drops to the
floor and back to the type's own `moveheight` when it wears off. The pin itself is Ensnare's
full root: it cannot move, it can still shoot. Duration `Dur1` 12, `HeroDur1` 7.

The BUTTON is the part that needed no code at all, and that was the bug: `[Aweb] Requires=Ruwb`
already gates it through the ordinary tech check and the row already sits on `ucry` from birth
(`[ucry] abilList = Aweb,Aspa,Abur,Aiun`), so the research was landing on an ability
`KNOWN_ABILITIES` had never been told about. Adding the row is what makes the Web upgrade
visible.

## Sacrifice

One rite, two buttons: the Sacrificial Pit's `Asac` ("Target an Acolyte…") and the Acolyte's
`Alam` ("Target a Sacrificial Pit…"), which is handed to the pit's (`SimWorld.issueCast`); a
right-click on your own pit with Acolytes selected is the same `Alam`. The pit cannot walk, so
the ACOLYTE walks in (`TARGET_COMES_TO_CASTER`) and LEAVES THE WORLD — it is not killed and does
not turn into a Shade on the spot. The pit then TRAINS the Shade on its own queue for `[ushd]
bldtm` (15 s), with the Acolyte's food already paid (`SimWorld.sacrificeInto`, BuildJob
`rite`/`offering`): the original's pit, selected after a sacrifice, reads "Training" with the
Shade's icon, a bar and Cancel, and no numbered queue slots (`HudSelection.soleJob`). One at a
time — `Pitalreadysacrificing` holds from the moment the pit sends for an Acolyte until its Shade
is out. CANCEL gives the Acolyte back as hurt as it went in: no file or reference says what the
original does there, and the Acolyte is the whole of what the job cost.

## What is still missing

This milestone is the ECONOMY. The rest of the race is data-driven and largely arrives for free
(the tech tree, the unit roster, the four heroes' spells), but these are known gaps:

* `Arpb` Replenish, the health-and-mana row of the Obsidian Statue's family, which no stock unit
  carries — still `todo` in [`abilities-audit.md`](./abilities-audit.md). Everything else this list
  used to name is done: the Nerubian Tower's Frost Attack (an orb, [`orbs.md`](./orbs.md)), the
  Banshee's three, Raise Dead, the Meat Wagon's corpses, the Graveyard's, Stone Form, the Shade's
  Ghost and the Crypt Fiend's Web and Spider Attack.
* The blight doodads (see §1).

## Destroyer Form is a paid, permanent morph into a flyer

`[Aave]` is the one form toggle that sets every `Eme2` Morphing Flag (`DataB1` = 31 — the bits are
named in `UI\UnitEditorData.txt` [morphFlags]), and two of them are the ability:

* **Requires Payment** — the press charges `ubsp`'s price over `uobs`'s, 100 gold / 50 lumber /
  2 food (`SimWorld.morphPriceOf`), refused with `Nogold`/`Nolumber`/`Nofood` like a trained unit.
  The row writes no Tip of its own: the button's "Morph into Des**t**royer", its T and its Ubertip
  are the `[ubsp]` unit row's.
* **Permanent** — no way back, although `ubsp` still lists `Aave` and the row has an `Unorder`.
  The card draws no button for it.

`Cast1` 1 + `Dur1` 1.1 is the statue LOCKED through ObsidianStatue.mdx's 2-second "Morph" clip (a
form toggle has no wind-up; its cast time is part of the transition), and `DataC1` 1 ("Altitude
Adjustment Duration") is the second it then takes to climb to the Destroyer's `moveHeight` of 240
(`SimWorld.shiftAltitude`). A paid morph arrives with the new type's `mana0` — 0 — and the
Destroyer's mana regeneration is −3/s, so its mana comes from `Advm` Devour Magic (+50 hp / +75
mana per unit devoured, nothing for a FRIENDLY buff — `DataF1` "Ignore Friendly Buffs") and `Aabs`
Absorb Mana (one of your OWN units' mana, as much as the Destroyer has room for — `targs1 = player` → `Targetowned`).

## The Obsidian Statue is the race's only healer

`uobs` carries two autocasts and **they are not the Moon Well's `Ambt`** — that is a battery a
unit walks up to and drinks from, which is why a well stands in a base and a statue walks with the
army. The statue's are a PULSE it sends out around itself, with **no target** — the press is the
cast. `UI\TriggerData.txt` files both orders (`replenishlife`, `replenishmana`) under
`unitordernotarg`, and both Ubertips say "to nearby friendly units":

- **`Arpl` Essence of Blight** — restores life. The important one: without it an undead army has
  to go home between fights, which on a melee map *is* the fight.
- **`Arpm` Spirit Touch** — restores mana.

**On autocast it saves up** (`replenishBill`, OURS): the pulse waits until the pool can pay for every
ally it would be charged for (`Cost1` a head, up to `DataE` = 5). Fired whenever it could afford ONE,
a drained statue spent each 2 mana as it regenerated on whoever was furthest from full, which is
always the Destroyer, and the rest of the army got nothing. A press by hand still pays for as many
as it can.

Both live on every statue and **both draw on the same mana pool**, so a statue with both switched
on does neither job well. That is why an undead player builds two and splits them, and it is what
`ComputerPlusAi.statuePass` does (life to the first — see [`computer-plus.md`](./computer-plus.md)).

It is also why they cannot *both* be switched on in the first place: **a unit has ONE autocast
slot**, and turning one on turns the other off (`SimWorld.toggleAutocast`). The Priest is the
other unit that shows it — Heal or Inner Fire, never both. What the slot limits is the TOGGLE and
never the press, which is the whole of the trick every undead player knows: **hit both hotkeys in
one breath and both go off**. That works because neither press winds up — see the next section.

The tech gates are `[uslh] Requires=unp1,ugrv` (a Slaughterhouse needs a Halls of the Dead and a
Graveyard — tier 2) and `[uobs] Requires=utom`, the **Tomb of Relics**, which is also the race's
shop. `uobs` UnitAbilities is `"Arpl,Arpm,Aave"`; the `Amb2` row in AbilityData, whose base code
*is* `Ambt` and whose comment says "Mana Battery (Obsidian Statue)", is not what the unit carries.

### What a replenish LOOKS like, and the two columns that lie about it

`Units\UndeadAbilityFunc.txt` writes the same shape under `[Arpl]` and `[Arpm]`:

| field | `[Arpl]` Essence of Blight | `[Arpm]` Spirit Touch |
| --- | --- | --- |
| `Casterart` / `Casterattach` | `…\ReplenishHealth\ReplenishHealthCaster.mdl`, **origin** | `…\ReplenishMana\ReplenishManaCaster.mdl`, **origin** |
| `Specialart` / `Specialattach` | `…\ReplenishHealth\ReplenishHealthCasterOverhead.mdl`, **overhead** | `…\ReplenishMana\ReplenishManaCasterOverhead.mdl`, **overhead** |
| `Targetart` | `…\Human\Heal\HealTarget.mdl` | `…\ReplenishMana\SpiritTouchTarget.mdl` |

**`Specialart` here is CASTER art.** On a Flame Strike it is the pillar and on the Moon Well's
`Ambt` it is what the drinker wears, so the field name reads like "the other end of the spell" —
but both of these hang on the statue, one in the plinth and one over its head, and the only thing
the replenished unit ever sees is `Targetart`. Both ride their own attachment BONE (`Origin Ref`,
`OverHead Ref`, which `ObsidianStatue.mdx` authors for each of its two forms), so they inherit the
statue's animation rather than being walked along under it. All four models are a single **Birth**
clip and nothing else — 1.03 s for the two `…Caster`, 1.63 s for the two `…CasterOverhead` — so
one pulse is one play and then they are gone. (Both overheads ship a decoy first sequence called
`nothing`; ask for Birth by name, the same trap `ManaShieldCaster.mdx` sets.)

And the statue **does not gesture**. Neither row carries `Animnames`, so the engine falls through
to a plain "Spell" clip — which `ObsidianStatue.mdx` has not got: its list is Stand / Walk /
**Attack Spell** / Death / Decay per form, and "Attack Spell" is the statue's `weapTp1 = missile`,
`atkType1 = magic` bolt (`UnitWeapons` `uobs`), not a cast pose. It simply stands (`CAST_ANIM_STAND`
in `rts.ts`).

No gesture means no wind-up either, and that is what the two-hotkey trick is evidence of. The
ability's own casting time is nothing (its `Cast` column is the head count below), which leaves
only the CASTER's `castpt`/`castbsw` — 0.5 and 0.51 on `uobs` — and those are the wrong numbers to
charge a press with nothing to wind up, exactly as they are for Call to Arms. So a replenish is
`NO_WINDUP` (`sim/world.ts`): it resolves at ORDER TIME and takes no order slot, so the statue
does not break stride and a second press finds the first already spent. With no target there is
no "out of range" either — every press goes off where the statue stands.

The other lying column is `Cast1 = 6`, and `AbilityMetaData.slk` names it outright: the replenish
family (`Arpb`, `Arpl`, `Arpm`) gives its columns its own labels, and `Cast` there is
`WESTRING_AEVAL_RPB6` = **"Maximum Units Affected"**. Six seconds of wind-up in front of a
`Cool1 = 1` ability is what that reads as if you take it for a casting time. The rest of the
family's labels, from the same rows:

| column | label | `[Arpl]` | `[Arpm]` |
| --- | --- | --- | --- |
| `DataA` | Hit Points Gained | 10 | — |
| `DataB` | Mana Points Gained | — | 3 |
| `DataC` / `DataD` | Minimum Life / Mana Required | 0 | 0 |
| `DataE` | Maximum Units Charged To Caster | 5 | 5 |
| `Cast` | **Maximum Units Affected** | 6 | 6 |

All of which `spells.ts`'s `replenishPulse` spends: one pulse reaches up to **six** nearby
friendlies inside `Area1` = 700 (the Ubertips say "nearby friendly **units**", plural, and the
statue is the unit the sentence is about; the row's `Rng1` = 250 is never read, since a no-target
order has nothing to close on), restoring `DataA` = 10 life or `DataB` = **3** mana, and it is
charged `Cost1` = 2 for each of at most **five** of them — so a full six-ally pulse costs ten mana
and the sixth rides free.

Two things there are OURS, because no column states them. WHO gets the six slots: the worst off
first, which is the same "worst off first" every other friendly autocast in the sim uses. And an
ally already full of whichever bar this is takes no slot at all.

**A pulse with nobody to take a slot is never cast.** A press is refused in the game's own words —
`UnitHPmaxed` "Already at full health." for Essence of Blight, `UnitManaMaxed` "Already at full
mana." for Spirit Touch — rather than paying mana and a cooldown for nothing, and the autocast asks
the same question before it fires (`replenishRefusal` in `spells.ts`, read by both). That is also
what makes Spirit Touch autocast at all: it used to go through the friendly unit-target search,
which ranks allies by LIFE and so never picked the full-health caster with an empty mana pool.

One last clause has a joke in it. `targs1` = `ground,air,friend,self,organic,vuln,invu` lists
`self` — and the statue still cannot mend itself, because `UnitBalance` gives `uobs`
`type = Mechanical` and `organic` refuses it. Nor can it mend the statue standing next to it, nor
a Meat Wagon. `tools/tests/sim-undead-test.cjs` pins all of the above.

## The Graveyard's hidden Create Corpse (`Agyd`)

`Units\UnitAbilities.slk` gives `ugrv` `abilList = Abgs,Agyd,Arlm`, and the middle row is the
one nobody can press: `UndeadAbilityStrings.txt [Agyd]` keeps its `Tip`, `Ubertip` and `Hotkey`
commented out, so it has no button — it runs the moment the building stands. What it does is a
SUPPLY of bodies for the Necromancers' Raise Dead and the Ghouls' Cannibalize on a field that has
not provided any (`tickGraveyards` in `src/sim/world.ts`, pinned by
`tools/tests/sim-graveyard-test.cjs`). Every number is the row's own, with the editor's names for the
columns read out of `UI\WorldEditStrings.txt`:

| column   | value  | editor name                  | what it is                                              |
|----------|--------|------------------------------|---------------------------------------------------------|
| `Cool1`  | 15     |                              | the pulse — one body a pulse, the first a pulse after it stands |
| `DataA`  | 5      | Maximum Number of Corpses    | one to a gravestone                                      |
| `DataB`  | 200    | Radius of Gravestones        | how far out the `SpecialArt` (`GraveMarker.mdl`) goes   |
| `DataC`  | 250    | Radius of Corpses            | how far out the bodies lie                               |
| `UnitID` | `ugho` | Corpse Unit Type             | a Ghoul — which is why they rise as skeletons            |

The rest is the [Warcraft Wiki](https://warcraft.wiki.gg/wiki/Graveyard_(Warcraft_III))'s and the
original's own screen. The building "possesses five **gravestones** which are initially empty", a
body comes until each has one, and the bodies "will not decay while the Graveyard is intact"
(`SimCorpse.grave`, `tickCorpses`): when it falls they start to rot from fresh. The stones stand on a
regular pentagon with one point due north and each body lies on its stone's own bearing, all five
the same way round (`graveSpot`), in the first frame of Decay Flesh and in the neutral black rather
than the owner's colour. A body raised, eaten or carried off in a Meat Wagon frees its stone, which
is what makes it a supply rather than a pile; which stone is filled first is ours. The stones
themselves are set up off the building and not off an effect the sim sends
(`mapViewer.syncGravestones`), so a client that first sees a Graveyard late, a loaded game and a
replay's keyframe all have them. A site still being raised has no clock.

`Agyd` has to be in `KNOWN_ABILITIES`, as every passive does: without the row the unit is given no
ability and nothing here ever runs, which is how it shipped for a while.

A corpse that was never a unit has no death to adopt
a model from, so the renderer bodies it itself (`mapViewer.spawnCorpseBody` →
`RtsController.adoptCorpseBody`), joining the ordinary decay run at its flesh stage.
