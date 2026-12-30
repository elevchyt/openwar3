import { isOffField, type SimUnit } from "../sim/world";
import type { Viewpoint } from "./viewpoint";
import type { MinimapTone } from "./allyColor";

// What the minimap shows, asked for ONE viewpoint (docs/multiplayer.md Phase E item 3b).
//
// These lived on `RtsController`. After item 3 made them read `sim.units` instead of the local
// client's render records, they touched no `Entry`, no model and no DOM — they were authority-side
// data wearing a client-side address. That address was not free: `rts.ts` imports
// `mdx-m3-viewer`, so nothing here could be reached from a headless test, and item 3 shipped a
// behaviour-changing move whose only verification was "the browser looks the same".
//
// The point of the move is therefore testability rather than tidiness: the property that matters —
// these answer for a viewpoint whose client rendered nothing — is exactly the one a single
// running client cannot demonstrate.

/**
 * One coloured dot: a world position, the owner it takes its colour from, and — for the
 * viewpoint's OWN screen — the friend-or-foe `tone` that colour is overridden by.
 *
 * `tone` is filled in by `RtsController.dots`, not here: it is a property of who is LOOKING
 * (game/allyColor.ts), where everything in this file is a property of the world. It is on the
 * record rather than resolved to a colour so that the colours themselves stay in one place,
 * the game's own `[FogOfWar]` palette (data/gameplayConstants.ts).
 */
export interface MinimapDot {
  x: number;
  y: number;
  owner: number;
  tone?: MinimapTone;
  /** A HERO — drawn as `UI\Minimap\MiniMap-Hero.mdx` (war3skins `MinimapHero`) over the plain
   *  dots rather than as one of them. A fact about the unit, so it is set here with the dot. */
  hero?: boolean;
  /** A STRUCTURE, whose square is twice a unit's (ui/hud.ts BUILDING_DOT). */
  building?: boolean;
}

/** The slice of the world the minimap reads. Narrow on purpose, the same discipline as
 *  `VisionWorld`: this must never become a second handle on the whole `SimWorld`. */
export interface MinimapWorld {
  readonly units: ReadonlyMap<number, SimUnit>;
}

/**
 * Is this unit off the minimap for `vp` right now?
 *
 * Two different kinds of reason, and keeping them apart is the whole point. A unit inside a gold
 * mine, in a burrow, swallowed by a Kodo or removed is gone for EVERYONE — no viewpoint sees it.
 * Fog and invisibility depend on who is looking. `Entry.hidden` on the render record is the sum of
 * both, computed once for the local viewpoint, which is exactly right for the client drawing it
 * and useless for asking about anybody else.
 */
export function hiddenFor(vp: Viewpoint, u: SimUnit): boolean {
  if (isOffField(u)) return true;
  return vp.fogHides(u) || vp.invisHides(u);
}

/**
 * The coloured unit dots, for one viewpoint.
 *
 * Your own dots survive the FOG test (`u.owner === vp.player`): WC3 always shows you your own
 * army on the minimap, including units standing in a corner nobody has looked at for a minute.
 * Your own, not your team's — an ALLY's units are on the minimap because you can see them (they
 * share their sight with you, or yours reaches them), and where a map allies you without sharing
 * vision they are not on it at all. Chapter one of Terror of the Tides grants exactly that, and
 * the team form painted its villagers and prisoners across a map you had not walked.
 *
 * What that clause must NOT survive is `isOffField` — and it used to (Phase E item 3c). The
 * clause looks like it is about fog, but `Viewpoint.fogHides` already returns false for your own
 * team on explored ground before it consults the grid, so fog was never what it overrode. The only thing it could
 * override was the viewpoint-independent half of `hiddenFor`, which meant a peasant inside a
 * gold mine and a peon inside a burrow each painted a dot at the spot they walked in from.
 * **Measured in the real client: they get no dot.** So the off-field test is applied
 * first, on its own, and the own-team clause is left doing only the fog job it reads like.
 *
 * A unit that asks for no dot (SimUnit.hideOnMinimap) gets none, its owner's screen included.
 *
 * …and nor does one of yours standing on UNEXPLORED ground. Only a 0-sight unit can (anything
 * with sight lifts the black mask under itself), and the real 1.30.4 client draws such a unit
 * neither on the map nor on the minimap (probed 2026-12-19; VisionMap.reveal) — With Courage
 * to Battle's alchemy table, shut in a dungeon the player has not yet opened.
 *
 * Neutral-passive units — critters, shops, the neutral buildings — never get a dot. They are
 * furniture, and `minimapIcons` paints the ones that get an icon instead.
 */
export function minimapDots(world: MinimapWorld, vp: Viewpoint): MinimapDot[] {
  const out: MinimapDot[] = [];
  for (const u of world.units.values()) {
    if (u.neutralPassive) continue;
    // …and a Mechanical Critter is furniture to anybody it is disguised from (SimUnit.critterGuise;
    // the client's copy arrives already named Neutral Passive and is caught by the line above).
    if (u.critterGuise && !vp.seesFor(u.owner)) continue;
    if (isOffField(u) || u.hideOnMinimap) continue;
    if (!hiddenFor(vp, u) || (u.owner === vp.player && vp.hasExplored(u))) out.push({ x: u.x, y: u.y, owner: u.owner, hero: !!u.isHero, building: !!u.building });
  }
  return out;
}

/** The fields `dotsFromSnapshot` reads — a structural slice of `UnitSnapshot`, so this file
 *  needs no import of it and a test can hand it a literal. */
export interface SnapshotDotUnit {
  x: number;
  y: number;
  owner: number;
  isHero?: boolean;
  neutralPassive: boolean;
  inMine: boolean;
  insideBuild: boolean;
  inBurrow: boolean;
  devouredBy: number;
  vanished: boolean;
  hidden: boolean;
  hideOnMinimap?: boolean;
  building?: unknown;
}

/**
 * The coloured dots, drawn straight from a per-recipient snapshot (docs/multiplayer.md item 10c).
 *
 * This is the client half of the same picture `minimapDots` computes on the host — and there is
 * **NO fog test here**, deliberately, which is the whole point of rendering from the payload.
 * The snapshot arrived AoI-filtered (item 6): it already contains exactly the units this player
 * is allowed to see, and only those. Re-applying `hiddenFor` would be asking a fog grid the
 * authority already consulted, and a client that could DECIDE its own fog is a client that can
 * turn it off — the maphack the whole per-recipient design exists to prevent. So the client
 * draws what it was sent, and the only local decisions left are the two that are facts about the
 * unit rather than about who may see it: neutral-passive furniture and off-the-field units get
 * no dot, exactly as on the host, through the SAME `isOffField`.
 */
export function dotsFromSnapshot(units: readonly SnapshotDotUnit[]): MinimapDot[] {
  const out: MinimapDot[] = [];
  for (const u of units) {
    if (u.neutralPassive) continue;
    if (isOffField(u) || u.hideOnMinimap) continue;
    out.push({ x: u.x, y: u.y, owner: u.owner, hero: !!u.isHero, building: !!u.building });
  }
  return out;
}

export const ICON_GOLD_MINE = "UI\\MiniMap\\minimap-gold.blp";
export const ICON_NEUTRAL_BUILDING = "UI\\MiniMap\\MiniMap-NeutralBuilding.blp";

/** One persistent glyph: where it stands, the game's art for it and, for a neutral building,
 *  which one it is (what a melee map's lettered house is picked by — ui/minimapMarkers.ts). */
export interface MinimapGlyph { x: number; y: number; icon: string; typeId?: string }

/**
 * Persistent minimap glyphs: each world position and the BLP to stamp there.
 *
 * **A glyph is EXPLORED-gated: it appears the moment the black mask lifts off its tile, and stays
 * for good after** (issue #71). Phase D left "should these be fog-gated?" open, Phase E item 4
 * closed it as "no gate, measured against the real client", and that close was wrong — the
 * session it was measured in ran the dev default `?dev&fog=explored`, where the whole map is
 * explored from tick 0 and every gate is invisible. The developer re-checked under normal fog:
 * a gold mine, a tavern, a fountain is NOT on the minimap until something of yours has been
 * there. Scouting expansions is the point of scouting.
 *
 * `explored`, not `visible`, is the gate, and the difference is the whole behaviour: you walk
 * past a mine once and its glyph stays on your minimap forever, the same way the terrain image
 * behind it does. So this asks `Viewpoint.hasExplored` — the very state the minimap's own fog
 * veil is painted from, which is what guarantees a glyph is never stamped onto a black tile.
 *
 *  · Gold mines wear `MiniMap-Goldmine.mdx`'s texture. (The client swaps in
 *    `minimap-gold-haunted`/`-entangled` once a mine is claimed; we do not model the claimed-mine
 *    unit yet, so every mine draws the plain icon.)
 *  · A neutral building wears the house glyph only if its `unitUI` row sets `nbmmIcon` — the
 *    useful ones (tavern, shops, mercenary camp, fountains, goblin laboratory) do; the scenery
 *    ones (murloc/gnoll huts, city buildings) do not, and fall through to a plain neutral dot.
 *
 * Takes `u.typeId` from the sim rather than the render record's copy, for the same reason as
 * `minimapDots`: a machine that drew nothing still has to be able to answer.
 *
 * This is a PRESENTATION gate, not a secrecy one, and on a client it is asked of that client's
 * own fog grid — the same one it veils its minimap with. Mine positions and neutral-building
 * records still ride every payload (`snapshotFor`: a mine is map-placement furniture, and a
 * frozen client that deleted its shops would lose their models and splats too), so hiding an
 * unexplored mine on the WIRE is a separate job; see docs/multiplayer.md item 4.
 */
export function minimapIcons(
  world: MinimapWorld & { readonly mines: ReadonlyMap<number, { x: number; y: number }>; readonly altMinimapIcon?: string },
  registry: { get(typeId: string): { minimapIcon?: boolean } | undefined },
  vp: Viewpoint,
): MinimapGlyph[] {
  const out: MinimapGlyph[] = [];
  for (const m of world.mines.values()) {
    if (vp.hasExplored(m)) out.push({ x: m.x, y: m.y, icon: ICON_GOLD_MINE });
  }
  for (const u of world.units.values()) {
    // The "special minimap icon" a script switched on for this unit (`UnitSetUsesAltIcon`), in
    // the art `SetAltMinimapIcon` named — a unit, so it is drawn where the unit can be SEEN
    // rather than where the ground was once explored. Nothing is drawn until a script names
    // the art: the game ships no default icon worth inventing a path for.
    if (u.altIcon) {
      if (world.altMinimapIcon && !hiddenFor(vp, u)) out.push({ x: u.x, y: u.y, icon: world.altMinimapIcon });
      continue;
    }
    if (!u.neutralPassive || u.building == null) continue;
    if (!registry.get(u.typeId)?.minimapIcon) continue;
    if (!vp.hasExplored(u)) continue;
    out.push({ x: u.x, y: u.y, icon: ICON_NEUTRAL_BUILDING, typeId: u.typeId });
  }
  return out;
}

/** World units — `MiscGame` CreepCallForHelp. Two creeps whose GUARD POSTS are within this of each
 *  other are one MARKER. Not the camp a fight pulls in (world.ts `sameCamp`, 26 pathing cells =
 *  832): on Test Area.w3x the real client marks a Forest Troll camp and a Gnoll camp 826 apart
 *  as TWO camps here, yet a blow on the trolls brings the Gnolls (docs/creeps.md). */
const CAMP_LINK = 600;

/** One creep as the clustering sees it: its id, its guard post and its level. */
interface Creep {
  id: number;
  gx: number;
  gy: number;
  level: number;
}

interface Camp {
  x: number;
  y: number;
  level: number;
  members: number[];
  /** Where those members STOOD — their guard posts, kept after they die.
   *  `markers` asks the fog about this ground to decide whether a viewpoint has actually
   *  WATCHED the camp fall; a dead creep is out of `world.units` and can no longer say
   *  where it was. */
  posts: Array<{ x: number; y: number }>;
  /** A camp whose creeps are all dead and whose ground has since been taken by a NEW camp
   *  (`CreepCamps.adopt`): the new one speaks for the spot. Kept in the list — a camp's INDEX
   *  is its name (`witnessed`) — and never marked. */
  superseded?: boolean;
}

/**
 * Creep-camp difficulty markers.
 *
 * WC3 groups a map's Neutral Hostile creeps into camps and marks each on the minimap with a dot
 * coloured by the camp's COMBINED level — green 1–9, yellow 10–19, red 20+ (Liquipedia "Creeps").
 * The level is fixed map data: computed once from the placed creeps and never recomputed, so the
 * colour does not drift as the camp is whittled down.
 *
 * A class rather than a function because the clustering is cached — guard posts do not move —
 * and only ever ADDED to, for the creeps a map's script makes after the start (`arrived`).
 */
export class CreepCamps {
  private camps: Camp[] | null = null;
  /** Creeps have arrived since the list was last brought up to date (`arrived`). */
  private stale = false;
  /** Every creep id a camp has ever counted, alive or dead — what makes a newcomer one. */
  private readonly counted = new Set<number>();

  constructor(private readonly world: MinimapWorld) {}

  /** Drop the cache, so the next ask re-clusters. For a fresh match. */
  reset(): void {
    this.camps = null;
    this.stale = false;
    this.counted.clear();
  }

  /**
   * A creep came into the world — placed by the map as it loads, or made by its SCRIPT at any
   * point after (`RtsController.createScriptUnit`). The next ask takes it in.
   *
   * The second half is the one that was missing. A map may place no creeps at all and have
   * its triggers make every one of them: DotA's neutral camps are `CreateUnit` calls thirty
   * seconds in, and again every minute a camp stands empty. The list was clustered once, on
   * the first frame, out of nothing — so that map had no camps for the whole match, on the
   * minimap or anywhere else that asks (`all`).
   */
  arrived(): void {
    this.stale = true;
  }

  /** The list, brought up to date: clustered from scratch the first time, and after that only
   *  ADDED to (`adopt`) — a camp's index is its name, so nothing already in it may move. */
  private sync(): Camp[] {
    if (!this.camps) {
      this.camps = this.cluster(this.newcomers());
      this.stale = false;
    } else if (this.stale) {
      this.stale = false;
      this.adopt(this.camps, this.newcomers());
    }
    return this.camps;
  }

  /** The living creeps no camp has counted yet — and from here on, counted. */
  private newcomers(): Creep[] {
    const creeps: Creep[] = [];
    // `u.level`, not the render `Entry`'s. The two agree by construction — both are copied from
    // `def.level` at seed time — and only this one survives on a machine that drew nothing.
    for (const u of this.world.units.values()) {
      // A camp is the creatures guarding it. A Neutral Hostile STRUCTURE is a creep too (it
      // has to be — Human03 is won by destroying one), but it is level 0 and walks nowhere,
      // so on its own it would be a level-0 "camp" — a green marker over a granary, and a
      // target for every `GetCreepCamp(0, …)` a computer asks.
      if (!u.isCreep || u.building || this.counted.has(u.id)) continue;
      this.counted.add(u.id);
      creeps.push({ id: u.id, gx: u.guardX, gy: u.guardY, level: u.level });
    }
    return creeps;
  }

  /**
   * Take creeps that arrived after the list was built.
   *
   * One that stands within `CAMP_LINK` of a camp that still has somebody alive JOINS it — a
   * script reinforcing a camp is reinforcing that camp. The rest are clustered among
   * themselves into NEW camps at the end of the list, and a new camp standing on the ground of
   * one whose creeps are all dead SUPERSEDES it: that is a respawn, and without the flag the
   * old entry would go on being marked ("stale and honest", see `markers`) underneath the new
   * one for every viewpoint that never watched it fall.
   */
  private adopt(camps: Camp[], creeps: Creep[]): void {
    if (!creeps.length) return;
    const link2 = CAMP_LINK * CAMP_LINK;
    const near = (ax: number, ay: number, bx: number, by: number): boolean => (ax - bx) * (ax - bx) + (ay - by) * (ay - by) <= link2;
    const loose: Creep[] = [];
    for (const c of creeps) {
      const home = camps.find((camp) => !camp.superseded && camp.posts.some((p) => near(p.x, p.y, c.gx, c.gy)) && camp.members.some((id) => this.world.units.has(id)));
      if (!home) {
        loose.push(c);
        continue;
      }
      // The centre is the mean of the posts, as `cluster` makes it.
      const n = home.posts.length;
      home.x = (home.x * n + c.gx) / (n + 1);
      home.y = (home.y * n + c.gy) / (n + 1);
      home.level += c.level;
      home.members.push(c.id);
      home.posts.push({ x: c.gx, y: c.gy });
    }
    for (const fresh of this.cluster(loose)) {
      for (const old of camps) {
        if (old.superseded || !near(old.x, old.y, fresh.x, fresh.y)) continue;
        if (!old.members.some((id) => this.world.units.has(id))) old.superseded = true;
      }
      camps.push(fresh);
    }
  }

  /** Cluster creeps into camps: union-find over the "same camp" relation. */
  private cluster(creeps: Creep[]): Camp[] {
    const parent = creeps.map((_, i) => i);
    const find = (i: number): number => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    };
    const link2 = CAMP_LINK * CAMP_LINK;
    for (let i = 0; i < creeps.length; i++) {
      for (let j = i + 1; j < creeps.length; j++) {
        const dx = creeps[i].gx - creeps[j].gx;
        const dy = creeps[i].gy - creeps[j].gy;
        if (dx * dx + dy * dy <= link2) parent[find(i)] = find(j);
      }
    }
    const groups = new Map<number, { sx: number; sy: number; level: number; members: number[]; posts: Array<{ x: number; y: number }> }>();
    for (let i = 0; i < creeps.length; i++) {
      const r = find(i);
      const g = groups.get(r) ?? { sx: 0, sy: 0, level: 0, members: [], posts: [] };
      g.sx += creeps[i].gx;
      g.sy += creeps[i].gy;
      g.level += creeps[i].level;
      g.members.push(creeps[i].id);
      g.posts.push({ x: creeps[i].gx, y: creeps[i].gy });
      groups.set(r, g);
    }
    return [...groups.values()].map((g) => ({
      x: g.sx / g.members.length,
      y: g.sy / g.members.length,
      level: g.level,
      members: g.members,
      posts: g.posts,
    }));
  }

  /**
   * Every camp on the map, clustered — no viewpoint, no fog.
   *
   * This is what the melee AI picks its creeping targets out of (`GetCreepCamp(min, max,
   * flyers_ok)`, src/ai/). Deliberately NOT the same question `markers` answers: that one is
   * "what may this player be shown", and the AI is on the authority's side of the fog, where
   * the engine's own creep-camp table always was. Members that have died are left in the list
   * — callers filter them, exactly as `markers` does, because a camp is gone when its last
   * creep is and the clustering itself never changes.
   */
  all(): ReadonlyArray<{ x: number; y: number; level: number; members: number[] }> {
    return this.sync();
  }

  /**
   * Camps this viewpoint has WATCHED fall — indices into `camps`, one set per pair of eyes.
   *
   * A camp dying is a fact about the world; a camp being KNOWN to have died is a fact about a
   * player, so it is remembered per viewpoint and not on the camp. Sticky, because knowledge
   * is: once you have stood on the empty ground the marker never comes back, however long you
   * stay away afterwards.
   *
   * A `WeakMap` so a viewpoint that goes away takes its memory with it; the camp list itself is
   * built once and never re-clustered, so an INDEX is a stable name for a camp.
   */
  private readonly witnessed = new WeakMap<Viewpoint, Set<number>>();

  /**
   * The camps `vp` should be shown a marker for.
   *
   * **Only a viewpoint that was given the whole map gets any** (issue #71). A camp marker is not
   * a memory of a camp you found — it is a difficulty rating for a camp you have not fought,
   * which is map-public knowledge of the same kind as the loading-screen preview. Under normal
   * WC3 fog the map is not public, so there are no markers at all: an unscouted camp is black
   * ground, and a scouted-then-abandoned one is black ground again. Discovering a camp does not
   * earn its dot — that was the bug. `knowsWholeMap` is true for the lobby's `explored` and
   * `revealall` modes (and `iseedeadpeople`), which is where the markers came from all along.
   *
   * Past that gate: a camp with a creep this viewpoint can currently SEE gets no marker — the
   * creep speaks for itself through `dots()`, and the marker stands in for camps you know are
   * there but cannot presently see.
   *
   * **A camp is only "cleared" once these eyes have SEEN it cleared.** Being handed the map is
   * being handed the map as it was placed, not a live feed of what is happening on it: the
   * whole point of the fog is that what an opponent does inside it is theirs. Dropping the
   * marker the instant the last creep died — off `world.units`, which is the authority's
   * knowledge and nobody's eyes — announced somebody else's creeping across the map: a marker
   * winking out on a start-explored minimap said "an enemy is at that expansion, right now",
   * which is exactly the scouting a player is supposed to have to go and do. So the death is
   * only believed while the camp's own ground is in sight (`watching`), and until then the
   * marker stands, stale and honest — the same memory the terrain, the last-seen buildings and
   * the neutral glyphs are already drawn from.
   */
  markers(vp: Viewpoint): Array<{ x: number; y: number; level: number }> {
    if (!vp.knowsWholeMap) return [];
    const camps = this.sync();
    let known = this.witnessed.get(vp);
    const out: Array<{ x: number; y: number; level: number }> = [];
    for (let i = 0; i < camps.length; i++) {
      if (known?.has(i)) continue; // watched it fall: gone for good
      const camp = camps[i];
      if (camp.superseded) continue; // a new camp stands here and speaks for the spot
      const alive = camp.members.filter((id) => this.world.units.has(id));
      if (alive.length === 0) {
        // Cleared — but only OUR eyes on the spot make that our news. Note the marker is still
        // suppressed the frame we do look, so it never survives the look that ends it.
        if (this.watching(vp, camp)) {
          if (!known) this.witnessed.set(vp, (known = new Set<number>()));
          known.add(i);
          continue;
        }
        out.push({ x: camp.x, y: camp.y, level: camp.level });
        continue;
      }
      if (alive.some((id) => !hiddenFor(vp, this.world.units.get(id)!))) continue;
      out.push({ x: camp.x, y: camp.y, level: camp.level });
    }
    return out;
  }

  /**
   * Does this viewpoint have eyes on the camp's ground right now?
   *
   * `fogBlocksAt` rather than `hasExplored`, because explored is precisely what a
   * start-explored match hands out for free and this has to mean "something of mine is looking".
   * Asked of the camp's CENTRE and of each member's guard post: a camp is up to `CAMP_LINK`
   * across, its centre can sit behind a cliff or in the middle of a treeline, and walking in on
   * one end of an empty camp is seeing it is empty.
   */
  private watching(vp: Viewpoint, camp: Camp): boolean {
    if (!vp.fogBlocksAt(camp)) return true;
    return camp.posts.some((p) => !vp.fogBlocksAt(p));
  }
}
