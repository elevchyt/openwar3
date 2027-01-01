# Creep Lab

A map that watches the ORIGINAL game's own casters and writes down what they do: which abilities a
creep (or a computer player's unit) uses by itself, when, on whom, and which it never touches. No
file in the install states any of this, and a replay cannot either, since a `.w3g` holds only what
players pressed.

## Run it

The built map is here: [`CreepLab.w3x`](CreepLab.w3x), with the [`CreepLab.jobs.json`](CreepLab.jobs.json)
its logs are read with. It holds nothing of the game's: flat ground, our own script, and lists of unit
and ability ids with the places the creeps of the melee maps stand at. To build it again, or a part of it:

```
pnpm data:extract                         # once: the tables the map is made from
node tools/creep-lab/make-map.mjs         # .creep-lab/CreepLab.w3x, .j and .jobs.json
```

1. Put `CreepLab.w3x` in the game's `Maps` folder (1.30.4 keeps its own in
   `Documents\Warcraft III\Maps`) and start it from Single Player → Custom Game. The seats fill
   themselves. The whole programme is about 70 minutes; `--only 1` makes a short map of the melee
   maps' camps alone, `--only 3,4` the eleven-minute one of the creeps' abilities.
   The game looks for a map in its install folder AND in Documents, and will not start one (an empty
   message box) while two different files of the same name lie there.
2. Leave it running, at the Fastest game speed. A line on screen says how far it is. Chat:
   `-phase 4` jumps ahead, `-end` stops early. Everything written up to then is kept.
3. The log is `CreepLab_001.txt` and up in `Documents\Warcraft III\CustomMapData`
   (`PreloadGenEnd` writes there). A new run writes over the old files, so move them away first.

```
node tools/creep-lab/read-log.mjs <folder> --out report.md     # the table
node tools/creep-lab/read-log.mjs <folder> --raw ACbl          # one ability's lines, decoded
node tools/creep-lab/read-log.mjs <folder> --vs .mapdata       # …and where OpenWar3 differs
```

**Reign of Chaos**: `make-map.mjs --edition roc` builds a `.w3m` from that game's tables, and the client
starts in it with `-classic` (which it remembers: the registry's `Preferred Game Version` stays 0 until
it is put back). The log's first line says `edition=roc`.

For one question, a small map: `--abils ACpu,ACtb` (only those abilities' jobs), `--scenes 2,5` (only
those scenarios, by their number in `lab.j`), `--repeat 5`, `--arenas 12`. `--places` logs where everybody
stands once a second in the camps: JASS never frees a string, and after some 750 tests it had slowed the
original to a quarter of its speed, so it is for short maps. `--blows` logs every blow of the ability
arenas, as it is thrown and as it lands: for short maps too. The original draws the same random
numbers on every start: running the same map twice gives the same casts and adds nothing.

A log is only readable with the `.jobs.json` of the map that wrote it (`stamp=` is checked), so
keep that file with the logs; pass it as `--jobs` once the map has been rebuilt.

**In OpenWar3**: copy the map into the install's `Maps` folder, run `pnpm dev`, open
`?dev&map=CreepLab&patch=1.30.4` and the files land in `.mapdata/`. Leave `patch` out and the later
balance patches are on, which swap some creeps' spells.

## What it tests

**Phases 1 and 2: the camps of the common melee maps** (Echo Isles, Northern Isles, Last Refuge,
Springtime, Turtle Rock, Twisted Meadows, Autumn Leaves, Shallow Grave, Tidehunters, Hammerfall, Terenas
Stand, Lost Temple, Gnoll Wood), 138 different ones, each standing as its map has it, by day and at night.
`camps.mjs` reads them out of the maps in the install when the map is built, and a map that is not there
is stepped over. Each camp meets, one after another: one Footman walking up, a
creeping party of each race, a bigger army, a hero who pulls it and leaves, and a mixed party of big and
small units.

**The rest: one caster at a time.** 81 arenas. Each plays one JOB (a caster) through one SCENARIO at a time,
then takes the next. A
job is a caster with ONE ability (every other button removed, mana kept full), or a caster as the
game ships it, with its own mana. The caster has two friends (an Ogre Warrior and a Forest Troll
Berserker) and faces player 1's units.

| | Scenario | |
|---|---|---|
| 0 | rest | nobody near, everybody hurt: does it heal or buff outside a fight? |
| 1 | near | two Peasants stand at a distance and do not attack |
| 2 | solo | the caster alone against one Footman |
| 3–5 | one, two, three | that many Footmen |
| 6 | crowd | four Footmen, three Riflemen |
| 7 | hero | a level 5 Paladin with three soldiers |
| 8 | mages | two Sorceresses, two Footmen |
| 9 | summon | a Water Elemental every nine seconds |
| 10 | buffed | Bloodlust on the enemy, Slow and Curse on the friends |
| 11 | air | two Gryphon Riders and a Footman |
| 12 | corpses | fresh corpses at its feet |
| 13 | weak | the caster itself at 25 % life |
| 14 | control | after five seconds the ability is ORDERED, one way of aiming after another |

The control is what makes "never" mean something: the button worked when pressed, and the AI did not
press it. Lives are topped up when they run low, so every health threshold is crossed many times.

The nine phases: creep abilities (3) and whole creeps (4); the racial units' abilities as creeps,
unresearched (5) and researched (6), and whole (7); the racial (8) and creep (9) abilities in a
computer player's hands; hero abilities on creeps (10) and on a computer player (11).

It is always noon here, because creeps sleep at night: Shadow Meld and Hide cannot answer here, and
their "never" says nothing.

The computer player runs no AI script. What its units do is the engine's own casting, without a
town or a wave behind it.

## The log

Fields are split by `|`; ids are raw integers (the reader decodes them).

| Line | |
|---|---|
| `LAB\|version\|gruntHp=\|jobs=\|pairs=\|stamp=` | 700 hit points is the melee tables, 680 the custom ones |
| `P\|phase\|time\|name`, `SKIP`, `END\|time\|tests` | |
| `KIND\|arena\|job\|scenario\|t\|…` | everything else; `t` is seconds into this test |
| `A`, `Z` | a test starts; ends: casts, first contact, attacks, caster deaths |
| `S` | a spell starts: ability, seconds into the fight (−1: none), mana, life %, target, its type, life %, mana %, good buffs, bad buffs, order, is it the unit being hit, distance, enemies within 300 of the target, friends within 300, enemies within 600 of the caster |
| `F` | that spell takes effect |
| `M` | mana went with no spell event: an attack modifier |
| `T`, `O` | the caster changed form; its order changed |
| `K` | the control: how it was aimed, and whether the order was taken |
| `H` | the camps: a creep begins a swing: who, at whom, how far, his life %, his order |
| `I` | the camps: one of the party's swings, by the creep it hit |
| `G` | the camps: how far each creep is from its post (a `z` after its life: asleep) |
| `W` | the camps, with `--places`: where everybody stands |
| `b`, `B` | with `--blows`: a blow is thrown, a blow lands: whose slot, on whose |
| `D`, `X` | a death, by slot; something odd (`ability added`: this version's unit lacks it) |

A target is a slot (0 the caster, 1–2 friends, 3–9 enemies), `W` an enemy summon, `w` one of ours,
`P` a point, `-` none.

## What it showed

The original 1.30.4 client, December 2026: the camps (1,242 tests), every creep ability (1,716 tests) and
the racial units played as creeps (1,600 tests). Phases 8 to 11 have not been read yet. OpenWar3 played
the same map beside it, and its rules are in `src/ai/creeps.ts` and `docs/creeps.md`.

- **A pressed spell answers a blow** (`--blows`, three small maps, 364 tests). Purge, Hurl Boulder, Firebolt,
  Entangling Roots, Frost Nova, Chain Lightning and a dozen more go out within 0.13 s of a blow landing on the
  caster or its mate, at whoever landed it, with a chance per blow. Cyclone, Life Drain, Purge, the waves,
  Sleep and Chain Lightning also open a fight, as the first enemy comes up.
  (A golem's first Hurl Boulder is set to the developer's observation instead, `CREEP_OPENERS`: its 45 arenas
  woke together on the one clock below, which hides an opener.)
- **All of Neutral Hostile shares one cast clock.** Those casts come a second apart, whichever arena they
  are in (18 of 1,285 closer than 0.75 s, where chance would have put about 490), so MANY ARENAS MAKE EVERY CREEP CAST LESS: with 45 a Purge answered one blow
  in 34, with 8 one in three. Time a spell on a map of eight arenas (`--arenas 8`) or fewer. This page first read
  the crowded maps as "a dice roll by the second", a Purge in 20 s and a Hurl Boulder in 17, and ours was tuned to that.
- **An autocast does not wait.** Slow, Heal, Inner Fire, Bloodlust, Frost Armor and Curse go as soon as they
  can, and ours matched. **Raise Dead is an autocast by its row and waits like the rolled ones.**
- **A Purge never goes on a ranged unit** (none of 234), **a Cripple only on one** (24 of 24). Hurl Boulder
  does not look for the hero.
- **Slam, War Stomp and Howl of Terror wait for three** and then go within about a second. No Shockwave or
  Carrion Swarm had fewer than three about its target.
- **Some want a body in a certain state.** Parasite goes on somebody with 14 to 35 % of its life left (35 of
  35), Cyclone on one with 87 % or more (42 of 42), Charm on one with 92 % or more (12 of 12), and a Druid's
  Rejuvenation on the Druid at 18 to 31 % (6 of 6).
- **Some are quick**: Divine Shield, Force of Nature, Finger of Pain, Taunt and Feral Spirit within about five
  seconds. **Some hardly come**: Hex, Polymorph, Silence and Blizzard
  once in one to three minutes, **Ensnare** 29 times in all 1,242 camp tests.
- **Not once in about three minutes of chances**: Rain of Fire, Breath of Fire, Monsoon, Ray of Disruption,
  Mana Shield, Anti-magic Shell, Invisibility, Flare, Mana Flare. Most were ONE creep through eight fights, so
  read it as "rare".
- **Dispels wait for something to dispel**: Dispel Magic, Disenchant, Devour Magic, Spell Steal and Abolish Magic
  came only in the fights with a buffed or a summoned body in them.
- **A racial ability wants its research from a creep too.** Unresearched, a neutral Sorceress never cast
  Polymorph, and did nothing when a trigger ordered it. The creep copies (`ACpy`) need none. The game's own
  column says which is which: `AbilityData.slk` `checkDep` is 1 on the racial rows and 0 on the copies.
  Ours reads the same column now (`AbilityDef.checkDep`).
- **Reign of Chaos has no expansion abilities**, although its tables list them (`version` 1): its Rogue Wizard
  and Ice Troll High Priest never have the Frost Armor their cards name (1,051 tests; docs/editions.md).
- **A creep lets go of a victim it cannot reach** when another enemy is within its reach.
- **A level 7+ creep** goes for the lowest life in reach, as ours did.
- **The Forgotten One** plants a tentacle every seven seconds, **the Lobstrok** calls its prawns, and **a Goblin
  Sapper** runs at whoever comes near. Ours did none of the three.
- **The two logs side by side, both editions pooled, found four more**: a creep walks up to whoever it
  Devours or Possesses; Roar comes about three seconds into a fight and only with a mate beside the caster; the Bandit Lord's
  Divine Shield goes up about two seconds in without his being hit; and `ACad` Animate Dead is pressed the
  moment six bodies lie about, all it can raise, and never over four or five. Ours swallowed one body in the time the original swallowed twenty.

Seen and not copied: Spirit Link, Phase Shift, Possession and the Beetles' Burrow in a
creep's hands (docs/creeps.md); the Barbed Arachnathid burrows when it is hurt, at rest as well, and comes
up healed;
the original's creeps get to their first swing about a second later than ours; at night a
Footman who stops beside a sleeping camp is fought soon after, where ours sleeps on.

`lab.j` is the script, `tables.mjs` picks the abilities and their carriers, `camps.mjs` finds the camps, `make-map.mjs`
builds
the map (nothing of the game's is copied into it), `read-log.mjs` reads the log.
