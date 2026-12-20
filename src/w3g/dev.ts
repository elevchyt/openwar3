// The DEV entry: `?dev&w3g=<name>` — a Warcraft III replay re-enacted as an OpenWar3 match
// (README.md "Running one"). Loaded by src/dev/devBoot.ts with a dynamic import, so nothing of
// this directory is in a build that does not ask for it.
//
// It does three things devBoot cannot know how to: names the MAP the replay was played on,
// builds the match's config out of the replay's lobby (who sat where, as which race, on which
// seed), and attaches the driver once the match is up.
import { Inflate, Z_SYNC_FLUSH } from "pako";
import type { RtsController } from "../game/rts";
import { OBSERVER_PLAYER, type MeleeConfig, type SlotConfig } from "../ui/lobby";
import type { MapInfo } from "../world/mapInfo";
import type { Race } from "../data/races";
import { ReplayDriver } from "./driver";
import { parseW3g, type W3gReplay } from "./index";
import { liveHost, liveSteerHost } from "./live";
import { buildSites } from "./sites";
import { Steerer } from "./steer";
import { buildTimeline, type Timeline } from "./timeline";
import { parseW3ga, type W3ga } from "./w3ga";

export interface W3gMatch {
  replay: W3gReplay;
  timeline: Timeline;
  /** The map's leaf name, as the lobby wrote it: `5607_w3c_260919_1153_Scrimmage_v1.1.w3x`. */
  mapLeaf: string;
  /** The players the match re-enacts — everyone who gave an order, which leaves out observers. */
  players: number[];
  /** The original's STATE, when a `.w3ga` lies beside the replay (docs/w3ga.md): the match is
   *  then held to it (steer.ts). */
  w3ga: W3ga | null;
}

/** A block may end on a SYNC flush rather than a final one (container.ts), which pako's
 *  one-shot `inflate` refuses as a buffer error; its streaming inflater, pushed with that same
 *  flush, hands back everything the block holds. */
function inflateSync(z: Uint8Array): Uint8Array {
  const inf = new Inflate();
  const parts: Uint8Array[] = [];
  inf.onData = (c) => parts.push(c as Uint8Array);
  inf.push(z, Z_SYNC_FLUSH);
  if (inf.err) throw new Error(inf.msg);
  const out = new Uint8Array(parts.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of parts) (out.set(c, at), (at += c.length));
  return out;
}

/** Read a replay off the dev server's /w3g/ folder (tools/vite-plugin-w3g.ts). */
export async function fetchW3g(name: string): Promise<W3gMatch> {
  const res = await fetch(`/w3g/file?name=${encodeURIComponent(name)}`);
  if (!res.ok) throw new Error(`no replay named ${name} under the w3g folder (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const replay = parseW3g(bytes, inflateSync);
  const timeline = buildTimeline(replay);
  const players = [...new Set(timeline.intents.filter((i) => i.action.a === "order").map((i) => i.player))].sort((a, b) => a - b);
  const mapLeaf = replay.setup.settings.mapPath.split(/[\\/]/).pop() ?? "";
  // The state track, if it was recorded: `<name>.w3ga` beside `<name>.w3g`.
  const ga = await fetch(`/w3g/file?name=${encodeURIComponent(name.replace(/\.w3g$/i, ".w3ga"))}`);
  const w3ga = ga.ok ? parseW3ga(await ga.text()) : null;
  return { replay, timeline, mapLeaf, players, w3ga };
}

// Every hall a race founds, by the type the subgroup record names it.
const HALL_RACE: Record<string, Race> = {
  htow: "human", hkee: "human", hcas: "human",
  ogre: "orc", ostr: "orc", ofrt: "orc",
  etol: "nightelf", etoa: "nightelf", etoe: "nightelf",
  unpl: "undead", unp1: "undead", unp2: "undead",
};
const WORKER_RACE: Record<string, Race> = { hpea: "human", opeo: "orc", ewsp: "nightelf", uaco: "undead" };

/** The race a player PLAYED — a ladder seat is often "random" in the lobby record, and the
 *  answer is in what they had: their hall, else their workers. */
function raceOf(m: W3gMatch, player: number): Race | null {
  let worker: Race | null = null;
  for (const info of m.timeline.objects.values()) {
    if (info.orderedBy !== player) continue;
    if (HALL_RACE[info.type]) return HALL_RACE[info.type];
    worker ??= WORKER_RACE[info.type] ?? null;
  }
  if (worker) return worker;
  const slot = m.replay.setup.slots.find((s) => s.playerId === player);
  return slot && slot.race !== "random" && slot.race !== "" ? slot.race : null;
}

/** Where a player STARTED: the middle of their first orders, which are their workers sent to
 *  the mine beside their hall. A replay never says, and the map's slot is not it — a ladder
 *  game puts the two players on whichever starts it likes. */
function startOf(m: W3gMatch, player: number): [number, number] | null {
  const pts: Array<[number, number]> = [];
  for (const i of m.timeline.intents) {
    if (i.player !== player || i.action.a !== "order") continue;
    const o = i.action;
    if (o.x === undefined || o.y === undefined) continue;
    pts.push([o.x, o.y]);
    if (pts.length >= 6) break;
  }
  if (!pts.length) return null;
  pts.sort((p, q) => p[0] - q[0]);
  const x = pts[pts.length >> 1][0];
  pts.sort((p, q) => p[1] - q[1]);
  return [x, pts[pts.length >> 1][1]];
}

/**
 * The match's config: each player in the map slot whose start location their first orders are
 * nearest, as the race they played, on the replay's own seed — and this machine an OBSERVER,
 * so nobody's AI is seated and the driver is the only hand on the two seats. Returns the seat
 * map the driver needs alongside.
 */
export function w3gConfig(m: W3gMatch, info: MapInfo): { config: MeleeConfig; seats: Map<number, number> } {
  const seats = new Map<number, number>();
  const free = [...info.slots];
  for (const p of m.players) {
    const at = startOf(m, p);
    let best = 0;
    if (at) {
      let bestD = Infinity;
      free.forEach((s, i) => {
        const d = (s.startX - at[0]) ** 2 + (s.startY - at[1]) ** 2;
        if (d < bestD) (bestD = d), (best = i);
      });
    }
    const slot = free.splice(best, 1)[0];
    if (slot) seats.set(p, slot.id);
  }
  const slots: SlotConfig[] = [];
  let team = 0;
  for (const p of m.players) {
    const id = seats.get(p);
    const s = info.slots.find((x) => x.id === id);
    if (!s) continue;
    const name = m.replay.setup.players.find((x) => x.id === p)?.name ?? `Player ${p}`;
    slots.push({
      id: s.id,
      controller: "user",
      race: raceOf(m, p) ?? s.defaultRace,
      team: team++,
      startX: s.startX,
      startY: s.startY,
      name: s.name,
      mapController: s.controller,
      playerName: name,
    });
  }
  for (const n of info.neutralPlayers) {
    slots.push({ id: n.id, controller: n.controller, race: n.defaultRace, team: n.team, startX: n.startX, startY: n.startY, name: n.name } as SlotConfig);
  }
  const config: MeleeConfig = {
    slots,
    fog: "unexplored",
    seed: m.replay.setup.randomSeed | 0,
    localPlayer: OBSERVER_PLAYER,
    observer: true,
  };
  return { config, seats };
}

/** The driver, attached to the running match. The match ends where the original did: the
 *  player who left first with a LOSS (0x17 reason 7) leaves. */
export function attachW3g(m: W3gMatch, seats: Map<number, number>, attach: (make: (rts: RtsController, leave: (seat: number) => void) => ReplayDriver) => ReplayDriver): ReplayDriver {
  const lost = m.replay.stream.leaves.find((l) => l.reason === 7 && seats.has(l.player));
  const end = lost ? { ms: lost.ms, loser: lost.player } : null;
  return attach((rts, leave) => {
    const steer = m.w3ga ? new Steerer(liveSteerHost(rts), m.w3ga, w3gaSeats(m, m.w3ga, seats), buildSites(m.timeline, seats)) : null;
    return new ReplayDriver(liveHost(rts, leave), m.timeline, seats, end, steer);
  });
}

/** A player's name as both files can agree on it: the Battle.net tag (`#12631`) and the case
 *  dropped, and a space the same as the `_` the `.w3ga` writes for one. */
const nameKey = (n: string) => n.replace(/#\d+$/, "").replace(/[\s_]/g, "").toLowerCase();

/**
 * The `.w3ga`'s seats (the Observer API's player ids) → our seats. The API numbers players its
 * own way, so they are matched to the replay's by NAME, then through the driver's seat map.
 */
export function w3gaSeats(m: W3gMatch, w: W3ga, seats: ReadonlyMap<number, number>): Map<number, number> {
  const out = new Map<number, number>();
  for (const pl of w.players) {
    const p = m.replay.setup.players.find((x) => nameKey(x.name) === nameKey(pl.name));
    const seat = p && seats.get(p.id);
    if (seat !== undefined && seat !== null) out.set(pl.slot, seat);
  }
  return out;
}
