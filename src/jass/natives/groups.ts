// Unit-group natives (Phase 7 milestone 7.16 — issue #33; see docs/triggers.md).
//
// A `group` is a set of units, and the engine's answer to "which units are over
// there?". It's the workhorse of custom maps: the GUI action
//   "Pick every unit in <region> matching <condition> and do <actions>"
// compiles to
//   call ForGroupBJ( GetUnitsInRectMatching(gg_rct_Foo, Condition(function Filt)), function Act )
// and blizzard.j's ForGroupBJ / GetUnitsInRectMatching / CountUnitsInGroup /
// GroupPickRandomUnit / GroupAddGroup all ride on the same handful of natives below:
// CreateGroup, the GroupEnum* scans, ForGroup + GetEnumUnit, and the boolexpr filter
// (GetFilterUnit). Wave spawns, AoE damage and mass orders all go through here.
//
// Enumeration reads the LIVE sim through EngineHooks.enumUnits and mints an interned
// unit handle per sim unit (Runtime.unitForSim), so an enumerated unit is the SAME
// handle the event pump hands to GetTriggerUnit and the one CreateUnit returned —
// which is what makes JASS `==` and IsUnitInGroup work across the two.
//
// The GroupEnum* natives CLEAR the group before filling it (they replace its contents,
// they don't accumulate) — the reason the recycled-"enum group" idiom works without an
// explicit GroupClear. Confirmed against the community references (thehelper/Hive JASS
// threads on group enumeration), and consistent with blizzard.j, which always enums into
// a freshly created or explicitly cleared group.
//
// An enumeration also lists the DEAD whose bodies have not decayed, after the living (Hive
// "Game & Editor — Facts Megathread" fact 31, in the 108-fact numbering of 2026-12-19, measured
// on Reforged 3.0.1) — which is why so much GUI code filters on `IsUnitAliveBJ(GetFilterUnit())`.
// Our sim drops a unit from `SimWorld.units` the moment it dies, so the bodies come from its
// corpses (jassHooks.ts `corpseSnapshots`), each under the handle the unit had alive.

import { orderIdToString, orderStringToId } from "../orders";
import { evalBoolExpr, type BoolExpr, type JassPlayer, type JassUnit, type NativeCtx, type RectObj, type Runtime, type UnitSnapshot } from "../runtime";
import { asInt, asNum, asStr, jBool, jHandle, jInt, JNULL, type JassValue } from "../values";
import { issueScriptOrder } from "./orderTarget";

type NativeFn = (ctx: NativeCtx, args: JassValue[]) => JassValue;
const def = (rt: Runtime, name: string, fn: NativeFn): void => void rt.natives.set(name, fn);

/** A group is a set of unit HANDLE ids (a set — GroupAddUnit twice adds once), kept in
 *  insertion order so ForGroup / FirstOfGroup are deterministic. */
interface GroupObj {
  handleId: number;
  units: Set<number>;
}

const group = (c: NativeCtx, v: JassValue): GroupObj | undefined => c.rt.data<GroupObj>(v);
const unit = (c: NativeCtx, v: JassValue): JassUnit | undefined => c.rt.data<JassUnit>(v);

/**
 * A group's LIVE members, with anything that has left the world — `RemoveUnit`, or a dead
 * unit whose body is gone (`outOfGame` below) — dropped from the set for good.
 *
 * WC3 draws a line our set did not: a unit that DIES stays in every group it was in (which is
 * why so much GUI code filters on `IsUnitAliveBJ`), but a unit that is REMOVED is gone from the
 * world and therefore gone from the groups too — there is no widget left to hold. We kept the
 * handle either way, and a counted group could then never empty.
 *
 * That is exactly how Rise of the Naga refused to end. Its victory is
 *
 *     if ( CountUnitsInGroup(udg_NagaVictoryGroup) <= 0 ) then …
 *
 * over a group filled at init from every Naga in a rect — and its very next init trigger,
 * the difficulty pass, calls `RemoveUnit` on the extra hard-mode Naga standing in that same
 * rect. On Normal the group therefore started with members that could never die, so killing
 * every Naga on the map left the count above zero and the mission simply never finished.
 *
 * Pruning rather than filtering, because the removal is permanent: the handle can never come
 * back, and a group that keeps re-checking it would pay for it on every ForGroup.
 */
function liveMembers(c: NativeCtx, g: GroupObj): number[] {
  const out: number[] = [];
  for (const hid of [...g.units]) {
    if (outOfGame(c, c.rt.handles.get(hid) as JassUnit | undefined)) g.units.delete(hid);
    else out.push(hid);
  }
  return out;
}

/**
 * Gone from the world, and so from every group: taken out by `RemoveUnit`, or DEAD AND GONE —
 * its corpse decayed or was used up, or a body that left none finished falling
 * (SimWorld.unitLeftGame). A unit that has merely died is still a member until then.
 *
 * The second half is what refills Angel Arena Allstars' square camps: `BR4` tops each camp's
 * group up to five on a timer, `if CountUnitsInGroup(FR[i])<5`, and with the dead counted for
 * ever a camp killed once never came back while the forest's camps (another system) did.
 */
function outOfGame(c: NativeCtx, u: JassUnit | undefined): boolean {
  if (!u) return false;
  if (u.removed) return true;
  return u.simId >= 0 && (c.rt.hooks?.unitLeftGame?.(u.simId) ?? false);
}
const playerIndex = (c: NativeCtx, v: JassValue): number => c.rt.data<JassPlayer>(v)?.index ?? asInt(v);

/** Every unit currently in the sim (the enumeration source). Empty with no engine
 *  attached — a headless script's groups then only hold what it GroupAddUnit'd. */
const simUnits = (c: NativeCtx): ReadonlyArray<UnitSnapshot> => c.rt.hooks?.enumUnits?.() ?? [];

/** Run an enumeration's boolexpr `filter` for one unit, exposed to it as GetFilterUnit
 *  (this is the "matching <condition>" half of the Pick-every-unit action). A null
 *  filter — GetUnitsInRectAll passes one — matches everything. */
function filterPasses(c: NativeCtx, filterV: JassValue | undefined, unitV: JassValue): boolean {
  const be = filterV ? c.rt.data<BoolExpr>(filterV) : undefined;
  if (!be) return true;
  c.rt.eventStack.push(new Map([["FilterUnit", unitV]]));
  try {
    return evalBoolExpr(be, (fn) => c.call(fn, []));
  } finally {
    c.rt.eventStack.pop();
  }
}

/** The shared body of every GroupEnum* native: CLEAR the group, then walk the live sim
 *  adding each unit that passes `pred` (the geometric/ownership test) and the boolexpr
 *  filter, up to `limit` (the *Counted variants). */
function enumInto(c: NativeCtx, g: GroupObj | undefined, filterV: JassValue | undefined, limit: number, pred: (u: UnitSnapshot) => boolean): void {
  if (!g) return;
  g.units.clear();
  let n = 0;
  for (const u of simUnits(c)) {
    if (n >= limit) break;
    if (!pred(u)) continue;
    const handle = c.rt.unitForSim(u); // interned: same handle as CreateUnit / the event pump
    if (!filterPasses(c, filterV, handle)) continue;
    if (handle.k === "handle") g.units.add(handle.h);
    n++;
  }
}

/** The two AREA tests. Neither admits a LOCUST unit (`Aloc`, SimUnit.locust) or a HIDDEN one
 *  (`ShowUnit(u, false)`, and so a passenger in a transport): the engine leaves both out of
 *  every enumeration by PLACE — even a rect over the whole map — while `GroupEnumUnitsOfPlayer`
 *  still returns them (Hive "Game & Editor — Facts Megathread" fact 28, measured on Reforged
 *  3.0.x). That is how a map's dummy casters stay out of its own "pick every unit within 600 of
 *  the hero" — the standing Hive Workshop rule for dummies, beside 325292's "unselectable and
 *  untargetable". The by-OWNER and by-TYPE enumerations ask nothing about place and still
 *  return them. */
const inRect = (u: UnitSnapshot, r: RectObj | undefined): boolean =>
  !!r && !u.locust && !u.hidden && u.x >= r.minx && u.x <= r.maxx && u.y >= r.miny && u.y <= r.maxy;
/** WC3 measures GroupEnumUnitsInRange from the unit's ORIGIN (collision size is not
 *  considered) — a plain circle test. */
const inRange = (u: UnitSnapshot, x: number, y: number, radius: number): boolean =>
  !u.locust && !u.hidden && (u.x - x) * (u.x - x) + (u.y - y) * (u.y - y) <= radius * radius;

export function registerGroupNatives(rt: Runtime): void {
  // --- the group container ---
  def(rt, "CreateGroup", (c) => {
    const g: GroupObj = { handleId: 0, units: new Set() };
    g.handleId = c.rt.handles.alloc(g);
    return jHandle(g.handleId, "group");
  });
  def(rt, "DestroyGroup", (c, a) => (a[0].k === "handle" && c.rt.handles.free(a[0].h), JNULL));
  def(rt, "GroupClear", (c, a) => (group(c, a[0])?.units.clear(), JNULL));
  def(rt, "GroupAddUnit", (c, a) => {
    const g = group(c, a[0]);
    if (g && a[1].k === "handle" && unit(c, a[1])) g.units.add(a[1].h);
    return JNULL;
  });
  def(rt, "GroupRemoveUnit", (c, a) => {
    const g = group(c, a[0]);
    if (g && a[1].k === "handle") g.units.delete(a[1].h);
    return JNULL;
  });
  def(rt, "IsUnitInGroup", (c, a) => jBool(
    a[0].k === "handle" && !outOfGame(c, unit(c, a[0])) && (group(c, a[1])?.units.has(a[0].h) ?? false),
  ));

  // --- enumeration: fill a group from the live sim ---
  def(rt, "GroupEnumUnitsInRect", (c, a) => {
    const r = c.rt.data<RectObj>(a[1]);
    enumInto(c, group(c, a[0]), a[2], Infinity, (u) => inRect(u, r));
    return JNULL;
  });
  def(rt, "GroupEnumUnitsInRectCounted", (c, a) => {
    const r = c.rt.data<RectObj>(a[1]);
    enumInto(c, group(c, a[0]), a[2], asInt(a[3]), (u) => inRect(u, r));
    return JNULL;
  });
  def(rt, "GroupEnumUnitsInRange", (c, a) => {
    const x = asNum(a[1]), y = asNum(a[2]), rad = asNum(a[3]);
    enumInto(c, group(c, a[0]), a[4], Infinity, (u) => inRange(u, x, y, rad));
    return JNULL;
  });
  def(rt, "GroupEnumUnitsInRangeCounted", (c, a) => {
    const x = asNum(a[1]), y = asNum(a[2]), rad = asNum(a[3]);
    enumInto(c, group(c, a[0]), a[4], asInt(a[5]), (u) => inRange(u, x, y, rad));
    return JNULL;
  });
  def(rt, "GroupEnumUnitsInRangeOfLoc", (c, a) => {
    const l = c.rt.data<{ x: number; y: number }>(a[1]);
    const rad = asNum(a[2]);
    enumInto(c, group(c, a[0]), a[3], Infinity, (u) => !!l && inRange(u, l.x, l.y, rad));
    return JNULL;
  });
  def(rt, "GroupEnumUnitsInRangeOfLocCounted", (c, a) => {
    const l = c.rt.data<{ x: number; y: number }>(a[1]);
    const rad = asNum(a[2]);
    enumInto(c, group(c, a[0]), a[3], asInt(a[4]), (u) => !!l && inRange(u, l.x, l.y, rad));
    return JNULL;
  });
  def(rt, "GroupEnumUnitsOfPlayer", (c, a) => {
    const p = playerIndex(c, a[1]);
    enumInto(c, group(c, a[0]), a[2], Infinity, (u) => u.owner === p);
    return JNULL;
  });
  // GroupEnumUnitsOfType matches the unit type's INTERNAL name — the string UnitId2String
  // answers ("footman", and `custom_H008` for a map's own type), so the pair round-trips — not
  // its rawcode. The display name ("Footman") is still accepted after it, as it always was here.
  // (Blizzard's own GetUnitsOfTypeIdAll avoids the question, going through
  // GroupEnumUnitsOfPlayer + a GetUnitTypeId filter instead.)
  const nameMatches = (c: NativeCtx, u: UnitSnapshot, want: string): boolean => {
    const w = want.toLowerCase();
    if (!w) return false;
    const internal = c.rt.hooks?.unitTypeName?.(u.typeId);
    if (internal && internal.toLowerCase() === w) return true;
    const name = c.rt.hooks?.objectName?.(u.typeId);
    return !!name && name.toLowerCase() === w;
  };
  def(rt, "GroupEnumUnitsOfType", (c, a) => {
    const want = asStr(a[1]);
    enumInto(c, group(c, a[0]), a[2], Infinity, (u) => nameMatches(c, u, want));
    return JNULL;
  });
  def(rt, "GroupEnumUnitsOfTypeCounted", (c, a) => {
    const want = asStr(a[1]);
    enumInto(c, group(c, a[0]), a[2], asInt(a[3]), (u) => nameMatches(c, u, want));
    return JNULL;
  });
  // The player's current SELECTION. Only the local player has one in our engine (the
  // others aren't playing yet), so a remote slot enumerates empty rather than lying.
  def(rt, "GroupEnumUnitsSelected", (c, a) => {
    const sel = new Set(c.rt.hooks?.selectedUnits?.(playerIndex(c, a[1])) ?? []);
    enumInto(c, group(c, a[0]), a[2], Infinity, (u) => sel.has(u.id));
    return JNULL;
  });
  def(rt, "SyncSelections", () => JNULL); // MP selection sync — nothing to do locally

  // --- iteration: the loop body of "Pick every unit …" ---
  // ForGroup runs `callback` once per member with the unit exposed as GetEnumUnit.
  // Iterate a SNAPSHOT: the callback routinely mutates the group (GroupRemoveUnit, or
  // KillUnit → the unit leaves the sim), and blizzard.j's ForGroupBJ may destroy it.
  def(rt, "ForGroup", (c, a) => {
    const g = group(c, a[0]);
    if (g && a[1].k === "code") {
      for (const hid of liveMembers(c, g)) {
        c.rt.eventStack.push(new Map([["EnumUnit", jHandle(hid, "unit")]]));
        try {
          c.call(a[1].fn, []);
        } catch {
          /* one member's callback throwing must not abort the whole loop */
        } finally {
          c.rt.eventStack.pop();
        }
      }
    }
    return JNULL;
  });
  // FirstOfGroup — the head of the group (null when empty); the other half of the
  // classic "loop / FirstOfGroup / GroupRemoveUnit" drain.
  def(rt, "FirstOfGroup", (c, a) => {
    const g = group(c, a[0]);
    for (const hid of g ? liveMembers(c, g) : []) return jHandle(hid, "unit");
    return JNULL;
  });
  def(rt, "GetEnumUnit", (c) => c.rt.eventResponse("EnumUnit"));

  // --- groups by INDEX (1.31; declared in src/compat/prelude.ts) ---
  // The fast half of the API: before it, a map that wanted member 3 had to drain the group
  // into a second one and put it back. Indexed over the LIVE members for the same reason
  // ForGroup iterates them — a handle whose unit has left the sim is not a member any more.
  def(rt, "BlzGroupGetSize", (c, a) => {
    const g = group(c, a[0]);
    return jInt(g ? liveMembers(c, g).length : 0);
  });
  def(rt, "BlzGroupUnitAt", (c, a) => {
    const g = group(c, a[0]);
    const members = g ? liveMembers(c, g) : [];
    const i = asInt(a[1]);
    return i >= 0 && i < members.length ? jHandle(members[i], "unit") : JNULL;
  });
  // The "Fast" pair work on the SECOND group, whatever `whichGroup, addGroup` reads like: jassdoc,
  // "Iterates units of whichGroup and adds them to addGroup. Returns amount of successfully added
  // units", and the same of removeGroup. Kobold Kingdom proves the order: its `g:sort` copies a
  // group into a spare, clears it and copies it back, before every loop over one. Read the other
  // way round each of its groups was empty by the time it was walked, and no area spell hit anything.
  def(rt, "BlzGroupAddGroupFast", (c, a) => {
    const from = group(c, a[0]);
    const into = group(c, a[1]);
    if (!from || !into) return jInt(0);
    const had = into.units.size;
    for (const hid of liveMembers(c, from)) into.units.add(hid);
    return jInt(into.units.size - had);
  });
  def(rt, "BlzGroupRemoveGroupFast", (c, a) => {
    const which = group(c, a[0]);
    const from = group(c, a[1]);
    if (!which || !from) return jInt(0);
    let gone = 0;
    for (const hid of liveMembers(c, which)) if (from.units.delete(hid)) gone++;
    return jInt(gone);
  });

  // --- group orders: one order, every member (a spawn wave marching out) ---
  // Returns true if the order took for at least one unit, like the engine.
  const orderGroup = (c: NativeCtx, gv: JassValue, order: string, orderId: number, kind: "immediate" | "point" | "target", x: number, y: number, targetV: JassValue): JassValue => {
    const g = group(c, gv);
    if (!g) return jBool(false);
    let any = false;
    for (const hid of liveMembers(c, g)) {
      const u = c.rt.handles.get(hid) as JassUnit | undefined;
      if (!u || u.simId < 0) continue;
      // A target is a WIDGET — a unit, an item or a destructable — and each member's order
      // event is raised as it is ordered (natives/orderTarget.ts).
      if (issueScriptOrder(c, u.simId, orderId, order, kind, x, y, targetV)) any = true;
    }
    return jBool(any);
  };
  // As with the single-unit orders (natives/world.ts): the order STRING rides along so an
  // ability order ("holybolt") can be cast by name; an *ById* call recovers it from the
  // vocabulary.
  const byName = (c: NativeCtx, gv: JassValue, ov: JassValue, kind: "immediate" | "point" | "target", x: number, y: number, tv: JassValue): JassValue => {
    const order = ov?.k === "string" ? ov.s.trim().toLowerCase() : "";
    return orderGroup(c, gv, order, orderStringToId(order), kind, x, y, tv);
  };
  const byId = (c: NativeCtx, gv: JassValue, iv: JassValue, kind: "immediate" | "point" | "target", x: number, y: number, tv: JassValue): JassValue => {
    const id = asInt(iv);
    return orderGroup(c, gv, orderIdToString(id), id, kind, x, y, tv);
  };
  def(rt, "GroupImmediateOrder", (c, a) => byName(c, a[0], a[1], "immediate", 0, 0, JNULL));
  def(rt, "GroupImmediateOrderById", (c, a) => byId(c, a[0], a[1], "immediate", 0, 0, JNULL));
  def(rt, "GroupPointOrder", (c, a) => byName(c, a[0], a[1], "point", asNum(a[2]), asNum(a[3]), JNULL));
  def(rt, "GroupPointOrderById", (c, a) => byId(c, a[0], a[1], "point", asNum(a[2]), asNum(a[3]), JNULL));
  // …and none at a null or removed location (see IssuePointOrderLoc).
  def(rt, "GroupPointOrderLoc", (c, a) => {
    const l = c.rt.data<{ x: number; y: number }>(a[2]);
    return l ? byName(c, a[0], a[1], "point", l.x, l.y, JNULL) : jBool(false);
  });
  def(rt, "GroupPointOrderByIdLoc", (c, a) => {
    const l = c.rt.data<{ x: number; y: number }>(a[2]);
    return l ? byId(c, a[0], a[1], "point", l.x, l.y, JNULL) : jBool(false);
  });
  def(rt, "GroupTargetOrder", (c, a) => byName(c, a[0], a[1], "target", 0, 0, a[2]));
  def(rt, "GroupTargetOrderById", (c, a) => byId(c, a[0], a[1], "target", 0, 0, a[2]));
}
