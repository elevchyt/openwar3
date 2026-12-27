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
import { labMap, playable } from "../lab-map.mjs";
import { programme, REPO } from "./tables.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const ROC = opt("--edition", "tft") === "roc";
const out = path.resolve(opt("--out", path.join(REPO, ".creep-lab", ROC ? "CreepLab.w3m" : "CreepLab.w3x")));
const only = opt("--only", "").split(",").filter(Boolean).map(Number);

const CELLS = 256; // terrain cells a side: 32768 world units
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
const f1 = (n) => n.toFixed(1);
const { camera } = playable(CELLS, EDGE);
const fill = {
  PLACES: args.includes("--places"), BLOWS: args.includes("--blows"), ARENAS, COLS, JOBS: jobs.length, PHASES: phases.length, PAIRS: pairs, MINUTES: minutes, STAMP: stamp,
  SPACING: f1(SPACING), GRIDX: f1(-((COLS - 1) / 2) * SPACING), GRIDY: f1(-((ROWS - 1) / 2) * SPACING - 100),
  CAMERA: camera.map(f1).join(", "),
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

// --- the map around it ---------------------------------------------------------------------------------
const bytes = labMap({
  title: "Creep Lab", roc: ROC, cells: CELLS, edge: EDGE, script,
  description: `Watches what creeps and computer casters do with every ability and writes it to CustomMapData. About ${minutes} minutes; nothing to do but wait.`,
  seats: [{ race: 1, name: "Watcher" }, { race: 1, name: "Targets", computer: true }, { race: 2, name: "Computer casters", force: "Casters", computer: true }],
});

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, bytes);
const base = out.replace(/\.w3[xm]$/i, "");
fs.writeFileSync(`${base}.j`, script);
fs.writeFileSync(`${base}.jobs.json`, JSON.stringify({ stamp, minutes, pairs, phases: phases.map(({ name, owner, tech, natural, scenes }) => ({ name, owner, tech, natural, scenes })), jobs }, null, 1));
console.log(`${out}\n${jobs.length} jobs, ${pairs} tests in ${ARENAS} arenas, about ${minutes} minutes`);
phases.forEach((p, i) => console.log(`  ${i + 1}. ${p.name}: ${p.jobs.length} jobs`));
if (plan.missing.length) console.log(`not in this install, so left out: ${plan.missing.join(", ")}`);
