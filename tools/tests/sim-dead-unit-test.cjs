// Headless check of what a map's trigger may do with a DEAD unit, and with a cast before it lands —
// three things Founders of the North does (its guests, its barn and its war horse).
//
//   * RemoveUnit on a dying unit takes its BODY (SimWorld.removeBody);
//   * GetUnitState on it reads the mana it died with (SimWorld.deadPools);
//   * SPELL_EFFECT is heard BEFORE the effect, and a caster hidden in there casts nothing
//     (SimWorld.announceEffect).
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { simHooks } = require(join(REPO, ".sim-build", "src", "game", "jassHooks.js"));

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
  // A04E "Dismount": Rexxar's Summon Bear (`Arsg`) with `Osf1` = the war horse, and no cost.
  ["A04E", ability("A04E", "AOsf", { isItem: false, levelData: [lvl({ cooldown: 30, area: 200, data: D(NaN, 1), summon: "h01Q" })] })],
]);
const N = 256;
const world = new SimWorld(
  new PathingGrid({ width: N, height: N, flags: new Uint8Array(N * N).fill(0x40) }, [0, 0]), 1,
  { get: (id) => ABILITIES.get(id), has: (id) => ABILITIES.has(id), buffFx: () => [] },
  { get: () => undefined, has: () => false },
  { get: () => ({ priority: 0, buffType: "", abilities: [], upgradesUsed: [], moveHeight: 0, defUp: 2 }), has: () => false });

let nextId = 1;
function hero({ typeId = "Hpal", isHero = true, abilities = [], mana = 300, maxMana = 500 } = {}) {
  const id = nextId++;
  world.add(
    {
      id, owner: 0, team: 0, race: "human", typeId, x: 1000, y: 1000, facing: 0,
      speed: 270, turnRate: 0.6, radius: 16, flying: false, flyHeight: 0, sightDay: 800, sightNight: 800,
      hp: 500, maxHp: 500, mana, maxMana, armor: 0, armorType: 0, weapons: [],
      castPoint: 0.3, castBackswing: 0.5, targetedAs: "ground", moveType: "foot",
      worker: null, depotGold: false, depotLumber: false,
    },
    null,
    { abilities, level: 1 },
  );
  const u = world.units.get(id);
  u.isHero = isHero;
  return u;
}
let failed = 0;
function check(what, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `\n        want ${want}, got ${got}`}`);
}
const hooks = simHooks(world);
const MANA = 2, LIFE = 0, MAX_MANA = 3;
const bodies = () => [...world.corpses.values()].filter((c) => !c.raised).length;

console.log("a dead unit still answers with the mana it died with  (the barn's pigs)");
{
  const pig = hero({ typeId: "npig", isHero: false, mana: 210, maxMana: 250 });
  world.killUnit(pig.id);
  check("it is dead", hooks.getUnitState(pig.id, LIFE), 0);
  check("…and full grown", hooks.getUnitState(pig.id, MANA), 210);
  check("…of 250", hooks.getUnitState(pig.id, MAX_MANA), 250);
  check("it left a corpse", bodies(), 1);
  check("…and may cry out", world.removalPending(pig.id) || world.bodyTaken(pig.id), false);

  console.log("\nRemoveUnit on the dead takes the body  (the wedding guests)");
  world.drainRemovals();
  hooks.removeUnit(pig.id);
  check("no corpse is left", bodies(), 0);
  check("its death cry is withheld (RtsController.playDeathCries)", world.removalPending(pig.id), true);
  check("…and other players are not told of a death", world.bodyTaken(pig.id), true);
  check("the renderer is told", world.drainRemovals().join(), String(pig.id));
  check("it has left the game", world.unitLeftGame(pig.id), true);
  check("…and answers nothing", hooks.getUnitState(pig.id, MANA), 0);
  hooks.removeUnit(pig.id);
  check("a second RemoveUnit is nothing", world.drainRemovals().length, 0);
}
{
  const h = hero();
  world.killUnit(h.id);
  check("a dead hero waits for its altar", world.fallen.has(h.id), true);
  hooks.removeUnit(h.id);
  check("…until the script removes it", world.fallen.has(h.id), false);
}

console.log("\nSPELL_EFFECT is heard before the effect  (Dismount)");
world.captureSpells = true;
function dismount(onEffect) {
  const u = hero({ abilities: [{ id: "A04E", code: "AOsf", level: 1, cooldownLeft: 0, autocast: false }] });
  world.drainSpellEvents();
  world.drainSummonRequests();
  let asked = -1;
  const heard = [];
  world.castNoted = () => {
    for (const e of world.drainSpellEvents()) {
      heard.push(e.phase);
      if (e.phase !== "effect") continue;
      asked = world.summonRequests.length;
      onEffect(u);
    }
  };
  check("the cast is taken", world.issueCast(u.id, "AOsf", 0, u.x, u.y), true);
  for (let i = 0; i < 60; i++) { world.tick(0.05); }
  world.castNoted();
  world.castNoted = null;
  check("nothing was summoned yet when the script heard it", asked, 0);
  check("the cast ends", heard.filter((p) => p === "endcast").length, 1);
  const n = world.drainSummonRequests().length;
  world.units.delete(u.id);
  return n;
}
check("a trigger that leaves the caster alone: one summon", dismount(() => {}), 1);
check("a caster HIDDEN in the trigger summons nothing", dismount((u) => world.setHidden(u.id, true)), 0);
check("…nor does one it removed", dismountGone(), 0);
function dismountGone() {
  const u = hero({ abilities: [{ id: "A04E", code: "AOsf", level: 1, cooldownLeft: 0, autocast: false }] });
  world.castNoted = () => { for (const e of world.drainSpellEvents()) if (e.phase === "effect") world.removeUnit(u.id); };
  world.issueCast(u.id, "AOsf", 0, u.x, u.y);
  for (let i = 0; i < 60; i++) world.tick(0.05);
  world.castNoted = null;
  return world.drainSummonRequests().length;
}
check("one given another order in there still summons", dismount((u) => world.issueMove(u.id, 1200, 1200)), 1);

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
