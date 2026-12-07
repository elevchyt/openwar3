// The LIVE seam: a running match, seen as the driver sees it (README.md "The contract").
//
// The controller hands over its sim and its object tables (`RtsController.seatDriverParts`);
// the sim already IS a `WSim` structurally, so only the tables are wrapped. `execute` is the
// controller's own — the recorded door — and `groupTargets` the formation the game gives a
// right-click on the ground.
import { groupTargets } from "../game/formations";
import type { RtsController } from "../game/rts";
import type { DriverHost } from "./world";

export function liveHost(rts: RtsController, leave: (seat: number) => void): DriverHost {
  const { sim, registry, abilities, items, upgrades } = rts.seatDriverParts();
  return {
    sim,
    tables: {
      unit: (code) => registry.get(code),
      isUpgrade: (code) => !!upgrades.get(code),
      isItem: (code) => !!items.get(code),
      ability: (id) => {
        const def = abilities.get(id);
        // `Unorder` is the one order column the loader leaves as written.
        return def && { code: def.code, order: def.order, orderOn: def.orderOn, orderOff: def.orderOff, unOrder: def.unOrder.trim().toLowerCase() };
      },
    },
    execute: (player, cmd) => rts.execute(player, cmd),
    // The selection cheat's own door, so the death is a recorded INPUT marked as a correction.
    priceOf: (seat, cmd) => rts.priceOf(seat, cmd),
    grant: (seat, gold, lumber, why) => rts.grantResources(seat, gold, lumber, why),
    kill: (id, why) => {
      const u = sim.units.get(id);
      if (!u || u.hp <= 0) return false;
      rts.cheatSelected("kill", [id], why);
      return !((sim.units.get(id)?.hp ?? 0) > 0);
    },
    seconds: () => rts.matchSeconds(),
    groupTargets: (ids, x, y) => groupTargets(sim, ids, x, y),
    leave,
  };
}
