// Computer+ on Mini Dota — what it SAYS. The team talk (going in, backing off, on my way) is the
// lane player's it shares with Extreme Candy War (extreme-candy-war/chat.ts); only the banter is this map's own,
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

// --- what a side does together (team.ts) ---------------------------------------------------------

/** "All on him, now": a kill the side can add up between them. */
export function strikeLines(name: string): readonly string[] {
  return [`focus ${name}`, `all on ${name}, now`, `burst ${name} with me`, `everyone on ${name}`];
}

/** A trip to a camp, said by whoever calls it. `place` is "top left". */
export function campLines(place: string): readonly string[] {
  return [`lets take the ${place} camp`, `${place} camp with me`, `jungle time, ${place} camp`, `lane is fine, ${place} camp together`];
}
/** …by one that goes along. */
export const CAMP_YES_LINES = ["on my way to the camp", "omw, wait for me", "coming, dont start yet"] as const;
/** …when it is taken, and when it has to be left. */
export const CAMP_DONE_LINES = ["camp done, back to lane", "camp cleared", "nice, camp is done"] as const;
export const CAMP_OFF_LINES = ["leaving the camp", "camp is not worth it, going to lane", "someone is coming, leaving the camp"] as const;
/** A person asked, and there is no camp for them: too hard, or none standing. */
export const CAMP_NO_LINES = ["can't join, we are too weak for it", "not now, no camp we can take"] as const;

/** Off to the jungle's shops. */
export const MARKET_LINES = ["going to the jungle shop, brb", "shopping in the jungle, hold the lane", "brb, jungle shop"] as const;
export const HIRE_LINES = ["hired a mercenary", "got a mercenary", "brought a friend"] as const;
