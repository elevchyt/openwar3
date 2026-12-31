# Abilities Lab

A map that casts every ability of the game through scripted scenes and writes down what happened: into a mixed crowd,
at everybody it might be aimed at, broken off half way, taken away by each dispel, laid over another copy, and with the
caster struck, moved, silenced and killed. Played on the ORIGINAL 1.30.4 client it answers what no file in the install
states; played in OpenWar3 it says where we part from it. The [Items Lab](../items-lab/README.md) is its twin and
[`../scene-lab`](../scene-lab/README.md) the engine of both.

## Run it

The built map is here: [`AbilitiesLab.w3x`](AbilitiesLab.w3x), with the [`AbilitiesLab.jobs.json`](AbilitiesLab.jobs.json)
its logs are read with. It holds nothing of the game's: flat ground, our own script, and lists of ability and unit ids.
To build it again, or a part of it:

```
pnpm data:extract                                  # once: the tables the scenes are made from
node tools/scene-lab/make-map.mjs abilities --groups A,B,C,D,E,F,G,H,I,K      # .abilities-lab/AbilitiesLab.w3x, .j and .jobs.json
node tools/scene-lab/make-map.mjs abilities --groups L      # the orders, a map of their own (below)
```

1. Put `AbilitiesLab.w3x` in the game's `Maps` folder (1.30.4 keeps its own in `Documents\Warcraft III\Maps`) and start it
   from Single Player → Custom Game, at the Fastest speed. The whole programme is about eighteen minutes.
2. The log is `AbilitiesLab_001.txt` and up in `Documents\Warcraft III\CustomMapData`. A new run writes over the old files.
3. **In OpenWar3**: copy the map into the install's `Maps` folder, run `pnpm dev`, open
   `?dev&map=AbilitiesLab&patch=1.30.4`, and the files land in `.mapdata/`. Leave `patch` out and the later balance
   patches are on, whose NUMBERS differ.

```
node tools/scene-lab/read-log.mjs abilities <folder> --groups D --out report.md     # each test as a story
node tools/scene-lab/read-log.mjs abilities <client folder> --vs .mapdata           # only the tests that part
```

A log is only readable with the `.jobs.json` of the map that wrote it (`--jobs`).

## What it tests

2,039 tests, each a list of timed steps (`tests.mjs`).

| Group | What |
| --- | --- |
| `A` | every ability into a crowd of every kind and side, at its first and last level, twice over |
| `B` | whom it may be aimed at: each kind of body, by a script's order |
| `C` | the passives and auras: striking, striking a building and a hero, being struck |
| `D` | broken off: a bolt, a step away, a stop, a silence, a hex, a death, at every moment of the cast |
| `E` | four ways to be rid of what it left: Dispel Magic, Purge, Devour Magic, Abolish Magic |
| `F` | the same spell twice, and two of one family on one body |
| `G` | under immunity, invulnerability, ethereal form, Anti-magic Shell |
| `H` | the summoners: spots, food, who is dismissed, what a second cast does |
| `I` | the changes of form, under spells and struck on the way |
| `K` | the odd ones: Reincarnation, the Phoenix's egg, Possession, Devour, wards, mines |
| `L` | which order strings each ability answers to (built separately) |

## What it showed

The original 1.30.4 client, December 2026. Ours follows all of this now; the rules are cited where they stand in the code
(`grep -rn abilities-lab src`), and the broad ones are pinned in `tools/tests/sim-abilities-lab-test.cjs`.

Casting:

- **A cast has five moments** and a script hears each: channel, cast, effect, finish, endcast. A caster killed, stunned or
  ordered away before the effect ends with endcast alone.
- **Blink and the Dagger are refused to a rooted hero**, at the press.
- **A morph has two halves**: the new body first, its numbers at the end of the change.
- **An autocast buff goes on a machine** when its row lets it (Inner Fire on a Siege Engine at work); only heals pass
  machines by. An autocast aimed at an enemy leaves one with no attack alone, Web and Parasite excepted.
- **The computer seats with no AI script still cast**, rarely, and only where somebody of theirs is being hurt.

What a spell does:

- **A drain bites once a second**, not evenly, and at whole bites.
- **Impale lifts whom it hits**, out of reach, and its damage comes as he lands. It passes a magic-immune body by, and so
  does a Stasis Trap's stun.
- **Animate Dead gives the bodies back under their own handles**, eating no food, `BUan` on each; the Book's skeletons are new.
- **Fan of Knives reaches from hull to hull**, the Warden's own 32 on top of the body's: at an `Area` of 400 a Footman at 461 and
  no hero at 474, at 475 an Ogre at 520 and no Gryphon at 517 (A 91, 92). The knives are missiles at the row's 700, thrown at
  the press, and the damage lands with them.
- **Inferno's blow is the Infernal's own**, and it stands exactly on the point.
- **Feral Spirit dismisses only its caster's own wolves**; another Far Seer's stay.
- **The Phoenix is no summoned unit** (`UNIT_TYPE_SUMMONED`), nor are Dark Portal's demons. It throws its fire once at a body until
  that has burnt out, and lies dead for a second before the egg.
- **A Frost Wyrm's breath chills everybody in the splash.** Frost Armor and Spiked Carapace answer melee blows alone.
- **A wave widens as it goes**, on the rows with a second width.
- **Bash never lands on a building**, as Critical Strike does not.
- **On Hold Position a unit uses whichever weapon reaches**: a Siege Engine fires its rockets at the Gryphon overhead and
  leaves the Farm beside it.

What a script reads:

- An unsummoned body dies, with a death event. An illusion is no `UNIT_TYPE_HERO`. A hero waiting on Reincarnation is
  dead with no life, and not hidden.
- `KillUnit` is a death like any other: Reincarnation answers it, and the egg.
- `GetUnitMoveSpeed` of a planted Ancient is the walk it would have.
- Cyclone's victim wears `Bcy2`, Aerial Shackles' `Bmlt`, a unit under Mana Flare `Bmfa`; a Stasis Trap
  shows no buff for its clock, where wolves, Treants and raised skeletons do.

Orders (`L`): every castable ability was handed every order string the engine has. Ten answer to another word than their
own row names, and those ours refused: Inferno to `dreadlordinferno`, Rain of Chaos to `rainofchaos`, a Frost Wyrm's breath to
`breathoffrost`, the creeps' Heal to `creepheal`, and so on (`ENGINE_ORDERS`, `src/data/abilities.ts`). An arrow aimed by
hand is `...targ`; the bare word only arms it.

## On Reforged

The same map on Reforged 3.0.1, December 2026, against ours at the latest patch. Most of what parts from 1.30.4 is balance the
patch chain already carries. What was behaviour, and is ours now (**both** = 1.30.4 does it too and we had missed it):

- **Defend** (a computer's Footman, both): up when a piercing blow lands on him, down 3 s after the last. An archer merely near
  raises nothing. The shot he turns aside strikes the shooter as the attack it was, armour class and all, and takes its
  poison back with it.
- **A permanent invisibility** (level 3 wolves and hawks, both) keeps nobody out of a fight, and holds back no swing.
- **Chain Lightning** (both) lands a link every 0.25 s, the first included, and spends none on a spell-immune body.
  **Healing Wave** goes to the most hurt in reach, by the share of life left, not to the nearest.
- **A siege unit ordered at something inside its minimum range** (both) walks at it, fires at another enemy it can hit on the
  way, and lets the order go where the ground ends (docs/artillery.md).
- **A Clockwerk Goblin's Kaboom** (both) spares its own side; a Sapper's does not.
- **Life Drain on a friend** gives him her life whole, uncut by her hero's armour class, and ends when he is full; one
  already full is refused.
- **What Animate Dead raises is no summoned unit**: a dispel does nothing to it (1.35.0).
- **Wind Walk's cooldown** begins when the walk ends (`Owk5`, 1.31.0).
- **A Stasis Trap** goes off 0.5 s after it is set off (`Sta5`, 1.32.6), and a second on 1.30.4.
- **`rlev` researches raise a level** a unit already has: Upgrade Pulverize is 60 for 20, and Skeletal Mastery's Raise Dead one
  Warrior and one Mage. Ours set the level to 1, which it was.

## Seen and not copied

- Raise Dead, Phase Shift and Carrion Beetles ordered by a script: the client refuses some presses ours takes.
- A Tornado wanders by itself on 1.30.4; patch 1.32.6 took that away, and ours stands.
- Forked Lightning's second and third bodies fit no symmetric cone we tried; ours is a plain one.
- Bladestorm: the client answers 0 for `BOww` on the spinner, ours 1.
- The computer seats' choice of spell: the client's prefer a stun, ours the first that fits.
- Which free cell a second summon takes differs by a cell or two.
- Spirit Link: the clients raise a damage event for every share; ours moves the shares and raises none.
- An unarmed Black Arrow or Incinerate still takes its order; ours refuses it, having no weapon to carry it.
- Whom a summon goes for by itself: among enemies the lab has disarmed, the clients' wolves and hawks cross to the one that still
  has a weapon (a Siege Engine, A 29, A 30, A 171); ours take the nearest, a house included.
