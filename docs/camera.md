# The camera — lens, zoom, ground-follow, and a map's own camera

What Warcraft III's camera actually does, and the trap that cost this project several wrong
commits in a row. The numbers here are **measured against the real client**, with a ruler
that no asset can corrupt (see below) — the previous two attempts both measured a *model*, and
both were wrong.

The code lives in [`src/render/mapViewer.ts`](../src/render/mapViewer.ts) (`GAME_FOV`,
`fovFromWc3`, `ZOOM_MIN`/`zoomMax` (render/zoomRange.ts), `meleeStart`, `followGround`, `readCamera`/`writeCamera`),
[`src/render/scriptCamera.ts`](../src/render/scriptCamera.ts) (the tweens a map's script drives),
and the field defaults are in [`src/data/gameplayConstants.ts`](../src/data/gameplayConstants.ts)
(`CAMERA.*`).

## TL;DR

| Quantity | Value | Where it comes from |
|---|---|---|
| **Rendered lens** | **32°** vertical FOV | Measured off the real client (below). NOT the FOV field |
| FOV *field* | 70 | `Scripts\Blizzard.j` `bj_CAMERA_DEFAULT_FOV` — what a script SAYS; `fovFromWc3` puts it on the lens |
| Default distance | 1650 | `bj_CAMERA_DEFAULT_DISTANCE` — what a match opens on **in the real client** |
| Distance we open on | **2400** | Ours, and a deliberate departure: the far end of the wheel (`meleeStart` = `zoomMax()`, 2400 unless the player's "Maximum Zoom:" moves it) |
| Angle of attack | 304 (= −56°) | `bj_CAMERA_DEFAULT_AOA` |
| Rotation / FarZ | 90 / 5000 | `bj_CAMERA_DEFAULT_ROTATION` / `_FARZ` |
| **Near plane** | **100** | `UI\MiscData.txt` [Camera] `NearZ` — cinematics are authored against it (below) |
| Focus height | **the terrain under it** | The camera keeps its distance to the GROUND, not to z = 0 |
| Our zoom range | 1250 – 2400 | Ours; brackets WC3's 1650 default. WC3's own wheel stops are not documented anywhere we trust |
| Wheel | 7 stops, eased out over 0.44 s | Ours. Nothing about WC3's camera snaps — see "The wheel moves in stops" |
| AOA on the closest stop | 30° above the horizon | Ours; the close-zoom tilt into the third-person view |
| Insert / Delete | ±90°, linear, ~0.45 s | Angle from the manual/wiki; the rate is ours |
| Melee camera centre | the starting **workers** | `Blizzard.j:8299` — *not* the town hall |

## The classic 1.27 lens

Compared against war3.exe 1.27 at 4:3. Measured
the same way as below (DarkForest melee opening, 960×720 under Wine, 128-unit worker spacing):
~0.49 px a unit on a 641-line frame, i.e. tan(lens/2) = 0.40 over the full height (~44°), and the
focus drawn 40.5% down the screen (the world framed above the console). The 32° below is the
1.30.4 client at 1424×720, which keeps a 4:3 screen's width and crops the height. So here
`LENS_FOV_DEG` is 2·atan(0.40), `LENS_127_CENTRE_Y` raises the principal point (off-axis, like
the cinematic strip), a wider screen keeps the height and shows more at the sides, and our own
zoom distances (wheel, touch, "Maximum Zoom:") are scaled by `LENS_DIST_K` = tan 16° / 0.40 so
they frame what they framed before. Map cameras now frame as in 1.27 (MiniRPG's difficulty and
hero cameras checked side by side). Cinematics keep the lens measured on the 1.30.4 credits.

## The trap: the lens and the distance are one knob

What you see is set by **distance × tan(fov/2)**. Narrow the lens and everything looks farther
away; you can hide that by pushing the distance out, and the frame will look almost the same. So a
wrong lens does not announce itself as "wrong lens" — it announces itself as *every distance in
the game meaning the wrong thing*, and it is very easy to keep "fixing" it by tuning the zoom
constants.

Because the two are degenerate, **any solve has to pin one of them**. Pin the distance: a melee
opening frame is guaranteed to be at `bj_CAMERA_DEFAULT_DISTANCE` (1650), AOA 304, rotation 90,
with no script touching it.

## How the 32° was established (repeat this, don't re-argue it)

Use a ruler the game itself defines. `Blizzard.j`'s `MeleeStartingUnits*` places the five starting
workers at exact offsets around the point it *then centres the camera on*:

```jass
local real unitSpacing = 64.00
...
call CreateUnit(whichPlayer, 'hpea', peonX + 1.00 * unitSpacing, peonY + 0.15 * unitSpacing, ...)
call CreateUnit(whichPlayer, 'hpea', peonX - 1.00 * unitSpacing, peonY + 0.15 * unitSpacing, ...)
...
call SetCameraPositionForPlayer(whichPlayer, peonX, peonY)
```

So the two side workers are **exactly 128 world units apart, at the focus**. No model size, no
asset scale, no guess about where the camera is pointing.

1. Start a skirmish in the real client (`Frozen Throne.exe -window`) and screenshot the opening
   frame **without touching the wheel** — 500/150 resources is the proof nothing has happened yet.
2. Select the workers so their **selection circles** are drawn (those are flat on the ground; a
   health bar floats ~100 units up and reads ~5 % too wide).
3. Measure the pixel distance between the two side workers' circle centres.

In a 1424×720 frame that distance is ~101 px for 128 world units, so with
`k = (H/2)/tan(fov/2) = px_per_unit · z`:

```
  k    = 0.786 px/unit × 1614  ≈ 1269
  fov  = 2·atan(360 / 1269)    ≈ 31.7°      ⇒ we render 32°
```

Cross-check with a size the MPQ states outright: at 32° the human Town Hall's wall ring measures
~400 world units across, and its ubersplat (`Splats\UberSplatData.slk`, `HTOW`, `Scale` 230 =
half-width) is 460 across — the walls sit just inside their own dirt patch, as they do on screen.
At 45° they would be 610 across and at 70° ~690, both of them spilling well outside it.

### The two earlier answers, and why they missed

- **45°** fitted two landmarks (mine + town hall) but had to grid-search the camera's focus at the
  same time, so the fit had somewhere to hide.
- **70°** measured a town hall's wall ring at 320 px in a frame it believed was 1920×1080. The
  frame was 1424×720. Run the same numbers on the true height and that measurement says 45°, not
  70 — it was a resolution mix-up, not a new finding.

Both calibrated against a **model**, so both inherited whatever our own renderer got wrong about
that model's size. The worker spacing doesn't have that failure mode.

> The FOV field is still 70 wherever WC3 writes it, and `GetCameraField` must still answer 70 on
> the default camera. `fovFromWc3`/`fovToWc3` translate in **tan-space**, so the framing *ratio* a
> script asks for is preserved: 70 ⇒ 32°, and a map that narrows to a telephoto narrows by the
> same factor it does in the real game.

## The focus rides the terrain

WC3 keeps its distance to the **ground under the middle of the screen**, not to the z = 0 plane —
scroll onto a plateau and the camera climbs with it. `followGround` samples the terrain under the
focus every frame and sets `target[2] = ground + CAMERA_FIELD_ZOFFSET` (issue #73), where the
ground is a smoothed one (below).

Pinning the focus at z = 0 makes every map pay for its own terrain: on Tirisfal Glades' highest
plateau (+1268) the eye — only 1650·sin 56° = 1368 above the focus plane — ends up practically in
the dirt, while a map sitting below the plane frames far too wide. Melee maps mostly open on a
flat mid-height plateau and custom maps go wherever their author put them, which is exactly the
"custom maps look different from melee maps" the issue reported.

**The terrain it rides is SMOOTHED.** The real client's focus does not sit on the ground under it:
it floats over a riverbed, rises before it reaches a cliff and never drops into a pond. Measured
with a copy of Twisted Meadows whose script tours eight points in cinematic mode (AOA 330,
distance 1650, ZOFFSET 0, so the focus height is the engine's terrain answer and nothing else),
each real frame matched against ours with the focus swept in 20-unit steps, plus the Frozen Throne
credits' own camera: a Gaussian blur of the corner heights with **σ = 4 cells (512 units)** fits all
eight to 11 units RMS, about the resolution of the measurement, where the raw ground misses by 57
(the credits' target: ground 204, smoothed 314, measured 314). It is the ground and not the water
surface. The reach is the data's; the kernel's shape is ours, since a box or a tent of the same
reach fits nearly as well. `CameraHeightField` (render/cameraHeight.ts) builds it once per map.

The follow is **eased** (`GROUND_EASE`, ~0.12 s), or cresting a cliff would jolt the whole view by
a 128-unit layer in one frame; a real teleport (map load, minimap jump, a script's camera apply) is
detected as a focus move of ≥ 512 units in one frame and snaps instead.

`CAMERA_FIELD_ZOFFSET` is therefore stored as what it is — an **offset above the terrain**, not the
focus's world z. `readCamera`/`writeCamera` speak the offset; `followGround` adds the ground back.

## The near plane is 100, and cinematics depend on it

`UI\MiscData.txt` [Camera] carries `NearZ=100,100,100,100,100,100,60` beside `FarZ`: nothing within
100 world units of the lens is drawn. That reads like a renderer's private business and is not. A
camera object is placed by eye in the World Editor, under that same near plane, so nothing stops
an author parking the eye inside a doodad — the editor never shows them the wall.

Prologue02's closing scene is the case that found it. `gg_cam_Victory_Alternate_C` (the two-shot
under "I'm fine, little brother") has rotation 55.8, AOA 346.5 and distance 1509.9 about a target
two cliff layers below the prison yard, which puts the eye at about (-5089, -2884, 710) — some 70
units behind a Barred Wall (`DSp9`) at (-5120, -2752) that stands square across the view. The
real client cuts the wall away and shows Grom and Thrall in the yard; drawn with a near plane of
16 the same shot was the inside of the wall: two blurred posts and a beam, with the orcs' legs
between them. Nothing about the camera's position, lens or height was wrong — Grom and the wolf
land on the same pixels either way.

So the near plane is `CAMERA.NEARZ` (data/gameplayConstants.ts), for the match as well as the
cutscene: any other "the camera is somewhere odd in this scene" report should be checked against
what is standing within 100 units of the eye before anything about the camera is touched.

## A map's own camera

Every camera object the World Editor writes carries the **full field set**, whether or not the map
author meant anything by any given field. `(4)WarChasers`' `gg_cam_CamStart1` is precisely
`bj_CAMERA_DEFAULT` with the distance nudged:

```jass
call CameraSetupSetField( gg_cam_CamStart1, CAMERA_FIELD_ZOFFSET,         0.0,    0.0 )
call CameraSetupSetField( gg_cam_CamStart1, CAMERA_FIELD_ROTATION,        90.0,   0.0 )
call CameraSetupSetField( gg_cam_CamStart1, CAMERA_FIELD_ANGLE_OF_ATTACK, 304.0,  0.0 )
call CameraSetupSetField( gg_cam_CamStart1, CAMERA_FIELD_TARGET_DISTANCE, 1790.9, 0.0 )
call CameraSetupSetField( gg_cam_CamStart1, CAMERA_FIELD_FIELD_OF_VIEW,   70.0,   0.0 )
call CameraSetupSetField( gg_cam_CamStart1, CAMERA_FIELD_FARZ,            5000.0, 0.0 )
```

…and its `Snap Camera to Player` trigger re-applies it **every 2 seconds**
(`TriggerRegisterTimerEventPeriodic`, 2 s), on top of riding the player's wisp with
`SetCameraTargetControllerNoZ`. That 70 is the *default* field, not a wide-angle request: through
`fovFromWc3` it lands on the ordinary 32° lens at 1790.9, which is what the map means and what the
real client shows. (It also ships `Player1..7 Disallow MouseWheel` triggers: WarChasers *intends*
to own your camera. That part is authentic; leave it alone.)

## Zoom

`ZOOM_MIN = 1250`, the far end `zoomMax()` = **2400** by default, and a match opens **fully zoomed
out** — `meleeStart` is `zoomMax()`, i.e. zoom stop 0. Because the lens is right, these distances
mean what they mean in the real game.

- **The far end is the PLAYER's**: Options → Gameplay → "Maximum Zoom:" (a slider and an edit
  box, 1700–4000 in steps of 100, default 2400; on the glue Options screen and F10 → Options alike; `render/zoomRange.ts`). Ours — the real client has no wheel to
  set. A longer range adds RUNGS at the default ladder's ratio (`zoomSteps`, 7 at 2400, 12 at
  4000) rather than stretching seven, so a notch feels the same; the far plane and the distance
  fog already scale with the distance, so nothing past 2400 draws wrong. Lowering it mid-match pulls the wheel in at once (`seenZoomMax`).
- **Never re-tune the lens to change how roomy the game feels.** The lever is `zoomMax`. Changing
  `GAME_FOV` silently redefines every distance constant and every map's camera.
- WC3's own wheel stops have not been measured; 1250/2400 is our choice, not ground truth.
- **The opening distance is a deliberate departure from the real client**, which opens on
  `bj_CAMERA_DEFAULT_DISTANCE` (1650, about rung 4). Asked for by the developer; reverting means
  pointing `meleeStart` back at `CAMERA.DEFAULT_DISTANCE` and nothing else. The constant itself is
  still 1650 and still means what it means — `SetCameraField(CAMERA_FIELD_TARGET_DISTANCE, …)`,
  `CameraSetupApply` and every map's own camera are untouched. Only the rung the PLAYER's wheel
  starts on moved, so a script that parks the camera and then hands it back
  (`ResetToGameCamera`) still returns the player to whatever zoom they were actually on.

### The wheel moves in stops, and every move is interpolated

Nothing about WC3's camera snaps. The wheel is a **ladder of fixed stops** (`zoomSteps()` — 7 at the default range,
`zoomStopDistance`) and one notch is one rung; the camera then **eases out** onto that rung over
`ZOOM_EASE` (**0.44 s**, cubic — doubled from 0.22 at the developer's request, for a longer, more
deliberate glide). The rungs are geometric — each is the same *ratio* closer than the
last — because that is what a distance is worth on screen: 150 units is a whole step zoomed in and
a nudge zoomed out. Seven rungs across 2400 → 1250 also drop WC3's own default (1650) almost
exactly on rung 4, so a match that opened there would open *on* a stop rather than between two —
and ours, opening on `zoomMax()`, sits on rung 0 for the same reason.

The ease always starts from **where the camera is now**, not from the rung it left, so notching
four times in a second is one continuous dolly rather than four tweens fighting. `zoomStopOf`
reads the rung back off a raw distance, so the ladder still makes sense after a map's script has
parked the camera somewhere between two stops.

### The closest rung tilts the camera

The last notch does not only come closer — it **drops the angle of attack** from the default 56°
above the horizon to **30°** (`TILT_FINAL_AOA_DEG`), turning the overhead view into the deep
trapezoid / third-person shot you get zoomed all the way in. It rides the same ease as the
distance, so the drop and the dolly are one motion, and it is confined to the final rung
(`TILT_STEPS = 1`) so every other zoom level keeps WC3's exact 56°.

The original sweep (shot on Echo Isles: 50/45/40/35/30) picked **40** — 45 barely reads. The
developer then asked for more rotation on the last notch, so it now sits at the bottom of that same
sweep: 56° → 30° is a **26°** drop against 16° before. The cost is the one the sweep recorded — at
30 the treeline and the map's far edge come up into the top of the frame — and anything past 30 is
beyond what was ever looked at. Spreading the drop over more rungs is still the wrong lever: it
costs the ordinary mid-zoom view its stock 56°.

Because the wheel is now the one player control that moves the AOA, the player's camera is a
distance **and** a pitch — `playerDistance` + `playerPitch`, both fed to `ScriptCamera`'s
"game camera" getter, so `ResetToGameCamera` hands back the view you actually had.

## Insert / Delete rotate the view

> "Hold down Insert to rotate view 90 degrees left and hold Delete to rotate view 90 degrees
> right. Letting go of the key will snap the view back to center." — the classic manual/wiki.

Held = turn toward ±90°, released = turn back to 0. This one is **linear** (`SPIN_RATE`, 200°/s,
~0.45 s for the quarter turn), not eased: it is a held control, so it has to turn at a constant
speed for as long as you hold it and stop dead on the limit. An ease-out would make the last few
degrees crawl and the key feel stuck.

It is kept as an **offset** (`spin`) and only its per-frame *delta* is added to `yaw`, so the
swing composes with whatever else owns the rotation (a map camera, a script's tween) instead of
replacing it. `writeCamera` sets rotation absolutely, so it also zeroes `spin` — unwinding an
offset out of a yaw that no longer contains it would leave the camera 90° off when the key came up.

## Melee camera centring

Blizzard.j centres the opening camera on the **starting workers**, not on the town hall
(`Blizzard.j:8297`, and the same block per race):

```jass
if (doCamera) then
    // Center the camera on the initial Peasants.
    call SetCameraPositionForPlayer(whichPlayer, peonX, peonY)
    call SetCameraQuickPositionForPlayer(whichPlayer, peonX, peonY)
endif
```

The worker cluster sits between the hall and the nearest gold mine, so **the town hall lands
slightly right-of-centre** — in the real client and in ours alike. We get this for free by
executing Blizzard.j itself rather than reimplementing melee setup, so there is nothing to
"correct" here. (It is also what makes the worker spacing a usable ruler: the camera is pointed
exactly at the middle of them.)

## `SetCameraQuickPosition` is not a camera move — it is the spacebar

Those two lines are not a typo and not a belt-and-braces double move. **`SetCameraQuickPosition`
moves nothing.** The World Editor's name for the action is `"Set Spacebar-Point"`, and the hint
beside it says what one is in as many words (`UI\TriggerStrings.txt`):

```
SetCameraQuickPositionLocForPlayer="Set Spacebar-Point"
SetCameraQuickPositionLocForPlayerHint="A spacebar-point is a location that the game camera jumps to when the player presses the spacebar."
```

The key itself is in `UI\HelpStrings.txt` — "**Spacebar** — Center on last notification(s)" — and
how far back it reaches is TipStrings **Tip36**: "Pressing the spacebar will center your screen on
the location of the last transmission. Repeatedly pressing the spacebar will move your screen
through the locations of the **last eight** transmissions." So it is a ring of eight, newest
first, and a press walks one step back through it. A new notification puts the walk back at the
top.

Two things arm it (`mapViewer.noteSpacebarPoint`): **a minimap ping**, which is what a
notification is — `DoTransmissionBasicsXYBJ` pings the speaker, so the "last transmission" arms
itself — and the script's own `SetCameraQuickPosition`. A point that repeats the newest one does
not take a slot, because the stock quest-giver pair does both at the same spot:

```jass
call PingMinimapLocForForce( udg_AAAPG_Arthas, GetRectCenter(gg_rct_LedgerCenter), 7.00 )
call SetCameraQuickPositionLocForPlayer( udg_AAAP_Arthas, GetRectCenter(gg_rct_LedgerCenter) )
```

Reading it as a jump is not a small error. *The Defense of Strahnbrad* sets a spacebar-point
beside **every** quest ping, so each one yanked the camera off whatever the player was doing —
and the `SmartCameraPanBJ(…, 0.5)` one line above the Ledger Quest's pair would be pointless if
the next line snapped to the same spot anyway.

## Hold a hero key or a control-group digit and the camera follows

Tapping `F1`/`F2`/`F3` or a group digit twice inside the double-tap window centres the camera on
that selection. **Keep the second press down** and the camera rides it until the key comes back
up (issue #114) — the same gesture as holding the portrait, which locks onto the primary unit
(`focusSelected`).

Both halves aim at the same point, and that point is a **body**: the group's leading unit — its
"captain" — which is `orderedSelection`'s first (highest UnitData `prio`, so a hero leads; oldest
first on a tie) and therefore the very unit the console's portrait is showing. `selectionAnchor`
is the one answer both the jump and the held follow ask for.

It is deliberately **not the centroid** of the members. A centroid is a point in the middle of the
group rather than a point on any of it, so the moment a group is not standing in one clump — a
straggler left behind, the hero out front, one worker still walking home — it lands on empty
ground between them, and the double-tap reads as putting the camera somewhere wrong. Anchoring on
the leader is also what makes the hotkey follow agree with the portrait follow, which has ridden
the primary all along; anchoring the jump and the follow differently would slide the view off the
unit the jump had just put under it as soon as the key was held.

### Follow the sim's clock, not the frame's

The focus is **eased** toward that leader rather than written from it, but the easing is not
what keeps it from juddering — the CLOCK is.

Units are drawn straight from sim positions; there is no interpolation between steps (see
`SIM_HZ`). On screen they therefore advance in whole `SIM_DT` jumps at 60 Hz no matter how fast
the display runs. A focus eased on the frame's `dtMs` covers a different distance than the unit
did that frame, every frame, so the unit slides back and forth against the middle of the screen.
At exactly 60 Hz vsync one step lands per frame and it hides; on a 144 Hz panel — or with vsync
off — frames outnumber steps and it is *all* of the jitter. Measured on a held hero on Echo
Isles, with frames outrunning the sim:

| | hero slides on screen | focus vs unit, per frame |
| --- | --- | --- |
| eased on the frame's `dtMs` | 3.83 px | 3.28 units |
| eased on the sim's `lastSimStep` | 0.47 px | 0.11 units |

Two consequences follow from that, and neither is optional:

- The frame loop derives the camera **after** `advanceSim`, not before it. Aiming at where the
  group stood one frame ago puts the same error straight back, by a margin that changes with
  however many steps the frame went on to retire.
- What is left — the odd frame that retires two steps or none — is absorbed by making the ease a
  **critically damped spring** rather than a first-order lag. A lag answers a doubled step inside
  the one frame, which is a flick; a spring has velocity, so it spreads the correction over the
  next few frames. Closed form about the goal (`x(t) = (d + (v + ωd)t)·e^(-ωt)`, ω = 1/τ), so any
  frame length is stable. It trails the group by `2·τ·speed`: ~24 units for a running hero, a
  fifth of a terrain tile.

A single press *held* does not follow. Only the second tap arms it, and the release is handled on
`keyup` **and** on the window losing focus — a hold that never gets its keyup (alt-tab mid-hold)
would otherwise leave the camera glued to the group with no key to let go of.

## In a cinematic the lens frames the letterbox strip

While `ShowInterface(false)` has the letterbox up, the real client projects the world into the
strip BETWEEN the bars: the lens spans the strip's height and the principal point is the strip's
middle. The bars are `UI\FrameDef\UI\CinematicPanel.fdf`'s `CinematicTopBorder` (Height 0.0275)
and `CinematicBottomBorder` (0.14) on the 0.6-tall FDF screen, so the strip is 72 % of the stage
and its middle sits 0.1875 above the stage's centre in clip space.

Measured, not assumed: a pinhole solved off a frame of the real Frozen Throne credits (seven
points the map states — four bridge tower tops, the campfire, the snowman, a torch) with the
principal point at the middle of the WHOLE screen needs a 15.7° tilt and a 36.5° lens, neither of
which `gg_cam_Camera_001` asks for. With the principal point and the lens on the strip, the same
solve returns the script's camera: rotation 93.3 against 93.3, tilt 12.0° against AOA 349.1's
10.9°, lens 26.6° against `fovFromWc3(61)`'s 27.1°.

`cinematicLens` (mapViewer.ts) does it as an off-axis frustum on the whole canvas — the vertical
lens widened by 1/0.72 and `P[9]` shifting the centre — rather than a smaller GL viewport, so
picking, the frustum cull and every world-to-screen projection read the same matrices as the
picture. With the lens right, the same solve put the real focus ~110 units above ground + ZOFFSET
at the credits' target, which is what led to the smoothed focus height above.

## Related

- [`docs/triggers.md`](triggers.md) — the JASS/trigger tracker; the script camera is milestone 7.24.
- [`src/render/scriptCamera.ts`](../src/render/scriptCamera.ts) — a map's camera is *tweens over the one
  game camera*, not a second camera; a tween ends and lets go (`ResetToGameCamera` is how a map comes home).
