// Build a scene lab's map (tools/scene-lab/README.md).
//
//   node tools/scene-lab/make-map.mjs items|abilities|levels [--out <file.w3x>] [--groups E,F] [--match "spell shield"] [--arenas 12]
//
// Everything in the map is made here (tools/lab-map.mjs) out of lab.j and the lab's own tests.mjs; no file of the
// game's is copied into it. `--groups` and `--match` keep some of the tests, for one question. The
// tests go beside the map as `.jobs.json`, which read-log.mjs needs.

import fs from "node:fs";
import path from "node:path";
import { labMap, playable } from "../lab-map.mjs";
import { REPO } from "../creep-lab/tables.mjs";
import { OPS, OP_LAST } from "./scenes.mjs";
import { labOf } from "./labs.mjs";

const args = process.argv.slice(2);
const lab = labOf(args[0]);
const { programme } = await import(`../${lab.dir}/tests.mjs`);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = path.resolve(opt("--out", path.join(REPO, `.${lab.dir}`, `${lab.file}.w3x`)));
const groups = opt("--groups", "").split(",").filter(Boolean), match = opt("--match", "").toLowerCase();

const CELLS = 256, EDGE = { left: 6, right: 6, bottom: 4, top: 8 }; // the creep lab's field
const COLS = 9, ROWS = 9, SPACING = 3392;
const ARENAS = Math.min(COLS * ROWS, Number(opt("--arenas", COLS * ROWS)));

const plan = programme();
const tests = plan.tests.filter((t) => (!groups.length || groups.includes(t.group)) && t.name.toLowerCase().includes(match));
if (!tests.length) throw new Error("no test is left");

const num = (n) => (Number.isInteger(n) ? `${n}.0` : String(+n.toFixed(3)));
const ref = (v) => (typeof v === "string" ? `'${v}'` : String(v));
const calls = [];
let chunk = [];
const flush = () => {
  if (!chunk.length) return;
  calls.push(`function AddTests${calls.length + 1} takes nothing returns nothing\n${chunk.join("\n")}\nendfunction\n`);
  chunk = [];
};
let steps = 0;
for (const t of tests) {
  chunk.push(`    call Test(${num(t.len)}, ${t.alone})`);
  for (const b of t.buffs) chunk.push(`    call Buff('${b}')`);
  // the clock decides, and steps of one second keep the order they were written in
  for (const s of t.steps.map((x, n) => ({ ...x, n })).sort((a, b) => a.t - b.t || a.n - b.n)) {
    chunk.push(`    call S(${num(s.t)}, OP_${s.op}, ${s.a}, ${ref(s.b)}, ${ref(s.c)}, ${num(s.x)}, ${num(s.y)}, "${s.s}")`);
    steps++;
  }
  if (chunk.length > 150) flush();
}
flush();

const together = tests.filter((t) => !t.alone), alone = tests.filter((t) => t.alone);
const sum = (l) => l.reduce((n, t) => n + t.len + 2, 0);
const minutes = Math.ceil((sum(together) / ARENAS + Math.max(...together.map((t) => t.len), 0) + sum(alone)) / 60);
const source = fs.readFileSync(new URL("lab.j", import.meta.url), "utf8");
const stamp = `${tests.length}-${steps}-v${/LAB_VERSION = (\d+)/.exec(source)[1]}`;
const ops = OPS.map((o, i) => `    constant integer OP_${o} = ${i}`).concat(Object.entries(OP_LAST).map(([k, o]) => `    constant integer OP_LAST_${k} = ${OPS.indexOf(o)}`));
const f1 = (n) => n.toFixed(1);
const fill = {
  TITLE: lab.title, FILE: lab.file,
  ARENAS, COLS, TESTS: tests.length, STAMP: stamp, MINUTES: minutes, OPS: ops.join("\n"),
  SPACING: f1(SPACING), GRIDX: f1(-((COLS - 1) / 2) * SPACING), GRIDY: f1(-((ROWS - 1) / 2) * SPACING - 100),
  CAMERA: playable(CELLS, EDGE).camera.map(f1).join(", "),
};
let script = source
  .replace("//@@TESTS@@", () => calls.join("\n"))
  .replace("//@@TECHS@@", () => plan.techs.map(([id, n]) => `    call SetPlayerTechResearched(p, '${id}', ${n})`).join("\n"))
  .replace("//@@CALLTESTS@@", () => calls.map((_, i) => `    call ExecuteFunc("AddTests${i + 1}")`).join("\n"))
  .replace(/@([A-Z]+)@/g, (m, k) => (k in fill ? String(fill[k]) : m));
const left = /@[A-Z]+@/.exec(script);
if (left) throw new Error(`lab.j: ${left[0]} was not filled in`);
script = script.replace(/\r?\n/g, "\r\n");

const bytes = labMap({
  title: lab.title, cells: CELLS, edge: EDGE, script,
  description: `Plays scripted scenes with ${lab.about} and writes what happened to CustomMapData. About ${minutes} minutes; nothing to do but wait.`,
  seats: [{ race: 1, name: "Watcher" }, { race: 1, name: "Enemies", computer: true }, { race: 1, name: "Allies", computer: true }],
});
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, bytes);
const base = out.replace(/\.w3x$/i, "");
fs.writeFileSync(`${base}.j`, script);
fs.writeFileSync(`${base}.jobs.json`, JSON.stringify({
  stamp, minutes, ops: OPS,
  tests: tests.map((t) => ({ group: t.group, name: t.name, len: t.len, units: t.units, items: t.items, steps: t.steps.map((s) => [s.t, s.op, s.a, s.b, s.c, s.x, s.y, s.s]) })),
}).replace(/\{"group"/g, '\n{"group"'));
console.log(`${out}\n${tests.length} tests (${alone.length} one at a time), ${steps} steps in ${ARENAS} arenas, about ${minutes} minutes`);
