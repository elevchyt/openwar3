// Headless checks on town halls, out of two players' videos (2027-01-02), on the real rows:
//
//  1. WHOSE BELL. Call to Arms and Back to Work are the player's OLDEST main hall's alone; an
//     expansion takes them over when that one falls (SimWorld.isMusterHall, passBell). The
//     developer's rule.
//  2. HOW FAR A BUILDER STANDS. Five Peasants on one Town Hall all come up to its WALL. The stamp's
//     outer rows only keep other buildings away and are walkable, and a crew spread round them was
//     building from out there, past the reach of its own Repair row.
//  3. SHIFT AND AN ITEM: used behind the order before it, as a spell is (sim-cast-hold-test.cjs).
//
// Run: pnpm test sim
const { openStockWorld } = require("../stock-world.cjs");
const s = openStockWorld();
if (!s) { console.log("skip  no extracted game data (run `pnpm data:extract`)"); process.exit(0); }

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}
const C = s.C;
const WORKER = () => ({ gold: true, lumber: true, harvestAbility: "Ahar", lumberCapacity: 10, baseLumberCapacity: 10, lumberPerChop: 1, chopPeriod: 1, goldPerTrip: 10, damagesTree: true, carryGold: 0, carryLumber: 0 });

{
  console.log("\nwhose bell it is");
  const w = s.world();
  const first = s.spawn(w, "htow", C - 1200, C);
  w.addAbility(first.id, "Amic"); // Blizzard.j's MeleeStartingUnitsHuman gives the starting hall its bell
  const second = s.spawn(w, "hkee", C + 1200, C); // an expansion grown into a Keep, whose row has one
  const third = s.spawn(w, "htow", C, C + 1500);
  const man = s.spawn(w, "hpea", C + 1200, C - 400);
  man.worker = WORKER();
  const silent = () => [first, second, third].filter((h) => h.hp > 0).map((h) => w.bellSilent(h, "Amic"));
  check("the first hall rings; a Keep at the expansion does not", silent(), [false, true, true]);
  check("…and a press of its button is refused without a word", [w.castUseError(second.id, "Amic") !== null, w.issueCast(second.id, "Amic")], [true, false]);
  check("a Peasant beside the Keep answers his own button", w.callToArms(man), true);
  check("…by walking to the first hall", man.militiaCall, first.id);
  check("the Keep cannot be named for it", w.callToArms(man, second.id), false);
  const kill = (h) => { w.killUnit(h.id); s.run(w, 0.5); };
  kill(first);
  check("the first hall falls: the Keep is the base now", silent(), [false, true]);
  check("…and he is called there", [w.callToArms(man), man.militiaCall], [true, second.id]);
  kill(second);
  check("the Keep falls: the last Town Hall is handed a bell it never had", [silent(), third.abilities.some((a) => a.code === "Amic")], [[false], true]);
  kill(third);
  check("no hall, no call", w.callToArms(man), false);
  const site = s.spawn(w, "htow", C, C - 1500);
  site.building.constructionLeft = 1;
  site.building.buildTimeTotal = 100;
  check("a foundation has no bell", w.callToArms(man), false);
  man.x = C; man.y = C - 1900;
  w.assignBuilder(man.id, site.id);
  s.run(w, 30);
  check("…and the hall that goes up next is the base", [site.building.constructionLeft, w.bellSilent(site, "Amic"), site.abilities.some((a) => a.code === "Amic")], [0, false, true]);
}
{
  console.log("\na Militia whose time runs out does what he was told, and nothing else");
  for (const [what, order, want] of [
    ["told to walk somewhere, he walks on", { kind: "move", x: C + 2000, y: C - 400 }, "move"],
    ["told to attack-move, he goes on", { kind: "attackmove", x: C + 2000, y: C - 400 }, "attackmove"],
    ["told to stop, he stands", { kind: "stop" }, "idle"],
  ]) {
    const w = s.world();
    const hall = s.spawn(w, "htow", C, C);
    w.addAbility(hall.id, "Amic");
    const mine = w.addMine(C, C - 900, 12500, 128);
    const man = s.spawn(w, "hpea", C, C - 400);
    man.worker = WORKER();
    w.issueHarvest(man.id, "gold", mine.id);
    s.run(w, 0.5);
    w.callToArms(man);
    for (let i = 0; i < 40 && man.typeId !== "hmil"; i++) s.run(w, 0.25);
    w.issueOrder(man.id, order);
    s.run(w, 1);
    man.altFormLeft = 0.5;
    s.run(w, 1.5);
    check(what, [man.typeId, man.order], ["hpea", want]);
  }
}
{
  console.log("\nhow far a builder stands");
  const { stampFootprint } = s.load("sim", "destructibles.js");
  const { ringTargets } = s.load("game", "formations.js");
  // The shape of `16x16Simple.tga`, a Town Hall's pathing texture: 16×16 cells nobody may build on,
  // the 12×12 in the middle of them the wall.
  const n = 16, rim = 2;
  const blocked = [], buildBlocked = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { blocked.push(x >= rim && y >= rim && x < n - rim && y < n - rim); buildBlocked.push(true); }
  const fp = { w: n, h: n, blocked, buildBlocked };
  const REPAIR = s.abilities.get("Ahrp").levelData[0].castRange; // Rng1 = 50, the hammer's own reach
  for (const count of [1, 5]) {
    const w = s.world();
    w.buildHalfExtent = () => n * 16;
    const hall = s.spawn(w, "htow", C, C);
    Object.assign(hall.building, { constructionLeft: 600, buildTimeTotal: 600 });
    stampFootprint(w.grid, fp, C, C);
    w.setPathStamp(hall.id, fp, C, C);
    Object.assign(w.stashOf(0), { gold: 1e6, lumber: 1e6 });
    const men = [];
    for (let i = 0; i < count; i++) {
      const p = s.spawn(w, "hpea", C - 400 - (i % 4) * 50, C + 380 + Math.floor(i / 4) * 50);
      p.worker = WORKER();
      men.push(p);
    }
    const spread = ringTargets(w, men.map((m) => m.id), hall.x, hall.y, hall.radius);
    for (const m of men) w.issueOrder(m.id, { kind: "buildresume", buildingId: hall.id, ax: spread.get(m.id)[0], ay: spread.get(m.id)[1] });
    s.run(w, 25);
    const wall = (n / 2 - rim) * 32;
    const gap = (m) => Math.max(Math.abs(m.x - C), Math.abs(m.y - C)) - wall - m.radius; // as SimWorld.siteGap measures it
    const far = men.map(gap).filter((g) => g > REPAIR).map(Math.round);
    check(`${count} on a Town Hall: each within the hammer's reach (Ahrp Rng1) of its wall, and at work`, [far, men.filter((m) => m.moving).length, hall.building.constructionLeft < 590], [[], 0, true]);
  }
}
{
  console.log("\nShift and an item");
  const { Authority } = s.load("game", "authority.js");
  const w = s.world();
  const hero = s.spawn(w, "Hmkg", C, C);
  const auth = new Authority(w, s.units, s.abilities, s.items, { get: () => undefined });
  s.give(hero, "phea");
  const slot = 0;
  hero.hp = 100;
  auth.execute(0, { c: "order", unitId: hero.id, order: { kind: "move", x: C + 600, y: C }, queued: false });
  check("the potion is taken as an order", auth.execute(0, { c: "useitem", unitId: hero.id, slot, targetId: 0, x: hero.x, y: hero.y, queued: true }), true);
  s.run(w, 0.5);
  check("…and not drunk yet", [hero.hp < 200, hero.order], [true, "move"]);
  s.run(w, 4);
  check("…but where the move ended", [hero.hp >= 300, hero.inventory[slot], Math.abs(hero.x - C - 600) < 40], [true, null, true]);
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
