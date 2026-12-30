// Headless checks on how a CREEP CAMP picks its fights and its targets — the rules every
// creeping guide teaches, with the install's own rows. Each block quotes its source; the sim
// code it exercises (SimWorld.threatTier / creepScore / bestCreepTarget / tickCreep) quotes
// the same lines. docs/creeps.md is the index.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld, weaponsFromDef, CREEP_CAMP_ACQUIRE_RANGE } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { loadAbilityRegistry, KNOWN_ABILITIES } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry, autoArmed } = require(join(REPO, ".sim-build", "src", "data", "units.js"));
const creeps = require(join(REPO, ".sim-build", "src", "ai", "creeps.js"));
/** The creeps' caster pressing at its first chance: these tests ask WHEN and on WHOM a spell may go.
 *  How long a creep leaves it (CREEP_WAIT) is sim-creep-lab-test.cjs. */
class CreepCaster extends creeps.CreepCaster {
  constructor(w, abilities) {
    super(w, abilities);
    this.eager = true;
  }
}

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(join(EXTRACT, "Units", "AbilityData.slk"))) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
const vfs = {
  label: "ExtractedData",
  rawBytes(p) {
    const parts = p.split("\\");
    let dir = EXTRACT;
    for (const part of parts) {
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

const W = 200, H = 200;
function world(seed = 1) {
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  return new SimWorld(grid, seed, ABILITIES, undefined, UNITS);
}
let nextId = 1;
function spawn(w, typeId, x, y, owner, team, over = {}) {
  const def = UNITS.get(typeId);
  if (!def) throw new Error(`no unit ${typeId}`);
  const abilities = [];
  for (const id of def.abilities) {
    const a = ABILITIES.get(id);
    if (a && KNOWN_ABILITIES[a.code]) abilities.push({ id, code: a.code, level: 1, cooldownLeft: 0, autocastOn: autoArmed(def, id, a.code) });
  }
  const flying = def.moveType === "fly";
  return w.add(
    {
      id: nextId++, owner, team, race: def.race, typeId: def.id, x, y, facing: 0,
      speed: def.speed, turnRate: def.turnRate, radius: def.collision || 16, flying, flyHeight: flying ? 200 : 0,
      sightDay: def.sightDay || 1400, sightNight: def.sightNight || 800,
      hp: def.hitPoints, maxHp: def.hitPoints, mana: def.mana, maxMana: def.mana,
      armor: def.armor, armorType: def.armorType, weapons: weaponsFromDef(def),
      castPoint: def.castPoint, castBackswing: def.castBackswing, targetedAs: flying ? "air" : "ground", moveType: def.moveType,
      worker: null, depotGold: false, depotLumber: false,
    },
    // A structure carries building state — that is what makes it a building to the sim.
    def.isBuilding ? { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: def.goldCost, lumberCost: def.lumberCost, queue: [], rallyX: x, rallyY: y - 200, rallyKind: "none", rallyTargetId: 0, producesUnits: false } : null,
    { abilities, level: def.level, isPeon: def.classification.includes("peon"), ...over },
  );
}
function creep(w, typeId, x, y, aggro) {
  const c = spawn(w, typeId, x, y, -1, -1);
  c.isCreep = true;
  c.guardX = c.x;
  c.guardY = c.y;
  c.guardFacing = c.facing;
  c.aggroRange = aggro ?? c.weapon?.acquire ?? 0;
  c.canSleep = false;
  return c;
}
const footman = (w, x, y) => spawn(w, "hfoo", x, y, 0, 0);
const buffOn = (u, kind) => u.buffs.some((b) => b.kind === kind);
const buffIdOn = (u, id) => u.buffs.some((b) => b.buffId && b.buffId.toLowerCase() === id.toLowerCase());
function run(w, caster, seconds) {
  for (let i = 0; i < seconds * 20; i++) {
    if (caster) caster.tick(0.05);
    w.tick(0.05);
  }
}
/** Hold a unit's health where it is, so a fight can be watched without anybody dying. */
function immortal(...units) {
  return () => { for (const u of units) u.hp = Math.max(u.hp, u.maxHp * 0.5); };
}
function runKeeping(w, caster, seconds, keep) {
  for (let i = 0; i < seconds * 20; i++) {
    if (caster) caster.tick(0.05);
    w.tick(0.05);
    keep();
  }
}

console.log("a Camp creep stirs at 200, a Normal one at its weapon's 500");
{
  // Wowpedia (Creep): "Creeps have a different auto-acquire range which is usually set at a
  // value of 500 or 200. The 200 value is frequently used as this prevents creeps from being
  // immediately hostile from a distance."
  check("the editor's Camp setting is 200", CREEP_CAMP_ACQUIRE_RANGE, 200);
  const w = world();
  const camp = creep(w, "ngno", 1000, 1000, CREEP_CAMP_ACQUIRE_RANGE);
  const f = footman(w, 1350, 1000); // 350 off — inside the Gnoll's own 500, outside Camp's 200
  run(w, null, 3);
  check("a Footman at 350 does not rouse a Camp creep", camp.order, "idle");
  const w2 = world();
  const normal = creep(w2, "ngno", 1000, 1000); // Normal: the Gnoll's acquire, 500
  footman(w2, 1350, 1000);
  run(w2, null, 3);
  check("…and does rouse a Normal one", normal.order, "attack");
}

console.log("\nthe threat ladder: the camp goes for what is ATTACKING it");
{
  // warcraft3.info 176: "Creeps will prioritize to attack units that are a threat to them…
  // issuing an attack with the attacked unit onto one of your other units. Your initial unit
  // will no longer be viewed as a threat and the creeps will therefore change their target."
  const w = world();
  const gnoll = creep(w, "ngno", 1000, 1000);
  const a = footman(w, 1120, 960);
  const b = footman(w, 1120, 1040);
  const decoy = footman(w, 1300, 1300);
  w.issueHold(b.id); // b stands by (an idle Footman would pick the fight up itself)
  w.issueAttack(a.id, gnoll.id, false, true);
  runKeeping(w, null, 3, immortal(gnoll, a, b, decoy));
  check("of two Footmen beside it, the Gnoll turns on the one attacking it", gnoll.targetId, a.id);
  // The guide's trick, to the letter: the attacked unit is told to attack one of its own…
  w.issueAttack(a.id, decoy.id, true, true);
  w.issueAttack(b.id, gnoll.id, false, true); // …and the other takes over the fight
  runKeeping(w, null, 3, immortal(gnoll, a, b, decoy));
  check("…and switches to the other when the roles swap", gnoll.targetId, b.id);
}

console.log("\n…and the drop STICKS past the cancel, which is the whole of how it is played");
{
  // The guide's own sequence: "issue an attack… onto one of your other units", then "let the
  // animation start for just a fraction of a second, then immediately move, issue a stop
  // command (S), or hold position (H) before your unit actually strikes your own target".
  // Read off the LIVE order, the drop lasted exactly as long as the player held the order and
  // the camp walked straight back the moment it was called off — and back it went to the same
  // weak unit, because the unit a camp is chewing on is the closest thing to it and the
  // half-second re-pick took the nearest of a rung. Both halves are fixed: the drop is
  // REMEMBERED (SimUnit.aggroDropped) and a re-pick is an UPGRADE, a strictly higher rung.
  const w = world();
  const gnoll = creep(w, "ngno", 1000, 1000);
  const a = footman(w, 1100, 1000); // the one being hit — and the NEAREST thing to the camp
  const b = footman(w, 1340, 1000); // further off, and never attacks: an ordinary armed unit
  const decoy = footman(w, 2600, 2600); // …and one right out of it, to point the trick at
  const keep = immortal(gnoll, a, b, decoy);
  w.issueHold(b.id);
  w.issueHold(decoy.id); // an idle Footman within reach would rally to the fight by itself
  w.issueAttack(a.id, gnoll.id, false, true);
  runKeeping(w, null, 3, keep);
  check("the Gnoll is on the Footman hitting it", gnoll.targetId, a.id);

  w.issueAttack(a.id, decoy.id, true, true); // A + click on one of our own
  runKeeping(w, null, 0.2, keep); // "let the animation start for a fraction of a second…"
  w.stop(a.id); // "…then immediately move, issue a stop command (S), or hold position (H)"
  runKeeping(w, null, 4, keep);
  check("the camp has changed target", gnoll.targetId, b.id);
  check("…to the one that never touched it", gnoll.targetId !== a.id, true);
  runKeeping(w, null, 6, keep);
  check("…and it does NOT come back, though the tricked unit is nearer", gnoll.targetId, b.id);
  check("…which is what the drop being remembered means", a.aggroDropped, true);

  // Sending it back in by hand is what ends the drop — a deliberate attack order, never a
  // swing the unit took by itself (see issueAttack). It is a threat again, but the camp is
  // FOCUSING the Footman it moved onto, and walking back in is not a trick (issue #171).
  w.issueAttack(a.id, gnoll.id, false, true);
  runKeeping(w, null, 4, keep);
  check("ordered back onto the camp, it is a threat again", a.aggroDropped, false);
  check("…but the camp stays on the Footman it is focusing", gnoll.targetId, b.id);
}

console.log("\n…and it is a thing of ONE fight: the trick does not hide a unit from the next camp");
{
  const tricked = () => {
    const w = world();
    const gnoll = creep(w, "ngno", 1000, 1000);
    const a = footman(w, 1100, 1000), decoy = footman(w, 1180, 960);
    w.issueHold(decoy.id);
    const keep = immortal(gnoll, a, decoy);
    w.issueAttack(a.id, gnoll.id, false, true);
    runKeeping(w, null, 2, keep);
    w.issueAttack(a.id, decoy.id, true, true);
    runKeeping(w, null, 0.2, keep);
    w.stop(a.id);
    return { w, a };
  };
  const one = tricked();
  one.w.issueAttackMove(one.a.id, 3000, 1000);
  check("an attack-move makes it a threat again, as an attack order does", one.a.aggroDropped, false);
  // Walked up under a plain Move, beside a Footman a little further off: the nearer of the two.
  const two = tricked();
  const next = creep(two.w, "ngno", 4000, 4000);
  two.a.x = 4300; two.a.y = 4000;
  footman(two.w, 4000, 4400);
  two.w.issueHold(two.a.id);
  runKeeping(two.w, null, 1.5, immortal(next, two.a));
  check("a camp at rest goes for it like for anybody", next.targetId, two.a.id);
}

console.log("\na camp FOCUSING somebody is not pulled off by a unit walking back in (issue #171)");
{
  // Maintainer, against the real client: "once creeps are focusing (attacking) someone, they
  // don't change their target (except if target goes out of range of the camp chase range or
  // some trick is performed". The hurt Footman is pulled out, the camp turns on the tank — and
  // when the hurt one walks back in and hits the camp, the camp stays on the tank, however the
  // tank is being microed.
  const scenario = (micro, ox = 0, oy = 0) => {
    const w = world();
    const cs = [creep(w, "ngno", 1000, 1000), creep(w, "ngno", 1100, 1000), creep(w, "ngno", 1050, 1100)];
    const tank = footman(w, 1050 + ox, 850 + oy);
    const hurt = footman(w, 950, 850);
    tank.hp = tank.maxHp = 5000;
    const keep = () => { for (const c of cs) c.hp = c.maxHp; tank.hp = tank.maxHp; hurt.hp = Math.max(hurt.hp, 60); };
    w.issueAttack(hurt.id, cs[1].id, false, true);
    runKeeping(w, null, 3, keep);
    w.issueMove(hurt.id, 300, 300); // pulled out of the fight…
    w.issueAttack(tank.id, cs[0].id, false, true);
    runKeeping(w, null, 6, keep);
    const before = cs.filter((c) => c.targetId === tank.id).length;
    w.issueAttack(hurt.id, cs[0].id, false, true); // …and sent back in
    let stolen = 0;
    for (let i = 0; i < 8 * 20; i++) {
      micro(w, tank, cs, i);
      w.tick(0.05);
      keep();
      stolen = Math.max(stolen, cs.filter((c) => c.targetId === hurt.id).length);
    }
    return { before, stolen };
  };
  const still = scenario(() => {});
  check("the hurt Footman pulled out, the camp turns on the tank", still.before, 3);
  check("…and walking back in steals none of it", still.stolen, 0);
  // The micro that used to give it away: a step back and in again (the tank reads as "armed"
  // rather than "attacking us" for the step, and its body is shoved into a creep's). Always to
  // the same spot, inside the camp — a tank walked OUT of it is a focus the camp may drop.
  const kite = (w, tank, cs, i) => {
    if (i % 40 === 0) w.issueMove(tank.id, 1050, 760);
    else if (i % 40 === 15) w.issueAttack(tank.id, cs[0].id, false, true);
  };
  // From several spots, because how long the step leaves a creep out of reach turns on where they
  // all stand: a creep its own camp-mates wall off from the tank may still let it go (CREEP_LETS_GO),
  // about one scene in fourteen.
  let lost = 0;
  for (const ox of [-20, -10, 0, 10, 20]) for (const oy of [-20, 0, 20]) if (scenario(kite, ox, oy).stolen) lost++;
  check("…nor while the tank steps back and in again, in 13 scenes of 15 or more", lost <= 2, true);
  const held = scenario((w, tank, cs, i) => { if (i === 0) w.issueHold(tank.id); });
  check("…nor while the tank is on Hold Position", held.stolen, 0);
}

console.log("\na summon is worth hitting even when it is not fighting");
{
  // 176: "Creeps tend to prioritize summoned units with attacks (not spells like Purge) even
  // though they are not a threat, so the Water Elemental will soak up damage".
  const w = world();
  const gnoll = creep(w, "ngno", 1000, 1000);
  const f = footman(w, 1120, 960);
  const ele = spawn(w, "hwat", 1120, 1040, 0, 0);
  ele.isSummon = true;
  w.issueHold(ele.id); // "use the move-command and click a creep": there, and not attacking
  w.issueAttack(f.id, gnoll.id, false, true);
  runKeeping(w, null, 3, immortal(gnoll, f, ele));
  check("the Gnoll takes the idle Water Elemental over the Footman hitting it", gnoll.targetId, ele.id);
}

console.log("\na level 7+ creep goes for the lowest hit points in reach");
{
  // warcraft-gym: "Creeps lvl 7 or over always attack the lowest hitpoint unit in reach."
  // The Ogre Lord (`nogl`) is level 7.
  const w = world();
  const lord = creep(w, "nogl", 1000, 1000);
  check("the Ogre Lord is level 7", lord.level, 7);
  const healthy = footman(w, 1090, 970);
  const hurt = footman(w, 1090, 1030);
  hurt.hp = 120;
  w.issueAttack(healthy.id, lord.id, false, true); // the healthy one is the "threat"
  runKeeping(w, null, 3, () => { lord.hp = lord.maxHp; healthy.hp = healthy.maxHp; hurt.hp = 120; });
  check("…and it swings at the wounded Footman rather than the one attacking it", lord.targetId, hurt.id);
  const w2 = world();
  const gnoll = creep(w2, "ngno", 1000, 1000);
  const h2 = footman(w2, 1090, 970);
  const hurt2 = footman(w2, 1090, 1030);
  hurt2.hp = 120;
  w2.issueAttack(h2.id, gnoll.id, false, true);
  runKeeping(w2, null, 3, () => { gnoll.hp = gnoll.maxHp; h2.hp = h2.maxHp; hurt2.hp = 120; });
  check("a level 1 Gnoll in the same spot keeps to the ladder: the attacker", gnoll.targetId, h2.id);
}

console.log("\na resting camp ignores a flyer passing over, not one that stops");
{
  // Patch 1.10: "Creeps that are not in combat now ignore flying units… if you move flying
  // units around using 'move' instead of 'attack move', creeps will generally not attack them."
  // Wowpedia: "unless the unit stops directly above the creep camp".
  const w = world();
  const harpy = creep(w, "nhar", 1000, 1000); // ranged, hits air
  const gry = spawn(w, "hgry", 1300, 1000, 0, 0);
  check("the Gryphon is a flyer", gry.flying, true);
  w.issueMove(gry.id, 700, 1000); // straight over the harpy
  run(w, null, 1.5);
  check("the Harpy lets a moving Gryphon pass", harpy.order, "idle");
  run(w, null, 6);
  w.issueMove(gry.id, 1000, 1150);
  run(w, null, 6); // it arrives and stops over the camp
  check("…and turns on it once it has stopped overhead", harpy.targetId, gry.id);
}

console.log("\na poisoner spreads itself around before fighting like the rest");
{
  // Wowpedia: "Any creeps with the passive Envenomed Weapons or Slow Poison will prioritize
  // applying the status onto all hostile units in range before following normal creep
  // aggression"; 176: "they'll try to attack all your units once."
  const w = world();
  const nc = creep(w, "nmrm", 1000, 1000);
  const a = footman(w, 1100, 960);
  const b = footman(w, 1100, 1040);
  const c = footman(w, 1100, 1120);
  w.issueAttack(a.id, nc.id, false, true);
  runKeeping(w, null, 12, immortal(nc, a, b, c));
  check("all three Footmen carry the Nightcrawler's poison", [a, b, c].every((f) => f.buffs.some((x) => x.kind === "dot" && x.sourceId === nc.id)), true);
}

console.log("\na creep breaks off a tower below 60% of its own health");
{
  // Wowpedia: "They are very aggressive with buildings, but will retreat from defensive
  // towers if they fall below 60% health."
  const w = world();
  const gnoll = creep(w, "ngno", 1000, 1000);
  const tower = spawn(w, "hgtw", 1500, 1000, 0, 0);
  w.issueAttack(gnoll.id, tower.id);
  run(w, null, 3);
  check("the Gnoll is on the Guard Tower", gnoll.targetId, tower.id);
  gnoll.hp = gnoll.maxHp * 0.5;
  run(w, null, 1);
  check("…and leaves it once under 60%", gnoll.returning, true);
  run(w, null, 3);
  check("…walking home under its fire rather than turning back on it", gnoll.returning || gnoll.order !== "attack", true);
}

console.log("\nHurl Boulder and Slam exist, under their own codes");
{
  const w = world();
  const caster = new CreepCaster(w, ABILITIES);
  const golem = creep(w, "ngst", 1000, 1000); // Rock Golem: `ACtb`
  const f = footman(w, 1400, 1000);
  let stunned = false; // `Dur1` is 2 s — watch for it rather than look afterwards
  runKeeping(w, caster, 6, () => { immortal(golem, f)(); stunned ||= buffIdOn(f, "BPSE"); });
  check("the Rock Golem's boulder stuns the Footman (`BPSE`)", stunned, true);
  const w2 = world();
  const caster2 = new CreepCaster(w2, ABILITIES);
  const granite = creep(w2, "nggr", 1000, 1000); // Granite Golem: `ACtb` + `ACtc`
  const fs3 = [footman(w2, 1100, 960), footman(w2, 1100, 1000), footman(w2, 1100, 1040)];
  for (const x of fs3) w2.issueAttack(x.id, granite.id, false, true);
  let slammed = false;
  runKeeping(w2, caster2, 8, () => { immortal(granite, ...fs3)(); slammed ||= fs3.some((x) => buffIdOn(x, "BCtc")); });
  check("three Footmen at the Granite Golem's feet are Slammed (`BCtc`)", slammed, true);
}

console.log("\nLightning Shield wants a crowd");
{
  // 176: "it will cast Lightning Shield on any unit that is touching at least two of your
  // other units." `[ACls] Area1` is 160.
  const w = world();
  const caster = new CreepCaster(w, ABILITIES);
  const wiz = creep(w, "nwzg", 1000, 1000);
  const lone = footman(w, 1500, 1000);
  w.issueAttack(lone.id, wiz.id, false, true);
  runKeeping(w, caster, 6, immortal(wiz, lone));
  check("a lone Footman is not shielded", buffIdOn(lone, "Blsh"), false);
  const w2 = world();
  const caster2 = new CreepCaster(w2, ABILITIES);
  const wiz2 = creep(w2, "nwzg", 1000, 1000);
  // …"when the Renegade Wizard is attacked from AFAR": a Rifleman shooting from the middle of
  // the three, the Footmen holding. Three Footmen WALKING up to it would end touching the
  // wizard, and it never shields a unit whose neighbour is its own side (casting.ts `spares`).
  const trio = [footman(w2, 1400, 970), spawn(w2, "hrif", 1400, 1000, 0, 0), footman(w2, 1400, 1030)];
  w2.issueHold(trio[0].id);
  w2.issueHold(trio[2].id);
  w2.issueAttack(trio[1].id, wiz2.id, false, true);
  runKeeping(w2, caster2, 6, immortal(wiz2, ...trio));
  check("one touching two others is", trio.some((x) => buffIdOn(x, "Blsh")), true);
}

console.log("\nthe Lightning Shield trick on an Ancient of War creep (Amazonia), start to finish");
{
  // Ark's Amazonia AoW guide, 1:33-2:40: a Renegade Wizard and two Rogues; an Ancient on its
  // feet, an Archer in the middle and a Wisp. The Archer shoots the wizard, is shielded, and
  // walks into the camp. The wizard's mana bar shows what it pressed: the shield, the second
  // shield 13 s later, and no Purge (`[nwzg] abilList` = ACpu,ACls, so Purge is the first slot).
  const setUp = () => {
    const w = world();
    const caster = new CreepCaster(w, ABILITIES);
    const wiz = creep(w, "nwzg", 3000, 3000, CREEP_CAMP_ACQUIRE_RANGE);
    const rogues = [creep(w, "nrog", 2900, 2960, CREEP_CAMP_ACQUIRE_RANGE), creep(w, "nrog", 3110, 2960, CREEP_CAMP_ACQUIRE_RANGE)];
    const aow = spawn(w, "eaom", 2960, 2530, 0, 0);
    w.toggleRoot(aow);
    run(w, null, 3);
    w.issueHold(aow.id);
    const archer = spawn(w, "earc", 2760, 2500, 0, 0);
    const wisp = spawn(w, "ewsp", 2690, 2430, 0, 0);
    const casts = [];
    const issue = w.issueCast.bind(w);
    w.issueCast = (id, code, targetId, ...rest) => {
      const ok = issue(id, code, targetId, ...rest);
      if (ok && id === wiz.id) casts.push(`${code}:${w.units.get(targetId)?.typeId}`);
      return ok;
    };
    return { w, caster, wiz, rogues, aow, archer, wisp, casts };
  };
  const s = setUp();
  s.w.issueAttack(s.archer.id, s.wiz.id, false, true);
  for (let i = 0; i < 20 * 5 && !buffIdOn(s.archer, "Blsh"); i++) run(s.w, s.caster, 0.05);
  check("the first thing the wizard casts is the shield, on the Archer in the middle", s.casts.join(), "Alsh:earc");
  s.w.issueMove(s.archer.id, 3010, 2760);
  const before = s.rogues.map((r) => r.hp);
  let kept = 0;
  for (let i = 0; i < 10 * 20; i++) { run(s.w, s.caster, 0.05); if (buffIdOn(s.archer, "Blsh")) kept++; }
  check("ten seconds on she still wears it", kept, 200);
  check("…no Purge has been pressed, on her or the Wisp", s.casts.some((c) => c.startsWith("Aprg")), false);
  check("…both Rogues are burnt", s.rogues.every((r, i) => r.hp < before[i]), true);
  check("…and they are still on the Ancient", s.rogues.every((r) => r.targetId === s.aow.id), true);

  // The other half of Purge's rule: 176, "summon a Water Elemental and use the move-command and
  // click a creep and then attack the creeps with the rest of your army… The creep will then
  // use Purge on one of your other units."
  const purged = (elementalAttacks, seed = 1) => {
    const w = world(seed);
    const caster = new creeps.CreepCaster(w, ABILITIES); // answering blows, as in a match
    const wiz = creep(w, "nwzg", 1000, 1000);
    const elemental = spawn(w, "hwat", 1300, 1000, 0, 0);
    elemental.isSummon = true;
    const man = footman(w, 1090, 1000);
    if (elementalAttacks) w.issueAttack(elemental.id, wiz.id, false, true);
    else w.issueFollow(elemental.id, wiz.id); // "use the move-command and click a creep"
    w.issueAttack(man.id, wiz.id, false, true);
    for (let i = 0; i < 20 * 20; i++) {
      runKeeping(w, caster, 0.05, immortal(wiz, man, elemental));
      if (buffIdOn(elemental, "Bprg")) return "elemental";
      if (buffIdOn(man, "Bprg")) return "footman";
    }
    return "nobody";
  };
  check("a Water Elemental that is not attacking is passed over: the Footman is purged", purged(false), "footman");
  // One that IS attacking is as good a target as the Footman: a Purge answers whichever of them struck
  // (creeps.ts CREEP_ANSWERS).
  const ids = nextId;
  const on = Array.from({ length: 40 }, (_, i) => purged(true, 1e6 + i * 7654321));
  nextId = ids + 3; // the ids one run uses: the checks below were written against them
  const onElemental = on.filter((x) => x === "elemental").length;
  check("one that IS attacking is purged too, about as often as the Footman beside the wizard (" + onElemental + " of 40)", onElemental >= 8 && onElemental <= 32, true);
}

console.log("\nevery creep in a fight speaks for its camp, not only the one that started it");
{
  // Battle.net creep basics: "a creep camp acts as one unit; attack one and they all attack."
  // Only the ORIGINATOR used to anchor the camp (SimWorld.campFightAnchor) — and when one creep
  // pulls a camp, everybody else in the fight is a helper — so once it stopped fighting, the
  // camp's fight was invisible to its own members.
  const w = world();
  const x = creep(w, "ngno", 1000, 1000, CREEP_CAMP_ACQUIRE_RANGE);
  const y = creep(w, "ngno", 1150, 1000, CREEP_CAMP_ACQUIRE_RANGE);
  const z = creep(w, "ngno", 1300, 1000, CREEP_CAMP_ACQUIRE_RANGE);
  const f1 = footman(w, 1000, 800); // inside x's 200 only
  w.issueHold(f1.id);
  runKeeping(w, null, 2, immortal(y, z, f1));
  check("x pulled the camp, y and z answered it", x.order === "attack" && y.campHelper && z.campHelper, true);
  w.killUnit(x.id);
  const late = creep(w, "ngno", 1150, 1150, CREEP_CAMP_ACQUIRE_RANGE); // a camp-mate that missed the shout
  runKeeping(w, null, 3, immortal(y, z, f1));
  check("with the originator dead, a camp-mate still joins the helpers' fight", late.targetId, f1.id);

  // …and a creep that finishes its target is still in the fight: it looks as far as its
  // weapon's acquisition (creepFightRange), not the Camp 200 it was pulled at.
  const f2 = footman(w, 1300, 1400); // 400 off z — past the 200, inside the Gnoll's 500
  w.issueHold(f2.id);
  f2.hp = f2.maxHp = 4000;
  w.killUnit(f1.id);
  run(w, null, 4);
  check("its target down, the camp rolls onto the Footman still standing there", [y, z, late].every((c) => c.targetId === f2.id), true);
  check("…rather than walking home past it", [y, z, late].some((c) => c.returning), false);

  // A camp is the CLUSTER of its posts (sameCamp): a creep 400 past a helper is still the same
  // camp even 900 from the post that shouted — the wide red camp whose far end used to sleep
  // through the fight. What keeps issue #55's rule is where the cluster ENDS: a creep further
  // than CreepCampPathingCellDistance (26 cells, 832) from every post of the camp is the camp
  // next door, and stays put.
  const w2 = world();
  const a = creep(w2, "ngno", 1000, 1000, CREEP_CAMP_ACQUIRE_RANGE);
  const b = creep(w2, "ngno", 1500, 1000, CREEP_CAMP_ACQUIRE_RANGE); // a's camp (500)
  const wide = creep(w2, "ngno", 1900, 1000, CREEP_CAMP_ACQUIRE_RANGE); // b's camp-mate, 900 from a
  const next = creep(w2, "ngno", 2800, 1000, CREEP_CAMP_ACQUIRE_RANGE); // 900 past the camp's last post
  const g = footman(w2, 1000, 850);
  w2.issueHold(g.id);
  runKeeping(w2, null, 4, immortal(a, b, wide, g));
  check("the helper answers", b.targetId, g.id);
  check("…and so does the far end of a wide camp", wide.targetId, g.id);
  check("…but the camp next door does not", next.order, "idle");

  // …and a SLEEPING far end is woken by it, at night, as the rest of the camp is.
  const w3 = world();
  w3.timeOfDay = 21;
  const s1 = creep(w3, "ngno", 1000, 1000, CREEP_CAMP_ACQUIRE_RANGE);
  const s2 = creep(w3, "ngno", 1500, 1000, CREEP_CAMP_ACQUIRE_RANGE);
  const s3 = creep(w3, "ngno", 1900, 1000, CREEP_CAMP_ACQUIRE_RANGE);
  for (const c of [s1, s2, s3]) c.canSleep = true;
  run(w3, null, 1);
  check("the wide camp is asleep at night", [s1, s2, s3].every((c) => c.asleep), true);
  const g3 = footman(w3, 1000, 850);
  w3.issueAttack(g3.id, s1.id);
  runKeeping(w3, null, 4, immortal(s1, s2, s3, g3));
  check("a sleeping wide camp wakes end to end", [s1, s2, s3].every((c) => !c.asleep), true);
  check("…and the far end joins the fight", s3.targetId, g3.id);
}

console.log("\ntwo camps 826 apart are ONE camp (MiscData CreepCampPathingCellDistance = 26 cells)");
{
  // The real 1.30.4 client on Test Area.w3x (the developer's recording, 2026-12-18): a hero hits a
  // sleeping Forest Troll at night and the Gnoll camp beside it wakes and joins — every Gnoll
  // 827–1002 from the troll that was struck, past any 600. The camps' nearest posts are 826 apart
  // AS PLACED (war3map.j CreateNeutralHostile, every one SetUnitAcquireRange 200), inside 26 × 32.
  // Day or night alike: the camp is a fact about the posts, not the clock.
  const POSTS = [["ngna", 287.9, 777.5], ["ngnw", 391.2, 674.1], ["ngna", 522.6, 756.8], ["nftr", -325.9, 223.7], ["nftr", -342.9, 23.9], ["nfsp", -449.5, 146.8]];
  const testArea = (night, shift = 0) => {
    const w = world();
    w.timeOfDay = night ? 0 : 12;
    // `shift` pulls the Gnolls further off along x — 826 → just past 832 for the negative case.
    const cs = POSTS.map(([t, x, y], i) => {
      const c = creep(w, t, x + 3000 + (i < 3 ? shift : 0), y + 3000, CREEP_CAMP_ACQUIRE_RANGE);
      c.canSleep = true;
      return c;
    });
    run(w, null, 1);
    const hero = spawn(w, "Hmkg", 781 + 3000, -162 + 3000, 0, 0);
    w.issueAttack(hero.id, cs[3].id, false, true);
    runKeeping(w, null, 6, () => { hero.hp = hero.maxHp; for (const c of cs) c.hp = Math.max(c.hp, c.maxHp * 0.5); });
    return { gnolls: cs.slice(0, 3), trolls: cs.slice(3, 5), hero, slept: night };
  };
  const n = testArea(true);
  check("at night, a blow on a troll wakes the Gnoll camp 826 away", n.gnolls.every((c) => !c.asleep), true);
  check("…and every Gnoll joins the fight", n.gnolls.every((c) => c.targetId === n.hero.id), true);
  const d = testArea(false);
  check("by day the same blow brings the Gnolls too", d.gnolls.every((c) => c.targetId === d.hero.id), true);
  // 826 → 834 as placed: past 26 cells, the camp next door again.
  const far = testArea(true, 10);
  check("moved 8 further off (834, past 832), the Gnolls sleep on", far.gnolls.every((c) => c.asleep), true);
  check("…while the trolls still fight", far.trolls.every((c) => c.targetId === far.hero.id), true);
}

console.log("\na poisoner that has moved on is not pulled back onto the body it already poisoned");
{
  // The spread (unpoisonedTarget) moves a Nightcrawler off a poisoned body; the half-second
  // re-pick then moved it back whenever that body was on a higher rung — a SUMMON is the top
  // one — so it turned every tick of the pick and never reached the Footman at all.
  const w = world();
  const nc = creep(w, "nmrm", 1000, 1000);
  const ele = spawn(w, "hwat", 1090, 1000, 0, 0);
  ele.isSummon = true;
  const a = footman(w, 1000, 1090);
  w.issueHold(ele.id);
  w.issueHold(a.id);
  w.issueAttack(ele.id, nc.id, false, true);
  let switches = 0, last = null;
  runKeeping(w, null, 12, () => { immortal(nc, ele, a)(); if (nc.targetId !== last) { switches++; last = nc.targetId; } });
  const poisoned = (u) => u.buffs.some((b) => b.kind === "dot" && b.sourceId === nc.id);
  check("both the Water Elemental and the Footman carry its poison", poisoned(ele) && poisoned(a), true);
  check("…without thrashing between them", switches <= 5, true);
}

console.log("\na poisoner spreads itself over EVERYONE fighting its camp, not only what is beside it");
{
  // "they'll try to attack all your units once" (176): the Riflemen shooting the camp from
  // beyond the Nightcrawler's own 500 are part of the fight it spreads over (unpoisonedTarget).
  const w = world();
  const nc = creep(w, "nmrm", 1000, 1000);
  const mate = creep(w, "ngno", 1000, 1150);
  const a = footman(w, 1080, 1000);
  const r1 = spawn(w, "hrif", 1700, 1000, 0, 0);
  const r2 = spawn(w, "hrif", 1650, 1350, 0, 0);
  // …shooting from where they stand: a reach past the poisoner's 500, or they walk in to their
  // own 400 and are "beside it" after all.
  for (const r of [r1, r2]) for (const wp of r.weapons) wp.range = wp.baseRange = 800;
  w.issueAttack(a.id, nc.id, false, true);
  w.issueAttack(r1.id, nc.id, false, true);
  w.issueAttack(r2.id, mate.id, false, true);
  const poisoned = (u) => u.buffs.some((b) => b.kind === "dot" && b.sourceId === nc.id);
  const gap = Math.hypot(r1.x - nc.x, r1.y - nc.y);
  check("the Riflemen stand outside the Nightcrawler's own fight range", gap > Math.max(nc.aggroRange, nc.weapon.acquire) + 50, true);
  runKeeping(w, null, 20, immortal(nc, mate, a, r1, r2));
  check("the Footman beside it carries its poison", poisoned(a), true);
  check("…and so do both Riflemen shooting the camp from the back", poisoned(r1) && poisoned(r2), true);
}

console.log("\na hiding creep does not sleep: it keeps watch, and its ambush wakes the camp");
{
  // Maintainer's rule: an invisible (melded) creep is awake. Asleep first, the Nightcrawler
  // pressed Hide and the cast never ran — neither hidden nor awake all night.
  const w = world();
  w.timeOfDay = 21;
  const nc = creep(w, "nmrm", 1000, 1000);
  const mate = creep(w, "ngno", 1000, 1150);
  nc.canSleep = true;
  mate.canSleep = true;
  run(w, null, 3);
  check("the Nightcrawler melds instead of dozing off", nc.cloaked && !nc.asleep, true);
  check("…while its camp-mate sleeps", mate.asleep, true);
  const f = footman(w, 1250, 1000); // inside the Nightcrawler's own aggro range
  run(w, null, 1);
  check("the hidden creep springs its ambush on the Footman", nc.targetId, f.id);
  check("…coming out of hiding to do it", nc.cloaked, false);
  check("…and the whole camp wakes and joins", !mate.asleep && mate.order === "attack", true);
}

// --- creeping with an Ancient of War (issue #480) --------------------------------------------
//
// Ark's "AoW creeping" guides (Concealed Hill, Last Refuge, Terenas Stand, Amazonia, Echo Isles
// and his Ancient of War episode), watched frame by frame; docs/creeps.md "Creeping with an
// Ancient of War" is the write-up. A Camp of an Ogre Warrior, a Trapper and a Berserker, an
// Ancient west of it, and an Archer who shoots the Ogre and runs home past the Ancient.
const DT = 0.05;
function aowCamp(aowX) {
  const w = world();
  const cs = [
    creep(w, "nogr", 3000, 3000, CREEP_CAMP_ACQUIRE_RANGE),
    creep(w, "nftr", 3080, 3060, CREEP_CAMP_ACQUIRE_RANGE),
    creep(w, "nftb", 3080, 2940, CREEP_CAMP_ACQUIRE_RANGE),
  ];
  const aow = spawn(w, "eaom", aowX, 3000, 0, 0);
  const archer = spawn(w, "earc", 2560, 3120, 0, 0);
  return { w, cs, aow, archer, keep: immortal(...cs, aow, archer) };
}
const allOn = (cs, u) => cs.every((c) => c.targetId === u.id);
const noneOn = (cs, u) => cs.every((c) => c.targetId !== u.id);
/** Roots out and the 2.5 s transition over, standing where it is told to rather than fighting. */
function onItsFeet(w, aow) {
  w.toggleRoot(aow);
  run(w, null, 3);
  w.issueHold(aow.id);
}

console.log("\nAoW creeping: the camp runs PAST a planted Ancient, and turns on it once it is up");
{
  // Last Refuge 0:47: the Trappers came into reach "because that AOW is not lifted. If that AOW is
  // lifted and had an attack that I could control… the trappers would focus the AOW".
  const { w, cs, aow, archer, keep } = aowCamp(2450);
  w.issueAttack(archer.id, cs[0].id, false, true);
  let t = 0;
  while (cs[0].order !== "attack" && t < 5) { w.tick(DT); t += DT; }
  check("the Archer's arrow brings the whole camp onto her", allOn(cs, archer), true);
  w.issueAttack(aow.id, cs[0].id); // the planted Ancient has picked the Ogre out by now, 500 off
  check("…the planted Ancient aimed at them notwithstanding", aow.targetId, cs[0].id);
  w.issueMove(archer.id, 1950, 3000); // she runs…
  w.toggleRoot(aow); // …and the Ancient is uprooted "right as that attack goes off"
  let early = 0, passed = false;
  const whole = cs[0].hp;
  while (aow.morphT > 0) {
    w.tick(DT);
    keep();
    if (aow.morphT > 0 && !noneOn(cs, aow)) early++;
    if (cs[0].x < aow.x + aow.radius) passed = true;
  }
  check("not one of them stops for it while its roots are coming up", early, 0);
  check("…though the Ogre has run right alongside it", passed, true);
  check("…and it has struck nothing on the way up", cs[0].hp >= whole, true);
  runKeeping(w, null, 0.6, keep);
  check("on its feet, it has the whole camp", allOn(cs, aow), true);
  w.issueAttack(archer.id, cs[0].id, false, true); // the Archer comes back and shoots
  let lost = 0;
  for (let i = 0; i < 8 / DT; i++) { w.tick(DT); keep(); if (!allOn(cs, aow)) lost++; }
  check("…and keeps it with the Archer shooting them from behind it", lost, 0);
}

console.log("\n…one uprooted beforehand is gone for at the first arrow, struck a blow or not");
{
  // Terenas Stand and Amazonia: the Ancient stands idle in front of the camp and the Archer opens.
  const { w, cs, aow, archer, keep } = aowCamp(2450);
  onItsFeet(w, aow);
  check("standing there by itself, it stirs nobody (a Camp creep's 200)", cs.every((c) => c.order === "idle"), true);
  w.issueAttack(archer.id, cs[0].id, false, true);
  let onArcher = 0;
  for (let i = 0; i < 6 / DT; i++) { w.tick(DT); keep(); if (!noneOn(cs, archer)) onArcher++; }
  check("nobody ever turns on the Archer who opened", onArcher, 0);
  check("…the camp is on the Ancient", allOn(cs, aow), true);
}

console.log("\n…a planted one too far to reach them takes nobody off the Archer");
{
  // It looks 500 (UnitWeapons `acquire`) and reaches 128, so it is AIMED at the camp — and used to
  // count as attacking it.
  const { w, cs, aow, archer, keep } = aowCamp(2500);
  w.issueAttack(archer.id, cs[1].id, false, true); // the Trapper, who stands and shoots back
  let onAow = 0;
  let aimed = false; // it looks again every half second, so not at whichever instant this ends on
  for (let i = 0; i < 1.5 / DT; i++) { w.tick(DT); keep(); }
  w.issueHold(cs[0].id); // the melee two kept out of its arm: this is about being aimed at
  w.issueHold(cs[2].id);
  for (let i = 0; i < 4 / DT; i++) { w.tick(DT); keep(); if (cs[1].targetId === aow.id) onAow++; aimed ||= cs.some((c) => c.id === aow.targetId); }
  check("the Ancient is aimed at the camp", aimed, true);
  check("…and the Trapper stays on the Archer", onAow, 0);
}

console.log("\n…the rungs either side of it, and the trick");
{
  const { w, cs, aow, archer, keep } = aowCamp(2450);
  onItsFeet(w, aow);
  w.issueAttack(archer.id, cs[0].id, false, true);
  runKeeping(w, null, 3, keep);
  check("the camp is on the Ancient", allOn(cs, aow), true);
  const elemental = spawn(w, "hwat", 2700, 3150, 0, 0);
  elemental.isSummon = true;
  w.issueHold(elemental.id);
  runKeeping(w, null, 2, () => { keep(); elemental.hp = elemental.maxHp; });
  check("a summon walked in still outranks it", allOn(cs, elemental), true);
}
{
  const { w, cs, aow, archer, keep } = aowCamp(2450);
  onItsFeet(w, aow);
  w.issueAttack(archer.id, cs[0].id, false, true);
  runKeeping(w, null, 3, keep);
  w.issueAttack(aow.id, archer.id, true, true); // ordered onto its own side: aggro dropped
  runKeeping(w, null, 0.7, keep);
  check("the aggro-drop trick works on the Ancient like on anybody", noneOn(cs, aow), true);
}
{
  // "Retreat from defensive towers if they fall below 60% health" is about towers: in every guide
  // the camp dies on the Ancient.
  const { w, cs, aow, archer, keep } = aowCamp(2450);
  onItsFeet(w, aow);
  w.issueAttack(archer.id, cs[0].id, false, true);
  let left = 0;
  runKeeping(w, null, 2, keep);
  for (let i = 0; i < 5 / DT; i++) {
    w.tick(DT);
    keep();
    for (const c of cs) c.hp = c.maxHp * 0.3;
    if (cs.some((c) => c.returning)) left++;
  }
  check("a creep at 30 % does not break off an uprooted Ancient", left, 0);
}

console.log("\na planted Ancient that is TRAINING does not attack");
{
  // Ep. 8, 5:01: "they might start building a wisp so that the tree of life can't attack anymore".
  const w = world();
  const gnoll = creep(w, "ngno", 3000, 3000, CREEP_CAMP_ACQUIRE_RANGE);
  const aow = spawn(w, "eaom", 2790, 3000, 0, 0);
  runKeeping(w, null, 6, () => { aow.hp = aow.maxHp; });
  check("idle, it bashes the Gnoll beside it", gnoll.hp < gnoll.maxHp, true);
  w.enqueueTrain(aow.id, "earc", 8);
  runKeeping(w, null, 1.5, () => { aow.hp = aow.maxHp; }); // a blow already swinging still lands
  const hp = (gnoll.hp = 200);
  let worst = hp;
  for (let i = 0; i < 5 / DT; i++) { w.tick(DT); aow.hp = aow.maxHp; worst = Math.min(worst, gnoll.hp); }
  check("training an Archer, it does not touch it", worst >= hp, true);
  runKeeping(w, null, 6, () => { aow.hp = aow.maxHp; });
  check("…and starts again when the Archer is out", gnoll.hp < hp, true);
}

console.log("\na GOLD MINE's guards (Normal, 500) against an ordinary camp (Camp, 200)");
{
  // 130 stock Frozen Throne maps: 97 % of the creeps within 700 of a mine are Normal, 94 % of all
  // the others Camp. So the same Ancient, walked to the same distance, pulls one and not the other…
  const roused = (aggro) => {
    const w = world();
    const c = creep(w, "nogr", 3000, 3000, aggro);
    const aow = spawn(w, "eaom", 2500, 3000, 0, 0); // ~320 between their edges
    w.toggleRoot(aow);
    runKeeping(w, null, 2, () => {});
    w.issueHold(aow.id);
    run(w, null, 3);
    return c.targetId === aow.id;
  };
  check("an uprooted Ancient 320 off pulls a mine's guard", roused(undefined), true);
  check("…and leaves an ordinary camp standing", roused(CREEP_CAMP_ACQUIRE_RANGE), false);
  // …and so does FOUNDING one there (MiscData BuildingPlacementNotifyRadius 600).
  const notified = (camp) => {
    const w = world();
    const c = creep(w, "nogr", 3000, 3000, camp ? CREEP_CAMP_ACQUIRE_RANGE : undefined);
    c.campGuard = camp;
    const def = UNITS.get("eaom");
    const site = w.add(
      { id: nextId++, owner: 0, team: 0, race: def.race, typeId: "eaom", x: 2320, y: 3000, facing: 0, speed: 0, turnRate: 0.5, radius: 144, flying: false, flyHeight: 0,
        sightDay: 900, sightNight: 600, hp: 90, maxHp: 900, mana: 0, maxMana: 0, armor: 2, armorType: def.armorType, weapons: weaponsFromDef(def),
        castPoint: 0, castBackswing: 0, targetedAs: "structure", moveType: def.moveType, worker: null, depotGold: false, depotLumber: false },
      { constructionLeft: 60, buildTimeTotal: 60, builderIds: [], goldCost: 150, lumberCost: 50, queue: [], rallyX: 0, rallyY: 0, rallyKind: "none", rallyTargetId: 0, producesUnits: true },
      { abilities: [] },
    );
    return c.targetId === site.id;
  };
  check("an Ancient founded inside 600 of a mine's guard brings it over", notified(false), true);
  check("…and beside an ordinary camp is built in peace", notified(true), false);
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall creep-behaviour checks passed");
process.exit(failed ? 1 : 0);
