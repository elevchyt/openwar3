// World bring-up natives (Phase 7 — issue #33; see docs/triggers.md).
//
// The natives main() → CreateAllUnits() calls to place every pre-placed unit
// (CreateUnit is called ~25k times across the bundled corpus), plus the resource/
// state setters and unit queries. Each one that changes the world calls through the
// optional EngineHooks bridge; with no bridge attached (headless tests) they still
// record into the runtime so CreateAllUnits can be counted against war3mapUnits.doo.
// (The text actions — floating text + on-screen messages — moved to natives/text.ts.)

import { neutralSlot, PlayerSlot } from "../../data/enums";
import { intToRawcode, rawcodeToInt } from "../lexer";
import { orderIdOf, orderIdToString, orderStringToId } from "../orders";
import type { BuffFilter, EngineHooks, JassPlayer, JassUnit, NativeCtx, Runtime, UnitTypeDefault } from "../runtime";
import { asInt, asNum, asStr, jBool, jHandle, jInt, JNULL, jReal, jStr, type JassValue } from "../values";
import { issueScriptOrder } from "./orderTarget";

type NativeFn = (ctx: NativeCtx, args: JassValue[]) => JassValue;
const def = (rt: Runtime, name: string, fn: NativeFn): void => void rt.natives.set(name, fn);
const unit = (ctx: NativeCtx, v: JassValue): JassUnit | undefined => ctx.rt.data<JassUnit>(v);

/** Create a unit and hand back a `unit` handle. player is a handle, typeId an int
 *  rawcode; we convert it to the 4-char string the engine bridge expects. */
export function createUnit(ctx: NativeCtx, playerV: JassValue, typeInt: number, x: number, y: number, facing: number): JassValue {
  const rt = ctx.rt;
  const playerIdx = rt.data<JassPlayer>(playerV)?.index ?? asInt(playerV);
  const typeId = intToRawcode(typeInt);
  // Inside CreateAllUnits the row is recorded but NOT spawned: those units are the map's
  // pre-placed ones, already on the map from war3mapUnits.doo (Runtime.recordOnlySpawnFns).
  // But we still BIND the handle to the unit standing there (7.22) — the script keeps
  // configuring it on the next line, and until now every one of those calls fell on a
  // handle with no unit behind it:
  //
  //     set u = CreateUnit( p, 'nwgt', -3840.0, -3840.0, 270.000 )     // a Way Gate…
  //     call WaygateSetDestination( u, GetRectCenterX(gg_rct_NE_Waygate), … )   // …pointed here
  //     call WaygateActivate( u, true )                                          // …and switched on
  //
  // (verbatim from (4)CentaurGrove's own CreateNeutralPassiveBuildings). Same for
  // SetResourceAmount on a pre-placed gold mine and SetUnitColor on a tavern. The units
  // all exist by now — startMelee waits for every model before running the script (7.3) —
  // so the bridge can simply find the one at (x, y).
  if (rt.spawnSuppressed) return mintUnitHandle(rt, playerIdx, typeId, x, y, facing, rt.hooks?.findPlacedUnit?.(typeId, x, y) ?? -1);
  const made = rt.hooks?.createUnit?.(playerIdx, typeId, x, y, facing);
  // A type the ACTIVE tables do not have creates nothing, and the native answers NULL — a
  // script's `if u != null` is how it finds out (Hive "Game & Editor — Facts Megathread" fact
  // 67, measured on Reforged 3.0.x: `fapo` under the custom_v1 set). The bridge says so with -1.
  // With no bridge, or a muzzled one (undefined), the handle is still minted unbound, as before:
  // the headless corpus counts CreateAllUnits' handles.
  if (made === -1) return JNULL;
  const handle = mintUnitHandle(rt, playerIdx, typeId, x, y, facing, made ?? -1);
  // …and it ENTERS the regions it was made in: their filters run before this call returns, their
  // triggers once this thread lets go (Interpreter.enterRegionsNow).
  if (made !== undefined && made >= 0) {
    // Where the SIM stood it, which may not be the exact point asked for (a unit made on a
    // blocked spot is put down beside it) — the same position the pump will measure.
    const ux = rt.hooks?.getUnitX?.(made) ?? x, uy = rt.hooks?.getUnitY?.(made) ?? y;
    ctx.enterRegionsNow?.({ id: made, typeId, owner: playerIdx, x: ux, y: uy, facing });
  }
  return handle;
}

/**
 * Give a freshly created sim unit its JASS `unit` handle.
 *
 * Shared with `RestoreUnit` (natives/gamecache.ts), which is a create like any other once the
 * cache has said WHAT to create — and which needs the handle for the same reason `CreateUnit`
 * does: the next line of the script configures the unit it just made.
 */
export function mintUnitHandle(
  rt: Runtime,
  player: number,
  typeId: string,
  x: number,
  y: number,
  facing: number,
  simId: number,
): JassValue {
  const u: JassUnit = { handleId: 0, player, typeId, x, y, facing, simId };
  u.handleId = rt.handles.alloc(u);
  rt.units.push(u);
  rt.bindSimUnit(u); // one sim unit = one handle: a later group enum/event pump reuses THIS one
  return jHandle(u.handleId, "unit");
}

export function registerWorldNatives(rt: Runtime): void {
  // --- unit creation ---
  def(rt, "CreateUnit", (c, a) => createUnit(c, a[0], asInt(a[1]), asNum(a[2]), asNum(a[3]), asNum(a[4])));
  // 1.31's CreateUnit with a Reforged HD SKIN id on the end (declared in our own compat
  // prelude — src/compat/prelude.ts). We draw SD out of an SD install, so the skin is read
  // and dropped: the unit is created exactly as CreateUnit would, which is what the map
  // wanted the call for. Every later-format map in the corpus uses it in place of CreateUnit.
  def(rt, "BlzCreateUnitWithSkin", (c, a) => createUnit(c, a[0], asInt(a[1]), asNum(a[2]), asNum(a[3]), asNum(a[4])));
  // CreateUnitAtLoc takes a location handle {x,y}; degrade gracefully if unresolved.
  def(rt, "CreateUnitAtLoc", (c, a) => {
    const loc = c.rt.data<{ x: number; y: number }>(a[2]);
    return createUnit(c, a[0], asInt(a[1]), loc?.x ?? 0, loc?.y ?? 0, asNum(a[3]));
  });

  // --- unit setters (route through the bridge when present) ---
  def(rt, "SetResourceAmount", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setResourceAmount?.(u.simId, asInt(a[1]));
    return JNULL;
  });
  def(rt, "SetUnitAcquireRange", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitAcquireRange?.(u.simId, asNum(a[1]));
    return JNULL;
  });
  def(rt, "SetUnitState", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitState?.(u.simId, c.rt.enumIndex(a[1]), asNum(a[2]));
    return JNULL;
  });
  // UnitApplyTimedLife(u, buffId, duration) — the summon clock, handed to any unit (88 call
  // sites, 80 of them DotA's dummy casters). The buff id is the clock's LABEL — 'BTLF' "Timed
  // Life" for most maps, one of UI\TriggerData.txt's `timedlifebuffcode` list — which is what the
  // info panel prints on the bar. See SimWorld.applyTimedLife.
  def(rt, "UnitApplyTimedLife", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.applyTimedLife?.(u.simId, asNum(a[2]), intToRawcode(asInt(a[1])));
    return JNULL;
  });
  def(rt, "UnitPauseTimedLife", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.pauseTimedLife?.(u.simId, a[1]?.k === "bool" && a[1].b);
    return JNULL;
  });
  // UnitAddType / UnitRemoveType — one unit's classification (SimWorld.setUnitClassification
  // says which twelve the engine lets a script change, and whose measurement that is).
  for (const [name, on] of [["UnitAddType", true], ["UnitRemoveType", false]] as const) {
    def(rt, name, (c, a) => {
      const u = unit(c, a[0]);
      return jBool(!!u && u.simId >= 0 && (c.rt.hooks?.setUnitClassification?.(u.simId, c.rt.enumIndex(a[1]), on) ?? false));
    });
  }
  // The buff filters (SimWorld.removeBuffs says how each criterion is read). UnitRemoveBuffs is
  // "like calling UnitRemoveBuffsEx(whichUnit, removePostive, removeNegative, false, false,
  // true, true, false)" — jassbot, and that is literally what it does here.
  const buffFilter = (a: JassValue[], at: number): BuffFilter => {
    const b = (i: number) => a[at + i]?.k === "bool" && (a[at + i] as { b: boolean }).b;
    return { positive: b(0), negative: b(1), magic: b(2), physical: b(3), timedLife: b(4), aura: b(5), autoDispel: b(6) };
  };
  def(rt, "UnitRemoveBuffsEx", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.removeBuffs?.(u.simId, buffFilter(a, 1));
    return JNULL;
  });
  def(rt, "UnitRemoveBuffs", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.removeBuffs?.(u.simId, { ...buffFilter(a, 1), magic: false, physical: false, timedLife: true, aura: true, autoDispel: false });
    return JNULL;
  });
  def(rt, "UnitCountBuffsEx", (c, a) => {
    const u = unit(c, a[0]);
    return jInt(u && u.simId >= 0 ? c.rt.hooks?.countBuffs?.(u.simId, buffFilter(a, 1)) ?? 0 : 0);
  });
  // UnitHasBuffsEx — the same filter, asked as a yes/no: common.j declares it argument for
  // argument beside UnitCountBuffsEx, and it is that count > 0 (issue #236).
  def(rt, "UnitHasBuffsEx", (c, a) => {
    const u = unit(c, a[0]);
    return jBool(!!u && u.simId >= 0 && (c.rt.hooks?.countBuffs?.(u.simId, buffFilter(a, 1)) ?? 0) > 0);
  });
  // CreateCorpse(player, unitid, x, y, facing) → the body's `unit` — a DEAD one, under
  // an id of its own (SimWorld bodyUnitId) so that RemoveUnit, UnitSuspendDecay and a group scan reach it, or null when the type leaves no
  // corpse (SimWorld.createCorpse). Both rebalance maps lay bodies for their raise-dead items.
  def(rt, "CreateCorpse", (c, a) => {
    const player = c.rt.data<JassPlayer>(a[0])?.index ?? asInt(a[0]);
    const typeId = intToRawcode(asInt(a[1]));
    const x = asNum(a[2]);
    const y = asNum(a[3]);
    const facing = asNum(a[4]);
    const id = c.rt.hooks?.createCorpse?.(typeId, x, y, player, facing) ?? 0;
    return id ? mintUnitHandle(c.rt, player, typeId, x, y, facing, id) : JNULL;
  });
  // UnitId / UnitId2String — a unit type by its INTERNAL name (UnitUI `name`: "footman"), for
  // blizzard.j's String2UnitIdBJ / UnitId2StringBJ.
  def(rt, "UnitId", (c, a) => {
    const id = c.rt.hooks?.unitTypeByName?.(asStr(a[0])) ?? "";
    return jInt(id ? rawcodeToInt(id) : 0);
  });
  def(rt, "UnitId2String", (c, a) => {
    const name = c.rt.hooks?.unitTypeName?.(intToRawcode(asInt(a[0])));
    return name ? jStr(name) : JNULL;
  });
  def(rt, "GetUnitState", (c, a) => {
    const u = unit(c, a[0]);
    return jReal(u && u.simId >= 0 ? c.rt.hooks?.getUnitState?.(u.simId, c.rt.enumIndex(a[1])) ?? 0 : 0);
  });
  def(rt, "SetUnitColor", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitColor?.(u.simId, c.rt.enumIndex(a[1]));
    return JNULL;
  });
  def(rt, "ShowUnit", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.hideUnit?.(u.simId, !(a[1].k === "bool" && a[1].b));
    return JNULL;
  });
  def(rt, "RemoveUnit", (c, a) => {
    const u = unit(c, a[0]);
    if (u) {
      // Out of the WORLD, not merely dead — and that difference is one every group has to
      // honour, so it is recorded on the handle (see natives/groups.ts liveMembers).
      u.removed = true;
      u.removedAt ??= c.rt.gameTime;
      if (u.simId >= 0) c.rt.hooks?.removeUnit?.(u.simId);
    }
    return JNULL;
  });
  def(rt, "KillUnit", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.killUnit?.(u.simId);
    return JNULL;
  });

  // --- unit-mutation effects (7.7 cont.): a trigger visibly moves/alters a unit ---
  // Keep the JassUnit handle's own x/y/facing in step with the sim write so a headless
  // run (no bridge) still reflects it, and GetUnit* has a fallback.
  const DEG = Math.PI / 180; // JASS facing/angles are in degrees; the sim uses radians.
  // The unit's live (x,y) — sim value when attached, else the handle's last-known.
  const posOf = (c: NativeCtx, u: JassUnit): [number, number] => [
    u.simId >= 0 ? c.rt.hooks?.getUnitX?.(u.simId) ?? u.x : u.x,
    u.simId >= 0 ? c.rt.hooks?.getUnitY?.(u.simId) ?? u.y : u.y,
  ];
  // `pathed` is the difference between the two families (jassbot): SetUnitX/Y "ignores all
  // pathing" and keeps the unit's orders; SetUnitPosition[Loc] respects the terrain and issues
  // a "stop". Neither snaps to the pathing grid — SimWorld.setUnitPosition says why.
  const move = (c: NativeCtx, u: JassUnit, x: number, y: number, pathed: boolean): void => {
    u.x = x;
    u.y = y;
    if (u.simId >= 0) c.rt.hooks?.setUnitPosition?.(u.simId, x, y, pathed);
  };
  def(rt, "SetUnitX", (c, a) => (unit(c, a[0]) && move(c, unit(c, a[0])!, asNum(a[1]), posOf(c, unit(c, a[0])!)[1], false), JNULL));
  def(rt, "SetUnitY", (c, a) => (unit(c, a[0]) && move(c, unit(c, a[0])!, posOf(c, unit(c, a[0])!)[0], asNum(a[1]), false), JNULL));
  def(rt, "SetUnitPosition", (c, a) => (unit(c, a[0]) && move(c, unit(c, a[0])!, asNum(a[1]), asNum(a[2]), true), JNULL));
  def(rt, "SetUnitPositionLoc", (c, a) => {
    const u = unit(c, a[0]);
    const loc = c.rt.data<{ x: number; y: number }>(a[1]);
    if (u && loc) move(c, u, loc.x, loc.y, true);
    return JNULL;
  });
  const face = (c: NativeCtx, u: JassUnit, deg: number, instant: boolean, duration = 0): void => {
    if (instant || u.simId < 0) u.facing = deg;
    if (u.simId >= 0) c.rt.hooks?.setUnitFacing?.(u.simId, deg * DEG, instant, duration);
  };
  // "Makes the unit slowly turn around on the spot" (jassdoc) — the sim turns it.
  def(rt, "SetUnitFacing", (c, a) => (unit(c, a[0]) && face(c, unit(c, a[0])!, asNum(a[1]), false), JNULL));
  // "Same as SetUnitFacing, but turns the unit around immediately" (jassdoc) — the one that is.
  def(rt, "BlzSetUnitFacingEx", (c, a) => (unit(c, a[0]) && face(c, unit(c, a[0])!, asNum(a[1]), true), JNULL));
  // One unit's name (BlzSetUnitName) and a hero's given name (BlzSetHeroProperName), "Applies
  // immediately" (jassbot) — to its panel and to GetUnitName / GetHeroProperName.
  def(rt, "BlzSetUnitName", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitName?.(u.simId, asStr(a[1] ?? JNULL), false);
    return JNULL;
  });
  def(rt, "BlzSetHeroProperName", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitName?.(u.simId, asStr(a[1] ?? JNULL), true);
    return JNULL;
  });
  def(rt, "SetUnitFacingTimed", (c, a) => (unit(c, a[0]) && face(c, unit(c, a[0])!, asNum(a[1]), false, asNum(a[2])), JNULL));

  def(rt, "SetUnitOwner", (c, a) => {
    const u = unit(c, a[0]);
    if (!u) return JNULL;
    const newOwner = c.rt.data<JassPlayer>(a[1])?.index ?? asInt(a[1]);
    const changeColor = a[2]?.k === "bool" && a[2].b;
    const prev = u.player;
    // The unit is given a STOP inside the call, BEFORE its owner changes — so a channel it was
    // holding ends rather than carrying on for the new owner (Hive "Game & Editor — Facts
    // Megathread" fact 44, measured on Reforged 3.0.x). Through the trigger order path, so the
    // order event is the old owner's. Only on an actual change: a script re-applying the owner
    // it already has (to refresh a colour) is not handing the unit to anybody. That guard is
    // ours; the fact does not say.
    // Its event is delivered here too, while the old owner still has it.
    if (prev !== newOwner && u.simId >= 0) {
      c.rt.hooks?.issueUnitOrder?.(u.simId, orderStringToId("stop"), "stop", "immediate", 0, 0, 0);
      c.flushOrderEvents?.();
    }
    u.player = newOwner;
    if (u.simId >= 0) c.rt.hooks?.setUnitOwner?.(u.simId, newOwner, changeColor);
    // EVENT_PLAYER_UNIT_CHANGE_OWNER = ConvertPlayerUnitEvent(270). Fire it for the
    // losing player's registration (the common "any unit" reg covers every slot), and its
    // unit form EVENT_UNIT_CHANGE_OWNER = ConvertUnitEvent(287), which is what a creep's loot
    // trigger is registered on. A unit an ability takes raises both off SimWorld.takeUnit.
    if (prev !== newOwner) {
      const resp = new Map<string, JassValue>([
        ["ChangingUnit", a[0]],
        ["TriggerUnit", a[0]],
        ["ChangingUnitPrevOwner", c.rt.playerHandle(prev)],
        ["TriggerPlayer", c.rt.playerHandle(prev)],
      ]);
      c.fireEvent?.("playerUnitEvent", resp, (p) => c.rt.enumIndex(p[1] ?? JNULL) === 270 && c.rt.data<JassPlayer>(p[0])?.index === prev);
      c.fireEvent?.("unitEvent", resp, (p) => c.rt.enumIndex(p[1] ?? JNULL) === 287 && c.rt.data<JassUnit>(p[0]) === u);
    }
    return JNULL;
  });

  def(rt, "PauseUnit", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.pauseUnit?.(u.simId, a[1]?.k === "bool" && a[1].b);
    return JNULL;
  });
  def(rt, "IsUnitPaused", (c, a) => {
    const u = unit(c, a[0]);
    return jBool(u && u.simId >= 0 ? c.rt.hooks?.isUnitPaused?.(u.simId) ?? false : false);
  });

  def(rt, "SetUnitScale", (c, a) => {
    // WC3 scales the model uniformly by scaleX (scaleY/scaleZ are ignored on ground models).
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitScale?.(u.simId, asNum(a[1]));
    return JNULL;
  });
  def(rt, "SetUnitVertexColor", (c, a) => {
    // JASS passes 0–255 per channel; the render tint is 0–1.
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitVertexColor?.(u.simId, asInt(a[1]) / 255, asInt(a[2]) / 255, asInt(a[3]) / 255, asInt(a[4]) / 255);
    return JNULL;
  });
  def(rt, "SetUnitTimeScale", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitTimeScale?.(u.simId, asNum(a[1]));
    return JNULL;
  });
  def(rt, "SetUnitFlyHeight", (c, a) => {
    // takes unit, real newHeight, real rate — the rate is world units a second, 0 for "at once".
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitFlyHeight?.(u.simId, asNum(a[1]), asNum(a[2]));
    return JNULL;
  });
  def(rt, "SetUnitMoveSpeed", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitMoveSpeed?.(u.simId, asNum(a[1]));
    return JNULL;
  });
  def(rt, "SetUnitTurnSpeed", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitTurnSpeed?.(u.simId, asNum(a[1]));
    return JNULL;
  });

  // --- orders (7.14): a trigger tells a unit what to do; the sim carries it out ---
  // Route an order (generic id + target kind) through the bridge to the sim's issue*
  // commands. IssueXOrder returns true when the order took. A no-sim / unknown unit → false.
  // The order STRING travels alongside the id: an ability order ("holybolt") has no id
  // we can know, so the sim resolves the cast by matching the string against the unit's
  // abilities (see rts.issueUnitOrder). An *ById* caller gives us only the number — we
  // recover the string from the vocabulary (which minted it), so both spellings work.
  const orderStr = (v: JassValue): string => (v.k === "string" ? v.s.trim().toLowerCase() : "");
  const issue = (c: NativeCtx, unitV: JassValue, order: string, orderId: number, kind: "immediate" | "point" | "target", x: number, y: number, targetV: JassValue): JassValue => {
    const u = unit(c, unitV);
    if (!u || u.simId < 0) return jBool(false);
    // A target is a WIDGET — a unit, an item or a destructable — and the order's event is
    // raised before this returns (natives/orderTarget.ts).
    return jBool(issueScriptOrder(c, u.simId, orderId, order, kind, x, y, targetV));
  };
  const byName = (c: NativeCtx, unitV: JassValue, orderV: JassValue, kind: "immediate" | "point" | "target", x: number, y: number, targetV: JassValue): JassValue => {
    const order = orderStr(orderV);
    // A unit type's NAME is an order too — "footman" trains one, "custom_h00A" told to a builder
    // raises one — and it is what blizzard.j's OrderId2StringBJ hands back for such an order. The
    // name is asked for as written: a map's own rawcode is case-sensitive.
    if (order && !orderIdOf(order) && orderV.k === "string") {
      const typeId = c.rt.hooks?.unitTypeByName?.(orderV.s);
      if (typeId) return issue(c, unitV, "", rawcodeToInt(typeId), kind, x, y, targetV);
    }
    return issue(c, unitV, order, orderStringToId(order), kind, x, y, targetV);
  };
  const byId = (c: NativeCtx, unitV: JassValue, idV: JassValue, kind: "immediate" | "point" | "target", x: number, y: number, targetV: JassValue): JassValue => {
    const id = asInt(idV);
    return issue(c, unitV, orderIdToString(id), id, kind, x, y, targetV);
  };
  def(rt, "IssueImmediateOrder", (c, a) => byName(c, a[0], a[1], "immediate", 0, 0, JNULL));
  def(rt, "IssueImmediateOrderById", (c, a) => byId(c, a[0], a[1], "immediate", 0, 0, JNULL));
  def(rt, "IssuePointOrder", (c, a) => byName(c, a[0], a[1], "point", asNum(a[2]), asNum(a[3]), JNULL));
  def(rt, "IssuePointOrderById", (c, a) => byId(c, a[0], a[1], "point", asNum(a[2]), asNum(a[3]), JNULL));
  // A point order at NO location — null, or one already removed — is no order at all: it answers
  // false and the unit goes on with what it was doing. Founders of the North re-orders all of its
  // wandering townsfolk every 600 s (`rHv`), and sets the destination only for one standing in a
  // town rect; for everybody on the road between towns the variable still holds the location the
  // unit before freed. Read as (0, 0) that marched them to the middle of the map and left them
  // there (the reported "Leonardo stuck at that exact spot"). Inferred from that script, not
  // measured; GetLocationX/Y of a null location still answer 0.
  def(rt, "IssuePointOrderLoc", (c, a) => {
    const loc = c.rt.data<{ x: number; y: number }>(a[2]);
    return loc ? byName(c, a[0], a[1], "point", loc.x, loc.y, JNULL) : jBool(false);
  });
  def(rt, "IssuePointOrderByIdLoc", (c, a) => {
    const loc = c.rt.data<{ x: number; y: number }>(a[2]);
    return loc ? byId(c, a[0], a[1], "point", loc.x, loc.y, JNULL) : jBool(false);
  });
  def(rt, "IssueTargetOrder", (c, a) => byName(c, a[0], a[1], "target", 0, 0, a[2]));
  def(rt, "IssueTargetOrderById", (c, a) => byId(c, a[0], a[1], "target", 0, 0, a[2]));

  // IssueNeutral*Order(forWhichPlayer, neutralStructure, order, …): an order to a building that
  // is not the player's, on the player's behalf — a purchase (Authority.issueNeutralOrder).
  // The by-NAME form takes a unit's or item's name-as-order, which is `UnitId`'s vocabulary
  // rather than `OrderId`'s; nothing in the corpus uses it and it answers false.
  const neutral = (c: NativeCtx, a: JassValue[], kind: "immediate" | "point" | "target"): JassValue => {
    const p = c.rt.data<JassPlayer>(a[0]);
    const shop = unit(c, a[1]);
    if (!p || !shop || shop.simId < 0) return jBool(false);
    return jBool(c.rt.hooks?.issueNeutralOrder?.(p.index, shop.simId, asInt(a[2]), kind) ?? false);
  };
  def(rt, "IssueNeutralImmediateOrderById", (c, a) => neutral(c, a, "immediate"));
  def(rt, "IssueNeutralPointOrderById", (c, a) => neutral(c, a, "point"));
  def(rt, "IssueNeutralTargetOrderById", (c, a) => neutral(c, a, "target"));
  for (const name of ["IssueNeutralImmediateOrder", "IssueNeutralPointOrder", "IssueNeutralTargetOrder"]) def(rt, name, () => jBool(false));

  // Order id ↔ string vocabulary (OrderId/String2OrderId → int, OrderId2String → string).
  def(rt, "OrderId", (_c, a) => jInt(orderIdOf(orderStr(a[0]))));
  def(rt, "String2OrderId", (_c, a) => jInt(orderIdOf(orderStr(a[0]))));
  // NULL for an id that names no order, never "": blizzard.j's OrderId2StringBJ falls back on
  // UnitId2String ("Check to see if it's a (train) unit order") only `if (orderString != null)` fails.
  def(rt, "OrderId2String", (_c, a) => {
    const s = orderIdToString(asInt(a[0]));
    return s ? jStr(s) : JNULL;
  });
  def(rt, "GetUnitCurrentOrder", (c, a) => {
    const u = unit(c, a[0]);
    return jInt(u && u.simId >= 0 ? c.rt.hooks?.getUnitCurrentOrder?.(u.simId) ?? 0 : 0);
  });

  // --- unit queries ---
  // Prefer the sim's live value when a bridge is attached; fall back to the handle's
  // last-known field (the only value available headlessly / before any pump).
  const liveNum = (c: NativeCtx, u: JassUnit | undefined, fromHook: (h: EngineHooks, id: number) => number | undefined, fromHandle: (u: JassUnit) => number): number => {
    if (!u) return 0;
    if (u.simId >= 0 && c.rt.hooks) {
      const v = fromHook(c.rt.hooks, u.simId);
      if (v !== undefined) return v;
    }
    return fromHandle(u);
  };
  const rad2deg = (r: number | undefined): number | undefined => (r === undefined ? undefined : (r * 180) / Math.PI);
  def(rt, "GetUnitAcquireRange", (c, a) => jReal(liveNum(c, unit(c, a[0]), (h, id) => h.getUnitAcquireRange?.(id), () => 0)));
  // GetUnitDefault… — what the unit's TYPE says, whatever a script has since done to the unit
  // (Test of Faith resets a slowed unit with `SetUnitMoveSpeed(u, GetUnitDefaultMoveSpeed(u))`).
  // 284 call sites between them, 268 of them Test of Faith's "can this thing move at all" test.
  // Read off the handle's type, the one GetUnitTypeId answers with, so a unit that has died or
  // been removed still has a default.
  const typeDefault = (field: UnitTypeDefault) => (c: NativeCtx, a: JassValue[]): JassValue => {
    const u = unit(c, a[0]);
    return jReal(u ? c.rt.hooks?.unitTypeDefault?.(u.typeId, field) ?? 0 : 0);
  };
  def(rt, "GetUnitDefaultMoveSpeed", typeDefault("moveSpeed"));
  def(rt, "GetUnitDefaultTurnSpeed", typeDefault("turnRate"));
  def(rt, "GetUnitDefaultFlyHeight", typeDefault("flyHeight"));
  def(rt, "GetUnitDefaultAcquireRange", typeDefault("acquireRange"));
  // The type's "Point Value" (UnitData.slk `points`). No engine system reads it — it exists for
  // scripts, and DotA routes every shop purchase on it: its shops sell dummy UNITS, and the sell
  // trigger hands over the item only for a sold unit worth 200–499. Left at the safe default of
  // 0, every purchase took the gold and gave nothing.
  def(rt, "GetUnitPointValue", (c, a) => {
    const u = unit(c, a[0]);
    return jInt(u ? c.rt.hooks?.unitTypeDefault?.(u.typeId, "pointValue") ?? 0 : 0);
  });
  def(rt, "GetUnitPointValueByType", (c, a) =>
    jInt(c.rt.hooks?.unitTypeDefault?.(intToRawcode(asInt(a[0])), "pointValue") ?? 0));
  // A type's price and build time, by type id. These three are common.AI's (`GetUnitGoldCost`,
  // `GetUnitWoodCost`, `GetUnitBuildTime`; src/ai/scriptAi.ts answers them for an AI script),
  // yet a map script reaches them too: W3Champions' Castle Fight (a Lua map, played on
  // Reforged) calls all three at round start, and with them nil the call raised a Lua error
  // ("attempt to call a nil value") in the middle of the round's set-up. Pure lookups on the
  // type's UnitBalance row.
  const typeCost = (field: "goldCost" | "lumberCost" | "buildTime") => (c: NativeCtx, a: JassValue[]) =>
    jInt(c.rt.hooks?.unitTypeDefault?.(intToRawcode(asInt(a[0])), field) ?? 0);
  def(rt, "GetUnitGoldCost", typeCost("goldCost"));
  def(rt, "GetUnitWoodCost", typeCost("lumberCost"));
  def(rt, "GetUnitBuildTime", typeCost("buildTime"));
  // Food (common.j 1649–1653). The TYPE's UnitBalance `fused`/`fmade`, by type id or off the
  // handle's type — so, like the defaults above, a unit that has died still answers. Per unit,
  // the one thing a unit can change about it is whether it EATS ("Enable/Disable Supply Usage",
  // UI\TriggerStrings.txt — SetUnitUseFood), so a unit turned off (or charmed, possessed,
  // reborn: SimUnit.foodFree) uses 0 and still makes what its type makes.
  const typeFood = (c: NativeCtx, typeId: string, field: "foodUsed" | "foodMade"): number =>
    c.rt.hooks?.unitTypeDefault?.(typeId, field) ?? 0;
  def(rt, "GetUnitFoodUsed", (c, a) => {
    const u = unit(c, a[0]);
    if (!u) return jInt(0);
    if (u.simId >= 0 && c.rt.hooks?.getUnitUsesFood?.(u.simId) === false) return jInt(0);
    return jInt(typeFood(c, u.typeId, "foodUsed"));
  });
  def(rt, "GetUnitFoodMade", (c, a) => {
    const u = unit(c, a[0]);
    return jInt(u ? typeFood(c, u.typeId, "foodMade") : 0);
  });
  def(rt, "GetFoodUsed", (c, a) => jInt(typeFood(c, intToRawcode(asInt(a[0])), "foodUsed")));
  def(rt, "GetFoodMade", (c, a) => jInt(typeFood(c, intToRawcode(asInt(a[0])), "foodMade")));
  def(rt, "SetUnitUseFood", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitUseFood?.(u.simId, a[1]?.k === "bool" && a[1].b);
    return JNULL;
  });
  // Nocturnal sleep (common.j 1697–1702; blizzard.j's UnitSetCanSleepBJ/UnitCanSleepBJ/
  // UnitIsSleepingBJ/UnitWakeUpBJ wrap them one for one). "This affects nocturnal sleep, not
  // magical sleep" (UI\TriggerStrings.txt [UnitWakeUpBJHint]) — a Sleep spell's victim is a buff,
  // and `UnitIsSleeping` is the same `SimUnit.asleep` that IsUnitType(u, UNIT_TYPE_SLEEPING) reads.
  // The …Perm pair (sleep by DAY too, "when unprovoked") is natives/unitExtras.ts.
  def(rt, "UnitAddSleep", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitCanSleep?.(u.simId, a[1]?.k === "bool" && a[1].b);
    return JNULL;
  });
  def(rt, "UnitCanSleep", (c, a) => {
    const u = unit(c, a[0]);
    return jBool(!!u && u.simId >= 0 && c.rt.hooks?.getUnitCanSleep?.(u.simId) === true);
  });
  def(rt, "UnitIsSleeping", (c, a) => {
    const u = unit(c, a[0]);
    return jBool(!!u && u.simId >= 0 && c.rt.hooks?.getUnitSleeping?.(u.simId) === true);
  });
  def(rt, "UnitWakeUp", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.wakeUnit?.(u.simId);
    return JNULL;
  });
  // A REMOVED unit keeps its type id for the rest of the frame it was removed in and answers 0
  // from the next one on — after a 0 s timer — which is how a script asks "is this handle still
  // a unit" (Hive "Game & Editor — Facts Megathread" fact 20, measured on Reforged 3.0.x). The
  // frame is the sim step, i.e. the game clock moving (Interpreter.advanceTime). It answered the
  // type for ever, so `GetUnitTypeId(u) == 0` never passed.
  def(rt, "GetUnitTypeId", (c, a) => {
    const u = unit(c, a[0]);
    if (!u || (u.removed && c.rt.gameTime > (u.removedAt ?? -Infinity))) return jInt(0);
    if (typeof u.typeId !== "string") return jInt(0); // a handle that is no unit's (Survival Chaos Reborn)
    // The LIVE type: Human06's `VillagerSummonedRemoveConversionMan` asks
    // `GetUnitTypeId(GetSummonedUnit()) == 'nzom'` of a villager its handle met as `nC00`.
    const live = u.simId >= 0 ? c.rt.hooks?.getUnitTypeId?.(u.simId) : undefined;
    if (live && live !== u.typeId) u.typeId = live;
    return jInt(rawcodeToInt(u.typeId));
  });
  def(rt, "GetOwningPlayer", (c, a) => c.rt.playerHandle(unit(c, a[0])?.player ?? neutralSlot(PlayerSlot.NeutralPassive)));
  // Position/facing prefer the live sim value (a script-created unit's handle keeps its
  // spawn-time x/y/facing; an adopted unit's is only refreshed on the event pump).
  def(rt, "GetUnitX", (c, a) => jReal(liveNum(c, unit(c, a[0]), (h, id) => h.getUnitX?.(id), (u) => u.x)));
  def(rt, "GetUnitY", (c, a) => jReal(liveNum(c, unit(c, a[0]), (h, id) => h.getUnitY?.(id), (u) => u.y)));
  def(rt, "GetUnitFacing", (c, a) => jReal(liveNum(c, unit(c, a[0]), (h, id) => rad2deg(h.getUnitFacing?.(id)), (u) => u.facing)));
  def(rt, "GetUnitMoveSpeed", (c, a) => jReal(liveNum(c, unit(c, a[0]), (h, id) => h.getUnitMoveSpeed?.(id), () => 0)));
  // The live 0..1 `turnRate` SetUnitTurnSpeed writes. With no live value (the handle has no sim
  // unit, or the sim has dropped it) the type's own rate answers, as GetUnitDefaultTurnSpeed
  // does; with no engine attached at all there is no type table either, and it is 0.
  def(rt, "GetUnitTurnSpeed", (c, a) => jReal(liveNum(c, unit(c, a[0]),
    (h, id) => h.getUnitTurnSpeed?.(id),
    (u) => c.rt.hooks?.unitTypeDefault?.(u.typeId, "turnRate") ?? 0)));
  def(rt, "GetUnitFlyHeight", (c, a) => jReal(liveNum(c, unit(c, a[0]), (h, id) => h.getUnitFlyHeight?.(id), () => 0)));
  // A `location` handle for the unit's LIVE position. Locations are the currency of the
  // BJ layer: "pick every unit within 600 of <unit>" compiles to
  // GetUnitsInRangeOfLocMatching(600, GetUnitLoc(u), filter) — so without GetUnitLoc the
  // whole enum scans a null point and finds nobody (measured on ExtremeCandyWar, whose
  // script called GroupEnumUnitsInRangeOfLoc 168× in a few seconds, every one empty).
  const location = (c: NativeCtx, x: number, y: number): JassValue => {
    const l = { handleId: 0, x, y };
    l.handleId = c.rt.handles.alloc(l);
    return jHandle(l.handleId, "location");
  };
  // The rally point, as a script reads it. A map's own production trigger is the caller: the
  // all-random "ATR" maps REMOVE the dummy an altar trains, make a rolled hero in its place and
  // then walk it where the dummy would have gone —
  //
  //     udg_L2 = GetUnitRallyPoint(GetTriggerUnit())
  //     udg_RallyUnit = GetUnitRallyUnit(GetTriggerUnit())
  //     if udg_RallyUnit ~= nil and udg_RallyUnit ~= GetTriggerUnit() then
  //         IssueTargetOrderById(udg_U2, 851971, udg_RallyUnit)     -- smart
  //     else IssuePointOrderByIdLoc(udg_U2, 851986, udg_L2)         -- move
  //
  // — so with none of the three implemented the location was null, a null location reads as
  // (0, 0), and every hero out of every altar marched to the middle of the map. That script
  // also says what a building with NO flag answers: it guards against the rally unit being the
  // building ITSELF, and it moves to the point unconditionally, which only leaves the hero
  // standing at the altar if the point is the altar. So an unset rally is the building's own
  // position, and a location is always handed back (the script frees it with RemoveLocation).
  const rallyOf = (c: NativeCtx, v: JassValue) => {
    const u = unit(c, v);
    return u && u.simId >= 0 ? c.rt.hooks?.getUnitRally?.(u.simId) : undefined;
  };
  def(rt, "GetUnitRallyPoint", (c, a) => {
    const r = rallyOf(c, a[0]);
    if (r) return location(c, r.x, r.y);
    const u = unit(c, a[0]);
    if (!u) return JNULL;
    const [x, y] = posOf(c, u);
    return location(c, x, y);
  });
  def(rt, "GetUnitRallyUnit", (c, a) => {
    const r = rallyOf(c, a[0]);
    return r?.unit ? c.rt.unitForSim(r.unit) : JNULL;
  });

  def(rt, "GetUnitLoc", (c, a) => {
    const u = unit(c, a[0]);
    const [x, y] = u ? posOf(c, u) : [0, 0];
    return location(c, x, y);
  });

  // Alliance — the other half of a group filter ("matching unit belongs to an enemy of
  // Player 1"). Team-based: the sim's unit team vs the player's, so neutral hostile
  // (team -1) is nobody's ally. Enemy is simply "not allied".
  const allied = (c: NativeCtx, unitV: JassValue, playerV: JassValue): boolean => {
    const u = unit(c, unitV);
    if (!u) return false;
    const p = c.rt.data<JassPlayer>(playerV)?.index ?? asInt(playerV);
    if (u.simId < 0 || !c.rt.hooks?.isUnitAlly) return u.player === p; // headless: same owner
    return c.rt.hooks.isUnitAlly(u.simId, p, u.player);
  };
  def(rt, "IsUnitAlly", (c, a) => jBool(allied(c, a[0], a[1])));
  def(rt, "IsUnitEnemy", (c, a) => jBool(!allied(c, a[0], a[1])));
  // Player-vs-player alliance (same team). A player is his own ally.
  const playerIdx = (c: NativeCtx, v: JassValue): number => c.rt.data<JassPlayer>(v)?.index ?? asInt(v);
  const playersAllied = (c: NativeCtx, a: JassValue[]): boolean => {
    const p = playerIdx(c, a[0]);
    const q = playerIdx(c, a[1]);
    if (p === q) return true;
    return c.rt.hooks?.isPlayerAlly?.(p, q) ?? c.rt.ensurePlayer(p).team === c.rt.ensurePlayer(q).team;
  };
  def(rt, "IsPlayerAlly", (c, a) => jBool(playersAllied(c, a)));
  def(rt, "IsPlayerEnemy", (c, a) => jBool(!playersAllied(c, a)));

  // --- per-unit flags + animation (7.17) ---
  def(rt, "SetUnitInvulnerable", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitInvulnerable?.(u.simId, a[1]?.k === "bool" && a[1].b);
    return JNULL;
  });
  // SetUnitPathing(u, false) makes a unit ignore collision (the classic "ghost" for
  // cinematics and for parking a unit inside a base).
  def(rt, "SetUnitPathing", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitPathing?.(u.simId, a[1]?.k === "bool" && a[1].b);
    return JNULL;
  });
  // SetUnitAnimation plays a named clip ("attack", "stand victory", "birth"); the name
  // is matched against the model's own sequence names. QueueUnitAnimation plays its clip
  // AFTER the one showing (a queue the picture keeps — RtsController.queueUnitAnimation);
  // ResetUnitAnimation returns to the idle stand.
  const anim = (c: NativeCtx, unitV: JassValue, name: string): JassValue => {
    const u = unit(c, unitV);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitAnimation?.(u.simId, name);
    return JNULL;
  };
  def(rt, "SetUnitAnimation", (c, a) => anim(c, a[0], a[1].k === "string" ? a[1].s : ""));
  def(rt, "QueueUnitAnimation", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.queueUnitAnimation?.(u.simId, a[1].k === "string" ? a[1].s : "");
    return JNULL;
  });
  def(rt, "ResetUnitAnimation", (c, a) => anim(c, a[0], ""));
  // SetUnitExploded (common.j 1608) — the unit bursts into its "Art - Special" when it dies and
  // leaves no corpse (SimWorld.kill). A world fact: nothing can raise what was not left.
  def(rt, "SetUnitExploded", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.setUnitExploded?.(u.simId, a[1]?.k === "bool" && a[1].b);
    return JNULL;
  });
  // AddUnitAnimationProperties — "Add/Remove Unit Animation Tag" (UI\TriggerStrings.txt): the
  // same kind of word a type's Animprops holds, laid on ONE unit by its script (see
  // RtsController.addUnitAnimationProperties). Test of Balance tags its Sacred Pillar with it.
  def(rt, "AddUnitAnimationProperties", (c, a) => {
    const u = unit(c, a[0]);
    const tag = a[1]?.k === "string" ? a[1].s : "";
    if (u && u.simId >= 0 && tag) c.rt.hooks?.addUnitAnimationProperties?.(u.simId, tag, a[2]?.k === "bool" && a[2].b);
    return JNULL;
  });

  // SelectUnit(u, flag) / ClearSelection — the script drives the player's SELECTION (7.24).
  // A cinematic clears it on the way in (nothing should stay ringed and command-carded while
  // the camera flies), and a hero-pick map selects the hero it just handed you.
  def(rt, "SelectUnit", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.selectUnit?.(u.simId, a[1]?.k === "bool" && a[1].b);
    return JNULL;
  });
  def(rt, "ClearSelection", (c) => (c.rt.hooks?.clearSelection?.(), JNULL));

  // The unit's "custom value" — pure script state (the engine never reads it), the
  // spine of every JASS unit-indexing library. It lives on the handle.
  def(rt, "SetUnitUserData", (c, a) => {
    const u = unit(c, a[0]);
    if (u) u.userData = asInt(a[1]);
    return JNULL;
  });
  def(rt, "GetUnitUserData", (c, a) => jInt(unit(c, a[0])?.userData ?? 0));

  // UnitAddIndicator(u, red, green, blue, alpha) — the ring that blinks round a unit to say
  // "this one". Its caller in every campaign is blizzard.j's TransmissionFromUnitWithNameBJ,
  // which blinks the SPEAKER white (bj_TRANSMISSION_IND_RED/BLUE/GREEN/ALPHA = 255) — inside
  // its `GetLocalPlayer()` block and only `if (not IsUnitHidden(whichUnit))`, so this is a
  // picture on one screen and never a change to the world. NB common.j's argument order is
  // red, GREEN, blue; blizzard.j passes its constants as red, BLUE, green, which is harmless
  // only because all three are 255. AddIndicator is the same for any widget; a unit is the
  // only widget with a ring, so an item or a destructable blinks nothing.
  const indicator: NativeFn = (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.unitAddIndicator?.(u.simId, asInt(a[1]), asInt(a[2]), asInt(a[3]), asInt(a[4]));
    return JNULL;
  };
  def(rt, "UnitAddIndicator", indicator);
  def(rt, "AddIndicator", indicator);
  def(rt, "IsUnitHidden", (c, a) => {
    const u = unit(c, a[0]);
    return jBool(!!u && u.simId >= 0 && (c.rt.hooks?.isUnitHidden?.(u.simId) ?? false));
  });
  // IsUnitType(u, UNIT_TYPE_*) — the classification half of every "matching unit"
  // filter ("is A structure", "is alive", "is A Hero"). The unittype is a
  // ConvertUnitType index (0 HERO, 1 DEAD, 2 STRUCTURE, …); the bridge answers it from
  // the sim unit's own flags, and any classification we hold no data for reads false.
  // The unit's TYPE is passed alongside its sim id: a unit that has just died is already
  // out of the sim (it's a corpse now), but it is still a Hero, still a Structure — and
  // blizzard.j asks exactly that ("MeleeTriggerActionUnitDeath: IsUnitType(GetDyingUnit(),
  // UNIT_TYPE_STRUCTURE)" is what starts a melee defeat), so the bridge falls back to the
  // unit data when the sim unit is gone.
  def(rt, "IsUnitType", (c, a) => {
    const u = unit(c, a[0]);
    return jBool(u ? c.rt.hooks?.isUnitType?.(u.simId, c.rt.enumIndex(a[1]), u.typeId) ?? false : false);
  });
  // `native IsUnitIdType takes integer unitId, unittype whichUnitType returns boolean` — the type
  // question with no unit in hand, which is how the World Editor compiles "Unit-type Classification
  // Check" on a `GetUnitTypeId(…)`.
  def(rt, "IsUnitIdType", (c, a) => jBool(c.rt.hooks?.isUnitIdType?.(intToRawcode(asInt(a[0])), c.rt.enumIndex(a[1])) ?? false));

  // --- way gates (7.22) ---
  // A Way Gate ('nwgt') teleports anything entering its box to a destination point. The
  // box is 400×400 world units — the `Awrp` ("Warp") ability's DataA1/DataB1, which
  // AbilityMetaData names "Teleport Area Width"/"Height" (see SimWorld.tickWaygates); the
  // sim owns that behaviour, these four natives just configure it. Seven of the eleven
  // maps that use a gate are plain MELEE maps, and every one of them sets its gates up
  // inside CreateAllUnits — which is why the record-only handle binding above is what
  // makes this work at all.
  def(rt, "WaygateSetDestination", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.waygateSetDestination?.(u.simId, asNum(a[1]), asNum(a[2]));
    return JNULL;
  });
  def(rt, "WaygateActivate", (c, a) => {
    const u = unit(c, a[0]);
    if (u && u.simId >= 0) c.rt.hooks?.waygateActivate?.(u.simId, a[1].k === "bool" && a[1].b);
    return JNULL;
  });
  def(rt, "WaygateGetDestinationX", (c, a) => {
    const u = unit(c, a[0]);
    return jReal(u && u.simId >= 0 ? c.rt.hooks?.waygateDestination?.(u.simId)?.x ?? 0 : 0);
  });
  def(rt, "WaygateGetDestinationY", (c, a) => {
    const u = unit(c, a[0]);
    return jReal(u && u.simId >= 0 ? c.rt.hooks?.waygateDestination?.(u.simId)?.y ?? 0 : 0);
  });
  def(rt, "WaygateIsActive", (c, a) => {
    const u = unit(c, a[0]);
    return jBool(u && u.simId >= 0 ? c.rt.hooks?.waygateIsActive?.(u.simId) ?? false : false);
  });

  // Floating text tags + on-screen messages (the "text actions") live in
  // natives/text.ts alongside the string/name text-logic natives.
}
