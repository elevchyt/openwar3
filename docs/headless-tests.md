# Headless tests — many matches at once, nothing drawn

The **Headless Test Tool** runs a batch of real OpenWar3 matches unattended: hidden windows of the
game page, each playing one match at a chosen seed and speed. Each match is written out as a
replay, a match log, an optional combat log and the map script's complaints. It is for map makers
("does my map still play out, on these twelve seeds, in two minutes instead of two hours") and
for us (AI regressions, determinism).

The tool's own README ([`tools/headless-test-tool/README.md`](../tools/headless-test-tool/README.md))
covers how to use it. This page is the engine side: what a headless instance is, and the rules
that keep it the real match.

## The pieces

| Piece | Where | What it does |
|---|---|---|
| The tool window | `tools/headless-test-tool/ui/` (`headless-tests.html`, Vite's second entry) | The Setup and Runs screens, built from `@openwar3/ui/dom` and `@openwar3/ui/dom/forms` |
| The runner | `tools/headless-test-tool/runner/` | Plain Node: expands a batch into jobs, keeps `concurrency` alive, runs the watchdog, writes the output folder as runs finish, and provides the CLI |
| The shell | `tools/headless-test-tool/shell/` | The Electron half: the `ow3lab` bridge (`labPreload.cjs`), the hidden instances and their `ow3headless` bridge (`headlessPreload.cjs`) |
| The instance | `src/headlessBoot.ts`, `src/headless/` | The game page's third boot (after the game and the replay window): mounts the install, starts the job's match, pumps frames, reports, and hands back the replay and the scores |
| The entry | `electron/main.mjs` `TOOL_MODE` | `--test-lab` opens the tool; `--headless-batch` runs the CLI with no window |

The runner takes "start an instance" and "write a file" as arguments, so
`tools/tests/headless-runner-test.mjs` (CI, no game data) tests all of it with fake instances.

## A headless instance is the real match

The instance plays the match a player would get: the same `startGame`, scene, sim, map script,
both AIs and replay recorder. Only work that is no input to the sim is skipped:

- **Nothing is drawn.** `MapViewerScene.setHeadless` skips the viewer's render, the HUD, the
  minimap, the fog overlay and audio. No textures are decoded (`useHeadlessImages`,
  `render/assetSolver.ts`). **Models still load**, because the sim still reads facts off them
  (see "Determinism" below).
- **Frames come from a timer** (`src/headless/pump.ts`): a hidden window's
  `requestAnimationFrame` is throttled or stopped.
- **The speed is the Sim Speed cheat's** (`setSpeedBoost`): more fixed 1/60 s steps per frame,
  never a longer step. The match played is the same at any speed.
- **The start hold lifts itself**, and this machine watches (`MeleeConfig.observer`): every seat is
  a computer or an **idle** person who never acts. Many custom maps only start, or only count,
  seats their script sees as a person.
- **It ends** on the first of these:
  - the match is decided;
  - the map script ends it;
  - the job's game-time limit (`setHeadlessLimit`: the sim stops stepping at it, exactly);
  - the runner's wall-clock limit;
  - the watchdog: no word from the instance for `HANG_MS`, 120 s.

## Determinism

What the tool can claim, measured on Echo Isles at 10 000 % (December 2026):

| Seats | Same seed, run against run | Replay plays back to the same match |
|---|---|---|
| Two **idle** seats | 3 of 3 identical | 36 of 36 checks, every run |
| Two **Computer+ Insane** | seed 4242: 4 of 4 identical over 8 min; seed 99: 2 of 3, parted at 3:00 | parts (2:10–3:00) |
| Two **classic Normal** | seed 99: 2 of 3, parted at 5:20 | parts (2:20–3:10) |

Two fixes landed with the tool:

- **The unit order.** The world's unit `Map` was filled in the order each preplaced unit's
  model arrived, and the sim iterates it, so a playback parted at 0:10.
  `SimWorld.sortUnitsById()` runs when the start hold lifts, once, before the first step.
- **A headless playback takes no keyframes** (`main.ts`): a playback check never seeks.

**Still open: computer players are not reproducible.** Tracked with the combat log (below), the
first blow that differs between two Computer+ runs of seed 99 is a **summoned Water Elemental's**
missile landing 0.2 s later. That is a summon's **spawn lock**: the one fact the sim still takes
from a model (`summonBirth` → `RtsController.beginSummonBirth`). It is set on the step the
summon's model ARRIVES, so a run under more load locks it on a later step. A replay carries the
lock as an input (`{k: "lock"}`, docs/replays.md), which is why idle matches play back clean, but
two LIVE runs each take it from their own load timing. Fixing it means the lock comes from data,
or headless mode waits for the model on the spawn step. Either change belongs to the replay
contract, not to this tool.

What this means for anyone using the tool:

- "Same seed for all" is a **real check**, not a formality. It reports where runs parted, and that
  is the bug, not the tool.
- A batch of computer players is still a fair **sample** of how a map plays. It is just not a
  bit-for-bit repeatable one.

## How many at once

Each instance is its own renderer process. Measured: four Echo Isles matches of two Insane
Computer+ seats, eight game minutes at 10 000 %, peaked at:

- **1.32–1.36 GB** resident per match renderer;
- **6.4 GB** for the whole app.

That is about 1.3 GB a match over a fixed 1.3 GB (main, GPU and utility processes). The tool
budgets **1.4 GB** a match (`INSTANCE_BYTES`, `shell/tool.mjs`) and suggests
`min(cores − 1, free RAM ÷ 1.4 GB, 32)`. Those four matches finished eight game minutes in 31 wall
seconds on 8 cores, about 15× real time each with four running at once.

A 32-bit process cannot hold that, so the tool refuses to start on `ia32` (the i386 AppImage, the
32-bit Windows app) rather than half-run.

## The combat log

The match log ([docs/match-log.md](match-log.md) "Combat") counts every blow into a 30-second
COMBAT line in every match. With the tool's **Combat log** output it also writes one `HIT` line
per blow, which the runner files in `run-NNN_seed-S.combat.log` beside the match log. Diffing two
runs' combat logs gives the first blow that differs, which is how the spawn-lock finding above
was made.

## Its own data, its own engine folder

The tool keeps the last setup and recent maps in `headless-tests/` in OpenWar3's data folder
(`OURS` in `electron/dataDir.mjs`). It runs with its own Chromium folder
(`headless-tests/Chromium/`), so it can run beside an open game: two processes on one Chromium
profile fight over its databases. It always uses the software renderer, since it draws nothing.
