/**
 * What the "Control Groups on HUD" bar (ui/controlGroupBar.ts) says about one control group: whose
 * picture stands for it, and how many are in it. Kept apart from RtsController so it can be tested.
 */

/** The ten groups in the order their keys stand on the keyboard, which is the bar's. */
export const GROUP_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"] as const;

export interface ControlGroupEntry {
  /** The group, by its digit (the key a player has bound to it is the HUD's business). */
  key: string;
  /** The command icon of the group's FIRST unit, in the order the selection panel lists them. */
  icon: string;
  /** Everybody a recall would select, units and buildings alike. */
  count: number;
  /** The group IS the selection right now: the same bodies, no more and no fewer. */
  selected: boolean;
}

/** One member, as far as the bar cares. */
export interface GroupMember {
  id: number;
  /** UnitData `prio`, the selection panel's own order: heroes 9, a Footman 6, … */
  priority: number;
  icon: string;
}

/** Null for a group with nobody in it, which the bar leaves a gap for. */
export function groupEntry(key: string, members: readonly GroupMember[], selection: ReadonlySet<number>): ControlGroupEntry | null {
  if (!members.length) return null;
  // The same order as RtsController.orderedSelection: priority, then the older (lower) id. So the
  // picture is the one the selection panel would put first after the recall.
  let first = members[0];
  for (const m of members) if (m.priority > first.priority || (m.priority === first.priority && m.id < first.id)) first = m;
  return {
    key,
    icon: first.icon,
    count: members.length,
    selected: selection.size === members.length && members.every((m) => selection.has(m.id)),
  };
}
