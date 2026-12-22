// Headless check of the SIM entry points behind two map-compatibility passes: trigger-dealt
// damage (`SimWorld.damageTarget` ← `UnitDamageTarget`, pass 2) and the range question
// (`unitInRange`/`unitInRangeXY` ← `IsUnitInRange`, pass 4). Both are arithmetic a native can
// only pass through, which is why they are pinned here rather than in the natives' own test.
//
// This is how a custom map's spells deal damage at all: a map that rebuilt its spells on
// unrelated bases does its own arithmetic and then calls the native. 38 call sites across the
// eleven maps in the install's own `Maps\Download`, 24 of them DotA's.
//
// What is pinned here is the three ways it is NOT a swing:
//   * it carries the damage TABLE, because that is what passing an `attacktype` is for, and
//     the target's ARMOUR for DAMAGE_TYPE_NORMAL alone (Hive Facts Megathread fact 35, #402)…
//   * …but none of a swing's rolled procs, and it makes no weapon-on-armour clang unless the
//     native's own `attack` flag says it was one; and
//   * `DAMAGE_TYPE_UNIVERSAL` bypasses both multipliers AND magic immunity, which is the only
//     thing in the damagetype enum that changes the number.
//
// The expected multipliers are COMPUTED from the game's own table rather than transcribed, so
// this cannot drift from `Units\MiscGame.txt` (AGENTS.md: never hand-transcribe a derived value).
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { damageMultiplier, armorDamageReduction } = require(join(REPO, ".sim-build", "src", "data", "gameplayConstants.js"));
const { AttackType, ArmorType } = require(join(REPO, ".sim-build", "src", "data", "enums.js"));

const N = 128;
const newWorld = () =>
  new SimWorld(new PathingGrid({ width: N, height: N, flags: new Uint8Array(N * N).fill(0x40) }, [0, 0]), 1,
    { get: () => undefined, has: () => false, buffFx: () => [] },
    { get: () => undefined, has: () => false },
    { get: () => ({ priority: 0, buffType: "", abilities: [], upgradesUsed: [], moveHeight: 0, defUp: 2 }), has: () => false });

let world = newWorld();
let nextId = 1;
function unit(over = {}) {
  const u = {
    id: nextId++, owner: 0, team: 0, typeId: "hfoo", x: 500, y: 500, prevX: 500, prevY: 500,
    hp: 1000, maxHp: 1000, mana: 0, maxMana: 0, buffs: [], inventory: [], weapons: [], abilities: [],
    isHero: false, building: null, mechanical: false, flying: false, invulnerable: false,
    neutralPassive: false, isIllusion: false, isSummon: false, race: "human", level: 1, xp: 0,
    xpSuspended: false, skillPoints: 0, hpRegen: 0, manaRegen: 0, baseMaxHp: 1000, baseMaxMana: 0,
    baseHpRegen: 0, baseManaRegen: 0, baseArmor: 0, armor: 0, armorType: ArmorType.Medium,
    baseSpeed: 270, speed: 270, radius: 16, footprint: 0, order: "idle", targetId: null,
    path: [], waypoint: 0, moving: false, facing: 0, pendingCast: null, followLeaderId: null,
    inCombat: false, working: false, atNode: false, noCollision: false, stallT: 0, waitT: 0,
    gaveUp: false, acquireT: 0, arrowShot: null, constructing: 0, cooldownLeft: 0, linkT: 0,
    linkGroup: [], repathT: 0, stunned: false, magicImmune: false, detectRadius: 0, summonLeft: 0,
    immolation: "", cloakBurnTick: 0, spellShieldCooldown: 0, vanished: false, illusionDamageTaken: 1,
    garrison: [], orderQueue: [], itemCooldowns: new Map(),
    baseStr: 0, baseAgi: 0, baseInt: 0, startStr: 0, startAgi: 0, startInt: 0,
    str: 0, agi: 0, int: 0, strPerLevel: 0, agiPerLevel: 0, intPerLevel: 0, primaryAttr: 0,
    ...over,
  };
  world.units.set(u.id, u);
  return u;
}
// common.j damagetype indices: DAMAGE_TYPE_NORMAL 4, _FIRE 8, _MAGIC 14, _UNIVERSAL 26.
const NORMAL = { attack: true, ranged: false, attackType: AttackType.Normal, magic: false, universal: false, damageType: 4 };

let failed = 0;
function check(what, got, want) {
  const ok = Math.abs(got - want) < 1e-6 || got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `\n        want ${want}, got ${got}`}`);
}

// --- 1. the damage TABLE is applied -------------------------------------------------------
// Normal vs Medium is the table's best-known entry (×1.5) and Normal vs Fortified its worst
// (×0.7) — so the same 100 damage is two very different numbers depending only on who is hit.
// (Note which armour is which: the −30% row is FORTIFIED, not Heavy. Normal vs Heavy is a flat
// 1.0, and Heavy's real weakness is Magic at ×2.0. The expectations below are computed from
// `damageMultiplier` rather than typed, so the test is right even where a comment is not.)
{
  world = newWorld();
  const src = unit();
  const medium = unit({ armorType: ArmorType.Medium });
  const fort = unit({ armorType: ArmorType.Fort });
  const dealtM = world.damageTarget(src.id, medium.id, 100, NORMAL);
  const dealtF = world.damageTarget(src.id, fort.id, 100, NORMAL);
  check("Normal vs Medium is the table's own", dealtM, 100 * damageMultiplier(AttackType.Normal, ArmorType.Medium));
  check("Normal vs Fortified likewise", dealtF, 100 * damageMultiplier(AttackType.Normal, ArmorType.Fort));
  check("…and they are not the same number", dealtM === dealtF, false);
  check("the target lost exactly what landed", medium.hp, 1000 - dealtM);
}

// --- 2. …and so is the target's ARMOUR ----------------------------------------------------
{
  world = newWorld();
  const src = unit();
  const t = unit({ armor: 5, armorType: ArmorType.Medium });
  const dealt = world.damageTarget(src.id, t.id, 100, NORMAL);
  const want = 100 * damageMultiplier(AttackType.Normal, ArmorType.Medium) * (1 - armorDamageReduction(5));
  check("armour reduces DAMAGE_TYPE_NORMAL trigger damage", dealt, want);
  // …and nothing else: "armour reduces only DAMAGE_TYPE_NORMAL" (fact 35, issue #402). The
  // table still grades it — that is the attack type's — but the armour VALUE does not.
  const fire = world.damageTarget(src.id, t.id, 100, { ...NORMAL, damageType: 8 });
  check("DAMAGE_TYPE_FIRE ignores the armour, keeps the table", fire, 100 * damageMultiplier(AttackType.Normal, ArmorType.Medium));
  const unknown = world.damageTarget(src.id, t.id, 100, { ...NORMAL, damageType: 0 });
  check("…and so does DAMAGE_TYPE_UNKNOWN", unknown, 100 * damageMultiplier(AttackType.Normal, ArmorType.Medium));
}

// --- 2b. NEGATIVE armour is its own curve, with a floor (issue #292) -----------------------
// Liquipedia "Armor": multiplier = 2 − 0.94^(−armour), capped at −20. Not in any game file.
{
  const near = (a, b) => Math.abs(a - b) < 0.0005;
  check("−5 armour is ×1.266", near(1 - armorDamageReduction(-5), 1.266), true);
  check("−10 armour is ×1.461, not the linear ×1.60", near(1 - armorDamageReduction(-10), 1.461), true);
  check("−20 armour is ×1.710", near(1 - armorDamageReduction(-20), 1.710), true);
  check("…and −30 is no worse", armorDamageReduction(-30), armorDamageReduction(-20));
  check("the two branches meet at zero", armorDamageReduction(0), 0);
  // …counted in WHOLE points, rounded toward zero first (Hive Facts Megathread fact 39, #416).
  check("−0.5 armour amplifies nothing", 1 - armorDamageReduction(-0.5), 1);
  check("−3.9 armour is −3's", armorDamageReduction(-3.9), armorDamageReduction(-3));
  check("−20.7 armour is the floor's −20", armorDamageReduction(-20.7), armorDamageReduction(-20));
  check("−20 is 170.99 from 100", Math.round(10000 * (1 - armorDamageReduction(-20))) / 100, 170.99);
  world = newWorld();
  const src = unit();
  const t = unit({ armor: -10, armorType: ArmorType.Medium });
  const dealt = world.damageTarget(src.id, t.id, 100, NORMAL);
  check("the blow uses it", near(dealt / (100 * damageMultiplier(AttackType.Normal, ArmorType.Medium)), 1.461), true);
}

// --- 3. magic immunity, and what goes through it ------------------------------------------
// "DAMAGED does not fire (no damage) for damage types fire, cold, lightning, divine, magic,
// sonic, force, death, mind, plant, defensive; nor for Spirit Link and Shadow Strike; nor for
// anything of ATTACK_TYPE_MAGIC" (Hive Facts Megathread fact 49, issue #403).
{
  world = newWorld();
  const src = unit();
  const t = unit({ magicImmune: true });
  const chaos = { ...NORMAL, attack: false, attackType: AttackType.Chaos };
  const magic = { ...chaos, magic: true, damageType: 14 };
  check("a magic-immune target takes no DAMAGE_TYPE_MAGIC", world.damageTarget(src.id, t.id, 100, magic), 0);
  check("…and lost no hit points for it", t.hp, 1000);
  for (const [name, type] of [["FIRE", 8], ["COLD", 9], ["LIGHTNING", 10], ["DIVINE", 13], ["SONIC", 15], ["FORCE", 17],
    ["DEATH", 18], ["MIND", 19], ["PLANT", 20], ["DEFENSIVE", 21], ["SPIRIT_LINK", 24], ["SHADOW_STRIKE", 25]]) {
    check(`…nor DAMAGE_TYPE_${name}`, world.damageTarget(src.id, t.id, 100, { ...chaos, damageType: type }), 0);
  }
  check("…nor anything of ATTACK_TYPE_MAGIC, a NORMAL blow included",
    world.damageTarget(src.id, t.id, 100, { ...NORMAL, attackType: AttackType.Magic }), 0);
  check("…even a UNIVERSAL one", world.damageTarget(src.id, t.id, 100, { ...chaos, attackType: AttackType.Magic, universal: true, damageType: 26 }), 0);
  check("nothing came off through any of it", t.hp, 1000);
  // What is not on the list hits a spell-immune body as it hits anyone.
  for (const [name, type] of [["NORMAL", 4], ["ENHANCED", 5], ["POISON", 11], ["ACID", 16], ["DEMOLITION", 22]]) {
    check(`DAMAGE_TYPE_${name} hits a spell-immune target`, world.damageTarget(src.id, t.id, 10, { ...chaos, damageType: type }) > 0, true);
  }
  // Universal is the one that goes through: no table, no armour, no immunity.
  const universal = { ...chaos, universal: true, damageType: 26 };
  check("DAMAGE_TYPE_UNIVERSAL goes through immunity", world.damageTarget(src.id, t.id, 100, universal), 100);
  const armoured = unit({ armor: 10, armorType: ArmorType.Large });
  check("…and past the table and the armour, undivided",
    world.damageTarget(src.id, armoured.id, 100, { ...NORMAL, universal: true, damageType: 26 }), 100);
}

// --- 3b. a BANISHED target (Hive Facts Megathread fact 38, issue #409) ----------------------
// "ATTACK_TYPE_MAGIC hits with normal/fire/magic/universal damage types; ATTACK_TYPE_NORMAL
// (spells) hits with every type but DAMAGE_TYPE_NORMAL; no other attack type does damage. Those
// that hit deal 1.66× what they do unbanished." (JASS's ATTACK_TYPE_NORMAL is our Spells.)
{
  world = newWorld();
  const src = unit();
  const plain = unit({ armorType: ArmorType.Medium });
  const banished = unit({ armorType: ArmorType.Medium, ethereal: true });
  const blow = (attackType, damageType) => ({ ...NORMAL, attack: false, attackType, damageType });
  const both = (attackType, damageType) => [
    world.damageTarget(src.id, plain.id, 100, blow(attackType, damageType)),
    world.damageTarget(src.id, banished.id, 100, blow(attackType, damageType)),
  ];
  for (const [name, type] of [["NORMAL", 4], ["FIRE", 8], ["MAGIC", 14], ["UNIVERSAL", 26]]) {
    const [p, b] = both(AttackType.Magic, type);
    check(`ATTACK_TYPE_MAGIC + DAMAGE_TYPE_${name} hits a banished unit for 1.66×`, b, p * 1.66);
  }
  for (const [name, type] of [["COLD", 9], ["DIVINE", 13]]) {
    check(`ATTACK_TYPE_MAGIC + DAMAGE_TYPE_${name} does not`, both(AttackType.Magic, type)[1], 0);
  }
  for (const [name, type] of [["FIRE", 8], ["MAGIC", 14], ["UNKNOWN", 0]]) {
    const [p, b] = both(AttackType.Spells, type);
    check(`ATTACK_TYPE_NORMAL (spells) + DAMAGE_TYPE_${name} hits for 1.66×`, b, p * 1.66);
  }
  check("ATTACK_TYPE_NORMAL (spells) + DAMAGE_TYPE_NORMAL does not", both(AttackType.Spells, 4)[1], 0);
  for (const at of [AttackType.Normal, AttackType.Pierce, AttackType.Siege, AttackType.Chaos, AttackType.Hero]) {
    check(`ATTACK_TYPE ${at} does nothing to a banished unit, even DAMAGE_TYPE_MAGIC`, both(at, 14)[1], 0);
  }
}

// --- 4. invulnerable, dead, and nothing --------------------------------------------------
{
  world = newWorld();
  const src = unit();
  const divine = unit({ invulnerable: true });
  check("an invulnerable target takes nothing", world.damageTarget(src.id, divine.id, 500, NORMAL), 0);
  const corpse = unit({ hp: 0 });
  check("a dead one is not damaged again", world.damageTarget(src.id, corpse.id, 500, NORMAL), 0);
  check("a target that is not there is 0", world.damageTarget(src.id, 9999, 500, NORMAL), 0);
  const t = unit();
  check("zero damage is zero", world.damageTarget(src.id, t.id, 0, NORMAL), 0);
  check("…and so is negative", world.damageTarget(src.id, t.id, -50, NORMAL), 0);
  check("…and neither touched the bar", t.hp, 1000);
}

// --- 5. it is not a swing -----------------------------------------------------------------
// `hits` is the weapon-on-armour clang the renderer plays. A spell's damage out of nowhere
// makes none; the native's own `attack` flag is the only thing that says otherwise.
{
  world = newWorld();
  const src = unit();
  const t = unit();
  world.damageTarget(src.id, t.id, 50, { ...NORMAL, attack: false });
  check("a trigger's spell damage makes no hit", world.hits.length, 0);
  world.damageTarget(src.id, t.id, 50, { ...NORMAL, attack: true });
  check("…and an attack-flagged one does", world.hits.length, 1);
}

// --- 6. it kills ---------------------------------------------------------------------------
{
  world = newWorld();
  const src = unit();
  const t = unit({ hp: 40, maxHp: 1000, armor: 0, armorType: ArmorType.Medium });
  world.damageTarget(src.id, t.id, 1000, NORMAL);
  check("lethal trigger damage kills", t.hp <= 0, true);
}

// --- 7. IsUnitInRange is measured to the COLLISION ----------------------------------------
// Not centre to centre. That is what "in range" already means everywhere else in this sim
// (`distSkip`: centre distance against `bound + both radii`), and a script that asked the
// question a second way would get a different answer from the engine for the same two units
// standing still. A Tauren and a Peasant are 100 apart in different amounts of space.
{
  world = newWorld();
  const a = unit({ x: 0, y: 0, radius: 16 });
  const b = unit({ x: 300, y: 0, radius: 16 });
  check("centre to centre would be short at 290", world.unitInRange(a.id, b.id, 290), true);
  check("…because both collisions count", world.unitInRange(a.id, b.id, 267), false);
  check("the boundary is inclusive", world.unitInRange(a.id, b.id, 268), true);
  // A bigger body is in range at a distance a smaller one is not — the whole point of the rule.
  const big = unit({ x: 300, y: 0, radius: 72 });
  check("a bigger body reaches further", world.unitInRange(a.id, big.id, 215), true);
  check("…and the small one does not", world.unitInRange(a.id, b.id, 215), false);
  // The POINT form has no far-end collision to add — bare ground has none.
  check("a point counts only the unit's own radius", world.unitInRangeXY(a.id, 300, 0, 284), true);
  check("…and not a second one", world.unitInRangeXY(a.id, 300, 0, 283), false);
  check("a unit that is gone is never in range", world.unitInRange(a.id, 9999, 99999), false);
}

console.log(failed ? `\n${failed} FAILED` : "\nall trigger-damage and range checks passed");
process.exit(failed ? 1 : 0);
