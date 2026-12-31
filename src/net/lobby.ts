import { DEFAULT_RELAY_PORT, RELAY_PATH, type StartMatch, type GameMessage, type HostInfo, type PeerInfo, type RoomInfo, type ServerMessage } from "./protocol";
import { edition } from "../data/edition";
import { cleanRooms, cleanServerMessage } from "./wordFilter";
import type { Transport } from "./transportTypes";
import { localStorageStore, reconnectPlan, type RejoinSession, type SessionStore } from "./reconnect";
import { answerMapGet, chunkCount, type MapGet, type MapPart, type MapWire } from "./mapTransfer";

// Client-side LAN lobby state: the game list, the room you are in, and who is in it.
//
// This is the layer the LAN screen (src/ui/fdfLan.ts) renders and nothing else. It holds no
// DOM and no game state — when the match starts, whoever is `isHost` here becomes the
// authority that owns the SimWorld (docs/multiplayer.md).
//
// Note the deliberate split from src/ui/lobby.ts: THAT file is the game-setup contract
// (`MeleeConfig` — races, teams, fog) consumed by the sim. THIS file is the network
// membership of a room. They meet when the host converts peers into `SlotConfig`s at launch.
//
// The transport is INJECTED (a factory), not imported. `WebSocketTransport` reads `import.meta`
// and `window`, which cannot compile to the CommonJS this project's headless tests run as — so
// depending on it would put the whole lobby out of a test's reach. With the dependency inverted
// the lobby imports only `type Transport`, and a test drives it with a fake (item 11a-client).
// The real factory is passed by the caller, which already holds `WebSocketTransport`.

/** What the lobby needs of a transport: the `Transport` seam plus `connect`, which the
 *  in-process transport does not have but a socket-backed one does. */
export type LobbyTransport = Transport & { connect(url?: string): Promise<void> };

/** A report's level and its flat data (protocol.ts `report`). */
export type ReportLevel = "info" | "warn" | "error";
export type ReportData = Record<string, string | number | boolean | null>;
/** Reports kept while no logging server is reachable (`LanLobby.report`). */
const REPORT_QUEUE = 30;

export type LobbyPhase = "offline" | "browsing" | "hosting" | "joined";

/**
 * A game in the LIST, which is not the same thing as a game on our relay.
 *
 * `RoomInfo.id` is minted by one relay and is unique only within it, so the moment the list
 * carries games from more than one machine the ids collide — two hosts both have a room 1. The
 * `key` is what the screen selects by; `source` is which relay to talk to in order to join it,
 * empty for our own.
 */
/** A machine we are watching, as a screen sees it. */
export interface RelayInfo {
  url: string;
  /** Answering right now. False for one that has not been started yet, or has gone away — both
   *  of which are waited out rather than reported as failures. */
  connected: boolean;
  /** Where the address came from. A `typed` one is the player's and only they take it off the
   *  list; a `found` one is the network's (the desktop app's beacon) and comes and goes with the
   *  machine that is broadcasting it, so it is not theirs to remove — it would be back within
   *  two seconds. The `official` ones are the OpenWar3 servers every copy of the game watches
   *  out of the box (src/net/officialServer.ts), and nobody removes them. */
  source: RelaySource;
}

export type RelaySource = "typed" | "found" | "official";

/** Which claim on an address wins when two arrive for the same one: the official server stays
 *  official whoever else types it, and a machine the player typed stays theirs when a beacon
 *  also carries it. */
const SOURCE_RANK: Record<RelaySource, number> = { found: 0, typed: 1, official: 2 };

/** A place a game can be announced (`LanLobby.hostTargets`). */
export interface HostTarget {
  /** The relay's URL — or "" for this machine's own, which the page reaches at its own origin. */
  url: string;
  /** `own` is this machine's relay; the rest are the watched set's own sources. */
  kind: "own" | RelaySource;
}

/** How long between knocks at an address that is not answering. A failed connect on a LAN is
 *  immediate and costs nothing; this is really about how long a player will sit looking at a
 *  list that has not noticed the other machine yet. */
const RETRY_MS = 4000;

interface RemoteRelay {
  /** Null between attempts. */
  transport: LobbyTransport | null;
  rooms: RoomInfo[];
  connected: boolean;
  retry: ReturnType<typeof setTimeout> | null;
  source: RelaySource;
  /** The server runs inside a player's own game (its `hello` carried a `HostInfo`). */
  playerRun?: boolean;
}

export interface ListedRoom extends RoomInfo {
  source: string;
  key: string;
}

export interface LobbyState {
  phase: LobbyPhase;
  rooms: ListedRoom[];
  room: RoomInfo | null;
  peers: PeerInfo[];
  you: PeerInfo | null;
  error: string | null;
  /** What the relay says about THIS machine's reachability, when it is the one serving the page
   *  and therefore in a position to know (`HostInfo`). Null against a standalone or cloud relay,
   *  which is not the same as "unreachable" — it is "nobody can tell you". */
  host: HostInfo | null;
  /** HOST only: the peers fetching the room's map from us right now, each with how much of it
   *  has been sent, 0–100 (net/mapTransfer.ts). They are in the room but not yet in the GAME —
   *  the seating leaves them out of a start until it has arrived (net/lobbySetup.ts). */
  downloads: Record<number, number>;
}

const EMPTY: LobbyState = {
  phase: "offline",
  rooms: [],
  room: null,
  peers: [],
  you: null,
  error: null,
  host: null,
  downloads: {},
};

/**
 * Turn what a person types into a relay URL, or null if it is not one.
 *
 * What they have in their hand is whatever the host's lobby offered to copy — today
 * `http://192.168.1.42:8787` — but people also type the bare address off a screen, and paste
 * things with spaces on the end. So every spelling of the same machine is accepted and folded
 * into the one form the transport wants.
 *
 * A bare address with no port gets the DESKTOP GAME's port, because that is who is typing: a
 * dev server is reached by people who know they are on 5173 and can say so.
 *
 * Except a PUBLIC hostname with no port, which is a server on the internet rather than a machine
 * on the desk. The OpenWar3 server is one (src/net/officialServer.ts): a cloud host terminates
 * TLS and serves WebSockets on 443, and nothing at all on 8787 — Railway's "Specs & Limits" page
 * redirects even plain port-80 HTTP to HTTPS. So a dotted name that is neither an IPv4 address
 * nor a name a home network hands out (`LOCAL_SUFFIXES`) is dialled `wss://` on the default
 * port. A typed scheme is taken at its word either way — `https://`/`wss://` secure,
 * `http://`/`ws://` plain — which is how a LAN box with a DNS name, or a Railway TCP proxy
 * (`x.proxy.rlwy.net:15140`, raw TCP and so plain `ws`), is still reachable. A typed PORT means
 * plain too — the secure servers this is for are on 443 — unless the port typed IS 443.
 */
export function normalizeRelayUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw)?.[1]?.toLowerCase();
  // Any scheme they might have copied, including our own ws:// — and the path with it, since
  // the only path a relay has is the one we are about to add back.
  const authority = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/\/.*$/, "");
  if (!authority || /[\s/@?#]/.test(authority)) return null;
  const [host, port] = authority.split(":");
  // A hostname or an IPv4 address, and nothing else — so a word somebody typed by mistake is
  // answered as the typo it is rather than dialled and reported as a machine that did not reply.
  if (!host || !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(host)) return null;
  if (port !== undefined && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)) return null;
  const secure = scheme === "https" || scheme === "wss" ? true
    : scheme === "http" || scheme === "ws" ? false
    : port === undefined ? isPublicName(host) : port === "443";
  if (secure) return `wss://${host}${port && port !== "443" ? `:${port}` : ""}${RELAY_PATH}`;
  return `ws://${host}:${port ?? DEFAULT_RELAY_PORT}${RELAY_PATH}`;
}

/** What a relay says of a host that left (server/rooms.mjs), said here for one that cannot. */
const HOST_LEFT = "The host left the game.";

/** Close a connection we are done with WITHOUT hearing about it: its handlers are unhooked
 *  first, because a socket closed on purpose still fires its close event, and whatever is
 *  listening would take that for a dropped connection (see `LanLobby.promote`). */
function letGo(t: LobbyTransport | null): void {
  if (!t) return;
  t.onClose = () => {};
  t.onMessage = () => {};
  t.close();
}

/** A relay URL the way a player writes it: `ws://1.2.3.4:8787/relay` is our business,
 *  `1.2.3.4:8787` is theirs — and a secure server is just its name. */
export function relayAuthority(url: string): string {
  return url.replace(/^wss?:\/\//, "").replace(/\/relay$/, "");
}

/** The last labels a home network's own DNS hands out (mDNS `.local`, a router's `.lan`/`.home`,
 *  RFC 8375's `home.arpa`…). A name under one is a machine on the LAN, dialled like an address. */
const LOCAL_SUFFIXES = ["local", "lan", "home", "internal", "localdomain", "arpa", "localhost"];

/** Is this a name on the internet rather than on the local network? An IPv4 address is not a
 *  NAME, and a single label (`localhost`, `desktop-pc`) is a machine the router is naming. */
function isPublicName(host: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  const labels = host.toLowerCase().split(".");
  return labels.length >= 2 && !LOCAL_SUFFIXES.includes(labels[labels.length - 1]);
}

/** What to tell the player about this machine's reachability, given the relay's `HostInfo`.
 *
 *  Three answers and no fourth. **Nothing** — either no report (a standalone or cloud relay,
 *  which cannot know) or nothing worth saying. **A warning**, for the one failure a program can
 *  actually detect: the server is bound to loopback, so the game is invisible to every other
 *  machine and NOTHING at the far end will ever say so — the other player just sees an empty
 *  list and blames the network. **An address**, otherwise, because the remaining question is
 *  "what do I type over there" and this is the only place that knows.
 *
 *  What it deliberately does NOT claim is that the game IS reachable. A bound interface is not
 *  an open firewall, and no test from inside this process can tell the difference; the address
 *  is offered as the thing to try, not as a promise. */
export function reachabilityLine(host: HostInfo | null): { text: string; warn: boolean } | null {
  if (!host) return null;
  if (!host.lan) {
    return {
      warn: true,
      // Three lines is what the panel has (src/overrides/ui/LocalMultiplayerJoin.fdf), so both
      // say the CONSEQUENCE first and the cause second — a player who reads no further has
      // still learned the thing that matters, which is that nobody can see them.
      text: host.kind === "dev"
        ? "Other computers cannot see your games. Restart the server with --host."
        : "Other computers cannot see your games — this computer is not on a network.",
    };
  }
  if (!host.addresses.length) return null;
  // One address is the ordinary case. Several means several networks (wifi and ethernet, a VPN),
  // and there is no way to know which one the other player is on, so offer them all rather than
  // guessing — a wrong single address is worse than a short list.
  return { warn: false, text: `Other players join at ${host.addresses.join(" or ")}` };
}

export class LanLobby {
  /** The relay we HOST on, rejoin to, and hand to the match. One of these, always. */
  private transport: LobbyTransport | null = null;
  /** …and where it is, so a dropped connection reconnects to the same place. Undefined means
   *  the default (our own origin — `defaultRelayUrl`), which is what it is until we join a
   *  game on somebody else's machine. */
  private primaryUrl: string | undefined;
  /** …and whether it runs inside a player's own game, so that it dies with that game (`giveUp`). A
   *  shared server says nothing about itself in its `hello`. */
  private playerRun = false;
  /**
   * Other machines' relays, open for BROWSING only (`addRelay`).
   *
   * Until there is a beacon, the only way a second machine's games can appear in this list is
   * for somebody to say where to look. Each address gets its own connection, its rooms merge
   * into the one list, and joining one of them PROMOTES that connection to primary — because
   * the match wire has to be with the host's relay, and nothing else about a match changes.
   */
  private remotes = new Map<string, RemoteRelay>();
  /** The official servers' URLs, in the order they were added (`addRelay(…, "official")`) —
   *  which is OFFICIAL_SERVERS' order, the default first. Kept apart from `remotes` because each
   *  stays ours to show when it has been PROMOTED out of that map — see `relays`. */
  private officialList: string[] = [];
  /** Our own relay's game list, kept apart from the merged one so a remote's update cannot be
   *  mistaken for ours (the reconnect consults OURS, and only ours). */
  private ownRooms: RoomInfo[] = [];
  /** The machines `promote` stopped watching, the one it moved to among them: what `goHome` watches
   *  again once the game there is behind us. */
  private away: { url: string; source: RelaySource }[] = [];
  /** `goHome`'s dial to our own relay, until it answers. Null once anything else has taken over. */
  private homeward: LobbyTransport | null = null;
  private state: LobbyState = { ...EMPTY };
  /** True while a dropped connection is being recovered — a rejoin is in flight and the
   *  incoming game list is about to be consulted for our room (item 11a-client). */
  private reconnecting = false;
  /**
   * The MATCH owns this wire now, so the screen that made it must not close it.
   *
   * A LAN lobby has two lives. In the first it belongs to the LAN screen, which creates it,
   * connects it, and closes it on the way out. In the second it is the MATCH'S TRANSPORT —
   * `MatchChannel` is satisfied by this class structurally, and `fdfLan` hands it straight
   * over. The two lives overlap for exactly one moment, and that moment used to eat the game:
   * `startGame` disposes the glue (`main.ts`) BEFORE it attaches the match link, so the screen's
   * teardown pulled the socket out and the link was then wired onto a closed transport. The
   * host counted 685 snapshots sent into nothing and the client received 0
   * (docs/multiplayer.md Phase F item 4).
   *
   * So the close is a question of OWNERSHIP, not of timing, and no ordering fix would have been
   * safe — `attachMatchLink` has to come after the world exists, which is after the menus are
   * gone. `handOff()` moves the ownership and `dispose()` becomes the screen's no-op; `close()`
   * is what actually ends the wire, and after a hand-off only the match's own teardown calls it.
   */
  private handedToMatch = false;
  /** Fired on every state change; the screen re-renders from the snapshot it receives. */
  onChange: (state: LobbyState) => void = () => {};
  /** Opaque in-room traffic from a peer — the seam the command stream will arrive through. */
  onPeerData: (from: number, data: unknown) => void = () => {};
  /** The host said go. Fires on every client in the room EXCEPT the host, which acts on its
   *  own `startMatch` call directly (the relay never echoes a sender its own message). */
  onStart: (msg: GameMessage & { k: "start" }) => void = () => {};
  /** A dropped peer reclaimed its slot. The ROSTER heals itself below either way; this hook is
   *  for the MATCH, whose host owes that seat the world it missed (item 11b). Separate from
   *  `onPeerData` because it is relay news about who is in the room, not game traffic. */
  onPeerRejoin: (peer: number) => void = () => {};
  /** A peer is out of the room for good — it left, or its dropped seat's hold ran out. The
   *  roster forgets it below either way; this hook is for the MATCH, where it is a player
   *  leaving the game. */
  onPeerLeave: (peer: number) => void = () => {};
  /** The room is gone — in v1 that means the HOST left, since a host drop closes the room and
   *  there is no migration. For the LAN screen this is just an error line; for a MATCH in
   *  progress it is the end of the game, and nothing else will ever say so: the wire simply
   *  goes quiet and a client would otherwise keep simulating alone against it (item F6). */
  onRoomClosed: (reason: string) => void = () => {};
  /** A peer's CONNECTION dropped and the relay is holding its seat (`peer-drop`). In a match
   *  this is the start of WC3's "Waiting for players..." countdown, which the host runs. */
  onPeerDrop: (peer: number, holdMs?: number) => void = () => {};
  /** OUR connection dropped and we are dialling back (`onLost`). In a match the world stops
   *  arriving from this moment, and the screen says why rather than freezing without a word. */
  onLinkLost: () => void = () => {};
  /** …and we are back in our seat: the reconnect landed. */
  onRejoined: () => void = () => {};
  /** We are not getting back in — the relay could not be reached in time, the room is gone, or
   *  the seat was let go while we were away (`DROPPED_MESSAGE`). For a match in progress this is
   *  WC3's `GAMEOVER_DISCONNECTED`, "You were disconnected." */
  onDisconnected: () => void = () => {};
  /**
   * HOST: where the room's map is on this machine — the file a joiner without it is sent
   * (net/mapTransfer.ts). Null, the default, refuses every request. Set once by whoever owns the
   * install's map list (main.ts); the path asked of it is always the room's own.
   */
  mapSource: ((path: string) => File | null) | null = null;
  /**
   * Who this client is, for the relay's event log (`report`): the OpenWar3 version and the
   * ANONYMOUS install id (game/replayUpload.ts `installId`, the replay collection's). Set once by
   * main.ts; injected rather than imported so the lobby stays headless-testable. Null sends none.
   */
  clientInfo: { version: string; install: string; platform?: string } | null = null;
  /** Reports made while no logging server was reachable — a lost connection, an error thrown on
   *  the way out of a match — sent once one is (`flushReports`). Oldest dropped past REPORT_QUEUE. */
  private reportQueue: { event: string; level: ReportLevel; data: ReportData }[] = [];
  /** The connections that have been told who we are (`client`), so each is told exactly once. */
  private introduced = new WeakSet<LobbyTransport>();
  /** When the wire dropped and why, for the `reconnected` report once it is back. */
  private lostAt: { at: number; reason: string } | null = null;
  /** HOST: when each downloading peer asked for its first piece. */
  private mapStarted = new Map<number, number>();
  /** JOINER: the host's answers while we fetch its map (`mapWire`). */
  private onMapPart: ((part: MapPart) => void) | null = null;
  /** HOST: per downloading peer, how many pieces it has been sent of how many — `downloads`
   *  comes off it. */
  private mapSent = new Map<number, { sent: number; total: number }>();

  constructor(
    /** How to make a transport. Injected so the lobby carries no value dependency on
     *  `WebSocketTransport` and stays headless-testable — see the file header. */
    private readonly newTransport: () => LobbyTransport,
    /** Where the rejoin token is kept between a drop and a return. localStorage by default —
     *  survives a tab reload, which memory would not. */
    private readonly store: SessionStore = localStorageStore(),
  ) {
    // Closing the tab or the window is a departure too, and the one that gets no `close()`:
    // best effort, since the page may be gone before the frame is, and the relay's hold on a
    // dropped seat (server/rooms.mjs HOLD_MS) is the backstop when it is.
    // The whole `close()`, not a bare `leave`: a socket the page is torn down under is a socket
    // that never says anything, while one closed on purpose sends its `leave` and then a close
    // frame behind it, which is the shape the relay reads as a departure.
    globalThis.addEventListener?.("pagehide", () => {
      if (this.state.room) this.close();
    });
  }

  get snapshot(): LobbyState {
    return this.state;
  }

  get isHost(): boolean {
    return this.state.you?.host === true;
  }

  private set(patch: Partial<LobbyState>): void {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }

  /** Open the game list. Rejects with a human-readable reason if no relay is running —
   *  the LAN screen shows that text verbatim, since "start the relay" is the fix. */
  async connect(url?: string, withinMs?: number): Promise<void> {
    if (this.transport) return;
    const t = this.newTransport();
    t.onMessage = (m) => this.handle(m);
    // Only the connection we are ON can be lost. A dial that never connected closes too (its
    // error is the rejection below), and taken for a loss it started a second re-dial loop
    // beside the one that made it.
    t.onClose = (reason) => {
      if (this.transport === t) this.onLost(reason);
    };
    await this.answered(t, t.connect(url ?? this.primaryUrl), withinMs);
    this.transport = t;
    this.primaryUrl = url ?? this.primaryUrl;
    // A fresh connect lands on the game list. A RECONNECT keeps its "Reconnecting…" state
    // instead — flipping to "browsing" would blink the roster away for the beat between the
    // socket opening and the rejoin completing (item 11a-client). `tryRejoin` takes it from here.
    if (!this.reconnecting) this.set({ phase: "browsing", error: null });
    this.flushReports();
  }

  /** `dial`, or a refusal once `withinMs` is up: a machine that lost its power answers a dial with
   *  nothing at all, and the browser would sit on it for minutes. */
  private async answered(t: LobbyTransport, dial: Promise<void>, withinMs?: number): Promise<void> {
    if (withinMs === undefined) return dial;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([dial, new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          letGo(t);
          reject(new Error("The server did not answer."));
        }, withinMs);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * CLIENT: nothing has come from the host for a while, though the wire looks open — which is all a
   * power cut or a frozen machine looks like from here. Let go of the wire and dial again: whether
   * that is answered is the one thing that tells a dead host from a dead wire.
   */
  hostSilent(): void {
    if (!this.transport || this.reconnecting || this.isHost) return;
    letGo(this.transport);
    this.onLost("The host stopped answering.");
  }

  /**
   * The connection went away (item 11a-client).
   *
   * A drop that happens while we hold a rejoin session is not the end of the game — the relay
   * is holding our slot (item 11a), so we reconnect and reclaim it. A drop with no session is a
   * plain disconnect from the game list, shown as before. The reconnect itself is best-effort:
   * if the relay is unreachable the promise rejects, and only THEN do we surrender to the error,
   * so a momentary blip does not throw the player out of a game the host is still running.
   */
  private onLost(reason: string): void {
    this.transport = null;
    this.lostAt = { at: Date.now(), reason };
    this.report("connection-lost", { reason, phase: this.state.phase }, "warn");
    if (!this.store.load()) {
      this.reconnecting = false;
      this.state = { ...EMPTY, error: reason };
      this.onChange(this.state);
      return;
    }
    this.reconnecting = true;
    this.set({ error: "Reconnecting…" });
    this.onLinkLost();
    // Re-open the socket. On success the relay sends the game list, and `handle` consults it for
    // our room (`reconnectPlan`). A failure is RETRIED until `REJOIN_PATIENCE_MS` is spent: the
    // drop worth surviving is the wifi blinking, and while it blinks the very first re-dial fails
    // too — one attempt made a two-second dip a lost game. Past that the host has let the seat
    // go anyway (its countdown is shorter), so give up cleanly.
    const giveUpAt = Date.now() + LanLobby.REJOIN_PATIENCE_MS;
    const attempt = (): void => {
      const left = Math.max(1, giveUpAt - Date.now());
      void this.connect(this.primaryUrl, Math.min(LanLobby.DIAL_MS, left)).catch(() => {
        if (!this.reconnecting) return; // closed (or rejoined) while this dial was in flight
        if (Date.now() < giveUpAt) {
          this.redial = setTimeout(attempt, LanLobby.REDIAL_MS);
          return;
        }
        // Out of patience, but not refused: in a TEAM game the host holds the seat a good while
        // longer (server/rooms.mjs HOLD_MS), so the session is KEPT for the main menu's
        // "Reconnect?" prompt. Whether the seat is really still there is the relay's to say then.
        this.giveUp(reason, true, this.hostIsGone());
      });
    };
    attempt();
  }

  /** How long a dropped connection keeps re-dialling before it gives up (ours). Longer than the
   *  host's "Waiting for players..." countdown on purpose: a player who comes back just after
   *  it should hear the relay say they were dropped, not time out wondering. */
  private static readonly REJOIN_PATIENCE_MS = 15_000;
  /** The pause between two re-dials that failed (ours). */
  private static readonly REDIAL_MS = 1_000;
  /** How long one re-dial waits for an answer (ours): a dip in the wifi swallows a dial whole, and
   *  the next one must not wait behind it. */
  private static readonly DIAL_MS = 4_000;
  /** `close()` leaves the stored session alone: the match ended because we could not get back,
   *  not because anybody chose to go, and the menu may yet offer the way back in. */
  private keepSession = false;
  /** A `reclaimSeat` is in flight. */
  private reclaiming = false;
  /** The answer a `probeSeat` is waiting for. */
  private seatAsked: ((held: boolean, left: number) => void) | null = null;
  /** The pending re-dial, so `close()` can stop it. */
  private redial: ReturnType<typeof setTimeout> | null = null;

  /**
   * The server cannot be reached: is that the HOST's end? It is where the server runs inside the
   * host's own game, which is every LAN game: nobody there means that game is gone, crashed or
   * switched off, and a host who is gone has left. Not when this machine is off the network itself,
   * and not for a shared server, which tells us of a host that dropped (`room-closed`).
   */
  private hostIsGone(): boolean {
    if (!this.playerRun || this.isHost) return false;
    const here = /^wss?:\/\/(localhost|127\.|\[::1\])/.test(this.primaryUrl ?? "");
    return here || globalThis.navigator?.onLine !== false;
  }

  /** The reconnect is over and we are not back in. The match hears it as "You were
   *  disconnected." — or, with the host gone, as the room closing — and the LAN screen as `reason`. */
  private giveUp(reason: string, keepSession = false, hostGone = false): void {
    this.report("reconnect-failed", { reason, keptSeat: keepSession, awayMs: this.lostAt ? Date.now() - this.lostAt.at : null }, "error");
    this.lostAt = null;
    this.reconnecting = false;
    this.keepSession = keepSession;
    if (!keepSession) this.store.save(null);
    this.state = { ...EMPTY, error: reason };
    this.onChange(this.state);
    if (hostGone) this.onRoomClosed(HOST_LEFT);
    else this.onDisconnected();
  }

  /**
   * Announce a game. `maxPlayers` is every seat the lobby has — the map's slots plus the
   * Observers bench under Full Observers — and `observers` is what the game list prints.
   *
   * `on` is WHERE (a `HostTarget.url`): omitted or "" is the connection we already stand on. A
   * watched server's URL announces it there instead, and that server's connection becomes the one
   * we play on — the same promotion `join` makes, for the same reason: everything after this
   * moment, roster, countdown and match, is with the relay that holds the room. Throws for a
   * server that is not answering, because a `create` sent into a connection that is still
   * knocking is dropped without a word, and the host would sit in a lobby that does not exist.
   */
  host(name: string, playerName: string, mapName: string, mapPath: string, maxPlayers = 12, observers = false, on = "", speed?: number): void {
    if (on && on !== this.primaryUrl) {
      const entry = this.remotes.get(on);
      if (!entry?.connected || !entry.transport) throw new Error("That server is not answering.");
      this.promote(on);
    }
    this.transport?.send({ t: "create", name, playerName, mapName, mapPath, maxPlayers, observers, edition: edition(), speed, ...(this.clientInfo ? { version: this.clientInfo.version } : {}) });
  }

  /** Every place a game could be announced right now: the connection we stand on, then each
   *  watched server that is answering — the official servers in their own order wherever we
   *  stand, so the menu reads EU, US, Asia whichever of them we last played on. What the create
   *  screen's Server menu offers. */
  get hostTargets(): HostTarget[] {
    const out: HostTarget[] = [];
    const here = this.primary;
    if (here) out.push(here);
    for (const [url, entry] of this.remotes) {
      if (entry.connected && entry.transport) out.push({ url, kind: entry.source });
    }
    const rank = (t: HostTarget): number => t.kind === "own" ? -1 : this.officialRank(t.url);
    return out.sort((a, b) => rank(a) - rank(b));
  }

  /** The connection we host on and play on, or null while there is none. */
  get primary(): HostTarget | null {
    if (!this.transport?.connected) return null;
    const url = this.primaryUrl ?? "";
    return { url, kind: url === "" ? "own" : this.officialList.includes(url) ? "official" : "typed" };
  }

  /** The official servers' URLs, the default first (src/net/officialServer.ts). */
  get officialUrls(): readonly string[] {
    return this.officialList;
  }

  /**
   * Join a game from the list, wherever it is. `key` is a `ListedRoom.key`, not a relay's own
   * room id — see that type for why they are not the same thing.
   *
   * A game on ANOTHER machine promotes that machine's connection to primary before the join is
   * sent, because everything after this moment — the roster, the countdown, the match's whole
   * wire — is with the HOST's relay and not with ours. Nothing else about a match changes: the
   * promoted connection is a `LobbyTransport` like any other, and `handOff` hands it over the
   * same way. The browse connections are kept until the join is answered, so a refusal (a full
   * room, a game that ended while we read the list) leaves us still browsing.
   */
  join(key: string, playerName: string): void {
    const room = this.state.rooms.find((r) => r.key === key);
    if (!room) return;
    if (room.source) this.promote(room.source);
    this.transport?.send({ t: "join", roomId: room.id, playerName });
  }

  /**
   * Watch another machine's relay as well as our own (`ws://host:port/relay`).
   *
   * This is the manual half of discovery, and until a UDP beacon exists it is the only half:
   * an Electron window has no address bar, so a second machine cannot be reached by navigating
   * to it, and the app's own relay is on loopback — two copies of the game on one network can
   * otherwise never see each other. The host copies its address out of the game lobby and the
   * joiner pastes it here.
   *
   * Rejects with a readable reason: the screen shows it, and "nothing happened" is the one
   * answer a typed-in address must never give.
   */
  addRelay(input: string, source: RelaySource = "typed"): void {
    const url = normalizeRelayUrl(input);
    if (!url) throw new Error(`"${input}" is not an address. Try 192.168.1.42 or 192.168.1.42:${DEFAULT_RELAY_PORT}.`);
    if (this.isOurOwn(url)) throw new Error("That address is this computer — your own games are already listed.");
    if (source === "official" && !this.officialList.includes(url)) this.officialList.push(url);
    // Already the connection we play on (a promoted server): its games are already the list.
    if (url === this.primaryUrl) return;
    const already = this.remotes.get(url);
    if (already) {
      // A machine the player had already typed in, now also heard on the network, stays THEIRS:
      // it should not lose its ✕ because a beacon happened to arrive. And the official server
      // stays official when somebody types its address in as well (`SOURCE_RANK`).
      if (SOURCE_RANK[source] > SOURCE_RANK[already.source]) already.source = source;
      this.refresh();
      return;
    }
    const entry: RemoteRelay = { transport: null, rooms: [], connected: false, retry: null, source };
    this.remotes.set(url, entry);
    this.mergeRooms();
    this.dial(url, entry);
  }

  /**
   * The machines the network says are there, as a whole set (src/net/discovery.ts).
   *
   * Given the SET rather than arrivals and departures, because the beacon already knows exactly
   * who it can hear and the alternative is the same bookkeeping written twice, in two places
   * that would disagree the first time a datagram went missing. Addresses the player typed are
   * untouched: those are theirs, and a machine that stops broadcasting has not stopped being an
   * address they asked to watch.
   */
  setDiscovered(urls: readonly string[]): void {
    const wanted = new Set(urls.map((u) => normalizeRelayUrl(u)).filter((u): u is string => !!u));
    for (const [url, entry] of [...this.remotes]) {
      if (entry.source === "found" && !wanted.has(url)) this.removeRelay(url);
    }
    this.away = this.away.filter((a) => a.source !== "found" || wanted.has(a.url));
    for (const url of wanted) {
      // `isOurOwn` throws for our own address, and a beacon can legitimately carry it: two copies
      // of the game on one machine hear each other, which is how this gets tested.
      try { this.addRelay(url, "found"); } catch { /* ours, or unparseable — nothing to watch */ }
    }
  }

  /**
   * Open (or re-open) a browse connection, and keep trying.
   *
   * A machine that does not answer is not a mistake — the game there has not been started yet,
   * which is the ordinary case when two people are sitting down to play. So the address stays on
   * the list and this keeps knocking, and the moment somebody hosts on it their game appears
   * with no second act from the player. The same loop covers a host who quits and comes back.
   *
   * `RETRY_MS` is a whole failed TCP connect on a LAN, which costs nothing, against how long a
   * player is willing to sit looking at a list that has not noticed yet.
   *
   * ONE dial leaves ONE retry behind, however many times its end is reported: a refused socket is
   * both an error and a close, and answering each with a retry DOUBLED the dials every round. With
   * no internet that was a million sockets a minute and a half after the list was opened, and the
   * whole machine's memory with them.
   */
  private dial(url: string, entry: RemoteRelay): void {
    let ended = false;
    const again = (): void => {
      if (ended) return;
      ended = true;
      entry.transport = null;
      if (entry.connected) { entry.connected = false; entry.rooms = []; this.mergeRooms(); }
      // Removed while we were away: stop, and leave no timer behind.
      if (this.remotes.get(url) !== entry) return;
      entry.retry = setTimeout(() => { entry.retry = null; this.dial(url, entry); }, RETRY_MS);
    };
    const t = this.newTransport();
    entry.transport = t;
    t.onMessage = (m) => {
      // A browse connection understands exactly one message. Everything else a relay can say is
      // about a room we are in, and we are not in one — until we join, at which point this
      // connection has been promoted and `handle` is the listener.
      if (m.t === "hello") entry.playerRun = !!m.host;
      if (m.t === "rooms" && this.remotes.get(url) === entry) { entry.rooms = cleanRooms(m.rooms); this.mergeRooms(); }
    };
    t.onClose = again;
    void t.connect(url).then(
      () => {
        if (this.remotes.get(url) !== entry) return t.close(); // removed mid-dial
        entry.connected = true;
        // A server answering is a game list to browse even when our OWN relay is not: a page
        // served by a bare static host has none, and the official server is then the only list
        // there is. `host` and `join` both promote the server's connection, so nothing needs ours.
        if (this.state.phase === "offline" && !this.transport) this.state = { ...this.state, phase: "browsing" };
        this.mergeRooms();
        this.flushReports();
      },
      again,
    );
  }

  /** The addresses being watched besides our own, and whether each is answering — a screen
   *  shows both, because an address that nothing is hosting on yet is a normal thing to be
   *  looking at and should not read as an error. */
  get relays(): RelayInfo[] {
    const rows = [...this.remotes].map(([url, entry]) => ({ url, connected: entry.connected, source: entry.source }));
    // An official server is still a row while it is the connection we PLAY on: it cannot be
    // removed, and a row that vanished whenever you hosted or joined a game there would read as
    // exactly that.
    const here = this.primaryUrl;
    if (here && this.officialList.includes(here) && !this.remotes.has(here)) {
      rows.push({ url: here, connected: this.transport?.connected ?? false, source: "official" });
    }
    // Official first, in their own order — they are on every player's list, and the rows the
    // player manages go under them. The rest keep the order they were added in (a stable sort).
    return rows.sort((a, b) => this.officialRank(a.url) - this.officialRank(b.url));
  }

  /** Stop watching one. Its games leave the list with it — they were never ours to show once
   *  nobody is listening to the machine hosting them — and its retry stops with it. The official
   *  servers are the exception: they are on everybody's list, and nobody takes them off. */
  removeRelay(url: string): void {
    const entry = this.remotes.get(url);
    if (!entry || entry.source === "official") return;
    this.remotes.delete(url);
    if (entry.retry !== null) clearTimeout(entry.retry);
    entry.transport?.close();
    this.mergeRooms();
  }

  /** Where an address sorts: an official server at its place in OFFICIAL_SERVERS' order, anything
   *  else after all of them (and, the sorts being stable, in the order it was added). */
  private officialRank(url: string): number {
    const i = this.officialList.indexOf(url);
    return i < 0 ? this.officialList.length : i;
  }

  /** Is this address one of ours? The relay tells us its own addresses at the handshake
   *  (`HostInfo`), so pasting your own link is answered rather than silently listing every game
   *  twice — which, with our own port on loopback and a LAN address for the same server, is
   *  otherwise indistinguishable from two machines that happen to agree. */
  private isOurOwn(url: string): boolean {
    const mine = this.state.host?.addresses ?? [];
    const authority = url.replace(/^wss?:\/\//, "").replace(/\/relay$/, "");
    return mine.includes(authority);
  }

  /** Make a browse connection the primary one — see `join` and `host`. */
  private promote(url: string): void {
    const entry = this.remotes.get(url);
    const t = entry?.transport;
    if (!entry || !t) return; // still knocking: there is nothing yet to promote
    this.remotes.delete(url);
    letGo(this.homeward);
    this.homeward = null;
    this.away.push({ url, source: entry.source });
    if (entry.retry !== null) clearTimeout(entry.retry);
    // The connection we are LEAVING is let go, not lost. A socket we close ourselves still fires
    // its close event a beat later, and the handlers on it are the primary's: `onLost` nulled the
    // transport we are about to promote and went "reconnecting" on a fresh socket that is in no
    // room — so a host on the official server sent its countdown, its start and every snapshot
    // into nothing, and a joiner's did the same, the instant the old relay's close landed.
    letGo(this.transport);
    const leaving = this.primaryUrl;
    t.onMessage = (m) => this.handle(m);
    t.onClose = (reason) => this.onLost(reason);
    this.transport = t;
    this.primaryUrl = url;
    this.playerRun = entry.playerRun === true;
    // What our old relay said about this machine's reachability (`HostInfo`) is not true of a
    // room held somewhere else: the game lobby would print our LAN address beside a game hosted
    // on a server, and a cloud relay has nothing to say in its place.
    this.state = { ...this.state, host: null };
    // Their list is now ours, and every OTHER machine's is no longer any of our business — bar
    // the official servers', which stay watched (see `relays`), so that leaving a game on a
    // friend's machine puts you back in front of the list everyone else can see.
    this.ownRooms = entry.rooms;
    for (const [otherUrl, other] of [...this.remotes]) {
      if (other.source === "official") continue;
      if (other.retry !== null) clearTimeout(other.retry);
      this.remotes.delete(otherUrl);
      this.away.push({ url: otherUrl, source: other.source });
      letGo(other.transport);
    }
    // Leaving one OFFICIAL server for another (a game hosted in Europe, then one joined in the
    // US) must not take the first off the list: it is watched again, on a socket of its own,
    // exactly as `addRelay` first watched it.
    if (leaving && this.officialList.includes(leaving)) {
      this.addRelay(leaving, "official");
      return;
    }
    this.mergeRooms();
  }

  /**
   * Back to our own relay from the one a game took us to (`promote`), with every machine that was
   * watched before watched again.
   *
   * Leaving a room used to leave us STANDING on its server: "This Computer" was gone from the
   * Create Game screen's Server menu, and with it the games on our own relay and on every address
   * the player had typed in, until they walked out of Multiplayer and back.
   *
   * Never once the match owns the wire (its teardown is `close`), nor in the middle of a
   * reconnect, whose dial is to the server the game is on.
   */
  private goHome(): void {
    if (!this.primaryUrl || this.handedToMatch || this.reconnecting) return;
    letGo(this.transport);
    this.transport = null;
    this.primaryUrl = undefined;
    this.playerRun = false;
    this.ownRooms = [];
    const away = this.away;
    this.away = [];
    for (const { url, source } of away) this.addRelay(url, source);
    const t = this.newTransport();
    this.homeward = t;
    t.onMessage = (m) => this.handle(m);
    t.onClose = (reason) => { if (this.transport === t) this.onLost(reason); };
    void t.connect(undefined).then(
      () => {
        if (this.homeward !== t) return; // another game was joined, or the screen closed: let go there
        this.homeward = null;
        this.transport = t;
        this.mergeRooms();
      },
      () => { if (this.homeward === t) this.homeward = null; }, // no relay of our own (a static page)
    );
    this.mergeRooms();
  }

  /** One list out of every relay we are watching. Ours first — it is the one the player made
   *  their own game on, and a list that reorders itself as a remote answers is a list whose
   *  rows move under the mouse. */
  private mergeRooms(): void {
    const listed: ListedRoom[] = this.ownRooms.map((r) => ({ ...r, source: "", key: `#${r.id}` }));
    for (const [url, entry] of this.remotes) {
      for (const r of entry.rooms) listed.push({ ...r, source: url, key: `${url}#${r.id}` });
    }
    this.set({ rooms: listed });
  }

  leave(): void {
    this.transport?.send({ t: "leave" });
    this.store.save(null); // a chosen departure — forget the token so we do not try to crawl back
    this.mapSent.clear();
    this.mapStarted.clear();
    this.set({ phase: "browsing", room: null, peers: [], you: null, downloads: {} });
    this.goHome();
  }

  refresh(): void {
    this.transport?.send({ t: "list" });
  }

  /** Send opaque data to the room (or one peer). Game traffic rides this. */
  send(data: unknown, to?: number): void {
    this.transport?.send({ t: "relay", to, data });
  }

  /**
   * The match has started and we are a CLIENT in it: remember it alongside the token, so a
   * player thrown out of it — a crash, a closed window, a wire that would not come back — can
   * be offered the way back in from the main menu (`RejoinSession.match`).
   */
  rememberMatch(start: StartMatch, hostPeer: number): void {
    const s = this.store.load();
    const me = this.state.you?.id;
    if (!s || me === undefined) return;
    this.store.save({ ...s, match: { ...(this.primaryUrl ? { url: this.primaryUrl } : {}), start, peer: me, hostPeer } });
  }

  /** The session the menu would offer to reconnect (`RejoinSession`), if it is one for a MATCH. */
  pendingMatch(): RejoinSession | null {
    const s = this.store.load();
    return s?.match ? s : null;
  }

  /** Forget it — the relay says the seat is gone, or there is no relay to ask. */
  forgetMatch(): void {
    this.store.save(null);
  }

  /** Is the room our session names still open on its relay — is that game still going? Off the
   *  relay's own list, which it sends on connect and so ahead of any `probeSeat` answer. */
  matchStillOpen(): boolean {
    return reconnectPlan(this.store.load(), this.ownRooms) !== null;
  }

  /** From the main menu: how much longer is the seat our session names held, in ms? 0 = not
   *  held, or any doubt. Needs a connection (`connect(session.match.url)`), and asks nothing of
   *  the room but that. */
  probeSeat(): Promise<number> {
    const s = this.store.load();
    if (!s || !this.transport) return Promise.resolve(0);
    this.seatAsked?.(false, 0);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.seatAsked = null;
        resolve(0);
      }, LanLobby.PROBE_MS);
      this.seatAsked = (held, left) => {
        clearTimeout(timer);
        resolve(held ? Math.max(1, left) : 0);
      };
      this.transport!.send({ t: "seat", roomId: s.roomId, token: s.token });
    });
  }
  /** How long `probeSeat` waits for the relay (ours). */
  private static readonly PROBE_MS = 5_000;

  /** The player's No: give the held seat up — to the room, a leave — and forget the session. */
  abandonSeat(): void {
    const s = this.store.load();
    if (s) this.transport?.send({ t: "abandon", roomId: s.roomId, token: s.token });
    this.store.save(null);
  }

  /** The player's Yes, once the match is loaded: walk back into the seat. `joined` lands it
   *  (`onRejoined`); a refusal ends it (`onDisconnected`). */
  reclaimSeat(): void {
    const s = this.store.load();
    if (!s || !this.transport) return this.giveUp("The game has ended.");
    // Its own flag, not `reconnecting`: that one also answers every game list that arrives with
    // a rejoin of its own (`tryRejoin`), and a second `join` in flight is refused.
    this.reclaiming = true;
    this.transport.send({ t: "join", roomId: s.roomId, playerName: s.playerName, token: s.token });
  }

  /** Host only: let a dropped player's held seat go now — the "Waiting for players..."
   *  countdown ran out (server/rooms.mjs `drop`). Every peer is then told `peer-leave`. */
  dropPeer(peer: number): void {
    this.transport?.send({ t: "drop", peerId: peer });
  }

  /**
   * JOINER: the wire `fetchMap` pulls the host's map over (net/mapTransfer.ts) — requests go to the
   * HOST alone, by peer, and its answers are taken out of the game traffic before any screen's
   * `onPeerData` could see them.
   */
  mapWire(): MapWire {
    return {
      ask: (msg) => {
        const host = this.state.peers.find((p) => p.host)?.id;
        if (host !== undefined) this.send(msg, host);
      },
      listen: (fn) => { this.onMapPart = fn; },
      arrived: (path) => {
        const host = this.state.peers.find((p) => p.host)?.id;
        if (host !== undefined) this.send({ k: "mapgot", path }, host);
      },
    };
  }

  /** HOST: answer one piece of the map. Only while the room is in its lobby — a match in progress
   *  has handed the wire to the game, and a map is no use to a player who is not in it. */
  private serveMap(from: number, msg: MapGet): void {
    const room = this.state.room;
    if (this.state.phase !== "hosting" || !room || this.handedToMatch) return;
    void answerMapGet(this.mapSource?.(room.mapPath) ?? null, room.mapPath, msg).then((part) => {
      if (this.state.phase !== "hosting" || this.handedToMatch) return;
      if (!this.state.peers.some((p) => p.id === from)) return; // gone while the piece was read
      this.send(part, from);
      // Who is still fetching: a peer is downloading from its first piece until it says the map
      // is in (`mapgot`) — not merely sent, or a start in that last moment would seat a player
      // whose map is still on the wire. A refusal ends it.
      if (part.error !== undefined) {
        this.mapSent.delete(from);
        this.mapStarted.delete(from);
        this.report("map-send-refused", { peer: from, chunk: msg.chunk, error: part.error }, "warn");
      } else {
        if (!this.mapSent.has(from) && !this.mapStarted.has(from)) {
          this.mapStarted.set(from, Date.now());
          this.report("map-send-start", { peer: from, bytes: part.size });
        }
        const was = this.mapSent.get(from);
        this.mapSent.set(from, { sent: Math.min((was?.sent ?? 0) + 1, chunkCount(part.size)), total: chunkCount(part.size) });
      }
      this.publishDownloads();
    });
  }

  /** HOST: a joiner has the whole map now — and, since every joiner says so once its lobby
   *  screen is LISTENING (ui/fdfLanLobby.ts), that is also when it can take the seating. The
   *  broadcast sent when it joined may have landed before that screen existed (a slow machine, a
   *  map read off the disk first) and been dropped, so a joiner we sent nothing still gets the
   *  lobby re-announced: `onChange` is what the host's lobby screen re-seats and broadcasts on. */
  private mapArrived(from: number): void {
    const started = this.mapStarted.get(from);
    this.mapStarted.delete(from);
    if (started !== undefined) this.report("map-send-done", { peer: from, ms: Date.now() - started });
    if (this.mapSent.delete(from)) this.publishDownloads();
    else if (this.state.phase === "hosting") this.onChange(this.state);
  }

  /** Re-published only when a whole percent moves — a map is hundreds of pieces, and every
   *  publish is a re-seat and a broadcast of the lobby. */
  private publishDownloads(): void {
    const now: Record<number, number> = {};
    for (const [peer, { sent, total }] of this.mapSent) now[peer] = Math.floor((sent / total) * 100);
    const was = this.state.downloads;
    const keys = Object.keys(now);
    if (keys.length !== Object.keys(was).length || keys.some((k) => was[Number(k)] !== now[Number(k)])) {
      this.set({ downloads: now });
    }
  }

  /**
   * Tell the OpenWar3 server's EVENT LOG something this client saw (server/rooms.mjs `report`,
   * server/eventLog.mjs): a map download that failed and why, an error thrown during online
   * play, a match started or ended, a connection lost and got back. Fire-and-forget, never
   * answered, and never a reason for anything to fail.
   *
   * It goes to a server that KEEPS a log (`reportWire`): the connection we play on if it does,
   * else a watched official server — so a game on a friend's machine is still logged somewhere.
   * With neither (offline, or between a drop and its re-dial) it waits in a short queue.
   * Repeats of one error are folded (`ReportGate`, in the caller) — this sends what it is given.
   */
  report(event: string, data: ReportData = {}, level: ReportLevel = "info"): void {
    // Stamped with the room as it is NOW — by the time a queued report is sent we may be in none.
    this.reportQueue.push({ event, level, data: { ...this.roomReport(), ...data } });
    if (this.reportQueue.length > REPORT_QUEUE) this.reportQueue.shift();
    this.flushReports();
  }

  /** The room's identity, for a report's `data`: the relay knows its own rooms, but a report may
   *  go to ANOTHER server than the one the room is on. */
  private roomReport(): ReportData {
    const room = this.state.room;
    if (!room) return {};
    return { roomName: room.name, map: room.mapName, mapPath: room.mapPath, isHost: this.isHost, hostVersion: room.version ?? null };
  }

  /** The connection a report goes over, or null (see `report`). */
  private reportWire(): LobbyTransport | null {
    if (this.transport?.connected && this.transport.reports) return this.transport;
    for (const url of this.officialList) {
      const t = this.remotes.get(url)?.transport;
      if (t?.connected && t.reports) return t;
    }
    return null;
  }

  private flushReports(): void {
    if (this.reportQueue.length === 0) return;
    const wire = this.reportWire();
    if (!wire) return;
    if (!this.introduced.has(wire) && this.clientInfo) {
      this.introduced.add(wire);
      wire.send({ t: "report", event: "client", data: { ...this.clientInfo } });
    }
    for (const r of this.reportQueue.splice(0)) wire.send({ t: "report", event: r.event, level: r.level, data: r.data });
  }

  /** Host only: tell the room to load the map and play. */
  startMatch(msg: GameMessage & { k: "start" }): void {
    this.send(msg);
  }

  /**
   * The match takes the wire (see `handedToMatch`). Called by the LAN screen at the instant it
   * hands the link over — before `startGame`, because `startGame` is what disposes the screen.
   */
  handOff(): void {
    this.handedToMatch = true;
  }

  /** The SCREEN is done with the lobby. Refused once the match owns the wire: a menu going away
   *  must not disconnect a game in progress. */
  dispose(): void {
    if (this.handedToMatch) return;
    this.close();
  }

  /** End the wire, whoever owns it. The match's teardown (`exitToMenu`) calls this; before a
   *  hand-off, `dispose()` does. */
  close(): void {
    // The match is over on our end; a fresh game starts a fresh session — unless it is over
    // because the wire could not be got back (`giveUp`), which the menu may still mend.
    if (!this.keepSession) this.store.save(null);
    this.keepSession = false;
    this.reclaiming = false;
    this.seatAsked?.(false, 0);
    this.seatAsked = null;
    // SAY so before hanging up. Every caller of this is a chosen departure (End Game, Quit
    // Mission, Exit Program, a finished match, a screen going away), and a bare socket close
    // reads to the relay as a DROP — a seat held for a player who might come back — so the host
    // heard nothing until the hold ran out. A `leave` frees the seat at once and every peer is
    // told `peer-leave`, which is what the match turns into the map's own EVENT_PLAYER_LEAVE.
    if (this.state.room) this.transport?.send({ t: "leave" });
    if (this.redial !== null) clearTimeout(this.redial);
    this.redial = null;
    // Silently, like `promote`'s: the close event of a socket we ended is not news, and landing
    // after the reset below it would paint "Connection to the game host was lost." on whatever
    // screen is up next.
    letGo(this.transport);
    this.transport = null;
    letGo(this.homeward);
    this.homeward = null;
    this.away = [];
    for (const entry of this.remotes.values()) {
      if (entry.retry !== null) clearTimeout(entry.retry);
      letGo(entry.transport);
    }
    this.remotes.clear();
    this.officialList = [];
    this.ownRooms = [];
    this.primaryUrl = undefined;
    this.playerRun = false;
    this.reconnecting = false;
    this.handedToMatch = false;
    this.mapSent.clear();
    this.mapStarted.clear();
    this.onMapPart = null;
    this.state = { ...EMPTY };
  }

  private handle(raw: ServerMessage): void {
    // Every other player's name comes in here, and one typed on an older client was never
    // cleaned (net/wordFilter.ts).
    const m = cleanServerMessage(raw);
    switch (m.t) {
      case "rooms":
        this.ownRooms = m.rooms;
        this.mergeRooms();
        // A reconnect in flight: the game list is the answer to "is my game still up?". Asked
        // of OUR relay's list and never the merged one — the room we are crawling back into is
        // on the machine we were playing on, whose id means nothing anywhere else.
        if (this.reconnecting) this.tryRejoin(m.rooms);
        return;
      case "created":
        this.store.save({ roomId: m.room.id, token: m.token, playerName: m.you.name });
        return this.set({ phase: "hosting", room: m.room, you: m.you, peers: [m.you], error: null });
      case "joined": {
        // Both a first join and a rejoin land here; remember the token either way (a rejoin
        // carries the same one). The reconnect, if any, is complete: we are back in.
        const rejoined = this.reconnecting || this.reclaiming;
        this.reconnecting = this.reclaiming = false;
        // A rejoin keeps what the session knew about the MATCH (`RejoinSession.match`).
        const was = this.store.load();
        const match = was?.roomId === m.room.id ? was.match : undefined;
        this.store.save({ roomId: m.room.id, token: m.token, playerName: m.you.name, ...(match ? { match } : {}) });
        this.set({ phase: "joined", room: m.room, you: m.you, peers: m.peers, error: null });
        if (rejoined) {
          this.report("reconnected", { awayMs: this.lostAt ? Date.now() - this.lostAt.at : null, reason: this.lostAt?.reason ?? null });
          this.lostAt = null;
          this.onRejoined();
        }
        return;
      }
      case "peer-join":
        return this.set({ peers: [...this.state.peers, m.peer] });
      case "peer-leave":
        if (this.mapSent.has(m.peerId)) {
          const s = this.mapSent.get(m.peerId)!;
          this.report("map-send-abandoned", { peer: m.peerId, sent: s.sent, total: s.total }, "warn");
        }
        this.mapSent.delete(m.peerId); // a joiner that gave up on the map — or never got it
        this.mapStarted.delete(m.peerId);
        this.set({
          peers: this.state.peers.filter((p) => p.id !== m.peerId),
          downloads: Object.fromEntries(Object.entries(this.state.downloads).filter(([p]) => Number(p) !== m.peerId)),
        });
        // …and tell the match, AFTER the roster (as `peer-rejoin` below): in a game in progress
        // this is a player leaving it — the relay sends it for a chosen `leave` and for a
        // dropped seat whose hold ran out alike (server/rooms.mjs HOLD_MS).
        return this.onPeerLeave(m.peerId);
      case "peer-drop":
        // A peer dropped but its slot is HELD (item 11a). Keep it in the roster — it may be
        // back — rather than removing it as a leave does. The screen may grey it as "reconnecting".
        // In a match the host starts counting down (`onPeerDrop`).
        return this.onPeerDrop(m.peerId, m.holdMs);
      case "peer-rejoin":
        // The dropped peer reclaimed its slot; ensure it is present (it never left our roster on
        // a drop, so this is a no-op unless we missed the drop, in which case it heals).
        this.set({
          peers: this.state.peers.some((p) => p.id === m.peer.id) ? this.state.peers : [...this.state.peers, m.peer],
        });
        // Then tell the match. On the host this is what triggers the catch-up snapshot; on
        // another client it is ignored. Fired AFTER the roster heals, so anything that reads
        // the roster in response sees the peer already in it.
        return this.onPeerRejoin(m.peer.id);
      case "room-closed": {
        this.store.save(null); // the game is gone; nothing to rejoin
        this.reconnecting = false;
        this.mapSent.clear();
        this.mapStarted.clear();
        this.set({ phase: "browsing", room: null, peers: [], you: null, error: m.reason, downloads: {} });
        this.goHome();
        // Then the match, AFTER the state settles — the same order `peer-rejoin` uses, so
        // anything reading the lobby in response sees the room already gone.
        return this.onRoomClosed(m.reason);
      }
      case "deliver": {
        // Game traffic. `start` is the one message the lobby itself understands — everything
        // else is passed through to whoever owns the match (Phase C/E).
        const data = m.data as Partial<GameMessage> | null;
        // `start` is the HOST's to send and nobody else's: it carries the whole seating — who
        // sits where, on which team, as which race, with which seed — and every client builds
        // its match from it. The relay lets any peer address any other, so a joiner could send
        // one, and the lobby took it without asking who it was from: every machine, the host's
        // included, then ran the attacker's seating. The relay's `from` stamp settles it, as it
        // does for `mappart` below; and the host itself never takes one off the wire.
        if (data && data.k === "start") {
          if (!this.isHost && m.from === this.state.peers.find((p) => p.host)?.id) this.onStart(data as GameMessage & { k: "start" });
          return;
        }
        // The map, on its way to a joiner without it (net/mapTransfer.ts) — lobby business, not
        // a screen's: the host answers whatever screen it is on, and the joiner's download
        // outlives the LAN screen that started it.
        if (data && data.k === "mapget") return this.serveMap(m.from, data as MapGet);
        if (data && data.k === "mapgot") return this.mapArrived(m.from);
        if (data && data.k === "mappart") {
          if (m.from === this.state.peers.find((p) => p.host)?.id) this.onMapPart?.(data as MapPart);
          return;
        }
        return this.onPeerData(m.from, m.data);
      }
      case "error":
        // A refused rejoin (room full, the seat let go) ends the attempt — and for a match, the
        // game: there is nothing left to wait for.
        if (this.reconnecting || this.reclaiming) {
          this.reclaiming = false;
          return this.giveUp(m.message);
        }
        this.set({ error: m.message });
        if (!this.state.room) this.goHome(); // a full game, or one that has gone: we are in none
        return;
      case "seat":
        this.seatAsked?.(m.held, m.left ?? 0);
        this.seatAsked = null;
        return;
      case "hello":
        // The version check is the transport's (it must fail before a lobby exists). What the
        // screen wants from the handshake is the reachability report beside it.
        this.playerRun = !!m.host;
        return this.set({ host: m.host ?? null });
    }
  }

  /** Reconnect step: our game list just arrived — reclaim our slot if the room is still there,
   *  else the host has gone and the session is dead (item 11a-client). */
  private tryRejoin(rooms: RoomInfo[]): void {
    const plan = reconnectPlan(this.store.load(), rooms);
    if (plan) {
      this.transport?.send({ t: "join", roomId: plan.roomId, playerName: plan.playerName, token: plan.token });
    } else {
      // A player's own server that is back WITHOUT the game: the host started theirs again.
      const hostGone = this.hostIsGone();
      this.reconnecting = false;
      this.store.save(null);
      this.set({ ...EMPTY, phase: "browsing", error: "The game has ended." });
      if (hostGone) this.onRoomClosed(HOST_LEFT);
      else this.onDisconnected();
    }
  }
}
