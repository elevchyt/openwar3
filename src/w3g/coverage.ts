// COVERAGE: of everything a replay holds, how much could be handed to an OpenWar3 match today
// (README.md, "Coverage"). This prices the translation layer before any of it is written: it
// names, for each kind of action, the `Command` or replay event OpenWar3 already has for it —
// and does NOT yet decide which UNIT it goes to, which is the binding table's job.
//
// The one seam out of this directory: the engine's order-id table (src/jass/orders.ts), so a
// numeric order is named by the same table a map script's `OrderId2String` reads.
import { itemDragSlot, itemUseSlot, orderIdToString, SPECIAL_ORDERS } from "../jass/orders";
import { ABILITY_FLAGS, type W3gAction, type W3gOrder } from "./actions";
import type { W3gReplay } from "./index";
import { isOrderId, rawcode } from "./reader";

/**
 * - `mapped`: OpenWar3 has a command or replay event for it.
 * - `state`: no command — it changes the player's SELECTION, which the translator must keep
 *   (every order applies to it) and which the binding table learns unit ids from.
 * - `ignored`: interface only; nothing reaches the match.
 * - `unmapped`: read correctly, and nothing in OpenWar3 takes it yet.
 * - `unparsed`: bytes we could not read. The number that must be zero.
 */
export type Status = "mapped" | "state" | "ignored" | "unmapped" | "unparsed";

export interface Row {
  /** What it is, in the file's terms: `order point smart`, `select add`. */
  key: string;
  status: Status;
  /** What it becomes: the `Command.c` or the replay event kind. */
  to: string;
  count: number;
}

/** Orders that are named but are not a spell: the string, and the command that takes it. */
const NAMED: Record<string, string> = {
  smart: "order (smart: move, attack, harvest, follow, garrison, getitem… by what it hit)",
  move: "order move",
  attack: "order attack / attackmove",
  attackground: "order attackground",
  patrol: "order patrol",
  holdposition: "order hold",
  stop: "order stop",
  harvest: "order harvest",
  returnresources: "order (return cargo)",
  repair: "repair",
  setrally: "rally",
  load: "load",
  board: "garrison / load",
  unload: "unloadone",
  unloadall: "unloadat",
  unloadallinstant: "unloadat",
  revive: "revive",
  battlestations: "battlestations",
  standdown: "standdown",
};

function classifyOrder(o: W3gOrder): Omit<Row, "count"> {
  if (o.shape === "item") return { key: "order item (give or drop)", status: "mapped", to: "giveitem / dropitem / sellitem" };
  if (o.shape === "typed") {
    const name = isOrderId(o.item) ? orderIdToString(o.item) : "";
    const what = rawcode(o.item2 ?? 0) || "?";
    const to = name === "smart" ? "order (smart onto the object of that type at the point: harvest, gather, shop…)" : name ? NAMED[name] ?? "cast (by order string)" : "";
    return { key: `order typed ${name || o.item} onto ${what}`, status: to ? "mapped" : "unmapped", to };
  }
  if (!isOrderId(o.item)) {
    // A rawcode names an OBJECT, and which command it is depends on that object's table:
    // a unit is trained or built, an upgrade researched, an ability learned, an item bought.
    if (!rawcode(o.item)) return { key: `order ${o.shape} id 0x${o.item.toString(16)}`, status: "unmapped", to: "" };
    if (o.shape === "none") return { key: "order none rawcode", status: "mapped", to: "train / research / upgradebuilding / learnskill / buyitem / revive" };
    return { key: `order ${o.shape} rawcode`, status: "mapped", to: "build" };
  }
  const use = itemUseSlot(o.item);
  if (use >= 0) return { key: `order ${o.shape} item-use`, status: "mapped", to: "useitem" };
  if (itemDragSlot(o.item) >= 0) return { key: `order ${o.shape} item-drag`, status: "mapped", to: "swapitem" };
  if (o.item === SPECIAL_ORDERS.cancel) return { key: "order cancel", status: "mapped", to: "cancelbuild / canceltrain / order stop" };
  if (o.item === SPECIAL_ORDERS.skillMenu) return { key: "order skill-menu", status: "ignored", to: "" };
  const name = orderIdToString(o.item);
  if (!name) return { key: `order ${o.shape} id ${o.item}`, status: "unmapped", to: "" };
  if (o.flags & ABILITY_FLAGS.autocastToggle) return { key: `order ${o.shape} ${name} (autocast)`, status: "mapped", to: "autocast" };
  const to = NAMED[name];
  if (to) return { key: `order ${o.shape} ${name}`, status: "mapped", to };
  // Any other named order is an ability's own `Order=` string: the cast goes to whichever
  // ability of the selected unit answers to it.
  return { key: `order ${o.shape} ${name}`, status: "mapped", to: "cast (by order string)" };
}

/** The header's version as a player would say it: 26 → 1.26, 10030 → 1.30, 10200 → 2.0. The
 *  file writes 10000 + the minor number through 1.36 (10036) and 10200 for Reforged 2.0. */
export function versionName(version: number): string {
  if (version < 10000) return `1.${version}`;
  if (version < 10100) return `1.${version - 10000}`;
  return `${Math.floor((version - 10000) / 100)}.${version % 100}`;
}

const hex = (id: number): string => "0x" + id.toString(16).padStart(2, "0");

export function classify(a: W3gAction): Omit<Row, "count"> {
  switch (a.a) {
    case "order":
      return classifyOrder(a);
    case "select":
      return { key: `select ${a.mode}`, status: "state", to: "selection" };
    case "group":
      return { key: "group assign", status: "state", to: "control group" };
    case "selectgroup":
      return { key: "group select", status: "state", to: "selection" };
    case "subgroup":
      return { key: "subgroup", status: "state", to: "which type the card belongs to" };
    case "presub":
      return { key: "pre-subgroup", status: "ignored", to: "" };
    case "selectitem":
      return { key: "select ground item", status: "ignored", to: "" };
    case "cancelrevive":
      return { key: "cancel hero revival", status: "mapped", to: "canceltrain" };
    case "dequeue":
      return { key: "dequeue", status: "mapped", to: "canceltrain" };
    case "ally":
      return { key: "ally options", status: "mapped", to: "event ally" };
    case "give":
      return { key: "give resources", status: "mapped", to: "event give" };
    case "ping":
      return { key: "minimap ping", status: "mapped", to: "event ping" };
    case "pause":
    case "resume":
      return { key: a.a, status: "mapped", to: "event pause (a note)" };
    case "speed":
    case "speedup":
    case "speeddown":
      return { key: "game speed", status: "mapped", to: "event speed (a note)" };
    case "cheat":
      return { key: `cheat ${hex(a.id)}`, status: "mapped", to: "event cheat" };
    case "esc":
    case "skillmenu":
    case "buildmenu":
      return { key: a.a, status: "ignored", to: "" };
    case "save":
    case "savedone":
      return { key: "save game", status: "ignored", to: "" };
    case "trigchat":
      return { key: "trigger chat", status: "mapped", to: "event chat" };
    case "trigger":
      return { key: "scenario trigger", status: "unmapped", to: "" };
    case "sync":
      return { key: "synced game cache", status: "unmapped", to: "" };
    case "syncdata":
      return { key: `script sync data "${a.prefix}"`, status: "unmapped", to: "" };
    case "other":
      return { key: `action ${hex(a.id)}`, status: "ignored", to: "" };
    case "unknown":
      return { key: `action ${hex(a.id)}`, status: "unparsed", to: "" };
  }
}

export interface Coverage {
  replays: number;
  /** Files that were not replays, or whose setup could not be read: [name, why]. */
  failed: Array<[string, string]>;
  /** How many replays of each game version (`1.30 build 6061`). */
  versions: Map<string, number>;
  /** How many replays on each map. */
  maps: Map<string, number>;
  rows: Map<string, Row>;
  actions: number;
  chat: number;
  /** Bytes left behind an action id with no layout. */
  unparsedBytes: number;
  /** Per unknown action id: how often, and the id of the action BEFORE it — an unknown id
   *  right after one particular known id usually means THAT one's layout is read short. */
  unknown: Map<number, { count: number; after: Map<number | string, number> }>;
  /** Replays whose data stream stopped at a record id with no layout: [name, id, ms]. */
  stopped: Array<[string, number, number]>;
  gameMs: number;
}

export function emptyCoverage(): Coverage {
  return { replays: 0, failed: [], versions: new Map(), maps: new Map(), rows: new Map(), actions: 0, chat: 0, unparsedBytes: 0, unknown: new Map(), stopped: [], gameMs: 0 };
}

const bump = <K>(m: Map<K, number>, k: K, n = 1): void => void m.set(k, (m.get(k) ?? 0) + n);

export function addReplay(c: Coverage, name: string, replay: W3gReplay): void {
  c.replays++;
  const { header, setup, stream } = replay;
  bump(c.versions, `${versionName(header.version)} build ${header.build}`);
  bump(c.maps, setup.settings.mapPath.split(/[\\/]/).pop() ?? "");
  c.gameMs += stream.lengthMs;
  c.chat += stream.chat.length;
  if (stream.stoppedAt) c.stopped.push([name, stream.stoppedAt.id, stream.stoppedAt.ms]);
  for (const block of stream.commands) {
    let before: number | string = "start of block";
    for (const a of block.actions) {
      c.actions++;
      const row = classify(a);
      const have = c.rows.get(row.key);
      if (have) have.count++;
      else c.rows.set(row.key, { ...row, count: 1 });
      if (a.a === "unknown") {
        c.unparsedBytes += a.bytes;
        let u = c.unknown.get(a.id);
        if (!u) c.unknown.set(a.id, (u = { count: 0, after: new Map() }));
        u.count++;
        bump(u.after, before);
      }
      before = a.a === "other" || a.a === "cheat" ? a.id : a.a;
    }
  }
}

/** The totals by status, as [status, count, share of all actions]. */
export function totals(c: Coverage): Array<[Status, number, number]> {
  const by = new Map<Status, number>();
  for (const r of c.rows.values()) bump(by, r.status, r.count);
  const order: Status[] = ["mapped", "state", "ignored", "unmapped", "unparsed"];
  return order.map((s) => [s, by.get(s) ?? 0, c.actions ? (by.get(s) ?? 0) / c.actions : 0]);
}

/** The report as plain text — what tools/replay-converter/coverage.cjs prints. */
export function report(c: Coverage, top = 60): string {
  const out: string[] = [];
  const pct = (n: number): string => (n * 100).toFixed(2).padStart(6) + "%";
  out.push(`${c.replays} replays read, ${c.failed.length} refused, ${(c.gameMs / 3600000).toFixed(1)} game hours, ${c.actions} actions, ${c.chat} chat lines`);
  out.push("");
  out.push("versions");
  for (const [k, n] of [...c.versions].sort((a, b) => b[1] - a[1])) out.push(`  ${String(n).padStart(6)}  ${k}`);
  out.push("");
  out.push("by status");
  for (const [s, n, share] of totals(c)) out.push(`  ${s.padEnd(9)} ${String(n).padStart(9)} ${pct(share)}`);
  out.push("");
  out.push(`actions (top ${top} of ${c.rows.size})`);
  const rows = [...c.rows.values()].sort((a, b) => b.count - a.count);
  for (const r of rows.slice(0, top)) out.push(`  ${String(r.count).padStart(9)} ${pct(r.count / c.actions)}  ${r.status.padEnd(9)} ${r.key}${r.to ? `  ->  ${r.to}` : ""}`);
  const gaps = rows.filter((r) => r.status === "unmapped" || r.status === "unparsed");
  out.push("");
  out.push(gaps.length ? "not covered" : "not covered: nothing");
  for (const r of gaps) out.push(`  ${String(r.count).padStart(9)}  ${r.status.padEnd(9)} ${r.key}`);
  if (c.unknown.size) {
    out.push("");
    out.push(`action ids with no layout (${c.unparsedBytes} bytes left unread)`);
    for (const [id, u] of [...c.unknown].sort((a, b) => b[1].count - a[1].count)) {
      const after = [...u.after].sort((a, b) => b[1] - a[1]).slice(0, 4);
      out.push(`  ${hex(id)} x${u.count}   after: ${after.map(([k, n]) => `${typeof k === "number" ? hex(k) : k} x${n}`).join(", ")}`);
    }
  }
  if (c.stopped.length) {
    out.push("");
    out.push(`data streams that stopped at an unknown record (${c.stopped.length})`);
    for (const [name, id, ms] of c.stopped.slice(0, 20)) out.push(`  ${hex(id)} at ${(ms / 60000).toFixed(1)} min  ${name}`);
  }
  if (c.failed.length) {
    out.push("");
    out.push(`refused (${c.failed.length})`);
    for (const [name, why] of c.failed.slice(0, 20)) out.push(`  ${name}: ${why}`);
  }
  return out.join("\n");
}
