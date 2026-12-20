// Headless check that a PLACED destructible reads the map's own destructible table
// (war3map.w3b) — the types it changed and the ones it invented — and the install's for the
// rest (src/world/mapDestructibles.ts, mapDestructableRows).
//
// The case is The Flight from Lordaeron (UndeadX02): its city exit is `B000`, a custom "Big
// Elf Gate" made from `ATg1` (1000 hit points, Gate1Path), and its gates `DTg5`/`LTe1` are
// written down to 150 hit points. Read off the install's table alone, B000 had no row — it was
// taken for scenery, got no body, and the gate whose death opens the exit could not be broken —
// and DTg5 kept its 500.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { collectMapDestructibles, mapDestructableRows, rowTouched } = require(
  join(REPO, ".sim-build", "src", "world", "mapDestructibles.js"),
);

let failures = 0;
function check(name, cond, detail) {
  if (cond) return;
  failures++;
  console.error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

// A MappedData-shaped table: rows of lower-cased fields, read through `string`.
function table(rows) {
  const out = {};
  for (const [id, f] of Object.entries(rows)) {
    const map = {};
    for (const [k, v] of Object.entries(f)) map[k.toLowerCase()] = v;
    out[id] = { map, string: (k) => map[k.toLowerCase()] };
  }
  return out;
}
const gate = (hp) => ({ HP: hp, targType: "debris", selectable: "1", canPlaceDead: "0", pathTex: "PathTextures\\Gate1Path.tga", pathTexDeath: "PathTextures\\Gate1PathDeath.tga", file: "Doodads\\Gate" });
// The install's table, and the viewer's after the map's w3b was laid over it.
const install = table({ ATg1: gate("500"), DTg5: gate("500"), LTe1: gate("500") });
const live = table({
  ATg1: gate("500"),
  DTg5: gate("150"),
  LTe1: gate("500"),
  B000: { ...gate("1000"), file: "Doodads\\LordaeronSummer\\Terrain\\BigElfGate\\BigElfGate" },
});
const snapshot = new Map(Object.entries(install).map(([id, r]) => [id, { ...r.map }]));
const touched = (id) => rowTouched(snapshot.get(id), live[id]?.map);

// --- rowTouched ----------------------------------------------------------------------------
check("an untouched stock row is not touched", !touched("ATg1"));
check("a stock row the map re-numbered is touched", touched("DTg5"));
check("a row the map invented is touched", touched("B000"));
check("a row nobody has is not touched", !touched("ZZZZ"));

// --- collectMapDestructibles over the composed rows ------------------------------------------
const doodads = [
  { id: "B000", x: 3072, y: 10432, z: 0, angle: (3 * Math.PI) / 2, scale: [1, 1, 1], life: 100 },
  { id: "DTg5", x: 0, y: 0, z: 0, angle: 0, scale: [1, 1, 1], life: 100 },
  { id: "ATg1", x: 512, y: 0, z: 0, angle: 0, scale: [1, 1, 1], life: 100 },
];
const rowOf = mapDestructableRows((id) => install[id], (id) => live[id], touched);
const list = collectMapDestructibles(doodads, rowOf, (id) => rowOf(id)?.string("selectable") === "1");
const byType = Object.fromEntries(list.map((d) => [d.typeId, d]));
check("the map's custom gate is a destructible", !!byType.B000, `types: ${list.map((d) => d.typeId)}`);
check("…with the map's own hit points", byType.B000?.maxLife === 1000, `got ${byType.B000?.maxLife}`);
check("…its own model", /BigElfGate\.mdx$/.test(byType.B000?.model ?? ""), byType.B000?.model);
check("…and selectable, so it gets a body to break", byType.B000?.selectable === true);
check("a stock gate the map re-numbered has the map's hit points", byType.DTg5?.maxLife === 150, `got ${byType.DTg5?.maxLife}`);
check("an untouched stock gate keeps the install's", byType.ATg1?.maxLife === 500, `got ${byType.ATg1?.maxLife}`);

// The old reading — the install's table alone — is what lost the gate.
const old = collectMapDestructibles(doodads, (id) => install[id], () => true);
check("(control) the install's table alone has no row for the custom gate", !old.some((d) => d.typeId === "B000"));

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("[map destructible rows] ALL CHECKS PASSED");
