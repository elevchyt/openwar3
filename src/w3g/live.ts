// The LIVE seam: a running match, seen as the driver sees it (README.md "The seam").
//
// The controller hands over its sim and its object tables (`RtsController.seatDriverParts`);
// the sim already IS a `WSim` structurally, so only the tables are wrapped. `execute` is the
// controller's own — the recorded door — and `groupTargets` the formation the game gives a
// right-click on the ground.
import { groupTargets } from "../game/formations";
import type { RtsController } from "../game/rts";
import type { SteerHost } from "./steer";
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
    seconds: () => rts.matchSeconds(),
    groupTargets: (ids, x, y) => groupTargets(sim, ids, x, y),
    leave,
  };
}

/** The same match, as the steerer sees it (steer.ts): its units, banks, fallen heroes and
 *  research, and the controller's own recorded `fix`. */
export function liveSteerHost(rts: RtsController): SteerHost {
  const { sim, tech } = rts.seatDriverParts();
  return {
    units: () => sim.units.values(),
    upgradesTo: (type) => tech.upgradesTo(type),
    bank: (p) => sim.stashOf(p),
    fallenHeroes: (p) => sim.fallenHeroesOf(p),
    researchLevel: (p, tech) => sim.tech?.researchLevel(p, tech) ?? 0,
    fix: (p, f) => rts.fix(p, f),
  };
}
