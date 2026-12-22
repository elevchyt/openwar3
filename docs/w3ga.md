# `.w3ga` — a Warcraft III replay's state, as the real game reported it

A `.w3g` holds the lobby and the players' inputs and **no state** — no bank, no hit point, no
count of anything ([`src/w3g/README.md`](../src/w3g/README.md)). Re-enacting one in OpenWar3
therefore drifts, and nothing in the file says by how much or where. A `.w3ga` ("advanced") is the
missing half: what the ORIGINAL engine did with those inputs, read from the real client while it
plays the replay.

    testReplay2.w3g  ──(real Reforged client + its Observer API)──►  testReplay2.w3ga
         inputs                                                          state

| piece | state | what it is |
|---|---|---|
| API reader | **done** | [`tools/replay-converter/observe.cjs`](../tools/replay-converter/observe.cjs): the game's Observer API, read from Linux through Wine's shared section |
| recorder | **done** | [`tools/replay-converter/record.cjs`](../tools/replay-converter/record.cjs): `prepare` / `watch` / `restore` around a playback in the real game |
| format + reader | **done** | [`src/w3g/w3ga.ts`](../src/w3g/w3ga.ts): the writer (snapshots → change lines) and `parseW3ga` |
| hands-off recording | **done** | [`docs/w3ga-recording-workflow.md`](w3ga-recording-workflow.md): an agent with computer use plays the replay |
| conversion | **done** | [`tools/replay-converter/convert.mjs`](../tools/replay-converter/convert.mjs): `.w3g` + `.w3ga` → `.o3r`, the re-enactment STEERED to the original (below) |

## Where it comes from: the Observer API

Reforged (1.32 and later) publishes what an observer overlay shows into a named shared section,
`War3StatsObserverSharedMemory`, and refreshes it while a match or a **replay** runs. It is the
door the game itself offers to tools beside it (streaming overlays read it), so nothing of the
game's is read out of its process, patched or shipped, and nothing in the map or the replay is
changed — the game plays exactly the match the players played.

- **The section is the game's.** It exists whenever the client runs (version field 3001 on
  3.0.1.24371), with its refresh rate at 0: off. A reader turns it on by writing a rate.
- **Under Proton it is a file.** Wine keeps a named section as a memfd that the wineserver (and
  the game) hold open, so a Linux process of the same user reads and writes it as
  `/proc/<pid>/fd/<n>` — found by its link name `wine-mapping` and its size, 181,219,642 bytes
  rounded up to a page. No Windows program and no compiler are needed.
- **The layout** is the community's reading of it (the MIT `warcraft3-stats-observer` crate and
  the `war3structs` package behind war3observer), checked field by field against the live client:
  a packed header (version, refresh rate, then in-game flag, clock, seat count, game name, map
  path), 28 seats of 6,416,738 bytes each (bank, then 999-entry lists of heroes, buildings,
  research, unit kinds, the queue and items), and 999 shops. `tools/replay-converter/observe.cjs` is the one
  copy of the offsets.
- **The refresh is WALL time.** The client takes 200 ms at the fastest (a lower rate is raised
  to 200). Measured: at 1X the clock moves 200 ms between refreshes, at 8X 1,600 ms. So the replay
  speed is the resolution — 4X gives a sample every 0.8 game seconds — and a sample's clock is
  always a multiple of the engine's 25 ms step.
- **The game writes its own rate when a replay loads** (2000 ms), over the one a reader set, and
  takes a reader's rate again mid-replay. The recorder therefore puts 200 back on every tick;
  setting it once before the replay left the first run at one sample every 8 game seconds.
- **A read can tear**, since the game writes while we read: the recorder keeps a sample only if
  the clock did not move during it.

`node tools/replay-converter/observe.cjs --on` prints what the API holds right now.

## Why not a map script

The first version laid an observer script of ours into a copy of the map (Lua: triggers on every
unit event, `Preload` files out) and played the replay on that. It recorded far more — every blow
with its damage, every order and cast, positions — but **the replay played a different game**: on
testReplay2 (W3Champions, 25:18) the observed run ended with 6 deaths where the real match had
about 111 kills. Bisected on 2026-12-20, every run checked against the untouched map's own ending
(447 gold, 992 lumber, 63/82 food; score 104,027 to 85,519):

| the map's script | the game |
|---|---|
| untouched, archive re-saved | the real match |
| a comment added | the real match |
| 20,000 throwaway Lua tables made at load | the real match |
| `main` chained to an observer that does nothing | the real match |
| `main` chained to the observer | different by 2:00 (no hero, 12/12 food) |

So the script's WORK changes the match, not its presence. The replay's orders name units by the
engine's internal object ids (15,724 … 16,193 for the starting units, about 23 apart), and the
observer's triggers, events, timers and region are agents that most likely draw from the same
counter — every unit made after the observer started was then a different object from the one
the orders name. A map observer could only work by creating every object of its own once, at a
known moment, and rewriting the replay's later ids by the offset; that was set aside for the API.
The script version is in git history if it is ever wanted again (its `Preload` export and
`EVENT_PLAYER_UNIT_SELECTED` firing during playback both worked).

## Recording one

```bash
npx tsc -p tools/tsconfig.w3g.json
node tools/replay-converter/record.cjs prepare ~/Downloads/testReplay2.w3g --docs "<…/Documents/Warcraft III>"
node tools/replay-converter/record.cjs watch   ~/Downloads/testReplay2.w3g --docs "<…/Documents/Warcraft III>"
```

`prepare` copies the replay, unchanged, to `Replays\w3ga\current.w3g`. `watch` (with the game
running) turns the API on, waits for a FRESH start of that replay's map, keeps every sample whose
clock moved, and writes `testReplay2.w3ga` beside the replay when the clock has stood at the
replay's end for three seconds — or, after a minute of nothing, writes what it has and says
`INCOMPLETE`. It removes the copy and turns the API off again. The playback itself is started in
the game (the workflow doc has the clicks): the client only comes up signed in when the
Battle.net app launches it.

## The format

Text, one record a line: `<ms> <kind> <fields>`. `<ms>` is the game clock, the one a `.w3g`'s time
slots add up to. A record is written when what it says CHANGED since the last sample, so a value
holds until the next line about it. The first line is `W3GA 2`, and `# key: value` lines under it
are the recorder's (the replay, its length, the map, the sample count). A rawcode is its four
characters (`#xxxxxxxx` when one cannot be printed); `-` is none.

| kind | fields | what |
|---|---|---|
| `H` | `v= source= refresh=` | the header; `refresh` is the API's rate in wall ms |
| `pl` | seat race team color type handicap name | a seat (race 1 human 2 orc 3 undead 4 night elf; type 1 player 2 computer) |
| `r` | seat result slotState | how a seat stands (result 0 victory 1 defeat 2 tie 3 none yet; slotState 1 playing 2 left) |
| `s` | seat gold lumber foodUsed foodCap goldMined lumberMined goldUpkeepLost lumberUpkeepLost goldTax lumberTax apm | the bank and its lifetime counters |
| `h` | seat n type level xp hp maxHp mana maxMana dealt taken selfDamage healed deaths kills selfKills heroKills buildingKills aliveMs | one hero; `n` is its place in the seat's list, the order the heroes came |
| `ha` | seat n ability level isHero dealt healed cooldown remaining | one of a hero's abilities — written when its level or totals move, or when its cooldown goes UP (a cast) |
| `hi` | seat n slot item charges | a hero's belt slot (`-` empty) |
| `ut` | seat type alive total dealt taken healed | a kind of unit: how many stand, how many were ever made, and the kind's damage totals |
| `st` | seat type/built%/upgrade% … | the seat's buildings, the whole list |
| `up` | seat tech level max progress% | research |
| `q` | seat type/progress%/kind … | what is being trained (kind 1), researched (0) or revived (2), the whole list |
| `it` | seat item level collected purchased sold used destroyed dealt healed | an item kind, counted |
| `sh` | n type owner item/stock/max … | a shop's stock |
| `end` | `complete` / `incomplete` | whether the replay was seen to its end |

Derived, in `w3ga.ts`: `unitLosses` (between two `ut` lines of a kind, `alive before + made −
alive now` — an upgrade into another kind counts as a loss of the old one) and `heroDeaths` (each
rise of `deaths`).

## What it does not hold

The API is an OVERLAY's view, so the `.w3ga` is too:

- **No single unit.** Units are counted by kind; only heroes are one by one. No position, no
  facing, no hit points of a non-hero, and so no `.w3g` object id is bound to anything here.
- **No single blow, no roll.** Damage is a running total per hero, per unit kind, per ability and
  per item; a critical strike or a miss is not visible on its own.
- **No orders, no deaths as events** — a death is a count that fell, at a sample, within the
  sample interval.
- **Nothing between samples**: at 4X, 0.8 game seconds. A total is still exact at every sample.
- **Nothing after the match is decided.** On testReplay2 the `r` lines turn to victory/defeat at
  1,472.7 s (24:32, the loser leaves) and no bank moves after 1,471.9 s, though the replay runs to
  1,518 s. W3Champions' page has 19,206 gold mined against the file's 19,199; lumber (6,366 /
  3,620) and the loser's gold (11,459) are exact.

What it does give is exact, and is the game's own: banks and lifetime income, every hero's
level, experience, hit points, mana, kills, deaths, abilities and belt, every kind's count, what
was building, researching and training, and the shops' stock — the yardstick a converted `.o3r`
can be measured against, sample by sample.

## Steering: the original's state laid over the re-enactment

A `.w3g` re-enacted in OpenWar3 ([`src/w3g/README.md`](../src/w3g/README.md)) drifts: the two
engines do not fight alike. With a `.w3ga` beside the replay, the converter also STEERS it
([`src/w3g/steer.ts`](../src/w3g/steer.ts)): at every sample it compares each seat with the
original and corrects what differs.

| what | how |
|---|---|
| bank | set to the original's whenever it differs |
| heroes | paired by type, in the order they came; level and experience raised, life and mana set when more than 10 % / 20 % of the pool apart, killed when the original's is dead, revived at the hall when it stands, each belt slot set; one the original had and ours never trained is made after 20 s |
| units | by kind (`ut`): ours above the original's count for 4 s — the most wounded are killed; below — the missing ones are made beside the others of that kind, else at the hall |
| buildings | after 4 s: one of ours whose next tier the original has instead (our Town Hall, its Keep) is UPGRADED in place; one the original no longer had is destroyed; a FINISHED one the original had and ours never began is made at the spot its player ordered it built — the `.w3ga` has no positions, the `.w3g`'s build order does (`src/w3g/sites.ts`) |
| research | a level the original reached is granted, with its unit swap |

The upgrade rule exists because the API lists a hall under its OLD type while it upgrades and under
the new one when it is done: a Keep finished four seconds later here than there used to read as
"a Town Hall the original no longer has", and was destroyed.

Every correction is an INPUT of the `.o3r`: a `fix` event (`src/game/replay.ts`), applied by
[`src/game/replayFix.ts`](../src/game/replayFix.ts) both when it is made and on playback. It
names everything it touches by id (which unit to kill, which hero to level) — decided once, when
it was recorded — so the replay plays back the same with neither the `.w3ga` nor the steerer, and
a change to the steering rules never changes an `.o3r` already written. The grace periods and
slacks are ours: the two matches are a few seconds apart in everything, and a Footman trained at
3:02 there and 3:05 here is not one to make and then kill.

## Status

Where the conversion stands and what is next — the memory-reading question included — is
kept in one place: [`tools/replay-converter/README.md`](../tools/replay-converter/README.md) "Status".

## Tests

- `tools/tests/w3ga-test.cjs` — the writer (change-only lines, a cast found by its cooldown, a name
  with a space), the reader and the derived losses and deaths, and the API's byte layout read
  back from a section built by hand. No install and no game needed.
