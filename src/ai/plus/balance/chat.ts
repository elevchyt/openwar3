import { plain } from "./map";
import type { Build } from "./rewards";

// Computer+ on Test of Balance — what its heroes SAY, and what they make of what the party says.
//
// The developer's brief (2026-12-16): talk a little, give the player USEFUL information, keep it brief,
// and answer the player so the seat feels like a teammate. So the AI says only what a person can act
// on — the pillar is going down, I am backing off, I am down, the boss is up, what I just learnt — on
// the ALLIES channel through the ordinary chat path (`PlusHost.say`), and it answers a handful of
// things a person types: a greeting, a thank-you, praise, "help"/"defend the pillar" (which it also
// DOES — index.ts holds the pillar), "status", and "what build".
//
// The standing rule of plus/teamchat.ts holds: only a PERSON is answered (index.ts `heard` skips its
// own seats), so two computers can never talk to each other for the rest of the match. Every word
// here is OURS — nothing in the install describes a computer that chats.

/** What a line from the party asks of the computers. */
export type Heard = "help" | "status" | "build" | "thanks" | "praise" | "hello";

/** A line as plain lower-case words — markup gone, apostrophes dropped, everything else a space. */
function norm(text: string): string {
  return ` ${plain(text ?? "").toLowerCase().replace(/['’`]/g, "").replace(/[^a-z0-9?]+/g, " ").trim()} `;
}

/**
 * Read one line. The ORDER is the meaning: a call for help outranks everything said beside it ("gg
 * help the pillar"), a question about the seat outranks small talk, and a greeting is only a
 * greeting when it OPENS the line ("hey defend" is a call for help).
 */
export function readLine(text: string): Heard | null {
  const t = norm(text);
  if (/ (help|halp|defend|def|protect|save) |come back|fall back|go back|back to (the )?pillar|(stay|stand|hold) (at|near|by|the) (the )?pillar|pillar (is )?(dying|low|under)/.test(t)) return "help";
  if (/ (status|hp|mana) ?\??|you ok|u ok|(how|hows) (are )?(you|u|it going)|how much (hp|mana)/.test(t)) return "status";
  if (/ (what|which|ur|your) (build|hero)| what are (you|u) (going|building|playing)| build ?\? /.test(t)) return "build";
  if (/ (ty|thx|tyvm|thanks|thank (you|u)) /.test(t)) return "thanks";
  if (/ (gg|wp|nice|gj|good job|well played|great|ez|awesome) /.test(t)) return "praise";
  if (/^ (hi|hello|hey|heya|yo|sup|hola|greetings|glhf|gl hf|gl) /.test(t)) return "hello";
  return null;
}

/** One of `lines`, drawn off the seat's own stream (a replay plays the same lines back). */
export const pickLine = (lines: readonly string[], rng: () => number): string => lines[Math.floor(rng() * lines.length) % lines.length];

/** How a build calls itself — the words a person uses, not ours. */
const BUILD_WORD: Record<Build, string> = { bruiser: "tank", striker: "dps", caster: "caster", summoner: "summoner" };

/** What the build is, in a line a person can plan around. */
export function buildLine(build: Build): string {
  switch (build) {
    case "bruiser": return "im tank: strength and armor, ill stand in front";
    case "striker": return "im dps: agility and attack speed";
    case "caster": return "im caster: int, spell damage and acorns";
    case "summoner": return "im summoner: summons and int, theyll go in first";
  }
}

export const announceLine = (build: Build): string => `going ${BUILD_WORD[build]} this game`;

export const statusLine = (hp: number, mana: number | null, wave: number): string =>
  `${Math.round(hp * 100)}% hp${mana === null ? "" : `, ${Math.round(mana * 100)}% mana`}${wave > 0 ? `, day ${wave}` : ""}`;

export const HELP_LINES = ["on my way", "coming to the pillar", "holding the pillar"] as const;
export const THANKS_LINES = ["np", "anytime", "np :)"] as const;
export const PRAISE_LINES = ["ty", "gg", "ty, you too"] as const;
export const HELLO_LINES = ["hi", "hey, glhf", "hello", "glhf"] as const;

// --- said on its own account (index.ts `talkPass`) ------------------------------------------------

export const pillarLine = (hp: number): string =>
  hp < 0.3 ? `pillar at ${Math.round(hp * 100)}%! all back to it` : `pillar at ${Math.round(hp * 100)}%, watch it`;
export const LOW_HP_LINES = ["low hp, backing off", "low hp, pulling back", "need a sec, low hp"] as const;
export const DEAD_LINES = ["im down, hold the pillar", "died, back soon", "im dead, careful"] as const;
export const BOSS_LINES = ["boss is up, focus it", "boss is here, all on it"] as const;
export const REPAIR_LINES = ["repaired the pillar", "fixed up the pillar"] as const;
export const learnedLine = (ability: string): string => `learned ${ability}`;
