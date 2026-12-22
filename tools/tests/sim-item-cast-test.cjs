// Headless check that a PRESSED ITEM IS A CAST (SimWorld.pressItem) — what a map's triggers see of
// it, what it costs, and a channel it holds.
//
// DotA v6.71b is the case: every item it has is triggers on EVENT_PLAYER_UNIT_SPELL_EFFECT, and
// three of them are stock rows emptied out — Smoke of Deceit is `A206` on `AImr` (Scroll of Mana)
// restoring nothing, the Ancient Tango is the stock `Aeat`, and the Scroll of Town Portal is `A1R5`
// on `ANto` (Tornado: a point-aimed CHANNEL, 75 mana) whose SPELL_ENDCAST is how the map learns
// that the teleport was interrupted.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

const D = (...v) => { const a = new Array(9).fill(NaN); v.forEach((x, i) => { a[i] = x; }); return a; };
const lvl = (over = {}) => ({
  cost: 0, cooldown: 0, duration: 0, heroDuration: 0, castRange: 0, area: 0, castTime: 0,
  data: D(), dataStr: [], buffs: [], summon: "", ...over,
});
const ability = (id, code, over = {}) => ({
  id, code, isHero: false, isItem: true, levels: 1, reqLevel: 0, levelSkip: 0,
  target: "none", targetFlags: [], autocast: false, name: id, icon: "", hotkey: "",
  researchHotkey: "", buttonX: 0, buttonY: 0, learnX: 0, learnY: 0, research: false,
  tips: [], uberTips: [], researchTip: "", researchUberTip: "",
  missileArt: "", targetArt: "", targetAttach: [], casterArt: "", specialArt: "", effectArt: "",
  areaArt: "", fxArt: "", effectSound: "", buffFx: [], buffArt: "", buffEffectArt: "",
  buffSpecialArt: "", lightning: [], animNames: [], order: "", orderOn: "", orderOff: "",
  levelData: [lvl()], ...over,
});

const ABILITIES = new Map([
  ["A206", ability("A206", "AImr", { levelData: [lvl({ cooldown: 90, area: 600 })] })],
  ["AIm1", ability("AIm1", "AIma", { levelData: [lvl({ data: D(150) })] })], // Potion of Mana: a restore that CAN have nothing to do
  ["A1R5", ability("A1R5", "ANto", { target: "point", levelData: [lvl({ cost: 75, cooldown: 65, duration: 20, heroDuration: 20, castRange: 99999 })] })],
  ["Aeat", ability("Aeat", "Aeat", { target: "point", targetFlags: ["tree"], levelData: [lvl({ castRange: 100, duration: 0.01, data: D(NaN, NaN, 0.01), buffs: ["Beat"] })] })],
  // DotA's Scroll of Town Portal: a Channel that may be aimed at a structure — or at an ITEM.
  ["A137", ability("A137", "ANcl", { target: "unit", targetFlags: ["allies", "structure", "item"], levelData: [lvl({ cost: 75, cooldown: 65, castRange: 99999, data: D(20) })] })],
  // A base the engine has no effect for at all: still a press.
  ["A0ZZ", ability("A0ZZ", "Zzzz", { target: "none", levelData: [lvl({ cooldown: 5 })] })],
  // The Soul Gem: ItemData.slk `gsou` (abilList AIso, uses 1, perishable), AbilityData `AIso`.
  ["AIso", ability("AIso", "AIso", { target: "unit", targetFlags: ["enemy", "hero"], levelData: [lvl({ castRange: 500 })] })],
]);

const item = (id, abils, group, over = {}) => ({
  id, name: id, description: "", icon: "", tip: "", hotkey: "", buttonX: -1, buttonY: -1,
  model: "", scale: 1, gold: 0, lumber: 0, level: 0, classType: "Purchasable", abilities: abils,
  charges: 1, cooldownGroup: group, ignoreCooldown: false, usable: true, perishable: true,
  powerup: false, droppable: true, sellable: true, pawnable: true, pickRandom: false,
  maxHp: 75, stockMax: 1, stockRegen: 120, stockStart: 0, ...over,
});
const ITEMS = new Map([
  ["smok", item("smok", ["A206"], "A206")],
  ["pman", item("pman", ["AIm1"], "AIma")],
  ["tpsc", item("tpsc", ["A1R5"], "A0CX")],
  ["tang", item("tang", ["Aeat"], "Aeat", { charges: 3 })],
  ["what", item("what", ["A0ZZ"], "A0ZZ")],
  ["dtps", item("dtps", ["A137"], "A0CX")],
  ["gsou", item("gsou", ["AIso"], "AIso")],
]);

const N = 256;
const world = new SimWorld(
  new PathingGrid({ width: N, height: N, flags: new Uint8Array(N * N).fill(0x40) }, [0, 0]), 1,
  { get: (id) => ABILITIES.get(id), has: (id) => ABILITIES.has(id), buffFx: () => [] },
  { get: (id) => ITEMS.get(id), has: (id) => ITEMS.has(id) },
  { get: () => ({ priority: 0, buffType: "", abilities: [], upgradesUsed: [], moveHeight: 0, defUp: 2 }), has: () => false });

let nextId = 1;
function hero(over = {}) {
  const u = {
    id: nextId++, owner: 0, team: 0, typeId: "Hpal", x: 1000, y: 1000, prevX: 1000, prevY: 1000,
    hp: 500, maxHp: 1000, mana: 300, maxMana: 500, buffs: [], weapons: [], abilities: [],
    inventory: [null, null, null, null, null, null],
    isHero: true, building: null, mechanical: false, flying: false, invulnerable: false,
    neutralPassive: false, isIllusion: false, isSummon: false, race: "human", level: 1, xp: 0,
    skillPoints: 0, hpRegen: 0, manaRegen: 0, baseMaxHp: 1000, baseMaxMana: 500, baseHpRegen: 0,
    baseManaRegen: 0, baseArmor: 0, armor: 0, baseSpeed: 270, speed: 270, radius: 16, footprint: 0,
    order: "idle", targetId: null, path: [], waypoint: 0, moving: false, facing: 0,
    pendingCast: null, followLeaderId: null, inCombat: false, working: false, atNode: false,
    noCollision: false, stallT: 0, waitT: 0, gaveUp: false, acquireT: 0, arrowShot: null,
    constructing: 0, cooldownLeft: 0, linkT: 0, linkGroup: [], repathT: 0, stunned: false,
    baseStr: 0, baseAgi: 0, baseInt: 0, startStr: 0, startAgi: 0, startInt: 0, str: 0, agi: 0, int: 0, strPerLevel: 0, agiPerLevel: 0,
    intPerLevel: 0, primaryAttr: 0, magicImmune: false, detectRadius: 0, summonLeft: 0,
    immolation: "", cloakBurnTick: 0, spellShieldCooldown: 0, vanished: false, garrison: [], orderQueue: [], buildPending: null,
    ...over,
  };
  world.units.set(u.id, u);
  return u;
}
const give = (u, itemId, slot = 0) => {
  u.inventory[slot] = { id: nextId++, itemId, charges: ITEMS.get(itemId).charges, cooldownLeft: 0 };
  return u.inventory[slot];
};
const cd = (u, slot) => Math.round((u.inventory[slot]?.cooldownLeft ?? 0) * 100) / 100;

let failed = 0;
function check(what, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `\n        want ${want}, got ${got}`}`);
}

world.captureSpells = true;
const phases = () => world.drainSpellEvents().map((e) => `${e.abilityId}:${e.phase}`).join(" ");
const ALL = (id) => ["channel", "cast", "effect", "finish", "endcast"].map((p) => `${id}:${p}`).join(" ");

console.log("a restore of NOTHING is a map's blank, pressed for its event  (Smoke of Deceit)");
{
  const u = hero({ mana: 500, maxMana: 500 }); // full: a real restore would be refused
  give(u, "smok");
  check("no refusal", world.itemUseError(u.id, 0, 0), null);
  check("it fires", world.useItem(u.id, 0, 0, u.x, u.y), true);
  check("…with every event of a cast, the ITEM's ability on it", phases(), ALL("A206"));
  check("…and the charge is spent", u.inventory[0], null);
  give(u, "pman");
  check("a Potion of Mana on a full bar is still refused", world.itemUseError(u.id, 0, 0), "Manamaxed");
  check("…does not fire", world.useItem(u.id, 0, 0, u.x, u.y), false);
  check("…and raises nothing", phases(), "");
  world.units.delete(u.id);
}

console.log("\nan ability with no effect of ours is still cast");
{
  const u = hero();
  give(u, "what");
  check("it fires", world.useItem(u.id, 0, 0, u.x, u.y), true);
  check("…the events are the map's effect", phases(), ALL("A0ZZ"));
  check("…and it cost its charge", u.inventory[0], null);
  world.units.delete(u.id);
}

console.log("\na row that is a CHANNEL is held  (Scroll of Teleportation)");
{
  const u = hero({ mana: 100 });
  give(u, "tpsc");
  check("pressed at a spot across the map", world.useItem(u.id, 0, 0, 7000, 7000), true);
  check("…CHANNEL, CAST and EFFECT, and no ENDCAST yet", phases(), "A1R5:channel A1R5:cast A1R5:effect");
  check("…the target is the spot", `${u.pendingCast.x},${u.pendingCast.y}`, "7000,7000");
  check("…he holds it on the cast order", `${u.order} ${world.holdsChannel(u.id)}`, "cast true");
  check("…and paid the row's mana", u.mana, 25);
  world.tickCast(u, 1);
  check("…it outlives a tick, with no such ability on his list", `${u.order} ${u.pendingCast.channelLeft}`, "cast 19");
  world.pauseUnit(u.id, true);
  world.pauseUnit(u.id, false);
  check("a PAUSE breaks it", `${u.order} ${phases()}`, "idle A1R5:endcast");

  u.mana = 100;
  give(u, "tpsc");
  world.useItem(u.id, 0, 0, 7000, 7000);
  phases();
  world.interruptForStun(u);
  check("so does a stun", `${u.order} ${phases()}`, "idle A1R5:endcast");

  u.mana = 100;
  give(u, "tpsc");
  world.useItem(u.id, 0, 0, 7000, 7000);
  phases();
  world.tickCast(u, 20);
  check("left alone it ends by itself", phases(), "A1R5:finish A1R5:endcast");

  u.mana = 74;
  give(u, "tpsc");
  check("without the mana the press is refused", world.itemReadyError(u.id, 0), "Nomana");
  check("…at the door too", world.useItem(u.id, 0, 0, 7000, 7000), false);
  check("…nothing raised, and the scroll kept", `${phases()}|${u.inventory[0].itemId}`, "|tpsc");
  world.units.delete(u.id);
}

console.log("\na tree aimed at is still standing when the event names it  (Ancient Tango)");
{
  const u = hero({ hp: 200 });
  const tree = { id: 77, x: 1130, y: 1000, lumber: 50, blockRadius: 64, harvesters: 0 };
  world.trees.set(tree.id, tree);
  give(u, "tang");
  check("eaten from its block's edge, not its trunk's centre", world.useItem(u.id, 0, 0, tree.x, tree.y), true);
  const effect = world.drainSpellEvents().find((e) => e.phase === "effect");
  check("GetSpellTargetDestructable is the tree", effect?.tree, 77);
  check("…which is gone by then", world.trees.has(77), false);
  check("…one charge of three", u.inventory[0].charges, 2);
}

console.log("\nan item aimed at an ITEM, and the script hearing the cast before the effect  (DotA's Town Portal)");
{
  const u = hero({ mana: 300 });
  const hall = hero({ typeId: "htow", x: 5000, y: 5000, isHero: false, building: { constructionLeft: 0 }, inventory: [] });
  const scroll = give(u, "dtps");
  check("a pocket it does not hold is no target", world.useItem(u.id, 0, 0, u.x, u.y, 9999), false);
  give(u, "smok", 1);
  check("an item whose ability names no `item` is not aimed at one", world.useItem(u.id, 1, 0, u.x, u.y, scroll.id), false);
  world.drainSpellEvents();

  // The map's own two triggers, as the scene delivers them: on SPELL_CAST with an item for a
  // target, use the scroll AGAIN on a building and raise a flag; on SPELL_EFFECT with the flag
  // up, lower it and hand back one cost.
  const seen = [];
  let flag = false;
  const deliver = () => {
    for (const e of world.drainSpellEvents()) {
      seen.push(`${e.phase}:${e.item ? "item" : e.target ? "unit" : "-"}:${flag ? 1 : 0}`);
      if (e.phase === "cast" && e.item) {
        // …naming NO item, as DotA v6.71b AI's own trigger ends up doing (its lookup is handed
        // a table index): inside the unit's own item cast that is the item being cast.
        world.unitUseItem(u.id, 0, hall.id, 0, 0);
        deliver(); // the script's own use fires its events inside the call (flushSpellEvents)
        flag = true;
      } else if (e.phase === "effect" && flag) {
        flag = false;
        u.mana += 75;
      }
    }
  };
  world.castNoted = deliver;
  check("the double-click is taken", world.useItem(u.id, 0, 0, u.x, u.y, scroll.id), true);
  deliver();
  world.castNoted = null;
  check("the script heard CAST(item) first, then its own use's whole cast, then the first press's EFFECT",
    // (the first press's channel is broken by the second — its ENDCAST — and by the time its
    // EFFECT is raised the scroll it was aimed at has been spent, so it names no item)
    seen.join(" "), "channel:item:0 cast:item:0 endcast:item:0 channel:unit:0 cast:unit:0 effect:unit:0 effect:-:1");
  check("one cost in all (two taken, one handed back)", u.mana, 225);
  check("one charge", u.inventory[0], null);
  check("and it is the SECOND use he is channelling, at the building", `${u.order} ${u.pendingCast?.targetId === hall.id}`, "cast true");
  check("outside an item cast, no item named is nothing", world.unitUseItem(u.id, 0, hall.id, 0, 0), false);
  world.units.delete(u.id);
  world.units.delete(hall.id);
}

console.log("\na Soul Gem holds its hero after the gem is used up — until the BEARER dies  (Orc08's Grom)");
{
  const thrall = hero({ typeId: "Othr" });
  const grom = hero({ typeId: "Opgh", owner: 1, team: 1, x: 1200 });
  give(thrall, "gsou");
  check("pressed on the enemy hero", world.useItem(thrall.id, 0, grom.id, grom.x, grom.y), true);
  for (let i = 0; i < 40 && !grom.vanished; i++) world.tick(0.05);
  check("…the hero is taken off the field", grom.vanished, true);
  check("…and the gem, perishable with one use, is used up", thrall.inventory[0], null);
  for (let i = 0; i < 100; i++) world.tick(0.05);
  check("five seconds on, with no gem in the belt, he is STILL trapped", grom.vanished, true);
  world.killUnit(thrall.id);
  for (let i = 0; i < 4; i++) world.tick(0.05);
  check("the bearer dies: the hero is let out", grom.vanished, false);
  world.units.delete(grom.id);
}

console.log(failed ? `\nitem casts: ${failed} check(s) FAILED` : "\nitem casts: all checks passed");
process.exit(failed ? 1 : 0);
