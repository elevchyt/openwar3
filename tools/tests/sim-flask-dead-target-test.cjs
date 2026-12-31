// A MISSILE WHOSE TARGET DIES flies on to where the body fell. It used to be taken out of the world
// on the spot, which on screen was a burst in mid-air wherever it had got to; and an Acid Bomb, which
// breaks over everybody round the one it is thrown at, was spent on nobody. In the original the
// flask still reaches the ground and catches the rest (the developer, 2026-12-31).
//
// Rows (Units\AbilityData.slk): ANab DataC1 3 armour, DataD1 6 / DataE1 4 a second to the primary /
// the rest, DataF1 1, Area1 200, Dur1 15, Missilespeed 700, Missilearc 0.4; ANdh DataB1 0.45,
// DataC1 0.15, Area1 200, Dur1 12, Missilespeed 1500.
//
// Run: pnpm test flask-dead
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

const ART = { buffFx: [], buffArt: "", targetArt: "", casterArt: "", specialArt: "", effectArt: "", areaArt: "", lightning: [] };
const row = (id, missileSpeed, missileArc, level) => ({
  ...ART, id, code: id, target: "unit", missileArt: id + ".mdl", missileSpeed, missileArc,
  targetFlags: ["air", "ground", "enemy", "neutral", "organic"],
  levelData: [{ cost: 75, cooldown: 12, castRange: 700, area: 0, duration: 0, heroDuration: 0, castTime: 0, data: [], buffs: [], summon: "", ...level }],
});
const BOMB = row("ANab", 700, 0.4, { area: 200, duration: 15, heroDuration: 15, data: [0, 0, 3, 6, 4, 1] });
const HAZE = row("ANdh", 1500, 0.15, { area: 200, duration: 12, heroDuration: 5, data: [0, 0.45, 0.15, 0] });
const BOLT = row("AHtb", 1000, 0, { duration: 5, heroDuration: 3, data: [100] });
const ROWS = { ANab: BOMB, ANdh: HAZE, AHtb: BOLT };

let failed = 0;
const check = (what, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok || detail === undefined ? "" : ` (${JSON.stringify(detail)})`}`);
};

let nextId = 1;
function add(w, x, y, over = {}) {
  const u = w.add({
    id: nextId++, owner: 1, team: 1, typeId: "hfoo", x, y, facing: 0,
    hp: 500, maxHp: 500, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 100, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
    weapons: [], oldWeapons: [], sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800,
    castPoint: 0, castBackswing: 0, flying: false, mechanical: false, invulnerable: false, race: "human",
    isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0, abilities: [], upgrades: [], moveType: "foot",
    collisionSize: 16, canFlee: false, targetedAs: "ground", deathTime: 2, name: "Footman",
    worker: null, depotGold: false, depotLumber: false, ...over,
  });
  u.x = x;
  u.y = y;
  return u;
}

/** Throw `def` at a body 600 away, do `meanwhile` to it 0.3 s in, and let everything come down. */
function thrown(def, meanwhile) {
  const g = new PathingGrid({ width: 128, height: 128, flags: new Uint8Array(128 * 128) }, [-2048, -2048]);
  const w = new SimWorld(g, 1);
  w.abilities = { get: (id) => ROWS[id], all: () => Object.values(ROWS), buffFx: () => [] };
  const caster = add(w, 0, 0, { owner: 0, team: 0, isHero: true, name: "Alchemist" });
  const target = add(w, 600, 0);
  const beside = add(w, 720, 0);
  const far = add(w, 1000, 0);
  const own = add(w, 600, 100, { owner: 0, team: 0 });
  w.spawnSpellProjectile(caster, target.id, def, 1);
  const step = () => w.tick(0.05);
  for (let i = 0; i < 6; i++) step();
  w.drainProjectileImpacts(); w.drainRemovedProjectiles();
  meanwhile?.(w, target);
  let landed = null, at = 0;
  for (let i = 0; i < 40 && !landed; i++) {
    step();
    at += 0.05;
    landed = w.drainProjectileImpacts()[0] ?? null;
  }
  const worn = (u, group) => u.buffs.filter((b) => b.group === group);
  return { w, caster, target, beside, far, own, landed, at, worn };
}
const kill = (w, t) => w.killUnit(t.id);
const where = (im, x) => !!im && Math.abs(im.x - x) < 20 && Math.abs(im.y) < 20;

{
  const r = thrown(BOMB);
  const dot = (u) => r.worn(u, "acid").find((b) => b.kind === "dot")?.value;
  check("the control: the target takes the primary 6 and the one beside it the secondary 4", dot(r.target) === 6 && dot(r.beside) === 4, [dot(r.target), dot(r.beside)]);
}
{
  const r = thrown(BOMB, kill);
  const dot = (u) => r.worn(u, "acid").find((b) => b.kind === "dot")?.value;
  check("Acid Bomb: its target dead under it, it still comes down where the body fell", where(r.landed, 600), r.landed);
  check("…in its own time, not at the death", r.at > 0.4, r.at);
  check("…and the one beside it burns, at the secondary 4", dot(r.beside) === 4, dot(r.beside));
  check("…and loses its 3 armour", r.worn(r.beside, "acid").some((b) => b.kind === "armor" && b.value === -3));
  check("…nobody out of its 200, and nobody of the thrower's own", !r.worn(r.far, "acid").length && !r.worn(r.own, "acid").length);
  check("…and it lands once", r.w.projectiles.size === 0 && r.worn(r.beside, "acid").length === 2);
}
{
  const r = thrown(BOMB, (w, t) => { for (const u of [...w.units.values()]) if (u.isHero) w.killUnit(u.id); w.killUnit(t.id); });
  check("…the thrower dead as well", where(r.landed, 600) && r.worn(r.beside, "acid").length === 2);
}
{
  const r = thrown(BOMB, (w, t) => w.goDown(t, BOMB, 3, 500, -1));
  check("…and a target that goes down to REINCARNATE", where(r.landed, 600) && r.worn(r.beside, "acid").length === 2, r.landed);
  check("…which wears none of it", !r.worn(r.target, "acid").length);
}
{
  const r = thrown(BOMB, (w, t) => w.teleportUnit(t, 600, 1500));
  check("a target that BLINKS away still dodges the whole bomb", where(r.landed, 600) && !r.worn(r.beside, "acid").length, r.landed);
}
{
  const r = thrown(HAZE, kill);
  check("Drunken Haze is the same throw", where(r.landed, 600) && r.worn(r.beside, "haze").length > 0, r.beside.buffs.map((b) => b.group));
}
{
  const r = thrown(BOLT, kill);
  check("a Storm Bolt flies on to the body too, and lands empty", where(r.landed, 600) && r.beside.hp === 500 && !r.beside.buffs.length, r.landed);
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
