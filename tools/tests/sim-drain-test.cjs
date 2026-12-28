// Headless check that the DRAIN is a channel — Life Drain / Siphon Mana (`AHdr`).
//
// Everything else about the spell was already right (the transfer, the duration, and since
// issue #97 the beam). What was missing is that in WC3 the drain is *channelled*: the caster
// stands there and does nothing else, and the instant she moves, attacks, casts again or is
// stunned, the drain stops — the life stops transferring and the beam goes out. Liquipedia's
// Dark Ranger page calls Drain "a channeling spell" and lists exactly that; the Blood Mage's
// Siphon Mana page says the same of its 6 seconds.
//
// The interesting part is that a drain's effect is not a field like Blizzard's — it is a pair
// of ordinary timed buffs, one on each end — and a buff does not know its caster walked away.
// So `tickDrains` is the teardown, and this pins what it must do:
//
//   • the caster is LOCKED for the channel (`Dur1` seconds — 6 for Siphon Mana, 8 for Drain),
//   • an interrupt strips the drain buffs off BOTH units, not just the victim,
//   • …and cuts the beam by tag, so the ribbon does not hang in the air for the rest of the
//     duration (`drainLightningStops`).
//
// Real real rows (Units\AbilityData.slk; column names via AbilityMetaData → WorldEditStrings):
//   AHdr Blood Mage - Siphon Mana   Dur1 6   DataA "Life Transferred Per Second" 0, DataB 15
//   ANdr Dark Ranger - Drain        Dur1 8   DataA 25, DataB 0
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

/** The Dark Ranger's Drain (`ANdr`, base code `AHdr`): 25 life/sec for 8s, cast from 500
 *  (`Rng1`) and holding to 800 (`Area1`, the leash). */
const DRAIN = {
  id: "ANdr", code: "AHdr", target: "unit",
  targetFlags: ["air", "ground", "organic", "enemy"],
  lightning: ["DRAB", "DRAL", "DRAM"], effectSoundLooped: "DrainLoop",
  buffFx: [], buffArt: "", targetArt: "", casterArt: "", specialArt: "", effectArt: "", areaArt: "", missileArt: "",
  levelData: [{ cost: 75, cooldown: 8, castRange: 500, area: 800, duration: 8, heroDuration: 8, castTime: 0, data: [25, 0], buffs: [], summon: "" }],
};

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const WEAPON = {
  enabled: true, targets: ["ground", "air", "structure"], acquire: 0, range: 600,
  dice: 1, sides: 2, base: 9, damage: 9, baseDamage: 9, cooldown: 1.9, rangeMotionBuffer: 250,
  damagePoint: 0.3, backswing: 0.3, attackType: "normal", ranged: true,
  projectile: "", projectileSpeed: 900, areaFull: 0, areaMid: 0, areaSmall: 0,
  factorMid: 0, factorSmall: 0, dieUp: 0, launchX: 0, launchY: 0, launchZ: 0,
  spillDist: 0, spillRadius: 0, damageLoss: 0,
};

function world() {
  const W = 64, H = 64;
  const g = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [-(W * 32) / 2, -(H * 32) / 2]);
  const w = new SimWorld(g, 1);
  w.abilities = { get: (id) => (id === "ANdr" ? DRAIN : undefined), all: () => [DRAIN], buffFx: () => [] };
  return w;
}

let nextId = 1;
function add(w, over) {
  const u = w.add({
    id: nextId++, owner: 0, team: 0, typeId: "hfoo", x: 0, y: 0, facing: 0,
    hp: 500, maxHp: 500, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 100, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
    weapon: WEAPON, weapons: [WEAPON], oldWeapons: [WEAPON],
    sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800,
    castPoint: 0, castBackswing: 0,
    flying: false, mechanical: false, invulnerable: false, race: "undead",
    isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0,
    abilities: [], upgrades: [], moveType: "foot", collisionSize: 16,
    canFlee: true, targetedAs: "ground", deathTime: 2, name: "Unit",
    worker: null, depotGold: false, depotLumber: false,
    ...over,
  });
  u.x = over.x ?? 0;
  u.y = over.y ?? 0;
  return u;
}

/** A Dark Ranger with Drain, and a victim of the other team a step away. */
function pair() {
  const w = world();
  const ranger = add(w, { x: 0, y: 0, mana: 300, maxMana: 300, name: "Dark Ranger" });
  ranger.abilities = [{ id: "ANdr", code: "AHdr", level: 1, cooldownLeft: 0, autocastOn: false }];
  const victim = add(w, { x: 200, y: 0, team: 1, owner: 1, name: "Victim" });
  return { w, ranger, victim };
}

const drainBuffs = (u) => u.buffs.filter((b) => b.group === "drain").map((b) => b.kind);
const step = (w, seconds, dt = 0.05) => { for (let i = 0; i < Math.round(seconds / dt); i++) w.tick(dt); };

// --- the channel runs, and both ends carry the drain ------------------------------------
{
  const { w, ranger, victim } = pair();
  check("the drain is cast", w.issueCast(ranger.id, "AHdr", victim.id), true);
  step(w, 0.2);
  // The beam hums with the row's own `Effectsoundlooped`, and it is the beam the renderer loops it
  // under (mapViewer updateBeamLoops), so the hum ends when the channel does.
  check("the beam names its hum", w.drainSpellLightnings().map((l) => [l.tag, l.loopSound]), [[`drain:${ranger.id}`, "DrainLoop"]]);
  check("the victim takes the damage-over-time", drainBuffs(victim), ["dot"]);
  check("…and the caster the matching heal", drainBuffs(ranger), ["hot"]);
  check("…while she stands channelling", ranger.order, "cast");
  // Locked for the ability's own Dur1, not for a wind-up: 8 seconds of standing still.
  step(w, 3);
  check("…still channelling three seconds in", [ranger.order, drainBuffs(victim).length], ["cast", 1]);
  check("…and the victim is losing 25 hp/sec", victim.hp < 500 - 25 * 2.5, true);
}

// --- moving breaks it, and takes the buffs and the beam with it -------------------------
{
  const { w, ranger, victim } = pair();
  w.issueCast(ranger.id, "AHdr", victim.id);
  step(w, 1);
  w.drainSpellLightnings();
  w.drainLightningStops();
  check("the drain is running", [drainBuffs(victim), drainBuffs(ranger)], [["dot"], ["hot"]]);

  w.issueMove(ranger.id, 400, 400); // she walks — the channel is over
  w.tick(0.05);
  check("moving ends the channel", drainBuffs(victim), []);
  check("…on the caster too — no free heal for a drain she stopped", drainBuffs(ranger), []);
  check("…and the beam is cut by tag rather than left hanging", w.drainLightningStops(), [`drain:${ranger.id}`]);
  // From here on the victim is untouched. (Measured AFTER the breaking tick: the interrupt is
  // noticed at the end of the tick the order landed on, so that tick's drain still counted.)
  const hpAtBreak = victim.hp;
  step(w, 2);
  check("…and the victim stops losing health", Math.round(victim.hp), Math.round(hpAtBreak));
}

// --- so does anything else: a stun is an interrupt like any other ------------------------
{
  const { w, ranger, victim } = pair();
  w.issueCast(ranger.id, "AHdr", victim.id);
  step(w, 1);
  w.drainSpellLightnings();
  w.drainLightningStops();
  ranger.buffs.push({ kind: "stun", group: "test", timeLeft: 3, sourceId: victim.id, value: 0, value2: 0, fx: [] });
  step(w, 0.2);
  check("a stunned caster's drain stops", [drainBuffs(victim), drainBuffs(ranger)], [[], []]);
  check("…and its beam with it", w.drainLightningStops(), [`drain:${ranger.id}`]);
}

// --- a channel that simply RAN OUT is not an interrupt -----------------------------------
{
  const { w, ranger, victim } = pair();
  w.issueCast(ranger.id, "AHdr", victim.id);
  step(w, 1);
  const hpAfter1s = victim.hp;
  step(w, 7.5); // past the 8-second Dur1
  check("the drain runs its full duration", victim.hp < hpAfter1s - 25 * 6, true);
  check("…then releases the caster", ranger.order !== "cast", true);
  check("…leaving no buff behind on either end", [drainBuffs(victim), drainBuffs(ranger)], [[], []]);
}

// --- Siphon Mana takes MANA, and gives it to the caster ---------------------------------
//
// Same ability, same handler, different columns: `DataA` 0 / `DataB` 15 makes it a mana
// drain, which the old single-rate reading turned into 15 points of HP damage a second — a
// life drain wearing Siphon Mana's name (and, before this, its green art too).
{
  const w = world();
  const mage = add(w, { x: 0, y: 0, mana: 100, maxMana: 300, name: "Blood Mage" });
  mage.abilities = [{ id: "ANdr", code: "AHdr", level: 1, cooldownLeft: 0, autocastOn: false }];
  const victim = add(w, { x: 200, y: 0, team: 1, owner: 1, mana: 300, maxMana: 300, name: "Victim" });
  DRAIN.levelData[0].data = [0, 15];
  DRAIN.levelData[0].cost = 0;
  const hp0 = victim.hp;
  const mana0 = mage.mana;
  w.issueCast(mage.id, "AHdr", victim.id);
  step(w, 2);
  check("a mana drain moves MANA, not health", Math.round(hp0 - victim.hp), 0);
  // A FULL-mana victim is drainable at all only because the regen tick stopped skipping
  // units at full — a negative manaRegen is what a mana drain is.
  check("…off the victim", victim.mana < 300 - 15, true);
  check("…and into the caster", mage.mana > mana0 + 15, true);
  // At DataB's own rate. (The caster's gain is a hair larger — she is also regenerating her
  // own mana the whole time, which the drain has nothing to do with.)
  check("…at dataB's 15 a second", Math.abs(300 - victim.mana - 15 * 2) <= 2, true);
  DRAIN.levelData[0].data = [25, 0];
}

// --- the LEASH: a target that gets away breaks the link ----------------------------------
//
// `Area1` is 800 on both rows against a cast range of 600/500 — "If the enemy passes out of
// range, the spell will end prematurely" (classic.battle.net, Blood Mage). The caster never
// moved, so this is not the interrupt test above: it is the pair coming apart.
{
  const { w, ranger, victim } = pair();
  w.issueCast(ranger.id, "AHdr", victim.id);
  step(w, 1);
  w.drainSpellLightnings();
  w.drainLightningStops();
  victim.x = 700; // still inside the leash
  step(w, 0.2);
  check("a target inside Area1 stays drained", [drainBuffs(victim), ranger.order], [["dot"], "cast"]);
  victim.x = 1200; // …and out of it
  step(w, 0.2);
  check("past Area1 the link snaps", [drainBuffs(victim), drainBuffs(ranger)], [[], []]);
  check("…and its beam is cut", w.drainLightningStops(), [`drain:${ranger.id}`]);
  // …and the CASTER stops channelling with it: a link broken from the victim's end used to leave
  // the Blood Mage in the channel pose for the rest of the 8 seconds, draining nobody.
  step(w, 0.2);
  check("…and the caster stops channelling", ranger.order !== "cast", true);
}
{
  // The same when the VICTIM dies mid-channel.
  const { w, ranger, victim } = pair();
  w.issueCast(ranger.id, "AHdr", victim.id);
  step(w, 1);
  victim.hp = 0;
  step(w, 0.4);
  check("a drain whose victim died releases the caster", ranger.order !== "cast", true);
}

// --- MIRROR IMAGE throws the drain off ---------------------------------------------------
//
// The Blademaster is wiped of every buff and off the field for the shuffle. The link used to find
// nothing left to move, hold on, and follow him to the tile he landed on (the developer's report),
// which also told the enemy which of the four was real. Both halves: a life drain and a siphon.
for (const [what, data] of [["a Life Drain", [25, 0]], ["a Siphon Mana", [0, 15]]]) {
  const IMAGE = {
    ...DRAIN, id: "AOmi", code: "AOmi", target: "none", targetFlags: [], lightning: [],
    levelData: [{ ...DRAIN.levelData[0], cost: 100, area: 1000, castRange: 128, duration: 60, heroDuration: 60, cooldown: 3, data: [1, 0, 2, 0.5] }],
  };
  const w = world();
  const ranger = add(w, { x: 0, y: 0, mana: 300, maxMana: 300, name: "Dark Ranger" });
  ranger.abilities = [{ id: "ANdr", code: "AHdr", level: 1, cooldownLeft: 0, autocastOn: false }];
  const victim = add(w, { x: 200, y: 0, team: 1, owner: 1, mana: 300, maxMana: 300, name: "Blademaster" });
  DRAIN.levelData[0].data = data;
  w.abilities = { get: (id) => ({ ANdr: DRAIN, AOmi: IMAGE })[id], all: () => [DRAIN, IMAGE], buffFx: () => [] };
  victim.abilities = [{ id: "AOmi", code: "AOmi", level: 1, cooldownLeft: 0, autocastOn: false }];
  w.issueCast(ranger.id, "AHdr", victim.id);
  step(w, 1);
  w.drainSpellLightnings();
  w.drainLightningStops();
  check(`${what} holds the Blademaster`, [drainBuffs(victim).length, ranger.order], [1, "cast"]);
  check("…and he casts Mirror Image", w.issueCast(victim.id, "AOmi", 0), true);
  step(w, 0.2);
  check("…which takes him off the field", victim.vanished, true);
  check("…and cuts the beam", w.drainLightningStops(), [`drain:${ranger.id}`]);
  check("…with no drain left on either end", [drainBuffs(victim), drainBuffs(ranger)], [[], []]);
  step(w, 1.5);
  check("…and once he is back, the caster is not channelling on him", [victim.vanished, ranger.order !== "cast"], [false, true]);
  DRAIN.levelData[0].data = [25, 0];
}

// --- Siphon Mana on an ALLY gives mana instead of taking it -----------------------------
//
// `[AHdr]` DataB 15 "Mana Points Drained" is what an enemy loses; DataE 30 "Mana Transferred
// Per Second" is what an ally is GIVEN, out of the Blood Mage's own bar ("Drains <AHdr,DataB1>
// mana per second from an enemy, or transfers <AHdr,DataE1> mana per second to an ally.").
{
  const w = world();
  const mage = add(w, { x: 0, y: 0, mana: 300, maxMana: 300, name: "Blood Mage" });
  mage.abilities = [{ id: "ANdr", code: "AHdr", level: 1, cooldownLeft: 0, autocastOn: false }];
  const friend = add(w, { x: 200, y: 0, mana: 0, maxMana: 300, name: "Friend" });
  DRAIN.levelData[0].data = [0, 15, 1, 0, 30];
  DRAIN.levelData[0].cost = 0;
  DRAIN.targetFlags = ["air", "ground", "organic", "notself"];
  w.issueCast(mage.id, "AHdr", friend.id);
  step(w, 2);
  check("an ally's mana goes UP", friend.mana > 30, true);
  check("…at DataE's 30 a second, not DataB's 15", Math.abs(friend.mana - 30 * 2) <= 3, true);
  check("…paid out of the caster's own bar", mage.mana < 300 - 30, true);
  DRAIN.levelData[0].data = [25, 0];
  DRAIN.targetFlags = ["air", "ground", "organic", "enemy"];
}

// --- a drain moves what it TAKES, and nothing else (issue #357) ---------------------------
//
// The two halves used to be independent buffs, so the receiving end gained the full rate
// whatever the other end had: a Blood Mage could siphon a Footman, or a caster already dry, and
// fill his own bar. `SimWorld.drainTransfer` now moves `min(rate · dt, what is there)`.
const siphon = (data) => {
  const w = world();
  const mage = add(w, { x: 0, y: 0, mana: 0, maxMana: 300, name: "Blood Mage" });
  mage.abilities = [{ id: "ANdr", code: "AHdr", level: 1, cooldownLeft: 0, autocastOn: false }];
  DRAIN.levelData[0].data = data;
  DRAIN.levelData[0].cost = 0;
  return { w, mage };
};
{
  // A Footman has no mana bar: the cast is refused ("Must target a unit with mana.").
  const { w, mage } = siphon([0, 15]);
  const footman = add(w, { x: 200, y: 0, team: 1, owner: 1, mana: 0, maxMana: 0, name: "Footman" });
  check("Siphon Mana may not be aimed at an enemy with no mana bar", w.issueCast(mage.id, "AHdr", footman.id), false);
  check("…with the wand's own line", w.targetError(mage, footman, DRAIN.targetFlags, "AHdr"), "Targetmanauser");
  // …while the Dark Ranger's LIFE drain, the same base code, still takes him.
  DRAIN.levelData[0].data = [25, 0];
  check("…but a life drain on the same code still may", w.targetError(mage, footman, DRAIN.targetFlags, "AHdr"), null);
  // …and even forced past the gate (a script's order), the siphon gives the caster nothing.
  DRAIN.levelData[0].data = [0, 15];
  w.applySpellEffect("AHdr", 1, mage, { targetId: footman.id, x: footman.x, y: footman.y }, DRAIN);
  w.tick(0.05);
  check("…and forced through, it moves nothing", mage.mana, 0);
}
{
  // A caster with a pool and almost nothing in it: the Blood Mage gets what was THERE, and the
  // channel stops when the bar is dry.
  const { w, mage } = siphon([0, 15]);
  const sorc = add(w, { x: 200, y: 0, team: 1, owner: 1, mana: 10, maxMana: 300, name: "Sorceress" });
  w.issueCast(mage.id, "AHdr", sorc.id);
  step(w, 0.5);
  check("an emptied caster may still be siphoned", drainBuffs(sorc).length > 0 || sorc.mana === 0, true);
  step(w, 1.5);
  check("…but the Blood Mage gains only the 10 she had", Math.round(mage.mana), 10);
  check("…her bar is dry", sorc.mana, 0);
  check("…and the siphon STOPS when it is", [mage.order !== "cast", drainBuffs(sorc), drainBuffs(mage)], [true, [], []]);
}
{
  // Fed to an ALLY, the siphon stops when the ally is full, and costs the Blood Mage only what
  // the ally had room for.
  const { w, mage } = siphon([0, 15, 1, 0, 30]);
  mage.mana = 300;
  DRAIN.targetFlags = ["air", "ground", "organic", "notself"];
  const friend = add(w, { x: 200, y: 0, mana: 280, maxMana: 300, name: "Friend" });
  w.issueCast(mage.id, "AHdr", friend.id);
  step(w, 2);
  check("an ally is filled to the brim and no further", friend.mana, 300);
  check("…for only the 20 it had room for", Math.round(300 - mage.mana), 20);
  check("…and the siphon stops there", [mage.order !== "cast", drainBuffs(friend)], [true, []]);
  DRAIN.targetFlags = ["air", "ground", "organic", "enemy"];
}
{
  // LIFE: the Dark Ranger heals for what came off, not for the rate — a victim at 10 hp is worth
  // 10 — and the kill is hers.
  const { w, ranger, victim } = pair();
  DRAIN.levelData[0].data = [25, 0];
  DRAIN.levelData[0].cost = 75;
  ranger.mana = 300;
  ranger.hp = 100;
  victim.hp = 10;
  victim.weapon = null; // …and cannot hit back: her hit points are the reading
  victim.weapons = [];
  let killer = null;
  w.deathObserver = (u, k) => { if (u === victim) killer = k ? k.id : null; };
  w.issueCast(ranger.id, "AHdr", victim.id);
  step(w, 2);
  check("a life drain heals the caster for no more than it took", Math.round(ranger.hp), 110);
  check("…and the body it finishes is the caster's kill", killer, ranger.id);
}
DRAIN.levelData[0].data = [25, 0];
DRAIN.levelData[0].cost = 75;

// --- a MAGIC LEASH is kept like a drain and is not one ------------------------------------
//
// Aerial Shackles (`Amls`) is the same channel with the same teardown, and its `mls1` is "Damage
// per Second": the held flyer is hurt and the Dragonhawk Rider gains nothing by it. Its damage
// sits in the drain's buff group, so the transfer above once healed the rider for all of it.
{
  const LEASH = { ...DRAIN, id: "Amls", code: "Amls", levelData: [{ ...DRAIN.levelData[0], area: NaN, duration: 40, heroDuration: 10, data: [30] }] };
  const w = world();
  w.abilities = { get: (id) => (id === "Amls" ? LEASH : undefined), all: () => [LEASH], buffFx: () => [] };
  const rider = add(w, { x: 0, y: 0, mana: 300, maxMana: 300, name: "Dragonhawk Rider" });
  rider.abilities = [{ id: "Amls", code: "Amls", level: 1, cooldownLeft: 0, autocastOn: false }];
  const gryphon = add(w, { x: 200, y: 0, team: 1, owner: 1, name: "Gryphon" });
  w.issueCast(rider.id, "Amls", gryphon.id);
  rider.hp = 100;
  step(w, 5);
  // The first bite as they close, then one a second (tools/abilities-lab D 1084).
  check("the shackled unit takes 30 as they close and 30 a second", [150, 180].includes(500 - Math.round(gryphon.hp)), true);
  check("…and the rider is healed by none of it", rider.hp, 100);
}

// --- two drains on one unit are two drains ------------------------------------------------
//
// The drain buffs were one per unit, so a second caster's cast took the first one's over: the
// first went on channelling, its beam up, and nothing moved to it any more.
{
  const still = { weapon: null, weapons: [], oldWeapons: [], hp: 5000, maxHp: 5000 };
  const ab = () => [{ id: "ANdr", code: "AHdr", level: 1, cooldownLeft: 0, autocastOn: false }];
  const w = world();
  const first = add(w, { ...still, x: 0, y: 0, mana: 300, maxMana: 300 });
  const second = add(w, { ...still, x: 400, y: 0, mana: 300, maxMana: 300 });
  const victim = add(w, { ...still, x: 200, y: 0, team: 1, owner: 1 });
  first.abilities = ab();
  second.abilities = ab();
  first.hp = second.hp = 1000;
  w.issueCast(first.id, "AHdr", victim.id);
  step(w, 1);
  w.issueCast(second.id, "AHdr", victim.id);
  step(w, 1); // it turns round to face her first
  const at = [first.hp, second.hp, victim.hp];
  step(w, 2);
  check("both casters heal, 25 a second each", [first.hp - at[0], second.hp - at[1]].map((x) => Math.round(x)), [50, 50]);
  check("…for what their victim lost, 50 a second", Math.round(at[2] - victim.hp), 100);
  // One of them lets go: the other's drain is not stripped with it.
  w.issueMove(second.id, 800, 400);
  step(w, 0.2);
  const hp = first.hp;
  step(w, 1);
  check("one caster letting go leaves the other draining", Math.round(first.hp - hp), 25);
  check("…with one drain left on the victim", drainBuffs(victim), ["dot"]);
}
// …and two Blood Mages may siphon EACH OTHER: each pays the other, nothing comes of it, and
// neither bar is filled from nowhere.
{
  const ab = () => [{ id: "ANdr", code: "AHdr", level: 1, cooldownLeft: 0, autocastOn: false }];
  const w = world();
  const a = add(w, { x: 0, y: 0, weapon: null, weapons: [], mana: 200, maxMana: 300 });
  const b = add(w, { x: 200, y: 0, weapon: null, weapons: [], team: 1, owner: 1, mana: 200, maxMana: 300 });
  a.abilities = ab();
  b.abilities = ab();
  DRAIN.levelData[0].data = [0, 15];
  DRAIN.levelData[0].cost = 0;
  w.issueCast(a.id, "AHdr", b.id);
  w.issueCast(b.id, "AHdr", a.id);
  step(w, 3);
  check("two mages siphoning each other make no mana", Math.round(a.mana + b.mana), 400);
  check("…with both channels running", [a.order, b.order], ["cast", "cast"]);
  DRAIN.levelData[0].data = [25, 0];
  DRAIN.levelData[0].cost = 75;
}

console.log(`\n${failed ? `${failed} FAILED` : "all passed"}`);
process.exit(failed ? 1 : 0);
