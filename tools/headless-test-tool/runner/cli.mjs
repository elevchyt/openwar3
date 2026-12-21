// The COMMAND LINE (docs/headless-tests.md): the whole tool with no window at all, for a terminal
// or a CI job —
//
//   openwar3 --headless-batch batch.json --out ./results [--runs 8] [--concurrency 4]
//
// `batch.json` is the same file the tool's Save preset… writes. Progress goes to stdout, one line
// per change of state and a status line every ten seconds; the exit code is 0 when every run
// played out (decided, its time limit, or the map ended it — and, if asked, its playback matched),
// 1 when any did not, and 2 when the batch itself could not be read.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { normalizeBatch } from "./batch.mjs";
import { clock } from "./output.mjs";
import { runBatch } from "./runner.mjs";

/** Pull `--name value` out of argv. */
function flag(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
}

/** Is this launch the command line's? */
export function wantsCli(argv) {
  return argv.includes("--headless-batch");
}

export const USAGE = "usage: openwar3 --headless-batch <batch.json> --out <folder> [--runs N] [--concurrency N]";

/**
 * Run the batch the arguments name. `startInstance` is the desktop shell's (shell/instances.mjs);
 * answers the process exit code.
 */
export async function runCli(argv, { startInstance, log = (s) => console.log(s), defaultOut, version = null, cwd = process.cwd() }) {
  const file = flag(argv, "--headless-batch");
  const out = flag(argv, "--out") ?? defaultOut;
  if (!file || !out) {
    log(USAGE);
    return 2;
  }
  let batch;
  try {
    const raw = JSON.parse(readFileSync(resolve(cwd, file), "utf8"));
    const runs = flag(argv, "--runs");
    const concurrency = flag(argv, "--concurrency");
    if (runs !== undefined) raw.runs = Number(runs);
    if (concurrency !== undefined) raw.concurrency = Number(concurrency);
    else if (runs !== undefined && raw.concurrency === undefined) raw.concurrency = Number(runs);
    batch = normalizeBatch(raw);
  } catch (err) {
    log(`openwar3: ${file}: ${err?.message ?? err}`);
    return 2;
  }
  let lastStatus = 0;
  const seen = new Map();
  const ctl = runBatch({
    batch,
    outRoot: resolve(cwd, out),
    startInstance,
    version,
    onEvent: (e) => {
      if (e.type === "run") {
        const r = e.run;
        if (seen.get(r.index) === r.state) return;
        seen.set(r.index, r.state);
        const tail = r.state === "finished" ? ` — ${r.end}, ${r.winner}, ${clock(r.gameSeconds)}${r.playback ? (r.playback.partedAt === null ? `, playback ${r.playback.passed}/${r.playback.checks} ok` : `, PLAYBACK PARTED at ${clock(r.playback.partedAt)}`) : ""}`
          : r.reason ? ` — ${r.reason}` : "";
        log(`run ${r.index} (seed ${r.seed}): ${r.state}${tail}`);
      } else if (e.type === "batch" && Date.now() - lastStatus > 10_000) {
        lastStatus = Date.now();
        const s = e.summary;
        log(`  ${s.ended}/${s.total} done, ${s.running} running`);
      }
    },
  });
  log(`batch: ${batch.runs} run(s) of ${batch.job.map}, ${batch.concurrency} at once → ${ctl.folder}`);
  const s = await ctl.done;
  const wins = Object.entries(s.wins).map(([t, n]) => `team ${t}: ${n}`).join(", ") || "none";
  const problems = Object.entries(s.problems).map(([k, n]) => `${n} ${k}`).join(", ") || "none";
  log(`done in ${clock(s.wallSeconds)}: wins ${wins}; problems ${problems}${s.determinismText ? `; determinism: ${s.determinismText}` : ""}`);
  log(`results: ${s.folder}`);
  return s.ok ? 0 : 1;
}
