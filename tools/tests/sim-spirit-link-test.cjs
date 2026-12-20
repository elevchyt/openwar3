// Headless check that a DISPEL ends Spirit Link for the unit it lands on. The link is the
// `[Bspl]` buff the cast hangs on every member (spells.ts Aspl, SPIRIT_LINK_GROUP): take it off
// one member — Dispel Magic, Purge, Abolish Magic, a Wand of Negation — and that member stops
// sharing, in both directions, while the rest of the group stays linked among themselves.
// Also the two rules of the share itself: only an ENEMY's blow is spread, and a share is never
// fatal (it leaves the member at 1 hit point and dispels its link). And, beside it, the buff
// POLARITY the Status tooltip colours by (SimBuff.hostile): who laid the buff.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failed = 0;
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok ? "" : `  want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`}`);
};
const W = 64;
const w = new SimWorld(new PathingGrid({ width: W, height: W, flags: new Uint8Array(W * W) }, [0, 0]), 1);
const add = (id, x, team = 0) => w.add({
  id, owner: team, team, typeId: "ogru", x, y: 1000, facing: 0,
  hp: 1000, maxHp: 1000, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
  speed: 270, turnRate: 6, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
  sightDay: 1800, sightNight: 1800, flying: false, mechanical: false, invulnerable: false,
  race: "orc", isBuilding: false, foodCost: 1, goldCost: 0, lumberCost: 0, upgrades: [],
  moveType: "foot", collisionSize: 16, canFlee: true, targetedAs: "ground", deathTime: 2,
  name: "Grunt", worker: null, depotGold: false, depotLumber: false, castPoint: 0, castBackswing: 0,
  weapons: [], oldWeapons: [],
});
const [a, b, c] = [add(1, 1000), add(2, 1100), add(3, 1200)];
const foe = add(9, 1500, 1); // an enemy to deal the blows — only an enemy's are shared
const ids = [a.id, b.id, c.id];
for (const u of [a, b, c]) {
  // What spells.ts Aspl leaves on every member: the link state and the buff that IS it.
  u.linkGroup = [...ids]; u.linkT = 75; u.linkShare = 0.5;
  u.buffs.push({ kind: "mark", group: "spiritlink", timeLeft: 75, total: 75, sourceId: a.id, value: 0, value2: 0, art: "", fx: [], buffId: "Bspl", delay: 0 });
}
const tick = () => w.tick(1 / 60);
tick();
check("linked, all three keep their link through a tick", [a, b, c].map((u) => u.linkT > 0), [true, true, true]);

// 90 damage on A: half is shared, 15 to each of the three.
const kept = w.spiritLinkSplit(a, 90, foe);
check("a blow is spread over all three", [kept, b.hp, c.hp], [60, 985, 985]);
check("an ALLY's blow is not shared", [w.spiritLinkSplit(a, 90, b), b.hp, c.hp], [90, 985, 985]);
check("…nor one the unit dealt itself", w.spiritLinkSplit(a, 90, a), 90);
check("…nor one with no attacker", w.spiritLinkSplit(a, 90, undefined), 90);

console.log("A share that would kill C");
c.hp = 10;
const keptFatal = w.spiritLinkSplit(a, 90, foe);
check("A still takes its part", keptFatal, 60);
check("C is left at 1 hit point, alive", [c.hp, c.dead ?? false], [1, false]);
check("…and C's link is dispelled", [c.linkT, c.buffs.some((x) => x.group === "spiritlink"), a.linkGroup], [0, false, [a.id, b.id]]);
check("B shared as usual", b.hp, 970);
// Put C back in the group for the dispel checks below.
c.hp = 985;
for (const u of [a, b, c]) u.linkGroup = [...ids];
c.linkT = 75; c.linkShare = 0.5;
c.buffs.push({ kind: "mark", group: "spiritlink", timeLeft: 75, total: 75, sourceId: a.id, value: 0, value2: 0, art: "", fx: [], buffId: "Bspl", delay: 0 });
b.hp = 985;

console.log("SPELL damage is shared too");
{
  const [ha, hb, hc] = [a.hp, b.hp, c.hp];
  const took = w.spellApi.spellDamage(a, 90, foe.id);
  check("an enemy's spell: A keeps 60, B and C take 15 each", [took, ha - a.hp, hb - b.hp, hc - c.hp], [60, 60, 15, 15]);
  const [ha2, hb2] = [a.hp, b.hp];
  w.spellApi.spellDamage(a, 90, b.id);
  check("…an ally's spell is not shared", [ha2 - a.hp, hb2 - b.hp], [90, 0]);
  a.hp = 1000; b.hp = 985; c.hp = 985;
}

console.log("Dispel Magic on B");
w.spellApi.dispel(b);
tick();
check("B's buff is gone", b.buffs.some((x) => x.group === "spiritlink"), false);
check("…and so is its link", [b.linkT, b.linkGroup], [0, []]);
check("…and A and C no longer count it", [a.linkGroup, c.linkGroup], [[a.id, c.id], [a.id, c.id]]);
const bBefore = b.hp, cBefore = c.hp;
const kept2 = w.spiritLinkSplit(a, 90, foe);
check("a blow on A is spread over A and C only", [kept2, b.hp, c.hp - cBefore], [67.5, bBefore, -22.5]);
check("a blow on B is all B's", w.spiritLinkSplit(b, 90, foe), 90);

console.log("Purge on C as well leaves A alone");
w.spellApi.dispel(c);
tick();
check("A is linked to nobody it can share with", w.spiritLinkSplit(a, 90, foe), 90);

console.log("Buff polarity (SimBuff.hostile)");
w.spellApi.applyBuff(a, { kind: "haste", group: "bloodlust", timeLeft: 40, sourceId: b.id, value: 0.25 });
w.spellApi.applyBuff(a, { kind: "miss", group: "curse", timeLeft: 60, sourceId: foe.id, value: 0.33 });
w.spellApi.applyBuff(a, { kind: "stun", group: "orphan-stun", timeLeft: 2, sourceId: 777, value: 0 });
w.spellApi.applyBuff(a, { kind: "armor", group: "orphan-armor", timeLeft: 2, sourceId: 777, value: 2 });
const pol = (g) => !!a.buffs.find((x) => x.group === g)?.hostile;
check("an ally's Bloodlust is positive, an enemy's Curse negative", [pol("bloodlust"), pol("curse")], [false, true]);
check("with no source, the kind decides", [pol("orphan-stun"), pol("orphan-armor")], [true, false]);
w.spellApi.applyBuff(a, { kind: "haste", group: "bloodlust", timeLeft: 40, sourceId: foe.id, value: 0.25 });
check("a refresh by the other side flips it", pol("bloodlust"), true);

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
