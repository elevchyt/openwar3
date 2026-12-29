// Map furniture nobody looks at costs nothing (docs/perf-research.md row 30): the two lists that
// replaced a walk over every doodad on the map, each against the walk it replaced.
//
//   Cell.ow3KeepsTime     what the scene's off-camera pass visits: everything but furniture
//   map.ow3Ended          the doodads whose clip ran out, which are the ones owed a new idle clip
//
// Run: pnpm test furniture
const { join } = require("node:path");
const V = join(__dirname, "..", "..", "node_modules", "mdx-m3-viewer", "dist", "cjs", "viewer");
const Grid = require(join(V, "grid")).default;
const Scene = require(join(V, "scene")).default;
const Doodad = require(join(V, "handlers", "w3x", "doodad")).default;
const War3Map = require(join(V, "handlers", "w3x", "map")).default;
const MdxInstance = require(join(V, "handlers", "mdx", "modelinstance")).default;

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok ? "" : `  (${detail})`}`);
}

const STAND = { name: "Stand", interval: [0, 1000], rarity: 0, nonLooping: 1 };
const DEATH = { name: "Death", interval: [2000, 3000], rarity: 0, nonLooping: 1 };
const grid = new Grid(-4096, -4096, 8192, 8192, 2048, 2048);
const scene = { grid };

/** An instance with the real clock and the real setSequence, and no picture. */
function instance(x, y, r = 64) {
  const i = Object.create(MdxInstance.prototype);
  Object.assign(i, {
    model: { sequences: [STAND, DEATH], bounds: { x: 0, y: 0, z: 0, r } },
    worldLocation: [x, y, 0], worldScale: [1, 1, 1], scene: null, rendered: true,
    left: -1, right: -1, bottom: -1, top: -1,
    sequence: -1, frame: 0, counter: 0, sequenceLoopMode: 0, sequenceEnded: false, blendTime: 0,
    move() {}, scale() {}, rotateLocal() {}, resetEventEmitters() {}, resetAttachments() {},
    setScene(s) { this.scene = s; s.grid.moved(this); },
  });
  return i;
}
const map = Object.create(War3Map.prototype);
Object.assign(map, { anyReady: true, units: [], doodads: [], ow3Ended: [], worldScene: scene });
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const at = () => rnd() * 8000 - 4000;
function plant(x = at(), y = at(), r) {
  const d = new Doodad(map, { addInstance: () => instance(x, y, r) }, {}, { location: [x, y, 0], angle: 0, scale: [1, 1, 1] });
  map.doodads.push(d);
  return d;
}

const cellsAgree = () => grid.cells.every((c) => {
  const want = c.instances.filter((i) => !i.ow3Static);
  const got = c.ow3KeepsTime();
  return want.length === got.length && want.every((x, k) => x === got[k]);
});

for (let i = 0; i < 300; i++) plant(undefined, undefined, i % 9 ? 64 : 1500); // some span cells
check("a map of furniture leaves the off-camera pass nothing to visit", grid.cells.every((c) => c.ow3KeepsTime().length === 0));
const units = Array.from({ length: 40 }, () => { const u = instance(at(), at()); u.setScene(scene); return u; });
check("units are visited, in their cell's own order", cellsAgree());
for (let round = 0; round < 50; round++) {
  const u = units[Math.floor(rnd() * units.length)];
  u.worldLocation[0] = at(); u.worldLocation[1] = at();
  grid.moved(u);
  if (round % 10 === 0) grid.remove(units.pop());
  if (round % 5 === 0) plant();
  if (!cellsAgree()) { check(`cells agree after change ${round}`, false); break; }
}
check("…and still are after 50 moves, removals and new doodads", cellsAgree());

map.update();
check("a new doodad gets its first idle clip on the next update", map.doodads.every((d) => d.instance.sequence === 0));
check("…and the list is empty again", map.ow3Ended.length === 0);

// The list against the walk: whoever the old walk would have given a clip to is on it.
let agreed = true, rolled = 0;
for (let frame = 0; frame < 200; frame++) {
  const inView = map.doodads.filter((_, k) => (k + (frame >> 5)) % 3 === 0); // the camera wanders
  for (const d of inView) d.instance.ow3AdvanceClock(rnd() * 0.03);
  const owed = inView.filter((d) => d.instance.sequenceEnded || d.instance.sequence === -1);
  if (owed.some((d) => !map.ow3Ended.includes(d)) || new Set(map.ow3Ended).size !== map.ow3Ended.length) agreed = false;
  rolled += owed.length;
  map.update();
}
check(`every doodad in view whose clip ended is given a new one (${rolled} over 200 frames)`, agreed && rolled > 100);

const tree = plant(100, 100);
map.update();
tree.instance.setSequence(1);
check("a felled tree is furniture no longer, and keeps time off camera", !tree.instance.ow3Static && cellsAgree()
  && grid.cells.some((c) => c.ow3KeepsTime().includes(tree.instance)));
tree.state = 1; // held on its death: nobody may put it back on its feet
tree.instance.ow3AdvanceClock(5);
map.update();
check("…and one that is held on a clip is not given another", tree.instance.sequence === 1);
tree.instance.setSequence(-1);
tree.state = 0;
map.update();
check("a doodad whose clip was taken away gets an idle one", tree.instance.sequence === 0);

// Scene.update's off-camera pass over real cells: an event that takes a neighbour out mid-walk.
const ticked = [];
const [a, b] = [instance(3000, 3000), instance(3010, 3010)];
for (const i of [a, b]) { i.setScene(scene); i.timeScale = 1; i.updateFrame = 0; }
a.ow3TickHidden = () => { ticked.push("a"); grid.remove(b); b.scene = null; };
b.ow3TickHidden = () => ticked.push("b");
for (const u of units) u.rendered = false;
tree.instance.rendered = false;
const s = Object.assign(Object.create(Scene.prototype), {
  grid, camera: {}, viewer: { frame: 9 }, instances: [], emittedObjectUpdater: { update() {}, alive: 0 },
});
a.scene = b.scene = s;
for (const c of grid.cells) c.isVisible = () => false;
s.update(0.016);
check("an instance taken out of the scene mid-walk is not ticked", ticked.join() === "a", ticked.join());

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
