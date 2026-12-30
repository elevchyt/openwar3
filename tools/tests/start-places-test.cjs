// Where a melee map's players start (src/world/startPlaces.ts): anywhere, and allies next to each
// other. Every player used to start at the start location of their own slot number, so a map was
// the same game every time.
//
// The masks are Lost Temple's own (w3i ally priorities: the ring 0-1-2-3), its starts as well.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { dealStarts, withDealtStarts } = require(join(REPO, ".sim-build", "src", "world", "startPlaces.js"));
const { newSetup, buildStart, seatPeers } = require(join(REPO, ".sim-build", "src", "net", "lobbySetup.js"));

let failed = 0;
function check(what, ok, detail) {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
}

const place = (id, x, y, high, extra = {}) => ({ id, startX: x, startY: y, start: { high, low: 0, ...extra } });
const TEMPLE = [place(0, 1280, -6848, 10), place(1, -6784, -2752, 5), place(2, -576, 6272, 10), place(3, 6848, 1792, 5)];
const beside = (a, b) => Math.abs(a - b) % 2 === 1; // the ring's neighbours
const seat = (id, team) => ({ id, team });
const N = 400;

console.log("LOST TEMPLE, one against one");
{
  const pairs = new Set();
  for (let s = 1; s <= N; s++) {
    const d = dealStarts([seat(0, 0), seat(1, 1)], TEMPLE, s, true);
    pairs.add(`${d.get(0).id}${d.get(1).id}`);
    if (d.get(0).id === d.get(1).id) check("two players on one start", false, `seed ${s}`);
  }
  check("every one of the 12 openings comes up", pairs.size === 12, `${pairs.size}`);
}

console.log("LOST TEMPLE, two against two");
{
  const openings = new Map();
  let split = 0;
  for (let s = 1; s <= N; s++) {
    const d = dealStarts([seat(0, 0), seat(1, 1), seat(2, 0), seat(3, 1)], TEMPLE, s, true);
    const at = [0, 1, 2, 3].map((i) => d.get(i).id);
    if (!beside(at[0], at[2]) || !beside(at[1], at[3])) split++;
    openings.set(at.join(""), (openings.get(at.join("")) ?? 0) + 1);
  }
  check("allies are always side by side", split === 0, `${split} of ${N} apart`);
  // 4 sides for the first pair, and each pair either way round.
  check("…in every way there is", openings.size === 16, `${openings.size}`);
  check("…none of them a favourite", Math.max(...openings.values()) < (N / 16) * 2.2, `${Math.max(...openings.values())} of ${N}`);
  let apart = 0;
  for (let s = 1; s <= N; s++) {
    const d = dealStarts([seat(0, 0), seat(1, 1), seat(2, 0), seat(3, 1)], TEMPLE, s, false);
    if (!beside(d.get(0).id, d.get(2).id)) apart++;
  }
  check("Teams Together off: they may be across the map", apart > N / 5 && apart < N / 2, `${apart} of ${N}`);
}

console.log("a ring of six, three pairs — the last pair is not left on opposite sides");
{
  const ring = [0, 1, 2, 3, 4, 5].map((i) => place(i, Math.cos(i) * 5000, Math.sin(i) * 5000, (1 << ((i + 1) % 6)) | (1 << ((i + 5) % 6))));
  let split = 0;
  for (let s = 1; s <= N; s++) {
    const d = dealStarts([0, 1, 2, 3, 4, 5].map((i) => seat(i, i % 3)), ring, s, true);
    for (let t = 0; t < 3; t++) if (![1, 5].includes(Math.abs(d.get(t).id - d.get(t + 3).id))) split++;
  }
  check("every pair side by side", split === 0, `${split}`);
}

console.log("what the map keeps");
{
  const one = TEMPLE.map((p) => (p.id === 2 ? { ...p, start: { ...p.start, fixed: true } } : p));
  let moved = 0;
  for (let s = 1; s <= 50; s++) {
    const d = dealStarts([seat(0, 0), seat(2, 1)], one, s, true);
    if (d.get(2).id !== 2 || d.get(0).id === 2) moved++;
  }
  check("a player with a fixed start is on it, alone", moved === 0);
  const plain = TEMPLE.map(({ start, ...p }) => p);
  const seats = withDealtStarts([{ ...seat(1, 0), startX: 7, startY: 8 }], plain, 5, true);
  check("a map that deals nothing out is left alone", seats[0].startX === 7 && seats[0].placed === undefined);
}

console.log("a LAN start carries the host's deal");
{
  const map = { isMelee: true, slots: TEMPLE.map((p) => ({ ...p, defaultRace: "human", controller: "user", team: p.id })) };
  const setup = seatPeers(newSetup("m", "Lost Temple", "G", map), [{ id: 1, name: "A", host: true }, { id: 2, name: "B", host: false }]).setup;
  const seen = new Set();
  for (let s = 1; s <= 60; s++) {
    const start = buildStart(setup, s, (r) => r);
    if (!start.slots.every((x) => x.placed && TEMPLE.some((p) => p.startX === x.startX && p.startY === x.startY))) check("a seat off the map's starts", false);
    seen.add(start.slots.map((x) => x.startX).join());
  }
  check("it differs from game to game", seen.size > 6, `${seen.size}`);
  check("…and not for one seed", JSON.stringify(buildStart(setup, 9, (r) => r).slots) === JSON.stringify(buildStart(setup, 9, (r) => r).slots));
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
