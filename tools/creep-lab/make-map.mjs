// Build the Creep Lab map (tools/creep-lab/README.md).
//
//   node tools/creep-lab/make-map.mjs [--out <file.w3x>] [--only 1,2]
//        [--abils ACpu,ACtb] [--scenes 2,5] [--repeat 5] [--arenas 12]   (a small map for one question)
//        [--edition roc]   Reign of Chaos: its tables, and a .w3m, the only kind that client opens
//        [--blows]    also log every blow in the ability arenas, thrown and landed: a small map only, as --places.
//        [--places]   also log everybody's position once a second in the camps. JASS never frees a string, so a
//                     long run with it slows to a crawl: for a short map only.
//
// Everything in the map is made here: flat ground, a w3i of our own, and lab.j filled in from the
// install's tables. No file of the game's is copied into it. `--only` keeps some of the phases
// (a short run). The job list goes beside the map as `.jobs.json`, which read-log.mjs needs.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { programme, REPO } from "./tables.mjs";

const require = createRequire(import.meta.url);
const parsers = path.join(REPO, "node_modules/mdx-m3-viewer/dist/cjs/parsers");
const { Archive } = require(path.join(parsers, "mpq")).default;
const W3i = require(path.join(parsers, "w3x/w3i/file")).default;
const Player = require(path.join(parsers, "w3x/w3i/player")).default;
const Force = require(path.join(parsers, "w3x/w3i/force")).default;

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const ROC = opt("--edition", "tft") === "roc";
const out = path.resolve(opt("--out", path.join(REPO, ".creep-lab", ROC ? "CreepLab.w3m" : "CreepLab.w3x")));
const only = opt("--only", "").split(",").filter(Boolean).map(Number);

const CELLS = 256; // terrain cells a side: 32768 world units
const HALF = (CELLS * 128) / 2;
const EDGE = { left: 6, right: 6, bottom: 4, top: 8 }; // the unplayable rim, a stock map's own
const COLS = 9, ROWS = 9, SPACING = 3392; // a chase goes 1000 from home, and no arena may hear the next
const ARENAS = Math.min(COLS * ROWS, Number(opt("--arenas", COLS * ROWS))); // how many play at once

// --- the script ----------------------------------------------------------------------------------
const plan = programme(ROC ? "roc" : "tft");
const phases = only.length ? plan.phases.filter((_, i) => only.includes(i + 1)) : plan.phases;
// `--abils ACpu,ACtb`: only those abilities' jobs (a camp's, if a member carries one), `--repeat 5`
// times over, for a chance too small to read off one test
const abils = opt("--abils", "").split(",").filter(Boolean), repeat = Number(opt("--repeat", 1));
const scenes = opt("--scenes", "") && opt("--scenes").split(",").map(Number); // lab.j's SC_* / CS_* numbers
for (const ph of phases) {
  const mine = abils.length ? ph.jobs.filter((j) => (j.camp ? j.camp.units.some((u) => plan.cardOf(u.id).some((a) => abils.includes(a))) : abils.includes(j.abil))) : ph.jobs;
  ph.jobs = Array.from({ length: repeat }, () => mine).flat();
  if (scenes) ph.scenes = [...ph.scenes].map((c, i) => (scenes.includes(i) ? c : "0")).join("");
}
const code = (id) => (id ? `'${id}'` : "0");
const jobs = [], calls = [];
let chunk = [], strips = 0;
const flush = () => {
  if (!chunk.length) return;
  const n = calls.length + 1;
  calls.push(`function AddJobs${n} takes nothing returns nothing\n${chunk.join("\n")}\nendfunction\n`);
  chunk = [];
};
phases.forEach((ph, i) => ph.jobs.forEach((j) => {
  if (j.camp) {
    for (const u of j.camp.units) chunk.push(`    call Member(${code(u.id)}, ${u.x}.0, ${u.y}.0, ${u.face}.0, ${u.camp})`);
    chunk.push(`    call AddCamp(${i + 1}, mN - ${j.camp.units.length}, ${j.camp.units.length})`);
    jobs.push({ phase: i + 1, unit: j.unit, unitName: j.camp.units.map((u) => plan.nameOf(u.id)).join(", "), camp: j.camp.units, maps: j.camp.maps });
    if (chunk.length > 120) flush();
    return;
  }
  for (const s of j.strip) chunk.push(`    call Strip(${code(s)})`);
  chunk.push(`    call AddJob(${i + 1}, ${code(j.unit)}, ${code(j.abil)}, "${j.order}", ${j.strip.length})`);
  strips += j.strip.length;
  jobs.push({ phase: i + 1, unit: j.unit, unitName: plan.nameOf(j.unit), abil: j.abil, abilName: j.abil && plan.nameOf(j.abil), code: j.abil && plan.codeOf(j.abil), order: j.order });
  if (chunk.length > 120) flush();
}));
flush();
const tests = (p) => p.jobs.length * [...p.scenes].filter((c) => c === "1").length;
const pairs = phases.reduce((n, p) => n + tests(p), 0);
// a test is 26 s (a camp's 45) and two short ones 15 s, with 2 s between; the last round of a phase runs part full
const minutes = Math.ceil(phases.reduce((n, p) => n + (tests(p) * (p.owner >= 2 ? 44 : 28)) / ARENAS + 28, 0) / 60);
const stamp = `${jobs.length}-${pairs}-${strips}-v${/LAB_VERSION = (\d+)/.exec(fs.readFileSync(new URL("lab.j", import.meta.url), "utf8"))[1]}`;

const tables = [
  "function AddPhases takes nothing returns nothing",
  ...phases.map((p, i) => `    call Phase(${i + 1}, ${p.owner}, ${p.tech}, ${p.natural}, "${p.scenes}", "${p.name}")`),
  "endfunction", "",
  "function Research takes player p returns nothing",
  ...plan.techs.map(([id, n]) => `    call SetPlayerTechResearched(p, '${id}', ${n})`),
  "endfunction", "",
  "function ResearchCreeps takes nothing returns nothing", "    call Research(pCreep)", "endfunction", "",
  "function ResearchCpu takes nothing returns nothing", "    call Research(pCpu)", "endfunction",
];
const edgeX = [-HALF + EDGE.left * 128, HALF - EDGE.right * 128];
const edgeY = [-HALF + EDGE.bottom * 128, HALF - EDGE.top * 128];
const f1 = (n) => n.toFixed(1);
const cam = [edgeX[0] + 512, edgeY[0] + 256, edgeX[1] - 512, edgeY[1] - 256];
const fill = {
  PLACES: args.includes("--places"), BLOWS: args.includes("--blows"), ARENAS, COLS, JOBS: jobs.length, PHASES: phases.length, PAIRS: pairs, MINUTES: minutes, STAMP: stamp,
  SPACING: f1(SPACING), GRIDX: f1(-((COLS - 1) / 2) * SPACING), GRIDY: f1(-((ROWS - 1) / 2) * SPACING - 100),
  CAMERA: [cam[0], cam[1], cam[2], cam[3], cam[0], cam[3], cam[2], cam[1]].map(f1).join(", "),
};
// AddPhases and Research are called from functions above them only by name (ExecuteFunc), but
// Phase and AddJob are plain calls: the generated half goes below both.
let script = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "lab.j"), "utf8")
  .replace("//@@TABLES@@\n", "")
  .replace("//@@JOBS@@", () => [...tables, "", ...calls].join("\n"))
  .replace("//@@CALLJOBS@@", () => calls.map((_, i) => `    call ExecuteFunc("AddJobs${i + 1}")`).join("\n"))
  .replace(/@([A-Z]+)@/g, (m, k) => (k in fill ? String(fill[k]) : m));
const left = /@[A-Z]+@/.exec(script);
if (left) throw new Error(`lab.j: ${left[0]} was not filled in`);
script = script.replace(/\r?\n/g, "\r\n");

// --- the ground: war3map.w3e v11, flat Lordaeron grass, nothing on it --------------------------------
function terrain() {
  const ground = ["Ldrt", "Ldro", "Ldrg", "Lrok", "Lgrs", "Lgrd"], cliff = ["CLdi", "CLgr"];
  const n = CELLS + 1;
  const b = Buffer.alloc(4 + 4 + 1 + 4 + 4 + ground.length * 4 + 4 + cliff.length * 4 + 16 + n * n * 7);
  let p = b.write("W3E!", 0, "latin1");
  p = b.writeInt32LE(11, p);
  p += b.write("L", p, "latin1");
  p = b.writeInt32LE(0, p);
  p = b.writeInt32LE(ground.length, p);
  for (const g of ground) p += b.write(g, p, "latin1");
  p = b.writeInt32LE(cliff.length, p);
  for (const c of cliff) p += b.write(c, p, "latin1");
  p = b.writeInt32LE(n, p);
  p = b.writeInt32LE(n, p);
  p = b.writeFloatLE(-HALF, p);
  p = b.writeFloatLE(-HALF, p);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const rim = x < EDGE.left || x > CELLS - EDGE.right || y < EDGE.bottom || y > CELLS - EDGE.top;
      p = b.writeUInt16LE(0x2000, p); // height 0
      p = b.writeUInt16LE(0x2000 | (rim ? 0x4000 : 0), p); // water level, and the rim's own bit
      p = b.writeUInt8(4 | (rim ? 0x80 : 0), p); // grass; 0x80 the boundary
      p = b.writeUInt8(0, p);
      p = b.writeUInt8(0xf2, p); // no cliff, layer 2 (ground level)
    }
  }
  return b;
}
function pathing() {
  const n = CELLS * 4;
  const b = Buffer.alloc(16 + n * n, 0x40); // walkable, buildable, no water
  b.write("MP3W", 0, "latin1");
  b.writeInt32LE(0, 4);
  b.writeInt32LE(n, 8);
  b.writeInt32LE(n, 12);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (x < EDGE.left * 4 || x >= n - EDGE.right * 4 || y < EDGE.bottom * 4 || y >= n - EDGE.top * 4) b[16 + y * n + x] = 0xce;
  }
  return b;
}
function doodads() {
  const b = Buffer.alloc(24);
  b.write("W3do", 0, "latin1");
  b.writeInt32LE(8, 4);
  b.writeInt32LE(11, 8); // then no trees, special version 0, no special doodads
  return b;
}

// --- war3map.w3i v25 (Reign of Chaos: v18) ---------------------------------------------------------------------------------
function info() {
  const w = new W3i();
  w.version = ROC ? 18 : 25;
  w.saves = 1;
  w.editorVersion = 6061;
  w.name = "Creep Lab";
  w.author = "OpenWar3";
  w.description = `Watches what creeps and computer casters do with every ability and writes it to CustomMapData. About ${minutes} minutes; nothing to do but wait.`;
  w.recommendedPlayers = "1";
  w.cameraBounds.set([cam[0], cam[1], cam[2], cam[3], cam[0], cam[3], cam[2], cam[1]]);
  w.cameraBoundsComplements.set([EDGE.left, EDGE.right, EDGE.bottom, EDGE.top]);
  w.playableSize.set([CELLS - EDGE.left - EDGE.right, CELLS - EDGE.bottom - EDGE.top]);
  // 0x20 fixed player settings + 0x40 custom forces, so both computer seats fill themselves;
  // 0x400 map properties seen; 0x8000 | 0x4000 as stock TFT maps have. NOT 0x4 (melee).
  w.flags = 0xc460;
  w.tileset = "L";
  w.campaignBackground = -1;
  // The field after the subtitle is the GAME DATA SET (docs/map-compatibility.md): 2 is "melee,
  // latest patch", the numbers a ladder game is played with, on a map that is not a melee one.
  w.loadingScreen = 2;
  w.fogHeight.set([3000, 5000]);
  w.fogDensity = 0.5;
  w.fogColor.set([0, 0, 0, 255]);
  w.waterVertexColor.set([255, 255, 255, 255]);
  const seat = (id, type, race, name) => Object.assign(new Player(), { id, type, race, isFixedStartPosition: 1, name });
  w.players = [seat(0, 1, 1, "Watcher"), seat(1, 2, 1, "Targets"), seat(2, 2, 2, "Computer casters")];
  w.forces = [["Watcher", 1], ["Targets", 2], ["Casters", 4]].map(([name, playerMasks]) => Object.assign(new Force(), { flags: 0, playerMasks, name }));
  return Buffer.from(w.save());
}

// --- the archive, behind the 512-byte header the client insists on (docs/turning.md) -------------------
const mpq = new Archive();
mpq.hashTable.addEmpties(28); // it opens with 4 slots, and a hash table's size is a power of two
const add = (name, bytes) => { if (!mpq.set(name, new Uint8Array(bytes))) throw new Error(`could not add ${name}`); };
add("war3map.w3e", terrain());
add("war3map.w3i", info());
add("war3map.wpm", pathing());
add("war3map.doo", doodads());
add("war3map.shd", Buffer.alloc(CELLS * CELLS * 16));
add("war3map.wts", Buffer.from("\ufeff"));
add("war3map.j", Buffer.from(script, "latin1"));
const body = mpq.save();
const head = Buffer.alloc(512);
let at = head.write("HM3W", 0, "latin1");
at = head.writeInt32LE(0, at);
at += head.write("Creep Lab\0", at, "latin1");
at = head.writeInt32LE(0xc460, at);
head.writeInt32LE(3, at);

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.concat([head, body]));
const base = out.replace(/\.w3[xm]$/i, "");
fs.writeFileSync(`${base}.j`, script);
fs.writeFileSync(`${base}.jobs.json`, JSON.stringify({ stamp, minutes, pairs, phases: phases.map(({ name, owner, tech, natural, scenes }) => ({ name, owner, tech, natural, scenes })), jobs }, null, 1));
console.log(`${out}\n${jobs.length} jobs, ${pairs} tests in ${ARENAS} arenas, about ${minutes} minutes`);
phases.forEach((p, i) => console.log(`  ${i + 1}. ${p.name}: ${p.jobs.length} jobs`));
if (plan.missing.length) console.log(`not in this install, so left out: ${plan.missing.join(", ")}`);
