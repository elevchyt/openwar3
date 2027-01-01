// What is drawn ON or BESIDE a body — its health bar, its selection circle, its hover and drag-box
// rings, its voice tag, a camera riding it — is drawn where the BODY is (src/game/simRate.ts, "bodies are drawn BETWEEN
// steps"; RtsController.drawnX).
//
// The bug this pins: a match played alone draws between steps while it loads (20 steps a second),
// then its rules move to their own thread and the page, a client now, steps 60 and stops. Each body
// kept the last place it had been drawn at (`Entry.lerpX`), and the bars and rings read that one
// first: every circle and every bar stayed where its unit had STARTED while the unit walked off.
//
// Run: pnpm test drawn-place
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
const { RtsController } = mod.exports;

const START = { x: 100, y: 200 }, NOW = { x: 640, y: -80 }, GLIDE = { x: 635, y: -78 };
/** A controller with one unit in it: loaded at START, and standing at NOW. */
function controller(lerpOn, drawn) {
  const u = { id: 7, ...NOW, owner: 0, team: 0, hp: 250, maxHp: 250, mana: 0, maxMana: 0, garrisonCap: 0, garrison: [], building: null, buffs: [] };
  const e = { simId: 7, typeId: "opeo", lerpX: drawn.x, lerpY: drawn.y, moveHeight: 0, selRadius: 36, hidden: false };
  const rts = Object.create(RtsController.prototype);
  const own = (fields) => { for (const k in fields) Object.defineProperty(rts, k, { value: fields[k], writable: true, configurable: true }); };
  const bars = [], tags = [];
  own({
    lerpOn, byId: new Map([[7, e]]), entries: [e], selected: new Set([7]), previewIds: [7], hovered: null, hoveredMine: null, selectedMine: null, selectedItem: null,
    localPlayer: 0, interfaceShown: true, altHeld: false, groundSeen: null, barSpecs: [],
    frameUnit: () => u, standZ: () => 0, deckUnder: () => null, ringAllegiance: () => "own", allyDrives: () => false, pruneSelection() {},
    drawnFromMemory: () => false, isLocust: () => false, allyAbilityRow: () => null, barTopOf: () => 100, guised: () => false, unitColor: () => 0,
    registry: { get: () => ({ name: "Peon", abilities: [] }) }, sim: { units: new Map([[7, u]]), mines: new Map(), items: new Map() }, simView: { units: new Map([[7, u]]) },
    voiceLabels: { update() {}, shown: () => 1 },
    overlays: { syncBars: (s) => bars.push(...s), syncVoiceLabels: (s) => tags.push(...s) },
  });
  return { rts, u, e, bars, tags };
}
for (const [name, lerpOn, drawn, want] of [
  ["not drawn between steps, a place left over from the loading", false, START, NOW],
  ["drawn between steps", true, GLIDE, GLIDE],
]) {
  console.log(name);
  const { rts, u, e, bars, tags } = controller(lerpOn, drawn);
  const at = (what, p) => check(what, !!p && p.x === want.x && p.y === want.y, p ? `${p.x}, ${p.y}` : "nothing drawn");
  at("the selection circle", rts.selectionRings()[0]);
  at("the drag box's circle", rts.previewRings()[0]);
  at("a speaker's circle", rts.indicatorRing(7));
  rts.selected.clear();
  rts.hovered = 7;
  at("the circle under the cursor", rts.hoverRing());
  rts.updateHealthBars();
  at("the health bar", bars[0]);
  rts.updateVoiceLabels();
  at("the voice tag", tags[0]);
  // …and a camera that rides a body: one that does not glide with it shakes the whole picture.
  rts.primary = 7;
  rts.orderedSelection = () => [7];
  const point = (p) => p && { x: p[0], y: p[1] };
  at("the camera, its portrait held", point(rts.selectedPosition()));
  at("the camera, its hero key held", point(rts.selectionAnchor()));
}
console.log(failed ? `\n${failed} check(s) failed` : "\neverything stands on its unit");
process.exit(failed ? 1 : 0);
})();
