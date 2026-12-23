// MANA FLARE, blow for blow, against FunnyWarcraft3's "Everything about Mana Flare" — a recording
// of the live client with the result printed on a board after every experiment. The timestamp of
// each is on the check. The tables are the melee game's own (tools/stock-world.cjs), where a
// unit pays 4 a mana point up to 80 and a hero 1 up to 50.
//
// Run: pnpm sim:test
const stock = require("../stock-world.cjs").openStockWorld();
if (!stock) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
const { world, spawn, give, run, check, finish, C } = stock;

/** `n` dragons flaring at the middle, armed with nothing else; the world is 1.5 s old. */
function flared(n = 1) {
  const w = world();
  taken = new Map();
  w.damageObserver = (t, amount, src) => { if (dragons.some((d) => d.id === src)) taken.set(t.id, (taken.get(t.id) ?? 0) + amount); };
  const dragons = [];
  for (let i = 0; i < n; i++) dragons.push(spawn(w, "efdr", C - 300, C + i * 40, 0, { weapons: [] }));
  for (const d of dragons) w.issueCast(d.id, "Amfl", 0, d.x, d.y);
  run(w, 1.5);
  return { w, dragons };
}
/** An enemy body of player 1 that hits nobody and whose life is easy to read. */
const foe = (w, type, x, y, over = {}) => spawn(w, type, x, y, 1, { rank: 1, weapons: [], ...over });
/** What the FLARE has taken off a body — the blows themselves, so no regeneration blurs a point. */
let taken = new Map();
const lost = (u) => Math.round(taken.get(u.id) ?? 0);

console.log("the caster pays by the mana, and the dragon is armoured while she burns");
{
  const { w, dragons: [d] } = flared();
  const base = d.baseArmor;
  check("a flaring Faerie Dragon has 12 more armour (DataE, her own tooltip)", d.armor - base, 12);
  const pri = foe(w, "hmpr", C, C, { mana: 200 });
  const hurt = foe(w, "hfoo", C + 250, C); // no mana pool, and outside the splash besides
  hurt.hp = 100;
  w.issueCast(pri.id, "Ahea", hurt.id);
  run(w, 1.2);
  check("a Priest's 5-mana Heal costs him 20", lost(pri), 20);
  w.stop(d.id);
  run(w, 0.1);
  check("…and the armour goes with the flare", d.armor - base, 0);
}

console.log("\none cast, one dragon — and she holds her fire 0.75 s (1:52, 4:30)");
{
  const { w } = flared(5);
  const tc = foe(w, "Otch", C, C, { mana: 500 });
  w.issueCast(tc.id, "AOws", 0, tc.x, tc.y);
  run(w, 1);
  check("War Stomp under five flares costs a hero 35, not 175", lost(tc), 35);
}
{
  const { w } = flared(1);
  const casters = [];
  for (let i = 0; i < 4; i++) casters.push(foe(w, "Otch", C + 230 * i - 100, C + 230, { mana: 500, magicImmune: false }));
  for (const t of casters) w.issueCast(t.id, "AOws", 0, t.x, t.y);
  run(w, 0.7);
  check("four stomps at once under ONE flare: one of the four is answered (and splashes its neighbours)",
    casters.filter((t) => lost(t) > 0).length < 4, true);
}

console.log("\nthe splash: 200 round the caster, on whoever has a mana pool");
{
  const { w } = flared();
  const caster = foe(w, "hmpr", C, C, { mana: 200 });
  const near = foe(w, "hsor", C + 150, C);
  const far = foe(w, "hsor", C, C + 260);
  const grunt = foe(w, "ogru", C - 100, C);
  const well = foe(w, "emow", C, C - 160);
  const mine = spawn(w, "hsor", C + 60, C + 90, 0, { weapons: [] });
  grunt.hp = 300;
  const g0 = grunt.hp;
  w.issueCast(caster.id, "Ahea", grunt.id);
  run(w, 1.2);
  check("the neighbour pays what the caster paid", [lost(caster), lost(near)], [20, 20]);
  check("one past the splash pays nothing", lost(far), 0);
  check("a Grunt has no mana to burn (Caster Only Splash)", grunt.hp >= g0, true);
  check("nor is a Moon Well touched (3:05)", lost(well), 0);
  check("nor the dragon's own side", lost(mine), 0);
}
{
  // 3:18 — 81 Priests in a square, one Heal: "37 damaged, 2960 in all", 80 a head.
  const { w } = flared();
  const sq = [];
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) sq.push(foe(w, "hmpr", C + i * 64, C + j * 64, { mana: 200 }));
  const mid = sq[40];
  // Dispel Magic, at a price past the unit cap, so each is down the whole 80.
  w.issueCast(mid.id, "Adis", 0, mid.x + 300, mid.y);
  run(w, 1.2);
  check("a square of 81 Priests, 64 apart: 37 of them struck, 80 each", [sq.filter((u) => lost(u) > 0).length, sq.reduce((n, u) => n + lost(u), 0)], [37, 2960]);
}

console.log("\na neighbour pays its own kind's rate and resists with the CASTER's resistances (2:08–2:26)");
const board = (setup) => {
  const { w } = flared();
  const caster = foe(w, "Otch", C, C);
  const hero = foe(w, "Hamg", C + 110, C);
  const ogre = foe(w, "nomg", C - 110, C);
  setup?.(w, caster, hero, ogre);
  run(w, 0.1);
  for (const u of [caster, hero, ogre]) u.hp = u.maxHp;
  taken.clear();
  caster.mana = 500;
  w.issueCast(caster.id, "AOws", 0, caster.x, caster.y);
  run(w, 1);
  return [caster, hero, ogre].map(lost);
};
const banish = (w, u) => {
  const bm = foe(w, "Hblm", C + 500, C, { mana: 500 });
  w.issueCast(bm.id, "AHbn", u.id);
  run(w, 3); // …and the dragon is ready again
};
check("the caster 35, a hero beside him 35, an Ogre Magi 56 (80 × a hero's 70 %)", board(), [35, 35, 56]);
check("the caster in Runed Bracers: 23 himself, 38 on the Ogre", board((w, c) => give(c, "brac")).filter((_, i) => i !== 1), [23, 38]);
check("the bracers on the hero BESIDE him save her nothing", board((w, c, h) => give(h, "brac"))[1], 35);
check("an Amulet of Spell Shield takes the blow on him and none of the splash", board((w, c) => give(c, "spsh")), [0, 35, 56]);
check("the caster Banished: 58 himself and 93 on the Ogre", board((w, c) => banish(w, c)).filter((_, i) => i !== 1), [58, 93]);

console.log("\nshe strikes FIRST: a caster it kills casts nothing (0:36)");
for (const [type, code, what] of [["Hmkg", "AHav", "Avatar"], ["Hpal", "AHds", "Divine Shield"], ["Obla", "AOmi", "Mirror Image"]]) {
  const { w } = flared();
  const h = foe(w, type, C, C, { mana: 500 });
  run(w, 0.1);
  h.hp = 1;
  h.mana = 500;
  w.issueCast(h.id, code, 0, h.x, h.y);
  run(w, 1.5);
  check(`a hero on his last hit point does not live to see his ${what}`, h.hp > 0, false);
}

console.log("\nan enchanted arrow is a cast every shot, priced at its own mana (5:02)");
{
  const { w } = flared();
  const eli = spawn(w, "Emoo", C + 100, C, 1, { rank: 1 });
  const foot = spawn(w, "hfoo", C + 500, C, 0, { weapons: [] });
  run(w, 0.1);
  eli.mana = 500;
  const blows = [];
  w.damageObserver = (t, amount) => { if (t === eli) blows.push(Math.round(amount)); };
  eli.abilities.find((a) => a.code === "AHfa").autocastOn = true;
  w.issueAttack(eli.id, foot.id);
  run(w, 4);
  // The board: 3 mana → 2, 6 → 4, 8 → 6, 10 → 7 — the shot's own price at a hero's 70 %.
  const cost = stock.abilities.get("AHfa").levelData[0].cost;
  check("the Priestess of the Moon is struck by each Searing Arrow", [blows.length > 1, [...new Set(blows)]], [true, [Math.round(cost * 0.7)]]);
}

console.log("\nthe Obsidian Statue pays by the head: 2 mana a body, four damage a point (5:40)");
{
  const pulse = (n) => {
    const { w } = flared();
    const st = foe(w, "uobs", C, C, { mana: 400 });
    for (let i = 0; i < n; i++) { const g = foe(w, "ugho", C + 90 * Math.cos(i), C + 90 * Math.sin(i)); g.hp = 50; }
    w.setAutocast?.(st.id, "Arpl", true);
    const a = st.abilities.find((x) => x.code === "Arpl");
    if (a) a.autocastOn = true;
    run(w, 1);
    return lost(st);
  };
  check("one to six Ghouls", [1, 2, 3, 4, 5, 6].map(pulse), [8, 16, 24, 32, 40, 40]);
}
finish();
