# Triggers / JASS — implementation progress tracker

> **This is the living progress doc for the trigger system (issue #33).** Warcraft III drives all in-map
> interaction and logic — floating text, quests, spawns, cinematics, custom game modes (WarChasers, DotA, TD) —
> through a scripting system. This file tracks **what we've built, how it works, and how each piece is verified**,
> and MUST be updated whenever we touch the trigger engine. Before starting a new trigger task, read this file to
> see what already exists and re-run the checks so we know it still works.
>
> The architecture/plan lives in [`phase7-triggers-jass-plan.md`](phase7-triggers-jass-plan.md); this file is the
> status + how-to-verify companion.

## TL;DR — current status

| Milestone | What | Status | How it's checked |
|---|---|---|---|
| 7.0 | JASS lexer + parser | ✅ done | parses `common.j` + `blizzard.j` + **all 165** bundled `war3map.j`, 0 errors |
| 7.1 | Interpreter core + `config()` | ✅ done | config() players/start-locations == `war3map.w3i` (oracle) |
| 7.2 | `CreateUnit` + world bring-up | ✅ done (headless) | `CreateAllUnits()` count == `war3mapUnits.doo` (PlunderIsle 82==82) |
| — | **Vision on custom maps** (issue #33 bug) | ✅ done (live) | pre-placed player units seeded owned → fog lifts (screenshots) |
| 7.4a | Event runtime core (ECA firing, event responses, **timers**) | ✅ done (headless) | periodic timer fires its trigger 3×; one-shot once; `GetExpiredTimer` correct |
| 7.6 | **Text logic + text actions** (messages, floating text, forces, strings, `.wts`) | ✅ done (live) | full BJ text path end-to-end (§7.5); WarChasers welcome/HINT text in the HUD (screenshots) |
| — | **`main()` runs live** (display-only hooks) | ✅ done (live) | custom-map init triggers fire; 296 trigger regs on WarChasers; no duplicate units |
| 7.4b | **Live event pump** (enter/leave-**region** + **timers** from `rts.tick`) | ✅ done (live) | §7.6 headless (enter 2×, leave 1×, `GetEnteringUnit` live pos); WarChasers wisp entering the Archer region fires its trigger (screenshots) |
| 7.2b | live `CreateUnit`/`RemoveUnit`/`KillUnit` → real sim+render units | ✅ done (live, base units) | trigger-spawned footmen + Paladin hero render live; wisp `RemoveUnit`'d on region enter (screenshots) |
| 7.2c | **Custom object data** (`war3map.w3u`) → custom **unit** types | ✅ done (live) | §7.7 headless (EC12 → Shandris model, wts name); WarChasers Archer pedestal spawns its custom hero (screenshots) |
| 7.2d | **Custom ability data** (`war3map.w3a`, level-indexed) | ✅ done (live) | §7.8 headless (A000 inherits base `code`, area 425, DataA via meta); resolves live in-browser |
| 7.2e | **Custom item data** (`war3map.w3t`) | ✅ done (live) | §7.9 headless (I000 "Kael's Will" → Artifact, ability AIda, usable); resolves live in-browser |
| — | Custom destructable/upgrade/buff data (`.w3b`/`.w3q`/`.w3h`) | ✅ done (headless) | `.w3h`: `tools/tests/sim-custom-buff-test.cjs` (Extreme Candy War's 27 buffs — `B000` "Hellfire" wears its own icon and model, the edited `Bena` re-dresses the stock Ensnare) |
| 7.4c | **Death + combat events** (`DEATH`/`DAMAGED`/`ATTACKED`) live from `rts.tick` | ✅ done (live) | §7.10/§7.11 headless (owner/unit-matched, `GetDyingUnit`/`GetEventDamage`/`GetAttacker`); Candy: 90 attack-trigger fires + 30 damage events on live combat |
| 7.7 | **Trigger effects land** (`SetPlayerState` resources, `SetUnitState` HP/mana) | ✅ done (live) | §7.12 headless (BJ resource family → gold 650, lumber 300); Candy grants 300 gold + income ticks in the HUD (screenshots) |
| 7.13 | **Unit-mutation effects** (`SetUnitPosition`/`X`/`Y`/`Loc`, `SetUnitFacing[Timed]`, `SetUnitOwner` + **change-owner event**, `PauseUnit`/`IsUnitPaused`, `SetUnitScale`/`VertexColor`/`FlyHeight`/`MoveSpeed`/`TurnSpeed`/`TimeScale`, `SetUnitColor`, live `Get*`) | ✅ done (live) | §7.13 headless (every effect recorded in a mock sim; `EVENT_PLAYER_UNIT_CHANGE_OWNER` fires w/ `GetChangingUnitPrevOwner`; `Get*` read live); Echo Isles: a unit visibly scaled/tinted/reowned (screenshots) |
| 7.14 | **Trigger orders** — `Issue{Immediate,Point,Target}Order`(+`ById`/`Loc`) → the sim marches/attacks; `OrderId`/`OrderId2String`/`String2OrderId`/`GetUnitCurrentOrder`; **`EVENT_..._ISSUED_ORDER`/`POINT`/`TARGET`** (38/39/40 + unit 75/76/77) w/ `GetIssuedOrderId`/`GetOrderPointX/Y`/`GetOrderTargetUnit` | ✅ done (live) | §7.14 headless (issue natives → bridge w/ right id+kind+target; order events dispatch owner-matched; vocabulary round-trips); Echo Isles: a trigger marches a squad of peasants (screenshots) |
| 7.15 | **Trigger threads — waits** (`TriggerSleepAction`/`PolledWait`): trigger actions run on a suspendable thread; `TriggerExecute`/`ConditionalTriggerExecute`/`ExecuteFunc` run INLINE on the caller's thread and **detach at a wait** | ✅ done (live) | §7.15 headless (a wait suspends + resumes on game time, **event responses survive it**, `PolledWait` through the real blizzard.j, 0s-wait can't hang, wait-in-condition abandoned, a wait in an executed trigger does NOT hold up its caller); ExtremeCandyWar + WarChasers park + resume real threads (screenshots) |
| 7.16 | **Unit groups** — `CreateGroup`/`GroupEnumUnitsIn{Rect,Range,RangeOfLoc}`/`OfPlayer`/`OfType`/`Selected` (+`Counted`), `ForGroup`/`GetEnumUnit`/`FirstOfGroup`/`GroupAddUnit`/`IsUnitInGroup`, `Group{Immediate,Point,Target}Order` — the GUI's **"Pick every unit in \<region\> matching \<condition\>"**. Plus the filter natives it's useless without: `IsUnitType`, `IsUnitAlly`/`IsUnitEnemy`, `GetUnitLoc`, `GetStartLocationLoc` | ✅ done (live) | §7.16 headless (the real `ForGroupBJ`+`GetUnitsInRectMatching` path picks 5-of-6, the filter rejects the rest; group order reaches all members; one sim unit == one handle); Echo Isles: a trigger picks every worker in a region, tints them, then marches the group (screenshots); ExtremeCandyWar's own script drives 169 `CreateGroup`/168 enums/217 `ForGroup` — **all empty before, now finding units** |
| 7.17 | **Abilities, heroes + the remaining sim events** — `UnitAddAbility`/`Remove`/`Get`/`SetUnitAbilityLevel`, `SetHeroLevel`/`AddHeroXP`/`SetHeroXP`/skill points/`SelectHeroSkill`, `SetUnitInvulnerable`/`Pathing`/`Animation`/`UserData`, the MathAPI (**`SquareRoot`** — every `DistanceBetweenPoints` rode on it); **ability ORDERS** (`IssueTargetOrder(u,"holybolt",t)` → the unit casts); events: **SPELL_**\* (5 phases), **CONSTRUCT_**\*, **TRAIN_**\*, **HERO_LEVEL/SKILL**, **UNIT_STATE_LIMIT** | ✅ done (live) | §7.17 headless (effects round-trip through the real BJs; every event family dispatches owner-matched; the state threshold fires on the *crossing* only); Echo Isles: one trigger spawns a Paladin → levels it to 5 → grants Holy Light → orders the cast, and HERO_LEVEL / UNIT_STATE_LIMIT / SPELL_EFFECT / CONSTRUCT_* / TRAIN_* all report back into the HUD (screenshots) |
| 7.3 | **Melee runs from the map's own script** — `main()` fires the map's *Melee Initialization* trigger and blizzard.j's `Melee*` library does the rest: starting units + resources + hero limit, the start-location creep clear, the victory/defeat conditions. The hard-coded roster is retired (fallback only) | ✅ done (live) | §7.3 headless (EchoIsles' real `war3map.j` → the same roster/purse the old `startMelee` produced, all 4 races; creeps cleared; razing the hall defeats its owner); live: bases spawned by the script on Echo Isles (H/O/U/NE) + RagingStream's start-location camp cleared (screenshots) |
| 7.18 | **Items** — the trigger surface (`CreateItem`/`UnitAddItem`(`ById`/`ToSlotById`)/`UnitRemoveItem`/`UnitDropItem{Point,Slot,Target}`/`UnitUseItem*`/`RemoveItem`/`SetItemPosition`/charges/`UnitItemInSlot`/`UnitHasItem`/`EnumItemsInRect`/**`ChooseRandomItemEx`** — 151 maps) + the **item events** (`PICKUP`/`DROP`/`USE`/`SELL_ITEM` with `GetManipulatedItem`/`GetManipulatingUnit`). Pre-placed items (`CreateAllItems`) become **real, pickable** items; the melee hero gets its **Town Portal scroll** | ✅ done (live) | §7.18 headless (the item natives + every BJ the GUI emits; the 4 events dispatch owner-matched; a consumed powerup still resolves in its handler); Echo Isles: a trigger creates a Paladin + 4 items, he walks onto the potion (PICKUP fires, HUD inventory shows it), a trigger `UnitUseItem`s **the same handle** → +250 life (USE fires), a tome grants XP, claws show a green +15, `UnitDropItemPointBJ` drops them (DROP fires), `ChooseRandomItemEx` rolls a level-5 artifact (screenshots) |
| 7.19 | **The trigger's on-screen output** — **floating text** in 3D (`CreateTextTag` + setters finally *draw*: world anchor + screen-relative drift, size, colour, fade, unit-following, fog-gated); the **victory/defeat dialogs** (`dialog` — which is what WC3's "Victory!" screen *is*: MeleeVictoryDialogBJ builds a plain dialog from the game's own `GlobalStrings.fdf` + `ScriptDialog.fdf`, quit button ends the match); **leaderboards** (the whole `Leaderboard*` family → the game's own `LeaderBoard.fdf` panel). Plus `DecorateFileNames` → `UI\war3skins.txt`, without which no in-game FDF panel has any chrome | ✅ done (live) | §7.19 headless (all three through the real blizzard.j BJs: `TextTagSize2Height`/`Speed2Velocity` scaling, permanence + expiry, `MeleeVictoryDialogBJ`/`MeleeDoDefeat` → "Victory!"/"You failed to achieve victory." + the right buttons + the QuestCompleted/QuestFailed stings, `LeaderboardResizeBJ`'s own sizing rule, sort-by-value); Echo Isles: "+15 gold" rising over each unit + a permanent banner, a **real Victory dialog when the enemy's last building is razed** (Continue Game dismisses, Quit Game ends the match), a 4-player leaderboard in the game's own chrome (screenshots) |
| 7.20 | **The trigger's AUDIO output** — the `sound` handle family (`CreateSound`(`FromLabel`/`FilenameWithLabel`), `SetSoundParamsFromLabel`, `SetSound{Duration,Channel,Pitch,Volume,Distances,ConeAngles,ConeOrientation,Position,DistanceCutoff}`, `StartSound`/`StopSound`/`AttachSoundToUnit`/`KillSoundWhenDone`/`GetSoundIsPlaying`) + every BJ riding on it (`PlaySoundBJ`/`AtPointBJ`/`OnUnitBJ`/`StartSoundForPlayerBJ`/`VolumeGroupSetVolumeBJ`…), the 8 **volume groups**, and **music** (`SetMapMusic`/`PlayMusic`/`PlayThematicMusic` — all three were explicit no-ops). Custom maps were silent apart from unit/combat sounds; melee had **no music at all** | ✅ done (live) | §7.20 headless (16 checks through the real blizzard.j BJs, resolving labels out of the **real** SoundInfo SLKs: params-not-file, the cross-table label namespace, `PercentToInt(pct,127)` volumes, the cone, the editor's `-1`/`4294967296.0` sentinels, the cine-mode group ducking); Echo Isles **live**: its own `SetMapMusic("Music", true, 0)` → the Human `Music_V1` playlist → `Human1.mp3` decoded (273 s) and playing; a trigger's `PlaySoundAtPointBJ` → a real PannerNode at the named world point (refDist 600 / maxDist 10000 from the SLK row), dropped when past its 3000 `DistanceCutoff`; an `AttachSoundToUnit`'d sound rides a marching peasant; blizzard.j's `PlaySound()` reaps its handle when the clip ends |
| 7.21 | **Timer dialogs — the countdown windows** (`CreateTimerDialog`/`SetTitle`/`SetTitleColor`/`SetTimeColor`/`SetSpeed`/`Display`/`IsDisplayed`/`SetRealTimeRemaining`/`Destroy`, + the `…BJ` family). Closes the last **melee leftover** on the list: `MeleeInitVictoryDefeat` builds the *crippled* window and the *finish-soon* window and both were silently discarded — so a player who lost their last main hall got no clock. Uncovered (and fixed) a **general timer-pump bug**: a handler that destroys a timer spliced `rt.timers` mid-`for…of`, making the pump **skip the next timer forever** — and blizzard.j's own `MarkGameStarted` does exactly that, 0.01 s into every map | ✅ done (live) | §7.21 headless (through the real BJs: `CreateTimerDialogBJ` shows it, a dialog reads its timer LIVE (45 → 32.5 s), `MeleeInitVictoryDefeat` builds 3 windows — the null-timer one + a cripple window per PLAYING slot, titled "Build Town Hall"/"Build Great Hall" off the game's own strings — and `MeleeCheckForCrippledPlayers` shows only the crippled player's, opening at 2:00 = `bj_MELEE_CRIPPLE_TIMEOUT`); §7.4c pins the timer-pump regression; Echo Isles **live**: razing player 0's hall (farm still standing → crippled, not defeated) pops blizzard.j's real *"Build Town Hall 1:48"* window + its own *"You will be revealed to your opponents…"* warning, and three windows stack under the leaderboard in the game's own chrome (screenshots) |
| 7.22 | **Vision, fog and the last panels** — **shared vision + alliances** (`SetPlayerAlliance`/`GetPlayerAlliance` over a real per-pair, per-setting matrix seeded from the lobby's teams; `CripplePlayer`), which finally lets blizzard.j's **`MeleeExposePlayer`** do what the 7.21 cripple timer promised; **BOTH fogs, which are different systems** — the atmospheric haze (`SetTerrainFogEx`/`ResetTerrainFog` → the `scene.distFog` shader) and the fog of war (`CreateFogModifier{Rect,Radius,RadiusLoc}`/`FogModifierStart`/`Stop`/`Destroy`, `SetFogState*`, `FogEnable`/`FogMaskEnable` → the `VisionMap`); **way gates** (`WaygateActivate`/`SetDestination`/`Get*`, a 400×400 box read out of the MPQ); **multiboards** (the grid scoreboard → the game's own `MultiBoard.fdf`). Plus the **record-only handle binding** that all of it turned out to need | ✅ done (live) | §7.22 headless (30 checks through the real blizzard.j BJs + the real `AllianceTable`/`VisionMap`: the matrix seeds from teams and is **directed**, `SetPlayerAllianceStateBJ` allies a pair, `MeleeExposePlayer` → `CripplePlayer` reveals the crippled player to exactly the players not co-allied with them; a fog modifier is created **stopped**, VISIBLE lights ground nobody can see and MASKED blacks out ground a unit stands in; `SetTerrainFogExBJ`'s 0–100 scale vs the native's 0–1; a gate fires on **entering** its box, not standing in it — the ping-pong regression; the multiboard BJ/native **axis swap** and the borrowed item handle). Echo Isles **live**: razing a crippled player's hall drains blizzard.j's clock → *"Revealing Player 2."* and their units show through black fog, while `ALLIANCE_SHARED_VISION` instead **lights the terrain**; Jack-o-Lantern's own green haze; a VISIBLE rect lit out in the unexplored middle of the map. CentaurGrove: a footman walks into the SW gate and comes out the NE one, 10 000 units away. Skibi's Castle TD: its **own** multiboard in the game's own chrome (screenshots) |
| 7.23 | **Weather — the map's atmosphere** (`AddWeatherEffect` / `EnableWeatherEffect` / `RemoveWeatherEffect`). The **biggest unimplemented family in the corpus — 40 of the 165 maps**, most of them plain MELEE maps, because the World Editor compiles a placed weather region straight into `CreateRegions()`. All three natives were explicit **no-ops**, so 40 maps ran with their rain and snow silently switched off. Not a model and not a shader: one **data-driven particle emitter** whose every parameter is a column of `TerrainArt\Weather.slk` (`src/data/weather.ts` + the `src/render/weather.ts` GL pass) | ✅ done (live) | §7.23 headless (14 checks against the **real** SLK through our **real** parser: all 21 types; the `particles == emrate × lifespan × 20` identity that pins the density; rain is a *tail* streak and snow a *head* billboard; `\|veloc\| × taillen` gives rain a 168-unit dash and moonlight a 3000-unit shaft from the same two columns; the 8×8 cloud atlas; the three-key ramps; created-disabled, and an unknown id doesn't crash the map). Live: Harrow's own heavy snow (4000 flakes, 126 fps), Forestwalk's slanted rain, WarChasers' moonlight shafts and red dungeon fog — all from those maps' own scripts (screenshots) |
| 7.24 | **Cameras and cinematics — the map's intro actually plays.** The **camera setups** (`CreateCameraSetup` / `CameraSetupSetField` / `CameraSetupSetDestPosition` — 10 maps each, the top of the ranking) and the whole move family they feed (`CameraSetupApply*`, `SetCameraField`, `PanCameraTo[Timed][WithZ]`, `SetCameraTargetController`, `SetCameraRotateMode`, `CameraSetTargetNoise`, `ResetToGameCamera`); **cinematic mode** (`CinematicModeBJ`, 7 maps — the letterbox out of the game's own `CinematicPanel.fdf`, `EnableUserControl`, the frozen day/night clock, the fixed random seed); the **fade** (`CinematicFadeBJ` — 9 maps — over the 7 `SetCineFilter*` natives); **transmissions** (`TransmissionFromUnit[Type]WithNameBJ` → `SetCinematicScene`: the speaker's animated bust, his name in the panel's own gold, his subtitle); and **minimap pings**. Plus `SelectUnit`/`ClearSelection` and a real `SetRandomSeed`. Uncovered a 23-milestone-old bug: **every `mapcontrol` index was off by one**, so `GetPlayersByMapControl(MAP_CONTROL_USER)` — which Monolith wraps its whole intro in — returned an **empty force** | ✅ done (live) | §7.24 headless (24 checks through the real BJs + the real `ScriptCamera`: Monolith's own 7-field intro shot; a 2 s apply is exactly half-way at 1 s and then **lets go**; the degrees-in/**radians**-out asymmetry `GetCurrentCameraSetup` proves; `CinematicModeBJ`'s full checklist, and that it **restores what it saved** — a lying `IsFogEnabled` would switch a map's fog back on; the letterbox does **not** fade at map init (`bj_gameStarted`); `SetRandomSeed(0)` really replays the stream; a fade is alpha 0→255 and its mirror, and blizzard.j arms a timer to take it down; a transmission's 15 s = `bj_NOTHING_SOUND_DURATION` + the map's 10 s, portrait +1.5 s; the pure-red flashy ping knocked to 254; **and the shortest-arc gate**). Live: **(4)Monolith's own intro cinematic plays** — letterbox in, camera on `gg_cam_Monolith_Intro_Shot`, a 6 s drift home under a 6 s fade to black, then the game handed back (HUD, camera, fog, clock). WarChasers' Soul Keeper **transmits** with his bust in the game's own frame; pings pulse on the minimap (screenshots) |
| 7.25 | **The custom map's world must exist before its script runs.** Three bugs found by playing (4)WarChasers through the lobby, two of them one root: `startCustom` ran the map's script **before** seeding the pre-placed `.doo` units into the sim — the exact ordering 7.3 had already fixed for `startMelee` (WC3's `main()` calls `CreateAllUnits()` before `InitCustomTriggers()`), never carried across. So the script talked to an **empty world**: every `gg_unit_*` handle bound to nothing (**321** of them on WarChasers), and the enter-region baseline was seeded from nothing, so every pre-placed unit standing in a watched rect counted as **ENTERING** it. Plus a third, independent one: the **music channel** was claimed only *after* an mp3 finished decoding, so two starts inside one decode window both reached the speakers | ✅ done (live) | §7.25 headless (the **enum-index gate**: 418 common.j constants parsed as the oracle, every hard-coded index in `src/` re-derived from them — 40 name-identical constants + the `MAP_CONTROL`/`CAMERA_FIELD`/`JassFogState`/`AllianceType` tables — so `mapcontrol`'s 23-milestone off-by-one can never recur; and the **enter-region baseline**: a unit standing in a rect never fires it, a unit that crosses in fires it exactly once with the right `GetEnteringUnit`). WarChasers **live**: the camera rides the player's selector wisp (`camTarget == wispAt`, to the unit) and then his hero; **one** audible music track, not two; **zero** Neutral-Passive heroes (was two); the map's own forces put players 0/1/5/6 on one team, as its `InitCustomTeams` says. Echo Isles unregressed (screenshots) |
| 7.26 | **Special effects — the trigger puts a MODEL in the world** (`AddSpecialEffect`, `AddSpecialEffectLoc`, `AddSpecialEffectTarget`, `DestroyEffect` — issue #68). The whole family was unimplemented, so there was **no path at all** from a trigger to a model: every call fell back to the interpreter's typed default (a null `effect`) and the map ran on, quietly missing its art. Reported on (4)WarChasers, whose "Spawn One Monster" hangs `AnimateDeadTarget.mdl` off each monster it makes — but 11 of the 165 maps and ~200 call sites want this (Skibi's Castle TD and ExtremeCandyWar are largely built out of it), and `jass:coverage` **undercounts it** because most maps arrive through `AddSpecialEffectTargetUnitBJ`/`AddSpecialEffectLocBJ`. An `effect` is **persistent** — Birth → looping Stand → (`DestroyEffect`) Death — which is what separates it from the fire-and-forget spell art the sim already spawned: its lifetime is the **script's**, not a TTL. Reuses the buff-art machinery (7.17's `attachmentNode`), since an `effect` on a unit and a buff's `Targetart` are the same thing on screen | ✅ done (live) | §7.26 headless (10 checks through the **real** blizzard.j BJs: WarChasers' own trigger reaches the engine; the BJ's `(attach, widget, model)` → native's `(model, widget, attach)` **swap** Blizzard does; `"hand,left"` splits into the attach TOKENS the renderer matches against a model's `"<Tokens…> Ref"` nodes; `GetLastCreatedEffectBJ` hands back a real handle a later trigger destroys — and destroying it **twice**, or destroying `null`, is a no-op; headless mints null handles and runs on). WarChasers **live**: its own `AddSpecialEffectLocBJ(GetItemLoc(…), "…FrostArmorTarget.mdl")` frost-swirls the Sun Key on its pedestal and **settles into its looping Stand**; `AnimateDeadTarget` plants a green shaft on each spawned monster's origin, riding the unit's own node, and `DestroyEffect` takes all eight off (before/after screenshots). 20 effects live at map init that used to create nothing |
| 7.26b | **An effect runs on the GAME's clock, not the renderer's** (issue #68 follow-up). Found by playing: effects created in the **fog of war** queued up and turned up long afterwards, replaying their Birth the moment the player first looked. Not a fog bug — an mdx instance advances its own `frame` **only on the frames the scene draws it** (`ModelInstance.update` is gated on `rendered && isVisible(camera)`), so anything off-camera or hidden freezes at frame 0. So the effect's **`age`** is what decides its phase now (`src/render/specialFxClock.ts` — pure, hence headlessly testable), and that one rule answers the whole question: a **Birth-only** model (AnimateDeadTarget, and most spawn flourishes) is **SPENT** once its clip has run — over, whether or not anyone saw it, never drawn again — while a **persistent** one (a model with a `Stand`) settles into that Stand *in the fog* and is simply **already there** when the player arrives. Effects are also fog-gated now (they were visible through it), on the same live-sight rule the dropped items use | ✅ done (live) | §7.26b headless (7 checks on the phase rule: age drives the model frame, so a frozen effect resumes mid-flight rather than restarting; the spent boundary is exactly the end of the clip; a persistent effect at 60 s is STANDING, neither replaying nor vanishing; a model with **no** Birth is never spent — the trap that would blink every such effect out on creation). WarChasers **live** at `fog=unexplored`: 22 of its 23 init effects burn out unseen and **0** are shown even under a full reveal, while the Sun Key swirl is on the key, mid-Stand, the instant the camera arrives; effects created in sight still play their Birth on screen, `frame` tracking `age` to 14 ms (screenshots) |
| 7.27 | **Destructibles — a gate OPENS by DYING** (issue #85). Reported as "gate doodads have no colliders", and there were two faults under it. (1) A destructible's pathing footprint **turns with the doodad**: both gates share one 20×4 `Gate1Path.tga` and are told apart by *facing* alone, so an unrotated stamp laid a vertical gate's wall **across** its corridor instead of through it. WC3's textures are authored in the World Editor's default facing, **270°** — verified against `DestructableData.slk`: applied to all 76 destructibles whose name declares HORIZONTAL/VERTICAL it gives the matching shape, 0 mismatches. (2) A `.doo` record whose `0x2` flag is clear is **not** "the mapmaker wanted a hole": it is the placeholder the editor leaves when it moves a doodad into `war3map.j` (which is what a `gg_dest_*` is), and skipping it left WarChasers' twenty gates drawn but walk-through. Then the natives, because a gate has no "open" state — `ModifyGateBJ` is `KillDestructable` + `"death alternate"`, and CLOSE is `DestructableRestoreLife` — so the collider follows LIFE, swapping to the `pathTexDeath` that blocks the two posts and leaves the middle walkable. `CreateDestructable` **adopts** the record already standing there rather than stacking a second gate on it | ✅ done (live) | `pnpm sim:test` §doodad-pathing (the 270° rest pose across all four facings incl. the editor's 266°/355° slop; rotation is a real rotation, not a transpose; a 20×4 at facing 270 blocks 20×4 and at facing 0 blocks 4×20; a placement with no facing is never turned; `life` is a PERCENT of the type's HP, so a record placed at 0 starts dead and one at 40 is a damaged tree; `CreateDestructable` adopts by position). WarChasers **live**: all **31** of its script-created records adopt a `.doo` record (`gg_dest_LTg1_0061` → doo #62), the gates' colliders sit exactly across the corridors `war3map.wpm` leaves open, and `ModifyGateBJ(OPEN)` drops the collider + swings the portcullis while CLOSE puts both back (screenshots). Invulnerability does **not** block `KillDestructable` — WarChasers marks all eighteen gates invulnerable and still opens them, so respecting the flag would weld the map shut at the first door |
| 7.28 | **Selection events — the map can tell what you CLICKED** (`EVENT_PLAYER_UNIT_SELECTED` / `_DESELECTED`, 24/25 player + 57/58 unit). Nothing raised them, so a whole genre of custom map — the hero picker, the sign you click to vote a mode, the shop that describes what you pointed at — had no input at all. Two rules separate this family from every other player-unit event, and a picker needs both. (a) The registration's player is the one who **SELECTED**, not the subject's owner: Extreme Candy War registers for players 0–4/6–10 and stands its costumes on slots **5 and 11**, which nobody plays, then reads `GetOwningPlayer(GetTriggerUnit())` itself — match on the owner the way the other 30-odd events do and it never fires for anyone. (b) A **double-click REBUILDS the selection** (clear + select afresh), which is what raises a *second* SELECTED on a unit you were already holding — the whole "click once for the description, twice to take it" idiom. A plain re-click raises nothing. Engine side: the RTS **diffs** its own selection each tick rather than raising at each mutation site, because a selection changes down a dozen routes (click, drag box, control group, hero bar, the script's own `SelectUnit`, a unit dying or walking into a mine) and every one must count; the re-selection pulse is the one thing a diff cannot see, so the click path records it | ✅ done (live) | `pnpm jass:test` §selection (the map's own picker shape through the real `TriggerRegisterPlayerSelectionEventBJ`: first selection previews and does not hand over, the deselect+select pair takes the hero, it is filed under the **clicker's** slot via `GetConvertedPlayerId`, a player who has picked cannot pick twice, an unregistered player raises nothing). ExtremeCandyWar **live**: double-clicking a costume gives you "Harp Damslayer" at the Horde spawn with his items and command card (screenshots) |
| — | **A Neutral Passive unit is not a static one** (same report). "Neutral Passive" is a SLOT; we read it as "never moves" and gave every such unit `speed 0` **and** never drew it from the sim, so Extreme Candy War's whole intro cast — pre-placed on that slot and moved by `IssuePointOrderLocBJ` from the cinematic trigger — accepted its orders and stood perfectly still. The split is BUILDING vs MOBILE: a shop/fountain/tavern keeps its map-placed Z and the viewer draws it, a critter or a cinematic extra gets its real speed from unit data and is drawn like any other unit. A **destructible** is viewer-drawn too (`Entry.borrowedBody`) — its Z is the doodad's, so driving one floats the crate | ✅ done (live) | `pnpm sim:test` unregressed; Echo Isles: shops/critters/destructibles all still drawn exactly where the map put them (dz 0); Candy: the intro's bats and villagers cover real ground (screenshots) |
| — | **A map's own imported sounds** (same report). `war3mapImported\…` is a path inside the `.w3x`, and the SoundBoard only ever looked in the install — so every imported clip a custom map plays was silent (Candy's intro music, its bats, wolves, taunts: 27 WAVs). The map archive is layered over the install for the match's lifetime, and comes back off at the end | ✅ done (live) | Candy **live**: `war3mapImported\HalloweenMusic.wav` decodes to 14.97 s stereo — matching the script's own `SetSoundDuration(…, 14968)` — and plays |
| — | **A cinematic takes the INTERFACE, and the scoreboard is interface** (same report). `ShowInterface(false)` is the letterbox, and in WC3 it takes the leaderboard, the multiboard and the countdown windows with the console. Ours were the only interface that stayed up, so Candy's intro played under its own kill-count board. Keyed on the letterbox alone, like the cursor and the console panels — `EnableUserUI(false)` is the momentary blackout blizzard.j flicks around each cinematic fade, and a board must not blink for it. Also fixed the multiboard's own geometry: the body backdrop spans the title's left edge to the button's RIGHT edge **less** the 0.0057 overlap the FDF gives the title, and the rows need a gutter clear of the border ring rather than the file's 0.001 | ✅ done (live) | Candy **live**: intro plays with nothing over it, board back afterwards; rows measured 14 px from the border's inner edge (was 1) |
| 7.29 | **A map's override of a BUILT-IN type never reached the renderer** (reported as "the custom heroes have the wrong models"). An **original-table** object in a `.w3u`/`.w3t`/`.w3d`/`.w3b` — a map retuning a stock type rather than declaring a new one — carries four ZERO BYTES where a custom object carries its new rawcode, and the parser reads that as the 4-char string `"\0\0\0\0"`, not `""`. mdx-m3-viewer tested `newId !== ''`, so **every** such override was filed on a junk row keyed `"\0\0\0\0"` instead of on the type it names. Our own registry read the file correctly, so the split was: a unit the SCRIPT made wore the map's model, one the map PLACED wore the stock one. Extreme Candy War is made almost entirely of these — its heroes are stock hero ids wearing other models, so every pedestal showed a Crypt Lord / Paladin / Sylvanas — and so are its four invisible helper types (`"Dummy Cinematic Vision Alliance"`, `"Dummy Caster"`, …) whose model the map sets to `" .mdl"`: with the override lost, two of them stood in the middle of the intro shot as a **bandit and a pack horse**. Fixed in `patches/mdx-m3-viewer@5.12.0.patch`. Also: the viewer's object tables are GLOBAL (*"Global tables like WC3. It's bad."*) and every map merges into them, which was harmless only while the overrides missed — so the first map snapshots them and every map after restores (`resetObjectData`). And a bare `uico` path with no extension (`…\BTNproudmoore`) now resolves, like `umdl` already did | ✅ done (live) | Candy War **live**: `unitsData` carries the map's own `file` for `Ucrl`/`Otch`/`Usyl`/`Hpal`/`hfoo`; the pedestals wear Kel'Thuzad / Spirit Walker / Head Hunter / Mountain King; "Predator, Level 1 Troll Hunter" has a troll bust; the intro shot is clean and the four dummy types create no widget at all (screenshots) |
| — | **A unit's NAME carries markup, and the game draws it** (same report). A custom map colours its unit names in the object editor — Candy War has 20-odd, `"\|cffffaa00Boogie Kid"`, `"\|cff006400Trick or Trinket"` — and the HUD printed the raw string. The info panel, the XP bar's "Level N \<class\>", and the world hover slab render the markup now; the places that cannot (an `<option>`, the 3–4-character command-card fallbacks, a native `title=`) strip it rather than print it | ✅ done (live) | Candy War **live**: `.hud-sel-name` is `<span style="color:#006400">Trick or Trinket</span>` and draws dark green (screenshot) |
| 7.2f | **The map's own TECH TREE** — `war3map.w3u`/`.w3t`/`.w3a`/`.w3q` finally reach the tech GRAPH, not just the unit/item/ability/upgrade registries. Reported as *"most of the buildings show no actions, and the same for item buildings"* on **WTii's Unit Tester**. Everything a building OFFERS is a tech field — `Trains`, `Sellunits`, `Sellitems`, `Makeitems`, `Researches`, `Builds`, `Upgrade`, `Requires` — and **none of them is in an SLK**: `UnitMetaData.slk` says `slk = Profile` for every one, i.e. the per-race `*UnitFunc.txt` a map OVERRIDES. `TechRegistry` was built once from the install and never merged with the map's object data, so every type a map declares answered "trains nothing, sells nothing" and `buildCommandCard` had **nothing to draw**. Not a rare corner: a map that gives you a building to click is *made* of these fields — the tester is ~105 pre-placed Human Farms (`hhou`) whose entire content is a `Sellunits` list. The quieter half is the same bug from the other side: a CUSTOM id is in the install graph nowhere at all, so even a Tavern-based shop (`ntav`→`n001`) lost the base type's own wares, because a clone inherits nothing it isn't given. Fixed with the per-map overlay the other four registries already had (`applyMapTechData`), plus the three hard-coded tables the same map walked into: `usma`/`usrg`/`usst` + `isto`/`istr`/`isst` (a ware's **shelf**) had no setters; a **worker was a list of five ids** — WC3 has no such list, a unit gathers because it CARRIES `Ahar`/`Aaha`/`Ahrl`/`Awha`, so the map's own builders had no worker state and hence **no Build button**; and a **depot was a list of thirteen ids** — likewise no such list, a building takes deposits because it carries **`Artn`** ("Return Resources"), whose two Data columns ARE "accepts gold"/"accepts lumber", so the map's own Town Hall took none | ✅ done (live) | `pnpm sim:test` §map-tech (built w3u/w3q blobs, so it runs with no install: a Farm-based shop gets the map's `Sellunits`; a clone with no tech override INHERITS its base's wares and one that names its own REPLACES them; `Requirescount` GROWS the tier ladder; an ORIGINAL-table override reaches the base id **at every tier it clears** — which is how the tester's Tavern sells heroes with no altar standing; a pure stat/art override installs NO node; an upgrade's `greq` is tiered by LEVEL off `levelOrVariation`, verified against the tester's own `.w3q`; `clearCustom` re-indexes so one map's tier chain cannot answer for the next map's; a corrupt blob is non-fatal) + §map-data (the worker and depot rules, incl. the three real `Artn` rows and the TownHall gold stand-in). Live: the tester's "Orc Units" shop draws its twelve orc wares with stock badges and really queues a Peon; "Shop 8" draws its eleven potions; "Human Special Heroes 1" its eleven heroes; "Human Tech 2" its ten researches; its own builder ("All Round Nice Guy", a Peasant carrying `Ahar`) has a Build button whose page is the map's own eight structures; and its own `htow`-based Town Hall (`h02X`) takes gold — that builder ran eight real mine trips into it, +80 gold. Echo Isles unregressed — hall, Peasant build page, Tavern wares, and a live harvest round trip (500 → 520); every hall of all four races reads gold+lumber, the Lumber Mill / War Mill / Graveyard lumber-only, a Barracks neither (screenshots) |
| 7.2g | **Three rules the map decides and we were deciding for it** — reported against the real client on WTii's Unit Tester once 7.2f made its buildings clickable. (1) **Only a building that TRAINS takes a rally point.** `Trains` and `Sellunits` are different fields and only the first rallies — there is no Set Rally Point on a Tavern, a Mercenary Camp, a Goblin Laboratory or a Shipyard, and the only buildings the real client rallies on the tester are its *altars*. Ours read `trains ‖ sellunits`, so forty-odd shops wore a rally button, and it **cost the 12-ware shops a ware**: reserving (3,1) left the twelfth nowhere to go, which is why the Wyvern Rider was missing from "Orc Units". The other half is not cosmetic — a hired unit was being walked to a rally point it should never have had, and this map **teleports** every bought unit into an arena the instant it enters the shop's region, so the unit arrived and then walked all the way back out. (2) **A map can CLEAR a building's ground texture** (`uubs` → unitUI `uberSplat`); an emptied field is a real value, "this building scars no ground". The tester empties it on **all 111** of its buildings — they are Human Farms wearing other models — and every one was drawing the Farm's `HSMA` foundation ring on the grass. (3) **The creep camps**: the whole map is enter-region driven (48 `TriggerRegisterEnterRectSimple`), and buying a marker unit at a "Creep - …" shop is answered by a trigger that explodes the marker and builds the camp at its own rects. That needed nothing new — a unit CREATED inside a watched rect already counts as entering it — but it was dead until 7.2f made the shop's card exist, and it is now the sharpest end-to-end proof the trigger engine has | ✅ done (live) | `pnpm sim:test` §map-tech (`producesUnits` is `Trains` only: the map's altar rallies, its unit shop / item shop / stock Tavern do not, a Town Hall does; and the `uubs` rule: cleared reads empty, a clone that says nothing keeps the base's, one naming another decal gets that one, the base type is untouched) — the rally rule now lives in ONE place (`TechRegistry.producesUnits`) because two callers derive it. Live on the tester: the altars are the only buildings wearing a rally flag; "Orc Units" draws **all twelve** wares (`owyv` back at 3,2); a Peon bought there is teleported to `gg_rct_Created_Units_Spawn_Here` and **stays** there, idle; buying "Creep - Green (Average) - Gnolls" explodes the marker and stands three Neutral-Aggressive gnolls in `gg_rct_Creep_Green_2a/b/c`; and the map's clone of the Farm stands on clean grass beside a stock Farm still wearing its ring (screenshots) |
| 7.2h | **Three follow-ups from playing 7.2g.** (1) **The map's object data must load BEFORE the map's geometry**, not at the top of `startCustom` hundreds of lines later. `stampMapPathing` paints every pre-placed building's ubersplat (and reads its pathing footprint) against the registry as it stands *then* — so the tester's fourteen **mercenary camps kept their decals**, because the map clears `uubs` on them through the ORIGINAL table and the stamp had already run off the un-overridden row. Its custom `h0xx` shops only looked right by accident: a custom id resolves to nothing before the overlay lands, so nothing was painted at all. Moved to the moment the archive is opened — which also means a MELEE map with object data finally gets it, since the `startCustom` call meant melee read its own `.w3u` nowhere. (2) **A building is BORN with no rally point.** WC3 sets no default: a fresh Barracks has no flag and the unit it trains walks clear of the door and stops. Ours defaulted to a point 200 units south, so every unit any building ever produced marched off it — a hero bought at an altar ran away from the altar. `RallyKind` gains **`"none"`**, which is the birth state; no flag is drawn and `applyRally` returns. (3) **`Player(PLAYER_NEUTRAL_AGGRESSIVE)` is the CREEP slot, not a thirteenth player.** A unit the script creates on it was coming out owned by a live player — coloured, on a team of its own, allied to nobody and attacking no one. It now takes the same owner/team pair (`-1`/`-1`) and the same guard AI `trySeed` gives a map-PLACED creep, so both are one thing to the sim; slots 13–15 take the neutral-PASSIVE pair for the shops and critters a script makes | ✅ done (live) | Live on the tester: the mercenary-camp row stands on clean grass; a Paladin hired at an altar is idle where the map's own trigger teleported it (the altar's `rallyKind` is `"none"` and it draws no flag); the Gnoll camp comes up `owner -1 / team -1 / isCreep` |
| 7.2i | **A tower defence's wave clock** — `TriggerRegisterPlayerStateEvent`, i.e. **`EVENT_PLAYER_STATE_LIMIT`**, the player-scoped twin of 7.17's unit-state threshold. Reported as *"the game locks after the first wave"* on **(8)AzureTowerDefense**, and it is not a hang at all: a round-based map does not count its creeps, it asks the engine how much **food** the monster player is using and calls the round over when that reaches zero. Azure's entire round loop is one registration — `TriggerRegisterPlayerStateEvent( gg_trg_Monster_Spawning, Player(10), PLAYER_STATE_RESOURCE_FOOD_USED, EQUAL, 0.00 )` — whose action counts the round up, runs the 30s countdown and `TriggerExecute`s the spawn. Nothing else ever runs that trigger after the one-shot 60s opening timer, so with the native missing the registration was dropped on the floor and the map simply stopped the moment wave 1 was cleared. Implemented exactly like its twin, and for the same reason — nothing in the sim raises "this player's food changed" — so it is **polled** per tick and fires on the **rising edge**, seeded at registration (`playerStateHolds`). The seed matters more here than for a unit: "food used == 0" is true at map init and true for the whole gap between waves, so a level-triggered version fires once before anything has spawned and then again every tick of the countdown it just started. (Azure guards that case itself with a `udg_Spawner` flag — the tell that Blizzard's own designers expected an edge.) `getPlayerState` is the same hook `GetPlayerState` reads, so the poll and the script cannot disagree about the number | ✅ done | `pnpm jass:test` §player-state, through the real `common.j`/`blizzard.j` and shaped like Azure's own loop: registering while the comparison already holds does **not** fire; a wave in the field and a partly-killed wave do not; the last creep dying starts round 1 with `GetTriggerPlayer` = the monster player; the countdown's own ticks do not re-run it; and wave 2 crosses again — the part that was hanging. A gold threshold that never crosses stays quiet, so the registration's `playerstate` is really being read. Azure's native census is now **0 missing** (every `common.j` native the map calls is implemented) |
| 7.2j | **`PLAYER_STATE_RESOURCE_HERO_TOKENS`, and with it the free first hero.** Reported as *"the first hero from the Altar of Summoning is free, and this is not a melee map"* on **(8)AzureTowerDefense**. WC3's "first hero is free" is not a rule about heroes at all — it is a **resource**, and one only the melee opening hands out. Blizzard.j spends five lines on it, every one of them inside `MeleeStartingUnits*` and every one a SET rather than an add: `SetPlayerState(whichPlayer, PLAYER_STATE_RESOURCE_HERO_TOKENS, bj_MELEE_STARTING_HERO_TOKENS)`, right under the comment *"give them a 'free hero' token"*. A custom map runs none of that, so its players have no tokens and every hero costs full price. We modelled it as a boolean that defaulted to **yes**, so hero #1 was free on every map ever loaded. Now a real per-player count that starts at **0**: `Authority.heroTokens`, granted through the state the script actually writes (state **3**, which both `SetPlayerState` and `GetPlayerState` were silently dropping) — so the scripted melee path grants it by running Blizzard's own line, and `startMeleeFallback`, which stands in for that script, grants it explicitly alongside the starting gold and lumber | ✅ done (live) | `pnpm sim:test` §build-orders: a player starts with none; the melee grant is idempotent (it is a SET); spending leaves none and cannot go negative; a cancelled hero hands the token back; the grant is per player. Live: on **Azure** `hasFreeHero` is false and the Altar of Summoning's three heroes cost their real 150 / 225 / 300 gold; on **Echo Isles** it is still true and `GetPlayerState(p, 3)` reads **1**, granted by Blizzard.j's own call — the authority and the script agree |
| 7.2k | **An item shop with twelve wares keeps all twelve** (issue #455). The card is 4×3, and an ITEM shop also carries Select User (`[Anei] Buttonpos=3,2`), so twelve wares plus Select User is thirteen buttons. Ours gave up the WARE: `pushShopButtons` held (3,2) back for a Cancel even on a shop with no production queue, so "Shop 8" on WTii's Unit Tester drew eleven potions. The real client gives up SELECT USER instead — hiveworkshop 297645 #14, measured on a Goblin Merchant with eleven wares given a twelfth: "it replaced the Select Hero button", whether the new ware asked for (0,0) or for (3,2) itself. So (3,2) is now held only while the shop HAS a queue (the only time Cancel is pushed), the wares are seated first, and `layoutCard` leaves out Select User, which is pushed last for exactly that reason. The other half of the same report: a SCRIPT cannot get a shop past eleven item types — "Limit Market to 12 item slots" still stopped AddItemToStock at eleven (hiveworkshop 323363) — so `SetItemTypeSlots`/`SetAllItemTypeSlots` may lower the cap but never raise it above `bj_MAX_STOCK_ITEM_SLOTS`; a twelve-ware item shop exists only through its `Sellitems` data | ✅ done (live) | `pnpm sim:test` sim-native-gaps-test (a Marketplace told to hold twelve item types still takes eleven; a lower cap sticks; unit slots untouched). Live on the tester: every one of its six twelve-ware item shops (Shops 1, 2, 4, 6, 7, 8) draws all twelve with the twelfth in the corner and no Select User; the shops with eleven or fewer keep Select User at (3,2) (screenshot). No stock ware asks for (3,2), so Blizzard's own shops lay out as before |
| 7.5 | Native breadth + Lua/Reforged | ⬜ ongoing | `pnpm jass:coverage` (296/335 used natives implemented — and see the caveat: weather sat at a ✓ the whole time, and the special-effect family was a **floor-vs-census** case, see 7.26) |

Run the checks any time: **`pnpm jass:test`** (7.0–7.2 oracles + 7.3 melee-from-the-script + 7.4 timers + **7.4c the
timer-pump regression** + 7.5 text + 7.6 regions + 7.7/7.8/7.9 object data + 7.10/7.11 events + 7.12 effects + 7.13
unit-mutation effects + 7.14 orders + 7.15 threads/waits + 7.16 unit groups + 7.17 abilities/heroes/events + 7.18 items
+ 7.19 on-screen output + 7.20 audio + 7.21 timer dialogs + 7.22 vision/fog/waygates/multiboards + 7.23 weather +
7.24 cameras/cinematics + 7.25 the enum-index gate + enter-region baseline + 7.26 special effects + **7.26b the
effect clock** + 7.28 selection events) and **`pnpm sim:test`** (7.27 the destructible footprints + registry, **7.2f
the map's own tech tree**), and
**`pnpm jass:coverage`** (unimplemented natives by usage).

> **Note on `jass:coverage`'s numbers.** It only counts natives called **directly** from a `war3map.j`, so everything
> a map reaches *through* a blizzard.j BJ — groups, `PolledWait`, the whole `PlaySound*BJ` family, and most of the
> multiboard and alliance surface — is invisible in the ranking. Treat it as a floor, not a census. 7.22 is the clearest
> case yet: `SetPlayerAlliance` sat in the ranking at **1 map** and carried a `✓` (it was an explicit no-op, and the
> tool detects an implementation by *name*, not by behaviour) — while the GUI's entire "Player - Make X treat Y as an
> Ally" family, which every co-op and team map uses, reaches it through `SetPlayerAllianceStateBJ` and was counted
> nowhere. A `✓` means "the name appears in `src/jass/natives/`", not "it works".
>
> It also detects an implementation by scanning `src/jass/natives/*.ts` for the native's name, and until 7.20 it
> looked only for a **quoted** one. That made it report `TriggerRegisterUnitEvent` — the single most-used native in
> the whole corpus, **157 maps** — as unimplemented, when in fact it is registered from an *unquoted table key*
> (`natives/events.ts`'s `REG_KINDS`): the #1 line of its own ranking was a false positive. The tool now recognises
> the bare-key form too, which is most of why "implemented" jumped 232 → 250.

---

## How WC3 runs a map (the model we implement)

A `.w3x`/`.w3m` map file is a renamed **MPQ archive**. The World Editor compiles every trigger — whether authored
in the GUI or hand-written JASS — into **one script the engine actually runs**:

- **`war3map.j`** — JASS (our target, 1.30.4). *(`war3map.lua` on Reforged — deferred.)*
- The GUI files `war3map.wtg` (trigger tree) and `war3map.wct` (custom text) are **editor-only** — the game never
  reads them. So "run a map's triggers" = run the compiled `war3map.j`.

The script is layered on two Blizzard libraries shipped in the game MPQs (read from the user's own install, never
vendored — see the legal boundary in `AGENTS.md`):

- **`Scripts\common.j`** — 1160 **native** declarations + 91 handle **types** + constants. Natives are the engine
  primitives (`CreateUnit`, `SetPlayerColor`, …) we implement in JS.
- **`Scripts\blizzard.j`** — 923 JASS **functions** built on the natives (the `…BJ` helpers + the `Melee*` library).
  We *interpret* these — we don't reimplement them.

The engine calls two entry points, then pumps events:

```
config()   // SetPlayers/SetTeams/DefineStartLocation/InitCustomPlayerSlots — player + map setup      [runs live]
           // → the host then hands over the LOBBY (Runtime.applyLobby, 7.3): which slots are actually
           //   PLAYING, as which race — GetPlayerSlotState/GetPlayerRace, which config() cannot know
main()                                                                                    [runs live, 7.6 — on a THREAD]
  SetCameraBounds / SetDayNightModels   (we no-op — the renderer owns these)
  InitSounds() / SetMapMusic()  // REAL (7.20) — the map's sounds are built here, and SetMapMusic
                               //   starts the race's music playlist (it doesn't just record it)
  CreateAllItems()             // SPAWNS for real (7.18) — pre-placed items are the SCRIPT's, and the
                               // duplicate war3mapUnits.doo item widgets are hidden (rts.trySeed)
  CreateAllUnits()             // RECORDS rows only — those units are already on the map, adopted from
                               // war3mapUnits.doo (Runtime.recordOnlySpawnFns; scoped to the call, 7.3)
  InitBlizzard() / InitGlobals() / InitCustomTriggers() / RunInitializationTriggers()  // init triggers fire → text!
                               // MELEE map: that init trigger is "Melee Initialization" — its eight Melee* calls
                               //   ARE the game (bases, resources, creep clear, victory conditions — 7.3)
                               // an init trigger's `Wait` suspends main() itself — the rest of init resumes after it (7.15)
// then: rts.tick pumps the runtime → timers + sleeping trigger threads (waits, 7.15) + region + death/damage/attacked
//       + issued-order + spell/construct/train/hero-level + unit-state triggers fire live (7.4b/c, 7.14, 7.17)
```

---

## Architecture — `src/jass/`

A clean, self-contained interpreter with a thin bridge to our engine. **The interpreter never imports the renderer
or vfs** (bridge, not fork) — so it's testable headlessly and stays engine-agnostic.

| File | Role |
|---|---|
| `lexer.ts` | JASS tokens: keywords, idents, int/real/string literals, `'fourcc'` rawcodes (`rawcodeToInt`/`intToRawcode`), operators, significant newlines — **all three terminators**, `\n`, `\r\n` and a bare `\r` (see below) |
| `ast.ts` | node types (globals, native/function decls, set/call/if/loop/exitwhen/return, expressions) |
| `parser.ts` | recursive-descent → `JassProgram`. Precedence: `or` < `and` < comparisons < `+ -` < `* /` < unary |
| `values.ts` | value model — **int and real are separate kinds** (JASS `int/int` truncates!); a **real is a SINGLE float** — `jReal` holds every real and every real result as the NEAREST single (`0.1 + 0.2` is 0.300000012; issue #438). Reforged's Lua rounds toward zero instead (docs/map-compatibility.md), which was measured in Lua only; handles, code refs, null; `defaultForType` |
| `runtime.ts` | handle table (interned player/enum handles), `MapSetup`, globals/arrays, function+native registries, seeded RNG, `EngineHooks` bridge |
| `interpreter.ts` | tree-walker: call frames, `and`/`or` short-circuit (`or` binds tighter than `and`, measured on the client — issue #375), type-directed arithmetic, safe defaults, loop/recursion caps — plus the **trigger-thread scheduler** (7.15): statements are generators, so `TriggerSleepAction` can suspend a trigger mid-action and `pumpThreads` resumes it on game time |
| `natives/config.ts` | `config()` + player-setup natives → `MapSetup` |
| `natives/world.ts` | `CreateUnit` (+ bridge), resource/state setters, unit queries, unit-mutation effects (7.13), orders (7.14), per-unit flags/animation/user-data (7.17) |
| `natives/abilities.ts` | **abilities + heroes** (7.17): `UnitAdd/RemoveAbility`, `Get`/`SetUnitAbilityLevel`, `SetHeroLevel`/`AddHeroXP`/`SetHeroXP`, skill points, `SelectHeroSkill` — all through the sim's trigger-effect API |
| `natives/events.ts` | triggers (`CreateTrigger`/`TriggerAddAction`/`ConditionalTriggerExecute`), boolexprs, event **registration** + **response** readers, **timers** (7.4) |
| `natives/forces.ts` | **forces** (player groups): `CreateForce`/`ForceAddPlayer`/`IsPlayerInForce`/`ForForce`/`ForceEnum*` + `GetEnumPlayer`/`GetFilterPlayer` — the target of the "Text Message" actions (7.6) |
| `natives/groups.ts` | **unit groups** (7.16): the `GroupEnum*` scans over the live sim (`EngineHooks.enumUnits`), `ForGroup`/`GetEnumUnit`/`FirstOfGroup`, membership, and the `Group*Order` mass orders — the GUI's "Pick every unit in \<region\> matching \<condition\>" |
| `natives/items.ts` | **items** (7.18): `CreateItem`, the inventory family (`UnitAddItem`/`ById`/`ToSlotById`, `UnitRemoveItem`, `UnitItemInSlot`, `UnitHasItem`), drop/give/use, charges + item-type queries, `EnumItemsInRect`, and `ChooseRandomItem(Ex)` — an `item` handle is one entity whether it lies on the ground or sits in a pack |
| `natives/destructables.ts` | **destructibles** (7.27): the `destructable` handle over the map's own `war3map.doo` records — life (`Kill`/`DestructableRestoreLife`/`Set`/`GetLife`/`MaxLife`), animation, `Remove`/`Show`, identity, `EnumDestructablesInRect`. `CreateDestructable(Z)` **adopts** the record already standing at those coordinates rather than making a second one. There is no gate native: `ModifyGateBJ` is blizzard.j riding on life + animation, so implementing those lights up the whole GUI gate vocabulary |
| `natives/dialogs.ts` | **dialogs + the game-over path** (7.19): `DialogCreate`/`SetMessage`/`AddButton`/`AddQuitButton`/`Display`, the dialog-button events (`TriggerRegisterDialogButtonEvent` → `GetClickedButton`/`GetClickedDialog`), `EndGame`/`PauseGame`/`IsNo{Victory,Defeat}Cheat`, and `CreateSoundFromLabel`+`StartSound` (which is where the victory/defeat sting comes from). This is the melee **victory/defeat screen** — see 7.19 |
| `natives/leaderboard.ts` | **leaderboards** (7.19): the whole `Leaderboard*` family (create/display/assign-to-player, rows keyed by player, sort by value/player/label, style + colours) — the ~25 natives the entire GUI leaderboard surface rides on |
| `natives/timerdialog.ts` | **timer dialogs** (7.21): the countdown windows (`CreateTimerDialog` + its setters). A `timerdialog` holds **no clock** — it is a *view onto a `timer`*, read live each frame, which is why the melee library can build the window at init and start the timer two minutes later |
| `natives/vision.ts` | **alliances + BOTH fogs** (7.22). Three families that all answer *"what can a player see"*, kept in one file precisely because the thing most likely to go wrong is confusing the two fogs: **alliances** (`SetPlayerAlliance`/`GetPlayerAlliance`/`CripplePlayer` — a directed per-pair matrix, `src/sim/alliances.ts`), the **fog of war** (`CreateFogModifier*`/`FogModifierStart`/`Stop`/`Destroy`, `SetFogState*`, `FogEnable`/`FogMaskEnable` → the `VisionMap`), and the **terrain haze** (`SetTerrainFogEx`/`ResetTerrainFog` → `scene.distFog`), which is not fog of war at all |
| `natives/effects.ts` | **special effects** (7.26 — issue #68): `AddSpecialEffect[Loc]` / `AddSpecialEffectTarget` / `DestroyEffect` — the four natives that let a trigger put a MODEL in the world. An `effect` is **persistent** (Birth → looping Stand → Death on destroy — and, for a model with NO Death clip, which is most one-shot art, `DestroyEffect` *finishes the current animation*, jassdoc's words: that is what makes the create-and-destroy-on-the-next-line idiom play at all, e.g. Bleach vs One Piece's recipe glow `AIemTarget.mdl`; `MapViewerScene.endSpecialFx`), so unlike the sim's fire-and-forget spell art its lifetime belongs to the script — the handle is what a map holds on to and destroys a minute later. The renderer side (`MapViewerScene.specialFx`) shares the buff-art machinery, `attachmentNode` included: an `effect` on a unit **is** a buff's `Targetart` on screen, so it rides the unit's animated node the same way. **Not** the weather family next door, which is a particle emitter. Its phase lives in `src/render/specialFxClock.ts` — see 7.26b: an effect ages on the GAME's clock, because an mdx instance only animates on the frames the scene draws it |
| `natives/weather.ts` | **weather** (7.23): `AddWeatherEffect` / `EnableWeatherEffect` / `RemoveWeatherEffect` — the map's rain, snow, fog, light-rays and wind. Three natives in front of a particle emitter (`src/data/weather.ts` reads `TerrainArt\Weather.slk`; `src/render/weather.ts` draws it). Same "created, not started" shape as the fog modifiers: `AddWeatherEffect` leaves the effect **disabled**, and the editor emits `EnableWeatherEffect(we, true)` on the very next line |
| `natives/camera.ts` | **cameras** (7.24): the `camerasetup` handle (a saved SHOT — a bag of camera FIELDS plus a destination, which is what the World Editor's camera tool compiles to) and the whole move family that applies one — `CameraSetupApply*`, `SetCameraField`, `PanCameraTo*`, `SetCameraTargetController`, `SetCameraRotateMode`, `CameraSet*Noise`, `ResetToGameCamera`. There is **one** camera in WC3 and one here: an apply is a set of blends over the game camera (`src/render/scriptCamera.ts`). The units are asymmetric and blizzard.j proves it — every SETTER takes degrees, `GetCameraField` returns **radians** |
| `natives/cinematic.ts` | **cinematics** (7.24): everything the player sees around the shot — the letterbox (`ShowInterface`) + `EnableUserControl` + `EnableDawnDusk` + `SetGameSpeed` + a real `SetRandomSeed` (the checklist `CinematicModeBJ` fans out into), the **fade** (the 7 `SetCineFilter*` natives, committed by `DisplayCineFilter`), the **transmission** (`SetCinematicScene` — portrait + speaker + subtitle), and `PingMinimap[Ex]`. **No `…BJ` is registered here** — see the note under the coverage table |
| `natives/multiboard.ts` | **multiboards** (7.22): the grid scoreboard (`CreateMultiboard`, row/column counts, the `…Items…` plural setters and the `…Item…` singular ones). A cell is addressed **(row, column)** by the native and **(col, row)**, 1-based, by every BJ — Blizzard does the swap. A `multiboarditem` handle is **borrowed**, not owned (`MultiboardGetItem` … `MultiboardReleaseItem`), so it is a cursor into the board, never a copy of the cell |
| `natives/sound.ts` | **sounds + music** (7.20): the `sound` handle family (`CreateSound`/`FromLabel`, `SetSoundParamsFromLabel`, the `SetSound*` setters, `StartSound`/`StopSound`/`AttachSoundToUnit`/`KillSoundWhenDone`), the 8 `volumegroup`s, and the music interface (`SetMapMusic`/`PlayMusic`/`PlayThematicMusic`). A `sound` is a **configured playback object**, not a clip — the natives mostly mutate a `SoundObj`, and only Start/Stop reach the engine (`SoundBoard`) |
| `natives/melee.ts` | **what blizzard.j's `Melee*` library stands on** (7.3): `GetPlayerSlotState`/`GetPlayerRace` (in config.ts), `VersionGet`, `IsMapFlagSet`, `Set/GetFloatGameState` (the 08:00 clock), `SetCameraPosition`, the tech/hero caps, `GetPlayerStructureCount`/`GetPlayerTypedUnitCount` (who has lost), `GetResourceAmount`/`CreateBlightedGoldmine` (the gold-mine fiction) + explicit no-ops for what we don't model (AI scripts, blight, preloading) |
| `natives/region.ts` | **rects / regions / locations**: `Rect`(+ `gg_rct_*`), `GetRect*`, `CreateRegion`/`RegionAddRect`, `Location`/`GetLocationX/Y` — the geometry the enter/leave-region pump tests against (7.4b) |
| `natives/text.ts` | **text actions + logic** (7.6): on-screen messages (`DisplayText…`/`ClearTextMessages`), **floating text** (`CreateTextTag`…), names (`GetPlayerName`/`GetUnitName`/`GetObjectName`), `StringHash`, localization |
| `wts.ts` | `parseWts` — the map's `war3map.wts` trigger-string table (resolves `TRIGSTR_nnn` placeholders to authored text) |
| `natives/index.ts` | registry: enum constructors (`Convert*`) + utility natives (`I2S`, `GetRandomInt`, the MathAPI, env no-ops); calls the group registrars |
| `headless.ts` | engine-free entry: `buildInterpreter(sources, { wts })` for tests/tooling |
| `index.ts` | **app-facing** loader: reads `common.j`/`blizzard.j`/`war3map.j`/`war3map.wts` via the VFS, runs `config()` (+ `main()` with display hooks) |

**Never hard-crash the map.** An unimplemented native falls back to a typed default from its `common.j` return type;
a missing function/variable logs once and returns null; runaway loops/recursion are capped. This is why a map that
uses natives we haven't written yet still runs as far as it can.

---

## The issue #33 vision bug — fixed

**Symptom:** on non-melee (custom) maps the whole map was fogged — you couldn't even see your own units.

**Cause:** `startCustom` seeded **no owned units** into the sim, and `updateVision` only reveals around the local
team's units — so nothing lifted the fog. The map's pre-placed player units rendered (the viewer draws
`war3mapUnits.doo`) but were neither owned nor simulated.

**Fix (`src/render/mapViewer.ts` `startCustom` + `src/game/rts.ts`):** adopt each pre-placed **player** unit
(owner 0–11) as an **owned, simulated** unit — reusing the viewer's already-rendered `.doo` instance (the same
instance-adoption `trySeed` does for creeps, so no double render). Teams come from `teamOf(owner)`, so the local
player's units share the local team and lift the fog; other slots' units exist too (world stays alive) but stay
fogged like any other player's. A seeding **gate** (`enableSeeding`) makes `trySeed` wait until start setup has
configured owners/teams, so no unit is adopted with stale data.

Verified live on WarChasers (`?dev` + agent-browser): local player owns its selector wisp, fog is lit around it and
black beyond; `config()` ran on the real script (5 players, 5 start locations); 278 player units seeded owned. Melee
(Echo Isles) unchanged: town hall + 5 workers + 91 creeps, fog correct.

> The live `startCustom` runs the map's `config()` **and `main()`** through the interpreter (`runMapScript`, with
> display-only hooks) — see 7.6 below. That fires the map's init triggers, so its welcome text now shows in the HUD.

### Custom-vs-melee behaviour — known differences

Because custom-map units are **adopted** (we reuse the viewer's pre-rendered `war3mapUnits.doo` widget) rather than
freshly spawned like the melee roster, a few behaviours differ. Watch for these when a custom map misbehaves:

- **Walk/attack animations must drive the SAME widget object.** The adopted instance is still a mdx-m3-viewer
  `Widget` in `map.units`, so the viewer's `Widget.update()` auto-plays a *Stand* clip every frame unless we set
  `state = WidgetState.WALK` on **that widget object**. `RtsController.addUnit` builds a *fresh* `{instance, state}`
  wrapper for its entry (correct for melee units, whose instances aren't viewer widgets), so `seedPlayerUnit` must
  re-point `entry.unit` at the original `map.units` widget — else state writes miss and adopted units freeze in
  Stand (walk never loops). **Fixed** (`rts.ts seedPlayerUnit`); this is exactly how the creep seed already worked.
- **`.doo` per-unit HP fraction / mana / hero level are not applied** — adopted units seed at full HP / default mana
  / `def.level` (not the editor's placed values). Minor; refine when it matters.
- **Custom maps now run their own script live** — `main()` fires the init triggers (text/quests, `bj_FORCE_*`,
  `SetPlayerState` resources), the runtime pumps live (timers + region + death/damage/attacked events — 7.4b/c), and
  trigger `CreateUnit`/`RemoveUnit`/resource/unit-state/unit-mutation actions land. What's still missing is per-*effect*
  breadth: only the natives we've wired mutate the game (see the effect tables in 7.7 / 7.13 below) — an unwired action
  no-ops. `pnpm jass:coverage` is the live list of which natives that still is.

---

## Verifying (do this after any trigger change)

- **`pnpm jass:test`** — compiles the pure interpreter (`tools/tsconfig.jass.json` → CJS in `.jass-build/`) and runs
  `tools/tests/jass-corpus-test.cjs`:
  - **7.0** every `war3map.j` (+ common.j/blizzard.j) parses with zero errors — permanent regression gate.
  - **7.1** `config()` start-locations == `war3map.w3i` on PlunderIsle (2) and WarChasers (5).
  - **7.2** `CreateAllUnits()` count == `war3mapUnits.doo` (PlunderIsle 82==82; WarChasers ~321 vs 334, diff = units
    the map spawns from triggers / non-unit `.doo` entries — expected until 7.4).
- **`pnpm jass:coverage`** — `tools/native-coverage.mjs`: of common.j's 1160 natives, **335 are used** across the 165
  bundled maps; prints them ranked by #maps, with a `✓` for the ones we've implemented. Pick the next batch from the
  top of the unimplemented list.
- **Live** (custom-map behaviour): drive the app per the `live-browser-testing` workflow (temp `?dev=` auto-mount +
  `agent-browser`), load a scenario map, confirm your own units are visible and fog behaves.

Reads only the developer's own local install (`Warcraft III/` is gitignored; we ship zero Blizzard assets).

---

## Sources

- **The real MPQs** — `Scripts\common.j` / `Scripts\blizzard.j` are the authority for exact native signatures and BJ
  behaviour. Always verify against them (`AGENTS.md` prime directive).
- **[world-editor-tutorials.thehelper.net](https://world-editor-tutorials.thehelper.net/triggers.php)** — the most
  complete catalogue of how GUI triggers behave (events/conditions/actions), the reference the issue points at for
  interpreting trigger semantics (floating text, regions, etc.). Indexed in [`REFERENCES.md`](REFERENCES.md).
- **[W3X file format spec](https://867380699.github.io/blog/2019/05/09/W3X_Files_Format)** — the binary layout of the
  files inside a map archive (`war3map.j`/`.wtg`/`.wct`/`.w3i`/`war3mapUnits.doo`).
- **Warsmash** (open-source Java WC3 engine) — study its JASS handling for *behaviour*, never lift its GPL code.
- **[JASS scripting references](REFERENCES.md#jass-scripting-references)** — the JASS Manual BNF (grammar) + Jassbot
  (native lookup).

## The event runtime (7.4a — done, headless)

WC3 triggers are **Event-Condition-Action**: a script `CreateTrigger`s, registers it on an event
(`TriggerRegister*Event`), and adds conditions/actions; when the event fires the engine sets thread-local **event
responses** (`GetTriggerUnit`, `GetEnteringUnit`, `GetExpiredTimer`, …) the actions read. Built:

- **`src/jass/natives/events.ts`** — trigger objects, `Condition`/`Filter`/`And`/`Or`/`Not`, the event **registration**
  natives (recorded into `runtime.triggerRegs`, tagged by an internal `kind`), the event **response** readers, and
  **timers** (`CreateTimer`/`TimerStart`/`PauseTimer`/`GetExpiredTimer`/…).
- **`src/jass/interpreter.ts`** — the **firing** engine: `fireTrigger(trig, responses)` (push responses → eval
  conditions → run actions → pop), `advanceTime(dt)` (pump timers → run handler code + fire `timerExpire` triggers,
  periodic re-arm), and a general `fireEvent(kind, responses, matcher)` the sim bridge will call for
  enter-region / unit-death / … Registration lives in natives, firing on the interpreter (it needs the eval loop).

Verified (`pnpm jass:test` §7.4): a periodic 1s timer fires its trigger exactly 3× over 3.5s with the correct
`GetExpiredTimer`, and a one-shot timer fires exactly once regardless of elapsed time.

## Text logic + text actions (7.6 — done, live)

The GUI's **"Text Message"** and **"Floating Text"** actions plus the **string functions** they build messages from.
This is the first trigger subsystem wired all the way to the screen — the map's own init triggers now put text in
the HUD. Built:

- **`src/jass/natives/text.ts`** — the two "text" families:
  - **Text actions:** on-screen messages (`DisplayTextToPlayer`/`DisplayTimedTextToPlayer`/`ClearTextMessages`) via
    the `displayText`/`clearText` engine hooks; **floating text** (`CreateTextTag` + all its setters) stored as live
    `TextTagObj`s in `runtime.textTags` for a renderer to poll (not push-emitted per setter — the BJ helpers set text
    *before* position, so an eager emit would snapshot the tag mid-configuration).
  - **Text logic:** names (`GetPlayerName`/`SetPlayerName`, `GetUnitName`/`GetObjectName` via the
    `unitName`/`objectName` data hooks; `GetHeroProperName` is the name the hero DREW from its Proper Names,
    `heroProperName`, which a map may use as a random-name pool), a real 32-bit `StringHash` (FNV-1a), and identity `GetLocalizedString`/`Hotkey`.
- **`src/jass/natives/forces.ts`** — **forces** (player groups) are a prerequisite: the GUI "Game - Display text"
  action compiles to `DisplayTextToForce(GetPlayersAll(), msg)`, and blizzard.j gates every force-targeted text helper
  on `IsPlayerInForce(GetLocalPlayer(), toForce)`. Once `CreateForce`/`ForceEnumPlayers`/`ForForce`/… exist,
  blizzard.j's own `InitBlizzardGlobals` populates `bj_FORCE_ALL_PLAYERS`/`bj_FORCE_PLAYER[]` for free.
  A `ForceEnum*` walks the SEATED players (computers, neutral/rescuable ones and leavers too) and never an
  empty chair (`enumSlots`).
- **`src/jass/wts.ts`** — `parseWts`: the World Editor doesn't inline authored strings, it emits `TRIGSTR_nnn`
  placeholders and ships the text in `war3map.wts`. `Runtime.resolveTrigStr` swaps them in at the interpreter's
  string-literal choke point, so `"TRIGSTR_019"` renders as *"The gates have been opened…"*.
- **`src/render/mapViewer.ts`** — `runMapScript()` runs `config()` **+ `main()`** with **display-only hooks** (no
  `createUnit`, so unit placement still comes from `.doo` adoption — 7.2b unchanged). `main()` → `InitBlizzard` →
  `RunInitializationTriggers` fires the map's "Map Initialization" triggers, so welcome/quest text appears.
- **`src/ui/hud.ts`** — a WC3-style message log in the upper-left; `formatColorCodes` honours `|cAARRGGBB…|r` colour
  runs and `|n` breaks.

Verified (`pnpm jass:test` §7.5): `DisplayTextToForce`/timed reach the local player through `bj_FORCE_ALL_PLAYERS`,
`ClearTextMessagesBJ` clears once, `CreateTextTagLocBJ` builds a tag (size→height 0.023), `SubStringBJ`/`GetPlayerName`/
`StringHashBJ` return the right values — all through the **real** blizzard.j BJs. Verified **live** on WarChasers: its
welcome line + four `|cff32cd32HINT|r` hints render in the HUD from the map's own init triggers (296 trigger
registrations, 19 timers, 374 unit rows recorded; `main()` runs in ~100 ms; no duplicate units).

## The live event pump (7.4b — done, live)

`main()` registers triggers on events during init, but nothing fires them until the sim raises those events. The pump
lives in **`src/render/mapViewer.ts` `pumpMapScript(dt)`**, called from the frame loop each (non-paused) sim step:

- **Timers:** `interp.advanceTime(dt)` (already built in 7.4a) — `TimerStart` handlers + `TriggerRegisterTimerExpireEvent`.
- **Enter/leave region:** `interp.pumpRegions(unitSnapshots)`. The GUI "Unit enters (region)" action compiles to
  `TriggerRegisterEnterRectSimple(trig, gg_rct_X)`, so **`src/jass/natives/region.ts`** implements `Rect` (+ the
  `gg_rct_*` geometry `CreateRegions()` builds in `main()`) and **`Interpreter.pumpRegions`** diffs, each tick, the set
  of units inside every registered rect against last tick — firing the trigger on a crossing with `GetTriggerUnit` /
  `GetEnteringUnit` / `GetLeavingUnit` set (units already inside at registration seed a silent baseline, matching WC3).
  Sim units aren't interpreter-created (they're `.doo`-adopted), so `Runtime.unitForSim` mints a stable `unit` handle
  per sim id, kept live so `GetUnitX`/`GetOwningPlayer` read the current value.
  A unit that comes INTO BEING enters the regions it stands in at once, not at the end of the tick: a script's
  `CreateUnit` crosses before it returns and runs the registration's FILTER there (`enterRegionsNow`), and the engine's own newborns (a founded
  building, a trained unit) enter at the TOP of the pump, ahead of their order and construct events (`enterNewUnits`).
  Unit indexers are built on that event, and a map that hides or orders a unit on the line after creating it finds
  it unindexed otherwise (W3Champions' Castle Fight; docs/map-compatibility.md). The trigger's own CONDITIONS AND
  ACTIONS wait for the creating thread to let go (`fireBirthCrossings`): Test of Balance marks a giant with
  `SetUnitUserData` and raises a boss's life on the lines after `CreateUnit`, and its enter trigger reads the one and
  heals the other. Run inside the call, every day-7 boss walked in 1000 life short.
- **Death + combat** (7.4c): the sim records an event snapshot (victim/killer, target/source, attacked/attacker) at the
  moment it happens — `kill()`, `landDamage()`, the attack-swing commit — but **only** for the kinds the loaded script
  actually registers (`captureDeaths`/`captureDamage`/`captureAttacks`, which `runMapScript` sets by scanning the regs;
  so a map that doesn't listen — or melee — pays nothing). Each tick `pumpMapScript` drains and dispatches them:
  - `interp.pumpUnitDeaths` — `TriggerRegisterDeathEvent` (a specific unit), `EVENT_UNIT_DEATH` (53), and the common
    `EVENT_PLAYER_UNIT_DEATH` (20, per player) matched by the victim's owner → `GetDyingUnit`/`GetKillingUnit`.
  - `interp.pumpDamageEvents` — `EVENT_UNIT_DAMAGED` (52, per unit) → `GetEventDamage`/`GetEventDamageSource`.
  - `interp.pumpAttackEvents` — `EVENT_UNIT_ATTACKED` (62) + `EVENT_PLAYER_UNIT_ATTACKED` (18) → `GetAttacker`.
  All route through one `dispatchToRegs(responses, matcher)` helper (unit/owner/enum/filter matching factored out).
- **Show Regions** (HUD debug button, bottom of the cheat stack): outlines every `gg_rct_*` on the terrain with its
  name centred inside — for eyeballing where the enter/leave triggers fire.

Verified (`pnpm jass:test` §7.6/§7.10/§7.11): enter fires on each cross-in and NOT for a unit already inside; leave fires
once; a death fires the owner-matched `EVENT_PLAYER_UNIT_DEATH` (not another player's); `EVENT_UNIT_DAMAGED` fires only
for the struck unit with `GetEventDamage`/`GetEventDamageSource` correct; `EVENT_PLAYER_UNIT_ATTACKED` fires for the
owner-matched attack with `GetAttacker`. Verified **live**: the wisp on WarChasers' Archer pedestal fires its trigger;
killing a unit in ExtremeCandyWar fired 7 death handlers; two hostile units auto-fighting produced 17 attack events →
90 attack-trigger fires, and 30 damage events (amount + source resolved).

## Live unit creation / removal (7.2b — done live, base-game types)

A trigger's `CreateUnit` now puts a **real** unit on the map, and `RemoveUnit`/`KillUnit` take it off. Built in
**`src/render/mapViewer.ts`** + the sim/RTS layer:

- **`createUnit` hook** (`authority.createScriptUnit` in `src/game/jassHooks.ts` → `RtsController.createScriptUnit` in
  `src/game/rts.ts`) — resolves the rawcode in our `UnitRegistry` and creates the **sim** unit at once, under an id from
  `RtsController.reserveUnitId()`, because JASS needs the unit handle *synchronously* and the next statement may order
  or configure it. JASS facing (degrees) → sim radians. The unit's BODY is queued (`scriptSpawns`) and the renderer
  loads the model and attaches it when it drains the queue (`drainScriptSpawns`); a headless host never drains.
- **The record-only gate** — the crux of not double-placing pre-placed units. `Runtime.recordOnlySpawnFns`
  (`src/jass/runtime.ts`) names `CreateAllUnits`, and while a call to it is on the stack (`spawnSuppressed`) a
  `CreateUnit` records its `JassUnit` row and binds the handle to the unit already standing there
  (`findPlacedUnit`) instead of spawning — the `.doo` adoption still owns pre-placed units. The gate is scoped to the
  CALL, not to `main()`, so the melee init's starting units (also created inside `main()`) spawn for real; a map with no
  `.doo` units drops the gate and lets the script place them (`src/jass/index.ts`).
- **`RemoveUnit`/`KillUnit`** — `SimWorld.removeUnit` (no death/corpse) and `killUnit` (death anim + corpse), reconciled
  to the render side by the existing `drainRemovals`/`drainDeaths` → `onRemove`/`onDeath` path.

Verified **live** on WarChasers: trigger-spawned base units (2 footmen + a Paladin hero) render with HP/mana bars,
selection rings, and team colour; driving the wisp onto the Archer region `RemoveUnit`'d it (count −1).

## Custom object data (7.2c/7.2d/7.2e — done live: units + abilities + items)

Custom maps define their own types in the object-data files: a *custom* table (a NEW 4-char id based on a base-game
type + field overrides) and an *original* table (overrides on a base type in place). Our registries only ship the
base-game types, so custom rawcodes weren't found. Built in **`src/data/objectData.ts`** + per-map overlays on
`UnitRegistry`/`AbilityRegistry`/`ItemRegistry` (a `custom` map that `get()` checks first; `clearCustom()` on map change
so no map leaks into the next — `ItemRegistry` also rebuilds its random-drop `byLevel` index). `mapViewer
.loadMapObjectData()` runs all three at the top of `startCustom`.

- **Units — `applyMapUnitData(registry, w3u, wts)`** parses `war3map.w3u` (mdx-m3-viewer `War3MapW3u`), clones the base
  `UnitDef`, applies overrides, installs it. Field codes are 4-char META ids (`umdl`=model, `unam`=name, `uhpm`=HP,
  `uabi`/`uhab`=abilities, …) mapped to `UnitDef` fields **directly** — few fields, none level-indexed — verified
  against `Units\UnitMetaData.slk`. Unmapped codes inherit from the base (safe).
- **Abilities — `applyMapAbilityData(registry, w3a, abilityMeta, wts)`** parses `war3map.w3a` with the level/variation
  parser (`War3MapW3d`, `useOptionalInts=true`). Abilities are level-indexed (a value per rank) and their DataA..DataI
  columns use **per-ability** field codes (`Hhb1` = Holy Light's heal, `Ocr1` = Critical Strike's chance), so the
  mapping is **meta-driven**: every override is routed through `Units\AbilityMetaData.slk` — its `field` column names
  the target (`Area`, `Cool`, `Data`, …) and `data` gives the DataA..I slot (1–9); the modification's `levelOrVariation`
  is the rank. The clone keeps the base's **`code`** (the sim's dispatch key), so a custom "Super Holy Light" still runs
  Holy Light's behaviour with the overridden numbers.
- **Items — `applyMapItemData(registry, w3t, wts)`** parses `war3map.w3t` (flat, no level data — reuses `War3MapW3u`),
  clones the base `ItemDef`, and applies overrides via a direct code map (`unam`=name, `iabi`=granted abilities,
  `icla`=class, `igol`=gold, `iusa`=usable, …). Items have no MetaData SLK, so — as with units — the codes map directly.
  An item's *behaviour* rides on the abilities it carries (`iabi` → dispatched off each ability's `code`), so a custom
  item works as long as those base abilities are known.

None of these four touches the tech GRAPH — what a building *trains, sells, researches, builds or upgrades into* is a
fifth overlay, on `TechRegistry`, and it is what a custom map's command card is actually drawn from. See **7.2f** below.

Verified (`pnpm jass:test` §7.7/§7.8/§7.9): WarChasers' `EC12` → Shandris model + wts name + inherited `isHero`;
ExtremeCandyWar's `A000` ability inherits its base `code` + level-1 `area == 425` + `Oar1` DataA → `data[0]`; its `I000`
item resolves to "Kael's Will" (Artifact, grants ability `AIda`, usable). Verified **live**: the Archer pedestal spawns
the real Shandris-model hero (screenshots); the custom ability + item both resolve in-browser with the right fields.
(Names/tooltips resolve `TRIGSTR_` refs via `war3map.wts`.)

## The map's own tech tree (7.2f — done, live)

The four loaders above answer *what a custom type IS*. They do not answer **what a building OFFERS** — and that is a
separate graph. Every one of `Trains`, `Sellunits`, `Sellitems`, `Makeitems`, `Researches`, `Builds`, `Upgrade`,
`Requires`, `DependencyOr` and `Revive` lives in the per-race **Profile** INI (`UnitMetaData.slk`'s `slk` column says
so for all of them), which is exactly what `src/data/techtree.ts` reads from the install and exactly what a map's
object data overrides. `TechRegistry` had no per-map overlay, so a custom map's building answered "trains nothing,
sells nothing" and `buildCommandCard` drew an empty card.

**`applyMapTechData(tech, {w3u, w3t, w3a, w3q}, wts)`** (bottom of `src/data/objectData.ts`) closes it. One call over
all four files, because **one graph covers all four id spaces** — units and items share `ureq`/`urq1..8`/`urqa`/`urqc`
(`ureq` carries `useitem=1` as well as `useunit=1`), abilities use `areq`, upgrades `greq`. The rules that are easy to
get wrong, and are pinned by the test:

- **A custom object is ALWAYS installed, even when it overrides no tech field.** A clone inherits nothing it is not
  given, so a map that merely renames a Tavern would otherwise lose its eight heroes. An *original*-table object is
  installed only when it actually says something tech-shaped, so a map retuning a Footman's damage doesn't fill the
  overlay with copies.
- **An empty string is a VALUE, not an absence.** Clearing a field in the object editor is how a map says "no
  requirements at all" — the tester clears `ureq`/`urq1`/`urq2` on every Tavern hero (so you can buy one with no altar)
  and `greq` on all 88 of its upgrades.
- **An upgrade's `Requires` is tiered by LEVEL and the level rides `levelOrVariation`**, 1-based, so the tier index is
  `level - 1` (`Requires` gates level 1, `Requires1` gates level 2). Verified against the tester's own `.w3q`, which
  clears `greq` at lvl 2 *and* lvl 3 on exactly the three-level Blacksmith upgrades and at lvl 1 on the single-level ones.
- **`Requirescount` only GROWS the ladder.** The tiers arrive as their own fields and a tier the map doesn't mention
  keeps what the base type had — WC3 stores the whole ladder, not a diff.
- **The overlay must RE-INDEX.** `TechRegistry.satisfies()` is derived from `Upgrade`/`DependencyOr`, so a map's own
  tier chain (`h02X → h02Y`) has to answer for its parent — and must stop answering the moment `clearCustom()` runs.

Two hard-coded tables the same map walked into, fixed alongside because they are the same bug (map data that never
reaches an install-derived list):

- **A ware's SHELF.** `usma`/`usrg`/`usst` (a unit's `stockMax`/`stockRegen`/`stockStart`) and `isto`/`istr`/`isst`
  (an item's) had no setters in `objectData.ts`, so a map that stocks its own shop — the tester sets `usrg` on 642
  types and `istr` on 273 items — got the stock schedule of whatever it cloned from.
- **A worker is not a list of five ids.** WC3 keeps no register of worker types: gathering is an ABILITY (`Ahar`,
  `Aaha`, `Ahrl`, `Awha`), and a unit that lists one in its `abilList` gathers — which is why the Object Editor's whole
  recipe for "my map's own worker" is to put `Ahar` on something. `WORKERS[def.id]` missed every custom builder, and
  since `SelectionInfo.isWorker` is `!!u.worker` the visible half was that the tester's four builders had **no Build
  button at all**. Now keyed off the ability code as well (`workerProfileFor`, `src/data/races.ts`), with the alias
  resolved to its base code first so a map's `A000`-based-on-`Ahar` still counts.
- **A resource DEPOT is not a list of thirteen ids either**, and it is the same ability trick one step along:
  **`Artn`** ("Return Resources"), whose two Data columns (`Rtn1`/`Rtn2` in `AbilityMetaData.slk`) **are** the two
  flags the sim already keeps. The game ships exactly three aliases of it and the whole rule is in that table:
  `Argl` "Return (Gold & Lumber)" (1,1) on the human and orc halls, `Arlm` "Return (Lumber)" (0,1) on the Lumber Mill,
  the **War Mill**, the **Graveyard**, the Necropolis chain and the Tree chain, and `Argd` "Return (Gold)" (1,0) which
  nothing stock carries. So WTii's Unit Tester's own `htow`-based hall (`h02X`) now takes deposits — it inherits
  `Argl` the way it inherits its model — and two holes in the STOCK data close with it: `ofor` and `ugrv` were not in
  the old id set, so orc and undead lumber had to be walked all the way back to the hall. **One deliberate departure
  from the data:** a `TownHall`-classified building takes GOLD even when its `Artn` row says lumber-only, because the
  Necropolis and Tree chains carry only `Arlm` — in the real game neither race's gold ever leaves the mine, and we
  model the night elf's version but not the undead's ("we do not model a Haunted Gold Mine", `world.ts`), so our
  acolytes shuttle it and need somewhere to put it. Drop that clause when the Haunted Gold Mine lands.

Verified (`pnpm sim:test` §map-tech) on w3u/w3q blobs built in the test rather than read off disk, so it runs on any
machine. Verified **live** on the tester map and on Echo Isles for the no-regression half — see the 7.2f row.

### …and three rules the MAP decides that we were deciding for it (7.2g)

Reported against the real client once 7.2f made the tester's buildings clickable:

- **Only a building that TRAINS takes a rally point.** `TechRegistry.producesUnits` is `Trains` and nothing else —
  `Sellunits` is a different field and a different thing. WC3 puts no Set Rally Point on a Tavern, a Mercenary Camp, a
  Goblin Laboratory or a Shipyard, and on the tester the only buildings the real client rallies are its altars. One
  rule in one place because two callers derive `BuildingState.producesUnits` from it (birth and upgrade) and they must
  never disagree. Two consequences beyond the button: a 12-ware shop fills the 4×3 card exactly, and reserving (3,1)
  for a rally cost it a ware; and a hired unit is no longer WALKED anywhere — `applyRally` is now gated on
  `SimWorld.acceptsRally`, which matters because this map teleports every bought unit into an arena the moment it
  enters the shop's region, and a unit still carrying a move order walked straight back out.
- **A map can CLEAR a building's ground texture** — `uubs` (unitUI `uberSplat`). An emptied field is a value, not an
  absence: "this building scars no ground". The tester empties it on all 111 of its buildings and every one was
  drawing the Human Farm's `HSMA` foundation ring on the grass underneath.
- **The creep camps needed nothing new, and that is the point.** The whole map is enter-region driven — 48
  `TriggerRegisterEnterRectSimple` — and a "Creep - …" shop works by selling a marker unit that is BORN inside
  `gg_rct_Kill_Trained_Creep_Units`: one trigger explodes it, another matches its type and builds the real camp at its
  own three rects with `CreateNUnitsAtLoc` under `PLAYER_NEUTRAL_AGGRESSIVE`. `pumpRegions` already counts a unit
  created inside a watched rect as entering it (it is absent from the previous membership set), so the mechanic came
  alive the moment 7.2f gave the shop a card. It is now the sharpest end-to-end check the trigger engine has, and it
  is worth knowing WHY it was silent in testing before that: **`mapScene().mapScript = null` — the camera-freeing move
  in the `live-browser-testing` memory — switches off the entire trigger pump.** Freeze the camera through
  `scriptCam`/`cinematic` instead when what you are testing is a trigger.

## Trigger effects that land (7.7 — done, live)

Firing a trigger is only half the loop — its *actions* have to change the game. The action natives route through
`EngineHooks` to the sim (`mapViewer.textHooks()`); the ones wired so far:

| Native(s) | Effect |
|---|---|
| `SetPlayerState` / `GetPlayerState` (+ the `AdjustPlayerStateBJ` / `SetPlayerStateBJ` family, which ride on them) | player **gold / lumber** ↔ `SimWorld.stashOf`; **food cap/used** read from `rts.foodFor` (derived, read-only) |
| `SetUnitState` / `GetUnitState` | unit **life / max-life / mana / max-mana** on the sim unit |
| `CreateUnit` / `RemoveUnit` / `KillUnit` | spawn / drop / slay a real sim+render unit (7.2b) |
| `DisplayTextTo…` / `ClearTextMessages` / `CreateTextTag` | HUD message log / floating text (7.6) |

Because the HUD reads `stashFor(localPlayer)` live, a `SetPlayerState` write shows up in the resource bar next frame —
no extra plumbing. Verified (`pnpm jass:test` §7.12): `SetPlayerState` + `AdjustPlayerStateBJ` + `SetPlayerStateBJ` +
`GetPlayerState` through the real BJs → gold 650, lumber 300. Verified **live**: ExtremeCandyWar's init triggers grant
300 starting gold to each player (custom maps used to sit at 0/0), and it ticks up as the map's income timer fires.

## Unit-mutation effects (7.13 — done, live)

The natives that make a trigger **visibly move / re-own / restyle a unit** — the second half of the 7.7 effect thread.
Each is a tiny bridge method; the sim already had most of the primitives (`teleportUnit`, `changeOwner`, per-unit
`facing`/`speed`). Built:

- **`src/jass/natives/world.ts`** — the effect natives, all routed through `EngineHooks`:
  - **Movement:** `SetUnitX`/`SetUnitY`/`SetUnitPosition`/`SetUnitPositionLoc` → `SimWorld.setUnitPosition`, and the unit
    stands EXACTLY at the point — never on a 32-unit cell centre, which is `teleportUnit`'s snap for a Blink and was what
    held Azeroth Grand Prix's carts (driven by nothing but `SetUnitPositionLoc` every 0.05 s, their speed read back off the
    distance covered) to half speed and stranded them at rest. Jassbot draws the line between the two families:
    `SetUnitX/Y` "ignores all pathing" and keeps the unit's orders; `SetUnitPosition[Loc]` respects the terrain (a refused
    point falls to the NEAREST legal point — a cart driven into a wall scrapes along it) and issues a `stop`. A STRUCTURE is
    never displaced and takes its pathing stamp along (`moveStamp`): Founders of the North puts every finished building back
    on its own spot to turn it, and its own stamp used to push it off. The frame's
    model sync runs AFTER the script pump (`RtsController.syncDrawn`), or a unit a trigger moves is drawn a step behind the
    camera that follows it. `tools/tests/sim-script-move-test.cjs`. `SetUnitFacing` (instant) / `SetUnitFacingTimed` (turns at the
    unit's turn rate) → `setUnitFacing`. JASS angles are **degrees**; the sim is radians (converted at the boundary).
  - **Ownership:** `SetUnitOwner` → `setUnitOwner` (owner **+ team**, so allegiance/vision follow) and, when `changeColor`,
    re-tints the team-coloured model parts. It also fires **`EVENT_PLAYER_UNIT_CHANGE_OWNER`** (id 270) synchronously via a
    new `NativeCtx.fireEvent`, with `GetChangingUnit`/`GetChangingUnitPrevOwner`/`GetTriggerPlayer` set (matched on the
    losing player — the common "any unit" registration covers every slot). `SetUnitColor` (previously a silent no-op — the
    hook was missing) now re-tints too.
  - **State:** `PauseUnit`/`IsUnitPaused` → a new `SimUnit.paused` flag gated in `tick` (no orders), `tickMovement` (halts),
    and the turning pass (freezes heading) — exactly like the `stunned` gate.
  - **Appearance (render-only, on `RtsController`):** `SetUnitScale` (Entry `baseScale`), `SetUnitVertexColor` (0–255 → 0–1
    model tint, re-applied over the fog-dim pass), `SetUnitFlyHeight` (sim altitude **and** the render Z lift),
    `SetUnitTimeScale` (animation rate).
  - **Speed/turn:** `SetUnitMoveSpeed` (sets `speed` **and** `baseSpeed`, else a slow/haste recompute would overwrite it),
    `SetUnitTurnSpeed`.
  - **Live `Get*`:** `GetUnitX`/`Y`/`Facing`/`MoveSpeed`/`FlyHeight` now prefer the **sim's live** value over the JASS
    handle's spawn-time field (a script-created unit's handle otherwise never updates as the unit moves).
- **`src/render/mapViewer.ts` `textHooks()`** — the bridge: sim mutators via `rts.simWorld`, render-only via `rts`
  (`setUnitScale`/`setUnitVertexColor`/`setUnitFlyHeight`/`setUnitTimeScale`/`setUnitTeamColor`). `SetUnitOwner` resolves
  the new team via `teamOf(player)`.

Verified (`pnpm jass:test` §7.13): a `CreateUnit`'d unit driven through the real `common.j`/`blizzard.j` — `SetUnitX/Y`
→ (512,256), `SetUnitFacing` → π, `SetUnitScale` → 1.5, `SetUnitVertexColor` 255,0,0,255 → [1,0,0,1], `SetUnitFlyHeight`
→ 200, `SetUnitMoveSpeed` → 400, `PauseUnit`+`IsUnitPaused` round-trip, `SetUnitOwner` → owner 5 + colour, and the
change-owner trigger fires once with `GetChangingUnitPrevOwner == Player(2)`; `Get*` read the live values back. Verified
**live** on Echo Isles (driven through the actual `EngineHooks`): a peasant scaled ×2.6 (giant), one tinted red, one
re-owned to player 1 so its team colour changes **and the food count drops 5/12 → 4/12** (ownership is real), the town
hall scaled up (screenshots).

## Trigger orders (7.14 — done, live)

The event bookend to the effects: a trigger tells a unit **what to do** (`IssueXOrder`) and reacts when **any** unit is
issued an order (`EVENT_..._ISSUED_ORDER`). This is the TD/spawn unlock — trigger-created units can now march and fight.
Built:

- **`src/jass/orders.ts`** — the order string↔id vocabulary (`ORDER_IDS`): the generic movement/attack orders keyed to
  the real engine constants (the 0x000D0000 block — `move` 851986, `attack` 851983, `smart` 851971, `stop` 851972,
  `patrol` 851990, `holdposition` 851993), so a GUI comparison (`GetIssuedOrderId() == OrderId("attack")`) *and* a
  hand-coded literal both match. **Ability orders carry the engine's ids too** (`src/jass/orderIds.ts`, generated from
  WurstStdlib2's `Orders.wurst`): `OrderId("blizzard")` is 852089 everywhere, and a hand-written or optimised script
  writes the NUMBER — DotA v6.77b AI issues orders by raw id over a thousand times and gates its AI on comparisons like
  `GetUnitCurrentOrder(u) < 852000`. Only a string the engine never numbered is minted one (above the engine's block).
  The inventory's orders have NO string (`SPECIAL_ORDERS`: 852008–852013 use slot 0–5, 852002–852007 drag to it), an
  id in rawcode range is an OBJECT (`IssueImmediateOrderById(barracks, 'hfoo')` trains; `IssueNeutralImmediateOrderById(
  player, shop, 'h06N')` buys on that player's behalf — `Authority.issueNeutralOrder`), and an ability order the unit
  has no ability for is REFUSED rather than degraded to a move. `OrderId` returns 0 for a string that is no order.
- **`src/jass/natives/world.ts`** — `Issue{Immediate,Point,Target}Order` (+ `ById` / `PointLoc` variants), routed through
  the bridge; `OrderId`/`String2OrderId`/`OrderId2String`/`GetUnitCurrentOrder`.
- **`src/game/rts.ts` `issueUnitOrder`** — maps a generic order id + target kind to the sim's existing `issue*` commands
  (point `attack`→`issueAttackMove`, `patrol`→`issuePatrol`, else `issueMove`; target `attack`→`issueAttack(force)`,
  smart-on-a-unit → `issueAttack` for enemies / `issueFollow` for allies; immediate `stop`/`holdposition`). Unlike the
  player `order()` path it does **not** gate on ownership — a trigger can command any unit.
- **Order events — captured in the sim, drained in the interpreter** (same shape as death/damage/attack, 7.4c). The
  crux: capture happens **only at explicit-order boundaries** — the `IssueXOrder` natives and the player command router
  (`order()` for move/attack/attack-move/patrol/follow, plus `stopSelected`/`holdSelected`) — **never** the sim's shared
  `issue*` methods, which the internal AI (auto-acquire, creep guard, retaliation) also calls. So auto-acquisition
  retargeting stays silent, matching WC3. `SimWorld.noteOrder` buffers (gated by `captureOrders`); `drainOrderEvents` +
  `Interpreter.pumpOrderEvents` dispatch to `EVENT_(PLAYER_)UNIT_ISSUED_ORDER` (38/75, no target), `_POINT_ORDER`
  (39/76), `_TARGET_ORDER` (40/77), with `GetIssuedOrderId`/`GetOrderPointX/Y`/`GetOrderPointLoc`/`GetOrderTargetUnit`.

Verified (`pnpm jass:test` §7.14): the issue natives reach the bridge with the right id + kind + point/target
(`IssuePointOrder("attack",512,256)` → 851983/point, `IssueTargetOrder("smart",tgt)` → 851971/target, `stop` → 851972/
immediate); `OrderId("move")==851986`, `OrderId2String(851983)=="attack"`, `GetUnitCurrentOrder` live; and the events
dispatch owner-matched — `ISSUED_POINT_ORDER` fires only for the owning player with `GetIssuedOrderId==851983` /
`GetOrderPointX==640`, `ISSUED_TARGET_ORDER` fires once with `GetOrderTargetUnit` the right unit. Verified **live** on
Echo Isles: a trigger `IssuePointOrder` marched a 5-peasant squad across the map in formation (idle → move 851986 →
attack-move 851983, positions advancing ~2100 units), then `PauseUnit` froze them mid-stride (screenshots).

## Trigger threads — waits (7.15 — done, live)

The GUI's **"Wait"** action, and the biggest *correctness* hole in the engine: not a missing feature but a
**mis-executing** one. A WC3 trigger's actions run on a **thread** that `TriggerSleepAction` can suspend mid-way; the
engine resumes it N seconds of game time later. We ran actions straight through, synchronously, so:

- a bare `TriggerSleepAction` was an unimplemented native — a **silent no-op**, so everything after the wait ran
  *instantly* (a wave spawner emptied itself in one frame);
- worse, blizzard.j's **`PolledWait`** — what the GUI's "Wait" and every `…Wait` BJ actually call — *polls a timer in
  a loop* until it drains. With the wait a no-op and no time passing inside a synchronous action, the timer never
  drained: the loop span to the 2,000,000-iteration cap and then **abandoned the rest of the trigger**. Measured live
  on ExtremeCandyWar: **886 ms of blocked frame per `PolledWait`, and the post-wait actions never ran** (its
  `Warrior_Rage_Cap` trigger sets a cooldown flag, waits 0.9 s, clears it — so the flag stuck true forever).

Verified against the real `Scripts\blizzard.j` (the poll loop is Blizzard's own code, `bj_POLLED_WAIT_INTERVAL` 0.10 /
`bj_POLLED_WAIT_SKIP_THRESHOLD` 2.00). Built:

- **`src/jass/interpreter.ts`** — the statement/call layer is now written as **generators**, so a wait can suspend
  anywhere inside a trigger's actions and every enclosing call is resumable. A `JassThread` is a generator that yields
  the seconds it wants to sleep; `startThread` runs it **immediately** (WC3 runs actions the moment the event fires —
  the wait is what defers the rest) and only parks it in the scheduler if it actually suspended. `pumpThreads()` runs
  from `advanceTime` — the same sim-tick pump as the timers — so waits are **game time** (they stop when the game is
  paused) and stay deterministic.
  - **Event responses survive a wait.** They're thread-local in WC3: `GetTriggerUnit()` still reads the same unit after
    a `Wait 5 seconds`. Our response stack is global, so each thread carries **its own slice** of it (plus its call
    depth), restored on resume.
  - **A thread resumes at most once per pump** — that's what makes a wait cost at least a frame, so a
    `loop / TriggerSleepAction(0) / endloop` can't hang the tick.
  - **Expressions stay synchronous** (only statements can suspend). Every real wait is a statement — `TriggerSleepAction`
    returns `nothing` — so this costs no fidelity and keeps the hot path (expression eval) allocation-free.
- **Thread-transparent natives** — `TriggerExecute` / `ConditionalTriggerExecute` / `ExecuteFunc` run more JASS *on the
  calling thread*, which a native (a plain JS function) can't do, so the interpreter intercepts them at the call site.
  They run INLINE — until they hit a wait, at which point **the rest of them becomes a thread of its own and the caller
  carries straight on**. `main()` and `config()` run on threads too.

  That last rule is the intuitive reading's opposite, and it took three sources to settle. It is **tested**: the Hive
  thread on exactly this question ([TriggerSleepAction inside TriggerEvaluate/TriggerExecute][tsa]) reports the
  experiment — a sleep inside `TriggerEvaluate` *kills* the thread and it never resumes, a sleep inside `TriggerExecute`
  *returns control to the calling thread*, and `TriggerExecuteWait` behaves the same as `TriggerExecute`. blizzard.j's
  own TRIGGER QUEUE cannot work any other way either: `QueuedTriggerAttemptExec` runs a queued trigger with
  `TriggerExecuteBJ`, then **arms a timeout timer** and waits for the trigger to call `QueuedTriggerDoneBJ` on its way
  out — both pointless if the call had blocked until the trigger finished. And it is what map scripts assume: Extreme
  Candy War's hero picker fires a `TriggerExecute` at a cleanup trigger that `PolledWait`s 7 s and then hands you the
  hero on the next line, so blocking meant a seven-second stare at the costume you had just double-clicked.

  [tsa]: https://www.hiveworkshop.com/threads/triggersleepaction-inside-triggerevaluate-triggerexecute.275707/
- **A wait with nowhere to park** (a condition, a boolexpr filter, a `ForGroup`/`ForForce` callback — none of which WC3
  can wait in either) throws `ThreadAbort` and abandons *that callback*, logged once. It must not simply no-op: that's
  precisely what made `PolledWait` spin.

Verified (`pnpm jass:test` §7.15): a wait suspends the trigger mid-action and resumes after exactly 3.0 s of game time
with `GetDyingUnit()` still resolving; `PolledWait(2.0)` through the **real** blizzard.j parks instead of spinning and
returns after ~2.0 s; `TriggerSleepAction(0)` advances one tick per wait (no hang); a wait in a condition is abandoned,
not spun; and a `Wait` in an executed trigger does **not** hold up the caller — init finishes, the trigger parks, and
its unit spawns when the wait runs out. Verified **live**: ExtremeCandyWar parks its intro-cinematic + income threads from t=0 and resumes them on
schedule (gold ticking, 144 fps, no hitch — vs **886 ms blocked** with the old no-op wait, A/B'd in the running game);
WarChasers holds 5 parked threads and sets `udg_TheLeaderBoard`, which is assigned *after* its `TriggerSleepAction(1.0)`
(screenshots).

## Unit groups (7.16 — done, live)

The **workhorse action of custom maps**: *"Pick every unit in \<region\> matching \<condition\> and do
\<actions\>"* — spawn waves, AoE damage, mass orders, "are all the defenders dead?". The World Editor compiles it to

```jass
call ForGroupBJ( GetUnitsInRectMatching( gg_rct_Foo, Condition(function Filt) ), function Actions )
```

so the whole GUI family (`ForGroupBJ`, `GetUnitsInRect/RangeOf*`, `CountUnitsInGroup`, `GroupPickRandomUnit`,
`GroupAddGroup`, `IsUnitGroupDeadBJ`, …) is *blizzard.j code we already interpret* riding on a handful of natives.
Before this, every one of them silently did nothing. Built:

- **`src/jass/natives/groups.ts`** — the container (`CreateGroup`/`GroupAddUnit`/`GroupRemoveUnit`/`GroupClear`/
  `IsUnitInGroup`), the **enumeration** scans (`GroupEnumUnitsInRect`/`InRange`/`InRangeOfLoc`/`OfPlayer`/`OfType`/
  `Selected`, each with its `*Counted` variant), **iteration** (`ForGroup` + `GetEnumUnit`, `FirstOfGroup`), and the
  **mass orders** (`Group{Immediate,Point,Target}Order`(+`ById`/`Loc`) → the same sim bridge 7.14 issue-orders use).
  - **Enumeration reads the live sim** through a new `EngineHooks.enumUnits` (mapViewer hands over `SimWorld.units`;
    the region pump now shares that same snapshot helper).
  - **The enum natives CLEAR the group first** — they replace its contents rather than accumulate, which is what makes
    the recycled-"enum group" idiom work. Verified against the community JASS references (thehelper/Hive threads on
    group enumeration) and consistent with blizzard.j, which only ever enums into a fresh or explicitly cleared group.
  - **The `matching` filter** is a boolexpr run per unit with `GetFilterUnit` set — the same machinery the enter-region
    filter uses.
  - **One sim unit = one handle.** `CreateUnit` now binds its handle to the sim id (`Runtime.bindSimUnit`), so a unit
    enumerated later is the *same* handle `CreateUnit` returned and the same one `GetTriggerUnit` hands out. Without
    this, `IsUnitInGroup(GetTriggerUnit(), g)` and `GetEnumUnit() == u` would silently be false (two handles, one unit).
- **The filter natives a group is useless without** — a "matching" condition asks `IsUnitType(…, UNIT_TYPE_STRUCTURE)`,
  `IsUnitEnemy(…, Player(0))`, `IsUnitAliveBJ(…)`. All three were stubs or missing:
  - **`IsUnitType`** (was a hard `false`) → a bridge lookup over the sim unit's flags: HERO / DEAD / STRUCTURE /
    FLYING / GROUND / MELEE / RANGED / SUMMONED / STUNNED / UNDEAD / MECHANICAL / PEON / SLEEPING. Classifications we
    hold no data for still read false, rather than guess.
  - **`IsUnitAlly`/`IsUnitEnemy`** → team comparison via the bridge (neutral hostile, team −1, is nobody's ally).
  - **`GetUnitLoc`** (+ `GetStartLocationLoc`/`X`/`Y`) — locations are the currency of the BJ layer: "pick every unit
    within 600 of \<unit\>" is `GetUnitsInRangeOfLocMatching(600, GetUnitLoc(u), filter)`. **This was the bug that made
    groups look broken in the wild:** live on ExtremeCandyWar the map called `GroupEnumUnitsInRangeOfLoc` 168× in a few
    seconds and *every one enumerated around a null location and found nobody*. `IsUnitAliveBJ` already worked (it reads
    `GetUnitState`, 7.7).

Sim difference worth knowing: our sim drops a unit from `SimWorld.units` the moment it dies (it becomes a corpse), so an
enum only ever sees **living** units. WC3 also enumerates dead-but-not-decayed bodies — which is why so much GUI code
filters on `IsUnitAliveBJ(GetFilterUnit())`. That filter still works here; it just has nothing to reject.

Verified (`pnpm jass:test` §7.16), all through the **real** blizzard.j: the compiled GUI shape
(`ForGroupBJ(GetUnitsInRectMatching(…))`) picks exactly the 2 footmen inside the rect and `GetEnumUnit` resolves each;
`GetUnitsInRectAll` + `CountUnitsInGroup` → 4 (the far-off unit excluded); `GroupEnumUnitsOfPlayer` excludes the other
player's unit; `InRange` is a circle test from the unit's origin; `GroupEnumUnitsSelected` reads the bridge's selection;
a group is a **set** (adding twice adds once); `GroupPointOrder("attack")` reaches all 4 members with id 851983; and a
`CreateUnit`'d unit enumerates as the same handle (`IsUnitInGroup` + `==` hold).
Verified **live**: on Echo Isles a trigger ran *"Pick every unit in \<region\> matching \<is a worker\>"* — it picked **5
workers of the 6 units** in the rect (the town hall, in the rect but not a worker, was rejected by the filter), tinted and
enlarged each through `GetEnumUnit`, printed `CountUnitsInGroup` to the HUD, then marched the whole picked group across the
map with one `GroupPointOrder` (screenshots). On ExtremeCandyWar the map's **own** script now drives 169 `CreateGroup` /
168 enums / 217 `ForGroup` calls that **find units** (they returned empty before), at 144 fps with 208 units.

## Abilities, heroes, and the remaining sim events (7.17 — done, live)

The last two gaps in the trigger surface: the **effect** natives that touch a unit's spells and
a hero's progression, and the **events** the sim still swallowed (spell casts, construction,
training, hero levels, HP/mana thresholds). With these, a map can do the whole loop — *grant a
spell → order it cast → react when it goes off*. Built:

- **`src/jass/natives/abilities.ts`** (new) — `UnitAddAbility` / `UnitRemoveAbility` /
  `UnitMakeAbilityPermanent`, `GetUnitAbilityLevel` / `SetUnitAbilityLevel` / `Inc` / `Dec`,
  `UnitResetCooldown`, and the hero family: `GetHeroLevel` / `GetUnitLevel` / `SetHeroLevel`,
  `GetHeroXP` / `SetHeroXP` / `AddHeroXP`, `GetHeroSkillPoints` / `UnitModifySkillPoints`,
  `SelectHeroSkill`. Each is a bridge call into a new **trigger-effect API on `SimWorld`**
  (`addAbility`/`removeAbility`/`setAbilityLevel`/`setHeroLevel`/`addHeroXp`/…) that reuses the
  sim's own rules — `UnitAddAbility` adds at rank 1 (WC3 *adds* the ability, it doesn't make it
  learnable), and `SetHeroLevel` runs the real `levelUp` path per level crossed, so the nova, the
  HP/mana refill, the skill point and the HERO_LEVEL event all happen exactly as on a kill.
- **`src/jass/natives/world.ts`** — `SetUnitInvulnerable`, `SetUnitPathing` (the "ghost"),
  `SetUnitAnimation` / `QueueUnitAnimation` / `ResetUnitAnimation` (matched against the model's own
  sequence names — `RtsController.setUnitAnimation`; a QUEUED clip waits on the render entry for
  the held one to end, `queueUnitAnimation`, never in the sim), `SetUnitUserData`/`GetUnitUserData` (the
  "custom value" every unit-indexing library rides on — pure script state, so it lives on the
  handle), `IsPlayerAlly`/`IsPlayerEnemy`.
- **The MathAPI** (`natives/index.ts`): `SquareRoot`, `Sin`/`Cos`/`Tan`/`Asin`/`Acos`/`Atan`/`Atan2`,
  `Pow`, `Deg2Rad`/`Rad2Deg`. Not decoration — blizzard.j's `DistanceBetweenPoints` *is*
  `SquareRoot(dx*dx + dy*dy)`, so until now **every distance in the BJ layer measured 0**.
- **Ability orders** — the GUI's *"Unit - Order \<unit\> to \<ability\>"* compiles to
  `IssueTargetOrder(u, "holybolt", target)`. The order string lives in the ability data
  (`<Race>AbilityFunc.txt` `Order=` / `Orderon` / `Orderoff` — verified in the real game data; it is
  **not** in AbilityData.slk), so `AbilityDef` now carries it and the bridge passes the order
  **string** alongside the id: `RtsController.castOrder` matches it against the unit's own
  abilities and calls `SimWorld.issueCast` (an autocast toggle flips autocast instead). The engine's
  numeric ids for ability orders exist in no data file; they are `src/jass/orderIds.ts` (see 7.14
  above), and a string that table does not know is minted a stable id in the 0x000E0000 block. The
  cast itself never depends on the number — but a script that writes the number does.
- **The events** — the sim records each one only when the script listens (`captureSpells` /
  `captureConstruct` / `captureTrain` / `captureHeroEvents`, derived in `syncEventCaptures`), and
  `pumpMapScript` drains them into the matching `Interpreter.pump*`:
  - **Spells** (`EVENT_(PLAYER_)UNIT_SPELL_*`, 272–276 / 289–293) — our cast timeline maps straight
    onto WC3's five phases: the wind-up beginning is **CHANNEL + CAST**, the cast point is
    **EFFECT** (the phase nearly every GUI trigger uses), `endCast` is **FINISH + ENDCAST**, and an
    interrupted cast (a stun, a Stop, a new order) raises **ENDCAST** alone. Responses:
    `GetSpellAbilityId` (the ability's rawcode), `GetSpellAbilityUnit`, `GetSpellTargetUnit`,
    `GetSpellTargetX/Y/Loc`.
  - **Construction** (26–28 / 64–65) — the foundation laid (`RtsController.addSimUnit` with a build
    time), `cancelBuilding`, and construction reaching 0 → `GetConstructingStructure` /
    `GetCancelledStructure` / `GetConstructedStructure`. (common.j declares no *unit*-scoped
    CONSTRUCT_START — only the player one.)
  - **Training** (32–34 / 69–71) — start/cancel from the queue methods; **FINISH is raised by the
    engine, not the sim**, because a trained unit is born in the renderer (the sim owns no models):
    `SimWorld.noteTrainFinish` is called once the unit actually exists, so `GetTrainedUnit` hands
    the script a real unit. The subject unit (`GetTriggerUnit`) is the **training building**.
  - **Research** (35–37 / 72–74) — all three phases in the sim, since nothing is born:
    `enqueueResearch` (START), a cancelled research job (`dropJob`, CANCEL) and the job landing in
    `tickBuildings` (FINISH, raised after the level is set so `GetPlayerTechCount` already reads
    it). The subject is the **researching building** — `GetTriggerUnit` and `GetResearchingUnit`
    — and `GetResearched` is the upgrade's rawcode (issue #242; `tools/tests/jass-research-event-test.cjs`).
  - **Hero level / skill** (41–42 / 78–79) → `GetLevelingUnit`, `GetLearningUnit` /
    `GetLearnedSkill` / `GetLearnedSkillLevel`.
  - **`EVENT_UNIT_STATE_LIMIT`** (59, via `TriggerRegisterUnitStateEvent`) — the one event nothing
    in the sim raises ("life changed" has no hook), so the interpreter **polls** it and fires on the
    **rising edge**: "life drops below 100" fires once per crossing, not every tick it sits below.
    The edge is seeded at **registration** (`unitStateHolds`), so a unit already under the limit when
    the trigger is created stays quiet, while one wounded a moment later — even in the same tick —
    fires. Its player-scoped twin is **`EVENT_PLAYER_STATE_LIMIT`** — see 7.2i.
- **`CreateUnit` is now synchronous** (a real fidelity fix, not a new feature). Our spawn loads the
  model asynchronously, so a trigger's `CreateUnit` used to hand back a unit whose **sim unit didn't
  exist yet** — every effect applied on the next line (add ability, set level, issue an order) was
  silently dropped. `RtsController.addSimUnit` now creates the sim unit immediately and
  `attachInstance` gives it its body when the model lands (the render loop syncs position from the
  sim, so it just appears where it has got to). A unit `RemoveUnit`'d while its model is still
  streaming makes `addUnit` return -1 and the model is dropped rather than left a ghost.

Verified (`pnpm jass:test` §7.17), through the real `common.j`/`blizzard.j`: `UnitAddAbility` → rank
1, `SetUnitAbilityLevel(3)` + `DecUnitAbilityLevel` → 2, `UnitRemoveAbility` → 0; `SetHeroLevelBJ`
→ level 3, `AddHeroXP(250)` → level 4 at 650 XP, `UnitModifySkillPoints` → 6 unspent; invulnerable /
pathing / animation / user-data all round-trip; `DistanceBetweenPoints` → 500 (3-4-5). Every event
family dispatches owner-matched (an enemy's cast doesn't fire a Player 0 trigger), `GetSpellAbilityId`
→ `'AHhb'`, `GetTrainedUnit` is the new unit, and the state threshold fires 0 / 1 / 2 times across
healthy → crossed → still-below → re-crossed. Verified **live** on Echo Isles: one trigger creates a
Paladin, `SetHeroLevel`s it to 5 (four HERO_LEVEL fires, the level-up nova, the "5" badge), grants it
Holy Light at rank 3, and `IssueTargetOrder(hero, "holybolt", peasant)` — the hero walks in, casts,
and heals the worker 120 → 220 HP, with SPELL_EFFECT ("Paladin cast Holy Light on Peasant"),
UNIT_STATE_LIMIT ("life fell below 200"), TRAIN_START/FINISH and CONSTRUCT_START/FINISH all printing
back into the HUD from the map's own triggers (screenshots).

> Known nuance: because events are drained a tick after the sim raises them, a `Get*` that reads the
> **live** sim inside a handler sees the current value — so `GetHeroLevel(GetLevelingUnit())` in the
> four HERO_LEVEL fires of a `SetHeroLevel(5)` jump reports 5 each time, not 2/3/4/5. The event's own
> responses are per-level and correct; only the live re-read collapses.

## Melee runs from the map's own script (7.3 — done, live)

The milestone that closes the loop: **we no longer place a melee game ourselves.** A melee map's
`war3map.j` carries a *"Melee Initialization"* trigger, and its eight calls into blizzard.j's `Melee*`
library **are** the melee game:

```jass
function Trig_Melee_Initialization_Actions takes nothing returns nothing
    call MeleeStartingVisibility(  )   // the clock opens at 08:00 (bj_MELEE_STARTING_TOD)
    call MeleeStartingHeroLimit(  )    // 3 heroes per player, 1 per hero type
    call MeleeGrantHeroItems(  )       // the first hero trained gets a Town Portal scroll
    call MeleeStartingResources(  )    // 500 gold / 150 lumber (the TFT _V1 constants)
    call MeleeClearExcessUnits(  )     // wipe the creeps camped on a USED start location
    call MeleeStartingUnits(  )        // the town hall + the 5 workers clumped by the nearest mine
    call MeleeStartingAI(  )           // every COMPUTER slot gets its race's .ai script
    call MeleeInitVictoryDefeat(  )    // no structures = defeated; no main hall = crippled
endfunction
```

All eight are **Blizzard's own JASS** (`Scripts\Blizzard.j` in the MPQs) — we *interpret* them, so the
rules and the numbers are the game's, not our guess at them. **Including which ones happen at all**: an
action a map leaves out of its init trigger does not happen, and a custom map — which runs none of this
library — gets none of it. Two of the eight took a while to be true in that sense:

- **`MeleeStartingAI` used to be ours.** `beginMatch` seated a melee AI behind every computer slot of
  every non-campaign map, script or no script. It is now `StartMeleeAI(p, "orc.ai")`, called from the
  map's own trigger — see [`melee-ai.md`](melee-ai.md) "Who seats a computer".
- **`MeleeGrantHeroItems` ran and did nothing.** It arms two triggers rather than acting, and both carry
  `filterMeleeTrainedUnitIsHeroBJ` — `IsUnitType(GetFilterUnit(), UNIT_TYPE_HERO)`. We were asking that
  of the training BUILDING, which is never a hero, so no melee hero was ever handed the Scroll of Town
  Portal that opens every melee game. A registration's **filter** is asked about the unit the event is
  *about* (`GetTrainedUnit`, `GetSoldUnit`), even when the event is *filed under* the building's owner
  and a unit-scoped registration watches the building. The other half of it — a hero **hired** at a
  Tavern — needed `EVENT_(PLAYER_)UNIT_SELL` (269/286) to exist at all: a shop hire rides the same
  queue a barracks trains from, so `SimWorld.noteTrainFinish` splits them on the building's own
  `Sellunits` (buying is not training, and WC3 raises a different event with a different response for
  it). `tools/tests/jass-melee-test.cjs` pins all of it against the real `Blizzard.j`. `mapViewer.startMelee` now just brings the
match up and runs the script; the hard-coded roster (`STARTING_UNITS` / `MELEE_WORKER_CLUSTERS`) survives
only as `startMeleeFallback`, for a melee-flagged map that ships no script at all.

**Order is the crux.** In WC3, `main()` runs `CreateAllUnits()` — every pre-placed creep, shop and gold
mine — *before* the init trigger fires. Ours arrive with their models, **asynchronously**. So:

1. `enableSeeding()` → `waitForMapUnits()`: block until `unitsReady` **and** the viewer's `promiseMap` is
   empty (every model resolved) **and** two more frames have run (`trySeed` adopts the stragglers). Waiting
   on "the unit list stopped growing" is *not* enough — a big map's models arrive in bursts, and the first
   lull fired the melee init early: on `(10)RagingStream` the start-location creeps didn't exist yet,
   survived `MeleeClearExcessUnits`, and then ate the starting workers (5 of 12 units left).
2. `runMapScript({ melee: true, … })` → `config()` → **the lobby handoff** → `main()`.

**The lobby handoff** (`Runtime.applyLobby`, between `config()` and `main()`): `config()` declares what the
*map* allows; the *lobby* decides who is actually PLAYING, as which race, on which team — and the melee
library gates on exactly that (`GetPlayerSlotState`, `GetPlayerRace`, both of which the map script cannot
know). An EMPTY slot gets no units, no purse, and keeps the creep camp on its start location.

**The record-only gate moved into the runtime.** `Runtime.recordOnlySpawnFns = {"CreateAllUnits"}` +
`spawnDepth` (bumped in `Interpreter.callUserG`): a `CreateUnit` *inside that call* records its row and
never reaches the engine (those units are already on the map, `.doo`-adopted), while everything else —
the melee roster, an init trigger's spawn — spawns for real. The old gate was "`main()` is running", which
would have swallowed the entire melee roster, since the Melee Init trigger runs inside `main()`.

Three things the bridge had to learn, each of which silently broke the melee library:

- **A gold mine is a unit.** `MeleeFindNearestMine` *enumerates units* and keeps the nearest `'ngol'` —
  that's how the workers end up clumped 320 units off the mine and (Night Elf) how the Tree of Life is
  planted **at the mine** rather than on the start location. Our sim keeps mines in their own table
  (`SimWorld.mines`, its own id space), so `enumUnits` presents them as unit snapshots under an offset id
  (`MINE_ID_BASE`), and `IsUnitType` answers **STRUCTURE** for them. Get that last part wrong and
  `MeleeClearExcessUnit` — which removes non-structure Neutral Passive units near a start location —
  **deletes every player's gold mine** (on most 2-player maps the mine is the *only* neutral within 1500 of
  the start). The Undead start goes further: `BlightGoldMineForPlayerBJ` **RemoveUnit's the mine** and asks
  for a haunted one; we don't model haunted mines, so `RemoveUnit` on a mine is a no-op and
  `CreateBlightedGoldmine` hands back the mine still standing there — otherwise the acolytes spawn around a
  null location at (0,0).
- **Neutral units have real player slots.** WC3's Neutral Hostile is **player 12** and Neutral Passive is
  **player 15** (common.j); our sim files both under owner −1 and distinguishes them with `neutralPassive`.
  `MeleeClearExcessUnit` removes a unit *only if its owner is one of those two*, so the translation now
  happens at the one place a sim unit becomes a JASS unit (`SimWorld.jassOwnerOf`, used by `eventInfo` +
  `enumUnits`). Custom maps get it for free: "spawn for Player 12" and creep-death triggers now match.
- **A dead unit still has a type.** Our sim drops a unit from `SimWorld.units` the instant it dies (it
  becomes a corpse), so `IsUnitType(GetDyingUnit(), UNIT_TYPE_STRUCTURE)` — the **first line** of
  `MeleeTriggerActionUnitDeath`, i.e. the gate on the whole defeat check — answered *"no, it's dead"*, and a
  player who lost their last building played on forever. `IsUnitType` now carries the unit's rawcode, and the
  bridge classifies a corpse from its **unit data** (`deadUnitTypeIs`).

Victory/defeat inputs are real, too: `GetPlayerStructureCount` / `GetPlayerTypedUnitCount` count the sim
(the latter matches **UnitUI.slk's `name`** column — "townhall", "greathall", "treeoflife", "necropolis" —
with `includeUpgrades` folding Keep/Castle back into "townhall": `MAIN_HALL_CHAINS`). Stub them at 0 and
blizzard.j's 2-second "has anyone already won or lost?" timer defeats *every* player two seconds in.

Verified (`pnpm jass:test` §7.3), running the **real** `(2)EchoIsles.w3x` `war3map.j` over the **real**
blizzard.j: `CreateAllUnits` records 107 pre-placed rows and spawns **none** (only the 12 melee units reach
the bridge — no doubled creeps); Human/Orc get 1 hall + 5 workers each, the hall on the start location and
the workers clumped 320u off the mine (the same geometry the old roster hard-coded); 500/150 for both playing
slots and **nothing** for the empty ones; the creeps + critters within 1500 of a used start location are
removed while the far camp, the shop and both gold mines stay; the clock is set to 08:00; the camera frames
the local player's workers; the 2s check defeats neither player; razing the town hall defeats its owner and
hands the opponent victory; Undead keeps its mine through the haunting; Night Elf plants the tree within 3.5
cells of the mine. Verified **live** on Echo Isles (all four races) and on `(10)RagingStream`, whose
start-location camp is cleared while the other eight starts keep theirs (screenshots).

The gaps this path shipped with are all closed: the computer players run Blizzard's own race AIs
([`melee-ai.md`](./melee-ai.md)), the hero caps are enforced, an undead base grows blight
([`undead.md`](./undead.md)), the defeat/victory **dialogs** render, and the first hero's **Town
Portal scroll** is granted (`MeleeGrantItemsToHero`'s `UnitAddItemById` reaches a real item system,
7.18).

## Items (7.18 — done, live)

The last big *effect* gap: a trigger can now **create, give, drop, use and destroy an item**, and react
when one is picked up / dropped / used. Mostly a **bridge** milestone — the engine already had a real
item system (ground items, hero inventories, charges + cooldown groups, powerups consumed on pickup,
item behaviour dispatched off each granted ability's `code`, creep drop tables) — so this wires that
system to the script rather than building a new one.

**The one thing the sim was missing was identity.** In WC3 an item is **one entity that moves between
the ground and an inventory**, and a JASS `item` handle follows it across that move: `CreateItem` →
`UnitAddItem` → a PICKUP trigger's `GetManipulatedItem()` must all be the *same* item. Our `HeldItem`
had no id at all (a pickup built a fresh inventory record and threw the ground item away), so every
handle would have gone stale the moment a hero bent down. `HeldItem` now carries the ground item's
entity id (`SimItem.id == HeldItem.id`, one id space), preserved through pickup / give / drop / hero
death — and `Runtime.itemForSim` interns one handle per entity, exactly as `unitForSim` does for units.

- **`src/sim/world.ts`** — item identity (above) + the **trigger-effect item API** (`createItem`,
  `itemSnapshot` — the one lookup that answers "where is this item?" for ground *and* inventory —
  `removeItemById`, `setItemCharges`, `setItemPosition`, `unitAddItem`, `unitRemoveItem[FromSlot]`,
  `unitDropItemPoint/Slot/Target`, `unitUseItem`, `inventorySizeOf`, `itemInSlot`, `groundItems`) and
  the **item events** (`captureItems` + `noteItem` + `drainItemEvents`, the same capture-only-if-the-
  script-listens shape as 7.4c). Two semantics worth naming: a trigger's drop is **instant** (the
  player's drop order walks the hero to the spot first — `UnitDropItemPoint` does not), and
  `UnitDropItemSlot` **moves the item within the same inventory** (the GUI's "give item to slot") —
  despite the name, nothing is dropped.
- **`src/jass/natives/items.ts`** (new) — the natives, with the whole `…BJ` family riding on them for
  free (`UnitAddItemByIdSwapped`, `UnitDropItemPointLoc`, `GetItemLoc`, `GetInventoryIndexOfItemTypeBJ`,
  `UnitHasItemOfTypeBJ`, `CheckItemStatus`, `RandomItemInRectBJ`, `ChooseRandomItemExBJ`, and the
  `RandomDistReset`/`AddItem`/`Choose` distribution — all of it blizzard.j code we already interpret).
  `ChooseRandomItemEx` draws from the **same pool the creep drop tables use** (`droppable` +
  `pickRandom`, indexed by level in `ItemRegistry`), filtered by the `itemtype`↔`class` mapping
  (ITEM_TYPE_* order **is** ItemData.slk's `class` vocabulary; ANY = don't filter, level < 0 = any level).
  Per-instance flags WC3 keeps on the item that our sim doesn't model (visible / invulnerable /
  droppable / pawnable / user data) live on the handle — set and read back faithfully, but only the
  script observes them.
- **The events** (`Interpreter.pumpItemEvents`) — `EVENT_(PLAYER_)UNIT_PICKUP_ITEM` (49/86), `_DROP_ITEM`
  (48/85), `_USE_ITEM` (50/87), `_SELL_ITEM` (271/288), owner-matched, with `GetManipulatedItem` /
  `GetManipulatingUnit` (+ `GetSoldItem`/`GetBuyingUnit`). They're raised **where the item actually
  moves** in the sim, so a trigger's `UnitAddItem` and a hero walking over the item fire the same event,
  as in WC3. A hand-over raises **both** (the giver DROPs, the receiver PICKs UP), and USE is raised
  *after* the charge is spent — which is what the classic "give the charge back to make the item
  infinite" idiom (`SetItemCharges(GetManipulatedItem(), n+1)`) depends on. The item in the event is a
  **snapshot**: a tome is consumed the instant it's picked up and a potion's last charge destroys it, so
  the item may be gone by the time the event is drained — yet `GetItemTypeId(GetManipulatedItem())`, the
  line every "what did they pick up?" trigger opens with, must still work. Same problem, same answer as
  `GetDyingUnit`'s corpse.
  An item the SCRIPT removed (`RemoveItem`) is the other case: its handle has no type from that call on, so a
  second trigger on the same pickup sees 0. Founders of the North's item sets are written on it.
- **Pre-placed items are now REAL items.** A map's items live in its **script** (`main()` →
  `CreateAllItems()` → `CreateItem`), and `war3mapUnits.doo` carries them too — the viewer rendered those
  as static scenery (its unit table is UnitData + UnitUI + **ItemData**), which is why a pre-placed item
  could never be picked up. The script now wins: its `CreateItem` spawns the one live, pickable item, and
  `rts.trySeed` hides the duplicate `.doo` widget (an item row has `itemid` where a unit row has `unitid`).
  Verified over the whole bundled corpus: **every** map with `.doo` item entries also ships
  `CreateAllItems()`, so deferring to the script never loses an item. (This is the mirror image of units,
  where the `.doo` widget wins and `CreateAllUnits` only records — 7.3.)
- **The melee leftover is closed**: `MeleeGrantItemsToHero` (blizzard.j's own) calls
  `UnitAddItemById(hero, 'stwp')`, which was a no-op — so the first hero trained never got its **Town
  Portal scroll**. It does now. (Its *behaviour* is still inert: the sim dispatches item actives off the
  ability `code`, and `AItp` isn't one it handles — the scroll sits in the pack, unused. Separate gap.)

Verified (`pnpm jass:test` §7.18), through the **real** blizzard.j BJs: `UnitAddItemByIdSwapped` puts a
`'phea'` in the hero's pack (`UnitHasItem`, 6 slots); `GetInventoryIndexOfItemTypeBJ` → slot 1 and
`UnitItemInSlot` returns **the same handle `CreateItem` did**; charges round-trip; `UnitDropItemSlotBJ`
*moves* the claws to slot 3 while `UnitAddItemToSlotById` into a **taken** slot fails and leaves no stray
item behind (the exact bug the test caught: a requested slot must be exact, not fall back to the first
free one); `UnitDropItemPointBJ` puts the item on the ground where asked and `EnumItemsInRect` finds it
there; `ChooseRandomItemEx` + the `RandomDist*` distribution pick from the pool. The four events dispatch
**owner-matched** (the other player's pickup trigger stays quiet), `GetManipulatedItem() == ` the item the
trigger created, and a consumed powerup still reports its type in the handler.

Verified **live** on Echo Isles: a trigger creates a Paladin and four items; `MeleeGrantItemsToHero` hands
him the Town Portal scroll (PICKUP fires); he **walks onto** the potion → *"PICKUP: Paladin picked up
Potion of Healing (charges 1, level 1)"* and the HUD inventory shows both; a trigger `UnitUseItem`s **the
same handle it created** → *"USE: … life is now 550"* (+250, potion consumed); a Tome of Experience is
consumed on pickup (XP 100/200) and Claws of Attack show a green **+15** on the damage line;
`UnitDropItemPointBJ` → *"DROP: Paladin dropped Claws of Attack +15"* (the +15 disappears) and
`ChooseRandomItemEx(level 5, PERMANENT)` rolls an Ancient Janggo onto the ground (screenshots). On
**Skibi's Castle TD** the two pre-placed **custom** (`.w3t`) items exist as live, modelled sim items; on
**ExtremeCandyWar** the map's own init trigger runs `EnumItemsInRectBJ(gg_rct_Cached_Units_and_Items,
RemoveItem)` — the classic "park items in a corner to preload them, then delete" idiom — and its 8
pre-placed items are created and then removed by the map itself, leaving the cache corner clean (before,
those `.doo` widgets sat there forever as undeletable scenery).

> **What items still can't do:** be **bought** — we have no shop purchasing, so nothing raises
> `SELL_ITEM` yet (the registration, responses and dispatch are wired and waiting for a purchase path).
> A ground item is also neither destructible nor hideable in the sim, so `SetItemVisible` /
> `SetItemInvulnerable` / `SetItemPlayer` are recorded on the handle rather than acted on, and so is
> `SetItemDropID` — the unit type a creep drop came from (Blizzard.j's `UnitDropItem` is its one
> caller), which nothing in common.j or Blizzard.j reads back. `SetItemDropOnDeath` reaches the sim.

## The trigger's on-screen output (7.19 — done, live)

Everything a trigger *says* to the player used to go nowhere. Three surfaces, all now real.

### Floating text — the world-space text pass

`CreateTextTag` and its setters have filled `runtime.textTags` since 7.6; **nothing drew them**. Now
`src/render/textTags.ts` does — the "+15 gold" over a slain creep, the damage number, the "Creep Camp
Cleared" banner. Drawn as DOM over the canvas (crisp at any zoom, WC3 `|cAARRGGBB|` colour codes for free,
and a text tag has no depth anyway), projected each frame through the camera.

**A tag is a world ANCHOR plus a SCREEN-SPACE drift, and conflating the two is the whole trick.** `x/y/z`
are world coordinates — the tag sticks to that spot (or to a unit, `SetTextTagPosUnit`) and pans with the
camera. But `size` and the *velocity* are screen-relative, in the same 0.8×0.6 space the FDF UI uses.
Blizzard.j says so in as many words:

```jass
function TextTagSize2Height    takes real size  returns real  { return size  * 0.023 / 10  }
function TextTagSpeed2Velocity takes real speed returns real  { return speed * 0.071 / 128 }
    // "Scale the speed linearly such that speed 128 equates to 0.071.
    //  Screen-relative speeds are hard to grasp."
```

So a rising damage number climbs **the screen** at a steady rate; it does not travel north through the world
and shrink into the distance. Also nailed down from the sources:

- **A fresh tag is PERMANENT.** `CreateTextTag` alone hangs on screen forever — that's the well-known
  floating-text leak, and it's why every damage-number snippet in the wild opens with
  `SetTextTagPermanent(tt, false)` before setting a lifespan. We defaulted it to *false*, which would have
  made every tag vanish on the first tick.
- **Ageing/drift/expiry run on GAME time** (`Runtime.advanceTextTags`, pumped from `Interpreter.advanceTime`),
  so tags freeze with a paused game — while the *projection* runs on the render clock, so a paused tag stays
  pinned to its unit as the camera moves.
- **Fadepoint** (previously a no-op): full strength until `fadepoint`, then linear to nothing at `lifespan`.
- **Bottom-left anchored**, as the engine does — every "centre my damage number" snippet subtracts half its
  own width precisely because WC3 doesn't. Fogged tags are hidden with the ground.

#### The engine's own combat text — the crit number and the deny mark

Two pieces of world text are **not** a script's doing, and both had to be raised by the engine or they would
never appear in a melee match (which runs a script but pumps it on the host only, and registers no trigger
for either of these anyway):

- **A Critical Strike's blow** prints the damage *dealt* — post-armour, what the health bar actually loses —
  in red with an exclamation mark, `127!`, over the unit that was struck, following it as it moves. It is
  raised by `AOcr` **and** `ANdb`, because Drunken Brawler is Critical Strike: `AbilityMetaData.slk` gives
  both rows the same field group (`Ocr1..Ocr6`, `useSpecific=AOcr,ACct,ANdb`), so dataA is the chance
  percent, dataB the multiplier and dataD "Chance to Evade" on either. The clones fold in off their `code`
  column for free — `ACct`/`AIcs` (creep + item crit) carry `code=AOcr`, Chen's `Acdb` carries `code=ANdb`.
- **A deny** — one of your own or an ally's units killed by your side — leaves a bare `!` in the colour of
  the player who owned the dead unit. The colour is resolved on the CLIENT from a player **slot**, not baked
  in the sim: `SetPlayerColor` can move a slot's colour mid-match, and the Ally Color Mode paints over it as
  it does over the unit (`RtsController.unitColor`: you blue, allies teal, enemies red in mode 3).

Mechanically they are ordinary text tags and share `TextTagOverlay`, but they are owned by `CombatTextTags`
(same file) rather than by `runtime.textTags`, and aged on the sim tick by the renderer rather than by the
interpreter — so they work with no script running. They cross the wire as another `FxSnapshot` lane
(`fx.texts`), AoI-filtered by eyes-on-the-spot like every other presentation event, so a client sees the
enemy Blademaster's crits on its own units. One deviation from the rule above, and it is the engine's own:
this text is **centred** on its anchor (`TextTagObj.centered`), because the client centres it over the
unit's head rather than growing it rightward the way the natives do.

### The victory / defeat dialogs

7.3 already flipped the melee end-state correctly (`bj_meleeDefeated` / `bj_meleeVictoried`), but the dialog
natives were no-ops, so **nothing said so on screen**. The fix is smaller than it looks, because
**WC3 has no bespoke "Victory!" panel — it is a plain JASS `dialog`**:

```jass
function MeleeVictoryDialogBJ takes player whichPlayer, boolean leftGame returns nothing
    local dialog d = DialogCreate()
    call DisplayTimedTextFromPlayer(whichPlayer, 0, 0, 60, GetLocalizedString("PLAYER_VICTORIOUS"))
    call DialogSetMessage( d, GetLocalizedString( "GAMEOVER_VICTORY_MSG" ) )          // "Victory!"
    call DialogAddButton( d, GetLocalizedString( "GAMEOVER_CONTINUE_GAME" ), … )
    call TriggerRegisterDialogButtonEvent( t, DialogAddQuitButton( d, true, GetLocalizedString( "GAMEOVER_QUIT_GAME" ), … ) )
    call DialogDisplay( whichPlayer, d, true )
    call StartSoundForPlayerBJ( whichPlayer, bj_victoryDialogSound )
endfunction
```

So implementing `dialog` faithfully renders the real end screen. What that took:

- **`GetLocalizedString` is a real lookup**, not identity. The screen is written entirely in the *game's* string
  keys — `GAMEOVER_VICTORY_MSG` → *"Victory!"*, `GAMEOVER_QUIT_GAME` → *"|CFFFFFFFFQ|Ruit Game"* — which live in
  `UI\FrameDef\GlobalStrings.fdf`, the file our FDF library already loads. `GetLocalizedHotkey` reads the
  accelerator out of that same markup (GlobalStrings marks it by colouring the letter white → `Q`).
- **`src/ui/gameDialog.ts`** builds it from the game's own `UI\FrameDef\UI\ScriptDialog.fdf`. Note the button is a
  *separate* top-level template (`ScriptDialogButton`), not a child — the engine stamps out one per
  `DialogAddButton` and stacks them inside, so we clone it per button (renaming the whole subtree: the layout
  solver indexes frames by name across the screen, so two buttons sharing a child name would collide).
- **Two behaviours belong to the ENGINE, not the script**, and blizzard.j quietly depends on it: any button click
  closes the dialog, and a `DialogAddQuitButton` button ends the game. That's why `MeleeVictoryDialogBJ` registers
  a trigger on its quit button and *never adds an action to it*. Both live in the UI layer (it owns the click),
  which then calls `Interpreter.fireDialogClick` to run whatever triggers the script *did* register.
- **The sting is real audio**: `bj_victoryDialogSound = CreateSoundFromLabel("QuestCompleted", …)` — a
  `UISounds.slk` label, so `StartSound` plays it through our `SoundBoard.playUi`. `StartSoundForPlayerBJ` gates on
  `GetLocalPlayer`, so another player's defeat is silent, as it should be.

### Leaderboards

The scoreboard every TD and AoS shows. Like the group family (7.16), the *whole* GUI surface is blizzard.j code we
already interpret — `CreateLeaderboardBJ`, `LeaderboardAddItemBJ`, `LeaderboardSortItemsBJ`,
`LeaderboardSetPlayerItemValueBJ`, `LeaderboardResizeBJ` — riding on ~25 natives that all did nothing. Two rules
read straight off Blizzard.j rather than guessed:

- a row is keyed by **player** (`LeaderboardAddItemBJ` removes that player's existing row first, and
  `LeaderboardSetPlayerItemValueBJ` looks the row up with `LeaderboardGetPlayerIndex`);
- `LeaderboardResizeBJ` sizes the board to its item count — **minus one when it has no label**. (Guessing "+1 for
  the title" would have left every titled board a row short; the test pins it.)

`src/ui/leaderboard.ts` mounts the game's own `UI\FrameDef\UI\LeaderBoard.fdf` frame and injects the rows into its
(deliberately empty) `LeaderboardListContainer` — the rows aren't in the file because the engine generates them.
Row colours are sampled from the game's own flat `ReplaceableTextures\TeamColor\TeamColorNN.blp` swatches, so it's
the real WC3 palette and not a hard-coded one.

### `DecorateFileNames` → `UI\war3skins.txt` (the gap this uncovered)

The leaderboard mounted with **no chrome at all**, and the reason turned out to be general: a frame flagged
`DecorateFileNames` names its textures by **skin KEY** (`BackdropBackground "EscMenuEditBoxBackground"`), not by
path, and the engine resolves the key through `UI\war3skins.txt`. We never read that file, so *every* in-game FDF
panel would have rendered as a transparent rectangle. `FdfLibrary.decorate` now parses it: `[Default]` carries the
full table (Human's art) and each race section overrides a handful — which is exactly how WC3 gives an Orc player
orc-bordered panels, so the overlays take the **local player's race** as their skin.

Verified (`pnpm jass:test` §7.19), all three through the **real** blizzard.j BJs: `CreateTextTagLocBJ` anchors at
(512, 256, z 90) with size 10 → height 0.023 and `SetTextTagVelocityBJ(64, 90°)` → screen velocity (0, 0.0355); a
fresh tag is permanent while a configured one drifts 0.0355/s, expires at its lifespan and leaves the permanent one
alone; `MeleeVictoryDialogBJ` → *"Victory!"* + "Continue Game"/"Quit Game" (quit flag + `doScoreScreen`), hotkey `Q`,
the `QuestCompleted` sting, and *"Elev was victorious."* through `DisplayTimedTextFromPlayer`'s `%s`; a click fires
only the trigger registered on **that** button; `MeleeDoDefeat` → `bj_meleeDefeated[1]` + *"You failed to achieve
victory."* with quit-only buttons (no observers-on-death flag), and another player's defeat plays no sound locally;
`CreateLeaderboardBJ` → a displayed board assigned to the whole force, `LeaderboardResizeBJ`'s items/items−1 rule,
and sort-by-value descending after a `SetPlayerItemValue`.

Verified **live** on Echo Isles: a trigger puts a rising `|cffffcc00+15 gold|r` over every unit (following them,
drifting up the screen, the permanent banner staying put) — and razing Player 1's last building runs blizzard.j's
own `MeleeCheckForLosersAndVictors`, which defeats them, declares Player 0 victorious and **renders the real
Victory dialog**; "Continue Game" dismisses it and the game plays on, "Quit Game" calls `EndGame` and tears the
match down. A 4-player `CreateLeaderboardBJ` board sits top-right in the game's own chrome, sorted by value, each
row in its player's real colour (screenshots).

> The **score screen** follows a finished game's quit (`EndGame(true)`, `DialogAddQuitButton(d, true, …)`) —
> see [`score-screen.md`](score-screen.md). *(Timer dialogs render — 7.21; **multiboards** render — 7.22.)*

## The trigger's audio output — sounds + music (7.20 — done, live)

Everything a trigger *plays* used to go nowhere. Custom maps were silent apart from unit/combat sounds, and **melee
had no music at all**. This is a **bridge** milestone: `src/audio/sounds.ts` already had the hard parts (MPQ
Huffman+ADPCM decode, positional `PannerNode`s with WC3's MinDistance/MaxDistance/DistanceCutoff falloff, label
lookup over the `UI\SoundInfo` SLKs). What was missing was the JASS `sound` handle in front of it.

### A `sound` is a configured playback object, not a clip

This is the shape to get right, and it's unusual. A map builds each sound **once**, in `InitSounds()`, then Starts /
Stops / repositions *that same handle* all game:

```jass
set gg_snd_N03Tyrande01 = CreateSound("Sound\Dialogue\…\N03Tyrande01.mp3", false, false, false, 10, 10, "")
call SetSoundParamsFromLabel( gg_snd_N03Tyrande01, "N03Tyrande01" )   // ← DialogSounds.slk
call SetSoundDuration( gg_snd_N03Tyrande01, 14158 )
…later…  call PlaySoundAtPointBJ( gg_snd_N03Tyrande01, 100, loc, 0 )
```

So the natives mostly mutate a `SoundObj` record (`runtime.ts`); only `StartSound`/`StopSound` reach the engine.

**We need no `war3map.w3s` parser** — and that's a finding, not an assumption. Surveying all 165 bundled maps: **27
ship a `war3map.w3s`, and those same 27 (exactly) emit `CreateSound` in their `war3map.j`.** The `.w3s` is the World
Editor's *source*; the editor re-emits the sound definitions **as the script**. Same lesson as `.wtg`/`.wct` (7.0).

Three semantics read off the sources rather than guessed:

- **`SetSoundParamsFromLabel` sets PARAMS, never the FILE.** A label's row usually lists several variants
  (`HeroDeathKnightPissed` → six WAVs), but the map already picked exactly one in `CreateSound`
  (`…\DeathKnightPissed6.wav`) and must keep it. Only `CreateSoundFromLabel` — handed no file at all — takes the file
  from the row. Get this backwards and every map's hand-picked dialogue line becomes a random one of its siblings.
- **A label lives in ONE namespace spanning every SoundInfo table**, with nothing at the call site to say which:
  `"N03Tyrande01"` is `DialogSounds.slk`, `"HeroDeathKnightPissed"` is `UnitAckSounds.slk`, `"QuestCompleted"`
  (blizzard.j's victory sting) is `UISounds.slk`. `SoundBoard.labelParams` searches them all. (`EnvironmentSounds.slk`
  is *not* in the list — despite the name it's the EAX reverb config, keyed by `EnvironmentType`.)
- **`SetSoundDuration` is metadata, not a truncation.** The editor bakes the file's real length into the script
  (`14158` ms) and `GetSoundDuration` reads it back — it's how a cinematic waits out a line before starting the next.

Plus a real-data gotcha the test pins: the World Editor emits **`SetSoundVolume(snd, -1)` and
`SetSoundPitch(snd, 4294967296.0)`** for a sound left on its defaults (verbatim in the shipped
`(10)DustwallowKeys` `war3map.j`). Those are sentinels, not values — applying them would silence the sound and shift
it 4 billion semitones. Out-of-range writes keep the current setting.

### Music — `SetMapMusic("Music", true, 0)` names a PLAYLIST, not a file

Every one of the 165 maps calls `SetMapMusic` and only one ever calls `PlayMusic`, yet every melee game has music —
so **`SetMapMusic` starts the list**, it doesn't merely record it. And its `musicName` is a **skin key**, resolved
through **`UI\war3skins.txt`** — the same file `DecorateFileNames` reads (7.19), which is why the parse now lives in
one place (`src/data/war3skins.ts`, shared by `FdfLibrary` and `SoundBoard`):

```
[Human] Music_V1=Sound\Music\mp3Music\HumanX1.mp3;…\Human3.mp3;…\Human2.mp3;…\Human1.mp3
[Orc]   Music_V1=Sound\Music\mp3Music\OrcX1.mp3;…\Orc3.mp3;…\Orc2.mp3;…\Orc1.mp3
```

Keyed by the **local player's race** and the game version (`_V0` = RoC, `_V1` = TFT — we're TFT, so V1). That is
exactly how WC3 gives an Orc player orc music and a Human player human music, and it falls out of a table we already
parse.

### The volume groups, and what they prove

`VolumeGroupSetVolume` scales the eight `SOUND_VOLUMEGROUP_*` buses, which our pools now route through (deaths →
UNITSOUNDS, weapon clangs → COMBAT, casts → SPELLS, UI, ambience → AMBIENTSOUNDS, music → MUSIC). The mapping isn't
guesswork — blizzard.j's own `SetCineModeVolumeGroupsImmediateBJ` ducks **UNITSOUNDS and UI to 0.00** while holding
MUSIC at 0.55 and AMBIENTSOUNDS at 1.00 during a cinematic. It can only be doing that so the cinematic's own
*dialogue* stays audible — which tells us a script-created `sound` belongs to **none** of those groups. Ours doesn't
either.

### The autoplay gate (a bug only the live run could find)

`SetMapMusic` is cued from inside `main()` — long before the player has touched anything — so on a cold load the
browser's autoplay policy still has the `AudioContext` **suspended** and the track cannot start. The cue had already
happened and nothing ever retried it: **the music was simply lost.** `SoundBoard.unlock()` now re-cues a pending
playlist once the context resumes, so the music survives the gate and starts on the first gesture. Caught only by
driving the real app (`ctx: "suspended"`, `musicPlaying: false` with a perfectly-resolved playlist sitting there).

Verified (`pnpm jass:test` §7.20), 16 checks through the **real** blizzard.j BJs, resolving labels out of the **real**
extracted SoundInfo SLKs: `SetSoundParamsFromLabel` keeps the script's own file but takes volume 127 / WANT3D /
MinDistance 3000 / MaxDistance 10000 from the actual `UnitAckSounds` row, while `CreateSoundFromLabel` pulls its file
+ volume 120 out of `DialogSounds` (the cross-table namespace); `GetSoundDurationBJ` → 3.385 s; `PlaySoundAtPointBJ`
(100 %) → position (512, 256) + volume 127 and `bj_lastPlayedSound` set; `PlaySoundOnUnitBJ` (50 %) → attached, played
at the unit's **live** position, volume 63 (`PercentToInt(50, 127)`); `GetSoundIsPlaying` true→false across
Start/Stop; the editor's sentinels rejected; a 3D sound's distances/cutoff/cone (45°, outside volume 20 % → 25) reach
the engine; blizzard.j's `PlaySound()` → Create + Start + KillSoundWhenDone and the handle is reaped; the music BJs
arrive in order; `SetCineModeVolumeGroupsImmediateBJ` ducks all eight groups to Blizzard's values.

Verified **live** on Echo Isles (driven through the actual `EngineHooks`): the map's own
`SetMapMusic("Music", true, 0)` resolves to the **Human `Music_V1`** playlist and `Human1.mp3` decodes (a real 273-second
AudioBuffer) and plays; `labelParams` resolves `QuestCompleted` / `HeroDeathKnightPissed` / `N03Tyrande01` /
`RoosterSound` out of **four different** SoundInfo tables; a trigger's `PlaySoundAtPointBJ` builds a real `PannerNode`
at exactly the world point it named, with `refDistance 600` / `maxDistance 10000` off the SLK row — and is **dropped**
when the listener is 8376 units away, past its 3000 `DistanceCutoff`; an `AttachSoundToUnit`'d looping sound rides a
marching peasant (panner tracking to `(-4814, 3314, 631)`, z = the terrain under it); and blizzard.j's `PlaySound()`
frees its handle the moment the clip ends.

> **Ear-proxy honesty.** Audio can't be screenshotted, so everything above is asserted *quantitatively* through
> `agent-browser eval` — the resolved file path, a genuinely decoded `AudioBuffer` (duration / sample rate /
> channels), the `PannerNode`'s world position and falloff, the gain, and the live `AudioContext` state. What I have
> **not** confirmed is how it *sounds* — mix balance, whether the music sits at the right level under combat, and
> whether our fixed fade ramp feels like WC3's. `CreateSound`'s `fadeInRate`/`fadeOutRate` (10 in every
> editor-emitted sound, 12700 in blizzard.j's `PlaySound`) are in units **no file we have documents**, so rather than
> invent a rate→seconds curve we ramp over a short fixed time and say so here.

**Still not modelled** (recorded on the handle, read back faithfully, but nothing acts on them): the **EAX/reverb**
environment (`NewSoundEnvironment`, the `"DefaultEAXON"`/`"HeroAcksEAX"` presets), the **mixing channel**
(`SetSoundChannel` — WC3's preemption/priority rules; we cap concurrency per pool instead), **seeking**
(`SetSoundPlayPosition` / `SetMusicPlayPosition`), **Doppler** (`SetSoundVelocity`), **stacked sounds**
(`RegisterStackedSound`), and **MIDI** ambience (`CreateMIDISound` / `SetAmbientDaySound` hand back a working handle
that has no file, so a script that configures one still runs).

## Timer dialogs — the countdown windows (7.21 — done, live)

The little panel WC3 hangs top-right: *"Remaining  00:01:59"*, *"Next Level  00:00:23"*. Every TD and AoS puts one
up — and the reason this is a **melee leftover** rather than a custom-map nicety is that **blizzard.j's own melee
library builds two of them and we were throwing both away**:

```jass
// MeleeInitVictoryDefeat (Scripts\Blizzard.j)
set bj_finishSoonTimerDialog = CreateTimerDialog(null)          // the tournament "finish soon" window
…per PLAYING slot…
set bj_crippledTimer[index]        = CreateTimer()
set bj_crippledTimerWindows[index] = CreateTimerDialog(bj_crippledTimer[index])
call TimerDialogSetTitle(bj_crippledTimerWindows[index], MeleeGetCrippledTimerMessage(indexPlayer))
```

The **crippled** window is a real melee rule the engine already *computed* and never showed: lose your last main hall
while you still hold other structures and blizzard.j starts a **120 s** clock (`bj_MELEE_CRIPPLE_TIMEOUT`) — build a
new hall before it drains or you are **revealed to every opponent**. `MeleeCheckForCrippledPlayers` has been running
here since 7.3 (it rides the death / construct-cancel / construct-finish events, and its structure counts came in with
the melee milestone), so the *state* was right; the player just could not see the clock ticking.

Two shapes, both read off the sources:

- **A `timerdialog` holds no clock.** It is a **view onto a `timer`** — the engine reads that timer's remaining every
  frame. That is why `CreateTimerDialog` *takes* the timer, and why the melee library can create the window at map
  init and only `TimerStart` it two minutes into the game. So the panel polls; nothing is ever pushed.
- **A show asked for during MAP INITIALIZATION is dropped** (`Runtime.mapInitializing`, set around `main()`), for
  timer windows, multiboards and leaderboards alike: the object is made and keeps every setting, it is simply not
  on screen until a trigger running in the game displays it again. Mapmakers' standing advice is "elapsed game
  time 0.00, never Map Initialization" (hiveworkshop 104417, 226164), and the real client shows (4)Monolith's
  "Monolith Disruption" window — `CreateTimerDialogBJ` in its Init Variables trigger — only once a shard is
  disrupted. We used to put it up, reading 0:00, from the first frame.
- **A dialog over a NULL timer is legal**, and blizzard.j depends on it — `CreateTimerDialog(null)`, commented in
  Blizzard's own source as *"it has no timer because it is driven by real time (outside of the game state to avoid
  desyncs)"*. It shows whatever `TimerDialogSetRealTimeRemaining` last put in it, and must not crash on the null.

### The timer-pump bug this uncovered (general — not a timer-dialog bug)

`Interpreter.advanceTime` iterated `rt.timers` with a live `for…of` **while an expiring timer's handler can mutate that
array**. The one-shot idiom is `DestroyTimer(GetExpiredTimer())`, and `DestroyTimer` **splices** the list — which makes
the iterator **skip the very next element**. So the timer registered right after a self-destroying one silently lost
that tick.

It is not hypothetical: **blizzard.j's own `MarkGameStarted` destroys `bj_gameStartedTimer` from inside its handler,
0.01 s into every map** — so the next timer any map created after `InitBlizzard` never advanced again. `advanceTime`
now iterates a snapshot (`DestroyTimer` clears `running` before it splices, so the existing guard still drops anything
removed mid-pump). Pinned by its own regression gate, **§7.4c**.

### The panel

`src/ui/timerDialog.ts` mounts the game's own `UI\FrameDef\UI\TimerDialog.fdf` — unlike the leaderboard it needs
nothing injected (the title and the time are already TEXT frames in the file), so we only override their strings. What
the file can't say and the game decides at runtime: **where** it sits (the frame carries no `SetPoint`) and that there
can be **several** — a map can show a wave timer and a revive timer at once, so the frame is cloned per displayed
dialog. Both are in "Measured" below.

The same **unsized-TEXT-frame** trap the leaderboard hit bit again, and only the live run showed it: the FDF sizes the
title purely by *two opposing anchors* (`SetPoint LEFT, "TimerDialogBackdrop"` + `SetPoint RIGHT, "TimerDialogValue"`),
which our layout solver derives no width from — so the title collapsed to a 0×0 box and **never drew**, while the value
(which declares `Width 0.06`) rendered fine. The first live screenshot was a window counting down `1:43` with nothing
beside it.

Verified (`pnpm jass:test` §7.21), through the **real** blizzard.j BJs: `CreateTimerDialogBJ` → a *displayed* window
(the BJ shows it; the native alone does not) and `IsTimerDialogDisplayed` agrees; the window reads **45 s** off its
timer and **32.5 s** after 12.5 s of game time (live, not a copy); `MeleeInitVictoryDefeat` builds exactly **3**
windows — the null-timer "finish soon" one plus a cripple window for each of the 2 PLAYING slots, untitled
(see "Measured") — and **none** is on screen at init;
`MeleeCheckForCrippledPlayers` then shows **only** the crippled player's, opening at **00:02:00** (`bj_MELEE_CRIPPLE_TIMEOUT`)
and ticking to 00:00:59 after 61 s, with `bj_playerIsCrippled[0]` set and `[1]` clear; placing a hall takes it down,
and losing that hall starts a fresh two minutes.

### Measured on the real client

From a 60 fps recording of 1.30.4's own crippled window, and a probe map run in it under Wine (the recipe is in
[`turning.md`](turning.md)):

- **The readout is always `HH:MM:SS`**, `00:01:58` and never `1:58`, to the **nearest** second: 119.6 s left reads
  `00:02:00`, 119.2 reads `00:01:59`, 117.6 still reads `00:01:58`. The client re-reads its clock every 0.4 s, and a new
  window shows the FDF's blank `00:00:00` until the first reading. We read every frame, so ours opens on the number.
- **The digits are gold**, as the FDF says. Ours were white, and no script colour ever showed: a TEXT frame's letters
  are in a span inside its box, and the panel wrote to the box.
- **A title or a colour given during map initialization is dropped**, as a show is. The window then reads the FDF's
  `DEFAULTTIMERDIALOGTEXT`, "Remaining". Blizzard's own melee library is caught by it: `MeleeInitVictoryDefeat` titles
  the crippled windows "Build Town Hall" from `main()`, and no player ever sees that. A title set later sticks, and an
  empty one stays empty.
- **Several windows stand side by side**, right to left in the order they were first shown: 0.172 apart, 0.005 from the
  right edge and 0.035 from the top.
- **The row is at the top of the corner**; the multiboard and the leaderboard hang below it. (The real client puts the
  multiboard above the leaderboard; ours still has those two the other way round.)
- The client gives a window that is hidden and shown again its old place even when another has moved into it, and draws
  one over the other. We keep the place and move the others along.

**Not modelled:** `TimerDialogSetSpeed` scales the readout but the engine's own preemption/priority rules around it
aren't simulated. *(**`MeleeExposePlayer`** — what the cripple timer* does *when it drains — was the other gap here, and
it is closed: 7.22.)*

## Vision, fog and the last panels (7.22 — done, live)

Four gaps that are each a small bridge onto an engine we already have — and one shared discovery that all of them
needed.

### Shared vision + alliances — `SetPlayerAlliance` / `CripplePlayer`

WC3 does **not** keep a team number. It keeps a per-**pair**, per-**setting**, **directed** alliance matrix (common.j's
ten `alliancetype`s: PASSIVE, SHARED_XP, SHARED_VISION, SHARED_CONTROL, …). `SetPlayerAlliance(A, B, …)` says what A
grants B, and the two directions are independent — which is exactly why blizzard.j's own co-ally test reads **both**:

```jass
function PlayersAreCoAllied takes player playerA, player playerB returns boolean
    if (playerA == playerB) then
        return true
    endif
    if GetPlayerAlliance(playerA, playerB, ALLIANCE_PASSIVE) then
        if GetPlayerAlliance(playerB, playerA, ALLIANCE_PASSIVE) then
            return true          // both ways, or you aren't allies
        endif
    endif
    return false
endfunction
```

**`src/sim/alliances.ts`** is that matrix, **seeded from the lobby's teams** (team-mates are mutually passive and share
vision) so a melee game behaves exactly as it did when allegiance was a plain `teamOf(a) === teamOf(b)` — and a script
can then change any pair from under it. It is now the source of truth for three things that used to read the team
directly: `GetPlayerAlliance` / `IsPlayerAlly`, the sim's own `hostile()`/`allied()` (via a `SimWorld.alliedPlayers`
injection, in the same style as `visibleToTeam`/`lineOfSight` — so *"Player - Make X treat Y as an Ally"* actually stops
them fighting), and the fog.

Two things the fog now reads, and they are **different systems that look alike**:

- **`ALLIANCE_SHARED_VISION`** lends you a player's **sight**: their units reveal *your* fog (`RtsController
  .revealsForLocal`). The terrain lights up.
- **`CripplePlayer(whichPlayer, toWhichPlayers, flag)`** reveals that player's **units** *to* you, wherever they stand
  (`RtsController.exposed`, checked in `fogHides`). The units show; the **ground stays black**.

**This is what the 7.21 cripple timer was missing.** `MeleeInitVictoryDefeat` built the crippled window
and `MeleeCheckForCrippledPlayers` started its clock — and when it drained, blizzard.j's `MeleeExposePlayer` called a
`CripplePlayer` that did nothing, so the message printed and the player was never revealed. It is real now:

```jass
function MeleeExposePlayer takes player whichPlayer, boolean expose returns nothing
    local force toExposeTo = CreateForce()
    call CripplePlayer( whichPlayer, toExposeTo, false )        // clear any previous exposure…
    set bj_playerIsExposed[GetPlayerId(whichPlayer)] = expose
    loop                                                        // …build the force of everyone NOT co-allied…
        if (not PlayersAreCoAllied(whichPlayer, indexPlayer)) then
            call ForceAddPlayer( toExposeTo, indexPlayer )
        endif
        …
    endloop
    call CripplePlayer( whichPlayer, toExposeTo, expose )       // …and reveal them to it
endfunction
```

> **The stub that was worse than a missing native.** `SetPlayerAllianceStateBJ` was registered as a **native no-op** —
> but it is not a native at all, it is a blizzard.j **function**, and the interpreter resolves natives *before* user
> functions. So the stub **shadowed Blizzard's own code** and silently swallowed the entire GUI alliance surface (the
> whole *"Player - Make X treat Y as an Ally"* family is nothing but that BJ fanning out into `SetPlayerAlliance`).
> Never register a `…BJ` name as a native unless you mean to replace blizzard.j's version of it.

**Shared experience is its own setting.** Whose heroes learn from a kill is ALLIANCE_SHARED_XP, never the peace
between two players (`SimWorld.xpSharedWith`): the GUI's "Ally" writes both, a script that writes PASSIVE alone has
only told them not to fight. Founders of the North's villagers are Neutral Passive HEROES at peace with the
players, and they were taking a share of every rabbit.

### The two fogs — and they are not the same thing

`SetTerrainFogEx` was the **#1 unimplemented native** in the corpus ranking (14 maps), and it is **not fog of war**. It
is the **atmospheric distance haze** — `scene.distFog`, the shader we already had (`src/render/fog.ts`, driven from the
map's w3i). So this was a bridge, not a new system. The corpus settled the one open question outright: **all 12
`SetTerrainFogEx` calls across the 165 maps pass style `0` (linear)** — which is exactly what our shader does. (`density`
only bites on the exponential styles, which is why those same maps happily pass anything from `0.0` to `16.9` for it and
it never mattered.) `ResetTerrainFog` restores the map's **own w3i** fog, not "no fog".

`SetTerrainFog` itself — five reals Blizzard did not even name in common.j, documented nowhere, and called by **no map in
the corpus** — stays an explicit no-op rather than a guessed mapping onto our shader.

The **fog of war** half is the `VisionMap`. A fog modifier holds an area at a `fogstate` for one player:

- **`FOG_OF_WAR_VISIBLE`** lights ground nobody stands near — how a TD shows you its whole maze.
- **`FOG_OF_WAR_FOGGED`** drops it to explored grey.
- **`FOG_OF_WAR_MASKED`** blacks out ground you are **standing in** — a cinematic area. This one only works because
  MASKED **clears `explored`**, the one layer that is otherwise write-once.

**WHEN a modifier is stamped is its last argument, `afterUnits`** — it is not a render detail. `true` lays it over
everything the units revealed (it wins: MASKED blacks out ground you stand in); `false` lays it UNDER the units'
own sight, which then lights whatever it reaches through it. **Every BJ passes `false`** (`CreateFogModifierRectBJ`
below, `…RadiusLocBJ`), so a GUI modifier is a floor, never a lid. Treating them all as `true` broke (4)Monolith:
its "Create Main Quest" marks each Monolith with a 128-radius FOGGED modifier at 0:45 so players know where they
are, and laid over unit sight that made the Monolith invisible to the very army beside it — never auto-acquired,
an attack-move to it ended idle, and no computer damaged one in 90 game-minutes. `Viewpoint.rebuild` stamps the
two kinds in two passes, around the units' reveals. And the crux, which the
BJ has to paper over and a naive reading of common.j misses: **`CreateFogModifier*` does not start the modifier.**

```jass
function CreateFogModifierRectBJ takes boolean enabled, player whichPlayer, fogstate whichFogState, rect r returns fogmodifier
    set bj_lastCreatedFogModifier = CreateFogModifierRect(whichPlayer, whichFogState, r, true, false)
    if enabled then
        call FogModifierStart(bj_lastCreatedFogModifier)     // ← the BJ starts it; the native hands back a STOPPED one
    endif
    return bj_lastCreatedFogModifier
endfunction
```

(The same *"the BJ shows it, the native doesn't"* shape as `CreateTimerDialogBJ` in 7.21.) `FogEnable` and
`FogMaskEnable` are the two **separate** global switches — the grey "can't see it now" veil and the black "never been
here" mask — and blizzard.j gives each its own On/Off pair precisely because they are not one switch.

### Way gates

A Way Gate (`'nwgt'`) teleports a unit sent into it to a destination point. Seven of the eleven maps that use one are
plain **melee** maps (CentaurGrove, WindyWaste, Riverrun, Plaguelands, IceCrown, MysticIsles, Venetia) — the gate is a
map feature, not a custom-map gadget.

**The trigger volume is not a guess.** The Way Gate carries ability `Awrp` (`UnitAbilities.slk`: `abilList=Awrp,Avul`),
and `Awrp`'s `DataA1`/`DataB1` are `400`/`400` — which `AbilityMetaData.slk` + `WorldEditStrings.txt` name **"Teleport
Area Width"** and **"Teleport Area Height"**. So the gate is a **400×400 box**, not a circle.

> **A gate takes a unit that was SENT INTO it, and nobody else** (the developer's ruling, off the game). Two things
> send one: a **right-click on the gate** (a move/follow order with the gate as its target — `SimWorld.askGate`), and a
> walk whose goal lies on ground only the gate leads to (`gateHop`, which is how a melee AI reaches (2)MysticIsles'
> islands). Both leave one mark on the unit, `viaGate`, and that mark is the whole test: a unit merely crossing the box
> on its way somewhere else carries none and walks on, and a unit already standing in the box goes the moment it is
> told to. The right-clicked gate's ring flashes yellow, as any neutral building's does.
>
> It used to fire on ENTERING the box (a rising edge, with an occupancy baseline per gate so a pair of gates could not
> ping-pong a traveller — the first implementation did exactly that on `(4)CentaurGrove`). That teleported every army
> whose road passed a gate. The mark retires the baseline too: a traveller lands inside the partner gate with its mark
> already spent. Pinned by `tools/tests/sim-waygate-route-test.cjs`.

### The discovery all four needed: a record-only handle points at nothing

`CreateAllUnits()` is **record-only** for us — those units came in from `war3mapUnits.doo` and are *adopted*, not spawned
(7.3) — so `CreateUnit` inside it recorded a row and handed back a handle with `simId = -1`. But the script goes right on
**configuring that handle**:

```jass
set u = CreateUnit( p, 'nwgt', -3840.0, -3840.0, 270.000 )                        // (4)CentaurGrove, verbatim
call WaygateSetDestination( u, GetRectCenterX(gg_rct_NE_Waygate), GetRectCenterY(gg_rct_NE_Waygate) )
call WaygateActivate( u, true )
```

Every one of those calls was landing on a handle with no unit behind it. The units all **exist** by the time the script
runs (`startMelee` waits for every model first — 7.3), so `EngineHooks.findPlacedUnit(typeId, x, y)` now binds the
record-only handle to the unit already standing there (matched by type + position; the script and the `.doo` are two
encodings of one placement). Waygates are impossible without it — and it also quietly fixes `SetResourceAmount` on a
pre-placed gold mine and `SetUnitColor` on a pre-placed tavern.

### Multiboards

**Be honest about the priority:** only 4 of the 165 bundled maps create one. It earns its place because it is what DotA
and the whole modern custom-map ecosystem puts on screen, and because `UI\FrameDef\UI\MultiBoard.fdf` was sitting right
next to the `LeaderBoard.fdf` we already mount. Where a leaderboard (7.19) is rows keyed by **player**, each holding one
**number**, a multiboard is a free-form **grid of string cells**. Two shapes read off Blizzard.j rather than guessed:

- **The BJ and the native take the axes in opposite orders.** The native is `MultiboardGetItem(mb, row, column)`,
  **0-based**; every BJ that fronts it is `MultiboardSetItemValueBJ(mb, col, row, val)`, **1-based**, and loops
  `MultiboardGetItem(mb, curRow - 1, curCol - 1)` (with 0 meaning "every row"/"every column"). Swap them and a script
  writes down the wrong axis — and on a square board it would silently transpose rather than fail.
- **A `multiboarditem` handle is BORROWED, not owned.** Every BJ pairs `MultiboardGetItem` with `MultiboardReleaseItem`,
  so the handle is a **cursor into the board**, never a copy of the cell; a write through a released one is a no-op.

`src/ui/multiboard.ts` mounts the game's own frame and injects the cells into its (deliberately empty)
`MultiboardListContainer`. The same **unsized-frame trap** the leaderboard and the timer dialog both hit bit a third
time, and worse: `MultiboardTitleBackdrop` carries a **`SetAllPoints`** — *after* its two `SetPoint`s — and the parent it
would fill is the root frame, which in this file is the **0.024 minimize-button square**. Left in, the title band pins
itself to that square and the title wraps inside a 24-thousandth-wide box. (The FDF's root is the *button*, not the
board: the title hangs off its left edge and the body off its bottom, so the panel grows out of that one square and both
of its dimensions are the engine's to decide.)

### Verified

Headless (`pnpm jass:test` §7.22), 30 checks through the **real** blizzard.j BJs — and, where the semantics actually
live, against the **real** engine classes (`AllianceTable`, `VisionMap`) rather than a mock that would only agree with
itself: the matrix seeds from the lobby's teams and is **directed** (0 un-allies 2 → not co-allied, though 2 still grants
0 PASSIVE); `SetPlayerAllianceStateBJ(bj_ALLIANCE_ALLIED_VISION)` allies a pair *and* grants shared vision;
`MeleeExposePlayer` → `CripplePlayer` reveals the crippled player to exactly the players **not co-allied** with them (and
sets `bj_playerIsExposed`), and un-exposes them again. A fog modifier is created **stopped**; started, VISIBLE lights
ground no unit can see and MASKED blacks out ground a unit is standing in; stopping the reveal falls back to Explored
grey (it *was* seen); `FogEnableOff` + `FogMaskEnableOff` are two separate layers. `SetTerrainFogEx` takes rgb in 0–1
while `SetTerrainFogExBJ`'s 0–100 is divided by 100 on the way in; `ResetTerrainFog` restores the w3i's own fog. A gate
teleports on **entry**, **stays put over 5 more ticks** (the ping-pong gate), re-arms when the traveller leaves, ignores
a unit 250 units out (the box's half-extent is 200), and does nothing when deactivated — and a record-only `CreateUnit`
binds to the pre-placed unit (`simId 1`, not −1). The multiboard's BJ/native **axis swap** lands "Kills" in (row 4,
col 1) from `(col 2, row 5)`, and a write through a **released** item handle is a no-op.

Verified **live**: on Echo Isles, giving orc player 1 a burrow and razing their Great Hall crippled them (blizzard.j's
own `bj_playerIsCrippled[1]`, its *"Build Great Hall"* clock ticking); draining that clock printed Blizzard's own
**"Revealing Player 2."** and their five peons + burrow rendered **through pitch-black fog** — while granting
`ALLIANCE_SHARED_VISION` instead **lit the terrain** at the identical spot (the two systems, side by side). Jack-o-
Lantern's own `SetTerrainFogEx(0, 1000, 5000, 0, 0.000, 0.502, 0.000)` turned the horizon green and SavageStorm's turned
it cold; `ResetTerrainFog` put it back. A `FOG_OF_WAR_VISIBLE` rect lit a sharp island of terrain (creeps and all, on the
minimap too) out in the unexplored middle of the map, while created-but-not-started it did nothing at all. On
`(4)CentaurGrove` the map's **own** script built both waygates, pointed them at each other and activated them, and a
footman ordered into the SW gate came out at the NE one ~10 000 units away **and stayed there**. On `(10)Skibi'sCastleTD`
its **own** `Trig_Multiboard_Create_Actions` built its real board — *"- Wave 0 of 45"*, *"West Lives - 30"*, its icons,
and its own column widths (11.50/4.50/4.50 → 0.115/0.045/0.045 through the BJ's ÷100) — in the game's own chrome
(screenshots).

## Weather — the map's atmosphere (7.23 — done, live)

The **biggest unimplemented family in the corpus**, and it had been hiding in plain sight: **40 of the 165 bundled
maps** call `AddWeatherEffect`, most of them plain **melee** maps, because the World Editor compiles a placed
"weather effect" region straight into the map's own script —

```jass
set we = AddWeatherEffect( gg_rct_Region_000, 'SNls' )   // (6)UpperKingdom, verbatim
call EnableWeatherEffect( we, true )
```

— inside `CreateRegions()`. All three natives were **explicit no-ops**, so forty maps have been running with their
rain and snow silently switched off.

> **It never showed in the ranking, and that is the coverage caveat biting a third time.** `AddWeatherEffect` was
> registered as a no-op, so `jass:coverage` — which detects an implementation by *name* — printed it with a `✓`. The
> honest #1 was invisible behind a tick. (Same shape as `SetPlayerAlliance` in 7.22.)

### It's a particle emitter, and the table IS the emitter

Weather is not a model and not a shader. Every parameter lives in `TerrainArt\Weather.slk`: emission height, tilt,
speed, lifespan, the streak length, the sprite atlas, and three-key colour/alpha/scale ramps. Twenty-one rows cover
five shapes, all from the one emitter:

| | id | texture | drawn as |
|---|---|---|---|
| rain | `RAhr` `RAlr` `RLhr` `RLlr` | `rainTail` | **tail** — a quad stretched along its velocity |
| snow | `SNbs` `SNhs` `SNls` | `snow` | **head** — a camera-facing billboard |
| fog | `FDbh` `FDbl` `FDgh` … | `CloudSingleFlat` | **head** — big, slow, near-transparent clouds |
| rays | `LRaa` `LRma` | `RaysOfLight` | **tail** — long shafts of light |
| wind | `WNcw` `WOcw` `WOlw` | `clouds8x8` | **head**, over an 8×8 sprite **atlas** |

Two readings fall out of the table and do a lot of work:

- **A tail's length is `|veloc| × taillen`.** The same two columns give rain a 168-unit dash (1200 × 0.14) and
  moonlight a **3000-unit shaft** (300 × 10). Rain and a moonbeam are the same primitive.
- **`particles` is a DERIVED column** — and this is what settles the density, which the table otherwise never states.
  It gives both an emission rate and a particle count, and they are not independent:

  ```
  particles == emrate × lifespan × 20      — EXACTLY, for all 21 rows, without exception
  ```

  (heavy rain 100 × 0.9 × 20 = 1800; light snow 8 × 5 × 20 = 800; moonlight 0.9 × 3 × 20 = 54.) So `particles` is
  simply the **steady-state population** of an emitter running at `emrate` over a fixed 20-cell grid — the two columns
  encode one number. We take `particles` as the live-particle budget and derive the rate from it, which reproduces
  exactly the density the table intends without having to guess what an "emitter cell" is. **§7.23 pins the identity**:
  if it ever stops holding, the density model is wrong and the test says so.

### The emitter follows the camera, inside the rect

`AddWeatherEffect` bounds an effect to a rect and most maps hand it the whole playable map — but the budget (1800 for
heavy rain) is a **screen**-full, not a **map**-full. Spread 1800 raindrops over a 100 000-unit map and you would see
one every few minutes. So particles are emitted over the rect ∩ the ground the camera can actually see, which keeps
on-screen density right whatever the rect's size; once born they live in world space and fall where they fall, so
panning doesn't drag them along. (A map's weather is genuinely *regional* — Harrow places snow in four rects and the
starting base is in none of them, so you walk into the snow.)

### Two bugs only the live run could find

Both were invisible to the headless test **and to a still screenshot**, which is the whole argument for driving the
real game:

- **The particles were never mipmapped-out — they were mipmapped INTO invisibility.** A snowflake is a 4-world-unit
  quad, which at gameplay zoom is about **two pixels**. Ask for a mipmap and the GPU picks a deep level where the
  flake — which fills 94 % of its 32² sprite — has been averaged down to a smear of low alpha, and the whole snowfall
  renders as a haze you cannot see. It was drawing the entire time: 24 000 verts a frame, texture bound, blend on, and
  nothing on screen. A particle is a **screen-space sprite**, not a surface seen at distance, so there is no
  minification to prefilter: `LINEAR`, no mipmap.
- **`dt` in the render loop is MILLISECONDS.** The emitter's lifespans and velocities come out of the SLK in
  **seconds**. Fed 16.6 "seconds" a frame, every particle outlived its lifespan on its very first frame and respawned
  on the spot — so the pass rendered a field of **age-0 particles, re-randomised every frame**. In a still screenshot
  that is *indistinguishable from falling snow*. It only surfaced because the dungeon fog (whose alpha ramp starts at
  **0** and peaks mid-life) drew nothing at all: every one of its 1600 particles was permanently at age 0, so every one
  was permanently at alpha 0. The effects whose ramps start opaque (snow, rain) had been "working" in every screenshot
  I had already taken. `update()` now clamps the step and **warns once** if it is handed something that can only be
  milliseconds.

Verified (`pnpm jass:test` §7.23) — 14 checks against the **real** `Weather.slk` through our **real** parser, not a
fixture (a test against a hand-copied table would prove nothing): all 21 types parse; the `emrate × lifespan × 20`
identity holds for every row; rain is a tail on `rainTail.blp` and its streak is 168 units while moonlight's is 3000
from the same columns; light snow is the set's only alpha-blended (rather than additive) effect; Outland wind is an 8×8
atlas whose frame walks 0 → 32 → 63 across the sheet; dungeon fog fades 0 → 16 → 0 while swelling 20 → 100; the SLK's
`-` for "no ambient sound" is read as none, not as a label; `AddWeatherEffect` creates the effect **disabled** and
`EnableWeatherEffect` is what starts it; and an **unknown** weather id hands back a null handle rather than crashing the
map.

Verified **live**, every one from the map's own script: `(2)Harrow`'s heavy snow (4 regions, 4000 flakes, 126 fps),
`(3)Forestwalk`'s slanted light rain, and `(4)WarChasers` — which builds **13** effects (moonlight, sun rays, red
dungeon fog, snow) — showing its moonlight shafts and its red fog bounded exactly by their rects (screenshots).

**Not modelled:** the **ambient sound bed** (`AmbientSound` — "AmbientSoundRain" — is parsed off the table and carried
on the def, but nothing plays it yet; it is a label the 7.20 `SoundBoard` already knows how to resolve, so it is a
small follow-up), the `useFog` flag (whether an effect is dimmed by the atmospheric haze), and `TerrainDeform*` (the
other "environment effect" family — it sculpts the terrain **mesh**, which we don't do; explicit no-ops).

## Cameras and cinematics — the map's intro actually plays (7.24 — done, live)

The biggest block left on the list, and one coherent story. `(4)Monolith` runs its intro
cinematic **straight out of Map Init**, and it is a complete specimen of the whole surface:

```jass
function Trig_Intro_Cinematic_Start_Func003A takes nothing returns nothing
    call CameraSetupApplyForPlayer( true, gg_cam_Monolith_Intro_Shot, GetEnumPlayer(), 0 )
    call ResetToGameCameraForPlayer( GetEnumPlayer(), udg_cinematicDuration )
    call CinematicFadeBJ( bj_CINEFADETYPE_FADEOUT, udg_cinematicDuration, "…White_mask.tga", 0, 0, 0, 0 )
endfunction
function Trig_Intro_Cinematic_Start_Actions takes nothing returns nothing
    set udg_cinematicDuration = 6.00
    call CinematicModeBJ( true, GetPlayersAll() )
    call ForForce( GetPlayersByMapControl(MAP_CONTROL_USER), function Trig_Intro_Cinematic_Start_Func003A )
    call StartTimerBJ( udg_cinematicTimer, false, udg_cinematicDuration )
endfunction
```

— letterbox in, snap to the shot, drift home over six seconds under a six-second fade to black,
and six seconds later a second trigger fades back in and hands the game over. Every call in it
was an unimplemented native.

### A `camerasetup` is a saved SHOT, not a camera

It is a bag of camera **fields** plus a destination point, which is exactly what the World
Editor's camera tool writes out:

```jass
set gg_cam_Monolith_Intro_Shot = CreateCameraSetup(  )
call CameraSetupSetField( …, CAMERA_FIELD_ROTATION,        77.7,   0.0 )
call CameraSetupSetField( …, CAMERA_FIELD_ANGLE_OF_ATTACK, 320.8,  0.0 )
call CameraSetupSetField( …, CAMERA_FIELD_TARGET_DISTANCE, 1363.6, 0.0 )
call CameraSetupSetField( …, CAMERA_FIELD_FIELD_OF_VIEW,   70.0,   0.0 )
call CameraSetupSetDestPosition( …, 1002.0, 3640.6, 0.0 )
```

**There is no second camera.** `CameraSetupApply*`, `SetCameraField` and `PanCameraTo*` all move
the one camera the player is looking through — so `src/render/scriptCamera.ts` owns no camera
either: it is a set of **tweens over mapViewer's own** `target` / `distance` / `yaw` / `pitch` /
`fov`, and each tween **lets go** when it lands, handing the camera straight back to the player
exactly where the shot finished. That is why a map that wants the normal camera back has to ask
(`ResetToGameCamera`) rather than simply waiting. "The game camera" means **ours** (45° FOV at
2400, not WC3's 70° at 1650) — a setup that asks for 70° still gets 70°, it just isn't home.

Two things the file will not tell you, and blizzard.j will:

- **Degrees in, radians out.** Every setter takes degrees; `GetCameraField` returns radians. The
  proof is `GetCurrentCameraSetup`, which reads the live camera back into a setup and has to
  convert on the way: `CameraSetupSetField(theCam, CAMERA_FIELD_ANGLE_OF_ATTACK, bj_RADTODEG *
  GetCameraField(CAMERA_FIELD_ANGLE_OF_ATTACK), duration)`. So the engine boundary speaks
  degrees and only that one native converts.
- **A zero-duration apply lands NOW.** Monolith reads the camera back on the very next line
  (`ResetToGameCamera`). Defer the snap by one frame and the reset blends the game camera *to
  the game camera*: the intro shot never appears at all.
- **A blend runs on GAME time, and map init is not game time yet.** Monolith's whole intro is
  issued from its Map Init trigger, while the loading screen is still up waiting for its key.
  The fade beside the camera blend has always aged on the sim's clock, but the blend aged on the
  FRAME's, so all six seconds were spent behind the loading screen: the shot was already the
  plain game camera when the screen came down, and the fade then darkened a camera that never
  moved — "it suddenly goes black". `updateCamera` now advances the script camera only while the
  world is neither paused nor held at the gate (`startHeld`), at the game speed.

### Cinematic mode is a checklist, and `CinematicModeExBJ` is the spec

Each line of it is a native we had to own — `ShowInterface(false, fade)` (the letterbox, out of
the game's own `UI\FrameDef\UI\CinematicPanel.fdf`), `EnableUserControl(false)`,
`FogEnable`/`FogMaskEnable(false)`, `EnableDawnDusk(false)` (the clock **stops**, so the shot
doesn't drift from day into night), `SetGameSpeed`, `SetCineModeVolumeGroupsBJ` (7.20, already
real) and `SetRandomSeed(0)`.

And the half that is easy to miss: on the way out it **restores what it SAVED on the way in**
(`bj_cineModePriorFogSetting`, `…PriorDawnDusk`, `…PriorSpeed`). So `IsFogEnabled` /
`IsFogMaskEnabled` / `IsDawnDuskEnabled` / `GetGameSpeed` have to answer honestly rather than
return a stub — a lying getter doesn't break the cinematic, it breaks the **game the cinematic
hands back** (it would switch the fog back on for a map that had deliberately turned it off).
`SetRandomSeed` is real for the same reason, and Monolith says so in its own comment: *"the
random seed is fixed while cinematic mode is on, so it's important to [place the random shards]
after we turn it off"*.

### The letterbox and the talking head are independent, and the FDF says so

```
// --- The "CinematicScenePanel" is shown and hidden as there
//     is a cinematic scene to display.
```

`ShowInterface(false)` brings the bars in; `SetCinematicScene` shows the portrait. A silent
flythrough shows the letterbox with no bust, so they toggle separately (`src/ui/cinematicPanel.ts`).

**A transmission during ordinary play does not use the panel at all.** With the console on screen
(no letterbox), `SetCinematicScene` takes over the CONSOLE's portrait and puts the line in the
message area (`MapViewerScene.consoleTransmission`). This covers WarChasers' Soul Keeper talking
mid-dungeon, and Maiev's voiceovers in Rise of the Naga once its intro is over. The speaker's
`_Portrait.mdx` replaces the selection's bust whatever is selected, mouths "Portrait Talk" for
the voice line, hides the selection's life and mana numbers under it, and hands the portrait back when the scene's `sceneDuration` (the line plus
`bj_TRANSMISSION_PORT_HANGTIME`) runs out. The text is a message line, never chat: `UI\MiscUI.txt`
names that frame for exactly this (`WorldFrameUnitMessage` — "small text that is used for
in-game trigger based dialog"). The speaker's name leads the line in the panel's own gold.
Three adaptations the file can't state: the bars are authored **0.8 wide** (a 4:3 screen) and are
stretched to the viewport; the portrait is a **SPRITE** (a live model — it gets its own
`ModelViewerScene`, like the HUD's bust); and the **unsized-frame trap** bit for the fourth time
(`CinematicSpeakerText` declares neither Width nor Height, so it collapsed to 0×0).

Two FDF-renderer fixes fell out of it, both of which had been latent:
- **`BackdropCornerFlags` was ignored.** Every panel we had mounted before declares all eight
  (`"UL|UR|BL|BR|T|L|B|R"`), so it cost nothing — but the letterbox declares only its **inner**
  edge (`"UL|UR|T"` on the bottom bar, `"BL|BR|B"` on the top), because the other three sides run
  off the screen.
- **`BackdropBlendAll`** makes our renderer stretch one texture over the frame and skip the edge
  file — right for the ornate menu buttons it was tuned on, wrong for the bars and the portrait's
  cover, which want the 9-slice (tiled `EscMenuBackground` stone + the real `CinematicBorder` trim).

### The subtitle panel: two ways to read the FDF wrong

Both were only visible next to a screenshot of the real client, and both are the same mistake —
overriding the file instead of reading it.

- **The speaker's name is not the player's colour.** We painted it
  `PLAYER_COLORS[scene.playerColor]`, so Maiev's every line came up blue. `SetCinematicScene`
  *does* take a `playercolor` — that's where the idea came from — but it is not what tints this
  line. `CinematicSpeakerText` INHERITS `EscMenuTitleTextTemplate` and overrides no `FontColor`,
  so it wears the template's `FontColor 0.99 0.827 0.0705` — the gold every transmission in the
  game titles its speaker in. (`CinematicDialogueText` inherits the same template and *does*
  override it, to white. The file distinguishes them; we shouldn't have.)
- **An appended prop does not override an inherited one.** The subtitle box is three lines tall
  (the file gives it a Width and no Height), so it needs `FontJustificationV JUSTIFYTOP` to grow
  DOWNWARD from the speaker's line — and it had one. But `firstProp` takes the FIRST match and
  INHERITS had already merged the template's `JUSTIFYMIDDLE` into the frame's props, so the
  appended JUSTIFYTOP was never read and a one-line message floated a full line below the name,
  centred in a box sized for three. **Filter the key, then append.** Anywhere this codebase
  re-props a resolved frame, the same trap is set.

### The bust under the name: three ways one panel gets out of step with itself

The symptom was that the wrong speaker's face sat under the right speaker's name, from the
third transmission of a cinematic onwards. The unit type reaching the panel was right every
time (`Ewrd`→`Maiev_Portrait.mdx`, `esen`→`Huntress_Portrait.mdx` — the Watchers are Huntresses),
which is what made it worth chasing rather than guessing. Three separate faults, and the first
one is what exposed the other two:

1. **`TriggerWaitForSound` was not implemented**, so it returned instantly instead of
   suspending. blizzard.j's `WaitForSoundBJ` is its only caller and every cinematic paces
   itself with it — so the Watcher's line and Maiev's reply arrived in the SAME millisecond
   instead of 1.332 s apart. It is a second suspension point beside `TriggerSleepAction`,
   intercepted the same way (`Interpreter.execThreadNative`); the length is the sound's own
   baked `SetSoundDuration`, measured from its last `StartSound`, so a line already half
   spoken waits only the half that is left.
2. **The panel dropped a scene that arrived mid-mount.** `sync()` bailed out on
   `this.mounting` *without* recording that it owed a rebuild, and nothing re-checked when the
   mount landed — so that line never reached the screen at all. Now `wantKey`/`haveKey` are
   separate and a pump closes the gap, re-reading the live state each round so a burst lands
   on the LAST scene rather than replaying the queue.
3. **The bust was loaded on an event, not on a fact.** `setScene` returned "is this portrait
   different from the one I just replaced?" and the host loaded a model only when it said yes
   — a question about a scene that may never have been shown. A/B/A therefore reported
   "unchanged" on the last step and left B's face up. The host now asks for what the current
   scene wants every time, and the loader is a pump keyed on what is actually on the canvas,
   so a stale in-flight load can no longer win by finishing last.

**And `SetCinematicScene`'s `playercolor` is the BUST's team colour** — that is what the
parameter is for. The panel has exactly one team-colourable thing on it (the portrait is a
SPRITE, a live model; the FDF paints both text frames itself), and the native takes the colour
right beside the unit TYPE. We were passing a hardcoded 12 — the neutral BLACK slot — which is
visible in a screenshot as a black backdrop behind the bust where the real client shows the
player's blue. Passing the scene's colour reproduces it.

### Hostility is DIRECTED, and the world must not move before the map has set itself up

Two bugs with one symptom: Rise of the Naga lost its own mission in the opening seconds. Its
Naga stand over the fishing village's ships for the entire chapter and are held off them by one
line of init —

```
call SetPlayerAllianceStateBJ( udg_AP4_Naga, udg_AP3_FishingVillage, bj_ALLIANCE_NEUTRAL )
```

— and two ship deaths is a scripted defeat (`Defeat_Check`, `udg_ShipsRemainingCount < 2`).

**The alliance matrix is directed and we read it mutually.** `hostile()` asked blizzard.j's
`PlayersAreCoAllied` question — ALLIANCE_PASSIVE in BOTH directions — and treated anything less
as a fight. That is the right predicate for *are we allies* (shared XP, ally colours) and the
wrong one for *will this unit attack that one*, which is the **attacker's own** passive grant and
nobody else's. The map proves it: it writes that line for its Naga, its Satyrs, its Wildkin and
Neutral Hostile, always one way, and the village never grants anything back. When it wants a
mutual relationship it says so twice — the Furbolgs get UNALLIED in both directions, two lines
apart. And `bj_ALLIANCE_NEUTRAL` is PASSIVE *alone*: blizzard.j clears the five ally settings and
then puts PASSIVE back on by itself, which is exactly the distinction being drawn.

**And the sim was stepping before the script had run.** WC3 finishes `main()` — CreateAllUnits,
InitCustomTriggers, RunInitializationTriggers — before one frame of play. Ours cannot run the
script until every pre-placed unit's model has streamed in (`startCustom` awaits it), and the sim
ticked throughout, so for a second or two the map ran with none of its own initialisation
applied. `RtsController.holdWorld` holds the STEP across that window now; seeding still runs,
because adoption is what the wait is for.

Either bug alone loses the mission, so both are fixed, and a third rule falls out of the first:
an **auto-acquired** attack is dropped the moment its target stops being hostile (ally someone
mid-battle in WC3 and the shooting stops). An ORDERED attack is never dropped — "attack THAT one"
is the player overriding alliance, and it is also how the harbour sequence sends those same
neutral Naga at those same ships when the script finally wants it. `pnpm sim:test` pins all of it
(`tools/tests/sim-alliance-test.cjs`).

### A trigger the SCRIPT ran is still "the triggering trigger"

`GetTriggeringTrigger()` answers for a `TriggerExecute` / `ConditionalTriggerExecute` /
`TriggerEvaluate` the same way it answers for an event, and the World Editor emits code that
cannot work otherwise. Its run-once idiom is a matched pair, on the Create trigger of every
quest in the campaign:

```
function Trig_Quest_Main_Illidan_Create_Conditions takes nothing returns boolean
    if ( not ( IsTriggerEnabled(GetTriggeringTrigger()) == true ) ) then
        return false
    endif
    return true
endfunction
function Trig_Quest_Main_Illidan_Create_Actions takes nothing returns nothing
    call DisableTrigger( GetTriggeringTrigger() )
```

With no response on the stack the condition asked `IsTriggerEnabled(null)` — false — and
refused: **Rise of the Naga's quest log came up empty**, all four of them. Where only the
`DisableTrigger` half was involved the trigger quietly stopped being run-once instead, which is
worse, because nothing looks broken until it fires twice.

Both routes are fixed: `natives/events.ts` for the off-thread call and
`Interpreter.execThreadNative` for the on-thread one (these three are THREAD_NATIVES — they run
the executed trigger on the CALLING thread so a wait inside blocks the caller). The frame is
pushed on the shared stack, so `resumeThread` carries it across a wait for free. `adoptSuspended`
now also copies the visible responses into the thread it adopts, because the editor reads them
right after one — `TriggerSleepAction` then `QueuedTriggerRemoveBJ(GetTriggeringTrigger())`, and
a queued trigger that never removes itself stalls blizzard.j's strictly-serial queue behind it.
`pnpm jass:test` pins it (`tools/tests/jass-triggering-trigger-test.cjs`).

### A destructable is a widget, and widgets die

`TriggerRegisterDeathEvent` takes a **widget**, not a unit (`common.j`:
`native TriggerRegisterDeathEvent takes trigger whichTrigger, widget whichWidget`), so a gate
raises it exactly as a Footman does. We only pumped unit deaths, so every registration whose
subject was a destructible sat there for the whole match. Rise of the Naga hangs three on it:

```
call TriggerRegisterDeathEvent( gg_trg_Harbor_Cinematic,   gg_dest_ATg4_0111 )
call TriggerRegisterDeathEvent( gg_trg_Village_Razed_Line, gg_dest_LTe1_1140 )
call TriggerRegisterDeathEvent( gg_trg_Shared_Vision,      gg_dest_LTe1_1140 )
```

The first is the chapter's second act — breaking the demon gate is what starts the harbour
sequence. `Interpreter.pumpDestructableDeaths` fires them, matched by the record's map id
(handles are interned per record, so identity would work too), with `GetDyingDestructable` and
the generic `GetTriggerWidget` as responses. `MapViewerScene.killDestructible` queues them —
every route in goes through it, including the sim's own reaper when a gate is broken by an axe —
and the pump drains them beside the unit deaths. `SetDestructableLife(d, 0)` routes through the
same door: life driven to zero IS a death, clip and event included.

### Hostility, for players 12 and 15

The alliance matrix is where a map talks to **Neutral Hostile**, which is player 12, an ordinary
row. Our sim files every neutral under owner −1 and the two allegiance lookups bailed on that, so
creeps kept the plain team rule and no `SetPlayerAlliance` could reach them. Rise of the Naga's
init writes the same line for its Naga, its Satyrs, its Wildkin **and** Neutral Hostile:

```
call SetPlayerAllianceStateBJ( Player(PLAYER_NEUTRAL_AGGRESSIVE), udg_AP3_FishingVillage, bj_ALLIANCE_NEUTRAL )
```

The four player-owned sides obeyed it and the creeps did not, so the creeps alone went on sinking
the fishing village's ships — and two ship deaths is a scripted defeat. Both lookups go through
`jassOwnerOf` now, the same translation every other sim→script boundary uses. A creep pair lands
on 12/12, which `AllianceTable.get` answers true for, so "creeps don't fight each other" is
unchanged. `seedFromTeams` skips slots 12–15 outright: they are in no lobby force, and a map with
twelve forces would otherwise ally Neutral Hostile to a real side.

**Neutral Passive is a row too, once a script has WRITTEN it.** It is at peace with everybody by
default, and `hostile`/`allied` used to answer "no" for it without asking. Founders of the North
keeps its whole town on Player(15), guards and towers included, and arms it by script:

```
call SetPlayerAllianceBJ(Player($F),ALLIANCE_PASSIVE,false,Player($C))   // …and the reverse
```

so the towers stood and watched a bear maul a hero between them. A pair the script has written
(`AllianceTable.passiveWritten`) is now read off the matrix for a Neutral Passive unit as for any
other; an unwritten one keeps the default, since the empty matrix grants nothing and every shop and
critter would otherwise be at war. The same map's "Gather Pearls" is a Heal autocast aimed at
`invulnerable,neutral,structure`, with every reef set to 90 % life so that it is wanted:
`friendlyAutocast` in `src/sim/world.ts` is what reads such a row as one for a neutral body.

### A cinematic takes the whole interface

`ShowInterface(false)` is not just the letterbox. Three surfaces answer to it, and only the first
did: the HUD's widget layer (`GameHud`), the console CHROME (`ui/consoleUi.ts` — the bottom band
AND the top strip with the resource readout and the Quests/Menu/Allies/Chat buttons), and the
world-layer status bars (floating health, mana, and the hero level badge, built in
`RtsController.updateHealthBars`). All three are driven off the same `interfaceShown && userUi`
pair in `MapViewerScene.syncHudVisible`.

**A fourth surface joined them later, and it is the one a player notices**: the top-right stack —
the leaderboard, the multiboard and the countdown windows (`updateScriptUi`). Those are interface
too, and WC3 has no scoreboard hanging over a cutscene; ours stayed up, so Extreme Candy War's
intro played under its own kill-count board. Keyed on `interfaceShown` alone rather than the pair,
for the same reason the cursor and the console panels are: `EnableUserUI(false)` is the momentary
blackout blizzard.j flicks around each cinematic FADE, and a board must not blink for it.

And the speaker's bust TALKS. `SetCinematicScene`'s last parameter is the voiceover's length —
`DoTransmissionBasicsXYBJ` passes the sound's own duration — which is exactly how long to hold
the model's "Portrait Talk" clip. The HUD's portrait had done this since the selection sounds
landed; the cinematic panel's, the one the player actually watches, never did.

### MAP_CONTROL_NEUTRAL is an ALLIANCE, not a shield

`SetPlayerController(p, mapcontrol)` looks like a lobby setting, and five of its six values are.
The sixth is not: common.j's **NEUTRAL (3)** — and RESCUABLE (2), which is neutral-until-rescued —
means the slot is *played as a neutral*.

That is how a campaign parks a village next to the army about to burn it. Rise of the Naga sets it
on three slots — the Fishing Village (2), the Watchers' Trackers (1) and the Prisoners (9) — every
one of them a side the mission needs to find ALIVE. Ignoring it, Illidan (a real computer slot,
standing 573 units from the village's transport ship and carrying a 650 acquisition range) simply
attacked it in the opening seconds, and the ships the quest is named after started dying before
the player had moved. He is named in no alliance line anywhere in the chapter, so the controller
is the only thing holding him.

**But it is not a flag that makes a player unattackable**, and the same map proves it. Its Wildkin
cinematic sets a neutral-controlled player at a computer one on purpose:

```
call SetPlayerAllianceStateBJ( udg_AP2_Trackers, udg_AP6_Wildkin, bj_ALLIANCE_UNALLIED )
call SetPlayerAllianceStateBJ( udg_AP6_Wildkin, udg_AP2_Trackers, bj_ALLIANCE_UNALLIED )
```

— both directions, deliberately, so a Berserk Wildkin can maul one of the Watchers' Archers on
camera; the scene writes `bj_ALLIANCE_NEUTRAL` back afterwards to call it off. Against a flag
those four lines are inert and the fight the shot is OF never happens.

So it is granted the way the game grants it. `bj_ALLIANCE_NEUTRAL` is precisely "clear the ally
settings, then set `ALLIANCE_PASSIVE`" (Blizzard.j's `SetPlayerAllianceStateBJ`), and a neutral
controller is that, MUTUALLY, with every other slot — the twelve players plus 12 (Neutral Hostile,
whose creeps would otherwise sink the same ships) and 15. Illidan still ignores the village from
config() onward, the map's own later alliance calls override it for the pairs they name, and an
ORDERED attack lands regardless (the harbour sequence points its Naga at those very ships).
`RtsController.setPlayerNeutral`; `SimWorld.neutralPlayers` survives as what the SELECTION CIRCLE
reads, since a neutral player's units ring yellow.

### RemoveUnit takes a unit out of every group

WC3 draws a line a plain `Set<handle>` does not. A unit that DIES stays in the groups it was in
(which is why so much GUI code filters on `IsUnitAliveBJ`); a unit that is REMOVED is gone from
the world and therefore from the groups too — there is no widget left to hold.

Rise of the Naga refuses to end without it. Its victory is

```
if ( CountUnitsInGroup(udg_NagaVictoryGroup) <= 0 ) then …
```

over a group filled at init from every Naga in a rect — and the very next init trigger, the
difficulty pass, calls `RemoveUnit` on the extra hard-mode Naga standing in that same rect. On
Normal the group therefore started with two members that could never die, so killing every Naga on
the map left the count at 2 and the chapter simply never finished. `natives/groups.ts`'s
`liveMembers` prunes them — permanently, since the handle can never come back — and `RemoveUnit`
records the fact on the handle (`JassUnit.removed`).

### A cinematic waits for the line to actually START

`TriggerWaitForSound` measured its wait from the moment the SCRIPT called `StartSound`. Sound is
not instantaneous here: the clip has to be read out of the archive and decoded before a sample can
be scheduled, and a several-second campaign mp3 played for the first time is not free. Every wait
therefore finished that much before the voice did — and since a cinematic is a chain of them, the
error lands on the next line, which is what the player hears as two people talking at once.

`SoundObj.pending` is the gap: true between `StartSound` and the first sample, and the audio layer
re-stamps `startedAt` when it gets there (`playScript`'s `onStart`). The wait polls one frame at a
time until the line has begun, then waits out the remainder — capped, and skipped entirely when
nothing is going to play at all (no engine, no file, audio muted), because a poll for a clip nobody
is loading would hang the cinematic rather than pace it.

### A cinematic runs on the SIM's clock, not the renderer's

Everything the panel counts down was written by the map in the same seconds its
`TriggerSleepAction`s are written in. `SetCinematicScene`'s `sceneDuration` decides when a line of
subtitle comes off; the script's own sleep decides when the next one arrives. Those two clocks
have to be the same clock — and the render clock is not it.

`advanceSim` steps at most `MAX_STEPS_PER_FRAME` (a twelfth of a second) per frame and **drops the
remainder**, so on any frame that runs long game time falls behind wall time and never catches up.
Aged on wall time, every subtitle expired early: on the swiftshader harness (3 fps, where game
time runs ~4× slow) a nine-second line of Maiev's was gone in two, and even a brief dip mid-scene
reads as lines being cut off mid-sentence. The panel is now handed the game seconds the sim
actually stepped that frame (`MapViewerScene.simAdvanced`), which also means a paused game pauses
the cinematic, as WC3's does.

Measured over the chapter's intro, every line now arrives on the script's own arithmetic — 0.5 +
6.0 + 0.5 s between Maiev's first line and the Watcher's, 1.33 s from the Watcher's to the next
(that one is a `WaitForSoundBJ`, and 1.33 s is the clip), 7.1 s of camera work after it — and the
last scene comes down at exactly its `sceneDuration`.

### The cursor goes with the interface

WC3 draws no mouse cursor under a letterbox. `ShowInterface(false)` takes the console, the status
bars and the pointer together — there is nothing left on screen to point at. Keyed on the letterbox
alone, not on `EnableUserUI`, which blizzard.j flicks off and on around each cinematic fade and
which would otherwise make the cursor blink back mid-scene.

### `ResetToGameCamera` gives back the player's OWN zoom

`CinematicModeExBJ(false)` does not touch the camera — a map hands it back itself, and every
chapter's cleanup does it with `ResetToGameCamera` after restoring the position it saved. "The
game camera" is not a constant: its distance is whatever the player last zoomed to. Ours answered
with the melee start distance, so every cinematic in the game quietly took the player's zoom away.
`MapViewerScene.playerDistance` is written only by the wheel (and the match's opening framing),
never by the script's tweens, so a scene that spends forty seconds dollying through six camera
setups still returns to the zoom the player was on.

### ESC skips a cinematic, and the map decides what that means

`EVENT_PLAYER_END_CINEMATIC` (`ConvertPlayerEvent(17)`). The engine raises it for the local
player and stops there; the skip itself is written out longhand in every campaign chapter.
NightElfX01:

```
call DisableTrigger( gg_trg_Intro_Skipped )
call TriggerRegisterPlayerEventEndCinematic( gg_trg_Intro_Skipped, Player(0) )
```

Created **disabled**, enabled by the intro trigger at its own comment — `// CINEMATIC BEGINS -
Cinematic Can Now Be Skipped` — and disabled again by the cleanup, so the map owns the window in
which ESC does anything. Its action then fades out, runs the cleanup trigger, leaves cinematic
mode and starts the gameplay trigger; its first line is `DisableTrigger( GetTriggeringTrigger() )`,
so a second tap during the fade cannot run the teardown twice. `Interpreter.firePlayerEvent`
matches the registration's player and event enum, and `fireTrigger` already honours `enabled`.

The raiser is `render/mapViewer.ts`, gated on **`ShowInterface(false)`** — cinematic mode is what
`CinematicModeBJ` turns off, and the letterbox is what it looks like. Outside it ESC keeps its
ordinary job (the HUD's `cancel`), and the two never both answer one press because the HUD's key
handler stands down while the console is hidden. `pnpm jass:test` pins the match rule
(`tools/tests/jass-cinematic-test.cjs`, which also pins the sound wait above).

### Three bugs, and only the live run could find two of them

- **Every `mapcontrol` index was off by one** — a 23-milestone-old bug in a *different* subsystem.
  common.j says `MAP_CONTROL_USER = ConvertMapControl(0)`; we stored the human as **1** in the
  lobby hand-off (`config()` had already set it right; `applyLobby` overwrote it). So
  `GetPlayersByMapControl(MAP_CONTROL_USER)` built an **empty force**, and every GUI "for each
  user player" loop in the corpus — one of the commonest shapes there is — quietly did nothing.
  Monolith wraps its entire intro in one, which is how it finally surfaced. §7.24 pins it.
- **A camera angle must blend along the SHORTEST ARC.** Monolith's shot stores
  `ANGLE_OF_ATTACK = 320.8` and the game camera's is `-54.4` — the same tilt, written 375° apart.
  Blending the raw numbers sweeps the camera `320.8 → 238 → 159 → 75 → -44.9` over six seconds:
  it pitches through the horizon, goes fully **upside-down**, and comes back, while the map thinks
  it asked for a 15° nudge. **Every headless check passed**, because both endpoints were right —
  it took a live time-series of `s.pitch` to see it. (`FIELD_OF_VIEW` is deliberately not circular:
  a lens angle is a magnitude, not a bearing.)
- **The letterbox does not fade in at map init.** `CinematicModeExBJ` opens with
  `if (not bj_gameStarted) then set interfaceFadeTime = 0` — so a cinematic that starts before the
  game does (Monolith's) simply *has* its bars on the first frame. Not a bug in the end, but it
  looked like one until the source explained it.

Verified (`pnpm jass:test` §7.24) — 24 checks driven through the **real** blizzard.j BJs
(`CinematicModeBJ`, `CinematicFadeBJ`, `CameraSetupApplyForPlayer`, `TransmissionFromUnitWithNameBJ`,
`PingMinimapLocForForceEx`) against the **real** `ScriptCamera`, including a permanent gate that
**no `…BJ` is registered as a native** (the shadowing bug that hid the alliance surface until 7.22)
and the shortest-arc gate above. A transmission's duration is *derived*, not asserted:
`bj_NOTHING_SOUND_DURATION` (5 s, for a null sound) + the map's 10 s = 15 s, and the portrait hangs
on `bj_TRANSMISSION_PORT_HANGTIME` (1.5 s) longer.

Verified **live**: `(4)Monolith`'s own intro cinematic plays end to end — letterbox in, the camera
on its own `gg_cam_Monolith_Intro_Shot`, a six-second drift home under a six-second fade to black,
then the game handed back intact (HUD, camera, fog, day/night clock). `(4)WarChasers`' Soul Keeper
transmits with his animated bust in the game's own frame, his name in his player colour and his
subtitle beneath — and its own "Snap Camera to Player" trigger re-locks the camera on the hero
between shots, which is the map behaving exactly as written. Pings pulse on the minimap
(screenshots).

**Not modelled:** `UnitAddIndicator` (the white flash over a transmission's speaker),
`SetCinematicCamera` (a camera path authored in an `.mdx` — no bundled map uses one), the cine
filter's **texture** (every fade in the corpus is a `White_mask`/`Black_mask`, i.e. a flat colour;
a shaped mask like `SpecialPowMask` degrades to that colour), `SetCineFilterStartUV`/`EndUV` (a
scrolling filter), and the **game-speed multipliers** — `SetGameSpeed` is recorded and read back
(which is all cinematic mode needs) but not applied, because WC3's five speeds are engine
constants that live in no data file we have and guessing one is exactly what `AGENTS.md` forbids.

## The custom map's world must exist before its script runs (7.25 — done, live)

Three bugs, reported from playing **(4)WarChasers** through the real lobby: *two soundtracks at once*; *the camera is
not on my wisp, sits at a strange angle and cannot be panned*; *picking a hero spawns two ENEMY heroes on my hero
spawn*. Two of the three are **one root**. The bisect (proved from the diff, not by eye — `src/audio/sounds.ts` and
`src/jass/interpreter.ts` are byte-identical at 9462dc1 and cf638d4, and `startCustom` had the same ordering, while
`src/jass/natives/camera.ts` is a **new file** in cf638d4):

| Symptom | New in 7.24? | Root |
|---|---|---|
| Two soundtracks | **No** — 7.20 | The music channel is claimed *after* the mp3 decodes |
| Camera wrong / unpannable | **Yes** — but only as a *revealer* | 7.24 made the camera natives real; they then rode a handle bound to nothing |
| Two enemy heroes | **No** — predates it | The enter-region baseline was seeded from an empty world |

### The shared root: `startCustom` ran the script before the world existed

WC3's `main()` calls `CreateAllUnits()` **before** `InitCustomTriggers()`. 7.3 codified that for melee — `startMelee`
seeds the `.doo` units and `await waitForMapUnits()`s them all into the sim *before* running the script, because
otherwise `MeleeFindNearestMine` finds no mine. **`startCustom` never got the same treatment**: it ran the map's script
first and enabled seeding afterwards. The script therefore talked to an empty world, and two things fell out of it:

- **Every `gg_unit_*` handle bound to nothing.** `CreateUnit` inside `CreateAllUnits` only *records* its row (the unit
  is already on the map, `.doo`-adopted) and binds the handle to the unit standing at (x, y) — but nothing was standing
  anywhere yet, so `findPlacedUnit` returned −1. **321 handles on WarChasers**, including all four selector wisps. The
  map then asks the camera to *ride* one — `SetCameraTargetControllerNoZForPlayer(Player(0), gg_unit_ewsp_0006, …)` —
  and `RemoveUnit`s the wisps of the slots nobody is playing. Both fell on the floor. With no unit to ride, the camera
  was left to the `Snap Camera to Player` trigger, which re-applies `gg_cam_CamStart1` **every 2 seconds** — hence a
  camera pinned to a fixed point (−7718, −9039) that drags back within ~1.5 s of any pan. *The map does intend a locked
  camera* (it also ships `Player{1,2,6,7} Disallow MouseWheel`); the bug was that it was locked to a **point** instead
  of to the **player's unit**.
- **The enter-region baseline was seeded from nothing.** A unit already inside a rect when its trigger registers must
  never fire it — in WC3 it *can't*, because it exists first. Ours streamed in afterwards, so every pre-placed unit
  standing in a watched rect counted as **entering** it on the first pump. On WarChasers that is not cosmetic: each hero
  pedestal is a rect holding a **Circle of Power (`ncp2`) and a display statue of that hero**, both **Neutral Passive
  (player 15)** — and the Robo-X pedestal's trigger carries **no `== 'ewsp'` condition** (the map's own quirk; the other
  seven have one). So both of them ran it: `CreateNUnitsAtLoc(1, 'OC10', GetOwningPlayer(GetEnteringUnit()), …)` twice,
  with the entering unit's owner being **15**. Two Neutral-Passive Robo-X heroes, on `gg_rct_Start2` — the players'
  shared hero spawn. Exactly two, exactly there. The player only *sees* them when their own hero arrives.

**Fix** (`src/render/mapViewer.ts` `startCustom`): `enableSeeding()` → `await waitForMapUnits()` → *then* `runMapScript`.
The same three lines `startMelee` has had since 7.3.

### The music channel had no arbiter (`src/audio/sounds.ts`)

WC3 has exactly **one** music channel, and every music native is a bid to own it. Ours claimed it only when the mp3
finished decoding: `startMusicTrack` stopped `this.music` (still `null` at that point) and then `src.start()`ed on the
`.then`. Two starts inside one decode window therefore both reached the speakers, and nothing held the first one's node
to stop it again — it played to the end, orphaned, under the second. WarChasers opens exactly that way:

```
main():                     call SetMapMusic( "Music", true, 0 )      // the race playlist
Trig_Initialize_WarChasers: call PlayMusicBJ( gg_snd_Undead2 )        // …~1 ms later, still decoding
```

**Fix:** a **generation token**. `claimMusicChannel()` silences the incumbent and bumps `musicGen` **synchronously**; a
decode that lands against a stale token is discarded rather than played. `stopMusic` and `playThematicMusic` claim it
too. (The same question, asked of the camera, already has an answer: `ScriptCamera` is a single writer where the last
caller wins — an explicit pan drops the followed unit and `setTargetUnit` drops an in-flight pan.)

### The lobby had no business re-teaming a custom map (Theme A)

Our lobby defaulted every slot to `team = slot.id + 1` — its own team — and `Runtime.applyLobby` wrote that over what
`config()` had already decided. On WarChasers, whose `InitCustomTeams` allies players **0/1/5/6 on team 0**, that made
three co-op partners into **enemies**, and their units into hostile ones. The authority is in the map, and the w3i says
so out loud: flag **`0x0040` "use custom forces"** (set on WarChasers, **not** on Echo Isles or any melee map) plus its
**FORCE** records — force 0 = players 0/1/5/6, force 1 = player 11 — which is precisely what `InitCustomTeams` restates.
So `parseMapInfo` now derives `PlayerSlot.team` from the map's forces when that flag is set, and the lobby defaults to
it (and greys race/team out under `0x0020` "fixed player settings", which WarChasers also sets). Without the flag —
i.e. every melee map — the map says nothing about teams, so **melee is untouched** by this: the teams there are
the lobby's to hand out. (What the lobby hands out has since changed: a melee map now opens every seat on Random, in
two teams split down the slot order — `meleeSeat` in `src/ui/lobby.ts` — rather than a seat per team.)

The rest of Theme A came back **clean**: an audit of every hard-coded common.j index in `src/` against `Scripts\common.j`
found `mapcontrol` (fixed in 7.24) to have been the only wrong one. The **7.25 enum-index gate** in
`tools/tests/jass-corpus-test.cjs` now re-derives them all from common.j so they cannot drift again — and because our
constants are *named after* common.j's (`EVENT_UNIT_DEATH = 53`), it picks up new ones automatically.

Verified (`pnpm jass:test` §7.25): 418 common.j constants parsed as the oracle; 40 name-identical constants plus the
`MAP_CONTROL` / `CAMERA_FIELD` / `JassFogState` / `AllianceType` tables all match; a unit standing in a rect never fires
its enter trigger, and one that crosses in fires it exactly once with the right `GetEnteringUnit`. Verified **live** on
WarChasers: `camTarget == wispAt` to the unit (the camera rides the selector wisp, then the hero the player picks);
**one** audible music track where there were two (counted off the live `AudioBufferSourceNode`s, not our own
bookkeeping); **zero** Neutral-Passive heroes where there were two; all four wisps co-allied on the map's own team.
Echo Isles: town hall + 5 workers, 500/150, teams unchanged.

## What's NOT done yet (next tasks — keep this list honest)

- ~~A pre-placed CUSTOM-type unit is seeded under its BASE type id~~ — **fixed** (468192d0, `repairCustomRowIds` in
  `render/mapViewer.ts`): mdx-m3-viewer declares a w3u object by cloning its base row, and `unitid` is not a
  modification field, so the clone went on answering to the base's rawcode; the repair writes every row's identity
  column back to the key it is filed under, before anything is adopted. Re-checked live on WarChasers (2026-12-06):
  the `OC10` statue is seeded as `OC10` with its own 775 hit points (no `Otch` left on the map), and **all 62
  `gg_unit_*` handles bind** — 321 → 57 → 0.
- **Custom-ability *behaviour*** — object data now gives a custom ability its real numbers, but only abilities whose base
  `code` is in `KNOWN_ABILITIES` (src/data/abilities.ts) actually *do* anything; an unknown base code loads as data but
  stays passive/uncastable (graceful, but inert).
- **Events:** none of common.j's unit events is left unraised. The last was `EVENT_(PLAYER_)UNIT_UPGRADE_*` (29–31 /
  66–68, a structure's tier upgrade): queued, cancelled and landed in the sim exactly as research is (`noteUpgrade`,
  FINISH after the morph so `GetUnitTypeId` already reads the Keep), with the building as `GetTriggerUnit` — common.j
  declares no other response for them (`tools/tests/jass-upgrade-event-test.cjs`). Which type the real client reports for a
  building MID-upgrade is unverified; we report the one it still has. *(`..._RESEARCH_*` — issue #242; `_SUMMON` and
  `_SELL`/`_SELL_ITEM` fire; `..._SELECTED`/`_DESELECTED` — 7.28; `EVENT_PLAYER_STATE_LIMIT` — 7.2i.)*
- **Natives on demand** — use `pnpm jass:coverage` to prioritise what is left, and see the caveat on its number above
  (it is a floor: anything a map reaches through a BJ is under-counted).
- ~~The 7.23 weather ambient sound bed~~ — **plays** (`MapViewerScene.syncWeatherBeds`): an enabled effect whose rect
  holds the camera's focus sounds its `AmbientSound` row ("AmbientSoundRain" → RainAmbience.wav, "AmbientSoundTestWind"
  → WindLoopStereo.wav) through the AMBIENT volume group, looped and unpositioned (the rows carry no WANT3D). Tying it
  to the rect is OURS — nothing we have says when the real client starts and stops it. Live on Monsoon: the rain's
  loop is playing, `EnableWeatherEffect(…, false)` stops it and turning the storm back on restarts it.
- **The 7.21 countdown format is still not ground-truthed** — M:SS under an hour / HH:MM:SS over is *inferred* from the
  `Game.dll` string dump, not measured. To settle it, read the clock off a real client.

## Every native common.j declares now has an answer (issue #313)

`pnpm jass:coverage -- --all` used to list 178 natives the install's own 1.30.4 `common.j` declares
and nothing implemented. Each one logged "not implemented — safe default" once and answered
null/0/false, so no map stopped and each map silently lost what the call was for. They are
answered now, in four modules beside the rest (`src/jass/natives/`):

| module | what it holds |
| --- | --- |
| `unitExtras.ts` | an animation by index or rarity, vision lent per unit, a body that does not rot, construction/upgrade progress, alarms, day-sleepers, rescue, the propulsion window, timed life, build orders, the "instant" orders, `CreateUnitByName`, `SetPlayerUnitsOwner`, the special minimap icon |
| `pools.ts` | unit pools and item pools (a weighted draw over the script's seeded stream), `Add/Remove…AllStock` |
| `abilityInfo.ts` | an ability's art and sound by object id, `AddSpellEffectById…`, the tooltip/icon/card position of a button's other two faces, one item's own words and icon, `BlzDecPlayerTechResearched` |
| `gameExtras.ts` | `SetTerrainPathable`, a region's cells, `SetDoodadAnimation`, the three `Enable…Select`, `ForceUIKey`/`ForceUICancel`, `Cheat`, `DoNotSaveReplay`, tax, score, trackables, and the settings and engine-internal natives |

…plus the events that came with them: `EVENT_PLAYER_UNIT_DECAY`, `EVENT_PLAYER_UNIT_RESCUED`
(with `GetRescuer`), `EVENT_PLAYER_ALLIANCE_CHANGED` (raised by `SetPlayerAlliance` on a write that
changes the setting — Blizzard.j's melee library registers it for every player and re-checks for
victors off it) and `TriggerRegisterFilterUnitEvent`.

**Three kinds, and the kind is stated beside each registration.** BEHAVIOUR is a native that
changes or reads something the engine really keeps. STORED is a setting the game keeps that
nothing else here consumes (creature density, supported game types, a custom campaign's button
row) — written and read back, so a script that sets one and asks later gets its own answer.
NOTHING ON PURPOSE is Blizzard's test harness (`Automation…`), the ladder (`RequestExtra…Data`, the
tournament getters), the lockstep sync markers (`TriggerSync…`), and the natives the game itself
never finished: `AbilityId` "always returns zero" and `AbilityId2String` "always returns an empty
string" (jassdoc — ability NAMES were never implemented, so the five natives that take an
`abilityString` do nothing in the real client either), `BlzSetItemName` "doesn't work", `SetUnitFog`
"unknown, unused". Those are registered to answer exactly what the game answers.

Things the install settles that are easy to get backwards:

- **The propulsion window is an asymmetric trio.** Blizzard.j converts degrees→radians before
  `SetUnitPropWindow` and radians→degrees after `GetUnitPropWindow`, and passes
  `GetUnitDefaultPropWindow` straight through — so the default is already in DEGREES (UnitData
  `propWin`). A unit walks only while it faces within its window, a script's or else its type's, and
  turns on the spot until it does; a window of 0 roots it, though it still turns, swings and casts
  (Hive "Facts Megathread" fact 33; jassdoc says it cannot attack, and is wrong). See
  [`turning.md`](turning.md).
- **`SetUnitCreepGuard(u, true)` is Blizzard.j's `LockGuardPosition`**, which "prevents the AI
  from changing the guard position of a unit" (`UI\TriggerStrings.txt`): a flag on the unit that
  keeps it out of both of the computer's captains (`ScriptSeat.heldBy`). HumanX03 locks four heroes
  with it, which have no guard post at all.
- **`UnitGenerateAlarms(u, generate)` IS `UnitIgnoreAlarm(u, not generate)`** (Blizzard.j 3570).
- **`SetPlayerUnitsOwner`'s second argument is an INTEGER** player index, not a player handle.
- **`BlzUnitCancelTimedLife` kills the unit** — "Removes a unit's timed life, therefore killing
  it. Does nothing when used on a regular unit" (jassdoc).
- **Rescue is an EVENT.** The engine's whole share is `EVENT_PLAYER_UNIT_RESCUED` raised when one
  of a rescuer's units comes near; changing the owner, the sound and the ping are Blizzard.j's
  (`RescueUnitBJ`). The default range is not in any data file — 384 is the value the World Editor
  offers for "Set Rescue Range" (`UI\TriggerData.txt`), which is the nearest thing the install has.

Four of them are the SCREEN's, and each has one place it lands:

- **`DisplayLoadDialog`** opens the F10 menu already on its Load Game face (`EscMenu.showLoad`) —
  what Blizzard.j's defeat dialog calls for its Load button. Nothing happens where Load Game is
  greyed anyway (no save store, multiplayer, a replay window): "Singleplayer only" (jassdoc).
- **`DisableRestartMission`** greys the End Game panel's **Restart Mission** — which is therefore
  a LIVE button now, where it used to be greyed for good: in single player it plays the map
  again from the top through the same door the defeat dialog's Restart uses (`RestartGame`).
  "This button is only enabled in singleplayer" (jassdoc), and never in a replay. It restarts at
  once: the FDF ships a confirmation panel for Exit Program and none for this.
- **`SetPlayerOnScoreScreen(p, false)`** drops that player's row from the score table.
- **`SetReservedLocalHeroButtons(n)`** leaves the top `n` places of the hero bar empty; the
  heroes keep their order, F-keys and click indices and hang lower.

What used to be listed here as NOT behaviour, and now is (issue #376):

- **Bone look-at and clip blending.** `SetUnitBlendTime` sets the body's clip cross-fade (the viewer
  patch's `setBlendTime`, otherwise UnitUI `blend`), and it is also how fast a looking bone turns —
  "A unit's blend time determines how quickly the unit's body parts turn to face a direction"
  (`SetUnitBlendTimeBJHint`). `SetUnitLookAt` picks the bone by jassdoc's token rule
  (`game/lookAt.ts`) and the patch turns it (`ow3AimBone` in mdx/modelinstance.js): the shortest
  rotation taking the bone's forward (+X — MDX bones carry no bind rotation) onto the target's
  origin plus the offsets, on top of the animated pose, eased over the blend time. An instance
  with a look does not share poses, as a cross-fading one does not. Verify it numerically:
  measured live, the Footman's `Bone_Head` points within 0.0013° of its target.
- **Events.** The hero-revive four, `EVENT_UNIT_ACQUIRED_TARGET`/`_TARGET_IN_RANGE` and
  `EVENT_PLAYER_UNIT_DETECTED` are raised (`SimWorld.unitNews`, `Interpreter.pumpUnitNews`), and so
  are a trackable's HIT and TRACK: the click ray against its model (`RtsController.pickModelsAt`),
  on this machine for the local player, recorded into a replay (`trk`). An invisible trackable
  (`""`) has nothing to point at and is never hit — ours; jassdoc says only that it is invisible.
- **Tree targets.** `GetOrderTargetDestructable`/`GetSpellTargetDestructable` answer for a TREE too:
  the event carries its sim id and the engine maps it back to the record it was planted from.
- **The "instant" orders.** The extra widget is the ITEM of the one order kind that carries a
  target and an item together — the replay protocol's "give item to a unit / drop item on the
  ground", the inventory's `dropitem`: it is put down at the point or handed to the target. Any
  other order is issued as the plain order it names.

What is still NOT behaviour, so nobody mistakes a `✓` for it:

- **The 1.29 mouse events** — the four `BlzGetTriggerPlayerMouse…` getters answer zero outside one.
- **`TriggerExecuteWait`** runs the callee as `TriggerExecute` does and does not park the caller.
- **`EnableSelect`/`EnableDragSelect`'s `ui` flag** (draw the indicator or not) and `EnablePreSelect`
  are not modelled; the `state` half of the first two is.
- **An effect's speed is a MULTIPLIER** (`BlzSetSpecialEffectTimeScale`, and the speed
  `BlzPlaySpecialEffectWithTimeScale` sets): 1.0 normal, 0 holds the frame, a negative one runs
  the clip back to its start and stops there. jassdoc's prose says 100.0 is normal; Blizzard.j's
  `SetUnitTimeScalePercent` (`percent * 0.01`) and every map that calls it say otherwise — the
  evidence is in `src/render/specialFxClock.ts`. `BlzSetSpecialEffectTime` is the playhead, in
  seconds into the clip playing (the Birth's, through the effect's age), held at the clip's last
  frame past its end. A held or backwards effect that is destroyed plays its Death at normal
  speed — ours; no source says.
- **The special minimap icon and a unit's lent sight are the authority's**: neither rides a LAN
  snapshot yet.

Pinned by `tools/tests/jass-native-gaps-test.cjs` (the wiring, through Blizzard.j's own wrappers) and
`tools/tests/sim-native-gaps-test.cjs` (what the world then does).

## A bare `\r` is a line terminator, and a map protector writes them

JASS is line-oriented: a statement ends at the end of its line, so the terminator is a TOKEN and
not whitespace. All three conventions have to produce exactly one of it, and the third is not
hypothetical — a map PROTECTOR re-emits the script it rewrites, and at least one writes old-Mac
endings. Four of the eleven maps in a stock install's own `Maps\Download` are like that: **DotA
v6.71b AI has 93 138 carriage returns and not one line feed**, and Extreme Candy War is mixed.

Skipping `\r` as whitespace made such a file ONE logical line, and a line-oriented grammar then
yields nothing at all. The failure had no error in it anywhere: the parse "succeeded" with zero
functions and zero globals, the map loaded, `config` and `main` were "unknown function", and the
match opened on an empty world. Four maps went from **0 functions to 4022, 13 531, 1285 and 961**
when the lexer learned the third terminator — including Extreme Candy War, whose whole AI
subsystem ([`candy-war-ai.md`](candy-war-ai.md)) is seated by reading that script's globals and
so had never been seated at all.

`tools/tests/jass-line-endings-test.cjs` parses the same program written three ways, checks the token
counts match, and asserts that every map in `Maps\Download` still parses to at least one
function — which is the assertion that would have caught this.

## A trigger's own time events end with the trigger

`TriggerRegisterTimerEvent` makes a timer nobody holds a handle to — the trigger's own clock. A
map that builds its spells out of throwaway triggers arms one per cast: DotA makes a trigger per
Tombstone zombie (a 0.5 s periodic event), per Decay'd hero (an 18–27 s one-shot), per
projectile, and destroys the trigger when the spell is over (`DX7`, sixty seconds after it is
disabled). `DestroyTrigger` dropped the REGISTRATIONS and left the timers: each went on running
and re-arming for the rest of the match, and every sim step walks the whole list
(`Interpreter.advanceTime`). `TimerObj.ownerTrig` names the trigger such a timer belongs to;
`Runtime.dropOwnedTimers` ends them with it, and a one-shot is retired the moment it has fired,
since nothing can ever restart it. `tools/tests/jass-timer-expiry-test.cjs` pins both.

## Neutral Passive is nobody's enemy, and an ability's standing effect leaves with it

Two rules DotA's Smoke of Deceit (`A206`) needs, and neither is about that item.

**`IsUnitEnemy(u, p)` is false for a Neutral Passive unit**, and `IsUnitAlly` true, with nothing
written anywhere — it is why the editor's "belongs to an enemy of" never matches a critter or a
shop. `isUnitAlly` (`src/game/jassHooks.ts`) answered "nobody's ally" for every neutral, and the
smoke's own 0.1 s check — end it when a hero or a STRUCTURE the owner counts an enemy is within
875 — found the base's shops, every one a Neutral Passive structure, and stripped the buff a
tenth of a second after the item was used. A pair the SCRIPT has written itself is still read
off the matrix (`AllianceTable.passiveWritten`); Neutral Hostile, Victim and Extra are unchanged.

**A permanent invisibility leaves with the ability that holds it.** The smoke is
`UnitAddAbility(u, 'A20L')` (an `Apiv` row) beside a disabled Spell Book whose one spell is a
self-only Slow Aura at +15 % (`A20O`, buff `B0E2` — the icon on the Status row), and it ends with
`UnitRemoveAbility`. `SimWorld.removeAbility` dropped the ability and left the invisibility
buff, so once the first fix let the smoke last, its end would have left the unit invisible for
the rest of the match.

## What a trigger may do inside a death or a cast

Three rules Founders of the North leans on (`tools/tests/sim-dead-unit-test.cjs`):

- **SPELL_EFFECT is heard BEFORE the effect** (`SimWorld.announceEffect`, over `castNoted`). A caster
  the handler killed, removed or HID casts nothing; one given another order still does, unless the
  spell is a channel. The hidden half is inferred from the map (its Dismount is a Summon Bear whose
  trigger places the horse itself, then hides the rider), not measured on the real client.
- **`RemoveUnit` on a dead unit takes its body** (`SimWorld.removeBody`): the corpse, the model still
  falling, a dead hero's place at the altar. Its death cry is not heard either: the cries of a step
  wait for the map's death triggers (`RtsController.playDeathCries`).
- **`UnitApplyTimedLife`'s bar** shows on the info panel of its own side's units only (a user's report
  of the original, not measured: the wedding guests are Neutral Passive and show none).
- **`GetUnitState` on a dead unit** answers the mana, max mana and max life it died with until its
  body has left the game (`SimWorld.deadPools`); its life is 0.
- **A point order at a null or removed location is no order**: `IssuePointOrderLoc`,
  `IssuePointOrderByIdLoc` and the two `Group` twins answer false. Read as (0, 0), Founders of the
  North's re-order of its townsfolk marched everyone between towns to the middle of the map.
  Inferred from that script, not measured. `GetLocationX/Y` of one still answer 0.
