# The melee AI

> Read this before touching anything in [`src/ai/`](../src/ai/), the `MeleeStartingAI` path, or
> a computer player's behaviour. Issue #119.
>
> This is **Blizzard's** melee AI, RUN from the player's own install: OpenWar3 ships no copy and no
> translation of any `.ai` file. OpenWar3's own second one — Computer+, seated by a
> checkbox in Advanced Options — is [`computer-plus.md`](computer-plus.md). The two share
> `aiPlayer.ts` (the library and the natives) and nothing else; a seat is in exactly one of them,
> and nothing in `src/ai/*.ts` imports from `src/ai/plus/`.

Warcraft III's melee computer players are not C++ with a difficulty slider. They are **JASS
scripts shipped in the game's own data** — `Scripts\human.ai`, `orc.ai`, `elf.ai`, `undead.ai`
— running on a library, `Scripts\common.ai`, that stands on about 150 engine natives. That is
three layers, and knowing which layer a thing lives in is most of what makes this tractable:

| Layer | In WC3 | Here |
| --- | --- | --- |
| Strategy — build orders, upgrade priorities, harvest splits, when to attack | `human.ai` / `orc.ai` / `elf.ai` / `undead.ai` (≈650 lines each) | the player's own file, run by [`scriptAi.ts`](../src/ai/scriptAi.ts) |
| Library — the build array, `TownCount`, `OneBuildLoop`, `SingleMeleeAttack`, `PickMeleeHero` | `common.ai` (2582 lines) | the player's own file, run too, except `OneBuildLoop`, which [`aiPlayer.ts`](../src/ai/aiPlayer.ts) answers |
| Natives — `SetProduce`, `HarvestGold`, the captain, `GetCreepCamp` | C++ in `Game.dll` | [`aiPlayer.ts`](../src/ai/aiPlayer.ts) (which Computer+ is built on too) + `ScriptSeat`/`ScriptCaptain` in [`scriptAi.ts`](../src/ai/scriptAi.ts) |

The scripts are in the install and are the source of truth for everything in the top row.
`pnpm data:extract` puts them at `Warcraft III/ExtractedData/merged/Scripts/`. They run as they
are, so each install plays its own version's scripts, quirks included.

**No race script belongs in this repository**, as JASS or as TypeScript: like every other asset,
they are read from the player's own install at runtime (up to 0.4.60 they were re-implemented here).

### What a melee seat adds to the script

`RtsController.meleeAi` is a `ScriptAi` of its own (`melee = true`), beside the one that runs a
map's and a chapter's scripts. A melee match has a few things no line of a script does, because the
engine did them. All are OURS:

- **The town is defended** (`ScriptSeat.defendTown`, on `SetDefendPlayer(true)`): every fighting
  unit is attack-moved at the enemy nearest a town. Never a PEON (a Peasant is armed and still not a
  soldier), and never at a creep camp that is merely resting beside the town
  (`AiPlayer.townThreat`, `ignoresRestingCreeps`; Computer+ is not asked, its tower rows read it). Both were wrong once, and on Twisted Meadows, where a Red Drake camps
  inside the base's radius, a computer sent its whole crew at it and mined nothing all match.
- **No unit is given a guard post**, and Ignore/Recycle Guard Position do not reach these seats.
- **Entangle** is cast at the end of each build pass (`entangleMines`).
- **`HarvestWood` at a town that does not exist** falls back on the first (RoC's elf.ai, below).
- **`GetCreepCamp` with nothing in its window** answers an easier camp, then the enemy's base.
- **`GetAllianceTarget`** answers an allied melee computer's target, never the asker's own.
- **No hall is held idle for a tier-up** (`AiPlayer.holdsHalls`, Computer+'s alone).

Its orders are RECORDED in a replay like a person's and it does not think on playback (a map's own
`.ai` does run again), so a replay does not depend on which install watches it.

---

## The build array is the whole strategy layer

A race script does not issue orders. It fills a list, once every pass, and the list is read
back by one loop. That is `build_sequence` → `OneBuildLoop`, and both halves matter:

```jass
call SetBuildUnit(  6, PEASANT      )   // "have at least 6 peasants"
call SetBuildUnit(  1, HUMAN_ALTAR  )   // "…and an Altar"
call SetBuildUnit(  7, PEASANT      )   // "…and then a 7th peasant"
```

Three rules, all of them easy to get wrong:

1. **`SetBuildUnit(n, X)` is "have at least n", not "make n more."** The count it compares
   against is `TownCount`, which includes structures under construction, jobs sitting in
   production queues, units finished but not yet born, and (our addition, because the original
   reserves inside `SetProduce` itself) build orders a worker is still walking to. Miss any of
   those and the AI re-orders the same Farm every pass and carpets its base in foundations.
   `SetBuildNext(n, X)` is the relative form: while short of `n`, ask for one more than is
   finished.

2. **The list is a PRIORITY ladder, and gold is reserved down it.** `OneBuildLoop` keeps a
   running `total_gold`, subtracts the full cost of every row it walks past whether or not
   that row actually got started, and **returns at the first unit row it cannot afford**. So
   nothing below the Barracks you are saving for can spend the Barracks' gold. An *upgrade*
   row that cannot be afforded is skipped rather than halting — `StartUpgrade`'s `false` is
   discarded by its caller — and that asymmetry is Blizzard's.

3. **`TownCount` folds upgraded forms into their base.** A Castle satisfies "have a Town
   Hall"; a Berserker satisfies "have a Headhunter"; a Spirit Tower satisfies "have a
   Ziggurat". One direction only — see `TOWN_COUNT_EQUIVALENTS` in
   [`ids.ts`](../src/ai/ids.ts). This is also why `SetBuildUnit(1, KEEP)` must be read as
   "upgrade the hall" and not "found a Keep": `setProduce` tries the tier route first, and an
   AI that skips it never leaves tier 1.

## A dead hero is a build row, and it is priced as a REVIVAL

Every race script's "always rebuild heroes for defense" branch asks for the hero by id, exactly
as it would for a fresh one — `GetUnitCountDone(hero_id)` reads 0 for a corpse — and the engine
turns that request into a revival. `setProduce` does the same (`reviveFallen`). Two things about
that row are not obvious from the call site, and getting either wrong produces the same symptom:
*the AI never revives its heroes.*

1. **A revival in progress has to COUNT.** A revive job carries the hero's own type id in
   `unitId`, but its `kind` is `"revive"` — so the census's queue walk skipped it, `count(hero)`
   read 0 for the whole minute an altar was bringing one back, and the ladder asked for the hero
   again on every pass. `reviveFallen` then refuses (the corpse is already spoken for, the altar's
   queue is full), `trainUnits` refuses too (WC3 offers you the revive button, never a second copy
   at full price), and the row spends the entire revival reserving gold for a hero already on its
   way — starving everything below it.

2. **It is not priced at what a hero costs.** A revival is priced off the hero's **level** —
   `originalCost × (ReviveBaseFactor + ReviveLevelFactor × (level−1))`, capped at
   `HeroMaxReviveCostGold` (`heroReviveCost`,
   [`gameplayConstants.ts`](../src/data/gameplayConstants.ts)). For a 425-gold hero that is **170
   at level 1**, 255 at level 3, 425 at level 7 and 552 at level 10. So `rowCost` reserving the
   *base* cost was wrong in **both** directions, and each way produces the same symptom:

   * *Below level 7 it over-reserves.* A unit row the loop cannot afford **halts** it, so the
     whole ladder waited for 425 gold to buy something that costs 170 — and every row under the
     hero starved for the length of that wait.
   * *Above it, it under-reserves.* The row is declared affordable, the rows below spend the
     difference, the `revive` command is refused by the authority for want of the real price, and
     `startUnit` reports success either way — so the altar stands empty and the ladder never
     notices.

   Priced honestly, `OneBuildLoop` saves for a revival exactly as it saves for anything else.

Both fixes are in the shared library ([`aiPlayer.ts`](../src/ai/aiPlayer.ts)), so the classic
melee AI and Computer+ get them together.

## A town is a gold mine

The scripts address towns by index — `HarvestGold(T+1, 5)`, `GuardSecondary(1, 2,
WATCH_TOWER)`, `MeleeTownHall(0, TOWN_HALL)`. Town 0 is the start location; every other town
is a mine `GetNextExpansion` has picked, in the order it picked them. `TownHasHall` asks for a
finished DEPOT rather than a hall, because for two races the thing that makes a mine yours is
the mine building itself (a Haunted Gold Mine pays its Acolytes where they kneel; an Entangled
Gold Mine pays the wisps inside it).

## Harvest slices are cumulative and ORDERED

```jass
call HarvestGold(T,4)      // four on the mine…
call HarvestWood(0,1)      // …then a lumberjack…
call HarvestGold(T,1)      // …then the fifth miner…
call HarvestWood(0,15)     // …then everyone else into the forest
```

They add up, and the order is the priority: the fifth miner is worth less than the first
lumberjack and the script says so by where it sits. Anyone already doing the right job counts
against a slice before anybody is moved — the plan is a target, not an order, or every miner's
trip resets once a second.

**"Go and work that mine" is a different order for each race.** Three walk into the shaft
(`harvest`); the night elf climbs INSIDE an Entangled Gold Mine (a `garrison`); the undead
kneels in a Haunted one's ring (a `harvest`, but only once the mine is haunted). The AI mirrors
`SimWorld.issueGoldWork` rather than guessing.

## `SetPeonsRepair` — every melee computer repairs, at every difficulty

```jass
call SetPeonsRepair(true)          // common.ai 792, inside StandardAI
```

It sits in `StandardAI`'s flag block beside `SetGroupsFlee` / `SetHeroesFlee` /
`SetIgnoreInjured`, with **no difficulty test on it**, and `StandardAI` is what all four race
scripts call. So a melee computer mending its buildings is not a Hard-and-above behaviour: both
AIs set `AiPlayer.peonsRepair` at seat time. The flag is GRADED in *campaigns* instead, which is
the only reason it is a flag at all — `CampaignAI` asks for it only at `MAP_DIFFICULTY_HARD`
(common.ai 2414), and individual chapters turn it on for themselves (`u08x05.ai`, `n07_red.ai`,
`h05x07.ai`, …).

**What the flag switches on is Blizzard's C++ and is in no file in the install**, so
`AiPlayer.applyRepairs` is ours and so is every number in it. Three decisions:

- **What.** Anything of ours that is FINISHED and under `REPAIR_AT` (90 %) of its life. A
  building still going up is *built*, not repaired — it already has a worker on it, and a
  structure hurt on the way up finishes hurt and is mended afterwards like any other.
- **In what order. The hall first, always** — sorted on *is it the hall* BEFORE *how hurt is
  it*, so a Farm at a tenth of its life never outranks a Town Hall at four fifths. No race list
  says which building that is: `UnitBalance`'s own `type` column carries **`TownHall`** on all
  twelve of them (`htow`/`hkee`/`hcas`, `ogre`/`ostr`/`ofrt`, `etol`/`etoa`/`etoe`,
  `unpl`/`unp1`/`unp2`) and on nothing else. It is the same column `siteFor` already picks a
  hall's building site by.
- **With whom. Two workers, ever** (`REPAIR_MAX`), the hall being the only thing allowed both.
  A raided base is damaged *everywhere*, so a per-building crew with no ceiling over it walks
  the whole economy into the rubble — and a computer that has stopped earning cannot pay for the
  repairs it has ordered, since `tickRepair` charges gold and lumber per hit point restored and
  abandons the job when the bank empties. Within that two, an IDLE worker is taken before a
  lumberjack before a **miner**: gold is what every other row on the build ladder is bought with.

Two things it deliberately does not decide for itself:

- **Whether this worker may mend that building.** Every repair row lists `nonancient` except the
  Wisp's Renew, so only a Wisp mends a Tree of Life; a Ghoul carries no repair row at all
  (`ugho` `abilList` = `Acan,Ahrl,Aiun`), so the undead mends with Acolytes or not at all. Both
  fall out of `SimWorld.repairRefusal`, which the pass asks per (worker, building) and does not
  second-guess.
- **When to stop.** The sim ends the job itself at full health or an empty bank, and the worker
  falls back to idle — where the next harvest pass picks it up. A worker already on a repair job
  is never re-tasked here, or the walk would restart every pass.
  Which is also why it never STARTS one the bank cannot fund: a worker is hired only if the bank
  covers `REPAIR_FUND_SECS` (3 s) of mending at the sim's own `repairRates`, gold and lumber both,
  the hall included. Without it a computer at a few gold re-hired the same Acolyte at its hall
  every pass, and it knelt for one frame and stood up again each time.

It runs BEFORE the harvest split in both AIs' build passes, so a worker sent to mend something is
already spoken for when the slices are filled (`applyHarvest` skips a worker on a repair job) and
the rest of the crew is redistributed around it. Pinned by
[`tools/tests/ai-repair-test.cjs`](../tools/tests/ai-repair-test.cjs).

## Night elf gold is a CAST, not a build order

`egol` (Entangled Gold Mine) is what `Aent` *creates*. It appears in no build array anywhere
and must never be handed to the placement code, so `AiPlayer.entangleMines` walks the player's
own rooted Trees each pass and casts Entangle on a free mine within `Rng1` = 500. That bound is
why `EXPANSION_HALL_RANGE` is 460: a Tree of Life planted further from its mine than that can
never wrap it. See [`night-elf.md`](night-elf.md).

## The captain

`common.ai` forms one attack group at a time. `SetMeleeGroup(id)` asks for three quarters of
what you have of a type (the hero, one, always), `FormGroup` musters them at home until every
row has its minimum, and `SingleMeleeAttack` picks what the wave is FOR, in this order:

1. town threatened → don't attack at all;
2. `needs_exp` → kill whatever is squatting on the next expansion;
3. deny an enemy expansion — gated on `IsTowered` and on an `exp_seen` patience counter that
   is 3 passes for an easy computer and 0 for a hard one;
4. siege available (and it is *daytime*, unless you have air) → the enemy's main base;
5. a creep camp whose total level is inside the window `force_level` opened;
6. failing all that, a minor camp (`GetCreepCamp(0, 9, false)`).

`CaptainRetreating()` is real and load-bearing: every race script's attack loop stalls on it,
and a group below 35% of its hit points goes home and stays "retreating" until it has healed to
70%.

## What the engine side does not do

Each of these is engine machinery rather than a line of script, and each is marked at its site:

- **`GetMegaTarget` / `GetEnemyPower`** — an all-out attack keyed on the engine's running
  estimate of an opponent's army strength.
- **Zeppelins** (`PurchaseZeppelin`, `LoadZepWave`) — buying a Goblin Zeppelin and airlifting a
  wave into a base.
- **`SetHeroesBuyItems`, `SetHeroesTakeItems`, `SetSmartArtillery`** — the rest of the
  `StandardAI` behaviour switches. (`SetPeonsRepair` is no longer among them — see below.)
- **`MergeUnits` / `ConvertUnits`** — Hippogryph Riders and Obsidian Statues → Destroyers.

## The difficulty spread

A slot picks one of three computers, from the same menu on both screens that build player rows
(`SLOT_OPTIONS` in [`src/ui/playerSlots.ts`](../src/ui/playerSlots.ts) — which since issue #124
holds Computer+'s three as well, and `slotOptionsFor` picks which trio a screen shows). The labels are the
game's own — `UI\FrameDef\Glue\GlobalStrings.fdf` writes `COMPUTER_NEWBIE "Computer (Easy)"`,
`COMPUTER_NORMAL "Computer (Normal)"`, `COMPUTER_INSANE "Computer (Insane)"` — and the value
that rides through the lobby to `ScriptAi.add` is `MeleeDifficulty()` itself: common.ai's
`MELEE_NEWBIE` 1 / `MELEE_NORMAL` 2 / `MELEE_INSANE` 3.

**The interesting part is where each difficulty actually lives, because it is not one place.**

**Easy is entirely in the SCRIPT**, and it is the only one that is. `MeleeDifficulty()` is called
40 times across the five files (common.ai 7, human.ai 7, orc.ai 10, elf.ai 10, undead.ai 6) and
**every single one of them tests `MELEE_NEWBIE`**. What they buy:

| what an easy computer gives up | where |
|---|---|
| `SetGroupsFlee` / `SetHeroesBuyItems` / `SetSmartArtillery` / `SetTargetHeroes` / `SetUnitsFlee`, all of them `not isNewbie` | `StandardAI`, common.ai 781. The switches themselves are [not answered](#what-the-engine-side-does-not-do), so this row is the one place easy is not yet a difference |
| every upgrade past rank 1 — `SetBuildUpgr` drops the row outright | common.ai 1024 |
| its second hero, until a Keep/Stronghold/Castle/Tomb stands (and, night elf, four Moon Wells) — plus the night elf's third hero | the `heroId2`/`heroId3` rows of all four race files |
| its towers, its tier-2/3 production and its extra barracks — the bulk of the 40, each a `!= MELEE_NEWBIE` around a build row | the same four files |
| denying an expansion promptly: it must see one three times first (normal-with-allies once; everyone else acts immediately) | common.ai 2220 |
| its opening four minutes, and a minute between every wave after | common.ai's `Sleep(240)`/`Sleep(60)` |

**Insane is entirely in the ENGINE.** `MELEE_INSANE` appears exactly ONCE in all five files —
the line that declares the constant (common.ai 664). Nothing ever tests it. That is the tell: an
insane computer runs the same build order and the same attack ladder as a normal one. Everything
it gets is outside the script, and there are two things — both long documented by the community
rather than by any file in the install (see the citations at
[`INSANE_HARVEST_FACTOR`](../src/ai/ids.ts)):

1. **It is paid double.** A load its workers carry home is credited twice over —
   `SimWorld.setHarvestBonus`, applied at the DEPOSIT. Not at the pickup: the mine gives up its
   usual ten gold and runs dry on everyone's schedule. An insane computer is paid double for the
   same digging, it does not dig faster.
2. **It ignores the fog of war.** `AiPlayer.knows` is the gate, and an insane player passes it
   unconditionally while everyone else must have the spot under their own viewpoint's eyes right
   now. Two questions go through it: *has an enemy hall appeared somewhere the map never
   promised one* (`enemyExpansion`) and *is that hall under towers* (`isTowered`). What is
   **not** gated is not an oversight — the enemy's MAIN base and the creep camps are map data
   every melee player is handed, which is why every computer creeps from the first minute and
   why its waves have always known where to walk.

**Normal is the absence of both**, which is why it is the middle rung and why it was the only one
seated for so long.

## Spells — the one part with no script to port

**A computer's units cast.** [`casting.ts`](../src/ai/casting.ts) is the chooser, on its own
half-second clock beside the 2s build pass and the 1s attack pass, and it is the one thread of
`src/ai/` that is **not** a transcription — because there is nothing to transcribe. The four
race files decide what a hero LEARNS (`set skill[1] = HOLY_BOLT`, spent by `SetHeroLevels`) and
then say nothing about using it. Casting is the engine's:
[`tinkerworx-repos.md`](reverse-engineering/tinkerworx-repos.md) has it as a `heroAbility`
object hung off `CUnit` beside `attackAbility`/`moveAbility`/`buildAbility`, i.e. C++ in
`Game.dll`.

So it is reconstructed from OBSERVATION of the real client, and there is one systematic record
of that observation:

> **Boris_Spider, "Base Abilities for Custom Spells used by AI Casters"** —
> <https://www.hiveworkshop.com/threads/base-abilities-for-custom-spells-cast-by-melee-game-ai-units.193280/>
> (approved tutorial, last updated 2014-08-16, eleven named contributors)

Every row of `CAST_RULES` quotes the line it came from. **This is a weaker source than the rest
of `src/ai/`** — a thread of careful observations rather than Blizzard's own file — and the code
says so at each site, so a later correction knows what it is correcting.

### What the thread establishes, and why the file is shaped the way it is

1. **The AI casts a BASE ABILITY, not a spell.** That is the thread's whole subject: a custom
   map's "Thunderwrath" based on Carrion Swarm is cast exactly when Carrion Swarm is, because
   the engine only ever sees `code`. So `CAST_RULES` is keyed on `code` — the same seam
   `SPELL_HANDLERS` and `KNOWN_ABILITIES` already use, and the reason a custom map gets AI
   casting for free.
2. **An ability the engine has no rule for is never cast** — "the AI will never cast spells
   based on Channel-Special". A code that reaches `classDefault` with nothing to derive is left
   alone rather than guessed at.
3. **Autocast is the same code path.** "Autocast spells have the same 'event for firing' for
   their autocast and for their AI use (which means their autocast doesn't have to be enabled
   for IAs)" (post 20). We already have that path — `SimWorld.tickAutocast`, a working,
   data-driven "should this unit cast right now" — so the AI **arms** every autocast it owns and
   lets the sim run them. That is Heal, Inner Fire, Slow, Bloodlust, Curse, Faerie Fire, Frost
   Armor, Abolish Magic, Ensnare, Web, Raise Dead, Get Corpse and every arrow orb, with none of
   it restated here. Three are held back and each says why in `HAND_AUTOCAST`/`NEVER`.
4. **Transform abilities are the one blanket exclusion** — "except for transform abilities like
   Destroyer Form/Bear Form/Crow Form", and post 44 gives the reason: a morph is a different
   unit type and the AI "would think he lost a unit".

### The traps, all of them real

- **A unit already casting is skipped.** Blizzard, Starfall, Tranquility and Death and Decay are
  CHANNELLED, and a fresh order is what cancels a channel — a chooser running twice a second
  without this would start Starfall forever and finish it never.
- **A buff already in force is not re-applied**, to the caster (Immolation, Divine Shield,
  Avatar, Mana Shield) or to anybody else (Shadow Strike, whose thread entry states the rule
  outright). This is the sim's own autocast doctrine (`autocastWants` → `findBuffFrom`), matched
  on the ability's own `buffid` list. **Immolation is why it matters on the caster**: `AEim` is
  a TOGGLE, so re-pressing it puts it out.
- **Force of Nature is aimed at the TREES.** `[AEfn] targs1` is **"tree"** and nothing else —
  the one point spell in the game whose target is not a body. Scored like an area nuke it went
  down on whichever ENEMY caught the most bodies, which is a spot with trees in it only by luck:
  `SimWorld.fellTrees` raises one Treant per felled trunk, so a point with no tree inside `Area1`
  (150) summons nothing at all and still spends `Cost1` 100 and `Cool1` 20. `treeAim`/`treeSpots`
  are the answer, and they are shared with Computer+ (`src/ai/plus/casting.ts`) because the
  ability's shape is the same for both: a treeline within `Rng1` 800, and of those the one
  nearest the FIGHT — Treants last `Dur1` 60 seconds and spend it walking if they are raised in
  the forest behind the hero.
- **Workers are the economy's.** `isPeon` and anyone mid-harvest/build/repair is left alone.
- **Legality is asked of the sim.** `castUseError`/`castError` — the click-time gate — decide
  mana, cooldown, the upgrade requirement, Targets Allowed, spell polarity and "is there even a
  corpse". The chooser only decides WHICH of the legal targets, so it can never be more
  permissive than the button, and every cast still leaves through `RtsController.execute`.

### The two judgement calls, argued rather than guessed

- **How many bodies an AoE wants: 2** (`CLUSTER`). The thread states it for every area spell it
  describes and never varies — "at least 2 to 3 units in a group", "2+ enemies standing in the
  AoE", "2 or more enemy units close". The LOW end, because the same thread reports single-target
  casts slipping through ("I've had breath of fire casted when I was fighting 1 unit vs 1 unit").
- **How hurt a caster has to be to panic: it doesn't.** "~Divine Shield - Casts when attacked …
  The health of the unit isn't a factor for it's casting", so the trigger is *taking damage*, not
  a health bar. The one health number the thread does give is Cannibalize's "usually around 50%
  HP or less", and that is `NEAR_DEATH`, shared with Wind Walk's "near death". Heals use a
  separate `HURT` = 0.75, which IS ours — the thread says only "significant/moderate damage".

### What is deliberately not cast

`NEVER` lists them with a reason each: the transforms, Far Sight ("Unused") and Death Pact
("Never"), the economy errands that belong to other parts of `src/ai/` (Entangle is
`AiPlayer.entangleMines`', Renew is the worker's job), and — flagged as OUR call rather than the
thread's — the abilities that trade a whole unit for one cast (Kaboom!, Unstable Concoction) and
the army-logistics spells the thread records nothing about (Blink, Mass Teleport, the staves).
**Sentry Ward** (`Aeye`) is there by the developer's call: a Witch Doctor of the classic AI's, a
map script's or a creep camp's plants Healing Wards and Stasis Traps only.
**Absorb Mana** (`Aabs`) is there by the same call: free, with no cooldown and derived as a heal, it
had a Destroyer draining its own army over and over. Devour Magic is still cast.

**Unholy Frenzy** (`Auhf`) goes on one of the caster's own that is swinging at an enemy, never on the
caster itself and never on the enemy (`fighterBuff`). Its row names no allegiance, so a Necromancer
or a creep camp's Darkweaver used to speed up whoever it was fighting. A map's copy that names
`enemy` is still aimed there. **Anti-magic Shell** (`Aams`) has the same rule where its row names no
side (`[Aams]`, `[ACam]`; the Frozen Throne Banshee's `[Aam2]` names `friend,self`). Neither buff goes on a body that already wears it, or
that another caster of the side is already casting it on (`buffOnItsWay`).

### Verifying it

[`tools/tests/ai-casting-test.cjs`](../tools/tests/ai-casting-test.cjs) (`pnpm sim:test`) drives the chooser
over a real `SimWorld` — the legality gate has to be the real one or the test tests nothing —
and each case quotes the thread line it checks. Live, `?dev&map=EchoIsles&ai=insane` plus a
staged fight shows Purge, Healing Ward, Shock Wave, War Stomp and Feral Spirit going off inside
the first seconds, and every caster dry a few seconds later: **mana is what paces this**, not the
clock.

## Who seats a computer: the MAP does

Nothing in the engine decides that a slot plays itself. `MeleeStartingAI` — the seventh action of
a melee map's *Melee Initialization* trigger — walks the twelve slots, keeps the ones that are
`PLAYER_SLOT_STATE_PLAYING` **and** `MAP_CONTROL_COMPUTER`, and hands each one its race's script
through `PickMeleeAI` → `StartMeleeAI(p, "orc.ai")`. That native is our seam
([`natives/melee.ts`](../src/jass/natives/melee.ts) → `EngineHooks.startMeleeAI` →
`RtsController.startMeleeAIFor`), and the **filename names the race** — `elf.ai`, not
`nightelf.ai` — because our four race files are ports of those four files.

The lobby still owns what the script cannot know: where the seat starts, at what difficulty, off
which match seed. `RtsController.prepareMeleeAI` records that during match setup and seats
nobody; the script does the seating.

This is not bookkeeping. It is what makes the melee AI a **melee** rule instead of an engine
rule: a map that leaves the action out of its init trigger gets no computer opponents, a custom
(use-map-settings) map — which runs none of the melee library — gets none either, and a campaign
chapter gets none because its script never asks. We used to start the AI from `beginMatch` for
every non-campaign map, so a custom map's computer slots were handed a melee build order the real
game would never have given them. The one place that still seats a computer without a script is
`MapViewerScene.startMeleeFallback`, and only because it stands in for a melee map's missing
script wholesale (roster, purse, hero caps and all).

## A map's own AI script

`StartMeleeAI(p, name)` takes any filename, and the four race files are only the names Blizzard.j's
`PickMeleeAI` passes. A map may name its own: (4)Monolith seats its four "Monolithic Creeps"
players on `war3mapImported\Murloc_AI.ai`, `…\Spider_AI.ai` and six more, imported into the map
and written in the World Editor's AI Editor. Those used to fall through to the seat's lobby race
— a Murloc player on `elf.ai`, building nothing a Murloc can build and finishing every match with
its starting gold untouched. Now a name that is not one of the four race files (matched by
**basename**, so `Scripts\human.ai` is a melee computer) is run as a map's own
([`src/ai/scriptAi.ts`](../src/ai/scriptAi.ts)), and a file found nowhere seats nothing rather
than a race AI.

Each such computer gets a JASS VM of its own (the real client keeps an AI's globals per player
too) loaded with the install's `common.j` + `common.ai` and the script — the map's import first,
then the install's `Scripts\`. Three seams:

- **Threads.** `main()` is `StartThread(WorkerAssignment)`, `StartThread(AttackAssignment)`,
  `PlayGame()` — loops that `Sleep`. An AI VM (`Interpreter.aiScript`) owns those two as thread
  natives: `StartThread` runs the function at once up to its first `Sleep` and RETURNS to its
  caller, `Sleep` parks on game time. A map's own VM never treats either name specially.
- **The build loop.** common.ai's `OneBuildLoop` ends in `SetProduce` — placement and training —
  and that walk IS `AiPlayer.runBuildLoop`. So `OneBuildLoop` is answered by a native of the same
  name (a native outranks a script function at every call site), which hands the script's
  `build_*` arrays over row for row (`AiPlayer.setBuildRow`) and runs that loop. Everything
  above it — the editor's priorities, `SetBuildAll`, `HarvestGold` — stays the script's JASS. The
  same library answers the counts, the harvest split and the targets, so the two AIs agree.
- **The captain.** `AddAssault`/`CaptainIsFull`/`AttackMoveKill`/`CaptainRetreating`… are engine
  state in WC3; `ScriptCaptain` is it, breaking at 35% of its hit points and regrouping at 70%.
  When to form, what to hit and when to give up stay the script's (`FormGroup`, `AttackMoveKillA`,
  `LaunchAttack`).

`CommandAI(p, command, data)` lands on that computer's command stack (`GetLastCommand` /
`GetLastData` / `PopLastCommand`). Monolith's "Attack Enemy" trigger is how its creeps are told to
go after the players — command 1, once a creep hero reaches the map's `aiAttackEnemyHeroLevel` —
and until then the editor script only creeps (`GetCreepCamp(0, 6, false)`), so a creep player
whose camps the players have already cleared sits at home and defends: that is the script, not a
stall. Two engine gaps this surfaced and closed: `GetPlayers()` was unimplemented (common.ai's
`StaggerSleep` divides by it, so every AI thread slept for ever), and `CommandAI` was a no-op.
`tools/tests/ai-script-test.cjs` runs the real `Murloc_AI.ai` headlessly.

### A computer with NO script still casts

`StartMeleeAI(p, "")` seats nobody, and a wave map does exactly that: Test of Balance starts its enemy
side (Player 20) with an empty name and then drives it by orders alone. Nothing pressed its units'
spells, so a Satyr Trickster never Purged and a Geomancer never Slowed. Such a seat is a `CasterSeat`
(`src/ai/scriptAi.ts`): `AiCaster` over the units that player owns, and nothing else: no build, no
captain, no orders. It is not the creep caster (`src/ai/creeps.ts`), which is the neutral camps' alone.
What the engine itself does for a script-less computer is only described by players (hiveworkshop
302024), not measured, so it is tied to the map having made the call.

### Campaign chapters

A computer NO script ever gives an AI still casts (`RtsController.seatIdleCasters`): on 1.30.4 its Blood
Mage threw Storm Bolts, Silences and Sleeps at whoever came near and kept its friendly autocasts up, with
`StartMeleeAI` never called (`tools/abilities-lab` D, F, G). Ours is a caster and nothing else: it builds,
trains and marches nothing, and an AI seated later in the match replaces it. Which of its spells the
client picks was only partly read.

A chapter seats its computers the same way: `StartCampaignAI(Player(1), "o03_blue.ai")` (30 of
the RoC/TFT chapters) or, in several Frozen Throne chapters, `StartMeleeAI(Player(2),
"h02x03.ai")` (HumanX02). Both reach `startMeleeAIFor` and the same runner; the 207 files live
in the install's `Scripts\`. A campaign seat is normally one of the lobby's computer slots
(`campaignConfig` keeps the w3i's controllers); one the lobby never armed — a neutral or
rescuable side the mission hands an AI later — is seated off its own buildings
(`unseatedComputer`), and a seat a PERSON is playing never is.

Every campaign script is the same shape on common.ai's campaign library: `CampaignAI(farm,
heroes)` (difficulty from `GetGameDifficulty()`, `SetGroupsFlee(false)`, the `CampaignBasics`
thread), `CampaignDefenderEx` rows, then per wave `InitAssaultGroup` + `CampaignAttackerEx` +
`SuicideOnPlayer(Ex)`, often behind a `WaitForSignal()` the map's `CommandAI` releases. All of
that is the script's JASS; what the engine owes it was measured by running every file headlessly
on a stub world and listing the natives it reached that were stubs or missing:
`FillGuardPosts`/`ReturnGuardPosts` (204 files), `GetFoodMade` (204 — a common.j native no map
needed), `AddDefenders` (150), `IgnoredUnits` (128), `SetReplacementCount` (120),
`SuicidePlayer` (117), `SetCaptainHome` (30), `SuicideUnit`/`Ex` (26), `Cheat` (8). Only
`demo.ai`, which no map names, still reaches an unknown. What answers them:

- **A function called from an expression may SLEEP.** The wave loop is `if not
  PrepSuicideOnPlayer(seconds) then` and `exitwhen SuicidePlayer(p, …)`, each sleeping for
  minutes. A map's VM adopts such a call as a separate thread and hands the caller a null
  (`runSync`), so every wave "failed" in the same instant and the loop spun to its cap. In an AI
  VM, `Interpreter.evalG` evaluates an expression that reaches a SCRIPT function as a generator,
  and the thread really waits — the JASS VM's own behaviour. Map VMs are untouched.
- **`total_gold` is written by the native `OneBuildLoop`.** The JASS loop's first line sets it,
  and `BuildAttackers` (the wave's own training, in the `CampaignBasics` thread) prices itself
  against it. Answered natively, the loop never wrote it, and not one wave unit was trained;
  it now writes what `runBuildLoop` left (`AiPlayer.budgetLeft`). `SetProduce`/`SetUpgrade` are
  answered for the other threads' `StartUnit`.
- **Two captains.** `CaptainInCombat(attack_captain)` names them; the DEFENSE captain
  (`AddDefenders`) holds the `CampaignDefender` units at home, attack-moves at an enemy in the
  town and walks back after. `SetCaptainHome(ATTACK_CAPTAIN | DEFENSE_CAPTAIN, x, y)` moves
  either home; `TeleportCaptain` puts the attack group through the map's `setUnitPosition`.
- **Suicide waves.** `SuicidePlayer(p, check_full)` launches the formed group (full, or with
  whatever it has once common.ai passes `false` a minute late) at `p`'s nearest building, then
  the next as each falls, never fleeing — `SuicideOnPlayerWave` waits for `CaptainIsEmpty()`.
  The target is read off the world, not this computer's fog: a campaign AI walks straight to the
  player's base (OURS, said at `suicidePlayer`). `SuicideUnit(Ex)` sends free units of a type one
  at a time and asks the build for more.
- **Guard posts** (`GuardPosts`). The editor's own hints (`UI\TriggerStrings.txt`) say every
  preplaced non-hero, non-peon unit has one; "Ignore" (`RemoveGuardPosition`) tells the AI to
  "neither use nor replace" it, and Hive (threads 104831, 357079) adds the rest: the attack
  captain DRAFTS guards and the post is refilled up to `SetReplacementCount` times; "Recycle"
  hands the unit to the defense group. Trigger-created units get posts too (HumanX03 ignores a
  dozen `GetLastCreatedUnit()`s). `IgnoredUnits(id)` counts ignored units AND defenders — what
  the attack captain cannot have — because `BuildAttackers` trains `harass_qty + IgnoredUnits`
  against a `TownCount` that counts them all; without the defenders in it, h02_red.ai's wave 1
  waited on its own defending Head Hunter.
- `Cheat("showmap")`, `"dg"`… — eight scripts still carry their designers' debug switches, and
  they are refused.

`tools/tests/ai-campaign-script-test.cjs` runs the real `h02_red.ai` (defenders, guards, Ignore,
two suicide waves) and `o03_blue.ai` (held by `WaitForSignal` until `CommandAI`). Live, on
Human02 at Normal with nobody playing the human side, Blackrock's waves of Grunts and Head
Hunters walked to Uther's camp from 3:13 on and razed it by 28:23. On Orc03 the four Alliance
bases sat in `WaitForSignal` until the player killed one of Blue's Footmen, and the map's
`PlayerAggrosBlue` → `CommandAI(Player(1), 0, 0)` sent Blue's first wave (Footmen, Riflemen, the
Archmage) across the map to Thrall; Thrall walking into Blue's base alone was killed by its
guards and defenders, and each guard Footman it lost was retrained (`SetReplacements(1,1,3)`). On
HumanX02 (seated through `StartMeleeAI`) the outposts built their own Haunted Gold Mine and
Necropolis off `h02x03.ai`/`h02x05.ai`'s rows, and once the map released `h02x04.ai` its
Gargoyle and Frost Wyrm waves hit Kael's camp. A campaign never gets Computer+
(docs/computer-plus.md).

A chapter may hand a computer its TOWN later than its AI starts: HumanX02's P5 begins with one
Acolyte far from its w3i start location and receives a base there at 3:41 (`took … from P11`).
The start location is right; the AI waits for the town rather than founding one elsewhere.

## Where it runs, and why it cannot cheat

`RtsController.tick` drives `meleeAi` inside the branch a frozen LAN client never enters, so
the AI thinks once per match rather than once per machine, and its decisions reach clients as
ordinary snapshot state. **Every decision leaves as a `Command` through
`RtsController.execute`** — the same door, and the same ownership/cost/tech/food judgement, a
human player's click gets. There is no route by which a computer could buy something it cannot
afford or build something it has not teched to, because there is no second route at all.

Two consequences worth keeping:

- The AI never touches `SimWorld.random()`. That stream is part of the match's identity; an AI
  drawing from it would advance it on the host and nowhere else. It has its own Park–Miller
  stream, seeded from the match seed plus the slot index.
- A campaign chapter gets **no** melee AI — and now for the game's own reason rather than ours:
  its script never calls `MeleeStartingAI` (see above). Its computers are the mission's: its own
  triggers, and the chapter's own `.ai` script (see "Campaign chapters" above), never a race script
  — which would have Illidan's Naga putting up Moon Wells.

## Testing it

`?dev&map=EchoIsles` seats you against a computer. Advanced Options → Visibility → **Always
Visible** on the Custom Game screen (`src/ui/fdfSkirmish.ts`) turns the whole map on, which is
how you watch a base go up without scouting it.

## Reign of Chaos

The live race files are the EXPANSION's. On Reign of Chaos (docs/editions.md) a build
row for an id THIS EDITION MAKES never enters the build list (`AiPlayer.makeable` →
`TechRegistry.produces`: is it trained, built, researched, upgraded into or sold by something?).
That question is not `TechRegistry.has`, which only says whether the id has a tech NODE, and a
node exists only for a row that carries tech fields — so RoC's Orc Burrow and Moon Well, which
research nothing, have none. Asked through `has`, both AIs dropped their own supply row and sat
food-blocked at 10/10 with two thousand gold banked while queuing units that could never pop.
`PickMeleeHero` draws from three heroes — common.ai's own `VersionCompatible(VERSION_FROZEN_THRONE)`
branch, which asks the edition.

A LUMBERJACK is never sent to a tree a creep camp is standing in (`AiPlayer.safeTree`). The
forest at a base runs out, the nearest tree then walks outward camp by camp, and the plan sent
the whole worker force to stand inside one: watched on Lost Temple in BOTH editions, an orc's
fourteen peons chopped their way 4,400 units from their hall, were eaten out there, and the seat
finished the match at 0 food with 22 gold and no worker to replace them.

### RoC's own scripts

A Reign of Chaos seat does NOT play the race files above with the missing units taken out: it
plays `Melee_V0\Scripts\human.ai` / `orc.ai` / `undead.ai` / `elf.ai`, RoC's own four, which
the edition overlay (docs/editions.md) serves at the live path `Scripts\`. They run on the same common.ai as the expansion's — there is no
`Melee_V0\Scripts\common.ai` — so everything above about the build loop, the captain and the
harvest plan holds, and what differs is the strategy:

- **The army is a FOOD POOL**, not a unit count. `FoodPool(food, weak, id1, use1, strong, id2,
  use2)` (common.ai 1193) spends `food` on the strong type once it is
  allowed and on the weak one before — Grunts until a Bestiary stands and Raiders after, Ghouls
  until a Black Citadel and a Slaughterhouse do. Each row asks for what is left of the pool once
  the OTHER type's share is taken out, so the pool shifts over as the strong type comes in.
- **The tech is gated on SUPPLY.** Every `forces_sequence` counts its Farms / Burrows / Moon Wells
  / Ziggurats (plus the halls) and returns at the first tier it has not reached: a human buys
  Knights at nine Farms, Mortar Teams at ten, Priests at eleven.
- **A wave waits for its HEROES and a front line.** Each `setup_force` opens with
  `AwaitMeleeHeroes()` (common.ai 2510: once a second hero has ever
  stood, the wave waits for it too unless an expansion is wanted) and then a count — five Footmen,
  four Grunts/Raiders/Taurens. The undead's is its ghoul
  split: the first wave takes four Ghouls and the second five, whatever stands; afterwards
  everything past the five (under 200 lumber) or three it keeps chopping, once that and the
  Abominations (counting two) come to four. `AG` is never put back after a wave, unlike the
  expansion's.
- **No `force_level`.** `min_creeps` keeps common.ai's -1, so `SingleMeleeAttack` picks a camp by
  its third argument instead — `major_ok` (two Riflemen, two Head Hunters or a Wind Rider, a
  Crypt Fiend, two Huntresses), which sends the wave at a MAJOR camp (levels 10–100) rather than
  a minor one. The expansion's four always pass `false` there.
- **No easy-computer `Sleep(240)`/`Sleep(60)`** around the waves.
- Smaller things that are the files' own: human.ai's `startup` latch (the opening holds at ten
  food of Footmen until five stand, once); `basic_ranged` reading `GetUnitCount(COPTER)` where
  it means Riflemen (kept); the second hero bought late, after the tier-up; the night elf's
  "Ancient of Wind" upgrades gated on the Ancient of LORE (kept).

One place reads past the file: elf.ai's last harvest line is `HarvestWood(1, 20)` — the SECOND
town's forest — and a one-base elf has no town 1, so read literally every wisp past the first
three would stand idle. While there is no town 1 the slice is asked of town 0. That fallback is
ours. `tools/tests/ai-melee-script-test.cjs` runs all eight files and pins this and the rest of
"What a melee seat adds".
