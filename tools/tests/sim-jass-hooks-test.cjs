// Headless check of the JASS hook table's PURE-WORLD half (docs/multiplayer.md Phase E item 1).
//
// Why this test exists at all, and why it is not ceremony: **every one of the 152 `EngineHooks`
// members is optional**. Drop a native while splitting the table between the renderer and
// `src/game/jassHooks.ts` and nothing complains — `pnpm typecheck` is clean, `pnpm sim:test` is
// green, and the map script silently loses a native at runtime, months later, on one map. A
// spread-composed table has no compiler check that the union is complete, so it needs this one.
//
// It also pins the property that makes the split worth doing: `simHooks` is built from a
// `SimWorld` ALONE. If someone reaches for a registry, the renderer or `RtsController` inside it,
// the require below stops resolving and this test goes red rather than the standalone-compile
// invariant quietly rotting.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { simHooks, authorityHooks, visionHooks, rosterHooks, worldWriterNames, MINE_ID_BASE } = require(join(REPO, ".sim-build", "src", "game", "jassHooks.js"));
const { Authority } = require(join(REPO, ".sim-build", "src", "game", "authority.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const FLAGS = new Uint8Array(32 * 32); // walkable everywhere
const grid = new PathingGrid(32, 32, 0, 0, 128, FLAGS);
const world = new SimWorld(grid);

// The exact roster that moved out of mapViewer.ts at the split. This list is the point of the
// file: it is what a dropped or renamed native is measured against.
const EXPECTED = [
  "addHeroXp", "addToStock", "createBlightedGoldMine", "createItem", "enumItems",
  "getHeroSkillPoints", "getHeroXp", "getResourceAmount", "killUnit", "removeUnit",
  "getTimeOfDay", "getUnitAbilityLevel", "getUnitAcquireRange", "getUnitFacing", "getUnitFlyHeight", "getUnitLevel", "getUnitOwner",
  "getUnitMoveSpeed", "getUnitState", "getUnitTurnSpeed", "getUnitTypeId", "getUnitX", "getUnitY",
  "isDawnDuskEnabled", "isPointBlighted", "setBlight", "isUnitPaused", "itemInfo",
  "modifySkillPoints", "pauseUnit", "pauseUnitEx", "playerTechCount", "removeFromStock", "removeItem",
  "resetUnitCooldown", "selectHeroSkill", "setAllTypeSlots", "setDawnDusk", "setHeroLevel",
  "setResourceAmount",
  // Hero ATTRIBUTES — the stat system a custom map is built on, and a world write like any
  // other (docs/map-compatibility.md pass 1; pinned in detail by sim-hero-attr-test.cjs).
  "getHeroAttribute", "setHeroAttribute", "suspendHeroXp",
  // …and `UnitDamageTarget`, which is how a custom map's spells deal damage at all
  // (pass 2; sim-trigger-damage-test.cjs).
  "damageTarget", "drainDeathEvents", "drainUnitNews", "drainHeroEvents", "drainItemEvents", "drainOrderEvents", "drainSpellEvents",
  // …and the natives the rebalance maps reach only through blizzard.j: the area blast, the
  // way DOWN a hero's levels, the experience rate, a paused clock, the twelve classifications a
  // script may change, the buff filters, a laid corpse and the cliff layer
  // (sim-script-natives-test.cjs).
  "damagePoint", "stripHeroLevel", "xpHandicap", "setXpHandicap", "pauseTimedLife",
  "playerHandicap", "setPlayerHandicap", "unitTransport", "isHeroXpSuspended",
  "setUnitClassification", "removeBuffs", "countBuffs", "createCorpse", "terrainCliffLevel",
  // The PREDICATES whose answer is the world's rather than a viewpoint's (pass 4). The vision
  // half of that family is NOT here: `IsUnitVisible` and its four siblings are answered by the
  // viewpoint the renderer draws from, which is `visionHooks`' table, not this one.
  "isUnitInRange", "isUnitInRangeXY", "isUnitIllusion", "unitRace", "isTerrainPathable",
  // SetPlayerAbilityAvailable — per-player availability, stored on TechState beside the tech
  // cap it sits next to (pass 8; sim-ability-available-test.cjs).
  "setPlayerAbilityAvailable",
  // SetUnitCreepGuard — Blizzard.j's LockGuardPosition, a flag on the unit the computer's AI
  // reads (issue #376; sim-unit-news-test.cjs).
  "lockGuardPosition",
  // The Blz… per-unit stat accessors (pass 3; sim-unit-stats-test.cjs).
  "unitStat", "setUnitStat",
  // Pass 9's world half (sim-ability-script-test.cjs). The words and icons are NOT here — they
  // are presentation, composed on RtsController so a GetLocalPlayer block may write them.
  "unitDisableAbility", "unitHideAbility", "unitAbilityCooldownLeft", "endUnitAbilityCooldown", "abilityRankData",
  // The ability INSTANCES — a unit's own entry or an item's ability, its fields read and written
  // (the 1.31 ability-field API; jass-ability-fields-test.cjs).
  "unitAbilityRef", "unitAbilityAt", "itemAbilityIds", "abilityField", "setAbilityField",
  // BlzItemAddAbility / BlzItemRemoveAbility — one item's own ability list (sim-ability-instance-test.cjs).
  "editItemAbility",
  "startUnitAbilityCooldown", "unitAbilityRankData",
  // SetUnitExploded — the burst and no corpse (SimWorld.kill).
  "setUnitExploded",
  // BlzSetUnit…Field — ONE unit's own object-data value (SimWorld.setUnitField).
  "setUnitField",
  // GetUnitName / BlzSetUnitName / BlzSetHeroProperName — one unit's own name.
  "unitName", "setUnitName",
  // GetHeroProperName — the name the hero drew from its type's Proper Names, fallen or not.
  "heroProperName",
  // UnitApplyTimedLife (pass 6; sim-summon-test.cjs).
  "applyTimedLife",
  "setHeroXp", "setItemCharges", "setItemDropOnDeath", "setItemDroppable", "setItemInvulnerable", "setItemLife", "setItemPawnable", "setItemPosition", "setPlayerTechMaxAllowed",
  // StoreUnit — a chapter writing its hero down for the next one (docs/campaigns.md). Its
  // twin RestoreUnit is the AUTHORITY's, because putting one back means creating it.
  "storeUnit",
  "setPlayerTechResearched", "setTimeOfDay", "setTypeSlots", "setUnitAbilityLevel", "setUnitAcquireRange",
  // The rest of the day/night clock: how fast it runs and whether it runs at all. A campaign
  // sets both (Rise of the Naga: 25% speed, then UseTimeOfDayBJ(false) to hold it at night).
  "getTimeOfDayScale", "setTimeOfDayScale", "suspendTimeOfDay",
  "setUnitFacing", "setUnitFlyHeight", "setUnitInvulnerable", "setUnitMoveSpeed", "setUnitOwner",
  "setUnitPathing", "setUnitPosition",
  "setUnitState", "setUnitTurnSpeed", "unitAddAbility", "unitAddItem", "unitDropItemPoint", "unitMakeAbilityPermanent",
  "unitDropItemSlot", "unitDropItemTarget", "unitInventorySize", "unitItemInSlot",
  "unitRemoveAbility", "unitRemoveItem", "unitRemoveItemFromSlot", "unitUseItem",
  "waygateActivate", "waygateDestination", "waygateIsActive", "waygateSetDestination",
  // ShowUnit / IsUnitHidden — a WORLD flag (SimUnit.hidden): off the field for every seat.
  "hideUnit", "isUnitHidden",
  // A dead unit whose BODY is gone has left the game, and its groups (SimWorld.unitLeftGame).
  "unitLeftGame",
  // SetUnitUseFood — the unit's own `foodFree` (jass-unit-defaults-test.cjs).
  "setUnitUseFood", "getUnitUsesFood",
  // The nocturnal-sleep natives — `canSleep`/`asleep`, through SimWorld.setCanSleep/wakeUnit.
  "setUnitCanSleep", "getUnitCanSleep", "getUnitSleeping", "wakeUnit",
  // Issue #313 — the world half of the natives common.j declares that nothing answered
  // (sim-native-gaps-test.cjs says what each does).
  "addToAllStock", "removeFromAllStock", "shareUnitVision", "suspendDecay",
  "setConstructionProgress", "setUpgradeProgress", "setUnitIgnoreAlarm", "unitIgnoresAlarm",
  "setUnitSleepPerm", "unitSleepPerm", "setUnitRescuable", "setUnitRescueRange",
  "setUnitPropWindow", "getUnitPropWindow", "unitCollisionSize", "isUnitSelectable",
  "cancelTimedLife", "interruptAttack", "setUnitAltIcon", "setAltMinimapIcon", "unitsOwnedBy",
  "setPlayerTaxRate", "playerScore", "setTerrainPathable",
].sort();

// Minimal unit-type rows for the roster checks. A Keep ('hkee') is deliberately NOT named
// "townhall" — MAIN_HALL_CHAINS is what makes it answer to one, and that is the interesting case.
const TYPEDEFS = {
  hkee: { isHero: false, isBuilding: true, moveType: 0, race: "human", classification: [], typeName: "keep" },
  hhou: { isHero: false, isBuilding: true, moveType: 0, race: "human", classification: [], typeName: "farm" },
  hfoo: { isHero: false, isBuilding: false, moveType: 0, race: "human", classification: [], typeName: "footman" },
  Hpal: { isHero: true, isBuilding: false, moveType: 0, race: "human", classification: [], typeName: "paladin" },
};

console.log("the pure-world half of the hook table is complete");
// teamOf is injected — the slot->team seating is the lobby's, not the world's. A stub that is
// deliberately NOT the identity function, so a hook that forgot to apply it is visible.
const TEAMS = { 0: 7, 1: 7, 2: 9 };
const teamOf = (p) => TEAMS[p] ?? p;
const hooks = simHooks(world, teamOf);
const got = Object.keys(hooks).sort();
check("every expected native is present, and no extra", got, EXPECTED);
check(`all ${EXPECTED.length} of them are functions`, got.filter((k) => typeof hooks[k] !== "function"), []);
check("setPlayerState is NOT here — it is the authority's", got.includes("setPlayerState"), false);

// Not just present — actually wired to THIS world. A hook bound to the wrong object, or to a
// stale copy, would pass the roster check above and still be useless.
console.log("\nthe hooks read and write the world they were built from");
world.timeOfDay = 8;
check("getTimeOfDay reads the sim's clock", hooks.getTimeOfDay(), 8);
hooks.setTimeOfDay(14);
check("setTimeOfDay writes it back", world.timeOfDay, 14);
check("…and the sim agrees", hooks.getTimeOfDay(), 14);

world.dawnDusk = true;
hooks.setDawnDusk(false);
check("setDawnDusk writes the sim", world.dawnDusk, false);
check("isDawnDuskEnabled reads it", hooks.isDawnDuskEnabled(), false);

// The clock's SPEED and its FREEZE — and that they are two switches, not one. A campaign
// suspends the cycle for the whole mission while cinematics turn dawn/dusk off and back on,
// so a restored EnableDawnDusk must not restart a clock the map stopped.
hooks.setTimeOfDayScale(0.25);
check("setTimeOfDayScale writes the sim", world.timeOfDayScale, 0.25);
check("getTimeOfDayScale reads it", hooks.getTimeOfDayScale(), 0.25);
world.dawnDusk = true;
world.timeOfDay = 19;
hooks.suspendTimeOfDay(true);
world.tick(1);
check("a suspended clock does not advance", world.timeOfDay, 19);
hooks.suspendTimeOfDay(false);
world.tick(1);
check("…and runs again when released, at the scale it was given", world.timeOfDay > 19 && world.timeOfDay < 19.1, true);

// A DEAD hero is off the field (SimWorld.fallen) until it is revived, and a map's death handler
// reads its level then — a "you lose level − 1 attributes" penalty read 0 off a body that is gone.
world.fallen.set(9001, { id: 9001, level: 7, xp: 1234, skillPoints: 2 });
check("GetHeroLevel reads a fallen hero", hooks.getUnitLevel(9001), 7);
check("…and its experience", hooks.getHeroXp(9001), 1234);
check("…and its unspent points", hooks.getHeroSkillPoints(9001), 2);
world.fallen.delete(9001);

// --- the dual-writers ------------------------------------------------------------------------
//
// SetUnitOwner and SetUnitFlyHeight each write the world AND the model. Only the world half is
// here; the renderer decorates. What is checked is the half that MOVED — and specifically that
// the injected teamOf is actually applied, because the sim decides allegiance and vision by TEAM
// rather than by slot. A setUnitOwner that set the owner and left the team behind would leave a
// gifted unit fighting for its old side and lifting fog for it, which is the exact bug this
// native exists to avoid.
console.log("\nthe dual-writers write their world half, teamOf applied");
world.units.set(4242, { id: 4242, owner: 0, team: 7, flyHeight: 0 });
hooks.setUnitOwner(4242, 2);
check("owner was reassigned", world.units.get(4242).owner, 2);
check("team came from the INJECTED teamOf, not the slot", world.units.get(4242).team, 9);
hooks.setUnitFlyHeight(4242, 350);
check("fly height reached the sim", world.units.get(4242).flyHeight, 350);

// …and the NEUTRAL slots are not players: a unit handed to Neutral Hostile is filed as a map's
// creeps are (-1/-1) and starts guarding where it stands; one handed to Neutral Passive is the
// passive pair (-1/-2), out of the fight; and a creep handed to a player stops being one.
console.log("\nSetUnitOwner to the neutral slots files the unit as a creep or a passive");
world.units.set(4243, { id: 4243, owner: 0, team: 7, x: 640, y: 512, facing: 1, weapon: { acquire: 500 }, isCreep: false, isHero: false, neutralPassive: false });
hooks.setUnitOwner(4243, 12);
const c = world.units.get(4243);
check("Neutral Hostile: the creep owner/team", [c.owner, c.team], [-1, -1]);
check("…a creep, guarding where it stands", [c.isCreep, c.guardX, c.guardY, c.aggroRange], [true, 640, 512, 500]);
hooks.setUnitOwner(4243, 15);
check("Neutral Passive: the passive pair", [c.owner, c.team, c.neutralPassive], [-1, -2, true]);
check("…and no longer a creep", c.isCreep, false);
hooks.setUnitOwner(4243, 14);
check("Neutral Extra: passive, but its own slot to the script", [c.owner, c.team, c.neutralPassive, c.neutralSlot], [-1, -2, true, 14]);
hooks.setUnitOwner(4243, 12);
hooks.setUnitOwner(4243, 2);
check("a creep handed to a player is the player's", [c.owner, c.team, c.isCreep, c.neutralPassive, c.neutralSlot], [2, 9, false, false, -1]);

// --- gold mines are units, but only to a script ----------------------------------------------
//
// A mine lives in SimWorld.mines, not SimWorld.units, and is handed to JASS as
// MINE_ID_BASE + mine.id. That fiction is load-bearing: blizzard.j's MeleeFindNearestMine
// enumerates units, keeps the nearest 'ngol', and clumps the starting workers 320 units off it.
// Get the id space wrong in either direction and a melee start puts its workers somewhere else.
console.log("\ngold mines answer as units under the MINE_ID_BASE offset");
world.mines.set(3, { id: 3, x: 1500, y: 1700, radius: 64, gold: 12500, busy: false });
const mineHandle = MINE_ID_BASE + 3;

check("getUnitX reads the MINE, not a unit", hooks.getUnitX(mineHandle), 1500);
check("getUnitY too", hooks.getUnitY(mineHandle), 1700);
// A handle below the base is a real unit and must NOT be resolved against the mine table —
// mine 3 and unit 3 are different things that would otherwise collide.
world.units.set(3, { id: 3, owner: 0, team: 0, x: 42, y: 43 });
check("a real unit id still reads the unit", [hooks.getUnitX(3), hooks.getUnitY(3)], [42, 43]);

check("getResourceAmount reads the mine's gold", hooks.getResourceAmount(mineHandle), 12500);
hooks.setResourceAmount(mineHandle, 500);
check("setResourceAmount writes it", world.mines.get(3).gold, 500);
check("a non-mine handle has no resource", hooks.getResourceAmount(3), 0);

// CreateBlightedGoldMine is the Undead start's mine swap. We have no haunted mine, so it hands
// back the one still standing — and it must hand back a SCRIPT handle, not a raw mine id.
check("createBlightedGoldMine returns a script handle", hooks.createBlightedGoldMine(0, 1510, 1710, 0), mineHandle);
check("…which resolves back to that mine", hooks.getResourceAmount(hooks.createBlightedGoldMine(0, 1510, 1710, 0)), 500);
check("…and -1 when nothing is in range", hooks.createBlightedGoldMine(0, 90000, 90000, 0), -1);

// unitLeftGame — when a DEAD unit leaves its groups (natives/groups.ts outOfGame). A corpse is
// the unit's body for as long as it lies there; a hero never leaves; a body that left no corpse
// leaves once its death clip has played. Angel Arena Allstars' square camps refill only once
// `CountUnitsInGroup` stops counting their dead.
console.log("\nunitLeftGame: dead is not gone until the body is");
check("a unit in the world has not left", hooks.unitLeftGame(3), false);
check("a mine handle never has (RemoveUnit says when)", hooks.unitLeftGame(mineHandle), false);
world.corpses.set(990001, { id: 990001, deadId: 777, raised: false, x: 0, y: 0 });
check("a dead unit whose corpse still lies there has not left", hooks.unitLeftGame(777), false);
world.corpses.get(990001).raised = true;
check("…and has once the corpse is used up", hooks.unitLeftGame(777), true);
world.corpses.delete(990001);
world.bodyUntil.set(778, -1);
check("a dead HERO never leaves", hooks.unitLeftGame(778), false);
world.bodyUntil.set(779, world.elapsed + 5);
check("a corpse-less body is still there while it falls", hooks.unitLeftGame(779), false);
world.bodyUntil.set(779, world.elapsed - 0.01);
check("…and gone after", hooks.unitLeftGame(779), true);
world.bodyUntil.delete(778);

// RemoveUnit on a mine handle takes the MINE off the map — through the mine table, never
// sim.removeUnit, since a mine is not a sim unit. A map may clear a mine for good: Monolith's
// "Empty Player" removes the mine on every empty start and stands a random neutral building
// there, and while this was a no-op that building went up INSIDE the mine. Blizzard.j's Undead
// swap (BlightGoldMineForPlayerBJ) removes and then CreateBlightedGoldmine-s at the same x/y,
// and must get the very same mine back — same handle, same gold. Spying on the sim's unit
// removal, because what is being checked is the routing, not SimWorld.removeUnit.
console.log("\nRemoveUnit takes a gold mine off the map, and reaches the sim for anything else");
const removed = [];
const killed = [];
const realRemove = world.removeUnit.bind(world);
const realKill = world.killUnit.bind(world);
world.removeUnit = (id) => removed.push(id);
world.killUnit = (id) => killed.push(id);
const spyHooks = simHooks(world, teamOf);

spyHooks.removeUnit(mineHandle);
check("a mine handle does not reach sim.removeUnit", removed, []);
check("…but the mine is gone from the map", world.mines.has(3), false);
check("…and goes quietly: not a collapse", world.drainDepletedMines().length, 0);
check("a blighted create at the SAME point gets that mine back", spyHooks.createBlightedGoldMine(0, 1500, 1700, 0), mineHandle);
check("…standing again, with its gold", world.mines.get(3)?.gold, 500);
check("…and nothing left for the renderer to take down", world.drainRemovedMines().length, 0);
spyHooks.removeUnit(mineHandle);
check("a mine removed for good is handed to the renderer once", world.drainRemovedMines().map((m) => m.id), [3]);
check("…after which no create can bring it back", world.restoreRemovedMine(1500, 1700), undefined);
world.mines.set(3, { id: 3, x: 1500, y: 1700, radius: 64, gold: 500, busy: false, busyBy: 0, entangledBy: 0 }); // for the checks below
spyHooks.removeUnit(3);
check("a real unit id does reach it", removed, [3]);
spyHooks.killUnit(3);
check("killUnit reaches the sim", killed, [3]);
world.removeUnit = realRemove;
world.killUnit = realKill;

// --- the authority half -------------------------------------------------------------------
//
// The player-resource pair. `setPlayerState` is the native that used to be the last live-stash
// WRITE in the renderer; it now goes through `Authority.setPlayerResource`, the one named
// method allowed to touch the live stash outside `execute()`. `getPlayerState` reads back
// through `stashFor`'s FROZEN copy. Both facts are checked, because a lazy refactor that made
// the setter go through the frozen copy too would look correct and silently stop working.
//
// Only `stashFor`/`foodFor`/`setPlayerResource` are exercised, so the registries can be stubs —
// which is itself the point: the authority half of the table needs no data tables to answer a
// resource question.
console.log("\nthe player-resource natives go through the authority");
const stubRegistry = { get: () => undefined };
const authority = new Authority(world, stubRegistry, stubRegistry, null, stubRegistry);
// createScriptUnit lives on the CONTROLLER, not on Authority — resolving placement reads the
// pathing grid and the footprint reader — so the structural dep is assembled here the same way
// RtsController.worldHooks assembles it. Spying on it also checks the native routes at all.
const restored = [];
const created = [];
const mineOrders = [];
const ah = authorityHooks({
  stashFor: (o) => authority.stashFor(o),
  foodFor: (o) => authority.foodFor(o),
  setPlayerResource: (p, r, v) => authority.setPlayerResource(p, r, v),
  setFoodCap: (p, v) => authority.setFoodCap(p, v),
  setFoodUsed: (p, v) => authority.setFoodUsed(p, v),
  setFoodCapCeiling: (p, v) => authority.setFoodCapCeiling(p, v),
  foodCapCeilingOf: (p) => authority.foodCapCeilingOf(p),
  currentOrderId: (id) => authority.currentOrderId(id),
  issueUnitOrder: (...a) => authority.issueUnitOrder(...a),
  issueNeutralOrder: (...a) => authority.issueNeutralOrder(...a),
  issueItemOrder: (...a) => authority.issueItemOrder(...a),
  issueTreeOrder: (...a) => authority.issueTreeOrder(...a),
  issueMineOrder: (...a) => { mineOrders.push(a); return true; },
  createScriptUnit: (...a) => { created.push(a); return 909; },
  restoreScriptUnit: (...a) => { restored.push(a); return 910; },
});
check("authorityHooks holds the resource, order and create natives", Object.keys(ah).sort(),
  ["createUnit", "getPlayerState", "getUnitCurrentOrder", "issueItemOrder", "issueNeutralOrder", "issueTreeOrder", "issueUnitOrder", "restoreUnit", "setPlayerState"]);

// A target order aimed at a GOLD MINE is resolved on this side of the seam, where a mine is a
// unit: in the generic target branch the id finds no unit, and `IssueTargetOrderBJ(peasant,
// "harvest", gg_unit_ngol_0008)` — Human04's opening — answered false with the peasants idle.
check("a target order on a mine handle goes to issueMineOrder", ah.issueUnitOrder(77, 0, "harvest", "target", 0, 0, MINE_ID_BASE + 3), true);
check("…with the order and the mine's SCRIPT handle", mineOrders.pop(), [77, 0, "harvest", MINE_ID_BASE + 3]);
ah.issueUnitOrder(77, 0, "smart", "target", 0, 0, 3);
check("…and a real unit's id never does", mineOrders.length, 0);
// …and the authority half: who may gather is the sim's own judgement (SimWorld.issueHarvest).
check("issueMineOrder refuses a mine that is not there", authority.issueMineOrder(77, 0, "harvest", 999), false);
check("…and a unit with no worker profile", authority.issueMineOrder(3, 0, "harvest", 3), false);

// The player's own click, as a trigger hears it. A worker sent to a mine or a tree raised no order
// event at all, so W3Champions' worker count never counted anybody.
{
  const unit = { id: 55, owner: 0, typeId: "hpea", x: 0, y: 0, facing: 0 };
  const heard = (o) => {
    world.units.set(unit.id, unit);
    world.captureOrders = true;
    authority.notePlayerOrder(unit.id, o);
    const [e] = world.drainOrderEvents();
    world.captureOrders = false;
    world.units.delete(unit.id);
    return e ? [e.kind, e.orderId, e.target && e.target.id, e.target && e.target.typeId, e.tree ?? 0] : null;
  };
  const mine = world.addMine(1024, 1024, 12500, 128);
  const tree = world.addTree(640, 640);
  check("gathering gold is `smart` on the mine, a unit to the script", heard({ kind: "harvest", res: "gold", nodeId: mine.id }), ["target", 851971, MINE_ID_BASE + mine.id, "ngol", 0]);
  check("gathering lumber is `smart` on the tree", heard({ kind: "harvest", res: "lumber", nodeId: tree.id }), ["target", 851971, null, null, tree.id]);
  check("attacking a tree is `attack` on it", heard({ kind: "attacktree", treeId: tree.id }), ["target", 851983, null, null, tree.id]);
  check("the Return Resources button names no target", heard({ kind: "returnresources" }), ["immediate", 852020, null, null, 0]);
  world.mines.delete(mine.id);
}

// RestoreUnit is a CREATE — the game cache only says what to make (docs/campaigns.md) — so it
// is here beside CreateUnit rather than in the pure-world half, and it is synchronous for the
// same reason: `set udg_Arthas = GetLastRestoredUnitBJ()` is the very next line of every
// chapter, and the lines after that order him about.
{
  const stored = { typeId: "Hart", properName: "Arthas Menethil", level: 4, xp: 900, skillPoints: 1, abilities: [], inventory: [], tomes: { str: 0, agi: 0, int: 0, hp: 0 } };
  check("restoreUnit hands the id back from the call", ah.restoreUnit(stored, 1, 100, 200, 90), 910);
  check("…with the stored unit and the placement it was given", restored.pop(), [stored, 1, 100, 200, 90]);
}

// CreateUnit is SYNCHRONOUS in JASS: the id must come back from the call itself, because the
// next statement may order or configure that unit. A queue-only implementation that returned
// nothing would typecheck and break every trigger that keeps the handle.
check("createUnit returns the sim id immediately", ah.createUnit(2, "hfoo", 100, 200, 270), 909);
check("…having passed the arguments straight through", created, [[2, "hfoo", 100, 200, 270]]);

ah.setPlayerState(0, 1, 750);
check("gold reached the LIVE stash", world.stashOf(0).gold, 750);
check("…and reads back through the frozen copy", ah.getPlayerState(0, 1), 750);
ah.setPlayerState(0, 2, 310);
check("lumber reached the live stash", world.stashOf(0).lumber, 310);
check("…and reads back", ah.getPlayerState(0, 2), 310);

// PLAYER_STATE 4/5/6 are FOOD_CAP / FOOD_USED / FOOD_CAP_CEILING. The cap is DERIVED from the
// units here (no food-producing building seeded → 0), but it is also WRITABLE: a custom map
// states the supply it wants and has no farm anywhere (issue #127, WTii's Unit Tester). FOOD_USED
// is the same accumulator: Test of Balance keeps its wave difficulty on it.
check("food starts derived (no units seeded)", [ah.getPlayerState(0, 4), ah.getPlayerState(0, 5)], [0, 0]);
check("the ceiling is the engine's stock 100 until a script moves it", ah.getPlayerState(0, 6), 100);
ah.setPlayerState(0, 4, 300);
check("…so a bare cap write is clamped by that ceiling", ah.getPlayerState(0, 4), 100);
// The tester's own order: ceiling first, then the cap — the reason the first line is there.
ah.setPlayerState(0, 6, 300);
ah.setPlayerState(0, 4, 300);
check("ceiling then cap gives the map the 0/300 it asks for",
  [ah.getPlayerState(0, 6), ah.getPlayerState(0, 4), ah.getPlayerState(0, 5)], [300, 300, 0]);
check("a write to FOOD_USED lands", (ah.setPlayerState(0, 5, 42), ah.getPlayerState(0, 5)), 42);
check("…and a write back to 0 lands too", (ah.setPlayerState(0, 5, 0), ah.getPlayerState(0, 5)), 0);
check("…and neither write touched the stash", [world.stashOf(0).gold, world.stashOf(0).lumber], [750, 310]);

// The frozen copy is the whole reason `stashFor` exists — a reader must not be able to spend.
console.log("\nthe read path cannot be used to spend");
const copy = authority.stashFor(0);
check("stashFor is frozen", Object.isFrozen(copy), true);
try { copy.gold = 99999; } catch { /* strict mode throws; sloppy mode silently ignores */ }
check("writing the copy does not reach the world", world.stashOf(0).gold, 750);

// --- the vision + alliance half -------------------------------------------------------------
//
// The fog-modifier registry moved from RtsController onto VisionSet. The constraint that kept it
// on the controller — modifier ids are one global handle space shared with JASS — is satisfied by
// one counter on the set, and only ruled out one counter per viewpoint.
//
// The check that matters is fogEnable. It is a GLOBAL native and used to reach only the local
// viewpoint, which was invisible while one viewpoint existed and became wrong the moment every
// seat got its own. With N viewpoints seated, a script disabling fog for a cinematic has to
// reach all of them.
console.log("\nthe vision natives answer without a controller");
const { VisionSet } = require(join(REPO, ".sim-build", "src", "game", "viewpoint.js"));
const stubAlliances = { sharesVisionWith: () => false, coAllied: (a, b) => a === b, set: () => {}, get: () => false };
const visionWorld = {
  playerDetects: () => false, units: new Map(), isDay: true, activeAttackReveals: () => [], activeDeathReveals: () => [], activeItemReveals: () => [], teamDetects: () => false };
const vset = new VisionSet(visionWorld, stubAlliances, () => [], 0, 0, 1024, 1024);
vset.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }, { player: 2, team: 1 }]);
const vh = visionHooks(vset, stubAlliances);

check("visionHooks is exactly the 21 natives", Object.keys(vh).sort(), [
  "createFogModifier", "cripplePlayer", "destroyFogModifier", "fogEnable", "fogMaskEnable",
  "fogModifierStart", "fogModifierStop", "getPlayerAlliance", "isFogEnabled", "isFogMaskEnabled",
  "isPlayerAlly", "setFogState", "setPlayerAlliance",
  // What a SCRIPT may ask about a player's eyes (docs/map-compatibility.md pass 4). They are
  // HERE and not in the world table on purpose: the answer is a viewpoint's, and answering it
  // anywhere else lets what a script believes a player can see drift from what that player is
  // shown. Five questions about a unit and three about a point, because they are five and three
  // different questions — see VisionSet.unitVisibleTo.
  "isUnitVisibleTo", "isUnitFoggedTo", "isUnitMaskedTo", "isUnitInvisibleTo", "isUnitDetectedTo",
  "isPointVisibleTo", "isPointFoggedTo", "isPointMaskedTo",
].sort());

// …and they answer. An empty world has no units, so the unit questions are all false; the POINT
// questions still work, and on a viewpoint that has explored nothing every point is MASKED.
check("an unknown unit is not visible to anyone", vh.isUnitVisibleTo(1, 0), false);
check("unexplored ground is masked", vh.isPointMaskedTo(0, 500, 500), true);
check("…and is therefore not fogged", vh.isPointFoggedTo(0, 500, 500), false);
check("…nor visible", vh.isPointVisibleTo(0, 500, 500), false);

// One handle space: ids are unique across the whole match, not per viewpoint.
const rect = { kind: "rect", minX: 0, minY: 0, maxX: 100, maxY: 100 };
const m1 = vh.createFogModifier(0, 4, rect);
const m2 = vh.createFogModifier(1, 4, rect);
check("modifier ids are distinct across players", m1 !== m2, true);
check("…and are not per-viewpoint counters starting at the same number", [m1, m2], [1, 2]);

// `afterUnits` (every native's last argument) decides whether a modifier is laid UNDER the
// units' own sight or OVER it. Every BJ passes false. (4)Monolith marks each Monolith with a
// FOGGED one to show where it stands; laid over unit sight, it blinded the army beside it, which
// then never acquired the Monolith and no computer ever damaged one.
console.log("\nafterUnits: a modifier under unit sight, or over it");
const vp0 = vset.viewpointFor(0);
const regs = () => vset.modifiers.values();
visionWorld.units.set(901, { id: 901, owner: 0, team: 0, x: 600, y: 600, sightDay: 400, sightNight: 400, flying: false, hp: 100, neutralPassive: false });
const fogUnder = vh.createFogModifier(0, 2, { kind: "circle", x: 640, y: 640, radius: 128 }, false);
vh.fogModifierStart(fogUnder);
vp0.rebuild(regs());
check("afterUnits=false: the unit still SEES the spot the FOGGED modifier covers", vh.isPointVisibleTo(0, 640, 640), true);
vh.destroyFogModifier(fogUnder);
const fogOver = vh.createFogModifier(0, 2, { kind: "circle", x: 640, y: 640, radius: 128 }, true);
vh.fogModifierStart(fogOver);
vp0.rebuild(regs());
check("afterUnits=true: the modifier wins over the unit's sight", vh.isPointVisibleTo(0, 640, 640), false);
check("…and the spot reads as fogged", vh.isPointFoggedTo(0, 640, 640), true);
vh.destroyFogModifier(fogOver);
visionWorld.units.delete(901);
vp0.rebuild(regs());

// IsUnitInvisible asks whether the player LACKS sight of the unit, for any reason — not whether
// the unit is invisible (Hive "Game & Editor — Facts Megathread" fact 46, Reforged 3.0.x).
console.log("\nIsUnitInvisible is true for any unit the player cannot see  (issue #433)");
visionWorld.units.set(901, { id: 901, owner: 0, team: 0, x: 600, y: 600, sightDay: 400, sightNight: 400, flying: false, hp: 100, neutralPassive: false });
visionWorld.units.set(902, { id: 902, owner: 1, team: 1, x: 100, y: 950, sightDay: 0, sightNight: 0, flying: false, hp: 100, neutralPassive: false });
vp0.rebuild(regs());
check("a unit in plain sight is not 'invisible'", vh.isUnitInvisibleTo(901, 0), false);
check("an enemy out in the black, not invisible at all, is", vh.isUnitInvisibleTo(902, 0), true);
check("…which is exactly not IsUnitVisible", vh.isUnitVisibleTo(902, 0), false);
check("…and it is still not 'detected'", vh.isUnitDetectedTo(902, 0), false);
check("a unit that no longer exists is neither", vh.isUnitInvisibleTo(999, 0), false);
visionWorld.units.delete(901);
visionWorld.units.delete(902);
vp0.rebuild(regs());

// The campaigns' reveal-and-ping: a VISIBLE modifier started and destroyed on adjacent lines,
// with no rebuild in between (Blackrock & Roll's Blademaster, Ravages of the Plague's Fountain of
// Health). The spot must come out EXPLORED — on the minimap, and fogged rather than black — and
// must NOT stay visible once vision is rebuilt.
console.log("\na started-and-destroyed VISIBLE modifier explores the spot");
check("the spot starts masked", vh.isPointMaskedTo(0, 950, 100), true);
const blink = vh.createFogModifier(0, 4, { kind: "circle", x: 950, y: 100, radius: 128 }, false);
vh.fogModifierStart(blink);
vh.destroyFogModifier(blink);
vp0.rebuild(regs());
check("…and is explored after the blink", vh.isPointMaskedTo(0, 950, 100), false);
check("…but back under the fog, not visible", vh.isPointFoggedTo(0, 950, 100), true);
check("another team's player is not handed it", vh.isPointMaskedTo(1, 950, 100), true);
// A MASKED one is not stamped at start: it would erase exploration for good.
const black = vh.createFogModifier(0, 1, { kind: "circle", x: 950, y: 100, radius: 128 }, false);
vh.fogModifierStart(black);
vh.destroyFogModifier(black);
vp0.rebuild(regs());
check("a started-and-destroyed MASKED modifier leaves the exploration alone", vh.isPointFoggedTo(0, 950, 100), true);

console.log("\nFogEnable is global, not local-only  (the bug seating exposed)");
check("fog starts enabled", vh.isFogEnabled(), true);
vh.fogEnable(false);
const allOff = [...vset.all()].every((vp) => vp.isFogEnabled() === false);
check("EVERY seated viewpoint had its fog switched, not just one", allOff, true);
vh.fogMaskEnable(false);
check("the mask likewise", [...vset.all()].every((vp) => vp.isFogMaskEnabled() === false), true);
vh.fogEnable(true);
check("and it switches back", [...vset.all()].every((vp) => vp.isFogEnabled() === true), true);

// CripplePlayer tells every recipient in the force, not just this machine's player.
console.log("\nCripplePlayer exposes to every recipient in the force");
vh.cripplePlayer(0, [1, 2], true);
const victim = { owner: 0, x: 0, y: 0 };
check("recipient 1 sees the crippled player's units", vset.viewpointFor(1).isExposed(victim), true);
check("recipient 2 as well", vset.viewpointFor(2).isExposed(victim), true);
check("a player not in the force does not", vset.viewpointFor(0).isExposed(victim), false);

// --- the roster half --------------------------------------------------------------------------
//
// These were filed under "presentation, by nature" alongside camera and sound, because the
// list they sat in ended "...text, selection, and the registries". A registry is a DATA TABLE, not
// presentation, and every one of these reads sim.units, sim.mines and the unit registry with no
// renderer field anywhere. Same classify-by-name mistake Phase B paid for four times.
console.log("\nthe roster natives enumerate and classify from the sim alone");
const roster = rosterHooks(world, { get: (id) => TYPEDEFS[id] }, teamOf);
// `unitTypeField` joined them when the 1.31 object-FIELD accessors landed (natives/blzFields.ts):
// it reads one column of a unit's TYPE row, which is the registry and nothing else, so it
// belongs in exactly this factory and under exactly this rule. `unitTypeDefault` (the
// GetUnitDefault… natives) is the same read keyed by TYPE id, for a unit already gone.
// `getUnitRally` (GetUnitRallyPoint / GetUnitRallyUnit) is a read of one building's own state.
// `unitTypePropWindow` (GetUnitDefaultPropWindow) is one more column of the type's row.
check("rosterHooks is exactly the twelve", Object.keys(roster).sort(), [
  "enumUnits", "findPlacedUnit", "getUnitRally", "isUnitAlly", "isUnitIdType", "isUnitType",
  "playerStructureCount", "playerTypedUnitCount", "playerUnitCount", "unitTypeDefault", "unitTypeField", "unitTypePropWindow",
].sort());

// The rally point as a script reads it. The all-random "ATR" maps walk every hero an altar
// makes to `GetUnitRallyPoint(altar)`; with the native missing that was a null location, which
// reads as the map origin, and every hero marched to the middle of the map.
{
  // A stand-in altar, as this file's other fixtures are: the hook reads four fields off it.
  world.units.set(70, { id: 70, owner: 0, team: 0, hp: 100, x: 1200, y: -800, facing: 0, typeId: "hkee", building: { constructionLeft: 0, rallyKind: "none", rallyX: 0, rallyY: 0, rallyTargetId: 0 } });
  const trainer = world.units.get(70);
  {
    const b = trainer.building;
    check("no flag planted: the rally point is the building itself", [roster.getUnitRally(trainer.id).x, roster.getUnitRally(trainer.id).y], [trainer.x, trainer.y]);
    check("…and there is no rally unit", roster.getUnitRally(trainer.id).unit, undefined);
    world.setRally(trainer.id, trainer.x + 640, trainer.y - 320, "point");
    check("a planted flag is the point", [roster.getUnitRally(trainer.id).x, roster.getUnitRally(trainer.id).y], [trainer.x + 640, trainer.y - 320]);
    const other = [...world.units.values()].find((u) => u.id !== trainer.id);
    if (other) {
      world.setRally(trainer.id, other.x, other.y, "unit", other.id);
      check("a flag on a unit is that unit", roster.getUnitRally(trainer.id).unit?.id, other.id);
    }
    check("a unit that is not in the world has no rally", roster.getUnitRally(987654321), undefined);
    world.units.delete(70);
  }
}

// IsUnitIdType is the same reading asked of a TYPE. Extreme Candy War's Hero_Death trigger is
// "a unit dies" conditioned on IsUnitIdType(GetUnitTypeId(GetDyingUnit()), UNIT_TYPE_HERO) — the
// native missing kept its scoreboard at 0 / 0 for the whole match.
check("a hero TYPE is a HERO", roster.isUnitIdType("Hpal", 0), true);
check("…a soldier type is not", roster.isUnitIdType("hfoo", 0), false);
check("…and a type is never DEAD", roster.isUnitIdType("Hpal", 1), false);

// The UnitBalance `type` words outlive the unit: W3Champions' Eternal Strife ends a match on
// `IsUnitType(GetDyingUnit(), UNIT_TYPE_TOWNHALL)`, and a destroyed hall is gone from the sim by
// the time its death trigger runs. (7001 is no unit: the type alone answers.)
for (const [t, word] of [[9, "giant"], [17, "sapper"], [18, "townhall"], [19, "ancient"], [20, "tauren"]]) {
  TYPEDEFS.zzzz = { ...TYPEDEFS.hkee, classification: [word] };
  check(`a DEAD ${word} still answers to its class`, roster.isUnitType(7001, t, "zzzz"), true);
  check(`…and so does its type id`, roster.isUnitIdType("zzzz", t), true);
  check(`…and a footman does not`, roster.isUnitType(7001, t, "hfoo"), false);
}
delete TYPEDEFS.zzzz;

// enumUnits must include the MINES, or blizzard.j's MeleeFindNearestMine finds nothing: it
// enumerates UNITS and keeps the nearest 'ngol'.
const enumerated = roster.enumUnits();
check("gold mines are enumerated as units", enumerated.some((u) => u.typeId === "ngol"), true);
check("…under the script handle, not the raw mine id", enumerated.find((u) => u.typeId === "ngol").id, MINE_ID_BASE + 3);

// A mine must classify as a live STRUCTURE. MeleeClearExcessUnit wipes the non-structure
// neutrals around a start location, so a mine answering "not a structure" would be deleted.
check("a mine is a STRUCTURE", roster.isUnitType(MINE_ID_BASE + 3, 2), true);
check("…and not GROUND, as no building is", roster.isUnitType(MINE_ID_BASE + 3, 4), false);
check("…and not DEAD", roster.isUnitType(MINE_ID_BASE + 3, 1), false);

// POLYMORPHED / RESISTANT / ETHEREAL / MAGIC_IMMUNE (common.j 22, 24, 25, 26) answer the flags the
// sim derives for itself (issue #227). They fell through to `default: false`, so a map's spell
// filter — `not IsUnitType(t, UNIT_TYPE_MAGIC_IMMUNE)` — let every spell touch a Spell Breaker.
const STATES = { 22: "hexed", 24: "resistant", 25: "ethereal", 26: "magicImmune" };
for (const [t, flag] of Object.entries(STATES)) {
  const id = 90 + Number(t);
  const base = { id, owner: 0, team: 7, hp: 100, typeId: "hfoo", hexed: false, resistant: false, ethereal: false, magicImmune: false, buffs: [], portalLeft: 0 };
  world.units.set(id, { ...base, [flag]: true });
  check(`IsUnitType ${t} reads u.${flag}`, roster.isUnitType(id, Number(t)), true);
  const others = Object.keys(STATES).filter((o) => o !== t).map((o) => roster.isUnitType(id, Number(o)));
  check(`…and only that one`, others, [false, false, false]);
  world.units.set(id, base);
  check(`…false once it is gone`, roster.isUnitType(id, Number(t)), false);
  world.units.delete(id);
}

// isUnitAlly asks the ALLIANCE MATRIX about the unit's owner, and falls back on the injected
// seating (never the slot number) only where no matrix is installed — this world has none.
// Players 0 and 1 are both on team 7 in TEAMS above; player 2 is on 9.
world.units.set(77, { id: 77, owner: 0, team: 7, hp: 100 });
check("a unit on my team is an ally", roster.isUnitAlly(77, 1), true);
check("…and one on another team is not", roster.isUnitAlly(77, 2), false);
world.units.set(78, { id: 78, owner: 12, team: -1, hp: 100 }); // neutral hostile
check("neutral hostile (team -1) is nobody's ally", roster.isUnitAlly(78, 0), false);
// NEUTRAL PASSIVE is the other way round, with nothing written: nobody's enemy. (DotA's Smoke of
// Deceit ends when `IsUnitEnemy` finds a structure near the carrier, and every shop is one.)
world.units.set(79, { id: 79, owner: -1, team: -2, hp: 100, neutralPassive: true, neutralSlot: -1 });
check("neutral passive is everybody's ally", [roster.isUnitAlly(79, 0), roster.isUnitAlly(79, 2)], [true, true]);
{
  // …until the script writes that pair itself, and then the matrix's own grant is the answer.
  const keep = [world.passiveWritten, world.passivePlayers];
  world.passiveWritten = (a, b) => a === 15 && b === 2;
  world.passivePlayers = () => false;
  check("a pair the script wrote is read off the matrix", [roster.isUnitAlly(79, 0), roster.isUnitAlly(79, 2)], [true, false]);
  [world.passiveWritten, world.passivePlayers] = keep;
}
// Neutral Victim / Extra are their own players (`neutralSlot`) and keep the plain rule.
world.units.set(80, { id: 80, owner: -1, team: -2, hp: 100, neutralPassive: true, neutralSlot: 14 });
check("neutral extra is not swept in with it", roster.isUnitAlly(80, 0), false);
// A unit that has just DIED is out of the sim, and a death trigger asks about exactly that one: its
// handle's own player answers (MiniDota 0.49 revives a hero only if `IsUnitAlly(dying, Player(5))`).
check("a dead unit is still its owner's side's", [roster.isUnitAlly(9077, 1, 0), roster.isUnitAlly(9077, 0, 0), roster.isUnitAlly(9077, 2, 0)], [true, true, false]);
check("…a dead creep is nobody's ally, a dead critter everybody's", [roster.isUnitAlly(9078, 0, 12), roster.isUnitAlly(9079, 0, 15)], [false, true]);
// …and WITH a matrix the matrix decides, whatever the team numbers say. This is DotA's army
// computer: a player the lobby never seats (so its "team" is its own slot) that the script
// allied to its heroes with SetPlayerAlliance alone.
{
  const before = world.alliedPlayers;
  world.alliedPlayers = (a, b) => (a === 0 && b === 2) || (a === 2 && b === 0);
  check("the matrix makes an ally of another team's player", roster.isUnitAlly(77, 2), true);
  check("…and an enemy of a team-mate it does not list", roster.isUnitAlly(77, 1), false);
  check("…for the dead as for the living", [roster.isUnitAlly(9077, 2, 0), roster.isUnitAlly(9077, 1, 0)], [true, false]);
  check("…a unit is always its own owner's ally", roster.isUnitAlly(77, 0), true);
  check("…and neutral hostile is still nobody's", roster.isUnitAlly(78, 0), false);
  world.alliedPlayers = before;
}

console.log("\nthe count natives are what MeleeInitVictoryDefeat reads");
world.units.set(80, { id: 80, owner: 5, team: 0, hp: 100, building: { constructionLeft: 0 }, typeId: "hkee" });
world.units.set(81, { id: 81, owner: 5, team: 0, hp: 100, building: { constructionLeft: 30 }, typeId: "hhou" });
world.units.set(82, { id: 82, owner: 5, team: 0, hp: 100, typeId: "hfoo" });
check("structures, complete only", roster.playerStructureCount(5, false), 1);
check("structures, including incomplete", roster.playerStructureCount(5, true), 2);
check("all units, complete only", roster.playerUnitCount(5, false), 2);
// A Keep answers to "townhall" only with includeUpgrades — that is how
// MeleeGetAllyKeyStructureCount finds a main hall whatever tier it has reached.
check("a Keep is not literally named townhall", roster.playerTypedUnitCount(5, "townhall", true, false), 0);
check("…but counts as one up the upgrade chain", roster.playerTypedUnitCount(5, "townhall", true, true), 1);

// A GetLocalPlayer block is re-run per recipient with the WRITERS refused (multiplayer.md 7b).
// The lookups must get through, or IsPlayerAlly says "no" to every player but the first.
console.log("\nonly writers are refused inside a per-recipient block");
{
  const table = { ...simHooks(world, () => 0), ...roster };
  const writers = new Set(worldWriterNames(table));
  for (const k of ["killUnit", "setUnitPosition", "removeUnit", "addHeroXp", "createItem", "drainHeroEvents", "storeUnit"]) check(`${k} is refused`, k in table && writers.has(k), true);
  for (const k of ["getUnitX", "unitName", "heroProperName", "itemInfo", "isUnitInRange", "enumUnits"]) check(`${k} is let through`, k in table && !writers.has(k), true);
  check("a hook nobody has classified counts as a writer", worldWriterNames({ somethingNew: 1 }), ["somethingNew"]);
}

{
  const units = new Map([[1, { properName: "Black Hand Guild" }], [2, { properName: "" }]]);
  const h = simHooks({ units, fallen: new Map([[3, { properName: "Uther" }]]) }, () => 0);
  check("a living hero's proper name", h.heroProperName(1), "Black Hand Guild");
  check("…a fallen one's", h.heroProperName(3), "Uther");
  check("…and none for a unit without one", h.heroProperName(2), undefined);
}

console.log(failed ? `\njass-hooks: ${failed} FAILED` : "\njass-hooks: all checks passed");
process.exit(failed ? 1 : 0);
