// The TIMELINE: every order a player gave, with the units it was given TO (README.md).
//
// An order in a .w3g names no unit. It applies to the player's selection at that moment, and
// the selection is only ever written as CHANGES — add these, remove those, recall group 3.
// This walks those changes per player and hands each order out with the selection it found,
// still in the original engine's object ids. Turning those into OpenWar3 units is the binding's
// job (bind.ts); this file imports nothing from the game.
//
// It also learns, from the WHOLE file before anything is played, which unit TYPE each object
// id is: the subgroup record (0x19) that follows a selection change names the selected type
// beside one of its ids, and a select of exactly one unit followed by its subgroup types that
// unit. The binding needs the type before the unit's first order, which is often the very
// first time the id appears.
import type { ObjId, W3gAction, W3gOrder } from "./actions";
import type { W3gReplay } from "./index";
import { rawcode } from "./reader";

/** An object id as a map key. */
export function objKey(o: ObjId): string {
  return `${o[0]}:${o[1]}`;
}

/** What the file says about one object id. */
export interface ObjInfo {
  key: string;
  id: ObjId;
  /** The player whose selection it was in (or whose order targeted it). */
  owner: number;
  /** Its unit type, when a subgroup record named it ('hpea'); "" while unknown. */
  type: string;
  /** Game time of its first appearance, ms. */
  firstMs: number;
  /** The player that gave it an ORDER — which only its owner can (an enemy unit can be clicked
   *  on, and so selected, but an order to it goes nowhere). -1 while nobody has. This, and not
   *  `owner`, is what the binding trusts to say whose unit an id is. */
  orderedBy: number;
}

export interface Intent {
  ms: number;
  player: number;
  /** The order, ping, alliance change or resource gift. */
  action: W3gAction;
  /** The selection the order applied to, in selection order. Empty for a non-order. */
  selection: string[];
  /** The subgroup the command card belonged to: its type and the unit the record named. */
  activeType: string;
  activeUnit: string;
}

export interface Timeline {
  intents: Intent[];
  objects: Map<string, ObjInfo>;
  /** Orders given with an empty selection (nothing the order could have gone to). */
  emptySelection: number;
}

/** Actions that carry a decision onto the match. */
function isIntent(a: W3gAction): boolean {
  return a.a === "order" || a.a === "cancelrevive" || a.a === "dequeue" || a.a === "ally" || a.a === "give" || a.a === "ping" || a.a === "trigchat";
}

/** The type of every object id the file names, read before playback (see the header). */
export function learnObjects(replay: W3gReplay): Map<string, ObjInfo> {
  const objects = new Map<string, ObjInfo>();
  const see = (o: ObjId, owner: number, ms: number): ObjInfo => {
    const key = objKey(o);
    let info = objects.get(key);
    if (!info) objects.set(key, (info = { key, id: o, owner, type: "", firstMs: ms, orderedBy: -1 }));
    return info;
  };
  for (const block of replay.stream.commands) {
    for (const a of block.actions) {
      if (a.a === "select" || a.a === "group") for (const u of a.units) see(u, block.player, block.ms);
      else if (a.a === "subgroup") {
        const t = rawcode(a.item);
        const info = see(a.unit, block.player, block.ms);
        if (t && !info.type) info.type = t;
      }
    }
  }
  return objects;
}

/** One player's selection state as the actions change it. */
class Hands {
  selection: string[] = [];
  groups = new Map<number, string[]>();
  activeType = "";
  activeUnit = "";

  apply(a: W3gAction): void {
    switch (a.a) {
      case "select": {
        const keys = a.units.map(objKey);
        if (a.mode === "add") {
          for (const k of keys) if (!this.selection.includes(k)) this.selection.push(k);
        } else {
          const gone = new Set(keys);
          this.selection = this.selection.filter((k) => !gone.has(k));
        }
        break;
      }
      case "group":
        // Ctrl+digit: the group is exactly these (which are the selection at the time).
        this.groups.set(a.group, a.units.map(objKey));
        break;
      case "selectgroup":
        this.selection = [...(this.groups.get(a.group) ?? [])];
        break;
      case "subgroup":
        this.activeType = rawcode(a.item);
        this.activeUnit = objKey(a.unit);
        break;
    }
  }
}

export function buildTimeline(replay: W3gReplay): Timeline {
  const objects = learnObjects(replay);
  const hands = new Map<number, Hands>();
  const intents: Intent[] = [];
  let emptySelection = 0;
  for (const block of replay.stream.commands) {
    let h = hands.get(block.player);
    if (!h) hands.set(block.player, (h = new Hands()));
    for (const a of block.actions) {
      h.apply(a);
      if (!isIntent(a)) continue;
      const isOrder = a.a === "order";
      if (isOrder && h.selection.length === 0) emptySelection++;
      if (isOrder) {
        for (const k of h.selection) {
          const info = objects.get(k);
          if (info && info.orderedBy < 0) info.orderedBy = block.player;
        }
      }
      intents.push({
        ms: block.ms,
        player: block.player,
        action: a,
        selection: isOrder || a.a === "dequeue" ? [...h.selection] : [],
        activeType: h.activeType,
        activeUnit: h.activeUnit,
      });
    }
  }
  return { intents, objects, emptySelection };
}

/** The orders of a timeline, for code that wants only them. */
export function orders(t: Timeline): Array<Intent & { action: W3gOrder }> {
  return t.intents.filter((i): i is Intent & { action: W3gOrder } => i.action.a === "order");
}
