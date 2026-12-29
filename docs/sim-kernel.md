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

**What this is and is not.** It is sim-step time. In a match played alone the rules run in a
Worker (docs/rules-thread.md), so this does not raise the frame rate there directly: it keeps the
Worker from falling behind in a large fight, which is what makes units stutter. It is frame time
where the sim shares the page's thread (a LAN host), and wall time in a fast-forwarded replay and
the headless test tool.

## Not done

- **Vision and the target searches** (the other two parts of issue #499) are not ported. After
  this change the three target scans (`nearestEnemy`, `attackMoveTarget`, `acquireTarget`) and the
  unit tick round them are the largest thing left in a big fight, and they walk every unit for
  every unit: a spatial index in TypeScript is the next step there, before any Rust.
- **Old Chromium is unchecked.** In Chrome 159 the kernel is made on the page's own thread and
  in a module Worker, and answers a search as the TypeScript does (checked headless, through the
  dev server's own modules). `kernel.ts` compiles the module SYNCHRONOUSLY, which older Chromium
  limited by module size on a page's thread; where that is refused the page falls back to
  TypeScript (a Worker has no such limit, and a match played alone runs there). The 32-bit Linux
  app is Chromium 100: if it refuses, compile asynchronously behind the loading screen.
- The region labels and clearance maps PathingGrid builds for `prepare` are still TypeScript.
