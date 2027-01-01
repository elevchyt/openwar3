# Items Lab

A map that plays every item of the game through scripted scenes and writes down what happened: what it
does carried, pressed, picked up and dropped, whom it reaches, what refuses it and what ends it. Enemies
strike and cast on cue, so an Amulet of Spell Shield has something to stop and a Gem of True Seeing
something to find. Played on the ORIGINAL 1.30.4 client it answers what no file in the install states;
played in OpenWar3 it says where we part from it. The [Abilities Lab](../abilities-lab/README.md)
is its twin, and [`../scene-lab`](../scene-lab/README.md) the engine of both.

## Run it

The built map is here: [`ItemsLab.w3x`](ItemsLab.w3x), with the [`ItemsLab.jobs.json`](ItemsLab.jobs.json)
its logs are read with. It holds nothing of the game's: flat ground, our own script, and lists of item,
unit and ability ids. To build it again, or a part of it:

```
pnpm data:extract                          # once: the tables the scenes are made from
node tools/scene-lab/make-map.mjs items    # .items-lab/ItemsLab.w3x, .j and .jobs.json
node tools/scene-lab/make-map.mjs items --groups E,F --match "wind walk" --arenas 12     # for one question
```

1. Put `ItemsLab.w3x` in the game's `Maps` folder (1.30.4 keeps its own in `Documents\Warcraft III\Maps`)
   and start it from Single Player → Custom Game, at the Fastest speed. The whole programme is about a
   quarter of an hour. The client will not start a map (an empty message box) while two different files
   of the same name lie in its install folder and in Documents.
2. The log is `ItemsLab_001.txt` and up in `Documents\Warcraft III\CustomMapData`. A new run writes over the
   old files, so move them away first.
3. **In OpenWar3**: copy the map into the install's `Maps` folder, run `pnpm dev`, open
   `?dev&map=ItemsLab&patch=1.30.4`, and the files land in `.mapdata/`. Leave `patch` out and the later
   balance patches are on, whose NUMBERS differ.

```
node tools/scene-lab/read-log.mjs items <folder> --groups E --out report.md     # each test as a story
node tools/scene-lab/read-log.mjs items <client folder> --vs .mapdata           # only the tests that part
```

A log is only readable with the `.jobs.json` of the map that wrote it (`--jobs`).

## What it tests

81 arenas side by side, 1,266 tests, each a list of timed steps (`tests.mjs`). A few that need the
whole map to themselves (the hour of the day, a global reveal) run alone at the end.

| Group | What |
| --- | --- |
| `A` | carrying one, two, one and none: stats, bars, buffs, attack |
| `B` | using, in the middle of a crowd of every kind and side; and the three ways to aim |
| `C` | using with nothing to do: full bars, nobody dead, nobody enchanted |
| `D` | the potions that pour, and what stops them |
| `E` | the Amulet of Spell Shield and the Rune of Shielding, against every aimed spell we could order |
| `F` | the Gem of True Seeing, wards, dust, and everything that hides |
| `G` | the Book of the Dead and the other summoners |
| `H` | orbs and what rides a blow; what lessens one |
| `I` | the bag: pressing while stunned, asleep, hexed; cooldowns; giving and swapping |
| `J` | runes, tomes, coins |
| `K` | the odd ones: Ankh, Town Portal, staves, Wand of Illusion, ... |
| `L`, `M` | what the first runs left open: slot or age, an aura's clock, how hard a spell must hit |

## What it showed

The original 1.30.4 client, December 2026. Ours follows all of this now; the rules are cited where they
stand in the code (`grep -rn items-lab src`).

- **The Amulet of Spell Shield wears no buff.** It is ready or it is not, and the forty seconds are the
  HERO's: dropping it, swapping it for another or dying does not reset them, and another hero handed the
  same amulet blocks at once. A block is a spell of its own (`ANss`, all five spell events) cast by the
  wearer on himself. It is asked where the spell LANDS, so an amulet dropped with the bolt in the air
  stops nothing. The Rune of Shielding's is a buff (`BNss`), blocks once and goes first.
- **A Scroll of Town Portal lands where it was aimed**, the hero exactly on the spot, and the spot may be
  1000 from the middle of a friendly hall and no more: one at 1001 is no order at all. The swirl hangs
  over the HALL meanwhile. If that hall falls the cast ends there and then, even with another hall near
  the spot (ours goes on to the other one, and
  stays that way: the developer's call).
- **It does not stop** the Raider's net, the web, Devour and Finger of Death, nor a wave rolling over him.
  A Chain Lightning blocked on one body jumps on; an Acid Bomb's or a Drunken Haze's splash still takes
  the others.
- **The Gem of True Seeing** takes half a second to open its eyes and none to close them. An ally's Gem
  uncovers for us. A paused carrier sees nothing; a stunned, sleeping or banished one goes on.
- **The Book of the Dead** stands its first skeleton 200 ahead of the hero and the rest on the free cells
  round it, in a fixed spiral, all facing his way. It is every summoner's rule, the figurines included.
- **Two orbs: the LOWEST slot rides the blow**, whichever is the newer.
- **A pouring potion** (salve, clarity, regeneration) ends at any attack, however small, and at a SPELL of 20
  points or more before armour and resistances. No dispel ends it, nor does invulnerability; a blow
  struck at the invulnerable drinker does.
- **A burn bites once a second**, the first time as it lands. Lightning Shield bites twice a second.
- **An aura takes a newcomer in within half a second** and is renewed every two.
- **Nobody wears what does nothing for him**: Brilliance without mana, Command Aura or Roar without an attack,
  a regeneration aura at full life, Silence without mana.
- **A scroll is read whatever the bars say**, and nobody at full life gets its buff; a potion for the drinker alone is refused at full.
- **Spell immunity put on** (the Necklace, the Anti-magic Potion) sheds friends' spells with the enemy's.
- **The Wand of Neutralization** wants a friend under an enemy's spell or an enemy under his friend's, takes off
  only that kind, and jumps only to others of the same side who have something to take.
- **A summon on a clock eats no food**, whatever its type costs to train: the Book's skeletons, an Infernal.
- **A Goblin Land Mine hurts the enemy alone** (its row's `enemy`): not its owner's army, nor the next mine. Armour
  and a hero's 0.7 come off its 700.
- **Lightning Shield's bites name the WEARER** as the source of the damage, not who cast it.
- **A script's item use must aim as the item does**: `UnitUseItemTarget` on a Book of the Dead is refused, an aimed
  item used on nothing answers true and does nothing, and `UnitUseItemPoint` answers false even when it worked.
- **An item destroyed by its use** raises USE and then DROP; a tome or a rune raises PICKUP and then DROP.
- **`UnitRemoveAbility(u, 'Aatk')`** takes a unit's attack away.

- **Animate Dead gives the bodies back under their own handles.** Life Drain bites once a second. An Inferno's landing blow
  is the Infernal's own. A soul in the Soul Gem is hidden and still vulnerable, and a Spell Shield stops the Gem.
- **A Diamond of Summoning** brings its company a second after the press; a **Tiny building** is a cast like any other
  and wears its armour from the first moment.

Seen and not copied:

- `AInv` given to a footman by a script lets him hold nothing and take no rune; ours lets him, and maps count on it.
- A Mechanical Critter's shape is drawn at random on both, from dice of our own.
- The number of blows a Horn of the Clouds or a Monsoon lets through differs in detail, and so does the free cell a
  second skeleton takes.
- The Flare Gun, the Scepter of Healing and the Cloak of Shadows follow Reforged, which changed them.

## On Reforged

The same map on Reforged 3.0.1.24371, 27 December 2026, all 1209 tests, against 1.30.4 and against ours at the
latest patch. The rules above hold there too. What differs beyond balance numbers:

- **An invulnerability potion makes the drinker immune to magic as well** (`AIvu` DataA, 1.32.0). Ours follows.
- **Impale's victims are not invulnerable in the air** (`AUim` DataF, 1.32.6; the creeps' `ACmp` keeps the old rule).
  Ours follows.
- **The Cluster Rockets' buff `BNcs` never leaves** the ones they hit: the damage and the stun end on time, the icon was
  still there 22 seconds later. It does nothing, 1.30.4 takes it off, and so do we.
- **A weapon's index counts from 0** (`BlzSetUnitDiceNumber(u, 1, 0)` and its family), from 1 on 1.30.4, for the same map
  file. So the lab's `DICE` step, which pins a blow to one roll, works on Reforged alone: every hero's blow in group H is
  his attribute plus 1 there, and only its spread, not the game's damage, is different.

Read in the same comparison, and the same on both clients: hiding under the Cloak of Shadows by oneself raises no spell
event, and an order to hide given to one already hidden is answered yes.

`tests.mjs` is the scenes; the script, the builder and the reader are the scene labs'.
