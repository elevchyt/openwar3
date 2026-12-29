// Headless check of what a Computer+ player calls "my base is under attack".
//
// Reported off a Lost Temple 2v2: asked for help with both enemies in the asker's base, the
// computer answered that enemies were at ITS base. Nobody was. It had picked out the mine it meant
// to expand to, which puts that mine on its list of TOWNS (AiPlayer.nextExpansion), and the creeps
// guarding the mine were counted as enemies in a town of its own for the rest of the match.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { MELEE_INSANE } = require(join(REPO, ".sim-build", "src", "ai", "ids.js"));
const { ComputerPlusAi } = require(join(REPO, ".sim-build", "src", "ai", "plus", "index.js"));

let failed = 0;
function check(what, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${want}, got ${got}`);
}

const SIZE = 400;
const HOME = { x: 1600, y: 1600 }, MINE = { x: 9600, y: 1600 };
const grid = new PathingGrid({ width: SIZE, height: SIZE, flags: new Uint8Array(SIZE * SIZE) }, [0, 0]);
const world = new SimWorld(grid, 1);
let nextId = 1;
const add = (owner, typeId, at, dx, building = null, o = {}) => world.add(
  {
    id: nextId++, owner, team: owner, race: "human", typeId, x: at.x + dx, y: at.y, facing: 0, speed: building ? 0 : 270, turnRate: 0.5, radius: 16,
    flying: false, flyHeight: 0, sightDay: 1400, sightNight: 800, hp: 500, maxHp: 500, mana: 0, maxMana: 0, armor: 0, armorType: "medium",
    weapons: [], oldWeapons: [], castPoint: 0, castBackswing: 0, targetedAs: building ? "structure" : "ground", moveType: "foot", worker: null,
    depotGold: false, depotLumber: false, ...o,
  }, building, {},
);
const site = (left) => ({ constructionLeft: left, buildTimeTotal: 60, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: 0, rallyY: 0, rallyKind: "point", rallyTargetId: 0, producesUnits: false });
add(0, "htow", HOME, 0, site(0), { depotGold: true });
world.addMine(MINE.x, MINE.y, 12500, 128);
const creep = add(-1, "nogr", MINE, 250);
creep.isCreep = true;

const plus = new ComputerPlusAi({
  world, registry: { get: () => undefined }, abilities: { get: () => undefined }, items: { get: () => undefined }, upgrades: {},
  tech: { get: () => undefined, trains: () => [], builds: () => [], requirements: () => [], produces: () => false },
  coAllied: (a, b) => a === b, visible: () => true, startLocations: () => [], playerColor: (p) => p, playerRace: () => "human",
  foodCeiling: () => 100, say: () => {}, leave: () => {}, footprintOf: () => null, creepCamps: () => [], execute: () => false,
});
plus.add(0, "human", MELEE_INSANE, HOME.x, HOME.y, 7);
const b = plus.brains[0];
b.mode = "massing";
/** Asked a step later, as every pass is. */
const attacked = () => { world.tick(0.05); return plus.underAttack(b); };

check("with nobody about, it is not under attack", attacked(), false);
check("it picks out the mine it means to take", b.ai.nextExpansion() > 0, true);
check("the creeps on that mine are not at its base", attacked(), false);
const raider = add(1, "hfoo", MINE, 0);
check("nor is an enemy walking past it", attacked(), false);
add(0, "htow", MINE, -400, site(40), { depotGold: true });
check("once a hall is going up there, that enemy is", attacked(), true);
raider.hp = 0;
world.units.delete(raider.id);
check("…and the creeps asleep beside it are not", attacked(), false);
add(1, "hfoo", HOME, 500);
check("an enemy at the start is", attacked(), true);

console.log(failed ? `\n${failed} check(s) failed` : "\nunder attack means attacked");
process.exit(failed ? 1 : 0);
