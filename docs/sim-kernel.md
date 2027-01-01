# The sim kernel (Rust → WebAssembly)

Issue #499. The pathfinder's inner loop runs in WebAssembly, compiled from Rust
(`crates/sim-kernel`), in every place the sim runs: the desktop app, a browser tab, the rules
Worker, the Android WebView and the Node tests. Everything else in the sim is TypeScript.

Read this before touching `src/sim/kernel.ts`, `crates/sim-kernel/`, the dispatch at the top of
`src/sim/pathfind.ts`, a write to one of `PathingGrid`'s layers, or `SimWorld.clearanceBlocker` /
`approachRing`.

## The one rule: it is a port, and the TypeScript is the reference

A replay, a saved game and a LAN match need every machine to reach the same state, and a route
is state. So the kernel does not "find a path" in its own way: it does the arithmetic of
`pathfind.ts` in the same order — the neighbour table, the heap's sift comparisons, the (f, h)
tie-break, when a search stops, what it hands back when it falls short — and
`tools/tests/sim-kernel-path-test.cjs` compares the two cell for cell.

That is also what makes it safe to be missing. A machine that cannot run the kernel (no
WebAssembly, or a browser that will not compile it synchronously on that thread) runs the
TypeScript and plays the same match.

**A change to anything a route depends on is made in both files**, and the test fails until
they agree. The places that pair up:

| TypeScript | Rust (`crates/sim-kernel/src/lib.rs`) |
|---|---|
| `PathSearch.run`, `hpush`, `hpop`, `nearestStanding`, `reconstruct` | `Search::run`, `hpush`, `hpop`, `nearest_standing`, `result` |
| `smoothPath`, `lineClear` | `smooth`, `line_clear` |
| `SimWorld.clearanceBlocker` (the closure) | `Blocker::blocked` (its `spec`) |
| `SimWorld.approachRing` (the closure) | `Ring::at` (its `box`) |
| `PathingGrid.walkable`, `footprintClear`, `footprintHeldOutside`, `clearanceMap` | `Grid::walkable`, `footprint_clear`, `held_outside`, `freshen` |

`prepare` (the goal snap, the region labels, the budget) is NOT ported: it runs once per search,
in TypeScript, for both.

## How a search gets there

`findPath`, `beginPath` and `smoothPath` keep their signatures. A search goes to the kernel when
everything it would ask a closure is available as data:

- `blocked` carries a `spec` (`BlockSpec`: mode, footprint, the mover's own cell, domain), which
  `SimWorld.clearanceBlocker` attaches to the closures it returns;
- `ring` carries a `box` (`RingSpec`), which `approachRing` attaches.

A closure with no data beside it — one a test wrote, or a new wrapper round a blocker — runs the
search in TypeScript, exactly as before. So wrapping a blocker is safe and merely slower; make a
new KIND of blocker fast by giving it a mode in both files.

## The grid is mirrored, not moved

One WebAssembly instance per `PathingGrid`, made on the grid's first search and collected with
it. `flags`, `blockStamps`, `reservations` and `claims` stay `PathingGrid`'s own arrays; every
method that writes one (`reserve`, `release`, `claim`, `unclaim`, `block`, `unblock`,
`setTerrainFlag`) repeats the write into the kernel's copy. A stamp or flag change also sets the
kernel's dirty byte, and it rebuilds its clearance maps at the next question (`regionsDirty`'s
twin — and a SLICED search asks again at every slice, as the TypeScript one does).

Three things follow:

- **A new writer of those layers must mirror too.** `SimKernel.verify` compares the copies with
  the layers before each search and throws on a difference; the kernel test runs with it on, and
  `OW3_KERNEL=verify node tools/run-tests.mjs sim` runs the whole sim suite that way.
- **No match state lives only in WebAssembly.** The copies are copies. A save loaded into a grid
  writes the layers themselves, so the load hook (`game/save/classes.ts`) marks the kernel stale
  and everything is copied again. `kernel` is a TRANSIENT field of `PathingGrid`. A search's
  working set was never state, and a sliced search is landed before a save is taken.
- **Never keep a view of the kernel's memory.** When WebAssembly memory grows, its buffer is
  replaced and every old view goes dead: length 0, writes dropped without a word. `GridKernel`
  re-makes `u8`/`u16` after every call that can grow it; read them off the kernel each time.

## Exactness

- Doubles where TypeScript uses doubles, `+ - * /` and `sqrt` only (IEEE-exact on both sides),
  no fused multiply-add, the same operation order.
- **`Math.hypot` is imported from JavaScript.** V8's is not `sqrt(x*x + y*y)`, and an approach's
  ring rounds it to cells. It is called once per closed cell of an approach search.
- `Math.round` is `js_round` (halves go up; `floor(x + 0.5)` is not it).
- The heap is branch-free and moves a hole, but it makes pathfind.ts's choice at every step, so
  the same cells end in the same slots and the pop order is the same. Its comment says why the
  two statements of the sift are one.
- The per-cell record (`CellRec`) folds pathfind.ts's parallel stamped arrays into 16 bytes; the
  meaning of a stamp is unchanged.

## Building it

Nobody needs Rust to build or run the game: the module's bytes are checked in as base64 in
`src/sim/kernelBytes.generated.ts`.

To change the kernel: install rustup (the crate's `rust-toolchain.toml` pins the toolchain and the
`wasm32-unknown-unknown` target), edit `crates/sim-kernel/src/lib.rs`, run `pnpm kernel:build`,
and commit the source and the generated file together. CI's `kernel` job rebuilds and fails if the
checked-in bytes are not what the source makes (`pnpm kernel:check`).

## A view of the grid

A unit's route is searched over the ground its OWNER knows (docs/multiplayer.md "What a refusal
gives away"), which is a `GroundView`: a `PathingGrid` with the hidden buildings taken out and
what fell unseen put back. To
the kernel a view is three more DOMAINS, numbered from `VIEW_DOMAINS` (`VIEW` in lib.rs), three to a
player. Such a domain has no layers of its own, only a clearance map, which TypeScript makes and
copies in whole (`GridKernel.putView`) whenever the view has moved on: a cell is open where its
clearance is not 0. So `PathingGrid.kernelDomain` is the one door to a domain's number, and a sliced
search asks it again at every slice. A view with no buildings to differ over is the true domain.

Bodies are a second matter, because nearly every player has some unseen and they move all the time. A
view keeps a COUNT per cell of the bodies its player does not know of (stopped in the low 16 bits,
walking in the high), written through to the kernel cell by cell (`setUnseen`), and a search is told
whose count to read (`seer`, -1 for the truth): a cell is held if the true layer has more on it than
that.

A view is derived and exact: `tools/tests/sim-ground-view-test.cjs` compares it, its regions and the
routes over it with a grid laid out as the player thinks it is. With eight players and 175 buildings
hidden from each it costs under 2 ms a player at each felled tree (every one of them searching that
step), and nothing at all where nothing is hidden. Measured before its arrays were flat it was 17.
Twelve players with 600 units spread over a 480-cell map: 0.1 ms a step to keep up what each knows,
and with five trees a second falling unseen, 1.4 ms a step more in all.

## The switches

- `SimKernel.enabled = false` — every search in TypeScript. `OW3_KERNEL=off` does it for a Node run.
- `SimKernel.verify = true` — check the mirrors before each search. `OW3_KERNEL=verify`.

## What it measured

Headless, one core, the same seeds both ways (the outcomes are identical, so the two columns are
the same fight):

| | TypeScript | kernel |
|---|---|---|
| A flooding search, per 1000 expansions | 0.43–0.45 ms | 0.21–0.22 ms |
| 400-unit fight, 30 s of sim (`sim-kernel-path-test.cjs --bench`) | ~4.2 s | ~2.8 s |
| 500-unit fight, sim step median / p95 | 8.0–8.7 / 14–25 ms | 5.9–6.5 / 10–20 ms |

Before the port the pathfinder was about half of the sim's time in a 500-unit fight (`run` 22%
self, `hpop` 11%, and the clearance closures behind them); after it the search is about a third,
and what is left is spread across the unit tick. Two things tried on the way: the per-cell record
alone measured nothing, and the branch-free heap was worth about 17% of a search.

### In the real game

The real thing, not the headless harness: `?dev&map=EchoIsles` in Chrome on a GTX 1650 at
1920×1080, vsync off, two armies spawned either side of the middle and attack-moved into each
other through the trees, 40 s. A `?dev` boot keeps the rules on the page's thread, so a step is
part of a frame, as it is for a LAN host, a campaign chapter, an observed match and a replay.
Each row is two runs.

| | kernel off | kernel on |
|---|---|---|
| 400 units — frames per second | 74–75 | 85–96 |
| 400 units — sim step, median / p95 | 13.4 / 22 ms | 8.4–8.7 / 12–13 ms |
| 400 units — frames over 33 ms | 94–99 | 35–37 |
| 700 units — frames per second | 23–25 | 49–50 |
| 700 units — sim step, median / p95 | 27–28 / 54–55 ms | 15.6–15.8 / 27–28 ms |
| 700 units — frames over 50 ms | 239–257 | 59–70 |

A real map is where the search earns its keep: trees and cliffs make every route longer than on
the harness's open field, so the saving is ~40% of the sim there against ~25–33% headless. At 700
units the step no longer fits the 50 ms a 20 Hz match gives it without the kernel, and does with
it. (These runs also switched a target-search index that has since been taken out; on its own it
measured nothing here. See "Not done".)

### What is left in that fight, and two things that were tried

A CPU profile of the 700-unit fight with the kernel on: the sim is ~45% (path searches 17.5%,
the rest of the world step ~15%, fog ~5%, copying positions to the drawn bodies ~5%), drawing
~34% (animation ~10%), and 20% is the browser's own.

**The path searches are a behaviour, not a waste.** 19,293 searches in 40 s, and only 87 of them
repeat another search of the same step (same start, goal, budget and walls), so there is nothing
to reuse inside a step; between steps the walls have moved. 72% of all expansions come from ONE
line — `tickAttackMove`'s resume, a unit with nothing in reach planning the whole way to the
order's far destination — and half of all expansions are 2,372 searches that spend the entire
floor budget without arriving, because a fight's front line is a wall of standing bodies and the
destination is behind it. Making that cheaper means asking less often or searching less far,
which changes what units do, so it is a RULE of ours and not an optimisation — the developer's
call (2026-12-30), `AttackMoveResume` in world.ts, with a switch on each half:

- a unit that held a target in the last 4 s, or whose last plan from this spot came back short,
  plans with 2,048 expansions first, not the 8,192 floor (it may still escalate, so a forest is
  still gone round);
- a plan that came back short is not asked again from the same spot at once: the n-th in a row
  waits n × 0.5 s, to 3 s. A unit queued for a detour counts, and keeps its place in the queue.

Nearly all of the floods turned out to be the BACK RANKS — units that never held a target,
queued for the one detour slot and re-asking with a full flood every time their walk ended —
which is why "in a fight" has to include the unit standing behind one. Same fight, two runs
each: 40–41 M expansions → 26–28 M, sim step median 15.0 → 12.9 ms and p95 26 → 21 ms, 56 → 61
frames a second; units alive, hit points left and units fighting at 40 s are the same within
the run-to-run spread. `tools/tests/sim-attack-move-resume-test.cjs` holds what it must not
cost: a column behind a blocked gap arrives as soon as it did, a unit fresh from a fight still
rounds a forest, and a 240-unit brawl deals as much damage.

**The fog was not ported, and its one exact saving was taken back out.** What costs is
`applyCells`, a loop that writes three byte arrays the page owns. WebAssembly can only write its
own memory, so the layers would have to be copied across each rebuild (dearer than the loop) or
LIVE there (match state in WASM memory, which this kernel does not hold). The saving that needs
neither — write `visible` alone and settle the two sticky layers in one pass, exact because a
visible cell is always explored and seen — was built with a cell-for-cell test and made a
rebuild 37% faster in a benchmark; in the real fight the whole fog rebuild is ~0.8 s of 40 and
it saved 0.05 s of that, with no change in frames per second. Not worth a new way for fog to be
wrong.

**What this is and is not.** It is sim-step time. In a match played alone the rules run in a
Worker (docs/rules-thread.md), so this does not raise the frame rate there directly: it keeps the
Worker from falling behind in a large fight, which is what makes units stutter. It is frame time
where the sim shares the page's thread (a LAN host), and wall time in a fast-forwarded replay and
the headless test tool.

## Not done

- **Vision** is not ported. The headless fights have no height field, so they cannot say what a
  sight cast costs; measure it in a real match first (`SightStamps` already made it ~3% of a frame).
- **`recomputeStats`** is run for every unit every step and is 6–9% of the sim in a 400-unit fight
  on the install's own rows (not the 12% a timer wrapped round it first said: the timer was a
  third of that). It has NO hot spot. Tried and taken back out: a gate that read the ability sheet
  once and skipped the fifteen helpers that each walk it (Defend, Root, Spiked Carapace, the
  detectors…) — exact, verified, and worth nothing measurable, because those walks were never the
  cost. The time is the straight-line body: forty-odd locals, sixty-odd field writes, the weapons
  loop. Making it cheaper means not RUNNING it, and it reads buffs, items, upgrades, the handicap,
  script overrides, the time of day and blight, and re-clamps `hp` — while other code writes its
  outputs. Skipping it exactly needs every one of those writers to mark the unit dirty, which is
  a refactor of its own with a desync as the price of a missed writer; the phone's every-other-
  turn skip (`leanStats`) is not exact and is why it is the phone's alone.
- **The target searches** (`nearestEnemy`, `attackMoveTarget`, `acquireTarget`…) walk every unit
  for every unit. An index that named only the units near the asker, in TypeScript and with every
  search unchanged, was built, tested and **taken back out** (the developer's call, 2026-12-30;
  commit `fb98ad15` has it whole). It was exact, but worth nothing in the real 700-unit brawl (24
  frames a second with it alone and without), and 5% to 16% of the sim headless, most where the
  units were spread over the map in many skirmishes. Against that, every line that writes a unit's
  `x`, `y` or `radius` had to report the move (37 places), and one that forgot would have had
  units missing enemies beside them. Most of what is left of a search in a brawl is the per-pair
  `hostile` test, which an index does not touch.
- **Old Chromium is unchecked.** In Chrome 159 the kernel is made on the page's own thread and
  in a module Worker, and answers a search as the TypeScript does (checked headless, through the
  dev server's own modules). `kernel.ts` compiles the module SYNCHRONOUSLY, which older Chromium
  limited by module size on a page's thread; where that is refused the page falls back to
  TypeScript (a Worker has no such limit, and a match played alone runs there). The 32-bit Linux
  app is Chromium 100: if it refuses, compile asynchronously behind the loading screen.
- The region labels and clearance maps PathingGrid builds for `prepare` are still TypeScript.
