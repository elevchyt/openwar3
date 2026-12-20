// Headless check of what a RE-CAST does to a buff already on the unit (issue #408).
//
// Hive "Game & Editor — Facts Megathread" fact 29, measured on Reforged 3.0.x: a unit holds ONE
// buff per buff id however many casts land on it; the latest cast applies at once, even a weaker
// one; and the buff ends at the LATER of the two end times. The aura pass is the other path and
// keeps its own rule (the strongest aura in range — sim-aura-clock-test.cjs).
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const w = new SimWorld({ width: 4, height: 4, cell: 128, blocked: new Uint8Array(16) }, 1);
let nextId = 1;
function unit(over = {}) {
  const u = { id: nextId++, owner: 0, team: 0, x: 0, y: 0, hp: 500, maxHp: 500, buffs: [], abilities: [], inventory: [], ...over };
  w.units.set(u.id, u);
  return u;
}
const caster = unit();
const enemy = unit({ owner: 1, team: 1 });
const lay = (t, init) => w.applyBuffInternal(t, { sourceId: caster.id, ...init });
const view = (u, kind) => u.buffs.filter((b) => b.kind === kind).map((b) => [b.value, b.timeLeft]);

console.log("\na re-cast: the latest values at once, the later end time (fact 29)");
{
  // A grouped buff (Inner Fire's armour half): a strong cast (+5) and then a weak re-cast (+1)
  // with less time on it.
  const t = unit();
  lay(t, { kind: "armor", group: "innerfire", timeLeft: 60, value: 5, buffId: "BHif" });
  lay(t, { kind: "armor", group: "innerfire", timeLeft: 20, value: 1, buffId: "BHif" });
  check("a WEAKER re-cast replaces the stronger buff's value", view(t, "armor"), [[1, 60]]);
  lay(t, { kind: "armor", group: "innerfire", timeLeft: 90, value: 3, buffId: "BHif" });
  check("…and a longer one moves the end time out", view(t, "armor"), [[3, 90]]);
}
{
  // Two STUNS with no group: one buff per buff id (`BPSE`, the stun every Storm Bolt, Bash and
  // War Stomp wears), ending at the later of the two.
  enemy.buffs = [];
  w.applyBuffInternal(enemy, { kind: "stun", timeLeft: 5, sourceId: caster.id, buffId: "BPSE" });
  w.applyBuffInternal(enemy, { kind: "stun", timeLeft: 3, sourceId: caster.id, buffId: "BPSE" });
  check("two ungrouped stuns with one buff id are ONE buff", view(enemy, "stun"), [[0, 5]]);
  w.applyBuffInternal(enemy, { kind: "stun", timeLeft: 2, sourceId: caster.id, buffId: "BSTN" });
  check("…a stun under another buff id is a buff of its own", view(enemy, "stun"), [[0, 5], [0, 2]]);
  w.applyBuffInternal(enemy, { kind: "stun", timeLeft: 4, sourceId: caster.id, buffId: "BPSE", group: "AHbh" });
  check("…and a GROUPED buff is never merged into an ungrouped one (a group is what code strips by)", enemy.buffs.filter((b) => b.group === "AHbh").length, 1);
  w.applyBuffInternal(enemy, { kind: "dot", timeLeft: 4, sourceId: caster.id, value: 10 });
  w.applyBuffInternal(enemy, { kind: "dot", timeLeft: 4, sourceId: caster.id, value: 10 });
  check("…while a buff with neither a group nor an id stays independent", view(enemy, "dot").length, 2);
}

console.log(`\n${failed ? `${failed} FAILED` : "buff re-cast: all checks passed"}`);
process.exit(failed ? 1 : 0);
