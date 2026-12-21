// The BATCH: what the headless test tool runs, and the file a map maker saves (docs/headless-tests.md).
//
// One JSON object, the same whichever door it comes in by — the tool's Save preset…, its own
// "last setup" memory, and the command line's `--headless-batch batch.json`:
//
//   {
//     "version": 1,
//     "job": {                       the match, as src/headless/bridge.ts `HeadlessJob` takes it
//       "map": "Maps\\FrozenThrone\\(4)LostTemple.w3x",
//       "edition": "tft", "speed": 4000, "fog": "unexplored", "randomHero": false,
//       "gameMinutes": 40,
//       "slots": [{ "id": 0, "controller": "computer", "ai": "plus-insane", "race": "orc", "team": 0 }, …]
//     },
//     "runs": 8,                     how many matches
//     "concurrency": 8,              how many at once (default: all of them)
//     "seeds": { "rule": "count", "base": 1337 },   count | same | list (+ "list": [..]) | random
//     "wallMinutes": 15,             a run still going after this many REAL minutes is stopped
//                                    (left out: derived from the speed and game minutes, `wallFor`)
//     "outputs": { "replay": true, "matchLog": true, "combatLog": false, "script": true, "verifyPlayback": false }
//   }
//
// Everything here is plain data and plain Node, so the runner is testable without Electron
// (tools/tests/headless-runner-test.mjs).

import { randomInt } from "node:crypto";

export const BATCH_VERSION = 1;
export const MAX_RUNS = 256;
export const MIN_SPEED = 100;
export const MAX_SPEED = 10000;
const AIS = ["easy", "normal", "insane", "plus-easy", "plus-normal", "plus-insane"];
/** A computer seat that names no AI: Computer+ (Normal), the developer's pick — the tool exists
 *  to test Computer+ at scale. On a map Computer+ does not play it is Blizzard's AI anyway. */
export const DEFAULT_AI = "plus-normal";
const RACES = ["human", "orc", "undead", "nightelf", "random"];
const FOGS = ["explored", "unexplored", "revealall"];
const RULES = ["count", "same", "list", "random"];

/** A batch with every field the tool needs filled in — what a fresh tool starts from. */
export function defaultBatch() {
  return {
    version: BATCH_VERSION,
    job: { map: "", edition: undefined, speed: 4000, fog: "unexplored", randomHero: false, gameMinutes: 40, slots: [] },
    runs: 4,
    concurrency: 4,
    seeds: { rule: "count", base: 1337, list: [] },
    wallMinutes: 15,
    outputs: { replay: true, matchLog: true, combatLog: false, script: true, verifyPlayback: false },
  };
}

const int = (v, fallback) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : fallback);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Check a batch and fill in what it leaves out. Throws an Error that says what is wrong, in words
 * a map maker can act on — the command line prints it as it is.
 */
export function normalizeBatch(raw) {
  if (!raw || typeof raw !== "object") throw new Error("The batch is not a JSON object.");
  const d = defaultBatch();
  const j = raw.job ?? {};
  if (typeof j.map !== "string" || !j.map.trim()) throw new Error("The batch names no map (job.map).");
  if (j.edition !== undefined && j.edition !== "roc" && j.edition !== "tft") throw new Error(`job.edition is "${j.edition}" — it must be "roc" or "tft".`);
  if (j.fog !== undefined && !FOGS.includes(j.fog)) throw new Error(`job.fog is "${j.fog}" — it must be one of ${FOGS.join(", ")}.`);
  const slots = Array.isArray(j.slots) ? j.slots : [];
  const seen = new Set();
  const outSlots = slots.map((s, i) => {
    const id = int(s?.id, NaN);
    if (!Number.isInteger(id) || id < 0 || id > 27) throw new Error(`job.slots[${i}] has no player number (id 0–27).`);
    if (seen.has(id)) throw new Error(`job.slots names player ${id} twice.`);
    seen.add(id);
    const controller = s.controller ?? "computer";
    if (!["computer", "idle", "closed"].includes(controller)) throw new Error(`job.slots[${i}].controller is "${controller}" — computer, idle or closed.`);
    if (s.ai !== undefined && !AIS.includes(s.ai)) throw new Error(`job.slots[${i}].ai is "${s.ai}" — one of ${AIS.join(", ")}.`);
    if (s.race !== undefined && !RACES.includes(s.race)) throw new Error(`job.slots[${i}].race is "${s.race}" — one of ${RACES.join(", ")}.`);
    return {
      id,
      controller,
      ...(controller === "computer" ? { ai: s.ai ?? DEFAULT_AI } : {}),
      ...(s.race !== undefined ? { race: s.race } : {}),
      ...(s.team !== undefined && Number.isFinite(Number(s.team)) ? { team: int(s.team, 0) } : {}),
    };
  });
  const seeds = raw.seeds ?? {};
  const rule = seeds.rule ?? d.seeds.rule;
  if (!RULES.includes(rule)) throw new Error(`seeds.rule is "${rule}" — one of ${RULES.join(", ")}.`);
  const list = Array.isArray(seeds.list) ? seeds.list.map((n) => int(n, NaN)).filter(Number.isFinite) : [];
  if (rule === "list" && !list.length) throw new Error('seeds.rule is "list" but seeds.list holds no numbers.');
  const runs = clamp(int(raw.runs, rule === "list" ? list.length : d.runs), 1, MAX_RUNS);
  const outputs = { ...d.outputs, ...(raw.outputs ?? {}) };
  for (const k of Object.keys(outputs)) outputs[k] = outputs[k] === true;
  return {
    version: BATCH_VERSION,
    job: {
      map: j.map.trim(),
      ...(j.edition ? { edition: j.edition } : {}),
      speed: clamp(int(j.speed, d.job.speed), MIN_SPEED, MAX_SPEED),
      fog: j.fog ?? d.job.fog,
      randomHero: j.randomHero === true,
      gameMinutes: clamp(Number(j.gameMinutes) || d.job.gameMinutes, 0.1, 24 * 60),
      slots: outSlots,
    },
    runs,
    concurrency: clamp(int(raw.concurrency, runs), 1, runs),
    seeds: { rule, base: int(seeds.base, d.seeds.base), ...(rule === "list" ? { list } : {}) },
    wallMinutes: clamp(Number(raw.wallMinutes) || wallFor(j), 0.1, 24 * 60),
    outputs,
  };
}

/** The wall-clock limit a batch that states none gets: twice the time its game minutes take at
 *  its speed ceiling, plus ten minutes of loading and slack, and never under the default — so a
 *  40-minute match at 100% is not stopped at fifteen. The speed is a CEILING; a heavy map runs
 *  under it, which is what the doubling is for. */
export function wallFor(job) {
  const speed = clamp(int(job?.speed, 4000), MIN_SPEED, MAX_SPEED);
  const minutes = Number(job?.gameMinutes) || defaultBatch().job.gameMinutes;
  return Math.max(defaultBatch().wallMinutes, Math.ceil(((minutes * 100) / speed) * 2 + 10));
}

/** The seeds of a batch's runs, in run order. `random` draws them here, so the results file
 *  says which they were — a random seed nobody wrote down is a match nobody can play again. */
export function seedsFor(batch, rand = (n) => randomInt(n)) {
  const { rule, base, list } = batch.seeds;
  return Array.from({ length: batch.runs }, (_, i) => {
    if (rule === "same") return base;
    if (rule === "list") return list[i % list.length];
    if (rule === "random") return rand(2 ** 31 - 1);
    return base + i;
  });
}

/** The batch as the runs it is: one job per run, each with its seed and its index. */
export function expandBatch(batch, rand) {
  return seedsFor(batch, rand).map((seed, i) => ({
    index: i + 1,
    seed,
    job: { ...batch.job, seed, verifyPlayback: batch.outputs.verifyPlayback, combatLog: batch.outputs.combatLog },
  }));
}
