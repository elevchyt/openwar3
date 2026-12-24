import { plain } from "./map";

// Computer+ on Test of Balance — WHAT TO TAKE at the end of a day.
//
// The map's whole progression is a dialog. `Trig_Reward_Round_Actions` fills each player's
// `udg_reward_dialog_Copy[n]` with five buttons drawn out of nineteen reward triggers, and the first
// one of the match (`afterpick`) is six "Learn <ability>" buttons — the hero's starting spell. Every
// button says in words what it gives, so the WORDS are what is read: nothing here is keyed on a
// trigger, a TRIGSTR number or an ability id, and that is the whole of how one reader serves v1.24,
// v1.30 (which reworded half of them: "+7 Armor / +3 Difficulty Level", "One 650 HP 32 DMG
// guardian") and whatever comes next. A button it cannot read is worth a little, never nothing.
//
// EVERY NUMBER IN THIS FILE IS OURS. The map states what a reward does and nothing about which is
// good; the weights are a build's taste, and the two rules above them are the developer's brief:
// the pillar is what the game is about, and the hero staying alive comes right after it.

/**
 * What a hero is being built INTO. Rolled once per seat at the pick (index.ts `chooseBuild`) so that
 * a party of computers is not four copies of one hero:
 *  - `bruiser`  — strength, armour, life: stands in front of the pillar and does not die.
 *  - `striker`  — agility, base damage, attack speed, life steal: kills with its weapon.
 *  - `caster`   — intelligence, spell damage, cooldowns, ability ranks: kills with its buttons.
 *  - `summoner` — summons and what makes them hit: fights from behind something else.
 */
export type Build = "bruiser" | "striker" | "caster" | "summoner";
export const BUILDS: readonly Build[] = ["bruiser", "striker", "caster", "summoner"];

/** The builds that live on their MANA — the two `manaGoal` (items.ts) stocks the Acorn for. */
export const spellHeavy = (build: Build): boolean => build === "caster" || build === "summoner";

/**
 * MANA SHIELD is never a spell-heavy build's (the developer, 2026-12-16): it pays for every blow out
 * of the bar those builds fight with, so the hero that takes it is a hero with no spells left. Never
 * learnt, ranked or cooled down; the first thing unlearnt if a full hero holds it; and never pressed
 * (index.ts refuses the cast). Read by NAME, as every reward is — a map rebuilds its spells on other
 * bases — and by `ANms`, the Naga's own, at the cast.
 */
export const MANA_SHIELD = /mana\s*shield/i;

/**
 * DISPEL MAGIC is one every seat wants (the developer, 2026-12-24): it kills what the monsters summon
 * and it is the only thing that gets a friend out of Entangling Roots. ONE of them: the second does
 * nothing the first does not, and its ranks add little. Read by name, the whole family.
 */
export const DISPEL = /dispel magic|abolish magic|disenchant|devour magic/i;
const FIRST_DISPEL = { bruiser: 30, striker: 30, caster: 46, summoner: 42 } as const;

/** What a button's worth may depend on besides its words. */
export interface RewardCtx {
  readonly build: Build;
  /** The day being fought (`udg_current_wave`), 0 when it cannot be read. */
  readonly wave: number;
  /** The pillar's life as a fraction — a reward that mends it is worth what is missing. */
  readonly pillarHp: number;
  /** Does the hero have a mana pool at all? (A x1.5 Max Mana is nothing to one that has none.) */
  readonly hasMana: boolean;
  /** How many of the hero's abilities summon something — what a "+Summons Damage" has to work on. */
  readonly summons: number;
  /** Does it have a dispel already (`DISPEL`)? */
  readonly hasDispel?: boolean;
  /** How many abilities it has taken off these dialogs, its starting spell included. */
  readonly learned: number;
  /** How many of its last rewards in a row were about an ability (learnt, upgraded, quickened). */
  readonly abilityRun: number;
  /**
   * Can the hero TAKE an item reward ("x7 Crown of Kings")? index.ts `rewardRoom`: it stacks onto one
   * carried, or a slot is free, or there is a carried item worth less to sell for it. False refuses the
   * reward (`NO_ROOM`); null is a name it cannot place, left at the plain item score.
   */
  readonly itemRoom?: (name: string, count: number) => boolean | null;
}

/** An item reward the hero has no room for and nothing worth less to sell — refused while anything
 *  but a trap is offered (the developer, 2026-12-16). Above the -40 traps: a full bag is not as bad
 *  as a harder wave. */
const NO_ROOM = -35;

/** The item an item reward names, and how many: "x7 Crown of Kings" → 7 × "Crown of Kings"
 *  (`Trig_Cheap_Item`: `"x" + I2S(udg_temp_num) + " " + TobCheapRewardName(itemType)`). */
export function rewardItem(text: string): { name: string; count: number } {
  const t = plain(text).trim();
  const m = t.match(/^x(\d+)\s+(.+)$/i);
  return m ? { name: m[2].trim(), count: Number(m[1]) } : { name: t, count: 1 };
}

const W = (bruiser: number, striker: number, caster: number, summoner: number): Record<Build, number> =>
  ({ bruiser, striker, caster, summoner });

/** What each kind of plain bonus is worth to each build. */
const STAT = {
  strength: W(62, 34, 22, 26),
  agility: W(30, 64, 16, 18),
  intelligence: W(18, 16, 64, 52),
  baseDamage: W(46, 66, 8, 10),
  attackSpeed: W(40, 62, 8, 10),
  lifeSteal: W(50, 60, 6, 8),
  armor: W(60, 44, 40, 40),
  maxHp: W(60, 46, 44, 44),
  regen: W(56, 40, 38, 38),
  spellDamage: W(10, 10, 70, 30),
  cooldown: W(30, 28, 62, 44),
  maxMana: W(8, 8, 44, 40),
  moveSpeed: W(30, 34, 36, 36),
  range: W(6, 40, 22, 20),
  summonPower: W(6, 6, 14, 72),
  summonUnits: W(30, 28, 34, 76),
  experience: W(34, 34, 36, 36),
} as const;

/**
 * ABILITIES, by what a build wants out of one. Matched against the ability's NAME as the button
 * prints it ("Learn Summon Water Elemental") — the names are Warcraft III's own, which is why a list
 * of them holds across versions of the map: `udg_Abilities[0..94]` in v1.24 and the three v1.30
 * added (Summon Hawk, Summon Wolves, Taunt) are all here by name or by the word "Summon".
 */
const ABILITY_TASTE: ReadonlyArray<{ re: RegExp; w: Record<Build, number> }> = [
  // Things that fight for you.
  { re: /summon|feral|force of nature|serpent ward|raise dead|animate dead|carrion beetles|pocket factory|inferno|mirror image|parasite/i, w: W(10, 8, 14, 34) },
  // Staying alive.
  { re: /evasion|hardened skin|devotion aura|spiked carapace|thorns aura|elune|mana shield|frost armor|anti-magic|drunken brawler/i, w: W(26, 18, 12, 10) },
  { re: /heal|holy light|rejuvenation|healing wa|life drain|vampiric|cannibalize|spirit link/i, w: W(20, 18, 16, 16) },
  // The weapon.
  { re: /critical strike|bash|cleaving|command aura|trueshot|envenomed|searing|frost strike|bloodlust|inner fire|unholy frenzy|battle roar|endurance aura|pulverize|feedback|shadow strike|permanent immolation|immolation/i, w: W(18, 30, 2, 6) },
  // The buttons that kill.
  { re: /blizzard|flame strike|chain lightning|forked lightning|frost nova|carrion swarm|shockwave|rain of fire|death and decay|monsoon|volcano|stampede|fan of knives|finger of death|impale|thunder clap|war stomp|storm bolt|death coil|acid bomb|soul burn|lightning shield|breath/i, w: W(14, 10, 32, 12) },
  // What a caster runs on.
  { re: /brilliance aura|siphon mana|dark ritual/i, w: W(2, 2, 22, 18) },
  // Control: worth something to everybody, most to whoever cannot take a hit.
  { re: /hex|polymorph|entangling|ensnare|cyclone|slow|cripple|curse|sleep|banish|aerial shackles|purge|taunt|force pull|telekinesis|smoke bomb/i, w: W(10, 10, 14, 14) },
  // Escapes help a hero live.
  { re: /blink|wind walk/i, w: W(8, 14, 12, 12) },
];

/** What an ability NAME is worth to a build, on top of what learning anything is worth. */
export function abilityTaste(name: string, build: Build): number {
  let best = 0;
  for (const t of ABILITY_TASTE) if (t.re.test(name)) best = Math.max(best, t.w[build]);
  return best;
}

/** Does a learnt ability summon something? (index.ts counts these for `RewardCtx.summons`.) */
export const isSummonName = (name: string): boolean => ABILITY_TASTE[0].re.test(name);

/**
 * WHAT LEARNING IS WORTH, by how many abilities the hero has already. It used to be one number above
 * every other reward there is, and the first button of every day is an ability (`Trig_Reward_Round`,
 * slot 1), so a computer took nothing else until its hero was full. It need not: whole days are
 * nothing BUT Learn buttons (2, 4, 8, 12, 16, 20) and fill the hero by themselves. So the first
 * spells come before any number, and after that an ability has to be one the build WANTS to beat a
 * good number — the ordinary days are where the numbers are.
 */
const LEARN_WORTH = [96, 78, 62, 54, 48, 42, 38];
/** …and each ability reward in a row makes the next worth this much less, twice at most. */
const ABILITY_AGAIN = 12;

/** Is this button about an ABILITY — learning one, its ranks, its cooldown? */
export const isAbilityReward = (text: string): boolean =>
  /^learn\s|upgrade all abilities|^x2 upgrade\s|cooldown for\s/i.test(plain(text));
export const isLearnReward = (text: string): boolean => /^learn\s/i.test(plain(text));

/**
 * Does it make the waves HARDER? Every button that does says so — in v1.30 "+3 Difficulty Level",
 * "+4 Level Difficulty"; in v1.24 "+7 Difficuly Level" — and the vote's "Hard" is the same thing for
 * the whole match. Any mention that is not plainly a reduction ("-20% Mob Difficulty Level") counts.
 */
export function raisesDifficulty(text: string): boolean {
  const t = plain(text);
  return /^hard$/i.test(t) || (/difficul/i.test(t) && !/-\s*\d+%?\s+(?:mob\s+|level\s+)*difficul/i.test(t));
}

const num = (m: RegExpMatchArray | null): number => (m ? Number(m[1]) : 0);

/**
 * WHAT A BUTTON IS WORTH — higher is better, and a negative number is "only if there is nothing else".
 *
 * Three rules sit above the build, in this order:
 *  1. THE PILLAR IS NEVER PAID WITH. "-500 Pillar Health for +80 Strength" loses the game the map
 *     is about for a number on one hero.
 *  2. THE HERO IS NOT TRADED AWAY EITHER. "-50% Max HP for x1.8 Base Damage" and its kin are refused,
 *     and so is anything that costs the bank ("Spend All Gold…") — gold is the roast, the vial and
 *     the pillar's repair.
 *  3. THE WAVES ARE NEVER MADE HARDER (the developer, 2026-12-14). "+6 Difficulty Level" is refused
 *     whatever it comes with — every seat's difficulty is added into one wave everybody fights — and
 *     so far below the rest that a dialog with any other button on it is never answered with one.
 */
export function scoreReward(text: string, ctx: RewardCtx): number {
  const t = plain(text);
  const b = ctx.build;
  // --- the three rules
  if (raisesDifficulty(t)) return -300 - num(t.match(/\+(\d+)[^+]*$/));
  if (/pillar/i.test(t) && /\sfor\s/i.test(t) && /^-/.test(t)) return -100;
  // "Unlearn <ability>" — what the Learn slot turns into once the hero has seven abilities
  // (`Trig_Learn_Ability_Actions`: `udg_maxabilities_counter == 7`), and on a day whose whole dialog
  // is Learn slots it is ALL there is. So it is refused while anything else is offered, and among
  // five of them the one the build wants least is the one that goes.
  const unlearn = t.match(/^unlearn\s+(.+)$/i);
  if (unlearn && spellHeavy(b) && MANA_SHIELD.test(unlearn[1])) return -50; // the one to let go
  if (unlearn) return -60 - (DISPEL.test(unlearn[1]) ? FIRST_DISPEL[b] : abilityTaste(unlearn[1], b)) * 0.5;
  // Mana Shield, learnt, ranked or cooled down: below every reward but a harder wave.
  if (spellHeavy(b) && MANA_SHIELD.test(t)) return -250;
  if (/^spend all/i.test(t)) return -45;
  if (/^(-|1\/2|\d+% slowed)/i.test(t) && /\sfor\s/i.test(t)) return -40;
  // --- the map's own two dialogs that are not rewards (v1.30's vote, the ending's question)
  if (/^balanced$/i.test(t)) return 90;
  if (/^no$/i.test(t)) return 60;
  if (/^yes$/i.test(t)) return 5;
  // 1.57's "Vote for Starting Mode" (`TobQBVoteOpen`): "Default - full game" or "Quickstart - Week 7".
  // A computer never shortens the people's game: `TobQBVoteResolve` takes Quickstart on HALF the
  // seats it counts as players, and it counts this one, so with one person beside it a coin flip
  // here was the computer choosing the mode for them.
  if (/^default\b.*full game/i.test(t)) return 90;
  if (/^quick\s*start\b/i.test(t)) return -90;

  // --- abilities: the core of the map, but not all of it
  const again = ABILITY_AGAIN * Math.min(ctx.abilityRun, 2);
  const learn = t.match(/^learn\s+(.+)$/i);
  if (learn) {
    const taste = DISPEL.test(learn[1]) ? (ctx.hasDispel || !ctx.hasMana ? 0 : FIRST_DISPEL[b]) : abilityTaste(learn[1], b);
    return LEARN_WORTH[Math.min(ctx.learned, LEARN_WORTH.length - 1)] + taste - again;
  }
  if (/upgrade all abilities/i.test(t)) return 84 + (b === "caster" ? 10 : 0) - again;
  const up = t.match(/^x2 upgrade\s+(.+)$/i);
  if (up) return 56 + abilityTaste(up[1], b) * 0.6 - again;
  const cd = t.match(/cooldown for\s+(.+)$/i);
  if (cd) return STAT.cooldown[b] + abilityTaste(cd[1], b) * 0.4 - again;

  // --- the pillar and the wave
  if (/mob difficulty/i.test(t)) return 72; // "-25% Mob Difficulty Level": everything else gets easier
  if (/missing health.*pillar|heal.*pillar/i.test(t)) return 30 + 90 * (1 - ctx.pillarHp);
  if (/pillar/i.test(t)) return 58; // +40% Bonus HP, +20% Return Damage, +5 Mana Regen

  // --- summons
  if (/\b(one|two|three)\b.*\bdmg\b/i.test(t)) return STAT.summonUnits[b];
  if (/summons?\s+damage|hp\s+summons|summon damage/i.test(t)) {
    return ctx.summons > 0 ? STAT.summonPower[b] : STAT.summonPower[b] * 0.3;
  }

  // --- plain numbers
  const perLevel = /per level/i.test(t);
  // "per Level" compounds: worth most early, when most of the levels are still to come.
  const scale = perLevel ? (ctx.wave <= 14 ? 1.15 : 0.8) : /^x\d/i.test(t) ? (ctx.wave >= 10 ? 1.1 : 0.85) : 1;
  if (/strength/i.test(t)) return STAT.strength[b] * scale;
  if (/agil+ity/i.test(t)) return STAT.agility[b] * scale;
  if (/intelligence/i.test(t)) return STAT.intelligence[b] * scale;
  if (/spell damage/i.test(t)) return STAT.spellDamage[b];
  if (/base damage/i.test(t)) return STAT.baseDamage[b];
  if (/attack cooldown/i.test(t)) return STAT.attackSpeed[b];
  if (/life steal/i.test(t)) return STAT.lifeSteal[b];
  if (/armor/i.test(t)) return STAT.armor[b];
  if (/health regen/i.test(t)) return STAT.regen[b];
  if (/max hp/i.test(t)) return STAT.maxHp[b];
  if (/max mana/i.test(t)) return ctx.hasMana ? STAT.maxMana[b] : 0;
  if (/movement speed/i.test(t)) return STAT.moveSpeed[b];
  if (/attack range/i.test(t)) return STAT.range[b];
  if (/experience/i.test(t)) return STAT.experience[b];
  if (/tome of power/i.test(t)) return 52;

  // --- what is left is an ITEM by its name ("x2 Claws of Attack +9", "Crown of the Manalord").
  const item = rewardItem(t);
  if (ctx.itemRoom?.(item.name, item.count) === false) return NO_ROOM;
  return 42;
}

/**
 * Pick a button. The best one, with a little noise under it (`jitter` in [0,1) per button, ±3) so
 * that two computers on one build do not walk in step for forty days — never enough to cross one
 * of the three rules, which sit a hundred points below everything else.
 */
export function chooseReward<T extends { text: string }>(buttons: readonly T[], ctx: RewardCtx, jitter: () => number): T | null {
  let best: T | null = null;
  let bestScore = -Infinity;
  for (const btn of buttons) {
    const s = scoreReward(btn.text, ctx) + (jitter() - 0.5) * 6;
    if (s > bestScore) {
      bestScore = s;
      best = btn;
    }
  }
  return best;
}
