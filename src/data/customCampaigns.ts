import type { DataSource } from "../vfs/types";
import { MpqDataSource } from "../vfs/mpq";
import { decodeGameText } from "../vfs/gameText";
import { parseWts } from "../jass/wts";
import { CAMPAIGN_INDEX, CURSOR_RACES, ROC_CAMPAIGN_INDEX, parseCampaigns, type Campaign, type CampaignEntry } from "./campaigns";

// CUSTOM CAMPAIGNS — a `.w3n` (issue #457).
//
// A custom campaign is ONE MPQ archive the Campaign Editor writes, holding everything the campaign
// is (read off the 1.29.2 install's own `Campaigns\DemoCampaign.w3n`, the prologue the original
// demo shipped):
//
//   war3campaign.w3f          its INFO — name, author, blurb, the screen it is shown on, and the
//                             chapter list with each chapter's button (below)
//   war3campaign.wts          the TRIGSTRs the info and the campaign-wide object data name
//   war3campaign.w3u/.w3t/…   OBJECT DATA shared by every chapter (the Campaign Editor's own
//                             Object Editor: "Murloc Sorcerer", "Seed of Expulsion")
//   war3campaign.imp          the import list — `war3campImported\d03_blue.ai`, the loading
//                             screens' models, a scorescreen portrait…
//   Demo03.w3m, …             the chapters themselves, by the name the chapter list gives
//
// A chapter's map names the campaign's imports as though they were its own
// (`StartCampaignAI(Player(1), "war3campImported\\d03_blue.ai")`) and its `SetNextLevelBJ` names
// the next chapter by its path INSIDE the campaign ("Demo04.w3m"), so the archive is laid UNDER
// the running map as a second file layer (`setActiveCampaign`, read by MapViewerScene.loadMap and
// the loading screen) and the chapter hand-off looks there first. The campaign's object data goes
// in under each chapter's own (MapViewerScene.loadMapObjectData).
//
// WHICH CHAPTERS SHOW is not progress, as it is for Blizzard's campaigns (campaignProgress.ts):
// each chapter's button is visible at the start or not (the w3f's flag), and the campaign's own
// scripts reveal the rest — `ShowCustomCampaignButton(true, 2)` at the end of Demo03 — which the
// game keeps in the profile. So does OpenWar3 (`customButtons` in campaignProgress.ts).
//
// The screen a campaign is shown on, its minimap picture and its ambient loop are INDICES into the
// World Editor's own tables, `UI\WorldEditData.txt` `[CampaignScreens]`, `[CampaignImages]` and
// `[AmbientSounds]` — the lists the Campaign Editor offers — so they are read from the install,
// never retyped.

/** Where the install keeps them, and what one is. */
export const CAMPAIGNS_PREFIX = "Campaigns\\";
export const isCampaignFile = (name: string): boolean => /\.w3n$/i.test(name);

/** The key a custom campaign's progress and chapter buttons are saved under: its file name, which
 *  is all that names it (two campaigns can share a title). Never collides with a Blizzard
 *  campaign's section name, which has no dot. */
export const customCampaignKey = (path: string): string => `w3n:${path.replace(/^.*[\\/]/, "").toLowerCase()}`;

/** One chapter row as the w3f states it. */
export interface W3fChapter {
  /** Its button is shown before any script has revealed it. */
  visible: boolean;
  /** "Chapter One" — the small line. */
  header: string;
  /** "Riders on the Storm". */
  title: string;
  /** Its path inside the campaign archive ("Demo03.w3m"). */
  path: string;
}

/** `war3campaign.w3f`, version 1 — the Campaign Editor's info file. */
export interface W3fInfo {
  name: string;
  /** The campaign's own difficulty LINE ("Normal") — words for the info pane, not a setting. */
  difficultyText: string;
  author: string;
  description: string;
  /** The chapters' difficulty may be chosen (the w3f's flag bit 0); clear, the campaign plays as it
   *  was made and the difficulty box is greyed. */
  variableDifficulty: boolean;
  /** The chapters are expansion maps (flag bit 1) — a campaign Reign of Chaos cannot play. */
  expansion: boolean;
  /** `[CampaignScreens]` index, or -1 for a custom path (`backgroundPath`). */
  background: number;
  backgroundPath: string;
  /** The minimap picture, a path without its extension (`[CampaignImages]` names them that way). */
  minimap: string;
  /** 0 none, > 0 a `[AmbientSounds]` row (1-based), -1 an imported file (`ambientPath`). */
  ambient: number;
  ambientPath: string;
  /** 0 none, else the fog style + 1; the four numbers and the colour as the Campaign Editor set them. */
  fog: { style: number; start: number; end: number; density: number; r: number; g: number; b: number; a: number };
  /** 0 Human, 1 Orc, 2 Undead, 3 Night Elf — the same order as CampaignStrings' `Cursor`. */
  race: number;
  chapters: W3fChapter[];
}

/**
 * Parse `war3campaign.w3f`. Its layout (version 1, the only one the Campaign Editor wrote):
 *
 *   int version, int saves, int editorVersion
 *   string name, difficulty, author, description             (TRIGSTR_ keys, resolved by `str`)
 *   int flags                     bit 0 variable difficulty, bit 1 expansion maps
 *   int backgroundIndex           -1 = the custom path that follows
 *   string backgroundPath, string minimapPath
 *   int ambientIndex              -1 = imported file, 0 = none, > 0 = preset
 *   string ambientPath
 *   int fogStyle                  0 = no fog
 *   float fogStart, fogEnd, fogDensity
 *   byte r, g, b, a
 *   int race                      cursor and UI race (0 = Human)
 *   int n, n × { int visible, string chapterHeader, string chapterTitle, string mapPath }
 *   int m, m × { string unknown, string mapPath }            (the flow-chart order; unused)
 *
 * The chapter's VISIBLE flag is a BOOL in a 32-bit slot, and the Campaign Editor writes only its
 * low byte's low bit cleanly — DemoCampaign's three rows read 0x0012F8E5 / E4 / E4 for "chapter one
 * shown, two and three hidden until a script shows them", the upper bytes being whatever the stack
 * held. So the bit is the flag and the rest is ignored.
 */
export function parseW3f(bytes: Uint8Array, str: (s: string) => string = (s) => s): W3fInfo {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const i32 = (): number => { const v = view.getInt32(at, true); at += 4; return v; };
  const f32 = (): number => { const v = view.getFloat32(at, true); at += 4; return v; };
  const u8 = (): number => view.getUint8(at++);
  const text = (): string => {
    const end = bytes.indexOf(0, at);
    const stop = end < 0 ? bytes.length : end;
    const s = new TextDecoder("utf-8").decode(bytes.subarray(at, stop));
    at = stop + 1;
    return s;
  };
  const version = i32();
  if (version !== 1) throw new Error(`war3campaign.w3f: version ${version}, not 1`);
  i32(); // saves
  i32(); // editor version
  const name = str(text());
  const difficultyText = str(text());
  const author = str(text());
  const description = str(text());
  const flags = i32();
  const background = i32();
  const backgroundPath = text();
  const minimap = text();
  const ambient = i32();
  const ambientPath = text();
  const fogStyle = i32();
  const fogStart = f32();
  const fogEnd = f32();
  const fogDensity = f32();
  const [r, g, b, a] = [u8(), u8(), u8(), u8()];
  const race = i32();
  const n = i32();
  const chapters: W3fChapter[] = [];
  for (let k = 0; k < n && at < bytes.length; k++) {
    const visible = (i32() & 1) !== 0;
    const header = str(text());
    const title = str(text());
    const path = text();
    chapters.push({ visible, header, title, path });
  }
  return {
    name, difficultyText, author, description,
    variableDifficulty: (flags & 1) !== 0,
    expansion: (flags & 2) !== 0,
    background, backgroundPath, minimap, ambient, ambientPath,
    fog: { style: fogStyle, start: fogStart, end: fogEnd, density: fogDensity, r, g, b, a },
    race, chapters,
  };
}

/** The World Editor's preset lists the w3f indexes into — `UI\WorldEditData.txt`. */
export interface CampaignPresets {
  /** `[CampaignScreens]`: the 3D backdrop model of each preset screen, in index order. */
  screens: string[];
  /** `[AmbientSounds]`: an AmbienceSounds.slk label per preset, in index order. */
  ambient: string[];
  /** `[CampaignScreenTags]`: the Blizzard campaign a preset screen BELONGS to — "Optional extra
   *  entries for each CampaignScreens entry to reference data from the CampaignStrings.txt files"
   *  (the file's own comment) — and that campaign's fog, which is what the screen is lit with when
   *  the w3f asks for none. Unset for a screen with no tag (the main menu, Battle.net…). */
  screenFog: Array<Campaign["fog"] | undefined>;
}

/** Read `[CampaignScreens]` and `[AmbientSounds]` out of `UI\WorldEditData.txt`. Rows are
 *  `NN=expansionFlag,WESTRING_…,flag,path` / `NN=expansionFlag,WESTRING_…,label`. */
export function parseCampaignPresets(src: string): CampaignPresets {
  const sections = new Map<string, Map<number, string[]>>();
  let cur: Map<number, string[]> | null = null;
  for (const raw of src.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("//")) continue;
    const head = /^\[(.+)\]$/.exec(line);
    if (head) {
      cur = new Map();
      sections.set(head[1], cur);
      continue;
    }
    const row = /^(\d+)=(.*)$/.exec(line);
    if (row && cur) cur.set(Number(row[1]), row[2].split(","));
  }
  const list = (name: string, field: number): string[] => {
    const rows = sections.get(name);
    if (!rows) return [];
    const out: string[] = [];
    for (const [i, cells] of rows) out[i] = (cells[field] ?? "").trim();
    return out;
  };
  return { screens: list("CampaignScreens", 3), ambient: list("AmbientSounds", 2), screenFog: [] };
}

/** `[CampaignScreenTags]` rows: `NN=0|1,Section` — 0 is CampaignStrings.txt, 1 the expansion's. */
export function parseScreenTags(src: string): Array<{ expansion: boolean; section: string } | undefined> {
  const out: Array<{ expansion: boolean; section: string } | undefined> = [];
  let inTags = false;
  for (const raw of src.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("//")) continue;
    if (/^\[.+\]$/.test(line)) { inTags = line === "[CampaignScreenTags]"; continue; }
    const row = inTags ? /^(\d+)=([01]),(.+)$/.exec(line) : null;
    if (row) out[Number(row[1])] = { expansion: row[2] === "1", section: row[3].trim() };
  }
  return out;
}

export const WORLD_EDIT_DATA = "UI\\WorldEditData.txt";

/** A custom campaign, opened: its archive, what its w3f says, and the same `Campaign` shape the
 *  Campaign screen already draws Blizzard's from. */
export interface CustomCampaign {
  /** The install-relative path it was listed under ("Campaigns\\DemoCampaign.w3n"). */
  path: string;
  archive: DataSource;
  info: W3fInfo;
  campaign: Campaign;
}

/**
 * Open a `.w3n` and read it into a `Campaign`. Throws on an archive that is not one (no w3f).
 * `presets` comes from the install (`loadCampaignPresets`); a missing table only costs the
 * campaign its backdrop and ambience.
 */
export function openCustomCampaign(path: string, bytes: Uint8Array, presets: CampaignPresets): CustomCampaign {
  const archive = new MpqDataSource(`campaign:${path}`, bytes);
  const w3f = archive.rawBytes("war3campaign.w3f");
  if (!w3f) throw new Error(`${path}: no war3campaign.w3f — not a custom campaign`);
  const wts = archive.rawBytes("war3campaign.wts");
  const strings = wts ? parseWts(decodeGameText(wts)) : new Map<number, string>();
  const str = (s: string): string => {
    const m = /^TRIGSTR_(-?\d+)$/.exec(s.trim());
    return m ? strings.get(Number(m[1])) ?? "" : s;
  };
  const info = parseW3f(w3f, str);
  const missions: CampaignEntry[] = info.chapters.map((c) => ({
    header: c.header,
    name: c.title,
    file: c.path,
    mission: true,
    playable: /\.w3[mx]$/i.test(c.path) && archive.exists(c.path),
  }));
  // A preset screen is a model the Campaign screen puts up as is (data/campaigns.ts resolves
  // Blizzard's through war3skins to the same kind of path); a custom one is the w3f's own path.
  const bg = info.background >= 0 ? presets.screens[info.background] ?? "" : info.backgroundPath;
  const fog = info.fog;
  // No fog asked for: a preset screen keeps its own campaign's (`screenFog`), and anything else
  // is drawn clear — the backdrop's fog is a linear ramp, and 0..0 would bury it.
  const presetFog = info.background >= 0 ? presets.screenFog[info.background] : undefined;
  const campaign: Campaign = {
    key: customCampaignKey(path),
    // The two lines the chapter screen prints under its list: the author over the name, the way
    // "Sentinels Campaign" sits over "Terror of the Tides".
    header: info.author,
    name: info.name,
    defaultOpen: true,
    background: bg ? bg.replace(/\.mdl$/i, ".mdx") : null,
    // The w3f counts its fog styles from 1 with 0 meaning none; CampaignStrings'
    // `BackgroundFogStyle` counts from 0 and has no "none".
    fog: fog.style > 0
      ? { style: fog.style - 1, r: fog.r / 255, g: fog.g / 255, b: fog.b / 255, a: fog.a / 255, density: fog.density, start: fog.start, end: fog.end }
      : presetFog ?? { style: 0, r: 0, g: 0, b: 0, a: 0, density: 0, start: 0, end: NO_FOG_END },
    cursor: CURSOR_RACES[info.race >= 0 && info.race < CURSOR_RACES.length ? info.race : 0],
    // An imported loop (-1) is a file in the archive, and the campaign screen plays a LABEL; it
    // goes without (docs/campaigns.md).
    ambientSound: info.ambient > 0 ? presets.ambient[info.ambient - 1] || null : null,
    missions,
    intro: null,
    open: null,
    end: null,
    custom: { path, visibleAtStart: info.chapters.map((c) => c.visible) },
  };
  return { path, archive, info, campaign };
}

/** A fog whose ramp ends this far out draws nothing at the distances a glue backdrop is seen at. */
const NO_FOG_END = 1e6;

/** The install's preset tables, or empty ones when it has no `WorldEditData.txt`. A tagged screen's
 *  fog is read out of whichever of the two campaign indexes its tag names — both, whatever the
 *  edition, because a Reign of Chaos screen is a preset a Frozen Throne campaign may pick. */
export async function loadCampaignPresets(vfs: DataSource): Promise<CampaignPresets> {
  if (!vfs.exists(WORLD_EDIT_DATA)) return { screens: [], ambient: [], screenFog: [] };
  const src = decodeGameText(await vfs.read(WORLD_EDIT_DATA));
  const presets = parseCampaignPresets(src);
  const fogs = new Map<string, Campaign["fog"]>();
  for (const [file, exp] of [[ROC_CAMPAIGN_INDEX, false], [CAMPAIGN_INDEX, true]] as const) {
    if (!vfs.exists(file)) continue;
    for (const c of parseCampaigns(decodeGameText(await vfs.read(file)), () => null)) fogs.set(`${exp ? 1 : 0}:${c.key}`, c.fog);
  }
  parseScreenTags(src).forEach((tag, i) => {
    if (tag) presets.screenFog[i] = fogs.get(`${tag.expansion ? 1 : 0}:${tag.section}`);
  });
  return presets;
}

// --- the campaign in play -------------------------------------------------------------------
//
// One at a time, set by the chapter start and cleared by every other start (main.ts `startGame`).
// A module-level slot rather than a field on the match config because the config is written into
// replays and saves, and an archive is not something either can carry.

let active: CustomCampaign | null = null;

export function setActiveCampaign(c: CustomCampaign | null): void {
  active = c;
}

/** The custom campaign whose chapter is being played, if any. */
export function activeCampaign(): CustomCampaign | null {
  return active;
}
