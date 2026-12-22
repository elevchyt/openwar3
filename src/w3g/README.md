# `src/w3g/` — translating Warcraft III replays (issue #459)

A Warcraft III replay (`.w3g`) cannot be played by OpenWar3 and cannot be converted to an
OpenWar3 replay (`.o3r`) file to file. This directory is the layer that gets from one to the
other anyway, and it is being built in pieces.

| piece | state | what it is |
|---|---|---|
| reader | **done** | `.w3g` bytes → who played, on what, and every action with its game time |
| coverage | **done** | of what real replays hold, how much OpenWar3 has a command for today |
| timeline | **done** | the action stream → INTENTS: each order with the selection it applied to, every object id typed |
| binding | **done** | the original game's unit ids → the units of an OpenWar3 match (`bind.ts`) |
| re-enactment | **done, 1v1** | a live match whose seats are fed the translated commands (`driver.ts`); the ordinary recorder writes the `.o3r` |
| state track | **done** | `.w3ga`: what the REAL game did with the inputs, read from its Observer API while it plays the replay (`w3ga.ts`, [docs/w3ga.md](../../docs/w3ga.md)) |
| steering | **done** | with a `.w3ga`, the match is held to the original's state; each correction is a recorded `fix` input (`steer.ts`, `game/replayFix.ts`) |
| converter | **done, one replay** | `tools/replay-converter/convert.mjs`: a `.w3g` (+ `.w3ga`) → an `.o3r`, in a headless browser of its own ([README](../../tools/replay-converter/README.md)) |

Only 1v1 has been run. A team game needs nothing new in the driver (a seat per player), but
resource gifts and alliance changes are skipped today, and those are a team game's.

## Why it is a re-enactment and not a conversion

- A `.w3g` holds **no state** — no positions, no hit points, no banks. It is the lobby and
  the players' inputs, exactly as an `.o3r` is (docs/replays.md). The state track a trained AI
  would learn from can only come out of a simulation.
- Its orders name no unit. An order applies to the player's **current selection**, and a
  selection is a list of the original engine's own object ids (`ObjId`, two 32-bit numbers),
  which exist only inside that engine's run of that match.
- OpenWar3's sim is not Blizzard's, bit for bit. A re-enacted match DRIFTS from the original:
  what survives is what the player decided (build order, tech, expansions, hero and skill
  choices, item buys, where the army was sent), not the outcome of each fight.

So the product of this layer is an `.o3r` recorded by a real OpenWar3 match that was played by
the replay's hands, marked as translated and carrying a measure of how far it drifted.

## What the reader gives the next piece

Read off a replay 1.30.4 wrote itself — these are why binding is possible at all:

- `subgroup` (0x19) follows nearly every selection change and names the selected unit's
  **TYPE** beside its id: `{ item: 'uaco', unit: [13079, 13085] }`. Most ids therefore arrive
  already typed.
- A building's id first appears as the target of a `smart` whose point is the building's own
  position — and that position is the point of the `build` order a few seconds earlier.
- Preplaced units (the hall, the first workers) are selected within seconds, with their type.

## The contract

1. **Nothing in the shipped game imports from this directory.** The one door in is the dev
   boot's `?w3g=` (`src/dev/devBoot.ts`), a DYNAMIC import of `dev.ts`, served replays only by
   the dev server's `/w3g/` endpoint (`tools/vite-plugin-w3g.ts`, `apply: "serve"`). The game
   gives the driver two seams, both inert unless a dev boot sets them:

   | seam in the game | what it is |
   |---|---|
   | `RtsController.seatDriver` | ticked in the AI block beside the computers — so what it gives through `execute` is recorded with the Ai phase, exactly as a computer's decisions are, and the `.o3r` plays back WITHOUT the driver |
   | `RtsController.seatDriverParts()` | the sim and the four object registries the driver translates against |
   | `MapViewerScene.devSeatDriver(make)` | installs a driver on the running match and hands it `seatLeft`, the LAN leaver's path, which the recorder keeps as `pev left` |

2. **This directory imports from the game at NAMED SEAMS only**, one-way:

   | seam | what it takes |
   |---|---|
   | `src/jass/orders.ts` | `orderIdToString`, the item-slot order ranges — one table of order ids for the engine and for this |
   | `src/game/commands.ts` | the `Command` TYPE (world.ts re-exports it) |
   | `src/game/formations.ts` | `groupTargets` — a group's move spread out as the player's own click is (live.ts) |
   | `src/game/fixes.ts` | the `Fix` TYPE — a correction the steerer asks the match for (`RtsController.fix`) |
   | `src/game/rts.ts`, `src/ui/lobby.ts`, `src/world/mapInfo.ts`, `src/data/races.ts` | types and `OBSERVER_PLAYER`, in `live.ts` / `dev.ts` only |

   The reader itself (`reader.ts`, `container.ts`, `setup.ts`, `actions.ts`, `stream.ts`,
   `index.ts`) imports nothing at all — not even an inflate, which the caller hands in. The
   driver and the binder see the match only through `world.ts`'s narrow interfaces, which the
   real `SimWorld` satisfies structurally, so `tools/tests/w3g-driver-test.cjs` drives them against
   a dozen plain objects.
3. **No Blizzard code and no GPL code.** The format is read from its public description
   ("w3g_format.txt" and "w3g_actions.txt", blue & nagger) and proved against real files.
   Other replay parsers may be studied; none is lifted.
4. **A layout is not trusted until a real file has read clean through it.** An action has no
   length of its own, so one wrong layout derails the rest of its command block. The ids
   marked UNVERIFIED in `actions.ts` are from later community notes; the coverage report
   coming back with no `unparsed` rows over a corpus is what verifies them.
5. **No replay file is committed.** The test (`tools/tests/w3g-parse-test.cjs`) writes its own
   replay byte by byte. A corpus lives outside the repository (`.w3g/` in the checkout is
   gitignored, or point `OPENWAR3_W3G` at a folder).

## Files

- `reader.ts` — the bounds-checked byte cursor, `W3gError`, rawcode and order-id helpers.
- `container.ts` — the header and the zlib blocks (16-bit sizes; 32-bit from 1.32, found by
  the zlib magic when the version field disagrees).
- `setup.ts` — players, the encoded settings string (map path, checksum, options), the slot
  records (team, colour, race, computer), the random seed, Reforged's 0x38 player metadata.
- `actions.ts` — every action id with a layout, as a typed `W3gAction`.
- `stream.ts` — time slots (the file's only clock), chat, leavers.
- `index.ts` — `parseW3g(bytes, inflate)`.
- `coverage.ts` — `classify` (an action → the OpenWar3 command or event it becomes) and the
  report.
- `timeline.ts` — `buildTimeline`: replays the selection, subgroup and control-group actions so
  every order carries the object ids it applied to, and collects what is known of each id (its
  type, where it was first aimed at, which player first ordered it).
- `w3ga.ts` — the `.w3ga` format: its writer (Observer API snapshots → lines) and its reader (docs/w3ga.md); imports nothing, like the reader.
- `steer.ts` — `Steerer`: the original's `.w3ga` state laid over the match, as recorded corrections (docs/w3ga.md "Steering").
- `world.ts` — the narrow picture of a match the driver needs (`WSim`, `WTables`, `DriverHost`).
- `bind.ts` — `Binder`: a file's object id → one of our units.
- `driver.ts` — `ReplayDriver`: the intents, translated into `Command`s and given as they fall due.
- `live.ts` — `liveHost`: a running `RtsController` as a `DriverHost`.
- `dev.ts` — the dev boot's half: fetch a replay, set the lobby up from it, attach the driver.

## Coverage

```bash
pnpm w3g:coverage <folder or file>...
```

Prints, over every `.w3g` found: versions, the share of actions by status, each kind of action
with what it maps onto, and what was not covered — including every action id with no layout
together with the action that came BEFORE it (an unknown id that always follows one known id
means that one's layout is read short). `--dump <file>` prints one replay's setup and first
actions instead; `--json <out>` writes the numbers.

A status is one of: `mapped` (OpenWar3 has a `Command` or a replay event for it), `state` (it
changes the selection, which the translator keeps), `ignored` (interface only), `unmapped`
(read, and nothing takes it yet), `unparsed` (bytes we could not read — the number that must
be zero).

`mapped` means a command EXISTS for that kind of action. It does not mean the translation is
written, and it says nothing about whether the unit the order was for can be found — that is
the binding piece's number, and it does not exist yet.

### Measured so far

51 replays, 14.6 game hours, 1 006 700 actions: 42 random W3Champions 1v1 ladder games plus
nine from top players (LabyRinth, Grubby, Toxi, LawLiet), 47 of them Reforged 2.0 (build
7003) and four 1.36 (build 6117). None refused; ONE action unparsed — an `0x79` at the start
of a command block, which loses the 20 bytes behind it. 394 actions read and unmapped (0.04 %),
nearly all order ids with no string in our table (852702, 852706, 852027 …) and the map
script's `"T"` sync data.

## Re-enactment

```bash
OPENWAR3_W3G=~/replays pnpm dev        # or drop the files into .w3g/ in the checkout
# then open  http://localhost:5173/?dev&w3g=1v1/<file>.w3g
```

The dev boot reads the replay, opens its map (by file name, from `Maps\` — the W3Champions
maps are not in the install and must be copied into `Maps\W3Champions\`), and starts a match
set up FROM the file: its seed, each player's race (read off the hall and workers they
ordered), each player in the start location nearest the median of their first six order
points, both seats "user" and this machine an OBSERVER, with the fog unexplored. The driver
then hands the match every order as its game time comes. The loser LEAVES when the original's
did (a leave of reason 7), which is what ends the match and the `.o3r` with it.

### Binding

A file's object id is bound to the **oldest free unit of that seat with the file's type**,
kept while it lives, and bound again if it dies (the file goes on using the id, our match
already lost the unit). The type is known for nearly every id (the subgroup action). An order's
TARGET is the bound unit, else what stands at the target point: an item, a mine, a unit of
that type within 512, any unit within 160, a tree.

### Translation

A right-click is resolved the way `rts.ts` `moveAt` / `orderOnBuilding` resolve the player's
own: a building sets its rally; an enemy is attacked, a destructible attacked by force; our
own building takes the resources back, resumes the build, is repaired or garrisoned, else
followed; a transport is boarded; a mine is mined (or entangled, or entered); a tree is
harvested; the ground is a formation move. A rawcode order is a build at a point, else by what
the rawcode IS: learn a skill, revive a dead hero, upgrade a building, train, research, buy.

Two rules close most of the gap between "the original took this order" and "ours refused it":

- **Let out.** An order refused to a unit inside a hold is preceded by an `unloadone` and
  tried again — our Wisps are inside the Entangled Gold Mine in a second, and the file's first
  orders to them were refused.
- **Retry.** A refused OBJECT order (train, research, upgrade, build, revive, buy, learn) is
  held and given again every 0.5 game s for 30 s. The original game TOOK it, so a refusal
  means our match is slightly behind (a slower first trip to the mine); it lands late, counted
  `late`, rather than never.

### Drift

Every intent ends in one of: issued, refused, `noUnits` (the units it was for are gone, or were
never made), or skipped (pings, alliances, item give/drop). `stats` counts them and `trail`
keeps the last 400 failures with the bank, the building's state and the unit's own.

Measured on one W3Champions ladder game (orc vs night elf on Scrimmage, 5:08, Reforged 2.0),
re-enacted at Sim Speed 2000 %:

| | |
|---|---|
| intents | 469 |
| issued | 425 (8 of them late, 7 let out of a hold first) |
| refused | 7 |
| no units | 33 — nearly all orders to the Demon Hunter after OUR fight killed him at 3:57; the original's lived to level 3 |
| skipped | 4 |

The economy is checked against W3Champions' own score sheet for the match
(`website-backend.w3champions.com/api/matches/<id>` → `playerScores[].resourceScore`), which
counts what our score screen counts (`sim/matchStats.ts`, bounty excluded):

| at the end | gold mined | lumber |
|---|---|---|
| orc | 2710 / original 2650 | 520 / 820 |
| night elf | 2250 / original 2720 | 945 / 960 |

Three bugs this comparison found, each fixed in the driver and pinned in the test: a rally on
the Entangled Gold Mine was set as "follow the building" (trained Wisps stood beside it — the
night elf was at −38 % gold), a target found by its spot was bound even when it was another
TYPE (the Demon Hunter's id went to a murloc standing there, and every order to the hero with
it), and an untyped id bound to the seat's oldest non-building (an Archer's id to a Wisp).

What is NOT matched from the `.w3g` alone: fights. The two engines differ, every difference
compounds, and once a unit dies here that lived there its orders have no body. With a `.w3ga`
beside the replay, the steerer (`steer.ts`) puts the match back where the original was at
every sample: banks, heroes, unit counts, lost buildings and research (docs/w3ga.md
"Steering").

One W3Champions map's script throws on this game (`war3map.lua:12058 attempt to index a nil
value (local 'killingUnit')`) — a map-compatibility issue, not the driver's.
