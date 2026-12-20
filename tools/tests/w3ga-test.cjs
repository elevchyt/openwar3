// The `.w3ga` format (src/w3g/w3ga.ts, docs/w3ga.md): Observer API snapshots in, lines out, and
// the lines read back. No install and no game: the snapshots are written here by hand, and the
// API's byte layout is checked against a section built byte by byte (tools/replay-converter/observe.cjs).
//
//   npx tsc -p tools/tsconfig.w3g.json && node tools/w3ga-test.cjs
const { join } = require("node:path");
const { writeFileSync, mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const BUILD = join(__dirname, "..", "..", ".w3g-build");
writeFileSync(join(BUILD, "package.json"), '{"type":"commonjs"}');
const { W3gaWriter, parseW3ga, unitLosses, heroDeaths, rawcode, W3gaError } = require(join(BUILD, "src", "w3g", "w3ga.js"));
const { Section, SIZE } = require("../replay-converter/observe.cjs");

let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok || !detail ? "" : ` — ${detail}`}`);
};
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `${JSON.stringify(got)} (want ${JSON.stringify(want)})`);
const code = (s) => ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0;

console.log("--- rawcodes ---");
eq("a rawcode is its four characters", rawcode(0x4870616c), "Hpal");
eq("an unprintable one is hex", rawcode(0x41000001), "#41000001");
eq("zero is none", rawcode(0), "-");

console.log("--- the writer ---");
const hero = (o) => ({
  type: code("Hpal"), level: 1, xp: 0, hp: 575, maxHp: 575, mana: 255, maxMana: 255, dealt: 0, taken: 0, selfDamage: 0, pick: 0, healed: 0,
  deaths: 0, kills: 0, selfKills: 0, heroKills: 0, buildingKills: 0, aliveMs: 0,
  abilities: [{ type: code("AHhb"), cooldown: 5.5, remaining: 0, level: 1, hero: true, dealt: 0, healed: 0 }], items: [], ...o,
});
const player = (o) => ({
  name: "Lemon Hound", race: 1, id: 0, team: 0, color: 1, type: 1, handicap: 100, result: 3, slotState: 1, apm: 0,
  gold: 500, goldMined: 0, goldUpkeep: 0, goldTax: 0, lumber: 150, lumberMined: 0, lumberUpkeep: 0, lumberTax: 0, foodCap: 12, foodUsed: 5,
  heroes: [], structures: [{ type: code("htow"), built: 100, upgrade: 0 }], upgrades: [], units: [{ type: code("hpea"), owner: 0, alive: 5, total: 5, dealt: 0, taken: 0, healed: 0 }],
  queue: [], items: [], ...o,
});
const snap = (ms, p, shops = []) => ({ game: { inGame: true, clockMs: ms, players: 1, name: "g", map: "m" }, players: [p], shops });

const w = new W3gaWriter(200);
w.add(snap(800, player({})));
w.add(snap(1600, player({}))); // nothing changed: nothing written
w.add(snap(2400, player({ gold: 510, goldMined: 10, queue: [{ type: code("hpea"), progress: 40, kind: 1 }] })));
const later = { gold: 510, goldMined: 10 };
w.add(snap(80000, player({ ...later, heroes: [hero({ items: [{ type: code("pghe"), slot: 1, charges: 2 }] })], units: [{ type: code("hpea"), owner: 0, alive: 6, total: 6, dealt: 0, taken: 0, healed: 0 }] })));
// A cast: the cooldown goes up. Then it runs down: nothing. Then a peasant dies, the hero dies.
w.add(snap(81000, player({ ...later, heroes: [hero({ abilities: [{ type: code("AHhb"), cooldown: 5.5, remaining: 5.3, level: 1, hero: true, dealt: 0, healed: 200 }] })] })));
w.add(snap(82000, player({ ...later, heroes: [hero({ abilities: [{ type: code("AHhb"), cooldown: 5.5, remaining: 4.3, level: 1, hero: true, dealt: 0, healed: 200 }] })] })));
w.add(snap(90000, player({ ...later, heroes: [hero({ deaths: 1, hp: 0 })], units: [{ type: code("hpea"), owner: 0, alive: 4, total: 6, dealt: 0, taken: 30, healed: 0 }] }), [{ type: code("ngme"), owner: 15, goods: [{ type: code("pghe"), stock: 2, max: 3, cooldown: 0, remaining: 0 }] }]));
w.end(90000, true);
const text = w.text({ replay: "x.w3g", length: 90000 });
const lines = text.split("\n");
check("the bank is written once while it does not change", lines.filter((l) => / s 0 500 /.test(l)).length === 1, text);
check("an unchanged sample writes nothing", !lines.some((l) => l.startsWith("1600 ")), text);
check("a name's space cannot split the line", lines.some((l) => l === "800 pl 0 1 0 1 1 100 Lemon_Hound"), text);
check("the cast is written", lines.some((l) => /^81000 ha 0 0 AHhb 1 1 0 200 5\.50 5\.30$/.test(l)), text);
check("the cooldown running down is not", !lines.some((l) => l.startsWith("82000 ha")), text);

console.log("--- the reader ---");
const r = parseW3ga(text);
eq("meta", r.meta, { replay: "x.w3g", length: "90000" });
eq("refresh", r.refreshMs, 200);
eq("the player", r.players, [{ slot: 0, race: 1, team: 0, color: 1, type: 1, handicap: 100, name: "Lemon_Hound" }]);
eq("banks", r.banks.map((b) => [b.ms, b.gold, b.goldMined]), [[800, 500, 0], [2400, 510, 10]]);
eq("the queue", r.records.find((x) => x.k === "q" && x.queue.length).queue, [{ type: "hpea", progress: 40, kind: 1 }]);
eq("the belt", r.records.filter((x) => x.k === "hi" && x.type).map((x) => [x.itemSlot, x.type, x.charges]), [[1, "pghe", 2]]);
eq("the shop", r.records.find((x) => x.k === "sh").goods, [{ type: "pghe", stock: 2, max: 3 }]);
eq("a peasant died: alive 6 → 4 with nothing born is two lost", unitLosses(r), [{ ms: 90000, slot: 0, type: "hpea", count: 2 }]);
eq("the hero died", heroDeaths(r), [{ ms: 90000, slot: 0, n: 0, type: "Hpal" }]);
check("complete", r.complete && r.endMs === 90000);
let threw = null;
try {
  parseW3ga("W3GA 1\n0 H v=1");
} catch (e) {
  threw = e;
}
check("a version-1 file is refused by name", threw instanceof W3gaError && /version 1/.test(threw.message), String(threw));

console.log("--- the API's byte layout ---");
// A section as the game lays it out (the offsets tools/replay-converter/observe.cjs reads), built by hand.
const dir = mkdtempSync(join(tmpdir(), "w3ga-"));
const file = join(dir, "section");
const b = Buffer.alloc(SIZE);
b.writeUInt32LE(200, 4);
b[8] = 1;
b.writeUInt32LE(123456, 9);
b[13] = 1;
b.write("Maps\\Echo.w3x", 8 + 262);
const p0 = 526;
b.write("LemonHound", p0);
b[p0 + 37] = 1;
b.writeUInt32LE(777, p0 + 57);
b.writeUInt32LE(1, p0 + 97); // one hero
b.writeUInt32LE(code("Hpal"), p0 + 101);
b.writeUInt32LE(3, p0 + 101 + 204);
b.writeUInt32LE(1, p0 + 101 + 276); // one ability
b.writeUInt32LE(code("AHhb"), p0 + 101 + 280);
b.writeFloatLE(5.5, p0 + 101 + 280 + 40);
b.writeUInt32LE(1, p0 + 5842261); // one unit kind
b.writeUInt32LE(code("hfoo"), p0 + 5842265);
b.writeUInt32LE(4, p0 + 5842265 + 108);
b.writeUInt32LE(1, 526 + 28 * 6416738); // one shop
b.writeUInt32LE(code("ngme"), 526 + 28 * 6416738 + 4);
writeFileSync(file, b);
const s = new Section(file);
const got = s.read();
eq("the game", [got.game.inGame, got.game.clockMs, got.game.players, got.game.map], [true, 123456, 1, "Maps\\Echo.w3x"]);
eq("the player", [got.players[0].name, got.players[0].race, got.players[0].gold], ["LemonHound", 1, 777]);
eq("the hero", [rawcode(got.players[0].heroes[0].type), got.players[0].heroes[0].level, rawcode(got.players[0].heroes[0].abilities[0].type), got.players[0].heroes[0].abilities[0].cooldown], ["Hpal", 3, "AHhb", 5.5]);
eq("the unit kind", [rawcode(got.players[0].units[0].type), got.players[0].units[0].alive], ["hfoo", 4]);
eq("the shop", rawcode(got.shops[0].type), "ngme");
s.setRefresh(0);
eq("the refresh rate is written at offset 4", s.refresh(), 0);
s.close();
rmSync(dir, { recursive: true, force: true });

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
