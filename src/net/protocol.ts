// The relay wire protocol — shared verbatim by the browser client (src/net/) and the
// relay service (server/relay.mjs).
//
// The relay is deliberately DUMB: it keeps a room table and forwards bytes. It never
// simulates, never validates a game order, and never sees a byte of Blizzard data. That
// is what lets it run on a free tier, and what keeps docs/multiplayer.md's legal line
// intact — the authoritative sim lives on the HOST client, which already holds a licensed
// install (see docs/multiplayer.md "Why the host, and not a server").
//
// Everything below the `Envelope` layer is opaque to the relay: game traffic travels as
// `relay`/`deliver` payloads it forwards without inspecting.

/** A player as the lobby knows them. `id` is assigned by the relay and is unique per room. */
export interface PeerInfo {
  id: number;
  name: string;
  /** The room's authority. Exactly one peer is the host; it is the peer that created the room. */
  host: boolean;
}

/** A room as it appears in the game list (WC3's LAN screen lists games, not codes). */
export interface RoomInfo {
  id: string;
  /** Game name as the host typed it — the "Game Creator" column on LocalMultiplayerJoin. */
  name: string;
  hostName: string;
  /** The map's own name, for the game list ("Echo Isles"). */
  mapName: string;
  /**
   * The map's path inside the install ("Maps\\FrozenThrone\\(2)EchoIsles.w3x") — how a
   * joiner finds the SAME map in ITS OWN install.
   *
   * A map every install has — the stock ones — never crosses the wire: each player opens its own
   * licensed copy, and the path is the whole handshake. A joiner whose install LACKS the map (a
   * custom one) is handed it by the HOST, peer to peer inside game traffic, and keeps it in its
   * own `Maps\Download\` as Warcraft III did (net/mapTransfer.ts, assets/downloadedMaps.ts) —
   * the relay forwards the pieces without knowing what they are.
   */
  mapPath: string;
  players: number;
  maxPlayers: number;
  /** The host chose Full Observers: the game list prints the game's own `GAMELIST_OBSERVERS`
   *  " (observers)" after it, and `maxPlayers` counts the bench. */
  observers: boolean;
  /** The edition the host is playing (src/data/edition.ts) — a Reign of Chaos client reads
   *  different object tables, so the two can never share a match and each lists only its own.
   *  Absent from a relay older than this field, and read as the expansion then. */
  edition?: "roc" | "tft";
  /** The host's Game Speed rung (src/data/gameSpeed.ts), printed on the join screen. Absent from
   *  an older relay or host, and read as Fast then. The MATCH takes its speed from `start`'s
   *  `advanced`, never from this. */
  speed?: number;
  /** The host's OpenWar3 version, as its client said in `create` (0.4.15+). Absent from an older
   *  host or relay. Read only to word a map download that got no answer (ui/mapDownload.ts): a
   *  host that never said may predate map downloads altogether. */
  version?: string;
}

// --- client → relay ---------------------------------------------------------------

export type ClientMessage =
  /** Announce a game. The sender becomes the room's host, hence its authority. */
  | { t: "create"; name: string; playerName: string; mapName: string; mapPath: string; maxPlayers: number; observers?: boolean; edition?: "roc" | "tft"; speed?: number; version?: string }
  /** Ask for the game list. The relay also pushes `rooms` unprompted when it changes. */
  | { t: "list" }
  /** Join a room. `token` is a REJOIN token from an earlier `created`/`joined` in this room —
   *  present it to reclaim the same slot after a dropped connection (Phase E item 11). Absent
   *  for a first-time join. */
  | { t: "join"; roomId: string; playerName: string; token?: string }
  | { t: "leave" }
  /** HOST only: let a dropped player's held seat go now, rather than when the relay's hold runs
   *  out — WC3's "Waiting for players..." countdown reached zero. Ignored for a live peer. */
  | { t: "drop"; peerId: number }
  /** From the MAIN MENU after a drop: is the seat this token opens still held? Answered `seat`. */
  | { t: "seat"; roomId: string; token: string }
  /** …and the player's No to reconnecting: give that held seat up now (a leave, to the room). */
  | { t: "abandon"; roomId: string; token: string }
  /** Opaque game traffic. `to` omitted = everyone else in the room. */
  | { t: "relay"; to?: number; data: unknown }
  /** Something this client SAW, for the relay's event log (server/rooms.mjs `report`,
   *  server/eventLog.mjs): a map download that failed, an error thrown in a match, a match
   *  started or ended. Sent only to a relay whose `hello` said `reports` (an older one answers
   *  "Unknown message"); never answered. `data` is flat — strings, numbers, booleans. */
  | { t: "report"; event: string; level?: "info" | "warn" | "error"; data?: Record<string, string | number | boolean | null> };

// --- relay → client ---------------------------------------------------------------

export type ServerMessage =
  /** Handshake: sent once on connect, before anything else. */
  | { t: "hello"; protocol: number; host?: HostInfo; reports?: boolean }
  /** `token` is this peer's OWN rejoin token — secret, sent only to it, never in a peer list.
   *  Stash it; presenting it on a later `join` reclaims this exact slot (item 11). */
  | { t: "created"; room: RoomInfo; you: PeerInfo; token: string }
  | { t: "rooms"; rooms: RoomInfo[] }
  | { t: "joined"; room: RoomInfo; you: PeerInfo; peers: PeerInfo[]; token: string }
  | { t: "peer-join"; peer: PeerInfo }
  | { t: "peer-leave"; peerId: number }
  /** The answer to `seat`: the seat is still held for this token, for `left` ms more. */
  | { t: "seat"; held: boolean; left?: number }
  /** A peer's connection DROPPED (item 11). Its slot is HELD for reconnect, not freed — this
   *  is distinct from `peer-leave`, which is a chosen departure. A roster may show "reconnecting". */
  | { t: "peer-drop"; peerId: number; holdMs?: number }
  /** A dropped peer came back on its token, reclaiming the SAME id it had before. */
  | { t: "peer-rejoin"; peer: PeerInfo }
  /** The host vanished. The match cannot continue — v1 has no host migration. */
  | { t: "room-closed"; reason: string }
  | { t: "deliver"; from: number; data: unknown }
  | { t: "error"; message: string };

// --- game traffic (inside `relay`/`deliver`) ---------------------------------------
//
// Everything below is opaque to the relay — it forwards these without looking. This is the
// layer the command stream and the snapshot stream will join (docs/multiplayer.md Phase C/E);
// `start` is the first member, and the only one so far.

/**
 * The host's "we are playing this, now". Sent to every peer the instant the host presses
 * Start Game, and the host acts on its own copy at the same moment.
 *
 * It carries the whole match identity: which map, who is in which slot, and the seed. Every
 * recipient builds the SAME `MeleeConfig` from it — the one difference between two clients is
 * which slot each calls its own, and each works that out from `slots[].peer` rather than from
 * anything the host has to say separately.
 */
export interface StartMatch {
  k: "start";
  /** Where the map lives in the install. Resolved locally by every client — see RoomInfo. */
  mapPath: string;
  /** The map's name, for the "you don't have this map" message a joiner may have to show. */
  mapName: string;
  /** The match's RNG seed. The host rolls it once; nobody else rolls one (Phase A). */
  seed: number;
  /** The seated slots, exactly as `MeleeConfig.slots` — plus, for a human slot, the relay
   *  peer id sitting in it. A client's own slot is the one whose `peer` is its own id. */
  slots: Array<{
    id: number;
    controller: "user" | "computer";
    race: string;
    /** The seat CHOSE Random (or the host rolled every race): `race` is what it rolled, and this
     *  says the player is shown as a question mark on the voice plates (issue #133). */
    random?: boolean;
    team: number;
    /** The colour the lobby gave the seat (a PLAYER_COLORS index — `SetPlayerColor`). Absent
     *  reads as the slot's own index, WC3's default. */
    color?: number;
    /** The seat's handicap in per cent (`SlotConfig.handicap`). Absent reads as 100. */
    handicap?: number;
    startX: number;
    startY: number;
    /** …dealt by the host (world/startPlaces.ts) rather than the map's own for the slot. */
    placed?: boolean;
    peer?: number;
    /** WHICH computer, on a computer slot — `MeleeDifficulty()` (src/ai/ids.ts). Absent on a
     *  human's slot; absent on a computer's reads as MELEE_NORMAL. */
    aiDifficulty?: number;
    /** …and whether it is a Computer+ (src/ai/plus/) — the host's Advanced Options switch. */
    aiPlus?: boolean;
    /** The person in the seat, by name — what the LOADING SCREEN's roster prints (issue #78).
     *  On a computer slot only a Computer+ has one, the host's roll ("AI_WarmTheory",
     *  ui/aiNames.ts); a classic computer is named by what it is. */
    name?: string;
  }>;
  /** Who is WATCHING: the Observers bench, by relay peer. They hold no slot above — each
   *  machine seats them one past the last player there is (ui/lobby.ts OBSERVER_PLAYER). */
  observers?: Array<{ peer: number; name: string }>;
  /** The host's Advanced Options, so every machine builds the same match from them
   *  (src/net/advancedOptions.ts). Absent reads as the defaults. */
  advanced?: import("./advancedOptions").AdvancedOptions;
}

/**
 * One player action, on its way to the host (Phase E item 9). The shape and the identity rule
 * live in [`commandLink.ts`](./commandLink.ts) — deliberately not here, because the rule that
 * matters (the sender is the relay's `from` stamp, never anything in the payload) wants to sit
 * next to the code that enforces it rather than next to a type alias.
 */
export type { CommandMessage } from "./commandLink";

/** The game LOBBY's traffic (issue #77): the host's seating broadcast, a client's request to
 *  change its own row, and lobby chat. Shapes and rules in [`lobbySetup.ts`](./lobbySetup.ts). */
export type { LobbySetup, LobbyRequest, LobbyChat } from "./lobbySetup";

export type GameMessage =
  | StartMatch
  | import("./commandLink").CommandMessage
  | import("../game/matchLink").PauseRequestMessage
  | import("../game/matchLink").PauseStateMessage
  | import("./lobbySetup").LobbySetup
  | import("./lobbySetup").LobbyRequest
  | import("./lobbySetup").LobbyChat
  | import("./mapTransfer").MapGet
  | import("./mapTransfer").MapPart
  | import("./mapTransfer").MapGot;

/** Bumped whenever the shapes above change incompatibly; the client refuses a mismatch
 *  rather than failing in a confusing way three messages later. */
export const PROTOCOL_VERSION = 14; // 14: `drop`/`seat`/`abandon`, a refused stale rejoin — 13: observers, colours, advanced options

/** What the relay answers a rejoin whose seat has been let go (server/rooms.mjs `DROPPED`).
 *  The one refusal the client must recognise: it means "you were disconnected", not "try again". */
export const DROPPED_MESSAGE = "You were dropped from the game.";

/**
 * What the relay knows about ITS OWN reachability, sent with the handshake.
 *
 * A page cannot find out whether other machines can reach it — it can only reach itself. The
 * server can: it knows which interface it bound and what addresses this machine has. So the one
 * LAN failure that is genuinely diagnosable is diagnosed on the side that can see it, and the
 * screen prints the answer instead of the player discovering it from an empty game list on the
 * other machine.
 *
 * Sent only by a relay that is SERVING THE PAGE (the dev server's plugin, the desktop app). A
 * standalone or cloud relay omits it: its own addresses say nothing about how a player reaches
 * the page, and a wrong address is worse than none. The field is therefore optional in both
 * directions and needs no `PROTOCOL_VERSION` bump — an older client ignores it, and a client
 * that does not get one simply says nothing about the network.
 */
export interface HostInfo {
  /** Who is serving: the dev server (`pnpm dev`) or the packaged game. They fail differently
   *  and the fixes are not the same sentence, so the client words it and the server does not. */
  kind: "dev" | "app";
  /** False when the server is bound to the LOOPBACK interface only — the `pnpm dev` without
   *  `--host` case — or when this machine has no network address at all. Games created here
   *  are then invisible to every other machine, and nothing at the far end will say so. */
  lan: boolean;
  /** `host:port` for each non-loopback IPv4 address, ready to be typed into a browser on
   *  another machine. Empty when there is nothing to offer. */
  addresses: string[];
}

/** Default relay port, for the STANDALONE server (`node server/relay.mjs`). Overridable via
 *  PORT (the env var Railway/Render both inject). A dev server or an exported build serves the
 *  relay on its own port instead — see RELAY_PATH. */
export const DEFAULT_RELAY_PORT = 8787;

/** Where the relay lives on a server that also serves the page — the dev server
 *  (tools/vite-plugin-relay.ts) and, later, the exported game's own process. MUST equal the
 *  path that plugin claims; the two are hand-kept in sync because the plugin is loaded by
 *  Vite's config, outside this module graph. The standalone relay accepts any path, so this
 *  suffix is harmless when VITE_RELAY_URL points at one. */
export const RELAY_PATH = "/relay";
