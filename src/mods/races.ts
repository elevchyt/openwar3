import type { PlayableRace } from "../data/races";
import { WAR3SKINS, parseWar3Skins } from "../data/war3skins";
import { decodeGameText } from "../vfs/gameText";
import type { DataSource } from "../vfs/types";
import { playedGame } from "./games";

// The races of a whole-GAME mod (mods/games.ts), read out of the mod's own files.
//
// Warcraft III has four and its engine names them, so a mod with more keeps a number of its own per
// player: its `Scripts\common.j` declares `native GetRaceIndex takes nothing returns integer`, which
// answers the race the player at this machine picked, and its Blizzard.j makes the starting units
// from that number. A COMPUTER's is told by its handicap (6 % is race 6), because the mod's lobby has
// the races in the handicap pulldown. Empire of the Tides is where all of this was read.
//
//   which     the items of that pulldown, `HandicapPopupMenuMenu` in the mod's PlayerSlot.fdf, in
//             the number's own order after "RANDOM"
//   called    GlobalStrings.fdf under the same keys
//   wearing   a section each in UI\war3skins.txt: console, cursor, music, voices, loading screen
//
// OUR lobby lists them where races belong, in the race pulldown, and the handicap stays a handicap.

export interface ModRace {
  /** `GetRaceIndex`, from 1. */
  index: number;
  label: string;
  /** Its section in UI\war3skins.txt. */
  skin: string;
  /** The one of the game's four it is, or stands in for where only those are known. */
  base: PlayableRace;
}

const FOUR: Record<string, { skin: string; base: PlayableRace }> = {
  HUMAN: { skin: "Human", base: "human" },
  ORC: { skin: "Orc", base: "orc" },
  UNDEAD: { skin: "Undead", base: "undead" },
  NIGHT_ELF: { skin: "NightElf", base: "nightelf" },
};

let known: { mod: string; races: readonly ModRace[] } | null = null;

/** The races of the game being played, in its own order; none when it has the usual four. */
export function modRaces(vfs: DataSource): readonly ModRace[] {
  const mod = playedGame();
  if (!mod) return [];
  if (known?.mod !== mod.id) known = { mod: mod.id, races: readRaces(vfs) };
  return known.races;
}

export const modRace = (vfs: DataSource, index: number | undefined): ModRace | null =>
  (index && modRaces(vfs).find((r) => r.index === index)) || null;

function readRaces(vfs: DataSource): ModRace[] {
  const text = (path: string): string => {
    const bytes = vfs.rawBytes(path);
    return bytes ? decodeGameText(bytes) : "";
  };
  if (!/^\s*(constant\s+)?native\s+GetRaceIndex\b/m.test(text("Scripts\\common.j"))) return [];
  const menu = text("UI\\FrameDef\\Glue\\PlayerSlot.fdf").split(/Frame\s+"MENU"\s+"HandicapPopupMenuMenu"/)[1]?.split("}")[0] ?? "";
  const keys = [...menu.matchAll(/MenuItem\s+"(\w+)"/g)].map((m) => m[1]).filter((k) => k !== "RANDOM");
  const strings = text("UI\\FrameDef\\GlobalStrings.fdf");
  // The races it adds are the sections it adds, in the same order.
  const added = [...parseWar3Skins(text(WAR3SKINS)).keys()]
    .filter((s) => !["main", "default"].includes(s.toLowerCase()) && !Object.values(FOUR).some((f) => f.skin.toLowerCase() === s.toLowerCase()));
  return keys.map((key, i) => ({
    index: i + 1,
    label: strings.match(new RegExp(`^\\s*${key}\\s+"([^"]*)"`, "m"))?.[1] || key,
    ...(FOUR[key] ?? { skin: added.shift() ?? "Human", base: "human" }),
  }));
}
