// CORRECTIONS: the original game's state laid over a translated match (docs/w3ga.md, "Steering").
//
// A Warcraft III replay re-enacted here drifts from the original — the two engines do not fight
// alike, and every difference compounds (src/w3g/README.md). When the original's state is known
// (a `.w3ga`, read off the real client while it played the replay), the converter puts the match
// back where the original was: the bank, a hero's level and life, a unit our fight killed and
// theirs did not. Each correction is an INPUT like a cheat: recorded in the `.o3r` as a `fix`
// event, at the step and phase it was made, and applied on playback by this same function, so
// the `.o3r` plays back exactly without the `.w3ga` and without the converter.
//
// A correction names everything it touches by ID — the unit to kill, the hero to level, the
// item slot to fill — decided once, when it was recorded. Nothing here chooses; playback must
// not depend on a choice made by code that may change.
import type { Fix } from "./fixes";
import type { RtsController } from "./rts";

export type { Fix };

/** Apply one correction for `player`. True if it changed the match. */
export function applyFix(rts: RtsController, player: number, fix: Fix): boolean {
  const sim = rts.simWorld;
  switch (fix.f) {
    case "bank": {
      const stash = sim.stashOf(player);
      stash.gold = fix.gold;
      stash.lumber = fix.lumber;
      return true;
    }
    case "hero": {
      const h = sim.units.get(fix.unit);
      if (!h?.isHero || h.hp <= 0) return false;
      if (fix.level > h.level) sim.setHeroLevel(h.id, fix.level, false);
      if (fix.xp > h.xp) sim.setHeroXp(h.id, fix.xp, false);
      h.hp = Math.max(1, Math.min(h.maxHp, fix.hp));
      h.mana = Math.max(0, Math.min(h.maxMana, fix.mana));
      return true;
    }
    case "morph": {
      const b = sim.units.get(fix.unit);
      return !!b && b.owner === player && sim.finishUpgrade(b.id, fix.type);
    }
    case "kill":
      return sim.killUnit(fix.unit);
    case "spawn": {
      // The seat's team, read off a unit it owns — every seat a re-enactment drives has one.
      let team = player;
      for (const u of sim.units.values()) if (u.owner === player) { team = u.team; break; }
      return rts.createScriptUnit(player, fix.type, fix.x, fix.y, 270, () => team) >= 0;
    }
    case "revive":
      return rts.reviveHeroByScript(fix.unit, fix.x, fix.y, false);
    case "slot": {
      const h = sim.units.get(fix.unit);
      if (!h || h.hp <= 0 || fix.slot >= h.inventory.length) return false;
      const held = h.inventory[fix.slot];
      if (held) sim.removeItemById(held.id);
      if (!fix.item) return !!held;
      const id = sim.createItem(fix.item, h.x, h.y, fix.charges);
      return id >= 0 && sim.unitAddItem(h.id, id, fix.slot);
    }
    case "research":
      return sim.grantResearch(player, fix.tech, fix.level);
  }
}
