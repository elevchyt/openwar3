// What a kill is worth, against the boards of FunnyWarcraft3's "Everything about Experience" (and
// one line of "Everything about Hero Mana Regeneration") — the live client. Timestamps are on the
// checks. The sharing rules themselves are in sim-hero-xp and its neighbours.
//
// Run: pnpm sim:test
const { openStockWorld } = require("../stock-world.cjs");
const stock = openStockWorld();
if (!stock) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
const { world, spawn, give, run, check, finish, C } = stock;
const quiet = { weapons: [] };
/** Kill `victim` for `killer`'s side and say what the hero banked. */
const kill = (w, victim, killer, hero = killer) => {
  const before = hero.xp;
  w.kill(victim, killer.id);
  return hero.xp - before;
};
const hero = (w, owner = 0, over = {}) => spawn(w, "Hmkg", C, C, owner, { level: 1, ...quiet, ...over });

console.log("a lone hero's hall (5:25): 100, 115, 130");
{
  const worth = (hall, heroes = 1, dataSet = stock) => {
    const w = dataSet.world(200, { tech: true });
    const h = dataSet.spawn(w, "Hmkg", C, C, 0, { level: 1, ...quiet });
    for (let i = 1; i < heroes; i++) dataSet.spawn(w, "Hpal", C + 3000, C, 0, { level: 1, ...quiet });
    dataSet.spawn(w, hall, C + 2500, C + 2500, 0);
    w.tick(1 / 32);
    return kill(w, dataSet.spawn(w, "Obla", C + 100, C, 1, { level: 1 }), h);
  };
  check("Town Hall / Keep / Castle", ["htow", "hkee", "hcas"].map((id) => worth(id)), [100, 115, 130]);
  check("…of any race", ["ofrt", "etoe", "unp2"].map((id) => worth(id)), [130, 130, 130]);
  check("two heroes, and it is gone", worth("hcas", 2), 100);
}

console.log("\narmed buildings pay by their level (0:24, 3:53-5:15)");
{
  const w = world();
  const h = hero(w);
  const raze = (id, over) => {
    h.xp = 0; h.level = 1;
    return kill(w, spawn(w, id, C + 600, C, 1, over), h);
  };
  check("towers, a Burrow, a Tree of Life: 25", ["hgtw", "hctw", "hatw", "owtw", "otrb", "uzg1", "uzg2", "etol", "eaom"].map((id) => raze(id)), Array(9).fill(25));
  check("Halls of the Dead, Tree of Ages: 40", ["unp1", "etoa"].map((id) => raze(id)), [40, 40]);
  check("Black Citadel, Tree of Eternity, Ancient Protector: 60", ["unp2", "etoe", "etrp"].map((id) => raze(id)), [60, 60, 60]);
  check("a Necropolis, a Barracks, a Farm: nothing", ["unpl", "hbar", "hhou"].map((id) => raze(id)), [0, 0, 0]);
  const upgrading = (from, to) => {
    const b = spawn(w, from, C + 600, C, 1);
    b.building.queue.push({ kind: "upgrade", unitId: to, timeLeft: 10, buildTime: 20 });
    h.xp = 0; h.level = 1;
    return kill(w, b, h);
  };
  check("one being upgraded pays as what it is becoming", [upgrading("etol", "etoa"), upgrading("unpl", "unp1"), upgrading("hwtw", "hgtw")], [40, 40, 25]);
}

console.log("\ncreeps: the reduction is taken level by level (0:33-3:47)");
{
  const w = world();
  const creep = (level) => { const c = spawn(w, "ngrk", C + 200, C, -1, { ...quiet, level }); c.team = -1; c.isCreep = true; return c; };
  const worth = (level, xp = 0) => { const h = hero(w); h.xp = xp; const got = kill(w, creep(level), h); w.removeUnit(h.id); return got; };
  check("a level 1, 9 and 10 on a fresh hero", [worth(1), worth(9), worth(10)], [20, 225, 263]);
  check("a level 1 on a hero at 199 of 200", 199 + worth(1, 199), 217);
}

console.log("\nsummons, and whole points (8:27-8:43)");
{
  const split = (n) => {
    const w = world();
    const heroes = Array.from({ length: n }, () => hero(w));
    const s = spawn(w, "nba2", C + 100, C, 1, { ...quiet, level: 1, isSummon: true });
    w.kill(s, heroes[0].id);
    return heroes.map((h) => h.xp).reduce((a, b) => a + b, 0);
  };
  check("a level-1 summon is 12", split(1), 12);
  check("…1 each to 24 heroes, 0 each to 25", [split(24), split(25)], [24, 0]);
  const w = world();
  const h = hero(w);
  check("an Archer stood up by Animate Dead pays the whole 40 (9:28)", kill(w, spawn(w, "earc", C + 100, C, 1, { isSummon: true, raisedBy: "AIan" }), h), 40);
}

console.log("\na Mirror Image (0:25, 0:30)");
{
  const w = world();
  const image = (level) => { const h = hero(w); const got = kill(w, spawn(w, "Obla", C + 100, C, 1, { level, isIllusion: true }), h); w.removeUnit(h.id); return got; };
  check("a level-1 hero's pays 25, any other's 30", [1, 2, 6, 10].map(image), [25, 30, 30, 30]);
}

console.log("\na Kodo's belly");
{
  const w = world();
  const kodo = spawn(w, "okod", C, C, 0, quiet);
  const far = spawn(w, "Ofar", C + 100, C, 0, { ...quiet, level: 1 });
  const knight = spawn(w, "hkni", C + 60, C, 1, quiet);
  w.issueCast(kodo.id, "Adev", knight.id);
  run(w, 2);
  check("a Knight is inside", kodo.devouring, knight.id);
  const enemy = spawn(w, "Oshd", C + 300, C, 1, { ...quiet, rank: 3, mana: 500 });
  w.issueCast(enemy.id, "AOhx", kodo.id);
  run(w, 2);
  check("hexed: the Knight dies there, and the Kodo's side is paid 85 (11:40)", [w.units.has(knight.id), kodo.devouring, far.xp], [false, 0, 85]);
}

console.log("\na percentage of the hero's own mana (Hero Mana Regeneration, 2:06)");
{
  const w = world();
  const rate = (item, int = 16, over = {}) => {
    const h = spawn(w, "Obla", C, C, 0, { level: 1, ...quiet, ...over });
    h.baseInt = int;
    if (item) give(h, item);
    w.recomputeStats(h);
    const r = h.manaRegen;
    w.removeUnit(h.id);
    return r;
  };
  const times = (item, int) => Math.round((rate(item, int) / rate("", int)) * 100) / 100;
  check("Sobi Mask ×1.5, at any Intelligence", [times("rwiz", 16), times("rwiz", 60)], [1.5, 1.5]);
}
finish();
