# Creep Lab

A map that watches the ORIGINAL game's own casters and writes down what they do: which abilities a
creep (or a computer player's unit) uses by itself, when, on whom, and which it never touches. No
file in the install states any of this, and a replay cannot either, since a `.w3g` holds only what
players pressed.

## Run it

```
pnpm data:extract                         # once: the tables the map is made from
node tools/creep-lab/make-map.mjs         # .creep-lab/CreepLab.w3x, .j and .jobs.json
```

1. Put `CreepLab.w3x` in the game's `Maps` folder (1.30.4 keeps its own in
   `Documents\Warcraft III\Maps`) and start it from Single Player → Custom Game. The seats fill
   themselves. The whole programme is about an hour; `--only 1,2` makes the eleven-minute map of
   the creeps alone.
2. Leave it running, at the Fastest game speed. A line on screen says how far it is. Chat:
   `-phase 4` jumps ahead, `-end` stops early. Everything written up to then is kept.
3. The log is `CreepLab_001.txt` and up in `Documents\Warcraft III\CustomMapData`
   (`PreloadGenEnd` writes there). A new run writes over the old files, so move them away first.

```
node tools/creep-lab/read-log.mjs <folder> --out report.md     # the table
node tools/creep-lab/read-log.mjs <folder> --raw ACbl          # one ability's lines, decoded
node tools/creep-lab/read-log.mjs <folder> --vs .mapdata       # …and where OpenWar3 differs
```

A log is only readable with the `.jobs.json` of the map that wrote it (`stamp=` is checked), so
keep that file with the logs; pass it as `--jobs` once the map has been rebuilt.

**In OpenWar3**: copy the map into the install's `Maps` folder, run `pnpm dev`, open
`?dev&map=CreepLab&patch=1.30.4` and the files land in `.mapdata/`. Leave `patch` out and the later
balance patches are on, which swap some creeps' spells.

## What it tests

81 arenas. Each plays one JOB (a caster) through one SCENARIO at a time, then takes the next. A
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

The nine phases: creep abilities (1) and whole creeps (2); the racial units' abilities as creeps,
unresearched (3) and researched (4), and whole (5); the racial (6) and creep (7) abilities in a
computer player's hands; hero abilities on creeps (8) and on a computer player (9).

It is always noon, because creeps sleep at night: Shadow Meld and Hide cannot answer here, and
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
| `D`, `X` | a death, by slot; something odd (`ability added`: this version's unit lacks it) |

A target is a slot (0 the caster, 1–2 friends, 3–9 enemies), `W` an enemy summon, `w` one of ours,
`P` a point, `-` none.

`lab.j` is the script, `tables.mjs` picks the abilities and their carriers, `make-map.mjs` builds
the map (nothing of the game's is copied into it), `read-log.mjs` reads the log.
