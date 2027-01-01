# Creeps — how a Neutral Hostile camp behaves

Read this before touching `tickCreep` / `threatTier` / `creepScore` / `bestCreepTarget` in
[`src/sim/world.ts`](../src/sim/world.ts), the creep caster in [`src/ai/creeps.ts`](../src/ai/creeps.ts),
or the creep seeding in `RtsController.trySeed`. Almost nothing here is a tuning value: a camp's
behaviour is a handful of RULES that players have measured for twenty years, and each one is
quoted next to the code that carries it. The checks are `tools/tests/sim-creep-sleep-test.cjs`,
`tools/tests/sim-creep-spells-test.cjs`, `tools/tests/sim-creep-behaviour-test.cjs` and
`tools/tests/sim-creep-lab-test.cjs` (`pnpm sim:test`), the last three built from the install's own unit
and ability rows.

## Sources

**The [Creep Lab](../tools/creep-lab/README.md)** — our own map, played on the original 1.30.4 client: 138
camps of the melee maps and every creep ability, logged and counted. Where it and a guide below disagree,
the lab wins: it is the real client, and the guides are what players noticed.

The game's own numbers first (`Units\MiscGame.txt` `GuardDistance` 600 / `MaxGuardDistance` 1000 /
`GuardReturnTime` 5 / `CreepCallForHelp` 600; `Units\MiscData.txt` `BuildingPlacementNotifyRadius`
600, `NeutralUseNotifyRadius` 900, `CreepCampPathingCellDistance` 26; `UnitData.slk canSleep`; `UnitAbilities.slk abilList`/`auto`).
For what no file states:

- **warcraft3.info, "Interacting With Creeps" (article 176, rechram)** — the aggro/threat rules
  and the five "triggered" creep abilities (Lightning Shield, Purge, Envenomed Weapons, Ensnare,
  Hurl Boulder). JS-rendered; fetch the article HTML with a browser `User-Agent`.
- **warcraft-gym, "A summary on creep mechanics and how to abuse them"** (barren, 2021) — the
  retargeting trick, level-7 targeting, Frost Armor, Shockwave/Slam counts, pulling.
- **Wowpedia, "Creep"** — the classic battle.net creep-basics text plus the 1.03/1.10 patch notes
  (level 6+ resistance, level 7+ intelligence, "creeps that are not in combat now ignore flying
  units"), the "500 or 200" acquisition note and the tower-retreat line.
- **Ark's "AoW creeping" videos** — Concealed Hill (RJqyO69cm_c), Last Refuge (mn1Lfdy4HQY),
  Terenas Stand (KaJV2OnvsJ8), Amazonia (iC2shWUy4Eg), Echo Isles (GSyVOphFdMY) and the Ancient of
  War episode (Ncnkl6u4e7U), plus an Echo Isles replay in slow motion (KaPPmaWIpgs). What he says,
  and what the camps on screen do frame by frame: "Creeping with an Ancient of War" below.
- **Hive 15660 ("Creep Camp")** — the editor's "Camp (200)" setting; Hive 193280 (Boris_Spider)
  for when a caster presses a button, shared with the melee AI (docs/melee-ai.md).

## The rules, and where each lives

| Rule | Source | Code |
|---|---|---|
| A **Camp** creep stirs at **200**, a Normal one at its weapon's `acquire` (500 on nearly all). The .doo stores -1/-2/N; the 200 is the editor's label, never in the map. Camp creeps are also deaf to construction. | Wowpedia "500 or 200"; Hive 15660 | `CREEP_CAMP_ACQUIRE_RANGE`, `trySeed` |
| Once FIGHTING, a creep looks as far as its own weapon's acquisition, not the 200 it was pulled at. | (inference: the Riflemen at 500 are fought like anybody) | `creepFightRange` |
| **Threat ladder** (below level 7): a **summon** first, then a body wearing a **creep's Slow**, then whatever is **attacking the camp** (an Ancient of War included), then armed units, unarmed, buildings, and last workers/wards, **ensnared melee** units and anything whose **aggro has been dropped** — and under all of those a unit under **Sleep**, at every creep level (`CREEP_SLEEPER_TIER`). Nearest within a tier. | 176; warcraft-gym; Grubby; maintainer (Sleep) | `threatTier`, `attackingCreeps`, `creepScore` |
| **The aggro-drop trick**: a unit ordered to attack ITS OWN SIDE is no threat, and it STAYS no threat after the order is cancelled — only a deliberate attack order back onto an enemy ends it. And a camp in a fight only ever moves UP a rung: it does not re-decide, so the dropped unit is not picked back up. | 176; warcraft-gym; Grubby's video | `SimUnit.aggroDropped`, `issueAttack`, `threatTier`, the re-pick in `tickCreep` |
| **A camp FOCUSING somebody keeps them** (below level 7): an armed target still inside the camp (`creepFightRange` of the creep's POST) is not left for a unit that walks in and starts hitting the camp — only for a summon or a body the camp has SLOWED, or when the target drops off the threat rungs (the trick, a snare, a disarm) or leaves the camp. Asked by all three places a creep can turn: the re-pick, return fire (`provoke`), and the "enemy right here" switch in `tickAttack`. | maintainer, issue #171 | `creepHoldsFocus`, `inCreepCamp` |
| **Level 7+**: summon > hero > **lowest hit points**, among what is in weapon reach; the ladder for the rest. The retarget trick does not work on them. | warcraft-gym; Wowpedia; 176 | `creepScore`, `CREEP_SMART_LEVEL` |
| **Level 6+** take a spell's HERO duration ("Hero magic resistance"). | patch 1.03 | `dur()` in spells.ts |
| A resting camp **ignores a flyer under a plain move**; one that stops overhead, or attack-moves, is fair game. | patch 1.10; Wowpedia | `bestCreepTarget(idle)` |
| A **poisoner** (Envenomed Weapons / Slow Poison / Poison Sting) turns to the nearest unpoisoned body after each victim wears its poison, before the ladder — out of everything in its fight range **and everything fighting its camp wherever it stands** (an attack on any camp-mate, or a camp-mate's target), bounded only by `MaxGuardDistance` from its post. The return fire of a body it has already poisoned does not pull it back. | Wowpedia; 176 ("all your units"); maintainer | `unpoisonedTarget`, `fightsCamp`, tickCreep, `provoke` |
| **An Ancient ON ITS FEET** (uprooted, the transition over) is the rung above "attacking the camp", whether it has struck or not, and takes a camp off a target it is focusing; planted, or still pulling its roots up, it is a building the camp runs past. | Ark's AoW guides, issue #480 | `uprootedAncient`, `CREEP_ANCIENT_TIER`, `creepHoldsFocus`, `creepTargetOver` |
| A creep does not give up a **chase** for something that threatens nobody (a building not hitting the camp, a worker): only for another threat. And a building that cannot walk is "attacking the camp" only when the creep is inside its REACH, not when it is merely aimed at one. | Ark's AoW guides, issue #480 | `worthTheChase`, `attackingCreeps` |
| A creep on a **tower** breaks off under **60 %** of its own health and does not return fire on it while walking home. | Wowpedia | `CREEP_TOWER_FLEE_HP`, tickCreep, `provoke` |
| **Ensnare** goes on non-heroes that ENTER its 500 after the fight began; what was already inside is exempt, and so is anything the camp has already netted once. It is a TARGET spell (`[Aens]`/`[ACen]` carry no `Orderon`), so the creep caster presses it and asks the rule in its target pick (`CasterView.refuses`). A rule about how the camp CHOOSES — a direct order is never refused by it. | 176; the func rows | `SimUnit.ensnareSeen`, `trackEnsnareSeen`, `noteEnsnared`, `creepNetRefused` |
| **Lightning Shield** wants the wearer TOUCHING two others (three within `Area1` 160, edge to edge, and a BUILDING counts — the Ancient of War). **Slam**, **War Stomp** and **Howl of Terror** want three, and so do the waves (Shockwave, Carrion Swarm). | 176; warcraft-gym; Creep Lab | `CAST_RULES` in casting.ts, `CREEP_QUORUM` |
| **Most pressed spells ANSWER A BLOW**: at each blow that lands on the caster or a camp-mate it may cast at whoever landed it, a chance per spell (Purge one in three, Hurl Boulder one in eight, Entangling Roots one in ten). A few also open the fight, at the first enemy to come up: Cyclone nearly always, Purge and Shockwave half the time, Firebolt and Roots never. **A golem's first Hurl Boulder of a fight is the developer's rule, not the lab's**: it comes almost at once, as he knows it from the original (`CREEP_OPENERS`), where the lab's golems seldom opened with it; the ones after it are one blow in eight. A caster nobody's side is hitting throws nothing else. | Creep Lab `--blows` (100 of 114 casts within 0.13 s of a blow by their target, 13 of the rest openers) | `CREEP_ANSWERS`, `SimWorld.creepProvoked`, `CreepCaster.answerProvoked` |
| **All the map's creeps share ONE cast clock**: after any of those casts, no creep anywhere presses another for a second. Two camps fought at once get half as many each. | Creep Lab (1,285 casts: 18 came within 0.75 s of another creep's, where chance would have put about 490) | `CREEP_CAST_LOCK` |
| **The other pressed spells are ROLLED for**, a mean wait each over the seconds they could be cast (an Ensnare 110, a Devour 17, a Divine Shield 2); the chance does not grow with the time one has been ready. An AUTOCAST never waits — except Raise Dead, which is one by its row and is rolled for all the same. | Creep Lab | `CREEP_WAIT`, `CreepView.hesitates`, `CREEP_PRESSED` |
| **A Hurl Boulder does NOT look for the hero**, whatever the guides say: it goes on whoever struck, or on the first enemy to come up when it opens the fight. A Purge never goes on a **ranged** unit unless it is a summon, and a Cripple only on one. | Creep Lab (0 of 234 Purges on a ranged unit, 24 of 24 Cripples) | `creepPurgeRefused`, `CREEP_AIMS_AT_RANGED` |
| **A victim kept out of reach is let go** for an enemy within it, focus or no focus, after 0.3 s. With nobody else in reach the creep goes after him. | Creep Lab | `victimAwayT`, `CREEP_LETS_GO` |
| **Parasite** goes on the nearly dead (35 % and under), **Cyclone** on somebody at 85 % or more, **Charm** at 90 % or more, **Rejuvenation** on a body at 35 % and under. | Creep Lab (95 of 95) | `CREEP_AIMS_AT_LIFE` |
| A creep **structure** casts (the Forgotten One's tentacles), and a **Goblin Sapper** or a Clockwerk Goblin runs at whoever comes inside its acquisition. | Creep Lab | `canAct`, `SimWorld.sapperPrey` |
| **Purge** goes on somebody FIGHTING the camp, a summon first: a Water Elemental moved in without attacking is passed over for "one of your other units". It never lands on a body wearing the camp's own Lightning Shield (it would strip it), and the shield is asked for BEFORE it, whatever the card's order: one arrow, one shield, no Purge. | 176; Ark's AoW guides (Amazonia, the wizard's mana bar; Terenas Stand) | `creepPurgeRefused`, `first` in casting.ts |
| **The Lightning Shield creep trick**: the Renegade Wizard never shields a unit its OWN side stands beside, itself included — the shield would burn them. So it must be "attacked from afar" (melee alone takes "finesse": the attacker is touching the wizard), and the shielded unit is then walked into the camp. A shield's kills belong to whoever OWNS the shield — the wizard's pay no experience or bounty, a player's Shaman's do — **and stay that way after the caster dies**. | 176; maintainer | `touching`/`spares` in casting.ts, `burnsOwn`; `shieldCasters`/`killerUnit` in world.ts |
| **Frost Armor / Inner Fire / Bloodlust** (any friendly autocast that is not a heal) go on the ally IN THE FIGHT — the one under attack first, then one that is swinging — and **never on the caster while there is anybody else**: an Ogre Magi buffs the Ogres and takes its own Bloodlust as the last one standing. A buff already worn is not work, so the second cast finds the second body. | warcraft-gym; maintainer vs. the real client | `autocastTarget`, `fightSides`, `autocastWants` |
| A creep that is **HIDING gets up when its camp is attacked** — the meld is lying in wait, and so is the Hold Position it parked the unit on. | Liquipedia (Hide); maintainer | `unhideCreep`, `tickCreep`, `alertCamp`, `provoke`, `tickAutoMeld` |
| **Ensnare's net is picked per target**: the AIR buff row or the GROUND one (`Bena`/`Beng`, told apart by their `EditorSuffix`), and the Birth/Stand/Death set for the SIZE of the body it landed on. | `[Aens] buffid1`; the models' own clip names | `netFx` in spells.ts, `bodySize`, `AbilityRegistry.domainBuff`, `sizedSeq` |
| **Slow** (the Kobold Geomancer's `ACsw`) goes on the camp's FIGHT before anything nearer: the body the caster is itself swinging at (the one that walked in or opened on the camp), then anybody else in the fight, never one already slowed. The slowed body is then the camp's to hunt until the Slow wears off — the rung above "attacking the camp", and it breaks a held focus. | maintainer, issue #176 | `autocastTarget` (`campFight`), `autocastWants`, `slowedByCreeps`, `CREEP_SLOWED_TIER` |
| A creep's (and a computer's) autocasts are **ARMED, all of them** — the one-at-a-time rule is a player's button. The Geomancer runs Slow AND Abolish Magic; neither is ever pressed as a deliberate cast. Abolish Magic finds work only in a CLOCKED buff: an aura's refresh clock is not one, or a camp facing a Paladin dispels a Devotion Aura that is back half a second later until its mana is gone. A burn no dispel removes is no work either: Rain of Fire's, the breaths' (`survivesDispel`). | Hive 193280 post 20; issue #176 | `SimWorld.armAutocast`, `AiCaster.armAutocasts`, `clockedBuff`, `worthDispelling` |
| A creep **casts only while its camp is in a fight**; Heal is the one autocast it runs at rest. A casting creep counts as fighting. | (the whole reason a camp does not Cyclone passers-by) | `creepInFight`, `creepAggroed`, `tickAutocast`, `CreepView.engaged` |
| A PLAYER's idle unit lets a camp be until the camp is in a fight; a **town the script sets against the creeps** (Neutral Passive, `ALLIANCE_PASSIVE` off) does not wait: its towers and guards open on any creep in reach that is not asleep. | Founders of the North 1.24 as played on the original | `leavesCampBe` |
| …and a creep ON THE MARCH is no camp: on an attack-move or a patrol (only a script gives a neutral hostile either) it is picked up like any enemy, before it lands a blow. | (inference: Kobold Kingdom's waves, which keep the attack-move while they fight) | `leavesCampBe` |
| **Sleep**, **call for help**, leash and return, the placement and shop notifications. | MiscGame/MiscData; creep basics | `tickCreep`, `alertCamp`, `notifyCreepsOf*` — see the code |
| A creep dozes off only once its **camp is quiet**: no camp-mate attacking or casting (at any enemy, not only one it could fight itself), nothing hostile with its attack on the camp, and no member struck for `CREEP_SLEEP_CALM` (3 s). One already ASLEEP is not woken by an attack that is only ORDERED: it sleeps, Zzz and all, until a blow lands on it or its camp. A camp whose fight has ended still sleeps straight away after that. The 3 s is ours (the maintainer's) — no file states a sleep delay. | maintainer | `CREEP_SLEEP_CALM`, `campQuiet`, `SimUnit.struckAt`, tickCreep |
| An **attack-move passes a SLEEPING camp by**: a player's army neither picks a sleeper nor wakes the camp, and an attack ordered on the creep itself does both. A computer's seat is excepted, since both AIs creep with attack-moves. | maintainer (bug report) | `leftSleeping`, `attackMoveTarget`, `tickAttackMove` |
| **What a CAMP is**: creeps whose posts, as the map PLACED them, chain within **26 pathing cells (832)** of each other — `CreepCampPathingCellDistance`, not `CreepCallForHelp`'s 600. On Test Area.w3x the real client pulls a Gnoll camp 826 from a Forest Troll camp into a fight with the trolls (every Gnoll 827–1002 from the troll struck; recorded at night, but the link is a fact about the posts, not the clock). The minimap's camp markers are a different grouping: that same client marks the two camps separately. | `Units\MiscData.txt`; the real 1.30.4 client (developer's recording, 2026-12-18) | `CREEP_CAMP_LINK`, `sameCamp`, `SimUnit.campPostX/Y` |
| **A camp acts as one unit**: every creep in a fight speaks for its camp — an originator for the creeps round its own post, a helper for the creeps round the post that CALLED it (so the call still never hops, issue #55). A creep that loses its target rolls onto the next inside its fight range instead of standing down. | Battle.net creep basics | `campFightAnchor`, `joinCampFight`, `SimUnit.campCallX/Y`, `reacquireOrStop` |
| **A PLAYER's camp calls for help too** (`CallForHelp` 600, beside the creeps' `CreepCallForHelp`): a hit on a player-owned unit OR BUILDING sends that owner's idle, armed non-workers within 600 of it at the attacker, leashed as a fight they picked themselves. This is what an RPG's Player 12 "creeps" are — WarChasers' Gnoll Huts spawn Player 12 Murlocs, and a hero shooting the hut from outside their 400 used to be left alone. Not the victim's allies; not a unit on Hold or already fighting. | MiscGame; Hive 119830 | `callForHelp`, `provoke`; `tools/tests/sim-call-for-help-test.cjs` |
| Past `GuardDistance` only a camp-mate fighting INSIDE its own 600 holds a creep's leash; out there each creep is on MiscGame's own clock. | MiscGame `GuardDistance`/`GuardReturnTime` | the leash in `tickCreep` |
| A map can **turn creep sleep off**: `EnableCreepSleepBJ(false)` is `PLAYER_STATE_NO_CREEP_SLEEP` (25) on Neutral Hostile, then the BJ's own `WakePlayerUnits`. The state only stops a creep DOZING OFF; waking the sleepers is the BJ's job. A `UnitAddSleepPerm` sleeper is exempt. | Blizzard.j; common.j | `SimWorld.setNoCreepSleep`, tickCreep, the state-25 arm in `jassHooks.ts` |
| A creep that can **Hide never sleeps**: at night it melds instead and keeps watch, and anything that enters its aggro range springs the ambush — out of hiding, onto the target, and a shout that wakes the whole camp. | maintainer | `hidesAtNight`, `creepMelded`, `creepAmbush`, tickCreep |
| A creep's meld takes its **Hold** with it however it ends (dawn, its own swing, a shove). | (the stance is the meld's, not the creep's) | `breakInvisibility` |
| The re-pick never throws away a **swing in flight**, and never takes a poisoner back onto a body already wearing its poison. | tickAttack's own rule; Wowpedia (poisoners) | the re-pick in `tickCreep` |

## Why a camp came apart in the middle of a fight

Two reports — "one creep fights and the rest of its camp stands there", and "the Murloc
Nightcrawler freezes while its camp fights" — were four bugs, each reproduced headless first
(`tools/tests/sim-creep-behaviour-test.cjs`, `tools/tests/sim-creep-spells-test.cjs` pin them):

1. **Only the originator anchored the camp.** `campFightTarget` skipped every helper to stop the
   call hopping camp to camp. But when one creep pulls a camp, EVERY other creep in the fight is
   a helper, so once the originator stopped fighting (killed, its target down, leashed) the fight
   was invisible to the camp: a creep that had missed the shout never joined, one that finished
   its target walked home, and a Nightcrawler between blows re-melded (`tickAutoMeld` asks
   `creepInFight`). A helper now anchors too — measured against the post of the call it answered,
   which is exactly the set that call could reach, so nothing hops.
2. **A creep that killed its target stood down** and asked `tickAcquire` its Camp 200, with the
   rest of the enemy 300 off. It now rolls onto the next target over `creepFightRange`, the rule
   the table's second row already states for a creep in a fight.
3. **A meld's Hold outlived the meld.** Only `unhideCreep` took the Hold back off; a meld that ended
   at DAWN left the Nightcrawler on Hold for the rest of the game, and nothing a creep does lifts
   a Hold — the shout rouses the idle, `tickAcquire` never runs for Hold, return fire answers only
   from idle or attack.
4. **The poison spread and the re-pick undid each other.** The spread moves a poisoner off a
   poisoned body; the re-pick moved it back whenever that body was on a higher rung (a summon is
   the top one). Fifteen turns in twelve seconds, eight blows, the Footman never poisoned.

A later report, "creeps go back to sleep in the middle of a fight at night", was the sleep test
being `campFightTarget` alone, which only sees a camp-mate on an enemy the sleeper could itself
fight: a ground-only camp shot by a Gryphon Rider was woken by every blow and asleep again the
next tick. `campQuiet` is the test now (the table's sleep row).

And a later one still, "sleeping creeps wake up when targeted, before being hit": `campQuiet` was
asked of the sleepers too, so a right-click from across the map had the camp on its feet, and the
Zzz gone, long before the army arrived. An enemy's order now only keeps a creep from DOZING OFF.

With helpers anchoring, the leash needed one narrowing: two creeps both dragged past 600 held each
other's clocks at zero and chased a kiting hero to the 1000 together.

## The three wiring bugs that made "creeps are missing their abilities"

None of the effects were missing — every creep ability is an alias of an implemented code
(`ACbb`/`ACbl` → `Ablo`, `ACen` → `Aens`, `ACvs` → `Aven`) except Hurl Boulder and Slam, which
have codes of their own (`ACtb`/`ACtc`, now handled). What was wrong:

1. **Map-placed creeps were seeded with no card at all.** `trySeed` built weapons and stats and
   passed no `abilities`; every other route into the sim builds them. So nothing on any melee
   map's creeps existed to cast — and no golem was spell-immune, since `recomputeStats` reads
   `Amim`/`Arsk` off the card.
2. **The `auto` column names the BASE CODE on a creep** (`nomg auto=Ablo`, `abilList=ACbb`) and
   the slot id on a player unit (`hmpr auto=Ahea`). Read as a slot id it armed no creep autocast
   (`autoArmed` in data/units.ts).
3. **The creep copies keep the racial `Requires`** (`[ACen] Requires=Roen`), and a neutral
   player researches nothing. What frees them is their own `AbilityData.slk` `checkDep`, the World
   Editor's "Check Dependencies": 0 on the copies, 1 on the racial rows (`[Aens]`), and only a row
   with 1 is asked (`AbilityDef.checkDep`, `SimWorld.techMeets`). It goes with the ROW and not with
   the owner. A hired or a charmed Trapper keeps its Ensnare, and a neutral RACIAL unit needs the
   research as a player's does (measured: tools/creep-lab/README.md). A script gives it with
   `SetPlayerTechResearched(Player(PLAYER_NEUTRAL_AGGRESSIVE), …)`, filed under the neutral's own
   slot (`SimWorld.unitMeets`). The stock neutral units with such a row are the naga (`nnsw`, `nmyr`,
   `nwgs` …) and a few campaign units, none in a camp of a TFT melee map. Reign of Chaos's
   tables give two creeps one, the naga's Frost Armor (`ACfu`) on the Ice Troll High Priest and the
   Rogue Wizard, and that client has no such ability at all (docs/editions.md, `rowInEdition`).

And nothing pressed a creep's NON-autocast buttons: the melee AI casts for its seats and Neutral
Hostile has none. `src/ai/creeps.ts` is that caster — the same `AiCaster` and the same thread-
sourced rules, gated on the camp being in a fight, leaving through `issueCast` on the authority.

## The creep abilities themselves

[Wowpedia's "Warcraft III creep abilities"](https://wowpedia.fandom.com/wiki/Warcraft_III_creep_abilities)
is the archive of the sixty-odd abilities a creep can carry, with the numbers on each. Fetch it
through the wiki's own API (`api.php?action=parse&prop=text`) — the rendered page is behind
Cloudflare, and the wikitext is nothing but template transclusions.

Every ability on it is now implemented. Most were already there as ALIASES (a creep row whose
`code` is a racial ability's: `ACbb`/`ACbl` → `Ablo`, `ACen` → `Aens`, `ACvs` → `Aven`). The
ones that were not fell into two groups, and both are worth recognising again:

**A creep row with a code of its OWN, twinning something we had.** Invisible from the call site,
because the effect exists and the id simply never reaches it.

| Creep row | Twin | What was missing |
|---|---|---|
| `ACtb` Hurl Boulder | `AHtb` Storm Bolt | The golems threw nothing. Same shape: `Ctb1` 100 damage, `Dur1` 2 s stun, `Rng1` 800, `Cool1` 8, `BPSE`. |
| `ACtc` Slam (`ACt2` on the Thunder Lizard) | `AHtc` Thunder Clap | 70 damage, 0.25/0.25 slow, `Area1` 250, `Dur1` 4 s, `BCtc`. |
| `ACdv` Devour | `Adev` Kodo Devour | The dragons, the Dragon Turtle and the Salamander Lord swallowed nobody. It reaches 100 and they spit from 500, so the creep WALKS UP to its victim (`CREEP_WALKS_UP`, src/ai/creeps.ts), about once in 17 s of fighting, the Kodo Beast once in 8 (Creep Lab). |
| `ACad` Animate Dead | `AUan` Death Knight's | The Death Revenant and the Satyr Hellcaller raised nobody. 250 mana, 120 s, and the raised can be killed (`Hre2` 0). Pressed the moment there are SIX bodies in reach, all it can raise (`DataA1`), and never over four or five (Creep Lab, eight fights of eight). |
| `ACrn` Reincarnation | `AOre` Tauren Chieftain's | The Centaur Khan, Ancient Sasquatch and Ancient Wendigo never got up — and `tryReincarnate` also required a HERO, which no `ACrn` carrier is. |
| `ANin` Inferno | `AUin` Dreadlord's | The creep/Pit Lord row summoned nothing. |

**Abilities with no implementation at all**, each now reading its own named columns
(`Units\AbilityMetaData.slk` field groups through `UI\WorldEditStrings.txt` — never inferred):

- **Frenzy** `Afzy` (quillbeasts). Bloodlust's own field group: `Blo1..Blo3` is declared
  `useSpecific = "Ablo,ACbl,Afzy"`, so DataA 0.4 attack speed and DataB 0.25 movement are
  Bloodlust's columns. It is a SELF-target autocast (`targs1` "air,ground,self", no `friend`),
  a shape `tickAutocast` did not have: the friendly search looked for somebody else and found
  nobody. It fires with the buff not already up and a fight on — the fight half is ours.
- **Hardened Skin** `Assk` (Mountain Giant; `Ansk` on the Dragon Turtle, same code).
  `Ssk1..Ssk5` = chance 100 %, **Minimum Damage 3**, **Ignored Damage 12**, include ranged 1,
  include melee 1. It lives in `applyDamage` and nowhere else, which is what confines it to
  ATTACKS — a spell reaches `landDamage` directly.
  **The cut comes FIRST**, off the blow as dealt and before the damage table and the armour value
  scale it — MEASURED, not inferred: Xander Dorn's "Warcraft III - the Math of Hardened Skin"
  (YouTube `kcj8b-Xpwoc`) hits a 1600-hp Giant (Medium class, 4 armour in that test) for 100
  Piercing and it reads 1546.774, i.e. 53.226 = (100 − 12) × 0.75 × 0.80645 — not 48.484 (cut
  last), nor 51.484 / 50.807 (cut between the two multipliers). So `Minimum Damage` floors the
  CUT, and the table may still scale that 3 up or down: a Footman's blow lands ~3.6 on the
  Giant. A blow already under 3 is never raised to it. (We used to cut LAST, on the reading
  that the tooltip's "cannot be reduced below 3" was a promise about the final number.) Its order
  against Defend / the Arcanite Shield / Elune's Grace is unmeasured; none is ever on a carrier.
- **Permanent Immolation** `ANpi` (the Infernal; `Apig` is the same code). Immolation with the
  toggle taken off — `Cost1` and DataB "Mana Drained per Second" are 0 — so it is the existing
  machinery ALIGHT FROM BIRTH (lit in `recomputeStats`) rather than a second copy. The one
  guard it needs: the buffer-mana test would read "mana ≤ 0" and douse a unit that has no mana
  pool at all.

**Two column reads that were wrong or missing**, both found by asking the metadata rather than
the behaviour:

- **Devour's digest rate is not on the Devour button.** `Dev1` is **"Max Creep Level"** for
  `useSpecific = "Adev,ACdv"` — DataA on both — and the damage lives on the HOLD that carries
  the prey, `Advc` "Cargo Hold (Devour)", whose `Dev2` is "Damage per Second" (DataB). Both read
  5, so reading DataA gave the right number off the wrong column; the creep's own Ubertip cites
  `<Advc,DataB1>` and settles it. (The Kodo's says `DataC1`, which is `Dev3` "Maximum Creep
  Level" — Blizzard's typo, invisible because both are 5.)
- **The Max Creep Level was never enforced**, so a Kodo Beast could swallow a level 10 Dragon.
  It is a `creepLevel` rule in `TARGET_RULES` (src/sim/targetRules.ts), which names the column because
  Transmute keeps its cap in DataC and Devour in DataA. The refusal is the game's own
  `Creeptoopowerful` line. (A dragon is refused for magic immunity before the level is asked.)
- **A meal is OFF THE FIELD, and four things follow from that** (the developer's report against
  the real client, same for `Adev` and `ACdv`). One meal at a time: while one is digesting the
  Devour button leaves the card altogether and every cast door refuses it (`SimWorld.bellyFull`).
  The meal itself does NOTHING: the per-tick loop skips it, `castLocked` refuses every order to it
  (a script's and a computer's as well as a player's), and it is no aura's source — left to its
  `idle`, it auto-acquired the Kodo it was standing inside and kept hitting it from the belly.
  Nothing may keep swinging at it: `canSee` refuses an off-field unit to every automatic pick and
  `tickAttack`/`tickSwing` drop one already held — the Devour cast hands the Kodo straight back
  to the attack it was making on its meal, and the meal now rides INSIDE the Kodo, so it was the
  nearest "enemy" there was. It rides along (`tickDevour` moves it to the eater) because its
  OWNER keeps its sight from the belly; a missile already in the air at it still lands on the
  spot it was eaten at (`boardedFrom`). And the eater's console shows it as a one-seat cargo
  panel — icon, falling health bar, a red wash, and its own name + Ubertip on hover — which is
  why the snapshot sends a meal to the EATER's side as well as its owner's (`visibilityFor`),
  and a client derives `devouring` from the prey's `devouredBy`. A slain eater spits it out
  where it fell (`freePrey`).

## Three abilities that were half there

- **Inferno** (`AUin`, and `ANin` under the creep code) never applied its STUN, which is most
  of what the ultimate is for: `Dur1`/`HeroDur1` 4/2 with `BuffID1 = BNin` are the stun, and
  the handler read them as nothing at all. It also landed everything at the press, where
  `Uin3` **"Impact Delay"** = 1 s says the meteor is in the air first — so the damage arrived
  a second before the picture of it. `SimWorld.startInferno` now plays `Effectart`
  (`InfernalBirth.mdl`, once) at the press and lands the damage, the stun and the demon
  together a second later. The Infernal that stands up is the Permanent Immolation carrier
  above, so the two arrived in the same pass.
- **Reincarnation** revived INSTANTLY, which left `Ore1` "Reincarnation Delay" (5 s on the
  hero row, 7 on the creep's and the Ankh's) unspent and the effect with nothing to mark. The
  unit is now DOWN for that window — `vanished`, the state a Blademaster spends mid-Mirror-
  Image and a hero spends inside a Soul Gem, so it is off the field, untargetable and
  unorderable — and `ReincarnationTarget.mdl` stands over the spot: Birth, then Stand held for
  the window, then its DEATH clip as the unit rises. That lifecycle is the new `"hold"`
  `EffectAnim` (world.ts) and its handling in `spawnEffect`/`updateEffects`. The Ankh of
  Reincarnation goes through the same door with its own three columns (`AIrc` DataA delay 7,
  DataB restored life 500, DataC restored mana −1 = keep). On screen the body plays its own Death
  clip and lies in that pose for the whole delay (issue #179, the `REINCARNATION_BODY` marker)
  while the sim keeps it `vanished`.
  **The trap:** an invulnerability buff plus a stun is NOT the way to hold a unit down — an
  invulnerability RISING strips status effects (Divine Shield's own rule), so the stun comes
  off in the same breath it goes on.
- **Hide** (`Ashm`) was a button nobody pressed. It takes itself now: a unit that can meld and
  is simply STANDING THERE — `idle` or `hold`, not moving, not swinging, not casting — melds
  by itself at night, which is how the ability is actually met (nobody clicks Hide on every
  Archer every night). The FADE is the row's own `Shm1` **"Fade Duration" = 1.5 s**, which
  Liquipedia's Hide page prints and which was already the buff's `delay`. The Cloak of Shadows
  (`[clsd] abilList = Ashm`) is the same row carried, and on 1.30.4 it is night-only too — its
  own Ubertip says "invisibility at night", and the daytime version is a 1.31 change.

  **…and it GETS UP when the camp is attacked.** A meld breaks on what the melded unit DOES —
  it moves, it swings, it casts — and a creep lying in wait does none of those, so nothing
  that happened to somebody ELSE could reach it: the camp died around an invisible Murloc
  Nightcrawler. `SimWorld.unhideCreep` is the break, called from the two places a camp learns
  it is in a fight (`alertCamp`'s shout and `tickCreep`'s standing check) and from `provoke`
  for the ambusher somebody has found and hit — before `provoke` reads `passive`, since a
  cloaked unit never returns fire. It takes the HOLD back off with the meld (melding is what
  parked the unit there), or the camp's own cohesion and `tickAcquire` cannot move it; and
  `tickAutoMeld` refuses to re-meld a creep whose camp is fighting, or it would vanish again
  on the next tick it stood still. Creeps only: a night elf player's melded Archer is not
  roused by her neighbours being shot at.

## The aggro-drop trick, and why it kept wearing off

"You do this by issuing an attack with the attacked unit onto one of your other units. Your
initial unit will no longer be viewed as a threat and the creeps will therefore change their
target" (warcraft3.info 176; warcraft-gym and Grubby's video say the same). The order is then
CANCELLED a fraction of a second later — a Stop, a step, or a Hold — so the blow never lands
on your own Peasant.

Two things were wrong, and each on its own put the camp straight back on the unit the player
had just saved:

- **The drop was read off the LIVE order** (`attackingCreeps`), so it lasted exactly as long
  as the player held the order down. The cancel is not an afterthought in this trick, it is
  step two of it. `SimUnit.aggroDropped` remembers it instead, and only a DELIBERATE attack
  order back onto an enemy clears it — never a swing the unit takes by itself, because the
  cancel the guides recommend is often a HOLD, and a holding unit goes on striking whatever
  walks into its range. (The engine's own reading agrees from the other side: what puts a unit
  on the "attacking us" rung is having an attack ORDER on a creep, and a holding unit has no
  attack order at all.)
  An attack-move clears it too, and it belongs to ONE fight: a camp at rest that looks up at the
  unit has forgotten it (ours: no source says how long the original remembers). Kept for good, one
  trick made a hero nobody's target at every camp after it.
- **The half-second re-pick was a re-decision rather than an upgrade.** It compared the full
  `creepScore`, which carries the within-tier tie-break `- gap` — right for choosing a target
  out of a crowd, wrong for re-opening a fight already joined, because the unit a camp is
  chewing on is nearly always the closest thing to it. So any equal-rung neighbour that
  drifted a few units nearer took the camp off its target, twice a second, and the tricked
  unit — back on the ordinary armed rung the moment the drop lapsed — was the nearest of them.
  Below level 7 the re-pick now needs a strictly HIGHER rung: an ally that starts hitting the
  camp, a summon walked in front of it, or the current target dropping a rung. A level 7+
  creep keeps the full comparison, which is why the trick "does not always work" on those.

## Why a hurt unit walking back in took the camp off the tank (issue #171)

"Once creeps are focusing (attacking) someone, they don't change their target, except if the
target goes out of range of the camp chase range or some trick is performed" (maintainer,
against the real client). The rung rule above still let the camp go, through three doors:

- **The re-pick took rung 4 over rung 3.** The tank reads as "attacking us" only while it holds
  an attack order on a creep, so the moment it was microed — a step back, a Hold — it was merely
  "armed", and the hurt unit that had just right-clicked a creep outranked it. The attacking
  rung is how a camp CHOOSES; once it has chosen, `creepHoldsFocus` says the focus holds while
  the target is armed, in sight, reachable and still IN THE CAMP, and only a summon takes the
  camp off it. Measured from the creep's POST rather than from the creep: measured from the
  creep, the hurt unit pulled back out of the fight would be chased to the leash.
- **Return fire.** `provoke` turned a creep that was not in its strike band onto whoever hit it
  (issue #24's rule, for units stalled on a target they cannot reach) — and a creep walking
  after a tank that has stepped back is exactly that. A creep holding its focus is not stalled.
- **The "enemy right here" switch in `tickAttack`**, for the same walk, and a melee bug under it:
  `gap < deadZone(w)` with a dead zone of 0 is true whenever two bodies are SHOVED INTO each
  other (the gap goes negative), so a creep the tank stepped into dropped the tank outright and
  re-acquired whoever was beside it. Only a weapon that has a minimum range has a dead zone now.

So the aggro-drop test's last step changed with it: ordered back in, the tricked Footman is a
threat again, but the camp is on the Footman it moved onto and stays there.

## Creeping with an Ancient of War (issue #480)

The night elf opening: an Ancient of War beside a camp, an Archer to pull, a Wisp to make three for
Lightning Shield. It only works because of how a camp picks, so it is a good test of the ladder.
What the footage shows, and what we did instead:

* **A planted Ancient is run past.** The Archer shoots and runs home; the camp follows her, melee
  alongside the Ancient and the ranged creeps into its reach. "The reason why they moved up… is
  because that AOW is not lifted. If that AOW is lifted and had an attack that I could control, it
  basically meant that the trappers would focus the AOW" (Last Refuge 0:47). Ours stopped for it
  twice over: a planted Ancient looks 500 and reaches 128, so being AIMED at the camp counted as
  attacking it; and a camp whose Archer had left it took any building in reach instead.
* **It turns on the Ancient as the uproot ENDS**, not as it starts: within half a second of the
  2.5 s running out in Concealed Hill, Last Refuge and the Ancient of War episode, before the
  Ancient has struck anybody. That is why the guides press Uproot "right as that attack goes off".
  An Ancient between its two stances does not strike either (`changingRoots`): ours kept the target
  it had been aimed at while planted and bashed the Ogre on its way past, which stopped the camp.
* **One uprooted beforehand and standing idle** is gone for at the first arrow, and the Archer beside
  it is left alone (Terenas Stand, Amazonia, KaPPmaWIpgs). Ours chased the Archer, since an idle
  Ancient was only a building.
* **It keeps them.** The Archers shoot past it for the whole fight, and hurt creeps die on it: the
  60 % retreat is from towers, not from this.
* One exception on film (Echo Isles' mercenary camp): two creeps followed the Archer past an
  Ancient already fighting. That camp has a Geomancer, and a body it has SLOWED is a rung higher
  here (issue #176). The Slow itself cannot be made out in the video, so take that as our reading.
* **A planted Ancient that is training does not attack**: "they might start building a wisp so that
  the tree of life can't attack anymore" (Ncnkl6u4e7U 5:01), to leave the last hit to the hero,
  since a building's kill pays no experience (`busyAncient`; `awardKillXp` had the other half).

**Gold mines are the harder camps**, because of the range and not the ladder. Read off the 130
stock Frozen Throne maps: of the creeps within 700 of a mine 97 % are placed Normal (they stir at
their weapon's 500 and answer a foundation laid within 600), and of all the others 94 % are Camp
(200, and deaf to construction). So an Ancient is founded beside an ordinary camp in peace and
walked up to within 200 of it, and neither works on a mine.

## The net: one spell, four models, three sizes

Ensnare is the one spell whose art is chosen per TARGET, twice over, and both halves are in
the data rather than in the handler:

- **Which model.** `[Aens] buffid1 = Bena,Beng` — an AIR row wearing
  `ensnare_AirTarget.mdx` on the target's `chest,mount`, and a GROUND row wearing
  `ensnareTarget.mdx` at its origin. The only thing in the data that says which is which is
  the strings file's `EditorSuffix`: " (Air)" and " (Ground)" (`AbilityRegistry.domainBuff`
  reads it). **The air row is listed FIRST**, so the ordinary "buffs[0]" reading every other
  ability wants — `buffIdOf` still does it — dressed every ensnared Footman in the flyer's
  net. Web is the same shape (`Bwea,Bweb` → `Web_AirTarget.mdx` / `WebTarget.mdx`) and takes
  the GROUND row: Web lands on a flyer and leaves it on the ground, which is where it spends
  the buff.
- **Which clips.** Both models ship Birth/Stand/Death three times over — plain, `Medium` and
  `Large` — because a net over a Peasant and one over a Kodo Beast are one model at three
  sizes. (`ensnare_AirTarget.mdx` writes "Death medium" in lower case; matching is
  case-insensitive.) The plain set IS the small one. Which set a cast wants is `SimWorld.
  bodySize` and rides on the buff as `BuffFx.anim`; the renderer spends it in `sizedSeq`, and
  a model with only one set falls back to it. The size CLASS is in the data: UnitFunc
  `Attachmentanimprops` ("Art - Required Animation Names - Attachments") names the qualifier
  every attached effect plays with — nothing (the small set) on the Peasant, the Footman and
  the Grunt, `medium` on the Tauren, the Knight, the Gargoyle and the Gryphon Rider, `large`
  on the Kodo Beast and the Frost Wyrm. It used to be guessed off collision size and model
  scale, which put every Footman in the MEDIUM net — authored for a Knight's height, so it
  hung round the waist instead of at the feet.
- **The body under the net keeps living.** An ensnared unit keeps its move order with speed 0;
  the renderer must not read that as walking (it froze mid-stride at walk rate 0, and the net —
  parented to its attachment node, so updated on the host's dt × timeScale — froze with it).
  And a pinned unit FIGHTS: it acquires only inside its strike reach and never chases
  (`SimWorld.pinned`, `tickAcquire`, `engage`), so a netted Grunt swings at what is beside it.

The MISSILE needed nothing: `[Aens] Missileart = EnsnareMissile.mdl` at `Missilespeed` 1500,
so `resolveCast` throws it like any other unit-target spell with a missile, and the renderer
already flies a missile on its `Stand` clip (`missileSequence`).

**When a creep presses these** is `src/ai/creeps.ts` plus the sourced rules in `CAST_RULES`.
Hurl Boulder's there is `heroMana`, which is a COMPUTER PLAYER's golem now: a creep's throws at
whoever struck (`CREEP_ANSWERS`, measured). The guides it came from: "The Golem will prioritize to target hero units that are
attacking it" (warcraft3.info 176) plus "often prioritizing Heroes or casting units" (the
Wowpedia summary) — and that second rung is deliberately NOT given to Storm Bolt, whose own
source says heroes and nothing else.

## A creep the script makes is a camp too

The camp list (`CreepCamps`, `src/game/minimapView.ts`) is what the minimap's circles AND the
melee AI's `GetCreepCamp` are read from. It was clustered once, on the first ask, and re-made
only for a creep the MAP places — so a map whose neutrals are all `CreateUnit` calls had no
camps for the whole match: DotA spawns its jungle thirty seconds in and again every minute a
camp stands empty, and its minimap showed no circle anywhere. `RtsController.createScriptUnit`
now says `arrived()`, and the list is only ever ADDED to (a camp's index is its name — the
per-viewpoint "watched it fall" memory is keyed on it): a newcomer within `CAMP_LINK` of a camp
with somebody alive joins it, the rest cluster into new camps, and a new camp on the ground of a
dead one SUPERSEDES it, which is what a respawn is. Whether a player is SHOWN the circles is
still the lobby's Visibility (issue #71): they are map-public knowledge and need the map handed
over, which Default does on any map whose w3i says so — DotA's does.

## A creep STRUCTURE is a unit too (issue #463)

`trySeed` adopted a placed Neutral Hostile unit only if it could WALK; anything stationary was
left to the viewer as scenery. That was every creep-slot building on every map — a model with no
sim unit behind it: nothing could select it, aim at it or hurt it, and the script's own
`CreateUnit` row for it (inside `CreateAllUnits`, which binds to the placed unit rather than
spawning one) came back bound to nothing (`simId` -1), so every trigger registered on it was dead.
Human03, "Ravages of the Plague", is WON by the death of the Grain Warehouse (`ngwr`, owned by
`PLAYER_NEUTRAL_AGGRESSIVE` — `TriggerRegisterUnitEvent(gg_trg_Ending01, gg_unit_ngwr_0074,
EVENT_UNIT_DEATH)`), so the chapter could not be finished; its Infected Granary's
`SetUnitInvulnerable` calls were falling on nothing too.

Such a placement is now `seedHostileStatic`: built as a placed player building is (reserved id,
the viewer's widget as its body, the loader's footprint as its collision) and made a creep by
`makeCreep`, the same helper `createScriptUnit` uses for `CreateUnit(Player(
PLAYER_NEUTRAL_AGGRESSIVE), …)` — one unit whichever door the map used. It is NOT a camp:
`CreepCamps` counts creatures only, or a lone level-0 building would be a circle on the minimap
and a `GetCreepCamp(0, …)` target. Near a used melee start location it is cleared with the rest,
as blizzard.j's `MeleeClearExcessUnit` removes "any Neutral Hostile units", structures included.

## Open, and worth measuring against the real client

- **Research given to a neutral player unlocks its abilities and nothing else yet**: a stat upgrade
  (`SetPlayerTechResearched(Player(12), 'Rhme', 3)`) does not reach the neutral units' damage or armour
  (`sumUpgradeBonuses` asks owner -1). Not measured on the original.
- What the [Creep Lab](../tools/creep-lab/README.md) saw and we do not do: the Barbed Arachnathid burrows
  when hurt and comes up healed; the first swing of a fight comes about a second later than ours; and at
  NIGHT a Footman who walks up to a sleeping camp and stops is fought soon after, where our rule is
  that proximity wakes nobody. In a neutral RACIAL unit's hands the original also uses Spirit Link,
  Corporeal Form, Phase Shift, Possession and the Beetles' Burrow. Its
  phases for a computer player and for hero abilities (8 to 11) have not been read.
- Whether the "Camp" flag does anything beyond the 200 (deafness to construction is an
  inference), and the creep Shockwave's quorum (the hiveworkshop thread says 2, warcraft-gym
  says 3 for the Ogre Lord; the thread's 2 is kept).

## A creep that is taken is a creep no longer

Charm, the Scepter of Mastery, Control Magic and Possession all hand a unit over through ONE door,
`SimWorld.takeUnit`, and an ability that takes a unit must come through it too. It drops every order
the unit had, queued ones and a cast under way included (the developer's rule), and `takeSide`, which
the script's `SetUnitOwner` shares, ends the creep in it: no post to walk home to, no sleep, no camp.
Its LOOT falls there and then, once: the map's own `Unit000NN_DropItems` trigger is registered on
EVENT_UNIT_CHANGE_OWNER beside EVENT_UNIT_DEATH and destroys itself when it runs, so `takeUnit` raises
that event (`captureOwnerChanges`; `tools/tests/jass-change-owner-test.cjs`), and `takeSide` rolls the
.doo's table for a creep no script claims.
`changeUnitOwner` alone changes the colours and nothing else. Charm used it bare once, and a charmed
Troll let go of every target it was ordered onto while it still obeyed a move. The other way round, a
unit a creep charms (`ACch`) goes on guard where it stands. `tools/tests/sim-taken-units-test.cjs`.

## Traps

- `creepInFight` walks the camp (`campFightTarget`); ask it on an edge or for the few creeps that
  need it (the trapper's snapshot), not per unit per tick.
- A creep's death ends the fight for its camp-mates; `ensnareSeen` resets and is re-taken when the
  next fight begins, with whoever is inside 500 THEN exempt. A test that lets the puller die reads
  as "Ensnare never fires".
- `t.building` is the BuildingState object, not a flag: a headless test that spawns a tower with
  `null` there has spawned a unit that happens to look like a tower.
- Reddit and YouTube are unreachable from the dev box (HTML shell / no data blocks); the video
  guides listed in the task (carsonnn's three-part creeping guide, Grubby's) overlap article 176
  by its own account. Liquipedia is behind Cloudflare for a plain fetch but answers its API with
  `curl --compressed` (it refuses an uncompressed API request outright).
- A headless check of a damage-over-time field wants the caster DISARMED and the victims on
  HOLD: an Infernal that is also punching makes its own burn unreadable (10 a second read as
  45), and an idle ally rallies to the fight (`acquireOrAssist`) and walks into the circle it was
  placed outside.
