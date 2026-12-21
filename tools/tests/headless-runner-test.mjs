// The headless test tool's RUNNER (tools/headless-test-tool/runner/, docs/headless-tests.md),
// with fake instances: no Electron, no game data. What it pins is everything the runner owns —
// the batch file's checking, the seed rules, the scheduling, the watchdog and the wall limit, the
// files a batch writes as runs finish, the determinism check, and the command line's exit code.

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultBatch, expandBatch, normalizeBatch, seedsFor } from "../headless-test-tool/runner/batch.mjs";
import { batchFolderName, clock, determinism, mapLeaf, resultsCsv, winnerText } from "../headless-test-tool/runner/output.mjs";
import { runBatch } from "../headless-test-tool/runner/runner.mjs";
import { runCli } from "../headless-test-tool/runner/cli.mjs";

let failed = 0;
const ok = (what, cond, detail = "") => {
  console.log(`  ${cond ? "ok  " : "FAIL"}  ${what}${detail ? `   ${detail}` : ""}`);
  if (!cond) failed++;
};
const throws = (fn, re) => {
  try {
    fn();
    return false;
  } catch (err) {
    return re.test(String(err.message));
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MAP = "Maps\\FrozenThrone\\(4)LostTemple.w3x";
const batchOf = (over = {}) => normalizeBatch({
  job: { map: MAP, speed: 4000, gameMinutes: 40, slots: [{ id: 0, controller: "computer", ai: "plus-insane", race: "orc", team: 0 }, { id: 1, controller: "computer", ai: "normal", team: 1 }] },
  runs: 4,
  ...over,
});
const scores = (winTeam) => ({
  elapsed: 600,
  viewer: null,
  rows: [
    { player: 0, name: "Red", race: "orc", team: 0, won: winTeam === 0, heroes: [] },
    { player: 1, name: "Blue", race: "human", team: 1, won: winTeam === 1, heroes: [] },
  ],
});
const checksOf = (seed, partAt = null) => Array.from({ length: 6 }, (_, i) => ({ t: (i + 1) * 600, h: partAt !== null && i >= partAt ? `x${i}` : `h${seed}-${i}` }));

console.log("the batch file is checked, and what it leaves out is filled in");
{
  const b = batchOf();
  ok("a minimal batch normalises", b.runs === 4 && b.concurrency === 4 && b.seeds.rule === "count" && b.outputs.replay === true);
  ok("speed is clamped to 100…10000", normalizeBatch({ job: { map: MAP, speed: 99999 } }).job.speed === 10000 && normalizeBatch({ job: { map: MAP, speed: 5 } }).job.speed === 100);
  ok("concurrency never exceeds the runs", normalizeBatch({ job: { map: MAP }, runs: 3, concurrency: 12 }).concurrency === 3);
  ok("no map is refused, in words", throws(() => normalizeBatch({ job: {} }), /names no map/));
  ok("an unknown AI is refused", throws(() => normalizeBatch({ job: { map: MAP, slots: [{ id: 0, ai: "hard" }] } }), /ai is "hard"/));
  ok("a seat named twice is refused", throws(() => normalizeBatch({ job: { map: MAP, slots: [{ id: 2 }, { id: 2 }] } }), /twice/));
  ok("a list rule with no list is refused", throws(() => normalizeBatch({ job: { map: MAP }, seeds: { rule: "list" } }), /holds no numbers/));
  ok("a computer seat that names no AI is Computer+ (Normal)", normalizeBatch({ job: { map: MAP, slots: [{ id: 0 }] } }).job.slots[0].ai === "plus-normal");
  ok("an idle seat carries no AI", normalizeBatch({ job: { map: MAP, slots: [{ id: 3, controller: "idle", ai: "insane" }] } }).job.slots[0].ai === undefined);
  ok("the default batch is itself valid once it names a map", normalizeBatch({ ...defaultBatch(), job: { ...defaultBatch().job, map: MAP } }).runs === 4);
}

console.log("seed rules");
{
  ok("count up", seedsFor(batchOf()).join() === "1337,1338,1339,1340");
  ok("same seed for all", seedsFor(batchOf({ seeds: { rule: "same", base: 7 } })).join() === "7,7,7,7");
  ok("a list, cycled", seedsFor(batchOf({ runs: 5, seeds: { rule: "list", list: [3, 9] } })).join() === "3,9,3,9,3");
  let n = 0;
  ok("random draws one per run", seedsFor(batchOf({ seeds: { rule: "random" } }), () => ++n * 11).join() === "11,22,33,44");
  const jobs = expandBatch(batchOf());
  ok("each run's job carries its seed and index", jobs[2].index === 3 && jobs[2].job.seed === 1339 && jobs[2].job.map === MAP);
}

console.log("output names and words");
{
  ok("map leaf drops the folder, the player count and the extension", mapLeaf(MAP) === "LostTemple" && mapLeaf("/home/x/my maps/Temple Rush b14.w3x") === "Temple_Rush_b14");
  ok("batch folder is dated", batchFolderName(MAP, new Date(2026, 11, 21, 14, 2)) === "2026-12-21_14-02_LostTemple");
  ok("clock", clock(893) === "14:53" && clock(3725) === "1:02:05");
  ok("winner words", winnerText(scores(1)) === "P1 Blue (human) won" && winnerText(scores(-1)) === "no winner");
}

console.log("determinism: runs of one seed agree, or say where they parted");
{
  const g = determinism([
    { index: 1, seed: 5, result: { simHz: 60, checks: checksOf(5) } },
    { index: 2, seed: 5, result: { simHz: 60, checks: checksOf(5) } },
    { index: 3, seed: 5, result: { simHz: 60, checks: checksOf(5, 3) } },
    { index: 4, seed: 6, result: { simHz: 60, checks: checksOf(6) } },
  ]);
  ok("one group (seed 6 was played once)", g.length === 1 && g[0].seed === 5);
  ok("run 3 parted at the fourth check, 40 s", !g[0].identical && g[0].partedRun === 3 && g[0].partedAt === 40);
}

/** A fake instance: plays a scripted match on timers. */
function fakeInstances(script) {
  const started = [];
  const startInstance = ({ index, seed, job }, ev) => {
    const s = script(index, seed, job) ?? {};
    started.push({ index, seed, at: Date.now() });
    let stopped = false;
    const timers = [];
    const later = (ms, fn) => timers.push(setTimeout(() => !stopped && fn(), ms));
    later(5, () => ev.progress({ gameSeconds: 0, rate: 0, phase: "loading" }));
    const id = ev.log.begin();
    if (id) ev.log.append(`[0:00] match ${index}\n`);
    if (id && s.hits) ev.log.append(`[00:01.5] HIT P0 Footman#3 -> P1 Grunt#9 melee 12.0 hp 700->688\n[00:02] P0 trained 1 Footman\n`);
    if (s.crash) later(20, () => ev.gone("render process crashed"));
    else if (s.fail) later(20, () => ev.fail("The map could not be read."));
    else if (!s.hang) {
      // A live match reports every second; this one every 200 ms until it ends.
      for (let t = 15; t < (s.ms ?? 30); t += 200) later(t, () => ev.progress({ gameSeconds: 300, rate: 40, phase: "running" }));
      later(s.ms ?? 30, () => {
        ev.log.end();
        ev.finish({ end: "decided", gameSeconds: 600, wallSeconds: 1, scores: scores(seed % 2), checks: checksOf(seed), simHz: 60, script: s.script ?? [], playback: s.playback ?? null }, new Uint8Array([1, 2, 3]));
      });
    }
    return { stop: () => { stopped = true; timers.forEach(clearTimeout); } };
  };
  return { startInstance, started };
}

const root = mkdtempSync(join(tmpdir(), "ow3-headless-test-"));
try {
  console.log("a batch runs to the end and writes its folder as it goes");
  {
    const { startInstance, started } = fakeInstances((i) => ({
      crash: i === 3,
      script: i === 1 ? [{ level: "info", text: "[jass] native 'BlzFoo' not implemented — safe default", count: 4 }] : [],
    }));
    const events = [];
    const ctl = runBatch({ batch: batchOf({ concurrency: 2 }), outRoot: root, startInstance, onEvent: (e) => events.push(e) });
    const s = await ctl.done;
    const files = readdirSync(ctl.folder).sort();
    ok("every run ended", s.ended === 4);
    ok("never more than two at once", started.length === 4);
    ok("the crashed run is a problem, and the batch carried on", s.problems.crashed === 1 && !s.ok);
    ok("batch.json, results.json and results.csv are written", ["batch.json", "results.json", "results.csv"].every((f) => files.includes(f)));
    ok("a replay and a log per finished run, beside each other", files.includes("run-001_seed-1337.o3r") && files.includes("run-001_seed-1337.log"));
    ok("no replay for the crashed run", !files.includes("run-003_seed-1339.o3r"));
    ok("the match log is the instance's own lines", readFileSync(join(ctl.folder, "run-002_seed-1338.log"), "utf8") === "[0:00] match 2\n");
    const report = readFileSync(join(ctl.folder, "run-001_seed-1337.script.txt"), "utf8");
    ok("the script report counts each line", /INFO\s+×4\s+\[jass\] native 'BlzFoo'/.test(report));
    const results = JSON.parse(readFileSync(join(ctl.folder, "results.json"), "utf8"));
    ok("results.json has a row per run, in order", results.runs.map((r) => r.run).sort().join() === "1,2,3,4");
    ok("wins are counted by team (1-based)", s.wins["1"] === 2 && s.wins["2"] === 1, JSON.stringify(s.wins));
    const csv = readFileSync(join(ctl.folder, "results.csv"), "utf8").trim().split("\n");
    ok("results.csv: a header and a line per run", csv.length === 5 && csv[0].startsWith("run,seed,state"));
    ok("events report each run's state", events.some((e) => e.type === "run" && e.run.state === "running"));
  }

  console.log("the watchdog: a silent run is hung, a long one is out of time");
  {
    const { startInstance } = fakeInstances((i) => ({ hang: i === 1, ms: i === 2 ? 9000 : 30 }));
    const ctl = runBatch({ batch: batchOf({ runs: 3, wallMinutes: 0.1 /* 6 s, the floor */ }), outRoot: root, startInstance, hangMs: 1500 });
    const s = await ctl.done;
    const runs = ctl.runs();
    ok("the silent run is hung", runs[0].state === "hung", runs[0].reason);
    ok("the slow run hit the wall limit", runs[1].state === "timeout", runs[1].reason);
    ok("the third finished", runs[2].state === "finished" && s.problems.hung === 1 && s.problems.timeout === 1);
  }

  console.log("stopping: one run, then all of them — the queued ones never start");
  {
    const { startInstance, started } = fakeInstances(() => ({ ms: 2000 }));
    const ctl = runBatch({ batch: batchOf({ runs: 4, concurrency: 1 }), outRoot: root, startInstance });
    await sleep(50);
    ctl.stop(1);
    await sleep(50);
    ctl.stop();
    const s = await ctl.done;
    const runs = ctl.runs();
    ok("run 1 stopped by you", runs[0].state === "stopped" && runs[0].reason === "stopped by you");
    ok("the rest stopped, two of them before they began", runs.filter((r) => r.reason === "stopped before it began").length === 2 && started.length === 2);
    ok("a stopped batch is not ok", !s.ok && s.ended === 4);
  }

  console.log("the combat log: HIT lines in a file of their own");
  {
    const { startInstance } = fakeInstances(() => ({ hits: true }));
    const on = runBatch({ batch: batchOf({ runs: 1, outputs: { combatLog: true } }), outRoot: join(root, "combat-on"), startInstance });
    await on.done;
    const log = readFileSync(join(on.folder, "run-001_seed-1337.log"), "utf8");
    const combat = readFileSync(join(on.folder, "run-001_seed-1337.combat.log"), "utf8");
    ok("the HIT line is in .combat.log", combat === "[00:01.5] HIT P0 Footman#3 -> P1 Grunt#9 melee 12.0 hp 700->688\n", combat);
    ok("…and not in the match log, which keeps everything else", !log.includes(" HIT ") && log.includes("P0 trained 1 Footman"));
    ok("the run names the file", on.runs()[0].files.combat === "run-001_seed-1337.combat.log");
    const off = runBatch({ batch: batchOf({ runs: 1 }), outRoot: join(root, "combat-off"), startInstance });
    await off.done;
    ok("off, no combat file is written", !readdirSync(off.folder).some((f) => f.endsWith(".combat.log")));
  }

  console.log("two batches in one minute never share a folder");
  {
    const { startInstance } = fakeInstances(() => ({}));
    const now = () => new Date(2026, 0, 2, 3, 4).getTime();
    const a = runBatch({ batch: batchOf({ runs: 1 }), outRoot: root, startInstance, now });
    const b = runBatch({ batch: batchOf({ runs: 1 }), outRoot: root, startInstance, now });
    await Promise.all([a.done, b.done]);
    ok("the second is -2", a.folder !== b.folder && b.folder.endsWith("-2"));
  }

  console.log("the same seed for all is a determinism check");
  {
    const { startInstance } = fakeInstances(() => ({}));
    const ctl = runBatch({ batch: batchOf({ runs: 3, seeds: { rule: "same", base: 42 } }), outRoot: root, startInstance });
    const s = await ctl.done;
    ok("3 of 3 identical", s.determinismText === "3 of 3 identical", s.determinismText);
  }

  console.log("the command line: exit codes");
  {
    const file = join(root, "batch.json");
    writeFileSync(file, JSON.stringify({ job: { map: MAP, slots: [{ id: 0 }] }, runs: 2 }));
    const lines = [];
    const good = fakeInstances(() => ({}));
    const code = await runCli(["--headless-batch", file, "--out", join(root, "cli")], { startInstance: good.startInstance, log: (s) => lines.push(s) });
    ok("every run played out → 0", code === 0, lines.at(-2));
    ok("it says where the results are", lines.some((l) => l.startsWith("results: ")) && existsSync(join(root, "cli")));
    const bad = fakeInstances((i) => ({ crash: i === 2 }));
    ok("a crash → 1", (await runCli(["--headless-batch", file, "--out", join(root, "cli")], { startInstance: bad.startInstance, log: () => {} })) === 1);
    const parted = fakeInstances(() => ({ playback: { passed: 2, checks: 6, partedAt: 20 } }));
    ok("a playback that parted → 1", (await runCli(["--headless-batch", file, "--out", join(root, "cli")], { startInstance: parted.startInstance, log: () => {} })) === 1);
    ok("--runs overrides the file", (await runCli(["--headless-batch", file, "--out", join(root, "cli"), "--runs", "3"], { startInstance: good.startInstance, log: () => {} })) === 0);
    writeFileSync(file, "{ not json");
    ok("an unreadable batch → 2", (await runCli(["--headless-batch", file, "--out", root], { startInstance: good.startInstance, log: () => {} })) === 2);
    ok("no --out and no default → 2", (await runCli(["--headless-batch", file], { startInstance: good.startInstance, log: () => {} })) === 2);
  }
  ok("csv quotes a comma", resultsCsv([{ run: 1, seed: 1, state: "finished", end: "decided", reason: "a, b", gameSeconds: 1, wallSeconds: 1, winner: "x", winningTeams: [], scriptLines: 0, scriptErrors: 0, playback: null }]).includes('"a, b"'));
} finally {
  rmSync(root, { recursive: true, force: true });
}

if (failed) {
  console.log(`\n${failed} check(s) FAILED`);
  process.exit(1);
}
console.log("\nheadless runner: all checks passed");
