// The RUNNER (docs/headless-tests.md): a batch in, its runs played a ROUND at a time — `matches`
// at once, and the next round only when every run of this one has ended — and its
// output folder written AS RUNS FINISH — never all at the end, so a batch that is stopped, or a
// machine that dies, leaves every finished run on disk.
//
// It does not know what an instance IS. `startInstance` is handed in — a hidden window of the game
// in the desktop app (shell/instances.mjs), a fake in the test (tools/tests/headless-runner-test.mjs)
// — as electron/replayBundles.mjs takes its downloader. So is the writer. An instance reports
// through five calls and the runner owns everything else: the watchdog, the wall-clock limit, the
// files, the summary.
//
//   startInstance({ index, seed, job }, {
//     progress({ gameSeconds, rate, phase })    about once a second
//     log: { begin(), append(text), end() }     the match log, line by line
//     finish(result, replayBytes)               the match is over (src/headless/bridge.ts)
//     fail(message)                             it could not be played at all
//     gone(reason)                              the instance died under it (a renderer crash)
//   }) → { stop() }

import { existsSync, mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expandBatch } from "./batch.mjs";
import {
  batchFolderName, determinism, determinismText, resultRow, resultsCsv, runFile, runStem, scriptReport, winningTeams, winnerText, clock,
} from "./output.mjs";

/** A run that has said nothing for this long is HUNG — a page that stopped answering, or a
 *  loading step that never returns. Ours. The progress report is once a second, and loading a
 *  large map says nothing between its steps for well under this. */
export const HANG_MS = 120_000;
/** A match log line that is one BLOW (src/game/matchLog.ts `HIT`), filed in `.combat.log`. */
const HIT_LINE = /^\[[\d:.]+\] HIT /;
/** How often the watchdog looks. */
const WATCH_MS = 2000;

/** The ordinary file writer: the batch folder, and the files in it. */
export const fsWriter = {
  /** Make `root/name`, or `root/name-2`… when that is taken. Answers the folder made. */
  makeFolder(root, name) {
    mkdirSync(root, { recursive: true });
    let dir = join(root, name);
    for (let n = 2; existsSync(dir); n++) dir = join(root, `${name}-${n}`);
    mkdirSync(dir, { recursive: true });
    return dir;
  },
  // A run's files live in a folder of their own (output.mjs `runFile`), made with its first file.
  write(path, data) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  },
  append(path, text) {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, text);
  },
};

/** The states a run passes through; the last five are where it ends. */
export const FINAL = new Set(["finished", "failed", "crashed", "hung", "timeout", "stopped"]);

/** A run ended WELL: the match played out (decided, its time limit, or the map ended it). The
 *  command line's exit code is this, for all. */
export function runOk(run) {
  return run.state === "finished";
}

/**
 * Run a batch. Answers `{ folder, done, stop(index?) }`: `done` resolves with the summary once
 * every run has ended; `stop()` stops them all (the queued ones never start), `stop(i)` one.
 */
export function runBatch({ batch, outRoot, startInstance, writer = fsWriter, now = () => Date.now(), onEvent = () => {}, hangMs = HANG_MS, rand, version = null }) {
  const folder = writer.makeFolder(outRoot, batchFolderName(batch.job.map, new Date(now())));
  writer.write(join(folder, "batch.json"), `${JSON.stringify(batch, null, 2)}\n`);
  const runs = expandBatch(batch, rand).map((r) => ({
    ...r, state: "queued", phase: null, gameSeconds: 0, rate: 0, reason: null, result: null, files: {},
    startedAt: 0, lastHeard: 0, handle: null, logPath: null,
  }));
  const startedAt = now();
  let stopping = false;
  let resolveDone;
  const done = new Promise((r) => (resolveDone = r));

  const view = (run) => ({
    index: run.index, round: run.round, seed: run.seed, state: run.state, phase: run.phase, gameSeconds: run.gameSeconds, rate: run.rate,
    reason: run.reason, end: run.result?.end ?? null, winner: run.result ? winnerText(run.result.scores) : null,
    files: run.files,
  });
  const summary = () => {
    const ended = runs.filter((r) => FINAL.has(r.state));
    const wins = {};
    for (const r of ended) for (const t of r.result ? winningTeams(r.result.scores) : []) wins[t] = (wins[t] ?? 0) + 1;
    const problems = {};
    for (const r of ended) if (r.state !== "finished") problems[r.state] = (problems[r.state] ?? 0) + 1;
    const groups = determinism(runs);
    return {
      folder, version, map: batch.job.map, total: runs.length, ended: ended.length,
      rounds: batch.repeat + 1, round: currentRound(),
      running: runs.filter((r) => !FINAL.has(r.state) && r.state !== "queued").length,
      wins, problems, determinism: groups, determinismText: determinismText(groups),
      ok: ended.length === runs.length && runs.every(runOk), wallSeconds: (now() - startedAt) / 1000,
    };
  };
  const writeResults = () => {
    const s = summary();
    const rows = runs.filter((r) => FINAL.has(r.state)).map(resultRow);
    writer.write(join(folder, "results.json"), `${JSON.stringify({ ...s, batch, runs: rows }, null, 2)}\n`);
    writer.write(join(folder, "results.csv"), resultsCsv(rows));
  };
  const emit = (run) => {
    onEvent({ type: "run", run: view(run) });
    onEvent({ type: "batch", summary: summary() });
  };

  const end = (run, state, reason = null) => {
    if (FINAL.has(run.state)) return;
    run.state = state;
    run.reason = reason;
    try {
      run.handle?.stop();
    } catch {
      /* already gone */
    }
    run.handle = null;
    if (run.result && batch.outputs.script) {
      const name = runFile(run.index, run.seed, ".script.txt");
      writer.write(join(folder, name), scriptReport(run, batch.job.map));
      run.files.script = name;
    }
    writeResults();
    emit(run);
    pump();
  };

  const start = (run) => {
    run.state = "loading";
    run.phase = "loading";
    run.startedAt = run.lastHeard = now();
    const stem = runStem(run.index, run.seed);
    emit(run);
    const events = {
      progress(p) {
        if (FINAL.has(run.state)) return;
        run.lastHeard = now();
        run.gameSeconds = Number(p?.gameSeconds) || 0;
        run.rate = Number(p?.rate) || 0;
        run.phase = p?.phase ?? run.phase;
        run.state = run.phase === "loading" ? "loading" : "running";
        emit(run);
      },
      log: {
        begin() {
          run.lastHeard = now();
          if (!batch.outputs.matchLog && !batch.outputs.combatLog) return null;
          if (batch.outputs.matchLog) {
            run.files.log = runFile(run.index, run.seed, ".log");
            run.logPath = join(folder, run.files.log);
            writer.write(run.logPath, "");
          }
          // Made with the match, not with its first blow: a match where nothing was hit still
          // has its (empty) combat log beside the others.
          if (batch.outputs.combatLog) {
            run.files.combat = runFile(run.index, run.seed, ".combat.log");
            writer.write(join(folder, run.files.combat), "");
          }
          return stem;
        },
        // The match log's `HIT` lines (one per blow, src/game/matchLog.ts) go to a file of their
        // own, so the log a person reads stays the ordinary one.
        append(text) {
          run.lastHeard = now();
          let main = "";
          let hits = "";
          for (const line of String(text).split("\n")) {
            if (!line) continue;
            if (HIT_LINE.test(line)) hits += `${line}\n`;
            else main += `${line}\n`;
          }
          if (main && run.logPath) writer.append(run.logPath, main);
          if (hits && run.files.combat) writer.append(join(folder, run.files.combat), hits);
        },
        end() {
          run.lastHeard = now();
        },
      },
      finish(result, replay) {
        if (FINAL.has(run.state)) return;
        run.result = result;
        run.gameSeconds = result?.gameSeconds ?? run.gameSeconds;
        if (replay && batch.outputs.replay) {
          const name = runFile(run.index, run.seed, ".o3r");
          writer.write(join(folder, name), replay);
          run.files.replay = name;
        }
        end(run, "finished");
      },
      fail(message) {
        end(run, "failed", String(message ?? "the match could not be played"));
      },
      gone(reason) {
        end(run, "crashed", String(reason ?? "the instance stopped"));
      },
    };
    try {
      run.handle = startInstance({ index: run.index, seed: run.seed, job: run.job }, events);
    } catch (err) {
      end(run, "failed", String(err?.message ?? err));
    }
  };

  /** The round being played: the earliest that still has a run not ended (the last when all have). */
  function currentRound() {
    return runs.find((r) => !FINAL.has(r.state))?.round ?? batch.repeat + 1;
  }

  // A ROUND at a time: every queued run of the current round starts together, and the next round
  // waits for the last of these to end — however it ends — so a round is `matches` at once and
  // never a rolling pool (the developer's "run the next N when the previous N are done").
  const pump = () => {
    if (stopping) {
      for (const r of runs) if (r.state === "queued") end(r, "stopped", "stopped before it began");
    }
    const round = currentRound();
    for (const r of runs) {
      if (stopping) break;
      if (r.round === round && r.state === "queued") start(r);
    }
    if (runs.every((r) => FINAL.has(r.state))) {
      clearInterval(watch);
      resolveDone(summary());
    }
  };

  // The watchdog: a run that has gone quiet is hung, and one past the wall limit is over.
  const watch = setInterval(() => {
    const t = now();
    for (const r of runs) {
      if (FINAL.has(r.state) || r.state === "queued") continue;
      if (t - r.lastHeard > hangMs) end(r, "hung", `the instance stopped answering at ${clock(r.gameSeconds)}`);
      else if (t - r.startedAt > batch.wallMinutes * 60_000) {
        end(r, "timeout", `still running after ${batch.wallMinutes} real minutes (game clock ${clock(r.gameSeconds)})`);
      }
    }
  }, WATCH_MS);
  watch.unref?.();

  queueMicrotask(pump);
  return {
    folder,
    done,
    summary,
    runs: () => runs.map(view),
    stop(index) {
      if (index === undefined || index === null) {
        stopping = true;
        for (const r of runs) if (!FINAL.has(r.state)) end(r, "stopped", r.state === "queued" ? "stopped before it began" : "stopped by you");
        pump();
        return;
      }
      const r = runs.find((x) => x.index === index);
      if (r) end(r, "stopped", r.state === "queued" ? "stopped before it began" : "stopped by you");
    },
  };
}
