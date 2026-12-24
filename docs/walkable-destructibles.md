# Walkable destructibles: bridges, ramps and second storeys

Read this before touching [`src/render/walkableHeight.ts`](../src/render/walkableHeight.ts),
`RtsController.groundOrDeck` in [`src/game/rts.ts`](../src/game/rts.ts), or the `walkable` field
on `MapDestructible`.

## The column

`Units\DestructableData.slk` has a **`walkable`** column, and it is 1 on **106 of the 247**
stock types: every bridge (`LT00`–`LT11` wood, `YT00`–`YT31` rock and stone, `DTsb`–`DTs3` the
demon force bridge, `YSdb`/`YSdc` the ruined city one), the stone ramps `LTr1`–`LTr8`, the
Dalaran thrones, and the invisible platforms a mapmaker builds an upper storey out of. Nothing
else in that table means anything remotely like it — every other column is about what the thing
is made of, how much life it has, or how it dies.

## It is a HEIGHT flag, not a pathing one

Where a unit may walk was already settled before `walkable` was read. Each of these types
carries a `pathTex` — `PathTextures\CityBridgeLarge45.tga` and friends — which is stamped onto
the pathing grid exactly like a tree's or a gate's, and it is what makes the water under a
bridge crossable in the first place. What `walkable` adds is that **the deck, not the terrain,
is the floor**.

That matters precisely because a bridge spans a gap: the terrain under it is far below. On
Human01 (The Defense of Strahnbrad) the single `LT05` at `(1216, -960, -114)` sits over a
streambed at **-165**, with its two banks at about **+73**. Read the floor as the terrain and
every unit crossing is drawn down in the water, under the planks it is supposed to be on — which
is exactly what OpenWar3 did until this landed.

## How the height is found: a ray, straight down

The reference casts a ray down the world's Z axis at the destructible's own geometry and takes
the nearest surface it meets. Warsmash's shape is worth quoting because it also settles the two
edge cases:

```java
ray.set(x, y, 4096, 0, 0, -8192);                 // QuadtreeIntersectorFindsWalkableRenderHeight
if (instance.intersectRayWithCollision(ray, out, true, true)) z = max(z, out.z);
…
final float unitZ = Math.max(getWalkableRenderHeight(unitX, unitY),
                             terrain.getGroundHeight(unitX, unitY));
```

* **Two decks over one point** → the highest wins, which is what makes a stack of invisible
  platforms a second storey rather than an argument.
* **The GROUND is always in the max** → a unit that steps off the end of a bridge is back on the
  grass in the same step, with nothing to say about where the deck stopped, and a map with no
  walkables costs nothing at all.

We do the same ray, with one difference of bookkeeping: the triangles are transformed into world
space **once, at map load**, rather than every query against a live instance. A destructible does
not move, so its deck is a fixed piece of geometry; only who is standing on it changes. They go
into a coarse bucket grid (128 world units) so a query touches a handful of triangles instead of
the model's several hundred.

**The geometry is parsed straight out of the archives, not taken off the viewer's doodad
instance** — because the viewer does not keep it. `setupGeosets` uploads each geoset into a GL
buffer and the runtime `Geoset` holds byte offsets into that buffer, not vertices. So
`MapViewerScene.walkableMesh` reads the `.mdx` through the VFS with the `mdlx` parser, once per
distinct model.

## The .doo's `z` is absolute

A doodad record's third coordinate is a WORLD height, not an offset above the terrain: the
viewer's own `Doodad` moves the instance to `doodad.location` verbatim and adds nothing under it.
The Strahnbrad bridge's `-114` is what makes the numbers work out — the model's deck runs from
**195** at the ends up to **274** at the crown of its arch, so placed at -114 it lands on the
banks at **+81** (the ground there is +73) and rises to **+160** over the water.

Those four numbers are what `tools/tests/render-walkable-height-test.cjs` asserts against the real
install, because they are the ones that go wrong if the transform is wrong: forget the record's
z, or turn the model the other way, and one of them moves by hundreds of units.

## Where it is applied

`RtsController.groundOrDeck(x, y)` is the one answer, and everything that stands on the floor
asks it: the drawn body (`this.loc[2]` in the per-frame unit sync), `standZ` (and through it the
selection rings, the flash rings and the screen projection a drag box uses), the move-order
arrow, a selected ground item's ring and a rally flag.

**And the CLICK RAY.** `RtsController.groundHit` marches the ray from the camera against
`groundOrDeck`, not against the terrain — the deck is what the player is looking at, so it has
to be what the player is clicking on. Marched against the terrain alone the ray sails straight
through the planks and lands in the water some way past them: on Strahnbrad's bridge a
right-click on the middle of the span came out **381 world units** away, and near the far end up
to **600**. That is both halves of "bridges don't work properly" at once — the click that does
not land where you clicked, and the crossing that then never happens, because the destination it
did land on is a spot in the river that no unit can stand on. With the deck in the march the
same three clicks land 0–2 units from the point aimed at.

The only clicks that still miss are the ones the ARCH hides: a bridge is a curve, and from a
shallow camera angle the crown genuinely occludes the far slope behind it. That is what the
reference does too — you cannot click a piece of bridge you cannot see.

**A ring drawn on a deck is drawn FLAT.** A selection circle is an ubersplat, and an ubersplat
conforms to the terrain corner by corner (`render/uberSplatOverlay.ts`), which over a bridge
puts it in the river hundreds of units below the unit it belongs to. `RingInfo.deck` carries the
deck height when the unit is standing on one, and `SplatOptions.floor` then emits a single quad
at that height instead of tessellating the ground. There are no terrain corners on a deck to
follow and a deck is flat enough not to need any.

Two things deliberately do NOT ask it:

* **a building's seat**, which samples the tallest terrain its footprint spans (issue #15) —
  nothing in the game founds a structure on a bridge;
* **the pathing grid**, which never asks the model anything. This is the same division as
  `collisionSize` against the model's `COLLISIONSHAPE` nodes (see
  [`selection.md`](./selection.md)): one system is 2D and about where you may go, the other is
  3D and about where you are drawn.

## A bridge is NOT high ground — and the fog pass has to say so too

Nothing in the sim treats a deck as elevation. `VisionSet.initBlockers` installs the
**cliff-level** sampler (`makeCliffLevelSampler`), never `groundOrDeck`, so line of sight never
asks whether there is a bridge over a point. Measured across Strahnbrad's span: cliff level **0**
from bank to bank while the deck stands at **+161**. A unit beside a bridge can see onto it, and
always could.

**Nor is it LOW ground, which is the half that was missing.** Strahnbrad's river is level with
its banks, so the terrain's own cliff level happened to be right from end to end. Most rivers
are not: Prologue02's `LT05` at `(5440, -4224)` joins two banks on cliff layer **5** over water
cut down to layer **4**, and read off the terrain alone a unit crossing dropped a level the
moment it left the bank — blind to the bank it was walking toward (you cannot see up a cliff)
and out of reach of a melee unit standing on it (`SimWorld.meleeApart`). So the field that is
installed is `WalkableSurfaces.levelAt`: the terrain's cliff level, RAISED where a deck is the
floor to the level of the ground that deck LANDS on (the commonest level among the points
where the deck is within 40 units of the terrain; a platform touching nothing is whole levels
above what is under its middle). A deck is level with what it joins — never above it, never
below. Measured after: 640 from bank to bank across that span, 512 in the water either side.

It still *looked* like high ground, and the reason was one line in the renderer. `fogWidgets`
lights each prop from `bestStateAt(origin, radius)`, and `radius` was non-zero for TREES only
(`treeFogRadius`, issue #43 — "light a prop from the BRIGHTEST cell of its footprint, not the
one cell holding its origin"). A tree is one cell wide, so that was the whole of it. **A bridge
is not**: `LT05` is over a thousand world units end to end and its origin sits mid-span, out
over the river — the cell a player on either bank sees last and loses first. So the whole span
flipped between explored-grey (×0.5) and full brightness on the state of that one cell in the
water: walk up to the bridge and it went dark, step onto it and it lit up, which reads exactly
like a deck you cannot see onto until you are standing on it.

`MapViewerScene.propFogRadius` is the same fix as the trees', extended to every prop: the
half-extent of the doodad's own **pathing texture**, which is the one statement of how big a
doodad is that the data makes. `CityBridgeLarge45.tga` is 32×32 cells, so the bridge's body
reaches **512** from its origin; a tree's `4x4Default.tga` gives **64**, so nothing about trees
moves. Trees keep `treeFogRadius` (theirs doubles as their line-of-sight blocker) and the prop
table is the fallback under it.

It does not make everything bright: a prop whose whole body is remembered-but-unseen still
draws at ×0.5. `tools/tests/render-walkable-height-test.cjs` pins both halves — the bridge texture's
own extent, and that `bestStateAt` at that radius turns one dark cell into a lit prop while a
wholly dark body stays dark.

## A bridge that LOOKS too high is the camera's, not the bridge's

The credits maps' bridges (`LT05`/`LT06` on Reign of Chaos, `YT41`/`YT42` on The Frozen Throne)
were reported as standing too high above the banks they join. They do not, and this was settled
against the real 1.30.4 client rather than argued. Every one of them carries `.doo` flag `0x4`
(the editor's fixed Z, carried by the bridges and by a handful of torches, rocks and water props a
designer placed by hand), so its `z` is meant literally — and it is what the viewer already uses.

The ruler: a frame of the real TFT credits (Wine, 1600×900, "Game Design" card), seven points
whose world positions the map states — the four big towers' apexes of `YT41` (the model's
`CityBridgeLarge45` tops at 447, so 162 + 447 = **609**), the campfire, the snowman and the near
torch, the last three standing on terrain — and a pinhole camera solved for all six of its
parameters. It fits to **5.0 px RMS** with the bridge at the record's own z. Shift the four tower
points by −50 / −100 / +50 and the best fit degrades to 7.6 / 17.1 / 12.3 px. The bridge in the
real game is where ours is, to well inside 50 units.

What differs is the view of it. The same solve, with the principal point at the middle of the
area between the letterbox bars and the lens spanning that area's height, returns the credits
script's own camera almost exactly — rotation **93.3** (the script says 93.3), a 12.0° tilt (AOA
349.1 = 10.9°) and a 26.6° lens (`fovFromWc3(61)` = 27.1°): **in a cinematic the real client
projects into the letterbox, not the whole screen.** Its focus also sits ~120–150 above ours
(~480 against our ground + ZOFFSET = 355). Ours centres the camera on the full stage, so in a
cinematic the view looks flatter and closer than the client's, and a bridge seen from that low
shows its piers under the deck — which reads as "too high".

## What WC3 does not do

You cannot walk *under* a bridge. The engine treats the deck as ground and rejects a fly height
below zero, which is why every "two levels" tutorial for the World Editor is really a recipe of
pathing blockers and invisible platforms rather than a second pathing layer. Nothing here tries
to be cleverer than that.

## A deck that moves: Volcano's cone

`Volc`, the destructible a Firelord's Volcano stands on (`[ANvc] UnitID1`), is `walkable` too, and its
deck RISES: Volcano.mdx's cone hangs on one bone (`Tube01`) that climbs 223 over the Birth clip and
drops under the ground in the Death. `WalkableSurfaces.addMoving` casts against the mesh at rest and
adds the bone's height now, read off the model's own clip (`liftAt`), so whoever stands there —
a building too — is carried up with it and set down again. It is a slope and never high ground:
`levelAt`, the field vision reads, does not ask the moving decks at all.

A cone CUT OFF while it rises sinks from the height it had reached. The Death clip opens on a cone
already standing (`Tube01` at 78), so played from its first frame a cone still under the ground
popped out of it and dropped. `fadeOutFx` joins the clip where its lift matches (`frameAtLift`).
Test of Balance showed it on every Volcano: the hero's own and a hidden helper's open on one spot in
one step, and the hero's is stopped a tenth of a second later. Joining the clip there is our choice;
what the real client draws for a cone cut that early was not checked.

## A deck a SCRIPT moves: Brown Elevator's lifts

The other way a deck moves is the map's own script playing a clip on it. `DTrx` (the
`ElevatorPuzzle.mdx` "elevator") is `walkable`, and Brown Elevator lays its whole arena out of 256
of them at rest and works them with `SetDestructableAnimation`: "death third" raises a cell to the
top and holds it there, "birth" drops it back down the shaft. The model's one bone (`goodWall01`)
climbs on Bezier keys — 0 in Stand, 128 in Stand Second, 255.9 in Stand Third — and every geoset
rides it, so the deck is the mesh at rest plus that bone's height in the CLIP THE SCRIPT LAST SET,
at the time it set it (`MapDestructible.clip`, `deckLift`, scaled by the cell's own 1.1). The time
is the SIM's clock, never the drawn instance's frame: `GetLocationZ` reads the deck, so every peer
and a replay must agree on it. Read off the static mesh instead, a raised cell's deck stayed 23
units up while the cell was drawn ~305 up, and every hero stood INSIDE the lift with only its
health bar showing. A saved game writes the clip down with its time (`SavedScene.destClips`).

What stands on the floor is not only units. A script's point effect (`AddSpecialEffect`), a buff's
or spell's ground art, a dropped item, a corpse and a floating text tag all ask `floorAt` too: the
map places them at a point and never sets a Z, and on a raised lift the terrain under them is the
bottom of the shaft — its death puffs, dust clouds and explosions were drawn ~280 units under the
fight. The camera's focus, a building's seat and a gold mine still ask the terrain alone.
