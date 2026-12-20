// Headless check of the ORDER a blow is dealt in, where the engine's own hits are concerned —
// the rules the Hive "Game & Editor — Facts Megathread" measured with probes on Reforged 3.0.x
// (the behaviour we lift every version to) and that no file in the install states:
//
//   * fact 36 — Bash's bonus damage is its OWN hit, fired before the attack hit; and setting an
//     attack's damage to 0 does not stop its on-hit effects (the poison still lands, Bash still
//     stuns). A blow a script zeroed CONNECTED; a dodged one did not (issue #413).
//
// The script half of the damage events is tools/tests/sim-damage-hook-test.cjs; this file is the
// engine's own hits, seen through the same hook.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));

const lvl = (o = {}) => ({
  cost: 0, cooldown: 0, duration: 0, heroDuration: 0, castRange: 0, area: 0, castTime: 0,
  data: new Array(9).fill(NaN), dataStr: new Array(9).fill(""), buffs: [], summon: "", ...o,
});
const abil = (id, code, level, o = {}) => ({
  id, code, levels: 1, levelData: [lvl(level)], missileArt: "", targetArt: "", targetAttach: [],
  casterArt: "", specialArt: "", buffFx: [], buffArt: "", targetFlags: [], ...o,
});

// Bash (`AHbh`): DataA 20 % chance, DataC 25 Damage Bonus, Dur 2 / HeroDur 1 (AbilityData.slk).
const AHbh = abil("AHbh", "AHbh", { duration: 2, heroDuration: 1, data: [20, 0, 25, 0] });
// Slow Poison (`Aspo`, the Dryad's): DataA 4 dps, DataB 0.5 move, DataC 0.25 attack, Dur 5/1.
const Aspo = abil("Aspo", "Aspo", { duration: 5, heroDuration: 1, data: [4, 0.5, 0.25, 1] }, { targetFlags: ["air", "ground", "organic"] });
const ABILITIES = Object.fromEntries([AHbh, Aspo].map((a) => [a.id, a]));

let failed = 0;
function check(what, got, want) {
  const ok = typeof want === "number" && typeof got === "number" ? Math.abs(got - want) < 1e-6 : JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

function world() {
  const w = new SimWorld({ width: 4, height: 4, cell: 128, blocked: new Uint8Array(16) }, 1);
  w.abilities = { get: (id) => ABILITIES[id], all: () => Object.values(ABILITIES) };
  w.rng = () => 0.99; // no evasion, no miss, no crit — every roll fails
  return w;
}
let nextId = 1;
function unit(w, over = {}) {
  const u = {
    id: nextId++, owner: 0, team: 0, x: 0, y: 0, hp: 1000, maxHp: 1000, mana: 0, maxMana: 0,
    buffs: [], abilities: [], inventory: [], weapons: [], garrison: [], orderQueue: [],
    arrowShot: null, blackArrow: null, incinerate: null, isHero: false, isSummon: false,
    building: null, mechanical: false, flying: false, invulnerable: false, neutralPassive: false,
    isIllusion: false, race: "human", typeId: "hfoo", level: 1, baseMaxHp: 1000, baseMaxMana: 0,
    baseArmor: 0, armor: 0, armorType: "medium", baseSpeed: 270, speed: 270, hpRegen: 0, manaRegen: 0,
    lifesteal: 0, thorns: 0, swingCrit: false, swingBash: false, magicImmune: false, ethereal: false,
    rangedReduction: 0, pierceTaken: 1, magicTaken: 1, magicReduction: 0, linkShare: 0, linkT: 0, linkGroup: [],
    ...over,
  };
  w.units.set(u.id, u);
  return u;
}
const skill = (id) => ({ id, code: ABILITIES[id].code, level: 1, cooldownLeft: 0, autocastOn: false });
// A Hero-type melee weapon of a flat 100 (no dice), as a Mountain King swings.
const weapon = () => ({ damage: 100, dice: 0, sides: 0, cooldown: 1, damagePoint: 0, backswing: 0, range: 90, ranged: false, attackType: "hero", weaponSound: "MetalHeavyBash" });

console.log("\nBash's bonus is a hit of its own, BEFORE the swing (fact 36, #413)");
{
  const w = world();
  const mk = unit(w, { isHero: true, typeId: "Hmkg", abilities: [skill("AHbh")], swingBash: true });
  const foe = unit(w, { owner: 1, team: 1, armorType: "medium" });
  const seen = [];
  w.damageHook = (phase, blow) => { if (phase === "damaging") seen.push([blow.amount, blow.isAttack]); };
  w.dealDamage(mk, foe, weapon());
  check("two DAMAGING events: the 25 bonus first, then the 100 swing (the only attack)", seen, [[25, false], [100, true]]);
  check("…and the stun went on", foe.buffs.some((b) => b.kind === "stun"), true);
}
{
  // With nobody listening, a bash is worth exactly what it was when the 25 rode in the swing:
  // the two hits are graded by the same weapon's table and the same armour.
  const w = world();
  const mk = unit(w, { isHero: true, abilities: [skill("AHbh")], swingBash: true });
  const foe = unit(w, { owner: 1, team: 1, armor: 3, armorType: "medium" });
  const ref = unit(w, { owner: 1, team: 1, armor: 3, armorType: "medium" });
  const plain = unit(w, { isHero: true });
  w.dealDamage(mk, foe, weapon());
  w.dealDamage(plain, ref, { ...weapon(), damage: 125 }); // the old folded swing: 100 + 25
  check("a bashing swing takes what a 125 swing takes", 1000 - foe.hp, 1000 - ref.hp);
}

console.log("\na swing a script zeroed still CONNECTED: its on-hit effects land (fact 36, #413)");
{
  const w = world();
  const dryad = unit(w, { abilities: [skill("Aspo")] });
  const foe = unit(w, { owner: 1, team: 1 });
  w.damageHook = (phase, blow) => { if (phase === "damaging" && blow.isAttack) blow.amount = 0; };
  w.dealDamage(dryad, foe, { ...weapon(), attackType: "pierce" });
  check("nothing came off", foe.hp, 1000);
  check("…but Slow Poison went on all the same", foe.buffs.some((b) => b.kind === "dot"), true);
  const mk = unit(w, { isHero: true, abilities: [skill("AHbh")], swingBash: true });
  const foe2 = unit(w, { owner: 1, team: 1 });
  w.dealDamage(mk, foe2, weapon());
  check("a zeroed bashing swing still stuns", foe2.buffs.some((b) => b.kind === "stun"), true);
  check("…and only the bonus (an ability's hit, not the attack) came off", 1000 - foe2.hp > 0, true);
}
{
  // …and a DODGED one did not: no poison off a swing the target evaded.
  const w = world();
  w.rng = () => 0; // every roll succeeds — the Evasion included
  const ev = { ...abil("AEev", "AEev", { data: [1] }) };
  w.abilities = { get: (id) => (id === "AEev" ? ev : ABILITIES[id]), all: () => [...Object.values(ABILITIES), ev] };
  const dryad = unit(w, { abilities: [skill("Aspo")] });
  const dh = unit(w, { owner: 1, team: 1, isHero: true, abilities: [{ id: "AEev", code: "AEev", level: 1, cooldownLeft: 0, autocastOn: false }] });
  w.dealDamage(dryad, dh, { ...weapon(), attackType: "pierce" });
  check("an evaded swing carries no poison", dh.buffs.some((b) => b.kind === "dot"), false);
}

console.log("\nBash rides a RANGED shot too, and an evaded blow stuns nobody");
{
  // A missile slot (an Eredar Warlock, a Mountain King's orb-woken shot): the shot carries the
  // bash from the loosing, lands the 25 ahead of itself and stuns where it hits.
  const bow = { ...weapon(), ranged: true, weaponType: "missile", attackType: "pierce", missileSpeed: 900, launchX: 0, launchY: 0, launchZ: 0, impactZ: 0, targetCount: 1, areaFull: 0, splashTargets: [] };
  const shoot = (foeOver = {}) => {
    const w = world();
    const sh = unit(w, { isHero: true, facing: 0, radius: 16, flyHeight: 0, abilities: [skill("AHbh")], swingBash: true });
    const foe = unit(w, { owner: 1, team: 1, x: 200, radius: 16, flyHeight: 0, cloaked: false, devouring: 0, devouredBy: 0, garrisonHost: 0, constructing: 0, inMine: false, ...foeOver });
    sh.swingTargetId = foe.id;
    const seen = [];
    w.damageHook = (phase, blow) => { if (phase === "damaging") seen.push([blow.amount, blow.isAttack]); };
    w.spawnProjectile(sh, foe, bow);
    for (let i = 0; i < 20 && w.projectiles.size; i++) w.tickProjectiles(0.1);
    return { foe, seen };
  };
  const { foe, seen } = shoot();
  check("the shot lands the 25 bonus first, then itself", seen, [[25, false], [100, true]]);
  check("…and stuns what it hit", foe.buffs.some((b) => b.kind === "stun"), true);
  check("…a magic-immune one included", shoot({ magicImmune: true }).foe.buffs.some((b) => b.kind === "stun"), true);
}
{
  const w = world();
  w.rng = () => 0; // every roll succeeds — the Evasion included
  const ev = { ...abil("AEev", "AEev", { data: [1] }) };
  w.abilities = { get: (id) => (id === "AEev" ? ev : ABILITIES[id]), all: () => [...Object.values(ABILITIES), ev] };
  const mk = unit(w, { isHero: true, abilities: [skill("AHbh")], swingBash: true });
  const dh = unit(w, { owner: 1, team: 1, isHero: true, abilities: [{ id: "AEev", code: "AEev", level: 1, cooldownLeft: 0, autocastOn: false }] });
  w.dealDamage(mk, dh, weapon());
  check("an EVADED bashing swing stuns nobody", dh.buffs.some((b) => b.kind === "stun"), false);
  check("…and lands no bonus either", dh.hp, 1000);
}

console.log("\nStorm Bolt and Firebolt send 0-damage event hits beside the real one (fact 37, #414)");
{
  // Storm Bolt `AHtb` DataA 100, Firebolt `ANfb` DataA 100, Hurl Boulder `ACtb` on Storm Bolt's
  // shape under its own code — none of these rows' art matters to the order.
  const bolt = (id) => abil(id, id, { duration: 1, heroDuration: 1, data: [100] });
  const defs = { AHtb: bolt("AHtb"), ANfb: bolt("ANfb"), ACtb: bolt("ACtb") };
  const hits = (code, hooked) => {
    const w = world();
    const caster = unit(w, { isHero: true });
    const foe = unit(w, { owner: 1, team: 1, armorType: "none" });
    const seen = [];
    if (hooked) w.damageHook = (phase, blow) => seen.push(`${phase} ${blow.amount}`);
    else w.captureDamage = true;
    w.applySpellEffect(code, 1, caster, { targetId: foe.id, x: foe.x, y: foe.y }, defs[code]);
    if (!hooked) for (const e of w.damageEvents) seen.push(`damaged ${e.amount}`);
    return { seen, foe };
  };
  const sb = hits("AHtb", true);
  check("Storm Bolt: a 0 hit, then the 100", sb.seen, ["damaging 0", "damaged 0", "damaging 100", "damaged 100"]);
  check("…which still deals its 100 and stuns", [1000 - sb.foe.hp, sb.foe.buffs.some((b) => b.kind === "stun")], [100, true]);
  check("Firebolt: 0, 100, 0", hits("ANfb", true).seen, ["damaging 0", "damaged 0", "damaging 100", "damaged 100", "damaging 0", "damaged 0"]);
  check("…on the queued path (a map that only listens) too", hits("ANfb", false).seen, ["damaged 0", "damaged 100", "damaged 0"]);
  check("Hurl Boulder was not measured, and sends the real hit alone", hits("ACtb", true).seen, ["damaging 100", "damaged 100"]);
}

console.log(failed ? `\n${failed} FAILED` : "\nall damage-order checks passed");
process.exit(failed ? 1 : 0);
