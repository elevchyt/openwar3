import type { TechRegistry } from "../data/techtree";
import type { UpgradeRegistry } from "../data/upgrades";

// Per-player tech state (issue #57): what each player has RESEARCHED, and what their live
// units make AVAILABLE. Together these answer the one question the whole tech tree reduces
// to — "may player P do X right now?" — for a unit, an upgrade, an ability or a shop item,
// since all four declare their prerequisites the same way (see src/data/techtree.ts).

/** The slice of a unit the census cares about. */
export interface TechUnit {
  owner: number;
  typeId: string;
  alive: boolean;
  underConstruction: boolean;
}

/** WC3's "New Availability" enum, from UI\UnitEditorData.txt [techAvail]:
 *  `-1` = Available (the default), `1` = Unavailable. The `rtma` upgrade effect carries one
 *  of these in its `base`, and `SetPlayerTechMaxAllowed` in JASS sets a cap directly. */
const AVAILABLE = -1;

export class TechState {
  /** player → upgrade id → researched level (absent = 0 = not researched). */
  private research = new Map<number, Map<string, number>>();
  /** Bumped on EVERY write to a research level — the whole invalidation of anything cached off
   *  them (SimWorld's upgrade-bonus cache). `setResearchLevel` and `reset` are the only two
   *  writers, the snapshot applier included, so this counter is complete. */
  researchVersion = 0;
  /** player → tech id → how many live units satisfy it. Rebuilt lazily; see invalidate(). */
  private counts = new Map<number, Map<string, number>>();
  private dirty = true;
  /** `synergy`: the players who need nothing standing to make, research or cast anything. */
  readonly noRequirements = new Set<number>();
  /** player → unit id → max allowed (JASS SetPlayerTechMaxAllowed / Blizzard.j). */
  private maxAllowedOverride = new Map<number, Map<string, number>>();
  /** `SetPlayerAbilityAvailable(p, abil, false)` — the abilities a player's units may not USE.
   *  Per player and never per unit: "the action covers all the units of a given player and
   *  there is no variant for a specific unit" (hiveworkshop 225879). See `abilityAvailable`. */
  private abilityOff = new Map<number, Set<string>>();
  /** The `rtma` ("Tech Max Allowed") effects, indexed by the unit they name. This is how WC3
   *  SWAPS a unit for its upgraded form. Barrage (`Rhrt`) carries two of them at once:
   *
   *      rtma  +1 → hmtt   make the plain Siege Engine UNAVAILABLE
   *      rtma  -1 → hrtt   make the Barrage-equipped Siege Engine AVAILABLE
   *
   *  So researching Barrage withdraws one unit from the Workshop's card and puts another in
   *  its place. The -1 direction also implies hrtt starts unavailable — an upgrade whose whole
   *  job is to turn a unit on is only meaningful if it is off to begin with. Blizzard.j says
   *  as much out loud in InitSummonableCaps:
   *    `if (not GetPlayerTechResearched(p,'Rhrt',true)) then SetPlayerTechMaxAllowed(p,'hrtt',0)`
   *  Deriving it from the data means it holds even on a map whose script never runs. */
  private techAvail = new Map<string, Array<{ upgrade: string; value: number }>>();

  /** Everything one `unitId` stands in for (TechRegistry.satisfies): a Castle is a Town Hall too. */
  standsFor(unitId: string): string[] {
    return this.tech.satisfies(unitId);
  }

  constructor(
    private tech: TechRegistry,
    private upgrades: UpgradeRegistry,
    private census: () => Iterable<TechUnit>,
  ) {
    for (const up of upgrades.all()) {
      for (const e of up.effects) {
        if (e.effect !== "rtma" || !e.code) continue;
        const list = this.techAvail.get(e.code) ?? [];
        list.push({ upgrade: up.id, value: e.base });
        this.techAvail.set(e.code, list);
      }
    }
  }

  /** The unit census is stale — a unit was born, died, finished construction, or morphed. */
  invalidate(): void {
    this.dirty = true;
  }

  /** For an `rtma` unit-swap upgrade (Berserker `Robk`: ohun→otbk), the (withdrawn, enabled)
   *  pair — the unit type it makes UNAVAILABLE and the one it makes AVAILABLE. null if the
   *  upgrade swaps no units. Lets the sim morph existing units when the upgrade completes. */
  /** The upgrade that turns `from` into `to`, if one does (unitSwapForUpgrade the other way round). */
  upgradeSwapping(from: string, to: string): string | null {
    for (const e of this.techAvail.get(to) ?? []) {
      const swap = e.value === AVAILABLE ? this.unitSwapForUpgrade(e.upgrade) : null;
      if (swap?.from === from) return e.upgrade;
    }
    return null;
  }

  unitSwapForUpgrade(upgradeId: string): { from: string; to: string } | null {
    let from = "";
    let to = "";
    for (const [unitId, effects] of this.techAvail) {
      for (const e of effects) {
        if (e.upgrade !== upgradeId) continue;
        if (e.value === AVAILABLE) to = unitId; // -1 → this unit turns ON
        else from = unitId; // +1 → this unit is withdrawn
      }
    }
    return from && to ? { from, to } : null;
  }

  private recount(): void {
    this.counts.clear();
    for (const u of this.census()) {
      // A half-built structure unlocks nothing in WC3 — the Barracks button stays grey until
      // the Town Hall's scaffolding comes down.
      if (!u.alive || u.underConstruction) continue;
      let m = this.counts.get(u.owner);
      if (!m) this.counts.set(u.owner, (m = new Map()));
      for (const id of this.tech.satisfies(u.typeId)) m.set(id, (m.get(id) ?? 0) + 1);
    }
    this.dirty = false;
  }

  /** JASS GetPlayerTechCount. For an UPGRADE this is the researched level; for a unit type
   *  it's how many the player owns — counting anything that satisfies it via the upgrade
   *  chain or a DependencyOr, so a Castle answers for "a Town Hall". */
  count(player: number, id: string): number {
    if (this.upgrades.has(id)) return this.researchLevel(player, id);
    if (this.dirty) this.recount();
    return this.counts.get(player)?.get(id) ?? 0;
  }

  researchLevel(player: number, id: string): number {
    return this.research.get(player)?.get(id) ?? 0;
  }

  setResearchLevel(player: number, id: string, level: number): void {
    let m = this.research.get(player);
    if (!m) this.research.set(player, (m = new Map()));
    const before = m.get(id) ?? 0;
    m.set(id, Math.max(0, level));
    this.researchVersion++;
    // The first level of a swap (Berserker, Barrage) flips PRODUCTION with it. The melee init caps
    // the upgraded unit at start (blizzard.j InitSummonableCaps: `SetPlayerTechMaxAllowed(p,
    // 'otbk', 0)`), and that explicit cap outranks the `rtma` rows (`maxAllowed`), so it is lifted
    // here, with the level: every copy of the world hears the level, and only the one that steps
    // finishes the research. Done there alone, the page of a match whose rules run in a worker
    // took the Headhunter off the Barracks and never put the Berserker on it.
    if (before > 0 || level <= 0) return;
    const swap = this.unitSwapForUpgrade(id);
    if (!swap) return;
    this.setMaxAllowed(player, swap.to, -1);
    this.setMaxAllowed(player, swap.from, 0);
  }

  /** The levels this player has researched — used to apply upgrade effects to their units. */
  researchedBy(player: number): Map<string, number> {
    return this.research.get(player) ?? new Map();
  }

  /** Whether `player` meets the prerequisites for `id` at `tier`. The tier is 0-based and
   *  means the LEVEL for an upgrade (Forged Swords 2 needs a Keep) and the Nth COPY for a
   *  unit (hero #2 needs a Keep) — see TechRegistry.requirements. */
  meets(player: number, id: string, tier = 0): boolean {
    if (this.noRequirements.has(player)) return true;
    for (const r of this.tech.requirements(id, tier)) {
      if (this.count(player, r.tech) < r.level) return false;
    }
    return true;
  }

  /** Is `tech` itself one of the prerequisites `id`'s own row names? (`rlev`, sumUpgradeBonuses.) */
  requires(id: string, tech: string): boolean {
    return this.tech.requirements(id, 0).some((r) => r.tech === tech);
  }

  /** The unmet prerequisites for `id`, as tech ids — what the tooltip must list in red. */
  missing(player: number, id: string, tier = 0): string[] {
    if (this.noRequirements.has(player)) return [];
    return this.tech
      .requirements(id, tier)
      .filter((r) => this.count(player, r.tech) < r.level)
      .map((r) => r.tech);
  }

  /** JASS SetPlayerTechMaxAllowed — a hard cap on a unit type (0 = cannot be trained). */
  setMaxAllowed(player: number, unitId: string, max: number): void {
    let m = this.maxAllowedOverride.get(player);
    if (!m) this.maxAllowedOverride.set(player, (m = new Map()));
    m.set(unitId, max);
  }

  /** JASS GetPlayerTechMaxAllowed. -1 = no cap, 0 = cannot be made at all. An explicit cap
   *  (from a map script) wins; otherwise the `rtma` effects decide — see techAvail. */
  maxAllowed(player: number, unitId: string): number {
    const override = this.maxAllowedOverride.get(player)?.get(unitId);
    if (override !== undefined) return override;
    const effects = this.techAvail.get(unitId);
    if (!effects) return -1;
    let gatedOff = false;
    for (const e of effects) {
      const researched = this.researchLevel(player, e.upgrade) > 0;
      if (e.value === AVAILABLE) {
        if (researched) return -1; // the upgrade that turns it on is in
        gatedOff = true; // ...and until then it is off
      } else if (researched) {
        return 0; // an upgrade explicitly withdrew it (the plain Siege Engine, post-Barrage)
      }
    }
    return gatedOff ? 0 : -1;
  }

  /**
   * The highest LEVEL of an upgrade the map lets this player research, or -1 for "whatever the
   * upgrade's own `maxlevel` is". `SetPlayerTechMaxAllowed` is one native for both halves of the
   * tech tree: on a unit id it caps how many may exist, on an upgrade id how far it may be
   * researched — a campaign map's generated `InitUpgrades_Player0` is a list of exactly these
   * (Prologue02: `'Rome', 1` and `'Ropg', 0`), and a rank past the cap is not greyed, it is not
   * on the card at all. Only a script writes it, so there is no `rtma` half to consult.
   */
  researchCap(player: number, upgradeId: string): number {
    return this.maxAllowedOverride.get(player)?.get(upgradeId) ?? -1;
  }

  /**
   * How many HEROES this player may field at once. -1 = no limit, which is where every player
   * starts and where a custom map's players stay.
   *
   * `'HERO'` is a pseudo-tech: it names no unit, and the only thing in the game that writes it
   * is Blizzard.j's melee opening —
   *
   *     function SetPlayerMaxHeroesAllowed takes integer maximum, player whichPlayer …
   *         call SetPlayerTechMaxAllowed(whichPlayer, 'HERO', maximum)
   *     function MeleeStartingHeroLimit …
   *         call SetPlayerMaxHeroesAllowed(bj_MELEE_HERO_LIMIT, Player(index))   // 3
   *         call ReducePlayerTechMaxAllowed(Player(index), 'Hamg', bj_MELEE_HERO_TYPE_LIMIT)
   *         …one line per stock hero…                                            // 1 each
   *
   * — so the famous "3 heroes, one of each" is a MELEE rule written in JASS, not an engine
   * law. A map that never calls it has neither limit (issue #127: WTii's Unit Tester, where
   * re-hiring the same hero is the point). The per-type half is just `maxAllowed(p, heroId)`.
   */
  heroLimit(player: number): number {
    return this.maxAllowed(player, "HERO");
  }

  /** Whether the player may train/build `unitId` at all right now (cap + prerequisites).
   *  `owned` is how many they already have, which selects the requirement tier. */
  canMake(player: number, unitId: string, owned = 0): boolean {
    return this.maxAllowed(player, unitId) !== 0 && this.meets(player, unitId, owned);
  }

  /**
   * `SetPlayerAbilityAvailable` — take an ability away from a player's hands without taking it
   * off a single unit (docs/map-compatibility.md pass 8).
   *
   * What "unavailable" means is not in any data file, so it is read off two Hive tutorials that
   * agree (225879 "Disable an ability for a specific hero/unit", 120518): the button leaves the
   * command card and the ability cannot be used, but — "in contrast to `UnitRemoveAbility`" —
   * the unit still HAS it: "the cooldown of the ability keeps running in the background and any
   * momentary casts of this ability do not get interrupted", and a passive keeps working. So
   * this is asked only where an ability is USED (`castUseError`, `issueCast`) and where its
   * button is DRAWN, and never by anything that models the ability itself.
   */
  setAbilityAvailable(player: number, abilityId: string, available: boolean): void {
    let off = this.abilityOff.get(player);
    if (available) {
      off?.delete(abilityId);
      return;
    }
    if (!off) this.abilityOff.set(player, (off = new Set()));
    off.add(abilityId);
  }

  abilityAvailable(player: number, abilityId: string): boolean {
    return !this.abilityOff.get(player)?.has(abilityId);
  }

  /** Drop every player's state (new match). */
  reset(): void {
    this.research.clear();
    this.researchVersion++;
    this.counts.clear();
    this.maxAllowedOverride.clear();
    this.abilityOff.clear();
    this.dirty = true;
  }
}
