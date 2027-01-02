# Video Options — what each row of the panel actually does

Read this before touching `src/render/videoQuality.ts`, the Video panel, or anything that wants
to be cheaper on a weak machine. The screen itself is the game's own
`UI\FrameDef\Glue\OptionsMenu.fdf` and is mounted by `src/ui/fdfOptions.ts`; the settings are
stored by `src/data/options.ts` like every other option, and applied by
[`src/render/videoQuality.ts`](../src/render/videoQuality.ts).

The panel existed long before any of it did anything: every row was bound, remembered and
persisted, and `applied: false` said so. This document is about the half that now has a backend
and, just as importantly, the half that does not and why.

## The panel is not ours to design

Three things about the shipped 1.30.4 file decide the shape of this feature.

**The labels are per-row.** Each dropdown names its own MenuItems — `LOW_MODELS` / `MEDIUM_MODELS`
/ `HIGH_MODELS`, then `LOW_ANIM…`, `LOW_TEXTURES…`, `LOW_PARTICLES…`, `LOW_LIGHTS…` — and
GlobalStrings.fdf gives all fifteen of them the same three words. There is **no generic
`LOW`/`MEDIUM`/`HIGH` key in GlobalStrings at all**, which is why a shared label table left every
video dropdown displaying its own raw key in capitals.

**"Shadows" is `COLON_SHADOWS` = "Unit Shadows:".** It is the shadows that belong to MODELS. The
baked `war3map.shd` layer is not one of them — it is part of how the ground looks
(`docs/lighting.md`) — and stays on at every setting.

**There is no Spell Detail row.** The whole `SpellFilterBackdrop` / `SpellFilterMenu` block is
commented out in the shipped FDF, so the game has no such control. The option that used to sit
in `OPTION_DEFS` for it was bound to a frame that has never existed. (The IN-GAME panel does
carry a `SpellFilterValue` — see below — but as a READOUT, not a control.) An OLDER install's
file still has it live — 1.21a's and 1.27b's do, 1.28.5's on do not — anchored under
"Occlusion:", where our own checkbox row sits, so `OPTIONS_MENU_OVERRIDE` removes
`SpellFilterLabel` / `SpellFilterBackdrop` (a no-op on 1.30.4) rather than let it draw beneath
that row.

## What each row does here

| Row | Backend |
|---|---|
| **Gamma** | An SVG `feComponentTransfer type="gamma"` over the whole page (`html`). Installed only off the middle; the DEFAULT is 46. |
| **Renderer** | Ours. Which Chromium launch switches the desktop app starts with — see "Renderer" below. |
| **Graphics Card** | Ours. Which of two graphics cards draws the game; greyed with one — see "Graphics Card" below. |
| **Resolution** | The size of the buffer the world is drawn into. |
| **Model Detail** | Our own levels of detail, simplified out of each model as it loads: High draws the authored mesh, Medium level 1 past the camera's focus, Low level 1 everywhere and level 2 past the focus — see below. |
| **Animation Quality** | Samples the shared poses at 240 / 60 / 30 Hz (every rung takes the shared pose path — see below), and strides the map's widget stand-scan (1 / 2 / 4 frames). **Low** also refreshes units away from the camera's focus at 15 Hz (the distance LOD, below). |
| **Texture Quality** | Drops 0 / 1 / 2 mip levels off the top of every BLP as it uploads. |
| **Particles** | Scales emission ×1 / ×0.5 / ×0.25; ×1 is what the real client emits at its highest rung. |
| **Lights** | Caps the glue scene's uploaded omni lights at 8 / 4 / 0. |
| **Unit Shadows** | Skips the unit and building shadow passes (and the batch rebuild that feeds them). |
| **Occlusion** | Fades a tree or prop that stands between the camera and a visible unit to `UI\MiscData.txt` [Occlusion]'s half alpha over 300 ms — see below. On by default. |
| **Vertical Sync** | Ours. A Chromium launch switch in the desktop app — see the last section. |
| **Antialiasing** | Ours. Multisampling on the match's world context, on by default — see below. |

## The in-game twin, and its five read-only rows

F10 → Options → Video is the same settings over a second, smaller panel — the game's own
`UI\FrameDef\UI\EscMenuOptionsPanel.fdf`, mounted by [`src/ui/escOptions.ts`](../src/ui/escOptions.ts)
as four more faces of the Esc menu's stack. There is one model and one store behind both
screens: every row there is an `OPTION_DEFS` row, bound through the same table (`escFrame` names
the few frames the two files spell differently — the in-game pulldowns are
`EscOptionsParticlesMenu` and friends).

What the in-game panel offers is deliberately SMALLER, and the shape is the game's, not ours.
Only the Gamma slider and the four pulldowns (Particles, Lights, Unit Shadows, Occlusion) are
controls; **Resolution, Model Detail, Animation Quality, Texture Quality and Spell Detail are
read-only values** — `ResolutionValue`, `ModelDetailValue` and so on are `TEXT` frames in the
file, with no pulldown anywhere near them. In 2003 that was because changing any of them meant
resetting the D3D device mid-match. We print the live value into each of them and leave the
pulldowns on the glue screen, because the file says which rows this panel gets to be.

## Resolution is the one that changes how many pixels are drawn

Every other rung on the panel takes work off the CPU or off the vertex path. This one divides
the **fill**: the ground, the water, the fog veil, the weather, and every translucent pass over
the world. 1280×720 is 2.25× fewer pixels than 1080p and 800×450 is 5.8× fewer. On a machine
whose GPU is the bottleneck it is the largest single thing on this screen.

It costs no framing at all, which is why it can be a plain number rather than a compromise. The
buffer is scaled into the stage by CSS, so the camera sees exactly the same world at 800×450 as
at 1440p — and the HUD is DOM, so it is not in this buffer
and stays sharp at every rung. `GAME_WIDTH`/`GAME_HEIGHT` in `ui/stage.ts` remain the LOGICAL
frame; this is only how many pixels are drawn into it.

**Every rung is NAMED at 16:9, and what it fixes is the HEIGHT.** This is the one list WC3 built
at runtime rather than writing into the FDF — the `MENU` frame under `ResolutionMenu` is empty in
the file, because the game enumerated the display modes the hardware offered. A browser has no
display modes, so the analogue is the ladder of buffer sizes. The stage takes the window's aspect
from 4:3 up (`ui/stage.ts`, issue #151). The real client stops at 16:9; we do not (PR #326, the
developer's call, with no option): a 21:9 or 32:9 window is filled edge to edge and sees more map
at the sides, and the console's side panels are laid again further out to reach its edges
(`ui/consoleUi.ts`). The buffer has to take the same aspect or the world is drawn stretched. So `renderSize` keeps the rung's height and takes the stage's width:
"1920 x 1080" is 1920×1080 on a 16:9 screen, 1728×1080 on 16:10 and 1440×1080 on 4:3 (and on
5:4, whose stage is held at 4:3 and letterboxed). The lens is vertical, so the height is the
dimension that decides how sharp the world is. The test asserts both: that every rung is named
at exactly 16:9, and what each window shape draws.

The glue screens take the same setting as a FACTOR rather than a pair of numbers: that canvas is
the whole window at whatever shape the window is, not a game frame, so what carries over is the
ratio to 1080p. The default rung is 1 and changes nothing anywhere.

**What it is worth, measured both ways, because the answer is entirely about what the frame is
short of.** On a frame that is FILL-bound — the camera on empty ground, the match paused, 13
instances on screen, so what is left is the terrain, the water, the veil and the weather:

| | ms/frame | |
|---|---|---|
| 1920×1080 | 6.79 | |
| 1280×720 | 4.57 | −33 % |
| 800×450 | 3.14 | −54 % |

On a frame that is CPU-bound — the same map with an army of 180 standing on it, 263 instances —
the same three rungs give 21.5, 19.9 and 19.0 ms. Barely anything. Both numbers are true and the
pair of them is the point: this setting divides the pixels and nothing else, so it is worth half
the frame to a machine whose GPU is the bottleneck and nearly nothing to one whose CPU is.

**Only ONE of these numbers is the game's**, and it is worth knowing which: Particles at High. The
real client at its highest rung emits **0.9 ×** the rate an MDX author wrote (Direct3D trace, see
lighting.md), so the viewer patch runs a type 2 emitter at that (`OW3_PARTICLE2_RATE`) and our High
scales it by 1. mdx-m3-viewer had it at twice the authored rate (`SETTING_PARTICLES_HIGH = 2`, *"High
seems to double the emission"*), and we drew that until a Dark Ranger's smoke was put beside the
original's. Every other rung in the file is OURS and
says so at its definition. Nothing in the install describes what a quality setting does — these
were engine settings, not data — so there is nothing to check them against.

**The rung is a CEILING, never more lines than the screen shows** (`renderSize`). A buffer taller
than the stage's own height in DEVICE pixels is drawn in full and thrown away by the CSS
downscale, so the height is held to `stageSize().h × devicePixelRatio`. The case that found it:
a 1366×768 laptop on Intel HD Graphics 520 drew the default 1920×1080 world (2.0× its panel's
pixels, multisampled) and shrank it. A HiDPI screen loses nothing — its stage already IS that many
device pixels — and a headless test, with no window, is told the stage is as tall as any rung.

## Antialiasing

The last box on the "Vertical Sync" row, and ours: 1.30.4's panel has no such row, because its
antialiasing was whatever the graphics driver forced. **On by default**, because that is what
OpenWar3 always drew with without saying so — mdx-m3-viewer asks for its context with
`{ alpha: false }` alone, and WebGL's default for `antialias` is TRUE, so every match was 4×
multisampled on every machine.

It is a context ATTRIBUTE, fixed when the context is made, so `loadMap` makes the world's context
itself, with `antialiasing()`, before the viewer asks for one (a canvas hands back the context it
already has and ignores the second call's attributes). Every match gets a fresh canvas
(main.ts `freshMapCanvas`), which is why a change lands on the NEXT match and needs no relaunch;
the menus' own 3D backdrop is not under it. It smooths the OUTLINE of a model and nothing
painted on it: a texture that shimmers has no smaller levels (docs/mods.md). The lowest-settings preset clears it
(`LOWEST_VIDEO`): on integrated graphics the multisampled buffer is a large share of
the frame, its resolve and its bandwidth coming out of the same system RAM the CPU reads from.

The panel had no height left for a row, so it takes a third place on the "Vertical Sync" row,
after "4:3 Menus" by the gap that stands between the first two (0.035), anchored off the 4:3
LABEL: the panel is narrower at 4:3 than at 16:9 while the row is not, and a fixed third column
ran its label into the right rail on a 4:3 screen.

## The weak-graphics prompt

`src/ui/weakGpu.ts`. A machine whose WebGL renderer string names integrated or software graphics
(Intel HD / UHD and pre-Xe Iris, Mali / Adreno / PowerVR, SwiftShader / llvmpipe / Basic Render)
is asked ONCE, in the menus' own message box over the main menu, whether to set every video
option to its lowest and draw at 1280 × 720. Asked, never applied: the picture is the player's.
Yes writes `withLowestVideo` (src/data/options.ts) — the preset below — and LOWERS the resolution
(never raises one the player already picked).

**Once, not every launch.** Either answer, Escape included, is remembered against the chip's NAME
(`weakGpuName` → `openwar3.weakGpuAsked`), never the raw renderer string: on Windows Chromium's
string can carry the device id and the driver version, so every driver update would have asked
again. A machine with no working storage is not asked at all (a question it cannot remember would
be asked every launch), and a player already at the preset is not asked either. The message is
two sentences because DialogWar3.fdf's box is 0.2 tall and a third ran under the Yes/No pair.
`?dev&weakgpu=<renderer string>` stands in for the real GPU on a dev server.

## Low Performance Mode — removed — and the lowest-settings preset (issue #161)

There USED to be a "Low Performance Mode" checkbox under Resolution: one switch that FORCED every
costly row to its cheapest at apply time, plus the shared animation below, which had no row of its
own. Once the shared animation moved onto **Animation Quality: Low** and Antialiasing became a box
of its own, everything the mode did was an ordinary row, and a switch that greys seven rows to
show values they could simply HOLD was one control too many. So it went, and what replaced it is
a PRESET — `LOWEST_VIDEO` / `withLowestVideo` in src/data/options.ts — written into the store as
ordinary values by three doors: the weak-graphics prompt's Yes, the `?lowperf` launch flag (issue
#161 asks for one), and a store from when the box existed (`loadOptions` migrates a stored
`lowPerf: true` ONCE into the rows it was drawing, resolution untouched, and drops the key).

### The shared pose cache — every Animation Quality rung

`SHARED_POSES` and `POSE_BUCKET_MS` in videoQuality.ts. It began as Low Performance Mode's alone,
then lived on Animation Quality: Low while High and Medium kept the old per-instance node walk for
"exact" animation. **It is every rung's path now, and the rungs differ only in how often a pose is
sampled**: High at 1/240 s (finer than any display draws), Medium at 1/60, Low at 1/30.

What moved it is a measurement that turned the reasoning around (2026-11-23, a 300-unit brawl on
Bleach vs One Piece, ~370 models on screen, every clip desynchronised so almost nothing shared, the
scene's own update timed in a loop):

| Path | Animation, ms per frame |
|---|---|
| The old per-instance walk (what High and Medium used to be) | 14.5–15.9 |
| Shared path, sampled every 1/240 s (High now) | 6.8 |
| Shared path, every 1/144 s | 5.2 |
| Shared path, every 1/60 s (Medium now) | 5.3 |
| Shared path, every 1/30 s (Low) | 5.6 |

The cost does not move with the bucket. What makes this path cheap was assumed to be SHARING —
instances at one point of one clip taking one pose — and in a real fight it barely is; it is the
path itself: the pose is composed in the instance's own space and the instance's matrix is applied
in the shader (`u_instance`), so a unit that moves no longer forces its whole skeleton to be
recomposed every frame (the `forced` trap below). Finer buckets only cost cache hits, which are
cheap. And the path is exact up to the bucket: parked on a bucket boundary, the shader's product
`instance.worldMatrix × bones[i]` agrees with the old walk's `worldMatrices[i]` to ≤0.00024 world
units on the brawl's 16 models and ≤0.001 on the stock heroes and buildings (the method is
"How to verify a change here" below).

**The pose kernel.** On the shared path no node of an instance is ever walked. Each clip of a model
gets a flat PLAN once (`ow3ClipPlan`): the nodes the clip never moves are composed then, and a new
pose runs only the moving ones, straight into the bone array (`ow3FillSkeleton`). What belongs to
one body alone is composed over the same arrays, into a copy of its own (`ow3WearSkeleton`):

- **a CROSS-FADE** (`ow3FadeSkeleton`). It mixes in the pose that body was leaving, and it used to
  throw the body off the shared path for its 150 ms: every node walked, every track sampled, and
  both changes of path paid for with a full pass. About one body in six is fading at any moment of
  a fight. But only the MIX is its own — the pose it fades INTO is the bucket's — so what is left
  is a lerp and a slerp a node. The slerp stays on the CPU: blending the two poses' MATRICES in the
  vertex shader is cheaper still, and shrinks a limb that turns far between two clips.
- **its billboards and own-clock parts** (`ow3RedoNodes`, below).

`render-pose-kernel-test.cjs` holds all of it against the node-by-node walk (sharing off), through
every clip, every fade and fades cut short by the next: ≤0.0002 world units on 27 models. In a
500-unit fight at 1080p (GTX 1650, Ryzen 5 7600; alternating builds) taking the fades, billboards
and object nodes off the walk went from **36.7 to 54.6 fps**.

Writing it found a fault upstream: an AXIS-billboarded node left the `w` of its scratch rotation as
the last node had set it, so its facing depended on what was composed before it. It is set now.

**Low's distance LOD.** Since the rate costs nothing either way, Low earns its place another way:
a unit farther from the camera's focus than `POSE_LOD_RADIUS` × the camera distance (0.35, about
the middle half of the screen) refreshes its pose at most every 1/15 s of its own clock and wears
the last one between refreshes (`POSE_LOD_MS`, `aimPoseLod`; `ow3LodSkip` in the patch). This is
the stride the section below says cannot be done — and it can here, because on the shared path a
unit's POSITION is not in its bones: the instance matrix places it in the shader, so a skipped
refresh steps a clip and never stops a body. What it still owes the world every frame (emitters,
event objects, attached models) is placed off the instance's new matrix through
`ow3WorkObjectNodes`, exactly as a refresh does; checked live on walking units, those points
land where the refreshed path puts them. It never skips through a cross-fade, a change of clip or
of pose space, or into a pose the cache has let go (`pose.dead`, see the budget below). Measured on the 300-unit brawl (~380 models on screen): High 7.9 ms, Low 6.3,
**Low with the LOD 3.5**. Because the interval is TIME, a machine already under 15 fps skips
nothing, and a 144 Hz one refreshes the outer ring every ~10th frame.

**The cache's budget** (`OW3_POSE_BUDGET`, 128 MB per viewer, `__OW3_VIDEO__.poseBudget` to
measure another). A pose is its arrays plus, for a model with nothing billboarded, a bone texture;
at 1/240 s a model mints one a frame per clip it plays, so the cache has to let go. It used to do
that with a COUNT (3 000 poses) and a clear of everything, and that clear only ever worked once: a
cleared model kept an empty cache, and only a model with no cache at all was registered for the
next clear, so from then on nothing but the model that triggered a clear was cleared. Twenty
minutes of Test of Balance — a map whose every wave brings models nobody has seen — ended holding
**270,773 poses, 2.4 GB of heap and 138,669 bone textures**.

It is a byte budget with least-recently-used eviction now: every pose is on one list per VIEWER
(`viewer.ow3Poses`, so it dies with the match's viewer), a pose asked for moves to the front, and
minting one drops poses from the back until the viewer is inside its budget, deleting their
textures. A pose asked for in the last 16 frames is never dropped (`OW3_POSE_KEEP_FRAMES`): an
instance drawn this frame may be wearing it, and Scene.update's phone strides draw some instances
for a few frames without re-posing them, so a crowd larger than the budget keeps what it wears
rather than losing a texture under itself. A dropped pose is marked `dead`; an instance that comes
back to one (`ow3LodSkip`, the strides) asks again. Least recently used, not everything at once,
because a WARM cache is worth having — the same scene drew 15–24 % faster late in the leaking match,
purely because it held every clip it needed. `render-pose-cache-test.cjs` holds the bound, the
list and the textures to it through sixty waves of new models. The census carries it as `poses`,
`posesMB` and `posesEvicted`, so a leak there would be a row of the report.

Measured on that replay (`performanceTestofbalance`, played through whole at 1× on both builds,
headless on hardware GL at 1280×720, High, the same driver; 2-minute medians):

| Match time | fps before → after | animation, ms a frame | heap |
|---|---|---|---|
| 2 min | 234 → 573 | 1.84 → 0.66 | 1.1 → 0.9 GB |
| 10 min | 178 → 317 | 2.52 → 1.42 | 2.9 → 1.1 GB |
| 18 min | 94 → 179 | 5.09 → 2.83 | 4.0 → 1.3 GB |
| 20 min | 108 → 180 | 4.52 → 2.70 | 4.1 → 1.3 GB |

Most of that is the cache, and it is early as well as late because of HOW the old one failed: the
model that triggered a clear was usually the busiest one, so the hottest clip in the match lost
every pose it had every few seconds while the cold ones piled up. At 128 MB this match evicts about
1,400 poses a second and holds 15–40 thousand. A 256 MB run was started and is not evidence either
way (the test suite was running beside it); re-measure with `poseBudget` before moving the number.

**Steady clips** (`steadyPose` in videoQuality.ts, `ow3PoseMs` on the instance). Late in that match
most of what was animated was not units: ~30 corpses on the ground and ~40 buff models looping at
the heroes' feet, against ~30 units — and a corpse cost exactly what a living unit cost (0.035 ms
a frame each). Neither needs a pose a frame, so both take the distance LOD's skip at a slower rate
of their OWN, on every rung and at every distance:

| What | When | Rate (ours) |
|---|---|---|
| A corpse | from its Decay Flesh (or bones) on — the Death clip, the fall, plays in full | 15 Hz |
| A buff's or a script's effect model | in its looping Stand — its Birth and Death play in full | 30 Hz |

The app sets it beside the `setSequence` that starts such a clip, and the next `setSequence` clears
it. Its frame is ALSO snapped to that step (`ow3SteadyFrame`), so thirty auras at thirty phases ask
for one lap of thirty poses rather than one pose each; both rates divide every rung's bucket, so
the step is a bucket of that rung's own. The last frame of a clip is never snapped: a corpse holds
exactly the pose it fell into. That needed its own rule — a clip that has played out stops BOTH of
the instance's clocks (`ow3AdvanceClock` takes the frame time back off `counter`), so a skip timed
on them waited for ever, a step short of the end; `ow3LodSkip` refreshes once on arrival. What is
NOT stepped: where the body stands (the instance matrix), its particles, sounds and whatever hangs
on it (`ow3WorkObjectNodes`, every frame). A carrier — Cyclone, Impale — is left at full rate,
because a unit hangs from its bones. `__OW3_VIDEO__.noSteadyPose` turns it off for an A/B.

Measured the same way, paused at one moment and the scene's own update timed with
`noSteadyPose` on and off, interleaved: **−17 % to −30 %** of it late in the match (1.24 → 0.87 ms
at 88 %, with 24 corpses and 30 effects on screen), and −17 % at 10 % where the only steady clips
are six corpses. Checked numerically as below: a stepped corpse or effect agrees with the
per-instance walk at the same frame to ≤0.0013 world units, every snapped frame sits on its step,
and no instance on screen was wearing a freed texture.

The other rows of the preset are the small half of what it is worth. The large half is this one
change, and it comes straight off the profile: at 257 units and 6× CPU throttle the
frame's biggest phase is `anim` (45 ms of 93), and inside it the **MDX node walk is ~41% of all
CPU** — `recalculateTransformation`, `updateNodes` and the gl-matrix calls they make — against
**~7% for the drawing** (`render` plus every GL call). Skinning is already on the GPU via the bone
texture. What costs is sampling every node's tracks and composing its matrices, in JavaScript,
per instance, per frame.

And it is mostly the same answer. Probed in a real match, **317 visible instances were holding 60
distinct** `(model, sequence, ~33 ms frame)` **poses** — 34 Footmen in one bucket — because an RTS
draws crowds of one unit doing one thing. So the pose is sampled once per bucket and replayed:
the fog cache's lesson (`SightStamps`, src/sim/vision.ts) in a second place.

**What is shared is the LOCAL pose, not the bone matrices.** A bone matrix here is world-space
(`worldMatrix = parent.worldMatrix * localMatrix`, and the root's parent is the instance), so two
units standing apart can never share one. What is shareable is the per-node translation/rotation/
scale the tracks are sampled into; every instance still composes its own world matrices, which is
why billboarding, per-instance scale, emitters, attachments and click collision are all untouched.

Two things make it work, both in `viewer/handlers/mdx/modelinstance.js` in the patch:

- **`forced` means two different things** and they had to be told apart. A sequence change must
  rewrite every node's locals, including the ones the new clip says nothing about. A MOVE —
  `recalculateTransformation` on the instance, which the sim does to every walking unit every
  frame — forces the node walk for a reason that has nothing to do with the tracks: the world
  matrices hang off the instance's, so they must be recomposed while the local pose is untouched.
  Without that split nothing shares, because *the units worth sharing are the ones that are
  moving*. `ow3PoseReset` is the first kind.
- **Entries outlive the frame**, because a walk cycle loops: after one lap every bucket of it is
  already sampled and a crowd samples nothing at all.

The cost is **animation time quantized to 30 Hz** — clips step at the bucket rate — which is the
trade this mode exists to make, and why it is off at full quality. A model whose TRS tracks are
driven by a GLOBAL SEQUENCE is excluded: those are sampled against the instance's own elapsed-time
counter, so two instances genuinely differ and no key on (sequence, frame) can say so.

Measured, same scene, interleaved: **38.9 → 34.2 ms** median, **−12%**, where the rungs alone had
been worth −2%.

### …and the shared SKELETON, which is where the big number is

Sharing the sampled pose still left every instance composing its own matrices — the other half of
that 41%. That half goes away when the matrices stop being world-space, and the change that makes
them stop is one line: **a root bone's parent is the instance itself, so hanging it off an
identity instead (`ow3LocalPose`, viewer/skeletalnode.js) composes the whole skeleton in the
INSTANCE's own space.** A pose with no position in it is a pose a crowd can share — one
`Float32Array`, one bone texture, filled once per bucket — and the vertex shader multiplies each
body's own matrix back in (`u_instance`, sd.vert.js and hd.vert.js). An instance wearing one does
**no node work at all**: no sampling, no composing, no texture upload.

Three things still belong to the instance and are done for it:

- **Nodes that act on the world** — a particle emitter, an event object (a footstep sound, a
  blood splat), an attached model — get `instance.worldMatrix × local` composed into them, and
  only them (`ow3WorkObjectNodes`). A unit has about a dozen and almost none does anything on a given
  frame, so a node is placed only when something reads where it is: every frame for a hung or
  attached model, a ribbon and model-space particles; when a particle comes out for the other
  emitters; and an event object is asked only if its clip holds a key of its own (`ow3EventsOf`).
  OpenWar3 PARENTS a buff or spell model onto a bone at runtime (`inst.setParent(node)`), so the
  list is kept against a count of those changes (`ow3Hangs`).
- **The click ray** (`src/render/modelCollision.ts`) composes the same product for the two or
  three collision shapes it tests, or a click lands on a body standing at the origin.
- **The flip itself.** Leaving the shared path (`sharedPoses`, or a look-at lock) changes what the
  matrices MEAN, so the instance forces a full pass on that frame and re-uploads its own texture.

**BILLBOARDED nodes are redone per instance rather than shut out.** A billboarded node faces the
CAMERA through the instance's own inverse world rotation, so at one frame of one clip two bodies
facing different ways genuinely hold different matrices — and a shared skeleton has the wrong one
in it. That was tried and photographed: every Footman grew a white halo around its shield, the
quads turning with the body instead of facing the camera. Shutting those models out instead was
also tried, and it left the bread-and-butter soldiers on the slow path: 21 of 69 unit models
sampled have billboarding, Footman, grunt, Archer, Priest and the heroes among them.

So `ow3RedoNodes` recomposes the billboarded subtrees into this body's own copy of the skeleton, in
instance space like the rest of it. The camera reaches a node only through its ROTATION, and the
parent's world rotation is the instance's times the one the skeleton holds, so no matrix has to go
out to world space and back. A Footman redoes **six of fifty-seven**. Handling them was worth
**16–29%** of the low-performance frame against excluding them (62.6 / 61.7 → 42.6 / 45.5 ms on a
mixed army).

**OWN-CLOCK nodes are redone per instance the same way.** A translation, rotation or scale track
driven by a GLOBAL SEQUENCE is sampled on the instance's own `counter`, not the clip's frame, so no
shared pose can hold it for everybody — and it used to shut its whole model out. That was the
Knight's case (not `dontInherit*`, as this page once said): **214 nodes** walked per instance every
frame for three leaf attachment points with a global-sequence scale track, which was **80%** of
every skeleton node composed in a 287-unit scene. The Town Hall's clock hands and flags are the
same. `ow3Billboards` now puts own-clock nodes and everything under them in the per-instance plan,
and `ow3RedoNodes` samples them on the instance's own clock before recomposing them. Worth
**61.5 → 43–44 ms** (−29%) on a standing mixed army at 6×.

**Only the WORLD shares.** The switch is a global every MDX viewer on the page can read, so
`ow3SharePoses` also asks the model's viewer (`viewer.ow3SharePoses`, set by `MapViewerScene` on
its own viewer alone). The menu's backdrop, the loading screen, the portraits and the HUD's clock
have no crowd to share with and would get nothing but the 30 Hz stepping — which on the main menu
read as judder, like vsync off.

What is still excluded is `dontInheritTranslation/Rotation/Scaling` — a node that reaches past its
parent to the INSTANCE's world scale. Those models keep the shared POSE and compose for
themselves, and an own-clock node in one of them still shuts the pose out too (the pose-only path
replays the composer's locals as they are).

**The trap on this path.** `worldMatrices` and every skeleton are in NODE order, `sortedNodes` is in
HIERARCHY order (`sortedNodes[i] = nodes[hierarchy[i]]`). Everything that indexes a skeleton — the
kernel, the object nodes, the click ray — has to use node order. Mixing them hands a node somebody
else's matrix on every model whose file does not happen to list its objects parents-first. (A second
one went with the walk that had it: a bucket used to be composed THROUGH an instance's nodes, and
any that still held a world matrix was captured into the pose everybody wore.)

**How to verify a change here, because pixels cannot.** Two frames of a living match differ by
6% of their pixels on their own (rain, idle clips, the fps readout), which is larger than the
thing being checked. `scratch/matrices` compares the two paths NUMERICALLY instead: park an
instance on a bucket boundary, read `instance.worldMatrix × local[i]` under the shared path, flip
`sharedPoses` off, drive the same clip and frame, and compare against `nodes[i].worldMatrix`. Every
model that takes the path agrees to **≤0.0011 world units**; both bugs above were found this way
and neither was visible in a screenshot.

Measured, 259 units at 6× CPU throttle, interleaved off/on. The ratio depends on how much of the
frame is animation, so it is quoted as a range across runs (and the box was shared with other work
for the later ones):

| Army | Off | On | |
|---|---|---|---|
| Every model shareable (Riflemen) | 54–74 ms | 18–30 ms | **2.4–3.1×** |
| A mixed human army (Footmen, Riflemen, Knights, Priests) | 63–79 ms | 33–45 ms | **1.8–2.0×** |
| All Footmen — billboarded, so nothing shared before this pass | 50–52 ms | 30–32 ms | **1.6×** |

### Drawing a crowd — one draw for a part of a model, whatever pose each body is in

A shared skeleton saves composing it. Each body was still DRAWN by itself: its bones in a texture of
its own, its matrix, tint and clip colours in uniforms, and a draw call for every layer of every
geoset — about 1,750 draws and twenty GL calls each in a 500-unit fight. `mdx/ow3crowd.js` (in the
viewer patch) draws them together. Every skeleton in view goes into one float texture, sent in one
upload; matrix, colour, texture animation and "my bones begin here" are per-instance attributes
(`ANGLE_instanced_arrays`, one record a body); and one instanced draw is made for each part of a
model, split only by what is really state: the texture (a team colour is one) and the detail level.
The same fight takes **49 draws**. GTX 1650, 1080p, alternating runs: **58 → 74 fps**.

What may be drawn together is decided by what the picture can tell:

- **Opaque layers**: any order, the depth test decides.
- **Skins** (`ow3IsSkin`): a blended layer over a solid, depth-writing one of the same triangles,
  which is how the game puts the team colour under a unit. It can only land where its own base is
  what shows, so those go together too — at the HEAD of the translucent pass and not with their
  bases, because the selection rings, splats and water are drawn in between and the body covers its
  own ring by them.
- **Everything else that blends** (glows, a ghosted unit, a prop faded out of the way) keeps its
  turn, back to front, one body at a time. It still goes through the crowd's PROGRAM, its record
  given as constant attributes: a layer lying on another passes on an EQUAL depth, and only one
  program's arithmetic is sure to give it.

**Splats** (footprints, blood) go out with everybody's as well, one draw per ROW of SplatData, at the
head of the pass (`Scene.ow3DrawSplats`, `render-splats-test.cjs`). Their blend does care about
order, and this is the right one: they lie on the ground, so nothing translucent is behind them. A
Spider leaves prints from eight feet for seven seconds each, which was 1,300 draws for 200 of them.

Compared in pixels inside one frame (the scene drawn both ways, nothing moving in between): 2–9 of
two million differ in the opaque pass of that fight, and what differs with the translucent pass on
is where one body's glow crosses another's, whose order was never exact. 380 of the game's models,
each drawn both ways in a random clip, agree. `render-crowd-test.cjs` holds what every draw is
handed. `ow3Flags.nocrowd` turns it off in a running match, for a measurement. A phone keeps its
older grouping of identical props (docs/android.md): nobody has measured this on one.

### Clips on the graphics card

What a clip makes of a skeleton never changes, yet a crowd composed it and sent it again every frame.
`mdx/ow3clips.js` (viewer patch) composes it ONCE, at 120 samples a second, into a float texture that
stays on the card. A body in the middle of a clip then costs the page one lookup: its record (28
floats now) says which sample it is on and how far into the next, and `sd.vert`'s `fetchMatrix` reads
the two and mixes them. No pose buckets, no distance LOD, no bones in the frame's upload.

- **What is still the page's**: a cross-fade (it mixes two clips), a billboarded or own-clock part
  (composed per body as before; the texture holds a MARK in its place that sends the shader to the
  few matrices the body brought), and whatever acts on the world. An emitter that emits, a model hung
  on a hand and a click work out only the bones they ask about (`ow3Need`, `ow3BonesAt`), exactly.
- **Pieces**: a clip goes up 128 intervals at a time, when first worn; the work is rationed a frame
  (`WORK`), and a body whose piece is not there yet is posed the old way. A piece whose in-between
  samples are what mixing makes of their neighbours keeps every second or fourth (`thin`, 0.15 units).
- **A jump is not mixed**: an interval with a stepped key, or two keys closer than the sampling can
  show, snaps (`jumpsOf`), or an arrow would be seen flying back to the quiver.
- **Memory**: 12 MB, doubling to 96, then the piece unworn for longest goes.
- **Exactness**: over ten of the game's models 99 bones in 100 are within 0.2 of a world unit of the
  track and 999 in 1000 within 1.1; the page's own answers are exact (`render-clips-test.cjs`).
  In one stopped frame of a 170-unit fight 1.8 % of the pixels change at all and 0.07 % by much:
  the old way showed the clip at a 1/240 s bucket, this one at the moment itself.

GTX 1650, 1080p, 250 units fighting, the two switched every four seconds in one match: **51 → 67
fps**, median 18.3 → 14.5 ms, p99 52 → 41. `ow3Flags.noclips` turns it off in a running match. It
needs the crowd's program, so a phone and a card with 12 vertex attributes keep the shared poses.

### Blending in a crowd

A body between two clips is the dear one: its skeleton is nobody else's, so the page works out every
bone of it. With more than `BLEND_CROWD` (**50**, the developer's pick) units on screen only HEROES
blend; the rest cut from clip to clip, as our own rule and not the game's. The count costs nothing:
`RtsController.syncEntries` already passes every unit each frame and asks its model whether the camera
saw it last frame (`ow3OnScreen`). Buildings and the dead are not counted. A fade under way when the
line is crossed finishes. An illusion of a hero blends as the hero does. The portrait is a viewer of
its own and never hears of the crowd.

450 units fighting, 1080p, GTX 1650, switched every two seconds in one match: **167 → 195 fps**,
median 5.6 → 4.5 ms, p99 15.5 → 16.2 (noise). `ow3Flags.crowdblend` turns the rule off.

**Tried and taken out: the fades on the graphics card.** A pass into a float texture mixed each
fading body's joints with its new clip's and walked them down the skeleton, for `sd.vert` to read. It
drew the right picture (99.6 % of 268,150 bones within 0.1 of a world unit of the page's own) and was
no faster: median 5.2 → 4.8 ms, but p99 11.3 → 17.8 and 184 → 179 fps, because each clip's joints had
to be composed and sent up beside its skeletons.

### One that was tried at FULL quality and taken back out

The `forced`-means-two-things insight looks like it should pay off outside this mode as well. At
every quality setting, the sim writes a walking unit's position onto its instance, which calls
`recalculateTransformation` and so sets `forced` every frame for everything that moves — and
`forced` then walks past the `variants` test, so every node re-samples all three channels
including the ones whose clip says nothing about them. Recomposing the world matrices is what a
move genuinely needs; re-reading tracks that cannot have changed is not.

Asking a separate `resample` (the sequence-change kind of forced) instead was built and measured.
It is **exact** — the node world matrices come out bit-for-bit identical across 19 models, both
for a moving body and across a sequence change — and it is worth **nothing measurable**:
interleaved at 6× throttle with 257 units, old 66.8 / 66.1 / 72.2 ms against new 64.5 / 68.1 /
67.1, and the sign of the difference flips between runs.

The reason is worth keeping, because the estimate that motivated it (8–12% of CPU, read off
`getValue` and `slerp` in a profile) was wrong about WHICH nodes those samples belong to. Sampling
a node whose clip is silent is cheap — the lookup misses or the track is constant, and a default
is written. The expensive samples in that profile belong to the nodes that really are animated,
and those sample every frame either way. And the instances `forced` by a move are precisely the
UNITS, whose clips animate most of their skeleton; nothing that stands still (a building, a
doodad) is forced at all. So there was little to skip.

It was reverted rather than kept: the viewer patch is load-bearing, and a hunk that buys nothing
is a hunk somebody has to reason about later.

### The preset

`LOWEST_VIDEO` in [`src/data/options.ts`](../src/data/options.ts):

| Row | Set to |
|---|---|
| Model Detail | Low (level 1 everywhere, level 2 past the focus) |
| Animation Quality | Low (widget scan strided 4, poses sampled at 30 Hz, and the distance LOD) |
| Texture Quality | Low (2 mips dropped; reaches the NEXT map) |
| Particles | Low (×0.25) |
| Lights | Low (no omni lights) |
| Unit Shadows | Off |
| Antialiasing | Off (from the next match) |
| Resolution | LOWERED to 1280 × 720 by `withLowestVideo` — the prompt and the flag; never raised |

**Gamma, Vertical Sync, 4:3 Menus and Occlusion are not in it.** Gamma is the brightness of the picture
rather than a cheaper drawing of the same one, and a player on a dim panel needs it wherever they
set it; the other two cost nothing worth trading.

**They are ordinary values.** Each row shows what it holds and each can be raised again one at a
time — nothing greys, nothing is forced at apply time, and there is no mode to tick back off.

**What it is worth, measured** (when it was still the mode — the same rows and the same
animation path). Echo Isles, 6× CPU throttle in headless Chrome, interleaved off/on/off/on,
median frame time:

| Scene | Off | On | |
|---|---|---|---|
| Early game, 110 units — rungs only | 7.7 / 7.7 ms | 7.0 / 7.5 ms | −3…9 % |
| An army standing on it, 259 units — rungs only | 40.1 / 40.0 ms | 39.2 / 39.3 ms | −2 % |
| …the same army, with the shared POSE | 38.8 / 39.0 ms | 34.1 / 34.3 ms | −12 % |
| A mixed human army of 259, with the shared SKELETON | 63–79 ms | 33–45 ms | **1.8–2.0×** |
| …an army whose every model is shareable (Riflemen) | 54–74 ms | 18–30 ms | **2.4–3.1×** |

The first two rows are the panel's own rungs, and they are worth a few per cent: most of them are
idle bookkeeping and one shadow pass, and the texture rung does not reach a map that is already
loaded. The 259-unit row says it sharply — with the CPU throttled 6×, taking the unit and building
shadow passes away is worth under a millisecond of a 40 ms frame, so that is not where a weak
machine's time goes. Everything below the second row is the animation path, and that is where
the value is: the pose cache first, then the shared skeleton, which is what turns a
weak-machine frame from 63 ms into 29. **The substance of issue #161 is still the renderer work behind the flag**
— cheaper particles and ribbons (never none: Particles: Low still draws them, at lower
quality — the developer's rule), the fog overlay and the baked shadow layer
taking terrain-cull's runs (docs/terrain-culling.md), skinning off the main thread, single-pass
terrain, batching by texture — each of which the issue gates on its own Step 0 profile. Each
should land as a rung of the row it belongs to (a cheaper Particles: Low, say), not as a
switch over the panel.

## Occlusion — the game's, out of `UI\MiscData.txt`

[`src/render/occlusion.ts`](../src/render/occlusion.ts). This row used to be documented here as
"the x-ray silhouette a unit shows through a cliff", with no backend. That was wrong. The install
says what it is in its own [Occlusion] section (`OCCLUSION` in `gameplayConstants.ts`, checked by
`pnpm data:verify`): an occluder fades to `OccluderColor` = 128,255,255,255 (ARGB, so white at
half alpha) over `OccluderFadeTime` = 300 ms. What occludes is a per-type HEIGHT:
DestructableData `occH` (230 on every tree wall, 400 on the gates, 0 on barrels and stumps), and
unitUI `occH` on the 88 neutral buildings, which `BuildingsOcclude = 0` switches off.
`EnableOcclusion` is now real: Blizzard.j's CinematicModeExBJ turns it off for a cinematic and
back on afterwards.

What is OURS, each choice flagged in the file:

- **Plain doodads occlude too** (the developer's call). Doodads.slk has no `occH`, so a doodad's
  height is its model's bind-pose box.
- **The test is one ray per unit.** It runs from the middle of the unit's own box to the camera
  and is checked against the prop's box, turned and scaled with the prop and narrowed to 0.7 on X
  and Y (a canopy is round). A prop the line only grazes stays solid, which is what "discreetly"
  asked for.
- **Units only, and only ones this machine can SEE.** Buildings don't count, nor does anything in
  the fog, in a mine or in a hold: a tree fading over an enemy in the fog would be a scout. The SIM
  says what a building is: a map-placed neutral one has no drawn footprint, and asked by that
  Founders of the North's obelisk, standing in a fountain, kept the fountain faded for ever.
- **A WALKABLE prop never occludes.** A bridge deck is under the unit standing on it.

The fade does not ride the vertex colour. The fog pass, the harvest blink and a spell's target tint
all rewrite that colour, and each would put a tree back solid mid-fade. So the viewer patch keeps a
second per-instance multiplier, `ow3Fade` (modelinstance.js), which `isFaded()` and the SD batch's
`u_instanceAlpha` both include. A faded prop is drawn as ONE pane, after the translucent pass and
the fog veil (`Scene.ow3RenderFadedProps`): its solid body goes into the depth buffer first, then it
is blended over that. On the ghosted-unit path it used to take (blended, no depth write) everything
authored INSIDE the prop came through, such as the square water planes in a fountain's stone, and
the veil dimmed it a second time over its own fog tint. Drawn last, it hides nothing that glows
behind it. The cost is a glow in FRONT of a faded prop, which the prop half covers. The test runs at 20 Hz on a grid of the props' footprints, and
measured 0.04–0.07 ms per run with 30 units on Echo Isles' 2,278 occluders. It is on by default.
A store written before it had a backend has its `occlusion` dropped once (the `occlusionOn` marker
in `saveOptions`), because the OK button, the weak-GPU prompt and Low Performance Mode all wrote
"off" while the row did nothing.

## Model Detail — our own levels of detail

[`src/render/modelLod.ts`](../src/render/modelLod.ts). WC3's rungs chose between authored models
of different complexity. An SD MDX carries one mesh (a geoset's `lod` field is a Reforged
addition), and nothing in the install ships a low-detail twin. So the levels are MADE, once per
model as the match's world viewer loads it, by meshoptimizer's simplifier (MIT). It collapses
edges under a hard error bound, measured against the model BODY's bind-pose diagonal, and returns
a shorter INDEX list into the same vertices. The viewer patch appends those lists to the model's
element buffer (setupgeosets.js), and a geoset draws one when asked (geoset.js). The SD batch picks
the level from the instance's DEPTH, the distance the scene already computed to sort by
(batchgroup.js `ow3LodLevel`). Because the vertex buffer is untouched, skinning, UVs, team colour
and the shared-skeleton path are the authored ones at every level. Each level is simplified from
the one before it, so a farther model never keeps more of its shape than a nearer one.

Five guards keep a level from breaking a model. The first two were found on a custom campaign's
Khadgar (Warcraft: the Beginning), whose cape went hollow and whose feet came and went as he walked:

- **Binding seams are locked.** The bound is measured in the BIND POSE, but a unit is drawn
  animated. An edge between two vertices on different bones is short in the bind pose and any
  length once the bones part, so collapsing it is a tear that the bound never priced. Every vertex
  whose triangles reach another binding (its matrix group, or an HD model's bones and weights) is
  handed to the simplifier as LOCKED (`bindingSeams`). Only the inside of one rigid piece is
  simplified, and that piece moves as one, so the bind-pose error holds in every pose.
- **The size is the body, not the glow.** A hero's team glow is a flat plane several times its
  width: 311 units under Khadgar against a 209-unit body, and 475 against the Archmage's 287.
  Boxing it in loosened every hero's tolerance 1.5–2.2×. The size leaves out the geosets flagged
  Unselectable (selection flag 4), which is what those planes are. `model.ow3Aabb`, the box the
  occlusion test reads, still holds everything.
- **The size is the body as it STANDS.** A model also carries geosets that one clip alone shows:
  a building's construction scaffolding, a card or a debris mesh faded in by a Birth or a Death.
  They widen the bind-pose box too. The Orc Watch Tower's box is 741 units against the 375 of its
  Stand clip, so its far level could move a vertex 15 units, and its legs (about that thick)
  collapsed: a roof floating over the ground in the orc prologue. The first Stand clip's own
  extent (`Sequence.ow3Diagonal`) therefore CAPS the size; it never widens it.
  `tools/tests/render-model-lod-test.cjs` pins the tower's legs at the far level.
- **A cut-out texture may not slide.** A collapse that keeps the shape still moves the picture on
  it, and where the picture is cut out by its alpha that is a hole. Founders of the North's haystack
  (`LOhb`) kept its outline and lost 36 % of what it draws, and it tore and healed as the camera
  moved, because the level changes at the focus. So a geoset whose first layer is not opaque hands
  over its texture coordinates, weighed by how many world units one unit of texture covers
  (`texelDensity`), and the level's one tolerance holds the picture too. An opaque geoset does not:
  a slide there only smears, and pricing it everywhere kept 96 % of all triangles at the far level.
- **A level keeps 90 % of its geoset's surface** (`MIN_SURFACE`), or the level before is drawn. A
  thin piece can collapse onto its own axis inside the bound, as the city buildings' timbers did.

The last two were found by drawing 1,142 stock models at each level from the game's own angle and
counting the pixels that went missing: 53 had a visible gap at the far level before, 4 after (rubble).
The far level keeps 88 % of all triangles for it instead of 71 %, the near one 94 % instead of 88 %.

| Level | Aim | Error bound | Where |
|---|---|---|---|
| 1 | 50 % of the indices | 0.75 % of the model's diagonal | Medium: past the focus. Low: everywhere |
| 2 | 25 % | 2 %, with `Prune` | Low: past the focus |

The distances are in camera distances, rescaled every frame (`aimModelLod`), so a zoom keeps the
same part of the screen at each level. A portrait and a menu backdrop never use levels (`viewer.ow3Lod`
is set on the world viewer only).

**What it is worth, measured, is modest.** Warcraft III's models are already low-poly: a Footman
is 372 triangles, a summer tree 53, and a Town Hall 3,220 over 36 geosets. An error bound that
does not visibly move a silhouette therefore takes 10–40 % of the triangles and almost never a
whole geoset. On Echo Isles with a crowd at the hall (77 models on screen, 24,418 triangles),
Medium drew 96 % of the triangles and Low 80 %, before the last two guards took part of that back. This saves vertex work on the GPU and no draw
calls. The CPU's share of drawing is per draw call, and the big CPU items are the node walk and the
fog, so this is a rung for a weak GPU's vertex stage. Do not quote it as a frame-time win without
measuring one.

**A trap that cost three models.** The hook runs inside the viewer's model load, so a throw there
means the model does not load at all. `Prune` can take level 1 below level 2's target, and the
simplifier ASSERTS when a target is longer than its input. The Workshop, the Lumber Mill and the
Gryphon Aviary failed to load until the target was clamped. The hook also catches, so any later
failure leaves a model drawn as authored rather than missing.

## Two traps

**A terrain tileset is an ATLAS, so it must keep its mips.** An "extended" tileset is four
variations side by side in one image — that is exactly what the ground shader's `u_extended`
test (`width > height`) is asking about. An atlas has no padding between its cells, so every mip
level down blends further across their borders; promoting a coarse level to level 0 painted a
**dark seam around every terrain tile on the map**. Wide images are therefore exempt from the
drop. Nothing is lost by it: the memory is in the hundreds of unit and doodad skins, and those
are square.

**Animation Quality cannot STRIDE the skeletons on the per-instance path, and that is not an
oversight.** (Every rung now takes the shared pose path above instead, where the position is not
in the bones — which is exactly what lets Low's distance LOD skip a far unit's refresh.) The expensive
half of animating a model is the node walk and the per-instance bone-texture upload — and the sim
moves a unit by writing its position onto the instance, with the bone matrices carrying that to
the screen. An instance whose animation is skipped is an instance that **stops moving**. So what
is strided is the part that is pure idle bookkeeping: `map.update()`'s walk over every doodad and
every map-placed unit (3 300 trees on Twisted Meadows) asking whether a stand clip has run out.
The water roll in that same call is stepped by hand on the frames the scan skips, or the sea runs
at a quarter speed on Low.

## Where the settings reach the vendored viewer

Texture Quality and Particles are both read from inside mdx-m3-viewer, which is JavaScript we do
not own and cannot import our modules into. They travel on one global, `__OW3_VIDEO__`, whose
shape is `VideoBridge` in `videoQuality.ts`; the two hunks that read it live in
`patches/mdx-m3-viewer@5.12.0.patch` (`viewer/handlers/blp/texture.js` and
`viewer/handlers/mdx/particleemitter2.js`) and name it. Model Detail rides it too: `modelLod`
(the two depths, read by `batchgroup.js`) and `lodBuild` (the simplifier hook `setupgeosets.js`
calls). Occlusion does not, because its fade is per INSTANCE (`ow3Fade`). After editing that patch, restart the dev
server and delete `node_modules/.vite`, or Vite serves the pre-patch bundle (AGENTS.md).

**When each takes effect.** Particles, Unit Shadows, Lights, Animation Quality, Model Detail,
Occlusion and Gamma are live (the levels are built for every model whatever the rung, so Model
Detail only chooses among them)
— the Options screen applies the working copy on every change, so the scene behind the panel
follows the dropdown. **Texture Quality is read as a texture uploads**, so it reaches the next
map rather than the one on screen.

## Gamma reaches the whole screen

WC3's gamma is a HARDWARE ramp, so it lifts the menus, the console and the world alike. Ours
was hung on the world canvas (`#map`) alone, which made the slider look dead: the Options screen
is a menu, there is no world under it, and nothing on screen moved as it was dragged. It now
sits on the ROOT element (`html { filter: var(--ow3-gamma, none) }` in style.css). That is the
one element a `filter` does not turn into the containing block of everything fixed under it —
CSS Filter Effects 1 exempts "the document root element" by name — so the trap that kept it off
the page (ui/stage.ts) does not apply; checked in a match, the HUD box is unmoved at 1600×900.
It is still installed only off the middle (50), so a player who wants the picture untouched pays
no pass for it. The DEFAULT, though, is **46** (exponent ~1.06) — the developer's pick, read off
a screenshot of the panel: the thumb a little to the right of the FDF's own `GammaNotch` "1.0",
which 1.30.4 draws 0.077 into the 0.260 slider (~30), not at its middle. It is FORCED once over
every store written before it (`gamma46` in `loadOptions`, the `computerPlusOn` pattern),
because OK writes every row and a stored 50 says nothing about whether its player ever touched
the slider.

## Renderer (desktop app only)

The row above Resolution, **"Renderer:"**, is OURS — 1.30.4 draws with Direct3D and either
starts or does not. Each rung is a set of Chromium LAUNCH switches, so like Vertical Sync the
SHELL keeps it in `settings.json` (`electron/main.mjs` `RENDERER`), OK offers to relaunch (one
question when Vertical Sync changed too, `RESTART_BOTH`; the Mods list joins it, `RESTART_ALL`), and a browser tab shows the row greyed
at WebGL.

| Rung | Switches | What it is |
|---|---|---|
| **WebGL** (default) | none | Chromium's choice: the GPU it trusts, or since Chromium 139 NO WebGL at all. |
| **Software** | `disable-gpu` + `enable-unsafe-swiftshader` | SwiftShader, FORCED — every pixel on the CPU. Works anywhere, a few fps in a match on a Core 2 Duo. |
| **Experimental** | `ignore-gpu-blocklist` | The GPU Chromium refuses (the T500's GM45 on Mesa crocus), used anyway. |

The Software pair was checked against Chrome 158 on a working GPU: the two together report
"SwiftShader driver", `disable-gpu` alone leaves no WebGL, and `enable-unsafe-swiftshader` alone
only PERMITS the fallback (the old no-WebGL screen's `softwareGl` switch, which a store still
carrying it is migrated from).

**A player must always be able to get the game running again without hunting for a file**, and
Experimental is the rung that can take the window down. Two doors cover it:

- the probe fails (a missing feature, or a GPU process Chromium gave up on): the no-WebGL screen
  says the Experimental renderer failed and offers **Restart with Software Rendering**;
- the launch never reaches the menu at all (a hang, a crash, a black screen the player quits):
  every Experimental launch is written down as on TRIAL (`rendererTrial`) and cleared only when
  the main menu is up and drawing (`ow3:renderer-ok`, main.ts `showMenu`). A launch that finds
  the trial still open goes back to WebGL, writes that into the file, and tells the no-WebGL
  screen so it can say why.

And the file is the last resort: `renderer` is written into `settings.json` BY NAME on every
launch (`"webgl"`, `"software"` or `"experimental"`), so it is there to edit by hand.

## Graphics Card (desktop app only)

The row under Renderer, **"Graphics Card:"**, is OURS: which of a laptop's two cards draws the game.
It is a launch switch, so the shell keeps it (`graphicsCard` in `settings.json`) and OK offers to
relaunch. `electron/graphicsCard.mjs` holds all of it: what there is to choose, the switches, the
trial. **Automatic** is the default and is what every launch did before the row. A machine with one
card has nothing to choose, so the row is greyed there, as in a browser tab.

| System | Dedicated | Integrated |
|---|---|---|
| Windows, macOS | `force_high_performance_gpu` | `force_low_power_gpu` |
| Linux | `use-angle=vulkan` + `enable-features=Vulkan,DefaultANGLEVulkan,VulkanFromANGLE` | nothing: it is the ordinary launch |

The Windows and macOS pair is Electron's documented one and has not been measured by us. The Linux
row was found by trying (Electron 44, X11, Radeon 680M + RTX 3050, driver 580): the two Electron
switches are ignored, `__NV_PRIME_RENDER_OFFLOAD` with `__GLX_VENDOR_LIBRARY_NAME=nvidia` and
`DRI_PRIME=1` each leave NO WebGL, and `use-angle=vulkan` alone loses the context. With all three
Vulkan features ANGLE takes the dedicated card by itself. Chromium has no Vulkan in a Wayland
window, so `"displayBackend": "wayland"` greys the row, and so does the i386 AppImage.

Measured on that laptop, 32 Orcs against 32 Humans on screen, 165 Hz panel, Resolution 1920x1080:

| | AMD (Automatic) | NVIDIA |
|---|---|---|
| a base, 32 units | 161-165 fps, chip at 99 % | 164-165 fps, card at about 50 % |
| the fight, 2560x1440 window | 95 fps | 130-137 fps |
| the fight, 1920x1080 window | 117 fps | 145-163 fps |

One NVIDIA run of four sat at 1 fps until the fight began and then ran normally; an empty shader
cache did not bring it back, and the cause is not known.

**Precision is real there.** Through Vulkan the NVIDIA driver honours GLSL's precision hints, which
desktop OpenGL ignores. A sampler with no precision is `lowp`, so the bone matrices read through one
came back rounded to 16 bits: 300.123 read as off by 0.122 (steps of 0.25), against 0.000 with
`highp`. The Warden and the Tree of Life jittered by one or two pixels on a still camera (0.4.97).
So every sampler a VERTEX shader reads says `highp` (`render-shader-precision-test.cjs`), and so
does a fragment shader whose texture coordinates span the whole map. A screenshot taken on
OpenGL cannot show this; phones honour the hints too.

**A card that does not work undoes itself.** A new choice is on trial (`graphicsCardTrial`) until
the main menu is up: a launch that never got there sends the next one back to Automatic, and a page
that finds no WebGL on a chosen card goes back and restarts at once. A card that has worked is not
tried again, so closing the game while it loads costs nobody his choice.

The Video panel was full before this row, so it SCROLLS now, in the Gameplay panel's own box.

## Vertical Sync, and the 300 fps cap (desktop app only)

The panel's last row, **"Vertical Sync"**, is OURS: 1.30.4's panel has no frame-rate or vsync
row. It is **on by default**. In the desktop app it is a Chromium LAUNCH switch
(`disable-gpu-vsync` + `disable-frame-rate-limit` in `electron/main.mjs`), so the choice is kept
by the SHELL, in its own `settings.json`, which is read before the window exists — the page's
localStorage is read far too late for it. The Options screen asks the shell for the saved choice
when it mounts (it wins over localStorage). On OK with the box changed it saves the choice to the
shell first and then asks `VSYNC_RESTART` in the menus' own Yes/No box: **Yes relaunches the
game** (`ow3:relaunch`), No keeps the choice for the next launch. A browser tab keeps the
browser's own vsync and no page can turn it off, so there the box is shown ticked and greyed.

**Why not live.** Nothing in Electron changes vsync on a running window: `setFrameRate` is for
offscreen rendering only, `commandLine.removeSwitch` does not reach a GPU process that is already
running, and restarting the GPU process to re-read its flags loses every WebGL context the game
holds. A live "vsync" that capped the page at the display's refresh rate was rejected: it matches
the rate but not the phase of the refresh, so it judders, and on by default it would have been
what every player got. The relaunch is safe because Options is only reachable from the menus. An
AppImage relaunches `APPIMAGE` rather than `execPath`, which sits inside its own squashfs mount.

Why a player would turn it off: a vsynced page is at least a refresh behind the hardware pointer.
With it off the page caps itself at **300 fps**, and that number is OURS.

Chromium has no "uncapped, but no faster than N" switch, so [`src/render/frameCap.ts`](../src/render/frameCap.ts)
patches `requestAnimationFrame` itself. That way every loop and poll in the page sees a 300 Hz
display, with no call site that has to remember the cap. The trap in it cost a run: with the
limit off, **a real frame that draws nothing is followed by a ~16 ms pause**. A cap that polled
real frames until one was due therefore held a match at ~110 fps. The cap sleeps on a timer
instead, and every real frame it asks for runs the batch. Measured on Echo Isles in a
1280×720 window: 144 fps with vsync on, ~530 uncapped, 301 capped.

The reticle and the tinted hover hand are real `cursor:` images for the same reason
(`overlayCursor` in `mapViewer.ts`). A DOM element moved to the pointer trails it by a frame or
two at any frame rate. The pulse is 8 baked frames stepped on the wall clock, and Chromium re-reads
a changed `cursor:` without the mouse moving.

The CARRIED ITEM is the exception, on purpose: it is DOM again (`updateCarriedItem` /
`placeCarriedItem`, moved on pointermove as well as on the frame). As one composed cursor image it
did not trail, but every right-click on an item built a fresh canvas plus its dozen edge crops and
wrote them into a custom property on `<body>` — a whole-document style recalc — and the pick-up
hitched visibly. The reticle and the hand are baked once and reused, so they do not pay that.

Chromium refuses any cursor over 32 px whose rect reaches outside the viewport and moves to the
next list entry, and the bottom inventory row sits ~5 px off the bottom edge. So
`cursorImageValue` lists EDGE CROPS between the image and its ≤32 px twin, 8 px apart per side.
Near an edge the cursor looks clipped rather than shrinking (63×53 → 45 → 37 → 29 approaching
the bottom). The plain gauntlet (`cursorValue`) goes through it too: with only the twin behind it,
the hand dropped from 40 px to 32 along all four edges of the screen. An image up to 48 px has crops
for the corners as well, so the shrunken twin is only ever seen on a bigger one. To measure it, use Electron's `cursor-changed` in a **frameless** window: a framed
test window on this desktop hides ~25 px of the page that `innerHeight` still counts, and every
edge reading comes out wrong by exactly that.

## 4:3 Menus

**What the real client does.** Checked against 1.30.4 itself (run under Wine, launched at
1920×1080 with `reswidth`/`resheight` set in `HKCU\Software\Blizzard Entertainment\Warcraft
III\Video`): the main menu and the Single Player Profiles screen fill the **middle 1440×1080**
and the rest is black. The glue is never widened — it is drawn in the 4:3 box its FDFs and chrome
models are authored for. OpenWar3 spreads the menus to the window's edges by default instead,
and `src/ui/widescreen.ts` takes up the extra width (issue #151). This row is the way back to the
original. It is **off by default**, so nobody's menus change shape under them.

A second detail from the real client: the same registry key carries `fixedaspect` (0), and the
shipped `OptionsMenu.fdf` has a `FixedAspectRatioCheckBox` row commented out ("Disabled for 1.29,
needs some work") with the string `COLON_FIXED_ASPECT_RATIO`. Nothing says what that row would
have fixed, and this one fixes only the menus, so the string here is ours (`MENUS_4_3`, "4:3
Menus").

**Not the match.** The match keeps the stage's own aspect (`src/ui/stage.ts`), which is what
1.30.4 does with a match too. Both halves of the switch stand down while `body.in-game` is set:

- **The box** is CSS: `body.menus-4x3:not(.in-game)` puts `#ui` and `#menubg` in the largest 4:3
  box the window holds, on black. This is the rule a window narrower than 4:3 already got. It
  needs its own pair of lengths, because out of a match on a wide window `--stage-w` is the 16:9
  one.
- **The aspect** is `windowAspect()`, which reads the box's aspect while the switch is on.
  `widescreen()` asks it, so the chrome stretch, the button widths and the map-info nudges come
  out at their 4:3 value (none) without anything else knowing the row exists.

**Live.** `applyVideoOptions` calls `setFixedMenuAspect`. That toggles the class and fires a
`resize`, because the FDF screens re-fit on `resize` and a class change does not fire one. So
ticking the box re-lays the Options screen the player is looking at, the way Gamma previews
itself. The F10 panel has no such row: nothing in a match is a menu.

**Where it sits.** The panel has no height left, so the row SHARES the Vertical Sync row and
stands in the pulldown column. Its box is anchored off `OcclusionBackdrop` (0.012 in, the
pulldowns' own text inset, and 0.00275 up — the Vertical Sync box's top, which sits 0.0185 under its label). It is not anchored
off the Vertical Sync box, because the gap between the two columns is a label's text width.

**The two panels at 4:3.** With the chrome at its authored width, the right panel's left rail
lands ON the left panel's right rail on the LAN screens (`BattlenetCustom` chrome) and Custom Game
(`SinglePlayerSkirmish`). `RIGHT_SQUEEZE_43` in `src/render/menuScene.ts` draws those screens'
right layer at 0.975 of its width at 4:3 (blended back to 1 by 16:9, where they already stand
apart). The layer is right-anchored, so that pulls its left edge in and leaves a gap of a few
pixels. The value is ours. It changes between one screen's Death and the next one's Birth, so it
never jumps on screen. The Single Player screen's profile name had the same problem the other
way round: its 0.016 nudge was measured at 16:9 and is now blended to 0.002 at 4:3
(`NAME_NUDGE_43`).

**The loading and score screens** are boxed with the menus, on the developer's call (neither was
checked against the real client). They share `#loading-layer`, outside `#ui`
(docs/loading-screens.md), so the rule is on that layer and is NOT gated on `.in-game`: a load
straddles that class. Both pictures measure their own element, so they lay out at 4:3 by themselves.
The bars are the canvas's own `box-shadow`, because the match is built underneath a load and body's
black is behind it, and it has to be the canvas's because its `hidden` is what says a picture is up.

## Verifying a change

`tools/tests/sim-options-test.cjs` (run by `pnpm sim:test`) pins the applier: every rung's number,
including that an unknown value from an older or hand-edited store falls back to the default
rather than putting a junk string into a ladder — and, for the lowest-settings preset, that it
sets every row in its table, lowers but never raises the resolution, leaves gamma alone, names
only keys the Video panel has with values those rows actually offer, reaches both `?lowperf`
doors, and migrates an old ticked Low Performance box once. Everything else here is visible, so screenshot
it — `?dev&map=EchoIsles&ai=easy` with the options seeded into `localStorage` before the boot
navigation is the whole test.
