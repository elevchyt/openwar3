// Misses, area damage and percentage damage, against FunnyWarcraft3's "Everything about Misses",
// "… AoE Damage" and "… Negative Damage" — the live client. Timestamps are on the checks. High
// ground itself is sim-high-ground's.
//
// Run: pnpm sim:test
const stock = require("../stock-world.cjs").openStockWorld();
if (!stock) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
const { world, spawn, run, check, finish, C } = stock;
const buff = (w, u, kind, group, value, over = {}) =>
  w.applyBuffInternal(u, { kind, group, value, value2: 0, timeLeft: 600, sourceId: u.id, ...over });
/** A body that only stands there: no weapon, no armour, no regeneration, and all the life in the world. */
const dummy = (w, x, y, type = "hfoo") => {
  const u = spawn(w, type, x, y, 1, { weapons: [] });
  u.weapon = null; u.maxHp = u.hp = u.baseMaxHp = 1e5; u.armor = u.baseArmor = 0; u.hpRegen = u.baseHpRegen = 0; u.speed = u.baseSpeed = 0;
  u.x = x; u.y = y; u.noCollision = true;
  return u;
};
const round = (n, to = 100) => Math.round(n * to) / to;
/** Every blow dealt while `go` runs, as [target id, amount]. */
const blows = (w, go) => {
  const out = [];
  w.damageObserver = (t, amount) => { if (amount > 0) out.push([t.id, round(amount)]); };
  go();
  w.damageObserver = null;
  return out;
};
const texts = (w) => w.drainCombatTexts().filter((t) => t.kind === "miss").map((t) => t.unitId);

console.log("a percentage is of the AVERAGE blow, and may go below nothing (Negative Damage, 0:10-1:34)");
{
  const w = world();
  const bonus = (id, n, level) => {
    const u = spawn(w, id, C, C, 0, { level });
    for (let i = 0; i < n; i++) buff(w, u, "damagePct", `x${i}`, -0.5);
    w.recomputeStats(u);
    const roll = [w.rollDamage(u.weapon), w.rollDamage(u.weapon)];
    w.removeUnit(u.id);
    return [Math.round(u.bonusDamage), roll.every((r) => r >= 0)];
  };
  check("a Frost Wyrm (93-115) under two and three", [bonus("ufro", 2), bonus("ufro", 3)], [[-104, true], [-156, true]]);
  check("a level-1 Blademaster (24-46) under two", bonus("Obla", 2, 1), [-35, true]);
  const wyrm = spawn(w, "ufro", C, C, 0);
  for (let i = 0; i < 3; i++) buff(w, wyrm, "damagePct", `x${i}`, -0.5);
  w.recomputeStats(wyrm);
  check("under three it hurts nobody", Array.from({ length: 50 }, () => w.rollDamage(wyrm.weapon)).every((r) => r === 0), true);
  const lord = spawn(w, "Nfir", C, C + 500, 0, { rank: 3, mana: 500 });
  const foot = spawn(w, "hfoo", C + 100, C + 500, 1, { hp: 420 });
  w.issueCast(lord.id, "ANso", foot.id);
  run(w, 1.5);
  check("Soul Burn is one of the three", foot.buffs.find((b) => b.kind === "damagePct")?.value, -stock.abilities.get("ANso").levelData[2].data[2]);
}

console.log("\nthe miss is rolled once, at the shot, and is written over the shooter (Misses, 4:32)");
/** One attack by a `type` that always misses, on a row of bodies: who was hurt, and who said "miss". */
const missed = (type, spots, { secs = 1.6, prep } = {}) => {
  const w = world();
  const a = spawn(w, type, C, C, 0);
  const row = spots.map((x) => dummy(w, C + x, C));
  w.tick(1 / 32);
  prep?.(a, w);
  buff(w, a, "miss", "curse", 1);
  w.issueAttack(a.id, row[0].id);
  let first = -1;
  const said = [];
  const hit = blows(w, () => {
    for (let t = 0; t < secs; t += 1 / 60) {
      w.tick(1 / 60);
      for (const id of texts(w)) { if (first < 0) first = w.projectiles.size; said.push(id === a.id ? "shooter" : id); }
      if (said.length) w.issueStop?.(a.id);
    }
  });
  return { said, first, hurt: row.map((u) => hit.filter((b) => b[0] === u.id).length) };
};
{
  const g = missed("earc", [400]);
  check("an Archer: one \"miss\", hers, while the arrow is still in the air", [g.said, g.first, g.hurt], [["shooter"], 1, [0]]);
  const h = missed("esen", [180, 260, 330]);
  check("a missed glaive does not bounce (4:31)", [h.said, h.hurt], [["shooter"], [0, 0, 0]]);
  const s = missed("hgry", [300, 380, 450], { secs: 2.4, prep: (a) => { for (const x of a.weapons) x.baseSpillDist = 200; } });
  check("a missed Storm Hammer still goes through the bodies behind (4:36)", [s.said, s.hurt], [["shooter"], [0, 1, 1]]);
  const t = missed("otau", [100], { prep: (a, w) => { w.rng = () => 0; } });
  check("a melee swing says it over the attacker too", [t.said[0], t.hurt], ["shooter", [0]]);
}

console.log("\nartillery does not miss uphill, a tower does (3:37-4:10)");
{
  const uphill = (type) => {
    const w = world();
    w.setCliffLevelField((x) => (x >= C + 200 ? 128 : 0));
    const a = spawn(w, type, C, C, 0);
    const t = dummy(w, C + 500, C);
    w.rng = () => 0;
    w.issueAttack(a.id, t.id);
    let n = 0;
    for (let i = 0; i < 60 * 6 && !n; i++) {
      w.tick(1 / 60);
      n = texts(w).length;
      if (t.hp < t.maxHp) break;
    }
    return n > 0;
  };
  check("Mortar Team, Demolisher, Glaive Thrower, Meat Wagon, Cannon Tower", ["hmtm", "ocat", "ebal", "umtw", "hctw"].map(uphill), Array(5).fill(false));
  check("Guard Tower, Watch Tower, Ancient Protector, an Archer", ["hgtw", "owtw", "etrp", "earc"].map(uphill), Array(4).fill(true));
}

console.log("\na target gone at the damage point is a miss (4:43)");
{
  const gone = (type, near) => {
    const w = world();
    const a = spawn(w, type, C, C, 0);
    const t = dummy(w, C + near, C);
    w.issueAttack(a.id, t.id);
    for (let i = 0; i < 600 && a.swingLeft < 0; i++) w.tick(1 / 60);
    texts(w);
    t.y = C + 1700;
    run(w, 0.6);
    return [texts(w).map((id) => id === a.id), t.hp === t.maxHp];
  };
  check("a Grunt's swing and a Rifleman's shot", [gone("ogru", 100), gone("hrif", 300)], [[[true], true], [[true], true]]);
}

console.log("\na wave shares what is left of its cap (AoE Damage, 2:52 and 5:39)");
{
  const wave = (type, spell, spots) => {
    const w = world();
    const h = spawn(w, type, C, C, 0, { rank: 3, mana: 900, weapons: [], weapon: null });
    const foes = spots.map((x) => dummy(w, C + x, C));
    const got = blows(w, () => { w.issueCast(h.id, spell, 0, C + 600, C); run(w, 2.5); }).filter((b) => foes.some((f) => f.id === b[0]));
      return got.map((b) => b[1]).sort((a, b) => b - a);
  };
  const three = [...Array(5).fill(200), ...Array(5).fill(400), ...Array(3).fill(600)];
  check("Shockwave: ten at 200, the last three 133 each", wave("Otch", "AOsh", three), [...Array(10).fill(200), 133, 133, 133]);
  check("fifteen on one spot: 160 each", wave("Otch", "AOsh", Array(15).fill(300)), Array(15).fill(160));
  check("seventy on one spot: 64 take 37, six nothing", wave("Otch", "AOsh", Array(70).fill(300)), Array(64).fill(37));
  check("Carrion Swarm: three at 200, four at 150", wave("Udre", "AUcs", [200, 200, 200, 500, 500, 500, 500]), [200, 200, 200, 150, 150, 150, 150]);
}

console.log("\nthe capped circles");
{
  const field = (n) => {
    const w = world();
    const h = spawn(w, "Hblm", C, C, 0, { rank: 3, mana: 900, weapons: [], weapon: null });
    const foes = Array.from({ length: n }, () => dummy(w, C + 500, C));
    const got = blows(w, () => { w.issueCast(h.id, "AHfs", 0, C + 500, C); run(w, 11); });
    const one = got.filter((b) => b[0] === foes[0].id).map((b) => b[1]);
    return [one[0], one.at(-1)];
  };
  check("Flame Strike: six take the whole tick, seven share 220 (1:15)", [field(6)[0], field(7)[0]], [36.67, 31.43]);
  check("…and the embers are held to it", field(28)[1], 7.86);
  const w = world();
  const lich = spawn(w, "nskm", C, C, 0, { mana: 900 });
  lich.abilities = [{ id: "ACfn", code: "AUfn", level: 1, cooldownLeft: 0, autocastOn: false }];
  const foes = Array.from({ length: 12 }, (_, i) => dummy(w, C + 400 + (i % 4) * 10, C + Math.floor(i / 4) * 10));
  const got = blows(w, () => { w.issueCast(lich.id, "AUfn", foes[0].id); run(w, 2); });
  check("a creep's Frost Nova: 400 round the ring (19:20)", [got[0]?.[1], got[1]?.[1], got.length], [50, 33.33, 13]);
  const m = world();
  const king = spawn(m, "Hmkg", C, C, 0, { rank: 3, mana: 900, weapons: [], weapon: null });
  for (let i = 0; i < 65; i++) dummy(m, C + 100, C);
  check("a Thunder Clap takes 64 (0:55)", blows(m, () => { m.issueCast(king.id, "AHtc", 0, C, C); run(m, 0.8); }).filter((b) => b[1] === 150).length, 64);
}
finish();
