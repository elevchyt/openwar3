import { lua, lauxlib, lualib, to_luastring, to_jsstring, type LuaState } from "fengari";
import type { Interpreter } from "../../jass/interpreter";
import type { HostFunction, JassArray, Runtime } from "../../jass/runtime";
import { rawcodeToInt } from "../../jass/lexer";
import { printToScreens } from "../../jass/natives/text";
import { asNum, asStr, jBool, jHandle, jInt, jReal, jStr, JNULL, type JassValue } from "../../jass/values";
import { LocalFlow, type Closure, type Proto, type Where } from "./localFlow";
import { installOs, matchEpoch } from "./osLib";
import { hasUserCode, preloadFileToLua } from "./preloadLua";

// Running a map whose triggers are LUA (docs/map-compatibility.md, step 6).
//
// A map saved by a 1.31+ World Editor may ship `war3map.lua` instead of `war3map.j`. The
// language is different; **the API is not**. Every name such a script calls is one of three
// things, and all three already exist in this engine:
//
//   * an engine NATIVE (`CreateUnit`, `TriggerAddAction`) — `Runtime.natives`;
//   * a BJ from the install's own `Scripts\blizzard.j` (`IsUnitAliveBJ`, `ForGroupBJ`,
//     `PolarProjectionBJ`) — a JASS function our interpreter already loaded and can run;
//   * a common.j CONSTANT or a blizzard.j global (`PLAYER_STATE_RESOURCE_GOLD`,
//     `bj_MAX_PLAYERS`) — `Runtime.globals`.
//
// So this is a FRONT END, not a second engine: one Lua state whose globals resolve into the
// running JASS runtime. Test of Faith Reborn calls `IsUnitAliveBJ` 381 times and `ForGroupBJ`
// 139 — the BJ layer is most of what a Lua map is made of, and routing to it is what makes
// this tractable at all.
//
// Five things are the whole of the design:
//
//  1. **Unknown globals resolve into the runtime.** `_G` gets an `__index` that looks up a
//     JASS global first (live, never cached — blizzard.j writes `bj_lastCreatedUnit` on
//     nearly every BJ call and a cached copy would be a lie the second time the script
//     looked) and then a callable, which IS cached back into `_G` so the second call is an
//     ordinary table hit. `__newindex` writes through to a JASS global that already exists,
//     so the two halves never hold two copies of one variable.
//     That metatable is OURS and the map must never see it: in the game `_G` has none, and
//     `getmetatable(_G)` answering a table is how a script's integrity guard tells a hooked
//     environment from the real one (`installMetatableDoors`).
//  2. **A handle is light userdata.** The same JS object per handle id, so Lua `==` is the
//     handle identity JASS `==` is, `type()` answers "userdata" as the real client does, and
//     a handle works as a table key. Nothing about the handle table itself changes.
//  3. **A Lua function handed to the engine becomes a named host function.**
//     `TriggerAddAction(t, Foo)` hands us a Lua function; it is registered in
//     `Runtime.hostFunctions` under a name and JASS gets a plain `code` value. Everything
//     downstream — trigger actions, boolexprs, timer handlers, `ForGroup` — is unchanged.
//  4. **A wait is a coroutine yield.** Every call into Lua runs inside a Lua coroutine, and
//     `TriggerSleepAction` / `PolledWait` yield it. The interpreter's thread protocol is a
//     generator yielding SECONDS, so the two nest exactly: `HostFunction.run` resumes the
//     coroutine, yields whatever it asked to sleep, and resumes it when the thread wakes.
//     That is a trigger ACTION; a wait in a timer callback or a condition never ends, as in
//     Reforged (fact 58 — `Interpreter.hostTimerG`, and `call` below).
//  5. **The map's own globals are published by NAME.** `config`, `main` and every
//     `Trig_*_Actions` become host functions the interpreter can call exactly as it calls a
//     JASS one — which is what makes the map start at all, and what lets blizzard.j's
//     `ExecuteFunc("…")` find a Lua trigger.
//
// **What is NOT supported, and says so:** a wait reached THROUGH a JASS BJ that Lua called.
// The bridge into the interpreter is an ordinary JS call, so Lua cannot yield across it
// ("attempt to yield across a JS-call boundary"), and such a call is abandoned exactly as a
// wait inside a JASS condition is. The two functions that matter — `TriggerSleepAction` and
// `PolledWait` — are intercepted HERE for that reason rather than routed to blizzard.j.
//
// **Safety.** A map is untrusted content the player downloaded. The state opens the standard
// libraries and then takes away every door out of the sandbox — `io`, `package`, `require`,
// `dofile`, `loadfile`, `collectgarbage`, `debug` — so a map script can compute and call the
// game API and do nothing else. That is Reforged's own list (Hive "Game & Editor — Facts
// Megathread", fact 2): it keeps `load` and four functions of `os`, and so do we — `load` for
// TEXT chunks only (a crafted binary chunk is the one way bytecode could break the VM's own
// invariants), and `os` answered off the game's clock (osLib.ts), so neither can tell two
// clients, or a match and its replay, apart.

/** The floor on a wait: "next tick", never "never". */
const MIN_WAIT = 0;

/** A coroutine that yields this many times without finishing is abandoned. */
const MAX_RESUMES = 100000;

/**
 * The CPU a map's Lua may spend in one go — from the moment the engine calls into it until it
 * returns or yields — counted in VM instructions.
 *
 * Reforged has NO such limit: a 20-second loop in a timer callback runs to the end with the
 * game frozen meanwhile (Hive "Game & Editor — Facts Megathread", fact 10, measured on Reforged
 * 3.0.x), so a map may legitimately do a long piece of work in one call and expect it finished.
 * It used to be 50 million here, which cut such a call off part-way — a different game, not a
 * slower one. It is a BILLION now, which no call a map means to finish comes near: a whole
 * map's `main()` is a few million, and fengari runs 5–45 million a second on the developer's
 * machine (table work at the low end, a bare loop at the high), so this is tens of seconds to
 * a few minutes of frozen game — Reforged's freeze, and then some.
 *
 * It is kept rather than removed, as the last net under `while true do end`: JASS has the same
 * kind of ceiling (`OP_LIMIT`, `MAX_CALL_DEPTH`), a map is untrusted content, and since the host
 * hands its map to everyone who joins, a script that never returns would otherwise hang every
 * machine in the room for good, with no way back short of killing the tab. Ours.
 */
export const LUA_INSTRUCTION_BUDGET = 1_000_000_000;
/** How often the count hook fires, in instructions. The budget is checked at this grain. */
const LUA_HOOK_STEP = 100_000;

/** The names this host answers ITSELF rather than routing into the runtime (see the note). */
const INTERCEPTED = new Set(["TriggerSleepAction", "PolledWait"]);
/** The registry key of the metatable the MAP set on `_G` (`installMetatableDoors`). In the
 *  registry and not in `_G`, where the map would find it. */
const GLOBALS_META = "ow3.globalsMeta";

/**
 * Globals that exist ONLY in Lua mode, because JASS has syntax for them and Lua has not.
 *
 * `FourCC` is the whole list and it is not optional: a JASS script writes a rawcode as the
 * literal `'hfoo'`, and a Lua one cannot, so every compiled Lua map converts its ids through
 * this instead — Test of Faith Reborn's `main()` calls it on its second line. It is written in
 * JS rather than in the prologue's Lua so it produces the SAME 32-bit value the lexer gives a
 * JASS literal, sign and all: a rawcode whose first byte is >= 0x80 is negative on the engine
 * side, and a Lua-side `>>` would have made it positive and never equal to anything.
 */
const LUA_ONLY = new Set(["FourCC"]);

/**
 * Engine calls whose "nothing" is a HANDLE in Lua rather than nil.
 *
 * In the game's VM an enum handle IS its integer, so `GetTriggerEventId()` outside an event —
 * a `TriggerExecute`, a timer callback — is the raw 0, which JASS reads as null (and that is
 * what the native answers here, natives/events.ts). Reforged's Lua wraps the same 0 as a handle
 * with id 0, not nil (Hive "Game & Editor — Facts Megathread", fact 14, measured on Reforged
 * 3.0.x), so a Lua map's `GetHandleId(GetTriggerEventId())` reads 0 instead of raising "bad
 * argument", and a nil check on it is false. Index 0 of the event enums is
 * `EVENT_GAME_VICTORY = ConvertGameEvent(0)` (common.j), which is exactly the handle the VM's
 * raw 0 would be compared against, so it is that interned constant.
 */
const NULL_AS_HANDLE: Readonly<Record<string, (rt: Runtime) => JassValue>> = {
  GetTriggerEventId: (rt) => rt.enumHandle("GameEvent", 0),
};

/**
 * What a Lua float that is NOT a number reaches the engine as. Reforged's Lua makes no NaN or
 * infinity at all — `0/0` is 1.0, `1/0` is 2^127, `100/0` is 0, `math.sqrt(-1)` is 0, and only
 * `math.huge` reads as inf (Hive "Game & Editor — Facts Megathread", fact 4, measured on
 * Reforged 3.0.x). The DIVISION is matched at the source: our fengari patch
 * (patches/fengari@0.1.5.patch, `luai_numdiv` in llimits.js) gives a division by zero exactly
 * those answers inside the script, so `0/0` reads 1.0 and `100/0` reads 0 to the map's own code
 * too. `math.sqrt` is matched at the source as well (`installSqrt`).
 *
 * What is left is a NaN or an infinity made some other way — `math.huge - math.huge`,
 * `math.huge * 0`, `math.huge` itself — and nothing that is not a number may reach a position,
 * a timer or a damage amount: a NaN poisons every comparison it meets and the sim along with
 * it. So at the ONE door every Lua value passes into the engine (`read`), a NaN becomes 1.0
 * (`0/0`'s answer) and an infinity ±2^127 (`1/0`'s). Inside the script `math.huge` stays inf,
 * as in Reforged; only on its way into the engine is it clamped.
 */
function finiteReal(n: number): number {
  if (Number.isFinite(n)) return n;
  if (Number.isNaN(n)) return LUA_NAN_AS;
  return n > 0 ? LUA_INF_AS : -LUA_INF_AS;
}
const LUA_NAN_AS = 1;
const LUA_INF_AS = 2 ** 127;

/** Base-library names a downloaded map has no business reaching. */
const SANDBOX_REMOVE = ["io", "package", "require", "dofile", "loadfile", "loadstring", "collectgarbage", "debug"];

export interface LuaMapScript {
  /** Run the map's chunk and publish its global functions. Throws the Lua error if it will
   *  not compile — the caller decides what a map with a broken script means. */
  load(source: string, chunkName: string): void;
  /** Did the chunk define a global function of this name? (`config`, `main`.) */
  hasFunction(name: string): boolean;
  /** How many of the map's own functions were published (diagnostics). */
  functionCount(): number;
  /** Drop the state and every host function it registered. */
  dispose(): void;
}

/** How many Lua calls up a script's place is told apart by (`Runtime.scriptPlace`): a map built
 *  in TypeScript makes every frame through the same one-line wrapper. Ours. */
const PLACE_DEPTH = 5;

/**
 * Put a Lua front end on a running interpreter. The interpreter must already have the
 * install's `common.j`, our compat prelude and `blizzard.j` loaded — that is what the
 * script's BJ calls and its constants resolve into.
 */
export function createLuaMapScript(
  interp: Interpreter,
  /** `instructionBudget`: the per-go ceiling, for a TEST that wants to see a runaway loop
   *  stopped without spending the real one (LUA_INSTRUCTION_BUDGET) to get there.
   *  `matchSeed`: the match's seed, which picks the date `os.time()` starts on (osLib.ts). */
  opts: { instructionBudget?: number; matchSeed?: number } = {},
): LuaMapScript {
  const rt: Runtime = interp.rt;
  const budget = opts.instructionBudget ?? LUA_INSTRUCTION_BUDGET;
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);

  // The budget (LUA_INSTRUCTION_BUDGET). A count hook on the main state is inherited by every
  // coroutine `lua_newthread` makes, so one hook covers all of it. The count restarts only at the
  // OUTERMOST entry: a Lua callback the engine runs while Lua is already running (a `ForGroup`
  // filter, say) is part of the same go, or a loop that calls one would never run out.
  //
  // Once the budget is gone the hook fires on EVERY instruction, not every STEP: Lua's own
  // `pcall` catches the error, and a loop round `pcall(spin)` would otherwise spend nearly all of
  // each step inside the protected call and never let the error out.
  let spent = 0;
  let depth = 0;
  let exhausted = false;
  /** Threads put on the every-instruction hook, to be put back on the STEP at the next go. */
  const tight = new Set<LuaState>();
  const hook = (S: LuaState): void => {
    if (!exhausted) {
      spent += LUA_HOOK_STEP;
      if (spent <= budget) return;
      exhausted = true;
    }
    if (!tight.has(S)) { tight.add(S); lua.lua_sethook(S, hook, lua.LUA_MASKCOUNT, 1); }
    lauxlib.luaL_error(S, to_luastring("script ran too long without waiting — stopped"));
  };
  lua.lua_sethook(L, hook, lua.LUA_MASKCOUNT, LUA_HOOK_STEP);
  /** Run `fn` as one go of Lua, on the budget. */
  const onBudget = <T>(fn: () => T): T => {
    if (depth++ === 0) {
      spent = 0;
      exhausted = false;
      for (const S of tight) lua.lua_sethook(S, hook, lua.LUA_MASKCOUNT, LUA_HOOK_STEP);
      tight.clear();
    }
    try {
      return fn();
    } finally {
      depth--;
    }
  };

  /** Handle boxes, interned per handle id — see note 2. */
  const handleBoxes = new Map<number, { h: number; ty: string }>();
  const boxOf = (h: number, ty: string): { h: number; ty: string } => {
    let box = handleBoxes.get(h);
    if (!box) { box = { h, ty }; handleBoxes.set(h, box); }
    return box;
  };

  /** Engine names this host has cached into `_G`. They are OURS, not the map's, and must
   *  never be published back as host functions — `IsUnitAliveBJ` registered as a host
   *  function that calls `IsUnitAliveBJ` is an infinite recursion. */
  const cachedEngineNames = new Set<string>();
  /** Names published out of the map's own globals, so `dispose` can take them back. */
  const published = new Set<string>();
  let nextAnonymous = 0;

  // --- values ------------------------------------------------------------------------

  /** Push a JASS value onto `S`. */
  const push = (S: LuaState, v: JassValue): void => {
    switch (v.k) {
      case "int": lua.lua_pushinteger(S, v.n); return;
      case "real": lua.lua_pushnumber(S, v.n); return;
      case "bool": lua.lua_pushboolean(S, v.b); return;
      case "string": lua.lua_pushstring(S, to_luastring(v.s)); return;
      case "handle": lua.lua_pushlightuserdata(S, boxOf(v.h, v.ty)); return;
      // A `code` going this way is a JASS function NAME. A Lua script never receives one in
      // practice (it passes its own functions in), so the readable name is the honest answer.
      case "code": lua.lua_pushstring(S, to_luastring(v.fn)); return;
      default: lua.lua_pushnil(S); return;
    }
  };

  /** One Lua stack slot as a JASS value. */
  const read = (S: LuaState, i: number): JassValue => {
    switch (lua.lua_type(S, i)) {
      case lua.LUA_TBOOLEAN:
        return jBool(lua.lua_toboolean(S, i));
      // Lua 5.3 keeps integers and floats apart, and so does JASS — `7/2` is 3 in one and 3.5
      // in the other. Carrying the distinction across rather than guessing is the whole reason
      // the value model has two numeric kinds (values.ts).
      case lua.LUA_TNUMBER:
        return lua.lua_isinteger(S, i) ? jInt(lua.lua_tointeger(S, i)) : jReal(finiteReal(lua.lua_tonumber(S, i)));
      // A World-Editor "TRIGSTR_nnn" key is resolved through war3map.wts on its way in, as a
      // JASS string literal is when it is evaluated (Interpreter.eval) — the editor writes the
      // same keys into war3map.lua, and nothing on the Lua side ever resolves them. Test of
      // Faith Reborn's opening `DisplayTimedTextToForce(…, "TRIGSTR_3257")` printed the key
      // where the real client prints "Welcome to Test of Faith Reborn v3.00!".
      case lua.LUA_TSTRING:
        return jStr(rt.resolveTrigStr(to_jsstring(lua.lua_tostring(S, i))));
      case lua.LUA_TLIGHTUSERDATA: {
        const box = lua.lua_touserdata(S, i) as { h: number; ty: string } | null;
        return box && typeof box.h === "number" ? jHandle(box.h, box.ty) : JNULL;
      }
      case lua.LUA_TFUNCTION:
        return { k: "code", fn: nameForFunction(S, i) };
      default:
        return JNULL;
    }
  };

  // --- Lua functions the engine can call ----------------------------------------------
  //
  // Identity lives in a Lua TABLE keyed by the function itself, so the same function handed
  // over twice is one host entry (a trigger action added twice is one action, and two `code`
  // values of the same function compare equal). The table also keeps every one of them alive.

  const FN_TABLE = "__ow3_fns";
  lua.lua_createtable(L, 0, 0);
  lua.lua_setglobal(L, to_luastring(FN_TABLE));
  cachedEngineNames.add(FN_TABLE);

  const ORIGINALS = "__ow3_engine";
  lua.lua_createtable(L, 0, 0);
  lua.lua_setglobal(L, to_luastring(ORIGINALS));
  cachedEngineNames.add(ORIGINALS);

  /** Has the map put a function of its own over the engine's `name` in `_G`? */
  function replaced(name: string): boolean {
    lua.lua_getglobal(L, to_luastring(ORIGINALS));
    lua.lua_getfield(L, -1, to_luastring(name));
    pushRawGlobal(L, name);
    const other = lua.lua_type(L, -2) === lua.LUA_TFUNCTION && !lua.lua_rawequal(L, -1, -2);
    lua.lua_pop(L, 3);
    return other;
  }

  /** `_G[name]` as the table holds it. The HOST's own look at the map's globals is raw: asked
   *  through the metatables, a name the map never defined would be put to the map's own
   *  `__index` (`installMetatableDoors`) as though the map had read it. */
  function pushRawGlobal(S: LuaState, name: string): void {
    lua.lua_pushglobaltable(S);
    lua.lua_pushstring(S, to_luastring(name));
    lua.lua_rawget(S, -2);
    lua.lua_remove(S, -2);
  }

  /** Register the function at `S[i]`, and answer the name the engine knows it by. */
  function nameForFunction(S: LuaState, i: number): string {
    lua.lua_getglobal(S, to_luastring(FN_TABLE));
    lua.lua_pushvalue(S, i < 0 ? i - 1 : i);
    lua.lua_rawget(S, -2);
    if (lua.lua_type(S, -1) === lua.LUA_TSTRING) {
      const known = to_jsstring(lua.lua_tostring(S, -1));
      lua.lua_pop(S, 2);
      return known;
    }
    lua.lua_pop(S, 1);
    const name = `lua@${nextAnonymous++}`;
    lua.lua_pushvalue(S, i < 0 ? i - 1 : i);
    lua.lua_pushstring(S, to_luastring(name));
    lua.lua_rawset(S, -3);
    // …and the reverse direction, so the call can find the function again by name.
    lua.lua_pushstring(S, to_luastring(name));
    lua.lua_pushvalue(S, i < 0 ? i - 2 : i);
    lua.lua_rawset(S, -3);
    lua.lua_pop(S, 1);
    rt.hostFunctions.set(name, hostFunctionFor(name));
    published.add(name);
    return name;
  }

  /** Put the function registered under `name` on `S`'s stack. False if it has gone. */
  function pushFunction(S: LuaState, name: string): boolean {
    lua.lua_getglobal(S, to_luastring(FN_TABLE));
    lua.lua_pushstring(S, to_luastring(name));
    lua.lua_rawget(S, -2);
    if (lua.lua_type(S, -1) !== lua.LUA_TFUNCTION) {
      lua.lua_pop(S, 2);
      return false;
    }
    // Leave only the function on the stack — drop the table underneath it.
    lua.lua_remove(S, -2);
    return true;
  }

  // --- who asked who is watching ----------------------------------------------------------
  // A Lua map is run once, as this machine, so what it draws because of who is watching is this
  // machine's player's alone (SeatScreens.hostAlone). Which calls those are is read off the code
  // (localFlow.ts); here is where the running ones stand.

  /** A call in progress: Lua's record of it, its function, and how far it has got. */
  interface Call { func: { value: Closure }; l_code: unknown[] | null; l_savedpc: number; l_base: number }
  const callAt = (S: LuaState, level: number): Call | null => {
    const ar = new lua.lua_Debug() as { i_ci: Call | null };
    return lua.lua_getstack(S, level, ar) ? ar.i_ci : null;
  };
  const flow = new LocalFlow((c) => {
    const str = c as { getstr?(): Uint8Array } | null;
    return typeof str?.getstr === "function" ? to_jsstring(str.getstr()) : null;
  });
  /** The states Lua is running in now, outermost first: a callback runs on one of its own. */
  const running: LuaState[] = [L];
  /** A value in a running call, as the code would fetch it: a local, an upvalue, a field of either. */
  const fetch = (S: LuaState, call: Call, at: Where): { value: unknown } | null => {
    if (at.k === "reg") return (S as { stack: ({ value: unknown } | undefined)[] }).stack[call.l_base + at.r] ?? null;
    if (at.k === "up") return (call.func.value.upvals[at.i] as { value: unknown } | undefined) ?? null;
    const of = fetch(S, call, at.of)?.value as { strong?: Map<unknown, unknown> } | null | undefined;
    if (!of?.strong) return null; // not a table
    lua.lua_pushnil(S); // a slot of our own to look it up through
    const slot = (S as { stack: { type: number; value: unknown }[]; top: number }).top - 1;
    const stack = (S as { stack: { type: number; value: unknown }[] }).stack;
    stack[slot].type = lua.LUA_TTABLE;
    stack[slot].value = of;
    lua.lua_pushstring(S, to_luastring(at.key));
    lua.lua_rawget(S, -2);
    const got = { value: stack[slot + 1].value };
    lua.lua_pop(S, 2);
    return got;
  };
  const noteAsker = (S: LuaState): void => {
    if (rt.screens.remote.size === 0) return;
    for (let level = 1; ; level++) { // 0 is the native itself
      const call = callAt(S, level);
      if (!call?.l_code) return;
      const pc = call.l_savedpc - 1;
      const passedOn = flow.ask(call.func.value, pc);
      // `if GetLocalPlayer() ~= p then Hide(panel) end` is not run here when p is us, and is on
      // every other machine: take it off theirs now. Should it be run after all, it is us it was
      // meant for, and `decidedHere` puts theirs back.
      for (const { on, off } of flow.guarded(call.func.value, "BlzFrameSetVisible", pc)) {
        const box = off ? (fetch(S, call, on)?.value as { h?: number } | null | undefined) : null;
        if (typeof box?.h === "number") rt.screens.hideElsewhere(rt, box.h);
      }
      if (!passedOn) return;
    }
  };
  rt.askerRunning = () => running.some((S) => {
    for (let level = 0; ; level++) {
      const call = callAt(S, level);
      if (!call) return false;
      if (call.l_code && flow.depends(call.func.value, call.l_savedpc - 1)) return true;
    }
  });
  // Where in the script we are, the calls that led here included: a loop over the players makes
  // each its panel at one and the same place (compat/frames.ts `privacy`).
  rt.scriptPlace = () => {
    const S = running[running.length - 1];
    let out = "";
    if (S) for (let level = 0, n = 0; n < PLACE_DEPTH; level++) {
      const call = callAt(S, level);
      if (!call) break;
      if (!call.l_code) continue;
      out += `${(call.func.value.p as Proto & { id: number }).id}:${call.l_savedpc};`;
      n++;
    }
    return out;
  };

  /** Drive a registered Lua function as a COROUTINE, yielding the seconds it asks to sleep. */
  function* runCoroutine(name: string, args: JassValue[]): Generator<number, JassValue, void> {
    const co = lua.lua_newthread(L);
    // `lua_newthread` left the thread on L's stack; ref it so a sleep cannot collect it, and
    // take the stack slot back.
    const threadRef = lauxlib.luaL_ref(L, lua.LUA_REGISTRYINDEX);
    try {
      if (!pushFunction(co, name)) {
        rt.warnOnce(name, "the Lua function is gone — call dropped");
        return JNULL;
      }
      for (const a of args) push(co, a);
      let nargs = args.length;
      for (let i = 0; i < MAX_RESUMES; i++) {
        running.push(co);
        let status: number;
        try {
          status = onBudget(() => lua.lua_resume(co, null, nargs));
        } finally {
          running.pop();
        }
        if (status === lua.LUA_YIELD) {
          const secs = lua.lua_gettop(co) ? Math.max(MIN_WAIT, lua.lua_tonumber(co, -1)) : MIN_WAIT;
          lua.lua_settop(co, 0);
          nargs = 0;
          yield secs;
          continue;
        }
        if (status !== lua.LUA_OK) {
          rt.warnOnce(name, `Lua error: ${lua.lua_gettop(co) ? to_jsstring(lua.lua_tostring(co, -1)) : "?"}`);
          return JNULL;
        }
        return lua.lua_gettop(co) ? read(co, -1) : JNULL;
      }
      rt.warnOnce(name, `did not finish in ${MAX_RESUMES} resumes — abandoned`);
      return JNULL;
    } finally {
      lauxlib.luaL_unref(L, lua.LUA_REGISTRYINDEX, threadRef);
    }
  }

  function hostFunctionFor(name: string): HostFunction {
    return {
      // The synchronous door: a condition, a boolexpr filter, an enum callback. A wait here
      // never ends — nothing after it runs, which is what Reforged does with a wait in a trigger
      // CONDITION (Hive "Game & Editor — Facts Megathread", fact 58). The coroutine is closed
      // rather than left suspended, so `runCoroutine` gives its Lua thread back to the registry.
      call(args: JassValue[]): JassValue {
        const gen = runCoroutine(name, args);
        const first = gen.next();
        if (first.done) return first.value;
        gen.return(JNULL);
        rt.warnOnce(name, "wait outside a trigger action — the rest never runs (as in Reforged)");
        return JNULL;
      },
      run(args: JassValue[]) {
        return runCoroutine(name, args);
      },
    };
  }

  // --- the globals bridge ---------------------------------------------------------------

  /** A closure that calls the engine function `name` with whatever Lua passed. */
  const pushEngineClosure = (S: LuaState, name: string): void => {
    lua.lua_pushjsfunction(S, (C: LuaState) => {
      const n = lua.lua_gettop(C);
      const args: JassValue[] = [];
      for (let i = 1; i <= n; i++) args.push(read(C, i));
      // JASS cannot call a native with too few arguments and Lua can: what is left out is nil,
      // which every native reads as 0, false or null. Short, the native met `undefined` and threw,
      // so the call did nothing: Kobold Kingdom's `SetHeroLevel(unit, lvl)` left its level-45 hero
      // at level 1 (a BJ's own parameters are filled by `callUserG` already).
      for (let i = args.length, all = rt.nativeArity.get(name) ?? 0; i < all; i++) args.push(JNULL);
      let out: JassValue;
      if (name === "GetLocalPlayer") noteAsker(C);
      try {
        // `adoptWaits`: a BJ that sleeps is handed to the scheduler rather than abandoned,
        // which is the same answer the JASS side gives a wait it cannot park inline.
        // …and `engineOnly`, since this closure IS the engine's function: a map that replaced
        // `MarkGameStarted` with a wrapper calls this to run the original, not itself again.
        out = interp.callFunction(name, args, true, true);
      } catch (err) {
        rt.warnOnce(name, `threw from Lua: ${(err as Error).message}`);
        out = JNULL;
      }
      if (out.k === "null") out = NULL_AS_HANDLE[name]?.(rt) ?? out;
      push(C, out);
      return 1;
    });
  };

  /**
   * A blizzard.j (or common.j) ARRAY global as a Lua table. In Reforged, blizzard.j is itself
   * compiled to Lua, so `bj_FORCE_PLAYER` is an ordinary table a map indexes —
   * `ForceAddPlayer(bj_FORCE_PLAYER[i], …)` — while here the array lives in the JASS runtime
   * (`Runtime.globalArrays`) and the globals bridge used to read only SCALARS, answering nil
   * for every array: W3Champions' Legion TD 11.4 died in its first second on
   * "attempt to index a nil value" doing exactly that. The table holds nothing itself; reads
   * and writes go straight through to the one JassArray, so blizzard.j's own functions and the
   * map see the same slots (a write coerces to the element type as a JASS `set` does). An
   * index is truncated to an integer, as JASS has no other kind.
   */
  const pushArrayProxy = (S: LuaState, arr: JassArray): void => {
    const slot = (C: LuaState): number => Math.trunc(asNum(read(C, 2)));
    lua.lua_createtable(S, 0, 0);
    lua.lua_createtable(S, 0, 2);
    lua.lua_pushjsfunction(S, (C: LuaState) => { push(C, arr.get(slot(C))); return 1; });
    lua.lua_setfield(S, -2, to_luastring("__index"));
    lua.lua_pushjsfunction(S, (C: LuaState) => { arr.set(slot(C), read(C, 3)); return 0; });
    lua.lua_setfield(S, -2, to_luastring("__newindex"));
    lua.lua_setmetatable(S, -2);
  };

  /** `FourCC("hfoo")` — a rawcode as the integer a JASS literal would have been. */
  const pushFourCC = (S: LuaState): void => {
    lua.lua_pushjsfunction(S, (C: LuaState) => {
      const code = lua.lua_gettop(C) ? asStr(read(C, 1)) : "";
      lua.lua_pushinteger(C, rawcodeToInt(code) | 0);
      return 1;
    });
  };

  /** `TriggerSleepAction` / `PolledWait` — yield the coroutine instead of calling blizzard.j. */
  const pushWaitClosure = (S: LuaState): void => {
    lua.lua_pushjsfunction(S, (C: LuaState) => {
      const secs = lua.lua_gettop(C) ? Math.max(MIN_WAIT, asNum(read(C, 1))) : MIN_WAIT;
      lua.lua_settop(C, 0);
      // Nowhere to yield TO: the chunk's own top level, or a callback reached THROUGH a JASS
      // BJ (Lua cannot yield across a JS call). Say so once and carry on rather than raising
      // a Lua error, which at load time would take the whole map's script down with it.
      if (!lua.lua_isyieldable(C)) {
        rt.warnOnce("TriggerSleepAction", "wait with no coroutine to park — carried on without sleeping");
        return 0;
      }
      lua.lua_pushnumber(C, secs);
      return lua.lua_yield(C, 1);
    });
  };

  installGlobalsBridge();
  installMetatableDoors();
  installRawget();
  installPrint();
  installRandom();
  installOs(L, () => rt.gameTime, matchEpoch(opts.matchSeed));
  installSqrt();
  installResume();

  /** Whether `key` is a name of the engine's — one `pushEngineName` answers with something. */
  function engineHas(key: string): boolean {
    return rt.globals.has(key) || rt.globalArrays.has(key) || INTERCEPTED.has(key) || LUA_ONLY.has(key)
      || rt.natives.has(key) || rt.functions.has(key) || rt.nativeReturns.has(key);
  }

  /** Push what the running JASS runtime has under `key`, nil if nothing. */
  function pushEngineName(S: LuaState, key: string): void {
    // A JASS GLOBAL is read LIVE and never cached (see note 1).
    const g = rt.globals.get(key);
    if (g !== undefined) { push(S, g); return; }
    // A JASS ARRAY global is a table whose slots ARE the array's (see `pushArrayProxy`).
    const arr = rt.globalArrays.get(key);
    if (arr !== undefined) { pushArrayProxy(S, arr); cacheGlobal(S, key); return; }
    if (INTERCEPTED.has(key)) { pushWaitClosure(S); cacheGlobal(S, key); return; }
    if (LUA_ONLY.has(key)) { pushFourCC(S); cacheGlobal(S, key); return; }
    // A name the runtime knows how to call: a native, a blizzard.j function, or a native
    // declared in common.j we have not written yet (which answers its typed default and
    // logs once, exactly as it does for a JASS map).
    if (rt.natives.has(key) || rt.functions.has(key) || rt.nativeReturns.has(key)) {
      pushEngineClosure(S, key);
      cacheGlobal(S, key);
      return;
    }
    lua.lua_pushnil(S);
  }

  /**
   * `coroutine.resume` and `coroutine.wrap`, so that `running` knows of a coroutine the MAP made:
   * Lua keeps no record of which one resumed which. TypeScriptToLua turns every `async` function
   * into one, and Risk Europe's whole match is inside — where a panel shown to one player looked
   * like one shown to everybody, since nobody asked anything in the call that resumed it.
   */
  function installResume(): void {
    lua.lua_getglobal(L, to_luastring("coroutine"));
    lua.lua_getfield(L, -1, to_luastring("resume"));
    lua.lua_pushjsclosure(L, (C: LuaState) => {
      const co = lua.lua_type(C, 1) === lua.LUA_TTHREAD ? lua.lua_tothread(C, 1) : null;
      const n = lua.lua_gettop(C);
      lua.lua_pushvalue(C, lua.lua_upvalueindex(1));
      lua.lua_insert(C, 1);
      if (co) running.push(co);
      try {
        lua.lua_call(C, n, lua.LUA_MULTRET);
      } finally {
        if (co) running.pop();
      }
      return lua.lua_gettop(C);
    }, 1);
    lua.lua_setfield(L, -2, to_luastring("resume"));
    lua.lua_pop(L, 1);
    const wrap = `local create, resume = coroutine.create, coroutine.resume
      local function pass(ok, ...) if ok then return ... end error((...), 0) end
      coroutine.wrap = function(f) local co = create(f) return function(...) return pass(resume(co, ...)) end end`;
    const bytes = to_luastring(wrap);
    if (lauxlib.luaL_loadbuffer(L, bytes, bytes.length, to_luastring("=coroutine")) === lua.LUA_OK) lua.lua_call(L, 0, 0);
  }

  function installGlobalsBridge(): void {
    lua.lua_pushglobaltable(L);
    lua.lua_createtable(L, 0, 2);

    lua.lua_pushstring(L, to_luastring("__index"));
    lua.lua_pushjsfunction(L, (S: LuaState) => {
      // Only a NAME can be the engine's (and `lua_tostring` would rewrite a number key in place).
      if (lua.lua_type(S, 2) === lua.LUA_TSTRING) pushEngineName(S, to_jsstring(lua.lua_tostring(S, 2)));
      else lua.lua_pushnil(S);
      // Nothing of the engine's: the `__index` of the metatable the MAP gave `_G`, if it gave
      // one (`installMetatableDoors`) — after the engine's names, which in the game are raw
      // entries of `_G` and so never reach a metatable at all.
      if (lua.lua_type(S, -1) !== lua.LUA_TNIL || !pushScriptMeta(S)) return 1;
      lua.lua_pushstring(S, to_luastring("__index"));
      lua.lua_rawget(S, -2);
      const kind = lua.lua_type(S, -1);
      if (kind === lua.LUA_TNIL) return 1;
      lua.lua_pushvalue(S, kind === lua.LUA_TFUNCTION ? 1 : 2);
      if (kind === lua.LUA_TFUNCTION) {
        lua.lua_pushvalue(S, 2);
        lua.lua_call(S, 2, 1);
      } else lua.lua_gettable(S, -2);
      return 1;
    });
    lua.lua_settable(L, -3);

    lua.lua_pushstring(L, to_luastring("__newindex"));
    lua.lua_pushjsfunction(L, (S: LuaState) => {
      const key = lua.lua_type(S, 2) === lua.LUA_TSTRING ? to_jsstring(lua.lua_tostring(S, 2)) : null;
      // Write THROUGH to a JASS global that already exists, so the map's Lua and the
      // install's blizzard.j never hold two copies of one variable. `__newindex` fires only
      // for a key absent from `_G`, and this branch never adds one — so every later write
      // comes back here too.
      if (key !== null && rt.globals.has(key)) { rt.assignGlobal(key, read(S, 3)); return 0; }
      // The map's own `__newindex` hears of a key that is NEW — which a name of the engine's
      // is not: in the game it is already a raw entry, and writing over it calls nothing.
      if (!(key !== null && engineHas(key)) && pushScriptMeta(S)) {
        lua.lua_pushstring(S, to_luastring("__newindex"));
        lua.lua_rawget(S, -2);
        const kind = lua.lua_type(S, -1);
        if (kind === lua.LUA_TFUNCTION) {
          lua.lua_pushvalue(S, 1);
          lua.lua_pushvalue(S, 2);
          lua.lua_pushvalue(S, 3);
          lua.lua_call(S, 3, 0);
          return 0;
        }
        if (kind !== lua.LUA_TNIL) {
          lua.lua_pushvalue(S, 2);
          lua.lua_pushvalue(S, 3);
          lua.lua_settable(S, -3);
          return 0;
        }
        lua.lua_pop(S, 2);
      }
      lua.lua_pushvalue(S, 2);
      lua.lua_pushvalue(S, 3);
      lua.lua_rawset(S, 1);
      return 0;
    });
    lua.lua_settable(L, -3);

    lua.lua_setmetatable(L, -2);
    lua.lua_pop(L, 1);
  }

  /** The metatable the MAP gave `_G` on `S`'s stack — false, and nothing pushed, if it gave none. */
  function pushScriptMeta(S: LuaState): boolean {
    lua.lua_getfield(S, lua.LUA_REGISTRYINDEX, to_luastring(GLOBALS_META));
    if (lua.lua_type(S, -1) === lua.LUA_TTABLE) return true;
    lua.lua_pop(S, 1);
    return false;
  }

  /**
   * `getmetatable(_G)` and `setmetatable(_G, …)` answer for the MAP's metatable, never ours.
   * In the game `_G` has no metatable — natives and blizzard.j are raw entries — while here they
   * are resolved by one (`installGlobalsBridge`), and a script can tell: Legion TD 11.5's
   * obfuscated blob snapshots `getmetatable(_G)` with every global function it expects, checks
   * them again four seconds in, and on a table where the game has nil it syncs a kill switch
   * that calls `EndGame` for every player — the map "crashed" at its mode picker. So ours is
   * unseen and stays where it is, and one the map sets is kept beside it (the registry's
   * `GLOBALS_META`): `getmetatable` hands that one back, and the bridge asks its `__index` /
   * `__newindex` after the engine's own names. A guard that traps new globals that way works as
   * it does in the game; replacing ours outright would have cut every native off.
   */
  function installMetatableDoors(): void {
    const isGlobals = (S: LuaState): boolean => {
      if (lua.lua_type(S, 1) !== lua.LUA_TTABLE) return false;
      lua.lua_pushglobaltable(S);
      const same = lua.lua_rawequal(S, 1, -1);
      lua.lua_pop(S, 1);
      return same;
    };
    /** Any other object: the library's own function (upvalue 1), untouched. */
    const original = (S: LuaState): number => {
      const n = lua.lua_gettop(S);
      lua.lua_pushvalue(S, lua.lua_upvalueindex(1));
      lua.lua_insert(S, 1);
      lua.lua_call(S, n, lua.LUA_MULTRET);
      return lua.lua_gettop(S);
    };
    /** The map's metatable's `__metatable` field on the stack — false, and nothing pushed, if unset. */
    const pushProtection = (S: LuaState): boolean => {
      lua.lua_pushstring(S, to_luastring("__metatable"));
      lua.lua_rawget(S, -2);
      if (lua.lua_type(S, -1) !== lua.LUA_TNIL) return true;
      lua.lua_pop(S, 1);
      return false;
    };

    lua.lua_getglobal(L, to_luastring("getmetatable"));
    lua.lua_pushjsclosure(L, (S: LuaState) => {
      if (!isGlobals(S)) return original(S);
      if (!pushScriptMeta(S)) lua.lua_pushnil(S);
      else pushProtection(S); // Lua's own rule: a `__metatable` field is what is handed back
      return 1;
    }, 1);
    lua.lua_setglobal(L, to_luastring("getmetatable"));

    lua.lua_getglobal(L, to_luastring("setmetatable"));
    lua.lua_pushjsclosure(L, (S: LuaState) => {
      if (!isGlobals(S)) return original(S);
      const kind = lua.lua_type(S, 2);
      if (kind !== lua.LUA_TNIL && kind !== lua.LUA_TTABLE) return lauxlib.luaL_argerror(S, 2, to_luastring("nil or table expected"));
      if (pushScriptMeta(S) && pushProtection(S)) return lauxlib.luaL_error(S, to_luastring("cannot change a protected metatable"));
      lua.lua_settop(S, 2);
      lua.lua_setfield(S, lua.LUA_REGISTRYINDEX, to_luastring(GLOBALS_META));
      return 1; // `_G`, as `setmetatable` answers its first argument
    }, 1);
    lua.lua_setglobal(L, to_luastring("setmetatable"));
  }

  /**
   * `rawget(_G, name)` sees the engine's names. In the game the natives and the whole of
   * blizzard.j ARE raw entries of `_G` — blizzard.j is compiled into the same Lua state — while
   * here they are resolved on first touch by a metatable `rawget` is defined to skip. Bribe's
   * Total Initialization, the standard start-up library of Lua maps, hooks `MarkGameStarted`
   * that way; told there was no such function it took the game for already started and threw its
   * own API away mid-script, so W3Champions' Risk Europe loaded nothing at all.
   */
  function installRawget(): void {
    lua.lua_pushjsfunction(L, (S: LuaState) => {
      lauxlib.luaL_checktype(S, 1, lua.LUA_TTABLE);
      lauxlib.luaL_checkany(S, 2);
      lua.lua_settop(S, 2);
      lua.lua_pushglobaltable(S);
      const global = lua.lua_rawequal(S, 1, 3) && lua.lua_type(S, 2) === lua.LUA_TSTRING;
      lua.lua_settop(S, 2);
      const key = global ? to_jsstring(lua.lua_tostring(S, 2)) : "";
      lua.lua_rawget(S, 1);
      if (global && lua.lua_type(S, -1) === lua.LUA_TNIL) pushEngineName(S, key);
      return 1;
    });
    lua.lua_setglobal(L, to_luastring("rawget"));
    cachedEngineNames.add("rawget");
  }

  /** Copy the value on top of `S` into `_G[key]` (leaving it on the stack), and into ORIGINALS,
   *  which is what tells a name the map has since put its own function over (`replaced`). */
  function cacheGlobal(S: LuaState, key: string): void {
    cachedEngineNames.add(key);
    lua.lua_getglobal(S, to_luastring(ORIGINALS));
    lua.lua_pushvalue(S, -2);
    lua.lua_setfield(S, -2, to_luastring(key));
    lua.lua_pop(S, 1);
    lua.lua_pushglobaltable(S);
    lua.lua_pushstring(S, to_luastring(key));
    lua.lua_pushvalue(S, -3);
    lua.lua_rawset(S, -3);
    lua.lua_pop(S, 1);
  }

  /** The map's own `print` — on the players' screens (`printToScreens`), and into the console the
   *  rest of the engine logs to, prefixed so a line from a map is never mistaken for one of ours.
   *  `print` is already in `_G` from
   *  `openlibs`, so the globals metatable never sees it; it is replaced outright. */
  function installPrint(): void {
    lua.lua_pushjsfunction(L, (S: LuaState) => {
      const parts: string[] = [];
      for (let i = 1, n = lua.lua_gettop(S); i <= n; i++) parts.push(asStr(read(S, i)));
      const line = parts.join("\t");
      console.info(`[lua] ${line}`);
      printToScreens(rt, line);
      return 0;
    });
    lua.lua_setglobal(L, to_luastring("print"));
    cachedEngineNames.add("print");
  }

  /** `math.sqrt` of a negative number is 0, not NaN — Reforged's answer (Hive "Game & Editor —
   *  Facts Megathread", fact 4), and the same rule as JASS's `SquareRoot(x <= 0) = 0`. The
   *  approximation Reforged's square root makes above zero is NOT matched (issue #438). */
  function installSqrt(): void {
    lua.lua_getglobal(L, to_luastring("math"));
    lua.lua_pushjsfunction(L, (S: LuaState) => {
      const x = lauxlib.luaL_checknumber(S, 1);
      lua.lua_pushnumber(S, x < 0 ? 0 : Math.sqrt(x));
      return 1;
    });
    lua.lua_setfield(L, -2, to_luastring("sqrt"));
    lua.lua_pop(L, 1);
  }

  /**
   * `math.random` / `math.randomseed` on the GAME's stream — the one `GetRandomInt`,
   * `GetRandomReal` and `SetRandomSeed` use (`Runtime.random`), not a generator of Lua's own.
   * In Reforged that is what they are: after `SetRandomSeed(42)` `math.random` rolls the same
   * numbers `GetRandomInt` would, and `math.randomseed` re-seeds the game's generator (Hive "Game
   * & Editor — Facts Megathread", fact 7, measured on Reforged 3.0.x). Two streams meant a map
   * mixing the two calls could not reproduce a roll, and a cinematic's `SetRandomSeed(0)` left
   * every Lua roll inside it free.
   *
   * It is also how they stay LOCKSTEP: the game's stream starts from the match's seed and its
   * position is a field the runtime owns (docs/save-games.md), so every client and a replay
   * roll the same. fengari's own `math.random` drew from `Math.random()` until the first
   * `randomseed`, which is why the prologue used to seed it from a constant.
   *
   * The draws are `GetRandomInt`'s and `GetRandomReal`'s exactly (natives/index.ts), so
   * `math.random(m, n)` IS `GetRandomInt(m, n)` and `math.random()` IS `GetRandomReal(0, 1)`.
   *
   * And so are the BOUNDS: a real is cut to an integer, as every native cuts one, where Lua 5.3
   * raises "number has no integer representation". No source
   * states it; a published map proves it. Kobold Kingdom v2.0 rolls every block of a dig between
   * `scale*100` and `scale*110` with scales of 0.85 and 0.94 (93.5, 103.4), and loot between
   * `level^0.90` and `level^1.05`: under the strict contract three of its five dig sites never
   * finished loading.
   *
   * Nor is an interval the wrong way round Lua's "interval is empty": it is GetRandomInt's roll
   * (`Runtime.randomInt`). The same map proves that too. It places the hall of a Gold Rush at
   * `math.random(0-360)`, a slip for `(0, 360)`, before the mine, the towers and the workers, so
   * with the error raised the dig stood empty at 0/200. Two of its spells and shrines have the
   * same slip (`0.360`, `1-2`). A third argument is still Lua's own error.
   */
  function installRandom(): void {
    lua.lua_getglobal(L, to_luastring("math"));
    lua.lua_pushjsfunction(L, (S: LuaState) => {
      const n = lua.lua_gettop(S);
      if (n === 0) { lua.lua_pushnumber(S, rt.random()); return 1; }
      if (n > 2) return lauxlib.luaL_error(S, to_luastring("wrong number of arguments"));
      const bound = (i: number): number => Math.trunc(finiteReal(lauxlib.luaL_checknumber(S, i))) | 0;
      const hi = bound(n);
      lua.lua_pushinteger(S, rt.randomInt(n === 1 ? 1 : bound(1), hi));
      return 1;
    });
    lua.lua_setfield(L, -2, to_luastring("random"));
    lua.lua_pushjsfunction(L, (S: LuaState) => {
      // Lua 5.3 truncates the number to an integer seed; SetRandomSeed takes an integer.
      rt.setRandomSeed(Math.trunc(lauxlib.luaL_checknumber(S, 1)));
      return 0;
    });
    lua.lua_setfield(L, -2, to_luastring("randomseed"));
    lua.lua_pop(L, 1);
  }

  // --- the prologue Blizzard's own Lua backend provides ---------------------------------

  function run(source: string, chunkName: string): void {
    const bytes = to_luastring(source);
    if (lauxlib.luaL_loadbuffer(L, bytes, null, to_luastring(`@${chunkName}`)) !== lua.LUA_OK) {
      const msg = lua.lua_gettop(L) ? to_jsstring(lua.lua_tostring(L, -1)) : "load failed";
      lua.lua_pop(L, 1);
      throw new Error(`${chunkName}: ${msg}`);
    }
    if (onBudget(() => lua.lua_pcall(L, 0, 0, 0)) !== lua.LUA_OK) {
      const msg = lua.lua_gettop(L) ? to_jsstring(lua.lua_tostring(L, -1)) : "run failed";
      lua.lua_pop(L, 1);
      throw new Error(`${chunkName}: ${msg}`);
    }
  }

  // `__jarray` is the one piece of the prologue a compiled map cannot do without: a JASS array
  // in Lua mode is a table that reads its TYPE'S DEFAULT at an index nobody has written, which
  // is what makes `udg_Count[7] + 1` work on a fresh array. Test of Faith Reborn calls it 390
  // times, once per array its triggers declare.
  run(`
    function __jarray(default_)
      return setmetatable({}, { __index = function() return default_ end })
    end
    -- A downloaded map is untrusted content: take the doors out of the sandbox away.
    ${SANDBOX_REMOVE.map((n) => `${n} = nil`).join("\n    ")}
    -- load stays, for TEXT only: whatever mode the map asks for, "b" is struck out of it, so
    -- a binary chunk is refused with Lua's own "attempt to load a binary chunk" message. The
    -- environment still defaults to this (sandboxed) global table; an explicit 4th argument,
    -- nil included, is passed on as given, since Lua tells "none" from nil there.
    do
      local rawload, select, type = load, select, type
      load = function(chunk, chunkname, mode, ...)
        mode = type(mode) == "string" and (mode:gsub("b", "")) or "t"
        if select("#", ...) > 0 then return rawload(chunk, chunkname, mode, (...)) end
        return rawload(chunk, chunkname, mode)
      end
    end
  `, "openwar3-lua-prologue");

  /** The global FUNCTION names defined right now, as a set. */
  function globalFunctionNames(): string[] {
    const src = `
      local names = {}
      for k, v in pairs(_G) do
        if type(v) == 'function' and type(k) == 'string' then names[#names + 1] = k end
      end
      table.sort(names)
      return table.concat(names, '\\n')
    `;
    if (lauxlib.luaL_loadbuffer(L, to_luastring(src), null, to_luastring("@openwar3-lua-globals")) !== lua.LUA_OK) {
      lua.lua_pop(L, 1);
      return [];
    }
    if (onBudget(() => lua.lua_pcall(L, 0, 1, 0)) !== lua.LUA_OK) { lua.lua_pop(L, 1); return []; }
    const list = lua.lua_gettop(L) ? to_jsstring(lua.lua_tostring(L, -1)) : "";
    lua.lua_pop(L, 1);
    return list ? list.split("\n") : [];
  }

  const before = new Set(globalFunctionNames());

  rt.runLuaPreload = (path, text) => {
    if (!hasUserCode(text)) return false;
    try {
      run(preloadFileToLua(text), path);
    } catch (err) {
      rt.warnOnce(`Preloader:${path}`, `could not run ${path}: ${(err as Error).message}`);
    }
    return true;
  };

  return {
    load(source: string, chunkName: string): void {
      run(source, chunkName);
      for (const name of rt.recordOnlySpawnFns) scopeRecordOnly(name);
      // Publish the chunk's OWN global functions under their real names, so the interpreter
      // calls `config` and `main` exactly as it calls a JASS map's (see note 5). Anything that
      // was a global before the chunk ran is the standard library or one of our own cached
      // closures, and is left alone — publishing a cached `IsUnitAliveBJ` would make a host
      // function that calls itself.
      for (const name of globalFunctionNames()) {
        if (before.has(name) || rt.natives.has(name)) continue;
        // …unless the map wrapped it: then blizzard.j's own calls must find the wrapper, as they
        // do in the game, where `MarkGameStarted` is one global the two share.
        if (cachedEngineNames.has(name) && !replaced(name)) continue;
        lua.lua_getglobal(L, to_luastring(name));
        nameForFunctionNamed(name);
      }
    },
    hasFunction(name: string): boolean {
      return published.has(name);
    },
    functionCount(): number {
      return published.size;
    },
    dispose(): void {
      for (const name of published) rt.hostFunctions.delete(name);
      published.clear();
      handleBoxes.clear();
      rt.runLuaPreload = null;
    },
  };

  /**
   * Put the RECORD-ONLY scope round one of the chunk's own functions — `CreateAllUnits`, whose
   * `CreateUnit` rows describe units the engine has ALREADY placed from war3mapUnits.doo
   * (`Runtime.recordOnlySpawnFns`). The JASS interpreter scopes `Runtime.spawnDepth` round the
   * call itself (interpreter.ts `callUserG`), but a Lua map's `main` calls a LUA function the
   * interpreter never enters, so without this every pre-placed unit a Lua map's script makes
   * stood on the map TWICE: the four ATR maps each had two Mercenary Camps at every camp, with
   * two shelves stocked by the map's triggers. The wrapper is a JS function, so the function
   * cannot wait inside it — nor does `CreateAllUnits` ever wait. Asked at CALL time, as the
   * JASS side asks, so a map with no placed units (jass/index.ts) spawns them for real.
   */
  function scopeRecordOnly(name: string): void {
    pushRawGlobal(L, name);
    if (lua.lua_type(L, -1) !== lua.LUA_TFUNCTION) {
      lua.lua_pop(L, 1);
      return;
    }
    const ref = lauxlib.luaL_ref(L, lua.LUA_REGISTRYINDEX); // pops the original
    lua.lua_pushjsfunction(L, (C: LuaState) => {
      const n = lua.lua_gettop(C);
      lua.lua_rawgeti(C, lua.LUA_REGISTRYINDEX, ref);
      lua.lua_insert(C, 1);
      const scoped = rt.recordOnlySpawnFns.has(name);
      if (scoped) rt.spawnDepth++;
      let status: number;
      try {
        status = lua.lua_pcall(C, n, lua.LUA_MULTRET, 0);
      } finally {
        if (scoped) rt.spawnDepth--;
      }
      if (status !== lua.LUA_OK) {
        rt.warnOnce(name, `Lua error: ${lua.lua_gettop(C) ? to_jsstring(lua.lua_tostring(C, -1)) : "?"}`);
        return 0;
      }
      return lua.lua_gettop(C);
    });
    lua.lua_setglobal(L, to_luastring(name));
  }

  /** Register the function on top of the stack under a REAL name (pops it). */
  function nameForFunctionNamed(name: string): void {
    lua.lua_getglobal(L, to_luastring(FN_TABLE));
    lua.lua_pushstring(L, to_luastring(name));
    lua.lua_pushvalue(L, -3);
    lua.lua_rawset(L, -3);
    lua.lua_pushvalue(L, -2);
    lua.lua_pushstring(L, to_luastring(name));
    lua.lua_rawset(L, -3);
    lua.lua_pop(L, 2);
    rt.hostFunctions.set(name, hostFunctionFor(name));
    published.add(name);
  }
}
