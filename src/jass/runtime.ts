// JASS runtime state (Phase 7 — issue #33; see docs/triggers.md).
//
// Holds everything a running map script needs that isn't the AST: the handle
// table (opaque reference ids → JS objects), the player table + accumulated map
// setup (what config() builds), globals/arrays, the function & native registries,
// a seeded RNG (determinism for future server-authoritative MP — Phase 8), and a
// thin, optional bridge to our actual engine (EngineHooks). The interpreter drives
// this; natives read/write it. Keeping the runtime free of any renderer/vfs import
// is deliberate — the interpreter must stay engine-agnostic (bridge, not fork).

import type { FunctionDecl } from "./ast";
import { type JassValue, JNULL, jHandle, coerceTo, defaultForType, truthy } from "./values";
import { isNeutralSlot, PlayerSlot, widePlayerTable } from "../data/enums";
import type { StoredUnitState } from "../sim/world";
import { SeatScreens, type PictureKind } from "./seatScreens";

/** A trigger object (CreateTrigger) — its conditions + actions (function names)
 *  and enabled flag. The engine fires it when a registered event occurs (7.4). */
export interface TriggerObj {
  handleId: number;
  /** Actions added via `TriggerAddAction`, and conditions via `TriggerAddCondition`. Each
   *  carries the HANDLE the native handed back as well as the function it names, because
   *  `TriggerRemoveAction`/`TriggerRemoveCondition` take that handle and remove exactly the
   *  one it stands for — a map that adds the same function twice and removes it once keeps
   *  the other. The handles used to be a shared dummy (`jHandle(0, …)`), which made both
   *  removers un-implementable rather than merely unimplemented. */
  actions: Array<{ id: number; fn: string }>;
  /** A condition is a whole BOOLEXPR, not a function: `TriggerAddCondition(t, And(a, b))`
   *  is legal and has to keep both halves. */
  conditions: Array<{ id: number; be: BoolExpr }>;
  enabled: boolean;
  /** `GetTriggerEvalCount` / `GetTriggerExecCount`. Two different counters and not one: the
   *  eval count counts every time this trigger's CONDITIONS were weighed, the exec count only
   *  the times they passed and the actions actually ran. A map polls the difference to see how
   *  often something was offered and declined. `ResetTrigger` zeroes both. */
  evals: number;
  execs: number;
  /** `TriggerWaitOnSleeps` — see natives/gameExtras.ts. */
  waitOnSleeps?: boolean;
}

/** A `boolexpr`: a LEAF wrapping a `code` (function ref) from `Condition()`/`Filter()`, or a
 *  NODE from `And(a, b)` / `Or(a, b)` / `Not(a)` holding the boolexprs it combines. A tree of
 *  plain records rather than a closure, because a saved game writes the object graph and a
 *  closure cannot be written (docs/save-games.md). Never call `fn` directly — a node has none:
 *  ask `evalBoolExpr`, which every filter, condition and enumeration goes through. */
export interface BoolExpr {
  /** The leaf's function. Absent on a node. */
  fn?: string;
  op?: "and" | "or" | "not";
  /** The node's operands (`b` unused by `not`). A NULL operand is a filter that admits
   *  everything, the same as a null filter passed to an enumeration. */
  a?: BoolExpr | null;
  b?: BoolExpr | null;
}

/**
 * Weigh a trigger's conditions. EVERY condition is evaluated and the results ANDed — the game
 * does not stop at the first false, and the vJass "conditions as actions" idiom is built on
 * that: RegisterPlayerUnitEvent, the damage-detection systems and struct `onInit` dispatchers
 * hang many callbacks on one trigger with `TriggerAddCondition(t, Filter(c))`, each returning
 * false, and with `every` only the first of them ever ran. Walked over a COPY, since a
 * condition may remove itself (`TriggerRemoveCondition`) or add another.
 */
export function triggerConditionsPass(trig: TriggerObj, call: (fn: string) => JassValue): boolean {
  let ok = true;
  for (const { be } of [...trig.conditions]) ok = evalBoolExpr(be, call) && ok;
  return ok;
}

/**
 * Evaluate a boolexpr, `call` running a leaf's function. `And`/`Or` stop at the operand that
 * decides them, as the language's own `and`/`or` do; a function that returns anything but a
 * boolean — one declared `returns nothing`, or a name the script does not define — is FALSE,
 * which is `truthy`'s rule and so the one every trigger condition is judged by.
 */
export function evalBoolExpr(be: BoolExpr | null | undefined, call: (fn: string) => JassValue): boolean {
  if (!be) return true;
  switch (be.op) {
    case "and":
      return evalBoolExpr(be.a, call) && evalBoolExpr(be.b, call);
    case "or":
      return evalBoolExpr(be.a, call) || evalBoolExpr(be.b, call);
    case "not":
      return !evalBoolExpr(be.a, call);
  }
  if (!be.fn) return true;
  return truthy(call(be.fn));
}

/** A floating text tag (CreateTextTag — the "Floating Text" trigger actions). A
 *  live, mutable object the renderer polls (source of truth is this record, not a
 *  one-shot push hook — WC3 renders a text tag continuously as its setters mutate
 *  it, so an eager "emit on SetTextTagText" would snapshot it mid-configuration,
 *  e.g. before CreateTextTagLocBJ has set the position). `height`/`size` are the
 *  screen-relative font height the natives store; the BJ helpers scale from a font
 *  "size" via TextTagSize2Height (size 10 → 0.023).
 *
 *  Two units live here and they are NOT the same space:
 *   • x/y/z are WORLD coordinates (the anchor the tag is projected from);
 *   • size and velX/velY are SCREEN-relative, in the same 0.8×0.6 UI space the FDF
 *     frames use — blizzard.j says so in as many words ("Scale the speed linearly
 *     such that speed 128 equates to 0.071. Screen-relative speeds are hard to
 *     grasp." — TextTagSpeed2Velocity). So a rising damage number drifts UP THE
 *     SCREEN at a fixed rate; it doesn't travel north through the world. offsetX/
 *     offsetY accumulate that drift (advanceTextTags), in the same screen space. */
export interface TextTagObj {
  handleId: number;
  text: string;
  x: number;
  y: number;
  z: number; // height offset above the terrain/unit
  size: number; // screen-relative font height (SetTextTagText's `height` arg)
  color: number; // 0xAARRGGBB
  visible: boolean;
  permanent: boolean;
  lifespan: number; // seconds — only meaningful once permanent is false
  fadepoint: number; // seconds — start fading out here (0 = no fade, pop out at lifespan)
  age: number;
  velX: number;
  velY: number;
  offsetX: number; // accrued screen-space drift (velX × age), 0.8×0.6 UI units
  offsetY: number;
  suspended: boolean;
  followUnit: number; // sim id of the unit it tracks (SetTextTagPosUnit), or -1
  dead: boolean; // DestroyTextTag'd (or expired) — the renderer should drop it
  /** Draw the text CENTRED on its anchor instead of growing right from it. Never set on a
   *  script's tag — the natives anchor bottom-left and every "centre my damage number"
   *  snippet in the wild subtracts half its own width because of it. It is set on the text
   *  the ENGINE raises for itself (a crit number, a deny mark — see CombatTextTags), which
   *  the real client centres over the unit's head. */
  centered?: boolean;
}

/** One button of a JASS `dialog` (DialogAddButton / DialogAddQuitButton). The engine
 *  renders these from the game's own `ScriptDialogButton` FDF template. A QUIT button
 *  ends the game when clicked (that's the whole difference); `doScoreScreen` is what
 *  it passes to EndGame. */
export interface DialogButtonObj {
  handleId: number;
  dialogId: number; // handle id of the owning dialog
  text: string;
  hotkey: number; // GetLocalizedHotkey's char code (0 = none)
  quit: boolean;
  doScoreScreen: boolean;
  /** Drawn greyed and not pressable. No native sets it: it is the ENGINE's, for a replay, where
   *  the match's own answers are recorded and only leaving is the watcher's (mapViewer
   *  `showDialog`). */
  disabled?: boolean;
}

/** A JASS `dialog` (DialogCreate) — a modal message + buttons. This is what the melee
 *  victory/defeat screen IS: MeleeVictoryDialogBJ builds one with the GAMEOVER_VICTORY_MSG
 *  string and a Quit button, so getting `dialog` right renders the real "Victory!" screen
 *  for free. `visibleFor` is per-player (DialogDisplay takes a player). */
export interface DialogObj {
  handleId: number;
  message: string;
  buttons: DialogButtonObj[];
  visibleFor: Set<number>;
  revision: number; // bumped on every mutation, so the UI knows to rebuild
}

/** One requirement line of a quest (QuestCreateItem) — "- Slay the ogres", ticked off
 *  by QuestItemSetCompleted as the map's script sees it happen. */
export interface QuestItemObj {
  handleId: number;
  questId: number;
  description: string;
  completed: boolean;
}

/**
 * A JASS `quest` (CreateQuest) — one entry in the F9 quest log.
 *
 * The whole GUI family (CreateQuestBJ, QuestSetCompletedBJ, QuestMessageBJ with its stings
 * and its FlashQuestDialogButton) is blizzard.j code riding on the natives, so this record
 * is all the engine must hold. Defaults per CreateQuestBJ's own behaviour: it SETS
 * required/discovered/completed explicitly on every quest it makes, so only `enabled`
 * (true — a disabled quest is one a script chose to retire) and `failed` (false) carry
 * engine defaults a map could observe.
 */
export interface QuestObj {
  handleId: number;
  title: string;
  description: string;
  /** BLP path for the row's icon (QuestSetIconPath) — a real archive path, rendered as-is. */
  iconPath: string;
  /** Main quest (left column) vs optional (right) — bj_QUESTTYPE_REQ_* vs OPT_*. */
  required: boolean;
  completed: boolean;
  /** An undiscovered quest still shows, as the greyed "Quest Not Yet Discovered" row —
   *  that is what GlobalStrings' QUESTNOTDISCOVERED and the disabled backdrop art are for. */
  discovered: boolean;
  failed: boolean;
  /** QuestSetEnabled(false) removes the quest from the log without destroying it. */
  enabled: boolean;
  items: QuestItemObj[];
}

/** A JASS `defeatcondition` (CreateDefeatCondition) — held so the handles behave and a
 *  script can round-trip its description, but not rendered: the game's own F9 dialog has no
 *  visible slot for them (the FDF's QuestConditionListScrollBar anchors to a container no
 *  file declares), and inventing one would be guessing. */
export interface DefeatConditionObj {
  handleId: number;
  description: string;
}

/** One row of a leaderboard (LeaderboardAddItem: a label, a value and the player it
 *  belongs to — the player is what gives the row its colour and its icon). */
export interface LeaderboardItem {
  label: string;
  value: number;
  player: number;
  showLabel: boolean;
  showValue: boolean;
  showIcon: boolean;
  labelColor: number | null; // 0xAARRGGBB, or null → the board's label colour
  valueColor: number | null;
}

/** A JASS `leaderboard` (CreateLeaderboard) — the scoreboard every TD/AoS puts on
 *  screen. The whole GUI family (LeaderboardAddItemBJ, LeaderboardSortItemsBJ, …) is
 *  blizzard.j code riding on the natives, so this record is all the engine must hold. */
export interface LeaderboardObj {
  handleId: number;
  label: string;
  items: LeaderboardItem[];
  displayed: boolean;
  /** LeaderboardSetSizeByItemCount — how many rows the board makes room for. */
  rows: number;
  showLabel: boolean;
  showNames: boolean;
  showValues: boolean;
  showIcons: boolean;
  labelColor: number; // 0xAARRGGBB
  valueColor: number;
  revision: number; // bumped on every mutation, so the UI only rebuilds when it changed
}

/** One cell of a multiboard (a `multiboarditem`) — 7.22.
 *
 *  Unlike a leaderboard row (which is keyed by PLAYER), a multiboard cell is keyed by
 *  (row, column) and holds a string, not a number: it is a free-form GRID. That is why
 *  DotA and most modern custom maps use it — a leaderboard can only say "player: number". */
export interface MultiboardItem {
  value: string;
  icon: string;
  width: number; // fraction of the board's width (MultiboardSetItemWidth)
  showValue: boolean;
  showIcon: boolean;
  valueColor: number; // 0xAARRGGBB
}

/** A JASS `multiboard` (CreateMultiboard) — the OTHER scoreboard (7.22). */
export interface MultiboardObj {
  handleId: number;
  title: string;
  titleColor: number; // 0xAARRGGBB
  rows: number;
  columns: number;
  /** Row-major cells, `rows * columns` of them; resized by Set{Row,Column}Count. */
  items: MultiboardItem[];
  displayed: boolean;
  minimized: boolean;
  revision: number; // bumped on every mutation, so the UI only rebuilds when it changed
}

/** A JASS `sound` (CreateSound / CreateSoundFromLabel) — 7.20.
 *
 *  Not a clip but a **configured playback object**: the map builds each one once, in
 *  `InitSounds()`, and then Starts / Stops / repositions *that same handle* all game.
 *  Every field here is one of the `SetSound*` natives, so the record is simply what the
 *  script has said about the sound so far; the engine reads it whole on StartSound.
 *
 *      set gg_snd_Boom = CreateSound("Abilities\…\Bolt.wav", false, true, true, 10, 10, "")
 *      call SetSoundParamsFromLabel(gg_snd_Boom, "LightningBolt")   // volume/pitch/3D/dists
 *      call SetSoundDuration(gg_snd_Boom, 1740)
 *      …later…  call PlaySoundAtPointBJ(gg_snd_Boom, 100, loc, 0)   // position + volume + Start
 */
export interface SoundObj {
  handleId: number;
  file: string; // MPQ path of the WAV/MP3 (CreateSound's fileName; a label's own file otherwise)
  label: string; // the SoundInfo label it was built from / SetSoundParamsFromLabel'd
  looping: boolean;
  is3D: boolean;
  stopWhenOutOfRange: boolean;
  fadeInRate: number;
  fadeOutRate: number;
  /** SetSoundVolume — WC3's own 0–127 scale (`SetSoundVolumeBJ` = PercentToInt(pct, 127)). */
  volume: number;
  pitch: number;
  channel: number;
  minDist: number;
  maxDist: number;
  cutoff: number;
  coneInside: number; // degrees
  coneOutside: number;
  coneOutsideVolume: number; // 0–127
  coneOrient: { x: number; y: number; z: number } | null;
  /** SetSoundDuration, in MILLISECONDS — the World Editor bakes the file's real length
   *  into the script (`SetSoundDuration(snd, 14158)`), and GetSoundDuration reads it back.
   *  It's metadata a script waits on ("play the line, wait its duration, play the next"),
   *  not something that truncates playback. */
  duration: number;
  x: number;
  y: number;
  z: number;
  positioned: boolean; // SetSoundPosition has been called (else the sound is 2D/centered)
  attachUnit: number; // AttachSoundToUnit — sim id it follows, or -1
  killWhenDone: boolean; // KillSoundWhenDone — destroy the handle once playback ends
  started: boolean; // StartSound has been called at least once (for the kill-when-done sweep)
  /** Game time (seconds) of the last `StartSound`, or -1 if it has never played. What
   *  `TriggerWaitForSound` measures its wait from — "wait for THIS line to finish" only
   *  means anything relative to when the line began. RE-STAMPED when the clip's first
   *  sample actually goes out (see `pending`), because that is when the line began. */
  startedAt: number;
  /**
   * `StartSound` has been called and the clip has not begun playing yet.
   *
   * Sound is not instantaneous here: the file has to be read out of the archive and decoded
   * before a single sample can be scheduled, and a several-second campaign mp3 played for the
   * first time is not free. Stamping "it started" at the moment the SCRIPT asked makes every
   * `TriggerWaitForSound` finish that much before the voice does — and since a cinematic is
   * nothing but a chain of them, the error lands on the next line, which is what the player
   * hears as two people talking at once.
   *
   * Undefined when nothing is going to play at all (no engine, no such file, audio muted or
   * still locked): there is nothing to wait FOR, and a wait that polled for it would hang the
   * cinematic instead.
   */
  pending?: boolean;
}

/** What a sound LABEL resolves to in the UI\SoundInfo tables — the row's playback
 *  parameters. Structural, so the interpreter needn't import the audio layer. */
export interface SoundLabelInfo {
  files: string[];
  volume: number; // 0–127
  pitch: number;
  channel: number;
  threeD: boolean;
  minDist: number;
  maxDist: number;
  cutoff: number;
}

/**
 * A function the runtime can call that is not JASS — see `Runtime.hostFunctions`.
 *
 * `run` is a generator in the interpreter's own thread protocol: it YIELDS a number of seconds
 * to sleep and RETURNS the call's value. A host that cannot suspend simply never yields.
 */
export interface HostFunction {
  call(args: JassValue[]): JassValue;
  run(args: JassValue[]): Generator<number, JassValue, void>;
}

/** A rectangular region (Rect / the World-Editor `gg_rct_*` globals). Its bounds
 *  drive enter/leave-region events: the live pump tests each unit's (x,y) against
 *  every registered rect and fires the trigger on a crossing. */
export interface RectObj {
  handleId: number;
  minx: number;
  miny: number;
  maxx: number;
  maxy: number;
}

/**
 * A region (CreateRegion) — a set of 32×32 CELLS, aligned on multiples of 32 (jassdoc on
 * RegionClearCell: "Cells are 32x32 world units and aligned with multiples of 32").
 *
 * The cells are COPIED when a rect is added: moving the rect afterwards does not move the
 * region. A rect takes every cell from the one its min corner is in to the one its max corner
 * is in, so a rect whose right or top side lies ON a cell border also takes the next cell over:
 * `RegionAddRect` of (0,0)-(256,256) covers 0..288, and two rects sharing a side overlap by a
 * cell (Hive "Game & Editor — Facts Megathread" fact 21, measured on Reforged 3.0.x).
 * `RegionClearRect` takes the same cells back out.
 *
 * Kept as the list of EDITS rather than as the cells themselves, because a region over the
 * whole map — "a unit enters (Playable map area)", every unit indexer's — is a million cells:
 * the LAST edit that covers a cell decides it (`regionContains`).
 */
export interface RegionObj {
  handleId: number;
  edits: RegionEdit[];
  /** A number no other edit of any region has had (Runtime.regionEdits) — the region pump's
   *  signature for "this region is as it was" (Interpreter.regionShape). */
  version: number;
}
/** One add or clear of an inclusive range of region cells (cell = floor(world / 32)). */
export interface RegionEdit {
  add: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** World units per region cell (RegionObj). */
export const REGION_CELL = 32;
const regionCell = (v: number): number => Math.floor(v / REGION_CELL);

/** Add (or clear) the cells a world-space box touches — `RegionAddRect` / `RegionClearRect`, and
 *  a single cell for `RegionAddCell` / `RegionClearCell` (min = max = the point). An edit that
 *  covers an earlier one whole overrides it, so the earlier one is dropped: a script adding the
 *  same cells every few seconds does not grow the list. */
export function editRegion(rt: Runtime, rg: RegionObj, add: boolean, minx: number, miny: number, maxx: number, maxy: number): void {
  const e: RegionEdit = { add, x0: regionCell(minx), y0: regionCell(miny), x1: regionCell(maxx), y1: regionCell(maxy) };
  rg.edits = rg.edits.filter((o) => !(o.x0 >= e.x0 && o.x1 <= e.x1 && o.y0 >= e.y0 && o.y1 <= e.y1));
  if (add || rg.edits.length) rg.edits.push(e); // a clear of an empty region changes nothing
  rg.version = ++rt.regionEdits;
}

/** Is (x, y) in the region: in a cell its last edit covering that cell ADDED. */
export function regionContains(rg: RegionObj, x: number, y: number): boolean {
  const cx = regionCell(x), cy = regionCell(y);
  for (let i = rg.edits.length - 1; i >= 0; i--) {
    const e = rg.edits[i];
    if (cx >= e.x0 && cx <= e.x1 && cy >= e.y0 && cy <= e.y1) return e.add;
  }
  return false;
}

/** A JASS `timerdialog` (CreateTimerDialog) — 7.21.
 *
 *  The small countdown window WC3 hangs in the top-right ("Remaining  00:01:59",
 *  "Next Level  00:00:23"). It is a **view onto a timer**, holding no time of its own: the
 *  engine reads the bound timer's remaining each frame. That is why `CreateTimerDialog`
 *  takes the timer, and why blizzard.j can hand it one it started much later.
 *
 *  A dialog over a NULL timer is legal and blizzard.j relies on it —
 *  `bj_finishSoonTimerDialog = CreateTimerDialog(null)`, "it has no timer because it is
 *  driven by real time (outside of the game state to avoid desyncs)". Such a dialog shows
 *  whatever `TimerDialogSetRealTimeRemaining` last put in it. */
export interface TimerDialogObj {
  handleId: number;
  /** Handle id of the timer it displays; 0 = none (a real-time dialog, see above). */
  timerId: number;
  /** null = never titled, or titled during map initialization, where the engine drops it: the
   *  window reads the FDF's own "Remaining". An EMPTY title is a title and stays empty. */
  title: string | null;
  /** TimerDialogSetTitleColor / SetTimeColor — 0xAARRGGBB, or null to keep the FDF's own
   *  font colour (a script that never calls them must not be forced to a colour we chose). */
  titleColor: number | null;
  timeColor: number | null;
  /** TimerDialogSetSpeed — how fast the DISPLAY counts relative to the timer. */
  speed: number;
  displayed: boolean;
  /** Has been on screen once, and so has its place in the row (natives/timerdialog.ts). */
  shown?: boolean;
  /** TimerDialogSetRealTimeRemaining — the shown time for a dialog with no timer. */
  realTimeRemaining: number;
  revision: number; // bumped on every mutation, so the UI only rebuilds when it changed
}

/** A game timer (CreateTimer/TimerStart). Pumped by Interpreter.advanceTime from
 *  the sim tick; on expiry it runs its handler code and fires any trigger
 *  registered on it (TriggerRegisterTimerExpireEvent). */
export interface TimerObj {
  handleId: number;
  timeout: number; // seconds
  periodic: boolean;
  remaining: number; // seconds until next expiry
  running: boolean;
  elapsedTotal: number; // seconds since TimerStart (for TimerGetElapsed)
  handlerFn: string | null; // the `code` passed to TimerStart, run on expiry
  /** The trigger this timer BELONGS to — set on the timer `TriggerRegisterTimerEvent` makes for
   *  itself, and on no other. Such a timer has no handle a script ever holds, so nothing but
   *  its trigger can end it: it goes when the trigger is destroyed, and a one-shot goes the
   *  moment it has fired (`Runtime.dropOwnedTimers`, `Interpreter.advanceTime`). */
  ownerTrig?: number;
}

/** One event→trigger registration (TriggerRegister*Event). `kind` is our internal
 *  event tag; `params` are the extra args (rect, timer, unit, playerunitevent id…)
 *  the dispatcher matches against when the sim raises that event. */
export interface TriggerReg {
  kind: string;
  trigId: number; // handle id of the registered trigger
  params: JassValue[];
  /** Unit-state registrations only (EVENT_UNIT_STATE_LIMIT): did the comparison hold
   *  last time we looked? That event is POLLED (nothing in the sim raises "life changed"),
   *  and it must fire on the rising edge, so we remember the previous truth. Seeded at
   *  REGISTRATION — a unit already past the limit then is not a crossing, but one pushed
   *  past it later in the same tick is. */
  edge?: boolean;
}

const NO_REGS: readonly TriggerReg[] = [];

/** Apply a common.j `limitop` (a ConvertLimitOp index) to a value/limit pair — the
 *  comparison behind the unit-state / player-state threshold events.
 *  0 LESS_THAN, 1 LESS_THAN_OR_EQUAL, 2 EQUAL, 3 GREATER_THAN_OR_EQUAL, 4 GREATER_THAN,
 *  5 NOT_EQUAL. An unknown op never fires (rather than fire always). */
export function compareLimit(op: number, value: number, limit: number): boolean {
  switch (op) {
    case 0: return value < limit;
    case 1: return value <= limit;
    case 2: return value === limit;
    case 3: return value >= limit;
    case 4: return value > limit;
    case 5: return value !== limit;
    default: return false;
  }
}

/** common.j's `mapcontrol` indices (ConvertMapControl) — who plays a slot. Named, because
 *  they were hand-typed off by one for 23 milestones (user 1, computer 2), which made
 *  blizzard.j's `GetPlayersByMapControl(MAP_CONTROL_USER)` build an EMPTY force and every GUI
 *  "for each user player" loop quietly do nothing. Monolith's intro cinematic lives inside
 *  one of those loops, which is how 7.24 found it. */
export const MAP_CONTROL = {
  USER: 0,
  COMPUTER: 1,
  RESCUABLE: 2,
  NEUTRAL: 3,
  CREEP: 4,
  NONE: 5,
} as const;

/** A player slot as config() fills it in (mirrors the SetPlayer* natives). */
export interface JassPlayer {
  index: number; // 0–15
  handleId: number; // its entry in the handle table
  color: number; // ConvertPlayerColor index (0–11; a neutral slot wears `Runtime.neutralPlayerColor`)
  controller: number; // a MAP_CONTROL index (0 user, 1 computer, 3 neutral, …)
  race: number; // RACE_PREF_* index
  raceSelectable: boolean;
  team: number; // SetPlayerTeam (defaults to own index)
  startLocation: number; // SetPlayerStartLocation index (-1 = unset)
  forcedStartLocation: boolean;
  name?: string; // SetPlayerName; GetPlayerName defaults to "Player N" (see playerName)
  /** GetPlayerSlotState — a `playerslotstate` index: 0 EMPTY, 1 PLAYING, 2 LEFT. The
   *  map script can't know this (it's the lobby's answer), so the host supplies it via
   *  applyLobby. blizzard.j's whole melee library gates on it: MeleeStartingResources /
   *  MeleeClearExcessUnits / MeleeStartingUnits each skip a slot that isn't PLAYING. */
  slotState: number;
  /** GetPlayerRace — a `race` index (common.j ConvertRace): 1 HUMAN, 2 ORC, 3 UNDEAD,
   *  4 NIGHTELF. NOT the same enum as `race` above, which is the map's RACE_PREF_*
   *  preference; this is the race the player actually plays (a lobby "random" already
   *  resolved), and it's what MeleeStartingUnits branches on. */
  raceIndex: number;
  /** The number a whole-game mod's script asks for with `GetRaceIndex` (mods/races.ts). */
  modRace?: number;
  /** …which it reads off a COMPUTER's handicap, until it sets the handicap itself. */
  raceAsHandicap?: boolean;
  /**
   * `PLAYER_STATE_ALLIED_VICTORY` (common.j `ConvertPlayerState(8)`), 0 or 1. blizzard.j's
   * `MeleePlayerIsOpponent` lets two mutually-passive players stop being each other's
   * opponents ONLY when both have it set — so with it stuck at 0 the two survivors of a team
   * game were each other's last opponent and `MeleeCheckForVictors` never named a winner: the
   * match ran on with nobody told (reported as an observer of a 2v2 on Lost Temple getting no
   * "Game over."). A custom map writes it itself (`InitCustomTeams` emits
   * `SetPlayerState(Player(n), PLAYER_STATE_ALLIED_VICTORY, 1)` for a force with flag 0x02 —
   * NightElfX08Finale, UndeadX01); a MELEE game's teams come from the lobby, which grants it
   * to everyone with a teammate (`applyLobby`) — the alliance panel's ticked Allied Victory box.
   */
  alliedVictory: number;
  /**
   * The player states that are facts about the player's SEAT rather than anything the sim
   * keeps (natives/config.ts `SetPlayerState`/`GetPlayerState`; common.j numbers in brackets):
   *
   *   gameResult       GAME_RESULT (0) — a `playergameresult` index (VICTORY 0, DEFEAT 1, TIE 2,
   *                    NEUTRAL 3). Written by `RemovePlayer` as well as by the state itself; until
   *                    either, NEUTRAL — OURS: no file says what an undecided player reads.
   *   placed           PLACED (9) — the player's placing, script-written and read back.
   *   observerOnDeath  OBSERVER_ON_DEATH (10) — unset reads the lobby's `MAP_OBSERVERS_ON_DEATH`.
   *   observer         OBSERVER (11) — a script-made observer; `IsPlayerObserver` honours it
   *                    beside the lobby's watchers, and the write is also handed to the engine,
   *                    which gives the player the whole map (RtsController.setScriptObserver).
   *   unfollowable     UNFOLLOWABLE (12) — the editor's "Unfollowable" player flag
   *                    (`SetPlayerFlagBJ`), script-written and read back.
   *
   * Optional, so a record written before they existed (a save, a test) reads as unset.
   */
  gameResult?: number;
  placed?: number;
  observerOnDeath?: number;
  observer?: number;
  unfollowable?: number;
}

/** One playing slot as the host's lobby resolved it — the handoff into the script
 *  (Runtime.applyLobby). Everything blizzard.j's melee library needs to know about a
 *  slot that config() can't tell it: is it actually being played, by whom, as what. */
export interface LobbySlot {
  index: number; // player slot 0–11
  /** Resolved race (a "random" pick is already made): common.j ConvertRace index. */
  raceIndex: number;
  /** …and a whole-game mod's own number for it (JassPlayer.modRace). */
  modRace?: number;
  controller: number; // a MAP_CONTROL index (USER / COMPUTER)
  team: number;
  startLocation: number;
  /**
   * Where the MAP FILE starts this player (the w3i's copy), used only when the script gave the
   * seat no start location at all. `config()` is where a script says it, and one that dies there
   * says nothing: `GetStartLocationX` then answered 0 for everybody and blizzard.j built every
   * base on the middle of the map, one on top of the other. That was every W3Champions melee map
   * before 0.4.29, whose library asks `os.clock()` in front of the map's own `config` (reported
   * on Last Refuge 1.5). OURS, and a net only: a start location the script set is never touched.
   */
  start?: { x: number; y: number };
  /** `start` is where the lobby DEALT this player (world/startPlaces.ts): it goes to the start the
   *  script defined there, over the one config() named by the player's number. */
  placed?: boolean;
  /**
   * The colour the lobby gave the seat (a playercolor index), or absent for the slot's own.
   *
   * It has to come through HERE and not only through the engine's `setPlayerColor` door,
   * because every melee map's config() assigns the twelve defaults itself —
   * `call SetPlayerColor(Player(0), ConvertPlayerColor(0))` and so on — and that runs AFTER
   * the lobby has been read. Applied between config() and main(), the lobby's pick lands
   * on top of the map's default exactly as the real client's does: a red-versus-blue field
   * whatever the players had chosen was this arriving first (developer, Modes 1 and 2).
   */
  color?: number;
  /**
   * What the slot is CALLED — `GetPlayerName`, and so the "%s was victorious." the melee
   * victory dialog broadcasts. The lobby is the only thing that knows it: a human's is the
   * name they typed, an AI's is the entry its row wore on the slot menu ("Computer (Insane)",
   * "Computer+ (Normal)"), and a mission's side is whatever the MAP called it. Absent leaves
   * the engine's own "Player N" default (see `playerName`).
   */
  name?: string;
}

/**
 * A `gamecache` handle — one CAMPAIGN FILE's stored data, live for the session.
 *
 * `data` is deliberately plain JSON (missionKey → key → typed slots) rather than nested Maps,
 * because it is persisted verbatim into the player's profile (src/data/gameCache.ts). What the
 * slots hold is natives/gamecache.ts's business.
 */
export interface GameCacheObj {
  handleId: number;
  /** The name the script opened it under: "Campaigns.w3v" (RoC) / "Campaigns.w3x" (TFT). */
  file: string;
  data: Record<string, Record<string, unknown>>;
  /** What single players' machines hold that the others do not, and what is on its way to all of
   *  them (natives/gamecache.ts `sync`). Never written to disk. */
  seats?: Map<string, unknown>;
  synced?: Array<{ mission: string; key: string; field: string; value: unknown }>;
}

/** A unit created by the script (CreateUnit). Kept so main()/CreateAllUnits can be
 *  cross-checked against war3mapUnits.doo (the 7.2 oracle) even with no engine
 *  attached, and so bridge lookups can map a unit handle back to our sim id. */
/** The columns the GetUnitDefault… natives read (natives/world.ts). */
export type UnitTypeDefault = "moveSpeed" | "turnRate" | "flyHeight" | "acquireRange" | "pointValue" | "foodUsed" | "foodMade"
  | "goldCost" | "lumberCost" | "buildTime";

/** The filter UnitRemoveBuffsEx / UnitCountBuffsEx take, argument for argument (jassbot). */
export interface BuffFilter {
  positive: boolean;
  negative: boolean;
  magic: boolean;
  physical: boolean;
  timedLife: boolean;
  aura: boolean;
  autoDispel: boolean;
}

export interface JassUnit {
  handleId: number;
  player: number;
  typeId: string; // 4-char rawcode (e.g. "hfoo")
  x: number;
  y: number;
  facing: number;
  simId: number; // our engine's sim id, or -1 when running headless
  /** `RemoveUnit` took this one out of the world. NOT the same as dead: a corpse is still a
   *  widget and still sits in every group it was in, which is why so much GUI code filters on
   *  `IsUnitAliveBJ`; a removed unit has no widget left and drops out of them (see
   *  natives/groups.ts liveMembers). */
  removed?: boolean;
  /** The game time (Runtime.gameTime) `RemoveUnit` was called at: until the clock next moves the
   *  handle still answers its type id (natives/world.ts GetUnitTypeId). */
  removedAt?: number;
  /** SetUnitUserData / GetUnitUserData — the "custom value" every unit carries. Pure
   *  script state (the engine never reads it), so it lives on the handle. */
  userData?: number;
}

/** A minimal live view of a sim unit the engine feeds the interpreter: the event
 *  pumps (enter-region, death, …) and group enumeration (EngineHooks.enumUnits). */
export interface UnitSnapshot {
  id: number;
  typeId: string;
  owner: number;
  x: number;
  y: number;
  facing: number;
  /** Carries Locust (`Aloc`, SimUnit.locust): the AREA enumerations never return it. */
  locust?: boolean;
  /** HIDDEN — off the field (sim `isOffField`): `ShowUnit(u, false)`, a passenger in a
   *  transport or a burrow, a worker inside a mine, a devoured body. The AREA enumerations
   *  never return it, as they never return a Locust unit (natives/groups.ts). */
  hidden?: boolean;
}

/** An item created by the script (CreateItem) or minted for one the sim already has
 *  (a creep drop a trigger picks up). A JASS `item` is ONE entity whether it lies on
 *  the ground or sits in a hero's inventory, so the handle keeps only its identity —
 *  everything mutable (charges, where it is, who holds it) is read live through the
 *  bridge (EngineHooks.itemInfo), exactly as a unit handle reads GetUnitX (7.18). */
export interface JassItem {
  handleId: number;
  simId: number; // item entity id in the sim (-1 = headless, no engine attached)
  typeId: string; // 4-char item rawcode
  /** Last-known charges/position — the fallback when there's no bridge (headless). */
  charges: number;
  x: number;
  y: number;
  /** SetItemUserData — pure script state (the engine never reads it), like a unit's. */
  userData?: number;
  /** SetItemDropID — the unit TYPE this item dropped from (natives/items.ts). */
  dropId?: string;
  /** Per-instance flags WC3 keeps on the item itself. Our sim models none of them (an
   *  item on the ground is neither hideable nor destructible here), so they live on the
   *  handle: set and read back faithfully, but only the script observes them (the
   *  `IsItem…` readers and CheckItemStatus, which the GUI conditions ride on). */
  visible?: boolean;
  invulnerable?: boolean;
  droppable?: boolean;
  pawnable?: boolean;
  /** SetItemPlayer — the item's own player (absent = Neutral Passive). See GetItemPlayer. */
  player?: number;
  /** RemoveItem has been called on it: the handle is a dead one (see GetItemTypeId). */
  removed?: boolean;
}

/** Where an item is right now — the bridge's answer for a JASS `item` handle. Mirrors
 *  SimWorld.ItemSnapshot (structural, so the interpreter needn't import the sim). */
export interface ItemSnapshot {
  id: number;
  typeId: string;
  charges: number;
  x: number;
  y: number;
  holder: number; // sim id of the unit carrying it (0 = lying on the ground)
  slot: number; // inventory slot when carried, else -1
  owner: number; // the HOLDER's slot, or 15 (Neutral Passive) on the ground — not GetItemPlayer
  life: number; // GetWidgetLife — hit points left on the ground, the type's whole HP when carried
}

/** A map destructible's live state (src/world/mapDestructibles.ts). `id` is its war3map.doo
 *  index, the only stable identity a destructible has, and what a `destructable` handle
 *  carries. `life` 0 is what an OPEN gate looks like — see natives/destructables.ts. */
export interface DestructableSnapshot {
  id: number;
  typeId: string;
  name: string;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  /** The type's `occH` — what GetDestructableOccluderHeight answers before a script sets one. */
  occH?: number;
}

/** An item TYPE's data (our ItemRegistry) — what GetItemLevel / GetItemType /
 *  IsItemPowerup / IsItemSellable ask about the item's *class*, not the instance. */
export interface ItemTypeInfo {
  name: string;
  level: number;
  classType: string; // ItemData.slk `class`: Permanent/Charged/PowerUp/Artifact/…
  powerup: boolean;
  sellable: boolean;
  pawnable: boolean;
}

/** What config() (and the setup natives) accumulate — the map's declared player
 *  setup + start locations. Cross-checked against war3map.w3i (the free oracle). */
export interface MapSetup {
  mapName: string;
  mapDescription: string;
  numPlayers: number;
  numTeams: number;
  placement: number; // MAP_PLACEMENT_*
  startLocations: Map<number, { x: number; y: number }>;
  players: Map<number, JassPlayer>;
}

/** The engine operations JASS natives call into. Implemented by src/jass/bridge.ts
 *  over SimWorld/RtsController; every method is optional so the interpreter runs
 *  headlessly (config-only, or corpus tests) with no engine attached. `typeId` is
 *  the 4-char rawcode string (e.g. "hfoo"); unit ids are our engine's sim ids. */
/** An ability INSTANCE a script names — a unit's entry (`owner` = sim id) or an item's ability
 *  (`owner` = the item's entity id). The sim's `AbilityRef`, stated structurally here because the
 *  interpreter does not import the sim. */
export interface AbilityInstanceRef {
  kind: "unit" | "item";
  owner: number;
  abilId: string;
}

export interface EngineHooks {
  /** `CreateUnit` — the new unit's sim id, or -1 when the active tables have no such type
   *  (the native then answers null; natives/world.ts createUnit). */
  createUnit?(player: number, typeId: string, x: number, y: number, facing: number): number;
  /** `StoreUnit` — write a unit down for another chapter (see SimWorld.storeUnitState for
   *  what that means and why each field is in it). Null for a unit that is already gone. */
  storeUnit?(unitId: number): StoredUnitState | null;
  /** `RestoreUnit` — create the stored unit for `player` at (x, y) facing `facing` degrees,
   *  and hand back its sim id. **-1 is the answer the campaign is written against**: "If the
   *  label is not found, no unit will be created, and 'Last Restored Unit' will have the value
   *  'No Unit'" (UI\TriggerStrings.txt), which is the branch every chapter falls back on. */
  restoreUnit?(stored: StoredUnitState, player: number, x: number, y: number, facing: number): number;
  setResourceAmount?(unitId: number, amount: number): void;
  setUnitAcquireRange?(unitId: number, range: number): void;
  /** GetUnitAcquireRange — the range the unit auto-acquires at: a script's, else its own
   *  (a creep's placed aggro range, else its weapon's `acquire`). undefined when it is gone. */
  getUnitAcquireRange?(unitId: number): number | undefined;
  /** GetUnitDefault… — one column of the unit TYPE's row, the map's object data applied. Asked
   *  by TYPE, never by unit: Test of Faith asks it of `GetDyingUnit()`, which has already left
   *  the world. undefined for a type the registry does not have. */
  unitTypeDefault?(typeId: string, field: UnitTypeDefault): number | undefined;
  /** `SetUnitUseFood` — "Enable/Disable Supply Usage" (UI\TriggerStrings.txt): whether the unit
   *  EATS its type's food. Only the using half — a Farm that has it turned off still makes six.
   *  The sim's `SimUnit.foodFree`, which the food bar and both AIs already honour. */
  setUnitUseFood?(unitId: number, useFood: boolean): void;
  /** Whether the unit eats food (`!SimUnit.foodFree`); undefined when it is gone. */
  getUnitUsesFood?(unitId: number): boolean | undefined;
  /** `UnitAddSleep` — the unit's `SimUnit.canSleep` ("Make Unit Sleep At Night"). */
  setUnitCanSleep?(unitId: number, canSleep: boolean): void;
  /** `UnitCanSleep` / `UnitIsSleeping` — `SimUnit.canSleep` / `.asleep`; undefined when it is gone. */
  getUnitCanSleep?(unitId: number): boolean | undefined;
  getUnitSleeping?(unitId: number): boolean | undefined;
  /** `UnitWakeUp` — `SimWorld.wakeUnit`: nocturnal sleep only, and the camp is not roused. */
  wakeUnit?(unitId: number): void;
  setUnitState?(unitId: number, whichState: number, value: number): void;
  getUnitState?(unitId: number, whichState: number): number; // GetUnitState (life/mana/…)
  setUnitColor?(unitId: number, color: number): void; // SetUnitColor — team-colour tint
  /** `SetPlayerColor` — the colour every unit this player spawns from now on wears (and its
   *  minimap dots and name). NOT retroactive: recolouring what is already on the field is
   *  `SetPlayerColorBJ`'s `changeExisting` loop, which comes back through `setUnitColor`. */
  setPlayerColor?(player: number, color: number): void;
  /** `SetPlayerController(p, MAP_CONTROL_NEUTRAL | MAP_CONTROL_RESCUABLE)` — this slot is
   *  PLAYED as a neutral: its units are nobody's enemy and start nobody's fight (see
   *  natives/config.ts). A gameplay rule, not a lobby setting, and a campaign leans on it
   *  hard — it is what keeps the villages and the prisoners alive until you arrive. */
  setPlayerNeutral?(player: number, neutral: boolean): void;
  removeUnit?(unitId: number): void; // RemoveUnit — no death/corpse
  /** The unit has left the GAME, not merely died: its body is gone (SimWorld.unitLeftGame). A
   *  group drops it then, as it drops one RemoveUnit took (natives/groups.ts liveMembers). */
  unitLeftGame?(unitId: number): boolean;
  killUnit?(unitId: number): void; // KillUnit — death animation + corpse
  hideUnit?(unitId: number, hidden: boolean): void; // ShowUnit(u, show) — hidden = !show
  isUnitHidden?(unitId: number): boolean; // IsUnitHidden
  // --- unit-mutation effects (7.7 cont. — a trigger visibly moves/alters a unit) ---
  setUnitPosition?(unitId: number, x: number, y: number, pathed: boolean): void; // SetUnitPosition/Loc (pathed: true) · SetUnitX/Y (false) — SimWorld.setUnitPosition
  setUnitFacing?(unitId: number, facingRad: number, instant: boolean, duration?: number): void; // SetUnitFacing[Timed] / BlzSetUnitFacingEx (instant)
  setUnitOwner?(unitId: number, player: number, changeColor: boolean): void; // SetUnitOwner
  pauseUnit?(unitId: number, flag: boolean): void; // PauseUnit
  pauseUnitEx?(unitId: number, flag: boolean): void; // BlzPauseUnitEx — counted (SimUnit.pauseHeld)
  isUnitPaused?(unitId: number): boolean; // IsUnitPaused
  setUnitScale?(unitId: number, scale: number): void; // SetUnitScale (render)
  setUnitVertexColor?(unitId: number, r: number, g: number, b: number, a: number): void; // SetUnitVertexColor (0–1)
  setUnitFlyHeight?(unitId: number, height: number, rate?: number): void; // SetUnitFlyHeight
  getUnitFlyHeight?(unitId: number): number | undefined; // GetUnitFlyHeight
  setUnitMoveSpeed?(unitId: number, speed: number): void; // SetUnitMoveSpeed
  getUnitMoveSpeed?(unitId: number): number | undefined; // GetUnitMoveSpeed
  setUnitTurnSpeed?(unitId: number, turn: number): void; // SetUnitTurnSpeed
  getUnitTurnSpeed?(unitId: number): number | undefined; // GetUnitTurnSpeed
  /** GetUnitTypeId — the sim unit's type NOW. A handle is minted with the type the unit had
   *  then, and a unit can become another type under it (a Dark Conversion's zombie, a Town Hall's
   *  Keep, a druid's bear), so the handle's own `typeId` is only the fallback. */
  getUnitTypeId?(unitId: number): string | undefined;
  setUnitTimeScale?(unitId: number, scale: number): void; // SetUnitTimeScale (animation rate)
  // Live position/facing reads — a script-created unit's JASS handle otherwise keeps
  // its spawn-time values, so route Get* through the sim when a sim id is attached.
  // **undefined means "no live value"** (the unit is gone — a death trigger reads its
  // victim one tick after kill() deleted it), and the native falls back to the handle's
  // last-known field. Answering 0 instead hands out the map origin: see SimWorld.getUnitX.
  getUnitX?(unitId: number): number | undefined;
  /** Whose the unit is NOW, as the script's player number; undefined once it has left the sim. */
  getUnitOwner?(unitId: number): number | undefined;
  getUnitY?(unitId: number): number | undefined;
  getUnitFacing?(unitId: number): number | undefined;
  /**
   * GetUnitRallyPoint / GetUnitRallyUnit — where a building sends what it produces. `x`/`y` is
   * the point (the building's OWN position while no flag has been planted — never the map
   * origin); `unit` is the unit the flag was put on, a gold mine included. Undefined for a
   * unit that is not in the world.
   */
  getUnitRally?(unitId: number): { x: number; y: number; unit?: { id: number; typeId: string; owner: number; x: number; y: number; facing: number } } | undefined;
  // --- orders (7.14): IssueXOrder → sim; GetUnitCurrentOrder ← sim ---
  /** Issue{Immediate,Point,Target}Order — order id + target kind → the matching sim
   *  command (a trigger-issued unit marches/attacks/casts). Returns whether the order
   *  took. `order` is the order STRING ("attack", "holybolt"): an ABILITY order is cast
   *  by name (the engine's numeric ids for those aren't in any data file), so the bridge
   *  matches it against the unit's abilities' own order strings. */
  /** The sim's pending hero level/skill events, drained — for `NativeCtx.flushHeroEvents`.
   *  (The interpreter's HeroEvent; typed loosely because the runtime does not import it.) */
  drainHeroEvents?(): ReadonlyArray<unknown>;
  /** …and its pending item pickup/drop/use/sell events, for `NativeCtx.flushItemEvents`. */
  drainItemEvents?(): ReadonlyArray<unknown>;
  /** …and its pending SPELL_* events, for `NativeCtx.flushSpellEvents`. */
  drainSpellEvents?(): ReadonlyArray<unknown>;
  /** …its pending unit deaths, for `NativeCtx.flushDeathEvents`. */
  drainDeathEvents?(): ReadonlyArray<unknown>;
  /** …and its revive (and other unit-news) events, for `NativeCtx.flushUnitNews`. */
  drainUnitNews?(): ReadonlyArray<unknown>;
  /** …and its pending ISSUED-order events, for `NativeCtx.flushOrderEvents`. */
  drainOrderEvents?(): ReadonlyArray<unknown>;
  issueUnitOrder?(unitId: number, orderId: number, order: string, kind: "immediate" | "point" | "target", x: number, y: number, targetId: number): boolean;
  /** IssueTargetOrder aimed at an ITEM on the ground (`IssueTargetItemOrder`, the GUI's "Issue
   *  Order Targeting An Item"): smart walks over and picks it up, attack strikes it. `itemId`
   *  is the sim's item id — never a unit id (natives/orderTarget.ts). */
  issueItemOrder?(unitId: number, orderId: number, order: string, itemId: number): boolean;
  /** IssueTargetOrder aimed at a destructable the sim keeps no unit for — a TREE, known there
   *  only by where it stands: smart/harvest gathers it, attack swings at it. */
  issueTreeOrder?(unitId: number, orderId: number, order: string, x: number, y: number): boolean;
  /** The sim unit standing in for a map destructable (a gate, a crate, a barricade), or 0 when
   *  it has none (a tree, a bridge, a dead one). */
  destructableUnit?(id: number): number;
  /** …and the other way round: the map destructable a sim unit stands in for, or 0. */
  destructableOfUnit?(unitId: number): number;
  /** …and the map destructable a sim TREE was planted from, or 0 (GetOrderTargetDestructable). */
  destructableOfTree?(treeId: number): number;
  /** IssueNeutral*OrderById — an order to a neutral building on `player`'s behalf (a purchase:
   *  `orderId` is the ware's rawcode). True when the sale went through. */
  issueNeutralOrder?(player: number, shopId: number, orderId: number, kind: "immediate" | "point" | "target"): boolean;
  /** GetUnitCurrentOrder — the unit's active sim order as a generic order id (0 = none). */
  getUnitCurrentOrder?(unitId: number): number;
  // --- unit groups (7.16): enumeration + the classification a group filter asks about ---
  /** Every unit currently in the sim — what GroupEnumUnitsInRect/InRange/OfPlayer/… scan. */
  enumUnits?(): ReadonlyArray<UnitSnapshot>;
  /** The units `player` currently has selected (GroupEnumUnitsSelected). */
  selectedUnits?(player: number): number[];
  /** SelectUnit(u, flag) / ClearSelection — the script drives the local player's selection. */
  selectUnit?(unitId: number, select: boolean): void;
  clearSelection?(): void;
  /** IsUnitType — a unittype classification by its common.j ConvertUnitType index
   *  (0 HERO, 1 DEAD, 2 STRUCTURE, 3 FLYING, …); the workhorse of "matching" filters.
   *  `typeId` is the unit's rawcode, so a unit that has already left the sim (a corpse —
   *  what GetDyingUnit hands a death trigger) can still be classified from its type. */
  isUnitType?(unitId: number, unitType: number, typeId?: string): boolean;
  /** IsUnitIdType — the same classification asked of a unit TYPE (a rawcode), not a unit. */
  isUnitIdType?(typeId: string, unitType: number): boolean;
  /** IsUnitAlly/IsUnitEnemy — is the unit allied to `player`? `owner` is the handle's own player,
   *  which answers for a unit that has already left the sim (what GetDyingUnit hands a trigger). */
  isUnitAlly?(unitId: number, player: number, owner?: number): boolean;
  /** IsPlayerAlly/IsPlayerEnemy — are two player slots on the same team? */
  isPlayerAlly?(player: number, other: number): boolean;
  // --- abilities + heroes (7.17): a trigger grants a spell, levels a hero ---
  /** UnitAddAbility / UnitRemoveAbility — `abilityId` is the 4-char ability rawcode. */
  unitAddAbility?(unitId: number, abilityId: string): boolean;
  unitRemoveAbility?(unitId: number, abilityId: string): boolean;
  /** UnitMakeAbilityPermanent — whether the ability survives a morph; false if the unit lacks it. */
  unitMakeAbilityPermanent?(unitId: number, abilityId: string, permanent: boolean): boolean;
  /** GetUnitAbilityLevel — the unit's rank in an ability (0 = it doesn't have it). */
  getUnitAbilityLevel?(unitId: number, abilityId: string): number;
  /** SetUnitAbilityLevel / Inc / Dec — set the rank; returns the resulting rank. */
  setUnitAbilityLevel?(unitId: number, abilityId: string, level: number): number;
  /** SelectHeroSkill — learn a hero ability, spending a skill point. */
  selectHeroSkill?(unitId: number, abilityId: string): boolean;
  /** UnitResetCooldown — clear every ability cooldown on the unit. */
  resetUnitCooldown?(unitId: number): void;
  /** GetHeroLevel / GetUnitLevel — a hero's level (0 for a non-hero). */
  getUnitLevel?(unitId: number): number;
  /** SetHeroLevel — level the hero up to `level` (WC3 never levels one down). `eyeCandy` is
   *  the native's own `showEyeCandy`: the level-up NOVA, which a script seating a hero at the
   *  level the story gives him turns off (SimWorld.levelUp). */
  setHeroLevel?(unitId: number, level: number, eyeCandy: boolean): void;
  /** GetHeroXP / SetHeroXP / AddHeroXP — the hero's experience. Both writers take the same
   *  `showEyeCandy` flag `SetHeroLevel` does, for the levels the new bar crosses. */
  getHeroXp?(unitId: number): number;
  setHeroXp?(unitId: number, xp: number, eyeCandy: boolean): void;
  addHeroXp?(unitId: number, xp: number, eyeCandy: boolean): void;
  /** GetHeroSkillPoints / UnitModifySkillPoints — unspent skill points. */
  getHeroSkillPoints?(unitId: number): number;
  modifySkillPoints?(unitId: number, delta: number): boolean;
  /** GetHeroStr / GetHeroAgi / GetHeroInt — one attribute. `includeBonuses` is the native's own
   *  second argument: TRUE counts items and buffs, FALSE is the hero's growth alone. */
  getHeroAttribute?(unitId: number, attr: "str" | "agi" | "int", includeBonuses: boolean): number;
  /** SetHeroStr / SetHeroAgi / SetHeroInt — set one attribute (see SimWorld.setHeroAttribute
   *  for what `permanent` can and cannot mean here). */
  setHeroAttribute?(unitId: number, attr: "str" | "agi" | "int", value: number, permanent: boolean): void;
  /** SuspendHeroXP — stop this hero banking experience (the bar keeps what it has). */
  suspendHeroXp?(unitId: number, flag: boolean): void;
  /** UnitDamageTarget — damage dealt by a TRIGGER: the damage table and (DAMAGE_TYPE_NORMAL
   *  only) the target's armour, but none of a swing's procs (SimWorld.damageTarget). `attackType` is the damage-table
   *  column; `magic`/`universal` come off the native's damagetype. Returns what landed. */
  damageTarget?(
    sourceId: number,
    targetId: number,
    amount: number,
    opts: { attack: boolean; ranged: boolean; attackType: string; magic: boolean; universal: boolean; damageType?: number; weaponSound?: string },
  ): number;
  /** UnitDamagePoint — the same blow, after `delay`, on every unit in the circle the source's
   *  side is not allied with (SimWorld.damagePoint). False when there is no source. */
  damagePoint?(
    sourceId: number, delay: number, radius: number, x: number, y: number, amount: number,
    opts: { attack: boolean; ranged: boolean; attackType: string; magic: boolean; universal: boolean; damageType?: number; weaponSound?: string },
  ): boolean;
  /** UnitStripHeroLevel — levels off a hero (SimWorld.stripHeroLevel says every rule). */
  stripHeroLevel?(unitId: number, howManyLevels: number): boolean;
  /** Get/SetPlayerHandicapXP — a player's experience rate, 1 = 100 %. */
  xpHandicap?(player: number): number;
  setXpHandicap?(player: number, rate: number): void;
  /** Get/SetPlayerHandicap — the player's handicap, 1 = 100 %: what the lobby's row was left on,
   *  until a script writes another. Scales maximum life (SimWorld.unitHandicap). */
  playerHandicap?(player: number): number;
  setPlayerHandicap?(player: number, handicap: number): void;
  /** UnitPauseTimedLife — hold (or release) a unit's timed-life clock. */
  pauseTimedLife?(unitId: number, flag: boolean): void;
  /** UnitAddType / UnitRemoveType — `t` is the ConvertUnitType index; false when the engine
   *  lets no script change that classification (SimWorld.setUnitClassification). */
  setUnitClassification?(unitId: number, t: number, on: boolean): boolean;
  /** UnitRemoveBuffs(Ex) / UnitCountBuffsEx (SimWorld.removeBuffs / countBuffs). */
  removeBuffs?(unitId: number, q: BuffFilter): void;
  countBuffs?(unitId: number, q: BuffFilter): number;
  /** CreateCorpse — a body on the ground, by the unit id a script knows it by; 0 when the type
   *  leaves none. */
  createCorpse?(typeId: string, x: number, y: number, owner: number, facingDeg: number): number;
  /** GetTerrainCliffLevel — the terrain's cliff layer at a point. */
  terrainCliffLevel?(x: number, y: number): number;
  /** PauseCompAI — stop (or restart) a computer player's AI. */
  pauseCompAi?(player: number, pause: boolean): void;
  /** The `BlzGetUnit…`/`BlzSetUnit…` stat accessors (SimWorld.unitStat says what each stat
   *  means). `slot` is the weapon SLOT, 0-based — already translated from the map's index. */
  unitStat?(unitId: number, stat: string, slot: number): number | boolean | undefined;
  // --- pass 9: abilities, per unit and per type (docs/map-compatibility.md) ---
  /** BlzUnitDisableAbility / BlzUnitHideAbility — per-UNIT counters (SimAbility.disableCount). */
  unitDisableAbility?(unitId: number, abilityId: string, disable: boolean, hideUI: boolean): void;
  unitHideAbility?(unitId: number, abilityId: string, hide: boolean): void;
  /** BlzGetUnitAbilityCooldownRemaining / BlzEndUnitAbilityCooldown. */
  unitAbilityCooldownLeft?(unitId: number, abilityId: string): number;
  endUnitAbilityCooldown?(unitId: number, abilityId: string): void;
  /** One rank (0-based) of an ability TYPE's cost and cooldown. */
  abilityRankData?(abilityId: string, rank: number): { cost: number; cooldown: number } | undefined;
  // --- ability INSTANCES (the 1.31 ability-field API; docs/map-compatibility.md) ---
  /** SetUnitExploded — the unit bursts when it dies instead of leaving a body. */
  setUnitExploded?(unitId: number, exploded: boolean): void;
  /** The instance `BlzGetUnitAbility(u, id)` names: the unit's own ability, else the one a
   *  CARRIED item puts on it (an item's abilities are its carrier's in WC3), else undefined. */
  unitAbilityRef?(unitId: number, abilityId: string): { kind: "unit" | "item"; owner: number; abilId: string } | undefined;
  /** The id of the unit's `index`-th ability (0-based), or undefined past the end. */
  unitAbilityAt?(unitId: number, index: number): string | undefined;
  /** The ability ids an item ENTITY carries, in order — its OWN list (BlzItemAddAbility edits it). */
  itemAbilityIds?(itemEntity: number): string[];
  /** BlzItemAddAbility / BlzItemRemoveAbility — one item's own ability list; true when it changed. */
  editItemAbility?(itemEntity: number, abilityId: string, add: boolean): boolean;
  /** One field of an ability instance, by its AbilityMetaData id ('Iatt'); `level` is 1-based. */
  abilityField?(ref: AbilityInstanceRef, metaId: string, level: number): number | string | boolean | undefined;
  /** …and its write, into the instance's OWN copy of the row. False when nothing was written. */
  setAbilityField?(ref: AbilityInstanceRef, metaId: string, level: number, value: string | number): boolean;
  /** BlzStartUnitAbilityCooldown — this unit's ability goes down for `seconds`. */
  startUnitAbilityCooldown?(unitId: number, abilityId: string, seconds: number): void;
  /** One rank (0-based) of a unit's OWN ability — its instance's cost and cooldown, which a
   *  script may have rewritten (`BlzGetUnitAbilityCooldown`). */
  unitAbilityRankData?(unitId: number, abilityId: string, rank: number): { cost: number; cooldown: number } | undefined;
  /** An ability type's words and art — PRESENTATION, so the renderer's half (RtsController),
   *  not `simHooks`: a map sets these inside `GetLocalPlayer` blocks. `rank` is 0-based. */
  abilityText?(abilityId: string, rank: number, extended: boolean): string;
  setAbilityText?(abilityId: string, rank: number, text: string, extended: boolean): void;
  abilityIcon?(abilityId: string): string;
  setAbilityIcon?(abilityId: string, path: string): void;
  /** BlzSetItemExtendedTooltip — one item ENTITY's own long description. */
  setItemExtendedTooltip?(itemId: number, text: string): void;
  /** ReviveHero / ReviveHeroLoc — a fallen hero back, instantly, under the id it died with
   *  (RtsController.reviveHeroByScript). False when nothing is dead behind it, or food refuses. */
  reviveHero?(heroId: number, x: number, y: number, eyeCandy: boolean): boolean;
  /** UnitApplyTimedLife — a clock that kills the unit when it runs out (SimWorld.applyTimedLife). */
  applyTimedLife?(unitId: number, seconds: number, buffId: string): void;
  setUnitStat?(unitId: number, stat: string, value: number, slot: number): boolean;
  // --- predicates a custom map gates on (docs/map-compatibility.md pass 4) ---
  /** IsUnitInRange / IsUnitInRangeXY / IsUnitInRangeLoc. Measured the way the SIM measures
   *  every other range — centre distance against `distance + both collision radii` — so a
   *  script's idea of "in range" and the engine's cannot disagree (SimWorld.unitInRange). */
  isUnitInRange?(unitId: number, otherId: number, distance: number): boolean;
  isUnitInRangeXY?(unitId: number, x: number, y: number, distance: number): boolean;
  /** IsUnitIllusion — a Mirror Image / Wand of Illusion copy (docs/illusions.md). */
  isUnitIllusion?(unitId: number): boolean;
  /** IsUnitLoaded / IsUnitInTransport — the hold a unit is riding in, 0 when it is in none
   *  (SimUnit.garrisonHost: a transport, a Burrow, an Entangled Gold Mine — one roster). */
  unitTransport?(unitId: number): number;
  /** IsSuspendedXP — the reader of SuspendHeroXP's flag. */
  isHeroXpSuspended?(unitId: number): boolean;
  /** IsUnitRace — the unit's race, as `UnitData.slk` spells it ("human", "orc", …). */
  unitRace?(unitId: number, typeId?: string): string;
  /** IsTerrainPathable — `t` is common.j's `pathingtype` index. TRUE means BLOCKED: the
   *  native's polarity is the opposite of its name (see natives/predicates.ts). */
  isTerrainPathable?(x: number, y: number, pathingType: number): boolean;
  /** GetWorldBounds — the world rect, which is the OUTER one of the three (see
   *  docs/unplayable-area.md): world bounds ⊃ playable area ⊃ camera bounds. */
  worldBounds?(): { minx: number; miny: number; maxx: number; maxy: number };
  // …and the vision half, answered by the viewpoint the renderer draws from (jassHooks.ts).
  isUnitVisibleTo?(unitId: number, player: number): boolean;
  isUnitFoggedTo?(unitId: number, player: number): boolean;
  isUnitMaskedTo?(unitId: number, player: number): boolean;
  isUnitInvisibleTo?(unitId: number, player: number): boolean;
  isUnitDetectedTo?(unitId: number, player: number): boolean;
  isPointVisibleTo?(player: number, x: number, y: number): boolean;
  isPointFoggedTo?(player: number, x: number, y: number): boolean;
  isPointMaskedTo?(player: number, x: number, y: number): boolean;
  // --- destructibles (issue #85): gates, doors, the walls a lever drops ---
  //
  // A gate has no "open" state of its own — it opens by DYING, and its collider drops to the
  // `pathTexDeath` that blocks only the posts (natives/destructables.ts). So the whole set is
  // life plus a clip name.
  /** The .doo record standing at these coordinates — how `CreateDestructable` ADOPTS the
   *  placeholder the World Editor left behind instead of stacking a second gate on it.
   *  0 when nothing matches. */
  findDestructable?(typeId: string, x: number, y: number): number;
  /** A NEW destructible the script makes where the map placed none — a scenario can grow its
   *  whole forest this way (hundreds of trees and crates, each at a random spot, facing, scale
   *  and variation). `z` is null for "on the ground". Answers its record id, 0 if the type is
   *  unknown. */
  createDestructable?(typeId: string, x: number, y: number, z: number | null, facingDeg: number, scale: number, variation: number, dead: boolean): number;
  /** Live state of one record (null once it is removed). */
  destructableInfo?(id: number): DestructableSnapshot | null;
  /** KillDestructable — life to 0, collider to the death footprint, `clip` held on the model
   *  ("death" shatters it, "death alternate" is a gate swinging open). */
  killDestructable?(id: number, clip: string): void;
  /** DestructableRestoreLife — back up, full collider, birth clip if `birth`. */
  restoreDestructable?(id: number, life: number, birth: boolean): void;
  setDestructableLife?(id: number, life: number): void;
  /** SetDestructableInvulnerable — nothing may attack it (WarChasers' `DoorHealth` makes every
   *  locked gate one, so the keys are the only way through). */
  setDestructableInvulnerable?(id: number, on: boolean): void;
  setDestructableAnimation?(id: number, name: string): void;
  removeDestructable?(id: number): void;
  showDestructable?(id: number, show: boolean): void;
  /** EnumDestructablesInRect — every record inside the rect. */
  enumDestructables?(minX: number, minY: number, maxX: number, maxY: number): ReadonlyArray<DestructableSnapshot>;

  // --- items (7.18): the trigger surface for items + the item events ---
  /** CreateItem — a new item of type `typeId` on the ground; returns its entity id (-1
   *  if the rawcode isn't a known item). Its model appears through the sim's normal
   *  ground-item spawn queue, so a trigger-created item looks like any other. */
  createItem?(typeId: string, x: number, y: number): number;
  /** RemoveItem — destroy it, wherever it is (ground or inventory). */
  removeItem?(itemId: number): void;
  /** Where the item is + what's left of it (null once it's gone). The live read behind
   *  GetItemX/Y/Charges/TypeId, IsItemOwned, GetItemPlayer. */
  itemInfo?(itemId: number): ItemSnapshot | null;
  setItemCharges?(itemId: number, charges: number): void;
  /** SetItemDroppable — an item that cannot leave the inventory it is in. A real sim rule
   *  rather than a flag the script reads back: see SimWorld.setItemDroppable for the game's
   *  own wording of it and for what "leave" covers. */
  setItemDroppable?(itemId: number, flag: boolean): void;
  /** SetItemPawnable — whether a shop will buy this one item back (SimWorld.setItemPawnable). */
  setItemPawnable?(itemId: number, flag: boolean): void;
  /** SetItemDropOnDeath — whether this one item falls out of a dying hero (SimWorld.setItemDropOnDeath). */
  setItemDropOnDeath?(itemId: number, flag: boolean): void;
  /** SetItemInvulnerable — an item no attack may break (SimWorld.issueAttackItem). */
  setItemInvulnerable?(itemId: number, flag: boolean): void;
  /** SetWidgetLife on an item — its hit points on the ground; 0 breaks it. */
  setItemLife?(itemId: number, life: number): void;
  /** SetItemPosition — move a ground item; on a CARRIED item WC3 drops it there. */
  setItemPosition?(itemId: number, x: number, y: number): void;
  /** The item TYPE's data (GetItemLevel / GetItemType / IsItemIdPowerup / …). */
  itemTypeInfo?(typeId: string): ItemTypeInfo | null;
  /** UnitAddItem (+ …ToSlotById): give an existing item to a unit — `slot` < 0 = first
   *  free. False if the inventory is full, which is what leaves a UnitAddItemById item
   *  lying at the hero's feet (blizzard.j creates it there first, then adds it). */
  unitAddItem?(unitId: number, itemId: number, slot: number): boolean;
  unitRemoveItem?(unitId: number, itemId: number): boolean; // → the ground at the unit
  unitRemoveItemFromSlot?(unitId: number, slot: number): number; // → item id (0 = empty)
  unitDropItemPoint?(unitId: number, itemId: number, x: number, y: number): boolean;
  /** UnitDropItemSlot — MOVES the item to another slot of the same unit (not a drop). */
  unitDropItemSlot?(unitId: number, itemId: number, slot: number): boolean;
  unitDropItemTarget?(unitId: number, itemId: number, targetId: number): boolean; // hand over
  /** UnitUseItem[Point|Target] — fire the item's active effect (potion/scroll/dagger). */
  unitUseItem?(unitId: number, itemId: number, targetId: number, x: number, y: number, aim?: "none" | "unit" | "point"): boolean;
  unitInventorySize?(unitId: number): number;
  unitItemInSlot?(unitId: number, slot: number): number; // → item id (0 = empty slot)
  /** EnumItemsInRect — every item lying on the ground (a carried one isn't enumerable). */
  enumItems?(): ReadonlyArray<ItemSnapshot>;
  /** ChooseRandomItem(Ex) — a random item rawcode of a class + level ("" = none). */
  chooseRandomItem?(classType: string | null, level: number): string;
  /** A file of the running MAP (its archive over the install), read synchronously — how
   *  `BlzLoadTOCFile` brings in the map's own FDF templates while the script waits. */
  readMapFile?(path: string): Uint8Array | null;
  /** BlzHideOriginFrames — the game's own console furniture (compat/frames.ts says which). */
  hideOriginFrames?(hide: boolean): void;
  /** BlzFrameSetVisible on `ConsoleUIBackdrop` — the black box behind the bottom console. */
  setConsoleBackdropVisible?(visible: boolean): void;
  /** What one of the console's own readouts says right now — `BlzFrameGetText` on the
   *  portrait's hit points or mana, the selection's name or its class line (compat/stockFrames.ts). */
  stockFrameText?(which: "hp" | "mana" | "name" | "class"): string;
  /** The size a string is drawn at, in frame units — `BlzFrameGetWidth`/`Height` on a TEXT the
   *  script never sized. `width` 0 = not wrapped. */
  measureFrameText?(text: string, fontHeight: number, width: number): { width: number; lines: number };
  /** The size one of the game's own frames is on screen at, in frame units (the multiboard's
   *  pieces); undefined for one we do not draw as a frame. */
  stockFrameSize?(name: string): { width: number; height: number } | undefined;
  /** UnitId / UnitId2String — a unit type by its internal UnitUI `name`, and back. */
  unitTypeByName?(name: string): string;
  unitTypeName?(typeId: string): string | undefined;
  /** ChooseRandomCreep: a creep type id of that level ("" when the pool is empty). */
  chooseRandomCreep?(level: number): string;
  // --- neutral-building stock: the Marketplace (issue #57, see natives/stock.ts) ---
  /** AddItemToStock / AddUnitToStock — put a ware on a shop's shelf. */
  addToStock?(shopId: number, wareId: string, kind: "item" | "unit", count: number, max: number): void;
  /** RemoveItemFromStock / RemoveUnitFromStock — take it off entirely, freeing its type slot. */
  removeFromStock?(shopId: number, wareId: string): void;
  /** SetItemTypeSlots / SetUnitTypeSlots — how many distinct types THIS shop may hold. */
  setTypeSlots?(shopId: number, kind: "item" | "unit", slots: number): void;
  /** SetAllItemTypeSlots / SetAllUnitTypeSlots — the same, as a default for every shop. */
  setAllTypeSlots?(kind: "item" | "unit", slots: number): void;
  // --- per-unit flags / animation (7.17) ---
  setUnitInvulnerable?(unitId: number, flag: boolean): void; // SetUnitInvulnerable
  setUnitPathing?(unitId: number, flag: boolean): void; // SetUnitPathing (false = ghost)
  /** SetUnitAnimation / ResetUnitAnimation — play the named clip ("" resets to stand). */
  setUnitAnimation?(unitId: number, animation: string): void;
  /** QueueUnitAnimation — play the named clip after the one the unit is showing. */
  queueUnitAnimation?(unitId: number, animation: string): void;
  /** AddUnitAnimationProperties — add (true) or remove (false) an animation TAG ("alternate",
   *  "work", "upgrade first") that picks which of the model's clips the unit wears. */
  addUnitAnimationProperties?(unitId: number, props: string, add: boolean): void;
  /** Player resource / state: SetPlayerState & GetPlayerState. `state` is the raw
   *  playerstate index (1 = gold, 2 = lumber, 4 = food cap, 5 = food used). */
  setPlayerState?(player: number, state: number, value: number): void;
  getPlayerState?(player: number, state: number): number;
  /** On-screen chat/message line (DisplayTextToPlayer & the timed variant). `duration`
   *  is seconds for the timed native, or < 0 for the untimed one (host default). Only
   *  the local player's messages should reach the HUD (the BJ force helpers gate that). */
  displayText?(player: number, msg: string, duration: number): void;
  /** `SaveGame` / `LoadGame` — REQUESTS, carried out once the script's pump is done (a save is
   *  the match between steps); `SaveGameExists` asks the saves folder (natives/saves.ts). */
  saveGame?(name: string): void;
  loadGame?(name: string, doScoreScreen: boolean): void;
  saveGameExists?(name: string): boolean;
  /** `Preloader` — the text of a preload file under the player's CustomMapData, as this game
   *  first read it (once per game — game/preloadFiles.ts); null when there is none, or the path
   *  is one the sandbox refuses. */
  preloadRead?(path: string): string | null;
  /** `PreloadGenEnd` — write a preload file under the player's CustomMapData (natives/preload.ts). */
  preloadWrite?(path: string, text: string): void;
  /** Clear the on-screen messages (ClearTextMessages / the BJ force variant). */
  clearText?(player: number): void;
  /** Resolve a unit's display name (GetUnitName / GetHeroProperName) from our data
   *  tables — the interpreter only knows the rawcode, the engine knows the name. */
  /**
   * One column of a unit's TYPE row, named by the compatibility layer's own key
   * (src/compat/blzFields.ts) — what `BlzGetUnitIntegerField` and its three siblings answer
   * with. Undefined for a key this install has no value for, which the native reports as the
   * typed default.
   *
   * A TYPE read and not a per-unit one, because that is what our object data is: the registry
   * holds a row per unit type, the map's own w3u is an overlay on it, and nothing writes a
   * column for one unit (see natives/blzFields.ts).
   */
  unitTypeField?(unitId: number, field: string, slot?: number): number | boolean | string | undefined;
  /** BlzSetUnit…Field / BlzSetUnitWeapon…Field — ONE unit's own value (SimWorld.setUnitField);
   *  `slot` is the weapon slot, 0-based. Booleans cross as 1/0. False when nothing was written. */
  setUnitField?(unitId: number, field: string, value: number, slot?: number): boolean;

  /** GetUnitName — THIS unit's own name if a script gave it one (BlzSetUnitName), else undefined
   *  and the type's name answers. */
  unitName?(unitId: number): string | undefined;
  /** GetHeroProperName — the given name this hero was born with (or a script gave it), alive or
   *  fallen; undefined for a unit that has none, and its ordinary name answers. */
  heroProperName?(unitId: number): string | undefined;
  /** BlzSetUnitName / BlzSetHeroProperName — one unit's name, or a hero's given name. */
  setUnitName?(unitId: number, name: string, proper: boolean): void;
  /** Resolve an object (unit/ability/…) name from its rawcode (GetObjectName). */
  objectName?(typeId: string): string | undefined;
  // --- melee from the script (7.3) — what blizzard.j's Melee* library reaches for ---
  /** Set/get the game clock (SetFloatGameState(GAME_STATE_TIME_OF_DAY) — and the
   *  Set/GetTimeOfDay BJs that ride on it). A melee game opens at 08:00
   *  (bj_MELEE_STARTING_TOD), which is MeleeStartingVisibility's whole job. */
  setTimeOfDay?(hour: number): void;
  getTimeOfDay?(): number;
  /** `SetTimeOfDayScale` / `GetTimeOfDayScale` — how fast the clock runs (1 = WC3's own day
   *  length). A campaign's setting: Rise of the Naga opens its night at 25%. */
  setTimeOfDayScale?(scale: number): void;
  getTimeOfDayScale?(): number;
  /** `SuspendTimeOfDay` — hold the clock where it stands. blizzard.j's `UseTimeOfDayBJ(false)`
   *  is this, and it is the MAP's switch: distinct from the cinematic's EnableDawnDusk. */
  suspendTimeOfDay?(flag: boolean): void;
  /** SetCameraPosition (via the …ForPlayer BJs, which gate on GetLocalPlayer).
   *  MeleeStartingUnits* centres the view on the starting workers. */
  setCameraPosition?(x: number, y: number): void;
  /** `SetCameraQuickPosition` — NOT a camera move, whatever the name suggests. The World
   *  Editor calls this action **"Set Spacebar-Point"**, and says what one is in as many
   *  words: "A spacebar-point is a location that the game camera jumps to when the player
   *  presses the spacebar" (`UI\TriggerStrings.txt`). `UI\HelpStrings.txt` gives the key
   *  itself — "Spacebar — Center on last notification(s)" — and TipStrings Tip36 the rest:
   *  repeated presses walk back through the last EIGHT. Campaign chapters set one beside
   *  every quest ping, so moving the camera here jumped the view at each one. */
  setSpacebarPoint?(x: number, y: number): void;
  /** GetResourceAmount — a gold mine's remaining gold. */
  getResourceAmount?(unitId: number): number;
  /** CreateBlightedGoldmine — the Undead start "replaces" the nearest gold mine with a
   *  haunted one (BlightGoldMineForPlayerBJ removes the mine, then creates this at the
   *  same spot). Returns the sim id of the mine that now stands there. */
  createBlightedGoldMine?(player: number, x: number, y: number, facing: number): number;
  /** IsPointBlighted — whether that spot is on blight. The sim keeps blight as the union of
   *  the Undead structures' Blight Growth discs (SimWorld.isBlighted), which is enough for
   *  the question a script actually asks even though we paint no purple ground. */
  isPointBlighted?(x: number, y: number): boolean;
  /** SetBlight / SetBlightPoint / SetBlightLoc / SetBlightRect — paint or clear the rot in a
   *  disc. The melee opening's own last act for the Undead (Blizzard.j
   *  `SetBlightLoc(whichPlayer, nearMineLoc, 768, true)`); no player, because blight belongs
   *  to the ground rather than to anybody (see SimWorld.setBlight). */
  setBlight?(x: number, y: number, radius: number, add: boolean): void;
  /** StartMeleeAI(p, "orc.ai") — seat a computer player behind Blizzard's own melee AI.
   *
   *  The SCRIPT decides this, and that is the point of the hook. `MeleeStartingAI` walks the
   *  slots, keeps the ones that are PLAYING and MAP_CONTROL_COMPUTER, and hands each its
   *  race's script through `PickMeleeAI` — so a map that leaves the action out of its Melee
   *  Initialization trigger gets no computer opponents, and a custom map that never calls it
   *  gets none either. `script` is the .ai filename the game would have loaded; ours are
   *  ports of those four files (src/ai/, docs/melee-ai.md), so the name IS the race. */
  startMeleeAI?(player: number, script: string): void;
  /** `CommandAI(p, command, data)` — a map trigger leaves an order on a computer's command
   *  stack, which its `.ai` script reads with GetLastCommand / GetLastData / PopLastCommand.
   *  (4)Monolith's "Attack Enemy" trigger is how its creep players are told to go after the
   *  players: command 1, once a creep hero reaches the map's level. */
  commandAi?(player: number, command: number, data: number): void;
  /** `StartCampaignAI(p, "h02_red.ai")` — the campaign twin of `startMeleeAI`: a chapter seats
   *  its computers on the install's own `Scripts\<chapter>_<colour>.ai`, which is RUN
   *  (src/ai/scriptAi.ts). Several Frozen Throne chapters (HumanX02) name the same kind of file
   *  through `StartMeleeAI` instead, and land in the same place. */
  startCampaignAI?(player: number, script: string): void;
  /** `RemoveGuardPosition(u)` ("Ignore Unit Guard Position") / `RecycleGuardPosition(u)` — a map
   *  trigger telling the unit's computer to leave it alone, or to take it back. `unitId` is the
   *  sim id. */
  guardPosition?(unitId: number, op: "ignore" | "recycle"): void;
  /** `SetUnitCreepGuard(u, flag)` — Blizzard.j's LockGuardPosition: the owning computer's AI
   *  may no longer take the unit from where it stands. */
  lockGuardPosition?(unitId: number, flag: boolean): void;
  /** `RemoveAllGuardPositions(p)`. */
  removeAllGuardPositions?(player: number): void;
  /** GetPlayerStructureCount / GetPlayerUnitCount — melee defeat is "my team owns no
   *  structures", so these decide who has lost (MeleeCheckForLosersAndVictors). */
  playerStructureCount?(player: number, includeIncomplete: boolean): number;
  playerUnitCount?(player: number, includeIncomplete: boolean): number;
  /** GetPlayerTechCount / Set|GetPlayerTechResearched — the tech tree (issue #57). `tech` is
   *  a rawcode that may name an UPGRADE (the count is its researched level) or a UNIT TYPE
   *  (the count is how many the player owns, including anything that satisfies it through the
   *  upgrade chain — a Keep answers for a Town Hall). Blizzard.j leans on these in
   *  InitSummonableCaps, which is how the Barrage-equipped Siege Engine stays hidden until
   *  Barrage is researched. */
  playerTechCount?(player: number, tech: string, includeIncomplete: boolean): number;
  setPlayerTechResearched?(player: number, tech: string, level: number): void;
  /** SetPlayerTechMaxAllowed — 0 makes a unit type untrainable for that player. */
  setPlayerTechMaxAllowed?(player: number, tech: string, max: number): void;
  /** SetPlayerAbilityAvailable — `available` false takes the ability off every card of that
   *  player's units and out of their hands, without removing it from a unit (TechState). */
  setPlayerAbilityAvailable?(player: number, abilityId: string, available: boolean): void;
  /** GetPlayerTypedUnitCount — count a player's units of one internal TYPE name (the
   *  `name` column of UnitUI.slk: "townhall", "greathall", …). Melee asks for the four
   *  main halls: owning none while still holding structures is what "crippled" means. */
  playerTypedUnitCount?(player: number, typeName: string, includeIncomplete: boolean, includeUpgrades: boolean): number;
  // --- the trigger's on-screen output (7.19) ---
  /** GetLocalizedString — the game's OWN string table (UI\FrameDef\GlobalStrings.fdf).
   *  Not decoration: blizzard.j asks for the victory/defeat screen's text by key
   *  (GetLocalizedString("GAMEOVER_VICTORY_MSG") → "Victory!"), so without this the
   *  dialog would render the key. Undefined → the caller keeps the key (identity). */
  localizedString?(key: string): string | undefined;
  /** GetAllyColorFilterState / SetAllyColorFilterState — the local player's Ally Color Mode
   *  (0 off, 1 minimap, 2 minimap + game world; see game/allyColor.ts). A display setting the
   *  script may drive, which is why it is a hook and not sim state. */
  allyColorFilter?(): number;
  setAllyColorFilter?(state: number): void;
  /** EnableMinimapFilterButtons(enableAlly, enableCreep) — take the two minimap filter
   *  buttons away from the player. We draw only the ally one, so only that half lands. */
  enableMinimapFilterButtons?(ally: boolean, creep: boolean): void;
  /**
   * RemovePlayer(player, PLAYER_GAME_RESULT_*) — THIS PLAYER'S GAME IS OVER.
   *
   * Blizzard's own signal, read out of the real `Scripts\Blizzard.j`: `CustomVictoryBJ` and
   * `CustomDefeatBJ` both call it before they show anything, and `MeleeDoDefeat` reaches it
   * through `RemovePlayerPreserveUnitsBJ`. So it fires exactly once per player per match, at
   * the moment the outcome is decided and BEFORE the dialog is raised.
   *
   * `result` is the raw `playergameresult` index, and it matters: **a DEFEAT ends one player's
   * game, everything else ends the MATCH.** A defeated player in a three-way is still watching
   * somebody else's game, and hanging up on them would be taking it away. The caller compares
   * against `PLAYER_GAME_RESULT_DEFEAT`; the constant is named at the one site that reads it,
   * with its source, because a miscount here is exactly what went wrong with `mapcontrol`.
   */
  playerGameOver?(player: number, result: number): void;
  /** EndGame(doScoreScreen) — leave the match. The Quit button of the victory/defeat
   *  dialog is a DialogAddQuitButton, and this is what it does. */
  endGame?(doScoreScreen: boolean): void;
  /**
   * `RestartGame(doScoreScreen)` — **play this same map again, from the top.**
   *
   * The defeat dialog's first button, and its second: `CustomDefeatRestartBJ` is a bare
   * `PauseGame(false)` + `RestartGame(true)`, and `CustomDefeatReduceDifficultyBJ` is the same
   * thing with a `SetGameDifficulty` one rung lower in front of it. So the restart has to carry
   * the LIVE difficulty rather than the one the match began on — that is the whole of what the
   * second button does.
   */
  restartGame?(doScoreScreen: boolean): void;
  /**
   * ChangeLevel(mapName, doScoreScreen) — **play the next chapter**.
   *
   * The one native the whole campaign hangs on, and it is easy to miss because `EndGame` sits
   * beside it doing something that looks similar. `Scripts\Blizzard.j` spells the difference
   * out: `CustomVictoryOkBJ` (the Continue button) and `CustomVictorySkipBJ` (no dialog at
   * all) both read the same global and branch on it —
   *
   *     if (bj_changeLevelMapName == null) then
   *         call EndGame( bj_changeLevelShowScores )
   *     else
   *         call ChangeLevel( bj_changeLevelMapName, bj_changeLevelShowScores )
   *     endif
   *
   * — so a melee map, which never calls `SetNextLevelBJ`, leaves through `EndGame`, while a
   * campaign chapter's own `Next Level Run` trigger sets the global first
   * (`SetNextLevelBJ("Maps\\Campaign\\Human02.w3m")`) and leaves through THIS one. Answering
   * it with a no-op is why Continue appeared to do nothing: the dialog closed and the player
   * was left standing in the chapter they had just finished.
   *
   * `mapName` is an archive path, exactly as the campaign index spells it.
   */
  changeLevel?(mapName: string, doScoreScreen: boolean): void;
  /** ForceCampaignSelectScreen — when this chapter is left, the menu opens on the list of
   *  CAMPAIGNS rather than on this campaign's chapters (natives/dialogs.ts has the why). */
  forceCampaignSelect?(): void;
  /** SetCustomCampaignButtonVisible / its getter, for the custom campaign in play (if any) —
   *  kept in the profile (data/campaignProgress.ts). 0-based. */
  customCampaignButton?(index: number, show: boolean): void;
  customCampaignButtonVisible?(index: number): boolean | undefined;
  /** PauseGame — CustomVictoryDialogBJ freezes a single-player game under its dialog. */
  pauseGame?(flag: boolean): void;
  /** IsNoVictoryCheat / IsNoDefeatCheat — the `itvexesme` / `strengthandhonor` cheats. */
  noVictoryCheat?(): boolean;
  noDefeatCheat?(): boolean;
  /** EnableUserUI(false) — hide the HUD (the victory dialog does this in campaigns). */
  enableUserUi?(flag: boolean): void;
  // --- the trigger's AUDIO output (7.20) ---
  /** SetSoundParamsFromLabel / CreateSoundFromLabel — resolve a sound LABEL to its row in
   *  the UI\SoundInfo tables. This is the data hook the whole sound family stands on: a
   *  label is how a map names volume/pitch/3D/distances without re-typing them, and it's
   *  also where the victory/defeat sting's file comes from (`CreateSoundFromLabel
   *  ("QuestCompleted", …)` — blizzard.j InitBlizzardGlobals). */
  soundLabelInfo?(label: string): SoundLabelInfo | null;
  /** StartSound — play the handle with whatever the script has configured on it. Returns
   *  whether playback was committed (so GetSoundIsPlaying can answer straight away). */
  playSound?(snd: SoundObj): boolean;
  /** StopSound(snd, killWhenDone, fadeOut). */
  stopSound?(handleId: number, fadeOut: boolean): void;
  /** GetSoundIsPlaying. */
  soundIsPlaying?(handleId: number): boolean;
  /** SetSoundPosition / AttachSoundToUnit on an ALREADY-PLAYING sound — move its panner. */
  moveSound?(handleId: number, x: number, y: number, z: number): void;
  /** GetSoundFileDuration(file) → milliseconds (0 if not yet decoded). */
  soundFileDuration?(file: string): number;
  /** SetMapMusic(name, random, index) — the map's playlist, which is also what starts it.
   *  `name` is usually a war3skins.txt PLAYLIST KEY ("Music"), not a file. */
  setMapMusic?(name: string, random: boolean, index: number): void;
  clearMapMusic?(): void;
  /** PlayMusic / PlayMusicEx. */
  playMusic?(name: string, fromMs: number, fadeInMs: number): void;
  stopMusic?(fadeOut: boolean): void;
  resumeMusic?(): void;
  /** PlayThematicMusic[Ex] — pre-empts the map music; EndThematicMusic brings it back. */
  playThematicMusic?(name: string, fromMs: number): void;
  endThematicMusic?(): void;
  /** SetMusicVolume — 0–127. */
  setMusicVolume?(volume: number): void;
  /** VolumeGroupSetVolume(vgroup, scale) — `group` is the SOUND_VOLUMEGROUP_* index,
   *  `scale` 0–1. VolumeGroupReset passes no group. */
  setVolumeGroup?(group: number, scale: number): void;
  resetVolumeGroups?(): void;
  // --- alliances + shared vision (7.22) ---
  /** SetPlayerAlliance(source, other, whichAllianceSetting, value) — `type` is the raw
   *  common.j alliancetype index (0 PASSIVE, 5 SHARED_VISION, 6 SHARED_CONTROL, …). The
   *  matrix is DIRECTED: this is what `source` grants `other`. */
  setPlayerAlliance?(source: number, other: number, type: number, value: boolean): void;
  getPlayerAlliance?(source: number, other: number, type: number): boolean;
  /** CripplePlayer(whichPlayer, toWhichPlayers, flag) — reveal `player`'s units to a set
   *  of players (or stop revealing them). Melee's punishment for losing your last main
   *  hall: blizzard.j MeleeExposePlayer hands it every player not co-allied with you. */
  cripplePlayer?(player: number, toPlayers: number[], flag: boolean): void;
  // --- fog of war: script-placed modifiers (7.22) ---
  /** CreateFogModifierRect / CreateFogModifierRadius[Loc] — returns the modifier's id.
   *  Created STOPPED: the native does not start it, FogModifierStart does. */
  createFogModifier?(player: number, state: number, area: JassFogArea, afterUnits: boolean): number;
  fogModifierStart?(id: number): void;
  fogModifierStop?(id: number): void;
  destroyFogModifier?(id: number): void;
  /** SetFogStateRect / SetFogStateRadius[Loc] — a one-shot stamp (not a modifier). */
  setFogState?(player: number, state: number, area: JassFogArea): void;
  /** FogEnable(flag) — the grey "not currently seen" veil. */
  fogEnable?(flag: boolean): void;
  /** FogMaskEnable(flag) — the black "never explored" mask. */
  fogMaskEnable?(flag: boolean): void;
  /** EnableWorldFogBoundary(flag) — the third veil in `UI\MiscData.txt` [FogOfWar], and the
   *  only one that is not about what the player has SEEN: the tint over the map's unplayable
   *  area (issue #117). `TriggerStrings.txt` calls it "Boundary Tinting". A pure render
   *  switch — Blizzard.j's CinematicModeExBJ drops it alongside the two above so a flythrough
   *  may leave the playable area, and restores it on the way out. */
  enableWorldFogBoundary?(flag: boolean): void;
  /** EnableOcclusion(flag) — the occluder fade, `UI\MiscData.txt` [Occlusion]: the trees and props
   *  standing between the camera and a unit go half transparent. A render switch CinematicModeExBJ
   *  drops for a cinematic and restores on the way out. */
  enableOcclusion?(flag: boolean): void;
  // --- the atmospheric distance haze — a DIFFERENT system from the fog above (7.22) ---
  /** SetTerrainFogEx(style, zstart, zend, density, r, g, b) — the map's environment fog
   *  (what the w3i's own fog fields configure), rgb in 0–1. Nothing to do with the fog of
   *  war: this is the haze the terrain fades into with distance. */
  setTerrainFog?(style: number, zstart: number, zend: number, density: number, r: number, g: number, b: number): void;
  /** ResetTerrainFog — back to the map's own w3i fog. */
  resetTerrainFog?(): void;
  // --- way gates (7.22) ---
  /** WaygateSetDestination / WaygateActivate / WaygateGetDestinationX|Y / WaygateIsActive. */
  waygateSetDestination?(unitId: number, x: number, y: number): void;
  waygateActivate?(unitId: number, active: boolean): void;
  waygateDestination?(unitId: number): { x: number; y: number } | null;
  waygateIsActive?(unitId: number): boolean;
  // --- weather: the map's atmosphere (7.23) ---
  /** AddWeatherEffect(where, effectID) — `effectId` is the 4-char rawcode ('SNls', 'RAhr'),
   *  the key into TerrainArt\Weather.slk. Returns the engine's id, or -1 if the id is not a
   *  weather type we know. Created DISABLED: the native does not start the effect. */
  addWeatherEffect?(effectId: string, area: JassRect): number;
  enableWeatherEffect?(id: number, enabled: boolean): void;
  removeWeatherEffect?(id: number): void;
  // --- special effects: the trigger puts a model in the world (7.26 — issue #68) ---
  /** AddSpecialEffect[Loc](modelName, x, y) — a PERSISTENT model standing on the ground:
   *  it plays Birth, settles into a looping Stand, and lives until `destroyEffect`. The
   *  path is a ".mdl" as the script spells it; the engine side normalises it to the
   *  compiled ".mdx" the MPQ ships. Returns the engine's id, or -1 if it took nothing. */
  addSpecialEffect?(path: string, x: number, y: number): number;
  /** AddSpecialEffectTarget(modelName, widget, attachPointName) — the same persistent
   *  model, but riding a unit's own attachment point, so it moves and animates with him.
   *  `attach` is the point's TOKENS ("origin", ["hand","left"]) — see attachmentNode. */
  addSpecialEffectTarget?(path: string, unitId: number, attach: string[]): number;
  /** DestroyEffect — play the model's Death clip out, then take it off the scene. */
  destroyEffect?(id: number): void;
  /** BlzRemoveEffect — take it off the scene NOW, no Death clip and no last pass of the clip
   *  it is on (Hive "Facts Megathread" fact 56). An engine without it falls back on destroyEffect. */
  removeEffect?(id: number): void;
  // --- an effect's transform and look (the BlzSetSpecialEffect… family — pass 10) ---
  /** BlzSetSpecialEffectPosition/X/Y/Z/Height — ABSOLUTE map coordinates; a null keeps that
   *  axis. "Does not apply if the effect is attached" (jassbot) — the engine ignores it there. */
  setSpecialEffectPosition?(id: number, x: number | null, y: number | null, z: number | null): void;
  /** BlzSetSpecialEffectOrientation/Yaw/Pitch/Roll — RADIANS; a null keeps that angle. */
  setSpecialEffectOrientation?(id: number, yaw: number | null, pitch: number | null, roll: number | null): void;
  setSpecialEffectScale?(id: number, scale: number): void;
  /** BlzSetSpecialEffectColor — vertex colour, 0–255 each (the native drops anything else). */
  setSpecialEffectColor?(id: number, r: number, g: number, b: number): void;
  /** BlzSetSpecialEffectAlpha — 0–255. */
  setSpecialEffectAlpha?(id: number, alpha: number): void;
  /** BlzSetSpecialEffectColorByPlayer — the player's COLOUR index (not their slot). */
  setSpecialEffectTeamColor?(id: number, color: number): void;
  /** BlzPlaySpecialEffect — play the clip named `anim` ("stand", "birth"), qualified by the
   *  effect's sub-animation tags. */
  playSpecialEffect?(id: number, anim: string): void;
  /** BlzSpecialEffectAdd/RemoveSubAnimation — one tag ("second", "upgrade"); `tag` null with
   *  `add` false is BlzSpecialEffectClearSubAnimations. */
  specialEffectSubAnim?(id: number, tag: string | null, add: boolean): void;
  /** BlzSetSpecialEffectTimeScale — a MULTIPLIER on the effect's clock (1 normal, 0 holds,
   *  negative runs back to the clip's start); see render/specialFxClock.ts for why not 100. */
  setSpecialEffectTimeScale?(id: number, timeScale: number): void;
  /** BlzSetSpecialEffectTime — put the playhead `secs` seconds into the clip it is playing. */
  setSpecialEffectTime?(id: number, secs: number): void;
  /** BlzGetLocalSpecialEffectX/Y/Z — where it stands; all zero for an attached effect. */
  specialEffectPosition?(id: number): { x: number; y: number; z: number } | null;
  /** GetLocationZ — "the current surface elevation … This includes the terrain (hills or
   *  water) and walkable destructables" (jassbot). */
  surfaceZ?(x: number, y: number): number;
  // --- what a script paints on the world (natives/imagery.ts — pass 10) ---
  /** CreateUbersplat — an UberSplatData row at (x, y), tinted r,g,b,a (0–255), playing the
   *  row's Birth → Pause → Decay envelope (`forcePaused` holds the pause, `noBirthTime` skips
   *  the birth). -1 for a row the table does not have. */
  createUbersplat?(x: number, y: number, name: string, r: number, g: number, b: number, a: number, forcePaused: boolean, noBirthTime: boolean): number;
  destroyUbersplat?(id: number): void;
  showUbersplat?(id: number, show: boolean): void;
  /** True draws it whatever the fog; false leaves it to the fog, like a spell's splat. */
  setUbersplatRenderAlways?(id: number, always: boolean): void;
  /** CreateImage — `file` laid on the ground, sizeX × sizeY, its bottom-left corner at
   *  (posX − originX, posY − originY). -1 for a texture that is not there. */
  createImage?(file: string, sizeX: number, sizeY: number, posX: number, posY: number, posZ: number, originX: number, originY: number, originZ: number, type: number): number;
  destroyImage?(id: number): void;
  showImage?(id: number, show: boolean): void;
  setImageRenderAlways?(id: number, always: boolean): void;
  /** 0–255 each. */
  setImageColor?(id: number, r: number, g: number, b: number, a: number): void;
  /** Flat at an absolute `height` while `flag`, else back on the terrain. */
  setImageConstantHeight?(id: number, flag: boolean, height: number): void;
  setImagePosition?(id: number, x: number, y: number): void;
  setImageType?(id: number, type: number): void;
  /** GetTerrainType — the tile id ("Ldrt") at the tile point nearest (x, y); "" off the map. */
  terrainTypeAt?(x: number, y: number): string;
  /** GetTerrainVariance — that point's variation cell. */
  terrainVarianceAt?(x: number, y: number): number;
  /** SetTerrainType — paint `tile` over an area of `area` (the editor's brush size) and
   *  `shape` (0 circle, 1 square); `variation` -1 picks randomly per point. */
  setTerrainType?(x: number, y: number, tile: string, variation: number, area: number, shape: number): void;
  /** SetWaterBaseColor — the tint over the tileset's own water colours, 0–255 (255 = none). */
  setWaterBaseColor?(r: number, g: number, b: number, a: number): void;
  /** SetSkyModel — the model drawn around the eye behind the world; "" for none. */
  setSkyModel?(path: string): void;
  /** BlzChangeMinimapTerrainTex — the minimap's terrain picture becomes this texture (a path in
   *  the map's archive or the install). False when there is no such picture. */
  changeMinimapTerrainTex?(path: string): boolean;
  /** BlzGetUnitZ / BlzGetLocalUnitZ — the surface under the unit "plus the unit's occluder
   *  height" (jassbot), NOT its fly height. 0 for a unit that is gone. */
  unitZ?(unitId: number): number;
  // --- lightning: a SCRIPT's bolt (docs/map-compatibility.md pass 10) ---
  /** AddLightning[Ex] — a `Splats\LightningData.slk` row (`code`, "CLPB") strung between two
   *  POINTS, standing until `destroyLightning`. `absZ` false is plain `AddLightning`, whose
   *  ends "attach to the ground" (hiveworkshop 278746) — `z1`/`z2` are then 0 and mean "on
   *  the ground"; true is the Ex form, whose z is an ABSOLUTE height. Returns the engine's
   *  id, or -1 for a row the table does not have. */
  addLightning?(code: string, checkVis: boolean, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, absZ: boolean): number;
  /** MoveLightning[Ex] — the same bolt to two new points. False for a bolt that is gone. */
  moveLightning?(id: number, checkVis: boolean, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, absZ: boolean): boolean;
  destroyLightning?(id: number): boolean;
  /** SetLightningColor — 0..1, alpha included. False for a bolt that is gone. */
  setLightningColor?(id: number, r: number, g: number, b: number, a: number): boolean;
  /** The bolt's colour as `GetLightningColorR/G/B/A` read it — its row's until the script
   *  sets one. Null for a bolt that is gone. */
  lightningColor?(id: number): [number, number, number, number] | null;
  /** Find the sim unit a PRE-PLACED `CreateUnit` row refers to (7.22). Inside
   *  `CreateAllUnits()` we record the row and never spawn (the unit is already on the map,
   *  adopted from war3mapUnits.doo — Runtime.recordOnlySpawnFns), which used to leave the
   *  script's handle pointing at nothing. Every one of those units exists by the time the
   *  script runs (startMelee waits for them), so the handle can be bound to the real unit
   *  instead — which is the only reason `WaygateSetDestination(u, …)` on a gate built
   *  inside CreateAllUnits can work at all. Returns -1 when no match stands there. */
  findPlacedUnit?(typeId: string, x: number, y: number): number;
  // --- cameras + cinematics (7.24) ---
  /** Every camera MOVE lands here — `CameraSetupApply*`, `SetCameraField`, `PanCameraTo*`.
   *  One hook, because in WC3 they are all the same operation on the same single live
   *  camera: start each named field (and, optionally, the target position) blending from
   *  where it is now to a new value over a duration. Angles arrive in DEGREES, as the
   *  setters take them (see the radian asymmetry in natives/camera.ts). */
  applyCamera?(move: CameraMove): void;
  /** GetCameraField / CameraSetupGetField's live counterpart. Returns the field in the
   *  SETTER's units (degrees for the angle fields) — the native converts. */
  cameraField?(field: number): number;
  /** GetCameraTargetPosition{X,Y,Z} / GetCameraEyePosition{X,Y,Z}. */
  cameraTarget?(): { x: number; y: number; z: number };
  cameraEye?(): { x: number; y: number; z: number };
  /** GetCameraBoundMin/MaxX/Y — the rect the camera focus is confined to. */
  cameraBounds?(): JassRect;
  /** SetCameraBounds — MOVE that rect. Every World-Editor `main()` opens with one, stating
   *  the map's own playable area; a cinematic may narrow it and hand it back later. */
  setCameraBounds?(bounds: JassRect): void;
  /** GetCameraMargin(CAMERA_MARGIN_LEFT|RIGHT|TOP|BOTTOM) — how far inside the playable area
   *  the camera bounds sit. An engine constant, not a data field; see world/terrain.ts's
   *  CAMERA_MARGIN for where the numbers were read off. Blizzard.j widens the camera bounds
   *  by these to get `bj_mapInitialPlayableArea`, so it is also half of GetPlayableMapRect. */
  cameraMargin?(field: number): number;
  /** SetCameraTargetController(u, xoff, yoff, inheritOrientation) — the camera rides a
   *  unit. `unitId` < 0 releases it. */
  setCameraTargetUnit?(unitId: number, xOffset: number, yOffset: number, inheritOrientation: boolean): void;
  /** ResetToGameCamera(duration) — blend every field back to the default gameplay camera. */
  resetToGameCamera?(duration: number): void;
  /** StopCamera — freeze every in-flight camera blend where it stands. */
  stopCamera?(): void;
  /** SetCameraRotateMode(x, y, radiansToSweep, duration) — orbit a fixed point. */
  cameraRotateMode?(x: number, y: number, radians: number, duration: number): void;
  /** CameraSetTargetNoise / CameraSetSourceNoise (+ the …Ex variants) — the shake. */
  setCameraNoise?(source: boolean, magnitude: number, velocity: number, vertOnly: boolean): void;
  /** ShowInterface(flag, fadeDuration) — hide the HUD and slide the letterbox in. This is
   *  what "cinematic mode" LOOKS like (blizzard.j's own comment: "Hide interface UI
   *  (letterbox mode)"). */
  showInterface?(show: boolean, fadeDuration: number): void;
  /** EnableUserControl(false) — take the mouse and keyboard away from the player for the
   *  duration of a cinematic. */
  enableUserControl?(enable: boolean): void;
  /** EnableDawnDusk(false) / IsDawnDuskEnabled — freeze the day/night cycle so a cinematic
   *  plays under a constant light (CinematicModeExBJ saves the old value and restores it). */
  setDawnDusk?(enable: boolean): void;
  isDawnDuskEnabled?(): boolean;
  /** SetGameSpeed / GetGameSpeed — the common.j gamespeed index (2 = MAP_SPEED_NORMAL). */
  setGameSpeed?(speed: number): void;
  getGameSpeed?(): number;
  /** SetGameDifficulty / GetGameDifficulty — the common.j gamedifficulty index
   *  (MAP_DIFFICULTY_EASY 0 / NORMAL 1 / HARD 2 / INSANE 3). The campaign screen's own
   *  dropdown picks it, and campaign maps branch on it directly: Terror of the Tides asks
   *  `GetGameDifficulty() == MAP_DIFFICULTY_HARD` before it decides what to send at you. */
  setGameDifficulty?(difficulty: number): void;
  getGameDifficulty?(): number;
  /** `GetDefaultDifficulty` — the campaign SCREEN's own dropdown, which is not always the rung
   *  the match is running at. A different question from `getGameDifficulty`, and the difference
   *  is load-bearing: blizzard.j lowers the live one for a player who keeps losing
   *  (`CustomDefeatReduceDifficultyBJ`) and puts it back to THIS on the way out of the chapter
   *  — "Bump the difficulty back up to the default" — in both `CustomVictoryOkBJ` and
   *  `CustomDefeatQuitBJ`. Unimplemented, those two silently reset every campaign to Easy. */
  getDefaultDifficulty?(): number;
  /** IsFogEnabled / IsFogMaskEnabled — the LIVE state of the two fog-of-war switches, which
   *  CinematicModeExBJ saves before turning both off and restores when the cinematic ends. */
  isFogEnabled?(): boolean;
  isFogMaskEnabled?(): boolean;
  /** DisplayCineFilter(flag) — the full-screen fade. A cinefilter is configured over many
   *  calls (texture, blend mode, both colours, duration) and only COMMITTED here, so this
   *  hook takes the finished thing; null is DisplayCineFilter(false). */
  displayCineFilter?(filter: CineFilter | null): void;
  /** SetCinematicScene(...) — a unit "speaks": portrait + speaker name + subtitle for a
   *  duration. null is EndCinematicScene. */
  setCinematicScene?(scene: CinematicScene | null): void;
  /** PingMinimap / PingMinimapEx — flash a marker on `player`'s minimap for `duration` seconds.
   *  Addressed like `displayText`: a host is told whose screen the ping is for, and hands one
   *  for a player who is elsewhere on to that player (game/mapScreen.ts). */
  pingMinimap?(player: number, ping: MinimapPing): void;
  /** UnitAddIndicator / AddIndicator — blink a ring around a unit, in `r,g,b` (0–255) at `a`.
   *  blizzard.j's TransmissionFromUnitWithNameBJ calls it, WHITE, on whoever is speaking. */
  unitAddIndicator?(unitId: number, r: number, g: number, b: number, a: number): void;

  // --- issue #313: the natives common.j declares that had no implementation ---------------
  /** SetUnitAnimationByIndex — the model's Nth sequence, as the MDX lists them. */
  setUnitAnimationByIndex?(unitId: number, index: number): void;
  /** SetUnitAnimationWithRarity — the named clip, taking the RARE variant (true) or the common
   *  one (false) where the model has both. */
  setUnitAnimationWithRarity?(unitId: number, animation: string, rare: boolean): void;
  /** SetUnitLookAt / ResetUnitLookAt / SetUnitBlendTime — the picture's (RtsController). */
  setUnitLookAt?(unitId: number, bone: string, targetId: number, ox: number, oy: number, oz: number): void;
  resetUnitLookAt?(unitId: number): void;
  setUnitBlendTime?(unitId: number, seconds: number): void;
  /** UnitShareVision — this ONE unit's sight lent to (or taken back from) a player. */
  shareUnitVision?(unitId: number, player: number, share: boolean): void;
  /** UnitSuspendDecay — stop / restart the clock on a dead unit's body. */
  suspendDecay?(unitId: number, suspend: boolean): void;
  /** UnitSetConstructionProgress / UnitSetUpgradeProgress — 0..100. */
  setConstructionProgress?(unitId: number, percent: number): void;
  setUpgradeProgress?(unitId: number, percent: number): void;
  /** UnitIgnoreAlarm / UnitIgnoreAlarmToggled — no "under attack" warning for this unit. */
  setUnitIgnoreAlarm?(unitId: number, flag: boolean): boolean;
  unitIgnoresAlarm?(unitId: number): boolean;
  /** UnitAddSleepPerm / UnitCanSleepPerm — sleeps when unprovoked at ANY hour. */
  setUnitSleepPerm?(unitId: number, add: boolean): void;
  unitSleepPerm?(unitId: number): boolean;
  /** SetUnitRescuable / SetUnitRescueRange. */
  setUnitRescuable?(unitId: number, player: number, flag: boolean): void;
  setUnitRescueRange?(unitId: number, range: number): void;
  /** Set/GetUnitPropWindow — RADIANS; the getter answers the type's own window when no script
   *  has set one. undefined when the unit is gone. */
  setUnitPropWindow?(unitId: number, radians: number): void;
  getUnitPropWindow?(unitId: number): number | undefined;
  /** GetUnitDefaultPropWindow — UnitData `propWin`, DEGREES, by type. */
  unitTypePropWindow?(typeId: string): number | undefined;
  /** BlzGetUnitCollisionSize — the unit's pathing radius. */
  unitCollisionSize?(unitId: number): number | undefined;
  /** BlzIsUnitSelectable — false for a unit a click cannot pick (Locust). */
  isUnitSelectable?(unitId: number): boolean;
  /** BlzUnitCancelTimedLife / BlzUnitInterruptAttack. */
  cancelTimedLife?(unitId: number): void;
  interruptAttack?(unitId: number): void;
  /** UnitSetUsesAltIcon / SetAltMinimapIcon — the "special minimap icon". */
  setUnitAltIcon?(unitId: number, flag: boolean): void;
  setAltMinimapIcon?(path: string): void;
  /** IssueBuildOrder(ById) — a worker told to put up a structure of this type at (x, y),
   *  through the same gates a player's placement passes. */
  issueBuildOrder?(peonId: number, typeId: string, x: number, y: number): boolean;
  /** The sim ids of every unit a player owns (SetPlayerUnitsOwner). */
  unitsOwnedBy?(player: number): number[];
  /** Add…ToAllStock / Remove…FromAllStock — every shop that sells that kind of ware. */
  addToAllStock?(wareId: string, kind: "item" | "unit", count: number, max: number): void;
  removeFromAllStock?(wareId: string): void;
  /** ChooseRandomNPBuilding — a random neutral-passive building type ("" when none). */
  chooseRandomNPBuilding?(): string;
  /** SetTerrainPathable — `pathingType` is the common.j ConvertPathingType index, `pathable`
   *  the native's own flag (TRUE opens the cell). */
  setTerrainPathable?(x: number, y: number, pathingType: number, pathable: boolean): void;
  /** GetAbilityEffectById — one of an ability's models by `effecttype` index (0 EFFECT, 1 TARGET,
   *  2 CASTER, 3 SPECIAL, 4 AREA_EFFECT, 5 MISSILE, 6 LIGHTNING) and position in that field's
   *  list. "" when the row names none. */
  abilityArt?(abilityId: string, effectType: number, index: number): string;
  /** GetAbilitySoundById — `soundtype` 0 EFFECT, 1 EFFECT_LOOPED: the sound LABEL the row names. */
  abilitySound?(abilityId: string, soundType: number): string;
  /** The Blz ability button natives: which of an ability's three faces (the button itself, its
   *  "turn off" twin, the learn-skill page) and which of its fields. Levels are 0-based ranks. */
  abilityFace?(abilityId: string, face: "normal" | "activated" | "research", field: "tip" | "ubertip" | "icon" | "x" | "y", rank: number): string | number | undefined;
  setAbilityFace?(abilityId: string, face: "normal" | "activated" | "research", field: "tip" | "ubertip" | "icon" | "x" | "y", rank: number, value: string | number): void;
  /** BlzGet/SetItem… — ONE item's own words and art (its entity, not its type). */
  itemText?(itemId: number, field: "name" | "tooltip" | "description" | "ubertip" | "icon"): string | undefined;
  setItemText?(itemId: number, field: "name" | "tooltip" | "description" | "ubertip" | "icon", text: string): void;
  /** SetDoodadAnimation(Rect) — play a clip on the doodads of one type (0 = any) inside a circle
   *  or a rect. `nearestOnly` narrows a circle to the closest one. */
  setDoodadAnimation?(area: { x: number; y: number; radius: number } | { minx: number; miny: number; maxx: number; maxy: number }, doodadId: string, nearestOnly: boolean, animation: string, animRandom: boolean): void;
  /** EnableSelect / EnableDragSelect / EnablePreSelect — `state` is whether the player may do
   *  it at all, `ui` whether its indicator (circle, box, hover ring) is drawn. */
  enableSelection?(kind: "select" | "drag" | "preselect", state: boolean, ui: boolean): void;
  /** ForceUIKey / ForceUICancel — a key press on the local player's behalf ("Escape" for cancel). */
  forceUiKey?(key: string): void;
  /** Cheat — a single-player cheat code, as if typed. */
  cheat?(code: string): void;
  /** DoNotSaveReplay — this match leaves no replay file. */
  doNotSaveReplay?(): void;
  /** DisplayLoadDialog — put up the Load Game screen. */
  displayLoadDialog?(): void;
  /** SetPlayerOnScoreScreen — whether a player has a row on the score screen. */
  setPlayerOnScoreScreen?(player: number, flag: boolean): void;
  /** GetPlayerScore — one column of the live score table (`playerscore` index). */
  playerScore?(player: number, which: number): number | undefined;
  /** SetPlayerTaxRate — `rate` per cent of what `source` earns of a resource goes to `other`. */
  setPlayerTaxRate?(source: number, other: number, resource: number, rate: number): void;
  /** DisableRestartMission — grey the defeat dialog's Restart button. */
  disableRestartMission?(flag: boolean): void;
  /** SetReservedLocalHeroButtons — leave this many hero-icon slots empty at the top of the stack. */
  setReservedHeroButtons?(count: number): void;

  // --- the natives of 1.31 → 3.0 (natives/later.ts) ----------------------------------------
  /** BlzQueue…OrderById — the order starts at once and what the unit was doing comes back after
   *  it (SimWorld.interposeOrder). False when the order did not take, or the queue is full. */
  queueUnitOrder?(unitId: number, orderId: number, order: string, kind: "immediate" | "point" | "target", x: number, y: number, targetId: number): boolean;
  /** BlzGetUnitOrderCount — the order under way plus the ones queued behind it. */
  unitOrderCount?(unitId: number): number;
  /** BlzUnitClearOrders(u, onlyQueued) / BlzUnitForceStopOrder — drop the queue, and (unless
   *  `onlyQueued`) stop what the unit is doing as well. */
  clearUnitOrders?(unitId: number, onlyQueued: boolean): void;
  /** BlzGetUnitAnimationDuration(ByIndex) — seconds of the clip by name or by sequence index. */
  unitAnimationDuration?(unitId: number, animation: string | number): number;
  /** BlzDisplayChatMessage — a chat line shown as said by `player`. */
  displayChatMessage?(player: number, recipient: number, message: string): void;
  /** BlzGetLocalClientWidth/Height, BlzIsLocalClientActive, BlzGetLocale. */
  clientSize?(): { width: number; height: number };
  clientActive?(): boolean;
  localeName?(): string;
  /** BlzGetMouseFocusUnit — the sim id of the unit under the pointer, 0 for none. */
  mouseFocusUnit?(): number;
  /** BlzGetNumDoodads / BlzGetDoodad… — the map's placed doodads, by index. */
  doodadCount?(): number;
  doodadInfo?(index: number): { x: number; y: number; z: number; scale: number; yaw: number; id: string; variation: number } | undefined;
  setSingleDoodadAnimation?(index: number, animation: string, animRandom: boolean): void;
}

/** One camera move: the fields to blend and (optionally) where to pan the focus.
 *  `field` is the common.j camerafield index (0 TARGET_DISTANCE … 6 ZOFFSET); `value` is in
 *  the setter's units — DEGREES for ANGLE_OF_ATTACK / FIELD_OF_VIEW / ROLL / ROTATION. */
export interface CameraMove {
  fields: Array<{ field: number; value: number; duration: number }>;
  dest?: { x: number; y: number; duration: number };
}

/** A cinematic filter — the fade-to-black. WC3 draws a full-screen quad of `texture`,
 *  tinted from `start` to `end` (r/g/b/a, 0–255) over `duration` seconds, in `blendMode`
 *  (a common.j blendmode index; 2 = BLEND). blizzard.j's CinematicFadeBJ is nothing but
 *  a pair of these — fade OUT is alpha 0 → 255, fade IN is 255 → 0. */
export interface CineFilter {
  texture: string;
  blendMode: number;
  start: { r: number; g: number; b: number; a: number };
  end: { r: number; g: number; b: number; a: number };
  duration: number;
}

/** A cinematic scene — the transmission panel: an animated portrait of unit TYPE
 *  `portraitUnitId` (a rawcode; 0 = no portrait), the speaker's name in their player
 *  colour, and a line of subtitle, for `sceneDuration` seconds. */
export interface CinematicScene {
  portraitUnitId: string;
  playerColor: number;
  speaker: string;
  text: string;
  sceneDuration: number;
  voiceoverDuration: number;
}

/** A minimap ping. `extraEffects` is PingMinimapEx's flag — WC3's "flashy" ping (the
 *  bouncing arrow) rather than the plain expanding cross. */
export interface MinimapPing {
  x: number;
  y: number;
  duration: number;
  r: number;
  g: number;
  b: number;
  extraEffects: boolean;
}

/** A plain world-space rect (a `rect` handle's bounds). */
export interface JassRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Where a fog modifier applies — a rect or a centre+radius (common.j offers both). */
export type JassFogArea =
  | { kind: "rect"; minX: number; minY: number; maxX: number; maxY: number }
  | { kind: "circle"; x: number; y: number; radius: number };

/** Opaque handle store: integer ids → backing JS objects, with interning so
 *  stable references (players, enum constants like PLAYER_COLOR_RED) return the
 *  same id every time — which makes JASS `==` on them work by id equality. */
export class HandleTable {
  private nextId = 1;
  private table = new Map<number, unknown>();
  private interned = new Map<string, number>();

  alloc(obj: unknown): number {
    const id = this.nextId++;
    this.table.set(id, obj);
    return id;
  }
  get(id: number): unknown {
    return this.table.get(id);
  }
  free(id: number): void {
    this.table.delete(id);
  }
  intern(key: string, make: () => unknown): number {
    const existing = this.interned.get(key);
    if (existing !== undefined) return existing;
    const id = this.alloc(make());
    this.interned.set(key, id);
    return id;
  }
}

/** Thrown when `TriggerSleepAction` is reached somewhere it cannot park the caller —
 *  a condition, a boolexpr filter, a `ForGroup`/`ForForce` callback, or a function called
 *  from an expression. WC3 doesn't support a wait in those places either. We must not
 *  simply ignore it: blizzard.j's `PolledWait` loops until its timer drains, so a no-op
 *  wait would busy-loop to the iteration cap. Aborting that one callback is the safe
 *  answer — the interpreter catches this at the synchronous-call boundary (runSync). */
export class ThreadAbort {}

/** Thrown where the GAME kills the running thread outright — its op budget is spent, or it read
 *  a local that was never given a value (Interpreter `crash`). Nothing after it on that thread
 *  runs: not the rest of the function, not the caller, not the trigger's remaining actions. A
 *  ThreadAbort so that every boundary that already lets one pass lets this one pass too; the
 *  difference is that it also crosses a call made from an EXPRESSION (runSync), which is the
 *  same thread in the game, where a plain abort stops at it. */
export class ThreadCrash extends ThreadAbort {
  constructor(readonly why: string) {
    super();
  }
}

/** A boxed JASS array (fixed 8192 slots in the real engine — JASS_MAX_ARRAY_SIZE).
 *  Sparse map + a per-type default so unset slots read as 0/0.0/false/null. */
export class JassArray {
  private data = new Map<number, JassValue>();
  /** The default an unset slot reads as is the element TYPE's (`defaultForType`), worked out
   *  from the type rather than kept as a closure — a saved game writes an array down as its
   *  type and its slots (docs/save-games.md), and a closure is not something it can write. */
  constructor(public readonly elemType: string) {}
  get(i: number): JassValue {
    return this.data.get(i) ?? defaultForType(this.elemType);
  }
  set(i: number, v: JassValue): void {
    this.data.set(i, coerceTo(this.elemType, v));
  }
  /** What is written in slot `i`, undefined when nothing is — and the way to put that back. */
  written(i: number): JassValue | undefined {
    return this.data.get(i);
  }
  restore(i: number, v: JassValue | undefined): void {
    if (v === undefined) this.data.delete(i);
    else this.data.set(i, v);
  }
}

/** mulberry32 — a tiny deterministic PRNG. JASS GetRandomInt/Real must be
 *  reproducible for replays / server-authoritative sync, so we never use
 *  Math.random(). Seed is fixed unless the host overrides it.
 *
 *  Its position is a FIELD rather than a closure's hidden variable: a saved game writes the
 *  runtime down field by field (docs/save-games.md), and a stream it could not see would come
 *  back rewound to its seed. */
export class Mulberry32 {
  constructor(private a: number) {
    this.a = a >>> 0;
  }
  next(): number {
    this.a |= 0;
    this.a = (this.a + 0x6d2b79f5) | 0;
    let t = Math.imul(this.a ^ (this.a >>> 15), 1 | this.a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

export class Runtime {
  readonly handles = new HandleTable();
  readonly setup: MapSetup = {
    mapName: "",
    mapDescription: "",
    numPlayers: 0,
    numTeams: 0,
    placement: 0,
    startLocations: new Map(),
    players: new Map(),
  };
  /** Global variables (name → value) and arrays (name → JassArray). */
  readonly globals = new Map<string, JassValue>();
  /**
   * The blows being handed to the script's damage events RIGHT NOW (Interpreter.fireDamagePhase),
   * innermost last — a handler that deals damage raises another. The natives read and rewrite the
   * top one: `GetEventDamage` ("calling GetEventDamage after you set it with this function will
   * return the value you set" — jassbot), `BlzSetEventDamage`, and the attack/damage/weapon type
   * getters and setters. The shape is the sim's `DamageBlow`, stated here structurally.
   */
  readonly damageStack: Array<{ phase: "damaging" | "damaged"; blow: { amount: number; attackType: string; damageType: number; weaponSound: string; isAttack?: boolean } }> = [];
  readonly globalArrays = new Map<string, JassArray>();
  /** The DECLARED type of each scalar global. A value does not carry it: blizzard.j and every
   *  editor-written `InitGlobals` assign integer literals to real globals (`set udg_X=0`), so a
   *  real variable routinely holds an int. `TriggerRegisterVariableEvent` asks this. */
  readonly globalTypes = new Map<string, string>();
  /** Scalar globals at least one `TriggerRegisterVariableEvent` watches — the cheap test every
   *  write makes before anything else (see `assignGlobal`). Never shrinks: a stale name costs
   *  one lookup that finds no registration. */
  readonly watchedGlobals = new Set<string>();
  /** Set by the interpreter: a WATCHED global has just been written (natives/events.ts). */
  onWatchedGlobal?: (name: string, before: JassValue, after: JassValue) => void;

  /** Write a scalar global — the one door for it, so the JASS `set` and a Lua map's `_G` write
   *  (src/compat/lua/host.ts) raise the variable event alike. */
  assignGlobal(name: string, value: JassValue): void {
    value = coerceTo(this.globalTypes.get(name), value);
    const before = this.globals.get(name);
    this.globals.set(name, value);
    if (this.watchedGlobals.has(name)) this.onWatchedGlobal?.(name, before ?? value, value);
  }
  /**
   * Functions a HOST LANGUAGE has put into this runtime — today, a Lua map's own functions
   * (src/compat/lua/). They are named and called exactly like a JASS one, so everything that
   * already takes a `code` value takes one of these without knowing: a trigger action, a
   * boolexpr, a timer handler, a `ForGroup` callback.
   *
   * Two entry points because the interpreter has two: `call` for the places JavaScript cannot
   * suspend (a condition, a filter, an enum callback) and `run` for a THREAD, where a wait may
   * park it. `run` yields seconds exactly as a JASS generator does — see Interpreter's
   * ThreadGen — which is what lets a Lua trigger action sleep.
   */
  readonly hostFunctions = new Map<string, HostFunction>();

  /** User functions and engine natives, by name. */
  readonly functions = new Map<string, FunctionDecl>();
  readonly natives = new Map<string, (ctx: NativeCtx, args: JassValue[]) => JassValue>();
  /** A native's declared return type (from common.j) — so an unimplemented native
   *  can still return a correctly-typed default instead of undefined. */
  readonly nativeReturns = new Map<string, string>();
  /** How many parameters a native declares. JASS always passes them all; a LUA script may leave
   *  the last ones out, and the bridge fills them in from this (compat/lua/host.ts). */
  readonly nativeArity = new Map<string, number>();
  private warned = new Set<string>();

  /** Event-response stack (thread-local in the real engine): each fired trigger
   *  pushes a frame so GetTriggerUnit/GetEnteringUnit/… read the current event. */
  readonly eventStack: Array<Map<string, JassValue>> = [];

  /** Event→trigger registrations (TriggerRegister*Event) the dispatcher scans when
   *  the sim raises an event, and the live timers advanceTime() pumps. */
  readonly triggerRegs: TriggerReg[] = [];
  /**
   * `triggerRegs` SORTED INTO BUCKETS, so a dispatch walks the registrations that could match
   * its event and not every registration the map ever made.
   *
   * The list is flat because that is what a registration is, and a melee map has a few dozen
   * of them. A custom map does not: Bleach vs One Piece registers **8,085** (607 triggers on
   * "a unit of player N does X", twelve players each) and runs ~200 timers, forty of them on a
   * 0.02–0.05 s period. Every timer expiry scanned all 8,085 for its own handle and every unit
   * event COPIED all 8,085 before testing them — ten million comparisons a second for a map
   * that was standing still, and the single biggest line in its profile (`expireTimer`).
   *
   * A bucket is a PRE-FILTER and never the test: each dispatcher still asks its own predicate
   * of every reg it is handed, so the only thing a bucket can do wrong is leave a reg out —
   * which is why the key is taken off nothing but the registration's own, immutable `kind` and
   * params (`regKeys`). Order is registration order within a bucket and across merged ones
   * (`pos`), because triggers on one event fire in the order they were registered.
   *
   * It is a CACHE of `triggerRegs` (transient in game/save/classes.ts): rebuilt lazily after
   * `addTriggerReg` / `dropTriggerRegs` bump `regVersion`, and a rebuilt bucket is a NEW array,
   * so a dispatch iterating one is iterating a snapshot — an action may register or destroy
   * triggers mid-dispatch, which is what the old `[...triggerRegs]` copies were for.
   */
  private regIndex: { ver: number; len: number; buckets: Map<string, TriggerReg[]>; merged: Map<string, TriggerReg[]>; pos: Map<TriggerReg, number> } | null = null;
  private regVersion = 0;

  /** Record an event registration (every `TriggerRegister*` native ends here). */
  addTriggerReg(reg: TriggerReg): void {
    this.triggerRegs.push(reg);
    this.regVersion++;
  }

  /** Drop every registration of a trigger — `DestroyTrigger`, so the dispatcher stops handing
   *  out a dead trigger's events. */
  dropTriggerRegs(trigId: number): void {
    const regs = this.triggerRegs;
    let kept = 0;
    for (let i = 0; i < regs.length; i++) if (regs[i].trigId !== trigId) regs[kept++] = regs[i];
    if (kept === regs.length) return;
    regs.length = kept;
    this.regVersion++;
  }

  /**
   * End the timers a trigger made for itself (`TimerObj.ownerTrig`) — the other half of
   * `DestroyTrigger`.
   *
   * `TriggerRegisterTimerEvent` is how a map gives a trigger a clock of its own, and a map that
   * builds its spells out of throwaway triggers does it constantly: DotA makes one trigger per
   * Tombstone zombie, per Decay'd hero, per projectile, each with a periodic time event, and
   * destroys the trigger when the spell is over. The registration went with the trigger; the
   * TIMER did not — nothing held its handle, so nothing could ever stop it, and it went on
   * running, re-arming and looking up its (now empty) registrations every period for the rest
   * of the match. The list only grew, and every sim step walks all of it.
   */
  dropOwnedTimers(trigId: number): void {
    const timers = this.timers;
    let kept = 0;
    for (let i = 0; i < timers.length; i++) {
      const t = timers[i];
      if (t.ownerTrig === trigId) {
        t.running = false; // the pump may be holding it in this step's `due` list
        this.handles.free(t.handleId);
      } else timers[kept++] = t;
    }
    timers.length = kept;
  }

  /** The buckets were built from a list that has since been REPLACED wholesale (a loaded save
   *  writes the saved registrations into `triggerRegs` without going through the two doors). */
  invalidateTriggerRegs(): void {
    this.regVersion++;
  }

  /** The buckets a registration is filed under: its `kind`, and — for the three kinds a busy map
   *  registers by the thousand — the one param every dispatch of it names first. */
  private regKeys(reg: TriggerReg): string[] {
    if (reg.kind === "unitEvent" || reg.kind === "playerUnitEvent") return [reg.kind, `${reg.kind}#${this.enumIndex(reg.params[1] ?? JNULL)}`];
    if (reg.kind === "timerExpire") return [reg.kind, `timerExpire#${reg.params[0]?.k === "handle" ? reg.params[0].h : 0}`];
    return [reg.kind];
  }

  /**
   * The registrations filed under `keys`, in registration order: a kind ("playerChat"), a unit
   * event of one index (`unitEvent#${EVENT_UNIT_DEATH}`, `playerUnitEvent#${…}`), a timer's
   * (`timerExpire#${handleId}`). Never mutate the array — it is the cache.
   */
  regsFor(...keys: string[]): readonly TriggerReg[] {
    let ix = this.regIndex;
    if (!ix || ix.ver !== this.regVersion || ix.len !== this.triggerRegs.length) {
      ix = { ver: this.regVersion, len: this.triggerRegs.length, buckets: new Map(), merged: new Map(), pos: new Map() };
      for (let i = 0; i < this.triggerRegs.length; i++) {
        const reg = this.triggerRegs[i];
        ix.pos.set(reg, i);
        for (const key of this.regKeys(reg)) {
          const b = ix.buckets.get(key);
          if (b) b.push(reg);
          else ix.buckets.set(key, [reg]);
        }
      }
      this.regIndex = ix;
    }
    if (keys.length === 1) return ix.buckets.get(keys[0]) ?? NO_REGS;
    const name = keys.join("|");
    let out = ix.merged.get(name);
    if (!out) {
      out = [];
      for (const key of keys) { const b = ix.buckets.get(key); if (b) out.push(...b); }
      const pos = ix.pos;
      out.sort((a, b) => pos.get(a)! - pos.get(b)!);
      ix.merged.set(name, out);
    }
    return out;
  }

  readonly timers: TimerObj[] = [];
  /** How many region edits the match has made — each one's RegionObj.version. */
  regionEdits = 0;
  /** While Interpreter.advanceTime is expiring timers, the timers a callback (or a timer-expire
   *  trigger) STARTED with a timeout of 0 — they join that same pump instead of waiting a step
   *  (Hive "Game & Editor — Facts Megathread" fact 11). `null` outside the pump, which is the
   *  only state a save can see. */
  zeroStarts: TimerObj[] | null = null;
  /** The sim ids of the units whose ISSUED-order event is being dispatched right now
   *  (Interpreter.pumpOrderEvents), innermost last — empty between events, which is the only
   *  state a save can see. A plain `stop` given to one of them is not an order (fact 43,
   *  natives/orderTarget.ts `issueScriptOrder`). */
  orderEventUnits: number[] = [];
  /** Live floating text tags (CreateTextTag). The renderer polls this list; dead
   *  entries (DestroyTextTag) are flagged so it can drop them. */
  readonly textTags: TextTagObj[] = [];
  /** Live dialogs (DialogCreate) and leaderboards (CreateLeaderboard) — polled by the
   *  UI the same way, for the same reason: a script configures one over several calls
   *  (message, then buttons, then DialogDisplay), so there is no single moment to push. */
  readonly dialogs: DialogObj[] = [];
  readonly leaderboards: LeaderboardObj[] = [];
  /** Live quests (CreateQuest) — the F9 log's contents, in creation order, which is the
   *  order the log lists them in. Polled by the UI via `questsRevision`. */
  readonly quests: QuestObj[] = [];
  /** Bumped by EVERY quest/quest-item mutation (and by ForceQuestDialogUpdate, whose whole
   *  job is to bump it with nothing else changed), so an open F9 dialog knows to rebuild. */
  questsRevision = 0;
  /** Bumped by FlashQuestDialogButton — the HUD's Quests button glows until it is pressed.
   *  A counter rather than a flag so the UI can tell a NEW flash from one it already saw. */
  questFlashes = 0;
  /** Live `multiboard`s (CreateMultiboard) — the grid scoreboard (7.22). */
  readonly multiboards: MultiboardObj[] = [];
  /** MultiboardSuppressDisplay(true) — hides EVERY multiboard, present and future,
   *  without clearing any `displayed` flag. Skibi's Castle TD toggles it around its
   *  cinematics (MultiboardAllowDisplayBJ). A global switch, so it lives here. */
  multiboardSuppressed = false;
  /** `SetCreepCampFilterState`'s answer. Here and not in a closure, so a saved game has it. */
  creepCampFilter = true;
  /** The other players' copies of the boards above, where this machine hosts them. */
  readonly screens = new SeatScreens();
  /** Live `timerdialog`s (CreateTimerDialog) — the countdown windows (7.21). Polled by the
   *  UI like the boards above, but for a second reason as well: a timer dialog's *time* is
   *  never pushed, it is read live off the timer it is bound to, every frame. */
  readonly timerDialogs: TimerDialogObj[] = [];
  /**
   * True while the map's `main()` runs — MAP INITIALIZATION, which in the real client happens
   * during the load, before the game exists. A request there to SHOW a timer window, a
   * multiboard or a leaderboard is dropped: the object is made and keeps every setting, it is
   * just not on screen, and a later Display call (from a trigger that runs in the game) is what
   * puts it up. That is the community's standing rule for all three ("elapsed game time 0.00",
   * never Map Initialization — hiveworkshop threads 104417, 226164) and what the real 1.30.4
   * client does with (4)Monolith, whose Init Variables trigger `CreateTimerDialogBJ`s its
   * "Monolith Disruption" window at init: no window until a shard is first disrupted.
   * A DIALOG shown there is dropped the same way (`DialogDisplay`): "inside main the game
   * hasn't started", so a dialog or multiboard shown there does not appear while creating one
   * works — Hive "Game & Editor — Facts Megathread" fact 13, measured on Reforged 3.0.x. It is
   * about the call happening while `main` is still running, so a Map Initialization trigger
   * (run FROM main by RunInitializationTriggers) is caught, and one that sleeps past the end of
   * main is not.
   */
  mapInitializing = false;
  /**
   * True from the script's load until `main()` starts — the global initialisers and `config()`,
   * which run in the LOBBY in the real client. A message printed there (`DisplayTextToPlayer`
   * and its family) reaches no screen: Hive "Game & Editor — Facts Megathread" fact 13, measured
   * on Reforged 3.0.x. Set only by the map door (`loadMapScript`, through `buildInterpreter`'s
   * `holdTextUntilMain`), so a headless run that calls functions directly still prints.
   */
  beforeMain = false;
  /** Live `sound` handles (7.20). The engine walks these each frame for the two things it
   *  can only do over time: keep an `AttachSoundToUnit`'d sound on its (moving) unit, and
   *  reap a `KillSoundWhenDone` handle once its clip has finished. */
  readonly sounds: SoundObj[] = [];
  /** The cine filter — the full-screen fade (7.24). There is exactly ONE in WC3, and it is
   *  configured across seven natives (texture, blend mode, both colours, duration) before
   *  `DisplayCineFilter(true)` commits it, so it lives here as one mutable object rather
   *  than as a handle. See natives/cinematic.ts. */
  readonly cineFilter: CineFilter & { displayed: boolean } = {
    texture: "",
    blendMode: 2, // BLEND_MODE_BLEND
    start: { r: 255, g: 255, b: 255, a: 255 },
    end: { r: 255, g: 255, b: 255, a: 255 },
    duration: 0,
    displayed: false,
  };
  /** PlayerSetLeaderboard — which board each player sees (player index → handle id).
   *  A leaderboard is only on screen for the players it was assigned to. */
  readonly playerBoards = new Map<number, number>();
  /** The strings `Preload` has buffered for the next `PreloadGenEnd`, and the game time of the
   *  last `PreloadGenStart` (natives/preload.ts). */
  readonly preloadBuffer: string[] = [];
  preloadGenStart = 0;
  /** Inside a `Preloader` running a file back — its own `Preload` lines are not buffered. */
  preloaderDepth = 0;
  /** Run a preload file that holds a block of Lua — set by a Lua map's front end, null on a JASS
   *  map (compat/lua/preloadLua.ts). Answers false for a file that is plain JASS. */
  runLuaPreload: ((path: string, text: string) => boolean) | null = null;
  /** Seconds of game time elapsed (advanced from the sim tick). */
  gameTime = 0;
  /** BlzSendSyncData messages on their way, in send order: each is delivered as a `playerSync`
   *  event once `gameTime` reaches `at` (Interpreter.deliverSyncData). Saved with the VM, so a
   *  message in flight at a save still lands after the load. */
  readonly syncQueue: { at: number; sender: number; prefix: string; data: string }[] = [];

  /** Units the script has created (CreateUnit), in creation order. */
  readonly units: JassUnit[] = [];
  /** Open game caches, by the FILE name the script asked for (lower-cased). One object per
   *  file for the whole session, because a chapter opens its cache several times and every one
   *  of those has to be the same cache — see natives/gamecache.ts. */
  readonly gameCaches = new Map<string, GameCacheObj>();

  /** war3map.wts trigger-string table (id → text). The compiled script refers to
   *  authored strings by placeholder ("TRIGSTR_019"); resolveTrigStr swaps them in. */
  readonly trigStrings = new Map<number, string>();

  /** A stable JASS `unit` handle for one of our SIM units (sim id → handle id), so
   *  the live event pump can hand a trigger a usable GetTriggerUnit/GetEnteringUnit.
   *  Interned so the same sim unit is always the same handle (JASS `==` works). */
  private readonly simUnitHandles = new Map<number, number>();

  /** The same, for ITEM entities (sim item id → `item` handle id) — see itemForSim. */
  private readonly simItemHandles = new Map<number, number>();

  /** The selected game type (common.j ConvertGameType index): 1 = MELEE,
   *  4 = USE_MAP_SETTINGS (custom). Drives blizzard.j InitGenericPlayerSlots and
   *  GetGameTypeSelected — the host sets it from the map's melee flag. */
  gameType = 4;

  /** The playercolor index a NEUTRAL slot (12–15) is born with — what
   *  `GetPlayerColor(Player(PLAYER_NEUTRAL_AGGRESSIVE))` answers, which UndeadX05 hands to
   *  `SetPlayerColorBJ` so Garithos' sleeping guards wear the creeps' colour. In the game
   *  that colour is the BLACK swatch after the player palette, and its index is the
   *  install's: 12 on the 2003 table, 24 on 1.30.4's (render/teamColor.ts
   *  `neutralTeamColor`; the host sets this through `HeadlessOptions.neutralColor`). A
   *  neutral slot's own index is not a colour at all on the wide table — 12 there is maroon. */
  neutralPlayerColor: number = PlayerSlot.NeutralHostile;
  /** What the `Blz…` natives count FROM — 1 or 0 — for BOTH of the indices they take: a weapon
   *  (`weaponIndex − this` is the weapon slot) and an ability LEVEL (`level − this` is the rank,
   *  0-based). One patch moved both: "in 1.30 or lower, the function is 1-indexed, but in 1.31
   *  and newer, it is 0-indexed" (hiveworkshop 319334, weapons), and 1.31's `BlzSetAbility…`
   *  family "require 0-indexed levels instead of 1-indexed" (hiveworkshop 316163). 1 is our own 1.30.4's answer; a map saved by a 1.31+
   *  editor was only ever run on a 1.31+ client, so the map door sets 0 for it
   *  (MapFormatProfile.blzIndexBase). A plain number, so no native imports `src/compat/`. */
  blzIndexBase = 1;

  /** Which slot the human at THIS MACHINE is playing. The lobby's user slot isn't always 0,
   *  so the host sets this with applyLobby. */
  localPlayer = 0;

  /**
   * Which player the interpreter is currently evaluating FOR — what `GetLocalPlayer` answers.
   * `null` means "this machine's own seat", i.e. `localPlayer`.
   *
   * The distinction exists because the interpreter runs ONCE. Today that is harmless: every
   * client boots the map and runs `config()`/`main()` itself, so each machine's runtime really
   * does have its own local player and `GetLocalPlayer` is already right. Phase E is what
   * breaks it — one host runs the script and ships snapshots to N clients, at which point
   * "local" on the authority means the host, and a script asking `GetLocalPlayer()` would get
   * the host's answer for everybody.
   *
   * What makes that tractable is a contract Blizzard states in their own source. Every one of
   * the 72 `GetLocalPlayer` sites in `Scripts\Blizzard.j` guards a block carrying the comment
   * "Use only local code (no net traffic) within this block to avoid desyncs" — camera, text,
   * sound, timer dialogs, cinematic. **A `GetLocalPlayer` gate is presentation-only by
   * contract.** That is why our natives can intercept the `…ForPlayer` wrappers at the wrapper
   * (taking the player argument and routing to a per-player hook) instead of evaluating the
   * gate at all — see natives/sound.ts, natives/timerdialog.ts, natives/camera.ts.
   *
   * The exposure that remains is a MAP script calling `GetLocalPlayer` directly. For those,
   * Phase E evaluates per recipient inside `forAudience`.
   */
  audience: number | null = null;

  /**
   * The WATCHERS: player numbers that hold no seat and only observe the match — this machine
   * when it got up to watch, and a LAN game's Observers bench (`LobbyInfo.watchers`).
   *
   * In WC3 an observer IS a slot (`PLAYER_STATE_OBSERVER`), so a map's own audience code
   * reaches it for free: it is in `bj_FORCE_ALL_PLAYERS`, and a `for i = 0 to 11` loop over
   * `DisplayTimedTextToPlayer(Player(i), …)` prints to it with everybody else. Ours sits one
   * past the last slot, in no force and in no such loop, so a map that announces through
   * either — DotA prints every kill through `IsPlayerInForce(GetLocalPlayer(), force)` and
   * its "team is OWNING" line seat by seat — told a watcher nothing at all.
   *
   * One rule stands in for the slot it does not have: **a watcher is in the audience of
   * anything addressed to MORE THAN ONE player.** A force that has EVER held two counts it as a member
   * (`IsPlayerInForce`, natives/forces.ts), and a line handed to a second seat in the same
   * instant is handed to it once (`watcherEcho`). What is said to ONE player — an error, a
   * reply to their own command, `GetForceOfPlayer(p)` — stays theirs.
   */
  watchers = new Set<number>();
  /** `SetIntegerGameState` / `GetIntegerGameState`, by igamestate index (natives/melee.ts). */
  readonly integerGameState = new Map<number, number>();
  /** The lines `DisplayTextToPlayer` handed out this instant, and to whom (see `watchers`). */
  private echoAt = -1;
  private readonly echoSeen = new Map<string, { first: number; told: boolean }>();
  /** …and those a watcher was handed BY NAME this instant, as `player:line`: its own pass of a
   *  `if IsPlayerInForce(GetLocalPlayer(), f)` block. Never echoed to it as well. */
  private readonly echoDirect = new Set<string>();

  /**
   * A line was just addressed to `player`. Answers the watchers who should be shown it too:
   * all of them, the first time the SAME line reaches a SECOND seat in one game instant, and
   * nobody otherwise — so a ten-seat loop is read once and a private line not at all.
   *
   * A watcher at THIS machine has already read a line said through `GetLocalPlayer`: the block ran
   * for it first, then once more for each seat with a person in it (`viewers`), and it is those
   * passes that arrive here as a second seat. Echoed regardless, it printed every such line twice.
   */
  watcherEcho(player: number, msg: string): Iterable<number> {
    if (this.watchers.size === 0) return [];
    if (this.gameTime !== this.echoAt) {
      this.echoAt = this.gameTime;
      this.echoSeen.clear();
      this.echoDirect.clear();
    }
    if (this.watchers.has(player)) {
      this.echoDirect.add(`${player}:${msg}`);
      return [];
    }
    const seen = this.echoSeen.get(msg);
    if (!seen) {
      this.echoSeen.set(msg, { first: player, told: false });
      return [];
    }
    if (seen.told || seen.first === player) return [];
    seen.told = true;
    return [...this.watchers].filter((w) => !this.echoDirect.has(`${w}:${msg}`));
  }

  /** What `GetLocalPlayer` resolves to right now. */
  get localViewer(): number {
    return this.audience ?? this.localPlayer;
  }

  /** Evaluate `fn` as though the human at the keyboard were `player`. Restores the previous
   *  audience even if `fn` throws, so a trigger error cannot leave the runtime answering
   *  `GetLocalPlayer` as somebody else for the rest of the match. */
  forAudience<T>(player: number, fn: () => T): T {
    const prev = this.audience;
    this.audience = player;
    try {
      return fn();
    } finally {
      this.audience = prev;
    }
  }

  /**
   * Every slot that has a SCREEN — the recipients of anything the script broadcasts
   * (docs/multiplayer.md Phase E item 7).
   *
   * Playing and USER-controlled. A computer slot is deliberately excluded even though a host
   * simulates it exactly like a human: the audience is "who is watching", and a message shown
   * to nobody is not a message. That is a different question from `Viewpoint`'s seating, which
   * DOES include computers because a computer needs fog for its acquisition gate — the two
   * lists disagree on purpose, and merging them would either give an AI a chat log or take a
   * human's fog away.
   *
   * Sorted, because a broadcast that arrives in slot order on one host and hash order on
   * another is a replay that does not reproduce.
   */
  viewers(): number[] {
    const out: number[] = [];
    for (const p of this.setup.players.values()) {
      if (p.slotState === 1 && p.controller === MAP_CONTROL.USER) out.push(p.index);
    }
    return out.sort((a, b) => a - b);
  }

  /** Whose passes of a `GetLocalPlayer` block follow ours: everybody else with a screen, and first
   *  the people on a LAN game's Observers bench, whose machines take our word for what the script
   *  draws like any other. First, because a line handed to a second seat is echoed to the watchers
   *  who were not told it by name (`watcherEcho`). */
  othersWatching(): number[] {
    const bench = [...this.watchers].filter((p) => this.screens.remote.has(p));
    return [...bench, ...this.viewers()].filter((p, i, all) => p !== this.localPlayer && all.indexOf(p) === i);
  }

  /**
   * Deliver one broadcast once per recipient, each evaluated AS that recipient.
   *
   * The `forAudience` wrapper is the point rather than the loop. A per-recipient delivery
   * boundary has one invariant — while we are delivering to `p`, the runtime's answer to
   * `GetLocalPlayer` must BE `p` — and the whole reason `audience` exists is that on a host
   * "local" otherwise means the host for everybody. Leaving the hook to be called with a
   * recipient the runtime privately disagrees with is exactly the desync class Phase D item 6
   * built this for, and it costs one line to make impossible.
   *
   * Falls back to the host's own seat when the lobby has seated nobody — a headless corpus run
   * and every single-player boot, where `viewers()` is legitimately empty and the message must
   * still land somewhere.
   */
  broadcast(fn: (recipient: number) => void): void {
    // Inside a `GetLocalPlayer` block "everyone" is the one machine running it.
    if (this.presentationOnly && this.audience !== null) return fn(this.audience);
    if (this.ownPass) return this.forAudience(this.localPlayer, () => fn(this.localPlayer));
    const seats = this.viewers();
    if (seats.length === 0) {
      this.forAudience(this.localPlayer, () => fn(this.localPlayer));
      return;
    }
    for (const p of seats) this.forAudience(p, () => fn(p));
  }

  /** Functions whose `CreateUnit` calls must be RECORDED, not spawned (7.3). The map's
   *  pre-placed units are already on the map — the viewer renders war3mapUnits.doo and
   *  the engine adopts those widgets — so re-running the script's CreateAllUnits would
   *  double every creep, shop and mine. The gate is scoped to the CALL (spawnDepth,
   *  bumped in Interpreter.callUserG), not to main(): the melee-init trigger runs inside
   *  main() too, and MeleeStartingUnits' town hall and workers must spawn for real. */
  readonly recordOnlySpawnFns = new Set(["CreateAllUnits"]);
  spawnDepth = 0;
  get spawnSuppressed(): boolean {
    return this.spawnDepth > 0;
  }

  /**
   * The MAP FLAGS — `SetMapFlag` / `IsMapFlagSet` (issue #296). common.j numbers every `mapflag`
   * as a power of two (`MAP_FOG_HIDE_TERRAIN = ConvertMapFlag(1)` … `MAP_RANDOM_HERO =
   * ConvertMapFlag(8192*16)`), so the set is one bitfield and a flag's enum index IS its bit.
   *
   * Seeded with the LOBBY's options before config() runs (`loadMapScript`'s `mapFlags`,
   * net/advancedOptions.ts `mapFlagsOf`), written by the script's own `SetMapFlag`, and read by
   * Blizzard.j: the four `MeleeStartingUnits<Race>` open on `IsMapFlagSet(MAP_RANDOM_HERO)` and
   * `MeleeDefeatDialogBJ` offers "Continue Observing" on `MAP_OBSERVERS_ON_DEATH`. The native
   * used to answer false to everything, so ticking Random Hero gave nobody a hero. A plain
   * number field: it is match state and a saved game keeps it (docs/save-games.md).
   */
  mapFlags = 0;

  /** SetPlayerTechMaxAllowed / GetPlayerTechMaxAllowed — "player:tech" → cap. The SCRIPT's own
   *  copy, so that `ReducePlayerTechMaxAllowed` (which reads the cap back before lowering it)
   *  sees what it wrote; the cap that decides anything is the one the same native hands the sim
   *  (`setPlayerTechMaxAllowed` → TechState). Between them they carry MeleeStartingHeroLimit's
   *  3-hero + 1-per-type caps, which is the whole of WC3's hero limit — see TechState.heroLimit.
   *  -1 means "no limit", as in WC3. */
  readonly techMaxAllowed = new Map<string, number>();

  /**
   * Tables a native MODULE keeps for this runtime — the one handle each map destructable was
   * given, the one handle each ability instance was given — so that a second ask returns the
   * SAME handle and JASS `==` holds between them. They used to be module-level WeakMaps keyed on
   * the runtime, which a saved game cannot see (docs/save-games.md): loaded, every destructable
   * a map had already looked at would be handed a NEW handle, and `gg_dest_*` would stop being
   * equal to what `EnumDestructablesInRect` hands a filter.
   */
  private readonly nativeTables = new Map<string, Map<string | number, unknown>>();
  nativeTable<K extends string | number, V>(name: string): Map<K, V> {
    let t = this.nativeTables.get(name);
    if (!t) this.nativeTables.set(name, (t = new Map()));
    return t as Map<K, V>;
  }

  /** The seeded RNG behind GetRandomInt/Real. Indirected through `rng` so SetRandomSeed can
   *  really re-seed it: blizzard.j's CinematicModeExBJ fixes the seed to 0 for the duration
   *  of a cinematic ("so that cinematics play consistently") and restores the old stream
   *  afterwards — a no-op SetRandomSeed silently breaks that contract, and Monolith's own
   *  comment calls it out ("the random seed is fixed while cinematic mode is on, so it's
   *  important to [place the random shards] after we turn it off"). */
  private rng: Mulberry32;
  readonly random = (): number => this.rng.next();
  /** `GetRandomInt`'s roll, and `math.random`'s: `lo` up to `hi`, or, with the bounds the wrong
   *  way round, `lo` up to as far ABOVE it as `hi` is below (natives/index.ts has the source). */
  randomInt(lo: number, hi: number): number {
    return lo + Math.floor(this.random() * (Math.abs(hi - lo) + 1));
  }
  /**
   * How many times `GetLocalPlayer` has been answered. Not a statistic — a PROBE. The
   * interpreter snapshots it around an `if`'s conditions and compares; a change means that
   * statement's branch depends on who is watching, and must therefore be evaluated once per
   * recipient (docs/multiplayer.md Phase E item 7b).
   *
   * A counter rather than a flag because probes nest: an `if` inside an `if` takes its own
   * before/after pair, and a flag one of them cleared would blind the other.
   */
  localViewerReads = 0;

  /**
   * We are re-running a `GetLocalPlayer`-gated block for a recipient who is NOT this machine,
   * and world writes are refused for the duration (item 7b).
   *
   * **The developer chose this shape over the two obvious ones.** Refusing writes in EVERY pass
   * would change behaviour for maps that work today; allowing them in every pass would apply a
   * write N times and corrupt the authority's world silently — worse than the desync real WC3
   * gives such a map, because it is one-sided and quiet. Instead the HOST's own pass runs
   * exactly as it always has, and only the extra passes are muzzled. World behaviour is
   * therefore identical to before this item: a write inside a gate happens exactly once, never
   * N times, and never zero times where it happens today.
   */
  presentationOnly = false;

  /**
   * …and the other half of that: we are in THIS machine's own pass of such a block, whose body is
   * addressed to the player sitting here and to nobody else. World writes run as they always do;
   * what it puts on screen — a line of text, a board's cell — must not be sent to the others, who
   * get a pass each (seatScreens.ts, `broadcast`).
   */
  ownPass = false;

  /** A LUA map's answer to "does what the script is doing now depend on who is watching?"
   *  (compat/lua/localFlow.ts). A Lua block is not re-run for each player, so this is as near as
   *  can be known to what `ownPass` says for JASS. Null for a JASS map. */
  askerRunning: (() => boolean) | null = null;
  /** …and where in the script that is, as a name for the place. */
  scriptPlace: (() => string) | null = null;

  /**
   * The script's variables that hold something different on another player's machine, and what they
   * hold there: name (with its index) → seat → value. A seat with no entry holds what we do.
   *
   * `set me = GetLocalPlayer()` in a map's start-up and `if me == p` ever after is how half the maps
   * with panels of their own ask the question, and `if GetLocalPlayer() == p then set show = true`
   * followed by one plain call is how the other half do. Kept on the one copy of the variables we
   * have, the first said every player was us and the second was forgotten (Interpreter.assign).
   */
  readonly seatVars = new Map<string, Map<number, JassValue>>();

  /** May a line the script just addressed to `player` reach them? Inside a `GetLocalPlayer` block
   *  only the machine whose pass it is runs the call, so only its own player can read it. */
  screenHears(player: number): boolean {
    if (this.presentationOnly) return player === this.audience;
    return !this.ownPass || player === this.localPlayer;
  }

  /**
   * Hook names that WRITE THE WORLD, told to us by whoever built the table.
   *
   * Not derived here, and not a list kept in this file: the interpreter is engine-agnostic by
   * construction (it imports neither renderer nor VFS), so it must not learn which of its
   * natives touch a `SimWorld`. The owner already knows — `RtsController.worldHooks()` composes
   * `simHooks` + `authorityHooks` and its key set IS the answer, computed rather than
   * transcribed, so it cannot drift from the table it describes.
   */
  worldWritingHooks: ReadonlySet<string> = new Set();

  /**
   * Hook names that WRITE THE VIEW IN FRONT OF THE PERSON AT THIS MACHINE — the camera, the
   * cinematic filter, the letterbox. (Not a minimap ping: that is ADDRESSED, like a line of text,
   * and a host hands one meant for another player on to them — natives/cinematic.ts.)
   *
   * These are refused in an extra pass for the same reason world writes are, and the reason is
   * sharper: an extra pass is being evaluated as somebody who is NOT sitting here, and every
   * one of these hooks acts on the one screen that is. Letting them through means the last
   * recipient in `viewers()` order silently wins the local camera — which is exactly what
   * happened: on every melee start blizzard.j calls `SetCameraPositionForPlayer` once per
   * player, so a two-player match opened BOTH machines on the LAST seat's base. The host, seat
   * 0, sat looking at seat 1's island with an empty screen while its own town hall stood
   * off-camera (docs/multiplayer.md Phase F item 3).
   *
   * Refused SILENTLY, unlike a world write. A world write inside a `GetLocalPlayer` gate is a
   * map breaking Blizzard's own contract and deserves the console line; a camera move inside
   * one is the contract being HONOURED — presentation is exactly what that gate is for — and
   * the only thing wrong with it is the address on the envelope. Warning about it would print
   * on every melee start of every map.
   *
   * Refused HERE, that is. The player it is for has a machine of their own, and a host tells it
   * (`SeatScreens.view`): no client runs the script after `main()`, so a letterbox a map put up
   * there and took down a second later stayed up on every joined player's screen for good.
   *
   * Named by the owner rather than derived here, for the same reason `worldWritingHooks` is:
   * the interpreter must not learn which of its natives reach a renderer.
   */
  localViewHooks: ReadonlySet<string> = new Set();

  /**
   * Hook names that DRAW IN THE WORLD: an effect, a bolt, a unit's tint. In another player's pass of
   * a `GetLocalPlayer` block they are that player's and not ours (they used to be drawn here, so the
   * host saw every effect a map meant for one of the others), and a host tells each player theirs
   * (`SeatScreens.drawn`). Named by the owner, as the two above are.
   */
  pictureHooks: ReadonlyMap<string, PictureKind> = new Map();

  private engineHooks: EngineHooks | null = null;
  private muzzled: EngineHooks | null = null;
  /** The table of a host with players elsewhere: a local-view call is made here and told to them. */
  private relayed: EngineHooks | null = null;

  /** The engine bridge. Under `presentationOnly` this is a twin with every world-writing entry
   *  replaced by a stub, so a refusal costs nothing at the call site: every native already
   *  writes `hooks?.x?.(…) ?? fallback`, and an entry that answers `undefined` takes the same
   *  path as one the host never implemented. */
  get hooks(): EngineHooks | null {
    if (!this.presentationOnly) return this.screens.onView || this.screens.making ? (this.relayed ??= this.buildRelayed()) : this.engineHooks;
    if (!this.muzzled) this.muzzled = this.buildMuzzled();
    return this.muzzled;
  }
  set hooks(h: EngineHooks | null) {
    this.engineHooks = h;
    this.muzzled = this.relayed = null; // rebuilt on demand against the new table
  }

  private buildRelayed(): EngineHooks | null {
    if (!this.engineHooks) return null;
    const out: Record<string, unknown> = { ...this.engineHooks };
    for (const k of this.localViewHooks) {
      const run = out[k] as ((...args: unknown[]) => unknown) | undefined;
      if (run) out[k] = (...args: unknown[]) => {
        this.screens.view(this, k, args); // first: `playSound` writes on the sound it is given
        return run(...args);
      };
    }
    for (const [k, kind] of this.pictureHooks) {
      const run = out[k] as ((...args: unknown[]) => unknown) | undefined;
      if (run) out[k] = (...args: unknown[]) => this.screens.drawn(this, k, kind, args, run(...args));
    }
    return out as EngineHooks;
  }

  private buildMuzzled(): EngineHooks | null {
    const h = this.engineHooks;
    if (!h) return null;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(h)) {
      // A local-view write is dropped HERE without a word — see localViewHooks for why it is not a
      // map's fault — and told to the player it is for. Checked first so a hook that is somehow in
      // both sets stays quiet.
      if (this.localViewHooks.has(k)) {
        out[k] = (...args: unknown[]) => this.screens.view(this, k, args);
        continue;
      }
      if (!this.worldWritingHooks.has(k)) {
        const kind = this.pictureHooks.get(k);
        out[k] = !kind ? v
          : kind === "world" ? (...args: unknown[]) => this.screens.drawn(this, k, kind, args, (v as (...a: unknown[]) => unknown)(...args))
          : (...args: unknown[]) => this.screens.drawn(this, k, kind, args);
        continue;
      }
      // Refused, and SAID so once. A map with world mutation inside a GetLocalPlayer gate is
      // broken by Blizzard's own contract; it should find that out from a line in the console
      // rather than from a world that quietly disagrees with itself.
      out[k] = () => {
        this.warnOnce(`localplayer:${k}`, `refused inside a GetLocalPlayer block (item 7b) — that gate is presentation-only by contract`);
        return undefined;
      };
    }
    // What a player's camera is set to is asked of THEIR camera, as far as the script gave it.
    const { cameraField } = h;
    if (cameraField) out.cameraField = (field: number) => this.screens.cameraField(this.audience ?? -1, field) ?? cameraField(field);
    return out as EngineHooks;
  }

  constructor(seed = 0x9e3779b9) {
    this.rng = new Mulberry32(seed);
  }

  /** SetRandomSeed. */
  setRandomSeed(seed: number): void {
    this.rng = new Mulberry32(seed);
  }

  /** Hand the lobby's resolved slots to the script (7.3), between config() and main().
   *  config() declares what the MAP allows (slots, races, start locations); the lobby
   *  decides who is actually PLAYING, as which race, on which team — and blizzard.j's
   *  melee library reads exactly that through GetPlayerSlotState / GetPlayerRace /
   *  GetPlayerStartLocation. Slots the lobby didn't fill are marked EMPTY, so they get
   *  no starting units, no resources, and keep the creep camp on their start location. */
  applyLobby(slots: ReadonlyArray<LobbySlot>, localPlayer: number, watchers: Iterable<number> = []): void {
    this.localPlayer = localPlayer;
    this.watchers = new Set(watchers);
    // PLAYER_SLOT_STATE_EMPTY for every PLAYER the table has — 24 on a 1.31+ map (enums.ts).
    for (let i = 0, n = widePlayerTable() ? 24 : 12; i < n; i++) this.ensurePlayer(i).slotState = 0;
    for (const s of slots) {
      const p = this.ensurePlayer(s.index);
      p.slotState = 1; // PLAYER_SLOT_STATE_PLAYING
      p.raceIndex = s.raceIndex;
      if (s.modRace) {
        p.modRace = s.modRace;
        p.raceAsHandicap = s.controller === MAP_CONTROL.COMPUTER;
      }
      p.controller = s.controller;
      p.team = s.team;
      if (s.startLocation >= 0) p.startLocation = s.startLocation;
      if (s.placed && s.start) {
        for (const [i, at] of this.setup.startLocations) {
          if (Math.hypot(at.x - s.start.x, at.y - s.start.y) < 64) p.startLocation = i;
        }
      }
      if (s.start && !this.setup.startLocations.has(p.startLocation)) {
        // An index nobody has: its own when that is free (LobbySlot.start).
        let at = p.startLocation >= 0 ? p.startLocation : s.index;
        while (this.setup.startLocations.has(at)) at++;
        this.setup.startLocations.set(at, { ...s.start });
        p.startLocation = at;
        console.warn(`[jass] config() gave player ${s.index} no start location — using the map file's (${s.start.x}, ${s.start.y}).`);
      }
      // The lobby's colour — OVER config()'s default for the slot, which every melee map
      // writes (see LobbySlot.color), and out through the same hook the native uses, or the
      // engine keeps minting the map's colour for every unit it spawns from here on.
      if (s.color !== undefined && s.color !== p.color) {
        p.color = s.color;
        this.hooks?.setPlayerColor?.(s.index, s.color);
      }
      // The lobby's name for the seat — but never over a name the SCRIPT chose: config() runs
      // before this, and a map that called SetPlayerName meant it.
      if (s.name && p.name === undefined) p.name = s.name;
    }
    // A melee game's TEAMS are the lobby's, so is their allied victory (see JassPlayer.alliedVictory).
    // A custom map's are its own forces' and were written by config() already.
    if (this.gameType === 1) {
      for (const s of slots) {
        if (slots.some((o) => o.index !== s.index && o.team === s.team)) this.ensurePlayer(s.index).alliedVictory = 1;
      }
    }
  }

  /** A stable, interned player handle for slot `index` (Player(i) returns the same
   *  handle every call). The backing object is its JassPlayer setup record. */
  playerHandle(index: number): JassValue {
    const id = this.handles.intern(`player:${index}`, () => this.ensurePlayer(index));
    return jHandle(id, "player");
  }
  ensurePlayer(index: number): JassPlayer {
    let p = this.setup.players.get(index);
    if (!p) {
      p = {
        index,
        handleId: 0,
        color: isNeutralSlot(index) ? this.neutralPlayerColor : index,
        controller: MAP_CONTROL.NEUTRAL, // until config() says otherwise
        race: 0,
        raceSelectable: false,
        team: index,
        startLocation: -1,
        forcedStartLocation: false,
        slotState: 0, // PLAYER_SLOT_STATE_EMPTY until the lobby says otherwise
        raceIndex: 0,
        alliedVictory: 0,
      };
      this.setup.players.set(index, p);
    }
    return p;
  }

  /** Bind a script-created unit (CreateUnit) to its sim id, so a later enumeration or
   *  event pump (unitForSim) hands back the SAME handle instead of minting a second one
   *  for the same unit — JASS `==`, IsUnitInGroup and GetTriggerUnit all compare by
   *  handle id, so one sim unit must mean exactly one handle. */
  bindSimUnit(u: JassUnit): void {
    if (u.simId >= 0) this.simUnitHandles.set(u.simId, u.handleId);
  }

  /** Intern (or refresh) a JASS `unit` handle backing sim unit `u`. The handle's
   *  fields (position/owner/facing) are kept live so GetUnitX/GetOwningPlayer read
   *  the current value. Used by the live enter/leave-region pump — these sim units
   *  weren't created through the interpreter's CreateUnit (they're .doo-adopted). */
  unitForSim(u: { id: number; typeId: string; owner: number; x: number; y: number; facing: number }): JassValue {
    let hid = this.simUnitHandles.get(u.id);
    if (hid === undefined) {
      const ju: JassUnit = { handleId: 0, player: this.hooks?.getUnitOwner?.(u.id) ?? u.owner, typeId: u.typeId, x: u.x, y: u.y, facing: u.facing, simId: u.id };
      ju.handleId = this.handles.alloc(ju);
      this.simUnitHandles.set(u.id, (hid = ju.handleId));
    } else {
      const ju = this.handles.get(hid) as JassUnit;
      ju.x = u.x;
      ju.y = u.y;
      ju.facing = u.facing;
      // An event's snapshot says whose the unit WAS when the thing happened, and a queued one may
      // be delivered after the script has given the unit away. Risk Europe hands a spawner to the
      // country's new owner and sets its rally point on the next line: the order's event put the
      // old owner back on the handle, and the spawner made no soldiers.
      ju.player = this.hooks?.getUnitOwner?.(u.id) ?? u.owner;
      ju.typeId = u.typeId; // a morph keeps the unit — and its handle — under a new type
    }
    return jHandle(hid, "unit");
  }

  /** Intern (or refresh) a JASS `item` handle for sim item `id` — the item counterpart of
   *  unitForSim. One item entity = one handle, so an item a trigger created, then a hero
   *  picked up, is the SAME handle in `GetManipulatedItem()` (JASS `==`, UnitHasItem and
   *  GetItemTypeId all compare/read by handle). Items the script never created (a creep
   *  drop) get their handle minted here on first sight. */
  itemForSim(it: { id: number; typeId: string; charges: number; x: number; y: number }): JassValue {
    let hid = this.simItemHandles.get(it.id);
    if (hid === undefined) {
      const ji: JassItem = { handleId: 0, simId: it.id, typeId: it.typeId, charges: it.charges, x: it.x, y: it.y };
      ji.handleId = this.handles.alloc(ji);
      this.simItemHandles.set(it.id, (hid = ji.handleId));
    } else {
      const ji = this.handles.get(hid) as JassItem;
      ji.charges = it.charges;
      ji.x = it.x;
      ji.y = it.y;
    }
    return jHandle(hid, "item");
  }

  /** Bind a script-created item (CreateItem) to its sim id, so the pickup/drop/use event
   *  pump hands back the same handle rather than minting a second one for one item. */
  bindSimItem(it: JassItem): void {
    if (it.simId >= 0) this.simItemHandles.set(it.simId, it.handleId);
  }

  /** Age every live floating text tag by `dt` seconds of GAME time (so tags freeze with
   *  a paused game, exactly like the trigger threads and timers around them) and retire
   *  the ones that have run out. Called from Interpreter.advanceTime, i.e. off the sim
   *  tick — the renderer only ever draws what this leaves behind.
   *
   *  WC3's rule, and the reason the default matters: a text tag is **permanent by
   *  default** — CreateTextTag alone leaves it on screen forever (the classic floating-
   *  text leak). `lifespan` only bites once a script has turned permanence OFF, which is
   *  why every damage-number snippet in the wild reads
   *      SetTextTagPermanent(tt, false) / SetTextTagLifespan(tt, 1.0) / SetTextTagFadepoint(tt, 0.5)
   *  A SUSPENDED tag is paused, not just hidden: it neither ages nor drifts. */
  advanceTextTags(dt: number): void {
    for (let i = this.textTags.length - 1; i >= 0; i--) {
      const tt = this.textTags[i];
      if (tt.suspended) continue;
      tt.age += dt;
      tt.offsetX += tt.velX * dt;
      tt.offsetY += tt.velY * dt;
      if (!tt.permanent && tt.age >= tt.lifespan) this.destroyTextTag(tt);
    }
  }

  /** Retire a text tag (DestroyTextTag, or its lifespan running out). Flagged dead as
   *  well as unlinked: the renderer holds its own view of the list and drops the tag on
   *  the flag, and a stale JASS handle must not resurrect it. */
  destroyTextTag(tt: TextTagObj): void {
    if (tt.dead) return;
    tt.dead = true;
    const i = this.textTags.indexOf(tt);
    if (i >= 0) this.textTags.splice(i, 1);
    this.screens.forget(tt.handleId);
    this.handles.free(tt.handleId);
  }

  /** The seconds a timer dialog should currently show. It owns no clock: it reads the timer
   *  it was created over (live, so it ticks with the game and freezes when paused). A dialog
   *  with no timer — blizzard.j's `bj_finishSoonTimerDialog` — shows whatever
   *  TimerDialogSetRealTimeRemaining last set instead. `speed` scales the DISPLAY only. */
  timerDialogSeconds(td: TimerDialogObj): number {
    if (!td.timerId) return Math.max(0, td.realTimeRemaining);
    const t = this.handles.get(td.timerId) as TimerObj | undefined;
    if (!t) return 0;
    return Math.max(0, t.remaining * (td.speed || 1));
  }

  /** Retire a `sound` handle — DestroySound, or a KillSoundWhenDone sound whose clip has
   *  finished (the engine sweeps for those; see EngineHooks.soundIsPlaying). */
  destroySound(snd: SoundObj): void {
    const i = this.sounds.indexOf(snd);
    if (i >= 0) this.sounds.splice(i, 1);
    this.hooks?.stopSound?.(snd.handleId, false);
    this.handles.free(snd.handleId);
  }

  /** The leaderboard `player` currently sees — assigned (PlayerSetLeaderboard, which the
   *  BJ CreateLeaderboardBJ does for a whole force) AND displayed (LeaderboardDisplay).
   *  Null when the player has none, or has one that is hidden. */
  leaderboardFor(player: number): LeaderboardObj | null {
    const hid = this.playerBoards.get(player);
    if (hid === undefined) return null;
    const lb = this.handles.get(hid) as LeaderboardObj | undefined;
    const seen = lb && this.screens.seen(player, lb);
    return seen && seen.displayed ? seen : null;
  }

  /** Resolve a "TRIGSTR_nnn" placeholder to its war3map.wts text (the World Editor
   *  refers to authored strings by id). Non-placeholder strings pass through, as do
   *  ids with no table entry (best-effort — keep the raw string rather than blank). */
  resolveTrigStr(s: string): string {
    if (this.trigStrings.size === 0 || !s.startsWith("TRIGSTR_")) return s;
    const id = parseInt(s.slice("TRIGSTR_".length), 10);
    return Number.isNaN(id) ? s : this.trigStrings.get(id) ?? s;
  }

  /** A player's display name: SetPlayerName's value, else WC3's "Player N" default
   *  (1-based, so slot 0 → "Player 1"). Used by GetPlayerName. */
  playerName(index: number): string {
    return this.setup.players.get(index)?.name ?? `Player ${index + 1}`;
  }

  /** An interned handle for an enum-like constant (playercolor, race, mapcontrol,
   *  …). `index` is the constant's integer value; equality then works by id. */
  enumHandle(kind: string, index: number): JassValue {
    // `constant`: GetHandleId answers the INDEX for these (natives/index.ts says why).
    const id = this.handles.intern(`${kind}:${index}`, () => ({ kind, index, constant: true }));
    return jHandle(id, kind);
  }
  /** Read the integer index out of an enum-like handle (or -1). */
  enumIndex(v: JassValue): number {
    if (v.k !== "handle") return -1;
    const obj = this.handles.get(v.h) as { index?: number } | undefined;
    return obj?.index ?? -1;
  }

  /** Resolve a handle value to its backing JS object (or undefined). */
  data<T>(v: JassValue): T | undefined {
    return v.k === "handle" ? (this.handles.get(v.h) as T | undefined) : undefined;
  }

  /** Log an unimplemented/failed native once (never spam; never crash the map). With no
   *  `detail` this is the plain "native we haven't written yet" case; with one it's a real
   *  diagnostic (a throwing action, an abandoned wait) and says so instead. */
  warnOnce(name: string, detail?: string): void {
    if (this.warned.has(name)) return;
    this.warned.add(name);
    console.info(detail ? `[jass] '${name}' — ${detail}` : `[jass] native '${name}' not implemented — safe default`);
  }

  /** The current event-response value (top frame), or null. */
  eventResponse(key: string): JassValue {
    for (let i = this.eventStack.length - 1; i >= 0; i--) {
      const v = this.eventStack[i].get(key);
      if (v) return v;
    }
    return JNULL;
  }
}

/** Does a unit-state registration's comparison hold RIGHT NOW? (`TriggerRegisterUnitStateEvent`
 *  params: unit, unitstate, limitop, limitval.) Reads the live sim through the bridge; a unit
 *  with no sim unit (headless, or already dead) reads false. Shared by the registration
 *  (which seeds the edge) and the poll that fires on a crossing. */
export function unitStateHolds(rt: Runtime, reg: TriggerReg): boolean {
  const u = rt.data<JassUnit>(reg.params[0] ?? JNULL);
  if (!u || u.simId < 0) return false;
  const value = rt.hooks?.getUnitState?.(u.simId, rt.enumIndex(reg.params[1] ?? JNULL)) ?? 0;
  const limit = reg.params[3] ?? JNULL;
  return compareLimit(rt.enumIndex(reg.params[2] ?? JNULL), value, limit.k === "real" || limit.k === "int" ? limit.n : 0);
}

/** Does a player-state registration's comparison hold RIGHT NOW? (`TriggerRegisterPlayerStateEvent`
 *  params: player, playerstate, limitop, limitval.) The mirror of `unitStateHolds`, and polled for
 *  the same reason — nothing in the sim announces "this player's food changed".
 *
 *  This is how a TOWER DEFENCE knows a wave is over. Azure Tower Defense's whole round loop is
 *
 *      TriggerRegisterPlayerStateEvent( gg_trg_Monster_Spawning, Player(10),
 *                                       PLAYER_STATE_RESOURCE_FOOD_USED, EQUAL, 0.00 )
 *
 *  — the monster player's food used falling back to zero IS "every creep is dead, start the next
 *  round". With the native missing the registration was silently dropped and the map stopped
 *  dead after wave 1, which is exactly what it looks like: the countdown for round 2 never
 *  starts because nothing ever runs the trigger that starts it.
 *
 *  `getPlayerState` is the same hook GetPlayerState reads, so the poll and the script agree on
 *  the number by construction (jassHooks: 1 gold, 2 lumber, 4 food cap, 5 food used). */
export function playerStateHolds(rt: Runtime, reg: TriggerReg): boolean {
  const p = rt.data<JassPlayer>(reg.params[0] ?? JNULL);
  if (!p) return false;
  const value = rt.hooks?.getPlayerState?.(p.index, rt.enumIndex(reg.params[1] ?? JNULL)) ?? 0;
  const limit = reg.params[3] ?? JNULL;
  return compareLimit(rt.enumIndex(reg.params[2] ?? JNULL), value, limit.k === "real" || limit.k === "int" ? limit.n : 0);
}

/** Context handed to every native: the runtime plus a way to call back into JASS
 *  (needed by ConditionalTriggerExecute, ForForce, TriggerEvaluate, Filter, …). */
export interface NativeCtx {
  rt: Runtime;
  call(fnName: string, args: JassValue[]): JassValue;
  /** Fire a sim-style event to matching registrations right now (synchronously),
   *  from inside a native — used by SetUnitOwner to raise EVENT_PLAYER_UNIT_CHANGE_OWNER
   *  the moment the owner changes. Provided by the interpreter; absent when a native
   *  runs with no interpreter attached (safe no-op). */
  fireEvent?(kind: string, responses: Map<string, JassValue>, matches?: (params: JassValue[]) => boolean): void;
  /** A unit the script just created enters the watched regions it stands in, synchronously
   *  (Interpreter.enterRegionsNow). Absent with no interpreter attached. */
  enterRegionsNow?(u: UnitSnapshot): void;
  /**
   * Raise, NOW, the hero level/skill events the native just caused.
   *
   * `SelectHeroSkill`, `SetHeroLevel` and `AddHeroXP` fire EVENT_(PLAYER_)HERO_SKILL / _LEVEL
   * from INSIDE the call in the game, and scripts are written around that: the standard guard
   * against re-entry is
   *
   *     call DisableTrigger(GetTriggeringTrigger())
   *     call SelectHeroSkill(otherHero, GetLearnedSkill())
   *     call EnableTrigger(GetTriggeringTrigger())
   *
   * which only works if the event arrives while the trigger is off. Left to the frame's own
   * pump it arrived after the trigger was back on, and the guard guarded nothing — DotA's
   * Geomancer makes a clone when it learns its ultimate and teaches every clone the same
   * skill this way, so each clone's lesson made another clone: a thousand of them in ten
   * seconds. Absent with no interpreter attached (safe no-op).
   */
  flushHeroEvents?(): void;
  /**
   * The same promise for an INVENTORY native: `UnitAddItem`, `UnitAddItemById`,
   * `UnitRemoveItem` and the trigger's instant drops raise EVENT_(PLAYER_)UNIT_PICKUP_ITEM /
   * _DROP_ITEM before they return, and an item system is written around it. DotA sells a
   * dummy powerup, and its pickup trigger swaps the dummy for the real item behind exactly the
   * hero-skill guard —
   *
   *     call DisableTrigger(pickupTrigger)
   *     set it = UnitAddItemById(hero, realItem)
   *     call EnableTrigger(pickupTrigger)
   *
   * — while its AI buys with `UnitAddItem(hero, dummy)` and then waits on a flag that trigger
   * sets. With the events left to the frame's pump the real item's pickup arrived after the
   * trigger was back on and was taken for a second purchase, and a `RemoveItem` on the line
   * after `UnitAddItem` ran before the pickup it was written to follow.
   */
  flushItemEvents?(): void;
  /** The same for the SPELL_* events a native's own cast raised — an item used by the script
   *  (natives/items.ts `useItem`). In order, everything pending first. */
  flushSpellEvents?(): void;
  /** …for the death of a unit `UnitDamageTarget` killed: "a killed unit's death event has fired
   *  before it returns" (Hive "Game & Editor — Facts Megathread" fact 50, in the 108-fact
   *  numbering of 2026-12-19, measured on Reforged 3.0.1). */
  flushDeathEvents?(): void;
  /** …and for the revive start and finish `ReviveHero` raises in the same instant (fact 39). */
  flushUnitNews?(): void;
  /** …and for the ISSUED-order events of an order the SCRIPT gave (`Issue*Order`, the group
   *  orders): the event fires INSIDE the call (Hive "Game & Editor — Facts Megathread" fact
   *  43, measured on Reforged 3.0.x), so "set a flag, issue the order, clear the flag" sees
   *  its flag set. A player's order is still raised at the end of the frame. */
  flushOrderEvents?(): void;
}
