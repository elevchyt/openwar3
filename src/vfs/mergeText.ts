import { mergeSlk } from "../patches/tables";
import { decodeGameText, encodeGameText } from "./gameText";

// One of the game's text files with another laid over it, entry by entry: what the upper one states
// wins, and what it leaves out is the lower one's (vfs/mods.ts). Three shapes can be laid over each
// other; anything else is replaced whole.
//
//   • an SLK, cell by cell, by row id and column name;
//   • `[section]` / `Key=Value` text;
//   • an FDF that is only a StringList, where a later entry already replaces an earlier one.
//
// `whole`: a row or a section the upper file has is its own in full, and what it leaves out of one is
// left out. That is a whole GAME's table (vfs/gameMod.ts): its Grunt is not ours with a few changes.

const SECTION = /^\s*\[([^\]]*)\]/;

export function mergeText(path: string, under: Uint8Array, over: Uint8Array, whole = false): Uint8Array {
  const a = decodeGameText(under);
  const b = decodeGameText(over);
  if (/\.slk$/i.test(path)) return a.startsWith("ID") && b.startsWith("ID") ? encodeGameText(mergeSlk(a, b, whole)) : over;
  if (/\.fdf$/i.test(path)) {
    const lists = [a, b].every((t) => /^\s*StringList\b/m.test(t) && !/^\s*(Frame|IncludeFile)\b/m.test(t));
    return lists ? encodeGameText(`${a}\r\n${b}`) : over;
  }
  return /^\s*\[[^\]]*\]/m.test(a) ? encodeGameText(mergeSections(a, b, whole)) : over;
}

const keyOf = (line: string): string | null => {
  const eq = line.indexOf("=");
  return eq <= 0 || line.trimStart().startsWith("//") ? null : line.slice(0, eq).trim().toLowerCase();
};

function mergeSections(under: string, over: string, whole: boolean): string {
  const upper = new Map<string, Map<string, string>>();
  let keys: Map<string, string> | undefined;
  for (const line of over.split(/\r\n|\r|\n/)) {
    const id = SECTION.exec(line)?.[1];
    if (id !== undefined) {
      keys = upper.get(id);
      if (!keys) upper.set(id, (keys = new Map()));
      continue;
    }
    const key = keyOf(line);
    if (key !== null) keys?.set(key, line);
  }

  const lines = under.split(/\r\n|\r|\n/);
  // Where each section ends (its last line that says something): an entry the lower file has not goes there.
  const ends = new Map<string, number>();
  let at: string | null = null;
  lines.forEach((line, i) => {
    at = SECTION.exec(line)?.[1] ?? at;
    if (at !== null && line.trim()) ends.set(at, i);
  });
  const out: string[] = [];
  const said = new Map<string, Set<string>>();
  const rest = (id: string): string[] => [...(upper.get(id) ?? [])].filter(([k]) => !said.get(id)?.has(k)).map(([, line]) => line);
  at = null;
  lines.forEach((line, i) => {
    at = SECTION.exec(line)?.[1] ?? at;
    const key = at === null ? null : keyOf(line);
    const mine = at !== null && key !== null ? upper.get(at)?.get(key) : undefined;
    if (mine !== undefined) (said.get(at!) ?? said.set(at!, new Set()).get(at!)!).add(key!);
    if (!whole || mine !== undefined || key === null || !upper.has(at!)) out.push(mine ?? line);
    if (at !== null && ends.get(at) === i) out.push(...rest(at));
  });
  for (const id of upper.keys()) if (!ends.has(id)) out.push("", `[${id}]`, ...rest(id));
  return out.join("\r\n");
}
