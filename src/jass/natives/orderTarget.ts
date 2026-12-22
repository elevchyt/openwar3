/**
 * The TARGET of `IssueTargetOrder` — a `widget`, not a `unit` (issue #294).
 *
 * common.j declares it so (`native IssueTargetOrder takes unit whichUnit, string order, widget
 * targetWidget`), and Blizzard.j's `IssueTargetItemOrder` and `IssueTargetDestructableOrder` are
 * that one native and nothing else (`return IssueTargetOrder(whichUnit, order, targetWidget)`) —
 * which is what the GUI's "Unit - Issue Order Targeting An Item" compiles to, defaulted by
 * `UI\TriggerData.txt` to `UnitOrderSmartItem`.
 *
 * So the handle's KIND has to be asked before its id means anything: a `JassItem`'s `simId` is
 * an ITEM id, and handed on as a unit id it either named nobody (the hero never picked the item
 * up) or named whichever unrelated unit happened to hold that number (the hero followed or
 * attacked it). The three kinds leave by three doors:
 *
 *   • a UNIT    → `issueUnitOrder`, as before;
 *   • an ITEM   → `issueItemOrder` (smart picks it up, attack strikes it);
 *   • a DESTRUCTABLE → the sim unit standing in for it when it has one (a gate, a crate —
 *     `destructableUnit`; the authority's own "smart on a destructible is an attack" rule then
 *     applies), else `issueTreeOrder` at the record's own spot, since a tree is not a unit in
 *     the sim and is known there only by where it stands.
 *
 * Shared by the single-unit natives (world.ts) and the group ones (groups.ts).
 */
import { orderStringToId } from "../orders";
import type { JassItem, JassUnit, NativeCtx } from "../runtime";
import type { JassValue } from "../values";
import type { JassDestructable } from "./destructables";

const STOP = orderStringToId("stop");
const SMART = orderStringToId("smart");

/**
 * Every order a SCRIPT gives one unit (`Issue*Order`, a group order's each member): issue it,
 * then raise its ISSUED-order event before returning — Hive "Game & Editor — Facts Megathread"
 * fact 43, measured on Reforged 3.0.x, issue #417. The event used to wait for the end of the
 * frame, so the common guard
 *
 *     set ordering = true
 *     call IssuePointOrder(u, "move", x, y)
 *     set ordering = false
 *
 * read `ordering` already false in its own handler. A player's order is still raised by the
 * frame's pump (render/mapViewer.ts), which a replay reproduces as it is.
 *
 * The same fact's second half: a plain `stop` given to a unit from inside ITS OWN order event
 * does not cancel the order (the order the event announces is the one that stands), so it is
 * answered true and does nothing here. Pausing first does cancel it — `PauseUnit` + `stop` +
 * unpause, the known idiom — and so does a stop from a 0 s timer, which runs after the event.
 */
export function issueScriptOrder(c: NativeCtx, unitSimId: number, orderId: number, order: string, kind: "immediate" | "point" | "target", x: number, y: number, targetV: JassValue): boolean {
  const hooks = c.rt.hooks;
  if (kind === "immediate" && orderId === STOP && c.rt.orderEventUnits.includes(unitSimId) && !hooks?.isUnitPaused?.(unitSimId)) return true;
  const ok = kind === "target"
    ? issueTargetOrder(c, unitSimId, orderId, order, targetV)
    : hooks?.issueUnitOrder?.(unitSimId, orderId, order, kind, x, y, 0) ?? false;
  c.flushOrderEvents?.();
  c.flushSpellEvents?.(); // …and a cast that was over at once (SimWorld.castAtOnce) says so now
  // `IssuePointOrder(u, "smart", x, y)` "returns false, but the unit takes the order and walks"
  // (Hive "Game & Editor — Facts Megathread" fact 70, in the 108-fact numbering of 2026-12-19,
  // measured on Reforged 3.0.1).
  if (kind === "point" && orderId === SMART) return false;
  return ok;
}

/** Issue a TARGET order from `unitSimId` at whatever widget `targetV` is. False when the
 *  target is gone, has no engine behind it, or the order did not take. */
export function issueTargetOrder(c: NativeCtx, unitSimId: number, orderId: number, order: string, targetV: JassValue): boolean {
  const hooks = c.rt.hooks;
  if (targetV.k === "handle" && targetV.ty === "item") {
    const it = c.rt.data<JassItem>(targetV);
    if (!it || it.simId < 0) return false;
    return hooks?.issueItemOrder?.(unitSimId, orderId, order, it.simId) ?? false;
  }
  if (targetV.k === "handle" && targetV.ty === "destructable") {
    const d = c.rt.data<JassDestructable>(targetV);
    if (!d) return false;
    const standIn = d.mapId > 0 ? hooks?.destructableUnit?.(d.mapId) ?? 0 : 0;
    if (standIn > 0) return hooks?.issueUnitOrder?.(unitSimId, orderId, order, "target", 0, 0, standIn) ?? false;
    return hooks?.issueTreeOrder?.(unitSimId, orderId, order, d.x, d.y) ?? false;
  }
  const t = c.rt.data<JassUnit>(targetV);
  return hooks?.issueUnitOrder?.(unitSimId, orderId, order, "target", 0, 0, t?.simId ?? 0) ?? false;
}
