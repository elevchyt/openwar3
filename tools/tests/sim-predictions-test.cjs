// A click never goes there, back and there again.
//
// A client shows what its own command did at once, and every update already on its way was built
// without it. `src/game/predictions.ts` holds the change through those updates, whatever the command
// was, until the rules have heard it. Each case here is: a click, an update that had not heard it,
// and the one that had.
//
// Run: pnpm test predictions   (compiles src/ to .sim-build first)
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
const { Predictions } = require(join(REPO, ".sim-build", "src", "game", "predictions.js"));

let failed = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok || !detail ? "" : `  (${detail})`}`);
};

const unit = (id, over = {}) => ({
  id, owner: 0, typeId: "hfoo", order: "idle", moving: false, orderQueue: [], hp: 100, mana: 50, x: 0, y: 0, facing: 0,
  skillPoints: 1, abilities: [{ id: "AHwe", code: "AHwe", level: 0, cooldownLeft: 0, def: { huge: true } }], buffs: [], inventory: [null, null], garrison: [],
  building: { queue: [], rallyX: 0, rallyY: 0, rallyKind: "none", rallyTargetId: 0, constructionLeft: 0, stock: new Map([["plcl", { count: 2, max: 2, timer: 0, period: 0, kind: "item" }]]) }, ...over,
});
/** What the rules send of a unit: a copy, as it comes off the wire. */
const wire = (u) => ({ ...structuredClone({ ...u, building: { ...u.building, stock: null } }), remembered: false, pendingCastCode: u.pendingCast?.code ?? null });

/** A page of `n` units, and the update the rules built before any click. */
function page(n = 3) {
  const world = {
    units: new Map(Array.from({ length: n }, (_, i) => [i + 1, unit(i + 1)])), items: new Map([[90, { id: 90, itemId: "phea", x: 5, y: 5 }]]),
    fallen: new Map([[70, { id: 70, owner: 0, revivingAt: 0 }]]), bank: { gold: 500, lumber: 100 }, stashOf: () => world.bank, shopBuyer: () => world.units.get(3) ?? null,
  };
  const old = {
    recipient: 0, stash: { ...world.bank }, units: [...world.units.values()].map(wire), items: [{ id: 90, itemId: "phea", x: 5, y: 5 }],
    fallen: [{ id: 70, level: 1, revivingAt: 0, bodyLeft: 0 }],
  };
  const held = new Predictions();
  let sent = 0;
  const click = (cmd, run) => { const told = held.watch(world, cmd, 0, [0]); run(world); told(++sent); };
  const one = (snap, id) => snap.units.find((u) => u.id === id);
  return { world, old, held, click, one };
}

console.log("each thing a click changes stays, and the update itself is left alone");
const CASES = {
  "an order": [{ c: "order", unitId: 1, order: { kind: "move" }, queued: false }, (u) => { u.order = "move"; }, (s) => s.order === "move"],
  "a queued order": [{ c: "order", unitId: 1, order: { kind: "move" }, queued: true }, (u) => { u.orderQueue.push({ kind: "move" }); }, (s) => s.orderQueue.length === 1],
  "a unit in training": [{ c: "train", buildingId: 1, unitId: "hpea" }, (u) => { u.building.queue.push({ kind: "unit" }); }, (s) => s.building.queue.length === 1],
  "a rally point": [{ c: "rally", unitId: 1 }, (u) => { u.building.rallyX = 700; u.building.rallyKind = "point"; }, (s) => s.building.rallyX === 700 && s.building.rallyKind === "point"],
  "a queued rally flag": [{ c: "rally", unitId: 1, queued: true }, (u) => { u.building.rallyNext = [{ kind: "point", x: 5, y: 6, targetId: 0 }]; }, (s) => s.building.rallyNext?.length === 1],
  "a learned skill": [{ c: "learnskill", unitId: 1 }, (u) => { u.skillPoints--; u.abilities[0].level = 1; }, (s) => s.skillPoints === 0 && s.abilities[0].level === 1],
  "a spell's mana and cooldown": [{ c: "cast", unitId: 1 }, (u) => { u.mana = 10; u.abilities[0].cooldownLeft = 9; }, (s) => s.mana === 10 && s.abilities[0].cooldownLeft === 9],
  "a spell being cast": [{ c: "cast", unitId: 1 }, (u) => { u.pendingCast = { code: "AHwe" }; }, (s) => s.pendingCastCode === "AHwe"],
  "a building about to be placed": [{ c: "build", unitId: 1 }, (u) => { u.buildPending = { defId: "hhou", x: 1, y: 2, paid: true }; }, (s) => s.buildPending?.defId === "hhou"],
  "items changing pockets": [{ c: "swapitem", unitId: 1 }, (u) => { u.inventory = [null, { id: 9, itemId: "phea" }]; }, (s) => s.inventory[1]?.id === 9],
  "a shop's stock": [{ c: "buyitem", shopId: 1 }, (u) => { u.building.stock.get("plcl").count--; }, (s) => s.building.stock?.[0].count === 1],
};
for (const [name, [cmd, run, there]] of Object.entries(CASES)) {
  const p = page();
  const asSent = JSON.stringify(p.old);
  p.click(cmd, (w) => run(w.units.get(1)));
  const late = p.held.amend(p.old, 0);
  check(name, there(p.one(late, 1)) && JSON.stringify(p.old) === asSent && p.held.amend(p.old, 1) === p.old, JSON.stringify(p.one(late, 1)));
}

console.log("only what the click changed is held; the rest of the update comes through");
{
  const p = page();
  p.click({ c: "train", buildingId: 1 }, (w) => { w.units.get(1).building.queue.push({ kind: "unit" }); });
  p.old.units[0].hp = 40;
  p.old.units[0].building.rallyX = 33;
  p.old.units[1].order = "attack";
  const s = p.held.amend(p.old, 0);
  check("its wounds, its flag and its neighbour's order", p.one(s, 1).hp === 40 && p.one(s, 1).building.rallyX === 33 && p.one(s, 2).order === "attack");
}

console.log("clicks in a row, heard one at a time");
{
  const p = page();
  const train = () => p.click({ c: "train", buildingId: 1 }, (w) => { w.units.get(1).building.queue = [...w.units.get(1).building.queue, { kind: "unit" }]; w.bank.gold -= 75; });
  train();
  Object.assign(p.world.bank, p.held.amend(p.old, 0).stash); // an update lands between the two
  train();
  const none = p.held.amend(p.old, 0), one = p.held.amend(p.old, 1);
  check("two in the queue and both paid for", none.units[0].building.queue.length === 2 && none.stash.gold === 350, JSON.stringify(none.stash));
  check("…with only the first heard too", one.units[0].building.queue.length === 2 && one.stash.gold === 350);
  check("both heard, the update stands as it is, a refusal included", p.held.amend(p.old, 2) === p.old);
}

console.log("what the world does about it is the rules' alone");
{
  const p = page();
  p.click({ c: "useitem", unitId: 1 }, (w) => {
    Object.assign(w.units.get(1), { hp: 180, moving: true, typeId: "hkee" });
    Object.assign(w.units.get(2), { hp: 180, mana: 90, order: "stop", buffs: [{ id: "Bheal" }] });
  });
  const [a, b] = [p.world.units.get(1), p.world.units.get(2)];
  check("the one that drank is healed, moved and reshaped on their word", a.hp === 100 && !a.moving && a.typeId === "hfoo");
  check("…and so is whoever stood by", b.hp === 100 && b.mana === 50 && b.order === "idle" && b.buffs.length === 0);
}

console.log("things that come and go");
{
  const p = page();
  p.click({ c: "getitem", unitId: 1, itemId: 90 }, (w) => w.items.delete(90));
  check("an item picked up is not on the ground again", p.held.amend(p.old, 0).items.length === 0 && p.held.amend(p.old, 1).items.length === 1);
  const q = page();
  q.click({ c: "dropitem", unitId: 1 }, (w) => w.items.set(91, { id: 91, itemId: "pman", x: 1, y: 2 }));
  check("one put down stays down", q.held.amend(q.old, 0).items.some((i) => i.id === 91 && i.x === 1));
  const r = page();
  r.click({ c: "cancelbuild", buildingId: 2 }, (w) => w.units.delete(2));
  check("a cancelled building does not stand up again", !r.one(r.held.amend(r.old, 0), 2) && !!r.one(r.held.amend(r.old, 1), 2));
  const v = page();
  v.click({ c: "revive", buildingId: 1, heroId: 70 }, (w) => { w.fallen.get(70).revivingAt = 1; });
  check("a hero on its way back is not dead again", v.held.amend(v.old, 0).fallen[0].revivingAt === 1);
  v.held.forget();
  check("a click that was lost is let go", v.held.amend(v.old, 0) === v.old);
}

console.log("every command there is holds what it does to the units it names");
{
  const source = readFileSync(join(REPO, "src", "game", "commands.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const commands = [...source.matchAll(/\{ c: "(\w+)"([^}]*)\}/g)].map((m) => ({ c: m[1], ids: [...m[2].matchAll(/(\w*[iI]d)\??: number/g)].map((x) => x[1]).filter((k) => !["itemId", "heroId"].includes(k)) }));
  const missed = [];
  for (const { c, ids } of commands) {
    const p = page(5);
    const cmd = Object.assign({ c }, ...ids.map((k, i) => ({ [k]: i + 1 })));
    p.click(cmd, (w) => ids.forEach((_, i) => { w.units.get(i + 1).order = "told"; }));
    ids.forEach((k, i) => { if (p.one(p.held.amend(p.old, 0), i + 1).order !== "told") missed.push(`${c}.${k}`); });
  }
  check(`all ${commands.length} of them`, commands.length >= 27 && !missed.length, missed.join(", "));
}

console.log("a customer picked for a shop stays picked");
{
  const p = page();
  p.old.shopBuyers = [[9, 1], [8, 1]];
  p.click({ c: "shopbuyer", shopId: 9, unitId: 2 }, () => {});
  check("Select User", JSON.stringify(p.held.amend(p.old, 0).shopBuyers) === "[[8,1],[9,2]]", JSON.stringify(p.held.amend(p.old, 0).shopBuyers));
  check("…until the rules have heard it", JSON.stringify(p.held.amend(p.old, 1).shopBuyers) === "[[9,1],[8,1]]");
}

console.log(failed ? `\n${failed} FAILED` : "\nwhat was clicked stays clicked");
process.exit(failed ? 1 : 0);
