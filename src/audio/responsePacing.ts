import type { SoundCategory } from "./sounds";

// Options → Sound → "Unit Responses:" = "Less frequent" — OURS end to end. Warcraft III's own
// row is a checkbox (UNIT_SOUNDS "Unit Responses"): a unit answers every click and every order.
// This rung is the developer's, after the way Dota 2 paces its unit speech: a response that
// has just been heard puts the NEXT one on a timer, so an army being micro'd does not narrate
// every click.
//
// Two rules make it what was asked for, and both are about which lines it may touch:
//
//  · The timers are GLOBAL, never per unit. Ten Footmen ordered one after another are one
//    conversation; a per-unit timer would let every one of them answer once and change nothing.
//  · Only the lines a PLAYER'S CLICK asks for are paced: selecting one of your units ("What",
//    escalating to "Pissed") and ordering it ("Yes" for a move, "YesAttack" for an attack).
//    A just-trained unit's "Ready", a hero's "Warcry" and every death cry are the world
//    speaking, not an answer to the player, and always play.
//
// Selection and move share ONE timer and attack has its OWN (the developer's split): the
// attack line is the one that says the fight has started, so a move a moment before must not
// swallow it. And a BUILDING keeps its own timers apart from the units' (the developer's rule
// again): clicking your Barracks does not silence the Footman you select next, nor the other
// way round. A building never answers an order (RtsController.ack), so in practice its only
// timer is its selection one. Every timer is 12 s, the developer's number.
//
// A timer starts when a line is HEARD — `SoundBoard.play` stamps it only when a voice actually
// began — so a click whose line was dropped (the unit still talking, no clip) costs nothing,
// and the What→Pissed streak in RtsController, which also counts lines heard, still escalates.
// Wall-clock time, not game time: this is about the player's ears, and a paused or sped-up
// world does not change how often they are spoken to.

/** The select/move timer, in ms (the developer's number). */
export const RESPONSE_PACE_ORDER_MS = 12000;
/** The attack timer, in ms (the developer's number). */
export const RESPONSE_PACE_ATTACK_MS = 12000;

type PaceKind = "order" | "attack";
/** Whose timers: a unit's or a building's — two independent sets. */
export type PaceBody = "unit" | "building";

/** Which timer a voice category runs on, or null for a line that is never paced. */
function paceKind(category: SoundCategory): PaceKind | null {
  switch (category) {
    case "What":
    case "Pissed":
    case "Yes":
      return "order";
    case "YesAttack":
      return "attack";
    default:
      return null; // Ready, Warcry, Death — not answers to a click
  }
}

export class ResponsePacing {
  /** "Less frequent" is selected. Off, every line plays as it always has. */
  enabled = false;
  /** When each timer runs out (ms, on `now`'s clock), keyed `${body}:${kind}`. */
  private readonly until = new Map<string, number>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** May a line of this category, from a unit or a building, start now? */
  allows(category: SoundCategory, body: PaceBody = "unit"): boolean {
    if (!this.enabled) return true;
    const kind = paceKind(category);
    return kind === null || this.now() >= (this.until.get(`${body}:${kind}`) ?? 0);
  }

  /** A line of this category was just HEARD from a unit or a building: start its timer. */
  heard(category: SoundCategory, body: PaceBody = "unit"): void {
    const kind = paceKind(category);
    if (!this.enabled || kind === null) return;
    this.until.set(`${body}:${kind}`, this.now() + (kind === "attack" ? RESPONSE_PACE_ATTACK_MS : RESPONSE_PACE_ORDER_MS));
  }

  /** Switch the rung. Either way the timers start clear, so changing the option never leaves
   *  the next response waiting on a timer the player cannot see. */
  setEnabled(on: boolean): void {
    if (on !== this.enabled) this.until.clear();
    this.enabled = on;
  }
}
