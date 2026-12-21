/** Tileset letter → name, as the World Editor lists them (WorldEditStrings tileset names). Shared
 *  by the map list (ui/mapBrowser.ts) and the headless test tool's page, which mounts no install
 *  and so cannot read the strings themselves. */
export const TILESET_NAMES: Readonly<Record<string, string>> = {
  A: "Ashenvale", B: "Barrens", C: "Felwood", D: "Dungeon", F: "Lordaeron Fall",
  G: "Underground", I: "Icecrown", J: "Dalaran Ruins", K: "Black Citadel",
  L: "Lordaeron Summer", N: "Northrend", O: "Outland", Q: "Village Fall",
  V: "Village", W: "Lordaeron Winter", X: "Dalaran", Y: "Cityscape", Z: "Sunken Ruins",
};
