# Computer+ on Test of Balance

`src/ai/plus/test-of-balance/` — Computer+ as a HERO on "Test of Balance", a community hero survival for up
to four players: one arena, a **Sacred Pillar** in the middle, a wave of monsters a day walking in
at it from every side, and between two days a reward dialog and a shop. The map seats no AI in a
hero seat (its own computer is the monsters), so in the real game a computer seat there is an
empty chair beside the pillar.

Studied on `Test of Balance v1.24-4p.w3x` and `…v1.30-4p.w3x`, and played on `…v1.29-4p.w3x` (the
same script but for numbers; there `udg_SpellFactor` is 1, so the bosses' spells do damage, which in
v1.24 they never did). The brief asks for every version,
past and future, so the design rule of the whole module is: **read words, not ids**.

## Seating

- `isBalanceScript` (map.ts) asks the script's GLOBALS for five triggers both copies declare —
  `endpick`, `afterpick`, `Reward_Round`, `Reward_Chosen`, `wavesStart` — never the file name. All
  five are scalars on purpose: an ARRAY global (`udg_reward_dialog_Copy`) lives in
  `Runtime.globalArrays` and `globals.has` does not see it, which is how the first cut seated nobody.
- `startBalanceAI` (rts.ts) seats every lobby computer in a hero seat (`isHeroSeat`: below the
  twelve classic seats — the monsters are Player(20) and up).
- The seat is presented to the SCRIPT as `MAP_CONTROL_USER` (`runMapScript`'s `onBoot`), as on
  Extreme Candy War and Azeroth Grand Prix: the end of the draft, the timer that hands out a hero,
  the reward dialog and the day's difficulty all ask the controller. Nothing is granted by the
  engine — the picker, the hero, the roast and the vial come from the map's own init.
- **Every difficulty plays the same** (the developer's rule, 2026-11-29): the lobby's rung is
  ignored and every seat runs the caster and the belt at the Insane profile (`PLAY_AS`).

## What it does

| | |
|---|---|
| **Pick** (`pickPass`) | Hires a hero off the pillar's shelf with an ordinary `train` command — the seat's `h000` dummy at the pillar is the patron. AFTER the people: it waits until every person on the party has a hero, `PICK_PATIENCE` (14 s) at most, because the script's own 30 s timer hands a hero to every seat still without one. With no person in the match there is nobody to wait for and it picks at once. One computer at a time, each taking a primary attribute the party is short of. |
| **Build** (`chooseBuild`) | `bruiser` / `striker` / `caster` / `summoner`, rolled off the hero's primary attribute and stepping aside from a build another computer already took — four computers are four different heroes. |
| **Dialogs** (`dialogPass`, rewards.ts) | Whatever dialog the script shows the seat — "Choose Starting Spell", "Choose a reward", v1.30's "Vote for Difficulty" — is read for a moment and answered by the WORDS on its buttons. |
| **Fight** (`fightPass`) | What is hitting the pillar, then what is hitting a hero, then what is hurt, then what is near. Monsters still walking in are left to arrive; after 22 s of a day with nothing in sight it walks a ring to find the straggler. |
| **Hold at the pillar** (`holdPass`, front.ts `fromSeveralSides`) | When the monsters in sight do not fit in a third of the circle round the pillar, nobody walks out to meet them: only what has come within 850 of it (`HOLD_RING`) is fought, or within 1250 when it is hitting the pillar or this hero, by the hero and its minions alike. There the pillar's heal (800) reaches the party and the side nobody was looking at does not get the pillar to itself (the developer, 2026-12-14). A wave from one side is still met on its way in. Given up for 20 s when nothing has come within reach for 9 s. Over four seeds, rule on against off: heroes past 850 from the pillar 12 % of the time against 22 %; every game still lost, on days 9, 8, 11, 8 against 8, 9, 7, 9. |
| **Survive** (`survivePass`, front.ts `stanceOf`) | It is the AGGRO that decides, not the life alone (the developer, 2026-12-14). Hurt below 35 % WITH something on it, the hero backs off (`flee`, below) until 60 %; once every monster has been on somebody else — another player, a summon, an illusion, the pillar — for `CALM` (1.2 s) it goes back in from 25 %, and one that was never chased does not leave at all. Under 10 % it RUNS whoever they are hitting. The LAST hero standing backs off at 50 % and returns at 75 % — the map ends with it. A ranged hero steps off a melee monster and shoots in turns; a melee one does so only below 70 % with a minion beside the monster to leave it with. |
| **A mage keeps back** (front.ts `standsBack`, `mageWalks`) | A `caster` or `summoner` that is not the hero with the most life in the party (the developer, 2026-12-24) leaves at 55 %, comes back at 75 %, never opens a fight a sturdier hero could (`behindThem`, 5 s at most), and kites on its weapon's own clock: it walks while the shot is not ready, shoots when it is and there is room, and finishes a swing it has begun. Caught by something it cannot shake, it shoots anyway after a second. |
| **Running** (steer.ts `flee`) | One flight and not a fresh guess every quarter second (the developer, 2026-12-24: "runs back and forth … can get stuck"). It keeps a goal until it is there, pays for turning round, asks whether the whole WAY is open, drops a bearing it made no ground in, and after three of those it is cornered and fights. |
| **Casting on the way** | The caster runs in flight too. A cast winding up is never walked out of; nothing is thrown that would have to be walked back to (the seat's one order door refuses it), and no channel is begun by a hero leaving for its life. |
| **Who a spell is for** (spells.ts) | Never one under 10 % of its life (a boss whose tenth is more than the spell takes excepted), never one with under 40 % of the strongest one's life — unless it is a spellcaster with more than 30 % of its mana, which is worth almost twice its size. |
| **Dispel Magic** (rewards.ts `DISPEL`, casting.ts `freeFriend`) | Every build wants ONE. It goes on the monsters' summons, and on a friend held in Entangling Roots, a net or a web, ahead of every other spell. |
| **Items it presses** (`activePass`, items.ts `activeOf`) | What the shared belt has no card for — the belt's guess is for a fight with another PLAYER, and here there is none, so the Vampiric Potion, the staff, the gauntlets and the totems stayed in the bag. The words after "On Use" say what a press does and `pressNow` when: an attack bonus as it swings, a spell bonus with mana to use it, a thrown one at the strongest in reach, armour when two are on it, a life-for-damage one only in health, a teleport into them never by a mage. |
| **The Searing Blade's fire aura** (`auraWay`, `auraPass`, aura.ts) | Every third blow of a hero with the Searing Blade makes a fire aura 200–500 from it that burns for 3 s; the hero that walks within 100 of it hits for 10 × Agility with its next blow (15 × in 1.57). The hero goes and gets it (the developer, 2026-12-31) when it can be there before it burns out and the way is CLEAR: straight, or round one side of a body, never over a cliff, through a trap or under a spell about to land, nor past the wall. Asked again every pass, so a way that closes is given up. It comes after staying alive and ahead of the fight: a hero that is backing off lets it burn, a blow or cast already begun is finished, no new cast is begun on the way, and a mage does not step within a melee monster's reach for one. The aura is read off `udg_searingBlade_auraUnit[player + 1]`, the same in v1.24, v1.29 and 1.57. Live, every computer given the blade: 91 of 117 taken on v1.29 (two seeds) and 19 of 20 on 1.57; without the rule 11 of 219, by accident. |
| **Summons and illusions** (`minionPass`, `lead`, front.ts) | Every body the seat can spend (`isMinion`: summons, illusions, the "guardians" reward, the Key of Balance's creature — never the script's dummies, which are all locusts or `Avul`). Nothing in sight: they FOLLOW the hero, a place each on a ring. A wave in sight but still walking in: they stand in front of the hero, towards it. A fight: they are the front line — whatever is on the hero first, then what the hero is hitting. The hero HOLDS while they walk in, until a monster has taken one of them, `LEAD_PATIENCE` (4 s) a fight at most, and never while a hero or the pillar is being hit. Summons and Mirror Image are cast while the fight is still 800 away (`CastCtx.fightAim`), or there would be nobody to send. |
| **Items** (`itemPass`) | The Shimmerglaze Roast and the Vial of Mana are pressed whenever the bar has room for what they give (neither is used up), the roast at once below 45 %. Everything else on the belt is `PlusItems.beltPass`. |
| **Pillar heal** (`pillarHealPass`) | The seat that may command the pillar presses its Replenish when a hero in reach is under half, or two are under three quarters. |
| **Shop** (`shopPass`, items.ts) | "Repair Pillar" below 60 %; a roast charge whenever the stack is behind the day (`roastGoal`); mana likewise for a build that spends it; then the best item for the build, saving for a dear one that is nearly paid for. |
| **Boss spells** (`strikePass`, strikes.ts) | On v1.29 the bosses' Flame Strike and Stampede do real damage (`udg_SpellFactor` is 1; v1.24 leaves it 0 and the seat ignores them). `SimWorld.strikesOn` says what a player can SEE coming: the smoke of a wind-up, a burning field, a beast's lane. The hero steps to the nearest spot clear of all of them, waits at the edge rather than walking back under to reach its target, and puts a monster holding a channel first for its blows and its spells, since that is what ends a Stampede. Four Normal seats, clock at the end, before and after: seed 101 7:34 and 9:00, seed 102 8:51 and 24:31, seed 103 7:20 and 28:56. |
| **Wall** (`wallPass`) | Past 2500 from the pillar `Trig_Walls` takes 5 % of a person's unit's life every half second (a computer seat is one, to the script). No move goes past 2080 (`WALL_KEEP`), and a hero a chase carried to the warning line (2200, `WALL_WARN`) turns round before it does anything else. |
| **End boss** (`bossPass`, `hazardPass`) | Once the ending has removed the pillar, the boss in `udg_end_boss` is the target (its shadows die on their own), looked for round the pillar's old spot when it has teleported out of sight. Its void traps are read as what they ARE — an untouchable unit carrying a burn (`hazardOf`: `ANpi`'s own `Area1`, 100) — and kept clear of: a hero inside one's reach steps out first, no retreat step lands in one, and an attack whose straight line crosses one walks round it. The roast covers the 4 % every hero starts the ending on. |

## 1.57: the reward picker is frames

1.57 ("Season 1 Legacy") draws the starting spell and every reward as the map's own FRAMES
(`TobRUInit`) rather than a dialog, and before the draft it asks "Vote for Starting Mode".

- **The picker is handed to the AI as a dialog** (render/mapViewer.ts `balancePort`, map.ts
  `REWARD_PICKER`): the words are `TobRULabel[p*10+i]`, and the AI's click is a click on that frame
  button by its seat (`fireFrameEvent`), so a replay hears it like anybody's. Without it the bots'
  starting spells were never chosen, `udg_ChoosePlayers` never reached 0 and day 1 never came.
- **The click has to be SENT from the clicker's machine.** `TobRUMouse` opens with
  `if GetLocalPlayer() != GetTriggerPlayer() then return` and sends the choice below that guard;
  our pass of the guard returned, so nobody's machine sent it — a LAN player's click included.
  `Interpreter.restAsOthers` runs the rest of such a function as every other player's machine.
- **The mode vote is always Default.** `TobQBVoteResolve` takes Quickstart on half the seats it
  counts, and it counts the computers, so a coin flip let a bot choose the mode for its person.

- **An Unlearn takes the ability it names** (2026-12-24). The map deals up to five Unlearn buttons on an
  ability day and keeps the slot in ONE variable, so every one of them took the last one dealt — in the
  real client too. `src/compat/scriptRepairs.ts` puts the trigger right as the script is read.

## The rules above the build (rewards.ts)

1. **The pillar is never paid with** — "-500 Pillar Health for +80 Strength" scores below everything.
2. **The hero is not traded away** — "-50% Max HP for…", "Spend All Gold for…", and "Unlearn" (taken
   only when a full hero's whole dialog is Unlearns, and then the ability the build wants least).
3. **The waves are never made harder** (the developer, 2026-12-14) — "+6 Difficulty Level" is refused
   whatever it comes with, and so is the vote's "Hard" (`raisesDifficulty`). v1.30 adds a raise to the
   seat's food used, and every reward that does it says so on its button.

4. **A spell-heavy build never has Mana Shield** (the developer, 2026-12-16) — `caster` and
   `summoner` fight with their mana, and the shield spends it on every blow. Never learnt, ranked or
   cooled down, the first thing a full hero unlearns, and never pressed: the seat's one order door
   refuses the cast (`isManaShield`: `ANms`, or any ability the map names so).

**Abilities are not everything** (the developer, 2026-12-14). The first button of every day is an
ability's and whole days (2, 4, 8, 12, 16, 20) are nothing but Learn buttons, so a Learn that outscored
every number meant a computer took nothing else until its hero was full. What learning is worth now
falls with the abilities it has (`LEARN_WORTH`), and each ability reward in a row makes the next worth
less (`ABILITY_AGAIN`). Over four live v1.30 matches: an ability on 44 of the 116 days with a choice,
and a harder wave 0 times out of the 67 it was offered.

**What the map can offer, and when** (`Trig_Reward_Round_Actions`, v1.30; every one was made to appear
in the running engine). Twenty-one kinds sit in `udg_reward_trigger_list` (1–19, 21, 22; slot 20 is
empty). The ones that look missing are the script's own conditions: **Upgrade All Abilities** (22) is
only ever the FIRST button, from day 11, while fewer have been taken than full weeks have passed, on
the day rolled for that week (its 4th, 5th or 6th) or at 1 in 8 — and never on an all-Learn day (a
multiple of 4) while the hero has fewer than seven abilities. **−20% Mob Difficulty** needs a
difficulty level of at least day + 15, up to day 42; **Spend All Gold** needs day 15 and
1000 + 25 × day gold; the **−50% Max HP** trades need day 11.
**v1.24 is simpler**: nineteen kinds, no day-11 gate, and Upgrade All Abilities is the other half of
the Upgrade Ability button's own roll (`Trig_Upgrade_Ability`, `GetRandomInt(1, 2)`) — so it may be the
FIRST button on any day but an all-Learn one (day 2 and the multiples of 4, always below seven
abilities and at 1 in 2 from there on, where days from 22 keep only the first button to Learn).

Every weight in rewards.ts and items.ts is OURS; the map says what a reward does, never which is good.

## Traps

- **A sold unit belongs to its buyer**, whoever owns the shop. The pillar is Player(0)'s building,
  and `SimWorld.completeTrain` gave a hire to the buyer only at a Neutral Passive shop — so all
  four heroes of a four-seat game were born Red's. Invisible in single player, where the one person
  IS the pillar's owner. Fixed in the engine, not worked around here.
- **The day's monsters are `ChooseRandomCreep(level)`**, and the budget is the party's FOOD USED
  (`Trig_wave_units_spawn`: the sum over seats with a hero, the level `GetRandomInt(1, budget mod 11)`),
  so a level-8 draw is possible on the fourth day. What keeps the waves fair is the native's POOL
  (`UnitRegistry.chooseRandomCreep`): race `creeps` AND the map's tileset (Northrend, `N`) or `*`.
  The race is what the author steers by: every stock unit meant for a wave is edited to `creeps`
  (Footman, Knight, the ordinary Mortar Team…), while the scripted monsters keep the hostile palette
  flag and are `undead` — `h01M`, a level-2 Mortar Team with 1100 damage, walked in on day 1 while
  the pool ignored it. The Infernal (a demon, which v1.30 puts on every tileset) is out the same way.
- **A single-player dialog pauses the game**, so while a person's reward dialog is up the computers
  do not think; they answer a moment after the person does.
- **Who may press the pillar's heal** is the map's to say (v1.24: Player(0) alone). Every seat asks
  and `execute` refuses; a refused seat asks again a minute later rather than four times a second.
- What it cannot see through the fog it does not aim at. That a day is ON is no secret — the script
  announces it to everybody — but where the monsters are is only what is seen.
- **v1.30 plays.** It was saved by a 3.0 editor and needed the engine taught its file formats
  before it would load at all (docs/map-compatibility.md "A 3.0 editor's map"); it runs on the same
  module, with no version check anywhere in it.

## The wall and the ending (map.ts)

- **The wall is enforced, not drawn.** `Trig_Walls` asks every half second about every unit a
  `MAP_CONTROL_USER` seat owns: at 2500 from the pillar it loses 5 % of its life a tick and is killed
  outright at a twentieth; at 2200 the party is warned. v1.24 draws the line (100 `BarkSkinTarget`
  effects, one every 3.6° at 2500); v1.30's `Trig_start_Actions` makes the same hundred at `udg_PP`,
  the pillar's own spot, so in that version nothing marks it at all — the AI keeps inside the
  WARNING line, never the lethal one. Both copies switch the wall off for the ending, which is also
  when the pillar is removed, so "the pillar stands" is the whole condition.
- **The ending.** After the last day `Ending_start` sets every hero to 4 % and asks "Give up your
  SOUL?"; the AI answers NO (rewards.ts), which is the fight. `Ending_pillar_channel` removes the
  pillar, stands a void tear in its place and makes the end boss (`h01T`) there. Every blow anything
  of the boss's owner lands on a person's unit is 20 % of its MAX life (`end_boss_deals_dammage`),
  so nothing here trades blows on purpose; struck for 10 or more the boss teleports within 3000 of
  the map's centre eight seconds later and rings its new spot with ten void traps
  (`end_boss_takes_dmg`), and its own timer scatters more round the heroes. A void trap (`h01U`:
  `Aloc`, `Avul`, `A0PH` = Permanent Immolation, area 100) is spent by its first tick on a hero
  (`void_trap_effect`) — so it is avoided, never fought.
- The map is revealed to Player(0) alone for the fight (`CreateFogModifierRectBJ`), so another
  seat's computer finds a teleported boss by looking for it, not by being told.

`tools/tests/ai-plus-balance-test.cjs` pins the detection, the reward rules in both versions' wording and
the item reading, the stances, who leads, the mage's kite, the flight, who a spell is for and when an
item is pressed. Live: `?dev&map=Test of Balance v1.24&ai=normal&observe` seats four computers.

## The pillar's card

The pillar is a shop with an ABILITY of its own — Essence of Blight (`A0PD`, a Replenish: `[Arpl]
Buttonpos=0,2`) — and the script stocks a Tome on it whose `Buttonpos` is 0,2 as well. The real client
keeps the ability in the corner and puts the tome beside it (the developer's screenshot); ours did
the reverse, because the wares were seated first. The same screenshot settles the general rule — of
two buttons that want one cell, the one that was there FIRST keeps it: a Vampiric Potion with no cell
of its own stays at 0,0 when an Acorn that asks for 0,0 is stocked after it. `src/data/shopSlots.ts`,
`tools/tests/shop-slots-test.cjs`.


## Talk (chat.ts)

The developer's brief: talk a little, tell the player something USEFUL, keep it brief, and answer
them. On the allies channel each seat says what it plays (once), "low hp, backing
off", "im down"; ONE seat for all of them warns when the pillar drops under 50 % and 30 % (once each
a day) and when the boss is up. It never says what it LEARNT or which reward it took — the map
prints both already (the developer, 2026-12-16). It answers a PERSON only (never its own seats — its own lines can
parse as asks): a greeting, thanks or praise (one seat, in turn), "status" and "what build" (every
seat), and "help"/"defend the pillar", which it also DOES — it holds the pillar for 20 s. A line
naming a computer's hero is for that one. Every word and number is ours.

A CASTER stacks the Acorn hardest (`manaGoal`: two, then one more every second day, to twelve) and
keeps buying the spell-damage stack — 1.57's Shadow Orb Fragment, +5 % spell damage a charge, read by
its words (`isSpellStack`) — up to `spellStackGoal`; a summoner wants a few of each, and a hero never
sells the fragment stack to make room.

An ITEM reward needs ROOM (the developer, 2026-12-16; index.ts `rewardRoom`). `Trig_Cheap_Item` adds
the charges onto a copy the hero already carries, and otherwise makes the item on the ground by the
pillar. So it is taken if it stacks, a slot is free, or a carried item is worth less to the build and
the pillar buys it — that slot is then SOLD at the pillar before the pickup (`claimSell`, `lootPass`).
With none of those it scores below every reward but a trap (`NO_ROOM`).

An item that works through the hero's SUMMONS — the Battle Standard, Dog Food, the Horn of Doom, the
Blue Flag, the Warsong Battle Drums… (`summonSupport`, read off the tooltip) — is bought by a SUMMONER
build only (the developer, 2026-12-16): any other build tastes it at 0, so it is never bought and is the
first thing sold. An item that summons something itself, or that hurts an enemy's summons, is not one.
