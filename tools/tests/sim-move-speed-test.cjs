// How movement speed adds up, against FunnyWarcraft3's "Everything about Movement Speed" — the
// live client, with the sum printed on screen and a unit of the answer's own speed walking beside
// each runner. Timestamps are on the checks.
//
// Run: pnpm sim:test
const stock = require("../stock-world.cjs").openStockWorld();
if (!stock) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
const { world, spawn, give, run, check, finish, C } = stock;
const buff = (w, u, kind, group, value, over = {}) =>
  w.applyBuffInternal(u, { kind, group, value, value2: 0, timeLeft: 60, sourceId: u.id, ...over });
const speed = (w, u) => { w.recomputeStats(u); return Math.round(u.speed); };
const quiet = { weapons: [] };

console.log("the percentages ADD (the formula card, 7:25)");
{
  const w = world();
  const hero = (id) => spawn(w, id, C, C, 0, quiet);
  const a = hero("Hblm"); a.baseSpeed = 300;
  buff(w, a, "haste", "x1", 0.2); buff(w, a, "haste", "x2", 0.2); buff(w, a, "slow", "x3", 0.5);
  check("300 × (1 + .20 + .20 − .50)", speed(w, a), 270);
  const b = hero("Hpal"); b.baseSpeed = 300;
  give(b, "bspd");
  buff(w, b, "haste", "x1", 0.15); buff(w, b, "haste", "x2", 0.1); buff(w, b, "slow", "x3", 0.5);
  check("(300 + 60) × (1 + .15 + .10 − .50)", speed(w, b), 270);
  const c = hero("Hblm"); c.baseSpeed = 300;
  buff(w, c, "haste", "x1", 0.25); buff(w, c, "haste", "x2", 0.15); buff(w, c, "haste", "x3", 0.1);
  buff(w, c, "slow", "x4", 0.3); buff(w, c, "slow", "x5", 0.3);
  check("300 × (1 + .25 + .15 + .10 − .30 − .30)", speed(w, c), 270);
  buff(w, c, "slow", "x6", 5);
  check("…and never under 150", speed(w, c), 150);
}

console.log("\nevery frost is the one Slowed buff, and counts once");
{
  const w = world();
  const u = spawn(w, "hkni", C, C, 0, quiet);
  for (const g of ["frostnova", "frostattack", "frostarmorchill"]) buff(w, u, "slow", g, 0.5, { buffId: "Bfro" });
  check("Frost Nova, a frost attack and Frost Armor's chill: −50 %", speed(w, u), Math.round(u.baseSpeed * 0.5));
}

console.log("\nthe Scroll of Speed SETS 400 (2:52)");
{
  const w = world();
  const peon = spawn(w, "opeo", C, C, 0, quiet);
  const nec = spawn(w, "unec", C + 200, C, 1, { ...quiet, mana: 400 });
  w.issueCast(nec.id, "Acri", peon.id);
  run(w, 2);
  check("a Crippled Peon crawls", speed(w, peon), 150);
  buff(w, peon, "slow", "another", 0.9);
  const hero = spawn(w, "Hpal", C, C + 100, 0, quiet);
  give(hero, "shas");
  w.useItem(hero.id, hero.inventory.findIndex((i) => i));
  run(w, 0.5);
  check("…and runs at 400 on a scroll, whatever else is on him", speed(w, peon), 400);
  buff(w, peon, "root", "ensnare", 1);
  check("a net still holds him", speed(w, peon), 0);
}

console.log("\nPurge gives the speed back in five steps (7:41, 10:18)");
{
  const at = (type, code, casterType, times) => {
    const w = world();
    const t = spawn(w, type, C, C, 0, quiet);
    const s = spawn(w, casterType, C + 200, C, 1, { ...quiet, mana: 400 });
    w.issueCast(s.id, code, t.id);
    for (let i = 0; i < 200 && !t.buffs.some((b) => b.group === "purge"); i++) run(w, 1 / 32);
    const out = [];
    let now = 0;
    for (const at of times) { run(w, at - now); now = at; out.push(Math.round(t.speed)); }
    return out;
  };
  // The Shaman's row holds first: 3 s on a unit, 1 on a hero.
  check("a 400-speed Hippogryph, by a Shaman: held 3 s, then a step every three", at("ehip", "Aprg", "oshm", [1.5, 4.5, 7.5, 10.5, 13.5, 16]), [0, 150, 160, 240, 320, 400]);
  check("a Warden (320): held 1 s, back in five", at("Ewar", "Aprg", "oshm", [0.5, 1.5, 2.5, 3.5, 4.5, 5.5]), [0, 150, 150, 192, 256, 320]);
}

console.log("\na hexed body walks at the CRITTER's speed, and keeps its boots (6:35)");
{
  const w = world();
  const h = spawn(w, "Hblm", C, C, 0, quiet);
  buff(w, h, "hex", "hex", 1);
  h.hexForm = "nfro";
  check("bare", speed(w, h), 100);
  give(h, "bspd");
  check("in Boots of Speed", speed(w, h), 160);
  buff(w, h, "haste", "unholy", 0.2); buff(w, h, "haste", "endurance", 0.2);
  check("…with Unholy and Endurance Aura", speed(w, h), 224);
  h.hexForm = "nvul";
  h.inventory.fill(null); h.buffs = h.buffs.filter((b) => b.kind === "hex");
  check("a Vulture names no floor of its own, and is held up to 150", speed(w, h), 150);
}

console.log("\nan Ancient on its feet: Frost Armor slows it, a frost attack does not (5:19)");
{
  const w = world();
  const tree = spawn(w, "eaom", C, C, 0, { uprooted: true });
  const lich = spawn(w, "Ulic", C + 100, C, 1, quiet);
  const wyrm = spawn(w, "ufro", C + 200, C, 1);
  w.applyBuffInternal(lich, { kind: "armor", group: "frostarmor", value: 3, timeLeft: 30, sourceId: lich.id, procAbility: "AUfu", procRank: 1 });
  check("walking", speed(w, tree), 40);
  w.applyDamage(tree, 1, wyrm.weapons[0], wyrm.id);
  check("struck by a Frost Wyrm", speed(w, tree), 40);
  w.applyFrostArmorChill(tree, lich);
  check("having struck a Frost Armor", speed(w, tree), 25);
}
finish();
