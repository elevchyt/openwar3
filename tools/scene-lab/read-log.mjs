// Read what a scene lab's map wrote (tools/scene-lab/README.md).
//
//   node tools/scene-lab/read-log.mjs items|abilities|levels <folder with its logs> [--jobs <map>.jobs.json]
//        [--groups E,F] [--match "wind walk"]      the tests to show
//        [--vs <another folder>]                   a second run of the SAME map: only the tests that part
//        [--out report.md]
//
// Every test is told as a story: a line a second (or a thing that happened), in words. With `--vs`
// the two stories are folded into FACTS first (who was hurt by how much, which buffs came, what the
// bag held at the end ...), because two engines never agree on the tenth of a second.

import fs from "node:fs";
import path from "node:path";
import { REPO } from "../creep-lab/tables.mjs";
import { labOf } from "./labs.mjs";

const args = process.argv.slice(2);
const lab = labOf(args.shift());
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const jobsFile = opt("--jobs") ?? path.join(REPO, `.${lab.dir}`, `${lab.file}.jobs.json`);
const vs = opt("--vs"), out = opt("--out"), groups = (opt("--groups") ?? "").split(",").filter(Boolean), match = (opt("--match") ?? "").toLowerCase();
const dir = args[0];
if (!dir) { console.error("read-log.mjs items|abilities|levels <folder> [--vs <folder>] [--groups E,F] [--match text] [--out report.md]"); process.exit(2); }

const plan = JSON.parse(fs.readFileSync(jobsFile, "utf8"));
const id4 = (n) => { const v = Number(n) >>> 0; return v > 0xffffff ? String.fromCharCode(v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255) : String(n); };
const FLAGS = ["alive", "hidden", "invulnerable", "stunned", "ethereal", "magic-immune", "asleep", "snared", "polymorphed", "INVISIBLE", "seen", "DETECTED", "illusion", "summoned", "seen-by-ally", "paused"];
const STATS = ["type", "owner", "speed", "armour", "maxhp", "maxmana", "level", "xp", "str", "agi", "int", "points"];

function read(folder) {
  const files = fs.readdirSync(folder).filter((f) => f.startsWith(`${lab.file}_`)).sort((a, b) => parseInt(a.slice(lab.file.length + 1)) - parseInt(b.slice(lab.file.length + 1)));
  if (!files.length) throw new Error(`no ${lab.file}_*.txt in ${folder}`);
  let recs = [];
  for (const f of files) for (const line of fs.readFileSync(path.join(folder, f), "latin1").split(/\r?\n/)) {
    const m = /Preload\(\s*"(.*)"\s*\)/.exec(line);
    if (!m) continue;
    const r = m[1].split("|");
    if (r[0] === "LAB") recs = [];
    recs.push(r);
  }
  const head = recs.find((r) => r[0] === "LAB");
  if (!head) throw new Error(`${folder}: the first file is missing`);
  const stamp = head.find((x) => x.startsWith("stamp="))?.slice(6);
  if (stamp !== plan.stamp) throw new Error(`${folder}: this log is of map ${stamp}, and ${path.basename(jobsFile)} describes ${plan.stamp}`);
  const byTest = new Map();
  for (const r of recs) if (/^[a-zA-Z]$/.test(r[0])) { const n = Number(r[1]); if (!byTest.has(n)) byTest.set(n, []); byTest.get(n).push({ k: r[0], t: Number(r[2]), a: r.slice(3) }); }
  return { byTest, ended: recs.find((r) => r[0] === "END"), files: files.length };
}

/** The engine's name for an order id, off our own table. */
const ORDER_NAME = new Map([...fs.readFileSync(path.join(REPO, "src/jass/orderIds.ts"), "utf8").matchAll(/^\s+(\w+): (85\d{4})/gm)].map((m) => [Number(m[2]), m[1]]));
const orderName = (id) => ORDER_NAME.get(id) ?? String(id);
/** What an ANSWERS step was told yes to, by the orders' names. */
const answered = (list) => {
  const ways = new Map();
  for (const x of list.trim().split(" ").filter(Boolean)) { const n = orderName(+x.slice(1)); ways.set(n, (ways.get(n) ?? "") + x[0]); }
  return [...ways].map(([n, w]) => `${n}(${w})`).join(" ") || "nothing";
};
/** The seats an AIMS step was let aim at; the last mark is the bare point. */
const aimed = (test, marks) => [...marks].flatMap((m, i) => (m !== "1" ? [] : [i === marks.length - 1 ? "the ground" : `${i}:${test.units[i]}`])).join(" ") || "nobody";
/** The neutral players are 12-15 to an old map and 24-27 on the client's own table (src/data/enums.ts). */
const seat = (n) => (Number(n) >= 24 ? Number(n) - 12 : n);

/** One test's records as lines of words. */
export function story(test, recs) {
  const stat = new Map(), mask = new Map(), bars = new Map(), names = { ...test.units }, L = [];
  const who = (k) => (k === "-" || k === "?" ? k : `${k}:${names[k] ?? "?"}`);
  const say = (r, s) => L.push(`${r.t.toFixed(2).padStart(7)}  ${s}`);
  const steps = test.steps.map(([t, op, a, b, c, x, y, s]) => ({ k: "@", t, a: [op, a, b, c, x, y, s] })).filter((r) => r.a[0] !== "UNIT");
  const all = [...steps, ...recs].map((r, n) => ({ ...r, n })).sort((a, b) => a.t - b.t || (a.k === "@" ? -1 : 0) - (b.k === "@" ? -1 : 0) || a.n - b.n);
  for (const r of all) {
    const a = r.a;
    if (r.k === "@") say(r, `> ${a[0]} ${a.slice(1).filter((x) => x !== "" && x !== undefined).join(" ")}`);
    else if (r.k === "f") {
      const now = Number(a[1]), was = mask.get(a[0]);
      mask.set(a[0], now);
      if (was === undefined) say(r, `${who(a[0])} is ${FLAGS.filter((_, i) => now & (1 << i)).join(" ")}`);
      else say(r, `${who(a[0])} ${FLAGS.flatMap((f, i) => ((now ^ was) & (1 << i) ? [(now & (1 << i) ? "+" : "-") + f] : [])).join(" ")}`);
    } else if (r.k === "s") {
      const now = a.slice(1), was = stat.get(a[0]);
      now[0] = id4(now[0]); now[1] = seat(now[1]);
      stat.set(a[0], now);
      if (!was) say(r, `${who(a[0])} ${now.map((v, i) => `${STATS[i]} ${v}`).join(", ")}`);
      else say(r, `${who(a[0])} ${now.flatMap((v, i) => (v !== was[i] ? [`${STATS[i]} ${was[i]}->${v}`] : [])).join(", ")}`);
    } else if (r.k === "b") say(r, `${who(a[0])} buffs [${a.slice(1).map(id4).join(" ")}]`);
    else if (r.k === "i") say(r, `${who(a[0])} bag [${a.slice(1).map((x) => { const [s, i, c] = x.split(":"); return `${s}:${id4(i)}${c === "0" ? "" : `x${c}`}`; }).join(" ")}]`);
    else if (r.k === "o") say(r, `${who(a[0])} order ${a[1]}`);
    else if (r.k === "l") { say(r, `${who(a[0])} life ${a[1]} mana ${a[2]}`); bars.set(a[0], a); }
    else if (r.k === "p") say(r, `${who(a[0])} at ${a[1]},${a[2]}`);
    else if (r.k === "n") { names[a[0]] = id4(a[1]); say(r, `NEW ${who(a[0])} by ${a[2]} for player ${a[3]} at ${a[4]},${a[5]} facing ${a[6]}`); }
    else if (r.k === "g") say(r, `${who(a[0])} is gone`);
    else if (r.k === "u") say(r, `  ${a[0]} -> ${a[3] === "1" ? "yes" : "NO"}`);
    else if (r.k === "q") say(r, `  ${who(a[0])} ${a[1]} -> ${a[2] === "1" ? "yes" : "NO"}`);
    else if ("CEN".includes(r.k)) say(r, `${who(a[0])} ${{ C: "begins", E: "CASTS", N: "ends" }[r.k]} ${id4(a[1])} on ${/^\d+$/.test(a[2]) ? who(a[2]) : a[2]}`);
    else if (r.k === "w") say(r, `  ${who(a[0])} ${id4(a[1])} answers to: ${answered(a[2])}`);
    else if (r.k === "y") say(r, `  ${who(a[0])} ${id4(a[1])} may aim at: ${aimed(test, a[2])}`);
    else if (r.k === "a") say(r, `${who(a[0])} strikes at ${who(a[1])}`);
    else if (r.k === "h") say(r, `${who(a[0])} hurts ${who(a[1])} ${a[2]}`);
    else if (r.k === "d") say(r, `${who(a[0])} DIES by ${who(a[1])}`);
    else if (r.k === "e") say(r, `${who(a[1])} event ${a[0]} ${id4(a[2])}x${a[3]}`);
    else if (r.k === "c") say(r, `${who(a[0])} cooldown of ${id4(a[1])}: ${a[2]}`);
    else if (r.k === "t") say(r, `hour ${a[0]}, gold ${a[1]}, lumber ${a[2]}, food ${a[3]}, blight ${a[4]}, visible ${a[5]}`);
    else if (r.k === "T") say(r, `tech ${id4(a[0])} = ${a[1]}`);
    else if (r.k === "G") say(r, `on the ground: ${id4(a[0])}x${a[1]} at ${a[2]},${a[3]}`);
    else if (r.k === "x") say(r, `!! ${a[0]}`);
  }
  return L;
}

/** What a test comes to, one line a fact, with no clock finer than a second or two. */
export function facts(test, recs) {
  const F = new Map(), names = { ...test.units };
  const put = (k, v) => F.set(k, v);
  const push = (k, v) => F.set(k, [...(F.get(k) ?? []), v]);
  const hurt = new Map(), mask = new Map(), buffs = new Map(), since = new Map(), stat = new Map(), life = new Map();
  const who = (k) => (k === "-" || k === "?" ? k : `${k}:${names[k] ?? "?"}`);
  const dead = new Set();
  for (const r of recs) {
    const a = r.a;
    // a body is nobody: what it is and wears is not compared until it stands up again
    if (r.k === "f") { if (Number(a[1]) & 1) { if (dead.delete(a[0])) push("raised", `${who(a[0])}@${Math.round(r.t)}`); } else { dead.add(a[0]); mask.set(a[0], 0); } }
    if ("fsblo".includes(r.k) && dead.has(a[0])) continue;
    if (r.k === "n") { names[a[0]] = id4(a[1]); push("arrivals", `${id4(a[1])} for ${seat(a[3])}`); push("where", `${id4(a[1])} ${a[4]},${a[5]} f${a[6]}`); }
    else if (r.k === "u") push("item presses", `${a[0]}@${Math.round(r.t)}:${a[3] === "1" ? "yes" : "no"}`);
    else if (r.k === "q") push("orders", `${who(a[0])} ${a[1]}@${Math.round(r.t)}:${a[2] === "1" ? "yes" : "no"}`);
    else if (r.k === "E") push("casts", `${who(a[0])} ${id4(a[1])}`);
    else if (r.k === "h") { const k = `${who(a[0])} hurts ${who(a[1])}`; if (!hurt.has(k)) hurt.set(k, []); hurt.get(k).push(Number(a[2])); }
    else if (r.k === "d") push("deaths", who(a[0]));
    else if (r.k === "e") push("bag events", `${a[0]} ${id4(a[2])}`);
    else if (r.k === "f") { const was = mask.get(a[0]) ?? 0, now = Number(a[1]); FLAGS.forEach((f, i) => { if (i && (now & (1 << i)) && !(was & (1 << i))) { since.set(`${a[0]}|${i}`, r.t); } else if (i && !(now & (1 << i)) && (was & (1 << i))) push(`${who(a[0])} ${f}`, `${since.get(`${a[0]}|${i}`)?.toFixed(1)}-${r.t.toFixed(1)}`); }); mask.set(a[0], now); }
    else if (r.k === "b") { const now = new Set(a.slice(1).map(id4)), was = buffs.get(a[0]) ?? new Set(); for (const b of now) if (!was.has(b)) since.set(`${a[0]}|${b}`, r.t); for (const b of was) if (!now.has(b)) push(`${who(a[0])} buff ${b}`, `${since.get(`${a[0]}|${b}`).toFixed(1)}-${r.t.toFixed(1)}`); buffs.set(a[0], now); }
    else if (r.k === "s") { const now = a.slice(1), was = stat.get(a[0]); now[0] = id4(now[0]); now[1] = seat(now[1]); if (!was) put(`${who(a[0])} stats`, now.join(" ")); else now.forEach((v, i) => { if (v !== was[i]) push(`${who(a[0])} ${STATS[i]}`, `${was[i]}->${v}@${Math.round(r.t)}`); }); stat.set(a[0], now); }
    else if (r.k === "i") put(`${who(a[0])} last bag`, a.slice(1).map((x) => { const [s, i, c] = x.split(":"); return `${s}:${id4(i)}x${c}`; }).join(" "));
    else if (r.k === "l") { if (!life.has(a[0])) life.set(a[0], []); life.get(a[0]).push([r.t, Number(a[1]), Number(a[2])]); }
    else if (r.k === "w") put(`${id4(a[1])} answers to`, answered(a[2]));
    else if (r.k === "y") put(`${id4(a[1])} may aim at`, aimed(test, a[2]));
    else if (r.k === "c") push("cooldown", `${id4(a[1])} ${Number(a[2]).toFixed(1)}`);
    else if (r.k === "t") push("tell", a.join(" "));
    else if (r.k === "G") push("ground", `${id4(a[0])}x${a[1]}`);
  }
  for (const [k, l] of hurt) put(k, `${l.length}x ${Math.min(...l).toFixed(0)}..${Math.max(...l).toFixed(0)} = ${l.reduce((x, y) => x + y, 0).toFixed(0)}`);
  for (const [k, m] of mask) FLAGS.forEach((f, i) => { if (i && (m & (1 << i))) push(`${who(k)} ${f}`, `${since.get(`${k}|${i}`)?.toFixed(1)}-end`); });
  for (const [k, set] of buffs) for (const b of set) push(`${who(k)} buff ${b}`, `${since.get(`${k}|${b}`).toFixed(1)}-end`);
  for (const [k, l] of life) { const z = l.at(-1); put(`${who(k)} end life`, z[1].toFixed(0)); if (z[2]) put(`${who(k)} end mana`, z[2].toFixed(0)); }
  return new Map([...F].map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : v]));
}

const NUM = /-?\d+(?:\.\d+)?/g;
const close = (n, m) => Math.abs(n - m) <= Math.max(1.1, 0.03 * Math.abs(n));
/** `1.0-16.1, 20.0-end` as spans; the ones too short to matter (a look taken in the first tenth) left out. */
const QUIET = new Set(["stunned", "seen", "seen-by-ally", "INVISIBLE"]);
const spans = (s) => (s ?? "").split(", ").filter(Boolean).map((x) => x.split("-")).map(([a, z]) => [Number(a), z === "end" ? 1e6 : Number(z)]).filter(([a, z]) => z - a > 0.35);
/** Two facts that differ only by a rounding, or by a second of a clock. */
function same(k, x, y, group) {
  if (x === y) return true;
  // the client never answers yes to UNIT_TYPE_STUNNED, and who sees whom matters where sight is the question
  if (QUIET.has(k.split(" ").at(-1)) && (group !== "F" || k.endsWith("stunned"))) return true;
  if (/ buff | [a-zA-Z-]+$/.test(k) && [x, y].every((v) => v === undefined || /^[\d.]+-([\d.]+|end)(, [\d.]+-([\d.]+|end))*$/.test(v))) {
    const p = spans(x), q = spans(y);
    return p.length === q.length && p.every(([a, z], i) => Math.abs(a - q[i][0]) <= 1.1 && (z === q[i][1] || Math.abs(z - q[i][1]) <= Math.max(1.3, 0.03 * (z - a))));
  }
  if (x === undefined || y === undefined) return false;
  if (k.includes(" hurts ")) { // blows are rolled: the count and the size, roughly
    const [n, lo, hi, sum] = x.match(NUM).map(Number), [m, lo2, hi2, sum2] = y.match(NUM).map(Number);
    return Math.abs(n - m) <= Math.max(1, 0.1 * n) && (Math.abs(sum / n - sum2 / m) <= 0.12 * (sum / n) + 1) && lo2 >= lo * 0.8 - 1 && hi2 <= hi * 1.2 + 1;
  }
  if (k === "where") {
    const p = x.split(", "), q = y.split(", ");
    return p.length === q.length && p.every((v, i) => { const a = v.match(/ (-?\d+),(-?\d+) f(-?\d+)/), b = q[i].match(/ (-?\d+),(-?\d+) f(-?\d+)/); return Math.hypot(a[1] - b[1], a[2] - b[2]) < 50 && Math.abs(a[3] - b[3]) < 10; });
  }
  if (k.endsWith(" life")) return Math.abs(x - y) <= Math.max(25, 0.05 * x);
  const nx = x.match(NUM) ?? [], ny = y.match(NUM) ?? [];
  return x.replace(NUM, "#") === y.replace(NUM, "#") && nx.length === ny.length && nx.every((n, i) => close(Number(n), Number(ny[i])));
}

const wanted = plan.tests.map((t, n) => ({ t, n })).filter(({ t }) => (!groups.length || groups.includes(t.group)) && t.name.toLowerCase().includes(match));
const run = read(dir), L = [];
L.push(`${run.files} files, map ${plan.stamp}, ${run.byTest.size} of ${plan.tests.length} tests${run.ended ? "" : ", and the run did not reach its end"}`, "");
if (!vs) for (const { t, n } of wanted) L.push(`## ${t.group} ${n}: ${t.name}`, ...story(t, run.byTest.get(n) ?? []), "");
else {
  const other = read(vs);
  let parted = 0;
  for (const { t, n } of wanted) {
    const a = facts(t, run.byTest.get(n) ?? []), b = facts(t, other.byTest.get(n) ?? []);
    const d = [...new Set([...a.keys(), ...b.keys()])].filter((k) => !same(k, a.get(k), b.get(k), t.group));
    if (!d.length) continue;
    parted++;
    L.push(`## ${t.group} ${n}: ${t.name}`, ...d.map((k) => `  ${k}\n      1: ${a.get(k) ?? "(never)"}\n      2: ${b.get(k) ?? "(never)"}`), "");
  }
  L.push(`${parted} of ${wanted.length} tests part`);
}
if (out) fs.writeFileSync(out, L.join("\n")); else console.log(L.join("\n"));
