# Performance research log — the low-performance work, and what of it belongs everywhere

A running ledger of the issue #161 performance effort: what was measured, what landed, what was
tried and taken back out, and what is still on the list. It exists for two reasons.

1. **So the measurements outlive the session that took them.** Every number here was taken the
   same way — Echo Isles, a scripted army, 6× CPU throttle in headless Chrome, and A/B pairs
   INTERLEAVED in one page wherever a runtime switch made that possible. That last part is not
   fussiness: this box is shared with the developer's own browser, and cross-run comparisons
   drifted by up to 20% while interleaved ones repeated to within noise. A number here without an
   interleaved pair beside it is a weaker claim, and says so.
2. **So the full-quality question can be asked properly later.** Some of this work is a QUALITY
   TRADE and belongs behind the Low Performance Mode flag for ever. Some of it is EXACT — it
   computes the same answer with less work — and exact work has no business being gated on a
   setting. The table below keeps that distinction per change, because it is the thing a later
   pass over full quality needs and the thing that is easiest to lose.

Read [`docs/video-options.md`](video-options.md) for what the mode IS and
[`docs/perf-logging.md`](perf-logging.md) for how to take these measurements.

## The ledger

| # | Change | Kind | Measured | State |
|---|---|---|---|---|
| 1 | The Video-panel row, forced at apply time | plumbing | — | landed `5d7c536` |
| 2 | **Shared pose cache** — one sampled pose per (model, clip, 1/30 s) | **trade** (30 Hz clips) | −12% | landed `76a424e` |
| 3 | **Shared skeleton** — instance-local bones, `u_instance` in the shader | **trade** (rides on 2) | 1.8–2.0× mixed, 2.4–3.1× all-shareable | landed `f631b4d` |
| 4 | Billboarded subtrees redone per body | exact (enables 3 for 21/69 models) | +16–29% of the low-perf frame | landed `077faa1` |
| 5 | Skip re-sampling when the body only MOVED | **exact** | nothing — sign flips between runs | **reverted** `bde87a9` |
| 6 | **Target-flag cache** — `targetFlagSet`, one Set per ability row | **exact** | **−23% low-perf, −26% full quality** | landed `11fb8de` |
| 7 | Overlay canvas box read on RESIZE, not 3×/frame | **exact** | `sim.overlays` 4.46 → 0.48 ms | landed |
| 8 | The game frame's box likewise (`syncFrame`) | **exact** | `getBoundingClientRect` 4.0% → out of the profile | landed |
| 9 | A coarser pose bucket (30 → 15 Hz) | trade | nothing — sign flips between pairs | **not taken**, knob kept |
| 10 | **Autocast search: flat ordered list + axis reject** (`AutocastScan`) | **exact** | search 6.71 → 4.57 µs (1.47×), scan alone 2×; frame ~1–2% (noise floor) | landed |
| 11 | `upgradeBonuses` cached per (owner, type) (`UpgradeBonusCache`) | **exact** | 1.02× the whole headless step (120 units); below the frame's noise floor | landed |
| 12 | **Fog pass doodad table** (`FogWidgetTable`) — flat arrays, objects opened only on a state change | **exact** | pass 7.1 → 1.2 ms (5.9×); **frame −9%** (69.4 → 63.3 ms) | landed |
| 13 | Icon warmer: the player's own icons forced, the rest idle-only | scheduling (same pixels; only WHEN an icon is decoded) | ~3.4% of CPU for ~5 min → nothing after the first 30 s | landed |
| 14 | Unit placement: one `setTransformation`, none when unchanged (`PlaceInstance`) | **exact** (keeps `forced`) | `syncEntries` 3.9 → 3.4 ms (−13%); frame below noise | landed |
| 15 | Minimap fog read as one lattice (`MinimapFogGrid`, `VisionMap.statesAtGrid`) | **exact** (pixel-identical) | `drawDots` 2.6 → 2.2 ms (−15%) | landed |
| 16 | **Own-clock (global-sequence) nodes redone per instance** — the Knight and the Town Hall share their skeletons | **trade** (rides on 2–3; per-instance path matched to ≤0.001) | **standing army 61.5 → 43–44 ms (−29%)**; fight neutral | landed |
| 17 | Sight footprints also shared by POSITION, LRU-capped (`SightStamps.shareCells`) | **exact** | fight: casts 3–5× fewer, fog rebuild −47% (~3% of CPU) | landed |
| 18 | A* heap: typed arrays + hole sifts (same pop order) | exact | nothing — 1174 vs 1179 ms, identical paths | **not taken** |
| 19 | Shared poses are opt-in PER VIEWER — only the match world shares | fix (review) | the menu backdrop animates at full rate again | landed |
| 20 | **Jam re-plans capped at 2,048 expansions** (`JamReplan`) | **gameplay** (a search that would have arrived between 2,048 and 8,192 now waits instead) | fight: A* expansions **−43%** (12.5M → 7.1M), headless step −20%; damage dealt and units engaged unchanged | landed |
| 21 | Chase tolerance scales with distance (`ChaseDrift`) | **gameplay** fix (followers stuck at an obstacle) | six followers behind a wall: last arrives 44 s, was 77 s; detours asked 201 → 17 | landed |
| 22 | `retryFreedGoal` takes the jam cap too (may still escalate) | **gameplay** (as row 20) | a further −4.4% expansions (7.10M → 6.79M); outcome flat | landed |
| 23 | A back-off after a failed MEND (wait doubling per failure in a row) | gameplay | nothing — 2 searches saved of 3,160: a failed mend is followed by progress or a new route, almost never by another | **not taken** |
| 24 | A lower cap on the mend itself (2,048 → 1,024 / 512 / 256) | gameplay | −11% / −16% / −24% expansions, but units engaged slipped in every arm (495 → 479 / 485 / 469 of 540) and a mend that WORKS costs up to 2,027 here (p99 1,544), 300–3,000 at a real choke | **not taken**, knob kept (`RepairBudget`) |
| 25 | **Pose cache: byte budget + LRU eviction** (`OW3_POSE_BUDGET`, per viewer) — the count cap only ever cleared once | **fix** (leak) | Test of Balance replay, 18–20 min: 94–108 → 179–180 fps, animation 4.5–5.1 → 2.7–2.8 ms, heap 4.1 → 1.3 GB | landed |
| 26 | **Steady clips** — corpses past their fall at 15 Hz, looping effect models at 30 Hz, frame snapped to the step (`steadyPose`) | **trade** (a rotting body and an aura's loop step) | scene update −17 to −30 % late in the same replay | landed |
| 27 | **Cross-fades on the shared path**, billboards and object nodes off the walk (`ow3FadeSkeleton`, `ow3RedoNodes`) | exact (≤0.0002 world units) | 500-unit fight, GTX 1650, 1080p: **36.7 → 54.6 fps** | landed |
| 28 | **Bodies drawn as a crowd** (`mdx/ow3crowd.js`): one bone texture, one instanced draw per part of a model | exact, but for where glows of different bodies cross | the same fight: 1,750 → 49 draws, **58 → 74 fps** | landed |
| 29 | **The rules 20 times a second**, bodies drawn between steps (`src/game/simRate.ts`) | **trade** (what is drawn is up to one step, 50 ms, behind) | the same fight, interleaved with row 28: 78 / 84 → **110 / 104 fps**, median frame 13.0 / 12.0 → 7.4 / 7.9 ms, p99 31 → 21–25 ms | landed |
| 30 | **Walks over things that cannot have changed**: the map asks only the doodads whose clip ran out for a new one (`Doodad.ow3WantsClip`), the off-camera pass visits only what keeps time (`Cell.ow3KeepsTime`), worn art and spheres are looked for on the frames a step landed (`followBuffFx` between) | exact (every frame of a live fight against the full walk: same keys, places and turns); art on a unit that changes form or team colour can follow a step, 50 ms, late | the same fight, interleaved with row 29 three times: 166 / 156 / 148 → **190 / 177 / 186 fps**, median frame 5.2 → 4.4 ms, p99 15.8 / 16.3 / 18.6 → 15.0 / 15.3 / 15.0 ms (both faster than row 29's own runs, which were measured at another time: compare within a row) | landed |
| 31 | **A search for a spot bodies stand on ends where nobody can stand nearer** (`PathSearch.nearestStanding`, `PathFloor`), and an attack-move given to a unit already in a fight plans no road (`issueAttackMove`): a map's script says it to its whole wave in one step, every two seconds | exact for the search (1,500 random scenes, route for route, `sim-path-floor-test.cjs`); the order skips a road the same step threw away | with row 32 | landed |
| 32 | **Footprints and blood go out one draw per SplatData row**, at the head of the translucent pass (`Scene.ow3DrawSplats`): a Spider's eight feet are eight emitters | same picture; prints are now always under a glow, never over one standing behind | 200 Spiders round Test of Balance's pillar, 1080p, old and new in turns: 37 / 41 → **90 / 88 fps**, p95 61 / 55 → 20 / 20 ms, p99 183 / 172 → 28 / 29 ms. Searches were 38 % of all time and are 5 %; effect draws 1,569 → 22 | landed |
| 33 | **Only heroes blend their clips with more than 50 units on screen** (`BLEND_CROWD`, `RtsController.crowded`): a blending body is the one whose every bone the page still works out | **trade** (soldiers cut from clip to clip in a crowd; the developer's pick) | 450-unit fight, 1080p, switched every two seconds: 167 → **195 fps**, median 5.6 → 4.5 ms. Blending on the graphics card instead was built, drew the right picture and was no faster (docs/video-options.md, "Blending in a crowd") | landed |

**Rows 6, 7, 8 and 12 are the point of this file.** All three are exact, all three were found while
chasing the low-performance frame, and all three help full quality as much as they help the mode —
row 6 is the largest single win of the whole effort and is not a rendering change at all.

## The final comparison — Normal vs Low Performance Mode

Measured on `f42bf10`, Echo Isles, 287 units, the mode flipped back and forth through the REAL
F10 → Options → Video panel three times in one match (so each pair is interleaved and machine
drift cancels). Median frame time, with p90 in brackets:

| Scene | Normal | Low Performance Mode | |
|---|---|---|---|
| Armies FIGHTING, 6× CPU throttle (weak machine) | 85.9 ms · 11.6 fps (p90 ~106) | 64.7 ms · 15.5 fps (p90 ~76) | **1.33×** |
| Army STANDING, 6× throttle (sim frozen — the part the mode touches) | 42.0 ms · 23.8 fps | 26.5 ms · 37.7 fps | **1.58×** |
| Armies FIGHTING, no throttle (the dev box) | 11.0 ms · 91 fps | 4.8 ms · 208 fps | **2.29×** |

The three numbers disagree for a reason, and the reason is the whole of what to do next: **the
mode cuts per-FRAME work and leaves per-SIM-STEP work alone.** The sim ticks at a fixed rate, so
on a fast machine most frames carry no sim step at all and the frame is nearly all animation and
drawing — which the mode more than halves (2.29×). On a throttled one each long frame carries
several sim steps, the sim is the biggest share of it, and the mode's ratio shrinks to 1.33× in a
fight. Freeze the sim and it comes back up to 1.58×. So on the weak machine this is for, **the
ceiling is now the simulation**, and only EXACT sim work (identical results, less work — the
sim must stay deterministic) can raise it.

The p90 moved more than the median in every row — frames got more even as well as faster.

These ratios are Low against TODAY's Normal, which is itself faster than it was: rows 6–8 are
exact and ungated, so Normal got them too (row 6 alone was −26% at full quality).

## Where the frame goes now

Echo Isles, 287 units with both armies fighting, 6× CPU throttle, Low Performance Mode ON.
`sim.overlays` is row 7's; everything else is as of `11fb8de`.

| phase | before the effort | now |
|---|---|---|
| anim | 45.1 ms | 31.8 |
| sim | 54.0 (at 287 units) | 25.9 → ~21 with row 7 |
| render | 11.6 | 9.2 |
| fog | 4.7 | 6.4 |
| (unaccounted) | 12.3 | ~17 (88% of the whole frame is JS — see below) |

Top self-time after row 7, as a share of all CPU:

- animation ≈ 27% — `recalculateTransformation` 7.3, `updateNodes` 7.2, `getValue` 3.3,
  `ow3ComposeObjectNodes` 3.0, `fromRotationTranslationScaleOrigin` 2.7, `slerp`, `multiply4`
- `revealLineOfSight` 4.7% (the fog raycast — `SightStamps` already caches across viewpoints)
- `autocastTarget` 4.6% (the SCAN now, not the legality test under it)
- `fogWidgets` 4.4% (ours — a 10 Hz sweep over every doodad on the map)
- `(program)` 15.5%, and an `(unaccounted)` phase of ~17 ms that has since been SPLIT and holds
  nothing worth chasing — see the list below

## The rules off the page's thread

A match played alone runs its rules in a worker (docs/rules-thread.md, with the figures): a 450-unit
fight went from 43–61 to 93–109 frames a second. Exact work, no trade in the picture; it costs
about 450 MB, and it is separate runs that were compared, not interleaved ones.

## The icon warmer's canvases

The background icon decode (`warmIconCache`) drew each icon to a canvas and asked for its PNG. With
the graphics card busy, a GPU-backed canvas answered only after 60–80 ms: 15 frozen frames in the
first 15 seconds of a match on Echo Isles. `blpToDataUrl` now keeps that canvas in memory
(`willReadFrequently`), and the same run has no decode over 4 ms. *Exact.*

## Still on the list

Roughly in value order, with the kind marked, because that is what decides where each one lands:

- ~~A coarser pose bucket (30 → 15 Hz)~~ — **measured, worth nothing** (row 9). Once the SKELETON
  is shared too, a bucket is filled by one instance and replayed by every other, so halving the
  buckets halves a small share and changes nothing about what each instance still does for itself.
  `VideoBridge.poseBucket` keeps it a knob so the question can be re-asked cheaply.
- ~~**`fogWidgets` (4.4–5.8%)**~~ — **done** (row 12), and the cost was not where it looked. The
  pass runs at 10 Hz over every doodad (2,548 on Echo Isles). Timed back to back it cost ~0.3 ms
  (~1.8 ms at 6× throttle); timed IN PLACE during play it cost **7.9 ms** — the same work, four
  times dearer, because between two passes the ~2,500 widgets, their instances, their
  `localLocation`/`vertexColor` arrays and the WeakSet/Set/Map entries each one touched had all
  left the CPU cache. So the fix is a memory layout, not an algorithm: `FogDoodadTable` keeps
  each doodad's origin, fog radius, retired flag and LAST APPLIED fog state in typed arrays, the
  pass reads those and the vision grid, and it opens a doodad's objects only when its state has
  moved. The old pass's self-healing (it read every doodad's colour back, so an effect that took
  the colour over was undone once it let go) is kept by marking instead of reading: the only two
  other writers of a live doodad's colour — the harvest blink and the AoE highlight — add the
  instance to `fogRecheck`, and every hide of a doodad goes with a `removedWidgets.add`, whose
  size (like `doodadActors`', both only grow within a match) re-reads the retired column.
  **Verified** by running the old walk straight after each table pass with every doodad
  `setVertexColor`/`hide`/`show` counted: zero writes across 40 checks in a live fight, 12 across
  harvest blinks and one across a one-frame AoE highlight (the green trees come back to explored
  grey on the table's own pass), with a control — a colour written behind the table's back — that
  the counter does catch. That control is also the invariant's one edge: a NEW writer of a doodad's
  colour must add to `fogRecheck`, or the tint it leaves behind is not undone. Interleaved at 6×:
  pass 7.1 → 1.2 ms median, whole frame 69.4 → 63.3 ms in all four pairs.
  **Harness trap found on the way:** `import("/src/render/mapViewer.ts")` from the page loads a
  SECOND copy of the module in Vite dev (the app's copy carries a version query), so a switch
  flipped on it switches nothing — the first A/B read "no difference" for exactly that reason.
  Import the URL the app actually loaded: `performance.getEntriesByType("resource")`, and prove
  the switch bites with a control before trusting a null result.
- ~~`autocastTarget`~~ — **done as far as it safely goes** (row 10). The profile put `tickAutocast`
  at 7.1% of ALL CPU — ~40% of the whole sim step — because every idle caster with autocast on
  rescans every unit on the map every step. The search now walks a flat copy of the unit Map in
  the Map's OWN order (the order is load-bearing: a friendly buff's ties go to whichever ally the
  scan met first) and rejects on one axis before `Math.hypot`, with a one-unit margin so rounding
  never decides a body on the boundary. `tools/tests/sim-autocast-scan-test.cjs` runs a 108-unit melee
  both ways and demands the identical world for 900 steps — deaths, reinforcements, heals, Inner
  Fire ties, Slow and Abolish Magic all exercised. The search is 1.47× faster (the scan itself
  2×); in the 287-unit fight that is ~1–2% of the frame, at the noise floor, because the search
  was only 7% of it. It scales with casters × units, so it matters more late-game than here.
  **Why it stops there:** the next step is a spatial index (visit the ~12 units in reach, not all
  287), and it is not safe as things stand — units MOVE during the order loop that runs the
  search (a Blink resolving inside `tickCast`, a worker leaving a mine, an unload), so an index
  built once a step can miss a body that arrived since. It needs every teleport site to report
  itself first; see "the sim's structural options" below.
- ~~The `unaccounted` ~17 ms~~ — **split, and there is no monster in it.** Chrome's own counters
  over 176 frames at 6× throttle: frame 86.1 ms, of which **ScriptDuration 75.8 ms (88%)**,
  RecalcStyleDuration 2.65, LayoutDuration 1.89 — one layout and two style recalcs per frame,
  which is the healthy once-per-frame pipeline rather than a forced one, across 3,606 DOM nodes.
  So the DOM HUD is not the cost, GC is not the cost, and the GPU is not the cost: the frame is
  JavaScript, and the unaccounted part of it is small uninstrumented JS plus the browser's normal
  ~4.5 ms. **Keep optimising the named phases.** (Worth re-running after any change that adds DOM
  per unit — `Performance.getMetrics` is the tool, see the scratch `split` harness.)
- ~~**The icon warmer (~3.4%)**~~ — **done** (row 13). The profile's `blpIcon < step` was not a
  per-frame decode but the idle-time warmer (`warmIconCache`), which queued EVERY unit, ability
  and item icon in the game plus each greyed twin — 876 + twins ≈ **1,750 icons** at ~1 ms each
  (0.37 ms BLP → canvas, 0.62 ms PNG encode, unthrottled). A machine with no idle time never
  reaches `requestIdleCallback`'s idle path, so the browser forced it in on the 1 s timeout and it
  decoded six icons a second — a ~36 ms bite out of one frame a second at 6× throttle, for about
  five minutes. It is now two queues: the card's fixed buttons plus what the LOCAL roster can put
  on a card (abilities, shop items, twins — `prioritizeIcons`, called from `preloadForStart`) keep
  the old forced progress, and everything else waits for REAL idle time. Measured at 6×: the
  player's set (~200 icons) is done 30 s into the match and the warmer is silent after that, and
  selecting a worker and the Town Hall then decodes no command-card icon (only three `infocard-*`
  info-panel icons, which the warmer never covered). Unthrottled the rest still drains in idle
  time at ~35–40 icons a second, exactly as before, so a fast machine is unchanged.
- ~~**`syncEntries` (3.6%)**~~ — **as far as it goes exactly** (row 14). It is the per-frame
  drawing half of the sim — every model placed, every clip picked — and its cost is spread thin:
  self 1.3% (the per-unit branching), `recalculateTransformation` 0.8%, health bars 0.5%, terrain
  sampling 0.35%, then a tail of 0.1% items. The one structural waste was the placement:
  `setLocation` then `setRotation`, each a whole `recalculateTransformation` (matrix compose,
  recursion into child instances, scene-grid re-file), so every unit paid it twice a frame and a
  building or idle unit paid it for nothing. Now one `setTransformation`, and none when the local
  location and rotation already hold those Float32 values — verified by forcing a recalculation
  after the fact on every drawn unit (25 checks × 116 units, zero changes to world matrix or grid
  cell). **The trap, and a latent bug it exposed:** the viewer's `recalculateTransformation`
  override also raises `forced`, so the old placement re-sampled every animation channel of every
  unit every frame, and a first version that dropped that flag for still units was measurably NOT
  the same picture. At the end of one of the patch's CROSS-FADES a channel the new clip holds
  constant keeps the last BLENDED value, because an unforced update only re-samples channels the
  clip animates — 1.2 units off on a Priest's root, 8 in world space, caught by comparing an
  unforced unit against a forced `updateAnimations(0)` at the same frame (Normal mode: 14–17
  mismatches in 15 checks with the flag dropped, 0 with it kept; Low Performance Mode's shared
  poses make that comparison noisy in both arms, so there the proof is by construction). So the
  flag is kept and the saving is the transform work alone. **For a later pass:** a cross-fade
  that forced one full sample on its LAST step would make "unforced when still" exact, and would
  let a still unit skip re-sampling the channels its clip never animates — but row 5 says that
  kind of skipping was worth nothing at full quality, so measure before building it.
- ~~**The minimap dots (2.3%)**~~ — **done as far as it pays** (row 15). Two thirds of it was
  `paintFog`, the fog mask the minimap rebuilds ten times a second: every pixel asked
  `fogAt` → `getVision()` → `stateAt` → `cellState` → `inBounds`, with a division to find its
  cell. It is now one `statesAtGrid` call over a lattice cached per map/minimap shape, each
  column's and row's cell found once with `stateAt`'s own expression. `tools/tests/sim-vision-grid-test.cjs`
  compares it with `stateAt` at every point of three lattices (the minimap's, one past every edge,
  one on cell boundaries) under all eight combinations of reveal-all/FogEnable/FogMaskEnable, and
  live the two paths wrote the identical 84,672-byte mask. The minimap is only 168×126 on Echo
  Isles, so the sampling was never most of it: `drawDots` 2.6 → 2.2 ms at 6×. **Measured and
  declined:** the rest is mostly the `putImageData` upload (0.7%), which could be skipped when
  the mask is unchanged by keeping it on an offscreen canvas and `drawImage`-ing it (the same
  pixels onto a cleared canvas). The mask was unchanged on 97 of 98 redraws with the armies
  standing — and changed on 86 of 96 with one army marching. It would pay when nothing is
  happening and not in the fights a weak machine is struggling with, so it was not built.
- ~~**The animation walk, again (36% of all CPU)**~~ — **the largest single piece was one model**
  (row 16). A fresh profile after row 15 put `updateNodes` at 36% inclusive, 14% of it
  `recalculateTransformation` walking skeletons node by node — which a shared skeleton exists to
  avoid. Counted in the page (every skeleton-node recalculation, attributed to its instance and
  the reason it walked): **80% of them were the Knight**, 518,308 of 651,684 in 10 s, marked
  unshareable because three LEAF attachment points (`Origin Ref`, `OverHead Ref`, `Chest Ref`)
  carry a global-sequence scale track. The rest was composers (one per bucket per frame — inherent
  at 12 fps), cross-fades, and the Town Hall for the same reason as the Knight. Such a node is now
  in the per-instance plan beside the billboards, sampled on the instance's own clock. Verified the
  way this path must be — `instance.worldMatrix × bone[i]` against the per-instance path's
  `nodes[i].worldMatrix` at the same clip and bucket frame — over 1,090 instance checks standing
  and 653 fighting, worst 0.000977 world units (float rounding). **The check found two older bugs
  on the way**, both now fixed: `ow3FixBillboards` wrote world matrices into the plan's parent
  nodes without marking them in `ow3WorldWritten`, so the next bucket that instance composed
  captured them (the Priest's `Staff-hide` was 7,700–8,700 units off in the SHIPPED path; not
  checked whether anything is skinned to that node, which would decide whether it ever showed),
  and the composer's
  walk read `written` by hierarchy index rather than node index, which hid a marked node about one
  bucket in three. Interleaved at 6×, Low Performance Mode: a standing mixed army 61.5 → 43–44 ms
  in all three warmed pairs; a heavy fight ~140 ms either way, because a clip change per swing
  starts a per-instance cross-fade and the frame there is the simulation's.
- **THE FIGHT IS NOW THE PATHFINDER'S (29% of all CPU), and it is at its exact limit.** A
  fresh profile of a 180-unit fight at 6× put `pathfind.ts` at 29% inclusive (`run` 17%, `open`
  6.8% self), against a standing scene where it barely registers. Two things were tried:
  - *Make each expansion cheaper* (row 18). Profiled headless on the real sim build (a 384² grid,
    700 searches, the sim's own clearance predicate), `hpop` is 42% of a search and `run` 45%.
    Rewritten as a typed-array heap moving a HOLE — the same comparisons in the same order, so
    the same pop order; the digest of all 700 paths was identical — it measured 1,179 ms against
    1,174. The cost is the comparisons (data-dependent branches over a big heap), not the swaps,
    and any other queue breaks (f, h) ties differently and so changes paths. Reverted.
  - *Ask for fewer searches* — the real lever, and a GAMEPLAY decision rather than an exact one.
    **Started (row 20), with a harness that makes the decision measurable:**
    `tools/sim-path-budget.cjs` runs three seeded 180-unit fights headless, attributes every
    `findPath` to the SimWorld method that asked for it (plan / repair / escalate, expansions,
    arrived or not) and prints what the fight ACHIEVED beside it — damage dealt, units that got a
    swing in, when. A change has to move the first table without moving the second.
    What it showed: `checkStuck`'s go-round-the-crowd re-plan was 40% of all expansions and
    `repathPoll`'s fallback plan another 19%, and in both the cost is the searches that do NOT
    arrive (5,100 and 8,193 expansions each, against ~1,050 and ~775 for the ones that do).
    *Tried first and rejected:* mending the queued route (`repairPath`) in `checkStuck` instead
    of planning. Expansions fell only 16% (the mends multiply) and the fights dealt ~8% less
    damage in all three seeds — the full plan with bodies as walls is what walks a back-rank
    soldier round the melee to the flank, and a mend keeps it queued behind its own line.
    *Landed:* the plan stays, capped at 2,048 (`JamReplan.expansions`; 8,192 is the rule as it
    was). 4,096 / 3,072 / 2,048 / 1,024 gave 8.9M / 8.1M / 7.1M / 6.5M expansions against 12.5M;
    damage and engagement are flat down to 2,048 and begin to slip at 1,024.
    *After rows 20 and 22* the fight spends 6.79M expansions and what is left has no single
    owner: `checkStuck`'s capped plan 25%, the attack-move chase 24% (its 700-cell cap is
    already the chase's own), mends 28% (rows 23–24: neither a back-off nor a lower cap pays),
    the order's own first plan 13%. **The harness is an OPEN FIELD with tree clumps** — it has
    no choke, so it cannot see the exhausted-region searches the live profile counted below,
    and a change aimed at those needs a second scenario (a bridge) before it can be judged.
    The original counts, for the wastes it cannot see: Counted over 20 s of the fight (1,217 searches,
    1.79M expansions): `checkStuck` re-planning a unit jostled in the crowd, 126 searches that
    ARRIVE at ~3,300 expansions each (412k — the single largest line: a route that still exists,
    rebuilt because the unit was shoved); escalated jobs that exhaust a whole region without
    arriving, 20 at ~15k each (308k); `repairPath` searches that run out of budget, 183 (375k).
    Arrived 754 (725k), out of budget 288 (756k), frontier exhausted 175 (314k). Anything that
    cuts these changes where units walk, and wants the developer's call first.
- ~~**Sight casts in a fight**~~ — **done** (row 17). `castRay` + `revealLineOfSight` were ~7% of
  the fight. `SightStamps` keyed its cache on the UNIT, so a unit crossing into a new vision cell
  cast again — nearly every unit, all the time, in a fight. Counted over 20 s: 6,460 casts, 4,316
  (67%) of them a (cell, sight) footprint some unit had cast in the previous 10 s. A second layer
  keyed on (cell, sight), least-recently-used and capped at 2M cells (~8 MB, sharing the unit
  entries' arrays), answers those; `invalidateAround` and `clear` cover it by the same rule.
  `tools/tests/sim-vision-cache-test.cjs` gained a milling army with fellings (30 rounds, cell for cell
  against uncast grids) and the pinned case — a felling in reach, then a DIFFERENT unit onto the
  cell — which must cast afresh. Live, interleaved: casts 3–5× fewer in every pair, the fog
  rebuild's total time −47% (366 → 195 ms per 6 s), about 3% of the frame.
- ~~**The main menu judders in Low Performance Mode**~~ — **fixed** (row 19), found in review. The
  pose cache's switch is a GLOBAL (`__OW3_VIDEO__.sharedPoses`), so it reached every MDX viewer on
  the page, not just the world's, and row 16 made the main menu's backdrop (`MainMenu3D_Exp`,
  211 nodes, global-sequence nodes of its own) shareable. With nothing to share with, all the
  menu got was 30 Hz stepping, drawn at the monitor's rate — held poses then a jump, which read
  exactly like vsync off. Now `ow3SharePoses` also asks the model's VIEWER (`viewer.ow3SharePoses`,
  set by `MapViewerScene` on its world viewer and by nothing else); the menu, the loading screen,
  the portraits and the HUD's clock always sample for themselves. Checked: with the flag on, the
  backdrop moves all 173 of its animated nodes every frame, identically to the flag off, and the
  world still shares and matches the per-instance path (1,084 instance checks, ≤0.00146).
- **BLP decode off the main thread** (`decodeScan` ~1%, plus the hitch it causes). *Exact.*
- ~~**The fog overlay and baked shadow layer taking terrain-cull's runs**~~ — **done**. The veil
  already did; the shadow layer now does too (1,296 of 14,070 vertices at the Echo Isles start
  camera). *Exact.* See `docs/terrain-culling.md`.

## The sim's structural options

After rows 6 and 10 the simulation has no single big item left: its cost is spread over the
per-unit order loop (`sim.world.units` ~10.8 ms of a ~19 ms sim in the 287-unit fight),
`recomputeStats` (2.9% of CPU), the fog reveal (~3% across `revealLineOfSight`/`stateAt`/`reveal`)
and many 1% items. Going further means STRUCTURAL changes, each exact but each needing an
invariant the code does not yet keep:

- **A per-step spatial index for unit searches** (autocast, and the acquisition scans that already
  use `distSkip`) — **measured before building, and not worth its invariant on today's scenes.**
  After row 10 the whole autocast search is 4.4% of CPU inclusive and 2.3% self in the 287-unit
  scene, and part of the inclusive share is `targetError` on bodies that ARE in reach, which no
  index removes. Counted live over 25 s: 35 autocasters, each search in reach of **34** of the
  287 units, and a 128-unit grid would still hand it **56** (the look radius is 600–800, so a
  query covers a dozen cells a side). So the index cuts each scan about 5×, and the most it could
  take off is most of the 2.3% self time — ~1.5–2% of CPU. Against that, it needs every mid-step
  position write to report itself, and there are **67** such writes across eight modules
  (`sim/world.ts` 35, the JASS natives a trigger can fire in the middle of a step, the snapshot
  appliers, rts, the AIs); one missed or future site silently hides a body from a search for the
  rest of that step. That is a deterministic difference, not a desync — every peer runs the same
  code — but it is a different game from today's, which is the bar every other row here cleared.
  **When to revisit:** a scene with many more units spread over the map (a late 12-player game),
  where the in-reach count stays small while the unit count grows. Build the invariant first
  (one `moveUnit` everything goes through), and prove it with the both-ways test row 10 uses.
- **Incremental `recomputeStats`** — skip a unit whose inputs did not change. It runs for every
  unit every step and rebuilds armour, speed, damage and regen from buffs, items and upgrades.
  Needs: a change signal from every input — buffs (including the ones that fade by themselves on a
  timer), auras, items, upgrades, level. One missed input puts a wrong stat on the field silently,
  so it wants the same both-ways step-for-step test as row 10 before it lands.
- ~~**`upgradeBonuses` cached per (owner, type)**~~ — **done** (row 11). Research levels change
  only through `TechState.setResearchLevel` (the snapshot applier included) and `reset`, so
  `TechState.researchVersion`, bumped by both, is a complete invalidation; the unit def is kept
  beside each entry so a registry that handed back a different row misses instead of serving a
  stale sum. The result is SHARED, so it is read-only — `recomputeStats`, its one caller, only
  reads it. `tools/tests/sim-upgrade-cache-test.cjs` runs a 120-unit fight both ways for 600 steps
  through research on both sides, a level written back DOWN, a unit changing type and a unit
  changing hands, and demands identical stats every step. Worth ~2% of the headless step, as
  estimated — it was never going to be more. It was done because it was safe, not because it was
  big: the real payoff in this area is the incremental `recomputeStats` above, and this cache is a
  piece of that one's input signal for free.

## What a later full-quality pass should do with this

Start from the "kind" column, not from the frame budget:

- Everything marked **exact** should be evaluated for full quality on its own merits. Rows 6 and 7
  already are on — they were never gated.
- Everything marked **trade** is gated on `VideoBridge.sharedPoses` and stays there unless the
  developer looks at a side-by-side and decides 30 Hz stepping is acceptable everywhere. The
  honest way to ask that question is a paired screenshot of a hero-scale model mid-attack, not a
  frame-time number.
- **Row 5 is the warning.** It was exact, it was obviously right on paper, and it bought nothing —
  because the estimate behind it (8–12%, read off a profile) had mis-attributed which nodes those
  samples belonged to. Measure interleaved before believing any of the numbers above about a
  change that has not landed yet.
