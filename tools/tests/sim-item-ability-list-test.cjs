// Headless check of an ITEM's own ability LIST (BlzItemAddAbility / BlzItemRemoveAbility,
// SimWorld.editItemAbility): an item is born with its type's `abilList`, a script edits ONE
// item's copy, and every door an item's abilities reach the sim through — the carried stats, the
// aura pass, the press, `BlzGetItemAbilityByIndex` — reads that copy, at once. A saved game
// carries it (it is a SimWorld field, so the graph writes it; docs/save-games.md).
//
// The second half runs the map that needs it: Test of Balance v1.30's REAL `war3map.j`, whose
// "Nick Item Acquired" trigger keeps ONE Demonic Blade's `A0LJ` (an attack bonus) and strips it
// off every other blade in the pack — so two blades are one bonus. Before this the natives
// answered false and did nothing, and a hero carrying two blades had the bonus twice.
//
// Run: pnpm sim:test   (reads the install's AbilityMetaData.slk, common.j and Blizzard.j, and
// the Test of Balance map in its Maps\Download — the developer's own local install)
const { join } = require("node:path");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const REPO = join(__dirname, "..", "..");
writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { SimWorld } = B("sim", "world.js");
const { PathingGrid } = B("sim", "pathing.js");
const { simHooks } = B("game", "jassHooks.js");
const { buildInterpreter } = B("jass", "headless.js");
const { COMPAT_PRELUDE } = B("compat", "prelude.js");
const { MappedData } = require(join(REPO, "node_modules", "mdx-m3-viewer", "dist", "cjs", "utils", "mappeddata"));
const { requireInstallScripts } = require("../jass-install-scripts.cjs");

const SCRIPTS = requireInstallScripts("common.j", "Blizzard.j");
const META = join(REPO, "Warcraft III", "ExtractedData", "merged", "Units", "AbilityMetaData.slk");
if (!existsSync(META)) {
  console.error("Run `pnpm data:extract` first — this test routes through the install's own AbilityMetaData.slk.");
  process.exit(2);
}
const latin = (p) => new TextDecoder("windows-1252").decode(readFileSync(p));
const meta = new MappedData(latin(META));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const D = (...v) => { const a = new Array(9).fill(NaN); v.forEach((x, i) => { a[i] = x; }); return a; };
const lvl = (over = {}) => ({ cost: 0, cooldown: 0, duration: 0, heroDuration: 0, castRange: 0, area: 0, castTime: 0, data: D(), dataStr: [], buffs: [], summon: "", ...over });
const ability = (id, code, over = {}) => ({
  id, code, isHero: false, isItem: true, levels: 1, reqLevel: 0, levelSkip: 0,
  target: "none", targetFlags: [], autocast: false, name: id, icon: "", hotkey: "",
  researchHotkey: "", buttonX: 0, buttonY: 0, learnX: 0, learnY: 0, research: false,
  tips: [""], uberTips: [""], researchTip: "", researchUberTip: "",
  missileArt: "", targetArt: "", targetAttach: [], casterArt: "", specialArt: "", effectArt: "",
  areaArt: "", fxArt: "", effectSound: "", buffFx: [], buffArt: "", buffEffectArt: "",
  buffSpecialArt: "", lightning: [], animNames: [], order: "", orderOn: "", orderOff: "",
  levelData: [lvl()], ...over,
});
const ABILITIES = new Map([
  // Rings of Protection (`AIde`, "Idef" = DataA): +1 and +3.
  ["AId1", ability("AId1", "AIde", { levelData: [lvl({ data: D(1) })] })],
  ["AId3", ability("AId3", "AIde", { levelData: [lvl({ data: D(3) })] })],
  // An aura an item may carry (Devotion's code, as `AIad` is).
  ["AIad", ability("AIad", "AHad", { targetFlags: ["air", "ground", "friend", "self", "vuln", "invu"], levelData: [lvl({ area: 900, data: D(2) })] })],
  // A press with a mana price (the Monster Lure's `AImo` costs 75 — ItemAbilityData `Cost1`).
  ["AIm7", ability("AIm7", "AImo", { levelData: [lvl({ cost: 75 })] })],
  // Test of Balance v1.30, war3map.w3a: `A0LJ` is a custom `AItg` — "AttackBonus +1", code AIat
  // (Units\AbilityData.slk) — with two levels of `Iatt`. 30 here; the map rewrites it to the hero's
  // base damage every tenth of a second (Trig_Nick_Periodic), which is a unit-ability write.
  // Its second level is what the map drops the blade to for a second when its bearer is hit
  // (`SetUnitAbilityLevelSwapped('A0LJ', udg_DamageEventTarget, 2)`, Trig_on_damage_items); 4 here.
  ["A0LJ", ability("A0LJ", "AIat", { levels: 2, levelData: [lvl({ data: D(30) }), lvl({ data: D(4) })] })],
]);
const abilityReg = { get: (id) => ABILITIES.get(id), has: (id) => ABILITIES.has(id), buffFx: () => [], meta, all: () => [...ABILITIES.values()] };
const item = (id, abils, over = {}) => ({ id, name: id, abilities: abils, charges: 0, usable: false, perishable: false, powerup: false, droppable: true, classType: "Permanent", maxHp: 75, ...over });
const ITEMS = new Map([
  ["rde1", item("rde1", ["AId1"])],
  ["usbl", item("usbl", [], { usable: true })],
  // Test of Balance v1.30, war3map.w3t: the Demonic Blade `I03U` (a custom `rugt`), `iabi` = A0LJ.
  ["I03U", item("I03U", ["A0LJ"])],
]);
const unitRow = { priority: 0, buffType: "", abilities: [], upgradesUsed: [], moveHeight: 0, defUp: 2 };
const N = 128;
const world = new SimWorld(new PathingGrid({ width: N, height: N, flags: new Uint8Array(N * N).fill(0x40) }, [0, 0]), 1,
  abilityReg, { get: (id) => ITEMS.get(id), has: (id) => ITEMS.has(id) }, { get: () => unitRow, has: () => true });

let nextId = 1;
function unit(over = {}) {
  const u = {
    id: nextId++, owner: 0, team: 0, typeId: "Hpal", x: 1000, y: 1000, prevX: 1000, prevY: 1000,
    hp: 100, maxHp: 1000, mana: 0, maxMana: 0, buffs: [], inventory: [null, null, null, null, null, null], weapons: [], abilities: [],
    isHero: true, building: null, mechanical: false, flying: false, invulnerable: false,
    neutralPassive: false, isIllusion: false, isSummon: false, race: "human", level: 1, xp: 0,
    skillPoints: 0, hpRegen: 0, manaRegen: 0, baseMaxHp: 1000, baseMaxMana: 0, baseHpRegen: 0,
    baseManaRegen: 0, baseArmor: 0, armor: 0, baseSpeed: 270, speed: 270, radius: 16, footprint: 0,
    order: "idle", targetId: null, path: [], waypoint: 0, moving: false, facing: 0,
    pendingCast: null, followLeaderId: null, inCombat: false, working: false, atNode: false,
    noCollision: false, stallT: 0, waitT: 0, gaveUp: false, acquireT: 0, arrowShot: null,
    constructing: 0, cooldownLeft: 0, linkT: 0, linkGroup: [], repathT: 0, stunned: false,
    baseStr: 0, baseAgi: 0, baseInt: 0, startStr: 0, startAgi: 0, startInt: 0, str: 0, agi: 0, int: 0, strPerLevel: 0, agiPerLevel: 0,
    intPerLevel: 0, primaryAttr: 0, magicImmune: false, detectRadius: 0, summonLeft: 0,
    immolation: "", cloakBurnTick: 0, spellShieldCooldown: 0, vanished: false,
    garrison: [], itemCooldowns: new Map(),
    ...over,
  };
  world.units.set(u.id, u);
  return u;
}
const hold = (u, slot, itemId, entity) => { u.inventory[slot] = { id: entity, itemId, charges: 0, cooldownLeft: 0 }; world.recomputeStats(u); };
const ref = (owner, abilId) => ({ kind: "item", owner, abilId });

console.log("one item's own ability list");
{
  const a = unit(), b = unit();
  hold(a, 0, "rde1", 501);
  hold(b, 0, "rde1", 502);
  check("born with the type's list", world.itemAbilityIds(501), ["AId1"]);
  check("adding to a CARRIED item applies at once: +1 and +3", [world.editItemAbility(501, "AId3", true), a.armor], [true, 4]);
  check("…in the item's own order (BlzGetItemAbilityByIndex 1 is the new one)", world.itemAbilityIds(501), ["AId1", "AId3"]);
  check("…and the other copy of the type is untouched", [world.itemAbilityIds(502), b.armor], [["AId1"], 1]);
  check("adding one it already carries is FALSE and changes nothing", [world.editItemAbility(501, "AId3", true), world.itemAbilityIds(501)], [false, ["AId1", "AId3"]]);
  check("an ability the tables do not have is FALSE", world.editItemAbility(501, "Zzzz", true), false);
  check("an item that does not exist is FALSE", world.editItemAbility(999, "AId3", true), false);
  check("removing the TYPE's own ability off one item takes it off that item alone", [world.editItemAbility(501, "AId1", false), a.armor, b.armor], [true, 3, 1]);
  check("removing one it does not carry is FALSE", world.editItemAbility(501, "AId1", false), false);
  check("BlzGetItemAbility no longer finds the removed one", world.abilityInstanceDef(ref(501, "AId1")), undefined);
  // A removed ability takes its instance with it: a field write to it is gone when it comes back.
  world.setAbilityInstanceField(ref(501, "AId3"), "Idef", 1, 9);
  world.recomputeStats(a);
  check("a field write lands on the added ability", a.armor, 9);
  world.editItemAbility(501, "AId3", false);
  world.editItemAbility(501, "AId3", true);
  check("…and removed and added back, it is the type's row again", [world.abilityInstanceField(ref(501, "AId3"), "Idef", 1), a.armor], [3, 3]);
  // Handed over: the list is the ITEM's, so it travels with it.
  b.inventory[1] = a.inventory[0]; a.inventory[0] = null; world.recomputeStats(a); world.recomputeStats(b);
  check("handed to another hero, the edited item still gives +3 (to its new carrier)", [a.armor, b.armor], [0, 4]);
  world.removeItemById(501);
  check("RemoveItem takes its list with it (a new item with that id would be the type's)", world.itemAbilitiesOf({ id: 501, itemId: "rde1" }), ["AId1"]);
}

console.log("\nthe other doors");
{
  const a = unit();
  hold(a, 0, "rde1", 601);
  world.editItemAbility(601, "AIad", true);
  const auras = world.auraSources(a, []).map((s) => s.id);
  check("an aura added to a carried item is one its carrier broadcasts", auras.includes("AIad"), true);
  world.editItemAbility(601, "AIad", false);
  check("…and taken off, it is not", world.auraSources(a, []).map((s) => s.id).includes("AIad"), false);
  hold(a, 1, "usbl", 602);
  check("a press reads the item's own list: nothing to pay for yet", world.itemReadyError(a.id, 1), null);
  world.editItemAbility(602, "AIm7", true);
  check("…and an ability added with a mana price must be paid (Nomana)", world.itemReadyError(a.id, 1), "Nomana");
  // On the ground: an edit made while the item lies there is what the hero picks up.
  const g = world.createItem("rde1", 1000, 1000);
  check("an item on the ground can be edited", world.editItemAbility(g, "AId3", true), true);
  check("…and picked up, it brings the edit with it (+1 already in slot 0, +1 +3 now)", [world.unitAddItem(a.id, g), a.armor], [true, 5]);
}

console.log("\na saved game keeps it (docs/save-games.md)");
{
  const { encodeGraph, decodeGraph } = B("game", "save", "graph.js");
  B("game", "save", "classes.js").registerSaveClasses();
  const a = unit();
  hold(a, 0, "rde1", 701);
  world.editItemAbility(701, "AId1", false);
  world.editItemAbility(701, "AId3", true);
  hold(a, 1, "I03U", 703);
  world.setAbilityLevel(a.id, "A0LJ", 2); // a carried ability a script moved off level 1
  const json = JSON.stringify(encodeGraph({ sim: world }));
  const fresh = new SimWorld(new PathingGrid({ width: N, height: N, flags: new Uint8Array(N * N).fill(0x40) }, [0, 0]), 1,
    abilityReg, { get: (id) => ITEMS.get(id), has: (id) => ITEMS.has(id) }, { get: () => unitRow, has: () => true });
  decodeGraph(JSON.parse(json), { sim: fresh });
  check("the edited list comes back with the item", fresh.itemAbilityIds(701), ["AId3"]);
  check("…and so does an ability added to a type that lists none", fresh.itemAbilityIds(602), ["AIm7"]);
  check("…and the loaded hero's stats are read off it", (fresh.recomputeStats(fresh.units.get(a.id)), fresh.units.get(a.id).armor), 3);
  check("…and a carried ability's level comes back with its item", fresh.abilityLevelOf(a.id, "A0LJ"), 2);
}

console.log("\nTest of Balance v1.30: the Demonic Blade is one bonus however many are carried");
const MAP = join(REPO, "Warcraft III", "Maps", "Download", "Test of Balance v1.30-4p.w3x");
if (!existsSync(MAP)) {
  console.log("  skip  (no Test of Balance v1.30-4p.w3x in Maps\\Download)");
} else {
  const mpq = require("mdx-m3-viewer/dist/cjs/parsers/mpq");
  const W3u = require("mdx-m3-viewer/dist/cjs/parsers/w3x/w3u/file").default;
  const W3d = require("mdx-m3-viewer/dist/cjs/parsers/w3x/w3d/file").default;
  const archive = new (mpq.default ?? mpq).Archive();
  const raw = readFileSync(MAP);
  const bytes = new Uint8Array(raw.byteLength);
  bytes.set(raw);
  archive.load(bytes, true);
  const file = (name) => archive.get(name).bytes();
  // The two object-data facts the rows above restate, pinned to the map's own files.
  const objects = (name, K) => { const m = new K(); m.load(file(name)); return m.customTable.objects; };
  const blade = objects("war3map.w3t", W3u).find((o) => o.newId === "I03U");
  const bonus = objects("war3map.w3a", W3d).find((o) => o.newId === "A0LJ");
  check("the map's I03U lists A0LJ", blade?.modifications.find((m) => m.id === "iabi")?.value, "A0LJ");
  check("…and A0LJ is a custom AItg (code AIat, Units\\AbilityData.slk)", bonus?.oldId, "AItg");

  const hooks = simHooks(world, (p) => p);
  const glue = `
function OW3_Arm takes nothing returns nothing
    call InitTrig_Nick_Item_Acquired()
    call EnableTrigger(gg_trg_Nick_Item_Acquired)
endfunction
// The map's own tenth-of-a-second pass, for the hero in seat 1.
function OW3_Periodic takes unit h returns nothing
    set udg_NICKHeroArray[1] = h
    call Trig_Nick_Periodic_Actions()
endfunction
// …and the two Demonic Blade lines of its damage handler and its timer, verbatim
// (Trig_on_damage_items_Actions, Trig_demonic_blade_Actions) — both are guarded by conditions on
// the damage event and the expired timer, which a direct call cannot raise.
function OW3_Hit takes unit h returns nothing
    call SetUnitAbilityLevelSwapped('A0LJ', h, 2)
endfunction
function OW3_Recover takes unit h returns nothing
    call SetUnitAbilityLevelSwapped('A0LJ', h, 1)
endfunction
function OW3_Level takes unit h returns integer
    return GetUnitAbilityLevel(h, 'A0LJ')
endfunction
function OW3_Bonus takes unit h returns integer
    return BlzGetAbilityIntegerLevelField(BlzGetUnitAbility(h, 'A0LJ'), ABILITY_ILF_ATTACK_BONUS, 0)
endfunction
`;
  const silent = console.warn;
  console.warn = () => {}; // the map's natives this engine lacks are logged once each; not this test's business
  const interp = buildInterpreter([latin(join(SCRIPTS, "common.j")), COMPAT_PRELUDE, latin(join(SCRIPTS, "Blizzard.j")), new TextDecoder("windows-1252").decode(file("war3map.j")), glue], {
    hooks,
    // The map is a Reforged editor's (w3i v39), so its weapon and level indexes count from 0 —
    // what the map door's MapFormatProfile.blzIndexBase hands the real runtime.
    blzIndexBase: 0,
  });
  console.warn = silent;
  world.captureItems = true; // the scene turns this on when a script listens (EVENT_PLAYER_UNIT_PICKUP_ITEM)
  interp.callFunction("OW3_Arm", []);
  const hero = unit({ owner: 0 });
  const pickUp = () => {
    const id = world.createItem("I03U", hero.x, hero.y);
    world.unitAddItem(hero.id, id);
    interp.pumpItemEvents(world.drainItemEvents());
    return id;
  };
  const attackBonus = () => world.itemBonuses(hero).damage;
  const succeeded = () => interp.rt.globals.get("bj_lastInstObjFuncSuccessful")?.b;
  const first = pickUp();
  check("one blade: its A0LJ, +30", [world.itemAbilityIds(first), attackBonus()], [["A0LJ"], 30]);
  check("…and the trigger's BlzItemAddAbilityBJ on a blade whose TYPE lists A0LJ answered false", succeeded(), false);
  const second = pickUp();
  check("a second blade: the trigger strips A0LJ off it and the bonus stays +30", [world.itemAbilityIds(first), world.itemAbilityIds(second), attackBonus()], [["A0LJ"], [], 30]);
  const third = pickUp();
  check("a third: still one A0LJ in the pack", [[first, second, third].map((i) => world.itemAbilityIds(i).length), attackBonus()], [[1, 0, 0], 30]);
  // The first blade leaves the pack and comes back (to the same first slot): the loop meets it
  // first again, its add is FALSE (it never lost A0LJ), and the others stay bare.
  world.unitRemoveItem(hero.id, first);
  check("the blade with the bonus dropped: the two left carry none (the map's own rule)", attackBonus(), 0);
  world.unitAddItem(hero.id, first);
  interp.pumpItemEvents(world.drainItemEvents());
  check("…picked up again, it is the one with the bonus", [[first, second, third].map((i) => world.itemAbilityIds(i).length), attackBonus()], [[1, 0, 0], 30]);

  // A carried item's abilities are its CARRIER's in WC3, and the map's other half of the blade
  // asks the HERO for `A0LJ`: every tenth of a second it writes the hero's base damage into it
  // (`BlzGetUnitAbility(udg_temp_Unit, 'A0LJ')`), and when the hero is hit it puts it on level 2
  // for a second. Both used to reach nothing — the hero "had" no A0LJ.
  console.log("\nTest of Balance v1.30: the Demonic Blade's A0LJ is its bearer's");
  const h = interp.rt.unitForSim(hero);
  const asks = () => [interp.callFunction("OW3_Level", [h]).n, interp.callFunction("OW3_Bonus", [h]).n];
  check("GetUnitAbilityLevel(hero, A0LJ) is 1 and BlzGetUnitAbility(hero, A0LJ) reaches the blade's row", asks(), [1, 30]);
  hero.weapons = [{ slot: 0, damage: 24, dice: 1, sides: 1, baseDamage: 24, baseDice: 1, cooldown: 1.5, baseCooldown: 1.5, range: 100, baseRange: 100, damagePoint: 0.3, backswing: 0.3, baseDamagePoint: 0.3, baseBackswing: 0.3, rangeBuffer: 250, enabled: true, targets: ["ground"], attackType: "hero" }];
  hero.weapon = hero.weapons[0];
  interp.callFunction("OW3_Periodic", [h]);
  check("the map's periodic pass writes the hero's base damage (24) into the blade's bonus", [interp.callFunction("OW3_Bonus", [h]).n, attackBonus()], [24, 24]);
  check("…into the blade that CARRIES it, not the type's row", [world.abilityInstanceDef(ref(first, "A0LJ")).levelData[0].data[0], ABILITIES.get("A0LJ").levelData[0].data[0]], [24, 30]);
  interp.callFunction("OW3_Hit", [h]);
  check("hit: the blade is on level 2 and its bonus is level 2's", [interp.callFunction("OW3_Level", [h]).n, attackBonus()], [2, 4]);
  interp.callFunction("OW3_Periodic", [h]);
  check("…the periodic write lands on level 1 meanwhile, and the bonus stays level 2's", [world.abilityInstanceDef(ref(first, "A0LJ")).levelData[0].data[0], attackBonus()], [24, 4]);
  interp.callFunction("OW3_Recover", [h]);
  check("the timer puts it back on level 1", [interp.callFunction("OW3_Level", [h]).n, attackBonus()], [1, 24]);
  world.unitRemoveItem(hero.id, first);
  world.unitRemoveItem(hero.id, second);
  world.unitRemoveItem(hero.id, third);
  check("with no blade carried the hero has no A0LJ", [interp.callFunction("OW3_Level", [h]).n, interp.callFunction("OW3_Bonus", [h]).n], [0, 0]);
}

// A LAN client never runs the map's script, so whatever a script did to an item reaches it only
// through the snapshot: the host's real snapshotFor → the binary wire → the applier, into a
// second world standing in for the client. Its inventory sweep, aiming and aura check read the
// list, the level and the row (RtsController.itemActiveCooldown / useItem, MapViewerScene).
console.log("\na LAN client is told what a script did to a carried item");
{
  const { snapshotFor } = B("game", "snapshot.js");
  const { encodeSnapshot, decodeSnapshot } = B("game", "snapshotWire.js");
  const { applyWorldSnapshot } = B("game", "snapshotApply.js");
  const client = new SimWorld(new PathingGrid({ width: N, height: N, flags: new Uint8Array(N * N).fill(0x40) }, [0, 0]), 1,
    abilityReg, { get: (id) => ITEMS.get(id), has: (id) => ITEMS.has(id) }, { get: () => unitRow, has: () => true });
  const viewer = { seesFor: () => true, fogHides: () => false, fogBlocksClick: () => false, invisHides: () => false, fogBlocksAt: () => false };
  const sync = () => {
    const snap = decodeSnapshot(encodeSnapshot(snapshotFor(world, viewer, 0, 0)));
    applyWorldSnapshot(client, snap, (us) => {
      const u = { ...world.units.get(us.id), inventory: [], abilities: [], buffs: [] };
      client.units.set(us.id, u);
      return u;
    });
  };
  for (const id of [...world.units.keys()]) world.units.delete(id);
  // The fields the full payload carries that this file's minimal hero leaves out.
  const bearer = unit({
    properName: "", isCreep: false, flyHeight: 0, ringSlot: 0, swingSeq: 0, chopSeq: 0, swingBroken: false,
    swingFollowThrough: false, swingSlam: false, swingSpell: false, altModel: false, altFormLeft: 0, hexForm: "",
    uprooted: false, morphT: 0, portalLeft: 0, asleep: false, spawning: false, inMine: false, insideBuild: false,
    inBurrow: false, devouredBy: 0, hidden: false, ethereal: false, bonusDamage: 0, invulnerable: false,
    armorType: "hero", garrisonCap: 0, mercenary: false, foodFree: false, guardX: 0, guardY: 0, orderQueue: [],
  });
  hold(bearer, 0, "I03U", 9701);
  hold(bearer, 1, "rde1", 9702);
  sync();
  check("an untouched item crosses as its type", [client.itemAbilityIds(9701), client.abilityLevelOf(bearer.id, "A0LJ"), client.heldAbilityState(9701)], [["A0LJ"], 1, undefined]);
  world.editItemAbility(9701, "AId3", true);
  world.setAbilityLevel(bearer.id, "A0LJ", 2);
  world.setAbilityInstanceField(ref(9701, "A0LJ"), "Iatt", 1, 50);
  sync();
  const row = client.abilityInstanceDef(ref(9701, "A0LJ"));
  check("the edited list, the level and the row's numbers are the host's",
    [client.itemAbilityIds(9701), client.abilityLevelOf(bearer.id, "A0LJ"), row.levelData[0].data[0], client.itemAbilityDefOf(9701, "A0LJ").levelData[0].data[0]],
    [["A0LJ", "AId3"], 2, 50, 4]);
  check("…a column the script never set is still \"not set\" (NaN crosses)", Number.isNaN(row.levelData[0].data[1]), true);
  check("…and the item beside it is untouched", client.itemAbilityIds(9702), ["AId1"]);
  // The unit's OWN ability rows cross the same way (UnitSnapshot.abilityWrites): a cost, a
  // cooldown and a tooltip — a string field — written on the host.
  bearer.abilities.push({ id: "AIm7", code: "AImo", level: 1, cooldownLeft: 0, autocastOn: false });
  const unitRef = { kind: "unit", owner: bearer.id, abilId: "AIm7" };
  check("the host's writes land", [
    world.setAbilityInstanceField(unitRef, "amcs", 1, 40),
    world.setAbilityInstanceField(unitRef, "acdn", 1, 7.25),
    world.setAbilityInstanceField(unitRef, "atp1", 1, "Lure them |cffffcc00in|r"),
  ], [true, true, true]);
  sync();
  const own = client.units.get(bearer.id).abilities.find((a) => a.id === "AIm7").def;
  check("a client's unit ability is the host's row: cost, cooldown, tooltip", [own?.levelData[0].cost, own?.levelData[0].cooldown, own?.tips[0]], [40, 7.25, "Lure them |cffffcc00in|r"]);
  check("…while the type's row is untouched", ABILITIES.get("AIm7").levelData[0].cost, 75);
  sync();
  check("…and an unchanged log is not rebuilt every payload", client.units.get(bearer.id).abilities.find((a) => a.id === "AIm7").def, own);
  world.setAbilityInstanceField(unitRef, "amcs", 1, 55);
  sync();
  check("…but a new write is", client.units.get(bearer.id).abilities.find((a) => a.id === "AIm7").def?.levelData[0].cost, 55);
  world.editItemAbility(9701, "A0LJ", false);
  sync();
  check("taking the ability back off reaches the client too — its level and row go with it",
    [client.itemAbilityIds(9701), client.abilityLevelOf(bearer.id, "A0LJ"), client.heldAbilityState(9701)], [["AId3"], 0, { list: ["AId3"] }]);
}

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall item ability-list checks passed");
