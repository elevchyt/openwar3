# Selection: what the cursor hits, and what a drag box may take

Read this before touching `pickAt`, `boxSweep`/`boxPicks`/`selectBox` in
[`src/game/rts.ts`](../src/game/rts.ts), or
[`src/render/modelCollision.ts`](../src/render/modelCollision.ts).

Two rules run this whole area, and both are facts about the original rather than choices:

1. **A click is a RAY against the model's own collision shapes.** Not the mesh, not a capsule
   we invent, not a disc drawn around the unit's feet.
2. **A GROUP is a thing you have command of.** A drag box hands you as many of your own units
   as it covers, and never more than **one** of anybody else's.

---

## 1. Click detection — `COLLISIONSHAPE`, not the mesh

Warcraft III does the hit test against invisible primitive volumes the modeller placed in the
model's own node hierarchy: `COLLISIONSHAPE` nodes, which are spheres, boxes, planes or
cylinders. The engine raycasts from the camera through the cursor and asks which of those the
ray meets. This is why the standard answer to "my custom unit can't be clicked in-game" is
*you forgot the collision shape* — hiveworkshop
[156930](https://www.hiveworkshop.com/threads/collision-shapes-how-to-make-your-model-selectable.156930/).

**This is a different system from the one units bump into each other with.** Pathing and
body-blocking use the flat 2D `collisionSize` radius off `UnitData` against the pathing grid
and ignore the model entirely (hiveworkshop
[309631](https://www.hiveworkshop.com/threads/collision-size.309631/)). Nothing in this
document touches movement, and nothing in [`src/sim/pathing.ts`](../src/sim/pathing.ts) has an
opinion about clicking.

### What the install actually contains

Verified rather than taken on trust, over every model `Units\UnitUI.slk` names
(`tools/` scratch survey; re-run it against `Warcraft III/` if you doubt a number):

| | |
| --- | --- |
| models named by `UnitUI.slk` | 530 |
| carrying collision shapes | **440** |
| carrying none | 89 — almost all buildings |
| shape kinds | 551 spheres, 204 boxes, **0 cylinders**, 0 planes |
| shapes parented to a bone rather than the model root | **1**, in the whole corpus |

A **unit** is typically two overlapping spheres, head and chest:

```
Units\Human\Footman\Footman.mdx     Sphere r=38.1 at (5.3, 0, 63.2)   ← head
                                    Sphere r=38.1 at (3.2, 0, 22.8)   ← chest
Units\NightElf\Wisp\Wisp.mdx        Sphere r=64.2 at (0, -2.8, 65.7)
Units\Human\Knight\Knight.mdx       Box (-65.4,-29.1,0)..(65.4,29.1,81.8)   ← the horse
                                    Sphere r=45.9 at (31.3, -0.2, 96.8)     ← the rider
```

### A BUILDING is clicked by a slab at its base, not by its silhouette

This is the one that surprises. Across the 87 building collision boxes in the install:

| | |
| --- | --- |
| boxes whose base sits at **z = 0** | 85 / 87 |
| box height | min **26** (Town Hall, Ziggurat) · median **113** · max **300** (Temple of Tides) |
| box height as a fraction of the model's own height | median **0.23** |

The Town Hall's model rises to z = 643 and its collision box is **26 units tall**. So a
building is clicked by its footprint, and the tip of a Necropolis spire or a Town Hall steeple
is not a click target. That also reads straight out of the modelling advice above, which says
a shapeless model can still be drag-selected "over its **base**".

### The fallback, for the 89 models that state nothing

Those are nearly all buildings — the Orc Barracks, Great Hall, Spirit Lodge, Voodoo Lounge and
Troll Burrow among them — and they still have to be clickable, so `RtsController.pickVolumes`
falls back on the thing they DO state exactly: their own footprint, as a slab
`BUILDING_SLAB` = **113** units tall. That number is ours; it is the corpus's own median,
standing in for a slab the artist never drew. A shapeless *mobile* unit (the wards, the
Locust, a Skink) keeps the sphere the pick used before any of this, so nothing that was
clickable stops being so.

### Rules that fall out of using a real ray

- **A unit beats a building**, then **nearest hit wins** among each. The ray alone was not enough:
  a building's slab reaches out past its walls, so a Footman standing against a Barracks was
  often entered through the slab first and the click took the Barracks. Where a unit's volume and
  a building's are both under the cursor the unit is picked, whichever the ray met first; the
  nearest building answers only when no unit was hit at all.
- **An ENEMY beats ours and our allies'** for the hover, the right-click and the Attack order
  (`enemiesFirst`, the developer's rule): where bodies of several players overlap, a right-click on
  the heap is the attack, not a walk after the friend drawn in front. It ranks inside unit-before-
  building (`pickTier`), so a friendly unit still beats an enemy building's slab. A LEFT click does
  not ask: it selects, and stays nearest-first, as does a building's rally flag (and the hover
  while one would be set).
- **A hit behind the terrain is dropped** (`tGround`), so a unit over the lip of a cliff is not
  clickable through the cliff. With `PICK_GROUND_SLACK` of give, because a building's slab lies
  *on* the ground it stands on.
- **`PICK_PAD_PX` = 4** grows every volume by four pixels' worth of world. Ours, not the game's:
  a collision sphere is exact and a mouse is not.
- The volumes come off the instance's **node world matrices**, so they follow the model's
  position, facing, scale and (for the one bone-parented shape in the game) its animation.

### Seeing it

The cheat panel's **Show Colliders** draws the real volumes — spheres as three great circles,
boxes as twelve edges — where they actually sit. A Footman wearing his two spheres is the
picture of this whole document.

---

## 2. The drag box

`boxSweep` splits what the rectangle covers three ways, and `boxPicks` decides:

| the box covers | it takes |
| --- | --- |
| your units (and anything else) | **all** your units — a building is never mixed in |
| only your buildings | all of them |
| only other players' / neutral bodies | **exactly one**, nearest the box's centre, a unit before a building |
| nothing | nothing — an empty box KEEPS the group (WC3 has no click-to-deselect) |

The single-foreign rule is why the "your units win" row needs no clause of its own: a box over
your army and an enemy's takes your army, because yours are found first.

Other rules the box keeps:

- **Units beat buildings** inside your own half of it — a box over a Footman and your Town Hall
  takes just the Footman.
- **A selection is units XOR buildings**, the same rule `selectAt` and the control groups keep
  (`ownSelectionByKind`). An additive (Shift) box may only join a selection of its own kind,
  and a foreign body joins **nothing** — there is no group for it to be the second member of.
- **A foreign body passes the same fog gate a click does** — `drawnFromMemory` — so an explored
  but unseen enemy building cannot be boxed any more than it can be clicked. A DESTRUCTIBLE (a
  barrel, a cage, a gate) passes it too: drawn in explored fog, hovered and selected only in
  sight. A right-click or an armed Attack does reach it there (`fogOrderable`), and any order at all, a
  spell's included, reaches a NEUTRAL building on explored ground: a map's Pearl Reef is worked by
  night and from across the map, with no name under the cursor. A player's remembered building
  stays out of reach. It never wears a health bar, and its panel prints no life.
- **A gold mine in explored fog takes ORDERS and nothing else.** Workers right-click it and a rally flag
  goes on it as if it were in sight (`fogBlocksMine`), as footage of the original shows. It has no hover
  (ring, hand or slab), a left click does not select it, and a selected one is let go when the last eyes
  leave it (`mineSeenAt`): each would read out the gold left in it. The 3/5 crew label wants eyes too.
- The live marquee **previews exactly what the release will take**, each ring in its own
  allegiance colour (`ringAllegiance`), so the one enemy a box may take previews red rather
  than pretending to be a unit you command.

Note that the box tests against the unit's screen position and selection circle, NOT against
the collision shapes — that is the original's own split, and it is what "a shapeless model can
still be drag-selected over its base" means.

---

## 3. Sub-groups and Ctrl

A selection splits into SUB-GROUPS — one per unit type, one per hero — and one of them is
focused (Tab / Shift+Tab, or a click on a grid icon). Ctrl bends both halves of that:

- **Ctrl+click a grid icon** keeps that icon's sub-group and drops the rest of the selection
  (`selectGridType`). A plain click only moves the focus; a second plain click drills to one unit.
  A HERO BAR portrait gets the same result from any click, Ctrl or not: a hero is a sub-group of
  one, and the portrait selects that hero alone. Ctrl+right-click on it is an order (a follow or
  a rally) like any other, so it reaches the focused sub-group only.
- **Ctrl held while an order is given** sends it to the focused sub-group ALONE. The game's own
  key list says so — `UI\HelpStrings.txt`: "Ctrl (when held issuing a command) - Send action to
  currently active subgroup only." Every order site in `RtsController` iterates `orderees`
  rather than `selected`; `subgroupOrders` is set from the live key state by a capture listener
  in `attachControls`, so a right-click, a minimap click, a card button and the click that aims
  an armed Move all see it. Iterate `selected` only for what the selection IS (rings, control
  groups, the selection-event diff) — a new order loop over `selected` ignores Ctrl.

---

## Where it lives

| | |
| --- | --- |
| shape extraction + the ray tests | [`src/render/modelCollision.ts`](../src/render/modelCollision.ts) |
| `pickAt` / `pickVolumes` / `boxSweep` / `boxPicks` | [`src/game/rts.ts`](../src/game/rts.ts) |
| the wireframe overlay | `pushColliderVolume` in [`src/render/mapViewer.ts`](../src/render/mapViewer.ts) |
| headless test | `tools/tests/render-model-pick-test.cjs` (`pnpm sim:test`) |

---

## Rally points

A building's rally is a ROUTE of one or more flags (`RallyPoint`, `rallyLegs` in
[`src/sim/world.ts`](../src/sim/world.ts)). A plain click takes the route down and plants one flag;
a SHIFT-click plants one more behind those standing. Every way in goes through
`RtsController.plantRally`: a right-click in the world or on the minimap, the Set Rally Point
button (which shift keeps armed), and a hero's portrait: a right-click on it, or a left-click with the
button armed, with shift as on the map (a selected unit's icon takes the armed click too).

- **The way out is the FIRST flag's.** A unit comes out at the corner of the building nearest it
  (`rallyAim`, `trainSpawnSpot`), then walks to the rest in the order they were planted. With no
  flag, or one on the building itself, it comes out at the default corner and stands there.
- **A flag goes on a THING, not under it**: a unit, a tree, a Gold Mine, or a building, ours and
  anybody's. The reticle below says the same of the real client: Set Rally Point tints over "our
  unit, our building, Gold Mine". The flag stands at a building's own `Overhead Ref`
  (`overheadOf`), whatever part of it was clicked, and what is trained walks up to the nearest side.
- **A worker's route of trees and mines is a list of JOBS.** It chops the first tree until it falls,
  then the next, and digs a mine until it is empty before going on (`leaveNode`). One already gone is
  passed over; what the worker carries goes home first, unless lumber can go on filling at the next
  tree. A flagged tree behind others has a way cut to it first. A Wisp never fells a tree, so it stays
  at its first. After the last flag it is an ordinary worker again: the nearest tree, or idle at a mine. An
  order shift-queued on the way comes before the rest of the route, and a queued Stop, Hold or harvest
  replaces it. Anybody else walks up to a tree or a mine and goes on.
- **A unit on the LAST flag is followed, and that is a state, not an order** (`SimUnit.escortId`).
  The unit fights what comes near it and casts what it has on autocast, on the way there as well as
  beside its leader, and goes back to him afterwards; it lets a chase go on an idle unit's leash. Any
  order given to it ends that. An ORDERED follow is unchanged: it looks for a fight only once it has
  caught up. A unit in the middle of a route is caught up with and then left; one that died leaves its
  last spot.
- The route crosses the wire to its owner's side alone, and `tools/tests/sim-rally-queue-test.cjs`
  walks it.

---

## The armed reticle's colour

The reticle an armed order wears says **whether this order may take what is under it**, and not
which order it is. It rests TEAL `(64,255,255)` and is tinted by allegiance only over a legal
target: green `(0,255,0)` ours or an ally's, yellow `(255,255,0)` neutral, red `(255,0,0)` enemy
(`RtsController.reticleAim`). Measured off the real 1.30.4 client under Wine, on an Undead start:

| Order | Teal | Tinted |
| --- | --- | --- |
| Attack | ground, console, minimap, Gold Mine, the lone unit being ordered | another of ours, our buildings, enemy units and buildings |
| Move | ground, enemy building | our units and buildings, enemy unit, Gold Mine |
| Patrol | ground, any building, Gold Mine | a unit |
| Set Rally Point | ground | our unit, our building, Gold Mine |
| Unsummon | ground, a unit, enemy building | our building |

So an A-click over open ground is teal, not red: it was red in OpenWar3 until this was measured.
A Haunted or Entangled Gold Mine is yellow whoever owns it.
A spell or item uses its own refusal (`castRefusal`, `itemUseError`). Repair, Gather, Load and the
shop's purchaser pick were not measured and tint over anything hovered; Attack Ground, Unload and
the Minimap Signal name only a point and are assumed to stay teal.

What Gather may be AIMED at was measured (1.30.4, 2027-01-01): only a resource that worker works. Ground,
a unit, a building, the minimap and another race's mine are each refused with the worker's own line
("Must target a tree.", "Must haunt gold mine first."), and the command stays armed. The table is
`SimWorld.gatherRefusal` and `tools/tests/sim-gather-target-test.cjs`.

Whose enemy is asked in one place, `RtsController.foeToUs`: of the selected unit when we COMMAND it,
else of the player at the screen. A creep, a critter, a shop or an opponent's unit that is selected is
only being looked at, and asking who ITS enemies are turned the hand green over our own.

The hover HAND (no order armed) reads the same three allegiances. Its tint keeps the art's own
channels and zeroes the rest: `(127,140,212)` reads `(x,0,0)` on an enemy, `(0,y,0)` on a friend
and `(x,y,0)` on a neutral. Everything tinted PULSES, teal never does: a triangle over 500 ms in
eight held steps (30 fps capture), hand gain 1 to 1.9 against the idle hand, reticle gain 0.61 to
1 against the teal one. A step is a new `cursor:` value, so tinted rules live on the map canvas,
which has no children, and only the resting teal one is on `<body>`.

## Aiming: what may be aimed at wins

With an order armed, `pickAt` is handed that order's own test (`aimPrefers`) and answers the nearest
body under the ray that PASSES it, before any that does not — so a hero standing in a melee never
swallows the Storm Bolt meant for whoever overlaps him. Unit-before-building is the tie-break inside
each half. The test is the refusal the click would get (`castRefusal`, `itemUseError`,
`attackRefusal`, `onlyOrderee`), and a refusal that has nothing to do with the target (no mana)
answers the same for everybody and changes nothing. The hover asks the same question, so the ring
says what the click will take; a right-click skips only the one unit it would be ordering.
