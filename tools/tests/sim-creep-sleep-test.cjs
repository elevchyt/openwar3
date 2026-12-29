// Headless check that a creep camp GOES TO SLEEP after dark.
//
// Reported as "creeps that should sleep during the night are not sleeping", with the developer
// pointing at the data field that decides it. The field is real and is read: `Units\UnitData.slk`
// `canSleep` (a Gnoll 1, a Murloc 1, a Golem 0) → `UnitDef.canSleep` → `SimUnit.canSleep`, set
// when a map-placed Neutral Hostile is seeded (`RtsController`) or a script makes one
// (`createScriptUnit`). What was missing was any way for a player to SEE it happen — the Zzz
// (`[ACsp] Casterart`, mapViewer.collectSleepFx) — but the sleep itself has to keep working, and
// nothing asked. So this file asks.
//
// The rule (SimWorld.tickCreep): a creep with `canSleep` dozes off at night while it is IDLE at
// its guard post and its camp is quiet. Asleep it acquires nobody — which is what lets an army
// walk past a camp in the dark. What ends the nap is DAWN or COMBAT, and combat only:
// proximity does not wake a creep (reported as "sleeping creeps wake up when a unit simply
// walks near them" — we used to rouse one to any hostile within 200, which is well inside its
// aggro range, so "woken" meant "charging"). Being struck wakes it (`provoke`), and so does a
// camp-mate's fight — which is how the members of a camp that do NOT sleep (`cansleep=0`, the
// Mud Golem) act as the eyes of the ones that do.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld, jassOwnerOf } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failed = 0;
function check(what, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${want}, got ${got}`);
}

const W = 160, H = 160;
/** A melee weapon, because a creep with nothing in hand notices nobody: `nearestEnemy` — which
 *  is what wakes a sleeper — asks `canAttack` first, and a weaponless unit fails it. */
const WEAPON = () => ({
  enabled: true, targets: ["ground", "air", "structure"], ranged: false,
  damage: 12, baseDamage: 12, dice: 1, baseDice: 1, sides: 6,
  cooldown: 1.2, baseCooldown: 1.2, range: 90, baseRange: 90, rangeBuffer: 250,
  damagePoint: 0.4, baseDamagePoint: 0.4, backswing: 0.3, baseBackswing: 0.3,
  spillDist: 0, spillRadius: 0, baseSpillDist: 0, baseSpillRadius: 0, damageLoss: 0,
  acquire: 500, attackType: "normal", missileArt: "", missileSpeed: 0,
  launchX: 0, launchY: 0, launchZ: 0, impactZ: 0,
});

/** One Neutral Hostile creep guarding where it stands. `canSleep` is the field. */
function addCreep(world, id, x, y, canSleep) {
  const c = world.add(
    {
      id, owner: -1, team: -1, race: "", typeId: "ngno", x, y, facing: 0,
      speed: 270, turnRate: 0.5, radius: 16, flying: false, flyHeight: 0,
      sightDay: 1400, sightNight: 800, hp: 500, maxHp: 500, mana: 0, maxMana: 0,
      armor: 0, armorType: "medium", weapons: [WEAPON()], oldWeapons: [WEAPON()],
      castPoint: 0, castBackswing: 0, targetedAs: "ground", moveType: "foot",
      worker: null, depotGold: false, depotLumber: false,
    },
    null,
    { level: 2 },
  );
  // What RtsController does for every map-placed Neutral Hostile: guard the ground it was put
  // on, and carry its type's own sleep flag.
  c.isCreep = true;
  c.guardX = c.x;
  c.guardY = c.y;
  c.guardFacing = c.facing;
  c.canSleep = canSleep;
  c.aggroRange = c.weapon.acquire; // no per-placed targetAcquisition here, so the weapon's
  return c;
}

/** A world with one such creep in it. */
function camp(canSleep) {
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  const world = new SimWorld(grid, 1);
  return { world, creep: addCreep(world, 1, 1500, 1500, canSleep) };
}

/** A player unit `gap` units from the camp — the thing a sleeping creep may or may not notice. */
function intruder(world, creep, gap) {
  return world.add(
    {
      id: 2, owner: 0, team: 0, race: "human", typeId: "hfoo", x: creep.x + gap, y: creep.y, facing: 0,
      speed: 270, turnRate: 0.5, radius: 16, flying: false, flyHeight: 0,
      sightDay: 1400, sightNight: 800, hp: 420, maxHp: 420, mana: 0, maxMana: 0,
      armor: 2, armorType: "medium", weapons: [WEAPON()], oldWeapons: [WEAPON()],
      castPoint: 0, castBackswing: 0, targetedAs: "ground", moveType: "foot",
      worker: null, depotGold: false, depotLumber: false,
    },
    null,
    {},
  );
}

const run = (world, seconds) => {
  for (let i = 0; i < seconds * 20; i++) world.tick(0.05);
};
const NIGHT = 21;
const DAY = 10;

console.log("the data field decides it");
{
  const { world, creep } = camp(true);
  world.timeOfDay = NIGHT;
  run(world, 1);
  check("a creep whose row says canSleep dozes at night", creep.asleep, true);
}
{
  const { world, creep } = camp(false);
  world.timeOfDay = NIGHT;
  run(world, 1);
  check("…and one whose row says it does not, does not", creep.asleep, false);
}

console.log("\ndawn wakes it");
{
  const { world, creep } = camp(true);
  world.timeOfDay = NIGHT;
  run(world, 1);
  world.timeOfDay = DAY;
  run(world, 1);
  check("daylight ends the nap", creep.asleep, false);
}

console.log("\nwalking past does NOT");
{
  const { world, creep } = camp(true);
  world.timeOfDay = NIGHT;
  run(world, 1);
  intruder(world, creep, 600);
  run(world, 1);
  check("an army can slip past the camp at a distance", creep.asleep, true);
  check("…and the sleeping creep has acquired nobody", creep.targetId, null);
}
{
  const { world, creep } = camp(true);
  world.timeOfDay = NIGHT;
  run(world, 1);
  intruder(world, creep, 120); // right on top of it — well inside its 500 aggro range
  run(world, 2);
  check("…and can walk right through it, so long as nobody swings", creep.asleep, true);
  check("…still having acquired nobody", creep.targetId, null);
}

console.log("\na blow does");
{
  const { world, creep } = camp(true);
  world.timeOfDay = NIGHT;
  run(world, 1);
  const foot = intruder(world, creep, 120);
  world.issueAttack(foot.id, creep.id, false, true); // the player clicked Attack on the sleeper
  run(world, 3);
  check("being struck ends the nap", creep.asleep, false);
  check("…and the woken creep fights back", creep.targetId, foot.id);
}

console.log("\nan attack ORDERED on it does not, until it lands");
{
  // Reported as "sleeping creeps wake up when targeted, before being actually attacked": the
  // camp's calm (campQuiet) counted a unit that merely held an attack order on it.
  const { world, creep } = camp(true);
  const mate = addCreep(world, 3, creep.x + 150, creep.y, true);
  world.timeOfDay = NIGHT;
  run(world, 1);
  const foot = intruder(world, creep, 900);
  world.issueAttack(foot.id, creep.id, false, true);
  const full = creep.hp;
  let early = 0, struck = false;
  for (let i = 0; i < 20 * 12 && !struck; i++) {
    world.tick(0.05);
    struck = creep.hp < full;
    if (!struck && (!creep.asleep || !mate.asleep)) early++;
  }
  check("the blow lands", struck, true);
  check("…and nobody in the camp was up before it did", early, 0);
  run(world, 0.2);
  check("…which wakes the one it hit", creep.asleep, false);
  run(world, 1);
  check("…and its camp", mate.asleep, false);
}

console.log("\n…and so does a camp-mate that never sleeps");
{
  // A mixed camp: a Golem (`cansleep=0`) beside a sleeper, guard posts inside
  // CreepCallForHelp (600) of each other so they are camp-mates.
  const { world, creep } = camp(true);
  const golem = addCreep(world, 3, creep.x + 200, creep.y, false);
  world.timeOfDay = NIGHT;
  run(world, 1);
  check("the sleeper naps beside the wakeful Golem", creep.asleep, true);
  check("…and the Golem does not", golem.asleep, false);
  // Inside the Golem's own 500 aggro range, and it is awake to use it.
  intruder(world, golem, 300);
  run(world, 2);
  check("the Golem engages", golem.order, "attack");
  check("…and its fight wakes the whole camp", creep.asleep, false);
  check("…which joins it", creep.order, "attack");
}

console.log("\nit does not doze off in the middle of a fight");
{
  // A ground-only camp shot by a flyer it cannot answer: every blow woke it (provoke) and the
  // very next tick put it back to sleep, because the only "is the camp fighting" test was a
  // camp-mate on an enemy it could itself fight (SimWorld.campQuiet).
  const { world, creep } = camp(true);
  creep.weapon.targets = ["ground", "structure"];
  const mate = addCreep(world, 3, creep.x + 150, creep.y, true);
  mate.weapon.targets = ["ground", "structure"];
  world.timeOfDay = NIGHT;
  run(world, 1);
  check("the camp is asleep before the flyer arrives", creep.asleep && mate.asleep, true);
  const gry = intruder(world, creep, 250);
  gry.flying = true;
  gry.flyHeight = 200;
  gry.targetedAs = "air";
  world.issueAttack(gry.id, creep.id, false, true);
  let napped = 0;
  for (let i = 0; i < 20 * 8; i++) {
    world.tick(0.05);
    creep.hp = creep.maxHp; // watch the fight, not the funeral
    if (i > 40 && (creep.asleep || mate.asleep)) napped++;
  }
  check("…and nobody in it naps while it is being shot", napped, 0);
  world.issueMove(gry.id, gry.x + 3000, gry.y); // the flyer leaves
  run(world, 1.5);
  check("…still awake right after the last blow", creep.asleep, false);
  run(world, 4); // CREEP_SLEEP_CALM (3 s) of calm
  check("…and back asleep once the camp has been quiet a while", creep.asleep && mate.asleep, true);
}

console.log("\nthe script natives: UnitWakeUp, UnitAddSleep (SimWorld.wakeUnit / setCanSleep)");
{
  // UnitWakeUp wakes ONE creep — not its camp — and gives it no target: awake, not coming.
  const { world, creep } = camp(true);
  const mate = addCreep(world, 3, creep.x + 150, creep.y, true);
  world.timeOfDay = NIGHT;
  run(world, 1);
  check("the camp is asleep", creep.asleep && mate.asleep, true);
  world.wakeUnit(creep.id);
  check("UnitWakeUp wakes it at once", creep.asleep, false);
  run(world, 1);
  check("…and it stays up past the next tick (CREEP_SLEEP_CALM)", creep.asleep, false);
  check("…without rousing its camp-mate", mate.asleep, true);
  check("…or being given anybody to fight", creep.targetId, null);
  run(world, 3);
  check("…and, still night and unprovoked, it dozes off again", creep.asleep, true);
}
{
  // UnitAddSleep(false): a sleeper is awake now and stays awake all night.
  const { world, creep } = camp(true);
  world.timeOfDay = NIGHT;
  run(world, 1);
  world.setCanSleep(creep.id, false);
  check("UnitAddSleep(false) clears canSleep", creep.canSleep, false);
  check("…and wakes it at once", creep.asleep, false);
  run(world, 5);
  check("…and it never sleeps again", creep.asleep, false);
  // UnitAddSleep(true) on a `cansleep=0` creep puts it to bed with the rest.
  const golem = addCreep(world, 4, creep.x - 150, creep.y, false);
  world.setCanSleep(golem.id, true);
  run(world, 1);
  check("UnitAddSleep(true) lets a creep whose row says no sleep at night", golem.asleep, true);
}

console.log("\nPLAYER_STATE_NO_CREEP_SLEEP (EnableCreepSleepBJ — SimWorld.setNoCreepSleep)");
{
  // Blizzard.j: EnableCreepSleepBJ(false) = SetPlayerState(Player(PLAYER_NEUTRAL_AGGRESSIVE),
  // PLAYER_STATE_NO_CREEP_SLEEP, 1) and then WakePlayerUnits. The state stops a creep dozing off;
  // the BJ wakes the ones already asleep itself, so the state alone does not.
  const { world, creep } = camp(true);
  const hostile = jassOwnerOf(creep); // Player(PLAYER_NEUTRAL_AGGRESSIVE), as the script names it
  world.setNoCreepSleep(hostile, true);
  check("the flag reads back", world.creepSleepDisabled(hostile), true);
  world.timeOfDay = NIGHT;
  run(world, 5);
  check("with creep sleep disabled, a canSleep creep stays up all night", creep.asleep, false);
  world.setNoCreepSleep(hostile, false);
  run(world, 1);
  check("…and enabled again, it dozes off", creep.asleep, true);
  world.setNoCreepSleep(hostile, true);
  run(world, 1);
  check("disabling does not itself wake a sleeper (WakePlayerUnits does)", creep.asleep, true);
  world.wakeUnit(creep.id);
  run(world, 5);
  check("…and once woken it stays up", creep.asleep, false);
  world.setNoCreepSleep(0, true);
  check("the flag is per player", world.creepSleepDisabled(hostile) && !world.creepSleepDisabled(1), true);
}

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
