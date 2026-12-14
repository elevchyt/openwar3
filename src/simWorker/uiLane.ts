// What the map's script has up on the player's screen, from the worker that runs it to the page
// that draws it (docs/sim-worker.md).
//
// The scene draws a script's floating texts, dialogs, quest log, scoreboards, leaderboard and
// countdown windows straight off the runtime's own lists every frame (mapViewer.ts
// `updateScriptUi`, `updateFloatingText`). On the page those lists are the hand-over's and the
// script that writes them runs in the worker, so the worker sends each list again whenever it
// changed and the page puts it in place of its own: the drawing code reads what it always read.
//
// A countdown window is sent with the seconds it shows (`realTimeRemaining`, no timer): the
// timer it reads lives in the worker.

import type { Runtime, DialogObj, LeaderboardObj, MultiboardObj, QuestObj, TextTagObj, TimerDialogObj } from "../jass/runtime";

export interface UiState {
  tags?: TextTagObj[];
  dialogs?: DialogObj[];
  quests?: { list: QuestObj[]; revision: number; flashes: number };
  boards?: { list: MultiboardObj[]; suppressed: boolean };
  leader?: LeaderboardObj | null;
  timers?: TimerDialogObj[];
}

const sig = (list: ReadonlyArray<{ handleId: number; revision?: number }>): string => list.map((o) => `${o.handleId}:${o.revision ?? 0}`).join(",");

/** WORKER: what changed since the last call, or null. */
export class UiLane {
  private tagsUp = false;
  private dialogSig = "";
  private questRev = -1;
  private questFlash = -1;
  private boardSig = "";
  private suppressed: boolean | null = null;
  private leaderSig = "";
  private timerSig = "";

  constructor(private readonly rt: Runtime, private readonly player: number) {}

  next(): UiState | null {
    const rt = this.rt;
    const out: UiState = {};
    let any = false;
    if (rt.textTags.length || this.tagsUp) {
      out.tags = rt.textTags.filter((t) => !t.dead);
      this.tagsUp = out.tags.length > 0;
      any = true;
    }
    const ds = sig(rt.dialogs);
    if (ds !== this.dialogSig) {
      this.dialogSig = ds;
      out.dialogs = rt.dialogs;
      any = true;
    }
    if (rt.questsRevision !== this.questRev || rt.questFlashes !== this.questFlash) {
      this.questRev = rt.questsRevision;
      this.questFlash = rt.questFlashes;
      out.quests = { list: rt.quests, revision: rt.questsRevision, flashes: rt.questFlashes };
      any = true;
    }
    const bs = sig(rt.multiboards);
    if (bs !== this.boardSig || rt.multiboardSuppressed !== this.suppressed) {
      this.boardSig = bs;
      this.suppressed = rt.multiboardSuppressed;
      out.boards = { list: rt.multiboards, suppressed: rt.multiboardSuppressed };
      any = true;
    }
    const lb = rt.leaderboardFor(this.player);
    const ls = lb ? `${lb.handleId}:${lb.revision}` : "";
    if (ls !== this.leaderSig) {
      this.leaderSig = ls;
      out.leader = lb;
      any = true;
    }
    // Countdown windows: their shown seconds move every step while one runs.
    const timers = rt.timerDialogs.map((td) => ({ ...td, timerId: 0, realTimeRemaining: rt.timerDialogSeconds(td) }));
    const ts = timers.map((t) => `${t.handleId}:${t.revision}:${t.realTimeRemaining.toFixed(2)}`).join(",");
    if (ts !== this.timerSig) {
      this.timerSig = ts;
      out.timers = timers;
      any = true;
    }
    return any ? out : null;
  }
}

/** PAGE: put the worker's lists in place of the runtime's own. */
export function applyUi(rt: Runtime, ui: UiState): void {
  const swap = <T>(into: T[], from: readonly T[]): void => {
    into.length = 0;
    into.push(...from);
  };
  if (ui.tags) swap(rt.textTags, ui.tags);
  if (ui.dialogs) swap(rt.dialogs, ui.dialogs);
  if (ui.quests) {
    swap(rt.quests, ui.quests.list);
    rt.questsRevision = ui.quests.revision;
    rt.questFlashes = ui.quests.flashes;
  }
  if (ui.boards) {
    swap(rt.multiboards, ui.boards.list);
    rt.multiboardSuppressed = ui.boards.suppressed;
  }
  if (ui.leader !== undefined) {
    const board = ui.leader;
    rt.leaderboardFor = () => board;
  }
  if (ui.timers) swap(rt.timerDialogs, ui.timers);
}
