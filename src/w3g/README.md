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
| batch / headless | not started | running a corpus without a browser, and marking the `.o3r` as translated with its drift |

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
   | `src/game/rts.ts`, `src/ui/lobby.ts`, `src/world/mapInfo.ts`, `src/data/races.ts` | types and `OBSERVER_PLAYER`, in `live.ts` / `dev.ts` only |

   The reader itself (`reader.ts`, `container.ts`, `setup.ts`, `actions.ts`, `stream.ts`,
   `index.ts`) imports nothing at all — not even an inflate, which the caller hands in. The
   driver and the binder see the match only through `world.ts`'s narrow interfaces, which the
   real `SimWorld` satisfies structurally, so `tools/w3g-driver-test.cjs` drives them against
   a dozen plain objects.
3. **No Blizzard code and no GPL code.** The format is read from its public description
   ("w3g_format.txt" and "w3g_actions.txt", blue & nagger) and proved against real files.
   Other replay parsers may be studied; none is lifted.
4. **A layout is not trusted until a real file has read clean through it.** An action has no
   length of its own, so one wrong layout derails the rest of its command block. The ids
   marked UNVERIFIED in `actions.ts` are from later community notes; the coverage report
   coming back with no `unparsed` rows over a corpus is what verifies them.
5. **No replay file is committed.** The test (`tools/w3g-parse-test.cjs`) writes its own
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
- `world.ts` — the narrow picture of a match the driver needs (`WSim`, `WTables`, `DriverHost`).
- `bind.ts` — `Binder`: a file's object id → one of our units.
- `driver.ts` — `ReplayDriver`: the intents, translated into `Command`s and given as they fall due.
- `quality.ts` — `QualityLog` (the outcome of every intent) and `qualityReport`: where a
  re-enactment stops being trusted.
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
the rawcode IS: learn a skill, upgrade a building, train, research, buy. A REVIVE is not a
rawcode (a hero rawcode at an altar is always its training): it is a TARGET order aimed at the
dead hero's own id, numbered by the hero's slot on the card — 852027/852028 at an altar,
852462–852464 at a Tavern (`isReviveOrder`; 98 of them over 51 ladder replays, every one aimed
at a hero). These were skipped as unknown order ids before the correction below.

Two rules close most of the gap between "the original took this order" and "ours refused it":

- **Let out.** An order refused to a unit inside a hold is preceded by an `unloadone` and
  tried again — our Wisps are inside the Entangled Gold Mine in a second, and the file's first
  orders to them were refused.
- **Retry.** A refused OBJECT order (train, research, upgrade, build, revive, buy, learn) is
  held and given again every 0.5 game s for 30 s. The original game TOOK it, so a refusal
  means our match is slightly behind (a slower first trip to the mine); it lands late, counted
  `late`, rather than never.
- **Behind the build.** An order to a worker still walking to a site the file told it to build
  on is QUEUED behind that build (`behindBuild`, counted). The original's worker usually stood
  on the site already, and an orc or night elf builder is inside its scaffold, where the clicks
  a player spams next reach nothing; ours, a second behind, had its build replaced — on one
  pro game the orc's first Burrow was never raised, every unit after it was refused for food,
  and the file was cut at 1:06. A Stop still stops. Not a HUMAN builder: a Peasant works from
  outside and the original's walked off its half-built Farm for the order that came next (the
  Altar placed two seconds later went up first); queued, our Altar came up 33 s late.

The explicit **Repair** order on our own building still going up is POWERBUILDING it, as the
game's own Repair button makes it (`rts.ts` `repairAt` → `resumeBuildAt`): a human player's
Peasants piling onto an Altar. Sent as a cast it reached nobody, and the human's Altar and
Barracks came up 20–50 s late.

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
| refused | 8 — the last is the Blademaster's revive (below), our orc short of gold |
| no units | 33 — nearly all orders to the Demon Hunter after OUR fight killed him at 3:57; the original's lived to level 3 |
| skipped | 3 |
| forced deaths | 1 |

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

What is NOT matched: fights. The two engines differ, every difference compounds, and once a
unit dies here that lived there its orders have no body. Nothing tries to steer the match
back — with TWO exceptions: a death the file proves (below), and money the file proves
("Grants").

### Forced deaths: a hero the file revives died

A .w3g records inputs, never deaths. But a REVIVE is a death the file does carry: the revive
order names the hero by its id, and that hero was dead then. The last order the file gave the
hero's id before the revive bounds the death from below, so the original's hero died somewhere
in `(last order, revive)`.

At the END of that window — just before the revive is handed out, so our own fight has had
every chance to kill the hero first — if our hero is still standing, it is killed
(`ReplayDriver.forceDeath`). If ours is already dead nothing is done and the ordinary revive
takes over. Presses of the revive button with no order to the hero between them are one death.
Only heroes, and only on a revive: an id going silent is never read as a death.

The kill is an INPUT, through the cheats' own recorded path: `RtsController.cheatSelected("kill",
ids, "w3g-revive")`, written to the .o3r as a `cheatsel` with `fix: "w3g-revive"` — so playback
without the driver reproduces it, and a training pipeline can tell an imposed death from a
fought one by the `fix`. It is counted in `stats.forcedDeaths`, with a trail entry per kill
(the hero, our unit, the window, how long ours lived past its start).

Over the 51 W3Champions replays the file proves 83 such deaths; the window is 22.9 s wide at
the median and 184 s at the most. On the game above it is ONE: the orc's Blademaster, dead in
the original between 3:56.6 (his last order) and 4:19.6 (the revive). Ours had lived through
that fight, and was killed at 4:19.6, 22.9 s past the window's start. Before and after:

| | before (the revive skipped as an unknown order id) | after |
|---|---|---|
| issued | 425 | 425 |
| refused | 7 | 8 — the revive itself: our orc had 74 gold at 4:19.6 where the original had enough, and the next order in the file (Spiked Barricades) took the gold when it came |
| no units | 33 | 33 |
| skipped | 4 | 3 |
| forced deaths | 0 | 1 |
| orc gold mined / lumber at the end | 2710 / 520 | 2710 / 520 |
| night elf gold mined / lumber at the end | 2250 / 945 | 2250 / 945 |

Nothing else moves, and should not: the kill lands 48 s before the end, the original's hero had
no orders between the death and the revive (it was dead), and the drift that matters here is
still the Demon Hunter OUR fight killed at 3:57, whose death the file cannot prove — it never
revived him. A held order still waiting when the file ends is counted refused.

The recording passes the replay check: `?dev&replaycheck=10` on both runs, 2 052 checks over
5:42, every one equal, through the forced kill. One trap for a harness driving this: lift the
loading screen with a KEY or a click (`loading.waitForKey`), never `holdAtStart(false)`. Called
while the map is still being laid out, it lets the world step through setup, and the match
parts from its own recording within the first second.

One W3Champions map's script throws on this game (`war3map.lua:12058 attempt to index a nil
value (local 'killingUnit')`) — a map-compatibility issue, not the driver's.

### Grants: a purchase the original paid for

A purchase the original game TOOK — a unit, a building, a research, a hall upgrade, an item, a
revive — is proof its player could pay for it at that moment. Ours often cannot: our economy
runs a mine trip a second slower, a worker a few seconds late, and the gap only widens. Left
alone, the unit is never made, every later order to it finds nothing, and the whole file drifts
on money rather than on a fight. Over the corpus before this, purchases refused for gold were
most of what cut a recording at two minutes.

So when one of those purchases is refused, the driver asks the authority what it would have
charged (`Authority.priceOf`, the same prices `execute` takes: a free hero is free, a revive is
`heroReviveCost`, a research is its next level's), GRANTS the SHORTFALL and nothing more, and
gives the order again (`ReplayDriver.payFor`). Only gold and lumber: food, requirements, a busy
queue and a blocked site are not money, and those are refused or held exactly as before (what
was granted stays in the bank for when the purchase lands).

The grant is an INPUT like the revive's kill: `RtsController.grantResources(player, gold,
lumber, "w3g-grant")`, written to the .o3r as `{ k: "grant", p, gold, lumber, fix }` and replayed
by the same call — so the recording plays back without the driver, and a reader can tell given
money from mined money. Refused on a networked game. The driver counts them
(`stats.grants`/`grantedGold`/`grantedLumber`) and logs each in the `QualityLog`, and
`qualityReport` sums them over the match and before the cut (`granted`, `grantedKept`); the
batch prints them per replay. A grant is NOT a cut: it is the sign that the economy, not the
army, drifted.

Measured on the corpus (53 ladder and pro 1v1s, 854 minutes of play), together with the two
translation fixes in "Translation" (Repair on a scaffold, an order behind a build): the 30
replays run both ways kept **66 minutes before and 98 after**, and the pro games that had been
cut near the one-minute mark — every one of them by refused purchases — now run to two to four
(LawLiet's 6b154df0 from 1:34 to 8:27). Before their cuts the 53 were granted 450 purchases,
33 524 gold and 5 665 lumber: about 8 purchases a game, each short by 75 gold and 13 lumber on average.
A grant is rounded UP to whole coins, since the bank carries the fractions upkeep leaves.

## Quality: where a recording stops being trusted

A re-enacted .o3r is meant to teach an AI what a strong player does in a situation, and that
holds only while our match still looks like theirs. Once a fight has gone the other way, the
file goes on ordering units we no longer have, and the player's choices answer a game that
exists only in the original: those pairs teach the wrong lesson. Drift COMPOUNDS, so a
recording is CUT where it starts rather than kept or thrown away whole. The minutes before
the cut are as good as any, and discarding whole files would bias the set against exactly the
long games and big fights that drift.

The driver logs the outcome of every intent under the file's time (`ReplayDriver.quality()`,
`QualityLog`): taken, refused, no units, or no units where one of them was a HERO ours lost and
the original still ordered (`HeroGone`, the strongest single sign). `qualityReport` reads the cut
off it, and the thresholds are OURS (`QUALITY_DEFAULTS`):

- **errors** — a rolling 60 s window holding at least 10 intents, 15 % or more of them failed
  (refused or no units). The cut is the first failure in that window, not the window's start,
  whose orders still landed.
- **hero** — three `HeroGone` intents within 30 s. One alone is usually a click on a hero that
  died a moment sooner here than there.

Whichever comes first cuts. A forced death (above) is reported, never a cut by itself. The log is
kept beside the recording, so a threshold can be changed later without playing a match again.

`tools/w3g-batch.mjs` runs a whole folder: its own dev server, a fresh headless Chrome per
replay, the replay at Sim Speed, and beside each `<name>.o3r` a `<name>.quality.json` (the log,
the report under the defaults, the driver's stats, and with `--check` the replay check of the
recording played back). It resumes where it stopped. `--report <out folder>` re-reads every
log and recomputes the cut under the thresholds given (`--threshold`, `--window`,
`--min-orders`, `--hero`, `--hero-window`) without playing anything. The out folder holds other
people's matches and belongs outside the repository.

On the short game above, under the defaults: cut at 3:37 by errors, 78 % of the match kept,
with 1.7 % of its intents failing against 8.4 % over the whole; the recording passes its replay
check.

Over the corpus (53 1v1s, 854 minutes, every recording passing its replay check) the defaults
keep 157 minutes, 18 %, with 2.7 % of the kept intents failing. The cut sits at a KNEE, which is
why the defaults stand: loosening the threshold to 25 % keeps only 191 minutes and lets 4.0 % of
the kept intents fail, and 30 % keeps 205. A 30 s window keeps less than 60 s at every
threshold tried (10–30 %), and a 120 s one less up to 20 % and within two minutes of it above.
Nothing is kept whole, and the median cut is at 2:30: past that the fights decide it, and a lost
fight is drift no grant can mend.

**Speed.** Sim Speed alone stalls near 3× on one core: a boosted frame never steps for more
than `BOOST_FRAME_MS` (100 ms of game), so headless SwiftShader DRAWING the world becomes most of
the wall time. The dev build's `?dev&boostframe=<ms>` raises that cap for a run that nobody
watches (`MapViewerScene.boostFrameMs`), and the batch passes `--frame-ms 2000` with Sim Speed
10 000 % (`--boost 100`): about 6× real time per core, so a 17-minute ladder game takes under
three minutes. `--jobs N` runs N replays side by side, one Chrome each, longest first. The
recording is the same either way — a replay is the match's inputs stamped with its step, and
the replay check passes at any pace.
