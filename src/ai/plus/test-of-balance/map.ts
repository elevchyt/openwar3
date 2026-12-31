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
 * Asked of the script's own GLOBALS, never of the file name (extreme-candy-war/map.ts `isCandyWarScript`): the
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

/**
 * THE WALL is not drawn so much as ENFORCED. `Trig_Walls` runs every half second over every unit a
 * `MAP_CONTROL_USER` seat owns — which a Computer+ seat is presented to the script as — and a unit
 * at `ARENA_RADIUS` or more from the pillar loses 5 % of its life a tick (`SetUnitLifePercentBJ(…,
 * life % − 5)`), and is killed outright once it is at a twentieth: ten per cent a second, with no
 * way to resist it. At `WALL_WARN` it is only warned ("Do not exit your area!", once a minute).
 * v1.24 measures from the pillar unit (`GetUnitLoc(gg_unit_n02S_0002)`), v1.30 from `udg_PP`, which
 * `Trig_start_Actions` sets to the same spot. Both copies switch it off for the ending
 * (`Trig_Ending_start_Actions`, `Trig_Ending_pillar_channel_Actions`: `DisableTrigger(gg_trg_Walls)`),
 * which is also when the pillar is removed — so "the pillar stands" is the whole condition.
 * v1.30's hundred Barkskin effects are all created at `udg_PP` and never moved, so in that version
 * nothing at all marks the line: a hero has to know it is there.
 */
export const WALL_WARN = 2200;

/**
 * THE ENDING. After the last day `Trig_Ending_start` puts every hero at 4 % of its life beside the
 * pillar and asks the party "Give up your SOUL?" — YES ends it there; NO (`Ending_2_start`) is the
 * fight: the pillar is REMOVED (`Ending_pillar_channel`: `RemoveUnit(gg_unit_n02S_0002)`), a void
 * tear stands where it was, and the END BOSS (`h01T`, held in `udg_end_boss` by both copies) is
 * made at it. Killing it is the victory (`end_boss_dies` → `CustomVictoryBJ` for all four); every
 * hero dead is the defeat (`end_lose_condition`). What it does that a wave monster does not, all
 * of it read off v1.24's script and the same in v1.30's:
 *
 *  - every blow it — or anything of its owner's — lands on a person's unit is 20 % of that unit's
 *    MAX life, whatever the armour (`end_boss_deals_dammage`: `DamageEventAmount = max life × 0.20`,
 *    × 0.30 more with `I019`): five blows kill any hero, so standing in it is never right;
 *  - struck for 10 or more it TELEPORTS, eight seconds later, somewhere within 3000 of the map's
 *    centre (`end_boss_takes_dmg`), and leaves ten void traps round its new spot;
 *  - a VOID TRAP (`h01U`) is a locust — nobody can click it or hit it — carrying a Permanent
 *    Immolation (`A0PH`: `ANpi`, area 100); its first tick on a hero is a 20 % blow and the trap is
 *    gone (`void_trap_effect`). The boss's own timer scatters more of them round the heroes.
 *
 * So the AI reads the boss off this global, and the traps off what they ARE (`hazardOf`), never
 * off their ids.
 */
export const END_BOSS_GLOBAL = "udg_end_boss";

/** What the script multiplies every spell of the monsters' by (`Trig_Stronger_Creep_Abilities`). It
 *  is 0 in v1.24 — their spells hurt nobody there — and 1.00, 1 % more a day, in v1.29. */
export const SPELL_FACTOR_GLOBAL = "udg_SpellFactor";

/**
 * THE SEARING BLADE's fire aura, one cell a seat (`[player + 1]`): the `h00C` dummy that
 * `Trig_on_damage_items` makes 200–500 from the hero on its third blow, under a three-second timed
 * life. `Trig_Searing_Blade_aura_taken` is a circle of 100 round it, for its own seat's hero and
 * nobody else (an illusion is refused): the hero in it has its next blow charged, and the aura is
 * killed. The same names, numbers and triggers in v1.24, v1.29 and 1.57. Only a hero carrying the
 * blade ever has one, so "there is an aura" is also "it has the item".
 */
export const AURA_GLOBAL = "udg_searingBlade_auraUnit";
export const AURA_TAKE = 100;

/** How far a hero keeps from the edge of a hazard's burn — the ring it treats as the trap. */
export const HAZARD_MARGIN = 90;

/** The base codes of an aura that burns whatever stands in it: Permanent Immolation (`ANpi`, and
 *  its item twin `Apig`) and Immolation (`AEim`). */
export const BURN_CODES: ReadonlySet<string> = new Set(["ANpi", "Apig", "AEim"]);

/**
 * Is this unit a HAZARD to walk into, and how far does it reach? A unit nobody can hit — a locust,
 * or invulnerable — that carries a burning aura is a trap: the only way to beat it is to stay out
 * of it. Read off the unit's own abilities and their `Area1` (the trap's 100), so a version that
 * re-ids the trap or widens its burn is still read right.
 */
export function hazardOf(
  u: { locust: boolean; invulnerable: boolean; abilities: ReadonlyArray<{ id: string; level: number }> },
  ability: (id: string) => { code: string; levelData: ReadonlyArray<{ area: number }> } | undefined,
): number {
  if (!u.locust && !u.invulnerable) return 0;
  for (const a of u.abilities) {
    const def = ability(a.id);
    if (!def || !BURN_CODES.has(def.code)) continue;
    const lvl = def.levelData[Math.max(0, Math.min(a.level, def.levelData.length) - 1)];
    return Math.max(lvl?.area ?? 0, 100);
  }
  return 0;
}

/** Pull a point on its way out of the arena back inside `limit` of the pillar, on the same bearing. */
export function insideWall(p: Pt, centre: Pt, limit: number): Pt {
  const d = dist(p, centre);
  if (d <= limit) return p;
  return { x: centre.x + ((p.x - centre.x) / d) * limit, y: centre.y + ((p.y - centre.y) / d) * limit };
}

/** Strip WC3's markup off a dialog button so its WORDS can be read: `|cAARRGGBB`, `|r`, `|n`. */
export function plain(text: string): string {
  return text.replace(/\|c[0-9a-fA-F]{8}/g, "").replace(/\|r/gi, "").replace(/\|n/gi, " ").replace(/\s+/g, " ").trim();
}

/**
 * The REWARD PICKER of the copies that draw one (1.57, "Season 1 Legacy"): the same choice the
 * older copies put in a DIALOG — "Choose Starting Spell", "Choose a reward" — drawn instead as the
 * map's own frames (`TobRUInit`: a backdrop and six `BUTTON`s), so there is no dialog on the seat's
 * screen to read. A person's click on a button is `TobRUMouse`, which sends
 * `BlzSendSyncData("tobrui1", sequence|choice)` from the clicker's machine; `TobRUReceive` checks
 * the sequence and applies it. A computer seat that never answered the starting spell held
 * `udg_ChoosePlayers` above zero, and the first day never came.
 *
 * The words on the buttons are the script's (`TobRULabel[p*10+i]`, p = player + 1), so this AI
 * still chooses by READING; only where the picker keeps them is this copy's. A copy without these
 * globals has no picker and answers null (render/mapViewer.ts `balancePort`).
 *
 * Open for a seat while its starting spell is unchosen (`TobRUStartingSpell[p]`, six choices) or a
 * reward is waiting on it (`TobRQActive[p]`, five) — `TobRUChoiceCount`.
 */
export const REWARD_PICKER = {
  ready: "TobRUReady",
  buttons: "TobRUButton",
  labels: "TobRULabel",
  starting: "TobRUStartingSpell",
  active: "TobRQActive",
  sequence: "TobRUSequence",
} as const;
