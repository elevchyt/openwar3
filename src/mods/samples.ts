// Six made-up rows for Options → Mods, so the panel can be looked at under `pnpm dev`, where there is
// no desktop shell to hold a mod (ui/modsPanel.ts asks for them in a dev build alone).

import type { Mod } from "./list";

const row = (id: string, name: string, from: string, mb: number, files: number, about: string, shares: Record<string, number> = {}, enabled = true): Mod =>
  ({ id, name, from, about, mb, files, enabled, shares, game: false, locked: false });

export const SAMPLE_MODS = (): Mod[] => [
  row("voices", "Sample Voices", "Mod DB", 656, 6225, "Voices, music and text in another language."),
  row("models", "Sample Models", "", 787, 2020, "Units, heroes and buildings remade.", { tiles: 34 }),
  row("tiles", "Sample Tilesets", "Hive Workshop", 119, 240, "Every tileset in higher definition."),
  row("war", "Sample Expansion", "Google Drive", 124, 2100, "Four new races, each with units, buildings, abilities, voices and an interface of its own.\n\nIt also brings maps of its own, and computer players that use Tavern heroes and items. This one is long on purpose: a description that does not fit its box scrolls.", { models: 58, tiles: 12, voices: 340 }),
  row("birds", "Sample Ambience", "", 24, 41, "", { voices: 12 }, false),
  row("icons", "Sample Icons", "MEGA", 18, 612, "Command card icons redrawn.", { models: 7 }),
];
