// Destructable natives (Phase 7 — issue #85; see docs/triggers.md).
//
// The trigger surface for the map's destructibles: gates, doors, cage bars, the walls a
// lever drops. Signatures are taken from the real `Scripts\common.j`.
//
// **The whole point is that a gate OPENS by DYING.** `blizzard.j`'s `ModifyGateBJ` — which
// is what the GUI's "Destructible - Open/Close gate" action compiles to, and what every one
// of WarChasers' twenty gates is driven by — spells it out:
//
//     OPEN    → KillDestructable(d)              + SetDestructableAnimation(d, "death alternate")
//     CLOSE   → DestructableRestoreLife(d, max, true) + …"stand"
//     DESTROY → KillDestructable(d)              + …"death"
//
// So there is no "gate" native to write: implement life and the animation and the whole GUI
// gate vocabulary lights up, because ModifyGateBJ is blizzard.j code we already interpret.
// The engine side moves the collider with the life — a dead gate wears its `pathTexDeath`,
// which blocks the two posts and leaves the middle walkable.
//
// `CreateDestructable` does NOT create a second gate. The World Editor moves any doodad a
// trigger names out of war3map.doo and into war3map.j (that is what a `gg_dest_*` variable
// is), leaving the .doo record behind as a placeholder — which we already drew and stamped.
// So the native ADOPTS the record standing at those coordinates. Verified on WarChasers: all
// 31 of its script-created records match a .doo record position for position.

import { intToRawcode, rawcodeToInt } from "../lexer";
import { destructableLifeDead } from "../../data/life";
import { evalBoolExpr, type BoolExpr, type DestructableSnapshot, type NativeCtx, type RectObj, type Runtime } from "../runtime";
import { asInt, asNum, asStr, jBool, jHandle, jInt, JNULL, jReal, jStr, truthy, type JassValue } from "../values";

type NativeFn = (ctx: NativeCtx, args: JassValue[]) => JassValue;
const def = (rt: Runtime, name: string, fn: NativeFn): void => void rt.natives.set(name, fn);

/** A `destructable` handle: the map's own id for the record (its war3map.doo index), plus the
 *  last-known facts a headless run with no engine attached still has to answer from. */
export interface JassDestructable {
  handleId: number;
  mapId: number; // 0 = no record was found (a script placing a brand-new destructible)
  typeId: string;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  invulnerable?: boolean;
  /** Set by SetDestructableOccluderHeight; until then the type's own `occH` answers. */
  occluderHeight?: number;
}

const dest = (c: NativeCtx, v: JassValue): JassDestructable | undefined => c.rt.data<JassDestructable>(v);

/** The record's LIVE state, or null when there is no engine (headless) or it is gone. */
const info = (c: NativeCtx, d: JassDestructable | undefined): DestructableSnapshot | null =>
  d && d.mapId > 0 ? c.rt.hooks?.destructableInfo?.(d.mapId) ?? null : null;

/** One handle per map record, interned per runtime — so the `gg_dest_*` a map sets in main(),
 *  the handle `EnumDestructablesInRect` hands a filter, and the one a later `ModifyGateBJ`
 *  operates on are all the same object, and JASS `==` between them is true. */
function handleFor(c: NativeCtx, mapId: number, fallback: Omit<JassDestructable, "handleId">): JassValue {
  const byMapId = c.rt.nativeTable<number, JassDestructable>("destructable");
  const existing = mapId > 0 ? byMapId.get(mapId) : undefined;
  if (existing) return jHandle(existing.handleId, "destructable");
  const d: JassDestructable = { handleId: 0, ...fallback, mapId };
  d.handleId = c.rt.handles.alloc(d);
  if (mapId > 0) byMapId.set(mapId, d);
  return jHandle(d.handleId, "destructable");
}

/** The `destructable` a unit handle stands in for (a gate, a crate — the sim fights those as
 *  units), or null when the value is not a unit or is an ordinary one. */
export function destructableForUnit(c: NativeCtx, unitV: JassValue): JassValue {
  const u = unitV.k === "handle" ? c.rt.data<{ simId?: number }>(unitV) : undefined;
  if (!u || u.simId === undefined || u.simId < 0) return JNULL;
  const mapId = c.rt.hooks?.destructableOfUnit?.(u.simId) ?? 0;
  const snap = mapId > 0 ? c.rt.hooks?.destructableInfo?.(mapId) ?? null : null;
  if (!snap) return JNULL;
  return handleFor(c, mapId, { mapId, typeId: snap.typeId, x: snap.x, y: snap.y, life: snap.life, maxLife: snap.maxLife });
}

/** The `destructable` a sim TREE was planted from (an order or a cast aimed at it), or null when
 *  there is no engine or the tree came from no record. */
export function destructableForTree(c: NativeCtx, treeId: number): JassValue {
  const mapId = c.rt.hooks?.destructableOfTree?.(treeId) ?? 0;
  const snap = mapId > 0 ? c.rt.hooks?.destructableInfo?.(mapId) ?? null : null;
  if (!snap) return JNULL;
  return handleFor(c, mapId, { mapId, typeId: snap.typeId, x: snap.x, y: snap.y, life: snap.life, maxLife: snap.maxLife });
}

export function registerDestructableNatives(rt: Runtime): void {
  // --- create / remove ------------------------------------------------------
  // CreateDestructable(objectid, x, y, face, scale, variation) and the …Z twin, which puts the
  // height before the facing. A record the World Editor left at exactly this spot is ADOPTED
  // (findDestructable); anything else is a new destructible, made through the engine.
  const create = (c: NativeCtx, a: JassValue[], withZ: boolean, dead: boolean): JassValue => {
    const typeId = intToRawcode(asInt(a[0]));
    const x = asNum(a[1]);
    const y = asNum(a[2]);
    const z = withZ ? asNum(a[3]) : null;
    const o = withZ ? 4 : 3; // face, scale, variation
    let found = c.rt.hooks?.findDestructable?.(typeId, x, y) ?? 0;
    if (found > 0) {
      // CreateDeadDestructable places one already destroyed — an arch that starts collapsed.
      if (dead) c.rt.hooks?.killDestructable?.(found, "death");
    } else {
      found = c.rt.hooks?.createDestructable?.(typeId, x, y, z, asNum(a[o]), asNum(a[o + 1]), asInt(a[o + 2]), dead) ?? 0;
    }
    const snap = found > 0 ? c.rt.hooks?.destructableInfo?.(found) ?? null : null;
    return handleFor(c, found, {
      mapId: found,
      typeId,
      x: snap?.x ?? x,
      y: snap?.y ?? y,
      life: snap?.life ?? (dead ? 0 : 1),
      maxLife: snap?.maxLife ?? 0,
    });
  };
  def(rt, "CreateDestructable", (c, a) => create(c, a, false, false));
  def(rt, "CreateDestructableZ", (c, a) => create(c, a, true, false));
  def(rt, "CreateDeadDestructable", (c, a) => create(c, a, false, true));
  def(rt, "CreateDeadDestructableZ", (c, a) => create(c, a, true, true));
  // …and their 1.31 twins, which take a Reforged HD skin id on the end (declared in our own
  // compat prelude — src/compat/prelude.ts). We draw SD out of an SD install, so the skin is
  // read and dropped and the destructible is made exactly as its skinless twin would be.
  // A Lua map uses these in place of the originals, which is where they turn up.
  def(rt, "BlzCreateDestructableWithSkin", (c, a) => create(c, a, false, false));
  def(rt, "BlzCreateDestructableZWithSkin", (c, a) => create(c, a, true, false));
  def(rt, "BlzCreateDeadDestructableWithSkin", (c, a) => create(c, a, false, true));
  def(rt, "BlzCreateDeadDestructableZWithSkin", (c, a) => create(c, a, true, true));
  def(rt, "RemoveDestructable", (c, a) => {
    const d = dest(c, a[0]);
    if (d) {
      d.life = 0;
      if (d.mapId > 0) c.rt.hooks?.removeDestructable?.(d.mapId);
    }
    return JNULL;
  });

  // --- life: the gate's open/closed state -----------------------------------
  // Invulnerability does NOT stop this. It blocks DAMAGE — which is exactly why a mapmaker
  // sets it on a gate: the players must not be able to smash their way through, only the
  // lever may open it. WarChasers does this to all eighteen of its gates and then opens every
  // one with ModifyGateBJ, so a KillDestructable that respected the flag would weld the map
  // shut at the first door.
  def(rt, "KillDestructable", (c, a) => {
    const d = dest(c, a[0]);
    if (d) {
      d.life = 0;
      if (d.mapId > 0) c.rt.hooks?.killDestructable?.(d.mapId, "death");
    }
    return JNULL;
  });
  // A RESURRECT always resurrects. The World Editor's GUI action writes its life as "Max life of
  // (Last created destructible)", and a destructible the map PLACED was never "created" through a
  // BJ call — bj_lastCreatedDestructable is null, GetDestructableMaxLife(null) is 0, and the life
  // the native is handed is 0. Blizzard's own chapters lean on that being a revive: Orc07's
  // Spectral Bridge (gg_dest_DTsb_0099, the only way to the Oracle), Orc05's trees, NightElfX01's
  // and UndeadX07a/b/c's platforms and gates — all `GetDestructableMaxLife(GetLastCreatedDestructable())`
  // on a map that made none. Taken at its word, the bridge stayed dead and The Oracle could not
  // be won. What life a dead-on-arrival value comes back with is not documented anywhere we have;
  // the type's full life is OUR reading (the GUI author's evident intent), not a measured one.
  def(rt, "DestructableRestoreLife", (c, a) => {
    const d = dest(c, a[0]);
    if (d) {
      const asked = asNum(a[1]);
      const life = destructableLifeDead(asked) ? info(c, d)?.maxLife ?? d.maxLife ?? asked : asked;
      d.life = life;
      if (d.mapId > 0) c.rt.hooks?.restoreDestructable?.(d.mapId, life, truthy(a[2]));
    }
    return JNULL;
  });
  def(rt, "SetDestructableLife", (c, a) => {
    const d = dest(c, a[0]);
    if (d) {
      d.life = asNum(a[1]);
      if (d.mapId > 0) c.rt.hooks?.setDestructableLife?.(d.mapId, asNum(a[1]));
    }
    return JNULL;
  });
  def(rt, "GetDestructableLife", (c, a) => {
    const d = dest(c, a[0]);
    return jReal(info(c, d)?.life ?? d?.life ?? 0);
  });
  def(rt, "SetDestructableMaxLife", (c, a) => {
    const d = dest(c, a[0]);
    if (d) d.maxLife = asNum(a[1]);
    return JNULL;
  });
  def(rt, "GetDestructableMaxLife", (c, a) => {
    const d = dest(c, a[0]);
    return jReal(info(c, d)?.maxLife ?? d?.maxLife ?? 0);
  });
  def(rt, "SetDestructableInvulnerable", (c, a) => {
    const d = dest(c, a[0]);
    if (d) {
      d.invulnerable = truthy(a[1]);
      if (d.mapId > 0) c.rt.hooks?.setDestructableInvulnerable?.(d.mapId, d.invulnerable);
    }
    return JNULL;
  });
  def(rt, "IsDestructableInvulnerable", (c, a) => jBool(!!dest(c, a[0])?.invulnerable));

  // --- animation: cosmetic. The collider follows LIFE, never the clip name ---
  const animate = (c: NativeCtx, v: JassValue, name: string): JassValue => {
    const d = dest(c, v);
    if (d && d.mapId > 0) c.rt.hooks?.setDestructableAnimation?.(d.mapId, name);
    return JNULL;
  };
  def(rt, "SetDestructableAnimation", (c, a) => animate(c, a[0], asStr(a[1])));
  def(rt, "QueueDestructableAnimation", (c, a) => animate(c, a[0], asStr(a[1])));
  def(rt, "SetDestructableAnimationSpeed", () => JNULL);
  def(rt, "ShowDestructable", (c, a) => {
    const d = dest(c, a[0]);
    if (d && d.mapId > 0) c.rt.hooks?.showDestructable?.(d.mapId, truthy(a[1]));
    return JNULL;
  });
  // Occluder height is the "how tall is this for line-of-sight" knob a gate toggles with its
  // state. We have no per-destructible LOS blocker, but the number is STATE a script reads
  // back: blizzard.j keeps an ELEVATOR's level in it (ChangeElevatorHeight sets
  // `bj_CLIFFHEIGHT*(level-1)`, GetElevatorHeight reads `1 + occH / bj_CLIFFHEIGHT`). Answering
  // 0 put every lift at level 1 for good — UndeadX07c's elevator grid re-rolls its heights every
  // 5 s and opens the walls between lifts on equal levels, and with every lift "at 1" the grid
  // never opened a way across. Before a script sets one, the type's `occH` answers.
  def(rt, "SetDestructableOccluderHeight", (c, a) => {
    const d = dest(c, a[0]);
    if (d) d.occluderHeight = asNum(a[1]);
    return JNULL;
  });
  def(rt, "GetDestructableOccluderHeight", (c, a) => {
    const d = dest(c, a[0]);
    return jReal(d?.occluderHeight ?? info(c, d)?.occH ?? 0);
  });

  // --- identity -------------------------------------------------------------
  def(rt, "GetDestructableTypeId", (c, a) => jInt(rawcodeToInt(dest(c, a[0])?.typeId ?? "\0\0\0\0")));
  def(rt, "GetDestructableX", (c, a) => {
    const d = dest(c, a[0]);
    return jReal(info(c, d)?.x ?? d?.x ?? 0);
  });
  def(rt, "GetDestructableY", (c, a) => {
    const d = dest(c, a[0]);
    return jReal(info(c, d)?.y ?? d?.y ?? 0);
  });
  def(rt, "GetDestructableName", (c, a) => jStr(info(c, dest(c, a[0]))?.name ?? ""));

  // --- enumeration ----------------------------------------------------------
  // EnumDestructablesInRect(r, filter, action): the action runs once per match, with the
  // record exposed as GetEnumDestructable — the same shape ForGroup/GroupEnum* use, so the
  // event stack carries it rather than a field. Blizzard's own "Pick every destructible in
  // region" (EnumDestructablesInRectAllBJ) is that native with a null filter.
  def(rt, "EnumDestructablesInRect", (c, a) => {
    const r = c.rt.data<RectObj>(a[0]);
    const list = r ? c.rt.hooks?.enumDestructables?.(r.minx, r.miny, r.maxx, r.maxy) ?? [] : [];
    for (const snap of list) {
      const h = handleFor(c, snap.id, { mapId: snap.id, typeId: snap.typeId, x: snap.x, y: snap.y, life: snap.life, maxLife: snap.maxLife });
      const be = a[1] ? c.rt.data<BoolExpr>(a[1]) : undefined;
      c.rt.eventStack.push(new Map([["FilterDestructable", h], ["EnumDestructable", h]]));
      try {
        if (be && !evalBoolExpr(be, (fn) => c.call(fn, []))) continue;
        if (a[2]?.k === "code") c.call(a[2].fn, []);
      } catch {
        /* one match's callback throwing must not abort the whole scan */
      } finally {
        c.rt.eventStack.pop();
      }
    }
    return JNULL;
  });
  def(rt, "GetEnumDestructable", (c) => c.rt.eventResponse("EnumDestructable"));
  def(rt, "GetFilterDestructable", (c) => c.rt.eventResponse("FilterDestructable"));
}
