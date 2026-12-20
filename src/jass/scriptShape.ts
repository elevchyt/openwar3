import { BJ_GLOBALS_1304, CONSTANTS_1304, NATIVES_1304, TYPES_1304 } from "./scriptShapeData";
import { legacyBjFunctions } from "../compat/legacyBj";

/**
 * Every accepted build's `Scripts\common.j` and `Scripts\Blizzard.j`, put into 1.30.4's SHAPE as
 * they are read (docs/versions.md "Scripts").
 *
 * The scripts are the INSTALL's own, and the engine is written against 1.30.4's. Three kinds of
 * difference were found by comparing every build from 1.17a up (tools/gen-script-shape.mjs), and
 * each one was a silent failure rather than an error:
 *
 *   - **A NUMBER that moved.** 1.29 put the three mouse events at player event 269–271, so SELL,
 *     SELL_ITEM, CHANGE_OWNER, every SPELL_* and PAWN_ITEM sit three higher on 1.29.0 … 1.30.1
 *     than the 1.30.4 numbers the engine raises — `EVENT_PLAYER_UNIT_SELL_ITEM` is 274 there and
 *     271 here — and every such trigger a map registered on those installs was listening on a
 *     number nothing ever raised. That is how Founders of the North's Location Obelisk failed:
 *     its wares carry a SELL_ITEM trigger that pings and REMOVES the item, so the ping never came
 *     and the "item" stayed in the backpack, while its chat commands, whose events never moved,
 *     pinged fine.
 *   - **A LITERAL that became a native.** Up to 1.28 the player table's shape is written in:
 *     `PLAYER_NEUTRAL_AGGRESSIVE = 12`, `bj_MAX_PLAYERS = 12`, `JASS_MAX_ARRAY_SIZE = 8192`. The
 *     engine answers the 1.29+ natives those became (jass/natives/config.ts), and on a map that
 *     is on the 24-player table (enums.ts setWidePlayerTable) the literal is simply wrong.
 *   - **Something ABSENT.** 1.24 added hashtables (types, natives, and 94 GUI functions over them),
 *     1.29 the mouse events, the 24 player colours and the animation enums: a map saved since
 *     calls them by name, and on an older install they did not exist. The NATIVES were always
 *     ours to answer; what was missing was the declaration, the constant and the BJ.
 *
 * So a constant the table knows is put back to 1.30.4's value BY NAME, an absent type, native or
 * constant is declared, and an absent Blizzard.j function is supplied from
 * src/compat/legacyBj.ts — whose bodies are ours. A 1.30.4 file comes through unchanged; a build
 * that lacks some row keeps the rest. `tools/tests/jass-script-shape-test.cjs` checks it.
 */

/** `constant <type> <NAME> = <expr>` on one line, with an optional trailing comment. */
const CONSTANT_DECL = /^([ \t]*constant[ \t]+\w+[ \t]+(\w+)[ \t]*=[ \t]*)([^\r\n]*?)([ \t]*(?:\/\/[^\r\n]*)?)$/gm;
const TYPE_DECL = /^([ \t]*type[ \t]+(\w+)[ \t]+extends[ \t]+)(\w+)/gm;
const NATIVE_DECL = /^[ \t]*(?:constant[ \t]+)?native[ \t]+(\w+)/gm;
const FUNCTION_DECL = /^[ \t]*function[ \t]+(\w+)/gm;
const GLOBAL_DECL = /^[ \t]*(?:constant[ \t]+)?\w+[ \t]+(?:array[ \t]+)?(\w+)\b/;

const squash = (s: string): string => s.replace(/\s+/g, " ").trim();

/** Rewrite each `constant` whose name `table` knows to the table's initialiser. */
function rewriteConstants(text: string, want: (name: string) => string | undefined): string {
  return text.replace(CONSTANT_DECL, (all, head: string, name: string, expr: string, tail: string) => {
    const w = want(name);
    return w === undefined || squash(expr) === w ? all : head + w + tail;
  });
}

/** The names a file's globals blocks declare. */
function globalNames(text: string): Set<string> {
  const out = new Set<string>();
  for (const block of text.matchAll(/^[ \t]*globals\b([\s\S]*?)^[ \t]*endglobals/gm)) {
    for (const line of block[1].split(/\r?\n/)) {
      const m = GLOBAL_DECL.exec(line.replace(/\/\/.*/, ""));
      if (m && !/^\s*(?:constant\s+)?native\b/.test(line)) out.add(m[1]);
    }
  }
  return out;
}

/** common.j in 1.30.4's shape. */
export function normalizeCommonJ(text: string): string {
  let out = text.replace(TYPE_DECL, (all, head: string, name: string, parent: string) => {
    const want = TYPES_1304[name];
    return want === undefined || want === parent ? all : head + want;
  });
  out = rewriteConstants(out, (name) => CONSTANTS_1304[name]?.[1]);

  const types = new Set([...out.matchAll(TYPE_DECL)].map((m) => m[2]));
  const natives = new Set([...out.matchAll(NATIVE_DECL)].map((m) => m[1]));
  const consts = globalNames(out);
  const addTypes = Object.entries(TYPES_1304).filter(([n]) => !types.has(n));
  const addNatives = Object.entries(NATIVES_1304).filter(([n]) => !natives.has(n));
  const addConsts = Object.entries(CONSTANTS_1304).filter(([n]) => !consts.has(n));
  if (!addTypes.length && !addNatives.length && !addConsts.length) return out;

  // Declarations go in FRONT of the file's first globals block, so a rewritten initialiser
  // (`PLAYER_NEUTRAL_AGGRESSIVE = GetPlayerNeutralAggressive()`) finds its native declared;
  // the constants go in a block of their own at the end, after every type they name.
  const head = [
    "// OpenWar3: what this build's common.j lacks against 1.30.4's (src/jass/scriptShape.ts)",
    ...addTypes.map(([n, p]) => `type ${n} extends ${p}`),
    ...addNatives.map(([n, [c, params, ret]]) => {
      const takes = params ? params.split(" ").map((t, i) => `${t} p${i + 1}`).join(", ") : "nothing";
      return `${c ? "constant " : ""}native ${n} takes ${takes} returns ${ret}`;
    }),
    "",
  ].join("\n");
  const at = /^[ \t]*globals\b/m.exec(out)?.index ?? 0;
  out = out.slice(0, at) + head + out.slice(at);
  if (addConsts.length) {
    out += `\nglobals\n${addConsts.map(([n, [t, e]]) => `    constant ${t} ${n} = ${e}`).join("\n")}\nendglobals\n`;
  }
  return out;
}

/** Blizzard.j with its constants at 1.30.4's values (the player table's four literals, ≤ 1.28). */
export function normalizeBlizzardJ(text: string): string {
  return rewriteConstants(text, (name) => {
    const row = BJ_GLOBALS_1304[name];
    return row && row[0] ? row[2] ?? undefined : undefined;
  });
}

/**
 * What an older Blizzard.j lacks — its globals and its functions — as JASS to load straight AFTER
 * it (an initialiser here may name blizzard.j's own globals, `bj_CAMPAIGN_OFFSET_XO`). Empty for a
 * 1.30.4 file.
 */
export function legacyBlizzardChunk(blizzard: string): string {
  const have = globalNames(blizzard);
  const fns = new Set([...blizzard.matchAll(FUNCTION_DECL)].map((m) => m[1]));
  const globals = Object.entries(BJ_GLOBALS_1304)
    .filter(([n]) => !have.has(n))
    .map(([n, [c, t, e]]) => `    ${c ? "constant " : ""}${t} ${n}${e === null ? "" : ` = ${e}`}`);
  const bodies = legacyBjFunctions((name) => !fns.has(name));
  if (!globals.length && !bodies) return "";
  return [
    "// OpenWar3: what this build's Blizzard.j lacks against 1.30.4's (src/jass/scriptShape.ts)",
    globals.length ? `globals\n${globals.join("\n")}\nendglobals` : "",
    bodies,
  ].join("\n");
}
