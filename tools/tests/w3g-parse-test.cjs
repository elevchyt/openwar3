// THE .w3g READER (src/w3g/, issue #459) — against a replay WRITTEN HERE, byte by byte.
//
// No replay file is shipped: the test builds one the way "w3g_format.txt" lays it out (the
// header, an encoded settings string, a start record, time slots holding one of every action
// the reader names) and reads it back. What it pins is the layouts, the clock, and the two
// promises the coverage report rests on: an action id with no layout ends ITS command block
// and nothing else, and a record id with no layout stops the stream and says where.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const zlib = require("node:zlib");
const BUILD = join(__dirname, "..", "..", ".w3g-build");
require("node:fs").writeFileSync(join(BUILD, "package.json"), '{"type":"commonjs"}');
const { parseW3g, rawcode, isOrderId, isNoObject, W3gError } = require(join(BUILD, "src", "w3g", "index.js"));
const { decodeSettings } = require(join(BUILD, "src", "w3g", "setup.js"));
const { emptyCoverage, addReplay, totals, classify } = require(join(BUILD, "src", "w3g", "coverage.js"));
const { buildTimeline, orders, objKey } = require(join(BUILD, "src", "w3g", "timeline.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

// --- a writer -----------------------------------------------------------------------------
const u8 = (...v) => Buffer.from(v);
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; };
const f32 = (v) => { const b = Buffer.alloc(4); b.writeFloatLE(v); return b; };
const cstr = (s) => Buffer.concat([Buffer.from(s, "utf8"), u8(0)]);
const code = (s) => u32(Buffer.from(s, "latin1").readUInt32BE(0));
const obj = (a, b) => Buffer.concat([u32(a), u32(b)]);
const cat = (...parts) => Buffer.concat(parts);

/** The reverse of `decodeSettings`: a mask byte before every seven, each stored +1 unless even… */
function encodeSettings(plain) {
  const out = [];
  for (let i = 0; i < plain.length; i += 7) {
    const chunk = plain.subarray(i, i + 7);
    let mask = 1;
    const bytes = [];
    chunk.forEach((b, j) => {
      if (b % 2 === 0) bytes.push(b + 1);
      else { bytes.push(b); mask |= 1 << (j + 1); }
    });
    out.push(mask, ...bytes);
  }
  return Buffer.from(out);
}

const SMART = 851971;
const head = (flags, item) => cat(u16(flags), typeof item === "string" ? code(item) : u32(item), u32(0xffffffff), u32(0xffffffff));
const A = {
  select: (mode, ...units) => cat(u8(0x16, mode), u16(units.length), ...units.map((u) => obj(...u))),
  subgroup: (item, unit) => cat(u8(0x19), code(item), obj(...unit)),
  none: (flags, item) => cat(u8(0x10), head(flags, item)),
  point: (flags, item, x, y) => cat(u8(0x11), head(flags, item), f32(x), f32(y)),
  target: (flags, item, x, y, t) => cat(u8(0x12), head(flags, item), f32(x), f32(y), obj(...t)),
  giveItem: (flags, item, x, y, t, it) => cat(u8(0x13), head(flags, item), f32(x), f32(y), obj(...t), obj(...it)),
  two: (flags, item, x, y, item2, x2, y2) => cat(u8(0x14), head(flags, item), f32(x), f32(y), code(item2), u8(0x40, 0, 0x10, 1, 0, 0, 0, 0, 0xff), f32(x2), f32(y2)),
  group: (n, ...units) => cat(u8(0x17, n), u16(units.length), ...units.map((u) => obj(...u))),
  selectGroup: (n) => u8(0x18, n, 3),
  dequeue: (slot, item) => cat(u8(0x1e, slot), code(item)),
  syncData: (prefix, payload) => cat(u8(0x77), cstr(prefix), cstr(payload), u32(0)),
  ping: (x, y) => cat(u8(0x68), f32(x), f32(y), f32(360)),
  ally: (slot, flags) => cat(u8(0x50, slot), u32(flags)),
  give: (slot, gold, lumber) => cat(u8(0x51, slot), u32(gold), u32(lumber)),
};
const command = (player, ...actions) => { const body = cat(...actions); return cat(u8(player), u16(body.length), body); };
const slot = (ms, ...commands) => { const body = cat(u16(ms), ...commands); return cat(u8(0x1f), u16(body.length), body, u8(0x22, 4), u32(0xdeadbeef)); };

function buildReplay({ version = 10030, records, wide = false, meta = null }) {
  const settings = cat(u8(2, 0x48, 6, 0), Buffer.alloc(5), u32(0x1234abcd), cstr("Maps\\FrozenThrone\\(2)EchoIsles.w3x"), cstr("Grubby"), u8(0));
  const slotRec = (id, computer, team, color, race) => u8(id, 100, 2, computer, team, color, race, 1, 100);
  const start = cat(u8(2), slotRec(1, 0, 0, 0, 0x42), slotRec(2, 0, 1, 1, 0x60), u32(424242), u8(0xcc), u8(2));
  const data = cat(
    u32(0x110),
    u8(0x00, 1), cstr("Grübby"), u8(1, 0),
    cstr("BNet"), u8(0),
    encodeSettings(settings), u8(0),
    u32(2), u32(1), u32(0),
    u8(0x16, 2), cstr("Moon"), u8(1, 0), u32(0),
    ...(meta ? [u8(0x38, 4), u32(2), u8(0x08, 1), u8(0x38, 3), u32(meta.length), meta] : []),
    u8(0x19), u16(start.length), start,
    u8(0x1a), u32(1), u8(0x1b), u32(1), u8(0x1c), u32(1),
    ...records,
  );
  const packed = zlib.deflateSync(data);
  const block = wide ? cat(u32(packed.length), u32(data.length), u32(0), packed) : cat(u16(packed.length), u16(data.length), u32(0), packed);
  const header = cat(
    Buffer.from("Warcraft III recorded game\u001a\u0000", "latin1"),
    u32(0x44), u32(0x44 + block.length), u32(1), u32(data.length), u32(1),
    Buffer.from("PX3W", "latin1"), u32(version), u16(6061), u16(0x8000), u32(1500), u32(0),
  );
  return new Uint8Array(cat(header, block));
}
const inflate = (b) => zlib.inflateSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH });

// --- the replay ---------------------------------------------------------------------------
const PEON = [0x3001, 0x3002];
const HALL = [0x3003, 0x3003];
const NONE = [0xffffffff, 0xffffffff];
const records = [
  slot(100, command(1, A.select(1, PEON), u8(0x1a), A.subgroup("opeo", PEON))),
  slot(100),
  slot(100,
    command(1, A.target(0, SMART, 512.5, -256, NONE), A.point(1, "ogre", 640, 704)),
    command(2, A.select(1, HALL), A.none(0x40, "opeo"), A.dequeue(1, "opeo"))),
  cat(u8(0x20, 2), u16(1 + 4 + 3), u8(0x20), u32(0), cstr("gl")),
  slot(250, command(1,
    A.giveItem(0, 852002, 1, 2, HALL, [7, 8]), A.two(0, SMART, 1, 2, "LTlt", 1, 2), A.group(3, PEON, HALL), A.selectGroup(3),
    A.syncData("T", "AAE=="), A.ping(10, 20), A.ally(1, 0x61f), A.give(1, 100, 50), u8(0x61), u8(0x66), u8(0x67), u8(0x01), u8(0x02))),
  // An id with no layout: the rest of THIS command block is lost, the next block is not.
  slot(100, command(1, u8(0x61), u8(0x99, 1, 2, 3)), command(2, u8(0x61))),
  cat(u8(0x17), u32(1), u8(2), u32(8), u32(0)),
];
const replay = parseW3g(buildReplay({ records }), inflate);

console.log("the header");
check("product, version, build", [replay.header.product, replay.header.version, replay.header.build], ["W3XP", 10030, 6061]);
check("multiplayer", replay.header.multiplayer, true);

console.log("the setup");
check("the settings string round-trips", [...decodeSettings(encodeSettings(Buffer.from([0, 1, 2, 255, 254, 7, 8, 9, 10])))], [0, 1, 2, 255, 254, 7, 8, 9, 10]);
check("players (names are UTF-8)", replay.setup.players, [{ id: 1, name: "Grübby", host: true }, { id: 2, name: "Moon", host: false }]);
check("the map and its checksum", [replay.setup.settings.mapPath, replay.setup.settings.mapChecksum], ["Maps\\FrozenThrone\\(2)EchoIsles.w3x", 0x1234abcd]);
check("speed, fixed teams", [replay.setup.settings.speed, replay.setup.settings.fixedTeams], [2, true]);
check("slots", replay.setup.slots.map((s) => [s.playerId, s.team, s.color, s.race, s.computer]), [[1, 0, 0, "orc", false], [2, 1, 1, "random", false]]);
check("seed, select mode, start spots", [replay.setup.randomSeed, replay.setup.selectMode, replay.setup.startSpots], [424242, 0xcc, 2]);

console.log("the clock");
check("length is the sum of the time slots", [replay.stream.lengthMs, replay.stream.slots], [650, 5]);
check("each command block is stamped with its slot's start", replay.stream.commands.map((c) => [c.ms, c.player]), [[0, 1], [200, 1], [200, 2], [300, 1], [550, 1], [550, 2]]);
check("chat", replay.stream.chat, [{ ms: 300, player: 2, mode: 0, text: "gl" }]);
check("a leaver", replay.stream.leaves, [{ ms: 650, player: 2, reason: 1, result: 8 }]);

console.log("the actions");
const acts = replay.stream.commands.map((c) => c.actions);
check("select, pre-subgroup, subgroup", acts[0].map((a) => a.a), ["select", "presub", "subgroup"]);
check("the subgroup names the unit's TYPE", [rawcode(acts[0][2].item), acts[0][2].unit], ["opeo", PEON]);
check("a smart at bare ground", [acts[1][0].shape, isOrderId(acts[1][0].item), acts[1][0].item, acts[1][0].x, acts[1][0].y, isNoObject(acts[1][0].target)], ["target", true, SMART, 512.5, -256, true]);
check("a build: a rawcode at a point, queued", [acts[1][1].shape, rawcode(acts[1][1].item), acts[1][1].flags, acts[1][1].x, acts[1][1].y], ["point", "ogre", 1, 640, 704]);
check("a train and a dequeue", [rawcode(acts[2][1].item), acts[2][2].a, acts[2][2].slot, rawcode(acts[2][2].item)], ["opeo", "dequeue", 1, "opeo"]);
check("the long block reads to its end", acts[3].map((a) => a.a), ["order", "order", "group", "selectgroup", "syncdata", "ping", "ally", "give", "esc", "skillmenu", "buildmenu", "pause", "resume"]);
check("an item handed over", [acts[3][0].shape, acts[3][0].target, acts[3][0].itemObj], ["item", HALL, [7, 8]]);
check("a click onto an object named by its type (a tree)", [acts[3][1].shape, rawcode(acts[3][1].item2), acts[3][1].x2, acts[3][1].y2], ["typed", "LTlt", 1, 2]);
check("a control group", [acts[3][2].group, acts[3][2].units], [3, [PEON, HALL]]);
check("a script's sync data", acts[3][4], { a: "syncdata", prefix: "T", payload: "AAE==" });
check("resources given", acts[3][7], { a: "give", slot: 1, gold: 100, lumber: 50 });

console.log("what it cannot read");
check("an unknown action ends its own block", acts[4], [{ a: "esc" }, { a: "unknown", id: 0x99, bytes: 3 }]);
check("…and the next block is whole", acts[5], [{ a: "esc" }]);
const cut = parseW3g(buildReplay({ records: [slot(100, command(1, u8(0x61))), u8(0x77, 1, 2, 3), slot(100)] }), inflate);
check("an unknown record stops the stream and says where", [cut.stream.stoppedAt.id, cut.stream.stoppedAt.ms, cut.stream.slots], [0x77, 100, 1]);
const short = parseW3g(buildReplay({ records: [slot(100, command(1, cat(u8(0x12), head(0, SMART), f32(1))))] }), inflate);
check("a layout that runs off its block is unknown, not a throw", short.stream.commands[0].actions, [{ a: "unknown", id: 0x12, bytes: 18 }]);
let threw = "";
try { parseW3g(new Uint8Array(100), inflate); } catch (e) { threw = e instanceof W3gError ? "W3gError" : String(e); }
check("a file that is not a replay is refused", threw, "W3gError");

console.log("Reforged's 32-bit block sizes");
const wide = parseW3g(buildReplay({ version: 10032, wide: true, records: [slot(100, command(1, u8(0x61)))] }), inflate);
check("read", [wide.header.version, wide.stream.commands.length, wide.setup.players.length], [10032, 1, 2]);
// A 0x38 player record as a W3Champions replay writes it: id, BattleTag, portrait.
const proto = (field, s) => cat(u8(field * 8 + 2, Buffer.byteLength(s)), Buffer.from(s));
const meta = cat(u8(0x08, 2), proto(2, "Moon#1234"), proto(4, "p042"));
const tagged = parseW3g(buildReplay({ version: 10200, wide: true, meta, records: [slot(100)] }), inflate);
check("the 0x38 player metadata", [tagged.setup.meta, tagged.setup.metaOther, tagged.setup.slots.length], [[{ playerId: 2, battleTag: "Moon#1234", clan: "", portrait: "p042", team: 0 }], [[4, 2]], 2]);
const mislabelled = parseW3g(buildReplay({ version: 10030, wide: true, records: [slot(100)] }), inflate);
check("found by the zlib magic when the version says otherwise", mislabelled.stream.slots, 1);

console.log("coverage");
const cov = emptyCoverage();
addReplay(cov, "synthetic.w3g", replay);
const by = Object.fromEntries(totals(cov).map(([s, n]) => [s, n]));
check("every action is counted once", by.mapped + by.state + by.ignored + by.unmapped + by.unparsed, cov.actions);
check("totals by status", by, { mapped: 11, state: 5, ignored: 6, unmapped: 1, unparsed: 1 });
check("a smart maps to an order", classify(acts[1][0]).status, "mapped");
check("the unknown id remembers what came before it", [...cov.unknown.get(0x99).after], [["esc", 1]]);
check("the map is named by its file", [...cov.maps], [["(2)EchoIsles.w3x", 1]]);

console.log("the timeline: which units each order went to");
const tl = buildTimeline(replay);
const os = orders(tl);
const P = objKey(PEON), H = objKey(HALL);
check("player 1's smart goes to the peon it selected", [os[0].player, os[0].selection, os[0].activeType], [1, [P], "opeo"]);
check("player 2's train goes to ITS selection, not player 1's", [os[2].player, os[2].selection], [2, [H]]);
const grouped = orders(buildTimeline(parseW3g(buildReplay({ records: [slot(100, command(1,
  A.select(1, PEON, HALL), A.group(1, PEON, HALL), A.select(2, PEON, HALL), A.select(1, HALL), A.target(0, SMART, 0, 0, NONE),
  A.selectGroup(1), A.target(0, SMART, 0, 0, NONE)))] }), inflate)));
check("a select replaces the units it removed", grouped[0].selection, [H]);
check("a control group is recalled as the selection", grouped[1].selection, [P, H]);
check("the peon's type is learned from the subgroup record", [tl.objects.get(P).type, tl.objects.get(P).owner, tl.objects.get(H).type], ["opeo", 1, ""]);
check("a dequeue keeps the selection it was clicked on", tl.intents.find((i) => i.action.a === "dequeue").selection, [H]);
check("nothing was ordered with an empty selection", tl.emptySelection, 0);

if (failed) { console.log(`\n${failed} FAILED`); process.exit(1); }
console.log("\nall passed");
