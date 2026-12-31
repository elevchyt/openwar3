// What a player HEARS of a fight, and how a building RISES, when the rules run somewhere else.
//
// A match played alone runs its rules on their own thread, 20 times a second, and the page is a
// client of it (docs/rules-thread.md). Two things were lost in that move:
//
//  - the blow on armour, the gunshot, the axe and the missile's burst were taken off the page's own
//    sim, which no longer steps, so a match was fought in silence. They are data now (`takeNoises`
//    where the rules run, `playNoises` where the player is), with a lane in the snapshot.
//  - a rising building's Birth clip is pinned to its progress, which comes in 20 times a second, so
//    it was drawn at 20 frames a second. `glideRise` carries it between two tellings.
//
// Run: pnpm test page-feedback
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");

let failed = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
};

(async () => {
// The controller is the page's (it is not in .sim-build), so it is bundled here, as it stands.
// …with the build's own constants (vite.config.ts) at nothing.
const BUILD_FLAGS = ["__OW3_BLP_DECODE__", "__OW3_COMMIT__", "__OW3_MEM_FETCH__", "__OW3_PERF_CONSOLE__", "__OW3_PERF_LOWPERF__", "__OW3_PERF_MS__", "__OW3_PERF_SNAPSHOT_MS__", "__OW3_SIM_FINGERPRINT__", "__OW3_VERSION__"];
const { build } = await import("vite");
const { output } = await build({
  root: REPO, configFile: false, logLevel: "error", publicDir: false, define: Object.fromEntries(BUILD_FLAGS.map((n) => [n, "0"])),
  build: { ssr: join(REPO, "src", "game", "rts.ts"), write: false, minify: false, rollupOptions: { output: { format: "cjs", inlineDynamicImports: true } } },
});
const mod = { exports: {} };
new Function("module", "exports", "require", output[0].code)(mod, mod.exports, require);
const { RtsController, glideRise } = mod.exports;

const own = (o, fields) => { for (const k in fields) Object.defineProperty(o, k, { value: fields[k], writable: true, configurable: true }); };

console.log("the rules' side takes every noise as data, with no sound board and no eyes of its own");
const rules = Object.create(RtsController.prototype);
own(rules, {
  sounds: undefined, byId: new Map(),
  registry: { get: () => undefined },
  defOf: (id) => ({ 1: { model: "Rifleman.mdx", missileArt: "Bullet.mdx" }, 2: { armorSound: "Flesh" }, 3: { lumberSound: "AxeMediumChop" } })[id],
  sim: {
    units: new Map([[1, { x: 10, y: 0 }], [2, { x: 20, y: 0 }], [3, { x: 30, y: 0 }]]),
    drainAttackSwings: () => [1],
    drainHits: () => [{ attackerId: 1, targetId: 2, weaponSound: "MetalMediumSlice", x: 20, y: 0 }, { attackerId: 1, targetId: 2, weaponSound: "", x: 21, y: 0 }],
    drainChops: () => [3],
  },
});
const noises = rules.takeNoises();
check("a swing, a blade on flesh, a bullet and an axe on wood",
  JSON.stringify(noises) === JSON.stringify([
    { k: "swing", id: 1, x: 10, y: 0 },
    { k: "hit", weapon: "MetalMediumSlice", armor: "Flesh", x: 20, y: 0 },
    { k: "missile", art: "Bullet.mdx", x: 21, y: 0 },
    { k: "hit", weapon: "AxeMediumChop", armor: "Wood", x: 30, y: 0 },
  ]), JSON.stringify(noises));

console.log("the page sounds them");
const heard = [];
const page = Object.create(RtsController.prototype);
own(page, {
  byId: new Map(), local: { fogBlocksAt: (p) => p.x > 500 }, heightAt: () => 0, swarmSoundDue: () => true,
  defOf: (id) => ({ 1: { model: "Rifleman.mdx" } })[id],
  sounds: { playImpact: (w, a) => heard.push(`${w}${a}`), playMissile: (a) => heard.push(a), playModelAttack: (m) => heard.push(m) },
});
page.playNoises([...noises, { k: "hit", weapon: "Far", armor: "Flesh", x: 900, y: 0 }]);
check("all four, and not the one in the fog", heard.join() === "Rifleman.mdx,MetalMediumSliceFlesh,Bullet.mdx,AxeMediumChopWood", heard.join());

console.log("a building rising, told of its progress 20 times a second and drawn 120");
{
  const DRAW = 1 / 120, STEP = 1 / 20, BUILD = 60;
  let r, last = -1, still = 0, most = 0, back = 0, behind = 0;
  for (let i = 0; i < 120 * 10; i++) {
    const t = i * DRAW;
    const told = (Math.floor(t / STEP + 1e-9) * STEP) / BUILD;
    r = glideRise(r, "", told, DRAW);
    if (t > 1) {
      const moved = r.shown - last;
      if (moved <= 0) still++;
      if (moved < 0) back++;
      most = Math.max(most, moved / (DRAW / BUILD));
      behind = Math.max(behind, (t / BUILD - r.shown) * BUILD);
    }
    last = r.shown;
  }
  check("it moves on every frame drawn", still === 0, `${still} of 1080 stood still`);
  check("…never back", back === 0);
  check("…by an even amount", most < 1.5, `the longest was ${most.toFixed(2)} frames' worth`);
  check("…and no more than two steps behind", behind <= 2 * STEP + 1e-6, `${(behind * 1000).toFixed(0)} ms`);
  const held = r.to;
  for (let i = 0; i < 240; i++) r = glideRise(r, "", held, DRAW);
  check("with the builder gone it stops where it is", Math.abs(r.shown - held) < 1e-9);
  r = glideRise(r, "", held + STEP / BUILD, DRAW);
  check("…and goes on from there", r.shown >= held && r.shown <= held + STEP / BUILD);
  check("another rise begins at its own progress", glideRise(r, "hkee", 0.4, DRAW).shown === 0.4);
}

console.log("a rally on the ground plays the move arrows once, one on a unit or a building does not");
{
  const page = Object.create(RtsController.prototype);
  own(page, { orderArrows: [], surfaceZ: () => 0 });
  page.rallyFeedback({ x: 5, y: 6, kind: "unit", targetId: 3 });
  check("none on a unit", page.drainOrderArrows().length === 0);
  page.rallyFeedback({ x: 5, y: 6, kind: "point", targetId: 0 });
  const a = page.drainOrderArrows();
  check("one, there, on the ground", a.length === 1 && a[0].x === 5 && a[0].y === 6 && page.drainOrderArrows().length === 0);
}

console.log("a gold mine in the fog takes orders like one in sight, but no hover and no left click");
{
  const at = (x) => ({ id: x, x, y: 0, radius: 128, gold: 12500, entangledBy: 0 });
  const mines = [at(1), at(2), at(3)];
  const page = Object.create(RtsController.prototype);
  // 1 in sight, 2 explored with nobody looking, 3 never explored
  own(page, { local: { fogBlocksAt: (p) => p.x !== 1, hasExplored: (p) => p.x !== 3 }, sim: { nearestMine: (x) => mines.find((m) => m.x === x) ?? null } });
  const picked = [1, 2, 3].map((x) => page.minePickAt(x, 0, 300).mine?.id ?? 0);
  check("orders reach the two on explored ground", picked.join() === "1,2,0", picked.join());
  const seen = [1, 2, 3].map((x) => page.mineSeenAt(x, 0).mine?.id ?? 0);
  check("the pointer only the one in sight", seen.join() === "1,0,0", seen.join());
  // …through the doors the pointer comes in by, and out of the hand when the last eyes leave.
  own(page, { orderMode: null, primary: null, selected: new Set(), hovered: null, hoveredMine: null, hoveredItem: null, selectedMine: null, selectedItem: null, pickAt: () => null, aimPrefers: () => undefined, itemAt: () => null, groundPoint: (x) => [x, 0] });
  const hovers = [1, 2].map((x) => { page.hoverAt(x, 0); return page.hoveredMine; });
  check("hovered in sight, not in the fog", hovers.join() === "1,", hovers.join());
  check("a tap on a fogged one is a tap on the ground", page.selectsMineAt(1, 0) && !page.selectsMineAt(2, 0));
  page.sim.mines = new Map(mines.map((m) => [m.id, m]));
  page.selectedMine = page.hoveredMine = 2;
  page.pruneFogged();
  check("one held as the fog closes is let go", page.selectedMine === null && page.hoveredMine === null);
}

console.log("a Haunted Gold Mine run dry goes down on the page too, and one a script removes only goes");
{
  const end = (over) => {
    const at = Object.create(RtsController.prototype);
    const fell = [];
    own(at, {
      wireDeaths: [], pendingWireDeaths: new Map(), ghosts: { noteDestroyed() {} }, viewpoints: { viewerSeats: () => [] },
      byId: new Map([[113, { unit: { instance: { localLocation: [40, 50, 0] } } }]]),
      onMineCollapse: (id) => fell.push(`collapse ${id}`), onRemove: (id) => fell.push(`gone ${id}`), onDeath: (id) => fell.push(`death ${id}`), ...over,
    });
    return { at, fell };
  };
  const sim = (dry) => ({ units: new Map(), drainDeaths: () => [], drainRemovals: () => [113], drainDeadStructures: () => [], drainPossessed: () => [], takeMineCollapse: () => dry, bodyTaken: () => true });
  const rules = end({ sim: sim(true), matchLinkIsHost: true, matchLink: {} });
  rules.at.retireDrained();
  const told = rules.at.takeWireDeaths();
  check("the rules tell it, though it leaves no body", told.length === 1 && told[0].collapse === true && told[0].x === 40, JSON.stringify(told));
  const page = end({ sim: sim(false), matchLinkIsHost: false, matchLink: {} });
  for (const d of told) page.at.pendingWireDeaths.set(d.id, d);
  page.at.retireDrained();
  check("the page brings it down", page.fell.join() === "collapse 113", page.fell.join());
  const gone = end({ sim: sim(false), matchLinkIsHost: true, matchLink: {} });
  gone.at.retireDrained();
  check("one that is only removed is told as nothing", gone.at.takeWireDeaths().length === 0 && gone.fell.join() === "gone 113", gone.fell.join());
}

console.log(failed ? `\n${failed} check(s) failed` : "\nheard and seen as it happens");
process.exit(failed ? 1 : 0);
})();
