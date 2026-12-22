// PULVERIZE — the Tauren's (`Awar`) and the Sea Giants' (`ACpv`, code Awar).
//
// The numbers are the game's: AbilityData.slk `[ACpv]` 20 % / 40 damage / 150 full / 250 half, and
// `[Awar]` as 1.31.0 left it (src/patches/data/1.31.0.json; Liquipedia's Pulverize page): 25 %,
// 20 then 60 damage, 250 / 350, with no `Requires` — while 1.30.4's own row has `Requires=Rows`.
// Both rows carry `Animnames=slam`, so the swing that pulverizes is the one shown as the slam.
//
// Run: pnpm sim:test pulverize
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
const lvl = (data) => ({
  cost: 0, cooldown: 0, duration: 0, heroDuration: 0, castRange: 0, area: 0, castTime: 0,
  data: Object.assign(new Array(9).fill(NaN), data), dataStr: new Array(9).fill(""), buffs: [], summon: "",
});
const abil = (id, levels, requires = []) => ({
  id, code: "Awar", levels: levels.length, levelData: levels.map(lvl), missileArt: "", targetArt: "",
  targetAttach: [], casterArt: "", specialArt: "", buffFx: [], buffArt: "", targetFlags: ["ground", "enemy", "neutral"], requires,
});
const ABILITIES = { Awar: abil("Awar", [[25, 20, 250, 350], [25, 60, 250, 350]]), ACpv: abil("ACpv", [[20, 40, 150, 250]]) };

/** One swing of a 100-damage club (150 to medium armour: DamageBonusNormal) at `foe`, with `near` (200 off) and `far` (330 off) beside it. */
function swing({ id = "Awar", level = 1, roll = 0.1, meets = true, ranged = false, owner = 0 } = {}) {
  const w = new SimWorld(new PathingGrid({ width: 128, height: 128, flags: new Uint8Array(128 * 128) }, [0, 0]), 1);
  w.abilities = { get: (i) => ABILITIES[i], all: () => Object.values(ABILITIES) };
  w.rng = () => roll;
  w.unitMeets = () => meets; // the row's `Requires` — unresearched when false
  const club = weaponsFromDef({
    weapons: [{
      enabled: true, targets: ["ground"], weaponType: ranged ? "missile" : "normal", attackType: "normal", damage: 99, dice: 1, sides: 1,
      cooldown: 1.9, range: ranged ? 600 : 100, rangeBuffer: 250, damagePoint: 0.467, backswing: 0.5, missileArt: ranged ? "x.mdx" : "", missileSpeed: 900, missileArc: 0,
      spillDist: 0, spillRadius: 0, damageLoss: 0, areaFull: 0, areaHalf: 0, areaQuarter: 0, areaHalfFactor: 0, areaQuarterFactor: 0, splashTargets: [], showUI: true,
    }],
    acquireRange: 500, minRange: 0, launchX: 0, launchY: 0, launchZ: 60, impactZ: 60,
  });
  const add = (uid, own, x, y, weapons, abilities = []) => w.add({
    id: uid, owner: own, team: own, typeId: "t" + uid, x, y, facing: 0, flyHeight: 0, hp: 1000, maxHp: 1000, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 6, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0, sightDay: 3000, sightNight: 3000, flying: false, mechanical: false,
    invulnerable: false, race: "orc", isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0, upgrades: [], moveType: "foot", collisionSize: 16, canFlee: false,
    targetedAs: "ground", deathTime: 2, name: "T" + uid, worker: null, depotGold: false, depotLumber: false, castPoint: 0, castBackswing: 0,
    weapons, oldWeapons: weapons, abilities,
  });
  const a = add(1, owner, 1000, 1000, club);
  a.abilities = [{ id, code: "Awar", level, cooldownLeft: 0, autocastOn: false }];
  const foe = add(2, 1, 1100, 1000, []);
  const near = add(3, 1, 1300, 1000, []);
  const far = add(4, 1, 1430, 1000, []);
  const friend = add(5, owner, 1100, 1150, []);
  w.issueOrder(a.id, { kind: "attack", targetId: foe.id, force: true });
  let slam = false, hadSwing = false;
  const fx = [];
  for (let i = 0; i < 240 && foe.hp === 1000; i++) { w.tick(1 / 60); fx.push(...w.drainSpellEffects()); if (a.swingLeft >= 0) { hadSwing = true; slam = slam || a.swingSlam; } }
  const stomps = fx.filter((e) => /WarStompCaster/i.test(e.art));
  const lost = (u) => Math.round((1000 - u.hp) * 100) / 100;
  return { slam, hadSwing, foe: lost(foe), near: lost(near), far: lost(far), friend: lost(friend), stomps, foeAt: [foe.x, foe.y] };
}

console.log("\nPULVERIZE: a Tauren with nothing researched (1.31 on: 20 damage, 250 full / 350 half)");
{
  const r = swing();
  check("the blow splashes whoever is beside the target", r.near === 20, r.near);
  check("…half of it out to the Half Damage Radius", r.far === 10, r.far);
  check("…the struck unit too, on top of the club", r.foe === 170, r.foe);
  check("…and not its own side", r.friend === 0, r.friend);
  check("the swing is SHOWN as the slam (`Animnames=slam`)", r.hadSwing && r.slam);
  check("…and SEEN at the TARGET: one War Stomp burst on the ground under the struck unit, its own sound with it",
    r.stomps.length === 1 && r.stomps[0].x === r.foeAt[0] && r.stomps[0].y === r.foeAt[1] && r.stomps[0].targetId === 0 && r.stomps[0].sound === true, JSON.stringify(r.stomps));
}
console.log("\n…upgraded, on an unlucky roll, and where the row still asks for the research");
{
  check("rank 2 splashes 60", swing({ level: 2 }).near === 60);
  const miss = swing({ roll: 0.9 });
  check("a swing that rolls over 25 % neither splashes, slams nor stomps", miss.hadSwing && !miss.slam && miss.near === 0 && miss.foe === 150 && miss.stomps.length === 0, JSON.stringify(miss));
  const gated = swing({ meets: false });
  check("1.30.4's `Requires=Rows`, unresearched: no splash and no slam", gated.hadSwing && !gated.slam && gated.near === 0, JSON.stringify(gated));
}
console.log("\n…and a Sea Giant, which has an owner that never researches anything");
{
  const r = swing({ id: "ACpv", owner: 2 });
  check("40 damage, full to 150 and half to 250", r.foe === 190 && r.near === 20 && r.far === 0, JSON.stringify(r));
  check("20 %: a 0.22 roll is a plain swing", swing({ id: "ACpv", roll: 0.22 }).near === 0);
}
console.log("\n…and a RANGED attacker (Test of Balance v1.24's ranged heroes, filmed on the real client)");
{
  const q = swing({ ranged: true });
  check("its missile pulverizes where it lands: around the TARGET, not the shooter", q.foe === 170 && q.near === 20 && q.far === 10, JSON.stringify(q));
  check("…with the burst at the target", q.stomps.length === 1 && q.stomps[0].x === q.foeAt[0], JSON.stringify(q.stomps));
  check("…but is not shown as the melee slam", q.hadSwing && !q.slam);
  const qm = swing({ ranged: true, roll: 0.9 });
  check("an unlucky ranged roll is a plain shot", qm.near === 0 && qm.stomps.length === 0, JSON.stringify(qm));
}
console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
