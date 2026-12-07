// The ACTIONS inside a command block: what a player's hands told the game (README.md).
//
// "w3g_actions.txt" (blue & nagger) — the ids and layouts of 1.14b and later, which is every
// replay a ladder has. An action has NO length of its own: each id implies its layout, so one
// layout read wrong derails the rest of its command block (and only that block — the block
// carries its length). That is why an id we do not know ends the block as an `unknown` action
// naming how many bytes were left, and why the coverage tool counts those: the list of ids
// below is PROVED by the report coming back with none, not by this file.
//
// Checked against a 1.30.4 replay: 0x16 select, 0x1A, 0x19 select-subgroup and the cheats.
// The ids from 0x69 up are from later community notes and say UNVERIFIED where they sit.
import { ByteReader, W3gError } from "./reader";

/** The pair of 32-bit ids the game names a unit, an item or a destructible by. NOT stable
 *  across engines: it is the original game's own handle and counter for that run. */
export type ObjId = readonly [number, number];

/** `[0xFFFFFFFF, 0xFFFFFFFF]` — "no object": a point order at bare ground. */
export function isNoObject(o: ObjId): boolean {
  return o[0] === 0xffffffff && o[1] === 0xffffffff;
}

/** Ability flags (w3g_actions.txt §"AbilityFlags"). */
export const ABILITY_FLAGS = {
  queue: 0x0001, // Shift held
  toAllInGroup: 0x0002,
  areaEffect: 0x0004,
  group: 0x0008, // "apply to all units of the subgroup"
  moveGroupWithoutFormation: 0x0010,
  subgroupCommand: 0x0040, // Ctrl held
  autocastToggle: 0x0100,
} as const;

/**
 * An order: the five 0x10–0x14 actions, which differ only in what they are AIMED at.
 * `item` is a rawcode (train/build/research/learn/buy) or a numeric order id (reader.ts
 * `isOrderId`); it applies to the player's CURRENT SELECTION, which the file never repeats.
 */
export interface W3gOrder {
  a: "order";
  /** `none` 0x10 · `point` 0x11 · `target` 0x12 · `item` 0x13 (give or drop) · `typed` 0x14. */
  shape: "none" | "point" | "target" | "item" | "typed";
  flags: number;
  item: number;
  x?: number;
  y?: number;
  /** 0x12 and 0x13: what it was aimed at (`isNoObject` for bare ground). */
  target?: ObjId;
  /** 0x13: the item being handed over or dropped. */
  itemObj?: ObjId;
  /** 0x14: the TYPE of the object the order was aimed at — a tree ('LTlt'), a gold mine
   *  ('ngme'), a Tavern, a building — at (x2, y2). Read off W3Champions replays: the notes call
   *  this a "two-target" order, and in practice it is a right-click onto an object the order
   *  names by type and place rather than by id (the 9 bytes after it are the same for every
   *  tree, so they are not an id). Trees, mines and shops do not move, so type + point finds it. */
  item2?: number;
  x2?: number;
  y2?: number;
}

export type W3gAction =
  | W3gOrder
  | { a: "pause" }
  | { a: "resume" }
  | { a: "speed"; speed: number }
  | { a: "speedup" }
  | { a: "speeddown" }
  | { a: "save"; name: string }
  | { a: "savedone" }
  /** 0x16: the selection CHANGED by these units — added to it, or taken out of it. */
  | { a: "select"; mode: "add" | "remove"; units: ObjId[] }
  /** 0x17: Ctrl+digit — the group now holds exactly these. */
  | { a: "group"; group: number; units: ObjId[] }
  /** 0x18: the digit — the selection is now that group. */
  | { a: "selectgroup"; group: number }
  /** 0x19: Tab — which unit TYPE in the selection the command card now belongs to. */
  | { a: "subgroup"; item: number; unit: ObjId }
  /** 0x1A: written before the 0x19 that follows a selection change. Carries nothing. */
  | { a: "presub" }
  /** 0x1C: a click on an item lying on the ground. */
  | { a: "selectitem"; item: ObjId }
  /** 0x1D: a hero's revival cancelled at the altar. */
  | { a: "cancelrevive"; unit: ObjId }
  /** 0x1E: a slot of the building queue clicked away (slot 0 is the one in progress). */
  | { a: "dequeue"; slot: number; item: number }
  | { a: "cheat"; id: number }
  | { a: "ally"; slot: number; flags: number }
  | { a: "give"; slot: number; gold: number; lumber: number }
  /** 0x60: a chat line the MAP's triggers were listening for. */
  | { a: "trigchat"; text: string }
  | { a: "esc" }
  /** 0x62: a wait on a scenario trigger. */
  | { a: "trigger" }
  | { a: "skillmenu" }
  | { a: "buildmenu" }
  | { a: "ping"; x: number; y: number }
  /** 0x6B–0x6D: a value a map stored in a synced game cache (W3MMD statistics ride these). */
  | { a: "sync"; file: string; mission: string; key: string; value: number }
  /** 0x77: a script's BlzSendSyncData — a ladder host's own map script talks through these. */
  | { a: "syncdata"; prefix: string; payload: string }
  /** A known id of a known length that says nothing a translation needs. */
  | { a: "other"; id: number }
  /** An id with no layout here. `bytes` were left in the command block and are not parsed. */
  | { a: "unknown"; id: number; bytes: number };

function obj(r: ByteReader): ObjId {
  return [r.u32(), r.u32()];
}
function objs(r: ByteReader): ObjId[] {
  const n = r.u16();
  const out: ObjId[] = [];
  for (let i = 0; i < n; i++) out.push(obj(r));
  return out;
}

/** The head every order shares: flags, the item id, and two words nobody has named. */
function orderHead(r: ByteReader, version: number, shape: W3gOrder["shape"]): W3gOrder {
  // The flags were one byte before 1.13, and the two unknown words arrived with 1.07.
  const flags = version >= 13 ? r.u16() : r.u8();
  const item = r.u32();
  if (version >= 7) r.skip(8);
  return { a: "order", shape, flags, item };
}

/** 0x20 and 0x22–0x32: the single-player cheats, by how many bytes each carries. */
function cheatLength(id: number): number {
  if (id === 0x27 || id === 0x28 || id === 0x2d) return 5; // KeyserSoze / LeafItToMe / GreedIsGood: an amount
  if (id === 0x2e) return 4; // DayLightSavings: a time of day
  return 0;
}

/** One action, or `null` for an id with no layout (the caller ends the block there). */
function readAction(id: number, r: ByteReader, version: number): W3gAction | null {
  switch (id) {
    case 0x01:
      return { a: "pause" };
    case 0x02:
      return { a: "resume" };
    case 0x03:
      return { a: "speed", speed: r.u8() };
    case 0x04:
      return { a: "speedup" };
    case 0x05:
      return { a: "speeddown" };
    case 0x06:
      return { a: "save", name: r.cstring() };
    case 0x07:
      r.skip(4);
      return { a: "savedone" };
    case 0x10:
      return orderHead(r, version, "none");
    case 0x11: {
      const o = orderHead(r, version, "point");
      o.x = r.f32();
      o.y = r.f32();
      return o;
    }
    case 0x12: {
      const o = orderHead(r, version, "target");
      o.x = r.f32();
      o.y = r.f32();
      o.target = obj(r);
      return o;
    }
    case 0x13: {
      const o = orderHead(r, version, "item");
      o.x = r.f32();
      o.y = r.f32();
      o.target = obj(r);
      o.itemObj = obj(r);
      return o;
    }
    case 0x14: {
      const o = orderHead(r, version, "typed");
      o.x = r.f32();
      o.y = r.f32();
      o.item2 = r.u32();
      r.skip(9);
      o.x2 = r.f32();
      o.y2 = r.f32();
      return o;
    }
    case 0x16: {
      const mode = r.u8() === 2 ? "remove" : "add";
      return { a: "select", mode, units: objs(r) };
    }
    case 0x17: {
      const group = r.u8();
      return { a: "group", group, units: objs(r) };
    }
    case 0x18: {
      const group = r.u8();
      r.skip(1);
      return { a: "selectgroup", group };
    }
    case 0x19: {
      const item = r.u32();
      return { a: "subgroup", item, unit: obj(r) };
    }
    case 0x1a:
      return { a: "presub" };
    case 0x1b:
      r.skip(9);
      return { a: "other", id };
    case 0x1c:
      r.skip(1);
      return { a: "selectitem", item: obj(r) };
    case 0x1d:
      return { a: "cancelrevive", unit: obj(r) };
    case 0x1e: {
      const slot = r.u8();
      return { a: "dequeue", slot, item: r.u32() };
    }
    case 0x21:
      r.skip(8);
      return { a: "other", id };
    case 0x50: {
      const slot = r.u8();
      return { a: "ally", slot, flags: r.u32() };
    }
    case 0x51: {
      const slot = r.u8();
      const gold = r.u32();
      return { a: "give", slot, gold, lumber: r.u32() };
    }
    case 0x60:
      r.skip(8);
      return { a: "trigchat", text: r.cstring() };
    case 0x61:
      return { a: "esc" };
    case 0x62:
      r.skip(12);
      return { a: "trigger" };
    case 0x65: // the skill menu before 1.14b, when every id from here sat one lower
    case 0x66:
      return { a: "skillmenu" };
    case 0x67:
      return { a: "buildmenu" };
    case 0x68: {
      const x = r.f32();
      const y = r.f32();
      r.skip(4);
      return { a: "ping", x, y };
    }
    case 0x69: // continue game (a won match played on) — block B, then block A
    case 0x6a:
      r.skip(16);
      return { a: "other", id };
    case 0x6b: // SyncStoredInteger
    case 0x6c: // SyncStoredReal — UNVERIFIED, read as the integer's layout
    case 0x6d: {
      // SyncStoredBoolean — UNVERIFIED, likewise
      const file = r.cstring();
      const mission = r.cstring();
      const key = r.cstring();
      return { a: "sync", file, mission, key, value: r.u32() };
    }
    case 0x75:
      r.skip(1);
      return { a: "other", id };
    case 0x77: {
      // BlzSendSyncData: a prefix, a payload, a zero word. Read off W3Champions replays
      // (`"T"`, `"AAE==QYzfgA=="`, 0) — the notes this file started from gave 0x77 a fixed
      // 13 bytes and this layout to 0x78, and the next action read as garbage every time.
      const prefix = r.cstring();
      const payload = r.cstring();
      r.skip(4);
      return { a: "syncdata", prefix, payload };
    }
    case 0x78: // UNVERIFIED (1.31+): read as 0x77's layout
      r.cstring();
      r.cstring();
      r.skip(4);
      return { a: "other", id };
    case 0x7a: // an object, then two rawcodes ('Aque', 'opeo') — 16 bytes in W3Champions replays
      r.skip(16);
      return { a: "other", id };
    case 0x7b: // UNVERIFIED (1.31+)
      r.skip(16);
      return { a: "other", id };
  }
  if (id === 0x20 || (id >= 0x22 && id <= 0x32)) {
    r.skip(cheatLength(id));
    return { a: "cheat", id };
  }
  return null;
}

/**
 * Every action of one command block. Never throws: an id with no layout, or a layout that
 * runs off the block, ends it as one `unknown` action — the rest of the replay is unharmed.
 */
export function readActions(bytes: Uint8Array, version: number): W3gAction[] {
  const r = new ByteReader(bytes);
  const out: W3gAction[] = [];
  while (!r.eof) {
    const at = r.pos;
    const id = r.u8();
    let action: W3gAction | null;
    try {
      action = readAction(id, r, version);
    } catch (e) {
      if (!(e instanceof W3gError)) throw e;
      action = null;
    }
    if (!action) {
      out.push({ a: "unknown", id, bytes: bytes.length - at - 1 });
      break;
    }
    out.push(action);
  }
  return out;
}
