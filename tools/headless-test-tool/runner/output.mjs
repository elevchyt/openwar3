// What a batch WRITES (docs/headless-tests.md "The output folder"): one dated folder per batch
// under the folder the user picked, so two batches never overwrite each other —
//
//   2026-12-21_14-02_LostTemple/
//     batch.json                    the exact batch, so it can be run again
//     results.json / results.csv    one row per run
//     run-001_seed-1337/            one folder per match (the developer's), holding
//       run-001_seed-1337.o3r         the replay
//       run-001_seed-1337.log         the match log (docs/match-log.md), as .logs/ keeps it
//       run-001_seed-1337.combat.log  one HIT line per blow
//       run-001_seed-1337.script.txt  what the map's script tripped on, each line once with a count
//
// Pure functions only: the runner owns the writing.

/** A map's file name without its folder or extension, made safe for a folder name. */
export function mapLeaf(map) {
  const leaf = String(map).split(/[\\/]/).pop() ?? "map";
  return leaf.replace(/\.w3[mx]$/i, "").replace(/^\(\d+\)/, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "map";
}

const pad = (n, w = 2) => String(n).padStart(w, "0");

/** `2026-12-21_14-02_LostTemple` — local time, sorts by date. */
export function batchFolderName(map, date = new Date()) {
  const d = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const t = `${pad(date.getHours())}-${pad(date.getMinutes())}`;
  return `${d}_${t}_${mapLeaf(map)}`;
}

/** `run-001_seed-1337` — the stem every file of one run shares. */
export function runStem(index, seed) {
  return `run-${pad(index, 3)}_seed-${seed}`;
}

/** A run's file, relative to the batch folder: `run-001_seed-1337/run-001_seed-1337.log`. The
 *  file keeps the stem as well as the folder, so one copied out on its own still says whose it is.
 *  Always `/`: the shell joins it onto the folder, and results.json reads the same on every OS. */
export function runFile(index, seed, ext) {
  const stem = runStem(index, seed);
  return `${stem}/${stem}${ext}`;
}

/** `m:ss`, or `h:mm:ss` past an hour. */
export function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds ?? 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** Who won, in words: "Team 1 won", "P0 Orc won", "nobody", "a tie". Teams are 1-based here, as
 *  the lobby prints them. */
export function winnerText(scores) {
  const rows = scores?.rows ?? [];
  const won = rows.filter((r) => r.won);
  if (!won.length) return "no winner";
  const teams = [...new Set(won.map((r) => r.team))];
  if (teams.length === 1 && rows.filter((r) => r.team === teams[0]).length > 1) return `Team ${teams[0] + 1} won`;
  if (won.length === 1) return `P${won[0].player} ${won[0].name} (${won[0].race}) won`;
  return `Teams ${teams.map((t) => t + 1).join(", ")} won`;
}

/** The winning team numbers (1-based) of a run, for the "wins by team" count. */
export function winningTeams(scores) {
  return [...new Set((scores?.rows ?? []).filter((r) => r.won).map((r) => r.team + 1))];
}

/** A run's row in results.json — everything a run ended with, minus the bytes. */
export function resultRow(run) {
  const r = run.result;
  return {
    run: run.index,
    round: run.round ?? 1,
    seed: run.seed,
    state: run.state,
    end: r?.end ?? null,
    reason: run.reason ?? null,
    gameSeconds: r?.gameSeconds ?? run.gameSeconds ?? 0,
    wallSeconds: r?.wallSeconds ?? null,
    winner: r ? winnerText(r.scores) : null,
    winningTeams: r ? winningTeams(r.scores) : [],
    players: (r?.scores?.rows ?? []).map((p) => ({
      player: p.player, name: p.name, race: p.race, team: p.team + 1, won: p.won,
      unitScore: p.unitScore, heroScore: p.heroScore, resourceScore: p.resourceScore,
      unitsProduced: p.unitsProduced, unitsKilled: p.unitsKilled, buildingsProduced: p.buildingsProduced,
      buildingsRazed: p.buildingsRazed, largestArmy: p.largestArmy, goldMined: p.goldMined,
      lumberHarvested: p.lumberHarvested, techPercent: p.techPercent,
      heroes: (p.heroes ?? []).map((h) => `${h.typeId} L${h.level}`),
    })),
    scriptLines: (r?.script ?? []).length,
    scriptErrors: (r?.script ?? []).filter((l) => l.level === "error").length,
    files: run.files ?? {},
  };
}

const csvCell = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** results.csv: one line per run, one per PLAYER beside it would be a second table; the flat file
 *  carries the run and its winner, and results.json carries everything. */
export function resultsCsv(rows) {
  const head = ["run", "round", "seed", "state", "end", "reason", "game_seconds", "game_clock", "wall_seconds", "winner", "winning_teams", "script_lines", "script_errors"];
  const lines = [head.join(",")];
  for (const r of rows) {
    lines.push([
      r.run, r.round ?? 1, r.seed, r.state, r.end, r.reason, Math.round(r.gameSeconds), clock(r.gameSeconds),
      r.wallSeconds === null ? "" : Math.round(r.wallSeconds), r.winner, r.winningTeams.join(" "),
      r.scriptLines, r.scriptErrors,
    ].map(csvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}

/** run-…script.txt: the map script's lines, worst first, each with its count. */
export function scriptReport(run, map) {
  const lines = [...(run.result?.script ?? [])];
  const rank = { error: 0, warn: 1, info: 2 };
  lines.sort((a, b) => rank[a.level] - rank[b.level] || b.count - a.count);
  const out = [
    `# ${map} — run ${run.index}, seed ${run.seed}`,
    `# ${lines.length ? `${lines.length} distinct line(s) from the map's script` : "the map's script said nothing worth reporting"}`,
    "",
  ];
  for (const l of lines) out.push(`${l.level.toUpperCase().padEnd(5)} ×${String(l.count).padEnd(5)} ${l.text}`);
  return `${out.join("\n")}\n`;
}

/**
 * The DETERMINISM CHECK (docs/headless-tests.md): runs that share a seed must be the same match,
 * and their recordings' state hashes (one every ten game seconds) say whether they are. Every
 * seed played twice or more is a group; a group is identical when every pair agrees on every
 * check they both reached, and otherwise names the game second the first one parted.
 */
export function determinism(runs) {
  const bySeed = new Map();
  for (const run of runs) {
    const checks = run.result?.checks;
    if (!checks?.length) continue;
    if (!bySeed.has(run.seed)) bySeed.set(run.seed, []);
    bySeed.get(run.seed).push(run);
  }
  const groups = [];
  for (const [seed, group] of bySeed) {
    if (group.length < 2) continue;
    const first = group[0].result;
    let partedAt = null;
    let partedRun = null;
    for (const other of group.slice(1)) {
      const a = first.checks;
      const b = other.result.checks;
      const n = Math.min(a.length, b.length);
      for (let i = 0; i < n; i++) {
        if (a[i].t !== b[i].t || a[i].h !== b[i].h) {
          const at = a[i].t / (first.simHz || 60);
          if (partedAt === null || at < partedAt) {
            partedAt = at;
            partedRun = other.index;
          }
          break;
        }
      }
    }
    groups.push({ seed, runs: group.map((r) => r.index), identical: partedAt === null, partedAt, partedRun });
  }
  return groups;
}

/** One line for a determinism result: "8 of 8 identical", "run 3 parted at 4:10". */
export function determinismText(groups) {
  if (!groups.length) return null;
  const bad = groups.filter((g) => !g.identical);
  const runs = groups.reduce((a, g) => a + g.runs.length, 0);
  if (!bad.length) return `${runs} of ${runs} identical`;
  const g = bad.sort((a, b) => a.partedAt - b.partedAt)[0];
  return `run ${g.partedRun} parted at ${clock(g.partedAt)} (seed ${g.seed})`;
}
