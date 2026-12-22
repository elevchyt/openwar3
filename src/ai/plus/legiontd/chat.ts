// Computer+ on Legion TD — what it SAYS, and what it understands a teammate to have said.
//
// Legion TD is a team game played in four lanes that never meet, so the one thing a team does
// TOGETHER is spend its lumber: a send is worth most when the whole team sends on the same level
// (the enemy's lanes all get it at once, and nobody's King is left to take a lone send), and the
// usual rhythm is "save on the even levels, send for 3, 5, 7" (legionladder.com's beginners' guide).
// That is what the talk is for. The vocabulary is the one the guide and the Team OZE replays use —
// "send for 5", "save", "+" for a cleared lane, "10/3" for ten wisps and three lumber upgrades —
// and it is said on the ALLIES channel, the only one a computer has (plus/teamchat.ts).
//
// Only a PERSON is read. The computers of one side share one plan (`LegionTdAi`'s team board), so a
// computer never has to parse another's line — and a computer that answered another's "ok" with its
// own would make two of them talk to each other for the rest of the match.

/** What a teammate's line asks of the team. */
export type TeamCall =
  | { kind: "send"; level: number | null } // null = this level, now
  | { kind: "save"; level: number | null } // null = until somebody calls a send
  | { kind: "king" }
  | { kind: "eco" } // "eco?" — what are your wisps and upgrades
  | { kind: "lane" }; // "+?" — is your lane clear

const norm = (text: string): string =>
  text.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9+?\s/]/g, " ").replace(/\s+/g, " ").trim();

/**
 * Read a teammate's line, or null for one that is not a call. Tolerant of the way people type in a
 * hurry ("snd 5", "s5", "send4 3", "dont send") but not of a line that merely MENTIONS a send — "i
 * sent wolves" is a report, not a call, and answering it would be wrong.
 */
export function readCall(raw: string): TeamCall | null {
  const t = norm(raw);
  if (!t) return null;
  // The declines come FIRST, or "dont send" is read as "send" (plus/teamchat.ts's lesson).
  if (/\b(dont|do not|no|stop|not) (send|sending)\b/.test(t) || /^(save|saving|hold lumber|save lumber)\b/.test(t)) {
    const m = /\b(?:save|saving|send)(?: (?:for|till|until|to|on|at|lvl|level))* ?(\d{1,2})\b/.exec(t);
    return { kind: "save", level: m ? Number(m[1]) : null };
  }
  {
    const m = /^(?:all |every(?:one|body) |lets |pls |please |we )?(?:snd|send|s|sned|sendin|sending) ?(?:4|for|on|at|lvl|level|in)? ?(\d{1,2})$/.exec(t)
      ?? /^(?:all |every(?:one|body) |lets )?(?:snd|send|sned) (?:for|on|at|lvl|level) (\d{1,2})\b/.exec(t);
    if (m) return { kind: "send", level: Number(m[1]) };
  }
  if (/^(?:all |every(?:one|body) |lets |pls |please )?(?:snd|send|sned)(?: (?:now|all|it|everything|pls|please))*$/.test(t)) return { kind: "send", level: null };
  if (/^(?:all |every(?:one|body) )?(?:up|upgrade|upg) (?:the )?king(?: hp| life| health)?$/.test(t) || /^king(?: hp| up| upgrade| pls| please| low| is low| needs hp)*$/.test(t) || /^mb$/.test(t)) {
    return { kind: "king" };
  }
  if (/^(?:eco|econ|economy|wisps|ur eco|your eco|eco check)\s*\??$/.test(t)) return { kind: "eco" };
  if (/^\+ ?\?$/.test(t) || /^(?:lane|lanes) ?\?$/.test(t) || /^(?:clear|cleared|you clear|u clear) ?\?$/.test(t)) return { kind: "lane" };
  return null;
}

// --- what it says ------------------------------------------------------------------------------

/** The caller, as the team's sends come round: "send for 5". */
export function sendCallLines(level: number): readonly string[] {
  return [`send for ${level}`, `all send for ${level}`, `lets send for ${level}`, `send ${level}`];
}
/** …and on the level between: "save for 5". */
export function saveCallLines(level: number): readonly string[] {
  return [`save for ${level}`, `save, send for ${level}`, `dont send, save for ${level}`];
}
/** An answer to a person's call. */
export const ACK_LINES = ["ok", "k", "kk", "okay", "ok!"] as const;
/** What it sent, said as it goes: "sending 3 wolves". `name` is the send's own (singular) name. */
export function sentLines(count: number, name: string): readonly string[] {
  const n = count > 1 ? `${count} ${plural(name)}` : name.toLowerCase();
  return [`sending ${n}`, `sent ${n}`, `${n} incoming`];
}
/** A cleared lane. */
export const CLEAR_LINES = ["+", "+", "clear", "+ lane clear"] as const;
/** A lane that let creeps through: "leaked 4". */
export function leakLines(count: number): readonly string[] {
  return count > 0 ? [`leaked ${count}`, `- leaked ${count}`, `sorry, ${count} leaked`] : ["-", "leaking"];
}
/** The King is low, said by the caller to its team. */
export const KING_CALL_LINES = ["king is low, upgrade king", "up king hp", "king hp pls"] as const;
/** …and done. */
export const KING_DONE_LINES = ["upped king", "king hp up", "king upgraded"] as const;
/** "10/3" — wisps over lumber upgrades, the way the replays report it. */
export function ecoLine(wisps: number, upgrades: number): string {
  return `${wisps}/${upgrades}`;
}

/** "Frost Wolf" → "frost wolves", for a line that counts them. English plurals, the common cases. */
export function plural(name: string): string {
  const n = name.toLowerCase().trim();
  if (/(wolf|elf)$/.test(n)) return n.replace(/f$/, "ves");
  if (/(s|x|z|ch|sh)$/.test(n)) return `${n}es`;
  if (/[^aeiou]y$/.test(n)) return `${n.slice(0, -1)}ies`;
  return `${n}s`;
}
