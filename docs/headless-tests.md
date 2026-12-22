# Headless tests — many matches at once, nothing drawn

The **Headless Test Tool** runs a batch of real OpenWar3 matches unattended: hidden windows of the
game page, each playing one match at a chosen seed and speed. Each match is written out as a
replay, a match log, a combat log (on by default) and the map script's complaints. It is for map makers
("does my map still play out, on these twelve seeds, in two minutes instead of two hours") and
for us (AI regressions, determinism).

The tool's own README ([`tools/headless-test-tool/README.md`](../tools/headless-test-tool/README.md))
covers how to use it. This page is the engine side: what a headless instance is, and the rules
that keep it the real match.

## The pieces

| Piece | Where | What it does |
|---|---|---|
| The tool window | `tools/headless-test-tool/ui/` (`headless-tests.html`, Vite's second entry) | The Setup and Runs screens, built from `@openwar3/ui/dom` and `@openwar3/ui/dom/forms` |
| The runner | `tools/headless-test-tool/runner/` | Plain Node: expands a batch into jobs, plays a ROUND of `matches` at once and the next only when the whole round has ended, runs the watchdog, writes the output folder as runs finish, and provides the CLI |
| The shell | `tools/headless-test-tool/shell/` | The Electron half: the `ow3lab` bridge (`labPreload.cjs`), the hidden instances and their `ow3headless` bridge (`headlessPreload.cjs`) |
| The instance | `src/headlessBoot.ts`, `src/headless/` | The game page's third boot (after the game and the replay window): mounts the install, starts the job's match, pumps frames, reports, and hands back the replay and the scores |
| The entry | `electron/main.mjs` `TOOL_MODE` | `--test-lab` opens the tool; `--headless-batch` runs the CLI with no window |
| The launcher | `packaging/headless-tests-launcher.nsi` | **OpenWar3 Headless Tests.exe** in the Windows install folder: starts `OpenWar3.exe --test-lab` and leaves. Compiled by the build's `afterPack` hook (`packaging/after-pack.cjs`) with electron-builder's own `makensis`, and laid in by `packaging/windows-installer.nsh`, 64-bit installs only. No Start Menu entry and no shortcut, by the developer's choice |
| The icon | `tools/make-icon.mjs` | The wordmark with Lucide's `flask-conical` badged bottom-right: `build/headless-tests.ico` for the launcher, `public/headless-tests-256.png` for the tool's windows |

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

What the tool can claim, measured on Echo Isles at 10 000 %, eight game minutes a run (December
2026). The playback column was measured with the tool's own "verify each replay" option, which
played every replay back in its window; it was removed afterwards at the developer's request.
The dev build's `?dev&replaycheck=10` still checks a replay by hand (docs/replays.md):

| Seats | Same seed, run against run | Every replay plays back to the same match |
|---|---|---|
| Two **Computer+ Insane** (orc, human) | seeds 99 and 4242: 3 of 3 identical | yes, 48 of 48 checks |
| Two **classic Normal** | seeds 99 and 4242: 3 of 3 identical | yes, 48 of 48 checks |
| Two **idle** seats | seeds 99 and 4242: 3 of 3 identical | yes, 48 of 48 checks |

A **Lua** custom map holds too. Legion TD 11.5-beta5 (`war3map.lua`, 12 idle player seats against
the map's own West/East Legion computers and their waves on the two Kings), 10 000 %:

| Seed | Run against run | Playback |
|---|---|---|
| 99 | 3 of 3 identical (the script ends the game at 6:10) | 36 of 36 checks |
| 4242 | 3 of 3 identical (ended at 6:52) | 41 of 41 checks |

A Lua map's `math.random` IS the script's game stream, seeded from the match's seed, and its
`os.time()` starts on a date drawn from that seed and runs on game time (compat/lua/host.ts
`installRandom`, compat/lua/osLib.ts), so a seed decides a Lua map's rolls exactly as a JASS
map's. Nothing a PLAYER builds is exercised here: the map offers a computer seat nothing to do.

Without playback checking, three more seeds each (7, 4242, 31337) also gave 3 of 3 identical
for both AIs. Before the fixes below, Computer+ seed 99 parted at 3:00 run against run, and every
computer match's replay parted at 2:00–3:10.

Three fixes got it there. Each was found by this tool, and the last two by its combat log and the
dev build's state dumps:

- **The unit order.** The world's unit `Map` was filled in the order each preplaced unit's
  model arrived, and the sim iterates it, so a playback parted at 0:10.
  `SimWorld.sortUnitsById()` runs when the start hold lifts, once, before the first step.
- **The stray first step.** The new world could STEP in the gap between the map loading and
  `beginMatch` taking the start hold. That gap is setup awaits, and frames run through them.
  The match then counted step zero from the world's second step, with its clock (`elapsed`) a
  step ahead. Every unit's acquire scan is phased on that clock (`acquireRearm`), so in the first
  fight against creeps a freshly trained Footman picked up its target on a different step. The
  replay's playback did not take the stray step, because the live match's time limit stopped
  the loop. Idle seats never fight, so their timers never showed it. The world is now held from
  the moment `loadMap` makes it. This applies to every match, not only headless ones.
- **The summon's spawn lock.** The first blow that differed between two live Computer+ runs was
  a summoned Water Elemental's missile, landing 0.2 s later. The lock is the one fact the sim
  still takes from a model: the Birth clip's length, written when the body ARRIVES (`summonBirth`
  → `RtsController.beginSummonBirth`). So a run under more load locked it on a later step. A
  replay carries the lock as an input (`{k: "lock"}`, docs/replays.md), but two live runs each
  took it from their own load timing. A headless world now waits for a summon's body before it
  steps again (`MapViewerScene.bodiesOwed`), so the lock always lands right after the step that
  made the summon. A match on screen cannot wait and still takes the lock when the body arrives;
  its replay keeps it as an input.

A match played by hand has a seed too: the dev tools (`/dev`) show it under every tab with a
**Copy** button (`DevToolsDrawer.buildSeed`), and the match log's header records it, the rolled one
included. Typed into a box of the tool's Seeds window it replays that match's ROLLS. It replays the whole match
only where no player's hands were in it, since a player's clicks live in the replay, not in the seed.

A seed typed more than once is a real check. If runs part, the results say at what game second, and
that is a determinism bug in the engine. Turn on the combat log and diff the two runs'
`.combat.log` files: the first line that differs names the unit and the moment.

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
per blow, which the runner files in `run-NNN_seed-S.combat.log` beside the match log, in the match's own `run-NNN_seed-S/` folder. Diffing two
runs' combat logs gives the first blow that differs, which is how the spawn-lock bug above was
found.

## Its own data, its own engine folder

The tool keeps the last setup and recent maps in `headless-tests/` in OpenWar3's data folder
(`OURS` in `electron/dataDir.mjs`). It runs with its own Chromium folder
(`headless-tests/Chromium/`), so it can run beside an open game: two processes on one Chromium
profile fight over its databases. It always uses the software renderer, since it draws nothing.
