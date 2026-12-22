# Headless Test Tool

Runs many OpenWar3 matches at once with nothing drawn, at a chosen seed and speed, and writes each
one out: a replay, a match log, a combat log and what the map's script tripped on. How the engine
side works, the determinism findings and the RAM numbers are in
[docs/headless-tests.md](../../docs/headless-tests.md).

## Opening it

It is part of the OpenWar3 desktop app (64-bit only), not a separate download: every install and
every update brings it. There is no Start Menu entry or desktop shortcut for it.

- **Windows:** **OpenWar3 Headless Tests.exe** in OpenWar3's install folder (`Program Files\OpenWar3`
  by default), beside `OpenWar3.exe`. It wears its own icon: the wordmark with a flask.
- **Linux:** the AppImage is one file with no folder, so start it with `--test-lab`.
- Either platform: `OpenWar3 --test-lab`.
- From a checkout: `pnpm build`, then `npx electron electron/main.mjs --test-lab`. Set
  `OPENWAR3_DEV_URL=http://localhost:5173` to use a running `pnpm dev` instead of `dist/`.

It reads the Warcraft III install the game already knows. Pick one in the game first.

## The screens

**Setup**

- **Map**:
  - the install's maps, grouped by folder, with a search box;
  - your recent files;
  - **Browse…** for a map anywhere on disk.

  Picking one shows its name, players, size and tileset, script language, and whether Computer+
  plays it.
- **Players**: one row per seat the map offers. Each seat is one of:
  - a computer, Easy, Normal or Insane;
  - Idle player: a seated person who never acts, which many custom maps need before they start;
  - Closed.

  Each seat also has a race and a team. A map's own computer seats and fixed forces are locked as
  the lobby locks them. The **Computer+** box under the seats (ticked by default) makes every
  computer seat Computer+; unticked they play Blizzard's AI. On a custom map with no Computer+ of
  its own, they play Blizzard's AI either way. Every match is played with the game's own
  visibility (unexplored ground, fog of war on).
- **Run**:
  - **Matches**: how many play at once, one ROUND. The hint suggests a count from your cores and
    free memory, at about 1.4 GB a match.
  - **Repeat** (the "i" beside it explains it): how many more rounds after the first. Each round
    starts when every match of the one before it has finished, so 4 matches with Repeat 2 is 12
    matches, never more than 4 at a time.
  - **Seeds**: says how many matches have a seed of yours; **Edit…** opens the Seeds window, a
    grid with one row per round and one box per match. A box left empty gives that match a fresh
    random seed (recorded in the results); a number plays that seed. Each row has **Same as round
    1** and **Clear**, and **All random** empties the grid. Type a seed more than once, in one
    round or across rounds, and the batch checks those matches came out the same.
  - **Game speed**: 100–10 000 %. The slider and the field are one value.
  - **Stop after** N game minutes, or sooner when the match is decided.
  - **Results folder**.
  - What to save: replay, match log, combat log and script report.
- **Save configuration as… / Load configuration** (the two icon buttons at the far left of the
  Setup/Runs tabs) write and read the whole setup — map, players, run settings and results
  folder — as a `batch.json`, the same file the command line takes (it ignores the folder;
  `--out` is that). The tool also remembers your last setup and restores it when it opens.
- On a map with forces of its own, the Players list puts each seat under its force's name, as the
  game's lobby does, and scrolls when the map has more seats than fit.

**Runs**: one row per match, showing:

- seed, state, game clock, achieved speed, progress and result;
- **Watch replay** (opens it in OpenWar3), **Log**, **Combat**, **Script** and **Stop**.

Above the rows are the batch's progress (with the round, when there are several), wins by team,
problems, and, when some matches shared a seed, the determinism result. **Open folder**, **Run again** and **Stop all** sit under the table.

## The command line

```bash
OpenWar3 --headless-batch batch.json --out ./results --matches 4 --repeat 2
```

`--matches` and `--repeat` override the file. Progress goes to stdout: a line whenever a run
changes state, and a status line every ten seconds. The exit code is:

- **0** when every run played out (decided, its time limit, or the map ended it);
- **1** when any run did not;
- **2** when the batch could not be read or there is no build.

**Windows:** OpenWar3.exe is a GUI program, so `cmd.exe` does not wait for it and shows none of
its output. Use `start /wait OpenWar3.exe --headless-batch …` and read `%ERRORLEVEL%`, then read
the results folder. The folder is the result in any case; stdout is a convenience.

A minimal `batch.json`. Everything it leaves out takes the tool's default:

```json
{
  "version": 1,
  "job": {
    "map": "Maps\\FrozenThrone\\(2)EchoIsles.w3x",
    "speed": 4000,
    "gameMinutes": 20,
    "slots": [
      { "id": 0, "controller": "computer", "ai": "plus-insane", "race": "orc", "team": 0 },
      { "id": 1, "controller": "computer", "ai": "normal", "race": "human", "team": 1 }
    ]
  },
  "matches": 4,
  "repeat": 1,
  "seeds": [[1337, 1338, null, 1340], "random"],
  "outputs": { "replay": true, "matchLog": true, "combatLog": true, "script": true }
}
```

Field values:

- `ai`: `easy`, `normal`, `insane`, `plus-easy`, `plus-normal` or `plus-insane`. A computer seat
  that leaves it out is `plus-normal`, Computer+ (Normal) — the same as a new map's two seats in
  the tool. On a map Computer+ does not play, a `plus-*` seat is Blizzard's AI at that rung.
- `controller`: `computer`, `idle` or `closed`.
- `matches`: 1–32 at once. `repeat`: rounds after the first (the batch holds at most 256 matches).
- `seeds`: one entry per round, the first and then each repeat. `"random"`, or a list of exactly
  `matches` entries, each a whole number or `null` (a random seed for that match). A round left
  out is `"random"`.
- `wallMinutes`: the real-time limit per run. When it is left out, it is derived from the speed
  and the game minutes.

## The results folder

Each batch gets a dated folder of its own, so two batches never overwrite each other:

```
results/2026-12-21_16-32_EchoIsles/
  batch.json                      the exact batch, to run it again
  results.json / results.csv      one row per run: seed, state, end, game length, winner, scores, files
  run-001_seed-1337/               one folder per match, holding its files:
    run-001_seed-1337.o3r           the replay: open it in OpenWar3's View Replay
    run-001_seed-1337.log           the match log (docs/match-log.md)
    run-001_seed-1337.combat.log    one HIT line per blow (Combat log is on by default)
    run-001_seed-1337.script.txt    the map script's unknown natives, undefined globals and crashes, each once with a count
```

## Layout

| Folder | What |
|---|---|
| `runner/` | Plain Node: `batch.mjs` (the file format), `runner.mjs` (scheduling, the watchdog, output as runs finish), `output.mjs` (results, determinism), `cli.mjs` |
| `shell/` | Electron: `tool.mjs` (the window and its IPC, `INSTANCE_BYTES`), `instances.mjs` (hidden match windows), the two preloads |
| `ui/` | The page: `main.ts`, `style.css`, `lab.d.ts` (the `ow3lab` bridge's types) |

The test is `tools/tests/headless-runner-test.mjs`, in the `files` suite. It needs no game data,
so it runs in CI.
