// Read what the Creep Lab map wrote (tools/creep-lab/README.md).
//
//   node tools/creep-lab/read-log.mjs <folder with CreepLab_*.txt> [--jobs <map>.jobs.json]
//        [--vs <another folder>] [--out report.md] [--raw <ability or unit id>]
//
// One row an ability and phase: whether the caster ever used it by itself, in which scenarios, how
// long into the fight, on whom, and how many enemies stood there. `--vs` sets a second run beside
// the first (the original's log and OpenWar3's, off the SAME map build) and lists where they part.
// `--raw` prints one ability's lines decoded, for the questions a table cannot answer.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const jobsFile = opt("--jobs") ?? path.join(REPO, ".creep-lab", "CreepLab.jobs.json");
const vs = opt("--vs"), out = opt("--out"), raw = opt("--raw");
const dir = args[0];
if (!dir) { console.error("read-log.mjs <folder with CreepLab_*.txt> [--vs <folder>] [--out report.md] [--raw <id>]"); process.exit(2); }

const plan = JSON.parse(fs.readFileSync(jobsFile, "utf8"));
const SCENES = ["rest", "near", "solo", "one", "two", "three", "crowd", "hero", "mages", "summon", "buffed", "air", "corpses", "weak", "control"];
const CONTROL = 14, CONTROL_FROM = 4.9; // the first order by hand comes 5 s in (StartArena's aNextC)
const id4 = (n) => { const v = Number(n) >>> 0; return v > 0xffffff ? String.fromCharCode(v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255) : String(n); };
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const who = (w) => (w === "0" ? "self" : w === "1" || w === "2" ? "friend" : /^\d$/.test(w) ? "enemy" : { W: "enemy summon", w: "own summon", P: "point" }[w] ?? "no target");

/** Every record of a run, in the order it was written. */
function read(folder) {
  const files = fs.readdirSync(folder).filter((f) => /^CreepLab_\d+\.txt$/i.test(f)).sort((a, b) => parseInt(a.slice(9)) - parseInt(b.slice(9)));
  if (!files.length) throw new Error(`no CreepLab_*.txt in ${folder}`);
  let recs = [];
  for (const f of files) {
    for (const line of fs.readFileSync(path.join(folder, f), "latin1").split(/\r?\n/)) {
      const m = /Preload\(\s*"(.*)"\s*\)/.exec(line);
      if (!m) continue;
      const r = m[1].split("|");
      if (r[0] === "LAB") recs = []; // a second run in the same folder starts its files over
      recs.push(r);
    }
  }
  const lab = recs.find((r) => r[0] === "LAB");
  if (!lab) throw new Error(`${folder}: the first file (CreepLab_001.txt) is missing`);
  const stamp = lab.find((x) => x.startsWith("stamp="))?.slice(6);
  if (stamp !== plan.stamp) throw new Error(`${folder}: this log is of map ${stamp}, and ${path.basename(jobsFile)} describes ${plan.stamp}. Use the .jobs.json made with that map.`);
  return { files: files.length, recs, lab, ended: recs.some((r) => r[0] === "END") };
}

/** Fold a run into one entry per (job, ability). */
function fold(run) {
  const jobs = plan.jobs.map((j, n) => ({ ...j, n, ran: new Set(), notes: new Set(), control: "", by: new Map(), mana: new Map(), orders: new Map(), forms: new Set(), lost: 0 }));
  for (const r of run.recs) {
    const [kind, , job, scene, t] = r;
    const j = jobs[Number(job)];
    if (!j || !/^[AZSFMTOKDX]$/.test(kind)) continue;
    const sc = Number(scene), byHand = sc === CONTROL && Number(t) >= CONTROL_FROM;
    if (kind === "A") j.ran.add(sc);
    else if (kind === "X") j.notes.add(r[5]);
    else if (kind === "K") { if (r[6] === "1") j.control ||= r[5]; }
    else if (byHand) { if (kind === "S" || kind === "T") j.control ||= "order"; }
    else if (kind === "M") j.mana.set(sc, (j.mana.get(sc) ?? 0) + 1);
    else if (kind === "O") j.orders.set(r[6] || r[5], (j.orders.get(r[6] || r[5]) ?? 0) + 1);
    else if (kind === "T") j.forms.add(id4(r[5]));
    else if (kind === "S") {
      const a = id4(r[5]);
      if (!j.by.has(a)) j.by.set(a, []);
      j.by.get(a).push({
        sc, t: +t, since: +r[6], mana: +r[7], hp: +r[8], who: r[9] === "P" && +r[17] === 0 ? "no target" : who(r[9]), type: id4(r[10]), thp: +r[11], tmana: +r[12],
        good: +r[13], bad: +r[14], order: +r[15], victim: r[16] === "1", dist: +r[17], foes: +r[18], allies: +r[19], foes600: +r[20],
      });
    }
  }
  return jobs;
}

const count = (list) => { const m = new Map(); for (const x of list) m.set(x, (m.get(x) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
const span = (a) => { const lo = Math.min(...a), hi = Math.max(...a); return lo === hi ? `${lo}` : `${lo}–${hi}`; };

function row(j, abil, casts) {
  const used = casts.length > 0, mana = [...j.mana.keys()];
  const verdict = used ? "**casts**"
    : abil === "none" ? "used none of its abilities"
    : j.forms.size ? `changes form (${[...j.forms].join(", ")})`
    : mana.length ? "spends mana as it attacks"
    : j.control ? "**never** (the button works)"
    : !j.ran.has(CONTROL) ? "never so far (its control was not played)"
    : "never; ordered by hand it did nothing either";
  const where = (used ? count(casts.map((c) => c.sc)).sort((a, b) => a[0] - b[0]) : mana.map((s) => [s, j.mana.get(s)])).map(([s, n]) => `${SCENES[s]} ${n}`).join(", ");
  const quiet = [...j.ran].filter((s) => s !== CONTROL && !casts.some((c) => c.sc === s)).sort((a, b) => a - b).map((s) => SCENES[s]).join(", ");
  const first = new Map();
  for (const c of casts) if (c.since >= 0 && !first.has(c.sc)) first.set(c.sc, c.since);
  const aimed = casts.filter((c) => c.type !== "0");
  const at = count(casts.map((c) => c.who)).map(([w, n]) => `${w} ${n}`).join(", ");
  const kinds = count(aimed.map((c) => c.type)).slice(0, 4).map(([t]) => t).join(" ");
  const cells = [
    `${j.unitName} \`${j.unit}\``, `${abil === j.abil ? j.abilName : ""} \`${abil}\``, verdict, where, used ? quiet : "",
    first.size ? `${median([...first.values()]).toFixed(1)} s` : casts.length ? "no fight" : "",
    at + (kinds ? ` (${kinds})` : ""), aimed.length ? span(aimed.map((c) => c.thp)) : "",
    casts.length ? span(casts.map((c) => c.foes)) : "", casts.length ? span(casts.map((c) => c.dist)) : "",
    [...j.notes].join("; "),
  ];
  return `| ${cells.join(" | ")} |`;
}

function report(run, jobs) {
  const L = [`# Creep Lab`, "", `${run.files} files, map ${plan.stamp}, a Grunt has ${run.lab.find((x) => x.startsWith("gruntHp="))?.slice(8)} hit points (700 = the melee tables of 1.30.4).${run.ended ? "" : " **The run did not reach its end.**"}`, ""];
  plan.phases.forEach((ph, i) => {
    const mine = jobs.filter((j) => j.phase === i + 1 && j.ran.size);
    if (!mine.length) return;
    L.push(`## Phase ${i + 1}: ${ph.name}`, "", "| Caster | Ability | By itself | Casts per scenario | Not in | First cast | On | Target hp % | Enemies within 300 | Distance | Note |", "|---|---|---|---|---|---|---|---|---|---|---|");
    for (const j of mine) {
      const seen = j.abil ? [j.abil] : [];
      for (const a of j.by.keys()) if (!seen.includes(a)) seen.push(a);
      if (!seen.length) seen.push("none");
      for (const a of seen) L.push(row(j, a, j.by.get(a) ?? []));
    }
    L.push("");
  });
  return L;
}

/** Where two runs of one map build disagree. */
function compare(a, b) {
  const L = ["# Where the two runs differ", "", "First = the folder named first, second = `--vs`. Only scenarios both runs played are counted.", "", "| Phase | Caster | Ability | First | Second |", "|---|---|---|---|---|"];
  const text = (list) => (list.length ? `${count(list.map((c) => c.sc)).sort((x, y) => x[0] - y[0]).map(([s, n]) => `${SCENES[s]} ${n}`).join(", ")}; on ${count(list.map((c) => c.who)).map(([w]) => w).join(", ")}` : "never");
  a.forEach((j, n) => {
    const k = b[n], both = [...j.ran].filter((s) => k.ran.has(s));
    if (!both.length) return;
    for (const abil of new Set([...(j.abil ? [j.abil] : []), ...j.by.keys(), ...k.by.keys()])) {
      const x = (j.by.get(abil) ?? []).filter((c) => both.includes(c.sc)), y = (k.by.get(abil) ?? []).filter((c) => both.includes(c.sc));
      const sig = (l) => [[...new Set(l.map((c) => c.sc))].sort().join(), [...new Set(l.map((c) => c.who))].sort().join()].join("/");
      if (sig(x) !== sig(y)) L.push(`| ${j.phase} | ${j.unitName} \`${j.unit}\` | ${abil === j.abil ? j.abilName : ""} \`${abil}\` | ${text(x)} | ${text(y)} |`);
    }
  });
  return L;
}

const run = read(dir);
if (raw) {
  for (const r of run.recs) {
    const j = plan.jobs[Number(r[2])];
    if (!j || !/^[AZSFMTOKDX]$/.test(r[0]) || (j.abil !== raw && j.unit !== raw)) continue;
    const rest = r.slice(5).map((x) => (/^\d{9,10}$/.test(x) ? id4(x) : x)).join(" ");
    console.log(`phase ${j.phase} ${j.unit} ${SCENES[Number(r[3])].padEnd(8)} ${r[4].padStart(6)}  ${r[0]} ${rest}`);
  }
} else {
  const jobs = fold(run);
  const lines = report(run, jobs);
  if (vs) lines.push(...compare(jobs, fold(read(vs))));
  if (out) { fs.writeFileSync(out, lines.join("\n") + "\n"); console.log(`${out}: ${lines.length} lines`); } else console.log(lines.join("\n"));
}
