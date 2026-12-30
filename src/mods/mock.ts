// MOCK-UP DATA for Options → Mods. Nothing here reads, unpacks or mounts a mod: the list lives in
// memory for the visit, so the panel's three layouts (ui/modsPanel.ts) can be tried and one picked.
// The first four rows are real mods: the sizes and counts of the first two were read off their
// archives, the other two's sizes are what their Hive pages list. The last two rows, and every
// number of shared files, are invented.

export interface Mod {
  id: string;
  name: string;
  /** Who made it, or "" when nothing says: a site it came from is `from`, not its author. */
  author: string;
  from?: string;
  version: string;
  about: string;
  /** Unpacked megabytes, and how many files. */
  mb: number;
  files: number;
  enabled: boolean;
  /** Files this mod has in common with another, by that mod's id. Read both ways round. */
  shares: Record<string, number>;
}

const SAMPLE: readonly Mod[] = [
  { id: "czd", name: "Czech Dubbing", author: "CZD", version: "", about: "Czech voices, music and text for both campaigns and melee.", mb: 656, files: 6225, enabled: true, shares: {} },
  { id: "classicplus", name: "Classic+", author: "Kenshin", version: "1.01", about: "Reworked unit, hero and building models in the classic style.", mb: 787, files: 2020, enabled: true, shares: { classichd: 34 } },
  { id: "classichd", name: "Warcraft 3 Classic HD", author: "LongbowMan", version: "", about: "The classic buildings and tilesets, remade in higher definition. 17 parts.", mb: 119, files: 0, enabled: true, shares: {} },
  { id: "vision", name: "Vision Mod", author: "VisionMod", version: "3.2", about: "Reforged models reworked to classic proportions, glow and colours.", mb: 1447, files: 0, enabled: true, shares: { classicplus: 210 } },
  { id: "ambience", name: "Quiet Forests", author: "Sample", version: "2.1", about: "Softer bird song and wind on every tileset.", mb: 24, files: 41, enabled: false, shares: { czd: 12 } },
  { id: "icons", name: "Clean Command Icons", author: "Sample", version: "0.9", about: "Command card icons redrawn without the bevel.", mb: 18, files: 612, enabled: true, shares: { classicplus: 7 } },
];

export interface Conflicts { wins: Array<{ mod: Mod; files: number }>; loses: Array<{ mod: Mod; files: number }> }

/** The list, highest priority first. */
export class ModList {
  readonly mods: Mod[] = SAMPLE.map((m) => ({ ...m, shares: { ...m.shares } }));

  index(id: string): number { return this.mods.findIndex((m) => m.id === id); }
  get(id: string | null): Mod | undefined { return this.mods.find((m) => m.id === id); }

  /** Put a mod at `to`, counted in the list as it stands without it. */
  move(id: string, to: number): void {
    const at = this.index(id);
    if (at < 0) return;
    const [m] = this.mods.splice(at, 1);
    this.mods.splice(Math.max(0, Math.min(this.mods.length, to)), 0, m);
  }

  remove(id: string): void {
    const at = this.index(id);
    if (at >= 0) this.mods.splice(at, 1);
  }

  /** A mod that has just come in goes on TOP: it is the one the player wants to see. */
  add(name: string, from: string, mb: number): Mod {
    const m: Mod = { id: `new-${Date.now()}-${this.mods.length}`, name, author: "", from, version: "", about: "", mb, files: 0, enabled: true, shares: {} };
    this.mods.unshift(m);
    return m;
  }

  /** Whom this mod overrides and who overrides it: the higher of two switched-on mods wins a file
   *  they both have. A mod that is off changes nothing, so it conflicts with nobody. */
  conflicts(m: Mod): Conflicts {
    const out: Conflicts = { wins: [], loses: [] };
    if (!m.enabled) return out;
    const at = this.index(m.id);
    this.mods.forEach((o, i) => {
      const files = m.shares[o.id] ?? o.shares[m.id] ?? 0;
      if (o.id !== m.id && o.enabled && files) (at < i ? out.wins : out.loses).push({ mod: o, files });
    });
    return out;
  }
}

export function sizeText(mb: number): string {
  return mb >= 1000 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`;
}
