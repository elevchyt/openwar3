// The natives a map built for 1.31, Reforged (1.32–2.0) or the 3.0 "Forsaken Kingdom" update
// calls, and 1.30.4's `common.j` has never heard of (issue #313, second half).
//
// They are DECLARED by our own prelude (src/compat/preludeLater.ts) and answered here; the frame
// API's share is in src/compat/frames.ts beside the model it reads. OpenWar3 still plays 1.30.4
// (src/compat/README.md): nothing in this file makes the game a later one. What it does is let
// a later MAP run — and say plainly, native by native, which of three things it got:
//
//   BEHAVIOUR  the engine has the thing the native is about (orders, cooldowns, healing, keys,
//              doodads, destructables, bit arithmetic), so the native does it.
//   STORED     a setting with nothing here to consume it — the HUD scale, a camera's "type", an
//              HD water parameter. Written and read back, so a script's own getter agrees with
//              its setter.
//   ABSENT     a SYSTEM this engine does not have: Reforged HD skins, facial animation, and the
//              3.0 equipment / bag / loadout inventory. Those answer what an engine without the
//              system answers — nothing equipped, no bag, the unit's own type for its "skin".
//
// Sources: jassdoc (github.com/lep/jassdoc — the annotated common.j through 3.0, which is also
// what wc3jass.com serves) for every signature and for behaviour; quoted where it decides
// something. Nothing here is Blizzard's code: a native has no body to copy.

import { itemFieldById } from "../../compat/blzFields";
import { unitLifeDead } from "../../data/life";
import { intToRawcode, rawcodeToInt } from "../lexer";
import { orderIdToString } from "../orders";
import type { JassItem, JassPlayer, JassUnit, NativeCtx, Runtime, SoundObj, TriggerObj } from "../runtime";
import { asInt, asNum, asStr, jBool, jHandle, jInt, JNULL, jReal, jStr, truthy, type JassValue } from "../values";
import { issueScriptOrder } from "./orderTarget";

type NativeFn = (ctx: NativeCtx, args: JassValue[]) => JassValue;
const def = (rt: Runtime, name: string, fn: NativeFn): void => void rt.natives.set(name, fn);

const unit = (c: NativeCtx, v: JassValue | undefined): JassUnit | undefined => c.rt.data<JassUnit>(v ?? JNULL);
const simOf = (c: NativeCtx, v: JassValue | undefined): number => {
  const u = unit(c, v);
  return u && u.simId >= 0 ? u.simId : -1;
};
const playerOf = (c: NativeCtx, v: JassValue | undefined): number => c.rt.data<JassPlayer>(v ?? JNULL)?.index ?? -1;
/** Is this unit alive — over the engine's death threshold, the one the sim kills at? */
const unitAlive = (c: NativeCtx, v: JassValue | undefined): boolean => {
  const id = simOf(c, v);
  if (id < 0) return false;
  const h = c.rt.hooks;
  return !unitLifeDead(h?.getUnitState?.(id, 0) ?? 0, h?.getUnitState?.(id, 1) ?? 0);
};
/** This module's own settings, on the runtime so a saved game carries them. */
const store = (c: NativeCtx): Map<string, number | string> => c.rt.nativeTable<string, number | string>("later");
/** One `CreateMinimapIcon*`. */
interface MinimapIconObj {
  handleId: number;
  x: number; y: number;
  /** The unit it rides, −1 for one standing on a point. */
  simId: number;
  r: number; g: number; b: number;
  /** The model, as the script named it. */
  model: string;
  /** `fogstate`: FOG_OF_WAR_MASKED 1, FOGGED 2, VISIBLE 4 — the darkest it still shows under. */
  fog: number;
  visible: boolean;
  orphanDestroy: boolean;
}
const minimapIconTable = (rt: Runtime): Map<number, MinimapIconObj> => rt.nativeTable<number, MinimapIconObj>("minimapIcons");

/** A script's minimap icon as the HUD draws it. */
export interface ScriptMinimapIcon { x: number; y: number; model: string; colour: string }

/** The script's minimap icons to draw now, in the order they were made. `unitAt` finds a unit that
 *  an icon rides (null once it is gone, which takes an `OrphanDestroy` icon with it) and `fogAt`
 *  the viewer's fog at a point: 0 unexplored, 1 explored, 2 visible. */
export function scriptMinimapIcons(rt: Runtime, unitAt: (simId: number) => { x: number; y: number } | null, fogAt: (x: number, y: number) => number): ScriptMinimapIcon[] {
  const out: ScriptMinimapIcon[] = [];
  const table = minimapIconTable(rt);
  for (const i of table.values()) {
    const at = i.simId < 0 ? i : unitAt(i.simId);
    if (!at) {
      if (i.orphanDestroy) {
        table.delete(i.handleId);
        rt.handles.free(i.handleId);
      }
      continue;
    }
    if (!i.visible || !i.model) continue;
    if (fogAt(at.x, at.y) < (i.fog >= 4 ? 2 : i.fog >= 2 ? 1 : 0)) continue;
    out.push({ x: at.x, y: at.y, model: i.model, colour: `rgb(${i.r & 255}, ${i.g & 255}, ${i.b & 255})` });
  }
  return out;
}

/** Call another native by name — the classic native a later one is a variation of. */
const via = (c: NativeCtx, native: string, args: JassValue[]): JassValue => c.rt.natives.get(native)?.(c, args) ?? JNULL;

/** BlzSendSyncData: the most a message carries, in UTF-8 bytes, and how long it takes to arrive
 *  (Hive "Facts Megathread" fact 61 — see the native). */
const SYNC_MAX_BYTES = 255;
const SYNC_DELAY = 0.105;
const syncBytes = new TextEncoder();
/** What survives the wire: everything before a zero byte, then the first SYNC_MAX_BYTES bytes —
 *  backed off to a whole character, since a JASS string cannot hold half of one. */
function syncPayload(data: string): string {
  const nul = data.indexOf(String.fromCharCode(0));
  if (nul >= 0) data = data.slice(0, nul);
  if (data.length * 3 <= SYNC_MAX_BYTES) return data; // a UTF-16 unit is at most 3 UTF-8 bytes
  const bytes = syncBytes.encode(data);
  if (bytes.length <= SYNC_MAX_BYTES) return data;
  let end = SYNC_MAX_BYTES;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--; // not in the middle of a character
  return new TextDecoder().decode(bytes.subarray(0, end));
}

/** The 16:9-at-most game frame's coordinate space: 0.8 wide by 0.6 tall, a 4:3 box centred in
 *  the window (docs/video-options.md; ui/widescreen.ts). */
const FRAME_W = 0.8, FRAME_H = 0.6;

export function registerLaterNatives(rt: Runtime): void {
  // ======================================================================================
  // BEHAVIOUR
  // ======================================================================================

  // --- arithmetic ---
  def(rt, "MathRound", (_c, a) => jInt(Math.round(asNum(a[0]))));
  def(rt, "BlzBitOr", (_c, a) => jInt(asInt(a[0]) | asInt(a[1])));
  def(rt, "BlzBitAnd", (_c, a) => jInt(asInt(a[0]) & asInt(a[1])));
  def(rt, "BlzBitXor", (_c, a) => jInt(asInt(a[0]) ^ asInt(a[1])));
  // BlzConvertColor(a, r, g, b) — one 0xAARRGGBB integer, the form BlzFrameSetTextColor takes.
  def(rt, "BlzConvertColor", (_c, a) => jInt(((asInt(a[0]) & 0xff) << 24) | ((asInt(a[1]) & 0xff) << 16) | ((asInt(a[2]) & 0xff) << 8) | (asInt(a[3]) & 0xff)));

  // --- players and forces ---
  def(rt, "BlzForceHasPlayer", (c, a) => jBool(c.rt.data<{ players: Set<number> }>(a[0])?.players.has(playerOf(c, a[1])) ?? false));
  // "The number of town halls" — Blizzard.j's own count for the same question is
  // GetPlayerTypedUnitCount(p, "townhall", true, true), so it is asked that way.
  def(rt, "BlzGetPlayerTownHallCount", (c, a) => via(c, "GetPlayerTypedUnitCount", [a[0] ?? JNULL, jStr("townhall"), jBool(true), jBool(true)]));
  // BlzDisplayChatMessage(player, recipient, message) — a line in the chat log AS that player.
  def(rt, "BlzDisplayChatMessage", (c, a) => {
    const p = playerOf(c, a[0]);
    if (p >= 0) c.rt.hooks?.displayChatMessage?.(p, asInt(a[1]), c.rt.resolveTrigStr(asStr(a[2])));
    return JNULL;
  });
  // The two handicaps 1.32 added beside the life and XP ones. Stored and read back at the
  // default of 1 (100 %); the sim applies neither yet.
  for (const kind of ["ReviveTime", "Damage"]) {
    def(rt, `SetPlayerHandicap${kind}`, (c, a) => (store(c).set(`handicap${kind}:${playerOf(c, a[0])}`, asNum(a[1])), JNULL));
    def(rt, `GetPlayerHandicap${kind}`, (c, a) => jReal(Number(store(c).get(`handicap${kind}:${playerOf(c, a[0])}`) ?? 1)));
  }

  // --- units ---
  // BlzUnitIsAlive — life above the death threshold, what Blizzard.j's IsUnitAliveBJ computes.
  // The threshold is the sim's own (data/life.ts, issue #405): asked here with `> 0.405` it
  // disagreed with the sim twice over — a unit at 0.3 was dead to the script and alive in the
  // world, and one at exactly 0.405 was dead here and alive there.
  def(rt, "BlzUnitIsAlive", (c, a) => jBool(unitAlive(c, a[0])));
  // BlzPauseUnitEx — "pauses a unit … without the buffs and cooldowns freezing bugs of
  // PauseUnit" and counted, so two pauses want two unpauses (jassdoc). The counter is kept here;
  // the pause itself is the one the engine has.
  def(rt, "BlzPauseUnitEx", (c, a) => {
    const id = simOf(c, a[0]);
    if (id < 0) return JNULL;
    const key = `pauseEx:${id}`;
    const n = Math.max(0, Number(store(c).get(key) ?? 0) + (truthy(a[1]) ? 1 : -1));
    store(c).set(key, n);
    c.rt.hooks?.pauseUnit?.(id, n > 0);
    return JNULL;
  });
  // UnitAlive — common.ai's native, which a map script may declare for itself and call (it is in
  // the game's native table whichever script names it; `native UnitAlive takes unit id returns
  // boolean` is the standard line for doing so). Declared, it used to be answered with the typed
  // default — FALSE, for every unit — and Test of Balance v1.30 asks it of each hero it damages:
  // every hero read as dead and the match was over in its third minute.
  def(rt, "UnitAlive", (c, a) => jBool(unitAlive(c, a[0])));
  // BlzUnitHeal(u, source, life, isItem, applyStatBonuses) → the life actually restored.
  const heal = (c: NativeCtx, unit: JassValue, amount: number): JassValue => {
    const id = simOf(c, unit);
    if (id < 0) return jReal(0);
    const h = c.rt.hooks;
    const life = h?.getUnitState?.(id, 0) ?? 0, max = h?.getUnitState?.(id, 1) ?? 0;
    if (life <= 0) return jReal(0); // a dead unit is not healed
    const healed = Math.max(0, Math.min(amount, max - life));
    if (healed > 0) h?.setUnitState?.(id, 0, life + healed);
    return jReal(healed);
  };
  def(rt, "BlzUnitHeal", (c, a) => heal(c, a[0], asNum(a[2])));
  // UnitHealBJ(u, life) → the life restored. A Blizzard.j function of the 3.0 game, which a 3.0
  // editor's GUI "Unit - Heal" action compiles to and 1.30.4's Blizzard.j has not got. It is
  // answered HERE, as ours, rather than carried as JASS (src/compat/preludeLater.ts declares its
  // name): Test of Balance v1.30's life steal is three calls to it.
  def(rt, "UnitHealBJ", (c, a) => heal(c, a[0], asNum(a[1])));
  // The clip lengths a later map times its own effects against.
  def(rt, "BlzGetUnitAnimationDuration", (c, a) => {
    const id = simOf(c, a[0]);
    return jReal(id >= 0 ? c.rt.hooks?.unitAnimationDuration?.(id, asStr(a[1])) ?? 0 : 0);
  });
  def(rt, "BlzGetUnitAnimationDurationByIndex", (c, a) => {
    const id = simOf(c, a[0]);
    return jReal(id >= 0 ? c.rt.hooks?.unitAnimationDuration?.(id, asInt(a[1])) ?? 0 : 0);
  });
  // BlzResetUnitAttack(u, weaponIndex) — the swing under way is dropped, as
  // BlzUnitInterruptAttack drops it; a unit has one swing at a time whichever weapon it is.
  def(rt, "BlzResetUnitAttack", (c, a) => {
    const id = simOf(c, a[0]);
    if (id >= 0) c.rt.hooks?.interruptAttack?.(id);
    return JNULL;
  });

  // --- a unit's ability cooldown, read and moved (3.0) ---
  // Remaining is seconds; "percent" is the share of the rank's own cooldown still to run, 0–100.
  const abil = (v: JassValue | undefined): string => intToRawcode(asInt(v ?? JNULL));
  const cooldown = (c: NativeCtx, id: number, a: string): { left: number; total: number } => {
    const h = c.rt.hooks;
    const level = Math.max(1, h?.getUnitAbilityLevel?.(id, a) ?? 1);
    return { left: h?.unitAbilityCooldownLeft?.(id, a) ?? 0, total: h?.unitAbilityRankData?.(id, a, level - 1)?.cooldown ?? 0 };
  };
  const setCooldown = (c: NativeCtx, id: number, a: string, seconds: number): void => {
    if (seconds > 0) c.rt.hooks?.startUnitAbilityCooldown?.(id, a, seconds);
    else c.rt.hooks?.endUnitAbilityCooldown?.(id, a);
  };
  def(rt, "BlzGetUnitAbilityCooldownPercent", (c, a) => {
    const id = simOf(c, a[0]);
    if (id < 0) return jReal(0);
    const cd = cooldown(c, id, abil(a[1]));
    return jReal(cd.total > 0 ? (cd.left / cd.total) * 100 : 0);
  });
  def(rt, "BlzSetUnitAbilityCooldownRemaining", (c, a) => {
    const id = simOf(c, a[0]);
    if (id >= 0) setCooldown(c, id, abil(a[1]), asNum(a[2]));
    return JNULL;
  });
  def(rt, "BlzSetUnitAbilityCooldownPercent", (c, a) => {
    const id = simOf(c, a[0]);
    if (id >= 0) setCooldown(c, id, abil(a[1]), (cooldown(c, id, abil(a[1])).total * asNum(a[2])) / 100);
    return JNULL;
  });
  def(rt, "BlzAdjustUnitAbilityCooldownRemaining", (c, a) => {
    const id = simOf(c, a[0]);
    if (id >= 0) setCooldown(c, id, abil(a[1]), cooldown(c, id, abil(a[1])).left + asNum(a[2]));
    return JNULL;
  });
  def(rt, "BlzAdjustUnitAbilityCooldownPercent", (c, a) => {
    const id = simOf(c, a[0]);
    if (id < 0) return JNULL;
    const cd = cooldown(c, id, abil(a[1]));
    setCooldown(c, id, abil(a[1]), cd.left + (cd.total * asNum(a[2])) / 100);
    return JNULL;
  });

  // --- queued orders (1.32) ---
  // The shift-queue, for a script: the order goes BEHIND what the unit is doing instead of
  // replacing it. The engine's own orders queue (move, attack, patrol, hold, follow); an
  // ABILITY's order cannot be queued behind another here, so it is issued if the unit is free
  // and refused otherwise — never silently issued in place of the order it was meant to follow.
  const queue = (c: NativeCtx, unitV: JassValue | undefined, orderId: number, kind: "immediate" | "point" | "target", x: number, y: number, targetV: JassValue): JassValue => {
    const id = simOf(c, unitV);
    if (id < 0) return jBool(false);
    const order = orderIdToString(orderId);
    const hooks = c.rt.hooks;
    if (!hooks?.queueUnitOrder) {
      // No queue to speak of (a headless host): the order itself is the certain half.
      return jBool(issueScriptOrder(c, id, orderId, order, kind, x, y, targetV));
    }
    const target = kind === "target" ? unit(c, targetV)?.simId ?? 0 : 0;
    const ok = hooks.queueUnitOrder(id, orderId, order, kind, x, y, target);
    c.flushOrderEvents?.(); // its event, if it raised one, inside the call (orderTarget.ts)
    return jBool(ok);
  };
  def(rt, "BlzQueueImmediateOrderById", (c, a) => queue(c, a[0], asInt(a[1]), "immediate", 0, 0, JNULL));
  def(rt, "BlzQueuePointOrderById", (c, a) => queue(c, a[0], asInt(a[1]), "point", asNum(a[2]), asNum(a[3]), JNULL));
  def(rt, "BlzQueueTargetOrderById", (c, a) => queue(c, a[0], asInt(a[1]), "target", 0, 0, a[2] ?? JNULL));
  def(rt, "BlzQueueInstantPointOrderById", (c, a) => queue(c, a[0], asInt(a[1]), "point", asNum(a[2]), asNum(a[3]), JNULL));
  def(rt, "BlzQueueInstantTargetOrderById", (c, a) => queue(c, a[0], asInt(a[1]), "target", 0, 0, a[2] ?? JNULL));
  // A build or a purchase has no queue of its own on the script's side: issued as its
  // unqueued twin, which for a worker's build IS queued behind its job by the build command.
  def(rt, "BlzQueueBuildOrderById", (c, a) => via(c, "IssueBuildOrderById", a));
  def(rt, "BlzQueueNeutralImmediateOrderById", (c, a) => via(c, "IssueNeutralImmediateOrderById", a));
  def(rt, "BlzQueueNeutralPointOrderById", (c, a) => via(c, "IssueNeutralPointOrderById", a));
  def(rt, "BlzQueueNeutralTargetOrderById", (c, a) => via(c, "IssueNeutralTargetOrderById", a));
  def(rt, "BlzGetUnitOrderCount", (c, a) => {
    const id = simOf(c, a[0]);
    return jInt(id >= 0 ? c.rt.hooks?.unitOrderCount?.(id) ?? 0 : 0);
  });
  // BlzUnitClearOrders(u, onlyQueued) / BlzUnitForceStopOrder(u, clearQueue).
  def(rt, "BlzUnitClearOrders", (c, a) => {
    const id = simOf(c, a[0]);
    if (id >= 0) c.rt.hooks?.clearUnitOrders?.(id, truthy(a[1]));
    return JNULL;
  });
  def(rt, "BlzUnitForceStopOrder", (c, a) => {
    const id = simOf(c, a[0]);
    if (id >= 0) c.rt.hooks?.clearUnitOrders?.(id, false);
    return JNULL;
  });

  // --- the keyboard (1.31) ---
  // BlzTriggerRegisterPlayerKeyEvent(trigger, player, oskeytype key, metaKey, keyDown). Raised
  // by the host's keyboard (Interpreter.firePlayerKey); an `oskeytype` is the virtual-key code,
  // the meta key a bit set (METAKEY_SHIFT 1, CTRL 2, ALT 4, META 8).
  def(rt, "BlzTriggerRegisterPlayerKeyEvent", (c, a) => {
    const t = c.rt.data<TriggerObj>(a[0]);
    if (t) c.rt.addTriggerReg({ kind: "playerKey", trigId: t.handleId, params: a.slice(1) });
    return jHandle(0, "event");
  });
  def(rt, "BlzGetTriggerPlayerKey", (c) => c.rt.eventResponse("TriggerPlayerKey"));
  def(rt, "BlzGetTriggerPlayerMetaKey", (c) => {
    const v = c.rt.eventResponse("TriggerPlayerMetaKey");
    return v.k === "int" ? v : jInt(0);
  });
  def(rt, "BlzGetTriggerPlayerIsKeyDown", (c) => {
    const v = c.rt.eventResponse("TriggerPlayerIsKeyDown");
    return v.k === "bool" ? v : jBool(false);
  });

  // --- sync data (1.31) ---
  // BlzSendSyncData(prefix, data) sends a string from one client to every client, where it
  // arrives as an event for the SENDER's player. The interpreter runs once, on the authority,
  // so there is nobody to synchronise with: the data is delivered where it was sent, to the
  // triggers registered for that player and prefix.
  //
  // What the network does to it is kept (Hive "Game & Editor — Facts Megathread" fact 61,
  // measured with a probe on Reforged 3.0.x): the data is cut at SYNC_MAX_BYTES bytes, the rest
  // dropped silently; a zero byte ends it; and it does not arrive in the same instant — the
  // probe's took ~105 ms. That delay is SYNC_DELAY on the GAME clock (Runtime.syncQueue,
  // delivered by Interpreter.advanceTime), never on the wall clock: the script runs on the
  // authority, a replay re-runs it, and a save keeps the queue, so a fixed step count is what
  // keeps all three on the same tick. Nothing is recorded in a replay for it — the send is
  // the script's own act and replays with it (docs/replays.md).
  def(rt, "BlzTriggerRegisterPlayerSyncEvent", (c, a) => {
    const t = c.rt.data<TriggerObj>(a[0]);
    if (t) c.rt.addTriggerReg({ kind: "playerSync", trigId: t.handleId, params: a.slice(1) });
    return jHandle(0, "event");
  });
  def(rt, "BlzSendSyncData", (c, a) => {
    // Sent inside a block run as somebody else (Runtime.presentationOnly) it is THEIR machine that
    // sends it: Direct Strike's reroll answers its button that way, and a joined player's reroll was
    // spent out of the host's two.
    const sender = c.rt.presentationOnly && c.rt.audience !== null ? c.rt.audience : c.rt.localPlayer;
    c.rt.syncQueue.push({ at: c.rt.gameTime + SYNC_DELAY, sender, prefix: asStr(a[0]), data: syncPayload(asStr(a[1])) });
    return jBool(true);
  });
  def(rt, "BlzGetTriggerSyncPrefix", (c) => { const v = c.rt.eventResponse("TriggerSyncPrefix"); return v.k === "string" ? v : jStr(""); });
  def(rt, "BlzGetTriggerSyncData", (c) => { const v = c.rt.eventResponse("TriggerSyncData"); return v.k === "string" ? v : jStr(""); });

  // --- the window and the pointer ---
  const client = (c: NativeCtx): { width: number; height: number } => c.rt.hooks?.clientSize?.() ?? { width: 0, height: 0 };
  def(rt, "BlzGetLocalClientWidth", (c) => jInt(client(c).width));
  def(rt, "BlzGetLocalClientHeight", (c) => jInt(client(c).height));
  def(rt, "BlzIsLocalClientActive", (c) => jBool(c.rt.hooks?.clientActive?.() ?? true));
  def(rt, "BlzGetLocale", (c) => jStr(c.rt.hooks?.localeName?.() ?? "enUS"));
  def(rt, "BlzGetMouseFocusUnit", (c) => {
    const id = c.rt.hooks?.mouseFocusUnit?.() ?? 0;
    const u = id > 0 ? c.rt.units.find((x) => x.simId === id) : undefined;
    return u ? jHandle(u.handleId, "unit") : JNULL;
  });
  // Pixels ↔ the 0.8 × 0.6 frame space, whose 4:3 box is centred in a wider window.
  const box = (c: NativeCtx): { left: number; w: number; h: number } => {
    const { width, height } = client(c);
    const w = Math.min(width, (height * 4) / 3);
    return { left: (width - w) / 2, w, h: height };
  };
  def(rt, "BlzPixelToFrameX", (c, a) => { const b = box(c); return jReal(b.w > 0 ? ((asInt(a[0]) - b.left) / b.w) * FRAME_W : 0); });
  def(rt, "BlzPixelToFrameY", (c, a) => { const b = box(c); return jReal(b.h > 0 ? (1 - asInt(a[0]) / b.h) * FRAME_H : 0); });
  def(rt, "BlzFrameToPixelX", (c, a) => { const b = box(c); return jInt(Math.round(b.left + (asNum(a[0]) / FRAME_W) * b.w)); });
  def(rt, "BlzFrameToPixelY", (c, a) => { const b = box(c); return jInt(Math.round((1 - asNum(a[0]) / FRAME_H) * b.h)); });
  // Selection (1.31's pair over the classic EnableSelect). Stored so the getters answer.
  def(rt, "BlzEnableSelections", (c, a) => {
    store(c).set("selection", truthy(a[0]) ? 1 : 0);
    store(c).set("selectionCircle", truthy(a[1]) ? 1 : 0);
    c.rt.hooks?.enableSelection?.("select", truthy(a[0]), truthy(a[1]));
    return JNULL;
  });
  def(rt, "BlzIsSelectionEnabled", (c) => jBool(Number(store(c).get("selection") ?? 1) === 1));
  def(rt, "BlzIsSelectionCircleEnabled", (c) => jBool(Number(store(c).get("selectionCircle") ?? 1) === 1));

  // --- terrain, doodads, destructables ---
  // BlzIsTerrainPathableEx — IsTerrainPathable with the polarity its NAME promises: true when
  // the cell IS pathable (the classic native answers the opposite; natives/predicates.ts).
  def(rt, "BlzIsTerrainPathableEx", (c, a) => {
    const blocked = via(c, "IsTerrainPathable", a);
    return jBool(!(blocked.k === "bool" && blocked.b));
  });
  // The map's placed doodads, by index (3.0). Read off the list the renderer keeps.
  def(rt, "BlzGetNumDoodads", (c) => jInt(c.rt.hooks?.doodadCount?.() ?? 0));
  const doodad = (c: NativeCtx, v: JassValue | undefined) => c.rt.hooks?.doodadInfo?.(asInt(v ?? JNULL));
  def(rt, "BlzGetDoodadX", (c, a) => jReal(doodad(c, a[0])?.x ?? 0));
  def(rt, "BlzGetDoodadY", (c, a) => jReal(doodad(c, a[0])?.y ?? 0));
  def(rt, "BlzGetDoodadZ", (c, a) => jReal(doodad(c, a[0])?.z ?? 0));
  for (const axis of ["X", "Y", "Z"]) def(rt, `BlzGetDoodadScale${axis}`, (c, a) => jReal(doodad(c, a[0])?.scale ?? 1));
  def(rt, "BlzGetDoodadYaw", (c, a) => jReal(doodad(c, a[0])?.yaw ?? 0));
  def(rt, "BlzGetDoodadPitch", () => jReal(0)); // a 1.30 .doo carries one angle
  def(rt, "BlzGetDoodadRoll", () => jReal(0));
  def(rt, "BlzGetDoodadIsUsingModelAxes", () => jBool(false));
  def(rt, "BlzGetDoodadVariation", (c, a) => jInt(doodad(c, a[0])?.variation ?? 0));
  def(rt, "BlzGetDoodadId", (c, a) => {
    const id = doodad(c, a[0])?.id ?? "";
    return jInt(id.length === 4 ? rawcodeToInt(id) : 0);
  });
  def(rt, "BlzSetSingleDoodadAnimation", (c, a) => (c.rt.hooks?.setSingleDoodadAnimation?.(asInt(a[0]), asStr(a[1]), truthy(a[2])), JNULL));

  // The 28 destructable creators 3.0 added are one native with every combination of four
  // options spelled into its name: Dead, Z, PitchRoll, Skin, Color. Each is the classic
  // creator it extends — `Create[Dead]Destructable[Z](objectid, x, y, [z,] face, scale,
  // variation)` — with the extra arguments read and dropped: a tilt, an HD skin and a tint are
  // the picture's, and the destructable that exists and blocks the path is the same one.
  for (const dead of [false, true]) {
    for (const z of [false, true]) {
      const base = `Create${dead ? "Dead" : ""}Destructable${z ? "Z" : ""}`;
      for (const tail of ["PitchRoll", "WithSkinPitchRoll", "WithColor", "WithSkinColor", "PitchRollWithColor", "WithSkinPitchRollColor"]) {
        const tilted = tail.includes("PitchRoll");
        def(rt, `Blz${base}${tail}`, (c, a) => {
          let i = 0;
          const head = [a[i++], a[i++], a[i++]]; // objectid, x, y
          if (z) head.push(a[i++]);
          head.push(a[i++]); // face
          if (tilted) i += 2; // roll, pitch
          head.push(a[i++], a[i++]); // scale, variation
          return via(c, base, head.map((v) => v ?? JNULL));
        });
      }
    }
  }

  // --- effects ---
  // BlzRemoveEffect — the effect goes AT ONCE: no Death clip, where DestroyEffect plays one (Hive
  // "Game & Editor — Facts Megathread" fact 56, measured on Reforged 3.0.x; Reforged's own
  // blizzard.j has RemoveEffectBJ call it for exactly that). The handle is freed as
  // DestroyEffect frees it.
  def(rt, "BlzRemoveEffect", (c, a) => {
    const e = c.rt.data<{ engineId: number; handleId: number }>(a[0] ?? JNULL);
    if (!e) return JNULL;
    const hooks = c.rt.hooks;
    if (hooks?.removeEffect) hooks.removeEffect(e.engineId);
    else hooks?.destroyEffect?.(e.engineId);
    c.rt.handles.free(e.handleId);
    return JNULL;
  });
  // A clip by NAME (3.0), beside 1.30's by `animtype`.
  const fxId = (c: NativeCtx, v: JassValue | undefined): number | undefined => c.rt.data<{ engineId: number }>(v ?? JNULL)?.engineId;
  for (const name of ["BlzSetSpecialEffectAnimation", "BlzQueueSpecialEffectAnimation"]) {
    def(rt, name, (c, a) => {
      const id = fxId(c, a[0]);
      const word = asStr(a[1]).trim().toLowerCase();
      if (id !== undefined && word) c.rt.hooks?.playSpecialEffect?.(id, word);
      return JNULL;
    });
  }

  // --- items, saves, sound, camera: a later spelling of something the engine has ---
  def(rt, "BlzCreateItemWithSkin", (c, a) => via(c, "CreateItem", [a[0] ?? JNULL, a[1] ?? JNULL, a[2] ?? JNULL]));
  // ChooseRandomItemExWithFilter(…) — the classic draw; the equipment type and tag it filters
  // on are properties of an item system this engine does not have, so every item passes.
  for (const name of ["ChooseRandomItemExWithFilter", "ChooseRandomItemExWithFilterAndIncludes"]) {
    def(rt, name, (c, a) => via(c, "ChooseRandomItemEx", [a[0] ?? JNULL, a[1] ?? JNULL]));
  }
  // A checkpoint save is a save.
  def(rt, "SaveGameCheckpoint", (c, a) => via(c, "SaveGame", [a[0] ?? JNULL]));
  def(rt, "StartSoundEx", (c, a) => via(c, "StartSound", [a[0] ?? JNULL]));
  def(rt, "BlzCameraSetupApplyForceDurationSmooth", (c, a) => via(c, "CameraSetupApplyForceDuration", [a[0] ?? JNULL, a[1] ?? JNULL, a[2] ?? JNULL]));
  // SetTerrainFogExV(style, zstart, zend, density, …, red, green, blue) — the classic fog
  // (style, zstart, zend, density, red, green, blue) with the height/linear terms left out.
  def(rt, "SetTerrainFogExV", (c, a) => via(c, "SetTerrainFogEx", [a[0], a[1], a[2], a[3], a[8], a[9], a[10]].map((v) => v ?? JNULL)));
  // A blow's own answer to "was this an attack": where it CAME FROM, which the sim stamps on it
  // (DamageBlow.isAttack) — never its damage type. "BlzGetEventIsAttack is false for every
  // UnitDamageTarget, whatever its `attack` flag" (Hive "Game & Editor — Facts Megathread",
  // fact 48), and reading DAMAGE_TYPE_NORMAL as "an attack" made every NORMAL script blow one.
  // Read off the blow being dealt; false outside one.
  def(rt, "BlzGetEventIsAttack", (c) => {
    const b = c.rt.damageStack[c.rt.damageStack.length - 1];
    return jBool(!!b && b.blow.isAttack === true);
  });

  // ======================================================================================
  // STORED — written and read back; nothing here consumes them
  // ======================================================================================
  const setNum = (key: string, at = 0): NativeFn => (c, a) => (store(c).set(key, a[at]?.k === "bool" ? (a[at].b ? 1 : 0) : asNum(a[at] ?? JNULL)), JNULL);
  const getInt = (key: string, fallback: number): NativeFn => (c) => jInt(Number(store(c).get(key) ?? fallback));
  const getBool = (key: string, fallback: boolean): NativeFn => (c) => jBool(Number(store(c).get(key) ?? (fallback ? 1 : 0)) === 1);

  def(rt, "BlzEnableTargetIndicator", setNum("targetIndicator"));
  def(rt, "BlzIsTargetIndicatorEnabled", getBool("targetIndicator", true));
  def(rt, "BlzSetHUDScale", setNum("hudScale"));
  def(rt, "BlzGetHUDScale", (c) => jReal(Number(store(c).get("hudScale") ?? 100)));
  def(rt, "BlzSetMinShadowCastingPointLightCount", setNum("shadowLights"));
  def(rt, "BlzGetMinShadowCastingPointLightCount", getInt("shadowLights", 0));
  def(rt, "BlzSetCameraAllowsHotkeyTargetLock", setNum("cameraHotkeyLock"));
  def(rt, "BlzGetCameraAllowsHotkeyTargetLock", getBool("cameraHotkeyLock", true));
  def(rt, "BlzCameraSetCameraType", setNum("cameraType"));
  def(rt, "BlzCameraGetCameraType", getInt("cameraType", 0));
  def(rt, "SetCameraFieldControlledByInput", (c, a) => (store(c).set(`cameraInput:${c.rt.enumIndex(a[0])}`, truthy(a[1]) ? 1 : 0), JNULL));
  def(rt, "GetCameraFieldControlledByInput", (c, a) => jBool(Number(store(c).get(`cameraInput:${c.rt.enumIndex(a[0])}`) ?? 1) === 1));
  // Per camera setup: its label and its "type".
  const handleKey = (v: JassValue | undefined): number => (v?.k === "handle" ? v.h : 0);
  def(rt, "BlzCameraSetupSetLabel", (c, a) => (store(c).set(`setupLabel:${handleKey(a[0])}`, asStr(a[1])), JNULL));
  def(rt, "BlzCameraSetupGetLabel", (c, a) => jStr(String(store(c).get(`setupLabel:${handleKey(a[0])}`) ?? "")));
  def(rt, "BlzCameraSetupSetCameraType", (c, a) => (store(c).set(`setupType:${handleKey(a[0])}`, asInt(a[1])), JNULL));
  def(rt, "BlzCameraSetupGetCameraType", (c, a) => jInt(Number(store(c).get(`setupType:${handleKey(a[0])}`) ?? 0)));
  // Per sound: the two dialogue keys a Reforged transmission names its speaker and line by.
  const sound = (c: NativeCtx, v: JassValue | undefined): number => c.rt.data<SoundObj>(v ?? JNULL)?.handleId ?? 0;
  for (const [name, key] of [["DialogueSpeakerNameKey", "speaker"], ["DialogueTextKey", "line"]] as const) {
    def(rt, `Set${name}`, (c, a) => {
      const s = sound(c, a[0]);
      if (s) store(c).set(`${key}:${s}`, asStr(a[1]));
      return jBool(s > 0);
    });
    def(rt, `Get${name}`, (c, a) => jStr(String(store(c).get(`${key}:${sound(c, a[0])}`) ?? "")));
  }
  // Hero glow (3.0): allowed by default, the flag kept per unit.
  def(rt, "AllowHeroGlowOnUnit", (c, a) => (store(c).delete(`noGlow:${simOf(c, a[0])}`), JNULL));
  def(rt, "DisallowHeroGlowOnUnit", (c, a) => (store(c).set(`noGlow:${simOf(c, a[0])}`, 1), JNULL));
  def(rt, "HeroGlowIsAllowedOnUnit", (c, a) => jBool(!store(c).has(`noGlow:${simOf(c, a[0])}`)));
  def(rt, "SetMaxCheckpointSaves", setNum("maxCheckpoints"));

  // A script's own minimap icons: a small flat MODEL at a point or on a unit, tinted, shown while
  // the point's fog is no darker than the state it was given. W3Champions marks every tavern,
  // shop, mercenary camp and laboratory with one of its own, and its FFA
  // maps carry a ring drawn out of them. ui/hud.ts draws what `scriptMinimapIcons` lists.
  const handleOf = (c: NativeCtx, ty: string, o: { handleId: number }): JassValue => {
    o.handleId = c.rt.handles.alloc(o);
    return jHandle(o.handleId, ty);
  };
  const addIcon = (c: NativeCtx, at: { x: number; y: number; simId: number }, a: JassValue[]): JassValue => {
    const icon: MinimapIconObj = {
      handleId: 0, ...at, r: asInt(a[0]), g: asInt(a[1]), b: asInt(a[2]),
      model: asStr(a[3]), fog: c.rt.enumIndex(a[4] ?? JNULL), visible: true, orphanDestroy: false,
    };
    const v = handleOf(c, "minimapicon", icon);
    minimapIconTable(c.rt).set(icon.handleId, icon);
    return v;
  };
  def(rt, "CreateMinimapIcon", (c, a) => addIcon(c, { x: asNum(a[0]), y: asNum(a[1]), simId: -1 }, a.slice(2)));
  def(rt, "CreateMinimapIconAtLoc", (c, a) => {
    const at = c.rt.data<{ x: number; y: number }>(a[0] ?? JNULL);
    return at ? addIcon(c, { x: at.x, y: at.y, simId: -1 }, a.slice(1)) : JNULL;
  });
  def(rt, "CreateMinimapIconOnUnit", (c, a) => {
    const simId = simOf(c, a[0]);
    return simId < 0 ? JNULL : addIcon(c, { x: 0, y: 0, simId }, a.slice(1));
  });
  const icon = (c: NativeCtx, v: JassValue | undefined): MinimapIconObj | undefined => (v?.k === "handle" ? minimapIconTable(c.rt).get(v.h) : undefined);
  def(rt, "SetMinimapIconVisible", (c, a) => {
    const i = icon(c, a[0]);
    if (i) i.visible = truthy(a[1]);
    return JNULL;
  });
  def(rt, "SetMinimapIconOrphanDestroy", (c, a) => {
    const i = icon(c, a[0]);
    if (i) i.orphanDestroy = truthy(a[1]);
    return JNULL;
  });
  def(rt, "DestroyMinimapIcon", (c, a) => {
    const i = icon(c, a[0]);
    if (i) {
      minimapIconTable(c.rt).delete(i.handleId);
      c.rt.handles.free(i.handleId);
    }
    return JNULL;
  });
  // Command-button effects are HANDLES a script creates and destroys. What they would draw — the
  // autocast-style glow on a command card button — is not drawn.
  for (const name of ["CreateCommandButtonEffect", "CreateUpgradeCommandButtonEffect", "CreateLearnCommandButtonEffect"]) def(rt, name, (c) => handleOf(c, "commandbuttoneffect", { handleId: 0 }));
  def(rt, "DestroyCommandButtonEffect", (c, a) => (a[0]?.k === "handle" && c.rt.handles.free(a[0].h), JNULL));
  // The command-button click events (1.32). Registered; nothing raises them yet.
  for (const [name, kind] of [["TriggerRegisterCommandEvent", "commandEvent"], ["TriggerRegisterUpgradeCommandEvent", "upgradeCommandEvent"]] as const) {
    def(rt, name, (c, a) => {
      const t = c.rt.data<TriggerObj>(a[0]);
      if (t) c.rt.addTriggerReg({ kind, trigId: t.handleId, params: a.slice(1) });
      return jHandle(0, "event");
    });
  }

  // ======================================================================================
  // ABSENT — systems this engine does not have
  // ======================================================================================

  // Reforged HD skins. A unit's or an item's "skin" is its own type: we draw SD out of an SD
  // install, so there is exactly one look per type (docs/map-compatibility.md).
  def(rt, "BlzGetUnitSkin", (c, a) => { const u = unit(c, a[0]); return jInt(u ? rawcodeToInt(u.typeId) : 0); });
  def(rt, "BlzGetItemSkin", (c, a) => { const it = c.rt.data<JassItem>(a[0]); return jInt(it ? rawcodeToInt(it.typeId) : 0); });
  def(rt, "SkinManagerGetLocalPath", (_c, a) => jStr(asStr(a[0]))); // no skin table: the key is its own answer

  // The 3.0 equipment, bag and loadout inventory. This engine has the classic six-slot
  // inventory and nothing else, so nothing is ever equipped or bagged: every query says so,
  // every equip is refused, and the "extended" inventory is the ordinary one.
  const NO_EQUIPMENT_FALSE = [
    "IsItemEquipped", "IsItemInBag", "UnitEquipItem", "UnitHasItemBagged", "UnitHasItemEquipped",
    "UnitHasAnyItemEquiped", "UnitHasAnyItemEquipped", "UnitHasItemEquipmentOfType", "UnitCanEquipItemOfEquipmentType",
  ];
  const NO_EQUIPMENT_NULL = [
    "GetEquippedItem", "GetUnequippedItem", "UnitUnequipItemFromSlot", "UnitItemInBagSlot", "UnitItemInEquipmentSlot",
  ];
  for (const base of NO_EQUIPMENT_FALSE) for (const name of [base, `Blz${base}`]) def(rt, name, () => jBool(false));
  for (const base of NO_EQUIPMENT_NULL) for (const name of [base, `Blz${base}`]) def(rt, name, () => JNULL);
  for (const name of ["UnitUnequipItem", "BlzUnitUnequipItem"]) def(rt, name, () => JNULL);
  // Every loadout slot is empty — there are none to fill.
  for (const name of ["UnitHasLoadoutSlotEmpty", "BlzUnitHasLoadoutSlotEmpty"]) def(rt, name, () => jBool(true));
  for (const name of ["UnitExtendedInventorySize", "BlzUnitExtendedInventorySize"]) def(rt, name, (c, a) => via(c, "UnitInventorySize", [a[0] ?? JNULL]));
  // EQUIPMENT_TYPE_NONE / ITEMTAG_TYPE_UNDEFINED are index 0 of their types.
  for (const name of ["GetItemEquipmentType", "BlzGetItemEquipmentType"]) def(rt, name, (c) => c.rt.enumHandle("EquipmentType", 0));
  for (const name of ["GetItemTag", "BlzGetItemTag"]) def(rt, name, (c) => c.rt.enumHandle("ItemTag", 0));
  // …and the item-stacking responses: charges merging as an item is acquired (SimWorld.stackOnto,
  // an item whose "Max Stacks" a map set). Each reads the event's own response, set by
  // Interpreter.pumpItemEvents, and answers null / false / 0 outside one.
  for (const [name, key] of [["BlzGetAbsorbingItem", "AbsorbingItem"], ["BlzGetStackingItemSource", "StackingItemSource"], ["BlzGetStackingItemTarget", "StackingItemTarget"]]) {
    def(rt, name, (c) => c.rt.eventResponse(key));
  }
  def(rt, "BlzGetManipulatedItemWasAbsorbed", (c) => jBool(c.rt.eventResponse("ManipulatedItemWasAbsorbed").k === "bool" && truthy(c.rt.eventResponse("ManipulatedItemWasAbsorbed"))));
  def(rt, "BlzGetStackingItemTargetPreviousCharges", (c) => { const v = c.rt.eventResponse("StackingItemTargetPreviousCharges"); return v.k === "int" ? v : jInt(0); });

  // An ITEM's fields (src/compat/blzFields.ts ITEM_FIELDS): the few the classic API already
  // reads or writes for one item are answered by that native — charges, level, life, powerup,
  // pawnable, droppable — and the rest read their typed default and refuse a write (FALSE, "the
  // write did not take", which is what the game's own boolean means and what a careful map
  // checks). An ability's level-ARRAY fields have no array behind them in our ability rows and
  // are refused the same way.
  for (const [kind, zero] of [["Boolean", jBool(false)], ["Integer", jInt(0)], ["Real", jReal(0)], ["String", jStr("")]] as const) {
    def(rt, `BlzGetItem${kind}Field`, (c, a) => {
      const get = itemFieldById(c.rt.enumIndex(a[1] ?? JNULL))?.get;
      if (!get || a[0]?.k !== "handle") return zero;
      const v = via(c, get, [a[0]]);
      if (kind === "Integer") return v.k === "int" ? v : jInt(Math.round(asNum(v)));
      if (kind === "Real") return jReal(asNum(v));
      return v.k === zero.k ? v : zero;
    });
    def(rt, `BlzSetItem${kind}Field`, (c, a) => {
      const set = itemFieldById(c.rt.enumIndex(a[1] ?? JNULL))?.set;
      if (!set || a[0]?.k !== "handle" || !c.rt.data(a[0])) return jBool(false);
      via(c, set, [a[0], a[2] ?? JNULL]);
      return jBool(true);
    });
    def(rt, `BlzGetAbility${kind}LevelArrayField`, () => zero);
    for (const verb of ["Set", "Add", "Remove"]) def(rt, `Blz${verb}Ability${kind}LevelArrayField`, () => jBool(false));
  }
  // …but an item's ABILITY LIST is its own (SimWorld.editItemAbility): seeded from its type's
  // `abilList`, edited per item, and read by every door an item's abilities reach the sim through
  // — carried, pressed, picked up — so a carried item's new stat or aura applies at once. TRUE when
  // the list changed; adding one it already carries or removing one it does not is FALSE (the
  // answer Blizzard.j's BlzItemAddAbilityBJ keeps in `bj_lastInstObjFuncSuccessful`). Test of
  // Balance v1.30's Demonic Blade is the map that needs it ('A0LJ', docs/test-of-balance-ai.md).
  for (const [name, add] of [["BlzItemAddAbility", true], ["BlzItemRemoveAbility", false]] as const) {
    def(rt, name, (c, a) => {
      const it = c.rt.data<JassItem>(a[0] ?? JNULL);
      if (!it || it.simId < 0) return jBool(false);
      return jBool(c.rt.hooks?.editItemAbility?.(it.simId, intToRawcode(asInt(a[1] ?? JNULL)), add) ?? false);
    });
  }

  // Trigger introspection (3.0): whether a trigger's actions are mid-run, and stopping them.
  // A trigger thread here is not addressable by its trigger, so neither is answered.
  def(rt, "BlzTriggerIsRunning", () => jBool(false));
  def(rt, "BlzTriggerInterrupt", () => JNULL);
  // Polled key and button state (3.0) — the keyboard reaches a script as EVENTS here
  // (BlzTriggerRegisterPlayerKeyEvent); a poll is async by nature and answers "not pressed".
  for (const name of ["BlzIsKeyPressed", "BlzIsMetaKeyPressed", "BlzIsMouseButtonPressed"]) def(rt, name, () => jBool(false));
  for (const name of ["BlzGetMouseScreenPosX", "BlzGetMouseScreenPosY"]) def(rt, name, () => jInt(0));
  // In-engine model cinematics (3.0): none is ever playing. The preload is a HINT that a model
  // cinematic is about to be played — the one native of Reforged's 1,712 that was still
  // unanswered (issue #446) — and with no such player there is nothing to load: it answers
  // FALSE, "not preloaded", which is also what the play that may follow it amounts to.
  def(rt, "BlzPreloadModelCinematicGame", () => jBool(false));
  for (const name of ["BlzGetModelCinematicGameShotCount", "BlzGetModelCinematicGameCurrentShot"]) def(rt, name, () => jInt(0));
  def(rt, "BlzGetModelCinematicGameRemainingTime", () => jReal(0));
  // Facial animation is a Reforged HD model feature: "not set".
  for (const name of ["SetSoundFacialAnimationLabel", "SetSoundFacialAnimationGroupLabel", "SetSoundFacialAnimationSetFilepath"]) def(rt, name, () => jBool(false));

  // The rest change only how a Reforged client DRAWS — HD water, the fog styles past the classic
  // linear one, depth of field, a tint on a doodad or an item, team glow, the HD cinematic
  // panels, screen recording — or lock a window setting. No-ops, each of them on purpose.
  for (const name of [
    // drawing
    "BlzShowTerrain", "BlzShowSkyBox", "BlzShowUnitTeamGlow", "BlzHideCinematicPanels", "SetPortraitLight",
    "CameraSetFocalDistance", "CameraSetDepthOfFieldScale", "BlzSetSpecialEffectMatrixScale", "BlzResetSpecialEffectMatrix",
    "BlzSetSpecialEffectAnimationBlendTime", "BlzSetUnitSkin", "BlzSetItemSkin", "SetPlayerRaceSkin",
    "SetDestructableColor", "SetDestructableVertexColor", "SetItemColor", "BlzSetItemColor",
    "SetDoodadColor", "SetDoodadColorRect", "BlzSetSingleDoodadColor",
    "SetHDWaterParams", "SetHDWaterParamsEx", "BlzSetHDWaterColor", "BlzSetHDWaterColorOverride",
    "BlzSetHDWaterVertexDisplacement", "BlzSetHDWaterMinOpacity", "BlzSetHDWaterMaxOpacity", "BlzSetHDWaterReflectivity",
    "BlzSetHDWaterEmissivity", "BlzSetHDWaterEdgeSoftness", "BlzSetHDWaterWaveStrength", "BlzSetHDWaterEnvMapStrength",
    "BlzSetTerrainFogStyle", "BlzSetTerrainFogZStart", "BlzSetTerrainFogZEnd", "BlzSetTerrainFogDensity",
    "BlzSetTerrainFogHeightStart", "BlzSetTerrainFogHeightEnd", "BlzSetTerrainFogLinearStart", "BlzSetTerrainFogLinearEnd",
    "BlzSetTerrainFogMaxLinearDensity", "BlzSetTerrainFogDrawOverSky", "BlzSetTerrainFogColor",
    "BlzPlayModelCinematicGameAtPosition", "BlzSetCinematicEnabledDE",
    // the window, the pointer, the recorder
    "BlzEnableCursor", "BlzSetMousePos", "BlzEnableUIAutoPosition", "BlzLockHUDScale", "BlzUnlockHUDScale",
    "BlzStartRecording", "BlzEndRecording", "EnableCameraBlocker", "AddCameraBlocker",
    // audio
    "SetCinematicAudio", "SetThematicMusicVolume", "BlzSetThematicMusicAbsoluteVolume", "BlzPauseThematicMusicOnFocusLost",
    // unit systems with nothing to switch
    "BlzUnitEnableAuras", "BlzResetUnitTalents",
  ]) {
    def(rt, name, () => JNULL);
  }
}
