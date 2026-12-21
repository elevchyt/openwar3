// The BATCH: what the headless test tool runs, and the file a map maker saves (docs/headless-tests.md).
//
// One JSON object, the same whichever door it comes in by — the tool's Save preset…, its own
// "last setup" memory, and the command line's `--headless-batch batch.json`:
//
//   {
//     "version": 1,
//     "job": {                       the match, as src/headless/bridge.ts `HeadlessJob` takes it
//       "map": "Maps\\FrozenThrone\\(4)LostTemple.w3x",
//       "edition": "tft", "speed": 4000, "gameMinutes": 40,
//       "slots": [{ "id": 0, "controller": "computer", "ai": "plus-insane", "race": "orc", "team": 0 }, …]
//     },
//     "matches": 4,                  how many matches play AT ONCE — one round
//     "repeat": 2,                   how many more rounds after the first, each starting when the
//                                    one before it has finished (so 4 × 3 = 12 matches here)
//     "seeds": [                     ONE PER ROUND, the first and every repeat, and each is either
//       "random",                    a fresh random seed for every match of the round, or
//       [1337, null, 4242, 7],       one entry per match — exactly `matches` of them — where null
//       "random"                     is a fresh random seed for that match alone. A round the list
//     ],                             leaves out is "random"; the same seed twice is a determinism check.
//     "wallMinutes": 15,             a run still going after this many REAL minutes is stopped
//                                    (left out: derived from the speed and game minutes, `wallFor`)
//     "outputs": { "replay": true, "matchLog": true, "combatLog": false, "script": true }
//   }
//
// Everything here is plain data and plain Node, so the runner is testable without Electron
// (tools/tests/headless-runner-test.mjs).

import { randomInt } from "node:crypto";

export const BATCH_VERSION = 1;
export const MAX_RUNS = 256;
/** The most matches one round may hold. The tool suggests what THIS machine holds (about
 *  1.4 GB a match, docs/headless-tests.md "How many at once"); this is only the ceiling. */
export const MAX_AT_ONCE = 32;
export const MIN_SPEED = 100;
export const MAX_SPEED = 10000;
const AIS = ["easy", "normal", "insane", "plus-easy", "plus-normal", "plus-insane"];
/** A computer seat that names no AI: Computer+ (Normal), the developer's pick — the tool exists
 *  to test Computer+ at scale. On a map Computer+ does not play it is Blizzard's AI anyway. */
export const DEFAULT_AI = "plus-normal";
const RACES = ["human", "orc", "undead", "nightelf", "random"];


/** A batch with every field the tool needs filled in — what a fresh tool starts from. */
export function defaultBatch() {
  return {
    version: BATCH_VERSION,
    job: { map: "", edition: undefined, speed: 4000, gameMinutes: 40, slots: [] },
    matches: 4,
    repeat: 0,
    seeds: ["random"],
    wallMinutes: 15,
    outputs: { replay: true, matchLog: true, combatLog: false, script: true },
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
  // A round's size and how many more rounds — or, from a setup kept before there were rounds,
  // its "concurrency" as the round and its "runs" divided into them.
  const legacy = raw.matches === undefined && (raw.runs !== undefined || raw.concurrency !== undefined);
  const matches = clamp(int(legacy ? raw.concurrency ?? raw.runs : raw.matches, d.matches), 1, MAX_AT_ONCE);
  const repeatRaw = legacy ? Math.ceil(int(raw.runs, matches) / matches) - 1 : int(raw.repeat, d.repeat);
  const repeat = clamp(repeatRaw, 0, Math.floor(MAX_RUNS / matches) - 1);
  const seeds = roundSeeds(raw.seeds, matches, repeat + 1);
  const outputs = {};
  for (const k of Object.keys(d.outputs)) outputs[k] = (raw.outputs ?? {})[k] === undefined ? d.outputs[k] : raw.outputs[k] === true;
  return {
    version: BATCH_VERSION,
    job: {
      map: j.map.trim(),
      ...(j.edition ? { edition: j.edition } : {}),
      speed: clamp(int(j.speed, d.job.speed), MIN_SPEED, MAX_SPEED),
      gameMinutes: clamp(Number(j.gameMinutes) || d.job.gameMinutes, 0.1, 24 * 60),
      slots: outSlots,
    },
    matches,
    repeat,
    seeds,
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

/**
 * The rounds' seeds, checked: one entry per round, "random" or exactly `matches` entries, each a
 * whole number or null (random). A round of nothing but nulls is "random".
 * A setup kept before seeds were per round (`{ rule, base, list }`) reads as random rounds,
 * except "same", which meant one seed for every match and still does.
 */
function roundSeeds(raw, matches, rounds) {
  let list = raw;
  if (raw && !Array.isArray(raw) && typeof raw === "object") {
    const base = int(raw.base, 1337);
    list = raw.rule === "same" ? Array.from({ length: rounds }, () => Array(matches).fill(base)) : [];
  }
  if (list !== undefined && !Array.isArray(list)) throw new Error('seeds must be a list, one entry per round: "random" or the round\'s seeds.');
  return Array.from({ length: rounds }, (_, r) => {
    const e = list?.[r];
    if (e === undefined || e === null || e === "random") return "random";
    const where = r === 0 ? "the first round" : `repeat ${r}`;
    if (!Array.isArray(e)) throw new Error(`seeds[${r}] (${where}) is ${JSON.stringify(e)} — "random" or a list of seeds.`);
    const blank = (n) => n === null || n === "" || n === "random";
    const nums = e.map((n) => (blank(n) ? null : Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : NaN));
    if (nums.some((n) => Number.isNaN(n))) throw new Error(`seeds[${r}] (${where}) holds something that is not a whole number.`);
    if (nums.length !== matches) throw new Error(`seeds[${r}] (${where}) gives ${nums.length} seed(s) for ${matches} match(es) — one per match (null for a random one).`);
    return nums.every((n) => n === null) ? "random" : nums;
  });
}

/** How many matches a batch plays in all: a round of `matches`, `repeat` more times. */
export function totalRuns(batch) {
  return batch.matches * (batch.repeat + 1);
}

/** The seeds of a batch's runs, in run order. `random` draws them here, so the results file
 *  says which they were — a random seed nobody wrote down is a match nobody can play again. */
export function seedsFor(batch, rand = (n) => randomInt(n)) {
  return Array.from({ length: totalRuns(batch) }, (_, i) => {
    const round = batch.seeds[Math.floor(i / batch.matches)] ?? "random";
    const seed = round === "random" ? null : round[i % batch.matches];
    return seed === null ? rand(2 ** 31 - 1) : seed;
  });
}

/** The batch as the runs it is: one job per run, each with its seed, its index and its ROUND
 *  (1-based) — a round starts when the one before it has finished (runner.mjs `pump`). */
export function expandBatch(batch, rand) {
  return seedsFor(batch, rand).map((seed, i) => ({
    index: i + 1,
    round: Math.floor(i / batch.matches) + 1,
    seed,
    job: { ...batch.job, seed, combatLog: batch.outputs.combatLog },
  }));
}
