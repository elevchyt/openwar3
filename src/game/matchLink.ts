import type { ScoreTable } from "./scoreTable";
import { addFx, emptyFx, snapshotFor, type FxSnapshot, type SnapshotViewer, type SnapshotWorld, type UnitSnapshot, type WatchedPlayer, type WireDeath, type WireReveals, type WorldSnapshot } from "./snapshot";
import { decodeSnapshot, encodeSnapshot, type WireSnapshot } from "./snapshotWire";
import { withDirectLinks } from "../net/directLink";
import { divergence, describeDivergence, type Divergence } from "./divergence";
import { commandMessage, isCommandMessage, type CommandMessage } from "../net/commandLink";
import type { Command } from "./commands";
import { emptyNotices, type WireNotices, type SpellFieldView, type TeleportView } from "../sim/world";
import type { ChatLine, ChatTarget } from "./chat";
import { isMapArrowMessage, isMapFrameMessage, isMapScreenMessage, isMapScreenRequest, type MapArrowMessage, type MapFrameMessage, type MapScreenMessage, type MapScreenRequest } from "./mapScreen";

/**
 * The match's end of the wire (docs/multiplayer.md Phase E item 10b).
 *
 * Everything before this was a rule with no caller: `snapshotFor` (5), the AoI split (6),
 * `GhostMemory` (6b/6c), `CommandRouter` (9), `divergence` (10a). This is what makes them all
 * run — the host builds one snapshot per recipient on a cadence and sends it; a client keeps
 * the latest and diffs it against what it simulated for itself.
 *
 * **The channel is a two-method structural type, not `LanLobby`.** `LanLobby` lives in
 * `src/net/` and is constructed in `src/ui/fdfLan.ts`; if the game layer imported it, the
 * authority would depend on the lobby UI and the whole Phase B/C/D separation would be undone
 * from the other end. `LanLobby` satisfies `MatchChannel` structurally already — `send(data,
 * to?)` and `onPeerData` exist on it and are exactly these two members — so the hand-off costs
 * an assignment and no new API.
 *
 * ## Sequencing B, and what this deliberately does NOT do
 *
 * The developer chose **B**: the client renders snapshots AND keeps simulating, so the two can
 * be compared. So a received snapshot is stored and diffed, and **nothing here changes what is
 * drawn** — that is item 10c. Until then this is a pure diagnostic, and that is the point: it
 * tells us where the authority and a client disagree before anything depends on them agreeing.
 *
 * It also does not send commands (item 9b). `CommandRouter` is item 9's and is wired on the
 * host by whoever owns `Authority`; a host receiving commands nobody sends would be dead code.
 */

/** What the match needs from a transport, and nothing more. `LanLobby` satisfies it. */
export interface MatchChannel {
  /** Opaque game traffic. `to` omitted = everyone else in the room. */
  send(data: unknown, to?: number): void;
  /** Non-`start` game traffic, stamped by the relay with who really sent it. */
  onPeerData: (from: number, data: unknown) => void;
  /**
   * A dropped peer reclaimed its slot (`peer-rejoin`, protocol 3 — item 11a).
   *
   * This is the one piece of ROSTER news the match needs, and it is required rather than
   * optional on purpose: a channel that quietly lacked it would leave a reconnected player
   * staring at a world frozen at the moment their wifi blinked, and nothing would say so.
   * The relay reclaims the SAME peer id (that is why 11a minted it that way), so the seating
   * the match was handed at `StartMatch` still resolves — no re-seating, no new id to learn.
   */
  onPeerRejoin: (peer: number) => void;
  /**
   * A peer left the room for good (`peer-leave`) — it quit, or its dropped seat's hold ran out.
   *
   * Required, for `onRoomClosed`'s reason turned round: a client leaving is the one departure
   * nothing else reports, so a channel that quietly lacked it left the host playing on against
   * an empty seat — no "has left the game.", no EVENT_PLAYER_LEAVE, no victory check.
   */
  onPeerLeave: (peer: number) => void;
  /**
   * The room is gone, so the match is over (item F6).
   *
   * Required, for the same reason `onPeerRejoin` is: v1 has no host migration, so a host
   * leaving ends the game for everyone — and the only evidence a client gets is this message.
   * A channel that quietly lacked it would leave that client simulating alone against a wire
   * that will never speak again, with nothing on screen to say why.
   */
  onRoomClosed: (reason: string) => void;
  /**
   * A peer's CONNECTION dropped and its seat is held (`peer-drop`). Optional, like the four
   * below it, because a loopback pair or a test fake has no connection to lose — and `LanLobby`
   * has them all. Together they are WC3's "Waiting for players..." (docs/multiplayer.md "A
   * player who drops").
   */
  onPeerDrop?: (peer: number, holdMs?: number) => void;
  /** HOST: let a dropped peer's held seat go now — the countdown ran out. */
  dropPeer?(peer: number): void;
  /** CLIENT: the host has gone quiet on a wire that looks open — dial it again and find out. */
  hostSilent?(): void;
  /** OUR connection dropped; we are dialling back. */
  onLinkLost?: () => void;
  /** …and we got back into our seat. */
  onRejoined?: () => void;
  /** …or we did not, and are out of the game: "You were disconnected." */
  onDisconnected?: () => void;
  /**
   * End the wire — the match is over.
   *
   * Optional because a channel that outlives nothing (a test fake, a loopback pair) has nothing
   * to close. It exists because the match, not the menu, owns the transport once the link is
   * assembled: the LAN screen is disposed the moment `startGame` runs, and a screen tearing
   * down its own socket used to take the game's wire with it (item F4). `LanLobby.close()`
   * matches this member already, so the hand-off still costs an assignment and no new API.
   *
   * A channel with something still to deliver says goodbye only after it (`DirectChannel.close`),
   * and the promise is for whoever must not go before that; `drainMs` caps the delivering.
   */
  close?(drainMs?: number): void | Promise<void>;
}

/**
 * A dialog the AUTHORITY's script raised for one recipient (docs/multiplayer.md Phase F item 7).
 *
 * The melee victory/defeat screen is a plain JASS `dialog` (see ui/gameDialog.ts), and on a
 * client its own script will never raise one: blizzard.j's defeat check runs off UNIT DEATH
 * events in the world the script can see, and a client's world never receives the host's
 * commands — so the army that razed its hall never moved there, the hall never died locally,
 * and the loser was simply never told. Observed exactly that way: the client watched its base
 * turn to rubble (the snapshot got that right) and went on playing.
 *
 * So the outcome crosses the wire. It is not state — it is a decision the authority made, and
 * the one piece of presentation whose absence means the match never ends for somebody.
 *
 * ONE WAY, deliberately. The two behaviours a dialog button has are the engine's and both are
 * local (any click closes it; a quit button leaves the match), so a relayed dialog needs no
 * click sent back and the client's own UI answers its own buttons.
 */
export interface DialogMessage {
  k: "dlg";
  message: string;
  /** The script took its dialog down again (a vote whose time ran out), and nothing is put up. */
  gone?: boolean;
  /** `hotkey` is the button's DialogAddButton key (GetLocalizedHotkey's char code), so the
   *  recipient's buttons answer the keyboard the way the authority's own would. */
  buttons: { text: string; quit: boolean; hotkey?: number; score?: boolean }[];
  /**
   * This dialog is the END of that player's game, not just something their script wants shown.
   *
   * The recipient closes its own wire on it (Phase G item 1), so it has to be the AUTHORITY
   * that says so rather than the client guessing from the fact that a dialog arrived — a map
   * raising a quest popup for a remote player would otherwise drop that player off the wire
   * mid-match. The host knows because it saw `RemovePlayer` for that seat.
   */
  over?: boolean;
  /** The SCORE SCREEN's table (issue #199), on the dialog that ends the recipient's game. Only
   *  the authority counts (sim/matchStats.ts), so this is the only way a client has one; `score`
   *  on a quit button is its `DialogAddQuitButton` doScoreScreen flag. */
  scores?: ScoreTable;
  /** On an `over` dialog: the host recorded the match and its REPLAY follows (`ReplayPartMessage`),
   *  so the recipient keeps its wire up until it has arrived (issue #158). */
  replay?: boolean;
}

export function isDialogMessage(data: unknown): data is DialogMessage {
  return typeof data === "object" && data !== null && (data as { k?: unknown }).k === "dlg";
}

/** The `GameMessage` member carrying one recipient's view of the world — plain JSON.
 *  The host no longer emits this (see `WireSnapshotMessage`), but the receive path keeps
 *  accepting it: the single-tab harness and the loopback test both hand-feed plain
 *  payloads, and a decode they do not need is a decode they should not have to fake. */
export interface SnapshotMessage {
  k: "snap";
  snap: WorldSnapshot;
}

export function isSnapshotMessage(data: unknown): data is SnapshotMessage {
  return typeof data === "object" && data !== null && (data as { k?: unknown }).k === "snap";
}

/** What the host actually emits (PROTOCOL_VERSION 10): the same payload with the two hot
 *  arrays — units and projectiles, the per-payload bulk — packed into a base64 binary
 *  record (`snapshotWire.ts`). The envelope stays JSON so the relay stays dumb. */
export interface WireSnapshotMessage {
  k: "snapw";
  snap: WireSnapshot;
}

export function isWireSnapshotMessage(data: unknown): data is WireSnapshotMessage {
  return typeof data === "object" && data !== null && (data as { k?: unknown }).k === "snapw";
}

/**
 * The authority REFUSED one of this client's commands (docs/multiplayer.md item 9c).
 *
 * Without this a host-side refusal was silent theater on the client: its optimistic local
 * apply showed the action starting, the next payload erased it, and nothing ever said why —
 * "training instantly canceled" with no voice. `key` is a `commandstrings.txt [Errors]` key
 * (the host re-derives the coarse cause — gold, lumber, food); an empty key still elicits the
 * interface error beep, because the feedback that the click was seen and rejected must not
 * depend on the host knowing a sentence for it.
 */
export interface RefusalMessage {
  k: "ref";
  key: string;
}

/** Most events a buffer keeps per lane, the oldest going first: a spell-storm during a long stall
 *  must not grow it without bound. (A lightning STOP is never dropped: the bolt would hang.) */
const FX_LANE_CAP = 512;
function capFx(fx: FxSnapshot): void {
  for (const lane of ["effects", "noises", "treeHits", "pickups", "mirrors"] as const) {
    if (fx[lane].length > FX_LANE_CAP) fx[lane].splice(0, fx[lane].length - FX_LANE_CAP);
  }
}

/** Something that happened to a tree, and the footprint it is seen by. */
export interface TreeNews {
  id: number;
  x: number;
  y: number;
  blockRadius?: number;
}

/** What has happened to the map's trees, told to each peer once its eyes are on the tree. */
class TreeNewsLane {
  private readonly log: TreeNews[] = [];
  private readonly untold = new Map<number, TreeNews[]>();

  add(trees: readonly TreeNews[] | undefined): void {
    for (const t of trees ?? []) {
      const rec = { id: t.id, x: t.x, y: t.y, blockRadius: t.blockRadius };
      this.log.push(rec);
      for (const list of this.untold.values()) list.push(rec);
    }
  }

  /** The ids this peer has not been told of and now sees. */
  seenBy(peer: number, viewer: { fogBlocksAt(p: TreeNews): boolean }): number[] {
    let list = this.untold.get(peer);
    if (!list) this.untold.set(peer, (list = [...this.log]));
    const now: number[] = [];
    let keep = 0;
    for (const t of list) {
      if (viewer.fogBlocksAt(t)) list[keep++] = t;
      else now.push(t.id);
    }
    list.length = keep;
    return now;
  }

  /** A returning peer is told all of it again. */
  forget(peer: number): void {
    this.untold.delete(peer);
  }
}

export function isRefusalMessage(data: unknown): data is RefusalMessage {
  return typeof data === "object" && data !== null && (data as { k?: unknown }).k === "ref";
}

/**
 * A player typed something (src/game/chat.ts). TWO messages, and the split is the point.
 *
 * `chat` goes client → host and says only WHAT was said and TO WHOM. It carries no sender,
 * for the same reason `CommandMessage` carries no player: **a client controls every byte it
 * sends**, so a `from` field in the payload would let anybody speak as anybody — and chat is a
 * more attractive thing to forge than a command, because the whole point of it is that people
 * believe it. The host stamps the sender from the relay's `deliver.from`, which a client never
 * gets to write, exactly as `CommandRouter` does.
 *
 * `chats` goes host → each recipient and DOES carry the sender, because by then the host has
 * decided it. The host also decides WHO gets one: allied chat is routed by the authority's own
 * alliance matrix, so a client cannot read a conversation it was not part of by lying about
 * its alliances — the message is never sent to it at all.
 */
export interface ChatMessage {
  k: "chat";
  text: string;
  target: ChatTarget;
}

export function isChatMessage(data: unknown): data is ChatMessage {
  return typeof data === "object" && data !== null && (data as { k?: unknown }).k === "chat";
}

/** The host's ruling: this player said this, to this audience, and you are hearing it. */
export interface ChatSaidMessage {
  k: "chats";
  from: number;
  text: string;
  target: ChatTarget;
}

export function isChatSaidMessage(data: unknown): data is ChatSaidMessage {
  return typeof data === "object" && data !== null && (data as { k?: unknown }).k === "chats";
}

/**
 * A slice of VOICE (issue #133, game/voice.ts) — the chat split once more, for the same reasons:
 * `vox` goes client → host carrying only the audio (base64 µ-law), the host stamps the sender
 * from the relay, and `voxs` goes host → each player the authority's routing says may hear it
 * (allies, or everyone under All Talk). A client is never sent a channel it may not listen to.
 */
export interface VoiceMessage {
  k: "vox";
  d: string;
}

export function isVoiceMessage(data: unknown): data is VoiceMessage {
  const d = data as { k?: unknown; d?: unknown } | null;
  return typeof d === "object" && d !== null && d.k === "vox" && typeof d.d === "string" && d.d.length < 16384;
}

export interface VoiceSentMessage {
  k: "voxs";
  from: number;
  d: string;
}

export function isVoiceSentMessage(data: unknown): data is VoiceSentMessage {
  const d = data as { k?: unknown; from?: unknown; d?: unknown } | null;
  return typeof d === "object" && d !== null && d.k === "voxs" && Number.isFinite(d.from) && typeof d.d === "string";
}

/**
 * A MINIMAP SIGNAL — the Minimap Signal button right of the minimap, Alt-G, or Alt+left-click
 * (`MINIMAPSIGNALTOOLTIP_UBER`: "…will display a signal at that location on your allies'
 * minimaps"). The same split chat makes, for the same reasons: `signal` goes client → host
 * with only WHERE, because a `from` in the payload would let anybody ping as anybody; `signals`
 * goes host → each ALLY with the sender the relay stamped, and only to the players the
 * authority's own alliance matrix says are allied, so a client cannot see an enemy's signal by
 * lying about who its friends are. (Not `ping`: that name is the latency probe's.)
 */
export interface SignalMessage {
  k: "signal";
  x: number;
  y: number;
}

export function isSignalMessage(data: unknown): data is SignalMessage {
  const d = data as { k?: unknown; x?: unknown; y?: unknown } | null;
  return typeof d === "object" && d !== null && d.k === "signal" && Number.isFinite(d.x) && Number.isFinite(d.y);
}

/** The host's ruling: this player signalled here, and you are one of their allies. */
export interface SignalSentMessage {
  k: "signals";
  from: number;
  x: number;
  y: number;
}

export function isSignalSentMessage(data: unknown): data is SignalSentMessage {
  const d = data as { k?: unknown; from?: unknown; x?: unknown; y?: unknown } | null;
  return typeof d === "object" && d !== null && d.k === "signals" && Number.isInteger(d.from) && Number.isFinite(d.x) && Number.isFinite(d.y);
}

/**
 * **The pause, both directions.** A player asked to stop or restart the match; the host ruled.
 *
 * Two messages, and the split is the same one chat and commands make: `pausereq` says only
 * WHAT was asked (stop, or start again) and carries no sender, because a client controls every
 * byte it sends and a `player` field in the payload would let anybody spend anybody else's
 * pause allowance. The host stamps the asker from the relay's `deliver.from`.
 *
 * `pause` is the ruling, broadcast to the whole room. It is **authoritative and never
 * optimistic**: a pause is the one piece of state that has to take effect on every machine at
 * the same instant, so a client stops when this arrives and not when it asked. It carries the
 * asker (for "%s paused the game.") and that asker's remaining timeouts, because the room is
 * told the tally — `PAUSE_GAME_NOTIFY` = "%s paused the game. <%u timeouts remaining>".
 */
export interface PauseRequestMessage {
  k: "pausereq";
  on: boolean;
}

export function isPauseRequestMessage(data: unknown): data is PauseRequestMessage {
  return typeof data === "object" && data !== null && (data as { k?: unknown }).k === "pausereq";
}

export interface PauseStateMessage {
  k: "pause";
  on: boolean;
  /** Who asked. The room is told by name. */
  by: number;
  /** How many timeouts that player has left, after this. */
  left: number;
  /** The ask was REFUSED — this player is out of timeouts. Sent to the asker alone (the rest
   *  of the room has no stake in somebody else's spent allowance) and carries the state
   *  unchanged, so it is news rather than an instruction. */
  denied?: boolean;
}

export function isPauseStateMessage(data: unknown): data is PauseStateMessage {
  return typeof data === "object" && data !== null && (data as { k?: unknown }).k === "pause";
}

/**
 * **"Waiting for players..."** — WC3's `SuspendDialog.fdf`, ruled by the host.
 *
 * A player whose connection drops is not gone yet: the host stops the match and counts down
 * (`MapViewerScene.WAIT_FOR_DROPPED_S`), and this is the whole room's picture of it — who is
 * being waited for and how long each has left, in seconds, as the host reads its own clock. An
 * empty `seats` lifts it. Broadcast and authoritative, like `pause`: every machine stops when
 * this arrives, never when it heard `peer-drop` itself, so a client cannot be frozen by a drop
 * the host has already answered.
 *
 * `held` is the team game's other answer at zero: seats the match plays on without, each still
 * the player's to come back to until the relay's hold runs out.
 *
 * `gone` names the seats whose countdown just ran out. They have LEFT, and each machine says so
 * now rather than when the relay's `peer-leave` lands — which is the same news, a moment later,
 * and is then not said twice.
 */
export interface SuspendMessage {
  k: "suspend";
  seats: { seat: number; left: number }[];
  gone?: number[];
  /** The seats a TEAM game plays on without, each with the seconds left before the relay
   *  lets it go — "X has lost connection (Time to reconnect 87s...)". */
  held?: { seat: number; left: number }[];
}

export function isSuspendMessage(data: unknown): data is SuspendMessage {
  const d = data as { k?: unknown; seats?: unknown } | null;
  return typeof d === "object" && d !== null && d.k === "suspend" && Array.isArray(d.seats);
}

/**
 * A round-trip probe, and its echo. Every peer broadcasts a `ping` once a second carrying its
 * OWN clock; whoever hears it answers `pong` with that clock untouched, addressed back; the
 * sender reads the difference. What the metrics strip prints as "ping" is the WORST of the
 * links this machine is on — on a client that is the host, on the host the slowest client —
 * because the slowest link is the one every order waits for.
 * `at` is never read on the echoing side beyond being copied back, so a peer that lies in it
 * can only lie to itself.
 */
/**
 * The SCORE SCREEN's table for a client leaving a match that is still being played (issue #199).
 *
 * Only the host counts (sim/matchStats.ts), and a client that quits mid-match has had no dialog
 * to carry the table to it (`DialogMessage.scores`), so it ASKS: `scorereq` to the host, which
 * answers that seat alone with `scores`. Stamped like chat — the host answers the relay's
 * sender, so nobody can ask on another seat's behalf (and the table is the same for everyone).
 */
export interface ScoreRequestMessage {
  k: "scorereq";
}
export interface ScoresMessage {
  k: "scores";
  scores: ScoreTable;
}
export function isScoreRequestMessage(data: unknown): data is ScoreRequestMessage {
  return typeof data === "object" && data !== null && (data as { k?: unknown }).k === "scorereq";
}
export function isScoresMessage(data: unknown): data is ScoresMessage {
  const d = data as { k?: unknown; scores?: { rows?: unknown } } | null;
  return typeof d === "object" && d !== null && d.k === "scores" && Array.isArray(d.scores?.rows);
}

/**
 * THE REPLAY, to every peer when the game ENDS (issue #158, game/replay.ts). Only the host
 * records — it is the one machine that simulates the match whole — so the host hands everyone
 * else the file, in pieces the size the map transfer uses (net/mapTransfer.ts `MAP_CHUNK`).
 * Only ever sent at the end (the developer's call): there is no asking for it mid-match.
 * Accepted from the HOST alone.
 */
export interface ReplayPartMessage {
  k: "replaypart";
  /** This piece, from 0, of `of`. */
  n: number;
  of: number;
  /** Base64. */
  data: string;
}
export function isReplayPartMessage(data: unknown): data is ReplayPartMessage {
  const d = data as Partial<ReplayPartMessage> | null;
  return typeof d === "object" && d !== null && d.k === "replaypart" && Number.isInteger(d.n) && Number.isInteger(d.of)
    && (d.of as number) > 0 && (d.of as number) <= REPLAY_MAX_PARTS && (d.n as number) >= 0 && (d.n as number) < (d.of as number) && typeof d.data === "string";
}
/**
 * A CLIENT's input track, a batch at a time (issue #158, game/inputTrack.ts): where that player's
 * camera was, what they selected and how, their control groups, where each command came from.
 * Nobody but the player's own machine knows these, and only the host records, so they are sent.
 * Stamped like chat — the host files a batch under the seat the relay says it came from — and
 * checked sample by sample there (`isInputSample`). Sent in every multiplayer match, whose replay
 * goes to OpenWar3's collection (game/replayUpload.ts).
 */
export interface InputsMessage {
  k: "inputs";
  /** The sender's keyboard scheme (legacy / grid / custom). */
  scheme: string;
  samples: unknown[];
  /** The sender's ANONYMOUS install id (game/replayUpload.ts `installId`), which the host writes
   *  onto the sender's seat in the replay — the one thing about a client only the client knows.
   *  Optional, so a build without it is still a valid sender; it rides every batch, so one that
   *  arrives is enough. */
  id?: string;
}
export function isInputsMessage(data: unknown): data is InputsMessage {
  const d = data as Partial<InputsMessage> | null;
  return typeof d === "object" && d !== null && d.k === "inputs" && typeof d.scheme === "string" && d.scheme.length <= 16
    && Array.isArray(d.samples) && d.samples.length <= INPUTS_MAX_BATCH
    && (d.id === undefined || (typeof d.id === "string" && d.id.length <= 64));
}
/** The most samples one batch may carry: far more than five seconds of play makes. */
const INPUTS_MAX_BATCH = 4000;

/** A replay piece: 48 KiB, the map transfer's. */
const REPLAY_PART = 48 * 1024;
/** The largest replay a peer will assemble: 32 MiB, far past any match. */
const REPLAY_MAX_PARTS = Math.ceil((32 * 1024 * 1024) / REPLAY_PART);

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x2000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x2000));
  return btoa(bin);
}
function fromBase64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export interface PingMessage {
  k: "ping";
  at: number;
  /** This sender's probe runs on through a pause, so its silence is news (`MatchLink.hostBeats`). */
  beat?: boolean;
}
export interface PongMessage {
  k: "pong";
  at: number;
}
export function isPingMessage(data: unknown): data is PingMessage {
  return typeof data === "object" && data !== null && (data as { k?: unknown }).k === "ping" && typeof (data as { at?: unknown }).at === "number";
}
export function isPongMessage(data: unknown): data is PongMessage {
  return typeof data === "object" && data !== null && (data as { k?: unknown }).k === "pong" && typeof (data as { at?: unknown }).at === "number";
}
/** Seconds between two probes. One a second is what the game's own F12 dialog refreshes at. */
const PING_EVERY = 1;
/** A monotonic millisecond clock, in the browser and in the headless tests alike. */
const nowMs = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** One seated slot: the player number and, for a human, the relay peer sitting in it. Same
 *  shape `CommandRouter` takes, and for the same reason — it comes straight off `StartMatch`. */
export interface LinkSeat {
  id: number;
  peer?: number;
}

/** What the host must be able to answer per recipient. Injected rather than reached for, so
 *  this module needs neither `VisionSet` nor `GhostMemory` in its import closure and a test can
 *  pass two closures. Same shape as `teamOf` in item 1c. */
export interface HostSources {
  /** Every player the host is answering for, and the eyes to answer with. */
  viewers(): Iterable<{ player: number; viewer: SnapshotViewer }>;
  /** Buildings this recipient still believes are standing (`GhostMemory.ghostsFor`). */
  ghostsFor(player: number): UnitSnapshot[];
  /** `Authority.applied` — how many commands this world has taken. Stamped into every
   *  snapshot so a client can tell whether diffing it against its own sim means anything
   *  (docs/multiplayer.md Phase F item 5). Injected like the rest, so this module still needs
   *  neither `Authority` nor a `SimWorld` in its import closure. */
  commandsApplied(): number;
  /** This recipient's creep-camp minimap markers (`RtsController.creepCamps(viewpoint)`).
   *  Optional so a test's two-closure stub keeps compiling; absent reads as no camps. */
  creepCampsFor?(player: number): Array<{ x: number; y: number; level: number }>;
  /** The spell/ability presentation events the host's sim queued since the last ask —
   *  drained EVERY tick (they are gone from the sim's queues once its own renderer runs)
   *  and buffered here until the next due broadcast flushes them per recipient. Optional
   *  for the same stub reason; absent reads as a match with no spells. */
  drainFx?(): FxSnapshot;
  /** Units that died since the last ask, with where they fell. Unlike `drainFx` these flush
   *  on EVERY send (see `WorldSnapshot.deaths` for why); the client's handling is idempotent
   *  so the repeat a later due broadcast may carry is ignored. */
  drainDeaths?(): WireDeath[];
  /** Ground items consumed or destroyed since the last ask (`WorldSnapshot.itemDeaths`), sent as
   *  `drainDeaths` is. Optional for the stub reason. */
  drainItemDeaths?(): WireDeath[];
  /** Trees felled since the last ask (`SimWorld.drainFelledForWire`), for the felled-tree lane
   *  (`WorldSnapshot.felledTrees`). Optional for the stub reason. */
  drainFelledTrees?(): TreeNews[];
  /** Trees that turned sickly since the last ask (`WorldSnapshot.blightedTrees`). */
  drainBlightedTrees?(): TreeNews[];
  /** The engine's announcements since the last ask (`SimWorld.drainNoticesForWire`), for the
   *  notices lane (`WorldSnapshot.notices`), and the alliance test that decides whose alerts a
   *  recipient hears. Optional for the stub reason. */
  drainNotices?(): WireNotices;
  coAllied?(a: number, b: number): boolean;
  /** The attack, death and item reveals this recipient's side is owed right now (WorldSnapshot.
   *  reveals). Optional for the stub reason. */
  revealsFor?(player: number): WireReveals;
  /** The spell fields and teleport channels this recipient has eyes on (WorldSnapshot.live).
   *  Optional for the stub reason. */
  liveViewsFor?(player: number): { fields: SpellFieldView[]; teleports: TeleportView[] };
  /** The observer lane (`WorldSnapshot.watched`) for this recipient, or null when the
   *  recipient is a player — a player is told nobody else's bank. Optional for the stub reason. */
  watchedFor?(player: number): WatchedPlayer[] | null;
  /** The ally lane (`WorldSnapshot.allies`) for this recipient — its team-mates' banks — or
   *  null when it has none. Optional for the stub reason. */
  alliesFor?(player: number): Array<{ player: number; gold: number; lumber: number }> | null;
  /** The shared-control lane (`WorldSnapshot.control` + `allyCommanded`) for this recipient,
   *  or null when nobody shares control with it and none of its units is an ally's to drive.
   *  Optional for the stub reason. */
  controlFor?(player: number): Pick<WorldSnapshot, "control" | "allyCommanded"> | null;
}

/** How often the host emits. 20 Hz.
 *
 *  The march 10 → 20 → 30 → 60 tracked playtests calling the client sluggish, and what held it
 *  at 30 for a while was the WIRE — until the binary hot lane (`snapshotWire.ts`,
 *  PROTOCOL_VERSION 10) shrank a payload 7–9x and 60 Hz cost less than 30 Hz JSON had. It came
 *  back DOWN to 20 when the OpenWar3 server (src/net/officialServer.ts) made the wire a BILL:
 *  every payload a player has no direct link for (src/net/directLink.ts) goes host → relay →
 *  player, the relay's egress is what Railway charges for, and the host's own upload carries one
 *  stream per player either way — a third of the cadence is a third of both.
 *
 *  What keeps 20 Hz from LOOKING like 20 Hz is the client's pose buffer (src/game/poseInterp.ts):
 *  measured over a simulated wire (tools/tests/pose-interp-test.cjs), a unit walks steadier at 20 Hz
 *  buffered than it did at 60 Hz with the old glide, for about one interval more of drawn delay.
 *  A client's own ORDERS are not paced by this at all: `expedite` sends the payload carrying a
 *  command's first consequences the tick it is applied. Going further (more recipients, bigger
 *  maps) wants the deferred DELTA encoding — per-client ack tracking and keyframe recovery —
 *  not a smaller constant. */
export const SNAPSHOT_INTERVAL = 1 / 20;

/**
 * Everything the match needs to join the wire, assembled where the lobby still exists.
 *
 * The LAN screen is the only place that knows all four of these at once, and it stops existing
 * the moment the match starts (`glue.dispose()`), so they are handed over rather than looked up
 * later. `localPlayer` is the SLOT, not the relay peer: the two are different numbering and
 * conflating them is how a client ends up filtering snapshots addressed to it.
 */
export interface MatchLinkSetup {
  channel: MatchChannel;
  /** This machine's player slot — `slots.find(s => s.peer === myPeerId).id`. */
  localPlayer: number;
  seats: LinkSeat[];
  /** Only the host pumps. Everybody, host included, may receive. */
  isHost: boolean;
  /** The relay peer holding the authoritative sim — where a client SENDS its commands
   *  (item 9b). A client aims at the host specifically rather than broadcasting, because the
   *  model is authoritative-host, not lockstep: only the host applies a command, and every
   *  other client learns the result from its snapshot, not from the command itself. */
  hostPeer: number;
  /** The match is played ALONE, its rules on a thread of this same machine
   *  (docs/rules-thread.md): on the page, the way to ask that thread for something; on the
   *  thread, the way to tell the page. Absent on a match with other people in it. */
  rules?: RulesPort | RulesHere;
}

/** The page's way to its own rules thread (src/rules/rulesThread.ts), beside the match's wire. */
export interface RulesPort {
  ask<T>(what: string, ...args: unknown[]): Promise<T>;
  /** Set by the scene: what the thread has to tell the page (`MapViewerScene.rulesTold`). */
  onTold: (what: string, args: unknown[]) => void;
}

/** The rules thread's own end of it. */
export interface RulesHere {
  tell(what: string, ...args: unknown[]): void;
}

/**
 * Assemble a `MatchLinkSetup` from a room's seating (docs/multiplayer.md item 10b-note).
 *
 * The ONE piece of link wiring that must be identical in production and in any test harness —
 * so it lives here, once, and both `fdfLan` and the dev-LAN boot call it rather than each
 * writing the peer→slot resolution out. Getting that resolution wrong is how a client filters
 * out the very snapshots addressed to it, and a harness that assembled the link differently
 * from production would prove the wrong thing.
 *
 * `myPeer` is the RELAY peer id; the local slot is the seat that peer sits in. The fallback to
 * `myPeer ?? 0` only fires for a seating that names no peer for us, which a real `StartMatch`
 * never produces — it is there so a malformed room degrades to a single-player-shaped answer
 * instead of `undefined`.
 *
 * `hostPeer` is the relay peer of whoever holds the authoritative sim — the room creator. The
 * caller passes it because the seating (`StartMatch.slots`) records a peer per SLOT but does
 * not mark which is the host; the lobby's peer list does (`peers.find(p => p.host)`).
 */
export function matchLinkFrom(
  channel: MatchChannel,
  isHost: boolean,
  slots: ReadonlyArray<{ id: number; peer?: number }>,
  myPeer: number | undefined,
  hostPeer: number,
  /** The Observers bench, already given its player numbers (fdfLan `toConfig`). A watcher is
   *  a recipient like any other — snapshots and chat are ADDRESSED, by peer, so it has to be
   *  in the seating or the host could never find it. */
  observers: ReadonlyArray<{ id: number; peer: number }> = [],
): MatchLinkSetup {
  const seats = [...slots.map((s) => ({ id: s.id, peer: s.peer })), ...observers.map((o) => ({ id: o.id, peer: o.peer }))];
  // Every other person in the match, for the direct links (src/net/directLink.ts): each client
  // opens one to the host, and a broadcast is sent to each of these by whichever path it has.
  const peers = [...new Set(seats.map((s) => s.peer).filter((p): p is number => p !== undefined && p !== myPeer))];
  return {
    channel: myPeer === undefined ? channel : withDirectLinks(channel, { self: myPeer, hostPeer, isHost, peers }),
    localPlayer: seats.find((s) => s.peer === myPeer)?.id ?? myPeer ?? 0,
    seats,
    isHost,
    hostPeer,
  };
}

export class MatchLink {
  private accum = 0;
  /** The most recent snapshot this client was sent, or null on the host / before the first. */
  private newest: WorldSnapshot | null = null;
  /** Findings from the last comparison, for whoever wants to show them. */
  private lastFindings: Divergence[] = [];
  /** Snapshots dropped for arriving out of order. A rising count is itself a diagnostic. */
  stale = 0;
  /** Snapshots accepted (newer than what we held). On a client this rising is proof the pipe
   *  is alive; staying at 0 while in a match is proof it is not. */
  received = 0;

  /**
   * A command arrived from a client (host side only). The controller wires this to
   * `CommandRouter` + `Authority.execute` — the identity check stays out here, in `MatchLink`,
   * so this module keeps neither `Authority` nor the command vocabulary in its import closure
   * beyond the wire envelope. Default no-op: a client sets nothing and receives nothing.
   */
  onCommand: (from: number, cmd: CommandMessage) => void = () => {};

  /**
   * The authority raised a dialog for us (client side only) — in v1 that is the melee
   * victory/defeat screen. Default no-op: the host raises its own and never receives one.
   */
  onDialog: (msg: DialogMessage) => void = () => {};

  /** The authority refused one of our commands (client side only). Default no-op. */
  onRefusal: (msg: RefusalMessage) => void = () => {};

  /** A chat line to act on. On the HOST that means "route and show it"; on a client, "show it"
   *  — the host has already decided this machine was meant to hear it. */
  onChatSaid: (line: ChatLine) => void = () => {};

  /** A minimap signal to act on — the chat split again. On the HOST it is a client asking to
   *  signal (route it to that player's allies and show it if we are one); on a client, the
   *  host's ruling that we are one of the allies who sees it. */
  onSignal: (from: number, x: number, y: number) => void = () => {};
  /** Voice: on the host a client's slice (stamped), on a client the host's routed ruling. */
  onVoice: (from: number, data: string) => void = () => {};

  /** Host side: this player asked to stop or restart the match. The sender is the relay's
   *  stamp, never the payload's. Whether they may is the authority's ruling, not this
   *  module's — it only says who asked. */
  onPauseAsked: (player: number, on: boolean) => void = () => {};

  /** Client side: the host's ruling on the pause. Take it as given. */
  onPauseRuled: (msg: PauseStateMessage) => void = () => {};

  /** Client side: who the host is waiting for (`SuspendMessage`). Heard from the HOST only. */
  onSuspend: (msg: SuspendMessage) => void = () => {};

  /** Host side: this player is leaving and wants the score screen's table (`scorereq`). */
  onScoresAsked: (player: number) => void = () => {};

  /** Client side: the host's table, answering our `scorereq`. */
  onScores: (scores: ScoreTable) => void = () => {};

  /** Host side: a batch of one player's input track (`InputsMessage`), not yet checked. */
  onInputs: (player: number, scheme: string, samples: unknown[], id?: string) => void = () => {};

  /** Client side: the match's replay, whole, as the host sent it at the end (`ReplayPartMessage`). */
  onReplay: (bytes: Uint8Array) => void = () => {};
  /** The pieces of the replay arriving, by index. */
  private replayParts: Array<Uint8Array | undefined> = [];
  private replayOf = 0;

  /** Host side: commands received per peer, stamped into that peer's payloads as
   *  `WorldSnapshot.ack`. Per PEER, not per player — it counts what came down that wire. */
  private readonly heard = new Map<number, number>();

  /** The last measured round trip to each peer, in ms — see PingMessage. */
  private readonly rtts = new Map<number, number>();
  private pingAccum = PING_EVERY; // the first probe goes out on the first tick

  /** CLIENT: how many messages the host has sent — and whether it is one whose probe never stops, so
   *  that silence MEANS something (`PingMessage.beat`; an older host's stops with the world). */
  hostWords = 0;
  hostBeats = false;

  /** CLIENT: the host has gone quiet (MapViewerScene.watchHost). False if the wire cannot be dialled. */
  hostSilent(): boolean {
    this.channel.hostSilent?.();
    return this.channel.hostSilent !== undefined;
  }

  /** Send the periodic probe. Called every FRAME on host and client alike, in real seconds, and
   *  through a pause too: it is also how a client knows the host is still there. A link is
   *  measured from both ends, since both are waiting on it. A CLIENT probes the host alone: every
   *  order it gives and every payload it draws travels that one link, and a link to another
   *  client stays on the relay (src/net/directLink.ts), where its round trip says nothing about
   *  how this machine plays. */
  tickPing(dt: number): void {
    this.pingAccum += dt;
    if (this.pingAccum < PING_EVERY) return;
    this.pingAccum = 0;
    const host = this.seats.find((s) => s.id === this.localPlayer)?.peer === this.hostPeer;
    this.channel.send({ k: "ping", at: nowMs(), beat: true } satisfies PingMessage, host ? undefined : this.hostPeer);
  }

  /** The slowest link this machine is on, in ms, or null before the first echo has come home. */
  pingMs(): number | null {
    let worst = -1;
    for (const rtt of this.rtts.values()) if (rtt > worst) worst = rtt;
    return worst < 0 ? null : worst;
  }

  /** Host side: tell a peer its command was refused, and with which `[Errors]` voice. */
  sendRefusal(peer: number, key: string): void {
    this.channel.send({ k: "ref", key } satisfies RefusalMessage, peer);
  }

  /** …and a refusal the sim only came to later, told to the PLAYER whose order it was (a Zeppelin
   *  that found only water, a queued unit there is no food for). */
  refusePlayer(player: number, key: string): void {
    const peer = player === this.localPlayer ? undefined : this.peerFor(player);
    if (peer !== undefined) this.sendRefusal(peer, key);
  }

  /**
   * Host side: hand a recipient a dialog its own script will never raise.
   *
   * Addressed to that player's peer, never broadcast — a defeat belongs to one person, and a
   * room-wide "You failed to achieve victory." would be the funniest possible desync. A player
   * with no peer (a computer slot, or the host itself) is skipped: the host's own script
   * already showed it, and nobody is watching an AI's screen.
   */
  sendDialog(player: number, msg: DialogMessage): boolean {
    if (player === this.localPlayer) return false; // our own script raised it; we are looking at it
    const peer = this.peerFor(player);
    if (peer === undefined) return false;
    this.channel.send(msg, peer);
    return true;
  }

  /** Host side: what changed on one player's copy of the map's own screen (game/mapScreen.ts). */
  sendMapScreen(player: number, msg: MapScreenMessage): boolean {
    const peer = player === this.localPlayer ? undefined : this.peerFor(player);
    if (peer === undefined) return false;
    this.channel.send(msg, peer);
    return true;
  }

  /** Client side: ask for the whole of it, having just arrived. */
  askMapScreen(): void {
    this.channel.send({ k: "scrreq" } satisfies MapScreenRequest, this.hostPeer);
  }

  /** Client side: our player did something to one of the map's own frames. */
  sendMapFrame(frame: number, event: number): void {
    this.channel.send({ k: "scrfr", f: frame, e: event } satisfies MapFrameMessage, this.hostPeer);
  }
  /** Host side: …and who says so. */
  onMapFrame: (player: number, frame: number, event: number) => void = () => {};

  /** Client side: our player pressed an arrow key, or let go of one. */
  sendMapArrow(event: number, meta: number, down: boolean): void {
    this.channel.send({ k: "scrkey", e: event, m: meta, d: down } satisfies MapArrowMessage, this.hostPeer);
  }
  /** Host side: …and who did. */
  onMapArrow: (player: number, event: number, meta: number, down: boolean) => void = () => {};

  /** Client side: …and here it is. */
  onMapScreen: (msg: MapScreenMessage) => void = () => {};
  /** A player's connection came back: they are owed whatever is only ever sent as it changes. */
  onPlayerBack: (player: number) => void = () => {};

  constructor(
    private readonly channel: MatchChannel,
    /** This machine's own slot. A snapshot addressed to anybody else is a routing bug. */
    private readonly localPlayer: number,
    /** Seating, for peer→player. Empty on a client that only receives. */
    private readonly seats: readonly LinkSeat[] = [],
    /** The authoritative sim's relay peer — where `sendCommand` aims. */
    private readonly hostPeer: number = 0,
  ) {
    // The channel hands us everything that is not `start`; we demux the two kinds of game
    // traffic — snapshots the host emits, commands a client sends — and pass anything else
    // through, so a future message type does not have to touch this seam.
    const previous = channel.onPeerData;
    channel.onPeerData = (from, data) => {
      // Everything the HOST tells a client — the world, its rulings on chat, voice, signals and
      // the pause, a dialog, a refusal, the score table — is taken from the host's peer ONLY.
      // The relay lets any peer address any other, so without this a client could speak in
      // chat as anybody (the very forgery ChatMessage's stamp is there to prevent), hand
      // another client a forged world, raise a forged dialog or freeze it with a forged pause.
      // `suspend` and `replaypart` were already gated this way; this is the same rule for all.
      const fromHost = from === this.hostPeer;
      if (fromHost) {
        this.hostWords++;
        if (isPingMessage(data) && data.beat) this.hostBeats = true;
      }
      if (isWireSnapshotMessage(data)) { if (fromHost) this.receive(decodeSnapshot(data.snap)); }
      else if (isSnapshotMessage(data)) { if (fromHost) this.receive(data.snap); }
      else if (isCommandMessage(data)) {
        // Counted BEFORE it is judged: a dropped or refused command is still one the client
        // is no longer waiting on (WorldSnapshot.ack).
        this.heard.set(from, (this.heard.get(from) ?? 0) + 1);
        this.onCommand(from, data);
      }
      else if (isDialogMessage(data)) { if (fromHost) this.onDialog(data); }
      else if (isMapScreenMessage(data)) { if (fromHost) this.onMapScreen(data); }
      else if (isMapScreenRequest(data)) {
        const player = this.seats.find((s) => s.peer === from)?.id;
        if (player !== undefined) this.onPlayerBack(player);
      }
      else if (isMapFrameMessage(data)) {
        const player = this.seats.find((s) => s.peer === from)?.id;
        if (player !== undefined) this.onMapFrame(player, data.f, data.e);
      }
      else if (isMapArrowMessage(data)) {
        const player = this.seats.find((s) => s.peer === from)?.id;
        if (player !== undefined) this.onMapArrow(player, data.e, data.m, data.d);
      }
      else if (isRefusalMessage(data)) { if (fromHost) this.onRefusal(data); }
      // Host side: a client asking to say something. The sender is the RELAY's stamp, never
      // the payload's — see ChatMessage. A peer holding no seat is simply not heard.
      else if (isChatMessage(data)) {
        const player = this.seats.find((s) => s.peer === from)?.id;
        if (player !== undefined) this.onChatSaid({ from: player, text: data.text, target: data.target });
      }
      // Client side: the host's ruling on something somebody said.
      else if (isChatSaidMessage(data)) { if (fromHost) this.onChatSaid({ from: data.from, text: data.text, target: data.target }); }
      else if (isVoiceMessage(data)) {
        const player = this.seats.find((s) => s.peer === from)?.id;
        if (player !== undefined) this.onVoice(player, data.d);
      } else if (isVoiceSentMessage(data)) { if (fromHost) this.onVoice(data.from, data.d); }
      // Host side: a client's minimap signal, stamped with the relay's sender like chat.
      else if (isSignalMessage(data)) {
        const player = this.seats.find((s) => s.peer === from)?.id;
        if (player !== undefined) this.onSignal(player, data.x, data.y);
      }
      // Client side: an ally's signal the host routed to us.
      else if (isSignalSentMessage(data)) { if (fromHost) this.onSignal(data.from, data.x, data.y); }
      // Host side: somebody wants the match stopped (or started again). Stamped, like chat.
      else if (isPauseRequestMessage(data)) {
        const player = this.seats.find((s) => s.peer === from)?.id;
        if (player !== undefined) this.onPauseAsked(player, data.on);
      }
      // Client side: it IS stopped (or running again), and here is who did it.
      else if (isPauseStateMessage(data)) { if (fromHost) this.onPauseRuled(data); }
      // Client side: the host is waiting for a dropped player. Only the host may say so — a
      // client that could freeze the room with a forged one could hold the match hostage.
      else if (isSuspendMessage(data)) {
        if (fromHost) this.onSuspend(data);
      }
      // Host side: a player on their way out asking for the score table. Stamped, like chat.
      else if (isScoreRequestMessage(data)) {
        const player = this.seats.find((s) => s.peer === from)?.id;
        if (player !== undefined) this.onScoresAsked(player);
      }
      // Client side: the table we asked for.
      else if (isScoresMessage(data)) { if (fromHost) this.onScores(data.scores); }
      // Host side: a batch of a player's input track. Stamped, like chat.
      else if (isInputsMessage(data)) {
        const player = this.seats.find((s) => s.peer === from)?.id;
        if (player !== undefined) this.onInputs(player, data.scheme, data.samples, data.id);
      }
      // Client side: a piece of the match's replay, from the HOST only.
      else if (isReplayPartMessage(data)) {
        if (fromHost) this.takeReplayPart(data);
      }
      // A probe: echo the sender's clock straight back to the sender. Theirs, not ours.
      else if (isPingMessage(data)) this.channel.send({ k: "pong", at: data.at } satisfies PongMessage, from);
      // Our probe come home: the clock it carries is the one we stamped.
      else if (isPongMessage(data)) {
        const rtt = nowMs() - data.at;
        if (Number.isFinite(rtt) && rtt >= 0) this.rtts.set(from, rtt);
      }
      else previous(from, data);
    };
    // A returning peer is owed the world it missed, and owed it NOW rather than whenever the
    // cadence next comes round (item 11b). Subscribed here, the same way as `onPeerData`, so
    // the catch-up cannot be forgotten by whoever assembles the link.
    const previousRejoin = channel.onPeerRejoin;
    channel.onPeerRejoin = (peer) => {
      this.owed.add(peer);
      this.felled.forget(peer);
      this.blighted.forget(peer);
      const player = this.seats.find((s) => s.peer === peer)?.id;
      if (player !== undefined) this.onPlayerBack(player);
      previousRejoin(peer);
    };
  }

  /**
   * Peers that came back and have not yet been caught up.
   *
   * A set rather than a flag: two players can reconnect in the same tick, and serving only the
   * last one to arrive is the kind of bug that shows up once in fifty matches. Only the host
   * ever drains it (`tickHost`); on a client it stays empty in practice — a client is told
   * about a rejoin too, but it is bounded by the room size and nothing reads it.
   */
  private readonly owed = new Set<number>();
  /** The rules thread, mid-way through several steps of one frame: the next step's payload will
   *  replace this one's before the page can look, so only the last one is built. */
  hold = false;

  /**
   * Client side: send one of the local player's commands to the host's authoritative sim.
   *
   * Aimed at `hostPeer`, not broadcast: this is authoritative-host, so only the host applies
   * it, and every other client sees the effect through its snapshot rather than by replaying
   * the command. Broadcasting would instead make every client apply every command — lockstep,
   * a different design with a different desync surface.
   */
  sendCommand(cmd: Command): void {
    this.channel.send(commandMessage(cmd), this.hostPeer);
  }

  /** Client side: ask the host to say this for us. We do not show it yet — the host decides
   *  who hears it, ourselves included, and its ruling comes back as `chats`. */
  askToSay(text: string, target: ChatTarget): void {
    this.channel.send({ k: "chat", text, target } satisfies ChatMessage, this.hostPeer);
  }

  /** Client side: ask the host to stop or restart the match. Nothing stops here until the
   *  ruling comes back — see `PauseStateMessage`. */
  askToPause(on: boolean): void {
    this.channel.send({ k: "pausereq", on } satisfies PauseRequestMessage, this.hostPeer);
  }

  /** Client side: ask the host for the score table before hanging up (`ScoreRequestMessage`). */
  askForScores(): void {
    this.channel.send({ k: "scorereq" } satisfies ScoreRequestMessage, this.hostPeer);
  }

  /** Client side: send the host a batch of our own input track (`InputsMessage`). */
  sendInputs(scheme: string, samples: unknown[], id?: string): void {
    for (let at = 0; at < samples.length; at += INPUTS_MAX_BATCH) {
      this.channel.send({ k: "inputs", scheme, samples: samples.slice(at, at + INPUTS_MAX_BATCH), ...(id ? { id } : {}) } satisfies InputsMessage, this.hostPeer);
    }
  }

  /** Host side: the game is over — hand every peer the replay (`ReplayPartMessage`). Broadcast:
   *  the file is the same for everybody. */
  sendReplay(bytes: Uint8Array): void {
    const of = Math.max(1, Math.ceil(bytes.length / REPLAY_PART));
    if (of > REPLAY_MAX_PARTS) return;
    for (let n = 0; n < of; n++) {
      this.channel.send({ k: "replaypart", n, of, data: toBase64(bytes.subarray(n * REPLAY_PART, (n + 1) * REPLAY_PART)) } satisfies ReplayPartMessage);
    }
  }

  private takeReplayPart(part: ReplayPartMessage): void {
    if (part.of !== this.replayOf) {
      this.replayOf = part.of;
      this.replayParts = new Array(part.of);
    }
    try {
      this.replayParts[part.n] = fromBase64(part.data);
    } catch {
      return;
    }
    if (this.replayParts.some((p) => !p) || this.replayParts.length !== this.replayOf) return;
    const all = this.replayParts as Uint8Array[];
    const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of all) {
      out.set(p, at);
      at += p.length;
    }
    this.replayParts = [];
    this.replayOf = 0;
    this.onReplay(out);
  }

  /** Host side: answer one player's `scorereq`. */
  sendScores(player: number, scores: ScoreTable): void {
    const peer = this.peerFor(player);
    if (peer !== undefined) this.channel.send({ k: "scores", scores } satisfies ScoresMessage, peer);
  }

  /** Host side: tell the whole room how the match now stands. Broadcast, unlike a dialog or a
   *  refusal: a pause is the one thing everybody is inside of at once. */
  rulePause(msg: PauseStateMessage): void {
    this.channel.send(msg);
  }

  /** Host side: tell the room who it is waiting for. Broadcast, like the pause. */
  ruleSuspend(msg: SuspendMessage): void {
    this.channel.send(msg);
  }

  /** Host side: the countdown for this player ran out — let their held seat go at the relay. */
  dropPlayer(player: number): void {
    const peer = this.peerFor(player);
    if (peer !== undefined) this.channel.dropPeer?.(peer);
  }

  /** Host side: tell ONE player their pause was refused. Addressed, like a dialog — being out
   *  of timeouts is that player's business and nobody else's. */
  denyPause(player: number, msg: PauseStateMessage): void {
    const peer = this.peerFor(player);
    if (peer !== undefined) this.channel.send(msg, peer);
  }

  /** Host side: tell one player what was said. Skips the host's own seat and computer slots —
   *  the host shows its own copy directly, and nobody is reading an AI's chat. */
  relaySaid(player: number, line: ChatLine): void {
    if (player === this.localPlayer) return;
    const peer = this.peerFor(player);
    if (peer === undefined) return;
    this.channel.send({ k: "chats", from: line.from, text: line.text, target: line.target } satisfies ChatSaidMessage, peer);
  }

  /** Client side: hand the host a slice of our voice to route. */
  askToTalk(data: string): void {
    this.channel.send({ k: "vox", d: data } satisfies VoiceMessage, this.hostPeer);
  }

  /** Host side: play one slice of `from`'s voice to one listener. */
  relayVoice(player: number, from: number, data: string): void {
    if (player === this.localPlayer) return;
    const peer = this.peerFor(player);
    if (peer === undefined) return;
    this.channel.send({ k: "voxs", from, d: data } satisfies VoiceSentMessage, peer);
  }

  /** Client side: ask the host to put a signal on our allies' minimaps. Nothing is shown here
   *  until the host routes it back — the same rule `askToSay` follows. */
  askToSignal(x: number, y: number): void {
    this.channel.send({ k: "signal", x, y } satisfies SignalMessage, this.hostPeer);
  }

  /** Host side: hand one ally the signal `from` raised. The host decided who is an ally. */
  relaySignal(player: number, from: number, x: number, y: number): void {
    if (player === this.localPlayer) return;
    const peer = this.peerFor(player);
    if (peer === undefined) return;
    this.channel.send({ k: "signals", from, x, y } satisfies SignalSentMessage, peer);
  }

  /** The peer sitting behind a player slot — the reverse of `CommandRouter`'s lookup, because
   *  the host ADDRESSES snapshots rather than judging them. */
  private peerFor(player: number): number | undefined {
    return this.seats.find((s) => s.id === player)?.peer;
  }

  /**
   * Host side: emit one snapshot per remote recipient, at most every `SNAPSHOT_INTERVAL` —
   * plus, off that cadence, an immediate one to anybody who has just reconnected (item 11b).
   *
   * The host's OWN seat is skipped: it is already looking at the authoritative world, and
   * sending it to itself through the relay would be a round trip to learn what it already
   * knows. A computer slot is skipped too — it has no peer and nothing to render.
   *
   * **The cadence gate belongs to the BROADCAST, not to the catch-up**, which is the whole of
   * this method's shape. A reconnected player is holding a world that stopped when their
   * connection did; making them wait out a tick they have no stake in is the same delay the
   * relay just worked to avoid. So `due` gates the everyone-loop and `owed` cuts across it,
   * and a catch-up neither resets the cadence clock nor postpones the next broadcast.
   *
   * **"A FULL snapshot" costs nothing extra today, and the wording is a promise for later.**
   * `snapshotFor` builds the whole recipient-visible world every time — there are no deltas —
   * so the catch-up is the same call the broadcast makes. The day a delta encoding arrives
   * (Open questions: "JSON first, binary when it hurts"), this is the one send site that must
   * stay whole, because a delta against a world the recipient never received is noise.
   */
  tickHost(dt: number, world: SnapshotWorld, sources: HostSources, time: number): number {
    // Presentation events are drained EVERY tick — the sim's own queues empty when the
    // host's renderer runs — and buffered until a due broadcast flushes them. Capped so a
    // spell-storm during a long between-sends stall cannot grow the buffer without bound.
    const fx = sources.drainFx?.();
    if (fx) {
      addFx(this.fxBuf, fx);
      capFx(this.fxBuf);
    }
    const deaths = sources.drainDeaths?.();
    if (deaths?.length) this.deathBuf.push(...deaths);
    const itemDeaths = sources.drainItemDeaths?.();
    if (itemDeaths?.length) this.itemDeathBuf.push(...itemDeaths);
    const notices = sources.drainNotices?.();
    if (notices) {
      this.noticeBuf.alerts.push(...notices.alerts);
      this.noticeBuf.built.push(...notices.built);
      this.noticeBuf.researched.push(...notices.researched);
      this.noticeBuf.upgraded.push(...notices.upgraded);
      this.noticeBuf.trained.push(...notices.trained);
      this.noticeBuf.levelUps.push(...notices.levelUps);
      this.noticeBuf.possessed.push(...notices.possessed);
    }
    this.felled.add(sources.drainFelledTrees?.());
    this.blighted.add(sources.drainBlightedTrees?.());
    this.accum += dt;
    // The host steps at this very rate (game/simRate.ts), so every step is due. The hair of slack
    // is for steps whose floating-point sum falls a whisker short of the interval.
    if (this.hold) return 0;
    const due = this.accum >= SNAPSHOT_INTERVAL - 1e-6;
    if (due) this.accum = 0;
    if (!due && this.owed.size === 0) return 0;
    let sent = 0;
    for (const { player, viewer } of sources.viewers()) {
      if (player === this.localPlayer) continue;
      const peer = this.peerFor(player);
      if (peer === undefined) continue; // a computer slot: nobody is watching
      if (!due && !this.owed.has(peer)) continue; // off-cadence: only the returning peers
      const watched = sources.watchedFor?.(player);
      const snap = snapshotFor(world, viewer, player, time, sources.ghostsFor(player), sources.commandsApplied(), sources.creepCampsFor?.(player) ?? [], !!watched);
      if (watched) snap.watched = watched;
      const allies = sources.alliesFor?.(player);
      if (allies) snap.allies = allies;
      const control = sources.controlFor?.(player);
      if (control?.control) snap.control = control.control;
      if (control?.allyCommanded) snap.allyCommanded = control.allyCommanded;
      snap.ack = this.heard.get(peer) ?? 0;
      // Fx ride DUE broadcasts only: an expedited or rejoin catch-up send would otherwise
      // replay the same burst again at the next cadence. Filtered per recipient by
      // eyes-on-the-spot — the same "in your eyes or absent" rule items and missiles use.
      if (due) {
        snap.fx = {
          // …a reveal's marker to everybody, a `team` one to its side. The `team` test asks that the
          // effect WAS stamped: an unstamped one must never pass on a match, and a viewer that
          // carries no team (the loopback harness's stub did not, after #201) would otherwise
          // match every unstamped burst — `undefined === undefined` — and leak it through fog.
          effects: this.fxBuf.effects.filter((e) => e.global || (e.team !== undefined && e.team === viewer.team) || !viewer.fogBlocksAt(e)),
          splats: this.fxBuf.splats.filter((e) => !viewer.fogBlocksAt(e)),
          // A bolt is AoI-tested at its caster's end (`sx`/`sy`) — the same eyes-on-the-spot
          // rule as everything else here, applied to the end the spell was cast from.
          lightnings: this.fxBuf.lightnings.filter((e) => !viewer.fogBlocksAt({ x: e.sx, y: e.sy })),
          lightningStops: this.fxBuf.lightningStops,
          castStarts: this.fxBuf.castStarts.filter((e) => !viewer.fogBlocksAt(e)),
          castFires: this.fxBuf.castFires.filter((e) => !viewer.fogBlocksAt(e)),
          // Combat text passes the eyes-on-the-spot test like everything else here, AND an
          // ADDRESS test: a `gold` credit is only ever the receiving player's business, so it
          // never enters anyone else's payload (CombatText.forPlayer). A crit and a deny are
          // public and carry -1.
          texts: this.fxBuf.texts.filter((e) => (e.forPlayer < 0 || e.forPlayer === player) && !viewer.fogBlocksAt(e)),
          noises: this.fxBuf.noises.filter((e) => !viewer.fogBlocksAt(e)),
          treeHits: this.fxBuf.treeHits.filter((e) => !viewer.fogBlocksAt(e)),
          pickups: this.fxBuf.pickups.filter((e) => !viewer.fogBlocksAt(e)),
          mirrors: this.fxBuf.mirrors.filter((e) => !viewer.fogBlocksAt({ x: e.sx, y: e.sy })),
        };
        // Whose news each notice is (WorldSnapshot.notices): an alert is its owner's and their
        // allies' — no fog test, since being told your ally's base is under attack is the point
        // — and a completion is only ever the owner's.
        const b = this.noticeBuf;
        if (Object.values(b).some((lane) => lane.length)) {
          const alerts = b.alerts.filter((a) => a.player === player || (sources.coAllied?.(a.player, player) ?? false));
          const built = b.built.filter((c) => c.owner === player);
          const researched = b.researched.filter((c) => c.owner === player);
          const upgraded = b.upgraded.filter((c) => c.owner === player);
          const trained = b.trained.filter((c) => c.owner === player);
          const levelUps = b.levelUps.filter((l) => !viewer.fogBlocksAt(l));
          const possessed = b.possessed.filter((c) => c.player === player);
          const mine: WireNotices = { alerts, built, researched, upgraded, trained, levelUps, possessed };
          if (Object.values(mine).some((lane) => lane.length)) snap.notices = mine;
        }
      }
      // Deaths ride EVERY send — the record's absence does too, and the death must never
      // arrive after the silent retire it exists to prevent. Idempotent on the client, so
      // the repeat between an expedited send and the due broadcast costs nothing.
      snap.deaths = this.deathBuf.filter((d) => !viewer.fogBlocksAt(d));
      const itemDeaths = this.itemDeathBuf.filter((d) => !viewer.fogBlocksAt(d));
      if (itemDeaths.length) snap.itemDeaths = itemDeaths;
      const reveals = sources.revealsFor?.(player);
      if (reveals && (reveals.attack.length || reveals.death.length || reveals.item.length)) snap.reveals = reveals;
      const live = sources.liveViewsFor?.(player);
      if (live && (live.fields.length || live.teleports.length)) snap.live = live;
      // Felled trees: every one this recipient has not been told of yet and now has eyes on
      // (WorldSnapshot.felledTrees). The log is the whole match's, so a tree that fell in the
      // dark is told the first payload after somebody on that side looks at the spot.
      // Only the trees this peer has NOT been told of are looked at, and only on the cadence:
      // what is left in the list is exactly what that side has not laid eyes on yet.
      if (due) {
        const down = this.felled.seenBy(peer, viewer);
        if (down.length) snap.felledTrees = down;
        const turned = this.blighted.seenBy(peer, viewer);
        if (turned.length) snap.blightedTrees = turned;
      }
      // The hot lanes go binary HERE, after fx/deaths are seated — the encoder reads the
      // finished payload once. Encoding per recipient is the cost of AoI: no two payloads
      // share a byte, because no two recipients are entitled to the same world.
      this.channel.send({ k: "snapw", snap: encodeSnapshot(snap) } satisfies WireSnapshotMessage, peer);
      sent++;
      this.emitted++;
    }
    if (due) {
      this.fxBuf = emptyFx();
      this.deathBuf = [];
      this.itemDeathBuf = [];
      this.noticeBuf = emptyNotices();
    }
    // Cleared whether or not a seat was found for them: an unseated peer is a routing bug to
    // notice elsewhere, not a debt to keep re-paying every tick for the rest of the match.
    this.owed.clear();
    return sent;
  }

  private fxBuf: FxSnapshot = emptyFx();
  private deathBuf: WireDeath[] = [];
  private itemDeathBuf: WireDeath[] = [];
  private noticeBuf: WireNotices = emptyNotices();
  /** Every tree felled this match, and per PEER the ones it has not yet been told of
   *  (WorldSnapshot.felledTrees). A returning peer starts again from the whole log
   *  (`onPeerRejoin`) — a repeat is a no-op on a client, a miss is a tree that stands for ever. */
  private readonly felled = new TreeNewsLane();
  /** …and every tree that turned sickly (WorldSnapshot.blightedTrees). */
  private readonly blighted = new TreeNewsLane();

  /**
   * A command from this peer was just applied — owe it a snapshot NOW rather than at the
   * cadence (docs/multiplayer.md item 9d). The cadence is half of a client's order-to-motion
   * latency; expediting the one payload that carries the command's first consequences cuts
   * that half to a single sim tick. Reuses the rejoin catch-up mechanism (`owed`), and pays
   * the same way: once, off-cadence, without disturbing the broadcast clock.
   */
  expedite(peer: number): void {
    this.owed.add(peer);
  }

  /**
   * Client side: take delivery.
   *
   * Two things are refused rather than rendered. A snapshot addressed to somebody else is a
   * routing bug, and `WorldSnapshot.recipient` is carried in the payload (item 5) precisely so
   * it can be NOTICED instead of quietly drawn as if it were ours. And one older than what we
   * already hold is dropped — over a relay, "arrived later" and "happened later" are different
   * claims, and rendering an older world would jerk every unit backwards.
   */
  private receive(snap: WorldSnapshot): void {
    if (snap.recipient !== this.localPlayer) return;
    if (this.newest && snap.time <= this.newest.time) {
      this.stale++;
      return;
    }
    this.newest = snap;
    this.received++;
    // EVENTS are accumulated from every ACCEPTED payload, not read off `latest()` by the
    // consumer — because `latest()` keeps only the newest and the consumer applies once
    // per frame. At 60 Hz every broadcast is due, so each fx burst and each death rides
    // exactly ONE payload; a client rendering slower than the wire supersedes payloads it
    // never applied, and reading events off the applied one silently dropped the rest —
    // a spell with no burst, a death with no collapse, the exact bugs items 16/17 fixed.
    // STATE needs no such care: the newest payload is the whole of it.
    const fx = snap.fx;
    if (fx) {
      addFx(this.pendingFx, fx);
      capFx(this.pendingFx); // a wedged consumer must not grow this forever
    }
    // A Map, because a death may legitimately ride twice (an off-cadence expedited send
    // plus the due broadcast that follows) and the collapse must play once.
    for (const d of snap.deaths ?? []) this.pendingDeaths.set(d.id, d);
    for (const d of snap.itemDeaths ?? []) this.pendingItemDeaths.add(d.id);
    // Felled trees are events too, and a superseded payload's must still land.
    for (const id of snap.felledTrees ?? []) this.pendingFelled.add(id);
    for (const id of snap.blightedTrees ?? []) this.pendingBlighted.add(id);
    const n = snap.notices;
    if (n) {
      this.pendingNotices.alerts.push(...(n.alerts ?? []));
      this.pendingNotices.built.push(...(n.built ?? []));
      this.pendingNotices.researched.push(...(n.researched ?? []));
      this.pendingNotices.upgraded.push(...(n.upgraded ?? []));
      this.pendingNotices.trained.push(...(n.trained ?? []));
      this.pendingNotices.levelUps.push(...(n.levelUps ?? []));
      this.pendingNotices.possessed.push(...(n.possessed ?? []));
    }
  }

  private pendingNotices: WireNotices = emptyNotices();

  /** Client side: every notice received since the last take, across all payloads. */
  takeNotices(): WireNotices {
    const out = this.pendingNotices;
    this.pendingNotices = emptyNotices();
    return out;
  }

  private readonly pendingFelled = new Set<number>();

  /** Client side: every tree the authority reported down since the last take. */
  takeFelledTrees(): number[] {
    if (!this.pendingFelled.size) return [];
    const out = [...this.pendingFelled];
    this.pendingFelled.clear();
    return out;
  }

  private readonly pendingBlighted = new Set<number>();

  /** Client side: every tree the authority reported turned since the last take. */
  takeBlightedTrees(): number[] {
    if (!this.pendingBlighted.size) return [];
    const out = [...this.pendingBlighted];
    this.pendingBlighted.clear();
    return out;
  }

  private pendingFx: FxSnapshot = emptyFx();
  private readonly pendingDeaths = new Map<number, WireDeath>();

  /** Client side: every fx event received since the last take, across ALL payloads —
   *  the applier consumes this alongside applying `latest()`. */
  takeFx(): FxSnapshot {
    const out = this.pendingFx;
    this.pendingFx = emptyFx();
    return out;
  }

  private pendingItemDeaths = new Set<number>();
  /** Client side: every ground item that died since the last take, by id. */
  takeItemDeaths(): ReadonlySet<number> {
    const out = this.pendingItemDeaths;
    if (out.size) this.pendingItemDeaths = new Set();
    return out;
  }

  /** Client side: every death received since the last take, deduped by id. */
  takeDeaths(): WireDeath[] {
    if (!this.pendingDeaths.size) return [];
    const out = [...this.pendingDeaths.values()];
    this.pendingDeaths.clear();
    return out;
  }

  /** The newest snapshot the authority sent this client, or null. */
  latest(): WorldSnapshot | null {
    return this.newest;
  }

  /** How many snapshots this host has emitted this match — the send-side counterpart to
   *  `received`, so a dev heartbeat can show both ends of the pipe. */
  get sent(): number {
    return this.emitted;
  }
  private emitted = 0;

  /**
   * Compare the newest snapshot against what this client simulated for itself, and report.
   *
   * The local world goes through the same `snapshotFor`, with the same viewer and recipient —
   * see `divergence`'s header for why anything else reports the redaction as drift. Returns an
   * empty array when there is nothing to compare yet, which is every tick on the host.
   *
   * **It only means anything while NEITHER world has taken a command** (docs/multiplayer.md
   * Phase F item 5). Sequencing B keeps a client simulating alongside the authority, but that
   * local sim is an uncorrected prediction fed only its OWN input: it applies this player's
   * commands the instant they are issued, the authority applies them a round trip later, and
   * it never hears about anybody else's at all. So the moment a command lands on either side
   * the two are running different matches, and every difference between them is explained by
   * that rather than by a bug. Reporting it anyway is a false positive per moving unit per
   * tick — measured live, an ordinary move order took the log from silent to 13 findings a
   * tick, none of which anyone could have acted on.
   *
   * The window that remains is the valuable one and is not a consolation prize: match start,
   * before any input, is exactly where a seeding, RNG, map-script or unit-placement desync
   * shows itself — and those are real bugs this catches, in the only window it ever could.
   * When the input streams part, it says so once and goes quiet.
   */
  compare(
    world: SnapshotWorld,
    viewer: SnapshotViewer,
    ghosts: UnitSnapshot[] = [],
    /** `Authority.applied` on THIS machine — our half of the input-parity question. */
    localCommands = 0,
  ): Divergence[] {
    const authority = this.newest;
    if (!authority) return [];
    if (authority.commands !== 0 || localCommands !== 0) {
      this.inputsParted = true;
      this.lastFindings = [];
      return this.lastFindings;
    }
    const local = snapshotFor(world, viewer, this.localPlayer, authority.time, ghosts, localCommands);
    this.lastFindings = divergence(authority, local);
    return this.lastFindings;
  }

  /**
   * Has a command been applied on either side, so that the comparison has stopped?
   *
   * Read by the caller to say so ONCE in the console. A detector that simply went silent would
   * be indistinguishable from a detector that was finding nothing, which is the more
   * comfortable of the two readings and the wrong one.
   */
  get comparisonStopped(): boolean {
    return this.inputsParted;
  }
  private inputsParted = false;

  /**
   * The match is over: end the wire (docs/multiplayer.md Phase G item 1).
   *
   * The developer's rule, and it matches WC3: once the victory/defeat screen is up the game is
   * officially decided, so every machine keeping its own private idea of the world from then on
   * costs nothing. What it BUYS is that a finished match stops paying — no snapshots for a game
   * nobody is playing, and the room frees up instead of lingering until somebody clicks away.
   */
  endMatch(): void {
    void this.channel.close?.();
  }

  /** The last comparison's findings, already formatted. For a console line or an overlay. */
  describe(): string[] {
    return this.lastFindings.map(describeDivergence);
  }
}
