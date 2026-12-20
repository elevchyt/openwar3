// Headless check of what APM COUNTS (src/game/apm.ts): an action is a GESTURE, not a command.
//
// A right-click with a group selected sends one `order` per unit and is ONE action; an autocast
// toggled on a selection likewise. A SELECTION — a click, a box, a control group — changes
// nothing in the world but is an action all the same, and reaches the authority as the
// stateless `select` command so that the one door every seat is counted at sees it (and a LAN
// host and a replay with it). It must not count as an applied INPUT (the drift detector's
// precondition, Authority.applied).
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { SimWorld } = B("sim", "world.js");
const { PathingGrid } = B("sim", "pathing.js");
const { Authority } = B("game", "authority.js");
const { ApmMeter, gestureKey } = B("game", "apm.js");
const { isCommandShape } = B("net", "commandLink.js");

let failed = 0;
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`);
};

const SIM_DT = 1 / 60;
const W = 64;
const w = new SimWorld(new PathingGrid({ width: W, height: W, flags: new Uint8Array(W * W) }, [-(W * 32) / 2, -(W * 32) / 2]), 1);
for (let i = 0; i < 6; i++) {
  w.add({
    id: 1 + i, owner: 0, team: 0, typeId: "hfoo", x: -300, y: -250 + i * 100, facing: 0,
    hp: 420, maxHp: 420, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0, speed: 270, turnRate: 6, radius: 16, scale: 1,
    armor: 2, armorType: "medium", defUp: 0, sightDay: 1400, sightNight: 800, flying: false, mechanical: false,
    invulnerable: false, race: "human", isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0, upgrades: [],
    moveType: "foot", collisionSize: 16, canFlee: true, targetedAs: "ground", deathTime: 2, name: "Footman",
    worker: null, depotGold: false, depotLumber: false, castPoint: 0, castBackswing: 0, weapons: [], oldWeapons: [],
  });
}
const stub = { get: () => undefined };
const auth = new Authority(w, stub, stub, stub, stub);
// Past the early-match floor (MIN_SPAN 10 s), so the figure is a plain count over a minute.
for (let i = 0; i < 60 * 30; i++) w.tick(SIM_DT);
const count = () => Math.round((auth.actions.apm(0, w.elapsed) * Math.min(60, w.elapsed)) / 60);

console.log("a group order is ONE action");
const move = (x) => { for (let id = 1; id <= 6; id++) auth.execute(0, { c: "order", unitId: id, order: { kind: "move", x, y: 0 }, queued: false }); };
move(200);
check("six footmen told to move: 1 action", count(), 1);
w.tick(SIM_DT);
move(-200);
check("…and the next click is the 2nd", count(), 2);

console.log("\na selection is an action, and changes nothing");
const applied = auth.applied;
w.tick(SIM_DT);
check("the `select` command is accepted", auth.execute(0, { c: "select" }), true);
check("…and counted", count(), 3);
check("…and is NOT an applied input (the drift detector)", auth.applied, applied);
w.tick(SIM_DT);
auth.execute(0, { c: "select" });
w.tick(SIM_DT);
auth.execute(0, { c: "select" });
check("three selections on three steps: three actions", count(), 5);
check("…another player's count is untouched", auth.actions.apm(1, w.elapsed), 0);
check("…and the wire accepts it", isCommandShape({ c: "select" }), true);
check("…with nothing on it", isCommandShape({ c: "select", unitId: 3 }), false);

console.log("\nthe meter's gesture key");
const m = new ApmMeter();
m.note(0, 20, 7);
m.note(0, 20, 7);
m.note(0, 20, 8);
check("two keys, three notes: 2 actions", Math.round((m.apm(0, 20) * 20) / 60), 2);
const k1 = gestureKey();
check("gestureKey is the same within one run of code", gestureKey(), k1);
Promise.resolve().then(() => {
  check("…and new in the next", gestureKey() !== k1, true);
  console.log(failed ? `\napm: ${failed} FAILED` : "\napm: all checks passed");
  process.exit(failed ? 1 : 0);
});
