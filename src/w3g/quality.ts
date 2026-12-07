// How far a re-enactment can be TRUSTED, and from when it cannot (README.md "Quality").
//
// The .o3r a re-enacted match writes is meant to teach an AI what a strong player does in a
// given situation. That pairing holds only while our match still looks like theirs: once a
// fight has gone the other way, the file keeps ordering units we no longer have and the
// player's choices answer a game that exists only in the original. Those pairs teach the
// wrong lesson, so a recording is CUT where that starts rather than kept or thrown away
// whole. Drift compounds, so the minutes before the cut are as good as any; throwing the
// whole file away would bias the set against long games and big fights, which are exactly
// the ones that drift.
//
// The driver writes down the outcome of every intent (`QualityLog`); `qualityReport` reads the
// cut off it under a set of thresholds. The two are kept apart so the thresholds can change
// without re-running a single match: the log is stored beside the recording (tools/w3g-batch.mjs).
//
// Every number here is OURS — nothing in the game describes a re-enactment.

/** What became of one intent the driver handed out. A skipped intent (a ping, an item move the
 *  driver has no translation for) says nothing about the match and is not logged. */
export const Outcome = {
  /** The game took it (on time, or late on a retry). */
  Ok: 0,
  /** The game refused it, every try. */
  Refused: 1,
  /** Its units are not in our match: they died here, or were never made here. */
  NoUnits: 2,
  /** …and one of them is a HERO the original was still ordering — the strongest single sign
   *  that a fight went the other way. */
  HeroGone: 3,
} as const;
export type Outcome = (typeof Outcome)[keyof typeof Outcome];

/** Everything the driver knows about how the re-enactment held, in a form that survives JSON. */
export interface QualityLog {
  /** Game time, ms, at which the original ended (or its last intent). */
  endMs: number;
  /** `[ms, .w3g player id, Outcome]` per intent, in the file's time. */
  events: Array<[number, number, Outcome]>;
  /** Heroes killed because the file revived them (driver.ts `forceDeath`): the window the
   *  original's died in. */
  forced: Array<{ player: number; type: string; aliveMs: number; reviveMs: number }>;
  /** `[ms, .w3g player id, gold, lumber]` per GRANT (driver.ts `payFor`): a purchase the file
   *  made that our bank could not cover, paid for as a correction. Absent in a log written
   *  before grants existed. */
  grants?: Array<[number, number, number, number]>;
}

export interface QualityOptions {
  /** The rolling window the error rate is measured over. */
  windowMs: number;
  /** A window at or above this share of errors (refused + no units) cuts the recording… */
  threshold: number;
  /** …if it holds at least this many intents: two refusals in a quiet minute are not drift. */
  minOrders: number;
  /** This many HeroGone intents inside `heroWindowMs` cut it too. One alone is usually a click
   *  on a hero that died a moment earlier here than there. */
  heroGone: number;
  heroWindowMs: number;
}

/** Ours: a first reading. Measure the corpus (README.md "Quality") before trusting it. */
export const QUALITY_DEFAULTS: QualityOptions = { windowMs: 60_000, threshold: 0.15, minOrders: 10, heroGone: 3, heroWindowMs: 30_000 };

export interface QualityReport {
  /** Intents logged, and how many of them failed (refused or no units). */
  orders: number;
  errors: number;
  errorRate: number;
  /** Where the recording stops being trusted, ms — `null` when it never does. */
  cutMs: number | null;
  /** What cut it. */
  cutBy: "errors" | "hero" | null;
  /** The trusted part: how long, what share of the match, and its own error rate. */
  keptMs: number;
  keptFraction: number;
  keptErrorRate: number;
  forcedDeaths: number;
  /** Gold and lumber granted over the whole match, and before the cut: how far OUR economy
   *  fell behind the original's while it was still trusted. */
  granted: { gold: number; lumber: number; count: number };
  grantedKept: { gold: number; lumber: number; count: number };
  options: QualityOptions;
}

const failed = (o: Outcome): boolean => o !== Outcome.Ok;

/**
 * Read where a re-enactment stops being trusted. The cut is the FIRST failure inside the first
 * window that crosses the threshold — the orders before it in that window still landed — or
 * the first of `heroGone` HeroGone intents close together, whichever comes first.
 */
export function qualityReport(log: QualityLog, opts: Partial<QualityOptions> = {}): QualityReport {
  const o: QualityOptions = { ...QUALITY_DEFAULTS, ...opts };
  // A retried order is logged when it lands, under its intent's time: sort back into file order.
  const ev = [...log.events].sort((a, b) => a[0] - b[0]);
  let cutErrors: number | null = null;
  let errs = 0;
  for (let i = 0, j = 0; j < ev.length; j++) {
    if (failed(ev[j][2])) errs++;
    while (ev[j][0] - ev[i][0] >= o.windowMs) if (failed(ev[i++][2])) errs--;
    const n = j - i + 1;
    if (n >= o.minOrders && errs / n >= o.threshold) {
      for (let k = i; k <= j; k++) if (failed(ev[k][2])) { cutErrors = ev[k][0]; break; }
      break;
    }
  }
  let cutHero: number | null = null;
  const hero = ev.filter((e) => e[2] === Outcome.HeroGone).map((e) => e[0]);
  for (let i = 0; i + o.heroGone - 1 < hero.length; i++) {
    if (hero[i + o.heroGone - 1] - hero[i] <= o.heroWindowMs) {
      cutHero = hero[i];
      break;
    }
  }
  const cutMs = cutErrors === null ? cutHero : cutHero === null ? cutErrors : Math.min(cutErrors, cutHero);
  const cutBy = cutMs === null ? null : cutMs === cutErrors ? "errors" : "hero";
  const kept = cutMs === null ? ev : ev.filter((e) => e[0] < cutMs);
  const keptErrors = kept.filter((e) => failed(e[2])).length;
  const errors = ev.filter((e) => failed(e[2])).length;
  const keptMs = cutMs ?? log.endMs;
  return {
    orders: ev.length,
    errors,
    errorRate: ev.length ? errors / ev.length : 0,
    cutMs,
    cutBy,
    keptMs,
    keptFraction: log.endMs > 0 ? Math.min(1, keptMs / log.endMs) : 0,
    keptErrorRate: kept.length ? keptErrors / kept.length : 0,
    forcedDeaths: log.forced.length,
    granted: sumGrants(log.grants ?? []),
    grantedKept: sumGrants((log.grants ?? []).filter((g) => cutMs === null || g[0] < cutMs)),
    options: o,
  };
}

function sumGrants(gs: ReadonlyArray<readonly [number, number, number, number]>): { gold: number; lumber: number; count: number } {
  let gold = 0;
  let lumber = 0;
  for (const g of gs) {
    gold += g[2];
    lumber += g[3];
  }
  return { gold, lumber, count: gs.length };
}
