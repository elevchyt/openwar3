import { isOffField, type SimUnit } from "../sim/world";

/** How many buildings a worker already has to raise: the one it is on or walking to, and every one
 *  queued behind it. */
function sitesHeld(u: SimUnit): number {
  let n = u.buildPending || u.constructing || u.insideBuild ? 1 : 0;
  for (const o of u.orderQueue) if (o.kind === "buildnew") n++;
  return n;
}

/**
 * Which worker of a selected GROUP raises the next building.
 *
 * Measured off the original (footage: five Wisps selected, five buildings placed, five Wisps
 * walking): every placement goes to the next worker with none to raise yet, Shift held or not, so
 * five clicks are five builders and not one with a queue of five. A worker inside the structure it
 * is raising (a Peon, a Wisp in an Ancient) is no use to anybody and is passed over.
 *
 * With every one of them busy, a Shift-click goes behind whoever has the fewest waiting, and a
 * plain one is an order like any other: it is the LEADER's, and replaces what it was doing.
 *
 * `group` is the selection in its own order, already sifted to what builds the thing; `leaderId`
 * is the one the card is showing, first in line. Null when nobody can take it.
 */
export function nextBuilder(group: readonly SimUnit[], leaderId: number, queued: boolean): number | null {
  const able = group.filter((u) => u.hp > 0 && !isOffField(u));
  if (!able.length) return null;
  const leader = able.find((u) => u.id === leaderId) ?? able[0];
  const line = [leader, ...able.filter((u) => u !== leader)];
  const free = line.find((u) => sitesHeld(u) === 0);
  if (free) return free.id;
  if (!queued) return leader.id;
  return line.reduce((a, b) => (sitesHeld(b) < sitesHeld(a) ? b : a)).id;
}
