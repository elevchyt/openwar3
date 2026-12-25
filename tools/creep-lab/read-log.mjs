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
    if (!j || j.camp || !/^[AZSFMTOKDX]$/.test(kind)) continue;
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
    if (ph.owner >= 2) return L.push(...campReport(run, i + 1, ph.name));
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

// --- the camps --------------------------------------------------------------------------------------
const MEET = ["walk", "human", "orc", "elf", "undead", "army", "pull", "mix"];

/** Every camp test of a phase: its members, who they hit, what they cast, where they stood. */
export function campTests(run, phase) {
  const open = new Map(), all = [];
  for (const r of run.recs) {
    const [kind, arena, job, scene, t] = r, j = plan.jobs[Number(job)];
    if (!/^[AZSFOKDHG]$/.test(kind) || !j?.camp || j.phase !== phase) continue;
    if (kind === "A") {
      const test = { j, scene: Number(scene), casts: [], hits: [], track: [], dead: new Map(), left: -1, fight: -1, len: 0 };
      open.set(arena, test);
      all.push(test);
      continue;
    }
    const test = open.get(arena);
    if (!test) continue;
    if (kind === "S") test.casts.push({ slot: Number(r[21]) - 10, abil: id4(r[5]), t: +t, since: +r[6], mana: +r[7], hp: +r[8], who: r[9] === "P" && +r[17] === 0 ? "no target" : r[9] === r[21] ? "self" : Number(r[9]) >= 10 ? "friend" : who(r[9]), slotHit: r[9], type: id4(r[10]), thp: +r[11], good: +r[13], bad: +r[14], victim: r[16] === "1", dist: +r[17], foes: +r[18], allies: +r[19], foes600: +r[20] });
    else if (kind === "H") test.hits.push({ t: +t, slot: Number(r[5]) - 10, on: r[6], type: id4(r[7]), dist: +r[8], hp: +r[9], order: +r[10] });
    else if (kind === "D") test.dead.set(Number(r[5]), +t);
    else if (kind === "K") test.left = +t;
    else if (kind === "Z") { test.fight = +r[6]; test.len = +t; open.delete(arena); }
    else if (kind === "G") test.track.push({ t: +t, foe: +r[5], units: r[6].trim().split(" ").map((x) => { const [k, d, o, hp] = x.split(":"); return { slot: Number(k) - 10, d: +d, o: +o, hp: parseInt(hp), z: hp.endsWith("z") }; }) });
  }
  return all;
}

function campReport(run, phase, name) {
  const tests = campTests(run, phase);
  if (!tests.length) return [];
  const L = [`## Phase ${phase}: ${name}`, "", `${tests.length} tests of ${new Set(tests.map((t) => t.j)).size} camps.`, ""];
  // by creep and ability: how many of them stood in a fight, and how many casts came of it
  const kinds = new Map(), fought = new Map();
  for (const t of tests) {
    if (t.fight < 0) continue;
    t.j.camp.forEach((u, k) => { const f = fought.get(u.id) ?? { n: 0, s: 0 }; f.n++; f.s += (t.dead.get(k + 10) ?? t.len) - t.fight; fought.set(u.id, f); });
    for (const c of t.casts) {
      const id = `${t.j.camp[c.slot]?.id}|${c.abil}`;
      if (!kinds.has(id)) kinds.set(id, []);
      kinds.get(id).push({ ...c, sc: t.scene, test: t });
    }
  }
  L.push("| Creep | Ability | In fights | Casts | A minute | First cast | Met | On | Target hp % | Enemies within 300 | Distance |", "|---|---|---|---|---|---|---|---|---|---|---|");
  for (const [id, cs] of [...kinds].sort()) {
    const [u, a] = id.split("|"), f = fought.get(u), first = new Map();
    for (const c of cs) { const key = `${tests.indexOf(c.test)}/${c.slot}`; if (c.since >= 0 && !first.has(key)) first.set(key, c.since); }
    L.push(`| \`${u}\` | \`${a}\` | ${f.n} | ${cs.length} | ${((cs.length * 60) / f.s).toFixed(1)} | ${first.size ? `${median([...first.values()]).toFixed(1)} s` : "no fight"} | ${count(cs.map((c) => MEET[c.sc])).map(([w, n]) => `${w} ${n}`).join(", ")} | ${count(cs.map((c) => c.who)).map(([w, n]) => `${w} ${n}`).join(", ")} | ${span(cs.map((c) => c.thp))} | ${span(cs.map((c) => c.foes))} | ${span(cs.map((c) => c.dist))} |`);
  }
  const silent = [...fought].filter(([u]) => ![...kinds.keys()].some((k) => k.startsWith(`${u}|`))).map(([u, f]) => `${u} (${f.n})`);
  L.push("", `Cast nothing (times in a fight): ${silent.join(", ")}`, "");
  // a Footman walks in: how near he is when a creep first swings, asleep or not
  const walk = tests.filter((t) => t.scene === 0);
  const near = walk.filter((t) => t.hits.length).map((t) => { const g = [...t.track].reverse().find((x) => x.t <= t.hits[0].t); return g?.foe ?? 0; });
  const slept = walk.filter((t) => t.track.some((g) => g.units.some((u) => u.z))).length;
  L.push(`**Walked at by one Footman**: ${near.length} of ${walk.length} camps fought${near.length ? `; he was ${median(near)} from the middle at the first swing (${span(near)})` : ""}; ${slept} had a creep asleep.`, "");
  // the first victims, and how often a creep changes its mind
  for (const sc of [1, 2, 3, 4, 5, 7]) {
    const mine = tests.filter((t) => t.scene === sc && t.hits.length);
    if (!mine.length) continue;
    const per = mine.flatMap((t) => t.j.camp.map((_, k) => t.hits.filter((h) => h.slot === k))).filter((h) => h.length);
    const secs = mine.reduce((n, t) => n + t.j.camp.reduce((m, _, k) => m + (t.dead.get(k + 10) ?? t.len) - t.fight, 0), 0);
    L.push(`**${MEET[sc]}**: first victims ${count(per.map((h) => h[0].type)).map(([w, n]) => `${w} ${n}`).join(", ")}; all victims ${count(per.flat().map((h) => h.type)).map(([w, n]) => `${w} ${n}`).join(", ")}; a creep changed victim ${((per.reduce((n, h) => n + h.length - 1, 0) * 60) / secs).toFixed(1)} times a minute.`);
  }
  const pull = tests.filter((t) => t.scene === 6 && t.left >= 0);
  if (pull.length) {
    const far = pull.flatMap((t) => t.j.camp.map((_, k) => Math.max(0, ...t.track.map((g) => g.units.find((u) => u.slot === k)?.d ?? 0))));
    const home = pull.map((t) => { const g = t.track.find((x) => x.t > t.left + 3 && x.units.every((u) => u.d < 80)); return g ? g.t - t.left : null; });
    const back = home.filter((x) => x !== null);
    L.push("", `**Pulled**: ${pull.length} camps chased a hero who left. Furthest from home: median ${median(far)}, most ${Math.max(...far)}. All home again ${back.length ? `${median(back).toFixed(0)} s (${span(back.map(Math.round))}) after he left` : "never"} in ${back.length} of ${pull.length}.`);
  }
  L.push("");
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
    if (!j || !/^[AZSFMTOKDXHG]$/.test(r[0]) || (j.abil !== raw && j.unit !== raw && !j.camp?.some((u) => u.id === raw))) continue;
    const rest = r.slice(5).map((x) => (/^\d{9,10}$/.test(x) ? id4(x) : x)).join(" ");
    console.log(`phase ${j.phase} ${j.unit} ${SCENES[Number(r[3])].padEnd(8)} ${r[4].padStart(6)}  ${r[0]} ${rest}`);
  }
} else {
  const jobs = fold(run);
  const lines = report(run, jobs);
  if (vs) lines.push(...compare(jobs, fold(read(vs))));
  if (out) { fs.writeFileSync(out, lines.join("\n") + "\n"); console.log(`${out}: ${lines.length} lines`); } else console.log(lines.join("\n"));
}
