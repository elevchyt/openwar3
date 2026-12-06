# Computer+ on Test of Balance

`src/ai/plus/balance/` — Computer+ as a HERO on "Test of Balance", a community hero survival for up
to four players: one arena, a **Sacred Pillar** in the middle, a wave of monsters a day walking in
at it from every side, and between two days a reward dialog and a shop. The map seats no AI in a
hero seat (its own computer is the monsters), so in the real game a computer seat there is an
empty chair beside the pillar.

Studied on `Test of Balance v1.24-4p.w3x` and `…v1.30-4p.w3x`. The brief asks for every version,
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
| **Survive** (`survivePass`) | RETREAT below 35 % with something on it, to the safest step in reach (`safeSpot`: sixteen directions, priced by distance from the nearest monster, with the pillar's heal ring worth a little more), back at 60 %. The LAST hero standing leaves at 50 % and returns at 75 % — the map ends with it. A ranged hero KITES a melee monster off itself. |
| **Items** (`itemPass`) | The Shimmerglaze Roast and the Vial of Mana are pressed whenever the bar has room for what they give (neither is used up), the roast at once below 45 %. Everything else on the belt is `PlusItems.beltPass`. |
| **Pillar heal** (`pillarHealPass`) | The seat that may command the pillar presses its Replenish when a hero in reach is under half, or two are under three quarters. |
| **Shop** (`shopPass`, items.ts) | "Repair Pillar" below 60 %; a roast charge whenever the stack is behind the day (`roastGoal`); mana likewise for a build that spends it; then the best item for the build, saving for a dear one that is nearly paid for. |

## The rules above the build (rewards.ts)

1. **The pillar is never paid with** — "-500 Pillar Health for +80 Strength" scores below everything.
2. **The hero is not traded away** — "-50% Max HP for…", "Spend All Gold for…", and "Unlearn" (taken
   only when a full hero's whole dialog is Unlearns, and then the ability the build wants least).
3. **A harder wave is a cost** — "+6 Difficulty Level" is charged against what it comes with.

Every weight in rewards.ts and items.ts is OURS; the map says what a reward does, never which is good.

## Traps

- **A sold unit belongs to its buyer**, whoever owns the shop. The pillar is Player(0)'s building,
  and `SimWorld.completeTrain` gave a hire to the buyer only at a Neutral Passive shop — so all
  four heroes of a four-seat game were born Red's. Invisible in single player, where the one person
  IS the pillar's owner. Fixed in the engine, not worked around here.
- **A single-player dialog pauses the game**, so while a person's reward dialog is up the computers
  do not think; they answer a moment after the person does.
- **Who may press the pillar's heal** is the map's to say (v1.24: Player(0) alone). Every seat asks
  and `execute` refuses; a refused seat asks again a minute later rather than four times a second.
- What it cannot see through the fog it does not aim at. That a day is ON is no secret — the script
  announces it to everybody — but where the monsters are is only what is seen.
- **v1.30 plays.** It was saved by a 3.0 editor and needed the engine taught its file formats
  before it would load at all (docs/map-compatibility.md "A 3.0 editor's map"); it runs on the same
  module, with no version check anywhere in it.

## Not done

- The **wall** (`Trig_Walls`: past 2500 units of the pillar a hero loses 5 % of its life each half
  second) is only DRAWN in v1.24: 100 `BarkSkinTarget` effects, one every 3.6 degrees at 2500, seen
  wherever a unit's sight reaches them. v1.30's `Trig_start_Actions` creates the same 100 at
  `udg_PP` — the pillar's own spot, with no angle and no distance — and never moves them, so that
  version's wall is invisible in its own script.
- The ending sequence (after the last day) is answered by its dialog only; nothing about the end
  boss is special-cased.

`tools/ai-plus-balance-test.cjs` pins the detection, the reward rules in both versions' wording and
the item reading. Live: `?dev&map=Test of Balance v1.24&ai=normal&observe` seats four computers.
