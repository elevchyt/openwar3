// THE CHEAT CODES, typed as a chat line: Enter, the code, Enter.
//
// The words and what each does are the original game's, as Warcraft Wiki lists them
// (https://warcraft.wiki.gg/wiki/Warcraft_III_cheat_codes): any case, single player and custom maps
// only (`cheatsAllowed`), and answered with "Cheat enabled!" / "Cheat disabled!". That page gives no
// default for the three that take an amount: 500 is the figure players quote, not one we have
// measured. "Speeds up" has no number there either, so those rates are OURS.
//
// WarpTen and WhoIsJohnGalt speed up the whole MATCH, computers included; the rest are the
// typist's own.

/** What a line asks for. `kind` is the match's own cheat (`RtsController.cheat`); the four others
 *  are the page's: the map reveal, the song, and the jump to a campaign chapter. */
export type TypedCheat =
  | { do: "match"; kinds: MatchCheat[]; n?: number }
  | { do: "reveal" }
  | { do: "song" }
  | { do: "chapter"; race: string; level: number };

export type MatchCheat =
  | "gold" | "lumber" | "godmode" | "day" | "night" | "upgrades" | "victory" | "defeat" | "novictory" | "nodefeat"
  | "warpten" | "fastresearch" | "notech" | "nofoodlimit" | "mana" | "nocooldown" | "fastdecay" | "clock" | "holdclock";

/** An amount left out. */
const DEFAULT_AMOUNT = 500;
/** …and the most a player can hold in the original (its displayed bank stops there). */
const MOST = 1_000_000;

const PLAIN: Record<string, MatchCheat> = {
  whosyourdaddy: "godmode",
  riseandshine: "day",
  lightsout: "night",
  sharpandshiny: "upgrades",
  allyourbasearebelongtous: "victory",
  somebodysetupusthebomb: "defeat",
  itvexesme: "novictory",
  strengthandhonor: "nodefeat",
  warpten: "warpten",
  whoisjohngalt: "fastresearch",
  synergy: "notech",
  pointbreak: "nofoodlimit",
  thereisnospoon: "mana",
  thedudeabides: "nocooldown",
  iocainepowder: "fastdecay",
};

const AMOUNT: Record<string, MatchCheat[]> = {
  greedisgood: ["gold", "lumber"],
  keysersoze: ["gold"],
  leafittome: ["lumber"],
};

/** The cheat a chat line is, or null when it is chat. The code has to be the WHOLE line: "warpten
 *  now" is chat, and only the codes that take an amount, an hour or a chapter have more after them. */
export function parseCheat(line: string): TypedCheat | null {
  const [code, ...args] = line.trim().toLowerCase().split(/\s+/);
  const number = args.length === 1 && /^\d+(\.\d+)?$/.test(args[0]) ? Number(args[0]) : null;
  const amount = Object.hasOwn(AMOUNT, code) ? AMOUNT[code] : null;
  if (amount) {
    if (args.length && number === null) return null;
    return { do: "match", kinds: amount, n: Math.min(MOST, Math.floor(number ?? DEFAULT_AMOUNT)) };
  }
  if (code === "daylightsavings") {
    // With an hour, the clock is set to it; without one it stops, or goes on.
    if (!args.length) return { do: "match", kinds: ["holdclock"] };
    return number !== null && number <= 24 ? { do: "match", kinds: ["clock"], n: number } : null;
  }
  if (code === "motherland") {
    const level = Number(args[1]);
    return args.length === 2 && Number.isInteger(level) && level > 0 ? { do: "chapter", race: args[0], level } : null;
  }
  if (args.length) return null;
  if (code === "iseedeadpeople") return { do: "reveal" };
  if (code === "tenthleveltaurenchieftain") return { do: "song" };
  return Object.hasOwn(PLAIN, code) ? { do: "match", kinds: [PLAIN[code]] } : null;
}

/** Motherland's chapter: the campaign by the race's name, the chapter by the number its own map
 *  file carries (`Human03.w3m`, `UndeadX07a.w3x`), so an interlude does not shift the count. */
export function chapterFile(
  campaigns: ReadonlyArray<{ key: string; missions: ReadonlyArray<{ file: string; playable: boolean }> }>,
  race: string,
  level: number,
): string | null {
  const c = campaigns.find((x) => x.key.replace(/^RoC\./, "").toLowerCase() === race);
  const named = new RegExp(`\\D0*${level}[a-z]?\\.w3[mx]$`, "i");
  return c?.missions.find((m) => m.playable && named.test(m.file))?.file ?? null;
}
