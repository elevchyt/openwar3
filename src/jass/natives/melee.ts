// Melee natives (7.3 — issue #33; see docs/triggers.md).
//
// The natives blizzard.j's `Melee*` library stands on. A melee map's own war3map.j
// carries a "Melee Initialization" trigger whose eight calls ARE the melee game:
//
//   MeleeStartingVisibility / MeleeStartingHeroLimit / MeleeGrantHeroItems /
//   MeleeStartingResources  / MeleeClearExcessUnits  / MeleeStartingUnits  /
//   MeleeStartingAI         / MeleeInitVictoryDefeat
//
// All eight are Blizzard's own JASS (Scripts\Blizzard.j in the MPQs) — we interpret
// them rather than reimplement them, so the town hall, the five workers clumped by the
// gold mine, the 500/150 purse, the cleared start-location creeps and the victory/defeat
// conditions all come straight from the game's own script. The load-bearing natives:
//
//   • GetPlayerSlotState  — is this slot playing? (the lobby's answer, not the map's;
//                           see Runtime.applyLobby)                    [natives/config.ts]
//   • GetPlayerRace       — as which race? (a lobby "random" already resolved) [config.ts]
//   • GetResourceAmount / CreateBlightedGoldmine — the gold-mine fiction (below)
//   • GetPlayerStructureCount / GetPlayerTypedUnitCount — the victory/defeat inputs
//
// Everything the engine owns itself and we do not model (preloading, handicap) is an EXPLICIT
// no-op here rather than an unimplemented native: same behaviour, no log noise, and it
// documents what we deliberately don't model.

import type { JassPlayer, NativeCtx, Runtime } from "../runtime";
import { asInt, asNum, asStr, jBool, jInt, jReal, JNULL, truthy, type JassValue } from "../values";
import { intToRawcode } from "../lexer";
import { versionIndex } from "../../data/edition";

type NativeFn = (ctx: NativeCtx, args: JassValue[]) => JassValue;
const def = (rt: Runtime, name: string, fn: NativeFn): void => void rt.natives.set(name, fn);
const playerIndex = (ctx: NativeCtx, v: JassValue): number => ctx.rt.data<{ index: number }>(v)?.index ?? asInt(v);

/** common.j: `constant fgamestate GAME_STATE_TIME_OF_DAY = ConvertFGameState(2)`. */
const GAME_STATE_TIME_OF_DAY = 2;
/** common.j: `VERSION_REIGN_OF_CHAOS = ConvertVersion(0)`, `VERSION_FROZEN_THRONE =
 *  ConvertVersion(1)`. Answered by the edition the client is on (data/edition.ts) — which is
 *  what picks Blizzard.j's V0 melee constants (750 gold / 200 lumber, a 3-hero random-hero roll,
 *  `bj_MELEE_MAX_TWINKED_HEROES_V0`) over the Frozen Throne V1 ones (500 / 150, 4 heroes). */
const VERSION_FROZEN_THRONE = 1;
/** common.j: `PLAYER_NEUTRAL_PASSIVE = 15` — a gold mine's owner. */
const PLAYER_NEUTRAL_PASSIVE = 15;

export function registerMeleeNatives(rt: Runtime): void {
  // --- version + map flags ---
  def(rt, "VersionGet", (c) => c.rt.enumHandle("Version", versionIndex()));
  // "Is this game at least that version": a Reign of Chaos client is not compatible with the
  // expansion — common.ai's PickMeleeHero reads exactly that to draw from three heroes, not four.
  def(rt, "VersionCompatible", (c, a) => jBool(c.rt.enumIndex(a[0]) <= versionIndex()));
  def(rt, "VersionSupported", (c, a) => jBool(c.rt.enumIndex(a[0]) <= VERSION_FROZEN_THRONE));
  // The map flags (Runtime.mapFlags, issue #296): the lobby's Advanced Options seed them, a
  // script's `SetMapFlag` writes them and Blizzard.j reads them back — `IsMapFlagSet(
  // MAP_RANDOM_HERO)` swaps each player's free-hero token for a rolled hero standing by the
  // hall. A `mapflag`'s index is its own bit (common.j: every one is a power of two).
  def(rt, "IsMapFlagSet", (c, a) => {
    const bit = c.rt.enumIndex(a[0]);
    return jBool(bit > 0 && (c.rt.mapFlags & bit) !== 0);
  });
  def(rt, "SetMapFlag", (c, a) => {
    const bit = c.rt.enumIndex(a[0]);
    if (bit > 0) c.rt.mapFlags = truthy(a[1]) ? c.rt.mapFlags | bit : c.rt.mapFlags & ~bit;
    return JNULL;
  });

  // --- the game clock (MeleeStartingVisibility) ---
  // A melee game opens at 08:00 (bj_MELEE_STARTING_TOD), set through
  // SetFloatGameState(GAME_STATE_TIME_OF_DAY, …) — which blizzard.j's SetTimeOfDay /
  // GetTimeOfDay BJs also ride on, so a custom map that skews the clock works too.
  def(rt, "SetFloatGameState", (c, a) => {
    if (c.rt.enumIndex(a[0]) === GAME_STATE_TIME_OF_DAY) c.rt.hooks?.setTimeOfDay?.(asNum(a[1]));
    return JNULL;
  });
  def(rt, "GetFloatGameState", (c, a) =>
    jReal(c.rt.enumIndex(a[0]) === GAME_STATE_TIME_OF_DAY ? c.rt.hooks?.getTimeOfDay?.() ?? 0 : 0),
  );
  // The integer game states (common.j: GAME_STATE_DIVINE_INTERVENTION = 0, GAME_STATE_DISCONNECTED
  // = 1) answer what `SetIntegerGameState` last wrote, and 0 before that — which is the right
  // reading of DISCONNECTED for a machine that has not lost the game (blizzard.j's
  // MeleeDoLeave and GameOverDialogBJ branch on it to say "you were disconnected"). Kept on
  // the runtime (`integerGameState`), so a saved game carries a value a script wrote.
  def(rt, "GetIntegerGameState", (c, a) => jInt(c.rt.integerGameState.get(c.rt.enumIndex(a[0])) ?? 0));
  def(rt, "SetIntegerGameState", (c, a) => (c.rt.integerGameState.set(c.rt.enumIndex(a[0]), asInt(a[1])), JNULL));
  // How fast the clock runs, and whether it runs at all — the sim owns both, beside the clock
  // itself. The scale used to be parked on the runtime and multiplied by nothing, so a map
  // that asked for a slow night got a normal one: Rise of the Naga opens at 19:00 with
  // `SetTimeOfDayScalePercentBJ(25.00)` and was in daylight minutes later.
  //
  // `SuspendTimeOfDay` is the MAP's freeze (blizzard.j's `UseTimeOfDayBJ(false)` is a call to
  // it) and is deliberately a different switch from the cinematic's `EnableDawnDusk`: a
  // cinematic restores dawn/dusk on its way out and must not thereby restart a cycle the map
  // stopped for the whole mission.
  def(rt, "SetTimeOfDayScale", (c, a) => (c.rt.hooks?.setTimeOfDayScale?.(asNum(a[0])), JNULL));
  def(rt, "GetTimeOfDayScale", (c) => jReal(c.rt.hooks?.getTimeOfDayScale?.() ?? 1));
  def(rt, "SuspendTimeOfDay", (c, a) => (c.rt.hooks?.suspendTimeOfDay?.(truthy(a[0])), JNULL));

  // --- the camera (MeleeStartingUnits* frames the starting workers, not the hall) ---
  // The …ForPlayer BJs gate on GetLocalPlayer — and since item 7b that gate is re-run once per
  // recipient, so a call reaching here is for whoever `localViewer` currently says. Which one
  // of those passes is allowed to move the real camera is settled at the HOOK, by
  // `Runtime.localViewHooks`: the extra passes get a stub.
  def(rt, "SetCameraPosition", (c, a) => (c.rt.hooks?.setCameraPosition?.(asNum(a[0]), asNum(a[1])), JNULL));
  // `SetCameraQuickPosition` MOVES NOTHING. It is the World Editor's "Set Spacebar-Point"
  // (UI\TriggerStrings.txt, whose hint spells it out: "a location that the game camera jumps
  // to when the player presses the spacebar"), so it arms the Space key and leaves the view
  // where the player put it. Reading it as a jump is not a small error: Human01 sets one
  // beside EVERY quest ping — "ping the minimap, and Space will take you there" is the
  // stock quest-giver pair — and the Ledger Quest's `SmartCameraPanBJ(…, 0.5)` one line
  // above it would be pointless if the next line snapped the camera to the same spot.
  def(rt, "SetCameraQuickPosition", (c, a) => (c.rt.hooks?.setSpacebarPoint?.(asNum(a[0]), asNum(a[1])), JNULL));

  // --- hero + tech limits (MeleeStartingHeroLimit) ---
  // The availability cap is now REAL (issue #57): the sim's TechState reads it, so
  // Blizzard.j's InitSummonableCaps genuinely hides the Barrage Siege Engine (`hrtt`) until
  // Barrage is researched — `SetPlayerTechMaxAllowed(p,'hrtt',0)`. -1 is WC3's "no limit",
  // which is what ReducePlayerTechMaxAllowed tests for.
  def(rt, "SetPlayerTechMaxAllowed", (c, a) => {
    const player = playerIndex(c, a[0]);
    const tech = intToRawcode(asInt(a[1]));
    const max = asInt(a[2]);
    c.rt.techMaxAllowed.set(`${player}:${asInt(a[1])}`, max);
    c.rt.hooks?.setPlayerTechMaxAllowed?.(player, tech, max);
    return JNULL;
  });
  // SetPlayerAbilityAvailable(p, abil, avail) — the ABILITY twin of the cap above, and the
  // most-called native a downloaded map used that we had no answer for after the predicates:
  // 420 calls in DotA alone. It takes the button off the card and the ability out of the
  // player's hands without taking it off any unit (TechState.abilityAvailable says what
  // survives, and why).
  def(rt, "SetPlayerAbilityAvailable", (c, a) => {
    c.rt.hooks?.setPlayerAbilityAvailable?.(playerIndex(c, a[0]), intToRawcode(asInt(a[1])), truthy(a[2]));
    return JNULL;
  });
  def(rt, "GetPlayerTechMaxAllowed", (c, a) => jInt(c.rt.techMaxAllowed.get(`${playerIndex(c, a[0])}:${asInt(a[1])}`) ?? -1));
  // For an upgrade the count is its researched LEVEL; for a unit type it's how many the
  // player owns. One native, both meanings — that's WC3's own overload.
  def(rt, "GetPlayerTechCount", (c, a) =>
    jInt(c.rt.hooks?.playerTechCount?.(playerIndex(c, a[0]), intToRawcode(asInt(a[1])), truthy(a[2])) ?? 0),
  );
  def(rt, "SetPlayerTechResearched", (c, a) => {
    c.rt.hooks?.setPlayerTechResearched?.(playerIndex(c, a[0]), intToRawcode(asInt(a[1])), asInt(a[2]));
    return JNULL;
  });
  // AddPlayerTechResearched(p, techid, levels) — the RELATIVE form: the level the player has
  // now (GetPlayerTechCount's path, which for an upgrade IS its researched level) plus
  // `levels`, written back through SetPlayerTechResearched's path (TechState floors it at 0).
  def(rt, "AddPlayerTechResearched", (c, a) => {
    const player = playerIndex(c, a[0]), tech = intToRawcode(asInt(a[1]));
    const have = c.rt.hooks?.playerTechCount?.(player, tech, false) ?? 0;
    c.rt.hooks?.setPlayerTechResearched?.(player, tech, have + asInt(a[2]));
    return JNULL;
  });
  def(rt, "GetPlayerTechResearched", (c, a) => {
    // "researched at level N or better" — the 3rd arg is the level being asked about.
    const have = c.rt.hooks?.playerTechCount?.(playerIndex(c, a[0]), intToRawcode(asInt(a[1])), true) ?? 0;
    return jBool(have >= Math.max(1, asInt(a[2])));
  });

  // --- victory / defeat (MeleeInitVictoryDefeat → MeleeCheckForLosersAndVictors) ---
  // A melee player is defeated the moment their team owns no structures, and "crippled"
  // (revealed to everyone after 90s) while they own no main hall. Both counts are read
  // through these two natives, so they have to be real — stub them at 0 and every player,
  // ourselves included, is defeated 2 seconds into the game.
  def(rt, "GetPlayerStructureCount", (c, a) => jInt(c.rt.hooks?.playerStructureCount?.(playerIndex(c, a[0]), truthy(a[1])) ?? 0));
  def(rt, "GetPlayerUnitCount", (c, a) => jInt(c.rt.hooks?.playerUnitCount?.(playerIndex(c, a[0]), truthy(a[1])) ?? 0));
  // GetPlayerTypedUnitCount(p, "townhall", …): `unitName` is the unit's internal TYPE name
  // — UnitUI.slk's `name` column ("townhall", "greathall", "treeoflife", "necropolis") —
  // not its display name or rawcode. Verified in the real game data (Units\UnitUI.slk).
  def(rt, "GetPlayerTypedUnitCount", (c, a) =>
    jInt(c.rt.hooks?.playerTypedUnitCount?.(playerIndex(c, a[0]), asStr(a[1]), truthy(a[2]), truthy(a[3])) ?? 0),
  );
  // GetPlayerAlliance — the native PlayersAreCoAllied (the BJ every ally count rides on)
  // reads both ways — moved to natives/vision.ts (7.22), where it reads the real per-pair
  // alliance matrix instead of collapsing to a team comparison that ignored the setting.
  // A defeated/victorious player is "removed" — we keep them in the world (their units stay,
  // as MeleeDoDefeat's own RemovePlayerPreserveUnitsBJ name promises), but the FACT that their
  // game just ended is load-bearing: it is what closes the match's wire (Phase G item 1).
  // The result is also what `GetPlayerState(p, PLAYER_STATE_GAME_RESULT)` reads back afterwards.
  def(rt, "RemovePlayer", (c, a) => {
    const rec = c.rt.data<JassPlayer>(a[0]);
    if (rec) rec.gameResult = c.rt.enumIndex(a[1]);
    c.rt.hooks?.playerGameOver?.(playerIndex(c, a[0]), c.rt.enumIndex(a[1]));
    return JNULL;
  });

  // --- gold mines (MeleeFindNearestMine → MeleeStartingUnits*) ---
  // In WC3 a gold mine IS a unit ('ngol', Neutral Passive), and that's how the melee
  // library finds it: enumerate the units around the start location, keep the nearest
  // 'ngol', clump the workers 320 units off it. Our sim keeps mines in their own table
  // (SimWorld.mines), so the bridge presents them to the script as unit snapshots
  // (EngineHooks.enumUnits); these two natives are the rest of that fiction.
  def(rt, "GetResourceAmount", (c, a) => {
    const u = c.rt.data<{ simId: number }>(a[0]);
    return jInt(u && u.simId >= 0 ? c.rt.hooks?.getResourceAmount?.(u.simId) ?? 0 : 0);
  });
  // AddResourceAmount(u, amount) — the relative SetResourceAmount (Blizzard.j's
  // AddResourceAmountBJ is nothing but it): read the mine's gold, write back gold + amount.
  def(rt, "AddResourceAmount", (c, a) => {
    const u = c.rt.data<{ simId: number }>(a[0]);
    const hooks = c.rt.hooks;
    if (u && u.simId >= 0 && hooks) hooks.setResourceAmount?.(u.simId, (hooks.getResourceAmount?.(u.simId) ?? 0) + asInt(a[1]));
    return JNULL;
  });
  // The Undead start haunts the nearest mine: BlightGoldMineForPlayerBJ saves the mine's
  // gold, RemoveUnit's the mine, and calls this to raise a Haunted Gold Mine in its place.
  //
  // The hook raises a real `ugol` over the mine (SimWorld.hauntMine) — but the HANDLE it
  // hands back is still the mine's own, and deliberately. Our mine is not a unit (see
  // MINE_ID_BASE): the gold lives on the mine record, the building merely stands over it, and
  // the two things Blizzard.j does with this return value are `SetResourceAmount(newMine,
  // mineGold)` and `GetUnitLoc(nearestMine)` — both of which are questions about the MINE.
  def(rt, "CreateBlightedGoldmine", (c, a) => {
    const x = asNum(a[1]), y = asNum(a[2]), facing = asNum(a[3]);
    const simId = c.rt.hooks?.createBlightedGoldMine?.(playerIndex(c, a[0]), x, y, facing) ?? -1;
    if (simId < 0) return JNULL;
    return c.rt.unitForSim({ id: simId, typeId: "ngol", owner: PLAYER_NEUTRAL_PASSIVE, x, y, facing });
  });

  // --- blight (Undead) -------------------------------------------------------------------
  //
  // These paint the ground, and the melee opening is the reason they have to: every Undead
  // start ends with `SetBlightLoc(whichPlayer, nearMineLoc, 768, true)` (Blizzard.j,
  // MeleeStartingUnitsUndead) — the patch of rot around the haunted mine, which is what the
  // three Acolytes standing there regenerate on. As no-ops the race began its game off
  // blight.
  //
  // `whichPlayer` is ignored, because blight is not owned: it is one property of the terrain,
  // and the native takes a player only so the engine knows whose sight to reveal it in.
  def(rt, "SetBlight", (c, a) => {
    c.rt.hooks?.setBlight?.(asNum(a[1]), asNum(a[2]), asNum(a[3]), truthy(a[4]));
    return JNULL;
  });
  def(rt, "SetBlightPoint", (c, a) => {
    // No radius: one point, which is one terrain corner (BlightGrid's lattice is 128 apart).
    c.rt.hooks?.setBlight?.(asNum(a[1]), asNum(a[2]), 1, truthy(a[3]));
    return JNULL;
  });
  def(rt, "SetBlightLoc", (c, a) => {
    const loc = c.rt.data<{ x: number; y: number }>(a[1]);
    if (loc) c.rt.hooks?.setBlight?.(loc.x, loc.y, asNum(a[2]), truthy(a[3]));
    return JNULL;
  });
  def(rt, "SetBlightRect", (c, a) => {
    const r = c.rt.data<{ minX: number; minY: number; maxX: number; maxY: number }>(a[1]);
    if (!r) return JNULL;
    // A rect, painted as the disc that covers it from its own centre — the grid paints discs
    // and nothing in the stock scripts uses this one, so a corner-exact rect would be
    // machinery with no caller. Recorded rather than silently approximated.
    const cx = (r.minX + r.maxX) / 2, cy = (r.minY + r.maxY) / 2;
    c.rt.hooks?.setBlight?.(cx, cy, Math.hypot(r.maxX - cx, r.maxY - cy), truthy(a[2]));
    return JNULL;
  });
  def(rt, "IsPointBlighted", (c, a) => jBool(c.rt.hooks?.isPointBlighted?.(asNum(a[0]), asNum(a[1])) ?? false));

  // --- melee AI (MeleeStartingAI) ---------------------------------------------------------
  //
  // `StartMeleeAI(p, "orc.ai")` is where a computer player is actually seated, and it is the
  // MAP that gets there: Blizzard.j's MeleeStartingAI walks the slots, keeps the PLAYING ones
  // whose controller is MAP_CONTROL_COMPUTER, and picks the .ai file for the race each
  // resolved to. Ours are ports of those same four files (src/ai/, docs/melee-ai.md), so the
  // filename names the race and nothing else has to be passed.
  //
  // Driving it from here rather than from the match setup is the whole point: a map whose
  // Melee Initialization trigger omits "Run melee AI scripts", and every custom map (which
  // runs none of the melee library at all), then gets exactly what the real game gives them —
  // computer slots that sit still, driven by the map's own triggers if it has any.
  def(rt, "StartMeleeAI", (c, a) => (c.rt.hooks?.startMeleeAI?.(playerIndex(c, a[0]), asStr(a[1])), JNULL));
  // `StartCampaignAI(p, "o03_blue.ai")` — a CHAPTER seating a computer on its own script out of
  // the install's `Scripts\` (207 of them). Run the same way a map's own `.ai` is
  // (src/ai/scriptAi.ts, docs/melee-ai.md "A map's own AI"): a chapter's computers are the
  // mission's, and the mission's AI is that file.
  def(rt, "StartCampaignAI", (c, a) => (c.rt.hooks?.startCampaignAI?.(playerIndex(c, a[0]), asStr(a[1])), JNULL));
  def(rt, "CommandAI", (c, a) => (c.rt.hooks?.commandAi?.(playerIndex(c, a[0]), asInt(a[1]), asInt(a[2])), JNULL));
  // The guard posts a script computer keeps for its preplaced units (src/ai/scriptAi.ts
  // GuardPosts): a trigger "ignores" one before it walks the unit off somewhere itself
  // (HumanX02, HumanX03), or "recycles" it to hand the unit back to the AI.
  const simOf = (c: NativeCtx, v: JassValue | undefined): number => (v ? c.rt.data<{ simId: number }>(v)?.simId ?? -1 : -1);
  def(rt, "RemoveGuardPosition", (c, a) => {
    const id = simOf(c, a[0]);
    if (id >= 0) c.rt.hooks?.guardPosition?.(id, "ignore");
    return JNULL;
  });
  def(rt, "RecycleGuardPosition", (c, a) => {
    const id = simOf(c, a[0]);
    if (id >= 0) c.rt.hooks?.guardPosition?.(id, "recycle");
    return JNULL;
  });
  def(rt, "RemoveAllGuardPositions", (c, a) => (c.rt.hooks?.removeAllGuardPositions?.(playerIndex(c, a[0])), JNULL));
  // SetUnitCreepGuard(u, flag) — the native under Blizzard.j's LockGuardPosition, "prevents the
  // AI from changing the guard position of a unit" (UI\TriggerStrings.txt). See GuardPosts.locked.
  def(rt, "SetUnitCreepGuard", (c, a) => {
    const id = simOf(c, a[0]);
    if (id >= 0) c.rt.hooks?.lockGuardPosition?.(id, truthy(a[1]));
    return JNULL;
  });
  // The Preload family: natives/preload.ts.
  // The experience rate, 1 = 100 % (SimWorld.xpHandicap). Test of Balance halves it for the
  // player who takes its bonus-levelling reward — GetPlayerHandicapXPBJ / 2 — so the getter
  // has to answer what the setter wrote, and the default is the engine's full rate.
  def(rt, "SetPlayerHandicapXP", (c, a) => (c.rt.hooks?.setXpHandicap?.(playerIndex(c, a[0]), asNum(a[1])), JNULL));
  def(rt, "GetPlayerHandicapXP", (c, a) => jReal(c.rt.hooks?.xpHandicap?.(playerIndex(c, a[0])) ?? 1));
  // …and the handicap itself, the same shape: stored, default 1, so GetPlayerHandicapBJ
  // (`GetPlayerHandicap(p) * 100`) reads 100 % and not 0 % (SimWorld.playerHandicap, which
  // opens on the lobby's row and scales every unit's maximum life).
  // A computer's race in a whole-game mod is read here, until the script sets the real one
  // (JassPlayer.raceAsHandicap).
  def(rt, "SetPlayerHandicap", (c, a) => {
    const seat = c.rt.setup.players.get(playerIndex(c, a[0]));
    if (seat?.raceAsHandicap) seat.raceAsHandicap = false;
    c.rt.hooks?.setPlayerHandicap?.(playerIndex(c, a[0]), asNum(a[1]));
    return JNULL;
  });
  def(rt, "GetPlayerHandicap", (c, a) => {
    const seat = c.rt.setup.players.get(playerIndex(c, a[0]));
    if (seat?.raceAsHandicap && seat.modRace) return jReal(seat.modRace / 100);
    return jReal(c.rt.hooks?.playerHandicap?.(playerIndex(c, a[0])) ?? 1);
  });
  // PauseCompAI — a computer player's AI stops deciding (blizzard.j's PauseAllCompAI, which a
  // cinematic calls to freeze every computer while it plays).
  def(rt, "PauseCompAI", (c, a) => (c.rt.hooks?.pauseCompAi?.(playerIndex(c, a[0]), truthy(a[1])), JNULL));
  // PickMeleeAI compares against AI_DIFFICULTY_NEWBIE = ConvertAIDifficulty(0), so hand
  // back a real handle rather than a null one.
  def(rt, "GetAIDifficulty", (c) => c.rt.enumHandle("AIDifficulty", 0));
}
