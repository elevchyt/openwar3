// `whosyourdaddy`: the cheater's units take NOTHING and kill at one blow — and nothing else about
// a fight changes. A blow that is refused outright leaves its victim unaware of it: a hero with a
// tiny acquisition range (Founders of the North gives its founders 100) stood and was bitten.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}
// Both halves of a slot: the live values are re-derived from the base* ones every tick.
const weapon = (range, acquire) => ({
  enabled: true, targets: ["ground", "air", "structure"], ranged: range > 200, weaponType: range > 200 ? "missile" : "normal",
  damage: 5, baseDamage: 5, dice: 1, baseDice: 1, sides: 1, cooldown: 1, baseCooldown: 1, range, baseRange: range,
  rangeBuffer: 250, damagePoint: 0.3, baseDamagePoint: 0.3, backswing: 0.3, baseBackswing: 0.3, spillDist: 0, spillRadius: 0,
  baseSpillDist: 0, baseSpillRadius: 0, damageLoss: 0, acquire, attackType: "normal", missileArt: "", missileSpeed: 2000,
  launchX: 0, launchY: 0, launchZ: 0, impactZ: 0,
});
const DT = 1 / 32;
function fight(god) {
  const w = new SimWorld(new PathingGrid({ width: 200, height: 200, flags: new Uint8Array(200 * 200) }, [0, 0]), 1);
  const body = (id, owner, x, wp, hp) => w.add({
    id, owner, team: owner, race: "human", typeId: "test", x, y: 3200, facing: 0, speed: 270, turnRate: 0.6, radius: 16,
    flying: false, flyHeight: 0, sightDay: 1400, sightNight: 800, hp, maxHp: hp, mana: 0, maxMana: 0, armor: 0,
    armorType: "none", weapons: [wp], castPoint: 0, castBackswing: 0, targetedAs: "ground", moveType: "foot", worker: null,
    depotGold: false, depotLumber: false, isHero: false,
  });
  const hero = body(1, 0, 3000, weapon(90, 100), 400); // acquires at 100: the archer at 400 is out of his sight
  const archer = body(2, 1, 3400, weapon(600, 600), 400);
  if (god) w.godPlayers.add(0);
  let seconds = 0;
  while (w.units.get(archer.id)?.hp > 0 && seconds < 20) { w.tick(DT); seconds += DT; }
  return { life: hero.hp, wokeUp: hero.x > 3100, dead: !(w.units.get(archer.id)?.hp > 0), seconds };
}
const plain = fight(false);
check("without the cheat he is hurt, goes for the archer, and needs more than a blow", [plain.life < 400, plain.wokeUp, plain.dead], [true, true, false]);
const god = fight(true);
check("with it he is unhurt, goes for the archer all the same, and kills at one blow", [god.life, god.wokeUp, god.dead], [400, true, true]);

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall god mode checks passed");
