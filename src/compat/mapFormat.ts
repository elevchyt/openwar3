import type { MpqDataSource } from "../vfs/mpq";
import type { StatedDataSet } from "../data/edition";
import { decodeGameText } from "../vfs/gameText";
import { readW3i } from "./w3i";

// What FORMAT a map file is, asked once at the map door (docs/map-compatibility.md).
//
// This is the whole of the compatibility layer's state: one value, read when the archive is
// opened, carried from there. Nothing deeper in the engine re-derives it and nothing in the
// sim, the renderer, the AI or the data tables ever asks "is this a Reforged map" — that is
// the difference between a compatibility layer and a fork.
//
// The versions themselves are documented where they are PARSED (the viewer patch's w3i, w3e
// and w3u hunks); what is here is the reading of them: which of those a map is, and whether
// the engine can play it.

/** Which compiled script the engine would run. */
export type MapScriptLanguage = "jass" | "lua" | "none";

export interface MapFormatProfile {
  /** war3map.w3i's version: 18 = RoC, 25 = TFT, 28 = 1.31, 31 = 1.32, 32/33 = Reforged. */
  w3iVersion: number;
  /** The editor's build as major*100+minor — 130 for a 1.30 map, 200 for a Reforged 2.0 one.
   *  0 below 1.31, which is every map the 2003 editors wrote. Gates the `.doo` skin id. */
  editorBuild: number;
  /** war3map.w3e's version: 11 (7-byte corners) or 12 (8-byte, >16 tilesets). */
  terrainVersion: number;
  /** The highest object-data version across the map's seven object files: 1, 2 or 3. */
  objectVersion: number;
  scriptLanguage: MapScriptLanguage;
  /** The w3i stopped early — a protected map, or a format newer than we read. The header
   *  fields (tileset, build version, flags) are still good; the player slots may not be. */
  partialW3i: boolean;
  /** Saved by an editor newer than the one this engine targets. Diagnostic only: a later
   *  format is not by itself a refusal, and after the parsers learned v32/v33, v3 and v12
   *  most such maps play. */
  laterFormat: boolean;
  /** What the `Blz…` natives count weapons AND ability levels from: 0 for a map saved by a
   *  1.31+ editor, 1 otherwise. "In 1.30 or lower, the function is 1-indexed, but in 1.31 and
   *  newer, it is 0-indexed" (hiveworkshop 319334; levels moved in the same patch, 316163) — and a map a 1.31+ editor wrote only ever ran on a 1.31+
   *  client, so it is the map's own build that says which convention its author tested. The
   *  two rebalance maps in the corpus pass 0 in 81 of 108 such calls. */
  blzIndexBase: 0 | 1;
  /** The map was written for the 24-PLAYER table (data/enums.ts `setWidePlayerTable`): saved by
   *  a 1.31+ editor, or seating a PLAYER on 12–15, where the old table has its neutrals. */
  widePlayers: boolean;
  /** What the map STATES about its balance tables — the Game Data Set (w3i v25+) and Game Data
   *  Version (v31+). See `statedDataSet`. */
  dataSet: StatedDataSet;
}

/** What the map door reads when there is no map (a campaign chapter's repacked archive that
 *  has no w3i, a file that is not a map at all). */
export const UNKNOWN_FORMAT: MapFormatProfile = {
  w3iVersion: 0,
  editorBuild: 0,
  terrainVersion: 0,
  objectVersion: 0,
  scriptLanguage: "none",
  partialW3i: false,
  laterFormat: false,
  blzIndexBase: 1,
  widePlayers: false,
  dataSet: { set: null, version: null },
};

/** The seven object files, in the order the engine reads them. */
const OBJECT_FILES = [
  "war3map.w3u", "war3map.w3t", "war3map.w3b", "war3map.w3h",
  "war3map.w3a", "war3map.w3d", "war3map.w3q",
];

/** The first int of a file, or 0 — every one of these formats leads with its version (the w3e
 *  after its `W3E!` magic), so no parser has to run to ask this. */
function versionAt(bytes: Uint8Array | null, offset: number): number {
  if (!bytes || bytes.length < offset + 4) return 0;
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getInt32(offset, true);
}

/** Read a map archive's format profile. Cheap — four small reads and no full parse. */
export function readMapFormat(mpq: MpqDataSource): MapFormatProfile {
  const w3iBytes = mpq.rawBytes("war3map.w3i");
  if (!w3iBytes) return { ...UNKNOWN_FORMAT, scriptLanguage: scriptOf(mpq) };

  const { info, partial } = readW3i(w3iBytes);
  let objectVersion = 0;
  for (const name of OBJECT_FILES) {
    objectVersion = Math.max(objectVersion, versionAt(mpq.rawBytes(name), 0));
  }
  const editorBuild = info.getBuildVersion();
  // A protected map's w3i is rewritten as well as cut short, and can deny its own age: W3Champions'
  // Survival Chaos 4.33 says v25 with no build at all and seats its four people on 10, 12, 13 and
  // 15. Its script cannot lie — it names what it calls — so a map with no build stamp is asked
  // there as well.
  const script = editorBuild ? "" : jassText(mpq);
  const later = editorBuild >= 131 || LATER_CLIENT.test(script);
  return {
    w3iVersion: info.version,
    editorBuild,
    terrainVersion: versionAt(mpq.rawBytes("war3map.w3e"), 4),
    objectVersion,
    scriptLanguage: scriptOf(mpq),
    partialW3i: partial,
    // 1.30.4 is what we target; anything the 1.31+ editors stamped is "later". A 2003 map
    // stamps nothing at all (build 0), which is the common case and not a later format.
    laterFormat: editorBuild > 130 || info.version > 25,
    blzIndexBase: later ? 0 : 1,
    widePlayers: later || info.players.some((p) => seatsWide(p.id)) || scriptSeats(script).some(seatsWide) || scriptOwners(script).some(seatsWide),
    dataSet: statedDataSet(info.version, info.loadingScreen, info.unknown1),
  };
}

/** Natives no client before 1.31 has (the frame API's doors): a script that calls one was run on
 *  a later client, whatever its w3i says. */
const LATER_CLIENT = /\b(?:BlzGetFrameByName|BlzGetOriginFrame|BlzCreateFrame|BlzCreateFrameByType|BlzLoadTOCFile)\b/;

/** Is this a seat only the 24-player table has — 12–23? On the old one 12–15 are the neutrals,
 *  and no editor before 1.29 could give them to a player. */
const seatsWide = (id: number): boolean => id >= 12 && id < 24;

/** The seats a script's `config` fills: `SetPlayerController(Player(n), …)`, n in any of the
 *  three spellings JASS has (12, $C, 0xC). `Player('x')` and a variable name nothing here. */
export function scriptSeats(script: string): number[] {
  const out: number[] = [];
  for (const m of script.matchAll(/\bSetPlayerController\s*\(\s*Player\s*\(\s*(\$[0-9a-f]+|0x[0-9a-f]+|\d+)\s*\)/gi)) {
    out.push(/^\d/.test(m[1]) && !/^0x/i.test(m[1]) ? parseInt(m[1], 10) : parseInt(m[1].replace(/^(\$|0x)/i, ""), 16));
  }
  return out;
}

/** The players a script hands units to that its `config` may never seat: the World Editor's own
 *  `CreateUnitsForPlayerN` / `CreateBuildingsForPlayerN` (it writes one per player that has
 *  preplaced units), and any literal `Player(16…23)` — a seat the old table does not have at all,
 *  where 12–15 would still be its neutrals. "TROLL CAMPAIGN"'s opening cinematic seats only
 *  player 0, lists only player 0 in its w3i, and builds its whole cast for players 12, 20, 22 and
 *  23: read on the old table its Headhunters wore red (a player 20 there has no colour) and its
 *  centrepiece, made for the maroon player 12, was handed to the neutrals and wore their black. */
export function scriptOwners(script: string): number[] {
  const out: number[] = [];
  for (const m of script.matchAll(/\bfunction\s+Create(?:Units|Buildings)ForPlayer(\d+)\b/g)) out.push(parseInt(m[1], 10));
  for (const m of script.matchAll(/\bPlayer\s*\(\s*(\d+)\s*\)/g)) {
    const n = parseInt(m[1], 10);
    if (n >= 16) out.push(n);
  }
  return out;
}

/** The map's JASS as text, "" for a Lua map (which only a 1.31+ editor writes, stamped). */
function jassText(mpq: MpqDataSource): string {
  const bytes = mpq.rawBytes("war3map.j") ?? mpq.rawBytes("scripts\\war3map.j");
  return bytes ? decodeGameText(bytes) : "";
}

/**
 * The two w3i fields that pick a map's balance tables (data/edition.ts `StatedDataSet`; Hive
 * "Game & Editor — Facts Megathread" fact 67, measured on Reforged 3.0.x).
 *
 *   • GAME DATA SET — the int after the loading screen's subtitle, from v25 on (the viewer
 *     calls it `loadingScreen`; world/mapInfo.ts shows why it is not a screen). Its values are
 *     the order of the editor's menu, as the install's own `UI\WorldEditStrings.txt` lists it:
 *     0 `WESTRING_GAMEDATASET_DEFAULT` "Default (based on map melee status)", 1 `…_CUSTOM_V*`
 *     "Custom (TFT 1.07, RoC 1.01)", 2 `…_MELEE_V*` "Melee (Latest Patch)". Every stock map
 *     reads 0 or −1 (an older editor's "default"); the maps that read 2 are the ones a melee
 *     balance is plainly MEANT for — the four all-random-hero "ATR" melee maps, WTii's Unit
 *     Tester — and no map in the install reads 1.
 *   • GAME DATA VERSION — v31 on (the viewer's `unknown1`, HiveWE's `game_data_version`):
 *     0 Reign of Chaos, 1 The Frozen Throne. Older maps have no such field.
 *
 * A v18 (Reign of Chaos) w3i has an int in the same place that is something else entirely —
 * the loading-screen number of the 2002 format — so the data set is read from v25 only.
 */
export function statedDataSet(w3iVersion: number, gameDataSet: number, gameDataVersion: number): StatedDataSet {
  const set = w3iVersion < 25 ? null : gameDataSet === 1 ? "custom" : gameDataSet === 2 ? "melee" : null;
  const version = w3iVersion < 31 ? null : gameDataVersion === 0 ? 0 : gameDataVersion === 1 ? 1 : null;
  return { set, version };
}

/** Which script a map ships — both layouts, the MPQ-era root and the Reforged `scripts\`. */
function scriptOf(mpq: MpqDataSource): MapScriptLanguage {
  if (mpq.exists("war3map.j") || mpq.exists("scripts\\war3map.j")) return "jass";
  if (mpq.exists("war3map.lua") || mpq.exists("scripts\\war3map.lua")) return "lua";
  return "none";
}

/**
 * Why this map cannot be played, in the player's words — or null when it can.
 *
 * This is the ONE place that decides, and it is deliberately short: a map is refused for
 * something the engine genuinely cannot do, never for being new. Everything the parsers were
 * taught (w3i v32/v33, object data v3, terrain v12) is absent from this list on purpose, and
 * so is a LUA script, which src/compat/lua/ now runs — the clause that was here is the one
 * line that had to go when it landed.
 */
export function unsupportedReason(profile: MapFormatProfile): string | null {
  if (profile.w3iVersion === 0) return "This file has no map information in it.";
  return null;
}
