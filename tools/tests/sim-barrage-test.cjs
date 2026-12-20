// BARRAGE — the Siege Engine's `Aroc` (`Rhrt`): when its air slot fires, the same rocket goes
// to every other enemy flyer in the row's `Area1` (500), at most `Efk3` (DataC, 9) in all.
// The row is tied to the slot by its Missileart (RocketMissile — World.slotAbility), the
// rockets roll the slot's own damage, and `Requires=Rhrt` gates it like any passive.
//
// Run: pnpm sim:test barrage
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld, weaponsFromDef } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failures = 0;
const check = (label, cond, detail = "") => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}${detail !== "" ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
};
const ROCKET = "Abilities\\Weapons\\RocketMissile\\RocketMissile.mdx";
const lvl = (data, area) => ({
  cost: 0, cooldown: 2, duration: 1, heroDuration: 1, castRange: 0, area, castTime: 0,
  data: Object.assign(new Array(9).fill(NaN), data), dataStr: new Array(9).fill(""), buffs: [], summon: "",
});
const AROC = (max) => ({
  id: "Aroc", code: "Aroc", levels: 1, levelData: [lvl([25, 630, max], 500)], missileArt: ROCKET, targetArt: "",
  targetAttach: [], casterArt: "", specialArt: "", buffFx: [], buffArt: "", targetFlags: ["air", "enemy"], requires: ["Rhrt"],
});

/** A rocket slot (air only, 500 range) at `flyers` enemy gargoyles in a row; counts rockets in the first volley. */
function volley({ flyers = 5, max = 9, meets = true, spread = 60, ground = 0 } = {}) {
  const ABIL = { Aroc: AROC(max) };
  const w = new SimWorld(new PathingGrid({ width: 128, height: 128, flags: new Uint8Array(128 * 128) }, [0, 0]), 1);
  w.abilities = { get: (i) => ABIL[i], all: () => Object.values(ABIL) };
  w.rng = () => 0.5;
  w.unitMeets = (u, id) => (id === "Aroc" ? meets : true);
  const rockets = weaponsFromDef({
    weapons: [{
      enabled: true, targets: ["air"], weaponType: "missile", attackType: "pierce", damage: 14, dice: 1, sides: 2,
      cooldown: 2, range: 500, rangeBuffer: 250, damagePoint: 0.5, backswing: 0.5, missileArt: ROCKET, missileSpeed: 900, missileArc: 0.15,
      spillDist: 0, spillRadius: 0, damageLoss: 0, areaFull: 0, areaHalf: 0, areaQuarter: 0, areaHalfFactor: 0, areaQuarterFactor: 0, splashTargets: [], showUI: true,
    }],
    acquireRange: 500, minRange: 0, launchX: 0, launchY: 0, launchZ: 60, impactZ: 60,
  });
  const add = (uid, own, x, y, weapons, flying) => w.add({
    id: uid, owner: own, team: own, typeId: "t" + uid, x, y, facing: 0, flyHeight: flying ? 200 : 0, hp: 1000, maxHp: 1000, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 0, turnRate: 6, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0, sightDay: 3000, sightNight: 3000, flying, mechanical: false,
    invulnerable: false, race: "human", isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0, upgrades: [], moveType: flying ? "fly" : "foot", collisionSize: 16, canFlee: false,
    targetedAs: flying ? "air" : "ground", deathTime: 2, name: "T" + uid, worker: null, depotGold: false, depotLumber: false, castPoint: 0, castBackswing: 0,
    weapons, oldWeapons: weapons, abilities: [],
  });
  const tank = add(1, 0, 1000, 1000, rockets, false);
  tank.abilities = [{ id: "Aroc", code: "Aroc", level: 1, cooldownLeft: 0, autocastOn: false }];
  const foes = [];
  for (let i = 0; i < flyers; i++) foes.push(add(10 + i, 1, 1200 + i * spread, 1000, [], true));
  for (let i = 0; i < ground; i++) add(50 + i, 1, 1150, 1100 + i * 40, [], false);
  w.issueOrder(tank.id, { kind: "attack", targetId: foes[0].id, force: true });
  let first = null;
  for (let i = 0; i < 240 && first === null; i++) {
    w.tick(1 / 60);
    const shots = [...w.projectiles.values()].filter((p) => p.sourceId === tank.id);
    if (shots.length) first = shots;
  }
  return { shots: first ?? [], targets: new Set((first ?? []).map((p) => p.targetId)), primary: foes[0].id };
}

console.log("\nBARRAGE: one volley of the rocket slot");
{
  const r = volley();
  check("a rocket at every one of five flyers in reach, one each", r.shots.length === 5 && r.targets.size === 5, r.shots.length);
  check("…the one the slot was aimed at among them", r.targets.has(r.primary));
  check("…every rocket the slot's own missile and damage (14 + 1d2)", r.shots.every((p) => p.art === ROCKET && p.damage >= 15 && p.damage <= 16), JSON.stringify(r.shots.map((p) => p.damage)));
}
{
  const r = volley({ flyers: 12, spread: 30 });
  check("no more than Efk3 (9) rockets in all", r.shots.length === 9 && r.targets.has(r.primary), r.shots.length);
}
{
  const far = volley({ flyers: 4, spread: 300 });
  check("a flyer past the row's Area1 (500 from the engine) gets none", far.shots.length === 2, far.shots.length);
  const g = volley({ flyers: 2, ground: 3 });
  check("ground units are not struck (`targs1 = air,enemy`)", g.shots.length === 2, g.shots.length);
  const gated = volley({ meets: false });
  check("without Barrage researched (`Requires=Rhrt`): the slot's one rocket", gated.shots.length === 1, gated.shots.length);
}
console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
