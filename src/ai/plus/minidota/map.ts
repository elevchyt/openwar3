// Computer+ on Mini Dota — the MAP, as the AI needs to know it.
//
// "Mini Dota" is one lane between two bases: five heroes a side, a wave of creeps a minute from
// each base, three pairs of towers and a main building, and whoever loses the main loses the game.
// W3Champions hosts it as "Mini Dota Reforged"; the copies read here are 0.49, 0.54, 5.33, the
// es58 and ref129 builds and Reforged 1.4.3 — one lineage, in which the hero roster, the unit
// types, the shops, the towers' numbers and even the language change from copy to copy.
//
// The brief asks for EVERY version, so nothing here is a unit or item id. Two things identify the
// map (the script's own trigger functions, which all six keep) and two are its fixed shape (the
// seats); the rest — the lane, the main, the towers, the fountain, the shops — is found at runtime
// from what stands on the map and what it can do (`MiniDotaAi.lane`).

export interface Pt { readonly x: number; readonly y: number }
export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Is the running script Mini Dota?
 *
 * Asked of the script's FUNCTIONS and never of the file name (the map is renamed with every
 * release). These eight are the actions of triggers the AI's whole picture rests on: the army
 * computers (`ComAmyControl`), the waves of the two sides (`L01`, `R01`, `L09`), the two timed
 * events (`AT60`, `AT290`), and the two incomes (`RewardSecondly`, `RewardKill`). All six copies
 * have all eight; (5v5)MiniDotA v1.55, an unrelated map under the same name, has none.
 */
export const MINI_DOTA_FUNCTIONS = [
  "Trig_ComAmyControl_Actions", "Trig_L01_Actions", "Trig_R01_Actions", "Trig_L09_Actions",
  "Trig_AT60_Actions", "Trig_AT290_Actions", "Trig_RewardSecondly_Actions", "Trig_RewardKill_Actions",
] as const;

export function isMiniDotaScript(functions: { has(name: string): boolean }): boolean {
  return MINI_DOTA_FUNCTIONS.every((f) => functions.has(f));
}

/** A side: the seat that owns its creeps and buildings, and the five hero seats beside it. */
export interface Side { readonly army: number; readonly seats: readonly number[] }

/** `InitCustomPlayerSlots` / `InitAllyPriorities` in all six copies: players 0–4 with the army
 *  computer 5 against players 6–10 with the army computer 11. */
export const WEST: Side = { army: 5, seats: [0, 1, 2, 3, 4] };
export const EAST: Side = { army: 11, seats: [6, 7, 8, 9, 10] };

/** The ten hero seats. 5 and 11 are the map's own armies and are never Computer+'s. */
export const MINI_DOTA_SEATS: ReadonlySet<number> = new Set([...WEST.seats, ...EAST.seats]);

export const sideOf = (player: number): Side | null =>
  WEST.seats.includes(player) ? WEST : EAST.seats.includes(player) ? EAST : null;
export const enemySide = (side: Side): Side => (side.army === WEST.army ? EAST : WEST);

/** How many heroes a side the Custom Game screen opens the map with. Five a side is the map's full
 *  house; three is the developer's pick for a game against computers. */
export const SOLO_TEAM = 3;

/** The hero seats a computer takes so that each side has `SOLO_TEAM`, the lowest free ones first.
 *  `taken` is who is sitting already: a side that has its three, or more, gets nobody. */
export function soloSeats(taken: ReadonlySet<number>): Set<number> {
  const fill = new Set<number>();
  for (const { seats } of [WEST, EAST]) {
    const free = seats.filter((s) => !taken.has(s));
    const missing = Math.max(0, SOLO_TEAM - (seats.length - free.length));
    for (const s of free.slice(0, missing)) fill.add(s);
  }
  return fill;
}

/** The building that HEALS, by what it does: an owned structure with the Replenish aura a Fountain
 *  of Health carries (`Aoar`, "Aura of Regeneration"). `nfoh` in 0.49 and 1.4.3, `o00D` in 5.33. */
export const FOUNTAIN_CODE = "Aoar";

/** How far off the lane's own line a thing may stand and still be IN the lane. The creeps walk
 *  y ≈ −770…−830 and the towers stand 450–470 either side of it; the side towers that guard the
 *  bases' back doors stand 1500 off and must not be taken for the next one to kill. Ours. */
export const LANE_WIDTH = 950;

/** The least life a lane building has to have to be an OBJECTIVE. Towers have 2000–5000 and the
 *  main 5000–10000 in every copy; side towers have 500–600 and the shops 900 or less. Ours. */
export const OBJECTIVE_HP = 1500;

/**
 * THE HERO PICKER of the Reforged copies (Tasyen's HeroSelector, as `war3map.j` carries it): a grid
 * of buttons and an Accept button, shown to everybody when the match opens. The two arrays give each
 * button's frame and the hero it stands for; the two scalars the count and the Accept button.
 */
export const PICKER = {
  frames: "HeroSelector__HeroButtonFrame",
  codes: "HeroSelector__HeroButtonUnitCode",
  count: "HeroSelector_HeroButtonCount",
  accept: "HeroSelector_AcceptButton",
} as const;
