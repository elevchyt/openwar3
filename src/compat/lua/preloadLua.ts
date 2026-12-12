// A PRELOAD FILE with a block of Lua in it, as the Lua that Reforged runs it as.
//
// `Preloader` runs a file of JASS (jass/natives/preload.ts). On a Lua map the game first turns
// that JASS into Lua, and everything between `//! beginusercode` and `//! endusercode` goes
// through as it is written. w3ts' `File` class stands on it: its `write` closes the `Preload`
// call and opens such a block,
//
//     call Preload( "")
//     //! beginusercode
//     local o=''
//     Preload=function(s)o=o..s end
//     //!endusercode
//     //" )
//     call Preload( "on" )
//     …BlzSetAbilityIcon(1097690227,o)…
//
// and its `read` runs the file and takes the text back off the ability. Read as JASS the first
// `=` is a parse error, so nothing a map had saved ever came back: every W3Champions map keeps its
// players' settings (zoom, clock, worker count, the loot icons) this way.
//
// What is around the blocks is what `PreloadGenEnd` writes, so only that much JASS is turned:
// `call` lines, their strings and their rawcodes.

import { rawcodeToInt } from "../../jass/lexer";

const BEGIN = /^[ \t]*\/\/![ \t]*beginusercode\b[^\n]*$/m;
const END = /^[ \t]*\/\/![ \t]*endusercode\b[^\n]*$/m;

/** Does this file carry a Lua block? */
export const hasUserCode = (text: string): boolean => BEGIN.test(text);

/** The file as one Lua chunk. Throws on JASS it does not know, as the parser would. */
export function preloadFileToLua(text: string): string {
  let rest = text.replace(/\r\n?/g, "\n");
  // A name the file assigns (`Preload=function…`) is the file's: the map's own `Preload` still
  // writes files after it has read one.
  const out = ["local _ENV = setmetatable({}, { __index = _G })"];
  const state = { fn: "" };
  for (;;) {
    const begin = BEGIN.exec(rest);
    if (!begin) break;
    out.push(jassCalls(rest.slice(0, begin.index), state));
    rest = rest.slice(begin.index + begin[0].length);
    const end = END.exec(rest);
    out.push(end ? rest.slice(0, end.index) : rest);
    rest = end ? rest.slice(end.index + end[0].length) : "";
  }
  out.push(jassCalls(rest, state));
  return out.join("\n");
}

/** The `call` lines of `PreloadFiles`, as Lua statements. */
function jassCalls(jass: string, state: { fn: string }): string {
  let flat = "";
  for (let i = 0; i < jass.length; i++) {
    const ch = jass[i];
    if (ch === '"') {
      flat += ch;
      for (i++; i < jass.length && jass[i] !== '"'; i++) {
        if (jass[i] === "\n") flat += "\\n"; // a JASS string may run over a line, a Lua one may not
        else if (jass[i] === "\\") {
          const next = jass[++i] ?? "";
          flat += /[nrtbf"\\]/.test(next) ? `\\${next}` : next;
        } else flat += jass[i];
      }
      flat += '"';
    } else if (ch === "/" && jass[i + 1] === "/") {
      while (i + 1 < jass.length && jass[i + 1] !== "\n") i++;
    } else if (ch === "'") {
      const close = jass.indexOf("'", i + 1);
      const code = jass.slice(i + 1, close);
      if (close < 0) throw new Error("unfinished rawcode");
      flat += String(code.length === 1 ? code.charCodeAt(0) : rawcodeToInt(code));
      i = close;
    } else flat += ch;
  }
  const lines: string[] = [];
  for (const raw of flat.split("\n")) {
    const line = raw.trim();
    const fn = /^function\s+(\w+)\s+takes\b/.exec(line);
    if (fn) state.fn = fn[1];
    else if (line === "endfunction") state.fn = "";
    else if (/^call\s/.test(line)) {
      if (state.fn === "PreloadFiles") lines.push(`${line.slice(4).trim()};`);
    } else if (line) throw new Error(`unexpected ${JSON.stringify(line.slice(0, 40))}`);
  }
  return lines.join("\n");
}
