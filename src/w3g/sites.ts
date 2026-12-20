// Where each building was ORDERED built: the `.w3g`'s build orders, for the steerer (steer.ts).
//
// The `.w3ga` lists a player's buildings by type and progress and says nothing of where one
// stands (docs/w3ga.md "What it does not hold"); a build order in the `.w3g` names the type and
// the spot (a rawcode order aimed at a point, as `ReplayDriver.build` reads it). So when the
// original has a building ours never began, its own player's order says where it goes.
import { isOrderId, rawcode } from "./reader";
import type { BuildSite } from "./steer";
import type { Timeline } from "./timeline";

/** Every build order of a driven player, by OUR seat, in the order given. */
export function buildSites(t: Timeline, seats: ReadonlyMap<number, number>): Map<number, BuildSite[]> {
  const out = new Map<number, BuildSite[]>();
  for (const i of t.intents) {
    const a = i.action;
    if (a.a !== "order" || isOrderId(a.item) || a.x === undefined || a.y === undefined) continue;
    if (a.shape !== "point" && a.shape !== "target") continue;
    const seat = seats.get(i.player);
    const type = rawcode(a.item);
    if (seat === undefined || !type) continue;
    let list = out.get(seat);
    if (!list) out.set(seat, (list = []));
    list.push({ ms: i.ms, type, x: a.x, y: a.y });
  }
  return out;
}
