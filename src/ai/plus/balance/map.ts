// Computer+ on Test of Balance — the MAP, as the AI needs to know it.
//
// "Test of Balance" (a community hero-survival map; the copies read here are `Test of Balance
// v1.24-4p.w3x` and `…v1.30-4p.w3x`) is one arena: up to four heroes stand around the SACRED PILLAR
// in the middle of it and hold it against a wave of monsters a day, and between two days each
// player is shown a DIALOG of rewards and the pillar opens as a shop.
//
// The brief asks for every version of the map, past and future, so almost NOTHING here is an id.
// What is read off the script is what both copies agree on and a later one is least likely to
// rename — five globals — and everything else is found at runtime the way a person finds it: the
// pillar is the building the script names as the draft's, its shelves are whatever is stocked on
// it, a reward is the words on its button, and an item is what its own tooltip says it does. Every
// fact below names the trigger it came from (v1.24's `war3map.j` unless it says otherwise).

export interface Pt { readonly x: number; readonly y: number }
export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Is the running script Test of Balance?
 *
 * Asked of the script's own GLOBALS, never of the file name (candy/map.ts `isCandyWarScript`): the
 * map is renamed with every release and re-hosted under other names again. The five are the hero
 * draft's two ends (`endpick`, `afterpick`), the reward dialog's two (`Reward_Round`,
 * `Reward_Chosen`) and the first day (`wavesStart`) — the things this AI leans on — and v1.24 and
 * v1.30 both declare all five while no other script in the install does. All five are SCALARS on
 * purpose: an array global (`udg_reward_dialog_Copy`) lives in a different table and `has` does
 * not see it.
 */
export const BALANCE_SCRIPT_MARKERS = [
  "gg_trg_endpick", "gg_trg_afterpick", "gg_trg_Reward_Round", "gg_trg_Reward_Chosen", "gg_trg_wavesStart",
] as const;

export function isBalanceScript(globals: { has(name: string): boolean }): boolean {
  return BALANCE_SCRIPT_MARKERS.every((g) => globals.has(g));
}

/**
 * Is this seat a HERO's? `InitCustomPlayerSlots`: Player(0..3) are the people (MAP_CONTROL_USER) and
 * Player(20) is the monsters' (MAP_CONTROL_COMPUTER, `StartMeleeAI(Player(20), "")`); v1.30 adds
 * Player(20..23) as enemy heroes' seats (`Hero_AI` walks `ConvertedPlayer(21..24)`). Stated as "below
 * the twelve classic seats" rather than as 0..3 so that a copy for more players is still covered —
 * the script's own colour table already has eight entries (`udg_player_colors[1..8]`).
 */
export const isHeroSeat = (player: number): boolean => player >= 0 && player < 12;

/**
 * The script globals that name the PILLAR, in the order they are tried. `udg_Draft_hero_building[1]`
 * is what the draft itself stocks (`Trig_start_Actions`: `AddUnitToStockBJ(…,
 * udg_Draft_hero_building[1], 1, 1)`); the `gg_unit_…` name is the editor's own for the one
 * preplaced `n02S`, and is the fallback because an editor renumbers it when the unit is replaced.
 */
export const PILLAR_GLOBALS: ReadonlyArray<{ name: string; index?: number }> = [
  { name: "udg_Draft_hero_building", index: 1 },
  { name: "gg_unit_n02S_0002" },
];
/** …and its type, the last resort (`CreateBuildingsForPlayer0`: `n02S`, "Sacred Pillar"). */
export const PILLAR_TYPE = "n02S";

/** `udg_current_wave` — the day being fought, 0 before the first (`Trig_wavesStart_Actions`). */
export const WAVE_GLOBAL = "udg_current_wave";

/**
 * The hero draft. `Trig_start_Actions`: each seat is given a `h000` dummy AT the pillar (the patron
 * that makes the purchase legal), eight heroes are stocked on it — two per primary attribute and
 * two of any — and `udg_picktimer` runs 30 seconds, after which `endpick` hands every seat without
 * a hero one that is left. So a computer that waits for the people may wait `PICK_PATIENCE` and no
 * longer, or the timer picks for it — 14, which with the stagger between four computers still has
 * the last of them picked some eight seconds inside the timer. With no person on the party at all
 * there is nobody to wait for and it picks at once.
 */
export const PICK_PATIENCE = 14;

/**
 * How far from the pillar the arena reaches. `Trig_start_Actions` rings it with a hundred Barkskin
 * effects at 2500 (`udg_walls_effect`), monsters are made 2800–3500 out (`wave_units_spawn`) and
 * walk in under an attack-move on the pillar (`Creeps_Enter_Map`). Its heal — `A0PD`, a Replenish
 * the script re-levels every day — reaches 800 (`aare`).
 */
export const ARENA_RADIUS = 2500;
export const PILLAR_HEAL_REACH = 800;

/** Strip WC3's markup off a dialog button so its WORDS can be read: `|cAARRGGBB`, `|r`, `|n`. */
export function plain(text: string): string {
  return text.replace(/\|c[0-9a-fA-F]{8}/g, "").replace(/\|r/gi, "").replace(/\|n/gi, " ").replace(/\s+/g, " ").trim();
}
