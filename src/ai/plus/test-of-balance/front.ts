import type { SimUnit } from "../../../sim/world";
import { dist, type Pt } from "./map";

// Computer+ on Test of Balance — WHO STANDS IN FRONT: when the hero leaves a fight, and what its
// summons and illusions are for. The rulings here are the developer's (2026-12-14): a hero the
// monsters are not looking at fights on, only one at death's door runs outright, and the bodies a
// hero can afford to lose go in before the hero does. Every number is OURS; none is the map's.
//
// Kept apart from index.ts as plain functions of what they are told, so that the rules can be
// pinned headless (tools/tests/ai-plus-balance-test.cjs).

/** Below this the hero RUNS from anything near it, whoever that is hitting. */
export const RUN_HP = 0.1;
/** A hero that has backed off goes back in at this, as long as the monsters are on somebody else. */
export const REENGAGE_HP = 0.25;
/** BACKING OFF: what it starts at with something ON the hero, and what it ends at while something
 *  still is — and the same two for the LAST hero standing, whose fall ends the game
 *  (`lose_condition`). */
export const RETREAT_HP = 0.35;
export const RETURN_HP = 0.6;
export const LAST_RETREAT_HP = 0.5;
export const LAST_RETURN_HP = 0.75;

/** …and for a MAGE that is not the party's tank (`standsBack`): it is not there to take blows. */
export const MAGE_RETREAT_HP = 0.55;
export const MAGE_RETURN_HP = 0.75;
export const MAGE_REENGAGE_HP = 0.4;

/** `run`: out, whatever the monsters are doing. `back`: out, because they are on this hero. */
export type Stance = "fight" | "back" | "run";

export interface Danger {
  hp: number;
  was: Stance;
  /** A monster aimed at this hero and near enough to be hitting it (or about to). */
  aimed: boolean;
  /** A monster after this hero at any distance that matters. */
  chased: boolean;
  /** A monster close by with nobody in hand: the next thing it picks may be this hero. */
  loose: boolean;
  /** Anything of the monsters' about at all. */
  near: boolean;
  /** Is it the last hero standing? */
  last: boolean;
  /** Is it a mage with somebody else to take the blows (`standsBack`)? */
  mage?: boolean;
}

/**
 * FIGHT, BACK OFF or RUN.
 *
 * It is the AGGRO that decides, not the life alone. A hero at a third of its life with every
 * monster busy on another player, a summon or an illusion is in no danger, and one that walked
 * away from that fight left its side a hero short — so it fights on, and one that had backed off
 * turns round at `REENGAGE_HP`. With something on it, the hero backs off as it always did. Under
 * `RUN_HP` none of that is asked: one blow meant for somebody else (a splash, a nova) is the end.
 */
export function stanceOf(d: Danger): Stance {
  if (d.hp < RUN_HP && d.near) return "run";
  const out = Math.max(d.last ? LAST_RETREAT_HP : RETREAT_HP, d.mage ? MAGE_RETREAT_HP : 0);
  if (d.was === "fight") return d.hp < out && (d.aimed || d.loose) ? "back" : "fight";
  if (d.hp >= Math.max(d.last ? LAST_RETURN_HP : RETURN_HP, d.mage ? MAGE_RETURN_HP : 0)) return "fight";
  return !d.chased && !d.loose && d.hp >= (d.mage ? MAGE_REENGAGE_HP : REENGAGE_HP) ? "fight" : "back";
}

/**
 * DOES THIS HERO KEEP OUT OF THE FRONT? A mage does (the developer, 2026-12-24: "they must try not to
 * engage in combat to tank a lot (unless they are the highest HP player)"). The tank is whoever has
 * the most life to lose — the MAXIMUM, which does not change hands with every blow. A mage on its own
 * keeps back too: there is nobody it would be tanking for.
 */
export function standsBack(mage: boolean, hero: { id: number; maxHp: number }, heroes: readonly { id: number; maxHp: number }[]): boolean {
  if (!mage) return false;
  const others = heroes.filter((h) => h.id !== hero.id);
  return !others.length || others.some((h) => h.maxHp > hero.maxHp);
}

/** A mage walks from a melee monster while it is nearer than this (hull to hull, past its reach)… */
export const MAGE_GAP = 300;
/** …stops to shoot only with this much between them… */
const SAFE_SHOT = 110;
/** …and, chased by one it cannot shake, turns and shoots after this long anyway. */
const CAUGHT = 1;

/**
 * KITING, a mage's: the shot is taken when the weapon is ready and there is room for it, and every
 * moment the weapon is NOT ready is spent walking. True: walk now. A swing already begun is finished —
 * walking out of one is a shot thrown away.
 */
export function mageWalks(k: { gap: number; ready: boolean; swinging: boolean; walked: number }): boolean {
  if (k.gap >= MAGE_GAP || k.swinging) return false;
  return !(k.ready && (k.gap > SAFE_SHOT || k.walked >= CAUGHT));
}

/**
 * Is this a body the hero can SPEND — a summon, an illusion of itself, one of the guardians the map
 * gives as a reward (an ordinary creature `CreateNUnitsAtLoc` makes for the seat, so not a summon to
 * the engine), or the creature a Key of Balance calls? Told apart from the map's dummies by what a
 * dummy is: every one of them (`h000`, `h009`, `h017`…) is a locust or carries `Avul`. A ward is
 * no front line either — it cannot walk.
 */
export function isMinion(
  u: Pick<SimUnit, "owner" | "isHero" | "isIllusion" | "isPeon" | "locust" | "invulnerable" | "hidden" | "speed"> & { building: unknown; weapon: unknown },
  player: number,
): boolean {
  if (u.owner !== player || u.building || u.hidden || u.locust || u.invulnerable || u.isPeon) return false;
  return (!u.isHero || u.isIllusion) && u.speed > 0 && !!u.weapon;
}

type Foe = Pick<SimUnit, "id" | "x" | "y" | "targetId">;

/** How much it weighs, in a minion's choice of target, that a monster is on ITS HERO — more than
 *  anything else by a long way: taking the blows is what the minion is for. */
const ON_HERO = 4;
const HERO_TARGET = 1.5;
const ON_PILLAR = 1.5;
const KEEP = 1;

/** What a minion wants to hit: whatever is on its hero, then what the hero is hitting, then what is
 *  on the pillar — and of those, what is near. */
export function minionScore(f: Foe, m: Pt & { targetId: number | null }, heroId: number, heroTarget: number, pillarId: number): number {
  let v = -dist(f, m) / 450;
  if (f.targetId === heroId) v += ON_HERO;
  if (f.id === heroTarget) v += HERO_TARGET;
  if (pillarId && f.targetId === pillarId) v += ON_PILLAR;
  if (f.id === m.targetId) v += KEEP;
  return v;
}

/** A minion this near the hero is one that can go in ahead of it. */
export const LEAD_NEAR = 900;
/** …and the hero waits on it no longer than this, once a fight. */
export const LEAD_PATIENCE = 4;

/**
 * SHOULD THE HERO LET ITS MINIONS GO FIRST? Yes while one is near enough to lead, the target is
 * still a walk away, and no monster has taken a minion yet. Not with a monster already on a hero
 * or the pillar (`urgent`): that one is being answered late as it is.
 */
export function letThemLead(a: {
  minions: readonly (Pt & { id: number })[];
  foes: readonly Foe[];
  hero: Pt;
  target: Pt;
  /** The hero's own weapon range. */
  reach: number;
  urgent: boolean;
  waited: number;
}): boolean {
  if (a.urgent || a.waited > LEAD_PATIENCE || dist(a.hero, a.target) <= a.reach + 120) return false;
  const able = a.minions.filter((m) => dist(m, a.hero) <= LEAD_NEAR);
  if (!able.length) return false;
  return !a.foes.some((f) => a.minions.some((m) => m.id === f.targetId));
}

/** Monsters that do not fit in this much of the circle round the pillar are coming from more than one
 *  SIDE… */
const ONE_SIDE = (Math.PI * 2) / 3;
/** …and one standing this close to it is on no side at all. */
const ON_TOP = 250;

/**
 * ARE THEY COMING FROM SEVERAL SIDES? The smallest arc round the pillar that holds every monster in
 * sight, against `ONE_SIDE`. A hero that walks out to meet one side of such a wave leaves the pillar
 * to the other — the one in its blind spot — and leaves the pillar's own heal as well (the
 * developer, 2026-12-14), so index.ts `holdPass` keeps the fight at the pillar while this is so.
 */
export function fromSeveralSides(foes: readonly Pt[], pillar: Pt): boolean {
  const at = foes.filter((f) => dist(f, pillar) > ON_TOP).map((f) => Math.atan2(f.y - pillar.y, f.x - pillar.x)).sort((a, b) => a - b);
  if (at.length < 2) return false;
  let gap = at[0] + Math.PI * 2 - at[at.length - 1];
  for (let i = 1; i < at.length; i++) gap = Math.max(gap, at[i] - at[i - 1]);
  return Math.PI * 2 - gap > ONE_SIDE;
}

/** HOLDING AT THE PILLAR: a monster this near it is fought — inside the reach of Essence of Blight
 *  (800) give or take a sword's length… */
export const HOLD_RING = 850;
/** …and one that is hitting the pillar or this hero is answered out to here. */
export const HOLD_OUT = 1250;

export function holdEngages(f: Foe, pillar: Pt & { id: number }, heroId: number): boolean {
  const d = dist(f, pillar);
  return d <= HOLD_RING || (d <= HOLD_OUT && (f.targetId === pillar.id || f.targetId === heroId));
}
