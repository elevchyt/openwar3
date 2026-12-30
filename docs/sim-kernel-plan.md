# Plan: pathfinding, vision and target searches in Rust/WebAssembly (issue #499)

> **Status, 2026-12-30.** Stages 1–3 are done for pathfinding and written up in
> [`sim-kernel.md`](sim-kernel.md), which is the document to read for how it works. Two things
> went differently from this plan: the grids are MIRRORED into the kernel rather than moved into
> its memory (the TypeScript arrays stay the state, so saves needed one hook and nothing else),
> and `prepare` stayed TypeScript. Stage 4 (vision) and stage 5 (target searches) were
> each tried in TypeScript, measured too little in a real fight, and were taken back out.

The goal is sim-step time. Every stage is gated on a measured number, and a stage that does not
pay is dropped rather than shipped.

## What the code looks like today (read, not yet measured)

- **Pathfinding** (`src/sim/pathfind.ts`, 720 lines). A* is already allocation-free: typed-array
  scratch with generation stamps, a three-array binary heap, a per-cell memo of the clearance test.
  What is left to win is (a) the `blocked` and `ring` closures called per cell, (b) the heap, which
  is three plain JS arrays, and (c) `prepare`, whose goal snap calls `regionAt` through a closure.
- **Every `blocked` closure comes from one place**, `SimWorld.clearanceBlocker`, and is one of four
  shapes: none (air), wall only (a ghosting worker), wall + reservations, wall + reservations +
  claims (`avoidMovers`). All four read only grids `PathingGrid` already holds (clearance map,
  `flags`, `blockStamps`, `reservations`, `claims`) plus five integers (footprint, start cell,
  domain). So "the callback becomes data" is a small struct, not a redesign.
- **`ring` comes from one place too**, `approachRing`: a box (`tx, ty, hx, hy`), the footprint and
  the grid origin. It uses `Math.hypot`, which is the one determinism trap in this stage (below).
- **Vision** (`src/sim/vision.ts`). `SightStamps` already replays most casts. The remaining number
  work is the cast on a cache miss (`revealLineOfSight` → `castRay`) and `hasLineOfSight`
  (`fanSees`/`rayReaches`), which the target searches call per candidate through `canSee`.
- **Target searches** (`nearestEnemy`, `attackMoveTarget`, `acquireTarget` in `world.ts`). Each
  walks every unit in `this.units` (a `Map`) per asking unit. There is no spatial index for them
  (the collision pass has its own). Ties go to the first unit in Map order, which any index must
  reproduce.
- **Saves**: `PathScratch`/`jobScratch` are already transient. `graph.ts` writes a typed array by
  content and on load writes the bytes *into the existing view*, so a `PathingGrid` field that is
  a view onto wasm memory saves and loads with no change.
- **Tests** run the sim in plain Node from a CommonJS build (`.sim-build`), so the kernel must load
  synchronously from CJS with no fetch.
- **No Rust toolchain is installed on this machine** (`cargo`, `rustc` absent). Stage 1 needs none.

**Prior measurements that bound what to expect** (`docs/perf-research.md`, "THE FIGHT IS NOW THE
PATHFINDER'S"):

- A 180-unit fight profiled at 6× throttle had `pathfind.ts` at 29 % of all CPU inclusive.
- Inside a search, `hpop` is 42 % and `run` 45 %. A typed-array heap with the same comparison
  order was already tried and measured 1,179 ms against 1,174: the cost is the data-dependent
  comparisons, not the array kind. Wasm runs the same comparisons, so **the heap half of a search
  may not get faster at all**, and no other queue is allowed because it would break (f, h) ties
  differently and change routes.
- `open` (the clearance test, i.e. the closure path) was 6.8 % self. That part is what turning
  callbacks into data attacks directly.
- Sight casts were about 7 % of the fight before the second `SightStamps` layer and about 3 % of
  the frame after it.

So a realistic prior is a modest win on pathfinding, not a multiple, and stage 3 exists to find
out before more is built. `tools/sim-path-budget.cjs` (three seeded 180-unit fights, every search
attributed to its caller) is the harness to start from; it is an open field with no choke, so a
bridge scenario has to be added to see exhausted-region searches.

## Design decisions (made once, used by all three parts)

1. **Plain Rust, no wasm-bindgen.** `crates/sim-kernel`, `#![no_std]`, target
   `wasm32-unknown-unknown`, `extern "C"` exports over integers and pointers. No generated JS glue,
   no allocator beyond one bump arena sized at grid creation. Expected size: tens of kilobytes.
2. **The `.wasm` is checked in, embedded as base64 in a generated TS module**
   (`src/sim/kernel/kernelBytes.generated.ts`). That one choice makes it load the same way in the
   desktop app, a browser tab, the rules Worker, Electron 18 (Linux 32-bit), the Android WebView
   and the CJS Node tests, and lets a contributor without Rust build the game. CI installs Rust,
   rebuilds, and fails if the bytes differ from the checked-in ones (pinned toolchain,
   `--remap-path-prefix`, `codegen-units=1`, so the build is reproducible).
3. **Zero-copy grids.** With the kernel on, `PathingGrid` allocates `flags`, `blockStamps`,
   `reservations`, `claims`, the clearance maps and the region labels inside wasm memory and keeps
   typed-array views of them. TS keeps writing them as it does now (`reserve`, `claim`, `block`),
   Rust reads them in place, and nothing is copied per search. Memory is grown once at grid
   creation, before any view is taken, so views never detach. With the kernel off they are plain
   arrays, exactly as today. Mirroring by copy was the alternative and is rejected: reservations
   change between two searches in the same step (`unsettle`/`settle`), so it would be a
   megabyte-scale copy per search on a 1024-cell map.
4. **The TypeScript version stays, untouched, as the reference.** One switch,
   `SimKernel.enabled` (the `PathFloor`/`SightStamps` pattern), plus `?dev&kernel=off`. A missing
   or failed kernel falls back to TS silently, so nothing can be bricked by it.
5. **Match state never lives only in wasm.** Grids are `PathingGrid` fields (views). Search
   scratch is transient today and stays so. The one sliced search in flight (`pathJob`) is already
   never captured by a keyframe; a save taken with one in flight restarts it, as now.
6. **Exactness rules for the Rust side**: `f64` only where TS uses doubles, no `mul_add`, no
   fast-math, the same operation order, the same loop order (neighbour table, heap sift
   comparisons, `offsetsByNearness` sort). Wasm float `+ - * / sqrt` is IEEE-exact and so is V8's,
   so these agree bit for bit. **`Math.hypot` does not**: V8's is not `sqrt(x*x+y*y)`. `approachRing`
   uses it and rounds the result to cells, so the kernel imports `Math.hypot` from JS for that one
   call (once per closed cell of an approach search, not per neighbour). If that import shows up
   in the profile, the fallback is a per-search ring table filled lazily.
7. **No threads, no SIMD.** Threads need cross-origin isolation everywhere the sim runs; SIMD is
   not in every WebView we support. Revisit only if a measured stage is bottlenecked on something
   they fix.

## Stage 1: measure (no Rust)

- A repeatable heavy scene, three ways, all on the same seed:
  1. `pnpm dev:log` on a real large fight, then `pnpm perf:report`: `sim.world.move.*`, `sim.fog`,
     `sim.world.units` per step, plus the `pathSearches`/`pathExpansions` tallies.
  2. `tools/sim-path-budget.cjs` (headless, already attributes searches to callers).
  3. One headless Computer+ match at Sim Speed through the headless test tool, for whole-match
     step time and a state hash to compare later stages against.
- Add what the profile cannot see yet: a `simProfile` span or gauge around the three target scans
  (they sit inside `sim.world.units` unseparated) and around `canSee`. Spans must still partition
  the frame, so these go in as gauges/tallies, not nested `begin`s.
- Write the baseline into the issue: ms per step by phase at ~100, ~300 and ~500 units; searches
  and expansions per second; pair tests per second in the target scans.
- Run niced and core-capped, with the game not being played.

**Exit**: the numbers say where the step time is. If pathfinding is not a meaningful share at the
unit counts we care about, say so in the issue and stop, or reorder the stages.

## Stage 2: pathfinding in the kernel

Order matters here: each step is separately measurable.

1. **Build plumbing.** Crate, `pnpm kernel:build` (cargo + a small script that writes the generated
   TS module), CI job (rebuild and compare bytes), loader `src/sim/kernel/index.ts` with
   `WebAssembly.Module` compiled synchronously from the embedded bytes. To verify on the first
   day: main-thread synchronous compile size limits in Chromium 100 (Electron 18) and the Android
   WebView. If either refuses, preload asynchronously behind the loading screen the way
   `preloadScriptHost` does for Lua, keeping the sim itself synchronous.
2. **Grids into wasm memory** (decision 3), kernel off-path unchanged. Run the full save, replay
   and determinism suites here, before any Rust search exists: this step changes where state
   lives and nothing else.
3. **Port the search**: `prepare` (snap, region lookups, budget), `PathSearch` (run with slicing,
   `nearestStanding`, arrived/expansions/goal), `reconstruct`, and `smoothPath`/`lineClear`,
   since smoothing uses the same clearance predicate and would otherwise call back per cell. One
   call in, one path out in a kernel-owned `Int32` buffer.
   - `blocked` becomes `{mode, n, startX, startY, domain}`; the wall test and
     `footprintHeldOutside` are reimplemented in Rust over the shared grids.
   - `ring` becomes `{tx, ty, hx, hy, half, n}` plus the grid origin.
   - A sliced search is a handle with its own scratch, like `jobScratch`.
4. **Wire it behind `findPath`/`beginPath`'s current signatures** so the eight call sites in
   `world.ts` change only in how they describe `blocked` and `ring` (a small spec object that
   carries both the data and, for the reference path, the closure built from it).
5. **Region labels and clearance maps** (`regionLabels`, `clearanceMap` flood fills) stay in TS at
   first. They rebuild on every felled tree and every building; port them only if stage 1 or the
   after-numbers show them.

**Equality tests** (new, in `tools/tests/`, registered in `tools/tests.mjs`):

- `sim-kernel-path-test.cjs`: random grids, walls, crowds, footprints 1–4, all four blocker
  modes, all five domains, approach boxes, named and unnamed budgets, sliced at random boundaries.
  Kernel vs TS: same cells, same `expansions`, same `arrived`, same `pathGoal`, same smoothed path.
  Tens of thousands of cases; this is the fuzz that finds tie-break slips.
- The existing `sim-path-floor-test`, `sim-pathing-test`, `sim-unit-pathing-test`,
  `sim-detour-test`, `sim-determinism-test`, `sim-step-rate-test` run **twice**, kernel on and off.
- Whole-match: the stage 1 headless match, kernel on vs off, must produce the same state hash at
  every ten-second mark and the same replay. A replay recorded with one must play clean with the
  other (`?dev&replaycheck=10`).

## Stage 3: compare and decide

Same scenes as stage 1, both versions, interleaved runs (a single A-then-B run has already
misled this project once, see the `forced` note in AGENTS.md). Report in the issue: ms per step
by phase, ms per 1000 expansions, worst step, and kernel size.

Decision rule, proposed: go on if the pathing phases drop by a third or more in the heavy scene
with no regression in the light one. Below that, a second language in the build is not worth it,
and the honest outcome is to keep step 2's findings that are language-independent and close the
issue. Given the prior measurements above, most of what the kernel can buy is the removal of
per-cell closure calls, and part of that could be had in TS alone (the blocker as data, read
inline). Stage 3 measures that TS-only variant too, so the comparison is against the best TS and
not against today's. If the TS-only variant takes most of the gain, it lands and the Rust does not.

## Stage 4: vision

- Port the cache-miss cast only: `revealLineOfSight`'s ray fan → a deduped cell list written to a
  kernel buffer, which `SightStamps.put` stores and `applyCells` replays as now. The cache, its
  LRU and its invalidation stay TS.
- Port `hasLineOfSight` (`fanSees`, `rayReaches`), which is hit per candidate by the target scans.
- `ground` and `block` height fields move into wasm memory the same way the pathing grids did.
- `castRay` is sqrt, divide and compare on doubles: exact in wasm. The angle epsilon and the order
  rays are cast in must match, because the recorded cell list's order is the footprint.
- Tests: `sim-vision-cache-test`, `sim-vision-grid-test`, `sim-vision-test`,
  `sim-death-vision-test` twice; a new fuzz comparing kernel and TS grids cell for cell, including
  across a felling.
- Gate: only if stage 1 showed `sim.fog` misses or `canSee` as a real share. `SightStamps` may
  already have taken most of it.

## Stage 5: target searches

Done in the order the issue gives, because the first two steps are TS and may be the whole win.

1. **Flat arrays, still TS.** `x`, `y`, `radius`, owner, and a flag byte (building, flying,
   invulnerable, critterGuise, magicSleep, dead) in typed arrays indexed by a dense slot, kept in
   **Map insertion order** so a linear walk visits units exactly as `this.units.values()` does.
   The distance pass (`distSkip`) runs over the arrays and only survivors touch a `SimUnit`.
   Measure.
2. **A spatial grid over those slots**, also TS. This is the step that changes the complexity:
   every unit scanning every unit becomes every unit scanning its neighbourhood. Tie-breaks are
   kept by choosing the lowest slot among equal gaps, which is what Map order means. The three
   scans differ in whether their bound narrows (`nearestEnemy` narrows, `attackMoveTarget` does
   not), and each keeps its own rule. Measure.
3. **Rust only if it still pays**: the distance pass over the flat arrays returns a candidate
   list in slot order; `hostile`, `canAttack`, `canSee`, `leavesCampBe`, `targetError` and the rest
   stay TypeScript, as the issue says.

Tests: each scan against its untouched reference over fuzzed worlds (same unit returned, including
ties), then the whole-match hash comparison again.

## What "done" looks like

- Baseline, after-numbers and the decision for each stage are in the issue.
- `pnpm test`, `pnpm typecheck`, the replay/save/determinism/LAN tests pass with the kernel on and
  with it off, and CI proves the checked-in kernel matches its source.
- A new `docs/sim-kernel.md` (how to build it, the exactness rules, the switch, how to re-measure)
  and a paragraph in AGENTS.md pointing at it.
- Work lands on this branch; merging to `main` is the developer's call after stage 3's numbers.

## Open questions for the developer

1. Is the stage 3 bar (a third off the pathing phases) the right one, or is there a target scene
   and frame budget in mind (for example 500 units at 20 Hz within N ms)?
2. Checked-in kernel bytes with a CI rebuild check, or build Rust on every `pnpm build`? The plan
   assumes the first, so nobody needs Rust to run the game.
3. Installing Rust on this machine (`rustup`, `wasm32-unknown-unknown`) is needed from stage 2.
