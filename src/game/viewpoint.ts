import { VisionMap, FogState, fogStateOf, SightStamps, sightNow } from "../sim/vision";
import type { AllianceTable } from "../sim/alliances";
import { DYING_REVEAL_RADIUS, type SimUnit } from "../sim/world";
import type { HeightSampler } from "./heightmap";
import type { FogArea, FogModifier } from "./fog";
import { visibilityFor } from "./snapshot";

/**
 * One player's eyes: a fog-of-war grid, and every question that can only be answered
 * "…for whom?" (docs/multiplayer.md Phase D item 2).
 *
 * These questions lived on `RtsController` as a dozen methods reading `this.localTeam` and
 * `this.vision`, which was correct while exactly one machine rendered exactly one viewpoint.
 * Phase E sends each client an AoI-filtered snapshot, so the authority has to answer them N
 * times over, once per recipient — and a method that closes over "local" cannot be asked
 * about anybody else.
 *
 * **This class is the extraction, not the change.** `rts.ts` holds a single `Viewpoint` and
 * the local player still sees exactly what it saw. What it buys is that every one of these
 * rules is now a method on an object you can have more than one of.
 *
 * The fog-modifier REGISTRY lives on `VisionSet`, not on a `Viewpoint` and no longer on the
 * controller (Phase E item 1e). Modifier ids are a single global handle space shared with JASS,
 * which rules out one counter per viewpoint but is satisfied exactly by one counter on the set.
 * A standing modifier is still not "routed" anywhere: every viewpoint is offered all of them and
 * keeps the ones its own `seesFor` accepts, which is what makes an ally's modifier show up in
 * your fog and an opponent's not. One-shots go through `VisionSet.stampFor`.
 *
 * Deliberately NOT here:
 *   • `pruneFogged` — it drops units from the SELECTION, which is client state, not vision.
 *     The controller calls it after `rebuild`.
 *   • anything that touches a render `Entry`. `applyFogTint` stays on the renderer side and
 *     asks `showsFromMemory` for the fog half of its answer.
 */

/** The slice of the world a viewpoint reads. Narrow on purpose: a viewpoint must be
 *  constructible in a test, and must never become a second handle on the whole `SimWorld`. */
export interface VisionWorld {
  readonly units: ReadonlyMap<number, SimUnit>;
  readonly isDay: boolean;
  activeAttackReveals(): Iterable<{ team: number; x: number; y: number; radius: number; flying: boolean }>;
  /** The sight units that have just died are still lending their own side (issue #126).
   *  Carries `owner` as well as `team` because it is OUR unit's sight, so it reaches an ally
   *  through the same shared-vision test the living unit went through. */
  activeDeathReveals(): Iterable<{ team: number; owner: number; x: number; y: number; radius: number; flying: boolean }>;
  /** Fog an ITEM is holding open (issue #130) — see SimWorld.ItemReveal. Owner-scoped for
   *  the same reason a death reveal is: it is a player's sight, and shared vision carries it. */
  activeItemReveals(): Iterable<{ team: number; owner: number; x: number; y: number; radius: number }>;
  /** True Sight is a TEAM property in WC3 — one Shade uncovers a hero for the whole army —
   *  so this is the sim's own answer rather than one re-derived here. That keeps what you
   *  can shoot and what you can see the same answer. */
  teamDetects(team: number, x: number, y: number, unit?: SimUnit): boolean;
  playerDetects(owner: number, unit: SimUnit): boolean;
}

/** Fog rebuild cadence — 10 Hz, as it has always been. Cheap enough that N of them is a
 *  budget question rather than a design one, which is what item 7 measures. */
const REBUILD_INTERVAL = 0.1;

/**
 * How many PHASES the rebuilds are spread across inside that interval — see `Viewpoint.tick`.
 *
 * Twelve, which is every melee slot, so in a full house no two seats ever rebuild on the same
 * frame. It costs nothing when there are fewer: an unused phase is simply a phase nobody sits
 * in.
 */
const REBUILD_STAGGER = 12;

/** How the match starts every player's fog (the lobby's FogMode, minus the default). */
export type StartFog = "explored" | "revealall" | null;

export class Viewpoint {
  readonly vision: VisionMap;
  /** Seconds since this viewpoint's last rebuild. Starts above the interval so the first
   *  tick rebuilds rather than showing a frame of blank fog. */
  private accum = 1;
  /** Has this viewpoint taken its phase offset yet? See `tick` — it is applied once, at the
   *  first rebuild, and every rebuild after that is a plain interval from the one before. */
  private staggered = false;
  /** Players whose units are REVEALED to this viewpoint — blizzard.j `CripplePlayer`, what
   *  MeleeExposePlayer does to a player whose crippled timer ran out. Their units show
   *  through the fog wherever they stand, which is the punishment itself and the one thing
   *  that can put an enemy unit on screen through black fog. */
  private exposed = new Set<number>();
  /** Every enemy STRUCTURE these eyes have actually had in sight, by unit id — what the fog
   *  may draw from memory (`fogHides`). Written at the end of each `rebuild`; ids of units
   *  that no longer exist are swept there too, so it holds no more than the buildings alive. */
  private readonly seenBuildings = new Set<number>();

  constructor(
    /** The slot these eyes belong to. */
    public player: number,
    /** The team whose combined sight lifts this viewpoint's fog. Not derivable from
     *  `player` — `teamOfPlayer` falls back to the slot number and the lobby may seat two
     *  slots on one team — so the caller states it (`setTeam`). */
    public team: number,
    private readonly world: VisionWorld,
    private readonly alliances: AllianceTable,
    originX: number,
    originY: number,
    worldWidth: number,
    worldHeight: number,
    /** The lobby's slot→team seating, if anyone has stated it (`VisionSet.seat`). Returns
     *  undefined for an unseated slot, which is what keeps the old derivations as fallbacks
     *  for a world nobody seated — a custom map that never calls it still behaves as before. */
    private readonly seatedTeam: (player: number) => number | undefined = () => undefined,
  ) {
    this.vision = new VisionMap(originX, originY, worldWidth, worldHeight);
  }

  /** Share the map's one sight-footprint cache (sim/vision.ts SightStamps). Every viewpoint on
   *  a map gets the SAME object: the footprint of a sight is a fact about the terrain, and every
   *  viewpoint is handed the same height field and the same felled trees. */
  setSightStamps(stamps: SightStamps): void {
    this.vision.setSightStamps(stamps);
  }

  setPlayer(player: number): void {
    this.player = player;
  }
  setTeam(team: number): void {
    this.team = team;
  }

  // --- who this viewpoint counts as "us" -------------------------------------------

  /** Does this viewpoint render `player`'s fog? True for itself and any team-mate — the
   *  grid is per-TEAM, so a modifier placed on an ally's fog shows up in ours, and one
   *  placed on an opponent's is invisible here (correctly: it is their fog, not ours). */
  seesFor(player: number): boolean {
    return player === this.player || this.teamOfPlayer(player) === this.team;
  }

  /**
   * The team a player slot is on.
   *
   * The LOBBY's seating is consulted first, because it is the only source that is right before
   * a single unit exists. Everything else here is a fallback for a world nobody seated: the sim
   * (any unit that player owns carries their team), and finally the slot number, matching
   * `mapViewer.teamOf`'s own default.
   *
   * The fallbacks used to be the whole implementation, and that was a real bug rather than an
   * approximation — `seesFor` is team membership, so two ALLIED players seated on one team but
   * owning no units yet did not render each other's fog, which is the entire point of a team.
   * A plain 1v1 hides it, because there slot and team happen to be equal.
   */
  teamOfPlayer(player: number): number {
    const seated = this.seatedTeam(player);
    if (seated !== undefined) return seated;
    for (const u of this.world.units.values()) if (u.owner === player) return u.team;
    return player;
  }

  /**
   * Does this unit's sight lift OUR fog? Your OWN units always do. Anyone else's — a team-mate
   * included — only if that player grants us ALLIANCE_SHARED_VISION, which is the whole point
   * of the setting and what the GUI's "Player - Make X treat Y as an Ally (with shared vision)"
   * turns on.
   *
   * It used to be "your own TEAM always does", which is right for a melee lobby (allies there
   * share vision, and the seeding says so) and wrong everywhere the two come apart. Terror of
   * the Tides' chapter one is the case: its force flags grant allied WITHOUT shared vision, so
   * the Watchers' trackers, the villagers and the caged prisoners — your allies, scattered
   * across the map — handed you their sight from the first frame and the chapter opened with
   * half of itself already lit.
   *
   * A team-only viewpoint (`player: -1`, minted for the creep team by `viewpointForTeam`) has
   * no slot to own anything, so team membership is what "ours" means there — and only there.
   */
  revealsFor(u: SimUnit): boolean {
    // `UnitShareVision` lends ONE unit's sight to a player whatever the alliance says — a
    // campaign's way of letting you watch an ally's scout without opening their whole map.
    if (this.player >= 0 && u.visionSharedWith?.includes(this.player)) return true;
    if (this.slotLendsSight(u)) return true;
    return this.revealsForOwner(u.owner, u.team);
  }

  /** A Neutral Victim/Extra unit is filed under the anonymous neutral owner, but its SLOT is a
   *  player the script can ally: `SetPlayerAlliance(Player(14), p, ALLIANCE_SHARED_VISION,
   *  true)` lends p the sight of everything that slot has (SimUnit.neutralSlot). */
  private slotLendsSight(u: SimUnit): boolean {
    const slot = u.neutralSlot ?? -1;
    return slot >= 0 && this.player >= 0 && this.alliances.sharesVisionWith(slot, this.player);
  }

  /** The same question asked of a bare owner/team pair, for sight that has outlived its unit:
   *  a dying unit's reveal (issue #126) is filed as a record, not as a SimUnit, and must pass
   *  exactly the test the unit itself passed a moment earlier. */
  revealsForOwner(owner: number, team: number): boolean {
    if (this.player < 0) return team === this.team;
    // A WATCHER sees through every player's eyes. Its fog is normally lifted outright
    // (`setRevealAll`), and this is what it sees when it is not — a replay's Fog of War box
    // (issue #158, the game's own `ReplayFogCheckBox`): the match as all of its players saw it.
    if (this.watcher) return owner >= 0;
    if (owner === this.player) return true;
    return owner >= 0 && this.alliances.sharesVisionWith(owner, this.player);
  }

  /** Is this unit OURS — the one relationship that never needs an alliance or a sight line?
   *  Same split as `revealsFor`: a slot owns units, a team-only viewpoint owns a team. */
  private isOurs(u: SimUnit): boolean {
    return this.player < 0 ? u.team === this.team : u.owner === this.player;
  }

  /** CripplePlayer: reveal (or stop revealing) every unit `player` owns to these eyes. */
  setExposed(player: number, flag: boolean): void {
    if (flag) this.exposed.add(player);
    else this.exposed.delete(player);
  }
  isExposed(u: SimUnit): boolean {
    return u.owner >= 0 && this.exposed.has(u.owner);
  }

  // --- what this viewpoint may see ---------------------------------------------------

  /** Should this unit's model be hidden by the fog right now? Your own team is always
   *  visible. A PLAYER's structures persist once SEEN (WC3 leaves the last-seen building
   *  greyed in fog) and the map's neutral FURNITURE once the ground is EXPLORED; mobile units
   *  and critters vanish unless currently in sight — "concealing enemy movements". Seen vs
   *  explored is a real distinction and both halves are used here: see VisionMap.hasSeen. */
  fogHides(u: SimUnit): boolean {
    if (this.vision.revealed) return false;
    // Ours is drawn wherever the black mask is off — and only there. A unit of ours lifts the
    // mask under itself the moment it has any sight at all, so this asks nothing of an army;
    // it is the 0-sight unit (VisionMap.reveal) that it is about: on the real client one
    // standing on unexplored ground is drawn neither on the map nor on the minimap.
    if (this.isOurs(u) && !u.neutralPassive) return !this.hasExplored(u);
    if (this.isExposed(u)) return false;
    // A DESTRUCTIBLE — a crate, a barricade, a gate (RtsController.addDestructible) — is the
    // map's own ground, not somebody's army: once the black mask is off it, it is there in the
    // fog, exactly as the trees are. Drawn, not clickable: see fogBlocksClick.
    if (u.targetKey) return !this.hasExplored(u);
    // An Ancient on its feet is a building to the sim and a walking unit to the fog: a memory of
    // one would have followed it about the map (its image stays behind: SimWorld.onUprooting).
    if (u.building != null && !u.uprooted) {
      // A PLAYER's structure has to be SEEN before it is drawn — a town hall in start-explored
      // grey is somebody's base you have not scouted, and handing it over was the bug
      // `VisionMap`'s `seen` layer exists to prevent.
      //
      // The map's FURNITURE — a shop, a tavern, a fountain, a mercenary camp — is gated on
      // EXPLORED instead. Under normal WC3 fog that is the same test: the eyes that see a cell
      // are what explore it, so an undiscovered fountain still shows nothing (issue #71's rule
      // — unexplored ground has no furniture on it either — is untouched, and this is not the
      // blanket fog exemption that predated it). The two only come apart where knowledge of
      // the ground is handed out with nobody looking, and there the furniture is precisely
      // what is being handed out: the lobby's start-explored option gives you the MAP, and a
      // map you have been given includes the shops standing on it. It is also what the minimap
      // has been saying all along — `minimapIcons` gates the tavern/shop glyph on
      // `hasExplored` (issue #71) — so a start-explored match drew the house glyph on the
      // minimap with nothing but bare grass under the camera.
      if (u.neutralPassive) return !this.hasExplored(u);
      // In sight right now: drawn, whatever we remember. (`stateAt` only moves at a rebuild,
      // which is also when `noteSeenBuildings` runs, so a building that is Visible here is
      // one the next rebuild — or this one — writes into `seenBuildings`.)
      if (this.vision.bestStateAt(u.x, u.y, u.radius) === FogState.Visible) return false;
      // Out of sight, it is drawn only as a MEMORY — and a memory is of THIS building, not of
      // the ground it stands on. Asking only "did I ever see this cell" handed over every
      // structure an opponent put up on ground you had scouted once: a Great Hall raised at an
      // expansion you walked past at minute two stood there on your screen and on your minimap
      // the moment it was laid. WC3 leaves you the last thing you SAW standing there, and that
      // is empty until you look again. The cell test stays too, because a re-masked rect
      // (`FogMaskEnable`'s cell layer, VisionMap.stampRect MASKED) forgets its buildings.
      if (!this.seenBuildings.has(u.id)) return true;
      // Over the building's whole body, as `noteSeenBuildings` asked it: on a cliff only the near
      // edge may ever come into sight, and asking the middle cell drew Founders of the North's
      // watchtower while its edge was lit and took it away the moment you stepped back.
      return !this.vision.hasSeenAny(u.x, u.y, u.radius);
    }
    return this.vision.stateAt(u.x, u.y) !== FogState.Visible;
  }

  /** May this viewpoint CLICK this unit right now — select it, hover it, aim an order at
   *  it? A different question from whether its model is drawn (fogHides), and the difference
   *  is the whole of issue #62: a structure you have seen KEEPS its image in the fog, but
   *  the image is a MEMORY, not eyes on the building. You can see the Goblin Merchant across
   *  the map; you cannot shop at it, select it, or send a unit to attack it, until something
   *  of yours is actually looking. */
  fogBlocksClick(u: SimUnit): boolean {
    if (this.vision.revealed) return false;
    // …and what is not drawn is not there to click: the alchemy table in With Courage to
    // Battle's sealed dungeon was selected, and its book opened, from across the map.
    if (this.isOurs(u) && !u.neutralPassive) return !this.hasExplored(u);
    if (this.isExposed(u)) return false;
    // A DESTRUCTIBLE — a barrel, a cage, a gate — is no exception: its image stands in the fog
    // (fogHides), but it is hovered and selected only in sight, as on the real client (the
    // developer's rule, 2026-12-22). An ATTACK may still be ordered onto it through the fog, by a
    // right-click or the Attack command: that is RtsController.fogOrderable's exception. Asked over its whole body, since a gate is far wider than one cell and
    // its middle may stand in the dark while you are looking at its end.
    if (u.targetKey) return this.vision.bestStateAt(u.x, u.y, u.radius) !== FogState.Visible;
    return this.vision.stateAt(u.x, u.y) !== FogState.Visible;
  }

  /**
   * Has this viewpoint EXPLORED this spot — has the black mask ever lifted here?
   *
   * Not "can it see it now": `explored` is sticky, which is exactly what a persistent minimap
   * glyph needs (issue #71 — a gold mine you have walked past stays on the minimap when you walk
   * away again). Asked through the same `stateAt` the minimap paints its own veil from, so a
   * glyph can never end up sitting on a black tile: reveal-all and `FogMaskEnable(false)` lift
   * both at once.
   */
  hasExplored(p: { x: number; y: number }): boolean {
    return this.vision.stateAt(p.x, p.y) !== FogState.Unexplored;
  }

  /** No eyes on this spot right now. The test for things that are NOT sim units and so have
   *  their own pick paths: a ground item, a live widget that vanishes with the eyes on it, and
   *  a gold mine under the pointer (RtsController.mineSeenAt), with what it holds and who is
   *  working it. An ORDER reaches the mine on any ground you have explored (fogBlocksMine). */
  fogBlocksAt(p: { x: number; y: number; blockRadius?: number }): boolean {
    if (this.vision.revealed) return false;
    // A tree blocks sight on the cells it stands on, so it shadows its own middle: it is seen when
    // any part of it is, the screen's own rule (mapViewer.treeVisible).
    if (p.blockRadius) return this.vision.bestStateAt(p.x, p.y, p.blockRadius) !== FogState.Visible;
    return this.vision.stateAt(p.x, p.y) !== FogState.Visible;
  }

  /** Is this unit being shown from MEMORY — last-seen, out of current sight? What the
   *  renderer dims to the same grey as the terrain veil. An exposed player's units are shown
   *  rather than remembered, so they keep full colour. */
  showsFromMemory(u: SimUnit): boolean {
    if (this.vision.revealed || this.isExposed(u)) return false;
    return u.team !== this.team && this.vision.stateAt(u.x, u.y) !== FogState.Visible;
  }

  /** Does invisibility hide this unit from these eyes? Ours and our allies' invisible units
   *  stay drawn (half-faded) so we can still command them — the same viewpoint rule as the
   *  illusion wash. True Sight takes it back, and detection is a team property. */
  invisHides(u: SimUnit): boolean {
    if (!u.invisible) return false;
    if (this.seesFor(u.owner)) return false; // ours/an ally's — drawn, faded
    // A WATCHER is everybody's ally (`setWatcher`): every invisible unit is drawn to it the way
    // it is drawn to its own side — faded, never gone.
    if (this.watcher) return false;
    return !this.world.teamDetects(this.team, u.x, u.y, u); // …or a Dust of Appearance mark on it
  }

  // --- rebuilding the grid -------------------------------------------------------------

  /** Rebuild the "currently visible" layer from this viewpoint's live sight. Each friendly
   *  unit reveals a circle of its day- or night-sight radius; buildings and allies count
   *  too. Neutral shops grant no vision. Throttled by the caller (10 Hz).
   *
   *  `modifiers` is every script-placed modifier the controller holds; the ones this
   *  viewpoint renders are picked out here. */
  /**
   * Advance this viewpoint's own rebuild clock; rebuild if it is due. Returns whether it did.
   *
   * **The clocks are DELIBERATELY out of phase with each other**, and having one each is not
   * by itself what does that. Every viewpoint is constructed with the same `accum`, every one
   * of them rebuilds on the same first tick, and every one of them then reset to zero — so
   * they stayed in lockstep for the whole match and all N rebuilds landed on ONE frame, ten
   * times a second. Measured on an eight-player Feralas LV: `sim.fog` averaged 0.67 ms per
   * frame but arrived as a ~6 ms spike every tenth of a second, which is most of a 120 fps
   * frame budget spent in one go while the eleven frames either side of it did no fog work at
   * all. The report's p95 is where that shows up, and p95 is what the player feels.
   *
   * So the offset is taken ONCE, at the first rebuild, out of the seat number: `accum` is left
   * holding this viewpoint's share of the interval instead of zero, which brings its NEXT
   * rebuild forward by that much and leaves it permanently that far out of step with its
   * neighbours. Nothing about the rate changes — every viewpoint still rebuilds at 10 Hz, and
   * the first round still happens on tick one so nobody spends a frame looking at blank fog.
   *
   * The phase is derived from the SLOT, so it is the same number on every machine and the
   * sim's own vision-gated decisions (`visibleToTeam`, and every AI that reads `knows`) stay
   * deterministic.
   */
  tick(dt: number, modifiers: Iterable<FogModifier>): boolean {
    this.accum += dt;
    if (this.accum < REBUILD_INTERVAL) return false;
    if (this.staggered) {
      this.accum = 0;
    } else {
      this.staggered = true;
      // A team-only viewpoint carries `player: -1` by design, so its team is the seat number
      // that identifies it. Either way this is a small non-negative integer.
      const slot = this.player >= 0 ? this.player : Math.max(0, this.team);
      this.accum = (REBUILD_INTERVAL * (slot % REBUILD_STAGGER)) / REBUILD_STAGGER;
    }
    this.rebuild(modifiers);
    return true;
  }

  rebuild(registry: Iterable<FogModifier>): void {
    const day = this.world.isDay;
    this.vision.beginFrame();
    // Read twice below, and the set hands over a Map ITERATOR, which a second pass finds empty.
    const modifiers = [...registry];
    // A modifier made with `afterUnits = false` — every BJ's — is laid FIRST, under the units'
    // own sight, which then lights whatever it reaches through it (FogModifier.afterUnits).
    this.stampModifiers(modifiers, false);
    for (const u of this.world.units.values()) {
      this.revealMarked(u);
      // Shops/critters don't scout for you — unless a script lent that one unit's sight to us.
      // …or the whole slot's: a Neutral Victim/Extra unit is that player's to the script, and the
      // script can make it share its sight (SimUnit.neutralSlot, `slotLendsSight`).
      if (u.neutralPassive && !(this.player >= 0 && u.visionSharedWith?.includes(this.player)) && !this.slotLendsSight(u)) continue;
      if (!this.revealsFor(u)) continue;
      // A DEVOURED unit still sees for its owner ("it will take damage while providing vision to the
      // owner", `[Bdvv]` Buffubertip), but not to the horizon: no file gives a radius, and its full
      // 1400 lit the Kodo's whole army as it walked. Capped as a dying unit's sight is, at MiscData's
      // `DyingRevealRadius` (500). The cap is ours, at the developer's request.
      const sight = sightNow(u, day);
      const r = u.devouredBy ? Math.min(sight, DYING_REVEAL_RADIUS()) : sight;
      // The unit id opts this sight into the shared footprint cache: a unit that has not
      // changed vision cell since it was last cast — for THIS viewpoint or any other — replays
      // its cells instead of re-casting a few thousand ray steps (sim/vision.ts SightStamps).
      this.vision.reveal(u.x, u.y, r, u.flying, u.id); // flyers see over terrain/trees
    }
    // An enemy that shot at us out of the fog gives its position away for a second
    // (MiscData FoggedAttackRevealRadius) — so you see what is hitting you, and it fades
    // again if it stops. `flying` reveals over the treeline it fired through.
    for (const r of this.world.activeAttackReveals()) {
      if (r.team !== this.team) continue; // only OUR side learns where it came from
      this.vision.reveal(r.x, r.y, r.radius, r.flying);
    }
    // A unit that has just fallen goes on seeing for its own death time, from where it fell,
    // out to at most MiscData DyingRevealRadius (issue #126). It is OUR unit's sight, so it
    // reaches whoever the living unit's sight reached — us, and any ally sharing vision.
    for (const r of this.world.activeDeathReveals()) {
      if (!this.revealsForOwner(r.owner, r.team)) continue;
      this.vision.reveal(r.x, r.y, r.radius, r.flying);
    }
    // Fog an ITEM is holding open (issue #130): a Crystal Ball's circle (and Far Sight's and
    // Reveal's), a Flare Gun's flare, a Potion of Omniscience's whole map, the Wand of
    // Shadowsight's eye riding an enemy unit. Revealed as a FLYER sees — a flare hangs over
    // the treeline and a crystal ball is not standing behind anything, so neither is shadowed
    // by terrain the way a unit's own sight is.
    for (const r of this.world.activeItemReveals()) {
      if (!this.revealsForOwner(r.owner, r.team)) continue;
      this.vision.reveal(r.x, r.y, r.radius, true);
    }
    // …and one made with `afterUnits = true` LAST, over everything the units revealed — that's
    // what lets a FOG_OF_WAR_MASKED one black out ground you are standing in. Re-applied every
    // rebuild, since the `visible` layer is cleared and recomputed each time.
    this.stampModifiers(modifiers, true);
    this.noteSeenBuildings();
  }

  /** FAERIE FIRE "gives vision of that unit" (`[Afae]` Ubertip): whoever cast it sees the ground
   *  round the burning unit, wherever it walks, for as long as the buff is worn — out to the BUFF's
   *  radius and not the unit's own (SimBuff.sight, spells.ts `Afae`), and a neutral's as well as an
   *  enemy's. No unit id: the footprint cache keeps one sight per unit, and that is its owner's. */
  private revealMarked(u: SimUnit): void {
    if (!u.buffs) return; // a hand-built test unit may carry no list
    for (const b of u.buffs) {
      if (b.sight && b.reveals && this.revealsForOwner(b.reveals.owner, b.reveals.team)) this.vision.reveal(u.x, u.y, b.sight, u.flying);
    }
  }

  private stampModifiers(modifiers: readonly FogModifier[], afterUnits: boolean): void {
    for (const m of modifiers) {
      if (!m.running || m.afterUnits !== afterUnits || !this.seesFor(m.player)) continue;
      this.stampArea(m.area, fogStateOf(m.state));
    }
  }

  /** Record the structures in sight after this rebuild (see `seenBuildings`). Asked over the
   *  building's own collision radius, as a tall prop is (`bestStateAt`): a scout who can see
   *  the near half of a Town Hall has seen the Town Hall. */
  private noteSeenBuildings(): void {
    const seen = this.seenBuildings;
    const units = this.world.units;
    // …and an Ancient that has walked off is not where it was seen, wherever it plants next.
    for (const id of seen) if (!units.has(id) || units.get(id)!.uprooted) seen.delete(id);
    for (const u of units.values()) {
      if (u.building == null || u.uprooted || u.targetKey || seen.has(u.id)) continue;
      if (this.vision.bestStateAt(u.x, u.y, u.radius) === FogState.Visible) seen.add(u.id);
    }
  }

  stampArea(area: FogArea, state: FogState): void {
    if (area.kind === "rect") this.vision.stampRect(area.minX, area.minY, area.maxX, area.maxY, state);
    else this.vision.stampCircle(area.x, area.y, area.radius, state);
  }

  // --- pass-throughs to the grid --------------------------------------------------------

  /** Install the fog's line-of-sight height field + tree blockers, so vision is shadowed by
   *  high ground and treelines. `cliffHeightAt` is the CLIFF-LEVEL sampler, not the full
   *  terrain height — only real cliff levels block WC3 sight, not rolling groundHeight. */
  initBlockers(cliffHeightAt: HeightSampler, trees: Iterable<{ x: number; y: number; blockRadius: number }>): void {
    this.vision.setHeightField((x, y) => cliffHeightAt(x, y));
    for (const tree of trees) this.vision.addTreeBlocker(tree.x, tree.y, tree.blockRadius);
  }
  onTreeFelled(x: number, y: number, radius: number): void {
    this.vision.removeTreeBlocker(x, y, radius);
  }
  onTreePlanted(x: number, y: number, radius: number): void {
    this.vision.addTreeBlocker(x, y, radius);
  }

  setFogEnabled(on: boolean): void {
    this.vision.setFogEnabled(on);
  }
  setFogMaskEnabled(on: boolean): void {
    this.vision.setMaskEnabled(on);
  }
  isFogEnabled(): boolean {
    return this.vision.isFogEnabled();
  }
  isFogMaskEnabled(): boolean {
    return this.vision.isMaskEnabled();
  }
  setRevealAll(on: boolean): void {
    this.vision.setRevealAll(on);
  }
  /**
   * Is this an OBSERVER's viewpoint? A watcher is treated as an ally of every player on the
   * field, so what invisibility does to it is what it does to a unit's own side: the unit is
   * drawn half-faded rather than hidden (`invisHides`). Reveal-all is not the same thing — a
   * PLAYER in a reveal-all lobby still may not see an enemy's Wind Walk — which is why it is a
   * flag of its own, set by both watcher doors (`RtsController.observeMatch`, `seatObservers`).
   */
  setWatcher(on: boolean): void {
    this.watcher = on;
  }
  private watcher = false;
  get revealed(): boolean {
    return this.vision.revealed;
  }
  exploreAll(): void {
    this.mapGiven = true;
    this.vision.exploreAll();
  }

  /** Set by `exploreAll`, which only the lobby's start-fog does (`VisionSet.setStartFog`) —
   *  so this is "the MATCH handed me the map", not "I have walked the map". */
  private mapGiven = false;

  /**
   * Was this viewpoint given the whole map up front — the lobby's `explored` or `revealall`
   * fog mode, or `iseedeadpeople` since?
   *
   * The creep-camp markers key off this and nothing else (issue #71). A camp marker is not a
   * memory of something you scouted; it is map-public knowledge, of the same kind as the
   * loading-screen preview, and a match played under normal WC3 fog never makes the map public.
   * See `minimapView.CreepCamps.markers`.
   */
  get knowsWholeMap(): boolean {
    return this.mapGiven || this.vision.revealed;
  }
}

/**
 * Every viewpoint in the match, created on demand (docs/multiplayer.md Phase D item 3).
 *
 * The registry exists rather than a bare `Map` because a viewpoint is not just a blank grid:
 * it has to be caught up on everything the world has already told the others. The boot order
 * makes that concrete — `initVisionBlockers` runs while the terrain loads, a good half-second
 * BEFORE `setLocalPlayer` says who is playing. A viewpoint minted after that moment and handed
 * out bare would have no height field and no tree blockers, and would see straight through
 * every cliff and treeline on the map. So the set records world setup and replays it onto each
 * viewpoint it creates.
 *
 * Tree blockers are seeded from the LIVE tree collection rather than from a replayed log,
 * because `SimWorld` deletes a felled tree from `trees` — so "the trees standing right now" is
 * already the correct answer for a viewpoint created right now, and stays correct for free.
 *
 * Exactly one viewpoint exists at runtime today: nothing asks for a second yet. Phase E's
 * snapshots are what start calling `viewpointFor` with somebody else's slot.
 */
export class VisionSet {
  private readonly byPlayer = new Map<number, Viewpoint>();
  private cliffHeight: HeightSampler | null = null;
  private startFog: StartFog = null;
  /**
   * The OBSERVERS: players whose viewpoint sees the whole map whatever the fog mode — the LAN
   * Observers bench (`RtsController.seatObservers`) and a player a SCRIPT has made one
   * (`PLAYER_STATE_OBSERVER`, `RtsController.setScriptObserver`). Held here, not only on the
   * viewpoints, for the same reason `exposures` is: `setStartFog` re-sets every viewpoint's
   * reveal both ways, and must not take an observer's away.
   */
  private readonly observers = new Set<number>();
  /** recipient → the players revealed to them (CripplePlayer). Held here rather than only on
   *  the viewpoints so a viewpoint created later inherits it. */
  private readonly exposures = new Map<number, Set<number>>();
  /** Teams with no player viewpoint of their own — creeps, and any side the local client
   *  holds no seat for. Keyed separately so a team is never rebuilt twice. */
  private readonly byTeam = new Map<number, Viewpoint>();
  /** The lobby's slot→team seating, stated by `seat()`. The source of truth for
   *  `Viewpoint.teamOfPlayer`, and the only one that is right before any unit exists. */
  private readonly seats = new Map<number, number>();
  /** Standing fog modifiers, by JASS handle. One counter for the whole match — see the
   *  registry block at the bottom of this class. */
  private readonly modifiers = new Map<number, FogModifier>();
  private nextModifier = 1;
  /** ONE footprint cache for the whole match, shared by every viewpoint — which is where most
   *  of its value is: a 4v4 stamps each unit into its owner's eyes, each vision-sharing ally's,
   *  and any observer's, and all of them want the same cells. See sim/vision.ts SightStamps. */
  private readonly stamps = new SightStamps();

  /** A saved game has just been written over this match: the footprints were cast over ITS
   *  ground and its trees, which a load changes under them (a tree standing again, or felled). */
  forgetFootprints(): void {
    this.stamps.clear();
  }

  constructor(
    private readonly world: VisionWorld,
    private readonly alliances: AllianceTable,
    /** The trees standing right now — read afresh each time a viewpoint is created. */
    private readonly trees: () => Iterable<{ x: number; y: number; blockRadius: number }>,
    private readonly originX: number,
    private readonly originY: number,
    private readonly worldWidth: number,
    private readonly worldHeight: number,
  ) {}

  /** This player's eyes, created (and caught up) on first ask. `team` seeds from whatever the
   *  sim currently says; the caller states it authoritatively via `Viewpoint.setTeam` when the
   *  lobby settles, because at boot there are no units yet to derive it from. */
  viewpointFor(player: number): Viewpoint {
    const existing = this.byPlayer.get(player);
    if (existing) return existing;
    const vp = new Viewpoint(
      player,
      player, // provisional team — see doc comment
      this.world,
      this.alliances,
      this.originX,
      this.originY,
      this.worldWidth,
      this.worldHeight,
      (p) => this.seats.get(p),
    );
    vp.setTeam(vp.teamOfPlayer(player));
    // AFTER initBlockers, deliberately: that call installs a height field and stamps every tree
    // on the map, and each of those would otherwise sweep the shared cache — for a field
    // identical to the one every other viewpoint already has.
    if (this.cliffHeight) vp.initBlockers(this.cliffHeight, this.trees());
    vp.setSightStamps(this.stamps);
    if (this.startFog === "explored") vp.exploreAll();
    else if (this.startFog === "revealall") vp.setRevealAll(true);
    for (const exposed of this.exposures.get(player) ?? []) vp.setExposed(exposed, true);
    this.byPlayer.set(player, vp);
    if (this.observers.has(player)) this.applyObserver(vp, true);
    return vp;
  }

  /** Does `player` know this unit is there: in sight, or a building they remember? What they are
   *  SENT (`visibilityFor`), asked by the sim before it refuses them anything (SimWorld.knownTo).
   *  A player with no eyes of their own in this match is taken to know everything, and is not
   *  given a grid for having been asked. */
  knows(player: number, u: SimUnit): boolean {
    const vp = this.byPlayer.get(player);
    return !vp || visibilityFor(vp, u, (id) => this.world.units.get(id)) !== "omit";
  }

  /** …and is anybody looking at this spot for them (SimWorld.spotSeenBy)? Same rule for a player
   *  with no eyes. */
  looksAt(player: number, x: number, y: number, blockRadius?: number): boolean {
    return !this.byPlayer.get(player)?.fogBlocksAt({ x, y, blockRadius });
  }

  /** Take `player`'s viewpoint out of the set; the answer puts it back (RtsController.asPlayer). */
  without(player: number): () => void {
    const vp = this.byPlayer.get(player);
    this.byPlayer.delete(player);
    return () => void (vp && this.byPlayer.set(player, vp));
  }

  /**
   * Make `player` an OBSERVER, or stop it being one (see `observers`): its viewpoint sees the
   * whole map, and every player's invisible units reach it drawn faded, as they do to their own
   * side (`Viewpoint.setWatcher`). Turned off, the reveal falls back to the lobby's fog mode.
   */
  setObserver(player: number, on: boolean): void {
    if (on) this.observers.add(player);
    else this.observers.delete(player);
    this.applyObserver(this.viewpointFor(player), on);
  }

  isObserver(player: number): boolean {
    return this.observers.has(player);
  }

  private applyObserver(vp: Viewpoint, on: boolean): void {
    vp.setRevealAll(on || this.startFog === "revealall");
    vp.setWatcher(on);
  }

  // --- what a SCRIPT may ask about somebody's eyes (docs/map-compatibility.md pass 4) -------
  //
  // common.j has five of these about a unit and three about a point, and they are five
  // different questions rather than one with variations:
  //
  //     IsUnitVisible   eyes on it RIGHT NOW
  //     IsUnitFogged    in the grey — explored, but nobody is looking
  //     IsUnitMasked    in the black — never explored
  //     IsUnitInvisible these eyes do NOT have it, for any reason (fact 46 — see below)
  //     IsUnitDetected  it is invisible and these eyes see it anyway (True Sight)
  //
  // They answer from the same viewpoint the renderer draws from, so what a script believes a
  // player can see and what that player is actually shown cannot come apart.
  //
  // **`IsUnitVisible` is not `fogHides`.** That one is about DRAWING, and drawing keeps a
  // building you have scouted standing in the fog as a memory — which is right for a model and
  // wrong for this question, because a script asking "can this player see it" while the answer
  // is a five-minute-old picture is a script that has been told yes when it means no. This asks
  // for eyes, now: `fogBlocksAt` on the unit's own position, plus the two things that hide a
  // unit from eyes that would otherwise have it — `ShowUnit(false)` and undetected invisibility.

  /** `IsUnitVisible` — has this player eyes on this unit right now? */
  unitVisibleTo(player: number, unitId: number): boolean {
    const u = this.world.units.get(unitId);
    if (!u || u.hidden) return false; // ShowUnit(false) is off the field for everyone
    const vp = this.viewpointFor(player);
    if (vp.invisHides(u)) return false;
    return !vp.fogBlocksAt(u);
  }

  /** `IsUnitFogged` — explored ground, but nobody is looking. Not the same as "not visible":
   *  a unit in the BLACK is masked, not fogged, and the two natives exist to tell them apart. */
  unitFoggedTo(player: number, unitId: number): boolean {
    const u = this.world.units.get(unitId);
    if (!u) return false;
    const vp = this.viewpointFor(player);
    return vp.hasExplored(u) && vp.fogBlocksAt(u);
  }

  /** `IsUnitMasked` — standing on ground this player has never explored. */
  unitMaskedTo(player: number, unitId: number): boolean {
    const u = this.world.units.get(unitId);
    return u ? !this.viewpointFor(player).hasExplored(u) : false;
  }

  /** `IsUnitInvisible` — is this unit out of these eyes' sight, for ANY reason? Despite its
   *  name the native does not ask about the invisibility STATE: it is true for every unit the
   *  player cannot see — in the fog, in the black, hidden by `ShowUnit`, or invisible and
   *  undetected — and false for one the player sees, an invisible unit True Sight has caught
   *  included. Hive "Game & Editor — Facts Megathread" fact 46, measured on Reforged 3.0.x.
   *  So it is exactly the negation of `IsUnitVisible`; a script that means the state asks
   *  `IsUnitDetected` (below) or the buff. A unit that no longer exists is neither. */
  unitInvisibleTo(player: number, unitId: number): boolean {
    if (!this.world.units.has(unitId)) return false;
    return !this.unitVisibleTo(player, unitId);
  }

  /** `IsUnitDetected` — the unit stands under these eyes' True Sight. Invisible or not: on the
   *  1.30.4 client a plain enemy hero inside a Gem's circle answers true (tools/items-lab F). */
  unitDetectedTo(player: number, unitId: number): boolean {
    const u = this.world.units.get(unitId);
    if (!u) return false;
    return !this.viewpointFor(player).seesFor(u.owner) && this.world.playerDetects(player, u);
  }

  /** `IsLocationVisibleToPlayer` and its fogged/masked twins — the same three states asked of
   *  bare ground, where there is no unit to be hidden or invisible. */
  pointVisibleTo(player: number, x: number, y: number): boolean {
    return !this.viewpointFor(player).fogBlocksAt({ x, y });
  }

  pointFoggedTo(player: number, x: number, y: number): boolean {
    const vp = this.viewpointFor(player);
    return vp.hasExplored({ x, y }) && vp.fogBlocksAt({ x, y });
  }

  pointMaskedTo(player: number, x: number, y: number): boolean {
    return !this.viewpointFor(player).hasExplored({ x, y });
  }

  /**
   * Give every seat the lobby knows about its own eyes, at MATCH START
   * (docs/multiplayer.md Phase E item 2). Idempotent — an already-created viewpoint is kept
   * and only has its team restated.
   *
   * Two reasons this happens up front rather than on first ask, and neither is tidiness:
   *
   * 1. **The team comes from the LOBBY here.** `viewpointFor` has to guess it — `teamOfPlayer`
   *    scans the world for a unit that player owns and falls back to the slot number — which is
   *    wrong before the first unit is seeded and wrong forever for a player who owns nothing.
   *    Seating states it, which is what this class's own doc comment always said should happen
   *    "when the lobby settles".
   * 2. **A one-shot `SetFogState` is not replayed onto viewpoints created later** (see
   *    `stampFor`). That hole only exists while viewpoints can appear mid-match. If they all
   *    exist from tick 0, there is no "later" to miss, and the limitation closes without
   *    anybody having to remember every one-shot the match ever fired.
   *
   * The cost is paid up front and is known: ~0.75 ms per viewpoint per rebuild round at 10 Hz
   * (measured at Phase D item 7 — four viewpoints, 3.01 ms per round, Echo Isles scale).
   */
  seat(seats: Iterable<{ player: number; team: number }>): void {
    // Record the whole seating FIRST. `teamOfPlayer` consults this table, so a viewpoint
    // created halfway through the loop must already be able to see the seats that come after
    // it — otherwise seating order would decide whether two allies recognise each other.
    for (const s of seats) this.seats.set(s.player, s.team);
    for (const s of seats) this.viewpointFor(s.player).setTeam(s.team);
  }

  /** Every viewpoint that needs rebuilding. A team-only viewpoint is skipped once some
   *  player's viewpoint has taken over answering for that team — otherwise the same team
   *  would be rebuilt twice a tick, and the two grids could drift apart. */
  *all(): Iterable<Viewpoint> {
    yield* this.byPlayer.values();
    for (const [team, vp] of this.byTeam) if (!this.claimed(team)) yield vp;
  }

  /** Is some PLAYER's viewpoint already answering for this team? */
  private claimed(team: number): boolean {
    for (const vp of this.byPlayer.values()) if (vp.team === team) return true;
    return false;
  }

  /**
   * Can this unit's SIDE see (x, y)? — the question the sim's fog gate (`visibleToTeam`) is
   * asking on behalf of one unit. A unit with an owner looks through its OWNER's eyes, which
   * are that player's own sight plus whatever its allies lend it (`revealsFor`); only a unit
   * with no player slot — a creep — falls back on its TEAM's (`viewpointForTeam`).
   *
   * The team is NOT the owner's eyes, and a campaign is where the two part. A chapter files
   * every computer it does not want on the player's side into ONE force, and a force is a
   * team: NightElf05 puts Player 0, 2, 9, 10 and 11 on team 1, while only some of them share
   * vision. Asked by team, the Druids of the Claw (Player 11) were answered by Player 0's
   * grid — which does not hold a single druid — so a woken bear could not see the Keeper of the
   * Grove striking it from 500 away, took up the fight, lost it to "it went into the fog" the
   * same tick, and stood in the corridor it was sleeping in for good: the Circle of Power
   * behind it out of reach, and the chapter with it (every druid must survive).
   */
  visibleToSide(team: number, owner: number | undefined, x: number, y: number): boolean {
    return this.stateToSide(team, owner, x, y) === FogState.Visible;
  }

  /** …and does that side at least know the ground (`SimWorld.exploredByTeam`)? */
  exploredBySide(team: number, owner: number | undefined, x: number, y: number): boolean {
    return this.stateToSide(team, owner, x, y) !== FogState.Unexplored;
  }

  private stateToSide(team: number, owner: number | undefined, x: number, y: number): FogState {
    const own = owner !== undefined && owner >= 0 ? this.byPlayer.get(owner) : undefined;
    return (own ?? this.viewpointForTeam(team)).vision.stateAt(x, y);
  }

  /**
   * The eyes of a whole TEAM — what the sim's auto-acquisition gate asks (`visibleToTeam`).
   *
   * Prefers an existing PLAYER viewpoint on that team over minting a team-only one. That is
   * not just thrift: it means the local team keeps being answered by the very grid it was
   * always answered by, so this cannot change what the local player's units acquire.
   *
   * A team-only viewpoint is created with `player: -1`, which is deliberate. Creeps are a team
   * with no player slot, and `revealsFor` already keys team membership off `u.team` — the
   * `sharesVisionWith` half needs `owner >= 0` and correctly finds nobody.
   */
  viewpointForTeam(team: number): Viewpoint {
    for (const vp of this.byPlayer.values()) if (vp.team === team) return vp;
    const existing = this.byTeam.get(team);
    if (existing) return existing;
    const vp = new Viewpoint(-1, team, this.world, this.alliances, this.originX, this.originY, this.worldWidth, this.worldHeight);
    if (this.cliffHeight) vp.initBlockers(this.cliffHeight, this.trees());
    vp.setSightStamps(this.stamps);
    if (this.startFog === "revealall") vp.setRevealAll(true);
    // NOT exploreAll: the lobby's start-explored is a courtesy to HUMANS looking at a minimap.
    // Handing it to the creep team would explore ground no creep has walked, and `explored` is
    // not what the acquisition gate reads anyway — but it would be a lie in the grid.
    this.byTeam.set(team, vp);
    return vp;
  }

  /** EVERY viewpoint that holds a grid — the players' and the TEAM-only ones (creeps), the
   *  latter whether or not a player has since claimed the team (`all()` skips those; a grid
   *  that is not rebuilt still has to agree about the terrain, or it is wrong the day it is
   *  asked again). What the terrain says is one fact for all of them: the blockers below are
   *  handed to every grid, because the creeps' line of sight is cut by the same treeline and
   *  their casts land in the same shared SightStamps cache a player's fog replays (#363). */
  private *everyGrid(): Iterable<Viewpoint> {
    yield* this.byPlayer.values();
    yield* this.byTeam.values();
  }

  /** Install the fog's line-of-sight height field on every viewpoint, present and future. */
  initBlockers(cliffHeightAt: HeightSampler): void {
    this.cliffHeight = cliffHeightAt;
    for (const vp of this.everyGrid()) vp.initBlockers(cliffHeightAt, this.trees());
  }

  /** A tree was felled — it stops blocking sight for everyone, the creeps included. */
  onTreeFelled(x: number, y: number, radius: number): void {
    for (const vp of this.everyGrid()) vp.onTreeFelled(x, y, radius);
  }
  /** …and a planted one starts again (MapViewerScene.plantSimTree). */
  onTreePlanted(x: number, y: number, radius: number): void {
    for (const vp of this.everyGrid()) vp.onTreePlanted(x, y, radius);
  }

  /** The lobby's fog mode. A MATCH setting, so it applies to every viewpoint and is
   *  remembered for ones created later — unlike `iseedeadpeople`, which reveals the map to
   *  the one player who typed it and stays on their viewpoint alone. */
  setStartFog(mode: StartFog): void {
    this.startFog = mode;
    for (const vp of this.byPlayer.values()) {
      // revealall is a toggle and is set BOTH ways, so that clearing the mode actually
      // clears it rather than merely declining to apply it to viewpoints created later.
      vp.setRevealAll(mode === "revealall" || this.observers.has(vp.player));
      // explored is sticky by construction — terrain memory is not un-learned — so there is
      // no "off" to apply here. Un-exploring is what a MASKED fog modifier is for.
      if (mode === "explored") vp.exploreAll();
    }
  }

  /** A ONE-SHOT `SetFogState` for `player` — stamped into every viewpoint that renders that
   *  player's fog, which is their own and any team-mate's or shared-vision ally's.
   *
   *  Applies to the viewpoints that exist WHEN IT FIRES, and is not replayed onto ones created
   *  later. That is a real limitation and it is deliberate: a one-shot's lasting effect is on
   *  the sticky `explored`/`seen` layers, so replaying would mean remembering every one-shot
   *  the match ever fired, forever, against the chance that a viewpoint appears afterwards.
   *  Standing modifiers do not have this problem — they are re-stamped on every rebuild by
   *  whoever is listening, which is exactly the distinction the two APIs exist to draw. It
   *  only bites if Phase E creates player viewpoints lazily mid-match rather than at match
   *  start; creating them at start is both easier and what removes this note. */
  stampFor(player: number, area: FogArea, state: FogState): void {
    for (const vp of this.byPlayer.values()) if (vp.seesFor(player)) vp.stampArea(area, state);
  }

  /** blizzard.j `CripplePlayer`: reveal `player`'s units to `recipient`, wherever they stand.
   *
   *  Recorded on the SET rather than pushed straight at a viewpoint, so that it does not
   *  conjure one. Exposure is standing state — it lasts until the cripple timer is cleared —
   *  so a viewpoint created later must inherit it, the same way it inherits the height field
   *  and the lobby's fog mode. Creating twelve grids to record a flag would have made every
   *  melee match pay item 7's cost early and by accident. */
  setExposed(recipient: number, player: number, flag: boolean): void {
    let set = this.exposures.get(recipient);
    if (!set) this.exposures.set(recipient, (set = new Set()));
    if (flag) set.add(player);
    else set.delete(player);
    this.byPlayer.get(recipient)?.setExposed(player, flag);
  }

  /** Advance every viewpoint's rebuild clock. Returns those that actually rebuilt, so the
   *  caller can follow up on its own (the controller re-prunes its selection). */
  /** Every viewpoint paired with the player it belongs to — the shape `GhostMemory` wants, so
   *  it can ask each seat "were you watching?" without importing `VisionSet`. Kept here rather
   *  than built at the call site because `all()` already knows the pairing and a caller
   *  re-deriving it would be a second answer to who is seated. */
  *viewerSeats(): Iterable<{ player: number; viewer: Viewpoint }> {
    for (const vp of this.all()) yield { player: vp.player, viewer: vp };
  }

  /** Rebuild every viewpoint NOW, off-clock — for a world held at the start gate, which must
   *  be lit before the loading screen lets anybody in but owes no stagger phase a step
   *  (RtsController.settleHeld). The 10 Hz clocks are untouched, so the first `tick` after the
   *  release rebuilds and staggers exactly as it would have. */
  rebuildAll(): Viewpoint[] {
    const all = [...this.all()];
    for (const vp of all) vp.rebuild(this.modifiers.values());
    return all;
  }

  tick(dt: number): Viewpoint[] {
    const rebuilt: Viewpoint[] = [];
    // The modifier registry is iterated once per viewpoint, so it must be re-iterable — a
    // Map's .values() is, a bare generator is not.
    for (const vp of this.all()) if (vp.tick(dt, this.modifiers.values())) rebuilt.push(vp);
    return rebuilt;
  }

  // --- the fog-modifier registry (docs/multiplayer.md Phase E item 1e) ---------------------
  //
  // This lived on `RtsController` because "modifier ids are one global handle space shared
  // with JASS, so N viewpoints minting their own would collide". That is true, and it argues
  // against putting the registry on `Viewpoint` — not against putting it HERE. A `VisionSet` is
  // a single object that owns every viewpoint, so one counter on it is exactly the one global
  // handle space the constraint asks for, and the authority stops needing a controller to
  // answer a fog native.
  //
  // Standing modifiers are still not "routed" anywhere: `tick` offers the whole registry to
  // every viewpoint and each keeps the ones its own `seesFor` accepts. That is what makes an
  // ally's modifier show up in your fog and an opponent's not.

  /** CreateFogModifierRect / CreateFogModifierRadius[Loc] — created STOPPED (the native does
   *  not start it; FogModifierStart does). Returns the modifier's id. */
  createFogModifier(m: Omit<FogModifier, "running">): number {
    const id = this.nextModifier++;
    this.modifiers.set(id, { ...m, running: false });
    return id;
  }
  fogModifierStart(id: number): void {
    const m = this.modifiers.get(id);
    if (!m) return;
    m.running = true;
    // A modifier that LIGHTS ground explores it the moment it starts, not at the next rebuild.
    // The campaigns lean on exactly that: Blackrock & Roll's Blademaster and Ravages of the
    // Plague's Fountain of Health are both
    //     call CreateFogModifierRadiusLocBJ( true, …, FOG_OF_WAR_VISIBLE, <spot>, 1024.00 )
    //     call DestroyFogModifier( GetLastCreatedFogModifier() )
    //     call PingMinimapLocForForce( …, <spot>, 7.00 )
    // — started and destroyed on adjacent lines, so a modifier that only ever acted inside
    // `rebuild` was gone before any rebuild saw it and the pinged spot stayed black on the
    // minimap. Stamped now, the sticky `explored`/`seen` layers keep it; `visible` is
    // recomputed at the next rebuild, so the spot falls back to fog as it does in the game.
    // MASKED is left to the rebuild: stamping it would ERASE exploration for good, where a
    // masked modifier is something that is undone when it goes.
    const state = fogStateOf(m.state);
    if (state !== FogState.Unexplored) this.stampFor(m.player, m.area, state);
  }
  fogModifierStop(id: number): void {
    const m = this.modifiers.get(id);
    if (m) m.running = false;
  }
  destroyFogModifier(id: number): void {
    this.modifiers.delete(id);
  }

  /**
   * FogEnable / FogMaskEnable — the grey veil and the black mask.
   *
   * These are GLOBAL natives, and they now actually behave that way: every viewpoint gets the
   * switch. They used to reach only the local one, which was invisible while a single viewpoint
   * existed and became wrong the moment item 2 seated the rest — a map script disabling fog for
   * a cinematic would have left every other seat's grid untouched, so a host answering for them
   * would still have been filtering their world by a fog the script had turned off.
   *
   * Applying to ALL is a superset of applying to local, so the local player sees exactly what it
   * saw. Recorded as a deliberate behaviour change all the same, because it is one.
   */
  setFogEnabled(on: boolean): void {
    for (const vp of this.all()) vp.setFogEnabled(on);
  }
  setFogMaskEnabled(on: boolean): void {
    for (const vp of this.all()) vp.setFogMaskEnabled(on);
  }

  /** IsFogEnabled / IsFogMaskEnabled — what a cinematic saves on the way in and restores on
   *  the way out (7.24). Any viewpoint answers, because the setters above keep them all in
   *  step; `true` is the default a match starts from when nothing has been seated yet. */
  isFogEnabled(): boolean {
    for (const vp of this.all()) return vp.isFogEnabled();
    return true;
  }
  isFogMaskEnabled(): boolean {
    for (const vp of this.all()) return vp.isFogMaskEnabled();
    return true;
  }
}
