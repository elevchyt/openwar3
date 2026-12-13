// Computer+ on Mini Dota — what it SAYS. The team talk (going in, backing off, on my way) is the
// lane player's it shares with Extreme Candy War (candy/chat.ts); only the banter is this map's own,
// because that file's is all sweets. The same rules hold: rare, light, and never aimed at a person.

/** After a kill, to everybody, sometimes. `name` is the hero's, never the player's. */
export function banterLines(name: string): readonly string[] {
  return [
    "one lane, no escape", "mind the gap", "gg go next ;)", "see you in a minute", "that lane is ours",
    `${name} back to the fountain`, `thanks for the gold ${name}`, "should have bought boots", "ez lane", "too far forward",
  ];
}

/** A tower of theirs is down — to the team. */
export const TOWER_DOWN_LINES = ["tower down, keep pushing", "tower down nice", "got the tower", "next tower"] as const;
/** A tower is there for the taking: the creeps are in front of it and nobody is guarding it. */
export const SIEGE_LINES = ["hitting tower", "tower with me", "take the tower", "push, they are gone"] as const;
