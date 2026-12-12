// PRELOAD FILES — what every "-save / -load" map keeps a player's progress in (issue #448).
//
//   native Preload          takes string filename returns nothing
//   native PreloadStart / PreloadRefresh / PreloadEndEx   takes nothing returns nothing
//   native PreloadEnd       takes real timeout returns nothing
//   native PreloadGenClear / PreloadGenStart              takes nothing returns nothing
//   native PreloadGenEnd    takes string filename returns nothing
//   native Preloader        takes string filename returns nothing
//
// The natives exist so a map can name the art it is about to want (`Preload("…mdx")`), and
// record a list of it (`PreloadGenStart` … `PreloadGenEnd(file)`) that a later load runs back
// (`Preloader(file)`). The file `PreloadGenEnd` writes is JASS — a `PreloadFiles` function with
// one `call Preload( "<string>" )` line per buffered string — and the string goes in UNESCAPED.
// That is the whole trick every codeless save system stands on: a string like
//
//     ")\ncall BlzSetAbilityTooltip('Agyv', "<code>", 0)\n//
//
// closes the Preload call, puts a native call of the map's choosing on a line of its own, and
// comments out the rest; `Preloader` then runs it, and the map reads its code back off the
// tooltip. So the file is written exactly that way and run exactly that way.
//
// What the engine does around it, from the Hive "Game & Editor — Facts Megathread" (facts 63–65,
// measured with a probe on Reforged 3.0.x, the behaviour we lift every version to):
//   · `Preloader` reads a path from disk only ONCE per game: rewrite the file and load it again
//     and the OLD content runs (the engine side keeps that cache — game/preloadFiles.ts);
//   · each `Preload` string is cut at PRELOAD_MAX_BYTES (259) bytes;
//   · `.txt` and `.pld` read back through `Preloader`; `.dat` and `.json` (anything else) do not —
//     they are written all the same;
//   · nothing deletes a file.
// A preload file runs with the engine's NATIVES and nothing else: no blizzard.j function and
// none of the map's own (which is why every save system injects a native call). It is run that
// way here — its own functions, swapped in for the length of the call (`runPreloadFile`).
//
// Where the files live, the sandbox around a map's path, replays and LAN: game/preloadFiles.ts.
// One rule is the script's, so it is here: the files are THIS machine's. A host that evaluates a
// `GetLocalPlayer` block for another seat (Runtime.forAudience) does not read that player's save
// off its own disk, nor write that player's save onto it — those passes answer "no file" and
// write nothing.

import { parseJass } from "../parser";
import type { NativeCtx, Runtime } from "../runtime";
import { asStr, JNULL, type JassValue } from "../values";

type NativeFn = (ctx: NativeCtx, args: JassValue[]) => JassValue;
const def = (rt: Runtime, name: string, fn: NativeFn): void => void rt.natives.set(name, fn);

/** The longest string one `Preload` keeps, in UTF-8 bytes (fact 63). */
export const PRELOAD_MAX_BYTES = 259;
/** The names `Preloader` will read back (fact 63) — lower-case extensions. */
const READABLE = [".txt", ".pld"];

const utf8 = new TextEncoder();
/** `s` cut to `max` UTF-8 bytes, backed off to a whole character. */
function cutBytes(s: string, max: number): string {
  if (s.length * 3 <= max) return s; // a UTF-16 unit is at most 3 UTF-8 bytes
  const bytes = utf8.encode(s);
  if (bytes.length <= max) return s;
  let end = max;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return new TextDecoder().decode(bytes.subarray(0, end));
}

/** This machine's own pass — not a host's pass for some other seat's screen. */
const ownMachine = (c: NativeCtx): boolean => c.rt.audience === null || c.rt.audience === c.rt.localPlayer;

/** The file `PreloadGenEnd` writes: the buffer as one `PreloadFiles` function. The strings go in
 *  raw — see the header. `elapsed` is the game seconds since `PreloadGenStart`. */
export function preloadFileText(lines: readonly string[], elapsed: number): string {
  const out = ["function PreloadFiles takes nothing returns nothing", "", "\tcall PreloadStart()"];
  for (const line of lines) out.push(`\tcall Preload( "${line}" )`);
  out.push(`\tcall PreloadEnd( ${Math.max(0, elapsed).toFixed(1)} )`, "", "endfunction", "", "");
  return out.join("\r\n");
}

/** Run a preload file: parse it, and call its `PreloadFiles` with the file's own functions as the
 *  only JASS there is (natives answer as always). A file that does not parse runs nothing. */
function runPreloadFile(c: NativeCtx, path: string, text: string): void {
  c.rt.preloaderDepth++;
  try {
    if (c.rt.runLuaPreload?.(path, text)) return;
  } finally {
    c.rt.preloaderDepth--;
  }
  let prog;
  try {
    prog = parseJass(text);
  } catch (err) {
    c.rt.warnOnce(`Preloader:${path}`, `could not parse ${path}: ${(err as Error).message}`);
    return;
  }
  if (!prog.functions.some((f) => f.name === "PreloadFiles")) return;
  const rt = c.rt;
  const functions = new Map(rt.functions);
  const hosts = new Map(rt.hostFunctions);
  rt.functions.clear();
  rt.hostFunctions.clear();
  for (const f of prog.functions) rt.functions.set(f.name, f);
  rt.preloaderDepth++;
  try {
    c.call("PreloadFiles", []);
  } finally {
    rt.preloaderDepth--;
    rt.functions.clear();
    for (const [k, v] of functions) rt.functions.set(k, v);
    rt.hostFunctions.clear();
    for (const [k, v] of hosts) rt.hostFunctions.set(k, v);
  }
}

export function registerPreloadNatives(rt: Runtime): void {
  // A string joins the buffer `PreloadGenEnd` writes — unless it is a preload FILE's own line
  // being run back by `Preloader`, which would otherwise copy every loaded save into the next one
  // whenever a map saves without `PreloadGenClear` first. Ours: no probe says either way.
  def(rt, "Preload", (c, a) => {
    if (c.rt.preloaderDepth === 0) c.rt.preloadBuffer.push(cutBytes(asStr(a[0] ?? JNULL), PRELOAD_MAX_BYTES));
    return JNULL;
  });
  // The asset half (fetch this art ahead of time) has nothing to do here: what the match will
  // draw is fetched behind the loading screen (MapViewerScene.preloadForStart).
  for (const name of ["PreloadStart", "PreloadEnd", "PreloadEndEx", "PreloadRefresh"]) def(rt, name, () => JNULL);
  def(rt, "PreloadGenClear", (c) => {
    c.rt.preloadBuffer.length = 0;
    return JNULL;
  });
  def(rt, "PreloadGenStart", (c) => {
    c.rt.preloadGenStart = c.rt.gameTime;
    return JNULL;
  });
  def(rt, "PreloadGenEnd", (c, a) => {
    if (!ownMachine(c)) return JNULL;
    c.rt.hooks?.preloadWrite?.(asStr(a[0] ?? JNULL), preloadFileText(c.rt.preloadBuffer, c.rt.gameTime - c.rt.preloadGenStart));
    return JNULL;
  });
  def(rt, "Preloader", (c, a) => {
    const path = asStr(a[0] ?? JNULL);
    const lower = path.toLowerCase();
    if (!READABLE.some((ext) => lower.endsWith(ext)) || !ownMachine(c)) return JNULL;
    const text = c.rt.hooks?.preloadRead?.(path) ?? null;
    if (text !== null) runPreloadFile(c, path, text);
    return JNULL;
  });
}
