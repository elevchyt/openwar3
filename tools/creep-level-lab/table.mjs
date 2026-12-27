// The Creep Level Lab's answer in one table (tools/creep-level-lab/README.md).
//
//   node tools/creep-level-lab/table.mjs <folder with its logs> [<another run> ...] [--jobs <map>.jobs.json]
//
// A row a spell, a column a target; in each cell, a letter a run: Y the spell went off, n the order was
// refused, ! the order was taken and nothing was cast.

import fs from "node:fs";
import path from "node:path";
import { REPO } from "../creep-lab/tables.mjs";

const args = process.argv.slice(2);
const j = args.indexOf("--jobs"), jobs = j >= 0 ? args.splice(j, 2)[1] : path.join(REPO, "tools/creep-level-lab/CreepLevelLab.jobs.json");
if (!args.length) { console.error("table.mjs <folder> [<folder> ...]"); process.exit(2); }
const plan = JSON.parse(fs.readFileSync(jobs, "utf8"));
const id4 = (n) => String.fromCharCode(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);

const rows = new Map(), columns = [];
for (const dir of args) {
  const files = fs.readdirSync(dir).filter((f) => f.startsWith("CreepLevelLab_"));
  const recs = files.flatMap((f) => [...fs.readFileSync(path.join(dir, f), "latin1").matchAll(/Preload\(\s*"(.*)"\s*\)/g)].map((m) => m[1].split("|")));
  const stamp = recs.find((r) => r[0] === "LAB")?.find((x) => x.startsWith("stamp="))?.slice(6);
  if (stamp !== plan.stamp) throw new Error(`${dir}: the log of map ${stamp}, and ${path.basename(jobs)} describes ${plan.stamp}`);
  console.log(`${dir}: ${files.length} files, ${recs.some((r) => r[0] === "END") ? "finished" : "NOT FINISHED"}`);
  plan.tests.forEach((t, n) => {
    const [, spell, target] = /^(.*) on (an? .*)$/.exec(t.name) ?? [];
    if (t.group !== "B") return;
    const mine = recs.filter((r) => Number(r[1]) === n), a = /`(\w{4})`/.exec(spell)[1];
    const taken = mine.some((r) => r[0] === "q" && r[3] === "0" && r[5] === "1"), cast = mine.some((r) => r[0] === "E" && r[3] === "0" && id4(Number(r[4])) === a);
    if (!columns.includes(target)) columns.push(target);
    if (!rows.has(spell)) rows.set(spell, new Map());
    rows.get(spell).set(target, (rows.get(spell).get(target) ?? "") + (cast ? "Y" : taken ? "!" : "n"));
  });
  // by hand: whoever's spell went off, on whom
  const hand = plan.tests.findIndex((t) => t.group === "C");
  for (const r of recs) if (r[0] === "E" && Number(r[1]) === hand) console.log(`  by hand: ${id4(Number(r[4]))} went off on ${r[5] === "4" ? "the level 5 ogre" : r[5] === "5" ? "the level 7 furbolg" : r[5]}`);
}
console.log(`\n| spell | ${columns.join(" | ")} |\n|${" --- |".repeat(columns.length + 1)}`);
for (const [s, c] of rows) console.log(`| ${s} | ${columns.map((k) => c.get(k) ?? "-").join(" | ")} |`);
