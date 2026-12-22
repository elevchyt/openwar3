// Disease Cloud's CLOUDS — the plague as a thing standing on the ground (issue: the Meat Wagon's
// `Apts` was never wired).
//
// The rows are the install's own (Units\AbilityData.slk, UndeadAbilityFunc.txt):
//
//   Apts  "Drops a Disease Cloud with each attack"  UnitID1 uplg, Dur1 10, Requires=Rupc
//   Aap1  the Abomination's aura (code Aapl)         Area 176, DataA 90, DataB 2, DataC 10,
//                                                    UnitID1 uplg, Requires=Rupc
//   Aap2  the Plague Ward's own copy (code Aapl)     Area 250, DataA 90, DataB 2, DataC -1
//
// …and Liquipedia's Disease Cloud notes: "Cannot be removed via Mass Dispel and other such
// effects."
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { TechRegistry } = require(join(REPO, ".sim-build", "src", "data", "techtree.js"));
const { UpgradeRegistry } = require(join(REPO, ".sim-build", "src", "data", "upgrades.js"));
const { UnitRegistry } = require(join(REPO, ".sim-build", "src", "data", "units.js"));
const { AbilityRegistry } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { survivesDispel } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
}
const SIM_DT = 1 / 60;

const lvl = (o) => ({ area: 0, duration: 0, heroDuration: 0, cooldown: 0, cost: 0, range: 0, cast: 0, summon: "", data: [], dataStr: [], ...o });
const ab = (id, code, o, levelData) => [id, {
  id, code, name: id, targetFlags: [], targetArt: "", targetAttach: [], levelData, ...o,
}];
const abilities = new AbilityRegistry(new Map([
  ab("Apts", "Apts", { targetFlags: ["ground", "enemy", "structure", "debris", "tree", "wall", "organic", "neutral"] }, [lvl({ duration: 10, summon: "uplg" })]),
  ab("Aap1", "Aapl", { targetFlags: ["ground", "enemy", "organic", "neutral"] }, [lvl({ area: 176, summon: "uplg", data: [90, 2, 10] })]),
  ab("Aap2", "Aapl", { targetFlags: ["ground", "enemy", "organic", "neutral"] }, [lvl({ area: 250, data: [90, 2, -1] })]),
]));

const unit = (id, over) => ({
  id, name: id, isHero: false, isBuilding: false, goldCost: 0, lumberCost: 0, buildTime: 10,
  foodUsed: 0, foodMade: 0, upgradesUsed: [], defUp: 2, abilities: [], hpRegen: 0, regenType: "none",
  armorType: "medium", ...over,
});
const units = new UnitRegistry(new Map([
  ["umtw", unit("umtw", { abilities: ["Apts"] })],
  ["uabo", unit("uabo", { abilities: ["Aap1"] })],
  ["uplg", unit("uplg", { abilities: ["Aap2"] })],
  ["hfoo", unit("hfoo", {})],
  ["ugho", unit("ugho", { classification: ["undead"] })],
]));
const techNode = (id, req = []) => [id, {
  id, name: id, requiresTiers: [req], requiresAmount: [], dependencyOr: [], trains: [], researches: [],
  builds: [], upgrade: [], makeitems: [], sellitems: [], sellunits: [], revive: false,
}];
const tech = new TechRegistry(new Map([
  ...["umtw", "uabo", "uplg", "hfoo", "ugho", "Rupc"].map((id) => techNode(id)),
  techNode("Aap2", ["Rupc"]),
  techNode("Apts", ["Rupc"]),
  techNode("Aap1", ["Rupc"]),
]));
const upgrades = new UpgradeRegistry(new Map([["Rupc", { id: "Rupc", name: "Rupc", maxLevel: 1, effects: [] }]]));

const SHELL = {
  enabled: true, targets: ["ground", "structure"], acquire: 1000, range: 1000, baseRange: 1000, rangeBuffer: 250,
  dice: 1, baseDice: 1, sides: 1, base: 79, damage: 80, baseDamage: 80, cooldown: 4, baseCooldown: 4,
  rangeMotionBuffer: 250, damagePoint: 0.1, baseDamagePoint: 0.1, backswing: 0.1, baseBackswing: 0.1,
  baseSpillDist: 0, baseSpillRadius: 0, attackType: "siege", weaponType: "artillery", ranged: true,
  projectile: "", projectileSpeed: 900, missileSpeed: 900, areaFull: 25, areaHalf: 50, areaQuarter: 125,
  areaHalfFactor: 0.5, areaQuarterFactor: 0.25, splashTargets: ["ground", "structure"], targetCount: 1, baseTargetCount: 1,
  dieUp: 0, launchX: 0, launchY: 0, launchZ: 0, spillDist: 0, spillRadius: 0, damageLoss: 0, showUI: true,
};

function world() {
  const W = 64, H = 64;
  const g = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  return new SimWorld(g, 1, abilities, undefined, units, tech, upgrades);
}
function spawn(w, id, owner, x, y, typeId, armed = false) {
  const slot = armed === "missile" ? { ...SHELL, weaponType: "missile", targets: ["structure", "ground"], areaFull: 0, areaHalf: 0, areaQuarter: 0 } : { ...SHELL };
  const def = units.get(typeId);
  return w.add({
    id, owner, team: owner, typeId, x, y, facing: 0,
    hp: 1000, maxHp: 1000, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: armed ? 0 : 270, turnRate: 3, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 2,
    weapon: armed ? slot : null, weapons: armed ? [slot] : [], oldWeapons: [],
    sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800,
    castPoint: 0, castBackswing: 0,
    flying: false, mechanical: false, invulnerable: false, race: "undead",
    isBuilding: false, foodCost: 0, goldCost: 0, lumberCost: 0,
    upgrades: [], moveType: "foot", collisionSize: 16,
    canFlee: true, targetedAs: "ground", deathTime: 2, name: typeId,
    worker: null, depotGold: false, depotLumber: false,
  }, null, { abilities: def.abilities.map((a) => ({ id: a, code: abilities.get(a).code, level: 1, cooldownLeft: 0, autocastOn: false })) });
}
const run = (w, s) => { for (let i = 0; i < Math.round(s / SIM_DT); i++) w.tick(SIM_DT); };
const clouds = (w) => w.drainSummonRequests().filter((r) => r.unitId === "uplg");
const plague = (u) => u.buffs.filter((b) => b.group === "Aapl:dot");

// --- the Meat Wagon's shell ------------------------------------------------------------------
for (const researched of [false, true]) {
  const w = world();
  if (researched) { w.tech.setResearchLevel(0, "Rupc", 1); w.tech.invalidate(); }
  spawn(w, 1, 0, 1000, 1000, "umtw", true);
  const foe = spawn(w, 2, 1, 1600, 1000, "hfoo");
  foe.speed = 0;
  w.issueAttack(1, 2);
  let got = [];
  for (let i = 0; i < 600 && !got.length && foe.hp === foe.maxHp; i++) { w.tick(SIM_DT); got = got.concat(clouds(w)); }
  for (let i = 0; i < 6; i++) { w.tick(SIM_DT); got = got.concat(clouds(w)); }
  if (!researched) {
    check("a shell lands with no cloud before Disease Cloud is researched", foe.hp < foe.maxHp && got.length === 0, `hp ${foe.hp}, ${got.length} clouds`);
  } else {
    const c = got[0];
    check("after the research, each shell drops a Plague Ward where it lands", got.length === 1 && Math.hypot(c.x - 1600, c.y - 1000) <= 16, JSON.stringify(got));
    check("…standing for Apts's Dur1, 10 seconds", c?.summonLeft === 10, `${c?.summonLeft}`);
    check("…on the point it landed, owned by the wagon's player", c?.atPoint === true && c?.owner === 0);
    check("…and NOT as a summon, which a dispel would take off the field", !c?.summoned && c?.notSummon === true);
    check("…and beyond reach: no army stops to hack at a cloud (locust, as the engine makes it)", c?.locust === true);
  }
}

// …and its SECOND slot, the homing missile it throws at buildings (`targs2 = structure`):
// `[Apts]` names structure, debris, tree and wall among its targets, so that shot drops one too.
{
  const w = world();
  w.tech.setResearchLevel(0, "Rupc", 1); w.tech.invalidate();
  spawn(w, 1, 0, 1000, 1000, "umtw", "missile");
  const wall = spawn(w, 2, 1, 1600, 1000, "hfoo");
  wall.speed = 0;
  w.issueAttack(1, 2);
  let got = [];
  for (let i = 0; i < 600 && !got.length; i++) { w.tick(SIM_DT); got = got.concat(clouds(w)); }
  check("the homing slot drops its cloud at the body it struck, too", got.length === 1 && wall.hp < wall.maxHp && Math.hypot(got[0].x - 1600, got[0].y - 1000) <= 32, JSON.stringify(got));
}

// --- the Abomination: its aura waits for the research, and its death leaves a cloud ------------
{
  const w = world();
  const abom = spawn(w, 1, 0, 1000, 1000, "uabo");
  const foe = spawn(w, 2, 1, 1100, 1000, "hfoo");
  run(w, 0.5);
  check("no plague before the research — [Aap1] Requires=Rupc", plague(foe).length === 0, JSON.stringify(plague(foe)));
  w.tech.setResearchLevel(0, "Rupc", 1); w.tech.invalidate();
  run(w, 2); // …and the next aura pass sees it: the aura clock is two seconds (world.ts AURA_TICK)
  const b = plague(foe)[0];
  check("after it, a foe within 176 catches the disease at 2 per second", b?.value === 2, JSON.stringify(b));
  check("…which is undispellable", !!b && survivesDispel(b));
  w.spellApi.dispel(foe);
  check("…and a dispel leaves it on", plague(foe).length === 1);
  clouds(w);
  abom.hp = 0;
  w.killUnit(abom.id);
  run(w, 0.2);
  const c = clouds(w);
  check("a researched Abomination leaves a cloud where it falls, for DataC 10 s", c.length === 1 && c[0].summonLeft === 10 && Math.hypot(c[0].x - 1000, c[0].y - 1000) <= 16, JSON.stringify(c));
}
{
  const w = world();
  const abom = spawn(w, 1, 0, 1000, 1000, "uabo");
  abom.hp = 0;
  w.killUnit(abom.id);
  run(w, 0.2);
  check("…and an unresearched one leaves none", clouds(w).length === 0);
}

// --- the cloud itself: the ward's aura makes no cloud of its own ------------------------------
{
  const w = world();
  w.tech.setResearchLevel(0, "Rupc", 1); w.tech.invalidate();
  const ward = spawn(w, 1, 0, 1000, 1000, "uplg");
  const foe = spawn(w, 2, 1, 1200, 1000, "hfoo");
  const ghoul = spawn(w, 3, 1, 1100, 1100, "ugho");
  run(w, 0.5);
  check("the Plague Ward infects within its own 250", plague(foe)[0]?.value === 2);
  check("…but not an enemy Ghoul: \"Undead are immune to Disease Cloud\"", plague(ghoul).length === 0);
  clouds(w);
  ward.hp = 0;
  w.killUnit(ward.id);
  run(w, 0.2);
  check("…and a ward running out seeds no second cloud (Aap2 names no unit, DataC -1)", clouds(w).length === 0);
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ndisease cloud: all checks passed");
