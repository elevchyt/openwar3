// REPLAY KEYFRAMES (issue #454) — save points a replay takes of itself while it plays, so a
// seek BACK loads the nearest one and races only the rest, instead of playing the whole match
// again from its start.
//
// A keyframe is a SAVED GAME (docs/save-games.md) taken on a step boundary of the playback: the
// world, the controller and the map's JASS VM written down as one object graph, plus the scene's
// own half. Loading it is the save path exactly — the map laid out as its start would, the graph
// written over it — with the replay's player moved to the step it was taken on
// (`ReplayPlayer.seek`), so the inputs carry on from where the keyframe left them.
//
// WHEN one is taken (MapViewerScene.replayKeyframe): at the END of a step, after the step's last
// recorded input and its state check, which is exactly where a step's inputs stop and the next
// step's begin — so the step AND the phase the inputs are stamped with line up on the load. And
// only on a step with no path search half-way through: a save LANDS such a search early
// (`SimWorld.settleForSave`), which would change the match being watched, so a keyframe due on
// a busy step waits for the next quiet one.
//
// HOW OFTEN, and how much memory: every `KEYFRAME_SECONDS` of game time (ours — thirty game
// seconds, so the race after a load is at most that), each kept as the JSON string it encodes to
// (a string cannot be aliased by the live match the way a captured array could, and a one-byte
// string is the most compact form the graph has). When the total passes `KEYFRAME_BUDGET` the
// spacing doubles and every keyframe the wider spacing does not need is dropped, so a long match
// keeps keyframes all the way back, only further apart. Both numbers are ours.
//
// They live for as long as the replay is being watched (main.ts keeps the store across the
// rewinds, which rebuild the scene) and go with it.

import type { Replay } from "./replay";
import { CLIENT_HZ } from "./simRate";

/** How far apart keyframes are taken, in game seconds. Ours. */
export const KEYFRAME_SECONDS = 30;

/** What the keyframes of one replay may hold, in characters of their JSON (≈ bytes). Ours. */
export const KEYFRAME_BUDGET = 256 * 1024 * 1024;

/** One save point: the step it was taken at the END of, and the saved state as JSON. */
export interface ReplayKeyframe {
  t: number;
  /** `{ state: GraphDoc, scene: SavedScene }`, as `JSON.parse` hands it to `applySave`. */
  json: string;
}

export class ReplayKeyframes {
  /** Sorted by step. */
  private frames: ReplayKeyframe[] = [];
  private bytes = 0;
  /** The spacing, in steps — `KEYFRAME_SECONDS` at the replay's own rate, doubled each time the budget is passed. */
  private every: number;

  constructor(
    /** The replay these are of: a store is never handed to another replay (main.ts). */
    readonly replay: Replay,
    private readonly budget = KEYFRAME_BUDGET,
    every = KEYFRAME_SECONDS * (replay.header?.simHz ?? CLIENT_HZ),
  ) {
    this.every = every;
  }

  /** Is a keyframe wanted at the end of step `t`? One per `every` steps, the first one `every`
   *  steps in (step 0 is the map's own start, which a load from the start already is). */
  due(t: number): boolean {
    const slot = Math.floor(t / this.every);
    if (slot < 1) return false;
    // The frames are few (tens) — a scan is cheaper than keeping an index honest.
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const s = Math.floor(this.frames[i].t / this.every);
      if (s === slot) return false;
      if (s < slot) break;
    }
    return true;
  }

  add(t: number, json: string): void {
    let i = this.frames.length;
    while (i > 0 && this.frames[i - 1].t > t) i--;
    if (this.frames[i - 1]?.t === t) return;
    this.frames.splice(i, 0, { t, json });
    this.bytes += json.length;
    while (this.bytes > this.budget && this.frames.length > 1) this.thin();
  }

  /** The latest keyframe at or before step `t`, if any. */
  nearest(t: number): ReplayKeyframe | null {
    for (let i = this.frames.length - 1; i >= 0; i--) if (this.frames[i].t <= t) return this.frames[i];
    return null;
  }

  /** For the panel and the tests: how many, how big, and how far apart. */
  get stats(): { count: number; bytes: number; every: number; steps: number[] } {
    return { count: this.frames.length, bytes: this.bytes, every: this.every, steps: this.frames.map((f) => f.t) };
  }

  /** Double the spacing and keep the first keyframe of each wider slot. */
  private thin(): void {
    this.every *= 2;
    const kept: ReplayKeyframe[] = [];
    let last = -1;
    for (const f of this.frames) {
      const slot = Math.floor(f.t / this.every);
      if (slot === last) continue;
      kept.push(f);
      last = slot;
    }
    // A spacing that dropped nothing (every keyframe already in a slot of its own) still has to
    // make room: the oldest go, since a seek far back is rarer than a short one.
    if (kept.length === this.frames.length) kept.shift();
    this.frames = kept;
    this.bytes = kept.reduce((n, f) => n + f.json.length, 0);
  }
}
