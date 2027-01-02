# Turning

How a unit comes round to a new heading, and what waits on it. Code: the turning pass and
`setUnitFacing` / `propWindowOf` / `facesTarget` in [`src/sim/world.ts`](../src/sim/world.ts), the
body in [`src/sim/orient.ts`](../src/sim/orient.ts); pinned by `tools/tests/sim-turning-test.cjs`.

## Two facings

The game keeps two, and nearly every contradiction in the forum threads is somebody measuring one and
describing the other.

| | `SimUnit.facing` | `SimUnit.bodyFacing` |
|---|---|---|
| What it is | where the unit is AIMED | where its body points |
| Turns by | `turnRate` (`umvr`), radians per 0.03 s, **no ceiling** | `orientInterp` (`uori`), one of nine curves |
| Decides | when it may set off, swing, cast | nothing |
| Seen by | the sim | the player, and a script's `GetUnitFacing` |

So a Footman (turn rate 0.6) told to walk back the way it came sets off after about a tenth of a
second, with its body still most of a half-turn behind. The "maximum turn speed of 381.95°/s" (Dr
Super Good, [hiveworkshop 300224](https://www.hiveworkshop.com/threads/unit-turning-mechanics.300224/))
is the top speed of curve 0, not a limit on the turn rate.

There is no turn-rate **gameplay constant**: turning is per unit type. The one constant beside it is
`AttackHalfAngle` (`Units\MiscData.txt`, 0.5 rad), which a swing and an aimed cast wait on, and which a
map's own `war3mapMisc.txt` may restate.

## The lean

What walks leans with the slope it stands on ([`src/render/slopeLean.ts`](../src/render/slopeLean.ts)), nose to
tail as far as its row's `maxPitch` and side to side as far as `maxRoll` (`Units\UnitUI.slk`, degrees): 45 and 10
for a bear or a wolf, 10 and 10 for a Footman. It is the picture's alone. Flyers, ships, swimmers and buildings are
drawn level. The ground is read `elevRad` to each side, and a drop steeper than 60 degrees is an edge, not
a slope; those two are ours. `elevPts` (height from several points) is not read.

## What waits on the aim

- **The propulsion window** (`UnitData` `propWin`, degrees; `uprw`; `SetUnitPropWindow`): further off
  its heading than this, a unit turns on the spot. 60° on 730 of 836 rows, 30° on the siege, 15° on the
  ships, 170° on the Locust. A script's window of 0 roots the unit; it still swings and casts. A leg shorter than a pathing cell is exempt (ours: steering round a corner
  is not a new heading).
- **`AttackHalfAngle`**, for a swing and a cast. Measured: a unit on the slowest curve lands its blow at
  the same moment as one on the fastest, with its body still turned away.
- **A turn rate of 0** on something that walks is about 2.5° a second, so it never gets there. A
  structure's `-` is different: it never turns.
- **A ward turns**, for all that its row says `-` too: a Serpent Ward and the Forgotten One's tentacle
  come round to what they attack ("Serpent Wards are 0 Movement Speed Units that can turn",
  [hiveworkshop 311744](https://www.hiveworkshop.com/threads/311744/)). How fast is not measured: ours
  aims within a step and the body follows on its curve (`WARD_TURN_RATE`).

## The curves

Per 0.03 s frame, with `left` the angle still to go (the short way, asked again every frame):

    speed += accel toward the target, no more than ±top
    coming in: speed ≤ top · min(1, (left / brake) ^ ease), and again · left / top once left < top
    left < 0.001: there

| `orientInterp` | accel | top | ease | brake | 180° | worn by |
|---|---|---|---|---|---|---|
| 0 | .07 | .2 | .25 | .2 | 0.5 s | Footman, Peasant, Archer, Ghoul |
| 1 | .03 | .1 | .25 | .2 | 1.0 s | Gryphon, Kodo, Mortar Team, Siege Engine, Abomination |
| 2 | .015 | ≥ .34 | .25 | .8 | 0.6 s | Sorceress, Water Elemental, Banshee, Flying Machine |
| 3 | .005 | .1 | .5 | 1.2 | 1.4 s | ships, Ancients, Chimaera |
| 4 | .04 | .15 | .6 | 1.2 | 0.8 s | Knight, Archmage, Raider |
| 5 | .05 | .18 | .6 | 1.2 | 0.7 s | Grunt |
| 6 | .1 | .3 | .4 | .8 | 0.4 s | nothing stock |
| 7 | .003 | .08 | .5 | 1.2 | 1.8 s | nothing stock |
| 8 | .001 | .05 | .5 | 1.4 | 3 s | nothing stock |

(The times are to within about 5°, what the eye takes for done.)

## A trigger's turn

`SetUnitFacing` ignores the unit's turn rate: the aim is there at once and the body comes round to it.
It does nothing to a unit that is walking. `SetUnitFacingTimed` turns the aim at (angle left ÷
duration), one speed throughout; at 0.05 s it is there within a frame. `BlzSetUnitFacingEx` (1.31+) snaps both.

A script that steers by turning a unit a little from `GetUnitFacing` every tick is turning it from its
BODY, which is still behind the last order. Azeroth Grand Prix asks for 3° every 0.05 s and its carts
(Siege Engines, curve 1) come round at 48.9° a second, not 60.

## Not done

- A real unit walks along its **aim** while that comes round, so one with a slow turn rate (0.1: ships)
  leaves in a short arc. Ours walks the straight leg.
- The real `SetUnitFacingTimed` stops 7–10° short. Ours arrives.

## How it was measured

On the real 1.30.4 client under Wine, 2026-12-13, with nothing on the desktop and no input sent. It is
the recipe for any question a trigger can answer:

1. `Xephyr :77 -parent <window>`, the parent a window that is created and never mapped. It renders on
   llvmpipe.
2. A copy of `(2)EchoIsles.w3x` with our own `war3map.j` and `war3map.w3u`, written with
   mdx-m3-viewer's MPQ archive. Its `save()` drops the 512-byte `HM3W` header, and the client ignores a
   map without one: put it back.
3. `DISPLAY=:77 flatpak run --user --nosocket=pulseaudio --filesystem=home org.winehq.Wine "Warcraft
   III.exe" -loadfile 'Maps\x.w3x' -launch -windowmode windowed`, the map in `Documents\Warcraft
   III\Maps`. `-loadfile` must come FIRST, and `DISPLAY` must be set outside the sandbox.
4. The script samples on a 0.01 s timer, logs with `Preload`, and `PreloadGenEnd("x.txt")` writes it to
   `Documents\Warcraft III\CustomMapData\`. A script that does not compile is a map that does not load,
   with no message (`BlzSetUnitFacingEx` is not in 1.30.4).
