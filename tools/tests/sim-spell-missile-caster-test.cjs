// A SPELL MISSILE lands as its caster's, whether or not he is still standing (issue #350).
//
// A Storm Bolt's hammer or a Death Coil that has left the hand is in the air on its own; the
// caster dying under it changes nothing about who threw it. The sim used to resolve the
// impact with `units.get(sourceId) ?? target` — a dead caster is gone from `units`, so the
// VICTIM became the caster: a Death Coil asked `hostile(t, t)` and dealt nothing, a Storm
// Bolt's kill paid its owner nothing, and a dead Tauren's Shockwave hit nobody at all.
// `SimWorld.missileCasters` keeps the caster for as long as one of his missiles flies.
//
// The exception is a caster REMOVED in flight (a dummy a trigger cleans up), for the two
// spells measured to read their source at the hit — Storm Bolt and Shadow Strike: that hit has
// no source at all (issue #415, `SOURCE_ON_HIT`).
//
// Rows (Units\AbilityData.slk): AUdc DataA1 200 (half of it dealt to the living, issue #351),
// Missilespeed 750; AOsh DataA1 75, DataB1 900, DataC1 800, Area1 125, Missilespeed 1050.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

const ART = { buffFx: [], buffArt: "", targetArt: "", casterArt: "", specialArt: "", effectArt: "", areaArt: "", lightning: [] };
const COIL = {
  ...ART, id: "AUdc", code: "AUdc", target: "unit", missileArt: "Abilities\\Spells\\Undead\\DeathCoil\\DeathCoilMissile.mdl", missileSpeed: 750,
  targetFlags: ["air", "ground", "notself"],
  levelData: [{ cost: 75, cooldown: 6, castRange: 800, area: 0, duration: 0, heroDuration: 0, castTime: 0, data: [200], buffs: [], summon: "" }],
};
const SHOCK = {
  ...ART, id: "AOsh", code: "AOsh", target: "point", missileArt: "Abilities\\Spells\\Orc\\Shockwave\\ShockwaveMissile.mdl", missileSpeed: 1050,
  targetFlags: ["ground", "structure"],
  levelData: [{ cost: 100, cooldown: 8, castRange: 700, area: 125, duration: 0, heroDuration: 0, castTime: 0, data: [75, 900, 800], buffs: [], summon: "" }],
};
// AHtb DataA1 100, Dur1 5 / HeroDur1 3, Missilespeed 1000; AEsh DataA1 10 every Cast1 3 s for
// Dur1 15.1, DataB1 0.5, DataE1 75, Missilespeed 1200 — the two rows fact 30 names (#415).
const BOLT = {
  ...ART, id: "AHtb", code: "AHtb", target: "unit", missileArt: "Abilities\\Spells\\Human\\StormBolt\\StormBoltMissile.mdl", missileSpeed: 1000,
  targetFlags: ["air", "ground", "enemy", "neutral", "organic"],
  levelData: [{ cost: 75, cooldown: 9, castRange: 600, area: 0, duration: 5, heroDuration: 3, castTime: 0, data: [100], buffs: [], summon: "" }],
};
const STRIKE = {
  ...ART, id: "AEsh", code: "AEsh", target: "unit", missileArt: "Abilities\\Spells\\NightElf\\shadowstrike\\ShadowStrikeMissile.mdl", missileSpeed: 1200,
  targetFlags: ["air", "ground", "enemy", "neutral", "organic"],
  levelData: [{ cost: 50, cooldown: 8, castRange: 300, area: 0, duration: 15.1, heroDuration: 5.1, castTime: 3, data: [10, 0.5, 0, 0, 75], buffs: [], summon: "" }],
};
const ROWS = { AUdc: COIL, AOsh: SHOCK, AHtb: BOLT, AEsh: STRIKE };

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

function world() {
  const W = 128, H = 128;
  const g = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [-(W * 32) / 2, -(H * 32) / 2]);
  const w = new SimWorld(g, 1);
  w.abilities = { get: (id) => ROWS[id], all: () => Object.values(ROWS), buffFx: () => [] };
  return w;
}

let nextId = 1;
function add(w, over) {
  const u = w.add({
    id: nextId++, owner: 0, team: 0, typeId: "hfoo", x: 0, y: 0, facing: 0,
    hp: 500, maxHp: 500, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 100, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
    weapons: [], oldWeapons: [],
    sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800,
    castPoint: 0, castBackswing: 0,
    flying: false, mechanical: false, invulnerable: false, race: "human",
    isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0,
    abilities: [], upgrades: [], moveType: "foot", collisionSize: 16,
    canFlee: false, targetedAs: "ground", deathTime: 2, name: "Unit",
    worker: null, depotGold: false, depotLumber: false,
    ...over,
  });
  u.x = over.x ?? 0;
  u.y = over.y ?? 0;
  return u;
}
const step = (w, seconds, dt = 0.05) => { for (let i = 0; i < Math.round(seconds / dt); i++) w.tick(dt); };

// --- a Death Coil whose Death Knight falls while it flies still lands ------------------
{
  const w = world();
  const dk = add(w, { x: 0, y: 0, race: "undead", isHero: true, name: "Death Knight" });
  const victim = add(w, { x: 750, y: 0, team: 1, owner: 1, name: "Footman" });
  w.spawnSpellProjectile(dk, victim.id, COIL, 1);
  step(w, 0.2);
  w.killUnit(dk.id);
  check("the Death Knight is gone from the world", w.units.has(dk.id), false);
  step(w, 1.5);
  check("…and his coil still lands, for half its 200 (issue #351)", victim.hp, 400);
  check("…and lets its caster go once nothing of his is in the air", w.missileCasters.size, 0);
}

// --- …and its KILL is still his ----------------------------------------------------------
{
  const w = world();
  const dk = add(w, { x: 0, y: 0, race: "undead", isHero: true, name: "Death Knight" });
  const victim = add(w, { x: 750, y: 0, team: 1, owner: 1, hp: 50, name: "Footman" });
  let killer = -1;
  w.deathObserver = (u, k) => { if (u === victim) killer = k ? k.id : null; };
  w.spawnSpellProjectile(dk, victim.id, COIL, 1);
  step(w, 0.2);
  w.killUnit(dk.id);
  step(w, 1.5);
  check("the coil kills its victim", victim.hp <= 0, true);
  check("…and the kill is the dead Death Knight's, not the victim's own", killer, dk.id);
}

// --- a Shockwave sweeps on after its Tauren has died -------------------------------------
{
  const w = world();
  const tc = add(w, { x: 0, y: 0, race: "orc", isHero: true, name: "Tauren Chieftain" });
  const a = add(w, { x: 300, y: 0, team: 1, owner: 1 });
  const b = add(w, { x: 600, y: 0, team: 1, owner: 1 });
  w.spawnWaveProjectile(tc, SHOCK, 1, { tx: 800, ty: 0, dist: 800, halfWidth: 125, budget: 900 });
  w.killUnit(tc.id);
  step(w, 1.2);
  check("a dead Tauren's Shockwave still hits what it reaches", [a.hp, b.hp], [425, 425]);
}

// --- an ATTACK's shot is its dead shooter's blow too --------------------------------------
// Test of Balance's Power Staff: a dummy on a 1-second timed life fires a 750-a-second bolt, and the
// map deals the 1000 damage off the TYPE of the damage event's source — null, once the dummy
// was dead, so from any distance the staff did nothing.
{
  const w = world();
  const dummy = add(w, {
    x: 0, y: 0, typeId: "h01C",
    weapons: [{
      slot: 0, damage: 5, baseDamage: 5, dice: 1, baseDice: 1, sides: 1, cooldown: 1, baseCooldown: 1, damagePoint: 0, baseDamagePoint: 0,
      backswing: 0, baseBackswing: 0, range: 2000, baseRange: 2000, rangeBuffer: 0, enabled: true, baseEnabled: true, targets: ["ground"],
      ranged: true, missileSpeed: 750, missileArt: "x.mdl", missileArc: 0, launchX: 0, launchY: 0, launchZ: 60, impactZ: 60,
      areaFull: 0, areaHalf: 0, areaQuarter: 0, spillDist: 0, spillRadius: 0, damageLoss: 0, targetCount: 1, attackType: "spells", weaponSound: "", weaponType: "missile", acquire: 0,
    }],
  });
  dummy.weapon = dummy.weapons[0];
  const victim = add(w, { x: 1500, y: 0, team: 1, owner: 1, hp: 5, name: "Footman" });
  const sources = [];
  w.damageHook = (phase, blow) => sources.push(blow.source ? blow.source.typeId : null);
  let killer = -1;
  w.deathObserver = (u, k) => { if (u === victim) killer = k ? k.id : null; };
  w.issueAttack(dummy.id, victim.id);
  for (let i = 0; i < 40 && !w.projectiles.size; i++) w.tick(0.05);
  check("the dummy's bolt is away", w.projectiles.size, 1);
  w.killUnit(dummy.id);
  step(w, 3);
  check("it lands with the dead dummy named as its source", [...new Set(sources)], ["h01C"]);
  check("…and the kill is the dummy's", [victim.hp <= 0, killer], [true, dummy.id]);
  check("…which is let go once nothing of its is in the air", w.missileCasters.size, 0);
}

// --- Storm Bolt and Shadow Strike read their SOURCE at the hit (fact 30, #415) ---------------
// "Remove the dummy first → source is nil; change the dummy's owner → the new owner gets the
// credit. The same holds for Shadow Strike's ticks" (Hive "Game & Editor — Facts Megathread").
function boltAt(row, removeIt, newOwner, hp = 500) {
  const w = world();
  const dummy = add(w, { x: 0, y: 0, name: "Dummy" });
  const victim = add(w, { x: 600, y: 0, team: 1, owner: 1, hp, name: "Footman" });
  const sources = [];
  w.damageHook = (phase, blow) => { if (phase === "damaging" && blow.amount > 0) sources.push(blow.source ? blow.source.owner : null); };
  let killer = -1;
  w.deathObserver = (u, k) => { if (u === victim) killer = k ? k.owner : null; };
  w.spawnSpellProjectile(dummy, victim.id, row, 1);
  step(w, 0.1);
  if (removeIt) w.removeUnit(dummy.id);
  if (newOwner !== undefined) dummy.owner = newOwner;
  step(w, 1);
  return { w, victim, sources, killer: () => killer, dummy };
}
{
  const gone = boltAt(BOLT, true);
  check("Storm Bolt from a dummy removed in flight still lands its 100", gone.victim.hp, 400);
  check("…with no source", gone.sources, [null]);
  check("…and its stun is nobody's", gone.victim.buffs.filter((b) => b.kind === "stun").map((b) => b.sourceId), [0]);
  const lethal = boltAt(BOLT, true, undefined, 50);
  check("…and its kill is nobody's", [lethal.victim.hp <= 0, lethal.killer()], [true, null]);
  check("…and the removal is forgotten with its last missile", [lethal.w.missileCasters.size, lethal.w.removedMissileCasters.size], [0, 0]);
  const sold = boltAt(BOLT, false, 2, 50);
  check("a dummy given to another player in flight: the bolt's kill is the NEW owner's", [sold.sources, sold.killer()], [[2], 2]);
}
{
  const gone = boltAt(STRIKE, true);
  check("Shadow Strike from a removed dummy: its 75 lands with no source (and the poison has begun)", [gone.victim.hp > 420 && gone.victim.hp <= 425, gone.sources], [true, [null]]);
  check("…and so does its poison", gone.victim.buffs.filter((b) => b.kind === "dot").map((b) => b.sourceId), [0]);
  // A strike that LANDED, and then its thrower changed hands: the ticks that finish the victim
  // credit whoever owns the thrower as they bite.
  const w = world();
  const warden = add(w, { x: 0, y: 0, name: "Dummy" });
  const victim = add(w, { x: 300, y: 0, team: 1, owner: 1, hp: 100, name: "Footman" });
  let killer = -1;
  w.deathObserver = (u, k) => { if (u === victim) killer = k ? k.owner : null; };
  w.spawnSpellProjectile(warden, victim.id, STRIKE, 1);
  step(w, 0.5);
  check("the strike has landed (75, and the poison has begun)", victim.hp > 23 && victim.hp <= 25, true);
  warden.owner = 2;
  step(w, 12);
  check("…and the tick that kills is credited to the thrower's NEW owner", [victim.hp <= 0, killer], [true, 2]);
}
{
  // Only the two measured rows: a Death Coil keeps issue #350's rule and lands as its thrower.
  const gone = boltAt(COIL, true, undefined, 50);
  check("a Death Coil from a removed caster is still credited to him", gone.killer(), 0);
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
