import { armorSoundCode, defenseTypeCode, targetedAsCode } from "../data/unitFieldCodes";
import { bodyUnitId, isOffField, jassOwnerOf, type SimWorld, type SimMine, type SimUnit, type StoredUnitState, type UnitStat } from "../sim/world";
import type { EngineHooks, UnitSnapshot } from "../jass/runtime";
import { MAIN_HALL_CHAINS } from "../data/races";
import { AttackType, MoveType } from "../data/enums";
import { MELEE } from "../data/gameplayConstants";
import { fogStateOf, type FogState } from "../sim/vision";
import { PathingFlag } from "../sim/pathing";
import type { FogArea } from "./fog";
import { isNeutralSlot, neutralSlot, PlayerSlot, PrimaryAttribute } from "../data/enums";
import type { UnitDef } from "../data/units";

/**
 * The id space gold mines occupy when a SCRIPT is looking at them.
 *
 * A mine is not a `SimUnit` for us — it lives in `SimWorld.mines`, its own table — but to JASS
 * it IS a unit, and that fiction is load-bearing rather than cosmetic: `blizzard.j`'s
 * `MeleeFindNearestMine` enumerates units, keeps the nearest `'ngol'`, and clumps the starting
 * workers 320 units off it. Break the fiction and every melee start places its workers at the
 * map origin.
 *
 * So mines are handed out as `MINE_ID_BASE + mine.id` and recognised on the way back in. The
 * base lives here, with the bridge that invents it, because five natives and the renderer's
 * enumeration all have to agree on it — it used to be a `private static` on the renderer, which
 * meant the convention was owned by the one participant that could not be the authority.
 */
export const MINE_ID_BASE = 1_000_000;

/**
 * The entries of the world table that only LOOK (docs/multiplayer.md item 7b): every `get…` and
 * `is…`, and these. A `GetLocalPlayer` block is re-run once per recipient with the world's
 * WRITERS refused, and looking changes nothing: refused along with them, `IsPlayerAlly` answered
 * "no" and a unit stood at 0,0 for every player but the first (Mini Dota's team panels).
 * `drainHeroEvents` and its family are not here: they empty the list they read.
 */
const WORLD_READERS = new Set([
  "waygateDestination", "waygateIsActive", "playerTechCount", "unitStat", "unitName", "heroProperName", "unitRace",
  "unitAbilityRef", "unitAbilityAt", "unitAbilityCooldownLeft", "unitAbilityRankData", "abilityRankData", "abilityField",
  "itemAbilityIds", "itemInfo", "itemText", "enumItems", "countBuffs", "xpHandicap", "playerHandicap", "terrainCliffLevel",
  "unitTransport", "unitInventorySize", "unitItemInSlot", "unitIgnoresAlarm", "unitSleepPerm", "unitCollisionSize",
  "unitsOwnedBy", "playerScore", "enumUnits", "unitTypePropWindow", "unitTypeDefault", "unitTypeField", "findPlacedUnit",
  "playerStructureCount", "playerUnitCount", "playerTypedUnitCount", "abilityText", "abilityIcon", "abilityArt",
  "abilitySound", "abilityFace", "unitOrderCount", "unitAnimationDuration",
]);

/** The names in a world table that WRITE. Anything not known to be a reader counts as a writer,
 *  which is the safe way round. */
export function worldWriterNames(table: object): string[] {
  return Object.keys(table).filter((k) => !/^(get|is)[A-Z]/.test(k) && !WORLD_READERS.has(k));
}

/** A mine as the unit a script sees (see MINE_ID_BASE). */
export const mineAsUnit = (m: SimMine): UnitSnapshot => ({ id: MINE_ID_BASE + m.id, typeId: "ngol", owner: neutralSlot(PlayerSlot.NeutralPassive), x: m.x, y: m.y, facing: 0 });

/**
 * The mine behind a script's unit handle, or undefined if that handle is a real unit.
 *
 * Takes the narrowest thing that can answer — a map of mines — rather than `SimWorld`, so the
 * renderer can hand it `simView` and not widen its grip on the world just to resolve a handle.
 * `ReadonlyMap` still lets `setResourceAmount` write `mine.gold`: the map cannot gain or lose
 * mines through here, which is the part that matters.
 */
export function mineForScript(world: { readonly mines: ReadonlyMap<number, SimMine> }, unitId: number): SimMine | undefined {
  if (unitId < MINE_ID_BASE) return undefined;
  return world.mines.get(unitId - MINE_ID_BASE);
}

// The half of the JASS `EngineHooks` table that is pure world (docs/multiplayer.md Phase E item 1).
//
// `MapViewerScene.textHooks()` builds all 149 entries inside the RENDERER. That is the last of the
// `simWorld` escape hatch: 66 of the 70 remaining `simWorld` uses in mapViewer.ts are JASS natives
// mutating the authoritative world from a file whose job is to draw. The interpreter runs on the
// AUTHORITY, once (docs/multiplayer.md "JASS"), so a headless host needs a hook table — and today
// one can only be built by something holding a WebGL context.
//
// Everything here needs `SimWorld` and NOTHING else: no renderer, no DOM, no registries, no
// `RtsController`. That is the whole selection rule, and it is why this file compiles standalone.
// The entries that did NOT come across are the ones whose bodies genuinely read something else,
// and each is a different reason rather than one:
//
//   * `getUnitX`/`getUnitY`/`getResourceAmount`/`createBlightedGoldMine` fall back to the gold-mine
//     table, which is map-placement state the renderer owns.
//   * `createUnit`/`removeUnit`/`killUnit`/`issueUnitOrder` route through `RtsController`, which
//     owns spawning and the order funnel.
//   * selection, camera, sound, weather, effects, text and the registries are presentation by
//     nature and belong to whoever is drawing.
//
// The player-resource pair (`setPlayerState`/`getPlayerState`) is NOT here either, and for a
// third reason again: their answer is the authority's rather than the raw world's. They live in
// `authorityHooks` at the bottom of this file.
//
// Composition is a spread: every `EngineHooks` member is optional, so the renderer merges this
// table with its own and the compiler still checks both halves against the same interface.
//
// `teamOf` is the one thing the world half cannot answer for itself. `SetUnitOwner` has to write
// a TEAM alongside the new owner — the sim decides allegiance and vision by team, not by slot —
// and the slot→team seating is the LOBBY's, which the world does not carry. It is injected rather
// than looked up so that both callers can supply the mapping they actually have: the renderer
// passes its `meleeTeams` lookup, a headless host passes `MeleeConfig.slots`. See item 1c-note in
// docs/multiplayer.md — that this mapping has no authority-side owner at all is a real finding,
// and a separate one.
export function simHooks(sim: SimWorld, teamOf: (player: number) => number): Partial<EngineHooks> {
  return {
    // --- the two DUAL-WRITERS, sim half only -------------------------------------------------
    //
    // `SetUnitOwner` and `SetUnitFlyHeight` each write two systems: the world, and the model
    // standing in it (a re-tint of the team-coloured parts; the render lift). Only the world half
    // is here. The renderer re-declares both AFTER spreading this table and calls back into these
    // entries, so the model half decorates the world half instead of replacing it — which is why
    // these are the only two keys that legitimately appear on both sides of the split.
    //
    // A headless host spreads this table and declares nothing over it: it gets the world write
    // and there is no model to re-tint, which is the correct behaviour rather than a gap.
    // The NEUTRAL slots are filed the way a unit CREATED for them is (RtsController.
    // createScriptUnit): Neutral Hostile is the creep side (-1/-1), and 13/14/15 the passive
    // one (-1/-2), with Neutral Victim/Extra remembering their own slot (SimUnit.neutralSlot).
    // Handed to 12 as a bare player number, a unit was a thirteenth player on a team of its
    // own, never a creep.
    setUnitOwner: (id, player) => {
      const creep = player === neutralSlot(PlayerSlot.NeutralHostile);
      const victim = player === neutralSlot(PlayerSlot.NeutralVictim); // a fighting slot — see createScriptUnit
      const passive = isNeutralSlot(player) && !creep && !victim;
      const owner = creep || passive || victim ? -1 : player;
      const team = creep || victim ? -1 : passive ? -2 : teamOf(player);
      const slot = victim || (passive && player !== neutralSlot(PlayerSlot.NeutralPassive)) ? player : -1;
      sim.setUnitOwner(id, owner, team, creep ? "creep" : victim ? "victim" : passive ? "passive" : "player", slot);
    },
    setUnitFlyHeight: (id, height, rate) => sim.setUnitFlyHeight(id, height, rate),
    // --- unit lifecycle (7.7) ----------------------------------------------------------------
    //
    // Both are one line into the sim, which is the finding: the list had `removeUnit` filed as
    // "entangled with model seeding", and it never was — `RtsController.removeUnit` was a bare
    // pass-through to `sim.removeUnit`. Only `createUnit` is genuinely entangled, because
    // spawning has to load a model.
    killUnit: (id) => sim.killUnit(id),
    // SetUnitUseFood — the unit's own `foodFree`, which `Authority.foodFor` and
    // `AiPlayer.foodOf` read (and the snapshot carries to a LAN client's food bar).
    setUnitUseFood: (id, useFood) => {
      const u = sim.units.get(id);
      if (u) u.foodFree = !useFood;
    },
    getUnitUsesFood: (id) => {
      const u = sim.units.get(id);
      return u ? !u.foodFree : undefined;
    },
    // The creep sleep natives — the same two fields tickCreep reads, written through the sim so
    // that taking sleep away and waking a sleeper keep its rules (SimWorld.setCanSleep/wakeUnit).
    setUnitCanSleep: (id, canSleep) => sim.setCanSleep(id, canSleep),
    getUnitCanSleep: (id) => sim.units.get(id)?.canSleep,
    getUnitSleeping: (id) => sim.units.get(id)?.asleep,
    wakeUnit: (id) => sim.wakeUnit(id),
    // A gold mine is a record in `mines`, not a sim unit, so RemoveUnit on its handle goes to
    // the mine table: the mine leaves the map (SimWorld.removeMine). It used to be a no-op on
    // the theory that the only caller was the Undead start's swap — but a MAP may clear a mine
    // for good, and Monolith does exactly that on every empty start before standing a random
    // neutral building there, which then went up inside a mine that never left. The Undead swap
    // still works: createBlightedGoldMine puts the very mine it removed back.
    removeUnit: (id) => {
      const mine = mineForScript(sim, id);
      if (mine) {
        sim.removeMine(mine.id);
        return;
      }
      if (!sim.removeUnit(id)) sim.removeBody(id); // …or the body of one already dead
    },
    // A gold mine is never "dead" to a script until RemoveUnit says so (removeMine above).
    unitLeftGame: (id) => !mineForScript(sim, id) && sim.unitLeftGame(id),
    // --- gold mines, which are units only to a script (see MINE_ID_BASE) --------------------
    //
    // Position reads fall back to the mine table because `MeleeGetProjectedLoc` measures the
    // hall/worker clump off `GetUnitLoc(nearestMine)`. `undefined` (not 0) when the unit is
    // gone — the native then reads the handle's last-known value instead of the map origin.
    // See SimWorld.getUnitX.
    getUnitOwner: (id) => {
      const u = sim.units.get(id);
      return u ? jassOwnerOf(u) : undefined;
    },
    getUnitX: (id) => mineForScript(sim, id)?.x ?? sim.getUnitX(id),
    getUnitY: (id) => mineForScript(sim, id)?.y ?? sim.getUnitY(id),
    getResourceAmount: (id) => mineForScript(sim, id)?.gold ?? 0,
    setResourceAmount: (id, amount) => {
      const mine = mineForScript(sim, id);
      if (mine) mine.gold = amount;
    },
    // The Undead start's mine swap: raise a real Haunted Gold Mine over the mine and hand back
    // the MINE's handle. The mine stays the gold — the building only stands over it
    // (SimWorld.hauntMine) — and everything Blizzard.j asks this return value (its gold, its
    // location) is a question about the mine. With no mine just removed here (a script calling
    // the native on its own), the nearest mine in the melee search radius is haunted, as before.
    createBlightedGoldMine: (player, x, y) => {
      // Blizzard.j's BlightGoldMineForPlayerBJ has just RemoveUnit-ed the mine at exactly this
      // point (it passes the old mine's own GetUnitX/GetUnitY): that mine comes back, under its
      // old handle, and is haunted where it stood.
      const restored = sim.restoreRemovedMine(x, y);
      if (restored) {
        sim.hauntMine(player, teamOf(player), restored.x, restored.y);
        return MINE_ID_BASE + restored.id;
      }
      let best: SimMine | undefined;
      let bestD = MELEE.MELEE_MINE_SEARCH_RADIUS ** 2;
      for (const m of sim.mines.values()) {
        const d = (m.x - x) ** 2 + (m.y - y) ** 2;
        if (d <= bestD) {
          bestD = d;
          best = m;
        }
      }
      if (!best) return -1;
      sim.hauntMine(player, teamOf(player), best.x, best.y);
      return MINE_ID_BASE + best.id;
    },
    isPointBlighted: (x, y) => sim.isBlighted(x, y),
    setBlight: (x, y, radius, add) => sim.setBlight(x, y, radius, add),
    // Unit state: SetUnitState/GetUnitState → sim HP/mana. state: 0=life 1=maxlife 2=mana 3=maxmana.
    setUnitState: (id, state, value) => {
      const u = sim.units.get(id);
      if (!u) return;
      if (state === 0) sim.setUnitLife(id, value); // …which kills under the death threshold (data/life.ts)
      else if (state === 1) u.maxHp = Math.max(1, value);
      else if (state === 2) u.mana = Math.max(0, Math.min(u.maxMana, value));
      else if (state === 3) u.maxMana = Math.max(0, value);
    },
    getUnitState: (id, state) => {
      const u = sim.units.get(id);
      if (!u) {
        const dead = sim.deadPools(id); // a dead unit still answers with the pools it died with
        return !dead ? 0 : state === 1 ? dead.maxHp : state === 2 ? dead.mana : state === 3 ? dead.maxMana : 0;
      }
      // (A unit lying down for its reincarnation is DEAD to a script: no life left, and not hidden —
      // tools/abilities-lab K 1875, C 691.)
      return state === 0 ? (u.reviveT > 0 ? 0 : u.hp) : state === 1 ? u.maxHp : state === 2 ? u.mana : state === 3 ? u.maxMana : 0;
    },
    // --- unit-mutation effects (7.7 cont.) — a trigger visibly moves/alters a unit ---
    setUnitPosition: (id, x, y, pathed) => sim.setUnitPosition(id, x, y, pathed),
    setUnitFacing: (id, rad, instant, duration) => sim.setUnitFacing(id, rad, instant, duration),
    pauseUnit: (id, flag) => sim.pauseUnit(id, flag),
    pauseUnitEx: (id, flag) => sim.pauseUnitEx(id, flag),
    isUnitPaused: (id) => sim.isUnitPaused(id),
    getUnitFlyHeight: (id) => sim.getUnitFlyHeight(id),
    getUnitTypeId: (id) => sim.units.get(id)?.typeId,
    setUnitMoveSpeed: (id, speed) => sim.setUnitMoveSpeed(id, speed),
    setUnitAcquireRange: (id, range) => sim.setUnitAcquireRange(id, range),
    getUnitAcquireRange: (id) => sim.getUnitAcquireRange(id),
    getUnitMoveSpeed: (id) => sim.getUnitMoveSpeed(id),
    setUnitTurnSpeed: (id, turn) => sim.setUnitTurnSpeed(id, turn),
    getUnitTurnSpeed: (id) => sim.getUnitTurnSpeed(id),
    getUnitFacing: (id) => sim.getUnitFacing(id),
    // --- way gates (7.22) ---
    waygateSetDestination: (id, x, y) => sim.setWaygateDestination(id, x, y),
    waygateActivate: (id, active) => sim.waygateActivate(id, active),
    waygateDestination: (id) => sim.waygateDestination(id),
    waygateIsActive: (id) => sim.waygateIsActive(id),
    // --- the day/night clock ---
    // MeleeStartingVisibility opens a melee game at 08:00 (bj_MELEE_STARTING_TOD). These two
    // WRITE `timeOfDay`/`dawnDusk`, which is why Phase B 7a deliberately kept them off the
    // read-only `SimView` — a `readonly` type caught that, and it stays true here.
    setTimeOfDay: (hour) => {
      sim.timeOfDay = hour;
    },
    getTimeOfDay: () => sim.timeOfDay,
    setDawnDusk: (enable) => {
      sim.dawnDusk = enable;
    },
    isDawnDuskEnabled: () => sim.dawnDusk,
    // …and how fast it runs, and whether it runs at all. Both belong beside the clock rather
    // than on the JASS runtime, which is where the scale used to sit unread (see world.ts).
    setTimeOfDayScale: (scale) => {
      sim.timeOfDayScale = scale;
    },
    getTimeOfDayScale: () => sim.timeOfDayScale,
    suspendTimeOfDay: (flag) => {
      sim.timeOfDaySuspended = flag;
    },
    // --- the tech tree (issue #57) ---
    playerTechCount: (player, tech) => sim.tech?.count(player, tech) ?? 0,
    setPlayerTechResearched: (player, tech, level) => sim.tech?.setResearchLevel(player, tech, level),
    setPlayerTechMaxAllowed: (player, tech, max) => sim.tech?.setMaxAllowed(player, tech, max),
    setPlayerAbilityAvailable: (player, abil, available) => sim.tech?.setAbilityAvailable(player, abil, available),
    // The Blz… stat accessors (pass 3). The stat name crosses as a string and is narrowed here;
    // `invulnerable` is read-only, so the setter refuses it rather than inventing a write.
    unitStat: (id, stat, slot) => sim.unitStat(id, stat as UnitStat, slot),
    // Pass 9's world half: the per-unit counters and clocks, and the TYPE's rank data.
    unitDisableAbility: (id, abil, disable, hideUI) => void sim.unitDisableAbility(id, abil, disable, hideUI),
    unitHideAbility: (id, abil, hide) => void sim.unitHideAbility(id, abil, hide),
    unitAbilityCooldownLeft: (id, abil) => sim.unitAbilityCooldownLeft(id, abil),
    endUnitAbilityCooldown: (id, abil) => sim.endUnitAbilityCooldown(id, abil),
    abilityRankData: (abil, rank) => sim.abilityRankData(abil, rank),
    // The ability INSTANCES (the 1.31 ability-field API): a unit's own entry or an item's
    // ability, read and rewritten through the same metadata routing a w3a edit takes.
    setUnitExploded: (id, exploded) => sim.setUnitExploded(id, exploded),
    // BlzSetUnit…Field — a WORLD write, so it lives in this table (whose names are the ones a
    // per-viewer re-run of a GetLocalPlayer block refuses), not beside its reader unitTypeField.
    setUnitField: (id, field, value, slot) => sim.setUnitField(id, field, value, slot ?? 0),
    unitName: (id) => sim.units.get(id)?.nameOverride,
    // …a FALLEN hero's too: a death trigger names the hero after its body has left `units`.
    heroProperName: (id) => (sim.units.get(id) ?? sim.fallen.get(id))?.properName || undefined,
    setUnitName: (id, name, proper) => {
      const u = sim.units.get(id);
      if (!u || !name) return; // "Setting to an empty string will crash the game" (jassbot) — we refuse it instead
      if (proper) { if (u.isHero) u.properName = name; } else u.nameOverride = name;
    },
    unitAbilityRef: (id, abil) => sim.unitAbilityRef(id, abil),
    unitAbilityAt: (id, index) => sim.units.get(id)?.abilities[index]?.id,
    itemAbilityIds: (item) => sim.itemAbilityIds(item),
    editItemAbility: (item, abil, add) => sim.editItemAbility(item, abil, add),
    abilityField: (ref, metaId, level) => sim.abilityInstanceField(ref, metaId, level),
    setAbilityField: (ref, metaId, level, value) => sim.setAbilityInstanceField(ref, metaId, level, value),
    startUnitAbilityCooldown: (id, abil, seconds) => sim.startAbilityCooldown(id, abil, seconds),
    unitAbilityRankData: (id, abil, rank) => sim.unitAbilityRankData(id, abil, rank),
    applyTimedLife: (id, seconds, buffId) => sim.applyTimedLife(id, seconds, buffId),
    setUnitStat: (id, stat, value, slot) =>
      stat === "invulnerable" ? false : sim.setUnitStat(id, stat as Exclude<UnitStat, "invulnerable">, value, slot),
    // --- abilities + heroes (7.17): a trigger grants a spell / levels a hero ---
    unitAddAbility: (id, abilityId) => sim.addAbility(id, abilityId),
    unitRemoveAbility: (id, abilityId) => sim.removeAbility(id, abilityId),
    unitMakeAbilityPermanent: (id, abilityId, permanent) => sim.makeAbilityPermanent(id, abilityId, permanent),
    getUnitAbilityLevel: (id, abilityId) => sim.abilityLevelOf(id, abilityId),
    setUnitAbilityLevel: (id, abilityId, level) => sim.setAbilityLevel(id, abilityId, level),
    selectHeroSkill: (id, abilityId) => sim.learnAbility(id, abilityId),
    // What those natives just caused, for the interpreter to raise before the native returns
    // (NativeCtx.flushHeroEvents). The frame's own drain then finds the list already empty.
    drainHeroEvents: () => sim.drainHeroEvents(),
    drainItemEvents: () => sim.drainItemEvents(), // NativeCtx.flushItemEvents, the same way
    drainSpellEvents: () => sim.drainSpellEvents(), // NativeCtx.flushSpellEvents
    drainDeathEvents: () => sim.drainDeathEvents(), // NativeCtx.flushDeathEvents
    drainUnitNews: () => sim.drainUnitNews(), // NativeCtx.flushUnitNews
    drainOrderEvents: () => sim.drainOrderEvents(), // NativeCtx.flushOrderEvents
    resetUnitCooldown: (id) => sim.resetCooldowns(id),
    // A DEAD hero keeps its level, its experience and its points: it is off the field
    // (SimWorld.fallen) until it is revived, and a map's death handler reads them then —
    // a scenario charges a fallen hero "level − 1" attributes and "level × difficulty" percent of
    // its gold, and read off a body that is gone those were −1 and 0.
    getUnitLevel: (id) => sim.units.get(id)?.level ?? sim.fallen.get(id)?.level ?? 0,
    setHeroLevel: (id, level, eyeCandy) => sim.setHeroLevel(id, level, eyeCandy),
    getHeroXp: (id) => sim.units.get(id)?.xp ?? sim.fallen.get(id)?.xp ?? 0,
    setHeroXp: (id, xp, eyeCandy) => sim.setHeroXp(id, xp, eyeCandy),
    addHeroXp: (id, xp, eyeCandy) => sim.addHeroXp(id, xp, eyeCandy),
    getHeroSkillPoints: (id) => sim.units.get(id)?.skillPoints ?? sim.fallen.get(id)?.skillPoints ?? 0,
    modifySkillPoints: (id, delta) => sim.modifySkillPoints(id, delta),
    getHeroAttribute: (id, attr, includeBonuses) => sim.heroAttribute(id, attr, includeBonuses),
    setHeroAttribute: (id, attr, value, permanent) => sim.setHeroAttribute(id, attr, value, permanent),
    suspendHeroXp: (id, flag) => sim.suspendHeroXp(id, flag),
    // `attackType` crosses the boundary as the enum's own string value (data/enums.ts), so the
    // native does the common.j-index → AttackType mapping and the sim is handed a column name.
    damageTarget: (sourceId, targetId, amount, opts) =>
      sim.damageTarget(sourceId, targetId, amount, { ...opts, attackType: opts.attackType as AttackType }),
    damagePoint: (sourceId, delay, radius, x, y, amount, opts) =>
      sim.damagePoint(sourceId, delay, radius, x, y, amount, { ...opts, attackType: opts.attackType as AttackType }),
    stripHeroLevel: (id, n) => sim.stripHeroLevel(id, n),
    xpHandicap: (player) => sim.xpHandicap(player),
    setXpHandicap: (player, rate) => sim.setXpHandicap(player, rate),
    playerHandicap: (player) => sim.playerHandicap(player),
    setPlayerHandicap: (player, handicap) => sim.setPlayerHandicap(player, handicap),
    pauseTimedLife: (id, flag) => sim.pauseTimedLife(id, flag),
    setUnitClassification: (id, t, on) => sim.setUnitClassification(id, t, on),
    removeBuffs: (id, q) => void sim.removeBuffs(id, q),
    countBuffs: (id, q) => sim.countBuffs(id, q),
    createCorpse: (typeId, x, y, owner, facingDeg) => sim.createCorpse(typeId, x, y, owner, facingDeg),
    terrainCliffLevel: (x, y) => sim.terrainCliffLevel(x, y),
    // --- predicates (docs/map-compatibility.md pass 4) ---
    isUnitInRange: (id, otherId, distance) => sim.unitInRange(id, otherId, distance),
    isUnitInRangeXY: (id, x, y, distance) => sim.unitInRangeXY(id, x, y, distance),
    isUnitIllusion: (id) => sim.units.get(id)?.isIllusion ?? false,
    unitTransport: (id) => sim.units.get(id)?.garrisonHost ?? 0,
    isHeroXpSuspended: (id) => sim.units.get(id)?.xpSuspended ?? false,
    unitRace: (id, typeId) => sim.units.get(id)?.race ?? sim.raceOfType(typeId), // …the dead by their type
    // `IsTerrainPathable` — and remember its polarity: TRUE means NOT pathable, which the
    // install states outright (natives/predicates.ts quotes `UI\TriggerStrings.txt`). So each
    // branch here asks the grid the POSITIVE question and the native's own `true` is the
    // negation of it.
    isTerrainPathable: (x, y, pathingType) => {
      const [cx, cy] = sim.grid.worldToCell(x, y);
      if (pathingType === 3) return !sim.grid.buildable(cx, cy); // PATHING_TYPE_BUILDABILITY
      if (pathingType === 2) return !sim.grid.walkable(cx, cy, "air"); // …FLYABILITY
      if (pathingType === 6) return !sim.grid.walkable(cx, cy, "water"); // …FLOATABILITY
      if (pathingType === 7) return !sim.grid.walkable(cx, cy, "amphibious"); // …AMPHIBIOUSPATHING
      return !sim.grid.walkable(cx, cy, "ground"); // …WALKABILITY
    },
    // --- per-unit flags (7.17) ---
    // `setUnitAnimation` is NOT here: an animation is a model's, not the world's.
    setUnitInvulnerable: (id, flag) => sim.setInvulnerable(id, flag),
    setUnitPathing: (id, flag) => sim.setPathing(id, flag),
    // `ShowUnit` / `IsUnitHidden` — a WORLD flag, not a model one: a hidden unit is off the field
    // for every seat (untargetable, no collision, no minimap dot), and the renderer only follows.
    hideUnit: (id, hidden) => sim.setHidden(id, hidden),
    // …and the devoured, the soul in a Soul Gem and whoever is inside something else with it
    // (tools/items-lab B 276, tools/abilities-lab `Adev`): off the field is hidden, to a script.
    isUnitHidden: (id) => {
      const u = sim.units.get(id);
      return !!u && isOffField(u) && u.reviveT <= 0;
    },
    // --- items (7.18): a trigger creates/gives/drops/uses an item ---
    // The sim already owns the item system (ground items, hero inventories, charges, powerups,
    // item abilities), so each of these is a one-line bridge into it. A trigger-created item is
    // spawned through the sim's normal ground-item queue, so the renderer models it
    // (drainItemSpawns) and a hero can walk over and pick it up.
    //
    // `itemTypeInfo` and `chooseRandomItem` stayed behind: both read the ItemRegistry (with the
    // custom .w3t overlay), which is a data table rather than world state.
    createItem: (typeId, x, y) => sim.createItem(typeId, x, y),
    removeItem: (id) => void sim.removeItemById(id),
    itemInfo: (id) => sim.itemSnapshot(id),
    setItemCharges: (id, charges) => void sim.setItemCharges(id, charges),
    setItemDroppable: (id, flag) => void sim.setItemDroppable(id, flag),
    setItemPawnable: (id, flag) => void sim.setItemPawnable(id, flag),
    setItemDropOnDeath: (id, flag) => void sim.setItemDropOnDeath(id, flag),
    setItemInvulnerable: (id, flag) => sim.setItemInvulnerable(id, flag),
    setItemLife: (id, life) => sim.setItemLife(id, life),
    // StoreUnit — what a chapter writes into the game cache for the next one (docs/campaigns.md).
    // Pure world: it only READS a unit. Its twin `restoreUnit` is not here, because putting one
    // back means creating it, and creating belongs to the authority.
    storeUnit: (id) => sim.storeUnitState(id),
    setItemPosition: (id, x, y) => void sim.setItemPosition(id, x, y),
    unitAddItem: (unitId, itemId, slot) => sim.unitAddItem(unitId, itemId, slot),
    unitRemoveItem: (unitId, itemId) => sim.unitRemoveItem(unitId, itemId),
    unitRemoveItemFromSlot: (unitId, slot) => sim.unitRemoveItemFromSlot(unitId, slot),
    unitDropItemPoint: (unitId, itemId, x, y) => sim.unitDropItemPoint(unitId, itemId, x, y),
    unitDropItemSlot: (unitId, itemId, slot) => sim.unitDropItemSlot(unitId, itemId, slot),
    unitDropItemTarget: (unitId, itemId, targetId) => sim.unitDropItemTarget(unitId, itemId, targetId),
    unitUseItem: (unitId, itemId, targetId, x, y, aim) => sim.unitUseItem(unitId, itemId, targetId, x, y, aim),
    unitInventorySize: (unitId) => sim.inventorySizeOf(unitId),
    unitItemInSlot: (unitId, slot) => sim.itemInSlot(unitId, slot),
    enumItems: () =>
      sim.groundItems().map((it) => ({ id: it.id, typeId: it.itemId, charges: it.charges, x: it.x, y: it.y, holder: 0, slot: -1, owner: neutralSlot(PlayerSlot.NeutralPassive), life: it.hp })),
    // Neutral-building stock (issue #57): Blizzard.j stocks the Marketplace itself, off its own
    // 30s timer — these just hand its natives the shelves. See src/jass/natives/stock.ts.
    addToStock: (shopId, wareId, kind, count, max) => void sim.addToStock(shopId, wareId, kind, count, max),
    removeFromStock: (shopId, wareId) => void sim.removeFromStock(shopId, wareId),
    setTypeSlots: (shopId, kind, slots) => void sim.setTypeSlots(shopId, kind, slots),
    setAllTypeSlots: (kind, slots) => void sim.setAllTypeSlots(kind, slots),
    // …and the four that name no shop: every building that sells that kind of ware.
    addToAllStock: (wareId, kind, count, max) => sim.addToAllStock(wareId, kind, count, max),
    removeFromAllStock: (wareId) => sim.removeFromAllStock(wareId),

    // --- issue #313: the world half of the natives that had no implementation ---------------
    shareUnitVision: (id, player, share) => sim.shareUnitVision(id, player, share),
    suspendDecay: (id, suspend) => sim.suspendDecay(id, suspend),
    setConstructionProgress: (id, percent) => sim.setConstructionProgress(id, percent),
    setUpgradeProgress: (id, percent) => sim.setUpgradeProgress(id, percent),
    setUnitIgnoreAlarm: (id, flag) => sim.setIgnoreAlarm(id, flag),
    unitIgnoresAlarm: (id) => sim.units.get(id)?.ignoreAlarm ?? false,
    setUnitSleepPerm: (id, add) => sim.setSleepAlways(id, add),
    unitSleepPerm: (id) => sim.units.get(id)?.sleepAlways ?? false,
    setUnitRescuable: (id, player, flag) => sim.setUnitRescuable(id, player, flag),
    setUnitRescueRange: (id, range) => sim.setRescueRange(id, range),
    setUnitPropWindow: (id, radians) => sim.setPropWindow(id, radians),
    lockGuardPosition: (id, flag) => sim.setCreepGuard(id, flag),
    // A script's own window, else undefined — the native then answers the TYPE's (rosterHooks).
    getUnitPropWindow: (id) => sim.units.get(id)?.propWindow,
    // The pathing radius: what the unit takes up on the ground, not its click volume.
    unitCollisionSize: (id) => sim.units.get(id)?.radius,
    // Locust is the one thing that makes a live unit unselectable (SimUnit.locust).
    isUnitSelectable: (id) => {
      const u = sim.units.get(id);
      return !!u && !u.locust && !u.hidden;
    },
    cancelTimedLife: (id) => sim.cancelTimedLife(id),
    interruptAttack: (id) => sim.interruptAttack(id),
    setUnitAltIcon: (id, flag) => {
      const u = sim.units.get(id);
      if (u) u.altIcon = flag || undefined;
    },
    unitsOwnedBy: (player) => sim.unitsOwnedBy(player),
    setAltMinimapIcon: (path) => void (sim.altMinimapIcon = path),
    // PLAYER_STATE_RESOURCE_GOLD (1) / _LUMBER (2) are the two resources a tax can name.
    setPlayerTaxRate: (source, other, resource, rate) => {
      if (resource === 1 || resource === 2) sim.setTaxRate(source, other, resource === 1 ? "gold" : "lumber", rate);
    },
    // GetPlayerScore — the columns the score screen itself counts (sim/matchStats.ts), by
    // common.j's PLAYER_SCORE_* index. A column we keep no figure for answers undefined (→ 0).
    playerScore: (player, which) => {
      if (!sim.stats.has(player)) return 0;
      const t = sim.stats.of(player);
      switch (which) {
        case 0: return t.unitsProduced; // UNITS_TRAINED
        case 1: return t.unitsKilled;
        case 2: return t.buildingsProduced; // STRUCT_BUILT
        case 3: return t.buildingsRazed;
        case 6: return t.largestArmy; // FOOD_MAXUSED
        case 7: return t.heroesKilled;
        case 8: return t.itemsObtained;
        case 9: return t.mercenariesHired;
        case 10: return t.goldMined; // GOLD_MINED_TOTAL
        case 12: return t.upkeepLost; // GOLD_LOST_UPKEEP
        case 16: return t.lumberHarvested; // LUMBER_TOTAL
        default: return undefined;
      }
    },
    // SetTerrainPathable. common.j's pathingtype indices: 1 WALKABILITY, 2 FLYABILITY,
    // 3 BUILDABILITY, 6 FLOATABILITY, 7 AMPHIBIOUSPATHING (walk and float), 0 ANY (all of them).
    // PEONHARVESTPATHING (4) and BLIGHTPATHING (5) have no bit of their own in the grid — blight
    // is its own table (sim/blight.ts) — and are left alone rather than guessed onto another.
    setTerrainPathable: (x, y, pathingType, pathable) => {
      const flags: Partial<Record<number, PathingFlag[]>> = {
        0: [PathingFlag.Unwalkable, PathingFlag.Unflyable, PathingFlag.Unbuildable, PathingFlag.NoWater],
        1: [PathingFlag.Unwalkable],
        2: [PathingFlag.Unflyable],
        3: [PathingFlag.Unbuildable],
        6: [PathingFlag.NoWater],
        7: [PathingFlag.Unwalkable, PathingFlag.NoWater],
      };
      const [cx, cy] = sim.grid.worldToCell(x, y);
      for (const f of flags[pathingType] ?? []) sim.grid.setTerrainFlag(cx, cy, f, !pathable);
    },
  };
}

// The natives whose answer is the AUTHORITY'S, not the raw world's.
//
// The distinction is not pedantry, and `getPlayerState` is the case that shows why. Food is
// not stored anywhere: `Authority.foodFor` derives it by walking the units and reading each
// one's registry row, and it was the bug Phase B 6a found — the old body iterated the
// renderer's `Entry` records, so a headless host would have handed every player infinite
// supply. Gold and lumber come back through `stashFor`, the FROZEN copy, because a reader has
// no business holding the live object. Only the write takes the live stash, and only through
// the one named method that is allowed to.
//
// This is also where JASS's `PLAYER_STATE` numbering stops. `Authority.setPlayerResource`
// takes "gold" | "lumber"; the 1/2/4/5 encoding is the interpreter's business and it ends
// here, at the seam, rather than leaking into the authority.
export function authorityHooks(authority: {
  stashFor(owner: number): Readonly<{ gold: number; lumber: number }>;
  foodFor(owner: number): { used: number; made: number };
  setPlayerResource(player: number, resource: "gold" | "lumber", value: number): void;
  setFoodCap(player: number, value: number): void;
  setFoodUsed(player: number, value: number): void;
  setFoodCapCeiling(player: number, value: number): void;
  foodCapCeilingOf(player: number): number;
  heroTokensFor(player: number): number;
  setHeroTokens(player: number, value: number): void;
  setGivesBounty(player: number, on: boolean): void;
  givesBounty(player: number): boolean;
  setNoCreepSleep(player: number, on: boolean): void;
  creepSleepDisabled(player: number): boolean;
  setPlayerObserver(player: number, on: boolean): void;
  upkeepRate(player: number, res: "gold" | "lumber"): number;
  setUpkeepRate(player: number, res: "gold" | "lumber", percent: number): void;
  gatheredOf(player: number): Readonly<{ gold: number; lumber: number }>;
  setGathered(player: number, res: "gold" | "lumber", value: number): void;
  currentOrderId(unitId: number): number;
  createScriptUnit(player: number, typeId: string, x: number, y: number, facingDeg: number): number;
  restoreScriptUnit(stored: StoredUnitState, player: number, x: number, y: number, facingDeg: number): number;
  issueUnitOrder(
    unitId: number,
    orderId: number,
    order: string,
    kind: "immediate" | "point" | "target",
    x: number,
    y: number,
    targetId: number,
  ): boolean;
  issueItemOrder(unitId: number, orderId: number, order: string, itemId: number): boolean;
  issueTreeOrder(unitId: number, orderId: number, order: string, x: number, y: number): boolean;
  issueNeutralOrder(player: number, shopId: number, orderId: number, kind: "immediate" | "point" | "target"): boolean;
  /** `entangleinstant` — see the interception in `issueUnitOrder` below. `mineHandle` is a
   *  script-side unit handle (so it goes through MINE_ID_BASE), 0 for the no-target form. */
  entangleInstant(unitId: number, mineHandle: number): boolean;
  /** A target order whose target is a GOLD MINE (`mineHandle`, through MINE_ID_BASE) — see the
   *  interception in `issueUnitOrder` below. */
  issueMineOrder(unitId: number, orderId: number, order: string, mineHandle: number): boolean;
}): Partial<EngineHooks> {
  return {
    // Orders (7.14): trigger issue → the sim; current order ← the sim.
    //
    // `issueUnitOrder` is on `Authority` rather than in `simHooks` because it is not a plain sim
    // write: it first asks `castOrder` whether the order string names one of the unit's own
    // ABILITIES, and only falls through to move/attack/patrol/hold if not. That question is the
    // authority's, and its answer lives next to `execute` for the same reason.
    //
    // It is deliberately NOT gated on ownership and is NOT a hole in the command funnel — see
    // the method's own comment. A trigger order is an effect of the authoritative sim, not an
    // input to it.
    //
    // `entangleinstant` is intercepted before it gets there, and this is the one place that
    // CAN intercept it: its target is a gold mine, so the order only means anything on the
    // side of the seam where a mine is a unit. It is `Aent` with no cast time and a named
    // mine — a second order string on the same row (UI\TriggerData.txt) with no AbilityFunc
    // `Order` entry of its own, which is why the ordinary ability-order match cannot find it
    // — and it is how a night elf melee game opens with its mine already wrapped
    // (Blizzard.j, MeleeStartingUnitsNightElf). The `auto…` twin takes no target at all.
    //
    // A target order aimed at a GOLD MINE goes the same way, for the same reason: the target is
    // a unit only on this side of the seam (`harvest` on the mine — Human04's opening).
    issueUnitOrder: (id, orderId, order, kind, x, y, targetId) =>
      order === "entangleinstant" || order === "autoentangleinstant"
        ? authority.entangleInstant(id, targetId)
        : kind === "target" && targetId >= MINE_ID_BASE
          ? authority.issueMineOrder(id, orderId, order, targetId)
          : authority.issueUnitOrder(id, orderId, order, kind, x, y, targetId),
    issueItemOrder: (id, orderId, order, itemId) => authority.issueItemOrder(id, orderId, order, itemId),
    issueTreeOrder: (id, orderId, order, x, y) => authority.issueTreeOrder(id, orderId, order, x, y),
    issueNeutralOrder: (player, shopId, orderId, kind) => authority.issueNeutralOrder(player, shopId, orderId, kind),
    getUnitCurrentOrder: (id) => authority.currentOrderId(id),
    // CreateUnit — the sim unit exists the instant this returns, because the native is
    // SYNCHRONOUS and the next JASS statement may order or configure it. Its BODY is queued for
    // whoever is drawing (`drainScriptSpawns`); a headless host simply never drains, which is the
    // correct behaviour rather than a gap. See `RtsController.createScriptUnit` for why the
    // dual-writer trick from item 1c could not be used here.
    createUnit: (player, typeId, x, y, facing) => authority.createScriptUnit(player, typeId, x, y, facing),
    // RestoreUnit — the same create, with a previous chapter's unit put back on top of it
    // (docs/campaigns.md). It shares CreateUnit's two properties for the same reasons: the
    // sim unit exists the instant it returns, and its body is queued for whoever is drawing.
    restoreUnit: (stored, player, x, y, facing) => authority.restoreScriptUnit(stored, player, x, y, facing),
    // SetPlayerState → the live stash, via the authority's named setter. This is what grants a
    // custom map its starting gold/lumber (its init triggers set it).
    // state: 1=gold 2=lumber 3=hero tokens 4=food cap 5=food used 6=food cap ceiling 7=gives bounty (common.j).
    //
    // HERO_TOKENS (3) is the "first hero is free" allowance, and it is a real resource the
    // SCRIPT hands out — `MeleeStartingUnits*` is the only thing in Blizzard.j that ever grants
    // one, which is exactly why a custom map's heroes cost full price. Dropping this write was
    // half of why they did not: see Authority.heroTokens.
    //
    // FOOD_CAP (4) and FOOD_CAP_CEILING (6) are writes too (issue #127). Our cap is DERIVED from
    // the units — see Authority.foodFor — so the write used to be dropped on the floor, and
    // WTii's Unit Tester, which has no food-producing building and simply states the cap it
    // wants, opened at 0/0 with nothing trainable. FOOD_USED (5) is the same accumulator
    // (Authority.setFoodUsed): the write lands, and the units move it from there. It was once
    // dropped here as "read-only", which left Test of Balance — whose wave difficulty IS the
    // players' food used, written by its triggers — spawning empty waves.
    setPlayerState: (p, state, value) => {
      if (state === 1) authority.setPlayerResource(p, "gold", value);
      else if (state === 2) authority.setPlayerResource(p, "lumber", value);
      else if (state === 3) authority.setHeroTokens(p, value);
      else if (state === 4) authority.setFoodCap(p, value);
      else if (state === 5) authority.setFoodUsed(p, value);
      else if (state === 6) authority.setFoodCapCeiling(p, value);
      // GIVES_BOUNTY (7): whether this player's units pay their bounty when killed — a flag, set
      // through `SetPlayerFlagBJ` (WarChasers turns it on for its dungeon, Player(11)).
      else if (state === 7) authority.setGivesBounty(p, value !== 0);
      // NO_CREEP_SLEEP (25): EnableCreepSleepBJ's whole body, on Player(PLAYER_NEUTRAL_AGGRESSIVE).
      // It used to fall through here, so "Disable creep sleep" left every camp dozing at night.
      else if (state === 25) authority.setNoCreepSleep(p, value !== 0);
      // OBSERVER (11): the script's record keeps the flag (natives/config.ts) and hands the write on
      // here for its EYES — a script-made observer sees the whole map (RtsController.setScriptObserver).
      else if (state === 11) authority.setPlayerObserver(p, value !== 0);
      // GOLD/LUMBER_UPKEEP_RATE (13/14): the percent upkeep keeps back; a write holds (SimWorld.upkeepRate).
      else if (state === 13) authority.setUpkeepRate(p, "gold", value);
      else if (state === 14) authority.setUpkeepRate(p, "lumber", value);
      // GOLD/LUMBER_GATHERED (15/16): the running totals, which AdjustPlayerStateBJ read-modify-writes.
      else if (state === 15) authority.setGathered(p, "gold", value);
      else if (state === 16) authority.setGathered(p, "lumber", value);
    },
    getPlayerState: (p, state) => {
      if (state === 1) return Math.floor(authority.stashFor(p).gold);
      if (state === 2) return Math.floor(authority.stashFor(p).lumber);
      if (state === 3) return authority.heroTokensFor(p); // HERO_TOKENS — the free-hero allowance
      if (state === 4) return authority.foodFor(p).made; // FOOD_CAP
      if (state === 5) return authority.foodFor(p).used; // FOOD_USED
      if (state === 6) return authority.foodCapCeilingOf(p); // FOOD_CAP_CEILING
      if (state === 7) return authority.givesBounty(p) ? 1 : 0; // GIVES_BOUNTY
      if (state === 25) return authority.creepSleepDisabled(p) ? 1 : 0; // NO_CREEP_SLEEP
      if (state === 13) return authority.upkeepRate(p, "gold"); // GOLD_UPKEEP_RATE
      if (state === 14) return authority.upkeepRate(p, "lumber"); // LUMBER_UPKEEP_RATE
      if (state === 15) return Math.floor(authority.gatheredOf(p).gold); // GOLD_GATHERED
      if (state === 16) return Math.floor(authority.gatheredOf(p).lumber); // LUMBER_GATHERED
      return 0;
    },
  };
}

/**
 * Every LIVING unit the script can see, PLUS the gold mines — which are units only to it.
 *
 * The region pump and every `GroupEnumUnits*` scan read the live sim through here, so it is
 * exported rather than private: the renderer still drives `pumpRegions` each tick and must
 * enumerate the world exactly as the natives do. Two copies of this loop would be two answers
 * to "what units exist", which is the sort of thing that diverges quietly.
 *
 * A dead unit is already out of `SimWorld.units` (it became a corpse), so it is not here: a body
 * is in no region. The group scans add the bodies themselves (`corpseSnapshots`).
 */
export function unitSnapshots(sim: {
  readonly units: ReadonlyMap<number, SimUnit>;
  readonly mines: ReadonlyMap<number, SimMine>;
}): UnitSnapshot[] {
  const snap: UnitSnapshot[] = [];
  for (const u of sim.units.values()) {
    // A DESTRUCTIBLE's sim body (a crate, a gate — RtsController.addDestructible, marked by its
    // `targetKey`) is a destructable to the script, never a unit: a
    // `GetUnitsOfPlayerAll(Player(PLAYER_NEUTRAL_PASSIVE))` meant to find a map's shops would
    // otherwise list every crate and barrel with them.
    if (u.targetKey) continue;
    snap.push({ id: u.id, typeId: u.typeId, owner: jassOwnerOf(u), x: u.x, y: u.y, facing: u.bodyFacing, locust: u.locust, hidden: isOffField(u) });
  }
  for (const m of sim.mines.values()) {
    snap.push(mineAsUnit(m));
  }
  return snap;
}

/**
 * The dead whose bodies still lie there, as the `GroupEnumUnits*` scans see them: "both list
 * corpses" (Hive "Game & Editor — Facts Megathread" fact 31, in the 108-fact numbering of
 * 2026-12-19, measured on Reforged 3.0.1) — which is why so much GUI code filters on
 * `IsUnitAliveBJ`. A body loaded in a Meat Wagon is off the field, so it is `hidden` like any
 * other passenger. A fallen HERO leaves no corpse (SimWorld.spawnCorpse) and is not listed.
 */
export function corpseSnapshots(sim: Pick<SimWorld, "deadUnits">): UnitSnapshot[] {
  const snap: UnitSnapshot[] = [];
  for (const { corpse: c, x, y, held } of sim.deadUnits()) {
    const owner = c.scriptOwner ?? jassOwnerOf({ owner: c.owner, neutralPassive: false });
    snap.push({ id: bodyUnitId(c), typeId: c.unitId, owner, x, y, facing: c.facing, locust: c.locust, hidden: held });
  }
  return snap;
}

/** The units the region pump has not met yet (`known` says no), as the script sees them — what
 *  `Interpreter.enterNewUnits` takes at the top of the pump. Built lazily, so a tick with no
 *  newborns builds nothing but the walk. */
export function* newUnitSnapshots(sim: { readonly units: ReadonlyMap<number, SimUnit> }, known: (id: number) => boolean): Generator<UnitSnapshot> {
  for (const u of sim.units.values()) {
    if (u.targetKey || known(u.id)) continue;
    yield { id: u.id, typeId: u.typeId, owner: jassOwnerOf(u), x: u.x, y: u.y, facing: u.bodyFacing, locust: u.locust, hidden: isOffField(u) };
  }
}

/** One sim unit as the script sees it — the single-unit twin of `unitSnapshots`, for the
 *  pumps that name a unit by id rather than sweeping the world (selection events). Null when
 *  the unit has left the world between the event and the drain. */
export function unitSnapshot(sim: { readonly units: ReadonlyMap<number, SimUnit> }, id: number): UnitSnapshot | null {
  const u = sim.units.get(id);
  return u ? { id: u.id, typeId: u.typeId, owner: jassOwnerOf(u), x: u.x, y: u.y, facing: u.bodyFacing } : null;
}

/** How far a pre-placed unit may sit from the coordinates its own script row names. They should
 *  agree exactly (same placement, two encodings) — a terrain tile of slack absorbs the sim's
 *  spawn re-settle without ever reaching the next unit over. */
const PLACED_MATCH_RADIUS = 128;

/** The unit-type fields these natives classify by. Structural, so `UnitRegistry` satisfies it and
 *  this file keeps a narrow import closure. */
/**
 * The unit TYPE row these hooks read.
 *
 * It was a structural list of the six fields the classification natives happened to want, which
 * documented them nicely while there were six. The 1.31 field accessors read forty
 * (`unitTypeField` below), so the list stopped being documentation and became a second copy of
 * `UnitDef` that could fall behind it. It is the registry's own row and now says so.
 */
type TypeDef = UnitDef;

/**
 * One column of a unit TYPE's row, by the compatibility layer's key (src/compat/blzFields.ts).
 *
 * Every case is a plain read of the registry row the rest of the engine already uses, so a
 * map's own `war3map.w3u` edit is in the answer by construction — the overlay is applied at
 * load and this reads the result, not the stock table.
 *
 * `primaryAttribute` is the one that converts rather than reads: the map compares the answer
 * against literal 1/2/3, and Balanced Hero Survival's own trait trigger pairs each value with
 * the attribute it then modifies (1 → STR, 2 → INT, 3 → AGI). See `UNIT_INTEGER_FIELDS` for
 * why that is not the World Editor's own `[attributeType]` order.
 */
function unitTypeField(def: TypeDef, field: string): number | boolean | string | undefined {
  switch (field) {
    case "primaryAttribute":
      return def.primaryAttr === PrimaryAttribute.Strength ? 1
        : def.primaryAttr === PrimaryAttribute.Intelligence ? 2
        : def.primaryAttr === PrimaryAttribute.Agility ? 3
        : 0;
    case "level": return def.level;
    // The three whose VALUE is an integer a map stores and compares (data/unitFieldCodes.ts says
    // where each encoding is written down). These used to hand back the damage-class STRING for
    // both type fields — which the native turned into 0 — and the LENGTH of the target list.
    case "defenseType": return defenseTypeCode(def.armorType);
    case "armorType": return armorSoundCode(def.armorSound);
    case "targetedAs": return targetedAsCode(def.targType);
    // UnitData `deathType`: 0 none, 1 raise, 2 decay, 3 both (UI\UnitEditorData.txt [deathType]).
    case "raisable": return ((def.deathType ?? 3) & 1) !== 0;
    case "decayable": return ((def.deathType ?? 3) & 2) !== 0;
    case "hideOnMinimap": return def.hideOnMinimap ?? false;
    case "minimumAttackRange": return def.minRange ?? 0;
    case "pointValue": return def.points; // UnitBalance `points`, as GetUnitPointValue reads it
    case "goldBountyBase": return def.bountyPlus;
    case "goldBountyDice": return def.bountyDice;
    case "goldBountySides": return def.bountySides;
    case "lumberBountyBase": return def.lumberBountyPlus;
    case "lumberBountyDice": return def.lumberBountyDice;
    case "lumberBountySides": return def.lumberBountySides;
    case "foodUsed": return def.foodUsed;
    case "foodProduced": return def.foodMade;
    case "goldCost": return def.goldCost;
    case "lumberCost": return def.lumberCost;
    case "buildTime": return def.buildTime;
    case "hitPointsMaximum": return def.hitPoints;
    case "manaMaximum": return def.mana;
    case "manaInitial": return def.manaStart;
    case "manaRegeneration": return def.manaRegen;
    case "hitPointsRegeneration": return def.hpRegen;
    case "defense": return def.armor;
    case "sightRadiusDay": return def.sightDay;
    case "sightRadiusNight": return def.sightNight;
    case "strengthPerLevel": return def.strPerLevel;
    case "agilityPerLevel": return def.agiPerLevel;
    case "intelligencePerLevel": return def.intPerLevel;
    case "startingStrength": return def.strength;
    case "startingAgility": return def.agility;
    case "startingIntelligence": return def.intelligence;
    case "scalingValue": return def.modelScale;
    case "selectionScale": return def.selScale;
    case "animationRunSpeed": return def.animRunSpeed;
    case "animationWalkSpeed": return def.animWalkSpeed;
    case "acquisitionRange": return def.acquireRange;
    case "turnRate": return def.turnRate;
    case "deathTime": return def.deathTime;
    case "castPoint": return def.castPoint;
    case "castBackswing": return def.castBackswing;
    case "attackRange": return def.attackRange;
    case "attackCooldown": return def.attackCooldown;
    case "attackDamageBase": return def.attackDamage;
    case "attackDice": return def.attackDice;
    case "attackSides": return def.attackSides;
    case "collisionSize": return def.collision;
    case "speed": return def.speed;
    case "isBuilding": return def.isBuilding;
    case "canSleep": return def.canSleep;
    case "isHero": return def.isHero;
    default: return undefined;
  }
}

// The natives that ENUMERATE and CLASSIFY units (docs/multiplayer.md Phase E item 1g).
//
// These sat in the renderer and were filed under "presentation, by nature" along with camera and
// sound. They are nothing of the kind: every one reads `sim.units`, `sim.mines` and the unit
// REGISTRY, and not a single renderer field. The registries are data tables — the misfiling came
// from the word "registry" sitting in a list next to "text" and "selection", which is the same
// classify-by-name mistake Phase B paid for four times.
//
// They are their own factory rather than part of `simHooks` because they need the registry, and
// `simHooks`'s whole selection rule is "SimWorld and nothing else". Keeping that rule literal is
// worth more than one fewer function.
export function rosterHooks(
  sim: SimWorld,
  registry: { get(typeId: string): TypeDef | undefined },
  teamOf: (player: number) => number,
): Partial<EngineHooks> {
  /** A unit that is GONE from the sim is a corpse: classify it from its TYPE instead. */
  // UNIT_TYPE_GROUND and UNIT_TYPE_FLYING are "both false for amphibious units and buildings; hover
  // units read as ground" (Hive "Game & Editor — Facts Megathread" fact 32, in the 108-fact
  // numbering of 2026-12-19, measured on Reforged 3.0.1): the pair is not each other's opposite.
  const walksGround = (def: UnitDef): boolean => !def.isBuilding && def.moveType !== MoveType.Fly && def.moveType !== MoveType.Amphibious;
  const deadTypeIs = (t: number, typeId?: string): boolean => {
    if (t === 1) return true; // UNIT_TYPE_DEAD
    const def = typeId ? registry.get(typeId) : undefined;
    if (!def) return false;
    switch (t) {
      case 0: return def.isHero; // UNIT_TYPE_HERO
      case 2: return def.isBuilding; // UNIT_TYPE_STRUCTURE
      case 3: return def.moveType === MoveType.Fly; // UNIT_TYPE_FLYING
      case 4: return walksGround(def); // UNIT_TYPE_GROUND
      case 14: return def.race === "undead"; // UNIT_TYPE_UNDEAD
      case 15: return def.classification.includes("mechanical"); // UNIT_TYPE_MECHANICAL
      case 16: return def.classification.includes("peon"); // UNIT_TYPE_PEON
      // The rest of the UnitBalance `type` words. A victory trigger asks them of the DYING unit —
      // `IsUnitType(GetDyingUnit(), UNIT_TYPE_TOWNHALL)` — which a destroyed building has already
      // left the sim for by then; W3Champions' Eternal Strife never ended a match over it.
      case 9: return def.classification.includes("giant"); // UNIT_TYPE_GIANT
      case 17: return def.classification.includes("sapper"); // UNIT_TYPE_SAPPER
      case 18: return def.classification.includes("townhall"); // UNIT_TYPE_TOWNHALL
      case 19: return def.classification.includes("ancient"); // UNIT_TYPE_ANCIENT
      case 20: return def.classification.includes("tauren"); // UNIT_TYPE_TAUREN
      default: return false;
    }
  };

  /** Does this unit type answer to `typeName` (UnitUI.slk's `name`: "townhall", "footman")?
   *  With `includeUpgrades`, an upgraded building answers to its BASE type's name too — a Keep
   *  and a Castle are both "townhall", which is how MeleeGetAllyKeyStructureCount finds a
   *  player's main hall whatever tier it is at. */
  const isTyped = (typeId: string, typeName: string, includeUpgrades: boolean): boolean => {
    const def = registry.get(typeId);
    if (!def) return false;
    // Whatever the case: Empire of the Tides asks for "Morada de las Mareas" and its table says "mareas".
    const wanted = typeName.toLowerCase();
    const named = (id: string): boolean => registry.get(id)?.typeName.toLowerCase() === wanted;
    if (named(typeId)) return true;
    if (!includeUpgrades) return false;
    // The four halls the game has, and any chain a mod's own tables make (mods/races.ts).
    return (MAIN_HALL_CHAINS[wanted]?.includes(typeId) ?? false) || (sim.tech?.standsFor(typeId) ?? []).some(named);
  };

  const countUnits = (player: number, includeIncomplete: boolean, match: (u: SimUnit) => boolean): number => {
    let n = 0;
    for (const u of sim.units.values()) {
      if (u.owner !== player || u.hp <= 0) continue;
      if (!includeIncomplete && u.building && u.building.constructionLeft > 0) continue;
      if (match(u)) n++;
    }
    return n;
  };

  return {
    // Unit groups (7.16): every GroupEnumUnits* scan reads the live sim through here.
    // The living first, then the bodies.
    enumUnits: () => [...unitSnapshots(sim), ...corpseSnapshots(sim)],
    // GetUnitRallyPoint / GetUnitRallyUnit. A building born with no flag (`RallyKind` "none")
    // answers its own position — see the natives for why that, and not null, is the reading.
    // A rallied MINE is a unit to a script (MINE_ID_BASE); a rallied unit that has since died
    // leaves the stored point, as the sim's own rally does.
    getUnitRally: (id) => {
      const u = sim.units.get(id);
      if (!u) return undefined;
      const b = sim.rallyOf(id);
      if (!b || b.rallyKind === "none") return { x: u.x, y: u.y };
      if (b.rallyKind === "unit") {
        const t = unitSnapshot(sim, b.rallyTargetId);
        if (t) return { x: t.x, y: t.y, unit: t };
      } else if (b.rallyKind === "mine") {
        const m = sim.mines.get(b.rallyTargetId);
        if (m) return { x: m.x, y: m.y, unit: mineAsUnit(m) };
      }
      return { x: b.rallyX, y: b.rallyY };
    },
    // One column of a unit's TYPE row, for the 1.31 field accessors (natives/blzFields.ts).
    // Here because that is where the registry is: the key is the compatibility layer's own
    // (src/compat/blzFields.ts), and a key with no row here answers undefined, which the
    // native reports as the typed default rather than as a wrong number.
    // GetUnitDefault… — the TYPE's row, by type id (a dying unit is already out of `sim.units`).
    // Turn speed is UnitData `turnRate`, the same 0..1 scale SetUnitTurnSpeed writes; fly
    // height is UnitData `moveHeight`.
    // GetUnitDefaultPropWindow — UnitData `propWin`, in the file's own DEGREES.
    unitTypePropWindow: (typeId) => registry.get(typeId)?.propWin,
    unitTypeDefault: (typeId, field) => {
      const def = registry.get(typeId);
      if (!def) return undefined;
      switch (field) {
        case "moveSpeed": return def.speed;
        case "turnRate": return def.turnRate;
        case "flyHeight": return def.moveHeight;
        case "acquireRange": return def.acquireRange;
        case "pointValue": return def.points;
        case "foodUsed": return def.foodUsed; // UnitBalance `fused`
        case "foodMade": return def.foodMade; // UnitBalance `fmade`
        case "goldCost": return def.goldCost; // UnitBalance `goldcost`
        case "lumberCost": return def.lumberCost; // UnitBalance `lumbercost`
        case "buildTime": return def.buildTime; // UnitBalance `bldtm`
      }
    },
    // THIS unit's value where it has one of its own (a script's BlzSetUnit…Field, or the per-unit
    // state the engine already keeps — its damage class, its level), else its type's row.
    unitTypeField: (id, field, slot) => {
      const live = sim.unitField(id, field, slot ?? 0);
      if (live !== undefined) return live;
      const u = sim.units.get(id);
      const def = u ? registry.get(u.typeId) : undefined;
      return def ? unitTypeField(def, field) : undefined;
    },
    /** IsUnitType (7.16) — answer a unittype classification from the sim unit's flags. `t` is the
     *  common.j ConvertUnitType index. The classifications we hold no data for (ATTACKS_FLYING,
     *  ATTACKS_GROUND, PLAGUED, POISONED) read false rather than guess. Melee/ranged come from the
     *  weapon's `ranged` flag (UnitWeapons weapType: a missile weapon = a ranged attacker). */
    isUnitType: (id, t, typeId) => {
      // A gold mine is a live Neutral Passive STRUCTURE, and it matters: MeleeClearExcessUnit
      // wipes the non-structure neutrals around a start location — so a mine that answered
      // "not a structure" (or "dead", the no-sim-unit default below) would be deleted.
      if (mineForScript(sim, id)) return t === 2; // STRUCTURE, and so not GROUND (walksGround)
      const u = sim.units.get(id);
      if (!u) return deadTypeIs(t, typeId);
      // A script's UnitAddType / UnitRemoveType on a classification with no flag of its own.
      const own = u.classOverrides?.[t];
      if (own !== undefined) return own;
      const cls = registry.get(u.typeId)?.classification;
      switch (t) {
        // An illusion of a hero is no hero to a script: Mirror Image and the Wand of Illusion alike,
        // 34 images of a Blademaster asked (tools/abilities-lab H 1766, tools/items-lab).
        case 0: return u.isHero && !u.isIllusion;
        case 1: return u.hp <= 0 || u.reviveT > 0;
        case 2: return !!u.building;
        case 3: return u.flying;
        case 4: return !u.flying && !u.building && !u.amphibious; // see walksGround
        case 7: return !!u.weapon && !u.weapon.ranged;
        case 8: return !!u.weapon && u.weapon.ranged;
        case 10: return u.isSummon && !u.isIllusion; // a Wand of Illusion's copy is no summon (tools/items-lab)
        case 11: return u.stunned;
        case 14: return u.race === "undead";
        case 15: return u.mechanical;
        case 16: return u.isPeon;
        // The UnitBalance `type` words these three are named by (giant, townhall, tauren), and
        // the sapper's and the ancients' flags the sim keeps for itself.
        case 9: return !!cls?.includes("giant");
        case 17: return u.sapper;
        case 18: return !!cls?.includes("townhall");
        case 19: return u.ancient;
        case 20: return !!cls?.includes("tauren");
        // The four the sim derives for itself (common.j 22, 24–26): Hex/Polymorph's `hex` buff,
        // Resistant Skin (`Arsk`/`ACrk`), Banish or the Spirit Walker's ethereal form, and Magic
        // Immunity (`Amim`) or the Anti-magic Potion. Map spell filters ask these constantly —
        // `not IsUnitType(t, UNIT_TYPE_MAGIC_IMMUNE)` is the standard "may this spell touch it".
        case 22: return u.hexed;
        case 13: return u.buffs.some((b) => b.kind === "root" || ((b.hold ?? 0) > b.total - b.timeLeft)); // SNARED: held by a net, a web or roots (tools/items-lab E 469, 472, 571)
        case 23: return u.asleep || u.magicSleep; // a creep's night and the Dreadlord's Sleep alike (tools/items-lab E 474)
        case 24: return u.resistant;
        case 25: return u.ethereal;
        // Divine Shield (and the Potion of Divinity), a Town Portal's wait and the Staff of
        // Sanctuary's rest answer yes as well (tools/items-lab B 219, 311, I 1000; abilities-lab A 19).
        case 26:
          return u.magicImmune || u.buffs.some((b) => (b.kind === "invuln" && b.buffId === "BHds") || b.group === "ANsa" || b.group === "voodoo")
            || (u.portalLeft > 0 && !sim.isStaffCaster(id));
        default: return false;
      }
    },
    /** IsUnitIdType — asked of a TYPE, so it is `deadTypeIs`'s reading of the unit table, minus
     *  UNIT_TYPE_DEAD: a type is never dead. Extreme Candy War's whole scoreboard hangs off it —
     *  `Hero_Death` is "a unit dies" conditioned on `IsUnitIdType(GetUnitTypeId(GetDyingUnit()),
     *  UNIT_TYPE_HERO)`, and with the native missing that answered false for every hero, so no
     *  kill, death or streak was ever counted. */
    isUnitIdType: (typeId, t) => t !== 1 && deadTypeIs(t, typeId),
    // IsUnitAlly/IsUnitEnemy: is the unit's OWNER allied with that player — the alliance
    // matrix's answer (SimWorld.alliedPlayers), which is what the script itself wrote with
    // SetPlayerAlliance. It was a comparison of TEAM numbers, and a team is only the lobby's
    // seating: a player the lobby never seats has none. DotA's two army computers are such
    // players (MAP_CONTROL_NEUTRAL, allied to their five heroes by script alone), and its AI
    // asks `IsUnitAlly(hero, <the army player>)` to tell the sides apart — which answered false
    // for a whole side, so "an allied hero reached the fountain" never fired there and every
    // retreating hero stood at the fountain for the rest of the game. With no matrix installed
    // (a headless sim) the team rule still decides. Neutral hostile and neutral passive
    // (team < 0) stay nobody's ally, as before.
    //
    // NEUTRAL PASSIVE is the exception among the neutrals, with nothing written anywhere: out
    // of the box `IsUnitEnemy(shop, p)` is false and `IsUnitAlly(shop, p)` true for a Neutral
    // Passive unit, which is why the editor's "belongs to an enemy of" never matches a critter
    // or a shop. Maps lean on it without saying so. DotA's Smoke of Deceit ends the moment
    // `IsUnitEnemy(u, owner)` finds a hero or a STRUCTURE within 875 of the carrier, asked ten
    // times a second — and every shop in the base is a Neutral Passive structure, so answered
    // "enemy" the smoke was stripped a tenth of a second after it was drunk, anywhere near the
    // fountain. A pair the SCRIPT has written itself (`SetPlayerAlliance` on Player(15)) is
    // read off the matrix instead. Neutral Victim and Extra (`neutralSlot`) are their own
    // players and keep the rule above.
    //
    // A unit that has just DIED is out of `sim.units` already, and it is the one a death trigger
    // asks about: MiniDota 0.49's `Trig_Revive_Hero_L_Conditions` is `IsUnitAlly(GetTriggerUnit(),
    // Player(5))` on EVENT_PLAYER_UNIT_DEATH. Answered "no" for want of a body, neither side's
    // trigger ever ran and no hero on that map came back. Whose it was does not change with its
    // death, so the handle's own player answers — as its type does for `isUnitType` above.
    isUnitAlly: (id, player, owner) => {
      const u = sim.units.get(id);
      if (!u && owner !== undefined) {
        if (owner === neutralSlot(PlayerSlot.NeutralPassive)) return sim.passiveWritten(owner, player) ? sim.passivePlayers(owner, player) === true : true;
        if (isNeutralSlot(owner)) return false;
        return owner === player || (sim.alliedPlayers(owner, player) ?? teamOf(owner) === teamOf(player));
      }
      if (u?.neutralPassive && u.neutralSlot < 0) {
        const slot = jassOwnerOf(u);
        return sim.passiveWritten(slot, player) ? sim.passivePlayers(slot, player) === true : true;
      }
      if (!u || u.team < 0) return false;
      if (u.owner === player) return true;
      return sim.alliedPlayers(u.owner, player) ?? u.team === teamOf(player);
    },
    /** Bind a PRE-PLACED `CreateUnit` row to the unit already standing there (7.22).
     *
     *  `CreateAllUnits()` is record-only for us — those units came in from war3mapUnits.doo and
     *  are adopted, not spawned — but the script goes on configuring the handle it was just
     *  handed (`WaygateSetDestination`, `SetResourceAmount`, `SetUnitColor`), and without this
     *  every such call was silently dropped. The match is by TYPE + POSITION, because the script
     *  and the .doo carry the same coordinates for the same unit. Searching the SNAPSHOT rather
     *  than `sim.units` means gold mines are matched too, under the same handle the rest of the
     *  bridge uses. -1 when nothing of that type stands there. */
    findPlacedUnit: (typeId, x, y) => {
      let best = -1;
      let bestD = PLACED_MATCH_RADIUS ** 2;
      for (const u of unitSnapshots(sim)) {
        if (u.typeId !== typeId) continue;
        const d = (u.x - x) ** 2 + (u.y - y) ** 2;
        if (d <= bestD) {
          bestD = d;
          best = u.id;
        }
      }
      return best;
    },
    // Victory/defeat (MeleeInitVictoryDefeat): a melee player is beaten when their team owns no
    // structures, and "crippled" while they own no main hall. `includeIncomplete` counts a
    // building still under construction — WC3 does: a half-built town hall keeps you in the game.
    playerStructureCount: (player, includeIncomplete) => countUnits(player, includeIncomplete, (u) => !!u.building),
    playerUnitCount: (player, includeIncomplete) => countUnits(player, includeIncomplete, () => true),
    playerTypedUnitCount: (player, typeName, includeIncomplete, includeUpgrades) =>
      countUnits(player, includeIncomplete, (u) => isTyped(u.typeId, typeName, includeUpgrades)),
  };
}

// The natives about who can SEE what, and who counts as whose ally (docs/multiplayer.md
// Phase E item 1e).
//
// These were the largest block still routed through `RtsController`, and the reason given was
// that the fog-modifier registry had to stay there: modifier ids are one global handle space
// shared with JASS, so N viewpoints minting their own would collide. That is true — and it is an
// argument against putting the registry on a `Viewpoint`, not against putting it on the
// `VisionSet`, which is a single object that owns all of them. Once it moved there, nothing in
// this group needed a controller at all.
//
// `cripplePlayer` and `setFogState` are stated in terms of a RECIPIENT rather than "local", which
// is what Phase D item 4 already fixed inside the set; this just stops routing them through an
// object that also holds a camera.
export function visionHooks(
  vision: {
    createFogModifier(m: { player: number; state: number; area: FogArea; afterUnits: boolean }): number;
    fogModifierStart(id: number): void;
    fogModifierStop(id: number): void;
    destroyFogModifier(id: number): void;
    stampFor(player: number, area: FogArea, state: FogState): void;
    setExposed(recipient: number, player: number, flag: boolean): void;
    setFogEnabled(on: boolean): void;
    setFogMaskEnabled(on: boolean): void;
    isFogEnabled(): boolean;
    isFogMaskEnabled(): boolean;
    // What a SCRIPT may ask about a player's eyes (docs/map-compatibility.md pass 4). Asked of
    // the vision set rather than of the sim because the answer IS a viewpoint's, and answering
    // it anywhere else would let what a script believes a player can see drift from what that
    // player is shown. See VisionSet.unitVisibleTo for why this is not `fogHides`.
    unitVisibleTo(player: number, unitId: number): boolean;
    unitFoggedTo(player: number, unitId: number): boolean;
    unitMaskedTo(player: number, unitId: number): boolean;
    unitInvisibleTo(player: number, unitId: number): boolean;
    unitDetectedTo(player: number, unitId: number): boolean;
    pointVisibleTo(player: number, x: number, y: number): boolean;
    pointFoggedTo(player: number, x: number, y: number): boolean;
    pointMaskedTo(player: number, x: number, y: number): boolean;
  },
  alliances: {
    set(source: number, other: number, type: number, value: boolean): void;
    get(source: number, other: number, type: number): boolean;
    coAllied(a: number, b: number): boolean;
  },
): Partial<EngineHooks> {
  return {
    // --- alliances + shared vision (7.22) ---
    // IsPlayerAlly reads the alliance MATRIX, not the raw lobby team — a script that allies two
    // players from different teams changes both, which is the whole point of the native.
    isPlayerAlly: (p, q) => alliances.coAllied(p, q),
    setPlayerAlliance: (src, other, type, value) => alliances.set(src, other, type, value),
    getPlayerAlliance: (src, other, type) => alliances.get(src, other, type),
    // CripplePlayer — blizzard.j's MeleeExposePlayer, what happens to a player whose "Build
    // Town Hall" timer runs out. Every recipient in the force is told, not just this machine's
    // player: the old early-out was correct while one viewpoint was rendered and silently wrong
    // the moment the authority answers for somebody else.
    cripplePlayer: (player, toPlayers, flag) => {
      for (const recipient of toPlayers) vision.setExposed(recipient, player, flag);
    },
    // --- fog of war: script-placed modifiers (7.22) ---
    createFogModifier: (player, state, area, afterUnits) => vision.createFogModifier({ player, state, area, afterUnits }),
    fogModifierStart: (id) => vision.fogModifierStart(id),
    fogModifierStop: (id) => vision.fogModifierStop(id),
    destroyFogModifier: (id) => vision.destroyFogModifier(id),
    // SetFogStateRect / SetFogStateRadius[Loc] — a ONE-SHOT stamp, not a standing modifier. On a
    // `visible` layer rebuilt every tick a one-shot VISIBLE only *lights* the area for an
    // instant; the lasting effect is on sticky `explored`, so the area ends up discovered (grey),
    // and a one-shot MASKED un-discovers it. A script that wants an area held open uses a
    // modifier — which is exactly the distinction the two APIs exist to draw.
    setFogState: (player, state, area) => vision.stampFor(player, area, fogStateOf(state)),
    // FogEnable / FogMaskEnable — the grey veil and the black mask. Global natives, and now
    // actually global: every viewpoint gets the switch rather than only the local one.
    fogEnable: (flag) => vision.setFogEnabled(flag),
    fogMaskEnable: (flag) => vision.setFogMaskEnabled(flag),
    isFogEnabled: () => vision.isFogEnabled(),
    isFogMaskEnabled: () => vision.isFogMaskEnabled(),
    // --- what a script may ask about a player's eyes (docs/map-compatibility.md pass 4) ---
    // `IsUnitVisible` alone is 369 call sites across the later-format corpus: DotA gates most
    // of its targeting on it, and with no answer every one of those reads FALSE — an AoS whose
    // spells believe nothing is ever in sight.
    isUnitVisibleTo: (unitId, player) => vision.unitVisibleTo(player, unitId),
    isUnitFoggedTo: (unitId, player) => vision.unitFoggedTo(player, unitId),
    isUnitMaskedTo: (unitId, player) => vision.unitMaskedTo(player, unitId),
    isUnitInvisibleTo: (unitId, player) => vision.unitInvisibleTo(player, unitId),
    isUnitDetectedTo: (unitId, player) => vision.unitDetectedTo(player, unitId),
    isPointVisibleTo: (player, x, y) => vision.pointVisibleTo(player, x, y),
    isPointFoggedTo: (player, x, y) => vision.pointFoggedTo(player, x, y),
    isPointMaskedTo: (player, x, y) => vision.pointMaskedTo(player, x, y),
  };
}
