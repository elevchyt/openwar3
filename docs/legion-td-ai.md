# Computer+ on Legion TD

`src/ai/plus/legion-td/` — Computer+ as a BUILDER on Legion TD, the four-against-four lane-defence
map (written against **Legion TD 11.5-beta5 Team OZE**, the most recent of the 11.x line). Each
builder has a lane of its own; between two levels it spends its GOLD on towers, each of which
becomes a FIGHTER when the level starts and is put back when it ends, and on its economy, and its
LUMBER on SENDS — units bought at the Barracks that join the enemy's next wave and pay their buyer
an income for the rest of the game — and on its King, whose hit points are the side's life.

What it knows about playing the map comes from the community's guides: legionladder.com's
beginners' guide and blog (lane value per level, "hold first, then eco", the wisp pace, "send for
3, 5, 7 and save on the levels between", "+" for a clean lane) and three gameplay videos of older
versions, read for the rhythm of a team's chat. **None of the numbers in it are the map's**: the
map documents nothing, so every weight is ours unless a comment cites the guide or an observed
match.

## Seating

- The map is told by its **w3i name** (`isLegionTdName`, map.ts) — `/\blegion\s*td\b/` on the
  colour-stripped name. 11.5's script is obfuscated Lua and keeps no name of its own to look for,
  so this is the one custom map the "Computer+ Compatible" sash (`customMapForPlus`) recognises by
  name rather than by its script's functions; the name check sits OUTSIDE the per-map cache, whose
  answer is the script's.
- Builder seats are **0–7** (`LEGION_TD_SEATS`): West 0–3, East 4–7. Seats 8–15 are the map's own
  "West/East Legion" computers, which own every fighter and move them — a Computer+ there plays
  nothing. A builder seat is presented to the SCRIPT as `MAP_CONTROL_USER` (`runMapScript`'s
  `onBoot`), as on the other custom maps, because the map deals gold, the builder and the
  leaderboard row to users only.
- Seated by `MapViewerScene.startCustom` → `RtsController.startLegionTdAI`, ticked in
  `thinkAi`, saved as `ai.LegionTdAi` (`game/save/classes.ts`, its object-data caches transient).

## What the script tells it

Nothing in the script can be read, so the AI plays off what it PRINTS and what `canMake` answers,
exactly as a person does (`RtsController.heardScript`, from the scene's display-text hook):

| Line | Read by | Meaning |
|---|---|---|
| `You have 80 seconds until level 1 begins.` | `readPrepLine` | the first prep |
| `You have 42 seconds to prepare for LEVEL 2: 100 Murlocs (170 hp, 10.0-14.0 Normal attack [0.90 as], 3 Unarmored armor …)` | `readPrepLine`, `readLevelLine` | the NEXT level, with its numbers |
| `LEVEL 1: 100 Crabs (…)` | `readLevelLine` | a level as it starts (level 1's only description) |
| `Units have been distributed` | `isLevelStart` | the towers are fighters now |

The attack and armour WORDS are the World Editor's and the map's own (`war3mapSkin.txt` calls
`divine` "Enchanted" and `hero` "King"), mapped onto the damage table by `attackOfWord` /
`armorOfWord`; a word it does not know is `null`, never a guess.

Whether it is a prep at all is answered by `canMake`: every tower `Requires` the "Round In
Progress" token, which stands only between levels, so a non-empty hand IS the prep. The hand of a
random-builder mode is the same answer (its `SetPlayerTechMaxAllowed` zeroes are already in it).

## A builder's turn

| | |
|---|---|
| **The lane** (`frameFor`, `slots`) | Measured once off where the builder is put down: the buildable column around it, which way the wave walks (`dir`), a FRONT row `FRONT_GAP` back from the guessed spawn, and rows of `SLOT` cells behind it, filled middle-out. The real spawn row is re-measured off the first wave (`LaneFrame.spawnY`, `learned`) — it is beyond the end of the column — but the towers stay one block where the first prep put them. |
| **Placement** (`siteFor`) | With `formation`, melee fighters go to the front row and ranged ones to the rows behind; without it (Easy) a shuffled slot near the front. A spot the build refused is not tried again that prep. |
| **Towers** (`spendGold`, `pickTower`) | Up to the guide's lane VALUE for the level (`laneValueFor`: 700, 1050, 1450, 1800, 2200, 2700, then +450), scaled by the difficulty and raised by a leak (`boost`), and everything that is left once the prep is late. Each pick is a new tower from the hand or an upgrade of one standing, whichever adds the most to the lane's STRENGTH for the gold — see below. At most `MAX_TOWERS` (48) stand in a lane; past that, only upgrades. |
| **Economy** (`economy`, `ecoNeed`) | Wisps (`wispPace`) and the Town's lumber upgrades (`upgradePace`) to the difficulty's pace for the level. "Hold first": the lane's shortfall is paid before the economy unless the purse covers both — but never more than `ECO_SLACK` (2) wisps behind the pace, because a lane that keeps leaking is ALWAYS short, and holding first then left Insane on two wisps at level 3 against a pace of six: no lumber, no sends, no income. Wisps do not auto-harvest; `workWisps` sends an idle one to the nearest tree nobody holds. |
| **Sends** (`spendLumber`, `sendPass`) | Only on the side's SEND levels and only once the side's call has been said, the dearest the lumber above a King reserve can buy, 5 a pass. A send is a Barracks ware whose tooltip says "+N income" (`incomeOf`); the King's wares are told by name (`isKingWare`). Never in single-team mode, where the map turns a send back onto its buyer — there the lumber goes to the King, whose upgrades pay the same income. |
| **King** (`buyKing`) | Its hit-point upgrades when a teammate calls for it, or when the King is under the profile's `kingHp` — the big ware under 30 %. |
| **Leaks** (`watch`) | A creep first seen at the lane's spawn row is the lane's, followed by its id (two lanes share a column and leave through the same gap). It has LEAKED when it leaves the column on its way to the King — getting behind the back row is not a leak, the fighters turn and chase. |

## The lane's strength (lane.ts)

A wave of 11.5 is a CROWD — a hundred Crabs, a hundred Murlocs, a hundred Scorpions — and that
decides what a lane is worth. The first observed matches showed it: two Steamrollers (650 gold of
the toughest siege in the hand) died with 61 Crabs still standing, while four Wandigoos and three
Protons (660 gold) killed all hundred. Pricing each fighter on its own (damage × life, what an army
is priced by elsewhere in Computer+) bought the Steamrollers.

A lane is priced by **Lanchester's square law**, the classic aggregate model of two groups that
fight at once: its strength is `(Σ creeps killed a second) × (Σ effective hit points)`
(`laneSums`, `laneStrength`). It is superadditive, so a fifth body is worth more than the first, and
it balances itself — a lane with life to spare values killing, one that kills fast values life. A
pick is worth what it adds to that product, per gold (`strengthGain`; an upgrade is the swap).

A new tower is priced as though the gold in hand went on as many of it as it buys. One at a time,
an empty lane's first pick is whatever is BIGGEST — one fighter alone is worth its kills × its life,
which grows with the square of its size — and the first Insane lanes opened on a Steamroller or a
Sea Giant and leaked 40 where four Knights leaked none. Priced as a fill, a candidate scores its
kills per gold × its life per gold, which is Lanchester's own measure of what gold buys. That is
also why a wall of the cheapest fighter can be the pick: sixty 10-gold Hatchlings let six Crabs
through. On a miss (`pickSkill` < 1) the pick is drawn from the better half of the options, or from
all of them on Easy.

- **A kill** is hits-to-a-kill, rounded UP, × the cooldown — a 140 blow on a 100-hp creep kills
  one, as a 120 one does — through the map's own damage table against the wave's armour.
- **Life** is hit points through the fighter's armour against the wave's kind of blow.
- The wave is the one the script printed (`waveFor`), or `defaultWave` before level 1 has been
  described — its description comes with the level.

How it was chosen: sixteen level-1 lanes from two observed matches, ranked against how many Crabs
each let through. The product ranks them with a Spearman correlation of **0.69**. A step-by-step
simulation of the fight (room round each body, the front before the ranged line, creeps arriving
over seven seconds) was built first and managed **0.06**, and was taken out. Spells and auras are
not priced: nothing in the data says what one is worth to a lane.

## The team talk (chat.ts)

The one thing a side does TOGETHER is spend its lumber, so that is what the talk is for. The
computers of one side share a board (`Board`), so they never parse each other; a PERSON on the side
is read (`readCall`), on the allies channel only:

| A person says | The side does |
|---|---|
| `send for 5`, `s5`, `snd 5`, `send4 5` | sends on 5 ("ok") |
| `send`, `send now` | sends this level — the next one during a wave |
| `save`, `dont send`, `save for 7` | holds its lumber until then |
| `up king`, `king hp pls`, `mb` | buys the King's hit points ("upped king") |
| `eco?` | each computer answers its wisps/upgrades: `10/3` |
| `+?` | each answers `+`, `-` or `leaked 4` |

A decline is read BEFORE the send in it (`dont send` is a save — plus/teamchat.ts's lesson), and a
REPORT of a send ("i sent wolves") is not a call. Of its own accord, the side's lowest Computer+
seat that `calls` says `send for 3` / `save for 5` as the rhythm comes round, a few seconds after
the script's prep line; any computer may say what it sent (`sending 3 wolves`), `+` for a clean
lane, `leaked 12`, and `king is low, upgrade king` (once a minute at most).

## The difficulties (profile.ts)

| | Easy | Normal | Insane |
|---|---|---|---|
| Thinks every | 2 s | 1 s | 0.5 s |
| Lane value | 75 % of the guide's | 95 % | 100 % |
| Reads the announced wave | no | yes | yes |
| Best pick | never (random) | 60 % | always |
| Upgrades towers, melee in front | no | yes | yes |
| Wisps by level | 1, 2, 3, 4, 5, 6 | 2, 3, 5, 7, 9, 10 | 2, 4, 6, 9, 10, 10 |
| Holds first | no (takes turns) | yes | yes |
| Sends | at 120 lumber from level 3 | with the side, keeping 15 % for the King | with the side, keeping 20 % |
| Calls the sends | no | yes | yes |

Every difficulty answers a person's call.

## Testing it

- `tools/tests/ai-plus-legiontd-test.cjs` (`pnpm sim:test`): the name, the script's lines, a
  teammate's calls, the ladder and the lane's strength.
- Live: `?dev&edition=tft&map=Legion_TD_11.5&observe&ai=plus-normal` boots an observed match with
  every builder seat a Computer+; the Sim Speed cheat (dev drawer → Cheats) runs it faster. The
  brains are `mapScene().rts.legionTd`.
