// Headless check that a Computer+ army FIGHTS a camp with a hidden creep in it.
//
// Reported off (2)EchoIsles.w3x: at about five minutes — night — the human army walked to the
// Murloc camp at (-3136, -3656), stopped in front of it and stood idle until the stall watchdog
// took it home. One of the four is a Murloc Nightcrawler (`nmrm`), which carries Hide (`[Ashm]`)
// and melds at its post. It is also the body nearest the camp's centre, which is what breaks a
// tie between equals, so it was the group's focus target: every commit ordered the whole army to
// attack it, and the sim dropped the order the same tick, because nobody on that side can see it
// (SimWorld.teamDetects). The three Murlocs asleep beside it were never swung at.
//
// What is pinned: an AI aims only at what its side can see (`AiPlayer.detects`), the camp dies
// promptly, and a camp with NOTHING left to see is left at once rather than stood in.
//
// The units and abilities are the install's own rows; the party and the timings are ours.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld, weaponsFromDef, CREEP_CAMP_ACQUIRE_RANGE } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { loadAbilityRegistry, KNOWN_ABILITIES } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry } = require(join(REPO, ".sim-build", "src", "data", "units.js"));
const { MELEE_INSANE } = require(join(REPO, ".sim-build", "src", "ai", "ids.js")); // the rung that focus-fires
const { ComputerPlusAi } = require(join(REPO, ".sim-build", "src", "ai", "plus", "index.js"));

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(join(EXTRACT, "Units", "AbilityData.slk"))) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
const vfs = {
  label: "ExtractedData",
  rawBytes(p) {
    let dir = EXTRACT;
    for (const part of p.split("\\")) {
      const hit = fs.readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase());
      if (!hit) return null;
      dir = join(dir, hit);
    }
    return new Uint8Array(fs.readFileSync(dir));
  },
  exists: () => false,
  list: () => [],
};
const ABILITIES = loadAbilityRegistry(vfs);
const UNITS = loadUnitRegistry(vfs);

let failed = 0;
function check(what, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${want}, got ${got}`);
}

const SIZE = 400;
// On the same 32-unit lattice as the real camp's centre, so its posts snap to the same places.
const CAMP = { x: 4992, y: 5048 };

let nextId = 1;
function spawn(w, typeId, x, y, owner) {
  const def = UNITS.get(typeId);
  const abilities = [];
  for (const id of def.abilities) {
    const a = ABILITIES.get(id);
    if (a && KNOWN_ABILITIES[a.code]) abilities.push({ id, code: a.code, level: 1, cooldownLeft: 0, autocastOn: false });
  }
  return w.add(
    {
      id: nextId++, owner, team: owner, race: def.race, typeId: def.id, x, y, facing: 0,
      speed: def.speed, turnRate: def.turnRate, radius: def.collision || 16, flying: false, flyHeight: 0,
      sightDay: def.sightDay || 1400, sightNight: def.sightNight || 800,
      hp: def.hitPoints, maxHp: def.hitPoints, mana: def.mana, maxMana: def.mana,
      armor: def.armor, armorType: def.armorType, weapons: weaponsFromDef(def),
      castPoint: def.castPoint, castBackswing: def.castBackswing, targetedAs: "ground", moveType: "foot",
      worker: null, depotGold: false, depotLumber: false,
    },
    null,
    { abilities, level: def.level, isPeon: false },
  );
}
function creep(w, typeId, x, y) {
  const c = spawn(w, typeId, x, y, -1);
  c.isCreep = true;
  c.guardX = c.x;
  c.guardY = c.y;
  c.guardFacing = c.facing;
  // "Camp", the editor's acquisition setting, which is what this camp is placed with — it is why
  // a melded creep lies there while an army walks right up to it (docs/creeps.md).
  c.aggroRange = CREEP_CAMP_ACQUIRE_RANGE;
  c.canSleep = true; // it is night: everything in the camp but the Nightcrawler is asleep
  return c;
}

/** A hero and five Footmen at the end of their march (inside `MARCH_DIRECT`, 900, where the walk
 *  becomes a fight and before anything in the camp has noticed them), at night, sent at the camp
 *  as `creepGo` does. */
function run(creeps, seconds) {
  const grid = new PathingGrid({ width: SIZE, height: SIZE, flags: new Uint8Array(SIZE * SIZE) }, [0, 0]);
  const world = new SimWorld(grid, 1, ABILITIES, undefined, UNITS);
  world.timeOfDay = 21;
  const camp = creeps.map(([id, dx, dy]) => creep(world, id, CAMP.x + dx, CAMP.y + dy));
  for (let i = 0; i < 80; i++) world.tick(0.05); // …the meld's wind-up and its 1.5 s fade

  const unseen = [];
  const host = {
    world, registry: UNITS, abilities: ABILITIES, items: { get: () => undefined }, upgrades: {},
    tech: { get: () => undefined, trains: () => [], builds: () => [], requirements: () => [], produces: () => false },
    coAllied: (a, b) => a === b, visible: () => true, startLocations: () => [], playerColor: (p) => p,
    playerRace: () => "human", foodCeiling: () => 100, say: () => {}, leave: () => {}, footprintOf: () => null,
    creepCamps: () => [{ ...CAMP, level: 12, members: camp.map((c) => c.id) }],
    execute: (_p, cmd) => {
      if (cmd.c !== "order") return false;
      const o = cmd.order;
      if (o.kind === "attack") {
        const t = world.units.get(o.targetId);
        if (t?.invisible && !world.teamDetects(0, t.x, t.y, t)) unseen.push(t.typeId);
        return world.issueAttack(cmd.unitId, o.targetId, false, true);
      }
      if (o.kind === "attackmove") return world.issueAttackMove(cmd.unitId, o.x, o.y), true;
      if (o.kind === "move") return world.issueMove(cmd.unitId, o.x, o.y), true;
      if (o.kind === "stop") return world.issueStop(cmd.unitId), true;
      return false;
    },
  };
  const plus = new ComputerPlusAi(host);
  plus.add(0, "human", MELEE_INSANE, 800, 800, 7);
  const b = plus.brains[0];
  const hero = spawn(world, "Hpal", CAMP.x - 700, CAMP.y, 0);
  hero.isHero = true;
  hero.level = 3;
  const army = [hero];
  for (let i = 0; i < 5; i++) army.push(spawn(world, "hfoo", CAMP.x - 700 - 80 * (i % 2), CAMP.y - 160 + i * 80, 0));
  for (const u of army) b.squad.add(u.id);
  plus.creepGo(b, { ...CAMP, level: 12 });

  let firstBlow = -1;
  let ended = -1;
  let period = 0;
  const full = camp.reduce((n, c) => n + c.maxHp, 0);
  for (let t = 0; t < seconds && ended < 0; t += 0.05) {
    world.timeOfDay = 21; // held: dawn would answer the question for it
    b.clock += 0.05;
    b.ordersThisStep = 0;
    if ((period += 0.05) >= b.profile.armyPeriod) {
      period = 0;
      plus.attacking(b);
      if (b.mode !== "attacking") ended = t;
    }
    world.tick(0.05);
    if (firstBlow < 0 && camp.reduce((n, c) => n + Math.max(0, c.hp), 0) < full) firstBlow = t;
  }
  return { b, camp, unseen, firstBlow, ended, standing: camp.filter((c) => c.hp > 0).length };
}

console.log("a melded Nightcrawler does not stop the army fighting its camp");
{
  // The Echo Isles camp, post for post.
  const r = run([["nmrm", 0, 72], ["nmrl", 0, -88], ["nmrr", 192, 8], ["nmrr", -192, 8]], 90);
  check("no order was aimed at a creep nobody can see", r.unseen.join(), "");
  check("the first blow lands within ten seconds of setting off", r.firstBlow >= 0 && r.firstBlow < 10, true);
  check("the whole camp is killed, the Nightcrawler too", r.standing, 0);
  check("…and the run ends as a cleared camp", r.b.mode, "massing");
}

console.log("\na camp with nothing left to see is left at once");
{
  const r = run([["nmrm", 0, 0]], 30);
  check("nothing was aimed at it", r.unseen.join(), "");
  check("the run ends on arrival, not at the stall watchdog's 20 s", r.ended >= 0 && r.ended < 10, true);
  check("…on to the next thing rather than home", r.b.mode, "massing");
  check("…and the camp is not handed straight back", r.b.shunned.length, 1);
}

console.log(failed ? `\n${failed} FAILED\n` : "\nall ok\n");
process.exit(failed ? 1 : 0);
