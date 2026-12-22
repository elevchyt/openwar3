// A unit that cannot move is still IN THE WAY.
//
// The sim used to give every speed-0 body a footprint of zero, on the reasoning that anything
// that cannot walk is a building and blocks through the pathing stamp laid for it. The Pocket
// Factory (`nfac`) is the counter-example: UnitBalance `isbldg` 0, `spd` -, UnitData `pathTex` _
// and `collision` 48 — a UNIT that stands still and has no stamp — so it collided with nothing
// and armies walked straight through it. The wards are the same shape. This puts one in a walker's
// way and asks that the walker go AROUND it, and that a real building (a stamped footprint) is
// still left to its stamp.
//
// Run: pnpm test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
}

const SIM_DT = 1 / 60;
const W = 128, H = 128;

function addUnit(w, id, x, y, radius, speed, building = null) {
  return w.add({
    id, owner: 0, team: 0, typeId: speed > 0 ? "hfoo" : "nfac", x, y, facing: 0,
    hp: 1000, maxHp: 1000, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed, turnRate: 6, radius, scale: 1,
    armor: 0, armorType: "medium", defUp: 0,
    sightDay: 1000, sightNight: 1000,
    flying: false, mechanical: false, invulnerable: false, race: "human",
    isBuilding: !!building, foodCost: 0, goldCost: 0, lumberCost: 0,
    upgrades: [], moveType: speed > 0 ? "foot" : "none", collisionSize: radius,
    canFlee: true, targetedAs: "ground", deathTime: 2, name: "x",
    worker: null, depotGold: false, depotLumber: false,
    castPoint: 0, castBackswing: 0,
    weapons: [], oldWeapons: [],
  }, building);
}

function run() {
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  const w = new SimWorld(grid, 1);
  const cx = 2048, cy = 2048;
  // Off the cell grid on purpose: a map puts things where it likes.
  const factory = addUnit(w, 1, cx + 7, cy - 5, 48, 0);
  const walker = addUnit(w, 2, cx - 400, cy, 16, 270);
  w.issueMove(2, cx + 400, cy);
  let closest = Infinity;
  for (let s = 0; s < 60 * 8; s++) {
    w.tick(SIM_DT);
    closest = Math.min(closest, Math.hypot(walker.x - factory.x, walker.y - factory.y));
  }
  return { factory, walker, closest };
}

const r = run();
check("a speed-0 UNIT holds a footprint (the Pocket Factory's collision 48 → 4 cells)", r.factory.footprint === 4, `footprint ${r.factory.footprint}`);
check("…and reserves its cells where it stands", r.factory.hasReservation === true);
check("…without being snapped off the spot it was put on (a walker's tile snap)", r.factory.x === 2048 + 7 && r.factory.y === 2048 - 5, `at ${r.factory.x},${r.factory.y}`);
// The two bodies' collision circles are 48 and 16; a walker that passed THROUGH came within a few
// units of the factory's centre. Going around, it keeps at least most of the combined radius.
check("a walker sent straight through it goes around it", r.closest > 48, `closest approach ${r.closest.toFixed(1)}`);
check("…and still gets where it was going", Math.hypot(r.walker.x - 2448, r.walker.y - 2048) < 64, `ended ${r.walker.x.toFixed(0)},${r.walker.y.toFixed(0)}`);

{
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  const w = new SimWorld(grid, 1);
  const b = addUnit(w, 1, 2048, 2048, 48, 0, { constructionLeft: 0, constructionTime: 1, queue: [] });
  check("a BUILDING still has no walker footprint — its stamp is its collision", b.footprint === 0, `footprint ${b.footprint}`);
}

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall immobile-unit checks passed");
